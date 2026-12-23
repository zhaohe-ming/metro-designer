import {
  isJunctionStation,
  Line,
  normalizeStationBadges,
  normalizeStationSubName,
  Section,
  Station,
  StationBadgeKind
} from '../types';
import { deriveLineTopology } from './graphOps';
import {
  buildTrackStyleSvgPaths,
  computePendingStationStatusMap,
  LINE_STROKE_STYLE_MAP,
  resolveSectionTrackStyle,
  TrackRenderStyle
} from './lineTrackStyle';
import { buildStationBadgesSvg } from './stationBadges';
import {
  buildPsdSignageSvg,
  deriveLineCodePrefix,
  SIGNAGE_STYLE_PRESETS,
  SignageDirection,
  SignageStylePreset
} from './psdSignage';

export { deriveLineCodePrefix, SIGNAGE_STYLE_PRESETS };
export type { SignageDirection, SignageStylePreset };

export type SignageLayoutMode = 'strip' | 'poster';
export type SignageTheme = 'light' | 'dark';

export interface SignageTransferBadge {
  lineId: string;
  lineName: string;
  shortLabel: string;
  color: string;
}

export interface SignageStop {
  stationId: string;
  name: string;
  subName?: string;
  seq: number;
  isTerminal: boolean;
  buildStatus?: 'under-construction' | 'planned';
  transfers: SignageTransferBadge[];
  badges: StationBadgeKind[];
}

export interface SignageBranch {
  anchorStationId: string;
  anchorStationName: string;
  anchorSubName?: string;
  stops: SignageStop[];
  edgeStatuses?: TrackRenderStyle[];
}

export interface LineSignageModel {
  line: Line;
  isLoop: boolean;
  hasBranch: boolean;
  trunk: SignageStop[];
  trunkEdgeStatuses?: TrackRenderStyle[];
  branches: SignageBranch[];
  totalStations: number;
  transferStationCount: number;
  subNameCount?: number;
  hasUnderConstruction?: boolean;
  hasPlanned?: boolean;
}

export interface BuildLineSignageSvgOptions {
  layout?: SignageLayoutMode;
  theme?: SignageTheme;
  mapName?: string;
  language?: 'zh-CN' | 'en-US';
  showSubNames?: boolean;
  stylePreset?: SignageStylePreset;
  currentStationId?: string | null;
  direction?: SignageDirection;
  doorCode?: string;
  stationCodePrefix?: string;
}

const escapeXml = (value: string): string =>
  String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;'
  }[ch] || ch));

/**
 * Pick high-contrast foreground text color (#0f172a vs #ffffff) for any hex line color.
 */
export function contrastInkForHex(hex: string): '#0f172a' | '#ffffff' {
  const clean = (hex || '').replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#ffffff';
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const lum = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return lum > 0.44 ? '#0f172a' : '#ffffff';
}

/**
 * Compact display text for transfer badges (trims slash suffixes & very long line names).
 */
export function compactTransferLabel(lineName: string): string {
  const trimmed = (lineName || '').trim();
  if (!trimmed) return '?';
  const primary = trimmed.split(/[/／·]/)[0].trim() || trimmed;
  return primary.length > 8 ? `${primary.slice(0, 7)}…` : primary;
}

/**
 * Estimate single-line label width in SVG pixels for Chinese / Latin mixed text.
 */
function estimateLabelWidth(text: string, fontSize: number): number {
  let units = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code > 0x2e7f) units += 1.02;
    else if ((code >= 65 && code <= 90) || code === 87 || code === 77) units += 0.68;
    else units += 0.56;
  }
  return Math.ceil(units * fontSize);
}

/**
 * Decompose a line's graph into main trunk + optional branches and attach transfer badges.
 */
export function buildLineSignageModel(params: {
  line: Line;
  lines: Line[];
  stations: Station[];
  sections: Section[];
}): LineSignageModel {
  const { line, lines, stations, sections } = params;
  const stationById = new Map<string, Station>(stations.map((s) => [s.id, s]));
  const allStationIds = new Set(stations.map((s) => s.id));
  const lineSections = sections.filter((sec) => sec.lineId === line.id);

  // Build transfer lookup across all OTHER lines
  const transfersByStation = new Map<string, SignageTransferBadge[]>();
  lines.forEach((other) => {
    if (other.id === line.id) return;
    const seen = new Set<string>();
    other.stationIds.forEach((sid) => {
      if (seen.has(sid)) return;
      seen.add(sid);
      const badge: SignageTransferBadge = {
        lineId: other.id,
        lineName: other.name,
        shortLabel: compactTransferLabel(other.name),
        color: other.color || '#2563eb'
      };
      const list = transfersByStation.get(sid);
      if (list) list.push(badge);
      else transfersByStation.set(sid, [badge]);
    });
  });

  // Derive ordered topology including junctions first, then separate trunk & branches
  const topo = deriveLineTopology(line, lineSections, allStationIds);
  const pendingStatusMap = computePendingStationStatusMap(stations, sections, lines);

  // Build adjacency for branch detection (collapsing invisible junction nodes into direct edges)
  const rawAdj = new Map<string, string[]>();
  const rawEdgeStyleMap = new Map<string, TrackRenderStyle>();
  const rawEdgeKey = (a: string, b: string) => (a < b ? `${a}::${b}` : `${b}::${a}`);
  const mergeTrackStyle = (cur: TrackRenderStyle | undefined, next: TrackRenderStyle): TrackRenderStyle => {
    if (!cur) return next;
    // 同一区段跨分岔点拼接时：优先保留规划/在建提示，若某段已是规划态则以规划为准
    if (cur === 'planned-dashed' || next === 'planned-dashed') return 'planned-dashed';
    if (cur === 'under-construction' || next === 'under-construction') return 'under-construction';
    return cur;
  };
  const addRaw = (u: string, v: string) => {
    let list = rawAdj.get(u);
    if (!list) {
      list = [];
      rawAdj.set(u, list);
    }
    if (!list.includes(v)) list.push(v);
  };
  lineSections.forEach((sec) => {
    if (sec.startStationId === sec.endStationId) return;
    if (!allStationIds.has(sec.startStationId) || !allStationIds.has(sec.endStationId)) return;
    addRaw(sec.startStationId, sec.endStationId);
    addRaw(sec.endStationId, sec.startStationId);
    const key = rawEdgeKey(sec.startStationId, sec.endStationId);
    const style = resolveSectionTrackStyle(line.lineStyle, sec.status);
    rawEdgeStyleMap.set(key, mergeTrackStyle(rawEdgeStyleMap.get(key), style));
  });

  // Contract junction nodes so branch walks operate strictly on real stations
  const isReal = (id: string) => {
    const st = stationById.get(id);
    return Boolean(st && !isJunctionStation(st));
  };

  // Resolve effective track style between two adjacent real stops (bridging any intermediate junction nodes)
  const defaultLineStyle: TrackRenderStyle = line.lineStyle || 'solid';
  const resolveRealHopStyle = (u: string, v: string): TrackRenderStyle => {
    const direct = rawEdgeStyleMap.get(rawEdgeKey(u, v));
    if (direct) return direct;
    const visited = new Set<string>([u]);
    const queue: Array<{ node: string; style?: TrackRenderStyle }> = [{ node: u, style: undefined }];
    while (queue.length > 0) {
      const { node, style } = queue.shift()!;
      const neighbors = rawAdj.get(node) || [];
      for (let i = 0; i < neighbors.length; i += 1) {
        const nxt = neighbors[i];
        const edgeStyle = rawEdgeStyleMap.get(rawEdgeKey(node, nxt)) || defaultLineStyle;
        const combined = mergeTrackStyle(style, edgeStyle);
        if (nxt === v) return combined;
        if (!visited.has(nxt) && !isReal(nxt)) {
          visited.add(nxt);
          queue.push({ node: nxt, style: combined });
        }
      }
    }
    return defaultLineStyle;
  };

  const realAdj = new Map<string, string[]>();
  const addReal = (u: string, v: string) => {
    if (u === v) return;
    let list = realAdj.get(u);
    if (!list) {
      list = [];
      realAdj.set(u, list);
    }
    if (!list.includes(v)) list.push(v);
  };

  rawAdj.forEach((_, nodeId) => {
    if (!isReal(nodeId)) return;
    const visited = new Set<string>([nodeId]);
    const queue = [...(rawAdj.get(nodeId) || [])];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (visited.has(curr)) continue;
      visited.add(curr);
      if (isReal(curr)) {
        addReal(nodeId, curr);
      } else {
        (rawAdj.get(curr) || []).forEach((nxt) => {
          if (!visited.has(nxt)) queue.push(nxt);
        });
      }
    }
  });

  const orderedRealIds = topo.stationIds.filter(isReal);
  // Ensure any real stations listed on line.stationIds without sections are still preserved
  line.stationIds.forEach((sid) => {
    if (isReal(sid) && !orderedRealIds.includes(sid)) {
      orderedRealIds.push(sid);
    }
  });

  let trunkIds: string[] = [];
  const rawBranches: Array<{ anchorId: string; stopIds: string[] }> = [];

  if (topo.hasBranch && !topo.isLoop && realAdj.size > 0) {
    // Find longest simple path between degree-1 endpoints to serve as main trunk
    // On equal length ties, prefer stations that appear earlier in line.stationIds (original trunk over later spurs)
    const stationRank = new Map<string, number>();
    line.stationIds.forEach((sid, idx) => {
      if (!stationRank.has(sid)) stationRank.set(sid, idx);
    });
    const rankOf = (id: string) => stationRank.get(id) ?? Number.MAX_SAFE_INTEGER;
    const realEndpoints = orderedRealIds.filter((id) => (realAdj.get(id)?.length || 0) === 1);
    const bfsPath = (start: string): string[] => {
      const parent = new Map<string, string | null>([[start, null]]);
      const depthMap = new Map<string, number>([[start, 0]]);
      const q = [start];
      let farthest = start;
      let maxDepth = 0;
      while (q.length > 0) {
        const curr = q.shift()!;
        const d = depthMap.get(curr) || 0;
        if (d > maxDepth || (d === maxDepth && rankOf(curr) < rankOf(farthest))) {
          maxDepth = d;
          farthest = curr;
        }
        (realAdj.get(curr) || []).forEach((nxt) => {
          if (!parent.has(nxt)) {
            parent.set(nxt, curr);
            depthMap.set(nxt, d + 1);
            q.push(nxt);
          }
        });
      }
      const path: string[] = [];
      let cur: string | null = farthest;
      while (cur) {
        path.push(cur);
        cur = parent.get(cur) || null;
      }
      return path.reverse();
    };

    const seedStart = realEndpoints[0] || orderedRealIds[0];
    const p1 = bfsPath(seedStart);
    const p2 = bfsPath(p1[p1.length - 1]);
    // Respect original stationIds ordering direction if p2 starts later in line.stationIds
    const idxStart = line.stationIds.indexOf(p2[0]);
    const idxEnd = line.stationIds.indexOf(p2[p2.length - 1]);
    trunkIds = idxStart >= 0 && idxEnd >= 0 && idxStart > idxEnd ? [...p2].reverse() : p2;

    const trunkSet = new Set(trunkIds);
    const visitedBranch = new Set<string>(trunkSet);

    trunkIds.forEach((anchorId) => {
      const neighbors = realAdj.get(anchorId) || [];
      neighbors.forEach((nb) => {
        if (visitedBranch.has(nb)) return;
        const stopIds: string[] = [];
        const stack = [nb];
        while (stack.length > 0) {
          const cur = stack.shift()!;
          if (visitedBranch.has(cur)) continue;
          visitedBranch.add(cur);
          stopIds.push(cur);
          (realAdj.get(cur) || []).forEach((nxt) => {
            if (!visitedBranch.has(nxt)) stack.push(nxt);
          });
        }
        if (stopIds.length > 0) {
          rawBranches.push({ anchorId, stopIds });
        }
      });
    });

    // Any remaining unvisited real stations (e.g. disconnected segment)
    const remaining = orderedRealIds.filter((id) => !visitedBranch.has(id));
    if (remaining.length > 0) {
      trunkIds = [...trunkIds, ...remaining];
    }
  } else {
    trunkIds = orderedRealIds;
  }

  let seqCounter = 0;
  const toStop = (sid: string, isTerminal: boolean): SignageStop => {
    seqCounter += 1;
    const st = stationById.get(sid);
    const cleanSub = normalizeStationSubName(st?.subName);
    const buildStatus = pendingStatusMap.get(sid);
    return {
      stationId: sid,
      name: st?.name || sid,
      ...(cleanSub ? { subName: cleanSub } : {}),
      seq: seqCounter,
      isTerminal,
      ...(buildStatus ? { buildStatus } : {}),
      transfers: transfersByStation.get(sid) || [],
      badges: normalizeStationBadges(st?.badges)
    };
  };

  const trunk: SignageStop[] = trunkIds.map((sid, idx) =>
    toStop(sid, !topo.isLoop && (idx === 0 || idx === trunkIds.length - 1))
  );

  const trunkEdgeStatuses: TrackRenderStyle[] = [];
  for (let i = 0; i < trunk.length - 1; i += 1) {
    trunkEdgeStatuses.push(resolveRealHopStyle(trunk[i].stationId, trunk[i + 1].stationId));
  }
  if (topo.isLoop && trunk.length >= 2) {
    trunkEdgeStatuses.push(
      resolveRealHopStyle(trunk[trunk.length - 1].stationId, trunk[0].stationId)
    );
  }

  const branches: SignageBranch[] = rawBranches.map((br) => {
    const anchorSt = stationById.get(br.anchorId);
    const anchorSub = normalizeStationSubName(anchorSt?.subName);
    const stops = br.stopIds.map((sid, idx) => toStop(sid, idx === br.stopIds.length - 1));
    const edgeStatuses: TrackRenderStyle[] = [];
    if (stops.length > 0) {
      edgeStatuses.push(resolveRealHopStyle(br.anchorId, stops[0].stationId));
      for (let i = 0; i < stops.length - 1; i += 1) {
        edgeStatuses.push(resolveRealHopStyle(stops[i].stationId, stops[i + 1].stationId));
      }
    }
    return {
      anchorStationId: br.anchorId,
      anchorStationName: anchorSt?.name || br.anchorId,
      ...(anchorSub ? { anchorSubName: anchorSub } : {}),
      stops,
      edgeStatuses
    };
  });

  const allStops = [...trunk, ...branches.flatMap((b) => b.stops)];
  const transferStationCount = allStops.filter((s) => s.transfers.length > 0).length;
  const subNameCount = allStops.filter((s) => Boolean(s.subName)).length;
  const allEdgeStyles = [
    ...trunkEdgeStatuses,
    ...branches.flatMap((b) => b.edgeStatuses || [])
  ];
  const hasUnderConstruction =
    allEdgeStyles.includes('under-construction') ||
    allStops.some((s) => s.buildStatus === 'under-construction');
  const hasPlanned =
    allEdgeStyles.includes('planned-dashed') ||
    allStops.some((s) => s.buildStatus === 'planned');

  return {
    line,
    isLoop: topo.isLoop,
    hasBranch: branches.length > 0,
    trunk,
    trunkEdgeStatuses,
    branches,
    totalStations: allStops.length,
    transferStationCount,
    subNameCount,
    hasUnderConstruction,
    hasPlanned
  };
}

const PILL_FONT_SIZE = 9.5;
const PILL_H = 18;
const PILL_GAP = 4;
const PILL_MIN_W = 34;
const PILL_MAX_W = 78;
const PILL_MIN_HORIZONTAL_GAP = 12;

function measurePillWidth(shortLabel: string, fontSize: number): number {
  const labelW = estimateLabelWidth(shortLabel, fontSize);
  return Math.max(PILL_MIN_W, Math.min(PILL_MAX_W, labelW + 10));
}

function maxStopPillWidth(stop: SignageStop, maxShown: number, fontSize: number): number {
  if (stop.transfers.length === 0) return 0;
  const shown = stop.transfers.slice(0, maxShown);
  let maxW = 0;
  for (const badge of shown) {
    maxW = Math.max(maxW, measurePillWidth(badge.shortLabel, fontSize));
  }
  if (stop.transfers.length > shown.length) {
    maxW = Math.max(maxW, 32);
  }
  return maxW;
}

function measureInlinePillsRowWidth(
  transfers: SignageTransferBadge[],
  maxShown: number,
  fontSize: number,
  hGap = 5
): number {
  if (transfers.length === 0) return 0;
  const shown = transfers.slice(0, maxShown);
  let total = 0;
  shown.forEach((badge, idx) => {
    if (idx > 0) total += hGap;
    total += measurePillWidth(badge.shortLabel, fontSize);
  });
  if (transfers.length > shown.length) {
    total += hGap + 32;
  }
  return total;
}

/**
 * Compute elastic X positions along a horizontal rail so adjacent transfer pills never touch or overlap.
 */
function computeElasticStopXs(
  stops: SignageStop[],
  startX: number,
  baseStep: number,
  maxShown: number,
  fontSize: number,
  minGap = PILL_MIN_HORIZONTAL_GAP
): number[] {
  if (stops.length === 0) return [];
  const widths = stops.map((s) => maxStopPillWidth(s, maxShown, fontSize));
  const xs: number[] = [startX];
  let lastXferIdx = widths[0] > 0 ? 0 : -1;
  for (let i = 1; i < stops.length; i += 1) {
    let nextX = xs[i - 1] + baseStep;
    if (widths[i] > 0 && lastXferIdx >= 0) {
      const minFromLastXfer =
        xs[lastXferIdx] + Math.ceil((widths[lastXferIdx] + widths[i]) / 2 + minGap);
      if (minFromLastXfer > nextX) {
        nextX = minFromLastXfer;
      }
    }
    xs.push(nextX);
    if (widths[i] > 0) lastXferIdx = i;
  }
  return xs;
}

/**
 * Compute a uniform horizontal stepX large enough that no two transfer pill stacks on any row touch or overlap.
 */
function computeSafeUniformStepX(
  rowList: SignageStop[][],
  baseStep: number,
  maxShown: number,
  fontSize: number,
  minGap = PILL_MIN_HORIZONTAL_GAP
): number {
  let step = baseStep;
  for (const row of rowList) {
    const widths = row.map((s) => maxStopPillWidth(s, maxShown, fontSize));
    let lastXferIdx = -1;
    for (let i = 0; i < row.length; i += 1) {
      if (widths[i] > 0) {
        if (lastXferIdx >= 0) {
          const spans = i - lastXferIdx;
          const neededPerSpan = Math.ceil(((widths[lastXferIdx] + widths[i]) / 2 + minGap) / spans);
          if (neededPerSpan > step) step = neededPerSpan;
        }
        lastXferIdx = i;
      }
    }
  }
  return step;
}

function renderSinglePillSvg(params: {
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  fontSize: number;
  bg: string;
  ink: string;
  centerX?: boolean;
}): string[] {
  const { x, y, width, height, label, fontSize, bg, ink, centerX = true } = params;
  const rx = centerX ? x - width / 2 : x;
  const tx = rx + width / 2;
  const rawLabelW = estimateLabelWidth(label, fontSize);
  const maxTextW = Math.max(12, width - 8);
  const fitAttrs =
    rawLabelW > maxTextW
      ? ` textLength="${maxTextW.toFixed(1)}" lengthAdjust="spacingAndGlyphs"`
      : '';
  return [
    `<rect x="${rx.toFixed(1)}" y="${y.toFixed(1)}" width="${width.toFixed(1)}" height="${height}" rx="${(height / 2).toFixed(1)}" fill="${escapeXml(bg)}"/>`,
    `<text x="${tx.toFixed(1)}" y="${(y + height / 2 + 0.5).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="${fontSize}" font-weight="700" fill="${ink}"${fitAttrs}>${escapeXml(label)}</text>`
  ];
}

function renderTransferPillsSvg(params: {
  x: number;
  railY: number;
  transfers: SignageTransferBadge[];
  maxShown: number;
  pillFontSize: number;
  pillH: number;
  pillGap: number;
  tickLen: number;
  tickColor: string;
  moreBg: string;
  moreInk: string;
  direction?: 'down' | 'up';
}): string[] {
  const {
    x,
    railY,
    transfers,
    maxShown,
    pillFontSize,
    pillH,
    pillGap,
    tickLen,
    tickColor,
    moreBg,
    moreInk,
    direction = 'down'
  } = params;
  if (transfers.length === 0) return [];
  const parts: string[] = [];
  const shown = transfers.slice(0, maxShown);
  const overflow = transfers.length - shown.length;

  if (direction === 'up') {
    const endY = railY - tickLen;
    parts.push(
      `<line x1="${x.toFixed(1)}" y1="${(railY - 9).toFixed(1)}" x2="${x.toFixed(1)}" y2="${endY.toFixed(1)}" stroke="${tickColor}" stroke-width="1.5" stroke-linecap="round"/>`
    );
    shown.forEach((badge, i) => {
      const py = endY - (i + 1) * pillH - i * pillGap;
      const pillW = measurePillWidth(badge.shortLabel, pillFontSize);
      parts.push(
        ...renderSinglePillSvg({
          x,
          y: py,
          width: pillW,
          height: pillH,
          label: badge.shortLabel,
          fontSize: pillFontSize,
          bg: badge.color,
          ink: contrastInkForHex(badge.color)
        })
      );
    });
    if (overflow > 0) {
      const py = endY - (shown.length + 1) * pillH - shown.length * pillGap;
      parts.push(
        ...renderSinglePillSvg({
          x,
          y: py,
          width: 32,
          height: pillH,
          label: `+${overflow}`,
          fontSize: pillFontSize,
          bg: moreBg,
          ink: moreInk
        })
      );
    }
    return parts;
  }

  const startY = railY + tickLen;
  parts.push(
    `<line x1="${x.toFixed(1)}" y1="${(railY + 9).toFixed(1)}" x2="${x.toFixed(1)}" y2="${startY.toFixed(1)}" stroke="${tickColor}" stroke-width="1.5" stroke-linecap="round"/>`
  );

  shown.forEach((badge, i) => {
    const py = startY + i * (pillH + pillGap);
    const pillW = measurePillWidth(badge.shortLabel, pillFontSize);
    parts.push(
      ...renderSinglePillSvg({
        x,
        y: py,
        width: pillW,
        height: pillH,
        label: badge.shortLabel,
        fontSize: pillFontSize,
        bg: badge.color,
        ink: contrastInkForHex(badge.color)
      })
    );
  });

  if (overflow > 0) {
    const py = startY + shown.length * (pillH + pillGap);
    parts.push(
      ...renderSinglePillSvg({
        x,
        y: py,
        width: 32,
        height: pillH,
        label: `+${overflow}`,
        fontSize: pillFontSize,
        bg: moreBg,
        ink: moreInk
      })
    );
  }

  return parts;
}

/**
 * Render horizontal transfer pills beside a vertical side stop on a 4-sided loop poster.
 */
function renderInlineTransferPillsSvg(params: {
  anchorX: number;
  y: number;
  side: 'left' | 'right';
  transfers: SignageTransferBadge[];
  maxShown: number;
  pillFontSize: number;
  pillH: number;
  hGap?: number;
  moreBg: string;
  moreInk: string;
}): string[] {
  const {
    anchorX,
    y,
    side,
    transfers,
    maxShown,
    pillFontSize,
    pillH,
    hGap = 5,
    moreBg,
    moreInk
  } = params;
  if (transfers.length === 0) return [];
  const shown = transfers.slice(0, maxShown);
  const overflow = transfers.length - shown.length;
  const items: Array<{ label: string; width: number; bg: string; ink: string }> = shown.map(
    (badge) => ({
      label: badge.shortLabel,
      width: measurePillWidth(badge.shortLabel, pillFontSize),
      bg: badge.color,
      ink: contrastInkForHex(badge.color)
    })
  );
  if (overflow > 0) {
    items.push({ label: `+${overflow}`, width: 32, bg: moreBg, ink: moreInk });
  }

  const parts: string[] = [];
  if (side === 'right') {
    let cursorX = anchorX;
    items.forEach((item) => {
      parts.push(
        ...renderSinglePillSvg({
          x: cursorX,
          y,
          width: item.width,
          height: pillH,
          label: item.label,
          fontSize: pillFontSize,
          bg: item.bg,
          ink: item.ink,
          centerX: false
        })
      );
      cursorX += item.width + hGap;
    });
  } else {
    let rightEdge = anchorX;
    items.forEach((item) => {
      const leftX = rightEdge - item.width;
      parts.push(
        ...renderSinglePillSvg({
          x: leftX,
          y,
          width: item.width,
          height: pillH,
          label: item.label,
          fontSize: pillFontSize,
          bg: item.bg,
          ink: item.ink,
          centerX: false
        })
      );
      rightEdge = leftX - hGap;
    });
  }
  return parts;
}

function renderStopNodeSvg(params: {
  x: number;
  y: number;
  stop: SignageStop;
  lineColor: string;
  bg: string;
  ringInk: string;
  textMain: string;
  textSub?: string;
  showSubNames?: boolean;
  nameFontSize: number;
  nameAngleDeg: number;
  nameOffsetY: number;
  labelPlacement?: 'above' | 'below' | 'left' | 'right';
  isAnchorPreview?: boolean;
}): string[] {
  const {
    x,
    y,
    stop,
    lineColor,
    bg,
    ringInk,
    textMain,
    textSub = '#64748b',
    showSubNames = true,
    nameFontSize,
    nameAngleDeg,
    nameOffsetY,
    labelPlacement = 'above',
    isAnchorPreview = false
  } = params;
  const isTransfer = stop.transfers.length > 0;
  const isPending = stop.buildStatus === 'under-construction' || stop.buildStatus === 'planned';
  const isPlannedStop = stop.buildStatus === 'planned';
  const parts: string[] = [];

  if (isAnchorPreview) {
    parts.push(
      `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9.5" fill="${bg}" stroke="${escapeXml(lineColor)}" stroke-width="2.4" stroke-dasharray="3.5 2.5"/>`,
      `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.2" fill="${escapeXml(lineColor)}"/>`
    );
  } else if (isPending) {
    const dash = isPlannedStop ? '3.4 2.6' : '4.6 2.4';
    const op = isPlannedStop ? '0.84' : '0.96';
    if (stop.isTerminal) {
      parts.push(
        `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="10.2" fill="${bg}" stroke="${escapeXml(lineColor)}" stroke-width="2.6" stroke-dasharray="${dash}" opacity="${op}"/>`,
        `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.2" fill="${bg}" stroke="${escapeXml(lineColor)}" stroke-width="1.8" opacity="${op}"/>`
      );
    } else if (isTransfer) {
      parts.push(
        `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9.5" fill="${bg}" stroke="${ringInk}" stroke-width="2.6" stroke-dasharray="${dash}" opacity="${op}"/>`,
        `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.8" fill="${bg}" stroke="${escapeXml(lineColor)}" stroke-width="2" opacity="${op}"/>`
      );
    } else {
      parts.push(
        `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6.8" fill="${bg}" stroke="${escapeXml(lineColor)}" stroke-width="2.6" stroke-dasharray="${dash}" opacity="${op}"/>`
      );
    }
  } else if (stop.isTerminal) {
    parts.push(
      `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="10.5" fill="${escapeXml(lineColor)}" stroke="${bg}" stroke-width="2.5"/>`,
      `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.2" fill="${bg}"/>`
    );
  } else if (isTransfer) {
    parts.push(
      `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9.5" fill="${bg}" stroke="${ringInk}" stroke-width="3"/>`,
      `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.8" fill="${bg}" stroke="${escapeXml(lineColor)}" stroke-width="2.2"/>`
    );
  } else {
    parts.push(
      `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6.8" fill="${bg}" stroke="${escapeXml(lineColor)}" stroke-width="3.2"/>`
    );
  }

  const weight = stop.isTerminal || isTransfer || isAnchorPreview ? 800 : 600;
  const stopBadges = stop.badges || [];
  const isDarkSignage = /^#0|^#1/i.test((bg || '').trim());
  const badgeSize = Math.max(12, Math.round(nameFontSize * 1.06));
  const badgeGap = 3.5;
  const visibleSubName = showSubNames && stop.subName ? stop.subName : '';
  const subFontSize = Math.max(9.5, Number((nameFontSize - 3.5).toFixed(1)));
  const labelOpacityAttr = isPending ? ` opacity="${isPlannedStop ? '0.82' : '0.92'}"` : '';

  if (labelPlacement === 'left' || labelPlacement === 'right') {
    const tx = labelPlacement === 'left' ? x - 18 : x + 18;
    const baseTy = isTransfer ? y - 9 : y;
    const ty = visibleSubName ? baseTy - 5.5 : baseTy;
    const anchor = labelPlacement === 'left' ? 'end' : 'start';
    parts.push(
      `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}" dominant-baseline="central" font-size="${nameFontSize}" font-weight="${weight}" fill="${textMain}"${labelOpacityAttr}>${escapeXml(stop.name)}</text>`
    );
    if (visibleSubName) {
      const subY = ty + nameFontSize * 0.96;
      parts.push(
        `<text x="${tx.toFixed(1)}" y="${subY.toFixed(1)}" text-anchor="${anchor}" dominant-baseline="central" font-size="${subFontSize}" font-weight="500" fill="${textSub}"${labelOpacityAttr}>${escapeXml(visibleSubName)}</text>`
      );
    }
    if (stopBadges.length > 0) {
      const nameW = estimateLabelWidth(stop.name, nameFontSize);
      const stripW = stopBadges.length * badgeSize + (stopBadges.length - 1) * badgeGap;
      const startX = labelPlacement === 'left' ? tx - nameW - 6 - stripW : tx + nameW + 6;
      parts.push(
        buildStationBadgesSvg(stopBadges, startX, ty - badgeSize / 2, badgeSize, badgeGap, {
          isDark: isDarkSignage
        })
      );
    }
    return parts;
  }

  const tx = x;
  const ty = labelPlacement === 'below' ? y + nameOffsetY : y - nameOffsetY;
  const angle = labelPlacement === 'below' ? Math.abs(nameAngleDeg) : nameAngleDeg;
  if (visibleSubName) {
    const mainLocalY = labelPlacement === 'below' ? 0 : -4;
    const subLocalY = labelPlacement === 'below' ? nameFontSize * 0.96 : subFontSize * 0.94;
    const inner: string[] = [
      `<text x="0" y="${mainLocalY.toFixed(1)}" text-anchor="start" dominant-baseline="central" font-size="${nameFontSize}" font-weight="${weight}" fill="${textMain}"${labelOpacityAttr}>${escapeXml(stop.name)}</text>`,
      `<text x="0" y="${subLocalY.toFixed(1)}" text-anchor="start" dominant-baseline="central" font-size="${subFontSize}" font-weight="500" fill="${textSub}"${labelOpacityAttr}>${escapeXml(visibleSubName)}</text>`
    ];
    if (stopBadges.length > 0) {
      const nameW = estimateLabelWidth(stop.name, nameFontSize);
      const angledBadgeGap = 5.5;
      inner.push(
        buildStationBadgesSvg(
          stopBadges,
          nameW + 7,
          mainLocalY - badgeSize / 2,
          badgeSize,
          angledBadgeGap,
          {
            isDark: isDarkSignage,
            counterRotateDeg: -angle
          }
        )
      );
    }
    parts.push(`<g transform="translate(${tx.toFixed(1)} ${ty.toFixed(1)}) rotate(${angle})">${inner.join('')}</g>`);
    return parts;
  }

  parts.push(
    `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" transform="rotate(${angle} ${tx.toFixed(1)} ${ty.toFixed(1)})" text-anchor="start" dominant-baseline="central" font-size="${nameFontSize}" font-weight="${weight}" fill="${textMain}"${labelOpacityAttr}>${escapeXml(stop.name)}</text>`
  );
  if (stopBadges.length > 0) {
    const nameW = estimateLabelWidth(stop.name, nameFontSize);
    const angledBadgeGap = 5.5;
    const badgeMarkup = buildStationBadgesSvg(
      stopBadges,
      nameW + 7,
      -badgeSize / 2,
      badgeSize,
      angledBadgeGap,
      {
        isDark: isDarkSignage,
        counterRotateDeg: -angle
      }
    );
    parts.push(
      `<g transform="translate(${tx.toFixed(1)} ${ty.toFixed(1)}) rotate(${angle})">${badgeMarkup}</g>`
    );
  }

  return parts;
}

/**
 * Render an authentic metro carriage strip map ('strip') or multi-row serpentine station poster ('poster') as standalone SVG.
 */
export function buildLineSignageSvg(
  model: LineSignageModel,
  options: BuildLineSignageSvgOptions = {}
): string {
  if (options.stylePreset && options.stylePreset !== 'standard') {
    return buildPsdSignageSvg(model, {
      stylePreset: options.stylePreset,
      theme: options.theme,
      mapName: options.mapName,
      language: options.language,
      showSubNames: options.showSubNames,
      currentStationId: options.currentStationId,
      direction: options.direction,
      doorCode: options.doorCode,
      stationCodePrefix: options.stationCodePrefix
    });
  }
  const layout: SignageLayoutMode = options.layout || 'strip';
  const theme: SignageTheme = options.theme || 'light';
  const isDark = theme === 'dark';
  const isEn = options.language === 'en-US';
  const showSubNames = options.showSubNames !== false;
  const hasVisibleSubNames =
    showSubNames &&
    (model.trunk.some((s) => Boolean(s.subName)) ||
      model.branches.some((b) => Boolean(b.anchorSubName) || b.stops.some((s) => Boolean(s.subName))));
  const lineColor = model.line.color || '#2563eb';
  const lineStyle = model.line.lineStyle || 'solid';
  const badgeInk = contrastInkForHex(lineColor);

  const bg = isDark ? '#0b1220' : '#ffffff';
  const headerBg = isDark ? '#111c30' : '#f8fafc';
  const border = isDark ? '#1e293b' : '#e2e8f0';
  const textMain = isDark ? '#f8fafc' : '#0f172a';
  const textSub = isDark ? '#94a3b8' : '#64748b';
  const ringInk = isDark ? '#f8fafc' : '#0f172a';
  const tickColor = isDark ? 'rgba(148,163,184,0.45)' : 'rgba(100,116,139,0.45)';
  const chipBg = isDark ? '#1e293b' : '#eef2f7';
  const chipInk = isDark ? '#cbd5e1' : '#334155';
  const fontStack =
    '"HarmonyOS Sans SC","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",Inter,-apple-system,sans-serif';

  const renderRailPath = (
    d: string,
    width = 10,
    includeDarkGlow = true,
    overrideStyle?: TrackRenderStyle
  ): string[] => {
    const effStyle: TrackRenderStyle = overrideStyle || lineStyle;
    // 针对国铁黑白纹与高铁双轨适当收窄基准线宽，使总轨宽与车站圆环比例和谐
    const effectiveBaseWidth =
      effStyle === 'hsr-double'
        ? width * 0.78
        : effStyle === 'rail-checkered'
          ? width * 0.84
          : width;
    const out: string[] = [];
    if (
      isDark &&
      includeDarkGlow &&
      effStyle !== 'planned-dashed' &&
      effStyle !== 'under-construction' &&
      effStyle !== 'tram-fine'
    ) {
      const glowCap = effStyle === 'rail-checkered' || effStyle === 'hsr-double' ? 'butt' : 'round';
      out.push(
        `<path d="${d}" fill="none" stroke="${escapeXml(lineColor)}" stroke-opacity="0.22" stroke-width="${(width * 2).toFixed(1)}" stroke-linecap="${glowCap}" stroke-linejoin="round"/>`
      );
    }
    out.push(
      ...buildTrackStyleSvgPaths(d, {
        color: lineColor,
        lineStyle: effStyle,
        baseWidth: effectiveBaseWidth,
        isDark,
        surfaceColor: bg,
        presetCasingWidth: 0
      })
    );
    return out;
  };

  const renderSegmentedHorizontalRail = (
    xs: number[],
    y: number,
    edgeStatuses: TrackRenderStyle[] | undefined,
    width = 10,
    includeDarkGlow = true
  ): string[] => {
    if (xs.length < 2) return [];
    const hopCount = xs.length - 1;
    const allUniform =
      !edgeStatuses ||
      edgeStatuses.length < hopCount ||
      edgeStatuses.slice(0, hopCount).every((st) => st === lineStyle);
    if (allUniform) {
      return renderRailPath(
        `M ${xs[0].toFixed(1)} ${y.toFixed(1)} L ${xs[xs.length - 1].toFixed(1)} ${y.toFixed(1)}`,
        width,
        includeDarkGlow
      );
    }
    const out: string[] = [];
    let runStart = 0;
    while (runStart < hopCount) {
      const style = edgeStatuses![runStart] || lineStyle;
      let runEnd = runStart + 1;
      while (runEnd < hopCount && (edgeStatuses![runEnd] || lineStyle) === style) {
        runEnd += 1;
      }
      out.push(
        ...renderRailPath(
          `M ${xs[runStart].toFixed(1)} ${y.toFixed(1)} L ${xs[runEnd].toFixed(1)} ${y.toFixed(1)}`,
          width,
          includeDarkGlow,
          style
        )
      );
      runStart = runEnd;
    }
    return out;
  };

  const firstStop = model.trunk[0];
  const lastStop = model.trunk[model.trunk.length - 1];
  const routeSubtitle = model.isLoop
    ? isEn
      ? `Loop Line · ${model.totalStations} stations`
      : `环线双向运营 · 共 ${model.totalStations} 站`
    : firstStop && lastStop && firstStop.stationId !== lastStop.stationId
      ? `${firstStop.name}  ⇄  ${lastStop.name}`
      : isEn
        ? `${model.totalStations} stations`
        : `共 ${model.totalStations} 站`;

  const statSummary = isEn
    ? `${model.totalStations} Stops · ${model.transferStationCount} Transfers${model.hasBranch ? ' · Branched' : ''}`
    : `${model.totalStations} 站 · ${model.transferStationCount} 换乘站${model.hasBranch ? ' · 含支线' : ''}`;

  const headerH = 92;
  const footerH = 38;
  const pillH = PILL_H;
  const pillGap = PILL_GAP;
  const pillFontSize = PILL_FONT_SIZE;
  const transferRowCount = (stop: SignageStop, maxShown: number): number => {
    if (stop.transfers.length === 0) return 0;
    return stop.transfers.length > maxShown ? maxShown + 1 : stop.transfers.length;
  };
  const maxTrunkXferRows = Math.max(0, ...model.trunk.map((s) => transferRowCount(s, 4)));
  const maxPosterXferRows = Math.max(0, ...model.trunk.map((s) => transferRowCount(s, 3)));
  const effectiveStopLen = (s: SignageStop) => {
    const primaryUnits = s.name.length + (s.badges?.length || 0) * 1.35;
    if (showSubNames && s.subName) {
      const subUnits = s.subName.length * 0.56;
      return Math.max(primaryUnits, subUnits);
    }
    return primaryUnits;
  };
  const maxNameLen = Math.max(
    4,
    ...model.trunk.map(effectiveStopLen),
    ...model.branches.flatMap((b) => b.stops.map(effectiveStopLen))
  );
  const labelHeadroom = Math.min(
    hasVisibleSubNames ? 174 : 156,
    Math.max(hasVisibleSubNames ? 96 : 82, Math.round(maxNameLen * 11.5 + (hasVisibleSubNames ? 42 : 32)))
  );
  const stripTransferFootroom =
    maxTrunkXferRows > 0 ? 22 + maxTrunkXferRows * (pillH + pillGap) + 14 : 34;
  const posterTransferFootroom =
    maxPosterXferRows > 0 ? 20 + maxPosterXferRows * (pillH + pillGap) + 14 : 34;

  const lineBadgeW = Math.max(66, Math.min(180, estimateLabelWidth(model.line.name, 16) + 28));

  const renderHeaderAndFooter = (width: number, height: number): { head: string[]; foot: string[] } => {
    const head: string[] = [
      `<rect width="${width}" height="${height}" rx="18" fill="${bg}" stroke="${border}" stroke-width="1.5"/>`,
      `<path d="M 18 0 H ${width - 18} Q ${width} 0 ${width} 18 V ${headerH} H 0 V 18 Q 0 0 18 0 Z" fill="${headerBg}"/>`,
      `<rect x="0" y="0" width="${width}" height="6" rx="3" fill="${escapeXml(lineColor)}"/>`,
      `<line x1="0" y1="${headerH}" x2="${width}" y2="${headerH}" stroke="${border}" stroke-width="1"/>`,
      // Line badge + title + direction
      `<rect x="36" y="25" width="${lineBadgeW}" height="40" rx="10" fill="${escapeXml(lineColor)}"/>`,
      `<text x="${(36 + lineBadgeW / 2).toFixed(1)}" y="45.5" text-anchor="middle" dominant-baseline="central" font-size="16" font-weight="800" fill="${badgeInk}">${escapeXml(model.line.name)}</text>`,
      `<text x="${36 + lineBadgeW + 18}" y="38" dominant-baseline="central" font-size="19" font-weight="800" fill="${textMain}">${escapeXml(routeSubtitle)}</text>`,
      `<text x="${36 + lineBadgeW + 18}" y="62" dominant-baseline="central" font-size="12.5" font-weight="500" fill="${textSub}">${escapeXml(statSummary)}</text>`
    ];

    let rightPillEdge = width - 36;
    if (model.isLoop) {
      const loopTag = isEn ? 'LOOP' : '环线';
      const loopW = 72;
      const loopX = rightPillEdge - loopW;
      head.push(
        `<rect x="${loopX}" y="32" width="${loopW}" height="28" rx="14" fill="${chipBg}" stroke="${escapeXml(lineColor)}" stroke-width="1.5"/>`,
        `<text x="${loopX + loopW / 2}" y="46.5" text-anchor="middle" dominant-baseline="central" font-size="12" font-weight="700" fill="${textMain}">↺ ${loopTag}</text>`
      );
      rightPillEdge = loopX - 10;
    }

    if (lineStyle !== 'solid') {
      const styleMeta = LINE_STROKE_STYLE_MAP[lineStyle];
      const styleLabel = isEn ? styleMeta.labelEn : styleMeta.labelZh;
      const labelW = Math.ceil(estimateLabelWidth(styleLabel, 11.5));
      const pillW = labelW + 46;
      const pillX = rightPillEdge - pillW;
      if (pillX > 36 + lineBadgeW + 220) {
        const swatchY = 46;
        const swatchD = `M ${(pillX + 12).toFixed(1)} ${swatchY} L ${(pillX + 34).toFixed(1)} ${swatchY}`;
        head.push(
          `<rect x="${pillX}" y="32" width="${pillW}" height="28" rx="14" fill="${chipBg}" stroke="${border}" stroke-width="1.2"/>`,
          ...buildTrackStyleSvgPaths(swatchD, {
            color: lineColor,
            lineStyle,
            baseWidth: 3.4,
            isDark,
            surfaceColor: chipBg,
            presetCasingWidth: 0
          }),
          `<text x="${pillX + 41}" y="46.5" dominant-baseline="central" font-size="11.5" font-weight="700" fill="${textMain}">${escapeXml(styleLabel)}</text>`
        );
        rightPillEdge = pillX - 10;
      }
    }

    if (lineStyle !== 'planned-dashed' && (model.hasUnderConstruction || model.hasPlanned)) {
      const statusItems: Array<{ style: TrackRenderStyle; label: string }> = [];
      if (model.hasUnderConstruction) {
        statusItems.push({
          style: 'under-construction',
          label: isEn ? 'Under Const.' : '含在建段'
        });
      }
      if (model.hasPlanned) {
        statusItems.push({
          style: 'planned-dashed',
          label: isEn ? 'Planned' : '含规划段'
        });
      }
      statusItems.forEach((item) => {
        const labelW = Math.ceil(estimateLabelWidth(item.label, 11));
        const pillW = labelW + 44;
        const pillX = rightPillEdge - pillW;
        if (pillX > 36 + lineBadgeW + 220) {
          const swatchY = 46;
          const swatchD = `M ${(pillX + 11).toFixed(1)} ${swatchY} L ${(pillX + 33).toFixed(1)} ${swatchY}`;
          head.push(
            `<rect x="${pillX}" y="32" width="${pillW}" height="28" rx="14" fill="${chipBg}" stroke="${border}" stroke-width="1.2"/>`,
            ...buildTrackStyleSvgPaths(swatchD, {
              color: lineColor,
              lineStyle: item.style,
              baseWidth: 3.4,
              isDark,
              surfaceColor: chipBg,
              presetCasingWidth: 0
            }),
            `<text x="${pillX + 39}" y="46.5" dominant-baseline="central" font-size="11" font-weight="700" fill="${textMain}">${escapeXml(item.label)}</text>`
          );
          rightPillEdge = pillX - 8;
        }
      });
    }

    const footY = height - footerH;
    const leftMeta = options.mapName
      ? `${options.mapName} · ${model.line.name}`
      : model.line.name;
    const rightBrand = isEn
      ? 'TransitCanvas · Station Signage'
      : 'TransitCanvas · 站台线路导视图';
    const foot: string[] = [
      `<line x1="28" y1="${footY}" x2="${width - 28}" y2="${footY}" stroke="${border}" stroke-width="1"/>`,
      `<text x="36" y="${footY + 21}" dominant-baseline="central" font-size="11.5" font-weight="600" fill="${textSub}">${escapeXml(leftMeta)}</text>`,
      `<text x="${width - 36}" y="${footY + 21}" text-anchor="end" dominant-baseline="central" font-size="11.5" font-weight="600" fill="${textSub}">${escapeXml(rightBrand)}</text>`
    ];

    return { head, foot };
  };

  if (model.totalStations === 0) {
    const width = 820;
    const height = 260;
    const { head, foot } = renderHeaderAndFooter(width, height);
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family='${fontStack}'>`,
      ...head,
      `<text x="${width / 2}" y="${headerH + (height - headerH - footerH) / 2}" text-anchor="middle" dominant-baseline="central" font-size="14" fill="${textSub}">${isEn ? 'No stations on this line yet.' : '该线路暂无站点，在画布中连线后即可生成导视图。'}</text>`,
      ...foot,
      `</svg>`
    ].join('\n');
  }

  // ==================== LAYOUT A: STRIP (Carriage horizontal strip map) ====================
  if (layout === 'strip') {
    const count = model.trunk.length;
    const bilingualBump = hasVisibleSubNames ? 12 : 0;
    const baseStepX = (count <= 10 ? 92 : count <= 18 ? 76 : count <= 30 ? 64 : 58) + bilingualBump;
    const firstStopHalfPill = Math.ceil(maxStopPillWidth(model.trunk[0], 4, pillFontSize) / 2);
    const padLeft = Math.max(72, firstStopHalfPill + 36);
    const trunkXs = computeElasticStopXs(
      model.trunk,
      padLeft,
      baseStepX,
      4,
      pillFontSize,
      PILL_MIN_HORIZONTAL_GAP
    );
    const x0 = trunkXs[0];
    const x1 = trunkXs[trunkXs.length - 1];
    const lastStopHalfPill = Math.ceil(
      maxStopPillWidth(model.trunk[count - 1], 4, pillFontSize) / 2
    );
    const lastStopNameW = Math.max(
      estimateLabelWidth(model.trunk[count - 1].name, count > 26 ? 12.5 : 13.5),
      showSubNames && model.trunk[count - 1].subName
        ? estimateLabelWidth(model.trunk[count - 1].subName!, 10)
        : 0
    );
    const padRight = Math.max(120, Math.round(lastStopNameW * 0.8 + 48), lastStopHalfPill + 44);

    // Compute branch layouts with elastic spacing and guaranteed headroom below trunk transfers
    let maxRightExtent = x1 + padRight;
    const branchLayouts: Array<{
      branch: SignageBranch;
      anchorX: number;
      bendX: number;
      startY: number;
      stopXs: number[];
    }> = [];

    const mainRailY = headerH + labelHeadroom + 26;
    const loopExtraH = model.isLoop ? 38 : 0;
    let cursorBottomY = mainRailY + stripTransferFootroom + loopExtraH;

    model.branches.forEach((branch) => {
      const anchorIdx = model.trunk.findIndex((s) => s.stationId === branch.anchorStationId);
      const anchorX = trunkXs[Math.max(0, anchorIdx)];
      const bendX = anchorX + 36;
      const bBaseStep = Math.min(baseStepX, 72);
      const bMaxNameLen = Math.max(3, ...branch.stops.map((s) => s.name.length));
      const bHeadroom = Math.min(96, Math.max(60, Math.round(bMaxNameLen * 9.5 + 22)));
      const bMaxXferRows = Math.max(0, ...branch.stops.map((s) => transferRowCount(s, 3)));
      const bFootroom = bMaxXferRows > 0 ? 18 + bMaxXferRows * (pillH + pillGap) + 14 : 28;
      const startY = cursorBottomY + bHeadroom + 10;
      const stopXs = computeElasticStopXs(
        branch.stops,
        bendX + 34,
        bBaseStep,
        3,
        pillFontSize,
        PILL_MIN_HORIZONTAL_GAP
      );
      const lastBranchStop = branch.stops[branch.stops.length - 1];
      const lastBranchX = stopXs[stopXs.length - 1] ?? bendX + 34;
      const lastBranchRight =
        lastBranchX +
        Math.max(
          96,
          Math.round(estimateLabelWidth(lastBranchStop?.name || '', 12.5) * 0.85 + 42),
          Math.ceil(maxStopPillWidth(lastBranchStop, 3, pillFontSize) / 2 + 36)
        );
      if (lastBranchRight > maxRightExtent) maxRightExtent = lastBranchRight;
      branchLayouts.push({ branch, anchorX, bendX, startY, stopXs });
      cursorBottomY = startY + bFootroom;
    });

    const width = Math.max(880, Math.round(maxRightExtent));
    const contentBottom =
      branchLayouts.length > 0 ? cursorBottomY + 10 : mainRailY + stripTransferFootroom + loopExtraH + 14;
    const height = Math.max(360, Math.round(contentBottom + footerH));

    const { head, foot } = renderHeaderAndFooter(width, height);
    const body: string[] = [];

    // Main horizontal rail (segmented automatically if mixed operating / under-construction / planned spans exist)
    body.push(...renderSegmentedHorizontalRail(trunkXs, mainRailY, model.trunkEdgeStatuses, 10, true));

    // Loop return bar underneath transfers
    if (model.isLoop && count >= 3) {
      const loopY = mainRailY + stripTransferFootroom + 14;
      const r = 18;
      body.push(
        `<path d="M ${x1.toFixed(1)} ${mainRailY} L ${(x1 + 26).toFixed(1)} ${mainRailY} Q ${(x1 + 26 + r).toFixed(1)} ${mainRailY} ${(x1 + 26 + r).toFixed(1)} ${mainRailY + r} L ${(x1 + 26 + r).toFixed(1)} ${loopY - r} Q ${(x1 + 26 + r).toFixed(1)} ${loopY} ${(x1 + 26).toFixed(1)} ${loopY} L ${(x0 - 26).toFixed(1)} ${loopY} Q ${(x0 - 26 - r).toFixed(1)} ${loopY} ${(x0 - 26 - r).toFixed(1)} ${loopY - r} L ${(x0 - 26 - r).toFixed(1)} ${mainRailY + r} Q ${(x0 - 26 - r).toFixed(1)} ${mainRailY} ${(x0 - 26).toFixed(1)} ${mainRailY} L ${x0.toFixed(1)} ${mainRailY}" fill="none" stroke="${escapeXml(lineColor)}" stroke-width="3.5" stroke-dasharray="8 6" opacity="0.65"/>`,
        `<rect x="${((x0 + x1) / 2 - 58).toFixed(1)}" y="${(loopY - 11).toFixed(1)}" width="116" height="22" rx="11" fill="${bg}" stroke="${escapeXml(lineColor)}" stroke-width="1.2"/>`,
        `<text x="${((x0 + x1) / 2).toFixed(1)}" y="${(loopY + 0.5).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="10.5" font-weight="700" fill="${textSub}">↺ ${isEn ? 'Loop return' : '环线首尾闭环'}</text>`
      );
    }

    // Branches (clean visual fork without cluttering caption text)
    branchLayouts.forEach(({ branch, anchorX, bendX, startY, stopXs }) => {
      const firstBranchX = stopXs[0] ?? bendX + 34;
      const elbowPreX = bendX - 8;
      const elbowPreY = startY - 14;
      const elbowPostX = Math.min(firstBranchX, bendX + 14);
      const elbowD = `M ${anchorX.toFixed(1)} ${mainRailY.toFixed(1)} L ${elbowPreX.toFixed(1)} ${elbowPreY.toFixed(1)} Q ${bendX.toFixed(1)} ${startY.toFixed(1)} ${elbowPostX.toFixed(1)} ${startY.toFixed(1)} L ${firstBranchX.toFixed(1)} ${startY.toFixed(1)}`;
      body.push(...renderRailPath(elbowD, 7.5, false, branch.edgeStatuses?.[0] || lineStyle));
      if (stopXs.length >= 2) {
        body.push(
          ...renderSegmentedHorizontalRail(
            stopXs,
            startY,
            branch.edgeStatuses ? branch.edgeStatuses.slice(1) : undefined,
            7.5,
            false
          )
        );
      }
      branch.stops.forEach((stop, sIdx) => {
        const sx = stopXs[sIdx];
        body.push(
          ...renderTransferPillsSvg({
            x: sx,
            railY: startY,
            transfers: stop.transfers,
            maxShown: 3,
            pillFontSize,
            pillH,
            pillGap,
            tickLen: 15,
            tickColor,
            moreBg: chipBg,
            moreInk: chipInk
          }),
          ...renderStopNodeSvg({
            x: sx,
            y: startY,
            stop,
            lineColor,
            bg,
            ringInk,
            textMain,
            textSub,
            showSubNames,
            nameFontSize: 12.5,
            nameAngleDeg: -38,
            nameOffsetY: 16
          })
        );
      });
    });

    // Trunk stops & transfers
    model.trunk.forEach((stop, idx) => {
      const sx = trunkXs[idx];
      body.push(
        ...renderTransferPillsSvg({
          x: sx,
          railY: mainRailY,
          transfers: stop.transfers,
          maxShown: 4,
          pillFontSize,
          pillH,
          pillGap,
          tickLen: 17,
          tickColor,
          moreBg: chipBg,
          moreInk: chipInk
        }),
        ...renderStopNodeSvg({
          x: sx,
          y: mainRailY,
          stop,
          lineColor,
          bg,
          ringInk,
          textMain,
          textSub,
          showSubNames,
          nameFontSize: count > 26 ? 12.5 : 13.5,
          nameAngleDeg: -42,
          nameOffsetY: 17
        })
      );
    });

    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family='${fontStack}'>`,
      ...head,
      ...body,
      ...foot,
      `</svg>`
    ].join('\n');
  }

  // ==================== LAYOUT B1: CLOSED LOOP POSTER (Adaptive stadium / 4-sided ring) ====================
  const count = model.trunk.length;
  if (model.isLoop && count >= 4) {
    const renderCenterEmblem = (cx: number, cy: number, maxCardW: number): string[] => {
      const emblemBadgeW = Math.max(76, Math.min(200, estimateLabelWidth(model.line.name, 15) + 32));
      const innerCardW = Math.min(310, Math.max(emblemBadgeW + 44, maxCardW));
      const cardH = 104;
      const cardX = cx - innerCardW / 2;
      const cardY = cy - cardH / 2;
      const dirLabel = isEn
        ? '↻ Clockwise  ·  ↺ Counter-CW'
        : '↻ 内环 (顺时针)  ·  ↺ 外环 (逆时针)';
      const compactDirLabel = isEn ? '↻ CW · ↺ CCW' : '↻ 内环 · ↺ 外环';
      const chosenDir =
        estimateLabelWidth(dirLabel, 11.5) <= innerCardW - 24 ? dirLabel : compactDirLabel;
      const metaLine = isEn
        ? `${model.totalStations} Stops Loop · ${model.transferStationCount} Transfers`
        : `${model.totalStations} 站闭环运行 · ${model.transferStationCount} 换乘站`;

      const parts: string[] = [];
      if (innerCardW >= 190) {
        parts.push(
          `<rect x="${cardX.toFixed(1)}" y="${cardY.toFixed(1)}" width="${innerCardW.toFixed(1)}" height="${cardH}" rx="16" fill="${headerBg}" stroke="${border}" stroke-width="1.2"/>`
        );
      }
      parts.push(
        `<rect x="${(cx - emblemBadgeW / 2).toFixed(1)}" y="${(cy - 36).toFixed(1)}" width="${emblemBadgeW.toFixed(1)}" height="30" rx="8" fill="${escapeXml(lineColor)}"/>`,
        `<text x="${cx.toFixed(1)}" y="${(cy - 20.5).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="14.5" font-weight="800" fill="${badgeInk}">${escapeXml(model.line.name)}</text>`,
        `<text x="${cx.toFixed(1)}" y="${(cy + 10).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="11.5" font-weight="700" fill="${textMain}">${escapeXml(chosenDir)}</text>`,
        `<text x="${cx.toFixed(1)}" y="${(cy + 32).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="11" font-weight="500" fill="${textSub}">${escapeXml(metaLine)}</text>`
      );
      return parts;
    };

    const renderChevron = (
      mx: number,
      my: number,
      dir: 'right' | 'left' | 'down' | 'up'
    ): string => {
      const backdrop =
        lineStyle !== 'solid'
          ? `<circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="7.5" fill="${escapeXml(lineColor)}" stroke="${bg}" stroke-width="1.5"/>`
          : '';
      if (dir === 'right') {
        return `${backdrop}<path d="M ${(mx - 4).toFixed(1)} ${(my - 4).toFixed(1)} L ${(mx + 4).toFixed(1)} ${my.toFixed(1)} L ${(mx - 4).toFixed(1)} ${(my + 4).toFixed(1)}" fill="none" stroke="${badgeInk}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>`;
      }
      if (dir === 'left') {
        return `${backdrop}<path d="M ${(mx + 4).toFixed(1)} ${(my - 4).toFixed(1)} L ${(mx - 4).toFixed(1)} ${my.toFixed(1)} L ${(mx + 4).toFixed(1)} ${(my + 4).toFixed(1)}" fill="none" stroke="${badgeInk}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>`;
      }
      if (dir === 'down') {
        return `${backdrop}<path d="M ${(mx - 4).toFixed(1)} ${(my - 4).toFixed(1)} L ${mx.toFixed(1)} ${(my + 4).toFixed(1)} L ${(mx + 4).toFixed(1)} ${(my - 4).toFixed(1)}" fill="none" stroke="${badgeInk}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>`;
      }
      return `${backdrop}<path d="M ${(mx - 4).toFixed(1)} ${(my + 4).toFixed(1)} L ${mx.toFixed(1)} ${(my - 4).toFixed(1)} L ${(mx + 4).toFixed(1)} ${(my + 4).toFixed(1)}" fill="none" stroke="${badgeInk}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>`;
    };

    if (count <= 16) {
      // ---- 2B: Closed 2-Row Stadium Ring (<= 16 stops) ----
      const topCount = Math.ceil(count / 2);
      const topStops = model.trunk.slice(0, topCount);
      const bottomStops = model.trunk.slice(topCount);
      const bottomCount = bottomStops.length;

      const baseStepX = topCount <= 6 ? 116 : 96;
      const stepX = computeSafeUniformStepX(
        [topStops, bottomStops],
        baseStepX,
        3,
        pillFontSize,
        PILL_MIN_HORIZONTAL_GAP
      );
      const innerSpanX = Math.max(1, topCount - 1) * stepX;

      const topMaxXferRows = Math.max(0, ...topStops.map((s) => transferRowCount(s, 3)));
      const bottomMaxXferRows = Math.max(0, ...bottomStops.map((s) => transferRowCount(s, 3)));
      const topInnerDepth = topMaxXferRows > 0 ? 16 + topMaxXferRows * (pillH + pillGap) + 14 : 24;
      const bottomInnerDepth =
        bottomMaxXferRows > 0 ? 16 + bottomMaxXferRows * (pillH + pillGap) + 14 : 24;
      const centerClearH = 132;
      const ringH = Math.max(216, topInnerDepth + bottomInnerDepth + centerClearH);

      const edgePillMax = Math.max(
        maxStopPillWidth(topStops[0], 3, pillFontSize),
        maxStopPillWidth(topStops[topCount - 1], 3, pillFontSize),
        maxStopPillWidth(bottomStops[0], 3, pillFontSize),
        maxStopPillWidth(bottomStops[bottomCount - 1], 3, pillFontSize)
      );
      const turnRadius = Math.min(ringH / 2, 74);
      const turnLead = Math.max(24, Math.ceil(edgePillMax / 2 + 12));
      const outerSafeMargin = 56;
      const padLeft = Math.ceil(turnLead + turnRadius + outerSafeMargin);
      const rightEdgeNameW = Math.max(
        estimateLabelWidth(topStops[topCount - 1].name, 13.5),
        estimateLabelWidth(bottomStops[0].name, 13.5)
      );
      const padRight = Math.max(padLeft, Math.ceil(rightEdgeNameW * 0.82 + 48));

      const rawWidth = padLeft + innerSpanX + padRight;
      const width = Math.max(960, Math.round(rawWidth));
      const extraW = width - rawWidth;
      const rowLeftX = padLeft + extraW / 2;
      const rowRightX = rowLeftX + innerSpanX;

      const topMaxNameLen = Math.max(3, ...topStops.map(effectiveStopLen));
      const bottomMaxNameLen = Math.max(3, ...bottomStops.map(effectiveStopLen));
      const topHeadroom = Math.min(
        hasVisibleSubNames ? 150 : 132,
        Math.max(hasVisibleSubNames ? 92 : 78, Math.round(topMaxNameLen * 11 + (hasVisibleSubNames ? 38 : 28)))
      );
      const bottomFootroom = Math.min(
        hasVisibleSubNames ? 150 : 132,
        Math.max(hasVisibleSubNames ? 92 : 78, Math.round(bottomMaxNameLen * 11 + (hasVisibleSubNames ? 38 : 28)))
      );

      const topY = headerH + topHeadroom + 20;
      const bottomY = topY + ringH;
      const height = Math.round(bottomY + bottomFootroom + footerH + 18);

      const cornerLeftX = rowLeftX - turnLead;
      const outerLeftX = cornerLeftX - turnRadius;
      const cornerRightX = rowRightX + turnLead;
      const outerRightX = cornerRightX + turnRadius;

      const ringPath = [
        `M ${cornerLeftX.toFixed(1)} ${topY.toFixed(1)}`,
        `L ${cornerRightX.toFixed(1)} ${topY.toFixed(1)}`,
        `A ${turnRadius.toFixed(1)} ${turnRadius.toFixed(1)} 0 0 1 ${outerRightX.toFixed(1)} ${(topY + turnRadius).toFixed(1)}`,
        `L ${outerRightX.toFixed(1)} ${(bottomY - turnRadius).toFixed(1)}`,
        `A ${turnRadius.toFixed(1)} ${turnRadius.toFixed(1)} 0 0 1 ${cornerRightX.toFixed(1)} ${bottomY.toFixed(1)}`,
        `L ${cornerLeftX.toFixed(1)} ${bottomY.toFixed(1)}`,
        `A ${turnRadius.toFixed(1)} ${turnRadius.toFixed(1)} 0 0 1 ${outerLeftX.toFixed(1)} ${(bottomY - turnRadius).toFixed(1)}`,
        `L ${outerLeftX.toFixed(1)} ${(topY + turnRadius).toFixed(1)}`,
        `A ${turnRadius.toFixed(1)} ${turnRadius.toFixed(1)} 0 0 1 ${cornerLeftX.toFixed(1)} ${topY.toFixed(1)}`,
        `Z`
      ].join(' ');

      const { head, foot } = renderHeaderAndFooter(width, height);
      const body: string[] = [];

      // Top stops (left -> right)
      const topCoords = topStops.map((stop, idx) => ({
        stop,
        x: topCount === 1 ? (rowLeftX + rowRightX) / 2 : rowLeftX + idx * stepX,
        y: topY
      }));
      // Bottom stops (clockwise: right -> left)
      const bottomStep = bottomCount > 1 ? innerSpanX / (bottomCount - 1) : 0;
      const bottomCoords = bottomStops.map((stop, idx) => ({
        stop,
        x: bottomCount === 1 ? (rowLeftX + rowRightX) / 2 : rowRightX - idx * bottomStep,
        y: bottomY
      }));

      const stadiumEdgeStyles = model.trunkEdgeStatuses || [];
      const stadiumAllUniform =
        stadiumEdgeStyles.length < count || stadiumEdgeStyles.every((st) => st === lineStyle);
      if (stadiumAllUniform) {
        body.push(...renderRailPath(ringPath, 10));
      } else {
        // Top spans
        for (let i = 0; i < topCoords.length - 1; i += 1) {
          body.push(
            ...renderRailPath(
              `M ${topCoords[i].x.toFixed(1)} ${topY.toFixed(1)} L ${topCoords[i + 1].x.toFixed(1)} ${topY.toFixed(1)}`,
              10,
              true,
              stadiumEdgeStyles[i] || lineStyle
            )
          );
        }
        // Right stadium arc connecting top last -> bottom first
        const rightTurnStyle = stadiumEdgeStyles[topCount - 1] || lineStyle;
        const rightArcD = [
          `M ${topCoords[topCoords.length - 1].x.toFixed(1)} ${topY.toFixed(1)}`,
          `L ${cornerRightX.toFixed(1)} ${topY.toFixed(1)}`,
          `A ${turnRadius.toFixed(1)} ${turnRadius.toFixed(1)} 0 0 1 ${outerRightX.toFixed(1)} ${(topY + turnRadius).toFixed(1)}`,
          `L ${outerRightX.toFixed(1)} ${(bottomY - turnRadius).toFixed(1)}`,
          `A ${turnRadius.toFixed(1)} ${turnRadius.toFixed(1)} 0 0 1 ${cornerRightX.toFixed(1)} ${bottomY.toFixed(1)}`,
          `L ${bottomCoords[0].x.toFixed(1)} ${bottomY.toFixed(1)}`
        ].join(' ');
        body.push(...renderRailPath(rightArcD, 10, true, rightTurnStyle));
        // Bottom spans (clockwise right -> left)
        for (let i = 0; i < bottomCoords.length - 1; i += 1) {
          body.push(
            ...renderRailPath(
              `M ${bottomCoords[i].x.toFixed(1)} ${bottomY.toFixed(1)} L ${bottomCoords[i + 1].x.toFixed(1)} ${bottomY.toFixed(1)}`,
              10,
              true,
              stadiumEdgeStyles[topCount + i] || lineStyle
            )
          );
        }
        // Left stadium arc connecting bottom last -> top first
        const leftTurnStyle = stadiumEdgeStyles[count - 1] || lineStyle;
        const leftArcD = [
          `M ${bottomCoords[bottomCoords.length - 1].x.toFixed(1)} ${bottomY.toFixed(1)}`,
          `L ${cornerLeftX.toFixed(1)} ${bottomY.toFixed(1)}`,
          `A ${turnRadius.toFixed(1)} ${turnRadius.toFixed(1)} 0 0 1 ${outerLeftX.toFixed(1)} ${(bottomY - turnRadius).toFixed(1)}`,
          `L ${outerLeftX.toFixed(1)} ${(topY + turnRadius).toFixed(1)}`,
          `A ${turnRadius.toFixed(1)} ${turnRadius.toFixed(1)} 0 0 1 ${cornerLeftX.toFixed(1)} ${topY.toFixed(1)}`,
          `L ${topCoords[0].x.toFixed(1)} ${topY.toFixed(1)}`
        ].join(' ');
        body.push(...renderRailPath(leftArcD, 10, true, leftTurnStyle));
      }

      // Center emblem
      const emblemCx = (outerLeftX + outerRightX) / 2;
      const emblemCy = (topY + topInnerDepth + (bottomY - bottomInnerDepth)) / 2;
      body.push(...renderCenterEmblem(emblemCx, emblemCy, outerRightX - outerLeftX - 96));

      // Directional chevrons on top & bottom rails
      if (topCoords.length >= 2) {
        const mid = Math.floor(topCoords.length / 2);
        body.push(renderChevron((topCoords[mid - 1].x + topCoords[mid].x) / 2, topY, 'right'));
      }
      if (bottomCoords.length >= 2) {
        const mid = Math.floor(bottomCoords.length / 2);
        body.push(
          renderChevron((bottomCoords[mid - 1].x + bottomCoords[mid].x) / 2, bottomY, 'left')
        );
      }

      topCoords.forEach(({ stop, x, y }) => {
        body.push(
          ...renderTransferPillsSvg({
            x,
            railY: y,
            transfers: stop.transfers,
            maxShown: 3,
            pillFontSize,
            pillH,
            pillGap,
            tickLen: 16,
            tickColor,
            moreBg: chipBg,
            moreInk: chipInk,
            direction: 'down'
          }),
          ...renderStopNodeSvg({
            x,
            y,
            stop,
            lineColor,
            bg,
            ringInk,
            textMain,
            textSub,
            showSubNames,
            nameFontSize: 13.5,
            nameAngleDeg: -38,
            nameOffsetY: 16,
            labelPlacement: 'above'
          })
        );
      });

      bottomCoords.forEach(({ stop, x, y }) => {
        body.push(
          ...renderTransferPillsSvg({
            x,
            railY: y,
            transfers: stop.transfers,
            maxShown: 3,
            pillFontSize,
            pillH,
            pillGap,
            tickLen: 16,
            tickColor,
            moreBg: chipBg,
            moreInk: chipInk,
            direction: 'up'
          }),
          ...renderStopNodeSvg({
            x,
            y,
            stop,
            lineColor,
            bg,
            ringInk,
            textMain,
            textSub,
            showSubNames,
            nameFontSize: 13.5,
            nameAngleDeg: 38,
            nameOffsetY: 16,
            labelPlacement: 'below'
          })
        );
      });

      return [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family='${fontStack}'>`,
        ...head,
        ...body,
        ...foot,
        `</svg>`
      ].join('\n');
    }

    // ---- 2A: Classic 4-Sided Rounded Rectangle Ring (> 16 stops, e.g. Yamanote 30 stops) ----
    const sideEach = Math.max(2, Math.min(10, Math.round(count * 0.17)));
    const horizTotal = count - sideEach * 2;
    const topCount = Math.ceil(horizTotal / 2);
    const bottomCount = horizTotal - topCount;

    const topStops = model.trunk.slice(0, topCount);
    const rightStops = model.trunk.slice(topCount, topCount + sideEach);
    const bottomStops = model.trunk.slice(topCount + sideEach, topCount + sideEach + bottomCount);
    const leftStops = model.trunk.slice(topCount + sideEach + bottomCount);

    const baseStepX = topCount <= 8 ? 104 : topCount <= 11 ? 92 : 84;
    const stepX = computeSafeUniformStepX(
      [topStops, bottomStops],
      baseStepX,
      3,
      pillFontSize,
      PILL_MIN_HORIZONTAL_GAP
    );
    const innerSpanX = Math.max(1, topCount - 1) * stepX;

    const edgeHorizPillMax = Math.max(
      maxStopPillWidth(topStops[0], 3, pillFontSize),
      maxStopPillWidth(topStops[topCount - 1], 3, pillFontSize),
      maxStopPillWidth(bottomStops[0], 3, pillFontSize),
      maxStopPillWidth(bottomStops[bottomCount - 1], 3, pillFontSize)
    );
    const cornerR = 44;
    const cornerPadX = Math.max(cornerR + 24, Math.ceil(edgeHorizPillMax / 2 + 24));
    const ringW = innerSpanX + 2 * cornerPadX;

    const measureSideOuterW = (stops: SignageStop[]): number => {
      let maxW = 92;
      for (const s of stops) {
        const nameW = estimateLabelWidth(s.name, 13.5);
        const subW = showSubNames && s.subName ? estimateLabelWidth(s.subName, 10) : 0;
        const pillsW = measureInlinePillsRowWidth(s.transfers, 3, pillFontSize, 5);
        maxW = Math.max(maxW, nameW, subW, pillsW);
      }
      return Math.ceil(maxW + 18 + 38);
    };
    const rawLeftOuterW = Math.max(144, measureSideOuterW(leftStops));
    const rightCornerLabelOverhang = Math.max(
      0,
      Math.ceil(
        Math.max(
          estimateLabelWidth(topStops[topCount - 1].name, 13.5),
          estimateLabelWidth(bottomStops[0].name, 13.5)
        ) *
          0.82 -
          cornerPadX +
          42
      )
    );
    const rawRightOuterW = Math.max(144, measureSideOuterW(rightStops), rightCornerLabelOverhang);
    const symmetrizeSides = Math.abs(rawLeftOuterW - rawRightOuterW) <= 56;
    const leftOuterW = symmetrizeSides ? Math.max(rawLeftOuterW, rawRightOuterW) : rawLeftOuterW;
    const rightOuterW = symmetrizeSides ? Math.max(rawLeftOuterW, rawRightOuterW) : rawRightOuterW;

    const rawWidth = leftOuterW + ringW + rightOuterW;
    const width = Math.max(1060, Math.round(rawWidth));
    const extraW = width - rawWidth;
    const leftX = leftOuterW + extraW / 2;
    const rightX = leftX + ringW;
    const innerLeftX = leftX + cornerPadX;
    const innerRightX = rightX - cornerPadX;

    const topMaxXferRows = Math.max(0, ...topStops.map((s) => transferRowCount(s, 3)));
    const bottomMaxXferRows = Math.max(0, ...bottomStops.map((s) => transferRowCount(s, 3)));
    const topInnerDepth = topMaxXferRows > 0 ? 16 + topMaxXferRows * (pillH + pillGap) + 14 : 24;
    const bottomInnerDepth =
      bottomMaxXferRows > 0 ? 16 + bottomMaxXferRows * (pillH + pillGap) + 14 : 24;
    const centerClearH = 140;
    const cornerPadY = Math.max(cornerR + 26, 70);
    const minSideStepY = 66;
    const sideRequiredH = 2 * cornerPadY + Math.max(1, sideEach - 1) * minSideStepY;
    const interiorRequiredH = topInnerDepth + bottomInnerDepth + centerClearH;
    const ringH = Math.max(sideRequiredH, interiorRequiredH);

    const topMaxNameLen = Math.max(3, ...topStops.map(effectiveStopLen));
    const bottomMaxNameLen = Math.max(3, ...bottomStops.map(effectiveStopLen));
    const topHeadroom = Math.min(
      hasVisibleSubNames ? 150 : 132,
      Math.max(hasVisibleSubNames ? 92 : 78, Math.round(topMaxNameLen * 11 + (hasVisibleSubNames ? 38 : 28)))
    );
    const bottomFootroom = Math.min(
      hasVisibleSubNames ? 150 : 132,
      Math.max(hasVisibleSubNames ? 92 : 78, Math.round(bottomMaxNameLen * 11 + (hasVisibleSubNames ? 38 : 28)))
    );

    const topY = headerH + topHeadroom + 20;
    const bottomY = topY + ringH;
    const height = Math.round(bottomY + bottomFootroom + footerH + 18);

    const ringPath = [
      `M ${(leftX + cornerR).toFixed(1)} ${topY.toFixed(1)}`,
      `L ${(rightX - cornerR).toFixed(1)} ${topY.toFixed(1)}`,
      `A ${cornerR} ${cornerR} 0 0 1 ${rightX.toFixed(1)} ${(topY + cornerR).toFixed(1)}`,
      `L ${rightX.toFixed(1)} ${(bottomY - cornerR).toFixed(1)}`,
      `A ${cornerR} ${cornerR} 0 0 1 ${(rightX - cornerR).toFixed(1)} ${bottomY.toFixed(1)}`,
      `L ${(leftX + cornerR).toFixed(1)} ${bottomY.toFixed(1)}`,
      `A ${cornerR} ${cornerR} 0 0 1 ${leftX.toFixed(1)} ${(bottomY - cornerR).toFixed(1)}`,
      `L ${leftX.toFixed(1)} ${(topY + cornerR).toFixed(1)}`,
      `A ${cornerR} ${cornerR} 0 0 1 ${(leftX + cornerR).toFixed(1)} ${topY.toFixed(1)}`,
      `Z`
    ].join(' ');

    const { head, foot } = renderHeaderAndFooter(width, height);
    const body: string[] = [];

    // Coordinates along all 4 sides in clockwise order
    const topCoords = topStops.map((stop, idx) => ({
      stop,
      x: topCount === 1 ? (innerLeftX + innerRightX) / 2 : innerLeftX + idx * stepX,
      y: topY
    }));
    const bottomStep = bottomCount > 1 ? innerSpanX / (bottomCount - 1) : 0;
    const bottomCoords = bottomStops.map((stop, idx) => ({
      stop,
      x: bottomCount === 1 ? (innerLeftX + innerRightX) / 2 : innerRightX - idx * bottomStep,
      y: bottomY
    }));

    const sideSpanY = ringH - 2 * cornerPadY;
    const rightStepY = rightStops.length > 1 ? sideSpanY / (rightStops.length - 1) : 0;
    const rightCoords = rightStops.map((stop, idx) => ({
      stop,
      x: rightX,
      y:
        rightStops.length === 1
          ? (topY + bottomY) / 2
          : topY + cornerPadY + idx * rightStepY
    }));
    const leftStepY = leftStops.length > 1 ? sideSpanY / (leftStops.length - 1) : 0;
    const leftCoords = leftStops.map((stop, idx) => ({
      stop,
      x: leftX,
      y:
        leftStops.length === 1
          ? (topY + bottomY) / 2
          : bottomY - cornerPadY - idx * leftStepY
    }));

    const ringEdgeStyles = model.trunkEdgeStatuses || [];
    const ringAllUniform =
      ringEdgeStyles.length < count || ringEdgeStyles.every((st) => st === lineStyle);
    if (ringAllUniform) {
      body.push(...renderRailPath(ringPath, 10));
    } else {
      let hopIdx = 0;
      for (let i = 0; i < topCoords.length - 1; i += 1, hopIdx += 1) {
        body.push(
          ...renderRailPath(
            `M ${topCoords[i].x.toFixed(1)} ${topY.toFixed(1)} L ${topCoords[i + 1].x.toFixed(1)} ${topY.toFixed(1)}`,
            10,
            true,
            ringEdgeStyles[hopIdx] || lineStyle
          )
        );
      }
      // Top-right corner
      body.push(
        ...renderRailPath(
          `M ${topCoords[topCoords.length - 1].x.toFixed(1)} ${topY.toFixed(1)} L ${(rightX - cornerR).toFixed(1)} ${topY.toFixed(1)} A ${cornerR} ${cornerR} 0 0 1 ${rightX.toFixed(1)} ${(topY + cornerR).toFixed(1)} L ${rightX.toFixed(1)} ${rightCoords[0].y.toFixed(1)}`,
          10,
          true,
          ringEdgeStyles[hopIdx] || lineStyle
        )
      );
      hopIdx += 1;
      for (let i = 0; i < rightCoords.length - 1; i += 1, hopIdx += 1) {
        body.push(
          ...renderRailPath(
            `M ${rightX.toFixed(1)} ${rightCoords[i].y.toFixed(1)} L ${rightX.toFixed(1)} ${rightCoords[i + 1].y.toFixed(1)}`,
            10,
            true,
            ringEdgeStyles[hopIdx] || lineStyle
          )
        );
      }
      // Bottom-right corner
      body.push(
        ...renderRailPath(
          `M ${rightX.toFixed(1)} ${rightCoords[rightCoords.length - 1].y.toFixed(1)} L ${rightX.toFixed(1)} ${(bottomY - cornerR).toFixed(1)} A ${cornerR} ${cornerR} 0 0 1 ${(rightX - cornerR).toFixed(1)} ${bottomY.toFixed(1)} L ${bottomCoords[0].x.toFixed(1)} ${bottomY.toFixed(1)}`,
          10,
          true,
          ringEdgeStyles[hopIdx] || lineStyle
        )
      );
      hopIdx += 1;
      for (let i = 0; i < bottomCoords.length - 1; i += 1, hopIdx += 1) {
        body.push(
          ...renderRailPath(
            `M ${bottomCoords[i].x.toFixed(1)} ${bottomY.toFixed(1)} L ${bottomCoords[i + 1].x.toFixed(1)} ${bottomY.toFixed(1)}`,
            10,
            true,
            ringEdgeStyles[hopIdx] || lineStyle
          )
        );
      }
      // Bottom-left corner
      body.push(
        ...renderRailPath(
          `M ${bottomCoords[bottomCoords.length - 1].x.toFixed(1)} ${bottomY.toFixed(1)} L ${(leftX + cornerR).toFixed(1)} ${bottomY.toFixed(1)} A ${cornerR} ${cornerR} 0 0 1 ${leftX.toFixed(1)} ${(bottomY - cornerR).toFixed(1)} L ${leftX.toFixed(1)} ${leftCoords[0].y.toFixed(1)}`,
          10,
          true,
          ringEdgeStyles[hopIdx] || lineStyle
        )
      );
      hopIdx += 1;
      for (let i = 0; i < leftCoords.length - 1; i += 1, hopIdx += 1) {
        body.push(
          ...renderRailPath(
            `M ${leftX.toFixed(1)} ${leftCoords[i].y.toFixed(1)} L ${leftX.toFixed(1)} ${leftCoords[i + 1].y.toFixed(1)}`,
            10,
            true,
            ringEdgeStyles[hopIdx] || lineStyle
          )
        );
      }
      // Top-left corner
      body.push(
        ...renderRailPath(
          `M ${leftX.toFixed(1)} ${leftCoords[leftCoords.length - 1].y.toFixed(1)} L ${leftX.toFixed(1)} ${(topY + cornerR).toFixed(1)} A ${cornerR} ${cornerR} 0 0 1 ${(leftX + cornerR).toFixed(1)} ${topY.toFixed(1)} L ${topCoords[0].x.toFixed(1)} ${topY.toFixed(1)}`,
          10,
          true,
          ringEdgeStyles[hopIdx] || lineStyle
        )
      );
    }

    // Center emblem positioned cleanly in the open interior hall
    const emblemCx = (leftX + rightX) / 2;
    const emblemCy = (topY + topInnerDepth + (bottomY - bottomInnerDepth)) / 2;
    body.push(...renderCenterEmblem(emblemCx, emblemCy, ringW - 112));

    // Subtle clockwise flow chevrons on all 4 rails
    if (topCoords.length >= 2) {
      const mid = Math.floor(topCoords.length / 2);
      body.push(renderChevron((topCoords[mid - 1].x + topCoords[mid].x) / 2, topY, 'right'));
    }
    if (rightCoords.length >= 2) {
      const mid = Math.floor(rightCoords.length / 2);
      body.push(renderChevron(rightX, (rightCoords[mid - 1].y + rightCoords[mid].y) / 2, 'down'));
    }
    if (bottomCoords.length >= 2) {
      const mid = Math.floor(bottomCoords.length / 2);
      body.push(
        renderChevron((bottomCoords[mid - 1].x + bottomCoords[mid].x) / 2, bottomY, 'left')
      );
    }
    if (leftCoords.length >= 2) {
      const mid = Math.floor(leftCoords.length / 2);
      body.push(renderChevron(leftX, (leftCoords[mid - 1].y + leftCoords[mid].y) / 2, 'up'));
    }

    // Render top edge stops (names above outward, transfers downward inward)
    topCoords.forEach(({ stop, x, y }) => {
      body.push(
        ...renderTransferPillsSvg({
          x,
          railY: y,
          transfers: stop.transfers,
          maxShown: 3,
          pillFontSize,
          pillH,
          pillGap,
          tickLen: 16,
          tickColor,
          moreBg: chipBg,
          moreInk: chipInk,
          direction: 'down'
        }),
        ...renderStopNodeSvg({
          x,
          y,
          stop,
          lineColor,
          bg,
          ringInk,
          textMain,
          textSub,
          showSubNames,
          nameFontSize: 13.5,
          nameAngleDeg: -38,
          nameOffsetY: 16,
          labelPlacement: 'above'
        })
      );
    });

    // Render bottom edge stops (names below outward, transfers upward inward)
    bottomCoords.forEach(({ stop, x, y }) => {
      body.push(
        ...renderTransferPillsSvg({
          x,
          railY: y,
          transfers: stop.transfers,
          maxShown: 3,
          pillFontSize,
          pillH,
          pillGap,
          tickLen: 16,
          tickColor,
          moreBg: chipBg,
          moreInk: chipInk,
          direction: 'up'
        }),
        ...renderStopNodeSvg({
          x,
          y,
          stop,
          lineColor,
          bg,
          ringInk,
          textMain,
          textSub,
          showSubNames,
          nameFontSize: 13.5,
          nameAngleDeg: 38,
          nameOffsetY: 16,
          labelPlacement: 'below'
        })
      );
    });

    // Render right vertical edge stops (name + inline pills outward to the right)
    rightCoords.forEach(({ stop, x, y }) => {
      body.push(
        ...renderInlineTransferPillsSvg({
          anchorX: x + 18,
          y: y + 2,
          side: 'right',
          transfers: stop.transfers,
          maxShown: 3,
          pillFontSize,
          pillH,
          hGap: 5,
          moreBg: chipBg,
          moreInk: chipInk
        }),
        ...renderStopNodeSvg({
          x,
          y,
          stop,
          lineColor,
          bg,
          ringInk,
          textMain,
          textSub,
          showSubNames,
          nameFontSize: 13.5,
          nameAngleDeg: 0,
          nameOffsetY: 0,
          labelPlacement: 'right'
        })
      );
    });

    // Render left vertical edge stops (name + inline pills outward to the left)
    leftCoords.forEach(({ stop, x, y }) => {
      body.push(
        ...renderInlineTransferPillsSvg({
          anchorX: x - 18,
          y: y + 2,
          side: 'left',
          transfers: stop.transfers,
          maxShown: 3,
          pillFontSize,
          pillH,
          hGap: 5,
          moreBg: chipBg,
          moreInk: chipInk
        }),
        ...renderStopNodeSvg({
          x,
          y,
          stop,
          lineColor,
          bg,
          ringInk,
          textMain,
          textSub,
          showSubNames,
          nameFontSize: 13.5,
          nameAngleDeg: 0,
          nameOffsetY: 0,
          labelPlacement: 'left'
        })
      );
    });

    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family='${fontStack}'>`,
      ...head,
      ...body,
      ...foot,
      `</svg>`
    ].join('\n');
  }

  // ==================== LAYOUT B2: SERPENTINE POSTER (Non-loop multi-row station poster) ====================
  const chunkRows = (items: SignageStop[], cols: number): SignageStop[][] => {
    const out: SignageStop[][] = [];
    for (let i = 0; i < items.length; i += cols) {
      out.push(items.slice(i, i + cols));
    }
    return out;
  };

  let perRow =
    count <= 10
      ? count
      : count <= 22
        ? Math.ceil(count / 2)
        : count <= 36
          ? Math.ceil(count / 3)
          : Math.ceil(count / Math.ceil(count / 12));
  let rows = chunkRows(model.trunk, perRow);
  let maxCols = Math.max(2, ...rows.map((r) => r.length));
  let baseStepX = maxCols <= 8 ? 108 : maxCols <= 11 ? 92 : 82;
  let stepX = computeSafeUniformStepX(rows, baseStepX, 3, pillFontSize, PILL_MIN_HORIZONTAL_GAP);

  // If dense adjacent transfers push a row overly wide, wrap onto one extra row for crisp proportions
  while ((maxCols - 1) * stepX > 1060 && perRow > 7) {
    const nextRowCount = rows.length + 1;
    perRow = Math.ceil(count / nextRowCount);
    rows = chunkRows(model.trunk, perRow);
    maxCols = Math.max(2, ...rows.map((r) => r.length));
    baseStepX = maxCols <= 8 ? 108 : maxCols <= 11 ? 92 : 82;
    stepX = computeSafeUniformStepX(rows, baseStepX, 3, pillFontSize, PILL_MIN_HORIZONTAL_GAP);
  }

  const rowBlockH = Math.max(176, labelHeadroom + posterTransferFootroom + 26);
  const turnRadius = Math.min(rowBlockH / 2, 68);
  const turnLead = 18;
  const outerSafeMargin = 52;
  const hasRightTurn = rows.length >= 2;
  const hasLeftTurn = rows.length >= 3;

  const leftColStops = rows.map((row, rIdx) => (rIdx % 2 === 1 ? row[row.length - 1] : row[0]));
  const rightColStops = rows.map((row, rIdx) => (rIdx % 2 === 1 ? row[0] : row[row.length - 1]));
  const maxLeftColPillHalf = Math.max(
    0,
    ...leftColStops.map((s) => Math.ceil(maxStopPillWidth(s, 3, pillFontSize) / 2))
  );
  const maxRightColPillHalf = Math.max(
    0,
    ...rightColStops.map((s) => Math.ceil(maxStopPillWidth(s, 3, pillFontSize) / 2))
  );
  const maxRightColNameOverhang = Math.max(
    0,
    ...rightColStops.map((s) => Math.round(estimateLabelWidth(s.name, 13.5) * 0.82 + 36))
  );

  const padLeft = hasLeftTurn
    ? Math.max(Math.ceil(turnLead + turnRadius + outerSafeMargin), maxLeftColPillHalf + 44)
    : Math.max(92, maxLeftColPillHalf + 44);
  const padRight = hasRightTurn
    ? Math.max(
        Math.ceil(turnLead + turnRadius + outerSafeMargin),
        maxRightColNameOverhang,
        maxRightColPillHalf + 44
      )
    : Math.max(92, maxRightColNameOverhang, maxRightColPillHalf + 44);

  const contentSpan = (maxCols - 1) * stepX;
  const rawWidth = padLeft + contentSpan + padRight;

  // Precompute poster branch metrics so both width and height fit every branch stop & pill cleanly
  const posterBranches: Array<{
    branch: SignageBranch;
    anchorPreview: SignageStop;
    headroom: number;
    footroom: number;
    relXs: number[];
    rightExtent: number;
  }> = model.branches.map((branch) => {
    const anchorPreview: SignageStop = {
      stationId: branch.anchorStationId,
      name: branch.anchorStationName,
      ...(branch.anchorSubName ? { subName: branch.anchorSubName } : {}),
      seq: 0,
      isTerminal: false,
      transfers: [],
      badges: []
    };
    const chain = [anchorPreview, ...branch.stops];
    const bBaseStep = Math.min(stepX, 82);
    const relXs = computeElasticStopXs(
      chain,
      0,
      bBaseStep,
      3,
      pillFontSize,
      PILL_MIN_HORIZONTAL_GAP
    );
    const bMaxNameLen = Math.max(3, ...chain.map((s) => s.name.length));
    const headroom = Math.min(104, Math.max(66, Math.round(bMaxNameLen * 10 + 24)));
    const bMaxXferRows = Math.max(0, ...branch.stops.map((s) => transferRowCount(s, 3)));
    const footroom = bMaxXferRows > 0 ? 18 + bMaxXferRows * (pillH + pillGap) + 14 : 28;
    const lastStop = branch.stops[branch.stops.length - 1] || anchorPreview;
    const rightExtent =
      (relXs[relXs.length - 1] ?? 0) +
      Math.max(
        96,
        Math.round(estimateLabelWidth(lastStop.name, 12.5) * 0.85 + 42),
        Math.ceil(maxStopPillWidth(lastStop, 3, pillFontSize) / 2 + 38)
      );
    return { branch, anchorPreview, headroom, footroom, relXs, rightExtent };
  });

  const maxBranchNeededWidth =
    posterBranches.length > 0
      ? Math.max(...posterBranches.map((b) => padLeft + 18 + b.rightExtent))
      : 0;
  const width = Math.max(980, Math.round(Math.max(rawWidth, maxBranchNeededWidth)));
  const extraW = width - rawWidth;
  const rowLeftX = padLeft + extraW / 2;
  const rowRightX = rowLeftX + contentSpan;

  const firstRailY = headerH + labelHeadroom + 22;
  const lastRailY = firstRailY + (rows.length - 1) * rowBlockH;

  let totalBranchSectionH = 0;
  posterBranches.forEach((pb, idx) => {
    totalBranchSectionH += (idx === 0 ? 28 : 20) + pb.headroom + pb.footroom;
  });
  const height = Math.round(
    lastRailY + posterTransferFootroom + totalBranchSectionH + footerH + 18
  );

  const { head, foot } = renderHeaderAndFooter(width, height);
  const body: string[] = [];

  // Compute exact (x, y) for every stop in serpentine order
  const rowCoords: Array<Array<{ stop: SignageStop; x: number; y: number }>> = rows.map((row, rIdx) => {
    const reversed = rIdx % 2 === 1;
    const ry = firstRailY + rIdx * rowBlockH;
    return row.map((stop, cIdx) => {
      const col = reversed ? maxCols - 1 - cIdx : cIdx;
      return { stop, x: rowLeftX + col * stepX, y: ry };
    });
  });

  // Build continuous serpentine SVG rail path (or per-span segments when mixed operating / under-construction / planned exist)
  const serpEdgeStyles = model.trunkEdgeStatuses || [];
  const serpAllUniform =
    serpEdgeStyles.length < Math.max(0, count - 1) ||
    serpEdgeStyles.slice(0, Math.max(0, count - 1)).every((st) => st === lineStyle);

  if (serpAllUniform) {
    const railCommands: string[] = [];
    rowCoords.forEach((row, rIdx) => {
      const start = row[0];
      const end = row[row.length - 1];
      if (rIdx === 0) {
        railCommands.push(`M ${start.x.toFixed(1)} ${start.y.toFixed(1)}`);
      }
      railCommands.push(`L ${end.x.toFixed(1)} ${end.y.toFixed(1)}`);
      if (rIdx < rowCoords.length - 1) {
        const nextStart = rowCoords[rIdx + 1][0];
        const goingRight = rIdx % 2 === 0;
        const cornerStartX = goingRight ? rowRightX + turnLead : rowLeftX - turnLead;
        const outerX = goingRight ? cornerStartX + turnRadius : cornerStartX - turnRadius;
        const sweep = goingRight ? 1 : 0;
        railCommands.push(
          `L ${cornerStartX.toFixed(1)} ${end.y.toFixed(1)}`,
          `A ${turnRadius.toFixed(1)} ${turnRadius.toFixed(1)} 0 0 ${sweep} ${outerX.toFixed(1)} ${(end.y + turnRadius).toFixed(1)}`,
          `L ${outerX.toFixed(1)} ${(nextStart.y - turnRadius).toFixed(1)}`,
          `A ${turnRadius.toFixed(1)} ${turnRadius.toFixed(1)} 0 0 ${sweep} ${cornerStartX.toFixed(1)} ${nextStart.y.toFixed(1)}`,
          `L ${nextStart.x.toFixed(1)} ${nextStart.y.toFixed(1)}`
        );
      }
    });
    const railPath = railCommands.join(' ');
    body.push(...renderRailPath(railPath, 10));
  } else {
    let globalStopIdx = 0;
    rowCoords.forEach((row, rIdx) => {
      const rowXs = row.map((item) => item.x);
      const rowHopStyles = serpEdgeStyles.slice(globalStopIdx, globalStopIdx + Math.max(0, row.length - 1));
      body.push(...renderSegmentedHorizontalRail(rowXs, row[0].y, rowHopStyles, 10, true));
      if (rIdx < rowCoords.length - 1) {
        const end = row[row.length - 1];
        const nextStart = rowCoords[rIdx + 1][0];
        const goingRight = rIdx % 2 === 0;
        const cornerStartX = goingRight ? rowRightX + turnLead : rowLeftX - turnLead;
        const outerX = goingRight ? cornerStartX + turnRadius : cornerStartX - turnRadius;
        const sweep = goingRight ? 1 : 0;
        const turnStyle = serpEdgeStyles[globalStopIdx + row.length - 1] || lineStyle;
        const turnD = [
          `M ${end.x.toFixed(1)} ${end.y.toFixed(1)}`,
          `L ${cornerStartX.toFixed(1)} ${end.y.toFixed(1)}`,
          `A ${turnRadius.toFixed(1)} ${turnRadius.toFixed(1)} 0 0 ${sweep} ${outerX.toFixed(1)} ${(end.y + turnRadius).toFixed(1)}`,
          `L ${outerX.toFixed(1)} ${(nextStart.y - turnRadius).toFixed(1)}`,
          `A ${turnRadius.toFixed(1)} ${turnRadius.toFixed(1)} 0 0 ${sweep} ${cornerStartX.toFixed(1)} ${nextStart.y.toFixed(1)}`,
          `L ${nextStart.x.toFixed(1)} ${nextStart.y.toFixed(1)}`
        ].join(' ');
        body.push(...renderRailPath(turnD, 10, true, turnStyle));
      }
      globalStopIdx += row.length;
    });
  }

  // Subtle flow direction arrows along serpentine rows when multi-row
  if (rows.length > 1) {
    rowCoords.forEach((row, rIdx) => {
      if (row.length < 2) return;
      const goingRight = rIdx % 2 === 0;
      const midIdx = Math.floor(row.length / 2);
      const a = row[midIdx - 1];
      const b = row[midIdx];
      const mx = (a.x + b.x) / 2;
      const my = a.y;
      const dir = goingRight ? 1 : -1;
      if (lineStyle !== 'solid') {
        body.push(
          `<circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="7.5" fill="${escapeXml(lineColor)}" stroke="${bg}" stroke-width="1.5"/>`
        );
      }
      body.push(
        `<path d="M ${(mx - 4 * dir).toFixed(1)} ${(my - 4).toFixed(1)} L ${(mx + 4 * dir).toFixed(1)} ${my.toFixed(1)} L ${(mx - 4 * dir).toFixed(1)} ${(my + 4).toFixed(1)}" fill="none" stroke="${badgeInk}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.88"/>`
      );
    });
  }

  // Render all serpentine stops & transfer pills
  rowCoords.forEach((row) => {
    row.forEach(({ stop, x, y }) => {
      body.push(
        ...renderTransferPillsSvg({
          x,
          railY: y,
          transfers: stop.transfers,
          maxShown: 3,
          pillFontSize,
          pillH,
          pillGap,
          tickLen: 16,
          tickColor,
          moreBg: chipBg,
          moreInk: chipInk
        }),
        ...renderStopNodeSvg({
          x,
          y,
          stop,
          lineColor,
          bg,
          ringInk,
          textMain,
          textSub,
          showSubNames,
          nameFontSize: 13.5,
          nameAngleDeg: -38,
          nameOffsetY: 16
        })
      );
    });
  });

  // Render branches cleanly at the bottom of poster with visual anchor node (no redundant text caption)
  if (posterBranches.length > 0) {
    let cursorY = lastRailY + posterTransferFootroom;
    posterBranches.forEach((pb, bIdx) => {
      const dividerY = cursorY + (bIdx === 0 ? 12 : 8);
      const by = dividerY + pb.headroom + 10;
      const bx0 = rowLeftX + 18;
      const branchChainXs = pb.relXs.map((rx) => bx0 + rx);
      body.push(
        `<line x1="36" y1="${dividerY.toFixed(1)}" x2="${width - 36}" y2="${dividerY.toFixed(1)}" stroke="${border}" stroke-dasharray="4 4"/>`,
        `<path d="M ${(bx0 - 20).toFixed(1)} ${(by - 20).toFixed(1)} L ${bx0.toFixed(1)} ${by.toFixed(1)}" fill="none" stroke="${escapeXml(lineColor)}" stroke-width="4" stroke-dasharray="4 4" stroke-linecap="round" opacity="0.55"/>`,
        ...renderSegmentedHorizontalRail(branchChainXs, by, pb.branch.edgeStatuses, 8, false),
        ...renderStopNodeSvg({
          x: bx0,
          y: by,
          stop: pb.anchorPreview,
          lineColor,
          bg,
          ringInk,
          textMain,
          textSub,
          showSubNames,
          nameFontSize: 12.5,
          nameAngleDeg: -36,
          nameOffsetY: 16,
          isAnchorPreview: true
        })
      );
      pb.branch.stops.forEach((stop, idx) => {
        const sx = bx0 + pb.relXs[idx + 1];
        body.push(
          ...renderTransferPillsSvg({
            x: sx,
            railY: by,
            transfers: stop.transfers,
            maxShown: 3,
            pillFontSize,
            pillH,
            pillGap,
            tickLen: 15,
            tickColor,
            moreBg: chipBg,
            moreInk: chipInk
          }),
          ...renderStopNodeSvg({
            x: sx,
            y: by,
            stop,
            lineColor,
            bg,
            ringInk,
            textMain,
            textSub,
            showSubNames,
            nameFontSize: 12.5,
            nameAngleDeg: -36,
            nameOffsetY: 16
          })
        );
      });
      cursorY = by + pb.footroom;
    });
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family='${fontStack}'>`,
    ...head,
    ...body,
    ...foot,
    `</svg>`
  ].join('\n');
}

/**
 * Rasterize a signage SVG string into a crisp high-DPI PNG Blob (capped safely for ultra-wide strip maps).
 */
export function rasterizeSignageSvgToPngBlob(svgContent: string, requestedScale = 2.5): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const matchW = svgContent.match(/width="(\d+(?:\.\d+)?)"/);
    const matchH = svgContent.match(/height="(\d+(?:\.\d+)?)"/);
    const w = matchW ? Number(matchW[1]) : 1200;
    const h = matchH ? Number(matchH[1]) : 420;

    // Guard against browser max canvas pixel limits (~16384px) on ultra-long strip maps
    const maxScaleByDim = Math.min(14000 / Math.max(1, w), 14000 / Math.max(1, h));
    const scale = Math.max(1, Math.min(requestedScale, maxScaleByDim));

    const svgBlob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error('无法创建导出画布'));
          return;
        }
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        canvas.toBlob((pngBlob) => {
          if (pngBlob) resolve(pngBlob);
          else reject(new Error('PNG 编码失败'));
        }, 'image/png');
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('导视图光栅化失败'));
    };
    img.src = url;
  });
}
