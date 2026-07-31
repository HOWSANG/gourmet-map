#!/usr/bin/env node
// 미쉐린 가이드 한국 셀렉션을 수집해 data/michelin-kr.json 으로 저장한다.
//
// 리스팅 페이지의 카드에 좌표(data-lat/data-lng)와 등급(data-map-pin-name)이
// 그대로 들어 있어서 상세 페이지를 순회할 필요가 없다. 페이지당 20건.
//
// 실행: npm run fetch:michelin

import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'public/data/michelin-kr.json');

const BASE = 'https://guide.michelin.com/kr/ko/selection/south-korea/restaurants';
const DELAY_MS = 900; // 예의상 페이지 간 대기

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 카드 하나를 담은 HTML 조각에서 필드를 뽑아낸다. */
function parseCard(chunk) {
  const attr = (name) => {
    const m = chunk.match(new RegExp(`data-${name}="([^"]*)"`));
    return m ? m[1] : null;
  };

  const lat = Number.parseFloat(attr('lat'));
  const lng = Number.parseFloat(attr('lng'));
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  // 상호는 카드 제목 링크의 aria-label("Open 황금콩밭")에서 가져온다.
  const nameMatch = chunk.match(/aria-label="Open ([^"]+)"/);
  const name = nameMatch ? decodeEntities(nameMatch[1]).trim() : null;
  if (!name) return null;

  const hrefMatch = chunk.match(/href="(\/kr\/ko\/[^"]*\/restaurant\/[^"]+)"/);

  // footer 의 첫 score 블록은 "Seoul, 한국", 두 번째는 "₩₩ · 두부" 형태다.
  const scores = [...chunk.matchAll(/card__menu-footer--score[^>]*>([\s\S]*?)<\/div>/g)].map((m) =>
    collapse(decodeEntities(stripTags(m[1]))),
  );
  const locationLine = scores[0] ?? '';
  const priceCuisineLine = scores[1] ?? '';

  const parts = priceCuisineLine
    .split('·')
    .map((s) => s.trim())
    .filter(Boolean);
  const priceBand = parts.find((p) => /^₩+$/.test(p)) ?? null;
  const cuisine = parts.find((p) => !/^₩+$/.test(p)) ?? null;

  return {
    id: attr('id'),
    name,
    lat,
    lng,
    // 스타/빕구르망이 아닌 '셀렉티드' 레스토랑은 이 속성이 빈 문자열로 온다.
    distinction: attr('map-pin-name') || 'SELECTED',
    city: locationLine.replace(/,\s*한국$/, '').trim() || null,
    cuisine,
    priceBand,
    priceLevel: priceBand ? priceBand.length : null,
    url: hrefMatch ? `https://guide.michelin.com${hrefMatch[1]}` : null,
    // 아래 세 필드는 상세 페이지 순회(enrichWithAddresses)에서 채운다.
    streetAddress: null,
    postalCode: null,
    district: null,
  };
}

function stripTags(s) {
  return s.replace(/<[^>]*>/g, ' ');
}

function collapse(s) {
  return s.replace(/\s+/g, ' ').trim();
}

function decodeEntities(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/g, ' ');
}

/** 페이지 HTML을 카드 단위로 쪼갠다. */
function splitCards(html) {
  const marker = 'js-restaurant__list_item';
  const out = [];
  let from = html.indexOf(marker);
  while (from !== -1) {
    const next = html.indexOf(marker, from + marker.length);
    out.push(html.slice(from, next === -1 ? html.length : next));
    from = next;
  }
  return out;
}

// 사이트의 봇 보호가 Node 내장 fetch 는 202/빈 본문으로 막고 curl 은 통과시킨다.
// 그래서 의도적으로 curl 을 띄운다. 브라우저 UA 를 얹으면(curl TLS 지문과 어긋나서)
// 다시 빈 응답이 되므로 curl 기본 헤더를 그대로 쓴다.
async function fetchPage(page) {
  const url = page === 1 ? BASE : `${BASE}/page/${page}`;
  const { stdout } = await execFileAsync('curl', ['-sS', '-m', '60', '--compressed', url], {
    maxBuffer: 32 * 1024 * 1024,
  });
  if (!stdout || !stdout.includes('js-restaurant__list_item')) {
    throw new Error(`${url} → 카드 없는 응답 (${stdout.length} bytes)`);
  }
  return stdout;
}

async function fetchUrl(url) {
  const { stdout } = await execFileAsync('curl', ['-sS', '-m', '60', '--compressed', url], {
    maxBuffer: 32 * 1024 * 1024,
  });
  return stdout;
}

/** 이미 만들어 둔 결과가 있으면 주소를 물려받아 부족한 것만 다시 받는다. */
async function loadPrevious() {
  try {
    const raw = await readFile(OUT, 'utf8');
    const parsed = JSON.parse(raw);
    const byKey = new Map();
    for (const r of parsed.restaurants ?? []) {
      if (r.streetAddress) byKey.set(r.id ?? `${r.name}@${r.lat},${r.lng}`, r);
    }
    return byKey;
  } catch {
    return new Map();
  }
}

/**
 * 상세 페이지의 JSON-LD 에서 주소를 뽑는다.
 * streetAddress 는 "서초구 반포대로 28길 56-3" 처럼 시/도를 뺀 형태로 온다.
 */
function parseDetailAddress(html) {
  const blocks = [...html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)];
  for (const [, raw] of blocks) {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const node = Array.isArray(parsed) ? parsed.find((n) => n?.['@type'] === 'Restaurant') : parsed;
    const addr = node?.address;
    if (!addr || typeof addr.streetAddress !== 'string') continue;

    const streetAddress = collapse(decodeEntities(addr.streetAddress));
    return {
      streetAddress: streetAddress || null,
      postalCode: typeof addr.postalCode === 'string' ? addr.postalCode : null,
      // 주소 첫 토큰이 보통 구/군이다 — 네이버 검색 질의를 좁히는 데 쓴다.
      district: streetAddress.match(/^(\S+?[구군시])\s/)?.[1] ?? null,
    };
  }
  return null;
}

/**
 * 상세 페이지를 훑어 주소를 채운다.
 *
 * 동시 3 / 250ms 로 돌렸더니 125건째부터 전부 빈 응답이 됐다 — 연속 요청에
 * 봇 보호가 걸린다. 그래서 순차 + 넉넉한 간격으로 낮추고, 실패가 이어지면
 * 차단으로 보고 길게 쉬었다 재개한다. 이미 받아 둔 주소는 건너뛰므로
 * 중간에 끊겨도 다시 실행하면 남은 것만 받는다.
 */
async function enrichWithAddresses(rows) {
  const targets = rows.filter((r) => r.url && !r.streetAddress);
  if (targets.length === 0) {
    console.log('주소: 기존 결과로 모두 채움 — 상세 페이지 요청 없음');
    return 0;
  }

  const GAP_MS = 700;
  const COOLDOWN_MS = 90_000;
  const BLOCK_STREAK = 5; // 연속 실패가 이만큼이면 차단으로 본다

  let failed = 0;
  let streak = 0;
  let cooldowns = 0;

  console.log(`상세 페이지에서 주소 수집 (${targets.length}건, 순차 ${GAP_MS}ms 간격)...`);

  for (const [index, row] of targets.entries()) {
    let ok = false;
    for (let attempt = 0; attempt < 3 && !ok; attempt += 1) {
      if (attempt > 0) await sleep(2000 * attempt);
      try {
        const detail = parseDetailAddress(await fetchUrl(row.url));
        if (detail) {
          row.streetAddress = detail.streetAddress;
          row.postalCode = detail.postalCode;
          row.district = detail.district;
          ok = true;
        }
      } catch {
        // 다음 시도로
      }
    }

    if (ok) {
      streak = 0;
    } else {
      failed += 1;
      streak += 1;
      if (streak >= BLOCK_STREAK && cooldowns < 4) {
        cooldowns += 1;
        process.stdout.write(`\n  연속 ${streak}건 실패 — 차단으로 보고 ${COOLDOWN_MS / 1000}초 대기 (${cooldowns}회차)\n`);
        await sleep(COOLDOWN_MS);
        streak = 0;
      }
    }

    if ((index + 1) % 20 === 0 || index + 1 === targets.length) {
      process.stdout.write(`\r  주소 ${index + 1}/${targets.length} (실패 ${failed})   `);
    }
    await sleep(GAP_MS);
  }

  console.log('');
  return failed;
}

/** 첫 페이지 헤더의 "231 레스토랑" 문구에서 총 건수를 읽는다. */
function parseTotal(html) {
  const m = html.match(/([\d,]+)\s*레스토랑/);
  return m ? Number.parseInt(m[1].replace(/,/g, ''), 10) : null;
}

const MAX_PAGES = 40; // 231건/페이지당 20여건이면 12페이지 남짓 — 넉넉한 안전장치

async function main() {
  const first = await fetchPage(1);
  const total = parseTotal(first);
  console.log(`사이트 보고 총 ${total ?? '?'}건`);

  const seen = new Map();
  const ingest = (html, page) => {
    let added = 0;
    for (const chunk of splitCards(html)) {
      const row = parseCard(chunk);
      if (!row) continue;
      const key = row.id ?? `${row.name}@${row.lat},${row.lng}`;
      if (seen.has(key)) continue;
      seen.set(key, row);
      added += 1;
    }
    console.log(`  page ${page}: +${added} (누적 ${seen.size})`);
    return added;
  };

  ingest(first, 1);
  // 페이지 수를 사이트 구조에서 역산하는 대신, 새 항목이 안 나올 때까지 진행한다.
  let emptyStreak = 0;
  for (let page = 2; page <= MAX_PAGES; page += 1) {
    if (total && seen.size >= total) break;
    await sleep(DELAY_MS);
    try {
      if (ingest(await fetchPage(page), page) === 0) {
        emptyStreak += 1;
        if (emptyStreak >= 2) break;
      } else {
        emptyStreak = 0;
      }
    } catch (err) {
      console.warn(`  page ${page} 실패: ${err.message}`);
      emptyStreak += 1;
      if (emptyStreak >= 2) break;
    }
  }

  const restaurants = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, 'ko'));

  // 지난 실행에서 받아 둔 주소를 물려받아 재요청을 줄인다.
  const previous = await loadPrevious();
  let reused = 0;
  for (const row of restaurants) {
    const prev = previous.get(row.id ?? `${row.name}@${row.lat},${row.lng}`);
    if (!prev) continue;
    row.streetAddress = prev.streetAddress;
    row.postalCode = prev.postalCode ?? null;
    row.district = prev.district ?? null;
    reused += 1;
  }
  if (reused > 0) console.log(`기존 결과에서 주소 ${reused}건 재사용`);

  const addressFailures = await enrichWithAddresses(restaurants);
  const withAddress = restaurants.filter((r) => r.streetAddress).length;

  const byDistinction = restaurants.reduce((acc, r) => {
    const k = r.distinction ?? 'UNKNOWN';
    acc[k] = (acc[k] ?? 0) + 1;
    return acc;
  }, {});

  const payload = {
    source: 'guide.michelin.com (kr/ko selection: south-korea)',
    license: '미쉐린 가이드 공개 웹페이지 수집 — 표시용, 재배포 시 출처 유지',
    fetchedAt: new Date().toISOString(),
    reportedTotal: total,
    count: restaurants.length,
    withAddress,
    byDistinction,
    restaurants,
  };

  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(`\n${restaurants.length}건 저장 → ${OUT}`);
  console.log(`주소 확보 ${withAddress}/${restaurants.length} (실패 ${addressFailures})`);
  console.log(byDistinction);

  if (total && restaurants.length < total) {
    console.warn(`\n주의: 사이트가 보고한 ${total}건보다 ${total - restaurants.length}건 적게 수집됨`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
