import { BuildStatus, isJunctionStation, MapSettings, Station, StationBadgeKind, StationLabelPosition, Waypoint } from '../../types';

export const GUIDE_THRESHOLD_DEG = 8;
export const SNAP_THRESHOLD_DEG = 3.5;
export const SNAP_MAX_PERP_SCREEN_PX = 12;
export const DRAW_STATION_SNAP_SCREEN_PX = 16;
export const SNAP_ANGLES = [0, 45, 90, 135];
export const SECTION_HIT_STROKE_WIDTH = 24;
export const ZOOM_MIN = 0.05;
export const ZOOM_MAX = 5;
export const ZOOM_STEP_FACTOR = 1.15;
export const WHEEL_STEP_LOCK_MS = 45;

export type LabelRect = { x: number; y: number; width: number; height: number };

export const rectsOverlap = (a: LabelRect, b: LabelRect): boolean =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

export const distanceToSegment = (
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number => {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lengthSquared));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
};

export const CANVAS_THEME_PALETTES = {
  light: {
    background: '#ffffff',
    lineGuide: '#94a3b8',
    activeGuide: '#2563eb',
    drawingLine: '#2563eb',
    stationStroke: '#ffffff',
    labelText: '#0f172a',
    labelShadow: 'rgba(255,255,255,0.92)',
    dotShadow: 'rgba(15,23,42,0.2)',
    waypointFill: '#ffffff',
    waypointStroke: '#2563eb',
    waypointShadow: 'rgba(37,99,235,0.24)',
    lineShadowOpacity: 0.28
  },
  dark: {
    background: '#07111f',
    lineGuide: '#475569',
    activeGuide: '#93c5fd',
    drawingLine: '#93c5fd',
    stationStroke: '#07111f',
    labelText: '#f8fafc',
    labelShadow: 'rgba(2,6,23,0.95)',
    dotShadow: 'rgba(147,197,253,0.34)',
    waypointFill: '#07111f',
    waypointStroke: '#93c5fd',
    waypointShadow: 'rgba(147,197,253,0.36)',
    lineShadowOpacity: 0.56
  }
} as const;

export const getDefaultCanvasBackground = (theme: MapSettings['canvasTheme']): string =>
  CANVAS_THEME_PALETTES[theme].background;

export const DEFAULT_AMAP_SETTINGS = {
  center: [116.391276, 39.907335] as [number, number],
  zoom: 11,
  style: 'normal' as const,
  coordSystem: 'wgs84' as const
};

export type CanvasTool = 'select' | 'draw' | 'pan';
export const CANVAS_TOOL_ORDER: CanvasTool[] = ['select', 'draw', 'pan'];

export const LABEL_POSITION_OPTIONS: Array<{ key: StationLabelPosition; label: string }> = [
  { key: 'auto', label: '自动' },
  { key: 'right', label: '右' },
  { key: 'left', label: '左' },
  { key: 'top', label: '上' },
  { key: 'bottom', label: '下' },
  { key: 'top-right', label: '右上' },
  { key: 'top-left', label: '左上' },
  { key: 'bottom-right', label: '右下' },
  { key: 'bottom-left', label: '左下' },
  { key: 'hidden', label: '隐藏' }
];

export function generateNextStationName(
  stations: ReadonlyArray<Station>,
  language: 'zh-CN' | 'en-US' = 'zh-CN'
): string {
  const realStations = stations.filter((s) => !isJunctionStation(s));
  const existing = new Set(realStations.map((s) => s.name.trim()));
  const prefix = language === 'en-US' ? 'Station' : '站点';
  let idx = realStations.length + 1;
  while (
    existing.has(`${prefix} ${idx}`) ||
    existing.has(`${prefix}${idx}`) ||
    existing.has(`站点 ${idx}`) ||
    existing.has(`Station ${idx}`)
  ) {
    idx += 1;
  }
  return `${prefix} ${idx}`;
}

export interface CanvasOverlayRenderContext {
  scale: number;
  isAmapMode: boolean;
  isDarkCanvas: boolean;
  getStationDisplayPoint: (station: Station) => { x: number; y: number };
  getWaypointDisplayPoint: (wp: Waypoint) => { x: number; y: number };
}

export interface CanvasContextMenuState {
  visible: boolean;
  x: number;
  y: number;
}

export interface CanvasColorModalState {
  visible: boolean;
  currentColor: string;
  showPicker: boolean;
}

export interface StationContextMenuState {
  visible: boolean;
  x: number;
  y: number;
  station: Station | null;
}

export interface SectionContextMenuState {
  visible: boolean;
  x: number;
  y: number;
  sectionKey: string | null;
  waypointIndex: number | null;
  waypointOnly: boolean;
}

export interface StationInfoModalState {
  visible: boolean;
  station: Station | null;
  note: string;
  badges: StationBadgeKind[];
  subName: string;
  status: BuildStatus;
}

export interface TerrainLabelDraftState {
  x: number;
  y: number;
  value: string;
  editingFeatureId?: string;
}

export interface ReferenceBgImageState {
  url: string;
  image: HTMLImageElement;
  x: number;
  y: number;
  width: number;
  height: number;
  /** 导入初始适配尺寸（供缩放比例 100% 基准与居中重置使用） */
  baseWidth: number;
  baseHeight: number;
  /** 相对初始适配尺寸的缩放倍率（0.15..4.0） */
  scale: number;
  opacity: number;
}

export const REFERENCE_BG_MIN_SCALE = 0.15;
export const REFERENCE_BG_MAX_SCALE = 4;

/**
 * 以参考底图自身中心为锚点无漂移缩放，保持宽高比严格不变。
 */
export function scaleReferenceImageCentered(
  prev: ReferenceBgImageState,
  nextScale: number
): ReferenceBgImageState {
  const safeScale = Math.max(
    REFERENCE_BG_MIN_SCALE,
    Math.min(REFERENCE_BG_MAX_SCALE, Number.isFinite(nextScale) ? nextScale : prev.scale)
  );
  const roundedScale = Math.round(safeScale * 1000) / 1000;
  const cx = prev.x + prev.width / 2;
  const cy = prev.y + prev.height / 2;
  const nextWidth = prev.baseWidth * roundedScale;
  const nextHeight = prev.baseHeight * roundedScale;
  return {
    ...prev,
    scale: roundedScale,
    width: nextWidth,
    height: nextHeight,
    x: cx - nextWidth / 2,
    y: cy - nextHeight / 2
  };
}

/**
 * 将导入的参考底图按原宽高比精准落位到当前可视画布的世界坐标中心，
 * 落位后即绑定在世界坐标系内，与所有车站和线路 1:1 同步缩放、平移与适应全图。
 */
export function computeReferenceImageWorldPlacement(params: {
  naturalWidth: number;
  naturalHeight: number;
  stageWidth: number;
  stageHeight: number;
  stageScale: number;
  stagePosition: { x: number; y: number };
  fillRatio?: number;
}): { x: number; y: number; width: number; height: number } {
  const { naturalWidth, naturalHeight, stageWidth, stageHeight, stageScale, stagePosition } = params;
  const fillRatio = params.fillRatio ?? 0.86;
  const safeScale = Number.isFinite(stageScale) && stageScale > 0.0001 ? stageScale : 1;
  const safeW = Math.max(1, naturalWidth || 1);
  const safeH = Math.max(1, naturalHeight || 1);
  const safeStageW = Math.max(320, stageWidth || 960);
  const safeStageH = Math.max(240, stageHeight || 640);

  const visibleWorldW = safeStageW / safeScale;
  const visibleWorldH = safeStageH / safeScale;
  const centerWorldX = (safeStageW / 2 - (stagePosition?.x || 0)) / safeScale;
  const centerWorldY = (safeStageH / 2 - (stagePosition?.y || 0)) / safeScale;

  const fit = Math.min((visibleWorldW * fillRatio) / safeW, (visibleWorldH * fillRatio) / safeH);
  const width = safeW * fit;
  const height = safeH * fit;
  return {
    x: centerWorldX - width / 2,
    y: centerWorldY - height / 2,
    width,
    height
  };
}
