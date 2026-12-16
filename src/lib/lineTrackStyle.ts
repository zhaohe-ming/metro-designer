// 单线轨道制式（线型）单一数据源：
// 为 Konva 实时画布、高速 Canvas 2D（canvasFastDraw）、无损 SVG 导出（exportSvg）、
// 动态生长视频导出（exportVideo）与 UI 缩略预览统一提供完全一致的多层笔触规格与站标朝向计算。

import { BuildStatus, Line, LineStrokeStyle, Section, Station } from '../types';

export type TrackRenderStyle = LineStrokeStyle | 'under-construction';

/**
 * 解析单段区间的最终绘制线型：
 * 区间级别的「在建 / 规划」状态优先级高于整线线型，使同一条运营线路可以自然接出在建或远期规划延伸段。
 */
export function resolveSectionTrackStyle(
  lineStyle?: LineStrokeStyle,
  sectionStatus?: BuildStatus
): TrackRenderStyle {
  if (sectionStatus === 'under-construction') return 'under-construction';
  if (sectionStatus === 'planned') return 'planned-dashed';
  return lineStyle || 'solid';
}

/**
 * 推导哪些普通车站应呈现「在建/暂缓」或「规划中」空心虚线站标：
 * 1. 车站本身显式标记为 under-construction / planned（如既有线上暂缓开通车站）；
 * 2. 或该站所连全部区间均为在建/规划状态（至少有一段区间）。
 */
export function computePendingStationStatusMap(
  stations: readonly Station[],
  sections: readonly Section[],
  lines: readonly Line[]
): Map<string, 'under-construction' | 'planned'> {
  const lineStyleById = new Map<string, LineStrokeStyle>();
  for (let i = 0; i < lines.length; i += 1) {
    lineStyleById.set(lines[i].id, lines[i].lineStyle || 'solid');
  }

  const incidentStyles = new Map<string, { total: number; underConst: number; planned: number }>();
  const record = (stationId: string, effective: TrackRenderStyle) => {
    let entry = incidentStyles.get(stationId);
    if (!entry) {
      entry = { total: 0, underConst: 0, planned: 0 };
      incidentStyles.set(stationId, entry);
    }
    entry.total += 1;
    if (effective === 'under-construction') entry.underConst += 1;
    else if (effective === 'planned-dashed') entry.planned += 1;
  };

  for (let i = 0; i < sections.length; i += 1) {
    const sec = sections[i];
    const eff = resolveSectionTrackStyle(lineStyleById.get(sec.lineId), sec.status);
    record(sec.startStationId, eff);
    record(sec.endStationId, eff);
  }

  const result = new Map<string, 'under-construction' | 'planned'>();
  for (let i = 0; i < stations.length; i += 1) {
    const st = stations[i];
    if (st.kind === 'junction') continue;
    if (st.status === 'under-construction' || st.status === 'planned') {
      result.set(st.id, st.status);
      continue;
    }
    const stats = incidentStyles.get(st.id);
    if (stats && stats.total > 0 && stats.underConst + stats.planned === stats.total) {
      result.set(st.id, stats.underConst > 0 ? 'under-construction' : 'planned');
    }
  }
  return result;
}

export interface TrackStrokePass {
  stroke: string;
  width: number;
  dash?: number[];
  lineCap: 'round' | 'butt';
  opacity: number;
  /** 是否承载阴影与高亮基础层 */
  isShadowBase?: boolean;
}

export interface LineStrokeStyleMeta {
  id: LineStrokeStyle;
  labelZh: string;
  labelEn: string;
  shortZh: string;
  shortEn: string;
  hintZh: string;
  hintEn: string;
}

export const LINE_STROKE_STYLE_LIST: readonly LineStrokeStyleMeta[] = [
  {
    id: 'solid',
    labelZh: '标准地铁',
    labelEn: 'Metro Solid',
    shortZh: '地铁',
    shortEn: 'Metro',
    hintZh: '常规市内地铁实线',
    hintEn: 'Standard urban metro solid line'
  },
  {
    id: 'rail-checkered',
    labelZh: '国铁 / JR 铁轨',
    labelEn: 'National Rail / JR',
    shortZh: '国铁',
    shortEn: 'Rail',
    hintZh: '黑白/彩白相间铁轨纹（随线路色着色）',
    hintEn: 'Classic checkered rail track (tinted by line color)'
  },
  {
    id: 'hsr-double',
    labelZh: '高铁 / 新干线',
    labelEn: 'High-Speed Rail',
    shortZh: '高铁',
    shortEn: 'HSR',
    hintZh: '加粗双边长节距干线铁轨',
    hintEn: 'Bold long-pitch high-speed / Shinkansen track'
  },
  {
    id: 'suburban-casing',
    labelZh: '城际 / 市域双轨',
    labelEn: 'Suburban / Regional',
    shortZh: '城际',
    shortEn: 'Reg.',
    hintZh: '主色外框 + 居中白芯中空双轨',
    hintEn: 'Hollow double-rail casing for commuter & regional lines'
  },
  {
    id: 'tram-fine',
    labelZh: '轻轨 / 有轨电车',
    labelEn: 'Tram / Light Rail',
    shortZh: '轻轨',
    shortEn: 'Tram',
    hintZh: '纤细轻轨线 + 柔色轨床晕边',
    hintEn: 'Slender fine track with subtle bed halo'
  },
  {
    id: 'planned-dashed',
    labelZh: '在建 / 规划虚线',
    labelEn: 'Planned / Under Const.',
    shortZh: '规划',
    shortEn: 'Plan',
    hintZh: '半透明分段虚线，清晰区分远期规划',
    hintEn: 'Semi-transparent dashed line for planned extensions'
  }
];

export const LINE_STROKE_STYLE_MAP: Record<LineStrokeStyle, LineStrokeStyleMeta> =
  LINE_STROKE_STYLE_LIST.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<LineStrokeStyle, LineStrokeStyleMeta>
  );

export interface TrackStrokeParams {
  color: string;
  lineStyle?: TrackRenderStyle;
  baseWidth: number;
  isDark: boolean;
  /** 画布底色（用于中空双轨槽与东京立交护边） */
  surfaceColor: string;
  /** 全局风格附带的浅色护边单侧宽度（如东京铁道 1.2px） */
  presetCasingWidth?: number;
}

/**
 * 计算单条线段的多层笔触渲染序列（从底层到顶层）。
 * 所有颜色均以线路自身 color 为基准：选黑/深灰即为正宗国铁黑白相间，选绿色即为 JR 绿白相间。
 */
export function getTrackStrokePasses(params: TrackStrokeParams): TrackStrokePass[] {
  const {
    color,
    lineStyle = 'solid',
    baseWidth,
    isDark,
    surfaceColor,
    presetCasingWidth = 0
  } = params;
  const w = Math.max(1.2, baseWidth);
  const sleeperWhite = isDark ? '#e2e8f0' : '#ffffff';
  const passes: TrackStrokePass[] = [];

  if (lineStyle === 'rail-checkered') {
    const outerW = w * 1.16 + Math.max(1.2, w * 0.28);
    const innerW = Math.max(1.2, w * 1.16 - Math.max(1.1, w * 0.24));
    const pitch = Math.max(4.5, w * 2.15);
    if (presetCasingWidth > 0) {
      passes.push({
        stroke: surfaceColor,
        width: outerW + presetCasingWidth * 2,
        lineCap: 'butt',
        opacity: 0.92
      });
    }
    passes.push(
      { stroke: color, width: outerW, lineCap: 'butt', opacity: 1, isShadowBase: true },
      { stroke: sleeperWhite, width: innerW, lineCap: 'butt', opacity: 1 },
      { stroke: color, width: innerW, dash: [pitch, pitch], lineCap: 'butt', opacity: 1 }
    );
    return passes;
  }

  if (lineStyle === 'hsr-double') {
    const outerW = w * 1.32 + Math.max(1.6, w * 0.32);
    const innerW = Math.max(1.6, w * 1.32 - Math.max(1.3, w * 0.28));
    const dashOn = Math.max(7, w * 3.5);
    const dashOff = Math.max(4.5, w * 1.9);
    if (presetCasingWidth > 0) {
      passes.push({
        stroke: surfaceColor,
        width: outerW + presetCasingWidth * 2,
        lineCap: 'butt',
        opacity: 0.92
      });
    }
    passes.push(
      { stroke: color, width: outerW, lineCap: 'butt', opacity: 1, isShadowBase: true },
      { stroke: isDark ? '#f1f5f9' : '#ffffff', width: innerW, lineCap: 'butt', opacity: 1 },
      { stroke: color, width: innerW, dash: [dashOn, dashOff], lineCap: 'butt', opacity: 1 }
    );
    return passes;
  }

  if (lineStyle === 'suburban-casing') {
    const outerW = w * 1.16;
    const coreW = Math.max(1.1, w * 0.42);
    if (presetCasingWidth > 0) {
      passes.push({
        stroke: surfaceColor,
        width: outerW + presetCasingWidth * 2,
        lineCap: 'round',
        opacity: 0.92
      });
    }
    passes.push(
      { stroke: color, width: outerW, lineCap: 'round', opacity: 1, isShadowBase: true },
      { stroke: surfaceColor, width: coreW, lineCap: 'round', opacity: 1 }
    );
    return passes;
  }

  if (lineStyle === 'tram-fine') {
    const haloW = Math.max(2.2, w * 0.96);
    const coreW = Math.max(1.4, w * 0.54);
    passes.push(
      { stroke: color, width: haloW, lineCap: 'round', opacity: isDark ? 0.3 : 0.22 },
      { stroke: color, width: coreW, lineCap: 'round', opacity: 1, isShadowBase: true }
    );
    return passes;
  }

  if (lineStyle === 'under-construction') {
    const outerW = Math.max(2.2, w * 1.06);
    const coreW = Math.max(1.0, w * 0.36);
    const dashOn = Math.max(6, w * 2.45);
    const dashOff = Math.max(3.4, w * 1.15);
    passes.push(
      {
        stroke: color,
        width: outerW,
        dash: [dashOn, dashOff],
        lineCap: 'butt',
        opacity: 0.94,
        isShadowBase: true
      },
      {
        stroke: surfaceColor,
        width: coreW,
        dash: [dashOn, dashOff],
        lineCap: 'butt',
        opacity: 0.94
      }
    );
    return passes;
  }

  if (lineStyle === 'planned-dashed') {
    const dashW = Math.max(1.8, w * 0.88);
    const dashOn = Math.max(5.5, w * 2.25);
    const dashOff = Math.max(4, w * 1.65);
    passes.push({
      stroke: color,
      width: dashW,
      dash: [dashOn, dashOff],
      lineCap: 'butt',
      opacity: 0.78,
      isShadowBase: true
    });
    return passes;
  }

  // 默认 'solid' 标准地铁实线
  if (presetCasingWidth > 0) {
    passes.push({
      stroke: surfaceColor,
      width: w + presetCasingWidth * 2,
      lineCap: 'round',
      opacity: 0.92
    });
  }
  passes.push({
    stroke: color,
    width: w,
    lineCap: 'round',
    opacity: 1,
    isShadowBase: true
  });
  return passes;
}

/**
 * Canvas 2D 通用多层描边绘制器（供 canvasFastDraw 与 exportVideo 复用）。
 */
export function strokeTrackPassesCanvas2d(
  ctx: CanvasRenderingContext2D,
  tracePath: () => void,
  params: TrackStrokeParams & { alphaMultiplier?: number }
) {
  const passes = getTrackStrokePasses(params);
  const alphaMul = params.alphaMultiplier ?? 1;
  if (alphaMul <= 0.005) return;

  for (let i = 0; i < passes.length; i += 1) {
    const pass = passes[i];
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, pass.opacity * alphaMul));
    ctx.strokeStyle = pass.stroke;
    ctx.lineWidth = pass.width;
    ctx.lineCap = pass.lineCap;
    ctx.lineJoin = 'round';
    if (pass.dash && pass.dash.length > 0) {
      ctx.setLineDash(pass.dash);
    } else {
      ctx.setLineDash([]);
    }
    tracePath();
    ctx.stroke();
    ctx.restore();
  }
}

const fmtSvg = (n: number) => `${Math.round(n * 100) / 100}`;
const escapeSvgAttr = (raw: string) =>
  String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * SVG 多层 `<path>` 生成器（供 exportSvg 与风格卡片缩略图复用）。
 */
export function buildTrackStyleSvgPaths(d: string, params: TrackStrokeParams): string[] {
  const passes = getTrackStrokePasses(params);
  return passes.map((pass) => {
    const dashAttr = pass.dash?.length ? ` stroke-dasharray="${pass.dash.map(fmtSvg).join(' ')}"` : '';
    const opAttr = pass.opacity < 0.999 ? ` opacity="${fmtSvg(pass.opacity)}"` : '';
    return `  <path d="${d}" fill="none" stroke="${escapeSvgAttr(pass.stroke)}" stroke-width="${fmtSvg(pass.width)}" stroke-linecap="${pass.lineCap}" stroke-linejoin="round"${dashAttr}${opAttr} />`;
  });
}

/**
 * 计算每座普通车站所在轨道的局部切线角度（度，范围 [-180, 180]），
 * 用于「伦敦贝克」短横刻度桩（垂直轨道法向）和「港铁管道」药丸站标的自动顺轨排布。
 */
export function computeStationTangentAngles(
  stations: readonly Station[],
  sections: readonly Section[],
  getPoint: (st: Station) => { x: number; y: number }
): Map<string, number> {
  const stationById = new Map<string, Station>();
  stations.forEach((st) => stationById.set(st.id, st));

  const vectorsByStation = new Map<string, Array<{ vx: number; vy: number }>>();
  const pushVec = (stationId: string, vx: number, vy: number) => {
    const len = Math.hypot(vx, vy);
    if (len < 1e-4) return;
    let list = vectorsByStation.get(stationId);
    if (!list) {
      list = [];
      vectorsByStation.set(stationId, list);
    }
    list.push({ vx: vx / len, vy: vy / len });
  };

  for (let i = 0; i < sections.length; i += 1) {
    const sec = sections[i];
    const sA = stationById.get(sec.startStationId);
    const sB = stationById.get(sec.endStationId);
    if (!sA || !sB) continue;
    const pA = getPoint(sA);
    const pB = getPoint(sB);
    const wps = sec.waypoints;
    const nextFromA = wps && wps.length > 0 ? { x: wps[0].x, y: wps[0].y } : pB;
    const prevToB = wps && wps.length > 0 ? { x: wps[wps.length - 1].x, y: wps[wps.length - 1].y } : pA;
    pushVec(sec.startStationId, nextFromA.x - pA.x, nextFromA.y - pA.y);
    pushVec(sec.endStationId, pB.x - prevToB.x, pB.y - prevToB.y);
  }

  const angles = new Map<string, number>();
  vectorsByStation.forEach((vecs, sid) => {
    if (vecs.length === 1) {
      angles.set(sid, (Math.atan2(vecs[0].vy, vecs[0].vx) * 180) / Math.PI);
      return;
    }
    // 两端向量取向一致（A->S->B 时两条向量方向相同；若相反则翻转第二条后再平均）
    const base = vecs[0];
    let sx = base.vx;
    let sy = base.vy;
    for (let k = 1; k < vecs.length; k += 1) {
      const dot = base.vx * vecs[k].vx + base.vy * vecs[k].vy;
      if (dot >= 0) {
        sx += vecs[k].vx;
        sy += vecs[k].vy;
      } else {
        sx -= vecs[k].vx;
        sy -= vecs[k].vy;
      }
    }
    if (Math.hypot(sx, sy) < 1e-4) {
      angles.set(sid, (Math.atan2(base.vy, base.vx) * 180) / Math.PI);
    } else {
      angles.set(sid, (Math.atan2(sy, sx) * 180) / Math.PI);
    }
  });
  return angles;
}
