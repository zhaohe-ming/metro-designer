import { LabelDensity } from '../types';
import { liveElementScaleRatio, plainCanvasChannelScale } from './canvasZoom';
import { degToRad, fillCurvedArrowCanvas2d, InterchangePlan } from './interchange';
import {
  boundsIntersect,
  computeVisibleWorldBounds,
  pointInBounds,
  WorldBounds
} from './viewportCull';

export interface FastNetworkSegment {
  flatPoints: readonly number[];
  color: string;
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
}

export interface FastNetworkStation {
  x: number;
  y: number;
  nx: number;
  ny: number;
  kind: 'normal' | 'interchange' | 'junction';
  color: string;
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
  stationShape: 'ring' | 'solid' | string;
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
  labelStroke?: string;
  labelStrokeWidth: number;
  lineBadgeFill: string;
  lineBadgeText: string;
  lineBadgeFontSize: number;
  lineBadgeFontWeight: string | number;
  lineBadgeStrokeWidth: number;
}

export interface FastNetworkScene {
  segments: FastNetworkSegment[];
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

  // ==================== Pass 1: Track segments (batched by color + selection) ====================
  const segmentPad = Math.max(24, baseLineWidth * 2);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  let batchColor = '';
  let batchSelected = false;
  let batchOpen = false;

  const flushLineBatch = () => {
    if (!batchOpen) return;
    ctx.strokeStyle = batchColor;
    ctx.lineWidth = batchSelected ? baseLineWidth * 1.18 : baseLineWidth;
    ctx.stroke();
    stats.strokeBatches += 1;
    batchOpen = false;
  };

  for (let i = 0; i < scene.segments.length; i += 1) {
    const seg = scene.segments[i];
    if (seg.flatPoints.length < 4) continue;
    if (!boundsIntersect(seg.bounds, visibleBounds, segmentPad)) continue;

    if (!batchOpen || seg.color !== batchColor || seg.isSelected !== batchSelected) {
      flushLineBatch();
      ctx.beginPath();
      batchColor = seg.color;
      batchSelected = seg.isSelected;
      batchOpen = true;
    }

    const pts = seg.flatPoints;
    ctx.moveTo(pts[0], pts[1]);
    for (let p = 2; p + 1 < pts.length; p += 2) {
      ctx.lineTo(pts[p], pts[p + 1]);
    }
    stats.drawnSegments += 1;
  }
  flushLineBatch();

  // ==================== Pass 2: Line name badges ====================
  if (scene.lineBadges.length > 0) {
    const badgeFontSize = style.lineBadgeFontSize * pillRatio;
    const badgeStrokeW = style.lineBadgeStrokeWidth * pillRatio;
    const drawBadgeText = badgeFontSize * viewport.scale >= 3;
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

      traceRoundedRect(ctx, b.x, b.y, w, h, h / 2);
      ctx.fillStyle = style.lineBadgeFill;
      ctx.fill();
      if (badgeStrokeW > 0) {
        ctx.strokeStyle = b.strokeColor;
        ctx.lineWidth = badgeStrokeW;
        ctx.stroke();
      }
      if (drawBadgeText) {
        ctx.fillStyle = style.lineBadgeText;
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
      if (!st.showJunctionHandle) continue;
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

    // Normal station (ring or solid dot)
    const cx = st.x + st.nx * dotRatio;
    const cy = st.y + st.ny * dotRatio;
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
    stats.drawnStations += 1;
  }

  // ==================== Pass 4: Station labels ====================
  const effectiveFontSize = style.fontSize * labelRatio;
  if (effectiveFontSize * viewport.scale >= 3.5) {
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

      const cx = lx + lw / 2;
      const cy = ly + lh / 2;
      if (drawHalo) {
        ctx.strokeText(lbl.text, cx, cy);
      }
      ctx.fillText(lbl.text, cx, cy);
      stats.drawnLabels += 1;
    }
  }

  ctx.restore();
  return stats;
}
