// 视频场景渲染与导出引擎 2.0（纪录片编年史质感版）：
// 1. 双时间轴排程：支持「编年史连续年份流（同期多线微错峰齐开 + 空窗年份滚表快进）」与「逐段精细解说流」；
// 2. 零跳变预平滑相机轨道（Gaussian-Smoothed Corridor Spline）：提前预判新开通走廊构图，支持 O(1) 任意帧拖动预览；
// 3. 无框大字排版 HUD：大号 Bahnschrift/DIN 等宽纪年 + 实时滚动的「线路 / 车站 / 里程 KM」计数器 + 左上角简办风开通事件流条带；
// 4. 制图级微动效：规划在建虚线、轨道桥式底衬、流光前锋（Comet Front）、站点弹性点亮、换乘合龙双环脉冲与整词上浮站名。

import {
  Line,
  MapSettings,
  Section,
  Station,
  VideoAspectRatio,
  VideoCameraMode,
  VideoDateMode,
  VideoFps,
  VideoResolution,
  VideoSpeedMultiplier,
  VideoTimelineMode,
  VideoUnopenedStyle,
  Waypoint,
  isJunctionStation
} from '../types';
import { getCityStylePreset, getSolidBadgeTextColor } from '../stylePresets';
import {
  planInterchange,
  degToRad,
  fillCurvedArrowCanvas2d,
  computeCapsuleLayout,
  computeHubCapsuleLayout
} from './interchange';
import {
  computeStationTangentAngles,
  getTrackStrokePasses,
  resolveSectionTrackStyle,
  strokeTrackPassesCanvas2d,
  TrackRenderStyle
} from './lineTrackStyle';
import { drawLightCityToCanvas2D, getLightCityPalette } from './lightCityCanvas';
import { computeNetworkParallelLayout } from './offsetPath';
import {
  buildVideoRouteGeometry,
  buildVideoTimelineSchedule,
  computeVideoDimensions,
  computeVideoRouteKilometers,
  easeVideoProgress,
  extractVideoEraBadge,
  formatVideoDateLabel,
  getVideoSectionPoints,
  mercatorProject,
  parseVideoDecimalYear,
  resolveCompleteVideoRoutes,
  videoArrivalProgress,
  VideoSegmentInput
} from './videoModel';
import { amapVideoFilter, hasVideoGeoPoint, planAmapVideoMap } from './amapVideo';
import { checkVideoRecordingSupport, recordVideoCanvas, throwIfVideoAborted, VideoExportProgress } from './recordVideo';

export interface VideoSceneOptions {
  segments: VideoSegmentInput[];
  lines: Line[];
  stations: Station[];
  sections: Section[];
  settings: MapSettings;
  stageWidth?: number;
  stageHeight?: number;
  title?: string;
  subtitle?: string;
  titleDurationSec?: number;
  aspectRatio?: VideoAspectRatio;
  resolution?: VideoResolution;
  fps?: VideoFps;
  speedMultiplier?: VideoSpeedMultiplier;
  cameraMode?: VideoCameraMode;
  unopenedStyle?: VideoUnopenedStyle;
  dateMode?: VideoDateMode;
  timelineMode?: VideoTimelineMode;
  showYearBadge?: boolean;
  showLineLegend?: boolean;
  metersPerUnit?: number;
  /** 区间里程表（米，按 sectionId），与专业运营同源；提供时 HUD 里程直接按它累加 */
  sectionMeters?: Readonly<Record<string, number>>;
  amapPlan?: ReturnType<typeof planAmapVideoMap> | null;
  amapImages?: Array<{
    patch: NonNullable<ReturnType<typeof planAmapVideoMap>>['patches'][number];
    image: CanvasImageSource;
  }>;
  isPreviewPlaceholderMap?: boolean;
  /** 免费版导出时叠加低调右下角品牌角标；Pro / Founding / 未开启拦截时不叠加 */
  watermark?: boolean;
}

export interface VideoSegmentMarker {
  index: number;
  label: string;
  color: string;
  startFrame: number;
  endFrame: number;
}

export interface VideoSceneRenderer {
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
  totalDurationSec: number;
  segmentMarkers: VideoSegmentMarker[];
  drawFrame: (ctx: CanvasRenderingContext2D, frame: number) => void;
}

export interface ExportVideoOptions {
  stage: any;
  segments: VideoSegmentInput[];
  lines: Line[];
  stations: Station[];
  sections: Section[];
  settings: MapSettings;
  title?: string;
  subtitle?: string;
  titleDurationSec?: number;
  aspectRatio?: VideoAspectRatio;
  resolution?: VideoResolution;
  fps?: VideoFps;
  speedMultiplier?: VideoSpeedMultiplier;
  cameraMode?: VideoCameraMode;
  unopenedStyle?: VideoUnopenedStyle;
  dateMode?: VideoDateMode;
  timelineMode?: VideoTimelineMode;
  showYearBadge?: boolean;
  showLineLegend?: boolean;
  metersPerUnit?: number;
  sectionMeters?: Readonly<Record<string, number>>;
  watermark?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: VideoExportProgress) => void;
  fetchAmapStaticMap: (params: {
    center: [number, number];
    zoom: number;
    width: number;
    height: number;
    style?: string;
    scale?: 1 | 2;
    signal?: AbortSignal;
  }) => Promise<Blob>;
  onWarn?: (message: string) => void;
}

const SANS_STACK =
  '"HarmonyOS Sans SC", "Source Han Sans SC", "PingFang SC", "Noto Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", Inter, -apple-system, sans-serif';
const NUM_STACK = '"Bahnschrift", "DIN Alternate", "Segoe UI", Inter, -apple-system, sans-serif';
const MONO_STACK = '"JetBrains Mono", "Cascadia Mono", Consolas, monospace';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const outCubic = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);
const inOutCubic = (t: number) => {
  const u = clamp01(t);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
};
const inOutQuint = (t: number) => {
  const u = clamp01(t);
  return u < 0.5 ? 16 * Math.pow(u, 5) : 1 - Math.pow(-2 * u + 2, 5) / 2;
};
const outBack = (t: number) => {
  const u = clamp01(t);
  const c1 = 1.56;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
};

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rectWidth: number,
  rectHeight: number,
  radius: number
) {
  const r = Math.max(0, Math.min(radius, rectWidth / 2, rectHeight / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + rectWidth - r, y);
  ctx.quadraticCurveTo(x + rectWidth, y, x + rectWidth, y + r);
  ctx.lineTo(x + rectWidth, y + rectHeight - r);
  ctx.quadraticCurveTo(x + rectWidth, y + rectHeight, x + rectWidth - r, y + rectHeight);
  ctx.lineTo(x + r, y + rectHeight);
  ctx.quadraticCurveTo(x, y + rectHeight, x, y + rectHeight - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

// 解析视频路线并自动补齐用户区间没覆盖到的区段（高德底图下只补有经纬度、能投影的区段）
function resolveSceneRoutes(
  segments: VideoSegmentInput[],
  lines: Line[],
  stations: Station[],
  sections: Section[],
  dateMode: VideoDateMode,
  isAmapVideo: boolean
) {
  const stationById = new Map(stations.map((station) => [station.id, station]));
  return resolveCompleteVideoRoutes(segments, lines, stations, sections, {
    dateMode,
    canFillSection: isAmapVideo
      ? (section) => {
          const start = stationById.get(section.startStationId);
          const end = stationById.get(section.endStationId);
          return Boolean(
            start &&
              end &&
              hasVideoGeoPoint(start) &&
              hasVideoGeoPoint(end) &&
              (section.waypoints || []).every(hasVideoGeoPoint)
          );
        }
      : undefined
  });
}

function smoothTrackArray(src: Float64Array, radius: number, passes = 3): Float64Array {
  const n = src.length;
  if (n <= 2 || radius <= 0) return src;
  let curr = new Float64Array(src);
  let next = new Float64Array(n);
  for (let p = 0; p < passes; p += 1) {
    let windowSum = 0;
    let windowCount = 0;
    for (let i = 0; i <= Math.min(n - 1, radius); i += 1) {
      windowSum += curr[i];
      windowCount += 1;
    }
    for (let i = 0; i < n; i += 1) {
      next[i] = windowSum / Math.max(1, windowCount);
      const addIdx = i + radius + 1;
      const remIdx = i - radius;
      if (addIdx < n) {
        windowSum += curr[addIdx];
        windowCount += 1;
      }
      if (remIdx >= 0) {
        windowSum -= curr[remIdx];
        windowCount -= 1;
      }
    }
    const tmp = curr;
    curr = next;
    next = tmp;
  }
  return curr;
}

export interface VideoVisualMetricsInput {
  plainMapScale: number;
  uiScale: number;
  isAmapVideo: boolean;
  isPortrait: boolean;
  width: number;
  height: number;
  realStationCount: number;
  interchangeCount: number;
  /** 1× 总览下换乘站（或全站）最近邻屏幕距离的 P25（已按 uiScale 归一至 1080p 基准） */
  screenSpacingP25: number;
  baseFontSize: number;
  baseFontWeight: number;
  preset: {
    lineWidth: number;
    normalStationRadius: number;
    normalStationStrokeWidth: number;
    interchangeRadius: number;
    interchangeInnerRadius: number;
    interchangeStrokeWidth: number;
    lineLabelFontSize: number;
  };
}

export interface VideoVisualMetrics {
  /** 线网密度归一化系数：0（≤24站小城）→ 1（千站超大都市圈） */
  densityT: number;
  /** 1× 总览基础线宽系数（已含 uiScale） */
  lineBaseScale: number;
  /** 1× 总览基础站点/换乘节点系数（已含 uiScale） */
  nodeBaseScale: number;
  /** 1× 总览基准站名字号（px，已含 uiScale） */
  labelFontSizeBase: number;
  /** 站名字重（密集都市圈收至 600，减少墨黑压迫感） */
  labelFontWeight: number;
  /** 站名碰撞避让水平/垂直呼吸边距（px，已含 uiScale） */
  labelPadX: number;
  labelPadY: number;
  /** 1× 总览线路端点胶囊基准字号（px，已含 uiScale） */
  pillFontSizeBase: number;
  lineScaleAt: (camRatio: number) => number;
  nodeScaleAt: (camRatio: number) => number;
  labelFontScaleAt: (camRatio: number) => number;
  pillFontScaleAt: (camRatio: number) => number;
}

/**
 * 视频渲染三通道密度自适应缩放定律：
 * - 线宽、车站/换乘节点、站名字号各自独立控制，避免大线网「细线配巨环」或镜头推近时换乘环线性膨胀至 40–80px；
 * - 结合换乘站实际屏幕最近邻间距 P25 动态封顶节点尺寸，显著消除都市圈总览下的换乘撞环；
 * - 站名字号与避让留白随线网规模自适应降噪，让彩色线网骨架始终保持通透呼吸感。
 */
export function computeVideoVisualMetrics(input: VideoVisualMetricsInput): VideoVisualMetrics {
  const {
    plainMapScale,
    uiScale,
    isAmapVideo,
    isPortrait,
    width,
    height,
    realStationCount,
    interchangeCount,
    screenSpacingP25,
    baseFontSize,
    baseFontWeight,
    preset
  } = input;

  const safeUi = Math.max(0.5, uiScale);
  const densityT =
    realStationCount <= 24 ? 0 : clamp(Math.log10(realStationCount / 24) / Math.log10(1100 / 24), 0, 1);
  const portraitDamp = isPortrait && densityT > 0.35 ? 0.92 : 1;
  const normMapScale = plainMapScale / safeUi;

  // 1. 线路描边：总览保持清晰骨架，推近温和增长（给平行共线留出呼吸隙）
  const rawLineScale = isAmapVideo
    ? clamp(Math.min(width, height) / 960, 0.52, 0.96)
    : clamp(normMapScale, 0.44, 0.96);
  const lineBaseScale = clamp(rawLineScale * (1 - densityT * 0.1) * portraitDamp, 0.42, 0.96) * uiScale;

  // 2. 站点与换乘圆环：受规模阻尼 + 换乘最近邻物理间距双重约束，推近采用次线性阻尼（^0.34）
  const rawNodeScale = isAmapVideo
    ? clamp(Math.min(width, height) / 980, 0.46, 0.82)
    : clamp(normMapScale, 0.38, 0.8);
  const nodeCountDamp = 1 - densityT * 0.22;
  const baseIcOuterDia = Math.max(12, preset.interchangeRadius * 2 + preset.interchangeStrokeWidth);
  const spacingCapScale =
    interchangeCount >= 6 && Number.isFinite(screenSpacingP25) && screenSpacingP25 > 0
      ? clamp(screenSpacingP25 * 0.74, 5.6, 17.5) / baseIcOuterDia
      : 0.8;
  const nodeBaseScale =
    clamp(Math.min(rawNodeScale * nodeCountDamp, spacingCapScale) * portraitDamp, 0.25, 0.8) * uiScale;

  // 3. 站名字号与呼吸避让边距：都市圈总览收小字号与字重、加大留白，推近后温和放大并渐进解锁次级站
  const fontDensityFactor = 1 - densityT * 0.25;
  const portraitFontFactor = isPortrait && densityT > 0.3 ? 0.94 : 1;
  const labelFontSizeBase = Math.max(
    Math.round(9 * uiScale),
    Math.round(baseFontSize * fontDensityFactor * portraitFontFactor * Math.max(0.75, uiScale))
  );
  const labelFontWeight = densityT >= 0.35 ? Math.min(baseFontWeight, 600) : baseFontWeight;
  const labelPadX = Math.round((4.5 + densityT * 10.5) * uiScale);
  const labelPadY = Math.round((4 + densityT * 7.5) * uiScale);

  // 4. 线路首末站胶囊：略低于站名视觉抢戏度，保持克制
  const pillFontSizeBase = Math.max(
    Math.round(8.5 * uiScale),
    Math.round(preset.lineLabelFontSize * (0.9 - densityT * 0.14) * Math.max(0.75, uiScale))
  );

  return {
    densityT,
    lineBaseScale,
    nodeBaseScale,
    labelFontSizeBase,
    labelFontWeight,
    labelPadX,
    labelPadY,
    pillFontSizeBase,
    lineScaleAt: (camRatio: number) => lineBaseScale * clamp(Math.pow(Math.max(0.01, camRatio), 0.58), 0.85, 1.85),
    nodeScaleAt: (camRatio: number) => nodeBaseScale * clamp(Math.pow(Math.max(0.01, camRatio), 0.34), 0.86, 1.48),
    labelFontScaleAt: (camRatio: number) => clamp(Math.pow(Math.max(0.01, camRatio), 0.28), 0.9, 1.24),
    pillFontScaleAt: (camRatio: number) => clamp(Math.pow(Math.max(0.01, camRatio), 0.26), 0.9, 1.24)
  };
}

export function layoutIntroTitleLines(params: {
  text: string;
  maxWidth: number;
  initialFontSize: number;
  minFontSize: number;
  measureWidth: (text: string, fontSize: number) => number;
}): { fontSize: number; lines: string[] } {
  const { text, maxWidth, initialFontSize, minFontSize, measureWidth } = params;
  const clean = String(text || '');
  if (!clean) return { fontSize: initialFontSize, lines: [''] };

  const singleFullW = measureWidth(clean, initialFontSize);
  if (singleFullW <= maxWidth) {
    return { fontSize: initialFontSize, lines: [clean] };
  }
  const shrunkSingle = Math.floor((initialFontSize * maxWidth) / Math.max(1, singleFullW));
  if (shrunkSingle >= minFontSize) {
    return { fontSize: shrunkSingle, lines: [clean] };
  }

  // 单行触及字号下限时自动均分折行，避免窄屏 720p 竖版裁切合法长度标题
  const chars = Array.from(clean);
  if (chars.length <= 1) {
    return { fontSize: minFontSize, lines: [clean] };
  }
  const mid = Math.ceil(chars.length / 2);
  let splitIdx = mid;
  const searchRadius = Math.min(5, Math.floor(chars.length / 4));
  for (let delta = 0; delta <= searchRadius; delta += 1) {
    const right = mid + delta;
    const left = mid - delta;
    if (right < chars.length && /[\s·—\-/：:，,、]/.test(chars[right - 1])) {
      splitIdx = right;
      break;
    }
    if (left > 1 && /[\s·—\-/：:，,、]/.test(chars[left - 1])) {
      splitIdx = left;
      break;
    }
  }
  const line1 = chars.slice(0, splitIdx).join('').trim() || chars.slice(0, mid).join('');
  const line2 = chars.slice(splitIdx).join('').trim() || chars.slice(mid).join('');
  const lines = [line1, line2].filter(Boolean);

  let fontSize = Math.max(minFontSize, Math.round(initialFontSize * 0.78));
  const longestW = Math.max(...lines.map((line) => measureWidth(line, fontSize)));
  if (longestW > maxWidth) {
    fontSize = Math.max(14, Math.floor((fontSize * maxWidth) / Math.max(1, longestW)));
  }
  return { fontSize, lines };
}

export function createVideoSceneRenderer(opts: VideoSceneOptions): VideoSceneRenderer {
  const {
    segments,
    lines: inputLines,
    stations: inputStations,
    sections: inputSections,
    settings,
    stageWidth = 1280,
    stageHeight = 720,
    title: rawTitle,
    subtitle: rawSubtitle,
    titleDurationSec: rawTitleDurationSec,
    aspectRatio,
    resolution = '1080p',
    fps = 30,
    speedMultiplier = 1,
    cameraMode = 'gentle',
    unopenedStyle = 'ghost',
    dateMode = 'date',
    timelineMode = 'chronicle',
    showYearBadge = true,
    showLineLegend = true,
    metersPerUnit,
    sectionMeters,
    amapImages = [],
    isPreviewPlaceholderMap = false
  } = opts;

  if (!segments.length) throw new Error('请至少填写一个开通区间');
  if (!inputStations.length) throw new Error('请先创建站点后再导出视频');

  const titleText = (rawTitle || '').trim() || '城市轨道线网历程';
  const userSubtitleText = (rawSubtitle || '').trim();
  const titleDurationSec = Math.max(1, Math.min(8, rawTitleDurationSec || 2.8));
  const { width, height } = computeVideoDimensions(aspectRatio, resolution, stageWidth, stageHeight);
  const isPortrait = height > width;
  const uiScale = Math.min(width, height) / 1080;

  const titleFrames = Math.round(fps * titleDurationSec);
  // 片尾总览留 4.5 秒：完整线网 + 最终计数 + 制作署名，够观众截图和看清
  const outroFrames = Math.round(fps * 4.5);

  const preset = getCityStylePreset(settings);
  const isDarkCanvas = settings.canvasTheme === 'dark';
  const isAmapVideo = settings.baseMap.mode === 'amap';
  const isLightCityVideo = settings.baseMap.mode === 'light-city' && Boolean(settings.baseMap.lightCity);

  const animationSegments = resolveSceneRoutes(segments, inputLines, inputStations, inputSections, dateMode, isAmapVideo);
  const routeStationIds = new Set(animationSegments.flatMap((route) => route.stationIds));
  const routeSectionIds = new Set(animationSegments.flatMap((route) => route.edges.map((edge) => edge.section.id)));
  const requiredGeoPoints = [
    ...inputStations.filter((station) => routeStationIds.has(station.id)),
    ...inputSections.filter((section) => routeSectionIds.has(section.id)).flatMap((section) => section.waypoints || [])
  ];

  const allStations = isAmapVideo ? inputStations.filter(hasVideoGeoPoint) : inputStations;
  const geographicStationIds = new Set(allStations.map((station) => station.id));
  const allSections = isAmapVideo
    ? inputSections.filter(
        (section) =>
          geographicStationIds.has(section.startStationId) &&
          geographicStationIds.has(section.endStationId) &&
          (section.waypoints || []).every(hasVideoGeoPoint)
      )
    : inputSections;
  const allLines = inputLines;

  const amapStyle = settings.baseMap.amap?.style || 'normal';
  const usesDarkVideoSurface = isAmapVideo ? amapStyle === 'dark' : isDarkCanvas;
  const surfaceCasingColor = usesDarkVideoSurface ? 'rgba(4, 9, 19, 0.92)' : 'rgba(246, 248, 252, 0.94)';
  const mutedLineColor = usesDarkVideoSurface ? 'rgba(148, 163, 184, 0.24)' : 'rgba(100, 116, 139, 0.20)';
  const mutedStationFill = usesDarkVideoSurface ? '#0b1324' : '#ffffff';
  const mutedStationStroke = usesDarkVideoSurface ? 'rgba(148, 163, 184, 0.42)' : '#cbd5e1';
  const primaryText = usesDarkVideoSurface ? '#f8fafc' : '#0f172a';
  const secondaryText = usesDarkVideoSurface ? '#94a3b8' : '#475569';
  const kickerColor = usesDarkVideoSurface ? '#7dd3fc' : '#2563eb';
  const textHalo = usesDarkVideoSurface ? 'rgba(3, 7, 18, 0.94)' : 'rgba(255, 255, 255, 0.96)';
  const stationById = new Map(allStations.map((station) => [station.id, station]));

  const stationLineColors = new Map<string, string[]>();
  allLines.forEach((line) => {
    line.stationIds.forEach((id) => {
      const arr = stationLineColors.get(id);
      if (arr) arr.push(line.color);
      else stationLineColors.set(id, [line.color]);
    });
  });
  const stationLineCounts = allStations.reduce<Record<string, number>>((result, station) => {
    result[station.id] = stationLineColors.get(station.id)?.length || 0;
    return result;
  }, {});

  const allGeometryPoints = [...allStations, ...allSections.flatMap((section) => section.waypoints || [])];
  const amapPlan =
    opts.amapPlan ?? (isAmapVideo && requiredGeoPoints.length > 0 ? planAmapVideoMap(requiredGeoPoints, width, height) : null);

  const stationWorld = (station: Station | Waypoint) => {
    if (isAmapVideo && amapPlan && typeof station.lng === 'number' && typeof station.lat === 'number') {
      return mercatorProject(station.lng, station.lat, amapPlan.zoom);
    }
    return { x: station.x, y: station.y };
  };

  const projectedGeoPoints = allGeometryPoints.map(stationWorld);
  const minX = Math.min(...projectedGeoPoints.map((p) => p.x));
  const minY = Math.min(...projectedGeoPoints.map((p) => p.y));
  const maxX = Math.max(...projectedGeoPoints.map((p) => p.x));
  const maxY = Math.max(...projectedGeoPoints.map((p) => p.y));

  const padX = Math.round((isPortrait ? 78 : 118) * uiScale);
  const padTop = Math.round((isPortrait ? 128 : 112) * uiScale);
  const padBottom = Math.round((isPortrait ? 196 : 168) * uiScale);
  const mapWidth = Math.max(1, maxX - minX);
  const mapHeight = Math.max(1, maxY - minY);
  const plainMapScale = Math.min(
    (width - padX * 2) / mapWidth,
    (height - padTop - padBottom) / mapHeight,
    2.2 * uiScale
  );

  const verticalBiasWorld = isAmapVideo ? 0 : ((padBottom - padTop) * 0.34) / Math.max(0.05, plainMapScale);
  const defaultCamera = isAmapVideo && amapPlan
    ? amapPlan.camera
    : { x: (minX + maxX) / 2, y: (minY + maxY) / 2 + verticalBiasWorld, scale: plainMapScale };

  const camera = { x: defaultCamera.x, y: defaultCamera.y, scale: defaultCamera.scale };

  const worldToCanvas = (p: { x: number; y: number }) => ({
    x: (p.x - camera.x) * camera.scale + width / 2,
    y: (p.y - camera.y) * camera.scale + height / 2
  });

  const worldToCanvasFitAll = (p: { x: number; y: number }) => ({
    x: (p.x - defaultCamera.x) * defaultCamera.scale + width / 2,
    y: (p.y - defaultCamera.y) * defaultCamera.scale + height / 2
  });

  const toCanvasPoint = (station: Station) => worldToCanvas(stationWorld(station));
  const toFitAllCanvasPoint = (station: Station) => worldToCanvasFitAll(stationWorld(station));

  // 计算 1× 总览视图下换乘站（不足 6 座时回退全站）最近邻屏幕间距 P25，驱动节点与站名密度自适应
  const realStations = allStations.filter((st) => !isJunctionStation(st));
  const interchangeStations = realStations.filter((st) => (stationLineCounts[st.id] || 0) > 1);
  const spacingPool = interchangeStations.length >= 6 ? interchangeStations : realStations.slice(0, 240);
  let screenSpacingP25 = Infinity;
  if (spacingPool.length >= 2) {
    const pts = spacingPool.map((st) => toFitAllCanvasPoint(st));
    const normDiv = Math.max(0.5, uiScale);
    const nnDists: number[] = [];
    for (let i = 0; i < pts.length; i += 1) {
      let best = Infinity;
      const a = pts[i];
      for (let j = 0; j < pts.length; j += 1) {
        if (i === j) continue;
        const d = Math.hypot(a.x - pts[j].x, a.y - pts[j].y);
        if (d < best) best = d;
      }
      if (Number.isFinite(best)) nnDists.push(best / normDiv);
    }
    if (nnDists.length > 0) {
      nnDists.sort((a, b) => a - b);
      screenSpacingP25 = nnDists[Math.floor(nnDists.length * 0.25)];
    }
  }

  const visualMetrics = computeVideoVisualMetrics({
    plainMapScale,
    uiScale,
    isAmapVideo,
    isPortrait,
    width,
    height,
    realStationCount: realStations.length,
    interchangeCount: interchangeStations.length,
    screenSpacingP25,
    baseFontSize: settings.dotLabelStyle.fontSize,
    baseFontWeight: settings.dotLabelStyle.fontWeight,
    preset
  });

  const lineOrderMap = new Map<string, number>();
  allLines.forEach((line, index) => lineOrderMap.set(line.id, index));
  const videoParallelGapWorld =
    (Math.max(6.2, preset.lineWidth + 2.6) * visualMetrics.lineBaseScale) / Math.max(0.08, defaultCamera.scale);
  const videoParallelLayout = computeNetworkParallelLayout({
    sections: allSections
      .filter((sec) => stationById.has(sec.startStationId) && stationById.has(sec.endStationId))
      .map((sec) => ({
        id: sec.id,
        lineId: sec.lineId,
        startStationId: sec.startStationId,
        endStationId: sec.endStationId,
        points: [
          stationWorld(stationById.get(sec.startStationId)!),
          ...(sec.waypoints || []).map((wp) => stationWorld(wp)),
          stationWorld(stationById.get(sec.endStationId)!)
        ],
        parallelOrder: sec.parallelOrder
      })),
    lineOrderMap,
    gap: videoParallelGapWorld,
    stationLineCounts
  });
  const videoSectionOffsets = new Map<string, number>();
  videoParallelLayout.bySectionId.forEach((meta, secId) => {
    videoSectionOffsets.set(secId, meta.directedOffset);
  });
  const videoStationTangentAngles = computeStationTangentAngles(allStations, allSections, stationWorld);
  const videoTransferLinks = (settings.transferLinks || [])
    .map((link) => {
      const stA = stationById.get(link.fromStationId);
      const stB = stationById.get(link.toStationId);
      if (!stA || !stB || isJunctionStation(stA) || isJunctionStation(stB)) return null;
      return { link, stA, stB };
    })
    .filter((item): item is { link: NonNullable<MapSettings['transferLinks']>[number]; stA: Station; stB: Station } => item !== null);

  const sectionPoints = new Map(
    allSections.map((section) => [
      section.id,
      getVideoSectionPoints(
        section,
        stationById,
        stationWorld,
        settings.cornerRadius,
        videoSectionOffsets.get(section.id) || 0,
        videoParallelLayout.bySectionId.get(section.id)
      )
    ])
  );

  type VideoPoint = { x: number; y: number };
  type RectBox = { x: number; y: number; width: number; height: number };

  const getPathMetrics = (points: VideoPoint[]) => {
    const lengths = points.slice(1).map((point, index) => Math.hypot(point.x - points[index].x, point.y - points[index].y));
    const cumulative = [0];
    lengths.forEach((length) => cumulative.push(cumulative[cumulative.length - 1] + length));
    return { points, lengths, cumulative, totalLength: cumulative[cumulative.length - 1] || 1 };
  };

  const getPointAtDistance = (metrics: ReturnType<typeof getPathMetrics>, distance: number) => {
    const clamped = Math.max(0, Math.min(metrics.totalLength, distance));
    for (let index = 1; index < metrics.points.length; index += 1) {
      const segmentStart = metrics.cumulative[index - 1];
      const segmentEnd = metrics.cumulative[index];
      if (clamped <= segmentEnd || index === metrics.points.length - 1) {
        const ratio = segmentEnd === segmentStart ? 0 : (clamped - segmentStart) / (segmentEnd - segmentStart);
        const previous = metrics.points[index - 1];
        const current = metrics.points[index];
        return {
          x: previous.x + (current.x - previous.x) * ratio,
          y: previous.y + (current.y - previous.y) * ratio
        };
      }
    }
    return metrics.points[metrics.points.length - 1];
  };

  const strokePathSlice = (
    ctx: CanvasRenderingContext2D,
    metrics: ReturnType<typeof getPathMetrics>,
    startDist: number,
    endDist: number
  ): boolean => {
    const s0 = clamp(Math.min(startDist, endDist), 0, metrics.totalLength);
    const s1 = clamp(Math.max(startDist, endDist), 0, metrics.totalLength);
    if (s1 - s0 < 0.25 || metrics.points.length < 2) return false;
    ctx.beginPath();
    const pStart = worldToCanvas(getPointAtDistance(metrics, s0));
    ctx.moveTo(pStart.x, pStart.y);
    for (let i = 1; i < metrics.points.length - 1; i += 1) {
      const d = metrics.cumulative[i];
      if (d > s0 && d < s1) {
        const p = worldToCanvas(metrics.points[i]);
        ctx.lineTo(p.x, p.y);
      }
    }
    const pEnd = worldToCanvas(getPointAtDistance(metrics, s1));
    ctx.lineTo(pEnd.x, pEnd.y);
    ctx.stroke();
    return true;
  };

  const rectsOverlap = (a: RectBox, b: RectBox) =>
    a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  const measureTextWidth = (text: string, font: string): number => {
    if (!measureCtx) return text.length * 14;
    measureCtx.font = font;
    return measureCtx.measureText(text).width;
  };

  const lineStationDegree = new Map<string, number>();
  allSections.forEach((section) => {
    [section.startStationId, section.endStationId].forEach((id) => {
      const key = `${section.lineId}|${id}`;
      lineStationDegree.set(key, (lineStationDegree.get(key) || 0) + 1);
    });
  });
  // 站名优先级：换乘线路数 > 线路尽头 > 用户分期起终点 > 普通站。「精简枢纽」模式只给这三类车站标名
  const lineTerminalIds = new Set<string>();
  allSections.forEach((section) => {
    [section.startStationId, section.endStationId].forEach((id) => {
      if ((lineStationDegree.get(`${section.lineId}|${id}`) || 0) <= 1) lineTerminalIds.add(id);
    });
  });
  const segmentEndpointIds = new Set<string>();
  animationSegments.forEach((item) => {
    // 自动补全路线的端点不算分期起终点（环线两路补全的汇合点不该被抬成重点站）
    if (item.fill) return;
    segmentEndpointIds.add(item.stationIds[0]);
    segmentEndpointIds.add(item.stationIds[item.stationIds.length - 1]);
  });
  const keyStationIds = new Set<string>(Array.from(lineTerminalIds).concat(Array.from(segmentEndpointIds)));
  allStations.forEach((station) => {
    if (stationLineCounts[station.id] > 1) keyStationIds.add(station.id);
  });
  const labelPriority = (station: Station) =>
    (stationLineCounts[station.id] || 0) * 100 +
    (lineTerminalIds.has(station.id) ? 60 : 0) +
    (segmentEndpointIds.has(station.id) ? 25 : 0);

  const labelFontSizeBase = visualMetrics.labelFontSizeBase;
  const labelFontWeight = visualMetrics.labelFontWeight;
  const labelFontBase = `${labelFontWeight} ${labelFontSizeBase}px ${SANS_STACK}`;
  const stationTextWidths = new Map<string, number>();
  const stationTextWidth = (station: Station) => {
    let measured = stationTextWidths.get(station.id);
    if (measured === undefined) {
      measured = Math.max(12, measureTextWidth(station.name, labelFontBase));
      stationTextWidths.set(station.id, measured);
    }
    return measured;
  };
  const labelFontScaleAt = visualMetrics.labelFontScaleAt;
  const stationDotRadiusAt = (station: Station, ratio: number) => {
    const isIc = (stationLineCounts[station.id] || 0) > 1;
    const rawR = (isIc ? preset.interchangeRadius : preset.normalStationRadius) * visualMetrics.nodeScaleAt(ratio);
    return Math.max((isIc ? 2.5 : 1.35) * uiScale, rawR);
  };
  const LABEL_POSITION_KEYS = ['right', 'left', 'top', 'bottom', 'top-right', 'bottom-right', 'bottom-left', 'top-left'];
  // 站名框：以车站当前屏幕坐标为锚点，按当前缩放档的字号与节点半径现算
  const stationLabelBox = (station: Station, px: number, py: number, dir: number, ratio: number): RectBox => {
    const k = labelFontScaleAt(ratio);
    const w = stationTextWidth(station) * k + 8 * k * Math.max(0.75, uiScale);
    const h = labelFontSizeBase * k + 5 * k * Math.max(0.75, uiScale);
    const d = stationDotRadiusAt(station, ratio) + (4.5 + 1.5 * k) * Math.max(0.75, uiScale);
    const dd = d * 0.78;
    switch (dir) {
      case 0:
        return { x: px + d, y: py - h / 2, width: w, height: h };
      case 1:
        return { x: px - d - w, y: py - h / 2, width: w, height: h };
      case 2:
        return { x: px - w / 2, y: py - d - h, width: w, height: h };
      case 3:
        return { x: px - w / 2, y: py + d, width: w, height: h };
      case 4:
        return { x: px + dd, y: py - dd - h, width: w, height: h };
      case 5:
        return { x: px + dd, y: py + dd, width: w, height: h };
      case 6:
        return { x: px - dd - w, y: py + dd, width: w, height: h };
      default:
        return { x: px - dd - w, y: py - dd - h, width: w, height: h };
    }
  };

  const safeSpeed = Math.max(0.5, Math.min(3, speedMultiplier || 1));

  const basePlans = animationSegments.map((item, idx) => {
    const { points: worldPoints, stationDistances } = buildVideoRouteGeometry(
      item,
      stationById,
      stationWorld,
      settings.cornerRadius,
      videoSectionOffsets,
      videoParallelLayout.bySectionId
    );
    const metrics = getPathMetrics(worldPoints);
    const canvasLength = metrics.totalLength * defaultCamera.scale;
    const rawDurationSeconds = Math.min(9.5, Math.max(2.9, 2.2 + canvasLength / 280)) / safeSpeed;
    const durationFrames = Math.max(Math.round(fps * 1.25), Math.round(rawDurationSeconds * fps));
    const holdFrames = Math.max(Math.round(fps * 0.35), Math.round((fps * 0.52) / Math.sqrt(safeSpeed)));
    const routeKm = computeVideoRouteKilometers({
      edges: item.edges,
      stationById,
      worldLength: metrics.totalLength,
      // 车站带经纬度就按真实距离算（不再只限高德底图）；若已传入区间里程表则以它为准
      isGeoMode: true,
      metersPerUnit,
      sectionMeters
    });

    let bMinX = Infinity;
    let bMinY = Infinity;
    let bMaxX = -Infinity;
    let bMaxY = -Infinity;
    worldPoints.forEach((pt) => {
      if (pt.x < bMinX) bMinX = pt.x;
      if (pt.y < bMinY) bMinY = pt.y;
      if (pt.x > bMaxX) bMaxX = pt.x;
      if (pt.y > bMaxY) bMaxY = pt.y;
    });

    const allUnderConst = item.edges.length > 0 && item.edges.every((e) => e.section.status === 'under-construction');
    const allPlanned = item.edges.length > 0 && item.edges.every((e) => e.section.status === 'planned');
    const effectiveLineStyle: TrackRenderStyle = allUnderConst
      ? 'under-construction'
      : allPlanned
        ? 'planned-dashed'
        : resolveSectionTrackStyle(item.line.lineStyle, undefined);

    return {
      ...item,
      effectiveLineStyle,
      stepIndex: idx,
      points: worldPoints,
      stationDistances,
      metrics,
      routeKm,
      canvasLength,
      bounds: { minX: bMinX, minY: bMinY, maxX: bMaxX, maxY: bMaxY },
      durationFrames,
      holdFrames
    };
  });

  // 自动补全路线：用户区间下标（rootIndex 指向最终挂靠的用户路线），并按宿主线路的生长速度换算时长，
  // 让环线另一半 / 支线和主线一个节奏长出来，而不是每段都至少 2.9 秒
  let userCounter = 0;
  basePlans.forEach((plan) => {
    if (!plan.fill) {
      plan.stepIndex = userCounter;
      userCounter += 1;
      return;
    }
    const host = basePlans[plan.fill.attachTo];
    plan.stepIndex = host.stepIndex;
    if (host.line.id === plan.line.id) {
      const hostSpeed = host.canvasLength / Math.max(1, host.durationFrames);
      plan.durationFrames = clamp(
        Math.round(plan.canvasLength / Math.max(1e-6, hostSpeed)),
        Math.round((fps * 0.8) / Math.sqrt(safeSpeed)),
        Math.round((fps * 9.5) / safeSpeed)
      );
    }
  });
  const rootIndexOf = (idx: number): number => {
    const fill = basePlans[idx].fill;
    return fill ? rootIndexOf(fill.attachTo) : idx;
  };
  const attachAtOf = (idx: number) => {
    const fill = basePlans[idx].fill;
    if (!fill) return 0;
    const host = basePlans[fill.attachTo];
    const k = host.stationIds.indexOf(fill.attachStationId);
    return k >= 0 ? videoArrivalProgress(host.stationDistances[k] / Math.max(1e-6, host.metrics.totalLength)) : 0;
  };

  const schedule = buildVideoTimelineSchedule({
    mode: timelineMode,
    dateMode,
    fps,
    speedMultiplier: safeSpeed,
    titleFrames,
    outroFrames,
    items: basePlans.map((p, idx) => ({
      openDate: p.segment.openDate,
      durationFrames: p.durationFrames,
      holdFrames: p.holdFrames,
      ...(p.fill ? { attachTo: p.fill.attachTo, attachAt: attachAtOf(idx) } : {})
    }))
  });

  // 左上角播报条：同线补全段并进挂靠区间那一条（里程、站数合计），只有挂到别的线上的补全段才单独播报
  const bannerTotals = new Map<number, { km: number; stationIds: Set<string> }>();
  basePlans.forEach((p, idx) => {
    const root = rootIndexOf(idx);
    const owner = basePlans[root].line.id === p.line.id ? root : idx;
    const total = bannerTotals.get(owner) || { km: 0, stationIds: new Set<string>() };
    total.km += p.routeKm;
    p.stationIds.forEach((id) => total.stationIds.add(id));
    bannerTotals.set(owner, total);
  });

  const segmentPlans = basePlans.map((p, idx) => {
    const win = schedule.segments[idx];
    const banner = bannerTotals.get(idx);
    return {
      ...p,
      startFrame: win.startFrame,
      endFrame: win.endFrame,
      holdEndFrame: win.holdEndFrame,
      waveIndex: win.waveIndex,
      scheduledDuration: Math.max(1, win.endFrame - win.startFrame),
      banner: banner
        ? {
            km: banner.km,
            stationCount: Array.from(banner.stationIds).filter((id) => {
              const st = stationById.get(id);
              return Boolean(st) && !isJunctionStation(st!);
            }).length
          }
        : null
    };
  });

  type SegmentPlan = (typeof segmentPlans)[number];
  const plansByLine = new Map<string, SegmentPlan[]>();
  segmentPlans.forEach((plan) => {
    const list = plansByLine.get(plan.line.id);
    if (list) list.push(plan);
    else plansByLine.set(plan.line.id, [plan]);
  });

  // 时间轴标记只对应用户填写的区间（下标与弹窗列表一致），补全段的时长算进它挂靠的那一条
  const segmentMarkers: VideoSegmentMarker[] = [];
  segmentPlans.forEach((p) => {
    if (p.fill) {
      // 补全段总是紧跟在它挂靠的用户区间之后
      const owner = segmentMarkers[segmentMarkers.length - 1];
      if (owner) owner.endFrame = Math.max(owner.endFrame, p.holdEndFrame);
      return;
    }
    segmentMarkers.push({
      index: p.stepIndex,
      label: p.line.name,
      color: p.line.color,
      startFrame: p.startFrame,
      endFrame: p.holdEndFrame
    });
  });

  const totalFrames = schedule.totalFrames;

  // 预计算每座车站被各条线路首次点亮的精确帧号（天然支持同年多线并行到达与换乘升级脉冲）
  interface StationLineArrival {
    lineId: string;
    color: string;
    frame: number;
  }
  const stationArrivalsMap = new Map<string, StationLineArrival[]>();
  segmentPlans.forEach((plan) => {
    plan.stationIds.forEach((stId, k) => {
      const distRatio = plan.stationDistances[k] / Math.max(1e-6, plan.metrics.totalLength);
      const arrFrame = plan.startFrame + videoArrivalProgress(distRatio) * plan.scheduledDuration;
      let list = stationArrivalsMap.get(stId);
      if (!list) {
        list = [];
        stationArrivalsMap.set(stId, list);
      }
      const existing = list.find((a) => a.lineId === plan.line.id);
      if (existing) {
        existing.frame = Math.min(existing.frame, arrFrame);
      } else {
        list.push({ lineId: plan.line.id, color: plan.line.color, frame: arrFrame });
      }
    });
  });
  stationArrivalsMap.forEach((list) => list.sort((a, b) => a.frame - b.frame));

  // 预计算每一批次（Opening Wave）的走廊构图框，并生成零跳变双向高斯平滑相机曲线（O(1) 随机预览定位）
  const waveCameras = schedule.waves.map((wave) => {
    let wMinX = Infinity;
    let wMinY = Infinity;
    let wMaxX = -Infinity;
    let wMaxY = -Infinity;
    let startSumX = 0;
    let startSumY = 0;
    let endSumX = 0;
    let endSumY = 0;
    wave.segmentIndices.forEach((segIdx) => {
      const p = segmentPlans[segIdx];
      wMinX = Math.min(wMinX, p.bounds.minX);
      wMinY = Math.min(wMinY, p.bounds.minY);
      wMaxX = Math.max(wMaxX, p.bounds.maxX);
      wMaxY = Math.max(wMaxY, p.bounds.maxY);
      startSumX += p.points[0].x;
      startSumY += p.points[0].y;
      endSumX += p.points[p.points.length - 1].x;
      endSumY += p.points[p.points.length - 1].y;
    });
    const k = Math.max(1, wave.segmentIndices.length);
    const spanW = Math.max(mapWidth * 0.28, (wMaxX - wMinX) * 1.55);
    const spanH = Math.max(mapHeight * 0.28, (wMaxY - wMinY) * 1.65);
    const fitWaveScale = Math.min((width - padX * 2) / Math.max(1, spanW), (height - padTop - padBottom) / Math.max(1, spanH));
    const corridorScale = clamp(fitWaveScale, defaultCamera.scale * 1.03, defaultCamera.scale * 1.38);
    const corridorCx = lerp(defaultCamera.x, (wMinX + wMaxX) / 2, 0.7);
    const corridorCy = lerp(defaultCamera.y, (wMinY + wMaxY) / 2 + verticalBiasWorld * 0.55, 0.7);
    return {
      cx: corridorCx,
      cy: corridorCy,
      scale: corridorScale,
      startAnchor: { x: startSumX / k, y: startSumY / k },
      endAnchor: { x: endSumX / k, y: endSumY / k }
    };
  });

  const rawCamX = new Float64Array(totalFrames);
  const rawCamY = new Float64Array(totalFrames);
  const rawLogS = new Float64Array(totalFrames);
  const bodyEndFrame = titleFrames + schedule.bodyFrames;

  // 片头先亮 1 秒完整线网（短视频前两秒决定去留），随后淡回空图，标题之后再从第一条线开始生长
  const teaserHoldFrames = Math.round(Math.min(fps * 1.0, titleFrames * 0.36));
  const teaserFadeFrames = Math.max(1, Math.round(Math.min(fps * 0.6, titleFrames * 0.22)));

  // 「由近及远」取景（gentle）：每一批次的目标画面 = 已开通线网 + 本批新线的包围盒。
  // 包围盒只增不减，所以镜头只会随线网扩大慢慢拉远，不再在各条走廊之间来回摇；
  // 新线若已落在当前画面的安全区内，目标不变、镜头不动。早年线网小，推得近（最多 3 倍总览）。
  type CamPose = { x: number; y: number; logS: number };
  type CamMove = { start: number; dur: number; to: CamPose };
  type WorldBox = { minX: number; minY: number; maxX: number; maxY: number };
  const defaultPose: CamPose = { x: defaultCamera.x, y: defaultCamera.y, logS: Math.log(Math.max(0.02, defaultCamera.scale)) };
  const gentleMoves: CamMove[] = [];
  if (cameraMode === 'gentle' && schedule.waves.length > 0) {
    const usableW = Math.max(1, width - padX * 2);
    const usableH = Math.max(1, height - padTop - padBottom);
    // 高德底图是固定级别的位图，推太近会糊，只给 1.6 倍
    const maxZoomRatio = isAmapVideo ? 1.6 : 3.0;
    const speedK = 1 / Math.sqrt(safeSpeed);
    // 画面不越出「总览」视框：推近时中心可在总览范围内移动，拉回总览时自然回正
    const clampPoseToMap = (x: number, y: number, s: number): CamPose => {
      const rx = Math.max(0, width / 2 / defaultCamera.scale - width / 2 / s);
      const ry = Math.max(0, height / 2 / defaultCamera.scale - height / 2 / s);
      return {
        x: clamp(x, defaultCamera.x - rx, defaultCamera.x + rx),
        y: clamp(y, defaultCamera.y - ry, defaultCamera.y + ry),
        logS: Math.log(s)
      };
    };
    const frameBox = (box: WorldBox): CamPose => {
      const fit = Math.min(usableW / Math.max(1e-6, box.maxX - box.minX), usableH / Math.max(1e-6, box.maxY - box.minY));
      // 多留 10% 余量，后面的小延伸多半还在画面里，不必每次都动
      const s = clamp(fit / 1.1, defaultCamera.scale, defaultCamera.scale * maxZoomRatio);
      // 内容放在顶部留白与底部 HUD 之间的可用区中心
      return clampPoseToMap((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2 + (padBottom - padTop) / (2 * s), s);
    };
    const boxInSafeArea = (box: WorldBox, pose: CamPose) => {
      const s = Math.exp(pose.logS);
      const left = pose.x + (padX - width / 2) / s;
      const right = pose.x + (width / 2 - padX) / s;
      const top = pose.y + (padTop - height / 2) / s;
      const bottom = pose.y + (height / 2 - padBottom) / s;
      return box.minX >= left && box.maxX <= right && box.minY >= top && box.maxY <= bottom;
    };
    // 移镜时长按屏幕上的变化量算：缩放一倍约 +0.8 秒，平移半屏约 +3 秒，封顶 3.4 秒，避免甩镜
    const moveFrames = (from: CamPose, to: CamPose, minSec = 1.1) => {
      const panPx = Math.hypot(to.x - from.x, to.y - from.y) * Math.exp(Math.min(from.logS, to.logS));
      const sec = clamp(0.8 + 1.2 * Math.abs(to.logS - from.logS) + (6 * panPx) / width, minSec, 3.4);
      return Math.max(1, Math.round(sec * fps * speedK));
    };

    const cumulative: WorldBox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    let target = defaultPose;
    schedule.waves.forEach((wave, wi) => {
      wave.segmentIndices.forEach((segIdx) => {
        const b = segmentPlans[segIdx].bounds;
        cumulative.minX = Math.min(cumulative.minX, b.minX);
        cumulative.minY = Math.min(cumulative.minY, b.minY);
        cumulative.maxX = Math.max(cumulative.maxX, b.maxX);
        cumulative.maxY = Math.max(cumulative.maxY, b.maxY);
      });
      if (wi > 0 && boxInSafeArea(cumulative, target)) return;
      const next = frameBox(cumulative);
      if (wi === 0) {
        // 片头：预告完整线网期间停在总览，淡出后推近到第一批线路
        const pushStart = teaserHoldFrames + Math.round(teaserFadeFrames * 0.4);
        gentleMoves.push({ start: pushStart, dur: Math.max(titleFrames - pushStart, Math.round(fps * 1.2)), to: next });
      } else {
        // 在上一批长完之后、本批开始前约 0.9 秒起步：新线从已有线网长出去时，镜头正好在往外拉
        const prevEnd = schedule.waves[wi - 1].endFrame;
        const start = Math.min(wave.startFrame, Math.max(prevEnd, wave.startFrame - Math.round(fps * 0.9 * speedK)));
        gentleMoves.push({ start, dur: moveFrames(target, next), to: next });
      }
      target = next;
    });
    // 片尾：平稳回到完整线网总览
    const lastWave = schedule.waves[schedule.waves.length - 1];
    gentleMoves.push({
      start: Math.min(bodyEndFrame, Math.max(lastWave.endFrame, bodyEndFrame - Math.round(fps * 0.6))),
      dur: moveFrames(target, defaultPose, 1.4),
      to: defaultPose
    });
  }
  const inOutSine = (t: number) => (1 - Math.cos(Math.PI * clamp01(t))) / 2;
  let gentlePose = defaultPose;
  let gentleFrom = defaultPose;
  let gentleMoveIdx = -1;

  for (let f = 0; f < totalFrames; f += 1) {
    if (gentleMoves.length > 0) {
      // 新一段移镜从「当前所在位置」出发，前一段没走完也能平滑衔接
      while (gentleMoveIdx + 1 < gentleMoves.length && f >= gentleMoves[gentleMoveIdx + 1].start) {
        gentleFrom = gentlePose;
        gentleMoveIdx += 1;
      }
      if (gentleMoveIdx >= 0) {
        const move = gentleMoves[gentleMoveIdx];
        const u = inOutSine((f - move.start) / move.dur);
        gentlePose = {
          x: lerp(gentleFrom.x, move.to.x, u),
          y: lerp(gentleFrom.y, move.to.y, u),
          logS: lerp(gentleFrom.logS, move.to.logS, u)
        };
      }
      rawCamX[f] = gentlePose.x;
      rawCamY[f] = gentlePose.y;
      rawLogS[f] = gentlePose.logS;
      continue;
    }

    if (cameraMode === 'overview') {
      // 全景纪录片微呼吸推镜（0.985x -> 1.028x -> 1.00x），让画面沉稳而不死板
      const filmU = f / Math.max(1, totalFrames - 1);
      const breath = f < bodyEndFrame ? lerp(0.986, 1.024, Math.sin(filmU * Math.PI * 0.85)) : lerp(1.024, 1.0, inOutQuint((f - bodyEndFrame) / Math.max(1, outroFrames)));
      rawCamX[f] = defaultCamera.x;
      rawCamY[f] = defaultCamera.y;
      rawLogS[f] = Math.log(Math.max(0.02, defaultCamera.scale * breath));
      continue;
    }

    if (f < titleFrames) {
      const introU = inOutCubic(f / Math.max(1, titleFrames));
      const w0 = waveCameras[0];
      rawCamX[f] = w0 ? lerp(defaultCamera.x, lerp(defaultCamera.x, w0.cx, 0.35), introU) : defaultCamera.x;
      rawCamY[f] = w0 ? lerp(defaultCamera.y, lerp(defaultCamera.y, w0.cy, 0.35), introU) : defaultCamera.y;
      rawLogS[f] = Math.log(Math.max(0.02, defaultCamera.scale * lerp(0.96, 1.02, introU)));
      continue;
    }

    if (f >= bodyEndFrame || waveCameras.length === 0) {
      rawCamX[f] = defaultCamera.x;
      rawCamY[f] = defaultCamera.y;
      rawLogS[f] = Math.log(Math.max(0.02, defaultCamera.scale));
      continue;
    }

    // 定位当前所处或相邻批次
    let activeWaveIdx = schedule.waves.findIndex((w) => f >= w.startFrame && f <= w.holdEndFrame);
    if (activeWaveIdx >= 0) {
      const w = schedule.waves[activeWaveIdx];
      const wc = waveCameras[activeWaveIdx];
      const waveU = clamp01((f - w.startFrame) / Math.max(1, w.endFrame - w.startFrame));
      const easedU = easeVideoProgress(waveU);
      if (cameraMode === 'gentle') {
        const driftX = lerp(wc.startAnchor.x, wc.endAnchor.x, easedU) - (wc.startAnchor.x + wc.endAnchor.x) * 0.5;
        const driftY = lerp(wc.startAnchor.y, wc.endAnchor.y, easedU) - (wc.startAnchor.y + wc.endAnchor.y) * 0.5;
        rawCamX[f] = wc.cx + driftX * 0.18;
        rawCamY[f] = wc.cy + driftY * 0.18;
        rawLogS[f] = Math.log(Math.max(0.02, wc.scale));
      } else {
        // follow：平滑追踪当期活跃线头重心
        let sumHx = 0;
        let sumHy = 0;
        let hCount = 0;
        w.segmentIndices.forEach((segIdx) => {
          const plan = segmentPlans[segIdx];
          const pU = clamp01((f - plan.startFrame) / plan.scheduledDuration);
          const pt = getPointAtDistance(plan.metrics, plan.metrics.totalLength * easeVideoProgress(pU));
          sumHx += pt.x;
          sumHy += pt.y;
          hCount += 1;
        });
        rawCamX[f] = hCount > 0 ? sumHx / hCount : wc.cx;
        rawCamY[f] = hCount > 0 ? sumHy / hCount : wc.cy;
        rawLogS[f] = Math.log(Math.max(0.02, defaultCamera.scale * 1.52));
      }
    } else {
      // 处于两个批次之间的年份快进桥：三次平滑移镜至下一走廊
      let nextIdx = schedule.waves.findIndex((w) => w.startFrame > f);
      if (nextIdx <= 0) nextIdx = 0;
      const prevIdx = Math.max(0, nextIdx - 1);
      const wPrev = schedule.waves[prevIdx];
      const wNext = schedule.waves[nextIdx];
      const bridgeU = inOutCubic((f - wPrev.holdEndFrame) / Math.max(1, wNext.startFrame - wPrev.holdEndFrame));
      const cPrev = waveCameras[prevIdx];
      const cNext = waveCameras[nextIdx];
      rawCamX[f] = lerp(cPrev.cx, cNext.cx, bridgeU);
      rawCamY[f] = lerp(cPrev.cy, cNext.cy, bridgeU);
      const sPrev = cameraMode === 'follow' ? defaultCamera.scale * 1.32 : cPrev.scale;
      const sNext = cameraMode === 'follow' ? defaultCamera.scale * 1.32 : cNext.scale;
      rawLogS[f] = Math.log(Math.max(0.02, lerp(sPrev, sNext, bridgeU)));
    }
  }

  const smoothRadius = cameraMode === 'overview' ? 2 : Math.max(4, Math.round(fps * 0.34));
  const smoothCamX = smoothTrackArray(rawCamX, smoothRadius, 3);
  const smoothCamY = smoothTrackArray(rawCamY, smoothRadius, 3);
  const smoothLogS = smoothTrackArray(rawLogS, smoothRadius, 3);

  // —— 站名分级 + 分时避让 ——
  // 在若干缩放档（1 倍总览 … 本片最大推近倍数）上依次做贪心避让：先放换乘多的大站，再放线路尽头、分期起终点，最后普通站。
  // 避让按时间算：某站站名从车站开通起显示，直到旁边开通了更重要的车站（或它的站名）才淡出让位。
  // 所以早年线网稀疏时站名基本都在，越往后越只剩大站；同一时刻画面上的站名互不重叠。
  // 缩放档：某站要推近到第 k 档才放得下，就只在镜头推近到该档以上时显示，镜头随线网扩大拉远时次要站名淡出。
  // 不再有「必显站」绕过避让（以前换乘站和每段起终点都强制显示，市中心几乎全是换乘站，越密越糊）；
  // 只有换乘最多的几个枢纽可以压住邻站圆点，但仍不许和别的站名重叠。「海报固定」保持全部显示。
  type LabelTier = { dir: number; from: number; until: number[] };
  const labelLevels: number[] = [1];
  const labelTiers = (() => {
    const tiers = new Map<string, LabelTier>();
    // 仅在小型方案（≤24 站）下「海报固定」才全显；中大型线网即使未切 adaptive 也强制启用避让防叠字
    const isPaper = settings.labelDensity !== 'adaptive' && settings.labelDensity !== 'key' && realStations.length <= 24;
    let maxRatio = 1;
    for (let f = 0; f < totalFrames; f += 1) {
      maxRatio = Math.max(maxRatio, Math.exp(smoothLogS[f]) / Math.max(0.02, defaultCamera.scale));
    }
    if (!isPaper && maxRatio > 1.05) {
      const steps = Math.ceil(Math.log(maxRatio) / Math.log(1.32));
      for (let k = 1; k <= steps; k += 1) labelLevels.push(Math.pow(maxRatio, k / steps));
    }
    const arrivalOf = (id: string) => stationArrivalsMap.get(id)?.[0]?.frame ?? Infinity;
    const eligible = allStations
      .filter((st) => !isJunctionStation(st) && st.labelPosition !== 'hidden' && arrivalOf(st.id) < Infinity)
      .filter((st) => settings.labelDensity !== 'key' || keyStationIds.has(st.id))
      .map((st, order) => ({ st, order, priority: labelPriority(st) }))
      .sort((a, b) => b.priority - a.priority || a.order - b.order)
      .map((entry) => entry.st);
    const fitAll = new Map(allStations.map((st) => [st.id, toFitAllCanvasPoint(st)]));
    const linePolylines = Array.from(sectionPoints.values()).map((pts) => pts.map((pt) => worldToCanvasFitAll(pt)));
    const minVisibleFrames = Math.round(fps * 1.2);

    const CELL = 40;
    const forCells = (r: RectBox, fn: (key: number) => void) => {
      const x0 = Math.floor(r.x / CELL);
      const x1 = Math.floor((r.x + r.width) / CELL);
      const y0 = Math.floor(r.y / CELL);
      const y1 = Math.floor((r.y + r.height) / CELL);
      for (let gx = x0; gx <= x1; gx += 1) for (let gy = y0; gy <= y1; gy += 1) fn(gx * 100003 + gy);
    };
    // 带时间区间的占位框：[from, until) 内存在
    type TimedBox = RectBox & { owner: string; from: number; until: number };
    const makeTimedGrid = () => {
      const cells = new Map<number, TimedBox[]>();
      return {
        add: (r: RectBox, owner: string, from: number, until: number) => {
          const item: TimedBox = { ...r, owner, from, until };
          forCells(r, (key) => {
            const list = cells.get(key);
            if (list) list.push(item);
            else cells.set(key, [item]);
          });
          return item;
        },
        // 从 start 起，第一次与 r 冲突的时刻（没有冲突返回 Infinity），以及 start 时刻已经重叠的个数
        firstConflict: (r: RectBox, start: number, ignoreOwner: string) => {
          const seen = new Set<TimedBox>();
          let at = Infinity;
          let overlapsNow = 0;
          forCells(r, (key) => {
            (cells.get(key) || []).forEach((item) => {
              if (seen.has(item) || item.owner === ignoreOwner) return;
              seen.add(item);
              if (item.until <= start || !rectsOverlap(r, item)) return;
              at = Math.min(at, Math.max(item.from, start));
              if (item.from <= start) overlapsNow += 1;
            });
          });
          return { at, overlapsNow };
        }
      };
    };
    // 线路采样点：站名尽量不压在线上（压线不算冲突，只是不优先）
    const makeLinePointCounter = (ratio: number) => {
      const cells = new Map<number, number[]>();
      const step = 7;
      linePolylines.forEach((pts) => {
        for (let i = 1; i < pts.length; i += 1) {
          const ax = pts[i - 1].x * ratio;
          const ay = pts[i - 1].y * ratio;
          const bx = pts[i].x * ratio;
          const by = pts[i].y * ratio;
          const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
          for (let j = 0; j < n; j += 1) {
            const x = ax + ((bx - ax) * j) / n;
            const y = ay + ((by - ay) * j) / n;
            const key = Math.floor(x / CELL) * 100003 + Math.floor(y / CELL);
            const list = cells.get(key);
            if (list) list.push(x, y);
            else cells.set(key, [x, y]);
          }
        }
      });
      return (r: RectBox) => {
        let hits = 0;
        forCells(r, (key) => {
          const list = cells.get(key);
          if (!list) return;
          for (let i = 0; i < list.length; i += 2) {
            if (list[i] >= r.x && list[i] <= r.x + r.width && list[i + 1] >= r.y && list[i + 1] <= r.y + r.height) hits += 1;
          }
        });
        return hits;
      };
    };

    const padLabelX = visualMetrics.labelPadX;
    const padLabelY = visualMetrics.labelPadY;
    labelLevels.forEach((ratio, levelIdx) => {
      const boxAt = (st: Station, dir: number): RectBox => {
        const p = fitAll.get(st.id)!;
        const b = stationLabelBox(st, p.x * ratio, p.y * ratio, dir, ratio);
        return {
          x: b.x - padLabelX,
          y: b.y - padLabelY,
          width: b.width + padLabelX * 2,
          height: b.height + padLabelY * 2
        };
      };
      const labelGrid = makeTimedGrid();
      const dotGrid = makeTimedGrid();
      allStations.forEach((st) => {
        if (isJunctionStation(st)) return;
        const p = fitAll.get(st.id)!;
        const r = stationDotRadiusAt(st, ratio) + 3.2 * Math.max(0.75, uiScale);
        dotGrid.add({ x: p.x * ratio - r, y: p.y * ratio - r, width: r * 2, height: r * 2 }, st.id, arrivalOf(st.id), Infinity);
      });
      const linePointsIn = makeLinePointCounter(ratio);
      // 粗档已放下的站名先按原方向、原时段占位：推近到本档时它们必须照样显示，且不跳位
      const carried = new Map<string, TimedBox>();
      if (levelIdx > 0) {
        tiers.forEach((tier, id) => {
          const st = stationById.get(id);
          if (st) carried.set(id, labelGrid.add(boxAt(st, tier.dir), id, tier.from, tier.until[levelIdx - 1]));
        });
      }
      // 按优先级逐站放置
      eligible.forEach((st) => {
        const from = arrivalOf(st.id);
        const existing = tiers.get(st.id);
        if (existing) {
          // 已有站名在本档只可能显示得更久：从原时段往后延，直到碰上别的站名或车站
          const item = carried.get(st.id)!;
          const box = boxAt(st, existing.dir);
          const labelHit = labelGrid.firstConflict(box, from, st.id);
          const dotHit = dotGrid.firstConflict(box, from, st.id);
          const until = Math.max(existing.until[levelIdx - 1], Math.min(labelHit.at, dotHit.at));
          existing.until[levelIdx] = until;
          item.until = until;
          return;
        }
        const forced = LABEL_POSITION_KEYS.indexOf(st.labelPosition || 'auto');
        const dirs = forced >= 0 ? [forced] : [0, 1, 2, 3, 4, 5, 6, 7];
        let best: { dir: number; until: number; value: number; box: RectBox } | null = null;
        for (let order = 0; order < dirs.length; order += 1) {
          const box = boxAt(st, dirs[order]);
          const labelHit = labelGrid.firstConflict(box, from, st.id);
          const dotHit = dotGrid.firstConflict(box, from, st.id);
          let until = Infinity;
          let score = order * 1.5;
          if (isPaper) {
            score += (labelHit.overlapsNow + dotHit.overlapsNow) * 80;
            score += Math.min(40, linePointsIn(box) * 3);
          } else {
            until = Math.min(labelHit.at, dotHit.at);
            score += Math.min(40, linePointsIn(box) * 3);
          }
          if (until - from < minVisibleFrames) continue;
          // 显示得越久越好（每秒折合 3 分），其次方位顺序与压线少
          const value = (Math.min(until, totalFrames) - from) / Math.max(1, fps) * 3 - score;
          if (!best || value > best.value) best = { dir: dirs[order], until, value, box };
        }
        if (!best) return;
        const tier = { dir: best.dir, from, until: labelLevels.map(() => from) };
        tier.until[levelIdx] = best.until;
        tiers.set(st.id, tier);
        labelGrid.add(best.box, st.id, from, best.until);
      });
    });
    return tiers;
  })();

  // 自动生成的片头副标题（当用户未手填副标题时，展示纪年跨度与规模摘要，避免片头单薄）
  const totalUniqueLines = new Set(segmentPlans.map((p) => p.line.id)).size;
  const totalUniqueStations = new Set(segmentPlans.flatMap((p) => p.stationIds)).size;
  const firstBadge = extractVideoEraBadge(segmentPlans[0].segment, 0, dateMode);
  const lastBadge = extractVideoEraBadge(segmentPlans[segmentPlans.length - 1].segment, segmentPlans.length - 1, dateMode);
  const autoSubtitle =
    dateMode === 'date' && firstBadge !== lastBadge
      ? `${firstBadge} — ${lastBadge}  ·  ${totalUniqueLines} 条线路  ·  ${totalUniqueStations} 座车站`
      : `${totalUniqueLines} 条线路  ·  ${totalUniqueStations} 座车站`;
  const effectiveSubtitle = userSubtitleText || autoSubtitle;
  // 片尾「截至 XXXX 年」：取所有区间里最晚的开通年份（线网可能仍在建，不说「竣工」）
  const finalYearLabel = (() => {
    if (dateMode !== 'date') return null;
    let latest: number | null = null;
    segmentPlans.forEach((p) => {
      const year = parseVideoDecimalYear(p.segment.openDate);
      if (year !== null && (latest === null || year > latest)) latest = year;
    });
    return latest === null ? null : String(Math.floor(latest + 1e-4));
  })();

  const introTeaserAlpha = (f: number) =>
    f <= teaserHoldFrames ? 1 : 1 - inOutCubic(clamp01((f - teaserHoldFrames) / teaserFadeFrames));
  let teaserLayer: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null;
  const getTeaserLayer = () => {
    if (!teaserLayer) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const layerCtx = canvas.getContext('2d');
      if (!layerCtx) return null;
      teaserLayer = { canvas, ctx: layerCtx };
    }
    return teaserLayer;
  };

  const popSpanFrames = Math.max(7, Math.round(fps * 0.38));
  const labelRevealFrames = Math.max(8, Math.round(fps * 0.42));
  const labelYieldFrames = Math.max(6, Math.round(fps * 0.35));
  const icRippleFrames = Math.max(12, Math.round(fps * 0.68));

  // teaserLayer：只把「全部开通后的线网」画到透明图层上（片头预告用，镜头与当前帧一致，不画底图/站名/HUD）
  const drawFrame = (ctx: CanvasRenderingContext2D, rawFrame: number, teaserLayerPass = false) => {
    const frame = Math.max(0, Math.min(totalFrames - 1, Math.floor(rawFrame)));
    camera.x = smoothCamX[frame];
    camera.y = smoothCamY[frame];
    camera.scale = Math.exp(smoothLogS[frame]);

    const camRatio = camera.scale / Math.max(0.02, defaultCamera.scale);
    const darkOutlineColor = usesDarkVideoSurface ? '#f8fafc' : '#0f172a';
    const isOutro = frame >= bodyEndFrame;
    const outroProgress = isOutro ? clamp01((frame - bodyEndFrame) / Math.max(1, Math.min(outroFrames * 0.45, fps * 1.4))) : 0;

    // 1. 绘制背景与底图
    const drawBackdrop = () => {
      ctx.clearRect(0, 0, width, height);
      if (isLightCityVideo) {
        const lcPal = getLightCityPalette(usesDarkVideoSurface);
        ctx.fillStyle = lcPal.canvasBg;
        ctx.fillRect(0, 0, width, height);
        drawLightCityToCanvas2D({
          ctx,
          lightCity: settings.baseMap.lightCity,
          isDark: usesDarkVideoSurface,
          worldToCanvas,
          worldScale: camera.scale,
          fontStack: SANS_STACK
        });
      } else {
        const bgGrad = ctx.createRadialGradient(
          width * 0.5,
          height * 0.44,
          width * 0.05,
          width * 0.5,
          height * 0.5,
          Math.max(width, height) * 0.78
        );
        if (usesDarkVideoSurface) {
          bgGrad.addColorStop(0, '#0b1426');
          bgGrad.addColorStop(0.58, '#060b16');
          bgGrad.addColorStop(1, '#03060d');
        } else {
          bgGrad.addColorStop(0, '#ffffff');
          bgGrad.addColorStop(0.65, '#f6f8fc');
          bgGrad.addColorStop(1, '#edf2f9');
        }
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, width, height);

        if (amapImages.length > 0) {
          amapImages.forEach(({ patch, image }) => {
            const topLeft = worldToCanvas({ x: patch.x, y: patch.y });
            const patchWidth = patch.coreWidth * camera.scale;
            const patchHeight = patch.coreHeight * camera.scale;
            if (topLeft.x > width || topLeft.y > height || topLeft.x + patchWidth < 0 || topLeft.y + patchHeight < 0) return;
            const origin = worldToCanvas({ x: patch.imageX, y: patch.imageY });
            ctx.save();
            ctx.beginPath();
            ctx.rect(topLeft.x, topLeft.y, patchWidth + 0.5, patchHeight + 0.5);
            ctx.clip();
            ctx.drawImage(image, origin.x, origin.y, patch.imageWidth * camera.scale, patch.imageHeight * camera.scale);
            ctx.restore();
          });
        } else {
          // 精密制图坐标微点阵（整数像素对齐，避免镜头缩放/平移时全屏 1400+ 子像素闪烁消耗视频码率产生噪点）
          const step = Math.max(26, Math.round(38 * uiScale));
          const offsetX = ((Math.round(width / 2 - camera.x * camera.scale) % step) + step) % step;
          const offsetY = ((Math.round(height / 2 - camera.y * camera.scale) % step) + step) % step;
          const dotSize = Math.max(1, Math.round(1.5 * uiScale));
          ctx.save();
          ctx.fillStyle = usesDarkVideoSurface ? 'rgba(148, 197, 253, 0.065)' : 'rgba(100, 116, 139, 0.095)';
          for (let gx = offsetX; gx < width; gx += step) {
            for (let gy = offsetY; gy < height; gy += step) {
              ctx.fillRect(gx, gy, dotSize, dotSize);
            }
          }
          ctx.restore();
        }
      }

      // 电影感柔和外暗角（Vignette），消除平涂 Excel 感
      const vig = ctx.createRadialGradient(
        width * 0.5,
        height * 0.48,
        Math.min(width, height) * 0.34,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.76
      );
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, usesDarkVideoSurface ? 'rgba(1, 3, 10, 0.56)' : 'rgba(15, 23, 42, 0.065)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, width, height);
    };

    const drawPolylinePoints = (
      pts: VideoPoint[],
      strokeStyle: string,
      pxWidth: number,
      alpha = 1,
      dashed = false,
      glowColor?: string,
      glowBlur = 0
    ) => {
      if (pts.length < 2 || alpha <= 0.005) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = pxWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (dashed) {
        ctx.setLineDash([Math.max(5, 7 * uiScale), Math.max(5, 6.5 * uiScale)]);
      }
      if (glowColor && glowBlur > 0) {
        ctx.shadowColor = glowColor;
        ctx.shadowBlur = glowBlur;
      }
      ctx.beginPath();
      const p0 = worldToCanvas(pts[0]);
      ctx.moveTo(p0.x, p0.y);
      for (let i = 1; i < pts.length; i += 1) {
        const p = worldToCanvas(pts[i]);
        ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
      ctx.restore();
    };

    // 流光前锋（Comet Glow Front）：尾迹高亮 + 柔和径向光晕核
    const drawCometFront = (metrics: ReturnType<typeof getPathMetrics>, currentDist: number, color: string) => {
      const tipWorld = getPointAtDistance(metrics, currentDist);
      const tip = worldToCanvas(tipWorld);
      const baseLw = Math.max(1.5 * uiScale, preset.lineWidth * visualMetrics.lineScaleAt(camRatio));
      const tailLenWorld = Math.min(currentDist, (44 * uiScale) / Math.max(0.12, camera.scale));

      if (tailLenWorld > 0.5) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.shadowColor = color;
        ctx.shadowBlur = 16 * uiScale;
        ctx.strokeStyle = '#ffffff';
        ctx.globalAlpha = 0.72;
        ctx.lineWidth = baseLw * 0.52;
        strokePathSlice(ctx, metrics, currentDist - tailLenWorld, currentDist);
        ctx.restore();
      }

      const glowR = Math.max(10, baseLw * 2.5);
      const rad = ctx.createRadialGradient(tip.x, tip.y, 0, tip.x, tip.y, glowR);
      rad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
      rad.addColorStop(0.28, color);
      rad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.save();
      ctx.globalCompositeOperation = usesDarkVideoSurface ? 'lighter' : 'source-over';
      ctx.fillStyle = rad;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, glowR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, baseLw * 0.36);
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, Math.max(3.5, baseLw * 0.68), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    };

    const fillArcBand = (
      cx: number,
      cy: number,
      rOuter: number,
      rInner: number,
      startDeg: number,
      sweepDeg: number,
      color: string
    ) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(cx, cy, rOuter, degToRad(startDeg), degToRad(startDeg + sweepDeg));
      ctx.arc(cx, cy, rInner, degToRad(startDeg + sweepDeg), degToRad(startDeg), true);
      ctx.closePath();
      ctx.fill();
    };

    const drawStationNode = (station: Station, evalFrame: number) => {
      if (isJunctionStation(station)) return;
      const arrivals = stationArrivalsMap.get(station.id) || [];
      const activeArrivals = arrivals.filter((a) => evalFrame >= a.frame);
      const isActive = activeArrivals.length > 0;
      if (!isActive && unopenedStyle === 'hidden') return;

      const colors = activeArrivals.map((a) => a.color);
      const isInterchange = colors.length > 1;
      const singleLineNudge = !isInterchange ? videoParallelLayout.stationTrackNudges.get(station.id) : undefined;
      const baseWorld = stationWorld(station);
      const point = singleLineNudge
        ? worldToCanvas({ x: baseWorld.x + singleLineNudge.dx, y: baseWorld.y + singleLineNudge.dy })
        : toCanvasPoint(station);

      const firstArr = activeArrivals[0];
      const popScale = isActive ? outBack((evalFrame - firstArr.frame) / popSpanFrames) : 0.88;
      const nodeScale = visualMetrics.nodeScaleAt(camRatio);
      const stationScale = nodeScale * Math.max(0.05, popScale);
      const fallbackColor = colors[0] || mutedStationStroke;

      ctx.save();
      // 初次到站柔和单环涟漪
      if (isActive) {
        const firstElapsed = evalFrame - firstArr.frame;
        if (firstElapsed >= 0 && firstElapsed <= popSpanFrames * 1.25) {
          const u = firstElapsed / (popSpanFrames * 1.25);
          ctx.save();
          ctx.globalAlpha = 0.34 * (1 - u);
          ctx.strokeStyle = firstArr.color;
          ctx.lineWidth = Math.max(1.2 * uiScale, 2.2 * nodeScale);
          ctx.beginPath();
          ctx.arc(point.x, point.y, (preset.normalStationRadius + 2.5 + outCubic(u) * 12) * nodeScale, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }

      // 升级为换乘枢纽瞬间的双环合龙脉冲
      if (isInterchange && activeArrivals[1]) {
        const icElapsed = evalFrame - activeArrivals[1].frame;
        if (icElapsed >= 0 && icElapsed <= icRippleFrames) {
          const u = icElapsed / icRippleFrames;
          ctx.save();
          ctx.globalAlpha = 0.48 * (1 - u);
          ctx.strokeStyle = activeArrivals[1].color;
          ctx.lineWidth = Math.max(1.5 * uiScale, 2.8 * nodeScale * (1 - u * 0.4));
          ctx.beginPath();
          ctx.arc(point.x, point.y, (preset.interchangeRadius + 3.5 + outCubic(u) * 18) * nodeScale, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }

      if (isInterchange) {
        const icMorph = outBack((evalFrame - activeArrivals[1].frame) / popSpanFrames);
        const plan = planInterchange(preset.interchangeShape, preset.interchangeOuterStroke, colors);
        const r = Math.max(
          2.5 * uiScale,
          lerp(preset.normalStationRadius, preset.interchangeRadius, clamp(icMorph, 0, 1.16)) * nodeScale
        );
        const ringW = Math.max(0.85 * uiScale, preset.interchangeStrokeWidth * nodeScale);

        if (plan.shape === 'curvedArrows') {
          const innerR = r * 0.42;
          const outerR = r * 0.72;
          ctx.fillStyle = mutedStationFill;
          ctx.beginPath();
          ctx.arc(point.x, point.y, r, 0, Math.PI * 2);
          ctx.fill();
          plan.curvedArrows.forEach((arrow) => {
            fillCurvedArrowCanvas2d(ctx, point.x, point.y, innerR, outerR, arrow);
          });
          const strokeColor = plan.outerStroke === 'lineColor' ? colors[0] || fallbackColor : darkOutlineColor;
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = ringW;
          ctx.beginPath();
          ctx.arc(point.x, point.y, r, 0, Math.PI * 2);
          ctx.stroke();
        } else if (plan.shape === 'lineColorArcs') {
          ctx.fillStyle = mutedStationFill;
          ctx.beginPath();
          ctx.arc(point.x, point.y, r, 0, Math.PI * 2);
          ctx.fill();
          const rInner = Math.max(0, r - ringW);
          plan.sectors.forEach((s) => fillArcBand(point.x, point.y, r, rInner, s.startDeg, s.sweepDeg, s.color));
        } else if (plan.shape === 'capsule') {
          const cap = computeCapsuleLayout(r, plan.colors);
          roundRect(ctx, point.x - cap.width / 2, point.y - cap.height / 2, cap.width, cap.height, cap.cornerRadius);
          ctx.fillStyle = mutedStationFill;
          ctx.fill();
          ctx.strokeStyle = darkOutlineColor;
          ctx.lineWidth = ringW;
          ctx.stroke();
          cap.dots.forEach((dot) => {
            ctx.fillStyle = dot.color;
            ctx.beginPath();
            ctx.arc(point.x + dot.cx, point.y, cap.dotRadius, 0, Math.PI * 2);
            ctx.fill();
          });
        } else if (plan.shape === 'hubCapsule') {
          const hub = computeHubCapsuleLayout(r, plan.colors);
          roundRect(ctx, point.x - hub.width / 2, point.y - hub.height / 2, hub.width, hub.height, hub.cornerRadius);
          ctx.fillStyle = mutedStationFill;
          ctx.fill();
          ctx.strokeStyle = darkOutlineColor;
          ctx.lineWidth = ringW;
          ctx.stroke();
          hub.bars.forEach((bar) => {
            roundRect(ctx, point.x + bar.x, point.y + bar.y, hub.barWidth, hub.barHeight, hub.barRadius);
            ctx.fillStyle = bar.color;
            ctx.fill();
          });
        } else if (plan.shape === 'beckRing') {
          ctx.fillStyle = mutedStationFill;
          ctx.strokeStyle = darkOutlineColor;
          ctx.lineWidth = ringW;
          ctx.beginPath();
          ctx.arc(point.x, point.y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillStyle = mutedStationFill;
          ctx.strokeStyle = darkOutlineColor;
          ctx.lineWidth = ringW;
          ctx.beginPath();
          ctx.arc(point.x, point.y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.lineWidth = Math.max(0.55 * uiScale, ringW * 0.5);
          ctx.beginPath();
          ctx.arc(
            point.x,
            point.y,
            Math.max(1.1 * uiScale, preset.interchangeInnerRadius * nodeScale),
            0,
            Math.PI * 2
          );
          ctx.stroke();
        }
        ctx.restore();
        return;
      }

      const r = Math.max(1.35 * uiScale, preset.normalStationRadius * stationScale);
      const sw = Math.max(0.7 * uiScale, preset.normalStationStrokeWidth * stationScale);
      const tangentDeg = videoStationTangentAngles.get(station.id) || 0;
      if (!isActive) {
        ctx.globalAlpha = 0.52;
        ctx.fillStyle = mutedStationFill;
        ctx.strokeStyle = mutedStationStroke;
        ctx.lineWidth = sw;
        ctx.beginPath();
        ctx.arc(point.x, point.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (preset.stationShape === 'pill') {
        const pw = r * 1.15;
        const ph = r * 2.1;
        ctx.save();
        ctx.translate(point.x, point.y);
        ctx.rotate(degToRad(tangentDeg));
        roundRect(ctx, -pw / 2, -ph / 2, pw, ph, pw / 2);
        ctx.fillStyle = mutedStationFill;
        ctx.fill();
        ctx.strokeStyle = fallbackColor;
        ctx.lineWidth = sw;
        ctx.stroke();
        ctx.restore();
      } else if (preset.stationShape === 'squarePill') {
        const size = r * 1.92;
        roundRect(ctx, point.x - size / 2, point.y - size / 2, size, size, size * 0.28);
        ctx.fillStyle = mutedStationFill;
        ctx.fill();
        ctx.strokeStyle = fallbackColor;
        ctx.lineWidth = sw;
        ctx.stroke();
      } else if (preset.stationShape === 'tick') {
        const tickLen = r * 1.85;
        const tickW = Math.max(sw, r * 0.56);
        ctx.save();
        ctx.translate(point.x, point.y);
        ctx.rotate(degToRad(tangentDeg));
        ctx.strokeStyle = fallbackColor;
        ctx.lineWidth = tickW;
        ctx.lineCap = 'butt';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -tickLen);
        ctx.stroke();
        ctx.restore();
      } else {
        if (preset.stationShape === 'ring') {
          ctx.fillStyle = mutedStationFill;
          ctx.strokeStyle = fallbackColor;
          ctx.lineWidth = sw;
        } else {
          ctx.fillStyle = fallbackColor;
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = sw;
        }
        ctx.beginPath();
        ctx.arc(point.x, point.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    };

    // 整词微上浮平滑渐显站名（废除半截字符蹦字）
    const drawStationLabelSmooth = (station: Station, box: RectBox, revealU: number, baseAlpha: number) => {
      const eased = outCubic(revealU);
      const finalAlpha = baseAlpha * eased;
      if (finalAlpha <= 0.02) return;

      const floatOffsetY = (1 - eased) * 5.5 * uiScale;
      const textX = box.x + box.width / 2;
      const textY = box.y + box.height / 2 + floatOffsetY;
      const scaledFontPx = Math.round(labelFontSizeBase * labelFontScaleAt(camRatio));

      ctx.save();
      ctx.globalAlpha = finalAlpha;
      ctx.font = `${labelFontWeight} ${scaledFontPx}px ${SANS_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = clamp(scaledFontPx * (usesDarkVideoSurface ? 0.28 : 0.3), 2.4 * uiScale, 3.8 * uiScale);
      ctx.lineJoin = 'round';
      ctx.strokeStyle = textHalo;
      ctx.strokeText(station.name, textX, textY);
      ctx.fillStyle = usesDarkVideoSurface ? primaryText : settings.dotLabelStyle.color || primaryText;
      ctx.fillText(station.name, textX, textY);
      ctx.restore();
    };

    // 线路名胶囊：正在生长的线先不挂名（左上角播报条已经在报它），长完 0.45 秒内淡入；
    // 避开车站圆点、其他胶囊和大站站名，实在放不下就不画，返回本帧画出的胶囊框
    const drawLineEndpointBadges = (
      activeStationLines: Map<string, Set<string>>,
      alpha: number,
      evalFrame: number,
      majorLabelBoxes: RectBox[]
    ): RectBox[] => {
      const drawn: RectBox[] = [];
      if (!settings.showLineNameLabels || alpha <= 0.03) return drawn;
      const occupied: RectBox[] = allStations
        .filter((station) => !isJunctionStation(station))
        .map((station) => {
          const point = toCanvasPoint(station);
          const radius = stationDotRadiusAt(station, camRatio) + 6 * uiScale;
          return { x: point.x - radius, y: point.y - radius, width: radius * 2, height: radius * 2 };
        });
      occupied.push(...majorLabelBoxes);
      // 左下角纪年与计数器所在区域也不放胶囊
      occupied.push({
        x: 0,
        y: height - Math.round((isPortrait ? 230 : 200) * uiScale),
        width: isPortrait ? width : Math.round(780 * uiScale),
        height: height
      });
      const pillFontPx = Math.round(visualMetrics.pillFontSizeBase * visualMetrics.pillFontScaleAt(camRatio));
      const fadeFrames = Math.max(1, fps * 0.45);

      allLines.forEach((line) => {
        const plans = plansByLine.get(line.id) || [];
        if (plans.some((plan) => evalFrame >= plan.startFrame && evalFrame < plan.endFrame)) return;
        let lastEnd = -Infinity;
        plans.forEach((plan) => {
          if (plan.endFrame <= evalFrame) lastEnd = Math.max(lastEnd, plan.endFrame);
        });
        const lineAlpha = alpha * (lastEnd === -Infinity ? 1 : clamp01((evalFrame - lastEnd) / fadeFrames));
        if (lineAlpha <= 0.03) return;
        const ordered = line.stationIds
          .filter((id) => activeStationLines.get(id)?.has(line.id))
          .map((id) => stationById.get(id))
          .filter((st): st is Station => Boolean(st) && !isJunctionStation(st));
        if (ordered.length < 2) return;
        const label = line.name;
        ctx.font = `700 ${pillFontPx}px ${SANS_STACK}`;
        const labelWidth = Math.max(42 * uiScale, ctx.measureText(label).width + 13 * uiScale);
        const labelHeight = pillFontPx + 8 * uiScale;
        const terminalPairs = [
          { terminal: ordered[0], neighbor: ordered[1], preference: 0 },
          { terminal: ordered[ordered.length - 1], neighbor: ordered[ordered.length - 2], preference: 4 }
        ];
        const best = terminalPairs
          .flatMap(({ terminal, neighbor, preference }) => {
            if (!terminal || !neighbor) return [];
            const terminalPoint = toCanvasPoint(terminal);
            const neighborPoint = toCanvasPoint(neighbor);
            const dx = terminalPoint.x - neighborPoint.x;
            const dy = terminalPoint.y - neighborPoint.y;
            const len = Math.hypot(dx, dy) || 1;
            const outward = { x: dx / len, y: dy / len };
            const normal = { x: -outward.y, y: outward.x };
            const baseDistance = Math.max(16 * uiScale, stationDotRadiusAt(terminal, camRatio) + 12 * uiScale);
            return [0, 1].flatMap((ring) => {
              const along = baseDistance + ring * (labelHeight + 5 * uiScale);
              return [0, labelHeight + 6, -(labelHeight + 6)].map((sideOffset, index) => {
                const centerX = terminalPoint.x + outward.x * (along + labelWidth / 2) + normal.x * sideOffset;
                const centerY = terminalPoint.y + outward.y * (along + labelHeight / 2) + normal.y * sideOffset;
                return {
                  x: centerX - labelWidth / 2,
                  y: centerY - labelHeight / 2,
                  width: labelWidth,
                  height: labelHeight,
                  score: preference + index * 2 + ring * 3
                };
              });
            });
          })
          .map((candidate) => {
            let score = candidate.score;
            occupied.forEach((other) => {
              if (rectsOverlap(candidate, other)) score += 90;
            });
            if (candidate.x < 14 || candidate.y < 14 || candidate.x + candidate.width > width - 14 || candidate.y + candidate.height > height - 135) {
              score += 35;
            }
            return { ...candidate, score };
          })
          .sort((a, b) => a.score - b.score)[0];
        if (!best || best.score >= 90) return;
        occupied.push(best);
        drawn.push(best);
        ctx.save();
        ctx.globalAlpha = lineAlpha;
        const isSolidBadge = preset.lineBadgeStyle === 'solid' || preset.lineBadgeStyle === 'squareSolid';
        const badgeRadius = preset.lineBadgeStyle === 'squareSolid' ? best.height * 0.26 : best.height / 2;
        roundRect(ctx, best.x, best.y, best.width, best.height, badgeRadius);
        if (isSolidBadge) {
          ctx.fillStyle = line.color;
          ctx.fill();
        } else {
          ctx.fillStyle = usesDarkVideoSurface ? 'rgba(15, 23, 42, 0.90)' : 'rgba(255, 255, 255, 0.94)';
          ctx.strokeStyle = line.color;
          ctx.lineWidth = Math.max(1.3 * uiScale, 1.6 * uiScale);
          ctx.fill();
          ctx.stroke();
        }
        ctx.font = `700 ${pillFontPx}px ${SANS_STACK}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isSolidBadge
          ? getSolidBadgeTextColor(line.color)
          : usesDarkVideoSurface
            ? '#f8fafc'
            : line.color;
        ctx.fillText(label, best.x + best.width / 2, best.y + best.height / 2);
        ctx.restore();
      });
      return drawn;
    };

    // 绘制指定时间帧的完整线网空间场景，并返回实时累计指标（供左下角滚轮计数器使用）
    const renderNetworkAtFrame = (evalFrame: number, introPreview = false, overlayOnly = false) => {
      if (!overlayOnly) drawBackdrop();
      const baseLw = Math.max(1.5 * uiScale, preset.lineWidth * visualMetrics.lineScaleAt(camRatio));
      const casingLw = baseLw + Math.max(1.8 * uiScale, 2.4 * uiScale * clamp(Math.pow(camRatio, 0.45), 0.85, 1.5));

      // 1. 远期规划/在建虚线底轨（简办风）
      if (unopenedStyle === 'ghost' && !overlayOnly) {
        allSections.forEach((section) => {
          drawPolylinePoints(
            sectionPoints.get(section.id) || [],
            mutedLineColor,
            Math.max(1.5, baseLw * 0.72),
            introPreview ? 0.55 : 0.85,
            true
          );
        });
      }

      const drawOutOfStationTransferLinks = (settled: number, previewGhost: boolean) => {
        if (videoTransferLinks.length === 0) return;
        const transferW = Math.max(1.8 * uiScale, baseLw * 0.56);
        const dashScale = Math.max(0.75, transferW / 3.2);
        const transferStroke = usesDarkVideoSurface ? '#cbd5e1' : '#475569';
        const fadeFrames = Math.max(8, Math.round(popSpanFrames * 1.15));

        const resolveStationCanvasPt = (st: Station, activeCount: number) => {
          const singleNudge = activeCount <= 1 ? videoParallelLayout.stationTrackNudges.get(st.id) : undefined;
          if (singleNudge) {
            const bw = stationWorld(st);
            return worldToCanvas({ x: bw.x + singleNudge.dx, y: bw.y + singleNudge.dy });
          }
          return toCanvasPoint(st);
        };

        videoTransferLinks.forEach(({ link, stA, stB }) => {
          const arrA = stationArrivalsMap.get(stA.id) || [];
          const arrB = stationArrivalsMap.get(stB.id) || [];
          const activeA = previewGhost ? [] : arrA.filter((a) => evalFrame >= a.frame);
          const activeB = previewGhost ? [] : arrB.filter((a) => evalFrame >= a.frame);
          const isOpen = !previewGhost && activeA.length > 0 && activeB.length > 0;

          if (!isOpen && (unopenedStyle !== 'ghost' || overlayOnly)) return;

          const pA = resolveStationCanvasPt(stA, activeA.length);
          const pB = resolveStationCanvasPt(stB, activeB.length);

          if (!isOpen) {
            ctx.save();
            ctx.globalAlpha = previewGhost ? 0.36 : 0.48;
            ctx.strokeStyle = mutedLineColor;
            ctx.lineWidth = Math.max(1.3 * uiScale, transferW * 0.85);
            ctx.lineCap = 'round';
            ctx.setLineDash([4.8 * dashScale, 4.2 * dashScale]);
            ctx.beginPath();
            ctx.moveTo(pA.x, pA.y);
            ctx.lineTo(pB.x, pB.y);
            ctx.stroke();
            ctx.restore();
            return;
          }

          const bothOpenFrame = Math.max(arrA[0].frame, arrB[0].frame);
          const revealU = outCubic((evalFrame - bothOpenFrame) / fadeFrames);
          const alpha = clamp01(revealU * settled);
          if (alpha <= 0.01) return;

          ctx.save();
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          // 底色护边防止跨线糊色
          ctx.globalAlpha = alpha * 0.9;
          ctx.strokeStyle = surfaceCasingColor;
          ctx.lineWidth = transferW + 3 * dashScale;
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(pA.x, pA.y);
          ctx.lineTo(pB.x, pB.y);
          ctx.stroke();

          // 制图标准站外换乘虚线
          ctx.globalAlpha = alpha;
          ctx.strokeStyle = transferStroke;
          ctx.lineWidth = transferW;
          ctx.setLineDash([5.5 * dashScale, 4.5 * dashScale]);
          ctx.beginPath();
          ctx.moveTo(pA.x, pA.y);
          ctx.lineTo(pB.x, pB.y);
          ctx.stroke();

          // 可选站外换乘备注胶囊（线段足够长时于中点清晰呈现）
          const segLen = Math.hypot(pB.x - pA.x, pB.y - pA.y);
          if (link.label && !overlayOnly && segLen >= 42 * uiScale) {
            const midX = (pA.x + pB.x) / 2;
            const midY = (pA.y + pB.y) / 2;
            const fontSize = Math.max(9 * uiScale, 10.2 * uiScale * clamp(Math.pow(camRatio, 0.25), 0.9, 1.2));
            ctx.font = `600 ${fontSize}px ${SANS_STACK}`;
            const textW = ctx.measureText(link.label).width;
            const padX = 6 * uiScale;
            const pillW = textW + padX * 2;
            const pillH = fontSize + 6 * uiScale;

            ctx.setLineDash([]);
            roundRect(ctx, midX - pillW / 2, midY - pillH / 2, pillW, pillH, pillH / 2);
            ctx.fillStyle = usesDarkVideoSurface ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.95)';
            ctx.fill();
            ctx.strokeStyle = usesDarkVideoSurface ? 'rgba(148, 163, 184, 0.45)' : 'rgba(71, 85, 105, 0.35)';
            ctx.lineWidth = Math.max(0.8 * uiScale, 1 * uiScale);
            ctx.setLineDash([3 * uiScale, 2 * uiScale]);
            ctx.stroke();

            ctx.setLineDash([]);
            ctx.fillStyle = usesDarkVideoSurface ? '#e2e8f0' : '#334155';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(link.label, midX, midY + 0.5 * uiScale);
          }
          ctx.restore();
        });
      };

      if (introPreview) {
        drawOutOfStationTransferLinks(0.8, true);
        allStations.forEach((st) => drawStationNode(st, -1));
        return { openedLineCount: 0, openedStationCount: 0, totalKm: 0, activePlans: [] as Array<{ plan: SegmentPlan; u: number }> };
      }

      const completedPlans: SegmentPlan[] = [];
      const growingPlans: Array<{ plan: SegmentPlan; easedRatio: number; dist: number }> = [];
      const activeBannerPlans: Array<{ plan: SegmentPlan; u: number }> = [];
      const openedLineSet = new Set<string>();
      let accumulatedKm = 0;

      segmentPlans.forEach((plan) => {
        if (evalFrame < plan.startFrame) return;
        openedLineSet.add(plan.line.id);
        if (evalFrame >= plan.endFrame) {
          completedPlans.push(plan);
          accumulatedKm += plan.routeKm;
          if (evalFrame <= plan.holdEndFrame) {
            activeBannerPlans.push({ plan, u: 1 });
          }
        } else {
          const rawU = clamp01((evalFrame - plan.startFrame) / plan.scheduledDuration);
          const eased = easeVideoProgress(rawU);
          const dist = plan.metrics.totalLength * eased;
          growingPlans.push({ plan, easedRatio: eased, dist });
          activeBannerPlans.push({ plan, u: eased });
          accumulatedKm += plan.routeKm * eased;
        }
      });

      // 当有新线正在生长时，既有老线微退至 0.84 沉稳亮度突出当期焦点；片尾总览全部恢复 1.0
      const settledAlpha = growingPlans.length > 0 ? 0.84 : lerp(0.9, 1.0, outroProgress);

      // 2. 已开通线路（带桥式底衬描边防交叉糊色 + 完整支持国铁/高铁/城际/轻轨/在建/规划线型）
      completedPlans.forEach((plan) => {
        const lineStyle = plan.effectiveLineStyle || plan.line.lineStyle || 'solid';
        const effectiveCasingW =
          lineStyle === 'hsr-double'
            ? casingLw * 1.24
            : lineStyle === 'rail-checkered' || lineStyle === 'suburban-casing'
              ? casingLw * 1.12
              : casingLw;
        if (lineStyle !== 'planned-dashed' && lineStyle !== 'under-construction' && lineStyle !== 'tram-fine') {
          drawPolylinePoints(plan.points, surfaceCasingColor, effectiveCasingW, settledAlpha * 0.9);
        }
        strokeTrackPassesCanvas2d(
          ctx,
          () => {
            if (plan.points.length < 2) return;
            ctx.beginPath();
            const p0 = worldToCanvas(plan.points[0]);
            ctx.moveTo(p0.x, p0.y);
            for (let pi = 1; pi < plan.points.length; pi += 1) {
              const pt = worldToCanvas(plan.points[pi]);
              ctx.lineTo(pt.x, pt.y);
            }
          },
          {
            color: plan.line.color,
            lineStyle,
            baseWidth: baseLw,
            isDark: usesDarkVideoSurface,
            surfaceColor: surfaceCasingColor,
            presetCasingWidth: 0,
            alphaMultiplier: settledAlpha
          }
        );
      });

      // 3. 当前正在破土延伸的新线（外层柔光晕 + 桥式底衬 + 100% 饱满主线/轨道纹）
      growingPlans.forEach(({ plan, dist }) => {
        if (dist <= 0.2) return;
        const lineStyle = plan.effectiveLineStyle || plan.line.lineStyle || 'solid';
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.globalAlpha = usesDarkVideoSurface ? 0.28 : 0.18;
        ctx.strokeStyle = plan.line.color;
        ctx.lineWidth = baseLw * 2.5;
        strokePathSlice(ctx, plan.metrics, 0, dist);
        ctx.restore();

        if (lineStyle !== 'planned-dashed' && lineStyle !== 'under-construction' && lineStyle !== 'tram-fine') {
          ctx.save();
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.globalAlpha = 0.94;
          ctx.strokeStyle = surfaceCasingColor;
          ctx.lineWidth =
            lineStyle === 'hsr-double'
              ? casingLw * 1.24
              : lineStyle === 'rail-checkered' || lineStyle === 'suburban-casing'
                ? casingLw * 1.12
                : casingLw;
          strokePathSlice(ctx, plan.metrics, 0, dist);
          ctx.restore();
        }

        const growPasses = getTrackStrokePasses({
          color: plan.line.color,
          lineStyle,
          baseWidth: baseLw * 1.08,
          isDark: usesDarkVideoSurface,
          surfaceColor: surfaceCasingColor,
          presetCasingWidth: 0
        });
        for (let pi = 0; pi < growPasses.length; pi += 1) {
          const pass = growPasses[pi];
          ctx.save();
          ctx.globalAlpha = pass.opacity;
          ctx.strokeStyle = pass.stroke;
          ctx.lineWidth = pass.width;
          ctx.lineCap = pass.lineCap;
          ctx.lineJoin = 'round';
          if (pass.dash && pass.dash.length > 0) {
            ctx.setLineDash(pass.dash);
          } else {
            ctx.setLineDash([]);
          }
          strokePathSlice(ctx, plan.metrics, 0, dist);
          ctx.restore();
        }
      });

      // 3.5 站外换乘虚线（当两端车站均已开通时平滑淡入；未开通时在 ghost 模式下以规划虚线呈现）
      drawOutOfStationTransferLinks(settledAlpha, false);

      // 4. 站点圆点与换乘枢纽符号
      const activeStationLines = new Map<string, Set<string>>();
      let openedStationCount = 0;
      allStations.forEach((st) => {
        if (isJunctionStation(st)) return;
        const arrs = (stationArrivalsMap.get(st.id) || []).filter((a) => evalFrame >= a.frame);
        if (arrs.length > 0) {
          openedStationCount += 1;
          activeStationLines.set(st.id, new Set(arrs.map((a) => a.lineId)));
        }
        drawStationNode(st, evalFrame);
      });

      // 5. 流光前锋（置顶于普通站点之上，更具推进力）
      growingPlans.forEach(({ plan, dist }) => {
        if (dist > 0.2) {
          drawCometFront(plan.metrics, dist, plan.line.color);
        }
      });

      // 6/7. 站名（分级 + 分时避让）+ 线路首末站胶囊徽标
      // 先算出本帧可见站名的框：线路名胶囊避开总览档也放得下的站名，放不下就不画；
      // 只在推近时才放得下的次要站名被胶囊压住时，本帧让位
      if (!overlayOnly) {
        const visibleLabels: Array<{
          st: Station;
          box: RectBox;
          major: boolean;
          revealU: number;
          alpha: number;
        }> = [];
        const logCam = Math.log(Math.max(1e-3, camRatio));
        allStations.forEach((st) => {
          const tier = labelTiers.get(st.id);
          if (!tier) return;
          if (evalFrame < tier.from) return;
          // 每一档：镜头在该档以下 7% 的缩放范围内淡入/淡出；被新开通的重要车站挤掉前 0.35 秒淡出
          let visibility = 0;
          let majorAlpha = 0;
          labelLevels.forEach((level, levelIdx) => {
            const until = tier.until[levelIdx];
            if (evalFrame >= until) return;
            const zoomA = levelIdx === 0 ? 1 : clamp01((logCam - Math.log(level / 1.07)) / Math.log(1.07));
            const timeA = until === Infinity ? 1 : clamp01((until - evalFrame) / labelYieldFrames);
            visibility = Math.max(visibility, zoomA * timeA);
            if (levelIdx === 0) majorAlpha = timeA;
          });
          if (visibility <= 0.02) return;
          const major = majorAlpha > 0.5;
          const elapsed = evalFrame - tier.from;
          const isFresh = elapsed < fps * 1.6;
          const targetAlpha = isFresh || isOutro ? 1.0 : growingPlans.length > 0 ? 0.84 : 0.94;
          const p = toCanvasPoint(st);
          visibleLabels.push({
            st,
            box: stationLabelBox(st, p.x, p.y, tier.dir, camRatio),
            major,
            revealU: clamp01(elapsed / labelRevealFrames),
            alpha: targetAlpha * visibility
          });
        });
        const pillBoxes = drawLineEndpointBadges(
          activeStationLines,
          growingPlans.length > 0 ? 0.78 : 0.94,
          evalFrame,
          visibleLabels.filter((label) => label.major).map((label) => label.box)
        );
        visibleLabels.forEach((label) => {
          if (!label.major && pillBoxes.some((pill) => rectsOverlap(pill, label.box))) return;
          drawStationLabelSmooth(label.st, label.box, label.revealU, label.alpha);
        });
      }

      return {
        openedLineCount: openedLineSet.size,
        openedStationCount,
        totalKm: accumulatedKm,
        activePlans: activeBannerPlans
      };
    };

    // 2. 绘制 promo-v3 同款左下角无框大数字纪年 + 实时滚轮统计表
    const drawChronicleBottomHud = (stats: { openedLineCount: number; openedStationCount: number; totalKm: number }) => {
      const marginX = Math.round((isPortrait ? 36 : 56) * uiScale);
      const bottomY = height - Math.round((isPortrait ? 44 : 48) * uiScale);

      // 左下角柔和径向护眼衬底（无生硬矩形框，保任何底图 100% 清晰可读）
      // 用压扁的椭圆渐变并完整铺满椭圆外接框：上沿和右沿都淡出到 0，不会再被矩形裁出一道横线
      const shadeW = Math.round((isPortrait ? width * 0.95 : 880 * uiScale));
      const shadeH = Math.round((isPortrait ? 260 : 230) * uiScale);
      const shadeRx = Math.max(shadeW, shadeH) * 0.86;
      const shadeRy = shadeH * 1.6;
      const shadeGrad = ctx.createRadialGradient(0, 0, 10, 0, 0, shadeRx);
      if (usesDarkVideoSurface) {
        shadeGrad.addColorStop(0, 'rgba(3, 6, 15, 0.86)');
        shadeGrad.addColorStop(0.52, 'rgba(3, 6, 15, 0.46)');
        shadeGrad.addColorStop(1, 'rgba(3, 6, 15, 0)');
      } else {
        shadeGrad.addColorStop(0, 'rgba(246, 248, 252, 0.92)');
        shadeGrad.addColorStop(0.55, 'rgba(246, 248, 252, 0.56)');
        shadeGrad.addColorStop(1, 'rgba(246, 248, 252, 0)');
      }
      ctx.save();
      ctx.save();
      ctx.translate(marginX + shadeW * 0.18, height);
      ctx.scale(1, shadeRy / shadeRx);
      ctx.fillStyle = shadeGrad;
      ctx.fillRect(-shadeRx, -shadeRx, shadeRx * 2, shadeRx);
      ctx.restore();

      let statsStartX = marginX;

      if (showYearBadge) {
        const rollingYear = schedule.yearAtFrame(frame);
        let heroText = '';
        if (dateMode === 'date' && rollingYear !== null) {
          heroText = String(Math.floor(rollingYear + 1e-4));
        } else {
          // 阶段模式：取最近已开启段标签
          let latestPlan = segmentPlans[0];
          for (let i = 0; i < segmentPlans.length; i += 1) {
            if (frame >= segmentPlans[i].startFrame) latestPlan = segmentPlans[i];
          }
          heroText = extractVideoEraBadge(latestPlan.segment, latestPlan.stepIndex, dateMode);
        }

        const isFourDigitYear = /^\d{4}$/.test(heroText);
        const yearPx = Math.round((isFourDigitYear ? (isPortrait ? 86 : 112) : isPortrait ? 46 : 58) * uiScale);
        const kickerPx = Math.max(10, Math.round(12.5 * uiScale));

        ctx.font = `600 ${kickerPx}px ${MONO_STACK}`;
        ctx.fillStyle = usesDarkVideoSurface ? '#8aa4c8' : '#64748b';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        const kickerLabel = dateMode === 'date' ? 'OPENING YEAR · 开通纪年' : 'PHASE · 建设分期';
        ctx.fillText(kickerLabel, marginX, bottomY - yearPx - Math.round(8 * uiScale));

        ctx.font = `${isFourDigitYear ? 300 : 800} ${yearPx}px ${isFourDigitYear ? NUM_STACK : SANS_STACK}`;
        const yearGrad = ctx.createLinearGradient(0, bottomY - yearPx, 0, bottomY);
        if (usesDarkVideoSurface) {
          yearGrad.addColorStop(0, '#ffffff');
          yearGrad.addColorStop(1, '#b8ccf0');
        } else {
          yearGrad.addColorStop(0, '#0f172a');
          yearGrad.addColorStop(1, '#334155');
        }
        ctx.fillStyle = yearGrad;
        ctx.fillText(heroText, marginX, bottomY);

        const measuredHeroW = ctx.measureText(heroText).width;
        statsStartX = marginX + measuredHeroW + Math.round((isPortrait ? 28 : 44) * uiScale);

        // 竖向极细分割线
        const sepX = marginX + measuredHeroW + Math.round((isPortrait ? 14 : 22) * uiScale);
        ctx.strokeStyle = usesDarkVideoSurface ? 'rgba(148, 163, 184, 0.24)' : 'rgba(15, 23, 42, 0.14)';
        ctx.lineWidth = Math.max(1, 1.2 * uiScale);
        ctx.beginPath();
        ctx.moveTo(sepX, bottomY - Math.round(yearPx * 0.68));
        ctx.lineTo(sepX, bottomY - Math.round(6 * uiScale));
        ctx.stroke();
      }

      // 三列等宽动态计数器：线路 LINES / 车站 STATIONS / 里程 KM
      const numPx = Math.round((isPortrait ? 32 : 42) * uiScale);
      const unitPx = Math.max(10, Math.round(12 * uiScale));
      const colGap = Math.round((isPortrait ? 24 : 38) * uiScale);
      const items = [
        { val: String(stats.openedLineCount).padStart(2, '0'), lbl: '线路 LINES' },
        { val: String(stats.openedStationCount).padStart(3, '0'), lbl: '车站 STATIONS' },
        { val: stats.totalKm >= 100 ? stats.totalKm.toFixed(0) : stats.totalKm.toFixed(1), lbl: '里程 KM' }
      ];

      let cx = statsStartX;
      items.forEach((it) => {
        ctx.font = `400 ${numPx}px ${NUM_STACK}`;
        ctx.fillStyle = primaryText;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(it.val, cx, bottomY - Math.round(18 * uiScale));
        const valW = ctx.measureText(it.val).width;

        ctx.font = `600 ${unitPx}px ${MONO_STACK}`;
        ctx.fillStyle = usesDarkVideoSurface ? '#8aa4c8' : '#64748b';
        ctx.fillText(it.lbl, cx, bottomY - Math.round(2 * uiScale));
        const lblW = ctx.measureText(it.lbl).width;

        cx += Math.max(valW, lblW) + colGap;
      });

      ctx.restore();
    };

    // 3. 绘制左上角「简办动态演示」无框当期开通播报条 + 右上角紧凑已开通线路色标
    const drawTopChronicleOverlays = (activeBannerPlans: Array<{ plan: SegmentPlan; u: number }>) => {
      const margin = Math.round((isPortrait ? 28 : 42) * uiScale);

      if (isOutro) {
        // 片尾总览铭牌
        const fade = outCubic(outroProgress);
        ctx.save();
        ctx.globalAlpha = fade;
        const kickerPx = Math.max(10, Math.round(12.5 * uiScale));
        ctx.font = `600 ${kickerPx}px ${MONO_STACK}`;
        ctx.fillStyle = kickerColor;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(finalYearLabel ? `NETWORK · 截至 ${finalYearLabel} 年线网总览` : 'NETWORK · 线网总览', margin, margin);

        const hPx = Math.max(18, Math.round(28 * uiScale));
        ctx.font = `800 ${hPx}px ${SANS_STACK}`;
        ctx.lineWidth = 4 * uiScale;
        ctx.strokeStyle = textHalo;
        ctx.strokeText(titleText, margin, margin + Math.round(20 * uiScale));
        ctx.fillStyle = primaryText;
        ctx.fillText(titleText, margin, margin + Math.round(20 * uiScale));
        ctx.restore();

        // 右下角制作署名：片尾稍后淡入，不和总览铭牌抢第一眼
        const creditU = outCubic(clamp01((frame - bodyEndFrame - fps * 0.6) / Math.max(1, fps * 0.8)));
        if (creditU > 0.01) {
          const creditRight = width - margin;
          const creditBottom = height - Math.round((isPortrait ? 44 : 48) * uiScale) - (isAmapVideo ? Math.round(14 * uiScale) : 0);
          const brandPx = Math.max(14, Math.round(18 * uiScale));
          const urlPx = Math.max(10, Math.round(12.5 * uiScale));
          ctx.save();
          ctx.globalAlpha = creditU;
          ctx.textAlign = 'right';
          ctx.textBaseline = 'alphabetic';
          ctx.lineJoin = 'round';
          ctx.strokeStyle = textHalo;
          ctx.font = `600 ${urlPx}px ${MONO_STACK}`;
          ctx.lineWidth = Math.max(3, 4 * uiScale);
          ctx.strokeText('transitcanvas.com', creditRight, creditBottom);
          ctx.fillStyle = secondaryText;
          ctx.fillText('transitcanvas.com', creditRight, creditBottom);
          const brandY = creditBottom - urlPx - Math.round(8 * uiScale);
          ctx.font = `700 ${brandPx}px ${SANS_STACK}`;
          ctx.lineWidth = Math.max(3, 5 * uiScale);
          ctx.strokeText('用 TransitCanvas 制作', creditRight, brandY);
          ctx.fillStyle = primaryText;
          ctx.fillText('用 TransitCanvas 制作', creditRight, brandY);
          ctx.restore();
        }
      } else if (activeBannerPlans.length > 0) {
        // 最多并排展示当期同时开通的 3 条线路动态字幕条
        const visibleBanners = activeBannerPlans.filter(({ plan }) => plan.banner).slice(-3);
        const rowH = Math.round(38 * uiScale);
        const rowGap = Math.round(8 * uiScale);

        visibleBanners.forEach(({ plan }, idx) => {
          const enterFrames = Math.max(5, Math.round(fps * 0.26));
          const exitFrames = Math.max(5, Math.round(fps * 0.24));
          const enterU = outCubic((frame - plan.startFrame) / enterFrames);
          const exitU = outCubic((plan.holdEndFrame - frame) / exitFrames);
          const visAlpha = Math.min(enterU, exitU);
          if (visAlpha <= 0.02) return;

          const slideY = (1 - enterU) * -10 * uiScale + (1 - exitU) * -6 * uiScale;
          const ry = margin + idx * (rowH + rowGap) + slideY;
          const realPlanStations = plan.stationIds
            .map((id) => stationById.get(id))
            .filter((st): st is Station => Boolean(st) && !isJunctionStation(st));
          const startSt = realPlanStations[0] || stationById.get(plan.stationIds[0]);
          const endSt = realPlanStations[realPlanStations.length - 1] || stationById.get(plan.stationIds[plan.stationIds.length - 1]);
          const dateTag = formatVideoDateLabel(plan.segment, plan.stepIndex, dateMode);
          const routeText = `${startSt?.name || '-'} — ${endSt?.name || '-'}`;
          const metaText = `+${(plan.banner?.km ?? plan.routeKm).toFixed(1)} km · ${
            plan.banner?.stationCount || realPlanStations.length || plan.stationIds.length
          }站`;

          const badgeFontPx = Math.max(11, Math.round(13.5 * uiScale));
          const routeFontPx = Math.max(13, Math.round(16 * uiScale));
          const metaFontPx = Math.max(11, Math.round(12.5 * uiScale));

          ctx.save();
          ctx.globalAlpha = visAlpha;

          ctx.font = `700 ${badgeFontPx}px ${SANS_STACK}`;
          const badgeW = Math.round(ctx.measureText(plan.line.name).width + 20 * uiScale);
          ctx.font = `700 ${routeFontPx}px ${SANS_STACK}`;
          const routeW = ctx.measureText(routeText).width;
          ctx.font = `600 ${metaFontPx}px ${MONO_STACK}`;
          const dateAndMeta = `${dateTag}  ·  ${metaText}`;
          const metaW = ctx.measureText(dateAndMeta).width;

          const totalStripW = Math.min(
            width - margin * 2,
            Math.round(badgeW + 14 * uiScale + routeW + 16 * uiScale + metaW + 22 * uiScale)
          );

          // 轻盈毛玻璃胶囊底条（无重边框）
          roundRect(ctx, margin, ry, totalStripW, rowH, rowH / 2);
          ctx.fillStyle = usesDarkVideoSurface ? 'rgba(8, 15, 29, 0.78)' : 'rgba(255, 255, 255, 0.86)';
          ctx.shadowColor = usesDarkVideoSurface ? 'rgba(0, 0, 0, 0.32)' : 'rgba(15, 23, 42, 0.07)';
          ctx.shadowBlur = 14 * uiScale;
          ctx.fill();
          ctx.shadowBlur = 0;

          // 左侧线路彩色胶囊
          const innerPad = Math.round(4 * uiScale);
          const pillH = rowH - innerPad * 2;
          roundRect(ctx, margin + innerPad, ry + innerPad, badgeW, pillH, pillH / 2);
          ctx.fillStyle = plan.line.color;
          ctx.fill();

          ctx.font = `700 ${badgeFontPx}px ${SANS_STACK}`;
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(plan.line.name, margin + innerPad + badgeW / 2, ry + rowH / 2);

          // 起讫区间名
          const textLeft = margin + innerPad + badgeW + Math.round(12 * uiScale);
          ctx.font = `700 ${routeFontPx}px ${SANS_STACK}`;
          ctx.fillStyle = primaryText;
          ctx.textAlign = 'left';
          ctx.fillText(routeText, textLeft, ry + rowH / 2);

          // 日期与新增里程
          const metaLeft = textLeft + routeW + Math.round(14 * uiScale);
          if (metaLeft + 40 * uiScale < margin + totalStripW) {
            ctx.font = `500 ${metaFontPx}px ${MONO_STACK}`;
            ctx.fillStyle = secondaryText;
            ctx.fillText(dateAndMeta, metaLeft, ry + rowH / 2, margin + totalStripW - metaLeft - Math.round(14 * uiScale));
          }

          ctx.restore();
        });
      }

      // 右上角：紧凑低干扰已开通线路圆点图例条
      if (showLineLegend && !isPortrait) {
        const seen = new Set<string>();
        const openedLines: Line[] = [];
        segmentPlans.forEach((p) => {
          if (frame >= p.startFrame && !seen.has(p.line.id)) {
            seen.add(p.line.id);
            openedLines.push(p.line);
          }
        });
        if (openedLines.length > 0) {
          const pillH = Math.round(24 * uiScale);
          const fontPx = Math.max(10, Math.round(12 * uiScale));
          const maxSpanW = Math.round(width * 0.42);
          const legendCap = 12;
          const growingLineIds = new Set(
            activeBannerPlans.filter((b) => b.u < 1).map((b) => b.plan.line.id)
          );
          // 线路多于 12 条时：正在生长的线必显，其余名额给最近开通的线，更早的收进末尾「+N」
          let shownLines = openedLines;
          let hiddenCount = 0;
          if (openedLines.length > legendCap) {
            const slots = legendCap - 1;
            const keep = new Set(openedLines.filter((line) => growingLineIds.has(line.id)).slice(-slots).map((line) => line.id));
            for (let i = openedLines.length - 1; i >= 0 && keep.size < slots; i -= 1) keep.add(openedLines[i].id);
            shownLines = openedLines.filter((line) => keep.has(line.id));
            hiddenCount = openedLines.length - shownLines.length;
          }

          ctx.save();
          ctx.font = `600 ${fontPx}px ${SANS_STACK}`;
          let rightCursor = width - margin;
          let rowY = margin;
          const placePill = (pw: number) => {
            if (width - margin - (rightCursor - pw) > maxSpanW && rightCursor < width - margin) {
              rightCursor = width - margin;
              rowY += pillH + Math.round(6 * uiScale);
            }
            const px = rightCursor - pw;
            rightCursor = px - Math.round(6 * uiScale);
            return px;
          };
          shownLines.forEach((line) => {
            const tw = ctx.measureText(line.name).width;
            const pw = Math.round(tw + 22 * uiScale);
            const px = placePill(pw);
            const isGrowingNow = growingLineIds.has(line.id);
            roundRect(ctx, px, rowY, pw, pillH, pillH / 2);
            ctx.fillStyle = isGrowingNow
              ? line.color
              : usesDarkVideoSurface
                ? 'rgba(15, 23, 42, 0.74)'
                : 'rgba(255, 255, 255, 0.82)';
            ctx.fill();

            if (!isGrowingNow) {
              ctx.fillStyle = line.color;
              ctx.beginPath();
              ctx.arc(px + Math.round(10 * uiScale), rowY + pillH / 2, Math.round(3.6 * uiScale), 0, Math.PI * 2);
              ctx.fill();
            }

            ctx.fillStyle = isGrowingNow ? '#ffffff' : primaryText;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(line.name, px + (isGrowingNow ? pw / 2 : pw / 2 + Math.round(4 * uiScale)), rowY + pillH / 2);
          });
          if (hiddenCount > 0) {
            const moreText = `+${hiddenCount}`;
            const pw = Math.round(ctx.measureText(moreText).width + 18 * uiScale);
            const px = placePill(pw);
            roundRect(ctx, px, rowY, pw, pillH, pillH / 2);
            ctx.fillStyle = usesDarkVideoSurface ? 'rgba(15, 23, 42, 0.6)' : 'rgba(255, 255, 255, 0.66)';
            ctx.fill();
            ctx.fillStyle = secondaryText;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(moreText, px + pw / 2, rowY + pillH / 2);
          }
          ctx.restore();
        }
      }
    };

    // 4. 绘制电影级片头（呼吸感暗影蒙版 + 舒展排版）
    const drawCinematicIntro = (introFrame: number) => {
      renderNetworkAtFrame(0, true);

      const teaserU = segmentPlans.length < 2 ? 0 : introTeaserAlpha(introFrame);
      if (teaserU > 0.004) {
        const layer = getTeaserLayer();
        if (layer) {
          layer.ctx.setTransform(1, 0, 0, 1, 0, 0);
          layer.ctx.clearRect(0, 0, width, height);
          drawFrame(layer.ctx, introFrame, true);
          ctx.save();
          ctx.globalAlpha = teaserU;
          ctx.drawImage(layer.canvas, 0, 0);
          ctx.restore();
        }
      }
      // 预告期间压淡全屏衬底，让完整线网透出来；标题靠描边保证可读
      const shadeK = 1 - 0.72 * teaserU;

      const enterU = outCubic(introFrame / Math.max(1, titleFrames * 0.28));
      const exitU =
        introFrame > titleFrames * 0.74
          ? 1 - inOutCubic((introFrame - titleFrames * 0.74) / Math.max(1, titleFrames * 0.26))
          : 1;
      const alpha = clamp01(Math.min(enterU, exitU));

      ctx.save();
      const shade = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        width * 0.04,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.65
      );
      if (usesDarkVideoSurface) {
        shade.addColorStop(0, `rgba(2, 6, 15, ${0.86 * exitU * shadeK})`);
        shade.addColorStop(0.65, `rgba(2, 6, 15, ${0.58 * exitU * shadeK})`);
        shade.addColorStop(1, `rgba(2, 6, 15, ${0.28 * exitU * shadeK})`);
      } else {
        shade.addColorStop(0, `rgba(248, 250, 252, ${0.92 * exitU * shadeK})`);
        shade.addColorStop(0.68, `rgba(248, 250, 252, ${0.72 * exitU * shadeK})`);
        shade.addColorStop(1, `rgba(248, 250, 252, ${0.35 * exitU * shadeK})`);
      }
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, width, height);

      ctx.globalAlpha = alpha;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = textHalo;
      const liftY = (1 - enterU) * 14 * uiScale;
      const maxTitleW = width - Math.round(112 * uiScale);

      // 先测算主标题（超长时按实测宽度自动折行）与副标题字号，以字高为基准拉开舒展的垂直留白
      const kickerPx = Math.max(11, Math.round(14 * uiScale));
      const initialMainFontSize = Math.max(30, Math.round((isPortrait ? 64 : 84) * uiScale));
      const minMainFontSize = Math.max(24, Math.round((isPortrait ? 28 : 32) * uiScale));
      const titleLayout = layoutIntroTitleLines({
        text: titleText,
        maxWidth: maxTitleW,
        initialFontSize: initialMainFontSize,
        minFontSize: minMainFontSize,
        measureWidth: (sample, px) => {
          ctx.font = `800 ${px}px ${SANS_STACK}`;
          return ctx.measureText(sample).width;
        }
      });
      const mainFontSize = titleLayout.fontSize;
      const titleLines = titleLayout.lines;
      const mainLineStep = Math.round(mainFontSize * 1.24);
      const mainBlockHeight =
        titleLines.length > 1 ? mainLineStep * (titleLines.length - 1) + mainFontSize : mainFontSize;

      let subFontSize = Math.max(14, Math.round((isPortrait ? 21 : 25) * uiScale));
      if (effectiveSubtitle) {
        ctx.font = `500 ${subFontSize}px ${SANS_STACK}`;
        const measuredSub = ctx.measureText(effectiveSubtitle).width;
        if (measuredSub > maxTitleW) {
          subFontSize = Math.max(13, Math.floor((subFontSize * maxTitleW) / measuredSub));
        }
      }

      const mainCenterY = height / 2 - Math.round((effectiveSubtitle ? (isPortrait ? 18 : 20) : 6) * uiScale) + liftY;
      const mainTopY = mainCenterY - Math.round(mainBlockHeight * 0.5);
      const mainBottomY = mainCenterY + Math.round(mainBlockHeight * 0.5);
      const kickerGap = Math.round((isPortrait ? 26 : 30) * uiScale);
      const kickerY = mainTopY - kickerGap - Math.round(kickerPx * 0.5);
      const subtitleGap = Math.round((isPortrait ? 46 : 58) * uiScale);
      const subY = mainBottomY + subtitleGap + Math.round(subFontSize * 0.5);

      // 顶部等宽英文导语（Kicker）
      ctx.font = `600 ${kickerPx}px ${MONO_STACK}`;
      ctx.lineWidth = Math.max(3, 5 * uiScale);
      ctx.strokeText('URBAN RAIL TRANSIT CHRONICLE', width / 2, kickerY);
      ctx.fillStyle = kickerColor;
      ctx.fillText('URBAN RAIL TRANSIT CHRONICLE', width / 2, kickerY);

      // 主标题（支持窄屏超长标题居中双行排版）
      ctx.font = `800 ${mainFontSize}px ${SANS_STACK}`;
      ctx.lineWidth = Math.max(4, 10 * uiScale);
      ctx.fillStyle = primaryText;
      const firstLineY = mainCenterY - ((titleLines.length - 1) * mainLineStep) / 2;
      titleLines.forEach((lineText, idx) => {
        const ly = firstLineY + idx * mainLineStep;
        ctx.strokeText(lineText, width / 2, ly);
        ctx.fillText(lineText, width / 2, ly);
      });

      // 副标题（用户自定义或自动生成的年代里程摘要）
      if (effectiveSubtitle) {
        ctx.font = `500 ${subFontSize}px ${SANS_STACK}`;
        ctx.lineWidth = Math.max(3, 6 * uiScale);
        ctx.strokeText(effectiveSubtitle, width / 2, subY);
        ctx.fillStyle = secondaryText;
        ctx.fillText(effectiveSubtitle, width / 2, subY);
      }

      ctx.restore();
    };

    if (teaserLayerPass) {
      renderNetworkAtFrame(totalFrames - 1, false, true);
      return;
    }

    if (frame < titleFrames) {
      drawCinematicIntro(frame);
    } else {
      const stats = renderNetworkAtFrame(frame, false);
      drawTopChronicleOverlays(stats.activePlans);
      drawChronicleBottomHud(stats);
    }

    if (isAmapVideo && (amapImages.length > 0 || isPreviewPlaceholderMap)) {
      ctx.save();
      const attrPx = Math.max(10, Math.round(12 * uiScale));
      ctx.font = `500 ${attrPx}px ${SANS_STACK}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.lineWidth = 3;
      ctx.strokeStyle = textHalo;
      ctx.fillStyle = secondaryText;
      const attrText = isPreviewPlaceholderMap ? '预览示意网格（导出时叠加线网动画）' : '© 高德地图 · 静态底图';
      ctx.strokeText(attrText, width - Math.round(18 * uiScale), height - Math.round(10 * uiScale));
      ctx.fillText(attrText, width - Math.round(18 * uiScale), height - Math.round(10 * uiScale));
      ctx.restore();
    }

    if (opts.watermark) {
      const wmDark = settings.canvasTheme === 'dark';
      ctx.save();
      const wmPx = Math.max(11, Math.round(13 * uiScale));
      ctx.font = `600 ${wmPx}px ${SANS_STACK}`;
      const wmText = 'TransitCanvas 免费预览 · transitcanvas.com';
      const tw = ctx.measureText(wmText).width;
      const padX = Math.round(10 * uiScale);
      const pillH = Math.round(wmPx * 1.9);
      const pillW = Math.round(tw + padX * 2);
      const wx = width - Math.round(18 * uiScale) - pillW;
      const wy = Math.round(16 * uiScale);
      ctx.fillStyle = wmDark ? 'rgba(15, 23, 42, 0.68)' : 'rgba(255, 255, 255, 0.8)';
      ctx.strokeStyle = wmDark ? 'rgba(148, 163, 184, 0.3)' : 'rgba(15, 23, 42, 0.14)';
      ctx.lineWidth = Math.max(1, uiScale);
      roundRect(ctx, wx, wy, pillW, pillH, pillH / 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = wmDark ? 'rgba(241, 245, 249, 0.86)' : 'rgba(15, 23, 42, 0.78)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(wmText, wx + pillW / 2, wy + pillH / 2 + 0.5);
      ctx.restore();
    }
  };

  return {
    width,
    height,
    fps,
    totalFrames,
    totalDurationSec: totalFrames / fps,
    segmentMarkers,
    drawFrame
  };
}

export async function exportVideoFromStage(opts: ExportVideoOptions): Promise<Blob> {
  const {
    stage,
    segments,
    lines: inputLines,
    stations: inputStations,
    sections: inputSections,
    settings,
    title,
    subtitle,
    titleDurationSec,
    aspectRatio,
    resolution = '1080p',
    fps = 30,
    speedMultiplier = 1,
    cameraMode = 'gentle',
    unopenedStyle = 'ghost',
    dateMode = 'date',
    timelineMode = 'chronicle',
    showYearBadge = true,
    showLineLegend = true,
    metersPerUnit,
    sectionMeters,
    fetchAmapStaticMap,
    signal,
    onProgress
  } = opts;

  if (!segments.length) throw new Error('请至少填写一个开通区间');
  if (!inputStations.length) throw new Error('请先创建站点后再导出视频');
  checkVideoRecordingSupport();
  throwIfVideoAborted(signal);
  onProgress?.({ phase: 'preparing', percent: 0, elapsedSec: 0, totalSec: 0 });

  const stageWidth = Math.max(1, Number(stage?.width?.() || 1280));
  const stageHeight = Math.max(1, Number(stage?.height?.() || 720));
  const { width, height } = computeVideoDimensions(aspectRatio, resolution, stageWidth, stageHeight);

  const isAmapVideo = settings.baseMap.mode === 'amap';
  const amapStyle = settings.baseMap.amap?.style || 'normal';
  const animationSegments = resolveSceneRoutes(segments, inputLines, inputStations, inputSections, dateMode, isAmapVideo);
  const routeStationIds = new Set(animationSegments.flatMap((route) => route.stationIds));
  const routeSectionIds = new Set(animationSegments.flatMap((route) => route.edges.map((edge) => edge.section.id)));
  const requiredGeoPoints = [
    ...inputStations.filter((station) => routeStationIds.has(station.id)),
    ...inputSections.filter((section) => routeSectionIds.has(section.id)).flatMap((section) => section.waypoints || [])
  ];
  const amapPlan = isAmapVideo ? planAmapVideoMap(requiredGeoPoints, width, height) : null;

  const mapResources: Array<HTMLImageElement | HTMLCanvasElement> = [];
  const releaseMaps = () =>
    mapResources.forEach((image) => {
      if (image instanceof HTMLImageElement) image.src = '';
      else {
        image.width = 0;
        image.height = 0;
      }
    });

  const loadImageFromBlob = (blob: Blob, imageSignal: AbortSignal) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      throwIfVideoAborted(imageSignal);
      const url = URL.createObjectURL(blob);
      const image = new Image();
      const cleanup = () => {
        URL.revokeObjectURL(url);
        imageSignal.removeEventListener('abort', abort);
        image.onload = null;
        image.onerror = null;
      };
      const abort = () => {
        cleanup();
        image.src = '';
        reject(new DOMException('已取消视频导出', 'AbortError'));
      };
      image.onload = () => {
        cleanup();
        resolve(image);
      };
      image.onerror = () => {
        cleanup();
        reject(new Error('高德静态地图图片加载失败'));
      };
      imageSignal.addEventListener('abort', abort, { once: true });
      image.src = url;
    });

  const amapImages: Array<{ patch: NonNullable<typeof amapPlan>['patches'][number]; image: CanvasImageSource }> = [];
  if (amapPlan) {
    const mapController = new AbortController();
    const abortMaps = () => mapController.abort();
    signal?.addEventListener('abort', abortMaps, { once: true });
    let nextPatch = 0;
    let loaded = 0;
    let mapError: unknown;
    const loadPatches = async () => {
      try {
        while (nextPatch < amapPlan.patches.length) {
          throwIfVideoAborted(mapController.signal);
          const patch = amapPlan.patches[nextPatch++];
          const blob = await fetchAmapStaticMap({
            center: patch.center,
            zoom: patch.zoom,
            width: patch.width,
            height: patch.height,
            scale: 2,
            style: 'normal',
            signal: mapController.signal
          });
          const image = await loadImageFromBlob(blob, mapController.signal);
          mapResources.push(image);
          if (image.naturalWidth !== patch.imageWidth || image.naturalHeight !== patch.imageHeight) {
            throw new Error('高清地理底图返回尺寸与请求不一致，请重试');
          }
          let surface: CanvasImageSource = image;
          const filter = amapVideoFilter(amapStyle);
          if (filter !== 'none') {
            const styled = document.createElement('canvas');
            styled.width = patch.imageWidth;
            styled.height = patch.imageHeight;
            const styledContext = styled.getContext('2d');
            if (!styledContext) throw new Error('浏览器无法创建底图画布');
            styledContext.filter = filter;
            styledContext.drawImage(image, 0, 0);
            styledContext.filter = 'none';
            surface = styled;
            mapResources.push(styled);
            image.src = '';
          }
          amapImages.push({ patch, image: surface });
          loaded += 1;
          onProgress?.({
            phase: 'preparing',
            percent: Math.round((loaded / amapPlan.patches.length) * 100),
            elapsedSec: 0,
            totalSec: 0,
            detail: `正在加载高清底图 ${loaded} / ${amapPlan.patches.length}`
          });
        }
      } catch (error) {
        if (!mapError) mapError = error;
        mapController.abort();
      }
    };
    try {
      throwIfVideoAborted(signal);
      await Promise.all([loadPatches(), loadPatches()]);
      throwIfVideoAborted(signal);
      if (mapError) throw mapError;
    } catch (error) {
      releaseMaps();
      amapImages.length = 0;
      throwIfVideoAborted(signal);
      opts.onWarn?.('当前未启用静态地理底图导出服务，已使用纯净底板导出完整动态线网');
    } finally {
      signal?.removeEventListener('abort', abortMaps);
    }
  }
  throwIfVideoAborted(signal);

  const scene = createVideoSceneRenderer({
    segments,
    lines: inputLines,
    stations: inputStations,
    sections: inputSections,
    settings,
    stageWidth,
    stageHeight,
    title,
    subtitle,
    titleDurationSec,
    aspectRatio,
    resolution,
    fps,
    speedMultiplier,
    cameraMode,
    unopenedStyle,
    dateMode,
    timelineMode,
    showYearBadge,
    showLineLegend,
    metersPerUnit,
    sectionMeters,
    amapPlan,
    amapImages,
    watermark: opts.watermark
  });

  const canvas = document.createElement('canvas');
  canvas.width = scene.width;
  canvas.height = scene.height;
  // 关闭 alpha 通道使画布使用不透明 RGBX 后备缓冲，消除 VideoFrame 预乘 Alpha 边缘伪影并加速 YUV 转换
  const ctx = canvas.getContext('2d', { alpha: false }) || canvas.getContext('2d');
  if (!ctx) {
    releaseMaps();
    throw new Error('浏览器不支持导出视频');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  try {
    return await recordVideoCanvas({
      canvas,
      fps: scene.fps,
      totalFrames: scene.totalFrames,
      drawFrame: (frame) => scene.drawFrame(ctx, frame),
      signal,
      onProgress
    });
  } finally {
    releaseMaps();
  }
}
