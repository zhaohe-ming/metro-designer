import { normalizeStationBadges, normalizeStationSubName, StationBadgeKind } from '../types';
import { estimateSingleLineTextWidth } from './canvasZoom';

export interface StationBadgeDefinition {
  kind: StationBadgeKind;
  labelZh: string;
  labelEn: string;
  category: 'transport' | 'landmark';
  accentLight: string;
  accentDark: string;
  surfaceLight: string;
  tintLight: string;
  borderLight: string;
  surfaceDark: string;
  tintDark: string;
  borderDark: string;
  /** Lucide 24x24 geometric stroke paths (ISC License) */
  paths: readonly string[];
}

/**
 * 8 minimalist geometric transit pictograms sourced from Lucide (24×24, 2px round stroke).
 * Pure vector paths guarantee identical rendering across React UI, Konva canvas,
 * Canvas 2D fast-draw proxy, standalone SVG export, and Line Signage strip maps.
 */
export const STATION_BADGE_DEFINITIONS: readonly StationBadgeDefinition[] = [
  {
    kind: 'airport',
    labelZh: '机场',
    labelEn: 'Airport',
    category: 'transport',
    accentLight: '#0284c7',
    accentDark: '#38bdf8',
    surfaceLight: '#ffffff',
    tintLight: 'rgba(2, 132, 199, 0.10)',
    borderLight: 'rgba(2, 132, 199, 0.34)',
    surfaceDark: '#0f172a',
    tintDark: 'rgba(56, 189, 248, 0.18)',
    borderDark: 'rgba(56, 189, 248, 0.44)',
    paths: [
      'M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2'
    ]
  },
  {
    kind: 'rail',
    labelZh: '火车 / 高铁',
    labelEn: 'Rail / HSR',
    category: 'transport',
    accentLight: '#2563eb',
    accentDark: '#60a5fa',
    surfaceLight: '#ffffff',
    tintLight: 'rgba(37, 99, 235, 0.10)',
    borderLight: 'rgba(37, 99, 235, 0.34)',
    surfaceDark: '#0f172a',
    tintDark: 'rgba(96, 165, 250, 0.18)',
    borderDark: 'rgba(96, 165, 250, 0.44)',
    paths: [
      'M6 3h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z',
      'M8 3.1V7a4 4 0 0 0 8 0V3.1',
      'M9 15h6',
      'M15 19l-2-2-2 2',
      'M4 19l-2 3',
      'M20 22l-2-3',
      'M8 11h.01',
      'M16 11h.01'
    ]
  },
  {
    kind: 'ferry',
    labelZh: '港口 / 轮渡',
    labelEn: 'Ferry / Port',
    category: 'transport',
    accentLight: '#0d9488',
    accentDark: '#2dd4bf',
    surfaceLight: '#ffffff',
    tintLight: 'rgba(13, 148, 136, 0.10)',
    borderLight: 'rgba(13, 148, 136, 0.34)',
    surfaceDark: '#0f172a',
    tintDark: 'rgba(45, 212, 191, 0.18)',
    borderDark: 'rgba(45, 212, 191, 0.44)',
    paths: [
      'M12 2v2',
      'M12 9.189V13',
      'M19 12V6a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6',
      'M19.38 19A11.6 11.6 0 0 0 21 13l-8.188-3.639a2 2 0 0 0-1.624 0L3 13.001a11.6 11.6 0 0 0 2.81 7.76',
      'M2 20c.6.5 1.2 1 2.5 1c2.5 0 2.5-2 5-2c1.3 0 1.9.5 2.5 1s1.2 1 2.5 1c2.5 0 2.5-2 5-2c1.3 0 1.9.5 2.5 1'
    ]
  },
  {
    kind: 'bus',
    labelZh: '客运 / 枢纽',
    labelEn: 'Bus Hub',
    category: 'transport',
    accentLight: '#d97706',
    accentDark: '#fbbf24',
    surfaceLight: '#ffffff',
    tintLight: 'rgba(217, 119, 6, 0.10)',
    borderLight: 'rgba(217, 119, 6, 0.36)',
    surfaceDark: '#0f172a',
    tintDark: 'rgba(251, 191, 36, 0.18)',
    borderDark: 'rgba(251, 191, 36, 0.44)',
    paths: [
      'M8 6v6',
      'M15 6v6',
      'M2 12h19.6',
      'M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2s-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3',
      'M9 18h5',
      'M9 18a2 2 0 1 1-4 0a2 2 0 0 1 4 0z',
      'M18 18a2 2 0 1 1-4 0a2 2 0 0 1 4 0z'
    ]
  },
  {
    kind: 'parking',
    labelZh: 'P+R 停车',
    labelEn: 'P+R Park',
    category: 'transport',
    accentLight: '#4f46e5',
    accentDark: '#818cf8',
    surfaceLight: '#ffffff',
    tintLight: 'rgba(79, 70, 229, 0.10)',
    borderLight: 'rgba(79, 70, 229, 0.34)',
    surfaceDark: '#0f172a',
    tintDark: 'rgba(129, 140, 248, 0.18)',
    borderDark: 'rgba(129, 140, 248, 0.44)',
    paths: [
      'M22 12a10 10 0 1 1-20 0a10 10 0 0 1 20 0z',
      'M9 17V7h4a3 3 0 0 1 0 6H9'
    ]
  },
  {
    kind: 'university',
    labelZh: '高校',
    labelEn: 'University',
    category: 'landmark',
    accentLight: '#7c3aed',
    accentDark: '#a78bfa',
    surfaceLight: '#ffffff',
    tintLight: 'rgba(124, 58, 237, 0.10)',
    borderLight: 'rgba(124, 58, 237, 0.34)',
    surfaceDark: '#0f172a',
    tintDark: 'rgba(167, 139, 250, 0.18)',
    borderDark: 'rgba(167, 139, 250, 0.44)',
    paths: [
      'M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z',
      'M22 10v6',
      'M6 12.5V16a6 3 0 0 0 12 0v-3.5'
    ]
  },
  {
    kind: 'hospital',
    labelZh: '医院',
    labelEn: 'Hospital',
    category: 'landmark',
    accentLight: '#e11d48',
    accentDark: '#fb7185',
    surfaceLight: '#ffffff',
    tintLight: 'rgba(225, 29, 72, 0.10)',
    borderLight: 'rgba(225, 29, 72, 0.34)',
    surfaceDark: '#0f172a',
    tintDark: 'rgba(251, 113, 133, 0.18)',
    borderDark: 'rgba(251, 113, 133, 0.44)',
    paths: [
      'M4 9a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2h4a1 1 0 0 1 1 1v4a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2v-4a1 1 0 0 1 1-1h4a2 2 0 0 0 2-2v-2a2 2 0 0 0-2-2h-4a1 1 0 0 1-1-1V4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4a1 1 0 0 1-1 1z'
    ]
  },
  {
    kind: 'landmark',
    labelZh: '景区 / 地标',
    labelEn: 'Landmark',
    category: 'landmark',
    accentLight: '#059669',
    accentDark: '#34d399',
    surfaceLight: '#ffffff',
    tintLight: 'rgba(5, 150, 105, 0.10)',
    borderLight: 'rgba(5, 150, 105, 0.34)',
    surfaceDark: '#0f172a',
    tintDark: 'rgba(52, 211, 153, 0.18)',
    borderDark: 'rgba(52, 211, 153, 0.44)',
    paths: [
      'M3 22h18',
      'M6 18v-7',
      'M10 18v-7',
      'M14 18v-7',
      'M18 18v-7',
      'M11.119 2.205a2 2 0 0 1 1.762 0l7.84 3.846A.5.5 0 0 1 20.5 7h-17a.5.5 0 0 1-.22-.949z'
    ]
  }
];

export const STATION_BADGE_MAP: Record<StationBadgeKind, StationBadgeDefinition> =
  STATION_BADGE_DEFINITIONS.reduce((acc, def) => {
    acc[def.kind] = def;
    return acc;
  }, {} as Record<StationBadgeKind, StationBadgeDefinition>);

export function getStationBadgeLabel(kind: StationBadgeKind, isEn: boolean): string {
  const def = STATION_BADGE_MAP[kind];
  if (!def) return kind;
  return isEn ? def.labelEn : def.labelZh;
}

export interface StationLabelMetrics {
  width: number;
  height: number;
  textWidth: number;
  hasBadges: boolean;
  badges: StationBadgeKind[];
  badgeSize: number;
  badgeGap: number;
  textBadgeGap: number;
  /** X coordinate inside label box where station text right edge aligns (when hasBadges=true) */
  textEndX: number;
  /** X coordinate inside label box where first badge starts */
  badgesStartX: number;
  /** Y coordinate inside label box for top of badge pills */
  badgesY: number;
  /** Whether a secondary/bilingual subtitle line is rendered beneath the primary station name */
  hasSubName: boolean;
  subName: string;
  subFontSize: number;
  subTextWidth: number;
  /** Vertical center of primary name + badges row inside label box */
  primaryCenterY: number;
  /** Vertical center of bilingual sub-name row inside label box */
  subCenterY: number;
}

/**
 * Shared station label + micro-badge + bilingual sub-name layout metrics used by label collision
 * placement, Konva rendering, Canvas 2D fast-draw proxy, and SVG export.
 */
export function computeStationLabelMetrics(params: {
  name: string;
  subName?: string | null;
  badges?: readonly StationBadgeKind[] | null;
  fontSize: number;
  labelScale: number;
  minWidth: number;
  minHeight: number;
}): StationLabelMetrics {
  const { name, fontSize, labelScale, minWidth, minHeight } = params;
  const badges = normalizeStationBadges(params.badges);
  const subName = normalizeStationSubName(params.subName) || '';
  const hasSubName = subName.length > 0;
  const hasBadges = badges.length > 0;
  const textWidth = Math.ceil(estimateSingleLineTextWidth(name, fontSize));
  const padX = 4 * labelScale;
  const padY = 4 * labelScale;

  const badgeSize = hasBadges ? Math.max(11.5 * labelScale, fontSize * 1.18) : 0;
  const badgeGap = hasBadges ? Math.max(2.5 * labelScale, fontSize * 0.22) : 0;
  const textBadgeGap = hasBadges ? Math.max(4 * labelScale, fontSize * 0.32) : 0;
  const badgeStripWidth = hasBadges ? badges.length * badgeSize + (badges.length - 1) * badgeGap : 0;
  const primaryRowWidth = hasBadges ? textWidth + textBadgeGap + badgeStripWidth : textWidth;
  const primaryRowHeight = hasBadges ? Math.max(fontSize, badgeSize) : fontSize;

  if (!hasSubName) {
    const width = Math.max(minWidth, Math.ceil(primaryRowWidth + padX * 2));
    const height = Math.max(minHeight, Math.ceil(primaryRowHeight + padY * 2));
    const primaryCenterY = height / 2;
    if (!hasBadges) {
      return {
        width,
        height,
        textWidth,
        hasBadges: false,
        badges,
        badgeSize: 0,
        badgeGap: 0,
        textBadgeGap: 0,
        textEndX: width / 2,
        badgesStartX: width,
        badgesY: 0,
        hasSubName: false,
        subName: '',
        subFontSize: 0,
        subTextWidth: 0,
        primaryCenterY,
        subCenterY: height
      };
    }
    const contentStartX = Math.max(padX, (width - primaryRowWidth) / 2);
    const textEndX = contentStartX + textWidth;
    const badgesStartX = textEndX + textBadgeGap;
    const badgesY = (height - badgeSize) / 2;
    return {
      width,
      height,
      textWidth,
      hasBadges: true,
      badges,
      badgeSize,
      badgeGap,
      textBadgeGap,
      textEndX,
      badgesStartX,
      badgesY,
      hasSubName: false,
      subName: '',
      subFontSize: 0,
      subTextWidth: 0,
      primaryCenterY,
      subCenterY: height
    };
  }

  const subFontSize = Math.max(7.5 * labelScale, Math.round(fontSize * 0.66 * 10) / 10);
  const subLineGap = Math.max(1.5 * labelScale, fontSize * 0.14);
  const subTextWidth = Math.ceil(estimateSingleLineTextWidth(subName, subFontSize));
  const contentWidth = Math.max(primaryRowWidth, subTextWidth);
  const width = Math.max(minWidth, Math.ceil(contentWidth + padX * 2));
  const totalInnerHeight = primaryRowHeight + subLineGap + subFontSize;
  const height = Math.max(minHeight, Math.ceil(totalInnerHeight + padY * 2));
  const topOffset = Math.max(padY, (height - totalInnerHeight) / 2);
  const primaryCenterY = topOffset + primaryRowHeight / 2;
  const subCenterY = topOffset + primaryRowHeight + subLineGap + subFontSize / 2;

  const primaryStartX = Math.max(padX, (width - primaryRowWidth) / 2);
  const textEndX = hasBadges ? primaryStartX + textWidth : width / 2;
  const badgesStartX = hasBadges ? textEndX + textBadgeGap : width;
  const badgesY = hasBadges ? primaryCenterY - badgeSize / 2 : 0;

  return {
    width,
    height,
    textWidth,
    hasBadges,
    badges,
    badgeSize,
    badgeGap,
    textBadgeGap,
    textEndX,
    badgesStartX,
    badgesY,
    hasSubName: true,
    subName,
    subFontSize,
    subTextWidth,
    primaryCenterY,
    subCenterY
  };
}

let cachedPath2DMap: Map<StationBadgeKind, Path2D[]> | null = null;

function getCachedBadgePath2Ds(kind: StationBadgeKind): Path2D[] | null {
  if (typeof Path2D === 'undefined') return null;
  if (!cachedPath2DMap) {
    cachedPath2DMap = new Map();
    for (let i = 0; i < STATION_BADGE_DEFINITIONS.length; i += 1) {
      const def = STATION_BADGE_DEFINITIONS[i];
      cachedPath2DMap.set(
        def.kind,
        def.paths.map((d) => new Path2D(d))
      );
    }
  }
  return cachedPath2DMap.get(kind) || null;
}

function traceBadgeRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  radius: number
) {
  const r = Math.max(0, Math.min(radius, size / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + size - r, y);
  ctx.arcTo(x + size, y, x + size, y + r, r);
  ctx.lineTo(x + size, y + size - r);
  ctx.arcTo(x + size, y + size, x + size - r, y + size, r);
  ctx.lineTo(x + r, y + size);
  ctx.arcTo(x, y + size, x, y + size - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

export interface DrawStationBadgesCanvasOptions {
  isDark?: boolean;
  haloColor?: string;
}

/**
 * Draw one or more minimalist vector station badges on any Canvas 2D / Konva context.
 */
export function drawStationBadgesCanvas2d(
  ctx: CanvasRenderingContext2D,
  badges: readonly StationBadgeKind[],
  startX: number,
  topY: number,
  badgeSize: number,
  badgeGap: number,
  options: DrawStationBadgesCanvasOptions = {}
): void {
  if (!badges.length || badgeSize <= 0) return;
  const isDark = Boolean(options.isDark);
  const rx = badgeSize * 0.28;
  const pad = badgeSize * 0.165;
  const glyphScale = (badgeSize - pad * 2) / 24;
  const borderWidth = Math.max(0.85, badgeSize * 0.07);
  const haloWidth = Math.max(1.8, badgeSize * 0.16);

  for (let i = 0; i < badges.length; i += 1) {
    const kind = badges[i];
    const def = STATION_BADGE_MAP[kind];
    if (!def) continue;
    const x = startX + i * (badgeSize + badgeGap);
    const y = topY;

    ctx.save();
    traceBadgeRoundedRect(ctx, x, y, badgeSize, rx);
    if (options.haloColor) {
      ctx.strokeStyle = options.haloColor;
      ctx.lineWidth = haloWidth;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
    ctx.fillStyle = isDark ? def.surfaceDark : def.surfaceLight;
    ctx.fill();
    ctx.strokeStyle = isDark ? def.borderDark : def.borderLight;
    ctx.lineWidth = borderWidth;
    ctx.stroke();

    const path2ds = getCachedBadgePath2Ds(kind);
    if (path2ds) {
      ctx.translate(x + pad, y + pad);
      ctx.scale(glyphScale, glyphScale);
      ctx.strokeStyle = isDark ? def.accentDark : def.accentLight;
      ctx.lineWidth = 2.15;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let p = 0; p < path2ds.length; p += 1) {
        ctx.stroke(path2ds[p]);
      }
    }
    ctx.restore();
  }
}

const fmtSvgNum = (n: number): string => Number(n.toFixed(2)).toString();

export interface BuildStationBadgesSvgOptions {
  isDark?: boolean;
  haloColor?: string;
  /** Optional counter-rotation angle in degrees applied around each badge center */
  counterRotateDeg?: number;
}

/**
 * Emit crisp standalone SVG markup for station badges (used in SVG export & Line Signage).
 */
export function buildStationBadgesSvg(
  badges: readonly StationBadgeKind[],
  startX: number,
  topY: number,
  badgeSize: number,
  badgeGap: number,
  options: BuildStationBadgesSvgOptions = {}
): string {
  if (!badges.length || badgeSize <= 0) return '';
  const isDark = Boolean(options.isDark);
  const rx = badgeSize * 0.28;
  const pad = badgeSize * 0.165;
  const glyphScale = (badgeSize - pad * 2) / 24;
  const borderWidth = Math.max(0.85, badgeSize * 0.07);
  const haloWidth = Math.max(1.8, badgeSize * 0.16);
  const counterRotateDeg = options.counterRotateDeg || 0;

  const chunks: string[] = [];
  for (let i = 0; i < badges.length; i += 1) {
    const kind = badges[i];
    const def = STATION_BADGE_MAP[kind];
    if (!def) continue;
    const x = startX + i * (badgeSize + badgeGap);
    const y = topY;
    const cx = x + badgeSize / 2;
    const cy = y + badgeSize / 2;
    const wrapOpen =
      Math.abs(counterRotateDeg) > 0.01
        ? `<g data-station-badge="${kind}" transform="rotate(${fmtSvgNum(counterRotateDeg)} ${fmtSvgNum(cx)} ${fmtSvgNum(cy)})">`
        : `<g data-station-badge="${kind}">`;
    const haloRect = options.haloColor
      ? `<rect x="${fmtSvgNum(x)}" y="${fmtSvgNum(y)}" width="${fmtSvgNum(badgeSize)}" height="${fmtSvgNum(badgeSize)}" rx="${fmtSvgNum(rx)}" fill="none" stroke="${options.haloColor}" stroke-width="${fmtSvgNum(haloWidth)}" stroke-linejoin="round" />`
      : '';
    const fillRect = `<rect x="${fmtSvgNum(x)}" y="${fmtSvgNum(y)}" width="${fmtSvgNum(badgeSize)}" height="${fmtSvgNum(badgeSize)}" rx="${fmtSvgNum(rx)}" fill="${isDark ? def.surfaceDark : def.surfaceLight}" stroke="${isDark ? def.borderDark : def.borderLight}" stroke-width="${fmtSvgNum(borderWidth)}" />`;
    const strokeColor = isDark ? def.accentDark : def.accentLight;
    const pathMarkup = def.paths.map((d) => `<path d="${d}" />`).join('');
    const glyphGroup = `<g transform="translate(${fmtSvgNum(x + pad)} ${fmtSvgNum(y + pad)}) scale(${fmtSvgNum(glyphScale)})" fill="none" stroke="${strokeColor}" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round">${pathMarkup}</g>`;
    chunks.push(`${wrapOpen}${haloRect}${fillRect}${glyphGroup}</g>`);
  }
  return chunks.join('');
}
