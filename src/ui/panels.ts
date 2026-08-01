import {
  AMENITY_LABELS,
  DISTINCTIONS,
  DISTINCTION_ORDER,
  REGION_VIEWS,
  cuisineLabel,
  type Distinction,
} from '@/config/theme';
import { POI_MIN_ZOOM } from '@/map/GourmetMap';
import { naverMapUrl, naverMapUrlForOsm, osmNodeUrl } from '@/services/external-links';
import type {
  MichelinDataset,
  MichelinRestaurant,
  NewsItem,
  OsmFoodDataset,
  OsmPlace,
  SelectedPlace,
} from '@/types';
import { NEWS_CATEGORIES, type NewsCategory } from '@/services/news';

const el = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`#${id} 를 찾을 수 없습니다`);
  return node as T;
};

const fmt = (n: number): string => n.toLocaleString('ko-KR');

// ────────────────────────────────────────────────────────────── 상단 상태 바

export function renderStatus(michelin: MichelinDataset, osm: OsmFoodDataset): void {
  const day = (iso: string): string => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—' : `${d.getMonth() + 1}월 ${d.getDate()}일`;
  };

  el('status-strip').innerHTML = [
    stat('미쉐린', `${fmt(michelin.count)}곳`, `수집 ${day(michelin.fetchedAt)}`),
    stat('OSM 음식점', `${fmt(osm.count)}곳`, `수집 ${day(osm.fetchedAt)}`),
    stat('업종', `${fmt(osm.cuisineDict.length)}종`, '태그 기준'),
  ].join('');
}

function stat(label: string, value: string, hint: string): string {
  return `<div class="stat"><span class="stat__label">${label}</span><span class="stat__value">${value}</span><span class="stat__hint">${hint}</span></div>`;
}

// ────────────────────────────────────────────────────────────── 레이어 토글

export interface LayerToggleState {
  showMichelin: boolean;
  showDensity: boolean;
  showPois: boolean;
}

interface ToggleRow {
  key: keyof LayerToggleState;
  label: string;
  hint: string;
}

/**
 * 레이어 토글은 탭별로 갈라 둔다 — 미쉐린 탭은 미쉐린 표식만, 일반 탭은
 * OSM 기반 두 레이어만 다룬다. 각 탭이 자기 데이터 소스만 책임진다.
 */
const TOGGLES_BY_TAB: Record<SourceTab, ToggleRow[]> = {
  michelin: [{ key: 'showMichelin', label: '미쉐린 셀렉션', hint: '등급별 표식' }],
  general: [
    { key: 'showDensity', label: '음식점 밀도', hint: '히트맵' },
    { key: 'showPois', label: '개별 음식점', hint: `줌 ${POI_MIN_ZOOM} 이상` },
  ],
};

const TOGGLE_HOST: Record<SourceTab, string> = {
  michelin: 'michelin-layer-toggles',
  general: 'general-layer-toggles',
};

export function renderLayerToggles(
  tab: SourceTab,
  state: LayerToggleState,
  onChange: (next: LayerToggleState) => void,
): void {
  const host = el(TOGGLE_HOST[tab]);
  host.innerHTML = TOGGLES_BY_TAB[tab]
    .map(
      (row) => `
      <label class="toggle">
        <input type="checkbox" data-layer="${row.key}" ${state[row.key] ? 'checked' : ''} />
        <span class="toggle__label">${row.label}</span>
        <span class="toggle__hint">${row.hint}</span>
      </label>`,
    )
    .join('');

  host.querySelectorAll<HTMLInputElement>('input[data-layer]').forEach((input) => {
    input.addEventListener('change', () => {
      const key = input.dataset.layer as keyof LayerToggleState;
      onChange({ ...state, [key]: input.checked });
    });
  });
}

// ────────────────────────────────────────────────────────── 카테고리 탭

/** 좌측 레일의 지도 카테고리 탭. */
export type SourceTab = 'michelin' | 'general';

const SOURCE_TABS: { key: SourceTab; label: string; pane: string }[] = [
  { key: 'michelin', label: '미쉐린', pane: 'pane-michelin' },
  { key: 'general', label: '일반', pane: 'pane-general' },
];

export function renderSourceTabs(active: SourceTab, onPick: (tab: SourceTab) => void): void {
  const host = el('source-tabs');
  host.innerHTML = SOURCE_TABS.map(
    (t) => `
    <button class="railtab${t.key === active ? ' railtab--on' : ''}" id="tab-${t.key}"
            data-source-tab="${t.key}" role="tab" aria-selected="${t.key === active}"
            aria-controls="${t.pane}">${t.label}</button>`,
  ).join('');

  for (const t of SOURCE_TABS) {
    el(t.pane).hidden = t.key !== active;
  }

  host.querySelectorAll<HTMLButtonElement>('button[data-source-tab]').forEach((button) => {
    button.addEventListener('click', () => onPick(button.dataset.sourceTab as SourceTab));
  });
}

// ────────────────────────────────────────────────────── 미쉐린 등급 필터·범례

export function renderDistinctionFilters(
  counts: Record<string, number>,
  active: Set<Distinction>,
  onToggle: (d: Distinction, on: boolean) => void,
): void {
  const total = DISTINCTION_ORDER.reduce((sum, key) => sum + (counts[key] ?? 0), 0);
  el('distinction-total').textContent = total > 0 ? `${fmt(total)}곳` : '';

  const host = el('distinction-filters');
  host.innerHTML = DISTINCTION_ORDER.map((key) => {
    const style = DISTINCTIONS[key];
    const count = counts[key] ?? 0;
    return `
      <label class="filter">
        <input type="checkbox" data-distinction="${key}" ${active.has(key) ? 'checked' : ''} />
        ${swatch(key)}
        <span class="filter__label">${style.label}</span>
        <span class="filter__count">${fmt(count)}</span>
      </label>`;
  }).join('');

  host.querySelectorAll<HTMLInputElement>('input[data-distinction]').forEach((input) => {
    input.addEventListener('change', () => {
      onToggle(input.dataset.distinction as Distinction, input.checked);
    });
  });
}

/**
 * 등급 표식의 축소판. 셀렉티드는 지도와 같은 '속 빈 링'으로 그려서
 * 색이 아니라 모양이 구분 채널이라는 점을 범례에서도 유지한다.
 */
function swatch(key: Distinction): string {
  const style = DISTINCTIONS[key];
  const fill = style.fill ?? 'transparent';
  return `<span class="swatch" style="--swatch-fill:${fill};--swatch-stroke:${style.stroke}" aria-hidden="true"></span>`;
}

export function renderLegend(): void {
  el('map-legend').innerHTML = `
    <div class="legend">
      <span class="legend__group">
        <span class="legend__title">미쉐린</span>
        ${DISTINCTION_ORDER.map(
          (key) => `<span class="legend__item">${swatch(key)}${DISTINCTIONS[key].label}</span>`,
        ).join('')}
      </span>
      <span class="legend__divider" aria-hidden="true"></span>
      <span class="legend__group">
        <span class="legend__title">음식점 밀도</span>
        <span class="legend__scale">
          <span>낮음</span>
          <span class="legend__ramp" aria-hidden="true"></span>
          <span>높음</span>
        </span>
      </span>
    </div>`;
}

// ─────────────────────────────────────────────────────────────── 업종 분포

/**
 * 단일 시리즈 크기 비교라 색은 하나(OSM blue)만 쓴다.
 * 값은 막대 옆에 직접 붙이고, 축·격자는 두지 않는다.
 */
/**
 * 업종별 합계는 데이터가 바뀌지 않는 한 그대로다. 필터를 누를 때마다 이 패널이
 * 다시 그려지므로 7만 건을 매번 훑지 않도록 한 번만 세어 두고 재사용한다.
 */
const amenitySummaryCache = new WeakMap<OsmFoodDataset, string>();

function amenitySummary(osm: OsmFoodDataset): string {
  const cached = amenitySummaryCache.get(osm);
  if (cached !== undefined) return cached;

  const counts = new Array<number>(osm.amenities.length).fill(0);
  for (const id of osm.columns.amenity) {
    const current = counts[id];
    if (current !== undefined) counts[id] = current + 1;
  }
  const line = osm.amenities
    .map((key, i) => `${AMENITY_LABELS[key] ?? key} ${fmt(counts[i] ?? 0)}`)
    .join(' · ');

  amenitySummaryCache.set(osm, line);
  return line;
}

export function renderCuisineBreakdown(
  osm: OsmFoodDataset,
  activeCuisine: string | null,
  onPick: (cuisine: string | null) => void,
): void {
  const top = osm.topCuisines.slice(0, 12);
  const max = top[0]?.count ?? 1;

  const amenityLine = amenitySummary(osm);

  const host = el('cuisine-breakdown');
  host.innerHTML = `
    <p class="muted muted--tight">${amenityLine}</p>
    <div class="bars" role="list">
      ${top
        .map((row) => {
          const pct = Math.max(2, Math.round((row.count / max) * 100));
          const on = activeCuisine === row.cuisine;
          return `
            <button class="bar${on ? ' bar--on' : ''}" data-cuisine="${row.cuisine}" role="listitem"
                    aria-pressed="${on}" title="${cuisineLabel(row.cuisine)} ${fmt(row.count)}곳">
              <span class="bar__label">${cuisineLabel(row.cuisine)}</span>
              <span class="bar__track"><span class="bar__fill" style="width:${pct}%"></span></span>
              <span class="bar__value">${fmt(row.count)}</span>
            </button>`;
        })
        .join('')}
    </div>
    <p class="muted muted--tight">
      cuisine 태그가 있는 ${fmt(osm.withCuisine)}곳(전체의 ${Math.round((osm.withCuisine / osm.count) * 100)}%) 중 상위 12종.
      막대를 누르면 지도가 그 업종만 남깁니다 — 태그 없는 곳은 함께 빠집니다.
    </p>`;

  host.querySelectorAll<HTMLButtonElement>('button[data-cuisine]').forEach((button) => {
    button.addEventListener('click', () => {
      const value = button.dataset.cuisine ?? null;
      onPick(activeCuisine === value ? null : value);
    });
  });
}

// ───────────────────────────────────────────────────────── 음식점 목록

/** 목록 한 번에 그리는 최대 개수 — 화면 안에 수천 곳이 들어오는 일이 흔하다. */
export const PLACE_LIST_CAP = 150;

export interface PlaceListView {
  places: OsmPlace[];
  /** 필터·뷰포트를 통과한 전체 개수(잘리기 전). */
  total: number;
  /** 지도가 아직 준비되지 않아 뷰포트를 모를 때. */
  mapPending: boolean;
}

export function renderPlaceList(
  view: PlaceListView,
  selectedId: number | null,
  onPick: (place: OsmPlace) => void,
): void {
  const host = el('place-list');
  const countHost = el('place-list-count');

  if (view.mapPending) {
    countHost.textContent = '';
    host.innerHTML = `<p class="muted">지도를 불러오는 중…</p>`;
    return;
  }

  countHost.textContent = view.total > 0 ? `화면 안 ${fmt(view.total)}곳` : '';

  if (view.places.length === 0) {
    host.innerHTML = `<p class="muted">화면 안에 표시할 음식점이 없습니다. 지도를 옮기거나 확대해 보세요.</p>`;
    return;
  }

  const rows = view.places
    .map((place) => {
      const meta = [AMENITY_LABELS[place.amenity] ?? place.amenity, place.cuisine ? cuisineLabel(place.cuisine) : null]
        .filter(Boolean)
        .join(' · ');
      const on = selectedId !== null && place.id === selectedId;
      return `
        <button class="place${on ? ' place--on' : ''}" data-place-index="${place.index}" aria-pressed="${on}">
          <span class="place__name">${escapeHtml(place.name)}</span>
          <span class="place__meta">${escapeHtml(meta)}</span>
          ${place.address ? `<span class="place__addr">${escapeHtml(place.address)}</span>` : ''}
        </button>`;
    })
    .join('');

  const truncated =
    view.total > view.places.length
      ? `<p class="muted muted--tight">가까운 순 ${fmt(view.places.length)}곳만 표시. 확대하면 좁혀집니다.</p>`
      : '';

  host.innerHTML = `${rows}${truncated}`;

  const byIndex = new Map(view.places.map((p) => [p.index, p]));
  host.querySelectorAll<HTMLButtonElement>('button[data-place-index]').forEach((button) => {
    button.addEventListener('click', () => {
      const place = byIndex.get(Number(button.dataset.placeIndex));
      if (place) onPick(place);
    });
  });
}

// ─────────────────────────────────────────────────────────────────── 뉴스

export function renderNewsTabs(activeKey: string, onPick: (category: NewsCategory) => void): void {
  const host = el('news-tabs');
  host.innerHTML = NEWS_CATEGORIES.map(
    (c) =>
      `<button class="tab${c.key === activeKey ? ' tab--on' : ''}" data-news="${c.key}" aria-pressed="${c.key === activeKey}">${c.label}</button>`,
  ).join('');

  host.querySelectorAll<HTMLButtonElement>('button[data-news]').forEach((button) => {
    button.addEventListener('click', () => {
      const found = NEWS_CATEGORIES.find((c) => c.key === button.dataset.news);
      if (found) onPick(found);
    });
  });
}

export function renderNewsLoading(): void {
  el('news-list').innerHTML = `<p class="muted">불러오는 중…</p>`;
}

export function renderNewsError(message: string): void {
  el('news-list').innerHTML = `<p class="muted">뉴스를 불러오지 못했습니다 — ${escapeHtml(message)}</p>`;
}

export function renderNews(items: NewsItem[]): void {
  if (items.length === 0) {
    el('news-list').innerHTML = `<p class="muted">최근 14일 내 기사가 없습니다.</p>`;
    return;
  }
  el('news-list').innerHTML = items
    .map(
      (item) => `
      <a class="news" href="${escapeAttr(item.link)}" target="_blank" rel="noopener noreferrer">
        <span class="news__title">${escapeHtml(item.title)}</span>
        <span class="news__meta">${escapeHtml(item.source)}${item.publishedAt ? ` · ${relTime(item.publishedAt)}` : ''}</span>
      </a>`,
    )
    .join('');
}

function relTime(ts: number): string {
  const diffMin = Math.round((Date.now() - ts) / 60000);
  if (diffMin < 60) return `${Math.max(1, diffMin)}분 전`;
  const diffHour = Math.round(diffMin / 60);
  if (diffHour < 24) return `${diffHour}시간 전`;
  return `${Math.round(diffHour / 24)}일 전`;
}

// ───────────────────────────────────────────────────────────── 선택 상세

/** 미쉐린 주소는 시/도가 빠진 형태라("서초구 반포대로 …") 앞에 지역명을 붙인다. */
function formatAddress(row: MichelinDataset['restaurants'][number]): string | null {
  if (!row.streetAddress) return row.city;
  const region = row.city ? (CITY_LABELS[row.city] ?? row.city) : '';
  return region ? `${region} ${row.streetAddress}` : row.streetAddress;
}

const CITY_LABELS: Record<string, string> = { Seoul: '서울', Busan: '부산' };

export function renderSelection(selected: SelectedPlace | null): void {
  const host = el('selection-detail');
  if (!selected) {
    host.innerHTML = `<p class="muted">지도에서 표식을 누르거나 목록에서 고르면 상세가 표시됩니다.</p>`;
    return;
  }
  host.innerHTML =
    selected.kind === 'michelin' ? michelinDetail(selected.row) : osmDetail(selected.row);
}

function michelinDetail(row: MichelinRestaurant): string {
  const style = DISTINCTIONS[row.distinction];
  return `
    <h3 class="detail__name">${escapeHtml(row.name)}</h3>
    <p class="detail__badges">
      <span class="badge">${swatch(row.distinction)}${style.label}</span>
      ${row.cuisine ? `<span class="badge badge--plain">${escapeHtml(row.cuisine)}</span>` : ''}
      ${row.priceBand ? `<span class="badge badge--plain" title="${escapeAttr(priceBandTitle(row.priceLevel))}">${row.priceBand}</span>` : ''}
    </p>
    <dl class="detail__grid">
      <dt>주소</dt><dd>${escapeHtml(formatAddress(row) ?? '—')}</dd>
      <dt>좌표</dt><dd class="detail__nums">${row.lat.toFixed(5)}, ${row.lng.toFixed(5)}</dd>
    </dl>
    <div class="detail__links">
      ${row.url ? `<a class="detail__link" href="${escapeAttr(row.url)}" target="_blank" rel="noopener noreferrer">미쉐린 가이드에서 보기 ↗</a>` : ''}
      <a class="detail__link" href="${escapeAttr(naverMapUrl(row))}" target="_blank" rel="noopener noreferrer">네이버 지도에서 보기 ↗</a>
    </div>`;
}

function osmDetail(place: OsmPlace): string {
  const region = place.region;
  return `
    <h3 class="detail__name">${escapeHtml(place.name)}</h3>
    <p class="detail__badges">
      <span class="badge badge--plain">${AMENITY_LABELS[place.amenity] ?? place.amenity}</span>
      ${place.cuisine ? `<span class="badge badge--plain">${escapeHtml(cuisineLabel(place.cuisine))}</span>` : ''}
      <span class="badge badge--plain">OSM</span>
    </p>
    <dl class="detail__grid">
      <dt>주소</dt><dd>${escapeHtml(place.address ? `${region} ${place.address}` : '—')}</dd>
      <dt>좌표</dt><dd class="detail__nums">${place.lat.toFixed(5)}, ${place.lng.toFixed(5)}</dd>
    </dl>
    <div class="detail__links">
      <a class="detail__link" href="${escapeAttr(naverMapUrlForOsm(place))}" target="_blank" rel="noopener noreferrer">네이버 지도에서 보기 ↗</a>
      <a class="detail__link" href="${escapeAttr(osmNodeUrl(place.id))}" target="_blank" rel="noopener noreferrer">OSM 원본 보기 ↗</a>
    </div>`;
}

/** ₩ 개수는 미쉐린의 가격대 등급이다. 상세 페이지의 priceRange 문구를 그대로 쓴다. */
const PRICE_BAND_TITLES = ['망설이지 마세요', '즐거운 식사', '특별한 날', '아주 특별한 날을 위해'];

function priceBandTitle(level: number | null): string {
  if (!level) return '미쉐린 가격대';
  return `미쉐린 가격대 — ${PRICE_BAND_TITLES[level - 1] ?? ''}`.trim();
}

// ───────────────────────────────────────────────────────────── 권역 이동

/**
 * 시/도 이동. 17개나 되어 칩으로 늘어놓으면 지도를 덮으므로 선택 목록으로 둔다.
 * 데이터가 없는 시/도는 이동할 곳이 없으니 비활성으로 표시한다.
 */
export function renderRegionJump(
  regions: OsmFoodDataset['regions'],
  activeKey: string,
  onPick: (key: string) => void,
): void {
  const host = el('region-jump');
  const options = [
    `<option value="all"${activeKey === 'all' ? ' selected' : ''}>${REGION_VIEWS.all.label}</option>`,
    ...regions.map((r) => {
      const disabled = !r.extent || r.count === 0;
      return `<option value="${r.key}"${activeKey === r.key ? ' selected' : ''}${disabled ? ' disabled' : ''}>${r.short} (${fmt(r.count)})</option>`;
    }),
  ].join('');

  host.innerHTML = `
    <label class="regionpick">
      <span class="regionpick__label">시/도</span>
      <select class="regionpick__select" id="region-select" aria-label="시/도 이동">${options}</select>
    </label>`;

  el<HTMLSelectElement>('region-select').addEventListener('change', (event) => {
    onPick((event.target as HTMLSelectElement).value);
  });
}

// ───────────────────────────────────────────────────────────────── 툴팁

export function renderTooltip(payload: { x: number; y: number; lines: string[] } | null): void {
  const host = el('map-tooltip');
  if (!payload) {
    host.hidden = true;
    return;
  }
  host.hidden = false;
  host.style.transform = `translate(${payload.x + 14}px, ${payload.y + 14}px)`;
  host.innerHTML = payload.lines
    .map((line, i) => `<span class="${i === 0 ? 'tip__title' : 'tip__meta'}">${escapeHtml(line)}</span>`)
    .join('');
}

// ───────────────────────────────────────────────────────────────── 유틸

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

const escapeAttr = escapeHtml;
