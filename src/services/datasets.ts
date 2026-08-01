import type { MichelinDataset, OsmFoodDataset, OsmFoodPoints, OsmPlace } from '@/types';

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
  const { id, lat, lng, amenity, cuisine, name, address, region } = ds.columns;
  const length = lat.length;
  const positions = new Float32Array(length * 2);
  const amenityArr = new Uint8Array(length);
  const cuisineArr = new Int16Array(length);
  const regionArr = new Uint8Array(length);

  for (let i = 0; i < length; i += 1) {
    positions[i * 2] = lng[i] ?? 0;
    positions[i * 2 + 1] = lat[i] ?? 0;
    amenityArr[i] = amenity[i] ?? 0;
    cuisineArr[i] = cuisine[i] ?? -1;
    regionArr[i] = region[i] ?? 0;
  }

  return {
    length,
    positions,
    amenity: amenityArr,
    cuisine: cuisineArr,
    ids: id,
    names: name,
    addresses: address,
    regions: regionArr,
    cuisineDict: ds.cuisineDict,
    amenities: ds.amenities,
    regionShorts: ds.regions.map((r) => r.short),
  };
}

/** 인덱스 하나를 목록·패널에서 쓸 형태로 편다. */
export function toPlace(points: OsmFoodPoints, index: number): OsmPlace {
  const cuisineId = points.cuisine[index] ?? -1;
  return {
    index,
    id: points.ids[index] ?? 0,
    // 수집기가 상호 없는 노드를 걸러 내므로 정상 데이터에서는 이 대체값이 쓰이지
    // 않는다. 오래된 스냅샷을 물려받은 경우를 대비한 방어값이다.
    name: points.names[index] || '(이름 없음)',
    lng: points.positions[index * 2] ?? 0,
    lat: points.positions[index * 2 + 1] ?? 0,
    amenity: points.amenities[points.amenity[index] ?? 0] ?? 'restaurant',
    cuisine: cuisineId >= 0 ? (points.cuisineDict[cuisineId] ?? null) : null,
    address: points.addresses[index] || null,
    region: points.regionShorts[points.regions[index] ?? 0] ?? '',
  };
}
