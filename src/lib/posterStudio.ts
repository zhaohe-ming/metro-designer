// 全网成品海报排版引擎（Poster Studio）：
// 基于无损矢量引擎 buildMetroSvg 与图例模型 computeMapLegendModel，提供 5 种社媒/打印画幅预设
// （小红书 3:4、壁纸 16:9、方图 1:1、A3 竖版/横版）与 4 套经典轨交海报版式
// （美术馆画廊、伦敦/港铁底栏、纽约/瑞士国际主义、暗夜霓虹展板），所见即所得输出高清 PNG 与矢量 SVG。

import { isJunctionStation, Line, MapSettings, normalizeMapSettings, Section, Station } from '../types';
import { buildMetroSvg } from './exportSvg';
import { buildTrackStyleSvgPaths } from './lineTrackStyle';
import { computeMapLegendModel, resolveEffectiveLegendSettings } from './mapLegend';
import { deriveLineCodePrefix } from './psdSignage';

export type PosterAspectPreset =
  | 'xhs_3_4'
  | 'wide_16_9'
  | 'square_1_1'
  | 'a3_portrait'
  | 'a3_landscape';

export type PosterTemplateId = 'editorial' | 'classic' | 'swiss' | 'midnight';

export interface PosterAspectMeta {
  id: PosterAspectPreset;
  width: number;
  height: number;
  labelZh: string;
  labelEn: string;
  ratioLabel: string;
}

export const POSTER_ASPECT_PRESETS: readonly PosterAspectMeta[] = [
  { id: 'xhs_3_4', width: 1200, height: 1600, labelZh: '小红书竖版', labelEn: 'Portrait 3:4', ratioLabel: '3:4' },
  { id: 'wide_16_9', width: 1600, height: 900, labelZh: '横版封面', labelEn: 'Widescreen', ratioLabel: '16:9' },
  { id: 'square_1_1', width: 1400, height: 1400, labelZh: '方图海报', labelEn: 'Square', ratioLabel: '1:1' },
  { id: 'a3_portrait', width: 1240, height: 1754, labelZh: 'A3 打印竖版', labelEn: 'A3 Portrait', ratioLabel: 'A3 竖' },
  { id: 'a3_landscape', width: 1754, height: 1240, labelZh: 'A3 打印横版', labelEn: 'A3 Landscape', ratioLabel: 'A3 横' }
];

export interface PosterTemplateMeta {
  id: PosterTemplateId;
  labelZh: string;
  labelEn: string;
  descZh: string;
  descEn: string;
  isDark: boolean;
  swatchBg: string;
  swatchAccent: string;
}

export const POSTER_TEMPLATES: readonly PosterTemplateMeta[] = [
  {
    id: 'editorial',
    labelZh: '美术馆画廊',
    labelEn: 'Editorial',
    descZh: '暖纸留白装裱 + 顶部双语题头 + 底部精炼图例',
    descEn: 'Archival warm-paper mat frame with refined title & footer legend',
    isDark: false,
    swatchBg: '#f6f3ec',
    swatchAccent: '#1e293b'
  },
  {
    id: 'classic',
    labelZh: '伦敦 / 港铁经典',
    labelEn: 'Classic System',
    descZh: '最大化线网视野 + 底部通栏官方图例信息带',
    descEn: 'Maximized network diagram with iconic full-width bottom key bar',
    isDark: false,
    swatchBg: '#ffffff',
    swatchAccent: '#1d4ed8'
  },
  {
    id: 'swiss',
    labelZh: '瑞士 / 纽约粗体',
    labelEn: 'Swiss Bold',
    descZh: '粗顶栏分割 + 超大无衬线标题 + 线路圆徽阵列',
    descEn: 'Heavy top rule, oversized bold display title & circular line bullets',
    isDark: false,
    swatchBg: '#fafafa',
    swatchAccent: '#0f172a'
  },
  {
    id: 'midnight',
    labelZh: '暗夜霓虹展板',
    labelEn: 'Midnight',
    descZh: '深海蓝黑底 + 荧光线路色带 + 银灰高级排印',
    descEn: 'Deep midnight stage with luminous lines & crisp silver typography',
    isDark: true,
    swatchBg: '#070e1c',
    swatchAccent: '#38bdf8'
  }
];

export interface PosterStudioConfig {
  aspect: PosterAspectPreset;
  template: PosterTemplateId;
  title: string;
  subtitle: string;
  edition: string;
  watermark: string;
  showLegend: boolean;
  showStats: boolean;
  showCompass: boolean;
  /** 0 ~ 24：线网在画框内部额外留白百分比 */
  mapPaddingPct: number;
}

export interface BuildPosterSvgParams {
  lines: Line[];
  stations: Station[];
  sections: Section[];
  mapSettings: MapSettings;
  config: PosterStudioConfig;
  language?: 'zh-CN' | 'en-US';
  forceBrandWatermark?: boolean;
}

const escapeXml = (value: string): string =>
  String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;'
  }[ch] || ch));

function fmt(n: number): string {
  return (Math.round(n * 100) / 100).toString();
}

function estimateWidth(text: string, fontSize: number): number {
  let units = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c > 0x2e7f) units += 1.02;
    else if ((c >= 65 && c <= 90) || c === 77 || c === 87) units += 0.68;
    else units += 0.56;
  }
  return Math.ceil(units * fontSize);
}

function contrastInk(hex: string): '#0f172a' | '#ffffff' {
  const clean = (hex || '').replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#ffffff';
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return lum > 0.44 ? '#0f172a' : '#ffffff';
}

function truncateText(text: string, maxChars: number): string {
  const s = (text || '').trim();
  if (s.length <= maxChars) return s;
  return `${s.slice(0, Math.max(1, maxChars - 1))}…`;
}

function renderCompassSvg(cx: number, cy: number, r: number, ink: string, muted: string): string {
  return [
    `<g transform="translate(${fmt(cx)} ${fmt(cy)})">`,
    `<circle cx="0" cy="0" r="${fmt(r)}" fill="none" stroke="${muted}" stroke-width="1.2" opacity="0.55"/>`,
    `<polygon points="0,${fmt(-r + 3)} ${fmt(r * 0.24)},0 0,${fmt(-r * 0.22)}" fill="${ink}"/>`,
    `<polygon points="0,${fmt(-r + 3)} ${fmt(-r * 0.24)},0 0,${fmt(-r * 0.22)}" fill="${ink}" opacity="0.38"/>`,
    `<polygon points="0,${fmt(r - 3)} ${fmt(r * 0.2)},0 0,${fmt(r * 0.22)}" fill="${muted}" opacity="0.5"/>`,
    `<polygon points="0,${fmt(r - 3)} ${fmt(-r * 0.2)},0 0,${fmt(r * 0.22)}" fill="${muted}" opacity="0.28"/>`,
    `<text x="0" y="${fmt(-r - 5)}" text-anchor="middle" font-size="9.5" font-weight="800" fill="${ink}" letter-spacing="0.06em">N</text>`,
    `</g>`
  ].join('');
}

function extractInnerMapSvg(svgString: string): {
  viewBox: [number, number, number, number];
  inner: string;
} {
  const vbMatch = svgString.match(/viewBox="([^"]+)"/);
  let viewBox: [number, number, number, number] = [0, 0, 1200, 800];
  if (vbMatch) {
    const nums = vbMatch[1].trim().split(/\s+/).map(Number);
    if (nums.length === 4 && nums.every(Number.isFinite)) {
      viewBox = [nums[0], nums[1], Math.max(1, nums[2]), Math.max(1, nums[3])];
    }
  }
  const openEnd = svgString.indexOf('>', svgString.indexOf('<svg'));
  const closeStart = svgString.lastIndexOf('</svg>');
  const inner =
    openEnd >= 0 && closeStart > openEnd ? svgString.slice(openEnd + 1, closeStart) : '';
  return { viewBox, inner };
}

/**
 * Render a multi-column vector legend grid inside the given bounding rectangle.
 */
function renderPosterLegendBlock(params: {
  x: number;
  y: number;
  width: number;
  maxHeight: number;
  lines: Line[];
  stations: Station[];
  sections: Section[];
  mapSettings: MapSettings;
  isDark: boolean;
  surfaceBg: string;
  textMain: string;
  textSub: string;
  border: string;
  isEn: boolean;
}): { markup: string; usedHeight: number } {
  const {
    x,
    y,
    width,
    maxHeight,
    lines,
    stations,
    sections,
    mapSettings,
    isDark,
    surfaceBg,
    textMain,
    textSub,
    border,
    isEn
  } = params;

  const legendModel = computeMapLegendModel({
    lines,
    stations,
    sections,
    mapSettings,
    language: isEn ? 'en-US' : 'zh-CN'
  });

  if (legendModel.lines.length === 0) {
    return { markup: '', usedHeight: 0 };
  }

  const rowH = 22;
  const maxSymbolH = legendModel.symbols.length > 0 ? 24 : 0;
  const availRowsH = Math.max(rowH, maxHeight - maxSymbolH - 6);
  const maxRows = Math.max(1, Math.floor(availRowsH / rowH));

  // Choose balanced column count fitting nicely inside width
  const minColW = 148;
  const maxColsByWidth = Math.max(2, Math.min(6, Math.floor(width / minColW)));
  let cols = Math.min(maxColsByWidth, Math.max(2, Math.ceil(legendModel.lines.length / maxRows)));
  const maxShownLines = cols * maxRows;
  const shownLines =
    legendModel.lines.length > maxShownLines
      ? legendModel.lines.slice(0, maxShownLines - 1)
      : legendModel.lines;
  const hiddenCount = legendModel.lines.length - shownLines.length;
  const actualRows = Math.ceil((shownLines.length + (hiddenCount > 0 ? 1 : 0)) / cols);
  const colW = width / cols;

  const parts: string[] = [];
  shownLines.forEach((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const ix = x + col * colW;
    const iy = y + row * rowH;
    const swX1 = ix;
    const swX2 = ix + 24;
    const swY = iy + 11;
    parts.push(
      ...buildTrackStyleSvgPaths(`M ${fmt(swX1)} ${fmt(swY)} L ${fmt(swX2)} ${fmt(swY)}`, {
        color: item.color,
        lineStyle: item.lineStyle,
        baseWidth: 4.5,
        isDark,
        surfaceColor: surfaceBg,
        presetCasingWidth: 0
      }),
      `<text x="${fmt(swX2 + 8)}" y="${fmt(swY + 0.5)}" dominant-baseline="central" font-size="11.5" font-weight="650" fill="${textMain}">${escapeXml(truncateText(item.name, Math.max(8, Math.floor((colW - 44) / 11))))}</text>`
    );
  });

  if (hiddenCount > 0) {
    const idx = shownLines.length;
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const ix = x + col * colW;
    const iy = y + row * rowH;
    parts.push(
      `<text x="${fmt(ix)}" y="${fmt(iy + 11.5)}" dominant-baseline="central" font-size="11" font-weight="600" fill="${textSub}">${escapeXml(isEn ? `+${hiddenCount} more lines` : `另含 ${hiddenCount} 条线路`)}</text>`
    );
  }

  let cursorY = y + actualRows * rowH;

  // Compact key symbols strip underneath (transfer / under-construction / planned / walk transfer)
  if (legendModel.symbols.length > 0 && cursorY + 20 <= y + maxHeight) {
    cursorY += 6;
    parts.push(`<line x1="${fmt(x)}" y1="${fmt(cursorY)}" x2="${fmt(x + width)}" y2="${fmt(cursorY)}" stroke="${border}" stroke-width="1" opacity="0.65"/>`);
    const symY = cursorY + 14;
    let sx = x;
    legendModel.symbols.forEach((sym) => {
      const label = sym.label;
      const itemW = 24 + estimateWidth(label, 10.5) + 18;
      if (sx + itemW > x + width + 4) return;
      if (sym.kind === 'interchange') {
        parts.push(
          `<circle cx="${fmt(sx + 8)}" cy="${fmt(symY)}" r="5.5" fill="${surfaceBg}" stroke="${textMain}" stroke-width="1.8"/>`,
          `<circle cx="${fmt(sx + 8)}" cy="${fmt(symY)}" r="2.2" fill="${textMain}"/>`
        );
      } else if (sym.kind === 'out-of-station-transfer') {
        parts.push(
          `<line x1="${fmt(sx + 1)}" y1="${fmt(symY)}" x2="${fmt(sx + 18)}" y2="${fmt(symY)}" stroke="${textSub}" stroke-width="2" stroke-dasharray="3.5 2.5"/>`
        );
      } else if (sym.kind === 'under-construction') {
        parts.push(
          ...buildTrackStyleSvgPaths(`M ${fmt(sx + 1)} ${fmt(symY)} L ${fmt(sx + 19)} ${fmt(symY)}`, {
            color: textSub,
            lineStyle: 'under-construction',
            baseWidth: 3.6,
            isDark,
            surfaceColor: surfaceBg,
            presetCasingWidth: 0
          })
        );
      } else if (sym.kind === 'planned') {
        parts.push(
          `<line x1="${fmt(sx + 1)}" y1="${fmt(symY)}" x2="${fmt(sx + 19)}" y2="${fmt(symY)}" stroke="${textSub}" stroke-width="2.6" stroke-dasharray="5 3.5" opacity="0.82"/>`
        );
      } else {
        parts.push(
          `<circle cx="${fmt(sx + 8)}" cy="${fmt(symY)}" r="4.2" fill="${surfaceBg}" stroke="${textSub}" stroke-width="2"/>`
        );
      }
      parts.push(
        `<text x="${fmt(sx + 24)}" y="${fmt(symY + 0.4)}" dominant-baseline="central" font-size="10.5" font-weight="550" fill="${textSub}">${escapeXml(label)}</text>`
      );
      sx += itemW;
    });
    cursorY = symY + 10;
  }

  return { markup: parts.join('\n'), usedHeight: cursorY - y };
}

/**
 * Build a complete print/social-ready full-network Poster SVG.
 */
export function buildPosterSvg(params: BuildPosterSvgParams): string {
  const {
    lines,
    stations,
    sections,
    mapSettings,
    config,
    language = 'zh-CN',
    forceBrandWatermark = false
  } = params;
  const isEn = language === 'en-US';
  const aspectMeta =
    POSTER_ASPECT_PRESETS.find((a) => a.id === config.aspect) || POSTER_ASPECT_PRESETS[0];
  const tplMeta =
    POSTER_TEMPLATES.find((t) => t.id === config.template) || POSTER_TEMPLATES[0];

  const W = aspectMeta.width;
  const H = aspectMeta.height;
  const isWide = W > H;
  const isDark = tplMeta.isDark;

  const fontSans =
    '"HarmonyOS Sans SC","PingFang SC","Microsoft YaHei UI","Microsoft YaHei","Helvetica Neue",Inter,-apple-system,sans-serif';
  const fontDisplay =
    '"HarmonyOS Sans SC","PingFang SC","Noto Sans SC","Helvetica Neue",Arial,sans-serif';

  // Palette per poster template
  const palette = (() => {
    switch (config.template) {
      case 'editorial':
        return {
          outerBg: '#f5f2ea',
          stageBg: '#ffffff',
          footerBg: '#f5f2ea',
          border: '#d6d0c2',
          accent: '#1e293b',
          textMain: '#0f172a',
          textSub: '#57534e',
          badgeBg: '#e7e2d6',
          badgeText: '#1c1917'
        };
      case 'classic':
        return {
          outerBg: '#ffffff',
          stageBg: '#f8fafc',
          footerBg: '#ffffff',
          border: '#cbd5e1',
          accent: '#1d4ed8',
          textMain: '#0f172a',
          textSub: '#475569',
          badgeBg: '#eff6ff',
          badgeText: '#1d4ed8'
        };
      case 'swiss':
        return {
          outerBg: '#fafafa',
          stageBg: '#ffffff',
          footerBg: '#fafafa',
          border: '#0f172a',
          accent: '#0f172a',
          textMain: '#09090b',
          textSub: '#52525b',
          badgeBg: '#09090b',
          badgeText: '#ffffff'
        };
      case 'midnight':
      default:
        return {
          outerBg: '#060c18',
          stageBg: '#0b1220',
          footerBg: '#0a1222',
          border: '#1e2f4d',
          accent: '#38bdf8',
          textMain: '#f8fafc',
          textSub: '#94a3b8',
          badgeBg: '#13223b',
          badgeText: '#7dd3fc'
        };
    }
  })();

  const realStationCount = stations.filter((s) => !isJunctionStation(s)).length;
  const activeLines = lines.filter((l) => l.stationIds.length > 0 || sections.some((s) => s.lineId === l.id));
  const titleText = config.title.trim() || (isEn ? 'Rail Transit Network' : '城市轨道交通线网图');
  const subtitleText =
    config.subtitle.trim() || (isEn ? 'URBAN RAIL TRANSIT SYSTEM MAP' : 'RAIL TRANSIT SYSTEM MAP');
  const editionText = config.edition.trim();
  const creditText = forceBrandWatermark
    ? config.watermark.trim() && !/transitcanvas/i.test(config.watermark)
      ? `${config.watermark.trim()} · TransitCanvas`
      : 'Made with TransitCanvas'
    : config.watermark.trim();
  const statsText = isEn
    ? `${activeLines.length} Lines · ${realStationCount} Stations`
    : `${activeLines.length} 条线路 · ${realStationCount} 座车站`;

  // Compute structural regions (outer margin, header height, footer height, map stage rect)
  const pad = config.template === 'classic' ? (isWide ? 36 : 44) : isWide ? 48 : 56;
  const innerW = W - pad * 2;
  const showLegend = config.showLegend && activeLines.length > 0;
  const legendEstRows = showLegend
    ? Math.min(isWide ? 3 : 4, Math.max(1, Math.ceil(activeLines.length / (isWide ? 5 : 4))))
    : 0;
  const legendBlockH = showLegend ? legendEstRows * 22 + 34 : 0;

  let headerH = 0;
  let footerH = 0;
  if (config.template === 'classic') {
    headerH = 0;
    footerH = Math.max(isWide ? 148 : 178, legendBlockH + 46);
  } else if (config.template === 'swiss') {
    headerH = isWide ? 116 : 138;
    footerH = Math.max(54, showLegend ? legendBlockH + 34 : 54);
  } else if (config.template === 'midnight') {
    headerH = isWide ? 104 : 122;
    footerH = Math.max(54, showLegend ? legendBlockH + 34 : 54);
  } else {
    // editorial
    headerH = isWide ? 106 : 126;
    footerH = Math.max(56, showLegend ? legendBlockH + 36 : 56);
  }

  const stageX = pad;
  const stageY = pad + headerH;
  const stageW = innerW;
  const stageH = Math.max(240, H - pad * 2 - headerH - footerH - (headerH > 0 ? 16 : 0) - 16);
  const footerY = stageY + stageH + 16;

  // Build lossless inner network SVG without duplicate floating legend
  const innerSettings = normalizeMapSettings({
    ...mapSettings,
    canvasTheme: isDark ? 'dark' : 'light',
    legend: {
      ...resolveEffectiveLegendSettings(mapSettings.legend),
      visible: false,
      includeInExport: false
    }
  });

  const rawMapSvg =
    realStationCount > 0
      ? buildMetroSvg({
          lines,
          stations,
          sections,
          mapSettings: innerSettings,
          backgroundColor: palette.stageBg,
          mapName: titleText,
          language
        })
      : '';

  const extracted = rawMapSvg ? extractInnerMapSvg(rawMapSvg) : null;
  const extraPadRatio = Math.max(0, Math.min(0.3, (config.mapPaddingPct || 0) / 100));

  const layers: string[] = [];

  // 1) Outer poster canvas
  layers.push(`<rect width="${W}" height="${H}" fill="${palette.outerBg}"/>`);

  // Decorative top chromatic line bar for midnight & editorial
  if (config.template === 'midnight') {
    const ribbonColors = activeLines.length > 0 ? activeLines.slice(0, 8).map((l) => l.color) : ['#38bdf8', '#818cf8', '#34d399'];
    const segW = W / ribbonColors.length;
    ribbonColors.forEach((c, i) => {
      layers.push(`<rect x="${fmt(i * segW)}" y="0" width="${fmt(segW + 0.5)}" height="6" fill="${escapeXml(c)}"/>`);
    });
  } else if (config.template === 'swiss') {
    layers.push(`<rect x="${pad}" y="${pad}" width="${innerW}" height="10" fill="${palette.accent}"/>`);
  }

  // 2) Top Header (editorial / swiss / midnight)
  if (headerH > 0) {
    const titleY = config.template === 'swiss' ? pad + 56 : pad + 38;
    const titleSize = config.template === 'swiss' ? (isWide ? 40 : 46) : isWide ? 34 : 38;
    const titleWMax = config.template === 'swiss' ? innerW * 0.62 : innerW * 0.72;
    const rawTitleW = estimateWidth(titleText, titleSize);
    const titleFit = rawTitleW > titleWMax ? ` textLength="${fmt(titleWMax)}" lengthAdjust="spacingAndGlyphs"` : '';

    layers.push(
      `<text x="${pad}" y="${titleY}" dominant-baseline="central" font-family='${fontDisplay}' font-size="${titleSize}" font-weight="${config.template === 'swiss' ? 900 : 800}" letter-spacing="${config.template === 'swiss' ? '-0.02em' : '0.01em'}" fill="${palette.textMain}"${titleFit}>${escapeXml(titleText)}</text>`,
      `<text x="${pad}" y="${titleY + (isWide ? 34 : 38)}" dominant-baseline="central" font-size="13.5" font-weight="600" letter-spacing="0.09em" fill="${palette.textSub}">${escapeXml(subtitleText)}</text>`
    );

    if (config.template === 'swiss') {
      // Top-right grid of iconic circular line bullets (MTA / Swiss inspired)
      const bulletLines = activeLines.slice(0, 12);
      const bR = 14;
      const bGap = 7;
      const perRow = Math.min(6, Math.max(1, bulletLines.length));
      const totalRowW = perRow * (bR * 2) + Math.max(0, perRow - 1) * bGap;
      const startBx = pad + innerW - totalRowW + bR;
      const startBy = pad + 44;
      bulletLines.forEach((l, idx) => {
        const col = idx % 6;
        const row = Math.floor(idx / 6);
        const cx = startBx + col * (bR * 2 + bGap);
        const cy = startBy + row * (bR * 2 + bGap);
        const code = deriveLineCodePrefix(l.name).slice(0, 2);
        const ink = contrastInk(l.color);
        layers.push(
          `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${bR}" fill="${escapeXml(l.color)}"/>`,
          `<text x="${fmt(cx)}" y="${fmt(cy + 0.5)}" text-anchor="middle" dominant-baseline="central" font-size="${code.length > 1 ? 10 : 12.5}" font-weight="800" fill="${ink}">${escapeXml(code)}</text>`
        );
      });
    } else {
      // Right-aligned edition pill + stats + compass for editorial & midnight
      let rightX = pad + innerW;
      if (config.showCompass) {
        layers.push(renderCompassSvg(rightX - 20, pad + 52, 18, palette.textMain, palette.textSub));
        rightX -= 56;
      }
      if (editionText) {
        const edW = Math.max(76, estimateWidth(editionText, 11.5) + 22);
        layers.push(
          `<rect x="${fmt(rightX - edW)}" y="${pad + 22}" width="${edW}" height="26" rx="13" fill="${palette.badgeBg}"/>`,
          `<text x="${fmt(rightX - edW / 2)}" y="${pad + 35.5}" text-anchor="middle" dominant-baseline="central" font-size="11.5" font-weight="700" letter-spacing="0.06em" fill="${palette.badgeText}">${escapeXml(editionText)}</text>`
        );
      }
      if (config.showStats) {
        layers.push(
          `<text x="${rightX}" y="${pad + 70}" text-anchor="end" dominant-baseline="central" font-size="12.5" font-weight="600" fill="${palette.textSub}">${escapeXml(statsText)}</text>`
        );
      }
    }
  }

  // 3) Map Stage Container + Embedded Lossless Vector Network
  const stageRadius = config.template === 'swiss' ? 0 : config.template === 'classic' ? 10 : 12;
  const clipId = `poster-stage-clip-${config.template}`;
  layers.push(
    `<defs><clipPath id="${clipId}"><rect x="${fmt(stageX)}" y="${fmt(stageY)}" width="${fmt(stageW)}" height="${fmt(stageH)}" rx="${stageRadius}"/></clipPath></defs>`,
    `<rect x="${fmt(stageX)}" y="${fmt(stageY)}" width="${fmt(stageW)}" height="${fmt(stageH)}" rx="${stageRadius}" fill="${palette.stageBg}" stroke="${palette.border}" stroke-width="${config.template === 'swiss' ? '2' : '1.2'}"/>`
  );

  if (extracted && extracted.inner) {
    const [vx, vy, vw, vh] = extracted.viewBox;
    const padX = vw * extraPadRatio;
    const padY = vh * extraPadRatio;
    const nvx = vx - padX;
    const nvy = vy - padY;
    const nvw = vw + padX * 2;
    const nvh = vh + padY * 2;
    layers.push(
      `<g clip-path="url(#${clipId})">`,
      `<svg x="${fmt(stageX)}" y="${fmt(stageY)}" width="${fmt(stageW)}" height="${fmt(stageH)}" viewBox="${fmt(nvx)} ${fmt(nvy)} ${fmt(nvw)} ${fmt(nvh)}" preserveAspectRatio="xMidYMid meet">`,
      extracted.inner,
      `</svg>`,
      `</g>`
    );
  } else {
    layers.push(
      `<text x="${fmt(stageX + stageW / 2)}" y="${fmt(stageY + stageH / 2)}" text-anchor="middle" dominant-baseline="central" font-size="16" font-weight="600" fill="${palette.textSub}">${escapeXml(isEn ? 'Draw lines and stations on the canvas to preview your poster.' : '在画布中绘制线路与站点后，即可实时预览全网成品海报。')}</text>`
    );
  }

  // 4) Footer / Classic Bottom System Info Bar
  if (config.template === 'classic') {
    // London / MTR style full-width bottom info band
    const leftBandW = isWide ? 390 : 320;
    layers.push(
      `<line x1="${pad}" y1="${fmt(footerY)}" x2="${pad + innerW}" y2="${fmt(footerY)}" stroke="${palette.textMain}" stroke-width="3"/>`
    );

    // Classic stylized roundel emblem on far left
    const rCx = pad + 26;
    const rCy = footerY + 42;
    const emblemColor = activeLines[0]?.color || '#1d4ed8';
    layers.push(
      `<circle cx="${rCx}" cy="${rCy}" r="20" fill="none" stroke="${escapeXml(emblemColor)}" stroke-width="6"/>`,
      `<rect x="${rCx - 25}" y="${rCy - 5.5}" width="50" height="11" rx="2" fill="${palette.textMain}"/>`
    );

    const classicTitleW = leftBandW - 72;
    const classicTitleFs = isWide ? 24 : 23;
    const classicFit =
      estimateWidth(titleText, classicTitleFs) > classicTitleW
        ? ` textLength="${fmt(classicTitleW)}" lengthAdjust="spacingAndGlyphs"`
        : '';
    layers.push(
      `<text x="${pad + 64}" y="${footerY + 34}" dominant-baseline="central" font-family='${fontDisplay}' font-size="${classicTitleFs}" font-weight="800" fill="${palette.textMain}"${classicFit}>${escapeXml(titleText)}</text>`,
      `<text x="${pad + 64}" y="${footerY + 60}" dominant-baseline="central" font-size="11.5" font-weight="600" letter-spacing="0.06em" fill="${palette.textSub}">${escapeXml(truncateText(subtitleText, 36))}</text>`
    );

    const metaRow = [editionText, config.showStats ? statsText : ''].filter(Boolean).join('  ·  ');
    if (metaRow) {
      layers.push(
        `<text x="${pad}" y="${footerY + 96}" dominant-baseline="central" font-size="11.5" font-weight="650" fill="${palette.textSub}">${escapeXml(metaRow)}</text>`
      );
    }
    if (creditText) {
      layers.push(
        `<text x="${pad}" y="${footerY + footerH - 12}" dominant-baseline="central" font-size="11" font-weight="600" fill="${palette.textSub}" opacity="0.82">${escapeXml(creditText)}</text>`
      );
    }

    // Vertical divider separating title block & legend block
    const divX = pad + leftBandW + 12;
    layers.push(
      `<line x1="${fmt(divX)}" y1="${fmt(footerY + 14)}" x2="${fmt(divX)}" y2="${fmt(footerY + footerH - 6)}" stroke="${palette.border}" stroke-width="1"/>`
    );

    const legendX = divX + 20;
    const compassSpace = config.showCompass ? 54 : 0;
    const legendW = pad + innerW - legendX - compassSpace;
    if (showLegend && legendW > 180) {
      const rendered = renderPosterLegendBlock({
        x: legendX,
        y: footerY + 14,
        width: legendW,
        maxHeight: footerH - 16,
        lines,
        stations,
        sections,
        mapSettings: innerSettings,
        isDark,
        surfaceBg: palette.footerBg,
        textMain: palette.textMain,
        textSub: palette.textSub,
        border: palette.border,
        isEn
      });
      if (rendered.markup) layers.push(rendered.markup);
    }

    if (config.showCompass) {
      layers.push(renderCompassSvg(pad + innerW - 22, footerY + 46, 17, palette.textMain, palette.textSub));
    }
  } else {
    // Editorial / Swiss / Midnight footer with optional multi-column legend + crisp bottom credit bar
    let metaY = footerY + 16;
    if (showLegend) {
      const rendered = renderPosterLegendBlock({
        x: pad,
        y: footerY + 2,
        width: innerW,
        maxHeight: footerH - 28,
        lines,
        stations,
        sections,
        mapSettings: innerSettings,
        isDark,
        surfaceBg: palette.outerBg,
        textMain: palette.textMain,
        textSub: palette.textSub,
        border: palette.border,
        isEn
      });
      if (rendered.markup) layers.push(rendered.markup);
      metaY = footerY + footerH - 12;
    }

    const bottomLeft =
      config.template === 'swiss'
        ? [editionText, config.showStats ? statsText : ''].filter(Boolean).join('  ·  ')
        : [titleText, editionText].filter(Boolean).join('  ·  ');
    layers.push(
      `<line x1="${pad}" y1="${fmt(metaY - 14)}" x2="${pad + innerW}" y2="${fmt(metaY - 14)}" stroke="${palette.border}" stroke-width="${config.template === 'swiss' ? '1.5' : '1'}" opacity="${config.template === 'swiss' ? '0.9' : '0.65'}"/>`,
      `<text x="${pad}" y="${fmt(metaY)}" dominant-baseline="central" font-size="11.5" font-weight="600" fill="${palette.textSub}">${escapeXml(bottomLeft)}</text>`
    );
    if (creditText) {
      layers.push(
        `<text x="${pad + innerW}" y="${fmt(metaY)}" text-anchor="end" dominant-baseline="central" font-size="11.5" font-weight="650" letter-spacing="0.03em" fill="${palette.textSub}">${escapeXml(creditText)}</text>`
      );
    }
    if (config.template === 'swiss' && config.showCompass) {
      layers.push(
        renderCompassSvg(pad + innerW - 20, stageY + stageH - 30, 16, palette.textMain, palette.textSub)
      );
    }
  }

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family='${fontSans}'>`,
    ...layers,
    `</svg>`
  ].join('\n');
}

/**
 * Rasterize a Poster SVG into a high-resolution PNG Blob (2x by default, safely capped at 4800px).
 */
export function rasterizePosterSvgToPngBlob(svgContent: string, requestedScale = 2): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const matchW = svgContent.match(/width="(\d+(?:\.\d+)?)"/);
    const matchH = svgContent.match(/height="(\d+(?:\.\d+)?)"/);
    const w = matchW ? Number(matchW[1]) : 1200;
    const h = matchH ? Number(matchH[1]) : 1600;
    const maxScale = Math.min(4800 / Math.max(1, w), 4800 / Math.max(1, h));
    const scale = Math.max(1, Math.min(requestedScale, maxScale));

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
          reject(new Error('无法创建海报导出画布'));
          return;
        }
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        canvas.toBlob((pngBlob) => {
          if (pngBlob) resolve(pngBlob);
          else reject(new Error('海报 PNG 编码失败'));
        }, 'image/png');
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('海报光栅化失败'));
    };
    img.src = url;
  });
}
