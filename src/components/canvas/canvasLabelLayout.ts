import { isJunctionStation, Line as LineType, MapSettings, Section, Station, Waypoint } from '../../types';
import { SpatialBoxGrid } from '../../lib/spatialGrid';
import { estimateSingleLineTextWidth } from '../../lib/canvasZoom';
import { computeStationLabelMetrics } from '../../lib/stationBadges';
import { distanceToSegment, LabelRect, rectsOverlap } from './canvasUtils';

export interface StationLabelLayoutParams {
  stations: Station[];
  sections: Section[];
  stationById: Map<string, Station>;
  stationDisplayPoints: Record<string, { x: number; y: number }>;
  getWaypointDisplayPoint: (point: Waypoint) => { x: number; y: number };
  tier1StationIds: Set<string>;
  stationLineCounts: Record<string, number>;
  labelDensity: MapSettings['labelDensity'];
  allowTier1OverlapCull: boolean;
  isAmapMode: boolean;
  stageWidth: number;
  stageHeight: number;
  effectiveScale: number;
  labelScale: number;
  scaledFontSize: number;
  scaledNormalStationRadius: number;
  scaledInterchangeRadius: number;
  scaledStationLabelMinWidth: number;
  scaledStationLabelMinHeight: number;
  scaledStationCollisionRadius: number;
  scaledLineCollisionDistance: number;
  showStationSubNames?: boolean;
}

export function computeStationLabelPlacements(params: StationLabelLayoutParams): Record<string, LabelRect> {
  const {
    stations,
    sections,
    stationById,
    stationDisplayPoints,
    getWaypointDisplayPoint,
    tier1StationIds,
    stationLineCounts,
    labelDensity,
    allowTier1OverlapCull,
    isAmapMode,
    stageWidth,
    stageHeight,
    effectiveScale,
    labelScale,
    scaledFontSize,
    scaledNormalStationRadius,
    scaledInterchangeRadius,
    scaledStationLabelMinWidth,
    scaledStationLabelMinHeight,
    scaledStationCollisionRadius,
    scaledLineCollisionDistance,
    showStationSubNames = true
  } = params;

  const pointOf = (station: Station) => stationDisplayPoints[station.id] || { x: station.x, y: station.y };

  const gridCellSize = Math.max(64, Math.round(128 * effectiveScale));
  const occupiedGrid = new SpatialBoxGrid<LabelRect>(gridCellSize);

  type StationCollisionBox = LabelRect & { stationId: string };
  const stationGrid = new SpatialBoxGrid<StationCollisionBox>(gridCellSize);
  for (let i = 0; i < stations.length; i += 1) {
    const st = stations[i];
    if (isJunctionStation(st)) continue;
    const pt = pointOf(st);
    stationGrid.insert({
      stationId: st.id,
      x: pt.x - scaledStationCollisionRadius,
      y: pt.y - scaledStationCollisionRadius,
      width: scaledStationCollisionRadius * 2,
      height: scaledStationCollisionRadius * 2
    });
  }

  type SegmentCollisionBox = LabelRect & { x1: number; y1: number; x2: number; y2: number };
  const segmentGrid = new SpatialBoxGrid<SegmentCollisionBox>(gridCellSize);
  const pad = scaledLineCollisionDistance;
  for (let s = 0; s < sections.length; s += 1) {
    const section = sections[s];
    const start = stationById.get(section.startStationId);
    const end = stationById.get(section.endStationId);
    if (!start || !end) continue;
    const wps = section.waypoints;
    let prev = pointOf(start);
    if (wps && wps.length > 0) {
      for (let w = 0; w < wps.length; w += 1) {
        const cur = getWaypointDisplayPoint(wps[w]);
        segmentGrid.insert({
          x: Math.min(prev.x, cur.x) - pad,
          y: Math.min(prev.y, cur.y) - pad,
          width: Math.abs(cur.x - prev.x) + pad * 2,
          height: Math.abs(cur.y - prev.y) + pad * 2,
          x1: prev.x,
          y1: prev.y,
          x2: cur.x,
          y2: cur.y
        });
        prev = cur;
      }
    }
    const last = pointOf(end);
    segmentGrid.insert({
      x: Math.min(prev.x, last.x) - pad,
      y: Math.min(prev.y, last.y) - pad,
      width: Math.abs(last.x - prev.x) + pad * 2,
      height: Math.abs(last.y - prev.y) + pad * 2,
      x1: prev.x,
      y1: prev.y,
      x2: last.x,
      y2: last.y
    });
  }

  const sortedStations = [...stations].sort((a, b) => {
    const aT1 = tier1StationIds.has(a.id) ? 0 : 1;
    const bT1 = tier1StationIds.has(b.id) ? 0 : 1;
    if (aT1 !== bT1) return aT1 - bT1;
    return (stationLineCounts[b.id] || 0) - (stationLineCounts[a.id] || 0);
  });

  return sortedStations.reduce<Record<string, LabelRect>>((result, station) => {
    if (isJunctionStation(station) || station.labelPosition === 'hidden') return result;
    const isT1 = tier1StationIds.has(station.id);
    if (labelDensity === 'key' && !isT1) return result;
    const hasPinnedPosition = Boolean(station.labelPosition && station.labelPosition !== 'auto');

    const stationPoint = pointOf(station);
    const labelMetrics = computeStationLabelMetrics({
      name: station.name,
      subName: showStationSubNames ? station.subName : undefined,
      badges: station.badges,
      fontSize: scaledFontSize,
      labelScale,
      minWidth: scaledStationLabelMinWidth,
      minHeight: scaledStationLabelMinHeight
    });
    const labelWidth = labelMetrics.width;
    const labelHeight = labelMetrics.height;
    const gap =
      ((stationLineCounts[station.id] || 0) > 1 ? scaledInterchangeRadius : scaledNormalStationRadius) +
      5 * labelScale;
    const candidates = [
      { key: 'right', x: stationPoint.x + gap, y: stationPoint.y - labelHeight / 2 },
      { key: 'left', x: stationPoint.x - labelWidth - gap, y: stationPoint.y - labelHeight / 2 },
      { key: 'top', x: stationPoint.x - labelWidth / 2, y: stationPoint.y - labelHeight - gap },
      { key: 'bottom', x: stationPoint.x - labelWidth / 2, y: stationPoint.y + gap },
      { key: 'top-right', x: stationPoint.x + gap, y: stationPoint.y - labelHeight - gap },
      { key: 'bottom-right', x: stationPoint.x + gap, y: stationPoint.y + gap },
      { key: 'top-left', x: stationPoint.x - labelWidth - gap, y: stationPoint.y - labelHeight - gap },
      { key: 'bottom-left', x: stationPoint.x - labelWidth - gap, y: stationPoint.y + gap }
    ].filter((candidate) => !hasPinnedPosition || candidate.key === station.labelPosition);

    let best: { rect: LabelRect; score: number; hasLabelOverlap: boolean } | null = null;
    for (let c = 0; c < candidates.length; c += 1) {
      const candidate = candidates[c];
      const rect: LabelRect = { x: candidate.x, y: candidate.y, width: labelWidth, height: labelHeight };
      let score = 0;
      let hasLabelOverlap = false;
      occupiedGrid.forEachInBox(rect, (other) => {
        if (rectsOverlap(rect, other)) {
          score += 120;
          hasLabelOverlap = true;
        }
      });
      stationGrid.forEachInBox(rect, (other) => {
        if (other.stationId !== station.id && rectsOverlap(rect, other)) score += 60;
      });
      // 仅高德地理底图模式下 stationDisplayPoints 为当前视口容器像素坐标；纯画布与轻城市模式为无限世界坐标，不应拿视口宽高误罚世界坐标站名
      if (
        isAmapMode &&
        (rect.x < 0 || rect.y < 0 || rect.x + rect.width > stageWidth || rect.y + rect.height > stageHeight)
      ) {
        score += 40;
      }
      const cx = rect.x + rect.width / 2;
      const cy = rect.y + rect.height / 2;
      const nearSegments = segmentGrid.queryPoint(cx, cy);
      for (let k = 0; k < nearSegments.length; k += 1) {
        const seg = nearSegments[k];
        if (distanceToSegment(cx, cy, seg.x1, seg.y1, seg.x2, seg.y2) < scaledLineCollisionDistance) {
          score += 18;
        }
      }
      if (candidate.key === 'right') score -= 6;
      if (candidate.key === 'left') score -= 3;
      if (!best || score < best.score) {
        best = { rect, score, hasLabelOverlap };
      }
    }

    if (!best) return result;
    if (!hasPinnedPosition) {
      if (!isT1 && (best.hasLabelOverlap || best.score >= 100)) return result;
      if (isT1 && allowTier1OverlapCull && best.hasLabelOverlap) return result;
    }

    occupiedGrid.insert(best.rect);
    result[station.id] = best.rect;
    return result;
  }, {});
}

export interface LineNamePlacementItem {
  key: string;
  line: LineType;
  labelText: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LineNameLayoutParams {
  lines: LineType[];
  stations: Station[];
  stationById: Map<string, Station>;
  lineTopologyById: Map<string, { stationIds: string[]; isLoop: boolean }>;
  labelPlacements: Record<string, LabelRect>;
  stationDisplayPoints: Record<string, { x: number; y: number }>;
  isAmapMode: boolean;
  projectLngLatToContainerPoint: (lng?: number, lat?: number) => { x: number; y: number } | null;
  stageWidth: number;
  stageHeight: number;
  effectiveScale: number;
  scaledInterchangeRadius: number;
  scaledStationCollisionRadius: number;
  scaledLineLabelMinWidth: number;
  scaledLineLabelTerminalGap: number;
  scaledLineLabelMinDistance: number;
  scaledLineLabelSideGap: number;
  scaledLineLabelFontSize: number;
  scaledLineLabelPaddingX: number;
  scaledLineLabelPaddingY: number;
}

export function computeLineNamePlacements(params: LineNameLayoutParams): LineNamePlacementItem[] {
  const {
    lines,
    stations,
    stationById,
    lineTopologyById,
    labelPlacements,
    stationDisplayPoints,
    isAmapMode,
    projectLngLatToContainerPoint,
    stageWidth,
    stageHeight,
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
  } = params;

  const pointOf = (station: Station) => stationDisplayPoints[station.id] || { x: station.x, y: station.y };
  const occupiedGrid = new SpatialBoxGrid<LabelRect>(Math.max(64, Math.round(128 * effectiveScale)));
  const labelValues = Object.values(labelPlacements);
  for (let i = 0; i < labelValues.length; i += 1) occupiedGrid.insert(labelValues[i]);
  for (let i = 0; i < stations.length; i += 1) {
    if (isJunctionStation(stations[i])) continue;
    const point = pointOf(stations[i]);
    occupiedGrid.insert({
      x: point.x - scaledInterchangeRadius - scaledStationCollisionRadius,
      y: point.y - scaledInterchangeRadius - scaledStationCollisionRadius,
      width: (scaledInterchangeRadius + scaledStationCollisionRadius) * 2,
      height: (scaledInterchangeRadius + scaledStationCollisionRadius) * 2
    });
  }

  const placements: LineNamePlacementItem[] = [];

  lines.forEach((line) => {
    const topo = lineTopologyById.get(line.id);
    const orderedStations = (topo?.stationIds || line.stationIds)
      .map((id) => stationById.get(id))
      .filter((st): st is Station => Boolean(st) && !isJunctionStation(st));
    if (orderedStations.length < 2) return;

    const isLoop = Boolean(topo?.isLoop);
    const labelText = isLoop && !/环/.test(line.name) ? `${line.name}·环线` : line.name;
    const labelWidth = Math.max(
      scaledLineLabelMinWidth,
      Math.ceil(estimateSingleLineTextWidth(labelText, scaledLineLabelFontSize) + scaledLineLabelPaddingX * 2)
    );
    const labelHeight = scaledLineLabelFontSize + scaledLineLabelPaddingY * 2 + 2;

    // 若用户手工拖拽自定义过该线路标签的位置，优先采用用户放置点
    if (line.labelPosition) {
      let customCenter: { x: number; y: number } | null = null;
      if (
        isAmapMode &&
        typeof line.labelPosition.lng === 'number' &&
        typeof line.labelPosition.lat === 'number'
      ) {
        customCenter = projectLngLatToContainerPoint(line.labelPosition.lng, line.labelPosition.lat);
      } else if (!isAmapMode && Number.isFinite(line.labelPosition.x) && Number.isFinite(line.labelPosition.y)) {
        customCenter = { x: line.labelPosition.x, y: line.labelPosition.y };
      }
      if (customCenter && Number.isFinite(customCenter.x) && Number.isFinite(customCenter.y)) {
        const customRect = {
          x: customCenter.x - labelWidth / 2,
          y: customCenter.y - labelHeight / 2,
          width: labelWidth,
          height: labelHeight
        };
        occupiedGrid.insert(customRect);
        placements.push({ key: line.id, line, labelText, ...customRect });
        return;
      }
    }

    const terminalPairs = isLoop
      ? [{ terminal: orderedStations[0], neighbor: orderedStations[1], preference: 0, tangentNormal: true }]
      : [
          { terminal: orderedStations[0], neighbor: orderedStations[1], preference: 0, tangentNormal: false },
          {
            terminal: orderedStations[orderedStations.length - 1],
            neighbor: orderedStations[orderedStations.length - 2],
            preference: 4,
            tangentNormal: false
          }
        ];

    const best = terminalPairs
      .flatMap(({ terminal, neighbor, preference, tangentNormal }) => {
        if (!terminal || !neighbor) return [];
        const terminalPoint = pointOf(terminal);
        const neighborPoint = pointOf(neighbor);
        const dx = terminalPoint.x - neighborPoint.x;
        const dy = terminalPoint.y - neighborPoint.y;
        const len = Math.hypot(dx, dy) || 1;
        const outward = tangentNormal ? { x: -dy / len, y: dx / len } : { x: dx / len, y: dy / len };
        const normal = { x: -outward.y, y: outward.x };
        const baseDistance = Math.max(scaledLineLabelMinDistance, scaledInterchangeRadius + scaledLineLabelTerminalGap);
        return [
          0,
          labelHeight + scaledLineLabelSideGap,
          -(labelHeight + scaledLineLabelSideGap),
          labelHeight * 2 + scaledLineLabelSideGap * 2,
          -(labelHeight * 2 + scaledLineLabelSideGap * 2)
        ].map((sideOffset, index) => {
          const centerX = terminalPoint.x + outward.x * (baseDistance + labelWidth / 2) + normal.x * sideOffset;
          const centerY = terminalPoint.y + outward.y * (baseDistance + labelHeight / 2) + normal.y * sideOffset;
          return {
            rect: {
              x: centerX - labelWidth / 2,
              y: centerY - labelHeight / 2,
              width: labelWidth,
              height: labelHeight
            },
            score: preference + index * 2
          };
        });
      })
      .map((candidate) => {
        let score = candidate.score;
        occupiedGrid.forEachInBox(candidate.rect, (other) => {
          if (rectsOverlap(candidate.rect, other)) score += 90;
        });
        if (
          candidate.rect.x < 0 ||
          candidate.rect.y < 0 ||
          candidate.rect.x + candidate.rect.width > stageWidth ||
          candidate.rect.y + candidate.rect.height > stageHeight
        ) {
          score += 35;
        }
        return { rect: candidate.rect, score };
      })
      .sort((a, b) => a.score - b.score)[0];

    if (best) {
      occupiedGrid.insert(best.rect);
      placements.push({ key: line.id, line, labelText, ...best.rect });
    }
  });

  return placements;
}
