import type { MichelinDataset, OsmFoodDataset, OsmFoodPoints } from '@/types';

async function loadJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const loadMichelin = (): Promise<MichelinDataset> =>
  loadJson<MichelinDataset>('/data/michelin-kr.json');

export const loadOsmFood = (): Promise<OsmFoodDataset> =>
  loadJson<OsmFoodDataset>('/data/osm-food-kr.json');

/**
 * 컬럼 배열을 deck.gl 바이너리 속성용 typed array 로 옮긴다.
 * 5만 점을 객체 배열로 넘기면 레이어 갱신마다 GC 압력이 커진다.
 */
export function toPoints(ds: OsmFoodDataset): OsmFoodPoints {
  const { lat, lng, amenity, cuisine, name } = ds.columns;
  const length = lat.length;
  const positions = new Float32Array(length * 2);
  const amenityArr = new Uint8Array(length);
  const cuisineArr = new Int16Array(length);

  for (let i = 0; i < length; i += 1) {
    positions[i * 2] = lng[i] ?? 0;
    positions[i * 2 + 1] = lat[i] ?? 0;
    amenityArr[i] = amenity[i] ?? 0;
    cuisineArr[i] = cuisine[i] ?? -1;
  }

  return {
    length,
    positions,
    amenity: amenityArr,
    cuisine: cuisineArr,
    names: name,
    cuisineDict: ds.cuisineDict,
    amenities: ds.amenities,
  };
}
