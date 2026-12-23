// 城市轨道交通起点→终点乘车路径规划引擎（纯前端图搜索，零外部依赖，兼容普通绘图与专业运营快慢车/直通交路）。
// 架构原则：只读引用核心三元组（Line / Station / Section）与可选 ProOpsDocument，绝不修改核心数据。

import { isJunctionStation, Line, LineStrokeStyle, MapSettings, Section, Station } from '../types';
import { resolveSectionTrackStyle } from './lineTrackStyle';
import { getSectionDistanceTable, measureSectionDistance, MeasuredSectionDistance } from '../pro-ops/distance';
import {
  DEFAULT_PRO_SCALE_CONFIG,
  ProOpsDocument,
  ProRouteStep,
  ProServicePattern
} from '../pro-ops/types';

export type RoutePlanTag = 'best' | 'fastest' | 'fewest_transfers' | 'shortest';

export interface RouteLeg {
  /** 主展示线路 ID */
  lineId: string;
  lineName: string;
  lineColor: string;
  /** 若为跨线直通交路，包含本段依次经过的全部物理线路 ID */
  lineIds: string[];
  fromStationId: string;
  toStationId: string;
  /** 本段顺序停靠的真实车站 ID（含上下车站，不含虚拟分岔点与快车越过不停站点） */
  stopStationIds: string[];
  /** 本段经过的全部物理区间 ID（供画布按精确圆弧与并行偏移高亮） */
  sectionIds: string[];
  /** 本段经过的全部节点 ID（含越站与分岔点，用于画布视野框选） */
  allNodeIds: string[];
  stopCount: number;
  distanceMeters: number;
  durationSec: number;
  /** 开往方向提示（如末站名或环线） */
  directionLabel?: string;
  /** 若使用了专业运营交路（大站快车 / 跨线直通），记录交路名与特征 */
  servicePatternId?: string;
  servicePatternName?: string;
  servicePatternCode?: string;
  isExpress?: boolean;
  isThroughService?: boolean;
  skippedStopCount?: number;
  /** 本段是否途经在建中区间 */
  hasUnderConstruction?: boolean;
  /** 本段是否途经规划中区间或规划虚线线路 */
  hasPlanned?: boolean;
}

export interface RouteOutOfStationTransfer {
  /** -1 表示起点站先步行至首段上车站；>= 0 表示第 afterLegIndex 段下车后出站步行换乘 */
  afterLegIndex: number;
  fromStationId: string;
  toStationId: string;
  linkId: string;
  label?: string;
  walkSec: number;
}

export interface RouteOption {
  id: string;
  tag: RoutePlanTag;
  legs: RouteLeg[];
  /** 路径中涉及的站外换乘步行段 */
  outOfStationTransfers?: RouteOutOfStationTransfer[];
  totalDurationSec: number;
  totalDistanceMeters: number;
  totalStops: number;
  transferCount: number;
  transferStationIds: string[];
  /** 便于画布 O(1) 判断哪些区间/站点/站外换乘虚线高亮 */
  sectionIdSet: Set<string>;
  stationIdSet: Set<string>;
  transferLinkIdSet?: Set<string>;
  usesExpress: boolean;
  usesThroughService: boolean;
  /** 路线是否途经在建中区间 */
  hasUnderConstruction?: boolean;
  /** 路线是否途经规划中区间/线路 */
  hasPlanned?: boolean;
  /** 里程是否仅基于纯画布像素比例尺估算 */
  distanceIsApproximate: boolean;
}

export interface RoutePlanResult {
  status: 'ok' | 'same_station' | 'unreachable' | 'invalid';
  fromStationId: string;
  toStationId: string;
  options: RouteOption[];
  /** 当排除在建/规划区间导致无法连通，但开启含在建/规划后可连通时为 true */
  blockedByPlannedOnly?: boolean;
}

export interface RoutePlanInput {
  lines: Line[];
  stations: Station[];
  sections: Section[];
  mapSettings?: MapSettings;
  proOps?: ProOpsDocument | null;
  fromStationId: string;
  toStationId: string;
  /** 是否允许途经「在建中 / 规划中」区间或规划虚线线路（默认 true 保持向后兼容） */
  includePlanned?: boolean;
}

export type RouteSectionBuildStatus = 'operating' | 'under-construction' | 'planned';

export function resolveRouteSectionBuildStatus(
  line: Line | undefined,
  sec: Section
): RouteSectionBuildStatus {
  const effective = resolveSectionTrackStyle(line?.lineStyle, sec.status);
  if (effective === 'under-construction') return 'under-construction';
  if (effective === 'planned-dashed') return 'planned';
  return 'operating';
}

export function inspectNetworkTrackBuildStates(
  lines: readonly Line[],
  sections: readonly Section[]
): { hasOperating: boolean; hasUnderConstruction: boolean; hasPlanned: boolean } {
  const lineById = new Map<string, Line>();
  for (let i = 0; i < lines.length; i += 1) lineById.set(lines[i].id, lines[i]);
  let hasOperating = false;
  let hasUnderConstruction = false;
  let hasPlanned = false;
  for (let i = 0; i < sections.length; i += 1) {
    const sec = sections[i];
    const line = lineById.get(sec.lineId);
    if (!line) continue;
    const status = resolveRouteSectionBuildStatus(line, sec);
    if (status === 'under-construction') hasUnderConstruction = true;
    else if (status === 'planned') hasPlanned = true;
    else hasOperating = true;
  }
  return { hasOperating, hasUnderConstruction, hasPlanned };
}

interface LinePerfProfile {
  /** 平均商业运营速度（m/s，已考虑加减速） */
  commercialMps: number;
  /** 默认站停时间（秒） */
  dwellSec: number;
  /** 换乘步行+平均候车惩罚（秒） */
  transferSec: number;
}

function getLinePerfProfile(line: Line, proOps?: ProOpsDocument | null): LinePerfProfile {
  const style: LineStrokeStyle = line.lineStyle || 'solid';
  const spec = proOps?.lineSpecs?.[line.id];

  let baseKmh = 38;
  let dwellSec = 30;
  let transferSec = 240;

  switch (style) {
    case 'hsr-double':
      baseKmh = 210;
      dwellSec = 90;
      transferSec = 480;
      break;
    case 'rail-checkered':
      baseKmh = 105;
      dwellSec = 60;
      transferSec = 360;
      break;
    case 'suburban-casing':
      baseKmh = 72;
      dwellSec = 35;
      transferSec = 270;
      break;
    case 'tram-fine':
      baseKmh = 24;
      dwellSec = 25;
      transferSec = 210;
      break;
    case 'solid':
    case 'planned-dashed':
    default:
      baseKmh = 38;
      dwellSec = 30;
      transferSec = 240;
      break;
  }

  if (spec && Number.isFinite(spec.maxSpeedKmh) && spec.maxSpeedKmh > 0) {
    // 站间平均商业速度约为最高运营时速的 68%
    baseKmh = Math.max(18, spec.maxSpeedKmh * 0.68);
  }

  return {
    commercialMps: (baseKmh * 1000) / 3600,
    dwellSec,
    transferSec
  };
}

interface GraphEdge {
  toState: string;
  kind: 'ride' | 'board' | 'alight' | 'transfer';
  /** 真实物理耗费时间（秒） */
  realSec: number;
  /** 物理距离（米） */
  meters: number;
  /** 是否发生一次换乘（board/alight 不计换乘，由 hub 中转控制） */
  isTransfer: boolean;
  /** ride 边载荷 */
  lineId?: string;
  lineIds?: string[];
  sectionIds?: string[];
  allNodeIds?: string[];
  fromStationId?: string;
  toStationId?: string;
  isJunctionArrival?: boolean;
  servicePatternId?: string;
  servicePatternName?: string;
  servicePatternCode?: string;
  isExpress?: boolean;
  isThroughService?: boolean;
  skippedStopCount?: number;
  hasUnderConstruction?: boolean;
  hasPlanned?: boolean;
  /** 站外换乘虚线边载荷 */
  transferLinkId?: string;
  transferLabel?: string;
}

class MinHeap<T> {
  private items: Array<{ key: number; val: T }> = [];

  get size() {
    return this.items.length;
  }

  push(key: number, val: T) {
    const arr = this.items;
    arr.push({ key, val });
    let i = arr.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (arr[parent].key <= arr[i].key) break;
      const tmp = arr[parent];
      arr[parent] = arr[i];
      arr[i] = tmp;
      i = parent;
    }
  }

  pop(): { key: number; val: T } | undefined {
    const arr = this.items;
    if (!arr.length) return undefined;
    const top = arr[0];
    const last = arr.pop()!;
    if (arr.length > 0) {
      arr[0] = last;
      let i = 0;
      const n = arr.length;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (l < n && arr[l].key < arr[smallest].key) smallest = l;
        if (r < n && arr[r].key < arr[smallest].key) smallest = r;
        if (smallest === i) break;
        const tmp = arr[i];
        arr[i] = arr[smallest];
        arr[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  }
}

type SearchStrategy = 'fastest' | 'fewest_transfers' | 'shortest';

interface StrategyWeights {
  transferPenaltySec: number;
  distanceWeight: number;
  timeWeight: number;
  stopPenaltySec: number;
}

const STRATEGY_WEIGHTS: Record<SearchStrategy, StrategyWeights> = {
  fastest: {
    transferPenaltySec: 270, // 4.5 分钟真实换乘步行 + 候车惩罚
    distanceWeight: 0.0005, // 极微距平局破除
    timeWeight: 1,
    stopPenaltySec: 0
  },
  fewest_transfers: {
    transferPenaltySec: 7200, // 强优先压低换乘次数，同换乘次数下取最快
    distanceWeight: 0.0005,
    timeWeight: 1,
    stopPenaltySec: 0
  },
  shortest: {
    transferPenaltySec: 240,
    distanceWeight: 0.16, // 约 1km ≈ 160 权，优先空间路径更短的线路
    timeWeight: 0.35,
    stopPenaltySec: 12
  }
};

function reverseProSteps(steps: ProRouteStep[]): ProRouteStep[] {
  const n = steps.length;
  return [...steps].reverse().map((step, idx) => {
    const origIdx = n - 1 - idx;
    const stopAtEnd = idx === n - 1 ? true : steps[origIdx - 1].stopAtEnd;
    if (step.kind === 'section') {
      return {
        ...step,
        fromStationId: step.toStationId,
        toStationId: step.fromStationId,
        stopAtEnd
      };
    }
    return {
      ...step,
      fromLineId: step.toLineId,
      toLineId: step.fromLineId,
      fromStationId: step.toStationId,
      toStationId: step.fromStationId,
      stopAtEnd
    };
  });
}

function resolveDirectionLabel(
  line: Line,
  fromId: string,
  toId: string,
  sectionsByLine: Map<string, Section[]>,
  stationById: Map<string, Station>
): string | undefined {
  const lineSections = sectionsByLine.get(line.id) || [];
  if (lineSections.length === 0) return undefined;

  const adj = new Map<string, Set<string>>();
  for (const s of lineSections) {
    if (!adj.has(s.startStationId)) adj.set(s.startStationId, new Set());
    if (!adj.has(s.endStationId)) adj.set(s.endStationId, new Set());
    adj.get(s.startStationId)!.add(s.endStationId);
    adj.get(s.endStationId)!.add(s.startStationId);
  }

  // 沿 from -> to 方向向前走，找到最近的端头车站；若闭环无端头则标注环线方向
  let prev = fromId;
  let curr = toId;
  const visited = new Set<string>([fromId]);
  let lastRealName = !isJunctionStation(stationById.get(toId)) ? stationById.get(toId)?.name : undefined;

  for (let guard = 0; guard < 240; guard += 1) {
    if (visited.has(curr)) {
      return lastRealName ? `${lastRealName}方向` : undefined;
    }
    visited.add(curr);
    const st = stationById.get(curr);
    if (st && !isJunctionStation(st)) {
      lastRealName = st.name;
    }
    const neighbors = Array.from(adj.get(curr) || []).filter((id) => id !== prev);
    if (neighbors.length === 0) {
      return lastRealName;
    }
    if (neighbors.length > 1) {
      // 遇到分岔支线：尝试继续沿 line.stationIds 顺序推进，否则止于当前末端提示
      const idxCurr = line.stationIds.indexOf(curr);
      const nextByOrder = neighbors.find((nId) => {
        const idxN = line.stationIds.indexOf(nId);
        return idxCurr >= 0 && idxN >= 0 && Math.abs(idxN - idxCurr) === 1;
      });
      if (!nextByOrder) return lastRealName;
      prev = curr;
      curr = nextByOrder;
      continue;
    }
    prev = curr;
    curr = neighbors[0];
  }
  return lastRealName;
}

export function planTransitRoutes(input: RoutePlanInput): RoutePlanResult {
  const { lines, stations, sections, mapSettings, proOps, fromStationId, toStationId } = input;
  const includePlanned = input.includePlanned !== false;
  const stationById = new Map<string, Station>();
  stations.forEach((s) => stationById.set(s.id, s));

  const fromStation = stationById.get(fromStationId);
  const toStation = stationById.get(toStationId);
  if (!fromStation || !toStation || isJunctionStation(fromStation) || isJunctionStation(toStation)) {
    return { status: 'invalid', fromStationId, toStationId, options: [] };
  }
  if (fromStationId === toStationId) {
    return { status: 'same_station', fromStationId, toStationId, options: [] };
  }

  const lineById = new Map<string, Line>();
  lines.forEach((l) => lineById.set(l.id, l));

  const sectionsByLine = new Map<string, Section[]>();
  const sectionById = new Map<string, Section>();
  sections.forEach((sec) => {
    if (!lineById.has(sec.lineId)) return;
    if (!stationById.has(sec.startStationId) || !stationById.has(sec.endStationId)) return;
    sectionById.set(sec.id, sec);
    const arr = sectionsByLine.get(sec.lineId);
    if (arr) arr.push(sec);
    else sectionsByLine.set(sec.lineId, [sec]);
  });

  // 1. 计算每个物理区间的里程表（优先复用地距/标定全长；无经纬度时按像素比例尺估算）
  const isGeoMode = mapSettings?.baseMap?.mode === 'amap';
  const distanceTable: Map<string, MeasuredSectionDistance> = proOps
    ? getSectionDistanceTable({ lines, stations, sections }, proOps, isGeoMode)
    : (() => {
        const map = new Map<string, MeasuredSectionDistance>();
        sections.forEach((sec) => {
          map.set(
            sec.id,
            measureSectionDistance(sec, stationById, DEFAULT_PRO_SCALE_CONFIG, {}, isGeoMode)
          );
        });
        return map;
      })();

  const linePerf = new Map<string, LinePerfProfile>();
  lines.forEach((l) => linePerf.set(l.id, getLinePerfProfile(l, proOps)));

  // 2. 构建多状态有向图：
  //    - 车站中转枢纽节点：`hub::<stationId>`（上下车/换乘汇合点）
  //    - 普通线路在乘节点：`line::<lineId>::<stationId>`
  //    - 专业运营快车/直通在乘节点：`pat::<patternId>::<dir>::<stationId>`
  const adj = new Map<string, GraphEdge[]>();
  const addEdge = (fromState: string, edge: GraphEdge) => {
    const list = adj.get(fromState);
    if (list) list.push(edge);
    else adj.set(fromState, [edge]);
  };

  const stationLineStates = new Map<string, Set<string>>();
  const registerLineState = (stationId: string, lineId: string) => {
    const st = stationById.get(stationId);
    if (!st || isJunctionStation(st)) return;
    let set = stationLineStates.get(stationId);
    if (!set) {
      set = new Set();
      stationLineStates.set(stationId, set);
    }
    const state = `line::${lineId}::${stationId}`;
    if (!set.has(state)) {
      set.add(state);
      const hub = `hub::${stationId}`;
      const perf = linePerf.get(lineId);
      // 进站上车 / 出站下车：在 hub 处区分第一次上车与中途换乘
      addEdge(hub, {
        toState: state,
        kind: 'board',
        realSec: 0,
        meters: 0,
        isTransfer: false,
        lineId
      });
      addEdge(state, {
        toState: hub,
        kind: 'alight',
        realSec: 0,
        meters: 0,
        isTransfer: true, // 从某条线回到 hub 再上另一条线记一次换乘；抵达终点时由终点 hub 豁免
        lineId,
        fromStationId: stationId,
        toStationId: stationId
      });
      // 若线路本身换乘步行惩罚高于基准，保存在 board 边微调
      void perf;
    }
  };

  // 2a. 添加所有物理线路区间边（双向）
  sections.forEach((sec) => {
    const line = lineById.get(sec.lineId);
    const startSt = stationById.get(sec.startStationId);
    const endSt = stationById.get(sec.endStationId);
    if (!line || !startSt || !endSt) return;

    const buildStatus = resolveRouteSectionBuildStatus(line, sec);
    if (!includePlanned && buildStatus !== 'operating') return;
    const isUnderConst = buildStatus === 'under-construction';
    const isPlanned = buildStatus === 'planned';

    const measured = distanceTable.get(sec.id) || { meters: 1100, source: 'canvas_scale' as const };
    const perf = linePerf.get(line.id)!;
    // 对纯示意估算区间限制合理范围，避免极端拉伸造成异常耗时
    const effectiveMeters =
      measured.source === 'canvas_scale'
        ? Math.max(450, Math.min(measured.meters, 25_000))
        : Math.max(120, measured.meters);
    const runSec = Math.max(35, effectiveMeters / perf.commercialMps);

    const aState = `line::${line.id}::${sec.startStationId}`;
    const bState = `line::${line.id}::${sec.endStationId}`;
    registerLineState(sec.startStationId, line.id);
    registerLineState(sec.endStationId, line.id);

    const endIsJunction = isJunctionStation(endSt);
    const startIsJunction = isJunctionStation(startSt);

    addEdge(aState, {
      toState: bState,
      kind: 'ride',
      realSec: runSec + (endIsJunction ? 0 : perf.dwellSec),
      meters: measured.meters,
      isTransfer: false,
      lineId: line.id,
      lineIds: [line.id],
      sectionIds: [sec.id],
      allNodeIds: [sec.startStationId, sec.endStationId],
      fromStationId: sec.startStationId,
      toStationId: sec.endStationId,
      isJunctionArrival: endIsJunction,
      ...(isUnderConst ? { hasUnderConstruction: true } : {}),
      ...(isPlanned ? { hasPlanned: true } : {})
    });

    addEdge(bState, {
      toState: aState,
      kind: 'ride',
      realSec: runSec + (startIsJunction ? 0 : perf.dwellSec),
      meters: measured.meters,
      isTransfer: false,
      lineId: line.id,
      lineIds: [line.id],
      sectionIds: [sec.id],
      allNodeIds: [sec.endStationId, sec.startStationId],
      fromStationId: sec.endStationId,
      toStationId: sec.startStationId,
      isJunctionArrival: startIsJunction,
      ...(isUnderConst ? { hasUnderConstruction: true } : {}),
      ...(isPlanned ? { hasPlanned: true } : {})
    });
  });

  // 2b. 融合专业运营快慢车 / 跨线直通交路（仅在存在快车越站或跨线直通优势时加入候选图）
  const addPatternDirectionEdges = (pattern: ProServicePattern, steps: ProRouteStep[], dir: 'fwd' | 'rev') => {
    if (!steps.length) return;
    const distinctLines = new Set<string>();
    let skipsRealStop = false;
    steps.forEach((step, idx) => {
      if (step.kind === 'section') {
        distinctLines.add(step.lineId);
        const endSt = stationById.get(step.toStationId);
        if (idx < steps.length - 1 && !step.stopAtEnd && endSt && !isJunctionStation(endSt)) {
          skipsRealStop = true;
        }
      } else {
        distinctLines.add(step.fromLineId);
        distinctLines.add(step.toLineId);
      }
    });
    const isThrough = distinctLines.size > 1 || pattern.category === 'through';
    const isFast =
      skipsRealStop ||
      pattern.category === 'express' ||
      pattern.category === 'rapid' ||
      pattern.category === 'nonstop';
    if (!isThrough && !isFast) return;

    // 把连续越站区段聚合成「停靠站 A → 停靠站 B」的直达跳跃边
    let currentBoardStop: string | null =
      pattern.stopAtStart !== false && !isJunctionStation(stationById.get(steps[0].fromStationId))
        ? steps[0].fromStationId
        : null;
    let accSectionIds: string[] = [];
    let accNodeIds: string[] = currentBoardStop ? [currentBoardStop] : [];
    let accLineIds: string[] = [];
    let accMeters = 0;
    let accRunSec = 0;
    let accSkipped = 0;
    let accHasUnderConst = false;
    let accHasPlanned = false;

    const boundStops = new Set<string>();
    const bindPatternStop = (stationId: string) => {
      if (boundStops.has(stationId)) return;
      boundStops.add(stationId);
      const hub = `hub::${stationId}`;
      const pState = `pat::${pattern.id}::${dir}::${stationId}`;
      // 快车/直通额外考虑平均候车差（相比普通车多等 ~0.18 * headway，上限 2.5 分钟）
      const waitBiasSec = Math.min(150, Math.max(20, (pattern.headwaySec || 360) * 0.16));
      addEdge(hub, {
        toState: pState,
        kind: 'board',
        realSec: waitBiasSec,
        meters: 0,
        isTransfer: false,
        servicePatternId: pattern.id
      });
      addEdge(pState, {
        toState: hub,
        kind: 'alight',
        realSec: 0,
        meters: 0,
        isTransfer: true,
        servicePatternId: pattern.id,
        fromStationId: stationId,
        toStationId: stationId
      });
    };

    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i];
      const endSt = stationById.get(step.toStationId);
      if (!endSt) {
        currentBoardStop = null;
        continue;
      }

      if (step.kind === 'section') {
        const sec = sectionById.get(step.sectionId);
        const line = lineById.get(step.lineId);
        if (!sec || !line) {
          currentBoardStop = null;
          continue;
        }
        const buildStatus = resolveRouteSectionBuildStatus(line, sec);
        if (!includePlanned && buildStatus !== 'operating') {
          currentBoardStop = null;
          accSectionIds = [];
          accNodeIds = [];
          accLineIds = [];
          accMeters = 0;
          accRunSec = 0;
          accSkipped = 0;
          accHasUnderConst = false;
          accHasPlanned = false;
          continue;
        }
        if (currentBoardStop) {
          if (buildStatus === 'under-construction') accHasUnderConst = true;
          else if (buildStatus === 'planned') accHasPlanned = true;
          const measured = distanceTable.get(sec.id) || { meters: 1100, source: 'canvas_scale' as const };
          const perf = linePerf.get(line.id)!;
          const effectiveMeters =
            measured.source === 'canvas_scale'
              ? Math.max(450, Math.min(measured.meters, 25_000))
              : Math.max(120, measured.meters);
          // 越站通过时无需进出站加减速，区间运行速度提升约 18%
          const speedBoost = !step.stopAtEnd ? 1.18 : 1.04;
          accSectionIds.push(sec.id);
          accNodeIds.push(step.toStationId);
          if (accLineIds[accLineIds.length - 1] !== line.id) accLineIds.push(line.id);
          accMeters += measured.meters;
          accRunSec += Math.max(28, effectiveMeters / (perf.commercialMps * speedBoost));
        }
      } else {
        // 跨线连接步（同站道岔或异站联络线）
        if (currentBoardStop) {
          if (accNodeIds[accNodeIds.length - 1] !== step.toStationId) accNodeIds.push(step.toStationId);
          if (accLineIds[accLineIds.length - 1] !== step.toLineId) accLineIds.push(step.toLineId);
          accRunSec += step.fromStationId === step.toStationId ? 15 : 90;
        }
      }

      const endIsReal = !isJunctionStation(endSt);
      const stopsHere = endIsReal && (step.stopAtEnd || i === steps.length - 1);

      if (stopsHere) {
        if (currentBoardStop && currentBoardStop !== step.toStationId && accSectionIds.length > 0) {
          bindPatternStop(currentBoardStop);
          bindPatternStop(step.toStationId);
          const primaryLineId = accLineIds[0] || (step.kind === 'section' ? step.lineId : step.toLineId);
          const perf = linePerf.get(primaryLineId);
          const dwellSec = step.dwellSecOverride ?? perf?.dwellSec ?? 30;
          addEdge(`pat::${pattern.id}::${dir}::${currentBoardStop}`, {
            toState: `pat::${pattern.id}::${dir}::${step.toStationId}`,
            kind: 'ride',
            realSec: accRunSec + dwellSec,
            meters: accMeters,
            isTransfer: false,
            lineId: primaryLineId,
            lineIds: [...accLineIds],
            sectionIds: [...accSectionIds],
            allNodeIds: [...accNodeIds],
            fromStationId: currentBoardStop,
            toStationId: step.toStationId,
            isJunctionArrival: false,
            servicePatternId: pattern.id,
            servicePatternName: pattern.name,
            servicePatternCode: pattern.code,
            isExpress: accSkipped > 0 || isFast,
            isThroughService: accLineIds.length > 1 || isThrough,
            skippedStopCount: accSkipped,
            ...(accHasUnderConst ? { hasUnderConstruction: true } : {}),
            ...(accHasPlanned ? { hasPlanned: true } : {})
          });
        }
        currentBoardStop = step.toStationId;
        accSectionIds = [];
        accNodeIds = [step.toStationId];
        accLineIds = [];
        accMeters = 0;
        accRunSec = 0;
        accSkipped = 0;
        accHasUnderConst = false;
        accHasPlanned = false;
      } else if (endIsReal && currentBoardStop) {
        accSkipped += 1;
      }
    }
  };

  if (proOps?.servicePatterns?.length) {
    for (const pattern of proOps.servicePatterns) {
      if (!pattern.routeSteps?.length) continue;
      addPatternDirectionEdges(pattern, pattern.routeSteps, 'fwd');
      if (pattern.bidirectional !== false) {
        addPatternDirectionEdges(pattern, reverseProSteps(pattern.routeSteps), 'rev');
      }
    }
  }

  // 2c. 融合站外换乘虚线连接（允许在物理分离的两座车站之间出站步行换乘）
  const transferLinks = mapSettings?.transferLinks || [];
  for (let i = 0; i < transferLinks.length; i += 1) {
    const link = transferLinks[i];
    const stA = stationById.get(link.fromStationId);
    const stB = stationById.get(link.toStationId);
    if (!stA || !stB || isJunctionStation(stA) || isJunctionStation(stB)) continue;
    const hubA = `hub::${stA.id}`;
    const hubB = `hub::${stB.id}`;
    // 站外步行换乘附加时间约 3.5 分钟（210s），距离按 260m 估算，较站内换乘略高以优先保留站内直换
    const walkMeters = 260;
    const walkSec = 210;
    addEdge(hubA, {
      toState: hubB,
      kind: 'transfer',
      realSec: walkSec,
      meters: walkMeters,
      isTransfer: true,
      fromStationId: stA.id,
      toStationId: stB.id,
      transferLinkId: link.id,
      transferLabel: link.label
    });
    addEdge(hubB, {
      toState: hubA,
      kind: 'transfer',
      realSec: walkSec,
      meters: walkMeters,
      isTransfer: true,
      fromStationId: stB.id,
      toStationId: stA.id,
      transferLinkId: link.id,
      transferLabel: link.label
    });
  }

  // 3. 运行 Dijkstra 求解单策略最优路径
  const startHub = `hub::${fromStationId}`;
  const endHub = `hub::${toStationId}`;

  const runSearch = (strategy: SearchStrategy): RouteOption | null => {
    const w = STRATEGY_WEIGHTS[strategy];
    const dist = new Map<string, number>();
    const prev = new Map<string, { fromState: string; edge: GraphEdge }>();
    const heap = new MinHeap<string>();

    dist.set(startHub, 0);
    heap.push(0, startHub);

    while (heap.size > 0) {
      const top = heap.pop()!;
      const curState = top.val;
      const curCost = top.key;
      if (curCost > (dist.get(curState) ?? Infinity)) continue;
      if (curState === endHub) break;

      const edges = adj.get(curState);
      if (!edges) continue;

      for (let i = 0; i < edges.length; i += 1) {
        const edge = edges[i];
        let stepCost = 0;
        if (edge.kind === 'alight') {
          // 抵达终点下车不计换乘惩罚，其余中途下车再上车记一次换乘
          stepCost = edge.toState === endHub ? 0 : w.transferPenaltySec;
        } else if (edge.kind === 'board') {
          stepCost = edge.realSec * w.timeWeight;
        } else if (edge.kind === 'transfer') {
          // 站外换乘虚线：在常规换乘之外叠加出站步行代价（若起终点直接步行则轻微加罚避免无意义绕行）
          stepCost = edge.realSec * w.timeWeight + edge.meters * w.distanceWeight + 120;
        } else {
          // 含在建/规划查询时对未开通路段施加轻微排序偏置（不影响真实耗时），确保同条件下优先走已开通线路
          const buildBias = edge.hasPlanned ? 65 : edge.hasUnderConstruction ? 35 : 0;
          stepCost =
            edge.realSec * w.timeWeight +
            edge.meters * w.distanceWeight +
            (edge.isJunctionArrival ? 0 : w.stopPenaltySec) +
            buildBias;
        }

        const nextCost = curCost + stepCost;
        if (nextCost < (dist.get(edge.toState) ?? Infinity)) {
          dist.set(edge.toState, nextCost);
          prev.set(edge.toState, { fromState: curState, edge });
          heap.push(nextCost, edge.toState);
        }
      }
    }

    if (!prev.has(endHub)) return null;

    // 回溯边序列
    const pathEdges: GraphEdge[] = [];
    let cur = endHub;
    while (cur !== startHub) {
      const step = prev.get(cur);
      if (!step) return null;
      pathEdges.push(step.edge);
      cur = step.fromState;
    }
    pathEdges.reverse();

    // 合并连续同线路（或同快车/直通交路）的 ride 边为 RouteLeg，同时记录站外换乘步行段
    const legs: RouteLeg[] = [];
    const outOfStationTransfers: RouteOutOfStationTransfer[] = [];
    let currentLeg: RouteLeg | null = null;
    let anyApprox = false;

    const flushLeg = () => {
      if (!currentLeg) return;
      // 末站扣除一次不必要的到站停站耗时
      const line = lineById.get(currentLeg.lineId);
      const perf = line ? linePerf.get(line.id) : undefined;
      if (perf && currentLeg.durationSec > perf.dwellSec + 20) {
        currentLeg.durationSec -= perf.dwellSec;
      }
      currentLeg.stopCount = Math.max(1, currentLeg.stopStationIds.length - 1);
      if (!currentLeg.isThroughService && line && currentLeg.allNodeIds.length >= 2) {
        currentLeg.directionLabel = resolveDirectionLabel(
          line,
          currentLeg.allNodeIds[currentLeg.allNodeIds.length - 2],
          currentLeg.allNodeIds[currentLeg.allNodeIds.length - 1],
          sectionsByLine,
          stationById
        );
      }
      legs.push(currentLeg);
      currentLeg = null;
    };

    for (const edge of pathEdges) {
      if (edge.kind === 'alight' || edge.kind === 'board') {
        if (edge.kind === 'alight') flushLeg();
        continue;
      }
      if (edge.kind === 'transfer' && edge.fromStationId && edge.toStationId && edge.transferLinkId) {
        flushLeg();
        outOfStationTransfers.push({
          afterLegIndex: legs.length - 1,
          fromStationId: edge.fromStationId,
          toStationId: edge.toStationId,
          linkId: edge.transferLinkId,
          ...(edge.transferLabel ? { label: edge.transferLabel } : {}),
          walkSec: edge.realSec
        });
        continue;
      }
      if (edge.kind !== 'ride' || !edge.lineId || !edge.fromStationId || !edge.toStationId) continue;

      for (const sid of edge.sectionIds || []) {
        if (distanceTable.get(sid)?.source === 'canvas_scale') anyApprox = true;
      }

      const line = lineById.get(edge.lineId);
      const patternId = edge.servicePatternId;
      const canMerge =
        currentLeg &&
        currentLeg.servicePatternId === patternId &&
        (patternId ? true : currentLeg.lineId === edge.lineId);

      if (!canMerge) {
        flushLeg();
        const firstStop = isJunctionStation(stationById.get(edge.fromStationId))
          ? []
          : [edge.fromStationId];
        currentLeg = {
          lineId: edge.lineId,
          lineName: line?.name || edge.lineId,
          lineColor: line?.color || '#2563eb',
          lineIds: [...(edge.lineIds || [edge.lineId])],
          fromStationId: edge.fromStationId,
          toStationId: edge.toStationId,
          stopStationIds: firstStop,
          sectionIds: [],
          allNodeIds: [edge.fromStationId],
          stopCount: 0,
          distanceMeters: 0,
          durationSec: 0,
          ...(patternId
            ? {
                servicePatternId: patternId,
                servicePatternName: edge.servicePatternName,
                servicePatternCode: edge.servicePatternCode,
                isExpress: Boolean(edge.isExpress),
                isThroughService: Boolean(edge.isThroughService),
                skippedStopCount: 0
              }
            : {})
        };
      }

      const leg = currentLeg!;
      leg.toStationId = edge.toStationId;
      leg.distanceMeters += edge.meters;
      leg.durationSec += edge.realSec;
      if (edge.isExpress) leg.isExpress = true;
      if (edge.isThroughService) leg.isThroughService = true;
      if (edge.hasUnderConstruction) leg.hasUnderConstruction = true;
      if (edge.hasPlanned) leg.hasPlanned = true;
      if (edge.skippedStopCount) {
        leg.skippedStopCount = (leg.skippedStopCount || 0) + edge.skippedStopCount;
      }
      for (const lid of edge.lineIds || [edge.lineId]) {
        if (!leg.lineIds.includes(lid)) leg.lineIds.push(lid);
      }
      if (leg.lineIds.length > 1) {
        leg.isThroughService = true;
      }
      for (const sid of edge.sectionIds || []) {
        leg.sectionIds.push(sid);
      }
      for (const nid of edge.allNodeIds || [edge.toStationId]) {
        if (leg.allNodeIds[leg.allNodeIds.length - 1] !== nid) {
          leg.allNodeIds.push(nid);
        }
      }
      if (!edge.isJunctionArrival && leg.stopStationIds[leg.stopStationIds.length - 1] !== edge.toStationId) {
        leg.stopStationIds.push(edge.toStationId);
      }
    }
    flushLeg();

    if (legs.length === 0) return null;

    const transferStationIds: string[] = [];
    let totalDurationSec = 0;
    let totalDistanceMeters = 0;
    let totalStops = 0;
    const sectionIdSet = new Set<string>();
    const stationIdSet = new Set<string>();
    const transferLinkIdSet = new Set<string>();
    let usesExpress = false;
    let usesThroughService = false;
    let hasUnderConstruction = false;
    let hasPlanned = false;

    legs.forEach((leg, idx) => {
      totalDurationSec += leg.durationSec;
      totalDistanceMeters += leg.distanceMeters;
      totalStops += leg.stopCount;
      if (leg.isExpress) usesExpress = true;
      if (leg.isThroughService) usesThroughService = true;
      if (leg.hasUnderConstruction) hasUnderConstruction = true;
      if (leg.hasPlanned) hasPlanned = true;
      leg.sectionIds.forEach((sid) => sectionIdSet.add(sid));
      leg.allNodeIds.forEach((nid) => stationIdSet.add(nid));
      leg.stopStationIds.forEach((nid) => stationIdSet.add(nid));
      if (idx > 0) {
        transferStationIds.push(leg.fromStationId);
        // 真实换乘步行+平均候车时间
        const targetPerf = linePerf.get(leg.lineId);
        totalDurationSec += targetPerf?.transferSec ?? 240;
      }
    });

    outOfStationTransfers.forEach((walk) => {
      totalDurationSec += walk.walkSec;
      totalDistanceMeters += 260;
      stationIdSet.add(walk.fromStationId);
      stationIdSet.add(walk.toStationId);
      transferLinkIdSet.add(walk.linkId);
      if (walk.afterLegIndex >= 0 && !transferStationIds.includes(walk.fromStationId)) {
        transferStationIds.push(walk.fromStationId);
      }
    });

    return {
      id: strategy,
      tag: strategy === 'fastest' ? 'fastest' : strategy === 'fewest_transfers' ? 'fewest_transfers' : 'shortest',
      legs,
      ...(outOfStationTransfers.length > 0 ? { outOfStationTransfers } : {}),
      totalDurationSec: Math.max(60, Math.round(totalDurationSec)),
      totalDistanceMeters: Math.round(totalDistanceMeters),
      totalStops,
      transferCount: Math.max(0, legs.length - 1),
      transferStationIds,
      sectionIdSet,
      stationIdSet,
      ...(transferLinkIdSet.size > 0 ? { transferLinkIdSet } : {}),
      usesExpress,
      usesThroughService,
      ...(hasUnderConstruction ? { hasUnderConstruction: true } : {}),
      ...(hasPlanned ? { hasPlanned: true } : {}),
      distanceIsApproximate: anyApprox
    };
  };

  const rawFastest = runSearch('fastest');
  if (!rawFastest) {
    let blockedByPlannedOnly = false;
    if (!includePlanned) {
      // 检查若包含在建/规划区间是否可连通，以便界面给出“一键切换含在建规划”引导
      const fullAdj = new Map<string, string[]>();
      const linkUndirected = (a: string, b: string) => {
        const la = fullAdj.get(a);
        if (la) la.push(b);
        else fullAdj.set(a, [b]);
        const lb = fullAdj.get(b);
        if (lb) lb.push(a);
        else fullAdj.set(b, [a]);
      };
      sections.forEach((sec) => {
        if (!lineById.has(sec.lineId)) return;
        if (!stationById.has(sec.startStationId) || !stationById.has(sec.endStationId)) return;
        linkUndirected(sec.startStationId, sec.endStationId);
      });
      transferLinks.forEach((link) => {
        if (stationById.has(link.fromStationId) && stationById.has(link.toStationId)) {
          linkUndirected(link.fromStationId, link.toStationId);
        }
      });
      const seenReach = new Set<string>([fromStationId]);
      const queue = [fromStationId];
      while (queue.length > 0) {
        const curr = queue.shift()!;
        if (curr === toStationId) {
          blockedByPlannedOnly = true;
          break;
        }
        const nbs = fullAdj.get(curr);
        if (!nbs) continue;
        for (let i = 0; i < nbs.length; i += 1) {
          const nxt = nbs[i];
          if (!seenReach.has(nxt)) {
            seenReach.add(nxt);
            queue.push(nxt);
          }
        }
      }
    }
    return {
      status: 'unreachable',
      fromStationId,
      toStationId,
      options: [],
      ...(blockedByPlannedOnly ? { blockedByPlannedOnly: true } : {})
    };
  }

  const rawFewest = runSearch('fewest_transfers');
  const rawShortest = runSearch('shortest');

  const routeSignature = (opt: RouteOption) =>
    opt.legs
      .map((l) => `${l.lineIds.join('+')}@${l.servicePatternId || 'std'}:${l.fromStationId}->${l.toStationId}:${l.sectionIds.join(',')}`)
      .join('|');

  const options: RouteOption[] = [];
  const seen = new Set<string>();

  const pushUnique = (opt: RouteOption | null) => {
    if (!opt) return;
    const sig = routeSignature(opt);
    if (seen.has(sig)) return;
    seen.add(sig);
    options.push(opt);
  };

  // 如果“最快”与“最少换乘”是同一条方案，首推标为「综合推荐」
  const fastestSig = routeSignature(rawFastest);
  const fewestSig = rawFewest ? routeSignature(rawFewest) : null;
  if (fewestSig && fastestSig === fewestSig) {
    rawFastest.tag = 'best';
  }
  pushUnique(rawFastest);
  pushUnique(rawFewest);
  // 只有当“更短里程”确实更短（至少比首推短 3% 或少至少 1 站）且路径不同时才作为备选展示
  if (
    rawShortest &&
    (rawShortest.totalDistanceMeters < rawFastest.totalDistanceMeters * 0.97 ||
      rawShortest.totalStops < rawFastest.totalStops)
  ) {
    pushUnique(rawShortest);
  }

  // 若仅有 1 条方案，直接标记为「综合推荐」
  if (options.length === 1) {
    options[0].tag = 'best';
  }

  return {
    status: 'ok',
    fromStationId,
    toStationId,
    options
  };
}

export function formatRouteDuration(totalSec: number, isEn: boolean): string {
  const mins = Math.max(1, Math.round(totalSec / 60));
  if (mins < 60) {
    return isEn ? `${mins} min` : `约 ${mins} 分钟`;
  }
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (isEn) {
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }
  return m > 0 ? `约 ${h} 小时 ${m} 分` : `约 ${h} 小时`;
}

export function formatRouteDistance(meters: number, approximate: boolean, isEn: boolean): string {
  const km = meters / 1000;
  const num = km >= 100 ? km.toFixed(0) : km >= 10 ? km.toFixed(1) : km.toFixed(1);
  if (isEn) {
    return approximate ? `~${num} km` : `${num} km`;
  }
  return approximate ? `约 ${num} km` : `${num} km`;
}
