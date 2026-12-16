// 自动生成图例卡片（Map Legend）单一数据源引擎：
// 同时驱动画布实时浮窗卡片（MapLegendCard）、高清 PNG 导出（Canvas 2D）与无损矢量 SVG 导出（exportSvg）。

import {
  DEFAULT_MAP_LEGEND_SETTINGS,
  isJunctionStation,
  Line,
  LineStrokeStyle,
  MapLegendLayout,
  MapLegendPosition,
  MapLegendSettings,
  MapSettings,
  Section,
  Station,
  StationBadgeKind,
  VALID_STATION_BADGES
} from '../types';
import { getCityStylePreset } from '../stylePresets';
import { estimateSingleLineTextWidth } from './canvasZoom';
import { getTrackStrokePasses, strokeTrackPassesCanvas2d } from './lineTrackStyle';
import { buildStationBadgesSvg, drawStationBadgesCanvas2d, getStationBadgeLabel } from './stationBadges';

export type LegendSymbolKind =
  | 'station'
  | 'interchange'
  | 'out-of-station-transfer'
  | 'under-construction'
  | 'planned';

export interface MapLegendLineItem {
  id: string;
  name: string;
  color: string;
  lineStyle: LineStrokeStyle;
  stationCount: number;
}

export interface MapLegendSymbolItem {
  kind: LegendSymbolKind;
  label: string;
}

export interface MapLegendStats {
  lineCount: number;
  stationCount: number;
  interchangeCount: number;
  transferLinkCount: number;
}

export interface MapLegendModel {
  settings: MapLegendSettings;
  title: string;
  subtitle: string;
  lines: MapLegendLineItem[];
  columns: number;
  symbols: MapLegendSymbolItem[];
  badges: StationBadgeKind[];
  stats: MapLegendStats;
  isDark: boolean;
  isEn: boolean;
}

export function resolveEffectiveLegendSettings(
  legend?: MapLegendSettings | null
): MapLegendSettings {
  if (!legend) return { ...DEFAULT_MAP_LEGEND_SETTINGS };
  return {
    ...DEFAULT_MAP_LEGEND_SETTINGS,
    ...legend
  };
}

export function computeMapLegendModel(params: {
  lines: Line[];
  stations: Station[];
  sections?: Section[];
  mapSettings: MapSettings;
  mapName?: string;
  language?: 'zh-CN' | 'en-US';
}): MapLegendModel {
  const { lines, stations, sections = [], mapSettings, mapName, language = 'zh-CN' } = params;
  const isEn = language === 'en-US';
  const isDark = mapSettings.canvasTheme === 'dark';
  const settings = resolveEffectiveLegendSettings(mapSettings.legend);

  const realStationById = new Map<string, Station>();
  const badgeSet = new Set<StationBadgeKind>();
  for (let i = 0; i < stations.length; i += 1) {
    const st = stations[i];
    if (isJunctionStation(st)) continue;
    realStationById.set(st.id, st);
    if (st.badges?.length) {
      for (let b = 0; b < st.badges.length; b += 1) {
        badgeSet.add(st.badges[b]);
      }
    }
  }

  // 统计换乘站与各线路真实站点数
  const stationLineCounts = new Map<string, number>();
  const lineItems: MapLegendLineItem[] = lines.map((line) => {
    const uniqueStops = new Set<string>();
    for (let i = 0; i < line.stationIds.length; i += 1) {
      const sid = line.stationIds[i];
      if (!realStationById.has(sid)) continue;
      if (!uniqueStops.has(sid)) {
        uniqueStops.add(sid);
        stationLineCounts.set(sid, (stationLineCounts.get(sid) || 0) + 1);
      }
    }
    return {
      id: line.id,
      name: line.name?.trim() || (isEn ? 'Unnamed Line' : '未命名线路'),
      color: line.color || '#2563eb',
      lineStyle: line.lineStyle || 'solid',
      stationCount: uniqueStops.size
    };
  });

  let interchangeCount = 0;
  stationLineCounts.forEach((count) => {
    if (count > 1) interchangeCount += 1;
  });

  const validTransferLinks = (mapSettings.transferLinks || []).filter(
    (link) => realStationById.has(link.fromStationId) && realStationById.has(link.toStationId)
  );

  const stats: MapLegendStats = {
    lineCount: lineItems.length,
    stationCount: realStationById.size,
    interchangeCount,
    transferLinkCount: validTransferLinks.length
  };

  const cleanMapName = (mapName || '').trim();
  const title =
    settings.title?.trim() ||
    (cleanMapName ? cleanMapName : isEn ? 'Transit Network Legend' : '线网图例');

  let subtitle = settings.subtitle?.trim() || '';
  if (!subtitle && settings.showStats) {
    const parts: string[] = [];
    if (isEn) {
      parts.push(`${stats.lineCount} ${stats.lineCount === 1 ? 'line' : 'lines'}`);
      parts.push(`${stats.stationCount} ${stats.stationCount === 1 ? 'station' : 'stations'}`);
      if (stats.interchangeCount > 0) {
        parts.push(`${stats.interchangeCount} interchanges`);
      }
      if (stats.transferLinkCount > 0) {
        parts.push(`${stats.transferLinkCount} out-of-station`);
      }
    } else {
      parts.push(`${stats.lineCount} 条线路`);
      parts.push(`${stats.stationCount} 座车站`);
      if (stats.interchangeCount > 0) {
        parts.push(`${stats.interchangeCount} 座换乘站`);
      }
      if (stats.transferLinkCount > 0) {
        parts.push(`${stats.transferLinkCount} 处站外换乘`);
      }
    }
    subtitle = parts.join(' · ');
  }

  const columns = resolveLegendColumns(lineItems.length, settings.layout);

  const symbols: MapLegendSymbolItem[] = [];
  if (settings.showSymbols) {
    symbols.push({ kind: 'station', label: isEn ? 'Station' : '普通车站' });
    if (stats.interchangeCount > 0) {
      symbols.push({ kind: 'interchange', label: isEn ? 'Interchange' : '换乘站' });
    }
    if (stats.transferLinkCount > 0) {
      symbols.push({ kind: 'out-of-station-transfer', label: isEn ? 'Out-of-station' : '站外换乘' });
    }
    const hasUnderConstruction =
      sections.some((sec) => sec.status === 'under-construction') ||
      stations.some((st) => !isJunctionStation(st) && st.status === 'under-construction');
    const hasPlannedLine = lineItems.some((l) => l.lineStyle === 'planned-dashed');
    const hasPlannedSectionOrStation =
      sections.some((sec) => sec.status === 'planned') ||
      stations.some((st) => !isJunctionStation(st) && st.status === 'planned');
    if (hasUnderConstruction) {
      symbols.push({ kind: 'under-construction', label: isEn ? 'Under const.' : '在建中' });
    }
    if (hasPlannedLine || hasPlannedSectionOrStation) {
      symbols.push({
        kind: 'planned',
        label: hasUnderConstruction
          ? isEn
            ? 'Planned'
            : '规划中'
          : isEn
            ? 'Planned'
            : '在建 / 规划'
      });
    }
  }

  const badges: StationBadgeKind[] = settings.showSymbols
    ? VALID_STATION_BADGES.filter((kind) => badgeSet.has(kind))
    : [];

  return {
    settings,
    title,
    subtitle,
    lines: lineItems,
    columns,
    symbols,
    badges,
    stats,
    isDark,
    isEn
  };
}

export function resolveLegendColumns(lineCount: number, layout: MapLegendLayout): number {
  if (lineCount <= 1) return 1;
  if (layout === 'expanded') {
    return lineCount >= 10 ? 2 : 1;
  }
  if (layout === 'compact') {
    if (lineCount >= 12) return 3;
    return 2;
  }
  // auto
  if (lineCount >= 15) return 3;
  if (lineCount >= 6) return 2;
  return 1;
}

export interface MapLegendGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
  paddingX: number;
  paddingY: number;
  headerHeight: number;
  linesGridHeight: number;
  symbolsHeight: number;
  badgesHeight: number;
  columns: number;
  colWidth: number;
  colGap: number;
  rowHeight: number;
  swatchWidth: number;
  titleFontSize: number;
  subtitleFontSize: number;
  itemFontSize: number;
  symbolFontSize: number;
}

export function computeMapLegendGeometry(
  model: MapLegendModel,
  viewport: { viewX: number; viewY: number; viewW: number; viewH: number },
  options?: { margin?: number; maxWidthRatio?: number; maxHeightRatio?: number; scale?: number }
): MapLegendGeometry {
  const paddingX = 16;
  const paddingY = 14;
  const titleFontSize = 14.5;
  const subtitleFontSize = 11;
  const itemFontSize = 12;
  const symbolFontSize = 11;
  const swatchWidth = 24;
  const colGap = 14;
  const rowHeight = model.settings.layout === 'compact' ? 22 : 25;

  // 计算每列所需宽度（按最长的线路名称自适应，并设合理上下限）
  let maxLabelWidth = 64;
  for (let i = 0; i < model.lines.length; i += 1) {
    const l = model.lines[i];
    const nameW = estimateSingleLineTextWidth(l.name, itemFontSize);
    const countText =
      model.settings.layout !== 'compact' && l.stationCount > 0
        ? model.isEn
          ? `${l.stationCount}`
          : `${l.stationCount}站`
        : '';
    const countW = countText ? estimateSingleLineTextWidth(countText, 10) + 10 : 0;
    maxLabelWidth = Math.max(maxLabelWidth, Math.min(180, nameW + countW));
  }

  const columns = model.columns;
  const colWidth = Math.max(108, Math.ceil(swatchWidth + 9 + maxLabelWidth));
  const titleW = estimateSingleLineTextWidth(model.title, titleFontSize) + 8;
  const subtitleW = model.subtitle ? estimateSingleLineTextWidth(model.subtitle, subtitleFontSize) + 4 : 0;

  let contentWidth = Math.max(
    columns * colWidth + Math.max(0, columns - 1) * colGap,
    Math.min(340, Math.max(titleW, subtitleW)),
    196
  );

  // 头部高度
  const headerHeight = model.subtitle ? 40 : 24;

  // 线路网格高度
  const rowCount = model.lines.length > 0 ? Math.ceil(model.lines.length / columns) : 1;
  const linesGridHeight = rowCount * rowHeight + 8;

  // 符号区高度
  let symbolsHeight = 0;
  if (model.symbols.length > 0) {
    const symbolRowCount = model.symbols.length > 2 && contentWidth < 280 ? 2 : 1;
    symbolsHeight = 12 + symbolRowCount * 22;
    if (symbolRowCount === 1) {
      let symTotal = 0;
      model.symbols.forEach((s) => {
        symTotal += 24 + estimateSingleLineTextWidth(s.label, symbolFontSize) + 14;
      });
      contentWidth = Math.max(contentWidth, Math.min(460, symTotal));
    }
  }

  // 站点徽章区高度
  let badgesHeight = 0;
  if (model.badges.length > 0) {
    const perRow = Math.max(2, Math.floor(contentWidth / 82));
    const badgeRows = Math.ceil(model.badges.length / perRow);
    badgesHeight = 10 + badgeRows * 22;
  }

  const naturalWidth = Math.ceil(contentWidth + paddingX * 2);
  const naturalHeight = Math.ceil(
    paddingY * 2 + headerHeight + linesGridHeight + symbolsHeight + badgesHeight
  );

  const margin = options?.margin ?? Math.max(18, Math.min(36, Math.min(viewport.viewW, viewport.viewH) * 0.028));
  const maxWidthRatio = options?.maxWidthRatio ?? 0.42;
  const maxHeightRatio = options?.maxHeightRatio ?? 0.56;

  // 基准缩放：大图适度放大以保持可读性，小图不溢出视口
  const targetScale =
    options?.scale ??
    Math.max(0.75, Math.min(1.65, Math.min(viewport.viewW / 1280, viewport.viewH / 820) * 1.05));
  const clampedScale = Math.min(
    targetScale,
    (viewport.viewW * maxWidthRatio) / Math.max(1, naturalWidth),
    (viewport.viewH * maxHeightRatio) / Math.max(1, naturalHeight)
  );
  const scale = Math.max(0.45, Math.round(clampedScale * 1000) / 1000);

  const scaledW = naturalWidth * scale;
  const scaledH = naturalHeight * scale;
  const pos: MapLegendPosition = model.settings.position;

  let x = viewport.viewX + viewport.viewW - scaledW - margin;
  let y = viewport.viewY + margin;
  if (pos === 'top-left') {
    x = viewport.viewX + margin;
    y = viewport.viewY + margin;
  } else if (pos === 'bottom-left') {
    x = viewport.viewX + margin;
    y = viewport.viewY + viewport.viewH - scaledH - margin;
  } else if (pos === 'bottom-right') {
    x = viewport.viewX + viewport.viewW - scaledW - margin;
    y = viewport.viewY + viewport.viewH - scaledH - margin;
  }

  return {
    x,
    y,
    width: naturalWidth,
    height: naturalHeight,
    scale,
    paddingX,
    paddingY,
    headerHeight,
    linesGridHeight,
    symbolsHeight,
    badgesHeight,
    columns,
    colWidth: (contentWidth - Math.max(0, columns - 1) * colGap) / columns,
    colGap,
    rowHeight,
    swatchWidth,
    titleFontSize,
    subtitleFontSize,
    itemFontSize,
    symbolFontSize
  };
}

function escapeXml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function fmt(n: number): string {
  return `${Math.round(n * 100) / 100}`;
}

function truncateTextToWidth(text: string, fontSize: number, maxWidth: number): string {
  if (estimateSingleLineTextWidth(text, fontSize) <= maxWidth) return text;
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const candidate = out + text[i];
    if (estimateSingleLineTextWidth(candidate + '…', fontSize) > maxWidth) {
      return out ? `${out}…` : '…';
    }
    out = candidate;
  }
  return out;
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.arcTo(x + w, y, x + w, y + rad, rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
  ctx.lineTo(x + rad, y + h);
  ctx.arcTo(x, y + h, x, y + h - rad, rad);
  ctx.lineTo(x, y + rad);
  ctx.arcTo(x, y, x + rad, y, rad);
  ctx.closePath();
}

const LEGEND_FONT_FAMILY =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif";

/**
 * 将自动生成的图例卡片直接绘制到导出的高清 PNG Canvas 上。
 */
export function drawMapLegendToCanvas2D(
  ctx: CanvasRenderingContext2D,
  model: MapLegendModel,
  mapSettings: MapSettings,
  canvasWidth: number,
  canvasHeight: number,
  pixelRatio = 1
): void {
  const logicalW = canvasWidth / Math.max(0.25, pixelRatio);
  const logicalH = canvasHeight / Math.max(0.25, pixelRatio);
  const geom = computeMapLegendGeometry(model, {
    viewX: 0,
    viewY: 0,
    viewW: logicalW,
    viewH: logicalH
  });

  const isDark = model.isDark;
  const surfaceBg = isDark ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.94)';
  const solidSurface = isDark ? '#0f172a' : '#ffffff';
  const borderColor = isDark ? 'rgba(148, 163, 184, 0.24)' : 'rgba(15, 23, 42, 0.11)';
  const dividerColor = isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(15, 23, 42, 0.08)';
  const titleColor = isDark ? '#f8fafc' : '#0f172a';
  const mutedColor = isDark ? '#94a3b8' : '#64748b';
  const itemTextColor = isDark ? '#e2e8f0' : '#1e293b';
  const transferStroke = isDark ? '#cbd5e1' : '#475569';
  const stylePreset = getCityStylePreset(mapSettings);

  ctx.save();
  // Konva stage.toCanvas() 返回的 Canvas 上下文可能已预置 pixelRatio 变换矩阵，
  // 使用 setTransform 归零再精确按 pixelRatio 缩放，确保不同导出路径下位置与尺寸完全一致。
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.translate(geom.x, geom.y);
  ctx.scale(geom.scale, geom.scale);

  // 卡片阴影与主体底板
  ctx.save();
  ctx.shadowColor = isDark ? 'rgba(2, 6, 23, 0.48)' : 'rgba(15, 23, 42, 0.12)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 8;
  traceRoundedRect(ctx, 0, 0, geom.width, geom.height, 14);
  ctx.fillStyle = surfaceBg;
  ctx.fill();
  ctx.restore();

  traceRoundedRect(ctx, 0, 0, geom.width, geom.height, 14);
  ctx.lineWidth = 1;
  ctx.strokeStyle = borderColor;
  ctx.stroke();

  // 标题区
  let curY = geom.paddingY;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillStyle = titleColor;
  ctx.font = `700 ${geom.titleFontSize}px ${LEGEND_FONT_FAMILY}`;
  const maxTitleW = geom.width - geom.paddingX * 2;
  ctx.fillText(truncateTextToWidth(model.title, geom.titleFontSize, maxTitleW), geom.paddingX, curY);

  if (model.subtitle) {
    ctx.fillStyle = mutedColor;
    ctx.font = `500 ${geom.subtitleFontSize}px ${LEGEND_FONT_FAMILY}`;
    ctx.fillText(
      truncateTextToWidth(model.subtitle, geom.subtitleFontSize, maxTitleW),
      geom.paddingX,
      curY + 21
    );
  }
  curY += geom.headerHeight;

  // 标题分割线
  ctx.beginPath();
  ctx.moveTo(geom.paddingX, curY);
  ctx.lineTo(geom.width - geom.paddingX, curY);
  ctx.strokeStyle = dividerColor;
  ctx.lineWidth = 1;
  ctx.stroke();
  curY += 8;

  // 线路图例网格
  const lineStartY = curY;
  if (model.lines.length === 0) {
    ctx.fillStyle = mutedColor;
    ctx.font = `500 ${geom.itemFontSize}px ${LEGEND_FONT_FAMILY}`;
    ctx.fillText(model.isEn ? 'No lines yet' : '暂无线路', geom.paddingX, lineStartY + 3);
  } else {
    const rowsPerCol = Math.ceil(model.lines.length / geom.columns);
    model.lines.forEach((line, idx) => {
      const col = Math.floor(idx / rowsPerCol);
      const row = idx % rowsPerCol;
      const cellX = geom.paddingX + col * (geom.colWidth + geom.colGap);
      const cellY = lineStartY + row * geom.rowHeight;
      const cy = cellY + geom.rowHeight / 2;

      const padSwatch =
        line.lineStyle === 'solid' || line.lineStyle === 'suburban-casing' || line.lineStyle === 'tram-fine' ? 2.5 : 0.5;
      strokeTrackPassesCanvas2d(
        ctx,
        () => {
          ctx.beginPath();
          ctx.moveTo(cellX + padSwatch, cy);
          ctx.lineTo(cellX + geom.swatchWidth - padSwatch, cy);
        },
        {
          color: line.color,
          lineStyle: line.lineStyle,
          baseWidth: 4.4,
          isDark,
          surfaceColor: solidSurface,
          presetCasingWidth: 0
        }
      );

      const countText =
        model.settings.layout !== 'compact' && line.stationCount > 0
          ? model.isEn
            ? `${line.stationCount}`
            : `${line.stationCount}站`
          : '';
      const countW = countText ? estimateSingleLineTextWidth(countText, 10) + 6 : 0;
      const textX = cellX + geom.swatchWidth + 9;
      const maxNameW = Math.max(36, geom.colWidth - geom.swatchWidth - 9 - countW);

      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillStyle = itemTextColor;
      ctx.font = `600 ${geom.itemFontSize}px ${LEGEND_FONT_FAMILY}`;
      ctx.fillText(truncateTextToWidth(line.name, geom.itemFontSize, maxNameW), textX, cy + 0.5);

      if (countText) {
        ctx.textAlign = 'right';
        ctx.fillStyle = mutedColor;
        ctx.font = `500 10px ${LEGEND_FONT_FAMILY}`;
        ctx.fillText(countText, cellX + geom.colWidth, cy + 0.5);
        ctx.textAlign = 'left';
      }
    });
  }
  curY = lineStartY + geom.linesGridHeight;

  // 符号说明区
  if (model.symbols.length > 0) {
    ctx.beginPath();
    ctx.moveTo(geom.paddingX, curY);
    ctx.lineTo(geom.width - geom.paddingX, curY);
    ctx.strokeStyle = dividerColor;
    ctx.lineWidth = 1;
    ctx.stroke();
    curY += 10;

    let symX = geom.paddingX;
    let symY = curY + 10;
    const maxRight = geom.width - geom.paddingX;
    ctx.textBaseline = 'middle';
    ctx.font = `500 ${geom.symbolFontSize}px ${LEGEND_FONT_FAMILY}`;

    model.symbols.forEach((sym) => {
      const labelW = estimateSingleLineTextWidth(sym.label, geom.symbolFontSize);
      const itemW = 24 + labelW + 12;
      if (symX + itemW > maxRight + 2 && symX > geom.paddingX) {
        symX = geom.paddingX;
        symY += 22;
      }
      const cx = symX + 9;
      if (sym.kind === 'station') {
        ctx.beginPath();
        ctx.arc(cx, symY, 4.2, 0, Math.PI * 2);
        ctx.fillStyle = stylePreset.stationShape === 'dot' ? '#2563eb' : solidSurface;
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = stylePreset.stationShape === 'dot' ? solidSurface : '#2563eb';
        ctx.stroke();
      } else if (sym.kind === 'interchange') {
        ctx.beginPath();
        ctx.arc(cx, symY, 5.8, 0, Math.PI * 2);
        ctx.fillStyle = solidSurface;
        ctx.fill();
        ctx.lineWidth = 1.9;
        ctx.strokeStyle = isDark ? '#f8fafc' : '#0f172a';
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, symY, 2.3, 0, Math.PI * 2);
        ctx.fillStyle = '#2563eb';
        ctx.fill();
      } else if (sym.kind === 'out-of-station-transfer') {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(symX + 1, symY);
        ctx.lineTo(symX + 19, symY);
        ctx.strokeStyle = transferStroke;
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        ctx.setLineDash([4, 3.2]);
        ctx.stroke();
        ctx.restore();
      } else if (sym.kind === 'under-construction') {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(symX + 1, symY);
        ctx.lineTo(symX + 19, symY);
        ctx.strokeStyle = isDark ? '#cbd5e1' : '#334155';
        ctx.lineWidth = 3.8;
        ctx.lineCap = 'butt';
        ctx.setLineDash([5.5, 2.8]);
        ctx.stroke();
        ctx.strokeStyle = solidSurface;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
      } else if (sym.kind === 'planned') {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(symX + 1, symY);
        ctx.lineTo(symX + 19, symY);
        ctx.strokeStyle = mutedColor;
        ctx.lineWidth = 3;
        ctx.lineCap = 'butt';
        ctx.setLineDash([5, 3.5]);
        ctx.stroke();
        ctx.restore();
      }

      ctx.fillStyle = mutedColor;
      ctx.fillText(sym.label, symX + 23, symY + 0.5);
      symX += itemW;
    });
    curY += geom.symbolsHeight - 10;
  }

  // 站点图标徽章说明区
  if (model.badges.length > 0) {
    curY += 6;
    let bx = geom.paddingX;
    let by = curY;
    const maxRight = geom.width - geom.paddingX;
    ctx.textBaseline = 'middle';
    ctx.font = `500 ${geom.symbolFontSize - 0.5}px ${LEGEND_FONT_FAMILY}`;
    model.badges.forEach((kind) => {
      const label = getStationBadgeLabel(kind, model.isEn);
      const labelW = estimateSingleLineTextWidth(label, geom.symbolFontSize - 0.5);
      const itemW = 16 + 5 + labelW + 10;
      if (bx + itemW > maxRight + 2 && bx > geom.paddingX) {
        bx = geom.paddingX;
        by += 22;
      }
      drawStationBadgesCanvas2d(ctx, [kind], bx, by + 1, 15, 3, { isDark });
      ctx.fillStyle = mutedColor;
      ctx.fillText(label, bx + 19, by + 9);
      bx += itemW;
    });
  }

  ctx.restore();
}

/**
 * 构建独立矢量 SVG `<g id="transitcanvas-legend">...</g>` 片段，供 SVG 导出无损嵌入。
 */
export function buildMapLegendSvg(
  model: MapLegendModel,
  mapSettings: MapSettings,
  viewport: { viewX: number; viewY: number; viewW: number; viewH: number }
): string {
  const geom = computeMapLegendGeometry(model, viewport);
  const isDark = model.isDark;
  const cardFill = isDark ? '#0f172a' : '#ffffff';
  const cardOpacity = isDark ? '0.94' : '0.95';
  const borderColor = isDark ? '#334155' : '#dbe3ee';
  const dividerColor = isDark ? '#1e293b' : '#e8eef5';
  const titleColor = isDark ? '#f8fafc' : '#0f172a';
  const mutedColor = isDark ? '#94a3b8' : '#64748b';
  const itemTextColor = isDark ? '#e2e8f0' : '#1e293b';
  const transferStroke = isDark ? '#cbd5e1' : '#475569';
  const stylePreset = getCityStylePreset(mapSettings);

  const parts: string[] = [];
  parts.push(
    `  <g id="transitcanvas-legend" transform="translate(${fmt(geom.x)} ${fmt(geom.y)}) scale(${fmt(geom.scale)})">`
  );
  parts.push(
    `    <rect x="0" y="0" width="${fmt(geom.width)}" height="${fmt(geom.height)}" rx="14" fill="${cardFill}" fill-opacity="${cardOpacity}" stroke="${borderColor}" stroke-width="1" />`
  );

  let curY = geom.paddingY;
  const maxTitleW = geom.width - geom.paddingX * 2;
  parts.push(
    `    <text x="${fmt(geom.paddingX)}" y="${fmt(curY + geom.titleFontSize * 0.88)}" font-family="${LEGEND_FONT_FAMILY}" font-size="${fmt(geom.titleFontSize)}" font-weight="700" fill="${titleColor}">${escapeXml(truncateTextToWidth(model.title, geom.titleFontSize, maxTitleW))}</text>`
  );
  if (model.subtitle) {
    parts.push(
      `    <text x="${fmt(geom.paddingX)}" y="${fmt(curY + 21 + geom.subtitleFontSize * 0.88)}" font-family="${LEGEND_FONT_FAMILY}" font-size="${fmt(geom.subtitleFontSize)}" font-weight="500" fill="${mutedColor}">${escapeXml(truncateTextToWidth(model.subtitle, geom.subtitleFontSize, maxTitleW))}</text>`
    );
  }
  curY += geom.headerHeight;
  parts.push(
    `    <line x1="${fmt(geom.paddingX)}" y1="${fmt(curY)}" x2="${fmt(geom.width - geom.paddingX)}" y2="${fmt(curY)}" stroke="${dividerColor}" stroke-width="1" />`
  );
  curY += 8;

  const lineStartY = curY;
  if (model.lines.length === 0) {
    parts.push(
      `    <text x="${fmt(geom.paddingX)}" y="${fmt(lineStartY + 14)}" font-family="${LEGEND_FONT_FAMILY}" font-size="${fmt(geom.itemFontSize)}" font-weight="500" fill="${mutedColor}">${escapeXml(model.isEn ? 'No lines yet' : '暂无线路')}</text>`
    );
  } else {
    const rowsPerCol = Math.ceil(model.lines.length / geom.columns);
    model.lines.forEach((line, idx) => {
      const col = Math.floor(idx / rowsPerCol);
      const row = idx % rowsPerCol;
      const cellX = geom.paddingX + col * (geom.colWidth + geom.colGap);
      const cellY = lineStartY + row * geom.rowHeight;
      const cy = cellY + geom.rowHeight / 2;

      const padSwatch =
        line.lineStyle === 'solid' || line.lineStyle === 'suburban-casing' || line.lineStyle === 'tram-fine' ? 2.5 : 0.5;
      const passes = getTrackStrokePasses({
        color: line.color,
        lineStyle: line.lineStyle,
        baseWidth: 4.4,
        isDark,
        surfaceColor: cardFill,
        presetCasingWidth: 0
      });
      passes.forEach((pass) => {
        const dashAttr = pass.dash?.length ? ` stroke-dasharray="${pass.dash.map(fmt).join(' ')}"` : '';
        const opAttr = pass.opacity < 0.999 ? ` opacity="${fmt(pass.opacity)}"` : '';
        parts.push(
          `    <line x1="${fmt(cellX + padSwatch)}" y1="${fmt(cy)}" x2="${fmt(cellX + geom.swatchWidth - padSwatch)}" y2="${fmt(cy)}" stroke="${escapeXml(pass.stroke)}" stroke-width="${fmt(pass.width)}" stroke-linecap="${pass.lineCap}"${dashAttr}${opAttr} />`
        );
      });

      const countText =
        model.settings.layout !== 'compact' && line.stationCount > 0
          ? model.isEn
            ? `${line.stationCount}`
            : `${line.stationCount}站`
          : '';
      const countW = countText ? estimateSingleLineTextWidth(countText, 10) + 6 : 0;
      const textX = cellX + geom.swatchWidth + 9;
      const maxNameW = Math.max(36, geom.colWidth - geom.swatchWidth - 9 - countW);
      parts.push(
        `    <text x="${fmt(textX)}" y="${fmt(cy + geom.itemFontSize * 0.34)}" font-family="${LEGEND_FONT_FAMILY}" font-size="${fmt(geom.itemFontSize)}" font-weight="600" fill="${itemTextColor}">${escapeXml(truncateTextToWidth(line.name, geom.itemFontSize, maxNameW))}</text>`
      );
      if (countText) {
        parts.push(
          `    <text x="${fmt(cellX + geom.colWidth)}" y="${fmt(cy + 3.5)}" text-anchor="end" font-family="${LEGEND_FONT_FAMILY}" font-size="10" font-weight="500" fill="${mutedColor}">${escapeXml(countText)}</text>`
        );
      }
    });
  }
  curY = lineStartY + geom.linesGridHeight;

  if (model.symbols.length > 0) {
    parts.push(
      `    <line x1="${fmt(geom.paddingX)}" y1="${fmt(curY)}" x2="${fmt(geom.width - geom.paddingX)}" y2="${fmt(curY)}" stroke="${dividerColor}" stroke-width="1" />`
    );
    curY += 10;
    let symX = geom.paddingX;
    let symY = curY + 10;
    const maxRight = geom.width - geom.paddingX;

    model.symbols.forEach((sym) => {
      const labelW = estimateSingleLineTextWidth(sym.label, geom.symbolFontSize);
      const itemW = 24 + labelW + 12;
      if (symX + itemW > maxRight + 2 && symX > geom.paddingX) {
        symX = geom.paddingX;
        symY += 22;
      }
      const cx = symX + 9;
      if (sym.kind === 'station') {
        const fill = stylePreset.stationShape === 'dot' ? '#2563eb' : cardFill;
        const stroke = stylePreset.stationShape === 'dot' ? cardFill : '#2563eb';
        parts.push(
          `    <circle cx="${fmt(cx)}" cy="${fmt(symY)}" r="4.2" fill="${fill}" stroke="${stroke}" stroke-width="1.8" />`
        );
      } else if (sym.kind === 'interchange') {
        parts.push(
          `    <circle cx="${fmt(cx)}" cy="${fmt(symY)}" r="5.8" fill="${cardFill}" stroke="${isDark ? '#f8fafc' : '#0f172a'}" stroke-width="1.9" />`,
          `    <circle cx="${fmt(cx)}" cy="${fmt(symY)}" r="2.3" fill="#2563eb" />`
        );
      } else if (sym.kind === 'out-of-station-transfer') {
        parts.push(
          `    <line x1="${fmt(symX + 1)}" y1="${fmt(symY)}" x2="${fmt(symX + 19)}" y2="${fmt(symY)}" stroke="${transferStroke}" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="4 3.2" />`
        );
      } else if (sym.kind === 'under-construction') {
        const ucColor = isDark ? '#cbd5e1' : '#334155';
        parts.push(
          `    <line x1="${fmt(symX + 1)}" y1="${fmt(symY)}" x2="${fmt(symX + 19)}" y2="${fmt(symY)}" stroke="${ucColor}" stroke-width="3.8" stroke-dasharray="5.5 2.8" />`,
          `    <line x1="${fmt(symX + 1)}" y1="${fmt(symY)}" x2="${fmt(symX + 19)}" y2="${fmt(symY)}" stroke="${cardFill}" stroke-width="1.4" stroke-dasharray="5.5 2.8" />`
        );
      } else if (sym.kind === 'planned') {
        parts.push(
          `    <line x1="${fmt(symX + 1)}" y1="${fmt(symY)}" x2="${fmt(symX + 19)}" y2="${fmt(symY)}" stroke="${mutedColor}" stroke-width="3" stroke-dasharray="5 3.5" />`
        );
      }
      parts.push(
        `    <text x="${fmt(symX + 23)}" y="${fmt(symY + geom.symbolFontSize * 0.34)}" font-family="${LEGEND_FONT_FAMILY}" font-size="${fmt(geom.symbolFontSize)}" font-weight="500" fill="${mutedColor}">${escapeXml(sym.label)}</text>`
      );
      symX += itemW;
    });
    curY += geom.symbolsHeight - 10;
  }

  if (model.badges.length > 0) {
    curY += 6;
    let bx = geom.paddingX;
    let by = curY;
    const maxRight = geom.width - geom.paddingX;
    model.badges.forEach((kind) => {
      const label = getStationBadgeLabel(kind, model.isEn);
      const labelW = estimateSingleLineTextWidth(label, geom.symbolFontSize - 0.5);
      const itemW = 16 + 5 + labelW + 10;
      if (bx + itemW > maxRight + 2 && bx > geom.paddingX) {
        bx = geom.paddingX;
        by += 22;
      }
      parts.push(`    ${buildStationBadgesSvg([kind], bx, by + 1, 15, 3, { isDark })}`);
      parts.push(
        `    <text x="${fmt(bx + 19)}" y="${fmt(by + 12.2)}" font-family="${LEGEND_FONT_FAMILY}" font-size="${fmt(geom.symbolFontSize - 0.5)}" font-weight="500" fill="${mutedColor}">${escapeXml(label)}</text>`
      );
      bx += itemW;
    });
  }

  parts.push(`  </g>`);
  return parts.join('\n');
}
