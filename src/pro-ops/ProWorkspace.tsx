import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { message } from 'antd';
import { Line, MapSettings, Section, Station } from '../types';
import { MapGraph } from '../lib/graphOps';
import { CanvasOverlayRenderContext } from '../components/Canvas';
import ElasticCapsuleTabs from '../components/ElasticCapsuleTabs';
import { isAndroidClient, saveAndroidExport } from '../lib/androidClient';
import { hasDesktopBridge, saveDesktopExport } from '../lib/desktopClient';
import { sanitizeProjectFilename } from '../lib/projectFile';
import { createId } from '../utils/id';
import ProCanvasOverlay from './ProCanvasOverlay';
import ProNumberInput from './ProNumberInput';
import ProBottomDock from './ProBottomDock';
import { TransitTrackGlyph } from '../components/TransitLoader';
import ServicesPanel from './ServicesPanel';
import SpecsPanel from './SpecsPanel';
import ConnectionsPanel from './ConnectionsPanel';
import ServicePatternModals, { ServicePatternModalsHandle } from './ServicePatternModals';
import RidershipPanel from './RidershipPanel';
import {
  buildRidershipCsv,
  clearRidershipBaseline,
  computeRidershipDiff,
  createRidershipBaselineSnapshot,
  loadRidershipBaseline,
  NetworkRidershipResult,
  resolveRidershipConfig,
  RidershipBaselineSnapshot,
  saveRidershipBaseline,
  solveNetworkRidership
} from './ridership';
import {
  createRidershipWorkerClient,
  isRidershipWorkerSupported,
  RidershipWorkerHandle
} from './ridershipWorkerClient';
import { buildRidershipReportSvg } from './ridershipExport';
import {
  getDemandZoneKindLabel,
  getRidershipScenarioLabel,
  ProLanguage
} from './i18n';
import {
  calibrateMetersPerUnitBetweenPoints,
  computeNetworkMileageSummary
} from './distance';
import { ServiceKinematicsResult, solveServiceKinematics } from './kinematics';
import {
  buildOrderedLineSteps,
  createLineAllStopPattern,
  createLineExpressPattern,
  createMissingLocalPatternsForNetwork,
  findLinesMissingLocalPattern,
  listLineRouteVariants,
  reconcileProOps
} from './reconcile';
import {
  buildCorridorDiagramModel,
  buildServiceDiagramSvg,
  rasterizeSvgToPngBlob
} from './corridorDiagram';
import {
  autoResolveCorridorConflicts,
  buildMareyDiagramModel,
  buildMareyDiagramSvg,
  computeLiveTrainSnapshots,
  createSharedTrackChecker,
  recommendOptimalPhaseOffset,
  solveNetworkTimetable
} from './timetable';
import {
  reverseServiceSegments,
  toggleSegmentStopAtStep
} from './throughService';
import {
  applyStationType,
  applyTurnbackMode,
  cloneProOpsDocument,
  createEmptyProOpsDocument,
  DEFAULT_PRO_TIMETABLE_CONFIG,
  DEFAULT_STATION_TYPE,
  LEGACY_PASSING_STATION_TYPE,
  MAX_PRO_OPS_SERVICE_PATTERNS,
  normalizeProOpsDocument,
  ProDemandZone,
  ProDemandZoneKind,
  ProOpsDocument,
  ProRidershipConfig,
  ProRidershipOverlayMode,
  ProRouteStep,
  ProServicePattern,
  ProServiceSegment,
  ProStationRole,
  ProStationType,
  ProTurnbackMode,
  STATION_TYPE_TEMPLATES,
  stationCanOvertake
} from './types';
import './proOps.css';

export interface ProCanvasBridge {
  onReadOnlyStationClick: (station: Station) => void;
  onReadOnlySectionClick: (section: Section) => void;
  onReadOnlyStageClick?: (point: { x: number; y: number; lng?: number; lat?: number }) => void;
  renderStageOverlay: (ctx: CanvasOverlayRenderContext) => React.ReactNode;
}

export interface ProUndoBridge {
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
}

export interface ProWorkspaceProps {
  lines: Line[];
  stations: Station[];
  sections: Section[];
  mapSettings: MapSettings;
  mapDisplayName: string;
  language?: ProLanguage;
  initialProOps: ProOpsDocument | null;
  loadStatus?: 'ready' | 'loading' | 'error';
  loadError?: string | null;
  onRetryLoad?: () => void;
  isMobileCompact: boolean;
  siderHost: HTMLElement | null;
  stageHost: HTMLElement | null;
  dockHost: HTMLElement | null;
  onProOpsChange: (next: ProOpsDocument) => void;
  onExitProMode: () => void;
  onBindCanvasBridge: (bridge: ProCanvasBridge | null) => void;
  onBindUndoBridge: (bridge: ProUndoBridge | null) => void;
  maxPatterns?: number | null;
  maxExpressPatterns?: number | null;
  allowFullRidership?: boolean;
  onRequireUpgrade?: (reason: string) => void;
}

const MAX_PRO_HISTORY = 40;
const PLAYBACK_SPEEDS = [5, 15, 30] as const;

const ProWorkspace: React.FC<ProWorkspaceProps> = ({
  lines,
  stations,
  sections,
  mapSettings,
  mapDisplayName,
  language = 'zh-CN',
  initialProOps,
  loadStatus = 'ready',
  loadError = null,
  onRetryLoad,
  isMobileCompact,
  siderHost,
  stageHost,
  dockHost,
  onProOpsChange,
  onExitProMode,
  onBindCanvasBridge,
  onBindUndoBridge,
  maxPatterns = null,
  maxExpressPatterns = null,
  allowFullRidership = true,
  onRequireUpgrade
}) => {
  const isEn = language === 'en-US';
  const isLoadLocked = loadStatus === 'loading' || loadStatus === 'error';
  const loadLockedRef = useRef(isLoadLocked);
  loadLockedRef.current = isLoadLocked;
  const graph: MapGraph = useMemo(() => ({ lines, stations, sections }), [lines, stations, sections]);
  const isGeoMode = mapSettings.baseMap.mode === 'amap';

  const [doc, setDoc] = useState<ProOpsDocument>(() => {
    const normalized = normalizeProOpsDocument(initialProOps) || createEmptyProOpsDocument();
    return reconcileProOps({ lines, stations, sections }, normalized).proOps;
  });

  const lastInitialRef = useRef<ProOpsDocument | null>(initialProOps);
  useEffect(() => {
    if (initialProOps !== lastInitialRef.current) {
      lastInitialRef.current = initialProOps;
      const normalized = normalizeProOpsDocument(initialProOps) || createEmptyProOpsDocument();
      const reconciled = reconcileProOps(graph, normalized);
      setDoc(reconciled.proOps);
      pastRef.current = [];
      futureRef.current = [];
      setHistoryTick((t) => t + 1);
    }
  }, [initialProOps, graph]);

  const docRef = useRef<ProOpsDocument>(doc);
  docRef.current = doc;
  const pastRef = useRef<ProOpsDocument[]>([]);
  const futureRef = useRef<ProOpsDocument[]>([]);
  const [, setHistoryTick] = useState(0);

  const commitDoc = useCallback(
    (updater: ProOpsDocument | ((prev: ProOpsDocument) => ProOpsDocument), recordHistory = true) => {
      if (loadLockedRef.current) {
        message.warning(
          isEn
            ? 'Pro Ops data is still loading or failed to load. Editing is temporarily locked to protect your cloud plan.'
            : '正在读取或未能读取云端专业运营方案，为避免覆盖已有交路，当前暂不支持修改'
        );
        return;
      }
      const prev = docRef.current;
      const rawNext = typeof updater === 'function' ? updater(prev) : updater;
      if (rawNext.servicePatterns.length > MAX_PRO_OPS_SERVICE_PATTERNS) {
        message.warning(
          isEn
            ? `Each project can store up to ${MAX_PRO_OPS_SERVICE_PATTERNS} service patterns. Please remove unused patterns first.`
            : `每份工程最多保存 ${MAX_PRO_OPS_SERVICE_PATTERNS} 条运营交路，请先删减后再新增`
        );
        return;
      }
      const reconciled = reconcileProOps(graph, rawNext).proOps;
      if (recordHistory) {
        pastRef.current = [...pastRef.current.slice(-(MAX_PRO_HISTORY - 1)), cloneProOpsDocument(prev)];
        futureRef.current = [];
        setHistoryTick((t) => t + 1);
      }
      docRef.current = reconciled;
      setDoc(reconciled);
      lastInitialRef.current = reconciled;
      onProOpsChange(reconciled);
    },
    [graph, isEn, onProOpsChange]
  );

  const handleProUndo = useCallback(() => {
    if (loadLockedRef.current) return;
    if (pastRef.current.length === 0) return;
    const previous = pastRef.current[pastRef.current.length - 1];
    pastRef.current = pastRef.current.slice(0, -1);
    futureRef.current = [cloneProOpsDocument(docRef.current), ...futureRef.current.slice(0, MAX_PRO_HISTORY - 1)];
    const reconciled = reconcileProOps(graph, previous).proOps;
    docRef.current = reconciled;
    setDoc(reconciled);
    lastInitialRef.current = reconciled;
    onProOpsChange(reconciled);
    setHistoryTick((t) => t + 1);
  }, [graph, onProOpsChange]);

  const handleProRedo = useCallback(() => {
    if (loadLockedRef.current) return;
    if (futureRef.current.length === 0) return;
    const next = futureRef.current[0];
    futureRef.current = futureRef.current.slice(1);
    pastRef.current = [...pastRef.current.slice(-(MAX_PRO_HISTORY - 1)), cloneProOpsDocument(docRef.current)];
    const reconciled = reconcileProOps(graph, next).proOps;
    docRef.current = reconciled;
    setDoc(reconciled);
    lastInitialRef.current = reconciled;
    onProOpsChange(reconciled);
    setHistoryTick((t) => t + 1);
  }, [graph, onProOpsChange]);

  // 撤销桥交给 App：undo/redo 经 ref 转发保持引用稳定，只有可撤销/可重做状态变化时才重新绑定。
  // 若每次渲染都绑定，会 setState 到 App → App 重渲染本组件 → 再次绑定，形成死循环。
  const proUndoRef = useRef(handleProUndo);
  proUndoRef.current = handleProUndo;
  const proRedoRef = useRef(handleProRedo);
  proRedoRef.current = handleProRedo;
  const bridgeUndo = useCallback(() => proUndoRef.current(), []);
  const bridgeRedo = useCallback(() => proRedoRef.current(), []);
  // 历史栈变化时都会 setHistoryTick 触发重渲染，所以渲染期读取 ref 长度是最新的
  const canProUndo = pastRef.current.length > 0;
  const canProRedo = futureRef.current.length > 0;
  useEffect(() => {
    onBindUndoBridge({ canUndo: canProUndo, canRedo: canProRedo, undo: bridgeUndo, redo: bridgeRedo });
    return () => onBindUndoBridge(null);
  }, [onBindUndoBridge, canProUndo, canProRedo, bridgeUndo, bridgeRedo]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) handleProRedo();
        else handleProUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        e.stopPropagation();
        handleProRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [handleProUndo, handleProRedo]);

  const reconciledState = useMemo(() => reconcileProOps(graph, doc), [graph, doc]);
  const validations = reconciledState.validations;

  const mileageSummary = useMemo(
    () => computeNetworkMileageSummary(graph, reconciledState.proOps, isGeoMode),
    [graph, reconciledState.proOps, isGeoMode]
  );

  const kinematicsMap = useMemo(() => {
    const res: Record<string, ServiceKinematicsResult> = {};
    reconciledState.proOps.servicePatterns.forEach((p) => {
      const val = validations[p.id] || {
        patternId: p.id,
        status: 'broken',
        issues: [],
        healedSplitCount: 0
      };
      res[p.id] = solveServiceKinematics(graph, reconciledState.proOps, p, val, isGeoMode);
    });
    return res;
  }, [graph, reconciledState.proOps, validations, isGeoMode]);

  // Phase 2 全网运行时刻表、越行待避与追踪间隔冲突求解
  const timetableResult = useMemo(
    () =>
      solveNetworkTimetable({
        graph,
        proOps: reconciledState.proOps,
        validations,
        kinematicsMap,
        isGeoMode
      }),
    [graph, reconciledState.proOps, validations, kinematicsMap, isGeoMode]
  );

  const [activeTab, setActiveTab] = useState<'services' | 'scale' | 'connections' | 'ridership'>('services');
  const [ridershipOverlayMode, setRidershipOverlayMode] = useState<ProRidershipOverlayMode>('off');
  const [ridershipFocusStationId, setRidershipFocusStationId] = useState<string | null>(null);
  const [demandBrushKind, setDemandBrushKind] = useState<ProDemandZoneKind | 'off'>('off');
  const [demandBrushRadius, setDemandBrushRadius] = useState<number>(() => {
    if (stations.length < 2) return 220;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    stations.forEach((s) => {
      if (s.x < minX) minX = s.x;
      if (s.x > maxX) maxX = s.x;
      if (s.y < minY) minY = s.y;
      if (s.y > maxY) maxY = s.y;
    });
    const span = Math.hypot(maxX - minX, maxY - minY);
    return Math.max(100, Math.min(900, Math.round((span * 0.085) / 20) * 20));
  });
  const [demandBrushStrength, setDemandBrushStrength] = useState<number>(1.5);
  const baselineStorageKey = useMemo(() => {
    const cleanName = (mapDisplayName || 'draft').trim() || 'draft';
    return `${cleanName}::${lines[0]?.id || 'net'}`;
  }, [mapDisplayName, lines]);
  const [ridershipBaseline, setRidershipBaseline] = useState<RidershipBaselineSnapshot | null>(() =>
    loadRidershipBaseline(`${(mapDisplayName || 'draft').trim() || 'draft'}::${lines[0]?.id || 'net'}`)
  );
  const [isExportingRidershipImg, setIsExportingRidershipImg] = useState(false);
  const [targetLineId, setTargetLineId] = useState<string>(() => lines[0]?.id || '');
  const [targetVariantKey, setTargetVariantKey] = useState<string>('');
  const [selectedPatternId, setSelectedPatternId] = useState<string | null>(
    () => doc.servicePatterns[0]?.id || null
  );
  const [selectedStationId, setSelectedStationId] = useState<string | null>(null);
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);

  const [rulerMode, setRulerMode] = useState(false);
  const [rulerStations, setRulerStations] = useState<Station[]>([]);
  const [rulerKmVal, setRulerKmVal] = useState<number>(2);

  // 底部双视图面板（导乘图 vs 斜线运行图）与拖拽高度状态
  const [bottomView, setBottomView] = useState<'strip' | 'marey'>('strip');
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [dockHeightPx, setDockHeightPx] = useState<number>(268);
  const [axisMode, setAxisMode] = useState<'line' | 'pattern'>('line');
  const [corridorLineId, setCorridorLineId] = useState<string>(() => lines[0]?.id || '');
  const [mareySubCorridorId, setMareySubCorridorId] = useState<string>('');
  const [mareyDirection, setMareyDirection] = useState<'both' | 'up' | 'down'>('both');
  const [mareyZoomX, setMareyZoomX] = useState<number>(1);

  // Phase 2 动态列车仿真回放时钟状态
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeedIdx, setPlaybackSpeedIdx] = useState<number>(1); // 默认 15x
  const [simTimeSec, setSimTimeSec] = useState<number>(
    () => (doc.timetableConfig?.windowStartMin ?? DEFAULT_PRO_TIMETABLE_CONFIG.windowStartMin) * 60 + 600
  );
  const [showTrainsWhenPaused, setShowTrainsWhenPaused] = useState(false);

  const playbackSpeed = PLAYBACK_SPEEDS[playbackSpeedIdx];

  useEffect(() => {
    setSimTimeSec((prev) => {
      if (prev < timetableResult.windowStartSec || prev > timetableResult.windowEndSec) {
        return timetableResult.windowStartSec + 300;
      }
      return prev;
    });
  }, [timetableResult.windowStartSec, timetableResult.windowEndSec]);

  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dtSec = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      setSimTimeSec((prev) => {
        const next = prev + dtSec * playbackSpeed;
        return next > timetableResult.windowEndSec ? timetableResult.windowStartSec : next;
      });
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, playbackSpeed, timetableResult.windowStartSec, timetableResult.windowEndSec]);

  const liveTrainSnapshots = useMemo(() => {
    if (!isPlaying && !showTrainsWhenPaused && bottomView !== 'marey') return [];
    return computeLiveTrainSnapshots(timetableResult.trains, simTimeSec);
  }, [isPlaying, showTrainsWhenPaused, bottomView, timetableResult.trains, simTimeSec]);

  const serviceModalsRef = useRef<ServicePatternModalsHandle>(null);

  const lineVariants = useMemo(
    () => (targetLineId ? listLineRouteVariants(graph, targetLineId) : []),
    [graph, targetLineId]
  );

  useEffect(() => {
    if (!lines.some((l) => l.id === targetLineId)) {
      setTargetLineId(lines[0]?.id || '');
    }
    if (!lines.some((l) => l.id === corridorLineId)) {
      setCorridorLineId(lines[0]?.id || '');
    }
  }, [lines, targetLineId, corridorLineId]);

  useEffect(() => {
    if (!lineVariants.some((v) => v.key === targetVariantKey)) {
      setTargetVariantKey(lineVariants[0]?.key || '');
    }
  }, [lineVariants, targetVariantKey]);

  useEffect(() => {
    if (
      selectedPatternId &&
      !reconciledState.proOps.servicePatterns.some((p) => p.id === selectedPatternId)
    ) {
      setSelectedPatternId(reconciledState.proOps.servicePatterns[0]?.id || null);
    } else if (!selectedPatternId && reconciledState.proOps.servicePatterns.length > 0) {
      setSelectedPatternId(reconciledState.proOps.servicePatterns[0].id);
    }
  }, [reconciledState.proOps.servicePatterns, selectedPatternId]);

  const activePattern = useMemo(
    () => reconciledState.proOps.servicePatterns.find((p) => p.id === selectedPatternId) || null,
    [reconciledState.proOps.servicePatterns, selectedPatternId]
  );

  // 客流预测求解器：
  // 1. 仅在打开「客流」页签或开启画布热力叠层时按需运行（零后台开销）；
  // 2. 内置 8 槽 LRU 缓存：同一线网在早高峰 / 晚高峰 / 全天平峰之间反复切换 0ms 秒出；
  // 3. 大线网（>=120 站）首次命中未缓存参数时，先保留上帧结果让弹性胶囊与滑块 60fps 滑完（~190ms），
  //    再异步运行求解并写入缓存，彻底消除点击卡顿与胶囊回弹。
  const shouldComputeRidership = activeTab === 'ridership' || ridershipOverlayMode !== 'off';
  const ridershipSolveInputs = useMemo(
    () => ({
      graph,
      proOps: reconciledState.proOps,
      mapSettings,
      validations,
      kinematicsMap,
      timetable: timetableResult,
      isGeoMode
    }),
    [graph, reconciledState.proOps, mapSettings, validations, kinematicsMap, timetableResult, isGeoMode]
  );

  const ridershipCacheRef = useRef<
    Array<{
      graph: MapGraph;
      mapSettings: MapSettings;
      validations: typeof validations;
      kinematicsMap: typeof kinematicsMap;
      timetable: typeof timetableResult;
      isGeoMode: boolean;
      stationProfiles: ProOpsDocument['stationProfiles'];
      lineSpecs: ProOpsDocument['lineSpecs'];
      scaleConfig: ProOpsDocument['scaleConfig'];
      servicePatterns: ProOpsDocument['servicePatterns'];
      trackConnections: ProOpsDocument['trackConnections'];
      sectionOverrides: ProOpsDocument['sectionOverrides'];
      configKey: string;
      result: NetworkRidershipResult;
    }>
  >([]);

  const ridershipConfigKey = useMemo(
    () => JSON.stringify(resolveRidershipConfig(reconciledState.proOps)),
    [reconciledState.proOps]
  );

  const lookupCachedRidership = useCallback(
    (inputs: typeof ridershipSolveInputs, cfgKey: string): NetworkRidershipResult | null => {
      const cache = ridershipCacheRef.current;
      const p = inputs.proOps;
      const hitIdx = cache.findIndex(
        (entry) =>
          entry.configKey === cfgKey &&
          entry.graph === inputs.graph &&
          entry.mapSettings === inputs.mapSettings &&
          entry.validations === inputs.validations &&
          entry.kinematicsMap === inputs.kinematicsMap &&
          entry.timetable === inputs.timetable &&
          entry.isGeoMode === inputs.isGeoMode &&
          entry.stationProfiles === p.stationProfiles &&
          entry.lineSpecs === p.lineSpecs &&
          entry.scaleConfig === p.scaleConfig &&
          entry.servicePatterns === p.servicePatterns &&
          entry.trackConnections === p.trackConnections &&
          entry.sectionOverrides === p.sectionOverrides
      );
      if (hitIdx < 0) return null;
      const [hit] = cache.splice(hitIdx, 1);
      cache.unshift(hit);
      return hit.result;
    },
    []
  );

  const storeCachedRidership = useCallback(
    (inputs: typeof ridershipSolveInputs, cfgKey: string, result: NetworkRidershipResult) => {
      const cache = ridershipCacheRef.current;
      const p = inputs.proOps;
      cache.unshift({
        graph: inputs.graph,
        mapSettings: inputs.mapSettings,
        validations: inputs.validations,
        kinematicsMap: inputs.kinematicsMap,
        timetable: inputs.timetable,
        isGeoMode: inputs.isGeoMode,
        stationProfiles: p.stationProfiles,
        lineSpecs: p.lineSpecs,
        scaleConfig: p.scaleConfig,
        servicePatterns: p.servicePatterns,
        trackConnections: p.trackConnections,
        sectionOverrides: p.sectionOverrides,
        configKey: cfgKey,
        result
      });
      if (cache.length > 8) cache.length = 8;
    },
    []
  );

  const lastRidershipResultRef = useRef<NetworkRidershipResult | null>(null);
  const ridershipWorkerRef = useRef<RidershipWorkerHandle | null>(null);
  const [, setRidershipSolveTick] = useState(0);

  useEffect(() => {
    return () => {
      ridershipWorkerRef.current?.dispose();
      ridershipWorkerRef.current = null;
    };
  }, []);

  const canUseRidershipWorker = isRidershipWorkerSupported();
  const isLargeRidershipGraph = stations.length >= 120;
  let ridershipResult: NetworkRidershipResult | null = null;
  let isRidershipComputing = false;

  if (shouldComputeRidership) {
    const hit = lookupCachedRidership(ridershipSolveInputs, ridershipConfigKey);
    if (hit) {
      ridershipResult = hit;
      lastRidershipResultRef.current = hit;
    } else if (!isLargeRidershipGraph || (!canUseRidershipWorker && !lastRidershipResultRef.current)) {
      // 小线网（<120 站）或无 Worker 环境首次打开时同步求解并立即入缓存
      const solved = solveNetworkRidership(ridershipSolveInputs);
      storeCachedRidership(ridershipSolveInputs, ridershipConfigKey, solved);
      ridershipResult = solved;
      lastRidershipResultRef.current = solved;
    } else {
      // 大线网（>=120 站，含首次打开无缓存与切时段/调参）：交由 Web Worker 后台求解，保持画布平移缩放与取消操作流畅
      ridershipResult = lastRidershipResultRef.current;
      isRidershipComputing = true;
    }
  }

  const handleCancelRidershipCompute = useCallback(() => {
    ridershipWorkerRef.current?.cancel();
    setRidershipOverlayMode('off');
    setActiveTab('services');
  }, []);

  useEffect(() => {
    if (!shouldComputeRidership) {
      ridershipWorkerRef.current?.cancel();
      return;
    }
    if (!isRidershipComputing) return;

    let cancelled = false;
    const isInitialSolve = !lastRidershipResultRef.current;
    const debounceMs = canUseRidershipWorker ? (isInitialSolve ? 0 : 160) : 190;

    const finishWithResult = (solved: NetworkRidershipResult, fromCache: boolean) => {
      if (cancelled) return;
      if (!fromCache) storeCachedRidership(ridershipSolveInputs, ridershipConfigKey, solved);
      lastRidershipResultRef.current = solved;
      setRidershipSolveTick((t) => t + 1);
    };

    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const hit = lookupCachedRidership(ridershipSolveInputs, ridershipConfigKey);
      if (hit) {
        finishWithResult(hit, true);
        return;
      }

      if (canUseRidershipWorker) {
        try {
          if (!ridershipWorkerRef.current) {
            ridershipWorkerRef.current = createRidershipWorkerClient();
          }
          const client = ridershipWorkerRef.current;
          if (client) {
            client
              .solve(ridershipSolveInputs)
              .then((solved) => finishWithResult(solved, false))
              .catch((err: Error) => {
                if (cancelled) return;
                if (err.message === 'RIDERSHIP_CANCELLED' || err.message === 'RIDERSHIP_SUPERSEDED') {
                  return;
                }
                // Worker 异常（如受限环境 CSP 拦截）时优雅降级回主线程求解
                const fallback = solveNetworkRidership(ridershipSolveInputs);
                finishWithResult(fallback, false);
              });
            return;
          }
        } catch {
          // 降级到主线程兜底求解
        }
      }

      const solved = solveNetworkRidership(ridershipSolveInputs);
      finishWithResult(solved, false);
    }, debounceMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    shouldComputeRidership,
    isRidershipComputing,
    canUseRidershipWorker,
    ridershipSolveInputs,
    ridershipConfigKey,
    lookupCachedRidership,
    storeCachedRidership
  ]);

  useEffect(() => {
    if (ridershipFocusStationId && !stations.some((s) => s.id === ridershipFocusStationId)) {
      setRidershipFocusStationId(null);
    }
  }, [stations, ridershipFocusStationId]);

  const handleTabChange = useCallback(
    (nextTab: 'services' | 'scale' | 'connections' | 'ridership') => {
      setActiveTab(nextTab);
      if (nextTab === 'ridership' && ridershipOverlayMode === 'off') {
        setRidershipOverlayMode('load_factor');
      }
    },
    [ridershipOverlayMode]
  );

  const handleUpdateRidershipConfig = useCallback(
    (patch: Partial<ProRidershipConfig>) => {
      commitDoc((prev) => {
        const cur = resolveRidershipConfig(prev);
        return {
          ...prev,
          ridershipConfig: { ...cur, ...patch }
        };
      });
    },
    [commitDoc]
  );

  const handleUpdateStationDemand = useCallback(
    (
      stationId: string,
      patch: {
        stationRole?: ProStationRole;
        productionWeight?: number | null;
        attractionWeight?: number | null;
      }
    ) => {
      commitDoc((prev) => {
        const cur = { ...(prev.stationProfiles[stationId] || {}) };
        if (patch.stationRole !== undefined) {
          if (patch.stationRole === 'auto') delete cur.stationRole;
          else cur.stationRole = patch.stationRole;
        }
        if (patch.productionWeight !== undefined) {
          if (patch.productionWeight === null) delete cur.productionWeight;
          else cur.productionWeight = Math.max(0, Math.min(500, Math.round(patch.productionWeight)));
        }
        if (patch.attractionWeight !== undefined) {
          if (patch.attractionWeight === null) delete cur.attractionWeight;
          else cur.attractionWeight = Math.max(0, Math.min(500, Math.round(patch.attractionWeight)));
        }
        const nextProfiles = { ...prev.stationProfiles };
        if (Object.keys(cur).length === 0) delete nextProfiles[stationId];
        else nextProfiles[stationId] = cur;
        return { ...prev, stationProfiles: nextProfiles };
      });
    },
    [commitDoc]
  );

  const handleResetAllStationRoles = useCallback(() => {
    commitDoc((prev) => {
      const nextProfiles: ProOpsDocument['stationProfiles'] = {};
      Object.entries(prev.stationProfiles).forEach(([sid, prof]) => {
        const { stationRole: _r, productionWeight: _p, attractionWeight: _a, ...rest } = prof;
        void _r;
        void _p;
        void _a;
        if (Object.keys(rest).length > 0) nextProfiles[sid] = rest;
      });
      return { ...prev, stationProfiles: nextProfiles };
    });
    message.success(isEn ? 'Reset all station demand roles to auto' : '已重置全部车站客流角色为自动推断');
  }, [commitDoc, isEn]);

  const ridershipDiff = useMemo(() => {
    if (!ridershipBaseline || !ridershipResult) return null;
    return computeRidershipDiff(ridershipBaseline, ridershipResult);
  }, [ridershipBaseline, ridershipResult]);

  useEffect(() => {
    setRidershipBaseline(loadRidershipBaseline(baselineStorageKey));
  }, [baselineStorageKey]);

  const placeDemandZoneAt = useCallback(
    (pt: { x: number; y: number; lng?: number; lat?: number }) => {
      if (demandBrushKind === 'off') return;
      commitDoc((prev) => {
        const cur = resolveRidershipConfig(prev);
        const existing = cur.demandZones || [];
        const seq = existing.filter((z) => z.kind === demandBrushKind).length + 1;
        const prefix =
          demandBrushKind === 'employment'
            ? isEn
              ? 'CBD'
              : '就业区'
            : demandBrushKind === 'hub'
              ? isEn
                ? 'Hub'
                : '枢纽核'
              : isEn
                ? 'Res'
                : '居住区';
        const nextZone: ProDemandZone = {
          id: `dz_${createId()}`,
          name: `${prefix} ${seq}`,
          kind: demandBrushKind,
          x: Math.round(pt.x * 10) / 10,
          y: Math.round(pt.y * 10) / 10,
          ...(typeof pt.lng === 'number' && typeof pt.lat === 'number' ? { lng: pt.lng, lat: pt.lat } : {}),
          radius: demandBrushRadius,
          strength: demandBrushStrength
        };
        return {
          ...prev,
          ridershipConfig: {
            ...cur,
            demandZones: [...existing.slice(-59), nextZone]
          }
        };
      });
    },
    [demandBrushKind, demandBrushRadius, demandBrushStrength, commitDoc, isEn]
  );

  const handleUpdateDemandZone = useCallback(
    (zoneId: string, patch: Partial<ProDemandZone>) => {
      commitDoc((prev) => {
        const cur = resolveRidershipConfig(prev);
        const nextZones = (cur.demandZones || []).map((z) => (z.id === zoneId ? { ...z, ...patch } : z));
        return { ...prev, ridershipConfig: { ...cur, demandZones: nextZones } };
      });
    },
    [commitDoc]
  );

  const handleDeleteDemandZone = useCallback(
    (zoneId: string) => {
      commitDoc((prev) => {
        const cur = resolveRidershipConfig(prev);
        const nextZones = (cur.demandZones || []).filter((z) => z.id !== zoneId);
        return {
          ...prev,
          ridershipConfig: {
            ...cur,
            ...(nextZones.length > 0 ? { demandZones: nextZones } : { demandZones: undefined })
          }
        };
      });
    },
    [commitDoc]
  );

  const handleClearDemandZones = useCallback(() => {
    commitDoc((prev) => {
      const cur = resolveRidershipConfig(prev);
      const { demandZones: _dz, ...rest } = cur;
      void _dz;
      return { ...prev, ridershipConfig: rest };
    });
    message.success(isEn ? 'Cleared all demand zones' : '已清空全部区域热力分区');
  }, [commitDoc, isEn]);

  const handleSaveRidershipBaseline = useCallback(() => {
    if (!ridershipResult) return;
    const label = isEn
      ? `Plan A (${getRidershipScenarioLabel(ridershipResult.config.scenario, language)})`
      : `方案 A（${getRidershipScenarioLabel(ridershipResult.config.scenario, language)}）`;
    const snap = createRidershipBaselineSnapshot(ridershipResult, label);
    saveRidershipBaseline(baselineStorageKey, snap);
    setRidershipBaseline(snap);
    message.success(
      isEn
        ? 'Baseline A saved — edit schedule, paint demand zones, or draw new lines in Studio to compare!'
        : '已保存基准方案 A：修改排图、涂热力区或返回绘制新线后，随时切回查看 A/B 减压对比！'
    );
  }, [ridershipResult, baselineStorageKey, isEn, language]);

  const handleClearRidershipBaseline = useCallback(() => {
    clearRidershipBaseline(baselineStorageKey);
    setRidershipBaseline(null);
    if (ridershipOverlayMode === 'ab_diff') {
      setRidershipOverlayMode('load_factor');
    }
    message.info(isEn ? 'Baseline A cleared' : '已清除基准方案 A');
  }, [baselineStorageKey, ridershipOverlayMode, isEn]);

  const triggerDownloadBlob = useCallback(
    async (blob: Blob, filename: string, okMsg: string) => {
      if (isAndroidClient) {
        await saveAndroidExport(blob, filename);
        message.success(okMsg);
        return;
      }
      if (hasDesktopBridge()) {
        const saved = await saveDesktopExport(blob, filename);
        if (saved) message.success(okMsg);
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      message.success(okMsg);
    },
    []
  );

  const handleExportRidershipCsv = useCallback(async () => {
    if (!ridershipResult) return;
    const csv = buildRidershipCsv(ridershipResult, language);
    const filename = `${sanitizeProjectFilename(mapDisplayName || 'transit')}_ridership_${ridershipResult.config.scenario}.csv`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    await triggerDownloadBlob(blob, filename, isEn ? 'Ridership CSV exported' : '客流报表 CSV 已导出');
  }, [ridershipResult, language, mapDisplayName, isEn, triggerDownloadBlob]);

  const handleExportRidershipSvg = useCallback(async () => {
    if (!ridershipResult) return;
    const svg = buildRidershipReportSvg({
      graph,
      mapSettings,
      title: mapDisplayName || (isEn ? 'Transit Ridership Forecast' : '轨道交通客流预测'),
      result: ridershipResult,
      overlayMode: ridershipOverlayMode,
      diffResult: ridershipDiff,
      focusStationId: ridershipFocusStationId,
      language
    });
    const filename = `${sanitizeProjectFilename(mapDisplayName || 'transit')}_ridership_${ridershipOverlayMode === 'off' ? 'load_factor' : ridershipOverlayMode}.svg`;
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    await triggerDownloadBlob(blob, filename, isEn ? 'Ridership SVG exported' : '高清客流热力图 SVG 已导出');
  }, [
    ridershipResult,
    graph,
    mapSettings,
    mapDisplayName,
    ridershipOverlayMode,
    ridershipDiff,
    ridershipFocusStationId,
    language,
    isEn,
    triggerDownloadBlob
  ]);

  const handleExportRidershipPng = useCallback(async () => {
    if (!ridershipResult || isExportingRidershipImg) return;
    setIsExportingRidershipImg(true);
    try {
      const svg = buildRidershipReportSvg({
        graph,
        mapSettings,
        title: mapDisplayName || (isEn ? 'Transit Ridership Forecast' : '轨道交通客流预测'),
        result: ridershipResult,
        overlayMode: ridershipOverlayMode,
        diffResult: ridershipDiff,
        focusStationId: ridershipFocusStationId,
        language,
        width: 2400,
        height: 1500
      });
      const blob = await rasterizeSvgToPngBlob(svg, 1);
      const filename = `${sanitizeProjectFilename(mapDisplayName || 'transit')}_ridership_${ridershipOverlayMode === 'off' ? 'load_factor' : ridershipOverlayMode}.png`;
      await triggerDownloadBlob(blob, filename, isEn ? 'HD Ridership PNG exported' : '高清客流热力图 PNG 已导出');
    } catch {
      message.error(isEn ? 'Failed to rasterize PNG, please try SVG export' : 'PNG 栅格化失败，可先导出矢量 SVG');
    } finally {
      setIsExportingRidershipImg(false);
    }
  }, [
    ridershipResult,
    isExportingRidershipImg,
    graph,
    mapSettings,
    mapDisplayName,
    ridershipOverlayMode,
    ridershipDiff,
    ridershipFocusStationId,
    language,
    isEn,
    triggerDownloadBlob
  ]);

  const handleStageClickOnCanvas = useCallback(
    (pt: { x: number; y: number; lng?: number; lat?: number }) => {
      if (rulerMode) return;
      if (demandBrushKind !== 'off') {
        placeDemandZoneAt(pt);
      }
    },
    [rulerMode, demandBrushKind, placeDemandZoneAt]
  );

  const handleStationClickOnCanvas = useCallback(
    (station: Station) => {
      if (rulerMode) {
        setRulerStations((prev) => {
          if (prev.length === 0) return [station];
          if (prev.length === 1) {
            if (prev[0].id === station.id) return prev;
            return [prev[0], station];
          }
          return [station];
        });
        return;
      }
      if (demandBrushKind !== 'off') {
        placeDemandZoneAt({
          x: station.x,
          y: station.y,
          ...(typeof station.lng === 'number' && typeof station.lat === 'number'
            ? { lng: station.lng, lat: station.lat }
            : {})
        });
        return;
      }
      if (activeTab === 'ridership') {
        setRidershipFocusStationId(station.id);
        setSelectedStationId(station.id);
        setSelectedSectionId(null);
        return;
      }
      setSelectedStationId(station.id);
      setSelectedSectionId(null);
      if (ridershipOverlayMode !== 'off') {
        setRidershipFocusStationId(station.id);
      }
      if (!isMobileCompact) {
        setActiveTab('scale');
      }
    },
    [rulerMode, demandBrushKind, placeDemandZoneAt, activeTab, ridershipOverlayMode, isMobileCompact]
  );

  const handleSectionClickOnCanvas = useCallback(
    (section: Section) => {
      if (rulerMode || demandBrushKind !== 'off') return;
      setSelectedSectionId(section.id);
      setSelectedStationId(null);
      if (activeTab === 'ridership') {
        setRidershipFocusStationId(section.startStationId);
        return;
      }
      if (!isMobileCompact) {
        setActiveTab('scale');
      }
    },
    [rulerMode, demandBrushKind, activeTab, isMobileCompact]
  );

  const renderStageOverlay = useCallback(
    (ctx: CanvasOverlayRenderContext) => (
      <ProCanvasOverlay
        ctx={ctx}
        lines={lines}
        sections={sections}
        stations={stations}
        proOps={reconciledState.proOps}
        language={language}
        activePattern={activePattern}
        activeValidation={activePattern ? validations[activePattern.id] : null}
        activeKinematics={activePattern ? kinematicsMap[activePattern.id] : null}
        selectedStationId={selectedStationId}
        selectedSectionId={selectedSectionId}
        rulerPoints={rulerStations}
        liveTrains={liveTrainSnapshots}
        amapZoom={mapSettings.baseMap.amap?.zoom ?? 12}
        ridershipResult={ridershipResult}
        ridershipOverlayMode={ridershipOverlayMode}
        ridershipFocusStationId={ridershipFocusStationId}
        ridershipDiff={ridershipDiff}
        showDemandZones={demandBrushKind !== 'off' || activeTab === 'ridership'}
      />
    ),
    [
      lines,
      sections,
      stations,
      reconciledState.proOps,
      language,
      activePattern,
      validations,
      kinematicsMap,
      selectedStationId,
      selectedSectionId,
      rulerStations,
      liveTrainSnapshots,
      mapSettings.baseMap.amap?.zoom,
      ridershipResult,
      ridershipOverlayMode,
      ridershipFocusStationId,
      ridershipDiff,
      demandBrushKind,
      activeTab
    ]
  );

  useEffect(() => {
    onBindCanvasBridge({
      onReadOnlyStationClick: handleStationClickOnCanvas,
      onReadOnlySectionClick: handleSectionClickOnCanvas,
      onReadOnlyStageClick: handleStageClickOnCanvas,
      renderStageOverlay
    });
    return () => onBindCanvasBridge(null);
  }, [
    onBindCanvasBridge,
    handleStationClickOnCanvas,
    handleSectionClickOnCanvas,
    handleStageClickOnCanvas,
    renderStageOverlay
  ]);

  const diagramModel = useMemo(
    () =>
      buildCorridorDiagramModel({
        graph,
        proOps: reconciledState.proOps,
        validations,
        kinematicsMap,
        isGeoMode,
        axisMode,
        targetLineId: corridorLineId,
        targetPatternId: selectedPatternId,
        language
      }),
    [
      graph,
      reconciledState.proOps,
      validations,
      kinematicsMap,
      isGeoMode,
      axisMode,
      corridorLineId,
      selectedPatternId,
      language
    ]
  );

  const mareyModel = useMemo(
    () =>
      buildMareyDiagramModel({
        graph,
        proOps: reconciledState.proOps,
        timetable: timetableResult,
        isGeoMode,
        targetLineId: corridorLineId,
        targetSubCorridorId: mareySubCorridorId || null,
        directionFilter: mareyDirection
      }),
    [
      graph,
      reconciledState.proOps,
      timetableResult,
      isGeoMode,
      corridorLineId,
      mareySubCorridorId,
      mareyDirection
    ]
  );

  const missingLocalLines = useMemo(
    () => findLinesMissingLocalPattern(graph, reconciledState.proOps.servicePatterns),
    [graph, reconciledState.proOps.servicePatterns]
  );

  // ==================== 业务操作动作 ====================

  const handleBootstrapAllLinesLocal = () => {
    const hadExisting = reconciledState.proOps.servicePatterns.length > 0;
    const { patterns: created, coveredLineCount } = createMissingLocalPatternsForNetwork(
      graph,
      reconciledState.proOps.servicePatterns
    );
    if (created.length === 0) {
      if (hadExisting) {
        message.info(
          isEn
            ? 'All connected lines already have local service patterns'
            : '当前所有已连通线路均已配置普通车交路'
        );
      } else {
        message.warning(
          isEn
            ? 'No connected sections yet. Switch to Studio to connect at least two stations first.'
            : '当前线网还没有已连接的区间，请先在「线网绘制」中连接至少两个站点'
        );
      }
      return;
    }
    const existingCount = reconciledState.proOps.servicePatterns.length;
    const hardRemaining = Math.max(0, MAX_PRO_OPS_SERVICE_PATTERNS - existingCount);
    if (hardRemaining === 0) {
      message.warning(
        isEn
          ? `Reached the ${MAX_PRO_OPS_SERVICE_PATTERNS}-pattern project limit. Delete unused patterns before generating more.`
          : `已达每份工程最多保存 ${MAX_PRO_OPS_SERVICE_PATTERNS} 条运营交路的上限，请先清理后再生成`
      );
      return;
    }
    const effectiveLimit = maxPatterns !== null ? Math.min(maxPatterns, MAX_PRO_OPS_SERVICE_PATTERNS) : MAX_PRO_OPS_SERVICE_PATTERNS;
    const allowedBatch = created.slice(0, Math.max(0, effectiveLimit - existingCount));
    if (maxPatterns !== null && existingCount >= maxPatterns) {
      onRequireUpgrade?.(
        isEn
          ? `Free plan supports up to ${maxPatterns} service patterns. Upgrade to Pro / Founding for up to ${MAX_PRO_OPS_SERVICE_PATTERNS} patterns per project.`
          : `当前 Free 免费版最多创建 ${maxPatterns} 条运营交路，升级 Pro / Founding 每份工程最多可保存 ${MAX_PRO_OPS_SERVICE_PATTERNS} 条运营交路与全网运行图仿真。`
      );
      return;
    }
    if (allowedBatch.length < created.length && maxPatterns === null) {
      message.warning(
        isEn
          ? `Only added ${allowedBatch.length} patterns due to the ${MAX_PRO_OPS_SERVICE_PATTERNS}-pattern per-project limit.`
          : `受每份工程最多保存 ${MAX_PRO_OPS_SERVICE_PATTERNS} 条运营交路限制，本次仅补齐前 ${allowedBatch.length} 条`
      );
    }
    const firstSectionStep = allowedBatch[0].routeSteps.find((s) => s.kind === 'section');
    const firstLineId =
      firstSectionStep && firstSectionStep.kind === 'section'
        ? firstSectionStep.lineId
        : lines[0]?.id || '';
    commitDoc((prev) => ({
      ...prev,
      servicePatterns: [...prev.servicePatterns, ...allowedBatch]
    }));
    if (!hadExisting) {
      setSelectedPatternId(allowedBatch[0].id);
      setCorridorLineId(firstLineId);
      message.success(
        isEn
          ? `Generated ${allowedBatch.length} local service patterns across the network`
          : `已为线网生成 ${allowedBatch.length} 条普通车交路`
      );
    } else {
      setSelectedPatternId((prev) => prev || allowedBatch[0].id);
      setCorridorLineId((prev) => prev || firstLineId);
      message.success(
        isEn
          ? `Added ${allowedBatch.length} local patterns for the remaining ${coveredLineCount} lines`
          : `已补齐 ${allowedBatch.length} 条普通车交路`
      );
    }
  };

  const handleAddLocalPattern = () => {
    if (!targetLineId) return;
    if (reconciledState.proOps.servicePatterns.length >= MAX_PRO_OPS_SERVICE_PATTERNS) {
      message.warning(
        isEn
          ? `Each project can store up to ${MAX_PRO_OPS_SERVICE_PATTERNS} service patterns.`
          : `每份工程最多保存 ${MAX_PRO_OPS_SERVICE_PATTERNS} 条运营交路，当前已达上限`
      );
      return;
    }
    if (maxPatterns !== null && reconciledState.proOps.servicePatterns.length >= maxPatterns) {
      onRequireUpgrade?.(
        isEn
          ? `Free plan supports up to ${maxPatterns} service patterns. Upgrade to Pro / Founding for up to ${MAX_PRO_OPS_SERVICE_PATTERNS} patterns per project.`
          : `当前 Free 免费版最多创建 ${maxPatterns} 条运营交路，升级 Pro / Founding 每份工程最多可保存 ${MAX_PRO_OPS_SERVICE_PATTERNS} 条运营交路与跨线贯通运行。`
      );
      return;
    }
    const p = createLineAllStopPattern(graph, targetLineId, targetVariantKey || undefined, language);
    if (!p) {
      message.warning(isEn ? 'This line has no connected sections yet' : '该线路尚无有效连接区间');
      return;
    }
    commitDoc((prev) => ({ ...prev, servicePatterns: [...prev.servicePatterns, p] }));
    setSelectedPatternId(p.id);
    setCorridorLineId(targetLineId);
    message.success(isEn ? `Created "${p.name}"` : `已创建「${p.name}」`);
  };

  const handleAddExpressPattern = () => {
    if (!targetLineId) return;
    if (reconciledState.proOps.servicePatterns.length >= MAX_PRO_OPS_SERVICE_PATTERNS) {
      message.warning(
        isEn
          ? `Each project can store up to ${MAX_PRO_OPS_SERVICE_PATTERNS} service patterns.`
          : `每份工程最多保存 ${MAX_PRO_OPS_SERVICE_PATTERNS} 条运营交路，当前已达上限`
      );
      return;
    }
    if (maxPatterns !== null && reconciledState.proOps.servicePatterns.length >= maxPatterns) {
      onRequireUpgrade?.(
        isEn
          ? `Free plan supports up to ${maxPatterns} service patterns. Upgrade to Pro / Founding for up to ${MAX_PRO_OPS_SERVICE_PATTERNS} patterns per project.`
          : `当前 Free 免费版最多创建 ${maxPatterns} 条运营交路，升级 Pro / Founding 每份工程最多可保存 ${MAX_PRO_OPS_SERVICE_PATTERNS} 条运营交路与快慢车越行。`
      );
      return;
    }
    const existingExpressCount = reconciledState.proOps.servicePatterns.filter(
      (item) => item.category === 'express'
    ).length;
    if (maxExpressPatterns !== null && existingExpressCount >= maxExpressPatterns) {
      onRequireUpgrade?.(
        isEn
          ? `Free plan supports up to ${maxExpressPatterns} express pattern. Upgrade to Pro / Founding for multi-tier express timetables (up to ${MAX_PRO_OPS_SERVICE_PATTERNS} patterns per project).`
          : `当前 Free 免费版最多配置 ${maxExpressPatterns} 条快车交路，升级 Pro / Founding 可解锁多级快慢车混跑仿真（每份工程最多保存 ${MAX_PRO_OPS_SERVICE_PATTERNS} 条运营交路）。`
      );
      return;
    }
    const rawExpress = createLineExpressPattern(graph, targetLineId, targetVariantKey || undefined, language);
    if (!rawExpress) {
      message.warning(isEn ? 'This line has no connected sections yet' : '该线路尚无有效连接区间');
      return;
    }
    // 新建快车时自动结合本线既有交路计算最优错峰发车秒数，避免与普通车 0 秒同发撞车
    const trialDoc: ProOpsDocument = {
      ...reconciledState.proOps,
      servicePatterns: [...reconciledState.proOps.servicePatterns, rawExpress]
    };
    const trialRec = reconcileProOps(graph, trialDoc);
    const trialKinMap: Record<string, ServiceKinematicsResult> = {
      ...kinematicsMap,
      [rawExpress.id]: solveServiceKinematics(
        graph,
        trialRec.proOps,
        rawExpress,
        trialRec.validations[rawExpress.id],
        isGeoMode
      )
    };
    const opt = recommendOptimalPhaseOffset({
      graph,
      proOps: trialRec.proOps,
      validations: trialRec.validations,
      kinematicsMap: trialKinMap,
      targetPatternId: rawExpress.id,
      isGeoMode
    });
    const p: ProServicePattern = {
      ...rawExpress,
      firstDepartureOffsetSec: opt.bestOffsetSec
    };
    commitDoc((prev) => ({ ...prev, servicePatterns: [...prev.servicePatterns, p] }));
    setSelectedPatternId(p.id);
    setCorridorLineId(targetLineId);
    message.success(
      isEn
        ? `Created "${p.name}" (auto phase offset +${opt.bestOffsetSec}s)`
        : `已创建「${p.name}」（自动错峰 +${opt.bestOffsetSec}s）`
    );
  };

  const handleAutoResolveCorridor = (lineIdOverride?: string) => {
    const res = autoResolveCorridorConflicts({
      graph,
      proOps: reconciledState.proOps,
      validations,
      kinematicsMap,
      targetLineId: lineIdOverride || corridorLineId || null,
      isGeoMode
    });
    commitDoc(res.nextProOps);
    const actions: string[] = [];
    if (res.addedPassingStationNames.length > 0) {
      actions.push(
        isEn
          ? `Enabled passing loops at ${res.addedPassingStationNames.join(', ')}`
          : `已在「${res.addedPassingStationNames.join('、')}」启用越行配线`
      );
    }
    if (res.adjustedPatternNames.length > 0) {
      actions.push(isEn ? 'Optimized departure phases' : `已优化快慢车错峰相位`);
    }
    if (res.remainingConflicts === 0) {
      message.success(
        isEn
          ? `${actions.length ? actions.join('; ') + ' · ' : ''}All corridor timetable conflicts resolved!`
          : `${actions.length ? actions.join('，') + ' · ' : ''}走廊运行图冲突已全部消除！`
      );
    } else {
      message.info(
        isEn
          ? `${actions.length ? actions.join('; ') + ' · ' : ''}${res.remainingConflicts} conflict(s) remain (may exceed minimum signaling headway; consider widening headways)`
          : `${actions.length ? actions.join('，') + ' · ' : ''}剩余 ${res.remainingConflicts} 处冲突（可能已超出信号最小追踪容量上限，建议适当拉大发车间隔）`
      );
    }
  };

  const handleAutoOptimizeOffset = (pattern: ProServicePattern) => {
    const rec = recommendOptimalPhaseOffset({
      graph,
      proOps: reconciledState.proOps,
      validations,
      kinematicsMap,
      targetPatternId: pattern.id,
      isGeoMode
    });
    commitDoc((prev) => ({
      ...prev,
      servicePatterns: prev.servicePatterns.map((p) =>
        p.id === pattern.id ? { ...p, firstDepartureOffsetSec: rec.bestOffsetSec } : p
      )
    }));
    message.success(
      isEn
        ? `Optimal phase offset +${rec.bestOffsetSec}s applied (${rec.conflictCount} conflicts remaining)`
        : `已推荐最优错峰相位 +${rec.bestOffsetSec}s（剩余冲突 ${rec.conflictCount} 处）`
    );
  };

  // 运行图纵轴「越」按钮 / 冲突一键修复：在「不能越行」与「2 面 4 线待避站」之间切换站型（保留折返能力）
  const handleToggleStationPassingTrack = (stationId: string, explicitValue?: boolean) => {
    const stName = stations.find((s) => s.id === stationId)?.name || (isEn ? 'Station' : '车站');
    const canNow = stationCanOvertake(docRef.current.stationProfiles[stationId]);
    const nextVal = explicitValue !== undefined ? explicitValue : !canNow;
    if (nextVal === canNow) return;
    commitDoc((prev) => ({
      ...prev,
      stationProfiles: {
        ...prev.stationProfiles,
        [stationId]: applyStationType(
          prev.stationProfiles[stationId],
          nextVal ? LEGACY_PASSING_STATION_TYPE : DEFAULT_STATION_TYPE
        )
      }
    }));
    if (nextVal) {
      message.success(
        isEn
          ? `Upgraded "${stName}" to a 4-track passing loop; locals now hold for express trains`
          : `已将「${stName}」设为 2 面 4 线待避站，前序慢车已自动让行快车`
      );
    }
  };

  const handleSetStationType = (stationId: string, nextType: ProStationType) => {
    commitDoc((prev) => ({
      ...prev,
      stationProfiles: {
        ...prev.stationProfiles,
        [stationId]: applyStationType(prev.stationProfiles[stationId], nextType, {
          // 改选终点 / 折返站型时，以新模板的折返方式为准
          keepTurnback: STATION_TYPE_TEMPLATES[nextType].turnback === 'none'
        })
      }
    }));
  };

  const handleSetStationTurnback = (stationId: string, mode: ProTurnbackMode) => {
    commitDoc((prev) => ({
      ...prev,
      stationProfiles: {
        ...prev.stationProfiles,
        [stationId]: applyTurnbackMode(prev.stationProfiles[stationId], mode)
      }
    }));
  };

  const patchPatternSegment = (patternId: string, segIdx: number, patch: Partial<ProServiceSegment>) => {
    commitDoc((prev) => ({
      ...prev,
      servicePatterns: prev.servicePatterns.map((p) =>
        p.id === patternId && p.segments
          ? { ...p, segments: p.segments.map((sg, idx) => (idx === segIdx ? { ...sg, ...patch } : sg)) }
          : p
      )
    }));
  };

  const handleToggleStepStop = (patternId: string, stepIndex: number) => {
    commitDoc((prev) => ({
      ...prev,
      servicePatterns: prev.servicePatterns.map((p) => {
        if (p.id !== patternId) return p;
        if (stepIndex < 0 || stepIndex >= p.routeSteps.length - 1) return p;
        // 多段直通：改写所属段的停站表（路由步随后按段重新编译）
        if (p.segments && p.segments.length > 0) return toggleSegmentStopAtStep(p, stepIndex);
        const nextSteps = p.routeSteps.map((s, idx) =>
          idx === stepIndex ? { ...s, stopAtEnd: !s.stopAtEnd } : s
        );
        return { ...p, routeSteps: nextSteps };
      })
    }));
  };

  const handleReversePattern = (pattern: ProServicePattern) => {
    if (pattern.routeSteps.length === 0) return;
    const stationMap = new Map(stations.map((s) => [s.id, s]));
    const reversedSteps: ProRouteStep[] = [...pattern.routeSteps]
      .reverse()
      .map((step, idx, arr) => {
        const isLast = idx === arr.length - 1;
        const origIdx = pattern.routeSteps.length - 1 - idx;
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

    const reversedSegs =
      pattern.segments && pattern.segments.length > 0 ? reverseServiceSegments(pattern.segments, reversedSteps) : null;
    commitDoc((prev) => ({
      ...prev,
      servicePatterns: prev.servicePatterns.map((p) =>
        p.id === pattern.id
          ? reversedSegs
            ? { ...p, segments: reversedSegs.segments, routeSteps: reversedSegs.routeSteps }
            : { ...p, routeSteps: reversedSteps }
          : p
      )
    }));
    message.success(isEn ? 'Reversed service pattern direction' : '已反转交路运行方向');
  };

  const handleRepairBrokenPattern = (pattern: ProServicePattern) => {
    if (pattern.segments && pattern.segments.length > 0) {
      // 多段直通每次都按段重新编译路径；仍断链说明段的起止站或跨线连接本身失效，需要人工确认
      message.info(
        isEn
          ? 'Multi-segment routes auto-recompile from segments. Check segment endpoints or restore track connections under Connections.'
          : '多段直通交路已按段自动重新接续；仍断链时请检查各段起止站，或在「跨线连接」页补齐两段之间的道岔 / 联络线'
      );
      return;
    }
    const firstSectionStep = pattern.routeSteps.find((s) => s.kind === 'section');
    const lineId =
      firstSectionStep && firstSectionStep.kind === 'section'
        ? firstSectionStep.lineId
        : lines[0]?.id;
    if (!lineId) return;

    const stationSet = new Set(stations.map((s) => s.id));
    const oldStart = pattern.routeSteps[0]?.fromStationId;
    const oldEnd = pattern.routeSteps[pattern.routeSteps.length - 1]?.toStationId;

    const passedStations = new Set<string>();
    pattern.routeSteps.slice(0, -1).forEach((s) => {
      if (!s.stopAtEnd) passedStations.add(s.toStationId);
    });

    const rebuilt = buildOrderedLineSteps(graph, lineId, {
      startStationId: oldStart && stationSet.has(oldStart) ? oldStart : undefined,
      endStationId: oldEnd && stationSet.has(oldEnd) ? oldEnd : undefined,
      stopPredicate: (sid, isTerminal) => {
        if (isTerminal) return true;
        if (passedStations.has(sid)) return false;
        return pattern.category !== 'nonstop';
      }
    });

    if (rebuilt.length === 0) {
      message.error(
        isEn
          ? 'This line has no connected sections. Return to Studio to reconnect stations first.'
          : '当前物理线路尚无有效连通区间，请先返回「线网绘制」补全连线'
      );
      return;
    }

    commitDoc((prev) => ({
      ...prev,
      servicePatterns: prev.servicePatterns.map((p) =>
        p.id === pattern.id ? { ...p, routeSteps: rebuilt } : p
      )
    }));
    message.success(
      isEn
        ? `Reconnected "${pattern.name}" to latest topology`
        : `已沿最新线路拓扑重新接续「${pattern.name}」`
    );
  };

  const handleApplyRulerCalibration = () => {
    if (rulerStations.length < 2) return;
    if (!Number.isFinite(rulerKmVal) || rulerKmVal <= 0) {
      message.warning(
        isEn ? 'Enter a real-world distance greater than 0 km' : '请输入大于 0 的实际距离（公里）'
      );
      return;
    }
    const nextMpu = calibrateMetersPerUnitBetweenPoints(
      rulerStations[0],
      rulerStations[1],
      rulerKmVal * 1000
    );
    if (!nextMpu) {
      message.warning(
        isEn
          ? 'Selected stations share the same position; pick two separated stations'
          : '所选两站坐标重合，请选择相距一定距离的两座车站'
      );
      return;
    }
    commitDoc((prev) => ({
      ...prev,
      scaleConfig: {
        ...prev.scaleConfig,
        metersPerUnit: nextMpu
      }
    }));
    setRulerMode(false);
    setRulerStations([]);
    message.success(
      isEn
        ? `Scale calibrated: 1 canvas unit = ${nextMpu} m`
        : `标尺已校准：1 画布单位 = ${nextMpu} 米`
    );
  };

  const saveExportBlob = async (blob: Blob, filename: string) => {
    if (isAndroidClient) {
      await saveAndroidExport(blob, filename);
      return;
    }
    if (hasDesktopBridge()) {
      const saved = await saveDesktopExport(blob, filename);
      if (saved) message.success(isEn ? `Exported "${filename}"` : `已导出「${filename}」`);
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    message.success(isEn ? `Exported "${filename}"` : `已导出「${filename}」`);
  };

  const handleExportCurrentBottomSvg = async () => {
    if (bottomView === 'marey') {
      if (mareyModel.stations.length < 2) {
        message.warning(
          isEn ? 'No diagram available to export for this line' : '当前线路尚无可导出的运行图'
        );
        return;
      }
      const svg = buildMareyDiagramSvg(mareyModel, {
        theme: mapSettings.canvasTheme,
        zoomX: mareyZoomX
      });
      const base = sanitizeProjectFilename(
        `${mapDisplayName}-${mareyModel.line?.name || ''}-${isEn ? 'timetable' : '斜线运行图'}`
      );
      await saveExportBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${base}.svg`);
      return;
    }

    if (diagramModel.columns.length === 0) {
      message.warning(
        isEn ? 'No corridor stations available to export' : '当前没有可导出的走廊站点'
      );
      return;
    }
    const svg = buildServiceDiagramSvg(diagramModel, mapSettings.canvasTheme, language);
    const base = sanitizeProjectFilename(
      `${mapDisplayName}-${isEn ? 'service-diagram' : '运行体系导乘图'}`
    );
    await saveExportBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${base}.svg`);
  };

  const handleExportCurrentBottomPng = async () => {
    try {
      if (bottomView === 'marey') {
        if (mareyModel.stations.length < 2) {
          message.warning(
            isEn ? 'No diagram available to export for this line' : '当前线路尚无可导出的运行图'
          );
          return;
        }
        const svg = buildMareyDiagramSvg(mareyModel, {
          theme: mapSettings.canvasTheme,
          zoomX: mareyZoomX
        });
        const pngBlob = await rasterizeSvgToPngBlob(svg, 2);
        const base = sanitizeProjectFilename(
          `${mapDisplayName}-${mareyModel.line?.name || ''}-${isEn ? 'timetable' : '斜线运行图'}`
        );
        await saveExportBlob(pngBlob, `${base}.png`);
        return;
      }

      if (diagramModel.columns.length === 0) {
        message.warning(
          isEn ? 'No corridor stations available to export' : '当前没有可导出的走廊站点'
        );
        return;
      }
      const svg = buildServiceDiagramSvg(diagramModel, mapSettings.canvasTheme, language);
      const pngBlob = await rasterizeSvgToPngBlob(svg, 2);
      const base = sanitizeProjectFilename(
        `${mapDisplayName}-${isEn ? 'service-diagram' : '运行体系导乘图'}`
      );
      await saveExportBlob(pngBlob, `${base}.png`);
    } catch (err: any) {
      message.error(err?.message || (isEn ? 'Failed to export PNG' : '导出 PNG 失败'));
    }
  };

  // 底部面板高度拖拽手柄
  const handleStartResizeDock = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dockCollapsed) return;
    e.preventDefault();
    const startY = e.clientY;
    const startH = dockHeightPx;
    const maxH = Math.max(240, Math.round(window.innerHeight * 0.66));

    const onMove = (ev: PointerEvent) => {
      const delta = startY - ev.clientY;
      setDockHeightPx(Math.max(175, Math.min(maxH, startH + delta)));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const stationMap = useMemo(() => new Map(stations.map((s) => [s.id, s])), [stations]);
  const lineMap = useMemo(() => new Map(lines.map((l) => [l.id, l])), [lines]);
  const inspectedStation = selectedStationId ? stationMap.get(selectedStationId) : undefined;
  const inspectedSection = selectedSectionId
    ? sections.find((s) => s.id === selectedSectionId)
    : undefined;

  // 当前选定线路走廊的最大合并发车密度统计（含与本线显式共线共轨的区段）
  const corridorCapacitySummary = useMemo(() => {
    const checker = createSharedTrackChecker(reconciledState.proOps.sharedTrackLinePairs);
    const secs = timetableResult.sectionCapacity.filter((s) => checker.areShared(s.lineId, corridorLineId));
    if (secs.length === 0) return null;
    let maxTph = 0;
    let maxPphpd = 0;
    let overCap = false;
    let signalMax = 30;
    secs.forEach((s) => {
      if (s.totalTph > maxTph) maxTph = s.totalTph;
      if (s.totalPphpd > maxPphpd) maxPphpd = s.totalPphpd;
      if (s.overSignalCapacity) overCap = true;
      signalMax = s.signalMaxTph;
    });
    return { maxTph, maxPphpd, overCap, signalMax };
  }, [timetableResult.sectionCapacity, corridorLineId]);

  // ==================== 左侧专业运营工作台面板（桌面/平板） ====================
  const siderContent =
    !isMobileCompact && siderHost
      ? createPortal(
          <div className="pro-sider-shell">
            <div className="pro-sider-header">
              <div className="pro-sider-header__title">
                <span>{isEn ? 'Pro Ops' : '专业运营'}</span>
              </div>
              <button type="button" className="pro-btn pro-btn--sm" onClick={onExitProMode}>
                {isEn ? 'Back to Studio' : '返回绘制'}
              </button>
            </div>

            <div className="pro-sider-tabs-wrap">
              <ElasticCapsuleTabs
                size="sm"
                block
                ariaLabel={isEn ? 'Pro Ops sections' : '专业运营功能分栏'}
                value={activeTab}
                onChange={handleTabChange}
                options={[
                  { value: 'services', label: isEn ? 'Services' : '交路' },
                  { value: 'scale', label: isEn ? 'Specs' : '标尺' },
                  { value: 'connections', label: isEn ? 'Links' : '跨线' },
                  { value: 'ridership', label: isEn ? 'Flow' : '客流' }
                ]}
              />
            </div>

            {isLoadLocked ? (
              <div
                style={{
                  margin: '8px 10px 0',
                  padding: '8px 10px',
                  borderRadius: 8,
                  fontSize: 12,
                  lineHeight: 1.5,
                  border: loadStatus === 'error' ? '1px solid #f59e0b' : '1px solid #93c5fd',
                  background: loadStatus === 'error' ? 'rgba(254, 243, 199, 0.92)' : 'rgba(239, 246, 255, 0.92)',
                  color: loadStatus === 'error' ? '#92400e' : '#1e40af',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6
                }}
              >
                <span>
                  {loadStatus === 'loading'
                    ? (isEn
                        ? 'Loading cloud Pro Ops plan… You can browse the map; editing unlocks once loaded.'
                        : '正在读取云端专业运营方案…读取期间可浏览线网，确认方案后再开放修改。')
                    : (loadError || (isEn
                        ? 'Failed to load cloud Pro Ops plan. Editing is locked to prevent overwriting existing services.'
                        : '读取云端专业运营方案失败。为防止空白方案覆盖已有交路，已暂时锁定修改。'))}
                </span>
                {loadStatus === 'error' && onRetryLoad ? (
                  <div>
                    <button type="button" className="pro-btn pro-btn--primary pro-btn--sm" onClick={onRetryLoad}>
                      {isEn ? 'Retry loading' : '重试读取'}
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}

            <div
              className="pro-sider-body"
              aria-disabled={isLoadLocked}
              style={isLoadLocked ? { pointerEvents: 'none', opacity: 0.55 } : undefined}
            >
              {activeTab === 'services' && (
                <ServicesPanel
                  lines={lines}
                  lineMap={lineMap}
                  stationMap={stationMap}
                  proOps={reconciledState.proOps}
                  validations={validations}
                  kinematicsMap={kinematicsMap}
                  language={language}
                  targetLineId={targetLineId}
                  onChangeTargetLineId={setTargetLineId}
                  lineVariants={lineVariants}
                  targetVariantKey={targetVariantKey}
                  onChangeTargetVariantKey={setTargetVariantKey}
                  missingLocalLines={missingLocalLines}
                  selectedPatternId={selectedPatternId}
                  activePattern={activePattern}
                  onSelectPattern={setSelectedPatternId}
                  onCommitDoc={commitDoc}
                  onBootstrapAllLinesLocal={handleBootstrapAllLinesLocal}
                  onAddLocalPattern={handleAddLocalPattern}
                  onAddExpressPattern={handleAddExpressPattern}
                  onOpenShortTurnBuilder={() => serviceModalsRef.current?.openShortTurn()}
                  onOpenThroughRunningBuilder={() => serviceModalsRef.current?.openThroughRunning()}
                  onReversePattern={handleReversePattern}
                  onRepairBrokenPattern={handleRepairBrokenPattern}
                  onAutoOptimizeOffset={handleAutoOptimizeOffset}
                  onPatchPatternSegment={patchPatternSegment}
                  onToggleStepStop={handleToggleStepStop}
                  onSetStationType={handleSetStationType}
                />
              )}

              {activeTab === 'scale' && (
                <SpecsPanel
                  graph={graph}
                  lines={lines}
                  stations={stations}
                  lineMap={lineMap}
                  stationMap={stationMap}
                  proOps={reconciledState.proOps}
                  getLatestDoc={() => docRef.current}
                  isGeoMode={isGeoMode}
                  language={language}
                  mileageSummary={mileageSummary}
                  rulerMode={rulerMode}
                  onToggleRulerMode={() => {
                    setRulerMode((m) => !m);
                    setRulerStations([]);
                  }}
                  targetLineId={targetLineId}
                  onChangeTargetLineId={setTargetLineId}
                  inspectedStation={inspectedStation}
                  inspectedSection={inspectedSection}
                  onCommitDoc={commitDoc}
                  onSetStationType={handleSetStationType}
                  onSetStationTurnback={handleSetStationTurnback}
                />
              )}

              {activeTab === 'connections' && (
                <ConnectionsPanel
                  graph={graph}
                  lines={lines}
                  stations={stations}
                  sections={sections}
                  stationMap={stationMap}
                  proOps={reconciledState.proOps}
                  brokenConnectionIds={reconciledState.brokenConnectionIds}
                  language={language}
                  onCommitDoc={commitDoc}
                />
              )}

              {activeTab === 'ridership' && !ridershipResult && isRidershipComputing && (
                <div className="pro-card" style={{ padding: '20px 16px', textAlign: 'center' }}>
                  <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 6 }}>
                    {isEn ? 'Estimating network ridership in background…' : '正在后台推演全网客流…'}
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: 'var(--color-text-muted, #64748b)',
                      lineHeight: 1.6,
                      marginBottom: 14
                    }}
                  >
                    {isEn
                      ? `Computing passenger assignment for ${stations.length} stations off the main thread. You can keep panning and zooming.`
                      : `正在后台线程计算 ${stations.length} 座车站的客流分配，期间可继续平移、缩放画布。`}
                  </div>
                  <button
                    type="button"
                    className="pro-btn pro-btn--sm"
                    onClick={handleCancelRidershipCompute}
                  >
                    {isEn ? 'Cancel' : '取消计算'}
                  </button>
                </div>
              )}

              {activeTab === 'ridership' && ridershipResult && (
                <RidershipPanel
                  proOps={reconciledState.proOps}
                  result={ridershipResult}
                  overlayMode={ridershipOverlayMode}
                  focusStationId={ridershipFocusStationId}
                  language={language}
                  demandBrushKind={demandBrushKind}
                  demandBrushRadius={demandBrushRadius}
                  demandBrushStrength={demandBrushStrength}
                  baseline={ridershipBaseline}
                  diffResult={ridershipDiff}
                  isComputing={isRidershipComputing}
                  isExportingImage={isExportingRidershipImg}
                  allowFullRidership={allowFullRidership}
                  onRequireUpgrade={onRequireUpgrade}
                  onChangeOverlayMode={setRidershipOverlayMode}
                  onUpdateConfig={handleUpdateRidershipConfig}
                  onSelectFocusStation={(sid) => {
                    setRidershipFocusStationId(sid);
                    setSelectedStationId(sid);
                    setSelectedSectionId(null);
                  }}
                  onSelectFocusSection={(secId, stId) => {
                    setSelectedSectionId(secId);
                    setSelectedStationId(null);
                    setRidershipFocusStationId(stId);
                  }}
                  onUpdateStationDemand={handleUpdateStationDemand}
                  onResetAllStationRoles={handleResetAllStationRoles}
                  onChangeDemandBrushKind={setDemandBrushKind}
                  onChangeDemandBrushRadius={setDemandBrushRadius}
                  onChangeDemandBrushStrength={setDemandBrushStrength}
                  onUpdateDemandZone={handleUpdateDemandZone}
                  onDeleteDemandZone={handleDeleteDemandZone}
                  onClearDemandZones={handleClearDemandZones}
                  onSaveBaseline={handleSaveRidershipBaseline}
                  onClearBaseline={handleClearRidershipBaseline}
                  onExportCsv={handleExportRidershipCsv}
                  onExportSvg={handleExportRidershipSvg}
                  onExportPng={handleExportRidershipPng}
                />
              )}
            </div>
          </div>,
          siderHost
        )
      : null;

  // ==================== 画布内部：客流预测浮层图例条 / 区域画笔引导条 ====================
  const stageRidershipHud =
    !rulerMode && stageHost && (demandBrushKind !== 'off' || (ridershipResult && ridershipOverlayMode !== 'off'))
      ? createPortal(
          <div className="pro-ridership-legend-hud">
            {demandBrushKind !== 'off' ? (
              <>
                <span className="pro-sider-header__badge">
                  {isEn ? 'Demand Brush' : '区域热力画笔'}
                </span>
                <span>
                  {isEn
                    ? `Click anywhere on canvas to place "${getDemandZoneKindLabel(demandBrushKind, language)}" (R=${Math.round(demandBrushRadius)}, ${demandBrushStrength.toFixed(1)}×)`
                    : `点击画布任意位置放置「${getDemandZoneKindLabel(demandBrushKind, language)}」（半径 ${Math.round(demandBrushRadius)} · ${demandBrushStrength.toFixed(1)}×）`}
                </span>
                <button
                  type="button"
                  className="pro-btn pro-btn--primary pro-btn--sm"
                  onClick={() => setDemandBrushKind('off')}
                >
                  {isEn ? 'Done' : '结束画笔'}
                </button>
              </>
            ) : ridershipResult ? (
              <>
                <span className="pro-sider-header__badge">
                  {getRidershipScenarioLabel(ridershipResult.config.scenario, language)}
                </span>

                {ridershipOverlayMode === 'load_factor' && (
                  <div className="pro-ridership-legend-swatches">
                    <span className="pro-ridership-legend-item">
                      <span className="pro-ridership-legend-dot" style={{ background: '#0ea5e9' }} />
                      &lt;30%
                    </span>
                    <span className="pro-ridership-legend-item">
                      <span className="pro-ridership-legend-dot" style={{ background: '#10b981' }} />
                      30–60%
                    </span>
                    <span className="pro-ridership-legend-item">
                      <span className="pro-ridership-legend-dot" style={{ background: '#ca8a04' }} />
                      60–85%
                    </span>
                    <span className="pro-ridership-legend-item">
                      <span className="pro-ridership-legend-dot" style={{ background: '#ea580c' }} />
                      85–100%
                    </span>
                    <span className="pro-ridership-legend-item">
                      <span className="pro-ridership-legend-dot" style={{ background: '#e11d48' }} />
                      &gt;100%
                    </span>
                  </div>
                )}

                {ridershipOverlayMode === 'ab_diff' && (
                  <div className="pro-ridership-legend-swatches">
                    <span className="pro-ridership-legend-item">
                      <span className="pro-ridership-legend-dot" style={{ background: '#047857' }} />
                      {isEn ? 'Relieved' : '明显减压'}
                    </span>
                    <span className="pro-ridership-legend-item">
                      <span className="pro-ridership-legend-dot" style={{ background: '#94a3b8' }} />
                      {isEn ? 'Stable' : '持平'}
                    </span>
                    <span className="pro-ridership-legend-item">
                      <span className="pro-ridership-legend-dot" style={{ background: '#ea580c' }} />
                      {isEn ? 'Increased' : '增压'}
                    </span>
                    <span className="pro-ridership-legend-item">
                      <span className="pro-ridership-legend-dot" style={{ background: '#7c3aed' }} />
                      {isEn ? 'New' : '新增区间'}
                    </span>
                  </div>
                )}

                {ridershipOverlayMode === 'flow_band' && (
                  <span className="pro-ridership-legend-item">
                    {isEn
                      ? 'Band width proportional to directional pphpd'
                      : '双侧带宽按上下行小时断面客流等比缩放'}
                  </span>
                )}

                {ridershipOverlayMode === 'station_bubble' && (
                  <div className="pro-ridership-legend-swatches">
                    <span className="pro-ridership-legend-item">
                      <span className="pro-ridership-legend-dot" style={{ background: '#0284c7' }} />
                      {isEn ? 'Outer: Total Flow' : '外圈：总集散量'}
                    </span>
                    <span className="pro-ridership-legend-item">
                      <span className="pro-ridership-legend-dot" style={{ background: '#7c3aed' }} />
                      {isEn ? 'Inner: Transfers' : '内圈：换乘客流'}
                    </span>
                  </div>
                )}

                {ridershipFocusStationId && ridershipResult.stationFlowMap[ridershipFocusStationId] && (
                  <span className="pro-ridership-legend-item" style={{ color: '#db2777', fontWeight: 600 }}>
                    {isEn ? 'OD: ' : 'OD 飞线：'}
                    {ridershipResult.stationFlowMap[ridershipFocusStationId].stationName}
                  </span>
                )}

                <button
                  type="button"
                  className="pro-btn pro-btn--sm"
                  onClick={() => setRidershipOverlayMode('off')}
                >
                  {isEn ? 'Hide' : '关闭热力'}
                </button>
              </>
            ) : null}
          </div>,
          stageHost
        )
      : null;

  // ==================== 画布内部：仅在两点标尺校准激活时展示引导条 ====================
  const stageRulerHud =
    rulerMode && stageHost
      ? createPortal(
          <div className="pro-stage-top-hud">
            <span style={{ fontWeight: 700, color: 'var(--color-primary-600)' }}>
              {isEn ? '2-Point Ruler: ' : '两点标尺校准：'}
            </span>
            {rulerStations.length === 0 && (
              <span>
                {isEn ? 'Click two stations on the canvas (1/2)' : '请依次在画布上点击两座车站（1/2）'}
              </span>
            )}
            {rulerStations.length === 1 && (
              <span>
                {isEn
                  ? `Point A "${rulerStations[0].name}" selected; click point B (2/2)`
                  : `已选点 A「${rulerStations[0].name}」，请点击点 B 车站（2/2）`}
              </span>
            )}
            {rulerStations.length === 2 && (
              <>
                <span>
                  {rulerStations[0].name} → {rulerStations[1].name}{' '}
                  {isEn ? 'distance:' : '实际距离：'}
                </span>
                <ProNumberInput
                  value={rulerKmVal}
                  min={0.05}
                  max={500}
                  allowDecimal
                  unitSuffix="km"
                  style={{ width: 88, height: 26 }}
                  onChange={setRulerKmVal}
                />
                <button
                  type="button"
                  className="pro-btn pro-btn--primary pro-btn--sm"
                  onClick={handleApplyRulerCalibration}
                >
                  {isEn ? 'Apply Scale' : '确认校准'}
                </button>
              </>
            )}
            <button
              type="button"
              className="pro-btn pro-btn--sm"
              onClick={() => {
                setRulerMode(false);
                setRulerStations([]);
              }}
            >
              {isEn ? 'Cancel' : '取消'}
            </button>
          </div>,
          stageHost
        )
      : null;

  // ==================== 画布顶部：专业运营云端加载/失败只读保护条（桌面+移动端共用） ====================
  const stageLoadGuardHud =
    isLoadLocked && stageHost
      ? createPortal(
          <div className="pro-stage-top-hud">
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                fontWeight: 700,
                color: loadStatus === 'error' ? '#d97706' : 'var(--color-primary-600)'
              }}
            >
              {loadStatus === 'loading' ? <TransitTrackGlyph size="xs" /> : null}
              <span>
                {loadStatus === 'loading'
                  ? (isEn ? 'Loading Pro Ops…' : '正在读取云端运营方案…')
                  : (isEn ? 'Pro Ops load failed' : '云端运营方案读取失败')}
              </span>
            </span>
            <span>
              {loadStatus === 'loading'
                ? (isEn ? 'Read-only browsing until loaded' : '读取完成前仅可浏览线网，已锁定编辑')
                : (isEn ? 'Editing locked to protect existing services' : '已锁定编辑防止覆盖已有交路')}
            </span>
            {loadStatus === 'error' && onRetryLoad ? (
              <button type="button" className="pro-btn pro-btn--primary pro-btn--sm" onClick={onRetryLoad}>
                {isEn ? 'Retry' : '重试'}
              </button>
            ) : null}
          </div>,
          stageHost
        )
      : null;

  // ==================== 底部双视图面板（一维导乘图 + 斜线运行图 + 实时列车回放） ====================
  const bottomDockContent = dockHost
    ? createPortal(
        <ProBottomDock
          lines={lines}
          language={language}
          isDark={mapSettings.canvasTheme === 'dark'}
          isMobileCompact={isMobileCompact}
          bottomView={bottomView}
          onChangeBottomView={(v) => {
            setBottomView(v);
            if (dockCollapsed) setDockCollapsed(false);
          }}
          dockCollapsed={dockCollapsed}
          onToggleDockCollapsed={() => setDockCollapsed((c) => !c)}
          dockHeightPx={dockHeightPx}
          onStartResizeDock={handleStartResizeDock}
          axisMode={axisMode}
          onChangeAxisMode={setAxisMode}
          corridorLineId={corridorLineId}
          onChangeCorridorLineId={setCorridorLineId}
          onResetMareySubCorridor={() => setMareySubCorridorId('')}
          onChangeMareySubCorridorId={setMareySubCorridorId}
          mareyDirection={mareyDirection}
          onChangeMareyDirection={setMareyDirection}
          mareyZoomX={mareyZoomX}
          onCycleMareyZoomX={() => setMareyZoomX((z) => (z >= 2.5 ? 1 : Math.round((z + 0.75) * 100) / 100))}
          activePattern={activePattern}
          selectedPatternId={selectedPatternId}
          onSelectPattern={setSelectedPatternId}
          diagramModel={diagramModel}
          mareyModel={mareyModel}
          corridorCapacitySummary={corridorCapacitySummary}
          timetableResult={timetableResult}
          isPlaying={isPlaying}
          onTogglePlaying={() => {
            setIsPlaying((p) => {
              if (p) setShowTrainsWhenPaused(true);
              return !p;
            });
          }}
          simTimeSec={simTimeSec}
          onScrubTime={(sec) => {
            setShowTrainsWhenPaused(true);
            setSimTimeSec(sec);
          }}
          playbackSpeed={playbackSpeed}
          onCyclePlaybackSpeed={() => setPlaybackSpeedIdx((idx) => (idx + 1) % PLAYBACK_SPEEDS.length)}
          onExportSvg={() => void handleExportCurrentBottomSvg()}
          onExportPng={() => void handleExportCurrentBottomPng()}
          onExitProMode={onExitProMode}
          onBootstrapAllLinesLocal={handleBootstrapAllLinesLocal}
          onToggleStationPassingTrack={handleToggleStationPassingTrack}
          onAutoResolveCorridor={handleAutoResolveCorridor}
        />,
        dockHost
      )
    : null;

  return (
    <>
      {siderContent}
      {stageLoadGuardHud}
      {stageRulerHud}
      {stageRidershipHud}
      {bottomDockContent}
      <ServicePatternModals
        ref={serviceModalsRef}
        graph={graph}
        lines={lines}
        stations={stations}
        sections={sections}
        stationMap={stationMap}
        proOps={reconciledState.proOps}
        brokenConnectionIds={reconciledState.brokenConnectionIds}
        language={language}
        targetLineId={targetLineId}
        onChangeTargetLineId={setTargetLineId}
        onCommitDoc={commitDoc}
        onSelectPattern={setSelectedPatternId}
        onSetCorridorLineId={setCorridorLineId}
        onSetAxisMode={setAxisMode}
        onSwitchToConnectionsTab={() => setActiveTab('connections')}
      />
    </>
  );
};

export default ProWorkspace;
