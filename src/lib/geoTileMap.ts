// Web Mercator 基础几何与坐标投影工具（仅供高德 JS API 2.0 适配层使用，不请求任何外部公开瓦片源）

export type GeoMapStyle = 'normal' | 'grey' | 'dark' | 'fresh';

const MAX_MERCATOR_LAT = 85.05112878;
const TILE_SIZE = 256;

export function clampLat(lat: number): number {
  return Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
}

export function normalizeLng(lng: number): number {
  if (!Number.isFinite(lng)) return 0;
  let v = lng;
  while (v > 180) v -= 360;
  while (v < -180) v += 360;
  return v;
}

export function lngLatToWorldPx(lng: number, lat: number, zoom: number): { x: number; y: number } {
  const worldSize = TILE_SIZE * Math.pow(2, zoom);
  const x = ((lng + 180) / 360) * worldSize;
  const sinLat = Math.sin((clampLat(lat) * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * worldSize;
  return { x, y };
}

export function worldPxToLngLat(x: number, y: number, zoom: number): { lng: number; lat: number } {
  const worldSize = TILE_SIZE * Math.pow(2, zoom);
  const lng = normalizeLng((x / worldSize) * 360 - 180);
  const n = Math.PI - (2 * Math.PI * y) / worldSize;
  const lat = clampLat((180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))));
  return { lng: Number(lng.toFixed(6)), lat: Number(lat.toFixed(6)) };
}

export class GeoPixel {
  x: number;
  y: number;
  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }
}

export class GeoBounds {
  sw: [number, number];
  ne: [number, number];
  constructor(sw: [number, number], ne: [number, number]) {
    this.sw = sw;
    this.ne = ne;
  }
}
