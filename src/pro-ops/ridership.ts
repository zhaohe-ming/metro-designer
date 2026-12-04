// 专业运营 Phase 1 客流预测引擎（轻量级四阶段模型 + Dial Logit 多路径分配 + 运能满载率闭环）。
// 架构铁律：只读引用核心绘制图（Line / Station / Section）与 ProOpsDocument，不修改核心三元组。

import { isJunctionStation, Line, MapSettings, Section, Station } from '../types';
import { MapGraph } from '../lib/graphOps';
import { computeNetworkMileageSummary, sectionDistance } from './distance';
import { ServiceKinematicsResult } from './kinematics';
import { SectionCapacityStat, TimetableSolveResult } from './timetable';
import { ProLanguage } from './i18n';
import {
  createDefaultLineSpec,
  DEFAULT_PRO_RIDERSHIP_CONFIG,
  FAST_SERVICE_CATEGORIES,
  ProDemandZone,
  ProDemandZoneKind,
  ProOpsDocument,
  ProRidershipConfig,
  ProServicePattern,
  ProServiceValidation,
  ProStationRole
} from './types';

export interface StationOdLink {
  stationId: string;
  stationName: string;
  /** 单向小时客流（人/小时） */
  volume: number;
  /** 占本站总出发/到达量的比例（0~1） */
  share: number;
  /** 广义出行时间（分钟） */
  travelTimeMin: number;
}

export interface SectionRidershipStat {
  sectionId: string;
  lineId: string;
  lineName: string;
  lineColor: string;
  fromStationId: string;
  toStationId: string;
  fromStationName: string;
  toStationName: string;
  distanceKm: number;
  /** 正向（start -> end）小时断面客流（人/小时） */
  forwardVolume: number;
  /** 反向（end -> start）小时断面客流（人/小时） */
  reverseVolume: number;
  /** 单向小时额定断面运能（pphpd） */
  capacityPphpd: number;
  /** 未配置显式交路时采用默认基线运能（6B / 240s 或线路制式） */
  usesBaselineCapacity: boolean;
  /** 正向满载率（0~N，1.0 = 100%） */
  forwardLoadFactor: number;
  /** 反向满载率（0~N，1.0 = 100%） */
  reverseLoadFactor: number;
  /** 双方向较高一侧满载率 */
  maxLoadFactor: number;
  dominantDirection: 'forward' | 'reverse';
  /** 若该区间同时开行快慢车，快车分担比例（0~1） */
  expressShare?: number;
}

export interface StationRidershipStat {
  stationId: string;
  stationName: string;
  x: number;
  y: number;
  lineIds: string[];
  isTransfer: boolean;
  inferredRole: Exclude<ProStationRole, 'auto'>;
  effectiveRole: Exclude<ProStationRole, 'auto'>;
  isRoleOverridden: boolean;
  /** 早高峰基准发生权重 */
  productionWeight: number;
  /** 早高峰基准吸引权重 */
  attractionWeight: number;
  /** 当前时段实际出发权重 */
  originWeight: number;
  /** 当前时段实际吸引权重 */
  destWeight: number;
  /** 小时进站量（人/小时） */
  boardings: number;
  /** 小时出站量（人/小时） */
  alightings: number;
  /** 小时换乘量（人/小时） */
  transfers: number;
  /** 综合集散量（进站 + 出站 + 换乘） */
  totalFlow: number;
}

export interface LineRidershipStat {
  lineId: string;
  lineName: string;
  color: string;
  lengthKm: number;
  /** 估算小时客运量（进站+换入人次/小时） */
  hourlyRidership: number;
  /** 估算日均客运量（人次/日） */
  estimatedDailyRidership: number;
  /** 客运强度（万人次/公里·日） */
  dailyIntensityPerKm: number;
  peakSectionVolume: number;
  peakSectionCapacity: number;
  peakLoadFactor: number;
  peakSectionLabel: string;
  avgLoadFactor: number;
  /** 快车客流分担比（存在快车交路时有值） */
  expressShare?: number;
  usesBaselineFallback: boolean;
}

export interface RidershipRecommendation {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  kind: 'overloaded_section' | 'crowded_transfer' | 'underutilized_line' | 'baseline_fallback';
  lineId?: string;
  sectionId?: string;
  stationId?: string;
  titleZh: string;
  titleEn: string;
  detailZh: string;
  detailEn: string;
}

export interface NetworkRidershipSummary {
  peakHourTrips: number;
  estimatedDailyTrips: number;
  networkLengthKm: number;
  /** 全网客运强度（万人次/公里·日） */
  dailyIntensityPerKm: number;
  avgTripDistanceKm: number;
  avgTransfers: number;
  maxLoadFactor: number;
  overloadedSectionCount: number;
  peakSectionVolume: number;
  scheduledLineCount: number;
  baselineLineCount: number;
}

export interface NetworkRidershipResult {
  config: ProRidershipConfig;
  summary: NetworkRidershipSummary;
  sectionFlows: SectionRidershipStat[];
  sectionFlowMap: Record<string, SectionRidershipStat>;
  stationFlows: StationRidershipStat[];
  stationFlowMap: Record<string, StationRidershipStat>;
  lineFlows: LineRidershipStat[];
  recommendations: RidershipRecommendation[];
  /** 按需毫秒级计算任意单站的 Top 10 出发 OD 期望线 */
  getStationTopOds: (stationId: string, limit?: number) => StationOdLink[];
}

export interface SerializedRidershipOdContext {
  nodeCount: number;
  hubCount: number;
  adjOffsets: Int32Array;
  adjTo: Int32Array;
  adjCost: Float64Array;
  stationIds: string[];
  stationNames: string[];
  originWeights: Float64Array;
  destWeights: Float64Array;
  transferPenaltyMin: number;
}

export interface SerializedRidershipResult {
  config: ProRidershipConfig;
  summary: NetworkRidershipSummary;
  sectionFlows: SectionRidershipStat[];
  sectionFlowMap: Record<string, SectionRidershipStat>;
  stationFlows: StationRidershipStat[];
  stationFlowMap: Record<string, StationRidershipStat>;
  lineFlows: LineRidershipStat[];
  recommendations: RidershipRecommendation[];
  odContext: SerializedRidershipOdContext | null;
}

export interface SolveRidershipParams {
  graph: MapGraph;
  proOps: ProOpsDocument;
  mapSettings: MapSettings;
  validations: Record<string, ProServiceValidation>;
  kinematicsMap: Record<string, ServiceKinematicsResult>;
  timetable: TimetableSolveResult;
  isGeoMode: boolean;
}

const HUB_NAME_REGEX =
  /机场|航站楼|火车站|高铁|客运站|口岸|南站|北站|东站|西站|总站|airport|terminal|grand central|penn station|central station|port authority|东京$|新宿$|品川$|上野$|池袋$|横滨$|大宫$/i;
const COMMERCIAL_NAME_REGEX =
  /广场|中心|商业|购物|大厦|公园|乐园|迪士尼|外滩|陆家嘴|新天地|王府井|国贸|西单|中环|铜锣湾|尖沙咀|涩谷|银座|秋叶原|六本木|表参道|大学|学院|plaza|center|centre|square|times sq|herald sq|union sq|world trade|disney|univ|college/i;

export const STATION_ROLE_WEIGHTS: Record<Exclude<ProStationRole, 'auto'>, { prod: number; attr: number }> = {
  cbd: { prod: 42, attr: 165 },
  residential: { prod: 120, attr: 30 },
  hub: { prod: 125, attr: 155 },
  commercial: { prod: 58, attr: 125 },
  suburban: { prod: 72, attr: 22 }
};

export function getLoadFactorColor(loadFactor: number, isDark = false): string {
  if (loadFactor > 1.15) return isDark ? '#f43f5e' : '#be123c';
  if (loadFactor > 1.0) return isDark ? '#fb7185' : '#e11d48';
  if (loadFactor >= 0.85) return isDark ? '#fb923c' : '#ea580c';
  if (loadFactor >= 0.6) return isDark ? '#facc15' : '#ca8a04';
  if (loadFactor >= 0.3) return isDark ? '#34d399' : '#10b981';
  return isDark ? '#38bdf8' : '#0ea5e9';
}

export function getDemandZoneColor(kind: ProDemandZoneKind, isDark = false): string {
  if (kind === 'employment') return isDark ? '#60a5fa' : '#2563eb';
  if (kind === 'hub') return isDark ? '#fbbf24' : '#d97706';
  return isDark ? '#34d399' : '#059669';
}

/** 方案 A/B 对比配色：绿色减压 / 灰色持平 / 橙红增压 / 紫蓝新增区间 */
export function getDiffColor(deltaLoadFactor: number, isNewSection: boolean, isDark = false): string {
  if (isNewSection) return isDark ? '#a78bfa' : '#7c3aed';
  if (deltaLoadFactor <= -0.15) return isDark ? '#10b981' : '#047857';
  if (deltaLoadFactor <= -0.04) return isDark ? '#34d399' : '#10b981';
  if (deltaLoadFactor >= 0.15) return isDark ? '#f43f5e' : '#be123c';
  if (deltaLoadFactor >= 0.04) return isDark ? '#fb923c' : '#ea580c';
  return isDark ? '#64748b' : '#94a3b8';
}

export function resolveRidershipConfig(proOps: ProOpsDocument): ProRidershipConfig {
  const c = proOps.ridershipConfig;
  if (!c) return { ...DEFAULT_PRO_RIDERSHIP_CONFIG };
  return {
    scenario: c.scenario === 'pm_peak' || c.scenario === 'off_peak' ? c.scenario : 'am_peak',
    demandMultiplier: Math.max(0.2, Math.min(4.0, Number(c.demandMultiplier) || 1.0)),
    transferPenaltyMin: Math.max(2, Math.min(15, Number(c.transferPenaltyMin) || 5.5)),
    logitBeta: Math.max(0.05, Math.min(0.4, Number(c.logitBeta) || 0.14)),
    peakHourShare: Math.max(0.06, Math.min(0.18, Number(c.peakHourShare) || 0.115)),
    ...(Array.isArray(c.demandZones) && c.demandZones.length > 0
      ? { demandZones: c.demandZones.map((z) => ({ ...z })) }
      : {})
  };
}

/** 广义阻抗衰减函数 f(c)（c 为广义分钟数）：鼓励 10~40 分钟典型都市轨交出行，平滑衰减超长距离 */
function gravityDeterrence(costMin: number): number {
  const c = Math.max(1.5, costMin);
  return Math.pow(c + 5.0, -0.78) * Math.exp(-0.024 * c);
}

/** 紧凑二叉最小堆，专用于高密度大网的零分配 Dijkstra 求解 */
class MinHeap {
  private nodes: number[] = [];
  private keys: number[] = [];
  topKey = 0;

  get size(): number {
    return this.nodes.length;
  }

  clear(): void {
    this.nodes.length = 0;
    this.keys.length = 0;
  }

  push(node: number, key: number): void {
    let i = this.nodes.length;
    this.nodes.push(node);
    this.keys.push(key);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.keys[parent] <= key) break;
      this.nodes[i] = this.nodes[parent];
      this.keys[i] = this.keys[parent];
      i = parent;
    }
    this.nodes[i] = node;
    this.keys[i] = key;
  }

  popNode(): number {
    const topNode = this.nodes[0];
    this.topKey = this.keys[0];
    const lastNode = this.nodes.pop()!;
    const lastKey = this.keys.pop()!;
    const len = this.nodes.length;
    if (len > 0) {
      let i = 0;
      while (true) {
        const l = (i << 1) + 1;
        const r = l + 1;
        let smallest = i;
        if (l < len && this.keys[l] < (smallest === i ? lastKey : this.keys[smallest])) {
          smallest = l;
        }
        if (r < len && this.keys[r] < (smallest === i ? lastKey : this.keys[smallest])) {
          smallest = r;
        }
        if (smallest === i) break;
        this.nodes[i] = this.nodes[smallest];
        this.keys[i] = this.keys[smallest];
        i = smallest;
      }
      this.nodes[i] = lastNode;
      this.keys[i] = lastKey;
    }
    return topNode;
  }
}

interface HyperEdge {
  to: number;
  costMin: number;
  kind: 'board' | 'alight' | 'hop';
  /** boarding 发生站下标（用于核算换乘量） */
  stationIdx?: number;
  lineId?: string;
  isExpress?: boolean;
  /** hop 边经过的物理有向区间列表 */
  hops?: Array<{ secIdx: number; forward: boolean; distKm: number; lineId: string }>;
}

interface BuiltHyperGraph {
  nodeCount: number;
  hubCount: number;
  adj: HyperEdge[][];
}

interface StationWeightInfo {
  stationIdx: number;
  station: Station;
  lineIds: string[];
  inferredRole: Exclude<ProStationRole, 'auto'>;
  effectiveRole: Exclude<ProStationRole, 'auto'>;
  isRoleOverridden: boolean;
  productionWeight: number;
  attractionWeight: number;
  originWeight: number;
  destWeight: number;
}

/**
 * 第一阶段：零配置推断车站角色与发生/吸引权重，并叠合用户手工角色与权重覆盖。
 */
function inferStationWeights(
  realStations: Station[],
  lines: Line[],
  proOps: ProOpsDocument,
  mapSettings: MapSettings,
  config: ProRidershipConfig
): StationWeightInfo[] {
  const n = realStations.length;
  const lineSetBySt = new Map<string, Set<string>>();
  lines.forEach((l) => {
    l.stationIds.forEach((sid) => {
      let set = lineSetBySt.get(sid);
      if (!set) {
        set = new Set<string>();
        lineSetBySt.set(sid, set);
      }
      set.add(l.id);
    });
  });

  // 计算网络空间尺度（用于多中心局部密度评估，兼容上海/东京/大湾区多城市群）
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  realStations.forEach((s) => {
    if (s.x < minX) minX = s.x;
    if (s.x > maxX) maxX = s.x;
    if (s.y < minY) minY = s.y;
    if (s.y > maxY) maxY = s.y;
  });
  const span = Math.max(200, Math.hypot(maxX - minX, maxY - minY));
  const localRadius = span * 0.14;
  const localRadiusSq = localRadius * localRadius;

  // 轻城市底图 district 标签作为城市主中心加权锚点
  const districtAnchors: Array<{ x: number; y: number }> = [];
  if (mapSettings.baseMap.mode === 'light-city' && mapSettings.baseMap.lightCity?.features) {
    mapSettings.baseMap.lightCity.features.forEach((f) => {
      if (f.type === 'label' && f.kind === 'district') {
        districtAnchors.push({ x: f.x, y: f.y });
      }
    });
  }

  // 局部密度：O(N²) 仅在 N <= 600 时精确计算；更大网络用空间网格近似（O(N) 毫秒级）
  const localDensity = new Float64Array(n);
  if (n <= 600) {
    for (let i = 0; i < n; i += 1) {
      const si = realStations[i];
      let acc = 0;
      for (let j = 0; j < n; j += 1) {
        const sj = realStations[j];
        const dx = si.x - sj.x;
        const dy = si.y - sj.y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= localRadiusSq) {
          const degJ = lineSetBySt.get(sj.id)?.size || 1;
          acc += (1 + (degJ - 1) * 0.65) * (1 - Math.sqrt(d2) / localRadius);
        }
      }
      localDensity[i] = acc;
    }
  } else {
    const cell = Math.max(80, localRadius * 0.5);
    const grid = new Map<string, number[]>();
    for (let i = 0; i < n; i += 1) {
      const gx = Math.floor(realStations[i].x / cell);
      const gy = Math.floor(realStations[i].y / cell);
      const k = `${gx},${gy}`;
      const bucket = grid.get(k);
      if (bucket) bucket.push(i);
      else grid.set(k, [i]);
    }
    for (let i = 0; i < n; i += 1) {
      const si = realStations[i];
      const gx = Math.floor(si.x / cell);
      const gy = Math.floor(si.y / cell);
      let acc = 0;
      for (let dxC = -2; dxC <= 2; dxC += 1) {
        for (let dyC = -2; dyC <= 2; dyC += 1) {
          const bucket = grid.get(`${gx + dxC},${gy + dyC}`);
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b += 1) {
            const j = bucket[b];
            const sj = realStations[j];
            const d2 = (si.x - sj.x) ** 2 + (si.y - sj.y) ** 2;
            if (d2 <= localRadiusSq) {
              const degJ = lineSetBySt.get(sj.id)?.size || 1;
              acc += (1 + (degJ - 1) * 0.65) * (1 - Math.sqrt(d2) / localRadius);
            }
          }
        }
      }
      localDensity[i] = acc;
    }
  }

  let maxDensity = 1;
  let maxDeg = 1;
  for (let i = 0; i < n; i += 1) {
    if (localDensity[i] > maxDensity) maxDensity = localDensity[i];
    const deg = lineSetBySt.get(realStations[i].id)?.size || 1;
    if (deg > maxDeg) maxDeg = deg;
  }

  const anchorRadius = span * 0.085;
  const results: StationWeightInfo[] = [];

  for (let i = 0; i < n; i += 1) {
    const st = realStations[i];
    const lineIds = Array.from(lineSetBySt.get(st.id) || []);
    const deg = Math.max(1, lineIds.length);
    const normDens = localDensity[i] / maxDensity;
    const normDeg = maxDeg > 1 ? Math.min(1, (deg - 1) / Math.max(2, maxDeg - 1)) : 0;

    let nearDistrictBonus = 0;
    for (let a = 0; a < districtAnchors.length; a += 1) {
      const d = Math.hypot(st.x - districtAnchors[a].x, st.y - districtAnchors[a].y);
      if (d < anchorRadius) {
        nearDistrictBonus = Math.max(nearDistrictBonus, (1 - d / anchorRadius) * 0.22);
      }
    }

    const centrality = Math.min(1, 0.56 * normDens + 0.34 * normDeg + nearDistrictBonus);
    const isHubName = HUB_NAME_REGEX.test(st.name);
    const isCommercialName = COMMERCIAL_NAME_REGEX.test(st.name);

    let inferredRole: Exclude<ProStationRole, 'auto'>;
    if (isHubName) {
      inferredRole = 'hub';
    } else if (centrality >= 0.64 || (deg >= 3 && centrality >= 0.48)) {
      inferredRole = 'cbd';
    } else if (isCommercialName && centrality >= 0.34) {
      inferredRole = 'commercial';
    } else if (centrality >= 0.25) {
      inferredRole = 'residential';
    } else {
      inferredRole = 'suburban';
    }

    // 连续基础发生/吸引权重（保证同角色内仍有平滑空间梯度）
    let prod = 45 + (1 - centrality) * 58 + (deg - 1) * 14;
    let attr = 20 + centrality * 124 + (deg - 1) * 26;
    if (isHubName) {
      prod += 45;
      attr += 68;
    } else if (isCommercialName) {
      prod += 10;
      attr += 46;
    }

    const profile = proOps.stationProfiles[st.id];
    const manualRole = profile?.stationRole && profile.stationRole !== 'auto' ? profile.stationRole : undefined;
    const effectiveRole = manualRole || inferredRole;
    const isRoleOverridden = Boolean(
      manualRole ||
        typeof profile?.productionWeight === 'number' ||
        typeof profile?.attractionWeight === 'number'
    );

    if (manualRole) {
      const preset = STATION_ROLE_WEIGHTS[manualRole];
      prod = preset.prod + (deg - 1) * 10;
      attr = preset.attr + (deg - 1) * 14;
    }

    // 叠合 Phase 2 区域人口 / 就业 / 枢纽热力画笔的高斯空间衰减场
    const zones: ProDemandZone[] = config.demandZones || [];
    if (zones.length > 0) {
      const metersPerUnit = Math.max(1, proOps.scaleConfig?.metersPerUnit || 25);
      for (let zIdx = 0; zIdx < zones.length; zIdx += 1) {
        const z = zones[zIdx];
        const radius = Math.max(40, z.radius);
        let distWorld: number;
        if (
          typeof z.lng === 'number' &&
          typeof z.lat === 'number' &&
          typeof st.lng === 'number' &&
          typeof st.lat === 'number'
        ) {
          const avgLatRad = (((z.lat + st.lat) * 0.5) * Math.PI) / 180;
          const dxM = (st.lng - z.lng) * 111320 * Math.cos(avgLatRad);
          const dyM = (st.lat - z.lat) * 110950;
          distWorld = Math.hypot(dxM, dyM) / metersPerUnit;
        } else {
          distWorld = Math.hypot(st.x - z.x, st.y - z.y);
        }
        if (distWorld > radius * 2.4) continue;
        const g = Math.exp(-0.5 * (distWorld / radius) ** 2) * z.strength;
        if (z.kind === 'residential') {
          prod += 145 * g;
          attr += 18 * g;
        } else if (z.kind === 'employment') {
          prod += 20 * g;
          attr += 170 * g;
        } else {
          prod += 120 * g;
          attr += 135 * g;
        }
      }
    }

    if (typeof profile?.productionWeight === 'number' && Number.isFinite(profile.productionWeight)) {
      prod = profile.productionWeight;
    }
    if (typeof profile?.attractionWeight === 'number' && Number.isFinite(profile.attractionWeight)) {
      attr = profile.attractionWeight;
    }

    prod = Math.max(0, Math.round(prod));
    attr = Math.max(0, Math.round(attr));

    let originWeight: number;
    let destWeight: number;
    if (config.scenario === 'am_peak') {
      originWeight = 0.84 * prod + 0.16 * attr;
      destWeight = 0.16 * prod + 0.84 * attr;
    } else if (config.scenario === 'pm_peak') {
      originWeight = 0.16 * prod + 0.84 * attr;
      destWeight = 0.84 * prod + 0.16 * attr;
    } else {
      originWeight = 0.5 * prod + 0.5 * attr;
      destWeight = 0.5 * prod + 0.5 * attr;
    }

    results.push({
      stationIdx: i,
      station: st,
      lineIds,
      inferredRole,
      effectiveRole,
      isRoleOverridden,
      productionWeight: prod,
      attractionWeight: attr,
      originWeight,
      destWeight
    });
  }

  return results;
}

/**
 * 构建服务扩展超图（Transit Hypergraph）：
 * - 已配置有效交路的线路直接按交路停站/越站/跨线直通/真实发车间隔建模（快车自动跳过越站、直通免换乘惩罚）；
 * - 尚未配置交路的物理线路自动生成基线站站停虚拟交路（确保零配置打开客流页签也能瞬间求解全网）。
 */
function buildTransitHyperGraph(params: {
  realStations: Station[];
  stationIdxById: Map<string, number>;
  graph: MapGraph;
  proOps: ProOpsDocument;
  validations: Record<string, ProServiceValidation>;
  kinematicsMap: Record<string, ServiceKinematicsResult>;
  timetable: TimetableSolveResult;
  isGeoMode: boolean;
  config: ProRidershipConfig;
  sectionDistKm: Float64Array;
  sectionIdxById: Map<string, number>;
}): {
  hyper: BuiltHyperGraph;
  sectionCapacity: Float64Array;
  sectionUsesBaseline: Uint8Array;
  lineUsesBaseline: Set<string>;
  lineHasExpress: Set<string>;
} {
  const {
    realStations,
    stationIdxById,
    graph,
    proOps,
    validations,
    kinematicsMap,
    timetable,
    isGeoMode,
    config,
    sectionDistKm,
    sectionIdxById
  } = params;

  const hubCount = realStations.length;
  const adj: HyperEdge[][] = Array.from({ length: hubCount }, () => []);

  const allocNode = (): number => {
    const id = adj.length;
    adj.push([]);
    return id;
  };

  const ttCapMap = new Map<string, SectionCapacityStat>(
    timetable.sectionCapacity.map((c) => [c.sectionId, c])
  );

  const sectionCapacity = new Float64Array(graph.sections.length);
  const sectionUsesBaseline = new Uint8Array(graph.sections.length);
  const coveredSectionIds = new Set<string>();
  const lineHasExpress = new Set<string>();
  const lineHasScheduled = new Set<string>();

  // 1. 先装载所有已配置且有效的真实运行交路
  proOps.servicePatterns.forEach((pattern: ProServicePattern) => {
    const val = validations[pattern.id];
    const kin = kinematicsMap[pattern.id];
    if (!val || val.status !== 'valid' || !kin || kin.status !== 'valid') return;
    if (pattern.routeSteps.length === 0) return;

    const isExpress =
      FAST_SERVICE_CATEGORIES.includes(pattern.category) ||
      pattern.routeSteps.some((st) => st.kind === 'section' && !st.stopAtEnd);

    const headwayMin = Math.max(1.0, pattern.headwaySec / 60);
    // 广义上车成本 = 1.5 × 平均候车时间 + 换乘惩罚（终点下车时扣除 1 次换乘惩罚，天然实现直通零换乘）
    const boardCost = 1.5 * (headwayMin * 0.5) + config.transferPenaltyMin;

    // 整理本交路在正向上的有效物理区间步与停站序列
    const buildDirection = (reverse: boolean) => {
      const steps = reverse ? [...pattern.routeSteps].reverse() : pattern.routeSteps;
      interface StopHop {
        fromStIdx: number;
        toStIdx: number;
        runMin: number;
        hops: Array<{ secIdx: number; forward: boolean; distKm: number; lineId: string }>;
        primaryLineId: string;
      }

      const stopHops: StopHop[] = [];
      let curStartStId: string | null = null;
      let accTimeMin = 0;
      let accHops: Array<{ secIdx: number; forward: boolean; distKm: number; lineId: string }> = [];
      let primaryLineId = '';

      for (let i = 0; i < steps.length; i += 1) {
        const step = steps[i];
        const fromId = reverse ? step.toStationId : step.fromStationId;
        const toId = reverse ? step.fromStationId : step.toStationId;

        if (curStartStId === null) {
          const fromIdx = stationIdxById.get(fromId);
          if (fromIdx !== undefined) curStartStId = fromId;
        }

        if (step.kind === 'section') {
          const secIdx = sectionIdxById.get(step.sectionId);
          if (secIdx === undefined) continue;
          const sec = graph.sections[secIdx];
          coveredSectionIds.add(sec.id);
          lineHasScheduled.add(sec.lineId);
          if (isExpress) lineHasExpress.add(sec.lineId);
          primaryLineId = sec.lineId;

          const distKm = sectionDistKm[secIdx];
          const spec = proOps.lineSpecs[sec.lineId] || createDefaultLineSpec('6B');
          const cruiseKmh = Math.max(25, Math.min(spec.maxSpeedKmh, proOps.sectionOverrides[sec.id]?.speedLimitKmh || spec.maxSpeedKmh) * (isExpress ? 0.78 : 0.62));
          const segMin = Math.max(0.85, (distKm / cruiseKmh) * 60 + 0.35);
          accTimeMin += segMin;
          accHops.push({
            secIdx,
            forward: sec.startStationId === fromId,
            distKm,
            lineId: sec.lineId
          });
        } else {
          // 跨线连接（同站道岔 / 异站联络线）：保留在车上、零换乘惩罚！
          accTimeMin += 0.7;
        }

        const isLastStep = i === steps.length - 1;
        const stopsHere = isLastStep
          ? true
          : reverse
            ? i + 1 < steps.length
              ? steps[i + 1].stopAtEnd !== false
              : true
            : step.stopAtEnd !== false;

        const toIdx = stationIdxById.get(toId);
        if (stopsHere && toIdx !== undefined && curStartStId !== null) {
          const fromIdx = stationIdxById.get(curStartStId);
          if (fromIdx !== undefined && fromIdx !== toIdx && accHops.length > 0) {
            stopHops.push({
              fromStIdx: fromIdx,
              toStIdx: toIdx,
              runMin: accTimeMin + (isLastStep ? 0 : 0.5),
              hops: accHops,
              primaryLineId: primaryLineId || accHops[0].lineId
            });
          }
          curStartStId = toId;
          accTimeMin = 0;
          accHops = [];
        }
      }

      if (stopHops.length === 0) return;

      // 为该交路该方向的每个停站分配一个 board 节点并串联
      const boardNodeByStep = new Map<number, number>();
      const getBoardNode = (posIdx: number, stIdx: number, lineId: string): number => {
        const existing = boardNodeByStep.get(posIdx);
        if (existing !== undefined) return existing;
        const nid = allocNode();
        boardNodeByStep.set(posIdx, nid);
        adj[stIdx].push({
          to: nid,
          costMin: boardCost,
          kind: 'board',
          stationIdx: stIdx,
          lineId,
          isExpress
        });
        adj[nid].push({
          to: stIdx,
          costMin: 0.0001,
          kind: 'alight',
          stationIdx: stIdx,
          lineId,
          isExpress
        });
        return nid;
      };

      stopHops.forEach((h, idx) => {
        const uNode = getBoardNode(idx, h.fromStIdx, h.primaryLineId);
        const vNode = getBoardNode(idx + 1, h.toStIdx, h.primaryLineId);
        adj[uNode].push({
          to: vNode,
          costMin: h.runMin,
          kind: 'hop',
          lineId: h.primaryLineId,
          isExpress,
          hops: h.hops
        });
      });
    };

    buildDirection(false);
    if (pattern.bidirectional) {
      buildDirection(true);
    }
  });

  // 2. 为尚未被交路覆盖的物理区间/线路生成基线本地服务（零配置即用）
  const baselineSectionsByLine = new Map<string, number[]>();
  for (let secIdx = 0; secIdx < graph.sections.length; secIdx += 1) {
    const sec = graph.sections[secIdx];
    const ttStat = ttCapMap.get(sec.id);
    if (ttStat && ttStat.totalPphpd > 0 && coveredSectionIds.has(sec.id)) {
      sectionCapacity[secIdx] = ttStat.totalPphpd;
      sectionUsesBaseline[secIdx] = 0;
    } else {
      const spec = proOps.lineSpecs[sec.lineId] || createDefaultLineSpec('6B');
      const baseHeadwaySec = Math.max(120, Math.min(360, spec.minHeadwaySec ? spec.minHeadwaySec * 2 : 240));
      sectionCapacity[secIdx] = Math.round((spec.carCapacity * 3600) / baseHeadwaySec);
      sectionUsesBaseline[secIdx] = 1;
      const list = baselineSectionsByLine.get(sec.lineId);
      if (list) list.push(secIdx);
      else baselineSectionsByLine.set(sec.lineId, [secIdx]);
    }
  }

  const lineUsesBaseline = new Set<string>();
  baselineSectionsByLine.forEach((secIndices, lineId) => {
    if (!lineHasScheduled.has(lineId)) lineUsesBaseline.add(lineId);
    const spec = proOps.lineSpecs[lineId] || createDefaultLineSpec('6B');
    const baseHeadwayMin = Math.max(2.0, Math.min(6.0, ((spec.minHeadwaySec || 120) * 2) / 60));
    const boardCost = 1.5 * (baseHeadwayMin * 0.5) + config.transferPenaltyMin;
    const cruiseKmh = Math.max(25, spec.maxSpeedKmh * 0.62);

    // 同一条线路的基线站站停共享每站一个 board 节点（同线续乘零换乘惩罚！）
    const lineNodeBySt = new Map<number, number>();
    const getLineNode = (stIdx: number): number => {
      const existing = lineNodeBySt.get(stIdx);
      if (existing !== undefined) return existing;
      const nid = allocNode();
      lineNodeBySt.set(stIdx, nid);
      adj[stIdx].push({
        to: nid,
        costMin: boardCost,
        kind: 'board',
        stationIdx: stIdx,
        lineId,
        isExpress: false
      });
      adj[nid].push({
        to: stIdx,
        costMin: 0.0001,
        kind: 'alight',
        stationIdx: stIdx,
        lineId,
        isExpress: false
      });
      return nid;
    };

    secIndices.forEach((secIdx) => {
      const sec = graph.sections[secIdx];
      const uIdx = stationIdxById.get(sec.startStationId);
      const vIdx = stationIdxById.get(sec.endStationId);
      if (uIdx === undefined || vIdx === undefined || uIdx === vIdx) return;

      const distKm = sectionDistKm[secIdx];
      const runMin = Math.max(1.0, (distKm / cruiseKmh) * 60 + 0.65);
      const uNode = getLineNode(uIdx);
      const vNode = getLineNode(vIdx);

      adj[uNode].push({
        to: vNode,
        costMin: runMin,
        kind: 'hop',
        lineId,
        isExpress: false,
        hops: [{ secIdx, forward: true, distKm, lineId }]
      });
      adj[vNode].push({
        to: uNode,
        costMin: runMin,
        kind: 'hop',
        lineId,
        isExpress: false,
        hops: [{ secIdx, forward: false, distKm, lineId }]
      });
    });
  });

  // 忽略未使用的 isGeoMode 警告占位（已通过 sectionDistKm 计算）
  void isGeoMode;

  return {
    hyper: { nodeCount: adj.length, hubCount, adj },
    sectionCapacity,
    sectionUsesBaseline,
    lineUsesBaseline,
    lineHasExpress
  };
}

/** 单源 Dijkstra（CSR 扁平数组 + 可复用工作缓冲区，零内存分配） */
function runSingleOriginDijkstraReuse(
  adjOffsets: Int32Array,
  adjTo: Int32Array,
  adjCost: Float64Array,
  originHub: number,
  dist: Float64Array,
  visited: Uint8Array,
  order: Int32Array,
  heap: MinHeap
): number {
  dist.fill(Infinity);
  visited.fill(0);
  heap.clear();
  let visitedCount = 0;

  dist[originHub] = 0;
  heap.push(originHub, 0);

  while (heap.size > 0) {
    const u = heap.popNode();
    const d = heap.topKey;
    if (visited[u]) continue;
    visited[u] = 1;
    order[visitedCount++] = u;

    const start = adjOffsets[u];
    const end = adjOffsets[u + 1];
    for (let idx = start; idx < end; idx += 1) {
      const to = adjTo[idx];
      const nd = d + adjCost[idx];
      if (nd < dist[to]) {
        dist[to] = nd;
        heap.push(to, nd);
      }
    }
  }

  return visitedCount;
}

/**
 * 为大网（N > 220）选取代表性出发站，并将邻近普通站的发生权重安全聚合到最近代表站，
 * 确保即使 1,225 站大东京线网也能在 ~60-120ms 内完成全网 Dial Logit 分配且无盲区。
 */
function selectRepresentativeOrigins(
  weights: StationWeightInfo[],
  maxOrigins = 180
): Array<{ stIdx: number; scaledOriginWeight: number }> {
  const n = weights.length;
  if (n <= maxOrigins) {
    return weights.map((w) => ({ stIdx: w.stationIdx, scaledOriginWeight: w.originWeight }));
  }

  const chosen = new Set<number>();
  // 1. 必选：所有手工覆盖过角色/权重的站点 + 按换乘度数与权重排序的枢纽站
  weights.forEach((w) => {
    if (w.isRoleOverridden) chosen.add(w.stationIdx);
  });

  const hubsSorted = [...weights].sort(
    (a, b) =>
      b.lineIds.length - a.lineIds.length ||
      b.originWeight + b.destWeight - (a.originWeight + a.destWeight)
  );
  for (let i = 0; i < hubsSorted.length && chosen.size < Math.floor(maxOrigins * 0.58); i += 1) {
    if (hubsSorted[i].lineIds.length >= 2 || hubsSorted[i].effectiveRole === 'hub') {
      chosen.add(hubsSorted[i].stationIdx);
    }
  }

  // 2. 均匀补足全网各条线路与郊区走廊的代表站
  const step = Math.max(1, Math.floor(n / Math.max(1, maxOrigins - chosen.size)));
  for (let i = 0; i < n && chosen.size < maxOrigins; i += step) {
    chosen.add(i);
  }
  for (let i = 0; i < n && chosen.size < maxOrigins; i += 1) {
    chosen.add(i);
  }

  const repList = Array.from(chosen);
  const weightAcc = new Float64Array(repList.length);
  const repIdxMap = new Map<number, number>(repList.map((stIdx, k) => [stIdx, k]));

  for (let i = 0; i < n; i += 1) {
    const direct = repIdxMap.get(i);
    if (direct !== undefined) {
      weightAcc[direct] += weights[i].originWeight;
      continue;
    }
    const si = weights[i].station;
    const linesI = weights[i].lineIds;
    let bestK = 0;
    let bestScore = Infinity;
    for (let k = 0; k < repList.length; k += 1) {
      const rStIdx = repList[k];
      const sr = weights[rStIdx].station;
      const d = Math.hypot(si.x - sr.x, si.y - sr.y);
      const sharesLine = linesI.some((lid) => weights[rStIdx].lineIds.includes(lid));
      const score = sharesLine ? d * 0.45 : d;
      if (score < bestScore) {
        bestScore = score;
        bestK = k;
      }
    }
    weightAcc[bestK] += weights[i].originWeight;
  }

  return repList.map((stIdx, k) => ({
    stIdx,
    scaledOriginWeight: weightAcc[k]
  }));
}

function packHyperGraphToCsr(hyper: BuiltHyperGraph): {
  adjOffsets: Int32Array;
  adjTo: Int32Array;
  adjCost: Float64Array;
} {
  const { nodeCount, adj } = hyper;
  let totalEdges = 0;
  for (let u = 0; u < nodeCount; u += 1) {
    totalEdges += adj[u].length;
  }
  const adjOffsets = new Int32Array(nodeCount + 1);
  const adjTo = new Int32Array(totalEdges);
  const adjCost = new Float64Array(totalEdges);
  let cursor = 0;
  for (let u = 0; u < nodeCount; u += 1) {
    adjOffsets[u] = cursor;
    const edges = adj[u];
    for (let i = 0; i < edges.length; i += 1) {
      adjTo[cursor] = edges[i].to;
      adjCost[cursor] = edges[i].costMin;
      cursor += 1;
    }
  }
  adjOffsets[nodeCount] = cursor;
  return { adjOffsets, adjTo, adjCost };
}

function runSingleOriginDijkstraCsr(
  odContext: SerializedRidershipOdContext,
  originHub: number
): Float64Array {
  const { nodeCount, adjOffsets, adjTo, adjCost } = odContext;
  const dist = new Float64Array(nodeCount);
  dist.fill(Infinity);
  const visited = new Uint8Array(nodeCount);
  const heap = new MinHeap();
  dist[originHub] = 0;
  heap.push(originHub, 0);

  while (heap.size > 0) {
    const u = heap.popNode();
    const d = heap.topKey;
    if (visited[u]) continue;
    visited[u] = 1;
    const start = adjOffsets[u];
    const end = adjOffsets[u + 1];
    for (let idx = start; idx < end; idx += 1) {
      const to = adjTo[idx];
      const nd = d + adjCost[idx];
      if (nd < dist[to]) {
        dist[to] = nd;
        heap.push(to, nd);
      }
    }
  }
  return dist;
}

/**
 * 将 Worker 返回的纯数据客流结果在主线程水合为完整 NetworkRidershipResult（含按需单站 <1ms OD 查询）。
 */
export function hydrateRidershipResult(serialized: SerializedRidershipResult): NetworkRidershipResult {
  const { odContext, stationFlowMap } = serialized;
  if (!odContext) {
    return {
      config: serialized.config,
      summary: serialized.summary,
      sectionFlows: serialized.sectionFlows,
      sectionFlowMap: serialized.sectionFlowMap,
      stationFlows: serialized.stationFlows,
      stationFlowMap: serialized.stationFlowMap,
      lineFlows: serialized.lineFlows,
      recommendations: serialized.recommendations,
      getStationTopOds: () => []
    };
  }

  const stationIdxById = new Map<string, number>(odContext.stationIds.map((id, idx) => [id, idx]));
  const odCache = new Map<string, StationOdLink[]>();

  const getStationTopOds = (stationId: string, limit = 10): StationOdLink[] => {
    const cacheKey = `${stationId}::${limit}`;
    const cached = odCache.get(cacheKey);
    if (cached) return cached;

    const originHub = stationIdxById.get(stationId);
    if (originHub === undefined) return [];
    const dist = runSingleOriginDijkstraCsr(odContext, originHub);
    const originW = odContext.originWeights[originHub];
    const rawLinks: Array<{ stIdx: number; rawTrip: number; costMin: number }> = [];
    let rawSum = 0;

    for (let dHub = 0; dHub < odContext.hubCount; dHub += 1) {
      if (dHub === originHub) continue;
      const rawCost = dist[dHub];
      if (!Number.isFinite(rawCost)) continue;
      const genCost = Math.max(1.5, rawCost - odContext.transferPenaltyMin);
      const destW = odContext.destWeights[dHub];
      if (destW <= 0) continue;
      const trip = originW * destW * gravityDeterrence(genCost);
      if (trip <= 1e-9) continue;
      rawLinks.push({ stIdx: dHub, rawTrip: trip, costMin: genCost });
      rawSum += trip;
    }

    rawLinks.sort((a, b) => b.rawTrip - a.rawTrip);
    const stBoardings = stationFlowMap[stationId]?.boardings || 0;
    const top = rawLinks.slice(0, limit).map((item) => {
      const share = rawSum > 0 ? item.rawTrip / rawSum : 0;
      return {
        stationId: odContext.stationIds[item.stIdx],
        stationName: odContext.stationNames[item.stIdx],
        volume: Math.round(stBoardings * share),
        share: Math.round(share * 1000) / 1000,
        travelTimeMin: Math.round(item.costMin * 10) / 10
      };
    });
    odCache.set(cacheKey, top);
    return top;
  };

  return {
    config: serialized.config,
    summary: serialized.summary,
    sectionFlows: serialized.sectionFlows,
    sectionFlowMap: serialized.sectionFlowMap,
    stationFlows: serialized.stationFlows,
    stationFlowMap: serialized.stationFlowMap,
    lineFlows: serialized.lineFlows,
    recommendations: serialized.recommendations,
    getStationTopOds
  };
}

/**
 * 客流预测总求解器（返回可跨 Web Worker 零拷贝传输的纯数据结构）。
 */
export function solveNetworkRidershipSerializable(params: SolveRidershipParams): SerializedRidershipResult {
  const { graph, proOps, mapSettings, validations, kinematicsMap, timetable, isGeoMode } = params;
  const config = resolveRidershipConfig(proOps);

  const realStations = graph.stations.filter((s) => !isJunctionStation(s));
  const stationIdxById = new Map<string, number>(realStations.map((s, idx) => [s.id, idx]));
  const sectionIdxById = new Map<string, number>(graph.sections.map((s, idx) => [s.id, idx]));
  const lineMap = new Map<string, Line>(graph.lines.map((l) => [l.id, l]));
  const stationMap = new Map<string, Station>(graph.stations.map((s) => [s.id, s]));

  // 预计算每个物理区间长度（km）
  const sectionDistKm = new Float64Array(graph.sections.length);
  for (let i = 0; i < graph.sections.length; i += 1) {
    const d = sectionDistance(graph, proOps, isGeoMode, graph.sections[i]);
    sectionDistKm[i] = Math.max(0.25, d.meters / 1000);
  }
  const mileage = computeNetworkMileageSummary(graph, proOps, isGeoMode);
  const networkLengthKm = Math.max(0.5, mileage.totalLineKm);

  // 空网防御
  if (realStations.length < 2 || graph.sections.length === 0) {
    return {
      config,
      summary: {
        peakHourTrips: 0,
        estimatedDailyTrips: 0,
        networkLengthKm: 0,
        dailyIntensityPerKm: 0,
        avgTripDistanceKm: 0,
        avgTransfers: 0,
        maxLoadFactor: 0,
        overloadedSectionCount: 0,
        peakSectionVolume: 0,
        scheduledLineCount: 0,
        baselineLineCount: 0
      },
      sectionFlows: [],
      sectionFlowMap: {},
      stationFlows: [],
      stationFlowMap: {},
      lineFlows: [],
      recommendations: [],
      odContext: null
    };
  }

  // 1. 推断站点发生/吸引权重
  const stationWeights = inferStationWeights(realStations, graph.lines, proOps, mapSettings, config);

  // 2. 构建服务扩展超图
  const { hyper, sectionCapacity, sectionUsesBaseline, lineUsesBaseline, lineHasExpress } =
    buildTransitHyperGraph({
      realStations,
      stationIdxById,
      graph,
      proOps,
      validations,
      kinematicsMap,
      timetable,
      isGeoMode,
      config,
      sectionDistKm,
      sectionIdxById
    });

  // 3. 确定全局基线需求标尺（按「唯一车站覆盖规模」锚定城市人口池，而非重复叠加并行线里程——
  //    确保修并行分流线时既有干线真实减压，同时新设区域热力画笔会带来合理诱增客流）
  const uniqueStationCount = Math.max(2, realStations.length);
  const tripsPerStationPerDay =
    7800 + 15200 * (1 - Math.exp(-Math.pow(uniqueStationCount / 140, 0.72)));
  const zoneBoostFactor =
    1 + Math.min(0.45, (config.demandZones || []).reduce((acc, z) => acc + z.strength * 0.04, 0));
  const scenarioFactor = config.scenario === 'off_peak' ? 0.56 : 1.0;
  const targetDailyTripsBase =
    uniqueStationCount * tripsPerStationPerDay * zoneBoostFactor * config.demandMultiplier;
  const targetHourlyTrips = targetDailyTripsBase * config.peakHourShare * scenarioFactor;

  // 4. 运行 Dial Logit 多路径分配（先累计未归一化流量，再按全局标尺精确标定，同时保留服务提速带来的合理诱增弹性）
  const origins = selectRepresentativeOrigins(stationWeights, 180);
  const rawSecFwd = new Float64Array(graph.sections.length);
  const rawSecRev = new Float64Array(graph.sections.length);
  const rawSecExp = new Float64Array(graph.sections.length);
  const rawBoard = new Float64Array(realStations.length);
  const rawAlight = new Float64Array(realStations.length);
  const rawTransfer = new Float64Array(realStations.length);
  const rawLineBoard = new Map<string, number>();
  const rawLineExp = new Map<string, number>();

  let rawTotalTrips = 0;
  let rawTotalPassengerKm = 0;
  let rawTotalTransfers = 0;

  const { nodeCount, hubCount, adj } = hyper;
  const { adjOffsets, adjTo, adjCost } = packHyperGraphToCsr(hyper);
  const totalHyperEdges = Math.max(1, adjTo.length);
  const beta = config.logitBeta;
  const dist = new Float64Array(nodeCount);
  const visited = new Uint8Array(nodeCount);
  const order = new Int32Array(nodeCount);
  const heap = new MinHeap();
  const W = new Float64Array(nodeCount);
  const nodeFlow = new Float64Array(nodeCount);
  // 零分配前驱边池：每条有向边每轮最多入池一次，彻底消除 180 轮循环内数百万次小对象分配与 GC 停顿
  const incHead = new Int32Array(nodeCount);
  incHead.fill(-1);
  const incNext = new Int32Array(totalHyperEdges);
  const incFrom = new Int32Array(totalHyperEdges);
  const incWeight = new Float64Array(totalHyperEdges);
  const incEdge: HyperEdge[] = new Array(totalHyperEdges);

  for (let oIdx = 0; oIdx < origins.length; oIdx += 1) {
    const { stIdx: originHub, scaledOriginWeight } = origins[oIdx];
    if (scaledOriginWeight <= 0) continue;

    const visitedCount = runSingleOriginDijkstraReuse(
      adjOffsets,
      adjTo,
      adjCost,
      originHub,
      dist,
      visited,
      order,
      heap
    );

    // 清理本轮工作数组（仅清理已访问节点，O(visitedCount)）
    let incCount = 0;
    for (let k = 0; k < visitedCount; k += 1) {
      const u = order[k];
      W[u] = 0;
      nodeFlow[u] = 0;
      incHead[u] = -1;
    }

    // 前向计算路径权重 W[v]（Dial STOCH）
    W[originHub] = 1.0;
    for (let k = 0; k < visitedCount; k += 1) {
      const u = order[k];
      const wu = W[u];
      if (wu <= 0) continue;
      const du = dist[u];
      const edges = adj[u];
      for (let ei = 0; ei < edges.length; ei += 1) {
        const e = edges[ei];
        const v = e.to;
        const dv = dist[v];
        if (!Number.isFinite(dv) || dv <= du + 1e-6) continue;
        const delta = du + e.costMin - dv;
        const maxDetour = Math.max(5.5, dv * 0.24);
        if (delta > maxDetour) continue;
        const likelihood = Math.exp(-beta * Math.max(0, delta));
        if (likelihood < 1e-4) continue;
        const contrib = wu * likelihood;
        W[v] += contrib;
        const slot = incCount++;
        incFrom[slot] = u;
        incWeight[slot] = contrib;
        incEdge[slot] = e;
        incNext[slot] = incHead[v];
        incHead[v] = slot;
      }
    }

    // 计算当前出发站到全网可达终点的重力 OD 流量
    for (let dHub = 0; dHub < hubCount; dHub += 1) {
      if (dHub === originHub) continue;
      const wd = W[dHub];
      if (wd <= 0) continue;
      const rawCost = dist[dHub];
      if (!Number.isFinite(rawCost)) continue;
      // 扣除最后下车多计的 1 次换乘惩罚
      const genCost = Math.max(1.5, rawCost - config.transferPenaltyMin);
      const destW = stationWeights[dHub].destWeight;
      if (destW <= 0) continue;

      const trip = scaledOriginWeight * destW * gravityDeterrence(genCost);
      if (trip <= 1e-9) continue;
      nodeFlow[dHub] += trip;
      rawBoard[originHub] += trip;
      rawAlight[dHub] += trip;
      rawTotalTrips += trip;
    }

    // 反向按 dist 降序将客流沿高效边回推至出发站
    for (let k = visitedCount - 1; k >= 0; k -= 1) {
      const v = order[k];
      const f = nodeFlow[v];
      if (f <= 1e-10) continue;
      const wv = W[v];
      if (wv <= 0) continue;

      const invWv = f / wv;
      for (let slot = incHead[v]; slot !== -1; slot = incNext[slot]) {
        const shareFlow = invWv * incWeight[slot];
        nodeFlow[incFrom[slot]] += shareFlow;

        const e = incEdge[slot];
        if (e.kind === 'hop' && e.hops) {
          for (let h = 0; h < e.hops.length; h += 1) {
            const hop = e.hops[h];
            if (hop.forward) rawSecFwd[hop.secIdx] += shareFlow;
            else rawSecRev[hop.secIdx] += shareFlow;
            if (e.isExpress) rawSecExp[hop.secIdx] += shareFlow;
            rawTotalPassengerKm += shareFlow * hop.distKm;
          }
        } else if (e.kind === 'board' && e.lineId) {
          rawLineBoard.set(e.lineId, (rawLineBoard.get(e.lineId) || 0) + shareFlow);
          if (e.isExpress) {
            rawLineExp.set(e.lineId, (rawLineExp.get(e.lineId) || 0) + shareFlow);
          }
          if (e.stationIdx !== undefined && e.stationIdx !== originHub) {
            rawTransfer[e.stationIdx] += shareFlow;
            rawTotalTransfers += shareFlow;
          }
        }
      }
    }
  }

  // 若启用了代表站聚合，给被聚合的普通站补按 originWeight 按比例分配进站量（让每个非枢纽站气泡均真实饱满）
  if (origins.length < realStations.length && rawTotalTrips > 0) {
    const sumOrigW = stationWeights.reduce((acc, w) => acc + w.originWeight, 0) || 1;
    for (let i = 0; i < realStations.length; i += 1) {
      const expectedShare = stationWeights[i].originWeight / sumOrigW;
      // 混合 65% 拓扑重力进站 + 35% 精确站点发生权重，消除聚类阶梯感
      rawBoard[i] = rawBoard[i] * 0.45 + rawTotalTrips * expectedShare * 0.55;
    }
  }

  const globalScale = rawTotalTrips > 1e-9 ? targetHourlyTrips / rawTotalTrips : 0;

  // 5. 汇总物理区间客流与满载率
  const sectionFlows: SectionRidershipStat[] = [];
  const sectionFlowMap: Record<string, SectionRidershipStat> = {};
  let maxLoadFactor = 0;
  let overloadedSectionCount = 0;
  let peakSectionVolume = 0;

  for (let i = 0; i < graph.sections.length; i += 1) {
    const sec = graph.sections[i];
    const line = lineMap.get(sec.lineId);
    const sFrom = stationMap.get(sec.startStationId);
    const sTo = stationMap.get(sec.endStationId);
    const fwdVol = Math.round(rawSecFwd[i] * globalScale);
    const revVol = Math.round(rawSecRev[i] * globalScale);
    const cap = Math.max(1, Math.round(sectionCapacity[i]));
    const fwdLF = Math.round((fwdVol / cap) * 1000) / 1000;
    const revLF = Math.round((revVol / cap) * 1000) / 1000;
    const maxLF = Math.max(fwdLF, revLF);
    const totalSecVol = rawSecFwd[i] + rawSecRev[i];
    const expShare =
      lineHasExpress.has(sec.lineId) && totalSecVol > 1e-9
        ? Math.round((rawSecExp[i] / totalSecVol) * 1000) / 1000
        : undefined;

    if (maxLF > maxLoadFactor) maxLoadFactor = maxLF;
    if (maxLF > 1.0) overloadedSectionCount += 1;
    if (Math.max(fwdVol, revVol) > peakSectionVolume) peakSectionVolume = Math.max(fwdVol, revVol);

    const stat: SectionRidershipStat = {
      sectionId: sec.id,
      lineId: sec.lineId,
      lineName: line?.name || sec.lineId,
      lineColor: line?.color || '#2563eb',
      fromStationId: sec.startStationId,
      toStationId: sec.endStationId,
      fromStationName: sFrom?.name || sec.startStationId,
      toStationName: sTo?.name || sec.endStationId,
      distanceKm: Math.round(sectionDistKm[i] * 100) / 100,
      forwardVolume: fwdVol,
      reverseVolume: revVol,
      capacityPphpd: cap,
      usesBaselineCapacity: sectionUsesBaseline[i] === 1,
      forwardLoadFactor: fwdLF,
      reverseLoadFactor: revLF,
      maxLoadFactor: maxLF,
      dominantDirection: fwdVol >= revVol ? 'forward' : 'reverse',
      ...(expShare !== undefined ? { expressShare: expShare } : {})
    };
    sectionFlows.push(stat);
    sectionFlowMap[sec.id] = stat;
  }

  // 6. 汇总车站客流
  const stationFlows: StationRidershipStat[] = [];
  const stationFlowMap: Record<string, StationRidershipStat> = {};
  for (let i = 0; i < realStations.length; i += 1) {
    const w = stationWeights[i];
    const boardings = Math.round(rawBoard[i] * globalScale);
    const alightings = Math.round(rawAlight[i] * globalScale);
    const transfers = Math.round(rawTransfer[i] * globalScale);
    const stat: StationRidershipStat = {
      stationId: w.station.id,
      stationName: w.station.name,
      x: w.station.x,
      y: w.station.y,
      lineIds: w.lineIds,
      isTransfer: w.lineIds.length >= 2,
      inferredRole: w.inferredRole,
      effectiveRole: w.effectiveRole,
      isRoleOverridden: w.isRoleOverridden,
      productionWeight: w.productionWeight,
      attractionWeight: w.attractionWeight,
      originWeight: Math.round(w.originWeight),
      destWeight: Math.round(w.destWeight),
      boardings,
      alightings,
      transfers,
      totalFlow: boardings + alightings + transfers
    };
    stationFlows.push(stat);
    stationFlowMap[w.station.id] = stat;
  }

  // 7. 汇总各线客流指标
  const lineFlows: LineRidershipStat[] = graph.lines.map((line) => {
    const lineSecs = sectionFlows.filter((s) => s.lineId === line.id);
    const lengthKm = Math.max(
      0.5,
      Math.round(lineSecs.reduce((acc, s) => acc + s.distanceKm, 0) * 100) / 100
    );
    const hourlyRidership = Math.round((rawLineBoard.get(line.id) || 0) * globalScale);
    const estimatedDailyRidership = Math.round(
      hourlyRidership / Math.max(0.05, config.peakHourShare * scenarioFactor)
    );
    const dailyIntensityPerKm = Math.round((estimatedDailyRidership / lengthKm / 10000) * 100) / 100;

    let peakVol = 0;
    let peakCap = 1;
    let peakLF = 0;
    let peakLabel = '';
    let lfSum = 0;
    lineSecs.forEach((s) => {
      const domVol = Math.max(s.forwardVolume, s.reverseVolume);
      lfSum += s.maxLoadFactor;
      if (s.maxLoadFactor > peakLF || (s.maxLoadFactor === peakLF && domVol > peakVol)) {
        peakLF = s.maxLoadFactor;
        peakVol = domVol;
        peakCap = s.capacityPphpd;
        peakLabel =
          s.dominantDirection === 'forward'
            ? `${s.fromStationName} → ${s.toStationName}`
            : `${s.toStationName} → ${s.fromStationName}`;
      }
    });

    const rawLb = rawLineBoard.get(line.id) || 0;
    const expShare =
      lineHasExpress.has(line.id) && rawLb > 1e-9
        ? Math.round(((rawLineExp.get(line.id) || 0) / rawLb) * 1000) / 1000
        : undefined;

    return {
      lineId: line.id,
      lineName: line.name,
      color: line.color,
      lengthKm,
      hourlyRidership,
      estimatedDailyRidership,
      dailyIntensityPerKm,
      peakSectionVolume: peakVol,
      peakSectionCapacity: peakCap,
      peakLoadFactor: peakLF,
      peakSectionLabel: peakLabel,
      avgLoadFactor: lineSecs.length > 0 ? Math.round((lfSum / lineSecs.length) * 1000) / 1000 : 0,
      ...(expShare !== undefined ? { expressShare: expShare } : {}),
      usesBaselineFallback: lineUsesBaseline.has(line.id)
    };
  });
  lineFlows.sort((a, b) => b.hourlyRidership - a.hourlyRidership);

  // 8. 生成可执行的调图诊断建议
  const recommendations: RidershipRecommendation[] = [];
  if (lineUsesBaseline.size === graph.lines.length) {
    recommendations.push({
      id: 'rec_baseline_all',
      severity: 'info',
      kind: 'baseline_fallback',
      titleZh: '当前按默认制式基线测算（6B / 240s）',
      titleEn: 'Using baseline default schedule (6B / 240s)',
      detailZh: '尚未配置运行交路；前往「运行体系」一键生成各线普通车或快慢车后，发车间隔、编组与直通运转将实时驱动满载率重算。',
      detailEn: 'No custom service patterns yet. Generate local/express services in Services tab so headway, rolling stock, and through-running dynamically drive load factors.'
    });
  }

  const topOverloaded = [...sectionFlows]
    .filter((s) => s.maxLoadFactor > 1.0)
    .sort((a, b) => b.maxLoadFactor - a.maxLoadFactor)
    .slice(0, 4);
  topOverloaded.forEach((sec) => {
    const pct = Math.round(sec.maxLoadFactor * 100);
    const dirLabel =
      sec.dominantDirection === 'forward'
        ? `${sec.fromStationName} → ${sec.toStationName}`
        : `${sec.toStationName} → ${sec.fromStationName}`;
    const domVol = Math.max(sec.forwardVolume, sec.reverseVolume);
    recommendations.push({
      id: `rec_ov_${sec.sectionId}`,
      severity: sec.maxLoadFactor > 1.15 ? 'critical' : 'warning',
      kind: 'overloaded_section',
      lineId: sec.lineId,
      sectionId: sec.sectionId,
      titleZh: `${sec.lineName}「${dirLabel}」满载率达 ${pct}%`,
      titleEn: `${sec.lineName} "${dirLabel}" at ${pct}% load`,
      detailZh: `高峰断面 ${domVol.toLocaleString()} 人/h 超过运能 ${sec.capacityPphpd.toLocaleString()} 人/h；建议加密高峰发车间隔、开行核心段区间车，或升级更大编组（如 6A / 8A）。`,
      detailEn: `Peak flow ${domVol.toLocaleString()} pphpd exceeds capacity ${sec.capacityPphpd.toLocaleString()} pphpd; consider tighter headways, a core short-turn, or larger trains (6A/8A).`
    });
  });

  const topTransferHubs = [...stationFlows]
    .filter((s) => s.isTransfer && s.transfers >= 3000)
    .sort((a, b) => b.transfers - a.transfers)
    .slice(0, 2);
  topTransferHubs.forEach((st) => {
    recommendations.push({
      id: `rec_hub_${st.stationId}`,
      severity: 'warning',
      kind: 'crowded_transfer',
      stationId: st.stationId,
      titleZh: `枢纽站「${st.stationName}」换乘客流集中（${st.transfers.toLocaleString()} 人/h）`,
      titleEn: `Heavy transfer pressure at "${st.stationName}" (${st.transfers.toLocaleString()} /h)`,
      detailZh: `该站承担了大量跨线换乘压力，可考虑配置跨线直通交路或规划外围联络/分流线缓解通道拥挤。`,
      detailEn: `This interchange absorbs heavy transfer flow; through-running services or a bypass relief corridor can ease platform crowding.`
    });
  });

  const lowLines = lineFlows.filter((l) => l.peakLoadFactor > 0 && l.peakLoadFactor < 0.18).slice(0, 2);
  lowLines.forEach((ln) => {
    recommendations.push({
      id: `rec_low_${ln.lineId}`,
      severity: 'info',
      kind: 'underutilized_line',
      lineId: ln.lineId,
      titleZh: `${ln.lineName} 高峰最高满载率仅 ${Math.round(ln.peakLoadFactor * 100)}%`,
      titleEn: `${ln.lineName} peaks at only ${Math.round(ln.peakLoadFactor * 100)}% load`,
      detailZh: `该线运能充裕，可适当放宽发车间隔（如改为 360s）或采用 4B/4D 紧凑编组降低运营成本。`,
      detailEn: `Capacity has wide headroom; relaxing headway (e.g. 360s) or using 4B/4D trainsets can reduce operating cost.`
    });
  });

  // 9. 复用 CSR 超图供主线程按需单站 <1ms OD 查询（同时支持 Web Worker 零拷贝传输）
  const originWeights = new Float64Array(hubCount);
  const destWeights = new Float64Array(hubCount);
  const stationIds: string[] = new Array(hubCount);
  const stationNames: string[] = new Array(hubCount);
  for (let i = 0; i < hubCount; i += 1) {
    originWeights[i] = stationWeights[i].originWeight;
    destWeights[i] = stationWeights[i].destWeight;
    stationIds[i] = realStations[i].id;
    stationNames[i] = realStations[i].name;
  }

  const peakHourTrips = Math.round(targetHourlyTrips);
  const estimatedDailyTrips = Math.round(targetDailyTripsBase);
  const avgTripDistanceKm =
    rawTotalTrips > 1e-9 ? Math.round((rawTotalPassengerKm / rawTotalTrips) * 10) / 10 : 0;
  const avgTransfers =
    rawTotalTrips > 1e-9 ? Math.round((rawTotalTransfers / rawTotalTrips) * 100) / 100 : 0;

  return {
    config,
    summary: {
      peakHourTrips,
      estimatedDailyTrips,
      networkLengthKm: Math.round(networkLengthKm * 10) / 10,
      dailyIntensityPerKm: Math.round((estimatedDailyTrips / networkLengthKm / 10000) * 100) / 100,
      avgTripDistanceKm,
      avgTransfers,
      maxLoadFactor,
      overloadedSectionCount,
      peakSectionVolume,
      scheduledLineCount: graph.lines.length - lineUsesBaseline.size,
      baselineLineCount: lineUsesBaseline.size
    },
    sectionFlows,
    sectionFlowMap,
    stationFlows,
    stationFlowMap,
    lineFlows,
    recommendations,
    odContext: {
      nodeCount: hyper.nodeCount,
      hubCount,
      adjOffsets,
      adjTo,
      adjCost,
      stationIds,
      stationNames,
      originWeights,
      destWeights,
      transferPenaltyMin: config.transferPenaltyMin
    }
  };
}

/**
 * 客流预测总求解器（四阶段法 + Dial Logit 多路径分配 + 运能满载率闭环）
 */
export function solveNetworkRidership(params: SolveRidershipParams): NetworkRidershipResult {
  return hydrateRidershipResult(solveNetworkRidershipSerializable(params));
}

/** 导出客流预测诊断 CSV（UTF-8 BOM，Excel 直接打开不乱码） */
export function buildRidershipCsv(result: NetworkRidershipResult, language: ProLanguage = 'zh-CN'): string {
  const isEn = language === 'en-US';
  const esc = (v: string | number) => {
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const rows: string[] = [];
  rows.push(
    isEn
      ? '=== Network Ridership Summary ==='
      : '=== 全网客流预测总览 ==='
  );
  rows.push(
    [
      isEn ? 'Scenario' : '预测时段',
      isEn ? 'Peak Hour Trips' : '高峰小时客流(人次)',
      isEn ? 'Est. Daily Trips' : '估算日均客流(人次)',
      isEn ? 'Network Length (km)' : '线网里程(km)',
      isEn ? 'Daily Intensity (10k/km)' : '客运强度(万人次/km·日)',
      isEn ? 'Max Load Factor (%)' : '最高断面满载率(%)',
      isEn ? 'Avg Trip Dist (km)' : '平均运距(km)',
      isEn ? 'Avg Transfers' : '平均换乘次数'
    ].join(',')
  );
  rows.push(
    [
      result.config.scenario,
      result.summary.peakHourTrips,
      result.summary.estimatedDailyTrips,
      result.summary.networkLengthKm,
      result.summary.dailyIntensityPerKm,
      Math.round(result.summary.maxLoadFactor * 100),
      result.summary.avgTripDistanceKm,
      result.summary.avgTransfers
    ]
      .map(esc)
      .join(',')
  );

  rows.push('');
  rows.push(isEn ? '=== Line Ridership Breakdown ===' : '=== 分线客流与满载率汇总 ===');
  rows.push(
    [
      isEn ? 'Line' : '线路',
      isEn ? 'Length (km)' : '里程(km)',
      isEn ? 'Hourly Ridership' : '小时客流(人次)',
      isEn ? 'Est. Daily Ridership' : '估算日均客流(人次)',
      isEn ? 'Intensity (10k/km)' : '客运强度(万人次/km)',
      isEn ? 'Peak Section Vol (pphpd)' : '最高断面客流(人/h)',
      isEn ? 'Capacity (pphpd)' : '额定运能(人/h)',
      isEn ? 'Peak Load (%)' : '最高满载率(%)',
      isEn ? 'Peak Section' : '最高负荷区间'
    ].join(',')
  );
  result.lineFlows.forEach((l) => {
    rows.push(
      [
        l.lineName,
        l.lengthKm,
        l.hourlyRidership,
        l.estimatedDailyRidership,
        l.dailyIntensityPerKm,
        l.peakSectionVolume,
        l.peakSectionCapacity,
        Math.round(l.peakLoadFactor * 100),
        l.peakSectionLabel
      ]
        .map(esc)
        .join(',')
    );
  });

  rows.push('');
  rows.push(isEn ? '=== Section Directional Flows ===' : '=== 物理区间上下行断面客流 ===');
  rows.push(
    [
      isEn ? 'Line' : '线路',
      isEn ? 'From Station' : '起点站',
      isEn ? 'To Station' : '终点站',
      isEn ? 'Dist (km)' : '间距(km)',
      isEn ? 'Forward Vol (pphpd)' : '正向断面(人/h)',
      isEn ? 'Reverse Vol (pphpd)' : '反向断面(人/h)',
      isEn ? 'Capacity (pphpd)' : '单向运能(人/h)',
      isEn ? 'Max Load (%)' : '最高满载率(%)'
    ].join(',')
  );
  [...result.sectionFlows]
    .sort((a, b) => b.maxLoadFactor - a.maxLoadFactor)
    .forEach((s) => {
      rows.push(
        [
          s.lineName,
          s.fromStationName,
          s.toStationName,
          s.distanceKm,
          s.forwardVolume,
          s.reverseVolume,
          s.capacityPphpd,
          Math.round(s.maxLoadFactor * 100)
        ]
          .map(esc)
          .join(',')
      );
    });

  rows.push('');
  rows.push(isEn ? '=== Station Ridership & Transfers ===' : '=== 车站进出站与换乘客流 ===');
  rows.push(
    [
      isEn ? 'Station' : '车站',
      isEn ? 'Role' : '用地角色',
      isEn ? 'Boardings (/h)' : '小时进站(人/h)',
      isEn ? 'Alightings (/h)' : '小时出站(人/h)',
      isEn ? 'Transfers (/h)' : '小时换乘(人/h)',
      isEn ? 'Total Flow (/h)' : '总集散量(人/h)'
    ].join(',')
  );
  [...result.stationFlows]
    .sort((a, b) => b.totalFlow - a.totalFlow)
    .forEach((st) => {
      rows.push(
        [st.stationName, st.effectiveRole, st.boardings, st.alightings, st.transfers, st.totalFlow]
          .map(esc)
          .join(',')
      );
    });

  return '\uFEFF' + rows.join('\r\n');
}

// ==================== Phase 2：线网方案 A/B 对比引擎 ====================

export interface RidershipBaselineSectionEntry {
  sectionId: string;
  pairKey: string;
  lineId: string;
  forwardVolume: number;
  reverseVolume: number;
  maxLoadFactor: number;
  capacityPphpd: number;
}

export interface RidershipBaselineLineEntry {
  lineId: string;
  lineName: string;
  hourlyRidership: number;
  estimatedDailyRidership: number;
  peakLoadFactor: number;
}

export interface RidershipBaselineSnapshot {
  label: string;
  createdAt: number;
  scenario: ProRidershipConfig['scenario'];
  summary: NetworkRidershipSummary;
  sectionCount: number;
  lineCount: number;
  stationCount: number;
  sectionsById: Record<string, RidershipBaselineSectionEntry>;
  sectionsByPair: Record<string, RidershipBaselineSectionEntry>;
  linesById: Record<string, RidershipBaselineLineEntry>;
}

export interface SectionRidershipDiff {
  sectionId: string;
  lineId: string;
  lineName: string;
  lineColor: string;
  fromStationId: string;
  toStationId: string;
  fromStationName: string;
  toStationName: string;
  baselineLoadFactor: number;
  currentLoadFactor: number;
  deltaLoadFactor: number;
  baselinePeakVolume: number;
  currentPeakVolume: number;
  deltaVolume: number;
  isNewSection: boolean;
}

export interface LineRidershipDiff {
  lineId: string;
  lineName: string;
  color: string;
  baselineDailyRidership: number;
  currentDailyRidership: number;
  deltaDailyRidership: number;
  deltaDailyPct: number;
  baselinePeakLoadFactor: number;
  currentPeakLoadFactor: number;
  deltaPeakLoadFactor: number;
  isNewLine: boolean;
}

export interface RidershipDiffResult {
  baseline: RidershipBaselineSnapshot;
  deltaDailyTrips: number;
  deltaDailyPct: number;
  deltaPeakHourTrips: number;
  deltaMaxLoadFactor: number;
  deltaOverloadedSections: number;
  deltaAvgTransfers: number;
  deltaAvgTripDistanceKm: number;
  sectionDiffs: SectionRidershipDiff[];
  sectionDiffMap: Record<string, SectionRidershipDiff>;
  lineDiffs: LineRidershipDiff[];
  topRelievedSections: SectionRidershipDiff[];
  topIncreasedSections: SectionRidershipDiff[];
  newSectionCount: number;
}

const makeSectionPairKey = (lineId: string, a: string, b: string) =>
  a < b ? `${lineId}::${a}::${b}` : `${lineId}::${b}::${a}`;

export function createRidershipBaselineSnapshot(
  result: NetworkRidershipResult,
  label: string
): RidershipBaselineSnapshot {
  const sectionsById: Record<string, RidershipBaselineSectionEntry> = {};
  const sectionsByPair: Record<string, RidershipBaselineSectionEntry> = {};
  result.sectionFlows.forEach((sec) => {
    const pk = makeSectionPairKey(sec.lineId, sec.fromStationId, sec.toStationId);
    const entry: RidershipBaselineSectionEntry = {
      sectionId: sec.sectionId,
      pairKey: pk,
      lineId: sec.lineId,
      forwardVolume: sec.forwardVolume,
      reverseVolume: sec.reverseVolume,
      maxLoadFactor: sec.maxLoadFactor,
      capacityPphpd: sec.capacityPphpd
    };
    sectionsById[sec.sectionId] = entry;
    sectionsByPair[pk] = entry;
  });

  const linesById: Record<string, RidershipBaselineLineEntry> = {};
  result.lineFlows.forEach((l) => {
    linesById[l.lineId] = {
      lineId: l.lineId,
      lineName: l.lineName,
      hourlyRidership: l.hourlyRidership,
      estimatedDailyRidership: l.estimatedDailyRidership,
      peakLoadFactor: l.peakLoadFactor
    };
  });

  return {
    label,
    createdAt: Date.now(),
    scenario: result.config.scenario,
    summary: { ...result.summary },
    sectionCount: result.sectionFlows.length,
    lineCount: result.lineFlows.length,
    stationCount: result.stationFlows.length,
    sectionsById,
    sectionsByPair,
    linesById
  };
}

export function computeRidershipDiff(
  baseline: RidershipBaselineSnapshot,
  current: NetworkRidershipResult
): RidershipDiffResult {
  const sectionDiffs: SectionRidershipDiff[] = [];
  const sectionDiffMap: Record<string, SectionRidershipDiff> = {};
  let newSectionCount = 0;

  current.sectionFlows.forEach((sec) => {
    const pk = makeSectionPairKey(sec.lineId, sec.fromStationId, sec.toStationId);
    const prev = baseline.sectionsById[sec.sectionId] || baseline.sectionsByPair[pk];
    const isNewSection = !prev;
    if (isNewSection) newSectionCount += 1;

    const baseLF = prev ? prev.maxLoadFactor : 0;
    const basePeakVol = prev ? Math.max(prev.forwardVolume, prev.reverseVolume) : 0;
    const curPeakVol = Math.max(sec.forwardVolume, sec.reverseVolume);
    const diff: SectionRidershipDiff = {
      sectionId: sec.sectionId,
      lineId: sec.lineId,
      lineName: sec.lineName,
      lineColor: sec.lineColor,
      fromStationId: sec.fromStationId,
      toStationId: sec.toStationId,
      fromStationName: sec.fromStationName,
      toStationName: sec.toStationName,
      baselineLoadFactor: baseLF,
      currentLoadFactor: sec.maxLoadFactor,
      deltaLoadFactor: Math.round((sec.maxLoadFactor - baseLF) * 1000) / 1000,
      baselinePeakVolume: basePeakVol,
      currentPeakVolume: curPeakVol,
      deltaVolume: curPeakVol - basePeakVol,
      isNewSection
    };
    sectionDiffs.push(diff);
    sectionDiffMap[sec.sectionId] = diff;
  });

  const lineDiffs: LineRidershipDiff[] = current.lineFlows.map((ln) => {
    const prev = baseline.linesById[ln.lineId];
    const isNewLine = !prev;
    const baseDaily = prev ? prev.estimatedDailyRidership : 0;
    const deltaDaily = ln.estimatedDailyRidership - baseDaily;
    const deltaDailyPct = baseDaily > 0 ? Math.round((deltaDaily / baseDaily) * 1000) / 1000 : isNewLine ? 1 : 0;
    const basePeak = prev ? prev.peakLoadFactor : 0;
    return {
      lineId: ln.lineId,
      lineName: ln.lineName,
      color: ln.color,
      baselineDailyRidership: baseDaily,
      currentDailyRidership: ln.estimatedDailyRidership,
      deltaDailyRidership: deltaDaily,
      deltaDailyPct,
      baselinePeakLoadFactor: basePeak,
      currentPeakLoadFactor: ln.peakLoadFactor,
      deltaPeakLoadFactor: Math.round((ln.peakLoadFactor - basePeak) * 1000) / 1000,
      isNewLine
    };
  });
  lineDiffs.sort((a, b) => Math.abs(b.deltaPeakLoadFactor) - Math.abs(a.deltaPeakLoadFactor));

  const topRelievedSections = sectionDiffs
    .filter((d) => !d.isNewSection && d.deltaLoadFactor < -0.01)
    .sort((a, b) => a.deltaLoadFactor - b.deltaLoadFactor)
    .slice(0, 12);
  const topIncreasedSections = sectionDiffs
    .filter((d) => d.isNewSection || d.deltaLoadFactor > 0.01)
    .sort((a, b) => b.deltaLoadFactor - a.deltaLoadFactor)
    .slice(0, 12);

  const deltaDailyTrips = current.summary.estimatedDailyTrips - baseline.summary.estimatedDailyTrips;
  const deltaDailyPct =
    baseline.summary.estimatedDailyTrips > 0
      ? Math.round((deltaDailyTrips / baseline.summary.estimatedDailyTrips) * 1000) / 1000
      : 0;

  return {
    baseline,
    deltaDailyTrips,
    deltaDailyPct,
    deltaPeakHourTrips: current.summary.peakHourTrips - baseline.summary.peakHourTrips,
    deltaMaxLoadFactor:
      Math.round((current.summary.maxLoadFactor - baseline.summary.maxLoadFactor) * 1000) / 1000,
    deltaOverloadedSections:
      current.summary.overloadedSectionCount - baseline.summary.overloadedSectionCount,
    deltaAvgTransfers:
      Math.round((current.summary.avgTransfers - baseline.summary.avgTransfers) * 100) / 100,
    deltaAvgTripDistanceKm:
      Math.round((current.summary.avgTripDistanceKm - baseline.summary.avgTripDistanceKm) * 10) / 10,
    sectionDiffs,
    sectionDiffMap,
    lineDiffs,
    topRelievedSections,
    topIncreasedSections,
    newSectionCount
  };
}

// 跨「专业运营 <-> 返回绘制」会话级基准方案 A 缓存，支持画完新线再回来直接看减压效果
const baselineMemoryStore = new Map<string, RidershipBaselineSnapshot>();
const BASELINE_STORAGE_PREFIX = 'tc_pro_ridership_baseline_v1::';

export function saveRidershipBaseline(key: string, snap: RidershipBaselineSnapshot): void {
  baselineMemoryStore.set(key, snap);
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(BASELINE_STORAGE_PREFIX + key, JSON.stringify(snap));
    }
  } catch {
    // 忽略 sessionStorage 满额或受限环境
  }
}

export function loadRidershipBaseline(key: string): RidershipBaselineSnapshot | null {
  const mem = baselineMemoryStore.get(key);
  if (mem) return mem;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const raw = window.sessionStorage.getItem(BASELINE_STORAGE_PREFIX + key);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as RidershipBaselineSnapshot;
      if (parsed && typeof parsed === 'object' && parsed.summary && parsed.sectionsById) {
        baselineMemoryStore.set(key, parsed);
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

export function clearRidershipBaseline(key: string): void {
  baselineMemoryStore.delete(key);
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(BASELINE_STORAGE_PREFIX + key);
    }
  } catch {
    // ignore
  }
}
