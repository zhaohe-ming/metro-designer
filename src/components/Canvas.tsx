import {
  AMAP_REFERENCE_ZOOM,
  computeAmapVisualScales,
  computePlainVisualScales,
  estimateSingleLineTextWidth,
  liveElementScaleRatio,
  plainCanvasChannelScale
} from '../lib/canvasZoom';
import {
  boundsIntersect,
  computeFlatPolylineBounds,
  computeVisibleWorldBounds,
  pointInBounds,
  WorldBounds
} from '../lib/viewportCull';
import {
  drawFastNetworkToCanvas2D,
  FastLineBadge,
  FastNetworkScene,
  FastNetworkSegment,
  FastNetworkStation,
  FastTransferLink
} from '../lib/canvasFastDraw';
import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from 'react';
import Konva from 'konva';
import { Stage, Layer, Circle, Text, Group, Line, Rect, Arc, Path, Shape, Image as KonvaImage } from 'react-konva';
import { Button, message, Dropdown, Tooltip } from 'antd';
import { TransitTrackGlyph } from './TransitLoader';
import {
  CheckOutlined,
  CloseOutlined,
  CompassOutlined,
  DownOutlined,
  DragOutlined,
  NodeIndexOutlined,
  PlusOutlined,
  SelectOutlined,
  TranslationOutlined
} from '@ant-design/icons';
import { api } from '../api';
import {
  LightCityFeature,
  LightCityLabelKind,
  LightCityPoint,
  BuildStatus,
  LightCityRoadKind,
  LightCitySettings,
  LightCityZoneKind,
  MapLegendSettings,
  MapSettings,
  Station,
  Line as LineType,
  Section,
  TransferLink,
  Waypoint,
  LINE_COLORS,
  isJunctionStation,
  normalizeBuildStatus,
  normalizeMapSettings,
  normalizeStationBadges,
  normalizeStationSubName
} from '../types';
import { computeStationLabelMetrics, drawStationBadgesCanvas2d } from '../lib/stationBadges';
import {
  drawLightCityToCanvas2D,
  getLightCityPalette,
  getLightCityWorldBounds,
  invalidateLightCityCanvasCaches,
  snapTerrainDrawPoint,
  TerrainSnapResult
} from '../lib/lightCityCanvas';
import { LightCitySculptBar, TerrainTool } from './LightCitySculptBar';
import { getCityStylePreset, resolveLineBadgeVisual } from '../stylePresets';
import { resolveLineBadgeColors, resolveReadableStationLabelColor } from '../lib/canvasTheme';
import { attachKonvaContextRecovery, scheduleKonvaStageRecovery } from '../lib/konvaRecovery';
import {
  planInterchange,
  buildCurvedArrowPath,
  computeCapsuleLayout,
  computeHubCapsuleLayout
} from '../lib/interchange';
import {
  computePendingStationStatusMap,
  computeStationTangentAngles,
  getTrackStrokePasses,
  resolveSectionTrackStyle
} from '../lib/lineTrackStyle';
import {
  computeCornerHandleInfo,
  radiusFromCornerHandleDrag,
  RPoint
} from '../lib/roundedPath';
import {
  buildSectionRenderGeometry,
  computeNetworkParallelLayout,
  findWaypointInsertIndex,
  moveLineInParallelOrder,
  SectionParallelMeta
} from '../lib/offsetPath';
import {
  connectStationsOnLine,
  deleteStationsFromGraph,
  deriveLineTopology,
  insertStationOnSection,
  MapGraph,
  mergeStationsIntoInterchange
} from '../lib/graphOps';
import { AppAction } from '../lib/commandParser';
import { useAmapViewport } from '../lib/useAmapViewport';
import { AMAP_KEY_REQUIRED_ERROR } from '../amapLoader';
import { GeoBounds, lngLatToWorldPx } from '../lib/geoTileMap';
import { createId } from '../utils/id';
import ElasticCapsuleTabs from './ElasticCapsuleTabs';
import CanvasStartPrompt from './CanvasStartPrompt';
import CanvasOnboardingModal, {
  hasSeenCanvasOnboarding,
  markCanvasOnboardingSeen
} from './CanvasOnboardingModal';
import { TouchViewportGesture, TouchPoint } from '../lib/touchViewport';
import { useElasticToolbar } from '../lib/useElasticToolbar';
import { useVisualViewport } from '../hooks/useVisualViewport';
import {
  computeTouchAimScreenPoint,
  shouldActivateTouchAim,
  triggerLightHaptic
} from '../lib/mobileTouchAim';
import {
  CANVAS_THEME_PALETTES,
  CANVAS_TOOL_ORDER,
  CanvasOverlayRenderContext,
  CanvasTool,
  computeReferenceImageWorldPlacement,
  DEFAULT_AMAP_SETTINGS,
  distanceToSegment,
  DRAW_STATION_SNAP_SCREEN_PX,
  generateNextStationName,
  getDefaultCanvasBackground,
  LabelRect,
  REFERENCE_BG_MAX_SCALE,
  REFERENCE_BG_MIN_SCALE,
  ReferenceBgImageState,
  scaleReferenceImageCentered,
  SECTION_HIT_STROKE_WIDTH,
  StationInfoModalState,
  WHEEL_STEP_LOCK_MS,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP_FACTOR
} from './canvas/canvasUtils';
import {
  computeLineNamePlacements,
  computeStationLabelPlacements,
  LineNamePlacementItem
} from './canvas/canvasLabelLayout';
import CanvasHudOverlays from './canvas/CanvasHudOverlays';
import CanvasTerrainLayer from './canvas/CanvasTerrainLayer';
import CanvasSelectionModals from './canvas/CanvasSelectionModals';
import CanvasContextMenus from './canvas/CanvasContextMenus';
import MapLegendCard from './canvas/MapLegendCard';
import RoutePlannerPanel, { RoutePickTarget } from './canvas/RoutePlannerPanel';
import SelectionAlignBar from './canvas/SelectionAlignBar';
import { resolveEffectiveLegendSettings } from '../lib/mapLegend';
import { inspectNetworkTrackBuildStates, planTransitRoutes, RouteOption } from '../lib/routePlanner';
import {
  alignSelectedStations,
  BatchAlignOperationResult,
  computeSmartAlign,
  DEFAULT_SMART_ALIGN_PREFS,
  distributeSelectedStations,
  findInternalWaypointSectionIds,
  SmartAlignCandidate,
  SmartAlignPreferences,
  SmartAlignResult,
  StationAlignMode,
  StationDistributeAxis,
  straightenSelectedStations,
  StraightenStationsOptions
} from '../lib/smartAlign';
import type { ProOpsDocument } from '../pro-ops/types';

export type { CanvasTool, CanvasOverlayRenderContext };

const __perfEnabled = (() => {
  try {
    return typeof window !== 'undefined' && window.localStorage?.getItem('metro_perf') === '1';
  } catch {
    return false;
  }
})();
const perfMark = (label: string, startTime: number) => {
  if (!__perfEnabled) return;
  const ms = performance.now() - startTime;
  if (ms > 0.5) {
    console.log(`[metro-perf] ${label}: ${ms.toFixed(2)}ms`);
  }
};
const __perfMarkRender = (componentName: string, prevRef: { current: number }) => {
  if (!__perfEnabled) return;
  const now = performance.now();
  const since = now - prevRef.current;
  prevRef.current = now;
  if (since > 0 && since < 2000) {
    console.log(`[metro-perf] ${componentName} render +${since.toFixed(0)}ms since last`);
  }
};


interface CanvasProps {
  readOnly?: boolean;
  onReadOnlyStationClick?: (station: Station) => void;
  onReadOnlySectionClick?: (section: Section) => void;
  onReadOnlyStageClick?: (point: { x: number; y: number; lng?: number; lat?: number }) => void;
  renderStageOverlay?: (ctx: CanvasOverlayRenderContext) => React.ReactNode;
  currentLineId: string | null;
  lines: LineType[];
  sections: Section[];
  stations: Station[];
  mapSettings: MapSettings;
  mapName?: string;
  smartAlignPrefs?: SmartAlignPreferences;
  proOps?: ProOpsDocument | null;
  documentKey?: string;
  isDocumentLoading?: boolean;
  language?: 'zh-CN' | 'en-US';
  onAddStation: (station: Station) => void;
  onUpdateStation: (station: Station) => void;
  onAddStationToLine: (
    stationId: string,
    options?: { mode?: 'default' | 'connect' | 'only'; connectToStationId?: string }
  ) => void;
  onRenameStation: (stationId: string, name: string) => void;
  onDeleteSection: (sectionId: string) => void;
  onReorderStations: (lineId: string, stationIds: string[]) => void;
  onDeleteStation: (stationId: string) => void;
  onUpdateStations?: (stations: Station[]) => void;
  onUpdateSection?: (sectionId: string, patch: Partial<Section>) => void;
  onApplyGraphTransaction?: (
    updater: (current: MapGraph) => MapGraph,
    options?: { recordHistory?: boolean; selectLineId?: string | null }
  ) => void;
  onSelectLine?: (lineId: string | null) => void;
  onRemoveStationFromLine?: (lineId: string, stationId: string) => void;
  onMapSettingsChange?: (settings: MapSettings) => void;
  onStageReady?: (stage: any) => void;
  onBeginInteraction?: () => void;
  onCreateLine?: () => void;
  onStartWithLightCity?: () => void;
  onStartWithAmap?: () => void;
  onOpenAmapSettings?: () => void;
  onSwitchToPlainBaseMap?: () => void;
  externalOpenTerrainSculptSeq?: number;
  viewCommand?: { seq: number; action: AppAction } | null;
  mobileViewControlsHost?: HTMLDivElement | null;
  isGuest?: boolean;
  onRequireAuth?: () => void;
  initialViewport?: { scale: number; x: number; y: number };
  fitOnMount?: boolean;
  onViewportChange?: (viewport: { scale: number; x: number; y: number }) => void;
}

const Canvas: React.FC<CanvasProps> = ({
  readOnly = false,
  onReadOnlyStationClick,
  onReadOnlySectionClick,
  onReadOnlyStageClick,
  renderStageOverlay,
  currentLineId,
  lines,
  sections,
  stations,
  mapSettings,
  mapName,
  smartAlignPrefs = DEFAULT_SMART_ALIGN_PREFS,
  proOps,
  documentKey = 'draft',
  isDocumentLoading = false,
  language = 'zh-CN',
  onAddStation,
  onUpdateStation,
  onAddStationToLine,
  onRenameStation,
  onDeleteSection,
  onDeleteStation,
  onUpdateStations,
  onUpdateSection,
  onApplyGraphTransaction,
  onSelectLine,
  onRemoveStationFromLine,
  onMapSettingsChange,
  onStageReady,
  onBeginInteraction,
  onCreateLine,
  onStartWithLightCity,
  onStartWithAmap,
  onOpenAmapSettings,
  onSwitchToPlainBaseMap,
  externalOpenTerrainSculptSeq,
  viewCommand,
  mobileViewControlsHost,
  initialViewport,
  fitOnMount,
  onViewportChange,
  isGuest,
  onRequireAuth
}) => {
  const isEn = language === 'en-US';
  const text = isEn
    ? {
        tools: { select: 'Select', draw: 'Draw', pan: 'Pan' },
        touchHints: {
          select: 'Tap station to edit · Drag track for bend · 2 fingers to navigate',
          drawIdle: 'Tap blank to place station · Tap station to extend',
          drawActive: (name: string) => `From ${name}: tap blank to add station`,
          pan: '1 finger pan · 2 fingers zoom · Long-press station to edit'
        },
        zoomIn: 'Zoom in',
        zoomOut: 'Zoom out',
        fitView: 'Fit view',
        resetView: 'Reset view',
        zoom: 'Zoom',
        search: 'Find station (Ctrl+F)',
        guide: 'Gestures & Shortcuts (?)'
      }
    : {
        tools: { select: '选择', draw: '绘制', pan: '移动' },
        touchHints: {
          select: '点站点编辑 · 拖线段拉拐点 · 双指缩放平移',
          drawIdle: '点空白建站起笔 · 点已有站延伸或拉支线',
          drawActive: (name: string) => `从「${name}」连笔：点空白落站 · 点已有站连入`,
          pan: '单指平移 · 双指缩放 · 长按站点唤出菜单'
        },
        zoomIn: '放大',
        zoomOut: '缩小',
        fitView: '适应视图',
        resetView: '重置视图',
        zoom: '缩放',
        search: '搜索站点 (Ctrl+F)',
        guide: '手势与快捷键指南 (?)'
      };

  const [isCompact, setIsCompact] = useState(() =>
    window.matchMedia('(max-width: 768px), (max-width: 1024px) and (max-height: 500px)').matches
  );
  useEffect(() => {
    const query = window.matchMedia('(max-width: 768px), (max-width: 1024px) and (max-height: 500px)');
    const update = () => setIsCompact(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (!isCompact && !window.matchMedia('(pointer: coarse)').matches) return;
    const previous = Konva.hitOnDragEnabled;
    Konva.hitOnDragEnabled = true;
    return () => {
      Konva.hitOnDragEnabled = previous;
    };
  }, [isCompact]);

  // 默认工具：只读与移动端为 pan，桌面端统一为 select（由用户手动建线/选线后再进入绘制）
  const [activeTool, setActiveTool] = useState<CanvasTool>(() => {
    if (readOnly) return 'pan';
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(max-width: 768px), (max-width: 1024px) and (max-height: 500px)').matches
    ) {
      return 'pan';
    }
    return 'select';
  });
  const activeToolRef = useRef<CanvasTool>(activeTool);
  activeToolRef.current = activeTool;

  // 连续绘制钢笔状态机
  const [drawAnchorStationId, setDrawAnchorStationId] = useState<string | null>(null);
  const [drawPendingWaypoints, setDrawPendingWaypoints] = useState<Waypoint[]>([]);
  const [drawWaypointSubmode, setDrawWaypointSubmode] = useState(false);
  const [drawSnapStationId, setDrawSnapStationId] = useState<string | null>(null);
  const drawSnapStationIdRef = useRef<string | null>(null);
  const drawingPointsRef = useRef<number[]>([]);

  // 选中态与圆弧编辑器彻底分离：
  // selectedWaypoint 仅用于选中高亮或按 Delete 删除；
  // arcEditorWaypoint 仅在右键途经点一级菜单点击「调整圆弧」后才打开，绝不与一级菜单同时弹出！
  const [selectedStationIds, setSelectedStationIds] = useState<Set<string>>(() => new Set());
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [selectedWaypoint, setSelectedWaypoint] = useState<{ sectionId: string; waypointIndex: number } | null>(null);
  const [arcEditorWaypoint, setArcEditorWaypoint] = useState<{ sectionId: string; waypointIndex: number } | null>(null);
  const [mergeTargetStationId, setMergeTargetStationId] = useState<string | null>(null);
  const [highlightedStationId, setHighlightedStationId] = useState<string | null>(null);

  // 框选矩形（世界坐标）
  const [marqueeWorldRect, setMarqueeWorldRect] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    additive: boolean;
  } | null>(null);

  // 非阻塞行内站点改名胶囊
  const [inlineRename, setInlineRename] = useState<{
    stationId: string;
    value: string;
    originalName: string;
  } | null>(null);
  const inlineRenameInputRef = useRef<HTMLInputElement | null>(null);
  const [translatingInline, setTranslatingInline] = useState(false);

  // 空格键临时抓手 & 中键平移
  const [isSpaceHeld, setIsSpaceHeld] = useState(false);
  const isSpaceHeldRef = useRef(false);
  const isMiddlePanningRef = useRef(false);

  // Ctrl+F 快速搜站、路线规划 & 新手引导弹窗
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [routePlannerOpen, setRoutePlannerOpen] = useState(false);
  const [routeFromStationId, setRouteFromStationId] = useState<string | null>(null);
  const [routeToStationId, setRouteToStationId] = useState<string | null>(null);
  const [routePickTarget, setRoutePickTarget] = useState<RoutePickTarget>(null);
  const [selectedRouteOptionIndex, setSelectedRouteOptionIndex] = useState(0);
  const [routeIncludePlanned, setRouteIncludePlanned] = useState(false);
  const [pendingTransferFromId, setPendingTransferFromId] = useState<string | null>(null);
  const [transferHoverWorld, setTransferHoverWorld] = useState<{ x: number; y: number } | null>(null);
  const [hoveredTransferLinkId, setHoveredTransferLinkId] = useState<string | null>(null);
  const [editingTransferLink, setEditingTransferLink] = useState<{
    linkId: string;
    x: number;
    y: number;
    label: string;
  } | null>(null);
  const [onboardingState, setOnboardingState] = useState<{ open: boolean; view: 'tour' | 'cheatsheet' }>({
    open: false,
    view: 'tour'
  });

  // 画布背景与右键菜单状态
  const [canvasBackgroundColor, setCanvasBackgroundColor] = useState<string>(() =>
    getDefaultCanvasBackground(mapSettings.canvasTheme)
  );
  const [canvasBackgroundImage, setCanvasBackgroundImage] = useState<ReferenceBgImageState | null>(null);
  const [referenceBgCalibrating, setReferenceBgCalibrating] = useState(false);
  const referenceBgUrlRef = useRef<string | null>(null);
  const [canvasContextMenu, setCanvasContextMenu] = useState<{ visible: boolean; x: number; y: number }>({
    visible: false,
    x: 0,
    y: 0
  });
  const [canvasColorModal, setCanvasColorModal] = useState<{
    visible: boolean;
    currentColor: string;
    showPicker: boolean;
  }>({
    visible: false,
    currentColor: getDefaultCanvasBackground(mapSettings.canvasTheme),
    showPicker: false
  });
  const [stationContextMenu, setStationContextMenu] = useState<{
    visible: boolean;
    x: number;
    y: number;
    station: Station | null;
  }>({ visible: false, x: 0, y: 0, station: null });
  const [sectionContextMenu, setSectionContextMenu] = useState<{
    visible: boolean;
    x: number;
    y: number;
    sectionKey: string | null;
    waypointIndex: number | null;
    waypointOnly: boolean;
  }>({
    visible: false,
    x: 0,
    y: 0,
    sectionKey: null,
    waypointIndex: null,
    waypointOnly: false
  });
  const [stationInfoModal, setStationInfoModal] = useState<StationInfoModalState>({
    visible: false,
    station: null,
    note: '',
    badges: [],
    subName: '',
    status: 'operating'
  });
  const [translatingSubName, setTranslatingSubName] = useState(false);

  const touchGestureRef = useRef(new TouchViewportGesture());
  const touchTapAllowedRef = useRef(false);
  const longPressTimerRef = useRef<number | null>(null);
  const [mouseDownPosition, setMouseDownPosition] = useState<{ x: number; y: number } | null>(null);

  useVisualViewport();
  const [mobileLabelPosOpen, setMobileLabelPosOpen] = useState(false);

  // 直接节点引用表（彻底消灭 stage.findOne 递归全树查找导致的跟随延迟）
  const containerRef = useRef<HTMLDivElement | null>(null);
  const amapContainerRef = useRef<HTMLDivElement | null>(null);
  const cursorDotDomRef = useRef<HTMLDivElement | null>(null);
  const alignBadgeDomRef = useRef<HTMLDivElement | null>(null);
  const touchAimDomRef = useRef<HTMLDivElement | null>(null);
  const touchAimStemDomRef = useRef<HTMLDivElement | null>(null);
  const touchAimStateRef = useRef<{
    active: boolean;
    originScreen: { x: number; y: number };
    aimedScreen: { x: number; y: number };
    aimedWorld: { x: number; y: number };
    snapStationId: string | null;
  } | null>(null);
  const lastSectionTapRef = useRef<{
    sectionId: string;
    world: { x: number; y: number };
    screen: { x: number; y: number };
  } | null>(null);
  const stageRef = useRef<any>(null);
  const mainNetworkLayerRef = useRef<any>(null);
  const mainNetworkGroupRef = useRef<any>(null);
  const fastProxyShapeRef = useRef<any>(null);
  const fastNetworkSceneRef = useRef<FastNetworkScene | null>(null);
  const interactionSnapshotActiveRef = useRef(false);
  const pendingProxyReleaseAfterCommitRef = useRef(false);
  const zoomOverrideActiveRef = useRef(false);
  const overlayLayerRef = useRef<any>(null);
  const drawingPreviewLineRef = useRef<any>(null);
  const tempDragWaypointRef = useRef<any>(null);
  const guideLineRefs = useRef<Array<any>>([null, null, null, null]);
  const alignTargetRingRefs = useRef<Array<any>>([null, null]);
  const alignIntersectRef = useRef<any>(null);
  const alignSpacingRefs = useRef<Array<any>>([null, null]);
  const sectionVisNodeMapRef = useRef<Map<string, Map<number, any>>>(new Map());
  const sectionHitNodeMapRef = useRef<Map<string, any>>(new Map());
  const stationGroupNodeMapRef = useRef<Map<string, any>>(new Map());
  const lineBadgeNodeMapRef = useRef<Map<string, any>>(new Map());
  const waypointNodeMapRef = useRef<Map<string, any>>(new Map());

  const syncZoomElementSizesRef = useRef<(viewportScale: number) => void>(() => {});
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [stageSize, setStageSize] = useState({ width: 960, height: 640 });
  const stageSizeRef = useRef(stageSize);
  stageSizeRef.current = stageSize;
  const committedViewportRef = useRef({ x: 0, y: 0, scale: 1 });
  const canvasInteractionEndTimerRef = useRef<number | null>(null);
  const wheelStepLockRef = useRef(0);
  const __perfRenderRef = useRef(performance.now());
  __perfMarkRender('Canvas', __perfRenderRef);
  const lastPointerPositionRef = useRef({ x: 0, y: 0 });
  const latestMapSettingsRef = useRef(mapSettings);
  const previousBaseMapModeRef = useRef(mapSettings.baseMap.mode);
  const previousDocumentKeyRef = useRef(documentKey);
  const [isMapInteracting, setIsMapInteracting] = useState(false);
  const isMapInteractingRef = useRef(false);
  isMapInteractingRef.current = isMapInteracting;
  const [isDragging, setIsDragging] = useState(false);
  const [isDraggingNode, setIsDraggingNode] = useState(false);
  const isAmapMode = mapSettings.baseMap.mode === 'amap';
  const isLightCityMode = mapSettings.baseMap.mode === 'light-city';
  const lightCity = mapSettings.baseMap.lightCity;
  const isLargeGraph = stations.length > 200 || sections.length > 200;
  const useFastInteractionProxy = isLargeGraph || stations.length >= 120;

  // 轻城市「底图造景」独立状态（平时关闭，地形元素 100% 锁定防误触）
  const [terrainEditMode, setTerrainEditMode] = useState(false);
  const [terrainTool, setTerrainTool] = useState<TerrainTool>('select');
  const [terrainRiverWidth, setTerrainRiverWidth] = useState(68);
  const [terrainWaterSubKind, setTerrainWaterSubKind] = useState<'water' | 'island'>('water');
  const [terrainZoneSubKind, setTerrainZoneSubKind] = useState<'urban' | 'park'>('park');
  const [terrainRoadSubKind, setTerrainRoadSubKind] = useState<LightCityRoadKind>('express');
  const [terrainLabelSubKind, setTerrainLabelSubKind] = useState<LightCityLabelKind>('district');
  const [terrainDraftPoints, setTerrainDraftPoints] = useState<LightCityPoint[]>([]);
  const [terrainHoverWorld, setTerrainHoverWorld] = useState<LightCityPoint | null>(null);
  const [terrainSnap, setTerrainSnap] = useState<TerrainSnapResult | null>(null);
  const [selectedTerrainFeatureId, setSelectedTerrainFeatureId] = useState<string | null>(null);
  const [terrainLabelDraft, setTerrainLabelDraft] = useState<{
    x: number;
    y: number;
    value: string;
    editingFeatureId?: string;
  } | null>(null);
  const terrainLabelInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isLightCityMode && terrainEditMode) {
      setTerrainEditMode(false);
      setTerrainDraftPoints([]);
      setTerrainSnap(null);
      setSelectedTerrainFeatureId(null);
      setTerrainLabelDraft(null);
    }
  }, [isLightCityMode, terrainEditMode]);

  useEffect(() => {
    if (externalOpenTerrainSculptSeq && isLightCityMode && !readOnly) {
      setTerrainEditMode(true);
      setTerrainTool('river');
      setTerrainDraftPoints([]);
      setTerrainSnap(null);
      setSelectedTerrainFeatureId(null);
    }
  }, [externalOpenTerrainSculptSeq, isLightCityMode, readOnly]);

  useEffect(() => {
    if (terrainLabelDraft) {
      requestAnimationFrame(() => {
        terrainLabelInputRef.current?.focus();
        terrainLabelInputRef.current?.select();
      });
    }
  }, [terrainLabelDraft]);

  const commitLightCityUpdate = useCallback(
    (updater: (current: LightCitySettings) => LightCitySettings, recordHistory = true) => {
      if (!onMapSettingsChange) return;
      const applyWithBase = (baseCurrent: LightCitySettings) => {
        if (recordHistory) onBeginInteraction?.();
        const nextLc = updater(baseCurrent);
        onMapSettingsChange(
          normalizeMapSettings({
            ...latestMapSettingsRef.current,
            baseMap: {
              ...latestMapSettingsRef.current.baseMap,
              mode: 'light-city',
              lightCity: nextLc
            }
          })
        );
      };
      const existing = latestMapSettingsRef.current.baseMap.lightCity;
      if (existing) {
        applyWithBase(existing);
      } else {
        void import('../lib/lightCityGenerator').then(({ generateLightCity }) => {
          applyWithBase(generateLightCity({ archetype: 'river', stations, language }));
        });
      }
    },
    [language, onBeginInteraction, onMapSettingsChange, stations]
  );

  const selectedTerrainFeature = useMemo(
    () => lightCity?.features.find((f) => f.id === selectedTerrainFeatureId) || null,
    [lightCity, selectedTerrainFeatureId]
  );

  const finishTerrainDraft = useCallback(
    (closeLoop = false) => {
      if (!terrainDraftPoints.length) return;
      const pts = terrainDraftPoints.map((p) => ({
        x: Math.round(p.x * 10) / 10,
        y: Math.round(p.y * 10) / 10
      }));
      const newId = `lc_${Date.now().toString(36)}_${Math.floor(Math.random() * 999)}`;
      let newFeature: LightCityFeature | null = null;
      if (terrainTool === 'river' && pts.length >= 2) {
        newFeature = { id: newId, type: 'river', width: terrainRiverWidth, points: pts };
      } else if (terrainTool === 'waterArea' && pts.length >= 3) {
        newFeature =
          terrainWaterSubKind === 'island'
            ? { id: newId, type: 'zone', kind: 'island', points: pts }
            : { id: newId, type: 'waterArea', points: pts };
      } else if (terrainTool === 'zone' && pts.length >= 3) {
        newFeature = { id: newId, type: 'zone', kind: terrainZoneSubKind, points: pts };
      } else if (terrainTool === 'road' && pts.length >= 2) {
        newFeature = {
          id: newId,
          type: 'road',
          kind: terrainRoadSubKind,
          ...(closeLoop && pts.length >= 3 ? { closed: true } : {}),
          points: pts
        };
      }
      setTerrainDraftPoints([]);
      if (newFeature) {
        commitLightCityUpdate((cur) => ({
          ...cur,
          features: [...cur.features, newFeature!]
        }));
        setSelectedTerrainFeatureId(newFeature.id);
      }
    },
    [
      commitLightCityUpdate,
      terrainDraftPoints,
      terrainRiverWidth,
      terrainRoadSubKind,
      terrainTool,
      terrainWaterSubKind,
      terrainZoneSubKind
    ]
  );

  const commitTerrainLabelDraft = useCallback(() => {
    if (!terrainLabelDraft) return;
    const val = terrainLabelDraft.value.trim();
    const editingId = terrainLabelDraft.editingFeatureId;
    const { x, y } = terrainLabelDraft;
    setTerrainLabelDraft(null);
    if (!val) return;
    if (editingId) {
      commitLightCityUpdate((cur) => ({
        ...cur,
        features: cur.features.map((f) => (f.id === editingId && f.type === 'label' ? { ...f, text: val } : f))
      }));
      return;
    }
    const newId = `lbl_${Date.now().toString(36)}_${Math.floor(Math.random() * 999)}`;
    commitLightCityUpdate((cur) => ({
      ...cur,
      features: [
        ...cur.features,
        { id: newId, type: 'label', kind: terrainLabelSubKind, x, y, text: val }
      ]
    }));
    setSelectedTerrainFeatureId(newId);
  }, [commitLightCityUpdate, terrainLabelDraft, terrainLabelSubKind]);

  const deleteSelectedTerrainFeature = useCallback(() => {
    if (!selectedTerrainFeatureId) return;
    const targetId = selectedTerrainFeatureId;
    setSelectedTerrainFeatureId(null);
    commitLightCityUpdate((cur) => ({
      ...cur,
      features: cur.features.filter((f) => f.id !== targetId)
    }));
  }, [commitLightCityUpdate, selectedTerrainFeatureId]);

  const handleRerollLightCity = useCallback(() => {
    const currentArch = lightCity?.archetype && lightCity.archetype !== 'custom' ? lightCity.archetype : 'river';
    const nextSeed = Math.floor(100000 + Math.random() * 899999);
    void import('../lib/lightCityGenerator').then(({ generateLightCity }) => {
      const fresh = generateLightCity({ archetype: currentArch, seed: nextSeed, stations, language });
      commitLightCityUpdate((cur) => ({
        ...fresh,
        opacity: cur.opacity,
        layerVisibility: cur.layerVisibility
      }));
      setSelectedTerrainFeatureId(null);
      setTerrainDraftPoints([]);
    });
  }, [commitLightCityUpdate, language, lightCity?.archetype, stations]);

  // O(1) 主键与拓扑缓存表
  const lineOrderMap = useMemo(() => {
    const map = new Map<string, number>();
    lines.forEach((line, idx) => map.set(line.id, idx));
    return map;
  }, [lines]);

  const lineById = useMemo(() => {
    const map = new Map<string, LineType>();
    lines.forEach((line) => map.set(line.id, line));
    return map;
  }, [lines]);

  const stationById = useMemo(() => {
    const map = new Map<string, Station>();
    stations.forEach((station) => map.set(station.id, station));
    return map;
  }, [stations]);

  const sectionById = useMemo(() => {
    const map = new Map<string, Section>();
    sections.forEach((section) => map.set(section.id, section));
    return map;
  }, [sections]);

  const stationToSections = useMemo(() => {
    const map = new Map<string, Section[]>();
    sections.forEach((section) => {
      const a = map.get(section.startStationId);
      if (a) a.push(section);
      else map.set(section.startStationId, [section]);
      if (section.endStationId !== section.startStationId) {
        const b = map.get(section.endStationId);
        if (b) b.push(section);
        else map.set(section.endStationId, [section]);
      }
    });
    return map;
  }, [sections]);

  const lineTopologyById = useMemo(() => {
    const stationSet = new Set(stations.map((s) => s.id));
    const secsByLine = new Map<string, Section[]>();
    sections.forEach((sec) => {
      const arr = secsByLine.get(sec.lineId);
      if (arr) arr.push(sec);
      else secsByLine.set(sec.lineId, [sec]);
    });
    const map = new Map<string, ReturnType<typeof deriveLineTopology>>();
    lines.forEach((line) => {
      map.set(line.id, deriveLineTopology(line, secsByLine.get(line.id) || [], stationSet));
    });
    return map;
  }, [lines, sections, stations]);

  // 拖拽草稿 refs（全程 60fps 零 React 重渲）
  const dragStationDraftRef = useRef<{
    primaryId: string;
    dx: number;
    dy: number;
    stations: Array<{ id: string; x: number; y: number; lng?: number; lat?: number }>;
    sections: Array<{ sectionId: string; waypoints: Waypoint[] }>;
    mergeTargetId: string | null;
  } | null>(null);
  const groupDragBaseRef = useRef<{
    primaryStart: { x: number; y: number };
    selectedIds: Set<string>;
    stationOrigins: Map<string, { x: number; y: number }>;
    internalSectionOrigins: Map<string, Waypoint[]>;
    affectedSections: Section[];
  } | null>(null);
  const dragWaypointDraftRef = useRef<{ sectionId: string; waypoints: Waypoint[] } | null>(null);
  const pendingSectionDragRef = useRef<{
    sectionId: string;
    lineId: string;
    downPointer: { x: number; y: number };
    downWorld: { x: number; y: number };
    insertedWaypointIndex: number | null;
    baseWaypoints: Waypoint[];
  } | null>(null);
  const sectionParallelOffsetRef = useRef<Map<string, number>>(new Map());

  const hideTouchAim = useCallback(() => {
    touchAimStateRef.current = null;
    if (touchAimDomRef.current) {
      touchAimDomRef.current.style.opacity = '0';
    }
    if (touchAimStemDomRef.current) {
      touchAimStemDomRef.current.style.opacity = '0';
    }
  }, []);

  useEffect(() => {
    setMobileLabelPosOpen(false);
  }, [selectedStationIds]);

  const hideCursorDot = useCallback(() => {
    if (cursorDotDomRef.current) {
      cursorDotDomRef.current.style.opacity = '0';
    }
    if (alignBadgeDomRef.current) {
      alignBadgeDomRef.current.style.opacity = '0';
    }
    hideTouchAim();
    if (drawSnapStationIdRef.current !== null) {
      drawSnapStationIdRef.current = null;
      setDrawSnapStationId(null);
    }
  }, [hideTouchAim]);

  const clearImperativeGuides = useCallback(() => {
    for (let i = 0; i < 4; i += 1) {
      const g = guideLineRefs.current[i];
      if (g) {
        g.points([]);
        g.visible(false);
      }
    }
    for (let i = 0; i < 2; i += 1) {
      const ring = alignTargetRingRefs.current[i];
      if (ring) ring.visible(false);
      const sp = alignSpacingRefs.current[i];
      if (sp) {
        sp.points([]);
        sp.visible(false);
      }
    }
    if (alignIntersectRef.current) {
      alignIntersectRef.current.visible(false);
    }
    if (alignBadgeDomRef.current) {
      alignBadgeDomRef.current.style.opacity = '0';
    }
    overlayLayerRef.current?.batchDraw?.();
  }, []);

  const liftDrawingPen = useCallback(() => {
    const hadPoints = drawingPointsRef.current.length > 0;
    drawingPointsRef.current = [];
    if (drawingPreviewLineRef.current && (hadPoints || drawingPreviewLineRef.current.visible?.())) {
      drawingPreviewLineRef.current.points([]);
      drawingPreviewLineRef.current.visible(false);
    }
    if (hadPoints) {
      clearImperativeGuides();
    }
    setDrawAnchorStationId((prev) => (prev === null ? prev : null));
    setDrawPendingWaypoints((prev) => (prev.length === 0 ? prev : []));
    setDrawWaypointSubmode((prev) => (prev ? false : prev));
  }, [clearImperativeGuides]);

  useEffect(() => {
    if (drawAnchorStationId && !stationById.has(drawAnchorStationId)) {
      liftDrawingPen();
    }
  }, [drawAnchorStationId, stationById, liftDrawingPen]);

  useEffect(() => {
    liftDrawingPen();
    hideCursorDot();
    setSelectedStationIds((prev) => (prev.size === 0 ? prev : new Set()));
    setSelectedSectionId(null);
    setSelectedWaypoint(null);
    setArcEditorWaypoint(null);
    setInlineRename(null);
  }, [documentKey, hideCursorDot, liftDrawingPen]);

  const commitInlineRenameIfNeeded = useCallback(() => {
    setInlineRename((current) => {
      if (!current) return null;
      const trimmed = current.value.trim();
      if (trimmed && trimmed !== current.originalName) {
        onRenameStation(current.stationId, trimmed);
      }
      return null;
    });
  }, [onRenameStation]);

  const setCanvasTool = useCallback(
    (tool: CanvasTool) => {
      commitInlineRenameIfNeeded();
      if (tool !== 'pan') {
        setTerrainEditMode((prev) => (prev ? false : prev));
        setTerrainDraftPoints((prev) => (prev.length === 0 ? prev : []));
        setTerrainSnap((prev) => (prev === null ? prev : null));
        setTerrainLabelDraft((prev) => (prev === null ? prev : null));
      }
      setActiveTool(tool);
      if (tool !== 'draw') {
        liftDrawingPen();
        hideCursorDot();
      } else {
        setSelectedWaypoint((prev) => (prev === null ? prev : null));
        setArcEditorWaypoint((prev) => (prev === null ? prev : null));
        setSelectedStationIds((prev) => (prev.size === 0 ? prev : new Set()));
      }
    },
    [commitInlineRenameIfNeeded, hideCursorDot, liftDrawingPen]
  );

  const toolGroupRef = useElasticToolbar(
    terrainEditMode && activeTool !== 'pan' ? -1 : CANVAS_TOOL_ORDER.indexOf(activeTool),
    CANVAS_TOOL_ORDER.length,
    !readOnly,
    (index) => setCanvasTool(CANVAS_TOOL_ORDER[index])
  );

  const [scale, setScale] = useState(initialViewport?.scale || 1);
  const [position, setPosition] = useState({ x: initialViewport?.x || 0, y: initialViewport?.y || 0 });
  const preAmapViewportRef = useRef({ scale: initialViewport?.scale || 1, x: initialViewport?.x || 0, y: initialViewport?.y || 0 });
  useEffect(() => {
    if (!isAmapMode) {
      preAmapViewportRef.current = { scale, x: position.x, y: position.y };
    }
    onViewportChange?.({ scale, ...position });
  }, [scale, position, isAmapMode, onViewportChange]);

  useLayoutEffect(() => {
    latestMapSettingsRef.current = mapSettings;
  }, [mapSettings]);

  const { mapRef: amapRef, ready: amapReady, error: amapError, renderTick: mapRenderTick } = useAmapViewport({
    enabled: isAmapMode,
    containerRef: amapContainerRef,
    documentKey,
    documentLoading: isDocumentLoading,
    viewport: mapSettings.baseMap.amap || DEFAULT_AMAP_SETTINGS,
    width: stageSize.width,
    height: stageSize.height,
    onInteractionChange: setIsMapInteracting,
    onViewportChange: (center, zoom) => {
      const latest = latestMapSettingsRef.current;
      onMapSettingsChange?.({
        ...latest,
        baseMap: {
          mode: 'amap',
          amap: { ...(latest.baseMap.amap || DEFAULT_AMAP_SETTINGS), center, zoom }
        }
      });
    }
  });
  const canvasSceneReady = !isDocumentLoading && (!isAmapMode || amapReady);

  useEffect(() => {
    if (readOnly || !canvasSceneReady || hasSeenCanvasOnboarding()) return;
    const showingStartCard =
      lines.length === 0 &&
      stations.length === 0 &&
      sections.length === 0 &&
      !isAmapMode &&
      !canvasBackgroundImage &&
      Boolean(onCreateLine);
    if (showingStartCard) return;
    const timer = window.setTimeout(() => {
      if (!hasSeenCanvasOnboarding()) {
        setOnboardingState({ open: true, view: 'tour' });
      }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [
    readOnly,
    canvasSceneReady,
    lines.length,
    stations.length,
    sections.length,
    isAmapMode,
    canvasBackgroundImage,
    onCreateLine
  ]);

  useEffect(() => {
    if (onStageReady && stageRef.current) {
      onStageReady(stageRef.current);
    }
  }, [onStageReady]);

  useEffect(() => {
    if (!inlineRename) return;
    if (isCompact && !isAmapMode) {
      const st = stationById.get(inlineRename.stationId);
      const stage = stageRef.current;
      if (st && stage && stageSize.width > 0 && stageSize.height > 0) {
        const curScale = stage.scaleX() || scale;
        const nextPos = {
          x: stageSize.width / 2 - st.x * curScale,
          y: Math.max(96, stageSize.height * 0.3) - st.y * curScale
        };
        stage.position(nextPos);
        stage.batchDraw();
        setPosition(nextPos);
      }
    }
    const raf = window.requestAnimationFrame(() => {
      inlineRenameInputRef.current?.focus();
      inlineRenameInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [inlineRename?.stationId]);

  useEffect(() => {
    if (!searchOpen) return;
    const raf = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [searchOpen]);

  const closeAllFloatingMenus = useCallback(() => {
    setStationContextMenu({ visible: false, x: 0, y: 0, station: null });
    setSectionContextMenu((prev) => ({ ...prev, visible: false, waypointOnly: false }));
    setCanvasContextMenu((prev) => ({ ...prev, visible: false }));
    setEditingTransferLink(null);
  }, []);

  const handleUpdateLegend = useCallback(
    (patch: Partial<MapLegendSettings>, recordHistory = true) => {
      if (readOnly || !onMapSettingsChange) return;
      if (recordHistory) onBeginInteraction?.();
      const current = resolveEffectiveLegendSettings(mapSettings.legend);
      const nextLegend: MapLegendSettings = { ...current, ...patch };
      onMapSettingsChange(
        normalizeMapSettings({
          ...mapSettings,
          legend: nextLegend
        })
      );
    },
    [readOnly, onMapSettingsChange, onBeginInteraction, mapSettings]
  );

  const handleToggleLegend = useCallback(() => {
    const current = resolveEffectiveLegendSettings(mapSettings.legend);
    handleUpdateLegend({ visible: !current.visible }, true);
  }, [mapSettings.legend, handleUpdateLegend]);

  const handleDeleteTransferLink = useCallback(
    (linkId: string) => {
      if (readOnly || !onMapSettingsChange) return;
      const existing = mapSettings.transferLinks || [];
      const nextLinks = existing.filter((l) => l.id !== linkId);
      if (nextLinks.length === existing.length) return;
      onBeginInteraction?.();
      onMapSettingsChange(
        normalizeMapSettings({
          ...mapSettings,
          transferLinks: nextLinks
        })
      );
      setEditingTransferLink((prev) => (prev?.linkId === linkId ? null : prev));
      message.success?.(isEn ? 'Out-of-station transfer link removed' : '已删除站外换乘虚线');
    },
    [readOnly, onMapSettingsChange, onBeginInteraction, mapSettings, isEn]
  );

  const handleUpdateTransferLinkLabel = useCallback(
    (linkId: string, rawLabel: string) => {
      if (readOnly || !onMapSettingsChange) return;
      const trimmed = rawLabel.trim().slice(0, 24);
      const existing = mapSettings.transferLinks || [];
      let changed = false;
      const nextLinks = existing.map((l) => {
        if (l.id !== linkId) return l;
        if ((l.label || '') === trimmed) return l;
        changed = true;
        const copy: TransferLink = { id: l.id, fromStationId: l.fromStationId, toStationId: l.toStationId };
        if (trimmed) copy.label = trimmed;
        return copy;
      });
      if (!changed) {
        setEditingTransferLink(null);
        return;
      }
      onBeginInteraction?.();
      onMapSettingsChange(
        normalizeMapSettings({
          ...mapSettings,
          transferLinks: nextLinks
        })
      );
      setEditingTransferLink(null);
      message.success?.(isEn ? 'Transfer note saved' : '站外换乘备注已保存');
    },
    [readOnly, onMapSettingsChange, onBeginInteraction, mapSettings, isEn]
  );

  const handleCreateTransferLink = useCallback(
    (fromStationId: string, toStationId: string) => {
      if (readOnly || !onMapSettingsChange || fromStationId === toStationId) return;
      const stA = stationById.get(fromStationId);
      const stB = stationById.get(toStationId);
      if (!stA || !stB || isJunctionStation(stA) || isJunctionStation(stB)) return;
      const existing = mapSettings.transferLinks || [];
      const dup = existing.find(
        (l) =>
          (l.fromStationId === fromStationId && l.toStationId === toStationId) ||
          (l.fromStationId === toStationId && l.toStationId === fromStationId)
      );
      if (dup) {
        message.info?.(
          isEn
            ? `Transfer link between ${stA.name} and ${stB.name} already exists`
            : `「${stA.name}」与「${stB.name}」之间已有站外换乘虚线`
        );
        return;
      }
      onBeginInteraction?.();
      const nextLink: TransferLink = {
        id: `tl_${createId()}`,
        fromStationId,
        toStationId
      };
      onMapSettingsChange(
        normalizeMapSettings({
          ...mapSettings,
          transferLinks: [...existing, nextLink]
        })
      );
      message.success?.(
        isEn
          ? `Linked out-of-station transfer: ${stA.name} ⇄ ${stB.name}`
          : `已建立「${stA.name} ⇄ ${stB.name}」站外换乘虚线（点击虚线可添加备注）`
      );
    },
    [readOnly, onMapSettingsChange, onBeginInteraction, mapSettings, stationById, isEn]
  );

  const getSectionWaypoints = useCallback(
    (sectionId: string): Waypoint[] => sectionById.get(sectionId)?.waypoints || [],
    [sectionById]
  );

  const writeSectionWaypoints = useCallback(
    (sectionId: string, nextWaypoints: Waypoint[]) => {
      if (!onUpdateSection) return;
      onUpdateSection(sectionId, { waypoints: nextWaypoints.length ? nextWaypoints : undefined });
    },
    [onUpdateSection]
  );

  const deleteWaypoint = useCallback(
    (sectionId: string, waypointIndex: number) => {
      onBeginInteraction?.();
      const current = getSectionWaypoints(sectionId);
      writeSectionWaypoints(
        sectionId,
        current.filter((_, index) => index !== waypointIndex)
      );
      setSelectedWaypoint((prev) =>
        prev && prev.sectionId === sectionId && prev.waypointIndex === waypointIndex ? null : prev
      );
      setArcEditorWaypoint((prev) =>
        prev && prev.sectionId === sectionId && prev.waypointIndex === waypointIndex ? null : prev
      );
    },
    [getSectionWaypoints, onBeginInteraction, writeSectionWaypoints]
  );

  const deleteSelectedItems = useCallback(() => {
    if (arcEditorWaypoint) {
      deleteWaypoint(arcEditorWaypoint.sectionId, arcEditorWaypoint.waypointIndex);
      return;
    }
    if (selectedWaypoint) {
      deleteWaypoint(selectedWaypoint.sectionId, selectedWaypoint.waypointIndex);
      return;
    }
    if (selectedStationIds.size === 0) return;
    const ids = Array.from(selectedStationIds);
    if (onApplyGraphTransaction) {
      onApplyGraphTransaction((graph) => deleteStationsFromGraph(ids, graph));
    } else {
      ids.forEach((id) => onDeleteStation(id));
    }
    setSelectedStationIds(new Set());
    message.success?.(ids.length > 1 ? `已删除 ${ids.length} 个站点` : '站点已删除');
  }, [
    arcEditorWaypoint,
    deleteWaypoint,
    onApplyGraphTransaction,
    onDeleteStation,
    selectedStationIds,
    selectedWaypoint
  ]);

  useEffect(() => {
    const isInputTarget = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        if (!document.querySelector('.ant-modal-wrap:not([style*="display: none"])')) {
          e.preventDefault();
          setSearchOpen((prev) => !prev);
          return;
        }
      }

      if (e.code === 'Space' && !isInputTarget(e.target)) {
        if (!isSpaceHeldRef.current) {
          isSpaceHeldRef.current = true;
          setIsSpaceHeld(true);
          hideCursorDot();
        }
        e.preventDefault();
        return;
      }

      if (e.key === 'Escape') {
        if (referenceBgCalibrating) {
          setReferenceBgCalibrating(false);
          return;
        }
        if (pendingTransferFromId) {
          setPendingTransferFromId(null);
          setTransferHoverWorld(null);
          return;
        }
        if (editingTransferLink) {
          setEditingTransferLink(null);
          return;
        }
        if (routePickTarget) {
          setRoutePickTarget(null);
          return;
        }
        if (routePlannerOpen) {
          setRoutePlannerOpen(false);
          return;
        }
      }

      if (readOnly) return;

      if (e.key === 'Escape') {
        if (searchOpen) {
          setSearchOpen(false);
          return;
        }
        if (terrainLabelDraft) {
          setTerrainLabelDraft(null);
          return;
        }
        if (terrainEditMode) {
          if (terrainDraftPoints.length > 0) {
            setTerrainDraftPoints([]);
          } else if (selectedTerrainFeatureId) {
            setSelectedTerrainFeatureId(null);
          } else {
            setTerrainEditMode(false);
          }
          return;
        }
        if (inlineRename) {
          setInlineRename(null);
          return;
        }
        if (arcEditorWaypoint) {
          setArcEditorWaypoint(null);
          return;
        }
        if (selectedWaypoint) {
          setSelectedWaypoint(null);
          return;
        }
        if (activeTool === 'draw') {
          if (drawAnchorStationId || drawPendingWaypoints.length > 0) {
            liftDrawingPen();
          } else {
            setCanvasTool('select');
          }
        } else {
          setSelectedStationIds(new Set());
          setSelectedSectionId(null);
        }
        closeAllFloatingMenus();
        return;
      }

      if (isInputTarget(e.target)) return;
      if (document.querySelector('.ant-modal-wrap:not([style*="display: none"])')) return;

      if (terrainEditMode) {
        if (e.key === 'Enter' && terrainDraftPoints.length > 0) {
          e.preventDefault();
          finishTerrainDraft(false);
          return;
        }
        if (e.key === 'Backspace' && terrainDraftPoints.length > 0) {
          e.preventDefault();
          setTerrainDraftPoints((prev) => prev.slice(0, -1));
          return;
        }
        if ((e.key === 'Delete' || e.key === 'Backspace') && selectedTerrainFeatureId) {
          e.preventDefault();
          deleteSelectedTerrainFeature();
          return;
        }
        const tKey = e.key.toLowerCase();
        if (tKey === 'v') {
          setCanvasTool('select');
          return;
        }
        if (tKey === 'd' || tKey === 'l' || tKey === 's') {
          setCanvasTool('draw');
          return;
        }
        if (tKey === 'h') {
          setCanvasTool('pan');
          return;
        }
        return;
      }

      if (e.key === 'Backspace' && activeTool === 'draw' && drawPendingWaypoints.length > 0) {
        e.preventDefault();
        setDrawPendingWaypoints((prev) => prev.slice(0, -1));
        return;
      }

      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        (selectedStationIds.size > 0 || selectedWaypoint || arcEditorWaypoint)
      ) {
        e.preventDefault();
        deleteSelectedItems();
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        setOnboardingState({ open: true, view: 'cheatsheet' });
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'v') setCanvasTool('select');
      else if (key === 'd' || key === 'l' || key === 's') setCanvasTool('draw');
      else if (key === 'h') setCanvasTool('pan');
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        isSpaceHeldRef.current = false;
        setIsSpaceHeld(false);
      }
    };

    const handleWindowBlur = () => {
      isSpaceHeldRef.current = false;
      setIsSpaceHeld(false);
      hideCursorDot();
    };

    const handleGlobalPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (!target.closest('.station-context-menu')) {
        setStationContextMenu({ visible: false, x: 0, y: 0, station: null });
      }
      if (!target.closest('.section-context-menu')) {
        setSectionContextMenu((prev) => ({ ...prev, visible: false }));
      }
      if (!target.closest('.canvas-context-menu')) {
        setCanvasContextMenu((prev) => ({ ...prev, visible: false }));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);
    document.addEventListener('pointerdown', handleGlobalPointerDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
      document.removeEventListener('pointerdown', handleGlobalPointerDown);
    };
  }, [
    activeTool,
    arcEditorWaypoint,
    closeAllFloatingMenus,
    deleteSelectedItems,
    drawAnchorStationId,
    drawPendingWaypoints.length,
    hideCursorDot,
    inlineRename,
    liftDrawingPen,
    readOnly,
    routePickTarget,
    routePlannerOpen,
    pendingTransferFromId,
    referenceBgCalibrating,
    editingTransferLink,
    searchOpen,
    selectedStationIds.size,
    selectedTerrainFeatureId,
    selectedWaypoint,
    setCanvasTool,
    terrainDraftPoints.length,
    terrainEditMode,
    terrainLabelDraft,
    deleteSelectedTerrainFeature,
    finishTerrainDraft
  ]);

  useEffect(() => {
    return () => {
      if (canvasInteractionEndTimerRef.current !== null) {
        window.clearTimeout(canvasInteractionEndTimerRef.current);
      }
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    if (isAmapMode) {
      stage.scale({ x: 1, y: 1 });
      stage.position({ x: 0, y: 0 });
      stage.batchDraw();
      return;
    }
    if (isMapInteracting) return;
    stage.scale({ x: scale, y: scale });
    stage.position(position);
    stage.batchDraw();
  }, [scale, position, isAmapMode, isMapInteracting]);

  useEffect(() => {
    const prevUrl = referenceBgUrlRef.current;
    const nextUrl = canvasBackgroundImage?.url || null;
    if (prevUrl && prevUrl !== nextUrl) {
      URL.revokeObjectURL(prevUrl);
    }
    referenceBgUrlRef.current = nextUrl;
  }, [canvasBackgroundImage?.url]);

  useEffect(() => {
    if (!canvasBackgroundImage || isAmapMode || readOnly || terrainEditMode) {
      setReferenceBgCalibrating(false);
    }
  }, [canvasBackgroundImage, isAmapMode, readOnly, terrainEditMode]);

  useEffect(() => {
    return () => {
      if (referenceBgUrlRef.current) {
        URL.revokeObjectURL(referenceBgUrlRef.current);
        referenceBgUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setCanvasBackgroundColor(getDefaultCanvasBackground(mapSettings.canvasTheme));
  }, [mapSettings.canvasTheme]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const syncStageSize = () => {
      const nextWidth = Math.max(320, Math.floor(element.clientWidth));
      const nextHeight = Math.max(320, Math.floor(element.clientHeight));
      setStageSize((prev) =>
        prev.width === nextWidth && prev.height === nextHeight ? prev : { width: nextWidth, height: nextHeight }
      );
    };
    syncStageSize();
    const observer = new ResizeObserver(syncStageSize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const stationDisplayPoints = useMemo(() => {
    if (!canvasSceneReady) return {} as Record<string, { x: number; y: number }>;
    const map = amapRef.current;
    return stations.reduce<Record<string, { x: number; y: number }>>((result, station) => {
      if (isAmapMode && amapReady && map && typeof station.lng === 'number' && typeof station.lat === 'number') {
        const pixel = map.lngLatToContainer?.([station.lng, station.lat]);
        if (pixel && Number.isFinite(pixel.x) && Number.isFinite(pixel.y)) {
          result[station.id] = { x: pixel.x, y: pixel.y };
          return result;
        }
      }
      result[station.id] = { x: station.x, y: station.y };
      return result;
    }, {});
  }, [stations, isAmapMode, amapReady, mapRenderTick, canvasSceneReady, stageSize.width, stageSize.height, amapRef]);

  const getDisplayPoint = (station: Station) => stationDisplayPoints[station.id] || { x: station.x, y: station.y };

  const getWaypointDisplayPoint = (point: Waypoint) => {
    void mapRenderTick;
    const map = amapRef.current;
    if (isAmapMode && amapReady && map && typeof point.lng === 'number' && typeof point.lat === 'number') {
      const pixel = map.lngLatToContainer?.([point.lng, point.lat]);
      if (pixel) return { x: pixel.x, y: pixel.y };
    }
    return { x: point.x, y: point.y };
  };

  const getPointerWorldPosition = (stage: any, pointer: { x: number; y: number }) => {
    if (isAmapMode) return { x: pointer.x, y: pointer.y };
    return {
      x: (pointer.x - stage.x()) / stage.scaleX(),
      y: (pointer.y - stage.y()) / stage.scaleY()
    };
  };

  const worldToScreenPoint = (world: { x: number; y: number }) => {
    if (isAmapMode) return { x: world.x, y: world.y };
    const stage = stageRef.current;
    const sx = stage?.scaleX?.() || scale;
    const ox = stage?.x?.() ?? position.x;
    const oy = stage?.y?.() ?? position.y;
    return { x: world.x * sx + ox, y: world.y * sx + oy };
  };

  const getLngLatFromContainerPoint = (point: { x: number; y: number }) => {
    const map = amapRef.current;
    if (!isAmapMode || !amapReady || !map) return null;
    const lngLat = map.containerToLngLat?.({ x: point.x, y: point.y });
    if (!lngLat) return null;
    return { lng: lngLat.lng, lat: lngLat.lat };
  };

  const projectLngLatToContainerPoint = (lng?: number, lat?: number) => {
    const map = amapRef.current;
    if (!map || typeof lng !== 'number' || typeof lat !== 'number') return null;
    const pixel = map.lngLatToContainer?.([lng, lat]);
    return pixel ? { x: pixel.x, y: pixel.y } : null;
  };

  useLayoutEffect(() => {
    const previousMode = previousBaseMapModeRef.current;
    const previousDocKey = previousDocumentKeyRef.current;
    const isSameDocument = previousDocKey === documentKey;
    previousBaseMapModeRef.current = mapSettings.baseMap.mode;
    previousDocumentKeyRef.current = documentKey;

    // 切换不同存档/工程（例如从地理底图存档打开轻城市或纯画布存档）绝不能触发底图模式转换拉伸！
    // 轻城市与纯画布共享 100% 纯世界像素坐标，切换存档时直接重置或沿用目标存档视口即可。
    if (!isSameDocument || isDocumentLoading) {
      if (!isSameDocument && !isAmapMode) {
        const nextScale = initialViewport?.scale || 1;
        const nextPos = { x: initialViewport?.x || 0, y: initialViewport?.y || 0 };
        setScale(nextScale);
        setPosition(nextPos);
        preAmapViewportRef.current = { scale: nextScale, ...nextPos };
      }
      return;
    }

    const hasGeoStations = stations.some(
      (st) =>
        typeof st.lng === 'number' &&
        Number.isFinite(st.lng) &&
        typeof st.lat === 'number' &&
        Number.isFinite(st.lat)
    );

    if (previousMode === 'amap' && !isAmapMode && hasGeoStations) {
      // 同一份方案内手动从地理底图切换至纯画布/轻城市（含未配置 Key 时点击「转为纯画布继续」）：
      // 1) 将经纬度投影至屏幕像素后，围绕线网质心按标准参考缩放级（AMAP_REFERENCE_ZOOM = 11.8）与最小站间距（>= 78px）径向舒展世界坐标；
      // 2) 站点与途经点统一按同一质心与同一倍率同步变换（即使个别途经点缺失 lng/lat 也同步回退变换，杜绝站点与途经点比例撕裂）；
      // 3) 同步将初始画布视口设为 1 / stretch 并锚定质心，使切换瞬间屏幕视觉零跳变。
      const currentZoom =
        amapRef.current?.getZoom?.() || mapSettings.baseMap.amap?.zoom || AMAP_REFERENCE_ZOOM;
      const fallbackWorldAnchor = (() => {
        if (amapRef.current) return null;
        const geoPts = stations
          .filter((st) => typeof st.lng === 'number' && Number.isFinite(st.lng) && typeof st.lat === 'number' && Number.isFinite(st.lat))
          .map((st) => lngLatToWorldPx(st.lng!, st.lat!, currentZoom));
        if (!geoPts.length) return null;
        const sumWx = geoPts.reduce((acc, p) => acc + p.x, 0);
        const sumWy = geoPts.reduce((acc, p) => acc + p.y, 0);
        return { x: sumWx / geoPts.length, y: sumWy / geoPts.length };
      })();
      const projectGeoToScreen = (lng?: number, lat?: number) => {
        const direct = projectLngLatToContainerPoint(lng, lat);
        if (direct) return direct;
        if (fallbackWorldAnchor && typeof lng === 'number' && Number.isFinite(lng) && typeof lat === 'number' && Number.isFinite(lat)) {
          const wp = lngLatToWorldPx(lng, lat, currentZoom);
          return {
            x: wp.x - fallbackWorldAnchor.x + stageSize.width / 2,
            y: wp.y - fallbackWorldAnchor.y + stageSize.height / 2
          };
        }
        return null;
      };
      const projectedByStationId = new Map<string, { x: number; y: number }>();
      let sumX = 0;
      let sumY = 0;
      let count = 0;
      stations.forEach((st) => {
        const pt = projectGeoToScreen(st.lng, st.lat) || { x: st.x, y: st.y };
        projectedByStationId.set(st.id, pt);
        sumX += pt.x;
        sumY += pt.y;
        count += 1;
      });
      const cx = count > 0 ? sumX / count : stageSize.width / 2;
      const cy = count > 0 ? sumY / count : stageSize.height / 2;

      const zoomStretch = Math.max(1, Math.min(6, Math.pow(2, AMAP_REFERENCE_ZOOM - currentZoom)));
      const sectionScreenLengths: number[] = [];
      sections.forEach((sec) => {
        const pA = projectedByStationId.get(sec.startStationId);
        const pB = projectedByStationId.get(sec.endStationId);
        if (!pA || !pB) return;
        const d = Math.hypot(pB.x - pA.x, pB.y - pA.y);
        if (d > 1) sectionScreenLengths.push(d);
      });
      let spacingStretch = 1;
      if (sectionScreenLengths.length > 0) {
        sectionScreenLengths.sort((a, b) => a - b);
        const medianLen = sectionScreenLengths[Math.floor(sectionScreenLengths.length / 2)];
        spacingStretch = 78 / Math.max(14, medianLen);
      }
      const stretch =
        stations.length >= 2
          ? Math.min(8, Math.max(1, zoomStretch, spacingStretch))
          : Math.min(6, Math.max(1, zoomStretch));

      const stretchCoord = (pt: { x: number; y: number }) => ({
        x: Math.round((cx + (pt.x - cx) * stretch) * 10) / 10,
        y: Math.round((cy + (pt.y - cy) * stretch) * 10) / 10
      });

      const stripAndProjectStation = (station: Station): Station => {
        const point =
          projectedByStationId.get(station.id) ||
          projectGeoToScreen(station.lng, station.lat) || { x: station.x, y: station.y };
        const { lng: _lng, lat: _lat, ...rest } = station;
        const stretched = stretchCoord(point);
        return { ...rest, x: stretched.x, y: stretched.y };
      };
      const stripAndProjectSection = (section: Section): Section => {
        if (!section.waypoints?.length) return section;
        const nextWaypoints = section.waypoints.map((point) => {
          const projected = projectGeoToScreen(point.lng, point.lat) || {
            x: point.x,
            y: point.y
          };
          const { lng: _lng, lat: _lat, ...rest } = point;
          const stretched = stretchCoord(projected);
          return {
            ...rest,
            x: stretched.x,
            y: stretched.y,
            ...(typeof rest.radius === 'number' && stretch > 1.01
              ? { radius: Math.round(rest.radius * stretch * 10) / 10 }
              : {})
          };
        });
        return { ...section, waypoints: nextWaypoints };
      };

      const nextStationsPreview = stations.map(stripAndProjectStation);

      if (onApplyGraphTransaction) {
        onApplyGraphTransaction(
          (graph) => ({
            ...graph,
            stations: graph.stations.map(stripAndProjectStation),
            sections: graph.sections.map(stripAndProjectSection)
          }),
          { recordHistory: false }
        );
      } else {
        onUpdateStations?.(nextStationsPreview);
        if (onUpdateSection) {
          sections.forEach((sec) => {
            if (!sec.waypoints?.length) return;
            onUpdateSection(sec.id, { waypoints: stripAndProjectSection(sec).waypoints });
          });
        }
      }

      // 若是直接从地理底图一键切入预设轻城市模板，同步用舒展后的真实画布坐标对齐轻城市地貌包围盒
      if (
        mapSettings.baseMap.mode === 'light-city' &&
        mapSettings.baseMap.lightCity &&
        mapSettings.baseMap.lightCity.archetype !== 'custom' &&
        onMapSettingsChange
      ) {
        const curLc = mapSettings.baseMap.lightCity;
        void import('../lib/lightCityGenerator').then(({ generateLightCity }) => {
          const alignedLc = generateLightCity({
            archetype: curLc.archetype,
            seed: curLc.seed,
            stations: nextStationsPreview,
            language
          });
          onMapSettingsChange(
            normalizeMapSettings({
              ...latestMapSettingsRef.current,
              baseMap: {
                ...latestMapSettingsRef.current.baseMap,
                mode: 'light-city',
                lightCity: {
                  ...alignedLc,
                  opacity: curLc.opacity,
                  layerVisibility: curLc.layerVisibility
                }
              }
            })
          );
        });
      }

      const nextScale =
        stretch > 1.02 ? Math.max(0.18, Math.min(1, Number((1 / stretch).toFixed(3)))) : 1;
      const nextPos =
        stretch > 1.02
          ? {
              x: Math.round(cx - cx * nextScale),
              y: Math.round(cy - cy * nextScale)
            }
          : { x: 0, y: 0 };

      setScale(nextScale);
      setPosition(nextPos);
      preAmapViewportRef.current = { scale: nextScale, ...nextPos };
      setIsMapInteracting(false);
      clearImperativeGuides();
      closeAllFloatingMenus();
    }
  }, [documentKey, isDocumentLoading, isAmapMode, mapSettings.baseMap.mode]);

  // 从纯画布 / 轻城市切入地理底图（或地理底图下存在尚未绑定经纬度的站点/拐点）时：
  // 自动将画布点位映射为当前真实地图视野内的 WGS-84 经纬度，保证线网立即跟随地图平移与缩放！
  useLayoutEffect(() => {
    if (readOnly || !isAmapMode || !amapReady || !amapRef.current || isDocumentLoading) return;
    const map = amapRef.current;
    if (typeof map.containerToLngLat !== 'function') return;

    const missingStation = stations.some(
      (s) => typeof s.lng !== 'number' || !Number.isFinite(s.lng) || typeof s.lat !== 'number' || !Number.isFinite(s.lat)
    );
    const missingWaypoint = sections.some((sec) =>
      (sec.waypoints || []).some(
        (wp) =>
          typeof wp.lng !== 'number' || !Number.isFinite(wp.lng) || typeof wp.lat !== 'number' || !Number.isFinite(wp.lat)
      )
    );
    if (!missingStation && !missingWaypoint) return;

    const hasAnyGeoStation = stations.some(
      (s) => typeof s.lng === 'number' && Number.isFinite(s.lng) && typeof s.lat === 'number' && Number.isFinite(s.lat)
    );

    const viewW = Math.max(320, stageSize.width);
    const viewH = Math.max(320, stageSize.height);
    let toContainerPoint = (pt: { x: number; y: number }) => ({ x: pt.x, y: pt.y });

    if (!hasAnyGeoStation) {
      const vp = preAmapViewportRef.current;
      const allRawPts: Array<{ x: number; y: number }> = [
        ...stations.map((s) => ({ x: s.x, y: s.y })),
        ...sections.flatMap((sec) => (sec.waypoints || []).map((wp) => ({ x: wp.x, y: wp.y })))
      ];
      if (allRawPts.length > 0) {
        let minSx = Infinity;
        let minSy = Infinity;
        let maxSx = -Infinity;
        let maxSy = -Infinity;
        let minRx = Infinity;
        let minRy = Infinity;
        let maxRx = -Infinity;
        let maxRy = -Infinity;
        allRawPts.forEach((p) => {
          const sx = p.x * vp.scale + vp.x;
          const sy = p.y * vp.scale + vp.y;
          minSx = Math.min(minSx, sx);
          minSy = Math.min(minSy, sy);
          maxSx = Math.max(maxSx, sx);
          maxSy = Math.max(maxSy, sy);
          minRx = Math.min(minRx, p.x);
          minRy = Math.min(minRy, p.y);
          maxRx = Math.max(maxRx, p.x);
          maxRy = Math.max(maxRy, p.y);
        });
        const cx = (minSx + maxSx) / 2;
        const cy = (minSy + maxSy) / 2;
        const spanS = Math.max(maxSx - minSx, maxSy - minSy);
        const fitsCurrentScreen =
          cx >= viewW * 0.12 &&
          cx <= viewW * 0.88 &&
          cy >= viewH * 0.12 &&
          cy <= viewH * 0.88 &&
          spanS <= Math.max(viewW, viewH) * 1.35 &&
          (allRawPts.length <= 1 || spanS >= 60);

        if (fitsCurrentScreen) {
          toContainerPoint = (p) => ({ x: p.x * vp.scale + vp.x, y: p.y * vp.scale + vp.y });
        } else {
          const rawW = Math.max(1, maxRx - minRx);
          const rawH = Math.max(1, maxRy - minRy);
          const fitScale =
            allRawPts.length <= 1
              ? 1
              : Math.min((viewW * 0.66) / rawW, (viewH * 0.66) / rawH, 2.5);
          const rcx = (minRx + maxRx) / 2;
          const rcy = (minRy + maxRy) / 2;
          toContainerPoint = (p) => ({
            x: (p.x - rcx) * fitScale + viewW / 2,
            y: (p.y - rcy) * fitScale + viewH / 2
          });
        }
      }
    }

    const bindPointToGeo = <T extends { x: number; y: number; lng?: number; lat?: number }>(pt: T): T => {
      if (typeof pt.lng === 'number' && Number.isFinite(pt.lng) && typeof pt.lat === 'number' && Number.isFinite(pt.lat)) {
        return pt;
      }
      const cPt = toContainerPoint(pt);
      const ll = map.containerToLngLat({ x: cPt.x, y: cPt.y });
      if (!ll || !Number.isFinite(ll.lng) || !Number.isFinite(ll.lat)) return pt;
      return {
        ...pt,
        x: Math.round(cPt.x * 10) / 10,
        y: Math.round(cPt.y * 10) / 10,
        lng: ll.lng,
        lat: ll.lat
      };
    };

    if (onApplyGraphTransaction) {
      onApplyGraphTransaction(
        (graph) => ({
          ...graph,
          stations: graph.stations.map(bindPointToGeo),
          sections: graph.sections.map((sec) =>
            sec.waypoints?.length
              ? { ...sec, waypoints: sec.waypoints.map(bindPointToGeo) }
              : sec
          )
        }),
        { recordHistory: false }
      );
    } else {
      if (missingStation) {
        onUpdateStations?.(stations.map(bindPointToGeo));
      }
      if (missingWaypoint && onUpdateSection) {
        sections.forEach((sec) => {
          if (!sec.waypoints?.length) return;
          onUpdateSection(sec.id, { waypoints: sec.waypoints.map(bindPointToGeo) });
        });
      }
    }
  }, [
    readOnly,
    isAmapMode,
    amapReady,
    isDocumentLoading,
    stations,
    sections,
    stageSize.width,
    stageSize.height,
    amapRef,
    onApplyGraphTransaction,
    onUpdateStations,
    onUpdateSection
  ]);

  const captureInteractionSnapshot = () => {
    pendingProxyReleaseAfterCommitRef.current = false;
    if (
      interactionSnapshotActiveRef.current ||
      isAmapMode ||
      terrainEditMode ||
      isDraggingNode ||
      !useFastInteractionProxy ||
      !canvasSceneReady ||
      !fastNetworkSceneRef.current
    ) {
      return;
    }
    const layer = mainNetworkLayerRef.current;
    const group = mainNetworkGroupRef.current;
    const proxyShape = fastProxyShapeRef.current;
    if (!layer || !group || !proxyShape) return;

    interactionSnapshotActiveRef.current = true;
    proxyShape.visible(true);
    group.visible(false);
    layer.listening(false);
    layer.batchDraw?.();
  };

  const releaseInteractionSnapshot = useCallback(() => {
    pendingProxyReleaseAfterCommitRef.current = false;
    if (!interactionSnapshotActiveRef.current) return;
    interactionSnapshotActiveRef.current = false;
    fastProxyShapeRef.current?.visible?.(false);
    mainNetworkGroupRef.current?.visible?.(true);
    const layer = mainNetworkLayerRef.current;
    if (layer) {
      layer.listening(
        canvasSceneReady &&
          (readOnly ||
            Boolean(routePickTarget) ||
            Boolean(pendingTransferFromId) ||
            referenceBgCalibrating ||
            activeTool !== 'pan') &&
          !isSpaceHeld
      );
      layer.batchDraw?.();
    }
  }, [canvasSceneReady, readOnly, routePickTarget, pendingTransferFromId, referenceBgCalibrating, activeTool, isSpaceHeld]);

  useLayoutEffect(() => {
    committedViewportRef.current = { x: position.x, y: position.y, scale };
    if (pendingProxyReleaseAfterCommitRef.current) {
      releaseInteractionSnapshot();
    }
  }, [position.x, position.y, scale, releaseInteractionSnapshot]);

  useLayoutEffect(() => {
    releaseInteractionSnapshot();
  }, [
    releaseInteractionSnapshot,
    stations,
    sections,
    lines,
    mapSettings,
    isAmapMode,
    terrainEditMode,
    isDraggingNode,
    stageSize.width,
    stageSize.height,
    canvasSceneReady
  ]);

  // 桌面端 GPU 进程重启（contextlost / contextrestored）以及移动端弹出系统文件保存器、切后台返回前台时：
  // 1) 监听全部 Konva Layer 画布的 contextlost/contextrestored 与 beforeDraw DPR 矩阵漂移守卫；
  // 2) 上下文丢失/重建时立即失效轻城市离屏位图缓存，并复位各 Layer 的 DPR 变换矩阵后重绘，
  //    彻底消除高 DPI 屏只清屏左上角 1/dpr² 导致的永久重影重叠与底图变白问题。
  useEffect(() => {
    let cancelPendingRecovery: (() => void) | null = null;
    const recoverSurface = (invalidateCaches = false) => {
      if (invalidateCaches) {
        invalidateLightCityCanvasCaches();
      }
      touchGestureRef.current.cancel();
      isMapInteractingRef.current = false;
      setIsDragging(false);
      setIsMapInteracting(false);
      releaseInteractionSnapshot();
      cancelPendingRecovery?.();
      cancelPendingRecovery = scheduleKonvaStageRecovery(stageRef.current);
    };
    const detachContextRecovery = attachKonvaContextRecovery(stageRef.current, {
      onContextLost: () => {
        invalidateLightCityCanvasCaches();
      },
      onContextRestored: () => {
        recoverSurface(true);
      },
      onMatrixDrift: () => {
        invalidateLightCityCanvasCaches();
      }
    });
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        recoverSurface(false);
      } else {
        touchGestureRef.current.cancel();
        isMapInteractingRef.current = false;
        setIsDragging(false);
        setIsMapInteracting(false);
        releaseInteractionSnapshot();
      }
    };
    const handlePageShow = () => {
      recoverSurface(false);
    };
    const handleFocusRecovery = () => {
      if (isCompact) {
        recoverSurface(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('focus', handleFocusRecovery);
    return () => {
      detachContextRecovery();
      cancelPendingRecovery?.();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('focus', handleFocusRecovery);
    };
  }, [isCompact, releaseInteractionSnapshot, canvasSceneReady, routePlannerOpen, routeFromStationId, routeToStationId]);

  const startCanvasInteraction = () => {
    if (canvasInteractionEndTimerRef.current !== null) {
      window.clearTimeout(canvasInteractionEndTimerRef.current);
      canvasInteractionEndTimerRef.current = null;
    }
    isMapInteractingRef.current = true;
    captureInteractionSnapshot();
    setIsMapInteracting(true);
  };

  const finishCanvasInteractionNow = () => {
    isMapInteractingRef.current = false;
    const stage = stageRef.current;
    if (stage && !isAmapMode) {
      const pos = stage.position();
      const sx = stage.scaleX();
      const committed = committedViewportRef.current;
      const scaleChanged = Math.abs(sx - committed.scale) > 0.0001;
      const posChanged = Math.abs(pos.x - committed.x) > 0.5 || Math.abs(pos.y - committed.y) > 0.5;
      const viewportChanged = scaleChanged || posChanged;

      if (interactionSnapshotActiveRef.current && viewportChanged) {
        // 保持 Canvas2D 实时矢量代理直到 React 提交新视口裁剪节点后在 useLayoutEffect 同步切换，避免 1 帧白屏
        pendingProxyReleaseAfterCommitRef.current = true;
        if (scaleChanged) setScale(sx);
        if (posChanged) setPosition({ x: pos.x, y: pos.y });
      } else {
        releaseInteractionSnapshot();
        syncZoomElementSizesRef.current(sx);
        if (scaleChanged) setScale(sx);
        if (posChanged) setPosition({ x: pos.x, y: pos.y });
        stage.batchDraw?.();
      }
    } else {
      releaseInteractionSnapshot();
    }
    setIsMapInteracting(false);
  };

  const scheduleCanvasInteractionEnd = (delayMs = 150) => {
    if (canvasInteractionEndTimerRef.current !== null) {
      window.clearTimeout(canvasInteractionEndTimerRef.current);
      canvasInteractionEndTimerRef.current = null;
    }
    if (delayMs <= 0) {
      finishCanvasInteractionNow();
      return;
    }
    canvasInteractionEndTimerRef.current = window.setTimeout(() => {
      canvasInteractionEndTimerRef.current = null;
      finishCanvasInteractionNow();
    }, delayMs);
  };

  const handleWheel = (e: any) => {
    e.evt.preventDefault();
    if (isAmapMode && amapRef.current) {
      const currentZoom = amapRef.current.getZoom?.() || mapSettings.baseMap.amap?.zoom || 11;
      const nextZoom = e.evt.deltaY > 0 ? currentZoom - 0.35 : currentZoom + 0.35;
      amapRef.current.setZoom?.(Math.max(3, Math.min(20, nextZoom)));
      return;
    }

    startCanvasInteraction();
    scheduleCanvasInteractionEnd(140);

    const now = performance.now();
    if (now - wheelStepLockRef.current < WHEEL_STEP_LOCK_MS) return;
    wheelStepLockRef.current = now;

    const stage = e.target.getStage();
    const oldScale = stage.scaleX();
    const pointer = stage.getPointerPosition();
    if (!pointer) return;

    const mousePointTo = {
      x: (pointer.x - stage.x()) / oldScale,
      y: (pointer.y - stage.y()) / oldScale
    };

    const direction = e.evt.deltaY > 0 ? -1 : 1;
    const currentStep = Math.round(Math.log(oldScale / ZOOM_MIN) / Math.log(ZOOM_STEP_FACTOR));
    const steppedScale = ZOOM_MIN * Math.pow(ZOOM_STEP_FACTOR, currentStep + direction);
    const clampedScale = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, steppedScale));
    if (clampedScale === oldScale) return;
    const newPos = {
      x: pointer.x - mousePointTo.x * clampedScale,
      y: pointer.y - mousePointTo.y * clampedScale
    };

    stage.scale({ x: clampedScale, y: clampedScale });
    stage.position(newPos);
    if (!interactionSnapshotActiveRef.current) {
      syncZoomElementSizesRef.current(clampedScale);
    }
    stage.batchDraw();
  };

  // 轻柔 360° 轴向辅助吸附
  const resolveSmartAlignCandidates = (excludeStationIds?: ReadonlySet<string>): SmartAlignCandidate[] => {
    if (isAmapMode || stations.length === 0) return [];
    const stage = stageRef.current;
    const curScale = stage?.scaleX?.() || scale || 1;
    const curPos = stage?.position?.() || position || { x: 0, y: 0 };
    const vis = computeVisibleWorldBounds(curPos, curScale, stageSize.width, stageSize.height, 260);
    const out: SmartAlignCandidate[] = [];
    for (let i = 0; i < stations.length; i += 1) {
      const st = stations[i];
      if (isJunctionStation(st)) continue;
      if (excludeStationIds?.has(st.id)) continue;
      const pt = getDisplayPoint(st);
      if (vis && !pointInBounds(pt.x, pt.y, vis, 0)) continue;
      out.push({ id: st.id, name: st.name, x: pt.x, y: pt.y });
    }
    return out;
  };

  const resolveDrawPrevAnchorPoint = (anchorStationId: string | null): { x: number; y: number } | null => {
    if (drawPendingWaypoints.length >= 2) {
      return getWaypointDisplayPoint(drawPendingWaypoints[drawPendingWaypoints.length - 2]);
    }
    const anchorSt = anchorStationId ? stationById.get(anchorStationId) : null;
    if (drawPendingWaypoints.length === 1 && anchorSt) {
      return getDisplayPoint(anchorSt);
    }
    if (!anchorSt || !currentLineId) return null;
    const incident = (stationToSections.get(anchorSt.id) || []).filter((s) => s.lineId === currentLineId);
    if (incident.length === 0) return null;
    // 若当前站为末站（仅 1 条同线邻接区间）直接取其前一节点；多条时取在 line.stationIds 中位于其前的相邻站
    let prevSec = incident[0];
    if (incident.length > 1 && currentLine) {
      const idx = currentLine.stationIds.indexOf(anchorSt.id);
      const prevStId = idx > 0 ? currentLine.stationIds[idx - 1] : null;
      const matched = prevStId
        ? incident.find(
            (s) =>
              (s.startStationId === anchorSt.id && s.endStationId === prevStId) ||
              (s.endStationId === anchorSt.id && s.startStationId === prevStId)
          )
        : undefined;
      if (matched) prevSec = matched;
    }
    const wps = prevSec.waypoints || [];
    if (prevSec.startStationId === anchorSt.id) {
      if (wps.length > 0) return getWaypointDisplayPoint(wps[0]);
      const nb = stationById.get(prevSec.endStationId);
      return nb ? getDisplayPoint(nb) : null;
    }
    if (wps.length > 0) return getWaypointDisplayPoint(wps[wps.length - 1]);
    const nb = stationById.get(prevSec.startStationId);
    return nb ? getDisplayPoint(nb) : null;
  };

  const snapWorldPointRelativeTo = (
    rawWorld: { x: number; y: number },
    referencePoints: Array<{ x: number; y: number }>,
    bypassSnap: boolean,
    opts?: {
      mode?: 'draw' | 'drag';
      excludeStationIds?: ReadonlySet<string>;
      prevAnchorPoint?: { x: number; y: number } | null;
    }
  ): SmartAlignResult => {
    if (bypassSnap || isAmapMode) {
      return {
        x: rawWorld.x,
        y: rawWorld.y,
        snapped: false,
        isIntersection: false,
        isRightAngle: false,
        guides: [],
        targets: []
      };
    }
    const viewScale = stageRef.current?.scaleX?.() || scale || 1;
    const candidates = resolveSmartAlignCandidates(opts?.excludeStationIds);
    return computeSmartAlign({
      rawPoint: rawWorld,
      anchorPoints: referencePoints,
      prevAnchorPoint: opts?.prevAnchorPoint,
      candidates,
      viewScale,
      prefs: smartAlignPrefs,
      bypassSnap,
      mode: opts?.mode || 'draw',
      language
    });
  };

  // O(1) 直接写辅助层虚线、目标站高亮环、交点标记、等距标尺与 GPU 浮标，彻底零 React 重绘
  const updateImperativeGuides = (alignResult: SmartAlignResult | null) => {
    if (!alignResult) {
      clearImperativeGuides();
      return;
    }
    const curScale = isAmapMode ? 1 : Math.max(0.25, stageRef.current?.scaleX?.() || scale || 1);
    const invS = 1 / curScale;
    const primaryColor = canvasPalette.activeGuide;
    const crossColor = isDarkCanvas ? '#34d399' : '#059669';
    const spacingColor = isDarkCanvas ? '#fbbf24' : '#d97706';

    const guides = alignResult.guides;
    for (let i = 0; i < 4; i += 1) {
      const node = guideLineRefs.current[i];
      if (!node) continue;
      const g = guides[i];
      if (g) {
        node.points(g.points);
        node.stroke(g.kind === 'cross' ? crossColor : primaryColor);
        node.strokeWidth((g.kind === 'cross' ? 1.25 : 1.05) * invS);
        node.dash(g.kind === 'cross' ? [4.5 * invS, 4 * invS] : [6 * invS, 5 * invS]);
        node.opacity(g.kind === 'cross' ? 0.92 : 0.88);
        node.visible(true);
      } else {
        node.points([]);
        node.visible(false);
      }
    }

    // 目标对齐站高亮定位环
    for (let i = 0; i < 2; i += 1) {
      const ring = alignTargetRingRefs.current[i];
      if (!ring) continue;
      const t = alignResult.targets[i];
      if (t) {
        ring.position({ x: t.x, y: t.y });
        ring.radius(Math.max(10 * invS, scaledInterchangeRadius + 4 * dotScale));
        ring.stroke(crossColor);
        ring.strokeWidth(2 * invS);
        ring.visible(true);
      } else {
        ring.visible(false);
      }
    }

    // 双约束交点十字菱形标记
    const intersectNode = alignIntersectRef.current;
    if (intersectNode) {
      if (alignResult.isIntersection) {
        const arm = 6 * invS;
        intersectNode.position({ x: alignResult.x, y: alignResult.y });
        intersectNode.points([-arm, 0, arm, 0, 0, 0, 0, -arm, 0, arm]);
        intersectNode.stroke(crossColor);
        intersectNode.strokeWidth(1.8 * invS);
        intersectNode.visible(true);
      } else {
        intersectNode.visible(false);
      }
    }

    // 同线等距节奏双标尺括号
    const sp = alignResult.spacingIndicator;
    for (let i = 0; i < 2; i += 1) {
      const lineNode = alignSpacingRefs.current[i];
      if (!lineNode) continue;
      if (sp) {
        const a = i === 0 ? sp.prevA : sp.currA;
        const b = i === 0 ? sp.prevB : sp.currB;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy) || 1;
        // 垂直法向量偏移 13px 屏幕距离画平行等距标尺
        const nx = (-dy / len) * (13 * invS);
        const ny = (dx / len) * (13 * invS);
        const tick = 4.5 * invS;
        const tx = (-dy / len) * tick;
        const ty = (dx / len) * tick;
        lineNode.points([
          a.x + nx - tx,
          a.y + ny - ty,
          a.x + nx + tx,
          a.y + ny + ty,
          a.x + nx,
          a.y + ny,
          b.x + nx,
          b.y + ny,
          b.x + nx - tx,
          b.y + ny - ty,
          b.x + nx + tx,
          b.y + ny + ty
        ]);
        lineNode.stroke(spacingColor);
        lineNode.strokeWidth(1.35 * invS);
        lineNode.visible(true);
      } else {
        lineNode.points([]);
        lineNode.visible(false);
      }
    }

    // GPU 轻提示浮标（如「垂线对齐 · 城市中心」/「等距对齐」）
    const badgeEl = alignBadgeDomRef.current;
    if (badgeEl) {
      if (alignResult.badgeLabel) {
        const screenPt = worldToScreenPoint({ x: alignResult.x, y: alignResult.y });
        const bx = Math.max(12, Math.min(screenPt.x + 14, stageSize.width - 170));
        const by = Math.max(12, screenPt.y - 30);
        badgeEl.textContent = alignResult.badgeLabel;
        badgeEl.dataset.kind = alignResult.spacingIndicator ? 'spacing' : 'cross';
        badgeEl.style.transform = `translate3d(${bx}px, ${by}px, 0)`;
        badgeEl.style.opacity = '1';
      } else {
        badgeEl.style.opacity = '0';
      }
    }

    overlayLayerRef.current?.batchDraw?.();
  };

  // 查找绘制模式下鼠标是否靠近既有站点（16px 屏幕半径内磁吸锁定，防止误建重叠站点并给出动作提示）
  const findNearestStationInDrawCapture = (
    rawWorld: { x: number; y: number },
    bypassCapture: boolean
  ): Station | null => {
    if (bypassCapture || stations.length === 0) return null;
    const viewScale = isAmapMode ? 1 : stageRef.current?.scaleX?.() || scale;
    const captureWorldRadius = DRAW_STATION_SNAP_SCREEN_PX / Math.max(0.25, viewScale);
    let nearest: Station | null = null;
    let minD = captureWorldRadius;
    for (let i = 0; i < stations.length; i += 1) {
      const st = stations[i];
      const pt = getDisplayPoint(st);
      const d = Math.hypot(pt.x - rawWorld.x, pt.y - rawWorld.y);
      if (d <= minD) {
        minD = d;
        nearest = st;
      }
    }
    return nearest;
  };

  const lineCornerRadius = Math.max(0, mapSettings.cornerRadius || 0);

  // O(1) 命令式更新某条区间 Konva 线条坐标（直取 Map 引用，零全树搜索；同步更新所有多层轨道笔触）
  const updateSectionKonvaLineImperative = (
    section: Section,
    stationOverrides?: Map<string, { x: number; y: number }>,
    overrideWaypoints?: Waypoint[]
  ) => {
    const visNodes = sectionVisNodeMapRef.current.get(section.id);
    const hitNode = sectionHitNodeMapRef.current.get(section.id);
    if ((!visNodes || visNodes.size === 0) && !hitNode) return;
    const start = stationById.get(section.startStationId);
    const end = stationById.get(section.endStationId);
    if (!start || !end) return;
    const startPt = stationOverrides?.get(start.id) || getDisplayPoint(start);
    const endPt = stationOverrides?.get(end.id) || getDisplayPoint(end);
    const wps = overrideWaypoints !== undefined ? overrideWaypoints : section.waypoints || [];
    const controlPoints: RPoint[] = [
      { x: startPt.x, y: startPt.y },
      ...wps.map((wp) => {
        const dp = getWaypointDisplayPoint(wp);
        return {
          x: dp.x,
          y: dp.y,
          ...(typeof wp.radius === 'number' ? { radius: wp.radius } : {}),
          ...(wp.mode ? { mode: wp.mode } : {})
        };
      }),
      { x: endPt.x, y: endPt.y }
    ];
    const directedOffset = sectionParallelOffsetRef.current.get(section.id) || 0;
    const { renderFlat } = buildSectionRenderGeometry(controlPoints, directedOffset, lineCornerRadius);
    visNodes?.forEach((node) => node?.points?.(renderFlat));
    hitNode?.points?.(renderFlat);
  };

  const updateWaypointImperativeOrState = (
    sectionId: string,
    waypointIndex: number,
    x: number,
    y: number,
    bypassSnap: boolean,
    circleNode?: any
  ) => {
    const section = sectionById.get(sectionId);
    if (!section) return;
    const startStation = stationById.get(section.startStationId);
    const endStation = stationById.get(section.endStationId);
    if (!startStation || !endStation) return;

    const current =
      dragWaypointDraftRef.current?.sectionId === sectionId
        ? dragWaypointDraftRef.current.waypoints
        : section.waypoints || [];
    if (!current[waypointIndex]) return;
    const next = [...current];

    const prevPoint =
      waypointIndex === 0 ? getDisplayPoint(startStation) : getWaypointDisplayPoint(next[waypointIndex - 1]);
    const nextPoint =
      waypointIndex === next.length - 1 ? getDisplayPoint(endStation) : getWaypointDisplayPoint(next[waypointIndex + 1]);

    const snapped = snapWorldPointRelativeTo({ x, y }, [prevPoint, nextPoint], bypassSnap, {
      mode: 'drag'
    });

    next[waypointIndex] = {
      ...next[waypointIndex],
      x: snapped.x,
      y: snapped.y,
      ...(getLngLatFromContainerPoint({ x: snapped.x, y: snapped.y }) || {})
    };

    dragWaypointDraftRef.current = { sectionId, waypoints: next };

    if (stageRef.current) {
      if (circleNode && !isAmapMode) {
        circleNode.position?.({ x: snapped.x, y: snapped.y });
      }
      if (tempDragWaypointRef.current?.visible?.()) {
        tempDragWaypointRef.current.position({ x: snapped.x, y: snapped.y });
      }
      updateImperativeGuides(snapped);
      updateSectionKonvaLineImperative(section, undefined, next);
      stageRef.current.batchDraw?.();
      return;
    }

    writeSectionWaypoints(sectionId, next);
  };

  const commitWaypointDrag = () => {
    if (tempDragWaypointRef.current) {
      tempDragWaypointRef.current.visible(false);
    }
    clearImperativeGuides();
    setIsDraggingNode(false);
    const draft = dragWaypointDraftRef.current;
    dragWaypointDraftRef.current = null;
    if (draft) {
      writeSectionWaypoints(draft.sectionId, draft.waypoints);
    }
  };

  // ==================== 连续绘制动作（不自动偷偷建线，尊重手动建线/选线） ====================

  const requireSelectedLineForDraw = (): LineType | null => {
    const line = currentLineId ? lineById.get(currentLineId) || null : null;
    if (line) return line;
    if (lines.length === 0) {
      message.info?.(isEn ? 'Please create a line on the left first' : '请先在左侧新建一条线路');
      onCreateLine?.();
    } else {
      message.warning?.(isEn ? 'Please select a line on the left first' : '请先在左侧选择要绘制的线路');
    }
    return null;
  };

  const placeNewStationInDrawMode = (
    worldPos: { x: number; y: number },
    containerPointer: { x: number; y: number }
  ) => {
    commitInlineRenameIfNeeded();
    const targetLine = requireSelectedLineForDraw();
    if (!targetLine) return;

    const lngLat = getLngLatFromContainerPoint(containerPointer) || {};
    const newStationId = createId();
    const defaultName = generateNextStationName(stations, language);
    const newStationObj: Station = {
      id: newStationId,
      name: defaultName,
      x: worldPos.x,
      y: worldPos.y,
      ...lngLat
    };

    if (onApplyGraphTransaction) {
      onApplyGraphTransaction((graph) => {
        const baseGraph: MapGraph = {
          lines: graph.lines.map((l) =>
            l.id === targetLine.id && !l.stationIds.includes(newStationId)
              ? { ...l, stationIds: [...l.stationIds, newStationId], lastAddedStationId: newStationId }
              : l
          ),
          stations: [...graph.stations, newStationObj],
          sections: graph.sections
        };

        if (drawAnchorStationId && drawAnchorStationId !== newStationId) {
          return connectStationsOnLine(baseGraph, {
            lineId: targetLine.id,
            fromStationId: drawAnchorStationId,
            toStationId: newStationId,
            waypoints: drawPendingWaypoints
          }).graph;
        }
        return baseGraph;
      });
    } else {
      onAddStation(newStationObj);
      if (drawAnchorStationId) {
        onAddStationToLine(newStationId, { mode: 'connect', connectToStationId: drawAnchorStationId });
      }
    }

    setDrawAnchorStationId(newStationId);
    setDrawPendingWaypoints([]);
    setDrawWaypointSubmode(false);
    setInlineRename({ stationId: newStationId, value: defaultName, originalName: defaultName });
  };

  const handleStationClickInDrawMode = (station: Station) => {
    commitInlineRenameIfNeeded();
    // 未起笔：若尚未选中线路但该站已归属某条线，顺手选中该线；否则检查当前是否已选线路
    if (!drawAnchorStationId) {
      if (!currentLineId) {
        const owningLine = lines.find((l) => l.stationIds.includes(station.id));
        if (owningLine) {
          onSelectLine?.(owningLine.id);
        } else if (!requireSelectedLineForDraw()) {
          return;
        }
      }
      setDrawAnchorStationId(station.id);
      setDrawPendingWaypoints([]);
      return;
    }

    if (drawAnchorStationId === station.id) {
      liftDrawingPen();
      return;
    }

    const targetLine = requireSelectedLineForDraw();
    if (!targetLine) return;

    if (onApplyGraphTransaction) {
      let closedLoop = false;
      onApplyGraphTransaction((graph) => {
        const res = connectStationsOnLine(graph, {
          lineId: targetLine.id,
          fromStationId: drawAnchorStationId,
          toStationId: station.id,
          waypoints: drawPendingWaypoints
        });
        closedLoop = res.closedLoop;
        return res.graph;
      });

      setDrawPendingWaypoints([]);
      setDrawWaypointSubmode(false);
      if (closedLoop) {
        liftDrawingPen();
        message.success?.('已闭合连接（已自动抬笔）');
      } else {
        setDrawAnchorStationId(station.id);
      }
    } else {
      onAddStationToLine(station.id, { mode: 'connect', connectToStationId: drawAnchorStationId });
      setDrawAnchorStationId(station.id);
      setDrawPendingWaypoints([]);
    }
  };

  const insertStationIntoSectionAt = (
    section: Section,
    worldPos: { x: number; y: number },
    containerPointer: { x: number; y: number },
    alsoConnectFromAnchor: boolean
  ) => {
    commitInlineRenameIfNeeded();
    const startSt = stationById.get(section.startStationId);
    const endSt = stationById.get(section.endStationId);
    if (!startSt || !endSt) return;

    const proj = findWaypointInsertIndex(
      getDisplayPoint(startSt),
      (section.waypoints || []).map((wp) => ({ ...getWaypointDisplayPoint(wp), mode: wp.mode })),
      getDisplayPoint(endSt),
      worldPos
    );
    const exactWorld = isAmapMode ? worldPos : proj.projectedPoint;
    const lngLat = getLngLatFromContainerPoint(containerPointer) || {};
    const newStationId = createId();
    const defaultName = generateNextStationName(stations, language);
    const newStationObj: Station = {
      id: newStationId,
      name: defaultName,
      x: exactWorld.x,
      y: exactWorld.y,
      ...lngLat
    };

    if (onApplyGraphTransaction) {
      const targetLineId = currentLineId || section.lineId;
      onApplyGraphTransaction(
        (graph) =>
          insertStationOnSection(graph, {
            sectionId: section.id,
            station: newStationObj,
            splitSharedPair: true,
            ...(alsoConnectFromAnchor && drawAnchorStationId && drawAnchorStationId !== newStationId
              ? {
                  connectFrom: {
                    lineId: targetLineId,
                    fromStationId: drawAnchorStationId,
                    waypoints: drawPendingWaypoints
                  }
                }
              : {})
          }),
        { selectLineId: targetLineId }
      );
    } else {
      onAddStation(newStationObj);
    }

    if (activeTool === 'draw') {
      setDrawAnchorStationId(newStationId);
      setDrawPendingWaypoints([]);
      setDrawWaypointSubmode(false);
    }
    setInlineRename({ stationId: newStationId, value: defaultName, originalName: defaultName });
  };

  /**
   * 在既有区间线段或途经点处无损生成隐形道岔分岔点（Station.kind = 'junction'），
   * 并立即进入绘制态从该分岔点拉出支线；若当前已持笔且处于同线连绘中，则直接汇入分岔点闭合（如首都机场线灯泡环）。
   */
  const branchFromSectionAt = (
    section: Section,
    worldPos: { x: number; y: number },
    containerPointer: { x: number; y: number },
    opts?: { atWaypointIndex?: number; alsoConnectFromAnchor?: boolean }
  ) => {
    commitInlineRenameIfNeeded();
    const startSt = stationById.get(section.startStationId);
    const endSt = stationById.get(section.endStationId);
    if (!startSt || !endSt) return;

    const atWpIdx = opts?.atWaypointIndex;
    const wps = section.waypoints || [];
    const targetWp = typeof atWpIdx === 'number' && atWpIdx >= 0 && atWpIdx < wps.length ? wps[atWpIdx] : null;

    let exactWorld: { x: number; y: number };
    let lngLat: { lng?: number; lat?: number } = {};
    if (targetWp) {
      exactWorld = { x: targetWp.x, y: targetWp.y };
      if (typeof targetWp.lng === 'number' && typeof targetWp.lat === 'number') {
        lngLat = { lng: targetWp.lng, lat: targetWp.lat };
      } else {
        lngLat = getLngLatFromContainerPoint(containerPointer) || {};
      }
    } else {
      const proj = findWaypointInsertIndex(
        getDisplayPoint(startSt),
        wps.map((wp) => ({ ...getWaypointDisplayPoint(wp), mode: wp.mode })),
        getDisplayPoint(endSt),
        worldPos
      );
      exactWorld = isAmapMode ? worldPos : proj.projectedPoint;
      lngLat = getLngLatFromContainerPoint(containerPointer) || {};
    }

    const newJunctionId = createId();
    const newJunctionObj: Station = {
      id: newJunctionId,
      name: isEn ? 'Junction' : '分岔点',
      kind: 'junction',
      labelPosition: 'hidden',
      x: exactWorld.x,
      y: exactWorld.y,
      ...lngLat
    };

    const targetLineId = currentLineId || section.lineId;
    const shouldConnect = Boolean(
      opts?.alsoConnectFromAnchor && drawAnchorStationId && drawAnchorStationId !== newJunctionId
    );
    const willCloseSameLine = shouldConnect && targetLineId === section.lineId;

    if (onApplyGraphTransaction) {
      onApplyGraphTransaction(
        (graph) =>
          insertStationOnSection(graph, {
            sectionId: section.id,
            station: newJunctionObj,
            splitSharedPair: false,
            ...(typeof atWpIdx === 'number' ? { atWaypointIndex: atWpIdx } : {}),
            ...(shouldConnect && drawAnchorStationId
              ? {
                  connectFrom: {
                    lineId: targetLineId,
                    fromStationId: drawAnchorStationId,
                    waypoints: drawPendingWaypoints
                  }
                }
              : {})
          }),
        { selectLineId: targetLineId }
      );
    } else {
      onAddStation(newJunctionObj);
    }

    setSelectedStationIds(new Set());
    setSelectedWaypoint(null);
    setSelectedSectionId(null);
    setArcEditorWaypoint(null);
    setActiveTool('draw');
    setDrawPendingWaypoints([]);
    setDrawWaypointSubmode(false);

    if (willCloseSameLine) {
      liftDrawingPen();
      message.success?.(isEn ? 'Merged & closed at junction' : '已汇入分岔点闭合（已自动抬笔）');
    } else {
      setDrawAnchorStationId(newJunctionId);
      if (!shouldConnect) {
        message.info?.(
          isEn
            ? 'Branching from junction — click to place stations or right-click to lift pen'
            : '已从分岔点起笔：点击画布继续拉出支线，右键结束'
        );
      }
    }
  };

  // ==================== 站点单选/框选 60fps 拖拽与换乘合并 ====================

  const beginStationDrag = (stationId: string) => {
    onBeginInteraction?.();
    commitInlineRenameIfNeeded();
    setArcEditorWaypoint(null);
    setIsDraggingNode(true);
    setMergeTargetStationId(null);

    const originStation = stationById.get(stationId);
    if (!originStation) return;

    const movingSet =
      selectedStationIds.has(stationId) && selectedStationIds.size > 1
        ? new Set(selectedStationIds)
        : new Set([stationId]);

    const stationOrigins = new Map<string, { x: number; y: number }>();
    movingSet.forEach((id) => {
      const st = stationById.get(id);
      if (st) stationOrigins.set(id, getDisplayPoint(st));
    });

    const internalSectionOrigins = new Map<string, Waypoint[]>();
    const affectedSectionsSet = new Set<Section>();
    sections.forEach((sec) => {
      const startIn = movingSet.has(sec.startStationId);
      const endIn = movingSet.has(sec.endStationId);
      if (startIn || endIn) {
        affectedSectionsSet.add(sec);
      }
      if (startIn && endIn && sec.waypoints?.length) {
        internalSectionOrigins.set(
          sec.id,
          sec.waypoints.map((wp) => ({ ...wp }))
        );
      }
    });

    groupDragBaseRef.current = {
      primaryStart: getDisplayPoint(originStation),
      selectedIds: movingSet,
      stationOrigins,
      internalSectionOrigins,
      affectedSections: Array.from(affectedSectionsSet)
    };
    dragStationDraftRef.current = null;
  };

  const handleStationDragMove = (id: string, pos: { x: number; y: number }, groupNode?: any, altKey = false) => {
    if (touchGestureRef.current.isNavigating) return;
    const base = groupDragBaseRef.current;
    const updatedStation = stationById.get(id);
    if (!updatedStation || !base) return;

    if (base.selectedIds.size > 1) {
      const dx = pos.x - base.primaryStart.x;
      const dy = pos.y - base.primaryStart.y;
      const stationOverrides = new Map<string, { x: number; y: number }>();
      const movedStationsDraft: Array<{ id: string; x: number; y: number; lng?: number; lat?: number }> = [];

      base.stationOrigins.forEach((origin, sid) => {
        const nx = origin.x + dx;
        const ny = origin.y + dy;
        stationOverrides.set(sid, { x: nx, y: ny });
        const lngLat = getLngLatFromContainerPoint({ x: nx, y: ny });
        movedStationsDraft.push({ id: sid, x: nx, y: ny, ...(lngLat || {}) });
        if (sid !== id) {
          stationGroupNodeMapRef.current.get(sid)?.position?.({ x: nx, y: ny });
        }
      });

      const movedSectionsDraft: Array<{ sectionId: string; waypoints: Waypoint[] }> = [];
      base.affectedSections.forEach((sec) => {
        const internalWps = base.internalSectionOrigins.get(sec.id);
        let nextWps: Waypoint[] | undefined;
        if (internalWps) {
          nextWps = internalWps.map((wp) => {
            const dp = getWaypointDisplayPoint(wp);
            const nx = dp.x + dx;
            const ny = dp.y + dy;
            return {
              ...wp,
              x: nx,
              y: ny,
              ...(getLngLatFromContainerPoint({ x: nx, y: ny }) || {})
            };
          });
          movedSectionsDraft.push({ sectionId: sec.id, waypoints: nextWps });
        }
        updateSectionKonvaLineImperative(sec, stationOverrides, nextWps);
      });

      dragStationDraftRef.current = {
        primaryId: id,
        dx,
        dy,
        stations: movedStationsDraft,
        sections: movedSectionsDraft,
        mergeTargetId: null
      };
      groupNode?.getLayer?.()?.batchDraw?.();
      return;
    }

    let snappedX = pos.x;
    let snappedY = pos.y;
    let alignResult: SmartAlignResult | null = null;
    let candidateMergeId: string | null = null;

    if (!altKey) {
      const mergeRadiusWorld = isAmapMode ? 18 : 18 / Math.max(0.35, stageRef.current?.scaleX?.() || scale);
      for (let i = 0; i < stations.length; i += 1) {
        const other = stations[i];
        if (other.id === id) continue;
        const op = getDisplayPoint(other);
        if (Math.hypot(op.x - pos.x, op.y - pos.y) <= mergeRadiusWorld) {
          snappedX = op.x;
          snappedY = op.y;
          candidateMergeId = other.id;
          break;
        }
      }
    }

    if (!candidateMergeId && !isAmapMode) {
      const incidentSections = stationToSections.get(id) || [];
      const refPoints: Array<{ x: number; y: number }> = [];
      incidentSections.forEach((sec) => {
        const wps = sec.waypoints || [];
        if (sec.startStationId === id) {
          if (wps.length > 0) refPoints.push(getWaypointDisplayPoint(wps[0]));
          else {
            const nb = stationById.get(sec.endStationId);
            if (nb) refPoints.push(getDisplayPoint(nb));
          }
        } else {
          if (wps.length > 0) refPoints.push(getWaypointDisplayPoint(wps[wps.length - 1]));
          else {
            const nb = stationById.get(sec.startStationId);
            if (nb) refPoints.push(getDisplayPoint(nb));
          }
        }
      });
      const snapped = snapWorldPointRelativeTo(pos, refPoints, altKey, {
        mode: 'drag',
        excludeStationIds: new Set([id])
      });
      snappedX = snapped.x;
      snappedY = snapped.y;
      alignResult = snapped;
    }

    if (candidateMergeId !== mergeTargetStationId) {
      setMergeTargetStationId(candidateMergeId);
    }

    const lngLat = getLngLatFromContainerPoint({ x: snappedX, y: snappedY });
    dragStationDraftRef.current = {
      primaryId: id,
      dx: snappedX - base.primaryStart.x,
      dy: snappedY - base.primaryStart.y,
      stations: [{ id, x: snappedX, y: snappedY, ...(lngLat || {}) }],
      sections: [],
      mergeTargetId: candidateMergeId
    };

    if (groupNode?.position && !isAmapMode) {
      groupNode.position({ x: snappedX, y: snappedY });
    }
    updateImperativeGuides(alignResult);

    const overrides = new Map<string, { x: number; y: number }>([[id, { x: snappedX, y: snappedY }]]);
    if (stageRef.current) {
      base.affectedSections.forEach((sec) => updateSectionKonvaLineImperative(sec, overrides));
      groupNode?.getLayer?.()?.batchDraw?.();
    } else {
      onUpdateStation({ ...updatedStation, x: snappedX, y: snappedY, ...(lngLat || {}) });
    }
  };

  const commitStationDrag = () => {
    clearImperativeGuides();
    setIsDraggingNode(false);
    setMergeTargetStationId(null);
    groupDragBaseRef.current = null;
    const draft = dragStationDraftRef.current;
    dragStationDraftRef.current = null;
    if (!draft) return;

    if (draft.mergeTargetId && onApplyGraphTransaction) {
      const targetName = stationById.get(draft.mergeTargetId)?.name || '目标站';
      onApplyGraphTransaction(
        (graph) => mergeStationsIntoInterchange(graph, draft.primaryId, draft.mergeTargetId!),
        { recordHistory: false }
      );
      setSelectedStationIds(new Set([draft.mergeTargetId]));
      message.success?.(`已合并至换乘站「${targetName}」（Ctrl+Z 可撤销）`);
      return;
    }

    if (draft.stations.length === 1 && draft.sections.length === 0) {
      const item = draft.stations[0];
      const base = stationById.get(item.id);
      if (!base) return;
      onUpdateStation({
        ...base,
        x: item.x,
        y: item.y,
        ...(item.lng !== undefined && item.lat !== undefined ? { lng: item.lng, lat: item.lat } : {})
      });
      return;
    }

    if (onApplyGraphTransaction) {
      const stMap = new Map(draft.stations.map((s) => [s.id, s]));
      const secWpMap = new Map(draft.sections.map((s) => [s.sectionId, s.waypoints]));
      onApplyGraphTransaction(
        (graph) => ({
          ...graph,
          stations: graph.stations.map((st) => {
            const patch = stMap.get(st.id);
            return patch
              ? {
                  ...st,
                  x: patch.x,
                  y: patch.y,
                  ...(patch.lng !== undefined && patch.lat !== undefined ? { lng: patch.lng, lat: patch.lat } : {})
                }
              : st;
          }),
          sections: graph.sections.map((sec) => {
            const wps = secWpMap.get(sec.id);
            return wps ? { ...sec, waypoints: wps } : sec;
          })
        }),
        { recordHistory: false }
      );
    } else if (onUpdateStations) {
      const stMap = new Map(draft.stations.map((s) => [s.id, s]));
      onUpdateStations(
        stations.map((st) => {
          const patch = stMap.get(st.id);
          return patch ? { ...st, x: patch.x, y: patch.y } : st;
        })
      );
    }
  };

  // ==================== 0ms 原生容器级 PointerMove 预览（彻底消除 Konva 拾取延迟） ====================

  const handleContainerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (
      readOnly ||
      terrainEditMode ||
      activeTool !== 'draw' ||
      isSpaceHeldRef.current ||
      e.pointerType === 'touch'
    ) {
      hideCursorDot();
      return;
    }
    const container = containerRef.current;
    const stage = stageRef.current;
    if (!container || !stage) return;

    // 悬停在顶部工具栏、搜索框、右键菜单等浮层上时隐藏画布跟随圆点
    const targetEl = e.target as HTMLElement | null;
    if (targetEl && targetEl.tagName !== 'CANVAS') {
      hideCursorDot();
      return;
    }

    const rect = container.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    const rawWorld = getPointerWorldPosition(stage, { x: localX, y: localY });

    const placingWaypoint = Boolean(drawAnchorStationId && (e.shiftKey || drawWaypointSubmode));
    const snapStation = placingWaypoint
      ? null
      : findNearestStationInDrawCapture(rawWorld, Boolean(e.altKey));

    if ((snapStation?.id || null) !== drawSnapStationIdRef.current) {
      drawSnapStationIdRef.current = snapStation?.id || null;
      setDrawSnapStationId(snapStation?.id || null);
    }

    const anchorSt = drawAnchorStationId ? stationById.get(drawAnchorStationId) : null;
    let lastRefPoint: { x: number; y: number } | null = null;
    if (drawPendingWaypoints.length > 0) {
      lastRefPoint = getWaypointDisplayPoint(drawPendingWaypoints[drawPendingWaypoints.length - 1]);
    } else if (anchorSt) {
      lastRefPoint = getDisplayPoint(anchorSt);
    }

    let finalWorldX = rawWorld.x;
    let finalWorldY = rawWorld.y;
    let alignResult: SmartAlignResult | null = null;

    if (snapStation) {
      const sp = getDisplayPoint(snapStation);
      finalWorldX = sp.x;
      finalWorldY = sp.y;
    } else {
      const excludeIds = drawAnchorStationId && drawPendingWaypoints.length === 0 ? new Set([drawAnchorStationId]) : undefined;
      const snapped = snapWorldPointRelativeTo(
        rawWorld,
        lastRefPoint ? [lastRefPoint] : [],
        Boolean(e.altKey),
        {
          mode: 'draw',
          excludeStationIds: excludeIds,
          prevAnchorPoint: resolveDrawPrevAnchorPoint(drawAnchorStationId)
        }
      );
      finalWorldX = snapped.x;
      finalWorldY = snapped.y;
      alignResult = snapped;
    }

    // 1) 直接以 GPU translate3d 更新跟随小圆点（0ms 延迟；重合到既有站点时隐藏实心新建圆点，改由站点磁吸环+提示标接管）
    const dotEl = cursorDotDomRef.current;
    if (dotEl) {
      if (snapStation) {
        dotEl.style.opacity = '0';
      } else {
        const screenPt = worldToScreenPoint({ x: finalWorldX, y: finalWorldY });
        const dotDiameter = placingWaypoint ? 11 : 14;
        const half = dotDiameter / 2;
        const lineColor = (currentLineId && lineById.get(currentLineId)?.color) || LINE_COLORS[0];
        dotEl.style.width = `${dotDiameter}px`;
        dotEl.style.height = `${dotDiameter}px`;
        dotEl.style.background = placingWaypoint ? '#ffffff' : lineColor;
        dotEl.style.border = placingWaypoint ? `2.2px solid ${lineColor}` : '2px solid #ffffff';
        dotEl.style.boxShadow = '0 2px 6px rgba(15, 23, 42, 0.22)';
        dotEl.style.opacity = '0.86';
        dotEl.style.transform = `translate3d(${screenPt.x - half}px, ${screenPt.y - half}px, 0)`;
      }
    }

    // 2) O(1) 直接更新顶层轻量辅助层的橡皮筋连线与校准虚线
    if (anchorSt && drawingPreviewLineRef.current) {
      const anchorPt = getDisplayPoint(anchorSt);
      const wpCoords = drawPendingWaypoints.flatMap((wp) => {
        const p = getWaypointDisplayPoint(wp);
        return [p.x, p.y];
      });
      const nextPts = [anchorPt.x, anchorPt.y, ...wpCoords, finalWorldX, finalWorldY];
      drawingPointsRef.current = nextPts;
      drawingPreviewLineRef.current.points(nextPts);
      drawingPreviewLineRef.current.visible(true);
    }
    updateImperativeGuides(alignResult);
  };

  // ==================== 触屏与鼠标 Stage 事件 ====================

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = null;
  };

  const readTouchPoints = (e: any): TouchPoint[] => {
    const stage = stageRef.current;
    if (!stage) return [];
    const rect = stage.container().getBoundingClientRect();
    return Array.from(e.evt.touches as TouchList).map((t) => ({
      id: t.identifier,
      x: ((t.clientX - rect.left) * stage.width()) / rect.width,
      y: ((t.clientY - rect.top) * stage.height()) / rect.height
    }));
  };

  const beginOrMovePendingSectionWaypoint = (stage: any, pointer: { x: number; y: number }, altKey: boolean) => {
    const pending = pendingSectionDragRef.current;
    if (!pending) return;
    const worldPos = getPointerWorldPosition(stage, pointer);
    if (pending.insertedWaypointIndex === null) {
      const sec = sectionById.get(pending.sectionId);
      const sSt = sec ? stationById.get(sec.startStationId) : null;
      const eSt = sec ? stationById.get(sec.endStationId) : null;
      if (!sec || !sSt || !eSt) return;

      onBeginInteraction?.();
      setArcEditorWaypoint(null);
      setIsDraggingNode(true);
      const curWps = pending.baseWaypoints;
      const { insertIndex } = findWaypointInsertIndex(
        getDisplayPoint(sSt),
        curWps.map((wp) => ({ ...getWaypointDisplayPoint(wp), mode: wp.mode })),
        getDisplayPoint(eSt),
        pending.downWorld
      );
      const newWp: Waypoint = {
        x: worldPos.x,
        y: worldPos.y,
        ...(getLngLatFromContainerPoint(pointer) || {})
      };
      const nextWps = [...curWps.slice(0, insertIndex), newWp, ...curWps.slice(insertIndex)];
      pending.insertedWaypointIndex = insertIndex;
      dragWaypointDraftRef.current = { sectionId: sec.id, waypoints: nextWps };
      if (tempDragWaypointRef.current) {
        tempDragWaypointRef.current.position({ x: worldPos.x, y: worldPos.y });
        tempDragWaypointRef.current.visible(true);
      }
      updateSectionKonvaLineImperative(sec, undefined, nextWps);
      stage.batchDraw?.();
      return;
    }

    updateWaypointImperativeOrState(pending.sectionId, pending.insertedWaypointIndex, worldPos.x, worldPos.y, altKey);
  };

  const handleTouchStart = (e: any) => {
    e.evt.preventDefault();
    const points = readTouchPoints(e);
    const gesture = touchGestureRef.current;
    gesture.start(points);
    touchTapAllowedRef.current = false;
    clearLongPress();
    closeAllFloatingMenus();
    hideTouchAim();
    if (points.length > 1) {
      stageRef.current?.find('.touch-edit-node').forEach((node: any) => node.stopDrag());
      pendingSectionDragRef.current = null;
      setIsDraggingNode(false);
      clearImperativeGuides();
      setIsDragging(false);
      startCanvasInteraction();
      return;
    }
    if (activeTool === 'pan') startCanvasInteraction();
    if (points.length !== 1) return;
    const point = points[0];

    const canTouchAimInTerrain =
      !readOnly && terrainEditMode && terrainTool !== 'select' && terrainTool !== 'label';
    const canTouchAimInDraw = !readOnly && !terrainEditMode && activeTool === 'draw';
    if ((canTouchAimInDraw || canTouchAimInTerrain) && stageRef.current) {
      touchAimStateRef.current = {
        active: false,
        originScreen: point,
        aimedScreen: point,
        aimedWorld: getPointerWorldPosition(stageRef.current, point),
        snapStationId: null
      };
    }

    const stationNode = e.target.findAncestor('.touch-station', true);
    const station = stationNode ? stations.find((s) => s.id === stationNode.id()) : null;
    const sectionId = e.target.getAttr('sectionId');
    const waypointIndex = e.target.getAttr('waypointIndex');
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      if (readOnly || !gesture.canLongPress || activeTool === 'draw' || terrainEditMode) return;
      gesture.consume();
      stationNode?.stopDrag();
      pendingSectionDragRef.current = null;
      setArcEditorWaypoint(null);
      if (station) {
        setStationContextMenu({ visible: true, station, ...point });
      } else if (sectionId) {
        setSectionContextMenu({
          visible: true,
          sectionKey: sectionId,
          waypointIndex: waypointIndex ?? null,
          waypointOnly: waypointIndex !== undefined,
          ...point
        });
      } else if (e.target === stageRef.current) {
        setCanvasContextMenu({ visible: true, ...point });
      }
    }, 550);
  };

  const renderTouchAimDom = (
    finger: { x: number; y: number },
    aimed: { x: number; y: number },
    accentColor: string,
    snappedToTarget: boolean
  ) => {
    const reticle = touchAimDomRef.current;
    const stem = touchAimStemDomRef.current;
    if (reticle) {
      reticle.style.borderColor = accentColor;
      reticle.style.opacity = '1';
      reticle.dataset.snapped = snappedToTarget ? 'true' : 'false';
      reticle.style.transform = `translate3d(${aimed.x - 15}px, ${aimed.y - 15}px, 0)`;
    }
    if (stem) {
      const dy = Math.max(0, finger.y - aimed.y);
      if (dy >= 12) {
        stem.style.height = `${dy}px`;
        stem.style.borderColor = accentColor;
        stem.style.opacity = '0.72';
        stem.style.transform = `translate3d(${aimed.x}px, ${aimed.y}px, 0)`;
      } else {
        stem.style.opacity = '0';
      }
    }
  };

  const handleTouchMove = (e: any) => {
    e.evt.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;
    const points = readTouchPoints(e);
    const gesture = touchGestureRef.current;
    if (points.length > 1) {
      hideTouchAim();
      clearImperativeGuides();
      if (drawSnapStationIdRef.current !== null) {
        drawSnapStationIdRef.current = null;
        setDrawSnapStationId(null);
      }
      if (!gesture.isNavigating) {
        stage.find('.touch-edit-node').forEach((node: any) => node.stopDrag());
        pendingSectionDragRef.current = null;
      }
    }
    if (!gesture.canLongPress) clearLongPress();

    // 触屏按住偏移准星瞄准（上移 52px 完全避开指腹遮挡，支持实时 45° 参考线与换乘磁吸震动）
    if (points.length === 1 && touchAimStateRef.current && !readOnly && !gesture.isNavigating) {
      const aim = touchAimStateRef.current;
      const finger = points[0];
      if (!aim.active && shouldActivateTouchAim(aim.originScreen, finger)) {
        aim.active = true;
        gesture.consume();
        clearLongPress();
      }
      if (aim.active) {
        const aimedScreen = computeTouchAimScreenPoint(finger, stageSize);
        const rawWorld = getPointerWorldPosition(stage, aimedScreen);

        if (terrainEditMode && terrainTool !== 'select' && terrainTool !== 'label') {
          if (
            (terrainTool === 'waterArea' || terrainTool === 'zone' || terrainTool === 'road') &&
            terrainDraftPoints.length >= 3
          ) {
            const first = terrainDraftPoints[0];
            const closeDistWorld = 18 / Math.max(0.25, scale);
            if (Math.hypot(rawWorld.x - first.x, rawWorld.y - first.y) <= closeDistWorld) {
              aim.aimedScreen = aimedScreen;
              aim.aimedWorld = { x: first.x, y: first.y };
              setTerrainHoverWorld({ x: first.x, y: first.y });
              setTerrainSnap(null);
              renderTouchAimDom(finger, worldToScreenPoint(first), '#10b981', true);
              return;
            }
          }
          const snapped = snapTerrainDrawPoint({
            rawPoint: rawWorld,
            lightCity,
            tool: terrainTool,
            viewportScale: scale,
            altKey: false
          });
          aim.aimedScreen = aimedScreen;
          aim.aimedWorld = { x: snapped.x, y: snapped.y };
          setTerrainHoverWorld({ x: snapped.x, y: snapped.y });
          setTerrainSnap((prev) => {
            if (snapped.snapped && !prev?.snapped) triggerLightHaptic(6);
            return snapped.snapped ? snapped : null;
          });
          renderTouchAimDom(
            finger,
            snapped.snapped ? worldToScreenPoint(snapped) : aimedScreen,
            '#2563eb',
            snapped.snapped
          );
          return;
        }

        if (activeTool === 'draw') {
          const placingWaypoint = Boolean(drawAnchorStationId && drawWaypointSubmode);
          const snapStation = placingWaypoint ? null : findNearestStationInDrawCapture(rawWorld, false);
          if ((snapStation?.id || null) !== drawSnapStationIdRef.current) {
            drawSnapStationIdRef.current = snapStation?.id || null;
            setDrawSnapStationId(snapStation?.id || null);
            if (snapStation) triggerLightHaptic(8);
          }

          const anchorSt = drawAnchorStationId ? stationById.get(drawAnchorStationId) : null;
          const lastRefPoint =
            drawPendingWaypoints.length > 0
              ? getWaypointDisplayPoint(drawPendingWaypoints[drawPendingWaypoints.length - 1])
              : anchorSt
                ? getDisplayPoint(anchorSt)
                : null;

          let finalWorldX = rawWorld.x;
          let finalWorldY = rawWorld.y;
          let alignResult: SmartAlignResult | null = null;

          if (snapStation) {
            const sp = getDisplayPoint(snapStation);
            finalWorldX = sp.x;
            finalWorldY = sp.y;
          } else {
            const excludeIds =
              drawAnchorStationId && drawPendingWaypoints.length === 0 ? new Set([drawAnchorStationId]) : undefined;
            const snapped = snapWorldPointRelativeTo(rawWorld, lastRefPoint ? [lastRefPoint] : [], false, {
              mode: 'draw',
              excludeStationIds: excludeIds,
              prevAnchorPoint: resolveDrawPrevAnchorPoint(drawAnchorStationId)
            });
            finalWorldX = snapped.x;
            finalWorldY = snapped.y;
            alignResult = snapped;
          }

          aim.aimedScreen = aimedScreen;
          aim.aimedWorld = { x: finalWorldX, y: finalWorldY };
          aim.snapStationId = snapStation?.id || null;

          if (anchorSt && drawingPreviewLineRef.current) {
            const anchorPt = getDisplayPoint(anchorSt);
            const wpCoords = drawPendingWaypoints.flatMap((wp) => {
              const p = getWaypointDisplayPoint(wp);
              return [p.x, p.y];
            });
            const nextPts = [anchorPt.x, anchorPt.y, ...wpCoords, finalWorldX, finalWorldY];
            drawingPointsRef.current = nextPts;
            drawingPreviewLineRef.current.points(nextPts);
            drawingPreviewLineRef.current.visible(true);
          }
          updateImperativeGuides(alignResult);

          const lineColor = (currentLineId && lineById.get(currentLineId)?.color) || LINE_COLORS[0];
          const displayScreen = worldToScreenPoint({ x: finalWorldX, y: finalWorldY });
          renderTouchAimDom(finger, displayScreen, lineColor, Boolean(snapStation));
          return;
        }
      }
    }

    if (points.length === 1 && pendingSectionDragRef.current && activeTool === 'select' && !readOnly) {
      const pending = pendingSectionDragRef.current;
      const pointer = points[0];
      if (Math.hypot(pointer.x - pending.downPointer.x, pointer.y - pending.downPointer.y) >= 8) {
        beginOrMovePendingSectionWaypoint(stage, pointer, false);
        return;
      }
    }

    const next = gesture.move(
      points,
      isAmapMode ? { x: 0, y: 0, scale: 1 } : { ...stage.position(), scale: stage.scaleX() },
      activeTool === 'pan'
    );
    if (!next) return;
    startCanvasInteraction();
    if (isAmapMode && amapRef.current) {
      const map = amapRef.current;
      const center =
        points.length > 1
          ? { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 }
          : null;
      const anchor = center
        ? getLngLatFromContainerPoint({
            x: (center.x - next.x) / next.scale,
            y: (center.y - next.y) / next.scale
          })
        : null;
      if (next.scale !== 1) {
        const zoom = Math.max(3, Math.min(20, map.getZoom() + Math.log2(next.scale)));
        map.setZoom(zoom, true, 0);
      }
      const pixel = anchor ? map.lngLatToContainer([anchor.lng, anchor.lat]) : null;
      if (center && pixel) map.panBy?.(center.x - pixel.x, center.y - pixel.y, 0);
      else map.panBy?.(next.x, next.y, 0);
      return;
    }
    stage.scale({ x: next.scale, y: next.scale });
    stage.position({ x: next.x, y: next.y });
    if (!interactionSnapshotActiveRef.current) {
      syncZoomElementSizesRef.current(next.scale);
    }
    stage.batchDraw();
  };

  const handleTouchEnd = (e: any) => {
    e.evt.preventDefault();
    clearLongPress();
    const remaining = readTouchPoints(e);
    const activeAim = !remaining.length && touchAimStateRef.current?.active ? { ...touchAimStateRef.current } : null;
    if (!remaining.length) {
      hideTouchAim();
      clearImperativeGuides();
      if (drawSnapStationIdRef.current !== null) {
        drawSnapStationIdRef.current = null;
        setDrawSnapStationId(null);
      }
    }
    touchTapAllowedRef.current = touchGestureRef.current.end(remaining);
    if (remaining.length) return;

    if (activeAim && !readOnly) {
      if (terrainEditMode && terrainTool !== 'select' && terrainTool !== 'label') {
        if (
          (terrainTool === 'waterArea' || terrainTool === 'zone' || terrainTool === 'road') &&
          terrainDraftPoints.length >= 3
        ) {
          const first = terrainDraftPoints[0];
          const closeDistWorld = 18 / Math.max(0.25, scale);
          if (Math.hypot(activeAim.aimedWorld.x - first.x, activeAim.aimedWorld.y - first.y) <= closeDistWorld) {
            finishTerrainDraft(true);
            setTerrainSnap(null);
            setIsDragging(false);
            scheduleCanvasInteractionEnd(80);
            return;
          }
        }
        const pt = {
          x: Math.round(activeAim.aimedWorld.x * 10) / 10,
          y: Math.round(activeAim.aimedWorld.y * 10) / 10
        };
        setTerrainDraftPoints((prev) => [...prev, pt]);
        setTerrainSnap(null);
      } else if (activeTool === 'draw') {
        if (activeAim.snapStationId) {
          const st = stationById.get(activeAim.snapStationId);
          if (st) handleStationClickInDrawMode(st);
        } else if (drawAnchorStationId && drawWaypointSubmode) {
          const lngLat = getLngLatFromContainerPoint(activeAim.aimedScreen) || {};
          setDrawPendingWaypoints((prev) => [
            ...prev,
            { x: activeAim.aimedWorld.x, y: activeAim.aimedWorld.y, ...lngLat }
          ]);
        } else {
          placeNewStationInDrawMode(activeAim.aimedWorld, activeAim.aimedScreen);
        }
      }
      setIsDragging(false);
      scheduleCanvasInteractionEnd(80);
      return;
    }

    if (pendingSectionDragRef.current) {
      if (pendingSectionDragRef.current.insertedWaypointIndex !== null) {
        const secId = pendingSectionDragRef.current.sectionId;
        const idx = pendingSectionDragRef.current.insertedWaypointIndex;
        commitWaypointDrag();
        setSelectedWaypoint({ sectionId: secId, waypointIndex: idx });
      }
      pendingSectionDragRef.current = null;
    }
    setIsDragging(false);
    scheduleCanvasInteractionEnd(120);
    if (touchTapAllowedRef.current && e.target === stageRef.current) {
      handleBlankStageClick(e);
    }
  };

  const handleTouchCancel = () => {
    clearLongPress();
    hideTouchAim();
    touchGestureRef.current.cancel();
    touchTapAllowedRef.current = false;
    pendingSectionDragRef.current = null;
    if (tempDragWaypointRef.current) tempDragWaypointRef.current.visible(false);
    stageRef.current?.find('.touch-edit-node').forEach((node: any) => node.stopDrag());
    setIsDragging(false);
    setIsDraggingNode(false);
    clearImperativeGuides();
    scheduleCanvasInteractionEnd(0);
  };

  const handleMouseDown = (e: any) => {
    const stage = e.target.getStage();
    if (!stage) return;
    const pointer = stage.getPointerPosition();
    if (!pointer) return;
    const button = e.evt?.button ?? 0;

    closeAllFloatingMenus();

    if (button === 1 || (button === 0 && isSpaceHeldRef.current)) {
      e.evt?.preventDefault?.();
      isMiddlePanningRef.current = true;
      setIsDragging(true);
      lastPointerPositionRef.current = pointer;
      setMouseDownPosition(pointer);
      if (!isAmapMode) startCanvasInteraction();
      return;
    }

    if (button !== 0) return;

    if (e.target === stage) {
      setMouseDownPosition(pointer);
      lastPointerPositionRef.current = pointer;
      if (activeTool === 'pan') {
        setIsDragging(true);
        if (!isAmapMode) startCanvasInteraction();
      } else if (!terrainEditMode && !referenceBgCalibrating && activeTool === 'select' && !readOnly) {
        const worldPos = getPointerWorldPosition(stage, pointer);
        setMarqueeWorldRect({
          x1: worldPos.x,
          y1: worldPos.y,
          x2: worldPos.x,
          y2: worldPos.y,
          additive: Boolean(e.evt?.shiftKey)
        });
      }
    }
  };

  const handleMouseMove = (e: any) => {
    const stage = e.target.getStage();
    if (!stage) return;
    const pointer = stage.getPointerPosition();
    if (!pointer) return;

    if (isDragging && (activeTool === 'pan' || isMiddlePanningRef.current || isSpaceHeldRef.current)) {
      const last = lastPointerPositionRef.current;
      const dx = pointer.x - last.x;
      const dy = pointer.y - last.y;
      lastPointerPositionRef.current = pointer;

      if (isAmapMode && amapRef.current) {
        amapRef.current.panBy?.(dx, dy);
        return;
      }
      const current = stage.position();
      stage.position({ x: current.x + dx, y: current.y + dy });
      stage.batchDraw();
      return;
    }

    if (pendingTransferFromId && !readOnly) {
      setTransferHoverWorld(getPointerWorldPosition(stage, pointer));
    }

    // 选择模式按住区间线条拖出 360° 途经点（全程命令式 60fps 零全树重渲，松手才提交）
    if (pendingSectionDragRef.current && activeTool === 'select' && !readOnly) {
      const pending = pendingSectionDragRef.current;
      const distPx = Math.hypot(pointer.x - pending.downPointer.x, pointer.y - pending.downPointer.y);
      if (distPx >= 4) {
        beginOrMovePendingSectionWaypoint(stage, pointer, Boolean(e.evt?.altKey));
        return;
      }
    }

    if (terrainEditMode && terrainTool !== 'select' && terrainTool !== 'label') {
      const worldPos = getPointerWorldPosition(stage, pointer);
      if (
        (terrainTool === 'waterArea' || terrainTool === 'zone' || terrainTool === 'road') &&
        terrainDraftPoints.length >= 3
      ) {
        const first = terrainDraftPoints[0];
        const closeDistWorld = 18 / Math.max(0.25, scale);
        if (Math.hypot(worldPos.x - first.x, worldPos.y - first.y) <= closeDistWorld) {
          setTerrainHoverWorld({ x: first.x, y: first.y });
          setTerrainSnap(null);
          return;
        }
      }
      const snapped = snapTerrainDrawPoint({
        rawPoint: worldPos,
        lightCity,
        tool: terrainTool,
        viewportScale: scale,
        altKey: Boolean(e.evt?.altKey)
      });
      setTerrainHoverWorld({ x: snapped.x, y: snapped.y });
      setTerrainSnap(snapped.snapped ? snapped : null);
    }

    if (marqueeWorldRect && activeTool === 'select' && !terrainEditMode) {
      const worldPos = getPointerWorldPosition(stage, pointer);
      setMarqueeWorldRect((prev) => (prev ? { ...prev, x2: worldPos.x, y2: worldPos.y } : null));
    }
  };

  const handleBlankStageClick = (e: any) => {
    if (readOnly) {
      if (onReadOnlyStageClick) {
        const stage = e.target.getStage();
        const pointer = stage?.getPointerPosition();
        if (stage && pointer) {
          const rawWorld = getPointerWorldPosition(stage, pointer);
          const ll = isAmapMode ? getLngLatFromContainerPoint(pointer) : null;
          onReadOnlyStageClick({
            x: Math.round(rawWorld.x * 10) / 10,
            y: Math.round(rawWorld.y * 10) / 10,
            ...(ll ? { lng: ll.lng, lat: ll.lat } : {})
          });
        }
      }
      return;
    }
    const stage = e.target.getStage();
    if (!stage) return;
    const pointer = stage.getPointerPosition();
    if (!pointer) return;

    if (terrainEditMode) {
      if (terrainLabelDraft) {
        commitTerrainLabelDraft();
        return;
      }
      const rawWorld = getPointerWorldPosition(stage, pointer);
      const rawPt = { x: Math.round(rawWorld.x * 10) / 10, y: Math.round(rawWorld.y * 10) / 10 };

      if (terrainTool === 'select') {
        setSelectedTerrainFeatureId(null);
        return;
      }

      if (terrainTool === 'label') {
        setTerrainLabelDraft({
          x: rawPt.x,
          y: rawPt.y,
          value: terrainLabelSubKind === 'water' ? '清澜江' : terrainLabelSubKind === 'district' ? '中心城区' : '科创片区'
        });
        return;
      }

      // 若在闭合多边形/环路绘制中点回首个顶点附近，优先自动闭合完成
      if (
        (terrainTool === 'waterArea' || terrainTool === 'zone' || terrainTool === 'road') &&
        terrainDraftPoints.length >= 3
      ) {
        const first = terrainDraftPoints[0];
        const closeDistWorld = 18 / Math.max(0.25, scale);
        if (Math.hypot(rawWorld.x - first.x, rawWorld.y - first.y) <= closeDistWorld) {
          finishTerrainDraft(true);
          setTerrainSnap(null);
          return;
        }
      }

      const snapped = snapTerrainDrawPoint({
        rawPoint: rawWorld,
        lightCity,
        tool: terrainTool,
        viewportScale: scale,
        altKey: Boolean(e.evt?.altKey)
      });
      const pt = { x: snapped.x, y: snapped.y };
      setTerrainDraftPoints((prev) => [...prev, pt]);
      return;
    }

    if (activeTool === 'select') {
      commitInlineRenameIfNeeded();
      setSelectedStationIds(new Set());
      setSelectedSectionId(null);
      setSelectedWaypoint(null);
      setArcEditorWaypoint(null);
      return;
    }

    if (activeTool === 'draw') {
      const rawWorld = getPointerWorldPosition(stage, pointer);
      const placingWaypoint = Boolean(drawAnchorStationId && (e.evt?.shiftKey || drawWaypointSubmode));

      // 若处于磁吸捕获站点圈内（16px），直接走站点起笔/连入逻辑，彻底避免在既有站边缘误建重叠站点
      if (!placingWaypoint) {
        const capturedStation = findNearestStationInDrawCapture(rawWorld, Boolean(e.evt?.altKey));
        if (capturedStation) {
          handleStationClickInDrawMode(capturedStation);
          return;
        }
      }

      const anchorSt = drawAnchorStationId ? stationById.get(drawAnchorStationId) : null;
      const lastRefPoint =
        drawPendingWaypoints.length > 0
          ? getWaypointDisplayPoint(drawPendingWaypoints[drawPendingWaypoints.length - 1])
          : anchorSt
            ? getDisplayPoint(anchorSt)
            : null;
      const excludeIds =
        drawAnchorStationId && drawPendingWaypoints.length === 0 ? new Set([drawAnchorStationId]) : undefined;
      const snapped = snapWorldPointRelativeTo(
        rawWorld,
        lastRefPoint ? [lastRefPoint] : [],
        Boolean(e.evt?.altKey),
        {
          mode: 'draw',
          excludeStationIds: excludeIds,
          prevAnchorPoint: resolveDrawPrevAnchorPoint(drawAnchorStationId)
        }
      );

      if (placingWaypoint) {
        const lngLat = getLngLatFromContainerPoint(pointer) || {};
        setDrawPendingWaypoints((prev) => [...prev, { x: snapped.x, y: snapped.y, ...lngLat }]);
        return;
      }

      placeNewStationInDrawMode({ x: snapped.x, y: snapped.y }, pointer);
    }
  };

  const handleMouseUp = (e?: any) => {
    const stage = stageRef.current;
    let isClick = false;
    if (mouseDownPosition && e?.target?.getStage) {
      const pointer = e.target.getStage().getPointerPosition();
      if (pointer) {
        if (Math.abs(pointer.x - mouseDownPosition.x) < 4 && Math.abs(pointer.y - mouseDownPosition.y) < 4) {
          isClick = true;
        }
      }
    }

    const wasPanDrag = isMiddlePanningRef.current || (isDragging && activeTool === 'pan');
    isMiddlePanningRef.current = false;
    setIsDragging(false);
    setMouseDownPosition(null);

    if (pendingSectionDragRef.current) {
      const pending = pendingSectionDragRef.current;
      pendingSectionDragRef.current = null;
      if (pending.insertedWaypointIndex !== null) {
        commitWaypointDrag();
        setSelectedWaypoint({ sectionId: pending.sectionId, waypointIndex: pending.insertedWaypointIndex });
        setSelectedSectionId(pending.sectionId);
      } else {
        commitInlineRenameIfNeeded();
        setSelectedSectionId(pending.sectionId);
        setSelectedStationIds(new Set());
        setSelectedWaypoint(null);
        setArcEditorWaypoint(null);
        onSelectLine?.(pending.lineId);
      }
      return;
    }

    if (marqueeWorldRect) {
      const rect = marqueeWorldRect;
      setMarqueeWorldRect(null);
      const minX = Math.min(rect.x1, rect.x2);
      const maxX = Math.max(rect.x1, rect.x2);
      const minY = Math.min(rect.y1, rect.y2);
      const maxY = Math.max(rect.y1, rect.y2);
      if (maxX - minX > 4 || maxY - minY > 4) {
        const hits = new Set<string>(rect.additive ? selectedStationIds : []);
        stations.forEach((st) => {
          const p = getDisplayPoint(st);
          if (p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) {
            hits.add(st.id);
          }
        });
        setSelectedStationIds(hits);
        setSelectedWaypoint(null);
        setArcEditorWaypoint(null);
        return;
      }
    }

    if (!isAmapMode && stage && wasPanDrag) {
      const pos = stage.position();
      const sx = stage.scaleX();
      if (Math.abs(pos.x - position.x) > 0.5 || Math.abs(pos.y - position.y) > 0.5) {
        setPosition({ x: pos.x, y: pos.y });
      }
      if (Math.abs(sx - scale) > 0.001) {
        setScale(sx);
      }
      scheduleCanvasInteractionEnd(0);
      return;
    }

    const isLeftClick = e?.evt && (e.evt.button === 0 || e.evt.button === undefined);
    if (isClick && isLeftClick && e.target === stage && !wasPanDrag) {
      handleBlankStageClick(e);
    }
  };

  // ==================== 视图缩放/定位控制 ====================

  const applyCanvasViewport = (nextScale: number, nextPosition: { x: number; y: number }) => {
    if (canvasInteractionEndTimerRef.current !== null) {
      window.clearTimeout(canvasInteractionEndTimerRef.current);
      canvasInteractionEndTimerRef.current = null;
    }
    const stage = stageRef.current;
    const committed = committedViewportRef.current;
    const scaleChanged = Math.abs(nextScale - committed.scale) > 0.0001;
    const posChanged = Math.abs(nextPosition.x - committed.x) > 0.5 || Math.abs(nextPosition.y - committed.y) > 0.5;
    const viewportChanged = scaleChanged || posChanged;

    if (stage) {
      if (viewportChanged && useFastInteractionProxy && !isAmapMode && !terrainEditMode && !isDraggingNode) {
        captureInteractionSnapshot();
        if (interactionSnapshotActiveRef.current) {
          pendingProxyReleaseAfterCommitRef.current = true;
        }
      }
      stage.scale({ x: nextScale, y: nextScale });
      stage.position(nextPosition);
      if (!interactionSnapshotActiveRef.current) {
        syncZoomElementSizesRef.current(nextScale);
      }
      stage.batchDraw();
    }
    setScale(nextScale);
    setPosition(nextPosition);
    if (pendingProxyReleaseAfterCommitRef.current) {
      setIsMapInteracting(false);
    } else {
      scheduleCanvasInteractionEnd(0);
    }
  };

  const resetView = () => {
    if (isAmapMode && amapRef.current) {
      const amapOptions = mapSettings.baseMap.amap || DEFAULT_AMAP_SETTINGS;
      amapRef.current.setZoomAndCenter?.(amapOptions.zoom, amapOptions.center);
      return;
    }
    if (stations.length === 0 && isLightCityMode && lightCity && lightCity.features.length > 0) {
      fitView(24, 1);
      return;
    }
    applyCanvasViewport(1, { x: 0, y: 0 });
  };

  const setCanvasZoom = (requested: number) => {
    const stage = stageRef.current;
    const next = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, requested));
    if (!stage) {
      setScale(next);
      return;
    }
    const old = stage.scaleX();
    const center = { x: stage.width() / 2, y: stage.height() / 2 };
    const pos = stage.position();
    applyCanvasViewport(next, {
      x: center.x - ((center.x - pos.x) * next) / old,
      y: center.y - ((center.y - pos.y) * next) / old
    });
  };

  const zoomIn = () => {
    if (isAmapMode && amapRef.current) {
      amapRef.current.setZoom?.(Math.min(20, (amapRef.current.getZoom?.() || 11) + 1));
      return;
    }
    setCanvasZoom((stageRef.current?.scaleX() || scale) * 1.2);
  };

  const zoomOut = () => {
    if (isAmapMode && amapRef.current) {
      amapRef.current.setZoom?.(Math.max(3, (amapRef.current.getZoom?.() || 11) - 1));
      return;
    }
    setCanvasZoom((stageRef.current?.scaleX() || scale) / 1.2);
  };

  const setZoomPercent = (percent: number) => {
    setCanvasZoom(Math.max(0.1, Math.min(5, percent / 100)));
  };

  const fitView = (extraPadding = 0, maxZoomCap = 1.15) => {
    if (stations.length === 0) {
      const fallbackBounds =
        !isAmapMode && canvasBackgroundImage
          ? {
              minX: canvasBackgroundImage.x,
              minY: canvasBackgroundImage.y,
              width: canvasBackgroundImage.width,
              height: canvasBackgroundImage.height
            }
          : !isAmapMode && isLightCityMode && lightCity && lightCity.features.length > 0
            ? getLightCityWorldBounds(lightCity)
            : null;
      if (fallbackBounds && stageSize.width > 0 && stageSize.height > 0) {
        const padX = isCompact ? 28 : 36;
        const padTop = (isCompact ? 108 : 42) + extraPadding * 0.5;
        const padBottom = (isCompact ? 128 : 42) + extraPadding * 0.5;
        const sx = Math.max(40, stageSize.width - padX * 2) / Math.max(fallbackBounds.width, 1);
        const sy = Math.max(40, stageSize.height - padTop - padBottom) / Math.max(fallbackBounds.height, 1);
        const nextScale = Math.max(ZOOM_MIN, Math.min(sx, sy, maxZoomCap));
        applyCanvasViewport(nextScale, {
          x: (stageSize.width - fallbackBounds.width * nextScale) / 2 - fallbackBounds.minX * nextScale,
          y: padTop + (stageSize.height - padTop - padBottom - fallbackBounds.height * nextScale) / 2 - fallbackBounds.minY * nextScale
        });
      }
      return;
    }
    if (isAmapMode && amapRef.current) {
      const lngLatStations = stations.filter(
        (station) => typeof station.lng === 'number' && typeof station.lat === 'number'
      );
      if (lngLatStations.length) {
        const sw: [number, number] = [
          Math.min(...lngLatStations.map((station) => station.lng!)),
          Math.min(...lngLatStations.map((station) => station.lat!))
        ];
        const ne: [number, number] = [
          Math.max(...lngLatStations.map((station) => station.lng!)),
          Math.max(...lngLatStations.map((station) => station.lat!))
        ];
        const bounds = new GeoBounds(sw, ne);
        amapRef.current.setBounds?.(bounds, false, [80, 80, 80, 80]);
      }
      return;
    }

    const minX = Math.min(...stations.map((s) => s.x));
    const minY = Math.min(...stations.map((s) => s.y));
    const maxX = Math.max(...stations.map((s) => s.x));
    const maxY = Math.max(...stations.map((s) => s.y));

    const contentWidth = maxX - minX;
    const contentHeight = maxY - minY;
    const stageWidth = stageSize.width;
    const stageHeight = stageSize.height;

    const paddingX = isCompact ? 64 : 50;
    const paddingTop = (isCompact ? 132 : 50) + extraPadding;
    const paddingBottom = (isCompact ? 156 : 50) + extraPadding / 2;
    const scaleX = Math.max(40, stageWidth - paddingX * 2) / Math.max(contentWidth, 1);
    const scaleY = Math.max(40, stageHeight - paddingTop - paddingBottom) / Math.max(contentHeight, 1);
    const newScale = Math.max(ZOOM_MIN, Math.min(scaleX, scaleY, maxZoomCap));

    applyCanvasViewport(newScale, {
      x: (stageWidth - contentWidth * newScale) / 2 - minX * newScale,
      y: paddingTop + (stageHeight - paddingTop - paddingBottom - contentHeight * newScale) / 2 - minY * newScale
    });
  };

  const initialFitRef = useRef(fitOnMount);
  const lastFittedDocKeyRef = useRef<string | null>(fitOnMount ? null : documentKey);
  const initialFitViewRef = useRef(fitView);
  initialFitViewRef.current = fitView;
  useEffect(() => {
    if (fitOnMount && documentKey !== lastFittedDocKeyRef.current) {
      initialFitRef.current = true;
    }
  }, [documentKey, fitOnMount]);
  useEffect(() => {
    if (
      initialFitRef.current &&
      !isDocumentLoading &&
      stageSize.width > 0 &&
      stageSize.height > 0 &&
      Math.abs(stageSize.width - (containerRef.current?.clientWidth || stageSize.width)) < 2
    ) {
      initialFitRef.current = false;
      lastFittedDocKeyRef.current = documentKey;
      if (!isAmapMode && (stations.length > 0 || (isLightCityMode && (lightCity?.features.length || 0) > 0))) {
        initialFitViewRef.current(stations.length > 0 ? 72 : 24, 1);
      }
    }
  }, [documentKey, isAmapMode, isDocumentLoading, isLightCityMode, lightCity, stageSize.width, stageSize.height, stations.length]);

  const lastAutoFramedLightCityKeyRef = useRef<string>('');
  useEffect(() => {
    if (isAmapMode || isDocumentLoading || stations.length > 0) return;
    if (!isLightCityMode || !lightCity || !lightCity.features.length) {
      lastAutoFramedLightCityKeyRef.current = '';
      return;
    }
    if (stageSize.width <= 0 || stageSize.height <= 0) return;
    const lcKey = `${documentKey}_${lightCity.archetype}_${lightCity.seed}`;
    if (lastAutoFramedLightCityKeyRef.current === lcKey) return;
    lastAutoFramedLightCityKeyRef.current = lcKey;
    initialFitViewRef.current(24, 1);
  }, [documentKey, isAmapMode, isDocumentLoading, isLightCityMode, lightCity, stageSize.width, stageSize.height, stations.length]);

  const centerOnStation = (stationId: string, pulseHighlight = false) => {
    const st = stationById.get(stationId);
    if (!st) return;
    if (pulseHighlight) {
      setHighlightedStationId(stationId);
      window.setTimeout(() => {
        setHighlightedStationId((cur) => (cur === stationId ? null : cur));
      }, 2200);
    }
    if (isAmapMode && amapRef.current) {
      if (typeof st.lng === 'number' && typeof st.lat === 'number') {
        amapRef.current.setCenter?.([st.lng, st.lat]);
      }
      return;
    }
    const targetScale = Math.max(scale, 1);
    const p = getDisplayPoint(st);
    applyCanvasViewport(targetScale, {
      x: stageSize.width / 2 - p.x * targetScale,
      y: stageSize.height / 2 - p.y * targetScale
    });
  };

  const viewDispatchRef = useRef<(a: AppAction) => void>(() => {});
  viewDispatchRef.current = (a: AppAction) => {
    switch (a.type) {
      case 'zoom':
        setZoomPercent(a.value * 100);
        break;
      case 'zoom_in':
        zoomIn();
        break;
      case 'zoom_out':
        zoomOut();
        break;
      case 'fit':
        fitView();
        break;
      case 'reset':
        resetView();
        break;
      case 'center':
        centerOnStation(a.stationId, true);
        break;
      case 'toggle_search':
        setSearchOpen((v) => !v);
        break;
      case 'open_route_planner':
        setSearchOpen(false);
        setRoutePlannerOpen(true);
        break;
      case 'toggle_route_planner':
        setSearchOpen(false);
        setRoutePlannerOpen((v) => {
          if (v) setRoutePickTarget(null);
          return !v;
        });
        break;
      case 'open_guide':
        setOnboardingState({ open: true, view: 'cheatsheet' });
        break;
      default:
        break;
    }
  };
  useEffect(() => {
    if (viewCommand) viewDispatchRef.current(viewCommand.action);
  }, [viewCommand]);

  // 切换文档时自动重置路线规划起终点，避免跨图残留
  useEffect(() => {
    setRoutePlannerOpen(false);
    setRouteFromStationId(null);
    setRouteToStationId(null);
    setRoutePickTarget(null);
    setSelectedRouteOptionIndex(0);
    setRouteIncludePlanned(false);
    setPendingTransferFromId(null);
    setTransferHoverWorld(null);
    setEditingTransferLink(null);
  }, [documentKey]);

  // 站点被删或转为分岔点时自动清理无效起终点
  useEffect(() => {
    if (routeFromStationId) {
      const st = stationById.get(routeFromStationId);
      if (!st || isJunctionStation(st)) setRouteFromStationId(null);
    }
    if (routeToStationId) {
      const st = stationById.get(routeToStationId);
      if (!st || isJunctionStation(st)) setRouteToStationId(null);
    }
  }, [routeFromStationId, routeToStationId, stationById]);

  const networkTrackBuildStates = useMemo(
    () => inspectNetworkTrackBuildStates(lines, sections),
    [lines, sections]
  );
  const hasMixedTrackBuildStates =
    networkTrackBuildStates.hasOperating &&
    (networkTrackBuildStates.hasUnderConstruction || networkTrackBuildStates.hasPlanned);
  const effectiveIncludePlanned = routeIncludePlanned || !networkTrackBuildStates.hasOperating;

  const routePlanResult = useMemo(() => {
    if (!routePlannerOpen || !routeFromStationId || !routeToStationId) return null;
    return planTransitRoutes({
      lines,
      stations,
      sections,
      mapSettings,
      proOps,
      fromStationId: routeFromStationId,
      toStationId: routeToStationId,
      includePlanned: effectiveIncludePlanned
    });
  }, [
    routePlannerOpen,
    routeFromStationId,
    routeToStationId,
    lines,
    stations,
    sections,
    mapSettings,
    proOps,
    effectiveIncludePlanned
  ]);

  const activeRouteOption: RouteOption | null = useMemo(() => {
    if (!routePlannerOpen || !routePlanResult || routePlanResult.status !== 'ok' || !routePlanResult.options.length) {
      return null;
    }
    return routePlanResult.options[Math.min(selectedRouteOptionIndex, routePlanResult.options.length - 1)];
  }, [routePlannerOpen, routePlanResult, selectedRouteOptionIndex]);

  const fitRouteView = useCallback(
    (option: RouteOption | null) => {
      if (!option) return;
      const routeStations = Array.from(option.stationIdSet)
        .map((id) => stationById.get(id))
        .filter((s): s is Station => Boolean(s));
      if (!routeStations.length) return;

      if (isAmapMode && amapRef.current) {
        const geo = routeStations.filter(
          (s) => typeof s.lng === 'number' && Number.isFinite(s.lng) && typeof s.lat === 'number' && Number.isFinite(s.lat)
        );
        if (geo.length === 1) {
          amapRef.current.setCenter?.([geo[0].lng!, geo[0].lat!]);
        } else if (geo.length > 1) {
          const sw: [number, number] = [
            Math.min(...geo.map((s) => s.lng!)),
            Math.min(...geo.map((s) => s.lat!))
          ];
          const ne: [number, number] = [
            Math.max(...geo.map((s) => s.lng!)),
            Math.max(...geo.map((s) => s.lat!))
          ];
          const leftPad = isCompact ? 60 : 370;
          amapRef.current.setBounds?.(new GeoBounds(sw, ne), false, [80, 80, 80, leftPad]);
        }
        return;
      }

      const minX = Math.min(...routeStations.map((s) => s.x));
      const maxX = Math.max(...routeStations.map((s) => s.x));
      const minY = Math.min(...routeStations.map((s) => s.y));
      const maxY = Math.max(...routeStations.map((s) => s.y));
      const padLeft = isCompact ? 48 : 368;
      const padRight = isCompact ? 48 : 72;
      const padTop = isCompact ? 96 : 86;
      const padBottom = isCompact ? Math.round(stageSize.height * 0.48) : 96;
      const availW = Math.max(120, stageSize.width - padLeft - padRight);
      const availH = Math.max(120, stageSize.height - padTop - padBottom);
      const contentW = Math.max(60, maxX - minX);
      const contentH = Math.max(60, maxY - minY);
      const nextScale = Math.max(ZOOM_MIN, Math.min(availW / contentW, availH / contentH, 1.55));
      applyCanvasViewport(nextScale, {
        x: padLeft + (availW - (maxX - minX) * nextScale) / 2 - minX * nextScale,
        y: padTop + (availH - (maxY - minY) * nextScale) / 2 - minY * nextScale
      });
    },
    [amapRef, applyCanvasViewport, isAmapMode, isCompact, stageSize.height, stageSize.width, stationById]
  );

  // 每次算出新路径或切换备选方案时，自动柔和把整条推荐路径框进右侧可视视野
  const lastFittedRouteKeyRef = useRef<string>('');
  useEffect(() => {
    if (!activeRouteOption) {
      lastFittedRouteKeyRef.current = '';
      return;
    }
    const key = `${routeFromStationId}->${routeToStationId}:${activeRouteOption.id}`;
    if (lastFittedRouteKeyRef.current === key) return;
    lastFittedRouteKeyRef.current = key;
    fitRouteView(activeRouteOption);
  }, [activeRouteOption, fitRouteView, routeFromStationId, routeToStationId]);

  const handleSetRouteOrigin = useCallback((stationId: string) => {
    setSearchOpen(false);
    setRoutePlannerOpen(true);
    setRoutePickTarget(null);
    setSelectedRouteOptionIndex(0);
    setRouteIncludePlanned(false);
    setRouteFromStationId(stationId);
  }, []);

  const handleSetRouteDestination = useCallback((stationId: string) => {
    setSearchOpen(false);
    setRoutePlannerOpen(true);
    setRoutePickTarget(null);
    setSelectedRouteOptionIndex(0);
    setRouteIncludePlanned(false);
    setRouteToStationId(stationId);
  }, []);

  const handleSwapRouteStations = useCallback(() => {
    setSelectedRouteOptionIndex(0);
    setRouteFromStationId(routeToStationId);
    setRouteToStationId(routeFromStationId);
  }, [routeFromStationId, routeToStationId]);

  // ==================== 站点点击 / 双击 / 右键 / 背景设置 ====================

  const handleStationClick = (station: Station, e?: any) => {
    if (pendingTransferFromId && !readOnly && !isJunctionStation(station)) {
      e?.evt?.preventDefault?.();
      if (station.id === pendingTransferFromId) {
        message.info?.(isEn ? 'Select a different station to link' : '请选择另一座不同的车站建立站外换乘');
        return;
      }
      handleCreateTransferLink(pendingTransferFromId, station.id);
      setPendingTransferFromId(null);
      setTransferHoverWorld(null);
      return;
    }
    if (routePickTarget && !isJunctionStation(station)) {
      e?.evt?.preventDefault?.();
      if (routePickTarget === 'from') {
        handleSetRouteOrigin(station.id);
      } else {
        handleSetRouteDestination(station.id);
      }
      return;
    }
    if (readOnly) {
      if (isJunctionStation(station)) return;
      if (onReadOnlyStationClick) {
        onReadOnlyStationClick(station);
        return;
      }
      setStationInfoModal({
        visible: true,
        station,
        note: station.note || '',
        badges: normalizeStationBadges(station.badges),
        subName: station.subName || '',
        status: station.status || 'operating'
      });
      return;
    }
    if (e?.evt && e.evt.button !== undefined && e.evt.button !== 0) return;

    if (activeTool === 'draw') {
      handleStationClickInDrawMode(station);
      return;
    }

    if (activeTool === 'select') {
      commitInlineRenameIfNeeded();
      setSelectedWaypoint(null);
      setArcEditorWaypoint(null);
      if (e?.evt?.shiftKey) {
        setSelectedStationIds((prev) => {
          const next = new Set(prev);
          if (next.has(station.id)) next.delete(station.id);
          else next.add(station.id);
          return next;
        });
      } else {
        setSelectedStationIds(new Set([station.id]));
      }
    }
  };

  const handleStationDoubleClick = (station: Station, e?: any) => {
    if (readOnly || isJunctionStation(station)) return;
    e?.evt?.preventDefault?.();
    e.cancelBubble = true;
    commitInlineRenameIfNeeded();
    setArcEditorWaypoint(null);
    setInlineRename({ stationId: station.id, value: station.name, originalName: station.name });
  };

  const handleStationRightClick = (e: any, station: Station) => {
    if (readOnly) {
      e?.evt?.preventDefault?.();
      return;
    }
    e.evt.preventDefault();
    e.cancelBubble = true;

    if (activeTool === 'draw' && (drawAnchorStationId || drawPendingWaypoints.length > 0)) {
      liftDrawingPen();
      return;
    }

    const stage = e.target.getStage();
    const pointer = stage?.getPointerPosition?.();
    if (pointer) {
      setArcEditorWaypoint(null);
      setSectionContextMenu((prev) => ({ ...prev, visible: false }));
      setCanvasContextMenu((prev) => ({ ...prev, visible: false }));
      setStationContextMenu({ visible: true, x: pointer.x, y: pointer.y, station });
    }
  };

  const handleStationTap = (station: Station, e: any) => {
    if (pendingTransferFromId && !readOnly && !isJunctionStation(station)) {
      if (touchTapAllowedRef.current) {
        if (station.id === pendingTransferFromId) {
          message.info?.(isEn ? 'Select a different station to link' : '请选择另一座不同的车站建立站外换乘');
          return;
        }
        handleCreateTransferLink(pendingTransferFromId, station.id);
        setPendingTransferFromId(null);
        setTransferHoverWorld(null);
      }
      return;
    }
    if (routePickTarget && !isJunctionStation(station)) {
      if (touchTapAllowedRef.current) {
        if (routePickTarget === 'from') handleSetRouteOrigin(station.id);
        else handleSetRouteDestination(station.id);
      }
      return;
    }
    if (readOnly) {
      if (touchTapAllowedRef.current) handleStationClick(station, e);
      return;
    }
    if (!touchTapAllowedRef.current) return;
    if (activeTool === 'draw') {
      handleStationClickInDrawMode(station);
      return;
    }
    if (activeTool === 'pan') return;
    if (isCompact) {
      commitInlineRenameIfNeeded();
      closeAllFloatingMenus();
      setArcEditorWaypoint(null);
      setSelectedWaypoint(null);
      setSelectedSectionId(null);
      setSelectedStationIds(new Set([station.id]));
      return;
    }
    const pointer = e.target.getStage()?.getPointerPosition();
    if (pointer) {
      setArcEditorWaypoint(null);
      setStationContextMenu({ visible: true, station, x: pointer.x, y: pointer.y });
    }
  };

  const handleSaveStationNote = () => {
    if (!stationInfoModal.station) return;
    onBeginInteraction?.();
    const cleanBadges = normalizeStationBadges(stationInfoModal.badges);
    const cleanSubName = normalizeStationSubName(stationInfoModal.subName);
    const cleanStatus = normalizeBuildStatus(stationInfoModal.status);
    const updatedStation: Station = {
      ...stationInfoModal.station,
      note: stationInfoModal.note,
      badges: cleanBadges.length > 0 ? cleanBadges : undefined,
      subName: cleanSubName,
      status: cleanStatus
    };
    onUpdateStation(updatedStation);
    setStationInfoModal({
      visible: false,
      station: null,
      note: '',
      badges: [],
      subName: '',
      status: 'operating'
    });
    message.success?.(isEn ? 'Station info updated' : '站点信息已更新');
  };

  const handleTranslateStationSubName = async () => {
    const st = stationInfoModal.station;
    if (!st) return;
    if (isGuest) {
      onRequireAuth?.();
      return;
    }
    const raw = st.name.trim();
    if (!raw) return;
    setTranslatingSubName(true);
    try {
      const { english } = await api.translateStation(raw);
      setStationInfoModal((prev) =>
        prev.station?.id === st.id ? { ...prev, subName: english } : prev
      );
    } catch (err: any) {
      message.error?.(err?.message || (isEn ? 'Translation failed' : '翻译失败，请稍后再试'));
    } finally {
      setTranslatingSubName(false);
    }
  };

  const handleUpdateSectionStatus = useCallback(
    (sectionId: string, nextStatus: BuildStatus) => {
      if (!onUpdateSection) return;
      onBeginInteraction?.();
      onUpdateSection(sectionId, { status: nextStatus === 'operating' ? undefined : nextStatus });
      const label =
        nextStatus === 'under-construction'
          ? isEn
            ? 'Under Construction'
            : '在建中'
          : nextStatus === 'planned'
            ? isEn
              ? 'Planned'
              : '规划中'
            : isEn
              ? 'Operating'
              : '运营中';
      message.success?.(isEn ? `Section set to ${label}` : `已将该区间设为「${label}」`);
    },
    [onBeginInteraction, onUpdateSection, isEn]
  );

  const handleTranslateInlineRename = async () => {
    if (!inlineRename) return;
    if (isGuest) {
      onRequireAuth?.();
      return;
    }
    const raw = inlineRename.value.trim();
    if (!raw) return;
    setTranslatingInline(true);
    try {
      const { english } = await api.translateStation(raw);
      setInlineRename((prev) => (prev ? { ...prev, value: english } : null));
    } catch (err: any) {
      message.error?.(err?.message || '翻译失败，请稍后再试');
    } finally {
      setTranslatingInline(false);
    }
  };

  const handleCanvasContextMenu = (e: any) => {
    if (readOnly) {
      e?.evt?.preventDefault?.();
      return;
    }
    e.evt.preventDefault();
    if (terrainEditMode) {
      if (terrainDraftPoints.length > 0) {
        finishTerrainDraft(false);
      }
      return;
    }
    if (activeTool === 'draw' && (drawAnchorStationId || drawPendingWaypoints.length > 0)) {
      liftDrawingPen();
      return;
    }
    const stage = e.target.getStage();
    if (!stage || e.target !== stage) return;
    const pointer = stage.getPointerPosition();
    setArcEditorWaypoint(null);
    closeAllFloatingMenus();
    setCanvasContextMenu({ visible: true, x: pointer?.x || 0, y: pointer?.y || 0 });
  };

  const handleConfirmCanvasColor = () => {
    setCanvasBackgroundColor(canvasColorModal.currentColor);
    setCanvasColorModal((prev) => ({ ...prev, visible: false, showPicker: false }));
    message.success?.('画布颜色已更新');
  };

  const handleImportImage = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      message.warning?.(isEn ? 'Please select an image file' : '请选择图片文件');
      event.target.value = '';
      return;
    }
    if (isAmapMode) {
      message.info?.(
        isEn
          ? 'Reference image overlay is available in Plain Canvas and Light City modes'
          : '地理底图模式下暂不支持叠加参考底图，请切换为纯画布或轻城市底图'
      );
      event.target.value = '';
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      const stage = stageRef.current;
      const curScale = stage?.scaleX?.() || scale || 1;
      const curPos = stage?.position?.() || position || { x: 0, y: 0 };
      const placement = computeReferenceImageWorldPlacement({
        naturalWidth: img.naturalWidth || img.width || 1200,
        naturalHeight: img.naturalHeight || img.height || 800,
        stageWidth: stageSize.width,
        stageHeight: stageSize.height,
        stageScale: curScale,
        stagePosition: curPos
      });
      setCanvasBackgroundImage({
        url: objectUrl,
        image: img,
        ...placement,
        baseWidth: placement.width,
        baseHeight: placement.height,
        scale: 1,
        opacity: 0.8
      });
      setReferenceBgCalibrating(false);
      message.success?.(
        isEn
          ? 'Reference image imported (click Calibrate or right-click to adjust)'
          : '参考底图已导入（可点击「校准参考图」或右键画布微调位置与缩放）'
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      message.error?.(isEn ? 'Failed to load image' : '图片加载失败，请更换图片重试');
    };
    img.src = objectUrl;
    event.target.value = '';
  };

  const handleSetReferenceBgOpacity = (opacity: number) => {
    const safeOpacity = Math.max(0.1, Math.min(1, opacity));
    setCanvasBackgroundImage((prev) => (prev ? { ...prev, opacity: safeOpacity } : null));
  };

  const handleSetReferenceBgScale = (nextScale: number) => {
    setCanvasBackgroundImage((prev) => (prev ? scaleReferenceImageCentered(prev, nextScale) : null));
  };

  const handleResetReferenceBgPlacement = () => {
    setCanvasBackgroundImage((prev) => {
      if (!prev) return null;
      const stage = stageRef.current;
      const curScale = stage?.scaleX?.() || scale || 1;
      const curPos = stage?.position?.() || position || { x: 0, y: 0 };
      const placement = computeReferenceImageWorldPlacement({
        naturalWidth: prev.image.naturalWidth || prev.image.width || prev.baseWidth,
        naturalHeight: prev.image.naturalHeight || prev.image.height || prev.baseHeight,
        stageWidth: stageSize.width,
        stageHeight: stageSize.height,
        stageScale: curScale,
        stagePosition: curPos
      });
      return {
        ...prev,
        ...placement,
        baseWidth: placement.width,
        baseHeight: placement.height,
        scale: 1
      };
    });
  };

  const handleToggleReferenceBgCalibrating = useCallback(() => {
    if (readOnly || isAmapMode || !canvasBackgroundImage) return;
    setReferenceBgCalibrating((prev) => {
      const next = !prev;
      if (next) {
        setTerrainEditMode(false);
        setSelectedStationIds(new Set());
        setSelectedSectionId(null);
        setSelectedWaypoint(null);
        setArcEditorWaypoint(null);
        setPendingTransferFromId(null);
        setEditingTransferLink(null);
      } else {
        message.success?.(isEn ? 'Reference image locked' : '参考底图已锁定');
      }
      return next;
    });
  }, [readOnly, isAmapMode, canvasBackgroundImage, isEn]);

  const handleClearReferenceBgImage = () => {
    setReferenceBgCalibrating(false);
    setCanvasBackgroundImage(null);
  };

  // ==================== 几何预计算与空间网格避让 ====================

  const stylePreset = getCityStylePreset(mapSettings);

  const stationToLines = useMemo(() => {
    const map = new Map<string, LineType[]>();
    lines.forEach((line) => {
      line.stationIds.forEach((id) => {
        const arr = map.get(id);
        if (arr) {
          if (!arr.includes(line)) arr.push(line);
        } else {
          map.set(id, [line]);
        }
      });
    });
    return map;
  }, [lines]);

  const stationLineCounts = useMemo(() => {
    return stations.reduce<Record<string, number>>((result, station) => {
      result[station.id] = stationToLines.get(station.id)?.length || 0;
      return result;
    }, {});
  }, [stations, stationToLines]);

  const tier1StationIds = useMemo(() => {
    const set = new Set<string>();
    const addIfStation = (id: string) => {
      const st = stationById.get(id);
      if (st && !isJunctionStation(st)) set.add(id);
    };
    Object.entries(stationLineCounts).forEach(([id, count]) => {
      if (count >= 2) addIfStation(id);
    });
    lines.forEach((line) => {
      const topo = lineTopologyById.get(line.id);
      if (topo) {
        topo.terminalStationIds.forEach(addIfStation);
      } else if (line.stationIds.length > 0) {
        addIfStation(line.stationIds[0]);
        addIfStation(line.stationIds[line.stationIds.length - 1]);
      }
    });
    return set;
  }, [stationLineCounts, lines, lineTopologyById, stationById]);

  const labelDensity = mapSettings.labelDensity;

  const visualScales = useMemo(() => {
    if (isAmapMode) {
      const liveZoom = amapReady ? amapRef.current?.getZoom?.() : undefined;
      const zoom =
        typeof liveZoom === 'number' && Number.isFinite(liveZoom)
          ? liveZoom
          : mapSettings.baseMap.amap?.zoom || AMAP_REFERENCE_ZOOM;
      return computeAmapVisualScales(labelDensity, zoom);
    }
    return computePlainVisualScales(labelDensity, scale);
  }, [labelDensity, isAmapMode, amapReady, scale, mapRenderTick, mapSettings.baseMap.amap?.zoom, amapRef]);

  const { dotScale, strokeScale, labelScale, pillScale, allowTier1OverlapCull } = visualScales;
  const effectiveScale = labelScale;

  useLayoutEffect(() => {
    const synchronize = (viewportScale: number) => {
      const stage = stageRef.current;
      if (!stage) return;
      const isDiverged = !isAmapMode && Math.abs(viewportScale - scale) >= 1e-4;
      if (!isDiverged && !zoomOverrideActiveRef.current) return;
      zoomOverrideActiveRef.current = isDiverged;
      const dotRatio = isAmapMode ? 1 : liveElementScaleRatio(labelDensity, viewportScale, dotScale, 'dot');
      const labelRatio = isAmapMode ? 1 : liveElementScaleRatio(labelDensity, viewportScale, labelScale, 'label');
      const pillRatio = isAmapMode ? 1 : liveElementScaleRatio(labelDensity, viewportScale, pillScale, 'pill');
      const relLabelRatio = dotRatio > 1e-4 ? labelRatio / dotRatio : 1;
      const elementStrokeScale = isAmapMode ? strokeScale : plainCanvasChannelScale(labelDensity, viewportScale, 'stroke');
      stage.find('.zoom-sized-dot').forEach((node: any) => node.scale({ x: dotRatio, y: dotRatio }));
      stage.find('.zoom-sized-label-rel').forEach((node: any) => node.scale({ x: relLabelRatio, y: relLabelRatio }));
      stage.find('.zoom-sized-pill').forEach((node: any) => node.scale({ x: pillRatio, y: pillRatio }));
      stage.find('.zoom-sized-stroke').forEach((node: any) => {
        const baseW = typeof node.getAttr === 'function' ? node.getAttr('baseStrokeWidth') : undefined;
        const nextW =
          (typeof baseW === 'number' && Number.isFinite(baseW) ? baseW : stylePreset.lineWidth) * elementStrokeScale;
        node.strokeWidth(nextW);
        const baseDash = typeof node.getAttr === 'function' ? node.getAttr('baseDash') : undefined;
        if (Array.isArray(baseDash) && baseDash.length > 0) {
          node.dash(baseDash.map((d: number) => d * elementStrokeScale));
        }
      });
    };
    syncZoomElementSizesRef.current = synchronize;
    if (!interactionSnapshotActiveRef.current) {
      synchronize(stageRef.current?.scaleX() || scale);
    }
  });

  const scaledLineWidth = stylePreset.lineWidth * strokeScale;
  const scaledParallelGap = Math.max(3.8, Math.max(8.8, stylePreset.lineWidth + 4) * strokeScale);
  const scaledNormalStationRadius = stylePreset.normalStationRadius * dotScale;
  const scaledNormalStationStrokeWidth = stylePreset.normalStationStrokeWidth * dotScale;
  const scaledInterchangeRadius = stylePreset.interchangeRadius * dotScale;
  const scaledInterchangeInnerRadius = stylePreset.interchangeInnerRadius * dotScale;
  const scaledInterchangeStrokeWidth = stylePreset.interchangeStrokeWidth * dotScale;
  const scaledWaypointRadius = Math.max(4, 6.2 * dotScale);
  const scaledWaypointStrokeWidth = Math.max(1.4, 2 * dotScale);
  const scaledFontSize = mapSettings.dotLabelStyle.fontSize * labelScale;
  const scaledLineLabelFontSize = stylePreset.lineLabelFontSize * pillScale;
  const scaledLineLabelStrokeWidth = stylePreset.lineLabelStrokeWidth * pillScale;
  const scaledLineLabelPaddingX = stylePreset.lineLabelPaddingX * pillScale;
  const scaledLineLabelPaddingY = stylePreset.lineLabelPaddingY * pillScale;
  const scaledStationLabelMinWidth = 36 * labelScale;
  const scaledStationLabelMinHeight = 20 * labelScale;
  const scaledStationCollisionRadius = Math.max(5, scaledNormalStationRadius + 3 * dotScale);
  const scaledLineCollisionDistance = Math.max(10, scaledLineWidth + 10 * labelScale);
  const scaledLineLabelMinWidth = 48 * pillScale;
  const scaledLineLabelTerminalGap = 12 * pillScale;
  const scaledLineLabelMinDistance = 20 * pillScale;
  const scaledLineLabelSideGap = 7 * pillScale;

  const parallelSceneData = useMemo(() => {
    if (!canvasSceneReady) {
      sectionParallelOffsetRef.current = new Map();
      return {
        segments: [] as Array<{
          section: Section;
          line: LineType;
          start: Station;
          end: Station;
          waypoints: Waypoint[];
          slotIndex: number;
          shiftedFlat: number[];
          renderFlat: number[];
        }>,
        parallelMetaBySectionId: new Map<string, SectionParallelMeta>(),
        stationTrackNudges: new Map<string, { dx: number; dy: number }>()
      };
    }

    const map = amapRef.current;
    const projectWp = (point: Waypoint) => {
      if (isAmapMode && amapReady && map && typeof point.lng === 'number' && typeof point.lat === 'number') {
        const pixel = map.lngLatToContainer?.([point.lng, point.lat]);
        if (pixel) return { x: pixel.x, y: pixel.y };
      }
      return { x: point.x, y: point.y };
    };

    const rawList: Array<{
      section: Section;
      line: LineType;
      start: Station;
      end: Station;
      waypoints: Waypoint[];
      controlPoints: RPoint[];
    }> = [];

    for (let i = 0; i < sections.length; i += 1) {
      const section = sections[i];
      const line = lineById.get(section.lineId);
      const start = stationById.get(section.startStationId);
      const end = stationById.get(section.endStationId);
      if (!line || !start || !end) continue;
      const startPoint = stationDisplayPoints[start.id] || { x: start.x, y: start.y };
      const endPoint = stationDisplayPoints[end.id] || { x: end.x, y: end.y };
      const wps = section.waypoints || [];
      const controlPoints: RPoint[] = [
        { x: startPoint.x, y: startPoint.y },
        ...wps.map((wp) => {
          const p = projectWp(wp);
          return {
            x: p.x,
            y: p.y,
            ...(typeof wp.radius === 'number' ? { radius: wp.radius } : {}),
            ...(wp.mode ? { mode: wp.mode } : {})
          };
        }),
        { x: endPoint.x, y: endPoint.y }
      ];
      rawList.push({
        section,
        line,
        start,
        end,
        waypoints: wps,
        controlPoints
      });
    }

    const layout = computeNetworkParallelLayout({
      sections: rawList.map((item) => ({
        id: item.section.id,
        lineId: item.section.lineId,
        startStationId: item.section.startStationId,
        endStationId: item.section.endStationId,
        points: item.controlPoints,
        parallelOrder: item.section.parallelOrder
      })),
      lineOrderMap,
      gap: scaledParallelGap,
      stationLineCounts
    });

    const offsetMap = new Map<string, number>();
    const prepared = rawList.map((seg) => {
      const meta = layout.bySectionId.get(seg.section.id);
      const directedOffset = meta?.directedOffset || 0;
      const slotIndex = meta?.slotIndex || 0;
      offsetMap.set(seg.section.id, directedOffset);

      const { shiftedFlat, renderFlat } = buildSectionRenderGeometry(
        seg.controlPoints,
        directedOffset,
        lineCornerRadius,
        meta
      );

      return {
        section: seg.section,
        line: seg.line,
        start: seg.start,
        end: seg.end,
        waypoints: seg.waypoints,
        slotIndex,
        shiftedFlat,
        renderFlat
      };
    });

    sectionParallelOffsetRef.current = offsetMap;
    return {
      segments: prepared,
      parallelMetaBySectionId: layout.bySectionId,
      stationTrackNudges: layout.stationTrackNudges
    };
  }, [
    canvasSceneReady,
    sections,
    lineById,
    stationById,
    lineOrderMap,
    stationLineCounts,
    stationDisplayPoints,
    isAmapMode,
    amapReady,
    mapRenderTick,
    lineCornerRadius,
    scaledParallelGap,
    amapRef
  ]);

  const preparedLineSegments = parallelSceneData.segments;
  const parallelMetaBySectionId = parallelSceneData.parallelMetaBySectionId;
  const stationTrackNudges = parallelSceneData.stationTrackNudges;

  const handleReorderParallelSection = useCallback(
    (
      sectionId: string,
      direction: 'swap' | 'prev' | 'next' | 'reset',
      singleSectionOnly = false
    ) => {
      const sec = sectionById.get(sectionId);
      const meta = parallelMetaBySectionId.get(sectionId);
      if (!sec || !meta || meta.totalSlots < 2) return;

      const targetIds = new Set(
        singleSectionOnly ? meta.localGroupSectionIds : meta.corridorSectionIds
      );
      const nextOrder =
        direction === 'reset'
          ? undefined
          : moveLineInParallelOrder(meta.orderedLineIds, sec.lineId, direction);

      if (onApplyGraphTransaction) {
        onApplyGraphTransaction((graph) => ({
          ...graph,
          sections: graph.sections.map((item) =>
            targetIds.has(item.id) ? { ...item, parallelOrder: nextOrder } : item
          )
        }));
      } else if (onUpdateSection) {
        onBeginInteraction?.();
        targetIds.forEach((id) => {
          onUpdateSection(id, { parallelOrder: nextOrder });
        });
      }

      if (nextOrder) {
        const names = nextOrder
          .map((lid) => lineById.get(lid)?.name || lid)
          .join(' → ');
        const axisText = meta.axisHint === 'horizontal' ? '上→下' : '左→右';
        message.success?.(`已更新并行顺序（${axisText}）：${names}`);
      } else {
        message.success?.('已恢复默认并行顺序');
      }
    },
    [
      lineById,
      onApplyGraphTransaction,
      onBeginInteraction,
      onUpdateSection,
      parallelMetaBySectionId,
      sectionById
    ]
  );

  const isDarkCanvas = mapSettings.canvasTheme === 'dark';
  const canvasPalette = CANVAS_THEME_PALETTES[mapSettings.canvasTheme];
  const dotLabelStyle = mapSettings.dotLabelStyle;
  const amapStyle = mapSettings.baseMap.amap?.style || 'normal';
  const isLightAmapRender = isAmapMode && isMapInteracting;
  const isLightRender = isLightAmapRender || (!isAmapMode && isMapInteracting);
  const skipHeavyLayout = isMapInteracting || isDraggingNode;
  const isMutedAmapStyle = isAmapMode && (amapStyle === 'dark' || amapStyle === 'grey');
  const isFreshAmapStyle = isAmapMode && amapStyle === 'fresh';
  const usesDarkLabelSurface = isMutedAmapStyle || (!isFreshAmapStyle && isDarkCanvas);
  const readableLabelText = isMutedAmapStyle
    ? '#ffffff'
    : isFreshAmapStyle
      ? '#0f172a'
      : resolveReadableStationLabelColor(
          dotLabelStyle.color,
          isDarkCanvas,
          '#0f172a',
          canvasPalette.labelText
        );
  const readableLabelShadow = usesDarkLabelSurface
    ? 'rgba(2, 6, 23, 0.94)'
    : 'rgba(255, 255, 255, 0.98)';
  const lineBadgeColors = resolveLineBadgeColors(
    stylePreset.lineLabelFill,
    stylePreset.lineLabelText,
    isMutedAmapStyle || (!isAmapMode && isDarkCanvas)
  );

  const currentLine = currentLineId ? lineById.get(currentLineId) || null : null;
  const suppressShadows = isLightRender || isLargeGraph;

  const getStationColor = (stationId: string) => {
    const passing = stationToLines.get(stationId);
    if (currentLine && passing?.some((l) => l.id === currentLine.id)) return currentLine.color;
    return passing?.[0]?.color || '#64748b';
  };

  // 站名八向空间网格自动避让布局
  const labelPlacementsCacheRef = useRef<Record<string, LabelRect>>({});
  const labelPlacements = useMemo(() => {
    if (!canvasSceneReady) {
      labelPlacementsCacheRef.current = {};
      return {};
    }
    const __t0 = performance.now();
    if (isLightAmapRender) return {} as Record<string, LabelRect>;
    if (skipHeavyLayout) return labelPlacementsCacheRef.current;

    const waypointPointOf = (point: Waypoint) => {
      const map = amapRef.current;
      if (isAmapMode && amapReady && map && typeof point.lng === 'number' && typeof point.lat === 'number') {
        const pixel = map.lngLatToContainer?.([point.lng, point.lat]);
        if (pixel) return { x: pixel.x, y: pixel.y };
      }
      return { x: point.x, y: point.y };
    };

    const computed = computeStationLabelPlacements({
      stations,
      sections,
      stationById,
      stationDisplayPoints,
      getWaypointDisplayPoint: waypointPointOf,
      tier1StationIds,
      stationLineCounts,
      labelDensity,
      allowTier1OverlapCull,
      isAmapMode,
      stageWidth: stageSize.width,
      stageHeight: stageSize.height,
      effectiveScale,
      labelScale,
      scaledFontSize,
      scaledNormalStationRadius,
      scaledInterchangeRadius,
      scaledStationLabelMinWidth,
      scaledStationLabelMinHeight,
      scaledStationCollisionRadius,
      scaledLineCollisionDistance,
      showStationSubNames: mapSettings.showStationSubNames !== false
    });

    labelPlacementsCacheRef.current = computed;
    perfMark(`labelPlacements computed (stations=${stations.length}, sections=${sections.length})`, __t0);
    return computed;
  }, [
    canvasSceneReady,
    isLightAmapRender,
    skipHeavyLayout,
    sections,
    stations,
    stationById,
    scaledFontSize,
    labelScale,
    effectiveScale,
    scaledNormalStationRadius,
    scaledInterchangeRadius,
    scaledStationLabelMinWidth,
    scaledStationLabelMinHeight,
    scaledStationCollisionRadius,
    scaledLineCollisionDistance,
    stageSize.width,
    stageSize.height,
    stationDisplayPoints,
    isAmapMode,
    amapReady,
    tier1StationIds,
    stationLineCounts,
    allowTier1OverlapCull,
    labelDensity,
    mapSettings.showStationSubNames,
    amapRef
  ]);

  const lineNamePlacementsCacheRef = useRef<LineNamePlacementItem[]>([]);
  const lineNamePlacements = useMemo(() => {
    if (!canvasSceneReady) {
      lineNamePlacementsCacheRef.current = [];
      return [];
    }
    if (isLightAmapRender || !mapSettings.showLineNameLabels || lines.length === 0) return [];
    if (skipHeavyLayout) return lineNamePlacementsCacheRef.current;

    const placements = computeLineNamePlacements({
      lines,
      stations,
      stationById,
      lineTopologyById,
      labelPlacements,
      stationDisplayPoints,
      isAmapMode,
      projectLngLatToContainerPoint,
      stageWidth: stageSize.width,
      stageHeight: stageSize.height,
      effectiveScale,
      scaledInterchangeRadius,
      scaledStationCollisionRadius,
      scaledLineLabelMinWidth,
      scaledLineLabelTerminalGap,
      scaledLineLabelMinDistance,
      scaledLineLabelSideGap,
      scaledLineLabelFontSize,
      scaledLineLabelPaddingX,
      scaledLineLabelPaddingY
    });

    lineNamePlacementsCacheRef.current = placements;
    return placements;
  }, [
    canvasSceneReady,
    isLightAmapRender,
    skipHeavyLayout,
    mapSettings.showLineNameLabels,
    lines,
    lineTopologyById,
    labelPlacements,
    stations,
    stationById,
    effectiveScale,
    scaledInterchangeRadius,
    scaledStationCollisionRadius,
    scaledLineLabelMinWidth,
    scaledLineLabelTerminalGap,
    scaledLineLabelMinDistance,
    scaledLineLabelSideGap,
    scaledLineLabelFontSize,
    scaledLineLabelPaddingX,
    scaledLineLabelPaddingY,
    stageSize.width,
    stageSize.height,
    stationDisplayPoints
  ]);

  // 仅当用户通过右键菜单明确点击「调整圆弧」时才计算并显示圆弧控制拉杆与弹窗
  const activeWaypointArcGeometry = useMemo(() => {
    if (!arcEditorWaypoint) return null;
    const sec = sectionById.get(arcEditorWaypoint.sectionId);
    if (!sec || !sec.waypoints || !sec.waypoints[arcEditorWaypoint.waypointIndex]) return null;
    const idx = arcEditorWaypoint.waypointIndex;
    const wps = sec.waypoints;
    const wp = wps[idx];
    const startSt = stationById.get(sec.startStationId);
    const endSt = stationById.get(sec.endStationId);
    if (!startSt || !endSt) return null;
    const prevPt = idx === 0 ? getDisplayPoint(startSt) : getWaypointDisplayPoint(wps[idx - 1]);
    const currPt = getWaypointDisplayPoint(wp);
    const nextPt = idx === wps.length - 1 ? getDisplayPoint(endSt) : getWaypointDisplayPoint(wps[idx + 1]);
    const effectiveRadius = typeof wp.radius === 'number' ? wp.radius : lineCornerRadius;
    const minHandleGap = isAmapMode ? 22 : 22 / Math.max(0.3, scale);
    const handleInfo =
      wp.mode === 'arc' ? null : computeCornerHandleInfo(prevPt, currPt, nextPt, effectiveRadius, minHandleGap);
    return {
      section: sec,
      waypoint: wp,
      waypointIndex: idx,
      prevPt,
      currPt,
      nextPt,
      effectiveRadius,
      handleInfo
    };
  }, [arcEditorWaypoint, sectionById, stationById, stationDisplayPoints, lineCornerRadius, scale, isAmapMode, mapRenderTick]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase().replace(/\s+/g, '');
    const realStations = stations.filter((st) => !isJunctionStation(st));
    if (!q) return realStations.slice(0, 8);
    return realStations
      .filter((st) => {
        if (st.name.toLowerCase().replace(/\s+/g, '').includes(q)) return true;
        if (st.subName && st.subName.toLowerCase().replace(/\s+/g, '').includes(q)) return true;
        const passing = stationToLines.get(st.id) || [];
        return passing.some((l) => l.name.toLowerCase().replace(/\s+/g, '').includes(q));
      })
      .slice(0, 12);
  }, [searchQuery, stations, stationToLines]);

  const viewportScaleForHit = isAmapMode ? 1 : scale;

  // 大线网视口裁剪（>= 120 站且非高德/底图造景态）：只挂载当前可视区（含四周过扫缓冲区）及正在交互的节点，大幅降低 Konva 节点数与重绘耗时
  const shouldViewportCull =
    canvasSceneReady &&
    !isAmapMode &&
    !terrainEditMode &&
    stations.length >= 120 &&
    stageSize.width > 0 &&
    stageSize.height > 0;

  const visibleWorldBounds = useMemo<WorldBounds | null>(() => {
    if (!shouldViewportCull) return null;
    const overscanPx = Math.max(420, Math.round(Math.max(stageSize.width, stageSize.height) * 0.45));
    return computeVisibleWorldBounds(position, scale, stageSize.width, stageSize.height, overscanPx);
  }, [shouldViewportCull, position.x, position.y, scale, stageSize.width, stageSize.height]);

  const segmentBoundsBySectionId = useMemo(() => {
    const map = new Map<string, WorldBounds>();
    if (!canvasSceneReady || isAmapMode) return map;
    for (let i = 0; i < preparedLineSegments.length; i += 1) {
      const seg = preparedLineSegments[i];
      const b = computeFlatPolylineBounds(seg.renderFlat);
      if (b) map.set(seg.section.id, b);
    }
    return map;
  }, [canvasSceneReady, isAmapMode, preparedLineSegments]);

  const pinnedStationIds = useMemo(() => {
    const set = new Set<string>();
    selectedStationIds.forEach((id) => set.add(id));
    if (drawAnchorStationId) set.add(drawAnchorStationId);
    if (mergeTargetStationId) set.add(mergeTargetStationId);
    if (highlightedStationId) set.add(highlightedStationId);
    if (inlineRename?.stationId) set.add(inlineRename.stationId);
    if (selectedSectionId) {
      const sec = sectionById.get(selectedSectionId);
      if (sec) {
        set.add(sec.startStationId);
        set.add(sec.endStationId);
      }
    }
    if (selectedWaypoint?.sectionId) {
      const sec = sectionById.get(selectedWaypoint.sectionId);
      if (sec) {
        set.add(sec.startStationId);
        set.add(sec.endStationId);
      }
    }
    if (arcEditorWaypoint?.sectionId) {
      const sec = sectionById.get(arcEditorWaypoint.sectionId);
      if (sec) {
        set.add(sec.startStationId);
        set.add(sec.endStationId);
      }
    }
    return set;
  }, [
    selectedStationIds,
    drawAnchorStationId,
    mergeTargetStationId,
    highlightedStationId,
    inlineRename,
    selectedSectionId,
    selectedWaypoint,
    arcEditorWaypoint,
    sectionById
  ]);

  const lightCityPalette = getLightCityPalette(isDarkCanvas);
  const effectiveCanvasBg = isLightCityMode ? lightCityPalette.canvasBg : canvasBackgroundColor;
  const stationTangentAngles = useMemo(
    () =>
      computeStationTangentAngles(
        stations,
        sections,
        (st) => stationDisplayPoints[st.id] || { x: st.x, y: st.y }
      ),
    [stations, sections, stationDisplayPoints]
  );

  const pendingStationStatusMap = useMemo(
    () => computePendingStationStatusMap(stations, sections, lines),
    [stations, sections, lines]
  );

  const showStationSubNames = mapSettings.showStationSubNames !== false;
  const readableSubLabelText = isMutedAmapStyle
    ? '#cbd5e1'
    : usesDarkLabelSurface
      ? '#94a3b8'
      : '#475569';

  const fastNetworkScene = useMemo<FastNetworkScene | null>(() => {
    if (!canvasSceneReady || isAmapMode || terrainEditMode || referenceBgCalibrating || !useFastInteractionProxy) {
      return null;
    }

    const fastSegments: FastNetworkSegment[] = [];
    for (let i = 0; i < preparedLineSegments.length; i += 1) {
      const seg = preparedLineSegments[i];
      const bounds = segmentBoundsBySectionId.get(seg.section.id) || computeFlatPolylineBounds(seg.renderFlat);
      if (!bounds) continue;
      fastSegments.push({
        flatPoints: seg.renderFlat,
        color: seg.line.color,
        lineStyle: resolveSectionTrackStyle(seg.line.lineStyle, seg.section.status),
        isSelected: selectedSectionId === seg.section.id,
        bounds
      });
    }

    const fastLineBadges: FastLineBadge[] = lineNamePlacements.map((label) => ({
      x: label.x,
      y: label.y,
      width: label.width,
      height: label.height,
      labelText: label.labelText,
      strokeColor: label.line.color
    }));

    const darkOutline = isDarkCanvas ? '#f8fafc' : '#0f172a';
    const currentLineStationSet = currentLine ? new Set(currentLine.stationIds) : null;
    const fastStations: FastNetworkStation[] = [];

    for (let i = 0; i < stations.length; i += 1) {
      const station = stations[i];
      const isJunction = isJunctionStation(station);
      if (isJunction && readOnly) continue;

      const stationPoint = stationDisplayPoints[station.id] || { x: station.x, y: station.y };
      const isSelected = selectedStationIds.has(station.id);
      const isMergeTarget = mergeTargetStationId === station.id;
      const isHighlighted = highlightedStationId === station.id;
      const showJunctionHandle =
        isJunction &&
        (isSelected ||
          isHighlighted ||
          isMergeTarget ||
          (!mapSettings.hideWaypoints && Boolean(currentLineStationSet?.has(station.id))));

      const hasHighlight = isSelected || isMergeTarget || isHighlighted;

      const passing = stationToLines.get(station.id);
      const stationColor =
        currentLine && passing?.some((l) => l.id === currentLine.id)
          ? currentLine.color
          : passing?.[0]?.color || '#64748b';
      const isInterchangeStation = !isJunction && (stationLineCounts[station.id] || 0) > 1;
      const dotNudge = !isInterchangeStation && !isJunction ? stationTrackNudges.get(station.id) : undefined;

      let interchangePlan: FastNetworkStation['interchangePlan'];
      let outerStrokeColor: string | undefined;
      if (isInterchangeStation) {
        const linesHere = passing || [];
        interchangePlan = planInterchange(
          stylePreset.interchangeShape,
          stylePreset.interchangeOuterStroke,
          linesHere.map((l) => l.color)
        );
        outerStrokeColor =
          interchangePlan.outerStroke === 'dark'
            ? darkOutline
            : interchangePlan.outerStroke === 'lineColor'
              ? linesHere[0]?.color || stationColor
              : 'transparent';
      }

      const labelRect = isJunction ? undefined : labelPlacements[station.id];
      const fastLabelMetrics = labelRect
        ? computeStationLabelMetrics({
            name: station.name,
            subName: showStationSubNames ? station.subName : undefined,
            badges: station.badges,
            fontSize: scaledFontSize,
            labelScale,
            minWidth: scaledStationLabelMinWidth,
            minHeight: scaledStationLabelMinHeight
          })
        : null;

      fastStations.push({
        x: stationPoint.x,
        y: stationPoint.y,
        nx: dotNudge ? dotNudge.dx : 0,
        ny: dotNudge ? dotNudge.dy : 0,
        kind: isJunction ? 'junction' : isInterchangeStation ? 'interchange' : 'normal',
        color: stationColor,
        pendingStatus: isJunction ? undefined : pendingStationStatusMap.get(station.id),
        tangentDeg: stationTangentAngles.get(station.id) || 0,
        showJunctionHandle,
        interchangePlan,
        outerStrokeColor,
        highlight: hasHighlight
          ? {
              radiusExtra: (isMergeTarget || isHighlighted ? 7 : 5) * dotScale,
              fill: isMergeTarget
                ? 'rgba(37, 99, 235, 0.14)'
                : isHighlighted
                  ? 'rgba(245, 158, 11, 0.2)'
                  : 'transparent',
              stroke: isMergeTarget ? '#10b981' : isHighlighted ? '#f59e0b' : '#3b82f6',
              strokeWidth: 2.2 * dotScale
            }
          : undefined,
        label: labelRect
          ? {
              text: station.name,
              relX: labelRect.x - stationPoint.x,
              relY: labelRect.y - stationPoint.y,
              width: labelRect.width,
              height: labelRect.height,
              ...(fastLabelMetrics?.hasBadges
                ? {
                    badges: fastLabelMetrics.badges,
                    textEndX: fastLabelMetrics.textEndX,
                    badgesStartX: fastLabelMetrics.badgesStartX,
                    badgesY: fastLabelMetrics.badgesY,
                    badgeSize: fastLabelMetrics.badgeSize,
                    badgeGap: fastLabelMetrics.badgeGap
                  }
                : {}),
              ...(fastLabelMetrics?.hasSubName
                ? {
                    subText: fastLabelMetrics.subName,
                    subFontSize: fastLabelMetrics.subFontSize,
                    primaryCenterY: fastLabelMetrics.primaryCenterY,
                    subCenterY: fastLabelMetrics.subCenterY
                  }
                : {})
            }
          : undefined
      });
    }

    const fastTransferLinks: FastTransferLink[] = [];
    const rawTransfers = mapSettings.transferLinks || [];
    for (let i = 0; i < rawTransfers.length; i += 1) {
      const link = rawTransfers[i];
      const stA = stationById.get(link.fromStationId);
      const stB = stationById.get(link.toStationId);
      if (!stA || !stB || isJunctionStation(stA) || isJunctionStation(stB)) continue;
      const pA = stationDisplayPoints[stA.id] || { x: stA.x, y: stA.y };
      const pB = stationDisplayPoints[stB.id] || { x: stB.x, y: stB.y };
      const nA = (stationLineCounts[stA.id] || 0) <= 1 ? stationTrackNudges.get(stA.id) : undefined;
      const nB = (stationLineCounts[stB.id] || 0) <= 1 ? stationTrackNudges.get(stB.id) : undefined;
      fastTransferLinks.push({
        x1: pA.x + (nA ? nA.dx : 0),
        y1: pA.y + (nA ? nA.dy : 0),
        x2: pB.x + (nB ? nB.dx : 0),
        y2: pB.y + (nB ? nB.dy : 0),
        ...(link.label ? { label: link.label } : {})
      });
    }

    return {
      segments: fastSegments,
      transferLinks: fastTransferLinks,
      lineBadges: fastLineBadges,
      stations: fastStations,
      style: {
        labelDensity,
        baseDotScale: dotScale,
        baseStrokeScale: strokeScale,
        baseLabelScale: labelScale,
        basePillScale: pillScale,
        lineWidth: stylePreset.lineWidth,
        lineCasingWidth: stylePreset.lineCasingWidth,
        surfaceColor: effectiveCanvasBg,
        isDark: isDarkCanvas,
        stationShape: stylePreset.stationShape,
        normalStationRadius: scaledNormalStationRadius,
        normalStationStrokeWidth: scaledNormalStationStrokeWidth,
        interchangeRadius: scaledInterchangeRadius,
        interchangeInnerRadius: scaledInterchangeInnerRadius,
        interchangeStrokeWidth: scaledInterchangeStrokeWidth,
        junctionRadius: Math.max(4.5, 5.2 * dotScale),
        junctionDiamondSize: Math.max(7.2, 8.2 * dotScale),
        junctionStrokeWidth: Math.max(1.8, 2.1 * dotScale),
        junctionCornerRadius: 1.4 * dotScale,
        stationStroke: canvasPalette.stationStroke,
        darkOutline,
        fontSize: scaledFontSize,
        fontWeight: mapSettings.dotLabelStyle.fontWeight,
        labelFill: readableLabelText,
        subLabelFill: readableSubLabelText,
        labelStroke: isLargeGraph ? canvasPalette.labelShadow : undefined,
        labelStrokeWidth: isLargeGraph ? Math.max(2, 2.5 * effectiveScale) : 0,
        lineBadgeStyle: stylePreset.lineBadgeStyle,
        lineBadgeFill: lineBadgeColors.fill,
        lineBadgeText: lineBadgeColors.text,
        lineBadgeFontSize: scaledLineLabelFontSize,
        lineBadgeFontWeight: stylePreset.lineLabelFontWeight,
        lineBadgeStrokeWidth: scaledLineLabelStrokeWidth
      }
    };
  }, [
    canvasSceneReady,
    isAmapMode,
    terrainEditMode,
    referenceBgCalibrating,
    useFastInteractionProxy,
    preparedLineSegments,
    segmentBoundsBySectionId,
    selectedSectionId,
    lineNamePlacements,
    isDarkCanvas,
    effectiveCanvasBg,
    stationTangentAngles,
    currentLine,
    stations,
    readOnly,
    stationDisplayPoints,
    selectedStationIds,
    mergeTargetStationId,
    highlightedStationId,
    mapSettings.hideWaypoints,
    mapSettings.transferLinks,
    mapSettings.dotLabelStyle.fontWeight,
    showStationSubNames,
    readableSubLabelText,
    pendingStationStatusMap,
    stationToLines,
    stationLineCounts,
    stationTrackNudges,
    stylePreset,
    labelPlacements,
    labelDensity,
    dotScale,
    strokeScale,
    labelScale,
    pillScale,
    effectiveScale,
    scaledNormalStationRadius,
    scaledNormalStationStrokeWidth,
    scaledInterchangeRadius,
    scaledInterchangeInnerRadius,
    scaledInterchangeStrokeWidth,
    scaledFontSize,
    scaledStationLabelMinWidth,
    scaledStationLabelMinHeight,
    canvasPalette,
    readableLabelText,
    isLargeGraph,
    lineBadgeColors,
    scaledLineLabelFontSize,
    scaledLineLabelStrokeWidth
  ]);
  fastNetworkSceneRef.current = fastNetworkScene;

  // 大线网工具切换零重绘核心：
  // 1. 轨道 / 线路徽标 / 常规车站三大 Konva 子树通过 useMemo 与 activeTool / isSpaceHeld 彻底解耦；
  // 2. 所有节点事件通过 canvasNodeHandlersRef 动态派发，杜绝闭包过期且不破坏 memo；
  // 3. 切换选择 / 绘制 / 移动（或按住 Space）时，仅用一次命令式 useLayoutEffect 翻转 Layer/Group 的 listening
  //    和已挂载节点的 draggable 标志（纯内存属性切换，0 次 React 全树 diff，0 次 Konva 整层重绘）。
  const canDragEditableNodes = !readOnly && activeTool === 'select' && !isSpaceHeld;
  const canDragEditableNodesRef = useRef(canDragEditableNodes);
  canDragEditableNodesRef.current = canDragEditableNodes;
  const canDragLineBadges =
    canDragEditableNodes && !terrainEditMode && !mapSettings.lockLineNameLabels && Boolean(onApplyGraphTransaction);
  const canDragLineBadgesRef = useRef(canDragLineBadges);
  canDragLineBadgesRef.current = canDragLineBadges;

  useLayoutEffect(() => {
    const allowNodeHits =
      readOnly || Boolean(routePickTarget) || Boolean(pendingTransferFromId) || activeTool !== 'pan';
    const canListenLayer =
      canvasSceneReady && !isMapInteracting && (allowNodeHits || referenceBgCalibrating) && !isSpaceHeld;
    const canListenGroup =
      !terrainEditMode && !referenceBgCalibrating && !isMapInteracting && allowNodeHits && !isSpaceHeld;
    if (!interactionSnapshotActiveRef.current) {
      mainNetworkLayerRef.current?.listening?.(canListenLayer);
    }
    mainNetworkGroupRef.current?.listening?.(canListenGroup);
    stationGroupNodeMapRef.current.forEach((node) => {
      node?.draggable?.(canDragEditableNodes && !referenceBgCalibrating);
    });
    waypointNodeMapRef.current.forEach((node) => {
      node?.draggable?.(canDragEditableNodes && !referenceBgCalibrating);
    });
    lineBadgeNodeMapRef.current.forEach((node) => {
      node?.listening?.(canDragLineBadges && !referenceBgCalibrating);
      node?.draggable?.(canDragLineBadges && !referenceBgCalibrating);
    });
  }, [
    canvasSceneReady,
    isMapInteracting,
    terrainEditMode,
    referenceBgCalibrating,
    readOnly,
    routePickTarget,
    pendingTransferFromId,
    activeTool,
    isSpaceHeld,
    canDragEditableNodes,
    canDragLineBadges
  ]);

  const canvasNodeHandlersRef = useRef<{
    onSectionMouseDown: (seg: (typeof preparedLineSegments)[number], e: any) => void;
    onSectionTouchStart: (seg: (typeof preparedLineSegments)[number], e: any) => void;
    onSectionClick: (seg: (typeof preparedLineSegments)[number], e: any) => void;
    onSectionDblClick: (seg: (typeof preparedLineSegments)[number], e: any) => void;
    onSectionContextMenu: (seg: (typeof preparedLineSegments)[number], e: any) => void;
    onLineBadgeDragEnd: (label: (typeof lineNamePlacements)[number], e: any) => void;
    onLineBadgeDblClick: (label: (typeof lineNamePlacements)[number], e: any) => void;
    onStationDragStart: (stationId: string) => void;
    onStationDragMove: (stationId: string, pos: { x: number; y: number }, target: any, altKey: boolean) => void;
    onStationDragEnd: () => void;
    onStationTap: (station: Station, e: any) => void;
    onStationClick: (station: Station, e: any) => void;
    onStationDblClick: (station: Station, e: any) => void;
    onStationRightClick: (e: any, station: Station) => void;
  }>(null as any);

  canvasNodeHandlersRef.current = {
    onSectionMouseDown: (seg, e) => {
      if (readOnly) return;
      const button = e.evt?.button ?? 0;
      if (button !== 0 || isSpaceHeldRef.current) return;
      if (activeToolRef.current === 'select') {
        e.cancelBubble = true;
        const stage = e.target.getStage();
        const pointer = stage?.getPointerPosition?.();
        if (!pointer) return;
        pendingSectionDragRef.current = {
          sectionId: seg.section.id,
          lineId: seg.line.id,
          downPointer: { x: pointer.x, y: pointer.y },
          downWorld: getPointerWorldPosition(stage, pointer),
          insertedWaypointIndex: null,
          baseWaypoints: [...(seg.section.waypoints || [])]
        };
      }
    },
    onSectionTouchStart: (seg, e) => {
      if (readOnly || activeToolRef.current !== 'select') return;
      const points = readTouchPoints(e);
      if (points.length === 1) {
        const stage = e.target.getStage();
        pendingSectionDragRef.current = {
          sectionId: seg.section.id,
          lineId: seg.line.id,
          downPointer: points[0],
          downWorld: getPointerWorldPosition(stage, points[0]),
          insertedWaypointIndex: null,
          baseWaypoints: [...(seg.section.waypoints || [])]
        };
      }
    },
    onSectionClick: (seg, e) => {
      if (readOnly) {
        if (onReadOnlySectionClick) {
          e.cancelBubble = true;
          onReadOnlySectionClick(seg.section);
        }
        return;
      }
      const button = e.evt?.button;
      if (button !== undefined && button !== 0) return;
      if (e.evt?.touches !== undefined && !touchTapAllowedRef.current) return;
      const stage = e.target.getStage();
      const pointer = stage?.getPointerPosition?.();
      if (!stage || !pointer) return;

      if (activeToolRef.current === 'draw') {
        e.cancelBubble = true;
        const worldPos = getPointerWorldPosition(stage, pointer);
        const captured = findNearestStationInDrawCapture(worldPos, Boolean(e.evt?.altKey));
        if (captured) {
          handleStationClickInDrawMode(captured);
          return;
        }
        if (e.evt?.shiftKey) {
          branchFromSectionAt(seg.section, worldPos, pointer, {
            alsoConnectFromAnchor: Boolean(drawAnchorStationId)
          });
          return;
        }
        insertStationIntoSectionAt(seg.section, worldPos, pointer, Boolean(drawAnchorStationId));
        return;
      }

      if (isCompact && activeToolRef.current === 'select') {
        e.cancelBubble = true;
        commitInlineRenameIfNeeded();
        closeAllFloatingMenus();
        lastSectionTapRef.current = {
          sectionId: seg.section.id,
          world: getPointerWorldPosition(stage, pointer),
          screen: { x: pointer.x, y: pointer.y }
        };
        setArcEditorWaypoint(null);
        setSelectedWaypoint(null);
        setSelectedStationIds((prev) => (prev.size === 0 ? prev : new Set()));
        setSelectedSectionId(seg.section.id);
        onSelectLine?.(seg.line.id);
      }
    },
    onSectionDblClick: (seg, e) => {
      if (readOnly || activeToolRef.current !== 'select') return;
      e.evt?.preventDefault?.();
      e.cancelBubble = true;
      pendingSectionDragRef.current = null;
      const stage = e.target.getStage();
      const pointer = stage?.getPointerPosition?.();
      if (!stage || !pointer) return;
      const worldPos = getPointerWorldPosition(stage, pointer);
      insertStationIntoSectionAt(seg.section, worldPos, pointer, false);
    },
    onSectionContextMenu: (seg, e) => {
      if (readOnly) {
        e?.evt?.preventDefault?.();
        return;
      }
      e.evt.preventDefault();
      e.cancelBubble = true;
      if (activeToolRef.current === 'draw' && (drawAnchorStationId || drawPendingWaypoints.length > 0)) {
        liftDrawingPen();
        return;
      }
      const stage = e.target.getStage();
      const pointer = stage?.getPointerPosition?.();
      if (!pointer) return;
      setArcEditorWaypoint(null);
      closeAllFloatingMenus();
      setSectionContextMenu({
        visible: true,
        x: pointer.x,
        y: pointer.y,
        sectionKey: seg.section.id,
        waypointIndex: null,
        waypointOnly: false
      });
    },
    onLineBadgeDragEnd: (label, e) => {
      e.cancelBubble = true;
      const container = e.target.getStage()?.container();
      if (container) container.style.cursor = 'grab';
      if (!onApplyGraphTransaction) return;
      const centerX = e.target.x() + label.width / 2;
      const centerY = e.target.y() + label.height / 2;
      const geoLl = isAmapMode ? getLngLatFromContainerPoint({ x: centerX, y: centerY }) : null;
      const nextLabelPos = {
        x: Math.round(centerX * 10) / 10,
        y: Math.round(centerY * 10) / 10,
        ...(geoLl
          ? {
              lng: Number(geoLl.lng.toFixed(6)),
              lat: Number(geoLl.lat.toFixed(6))
            }
          : label.line.labelPosition?.lng !== undefined && label.line.labelPosition?.lat !== undefined
            ? {
                lng: label.line.labelPosition.lng,
                lat: label.line.labelPosition.lat
              }
            : {})
      };
      onApplyGraphTransaction(
        (curr) => ({
          ...curr,
          lines: curr.lines.map((l) => (l.id === label.line.id ? { ...l, labelPosition: nextLabelPos } : l))
        }),
        { recordHistory: true }
      );
    },
    onLineBadgeDblClick: (label, e) => {
      if (!canDragLineBadgesRef.current || !onApplyGraphTransaction || !label.line.labelPosition) return;
      e.cancelBubble = true;
      onApplyGraphTransaction(
        (curr) => ({
          ...curr,
          lines: curr.lines.map((l) => (l.id === label.line.id ? { ...l, labelPosition: undefined } : l))
        }),
        { recordHistory: true }
      );
      message.success?.('已恢复该线路名称标签的自动跟随排布');
    },
    onStationDragStart: (stationId) => beginStationDrag(stationId),
    onStationDragMove: (stationId, pos, target, altKey) => handleStationDragMove(stationId, pos, target, altKey),
    onStationDragEnd: () => commitStationDrag(),
    onStationTap: (station, e) => handleStationTap(station, e),
    onStationClick: (station, e) => {
      if (isCompact) {
        touchTapAllowedRef.current = true;
        handleStationTap(station, e);
      } else {
        handleStationClick(station, e);
      }
    },
    onStationDblClick: (station, e) => handleStationDoubleClick(station, e),
    onStationRightClick: (e, station) => handleStationRightClick(e, station)
  };

  const renderedTrackLines = useMemo(() => {
    const result: JSX.Element[] = [];
    const hitStroke = Math.max(SECTION_HIT_STROKE_WIDTH / Math.max(0.28, viewportScaleForHit), scaledLineWidth + 14);
    const sectionCullPad = Math.max(36, scaledLineWidth * 4);
    const invStrokeScale = 1 / Math.max(1e-4, strokeScale);

    preparedLineSegments.forEach((seg) => {
      const { slotIndex, renderFlat } = seg;
      const isSelectedSec = selectedSectionId === seg.section.id;
      if (
        visibleWorldBounds &&
        !isSelectedSec &&
        !pinnedStationIds.has(seg.section.startStationId) &&
        !pinnedStationIds.has(seg.section.endStationId)
      ) {
        const segBounds = segmentBoundsBySectionId.get(seg.section.id);
        if (segBounds && !boundsIntersect(segBounds, visibleWorldBounds, sectionCullPad)) {
          return;
        }
      }

      const strokePasses = getTrackStrokePasses({
        color: seg.line.color,
        lineStyle: resolveSectionTrackStyle(seg.line.lineStyle, seg.section.status),
        baseWidth: isSelectedSec ? scaledLineWidth * 1.18 : scaledLineWidth,
        isDark: isDarkCanvas,
        surfaceColor: effectiveCanvasBg,
        presetCasingWidth: stylePreset.lineCasingWidth * strokeScale
      });

      result.push(
        <Line
          key={`${seg.section.id}_${slotIndex}_hit`}
          id={`sec_hit_${seg.section.id}`}
          ref={(node) => {
            if (node) sectionHitNodeMapRef.current.set(seg.section.id, node);
            else sectionHitNodeMapRef.current.delete(seg.section.id);
          }}
          points={renderFlat}
          stroke="rgba(0,0,0,0.001)"
          strokeWidth={hitStroke}
          hitStrokeWidth={hitStroke}
          lineCap="round"
          lineJoin="round"
          perfectDrawEnabled={false}
          listening={true}
          sectionId={seg.section.id}
          onMouseDown={(e) => canvasNodeHandlersRef.current.onSectionMouseDown(seg, e)}
          onTouchStart={(e) => canvasNodeHandlersRef.current.onSectionTouchStart(seg, e)}
          onTap={(e) => canvasNodeHandlersRef.current.onSectionClick(seg, e)}
          onClick={(e) => canvasNodeHandlersRef.current.onSectionClick(seg, e)}
          onDblClick={(e) => canvasNodeHandlersRef.current.onSectionDblClick(seg, e)}
          onContextMenu={(e) => canvasNodeHandlersRef.current.onSectionContextMenu(seg, e)}
        />,
        ...strokePasses.map((pass, passIdx) => {
          const enableShadow = !suppressShadows && Boolean(pass.isShadowBase);
          return (
            <Line
              key={`${seg.section.id}_${slotIndex}_p${passIdx}`}
              id={passIdx === 0 ? `sec_vis_${seg.section.id}` : `sec_vis_${seg.section.id}_p${passIdx}`}
              ref={(node) => {
                let passMap = sectionVisNodeMapRef.current.get(seg.section.id);
                if (node) {
                  if (!passMap) {
                    passMap = new Map();
                    sectionVisNodeMapRef.current.set(seg.section.id, passMap);
                  }
                  passMap.set(passIdx, node);
                } else if (passMap) {
                  passMap.delete(passIdx);
                  if (passMap.size === 0) sectionVisNodeMapRef.current.delete(seg.section.id);
                }
              }}
              name="zoom-sized-stroke"
              baseStrokeWidth={pass.width * invStrokeScale}
              baseDash={pass.dash ? pass.dash.map((d) => d * invStrokeScale) : undefined}
              points={renderFlat}
              stroke={pass.stroke}
              strokeWidth={pass.width}
              dash={pass.dash}
              opacity={pass.opacity}
              lineCap={pass.lineCap}
              lineJoin="round"
              perfectDrawEnabled={false}
              shadowForStrokeEnabled={false}
              shadowEnabled={enableShadow}
              shadowColor={enableShadow ? seg.line.color : undefined}
              shadowBlur={
                enableShadow ? (isSelectedSec ? stylePreset.lineShadowBlur + 4 : stylePreset.lineShadowBlur) : 0
              }
              shadowOpacity={
                enableShadow ? Math.max(canvasPalette.lineShadowOpacity, stylePreset.lineShadowOpacity) : 0
              }
              listening={false}
            />
          );
        })
      );
    });
    return result;
  }, [
    preparedLineSegments,
    selectedSectionId,
    visibleWorldBounds,
    pinnedStationIds,
    segmentBoundsBySectionId,
    viewportScaleForHit,
    scaledLineWidth,
    strokeScale,
    isDarkCanvas,
    effectiveCanvasBg,
    stylePreset,
    suppressShadows,
    canvasPalette.lineShadowOpacity
  ]);

  const renderedLineBadges = useMemo(() => {
    return lineNamePlacements.map((label) => {
      if (
        visibleWorldBounds &&
        !boundsIntersect(
          { minX: label.x, maxX: label.x + label.width, minY: label.y, maxY: label.y + label.height },
          visibleWorldBounds,
          48
        )
      ) {
        return null;
      }
      const badgeVis = resolveLineBadgeVisual(stylePreset, label.line.color, lineBadgeColors);
      const badgeStrokeW =
        badgeVis.strokeWidth > 0
          ? isAmapMode
            ? Math.max(1.5, scaledLineLabelStrokeWidth)
            : scaledLineLabelStrokeWidth
          : 0;
      return (
        <Group
          key={`line_label_${label.key}`}
          ref={(node) => {
            if (node) {
              lineBadgeNodeMapRef.current.set(label.key, node);
              node.listening?.(canDragLineBadgesRef.current);
              node.draggable?.(canDragLineBadgesRef.current);
            } else {
              lineBadgeNodeMapRef.current.delete(label.key);
            }
          }}
          name="zoom-sized-pill"
          x={label.x}
          y={label.y}
          listening={canDragLineBadgesRef.current}
          draggable={canDragLineBadgesRef.current}
          onMouseEnter={(e) => {
            if (!canDragLineBadgesRef.current) return;
            const container = e.target.getStage()?.container();
            if (container) container.style.cursor = 'grab';
          }}
          onMouseLeave={(e) => {
            if (!canDragLineBadgesRef.current) return;
            const container = e.target.getStage()?.container();
            if (container) container.style.cursor = '';
          }}
          onMouseDown={(e) => {
            if (canDragLineBadgesRef.current) e.cancelBubble = true;
          }}
          onTouchStart={(e) => {
            if (canDragLineBadgesRef.current) e.cancelBubble = true;
          }}
          onDragStart={(e) => {
            e.cancelBubble = true;
            const container = e.target.getStage()?.container();
            if (container) container.style.cursor = 'grabbing';
          }}
          onDragMove={(e) => {
            e.cancelBubble = true;
          }}
          onDragEnd={(e) => canvasNodeHandlersRef.current.onLineBadgeDragEnd(label, e)}
          onDblClick={(e) => canvasNodeHandlersRef.current.onLineBadgeDblClick(label, e)}
        >
          <Rect
            width={label.width}
            height={label.height}
            cornerRadius={label.height * badgeVis.cornerRadiusRatio}
            fill={badgeVis.fill}
            stroke={badgeStrokeW > 0 ? badgeVis.stroke : undefined}
            strokeWidth={badgeStrokeW}
            shadowEnabled={!suppressShadows}
            shadowForStrokeEnabled={false}
            shadowColor={suppressShadows ? undefined : label.line.color}
            shadowBlur={suppressShadows ? 0 : isAmapMode ? 8 : 4}
            shadowOpacity={suppressShadows ? 0 : isAmapMode ? 0.22 : 0.16}
            perfectDrawEnabled={false}
          />
          <Text
            text={label.labelText}
            width={label.width}
            height={label.height}
            align="center"
            verticalAlign="middle"
            wrap="none"
            fontSize={scaledLineLabelFontSize}
            fontStyle={`${stylePreset.lineLabelFontWeight}`}
            fill={badgeVis.text}
            perfectDrawEnabled={false}
          />
        </Group>
      );
    });
  }, [
    lineNamePlacements,
    visibleWorldBounds,
    stylePreset,
    lineBadgeColors,
    isAmapMode,
    scaledLineLabelStrokeWidth,
    suppressShadows,
    scaledLineLabelFontSize
  ]);

  const { regularStations, junctionStations } = useMemo(() => {
    const regular: Station[] = [];
    const junctions: Station[] = [];
    for (let i = 0; i < stations.length; i += 1) {
      if (isJunctionStation(stations[i])) junctions.push(stations[i]);
      else regular.push(stations[i]);
    }
    return { regularStations: regular, junctionStations: junctions };
  }, [stations]);

  const renderedRegularStations = useMemo(() => {
    const darkOutline = isDarkCanvas ? '#f8fafc' : '#0f172a';
    const stationCullPad = Math.max(180 * labelScale, 48);
    return regularStations.map((station) => {
      const stationPoint = stationDisplayPoints[station.id] || { x: station.x, y: station.y };
      const isSelected = selectedStationIds.has(station.id);
      const isMergeTarget = mergeTargetStationId === station.id;
      const isHighlighted = highlightedStationId === station.id;
      if (visibleWorldBounds && !pinnedStationIds.has(station.id)) {
        if (!pointInBounds(stationPoint.x, stationPoint.y, visibleWorldBounds, stationCullPad)) {
          return null;
        }
      }
      const passing = stationToLines.get(station.id);
      const stationColor =
        currentLine && passing?.some((l) => l.id === currentLine.id)
          ? currentLine.color
          : passing?.[0]?.color || '#64748b';
      const labelRect = labelPlacements[station.id];
      const isInterchangeStation = (stationLineCounts[station.id] || 0) > 1;
      const baseR = isInterchangeStation ? scaledInterchangeRadius : scaledNormalStationRadius;
      const dotNudge = !isInterchangeStation ? stationTrackNudges.get(station.id) : undefined;
      const nx = dotNudge ? dotNudge.dx : 0;
      const ny = dotNudge ? dotNudge.dy : 0;

      return (
        <Group
          key={station.id}
          id={station.id}
          ref={(node) => {
            if (node) {
              stationGroupNodeMapRef.current.set(station.id, node);
              node.draggable?.(canDragEditableNodesRef.current);
            } else {
              stationGroupNodeMapRef.current.delete(station.id);
            }
          }}
          name="touch-edit-node touch-station zoom-sized-dot"
          dragDistance={isCompact ? 8 : 3}
          x={stationPoint.x}
          y={stationPoint.y}
          draggable={canDragEditableNodesRef.current}
          onDragStart={() => canvasNodeHandlersRef.current.onStationDragStart(station.id)}
          onDragMove={(e) =>
            canvasNodeHandlersRef.current.onStationDragMove(
              station.id,
              { x: e.target.x(), y: e.target.y() },
              e.target,
              Boolean(e.evt?.altKey)
            )
          }
          onDragEnd={() => canvasNodeHandlersRef.current.onStationDragEnd()}
          onTap={(e) => canvasNodeHandlersRef.current.onStationTap(station, e)}
          onClick={(e) => canvasNodeHandlersRef.current.onStationClick(station, e)}
          onDblClick={(e) => canvasNodeHandlersRef.current.onStationDblClick(station, e)}
          onContextMenu={(e) => canvasNodeHandlersRef.current.onStationRightClick(e, station)}
        >
          {isCompact ? (
            <Circle
              radius={Math.max(scaledNormalStationRadius, 22 / (isAmapMode ? 1 : scale))}
              fill="rgba(0,0,0,0.001)"
            />
          ) : null}

          {(isSelected || isMergeTarget || isHighlighted) && (
            <Circle
              x={nx}
              y={ny}
              radius={baseR + (isMergeTarget || isHighlighted ? 7 : 5) * dotScale}
              fill={
                isMergeTarget
                  ? 'rgba(37, 99, 235, 0.14)'
                  : isHighlighted
                    ? 'rgba(245, 158, 11, 0.2)'
                    : 'transparent'
              }
              stroke={isMergeTarget ? '#10b981' : isHighlighted ? '#f59e0b' : '#3b82f6'}
              strokeWidth={2.2 * dotScale}
              listening={false}
              perfectDrawEnabled={false}
            />
          )}

          {(() => {
            const pendingStatus = pendingStationStatusMap.get(station.id);
            if (pendingStatus) {
              const pr = isInterchangeStation ? scaledInterchangeRadius : scaledNormalStationRadius * 1.05;
              const psw = isInterchangeStation
                ? scaledInterchangeStrokeWidth
                : Math.max(1.4 * dotScale, scaledNormalStationStrokeWidth);
              return (
                <Circle
                  x={isInterchangeStation ? 0 : nx}
                  y={isInterchangeStation ? 0 : ny}
                  radius={pr}
                  fill={canvasPalette.stationStroke}
                  stroke={isInterchangeStation ? darkOutline : stationColor}
                  strokeWidth={psw}
                  dash={[Math.max(2.2, 2.6 * dotScale), Math.max(1.7, 2.0 * dotScale)]}
                  opacity={pendingStatus === 'planned' ? 0.8 : 0.92}
                  perfectDrawEnabled={false}
                />
              );
            }
            return isInterchangeStation ? (
            (() => {
              const linesHere = passing || [];
              const plan = planInterchange(
                stylePreset.interchangeShape,
                stylePreset.interchangeOuterStroke,
                linesHere.map((l) => l.color)
              );
              const outerStrokeColor =
                plan.outerStroke === 'dark'
                  ? darkOutline
                  : plan.outerStroke === 'lineColor'
                    ? linesHere[0]?.color || stationColor
                    : 'transparent';

              if (plan.shape === 'curvedArrows') {
                const innerR = scaledInterchangeRadius * 0.42;
                const outerR = scaledInterchangeRadius * 0.72;
                return (
                  <>
                    <Circle
                      radius={scaledInterchangeRadius}
                      fill={canvasPalette.stationStroke}
                      shadowColor={canvasPalette.dotShadow}
                      shadowBlur={suppressShadows ? 0 : 6}
                      perfectDrawEnabled={false}
                    />
                    {plan.curvedArrows.map((arrow, i) => (
                      <Path
                        key={`arrow_${i}`}
                        data={buildCurvedArrowPath(0, 0, innerR, outerR, arrow)}
                        fill={arrow.color}
                        listening={false}
                        perfectDrawEnabled={false}
                      />
                    ))}
                    <Circle
                      radius={scaledInterchangeRadius}
                      fill="transparent"
                      stroke={outerStrokeColor}
                      strokeWidth={scaledInterchangeStrokeWidth}
                      listening={false}
                      perfectDrawEnabled={false}
                    />
                  </>
                );
              }

              if (plan.shape === 'lineColorArcs') {
                return (
                  <>
                    <Circle
                      radius={scaledInterchangeRadius}
                      fill={canvasPalette.stationStroke}
                      shadowColor={canvasPalette.dotShadow}
                      shadowBlur={suppressShadows ? 0 : 6}
                      perfectDrawEnabled={false}
                    />
                    {plan.sectors.map((s, i) => (
                      <Arc
                        key={`arc_${i}`}
                        innerRadius={Math.max(0, scaledInterchangeRadius - scaledInterchangeStrokeWidth)}
                        outerRadius={scaledInterchangeRadius}
                        angle={s.sweepDeg}
                        rotation={s.startDeg}
                        fill={s.color}
                        listening={false}
                        perfectDrawEnabled={false}
                      />
                    ))}
                  </>
                );
              }

              if (plan.shape === 'capsule') {
                const cap = computeCapsuleLayout(scaledInterchangeRadius, plan.colors);
                return (
                  <>
                    <Rect
                      x={-cap.width / 2}
                      y={-cap.height / 2}
                      width={cap.width}
                      height={cap.height}
                      cornerRadius={cap.cornerRadius}
                      fill={canvasPalette.stationStroke}
                      stroke={darkOutline}
                      strokeWidth={scaledInterchangeStrokeWidth}
                      shadowColor={canvasPalette.dotShadow}
                      shadowBlur={suppressShadows ? 0 : 6}
                      perfectDrawEnabled={false}
                    />
                    {cap.dots.map((dot, i) => (
                      <Circle
                        key={`cap_dot_${i}`}
                        x={dot.cx}
                        y={0}
                        radius={cap.dotRadius}
                        fill={dot.color}
                        listening={false}
                        perfectDrawEnabled={false}
                      />
                    ))}
                  </>
                );
              }

              if (plan.shape === 'hubCapsule') {
                const hub = computeHubCapsuleLayout(scaledInterchangeRadius, plan.colors);
                return (
                  <>
                    <Rect
                      x={-hub.width / 2}
                      y={-hub.height / 2}
                      width={hub.width}
                      height={hub.height}
                      cornerRadius={hub.cornerRadius}
                      fill={canvasPalette.stationStroke}
                      stroke={darkOutline}
                      strokeWidth={scaledInterchangeStrokeWidth}
                      shadowColor={canvasPalette.dotShadow}
                      shadowBlur={suppressShadows ? 0 : 6}
                      perfectDrawEnabled={false}
                    />
                    {hub.bars.map((bar, i) => (
                      <Rect
                        key={`hub_bar_${i}`}
                        x={bar.x}
                        y={bar.y}
                        width={hub.barWidth}
                        height={hub.barHeight}
                        cornerRadius={hub.barRadius}
                        fill={bar.color}
                        listening={false}
                        perfectDrawEnabled={false}
                      />
                    ))}
                  </>
                );
              }

              if (plan.shape === 'beckRing') {
                return (
                  <Circle
                    radius={scaledInterchangeRadius}
                    fill={canvasPalette.stationStroke}
                    stroke={darkOutline}
                    strokeWidth={scaledInterchangeStrokeWidth}
                    shadowColor={canvasPalette.dotShadow}
                    shadowBlur={suppressShadows ? 0 : 6}
                    perfectDrawEnabled={false}
                  />
                );
              }

              return (
                <>
                  <Circle
                    radius={scaledInterchangeRadius}
                    fill={canvasPalette.stationStroke}
                    stroke={darkOutline}
                    strokeWidth={scaledInterchangeStrokeWidth}
                    shadowColor={canvasPalette.dotShadow}
                    shadowBlur={suppressShadows ? 0 : 6}
                    perfectDrawEnabled={false}
                  />
                  <Circle
                    radius={scaledInterchangeInnerRadius}
                    fill="transparent"
                    stroke={darkOutline}
                    strokeWidth={scaledInterchangeStrokeWidth * 0.5}
                    listening={false}
                    perfectDrawEnabled={false}
                  />
                </>
              );
            })()
          ) : (() => {
            const tangentDeg = stationTangentAngles.get(station.id) || 0;
            if (stylePreset.stationShape === 'pill') {
              const pw = scaledNormalStationRadius * 1.15;
              const ph = scaledNormalStationRadius * 2.1;
              return (
                <Group x={nx} y={ny} rotation={tangentDeg}>
                  <Rect
                    x={-pw / 2}
                    y={-ph / 2}
                    width={pw}
                    height={ph}
                    cornerRadius={pw / 2}
                    fill={canvasPalette.stationStroke}
                    stroke={stationColor}
                    strokeWidth={scaledNormalStationStrokeWidth}
                    shadowEnabled={!suppressShadows}
                    shadowForStrokeEnabled={false}
                    shadowColor={suppressShadows ? undefined : canvasPalette.dotShadow}
                    shadowBlur={suppressShadows ? 0 : 4}
                    perfectDrawEnabled={false}
                  />
                </Group>
              );
            }

            if (stylePreset.stationShape === 'squarePill') {
              const size = scaledNormalStationRadius * 1.92;
              return (
                <Rect
                  x={nx - size / 2}
                  y={ny - size / 2}
                  width={size}
                  height={size}
                  cornerRadius={size * 0.28}
                  fill={canvasPalette.stationStroke}
                  stroke={stationColor}
                  strokeWidth={scaledNormalStationStrokeWidth}
                  shadowEnabled={!suppressShadows}
                  shadowForStrokeEnabled={false}
                  shadowColor={suppressShadows ? undefined : canvasPalette.dotShadow}
                  shadowBlur={suppressShadows ? 0 : 4}
                  perfectDrawEnabled={false}
                />
              );
            }

            if (stylePreset.stationShape === 'tick') {
              const tickLen = scaledNormalStationRadius * 1.85;
              const tickW = Math.max(scaledNormalStationStrokeWidth, scaledNormalStationRadius * 0.56);
              return (
                <Group x={nx} y={ny}>
                  <Circle
                    radius={Math.max(scaledNormalStationRadius * 1.65, 8 * dotScale)}
                    fill="rgba(0,0,0,0.001)"
                  />
                  <Group rotation={tangentDeg}>
                    <Line
                      points={[0, 0, 0, -tickLen]}
                      stroke={stationColor}
                      strokeWidth={tickW}
                      lineCap="butt"
                      listening={false}
                      perfectDrawEnabled={false}
                    />
                  </Group>
                </Group>
              );
            }

            return stylePreset.stationShape === 'ring' ? (
              <Circle
                x={nx}
                y={ny}
                radius={scaledNormalStationRadius}
                fill={canvasPalette.stationStroke}
                stroke={stationColor}
                strokeWidth={scaledNormalStationStrokeWidth}
                shadowEnabled={!suppressShadows}
                shadowForStrokeEnabled={false}
                shadowColor={suppressShadows ? undefined : canvasPalette.dotShadow}
                shadowBlur={suppressShadows ? 0 : 4}
                perfectDrawEnabled={false}
              />
            ) : (
              <Circle
                x={nx}
                y={ny}
                radius={scaledNormalStationRadius}
                fill={stationColor}
                stroke={canvasPalette.stationStroke}
                strokeWidth={scaledNormalStationStrokeWidth}
                shadowEnabled={!suppressShadows}
                shadowForStrokeEnabled={false}
                shadowColor={suppressShadows ? undefined : canvasPalette.dotShadow}
                shadowBlur={suppressShadows ? 0 : 4}
                perfectDrawEnabled={false}
              />
            );
          })();
          })()}

          {labelRect
            ? (() => {
                const labelMetrics = computeStationLabelMetrics({
                  name: station.name,
                  subName: showStationSubNames ? station.subName : undefined,
                  badges: station.badges,
                  fontSize: scaledFontSize,
                  labelScale,
                  minWidth: scaledStationLabelMinWidth,
                  minHeight: scaledStationLabelMinHeight
                });
                const badgeHaloColor = isAmapMode ? readableLabelShadow : canvasPalette.labelShadow;
                const primaryBoxH = labelMetrics.hasSubName
                  ? Math.ceil(Math.max(scaledFontSize, labelMetrics.badgeSize) * 1.2)
                  : labelRect.height;
                const primaryBoxY = labelMetrics.hasSubName
                  ? labelMetrics.primaryCenterY - primaryBoxH / 2
                  : 0;
                const subBoxH = labelMetrics.hasSubName ? Math.ceil(labelMetrics.subFontSize * 1.35) : 0;
                const subBoxY = labelMetrics.hasSubName ? labelMetrics.subCenterY - subBoxH / 2 : 0;
                return (
                  <Group
                    name="zoom-sized-label-rel"
                    x={labelRect.x - stationPoint.x}
                    y={labelRect.y - stationPoint.y}
                    listening={false}
                  >
                    <Text
                      text={station.name}
                      x={labelMetrics.hasBadges ? Math.max(0, labelMetrics.textEndX - labelMetrics.textWidth - 4) : 0}
                      y={primaryBoxY}
                      width={labelMetrics.hasBadges ? labelMetrics.textWidth + 4 : labelRect.width}
                      height={primaryBoxH}
                      fontSize={scaledFontSize}
                      fontStyle={`${mapSettings.dotLabelStyle.fontWeight}`}
                      fill={readableLabelText}
                      align={labelMetrics.hasBadges ? 'right' : 'center'}
                      verticalAlign="middle"
                      wrap="none"
                      stroke={isLargeGraph ? (isAmapMode ? readableLabelShadow : canvasPalette.labelShadow) : undefined}
                      strokeWidth={isLargeGraph ? Math.max(2, 2.5 * effectiveScale) : 0}
                      fillAfterStrokeEnabled={isLargeGraph}
                      shadowEnabled={!suppressShadows && !isLargeGraph}
                      shadowForStrokeEnabled={false}
                      shadowColor={
                        isLargeGraph || suppressShadows
                          ? undefined
                          : isAmapMode
                            ? readableLabelShadow
                            : canvasPalette.labelShadow
                      }
                      shadowBlur={suppressShadows || isLargeGraph ? 0 : isAmapMode ? 5 : isDarkCanvas ? 5 : 2}
                      shadowOpacity={suppressShadows || isLargeGraph ? 0 : 1}
                      perfectDrawEnabled={false}
                    />
                    {labelMetrics.hasSubName ? (
                      <Text
                        text={labelMetrics.subName}
                        x={0}
                        y={subBoxY}
                        width={labelRect.width}
                        height={subBoxH}
                        fontSize={labelMetrics.subFontSize}
                        fontStyle="500"
                        fill={readableSubLabelText}
                        align="center"
                        verticalAlign="middle"
                        wrap="none"
                        stroke={isLargeGraph ? (isAmapMode ? readableLabelShadow : canvasPalette.labelShadow) : undefined}
                        strokeWidth={isLargeGraph ? Math.max(1.5, 2 * effectiveScale) : 0}
                        fillAfterStrokeEnabled={isLargeGraph}
                        shadowEnabled={!suppressShadows && !isLargeGraph}
                        shadowForStrokeEnabled={false}
                        shadowColor={
                          isLargeGraph || suppressShadows
                            ? undefined
                            : isAmapMode
                              ? readableLabelShadow
                              : canvasPalette.labelShadow
                        }
                        shadowBlur={suppressShadows || isLargeGraph ? 0 : isAmapMode ? 4 : isDarkCanvas ? 4 : 1.5}
                        shadowOpacity={suppressShadows || isLargeGraph ? 0 : 0.9}
                        perfectDrawEnabled={false}
                      />
                    ) : null}
                    {labelMetrics.hasBadges ? (
                      <Shape
                        listening={false}
                        perfectDrawEnabled={false}
                        sceneFunc={(konvaCtx) => {
                          const rawCtx = (konvaCtx as any)._context as CanvasRenderingContext2D | undefined;
                          if (!rawCtx) return;
                          drawStationBadgesCanvas2d(
                            rawCtx,
                            labelMetrics.badges,
                            labelMetrics.badgesStartX,
                            labelMetrics.badgesY,
                            labelMetrics.badgeSize,
                            labelMetrics.badgeGap,
                            {
                              isDark: isDarkCanvas,
                              haloColor: badgeHaloColor
                            }
                          );
                        }}
                      />
                    ) : null}
                  </Group>
                );
              })()
            : null}
        </Group>
      );
    });
  }, [
    regularStations,
    stationDisplayPoints,
    selectedStationIds,
    mergeTargetStationId,
    highlightedStationId,
    visibleWorldBounds,
    pinnedStationIds,
    labelScale,
    stationToLines,
    currentLine,
    labelPlacements,
    stationLineCounts,
    scaledInterchangeRadius,
    scaledInterchangeInnerRadius,
    scaledInterchangeStrokeWidth,
    scaledNormalStationRadius,
    scaledNormalStationStrokeWidth,
    stationTrackNudges,
    stationTangentAngles,
    pendingStationStatusMap,
    showStationSubNames,
    readableSubLabelText,
    isCompact,
    isAmapMode,
    scale,
    dotScale,
    stylePreset,
    isDarkCanvas,
    canvasPalette,
    suppressShadows,
    scaledFontSize,
    scaledStationLabelMinWidth,
    scaledStationLabelMinHeight,
    mapSettings.dotLabelStyle.fontWeight,
    readableLabelText,
    readableLabelShadow,
    isLargeGraph,
    effectiveScale
  ]);

  const anchorStation = drawAnchorStationId ? stationById.get(drawAnchorStationId) || null : null;
  const drawSnapStation = drawSnapStationId ? stationById.get(drawSnapStationId) || null : null;

  const activeCanvasCursor =
    referenceBgCalibrating
      ? 'move'
      : pendingTransferFromId || routePickTarget
        ? 'crosshair'
        : hoveredTransferLinkId && !readOnly
          ? 'pointer'
          : isSpaceHeld || activeTool === 'pan'
            ? isDragging
              ? 'grabbing'
              : 'grab'
            : terrainEditMode
              ? terrainTool === 'select'
                ? 'default'
                : 'crosshair'
              : activeTool === 'draw'
                ? 'crosshair'
                : 'default';

  const openTransferLinkEditor = useCallback(
    (linkId: string) => {
      const link = (mapSettings.transferLinks || []).find((l) => l.id === linkId);
      if (!link) return;
      const stA = stationById.get(link.fromStationId);
      const stB = stationById.get(link.toStationId);
      if (!stA || !stB) return;
      const pA = stationDisplayPoints[stA.id] || { x: stA.x, y: stA.y };
      const pB = stationDisplayPoints[stB.id] || { x: stB.x, y: stB.y };
      const midScreen = worldToScreenPoint({ x: (pA.x + pB.x) / 2, y: (pA.y + pB.y) / 2 });
      setEditingTransferLink({
        linkId: link.id,
        x: midScreen.x,
        y: midScreen.y,
        label: link.label || ''
      });
    },
    [mapSettings.transferLinks, stationById, stationDisplayPoints, worldToScreenPoint]
  );

  const renderedTransferLinks = useMemo(() => {
    const rawLinks = mapSettings.transferLinks || [];
    if (rawLinks.length === 0) return null;
    const transferWidth = Math.max(2.3, scaledLineWidth * 0.56);
    const casingWidth = transferWidth + 3.4 * strokeScale;
    const dashArr = [5.5 * strokeScale, 4.5 * strokeScale];
    const hitStroke = Math.max(16, 16 / Math.max(0.35, viewportScaleForHit));
    const defaultStroke = isDarkCanvas ? '#cbd5e1' : '#475569';
    const labelFontSize = Math.max(9.5, 10.5 * labelScale);

    return rawLinks.map((link) => {
      const stA = stationById.get(link.fromStationId);
      const stB = stationById.get(link.toStationId);
      if (!stA || !stB || isJunctionStation(stA) || isJunctionStation(stB)) return null;
      const pA = stationDisplayPoints[stA.id] || { x: stA.x, y: stA.y };
      const pB = stationDisplayPoints[stB.id] || { x: stB.x, y: stB.y };
      const nA = (stationLineCounts[stA.id] || 0) <= 1 ? stationTrackNudges.get(stA.id) : undefined;
      const nB = (stationLineCounts[stB.id] || 0) <= 1 ? stationTrackNudges.get(stB.id) : undefined;
      const x1 = pA.x + (nA ? nA.dx : 0);
      const y1 = pA.y + (nA ? nA.dy : 0);
      const x2 = pB.x + (nB ? nB.dx : 0);
      const y2 = pB.y + (nB ? nB.dy : 0);
      const isHighlighted = hoveredTransferLinkId === link.id || editingTransferLink?.linkId === link.id;
      const midX = (x1 + x2) / 2;
      const midY = (y1 + y2) / 2;
      const pillW = link.label ? Math.ceil(estimateSingleLineTextWidth(link.label, labelFontSize) + 12 * labelScale) : 0;
      const pillH = link.label ? Math.ceil(labelFontSize + 7 * labelScale) : 0;

      const handleOpenEdit = (evt: any) => {
        if (readOnly) return;
        evt.cancelBubble = true;
        evt.evt?.preventDefault?.();
        closeAllFloatingMenus();
        const midScreen = worldToScreenPoint({ x: midX, y: midY });
        setEditingTransferLink({
          linkId: link.id,
          x: midScreen.x,
          y: midScreen.y,
          label: link.label || ''
        });
      };

      return (
        <Group key={`tl_${link.id}`}>
          <Line
            points={[x1, y1, x2, y2]}
            stroke={effectiveCanvasBg}
            strokeWidth={casingWidth}
            opacity={0.9}
            lineCap="round"
            listening={false}
            perfectDrawEnabled={false}
          />
          <Line
            points={[x1, y1, x2, y2]}
            stroke={isHighlighted ? '#2563eb' : defaultStroke}
            strokeWidth={isHighlighted ? transferWidth * 1.25 : transferWidth}
            dash={dashArr}
            lineCap="round"
            hitStrokeWidth={readOnly ? 0 : hitStroke}
            listening={!readOnly}
            perfectDrawEnabled={false}
            onMouseEnter={() => {
              if (!readOnly) setHoveredTransferLinkId(link.id);
            }}
            onMouseLeave={() => {
              setHoveredTransferLinkId((prev) => (prev === link.id ? null : prev));
            }}
            onClick={handleOpenEdit}
            onTap={handleOpenEdit}
            onContextMenu={handleOpenEdit}
          />
          {link.label ? (
            <Group
              x={midX - pillW / 2}
              y={midY - pillH / 2}
              listening={!readOnly}
              onClick={handleOpenEdit}
              onTap={handleOpenEdit}
              onContextMenu={handleOpenEdit}
              onMouseEnter={() => {
                if (!readOnly) setHoveredTransferLinkId(link.id);
              }}
              onMouseLeave={() => {
                setHoveredTransferLinkId((prev) => (prev === link.id ? null : prev));
              }}
            >
              <Rect
                width={pillW}
                height={pillH}
                cornerRadius={pillH / 2}
                fill={isDarkCanvas ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.95)'}
                stroke={isHighlighted ? '#2563eb' : isDarkCanvas ? 'rgba(148, 163, 184, 0.45)' : 'rgba(71, 85, 105, 0.35)'}
                strokeWidth={Math.max(0.8, 1 * labelScale)}
                dash={[3 * labelScale, 2 * labelScale]}
                perfectDrawEnabled={false}
              />
              <Text
                x={0}
                y={0}
                width={pillW}
                height={pillH}
                text={link.label}
                fontSize={labelFontSize}
                fontStyle="600"
                fill={isHighlighted ? '#2563eb' : isDarkCanvas ? '#e2e8f0' : '#334155'}
                align="center"
                verticalAlign="middle"
                listening={false}
                perfectDrawEnabled={false}
              />
            </Group>
          ) : null}
        </Group>
      );
    });
  }, [
    mapSettings.transferLinks,
    scaledLineWidth,
    strokeScale,
    viewportScaleForHit,
    isDarkCanvas,
    labelScale,
    stationById,
    stationDisplayPoints,
    stationLineCounts,
    stationTrackNudges,
    hoveredTransferLinkId,
    editingTransferLink?.linkId,
    effectiveCanvasBg,
    readOnly,
    closeAllFloatingMenus,
    worldToScreenPoint
  ]);

  // ==================== 第二阶段：框选多站悬浮规整栏状态与原子事务处理 ====================
  const selectedRegularStationCount = useMemo(() => {
    if (selectedStationIds.size < 2) return 0;
    let count = 0;
    selectedStationIds.forEach((id) => {
      const st = stationById.get(id);
      if (st && !isJunctionStation(st)) count += 1;
    });
    return count;
  }, [selectedStationIds, stationById]);

  const selectedInternalWaypointIds = useMemo(() => {
    if (selectedRegularStationCount < 2) return [] as string[];
    return findInternalWaypointSectionIds(sections, selectedStationIds);
  }, [selectedRegularStationCount, sections, selectedStationIds]);

  const interchangeAnchorIds = useMemo(() => {
    const set = new Set<string>();
    Object.entries(stationLineCounts).forEach(([id, count]) => {
      if (count >= 2) set.add(id);
    });
    return set;
  }, [stationLineCounts]);

  const commitBatchAlignResult = useCallback(
    (result: BatchAlignOperationResult, successMessage: string, noopMessage: string) => {
      const hasMoves = result.updates.size > 0;
      const hasClearedWps = result.clearWaypointSectionIds.length > 0;
      if (!hasMoves && !hasClearedWps) {
        message.info?.(noopMessage);
        return;
      }
      const clearWpSet = new Set(result.clearWaypointSectionIds);
      if (onApplyGraphTransaction) {
        onApplyGraphTransaction(
          (graph) => ({
            ...graph,
            stations: hasMoves
              ? graph.stations.map((st) => {
                  const pt = result.updates.get(st.id);
                  return pt ? { ...st, x: pt.x, y: pt.y } : st;
                })
              : graph.stations,
            sections: hasClearedWps
              ? graph.sections.map((sec) => (clearWpSet.has(sec.id) ? { ...sec, waypoints: [] } : sec))
              : graph.sections
          }),
          { recordHistory: true }
        );
      } else {
        onBeginInteraction?.();
        if (hasMoves && onUpdateStations) {
          onUpdateStations(
            stations.map((st) => {
              const pt = result.updates.get(st.id);
              return pt ? { ...st, x: pt.x, y: pt.y } : st;
            })
          );
        }
        if (hasClearedWps && onUpdateSection) {
          result.clearWaypointSectionIds.forEach((secId) => {
            onUpdateSection(secId, { waypoints: [] });
          });
        }
      }
      message.success?.(successMessage);
    },
    [onApplyGraphTransaction, onBeginInteraction, onUpdateSection, onUpdateStations, stations]
  );

  const handleBatchAlignStations = useCallback(
    (mode: StationAlignMode) => {
      if (readOnly || isAmapMode) return;
      const res = alignSelectedStations(stations, selectedStationIds, mode);
      const labelMap: Record<StationAlignMode, string> = isEn
        ? {
            left: 'Aligned left',
            centerX: 'Aligned horizontally',
            right: 'Aligned right',
            top: 'Aligned top',
            centerY: 'Aligned vertically',
            bottom: 'Aligned bottom'
          }
        : {
            left: '已左对齐',
            centerX: '已水平居中对齐',
            right: '已右对齐',
            top: '已顶对齐',
            centerY: '已垂直居中对齐',
            bottom: '已底对齐'
          };
      commitBatchAlignResult(
        res,
        isEn ? `${labelMap[mode]} (${res.stationCount} stations)` : `${labelMap[mode]} ${res.stationCount} 座车站`,
        isEn ? 'Selected stations are already aligned' : '选中车站已处于对齐位置'
      );
    },
    [readOnly, isAmapMode, stations, selectedStationIds, isEn, commitBatchAlignResult]
  );

  const handleBatchDistributeStations = useCallback(
    (axis: StationDistributeAxis) => {
      if (readOnly || isAmapMode) return;
      const res = distributeSelectedStations(stations, selectedStationIds, axis);
      commitBatchAlignResult(
        res,
        isEn
          ? `Distributed ${res.stationCount} stations ${axis === 'horizontal' ? 'horizontally' : 'vertically'}`
          : `已${axis === 'horizontal' ? '水平' : '垂直'}等距分布 ${res.stationCount} 座车站`,
        isEn ? 'Selected stations are already evenly spaced' : '选中车站间距已均匀分布'
      );
    },
    [readOnly, isAmapMode, stations, selectedStationIds, isEn, commitBatchAlignResult]
  );

  const handleBatchStraightenStations = useCallback(
    (options: StraightenStationsOptions) => {
      if (readOnly || isAmapMode) return;
      const res = straightenSelectedStations(stations, sections, selectedStationIds, {
        ...options,
        anchorStationIds: interchangeAnchorIds
      });
      const wpCount = res.clearWaypointSectionIds.length;
      const angleTag =
        typeof res.snappedAngleDeg === 'number'
          ? isEn
            ? ` at ${res.snappedAngleDeg}°`
            : `（${res.snappedAngleDeg}° 八方向）`
          : '';
      const wpTag =
        wpCount > 0
          ? isEn
            ? `, cleared ${wpCount} curved sections`
            : `，并清理 ${wpCount} 段拐点`
          : '';
      commitBatchAlignResult(
        res,
        isEn
          ? `Straightened ${res.stationCount} stations${angleTag}${wpTag}`
          : `已拉直 ${res.stationCount} 座车站${angleTag}${wpTag}`,
        isEn ? 'Selected stations are already straight' : '选中车站已处于标准直线位置'
      );
    },
    [readOnly, isAmapMode, stations, sections, selectedStationIds, interchangeAnchorIds, isEn, commitBatchAlignResult]
  );

  const handleClearSelectedInternalWaypoints = useCallback(() => {
    if (readOnly || isAmapMode) return;
    const clearIds = findInternalWaypointSectionIds(sections, selectedStationIds);
    commitBatchAlignResult(
      {
        updates: new Map(),
        clearWaypointSectionIds: clearIds,
        stationCount: selectedRegularStationCount
      },
      isEn ? `Cleared waypoints in ${clearIds.length} sections` : `已清理选中区间的 ${clearIds.length} 段途经点`,
      isEn ? 'No intermediate waypoints inside selection' : '选中区间内暂无多余途经点'
    );
  }, [readOnly, isAmapMode, sections, selectedStationIds, selectedRegularStationCount, isEn, commitBatchAlignResult]);

  return (
    <div
      ref={containerRef}
      onPointerMove={handleContainerPointerMove}
      onPointerLeave={hideCursorDot}
      onTouchCancel={handleTouchCancel}
      className={`metro-canvas-surface ${isDarkCanvas ? 'is-canvas-dark' : ''}`}
      data-map-mode={mapSettings.baseMap.mode}
      aria-busy={!canvasSceneReady}
      style={
        {
          width: '100%',
          height: '100%',
          '--metro-canvas-bg': effectiveCanvasBg,
          backgroundColor: effectiveCanvasBg
        } as React.CSSProperties
      }
    >
      {/* 0ms GPU 硬件直连跟随小圆点（仅在绘制模式空白区激活，重合既有站时自动隐身让位） */}
      <div ref={cursorDotDomRef} className="metro-draw-cursor-dot" style={{ opacity: 0 }} aria-hidden="true" />
      <div ref={alignBadgeDomRef} className="metro-align-badge" style={{ opacity: 0 }} aria-hidden="true" />
      {/* 移动端按住偏移 52px 瞄准连接杆与十字准星靶环（零重绘 GPU 跟随） */}
      <div ref={touchAimStemDomRef} className="metro-touch-aim-stem" style={{ opacity: 0 }} aria-hidden="true" />
      <div ref={touchAimDomRef} className="metro-touch-aim-reticle" style={{ opacity: 0 }} aria-hidden="true" />

      {/* 绘制模式下靠近既有站点的重合动作提示标 */}
      {!readOnly && activeTool === 'draw' && drawSnapStation && (() => {
        const screen = worldToScreenPoint(getDisplayPoint(drawSnapStation));
        const left = Math.max(72, Math.min(screen.x, stageSize.width - 72));
        const top = Math.max(54, screen.y - 18);
        let label = '';
        let dotColor = currentLine?.color || '#3b82f6';
        const isSnapJunction = isJunctionStation(drawSnapStation);
        if (!drawAnchorStationId) {
          label = isSnapJunction
            ? isEn
              ? 'Branch from junction'
              : '从分岔点引出支线'
            : isEn
              ? `Start from "${drawSnapStation.name}"`
              : `从「${drawSnapStation.name}」起笔`;
        } else if (drawAnchorStationId === drawSnapStation.id) {
          label = isEn ? 'Click to lift pen' : '点击抬笔结束当前段';
          dotColor = '#f59e0b';
        } else if (currentLine?.stationIds.includes(drawSnapStation.id)) {
          label = isSnapJunction
            ? isEn
              ? 'Merge & close at junction'
              : '汇入分岔点闭合'
            : isEn
              ? `Close loop to "${drawSnapStation.name}"`
              : `连接闭合至「${drawSnapStation.name}」`;
          dotColor = '#10b981';
        } else {
          label = isSnapJunction
            ? isEn
              ? 'Join at junction'
              : '接入分岔点合流'
            : isEn
              ? `Transfer at "${drawSnapStation.name}"`
              : `接入「${drawSnapStation.name}」换乘`;
          dotColor = '#3b82f6';
        }
        return (
          <div className="metro-draw-snap-badge" style={{ left, top }}>
            <span className="metro-draw-snap-badge__dot" style={{ backgroundColor: dotColor }} />
            <span>{label}</span>
          </div>
        );
      })()}

      {lines.length === 0 &&
        stations.length === 0 &&
        sections.length === 0 &&
        !isAmapMode &&
        !isLightCityMode &&
        !canvasBackgroundImage &&
        onCreateLine &&
        onStartWithAmap && (
          <CanvasStartPrompt
            language={language}
            onCreateLine={onCreateLine}
            onStartWithLightCity={onStartWithLightCity}
            onStartWithAmap={onStartWithAmap}
          />
        )}

      {isAmapMode && (
        <div
          ref={amapContainerRef}
          className="metro-amap-layer"
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 0,
            background: isDarkCanvas ? '#07111f' : '#eef6ff'
          }}
        />
      )}

      {!canvasSceneReady && (() => {
        const darkLoadingSurface =
          isDarkCanvas ||
          (isAmapMode && amapStyle === 'dark') ||
          (typeof document !== 'undefined' && document.body?.dataset?.interfaceTheme === 'dark');
        return (
        <div
          role="status"
          aria-live="polite"
          className="metro-map-loading"
          data-interface-theme={darkLoadingSurface ? 'dark' : 'light'}
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 1001,
            display: 'grid',
            placeItems: 'center',
            background: darkLoadingSurface ? '#0b1220' : '#f1f5f9',
            color: darkLoadingSurface ? '#e2e8f0' : '#475569'
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, maxWidth: 460, padding: 28, fontSize: 14.5, textAlign: 'center', lineHeight: 1.65 }}>
            {!amapError && <TransitTrackGlyph size="md" />}
            {amapError === AMAP_KEY_REQUIRED_ERROR ? (
              <>
                <span style={{ fontWeight: 600 }}>
                  {isEn
                    ? 'Personal AMap Web (JS API) Key Required'
                    : '需要配置个人高德 Web 端（JS API）Key'}
                </span>
                <span style={{ fontSize: 13, opacity: 0.85 }}>
                  {isEn
                    ? 'This map uses a geographic basemap. Add your personal AMap key (stored locally only) to load the map, or switch to Plain Canvas to keep editing all lines and stations.'
                    : '当前作品使用真实地理底图。请填写个人高德 Web 端（JS API）Key 加载底图，或直接转为纯画布继续编辑（全部线路与站点完整保留）。'}
                </span>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center', marginTop: 4 }}>
                  {onOpenAmapSettings ? (
                    <Button type="primary" onClick={onOpenAmapSettings}>
                      {isEn ? 'Configure AMap Key' : '配置个人高德 Key'}
                    </Button>
                  ) : null}
                  {onSwitchToPlainBaseMap ? (
                    <Button onClick={onSwitchToPlainBaseMap}>
                      {isEn ? 'Switch to Plain Canvas' : '转为纯画布继续'}
                    </Button>
                  ) : null}
                </div>
              </>
            ) : (
              <>
                <span>{amapError || (isEn ? 'Loading map and network…' : '正在加载地图与线网…')}</span>
                {amapError && (onOpenAmapSettings || onSwitchToPlainBaseMap) ? (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center', marginTop: 4 }}>
                    {onOpenAmapSettings ? (
                      <Button type="primary" onClick={onOpenAmapSettings}>
                        {isEn ? 'Check / Edit AMap Key' : '检查 / 修改高德 Key'}
                      </Button>
                    ) : null}
                    {onSwitchToPlainBaseMap ? (
                      <Button onClick={onSwitchToPlainBaseMap}>
                        {isEn ? 'Switch to Plain Canvas' : '转为纯画布继续'}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
        );
      })()}

      {/* 顶部三态主工具栏（桌面端居左上，移动端居顶居中，全程保持稳定 DOM 节点以支持横向滑动弹性反馈） */}
      <div className="metro-canvas-tools">
        <div
          ref={toolGroupRef}
          className="metro-tool-group"
          data-active-tool={terrainEditMode && activeTool !== 'pan' ? 'none' : activeTool}
          role="toolbar"
          aria-label="Canvas tools"
        >
          {[
            { key: 'select' as CanvasTool, shortcut: 'V', label: text.tools.select, icon: <SelectOutlined /> },
            { key: 'draw' as CanvasTool, shortcut: 'D', label: text.tools.draw, icon: <NodeIndexOutlined /> },
            { key: 'pan' as CanvasTool, shortcut: 'H', label: text.tools.pan, icon: <DragOutlined /> }
          ].map((tool, index) => {
            const active = activeTool === tool.key;
            return (
              <Tooltip
                key={tool.key}
                title={isCompact ? null : `${tool.label} (${tool.shortcut})`}
                placement="bottom"
                mouseEnterDelay={0.25}
              >
                <button
                  type="button"
                  className={`metro-tool-button ${active && !terrainEditMode ? 'is-active' : ''}`}
                  data-tool-index={index}
                  onClick={() => {
                    if (terrainEditMode && tool.key !== 'pan') {
                      setTerrainEditMode(false);
                      setTerrainDraftPoints([]);
                      setTerrainSnap(null);
                    }
                    setCanvasTool(tool.key);
                  }}
                  aria-label={tool.label}
                  aria-pressed={active && !terrainEditMode}
                >
                  <span className="metro-tool-button__icon">{tool.icon}</span>
                  <span className="metro-tool-button__label">{tool.label}</span>
                </button>
              </Tooltip>
            );
          })}
        </div>

        {!readOnly && !terrainEditMode && (isLightCityMode || activeTool === 'draw' || (!isAmapMode && Boolean(canvasBackgroundImage))) && (
          <div className="metro-canvas-tools__subrow">
            {isLightCityMode && (
              <button
                type="button"
                className="metro-draw-subbar__pill metro-lightcity-entry-btn"
                onClick={() => {
                  liftDrawingPen();
                  setReferenceBgCalibrating(false);
                  setSelectedStationIds(new Set());
                  setSelectedSectionId(null);
                  setSelectedWaypoint(null);
                  setArcEditorWaypoint(null);
                  setTerrainEditMode(true);
                }}
              >
                <CompassOutlined />
                <span>{isEn ? 'Edit Basemap' : '编辑底图'}</span>
              </button>
            )}

            {!isAmapMode && canvasBackgroundImage && !referenceBgCalibrating && (
              <button
                type="button"
                className="metro-draw-subbar__pill metro-lightcity-entry-btn"
                onClick={handleToggleReferenceBgCalibrating}
              >
                <DragOutlined />
                <span>{isEn ? 'Calibrate Reference' : '校准参考图'}</span>
              </button>
            )}

            {activeTool === 'draw' && (
              <div className="metro-draw-subbar" role="group" aria-label="绘制辅助选项">
                <Dropdown
                  trigger={['click']}
                  placement="bottomLeft"
                  menu={{
                    items: [
                      ...lines.map((line) => ({
                        key: line.id,
                        label: (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: line.id === currentLineId ? 700 : 500 }}>
                            <span style={{ width: 9, height: 9, borderRadius: '50%', backgroundColor: line.color, flexShrink: 0 }} />
                            <span>{line.name}</span>
                          </span>
                        ),
                        onClick: () => onSelectLine?.(line.id)
                      })),
                      ...(onCreateLine
                        ? [
                            ...(lines.length > 0 ? [{ type: 'divider' as const }] : []),
                            {
                              key: '__create_line__',
                              icon: <PlusOutlined />,
                              label: isEn ? 'New line…' : '新建线路…',
                              onClick: () => onCreateLine()
                            }
                          ]
                        : [])
                    ]
                  }}
                >
                  {currentLine ? (
                    <button
                      type="button"
                      className="metro-draw-subbar__line metro-draw-subbar__line-btn"
                      title={isEn ? 'Switch line' : '点击切换绘制线路'}
                    >
                      <span className="metro-draw-subbar__swatch" style={{ backgroundColor: currentLine.color }} />
                      <span>{currentLine.name}</span>
                      <DownOutlined style={{ fontSize: 9, opacity: 0.65 }} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="metro-draw-subbar__pill"
                      onClick={() => {
                        if (lines.length === 0 && onCreateLine) onCreateLine();
                      }}
                    >
                      {lines.length > 0
                        ? isEn
                          ? 'Select line ▾'
                          : '选择绘制线路 ▾'
                        : isEn
                          ? '+ Create first line'
                          : '+ 新建第一条线路'}
                    </button>
                  )}
                </Dropdown>
                {anchorStation ? (
                  <>
                    <span className="metro-draw-subbar__sep" />
                    <ElasticCapsuleTabs<'station' | 'bend'>
                      size="sm"
                      ariaLabel="落点模式切换"
                      value={drawWaypointSubmode ? 'bend' : 'station'}
                      onChange={(mode) => setDrawWaypointSubmode(mode === 'bend')}
                      options={[
                        { value: 'station', label: isEn ? 'Station' : '落站点' },
                        {
                          value: 'bend',
                          label: `${isEn ? 'Bend' : '打拐点'}${
                            drawPendingWaypoints.length > 0 ? ` (${drawPendingWaypoints.length})` : ''
                          }`
                        }
                      ]}
                    />
                    <button
                      type="button"
                      className="metro-draw-subbar__pill metro-draw-subbar__pill--lift"
                      onClick={liftDrawingPen}
                      title="收起虚线，随后可点任意站点从另一端延伸或拉支线 (右键 / Esc)"
                    >
                      {isEn ? 'Lift Pen' : '抬笔'}
                    </button>
                  </>
                ) : null}
              </div>
            )}
          </div>
        )}

        {!readOnly && isLightCityMode && terrainEditMode && (
          <LightCitySculptBar
            tool={terrainTool}
            onChangeTool={(next) => {
              setTerrainDraftPoints([]);
              setTerrainSnap(null);
              setTerrainLabelDraft(null);
              setTerrainTool(next);
            }}
            riverWidth={terrainRiverWidth}
            onChangeRiverWidth={setTerrainRiverWidth}
            waterSubKind={terrainWaterSubKind}
            onChangeWaterSubKind={setTerrainWaterSubKind}
            zoneSubKind={terrainZoneSubKind}
            onChangeZoneSubKind={setTerrainZoneSubKind}
            roadSubKind={terrainRoadSubKind}
            onChangeRoadSubKind={setTerrainRoadSubKind}
            labelSubKind={terrainLabelSubKind}
            onChangeLabelSubKind={setTerrainLabelSubKind}
            draftPointCount={terrainDraftPoints.length}
            onFinishDraft={(closeLoop) => {
              finishTerrainDraft(closeLoop);
              setTerrainSnap(null);
            }}
            onCancelDraft={() => {
              setTerrainDraftPoints([]);
              setTerrainSnap(null);
            }}
            selectedFeature={selectedTerrainFeature}
            onUpdateSelectedFeature={(patch) => {
              if (!selectedTerrainFeatureId) return;
              commitLightCityUpdate((cur) => ({
                ...cur,
                features: cur.features.map((f) =>
                  f.id === selectedTerrainFeatureId ? ({ ...f, ...patch } as LightCityFeature) : f
                )
              }));
            }}
            onDeleteSelectedFeature={deleteSelectedTerrainFeature}
            onRerollCity={handleRerollLightCity}
            onOpenTemplatePicker={() => onStartWithLightCity?.()}
            onExitSculpt={() => {
              setTerrainDraftPoints([]);
              setTerrainSnap(null);
              setSelectedTerrainFeatureId(null);
              setTerrainLabelDraft(null);
              setTerrainEditMode(false);
            }}
            language={language}
          />
        )}

        {!readOnly && selectedStationIds.size > 1 && (
          <div className="metro-multiselect-bar" onMouseDown={(e) => e.stopPropagation()}>
            <span>
              {isEn
                ? `${selectedStationIds.size} selected`
                : `已选 ${selectedStationIds.size} 站`}
            </span>
            <button
              type="button"
              className="metro-multiselect-bar__btn metro-multiselect-bar__btn--danger"
              onClick={deleteSelectedItems}
            >
              {isEn ? 'Delete' : '删除'}
            </button>
            <button
              type="button"
              className="metro-multiselect-bar__btn"
              onClick={() => setSelectedStationIds(new Set())}
            >
              {isEn ? 'Clear' : '取消'}
            </button>
          </div>
        )}
      </div>

      <RoutePlannerPanel
        open={routePlannerOpen}
        readOnly={readOnly}
        isCompact={isCompact}
        language={language}
        stations={stations}
        stationById={stationById}
        stationToLines={stationToLines}
        fromStationId={routeFromStationId}
        toStationId={routeToStationId}
        pickTarget={routePickTarget}
        planResult={routePlanResult}
        selectedOptionIndex={selectedRouteOptionIndex}
        hasNonOperatingTracks={hasMixedTrackBuildStates}
        includePlanned={effectiveIncludePlanned}
        onToggleIncludePlanned={(next) => {
          setSelectedRouteOptionIndex(0);
          setRouteIncludePlanned(next);
        }}
        onChangeFromStationId={(id) => {
          setSelectedRouteOptionIndex(0);
          setRouteFromStationId(id);
        }}
        onChangeToStationId={(id) => {
          setSelectedRouteOptionIndex(0);
          setRouteToStationId(id);
        }}
        onSwapStations={handleSwapRouteStations}
        onSetPickTarget={setRoutePickTarget}
        onSelectOptionIndex={setSelectedRouteOptionIndex}
        onFitRoute={() => fitRouteView(activeRouteOption)}
        onCenterOnStation={(stationId) => centerOnStation(stationId, true)}
        onClear={() => {
          setRouteFromStationId(null);
          setRouteToStationId(null);
          setRoutePickTarget(null);
          setSelectedRouteOptionIndex(0);
        }}
        onClose={() => {
          setRoutePlannerOpen(false);
          setRoutePickTarget(null);
        }}
      />

      {routePickTarget ? (
        <div className="metro-route-pick-banner" role="status" onMouseDown={(e) => e.stopPropagation()}>
          <span>
            {routePickTarget === 'from'
              ? isEn
                ? 'Click a station on the map to set as Origin'
                : '请在画布上点击一个站点设为起点'
              : isEn
                ? 'Click a station on the map to set as Destination'
                : '请在画布上点击一个站点设为终点'}
          </span>
          <button type="button" onClick={() => setRoutePickTarget(null)}>
            {isEn ? 'Cancel' : '取消'}
          </button>
        </div>
      ) : null}

      <MapLegendCard
        lines={lines}
        stations={stations}
        sections={sections}
        mapSettings={mapSettings}
        mapName={mapName}
        currentLineId={currentLineId}
        readOnly={readOnly}
        isCompact={isCompact}
        language={language}
        onSelectLine={(lineId) => onSelectLine?.(lineId)}
        onUpdateLegend={handleUpdateLegend}
      />

      {!readOnly &&
      !isAmapMode &&
      !terrainEditMode &&
      !referenceBgCalibrating &&
      !pendingTransferFromId &&
      !routePickTarget &&
      activeTool === 'select' &&
      selectedRegularStationCount >= 2 ? (
        <SelectionAlignBar
          stationCount={selectedRegularStationCount}
          internalWaypointSectionCount={selectedInternalWaypointIds.length}
          language={language}
          onAlign={handleBatchAlignStations}
          onDistribute={handleBatchDistributeStations}
          onStraighten={handleBatchStraightenStations}
          onClearInternalWaypoints={handleClearSelectedInternalWaypoints}
          onClearSelection={() => setSelectedStationIds(new Set())}
        />
      ) : null}

      {referenceBgCalibrating && !readOnly && !isAmapMode && canvasBackgroundImage ? (
        <div
          className="metro-ref-bg-bar"
          role="region"
          aria-label={isEn ? 'Calibrate reference image' : '校准参考底图'}
          onMouseDown={(e) => e.stopPropagation()}
          onWheel={(e) => e.stopPropagation()}
        >
          <span className="metro-ref-bg-bar__badge">
            <span className="metro-ref-bg-bar__dot" aria-hidden="true" />
            <span>{isEn ? 'Drag image to align' : '拖动底图对齐线路'}</span>
          </span>
          <span className="metro-ref-bg-bar__divider" aria-hidden="true" />
          <div className="metro-ref-bg-bar__control">
            <span className="metro-ref-bg-bar__label">{isEn ? 'Scale' : '缩放'}</span>
            <button
              type="button"
              className="metro-ref-bg-bar__step-btn"
              aria-label={isEn ? 'Decrease scale' : '缩小参考底图'}
              onClick={() => handleSetReferenceBgScale(canvasBackgroundImage.scale - 0.05)}
            >
              −
            </button>
            <input
              type="range"
              className="metro-ref-bg-bar__slider"
              aria-label={isEn ? 'Reference image scale' : '参考底图缩放比例'}
              min={REFERENCE_BG_MIN_SCALE}
              max={REFERENCE_BG_MAX_SCALE}
              step={0.01}
              value={canvasBackgroundImage.scale}
              onChange={(e) => handleSetReferenceBgScale(parseFloat(e.target.value))}
            />
            <button
              type="button"
              className="metro-ref-bg-bar__step-btn"
              aria-label={isEn ? 'Increase scale' : '放大参考底图'}
              onClick={() => handleSetReferenceBgScale(canvasBackgroundImage.scale + 0.05)}
            >
              +
            </button>
            <span className="metro-ref-bg-bar__value">{Math.round(canvasBackgroundImage.scale * 100)}%</span>
          </div>
          <span className="metro-ref-bg-bar__divider" aria-hidden="true" />
          <div className="metro-ref-bg-bar__control">
            <span className="metro-ref-bg-bar__label">{isEn ? 'Opacity' : '透明度'}</span>
            <input
              type="range"
              className="metro-ref-bg-bar__slider"
              aria-label={isEn ? 'Reference image opacity' : '参考底图透明度'}
              min={0.15}
              max={1}
              step={0.05}
              value={canvasBackgroundImage.opacity}
              onChange={(e) => handleSetReferenceBgOpacity(parseFloat(e.target.value))}
            />
            <span className="metro-ref-bg-bar__value">{Math.round(canvasBackgroundImage.opacity * 100)}%</span>
          </div>
          <div className="metro-ref-bg-bar__actions">
            <button
              type="button"
              className="metro-ref-bg-bar__ghost-btn"
              onClick={handleResetReferenceBgPlacement}
            >
              {isEn ? 'Reset' : '居中重置'}
            </button>
            <button
              type="button"
              className="metro-ref-bg-bar__done-btn"
              onClick={handleToggleReferenceBgCalibrating}
            >
              {isEn ? 'Done & Lock' : '完成锁定'}
            </button>
          </div>
        </div>
      ) : null}

      {pendingTransferFromId && !readOnly ? (
        <div className="metro-transfer-pick-banner" role="status" onMouseDown={(e) => e.stopPropagation()}>
          <span className="metro-transfer-pick-banner__dash" aria-hidden="true" />
          <span>
            {isEn
              ? `Link out-of-station transfer from "${stationById.get(pendingTransferFromId)?.name || ''}": click another station`
              : `正在为「${stationById.get(pendingTransferFromId)?.name || ''}」建立站外换乘：请点击另一座车站完成连接`}
          </span>
          <button
            type="button"
            className="metro-transfer-pick-banner__cancel"
            onClick={() => {
              setPendingTransferFromId(null);
              setTransferHoverWorld(null);
            }}
          >
            {isEn ? 'Cancel' : '取消 (Esc)'}
          </button>
        </div>
      ) : null}

      {editingTransferLink && !readOnly
        ? (() => {
            const link = (mapSettings.transferLinks || []).find((l) => l.id === editingTransferLink.linkId);
            if (!link) return null;
            const stA = stationById.get(link.fromStationId);
            const stB = stationById.get(link.toStationId);
            const popLeft = Math.max(12, Math.min(editingTransferLink.x - 124, stageSize.width - 260));
            const popTop = Math.max(12, Math.min(editingTransferLink.y + 14, stageSize.height - 210));
            const presets = isEn
              ? ['Out-of-station', 'Walk 3 min', 'Walk 5 min', '300m']
              : ['出站换乘', '步行约 3 分钟', '步行约 5 分钟', '300m'];
            return (
              <div
                className="metro-transfer-popover"
                role="dialog"
                aria-label={isEn ? 'Out-of-station transfer link' : '站外换乘虚线设置'}
                style={{ left: popLeft, top: popTop }}
                onMouseDown={(e) => e.stopPropagation()}
                onWheel={(e) => e.stopPropagation()}
              >
                <div className="metro-transfer-popover__head">
                  <span className="metro-transfer-popover__title">
                    {isEn ? 'Out-of-station Transfer' : '站外换乘虚线'}
                  </span>
                  <button
                    type="button"
                    className="metro-legend-card__icon-btn"
                    aria-label={isEn ? 'Close' : '关闭'}
                    onClick={() => setEditingTransferLink(null)}
                  >
                    <CloseOutlined style={{ fontSize: 11 }} />
                  </button>
                </div>
                <div className="metro-transfer-popover__stations">
                  <span style={{ fontWeight: 600 }}>{stA?.name || link.fromStationId}</span>
                  <span>⇄</span>
                  <span style={{ fontWeight: 600 }}>{stB?.name || link.toStationId}</span>
                </div>
                <input
                  type="text"
                  className="metro-transfer-popover__input"
                  maxLength={24}
                  autoFocus
                  value={editingTransferLink.label}
                  placeholder={isEn ? 'Optional label (e.g. Walk 4 min)' : '可选备注（如：步行 4 分钟 / 留空仅显示虚线）'}
                  onChange={(e) =>
                    setEditingTransferLink((prev) => (prev ? { ...prev, label: e.target.value } : null))
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleUpdateTransferLinkLabel(link.id, editingTransferLink.label);
                    } else if (e.key === 'Escape') {
                      setEditingTransferLink(null);
                    }
                  }}
                />
                <div className="metro-transfer-popover__presets">
                  {presets.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className="metro-transfer-popover__preset"
                      onClick={() =>
                        setEditingTransferLink((prev) => (prev ? { ...prev, label: preset } : null))
                      }
                    >
                      {preset}
                    </button>
                  ))}
                  {editingTransferLink.label ? (
                    <button
                      type="button"
                      className="metro-transfer-popover__preset"
                      onClick={() =>
                        setEditingTransferLink((prev) => (prev ? { ...prev, label: '' } : null))
                      }
                    >
                      {isEn ? 'Clear' : '清空'}
                    </button>
                  ) : null}
                </div>
                <div className="metro-transfer-popover__actions">
                  <button
                    type="button"
                    className="metro-transfer-popover__delete"
                    onClick={() => handleDeleteTransferLink(link.id)}
                  >
                    {isEn ? 'Delete link' : '删除连接'}
                  </button>
                  <button
                    type="button"
                    className="metro-transfer-popover__save"
                    onClick={() => handleUpdateTransferLinkLabel(link.id, editingTransferLink.label)}
                  >
                    {isEn ? 'Save' : '保存'}
                  </button>
                </div>
              </div>
            );
          })()
        : null}

      <CanvasHudOverlays
        language={language}
        readOnly={readOnly}
        isCompact={isCompact}
        isAmapMode={isAmapMode}
        scale={scale}
        amapZoomLabel={(amapRef.current?.getZoom?.() || mapSettings.baseMap.amap?.zoom || 11).toFixed(1)}
        mobileViewControlsHost={mobileViewControlsHost}
        searchOpen={searchOpen}
        searchQuery={searchQuery}
        searchResults={searchResults}
        searchInputRef={searchInputRef}
        stationToLines={stationToLines}
        legendVisible={Boolean(mapSettings.legend?.visible)}
        onToggleLegend={onMapSettingsChange ? handleToggleLegend : undefined}
        hudLabels={text}
        onChangeSearchQuery={setSearchQuery}
        onSetSearchOpen={setSearchOpen}
        onCenterOnStation={centerOnStation}
        onZoomOut={zoomOut}
        onZoomIn={zoomIn}
        onSetZoomPercent={setZoomPercent}
        onFitView={() => fitView()}
        onResetView={resetView}
        onOpenCheatsheet={() => setOnboardingState({ open: true, view: 'cheatsheet' })}
      />

      <Stage
        ref={stageRef}
        width={stageSize.width}
        height={stageSize.height}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onContextMenu={handleCanvasContextMenu}
        onWheel={handleWheel}
        style={{
          visibility: canvasSceneReady ? 'visible' : 'hidden',
          pointerEvents: canvasSceneReady ? 'auto' : 'none',
          cursor: activeCanvasCursor
        }}
      >
        {/* 底层独立静态底图 Layer（listening=false，无命中缓冲）：
            鼠标移动、悬停站点、绘制预览线、拖拽站点时此 Layer 零重绘；平移/缩放时直接贴预渲染羽化超采样位图或 Path2D 合批 */}
        <Layer listening={false}>
          {canvasSceneReady && (
            <>
              <Rect
                x={-50000}
                y={-50000}
                width={100000}
                height={100000}
                fill={isAmapMode ? 'rgba(0,0,0,0)' : effectiveCanvasBg}
                listening={false}
                perfectDrawEnabled={false}
              />
              {isLightCityMode && lightCity && !terrainEditMode && (
                <Shape
                  listening={false}
                  perfectDrawEnabled={false}
                  sceneFunc={(konvaCtx) => {
                    const rawCtx = (konvaCtx as any)._context as CanvasRenderingContext2D | undefined;
                    if (!rawCtx) return;
                    drawLightCityToCanvas2D({
                      ctx: rawCtx,
                      lightCity,
                      isDark: isDarkCanvas,
                      worldToCanvas: (pt) => pt,
                      worldScale: 1,
                      identityWorldTransform: true,
                      preferRaster: isMapInteractingRef.current || interactionSnapshotActiveRef.current
                    });
                  }}
                />
              )}
              {!isAmapMode && canvasBackgroundImage && !referenceBgCalibrating && (
                <KonvaImage
                  name="reference-bg-image"
                  image={canvasBackgroundImage.image}
                  x={canvasBackgroundImage.x}
                  y={canvasBackgroundImage.y}
                  width={canvasBackgroundImage.width}
                  height={canvasBackgroundImage.height}
                  opacity={canvasBackgroundImage.opacity}
                  listening={false}
                  perfectDrawEnabled={false}
                />
              )}
            </>
          )}
        </Layer>

        <Layer ref={mainNetworkLayerRef} opacity={activeRouteOption ? 0.24 : 1}>
          {canvasSceneReady && (
            <>
              <Shape
                ref={(node) => {
                  fastProxyShapeRef.current = node;
                  if (node && !interactionSnapshotActiveRef.current) {
                    node.visible?.(false);
                  }
                }}
                listening={false}
                perfectDrawEnabled={false}
                sceneFunc={(konvaCtx) => {
                  if (!interactionSnapshotActiveRef.current) return;
                  const scene = fastNetworkSceneRef.current;
                  const stage = stageRef.current;
                  const rawCtx = (konvaCtx as any)._context as CanvasRenderingContext2D | undefined;
                  if (!scene || !stage || !rawCtx) return;
                  const pos = stage.position();
                  const sx = stage.scaleX();
                  const sz = stageSizeRef.current;
                  if (!sz.width || !sz.height) return;
                  drawFastNetworkToCanvas2D(rawCtx, scene, {
                    x: pos.x,
                    y: pos.y,
                    scale: sx,
                    width: sz.width,
                    height: sz.height,
                    showAllJunctions: activeToolRef.current === 'draw'
                  });
                }}
              />
              <CanvasTerrainLayer
                readOnly={readOnly}
                isLightCityMode={isLightCityMode}
                lightCity={lightCity}
                lightCityPalette={lightCityPalette}
                terrainEditMode={terrainEditMode}
                terrainTool={terrainTool}
                activeTool={activeTool}
                isSpaceHeld={isSpaceHeld}
                viewportScaleForHit={viewportScaleForHit}
                selectedTerrainFeatureId={selectedTerrainFeatureId}
                selectedTerrainFeature={selectedTerrainFeature}
                terrainDraftPoints={terrainDraftPoints}
                terrainHoverWorld={terrainHoverWorld}
                terrainSnap={terrainSnap}
                terrainRiverWidth={terrainRiverWidth}
                terrainWaterSubKind={terrainWaterSubKind}
                terrainZoneSubKind={terrainZoneSubKind}
                terrainRoadSubKind={terrainRoadSubKind}
                isEn={isEn}
                onSelectTerrainFeatureId={setSelectedTerrainFeatureId}
                onSetTerrainLabelDraft={setTerrainLabelDraft}
                onCommitLightCityUpdate={commitLightCityUpdate}
              />

              {!readOnly && !isAmapMode && referenceBgCalibrating && canvasBackgroundImage && (() => {
                const invS = 1 / Math.max(0.25, viewportScaleForHit);
                const handleSz = 8 * invS;
                const w = canvasBackgroundImage.width;
                const h = canvasBackgroundImage.height;
                return (
                  <Group
                    name="reference-bg-calibrator"
                    x={canvasBackgroundImage.x}
                    y={canvasBackgroundImage.y}
                    draggable={!isSpaceHeld}
                    onDragMove={(e) => {
                      const nx = e.target.x();
                      const ny = e.target.y();
                      setCanvasBackgroundImage((prev) => (prev ? { ...prev, x: nx, y: ny } : null));
                    }}
                    onDragEnd={(e) => {
                      const nx = e.target.x();
                      const ny = e.target.y();
                      setCanvasBackgroundImage((prev) => (prev ? { ...prev, x: nx, y: ny } : null));
                    }}
                  >
                    <KonvaImage
                      image={canvasBackgroundImage.image}
                      x={0}
                      y={0}
                      width={w}
                      height={h}
                      opacity={canvasBackgroundImage.opacity}
                      perfectDrawEnabled={false}
                    />
                    <Rect
                      x={0}
                      y={0}
                      width={w}
                      height={h}
                      stroke="#2563eb"
                      strokeWidth={2 * invS}
                      dash={[8 * invS, 5 * invS]}
                      listening={false}
                      perfectDrawEnabled={false}
                    />
                    {[
                      [0, 0],
                      [w, 0],
                      [0, h],
                      [w, h]
                    ].map(([cx, cy], idx) => (
                      <Rect
                        key={`ref-corner-${idx}`}
                        x={cx - handleSz / 2}
                        y={cy - handleSz / 2}
                        width={handleSz}
                        height={handleSz}
                        cornerRadius={2 * invS}
                        fill="#ffffff"
                        stroke="#2563eb"
                        strokeWidth={1.8 * invS}
                        listening={false}
                        perfectDrawEnabled={false}
                      />
                    ))}
                  </Group>
                );
              })()}

              <Group
                ref={mainNetworkGroupRef}
                opacity={terrainEditMode ? 0.32 : referenceBgCalibrating ? 0.78 : 1}
              >
              {renderedTrackLines}

              {renderedTransferLinks}

              {renderedLineBadges}

              {/* 途经点控制柄：支持全局「默认隐藏途经点」开关（选中或调节圆弧时仍显示当前控制柄） */}
              {sections.map((section) => {
                const points = section.waypoints || [];
                if (!points.length) return null;
                if (
                  visibleWorldBounds &&
                  selectedWaypoint?.sectionId !== section.id &&
                  arcEditorWaypoint?.sectionId !== section.id &&
                  selectedSectionId !== section.id
                ) {
                  const secBounds = segmentBoundsBySectionId.get(section.id);
                  if (secBounds && !boundsIntersect(secBounds, visibleWorldBounds, 40)) {
                    return null;
                  }
                }
                const hideByDefault = Boolean(mapSettings.hideWaypoints);
                const visiblePoints = points
                  .map((pt, idx) => ({ pt, idx }))
                  .filter(({ pt, idx }) => {
                    const isActivelySelected =
                      (selectedWaypoint?.sectionId === section.id && selectedWaypoint?.waypointIndex === idx) ||
                      (arcEditorWaypoint?.sectionId === section.id && arcEditorWaypoint?.waypointIndex === idx);
                    if (isActivelySelected) return true;
                    if (hideByDefault) return false;
                    return !pt.hidden;
                  });
                if (!visiblePoints.length) return null;
                return visiblePoints.map(({ pt, idx }) => {
                  const waypointPoint = getWaypointDisplayPoint(pt);
                  const isSelectedWp =
                    (selectedWaypoint?.sectionId === section.id && selectedWaypoint?.waypointIndex === idx) ||
                    (arcEditorWaypoint?.sectionId === section.id && arcEditorWaypoint?.waypointIndex === idx);
                  const wpKey = `wp_${section.id}_${idx}`;
                  return (
                    <Circle
                      key={wpKey}
                      ref={(node) => {
                        if (node) {
                          waypointNodeMapRef.current.set(wpKey, node);
                          node.draggable?.(canDragEditableNodesRef.current);
                        } else {
                          waypointNodeMapRef.current.delete(wpKey);
                        }
                      }}
                      x={waypointPoint.x}
                      y={waypointPoint.y}
                      radius={isSelectedWp ? scaledWaypointRadius * 1.22 : scaledWaypointRadius}
                      fill={isSelectedWp ? (isDarkCanvas ? '#1e3a8a' : '#eff6ff') : canvasPalette.waypointFill}
                      stroke={pt.mode === 'arc' ? '#f59e0b' : canvasPalette.waypointStroke}
                      strokeWidth={isSelectedWp ? scaledWaypointStrokeWidth * 1.35 : scaledWaypointStrokeWidth}
                      hitStrokeWidth={14 / Math.max(0.35, viewportScaleForHit)}
                      shadowColor={canvasPalette.waypointShadow}
                      shadowBlur={suppressShadows ? 0 : 5}
                      perfectDrawEnabled={false}
                      name="touch-edit-node"
                      sectionId={section.id}
                      waypointIndex={idx}
                      draggable={canDragEditableNodesRef.current}
                      dragDistance={isCompact ? 8 : 3}
                      onClick={(e) => {
                        if (readOnly) return;
                        if (e.evt && e.evt.button !== undefined && e.evt.button !== 0) return;
                        e.cancelBubble = true;
                        commitInlineRenameIfNeeded();
                        if (activeTool === 'draw') {
                          const stage = e.target.getStage();
                          const pointer = stage?.getPointerPosition?.() || worldToScreenPoint(waypointPoint);
                          branchFromSectionAt(section, waypointPoint, pointer, {
                            atWaypointIndex: idx,
                            alsoConnectFromAnchor: Boolean(drawAnchorStationId)
                          });
                          return;
                        }
                        setSelectedWaypoint({ sectionId: section.id, waypointIndex: idx });
                        setSelectedSectionId(section.id);
                      }}
                      onTap={(e) => {
                        if (readOnly) return;
                        e.cancelBubble = true;
                        if (isCompact) {
                          commitInlineRenameIfNeeded();
                          closeAllFloatingMenus();
                          setSelectedStationIds(new Set());
                          setSelectedSectionId(section.id);
                          setSelectedWaypoint({ sectionId: section.id, waypointIndex: idx });
                          setArcEditorWaypoint({ sectionId: section.id, waypointIndex: idx });
                          return;
                        }
                        const pointer = e.target.getStage()?.getPointerPosition?.();
                        if (pointer) {
                          setArcEditorWaypoint(null);
                          setSectionContextMenu({
                            visible: true,
                            x: pointer.x,
                            y: pointer.y,
                            sectionKey: section.id,
                            waypointIndex: idx,
                            waypointOnly: true
                          });
                        }
                      }}
                      onDblClick={(e) => {
                        if (readOnly) return;
                        e.cancelBubble = true;
                        deleteWaypoint(section.id, idx);
                      }}
                      onDragStart={() => {
                        onBeginInteraction?.();
                        dragWaypointDraftRef.current = null;
                        setSelectedWaypoint({ sectionId: section.id, waypointIndex: idx });
                        setIsDraggingNode(true);
                      }}
                      onDragMove={(e) => {
                        updateWaypointImperativeOrState(
                          section.id,
                          idx,
                          e.target.x(),
                          e.target.y(),
                          Boolean(e.evt?.altKey),
                          e.target
                        );
                      }}
                      onDragEnd={commitWaypointDrag}
                      onContextMenu={(e) => {
                        if (readOnly) return;
                        e.evt.preventDefault();
                        e.cancelBubble = true;
                        const stage = e.target.getStage();
                        const pointer = stage?.getPointerPosition?.();
                        if (!pointer) return;
                        // 右键只弹一级菜单，先收起圆弧调整浮窗，避免两个弹窗叠在一起
                        setArcEditorWaypoint(null);
                        closeAllFloatingMenus();
                        setSectionContextMenu({
                          visible: true,
                          x: pointer.x,
                          y: pointer.y,
                          sectionKey: section.id,
                          waypointIndex: idx,
                          waypointOnly: true
                        });
                      }}
                    />
                  );
                });
              })}

              {/* 仅在一级菜单选择「调整圆弧」后才挂载圆弧半径拖拽拉杆 */}
              {!readOnly && activeWaypointArcGeometry && (
                <>
                  <Line
                    points={[
                      activeWaypointArcGeometry.prevPt.x,
                      activeWaypointArcGeometry.prevPt.y,
                      activeWaypointArcGeometry.currPt.x,
                      activeWaypointArcGeometry.currPt.y,
                      activeWaypointArcGeometry.nextPt.x,
                      activeWaypointArcGeometry.nextPt.y
                    ]}
                    stroke="#94a3b8"
                    strokeWidth={1.2 / Math.max(0.35, viewportScaleForHit)}
                    dash={[4, 4]}
                    listening={false}
                    perfectDrawEnabled={false}
                  />
                  {activeWaypointArcGeometry.handleInfo && (
                    <>
                      <Line
                        points={[
                          activeWaypointArcGeometry.currPt.x,
                          activeWaypointArcGeometry.currPt.y,
                          activeWaypointArcGeometry.handleInfo.handleX,
                          activeWaypointArcGeometry.handleInfo.handleY
                        ]}
                        stroke="#f59e0b"
                        strokeWidth={1.6 / Math.max(0.35, viewportScaleForHit)}
                        dash={[3, 3]}
                        listening={false}
                        perfectDrawEnabled={false}
                      />
                      <Circle
                        x={activeWaypointArcGeometry.handleInfo.handleX}
                        y={activeWaypointArcGeometry.handleInfo.handleY}
                        radius={Math.max(5.5, 7 / Math.max(0.45, viewportScaleForHit))}
                        fill="#f59e0b"
                        stroke="#ffffff"
                        strokeWidth={2 / Math.max(0.45, viewportScaleForHit)}
                        hitStrokeWidth={12 / Math.max(0.45, viewportScaleForHit)}
                        draggable
                        onDragStart={(e) => {
                          e.cancelBubble = true;
                          onBeginInteraction?.();
                          setIsDraggingNode(true);
                        }}
                        onDragMove={(e) => {
                          e.cancelBubble = true;
                          const stage = e.target.getStage();
                          const pointer = stage?.getPointerPosition?.();
                          if (!stage || !pointer) return;
                          const worldPointer = getPointerWorldPosition(stage, pointer);
                          const nextR = radiusFromCornerHandleDrag(
                            activeWaypointArcGeometry.prevPt,
                            activeWaypointArcGeometry.currPt,
                            activeWaypointArcGeometry.nextPt,
                            worldPointer
                          );
                          const updatedInfo = computeCornerHandleInfo(
                            activeWaypointArcGeometry.prevPt,
                            activeWaypointArcGeometry.currPt,
                            activeWaypointArcGeometry.nextPt,
                            nextR,
                            isAmapMode ? 22 : 22 / Math.max(0.3, scale)
                          );
                          if (updatedInfo) {
                            e.target.position({ x: updatedInfo.handleX, y: updatedInfo.handleY });
                          }
                          const curWps = getSectionWaypoints(activeWaypointArcGeometry.section.id);
                          const nextWps = curWps.map((item, i) =>
                            i === activeWaypointArcGeometry.waypointIndex
                              ? { ...item, mode: 'corner' as const, radius: nextR }
                              : item
                          );
                          dragWaypointDraftRef.current = {
                            sectionId: activeWaypointArcGeometry.section.id,
                            waypoints: nextWps
                          };
                          updateSectionKonvaLineImperative(
                            activeWaypointArcGeometry.section,
                            undefined,
                            nextWps
                          );
                          stage.batchDraw?.();
                        }}
                        onDragEnd={(e) => {
                          e.cancelBubble = true;
                          commitWaypointDrag();
                        }}
                      />
                    </>
                  )}
                </>
              )}

              {/* 常规车站与换乘符号（通过 useMemo 与 activeTool 彻底解耦，切换工具零重绘） */}
              {renderedRegularStations}

              {/* 隐形分岔/合流道岔点（全图仅 0~数个，按需在绘制或选中态显示） */}
              {!readOnly && junctionStations.map((station) => {
                const stationPoint = getDisplayPoint(station);
                const isSelected = selectedStationIds.has(station.id);
                const isDrawAnchor = drawAnchorStationId === station.id && activeTool === 'draw';
                const isDrawSnapped = drawSnapStationId === station.id && activeTool === 'draw';
                const isMergeTarget = mergeTargetStationId === station.id;
                const isHighlighted = highlightedStationId === station.id;
                if (visibleWorldBounds && !pinnedStationIds.has(station.id)) {
                  const stationCullPad = Math.max(180 * labelScale, 48);
                  if (!pointInBounds(stationPoint.x, stationPoint.y, visibleWorldBounds, stationCullPad)) {
                    return null;
                  }
                }
                const stationColor = getStationColor(station.id);
                const showJunctionHandle =
                  isSelected ||
                  isDrawAnchor ||
                  isDrawSnapped ||
                  isHighlighted ||
                  isMergeTarget ||
                  activeTool === 'draw' ||
                  (!mapSettings.hideWaypoints && Boolean(currentLine && currentLine.stationIds.includes(station.id)));
                const baseR = Math.max(4.5, 5.2 * dotScale);
                const diamondSize = Math.max(7.2, 8.2 * dotScale);

                return (
                  <Group
                    key={station.id}
                    id={station.id}
                    ref={(node) => {
                      if (node) {
                        stationGroupNodeMapRef.current.set(station.id, node);
                        node.draggable?.(canDragEditableNodesRef.current);
                      } else {
                        stationGroupNodeMapRef.current.delete(station.id);
                      }
                    }}
                    name="touch-edit-node touch-station zoom-sized-dot"
                    dragDistance={isCompact ? 8 : 3}
                    x={stationPoint.x}
                    y={stationPoint.y}
                    draggable={canDragEditableNodesRef.current}
                    onDragStart={() => canvasNodeHandlersRef.current.onStationDragStart(station.id)}
                    onDragMove={(e) =>
                      canvasNodeHandlersRef.current.onStationDragMove(
                        station.id,
                        { x: e.target.x(), y: e.target.y() },
                        e.target,
                        Boolean(e.evt?.altKey)
                      )
                    }
                    onDragEnd={() => canvasNodeHandlersRef.current.onStationDragEnd()}
                    onTap={(e) => canvasNodeHandlersRef.current.onStationTap(station, e)}
                    onClick={(e) => canvasNodeHandlersRef.current.onStationClick(station, e)}
                    onDblClick={(e) => canvasNodeHandlersRef.current.onStationDblClick(station, e)}
                    onContextMenu={(e) => canvasNodeHandlersRef.current.onStationRightClick(e, station)}
                  >
                    <Circle
                      radius={
                        isCompact
                          ? Math.max(scaledNormalStationRadius, 22 / (isAmapMode ? 1 : scale))
                          : Math.max(9 * dotScale, 11 / Math.max(0.35, isAmapMode ? 1 : scale))
                      }
                      fill="rgba(0,0,0,0.001)"
                    />
                    {(isSelected || isMergeTarget || isHighlighted) && (
                      <Circle
                        radius={baseR + (isMergeTarget || isHighlighted ? 7 : 5) * dotScale}
                        fill={
                          isMergeTarget
                            ? 'rgba(37, 99, 235, 0.14)'
                            : isHighlighted
                              ? 'rgba(245, 158, 11, 0.2)'
                              : 'transparent'
                        }
                        stroke={isMergeTarget ? '#10b981' : isHighlighted ? '#f59e0b' : '#3b82f6'}
                        strokeWidth={2.2 * dotScale}
                        listening={false}
                        perfectDrawEnabled={false}
                      />
                    )}
                    {showJunctionHandle ? (
                      <Rect
                        x={0}
                        y={0}
                        width={diamondSize}
                        height={diamondSize}
                        offsetX={diamondSize / 2}
                        offsetY={diamondSize / 2}
                        rotation={45}
                        cornerRadius={1.4 * dotScale}
                        fill={canvasPalette.stationStroke}
                        stroke={stationColor}
                        strokeWidth={Math.max(1.8, 2.1 * dotScale)}
                        shadowColor={canvasPalette.dotShadow}
                        shadowBlur={suppressShadows ? 0 : 4}
                        listening={false}
                        perfectDrawEnabled={false}
                      />
                    ) : null}
                  </Group>
                );
              })}
              </Group>
            </>
          )}
        </Layer>

        {/* 顶层纯命令式交互辅助层（直接 ref 引用，仅含极少辅助节点，重绘耗时 < 0.1ms） */}
        <Layer ref={overlayLayerRef} listening={false}>
          {canvasSceneReady && (
            <>
              {[0, 1, 2, 3].map((idx) => (
                <Line
                  key={`imp_guide_${idx}`}
                  ref={(node) => {
                    guideLineRefs.current[idx] = node;
                  }}
                  points={[]}
                  visible={false}
                  stroke={canvasPalette.activeGuide}
                  strokeWidth={1 / Math.max(0.4, viewportScaleForHit)}
                  dash={[6, 6]}
                  opacity={0.9}
                  listening={false}
                  perfectDrawEnabled={false}
                />
              ))}

              {[0, 1].map((idx) => (
                <Circle
                  key={`imp_align_target_${idx}`}
                  ref={(node) => {
                    alignTargetRingRefs.current[idx] = node;
                  }}
                  x={0}
                  y={0}
                  radius={12}
                  visible={false}
                  fill="rgba(5, 150, 105, 0.1)"
                  stroke={isDarkCanvas ? '#34d399' : '#059669'}
                  strokeWidth={2 / Math.max(0.4, viewportScaleForHit)}
                  dash={[4 / Math.max(0.4, viewportScaleForHit), 3 / Math.max(0.4, viewportScaleForHit)]}
                  listening={false}
                  perfectDrawEnabled={false}
                />
              ))}

              <Line
                ref={alignIntersectRef}
                points={[]}
                visible={false}
                stroke={isDarkCanvas ? '#34d399' : '#059669'}
                strokeWidth={1.8 / Math.max(0.4, viewportScaleForHit)}
                lineCap="round"
                listening={false}
                perfectDrawEnabled={false}
              />

              {[0, 1].map((idx) => (
                <Line
                  key={`imp_align_spacing_${idx}`}
                  ref={(node) => {
                    alignSpacingRefs.current[idx] = node;
                  }}
                  points={[]}
                  visible={false}
                  stroke={isDarkCanvas ? '#fbbf24' : '#d97706'}
                  strokeWidth={1.35 / Math.max(0.4, viewportScaleForHit)}
                  lineCap="round"
                  lineJoin="round"
                  listening={false}
                  perfectDrawEnabled={false}
                />
              ))}

              <Circle
                ref={tempDragWaypointRef}
                x={0}
                y={0}
                visible={false}
                radius={scaledWaypointRadius * 1.15}
                fill={isDarkCanvas ? '#1e3a8a' : '#eff6ff'}
                stroke={canvasPalette.waypointStroke}
                strokeWidth={scaledWaypointStrokeWidth}
                listening={false}
                perfectDrawEnabled={false}
              />

              {activeTool === 'draw' && (
                <>
                  {(() => {
                    const rings: JSX.Element[] = [];
                    const addHighlightRing = (stId: string | null, isSnap: boolean) => {
                      if (!stId) return;
                      const st = stationById.get(stId);
                      if (!st) return;
                      const pt = getDisplayPoint(st);
                      const isJunc = isJunctionStation(st);
                      const isIc = !isJunc && (stationLineCounts[st.id] || 0) > 1;
                      const nudge = !isIc && !isJunc ? stationTrackNudges.get(st.id) : undefined;
                      const baseR = isJunc
                        ? Math.max(4.5, 5.2 * dotScale)
                        : isIc
                          ? scaledInterchangeRadius
                          : scaledNormalStationRadius;
                      rings.push(
                        <Circle
                          key={isSnap ? `draw_snap_ring_${st.id}` : `draw_anchor_ring_${st.id}`}
                          x={pt.x + (nudge ? nudge.dx : 0)}
                          y={pt.y + (nudge ? nudge.dy : 0)}
                          radius={baseR + (isSnap ? 7 : 5) * dotScale}
                          fill={isSnap ? 'rgba(37, 99, 235, 0.14)' : 'transparent'}
                          stroke={currentLine?.color || '#2563eb'}
                          strokeWidth={2.2 * dotScale}
                          dash={isSnap ? undefined : [4, 3]}
                          listening={false}
                          perfectDrawEnabled={false}
                        />
                      );
                    };
                    if (drawAnchorStationId && drawAnchorStationId !== drawSnapStationId) {
                      addHighlightRing(drawAnchorStationId, false);
                    }
                    if (drawSnapStationId) {
                      addHighlightRing(drawSnapStationId, true);
                    }
                    return rings;
                  })()}
                  <Line
                    ref={drawingPreviewLineRef}
                    points={drawingPointsRef.current}
                    visible={Boolean(drawAnchorStationId && drawingPointsRef.current.length >= 4)}
                    stroke={currentLine?.color || canvasPalette.drawingLine}
                    strokeWidth={Math.max(2.5, scaledLineWidth * 0.8)}
                    lineCap="round"
                    lineJoin="round"
                    dash={[6, 5]}
                    opacity={0.85}
                    listening={false}
                    perfectDrawEnabled={false}
                  />
                  {drawPendingWaypoints.map((wp, idx) => {
                    const p = getWaypointDisplayPoint(wp);
                    return (
                      <Circle
                        key={`pending_wp_${idx}`}
                        x={p.x}
                        y={p.y}
                        radius={scaledWaypointRadius * 0.9}
                        fill={canvasPalette.waypointFill}
                        stroke={currentLine?.color || '#2563eb'}
                        strokeWidth={2}
                        listening={false}
                        perfectDrawEnabled={false}
                      />
                    );
                  })}
                </>
              )}

              {marqueeWorldRect && (
                <Rect
                  x={Math.min(marqueeWorldRect.x1, marqueeWorldRect.x2)}
                  y={Math.min(marqueeWorldRect.y1, marqueeWorldRect.y2)}
                  width={Math.abs(marqueeWorldRect.x2 - marqueeWorldRect.x1)}
                  height={Math.abs(marqueeWorldRect.y2 - marqueeWorldRect.y1)}
                  fill="rgba(37, 99, 235, 0.09)"
                  stroke="#3b82f6"
                  strokeWidth={1.2 / Math.max(0.35, viewportScaleForHit)}
                  dash={[5, 4]}
                  listening={false}
                  perfectDrawEnabled={false}
                />
              )}

              {pendingTransferFromId &&
                (() => {
                  const st = stationById.get(pendingTransferFromId);
                  if (!st) return null;
                  const pt = stationDisplayPoints[st.id] || { x: st.x, y: st.y };
                  const nudge = (stationLineCounts[st.id] || 0) <= 1 ? stationTrackNudges.get(st.id) : undefined;
                  const sx = pt.x + (nudge ? nudge.dx : 0);
                  const sy = pt.y + (nudge ? nudge.dy : 0);
                  return (
                    <>
                      <Circle
                        x={sx}
                        y={sy}
                        radius={Math.max(10, scaledInterchangeRadius + 5 * dotScale)}
                        fill="rgba(37, 99, 235, 0.14)"
                        stroke="#2563eb"
                        strokeWidth={2 * dotScale}
                        dash={[4 * dotScale, 3 * dotScale]}
                        listening={false}
                        perfectDrawEnabled={false}
                      />
                      {transferHoverWorld ? (
                        <Line
                          points={[sx, sy, transferHoverWorld.x, transferHoverWorld.y]}
                          stroke="#2563eb"
                          strokeWidth={Math.max(2.4, scaledLineWidth * 0.56)}
                          dash={[6 * strokeScale, 4.5 * strokeScale]}
                          lineCap="round"
                          opacity={0.9}
                          listening={false}
                          perfectDrawEnabled={false}
                        />
                      ) : null}
                    </>
                  );
                })()}
            </>
          )}
        </Layer>

        {/* 乘车路径规划高亮叠加层（工作台与广场通用：按真实圆弧与并行偏移精准发光高亮，并置顶展示起/换/终点） */}
        {canvasSceneReady && activeRouteOption ? (
          <Layer listening={false}>
            {(() => {
              const invScale = isAmapMode ? 1 : 1 / Math.max(0.22, viewportScaleForHit);
              const coreWidth = Math.max(scaledLineWidth * 1.45, 5.2 * invScale);
              const haloWidth = coreWidth + 9 * invScale;
              const segById = new Map(preparedLineSegments.map((seg) => [seg.section.id, seg]));
              const transferSet = new Set(activeRouteOption.transferStationIds);
              const originId = routeFromStationId || activeRouteOption.legs[0]?.fromStationId;
              const destId = routeToStationId || activeRouteOption.legs[activeRouteOption.legs.length - 1]?.toStationId;

              const highlightedTracks: React.ReactNode[] = [];
              activeRouteOption.legs.forEach((leg, legIdx) => {
                leg.sectionIds.forEach((secId, sIdx) => {
                  const seg = segById.get(secId);
                  if (!seg || seg.renderFlat.length < 4) return;
                  highlightedTracks.push(
                    <React.Fragment key={`rt-seg-${legIdx}-${sIdx}-${secId}`}>
                      <Line
                        points={seg.renderFlat}
                        stroke={seg.line.color}
                        strokeWidth={haloWidth}
                        opacity={0.26}
                        lineCap="round"
                        lineJoin="round"
                        listening={false}
                        perfectDrawEnabled={false}
                      />
                      <Line
                        points={seg.renderFlat}
                        stroke={seg.line.color}
                        strokeWidth={coreWidth}
                        lineCap="round"
                        lineJoin="round"
                        listening={false}
                        perfectDrawEnabled={false}
                      />
                    </React.Fragment>
                  );
                });
              });

              (activeRouteOption.outOfStationTransfers || []).forEach((walk, wIdx) => {
                const stA = stationById.get(walk.fromStationId);
                const stB = stationById.get(walk.toStationId);
                if (!stA || !stB) return;
                const pA = stationDisplayPoints[stA.id] || { x: stA.x, y: stA.y };
                const pB = stationDisplayPoints[stB.id] || { x: stB.x, y: stB.y };
                highlightedTracks.push(
                  <React.Fragment key={`rt-walk-${wIdx}-${walk.linkId}`}>
                    <Line
                      points={[pA.x, pA.y, pB.x, pB.y]}
                      stroke="#2563eb"
                      strokeWidth={haloWidth * 0.72}
                      opacity={0.22}
                      lineCap="round"
                      listening={false}
                      perfectDrawEnabled={false}
                    />
                    <Line
                      points={[pA.x, pA.y, pB.x, pB.y]}
                      stroke="#2563eb"
                      strokeWidth={Math.max(3 * invScale, coreWidth * 0.65)}
                      dash={[7 * invScale, 5 * invScale]}
                      lineCap="round"
                      listening={false}
                      perfectDrawEnabled={false}
                    />
                  </React.Fragment>
                );
              });

              const stopColorByStation = new Map<string, string>();
              activeRouteOption.legs.forEach((leg) => {
                leg.stopStationIds.forEach((sid) => {
                  if (!stopColorByStation.has(sid)) stopColorByStation.set(sid, leg.lineColor);
                });
              });
              (activeRouteOption.outOfStationTransfers || []).forEach((walk) => {
                if (!stopColorByStation.has(walk.fromStationId)) stopColorByStation.set(walk.fromStationId, '#2563eb');
                if (!stopColorByStation.has(walk.toStationId)) stopColorByStation.set(walk.toStationId, '#2563eb');
              });

              const stopNodes: React.ReactNode[] = [];
              const badgeRadius = 11.5 * invScale;
              const fontSize = Math.round(11 * invScale * 10) / 10;
              const nameFontSize = Math.round(13.5 * invScale * 10) / 10;

              stopColorByStation.forEach((color, sid) => {
                const st = stationById.get(sid);
                if (!st || isJunctionStation(st)) return;
                const pt = stationDisplayPoints[sid] || { x: st.x, y: st.y };
                const isOrigin = sid === originId;
                const isDest = sid === destId;
                const isTransfer = transferSet.has(sid);
                const isMajor = isOrigin || isDest || isTransfer;

                if (!isMajor) {
                  stopNodes.push(
                    <Circle
                      key={`rt-dot-${sid}`}
                      x={pt.x}
                      y={pt.y}
                      radius={Math.max(3.6 * invScale, scaledLineWidth * 0.65)}
                      fill="#ffffff"
                      stroke={color}
                      strokeWidth={Math.max(2 * invScale, 2.2)}
                      listening={false}
                      perfectDrawEnabled={false}
                    />
                  );
                  return;
                }

                const badgeFill = isOrigin ? '#10b981' : isDest ? '#ef4444' : '#ffffff';
                const badgeStroke = isOrigin || isDest ? '#ffffff' : '#2563eb';
                const badgeTextColor = isOrigin || isDest ? '#ffffff' : '#2563eb';
                const badgeGlyph = isOrigin ? (isEn ? 'S' : '起') : isDest ? (isEn ? 'E' : '终') : isEn ? 'T' : '换';
                const labelOffsetY = -(badgeRadius + nameFontSize + 5 * invScale);

                stopNodes.push(
                  <Group key={`rt-major-${sid}`} x={pt.x} y={pt.y} listening={false}>
                    <Circle
                      radius={badgeRadius + 4 * invScale}
                      fill={isOrigin ? '#10b981' : isDest ? '#ef4444' : '#2563eb'}
                      opacity={0.22}
                      listening={false}
                      perfectDrawEnabled={false}
                    />
                    <Circle
                      radius={badgeRadius}
                      fill={badgeFill}
                      stroke={badgeStroke}
                      strokeWidth={2.4 * invScale}
                      listening={false}
                      perfectDrawEnabled={false}
                    />
                    <Text
                      x={-badgeRadius}
                      y={-fontSize * 0.52}
                      width={badgeRadius * 2}
                      align="center"
                      text={badgeGlyph}
                      fontSize={fontSize}
                      fontStyle="bold"
                      fill={badgeTextColor}
                      listening={false}
                      perfectDrawEnabled={false}
                    />
                    <Text
                      x={-110 * invScale}
                      y={labelOffsetY}
                      width={220 * invScale}
                      align="center"
                      text={st.name}
                      fontSize={nameFontSize}
                      fontStyle="bold"
                      fill={isDarkCanvas ? '#f8fafc' : '#0f172a'}
                      stroke={isDarkCanvas ? '#0b1220' : '#ffffff'}
                      strokeWidth={4 * invScale}
                      fillAfterStrokeEnabled
                      listening={false}
                      perfectDrawEnabled={false}
                    />
                  </Group>
                );
              });

              return (
                <>
                  {highlightedTracks}
                  {stopNodes}
                </>
              );
            })()}
          </Layer>
        ) : null}

        {renderStageOverlay
          ? renderStageOverlay({
              scale: viewportScaleForHit,
              isAmapMode,
              isDarkCanvas,
              getStationDisplayPoint: getDisplayPoint,
              getWaypointDisplayPoint
            })
          : null}
      </Stage>

      {/* 底图造景态：行内片区/水系地名输入框（移动端自动吸附在软键盘上方） */}
      {!readOnly && terrainLabelDraft && (() => {
        const screen = worldToScreenPoint({ x: terrainLabelDraft.x, y: terrainLabelDraft.y });
        const left = Math.max(96, Math.min(screen.x, stageSize.width - 96));
        const top = Math.max(58, Math.min(screen.y - 18, stageSize.height - 24));
        return (
          <div
            className={`metro-inline-rename${isCompact ? ' is-mobile-docked' : ''}`}
            style={isCompact ? undefined : { left, top }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <input
              ref={terrainLabelInputRef}
              className="metro-inline-rename__input"
              value={terrainLabelDraft.value}
              maxLength={24}
              placeholder="输入片区或河流名称…"
              onChange={(e) =>
                setTerrainLabelDraft((prev) => (prev ? { ...prev, value: e.target.value } : null))
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitTerrainLabelDraft();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setTerrainLabelDraft(null);
                }
              }}
            />
            {isCompact ? (
              <button
                type="button"
                className="metro-inline-rename__btn"
                onClick={() => setTerrainLabelDraft(null)}
                aria-label="取消"
              >
                <CloseOutlined />
              </button>
            ) : null}
            <button
              type="button"
              className="metro-inline-rename__btn metro-inline-rename__btn--ok"
              onClick={commitTerrainLabelDraft}
              aria-label="确认片区地名"
            >
              <CheckOutlined />
            </button>
          </div>
        );
      })()}

      {/* 非阻塞行内站点命名浮层（移动端自动贴合虚拟键盘正上方，杜绝输入法遮挡） */}
      {!readOnly && inlineRename && (() => {
        const st = stationById.get(inlineRename.stationId);
        if (!st) return null;
        const screen = worldToScreenPoint(getDisplayPoint(st));
        const left = Math.max(96, Math.min(screen.x, stageSize.width - 96));
        const top = Math.max(58, Math.min(screen.y - 18, stageSize.height - 24));
        return (
          <div
            className={`metro-inline-rename${isCompact ? ' is-mobile-docked' : ''}`}
            style={isCompact ? undefined : { left, top }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <input
              ref={inlineRenameInputRef}
              className="metro-inline-rename__input"
              value={inlineRename.value}
              maxLength={32}
              placeholder="输入站名…"
              onChange={(e) =>
                setInlineRename((prev) => (prev ? { ...prev, value: e.target.value } : null))
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitInlineRenameIfNeeded();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setInlineRename(null);
                }
              }}
            />
            <button
              type="button"
              className="metro-inline-rename__btn"
              onClick={handleTranslateInlineRename}
              disabled={translatingInline}
              title="AI 翻译为英文站名"
            >
              <TranslationOutlined />
            </button>
            {isCompact ? (
              <button
                type="button"
                className="metro-inline-rename__btn"
                onClick={() => setInlineRename(null)}
                aria-label="取消改名"
              >
                <CloseOutlined />
              </button>
            ) : null}
            <button
              type="button"
              className="metro-inline-rename__btn metro-inline-rename__btn--ok"
              onClick={commitInlineRenameIfNeeded}
              aria-label="确认站名"
            >
              <CheckOutlined />
            </button>
          </div>
        );
      })()}

      <CanvasSelectionModals
        readOnly={readOnly}
        isCompact={isCompact}
        isEn={isEn}
        terrainEditMode={terrainEditMode}
        hasInlineRename={Boolean(inlineRename)}
        hasArcEditorWaypoint={Boolean(arcEditorWaypoint)}
        activeTool={activeTool}
        lines={lines}
        stations={stations}
        lineById={lineById}
        stationById={stationById}
        sectionById={sectionById}
        currentLineId={currentLineId}
        currentLine={currentLine}
        mapSettings={mapSettings}
        stageSize={stageSize}
        selectedStationIds={selectedStationIds}
        selectedSectionId={selectedSectionId}
        mobileLabelPosOpen={mobileLabelPosOpen}
        parallelMetaBySectionId={parallelMetaBySectionId}
        lastSectionTap={lastSectionTapRef.current}
        activeWaypointArcGeometry={activeWaypointArcGeometry}
        canvasBackgroundColor={canvasBackgroundColor}
        canvasColorModal={canvasColorModal}
        stationInfoModal={stationInfoModal}
        imageInputRef={imageInputRef}
        getStationColor={getStationColor}
        getSectionWaypoints={getSectionWaypoints}
        writeSectionWaypoints={writeSectionWaypoints}
        worldToScreenPoint={worldToScreenPoint}
        requireSelectedLineForDraw={requireSelectedLineForDraw}
        onSelectLine={onSelectLine}
        onBeginInteraction={onBeginInteraction}
        onUpdateStation={onUpdateStation}
        onDeleteStation={onDeleteStation}
        onRemoveStationFromLine={onRemoveStationFromLine}
        onDeleteSection={onDeleteSection}
        onUpdateSectionStatus={onUpdateSection ? handleUpdateSectionStatus : undefined}
        onSetSelectedStationIds={setSelectedStationIds}
        onSetSelectedSectionId={setSelectedSectionId}
        onSetActiveTool={setActiveTool}
        onSetDrawAnchorStationId={setDrawAnchorStationId}
        onSetDrawPendingWaypoints={setDrawPendingWaypoints}
        onSetInlineRename={setInlineRename}
        onToggleMobileLabelPosOpen={() => setMobileLabelPosOpen((v) => !v)}
        onInsertStationIntoSectionAt={insertStationIntoSectionAt}
        onBranchFromSectionAt={branchFromSectionAt}
        onReorderParallelSection={handleReorderParallelSection}
        onSetSelectedWaypoint={setSelectedWaypoint}
        onSetArcEditorWaypoint={setArcEditorWaypoint}
        onDeleteWaypoint={deleteWaypoint}
        onSetCanvasColorModal={setCanvasColorModal}
        onConfirmCanvasColor={handleConfirmCanvasColor}
        onImportImage={handleImportImage}
        onSetStationInfoModal={setStationInfoModal}
        onSaveStationNote={handleSaveStationNote}
        translatingSubName={translatingSubName}
        onTranslateStationSubName={handleTranslateStationSubName}
        onSetRouteOrigin={handleSetRouteOrigin}
        onSetRouteDestination={handleSetRouteDestination}
      />

      <CanvasContextMenus
        isCompact={isCompact}
        isEn={isEn}
        lines={lines}
        stations={stations}
        lineById={lineById}
        sectionById={sectionById}
        currentLineId={currentLineId}
        currentLine={currentLine}
        mapSettings={mapSettings}
        stageSize={stageSize}
        canvasBackgroundColor={canvasBackgroundColor}
        hasReferenceBgImage={Boolean(canvasBackgroundImage)}
        referenceBgOpacity={canvasBackgroundImage?.opacity ?? 0.8}
        referenceBgCalibrating={referenceBgCalibrating}
        canvasContextMenu={canvasContextMenu}
        sectionContextMenu={sectionContextMenu}
        stationContextMenu={stationContextMenu}
        parallelMetaBySectionId={parallelMetaBySectionId}
        stageRef={stageRef}
        imageInputRef={imageInputRef}
        getStationColor={getStationColor}
        getSectionWaypoints={getSectionWaypoints}
        writeSectionWaypoints={writeSectionWaypoints}
        getWaypointDisplayPoint={getWaypointDisplayPoint}
        getPointerWorldPosition={getPointerWorldPosition}
        requireSelectedLineForDraw={requireSelectedLineForDraw}
        onCloseAllFloatingMenus={closeAllFloatingMenus}
        onOpenCheatsheet={() => setOnboardingState({ open: true, view: 'cheatsheet' })}
        onSetCanvasColorModal={setCanvasColorModal}
        onSetReferenceBgOpacity={handleSetReferenceBgOpacity}
        onToggleReferenceBgCalibrating={!readOnly && !isAmapMode ? handleToggleReferenceBgCalibrating : undefined}
        onClearReferenceBgImage={handleClearReferenceBgImage}
        onSetCanvasBackgroundColor={setCanvasBackgroundColor}
        onBeginInteraction={onBeginInteraction}
        onSelectLine={onSelectLine}
        onUpdateStation={onUpdateStation}
        onDeleteStation={onDeleteStation}
        onRemoveStationFromLine={onRemoveStationFromLine}
        onDeleteSection={onDeleteSection}
        onUpdateSectionStatus={onUpdateSection ? handleUpdateSectionStatus : undefined}
        onSetActiveTool={setActiveTool}
        onSetDrawAnchorStationId={setDrawAnchorStationId}
        onSetDrawPendingWaypoints={setDrawPendingWaypoints}
        onSetInlineRename={setInlineRename}
        onSetStationInfoModal={setStationInfoModal}
        onSetStationContextMenu={setStationContextMenu}
        onInsertStationIntoSectionAt={insertStationIntoSectionAt}
        onBranchFromSectionAt={branchFromSectionAt}
        onReorderParallelSection={handleReorderParallelSection}
        onSetSelectedWaypoint={setSelectedWaypoint}
        onSetArcEditorWaypoint={setArcEditorWaypoint}
        onDeleteWaypoint={deleteWaypoint}
        onSetRouteOrigin={handleSetRouteOrigin}
        onSetRouteDestination={handleSetRouteDestination}
        legendVisible={Boolean(mapSettings.legend?.visible)}
        onToggleLegend={onMapSettingsChange ? handleToggleLegend : undefined}
        transferLinks={mapSettings.transferLinks}
        onStartTransferLinkFrom={
          !readOnly && onMapSettingsChange
            ? (stationId) => {
                setRoutePickTarget(null);
                setPendingTransferFromId(stationId);
                setTransferHoverWorld(null);
              }
            : undefined
        }
        onEditTransferLink={!readOnly && onMapSettingsChange ? openTransferLinkEditor : undefined}
        onDeleteTransferLink={!readOnly && onMapSettingsChange ? handleDeleteTransferLink : undefined}
      />

      <CanvasOnboardingModal
        open={onboardingState.open}
        initialView={onboardingState.view}
        isCompact={isCompact}
        language={language}
        onClose={() => {
          markCanvasOnboardingSeen();
          setOnboardingState((prev) => ({ ...prev, open: false }));
        }}
      />
    </div>
  );
};

export default Canvas;
