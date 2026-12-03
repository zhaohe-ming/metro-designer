import { CityStyle, MapSettings } from './types';

// 换乘站结构外形（6 套视觉风格各具辨识度）：
//  - curvedArrows:    外圈细深环 + 每条线一个弧形箭头互锁（现代导视风）
//  - lineColorArcs:   大白圆 + 周长按线路色分弧段（经典图册风）
//  - concentricRing:  黑色双圆环 + 白心（沪派极简风）
//  - capsule:         粗黑框白底横向圆角胶囊 + 内部多色圆点（港铁管道风）
//  - hubCapsule:      精密深框白底大圆角矩形枢纽框 + 内部多线色条（东京铁道风）
//  - beckRing:        经典纯黑粗外环 + 纯白实心大圆（伦敦贝克风）
export type InterchangeShape =
  | 'curvedArrows'
  | 'lineColorArcs'
  | 'concentricRing'
  | 'capsule'
  | 'hubCapsule'
  | 'beckRing';

// 普通站点（非换乘）造型：
//  - dot:        线路色实心圆 + 画布色细描边（现代 / 沪派）
//  - ring:       白心 + 线路色描边环（经典图册）
//  - pill:       嵌入粗管道内的圆角白色药丸站标（港铁管道）
//  - squarePill: 白底细彩/深框圆角小方标（东京铁道）
//  - tick:       沿轨道法向垂直伸出的经典短横刻度桩（伦敦贝克）
export type StationShape = 'dot' | 'ring' | 'pill' | 'squarePill' | 'tick';

// 线路名称徽标风格：
//  - outlined:    白底 + 线路色边框 + 深色字
//  - solid:       线路色实心胶囊 + 自适应对比白/深字
//  - squareSolid: 线路色实心圆角方标 + 自适应对比白/深字
export type LineBadgeStyle = 'outlined' | 'solid' | 'squareSolid';

export type CityStylePreset = {
  id: CityStyle;
  label: string;
  labelEn: string;
  taglineZh: string;
  taglineEn: string;
  lineWidth: number;
  /** 交叉立交浅色护边单侧宽度（0 = 关闭；东京铁道启用 1.2px 护边） */
  lineCasingWidth: number;
  lineShadowBlur: number;
  lineShadowOpacity: number;
  normalStationRadius: number;
  normalStationStrokeWidth: number;
  interchangeRadius: number;
  interchangeInnerRadius: number;
  interchangeStrokeWidth: number;
  interchangeShape: InterchangeShape;
  stationShape: StationShape;
  // 换乘站的外圈描边颜色——'dark' 根据画布深浅动态切，'lineColor' 取首线色
  interchangeOuterStroke: 'dark' | 'lineColor' | 'none';
  lineBadgeStyle: LineBadgeStyle;
  lineLabelFontSize: number;
  lineLabelFontWeight: number;
  lineLabelPaddingX: number;
  lineLabelPaddingY: number;
  lineLabelFill: string;
  lineLabelText: string;
  lineLabelStrokeWidth: number;
};

export const CITY_STYLE_ORDER: readonly CityStyle[] = [
  'standard',
  'beijing',
  'shanghai',
  'mtr',
  'tokyo',
  'london'
];

export const CITY_STYLE_PRESETS: Record<CityStyle, CityStylePreset> = {
  // ──── 1. 现代导视（兼容旧 'standard'） ────
  standard: {
    id: 'standard',
    label: '现代导视',
    labelEn: 'Modern',
    taglineZh: '实心圆点 · 彩弧换乘箭头',
    taglineEn: 'Solid dots · Interlocking arrows',
    lineWidth: 4.5,
    lineCasingWidth: 0,
    lineShadowBlur: 6,
    lineShadowOpacity: 0.24,
    normalStationRadius: 5.8,
    normalStationStrokeWidth: 2,
    interchangeRadius: 10,
    interchangeInnerRadius: 0,
    interchangeStrokeWidth: 2,
    interchangeShape: 'curvedArrows',
    stationShape: 'dot',
    interchangeOuterStroke: 'dark',
    lineBadgeStyle: 'outlined',
    lineLabelFontSize: 12,
    lineLabelFontWeight: 700,
    lineLabelPaddingX: 8,
    lineLabelPaddingY: 4,
    lineLabelFill: '#ffffff',
    lineLabelText: '#0f172a',
    lineLabelStrokeWidth: 2
  },
  // ──── 2. 经典图册（兼容旧 'beijing'） ────
  beijing: {
    id: 'beijing',
    label: '经典图册',
    labelEn: 'Classic',
    taglineZh: '白心彩环 · 周长分色换乘',
    taglineEn: 'Open rings · Multi-color arcs',
    lineWidth: 4.5,
    lineCasingWidth: 0,
    lineShadowBlur: 4,
    lineShadowOpacity: 0.16,
    normalStationRadius: 4.8,
    normalStationStrokeWidth: 2.2,
    interchangeRadius: 9.8,
    interchangeInnerRadius: 4.8,
    interchangeStrokeWidth: 2.6,
    interchangeShape: 'lineColorArcs',
    stationShape: 'ring',
    interchangeOuterStroke: 'lineColor',
    lineBadgeStyle: 'outlined',
    lineLabelFontSize: 12,
    lineLabelFontWeight: 800,
    lineLabelPaddingX: 9,
    lineLabelPaddingY: 4,
    lineLabelFill: '#ffffff',
    lineLabelText: '#111827',
    lineLabelStrokeWidth: 2
  },
  // ──── 3. 沪派极简（升级旧 'shanghai'） ────
  shanghai: {
    id: 'shanghai',
    label: '沪派极简',
    labelEn: 'Minimal',
    taglineZh: '扁平粗线 · 双同心黑环',
    taglineEn: 'Clean bold · Concentric rings',
    lineWidth: 5.5,
    lineCasingWidth: 0,
    lineShadowBlur: 0,
    lineShadowOpacity: 0,
    normalStationRadius: 5,
    normalStationStrokeWidth: 1.8,
    interchangeRadius: 11,
    interchangeInnerRadius: 5.2,
    interchangeStrokeWidth: 2.8,
    interchangeShape: 'concentricRing',
    stationShape: 'dot',
    interchangeOuterStroke: 'dark',
    lineBadgeStyle: 'outlined',
    lineLabelFontSize: 12,
    lineLabelFontWeight: 700,
    lineLabelPaddingX: 8,
    lineLabelPaddingY: 3.5,
    lineLabelFill: '#ffffff',
    lineLabelText: '#172033',
    lineLabelStrokeWidth: 1.6
  },
  // ──── 4. 港铁管道（彻底重做 'mtr'） ────
  mtr: {
    id: 'mtr',
    label: '港铁管道',
    labelEn: 'MTR Tube',
    taglineZh: '粗管道 · 白药丸 · 实色胶囊牌',
    taglineEn: 'Bold tubes · Capsules · Solid pills',
    lineWidth: 7.4,
    lineCasingWidth: 0,
    lineShadowBlur: 4,
    lineShadowOpacity: 0.16,
    normalStationRadius: 5.2,
    normalStationStrokeWidth: 1.8,
    interchangeRadius: 11.5,
    interchangeInnerRadius: 0,
    interchangeStrokeWidth: 2.8,
    interchangeShape: 'capsule',
    stationShape: 'pill',
    interchangeOuterStroke: 'dark',
    lineBadgeStyle: 'solid',
    lineLabelFontSize: 12,
    lineLabelFontWeight: 800,
    lineLabelPaddingX: 10,
    lineLabelPaddingY: 4,
    lineLabelFill: '#ffffff',
    lineLabelText: '#0b1220',
    lineLabelStrokeWidth: 0
  },
  // ──── 5. 东京铁道（全新 'tokyo'） ────
  tokyo: {
    id: 'tokyo',
    label: '东京铁道',
    labelEn: 'Tokyo Rail',
    taglineZh: '立交护边 · 圆角方站 · 枢纽框',
    taglineEn: 'Cased tracks · Square hubs',
    lineWidth: 5,
    lineCasingWidth: 1.25,
    lineShadowBlur: 0,
    lineShadowOpacity: 0,
    normalStationRadius: 5.2,
    normalStationStrokeWidth: 1.9,
    interchangeRadius: 10.5,
    interchangeInnerRadius: 0,
    interchangeStrokeWidth: 2.2,
    interchangeShape: 'hubCapsule',
    stationShape: 'squarePill',
    interchangeOuterStroke: 'dark',
    lineBadgeStyle: 'squareSolid',
    lineLabelFontSize: 11.5,
    lineLabelFontWeight: 800,
    lineLabelPaddingX: 8,
    lineLabelPaddingY: 3.5,
    lineLabelFill: '#ffffff',
    lineLabelText: '#0f172a',
    lineLabelStrokeWidth: 0
  },
  // ──── 6. 伦敦贝克（全新 'london'） ────
  london: {
    id: 'london',
    label: '伦敦贝克',
    labelEn: 'London Beck',
    taglineZh: '短横刻度桩 · 经典黑环白心',
    taglineEn: 'Beck ticks · Classic black rings',
    lineWidth: 6,
    lineCasingWidth: 0,
    lineShadowBlur: 0,
    lineShadowOpacity: 0,
    normalStationRadius: 5.2,
    normalStationStrokeWidth: 2.8,
    interchangeRadius: 10,
    interchangeInnerRadius: 0,
    interchangeStrokeWidth: 3.2,
    interchangeShape: 'beckRing',
    stationShape: 'tick',
    interchangeOuterStroke: 'dark',
    lineBadgeStyle: 'solid',
    lineLabelFontSize: 11.5,
    lineLabelFontWeight: 800,
    lineLabelPaddingX: 9,
    lineLabelPaddingY: 3.5,
    lineLabelFill: '#ffffff',
    lineLabelText: '#0f172a',
    lineLabelStrokeWidth: 0
  }
};

export const getCityStylePreset = (settings: Pick<MapSettings, 'cityStyle'>): CityStylePreset =>
  CITY_STYLE_PRESETS[settings.cityStyle] || CITY_STYLE_PRESETS.standard;

/**
 * 为实色线路名牌计算高对比度文字颜色（黄/亮绿等高亮线自动切深字，深蓝/红/紫线用纯白字）。
 */
export function getSolidBadgeTextColor(hexColor: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec((hexColor || '').trim());
  if (!m) return '#ffffff';
  const num = parseInt(m[1], 16);
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.66 ? '#0f172a' : '#ffffff';
}

export function resolveLineBadgeVisual(
  preset: CityStylePreset,
  lineColor: string,
  outlinedColors: { fill: string; text: string }
): { fill: string; text: string; stroke: string; strokeWidth: number; cornerRadiusRatio: number } {
  if (preset.lineBadgeStyle === 'solid') {
    return {
      fill: lineColor,
      text: getSolidBadgeTextColor(lineColor),
      stroke: 'transparent',
      strokeWidth: 0,
      cornerRadiusRatio: 0.5
    };
  }
  if (preset.lineBadgeStyle === 'squareSolid') {
    return {
      fill: lineColor,
      text: getSolidBadgeTextColor(lineColor),
      stroke: 'transparent',
      strokeWidth: 0,
      cornerRadiusRatio: 0.26
    };
  }
  return {
    fill: outlinedColors.fill,
    text: outlinedColors.text,
    stroke: lineColor,
    strokeWidth: preset.lineLabelStrokeWidth,
    cornerRadiusRatio: 0.5
  };
}
