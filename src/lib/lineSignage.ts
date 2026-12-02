import { isJunctionStation, Line, Section, Station } from '../types';
import { deriveLineTopology } from './graphOps';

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
  seq: number;
  isTerminal: boolean;
  transfers: SignageTransferBadge[];
}

export interface SignageBranch {
  anchorStationId: string;
  anchorStationName: string;
  stops: SignageStop[];
}

export interface LineSignageModel {
  line: Line;
  isLoop: boolean;
  hasBranch: boolean;
  trunk: SignageStop[];
  branches: SignageBranch[];
  totalStations: number;
  transferStationCount: number;
}

export interface BuildLineSignageSvgOptions {
  layout?: SignageLayoutMode;
  theme?: SignageTheme;
  mapName?: string;
  language?: 'zh-CN' | 'en-US';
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

  // Build adjacency for branch detection (collapsing invisible junction nodes into direct edges)
  const rawAdj = new Map<string, string[]>();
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
  });

  // Contract junction nodes so branch walks operate strictly on real stations
  const isReal = (id: string) => {
    const st = stationById.get(id);
    return Boolean(st && !isJunctionStation(st));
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
    return {
      stationId: sid,
      name: st?.name || sid,
      seq: seqCounter,
      isTerminal,
      transfers: transfersByStation.get(sid) || []
    };
  };

  const trunk: SignageStop[] = trunkIds.map((sid, idx) =>
    toStop(sid, !topo.isLoop && (idx === 0 || idx === trunkIds.length - 1))
  );

  const branches: SignageBranch[] = rawBranches.map((br) => ({
    anchorStationId: br.anchorId,
    anchorStationName: stationById.get(br.anchorId)?.name || br.anchorId,
    stops: br.stopIds.map((sid, idx) => toStop(sid, idx === br.stopIds.length - 1))
  }));

  const allStops = [...trunk, ...branches.flatMap((b) => b.stops)];
  const transferStationCount = allStops.filter((s) => s.transfers.length > 0).length;

  return {
    line,
    isLoop: topo.isLoop,
    hasBranch: branches.length > 0,
    trunk,
    branches,
    totalStations: allStops.length,
    transferStationCount
  };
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
}): string[] {
  const { x, railY, transfers, maxShown, pillFontSize, pillH, pillGap, tickLen, tickColor, moreBg, moreInk } = params;
  if (transfers.length === 0) return [];
  const parts: string[] = [];
  const shown = transfers.slice(0, maxShown);
  const overflow = transfers.length - shown.length;
  const startY = railY + tickLen;

  parts.push(
    `<line x1="${x.toFixed(1)}" y1="${(railY + 9).toFixed(1)}" x2="${x.toFixed(1)}" y2="${startY.toFixed(1)}" stroke="${tickColor}" stroke-width="1.5" stroke-linecap="round"/>`
  );

  shown.forEach((badge, i) => {
    const py = startY + i * (pillH + pillGap);
    const labelW = estimateLabelWidth(badge.shortLabel, pillFontSize);
    const pillW = Math.max(36, Math.min(82, labelW + 12));
    const ink = contrastInkForHex(badge.color);
    parts.push(
      `<rect x="${(x - pillW / 2).toFixed(1)}" y="${py.toFixed(1)}" width="${pillW.toFixed(1)}" height="${pillH}" rx="${(pillH / 2).toFixed(1)}" fill="${escapeXml(badge.color)}"/>`,
      `<text x="${x.toFixed(1)}" y="${(py + pillH / 2 + 0.6).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="${pillFontSize}" font-weight="700" fill="${ink}">${escapeXml(badge.shortLabel)}</text>`
    );
  });

  if (overflow > 0) {
    const py = startY + shown.length * (pillH + pillGap);
    const pillW = 34;
    parts.push(
      `<rect x="${(x - pillW / 2).toFixed(1)}" y="${py.toFixed(1)}" width="${pillW}" height="${pillH}" rx="${(pillH / 2).toFixed(1)}" fill="${moreBg}"/>`,
      `<text x="${x.toFixed(1)}" y="${(py + pillH / 2 + 0.6).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="${pillFontSize}" font-weight="700" fill="${moreInk}">+${overflow}</text>`
    );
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
  nameFontSize: number;
  nameAngleDeg: number;
  nameOffsetY: number;
}): string[] {
  const { x, y, stop, lineColor, bg, ringInk, textMain, nameFontSize, nameAngleDeg, nameOffsetY } = params;
  const isTransfer = stop.transfers.length > 0;
  const parts: string[] = [];

  if (stop.isTerminal) {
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

  const weight = stop.isTerminal || isTransfer ? 800 : 600;
  const tx = x;
  const ty = y - nameOffsetY;
  parts.push(
    `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" transform="rotate(${nameAngleDeg} ${tx.toFixed(1)} ${ty.toFixed(1)})" text-anchor="start" dominant-baseline="central" font-size="${nameFontSize}" font-weight="${weight}" fill="${textMain}">${escapeXml(stop.name)}</text>`
  );

  return parts;
}

/**
 * Render an authentic metro carriage strip map ('strip') or multi-row serpentine station poster ('poster') as standalone SVG.
 */
export function buildLineSignageSvg(
  model: LineSignageModel,
  options: BuildLineSignageSvgOptions = {}
): string {
  const layout: SignageLayoutMode = options.layout || 'strip';
  const theme: SignageTheme = options.theme || 'light';
  const isDark = theme === 'dark';
  const isEn = options.language === 'en-US';
  const lineColor = model.line.color || '#2563eb';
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
  const maxTransferCount = Math.max(
    0,
    ...model.trunk.map((s) => Math.min(4, s.transfers.length)),
    ...model.branches.flatMap((b) => b.stops.map((s) => Math.min(3, s.transfers.length)))
  );
  const maxNameLen = Math.max(
    4,
    ...model.trunk.map((s) => s.name.length),
    ...model.branches.flatMap((b) => b.stops.map((s) => s.name.length))
  );
  const labelHeadroom = Math.min(138, Math.max(82, Math.round(maxNameLen * 11.5 + 32)));
  const pillH = 20;
  const pillGap = 5;
  const pillFontSize = 10.5;
  const transferFootroom = maxTransferCount > 0 ? 22 + maxTransferCount * (pillH + pillGap) + 12 : 34;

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

    if (model.isLoop) {
      const loopTag = isEn ? 'LOOP' : '环线';
      head.push(
        `<rect x="${width - 108}" y="32" width="72" height="28" rx="14" fill="${chipBg}" stroke="${escapeXml(lineColor)}" stroke-width="1.5"/>`,
        `<text x="${width - 72}" y="46.5" text-anchor="middle" dominant-baseline="central" font-size="12" font-weight="700" fill="${textMain}">↺ ${loopTag}</text>`
      );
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
    const stepX = count <= 10 ? 96 : count <= 18 ? 78 : count <= 30 ? 66 : 58;
    const padLeft = 72;
    const padRight = Math.max(120, Math.round(maxNameLen * 11 + 48));
    const trunkSpan = Math.max(1, count - 1) * stepX;

    // Also make sure any branch extending right fits inside width
    let maxBranchEndX = padLeft + trunkSpan;
    const branchLayouts: Array<{
      branch: SignageBranch;
      anchorX: number;
      startY: number;
      stepX: number;
    }> = [];

    const mainRailY = headerH + labelHeadroom + 26;
    const loopExtraH = model.isLoop ? 38 : 0;
    let cursorBranchY = mainRailY + transferFootroom + loopExtraH + 34;

    model.branches.forEach((branch) => {
      const anchorIdx = model.trunk.findIndex((s) => s.stationId === branch.anchorStationId);
      const anchorX = padLeft + Math.max(0, anchorIdx) * stepX;
      const bStep = Math.min(stepX, 74);
      const endX = anchorX + branch.stops.length * bStep + 40;
      if (endX > maxBranchEndX) maxBranchEndX = endX;
      branchLayouts.push({ branch, anchorX, startY: cursorBranchY, stepX: bStep });
      const bMaxXfer = Math.max(0, ...branch.stops.map((s) => Math.min(3, s.transfers.length)));
      cursorBranchY += 84 + (bMaxXfer > 0 ? 18 + bMaxXfer * (pillH + pillGap) : 28);
    });

    const width = Math.max(880, Math.round(maxBranchEndX + padRight));
    const contentBottom =
      branchLayouts.length > 0 ? cursorBranchY - 12 : mainRailY + transferFootroom + loopExtraH + 14;
    const height = Math.max(360, Math.round(contentBottom + footerH));

    const { head, foot } = renderHeaderAndFooter(width, height);
    const body: string[] = [];

    // Main horizontal rail
    const x0 = padLeft;
    const x1 = padLeft + trunkSpan;

    if (isDark) {
      body.push(
        `<line x1="${x0}" y1="${mainRailY}" x2="${x1}" y2="${mainRailY}" stroke="${escapeXml(lineColor)}" stroke-opacity="0.22" stroke-width="20" stroke-linecap="round"/>`
      );
    }
    body.push(
      `<line x1="${x0}" y1="${mainRailY}" x2="${x1}" y2="${mainRailY}" stroke="${escapeXml(lineColor)}" stroke-width="10" stroke-linecap="round"/>`
    );

    // Loop return bar underneath transfers
    if (model.isLoop && count >= 3) {
      const loopY = mainRailY + transferFootroom + 14;
      const r = 18;
      body.push(
        `<path d="M ${x1} ${mainRailY} L ${x1 + 26} ${mainRailY} Q ${x1 + 26 + r} ${mainRailY} ${x1 + 26 + r} ${mainRailY + r} L ${x1 + 26 + r} ${loopY - r} Q ${x1 + 26 + r} ${loopY} ${x1 + 26} ${loopY} L ${x0 - 26} ${loopY} Q ${x0 - 26 - r} ${loopY} ${x0 - 26 - r} ${loopY - r} L ${x0 - 26 - r} ${mainRailY + r} Q ${x0 - 26 - r} ${mainRailY} ${x0 - 26} ${mainRailY} L ${x0} ${mainRailY}" fill="none" stroke="${escapeXml(lineColor)}" stroke-width="3.5" stroke-dasharray="8 6" opacity="0.65"/>`,
        `<rect x="${((x0 + x1) / 2 - 58).toFixed(1)}" y="${(loopY - 11).toFixed(1)}" width="116" height="22" rx="11" fill="${bg}" stroke="${escapeXml(lineColor)}" stroke-width="1.2"/>`,
        `<text x="${((x0 + x1) / 2).toFixed(1)}" y="${(loopY + 0.5).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="10.5" font-weight="700" fill="${textSub}">↺ ${isEn ? 'Loop return' : '环线首尾闭环'}</text>`
      );
    }

    // Branches
    branchLayouts.forEach(({ branch, anchorX, startY, stepX: bStep }) => {
      const bendX = anchorX + 36;
      const endX = bendX + Math.max(0, branch.stops.length - 1) * bStep + 34;
      body.push(
        `<path d="M ${anchorX} ${mainRailY} L ${bendX} ${startY} L ${endX} ${startY}" fill="none" stroke="${escapeXml(lineColor)}" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>`,
        `<text x="${bendX + 6}" y="${startY - 46}" font-size="11" font-weight="700" fill="${textSub}">${isEn ? `Branch from ${branch.anchorStationName}` : `支线（自${branch.anchorStationName}分岔）`}</text>`
      );
      branch.stops.forEach((stop, sIdx) => {
        const sx = bendX + 34 + sIdx * bStep;
        body.push(
          ...renderTransferPillsSvg({
            x: sx,
            railY: startY,
            transfers: stop.transfers,
            maxShown: 3,
            pillFontSize: 10,
            pillH: 18,
            pillGap: 4,
            tickLen: 16,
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
            nameFontSize: 12.5,
            nameAngleDeg: -38,
            nameOffsetY: 16
          })
        );
      });
    });

    // Trunk stops & transfers
    model.trunk.forEach((stop, idx) => {
      const sx = padLeft + idx * stepX;
      body.push(
        ...renderTransferPillsSvg({
          x: sx,
          railY: mainRailY,
          transfers: stop.transfers,
          maxShown: 4,
          pillFontSize,
          pillH,
          pillGap,
          tickLen: 18,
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

  // ==================== LAYOUT B: POSTER (Multi-row serpentine station poster) ====================
  const count = model.trunk.length;
  const perRow = count <= 10 ? count : count <= 22 ? Math.ceil(count / 2) : count <= 36 ? Math.ceil(count / 3) : 13;
  const rows: SignageStop[][] = [];
  for (let i = 0; i < count; i += perRow) {
    rows.push(model.trunk.slice(i, i + perRow));
  }

  const maxCols = Math.max(2, ...rows.map((r) => r.length));
  const stepX = maxCols <= 8 ? 112 : maxCols <= 11 ? 94 : 82;
  const rowBlockH = Math.max(176, labelHeadroom + transferFootroom + 26);
  const turnRadius = Math.min(rowBlockH / 2, 68);
  const turnLead = 18;
  const outerSafeMargin = 52;
  const hasRightTurn = rows.length >= 2;
  const hasLeftTurn = rows.length >= 3;
  const padLeft = hasLeftTurn ? Math.ceil(turnLead + turnRadius + outerSafeMargin) : 92;
  const padRight = hasRightTurn
    ? Math.ceil(turnLead + turnRadius + outerSafeMargin)
    : Math.max(92, Math.round(maxNameLen * 11 + 36));
  const contentSpan = (maxCols - 1) * stepX;
  const rawWidth = padLeft + contentSpan + padRight;
  const width = Math.max(980, Math.round(rawWidth));
  const extraW = width - rawWidth;
  const rowLeftX = padLeft + extraW / 2;
  const rowRightX = rowLeftX + contentSpan;

  const firstRailY = headerH + labelHeadroom + 22;

  const branchBlockH = model.branches.length > 0 ? model.branches.length * 145 + 32 : 0;
  const lastRailY = firstRailY + (rows.length - 1) * rowBlockH;
  const height = Math.round(lastRailY + transferFootroom + branchBlockH + footerH + 16);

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

  // Build continuous serpentine SVG rail path with crisp rounded U-turns safely inset from borders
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
  if (isDark) {
    body.push(
      `<path d="${railPath}" fill="none" stroke="${escapeXml(lineColor)}" stroke-opacity="0.22" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/>`
    );
  }
  body.push(
    `<path d="${railPath}" fill="none" stroke="${escapeXml(lineColor)}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>`
  );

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
          pillH: 19,
          pillGap: 4,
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
          nameFontSize: 13.5,
          nameAngleDeg: -38,
          nameOffsetY: 16
        })
      );
    });
  });

  // Render branches section cleanly at the bottom of poster if any
  if (model.branches.length > 0) {
    let by = lastRailY + transferFootroom + 42;
    model.branches.forEach((branch) => {
      const bStep = Math.min(stepX, Math.max(66, (rowRightX - rowLeftX) / Math.max(1, branch.stops.length)));
      const bx0 = rowLeftX + 18;
      const bx1 = bx0 + Math.max(0, branch.stops.length - 1) * bStep;
      body.push(
        `<line x1="36" y1="${by - 62}" x2="${width - 36}" y2="${by - 62}" stroke="${border}" stroke-dasharray="4 4"/>`,
        `<text x="36" y="${by - 40}" font-size="12" font-weight="700" fill="${textSub}">${isEn ? `Branch from ${branch.anchorStationName}` : `支线 · 自「${branch.anchorStationName}」分岔`}</text>`,
        `<line x1="${bx0}" y1="${by}" x2="${bx1}" y2="${by}" stroke="${escapeXml(lineColor)}" stroke-width="8" stroke-linecap="round"/>`
      );
      branch.stops.forEach((stop, idx) => {
        const sx = bx0 + idx * bStep;
        body.push(
          ...renderTransferPillsSvg({
            x: sx,
            railY: by,
            transfers: stop.transfers,
            maxShown: 3,
            pillFontSize: 10,
            pillH: 18,
            pillGap: 4,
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
            nameFontSize: 12.5,
            nameAngleDeg: -36,
            nameOffsetY: 16
          })
        );
      });
      by += 145;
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
