import type { NewsItem } from '@/types';

/**
 * 미식 뉴스 피드 — 구글 뉴스 RSS 검색을 카테고리별로 나눠 받는다.
 * 브라우저에서 news.google.com 을 직접 부르면 CORS 로 막히므로
 * vite 개발 서버의 /gnews 프록시를 경유한다(vite.config.ts).
 */

export interface NewsCategory {
  key: string;
  label: string;
  query: string;
}

export const NEWS_CATEGORIES: NewsCategory[] = [
  { key: 'michelin', label: '미쉐린·파인다이닝', query: '미쉐린 가이드 OR 파인다이닝 OR 미슐랭' },
  { key: 'openings', label: '오픈·폐업', query: '레스토랑 오픈 OR 팝업 레스토랑 OR 노포 폐업' },
  { key: 'chef', label: '셰프·업계', query: '셰프 OR 오마카세 OR 외식업계' },
  { key: 'trend', label: '트렌드·물가', query: '맛집 트렌드 OR 외식 물가 OR 식자재 가격' },
];

const WINDOW = 'when:14d';

function feedUrl(query: string): string {
  const params = new URLSearchParams({
    q: `${query} ${WINDOW}`,
    hl: 'ko',
    gl: 'KR',
    ceid: 'KR:ko',
  });
  return `/gnews/rss/search?${params.toString()}`;
}

/** 구글 뉴스 제목은 "헤드라인 - 매체명" 꼴이라 매체를 떼어낸다. */
function splitSource(title: string, fallback: string): { title: string; source: string } {
  const idx = title.lastIndexOf(' - ');
  if (idx === -1) return { title, source: fallback };
  return { title: title.slice(0, idx).trim(), source: title.slice(idx + 3).trim() || fallback };
}

export async function fetchNews(category: NewsCategory, limit = 24): Promise<NewsItem[]> {
  const res = await fetch(feedUrl(category.query), { headers: { accept: 'application/rss+xml' } });
  if (!res.ok) throw new Error(`뉴스 응답 HTTP ${res.status}`);

  const xml = new DOMParser().parseFromString(await res.text(), 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('RSS 파싱 실패');

  const items: NewsItem[] = [];
  // 자르기 전에 전부 읽는다 — 구글 뉴스는 관련도 순으로 주기 때문에,
  // 앞에서 잘라 버리면 최신 기사가 잘려 나갈 수 있다.
  for (const node of Array.from(xml.querySelectorAll('item'))) {
    const rawTitle = node.querySelector('title')?.textContent?.trim();
    const link = node.querySelector('link')?.textContent?.trim();
    if (!rawTitle || !link) continue;

    const feedSource = node.querySelector('source')?.textContent?.trim() ?? '';
    const { title, source } = splitSource(rawTitle, feedSource);
    const pub = node.querySelector('pubDate')?.textContent;
    const publishedAt = pub ? Date.parse(pub) : Number.NaN;

    items.push({
      title,
      link,
      source,
      publishedAt: Number.isFinite(publishedAt) ? publishedAt : null,
    });
  }

  // 최신순. 발행 시각이 없는 항목은 정렬 기준이 없으니 뒤로 보낸다.
  items.sort((a, b) => (b.publishedAt ?? -Infinity) - (a.publishedAt ?? -Infinity));
  return items.slice(0, limit);
}
