/**
 * 색 배정 — 인코딩 역할별로 나눈다.
 *
 * 지도 위에서 정체성(identity)을 나르는 색은 딱 두 계열이다.
 *   스타(별)      = orange
 *   빕구르망      = aqua
 * '셀렉티드'는 231곳 중 114곳이라 색을 하나 더 쓰면 산점 전(all-pairs) 기준을
 * 통과하지 못한다. 그래서 색이 아니라 '속 빈 링' 모양 채널로 구분하고
 * 뉴트럴 잉크로 물러나게 둔다.
 *
 * 밀도 히트맵은 크기(magnitude) 인코딩이라 blue 단일 색조 램프를 쓴다.
 * 어두운 지도 위에서는 값이 커질수록 밝아지는 방향이 자연스러워, 램프를
 * 어두운 스텝(600) → 밝은 스텝(100) 순으로 세운다. 색조는 하나, 명도는 단조.
 *
 * 위 세 색(#3987e5 / #d95926 / #199e70)은 all-pairs · dark 기준
 * 6개 검사(명도대·채도·CVD 분리·정상시야 하한·표면 대비)를 모두 통과한 조합이다.
 */

export type Rgb = [number, number, number];

const hexToRgb = (hex: string): Rgb => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];

/** 미쉐린 지정 등급 — 데이터의 distinction 값과 1:1 대응. */
export type Distinction = 'THREE_STARS' | 'TWO_STARS' | 'ONE_STAR' | 'BIB_GOURMAND' | 'SELECTED';

export const DISTINCTION_ORDER: Distinction[] = [
  'THREE_STARS',
  'TWO_STARS',
  'ONE_STAR',
  'BIB_GOURMAND',
  'SELECTED',
];

export interface DistinctionStyle {
  label: string;
  short: string;
  /** 채움 색. 셀렉티드는 채우지 않으므로 null. */
  fill: string | null;
  /** 테두리 색 — 셀렉티드는 이 링만으로 표현된다. */
  stroke: string;
  /**
   * 지도 위 반지름(px). 심볼이므로 줌과 무관하게 크기를 고정한다 —
   * 미터 단위로 두면 거리 레벨에서 마크가 지도를 덮어버린다.
   * 스타 계열은 지름 8px 이상을 유지하고, 별 개수 순서가 크기로 읽히게 뒀다.
   */
  radius: number;
}

export const DISTINCTIONS: Record<Distinction, DistinctionStyle> = {
  THREE_STARS: { label: '3스타', short: '★★★', fill: '#d95926', stroke: '#f7f6f2', radius: 6.4 },
  TWO_STARS: { label: '2스타', short: '★★', fill: '#d95926', stroke: '#f7f6f2', radius: 5.4 },
  ONE_STAR: { label: '1스타', short: '★', fill: '#d95926', stroke: '#14140f', radius: 4.4 },
  BIB_GOURMAND: { label: '빕구르망', short: 'Bib', fill: '#199e70', stroke: '#14140f', radius: 4 },
  SELECTED: { label: '셀렉티드', short: '·', fill: null, stroke: '#a8a6a0', radius: 3 },
};

export const distinctionFillRgb = (d: Distinction): Rgb =>
  DISTINCTIONS[d].fill ? hexToRgb(DISTINCTIONS[d].fill as string) : [26, 26, 25];

export const distinctionStrokeRgb = (d: Distinction): Rgb => hexToRgb(DISTINCTIONS[d].stroke);

/** blue 단일 색조 램프, 어두운 표면용으로 dim → bright 순. */
export const DENSITY_RAMP: Rgb[] = [
  [16, 66, 129], // step 650
  [37, 106, 191], // 500
  [57, 135, 229], // 400
  [109, 167, 236], // 300
  [158, 197, 244], // 200
  [205, 226, 251], // 100
];

/** OSM 계열(밀도·업종)의 단일 시리즈 색. */
export const OSM_SERIES = '#3987e5';

/** 업종(amenity) 라벨 — 데이터의 amenities 배열 순서와 맞춘다. */
export const AMENITY_LABELS: Record<string, string> = {
  restaurant: '음식점',
  fast_food: '패스트푸드',
  cafe: '카페',
};

/** OSM cuisine 슬러그의 한국어 라벨. 없으면 슬러그를 그대로 보여준다. */
export const CUISINE_LABELS: Record<string, string> = {
  korean: '한식',
  korean_bbq: '고기구이',
  coffee_shop: '카페·커피',
  japanese: '일식',
  chinese: '중식',
  chicken: '치킨',
  burger: '버거',
  pizza: '피자',
  italian: '이탈리안',
  american: '아메리칸',
  asian: '아시안',
  noodle: '면요리',
  seafood: '해산물',
  sandwich: '샌드위치',
  dessert: '디저트',
  ice_cream: '아이스크림',
  bakery: '베이커리',
  vietnamese: '베트남',
  thai: '타이',
  indian: '인도',
  mexican: '멕시칸',
  french: '프렌치',
  spanish: '스페인',
  international: '다국적',
  vegetarian: '채식',
  regional: '향토',
  barbecue: '바비큐',
  fish: '생선',
  pork: '돼지고기',
  beef: '소고기',
  soup: '탕·국',
  steak_house: '스테이크',
  sushi: '스시',
  bubble_tea: '버블티',
  donut: '도넛',
  tea: '차',
  juice: '주스',
  breakfast: '브런치',
  local: '동네맛집',
  pub: '펍',
  bar: '바',
};

export const cuisineLabel = (slug: string): string => CUISINE_LABELS[slug] ?? slug.replace(/_/g, ' ');

/** 지도 초기 시점과 권역 프리셋. */
export const REGION_VIEWS = {
  all: { label: '전체', longitude: 127.9, latitude: 36.4, zoom: 6.4 },
  seoul: { label: '서울', longitude: 126.99, latitude: 37.55, zoom: 10.6 },
  busan: { label: '부산', longitude: 129.06, latitude: 35.16, zoom: 11.2 },
} as const;

export type RegionKey = keyof typeof REGION_VIEWS;

/** CARTO dark-matter — 키 없이 쓸 수 있는 무료 벡터 스타일. */
export const BASEMAP_STYLE = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
