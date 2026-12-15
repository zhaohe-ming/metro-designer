// 轻城市（Light City）运行时调色板、几何平滑采样、Canvas 2D 离屏栅格渲染与地形捕捉引擎
// 刻意不引入任何城市数据包或 SVG 导出器，保持主包（main.js）轻量化。

import {
  LightCityArchetype,
  LightCityFeature,
  LightCityPoint,
  LightCityRoadKind,
  LightCitySettings
} from '../types';

const r1 = (n: number) => Math.round(n * 10) / 10;

export interface LightCityPalette {
  canvasBg: string;
  gridDot: string;
  urbanFill: string;
  urbanStroke: string;
  parkFill: string;
  parkStroke: string;
  waterFill: string;
  waterBank: string;
  islandFill: string;
  islandStroke: string;
  roadExpressOuter: string;
  roadExpressInner: string;
  roadArterialOuter: string;
  roadArterialInner: string;
  roadStreetOuter: string;
  roadStreetInner: string;
  labelDistrict: string;
  labelSubdistrict: string;
  labelWater: string;
}

export function getLightCityPalette(isDark = false): LightCityPalette {
  if (isDark) {
    return {
      canvasBg: '#0b1220',
      gridDot: 'rgba(148, 163, 184, 0.08)',
      urbanFill: '#131e32',
      urbanStroke: '#1c2b45',
      parkFill: '#102420',
      parkStroke: '#183630',
      waterFill: '#0e2c48',
      waterBank: '#174066',
      islandFill: '#0b1220',
      islandStroke: '#174066',
      roadExpressOuter: '#1c2b44',
      roadExpressInner: '#263a5c',
      roadArterialOuter: '#162339',
      roadArterialInner: '#1f314e',
      roadStreetOuter: '#132034',
      roadStreetInner: '#192841',
      labelDistrict: 'rgba(148, 163, 184, 0.44)',
      labelSubdistrict: 'rgba(148, 163, 184, 0.34)',
      labelWater: 'rgba(125, 211, 252, 0.48)'
    };
  }
  return {
    canvasBg: '#f6f7f9',
    gridDot: 'rgba(100, 116, 139, 0.11)',
    urbanFill: '#ebeff4',
    urbanStroke: '#e1e6ef',
    parkFill: '#dcece1',
    parkStroke: '#cce0d4',
    waterFill: '#c4dff3',
    waterBank: '#b0d0ea',
    islandFill: '#f6f7f9',
    islandStroke: '#b0d0ea',
    roadExpressOuter: '#c5d1e1',
    roadExpressInner: '#ffffff',
    roadArterialOuter: '#cfd9e7',
    roadArterialInner: '#ffffff',
    roadStreetOuter: '#dae2ee',
    roadStreetInner: '#fcfdff',
    labelDistrict: 'rgba(100, 116, 139, 0.56)',
    labelSubdistrict: 'rgba(100, 116, 139, 0.45)',
    labelWater: 'rgba(56, 128, 182, 0.62)'
  };
}

/**
 * 实景精细轻地图（伦敦/东京/巴黎/纽约/上海）采用无底框纸面融合 + 外圈 360° 径向羽化渐隐，不绘制人工大椭圆底色块
 */
const FEATHERED_REAL_CITY_ARCHETYPES = new Set<LightCityArchetype>([
  'china_wide',
  'chengdu_wide',
  'chongqing_wide',
  'shanghai_wide',
  'london',
  'tokyo',
  'paris',
  'newyork',
  'shanghai',
  'gba_wide',
  'beijing_wide',
  'tokyo_wide',
  'newyork_wide',
  'london_wide',
  'paris_wide'
]);

export function shouldFeatherLightCityEdges(lightCity: Pick<LightCitySettings, 'archetype'> | undefined): boolean {
  return Boolean(lightCity && FEATHERED_REAL_CITY_ARCHETYPES.has(lightCity.archetype));
}

export function resolveLightCityPolygonIterations(points: LightCityPoint[]): number {
  return points.length >= 8 ? 1 : 3;
}

export function resolveLightCitySplineSegments(points: LightCityPoint[]): number {
  return points.length >= 16 ? 4 : 10;
}

export function resolveLightCityRoadMetrics(
  kind: LightCityRoadKind,
  pointCount: number,
  pal: LightCityPalette
): {
  outerW: number;
  innerW: number;
  cornerRadius: number;
  outerColor: string;
  innerColor: string;
} {
  if (kind === 'express') {
    return {
      outerW: pointCount > 8 ? 9.2 : 11,
      innerW: pointCount > 8 ? 5.6 : 7,
      cornerRadius: pointCount > 8 ? 18 : 36,
      outerColor: pal.roadExpressOuter,
      innerColor: pal.roadExpressInner
    };
  }
  if (kind === 'street') {
    return {
      outerW: 3.2,
      innerW: 1.85,
      cornerRadius: 7,
      outerColor: pal.roadStreetOuter,
      innerColor: pal.roadStreetInner
    };
  }
  return {
    outerW: pointCount > 8 ? 5.8 : 7,
    innerW: pointCount > 8 ? 3.5 : 4.2,
    cornerRadius: pointCount > 8 ? 12 : 34,
    outerColor: pal.roadArterialOuter,
    innerColor: pal.roadArterialInner
  };
}


export function sampleSmoothOpenSpline(points: LightCityPoint[], segmentsPerSpan = 10): number[] {
  if (points.length === 0) return [];
  if (points.length === 1) return [points[0].x, points[0].y];
  if (points.length === 2) return [points[0].x, points[0].y, points[1].x, points[1].y];

  const out: number[] = [points[0].x, points[0].y];
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    for (let s = 1; s <= segmentsPerSpan; s += 1) {
      const t = s / segmentsPerSpan;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
      const y =
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
      out.push(r1(x), r1(y));
    }
  }
  return out;
}

/**
 * 将闭合多边形控制点做 Chaikin 圆角平滑迭代，得到自然圆润的有机区域/水体轮廓
 */
export function sampleSmoothClosedPolygon(points: LightCityPoint[], iterations = 3): number[] {
  if (points.length < 3) {
    return points.flatMap((p) => [p.x, p.y]);
  }
  let curr = points.slice();
  for (let iter = 0; iter < iterations; iter += 1) {
    const next: LightCityPoint[] = [];
    const n = curr.length;
    for (let i = 0; i < n; i += 1) {
      const a = curr[i];
      const b = curr[(i + 1) % n];
      next.push({
        x: r1(0.75 * a.x + 0.25 * b.x),
        y: r1(0.75 * a.y + 0.25 * b.y)
      });
      next.push({
        x: r1(0.25 * a.x + 0.75 * b.x),
        y: r1(0.25 * a.y + 0.75 * b.y)
      });
    }
    curr = next;
  }
  return curr.flatMap((p) => [p.x, p.y]);
}

/**
 * 将主干道折线拐角做圆角导角采样（支持开放干道与闭合环路）
 */
export function sampleRoundedRoadPolyline(
  points: LightCityPoint[],
  closed = false,
  cornerRadius = 36
): number[] {
  if (points.length < 2) return points.flatMap((p) => [p.x, p.y]);
  if (points.length === 2 && !closed) {
    return [points[0].x, points[0].y, points[1].x, points[1].y];
  }

  const out: number[] = [];
  const n = points.length;
  const count = closed ? n : n;

  for (let i = 0; i < count; i += 1) {
    if (!closed && (i === 0 || i === n - 1)) {
      out.push(points[i].x, points[i].y);
      continue;
    }
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];
    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 2 || len2 < 2) {
      out.push(curr.x, curr.y);
      continue;
    }
    const cut = Math.min(cornerRadius, len1 * 0.42, len2 * 0.42);
    const startX = curr.x + (v1x / len1) * cut;
    const startY = curr.y + (v1y / len1) * cut;
    const endX = curr.x + (v2x / len2) * cut;
    const endY = curr.y + (v2y / len2) * cut;
    const steps = 5;
    for (let s = 0; s <= steps; s += 1) {
      const t = s / steps;
      const mt = 1 - t;
      const qx = mt * mt * startX + 2 * mt * t * curr.x + t * t * endX;
      const qy = mt * mt * startY + 2 * mt * t * curr.y + t * t * endY;
      out.push(r1(qx), r1(qy));
    }
  }
  return out;
}


export interface LightCityBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
  width: number;
  height: number;
}

interface RoadBatchGroup {
  outerW: number;
  innerW: number;
  outerColor: string;
  innerColor: string;
  path2d: Path2D | null;
  flats: Array<{ flat: number[]; closed: boolean }>;
}

interface RiverBatchGroup {
  width: number;
  bankAdd: number;
  path2d: Path2D | null;
  flats: number[][];
}

export interface PrecomputedLightCityBundle {
  bounds: LightCityBounds;
  sampledById: Map<string, number[]>;
  urbanPath2d: Path2D | null;
  urbanFlats: number[][];
  parkPath2d: Path2D | null;
  parkFlats: number[][];
  islandPath2d: Path2D | null;
  islandFlats: number[][];
  waterAreaPath2d: Path2D | null;
  waterAreaFlats: number[][];
  riverGroups: RiverBatchGroup[];
  roadGroupsDark: RoadBatchGroup[];
  roadGroupsLight: RoadBatchGroup[];
}

const precomputedBundleCache = new WeakMap<LightCityFeature[], PrecomputedLightCityBundle>();

function appendFlatToPath2D(p2d: Path2D, flat: number[], closed: boolean) {
  if (flat.length < 4) return;
  p2d.moveTo(flat[0], flat[1]);
  for (let i = 2; i < flat.length; i += 2) {
    p2d.lineTo(flat[i], flat[i + 1]);
  }
  if (closed) p2d.closePath();
}

function makePath2DIfSupported(): Path2D | null {
  return typeof Path2D !== 'undefined' ? new Path2D() : null;
}

export function getPrecomputedBundle(features: LightCityFeature[]): PrecomputedLightCityBundle {
  const cached = precomputedBundleCache.get(features);
  if (cached) return cached;

  const palLight = getLightCityPalette(false);
  const palDark = getLightCityPalette(true);
  const sampledById = new Map<string, number[]>();

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const expandPt = (x: number, y: number, pad = 0) => {
    if (x - pad < minX) minX = x - pad;
    if (y - pad < minY) minY = y - pad;
    if (x + pad > maxX) maxX = x + pad;
    if (y + pad > maxY) maxY = y + pad;
  };

  const urbanPath2d = makePath2DIfSupported();
  const urbanFlats: number[][] = [];
  const parkPath2d = makePath2DIfSupported();
  const parkFlats: number[][] = [];
  const islandPath2d = makePath2DIfSupported();
  const islandFlats: number[][] = [];
  const waterAreaPath2d = makePath2DIfSupported();
  const waterAreaFlats: number[][] = [];

  const riverMap = new Map<number, RiverBatchGroup>();
  const roadLightMap = new Map<string, RoadBatchGroup>();
  const roadDarkMap = new Map<string, RoadBatchGroup>();

  for (let i = 0; i < features.length; i += 1) {
    const f = features[i];
    if (f.type === 'label') {
      expandPt(f.x, f.y, 120);
      continue;
    }

    let sampled: number[];
    if (f.type === 'zone' || f.type === 'waterArea') {
      sampled = sampleSmoothClosedPolygon(f.points, resolveLightCityPolygonIterations(f.points));
    } else if (f.type === 'river') {
      sampled = sampleSmoothOpenSpline(f.points, resolveLightCitySplineSegments(f.points));
    } else {
      const m = resolveLightCityRoadMetrics(f.kind, f.points.length, palLight);
      sampled = sampleRoundedRoadPolyline(f.points, Boolean(f.closed), m.cornerRadius);
    }
    sampledById.set(f.id, sampled);

    const pad = f.type === 'river' ? f.width * 0.6 + 6 : 12;
    for (let k = 0; k < sampled.length; k += 2) {
      expandPt(sampled[k], sampled[k + 1], pad);
    }

    if (sampled.length < 4) continue;

    if (f.type === 'zone') {
      if (f.kind === 'island') {
        islandFlats.push(sampled);
        if (islandPath2d) appendFlatToPath2D(islandPath2d, sampled, true);
      } else if (f.kind === 'park') {
        parkFlats.push(sampled);
        if (parkPath2d) appendFlatToPath2D(parkPath2d, sampled, true);
      } else {
        urbanFlats.push(sampled);
        if (urbanPath2d) appendFlatToPath2D(urbanPath2d, sampled, true);
      }
    } else if (f.type === 'waterArea') {
      waterAreaFlats.push(sampled);
      if (waterAreaPath2d) appendFlatToPath2D(waterAreaPath2d, sampled, true);
    } else if (f.type === 'river') {
      const wKey = Math.round(f.width * 2) / 2;
      let grp = riverMap.get(wKey);
      if (!grp) {
        grp = {
          width: wKey,
          bankAdd: wKey < 12 ? 2 : 3,
          path2d: makePath2DIfSupported(),
          flats: []
        };
        riverMap.set(wKey, grp);
      }
      grp.flats.push(sampled);
      if (grp.path2d) appendFlatToPath2D(grp.path2d, sampled, false);
    } else if (f.type === 'road') {
      const closed = Boolean(f.closed);
      const mL = resolveLightCityRoadMetrics(f.kind, f.points.length, palLight);
      const mD = resolveLightCityRoadMetrics(f.kind, f.points.length, palDark);
      const gKey = `${f.kind}_${f.points.length > 8 ? 'long' : 'short'}`;

      let grpL = roadLightMap.get(gKey);
      if (!grpL) {
        grpL = {
          outerW: mL.outerW,
          innerW: mL.innerW,
          outerColor: mL.outerColor,
          innerColor: mL.innerColor,
          path2d: makePath2DIfSupported(),
          flats: []
        };
        roadLightMap.set(gKey, grpL);
      }
      grpL.flats.push({ flat: sampled, closed });
      if (grpL.path2d) appendFlatToPath2D(grpL.path2d, sampled, closed);

      let grpD = roadDarkMap.get(gKey);
      if (!grpD) {
        grpD = {
          outerW: mD.outerW,
          innerW: mD.innerW,
          outerColor: mD.outerColor,
          innerColor: mD.innerColor,
          path2d: makePath2DIfSupported(),
          flats: []
        };
        roadDarkMap.set(gKey, grpD);
      }
      grpD.flats.push({ flat: sampled, closed });
      if (grpD.path2d) appendFlatToPath2D(grpD.path2d, sampled, closed);
    }
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 1520;
    maxY = 940;
  }

  const bounds: LightCityBounds = {
    minX: Math.floor(minX - 24),
    minY: Math.floor(minY - 24),
    maxX: Math.ceil(maxX + 24),
    maxY: Math.ceil(maxY + 24),
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    width: Math.max(64, Math.ceil(maxX - minX + 48)),
    height: Math.max(64, Math.ceil(maxY - minY + 48))
  };

  const bundle: PrecomputedLightCityBundle = {
    bounds,
    sampledById,
    urbanPath2d,
    urbanFlats,
    parkPath2d,
    parkFlats,
    islandPath2d,
    islandFlats,
    waterAreaPath2d,
    waterAreaFlats,
    riverGroups: Array.from(riverMap.values()),
    roadGroupsLight: Array.from(roadLightMap.values()),
    roadGroupsDark: Array.from(roadDarkMap.values())
  };
  precomputedBundleCache.set(features, bundle);
  return bundle;
}

export function getLightCityWorldBounds(lightCity: LightCitySettings | undefined): LightCityBounds | null {
  if (!lightCity || !lightCity.features.length) return null;
  return getPrecomputedBundle(lightCity.features).bounds;
}

interface CachedLightCityRaster {
  canvas: HTMLCanvasElement;
  minX: number;
  minY: number;
  worldW: number;
  worldH: number;
  scale: number;
}

let rasterCache = new WeakMap<LightCityFeature[], Map<string, CachedLightCityRaster>>();
const activeRasterCanvases = new Set<HTMLCanvasElement>();
let viewportScratchCanvas: HTMLCanvasElement | null = null;

/**
 * 浏览器 2D Canvas 发生 GPU 上下文丢失/重建（contextlost / contextrestored）后，
 * 离屏缓存位图与临时合成画布的 GPU 像素会被清空为全透明。
 * 主动丢弃并归零离屏画布引用，确保下次绘制立即按当前上下文重建清晰的轻城市底图。
 */
export function invalidateLightCityCanvasCaches(): void {
  rasterCache = new WeakMap<LightCityFeature[], Map<string, CachedLightCityRaster>>();
  activeRasterCanvases.forEach((canvas) => {
    try {
      canvas.width = 0;
      canvas.height = 0;
    } catch {
      // ignore
    }
  });
  activeRasterCanvases.clear();
  if (viewportScratchCanvas) {
    try {
      viewportScratchCanvas.width = 0;
      viewportScratchCanvas.height = 0;
    } catch {
      // ignore
    }
    viewportScratchCanvas = null;
  }
}

function isViewportStrictlyInsideOpaqueCore(
  domMat: DOMMatrix | null,
  canvasWidth: number,
  canvasHeight: number,
  bounds: LightCityBounds
): boolean {
  if (!domMat || canvasWidth <= 0 || canvasHeight <= 0) return false;
  // Standard Konva Stage transform is uniform scale + translation (b ≈ 0, c ≈ 0)
  if (Math.abs(domMat.b) > 1e-4 || Math.abs(domMat.c) > 1e-4 || domMat.a <= 1e-4 || domMat.d <= 1e-4) {
    return false;
  }
  const visMinX = -domMat.e / domMat.a;
  const visMaxX = (canvasWidth - domMat.e) / domMat.a;
  const visMinY = -domMat.f / domMat.d;
  const visMaxY = (canvasHeight - domMat.f) / domMat.d;
  const coreMinX = bounds.minX + bounds.width * 0.145;
  const coreMaxX = bounds.maxX - bounds.width * 0.145;
  const coreMinY = bounds.minY + bounds.height * 0.145;
  const coreMaxY = bounds.maxY - bounds.height * 0.145;
  return visMinX >= coreMinX && visMaxX <= coreMaxX && visMinY >= coreMinY && visMaxY <= coreMaxY;
}

function applyWorldFeatherMaskToCanvas(ctx: CanvasRenderingContext2D, bounds: LightCityBounds) {
  const { minX, minY, maxX, maxY, width, height } = bounds;
  const padX = Math.max(40, width * 0.25);
  const padY = Math.max(40, height * 0.25);
  const addSmoothStops = (g: CanvasGradient) => {
    g.addColorStop(0, 'rgba(0, 0, 0, 0)');
    g.addColorStop(0.04, 'rgba(0, 0, 0, 0.22)');
    g.addColorStop(0.09, 'rgba(0, 0, 0, 0.68)');
    g.addColorStop(0.14, 'rgba(0, 0, 0, 1)');
    g.addColorStop(0.86, 'rgba(0, 0, 0, 1)');
    g.addColorStop(0.91, 'rgba(0, 0, 0, 0.68)');
    g.addColorStop(0.96, 'rgba(0, 0, 0, 0.22)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  };
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  const hGrad = ctx.createLinearGradient(minX, 0, maxX, 0);
  addSmoothStops(hGrad);
  ctx.fillStyle = hGrad;
  ctx.fillRect(minX - padX, minY - padY, width + padX * 2, height + padY * 2);

  const vGrad = ctx.createLinearGradient(0, minY, 0, maxY);
  addSmoothStops(vGrad);
  ctx.fillStyle = vGrad;
  ctx.fillRect(minX - padX, minY - padY, width + padX * 2, height + padY * 2);
  ctx.restore();
}

/**
 * 在已处于世界坐标系（world units）的 Canvas2D 上下文上用 Path2D 极速合批绘制全城矢量（665 条路仅需 ~6 次 stroke）
 */
function renderVectorLightCityInWorldSpace(
  ctx: CanvasRenderingContext2D,
  lightCity: LightCitySettings,
  bundle: PrecomputedLightCityBundle,
  isDark: boolean,
  feathered: boolean,
  fontStack: string
) {
  const pal = getLightCityPalette(isDark);
  const vis = lightCity.layerVisibility;
  const roadGroups = isDark ? bundle.roadGroupsDark : bundle.roadGroupsLight;

  const strokeOrFillFlats = (flats: number[][], closed: boolean, doFill: boolean, doStroke: boolean) => {
    if (!flats.length) return;
    ctx.beginPath();
    for (let k = 0; k < flats.length; k += 1) {
      const flat = flats[k];
      if (flat.length < 4) continue;
      ctx.moveTo(flat[0], flat[1]);
      for (let i = 2; i < flat.length; i += 2) {
        ctx.lineTo(flat[i], flat[i + 1]);
      }
      if (closed) ctx.closePath();
    }
    if (doFill) ctx.fill();
    if (doStroke) ctx.stroke();
  };

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // 1. 建成区与公园绿地（实景羽化城市的绿地延后至离岛之后绘制，确保曼哈顿中央公园、史泰登岛与台场绿地不被岛屿底色盖住）
  if (vis.zones) {
    if (!feathered && bundle.urbanFlats.length > 0) {
      ctx.fillStyle = pal.urbanFill;
      ctx.strokeStyle = pal.urbanStroke;
      ctx.lineWidth = 1.2;
      if (bundle.urbanPath2d) {
        ctx.fill(bundle.urbanPath2d);
        ctx.stroke(bundle.urbanPath2d);
      } else {
        strokeOrFillFlats(bundle.urbanFlats, true, true, true);
      }
    }
    if (!feathered && bundle.parkFlats.length > 0) {
      ctx.fillStyle = pal.parkFill;
      ctx.strokeStyle = pal.parkStroke;
      ctx.lineWidth = 1.2;
      if (bundle.parkPath2d) {
        ctx.fill(bundle.parkPath2d);
        ctx.stroke(bundle.parkPath2d);
      } else {
        strokeOrFillFlats(bundle.parkFlats, true, true, true);
      }
    }
  }

  // 2. 水系双遍同层融合（外岸线合批 -> 内水体合批）
  if (vis.water) {
    if (bundle.waterAreaFlats.length > 0) {
      ctx.fillStyle = pal.waterBank;
      ctx.strokeStyle = pal.waterBank;
      ctx.lineWidth = 2.6;
      if (bundle.waterAreaPath2d) {
        ctx.fill(bundle.waterAreaPath2d);
        ctx.stroke(bundle.waterAreaPath2d);
      } else {
        strokeOrFillFlats(bundle.waterAreaFlats, true, true, true);
      }
    }
    for (let i = 0; i < bundle.riverGroups.length; i += 1) {
      const rg = bundle.riverGroups[i];
      ctx.strokeStyle = pal.waterBank;
      ctx.lineWidth = rg.width + rg.bankAdd;
      if (rg.path2d) ctx.stroke(rg.path2d);
      else strokeOrFillFlats(rg.flats, false, false, true);
    }

    if (bundle.waterAreaFlats.length > 0) {
      ctx.fillStyle = pal.waterFill;
      if (bundle.waterAreaPath2d) ctx.fill(bundle.waterAreaPath2d);
      else strokeOrFillFlats(bundle.waterAreaFlats, true, true, false);
    }
    for (let i = 0; i < bundle.riverGroups.length; i += 1) {
      const rg = bundle.riverGroups[i];
      ctx.strokeStyle = pal.waterFill;
      ctx.lineWidth = rg.width;
      if (rg.path2d) ctx.stroke(rg.path2d);
      else strokeOrFillFlats(rg.flats, false, false, true);
    }
  }

  // 3. 江心洲与离岛
  if ((vis.water || vis.zones) && bundle.islandFlats.length > 0) {
    ctx.fillStyle = pal.islandFill;
    ctx.strokeStyle = pal.islandStroke;
    ctx.lineWidth = 1.5;
    if (bundle.islandPath2d) {
      ctx.fill(bundle.islandPath2d);
      ctx.stroke(bundle.islandPath2d);
    } else {
      strokeOrFillFlats(bundle.islandFlats, true, true, true);
    }
  }

  // 3.5 实景城市公园绿地（叠在陆地与岛屿之上）
  if (feathered && vis.zones && bundle.parkFlats.length > 0) {
    ctx.fillStyle = pal.parkFill;
    ctx.strokeStyle = pal.parkStroke;
    ctx.lineWidth = 1.2;
    if (bundle.parkPath2d) {
      ctx.fill(bundle.parkPath2d);
      ctx.stroke(bundle.parkPath2d);
    } else {
      strokeOrFillFlats(bundle.parkFlats, true, true, true);
    }
  }

  // 4. 三级道路骨架（Path2D 整层合批：外描边一轮 -> 内芯一轮，665 条路仅 6 次调用）
  if (vis.roads && roadGroups.length > 0) {
    for (let i = 0; i < roadGroups.length; i += 1) {
      const grp = roadGroups[i];
      ctx.strokeStyle = grp.outerColor;
      ctx.lineWidth = grp.outerW;
      if (grp.path2d) {
        ctx.stroke(grp.path2d);
      } else {
        ctx.beginPath();
        grp.flats.forEach(({ flat, closed }) => {
          ctx.moveTo(flat[0], flat[1]);
          for (let j = 2; j < flat.length; j += 2) ctx.lineTo(flat[j], flat[j + 1]);
          if (closed) ctx.closePath();
        });
        ctx.stroke();
      }
    }
    for (let i = 0; i < roadGroups.length; i += 1) {
      const grp = roadGroups[i];
      ctx.strokeStyle = grp.innerColor;
      ctx.lineWidth = grp.innerW;
      if (grp.path2d) {
        ctx.stroke(grp.path2d);
      } else {
        ctx.beginPath();
        grp.flats.forEach(({ flat, closed }) => {
          ctx.moveTo(flat[0], flat[1]);
          for (let j = 2; j < flat.length; j += 2) ctx.lineTo(flat[j], flat[j + 1]);
          if (closed) ctx.closePath();
        });
        ctx.stroke();
      }
    }
  }

  // 5. 片区水印名
  if (vis.labels) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const feats = lightCity.features;
    for (let i = 0; i < feats.length; i += 1) {
      const f = feats[i];
      if (f.type !== 'label') continue;
      const px = f.kind === 'district' ? 19 : f.kind === 'water' ? 14 : 14.5;
      ctx.font = `${f.kind === 'water' ? 'italic ' : ''}700 ${px}px ${fontStack}`;
      ctx.fillStyle =
        f.kind === 'district'
          ? pal.labelDistrict
          : f.kind === 'water'
            ? pal.labelWater
            : pal.labelSubdistrict;
      ctx.fillText(f.text, f.x, f.y);
    }
  }
}

function getCachedLightCityRaster(
  lightCity: LightCitySettings,
  bundle: PrecomputedLightCityBundle,
  isDark: boolean,
  feathered: boolean,
  fontStack: string
): CachedLightCityRaster | null {
  if (typeof document === 'undefined') return null;
  let byKey = rasterCache.get(lightCity.features);
  if (!byKey) {
    byKey = new Map<string, CachedLightCityRaster>();
    rasterCache.set(lightCity.features, byKey);
  }
  const vis = lightCity.layerVisibility;
  const key = `${isDark ? 1 : 0}_${vis.zones ? 1 : 0}${vis.water ? 1 : 0}${vis.roads ? 1 : 0}${vis.labels ? 1 : 0}_${feathered ? 1 : 0}_${fontStack}`;
  const hit = byKey.get(key);
  if (hit) return hit;

  const { minX, minY, width: worldW, height: worldH } = bundle.bounds;
  // 最高 3840px 离屏超采样位图，覆盖全局~中景缩放（每帧仅 1 次 GPU drawImage，耗时 < 0.08ms）
  const maxDim = Math.max(worldW, worldH, 1);
  const scale = Math.min(2.2, 3840 / maxDim);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(64, Math.ceil(worldW * scale));
  canvas.height = Math.max(64, Math.ceil(worldH * scale));
  const offCtx = canvas.getContext('2d');
  if (!offCtx) return null;

  offCtx.save();
  offCtx.scale(scale, scale);
  offCtx.translate(-minX, -minY);
  renderVectorLightCityInWorldSpace(offCtx, lightCity, bundle, isDark, feathered, fontStack);
  if (feathered) {
    applyWorldFeatherMaskToCanvas(offCtx, bundle.bounds);
  }
  offCtx.restore();

  const raster: CachedLightCityRaster = { canvas, minX, minY, worldW, worldH, scale };
  byKey.set(key, raster);
  activeRasterCanvases.add(canvas);
  return raster;
}

/**
 * 为 Konva 高帧率实时画布、MP4 动态视频帧或离屏位图将轻城市矢量底图绘制到 Canvas2D 上下文
 */
export function drawLightCityToCanvas2D(params: {
  ctx: CanvasRenderingContext2D;
  lightCity: LightCitySettings | undefined;
  isDark: boolean;
  worldToCanvas: (pt: LightCityPoint) => { x: number; y: number };
  worldScale: number;
  fontStack?: string;
  identityWorldTransform?: boolean;
  /** 正在连续滚轮缩放/拖拽平移时优先复用离屏超采样位图，待停手后再切矢量精绘以减轻 GPU 瞬时压力 */
  preferRaster?: boolean;
}) {
  const { ctx, lightCity, isDark, worldToCanvas, worldScale, identityWorldTransform, preferRaster } = params;
  if (!lightCity || !lightCity.features.length) return;
  const fontStack = params.fontStack || '"PingFang SC", "Microsoft YaHei", sans-serif';
  const feathered = shouldFeatherLightCityEdges(lightCity);
  const bundle = getPrecomputedBundle(lightCity.features);
  const opacity = Math.max(0.2, Math.min(1, lightCity.opacity ?? 1));

  const domMat = identityWorldTransform && typeof ctx.getTransform === 'function' ? ctx.getTransform() : null;
  const pixelScale = domMat ? Math.hypot(domMat.a, domMat.b) : Math.max(0.1, worldScale);

  const raster = getCachedLightCityRaster(lightCity, bundle, isDark, feathered, fontStack);
  const rasterMaxMultiplier = preferRaster ? 3.5 : 1.25;
  // 1. 常态/全景/交互/视频帧快速通道：直接贴预渲染超采样羽化位图（单帧 1 次 drawImage，< 0.08ms）
  if (raster && pixelScale <= raster.scale * rasterMaxMultiplier) {
    ctx.save();
    ctx.globalAlpha *= opacity;
    if (identityWorldTransform) {
      ctx.drawImage(raster.canvas, raster.minX, raster.minY, raster.worldW, raster.worldH);
    } else {
      const tl = worldToCanvas({ x: raster.minX, y: raster.minY });
      const br = worldToCanvas({ x: raster.minX + raster.worldW, y: raster.minY + raster.worldH });
      ctx.drawImage(raster.canvas, tl.x, tl.y, br.x - tl.x, br.y - tl.y);
    }
    ctx.restore();
    return;
  }

  // 2. 深度放大（街区特写）：自动无缝切换为 Path2D 纯矢量合批直绘，保持无限锐利且羽化边缘零跳变
  if (typeof document !== 'undefined' && ctx.canvas) {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const needsFeatherComposite =
      feathered && !isViewportStrictlyInsideOpaqueCore(domMat, cw, ch, bundle.bounds);
    if (needsFeatherComposite && cw > 0 && ch > 0) {
      if (!viewportScratchCanvas) {
        viewportScratchCanvas = document.createElement('canvas');
      }
      if (viewportScratchCanvas.width !== cw || viewportScratchCanvas.height !== ch) {
        viewportScratchCanvas.width = cw;
        viewportScratchCanvas.height = ch;
      }
      const sCtx = viewportScratchCanvas.getContext('2d');
      if (sCtx) {
        sCtx.setTransform(1, 0, 0, 1, 0, 0);
        sCtx.clearRect(0, 0, cw, ch);
        if (domMat) {
          sCtx.setTransform(domMat);
        } else {
          const origin = worldToCanvas({ x: 0, y: 0 });
          sCtx.setTransform(worldScale, 0, 0, worldScale, origin.x, origin.y);
        }
        renderVectorLightCityInWorldSpace(sCtx, lightCity, bundle, isDark, feathered, fontStack);
        applyWorldFeatherMaskToCanvas(sCtx, bundle.bounds);

        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha *= opacity;
        ctx.drawImage(viewportScratchCanvas, 0, 0);
        ctx.restore();
        return;
      }
    }
  }

  // 3. 无羽化深度放大或非浏览器测试环境直接 Path2D 合批输出
  ctx.save();
  ctx.globalAlpha *= opacity;
  if (!identityWorldTransform) {
    const origin = worldToCanvas({ x: 0, y: 0 });
    ctx.translate(origin.x, origin.y);
    ctx.scale(worldScale, worldScale);
  }
  renderVectorLightCityInWorldSpace(ctx, lightCity, bundle, isDark, feathered, fontStack);
  ctx.restore();
}

export interface TerrainSnapResult {
  x: number;
  y: number;
  snapped: boolean;
  kind?: 'vertex' | 'centerline';
  featureType?: 'river' | 'waterArea' | 'road' | 'zone';
}

/**
 * 造景画笔双级磁吸计算：
 * 1) 优先吸附同类既有要素的控制顶点（屏幕距离 <= 15px），支持从第一条河流/干道的任意历史节点精准起笔或汇合；
 * 2) 次级吸附既有河流或主干道的平滑中心线（屏幕距离 <= 13px），支持在既有主河道任意弯位直接分汊或汇入。
 */
export function snapTerrainDrawPoint(params: {
  rawPoint: LightCityPoint;
  lightCity: LightCitySettings | undefined;
  tool: 'river' | 'waterArea' | 'zone' | 'road';
  viewportScale: number;
  altKey?: boolean;
}): TerrainSnapResult {
  const { rawPoint, lightCity, tool, viewportScale, altKey } = params;
  const rx = r1(rawPoint.x);
  const ry = r1(rawPoint.y);
  if (altKey || !lightCity || !lightCity.features.length) {
    return { x: rx, y: ry, snapped: false };
  }

  const safeScale = Math.max(0.2, viewportScale || 1);
  const vertexRadiusWorld = 15 / safeScale;
  const centerlineRadiusWorld = 13 / safeScale;

  const isRelevantFeature = (f: LightCityFeature) => {
    if (f.type === 'label') return false;
    if (tool === 'river' || tool === 'waterArea') {
      return f.type === 'river' || f.type === 'waterArea';
    }
    if (tool === 'road') {
      return f.type === 'road';
    }
    return f.type === 'zone';
  };

  // Pass 1: Vertex snap
  let bestVertexDist = vertexRadiusWorld;
  let bestVertex: { x: number; y: number; featureType: 'river' | 'waterArea' | 'road' | 'zone' } | null = null;
  for (const f of lightCity.features) {
    if (!isRelevantFeature(f) || f.type === 'label') continue;
    for (const pt of f.points) {
      const d = Math.hypot(rx - pt.x, ry - pt.y);
      if (d <= bestVertexDist) {
        bestVertexDist = d;
        bestVertex = { x: pt.x, y: pt.y, featureType: f.type };
      }
    }
  }
  if (bestVertex) {
    return {
      x: bestVertex.x,
      y: bestVertex.y,
      snapped: true,
      kind: 'vertex',
      featureType: bestVertex.featureType
    };
  }

  // Pass 2: Centerline projection snap (for rivers & roads)
  if (tool === 'river' || tool === 'waterArea' || tool === 'road') {
    let bestLineDist = centerlineRadiusWorld;
    let bestProj: { x: number; y: number; featureType: 'river' | 'road' } | null = null;
    for (const f of lightCity.features) {
      if (f.type !== 'river' && f.type !== 'road') continue;
      if (tool === 'road' && f.type !== 'road') continue;
      if (tool !== 'road' && f.type !== 'river') continue;
      const flat =
        f.type === 'river'
          ? sampleSmoothOpenSpline(f.points, 8)
          : sampleRoundedRoadPolyline(f.points, Boolean(f.closed), 36);
      const segPairs = flat.length / 2;
      for (let i = 0; i < segPairs - 1; i += 1) {
        const ax = flat[i * 2];
        const ay = flat[i * 2 + 1];
        const bx = flat[(i + 1) * 2];
        const by = flat[(i + 1) * 2 + 1];
        const dx = bx - ax;
        const dy = by - ay;
        const lenSq = dx * dx + dy * dy;
        const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((rx - ax) * dx + (ry - ay) * dy) / lenSq));
        const px = ax + t * dx;
        const py = ay + t * dy;
        const d = Math.hypot(rx - px, ry - py);
        if (d <= bestLineDist) {
          bestLineDist = d;
          bestProj = { x: r1(px), y: r1(py), featureType: f.type };
        }
      }
    }
    if (bestProj) {
      return {
        x: bestProj.x,
        y: bestProj.y,
        snapped: true,
        kind: 'centerline',
        featureType: bestProj.featureType
      };
    }
  }

  return { x: rx, y: ry, snapped: false };
}

