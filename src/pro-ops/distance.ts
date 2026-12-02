import { Section, Station } from '../types';
import { MapGraph } from '../lib/graphOps';
import { ProOpsDocument, ProScaleConfig, ProSectionOverride } from './types';

const EARTH_RADIUS_METERS = 6371008.8;

export function haversineMeters(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const rLat1 = toRad(lat1);
  const rLat2 = toRad(lat2);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(rLat1) * Math.cos(rLat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_METERS * c;
}

/**
 * 区间里程来源（按可信度从高到低）：
 * - override：用户为该区间手填的长度；
 * - line_total：用户为整条线标定了全长，按各区间的相对长度（有经纬度按经纬度，否则按画布折线）分摊；
 * - geo：两端车站都有 WGS-84 经纬度，按测地线计算（与底图模式无关，示意图上的画法不影响结果）；
 * - canvas_scale：只能按画布折线长度 × 全局比例尺估算（示意图通常不成比例，仅供参考）。
 */
export type DistanceSource = 'override' | 'line_total' | 'geo' | 'canvas_scale';

export const DISTANCE_SOURCE_LABEL: Record<DistanceSource, string> = {
  override: '手填',
  line_total: '全长标定',
  geo: '经纬度',
  canvas_scale: '示意估算'
};

export interface MeasuredSectionDistance {
  meters: number;
  source: DistanceSource;
}

type GeoLike = { lng?: number; lat?: number; refLng?: number; refLat?: number } | null | undefined;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** 取点的经纬度：优先当前地理坐标 lng/lat，没有则用参考坐标 refLng/refLat（轻城市 / 纯画布方案） */
const geoOf = (pt: GeoLike): { lng: number; lat: number } | null => {
  if (!pt) return null;
  if (finite(pt.lng) && finite(pt.lat)) return { lng: pt.lng, lat: pt.lat };
  if (finite(pt.refLng) && finite(pt.refLat)) return { lng: pt.refLng, lat: pt.refLat };
  return null;
};

/**
 * 测量单个物理区间的轨道长度（米），不含整线全长标定（见 getSectionDistanceTable）：
 * 1. 若有手工覆写值，优先采用覆写值；
 * 2. 若两端车站都有经纬度（且未关闭「优先用经纬度」），沿起点 -> 途经点 -> 终点累加 WGS84 测地线长度。
 *    与底图模式无关：轻城市 / 纯画布方案只要车站带坐标（如作品广场的真实城市）同样按真实距离计算；
 * 3. 否则沿世界坐标折线长度 × metersPerUnit 换算。
 * isGeoMode 参数保留以兼容旧调用方，不再影响结果。
 */
export function measureSectionDistance(
  section: Section,
  stationMap: ReadonlyMap<string, Station>,
  scaleConfig: ProScaleConfig,
  sectionOverrides: Readonly<Record<string, ProSectionOverride>>,
  isGeoMode: boolean
): MeasuredSectionDistance {
  const override = sectionOverrides[section.id]?.distanceMetersOverride;
  if (typeof override === 'number' && Number.isFinite(override) && override > 0) {
    return { meters: override, source: 'override' };
  }

  const start = stationMap.get(section.startStationId);
  const end = stationMap.get(section.endStationId);
  if (!start || !end) {
    return { meters: 1000, source: 'canvas_scale' };
  }

  const wps = section.waypoints || [];
  void isGeoMode;
  const startGeo = geoOf(start);
  const endGeo = geoOf(end);
  if (scaleConfig.useGeoDistanceWhenAvailable && startGeo && endGeo) {
    const geoPoints: Array<{ lng: number; lat: number }> = [startGeo];
    wps.forEach((wp) => {
      const g = geoOf(wp);
      if (g) geoPoints.push(g);
    });
    geoPoints.push(endGeo);

    let totalGeo = 0;
    for (let i = 1; i < geoPoints.length; i += 1) {
      totalGeo += haversineMeters(
        geoPoints[i - 1].lng,
        geoPoints[i - 1].lat,
        geoPoints[i].lng,
        geoPoints[i].lat
      );
    }
    return { meters: Math.max(30, Math.round(totalGeo)), source: 'geo' };
  }

  const pts: Array<{ x: number; y: number }> = [start, ...wps, end];
  let worldLen = 0;
  for (let i = 1; i < pts.length; i += 1) {
    worldLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  if (scaleConfig.metersPerUnit <= 0) {
    return { meters: 0, source: 'canvas_scale' };
  }
  const meters = Math.max(1, Math.round(worldLen * scaleConfig.metersPerUnit));
  return { meters, source: 'canvas_scale' };
}

type DistanceTable = Map<string, MeasuredSectionDistance>;
const tableCache = new WeakMap<ProOpsDocument, { sections: Section[]; stations: Station[]; table: DistanceTable }>();

/**
 * 全图区间里程表：在 measureSectionDistance 的基础上叠加「整条线全长标定」。
 * 某条线设置了 lineSpecs[lineId].lengthMetersOverride 时：手填区间保持原值，
 * 其余区间按各自的相对长度分摊「全长 − 手填之和」。这样示意图上画得长短不一也不影响总里程，
 * 有经纬度时分摊权重用真实测地线长度，比画布长度更接近实际。
 * 结果按 (proOps 文档, sections, stations) 对象缓存，运行图求解 / 相位搜索中反复调用不会重复计算。
 */
export function getSectionDistanceTable(graph: MapGraph, proOps: ProOpsDocument, isGeoMode = false): DistanceTable {
  const cached = tableCache.get(proOps);
  if (cached && cached.sections === graph.sections && cached.stations === graph.stations) return cached.table;

  const stationMap = new Map(graph.stations.map((s) => [s.id, s]));
  const table: DistanceTable = new Map();
  graph.sections.forEach((sec) => {
    table.set(sec.id, measureSectionDistance(sec, stationMap, proOps.scaleConfig, proOps.sectionOverrides, isGeoMode));
  });

  const sectionsByLine = new Map<string, Section[]>();
  graph.sections.forEach((sec) => {
    const list = sectionsByLine.get(sec.lineId);
    if (list) list.push(sec);
    else sectionsByLine.set(sec.lineId, [sec]);
  });
  sectionsByLine.forEach((secs, lineId) => {
    const target = proOps.lineSpecs[lineId]?.lengthMetersOverride;
    if (typeof target !== 'number' || !Number.isFinite(target) || target <= 0) return;
    const fixed = secs.filter((sec) => table.get(sec.id)?.source === 'override');
    const free = secs.filter((sec) => table.get(sec.id)?.source !== 'override');
    if (free.length === 0) return;
    const fixedSum = fixed.reduce((acc, sec) => acc + (table.get(sec.id)?.meters || 0), 0);
    const remaining = Math.max(free.length * 30, target - fixedSum);
    const weightSum = free.reduce((acc, sec) => acc + Math.max(1, table.get(sec.id)?.meters || 1), 0);
    free.forEach((sec) => {
      const w = Math.max(1, table.get(sec.id)?.meters || 1);
      table.set(sec.id, { meters: Math.max(30, Math.round((remaining * w) / weightSum)), source: 'line_total' });
    });
  });

  tableCache.set(proOps, { sections: graph.sections, stations: graph.stations, table });
  return table;
}

/** 单个区间的最终里程（含整线全长标定）；图与文档不匹配时退回单区间测量。 */
export function sectionDistance(
  graph: MapGraph,
  proOps: ProOpsDocument,
  isGeoMode: boolean,
  section: Section
): MeasuredSectionDistance {
  const hit = getSectionDistanceTable(graph, proOps, isGeoMode).get(section.id);
  if (hit) return hit;
  const stationMap = new Map(graph.stations.map((s) => [s.id, s]));
  return measureSectionDistance(section, stationMap, proOps.scaleConfig, proOps.sectionOverrides, isGeoMode);
}

/**
 * 两点标尺校准：给定两个车站的世界坐标与用户输入的真实直线（或区间）距离，反推 metersPerUnit。
 */
export function calibrateMetersPerUnitBetweenPoints(
  a: { x: number; y: number },
  b: { x: number; y: number },
  realDistanceMeters: number
): number | null {
  const worldDist = Math.hypot(b.x - a.x, b.y - a.y);
  if (!Number.isFinite(worldDist) || worldDist < 1e-3 || !Number.isFinite(realDistanceMeters) || realDistanceMeters <= 0) {
    return null;
  }
  const raw = realDistanceMeters / worldDist;
  return Math.max(0.2, Math.min(10000, Math.round(raw * 100) / 100));
}

export interface LineMileageSummary {
  lineId: string;
  lineName: string;
  color: string;
  lengthKm: number;
  stationCount: number;
  sectionCount: number;
  /** 本线里程的主要来源（按里程占比最大的来源），用于界面标注可信度 */
  source: DistanceSource;
  /** 本线是否有任何区间仍是「示意估算」 */
  hasEstimated: boolean;
}

export function computeNetworkMileageSummary(
  graph: MapGraph,
  proOps: ProOpsDocument,
  isGeoMode: boolean
): { totalLineKm: number; lines: LineMileageSummary[] } {
  const table = getSectionDistanceTable(graph, proOps, isGeoMode);
  const sectionsByLine = new Map<string, Section[]>();
  graph.sections.forEach((sec) => {
    const list = sectionsByLine.get(sec.lineId);
    if (list) list.push(sec);
    else sectionsByLine.set(sec.lineId, [sec]);
  });

  let totalMeters = 0;
  const lines: LineMileageSummary[] = graph.lines.map((line) => {
    const secs = sectionsByLine.get(line.id) || [];
    let lineMeters = 0;
    const bySource = new Map<DistanceSource, number>();
    secs.forEach((sec) => {
      const d = table.get(sec.id) || { meters: 0, source: 'canvas_scale' as DistanceSource };
      lineMeters += d.meters;
      bySource.set(d.source, (bySource.get(d.source) || 0) + d.meters);
    });
    totalMeters += lineMeters;
    let source: DistanceSource = 'canvas_scale';
    let best = -1;
    bySource.forEach((m, src) => {
      if (m > best) { best = m; source = src; }
    });
    return {
      lineId: line.id,
      lineName: line.name,
      color: line.color,
      lengthKm: Math.round((lineMeters / 1000) * 100) / 100,
      stationCount: line.stationIds.length,
      sectionCount: secs.length,
      source,
      hasEstimated: bySource.has('canvas_scale')
    };
  });

  return {
    totalLineKm: Math.round((totalMeters / 1000) * 100) / 100,
    lines
  };
}
