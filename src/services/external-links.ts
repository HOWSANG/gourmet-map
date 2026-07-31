import type { MichelinRestaurant } from '@/types';

/**
 * 외부 지도/가이드 링크.
 *
 * 네이버 지도는 공개 API 키 없이 검색 URL 로만 붙인다. 확인해 본 제약:
 * - `https://map.naver.com/p/search/{질의}` 는 키 없이 동작한다
 * - 좌표 파라미터(`?c=lng,lat,zoom,...`)는 네이버가 무시하고
 *   `c=15.00,0,0,0,dh` 로 덮어써 버린다. 즉 좌표로 결과를 특정할 수 없고
 *   질의 텍스트로만 좁혀야 한다
 * - 구형 `v5/search` 는 `p/search` 로 리다이렉트된다
 *
 * 그래서 상호에 지역명을 붙여 동명 업소를 줄인다. 상호가 흔하면 네이버가
 * 후보를 여러 개 보여줄 수 있는데, 이는 좌표를 못 넘기는 데서 오는 한계다.
 */

/** 미쉐린 데이터의 city 값(영문)을 네이버 검색에 쓸 지역명으로 바꾼다. */
const REGION_QUERY: Record<string, string> = {
  Seoul: '서울',
  Busan: '부산',
};

export function naverMapUrl(row: Pick<MichelinRestaurant, 'name' | 'city'>): string {
  const region = row.city ? (REGION_QUERY[row.city] ?? row.city) : '';
  const query = region ? `${row.name} ${region}` : row.name;
  return `https://map.naver.com/p/search/${encodeURIComponent(query)}`;
}
