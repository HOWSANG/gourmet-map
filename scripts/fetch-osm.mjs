#!/usr/bin/env node
// OpenStreetMap(Overpass API)에서 서울·부산 음식점/카페/패스트푸드를 수집해
// data/osm-food-kr.json 으로 저장한다.
//
// 5만 건 규모라 좌표·업종·요리종류를 컬럼 배열로 눕혀서(columnar) 담는다.
// 객체 배열로 두면 파일이 3배 이상 커지고 파싱도 느려진다.
//
// 실행: npm run fetch:osm
//
// 기본은 이어받기다 — 지난 결과에 들어 있는 시/도는 그대로 재사용하고 빠진 것만
// 새로 받는다. 특정 시/도를 강제로 다시 받으려면 ISO 코드를 넘긴다:
//   node scripts/fetch-osm.mjs --refresh KR-29,KR-41
//   node scripts/fetch-osm.mjs --refresh all

import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'public/data/osm-food-kr.json');

/**
 * 본 서버가 바쁘면 runtime error 를 XML 로 돌려주므로 미러로 넘어간다.
 *
 * 순서가 중요하다 — 미러는 DB 가 뒤처질 수 있다(private.coffee 는 실측 시점에
 * 2026-06-01 기준, 두 달 전이었다). 그래서 본 서버를 1순위로 두고, 권역별로
 * 어느 엔드포인트의 어느 시점 데이터를 받았는지 기록해 섞임을 드러낸다.
 */
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
// overpass.osm.jp 는 뺐다 — TLS 인증서가 만료돼 curl 이 곧바로 실패한다.

/**
 * 전국 17개 시/도. bbox 대신 OSM 행정경계(ISO3166-2)로 잘라야 대마도·북한 쪽이
 * 섞이지 않고, 각 지점에 시/도를 정확히 붙일 수 있다. 질의도 시/도 단위로
 * 쪼개지므로 한 번에 전국을 긁다 타임아웃 나는 것도 피한다.
 *
 * short 는 네이버 검색 질의와 UI 라벨에 쓴다 — 검색에는 '경기도'보다 '경기'가 낫다.
 */
const PROVINCES = [
  { key: 'KR-11', label: '서울특별시', short: '서울' },
  { key: 'KR-26', label: '부산광역시', short: '부산' },
  { key: 'KR-27', label: '대구광역시', short: '대구' },
  { key: 'KR-28', label: '인천광역시', short: '인천' },
  { key: 'KR-29', label: '광주광역시', short: '광주' },
  { key: 'KR-30', label: '대전광역시', short: '대전' },
  { key: 'KR-31', label: '울산광역시', short: '울산' },
  { key: 'KR-50', label: '세종특별자치시', short: '세종' },
  { key: 'KR-41', label: '경기도', short: '경기' },
  { key: 'KR-42', label: '강원특별자치도', short: '강원' },
  { key: 'KR-43', label: '충청북도', short: '충북' },
  { key: 'KR-44', label: '충청남도', short: '충남' },
  { key: 'KR-45', label: '전북특별자치도', short: '전북' },
  { key: 'KR-46', label: '전라남도', short: '전남' },
  { key: 'KR-47', label: '경상북도', short: '경북' },
  { key: 'KR-48', label: '경상남도', short: '경남' },
  { key: 'KR-49', label: '제주특별자치도', short: '제주' },
];

const AMENITIES = ['restaurant', 'fast_food', 'cafe'];

/** --refresh KR-29,KR-41 | --refresh all */
const REFRESH = (() => {
  const i = process.argv.indexOf('--refresh');
  if (i === -1) return new Set();
  const raw = (process.argv[i + 1] ?? '').trim();
  if (raw === 'all') return 'all';
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean),
  );
})();

const shouldRefresh = (isoCode) => REFRESH === 'all' || REFRESH.has(isoCode);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function query(isoCode) {
  return [
    '[out:json][timeout:180];',
    `area["ISO3166-2"="${isoCode}"]->.a;`,
    `node["amenity"~"^(${AMENITIES.join('|')})$"](area.a);`,
    'out body;',
  ].join('\n');
}

async function overpass(isoCode) {
  // Overpass 는 대용량 응답에서 Node fetch 보다 curl 이 안정적이고,
  // 미쉐린 수집기와 같은 방식으로 통일해 둔다.
  let lastError = null;
  for (const endpoint of ENDPOINTS) {
    // curl 자체가 실패할 수도 있다(TLS 만료, DNS, 타임아웃). 이걸 잡지 않으면
    // 예외가 루프를 뚫고 나가 남은 엔드포인트를 시도조차 못 한다.
    let stdout;
    try {
      ({ stdout } = await execFileAsync(
        'curl',
        ['-sS', '-m', '240', '--compressed', '-X', 'POST', endpoint, '--data-urlencode', `data=${query(isoCode)}`],
        { maxBuffer: 256 * 1024 * 1024 },
      ));
    } catch (err) {
      lastError = new Error(`${endpoint}: curl 실패 (${String(err.message).split('\n')[0]})`);
      console.warn(`\n  ${lastError.message} — 다음 엔드포인트로`);
      continue;
    }

    // 서버가 바쁘면 JSON 대신 XML 오류 문서가 온다.
    if (!stdout.trimStart().startsWith('{')) {
      lastError = new Error(`${endpoint}: JSON 아닌 응답 (${stdout.length} bytes)`);
      console.warn(`\n  ${lastError.message} — 다음 엔드포인트로`);
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(stdout);
    } catch {
      lastError = new Error(`${endpoint}: JSON 파싱 실패`);
      console.warn(`\n  ${lastError.message} — 다음 엔드포인트로`);
      continue;
    }
    if (!Array.isArray(parsed.elements)) {
      lastError = new Error(`${endpoint}: elements 없는 응답`);
      continue;
    }
    return { payload: parsed, endpoint };
  }
  throw lastError ?? new Error('모든 Overpass 엔드포인트 실패');
}

/**
 * 지난 실행 결과에서 권역별 행을 되살린다. 일부 시/도만 실패했을 때 전국을
 * 다시 받지 않기 위해서다. cuisine 은 사전 인덱스라 문자열로 풀어서 돌려준다.
 */
async function loadPreviousRegions() {
  let prev;
  try {
    prev = JSON.parse(await readFile(OUT, 'utf8'));
  } catch {
    return new Map();
  }
  const c = prev.columns;
  if (!c?.id || !Array.isArray(prev.regions)) return new Map();

  const byRegion = new Map();
  for (let i = 0; i < c.id.length; i += 1) {
    const regionIdx = c.region[i];
    const region = prev.regions[regionIdx];
    if (!region) continue;
    let bucket = byRegion.get(region.key);
    if (!bucket) {
      bucket = { rows: [], source: region.source ?? null };
      byRegion.set(region.key, bucket);
    }
    const cuisineIdx = c.cuisine[i];
    bucket.rows.push({
      id: c.id[i],
      lat: c.lat[i],
      lng: c.lng[i],
      amenity: c.amenity[i],
      cuisine: cuisineIdx >= 0 ? (prev.cuisineDict[cuisineIdx] ?? null) : null,
      name: c.name[i],
      address: c.address[i] ?? '',
    });
  }
  return byRegion;
}

/**
 * 주소 태그를 미쉐린 데이터와 같은 모양("서초구 반포대로 28길 56-3")으로 맞춘다.
 * 시/도는 권역에서 알 수 있으니 넣지 않는다.
 *
 * 태그 구조가 지역마다 다르다:
 *   서울 — addr:city=서울특별시, addr:district=서초구, street, housenumber
 *   경기 — addr:province=경기도, addr:city=부천시, addr:district=오정구(선택), …
 * 그래서 시/도 이름과 같은 조각은 떼고 나머지를 순서대로 잇는다.
 *
 * 충족률도 지역차가 크다 — 서울 표본은 addr:street 81.6%, 경기 표본은 16.5%.
 */
function composeAddress(tags, province) {
  const parts = [
    tags['addr:city'],
    tags['addr:district'] ?? tags['addr:borough'],
    tags['addr:street'],
    tags['addr:housenumber'],
  ]
    .filter(Boolean)
    .filter((p) => p !== province.label && p !== province.short);
  return { address: parts.join(' ').trim() || null };
}

/**
 * cuisine 태그는 "korean;bbq" 처럼 다중값이거나 표기가 갈린다.
 * 첫 값만 취하고 자주 쓰이는 동의어를 하나로 모은다.
 */
const CUISINE_ALIASES = new Map([
  ['coffee', 'coffee_shop'],
  ['cafe', 'coffee_shop'],
  ['bubble_tea', 'coffee_shop'],
  ['korean;bbq', 'korean_bbq'],
  ['bbq', 'korean_bbq'],
  ['barbecue', 'korean_bbq'],
  ['chicken;fried_chicken', 'chicken'],
  ['fried_chicken', 'chicken'],
  ['noodles', 'noodle'],
  ['ramen', 'japanese'],
  ['sushi', 'japanese'],
  ['pizza;italian', 'pizza'],
  ['burger;fast_food', 'burger'],
  ['hamburger', 'burger'],
]);

function normalizeCuisine(raw) {
  if (!raw) return null;
  const first = raw.split(';')[0].trim().toLowerCase().replace(/\s+/g, '_');
  if (!first) return null;
  return CUISINE_ALIASES.get(raw.trim().toLowerCase()) ?? CUISINE_ALIASES.get(first) ?? first;
}

async function main() {
  const cols = {
    id: [],
    lat: [],
    lng: [],
    amenity: [],
    cuisine: [],
    name: [],
    region: [],
    // 목록 패널과 네이버 검색 질의에 쓴다. 없으면 빈 문자열.
    address: [],
  };
  const cuisineDict = [];
  const cuisineIndex = new Map();
  let osmTimestamp = null;

  const cuisineId = (value) => {
    if (value === null || value === undefined || value === '') return -1;
    let id = cuisineIndex.get(value);
    if (id === undefined) {
      id = cuisineDict.length;
      cuisineDict.push(value);
      cuisineIndex.set(value, id);
    }
    return id;
  };

  // 권역별 경계 — 앱의 '시/도 이동' 이 이걸로 화면을 맞춘다.
  const extents = PROVINCES.map(() => null);
  const perRegionCount = PROVINCES.map(() => 0);
  /** 권역별 출처 — 미러가 뒤처지면 여기서 드러난다. */
  const provenance = PROVINCES.map(() => null);
  /** 상호가 없어서 버린 노드 수 — 조용히 버리지 않고 남긴다. */
  let dropped = 0;

  // 일부 시/도만 실패했을 때 전국을 다시 받지 않도록 지난 결과를 물려받는다.
  const previous = await loadPreviousRegions();

  /** 한 행을 컬럼 배열에 밀어 넣고 권역 경계를 넓힌다. */
  const push = (regionId, row) => {
    cols.id.push(row.id);
    cols.lat.push(row.lat);
    cols.lng.push(row.lng);
    cols.amenity.push(row.amenity);
    cols.cuisine.push(cuisineId(row.cuisine));
    cols.name.push(row.name);
    cols.region.push(regionId);
    cols.address.push(row.address ?? '');

    const ext = extents[regionId];
    if (ext) {
      ext[0] = Math.min(ext[0], row.lat);
      ext[1] = Math.min(ext[1], row.lng);
      ext[2] = Math.max(ext[2], row.lat);
      ext[3] = Math.max(ext[3], row.lng);
    } else {
      extents[regionId] = [row.lat, row.lng, row.lat, row.lng];
    }
  };

  for (const [regionId, province] of PROVINCES.entries()) {
    process.stdout.write(`[${regionId + 1}/${PROVINCES.length}] ${province.label} ... `);

    const reusable = shouldRefresh(province.key) ? null : previous.get(province.key);
    if (reusable && reusable.rows.length > 0 && reusable.source) {
      for (const row of reusable.rows) push(regionId, row);
      perRegionCount[regionId] = reusable.rows.length;
      provenance[regionId] = reusable.source;
      osmTimestamp ??= reusable.source.osmTimestamp ?? null;
      console.log(`${reusable.rows.length.toLocaleString()}건 (기존 결과 재사용)`);
      continue;
    }

    await sleep(1500); // Overpass 예의상 대기

    let payload;
    let endpoint;
    try {
      ({ payload, endpoint } = await overpass(province.key));
    } catch (err) {
      console.log(`실패 (${err.message})`);
      continue;
    }
    const regionStamp = payload.osm3s?.timestamp_osm_base ?? null;
    provenance[regionId] = { endpoint, osmTimestamp: regionStamp };
    osmTimestamp ??= regionStamp;

    let kept = 0;
    for (const el of payload.elements) {
      if (el.type !== 'node' || typeof el.lat !== 'number' || typeof el.lon !== 'number') continue;
      const tags = el.tags ?? {};
      const amenityId = AMENITIES.indexOf(tags.amenity);
      if (amenityId === -1) continue;

      // 상호 없는 노드는 버린다. 목록에서는 '(이름 없음)' 으로만 보여 쓸모가 없고,
      // 밀도·업종 집계에 남으면 실제보다 부풀려 센다. OSM 에서 이런 노드는 보통
      // 위치만 찍고 상호를 안 넣은 미완성 매핑이다(폐업은 disused:amenity 로
      // 표시되거나 삭제되므로 애초에 amenity 필터에 걸리지 않는다).
      const name = tags['name:ko'] ?? tags.name ?? '';
      if (!name.trim()) {
        dropped += 1;
        continue;
      }

      const { address } = composeAddress(tags, province);
      push(regionId, {
        id: el.id,
        lat: Number(el.lat.toFixed(5)),
        lng: Number(el.lon.toFixed(5)),
        amenity: amenityId,
        cuisine: normalizeCuisine(tags.cuisine),
        name,
        address: address ?? '',
      });
      kept += 1;
    }
    perRegionCount[regionId] = kept;
    console.log(`${kept.toLocaleString()}건`);
  }

  // 상위 요리종류 요약 — 앱의 업종 분포 패널이 이걸 그대로 쓴다.
  const cuisineCounts = new Map();
  for (const id of cols.cuisine) {
    if (id === -1) continue;
    cuisineCounts.set(id, (cuisineCounts.get(id) ?? 0) + 1);
  }
  const topCuisines = [...cuisineCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 40)
    .map(([id, count]) => ({ cuisine: cuisineDict[id], count }));

  const payload = {
    source: 'OpenStreetMap via Overpass API',
    license: 'ODbL 1.0 — © OpenStreetMap contributors',
    fetchedAt: new Date().toISOString(),
    osmTimestamp,
    regions: PROVINCES.map((p, i) => ({
      key: p.key,
      label: p.label,
      short: p.short,
      count: perRegionCount[i],
      // [minLat, minLng, maxLat, maxLng] — 수집된 지점들의 실제 경계
      extent: extents[i],
      source: provenance[i],
    })),
    amenities: AMENITIES,
    cuisineDict,
    count: cols.lat.length,
    /**
     * 상호가 없어 제외한 노드 수. count 에는 포함되지 않는다.
     * 이번 실행에서 새로 받은 권역만 센다 — 재사용한 권역의 제외분은 알 수 없다.
     */
    droppedUnnamed: dropped,
    withAddress: cols.address.filter(Boolean).length,
    withCuisine: cols.cuisine.filter((c) => c !== -1).length,
    topCuisines,
    columns: cols,
  };

  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(payload), 'utf8');
  console.log(`\n총 ${cols.lat.length.toLocaleString()}건 저장 → ${OUT}`);
  console.log(
    `주소 ${payload.withAddress.toLocaleString()} · cuisine ${payload.withCuisine.toLocaleString()} · 상호 없어 제외 ${dropped.toLocaleString()}(이번 실행분)`,
  );

  // 권역마다 다른 시점의 스냅샷이 섞이면 밀도 비교가 왜곡된다 — 반드시 알린다.
  const stamps = [...new Set(provenance.filter(Boolean).map((p) => p.osmTimestamp?.slice(0, 10)))];
  if (stamps.length > 1) {
    console.warn(`\n주의: 권역별 OSM 기준일이 섞였습니다 → ${stamps.sort().join(', ')}`);
    for (const [i, p] of provenance.entries()) {
      if (p) console.warn(`  ${PROVINCES[i].short}: ${p.osmTimestamp?.slice(0, 10)}  ${new URL(p.endpoint).host}`);
    }
  } else {
    console.log(`OSM 기준일 ${stamps[0] ?? '?'} (전 권역 동일)`);
  }
  const missing = PROVINCES.filter((_, i) => !provenance[i]).map((p) => p.short);
  if (missing.length > 0) console.warn(`수집 실패 권역: ${missing.join(', ')}`);
  console.log(`요리종류 ${cuisineDict.length}종, 상위: ${topCuisines.slice(0, 8).map((c) => `${c.cuisine}(${c.count})`).join(', ')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
