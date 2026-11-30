import { LabelDensity } from '../types';

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/**
 * 高德地理模式统一基准缩放级别（约城区轨道线网总览尺度，~40m/px）。
 * 所有地理模式下的元素尺寸仅由 (density, zoom) 纯函数决定，杜绝跨地图或刷新前后的随机锚点漂移。
 */
export const AMAP_REFERENCE_ZOOM = 11.8;

export interface VisualScales {
  /** 站点圆点、换乘站环、途经点控制柄缩放系数 */
  dotScale: number;
  /** 线路描边宽度与共线平行偏移缩放系数 */
  strokeScale: number;
  /** 站名文字与避让包围盒缩放系数 */
  labelScale: number;
  /** 线路首末站胶囊铭牌（如“1号线”）缩放系数 */
  pillScale: number;
  /** 当前视野是否处于缩远密集态（允许在 8 向候选全部硬碰撞时隐藏低优先级 T1 标签，防止文字叠字） */
  allowTier1OverlapCull: boolean;
}

export type ZoomScaleChannel = 'dot' | 'stroke' | 'label' | 'pill';

/**
 * 纯画布 / 轻城市模式四层解耦缩放定律：
 * 彻底告别“圆点、线宽、字号同乘 1/scale”导致中景换乘环膨胀成巨球、全景线条消失的两难问题：
 * - paper（海报固定）：所有元素严格 1:1 锁定世界坐标，所见即印刷导出比例
 * - adaptive（智能适配）/ key（精简枢纽）：按视觉角色分别采用次线性温和补偿：
 *   - dot（普通站/换乘环）：最克制（scale^-0.32，上限 1.28），47% 中景下换乘环体量精致不抢戏
 *   - stroke（线路描边）：中等补偿（scale^-0.52，上限 1.90），全景彩线骨架清晰、中景挺拔干练
 *   - label（站名文字）：保持屏幕可读且软限幅（scale^-0.72，上限 1.75），配合避让宁缺毋滥
 *   - pill（线路名胶囊）：克制防遮挡（scale^-0.38，上限 1.28），不糊盖环线站名
 */
export function plainCanvasChannelScale(
  density: LabelDensity,
  viewportScale: number,
  channel: ZoomScaleChannel
): number {
  if (density === 'paper') return 1;
  const safeScale = Math.max(viewportScale, 0.0001);
  switch (channel) {
    case 'dot':
      return clamp(Math.pow(safeScale, -0.32), 0.55, 1.28);
    case 'stroke':
      return clamp(Math.pow(safeScale, -0.52), 0.55, 1.9);
    case 'pill':
      return clamp(Math.pow(safeScale, -0.38), 0.55, 1.28);
    case 'label':
    default:
      return clamp(Math.pow(safeScale, -0.72), 0.55, 1.75);
  }
}

export function plainCanvasElementScale(density: LabelDensity, viewportScale: number): number {
  return plainCanvasChannelScale(density, viewportScale, 'label');
}

export function liveElementScaleRatio(
  density: LabelDensity,
  viewportScale: number,
  renderedElementScale: number,
  channel: ZoomScaleChannel = 'label'
): number {
  return plainCanvasChannelScale(density, viewportScale, channel) / Math.max(renderedElementScale, 0.0001);
}

/**
 * 高德底图模式下的分层视觉缩放曲线：
 * - 圆点与线宽在缩远至都市圈尺度（zoom 9~10.5）时显著收窄，消除密集设站串珠重叠；
 * - 站名字号保留可读下限（约 0.76×），配合碰撞裁剪实现“缩远疏朗、放大精细”；
 * - 线路名胶囊采用更克制的斜率，避免在缩远视野中喧宾夺主。
 */
export function computeAmapVisualScales(density: LabelDensity, zoom: number): VisualScales {
  const safeZoom = Number.isFinite(zoom) ? zoom : AMAP_REFERENCE_ZOOM;
  const dz = safeZoom - AMAP_REFERENCE_ZOOM;

  if (density === 'paper') {
    return {
      dotScale: clamp(Math.pow(1.3, dz), 0.44, 1.55),
      strokeScale: clamp(Math.pow(1.26, dz), 0.5, 1.5),
      labelScale: clamp(Math.pow(1.18, dz), 0.76, 1.38),
      pillScale: clamp(Math.pow(1.15, dz), 0.72, 1.25),
      allowTier1OverlapCull: safeZoom < 12.6
    };
  }

  return {
    dotScale: clamp(Math.pow(1.22, dz), 0.52, 1.32),
    strokeScale: clamp(Math.pow(1.18, dz), 0.58, 1.3),
    labelScale: clamp(Math.pow(1.1, dz), 0.82, 1.18),
    pillScale: clamp(Math.pow(1.13, dz), 0.74, 1.15),
    allowTier1OverlapCull: safeZoom < 12.6
  };
}

export function computePlainVisualScales(density: LabelDensity, viewportScale: number): VisualScales {
  return {
    dotScale: plainCanvasChannelScale(density, viewportScale, 'dot'),
    strokeScale: plainCanvasChannelScale(density, viewportScale, 'stroke'),
    labelScale: plainCanvasChannelScale(density, viewportScale, 'label'),
    pillScale: plainCanvasChannelScale(density, viewportScale, 'pill'),
    allowTier1OverlapCull: viewportScale < 0.85
  };
}

/**
 * 估算中英文混排单行文本像素宽度，避免粗体中文/字母混排因低估宽度导致 Konva Text 折行或碰撞漏检。
 */
export function estimateSingleLineTextWidth(text: string, fontSize: number): number {
  let units = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code > 0x2e7f) {
      units += 1.04;
    } else if ((code >= 65 && code <= 90) || code === 87 || code === 77) {
      units += 0.68;
    } else {
      units += 0.58;
    }
  }
  return units * fontSize;
}
