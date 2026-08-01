import type { Distinction } from '@/config/theme';

/** public/data/michelin-kr.json — scripts/fetch-michelin.mjs 산출물. */
export interface MichelinRestaurant {
  id: string | null;
  name: string;
  lat: number;
  lng: number;
  distinction: Distinction;
  city: string | null;
  cuisine: string | null;
  priceBand: string | null;
  priceLevel: number | null;
  url: string | null;
  /** 시/도를 뺀 도로명 주소 — 예: "서초구 반포대로 28길 56-3". */
  streetAddress: string | null;
  postalCode: string | null;
  /** 주소 첫 토큰에서 뽑은 구/군 — 예: "서초구". */
  district: string | null;
}

export interface MichelinDataset {
  source: string;
  license: string;
  fetchedAt: string;
  reportedTotal: number | null;
  count: number;
  withAddress: number;
  byDistinction: Record<string, number>;
  restaurants: MichelinRestaurant[];
}

/** public/data/osm-food-kr.json — scripts/fetch-osm.mjs 산출물(컬럼 배열). */
export interface OsmFoodDataset {
  source: string;
  license: string;
  fetchedAt: string;
  osmTimestamp: string | null;
  regions: {
    key: string;
    label: string;
    /** 검색 질의·UI 라벨용 짧은 이름 — "경기", "서울". */
    short: string;
    count: number;
    /** [minLat, minLng, maxLat, maxLng]. 수집 결과가 없으면 null. */
    extent: [number, number, number, number] | null;
  }[];
  amenities: string[];
  cuisineDict: string[];
  count: number;
  /** 상호가 없어 수집 단계에서 제외한 노드 수. count 에는 들어 있지 않다. */
  droppedUnnamed: number;
  withAddress: number;
  withCuisine: number;
  topCuisines: { cuisine: string; count: number }[];
  columns: {
    id: number[];
    lat: number[];
    lng: number[];
    amenity: number[];
    cuisine: number[];
    name: string[];
    region: number[];
    address: string[];
  };
}

/** 지도에 넘기기 좋게 typed array 로 바꿔 둔 형태. */
export interface OsmFoodPoints {
  length: number;
  positions: Float32Array;
  amenity: Uint8Array;
  cuisine: Int16Array;
  ids: number[];
  names: string[];
  addresses: string[];
  regions: Uint8Array;
  cuisineDict: string[];
  amenities: string[];
  /** 권역 인덱스 → 짧은 시/도 이름. 네이버 질의와 상세 표시에 쓴다. */
  regionShorts: string[];
}

/** 목록·선택 패널에서 다루는 OSM 음식점 한 곳. */
export interface OsmPlace {
  index: number;
  id: number;
  name: string;
  lat: number;
  lng: number;
  amenity: string;
  cuisine: string | null;
  address: string | null;
  /** 짧은 시/도 이름 — "서울", "경기". */
  region: string;
}

/** 선택 항목 패널은 미쉐린과 OSM 두 종류를 모두 받는다. */
export type SelectedPlace =
  | { kind: 'michelin'; row: MichelinRestaurant }
  | { kind: 'osm'; row: OsmPlace };

export interface NewsItem {
  title: string;
  link: string;
  source: string;
  publishedAt: number | null;
}
