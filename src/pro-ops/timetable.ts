import { Line, Section, Station } from '../types';
import { MapGraph } from '../lib/graphOps';
import { sectionDistance } from './distance';
import { ServiceKinematicsResult, solveServiceKinematics } from './kinematics';
import { decomposeLineIntoSubCorridors, LineSubCorridor } from './reconcile';
import {
  applyStationType,
  cloneProOpsDocument,
  DEFAULT_PRO_TIMETABLE_CONFIG,
  FAST_SERVICE_CATEGORIES,
  LEGACY_PASSING_STATION_TYPE,
  makeCanonicalLinePairKey,
  ProOpsDocument,
  ProRouteStep,
  ProServiceCategory,
  ProServicePattern,
  ProServiceValidation,
  ProStationCapability,
  resolveQuadTrackLane,
  resolveStationCapability,
  resolveStepServiceType,
  sectionTracksPerDirection,
  stationCanOvertake
} from './types';

export interface TrainVisitSchedule {
  visitIndex: number;
  stationId: string;
  stationName: string;
  lineId: string;
  switchedToLineId?: string;
  isStop: boolean;
  cumulativeMeters: number;
  arrivalSec: number;
  departureSec: number;
  baseDwellSec: number;
  /** 因在越行站让行快车而自动追加的待避秒数 */
  overtakeHoldSec: number;
  passSpeedKmh: number;
}

export interface ScheduledTrainRun {
  trainId: string;
  trainCode: string;
  patternId: string;
  patternName: string;
  badgeCode: string;
  color: string;
  category: ProServiceCategory;
  direction: 'up' | 'down';
  autoOvertake: boolean;
  routeSteps: ProRouteStep[];
  /** 每个 routeStep 的车种（多段直通按所属段，可途中由 特急 变 各停；复复线按此分轨） */
  stepCategories: ProServiceCategory[];
  /** 每个 routeStep 的车种名 */
  stepCodes: string[];
  /** 是否为多段直通交路（快车段不让行、缓行段可让行） */
  isMultiSegment: boolean;
  /** 每个 routeStep 到达的 visits 下标（与 kinematics.segments[stepIdx].toVisitIndex 一致） */
  stepToVisitIndices: Array<{ fromVisitIdx: number; toVisitIdx: number }>;
  visits: TrainVisitSchedule[];
}

export interface ProOvertakeEvent {
  id: string;
  stationId: string;
  stationName: string;
  lineId: string;
  timeSec: number;
  fastTrainId: string;
  fastTrainCode: string;
  slowTrainId: string;
  slowTrainCode: string;
  holdAddedSec: number;
  /** station_hold：慢车在越行站停站待避；quad_lane：复复线区段快慢车分轨，区间内直接越行、无需停站 */
  mode?: 'station_hold' | 'quad_lane';
  /** 岛式 2 台 4 线且快慢车都停站：同台缓急接续 */
  crossPlatform?: boolean;
  /** 复复线出口并线处：快车已在区段内越行，慢车在出口站顺延让快车先并入 */
  atLaneMerge?: boolean;
}

export interface ProHeadwayConflict {
  id: string;
  sectionId: string;
  lineId: string;
  fromStationId: string;
  toStationId: string;
  stationId: string;
  stationName: string;
  timeSec: number;
  leadingTrainId: string;
  leadingTrainCode: string;
  trailingTrainId: string;
  trailingTrainCode: string;
  actualGapSec: number;
  requiredGapSec: number;
  isInSectionOvertake: boolean;
  /** 若前序车站尚未设越行线，给出可一键设为越行站的推荐车站 */
  suggestedPassingStationId?: string;
  suggestedPassingStationName?: string;
}

export interface SectionCapacityStat {
  sectionId: string;
  lineId: string;
  fromStationId: string;
  toStationId: string;
  totalTph: number;
  signalMaxTph: number;
  totalPphpd: number;
  overSignalCapacity: boolean;
}

export interface ProConflictBottleneck {
  key: string;
  kind: 'missing_passing_track' | 'tight_headway';
  lineId: string;
  stationId: string;
  stationName: string;
  suggestedPassingStationId?: string;
  suggestedPassingStationName?: string;
  affectedTrainPairs: number;
  sampleGapSec: number;
  requiredGapSec: number;
  summary: string;
}

export interface TimetableSolveResult {
  windowStartSec: number;
  windowEndSec: number;
  trains: ScheduledTrainRun[];
  overtakes: ProOvertakeEvent[];
  /** 复复线区段内快慢车分轨越行（不加停站，不计入待避时分） */
  laneOvertakes: ProOvertakeEvent[];
  conflicts: ProHeadwayConflict[];
  /** 将周期性重复的车次对冲突归并为直观的「结构性瓶颈点」（解释为什么只加一条快车会出现十几处红点） */
  bottlenecks: ProConflictBottleneck[];
  sectionCapacity: SectionCapacityStat[];
  peakSectionTph: number;
  peakSectionPphpd: number;
}

export interface LiveTrainSnapshot {
  trainId: string;
  trainCode: string;
  patternId: string;
  color: string;
  badgeCode: string;
  direction: 'up' | 'down';
  status: 'running' | 'dwelling' | 'yielding';
  /** 若在区间运行：所在 section 或异站联络线端点与进度 [0, 1] */
  sectionId?: string;
  fromStationId: string;
  toStationId: string;
  progress: number;
}

const pairKey = (a: string, b: string) => (a < b ? `${a}::${b}` : `${b}::${a}`);

export function createSharedTrackChecker(sharedTrackLinePairs?: string[]) {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let cur = x;
    while (parent.has(cur) && parent.get(cur) !== cur) {
      cur = parent.get(cur)!;
    }
    return cur;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    if (ra < rb) parent.set(rb, ra);
    else parent.set(ra, rb);
  };
  (sharedTrackLinePairs || []).forEach((raw) => {
    const [a, b] = raw.split('::');
    if (a && b && a !== b) {
      if (!parent.has(a)) parent.set(a, a);
      if (!parent.has(b)) parent.set(b, b);
      union(a, b);
    }
  });

  return {
    getRoot: (lineId: string) => find(lineId),
    areShared: (lineAId: string, lineBId: string) => {
      if (!lineAId || !lineBId) return false;
      if (lineAId === lineBId) return true;
      return find(lineAId) === find(lineBId);
    },
    hasDirectPair: (lineAId: string, lineBId: string) =>
      Boolean(sharedTrackLinePairs?.includes(makeCanonicalLinePairKey(lineAId, lineBId)))
  };
}

export function formatClockSec(totalSec: number, withSeconds = false): string {
  const safe = Math.max(0, Math.round(totalSec));
  const hh = Math.floor(safe / 3600) % 24;
  const mm = Math.floor((safe % 3600) / 60);
  const ss = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return withSeconds ? `${pad(hh)}:${pad(mm)}:${pad(ss)}` : `${pad(hh)}:${pad(mm)}`;
}

export function buildReversedServicePattern(
  pattern: ProServicePattern,
  stationMap: ReadonlyMap<string, Station>
): ProServicePattern {
  const n = pattern.routeSteps.length;
  const reversedSteps: ProRouteStep[] = [...pattern.routeSteps].reverse().map((step, idx) => {
    const isLast = idx === n - 1;
    const origIdx = n - 1 - idx;
    const nextStopAtEnd = isLast
      ? true
      : origIdx === 0
        ? pattern.stopAtStart
        : pattern.routeSteps[origIdx - 1].stopAtEnd;

    if (step.kind === 'section') {
      return {
        kind: 'section',
        sectionId: step.sectionId,
        lineId: step.lineId,
        fromStationId: step.toStationId,
        toStationId: step.fromStationId,
        fromStationNameHint: stationMap.get(step.toStationId)?.name || step.toStationNameHint,
        toStationNameHint: stationMap.get(step.fromStationId)?.name || step.fromStationNameHint,
        stopAtEnd: nextStopAtEnd,
        ...(step.segmentIndex !== undefined ? { segmentIndex: step.segmentIndex } : {})
      };
    }
    return {
      kind: 'connection',
      connectionId: step.connectionId,
      fromLineId: step.toLineId,
      fromStationId: step.toStationId,
      toLineId: step.fromLineId,
      toStationId: step.fromStationId,
      fromStationNameHint: stationMap.get(step.toStationId)?.name || step.toStationNameHint,
      toStationNameHint: stationMap.get(step.fromStationId)?.name || step.fromStationNameHint,
      stopAtEnd: nextStopAtEnd,
      ...(step.segmentIndex !== undefined ? { segmentIndex: step.segmentIndex } : {})
    };
  });

  return {
    ...pattern,
    id: `${pattern.id}__down`,
    routeSteps: reversedSteps
  };
}

function instantiateTrainFromKinematics(params: {
  trainId: string;
  trainCode: string;
  pattern: ProServicePattern;
  direction: 'up' | 'down';
  routeSteps: ProRouteStep[];
  kin: ServiceKinematicsResult;
  departureSec: number;
}): ScheduledTrainRun {
  const { trainId, trainCode, pattern, direction, routeSteps, kin, departureSec } = params;
  const visits: TrainVisitSchedule[] = kin.visits.map((v) => ({
    visitIndex: v.visitIndex,
    stationId: v.stationId,
    stationName: v.stationName,
    lineId: v.lineId,
    ...(v.switchedToLineId ? { switchedToLineId: v.switchedToLineId } : {}),
    isStop: v.isStop,
    cumulativeMeters: v.cumulativeMeters,
    arrivalSec: Math.round((departureSec + v.arrivalSec) * 10) / 10,
    departureSec: Math.round((departureSec + v.departureSec) * 10) / 10,
    baseDwellSec: v.dwellSec,
    overtakeHoldSec: 0,
    passSpeedKmh: v.passSpeedKmh
  }));

  const stepToVisitIndices = routeSteps.map((_, idx) => {
    const seg = kin.segments.find((s) => s.stepIndex === idx);
    return {
      fromVisitIdx: seg ? seg.fromVisitIndex : Math.min(idx, visits.length - 1),
      toVisitIdx: seg ? seg.toVisitIndex : Math.min(idx + 1, visits.length - 1)
    };
  });

  const defaultAutoOvertake = pattern.category === 'local' || pattern.category === 'short_turn';
  const stepTypes = routeSteps.map((_, idx) => resolveStepServiceType({ ...pattern, routeSteps }, idx));

  return {
    trainId,
    trainCode,
    patternId: pattern.id,
    patternName: pattern.name,
    badgeCode: pattern.code,
    color: pattern.color,
    category: pattern.category,
    direction,
    autoOvertake: typeof pattern.autoOvertake === 'boolean' ? pattern.autoOvertake : defaultAutoOvertake,
    routeSteps,
    stepCategories: stepTypes.map((t) => t.category),
    stepCodes: stepTypes.map((t) => t.code),
    isMultiSegment: Boolean(pattern.segments && pattern.segments.length > 0),
    stepToVisitIndices,
    visits
  };
}

interface DirectedStepTraversal {
  train: ScheduledTrainRun;
  stepIdx: number;
  sectionId: string;
  lineId: string;
  fromStationId: string;
  toStationId: string;
  fromVisitIdx: number;
  toVisitIdx: number;
  /** 复复线区段所走轨道（快线 / 缓行线）；普通复线为 null */
  lane: 'fast' | 'slow' | null;
  /** 不含分轨后缀的物理区间方向键（用于识别复复线区段内的分轨越行） */
  baseKey: string;
}

/**
 * 铺画指定时间窗内的全网运行图、执行越行站自动待避求解并扫描最小追踪间隔冲突。
 */
export function solveNetworkTimetable(params: {
  graph: MapGraph;
  proOps: ProOpsDocument;
  validations: Readonly<Record<string, ProServiceValidation>>;
  kinematicsMap: Readonly<Record<string, ServiceKinematicsResult>>;
  isGeoMode: boolean;
}): TimetableSolveResult {
  const { graph, proOps, validations, kinematicsMap, isGeoMode } = params;
  const ttCfg = proOps.timetableConfig || DEFAULT_PRO_TIMETABLE_CONFIG;
  const windowStartSec = ttCfg.windowStartMin * 60;
  const windowEndSec = (ttCfg.windowStartMin + ttCfg.windowDurationMin) * 60;
  const defaultMinHeadwaySec = ttCfg.defaultMinHeadwaySec || 120;

  const stationMap = new Map(graph.stations.map((s) => [s.id, s]));
  const sharedChecker = createSharedTrackChecker(proOps.sharedTrackLinePairs);

  // 识别两站之间是否存在被显式声明为「共线共轨」的多条物理线路区间
  const sectionsByStationPair = new Map<string, Section[]>();
  graph.sections.forEach((sec) => {
    const pk = pairKey(sec.startStationId, sec.endStationId);
    const list = sectionsByStationPair.get(pk);
    if (list) list.push(sec);
    else sectionsByStationPair.set(pk, [sec]);
  });

  const getPhysicalTrackKey = (sectionId: string, lineId: string, fromStationId: string, toStationId: string): string => {
    const pk = pairKey(fromStationId, toStationId);
    const candidates = sectionsByStationPair.get(pk);
    if (
      candidates &&
      candidates.length > 1 &&
      candidates.some((other) => other.id !== sectionId && sharedChecker.areShared(lineId, other.lineId))
    ) {
      return `shared::${sharedChecker.getRoot(lineId)}::${fromStationId}->${toStationId}`;
    }
    return `sec::${sectionId}::${fromStationId}->${toStationId}`;
  };

  const getLineMinHeadway = (lineId: string): number =>
    proOps.lineSpecs[lineId]?.minHeadwaySec || defaultMinHeadwaySec;

  // 站型能力缓存（求解器只读能力，不看站型名）
  const capabilityCache = new Map<string, ProStationCapability>();
  const capOf = (stationId: string): ProStationCapability => {
    let cap = capabilityCache.get(stationId);
    if (!cap) {
      cap = resolveStationCapability(proOps.stationProfiles[stationId]);
      capabilityCache.set(stationId, cap);
    }
    return cap;
  };
  // 两车到达该站时能否各占一条轨道（咽喉只需半追踪间隔）：每方向 ≥2 条站台线时任一停站即可分线；
  // 只有「站台线 + 通过线」时须一停一通
  const stationSplitsTracks = (stationId: string, leadStops: boolean, trailStops: boolean): boolean => {
    const cap = capOf(stationId);
    if (cap.stopTracksPerDirection >= 2) return leadStops || trailStops;
    if (cap.hasThroughTrack) return leadStops !== trailStops;
    return false;
  };
  // 后车通过该站时能否绕开停在站台上的前车（另有站台线或通过线）
  const stationLetsPassBy = (stationId: string): boolean => {
    const cap = capOf(stationId);
    return cap.stopTracksPerDirection >= 2 || cap.hasThroughTrack;
  };

  // 1. 周期展开全时段车次群（含窗口前已发车但在窗口内仍在途的列车）
  const trains: ScheduledTrainRun[] = [];

  proOps.servicePatterns.forEach((pattern) => {
    const val = validations[pattern.id];
    const upKin = kinematicsMap[pattern.id];
    if (!val || val.status !== 'valid' || !upKin || upKin.status !== 'valid' || upKin.visits.length < 2) {
      return;
    }

    const headway = Math.max(60, pattern.headwaySec);
    const offset = ((pattern.firstDepartureOffsetSec || 0) % headway + headway) % headway;
    const travelDur = Math.max(60, upKin.oneWayTravelSec);

    const firstK = Math.floor((windowStartSec - travelDur - offset) / headway);
    const lastK = Math.ceil((windowEndSec - offset) / headway);

    let upSeq = 1;
    for (let k = firstK; k <= lastK; k += 1) {
      const dep = k * headway + offset;
      if (dep + travelDur < windowStartSec - 30 || dep > windowEndSec + 30) continue;
      const codeNum = String(upSeq).padStart(2, '0');
      trains.push(
        instantiateTrainFromKinematics({
          trainId: `${pattern.id}_U_${k}`,
          trainCode: `${pattern.code}-U${codeNum}`,
          pattern,
          direction: 'up',
          routeSteps: pattern.routeSteps,
          kin: upKin,
          departureSec: dep
        })
      );
      upSeq += 1;
    }

    if (pattern.bidirectional) {
      const revPattern = buildReversedServicePattern(pattern, stationMap);
      const downKin = solveServiceKinematics(graph, proOps, revPattern, val, isGeoMode);
      if (downKin.status === 'valid' && downKin.visits.length >= 2) {
        const downOffset = (offset + Math.floor(headway / 2)) % headway;
        const downDur = Math.max(60, downKin.oneWayTravelSec);
        const dFirstK = Math.floor((windowStartSec - downDur - downOffset) / headway);
        const dLastK = Math.ceil((windowEndSec - downOffset) / headway);
        let downSeq = 1;
        for (let k = dFirstK; k <= dLastK; k += 1) {
          const dep = k * headway + downOffset;
          if (dep + downDur < windowStartSec - 30 || dep > windowEndSec + 30) continue;
          const codeNum = String(downSeq).padStart(2, '0');
          trains.push(
            instantiateTrainFromKinematics({
              trainId: `${pattern.id}_D_${k}`,
              trainCode: `${pattern.code}-D${codeNum}`,
              pattern,
              direction: 'down',
              routeSteps: revPattern.routeSteps,
              kin: downKin,
              departureSec: dep
            })
          );
          downSeq += 1;
        }
      }
    }
  });

  // 辅助：在某个访问站延长停站时间（越行待避，或同交路后车顺延），并顺延后续所有访问时刻
  const applyHoldAtVisit = (train: ScheduledTrainRun, visitIdx: number, deltaSec: number) => {
    const rounded = Math.round(deltaSec * 10) / 10;
    if (rounded <= 0) return;
    train.visits[visitIdx].overtakeHoldSec =
      Math.round((train.visits[visitIdx].overtakeHoldSec + rounded) * 10) / 10;
    train.visits[visitIdx].departureSec =
      Math.round((train.visits[visitIdx].departureSec + rounded) * 10) / 10;
    for (let i = visitIdx + 1; i < train.visits.length; i += 1) {
      train.visits[i].arrivalSec = Math.round((train.visits[i].arrivalSec + rounded) * 10) / 10;
      train.visits[i].departureSec = Math.round((train.visits[i].departureSec + rounded) * 10) / 10;
    }
  };

  // 每个访问站对应的车种（多段直通交路途中可由 特急 变 各停）：取驶入该站那一步的车种
  const visitCategoryCache = new Map<string, ProServiceCategory[]>();
  const visitCategoriesOf = (train: ScheduledTrainRun): ProServiceCategory[] => {
    let cats = visitCategoryCache.get(train.trainId);
    if (!cats) {
      cats = new Array<ProServiceCategory>(train.visits.length).fill(train.stepCategories[0] || train.category);
      train.stepToVisitIndices.forEach((vm, sIdx) => {
        if (vm.toVisitIdx !== vm.fromVisitIdx || sIdx === 0) cats![vm.toVisitIdx] = train.stepCategories[sIdx] || train.category;
      });
      visitCategoryCache.set(train.trainId, cats);
    }
    return cats;
  };
  // 本车能否在该访问站让行：交路允许让行，且多段直通交路此时不处于快车段
  const mayYieldAtVisit = (train: ScheduledTrainRun, visitIdx: number): boolean => {
    if (!train.autoOvertake) return false;
    if (!train.isMultiSegment) return true;
    return !FAST_SERVICE_CATEGORIES.includes(visitCategoriesOf(train)[visitIdx]);
  };

  // 每个访问站是经哪条复复线轨道驶入的（普通复线为 null）：复复线区段内及出口站，快慢两线各有站台线
  const arrivalLaneCache = new Map<string, Array<'fast' | 'slow' | null>>();
  const arrivalLanesOf = (train: ScheduledTrainRun): Array<'fast' | 'slow' | null> => {
    let lanes = arrivalLaneCache.get(train.trainId);
    if (!lanes) {
      lanes = new Array<'fast' | 'slow' | null>(train.visits.length).fill(null);
      train.routeSteps.forEach((step, sIdx) => {
        if (step.kind !== 'section') return;
        const vm = train.stepToVisitIndices[sIdx];
        lanes![vm.toVisitIdx] = resolveQuadTrackLane(
          proOps.sectionOverrides[step.sectionId],
          train.stepCategories[sIdx] || train.category
        );
      });
      arrivalLaneCache.set(train.trainId, lanes);
    }
    return lanes;
  };

  // 构建同向物理轨道遍历映射（默认按 sectionId 隔离各自独立隧道；若声明共线共轨则合并检算；
  // 复复线区段按车种分快线 / 缓行线，不同轨道互不检算）
  const traversalsOfTrain = (train: ScheduledTrainRun): Array<DirectedStepTraversal & { trackKey: string }> => {
    const out: Array<DirectedStepTraversal & { trackKey: string }> = [];
    train.routeSteps.forEach((step, sIdx) => {
      if (step.kind !== 'section') return;
      const vMap = train.stepToVisitIndices[sIdx];
      const baseKey = getPhysicalTrackKey(step.sectionId, step.lineId, step.fromStationId, step.toStationId);
      const lane = resolveQuadTrackLane(proOps.sectionOverrides[step.sectionId], train.stepCategories[sIdx] || train.category);
      out.push({
        trackKey: lane ? `${baseKey}::lane:${lane}` : baseKey,
        baseKey,
        lane,
        train,
        stepIdx: sIdx,
        sectionId: step.sectionId,
        lineId: step.lineId,
        fromStationId: step.fromStationId,
        toStationId: step.toStationId,
        fromVisitIdx: vMap.fromVisitIdx,
        toVisitIdx: vMap.toVisitIdx
      });
    });
    return out;
  };
  const buildDirectedEdgeMap = (): Map<string, DirectedStepTraversal[]> => {
    const map = new Map<string, DirectedStepTraversal[]>();
    trains.forEach((train) => {
      traversalsOfTrain(train).forEach((entry) => {
        const list = map.get(entry.trackKey);
        if (list) list.push(entry);
        else map.set(entry.trackKey, [entry]);
      });
    });
    return map;
  };

  // 前后两车在同一条轨道区间上的追踪判定——插车求解与第 3 步冲突扫描共用同一口径。
  // needed：后车整体再晚多少秒才能同时满足发车间隔与到达（出清）间隔。
  const evaluatePair = (lead: DirectedStepTraversal, trail: DirectedStepTraversal) => {
    const minH = getLineMinHeadway(lead.lineId);
    const leadFromV = lead.train.visits[lead.fromVisitIdx];
    const trailFromV = trail.train.visits[trail.fromVisitIdx];
    const leadToV = lead.train.visits[lead.toVisitIdx];
    const trailToV = trail.train.visits[trail.toVisitIdx];
    const depGap = trailFromV.departureSec - leadFromV.departureSec;
    // 到达站能让两车各占一条轨道（待避线 / 第二站台线 / 通过线）时，咽喉道岔仅需半追踪间隔（≤60s）
    const isActiveSidingSplit = stationSplitsTracks(lead.toStationId, leadToV.isStop, trailToV.isStop);
    const requiredArrGap = isActiveSidingSplit ? Math.min(60, Math.round(minH * 0.5)) : minH;
    // 后车不停站通过、又没有别的轨道可绕行时，须等前车发车出清站台
    const effectiveLeadClearAtEnd =
      !stationLetsPassBy(lead.toStationId) && lead.toVisitIdx < lead.train.visits.length - 1 && !trailToV.isStop
        ? leadToV.departureSec
        : leadToV.arrivalSec;
    const arrGap = trailToV.arrivalSec - effectiveLeadClearAtEnd;
    const depViolation = depGap < minH - 1;
    const arrViolation = arrGap < requiredArrGap - 1;
    return {
      minH,
      depGap,
      arrGap,
      requiredArrGap,
      depViolation,
      arrViolation,
      violated: depViolation || arrViolation,
      needed: Math.max(minH - depGap, requiredArrGap - arrGap),
      leadDep: leadFromV.departureSec,
      trailDep: trailFromV.departureSec,
      leadArr: leadToV.arrivalSec,
      trailArr: trailToV.arrivalSec
    };
  };

  const overtakes: ProOvertakeEvent[] = [];
  const recordedOvertakePairs = new Set<string>();

  // 2. 按优先级逐列插车：先排快车类（大站快车 / 快速 / 直达），再排跨线直通，最后排普通车与区间车。
  //    每列车按路线逐个区间检查已排好的车：
  //    - 后方是别的交路、且会追上本车：若本车允许待避（autoOvertake；多段直通只在缓行段让行），
  //      在最近的「本车停靠 + 站型可越行」的车站多停，让后车先走（只有通过线的站要求快车通过不停）；
  //    - 前方是同一交路的上一班车、本车追得太近（通常是前车刚在越行站让行过）：在最近的中途停靠站顺延停站，
  //      同交路列车之间保持始发先后次序，不互相越行；
  //    复复线区段快慢车分轨，不会互相检出，区间内越行不需要任何停站待避；只在复复线出口并回复线时，
  //    慢车在出口站顺延让刚越行过的快车先并入（复复线区段内与出口站快慢两线各有站台线）。
  //    其余情况（不同交路在共轨区段汇入过近、没有越行站可让等）不自动改时刻，交给第 3 步报冲突，
  //    由「智能错峰 / 一键配越行错峰」处理——始发时刻始终保持用户设定的间隔与相位。
  const priorityOf = (train: ScheduledTrainRun): number =>
    train.category === 'express' || train.category === 'rapid' || train.category === 'nonstop'
      ? 0
      : train.category === 'through'
        ? 1
        : 2;
  const firstDep = (train: ScheduledTrainRun) => train.visits[0]?.departureSec ?? 0;
  const insertionOrder = [...trains].sort(
    (a, b) => priorityOf(a) - priorityOf(b) || firstDep(a) - firstDep(b) || a.trainId.localeCompare(b.trainId)
  );
  const placed = new Map<string, DirectedStepTraversal[]>();
  const depOf = (t: DirectedStepTraversal) => t.train.visits[t.fromVisitIdx].departureSec;
  const MAX_ADJUSTMENTS_PER_TRAIN = 48;
  const MAX_TOTAL_HOLD_SEC = 1500;
  // 越行站咽喉道岔进副线出清仅需约 30s（CBTC 典型标准）
  const turnoutClearFor = (minH: number) => Math.min(30, Math.round(minH * 0.25));

  insertionOrder.forEach((train) => {
    const own = traversalsOfTrain(train);
    let adjustments = 0;
    let totalHold = 0;
    let k = 0;
    const restartAfterVisit = (visitIdx: number) => {
      const idx = own.findIndex((t) => t.toVisitIdx > visitIdx);
      return idx < 0 ? own.length : idx;
    };

    while (k < own.length && adjustments < MAX_ADJUSTMENTS_PER_TRAIN) {
      const cur = own[k];
      const list = placed.get(cur.trackKey) || [];
      const curDep = depOf(cur);
      let pred: DirectedStepTraversal | null = null;
      let succ: DirectedStepTraversal | null = null;
      for (const other of list) {
        const d = depOf(other);
        if (d <= curDep) {
          if (!pred || d > depOf(pred)) pred = other;
        } else if (!succ || d < depOf(succ)) {
          succ = other;
        }
      }

      // A. 后方其他交路的车（通常是快车）会追上本车 -> 本车在越行站待避
      if (succ && succ.train.patternId !== train.patternId && train.autoOvertake && evaluatePair(cur, succ).violated) {
        const minH = Math.max(getLineMinHeadway(cur.lineId), getLineMinHeadway(succ.lineId));
        const turnoutClearSec = turnoutClearFor(minH);
        let hold: { slowIdx: number; fastIdx: number; delta: number } | null = null;
        // 冲突出在本区间上，只有在本区间起点站或更早的车站多停才改变得了本区间的发车 / 到达时刻
        const slowLanes = arrivalLanesOf(train);
        const fastLanes = arrivalLanesOf(succ.train);
        for (let sv = cur.fromVisitIdx; sv >= 1; sv -= 1) {
          const slowVisit = train.visits[sv];
          if (!slowVisit.isStop || sv >= train.visits.length - 1) continue;
          if (!mayYieldAtVisit(train, sv)) continue;
          const cap = capOf(slowVisit.stationId);
          const fastVisit = succ.train.visits.find(
            (fv) =>
              fv.stationId === slowVisit.stationId &&
              fv.arrivalSec >= slowVisit.arrivalSec + turnoutClearSec - 1 &&
              fv.departureSec <= slowVisit.departureSec + 660
          );
          if (!fastVisit) continue;
          // 两车经复复线的不同轨道驶入本站：快慢两线各有站台线，等同于可越行的 2 条站台线
          const onSplitLanes =
            Boolean(slowLanes[sv]) && Boolean(fastLanes[fastVisit.visitIndex]) && slowLanes[sv] !== fastLanes[fastVisit.visitIndex];
          if (!cap.canOvertake && !onSplitLanes) continue;
          // 只有一条站台线（带中间通过线）时，慢车占着站台，快车必须从通过线不停站通过
          if (fastVisit.isStop && !onSplitLanes && cap.stopTracksPerDirection < 2) continue;
          const delta = fastVisit.departureSec + minH - slowVisit.departureSec;
          if (delta > 1 && delta <= 660) {
            hold = { slowIdx: sv, fastIdx: fastVisit.visitIndex, delta };
            break;
          }
        }
        if (hold && totalHold + hold.delta <= MAX_TOTAL_HOLD_SEC) {
          const slowVisit = train.visits[hold.slowIdx];
          const fastVisit = succ.train.visits[hold.fastIdx];
          applyHoldAtVisit(train, hold.slowIdx, hold.delta);
          totalHold += hold.delta;
          adjustments += 1;
          const pairId = `${train.trainId}::${succ.train.trainId}::${slowVisit.stationId}`;
          if (
            !recordedOvertakePairs.has(pairId) &&
            fastVisit.arrivalSec >= windowStartSec &&
            fastVisit.arrivalSec <= windowEndSec
          ) {
            recordedOvertakePairs.add(pairId);
            const crossPlatform = capOf(slowVisit.stationId).crossPlatformTransfer && fastVisit.isStop;
            overtakes.push({
              id: pairId,
              stationId: slowVisit.stationId,
              stationName: slowVisit.stationName,
              lineId: slowVisit.lineId,
              timeSec: Math.round(fastVisit.arrivalSec),
              fastTrainId: succ.train.trainId,
              fastTrainCode: succ.train.trainCode,
              slowTrainId: train.trainId,
              slowTrainCode: train.trainCode,
              holdAddedSec: Math.round(hold.delta),
              mode: 'station_hold',
              ...(crossPlatform ? { crossPlatform: true } : {})
            });
          }
          k = restartAfterVisit(hold.slowIdx);
          continue;
        }
      }

      // A2. 复复线出口并线：前车是别的交路、刚从另一条复复线轨道驶入本站（已在区段内越行本车）且间隔不足
      //     -> 本车在出口站（本区间起点）顺延，让前车先并入复线
      if (pred && pred.train.patternId !== train.patternId) {
        const v = cur.fromVisitIdx;
        const myLane = arrivalLanesOf(train)[v];
        const predLane = arrivalLanesOf(pred.train)[pred.fromVisitIdx];
        if (
          myLane &&
          predLane &&
          myLane !== predLane &&
          v >= 1 &&
          v < train.visits.length - 1 &&
          train.visits[v].isStop &&
          mayYieldAtVisit(train, v)
        ) {
          const check = evaluatePair(pred, cur);
          const delta = Math.ceil(check.needed);
          if (check.violated && delta > 0 && delta <= 660 && totalHold + delta <= MAX_TOTAL_HOLD_SEC) {
            const mergeVisit = train.visits[v];
            applyHoldAtVisit(train, v, delta);
            totalHold += delta;
            adjustments += 1;
            const pairId = `${train.trainId}::${pred.train.trainId}::${mergeVisit.stationId}`;
            const predDep = pred.train.visits[pred.fromVisitIdx].departureSec;
            if (!recordedOvertakePairs.has(pairId) && predDep >= windowStartSec && predDep <= windowEndSec) {
              recordedOvertakePairs.add(pairId);
              overtakes.push({
                id: pairId,
                stationId: mergeVisit.stationId,
                stationName: mergeVisit.stationName,
                lineId: mergeVisit.lineId,
                timeSec: Math.round(predDep),
                fastTrainId: pred.train.trainId,
                fastTrainCode: pred.train.trainCode,
                slowTrainId: train.trainId,
                slowTrainCode: train.trainCode,
                holdAddedSec: delta,
                mode: 'station_hold',
                atLaneMerge: true
              });
            }
            k = restartAfterVisit(v);
            continue;
          }
        }
      }

      // B. 同一交路的上一班车（被让行拖慢）挡在前面 -> 本车在最近的中途停靠站顺延（同交路不互相越行）
      let samePred: DirectedStepTraversal | null = null;
      const myFirstDep = firstDep(train);
      for (const other of list) {
        if (other.train.patternId !== train.patternId || other.train.direction !== train.direction) continue;
        const od = firstDep(other.train);
        if (od < myFirstDep && (!samePred || od > firstDep(samePred.train))) samePred = other;
      }
      if (!samePred && pred && pred.train.patternId === train.patternId) samePred = pred;
      if (samePred) {
        const check = evaluatePair(samePred, cur);
        if (check.violated) {
          let holdIdx = -1;
          for (let v = cur.fromVisitIdx; v >= 1; v -= 1) {
            if (train.visits[v].isStop && v < train.visits.length - 1) {
              holdIdx = v;
              break;
            }
          }
          const delta = Math.ceil(check.needed);
          if (holdIdx >= 1 && delta > 0 && totalHold + delta <= MAX_TOTAL_HOLD_SEC) {
            applyHoldAtVisit(train, holdIdx, delta);
            totalHold += delta;
            adjustments += 1;
            k = restartAfterVisit(holdIdx);
            continue;
          }
        }
      }

      k += 1;
    }

    own.forEach((entry) => {
      const lst = placed.get(entry.trackKey);
      if (lst) lst.push(entry);
      else placed.set(entry.trackKey, [entry]);
    });
  });

  // 3. 扫描最终剩余的追踪间隔冲突（每对列车仅报告首次发生冲突的瓶颈点，避免连续刷屏）
  const rawConflicts: ProHeadwayConflict[] = [];
  const finalEdgeMap = buildDirectedEdgeMap();

  finalEdgeMap.forEach((traversals) => {
    if (traversals.length < 2) return;
    traversals.sort(
      (a, b) =>
        a.train.visits[a.fromVisitIdx].departureSec -
        b.train.visits[b.fromVisitIdx].departureSec
    );

    for (let i = 0; i < traversals.length - 1; i += 1) {
      const lead = traversals[i];
      const trail = traversals[i + 1];
      if (lead.train.trainId === trail.train.trainId) continue;

      const ev = evaluatePair(lead, trail);
      if (!ev.violated) continue;
      const { minH, depGap, arrGap, requiredArrGap, depViolation, arrViolation } = ev;

      const conflictAtEnd = arrViolation && (!depViolation || arrGap - requiredArrGap <= depGap - minH);
      const worstGap = conflictAtEnd ? arrGap : depGap;
      const conflictTime = conflictAtEnd ? Math.max(ev.leadArr, ev.trailArr) : ev.trailDep;
      if (conflictTime < windowStartSec || conflictTime > windowEndSec) continue;

      const conflictStationId = conflictAtEnd ? lead.toStationId : lead.fromStationId;
      const conflictStationName = stationMap.get(conflictStationId)?.name || conflictStationId;

      // 寻找最适合改为待避站的中间停靠站（含当前到达站及前序停靠站）作为一键修复建议
      let suggestedId: string | undefined;
      let suggestedName: string | undefined;
      for (let sv = lead.toVisitIdx; sv >= 1; sv -= 1) {
        if (sv >= lead.train.visits.length - 1) continue;
        const v = lead.train.visits[sv];
        if (v.isStop && !capOf(v.stationId).canOvertake) {
          suggestedId = v.stationId;
          suggestedName = v.stationName;
          break;
        }
      }

      rawConflicts.push({
        id: `${lead.train.trainId}_${trail.train.trainId}_${lead.sectionId}`,
        sectionId: lead.sectionId,
        lineId: lead.lineId,
        fromStationId: lead.fromStationId,
        toStationId: lead.toStationId,
        stationId: conflictStationId,
        stationName: conflictStationName,
        timeSec: Math.round(conflictTime),
        leadingTrainId: lead.train.trainId,
        leadingTrainCode: lead.train.trainCode,
        trailingTrainId: trail.train.trainId,
        trailingTrainCode: trail.train.trainCode,
        actualGapSec: Math.round(worstGap),
        requiredGapSec: minH,
        isInSectionOvertake: arrGap < 0,
        ...(suggestedId ? { suggestedPassingStationId: suggestedId } : {}),
        ...(suggestedName ? { suggestedPassingStationName: suggestedName } : {})
      });
    }
  });

  // 3.1 复复线区段内的分轨越行：同一物理区间、同方向、不同轨道上的两车，若驶出本区间（到达站发车）时
  //     先后次序与驶入时相反，即在本区间（或到达站）完成越行——无需慢车停站待避，单独列出供运行图标注
  const laneOvertakes: ProOvertakeEvent[] = [];
  const laneGroups = new Map<string, DirectedStepTraversal[]>();
  finalEdgeMap.forEach((traversals) => {
    traversals.forEach((t) => {
      if (!t.lane) return;
      const list = laneGroups.get(t.baseKey);
      if (list) list.push(t);
      else laneGroups.set(t.baseKey, [t]);
    });
  });
  const recordedLanePairs = new Set<string>();
  laneGroups.forEach((group) => {
    const fast = group.filter((t) => t.lane === 'fast');
    const slow = group.filter((t) => t.lane === 'slow');
    fast.forEach((f) => {
      const fDep = f.train.visits[f.fromVisitIdx].departureSec;
      const fOut = f.train.visits[f.toVisitIdx];
      slow.forEach((sl) => {
        if (sl.train.trainId === f.train.trainId) return;
        const sDep = sl.train.visits[sl.fromVisitIdx].departureSec;
        const sOut = sl.train.visits[sl.toVisitIdx];
        const fOutT = f.toVisitIdx < f.train.visits.length - 1 ? fOut.departureSec : fOut.arrivalSec;
        const sOutT = sl.toVisitIdx < sl.train.visits.length - 1 ? sOut.departureSec : sOut.arrivalSec;
        let overtaker: DirectedStepTraversal | null = null;
        let overtaken: DirectedStepTraversal | null = null;
        if (fDep > sDep && fOutT < sOutT) {
          overtaker = f;
          overtaken = sl;
        } else if (sDep > fDep && sOutT < fOutT) {
          overtaker = sl;
          overtaken = f;
        }
        if (!overtaker || !overtaken) return;
        // 到达先后未变、是被越车在到达站多停（越行待避 / 出口并线顺延）才让出次序的，已记为停站待避，不重复计
        const overtakerArr = overtaker.train.visits[overtaker.toVisitIdx].arrivalSec;
        const overtakenToVisit = overtaken.train.visits[overtaken.toVisitIdx];
        if (overtakerArr >= overtakenToVisit.arrivalSec && overtakenToVisit.overtakeHoldSec > 0) return;
        const pairId = `lane::${overtaken.train.trainId}::${overtaker.train.trainId}`;
        if (recordedLanePairs.has(pairId)) return;
        const atV = overtaker.train.visits[overtaker.toVisitIdx];
        const timeSec = Math.round(atV.arrivalSec);
        if (timeSec < windowStartSec || timeSec > windowEndSec) return;
        recordedLanePairs.add(pairId);
        laneOvertakes.push({
          id: pairId,
          stationId: atV.stationId,
          stationName: atV.stationName,
          lineId: overtaker.lineId,
          timeSec,
          fastTrainId: overtaker.train.trainId,
          fastTrainCode: overtaker.train.trainCode,
          slowTrainId: overtaken.train.trainId,
          slowTrainCode: overtaken.train.trainCode,
          holdAddedSec: 0,
          mode: 'quad_lane'
        });
      });
    });
  });
  laneOvertakes.sort((a, b) => a.timeSec - b.timeSec);

  rawConflicts.sort((a, b) => a.timeSec - b.timeSec);
  const seenConflictTrainPair = new Set<string>();
  const conflicts: ProHeadwayConflict[] = [];
  rawConflicts.forEach((c) => {
    const pairKeyStr = `${c.leadingTrainId}->${c.trailingTrainId}`;
    if (seenConflictTrainPair.has(pairKeyStr)) return;
    seenConflictTrainPair.add(pairKeyStr);
    conflicts.push(c);
  });

  // 3.5 将周期性车次对冲突聚类为直观的「结构性瓶颈原因」（避免用户疑惑为什么 1 条快车产生 20 处冲突）
  const bottleneckMap = new Map<string, ProConflictBottleneck>();
  conflicts.forEach((c) => {
    const isMissingSiding = Boolean(c.suggestedPassingStationId) || c.isInSectionOvertake;
    const bnKey = isMissingSiding
      ? `pass::${sharedChecker.getRoot(c.lineId)}::${c.suggestedPassingStationId || c.stationId}`
      : `headway::${sharedChecker.getRoot(c.lineId)}::${c.stationId}`;
    const existing = bottleneckMap.get(bnKey);
    if (existing) {
      existing.affectedTrainPairs += 1;
      if (c.actualGapSec < existing.sampleGapSec) existing.sampleGapSec = c.actualGapSec;
      existing.summary =
        existing.kind === 'missing_passing_track'
          ? existing.suggestedPassingStationName
            ? `快车在「${existing.stationName}」一带追上普通车（1小时内双向重复 ${existing.affectedTrainPairs} 车次），需在「${existing.suggestedPassingStationName}」设越行副线让行`
            : `快车在「${existing.stationName}」追越前车（重复 ${existing.affectedTrainPairs} 车次），沿途缺少可停靠待避的越行站`
          : `在「${existing.stationName}」相邻车次间隔仅 ${Math.max(0, existing.sampleGapSec)}s（要求 ≥${existing.requiredGapSec}s，重复 ${existing.affectedTrainPairs} 车次），需错峰发车相位`;
      return;
    }
    const kind: ProConflictBottleneck['kind'] = isMissingSiding ? 'missing_passing_track' : 'tight_headway';
    const summary =
      kind === 'missing_passing_track'
        ? c.suggestedPassingStationName
          ? `快车在「${c.stationName}」一带追上普通车，需在「${c.suggestedPassingStationName}」启用越行副线让行`
          : `快车在「${c.stationName}」追越前车，沿途缺少可停靠待避的越行站`
        : `在「${c.stationName}」相邻车次间隔仅 ${Math.max(0, c.actualGapSec)}s（要求 ≥${c.requiredGapSec}s），需错峰发车相位`;

    bottleneckMap.set(bnKey, {
      key: bnKey,
      kind,
      lineId: c.lineId,
      stationId: c.stationId,
      stationName: c.stationName,
      ...(c.suggestedPassingStationId ? { suggestedPassingStationId: c.suggestedPassingStationId } : {}),
      ...(c.suggestedPassingStationName ? { suggestedPassingStationName: c.suggestedPassingStationName } : {}),
      affectedTrainPairs: 1,
      sampleGapSec: c.actualGapSec,
      requiredGapSec: c.requiredGapSec,
      summary
    });
  });

  const bottlenecks = Array.from(bottleneckMap.values()).sort(
    (a, b) => b.affectedTrainPairs - a.affectedTrainPairs
  );

  // 4. 核算全网各物理区间的单向合并小时发车对数（tph）与断面额定小时运能（pphpd）
  const sectionStatsMap = new Map<string, { tph: number; pphpd: number; sec: Section }>();
  graph.sections.forEach((sec) => {
    sectionStatsMap.set(sec.id, { tph: 0, pphpd: 0, sec });
  });

  proOps.servicePatterns.forEach((pattern) => {
    const val = validations[pattern.id];
    const kin = kinematicsMap[pattern.id];
    if (!val || val.status !== 'valid' || !kin || kin.status !== 'valid') return;
    const tph = 3600 / Math.max(60, pattern.headwaySec);
    const pphpd = kin.hourlyCapacityPphpd;

    const visitedSectionIds = new Set<string>();
    pattern.routeSteps.forEach((step) => {
      if (step.kind !== 'section') return;
      visitedSectionIds.add(step.sectionId);
      // 若与其他线路区间设为「共线共轨」，合并计入共轨区段发车密度与运能
      const pk = pairKey(step.fromStationId, step.toStationId);
      (sectionsByStationPair.get(pk) || []).forEach((otherSec) => {
        if (otherSec.id !== step.sectionId && sharedChecker.areShared(step.lineId, otherSec.lineId)) {
          visitedSectionIds.add(otherSec.id);
        }
      });
    });
    visitedSectionIds.forEach((secId) => {
      const cur = sectionStatsMap.get(secId);
      if (cur) {
        cur.tph += tph;
        cur.pphpd += pphpd;
      }
    });
  });

  let peakSectionTph = 0;
  let peakSectionPphpd = 0;
  const sectionCapacity: SectionCapacityStat[] = [];

  sectionStatsMap.forEach(({ tph, pphpd, sec }) => {
    const minH = getLineMinHeadway(sec.lineId);
    // 复复线区段每方向两条轨道，信号通过能力按轨道数叠加
    const tracks = sectionTracksPerDirection(proOps.sectionOverrides[sec.id]);
    const signalMaxTph = Math.floor((3600 / minH) * tracks * 10) / 10;
    const roundedTph = Math.round(tph * 10) / 10;
    const roundedPphpd = Math.round(pphpd);
    if (roundedTph > peakSectionTph) peakSectionTph = roundedTph;
    if (roundedPphpd > peakSectionPphpd) peakSectionPphpd = roundedPphpd;
    sectionCapacity.push({
      sectionId: sec.id,
      lineId: sec.lineId,
      fromStationId: sec.startStationId,
      toStationId: sec.endStationId,
      totalTph: roundedTph,
      signalMaxTph,
      totalPphpd: roundedPphpd,
      overSignalCapacity: roundedTph > signalMaxTph + 1e-3
    });
  });

  return {
    windowStartSec,
    windowEndSec,
    trains,
    overtakes,
    laneOvertakes,
    conflicts,
    bottlenecks,
    sectionCapacity,
    peakSectionTph,
    peakSectionPphpd
  };
}

/**
 * 为目标交路搜索最优首班发车错峰偏移秒数（最小化追踪冲突数与慢车总待避延时）。
 */
export function recommendOptimalPhaseOffset(params: {
  graph: MapGraph;
  proOps: ProOpsDocument;
  validations: Readonly<Record<string, ProServiceValidation>>;
  kinematicsMap: Readonly<Record<string, ServiceKinematicsResult>>;
  targetPatternId: string;
  isGeoMode: boolean;
}): { bestOffsetSec: number; conflictCount: number; totalHoldSec: number } {
  const { graph, proOps, validations, kinematicsMap, targetPatternId, isGeoMode } = params;
  const target = proOps.servicePatterns.find((p) => p.id === targetPatternId);
  if (!target) return { bestOffsetSec: 0, conflictCount: 0, totalHoldSec: 0 };

  const headway = Math.max(60, target.headwaySec);
  const stepSec = headway <= 300 ? 10 : 15;

  let bestOffsetSec = target.firstDepartureOffsetSec || 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestConflicts = 0;
  let bestHold = 0;

  for (let cand = 0; cand < headway; cand += stepSec) {
    const trialDoc: ProOpsDocument = {
      ...proOps,
      servicePatterns: proOps.servicePatterns.map((p) =>
        p.id === targetPatternId ? { ...p, firstDepartureOffsetSec: cand } : p
      )
    };
    const res = solveNetworkTimetable({
      graph,
      proOps: trialDoc,
      validations,
      kinematicsMap,
      isGeoMode
    });
    const totalHold = res.overtakes.reduce((acc, o) => acc + o.holdAddedSec, 0);
    const score = res.conflicts.length * 100000 + totalHold;
    if (score < bestScore) {
      bestScore = score;
      bestOffsetSec = cand;
      bestConflicts = res.conflicts.length;
      bestHold = totalHold;
      if (score === 0) break;
    }
  }

  return {
    bestOffsetSec,
    conflictCount: bestConflicts,
    totalHoldSec: bestHold
  };
}

/**
 * 一键自动消解走廊冲突（按需自动启用推荐越行待避站 + 对快车/跨线/小交路执行最优发车错峰相位搜索）。
 */
export function autoResolveCorridorConflicts(params: {
  graph: MapGraph;
  proOps: ProOpsDocument;
  validations: Readonly<Record<string, ProServiceValidation>>;
  kinematicsMap: Readonly<Record<string, ServiceKinematicsResult>>;
  targetLineId?: string | null;
  isGeoMode: boolean;
}): {
  nextProOps: ProOpsDocument;
  addedPassingStationNames: string[];
  adjustedPatternNames: string[];
  remainingConflicts: number;
} {
  const { graph, proOps, validations, kinematicsMap, targetLineId, isGeoMode } = params;
  let working = cloneProOpsDocument(proOps);
  const sharedChecker = createSharedTrackChecker(working.sharedTrackLinePairs);
  const stationMap = new Map(graph.stations.map((s) => [s.id, s]));
  const addedPassingStationNames: string[] = [];
  const adjustedPatternSet = new Set<string>();

  const filterRelevantConflicts = (res: TimetableSolveResult) =>
    targetLineId
      ? res.conflicts.filter((c) => sharedChecker.areShared(c.lineId, targetLineId))
      : res.conflicts;

  // 第一阶段：按结构性瓶颈逐个启用越行配线站，直到不再缺越行站（单次最多新增 MAX_NEW_PASSING_PER_PASS 座）
  const MAX_NEW_PASSING_PER_PASS = 8;
  const enablePassingTracksForBottlenecks = () => {
    for (let round = 0; round < MAX_NEW_PASSING_PER_PASS; round += 1) {
      const solved = solveNetworkTimetable({
        graph,
        proOps: working,
        validations,
        kinematicsMap,
        isGeoMode
      });
      const relBns = targetLineId
        ? solved.bottlenecks.filter((b) => sharedChecker.areShared(b.lineId, targetLineId))
        : solved.bottlenecks;
      const profiles = working.stationProfiles;
      const passCandidate = relBns.find(
        (b) => b.suggestedPassingStationId && !stationCanOvertake(profiles[b.suggestedPassingStationId])
      );
      if (!passCandidate || !passCandidate.suggestedPassingStationId) break;
      const sid = passCandidate.suggestedPassingStationId;
      working = {
        ...working,
        stationProfiles: {
          ...working.stationProfiles,
          [sid]: applyStationType(working.stationProfiles[sid], LEGACY_PASSING_STATION_TYPE)
        }
      };
      addedPassingStationNames.push(stationMap.get(sid)?.name || passCandidate.suggestedPassingStationName || sid);
    }
  };

  // 第二阶段：对涉及该走廊的非基准交路（快车/跨线/小交路或第2条起交路）自动搜索错峰相位
  const relevantPatterns = working.servicePatterns.filter((p) => {
    if (validations[p.id]?.status !== 'valid') return false;
    if (!targetLineId) return true;
    return p.routeSteps.some(
      (s) => s.kind === 'section' && sharedChecker.areShared(s.lineId, targetLineId)
    );
  });

  const optimizePhases = () => {
    relevantPatterns.forEach((pat, idx) => {
      // 保留第 1 条基准普通车作为相位 0 锚点，对其余交路逐一对齐最优错峰秒数
      if (idx === 0 && pat.category === 'local') return;
      const currentSolved = solveNetworkTimetable({
        graph,
        proOps: working,
        validations,
        kinematicsMap,
        isGeoMode
      });
      if (filterRelevantConflicts(currentSolved).length === 0 && currentSolved.overtakes.length === 0) return;

      const rec = recommendOptimalPhaseOffset({
        graph,
        proOps: working,
        validations,
        kinematicsMap,
        targetPatternId: pat.id,
        isGeoMode
      });
      const current = working.servicePatterns.find((item) => item.id === pat.id);
      if (current && rec.bestOffsetSec !== (current.firstDepartureOffsetSec || 0)) {
        working = {
          ...working,
          servicePatterns: working.servicePatterns.map((item) =>
            item.id === pat.id ? { ...item, firstDepartureOffsetSec: rec.bestOffsetSec } : item
          )
        };
        adjustedPatternSet.add(pat.name);
      }
    });
  };

  // 先补越行站再错峰；错峰后追越地点可能移动，再补一轮、再错峰一轮
  for (let pass = 0; pass < 2; pass += 1) {
    enablePassingTracksForBottlenecks();
    optimizePhases();
    const check = solveNetworkTimetable({ graph, proOps: working, validations, kinematicsMap, isGeoMode });
    if (filterRelevantConflicts(check).length === 0) break;
  }

  const finalRes = solveNetworkTimetable({
    graph,
    proOps: working,
    validations,
    kinematicsMap,
    isGeoMode
  });

  return {
    nextProOps: working,
    addedPassingStationNames,
    adjustedPatternNames: Array.from(adjustedPatternSet),
    remainingConflicts: filterRelevantConflicts(finalRes).length
  };
}

/**
 * 计算任意仿真时刻 simTimeSec 下全网所有在线运行列车的位置快照（用于画布 60fps 动态回放）。
 */
export function computeLiveTrainSnapshots(
  trains: ReadonlyArray<ScheduledTrainRun>,
  simTimeSec: number
): LiveTrainSnapshot[] {
  const active: LiveTrainSnapshot[] = [];

  for (let i = 0; i < trains.length; i += 1) {
    const train = trains[i];
    const visits = train.visits;
    if (visits.length < 2) continue;
    const firstDep = visits[0].departureSec;
    const lastArr = visits[visits.length - 1].arrivalSec;
    if (simTimeSec < firstDep || simTimeSec > lastArr) continue;

    // 1. 检查是否正停靠在某座车站（含越行待避）
    let matchedStationSnap: LiveTrainSnapshot | null = null;
    for (let vIdx = 0; vIdx < visits.length; vIdx += 1) {
      const v = visits[vIdx];
      if (v.isStop && simTimeSec >= v.arrivalSec && simTimeSec <= v.departureSec) {
        const isYielding = v.overtakeHoldSec > 0 && simTimeSec > v.arrivalSec + v.baseDwellSec;
        const nextV = visits[Math.min(visits.length - 1, vIdx + 1)];
        matchedStationSnap = {
          trainId: train.trainId,
          trainCode: train.trainCode,
          patternId: train.patternId,
          color: train.color,
          badgeCode: train.badgeCode,
          direction: train.direction,
          status: isYielding ? 'yielding' : 'dwelling',
          fromStationId: v.stationId,
          toStationId: nextV.stationId,
          progress: 0
        };
        break;
      }
    }
    if (matchedStationSnap) {
      active.push(matchedStationSnap);
      continue;
    }

    // 2. 检查正处于哪一步区间运行中
    for (let sIdx = 0; sIdx < train.routeSteps.length; sIdx += 1) {
      const step = train.routeSteps[sIdx];
      const { fromVisitIdx, toVisitIdx } = train.stepToVisitIndices[sIdx];
      if (fromVisitIdx === toVisitIdx) continue;
      const vFrom = visits[fromVisitIdx];
      const vTo = visits[toVisitIdx];
      const t0 = vFrom.departureSec;
      const t1 = vTo.arrivalSec;
      if (simTimeSec >= t0 && simTimeSec <= t1 && t1 > t0) {
        const rawP = (simTimeSec - t0) / (t1 - t0);
        // 若两端均为停车状态，施加轻微平滑起停过渡；若越站高速通过则保持线性匀速观感
        let p = Math.max(0, Math.min(1, rawP));
        if (vFrom.isStop && vTo.isStop) {
          p = p * p * (3 - 2 * p);
        }
        active.push({
          trainId: train.trainId,
          trainCode: train.trainCode,
          patternId: train.patternId,
          color: train.color,
          badgeCode: train.badgeCode,
          direction: train.direction,
          status: 'running',
          ...(step.kind === 'section' ? { sectionId: step.sectionId } : {}),
          fromStationId: step.fromStationId,
          toStationId: step.toStationId,
          progress: p
        });
        break;
      }
    }
  }

  return active;
}

// ==================== 斜线运行图（Marey Chart）投影与 SVG 导出 ====================

export interface MareyAxisStation {
  index: number;
  stationId: string;
  stationName: string;
  cumulativeKm: number;
  /** 归一化纵向坐标 [0, 1]（兼顾真实里程比例与最小站名可读间距） */
  yRatio: number;
  hasTurnback: boolean;
  hasPassingTrack: boolean;
  /** 站型简称（如 2面4线 / 通过线），用于纵轴提示 */
  stationTypeLabel: string;
}

export interface MareyThreadPoint {
  timeSec: number;
  yRatio: number;
  stationId: string;
  isStop: boolean;
  isOvertakeHold?: boolean;
}

export interface MareyTrainThread {
  id: string;
  trainId: string;
  trainCode: string;
  patternId: string;
  color: string;
  direction: 'up' | 'down';
  slicedIn: boolean;
  slicedOut: boolean;
  points: MareyThreadPoint[];
}

export interface MareyMarker {
  id: string;
  /** overtake：越行站停站待避；lane_overtake：复复线区段分轨越行（无需停站）；conflict：追踪冲突 */
  kind: 'overtake' | 'lane_overtake' | 'conflict';
  timeSec: number;
  yRatio: number;
  stationId: string;
  stationName: string;
  label: string;
  suggestedPassingStationId?: string;
  suggestedPassingStationName?: string;
}

export interface MareyDiagramModel {
  title: string;
  subtitle: string;
  line: Line | null;
  subCorridors: LineSubCorridor[];
  activeSubCorridorId: string;
  isClosedLoop: boolean;
  windowStartSec: number;
  windowEndSec: number;
  stations: MareyAxisStation[];
  /** 纵轴上属于方向别复复线的连续区段（按纵轴车站下标，含两端） */
  quadSpans: Array<{ fromIdx: number; toIdx: number }>;
  threads: MareyTrainThread[];
  markers: MareyMarker[];
  bottlenecks: ProConflictBottleneck[];
}

export function buildMareyDiagramModel(params: {
  graph: MapGraph;
  proOps: ProOpsDocument;
  timetable: TimetableSolveResult;
  isGeoMode: boolean;
  targetLineId?: string | null;
  targetSubCorridorId?: string | null;
  directionFilter: 'both' | 'up' | 'down';
}): MareyDiagramModel {
  const {
    graph,
    proOps,
    timetable,
    isGeoMode,
    targetLineId,
    targetSubCorridorId,
    directionFilter
  } = params;

  const line =
    (targetLineId ? graph.lines.find((l) => l.id === targetLineId) : undefined) ||
    graph.lines[0] ||
    null;

  if (!line) {
    return {
      title: '暂无运行图走廊',
      subtitle: '请先创建线路与运行交路',
      line: null,
      subCorridors: [],
      activeSubCorridorId: '',
      isClosedLoop: false,
      windowStartSec: timetable.windowStartSec,
      windowEndSec: timetable.windowEndSec,
      stations: [],
      quadSpans: [],
      threads: [],
      markers: [],
      bottlenecks: []
    };
  }

  const subCorridors = decomposeLineIntoSubCorridors(graph, line.id).filter(
    (sc) => sc.steps.length > 0
  );
  const activeSub =
    (targetSubCorridorId ? subCorridors.find((s) => s.id === targetSubCorridorId) : undefined) ||
    subCorridors[0];

  if (!activeSub || activeSub.stationIds.length < 2) {
    return {
      title: `${line.name} · 斜线运行图`,
      subtitle: '该线路尚无有效连接区间',
      line,
      subCorridors,
      activeSubCorridorId: activeSub?.id || '',
      isClosedLoop: false,
      windowStartSec: timetable.windowStartSec,
      windowEndSec: timetable.windowEndSec,
      stations: [],
      quadSpans: [],
      threads: [],
      markers: [],
      bottlenecks: []
    };
  }

  const stationMap = new Map(graph.stations.map((s) => [s.id, s]));
  const sectionMap = new Map(graph.sections.map((s) => [s.id, s]));
  const sharedChecker = createSharedTrackChecker(proOps.sharedTrackLinePairs);

  // 计算纵轴累计里程与混合可读归一化位置（70% 真实比例 + 30% 等距保底，防止极短区间站名重叠）
  const rawMeters: number[] = [0];
  let cumM = 0;
  activeSub.steps.forEach((step) => {
    if (step.kind === 'section') {
      const sec = sectionMap.get(step.sectionId);
      if (sec) {
        cumM += sectionDistance(graph, proOps, isGeoMode, sec).meters;
      }
    }
    rawMeters.push(cumM);
  });

  const totalM = Math.max(1, cumM);
  const count = activeSub.stationIds.length;
  const axisStations: MareyAxisStation[] = activeSub.stationIds.map((sid, idx) => {
    const st = stationMap.get(sid);
    const prof = proOps.stationProfiles[sid];
    const distRatio = rawMeters[idx] / totalM;
    const uniformRatio = count > 1 ? idx / (count - 1) : 0;
    const yRatio = count > 1 ? 0.68 * distRatio + 0.32 * uniformRatio : 0;
    const isClosure = Boolean(activeSub.isClosedLoop && idx === count - 1);
    const cap = resolveStationCapability(prof);
    return {
      index: idx,
      stationId: sid,
      stationName: isClosure ? `${st?.name || sid} ↻` : st?.name || sid,
      cumulativeKm: Math.round((rawMeters[idx] / 1000) * 100) / 100,
      yRatio,
      hasTurnback: cap.turnback !== 'none',
      hasPassingTrack: cap.canOvertake,
      stationTypeLabel: cap.shortLabel
    };
  });

  // 纵轴上连续的复复线区段（用浅色底带标出，区段内快慢车交叉属正常分轨越行）
  const quadSpans: Array<{ fromIdx: number; toIdx: number }> = [];
  activeSub.steps.forEach((step, i) => {
    if (step.kind !== 'section' || sectionTracksPerDirection(proOps.sectionOverrides[step.sectionId]) < 2) return;
    const last = quadSpans[quadSpans.length - 1];
    if (last && last.toIdx === i) last.toIdx = i + 1;
    else quadSpans.push({ fromIdx: i, toIdx: i + 1 });
  });

  // 相邻走廊物理区间边索引：pairKey(u, v) -> Array<{ topIdx, bottomIdx, sectionId }>
  const corridorEdges = new Map<string, Array<{ topIdx: number; bottomIdx: number; sectionId?: string }>>();
  const corridorSectionIds = new Set<string>();
  for (let i = 0; i < axisStations.length - 1; i += 1) {
    const subStep = activeSub.steps[i];
    const secId = subStep && subStep.kind === 'section' ? subStep.sectionId : undefined;
    if (secId) corridorSectionIds.add(secId);
    const pk = pairKey(axisStations[i].stationId, axisStations[i + 1].stationId);
    const list = corridorEdges.get(pk) || [];
    list.push({
      topIdx: i,
      bottomIdx: i + 1,
      sectionId: secId
    });
    corridorEdges.set(pk, list);
  }

  const threads: MareyTrainThread[] = [];

  timetable.trains.forEach((train) => {
    if (directionFilter !== 'both' && train.direction !== directionFilter) return;

    // 扫描该车次在当前子走廊上的连续物理轨道运行片段（严格隔离独立双隧并行线！）
    let currentPts: MareyThreadPoint[] = [];
    let currentStartVisit = -1;
    let lastAxisIdx = -1;

    const flushSegment = (endVisitIdx: number) => {
      if (currentPts.length >= 2) {
        threads.push({
          id: `${train.trainId}_seg_${threads.length}`,
          trainId: train.trainId,
          trainCode: train.trainCode,
          patternId: train.patternId,
          color: train.color,
          direction: train.direction,
          slicedIn: currentStartVisit > 0,
          slicedOut: endVisitIdx < train.visits.length - 1,
          points: currentPts
        });
      }
      currentPts = [];
      currentStartVisit = -1;
      lastAxisIdx = -1;
    };

    const appendVisitToThread = (v: TrainVisitSchedule, axisIdx: number, isFirstInSeg: boolean) => {
      const yRatio = axisStations[axisIdx].yRatio;
      if (isFirstInSeg) {
        if (v.visitIndex > 0 && v.isStop && v.departureSec > v.arrivalSec) {
          currentPts.push({ timeSec: v.arrivalSec, yRatio, stationId: v.stationId, isStop: true });
        }
        currentPts.push({
          timeSec: v.departureSec,
          yRatio,
          stationId: v.stationId,
          isStop: v.isStop,
          ...(v.overtakeHoldSec > 0 ? { isOvertakeHold: true } : {})
        });
        return;
      }

      currentPts.push({
        timeSec: v.arrivalSec,
        yRatio,
        stationId: v.stationId,
        isStop: v.isStop
      });
      if (v.visitIndex < train.visits.length - 1 && v.isStop && v.departureSec > v.arrivalSec) {
        currentPts.push({
          timeSec: v.departureSec,
          yRatio,
          stationId: v.stationId,
          isStop: true,
          ...(v.overtakeHoldSec > 0 ? { isOvertakeHold: true } : {})
        });
      }
    };

    for (let sIdx = 0; sIdx < train.routeSteps.length; sIdx += 1) {
      const step = train.routeSteps[sIdx];
      const vMap = train.stepToVisitIndices[sIdx];
      if (!vMap || vMap.fromVisitIdx === vMap.toVisitIdx) continue;
      if (step.kind !== 'section') {
        if (currentPts.length > 0) flushSegment(vMap.fromVisitIdx);
        continue;
      }

      const vA = train.visits[vMap.fromVisitIdx];
      const vB = train.visits[vMap.toVisitIdx];
      const rawEdges = corridorEdges.get(pairKey(vA.stationId, vB.stationId));
      // 关键过滤：只有本线物理区间（含经道岔跨入本线的直通车）或被显式标为「共线共轨」的区间才铺画到本运行图！
      const matchedEdges = (rawEdges || []).filter(
        (ce) =>
          (ce.sectionId && ce.sectionId === step.sectionId) ||
          sharedChecker.areShared(step.lineId, line.id)
      );

      if (matchedEdges.length === 0) {
        if (currentPts.length > 0) flushSegment(vMap.fromVisitIdx);
        continue;
      }

      // 闭合环线首末同站时，优先衔接 lastAxisIdx 相邻的纵轴索引，确保逆向（外环）运行线连续贯通！
      const edge =
        matchedEdges.find((ce) => {
          const candA = axisStations[ce.topIdx].stationId === vA.stationId ? ce.topIdx : ce.bottomIdx;
          return lastAxisIdx >= 0 && candA === lastAxisIdx;
        }) || matchedEdges[0];

      let aIdx: number;
      let bIdx: number;
      if (axisStations[edge.topIdx].stationId === vA.stationId && axisStations[edge.bottomIdx].stationId === vB.stationId) {
        aIdx = edge.topIdx;
        bIdx = edge.bottomIdx;
      } else {
        aIdx = edge.bottomIdx;
        bIdx = edge.topIdx;
      }

      if (currentPts.length === 0) {
        currentStartVisit = vMap.fromVisitIdx;
        appendVisitToThread(vA, aIdx, true);
        appendVisitToThread(vB, bIdx, false);
        lastAxisIdx = bIdx;
      } else if (lastAxisIdx === aIdx) {
        appendVisitToThread(vB, bIdx, false);
        lastAxisIdx = bIdx;
      } else {
        flushSegment(vMap.fromVisitIdx);
        currentStartVisit = vMap.fromVisitIdx;
        appendVisitToThread(vA, aIdx, true);
        appendVisitToThread(vB, bIdx, false);
        lastAxisIdx = bIdx;
      }
    }

    if (currentPts.length > 0) {
      flushSegment(train.visits.length - 1);
    }
  });

  // 投影越行与冲突标记到纵轴车站（同样严格过滤掉独立双隧并行线的事件）
  const stationToAxis = new Map<string, MareyAxisStation>();
  axisStations.forEach((as) => {
    if (!stationToAxis.has(as.stationId)) stationToAxis.set(as.stationId, as);
  });

  const markers: MareyMarker[] = [];

  timetable.overtakes.forEach((ov) => {
    if (!sharedChecker.areShared(ov.lineId, line.id)) return;
    const ax = stationToAxis.get(ov.stationId);
    if (!ax) return;
    markers.push({
      id: `ov_${ov.id}`,
      kind: 'overtake',
      timeSec: ov.timeSec,
      yRatio: ax.yRatio,
      stationId: ov.stationId,
      stationName: ov.stationName,
      label: ov.atLaneMerge
        ? `${formatClockSec(ov.timeSec)} 复复线出口「${ov.stationName}」并线：${ov.slowTrainCode} 顺延 +${ov.holdAddedSec}s，让已越行的 ${ov.fastTrainCode} 先并入`
        : `${formatClockSec(ov.timeSec)} ${ov.fastTrainCode} 在「${ov.stationName}」越行超越 ${ov.slowTrainCode}（待避 +${ov.holdAddedSec}s${
            ov.crossPlatform ? '，同台缓急接续' : ''
          }）`
    });
  });

  (timetable.laneOvertakes || []).forEach((ov) => {
    if (!sharedChecker.areShared(ov.lineId, line.id)) return;
    const ax = stationToAxis.get(ov.stationId);
    if (!ax) return;
    markers.push({
      id: `lov_${ov.id}`,
      kind: 'lane_overtake',
      timeSec: ov.timeSec,
      yRatio: ax.yRatio,
      stationId: ov.stationId,
      stationName: ov.stationName,
      label: `${formatClockSec(ov.timeSec)} 复复线分轨越行：${ov.fastTrainCode} 在「${ov.stationName}」前后超越 ${ov.slowTrainCode}（无需停站待避）`
    });
  });

  timetable.conflicts.forEach((cf) => {
    if (!corridorSectionIds.has(cf.sectionId) && !sharedChecker.areShared(cf.lineId, line.id)) return;
    const ax = stationToAxis.get(cf.stationId);
    if (!ax) return;
    markers.push({
      id: `cf_${cf.id}`,
      kind: 'conflict',
      timeSec: cf.timeSec,
      yRatio: ax.yRatio,
      stationId: cf.stationId,
      stationName: cf.stationName,
      label: cf.isInSectionOvertake
        ? `${formatClockSec(cf.timeSec)} 区间追越冲突：${cf.trailingTrainCode} 在无越行线区段追上 ${cf.leadingTrainCode}`
        : `${formatClockSec(cf.timeSec)} 追踪间隔不足：${cf.trailingTrainCode} 距 ${cf.leadingTrainCode} 仅 ${cf.actualGapSec}s（要求 ≥${cf.requiredGapSec}s）`,
      ...(cf.suggestedPassingStationId
        ? {
            suggestedPassingStationId: cf.suggestedPassingStationId,
            suggestedPassingStationName: cf.suggestedPassingStationName
          }
        : {})
    });
  });

  const corridorBottlenecks = timetable.bottlenecks.filter(
    (b) => sharedChecker.areShared(b.lineId, line.id) && stationToAxis.has(b.stationId)
  );

  const totalKm = axisStations[axisStations.length - 1]?.cumulativeKm || 0;
  const title = `${line.name}${subCorridors.length > 1 ? ` · ${activeSub.label}` : ''} · 铺画斜线运行图`;
  const subtitle = `${formatClockSec(timetable.windowStartSec)}–${formatClockSec(
    timetable.windowEndSec
  )} · 走廊 ${totalKm} km · 共铺画 ${threads.length} 条运行线`;

  return {
    title,
    subtitle,
    line,
    subCorridors,
    activeSubCorridorId: activeSub.id,
    isClosedLoop: Boolean(activeSub.isClosedLoop || activeSub.kind === 'loop'),
    windowStartSec: timetable.windowStartSec,
    windowEndSec: timetable.windowEndSec,
    stations: axisStations,
    quadSpans,
    threads,
    markers,
    bottlenecks: corridorBottlenecks
  };
}

const escapeXml = (s: string): string =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

/**
 * 将斜线运行图（Marey Chart）渲染为出版级独立矢量 SVG（可用于交互展示或直接高清导出 SVG / PNG）。
 */
export function buildMareyDiagramSvg(
  model: MareyDiagramModel,
  options?: {
    theme?: 'light' | 'dark';
    zoomX?: number;
    chartHeight?: number;
    playheadSec?: number | null;
  }
): string {
  const isDark = options?.theme === 'dark';
  const zoomX = Math.max(0.8, Math.min(4, options?.zoomX || 1));
  const bg = isDark ? '#0b1220' : '#ffffff';
  const plotBg = isDark ? '#0f172a' : '#f8fafc';
  const border = isDark ? '#1e293b' : '#cbd5e1';
  const gridMajor = isDark ? 'rgba(148, 163, 184, 0.24)' : 'rgba(15, 23, 42, 0.14)';
  const gridMinor = isDark ? 'rgba(148, 163, 184, 0.10)' : 'rgba(15, 23, 42, 0.06)';
  const textMain = isDark ? '#f8fafc' : '#0f172a';
  const textSub = isDark ? '#94a3b8' : '#64748b';

  const leftLabelW = 148;
  const padRight = 34;
  const padTop = 76;
  const padBottom = 34;

  const durationMin = Math.max(15, (model.windowEndSec - model.windowStartSec) / 60);
  const plotW = Math.round(Math.max(760, durationMin * 16) * zoomX);
  const minStationH = Math.max(220, model.stations.length * 34);
  const plotH = Math.max(minStationH, options?.chartHeight || 300);

  const width = leftLabelW + plotW + padRight;
  const height = padTop + plotH + padBottom;

  const timeToX = (sec: number) =>
    leftLabelW + ((sec - model.windowStartSec) / Math.max(1, model.windowEndSec - model.windowStartSec)) * plotW;
  const ratioToY = (r: number) => padTop + 14 + r * (plotH - 28);

  const parts: string[] = [];
  parts.push(
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif">`,
    `<defs>`,
    `<clipPath id="marey-plot-clip"><rect x="${leftLabelW}" y="${padTop}" width="${plotW}" height="${plotH}"/></clipPath>`,
    `</defs>`,
    `<rect x="0" y="0" width="${width}" height="${height}" fill="${bg}" rx="14"/>`,
    `<text x="20" y="32" font-size="16" font-weight="800" fill="${textMain}">${escapeXml(model.title)}</text>`,
    `<text x="20" y="52" font-size="11.5" fill="${textSub}">${escapeXml(model.subtitle)}</text>`
  );

  // 右上角图例
  const legX = width - padRight - 320;
  if (legX > 320) {
    parts.push(
      `<g transform="translate(${legX}, 24)">`,
      `<line x1="0" y1="8" x2="24" y2="8" stroke="#2563eb" stroke-width="2.5"/>`,
      `<text x="30" y="12" font-size="11" fill="${textSub}">上行车次</text>`,
      `<line x1="88" y1="8" x2="112" y2="8" stroke="#2563eb" stroke-width="2" stroke-dasharray="5,3"/>`,
      `<text x="118" y="12" font-size="11" fill="${textSub}">下行车次</text>`,
      `<circle cx="182" cy="8" r="5" fill="#10b981"/>`,
      `<text x="191" y="12" font-size="11" fill="${textSub}">越行待避</text>`,
      `<circle cx="252" cy="8" r="5" fill="#ef4444"/>`,
      `<text x="261" y="12" font-size="11" fill="${textSub}">追踪冲突</text>`,
      `</g>`
    );
  }

  parts.push(
    `<rect x="${leftLabelW}" y="${padTop}" width="${plotW}" height="${plotH}" fill="${plotBg}" stroke="${border}" stroke-width="1"/>`
  );

  // 纵向时间网格线（每 5 分钟细线，每 10/15 分钟主线带刻度）
  const stepMin = zoomX >= 1.8 ? 2 : 5;
  const majorStepMin = zoomX >= 1.8 ? 10 : 15;
  const startMin = Math.ceil(model.windowStartSec / 60);
  const endMin = Math.floor(model.windowEndSec / 60);

  for (let m = startMin; m <= endMin; m += 1) {
    if ((m - startMin) % stepMin !== 0 && m % majorStepMin !== 0) continue;
    const x = timeToX(m * 60);
    const isMajor = m % majorStepMin === 0 || m === startMin;
    parts.push(
      `<line x1="${x.toFixed(1)}" y1="${padTop}" x2="${x.toFixed(1)}" y2="${padTop + plotH}" stroke="${
        isMajor ? gridMajor : gridMinor
      }" stroke-width="${isMajor ? 1.1 : 0.8}"/>`
    );
    if (isMajor) {
      parts.push(
        `<text x="${x.toFixed(1)}" y="${padTop - 7}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${textSub}">${formatClockSec(
          m * 60
        )}</text>`
      );
    }
  }

  // 复复线区段浅色底带
  (model.quadSpans || []).forEach((span) => {
    const a = model.stations[span.fromIdx];
    const b = model.stations[span.toIdx];
    if (!a || !b) return;
    const y1 = ratioToY(Math.min(a.yRatio, b.yRatio));
    const y2 = ratioToY(Math.max(a.yRatio, b.yRatio));
    parts.push(
      `<rect x="${leftLabelW}" y="${y1.toFixed(1)}" width="${plotW}" height="${Math.max(1, y2 - y1).toFixed(
        1
      )}" fill="${isDark ? 'rgba(56, 189, 248, 0.08)' : 'rgba(14, 165, 233, 0.07)'}"/>`,
      `<text x="${leftLabelW + 6}" y="${(y1 + 12).toFixed(1)}" font-size="9.5" fill="${textSub}">复复线</text>`
    );
  });

  // 横向车站标尺线与左侧站名
  model.stations.forEach((st) => {
    const y = ratioToY(st.yRatio);
    parts.push(
      `<line x1="${leftLabelW}" y1="${y.toFixed(1)}" x2="${leftLabelW + plotW}" y2="${y.toFixed(
        1
      )}" stroke="${st.hasPassingTrack ? gridMajor : gridMinor}" stroke-width="${
        st.hasPassingTrack ? 1.2 : 0.9
      }" ${st.hasPassingTrack ? 'stroke-dasharray="4,3"' : ''}/>`,
      `<text x="${leftLabelW - 10}" y="${(y + 4).toFixed(
        1
      )}" text-anchor="end" font-size="11.5" font-weight="700" fill="${textMain}">${escapeXml(
        st.stationName.slice(0, 8)
      )}${st.hasPassingTrack ? ' [越]' : ''}</text>`,
      `<text x="12" y="${(y + 4).toFixed(1)}" font-size="9.5" fill="${textSub}">${st.cumulativeKm.toFixed(
        1
      )}km</text>`
    );
  });

  // 裁剪区内的列车斜线与冲突/越行标记
  parts.push(`<g clip-path="url(#marey-plot-clip)">`);

  model.threads.forEach((th) => {
    if (th.points.length < 2) return;
    const d = th.points
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${timeToX(pt.timeSec).toFixed(1)},${ratioToY(pt.yRatio).toFixed(1)}`)
      .join(' ');
    const isDown = th.direction === 'down';
    parts.push(
      `<path d="${d}" fill="none" stroke="${escapeXml(th.color)}" stroke-width="${
        isDown ? 1.8 : 2.3
      }" stroke-linecap="round" stroke-linejoin="round" ${
        isDown ? 'stroke-dasharray="6,4" opacity="0.72"' : 'opacity="0.95"'
      }><title>${escapeXml(th.trainCode)}</title></path>`
    );

    // 高亮待避水平加粗段
    for (let i = 1; i < th.points.length; i += 1) {
      const prev = th.points[i - 1];
      const curr = th.points[i];
      if (curr.isOvertakeHold && Math.abs(curr.yRatio - prev.yRatio) < 1e-4) {
        parts.push(
          `<line x1="${timeToX(prev.timeSec).toFixed(1)}" y1="${ratioToY(prev.yRatio).toFixed(
            1
          )}" x2="${timeToX(curr.timeSec).toFixed(1)}" y2="${ratioToY(curr.yRatio).toFixed(
            1
          )}" stroke="#10b981" stroke-width="4.2" stroke-linecap="round"/>`
        );
      }
    }
  });

  model.markers.forEach((mk) => {
    const cx = timeToX(mk.timeSec);
    const cy = ratioToY(mk.yRatio);
    if (mk.kind === 'overtake') {
      parts.push(
        `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="5" fill="#10b981" stroke="${bg}" stroke-width="1.8"><title>${escapeXml(
          mk.label
        )}</title></circle>`
      );
    } else if (mk.kind === 'lane_overtake') {
      parts.push(
        `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.2" fill="${bg}" stroke="#0ea5e9" stroke-width="2"><title>${escapeXml(
          mk.label
        )}</title></circle>`
      );
    } else {
      parts.push(
        `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6.5" fill="#ef4444" stroke="#ffffff" stroke-width="2"><title>${escapeXml(
          mk.label
        )}</title></circle>`
      );
    }
  });

  if (
    typeof options?.playheadSec === 'number' &&
    options.playheadSec >= model.windowStartSec &&
    options.playheadSec <= model.windowEndSec
  ) {
    const px = timeToX(options.playheadSec);
    parts.push(
      `<line x1="${px.toFixed(1)}" y1="${padTop}" x2="${px.toFixed(1)}" y2="${
        padTop + plotH
      }" stroke="#f59e0b" stroke-width="2" stroke-dasharray="4,2"/>`
    );
  }

  parts.push(`</g>`);
  parts.push(
    `<text x="${width - padRight}" y="${height - 10}" text-anchor="end" font-size="10" fill="${textSub}">Generated by TransitCanvas · Marey Train Diagram</text>`,
    `</svg>`
  );

  return parts.join('\n');
}
