import maplibregl from 'maplibre-gl';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { ScatterplotLayer } from '@deck.gl/layers';
import { HeatmapLayer } from '@deck.gl/aggregation-layers';
import type { Layer, PickingInfo } from '@deck.gl/core';

import {
  BASEMAP_STYLE,
  DENSITY_RAMP,
  DISTINCTIONS,
  REGION_VIEWS,
  distinctionFillRgb,
  distinctionStrokeRgb,
  type Distinction,
  type RegionKey,
} from '@/config/theme';
import type { MichelinRestaurant, OsmFoodPoints } from '@/types';

/** 개별 음식점 점을 켜는 최소 줌 — 이 아래에서는 점이 뭉개져 밀도만 보여준다. */
export const POI_MIN_ZOOM = 12;

export interface MapState {
  showMichelin: boolean;
  showDensity: boolean;
  showPois: boolean;
  /** 켜져 있는 미쉐린 등급. */
  distinctions: Set<Distinction>;
  /** null 이면 전체 업종, 값이 있으면 그 cuisine 만 남긴다. */
  cuisineFilter: string | null;
}

export interface HoverPayload {
  x: number;
  y: number;
  lines: string[];
}

export interface GourmetMapHandlers {
  onHover: (payload: HoverPayload | null) => void;
  onSelect: (restaurant: MichelinRestaurant | null) => void;
  /** OSM 점을 클릭했을 때. 인자는 원본 데이터의 인덱스. */
  onSelectOsm: (index: number) => void;
}

/** 지도 셸 + deck.gl 오버레이. 데이터·상태는 외부에서 주입한다. */
export class GourmetMap {
  private readonly map: maplibregl.Map;
  private readonly overlay: MapboxOverlay;
  private readonly handlers: GourmetMapHandlers;

  private michelin: MichelinRestaurant[] = [];
  private pois: OsmFoodPoints | null = null;
  private state: MapState;
  private ready = false;
  private highlight: { lng: number; lat: number } | null = null;

  constructor(container: HTMLElement, initialState: MapState, handlers: GourmetMapHandlers) {
    this.state = initialState;
    this.handlers = handlers;

    const view = REGION_VIEWS.all;
    this.map = new maplibregl.Map({
      container,
      style: BASEMAP_STYLE,
      center: [view.longitude, view.latitude],
      zoom: view.zoom,
      minZoom: 5,
      maxZoom: 18,
      attributionControl: { compact: true },
    });
    this.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    this.map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

    // 마크가 작아서(반지름 3~6px) 클릭 판정 반경을 넉넉히 준다.
    this.overlay = new MapboxOverlay({ interleaved: false, layers: [], pickingRadius: 8 });
    this.map.once('load', () => {
      this.localizeLabels();
      this.map.addControl(this.overlay);
      this.ready = true;
      this.refresh();
    });
  }

  /**
   * CARTO 스타일은 지명을 영문(`name`)으로 그린다. 한국어 미식 지도라
   * `name:ko` 가 있으면 그걸 먼저 쓰도록 심볼 레이어의 text-field 를 바꾼다.
   * 타일에 한국어가 없는 지명은 coalesce 로 영문으로 떨어진다.
   */
  private localizeLabels(): void {
    for (const layer of this.map.getStyle().layers ?? []) {
      if (layer.type !== 'symbol') continue;
      const field = this.map.getLayoutProperty(layer.id, 'text-field');
      if (field === undefined) continue;
      try {
        this.map.setLayoutProperty(layer.id, 'text-field', [
          'coalesce',
          ['get', 'name:ko'],
          ['get', 'name_ko'],
          ['get', 'name'],
        ]);
      } catch {
        // 이 레이어가 name 속성을 안 쓰면 무시하고 원본 라벨을 둔다.
      }
    }
  }

  setMichelin(rows: MichelinRestaurant[]): void {
    this.michelin = rows;
    this.refresh();
  }

  setPois(points: OsmFoodPoints): void {
    this.pois = points;
    this.refresh();
  }

  setState(next: MapState): void {
    this.state = next;
    this.refresh();
  }

  flyToRegion(key: RegionKey): void {
    const view = REGION_VIEWS[key];
    this.map.flyTo({ center: [view.longitude, view.latitude], zoom: view.zoom, duration: 900 });
  }

  /** 권역 경계에 맞춘다. extent 는 [minLat, minLng, maxLat, maxLng]. */
  fitExtent(extent: [number, number, number, number]): void {
    const [minLat, minLng, maxLat, maxLng] = extent;
    this.map.fitBounds(
      [
        [minLng, minLat],
        [maxLng, maxLat],
      ],
      { padding: 40, duration: 900, maxZoom: 13 },
    );
  }

  /**
   * cuisineFilter 가 걸리면 해당 cuisine 인덱스만 남긴 뷰를 만든다.
   * 원본 typed array 는 그대로 두고 필터 결과만 새로 뜬다.
   */
  private filteredPoiPositions(): { length: number; positions: Float32Array; indices: Int32Array } | null {
    const pois = this.pois;
    if (!pois) return null;

    const filter = this.state.cuisineFilter;
    if (!filter) {
      return {
        length: pois.length,
        positions: pois.positions,
        indices: new Int32Array(0), // 전체일 때는 원본 순서 = 인덱스
      };
    }

    const target = pois.cuisineDict.indexOf(filter);
    if (target === -1) return { length: 0, positions: new Float32Array(0), indices: new Int32Array(0) };

    const keep: number[] = [];
    for (let i = 0; i < pois.length; i += 1) {
      if (pois.cuisine[i] === target) keep.push(i);
    }
    const positions = new Float32Array(keep.length * 2);
    keep.forEach((srcIndex, i) => {
      positions[i * 2] = pois.positions[srcIndex * 2] ?? 0;
      positions[i * 2 + 1] = pois.positions[srcIndex * 2 + 1] ?? 0;
    });
    return { length: keep.length, positions, indices: Int32Array.from(keep) };
  }

  private buildLayers(): Layer[] {
    const layers: Layer[] = [];
    const poiView = this.filteredPoiPositions();

    // 개별 점과 밀도 히트맵은 같은 OSM 데이터를 두 번 인코딩한다. 둘이 겹치면
    // 점이 히트맵을 덮어 밀도를 못 읽으므로 줌으로 역할을 나눈다: 거리 레벨
    // (줌 12+)에서만 점을 켜고, 그때는 히트맵을 뒤로 물린다.
    const poiVisible = this.state.showPois && this.map.getZoom() >= POI_MIN_ZOOM;

    if (this.state.showDensity && poiView && poiView.length > 0) {
      layers.push(
        new HeatmapLayer({
          id: 'food-density',
          // 바이너리 속성으로 넘기면 getPosition 접근자는 필요 없다.
          data: {
            length: poiView.length,
            attributes: { getPosition: { value: poiView.positions, size: 2 } },
          },
          getWeight: 1,
          aggregation: 'SUM',
          radiusPixels: 28,
          intensity: 1,
          threshold: 0.08,
          colorRange: DENSITY_RAMP,
          opacity: poiVisible ? 0.28 : 0.6,
          pickable: false,
        }) as unknown as Layer,
      );
    }

    if (poiVisible && poiView && poiView.length > 0) {
      layers.push(
        new ScatterplotLayer({
          id: 'food-pois',
          data: {
            length: poiView.length,
            attributes: { getPosition: { value: poiView.positions, size: 2 } },
          },
          radiusUnits: 'pixels',
          getRadius: 1.9,
          radiusMinPixels: 1.2,
          radiusMaxPixels: 3.2,
          getFillColor: [57, 135, 229, 120],
          stroked: false,
          pickable: true,
          onClick: (info) => {
            if (info.index < 0) return false;
            // 업종 필터가 걸리면 레이어 인덱스와 원본 인덱스가 어긋난다.
            const original = poiView.indices.length > 0 ? poiView.indices[info.index] : info.index;
            if (original === undefined) return false;
            this.handlers.onSelectOsm(original);
            return true;
          },
        }) as unknown as Layer,
      );
    }

    if (this.state.showMichelin) {
      const rows = this.michelin.filter((r) => this.state.distinctions.has(r.distinction));

      // 채움 있는 마크(스타·빕구르망)와 링만 있는 마크(셀렉티드)를 나눠 그린다.
      // 셀렉티드가 절반이라 아래에 깔고, 등급 높은 쪽을 위에 올린다.
      const selected = rows.filter((r) => r.distinction === 'SELECTED');
      const filled = rows
        .filter((r) => r.distinction !== 'SELECTED')
        .sort((a, b) => DISTINCTIONS[a.distinction].radius - DISTINCTIONS[b.distinction].radius);

      if (selected.length > 0) {
        layers.push(
          new ScatterplotLayer<MichelinRestaurant>({
            id: 'michelin-selected',
            data: selected,
            getPosition: (d) => [d.lng, d.lat],
            radiusUnits: 'pixels',
            getRadius: (d) => DISTINCTIONS[d.distinction].radius,
            filled: false,
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: 1.4,
            getLineColor: (d) => [...distinctionStrokeRgb(d.distinction), 210] as [number, number, number, number],
            pickable: true,
            onHover: (info) => this.emitHover(info),
            onClick: (info) => this.emitSelect(info),
          }) as unknown as Layer,
        );
      }

      if (filled.length > 0) {
        layers.push(
          new ScatterplotLayer<MichelinRestaurant>({
            id: 'michelin-awarded',
            data: filled,
            getPosition: (d) => [d.lng, d.lat],
            radiusUnits: 'pixels',
            getRadius: (d) => DISTINCTIONS[d.distinction].radius,
            filled: true,
            stroked: true,
            lineWidthUnits: 'pixels',
            // 겹치는 마크끼리 붙어 보이지 않게 표면색 링을 둘러 준다.
            getLineWidth: 1.5,
            getFillColor: (d) => [...distinctionFillRgb(d.distinction), 235] as [number, number, number, number],
            getLineColor: (d) => [...distinctionStrokeRgb(d.distinction), 235] as [number, number, number, number],
            pickable: true,
            autoHighlight: true,
            highlightColor: [255, 255, 255, 90],
            onHover: (info) => this.emitHover(info),
            onClick: (info) => this.emitSelect(info),
          }) as unknown as Layer,
        );
      }
    }

    if (this.highlight) {
      layers.push(
        new ScatterplotLayer<{ lng: number; lat: number }>({
          id: 'osm-highlight',
          data: [this.highlight],
          getPosition: (d) => [d.lng, d.lat],
          radiusUnits: 'pixels',
          getRadius: 9,
          filled: false,
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: 2,
          getLineColor: [247, 246, 242, 235],
          pickable: false,
        }) as unknown as Layer,
      );
    }

    return layers;
  }

  private emitHover(info: PickingInfo): void {
    const row = info.object as MichelinRestaurant | undefined;
    if (!row) {
      this.handlers.onHover(null);
      return;
    }
    const style = DISTINCTIONS[row.distinction];
    const lines = [
      row.name,
      `${style.label}${row.cuisine ? ` · ${row.cuisine}` : ''}`,
      [row.city, row.priceBand].filter(Boolean).join(' · '),
    ].filter((line) => line.length > 0);
    this.handlers.onHover({ x: info.x, y: info.y, lines });
  }

  private emitSelect(info: PickingInfo): void {
    this.handlers.onSelect((info.object as MichelinRestaurant | undefined) ?? null);
  }

  private refresh(): void {
    if (!this.ready) return;
    this.overlay.setProps({ layers: this.buildLayers() });
  }

  /** 줌에 따라 POI 점 표시가 바뀌므로 이동이 끝나면 레이어를 다시 세운다. */
  onMoveEnd(cb: () => void): void {
    this.map.on('moveend', () => {
      this.refresh();
      cb();
    });
  }

  getZoom(): number {
    return this.map.getZoom();
  }

  /** 화면 좌표 변환 — 개발 중 클릭 위치를 계산할 때 쓴다. */
  project(lng: number, lat: number): { x: number; y: number } {
    const p = this.map.project([lng, lat]);
    return { x: p.x, y: p.y };
  }

  setZoom(zoom: number): void {
    this.map.setZoom(zoom);
  }

  /** 현재 화면에 보이는 경계. 목록을 뷰포트로 좁히는 데 쓴다. */
  getBounds(): { west: number; south: number; east: number; north: number } {
    const b = this.map.getBounds();
    return { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
  }

  getCenter(): { lng: number; lat: number } {
    const c = this.map.getCenter();
    return { lng: c.lng, lat: c.lat };
  }

  /** 목록에서 고른 곳으로 이동한다. 이미 충분히 가까우면 줌만 맞춘다. */
  focus(lng: number, lat: number): void {
    this.map.flyTo({
      center: [lng, lat],
      zoom: Math.max(this.map.getZoom(), POI_MIN_ZOOM + 2),
      duration: 700,
    });
  }

  /** 선택한 OSM 음식점을 지도에서 짚어 주는 링. */
  setHighlight(point: { lng: number; lat: number } | null): void {
    this.highlight = point;
    this.refresh();
  }
}
