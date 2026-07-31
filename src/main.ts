import 'maplibre-gl/dist/maplibre-gl.css';
import '@/styles.css';

import { GourmetMap, POI_MIN_ZOOM, type MapState } from '@/map/GourmetMap';
import { loadMichelin, loadOsmFood, toPoints } from '@/services/datasets';
import { NEWS_CATEGORIES, fetchNews, type NewsCategory } from '@/services/news';
import type { Distinction, RegionKey } from '@/config/theme';
import { DISTINCTION_ORDER } from '@/config/theme';
import type { MichelinDataset, MichelinRestaurant, OsmFoodDataset } from '@/types';
import {
  renderCuisineBreakdown,
  renderDistinctionFilters,
  renderLayerToggles,
  renderLegend,
  renderNews,
  renderNewsError,
  renderNewsLoading,
  renderNewsTabs,
  renderRegionJump,
  renderSelection,
  renderSourceTabs,
  renderStatus,
  renderTooltip,
  type SourceTab,
} from '@/ui/panels';

const state: MapState = {
  showMichelin: true,
  showDensity: true,
  showPois: true,
  distinctions: new Set<Distinction>(DISTINCTION_ORDER),
  cuisineFilter: null,
};

let region: RegionKey = 'all';
let sourceTab: SourceTab = 'michelin';
let newsCategory: NewsCategory = NEWS_CATEGORIES[0] as NewsCategory;
let michelinData: MichelinDataset | null = null;
let osmData: OsmFoodDataset | null = null;

/**
 * 지도는 WebGL 이 있어야 뜬다. 없는 환경(구형 브라우저·GPU 차단·헤드리스)에서
 * 생성이 던지면 패널까지 같이 죽지 않도록 여기서 끊어 둔다.
 */
let map: GourmetMap | null = null;

function createMap(): void {
  try {
    map = new GourmetMap(document.getElementById('map') as HTMLElement, state, {
      onHover: (payload) => renderTooltip(payload),
      onSelect: (row: MichelinRestaurant | null) => renderSelection(row),
    });
    map.onMoveEnd(() => {
      const hint = document.querySelector<HTMLElement>('input[data-layer="showPois"] ~ .toggle__hint');
      if (hint) {
        hint.textContent = (map?.getZoom() ?? 0) >= POI_MIN_ZOOM ? '표시 중' : `줌 ${POI_MIN_ZOOM} 이상`;
      }
    });
    // 개발 중 좌표 변환·줌 조작을 콘솔/자동화에서 쓰기 위한 핸들.
    if (import.meta.env.DEV) {
      (window as unknown as { __gourmetMap?: GourmetMap }).__gourmetMap = map;
    }
  } catch (err) {
    console.error('지도 초기화 실패', err);
    const host = document.getElementById('map');
    if (host) {
      host.innerHTML = `<p class="muted" style="padding:16px">지도를 초기화할 수 없습니다 (WebGL 미지원). 좌·우 패널의 집계와 뉴스는 그대로 동작합니다.</p>`;
    }
  }
}

function pushState(): void {
  map?.setState({ ...state, distinctions: new Set(state.distinctions) });
}

/**
 * 컨트롤은 전부 여기서 다시 그린다. 콜백은 상태만 바꾸고 이 함수를 부르므로
 * 렌더 함수 안에서 다시 렌더를 엮을 필요가 없다.
 */
function wireControls(): void {
  renderSourceTabs(sourceTab, (tab) => {
    sourceTab = tab;
    // 탭은 컨트롤을 묶어 보여줄 뿐이라 레이어 표시 상태는 건드리지 않는다 —
    // 탭을 옮겼다고 지도에서 뭔가 사라지면 놀라게 된다.
    wireControls();
  });

  const toggles = {
    showMichelin: state.showMichelin,
    showDensity: state.showDensity,
    showPois: state.showPois,
  };
  const onToggle = (next: typeof toggles) => {
    Object.assign(state, next);
    apply();
  };
  // 숨은 탭의 컨트롤은 다시 그릴 필요가 없다.
  renderLayerToggles(sourceTab, toggles, onToggle);

  renderRegionJump(region, (key) => {
    region = key;
    map?.flyToRegion(key);
    wireControls();
  });

  if (sourceTab === 'michelin' && michelinData) {
    renderDistinctionFilters(michelinData.byDistinction, state.distinctions, (distinction, on) => {
      if (on) state.distinctions.add(distinction);
      else state.distinctions.delete(distinction);
      apply();
    });
  }

  if (sourceTab === 'general' && osmData) {
    renderCuisineBreakdown(osmData, state.cuisineFilter, (cuisine) => {
      state.cuisineFilter = cuisine;
      apply();
    });
  }
}

/** 상태 변경 → 지도 갱신 + 컨트롤 재렌더를 한 곳에서 묶는다. */
function apply(): void {
  pushState();
  wireControls();
}

async function loadNews(): Promise<void> {
  renderNewsTabs(newsCategory.key, (category) => {
    newsCategory = category;
    void loadNews();
  });
  renderNewsLoading();
  try {
    renderNews(await fetchNews(newsCategory));
  } catch (err) {
    renderNewsError(err instanceof Error ? err.message : String(err));
  }
}

async function boot(): Promise<void> {
  renderLegend();
  renderSelection(null);
  wireControls();
  createMap();
  void loadNews();

  const [michelin, osm] = await Promise.all([loadMichelin(), loadOsmFood()]);
  michelinData = michelin;
  osmData = osm;

  renderStatus(michelin, osm);
  map?.setMichelin(michelin.restaurants);
  map?.setPois(toPoints(osm));
  wireControls();
}

document.getElementById('news-refresh')?.addEventListener('click', () => void loadNews());

void boot().catch((err) => {
  console.error(err);
  const strip = document.getElementById('status-strip');
  if (strip) strip.textContent = `데이터 로드 실패: ${err instanceof Error ? err.message : String(err)}`;
});
