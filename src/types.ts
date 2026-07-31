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
  regions: { key: string; label: string; bbox: number[] }[];
  amenities: string[];
  cuisineDict: string[];
  count: number;
  withName: number;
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
  regionKeys: string[];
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
  regionKey: string;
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
