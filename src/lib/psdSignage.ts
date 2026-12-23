// 代表城市屏蔽门上方导视牌（PSD Overhead Strip Map）与车门动态 LCD 屏 SVG 渲染引擎。
// 覆盖 5 套真实轨交导视制式：港铁/深圳（mtr）、广州/成都（gzcd）、北京/上海（bjsh）、
// 东京编号（tokyo）、车门动态 LCD 屏（lcd），原生支持「当前站（本站）定位」「方向箭头防呆」「已过站灰显」
// 「双语副站名」「单段在建/规划虚线」与换乘标自动防重叠排布。

import { buildTrackStyleSvgPaths, TrackRenderStyle } from './lineTrackStyle';
import { buildStationBadgesSvg } from './stationBadges';
import type {
  LineSignageModel,
  SignageBranch,
  SignageStop,
  SignageTheme,
  SignageTransferBadge
} from './lineSignage';

export type SignageStylePreset = 'standard' | 'mtr' | 'gzcd' | 'bjsh' | 'tokyo' | 'lcd';
export type SignageDirection = 'forward' | 'reverse';

export interface SignageStylePresetMeta {
  id: SignageStylePreset;
  labelZh: string;
  labelEn: string;
  hintZh: string;
  hintEn: string;
  isPsd: boolean;
  forcedTheme?: SignageTheme;
}

export const SIGNAGE_STYLE_PRESETS: readonly SignageStylePresetMeta[] = [
  {
    id: 'standard',
    labelZh: '标准导视',
    labelEn: 'Standard',
    hintZh: '车厢横条 / 折行海报 / 环形海报',
    hintEn: 'Classic carriage strip & wrapped/loop poster',
    isPsd: false
  },
  {
    id: 'mtr',
    labelZh: '港铁 / 深圳',
    labelEn: 'MTR / SZ',
    hintZh: '粗色带通栏 + 醒目方向箭头 + 本站反白 + 已过站灰显',
    hintEn: 'Bold line-color fascia, crisp direction arrow, passed-stop greying',
    isPsd: true
  },
  {
    id: 'gzcd',
    labelZh: '广州 / 成都',
    labelEn: 'GZ / CD',
    hintZh: '灯箱色带 + 站点编号圆标 + 屏蔽门编号铭牌',
    hintEn: 'Lightbox banner, numbered station circles & PSD door badge',
    isPsd: true
  },
  {
    id: 'bjsh',
    labelZh: '北京 / 上海',
    labelEn: 'BJ / SH',
    hintZh: '居中超大「本站」站名牌 + 左右双向箭头（逆行灰显）',
    hintEn: 'Centered hero station plate with directional grey-out arrows',
    isPsd: true
  },
  {
    id: 'tokyo',
    labelZh: '东京编号',
    labelEn: 'Tokyo',
    hintZh: '字母+数字圆环站号（如 G-01）+ 换乘圆环矩阵',
    hintEn: 'Alphanumeric station code rings (e.g. G-01) & interchange emblems',
    isPsd: true
  },
  {
    id: 'lcd',
    labelZh: '车门 LCD 屏',
    labelEn: 'Door LCD',
    hintZh: '深蓝背光动态屏 + 下一站高亮 + 发光行进箭头',
    hintEn: 'Dynamic dark carriage PIDS screen with glowing next-stop focus',
    isPsd: true,
    forcedTheme: 'dark'
  }
];

export interface BuildPsdSignageOptions {
  stylePreset: Exclude<SignageStylePreset, 'standard'>;
  theme?: SignageTheme;
  mapName?: string;
  language?: 'zh-CN' | 'en-US';
  showSubNames?: boolean;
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

function contrastInkForHex(hex: string): '#0f172a' | '#ffffff' {
  const clean = (hex || '').replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#ffffff';
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const lum = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return lum > 0.44 ? '#0f172a' : '#ffffff';
}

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

const KNOWN_LINE_PREFIX_PATTERNS: Array<[RegExp, string]> = [
  [/银座|銀座|ginza/i, 'G'],
  [/丸之内|丸ノ内|marunouchi/i, 'M'],
  [/日比谷|hibiya/i, 'H'],
  [/东西|東西|tozai/i, 'T'],
  [/千代田|chiyoda/i, 'C'],
  [/有乐町|有楽町|yurakucho/i, 'Y'],
  [/半藏门|半蔵門|hanzomon/i, 'Z'],
  [/南北|namboku/i, 'N'],
  [/副都心|fukutoshin/i, 'F'],
  [/山手|yamanote/i, 'JY'],
  [/浅草|asakusa/i, 'A'],
  [/三田|mita/i, 'I'],
  [/新宿|shinjuku/i, 'S'],
  [/大江户|大江戸|oedo/i, 'E'],
  [/中央|chuo/i, 'JC'],
  [/京滨|京浜|keihin/i, 'JK'],
  [/机场|空港|airport/i, 'AP'],
  [/环线|環線|loop/i, 'O']
];

/**
 * Derive a clean 1–2 char line badge code (e.g. "银座线" -> "G", "18号线" -> "18", "S1线" -> "S1").
 */
export function deriveLineCodePrefix(lineName: string): string {
  const trimmed = (lineName || '').trim();
  if (!trimmed) return 'L';
  for (const [re, code] of KNOWN_LINE_PREFIX_PATTERNS) {
    if (re.test(trimmed)) return code;
  }
  const alphaNum = trimmed.match(/([A-Za-z]\d{1,2})/);
  if (alphaNum) return alphaNum[1].toUpperCase();
  const numMatch = trimmed.match(/(\d{1,2})/);
  if (numMatch) return numMatch[1];
  const latin = trimmed.match(/[A-Za-z]{1,2}/);
  if (latin) return latin[0].toUpperCase();
  return trimmed.slice(0, 1);
}

type StopProgressState = 'passed' | 'current' | 'next' | 'upcoming';

interface ProgressionInfo {
  curIdx: number;
  nextIdx: number;
  destStop: SignageStop | null;
  reverseDestStop: SignageStop | null;
  currentStop: SignageStop | null;
  nextStop: SignageStop | null;
  stopStates: StopProgressState[];
  edgePassed: boolean[];
}

function computeProgression(
  trunk: SignageStop[],
  currentStationId: string | null | undefined,
  direction: SignageDirection,
  isLoop: boolean
): ProgressionInfo {
  const n = trunk.length;
  const curIdx = currentStationId ? trunk.findIndex((s) => s.stationId === currentStationId) : -1;
  const stopStates: StopProgressState[] = new Array(n).fill('upcoming');
  const edgePassed: boolean[] = new Array(Math.max(0, n - 1)).fill(false);

  let nextIdx = -1;
  if (curIdx >= 0) {
    stopStates[curIdx] = 'current';
    if (direction === 'forward') {
      for (let i = 0; i < curIdx; i += 1) stopStates[i] = 'passed';
      for (let i = 0; i < Math.min(curIdx, edgePassed.length); i += 1) edgePassed[i] = true;
      if (curIdx < n - 1) {
        nextIdx = curIdx + 1;
        stopStates[nextIdx] = 'next';
      } else if (isLoop && n > 1) {
        nextIdx = 0;
      }
    } else {
      for (let i = curIdx + 1; i < n; i += 1) stopStates[i] = 'passed';
      for (let i = curIdx; i < edgePassed.length; i += 1) edgePassed[i] = true;
      if (curIdx > 0) {
        nextIdx = curIdx - 1;
        stopStates[nextIdx] = 'next';
      } else if (isLoop && n > 1) {
        nextIdx = n - 1;
      }
    }
  }

  const destStop =
    n === 0
      ? null
      : direction === 'forward'
        ? trunk[n - 1]
        : trunk[0];
  const reverseDestStop =
    n === 0
      ? null
      : direction === 'forward'
        ? trunk[0]
        : trunk[n - 1];

  return {
    curIdx,
    nextIdx,
    destStop,
    reverseDestStop,
    currentStop: curIdx >= 0 ? trunk[curIdx] : null,
    nextStop: nextIdx >= 0 ? trunk[nextIdx] : null,
    stopStates,
    edgePassed
  };
}

const PILL_FONT = 9.5;
const PILL_H = 18;
const PILL_GAP = 4;

function measurePillW(label: string): number {
  return Math.max(34, Math.min(78, estimateLabelWidth(label, PILL_FONT) + 10));
}

function maxStopPillW(stop: SignageStop, maxShown: number, isTokyo: boolean): number {
  if (stop.transfers.length === 0) return 0;
  if (isTokyo) {
    const shown = Math.min(stop.transfers.length, maxShown);
    return Math.max(38, shown * 22 + Math.max(0, shown - 1) * 4);
  }
  const shown = stop.transfers.slice(0, maxShown);
  let maxW = 0;
  for (const b of shown) maxW = Math.max(maxW, measurePillW(b.shortLabel));
  if (stop.transfers.length > shown.length) maxW = Math.max(maxW, 32);
  return maxW;
}

function computePsdStopXs(
  stops: SignageStop[],
  startX: number,
  baseStep: number,
  maxShown: number,
  isTokyo: boolean
): number[] {
  if (stops.length === 0) return [];
  const widths = stops.map((s) => maxStopPillW(s, maxShown, isTokyo));
  const xs: number[] = [startX];
  let lastXfer = widths[0] > 0 ? 0 : -1;
  for (let i = 1; i < stops.length; i += 1) {
    let nextX = xs[i - 1] + baseStep;
    if (widths[i] > 0 && lastXfer >= 0) {
      const minFromPrev = xs[lastXfer] + Math.ceil((widths[lastXfer] + widths[i]) / 2 + 12);
      if (minFromPrev > nextX) nextX = minFromPrev;
    }
    xs.push(nextX);
    if (widths[i] > 0) lastXfer = i;
  }
  return xs;
}

function renderDirectionChevronSvg(
  x: number,
  y: number,
  size: number,
  dir: SignageDirection,
  color: string,
  opacity = 1
): string {
  const half = size * 0.5;
  const s = dir === 'forward' ? 1 : -1;
  const tipX = x + half * s;
  const baseX = x - half * s;
  const shaftX = x - size * 0.95 * s;
  return [
    `<path d="M ${shaftX.toFixed(1)} ${y.toFixed(1)} L ${(tipX - 2.5 * s).toFixed(1)} ${y.toFixed(1)}" fill="none" stroke="${escapeXml(color)}" stroke-width="${Math.max(3, size * 0.22).toFixed(1)}" stroke-linecap="round" opacity="${opacity}"/>`,
    `<path d="M ${(baseX + size * 0.15 * s).toFixed(1)} ${(y - half * 0.82).toFixed(1)} L ${tipX.toFixed(1)} ${y.toFixed(1)} L ${(baseX + size * 0.15 * s).toFixed(1)} ${(y + half * 0.82).toFixed(1)}" fill="none" stroke="${escapeXml(color)}" stroke-width="${Math.max(3, size * 0.22).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}"/>`
  ].join('');
}

function renderTransferBlockSvg(params: {
  x: number;
  railY: number;
  transfers: SignageTransferBadge[];
  maxShown: number;
  tickLen: number;
  tickColor: string;
  moreBg: string;
  moreInk: string;
  isPassed: boolean;
  isTokyo: boolean;
  bg: string;
}): string[] {
  const { x, railY, transfers, maxShown, tickLen, tickColor, moreBg, moreInk, isPassed, isTokyo, bg } = params;
  if (transfers.length === 0) return [];
  const opacityAttr = isPassed ? ' opacity="0.42"' : '';
  const shown = transfers.slice(0, maxShown);
  const overflow = transfers.length - shown.length;
  const startY = railY + tickLen;
  const parts: string[] = [
    `<g${opacityAttr}>`,
    `<line x1="${x.toFixed(1)}" y1="${(railY + 11).toFixed(1)}" x2="${x.toFixed(1)}" y2="${startY.toFixed(1)}" stroke="${tickColor}" stroke-width="1.5" stroke-linecap="round"/>`
  ];

  if (isTokyo) {
    // Tokyo Metro / JR style: row of colored letter-code rings underneath
    const r = 9.5;
    const gap = 4;
    const totalCount = shown.length + (overflow > 0 ? 1 : 0);
    const totalW = totalCount * (r * 2) + Math.max(0, totalCount - 1) * gap;
    let cx = x - totalW / 2 + r;
    const cy = startY + r + 1;
    shown.forEach((badge) => {
      const code = deriveLineCodePrefix(badge.lineName).slice(0, 2);
      const fs = code.length > 1 ? 7.8 : 9.5;
      parts.push(
        `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${bg}" stroke="${escapeXml(badge.color)}" stroke-width="2.8"/>`,
        `<text x="${cx.toFixed(1)}" y="${(cy + 0.4).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="${fs}" font-weight="800" fill="${escapeXml(badge.color)}">${escapeXml(code)}</text>`
      );
      cx += r * 2 + gap;
    });
    if (overflow > 0) {
      parts.push(
        `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${moreBg}"/>`,
        `<text x="${cx.toFixed(1)}" y="${(cy + 0.4).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="8.5" font-weight="700" fill="${moreInk}">+${overflow}</text>`
      );
    }
    parts.push('</g>');
    return parts;
  }

  shown.forEach((badge, i) => {
    const py = startY + i * (PILL_H + PILL_GAP);
    const w = measurePillW(badge.shortLabel);
    const rx = x - w / 2;
    const ink = contrastInkForHex(badge.color);
    const rawW = estimateLabelWidth(badge.shortLabel, PILL_FONT);
    const maxW = Math.max(12, w - 8);
    const lenAttr = rawW > maxW ? ` textLength="${maxW.toFixed(1)}" lengthAdjust="spacingAndGlyphs"` : '';
    parts.push(
      `<rect x="${rx.toFixed(1)}" y="${py.toFixed(1)}" width="${w.toFixed(1)}" height="${PILL_H}" rx="${(PILL_H / 2).toFixed(1)}" fill="${escapeXml(badge.color)}"/>`,
      `<text x="${x.toFixed(1)}" y="${(py + PILL_H / 2 + 0.4).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="${PILL_FONT}" font-weight="700" fill="${ink}"${lenAttr}>${escapeXml(badge.shortLabel)}</text>`
    );
  });

  if (overflow > 0) {
    const py = startY + shown.length * (PILL_H + PILL_GAP);
    parts.push(
      `<rect x="${(x - 16).toFixed(1)}" y="${py.toFixed(1)}" width="32" height="${PILL_H}" rx="${(PILL_H / 2).toFixed(1)}" fill="${moreBg}"/>`,
      `<text x="${x.toFixed(1)}" y="${(py + PILL_H / 2 + 0.4).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="${PILL_FONT}" font-weight="700" fill="${moreInk}">+${overflow}</text>`
    );
  }
  parts.push('</g>');
  return parts;
}

/**
 * Render one of the 5 representative city PSD overhead boards as standalone lossless SVG.
 */
export function buildPsdSignageSvg(
  model: LineSignageModel,
  options: BuildPsdSignageOptions
): string {
  const {
    stylePreset,
    mapName,
    language = 'zh-CN',
    showSubNames = true,
    currentStationId = null,
    direction = 'forward',
    doorCode = '',
    stationCodePrefix
  } = options;
  const isEn = language === 'en-US';
  const isLcd = stylePreset === 'lcd';
  const isDark = isLcd || options.theme === 'dark';
  const isTokyo = stylePreset === 'tokyo';
  const isGzcd = stylePreset === 'gzcd';
  const isBjsh = stylePreset === 'bjsh';
  const isMtr = stylePreset === 'mtr';

  const lineColor = model.line.color || '#2563eb';
  const lineStyle: TrackRenderStyle = model.line.lineStyle || 'solid';
  const badgeInk = contrastInkForHex(lineColor);
  const codePrefix = (stationCodePrefix || '').trim() || deriveLineCodePrefix(model.line.name);

  // Palette tuned per preset & light/dark mode
  const bg = isLcd ? '#071021' : isDark ? '#0b1220' : '#ffffff';
  const panelBg = isLcd ? '#0c182f' : isDark ? '#111c30' : '#f8fafc';
  const border = isLcd ? '#1e355a' : isDark ? '#1e293b' : '#dce3ec';
  const textMain = isDark ? '#f8fafc' : '#0f172a';
  const textSub = isLcd ? '#93c5fd' : isDark ? '#94a3b8' : '#64748b';
  const textPassed = isLcd ? '#475569' : isDark ? '#475569' : '#94a3b8';
  const railPassed = isLcd ? '#243452' : isDark ? '#334155' : '#cbd5e1';
  const ringInk = isDark ? '#f8fafc' : '#0f172a';
  const tickColor = isDark ? 'rgba(148,163,184,0.42)' : 'rgba(100,116,139,0.45)';
  const chipBg = isLcd ? '#132442' : isDark ? '#1e293b' : '#eef2f7';
  const chipInk = isDark ? '#cbd5e1' : '#334155';
  const accentHere = isLcd ? '#22d3ee' : '#ef4444';
  const accentNext = '#f59e0b';

  const fontStack =
    '"HarmonyOS Sans SC","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",Inter,-apple-system,sans-serif';

  const count = model.trunk.length;
  const hasVisibleSubNames =
    showSubNames &&
    (model.trunk.some((s) => Boolean(s.subName)) ||
      model.branches.some((b) => Boolean(b.anchorSubName) || b.stops.some((s) => Boolean(s.subName))));

  const prog = computeProgression(model.trunk, currentStationId, direction, model.isLoop);

  const headerH = isBjsh ? 114 : isLcd ? 92 : 96;
  const footerH = 34;

  // Empty-line guard
  if (count === 0) {
    const w = 860;
    const h = 250;
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family='${fontStack}'>`,
      `<rect width="${w}" height="${h}" rx="16" fill="${bg}" stroke="${border}" stroke-width="1.5"/>`,
      `<text x="${w / 2}" y="${h / 2}" text-anchor="middle" dominant-baseline="central" font-size="14" fill="${textSub}">${isEn ? 'No stations on this line yet.' : '该线路暂无站点，在画布中连线后即可生成屏蔽门导视牌。'}</text>`,
      `</svg>`
    ].join('\n');
  }

  // Layout geometry calculations
  const baseStepX =
    (count <= 8 ? 104 : count <= 16 ? 86 : count <= 28 ? 72 : 64) +
    (hasVisibleSubNames ? 12 : 0) +
    (isTokyo ? 6 : 0);

  const firstStopHalfPill = Math.ceil(maxStopPillW(model.trunk[0], 4, isTokyo) / 2);
  const padLeft = Math.max(84, firstStopHalfPill + 40);
  const trunkXs = computePsdStopXs(model.trunk, padLeft, baseStepX, 4, isTokyo);
  const x0 = trunkXs[0];
  const x1 = trunkXs[trunkXs.length - 1];

  const effectiveLen = (s: SignageStop) => {
    const p = s.name.length + (s.badges?.length || 0) * 1.35;
    if (showSubNames && s.subName) return Math.max(p, s.subName.length * 0.56);
    return p;
  };
  const maxNameLen = Math.max(4, ...model.trunk.map(effectiveLen));
  const labelHeadroom = Math.min(
    hasVisibleSubNames ? 182 : 162,
    Math.max(hasVisibleSubNames ? 104 : 88, Math.round(maxNameLen * 11.5 + (hasVisibleSubNames ? 46 : 36)))
  );

  const lastStop = model.trunk[count - 1];
  const lastNameW = Math.max(
    estimateLabelWidth(lastStop.name, 13.5),
    showSubNames && lastStop.subName ? estimateLabelWidth(lastStop.subName, 10) : 0
  );
  const padRight = Math.max(
    136,
    Math.round(lastNameW * 0.82 + 54),
    Math.ceil(maxStopPillW(lastStop, 4, isTokyo) / 2 + 44)
  );

  const maxXferRows = isTokyo
    ? (model.trunk.some((s) => s.transfers.length > 0) ? 1.4 : 0)
    : Math.max(
        0,
        ...model.trunk.map((s) =>
          s.transfers.length === 0 ? 0 : s.transfers.length > 4 ? 5 : s.transfers.length
        )
      );
  const transferFootroom =
    maxXferRows > 0 ? 24 + Math.ceil(maxXferRows * (PILL_H + PILL_GAP)) + 16 : 42;
  const currentHereExtraTop = prog.curIdx >= 0 ? 44 : 0;

  const mainRailY = headerH + labelHeadroom + 26 + currentHereExtraTop;
  const loopExtraH = model.isLoop ? 36 : 0;

  // Optional branches underneath
  let maxRightExtent = x1 + padRight;
  let cursorBottomY = mainRailY + transferFootroom + loopExtraH;
  const branchLayouts: Array<{
    branch: SignageBranch;
    anchorX: number;
    bendX: number;
    startY: number;
    stopXs: number[];
  }> = [];

  model.branches.forEach((branch) => {
    const anchorIdx = model.trunk.findIndex((s) => s.stationId === branch.anchorStationId);
    const anchorX = trunkXs[Math.max(0, anchorIdx)];
    const bendX = anchorX + 36;
    const bMaxLen = Math.max(3, ...branch.stops.map(effectiveLen));
    const bHeadroom = Math.min(108, Math.max(66, Math.round(bMaxLen * 9.5 + 26)));
    const bRows = isTokyo
      ? (branch.stops.some((s) => s.transfers.length > 0) ? 1.4 : 0)
      : Math.max(0, ...branch.stops.map((s) => Math.min(4, s.transfers.length)));
    const bFootroom = bRows > 0 ? 20 + Math.ceil(bRows * (PILL_H + PILL_GAP)) + 14 : 30;
    const startY = cursorBottomY + bHeadroom + 10;
    const stopXs = computePsdStopXs(branch.stops, bendX + 34, Math.min(baseStepX, 76), 3, isTokyo);
    const lastBr = branch.stops[branch.stops.length - 1];
    const lastBrX = stopXs[stopXs.length - 1] ?? bendX + 34;
    const rightExt =
      lastBrX +
      Math.max(
        104,
        Math.round(estimateLabelWidth(lastBr?.name || '', 12.5) * 0.85 + 48),
        Math.ceil(maxStopPillW(lastBr, 3, isTokyo) / 2 + 38)
      );
    if (rightExt > maxRightExtent) maxRightExtent = rightExt;
    branchLayouts.push({ branch, anchorX, bendX, startY, stopXs });
    cursorBottomY = startY + bFootroom;
  });

  const width = Math.max(960, Math.round(maxRightExtent));
  const contentBottom =
    branchLayouts.length > 0 ? cursorBottomY + 12 : mainRailY + transferFootroom + loopExtraH + 14;
  const height = Math.max(380, Math.round(contentBottom + footerH));

  // Helper to render a single track span honoring both passed greying AND under-construction/planned styles
  const renderSpan = (
    d: string,
    spanWidth: number,
    style: TrackRenderStyle,
    passed: boolean,
    includeGlow = true
  ): string[] => {
    const strokeColor = passed ? railPassed : lineColor;
    const effectiveBaseW =
      style === 'hsr-double'
        ? spanWidth * 0.78
        : style === 'rail-checkered'
          ? spanWidth * 0.84
          : spanWidth;
    const out: string[] = [];
    if (
      (isLcd || isDark) &&
      includeGlow &&
      !passed &&
      style !== 'planned-dashed' &&
      style !== 'under-construction' &&
      style !== 'tram-fine'
    ) {
      out.push(
        `<path d="${d}" fill="none" stroke="${escapeXml(lineColor)}" stroke-opacity="${isLcd ? '0.32' : '0.2'}" stroke-width="${(spanWidth * 2.1).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`
      );
    }
    out.push(
      ...buildTrackStyleSvgPaths(d, {
        color: strokeColor,
        lineStyle: style,
        baseWidth: effectiveBaseW,
        isDark,
        surfaceColor: bg,
        presetCasingWidth: 0
      })
    );
    return out;
  };

  // ==================== HEADER BY CITY PRESET ====================
  const head: string[] = [
    `<rect width="${width}" height="${height}" rx="16" fill="${bg}" stroke="${border}" stroke-width="${isLcd ? '2' : '1.5'}"/>`
  ];

  const destName = prog.destStop?.name || model.line.name;
  const destSub = showSubNames && prog.destStop?.subName ? prog.destStop.subName : '';
  const cleanDoor = doorCode.trim();

  if (isMtr) {
    // 港铁 / 深圳风：整条线路标志色通栏顶带 + 超大方向箭头 + 往 XX 方向
    head.push(
      `<path d="M 16 0 H ${width - 16} Q ${width} 0 ${width} 16 V ${headerH} H 0 V 16 Q 0 0 16 0 Z" fill="${escapeXml(lineColor)}"/>`,
      `<line x1="0" y1="${headerH}" x2="${width}" y2="${headerH}" stroke="${border}" stroke-width="1"/>`
    );
    const arrowX = direction === 'forward' ? width - 62 : 62;
    head.push(renderDirectionChevronSvg(arrowX, headerH / 2, 28, direction, badgeInk, 0.96));

    const linePillW = Math.max(66, Math.min(168, estimateLabelWidth(model.line.name, 14.5) + 26));
    const leftOffset = direction === 'reverse' ? 106 : 36;
    const pillBg = badgeInk === '#ffffff' ? 'rgba(255,255,255,0.2)' : 'rgba(15,23,42,0.12)';
    const pillStroke = badgeInk === '#ffffff' ? 'rgba(255,255,255,0.55)' : 'rgba(15,23,42,0.28)';
    const dirTitle = isEn ? `To ${destName}` : `往 ${destName} 方向`;
    const dirSubLine = destSub
      ? isEn
        ? `${model.line.name} · ${destSub}`
        : `To ${destSub}`
      : isEn
        ? `${model.line.name} · Platform Screen Door Guide`
        : `${model.line.name} · 站台屏蔽门线路走向图`;

    head.push(
      `<rect x="${leftOffset}" y="27" width="${linePillW}" height="40" rx="20" fill="${pillBg}" stroke="${pillStroke}" stroke-width="1.5"/>`,
      `<text x="${(leftOffset + linePillW / 2).toFixed(1)}" y="47.5" text-anchor="middle" dominant-baseline="central" font-size="14.5" font-weight="800" fill="${badgeInk}">${escapeXml(model.line.name)}</text>`,
      `<text x="${leftOffset + linePillW + 18}" y="38" dominant-baseline="central" font-size="23" font-weight="800" fill="${badgeInk}">${escapeXml(dirTitle)}</text>`,
      `<text x="${leftOffset + linePillW + 18}" y="66" dominant-baseline="central" font-size="13" font-weight="600" fill="${badgeInk}" opacity="0.86">${escapeXml(dirSubLine)}</text>`
    );

    if (cleanDoor) {
      const doorW = Math.max(76, estimateLabelWidth(cleanDoor, 12) + 34);
      const doorX = direction === 'forward' ? width - 118 - doorW : width - 36 - doorW;
      head.push(
        `<rect x="${doorX}" y="31" width="${doorW}" height="32" rx="8" fill="${pillBg}" stroke="${pillStroke}" stroke-width="1.2"/>`,
        `<text x="${(doorX + doorW / 2).toFixed(1)}" y="47.5" text-anchor="middle" dominant-baseline="central" font-size="12" font-weight="800" fill="${badgeInk}">${escapeXml(isEn ? `PSD ${cleanDoor}` : `屏蔽门 ${cleanDoor}`)}</text>`
      );
    }
  } else if (isGzcd) {
    // 广州 / 成都灯箱风：左侧圆盾线路徽章 + 彩色方向横幅 + 右侧屏蔽门铭牌
    head.push(
      `<path d="M 16 0 H ${width - 16} Q ${width} 0 ${width} 16 V ${headerH} H 0 V 16 Q 0 0 16 0 Z" fill="${panelBg}"/>`,
      `<rect x="0" y="0" width="${width}" height="8" rx="4" fill="${escapeXml(lineColor)}"/>`,
      `<line x1="0" y1="${headerH}" x2="${width}" y2="${headerH}" stroke="${border}" stroke-width="1.2"/>`
    );
    const badgeR = 26;
    const badgeCx = 58;
    const badgeCy = 52;
    const shortCode = codePrefix.slice(0, 3);
    head.push(
      `<circle cx="${badgeCx}" cy="${badgeCy}" r="${badgeR}" fill="${escapeXml(lineColor)}"/>`,
      `<circle cx="${badgeCx}" cy="${badgeCy}" r="${badgeR - 4}" fill="none" stroke="${badgeInk}" stroke-width="1.4" opacity="0.55"/>`,
      `<text x="${badgeCx}" y="${badgeCy + 0.5}" text-anchor="middle" dominant-baseline="central" font-size="${shortCode.length >= 3 ? 13 : 17}" font-weight="800" fill="${badgeInk}">${escapeXml(shortCode)}</text>`
    );

    const dirMain = isEn ? `Direction: ${destName}` : `开往 ${destName} 方向`;
    const dirSub = destSub
      ? `${model.line.name} · To ${destSub}`
      : `${model.line.name} · ${model.totalStations} ${isEn ? 'Stations' : '座车站'}`;
    head.push(
      `<text x="102" y="39" dominant-baseline="central" font-size="22" font-weight="800" fill="${textMain}">${escapeXml(dirMain)}</text>`,
      `<text x="102" y="67" dominant-baseline="central" font-size="12.5" font-weight="600" fill="${textSub}">${escapeXml(dirSub)}</text>`
    );

    // Direction pill + optional PSD door plate on right
    let rightCursor = width - 32;
    if (cleanDoor) {
      const doorLabel = isEn ? `DOOR ${cleanDoor}` : `站台门 ${cleanDoor}`;
      const doorW = Math.max(88, estimateLabelWidth(doorLabel, 12.5) + 26);
      const doorX = rightCursor - doorW;
      head.push(
        `<rect x="${doorX}" y="30" width="${doorW}" height="42" rx="10" fill="${isDark ? '#1e293b' : '#0f172a'}"/>`,
        `<text x="${(doorX + doorW / 2).toFixed(1)}" y="51.5" text-anchor="middle" dominant-baseline="central" font-size="12.5" font-weight="800" fill="#ffffff">${escapeXml(doorLabel)}</text>`
      );
      rightCursor = doorX - 12;
    }
    const dirPillW = 104;
    const dirPillX = rightCursor - dirPillW;
    head.push(
      `<rect x="${dirPillX}" y="30" width="${dirPillW}" height="42" rx="21" fill="${escapeXml(lineColor)}"/>`,
      renderDirectionChevronSvg(dirPillX + dirPillW / 2 + (direction === 'forward' ? 4 : -4), 51, 20, direction, badgeInk, 0.96)
    );
  } else if (isBjsh) {
    // 北京 / 上海国标风：三栏对称站台灯箱（左向箭头 | 居中超大「本站」 | 右向箭头，逆行方向自动灰显）
    head.push(
      `<path d="M 16 0 H ${width - 16} Q ${width} 0 ${width} 16 V ${headerH} H 0 V 16 Q 0 0 16 0 Z" fill="${panelBg}"/>`,
      `<rect x="0" y="${headerH - 5}" width="${width}" height="5" fill="${escapeXml(lineColor)}"/>`
    );

    const leftStop = model.trunk[0];
    const rightStop = model.trunk[count - 1];
    const leftActive = direction === 'reverse';
    const rightActive = direction === 'forward';
    const leftInk = leftActive ? textMain : textPassed;
    const rightInk = rightActive ? textMain : textPassed;
    const leftArrowCol = leftActive ? lineColor : railPassed;
    const rightArrowCol = rightActive ? lineColor : railPassed;

    // Left direction zone
    head.push(
      `<g opacity="${leftActive ? '1' : '0.45'}">`,
      renderDirectionChevronSvg(52, 54, 22, 'reverse', leftArrowCol, 1),
      `<text x="86" y="42" dominant-baseline="central" font-size="16" font-weight="800" fill="${leftInk}">${escapeXml(isEn ? `To ${leftStop.name}` : `开往 ${leftStop.name}`)}</text>`,
      `<text x="86" y="66" dominant-baseline="central" font-size="11.5" font-weight="600" fill="${leftActive ? textSub : textPassed}">${escapeXml(leftActive ? (showSubNames && leftStop.subName ? `To ${leftStop.subName}` : isEn ? 'This platform' : '本侧乘车方向') : isEn ? 'Opposite platform' : '对面站台乘车')}</text>`,
      `</g>`
    );

    // Right direction zone
    head.push(
      `<g opacity="${rightActive ? '1' : '0.45'}">`,
      renderDirectionChevronSvg(width - 52, 54, 22, 'forward', rightArrowCol, 1),
      `<text x="${width - 86}" y="42" text-anchor="end" dominant-baseline="central" font-size="16" font-weight="800" fill="${rightInk}">${escapeXml(isEn ? `To ${rightStop.name}` : `开往 ${rightStop.name}`)}</text>`,
      `<text x="${width - 86}" y="66" text-anchor="end" dominant-baseline="central" font-size="11.5" font-weight="600" fill="${rightActive ? textSub : textPassed}">${escapeXml(rightActive ? (showSubNames && rightStop.subName ? `To ${rightStop.subName}` : isEn ? 'This platform' : '本侧乘车方向') : isEn ? 'Opposite platform' : '对面站台乘车')}</text>`,
      `</g>`
    );

    // Center hero station plate
    const heroTitle = prog.currentStop ? prog.currentStop.name : model.line.name;
    const heroSub = prog.currentStop
      ? showSubNames && prog.currentStop.subName
        ? prog.currentStop.subName
        : isEn
          ? 'THIS STATION'
          : '本站 · THIS STATION'
      : `${leftStop.name} ⇄ ${rightStop.name}`;
    const heroW = Math.min(340, Math.max(210, estimateLabelWidth(heroTitle, 26) + 64));
    const heroX = (width - heroW) / 2;
    head.push(
      `<rect x="${heroX.toFixed(1)}" y="14" width="${heroW.toFixed(1)}" height="82" rx="12" fill="${bg}" stroke="${escapeXml(lineColor)}" stroke-width="2"/>`,
      `<rect x="${(width / 2 - 42).toFixed(1)}" y="19" width="84" height="17" rx="8.5" fill="${escapeXml(lineColor)}"/>`,
      `<text x="${(width / 2).toFixed(1)}" y="28" text-anchor="middle" dominant-baseline="central" font-size="9.5" font-weight="800" fill="${badgeInk}">${escapeXml(prog.currentStop ? (isEn ? 'THIS STATION' : `${model.line.name} · 本站`) : model.line.name)}</text>`,
      `<text x="${(width / 2).toFixed(1)}" y="56" text-anchor="middle" dominant-baseline="central" font-size="25" font-weight="900" fill="${textMain}">${escapeXml(heroTitle)}</text>`,
      `<text x="${(width / 2).toFixed(1)}" y="81" text-anchor="middle" dominant-baseline="central" font-size="11.5" font-weight="600" fill="${textSub}">${escapeXml(heroSub)}</text>`
    );

    if (cleanDoor) {
      head.push(
        `<rect x="${(width - 108).toFixed(1)}" y="84" width="76" height="19" rx="5" fill="${chipBg}" stroke="${border}" stroke-width="1"/>`,
        `<text x="${(width - 70).toFixed(1)}" y="94" text-anchor="middle" dominant-baseline="central" font-size="10" font-weight="700" fill="${textMain}">${escapeXml(cleanDoor)}</text>`
      );
    }
  } else if (isTokyo) {
    // 东京编号风：双条色带 + 标志性粗圆环字母徽标 + 番号起止范围
    head.push(
      `<path d="M 16 0 H ${width - 16} Q ${width} 0 ${width} 16 V ${headerH} H 0 V 16 Q 0 0 16 0 Z" fill="${panelBg}"/>`,
      `<rect x="0" y="0" width="${width}" height="7" fill="${escapeXml(lineColor)}"/>`,
      `<rect x="0" y="10" width="${width}" height="2.5" fill="${escapeXml(lineColor)}" opacity="0.65"/>`,
      `<line x1="0" y1="${headerH}" x2="${width}" y2="${headerH}" stroke="${border}" stroke-width="1.2"/>`
    );
    const embX = 58;
    const embY = 55;
    const badgeCode = codePrefix.slice(0, 2).toUpperCase();
    head.push(
      `<circle cx="${embX}" cy="${embY}" r="24" fill="${bg}" stroke="${escapeXml(lineColor)}" stroke-width="6.5"/>`,
      `<text x="${embX}" y="${embY + 0.5}" text-anchor="middle" dominant-baseline="central" font-size="${badgeCode.length > 1 ? 15 : 20}" font-weight="900" fill="${textMain}">${escapeXml(badgeCode)}</text>`
    );

    const dirTitle = isEn ? `For ${destName}` : `${destName} 方面`;
    const subRange = `${badgeCode}-01 — ${badgeCode}-${String(count).padStart(2, '0')}`;
    const subLine = destSub ? `For ${destSub}  ·  ${model.line.name} (${subRange})` : `${model.line.name}  ·  ${subRange}`;
    head.push(
      `<text x="100" y="42" dominant-baseline="central" font-size="22" font-weight="800" fill="${textMain}">${escapeXml(dirTitle)}</text>`,
      `<text x="100" y="70" dominant-baseline="central" font-size="12.5" font-weight="600" fill="${textSub}">${escapeXml(subLine)}</text>`
    );

    const arrowBoxW = 78;
    const arrowBoxX = width - 34 - arrowBoxW;
    head.push(
      `<rect x="${arrowBoxX}" y="33" width="${arrowBoxW}" height="42" rx="10" fill="${escapeXml(lineColor)}"/>`,
      renderDirectionChevronSvg(arrowBoxX + arrowBoxW / 2 + (direction === 'forward' ? 3 : -3), 54, 19, direction, badgeInk, 0.96)
    );
  } else {
    // 车门动态 LCD 屏风：深蓝黑发光背光屏 + 实时「下一站 / NEXT」状态读数块
    head.push(
      `<path d="M 16 0 H ${width - 16} Q ${width} 0 ${width} 16 V ${headerH} H 0 V 16 Q 0 0 16 0 Z" fill="${panelBg}"/>`,
      `<rect x="0" y="0" width="${width}" height="4" fill="${escapeXml(lineColor)}"/>`,
      `<line x1="0" y1="${headerH}" x2="${width}" y2="${headerH}" stroke="${escapeXml(lineColor)}" stroke-opacity="0.45" stroke-width="1.5"/>`
    );

    const pillW = Math.max(66, Math.min(168, estimateLabelWidth(model.line.name, 15) + 26));
    head.push(
      `<rect x="32" y="25" width="${pillW}" height="42" rx="10" fill="${escapeXml(lineColor)}"/>`,
      `<text x="${(32 + pillW / 2).toFixed(1)}" y="46.5" text-anchor="middle" dominant-baseline="central" font-size="15" font-weight="800" fill="${badgeInk}">${escapeXml(model.line.name)}</text>`,
      `<text x="${32 + pillW + 18}" y="37" dominant-baseline="central" font-size="20" font-weight="800" fill="#f8fafc">${escapeXml(isEn ? `Bound for ${destName}` : `开往 ${destName}`)}</text>`,
      `<text x="${32 + pillW + 18}" y="63" dominant-baseline="central" font-size="12" font-weight="500" fill="#93c5fd">${escapeXml(destSub ? `Bound for ${destSub}` : isEn ? 'Live Carriage PIDS Display' : '车门动态电子线路屏 · PIDS')}</text>`
    );

    // Right digital live box: NEXT / CURRENT / SERVICE
    const boxLabel = prog.nextStop
      ? isEn
        ? 'NEXT STATION'
        : '下一站 · NEXT'
      : prog.currentStop
        ? isEn
          ? 'CURRENT · TERMINAL'
          : '本站 · 终点站'
        : isEn
          ? 'IN SERVICE'
          : '全线运营中';
    const boxMain = prog.nextStop
      ? prog.nextStop.name
      : prog.currentStop
        ? prog.currentStop.name
        : `${model.totalStations} ${isEn ? 'Stops' : '站'}`;
    const boxW = Math.max(190, Math.min(310, estimateLabelWidth(boxMain, 20) + 54));
    const boxX = width - 32 - boxW;
    const boxAccent = prog.nextStop ? accentNext : accentHere;
    head.push(
      `<rect x="${boxX}" y="16" width="${boxW}" height="60" rx="12" fill="#071021" stroke="${boxAccent}" stroke-opacity="0.7" stroke-width="1.5"/>`,
      `<circle cx="${boxX + 18}" cy="33" r="4" fill="${boxAccent}"/>`,
      `<text x="${boxX + 28}" y="33.5" dominant-baseline="central" font-size="10.5" font-weight="700" fill="${boxAccent}">${escapeXml(boxLabel)}</text>`,
      `<text x="${boxX + 18}" y="57" dominant-baseline="central" font-size="19.5" font-weight="800" fill="#ffffff">${escapeXml(boxMain)}</text>`
    );
  }

  // ==================== BODY: RAIL + PROGRESSION + NODES ====================
  const body: string[] = [];

  if (isLcd) {
    // Subtle dark screen scanline/grid framing
    body.push(
      `<line x1="28" y1="${(mainRailY - 72).toFixed(1)}" x2="${width - 28}" y2="${(mainRailY - 72).toFixed(1)}" stroke="#1e355a" stroke-opacity="0.35" stroke-dasharray="3 6"/>`,
      `<line x1="28" y1="${(mainRailY + 34).toFixed(1)}" x2="${width - 28}" y2="${(mainRailY + 34).toFixed(1)}" stroke="#1e355a" stroke-opacity="0.35" stroke-dasharray="3 6"/>`
    );
  }

  const railWidth = isMtr ? 12 : isLcd ? 10 : 11;
  const trunkStyles = model.trunkEdgeStatuses || [];

  // Render each trunk span with both passed-state greying AND section build status
  for (let i = 0; i < count - 1; i += 1) {
    const style = trunkStyles[i] || lineStyle;
    const passed = prog.edgePassed[i] || false;
    const d = `M ${trunkXs[i].toFixed(1)} ${mainRailY.toFixed(1)} L ${trunkXs[i + 1].toFixed(1)} ${mainRailY.toFixed(1)}`;
    body.push(...renderSpan(d, railWidth, style, passed, true));
  }

  // LCD glowing chevrons between current stop and next stop
  if (isLcd && prog.curIdx >= 0 && prog.nextIdx >= 0 && Math.abs(prog.nextIdx - prog.curIdx) === 1) {
    const mx = (trunkXs[prog.curIdx] + trunkXs[prog.nextIdx]) / 2;
    const dirSign = direction === 'forward' ? 1 : -1;
    [-9, 0, 9].forEach((offset, idx) => {
      const cx = mx + offset * dirSign;
      const op = (0.45 + idx * 0.25).toFixed(2);
      body.push(
        `<path d="M ${(cx - 3.5 * dirSign).toFixed(1)} ${(mainRailY - 4.5).toFixed(1)} L ${(cx + 3.5 * dirSign).toFixed(1)} ${mainRailY.toFixed(1)} L ${(cx - 3.5 * dirSign).toFixed(1)} ${(mainRailY + 4.5).toFixed(1)}" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="${op}"/>`
      );
    });
  } else if (count >= 2 && !isLcd) {
    // Subtle directional chevrons on active rail spans
    const activeSpans: number[] = [];
    for (let i = 0; i < count - 1; i += 1) {
      if (!prog.edgePassed[i] && (trunkStyles[i] || lineStyle) === 'solid') activeSpans.push(i);
    }
    const pickIdx = activeSpans.length > 0 ? activeSpans[Math.floor(activeSpans.length / 2)] : -1;
    if (pickIdx >= 0) {
      const mx = (trunkXs[pickIdx] + trunkXs[pickIdx + 1]) / 2;
      const s = direction === 'forward' ? 1 : -1;
      body.push(
        `<path d="M ${(mx - 4 * s).toFixed(1)} ${(mainRailY - 4).toFixed(1)} L ${(mx + 4 * s).toFixed(1)} ${mainRailY.toFixed(1)} L ${(mx - 4 * s).toFixed(1)} ${(mainRailY + 4).toFixed(1)}" fill="none" stroke="${badgeInk}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" opacity="0.88"/>`
      );
    }
  }

  // Loop return bar underneath transfers when line is a closed loop
  if (model.isLoop && count >= 3) {
    const loopY = mainRailY + transferFootroom + 12;
    const r = 16;
    body.push(
      `<path d="M ${x1.toFixed(1)} ${mainRailY} L ${(x1 + 24).toFixed(1)} ${mainRailY} Q ${(x1 + 24 + r).toFixed(1)} ${mainRailY} ${(x1 + 24 + r).toFixed(1)} ${mainRailY + r} L ${(x1 + 24 + r).toFixed(1)} ${loopY - r} Q ${(x1 + 24 + r).toFixed(1)} ${loopY} ${(x1 + 24).toFixed(1)} ${loopY} L ${(x0 - 24).toFixed(1)} ${loopY} Q ${(x0 - 24 - r).toFixed(1)} ${loopY} ${(x0 - 24 - r).toFixed(1)} ${loopY - r} L ${(x0 - 24 - r).toFixed(1)} ${mainRailY + r} Q ${(x0 - 24 - r).toFixed(1)} ${mainRailY} ${(x0 - 24).toFixed(1)} ${mainRailY} L ${x0.toFixed(1)} ${mainRailY}" fill="none" stroke="${escapeXml(lineColor)}" stroke-width="3.2" stroke-dasharray="7 5" opacity="0.58"/>`,
      `<rect x="${((x0 + x1) / 2 - 54).toFixed(1)}" y="${(loopY - 10).toFixed(1)}" width="108" height="20" rx="10" fill="${bg}" stroke="${escapeXml(lineColor)}" stroke-width="1.2"/>`,
      `<text x="${((x0 + x1) / 2).toFixed(1)}" y="${(loopY + 0.5).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="10" font-weight="700" fill="${textSub}">↺ ${isEn ? 'Loop line' : '环线首尾闭环'}</text>`
    );
  }

  // Render a single stop node + label according to preset & progression state
  const renderPsdStop = (
    stop: SignageStop,
    idx: number,
    sx: number,
    sy: number,
    state: StopProgressState,
    fontSize: number
  ) => {
    const isPassed = state === 'passed';
    const isCurrent = state === 'current';
    const isNext = state === 'next';
    const isTransfer = stop.transfers.length > 0;
    const isPending = stop.buildStatus === 'under-construction' || stop.buildStatus === 'planned';
    const isPlanned = stop.buildStatus === 'planned';
    const activeStroke = isPassed ? railPassed : lineColor;

    // 1) Transfer pills underneath
    body.push(
      ...renderTransferBlockSvg({
        x: sx,
        railY: sy,
        transfers: stop.transfers,
        maxShown: 4,
        tickLen: isTokyo || isGzcd ? 19 : 17,
        tickColor,
        moreBg: chipBg,
        moreInk: chipInk,
        isPassed,
        isTokyo,
        bg
      })
    );

    // 2) Station circle / emblem
    if (isPending) {
      const dash = isPlanned ? '3.4 2.6' : '4.5 2.4';
      const op = isPlanned ? '0.84' : '0.96';
      const r = isTokyo ? 12.5 : isGzcd ? 11 : stop.isTerminal ? 10 : 7.5;
      body.push(
        `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="${r}" fill="${bg}" stroke="${escapeXml(activeStroke)}" stroke-width="2.6" stroke-dasharray="${dash}" opacity="${op}"/>`
      );
      if (isTokyo) {
        const numStr = String(idx + 1).padStart(2, '0');
        const shortPrefix = codePrefix.slice(0, 2).toUpperCase();
        body.push(
          `<text x="${sx.toFixed(1)}" y="${(sy - 3.8).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="${shortPrefix.length > 1 ? 6.6 : 7.6}" font-weight="700" fill="${textPassed}" opacity="${op}">${escapeXml(shortPrefix)}</text>`,
          `<text x="${sx.toFixed(1)}" y="${(sy + 4.1).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="8.2" font-weight="800" fill="${textPassed}" opacity="${op}">${numStr}</text>`
        );
      } else if (isGzcd) {
        const numStr = String(idx + 1).padStart(2, '0');
        body.push(
          `<text x="${sx.toFixed(1)}" y="${(sy + 0.5).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="8.6" font-weight="700" fill="${textPassed}" opacity="${op}">${numStr}</text>`
        );
      }
    } else if (isTokyo) {
      const numStr = String(idx + 1).padStart(2, '0');
      const shortPrefix = codePrefix.slice(0, 2).toUpperCase();
      const fillC = isCurrent ? lineColor : bg;
      const codeInk = isCurrent ? badgeInk : isPassed ? textPassed : textMain;
      if (isCurrent) {
        body.push(
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="17.5" fill="none" stroke="${accentHere}" stroke-width="2.2" opacity="0.88"/>`
        );
      }
      body.push(
        `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="13.2" fill="${escapeXml(fillC)}" stroke="${escapeXml(activeStroke)}" stroke-width="3.6"/>`,
        `<text x="${sx.toFixed(1)}" y="${(sy - 4.1).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="${shortPrefix.length > 1 ? 6.8 : 7.8}" font-weight="800" fill="${codeInk}">${escapeXml(shortPrefix)}</text>`,
        `<text x="${sx.toFixed(1)}" y="${(sy + 4.3).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="8.6" font-weight="900" fill="${codeInk}">${numStr}</text>`
      );
    } else if (isGzcd) {
      const numStr = String(idx + 1).padStart(2, '0');
      const fillC = isCurrent ? lineColor : bg;
      const numInk = isCurrent ? badgeInk : isPassed ? textPassed : textMain;
      if (isCurrent) {
        body.push(
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="15.2" fill="none" stroke="${accentHere}" stroke-width="2.2" opacity="0.9"/>`
        );
      }
      body.push(
        `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="11.2" fill="${escapeXml(fillC)}" stroke="${escapeXml(activeStroke)}" stroke-width="${isTransfer ? 3.2 : 2.6}"/>`,
        `<text x="${sx.toFixed(1)}" y="${(sy + 0.5).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="9" font-weight="800" fill="${numInk}">${numStr}</text>`
      );
    } else {
      // MTR / BJSH / LCD classic crisp node geometry
      if (isCurrent) {
        body.push(
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="14.5" fill="${accentHere}" fill-opacity="0.18" stroke="${accentHere}" stroke-width="2.2"/>`,
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="8.8" fill="${accentHere}" stroke="${bg}" stroke-width="2.4"/>`,
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="3.4" fill="#ffffff"/>`
        );
      } else if (isNext && isLcd) {
        body.push(
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="13.5" fill="${accentNext}" fill-opacity="0.22" stroke="${accentNext}" stroke-width="2"/>`,
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="8" fill="${bg}" stroke="${accentNext}" stroke-width="3"/>`,
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="3.2" fill="${accentNext}"/>`
        );
      } else if (stop.isTerminal) {
        body.push(
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="10.2" fill="${escapeXml(activeStroke)}" stroke="${bg}" stroke-width="2.4"/>`,
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="4" fill="${bg}"/>`
        );
      } else if (isTransfer) {
        body.push(
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="9.5" fill="${bg}" stroke="${isPassed ? railPassed : ringInk}" stroke-width="2.8"/>`,
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="4.6" fill="${bg}" stroke="${escapeXml(activeStroke)}" stroke-width="2.2"/>`
        );
      } else {
        body.push(
          `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="7.2" fill="${bg}" stroke="${escapeXml(activeStroke)}" stroke-width="3.2"/>`
        );
      }
    }

    // 3) Current-station "本站 / HERE" or LCD "NEXT" micro-locator badge
    if (isCurrent) {
      const tagText = isTokyo
        ? isEn
          ? 'HERE'
          : '現在地'
        : isEn
          ? 'HERE'
          : '本站';
      const tagW = Math.max(38, estimateLabelWidth(tagText, 9.5) + 14);
      const tagY = sy - (isTokyo || isGzcd ? 34 : 31);
      body.push(
        `<rect x="${(sx - tagW / 2).toFixed(1)}" y="${(tagY - 9).toFixed(1)}" width="${tagW}" height="18" rx="9" fill="${accentHere}"/>`,
        `<path d="M ${(sx - 4).toFixed(1)} ${(tagY + 8.5).toFixed(1)} L ${sx.toFixed(1)} ${(tagY + 13.5).toFixed(1)} L ${(sx + 4).toFixed(1)} ${(tagY + 8.5).toFixed(1)} Z" fill="${accentHere}"/>`,
        `<text x="${sx.toFixed(1)}" y="${(tagY + 0.4).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="9.5" font-weight="800" fill="${isLcd ? '#042f2e' : '#ffffff'}">${escapeXml(tagText)}</text>`
      );
    } else if (isNext && isLcd) {
      const tagY = sy - 29;
      body.push(
        `<rect x="${(sx - 21).toFixed(1)}" y="${(tagY - 8.5).toFixed(1)}" width="42" height="17" rx="8.5" fill="${accentNext}"/>`,
        `<text x="${sx.toFixed(1)}" y="${(tagY + 0.3).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="9" font-weight="900" fill="#0f172a">NEXT</text>`
      );
    }

    // 4) Angled station label (+ bilingual subName + badges)
    const angle = -42;
    const baseOffsetY = isCurrent
      ? isTokyo
        ? 58
        : 55
      : isNext && isLcd
        ? 49
        : isTokyo
          ? 23
          : isGzcd
            ? 21
            : 18;
    const ty = sy - baseOffsetY;
    const labelColor = isPassed ? textPassed : isCurrent ? (isLcd ? '#22d3ee' : textMain) : textMain;
    const subColor = isPassed ? textPassed : textSub;
    const weight = isCurrent || stop.isTerminal || isTransfer ? 800 : 600;
    const visibleSub = showSubNames && stop.subName ? stop.subName : '';
    const subFs = Math.max(9.5, Number((fontSize - 3.5).toFixed(1)));
    const opacityAttr = isPassed ? ' opacity="0.72"' : isPending ? ' opacity="0.86"' : '';
    const mainLocalY = visibleSub ? -4 : 0;

    const inner: string[] = [
      `<text x="0" y="${mainLocalY.toFixed(1)}" text-anchor="start" dominant-baseline="central" font-size="${fontSize}" font-weight="${weight}" fill="${labelColor}"${opacityAttr}>${escapeXml(stop.name)}</text>`
    ];
    if (visibleSub) {
      inner.push(
        `<text x="0" y="${(subFs * 0.94).toFixed(1)}" text-anchor="start" dominant-baseline="central" font-size="${subFs}" font-weight="500" fill="${subColor}"${opacityAttr}>${escapeXml(visibleSub)}</text>`
      );
    }
    if (stop.badges && stop.badges.length > 0) {
      const nameW = estimateLabelWidth(stop.name, fontSize);
      const badgeSize = Math.max(12, Math.round(fontSize * 1.04));
      inner.push(
        buildStationBadgesSvg(stop.badges, nameW + 7, mainLocalY - badgeSize / 2, badgeSize, 5.5, {
          isDark,
          counterRotateDeg: -angle
        })
      );
    }
    body.push(`<g transform="translate(${sx.toFixed(1)} ${ty.toFixed(1)}) rotate(${angle})">${inner.join('')}</g>`);
  };

  // Branches (if line has Y-branch)
  branchLayouts.forEach(({ branch, anchorX, bendX, startY, stopXs }) => {
    const firstX = stopXs[0] ?? bendX + 34;
    const elbowPreX = bendX - 8;
    const elbowPreY = startY - 14;
    const elbowPostX = Math.min(firstX, bendX + 14);
    const elbowD = `M ${anchorX.toFixed(1)} ${mainRailY.toFixed(1)} L ${elbowPreX.toFixed(1)} ${elbowPreY.toFixed(1)} Q ${bendX.toFixed(1)} ${startY.toFixed(1)} ${elbowPostX.toFixed(1)} ${startY.toFixed(1)} L ${firstX.toFixed(1)} ${startY.toFixed(1)}`;
    body.push(...renderSpan(elbowD, 7.5, branch.edgeStatuses?.[0] || lineStyle, false, false));
    for (let i = 0; i < stopXs.length - 1; i += 1) {
      body.push(
        ...renderSpan(
          `M ${stopXs[i].toFixed(1)} ${startY.toFixed(1)} L ${stopXs[i + 1].toFixed(1)} ${startY.toFixed(1)}`,
          7.5,
          branch.edgeStatuses?.[i + 1] || lineStyle,
          false,
          false
        )
      );
    }
    branch.stops.forEach((stop, sIdx) => {
      renderPsdStop(stop, count + sIdx, stopXs[sIdx], startY, 'upcoming', 12.5);
    });
  });

  // Render trunk stops
  const trunkFontSize = count > 26 ? 12.5 : 13.5;
  model.trunk.forEach((stop, idx) => {
    renderPsdStop(stop, idx, trunkXs[idx], mainRailY, prog.stopStates[idx], trunkFontSize);
  });

  // ==================== FOOTER ====================
  const footY = height - footerH;
  const presetMeta = SIGNAGE_STYLE_PRESETS.find((p) => p.id === stylePreset);
  const leftMeta = [
    mapName,
    model.line.name,
    presetMeta ? (isEn ? presetMeta.labelEn : presetMeta.labelZh) : ''
  ]
    .filter(Boolean)
    .join(' · ');
  const rightLegendParts: string[] = [];
  if (prog.curIdx >= 0) rightLegendParts.push(isEn ? 'Grey = Passed' : '灰显 = 已过站');
  if (model.hasUnderConstruction) rightLegendParts.push(isEn ? 'Hollow = U/C' : '空虚线 = 在建');
  if (model.hasPlanned) rightLegendParts.push(isEn ? 'Dashed = Planned' : '虚线 = 规划');
  if (rightLegendParts.length === 0) {
    rightLegendParts.push(isEn ? 'TransitCanvas · PSD Signage' : 'TransitCanvas · 屏蔽门导视牌');
  }
  const foot: string[] = [
    `<line x1="28" y1="${footY}" x2="${width - 28}" y2="${footY}" stroke="${border}" stroke-width="1"/>`,
    `<text x="34" y="${footY + 18}" dominant-baseline="central" font-size="11" font-weight="600" fill="${textSub}">${escapeXml(leftMeta)}</text>`,
    `<text x="${width - 34}" y="${footY + 18}" text-anchor="end" dominant-baseline="central" font-size="11" font-weight="600" fill="${textSub}">${escapeXml(rightLegendParts.join('  ·  '))}</text>`
  ];

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family='${fontStack}'>`,
    ...head,
    ...body,
    ...foot,
    `</svg>`
  ].join('\n');
}
