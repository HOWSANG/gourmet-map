#!/usr/bin/env node
// OpenStreetMap(Overpass API)에서 서울·부산 음식점/카페/패스트푸드를 수집해
// data/osm-food-kr.json 으로 저장한다.
//
// 5만 건 규모라 좌표·업종·요리종류를 컬럼 배열로 눕혀서(columnar) 담는다.
// 객체 배열로 두면 파일이 3배 이상 커지고 파싱도 느려진다.
//
// 실행: npm run fetch:osm

import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'public/data/osm-food-kr.json');

// 본 서버가 바쁘면 runtime error 를 XML 로 돌려준다 — 미러로 넘어간다.
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

/** 수집 대상 권역 — 미쉐린 셀렉션이 서울/부산에만 있어 두 권역으로 맞췄다. */
const REGIONS = [
  { key: 'seoul', label: '서울권', bbox: [37.41, 126.76, 37.71, 127.19] },
  { key: 'busan', label: '부산권', bbox: [35.03, 128.78, 35.39, 129.31] },
];

const AMENITIES = ['restaurant', 'fast_food', 'cafe'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function query(bbox) {
  const b = bbox.join(',');
  return [
    '[out:json][timeout:170];',
    `node["amenity"~"^(${AMENITIES.join('|')})$"](${b});`,
    'out body;',
  ].join('\n');
}

async function overpass(bbox) {
  // Overpass 는 대용량 응답에서 Node fetch 보다 curl 이 안정적이고,
  // 미쉐린 수집기와 같은 방식으로 통일해 둔다.
  let lastError = null;
  for (const endpoint of ENDPOINTS) {
    const { stdout } = await execFileAsync(
      'curl',
      ['-sS', '-m', '240', '--compressed', '-X', 'POST', endpoint, '--data-urlencode', `data=${query(bbox)}`],
      { maxBuffer: 256 * 1024 * 1024 },
    );
    // 서버가 바쁘면 JSON 대신 XML 오류 문서가 온다.
    if (!stdout.trimStart().startsWith('{')) {
      lastError = new Error(`${endpoint}: JSON 아닌 응답 (${stdout.length} bytes)`);
      console.warn(`\n  ${lastError.message} — 다음 엔드포인트로`);
      continue;
    }
    const parsed = JSON.parse(stdout);
    if (!Array.isArray(parsed.elements)) {
      lastError = new Error(`${endpoint}: elements 없는 응답`);
      continue;
    }
    return parsed;
  }
  throw lastError ?? new Error('모든 Overpass 엔드포인트 실패');
}

/**
 * 주소 태그를 미쉐린 데이터와 같은 모양("서초구 강남대로91길 18")으로 맞춘다.
 * 시/도는 권역에서 알 수 있으니 넣지 않는다. 표본 기준 약 82% 가 채워진다.
 */
function composeAddress(tags) {
  const district = tags['addr:district'] ?? tags['addr:borough'] ?? null;
  const street = tags['addr:street'] ?? null;
  const number = tags['addr:housenumber'] ?? null;
  const line = [district, street, number].filter(Boolean).join(' ').trim();
  return { address: line || null, district };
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
    if (value === null) return -1;
    let id = cuisineIndex.get(value);
    if (id === undefined) {
      id = cuisineDict.length;
      cuisineDict.push(value);
      cuisineIndex.set(value, id);
    }
    return id;
  };

  for (const [regionId, region] of REGIONS.entries()) {
    if (regionId > 0) await sleep(2000); // Overpass 예의상 대기
    process.stdout.write(`${region.label} 수집 중... `);
    const payload = await overpass(region.bbox);
    osmTimestamp ??= payload.osm3s?.timestamp_osm_base ?? null;

    let kept = 0;
    for (const el of payload.elements) {
      if (el.type !== 'node' || typeof el.lat !== 'number' || typeof el.lon !== 'number') continue;
      const tags = el.tags ?? {};
      const amenityId = AMENITIES.indexOf(tags.amenity);
      if (amenityId === -1) continue;

      const { address } = composeAddress(tags);
      cols.id.push(el.id);
      cols.lat.push(Number(el.lat.toFixed(5)));
      cols.lng.push(Number(el.lon.toFixed(5)));
      cols.amenity.push(amenityId);
      cols.cuisine.push(cuisineId(normalizeCuisine(tags.cuisine)));
      cols.name.push(tags['name:ko'] ?? tags.name ?? '');
      cols.region.push(regionId);
      cols.address.push(address ?? '');
      kept += 1;
    }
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
    regions: REGIONS.map((r) => ({ key: r.key, label: r.label, bbox: r.bbox })),
    amenities: AMENITIES,
    cuisineDict,
    count: cols.lat.length,
    withName: cols.name.filter(Boolean).length,
    withAddress: cols.address.filter(Boolean).length,
    withCuisine: cols.cuisine.filter((c) => c !== -1).length,
    topCuisines,
    columns: cols,
  };

  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(payload), 'utf8');
  console.log(`\n총 ${cols.lat.length.toLocaleString()}건 저장 → ${OUT}`);
  console.log(
    `이름 ${payload.withName.toLocaleString()} · 주소 ${payload.withAddress.toLocaleString()} · cuisine ${payload.withCuisine.toLocaleString()}`,
  );
  console.log(`요리종류 ${cuisineDict.length}종, 상위: ${topCuisines.slice(0, 8).map((c) => `${c.cuisine}(${c.count})`).join(', ')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
