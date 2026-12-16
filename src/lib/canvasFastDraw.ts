import { LabelDensity, StationBadgeKind } from '../types';
import { getSolidBadgeTextColor, LineBadgeStyle } from '../stylePresets';
import { liveElementScaleRatio, plainCanvasChannelScale } from './canvasZoom';
import { drawStationBadgesCanvas2d } from './stationBadges';
import {
  computeCapsuleLayout,
  computeHubCapsuleLayout,
  degToRad,
  fillCurvedArrowCanvas2d,
  InterchangePlan
} from './interchange';
import { getTrackStrokePasses, TrackRenderStyle } from './lineTrackStyle';
import {
  boundsIntersect,
  computeVisibleWorldBounds,
  pointInBounds,
  WorldBounds
} from './viewportCull';

export interface FastNetworkSegment {
  flatPoints: readonly number[];
  color: string;
  lineStyle?: TrackRenderStyle;
  isSelected: boolean;
  bounds: WorldBounds;
}

export interface FastLineBadge {
  x: number;
  y: number;
  width: number;
  height: number;
  labelText: string;
  strokeColor: string;
}

export interface FastStationHighlight {
  /** Additional radius beyond baseR (in base dotScale units, before live dotRatio) */
  radiusExtra: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  dash?: readonly number[];
}

export interface FastStationLabel {
  text: string;
  /** Offset from station world origin in base layout coordinates */
  relX: number;
  relY: number;
  width: number;
  height: number;
  badges?: readonly StationBadgeKind[];
  textEndX?: number;
  badgesStartX?: number;
  badgesY?: number;
  badgeSize?: number;
  badgeGap?: number;
  subText?: string;
  subFontSize?: number;
  primaryCenterY?: number;
  subCenterY?: number;
}

export interface FastNetworkStation {
  x: number;
  y: number;
  nx: number;
  ny: number;
  kind: 'normal' | 'interchange' | 'junction';
  color: string;
  pendingStatus?: 'under-construction' | 'planned';
  tangentDeg?: number;
  showJunctionHandle?: boolean;
  interchangePlan?: InterchangePlan;
  outerStrokeColor?: string;
  highlight?: FastStationHighlight;
  label?: FastStationLabel;
}

export interface FastNetworkStyle {
  labelDensity: LabelDensity;
  baseDotScale: number;
  baseStrokeScale: number;
  baseLabelScale: number;
  basePillScale: number;
  lineWidth: number;
  lineCasingWidth?: number;
  surfaceColor?: string;
  isDark?: boolean;
  stationShape: 'dot' | 'ring' | 'pill' | 'squarePill' | 'tick' | 'solid' | string;
  normalStationRadius: number;
  normalStationStrokeWidth: number;
  interchangeRadius: number;
  interchangeInnerRadius: number;
  interchangeStrokeWidth: number;
  junctionRadius: number;
  junctionDiamondSize: number;
  junctionStrokeWidth: number;
  junctionCornerRadius: number;
  stationStroke: string;
  darkOutline: string;
  fontSize: number;
  fontWeight: string | number;
  labelFill: string;
  subLabelFill?: string;
  labelStroke?: string;
  labelStrokeWidth: number;
  lineBadgeStyle?: LineBadgeStyle;
  lineBadgeFill: string;
  lineBadgeText: string;
  lineBadgeFontSize: number;
  lineBadgeFontWeight: string | number;
  lineBadgeStrokeWidth: number;
}

export interface FastTransferLink {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label?: string;
}

export interface FastNetworkScene {
  segments: FastNetworkSegment[];
  transferLinks?: FastTransferLink[];
  lineBadges: FastLineBadge[];
  stations: FastNetworkStation[];
  style: FastNetworkStyle;
}

export interface FastDrawViewport {
  x: number;
  y: number;
  scale: number;
  width: number;
  height: number;
  showAllJunctions?: boolean;
}

export interface FastDrawStats {
  drawnSegments: number;
  strokeBatches: number;
  drawnBadges: number;
  drawnStations: number;
  drawnLabels: number;
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  // Prefer native Canvas 2D roundRect() so Chromium/Skia takes its analytic RRect fast path
  // instead of triangulating thousands of arbitrary arcTo conic paths on GPU every frame.
  const nativeRoundRect = (ctx as unknown as { roundRect?: (x: number, y: number, w: number, h: number, r: number) => void })
    .roundRect;
  if (typeof nativeRoundRect === 'function') {
    nativeRoundRect.call(ctx, x, y, width, height, r);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.arcTo(x + width, y, x + width, y + r, r);
  ctx.lineTo(x + width, y + height - r);
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
  ctx.lineTo(x + r, y + height);
  ctx.arcTo(x, y + height, x, y + height - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function drawArcBand(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startDeg: number,
  sweepDeg: number,
  color: string
) {
  const a0 = degToRad(startDeg);
  const a1 = degToRad(startDeg + sweepDeg);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, cy, outerR, a0, a1, false);
  if (innerR > 0) {
    ctx.arc(cx, cy, innerR, a1, a0, true);
  } else {
    ctx.lineTo(cx, cy);
  }
  ctx.closePath();
  ctx.fill();
}

/**
 * High-speed Canvas 2D batch renderer for pan/zoom interaction on large metro networks.
 * Renders directly in world coordinates (Konva's Stage transform is already active on ctx),
 * using real-time viewport bounds for mathematical culling so newly revealed network regions
 * appear immediately with zero blank flashes and crisp vector edges at any zoom level.
 */
export function drawFastNetworkToCanvas2D(
  ctx: CanvasRenderingContext2D,
  scene: FastNetworkScene,
  viewport: FastDrawViewport
): FastDrawStats {
  const stats: FastDrawStats = {
    drawnSegments: 0,
    strokeBatches: 0,
    drawnBadges: 0,
    drawnStations: 0,
    drawnLabels: 0
  };

  const visibleBounds = computeVisibleWorldBounds(
    { x: viewport.x, y: viewport.y },
    viewport.scale,
    viewport.width,
    viewport.height,
    96
  );
  if (!visibleBounds) return stats;

  const { style } = scene;
  const dotRatio = liveElementScaleRatio(style.labelDensity, viewport.scale, style.baseDotScale, 'dot');
  const labelRatio = liveElementScaleRatio(style.labelDensity, viewport.scale, style.baseLabelScale, 'label');
  const pillRatio = liveElementScaleRatio(style.labelDensity, viewport.scale, style.basePillScale, 'pill');
  const liveStrokeScale = plainCanvasChannelScale(style.labelDensity, viewport.scale, 'stroke');
  const baseLineWidth = style.lineWidth * liveStrokeScale;

  ctx.save();

  // ==================== Pass 1: Track segments (batched across ALL track styles & casings) ====================
  // Batch consecutive visible segments sharing (lineStyle, color, isSelected) so styled tracks
  // (e.g. Tokyo rail-checkered / suburban-casing with overpass casings) execute ~100-200 batched GPU
  // strokes instead of 4,000+ unbatched save/setLineDash/stroke/restore calls per wheel frame,
  // avoiding Skia Ganesh D3D11 SharedContextState GPU context loss on mega-networks while preserving
  // exact per-line painter's order.
  const segmentPad = Math.max(24, baseLineWidth * 2.5);
  const rawCasingWidth = style.lineCasingWidth || 0;
  // Cap casing magnification at extreme overview scales so hairline overpass casings stay crisp
  // without ballooning into oversized high-overdraw slabs during fast zoom sweeps.
  const presetCasingWidth = rawCasingWidth > 0 ? rawCasingWidth * Math.min(liveStrokeScale, 1.15) : 0;
  const surfaceColor = style.surfaceColor || style.stationStroke;
  const isDark = Boolean(style.isDark);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  let batchStyle: TrackRenderStyle = 'solid';
  let batchColor = '';
  let batchSelected = false;
  let batchSegments: Array<readonly number[]> = [];
  let dashActive = false;

  const flushLineBatch = () => {
    if (batchSegments.length === 0) return;
    const width = batchSelected ? baseLineWidth * 1.18 : baseLineWidth;
    if (batchStyle === 'solid' && presetCasingWidth <= 0) {
      if (dashActive) {
        ctx.setLineDash([]);
        dashActive = false;
      }
      ctx.globalAlpha = 1;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = batchColor;
      ctx.lineWidth = width;
      ctx.beginPath();
      for (let s = 0; s < batchSegments.length; s += 1) {
        const pts = batchSegments[s];
        ctx.moveTo(pts[0], pts[1]);
        for (let p = 2; p + 1 < pts.length; p += 2) {
          ctx.lineTo(pts[p], pts[p + 1]);
        }
      }
      ctx.stroke();
      stats.strokeBatches += 1;
      batchSegments = [];
      return;
    }

    const passes = getTrackStrokePasses({
      color: batchColor,
      lineStyle: batchStyle,
      baseWidth: width,
      isDark,
      surfaceColor,
      presetCasingWidth
    });

    for (let k = 0; k < passes.length; k += 1) {
      const pass = passes[k];
      ctx.globalAlpha = pass.opacity;
      ctx.strokeStyle = pass.stroke;
      ctx.lineWidth = pass.width;
      ctx.lineCap = pass.lineCap;
      ctx.lineJoin = 'round';
      if (pass.dash && pass.dash.length > 0) {
        ctx.setLineDash(pass.dash);
        dashActive = true;
      } else if (dashActive) {
        ctx.setLineDash([]);
        dashActive = false;
      }
      ctx.beginPath();
      for (let s = 0; s < batchSegments.length; s += 1) {
        const pts = batchSegments[s];
        ctx.moveTo(pts[0], pts[1]);
        for (let p = 2; p + 1 < pts.length; p += 2) {
          ctx.lineTo(pts[p], pts[p + 1]);
        }
      }
      ctx.stroke();
    }
    stats.strokeBatches += 1;
    batchSegments = [];
  };

  for (let i = 0; i < scene.segments.length; i += 1) {
    const seg = scene.segments[i];
    if (seg.flatPoints.length < 4) continue;
    if (!boundsIntersect(seg.bounds, visibleBounds, segmentPad)) continue;

    const segLineStyle: TrackRenderStyle = seg.lineStyle || 'solid';
    if (
      batchSegments.length > 0 &&
      (segLineStyle !== batchStyle || seg.color !== batchColor || seg.isSelected !== batchSelected)
    ) {
      flushLineBatch();
    }
    if (batchSegments.length === 0) {
      batchStyle = segLineStyle;
      batchColor = seg.color;
      batchSelected = seg.isSelected;
    }
    batchSegments.push(seg.flatPoints);
    stats.drawnSegments += 1;
  }
  flushLineBatch();

  // Restore clean stroke defaults once after Pass 1
  if (dashActive) {
    ctx.setLineDash([]);
  }
  ctx.globalAlpha = 1;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // ==================== Pass 1.5: Out-of-station transfer dashed connectors ====================
  if (scene.transferLinks && scene.transferLinks.length > 0) {
    const transferWidth = Math.max(2.2, baseLineWidth * 0.54);
    const casingWidth = transferWidth + 3.2 * liveStrokeScale;
    const dashOn = Math.max(4, 5.5 * liveStrokeScale);
    const dashOff = Math.max(3.2, 4.5 * liveStrokeScale);
    const transferStroke = isDark ? '#cbd5e1' : '#475569';
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < scene.transferLinks.length; i += 1) {
      const link = scene.transferLinks[i];
      const linkBounds: WorldBounds = {
        minX: Math.min(link.x1, link.x2),
        maxX: Math.max(link.x1, link.x2),
        minY: Math.min(link.y1, link.y2),
        maxY: Math.max(link.y1, link.y2)
      };
      if (!boundsIntersect(linkBounds, visibleBounds, segmentPad)) continue;
      ctx.setLineDash([]);
      ctx.strokeStyle = surfaceColor;
      ctx.globalAlpha = 0.88;
      ctx.lineWidth = casingWidth;
      ctx.beginPath();
      ctx.moveTo(link.x1, link.y1);
      ctx.lineTo(link.x2, link.y2);
      ctx.stroke();

      ctx.globalAlpha = 1;
      ctx.strokeStyle = transferStroke;
      ctx.lineWidth = transferWidth;
      ctx.setLineDash([dashOn, dashOff]);
      ctx.beginPath();
      ctx.moveTo(link.x1, link.y1);
      ctx.lineTo(link.x2, link.y2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // ==================== Pass 2: Line name badges ====================
  if (scene.lineBadges.length > 0) {
    const badgeFontSize = style.lineBadgeFontSize * pillRatio;
    const badgeStrokeW = style.lineBadgeStrokeWidth * pillRatio;
    const badgeStyle = style.lineBadgeStyle || 'outlined';
    const isSolidBadge = badgeStyle === 'solid' || badgeStyle === 'squareSolid';
    const drawBadgeText = badgeFontSize > 0;
    if (drawBadgeText) {
      ctx.font = `${style.lineBadgeFontWeight} ${badgeFontSize}px Arial`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
    }

    for (let i = 0; i < scene.lineBadges.length; i += 1) {
      const b = scene.lineBadges[i];
      const w = b.width * pillRatio;
      const h = b.height * pillRatio;
      const badgeBounds: WorldBounds = {
        minX: b.x,
        maxX: b.x + w,
        minY: b.y,
        maxY: b.y + h
      };
      if (!boundsIntersect(badgeBounds, visibleBounds, 16)) continue;

      const cornerR = badgeStyle === 'squareSolid' ? h * 0.26 : h / 2;
      traceRoundedRect(ctx, b.x, b.y, w, h, cornerR);
      ctx.fillStyle = isSolidBadge ? b.strokeColor : style.lineBadgeFill;
      ctx.fill();
      if (!isSolidBadge && badgeStrokeW > 0) {
        ctx.strokeStyle = b.strokeColor;
        ctx.lineWidth = badgeStrokeW;
        ctx.stroke();
      }
      if (drawBadgeText) {
        ctx.fillStyle = isSolidBadge ? getSolidBadgeTextColor(b.strokeColor) : style.lineBadgeText;
        ctx.fillText(b.labelText, b.x + w / 2, b.y + h / 2);
      }
      stats.drawnBadges += 1;
    }
  }

  // ==================== Pass 3: Stations (dots, rings, interchanges, junctions) ====================
  const normalR = style.normalStationRadius * dotRatio;
  const normalStrokeW = style.normalStationStrokeWidth * dotRatio;
  const icR = style.interchangeRadius * dotRatio;
  const icInnerR = style.interchangeInnerRadius * dotRatio;
  const icStrokeW = style.interchangeStrokeWidth * dotRatio;
  const jDiamond = style.junctionDiamondSize * dotRatio;
  const jStrokeW = style.junctionStrokeWidth * dotRatio;
  const jCornerR = style.junctionCornerRadius * dotRatio;
  const jBaseR = style.junctionRadius * dotRatio;
  const stationPad = Math.max(24, icR * 2.5);
  const twoPi = Math.PI * 2;

  for (let i = 0; i < scene.stations.length; i += 1) {
    const st = scene.stations[i];
    if (!pointInBounds(st.x, st.y, visibleBounds, stationPad)) continue;

    if (st.highlight) {
      const hl = st.highlight;
      const baseR =
        st.kind === 'junction' ? jBaseR : st.kind === 'interchange' ? icR : normalR;
      const cx = st.kind === 'normal' ? st.x + st.nx * dotRatio : st.x;
      const cy = st.kind === 'normal' ? st.y + st.ny * dotRatio : st.y;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, baseR + hl.radiusExtra * dotRatio, 0, twoPi);
      if (hl.fill && hl.fill !== 'transparent') {
        ctx.fillStyle = hl.fill;
        ctx.fill();
      }
      if (hl.dash && hl.dash.length > 0) {
        ctx.setLineDash(hl.dash.map((d) => d * dotRatio));
      }
      ctx.strokeStyle = hl.stroke;
      ctx.lineWidth = hl.strokeWidth * dotRatio;
      ctx.stroke();
      ctx.restore();
    }

    if (st.kind === 'junction') {
      if (!st.showJunctionHandle && !viewport.showAllJunctions) continue;
      ctx.save();
      ctx.translate(st.x, st.y);
      ctx.rotate(Math.PI / 4);
      traceRoundedRect(ctx, -jDiamond / 2, -jDiamond / 2, jDiamond, jDiamond, jCornerR);
      ctx.fillStyle = style.stationStroke;
      ctx.fill();
      ctx.strokeStyle = st.color;
      ctx.lineWidth = jStrokeW;
      ctx.stroke();
      ctx.restore();
      stats.drawnStations += 1;
      continue;
    }

    if (st.kind === 'interchange') {
      if (st.pendingStatus) {
        ctx.save();
        ctx.globalAlpha = st.pendingStatus === 'planned' ? 0.8 : 0.92;
        ctx.fillStyle = style.stationStroke;
        ctx.strokeStyle = style.darkOutline;
        ctx.lineWidth = icStrokeW;
        ctx.setLineDash([Math.max(2.4, 2.8 * dotRatio), Math.max(1.8, 2.1 * dotRatio)]);
        ctx.beginPath();
        ctx.arc(st.x, st.y, icR, 0, twoPi);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
        stats.drawnStations += 1;
        continue;
      }
      const plan = st.interchangePlan;
      if (plan && plan.shape === 'curvedArrows') {
        const innerR = icR * 0.42;
        const outerR = icR * 0.72;
        ctx.fillStyle = style.stationStroke;
        ctx.beginPath();
        ctx.arc(st.x, st.y, icR, 0, twoPi);
        ctx.fill();
        for (let a = 0; a < plan.curvedArrows.length; a += 1) {
          fillCurvedArrowCanvas2d(ctx, st.x, st.y, innerR, outerR, plan.curvedArrows[a]);
        }
        if (st.outerStrokeColor && st.outerStrokeColor !== 'transparent') {
          ctx.strokeStyle = st.outerStrokeColor;
          ctx.lineWidth = icStrokeW;
          ctx.beginPath();
          ctx.arc(st.x, st.y, icR, 0, twoPi);
          ctx.stroke();
        }
      } else if (plan && plan.shape === 'lineColorArcs') {
        ctx.fillStyle = style.stationStroke;
        ctx.beginPath();
        ctx.arc(st.x, st.y, icR, 0, twoPi);
        ctx.fill();
        const rInner = Math.max(0, icR - icStrokeW);
        for (let s = 0; s < plan.sectors.length; s += 1) {
          const sec = plan.sectors[s];
          drawArcBand(ctx, st.x, st.y, icR, rInner, sec.startDeg, sec.sweepDeg, sec.color);
        }
      } else if (plan && plan.shape === 'capsule') {
        const cap = computeCapsuleLayout(icR, plan.colors);
        traceRoundedRect(
          ctx,
          st.x - cap.width / 2,
          st.y - cap.height / 2,
          cap.width,
          cap.height,
          cap.cornerRadius
        );
        ctx.fillStyle = style.stationStroke;
        ctx.fill();
        ctx.strokeStyle = style.darkOutline;
        ctx.lineWidth = icStrokeW;
        ctx.stroke();
        for (let d = 0; d < cap.dots.length; d += 1) {
          const dot = cap.dots[d];
          ctx.fillStyle = dot.color;
          ctx.beginPath();
          ctx.arc(st.x + dot.cx, st.y, cap.dotRadius, 0, twoPi);
          ctx.fill();
        }
      } else if (plan && plan.shape === 'hubCapsule') {
        const hub = computeHubCapsuleLayout(icR, plan.colors);
        traceRoundedRect(
          ctx,
          st.x - hub.width / 2,
          st.y - hub.height / 2,
          hub.width,
          hub.height,
          hub.cornerRadius
        );
        ctx.fillStyle = style.stationStroke;
        ctx.fill();
        ctx.strokeStyle = style.darkOutline;
        ctx.lineWidth = icStrokeW;
        ctx.stroke();
        for (let b = 0; b < hub.bars.length; b += 1) {
          const bar = hub.bars[b];
          traceRoundedRect(ctx, st.x + bar.x, st.y + bar.y, hub.barWidth, hub.barHeight, hub.barRadius);
          ctx.fillStyle = bar.color;
          ctx.fill();
        }
      } else if (plan && plan.shape === 'beckRing') {
        ctx.fillStyle = style.stationStroke;
        ctx.strokeStyle = style.darkOutline;
        ctx.lineWidth = icStrokeW;
        ctx.beginPath();
        ctx.arc(st.x, st.y, icR, 0, twoPi);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = style.stationStroke;
        ctx.strokeStyle = style.darkOutline;
        ctx.lineWidth = icStrokeW;
        ctx.beginPath();
        ctx.arc(st.x, st.y, icR, 0, twoPi);
        ctx.fill();
        ctx.stroke();
        ctx.lineWidth = icStrokeW * 0.5;
        ctx.beginPath();
        ctx.arc(st.x, st.y, icInnerR, 0, twoPi);
        ctx.stroke();
      }
      stats.drawnStations += 1;
      continue;
    }

    // Normal station (dot / ring / pill / squarePill / tick, or hollow dashed ring when planned/under-construction)
    const cx = st.x + st.nx * dotRatio;
    const cy = st.y + st.ny * dotRatio;
    if (st.pendingStatus) {
      ctx.save();
      ctx.globalAlpha = st.pendingStatus === 'planned' ? 0.78 : 0.92;
      ctx.fillStyle = style.stationStroke;
      ctx.strokeStyle = st.color;
      ctx.lineWidth = Math.max(1.4 * dotRatio, normalStrokeW);
      ctx.setLineDash([Math.max(2.2, 2.6 * dotRatio), Math.max(1.7, 2.0 * dotRatio)]);
      ctx.beginPath();
      ctx.arc(cx, cy, normalR * 1.05, 0, twoPi);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      stats.drawnStations += 1;
      continue;
    }
    if (style.stationShape === 'pill') {
      const pw = normalR * 1.15;
      const ph = normalR * 2.1;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(degToRad(st.tangentDeg || 0));
      traceRoundedRect(ctx, -pw / 2, -ph / 2, pw, ph, pw / 2);
      ctx.fillStyle = style.stationStroke;
      ctx.fill();
      if (normalStrokeW > 0) {
        ctx.strokeStyle = st.color;
        ctx.lineWidth = normalStrokeW;
        ctx.stroke();
      }
      ctx.restore();
    } else if (style.stationShape === 'squarePill') {
      const size = normalR * 1.92;
      traceRoundedRect(ctx, cx - size / 2, cy - size / 2, size, size, size * 0.28);
      ctx.fillStyle = style.stationStroke;
      ctx.fill();
      if (normalStrokeW > 0) {
        ctx.strokeStyle = st.color;
        ctx.lineWidth = normalStrokeW;
        ctx.stroke();
      }
    } else if (style.stationShape === 'tick') {
      const tickLen = normalR * 1.85;
      const tickW = Math.max(normalStrokeW, normalR * 0.56);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(degToRad(st.tangentDeg || 0));
      ctx.strokeStyle = st.color;
      ctx.lineWidth = tickW;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -tickLen);
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(cx, cy, normalR, 0, twoPi);
      if (style.stationShape === 'ring') {
        ctx.fillStyle = style.stationStroke;
        ctx.strokeStyle = st.color;
      } else {
        ctx.fillStyle = st.color;
        ctx.strokeStyle = style.stationStroke;
      }
      ctx.fill();
      if (normalStrokeW > 0) {
        ctx.lineWidth = normalStrokeW;
        ctx.stroke();
      }
    }
    stats.drawnStations += 1;
  }

  // ==================== Pass 4: Station labels ====================
  const effectiveFontSize = style.fontSize * labelRatio;
  if (effectiveFontSize > 0) {
    ctx.font = `${style.fontWeight} ${effectiveFontSize}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.fillStyle = style.labelFill;
    const drawHalo = Boolean(style.labelStroke && style.labelStrokeWidth > 0);
    if (drawHalo) {
      ctx.strokeStyle = style.labelStroke!;
      ctx.lineWidth = style.labelStrokeWidth * labelRatio;
    }

    for (let i = 0; i < scene.stations.length; i += 1) {
      const st = scene.stations[i];
      const lbl = st.label;
      if (!lbl) continue;

      const lx = st.x + lbl.relX * dotRatio;
      const ly = st.y + lbl.relY * dotRatio;
      const lw = lbl.width * labelRatio;
      const lh = lbl.height * labelRatio;
      if (
        !boundsIntersect(
          { minX: lx, maxX: lx + lw, minY: ly, maxY: ly + lh },
          visibleBounds,
          12
        )
      ) {
        continue;
      }

      const cy = ly + (lbl.primaryCenterY !== undefined ? lbl.primaryCenterY * labelRatio : lh / 2);
      if (lbl.badges && lbl.badges.length > 0 && lbl.badgeSize && lbl.badgeSize > 0) {
        const textRightX = lx + (lbl.textEndX ?? lbl.width / 2) * labelRatio;
        ctx.textAlign = 'right';
        if (drawHalo) {
          ctx.strokeText(lbl.text, textRightX, cy);
        }
        ctx.fillText(lbl.text, textRightX, cy);
        drawStationBadgesCanvas2d(
          ctx,
          lbl.badges,
          lx + (lbl.badgesStartX ?? 0) * labelRatio,
          ly + (lbl.badgesY ?? 0) * labelRatio,
          lbl.badgeSize * labelRatio,
          (lbl.badgeGap ?? 2) * labelRatio,
          {
            isDark,
            haloColor: drawHalo ? style.labelStroke : undefined
          }
        );
        ctx.textAlign = 'center';
        ctx.fillStyle = style.labelFill;
        if (drawHalo) {
          ctx.strokeStyle = style.labelStroke!;
          ctx.lineWidth = style.labelStrokeWidth * labelRatio;
        }
      } else {
        const cx = lx + lw / 2;
        if (drawHalo) {
          ctx.strokeText(lbl.text, cx, cy);
        }
        ctx.fillText(lbl.text, cx, cy);
      }
      if (lbl.subText && lbl.subFontSize && lbl.subCenterY !== undefined) {
        const subFontPx = lbl.subFontSize * labelRatio;
        if (subFontPx >= 5.2) {
          const subCx = lx + lw / 2;
          const subCy = ly + lbl.subCenterY * labelRatio;
          ctx.font = `500 ${subFontPx}px Arial`;
          ctx.textAlign = 'center';
          ctx.fillStyle = style.subLabelFill || (isDark ? '#94a3b8' : '#475569');
          if (drawHalo) {
            ctx.strokeStyle = style.labelStroke!;
            ctx.lineWidth = Math.max(1.5, style.labelStrokeWidth * 0.78 * labelRatio);
            ctx.strokeText(lbl.subText, subCx, subCy);
          }
          ctx.fillText(lbl.subText, subCx, subCy);
          ctx.font = `${style.fontWeight} ${effectiveFontSize}px Arial`;
          ctx.fillStyle = style.labelFill;
          if (drawHalo) {
            ctx.strokeStyle = style.labelStroke!;
            ctx.lineWidth = style.labelStrokeWidth * labelRatio;
          }
        }
      }
      stats.drawnLabels += 1;
    }
  }

  ctx.restore();
  return stats;
}
