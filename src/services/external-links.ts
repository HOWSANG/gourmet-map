import type { MichelinRestaurant, OsmPlace } from '@/types';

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
 * 좌표를 못 쓰는 대신 미쉐린 상세 페이지에서 받아 둔 주소를 질의에 넣는다.
 * 질의 형식은 실제로 재어 보고 골랐다 — 이름이 짧아 모호한 표본 16곳에서
 * 네이버가 '장소 상세'로 바로 확정한 비율:
 *
 *   상호만                       1/8
 *   시/도 + 상호                 1/8
 *   시/도 + 구 + 상호            3/8
 *   시/도 + 주소 전체 + 상호     4/16
 *   시/도 + 주소(콤마 앞) + 상호 11/16  ← 채택
 *
 * 주소 뒤 ", 롯데호텔 37층" 같은 건물명·층이 오히려 매칭을 방해했다. 떼고
 * 나니 '라연'은 '서울신라호텔 라연', '가겐 바이 최준호'는 '가겐 by 최준호'로
 * 정확히 잡힌다. 확정되지 않는 나머지도 해당 주소 지점이나 후보 목록으로
 * 떨어지므로, 엉뚱한 곳으로 보내지는 경우는 관측되지 않았다.
 */

/** 미쉐린 데이터의 city 값(영문)을 네이버 검색에 쓸 지역명으로 바꾼다. */
const REGION_QUERY: Record<string, string> = {
  Seoul: '서울',
  Busan: '부산',
};

/** "중구 을지로 30, 롯데호텔 37층" → "중구 을지로 30" */
const trimBuildingDetail = (address: string): string => (address.split(',')[0] ?? address).trim();

/** OSM 권역 키 → 네이버 검색에 쓸 지역명. */
const REGION_BY_KEY: Record<string, string> = {
  seoul: '서울',
  busan: '부산',
};

/** 미쉐린·OSM 을 같은 규칙으로 다루기 위한 최소 공통 형태. */
interface PlaceQuery {
  name: string;
  /** 시/도 — "서울" / "부산". */
  region: string;
  /** 구/군 또는 도로명 주소. 시/도는 빼고 넣는다. */
  locality: string;
}

function buildQuery({ name, region, locality }: PlaceQuery): string {
  return [region, locality ? trimBuildingDetail(locality) : '', name].filter(Boolean).join(' ');
}

const searchUrl = (query: string): string =>
  `https://map.naver.com/p/search/${encodeURIComponent(query)}`;

export function naverMapUrl(
  row: Pick<MichelinRestaurant, 'name' | 'city' | 'district' | 'streetAddress'>,
): string {
  return searchUrl(
    buildQuery({
      name: row.name,
      region: row.city ? (REGION_QUERY[row.city] ?? row.city) : '',
      // 주소가 가장 강한 단서다. 없으면 구/군, 그것도 없으면 시/도만으로 떨어진다.
      locality: row.streetAddress ?? row.district ?? '',
    }),
  );
}

export function naverMapUrlForOsm(place: Pick<OsmPlace, 'name' | 'address' | 'regionKey'>): string {
  return searchUrl(
    buildQuery({
      name: place.name,
      region: REGION_BY_KEY[place.regionKey] ?? '',
      locality: place.address ?? '',
    }),
  );
}

/** OSM 원본 노드 — 정보가 틀렸을 때 여기서 바로 고칠 수 있다. */
export const osmNodeUrl = (id: number): string => `https://www.openstreetmap.org/node/${id}`;
