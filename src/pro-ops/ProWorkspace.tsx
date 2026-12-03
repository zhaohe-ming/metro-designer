import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Modal, message } from 'antd';
import { isJunctionStation, Line, MapSettings, Section, Station } from '../types';
import { MapGraph } from '../lib/graphOps';
import { CanvasOverlayRenderContext } from '../components/Canvas';
import ElasticCapsuleTabs from '../components/ElasticCapsuleTabs';
import { isAndroidClient, saveAndroidExport } from '../lib/androidClient';
import { hasDesktopBridge, saveDesktopExport } from '../lib/desktopClient';
import { sanitizeProjectFilename } from '../lib/projectFile';
import { createId } from '../utils/id';
import ProCanvasOverlay from './ProCanvasOverlay';
import MareyChartView from './MareyChartView';
import ProSelect from './ProSelect';
import RidershipPanel from './RidershipPanel';
import {
  buildRidershipCsv,
  clearRidershipBaseline,
  computeRidershipDiff,
  createRidershipBaselineSnapshot,
  loadRidershipBaseline,
  resolveRidershipConfig,
  RidershipBaselineSnapshot,
  saveRidershipBaseline,
  solveNetworkRidership
} from './ridership';
import { buildRidershipReportSvg } from './ridershipExport';
import {
  getDemandZoneKindLabel,
  getDistanceSourceLabel,
  getRidershipScenarioLabel,
  getRollingStockLabel,
  getServiceCategoryLabel,
  getServiceCategoryShortLabel,
  getStationDisplayLabel,
  getStationTypeInfo,
  getTurnbackModeLabel,
  ProLanguage
} from './i18n';
import {
  calibrateMetersPerUnitBetweenPoints,
  computeNetworkMileageSummary,
  sectionDistance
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
  formatClockSec,
  recommendOptimalPhaseOffset,
  solveNetworkTimetable
} from './timetable';
import {
  compileServiceSegments,
  detectTerminalThroughCandidates,
  findLineStationPath,
  isSameLineContinuation,
  reverseServiceSegments,
  toggleSegmentStopAtStep
} from './throughService';
import { applyQuadTrackRange, listQuadTrackZones } from './trackLayout';
import {
  applyStationType,
  applyTurnbackMode,
  cloneProOpsDocument,
  createDefaultLineSpec,
  createEmptyProOpsDocument,
  DEFAULT_FAST_TRACK_CATEGORIES,
  DEFAULT_PRO_TIMETABLE_CONFIG,
  DEFAULT_STATION_TYPE,
  FAST_SERVICE_CATEGORIES,
  LEGACY_PASSING_STATION_TYPE,
  makeCanonicalLinePairKey,
  normalizeProOpsDocument,
  ProDemandZone,
  ProDemandZoneKind,
  ProOpsDocument,
  ProRidershipConfig,
  ProRidershipOverlayMode,
  ProRollingStockCode,
  ProRouteStep,
  ProServiceCategory,
  ProServicePattern,
  ProServiceSegment,
  ProStationRole,
  ProStationType,
  ProTrackConnection,
  ProTurnbackMode,
  resolveStationCapability,
  ROLLING_STOCK_PRESETS,
  sectionTracksPerDirection,
  SERVICE_CATEGORY_ORDER,
  STATION_TYPE_ORDER,
  STATION_TYPE_TEMPLATES,
  stationCanOvertake
} from './types';
import './proOps.css';

/** 多段直通编排弹窗中的一段草稿 */
interface ThroughDraftSegment {
  lineId: string;
  fromStationId: string;
  toStationId: string;
  code: string;
  category: ProServiceCategory;
  /** all = 站站停；major = 只停换乘站与段终点；ends = 只停段终点 */
  stopRule: 'all' | 'major' | 'ends';
  /** 从上一段驶入本段经由的跨线连接；为空表示同线变更车种 */
  viaConnectionId?: string;
}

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
  isMobileCompact: boolean;
  siderHost: HTMLElement | null;
  stageHost: HTMLElement | null;
  dockHost: HTMLElement | null;
  onProOpsChange: (next: ProOpsDocument) => void;
  onExitProMode: () => void;
  onBindCanvasBridge: (bridge: ProCanvasBridge | null) => void;
  onBindUndoBridge: (bridge: ProUndoBridge | null) => void;
}

interface ProNumberInputProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  allowDecimal?: boolean;
  allowZero?: boolean;
  unitSuffix?: string;
  style?: React.CSSProperties;
}

const ProNumberInput: React.FC<ProNumberInputProps> = ({
  value,
  onChange,
  min = 0,
  max = 100000,
  allowDecimal = false,
  allowZero = false,
  unitSuffix,
  style
}) => {
  const [text, setText] = useState<string>(() => String(value));
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setText(String(value));
    }
  }, [value]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let raw = e.target.value.replace(/[^\d.]/g, '');
    if (!allowDecimal) {
      raw = raw.replace(/\./g, '');
    } else {
      const firstDot = raw.indexOf('.');
      if (firstDot >= 0) {
        raw = raw.slice(0, firstDot + 1) + raw.slice(firstDot + 1).replace(/\./g, '');
      }
    }

    if (raw === '' || raw === '.') {
      setText('0');
      if (allowZero) {
        onChange(0);
      }
      return;
    }

    if (text === '0' && raw.length === 2 && !raw.includes('.')) {
      if (raw.startsWith('0') && raw[1] !== '0') {
        raw = raw.slice(1);
      } else if (raw.endsWith('0') && raw[0] !== '0') {
        raw = raw[0];
      }
    } else if (raw.length > 1 && raw.startsWith('0') && raw[1] !== '.') {
      raw = raw.replace(/^0+/, '') || '0';
    }

    setText(raw);
    if (raw.endsWith('.')) return;

    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;

    if (parsed === 0) {
      if (allowZero) onChange(0);
      return;
    }

    const clamped = Math.min(max, Math.max(allowZero ? 0 : min, parsed));
    if (parsed >= (allowZero ? 0 : min)) {
      onChange(clamped);
    }
  };

  const handleBlur = () => {
    focusedRef.current = false;
    const parsed = Number(text);
    const effectiveMin = allowZero ? 0 : min;
    const safe = Number.isFinite(parsed)
      ? Math.min(max, Math.max(effectiveMin, parsed))
      : effectiveMin;
    const rounded = allowDecimal ? Math.round(safe * 100) / 100 : Math.round(safe);
    setText(String(rounded));
    if (rounded !== value) {
      onChange(rounded);
    }
  };

  const inputEl = (
    <input
      type="text"
      inputMode={allowDecimal ? 'decimal' : 'numeric'}
      className="pro-input"
      style={style}
      value={text}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={handleChange}
      onBlur={handleBlur}
    />
  );

  if (!unitSuffix) return inputEl;
  return (
    <div className="pro-input-unit-wrap">
      {inputEl}
      <span className="pro-input-unit-wrap__suffix">{unitSuffix}</span>
    </div>
  );
};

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
  isMobileCompact,
  siderHost,
  stageHost,
  dockHost,
  onProOpsChange,
  onExitProMode,
  onBindCanvasBridge,
  onBindUndoBridge
}) => {
  const isEn = language === 'en-US';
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
      const prev = docRef.current;
      const rawNext = typeof updater === 'function' ? updater(prev) : updater;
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
    [graph, onProOpsChange]
  );

  const handleProUndo = useCallback(() => {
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

  const [shortTurnModalOpen, setShortTurnModalOpen] = useState(false);
  const [stStartId, setStStartId] = useState<string>('');
  const [stEndId, setStEndId] = useState<string>('');

  const [throughModalOpen, setThroughModalOpen] = useState(false);
  const [thSegments, setThSegments] = useState<ThroughDraftSegment[]>([]);

  // 方向别复复线区段批量设置
  const [quadLineId, setQuadLineId] = useState<string>(() => lines[0]?.id || '');
  const [quadFromId, setQuadFromId] = useState<string>('');
  const [quadToId, setQuadToId] = useState<string>('');
  const [quadFastCats, setQuadFastCats] = useState<ProServiceCategory[]>(() => [...DEFAULT_FAST_TRACK_CATEGORIES]);

  const [connFromLineId, setConnFromLineId] = useState<string>(() => lines[0]?.id || '');
  const [connFromStationId, setConnFromStationId] = useState<string>('');
  const [connToLineId, setConnToLineId] = useState<string>(() => lines[1]?.id || lines[0]?.id || '');
  const [connToStationId, setConnToStationId] = useState<string>('');
  const [connDistanceM, setConnDistanceM] = useState<number>(180);
  const [connSpeedKmh, setConnSpeedKmh] = useState<number>(45);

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

  // 客流预测求解器：仅在打开「客流」页签或开启画布热力叠层时按需运行（零后台开销）；
  // 使用 useDeferredValue 原子化降级高开销重算，避免大线网滑块拖动/画笔涂抹阻塞主线程。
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
  const deferredRidershipInputs = useDeferredValue(ridershipSolveInputs);
  const ridershipResult = useMemo(() => {
    if (!shouldComputeRidership) return null;
    return solveNetworkRidership(deferredRidershipInputs);
  }, [shouldComputeRidership, deferredRidershipInputs]);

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
    const firstSectionStep = created[0].routeSteps.find((s) => s.kind === 'section');
    const firstLineId =
      firstSectionStep && firstSectionStep.kind === 'section'
        ? firstSectionStep.lineId
        : lines[0]?.id || '';
    commitDoc((prev) => ({
      ...prev,
      servicePatterns: [...prev.servicePatterns, ...created]
    }));
    if (!hadExisting) {
      setSelectedPatternId(created[0].id);
      setCorridorLineId(firstLineId);
      message.success(
        isEn
          ? `Generated ${created.length} local service patterns across the network`
          : `已为全网各主支线及区段生成 ${created.length} 条普通车交路`
      );
    } else {
      setSelectedPatternId((prev) => prev || created[0].id);
      setCorridorLineId((prev) => prev || firstLineId);
      message.success(
        isEn
          ? `Added ${created.length} local patterns for the remaining ${coveredLineCount} lines`
          : `已为其余 ${coveredLineCount} 条线路补齐 ${created.length} 条普通车交路`
      );
    }
  };

  const handleAddLocalPattern = () => {
    if (!targetLineId) return;
    const p = createLineAllStopPattern(graph, targetLineId, targetVariantKey || undefined);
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
    const rawExpress = createLineExpressPattern(graph, targetLineId, targetVariantKey || undefined);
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

  const openShortTurnBuilder = () => {
    const line = lines.find((l) => l.id === targetLineId);
    if (!line || line.stationIds.length < 2) {
      message.warning(
        isEn ? 'Select a line with at least 2 stations first' : '请先选择一条至少含 2 座车站的线路'
      );
      return;
    }
    setStStartId(line.stationIds[0]);
    setStEndId(
      line.stationIds[Math.min(line.stationIds.length - 1, Math.max(1, Math.floor(line.stationIds.length * 0.6)))]
    );
    setShortTurnModalOpen(true);
  };

  const handleConfirmShortTurn = () => {
    const line = lines.find((l) => l.id === targetLineId);
    if (!line || !stStartId || !stEndId) return;
    const steps = buildOrderedLineSteps(graph, line.id, {
      startStationId: stStartId,
      endStationId: stEndId
    });
    if (steps.length === 0) {
      message.error(
        isEn
          ? 'Selected endpoints are not connected on this line. Pick stations within the same connected segment.'
          : '所选起止站在本线上处于不连通分段或无法连通，请选择同一连通区段内的车站'
      );
      return;
    }
    const stationMap = new Map(stations.map((s) => [s.id, s]));
    const sName = stationMap.get(stStartId)?.name || (isEn ? 'Origin' : '起点');
    const eName = stationMap.get(stEndId)?.name || (isEn ? 'Terminus' : '终点');
    const pattern: ProServicePattern = {
      id: createId(),
      name:
        stStartId === stEndId
          ? isEn
            ? `${line.name} Loop (from ${sName})`
            : `${line.name} 双向环行 (${sName}始发)`
          : isEn
            ? `${line.name} Short-turn (${sName}-${eName})`
            : `${line.name} 区间 (${sName}-${eName})`,
      code: stStartId === stEndId ? (isEn ? 'Loop' : '环行') : isEn ? 'Short' : '区间',
      color: line.color,
      category: stStartId === stEndId ? 'local' : 'short_turn',
      stopAtStart: true,
      routeSteps: steps,
      headwaySec: 300,
      firstDepartureOffsetSec: 120,
      autoOvertake: true,
      bidirectional: true
    };
    // 起止站尚无折返能力时补上站后折返（站型不变）
    const withTurnback = (prof: ProOpsDocument['stationProfiles'][string] | undefined) =>
      resolveStationCapability(prof).turnback === 'none' ? applyTurnbackMode(prof, 'rear') : prof || {};
    commitDoc((prev) => ({
      ...prev,
      stationProfiles: {
        ...prev.stationProfiles,
        [stStartId]: withTurnback(prev.stationProfiles[stStartId]),
        [stEndId]: withTurnback(prev.stationProfiles[stEndId])
      },
      servicePatterns: [...prev.servicePatterns, pattern]
    }));
    setSelectedPatternId(pattern.id);
    setCorridorLineId(line.id);
    setShortTurnModalOpen(false);
    message.success(isEn ? `Created pattern "${pattern.name}"` : `已创建交路「${pattern.name}」`);
  };

  const quadZones = useMemo(() => listQuadTrackZones(graph, reconciledState.proOps), [graph, reconciledState.proOps]);

  const handleApplyQuadRange = (tracksPerDirection: number) => {
    if (!quadLineId || !quadFromId || !quadToId || quadFromId === quadToId) {
      message.warning(
        isEn
          ? 'Select two different stations on the same line for the quad-track range'
          : '请选择同一条线上的两座不同车站作为复复线区段起止'
      );
      return;
    }
    const res = applyQuadTrackRange(graph, docRef.current, {
      lineId: quadLineId,
      fromStationId: quadFromId,
      toStationId: quadToId,
      tracksPerDirection,
      fastTrackCategories: quadFastCats
    });
    if (!res) {
      message.error(
        isEn ? 'Selected stations are not connected on this line' : '所选两站在本线上不连通'
      );
      return;
    }
    commitDoc(res.next);
    const fromName = stations.find((st) => st.id === quadFromId)?.name || '';
    const toName = stations.find((st) => st.id === quadToId)?.name || '';
    message.success(
      tracksPerDirection >= 2
        ? isEn
          ? `Set ${res.sectionIds.length} sections (${fromName} — ${toName}) to directional quad-track`
          : `已将「${fromName} — ${toName}」${res.sectionIds.length} 个区间设为方向别复复线`
        : isEn
          ? `Reverted "${fromName} — ${toName}" to standard double-track`
          : `已将「${fromName} — ${toName}」恢复为普通复线`
    );
  };

  // 识别两线路在相邻车站间并行重叠的区间走廊（用于让用户清晰切换「各自独立双隧」vs「共线共轨运行」）
  const parallelOverlapCorridors = useMemo(() => {
    const pairnorm = (a: string, b: string) => (a < b ? `${a}::${b}` : `${b}::${a}`);
    const stationMapLocal = new Map(stations.map((s) => [s.id, s]));
    const lineEdgeSets = new Map<string, Map<string, [string, string]>>();
    sections.forEach((sec) => {
      let m = lineEdgeSets.get(sec.lineId);
      if (!m) {
        m = new Map();
        lineEdgeSets.set(sec.lineId, m);
      }
      m.set(pairnorm(sec.startStationId, sec.endStationId), [sec.startStationId, sec.endStationId]);
    });

    const items: Array<{
      pairKey: string;
      lineA: Line;
      lineB: Line;
      sharedSectionCount: number;
      sampleRangeText: string;
      isSharedTrack: boolean;
    }> = [];
    const activeSharedSet = new Set(reconciledState.proOps.sharedTrackLinePairs || []);

    for (let i = 0; i < lines.length; i += 1) {
      for (let j = i + 1; j < lines.length; j += 1) {
        const edgesA = lineEdgeSets.get(lines[i].id);
        const edgesB = lineEdgeSets.get(lines[j].id);
        if (!edgesA || !edgesB) continue;
        const commonStations = new Set<string>();
        let overlapCount = 0;
        edgesA.forEach(([u, v], ek) => {
          if (edgesB.has(ek)) {
            overlapCount += 1;
            commonStations.add(u);
            commonStations.add(v);
          }
        });
        if (overlapCount === 0) continue;
        const stNames = Array.from(commonStations)
          .map((sid) => stationMapLocal.get(sid)?.name || sid)
          .filter(Boolean);
        const sampleRangeText =
          stNames.length >= 2
            ? isEn
              ? `${stNames[0]} — ${stNames[stNames.length - 1]} (${overlapCount} shared sections)`
              : `${stNames[0]} — ${stNames[stNames.length - 1]}（重叠 ${overlapCount} 区间）`
            : isEn
              ? `${overlapCount} shared sections`
              : `重叠 ${overlapCount} 区间`;
        const pk = makeCanonicalLinePairKey(lines[i].id, lines[j].id);
        items.push({
          pairKey: pk,
          lineA: lines[i],
          lineB: lines[j],
          sharedSectionCount: overlapCount,
          sampleRangeText,
          isSharedTrack: activeSharedSet.has(pk)
        });
      }
    }
    return items;
  }, [lines, sections, stations, reconciledState.proOps.sharedTrackLinePairs, isEn]);

  const handleToggleSharedTrackPair = (pairKeyStr: string, lineAName: string, lineBName: string) => {
    const currentlyShared = Boolean(reconciledState.proOps.sharedTrackLinePairs?.includes(pairKeyStr));
    commitDoc((prev) => {
      const set = new Set(prev.sharedTrackLinePairs || []);
      if (set.has(pairKeyStr)) set.delete(pairKeyStr);
      else set.add(pairKeyStr);
      return {
        ...prev,
        sharedTrackLinePairs: Array.from(set)
      };
    });
    message.success(
      currentlyShared
        ? isEn
          ? `Set "${lineAName} ∥ ${lineBName}" to independent twin tunnels (separate diagrams)`
          : `已将「${lineAName} ∥ ${lineBName}」恢复为各自独立双隧（运行图互不混入）`
        : isEn
          ? `Set "${lineAName} ∥ ${lineBName}" to shared tracks (merged timetable & headway check)`
          : `已将「${lineAName} ∥ ${lineBName}」设为共线共轨运行（合并运行图与追踪检算）`
    );
  };

  // 直通候选：两线在同一站终止、进站方向对向可接续（东京式相互直通的典型形态）
  const terminalThroughCandidates = useMemo(
    () => detectTerminalThroughCandidates(graph, reconciledState.proOps.trackConnections),
    [graph, reconciledState.proOps.trackConnections]
  );

  const terminalPairKeys = useMemo(
    () =>
      new Set(
        terminalThroughCandidates.map((c) => `${c.stationId}::${makeCanonicalLinePairKey(c.lineA.id, c.lineB.id)}`)
      ),
    [terminalThroughCandidates]
  );

  const sharedJunctionCandidates = useMemo(() => {
    const stationMap = new Map(stations.map((s) => [s.id, s]));
    const existingSet = new Set(
      reconciledState.proOps.trackConnections.map(
        (c) => `${c.fromLineId}:${c.fromStationId}->${c.toLineId}:${c.toStationId}`
      )
    );
    const items: Array<{
      stationId: string;
      stationName: string;
      lineA: Line;
      lineB: Line;
    }> = [];
    for (let i = 0; i < lines.length; i += 1) {
      for (let j = i + 1; j < lines.length; j += 1) {
        const setB = new Set(lines[j].stationIds);
        lines[i].stationIds.forEach((sid) => {
          if (!setB.has(sid)) return;
          const keyAB = `${lines[i].id}:${sid}->${lines[j].id}:${sid}`;
          const keyBA = `${lines[j].id}:${sid}->${lines[i].id}:${sid}`;
          if (existingSet.has(keyAB) || existingSet.has(keyBA)) return;
          if (terminalPairKeys.has(`${sid}::${makeCanonicalLinePairKey(lines[i].id, lines[j].id)}`)) return;
          const st = stationMap.get(sid);
          if (st) {
            items.push({
              stationId: sid,
              stationName: st.name,
              lineA: lines[i],
              lineB: lines[j]
            });
          }
        });
      }
    }
    return items;
  }, [lines, stations, reconciledState.proOps.trackConnections, terminalPairKeys]);

  const handleQuickAddSameStationJunction = (stationId: string, stationName: string, lineA: Line, lineB: Line) => {
    const conn: ProTrackConnection = {
      id: createId(),
      name: `${stationName} (${lineA.name}⇄${lineB.name})`,
      kind: 'same_station_junction',
      fromLineId: lineA.id,
      fromStationId: stationId,
      toLineId: lineB.id,
      toStationId: stationId,
      fromStationNameHint: stationName,
      toStationNameHint: stationName,
      distanceMeters: 180,
      speedLimitKmh: 45,
      bidirectional: true
    };
    commitDoc((prev) => ({
      ...prev,
      trackConnections: [...prev.trackConnections, conn]
    }));
    message.success(
      isEn ? `Enabled track junction "${conn.name}"` : `已启用跨线道岔「${conn.name}」`
    );
  };

  const handleCreateCustomConnection = () => {
    if (!connFromLineId || !connFromStationId || !connToLineId || !connToStationId) {
      message.warning(
        isEn
          ? 'Select both origin and target lines and stations'
          : '请完整选择跨线连接的两端线路与车站'
      );
      return;
    }
    if (connFromLineId === connToLineId && connFromStationId === connToStationId) {
      message.warning(
        isEn
          ? 'Both ends cannot be the same station on the same line'
          : '跨线连接两端不能是同一条线路的同一车站'
      );
      return;
    }
    const stationMap = new Map(stations.map((s) => [s.id, s]));
    const lineMap = new Map(lines.map((l) => [l.id, l]));
    const sFrom = stationMap.get(connFromStationId);
    const sTo = stationMap.get(connToStationId);
    const lFrom = lineMap.get(connFromLineId);
    const lTo = lineMap.get(connToLineId);
    const isSameSt = connFromStationId === connToStationId;
    const conn: ProTrackConnection = {
      id: createId(),
      name: isSameSt
        ? `${sFrom?.name || ''} (${lFrom?.name || ''}⇄${lTo?.name || ''})`
        : isEn
          ? `${sFrom?.name || ''}—${sTo?.name || ''} Link`
          : `${sFrom?.name || ''}—${sTo?.name || ''} 联络线`,
      kind: isSameSt ? 'same_station_junction' : 'inter_station_link',
      fromLineId: connFromLineId,
      fromStationId: connFromStationId,
      toLineId: connToLineId,
      toStationId: connToStationId,
      fromStationNameHint: sFrom?.name,
      toStationNameHint: sTo?.name,
      distanceMeters: Math.max(15, Math.round(connDistanceM || 180)),
      speedLimitKmh: Math.max(15, Math.min(200, Math.round(connSpeedKmh || 45))),
      bidirectional: true
    };
    commitDoc((prev) => ({
      ...prev,
      trackConnections: [...prev.trackConnections, conn]
    }));
    message.success(
      isEn ? `Added track connection "${conn.name}"` : `已添加轨行连接「${conn.name}」`
    );
  };

  // ==================== 多段直通交路编排（跨线直通 / 途中变更车种） ====================
  const validConnections = useMemo(
    () => reconciledState.proOps.trackConnections.filter((c) => !reconciledState.brokenConnectionIds.has(c.id)),
    [reconciledState.proOps.trackConnections, reconciledState.brokenConnectionIds]
  );

  /**
   * 从 fromStationId 出发、在本线上走得最远的端点站（新段默认终点）。
   * avoidStationId：上一段进站方向的前一站，同线续段不折回（第一步不走向它）。
   */
  const farthestLineEnd = useCallback(
    (lineId: string, fromStationId: string, avoidStationId?: string): string => {
      const line = lines.find((l) => l.id === lineId);
      if (!line) return fromStationId;
      const degree = new Map<string, number>();
      sections
        .filter((sec) => sec.lineId === lineId)
        .forEach((sec) => {
          degree.set(sec.startStationId, (degree.get(sec.startStationId) || 0) + 1);
          degree.set(sec.endStationId, (degree.get(sec.endStationId) || 0) + 1);
        });
      let best = fromStationId;
      let bestLen = 0;
      degree.forEach((deg, sid) => {
        if (deg !== 1 || sid === fromStationId) return;
        const path = findLineStationPath(graph, lineId, fromStationId, sid);
        if (path && avoidStationId && path[0]?.toId === avoidStationId) return;
        if (path && path.length > bestLen) {
          best = sid;
          bestLen = path.length;
        }
      });
      if (bestLen === 0) {
        // 不折回时已无端点可去（上一段已到线路尽头）：退回不限方向
        if (avoidStationId) {
          degree.forEach((deg, sid) => {
            if (deg !== 1 || sid === fromStationId) return;
            const path = findLineStationPath(graph, lineId, fromStationId, sid);
            if (path && path.length > bestLen) {
              best = sid;
              bestLen = path.length;
            }
          });
          if (bestLen > 0) return best;
        }
        const others = line.stationIds.filter((sid) => sid !== fromStationId);
        return others[others.length - 1] || fromStationId;
      }
      return best;
    },
    [graph, lines, sections]
  );

  /** 草稿段终点的进站前一站（同线续段据此避免折回） */
  const stationBeforeSegmentEnd = useCallback(
    (seg: ThroughDraftSegment): string | undefined => {
      const path = findLineStationPath(graph, seg.lineId, seg.fromStationId, seg.toStationId);
      return path && path.length > 0 ? path[path.length - 1].fromId : undefined;
    },
    [graph]
  );

  /** 第 k 段可选的接续方式：同线变更车种，或上一段所在线路上的各处跨线连接 */
  const connectionOptionsFrom = useCallback(
    (prevLineId: string) =>
      validConnections
        .map((c) => {
          if (c.fromLineId === prevLineId) {
            return { conn: c, prevStationId: c.fromStationId, lineId: c.toLineId, startStationId: c.toStationId };
          }
          if (c.bidirectional && c.toLineId === prevLineId) {
            return { conn: c, prevStationId: c.toStationId, lineId: c.fromLineId, startStationId: c.fromStationId };
          }
          return null;
        })
        .filter((item): item is { conn: ProTrackConnection; prevStationId: string; lineId: string; startStationId: string } =>
          Boolean(item)
        ),
    [validConnections]
  );

  const openThroughRunningBuilder = () => {
    const first = validConnections[0];
    if (first) {
      const fromLine = lines.find((l) => l.id === first.fromLineId);
      const start = fromLine ? farthestLineEnd(first.fromLineId, first.fromStationId) : first.fromStationId;
      const defaultThroughCode = isEn ? 'Through' : '直通';
      setThSegments([
        { lineId: first.fromLineId, fromStationId: start, toStationId: first.fromStationId, code: defaultThroughCode, category: 'through', stopRule: 'all' },
        {
          lineId: first.toLineId,
          fromStationId: first.toStationId,
          toStationId: farthestLineEnd(first.toLineId, first.toStationId),
          code: defaultThroughCode,
          category: 'through',
          stopRule: 'all',
          viaConnectionId: first.id
        }
      ]);
    } else {
      // 没有跨线连接时，仍可在同一条线上途中变更车种（如 急行 → 各停）
      const line = lines.find((l) => l.id === targetLineId) || lines[0];
      if (!line || line.stationIds.length < 3) {
        setActiveTab('connections');
        message.info(
          isEn
            ? 'Shared stations are not track-connected: enable a track junction or link under Connections first.'
            : '共站换乘不等于轨道连通：跨线直通请先在「跨线连接」页启用跨线道岔或联络线'
        );
        return;
      }
      const start = line.stationIds[0];
      const end = farthestLineEnd(line.id, start);
      const mid = findLineStationPath(graph, line.id, start, end);
      const midId = mid && mid.length >= 2 ? mid[Math.floor(mid.length / 2) - 1].toId : line.stationIds[1];
      setThSegments([
        { lineId: line.id, fromStationId: start, toStationId: midId, code: isEn ? 'Express' : '急行', category: 'express', stopRule: 'major' },
        { lineId: line.id, fromStationId: midId, toStationId: end, code: isEn ? 'Local' : '各停', category: 'local', stopRule: 'all' }
      ]);
    }
    setThroughModalOpen(true);
  };

  const stationLineCounts = useMemo(() => {
    const counts = new Map<string, number>();
    lines.forEach((l) => {
      new Set(l.stationIds).forEach((sid) => counts.set(sid, (counts.get(sid) || 0) + 1));
    });
    return counts;
  }, [lines]);

  /** 草稿段 → 数据段（按停站方式写出停站表） */
  const draftToSegments = useCallback(
    (drafts: ThroughDraftSegment[]): ProServiceSegment[] =>
      drafts.map((d, k) => {
        const viaConn = d.viaConnectionId ? validConnections.find((c) => c.id === d.viaConnectionId) : undefined;
        const enteredByLink = k > 0 && viaConn?.kind === 'inter_station_link';
        const base = {
          lineId: d.lineId,
          fromStationId: d.fromStationId,
          toStationId: d.toStationId,
          code: d.code.trim() || '直通',
          category: d.category,
          ...(k > 0 && d.viaConnectionId ? { viaConnectionId: d.viaConnectionId } : {})
        };
        if (d.stopRule === 'all') return { ...base, stopMode: 'all' as const, stopStationIds: [] };
        const path = findLineStationPath(graph, d.lineId, d.fromStationId, d.toStationId) || [];
        const stops: string[] = enteredByLink ? [d.fromStationId] : [];
        path.forEach((p, i) => {
          const isEnd = i === path.length - 1;
          if (isEnd || (d.stopRule === 'major' && (stationLineCounts.get(p.toId) || 1) >= 2)) stops.push(p.toId);
        });
        return { ...base, stopMode: 'list' as const, stopStationIds: stops };
      }),
    [graph, stationLineCounts, validConnections]
  );

  const throughDraftCheck = useMemo(() => {
    if (!throughModalOpen || thSegments.length === 0) return { routeSteps: [] as ProRouteStep[], issues: [] as string[] };
    const segs = draftToSegments(thSegments);
    const compiled = compileServiceSegments({
      graph,
      segments: segs,
      connections: validConnections
    });
    const issues = compiled.issues.map((iss) => iss.message);
    thSegments.forEach((d, k) => {
      if (d.fromStationId === d.toStationId) {
        issues.push(
          isEn
            ? `Segment ${k + 1} has identical origin and destination`
            : `第 ${k + 1} 段起止站相同`
        );
      }
    });
    return { routeSteps: compiled.routeSteps, issues };
  }, [throughModalOpen, thSegments, draftToSegments, graph, validConnections, isEn]);

  const patchThroughSegment = (k: number, patch: Partial<ThroughDraftSegment>) => {
    setThSegments((prev) => {
      const next = prev.map((seg, idx) => (idx === k ? { ...seg, ...patch } : seg));
      // 上一段终点变了：同线接续的下一段起点随之移动
      if (patch.toStationId && next[k + 1] && !next[k + 1].viaConnectionId && next[k + 1].lineId === next[k].lineId) {
        next[k + 1] = { ...next[k + 1], fromStationId: patch.toStationId };
      }
      return next;
    });
  };

  const setThroughSegmentVia = (k: number, viaValue: string) => {
    setThSegments((prev) => {
      const next = [...prev];
      const prevSeg = next[k - 1];
      if (!prevSeg) return prev;
      if (viaValue === '__same__') {
        next[k] = {
          ...next[k],
          viaConnectionId: undefined,
          lineId: prevSeg.lineId,
          fromStationId: prevSeg.toStationId,
          toStationId: farthestLineEnd(prevSeg.lineId, prevSeg.toStationId, stationBeforeSegmentEnd(prevSeg))
        };
        return next;
      }
      const opt = connectionOptionsFrom(prevSeg.lineId).find((o) => o.conn.id === viaValue);
      if (!opt) return prev;
      next[k - 1] = { ...prevSeg, toStationId: opt.prevStationId };
      next[k] = {
        ...next[k],
        viaConnectionId: opt.conn.id,
        lineId: opt.lineId,
        fromStationId: opt.startStationId,
        toStationId: farthestLineEnd(opt.lineId, opt.startStationId)
      };
      return next;
    });
  };

  const appendThroughSegment = () => {
    setThSegments((prev) => {
      const last = prev[prev.length - 1];
      if (!last) return prev;
      return [
        ...prev,
        {
          lineId: last.lineId,
          fromStationId: last.toStationId,
          toStationId: farthestLineEnd(last.lineId, last.toStationId, stationBeforeSegmentEnd(last)),
          code: isEn ? 'Local' : '各停',
          category: 'local',
          stopRule: 'all'
        }
      ];
    });
  };

  const handleConfirmThroughPattern = () => {
    if (thSegments.length === 0) return;
    if (throughDraftCheck.issues.length > 0) {
      message.error(throughDraftCheck.issues[0]);
      return;
    }
    const segs = draftToSegments(thSegments);
    const lineMap = new Map(lines.map((l) => [l.id, l]));
    const lineNames = Array.from(new Set(segs.map((sg) => lineMap.get(sg.lineId)?.name || sg.lineId)));
    const codes = segs.map((sg) => sg.code).filter((c, i, arr) => i === 0 || arr[i - 1] !== c);
    const crossesLines = new Set(segs.map((sg) => sg.lineId)).size > 1;
    const pattern: ProServicePattern = {
      id: createId(),
      name: `${lineNames.join('-')} ${codes.join('→')}`.slice(0, 64),
      code: (codes.length === 1 ? codes[0] : codes.join('→')).slice(0, 16),
      color: '#7c3aed',
      category: crossesLines ? 'through' : segs[0].category,
      stopAtStart: true,
      routeSteps: throughDraftCheck.routeSteps,
      headwaySec: 600,
      firstDepartureOffsetSec: 90,
      autoOvertake: segs.some((sg) => !FAST_SERVICE_CATEGORIES.includes(sg.category)),
      bidirectional: true,
      segments: segs
    };

    commitDoc((prev) => ({
      ...prev,
      servicePatterns: [...prev.servicePatterns, pattern]
    }));
    setSelectedPatternId(pattern.id);
    setAxisMode('pattern');
    setThroughModalOpen(false);
    message.success(
      isEn
        ? `Created ${crossesLines ? 'through-service' : 'multi-segment'} pattern "${pattern.name}"`
        : `已创建${crossesLines ? '跨线直通' : '多段'}交路「${pattern.name}」`
    );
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

            <div className="pro-sider-body">
              {activeTab === 'services' && (
                <>
                  {reconciledState.proOps.servicePatterns.length === 0 && lines.length > 0 && (
                    <div className="pro-card">
                      <div className="pro-card__title">
                        <span>{isEn ? 'Quick Start Service Patterns' : '快速开启运行体系'}</span>
                      </div>
                      <div className="pro-card__hint">
                        {isEn
                          ? 'Express, short-turn, and through-running services attach as separate patterns without adding physical lines.'
                          : '越站快车、大小交路与跨线直通均作为独立交路挂载，不增加物理线路数。'}
                      </div>
                      <button
                        type="button"
                        className="pro-btn pro-btn--primary"
                        onClick={handleBootstrapAllLinesLocal}
                      >
                        {isEn ? 'Generate local service for all lines' : '一键生成各线普通车'}
                      </button>
                    </div>
                  )}

                  <div className="pro-card">
                    <div className="pro-card__title">
                      <span>{isEn ? 'New Service Pattern' : '新建运行交路'}</span>
                    </div>
                    <div className="pro-field">
                      <label>{isEn ? 'Base Physical Line' : '基准物理线路'}</label>
                      <ProSelect
                        value={targetLineId}
                        onChange={(v) => setTargetLineId(v)}
                        ariaLabel={isEn ? 'Base Physical Line' : '基准物理线路'}
                        options={lines.map((l) => ({
                          value: l.id,
                          label: isEn
                            ? `${l.name} (${l.stationIds.length} stops)`
                            : `${l.name}（${l.stationIds.length}站）`
                        }))}
                      />
                    </div>
                    {lineVariants.length > 1 && (
                      <div className="pro-field">
                        <label>{isEn ? 'Corridor Path (Trunk / Branch / Segment)' : '走廊路径（主支线 / 独立区段）'}</label>
                        <ProSelect
                          value={targetVariantKey}
                          onChange={(v) => setTargetVariantKey(v)}
                          ariaLabel={isEn ? 'Corridor Path' : '走廊路径'}
                          options={lineVariants.map((v) => ({
                            value: v.key,
                            label: v.label
                          }))}
                        />
                      </div>
                    )}
                    <div className="pro-quick-grid">
                      <button type="button" className="pro-btn" onClick={handleAddLocalPattern}>
                        {isEn ? '+ All-Stop Local' : '+ 全程普通车'}
                      </button>
                      <button type="button" className="pro-btn" onClick={handleAddExpressPattern}>
                        {isEn ? '+ Express' : '+ 大站快车'}
                      </button>
                      <button type="button" className="pro-btn" onClick={openShortTurnBuilder}>
                        {isEn ? '+ Short / Loop' : '+ 区间 / 环行'}
                      </button>
                      <button
                        type="button"
                        className="pro-btn"
                        onClick={openThroughRunningBuilder}
                        title={
                          isEn
                            ? 'Through-running across lines or mid-route service tier change (Ltd Exp → Express → Local)'
                            : '跨线直通、或在途中变更车种（特急 → 急行 → 各停）'
                        }
                      >
                        {isEn ? '+ Multi-Segment' : '+ 多段直通'}
                      </button>
                    </div>
                    {reconciledState.proOps.servicePatterns.length > 0 && missingLocalLines.length > 0 && (
                      <button
                        type="button"
                        className="pro-btn"
                        style={{ width: '100%' }}
                        onClick={handleBootstrapAllLinesLocal}
                        title={
                          isEn
                            ? 'Add default local service for physical lines that do not yet have one'
                            : '为尚未配置普通车交路的物理线路批量补齐普通车，已配置普通车的线路会自动跳过'
                        }
                      >
                        {isEn
                          ? `Fill Local for Remaining ${missingLocalLines.length} Line(s)`
                          : `一键补齐其余 ${missingLocalLines.length} 线普通车`}
                      </button>
                    )}
                  </div>

                  {reconciledState.proOps.servicePatterns.length > 0 && (
                    <div className="pro-card">
                      <div className="pro-card__title">
                        <span>
                          {isEn
                            ? `Service Patterns (${reconciledState.proOps.servicePatterns.length})`
                            : `已编排交路（${reconciledState.proOps.servicePatterns.length}）`}
                        </span>
                      </div>
                      <div className="pro-pattern-list">
                        {reconciledState.proOps.servicePatterns.map((p) => {
                          const val = validations[p.id];
                          const kin = kinematicsMap[p.id];
                          const isBroken = val?.status === 'broken';
                          const isSel = p.id === selectedPatternId;
                          return (
                            <div
                              key={p.id}
                              className={`pro-pattern-item${isSel ? ' is-selected' : ''}${
                                isBroken ? ' is-broken' : ''
                              }`}
                              onClick={() => setSelectedPatternId(p.id)}
                            >
                              <div className="pro-pattern-item__top">
                                <span className="pro-code-pill" style={{ background: p.color }}>
                                  {p.code}
                                </span>
                                <span className="pro-pattern-item__name">{p.name}</span>
                                {isBroken ? (
                                  <span className="pro-status-tag pro-status-tag--broken">
                                    {isEn ? 'Broken' : '断链待修复'}
                                  </span>
                                ) : null}
                              </div>
                              {!isBroken && kin ? (
                                <div className="pro-pattern-item__metrics">
                                  <span>
                                    {isEn
                                      ? `Every ${(p.headwaySec / 60).toFixed(1).replace(/\.0$/, '')}m`
                                      : `每 ${(p.headwaySec / 60).toFixed(1).replace(/\.0$/, '')} 分`}
                                  </span>
                                  <span>
                                    {isEn
                                      ? `${(kin.oneWayTravelSec / 60).toFixed(1)} min`
                                      : `${(kin.oneWayTravelSec / 60).toFixed(1)} 分`}
                                  </span>
                                  <span>{kin.commercialSpeedKmh} km/h</span>
                                  <span>
                                    {isEn ? `${kin.activeTrains} trains` : `配车 ${kin.activeTrains} 列`}
                                  </span>
                                </div>
                              ) : (
                                <div className="pro-pattern-item__metrics" style={{ color: '#d97706' }}>
                                  <span>
                                    {val?.issues[0]?.message ||
                                      (isEn ? 'Topology changed; click to repair' : '区间拓扑已变更，点击修复')}
                                  </span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {activePattern && (() => {
                    const val = validations[activePattern.id];
                    const kin = kinematicsMap[activePattern.id];
                    const isBroken = val?.status === 'broken';
                    const autoOvertakeOn =
                      typeof activePattern.autoOvertake === 'boolean'
                        ? activePattern.autoOvertake
                        : activePattern.category === 'local' || activePattern.category === 'short_turn';

                    return (
                      <div className={`pro-card${isBroken ? ' pro-card--warn' : ''}`}>
                        <div className="pro-card__title">
                          <span>{isEn ? 'Pattern Settings & Stops' : '交路参数与停靠'}</span>
                          <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                            <button
                              type="button"
                              className="pro-btn pro-btn--sm"
                              onClick={() => handleReversePattern(activePattern)}
                              title={isEn ? 'Reverse running direction' : '反转上下行方向'}
                            >
                              {isEn ? 'Reverse' : '反转'}
                            </button>
                            <button
                              type="button"
                              className="pro-btn pro-btn--sm pro-btn--danger"
                              onClick={() => {
                                commitDoc((prev) => ({
                                  ...prev,
                                  servicePatterns: prev.servicePatterns.filter(
                                    (item) => item.id !== activePattern.id
                                  )
                                }));
                              }}
                            >
                              {isEn ? 'Delete' : '删除'}
                            </button>
                          </div>
                        </div>

                        {isBroken && val && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <div className="pro-card__hint" style={{ color: '#b45309', fontWeight: 600 }}>
                              {isEn
                                ? 'Topology edits broke this route (preserved without silent deletion):'
                                : '检测到线网拓扑修改导致断链（未静默删除交路）：'}
                            </div>
                            {val.issues.slice(0, 3).map((iss, idx) => (
                              <div key={idx} className="pro-card__hint" style={{ color: '#b45309' }}>
                                • {iss.message}
                              </div>
                            ))}
                            <button
                              type="button"
                              className="pro-btn pro-btn--primary pro-btn--sm"
                              onClick={() => handleRepairBrokenPattern(activePattern)}
                            >
                              {isEn ? 'Reconnect Along Current Line' : '沿当前线路首尾重新接续'}
                            </button>
                          </div>
                        )}

                        <div className="pro-field-row">
                          <div className="pro-field">
                            <label>{isEn ? 'Pattern Name' : '交路名称'}</label>
                            <input
                              className="pro-input"
                              value={activePattern.name}
                              onChange={(e) => {
                                const valStr = e.target.value;
                                commitDoc((prev) => ({
                                  ...prev,
                                  servicePatterns: prev.servicePatterns.map((p) =>
                                    p.id === activePattern.id ? { ...p, name: valStr } : p
                                  )
                                }));
                              }}
                            />
                          </div>
                          <div className="pro-field">
                            <label>{isEn ? 'Tier Code' : '种别简称'}</label>
                            <input
                              className="pro-input"
                              maxLength={8}
                              value={activePattern.code}
                              onChange={(e) => {
                                const valStr = e.target.value;
                                commitDoc((prev) => ({
                                  ...prev,
                                  servicePatterns: prev.servicePatterns.map((p) =>
                                    p.id === activePattern.id ? { ...p, code: valStr } : p
                                  )
                                }));
                              }}
                            />
                          </div>
                        </div>

                        <div className="pro-field-row">
                          <div className="pro-field">
                            <label>{isEn ? 'Headway' : '发车间隔'}</label>
                            <ProNumberInput
                              value={activePattern.headwaySec}
                              min={60}
                              max={3600}
                              unitSuffix={isEn ? 's' : '秒'}
                              onChange={(sec) => {
                                commitDoc((prev) => ({
                                  ...prev,
                                  servicePatterns: prev.servicePatterns.map((p) =>
                                    p.id === activePattern.id ? { ...p, headwaySec: sec } : p
                                  )
                                }));
                              }}
                            />
                          </div>
                          <div className="pro-field">
                            <label>{isEn ? 'Phase Offset' : '首班相位偏移'}</label>
                            <ProNumberInput
                              value={activePattern.firstDepartureOffsetSec || 0}
                              min={0}
                              max={3599}
                              allowZero
                              unitSuffix={isEn ? 's' : '秒'}
                              onChange={(offset) => {
                                commitDoc((prev) => ({
                                  ...prev,
                                  servicePatterns: prev.servicePatterns.map((p) =>
                                    p.id === activePattern.id
                                      ? { ...p, firstDepartureOffsetSec: offset }
                                      : p
                                  )
                                }));
                              }}
                            />
                          </div>
                        </div>

                        <div className="pro-quick-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
                          <button
                            type="button"
                            className={`pro-btn pro-btn--sm${activePattern.bidirectional ? ' pro-btn--primary' : ''}`}
                            onClick={() =>
                              commitDoc((prev) => ({
                                ...prev,
                                servicePatterns: prev.servicePatterns.map((p) =>
                                  p.id === activePattern.id ? { ...p, bidirectional: !p.bidirectional } : p
                                )
                              }))
                            }
                            title={
                              isEn
                                ? 'When enabled, schedules both directions (both inner & outer loops); off = one-way'
                                : '开启后同时铺画上下行（环线同时铺画顺时针内环与逆时针外环）；关闭则为单向环行或单向车'
                            }
                          >
                            {activePattern.bidirectional
                              ? isEn
                                ? 'Two-way'
                                : '双向对开'
                              : isEn
                                ? 'One-way'
                                : '单向开行'}
                          </button>
                          <button
                            type="button"
                            className="pro-btn pro-btn--sm"
                            onClick={() => handleAutoOptimizeOffset(activePattern)}
                            title={
                              isEn
                                ? 'Automatically find the departure phase offset that minimizes timetable conflicts and holds'
                                : '自动搜索最小化运行图追踪冲突与待避延时的首班发车错峰秒数'
                            }
                          >
                            {isEn ? 'Auto Phase' : '智能错峰'}
                          </button>
                          <button
                            type="button"
                            className={`pro-btn pro-btn--sm${autoOvertakeOn ? ' pro-btn--primary' : ''}`}
                            onClick={() =>
                              commitDoc((prev) => ({
                                ...prev,
                                servicePatterns: prev.servicePatterns.map((p) =>
                                  p.id === activePattern.id ? { ...p, autoOvertake: !autoOvertakeOn } : p
                                )
                              }))
                            }
                            title={
                              isEn
                                ? 'When enabled, trains on this pattern hold at passing-loop stations to let faster trains overtake'
                                : '开启后，该交路列车在设有越行配线的车站被后方快车追近时会自动延长停站让行'
                            }
                          >
                            {autoOvertakeOn
                              ? isEn
                                ? 'Auto Yield'
                                : '自动让行'
                              : isEn
                                ? 'No Yield'
                                : '不让行'}
                          </button>
                        </div>

                        {activePattern.segments && activePattern.segments.length > 0 && (
                          <div className="pro-segment-list">
                            <div className="pro-card__hint" style={{ fontWeight: 600, color: 'var(--color-text)' }}>
                              {isEn
                                ? `Segments (${activePattern.segments.length})`
                                : `分段车种（${activePattern.segments.length} 段）`}
                            </div>
                            {activePattern.segments.map((sg, idx) => {
                              const prevSg = idx > 0 ? activePattern.segments![idx - 1] : null;
                              const via = prevSg
                                ? isSameLineContinuation(prevSg, sg)
                                  ? isEn
                                    ? 'Same-line tier change'
                                    : '同线变更车种'
                                  : `${isEn ? 'Via ' : '经 '}${
                                      reconciledState.proOps.trackConnections.find((c) => c.id === sg.viaConnectionId)
                                        ?.name || (isEn ? 'Track link' : '跨线连接')
                                    }`
                                : isEn
                                  ? 'Origin'
                                  : '始发';
                              return (
                                <div key={`pseg_${idx}`} className="pro-segment-row">
                                  <div className="pro-segment-row__meta">
                                    <span style={{ color: lineMap.get(sg.lineId)?.color, fontWeight: 700 }}>
                                      {lineMap.get(sg.lineId)?.name || sg.lineId}
                                    </span>{' '}
                                    {stationMap.get(sg.fromStationId)?.name || sg.fromStationNameHint} →{' '}
                                    {stationMap.get(sg.toStationId)?.name || sg.toStationNameHint}
                                    <span className="pro-segment-row__via">
                                      {via} ·{' '}
                                      {sg.stopMode === 'all'
                                        ? isEn
                                          ? 'All stops'
                                          : '站站停'
                                        : isEn
                                          ? `${sg.stopStationIds.length} stops`
                                          : `停 ${sg.stopStationIds.length} 站`}
                                    </span>
                                  </div>
                                  <div className="pro-segment-row__edit">
                                    <input
                                      className="pro-input"
                                      maxLength={8}
                                      value={sg.code}
                                      onChange={(e) => patchPatternSegment(activePattern.id, idx, { code: e.target.value })}
                                    />
                                    <ProSelect
                                      value={sg.category}
                                      searchable={false}
                                      ariaLabel={isEn ? 'Segment service category' : '分段车种类别'}
                                      onChange={(v) =>
                                        patchPatternSegment(activePattern.id, idx, { category: v as ProServiceCategory })
                                      }
                                      options={SERVICE_CATEGORY_ORDER.map((c) => ({
                                        value: c,
                                        label: getServiceCategoryLabel(c, language)
                                      }))}
                                    />
                                    <button
                                      type="button"
                                      className="pro-btn pro-btn--sm"
                                      title={isEn ? 'Set segment to all-stop' : '本段改为站站停'}
                                      disabled={sg.stopMode === 'all'}
                                      onClick={() =>
                                        patchPatternSegment(activePattern.id, idx, { stopMode: 'all', stopStationIds: [] })
                                      }
                                    >
                                      {isEn ? 'All-stop' : '站站停'}
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {!isBroken && kin && kin.visits.length >= 2 && (
                          <>
                            <div className="pro-card__hint">
                              {isEn ? 'Total ' : '全程 '}
                              <strong>{kin.totalDistanceKm} km</strong> · {isEn ? 'Run ' : '纯运行 '}
                              <strong>
                                {(kin.pureRunSec / 60).toFixed(1)} {isEn ? 'm' : '分'}
                              </strong>{' '}
                              + {isEn ? 'Dwell ' : '停站 '}
                              <strong>
                                {(kin.totalIntermediateDwellSec / 60).toFixed(1)} {isEn ? 'm' : '分'}
                              </strong>{' '}
                              · {isEn ? 'Cap ' : '运能 '}
                              <strong>
                                {kin.hourlyCapacityPphpd.toLocaleString()} {isEn ? 'pphpd' : '人/h'}
                              </strong>
                            </div>
                            <div className="pro-visit-list">
                              <div className="pro-visit-row">
                                <div className="pro-visit-row__left">
                                  <span className="pro-visit-row__idx">1</span>
                                  <span className="pro-visit-row__name">{kin.visits[0].stationName}</span>
                                </div>
                                <span className="pro-stop-toggle is-endpoint">
                                  {isEn ? "Orig 0.0'" : "始发 0.0'"}
                                </span>
                              </div>

                              {activePattern.routeSteps.map((step, sIdx) => {
                                const segs = activePattern.segments;
                                const segIdx = step.segmentIndex;
                                const segHeader =
                                  segs && typeof segIdx === 'number' && segs[segIdx] &&
                                  (sIdx === 0 || activePattern.routeSteps[sIdx - 1].segmentIndex !== segIdx) ? (
                                    <div key={`seg_head_${sIdx}`} className="pro-visit-seg-head">
                                      <span className="pro-code-pill" style={{ background: activePattern.color }}>
                                        {segs[segIdx].code}
                                      </span>
                                      <span>
                                        {isEn ? `Seg ${segIdx + 1}` : `第 ${segIdx + 1} 段`} ·{' '}
                                        {lineMap.get(segs[segIdx].lineId)?.name || segs[segIdx].lineId} ·{' '}
                                        {getServiceCategoryLabel(segs[segIdx].category, language)}
                                      </span>
                                    </div>
                                  ) : null;
                                const stepRow = (() => {
                                const isSameStJunction =
                                  step.kind === 'connection' && step.fromStationId === step.toStationId;
                                if (isSameStJunction) {
                                  const toL = lineMap.get(step.toLineId);
                                  return (
                                    <div key={`step_junc_${sIdx}`} className="pro-visit-row">
                                      <div className="pro-visit-row__left">
                                        <span className="pro-visit-row__idx">⇄</span>
                                        <span className="pro-visit-row__name" style={{ color: '#0284c7' }}>
                                          {isEn
                                            ? `Switch to ${toL?.name || step.toLineId}`
                                            : `道岔转入 ${toL?.name || step.toLineId}`}
                                        </span>
                                      </div>
                                      <span className="pro-stop-toggle is-endpoint">
                                        {isEn ? 'Track link' : '跨线轨行'}
                                      </span>
                                    </div>
                                  );
                                }

                                const stName =
                                  stationMap.get(step.toStationId)?.name ||
                                  step.toStationNameHint ||
                                  step.toStationId;
                                const isLast = sIdx === activePattern.routeSteps.length - 1;
                                const matchedSeg = kin.segments.find((sg) => sg.stepIndex === sIdx);
                                const visitTiming = matchedSeg ? kin.visits[matchedSeg.toVisitIndex] : undefined;

                                return (
                                  <div key={`step_visit_${sIdx}`} className="pro-visit-row">
                                    <div className="pro-visit-row__left">
                                      <span className="pro-visit-row__idx">{sIdx + 2}</span>
                                      <span className="pro-visit-row__name">{stName}</span>
                                    </div>
                                    {isLast ? (
                                      <span className="pro-stop-toggle is-endpoint">
                                        {isEn ? 'Term ' : '终到 '}
                                        {visitTiming ? `${(visitTiming.arrivalSec / 60).toFixed(1)}'` : ''}
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        className={`pro-stop-toggle ${step.stopAtEnd ? 'is-stop' : 'is-pass'}`}
                                        onClick={() => handleToggleStepStop(activePattern.id, sIdx)}
                                      >
                                        {step.stopAtEnd
                                          ? `${isEn ? '● Stop ' : '● 停靠 '}${visitTiming ? `${(visitTiming.arrivalSec / 60).toFixed(1)}'` : ''}`
                                          : `${isEn ? '○ Pass ' : '○ 越站 '}${visitTiming?.passSpeedKmh ? `${Math.round(visitTiming.passSpeedKmh)}km/h` : ''}`}
                                      </button>
                                    )}
                                  </div>
                                );
                                })();
                                return segHeader ? (
                                  <React.Fragment key={`step_frag_${sIdx}`}>
                                    {segHeader}
                                    {stepRow}
                                  </React.Fragment>
                                ) : (
                                  stepRow
                                );
                              })}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })()}

                  {activePattern && (() => {
                    const kin = kinematicsMap[activePattern.id];
                    if (!kin || kin.visits.length < 2) return null;
                    const seen = new Set<string>();
                    const rows = kin.visits.filter((v) => {
                      if (seen.has(v.stationId)) return false;
                      seen.add(v.stationId);
                      return !isJunctionStation(stationMap.get(v.stationId));
                    });
                    const passingCount = rows.filter((v) => stationCanOvertake(reconciledState.proOps.stationProfiles[v.stationId])).length;
                    return (
                      <div className="pro-card">
                        <div className="pro-card__title">
                          <span>{isEn ? 'Station Layouts (Passing / Turnback)' : '沿线站型（越行 / 折返配线）'}</span>
                          <span className="pro-sider-header__badge">
                            {isEn ? `${passingCount} overtaking` : `可越行 ${passingCount} 站`}
                          </span>
                        </div>
                        <div className="pro-card__hint">
                          {isEn
                            ? 'Locals auto-hold only at overtaking stations; center-through stations require express trains to pass non-stop.'
                            : '慢车只在「可越行」站型的车站自动待避；带中间通过线的车站要求快车通过不停。'}
                        </div>
                        <div className="pro-station-type-list">
                          {rows.map((v) => {
                            const cap = resolveStationCapability(reconciledState.proOps.stationProfiles[v.stationId]);
                            return (
                              <div key={`stype_${v.stationId}`} className="pro-visit-row" style={{ gap: 6 }}>
                                <div className="pro-visit-row__left">
                                  <span className={`pro-stype-dot${cap.canOvertake ? ' is-on' : ''}`} />
                                  <span className="pro-visit-row__name">{v.stationName}</span>
                                </div>
                                <ProSelect
                                  compact
                                  searchable={false}
                                  value={cap.stationType}
                                  title={getStationDisplayLabel(cap.stationType, cap.turnback, language)}
                                  ariaLabel={`${v.stationName} ${isEn ? 'station layout' : '站型'}`}
                                  onChange={(nextVal) =>
                                    handleSetStationType(v.stationId, nextVal as ProStationType)
                                  }
                                  options={STATION_TYPE_ORDER.map((t) => ({
                                    value: t,
                                    label: getStationTypeInfo(t, language).shortLabel
                                  }))}
                                />
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                </>
              )}

              {activeTab === 'scale' && (
                <>
                  <div className="pro-card">
                    <div className="pro-card__title">
                      <span>{isEn ? 'Scale & Network Mileage' : '标尺与全网里程'}</span>
                      <span className="pro-sider-header__badge">
                        {mileageSummary.totalLineKm} km
                      </span>
                    </div>
                    <div className="pro-card__hint">
                      {isEn
                        ? 'Schematic maps are often not to scale. Distance priority: Manual section override → Line total calibration → Geo coords → Canvas scale estimate. Consider setting a total length below for estimated lines.'
                        : '示意图通常不按比例画，里程按可信度从高到低取：区间手填 → 整线全长标定 → 车站经纬度 → 画布比例尺估算。标「示意估算」的线路建议在下方「车辆制式与信号追踪」里填一个全长。'}
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={reconciledState.proOps.scaleConfig.useGeoDistanceWhenAvailable}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          commitDoc((prev) => ({
                            ...prev,
                            scaleConfig: { ...prev.scaleConfig, useGeoDistanceWhenAvailable: checked }
                          }));
                        }}
                      />
                      <span>
                        {isEn
                          ? 'Use real geodesic distance when stations have geo coordinates'
                          : '车站有经纬度时按真实距离计算（与底图无关）'}
                      </span>
                    </label>
                    {!isGeoMode && (
                      <>
                        <div className="pro-field">
                          <label>
                            {isEn
                              ? 'Canvas Scale: 1 world unit equals (for estimates)'
                              : '画布比例尺：1 世界单位对应实际距离（仅用于示意估算）'}
                          </label>
                          <ProNumberInput
                            value={reconciledState.proOps.scaleConfig.metersPerUnit}
                            min={0}
                            max={10000}
                            allowDecimal
                            allowZero
                            unitSuffix={isEn ? 'm' : '米'}
                            onChange={(v) => {
                              commitDoc((prev) => ({
                                ...prev,
                                scaleConfig: { ...prev.scaleConfig, metersPerUnit: v }
                              }));
                            }}
                          />
                        </div>
                        <button
                          type="button"
                          className={`pro-btn${rulerMode ? ' pro-btn--primary' : ''}`}
                          onClick={() => {
                            setRulerMode((m) => !m);
                            setRulerStations([]);
                          }}
                        >
                          {rulerMode
                            ? isEn
                              ? 'Exit 2-Point Ruler Calibration'
                              : '退出两点标尺校准'
                            : isEn
                              ? '2-Point Canvas Ruler Calibration'
                              : '画布两点标尺校准'}
                        </button>
                      </>
                    )}

                    {mileageSummary.lines.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 2 }}>
                        {mileageSummary.lines.map((lm) => (
                          <div key={lm.lineId} className="pro-visit-row">
                            <div className="pro-visit-row__left">
                              <span
                                style={{
                                  width: 8,
                                  height: 8,
                                  borderRadius: '50%',
                                  background: lm.color,
                                  flexShrink: 0
                                }}
                              />
                              <span className="pro-visit-row__name">{lm.lineName}</span>
                            </div>
                            <span
                              style={{ fontSize: 11, color: 'var(--color-text-muted)', whiteSpace: 'nowrap' }}
                              title={
                                isEn
                                  ? `${lm.stationCount} stops · ${lm.sectionCount} sections`
                                  : `${lm.stationCount} 站 · ${lm.sectionCount} 个区间`
                              }
                            >
                              {lm.lengthKm} km ·{' '}
                              <span
                                style={{ color: lm.source === 'canvas_scale' ? '#b45309' : 'var(--color-text-muted)' }}
                                title={
                                  lm.hasEstimated && lm.source !== 'canvas_scale'
                                    ? isEn
                                      ? 'Some sections are still estimated'
                                      : '部分区间仍为示意估算'
                                    : undefined
                                }
                              >
                                {getDistanceSourceLabel(lm.source, language)}
                                {lm.hasEstimated && lm.source !== 'canvas_scale' ? '*' : ''}
                              </span>
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="pro-card">
                    <div className="pro-card__title">
                      <span>{isEn ? 'Rolling Stock & Signaling' : '车辆制式与信号追踪'}</span>
                    </div>
                    <div className="pro-field">
                      <label>{isEn ? 'Physical Line' : '选择物理线路'}</label>
                      <ProSelect
                        value={targetLineId}
                        onChange={(v) => setTargetLineId(v)}
                        ariaLabel={isEn ? 'Physical Line' : '选择物理线路'}
                        options={lines.map((l) => ({ value: l.id, label: l.name }))}
                      />
                    </div>
                    {targetLineId && (() => {
                      const spec =
                        reconciledState.proOps.lineSpecs[targetLineId] || createDefaultLineSpec('6B');
                      const patchSpec = (patch: Partial<typeof spec>) => {
                        commitDoc((prev) => ({
                          ...prev,
                          lineSpecs: {
                            ...prev.lineSpecs,
                            [targetLineId]: { ...spec, ...patch }
                          }
                        }));
                      };
                      return (
                        <>
                          <div className="pro-field">
                            <label>{isEn ? 'Rolling Stock Preset' : '列车编组制式'}</label>
                            <ProSelect
                              value={spec.rollingStock}
                              searchable={false}
                              ariaLabel={isEn ? 'Rolling Stock Preset' : '列车编组制式'}
                              onChange={(v) => {
                                const code = v as ProRollingStockCode;
                                patchSpec(createDefaultLineSpec(code));
                              }}
                              options={[
                                ...(Object.keys(ROLLING_STOCK_PRESETS) as Array<
                                  Exclude<ProRollingStockCode, 'custom'>
                                >).map((code) => ({
                                  value: code,
                                  label: getRollingStockLabel(code, language)
                                })),
                                { value: 'custom', label: getRollingStockLabel('custom', language) }
                              ]}
                            />
                          </div>
                          <div className="pro-field-row">
                            <div className="pro-field">
                              <label>{isEn ? 'Max Speed' : '最高时速'}</label>
                              <ProNumberInput
                                value={spec.maxSpeedKmh}
                                min={25}
                                max={350}
                                unitSuffix="km/h"
                                onChange={(v) =>
                                  patchSpec({
                                    rollingStock: 'custom',
                                    maxSpeedKmh: v
                                  })
                                }
                              />
                            </div>
                            <div className="pro-field">
                              <label>{isEn ? 'Train Capacity' : '额定定员'}</label>
                              <ProNumberInput
                                value={spec.carCapacity}
                                min={100}
                                max={5000}
                                unitSuffix={isEn ? 'pax' : '人'}
                                onChange={(v) =>
                                  patchSpec({
                                    rollingStock: 'custom',
                                    carCapacity: v
                                  })
                                }
                              />
                            </div>
                          </div>
                          <div className="pro-field">
                            <label>
                              {isEn ? 'Total Line Length Override (0 = auto)' : '整线全长标定（0 = 不标定）'}
                            </label>
                            <ProNumberInput
                              value={spec.lengthMetersOverride ? Math.round(spec.lengthMetersOverride / 10) / 100 : 0}
                              min={0}
                              max={2000}
                              allowDecimal
                              allowZero
                              unitSuffix="km"
                              onChange={(v) => {
                                const { lengthMetersOverride: _drop, ...rest } = spec;
                                void _drop;
                                commitDoc((prev) => ({
                                  ...prev,
                                  lineSpecs: {
                                    ...prev.lineSpecs,
                                    [targetLineId]: v > 0 ? { ...rest, lengthMetersOverride: Math.round(v * 1000) } : rest
                                  }
                                }));
                              }}
                            />
                            {(() => {
                              const lm = mileageSummary.lines.find((item) => item.lineId === targetLineId);
                              return lm ? (
                                <div className="pro-card__hint">
                                  {isEn
                                    ? `Currently ${lm.lengthKm} km (${getDistanceSourceLabel(lm.source, language)}). Entering an official total length proportionally calibrates unedited sections and updates runtimes.`
                                    : `当前按「${getDistanceSourceLabel(lm.source, language)}」计 ${lm.lengthKm} km。填入官方或规划全长后，未手填的区间按相对长度分摊，运行时分随之更新。`}
                                </div>
                              ) : null;
                            })()}
                          </div>
                          <div className="pro-field-row">
                            <div className="pro-field">
                              <label>{isEn ? 'Min Headway' : '最小追踪间隔'}</label>
                              <ProNumberInput
                                value={spec.minHeadwaySec || 120}
                                min={45}
                                max={900}
                                unitSuffix={isEn ? 's' : '秒'}
                                onChange={(v) => patchSpec({ minHeadwaySec: v })}
                              />
                            </div>
                            <div className="pro-field">
                              <label>{isEn ? 'Turnback Time' : '折返时间'}</label>
                              <ProNumberInput
                                value={spec.turnbackSec}
                                min={30}
                                max={600}
                                unitSuffix={isEn ? 's' : '秒'}
                                onChange={(v) => patchSpec({ turnbackSec: v })}
                              />
                            </div>
                          </div>
                        </>
                      );
                    })()}
                  </div>

                  <div className="pro-card">
                    <div className="pro-card__title">
                      <span>{isEn ? 'Inspect Station / Section' : '点选配线与限速'}</span>
                    </div>
                    {!inspectedStation && !inspectedSection && (
                      <div className="pro-card__hint">
                        {isEn ? (
                          <>
                            Click a <strong>station</strong> on the canvas (layout, passing/turnback, dwell) or a{' '}
                            <strong>section</strong> (distance override, speed limit, quad-track).
                          </>
                        ) : (
                          <>
                            在右侧画布点击<strong>车站</strong>（选站型：越行 / 折返配线、停站时分）或
                            <strong>区间</strong>（覆写里程 / 限速 / 复复线）。
                          </>
                        )}
                      </div>
                    )}

                    {inspectedStation && (() => {
                      const prof = reconciledState.proOps.stationProfiles[inspectedStation.id] || {};
                      const cap = resolveStationCapability(prof);
                      const typeInfo = getStationTypeInfo(cap.stationType, language);
                      const updateProf = (patch: Partial<typeof prof>) => {
                        commitDoc((prev) => ({
                          ...prev,
                          stationProfiles: {
                            ...prev.stationProfiles,
                            [inspectedStation.id]: { ...prev.stationProfiles[inspectedStation.id], ...patch }
                          }
                        }));
                      };
                      return (
                        <>
                          <div style={{ fontSize: 12.5, fontWeight: 700 }}>
                            {isEn ? `Station: ${inspectedStation.name}` : `车站：${inspectedStation.name}`}
                          </div>
                          <div className="pro-field-row pro-field-row--wide-first">
                            <div className="pro-field">
                              <label>{isEn ? 'Station Layout' : '站型（配线形式）'}</label>
                              <ProSelect
                                value={cap.stationType}
                                searchable={false}
                                ariaLabel={isEn ? 'Station Layout' : '站型'}
                                onChange={(v) => handleSetStationType(inspectedStation.id, v as ProStationType)}
                                options={STATION_TYPE_ORDER.map((t) => ({
                                  value: t,
                                  label: getStationTypeInfo(t, language).label
                                }))}
                              />
                            </div>
                            <div className="pro-field">
                              <label>{isEn ? 'Turnback' : '折返'}</label>
                              <ProSelect
                                value={cap.turnback}
                                searchable={false}
                                ariaLabel={isEn ? 'Turnback mode' : '折返方式'}
                                onChange={(v) => handleSetStationTurnback(inspectedStation.id, v as ProTurnbackMode)}
                                options={(['none', 'front', 'rear'] as ProTurnbackMode[]).map((m) => ({
                                  value: m,
                                  label: getTurnbackModeLabel(m, language)
                                }))}
                              />
                            </div>
                          </div>
                          <div className="pro-card__hint">{typeInfo.hint}</div>
                          <div className="pro-cap-chips">
                            <span className="pro-cap-chip">
                              {isEn
                                ? `${cap.stopTracksPerDirection} platform track(s)/dir`
                                : `每方向 ${cap.stopTracksPerDirection} 条站台线`}
                            </span>
                            <span className={`pro-cap-chip${cap.hasThroughTrack ? ' is-on' : ''}`}>
                              {cap.hasThroughTrack
                                ? isEn
                                  ? 'Through track'
                                  : '有通过线'
                                : isEn
                                  ? 'No through track'
                                  : '无通过线'}
                            </span>
                            <span className={`pro-cap-chip${cap.canOvertake ? ' is-on' : ''}`}>
                              {cap.canOvertake
                                ? isEn
                                  ? 'Can overtake'
                                  : '可越行待避'
                                : isEn
                                  ? 'No overtaking'
                                  : '不能越行'}
                            </span>
                            <span className={`pro-cap-chip${cap.turnback !== 'none' ? ' is-on' : ''}`}>
                              {getTurnbackModeLabel(cap.turnback, language)}
                            </span>
                          </div>
                          <div className="pro-field-row">
                            <div className="pro-field">
                              <label>{isEn ? 'Dwell Time (s)' : '停站时间 (秒)'}</label>
                              <input
                                type="number"
                                className="pro-input"
                                placeholder={isEn ? 'Default 30/45' : '默认 30/45'}
                                value={prof.dwellSec ?? ''}
                                onChange={(e) => {
                                  const raw = e.target.value.trim();
                                  updateProf({
                                    dwellSec: raw === '' ? undefined : Math.max(5, Math.min(600, Number(raw)))
                                  });
                                }}
                              />
                            </div>
                            <div className="pro-field">
                              <label>{isEn ? 'Pass Speed Limit (km/h)' : '越站限速 (km/h)'}</label>
                              <input
                                type="number"
                                className="pro-input"
                                placeholder={isEn ? 'Unlimited' : '不限速'}
                                value={prof.passSpeedLimitKmh ?? ''}
                                onChange={(e) => {
                                  const raw = e.target.value.trim();
                                  updateProf({
                                    passSpeedLimitKmh:
                                      raw === '' ? undefined : Math.max(15, Math.min(350, Number(raw)))
                                  });
                                }}
                              />
                            </div>
                          </div>
                        </>
                      );
                    })()}

                    {inspectedSection && (() => {
                      const sA = stationMap.get(inspectedSection.startStationId);
                      const sB = stationMap.get(inspectedSection.endStationId);
                      const line = lineMap.get(inspectedSection.lineId);
                      const measured = sectionDistance(graph, reconciledState.proOps, isGeoMode, inspectedSection);
                      const ov = reconciledState.proOps.sectionOverrides[inspectedSection.id] || {};
                      const updateOv = (patch: Partial<typeof ov>) => {
                        commitDoc((prev) => ({
                          ...prev,
                          sectionOverrides: {
                            ...prev.sectionOverrides,
                            [inspectedSection.id]: { ...ov, ...patch }
                          }
                        }));
                      };
                      return (
                        <>
                          <div style={{ fontSize: 12.5, fontWeight: 700 }}>
                            {line?.name || ''}
                            {isEn ? ': ' : '：'}
                            {sA?.name || ''} — {sB?.name || ''}
                          </div>
                          <div className="pro-card__hint">
                            {isEn ? (
                              <>
                                Effective length: <strong>{(measured.meters / 1000).toFixed(2)} km</strong> (
                                {measured.meters} m · {getDistanceSourceLabel(measured.source, language)})
                              </>
                            ) : (
                              <>
                                有效里程：<strong>{(measured.meters / 1000).toFixed(2)} km</strong>（
                                {measured.meters} 米 · 来源：{getDistanceSourceLabel(measured.source, language)}）
                              </>
                            )}
                          </div>
                          <div className="pro-field-row">
                            <div className="pro-field">
                              <label>{isEn ? 'Distance Override (m)' : '里程覆写 (米)'}</label>
                              <input
                                type="number"
                                className="pro-input"
                                placeholder={isEn ? 'Auto' : '自动测算'}
                                value={ov.distanceMetersOverride ?? ''}
                                onChange={(e) => {
                                  const raw = e.target.value.trim();
                                  updateOv({
                                    distanceMetersOverride:
                                      raw === '' ? undefined : Math.max(30, Math.min(200000, Number(raw)))
                                  });
                                }}
                              />
                            </div>
                            <div className="pro-field">
                              <label>{isEn ? 'Speed Limit (km/h)' : '区间限速 (km/h)'}</label>
                              <input
                                type="number"
                                className="pro-input"
                                placeholder={isEn ? 'Line max' : '同最高速'}
                                value={ov.speedLimitKmh ?? ''}
                                onChange={(e) => {
                                  const raw = e.target.value.trim();
                                  updateOv({
                                    speedLimitKmh:
                                      raw === '' ? undefined : Math.max(15, Math.min(350, Number(raw)))
                                  });
                                }}
                              />
                            </div>
                          </div>
                          {(() => {
                            const tracks = sectionTracksPerDirection(ov);
                            const fastCats = ov.fastTrackCategories || DEFAULT_FAST_TRACK_CATEGORIES;
                            const setTracks = (n: number) => {
                              const { tracksPerDirection: _t, fastTrackCategories: _c, ...rest } = ov;
                              void _t;
                              void _c;
                              commitDoc((prev) => ({
                                ...prev,
                                sectionOverrides: {
                                  ...prev.sectionOverrides,
                                  [inspectedSection.id]: n >= 2 ? { ...rest, tracksPerDirection: 2 } : rest
                                }
                              }));
                            };
                            return (
                              <>
                                <div className="pro-field">
                                  <label>{isEn ? 'Tracks per Direction' : '每方向轨道数'}</label>
                                  <div className="pro-quick-grid">
                                    <button
                                      type="button"
                                      className={`pro-btn pro-btn--sm${tracks < 2 ? ' pro-btn--primary' : ''}`}
                                      onClick={() => setTracks(1)}
                                    >
                                      {isEn ? '1 Track (Double)' : '1 条（复线）'}
                                    </button>
                                    <button
                                      type="button"
                                      className={`pro-btn pro-btn--sm${tracks >= 2 ? ' pro-btn--primary' : ''}`}
                                      onClick={() => setTracks(2)}
                                      title={
                                        isEn
                                          ? 'Directional quad-track: separate fast & local tracks per direction for free overtaking'
                                          : '方向别复复线：每方向快线 + 缓行线，快慢车分轨运行、区间内可随时越行'
                                      }
                                    >
                                      {isEn ? '2 Tracks (Quad)' : '2 条（复复线）'}
                                    </button>
                                  </div>
                                </div>
                                {tracks >= 2 && (
                                  <div className="pro-field">
                                    <label>
                                      {isEn
                                        ? 'Inner Fast-Track Services (others use outer local track)'
                                        : '走内侧快线的车种（其余走外侧缓行线）'}
                                    </label>
                                    <div className="pro-cap-chips">
                                      {SERVICE_CATEGORY_ORDER.map((c) => {
                                        const on = fastCats.includes(c);
                                        return (
                                          <button
                                            key={c}
                                            type="button"
                                            className={`pro-cap-chip pro-cap-chip--btn${on ? ' is-on' : ''}`}
                                            onClick={() =>
                                              updateOv({
                                                fastTrackCategories: on ? fastCats.filter((x) => x !== c) : [...fastCats, c]
                                              })
                                            }
                                          >
                                            {getServiceCategoryLabel(c, language)}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                              </>
                            );
                          })()}
                        </>
                      );
                    })()}
                  </div>

                  <div className="pro-card">
                    <div className="pro-card__title">
                      <span>{isEn ? 'Directional Quad-Track Zones' : '方向别复复线区段'}</span>
                      {quadZones.length > 0 && (
                        <span className="pro-sider-header__badge">
                          {isEn ? `${quadZones.length} zone(s)` : `${quadZones.length} 段`}
                        </span>
                      )}
                    </div>
                    <div className="pro-card__hint">
                      {isEn
                        ? 'Assign 2 tracks per direction over a range: express trains use inner fast tracks while locals run on outer tracks, overtaking freely without headway conflicts.'
                        : '同一条线在某些区间每方向 2 条轨道：快车走内侧快线、各停走外侧缓行线，快慢车互不检算追踪、区间内可随时越行，出口并回复线处慢车自动顺延让行（如小田急 代代木上原—登户）。'}
                    </div>
                    <div className="pro-field">
                      <label>{isEn ? 'Line' : '线路'}</label>
                      <ProSelect
                        value={quadLineId}
                        ariaLabel={isEn ? 'Quad-track line' : '复复线所属线路'}
                        onChange={(v) => {
                          setQuadLineId(v);
                          setQuadFromId('');
                          setQuadToId('');
                        }}
                        options={lines.map((l) => ({ value: l.id, label: l.name }))}
                      />
                    </div>
                    <div className="pro-field-row">
                      {[
                        { label: isEn ? 'From Station' : '起点站', value: quadFromId, set: setQuadFromId },
                        { label: isEn ? 'To Station' : '终点站', value: quadToId, set: setQuadToId }
                      ].map((f) => (
                        <div key={f.label} className="pro-field">
                          <label>{f.label}</label>
                          <ProSelect
                            value={f.value}
                            placeholder={isEn ? 'Select station' : '请选择车站'}
                            ariaLabel={f.label}
                            onChange={(v) => f.set(v)}
                            options={(lines.find((l) => l.id === quadLineId)?.stationIds || []).map((sid) => ({
                              value: sid,
                              label: stationMap.get(sid)?.name || sid
                            }))}
                          />
                        </div>
                      ))}
                    </div>
                    <div className="pro-field">
                      <label>{isEn ? 'Fast-Track Service Tiers' : '走内侧快线的车种'}</label>
                      <div className="pro-cap-chips">
                        {SERVICE_CATEGORY_ORDER.map((c) => {
                          const on = quadFastCats.includes(c);
                          return (
                            <button
                              key={c}
                              type="button"
                              className={`pro-cap-chip pro-cap-chip--btn${on ? ' is-on' : ''}`}
                              onClick={() => setQuadFastCats((prev) => (on ? prev.filter((x) => x !== c) : [...prev, c]))}
                            >
                              {getServiceCategoryLabel(c, language)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="pro-quick-grid">
                      <button type="button" className="pro-btn pro-btn--primary pro-btn--sm" onClick={() => handleApplyQuadRange(2)}>
                        {isEn ? 'Set Quad-Track' : '设为复复线'}
                      </button>
                      <button type="button" className="pro-btn pro-btn--sm" onClick={() => handleApplyQuadRange(1)}>
                        {isEn ? 'Revert to Double' : '恢复为复线'}
                      </button>
                    </div>
                    {quadZones.map((zone) => {
                      const zl = lineMap.get(zone.lineId);
                      const first = stationMap.get(zone.stationIds[0])?.name || zone.stationIds[0];
                      const last = stationMap.get(zone.stationIds[zone.stationIds.length - 1])?.name || '';
                      return (
                        <div key={zone.key} className="pro-visit-row" style={{ gap: 8 }}>
                          <div
                            className="pro-visit-row__left"
                            style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 1 }}
                          >
                            <span className="pro-visit-row__name">
                              <span style={{ color: zl?.color }}>{zl?.name || zone.lineId}</span> {first} — {last}
                            </span>
                            <span style={{ fontSize: 10, color: 'var(--color-text-muted)' }}>
                              {isEn
                                ? `${zone.sectionIds.length} sec · Fast: `
                                : `${zone.sectionIds.length} 区间 · 快线：`}
                              {zone.fastTrackCategories.length > 0
                                ? zone.fastTrackCategories
                                    .map((c) => getServiceCategoryShortLabel(c, language))
                                    .join(isEn ? ', ' : '、')
                                : isEn
                                  ? 'None'
                                  : '无'}
                              {zone.mixed ? (isEn ? ' (mixed)' : '（各区间不一致）') : ''}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="pro-btn pro-btn--sm pro-btn--danger"
                            style={{ flexShrink: 0 }}
                            onClick={() =>
                              commitDoc((prev) => {
                                const nextOv = { ...prev.sectionOverrides };
                                zone.sectionIds.forEach((id) => {
                                  const { tracksPerDirection: _t, fastTrackCategories: _c, ...rest } = nextOv[id] || {};
                                  void _t;
                                  void _c;
                                  if (Object.keys(rest).length > 0) nextOv[id] = rest;
                                  else delete nextOv[id];
                                });
                                return { ...prev, sectionOverrides: nextOv };
                              })
                            }
                          >
                            {isEn ? 'Remove' : '移除'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {activeTab === 'connections' && (
                <>
                  <div className="pro-card">
                    <div className="pro-card__title">
                      <span>{isEn ? 'Parallel Sections: Twin Tunnels vs Shared Tracks' : '并行重叠区间：独立双隧 vs 共线共轨'}</span>
                    </div>
                    <div className="pro-card__hint">
                      {isEn ? (
                        <>
                          Lines sharing adjacent stations default to <strong>Independent Twin Tunnels</strong>{' '}
                          (separate diagrams). Switch to <strong>Shared Tracks</strong> for lines sharing one track pair
                          to merge timetables and headway checks.
                        </>
                      ) : (
                        <>
                          两条线路经过相同相邻车站时，默认按<strong>「各自独立双隧」</strong>
                          隔离铺画（互不混入对方运行图）；若现实中共用同一对轨道（如上海3/4号线），可切换为
                          <strong>「共线共轨」</strong>合并检算。
                        </>
                      )}
                    </div>
                    {parallelOverlapCorridors.length === 0 ? (
                      <div className="pro-card__hint" style={{ opacity: 0.78 }}>
                        {isEn
                          ? 'No parallel overlapping sections between lines in this network.'
                          : '当前线网暂无两线并行重叠区间。'}
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {parallelOverlapCorridors.map((item) => (
                          <div key={item.pairKey} className="pro-visit-row" style={{ gap: 8 }}>
                            <div
                              className="pro-visit-row__left"
                              style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 1 }}
                            >
                              <span className="pro-visit-row__name">
                                {item.lineA.name} ∥ {item.lineB.name}
                              </span>
                              <span style={{ fontSize: 10, color: 'var(--color-text-muted)' }}>
                                {item.sampleRangeText}
                              </span>
                            </div>
                            <button
                              type="button"
                              className={`pro-btn pro-btn--sm${item.isSharedTrack ? ' pro-btn--primary' : ''}`}
                              style={{ flexShrink: 0 }}
                              onClick={() =>
                                handleToggleSharedTrackPair(
                                  item.pairKey,
                                  item.lineA.name,
                                  item.lineB.name
                                )
                              }
                            >
                              {item.isSharedTrack
                                ? isEn
                                  ? 'Shared Tracks'
                                  : '共线共轨'
                                : isEn
                                  ? 'Twin Tunnels'
                                  : '独立双隧'}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="pro-card">
                    <div className="pro-card__title">
                      <span>{isEn ? 'Inter-Line Track Connections' : '跨线物理轨行连接'}</span>
                    </div>
                    <div className="pro-card__hint">
                      {isEn
                        ? 'Passenger interchange stations are not track-connected by default. Add a junction or connecting track before scheduling through-running trains.'
                        : '共站换乘默认无轨道连通；仅添加跨线道岔或联络线后，方可编排跨线直通列车。'}
                    </div>

                    {terminalThroughCandidates.length > 0 && (
                      <>
                        <div className="pro-card__hint" style={{ fontWeight: 600, color: 'var(--color-text)' }}>
                          {isEn
                            ? `Through-service candidates: aligned terminals (${terminalThroughCandidates.length})`
                            : `直通候选：两线在同一站终止、方向能接续（${terminalThroughCandidates.length}）`}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                          {terminalThroughCandidates.slice(0, 12).map((cand) => (
                            <button
                              key={`term_${cand.stationId}_${cand.lineA.id}_${cand.lineB.id}`}
                              type="button"
                              className="pro-btn pro-btn--sm"
                              style={{ justifyContent: 'space-between' }}
                              title={
                                isEn
                                  ? `Both lines terminate at "${cand.stationName}" at ${cand.angleDeg}° — direct through-running without reversal`
                                  : `两线均以「${cand.stationName}」为终点，进站方向夹角 ${cand.angleDeg}°，无需折返即可贯通`
                              }
                              onClick={() =>
                                handleQuickAddSameStationJunction(cand.stationId, cand.stationName, cand.lineA, cand.lineB)
                              }
                            >
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {cand.stationName}
                                {isEn ? ': ' : '：'}
                                {cand.lineA.name} ⇄ {cand.lineB.name}
                                <span style={{ color: 'var(--color-text-muted)', marginLeft: 6 }}>{cand.angleDeg}°</span>
                              </span>
                              <span style={{ color: 'var(--color-primary-600)', flexShrink: 0 }}>
                                {isEn ? '+ Enable' : '+ 启用'}
                              </span>
                            </button>
                          ))}
                        </div>
                      </>
                    )}

                    {sharedJunctionCandidates.length > 0 && (
                      <>
                        <div className="pro-card__hint" style={{ fontWeight: 600, color: 'var(--color-text)' }}>
                          {isEn
                            ? 'Other shared stations (one-click track junction):'
                            : '其他共站枢纽（一键启用同站道岔）：'}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                          {sharedJunctionCandidates.slice(0, 8).map((cand, idx) => (
                            <button
                              key={`${cand.stationId}_${idx}`}
                              type="button"
                              className="pro-btn pro-btn--sm"
                              style={{ justifyContent: 'space-between' }}
                              onClick={() =>
                                handleQuickAddSameStationJunction(
                                  cand.stationId,
                                  cand.stationName,
                                  cand.lineA,
                                  cand.lineB
                                )
                              }
                            >
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {cand.stationName}
                                {isEn ? ': ' : '：'}
                                {cand.lineA.name} ⇄ {cand.lineB.name}
                              </span>
                              <span style={{ color: 'var(--color-primary-600)', flexShrink: 0 }}>
                                {isEn ? '+ Enable' : '+ 启用'}
                              </span>
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>

                  <div className="pro-card">
                    <div className="pro-card__title">
                      <span>{isEn ? 'Custom Junction / Connecting Track' : '自定义道岔 / 联络线'}</span>
                    </div>
                    <div className="pro-field-row">
                      <div className="pro-field">
                        <label>{isEn ? 'From Line' : '引出线路'}</label>
                        <ProSelect
                          value={connFromLineId}
                          ariaLabel={isEn ? 'From Line' : '引出线路'}
                          onChange={(v) => {
                            setConnFromLineId(v);
                            const l = lines.find((item) => item.id === v);
                            setConnFromStationId(l?.stationIds[0] || '');
                          }}
                          options={lines.map((l) => ({ value: l.id, label: l.name }))}
                        />
                      </div>
                      <div className="pro-field">
                        <label>{isEn ? 'From Station' : '引出车站'}</label>
                        <ProSelect
                          value={connFromStationId}
                          placeholder={isEn ? 'Select station' : '请选择车站'}
                          ariaLabel={isEn ? 'From Station' : '引出车站'}
                          onChange={(v) => setConnFromStationId(v)}
                          options={(lines.find((l) => l.id === connFromLineId)?.stationIds || []).map((sid) => ({
                            value: sid,
                            label: stationMap.get(sid)?.name || sid
                          }))}
                        />
                      </div>
                    </div>

                    <div className="pro-field-row">
                      <div className="pro-field">
                        <label>{isEn ? 'To Line' : '接入线路'}</label>
                        <ProSelect
                          value={connToLineId}
                          ariaLabel={isEn ? 'To Line' : '接入线路'}
                          onChange={(v) => {
                            setConnToLineId(v);
                            const l = lines.find((item) => item.id === v);
                            setConnToStationId(l?.stationIds[0] || '');
                          }}
                          options={lines.map((l) => ({ value: l.id, label: l.name }))}
                        />
                      </div>
                      <div className="pro-field">
                        <label>{isEn ? 'To Station' : '接入车站'}</label>
                        <ProSelect
                          value={connToStationId}
                          placeholder={isEn ? 'Select station' : '请选择车站'}
                          ariaLabel={isEn ? 'To Station' : '接入车站'}
                          onChange={(v) => setConnToStationId(v)}
                          options={(lines.find((l) => l.id === connToLineId)?.stationIds || []).map((sid) => ({
                            value: sid,
                            label: stationMap.get(sid)?.name || sid
                          }))}
                        />
                      </div>
                    </div>

                    <div className="pro-field-row">
                      <div className="pro-field">
                        <label>{isEn ? 'Track Length' : '轨道长度'}</label>
                        <ProNumberInput
                          value={connDistanceM}
                          min={15}
                          max={30000}
                          unitSuffix={isEn ? 'm' : '米'}
                          onChange={setConnDistanceM}
                        />
                      </div>
                      <div className="pro-field">
                        <label>{isEn ? 'Speed Limit' : '连接限速'}</label>
                        <ProNumberInput
                          value={connSpeedKmh}
                          min={15}
                          max={160}
                          unitSuffix="km/h"
                          onChange={setConnSpeedKmh}
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      className="pro-btn pro-btn--primary"
                      onClick={handleCreateCustomConnection}
                    >
                      {isEn ? '+ Add Track Connection' : '+ 添加轨行连接'}
                    </button>
                  </div>

                  {reconciledState.proOps.trackConnections.length > 0 && (
                    <div className="pro-card">
                      <div className="pro-card__title">
                        <span>
                          {isEn
                            ? `Active Connections (${reconciledState.proOps.trackConnections.length})`
                            : `已启用连接（${reconciledState.proOps.trackConnections.length}）`}
                        </span>
                      </div>
                      {reconciledState.proOps.trackConnections.map((conn) => {
                        const isBroken = reconciledState.brokenConnectionIds.has(conn.id);
                        return (
                          <div key={conn.id} className="pro-visit-row">
                            <div
                              className="pro-visit-row__left"
                              style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 1 }}
                            >
                              <span className="pro-visit-row__name">{conn.name}</span>
                              <span
                                style={{
                                  fontSize: 10,
                                  color: isBroken ? '#d97706' : 'var(--color-text-muted)'
                                }}
                              >
                                {isBroken
                                  ? isEn
                                    ? 'Endpoints changed'
                                    : '两端车站已变动'
                                  : isEn
                                    ? `${conn.distanceMeters}m · max ${conn.speedLimitKmh} km/h`
                                    : `${conn.distanceMeters}m · 限速 ${conn.speedLimitKmh}km/h`}
                              </span>
                            </div>
                            <button
                              type="button"
                              className="pro-btn pro-btn--sm pro-btn--danger"
                              onClick={() =>
                                commitDoc((prev) => ({
                                  ...prev,
                                  trackConnections: prev.trackConnections.filter((c) => c.id !== conn.id)
                                }))
                              }
                            >
                              {isEn ? 'Remove' : '移除'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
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
                  isExportingImage={isExportingRidershipImg}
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

  // ==================== 底部双视图面板（一维导乘图 + 斜线运行图 + 实时列车回放） ====================
  const bottomDockContent = dockHost
    ? createPortal(
        <div
          className={`pro-strip-dock${dockCollapsed ? ' is-collapsed' : ''}`}
          style={!dockCollapsed ? { height: dockHeightPx } : undefined}
        >
          {!dockCollapsed && (
            <div
              className="pro-strip-dock__resizer"
              title={isEn ? 'Drag vertically to resize operations panel' : '上下拖拽调节运营面板高度'}
              onPointerDown={handleStartResizeDock}
            />
          )}

          <div className="pro-strip-dock__bar">
            <div className="pro-strip-dock__bar-left">
              <ElasticCapsuleTabs
                size="sm"
                ariaLabel={isEn ? 'Bottom panel view' : '底部看板视图切换'}
                value={bottomView}
                onChange={(v) => {
                  setBottomView(v);
                  if (dockCollapsed) setDockCollapsed(false);
                }}
                options={[
                  { value: 'strip', label: isEn ? 'Service Map' : '导乘图' },
                  { value: 'marey', label: isEn ? 'Timetable' : '运行图' }
                ]}
              />

              {!dockCollapsed && bottomView === 'strip' && (
                <ProSelect
                  dock
                  value={axisMode === 'pattern' ? '__pattern__' : corridorLineId}
                  ariaLabel={isEn ? 'Corridor axis' : '导乘图走廊轴'}
                  onChange={(val) => {
                    if (val === '__pattern__') {
                      setAxisMode('pattern');
                    } else {
                      setAxisMode('line');
                      setCorridorLineId(val);
                    }
                  }}
                  options={[
                    ...lines.map((l) => ({
                      value: l.id,
                      label: isEn ? `Corridor: ${l.name}` : `全拓扑走廊：${l.name}`
                    })),
                    ...(activePattern
                      ? [
                          {
                            value: '__pattern__',
                            label: isEn
                              ? `Pattern axis: ${activePattern.name}`
                              : `交路全程轴：「${activePattern.name}」`
                          }
                        ]
                      : [])
                  ]}
                />
              )}

              {!dockCollapsed && bottomView === 'marey' && (
                <>
                  <ProSelect
                    dock
                    value={corridorLineId}
                    ariaLabel={isEn ? 'Timetable corridor' : '运行图走廊'}
                    onChange={(val) => {
                      setCorridorLineId(val);
                      setMareySubCorridorId('');
                    }}
                    options={lines.map((l) => ({
                      value: l.id,
                      label: isEn ? `Corridor: ${l.name}` : `走廊：${l.name}`
                    }))}
                  />

                  {mareyModel.subCorridors.length > 1 && (
                    <ProSelect
                      dock
                      searchable={false}
                      value={mareyModel.activeSubCorridorId}
                      ariaLabel={isEn ? 'Sub-corridor' : '子走廊选择'}
                      onChange={(val) => setMareySubCorridorId(val)}
                      options={mareyModel.subCorridors.map((sc) => ({
                        value: sc.id,
                        label: sc.label
                      }))}
                    />
                  )}

                  {!isMobileCompact && (
                    <ElasticCapsuleTabs
                      size="sm"
                      ariaLabel={isEn ? 'Timetable direction filter' : '运行图上下行筛选'}
                      value={mareyDirection}
                      onChange={setMareyDirection}
                      options={[
                        { value: 'both', label: isEn ? 'Both' : '双向' },
                        {
                          value: 'up',
                          label: mareyModel.isClosedLoop
                            ? isEn
                              ? 'Inner (CW)'
                              : '顺向(内环)'
                            : isEn
                              ? 'Up'
                              : '上行'
                        },
                        {
                          value: 'down',
                          label: mareyModel.isClosedLoop
                            ? isEn
                              ? 'Outer (CCW)'
                              : '逆向(外环)'
                            : isEn
                              ? 'Down'
                              : '下行'
                        }
                      ]}
                    />
                  )}

                  <button
                    type="button"
                    className="pro-btn pro-btn--sm"
                    onClick={() => setMareyZoomX((z) => (z >= 2.5 ? 1 : Math.round((z + 0.75) * 100) / 100))}
                    title={isEn ? 'Cycle time-axis horizontal zoom' : '切换时间横轴缩放倍率'}
                  >
                    {mareyZoomX}x {isEn ? 'Zoom' : '展开'}
                  </button>

                  {corridorCapacitySummary && corridorCapacitySummary.maxTph > 0 && (
                    <span
                      className={`pro-kpi-chip${corridorCapacitySummary.overCap ? ' pro-kpi-chip--conflict' : ''}`}
                      title={
                        isEn
                          ? `Minimum signaling headway cap ~${corridorCapacitySummary.signalMax} tph`
                          : `信号最小追踪上限约 ${corridorCapacitySummary.signalMax} 对/h`
                      }
                    >
                      {isEn
                        ? `Peak ${corridorCapacitySummary.maxTph} tph · ${(corridorCapacitySummary.maxPphpd / 1000).toFixed(1)}k pphpd`
                        : `峰值 ${corridorCapacitySummary.maxTph} 对/h · ${(corridorCapacitySummary.maxPphpd / 10000).toFixed(2)} 万人/h`}
                    </span>
                  )}

                  {mareyModel.bottlenecks.length > 0 ? (
                    <span
                      className="pro-kpi-chip pro-kpi-chip--conflict"
                      title={mareyModel.bottlenecks.map((b) => b.summary).join('\n')}
                      onClick={() => handleAutoResolveCorridor(corridorLineId)}
                    >
                      {isEn
                        ? `${mareyModel.bottlenecks.length} bottleneck(s) (${mareyModel.markers.filter((m) => m.kind === 'conflict').length} conflicts) · Auto-fix`
                        : `瓶颈 ${mareyModel.bottlenecks.length} 站（涉 ${mareyModel.markers.filter((m) => m.kind === 'conflict').length} 车次）· 一键配越行错峰`}
                    </span>
                  ) : mareyModel.threads.length > 0 ? (
                    <span className="pro-kpi-chip pro-kpi-chip--ok">
                      {isEn ? 'Zero conflicts' : '本线零冲突'}
                      {mareyModel.markers.filter((m) => m.kind === 'overtake').length > 0
                        ? isEn
                          ? ` · ${mareyModel.markers.filter((m) => m.kind === 'overtake').length} hold(s)`
                          : ` · 自动待避 ${mareyModel.markers.filter((m) => m.kind === 'overtake').length} 次`
                        : ''}
                      {mareyModel.markers.filter((m) => m.kind === 'lane_overtake').length > 0
                        ? isEn
                          ? ` · ${mareyModel.markers.filter((m) => m.kind === 'lane_overtake').length} quad pass(es)`
                          : ` · 复复线分轨越行 ${mareyModel.markers.filter((m) => m.kind === 'lane_overtake').length} 次`
                        : ''}
                    </span>
                  ) : null}
                </>
              )}
            </div>

            <div className="pro-strip-dock__bar-right">
              {timetableResult.trains.length > 0 && (
                <div className="pro-playback-pill">
                  <button
                    type="button"
                    className={`pro-btn pro-btn--sm${isPlaying ? ' pro-btn--primary' : ''}`}
                    onClick={() => {
                      setIsPlaying((p) => {
                        if (p) setShowTrainsWhenPaused(true);
                        return !p;
                      });
                    }}
                  >
                    {isPlaying ? (isEn ? 'Pause' : '暂停') : isEn ? 'Simulate' : '发车回放'}
                  </button>
                  <span className="pro-playback-pill__clock">
                    {formatClockSec(simTimeSec, true)}
                  </span>
                  <button
                    type="button"
                    className="pro-btn pro-btn--sm"
                    style={{ padding: '2px 6px' }}
                    onClick={() => setPlaybackSpeedIdx((idx) => (idx + 1) % PLAYBACK_SPEEDS.length)}
                    title={isEn ? 'Cycle live simulation playback speed' : '切换列车动态仿真倍速'}
                  >
                    {playbackSpeed}x
                  </button>
                </div>
              )}

              {!dockCollapsed && (
                <>
                  <button
                    type="button"
                    className="pro-btn pro-btn--sm"
                    onClick={() => void handleExportCurrentBottomSvg()}
                  >
                    {isEn ? 'Export SVG' : '导出 SVG'}
                  </button>
                  <button
                    type="button"
                    className="pro-btn pro-btn--sm"
                    onClick={() => void handleExportCurrentBottomPng()}
                  >
                    {isEn ? 'Export PNG' : '导出 PNG'}
                  </button>
                </>
              )}
              {isMobileCompact && (
                <button
                  type="button"
                  className="pro-btn pro-btn--primary pro-btn--sm"
                  onClick={onExitProMode}
                >
                  {isEn ? 'Back to Studio' : '返回绘图'}
                </button>
              )}
              <button
                type="button"
                className="pro-btn pro-btn--sm"
                onClick={() => setDockCollapsed((c) => !c)}
              >
                {dockCollapsed ? (isEn ? 'Expand' : '展开面板') : isEn ? 'Collapse' : '收起'}
              </button>
            </div>
          </div>

          {!dockCollapsed && (
            <div className="pro-strip-dock__scroll">
              {bottomView === 'marey' ? (
                <MareyChartView
                  model={mareyModel}
                  zoomX={mareyZoomX}
                  isDark={mapSettings.canvasTheme === 'dark'}
                  language={language}
                  simTimeSec={simTimeSec}
                  selectedPatternId={selectedPatternId}
                  onSelectPattern={(pid) => setSelectedPatternId(pid)}
                  onScrubTime={(sec) => {
                    setShowTrainsWhenPaused(true);
                    setSimTimeSec(sec);
                  }}
                  onToggleStationPassingTrack={(sid) => handleToggleStationPassingTrack(sid)}
                  onResolveConflictPassingStation={(sid) => handleToggleStationPassingTrack(sid, true)}
                  onAutoResolveAllCorridorConflicts={() => handleAutoResolveCorridor(corridorLineId)}
                />
              ) : diagramModel.columns.length === 0 ? (
                <div className="pro-card__hint" style={{ padding: '12px 4px' }}>
                  {isEn
                    ? 'No stations on this corridor yet. Draw lines and stations in Studio first.'
                    : '当前走廊暂无车站，请先在线网绘制模式绘制线路与车站。'}
                </div>
              ) : (
                <div className="pro-strip-matrix">
                  <div className="pro-strip-header-row">
                    <div className="pro-strip-left-col">
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--color-text)' }}>
                        {diagramModel.title}
                      </div>
                      <div style={{ fontSize: 10.5, color: 'var(--color-text-muted)' }}>
                        {diagramModel.subtitle}
                      </div>
                    </div>
                    <div className="pro-strip-stations-track">
                      {diagramModel.columns.map((col) => {
                        const isBreak = col.colIndex > 0 && !col.connectToPrev;
                        return (
                          <div
                            key={`col_${col.colIndex}`}
                            className={`pro-strip-station-col${isBreak ? ' is-subcorridor-break' : ''}`}
                          >
                            {col.subCorridorLabel ? (
                              <span
                                className="pro-strip-station-col__subtag"
                                title={col.subCorridorLabel}
                              >
                                {col.subCorridorLabel}
                              </span>
                            ) : (
                              <span
                                className="pro-strip-station-col__line-pill"
                                style={{ background: col.lineColor }}
                              >
                                {col.lineName}
                              </span>
                            )}
                            <span className="pro-strip-station-col__km">
                              {col.cumulativeKm.toFixed(1)}km
                            </span>
                            <span className="pro-strip-station-col__name" title={col.stationName}>
                              {col.stationName}
                            </span>
                            <div className="pro-strip-station-col__transfers">
                              {col.transferLines.slice(0, 2).map((tr) => (
                                <span
                                  key={tr.id}
                                  className="pro-strip-transfer-dot"
                                  style={{ background: tr.color }}
                                >
                                  {tr.name.slice(0, 4)}
                                </span>
                              ))}
                              {col.hasTurnback ? (
                                <span
                                  className="pro-strip-transfer-dot"
                                  style={{ background: '#475569' }}
                                  title={isEn ? 'Has turnback track' : '具备折返线'}
                                >
                                  {isEn ? 'T' : '折'}
                                </span>
                              ) : null}
                              {col.hasPassingTrack ? (
                                <span
                                  className="pro-strip-transfer-dot"
                                  style={{ background: '#0284c7' }}
                                  title={isEn ? 'Has passing track' : '具备越行线'}
                                >
                                  {isEn ? 'P' : '越'}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {diagramModel.rows.length === 0 ? (
                    <div
                      style={{
                        padding: '10px 12px',
                        borderRadius: 8,
                        border: '1px dashed var(--color-border-strong)',
                        fontSize: 12,
                        color: 'var(--color-text-muted)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8
                      }}
                    >
                      <span>
                        {isEn
                          ? 'No service patterns configured for this corridor yet (Local / Express / Through)'
                          : '尚未给本走廊编排运行交路（普通车 / 快车 / 跨线车）'}
                      </span>
                      {!isMobileCompact && lines.length > 0 ? (
                        <button
                          type="button"
                          className="pro-btn pro-btn--primary pro-btn--sm"
                          onClick={handleBootstrapAllLinesLocal}
                        >
                          {isEn ? 'Generate Base Local Patterns' : '一键生成基准交路'}
                        </button>
                      ) : null}
                    </div>
                  ) : (
                    diagramModel.rows.map((row) => {
                      const p = row.pattern;
                      const kin = row.kinematics;
                      const isBroken = row.validation.status === 'broken';
                      const isRowActive = p.id === selectedPatternId;
                      const colW = 76;

                      return (
                        <div
                          key={p.id}
                          className={`pro-strip-service-row${isRowActive ? ' is-active' : ''}`}
                          onClick={() => setSelectedPatternId(p.id)}
                        >
                          <div className="pro-strip-left-col">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                              <span className="pro-code-pill" style={{ background: p.color }}>
                                {p.code}
                              </span>
                              <span
                                style={{
                                  fontSize: 12,
                                  fontWeight: 700,
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap'
                                }}
                              >
                                {p.name}
                              </span>
                            </div>
                            <div
                              style={{
                                fontSize: 10.5,
                                color: isBroken ? '#d97706' : 'var(--color-text-muted)',
                                marginTop: 2,
                                display: 'flex',
                                alignItems: 'center',
                                gap: 5,
                                flexWrap: 'wrap'
                              }}
                            >
                              {isBroken ? (
                                <span>{isEn ? 'Broken' : '断链待修复'}</span>
                              ) : (
                                <>
                                  <span>
                                    {isEn
                                      ? `Every ${(p.headwaySec / 60).toFixed(1).replace(/\.0$/, '')}m · ${(kin.oneWayTravelSec / 60).toFixed(1)} min`
                                      : `每 ${(p.headwaySec / 60).toFixed(1).replace(/\.0$/, '')} 分 · ${(kin.oneWayTravelSec / 60).toFixed(1)} 分`}
                                  </span>
                                  {row.savedMinutesVsLocal ? (
                                    <span className="pro-status-tag pro-status-tag--saved">
                                      {isEn
                                        ? `-${row.savedMinutesVsLocal}m`
                                        : `省 ${row.savedMinutesVsLocal} 分`}
                                    </span>
                                  ) : null}
                                </>
                              )}
                            </div>
                          </div>

                          {!isBroken && (
                            <div className="pro-strip-cells-wrap" style={{ color: p.color }}>
                              {row.spans.map((sp, spIdx) => {
                                const left = sp.startCol * colW + colW / 2;
                                const width = Math.max(0, (sp.endCol - sp.startCol) * colW);
                                const prevSp = spIdx > 0 ? row.spans[spIdx - 1] : null;
                                const showBridge =
                                  prevSp &&
                                  diagramModel.columns[prevSp.endCol]?.stationId ===
                                    diagramModel.columns[sp.startCol]?.stationId;
                                const bridgeLeft = prevSp ? prevSp.endCol * colW + colW / 2 : 0;
                                return (
                                  <React.Fragment key={`span_${p.id}_${spIdx}`}>
                                    {showBridge && (
                                      <div
                                        className="pro-strip-band-bridge"
                                        style={{
                                          left: bridgeLeft,
                                          width: Math.max(0, left - bridgeLeft)
                                        }}
                                      />
                                    )}
                                    <div
                                      className="pro-strip-band-line"
                                      style={{
                                        left,
                                        width,
                                        background: p.color
                                      }}
                                    />
                                  </React.Fragment>
                                );
                              })}
                              {row.cells.map((cell) => {
                                const col = diagramModel.columns[cell.colIndex];
                                const isBreak = cell.colIndex > 0 && col && !col.connectToPrev;
                                return (
                                  <div
                                    key={`cell_${p.id}_${cell.colIndex}`}
                                    className={`pro-strip-cell${isBreak ? ' is-subcorridor-break' : ''}`}
                                    style={{ color: p.color }}
                                    title={
                                      cell.kind === 'pass'
                                        ? isEn
                                          ? `Pass non-stop (${cell.passSpeedKmh || 0} km/h)`
                                          : `越站直通（通过速度 ${cell.passSpeedKmh || 0} km/h）`
                                        : cell.kind === 'stop'
                                          ? isEn
                                            ? `Stop (+${cell.arrivalMin ?? 0} min)`
                                            : `停靠站（+${cell.arrivalMin ?? 0} 分）`
                                          : undefined
                                    }
                                  >
                                    {(cell.kind === 'origin' || cell.kind === 'terminus') && (
                                      <span className="pro-strip-node-terminal" />
                                    )}
                                    {cell.kind === 'stop' && <span className="pro-strip-node-stop" />}
                                    {cell.arrivalMin !== undefined &&
                                      cell.kind !== 'none' &&
                                      cell.kind !== 'pass' &&
                                      cell.kind !== 'origin' && (
                                        <span className="pro-strip-cell__min">
                                          {cell.arrivalMin.toFixed(1)}&apos;
                                        </span>
                                      )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          )}
        </div>,
        dockHost
      )
    : null;

  return (
    <>
      {siderContent}
      {stageRulerHud}
      {stageRidershipHud}
      {bottomDockContent}

      <Modal
        open={shortTurnModalOpen}
        title={isEn ? 'New Short-Turn / Loop Pattern' : '新建区间 / 环行交路'}
        okText={isEn ? 'Create Pattern' : '创建交路'}
        cancelText={isEn ? 'Cancel' : '取消'}
        onCancel={() => setShortTurnModalOpen(false)}
        onOk={handleConfirmShortTurn}
        destroyOnHidden
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 8 }}>
          <div className="pro-field">
            <label>{isEn ? 'Physical Line' : '所属物理线路'}</label>
            <ProSelect
              value={targetLineId}
              ariaLabel={isEn ? 'Physical Line' : '所属物理线路'}
              onChange={(lid) => {
                setTargetLineId(lid);
                const l = lines.find((item) => item.id === lid);
                setStStartId(l?.stationIds[0] || '');
                setStEndId(l?.stationIds[l.stationIds.length - 1] || '');
              }}
              options={lines.map((l) => ({ value: l.id, label: l.name }))}
            />
          </div>
          <div className="pro-field-row">
            <div className="pro-field">
              <label>
                {isEn
                  ? 'Origin Turnback (same station for loop)'
                  : '折返起点站（环线可选同站绕圈）'}
              </label>
              <ProSelect
                value={stStartId}
                ariaLabel={isEn ? 'Origin Turnback' : '折返起点站'}
                onChange={(v) => setStStartId(v)}
                options={(lines.find((l) => l.id === targetLineId)?.stationIds || []).map((sid) => ({
                  value: sid,
                  label: stationMap.get(sid)?.name || sid
                }))}
              />
            </div>
            <div className="pro-field">
              <label>{isEn ? 'Terminus Turnback' : '折返终点站'}</label>
              <ProSelect
                value={stEndId}
                ariaLabel={isEn ? 'Terminus Turnback' : '折返终点站'}
                onChange={(v) => setStEndId(v)}
                options={(lines.find((l) => l.id === targetLineId)?.stationIds || []).map((sid) => ({
                  value: sid,
                  label: stationMap.get(sid)?.name || sid
                }))}
              />
            </div>
          </div>
          <div className="pro-card__hint">
            {isEn
              ? 'Selected endpoints will automatically be enabled with turnback capability.'
              : '创建后将自动为所选起止车站标记「具备折返配线」。'}
          </div>
        </div>
      </Modal>

      <Modal
        open={throughModalOpen}
        title={isEn ? 'New Multi-Segment / Through-Service Pattern' : '新建多段直通交路'}
        okText={isEn ? 'Create Pattern' : '创建交路'}
        cancelText={isEn ? 'Cancel' : '取消'}
        width={640}
        onCancel={() => setThroughModalOpen(false)}
        onOk={handleConfirmThroughPattern}
        okButtonProps={{ disabled: throughDraftCheck.issues.length > 0 }}
        destroyOnHidden
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 6 }}>
          <div className="pro-card__hint">
            {isEn
              ? 'Chain multiple segments across lines or tiers. Changing lines requires an active track junction/link under Connections; continuing on the same line switches service tier mid-route (e.g. Ltd Exp → Express → Local).'
              : '若干段串联：每段在一条线上运行、车种与停站各自设定。换线必须经由「跨线连接」页启用的道岔 / 联络线；同线相接表示在该站变更车种（如 特急 → 急行 → 各停）。'}
          </div>
          {thSegments.map((seg, k) => {
            const segLine = lines.find((l) => l.id === seg.lineId);
            const prevSeg = k > 0 ? thSegments[k - 1] : null;
            const viaOptions = prevSeg ? connectionOptionsFrom(prevSeg.lineId) : [];
            const isSameLine = Boolean(prevSeg) && !seg.viaConnectionId;
            return (
              <div key={`th_seg_${k}`} className="pro-segment-draft">
                <div className="pro-segment-draft__head">
                  <span className="pro-code-pill" style={{ background: '#7c3aed' }}>
                    {isEn ? `Seg ${k + 1}` : `第 ${k + 1} 段`}
                  </span>
                  <span className="pro-segment-draft__line" style={{ color: segLine?.color }}>
                    {segLine?.name || seg.lineId}
                  </span>
                  {k > 0 && k === thSegments.length - 1 && (
                    <button
                      type="button"
                      className="pro-btn pro-btn--sm pro-btn--danger"
                      style={{ marginLeft: 'auto' }}
                      onClick={() => setThSegments((prev) => prev.slice(0, -1))}
                    >
                      {isEn ? 'Delete Segment' : '删除此段'}
                    </button>
                  )}
                </div>
                {k === 0 ? (
                  <div className="pro-field">
                    <label>{isEn ? 'Line' : '线路'}</label>
                    <ProSelect
                      value={seg.lineId}
                      ariaLabel={isEn ? 'Segment 1 Line' : '第 1 段线路'}
                      onChange={(lid) => {
                        const l = lines.find((item) => item.id === lid);
                        const from = l?.stationIds[0] || '';
                        patchThroughSegment(0, { lineId: lid, fromStationId: from, toStationId: farthestLineEnd(lid, from) });
                      }}
                      options={lines.map((l) => ({ value: l.id, label: l.name }))}
                    />
                  </div>
                ) : (
                  <div className="pro-field">
                    <label>{isEn ? 'Continuation' : '接续方式'}</label>
                    <ProSelect
                      value={isSameLine ? '__same__' : seg.viaConnectionId}
                      searchable={false}
                      ariaLabel={isEn ? 'Segment Continuation' : '接续方式'}
                      onChange={(v) => setThroughSegmentVia(k, v)}
                      options={[
                        {
                          value: '__same__',
                          label: isEn
                            ? `Same-line tier change at "${stationMap.get(prevSeg!.toStationId)?.name || prevSeg!.toStationId}"`
                            : `同线变更车种（在「${stationMap.get(prevSeg!.toStationId)?.name || prevSeg!.toStationId}」）`
                        },
                        ...viaOptions.map((opt) => ({
                          value: opt.conn.id,
                          label: `${isEn ? 'Via ' : '经 '}${opt.conn.name} → ${lines.find((l) => l.id === opt.lineId)?.name || opt.lineId}`
                        }))
                      ]}
                    />
                  </div>
                )}
                <div className="pro-field-row">
                  <div className="pro-field">
                    <label>{isEn ? 'Origin Station' : '起点站'}</label>
                    {k === 0 ? (
                      <ProSelect
                        value={seg.fromStationId}
                        ariaLabel={isEn ? 'Origin Station' : '起点站'}
                        onChange={(v) => patchThroughSegment(0, { fromStationId: v })}
                        options={(segLine?.stationIds || []).map((sid) => ({
                          value: sid,
                          label: stationMap.get(sid)?.name || sid
                        }))}
                      />
                    ) : (
                      <div className="pro-input pro-input--readonly">{stationMap.get(seg.fromStationId)?.name || seg.fromStationId}</div>
                    )}
                  </div>
                  <div className="pro-field">
                    <label>{isEn ? 'Destination Station' : '终点站'}</label>
                    <ProSelect
                      value={seg.toStationId}
                      ariaLabel={isEn ? 'Destination Station' : '终点站'}
                      onChange={(v) => patchThroughSegment(k, { toStationId: v })}
                      options={(segLine?.stationIds || []).map((sid) => ({
                        value: sid,
                        label: stationMap.get(sid)?.name || sid
                      }))}
                    />
                  </div>
                </div>
                <div className="pro-field-row pro-field-row--3">
                  <div className="pro-field">
                    <label>{isEn ? 'Tier Code' : '车种名'}</label>
                    <input
                      className="pro-input"
                      maxLength={8}
                      value={seg.code}
                      onChange={(e) => patchThroughSegment(k, { code: e.target.value })}
                    />
                  </div>
                  <div className="pro-field">
                    <label>{isEn ? 'Service Category' : '车种类别'}</label>
                    <ProSelect
                      value={seg.category}
                      searchable={false}
                      ariaLabel={isEn ? 'Service Category' : '车种类别'}
                      onChange={(v) => patchThroughSegment(k, { category: v as ProServiceCategory })}
                      options={SERVICE_CATEGORY_ORDER.map((c) => ({
                        value: c,
                        label: getServiceCategoryLabel(c, language)
                      }))}
                    />
                  </div>
                  <div className="pro-field">
                    <label>{isEn ? 'Stopping Pattern' : '停站'}</label>
                    <ProSelect
                      value={seg.stopRule}
                      searchable={false}
                      ariaLabel={isEn ? 'Stopping Pattern' : '停站'}
                      onChange={(v) => patchThroughSegment(k, { stopRule: v as ThroughDraftSegment['stopRule'] })}
                      options={[
                        { value: 'all', label: isEn ? 'All stops' : '站站停' },
                        { value: 'major', label: isEn ? 'Transfers only' : '只停换乘站' },
                        { value: 'ends', label: isEn ? 'Segment end only' : '只停本段终点' }
                      ]}
                    />
                  </div>
                </div>
              </div>
            );
          })}
          <button type="button" className="pro-btn pro-btn--sm" onClick={appendThroughSegment}>
            {isEn ? '+ Add Segment' : '+ 追加一段'}
          </button>
          {throughDraftCheck.issues.length > 0 ? (
            <div className="pro-card__hint" style={{ color: '#b45309' }}>
              {throughDraftCheck.issues.slice(0, 3).map((msg, idx) => (
                <div key={idx}>• {msg}</div>
              ))}
            </div>
          ) : (
            <div className="pro-card__hint">
              {isEn
                ? `${throughDraftCheck.routeSteps.filter((st) => st.kind === 'section').length} sections, ${throughDraftCheck.routeSteps.filter((st) => st.kind === 'connection').length} track link(s). You can fine-tune stops and segment tiers after creating.`
                : `共 ${throughDraftCheck.routeSteps.filter((st) => st.kind === 'section').length} 个区间、${throughDraftCheck.routeSteps.filter((st) => st.kind === 'connection').length} 处跨线连接。创建后可在交路卡片里逐站改停站、改各段车种。`}
            </div>
          )}
        </div>
      </Modal>
    </>
  );
};

export default ProWorkspace;
