// 智能制图预对齐几何引擎（纯数学无状态核心，60fps 零分配开销设计）：
// 1. 画图态双约束求交：当前八方向主射线（0°/45°/90°/135°）∩ 周边目标站参考线（垂线/水平线，及可选 45°/135° 斜线）
// 2. 同线等距节奏吸附：连续绘制直段/斜段时自动感知上一区间间距并磁吸等距
// 3. 拖拽态跨站双轴对齐：支持同时对齐两座不同车站的 X 与 Y 轴线或相邻站射线交点

export interface SmartAlignPreferences {
  /** 总开关：是否启用智能制图对齐（默认 true） */
  enabled: boolean;
  /** 目标站 45°/135° 斜线预对齐（默认 false，可在设置中开启） */
  diagonalCrossGuides: boolean;
  /** 同线等距节奏吸附（默认 true） */
  equalSpacing: boolean;
}

export const DEFAULT_SMART_ALIGN_PREFS: SmartAlignPreferences = {
  enabled: true,
  diagonalCrossGuides: false,
  equalSpacing: true
};

export const SMART_ALIGN_STORAGE_KEY = 'transitcanvas_smart_align_v1';

export function normalizeSmartAlignPreferences(raw: unknown): SmartAlignPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_SMART_ALIGN_PREFS };
  }
  const obj = raw as Partial<SmartAlignPreferences>;
  return {
    enabled: obj.enabled !== false,
    diagonalCrossGuides: obj.diagonalCrossGuides === true,
    equalSpacing: obj.equalSpacing !== false
  };
}

export function readSmartAlignPreferences(): SmartAlignPreferences {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_SMART_ALIGN_PREFS };
    }
    const raw = window.localStorage.getItem(SMART_ALIGN_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SMART_ALIGN_PREFS };
    return normalizeSmartAlignPreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SMART_ALIGN_PREFS };
  }
}

export function writeSmartAlignPreferences(prefs: SmartAlignPreferences): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(SMART_ALIGN_STORAGE_KEY, JSON.stringify(normalizeSmartAlignPreferences(prefs)));
  } catch {
    /* ignore storage quota / privacy mode errors */
  }
}

export interface SmartAlignPoint {
  x: number;
  y: number;
}

export interface SmartAlignCandidate {
  id: string;
  name: string;
  x: number;
  y: number;
}

export type SmartAlignGuideKind = 'primary' | 'cross' | 'spacing';

export interface SmartAlignGuideLine {
  kind: SmartAlignGuideKind;
  points: [number, number, number, number];
  angleDeg?: number;
  targetName?: string;
}

export interface SmartAlignHighlightTarget {
  id: string;
  name: string;
  x: number;
  y: number;
}

export interface SmartAlignSpacingIndicator {
  prevA: SmartAlignPoint;
  prevB: SmartAlignPoint;
  currA: SmartAlignPoint;
  currB: SmartAlignPoint;
  worldDistance: number;
}

export interface SmartAlignResult {
  x: number;
  y: number;
  snapped: boolean;
  /** 是否发生了双约束精确交点吸附（如 45°主射线 ∩ 垂线，或双站 X ∩ Y） */
  isIntersection: boolean;
  /** 两条约束线是否呈 90° 正交（用于渲染直角标记） */
  isRightAngle: boolean;
  /** 轻提示文案（如 "垂线对齐 · 城市中心" / "斜线对齐 · 北门" / "等距"） */
  badgeLabel?: string;
  guides: SmartAlignGuideLine[];
  targets: SmartAlignHighlightTarget[];
  spacingIndicator?: SmartAlignSpacingIndicator;
}

export interface ComputeSmartAlignInput {
  rawPoint: SmartAlignPoint;
  /** 主连接锚点（绘制态为当前起笔站/最后待落途经点；拖拽态为相邻站/途经点；首站为空） */
  anchorPoints: SmartAlignPoint[];
  /** 用于计算同线等距节奏的前一参考点（与 anchorPoints[0] 组成前一段区间） */
  prevAnchorPoint?: SmartAlignPoint | null;
  /** 可对齐的其他车站列表（应已剔除当前正在拖动/起笔的自身站点） */
  candidates: SmartAlignCandidate[];
  /** 当前视口缩放倍率，确保屏幕像素容差在任意倍率下保持一致手感 */
  viewScale: number;
  prefs: SmartAlignPreferences;
  bypassSnap?: boolean;
  mode: 'draw' | 'drag';
  language?: 'zh-CN' | 'en-US';
}

const CANONICAL_ANGLES = [0, 45, 90, 135] as const;
const SQRT1_2 = Math.SQRT1_2;

const ANGLE_UNIT_VECTORS: Record<number, { ux: number; uy: number }> = {
  0: { ux: 1, uy: 0 },
  45: { ux: SQRT1_2, uy: SQRT1_2 },
  90: { ux: 0, uy: 1 },
  135: { ux: -SQRT1_2, uy: SQRT1_2 }
};

const PRIMARY_SNAP_DEG = 6.5;
const PRIMARY_MAX_PERP_PX = 22;
const CROSS_INTERSECT_SNAP_PX = 11;
const FREE_AXIS_SNAP_PX = 9.5;
const FREE_DIAG_SNAP_PX = 8;
const EQUAL_SPACING_SNAP_PX = 9.5;
const MAX_CANDIDATES_EVAL = 72;

interface PrimaryRayMatch {
  anchor: SmartAlignPoint;
  angleDeg: number;
  ux: number;
  uy: number;
  t: number;
  projX: number;
  projY: number;
  diffDeg: number;
  perpScreenPx: number;
}

function matchBestPrimaryRay(
  anchor: SmartAlignPoint,
  raw: SmartAlignPoint,
  safeScale: number
): PrimaryRayMatch | null {
  const dx = raw.x - anchor.x;
  const dy = raw.y - anchor.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-4) return null;

  const rawAngle = (Math.atan2(dy, dx) * 180) / Math.PI;
  const norm = ((rawAngle % 180) + 180) % 180;

  let best: PrimaryRayMatch | null = null;
  for (let i = 0; i < CANONICAL_ANGLES.length; i += 1) {
    const angleDeg = CANONICAL_ANGLES[i];
    const diffDeg = Math.min(Math.abs(norm - angleDeg), 180 - Math.abs(norm - angleDeg));
    if (diffDeg > PRIMARY_SNAP_DEG) continue;
    const { ux, uy } = ANGLE_UNIT_VECTORS[angleDeg];
    const t = dx * ux + dy * uy;
    const projX = anchor.x + ux * t;
    const projY = anchor.y + uy * t;
    const perpScreenPx = Math.hypot(raw.x - projX, raw.y - projY) * safeScale;
    if (perpScreenPx > PRIMARY_MAX_PERP_PX) continue;
    if (!best || diffDeg < best.diffDeg) {
      best = { anchor, angleDeg, ux, uy, t, projX, projY, diffDeg, perpScreenPx };
    }
  }
  return best;
}

function solveLineIntersection(
  p1: SmartAlignPoint,
  u: { ux: number; uy: number },
  p2: SmartAlignPoint,
  v: { ux: number; uy: number }
): { x: number; y: number; t1: number; t2: number; det: number } | null {
  const det = u.ux * v.uy - u.uy * v.ux;
  if (Math.abs(det) < 0.1) return null;
  const rx = p2.x - p1.x;
  const ry = p2.y - p1.y;
  const t1 = (rx * v.uy - ry * v.ux) / det;
  const t2 = (rx * u.uy - ry * u.ux) / det;
  return {
    x: p1.x + u.ux * t1,
    y: p1.y + u.uy * t1,
    t1,
    t2,
    det
  };
}

function formatCrossAlignLabel(angleDeg: number, targetName: string, isEn: boolean): string {
  const shortName = targetName.length > 10 ? `${targetName.slice(0, 9)}…` : targetName;
  if (angleDeg === 90) {
    return isEn ? `Vertical · ${shortName}` : `垂线对齐 · ${shortName}`;
  }
  if (angleDeg === 0) {
    return isEn ? `Horizontal · ${shortName}` : `水平对齐 · ${shortName}`;
  }
  return isEn ? `45° Align · ${shortName}` : `斜线对齐 · ${shortName}`;
}

function selectNearbyCandidates(
  candidates: SmartAlignCandidate[],
  raw: SmartAlignPoint
): SmartAlignCandidate[] {
  if (candidates.length <= MAX_CANDIDATES_EVAL) return candidates;
  // 大线网快速取离光标最近且最相关的 72 座车站（单帧 < 0.15ms）
  return candidates
    .map((c) => {
      const dx = Math.abs(c.x - raw.x);
      const dy = Math.abs(c.y - raw.y);
      // 同时奖励 X 或 Y 轴非常接近的远距车站（便于跨屏对齐同一条走廊上的站）
      const axisBonus = Math.min(dx, dy);
      const score = axisBonus * 0.45 + Math.hypot(dx, dy) * 0.55;
      return { c, score };
    })
    .sort((a, b) => a.score - b.score)
    .slice(0, MAX_CANDIDATES_EVAL)
    .map((item) => item.c);
}

export function computeSmartAlign(input: ComputeSmartAlignInput): SmartAlignResult {
  const {
    rawPoint,
    anchorPoints,
    prevAnchorPoint,
    candidates,
    viewScale,
    prefs,
    bypassSnap = false,
    mode,
    language = 'zh-CN'
  } = input;
  const isEn = language === 'en-US';
  const safeScale = Number.isFinite(viewScale) && viewScale > 0.05 ? viewScale : 1;

  if (bypassSnap || !prefs.enabled) {
    return {
      x: rawPoint.x,
      y: rawPoint.y,
      snapped: false,
      isIntersection: false,
      isRightAngle: false,
      guides: [],
      targets: []
    };
  }

  const nearbyCandidates = selectNearbyCandidates(candidates, rawPoint);

  // 1. 匹配所有主连接锚点的八方向射线（0° / 45° / 90° / 135°）
  const rayMatches: PrimaryRayMatch[] = [];
  for (let i = 0; i < anchorPoints.length; i += 1) {
    const m = matchBestPrimaryRay(anchorPoints[i], rawPoint, safeScale);
    if (m) rayMatches.push(m);
  }
  rayMatches.sort((a, b) => a.diffDeg - b.diffDeg);

  // 1a. 拖拽态（有两个及以上相连邻居时）：若同时命中两条不平行邻居射线，优先锁定精确交点
  if (mode === 'drag' && rayMatches.length >= 2) {
    const r1 = rayMatches[0];
    for (let i = 1; i < rayMatches.length; i += 1) {
      const r2 = rayMatches[i];
      const hit = solveLineIntersection(
        r1.anchor,
        { ux: r1.ux, uy: r1.uy },
        r2.anchor,
        { ux: r2.ux, uy: r2.uy }
      );
      if (!hit) continue;
      const errPx = Math.hypot(rawPoint.x - hit.x, rawPoint.y - hit.y) * safeScale;
      if (errPx <= CROSS_INTERSECT_SNAP_PX + 3) {
        return {
          x: hit.x,
          y: hit.y,
          snapped: true,
          isIntersection: true,
          isRightAngle: Math.abs(hit.det) > 0.99,
          badgeLabel: isEn ? 'Aligned intersection' : '双向交点对齐',
          guides: [
            { kind: 'primary', points: [r1.anchor.x, r1.anchor.y, hit.x, hit.y], angleDeg: r1.angleDeg },
            { kind: 'primary', points: [r2.anchor.x, r2.anchor.y, hit.x, hit.y], angleDeg: r2.angleDeg }
          ],
          targets: []
        };
      }
    }
  }

  const primaryRay = rayMatches[0] || null;
  const crossAngles: readonly number[] = prefs.diagonalCrossGuides ? [90, 0, 45, 135] : [90, 0];

  // 2. 射线 × 目标站参考线精确交点预对齐（支持横向/竖向/45°斜向拉线精准停在目标站垂线/水平线/斜线上）
  if (primaryRay) {
    const minAnchorDistWorld = 8 / safeScale;
    const minTargetDistWorld = 4 / safeScale;

    let bestCross: {
      x: number;
      y: number;
      errPx: number;
      score: number;
      angleDeg: number;
      det: number;
      candidate: SmartAlignCandidate;
    } | null = null;

    for (let cIdx = 0; cIdx < nearbyCandidates.length; cIdx += 1) {
      const cand = nearbyCandidates[cIdx];
      // 跳过与当前起笔锚点重合的站
      if (Math.hypot(cand.x - primaryRay.anchor.x, cand.y - primaryRay.anchor.y) < minTargetDistWorld) {
        continue;
      }

      for (let aIdx = 0; aIdx < crossAngles.length; aIdx += 1) {
        const crossDeg = crossAngles[aIdx];
        const v = ANGLE_UNIT_VECTORS[crossDeg];
        const hit = solveLineIntersection(
          primaryRay.anchor,
          { ux: primaryRay.ux, uy: primaryRay.uy },
          cand,
          v
        );
        if (!hit) continue;

        // 交点必须落在光标同侧半射线上，且不与起笔点或目标站自身重合
        if (hit.t1 * primaryRay.t <= 0) continue;
        if (Math.abs(hit.t1) < minAnchorDistWorld) continue;
        const distToTargetWorld = Math.hypot(hit.x - cand.x, hit.y - cand.y);
        if (distToTargetWorld < minTargetDistWorld) continue;

        // 衡量交点离主射线上光标投影点的屏幕距离
        const errPx = Math.hypot(primaryRay.projX - hit.x, primaryRay.projY - hit.y) * safeScale;
        if (errPx > CROSS_INTERSECT_SNAP_PX) continue;

        // 综合评分：误差越小越优；正交（垂线/水平线）略优先于 45° 斜参考线；近距目标站微优先于极远站
        const isDiag = crossDeg === 45 || crossDeg === 135;
        const distBias = Math.min(3.2, (distToTargetWorld * safeScale) / 480);
        const score = errPx + (isDiag ? 1.8 : 0) + distBias;

        if (!bestCross || score < bestCross.score) {
          bestCross = {
            x: hit.x,
            y: hit.y,
            errPx,
            score,
            angleDeg: crossDeg,
            det: hit.det,
            candidate: cand
          };
        }
      }
    }

    if (bestCross) {
      return {
        x: bestCross.x,
        y: bestCross.y,
        snapped: true,
        isIntersection: true,
        isRightAngle: Math.abs(bestCross.det) > 0.99,
        badgeLabel: formatCrossAlignLabel(bestCross.angleDeg, bestCross.candidate.name, isEn),
        guides: [
          {
            kind: 'primary',
            points: [primaryRay.anchor.x, primaryRay.anchor.y, bestCross.x, bestCross.y],
            angleDeg: primaryRay.angleDeg
          },
          {
            kind: 'cross',
            points: [bestCross.candidate.x, bestCross.candidate.y, bestCross.x, bestCross.y],
            angleDeg: bestCross.angleDeg,
            targetName: bestCross.candidate.name
          }
        ],
        targets: [
          {
            id: bestCross.candidate.id,
            name: bestCross.candidate.name,
            x: bestCross.candidate.x,
            y: bestCross.candidate.y
          }
        ]
      };
    }

    // 3. 同线等距节奏吸附（无跨站交点命中时，在当前主射线上吸附上一区间相同距离）
    if (mode === 'draw' && prefs.equalSpacing && prevAnchorPoint) {
      const prevDx = primaryRay.anchor.x - prevAnchorPoint.x;
      const prevDy = primaryRay.anchor.y - prevAnchorPoint.y;
      const prevLen = Math.hypot(prevDx, prevDy);
      if (prevLen * safeScale >= 24) {
        const dirSign = primaryRay.t >= 0 ? 1 : -1;
        const currUx = primaryRay.ux * dirSign;
        const currUy = primaryRay.uy * dirSign;
        const dot = (prevDx / prevLen) * currUx + (prevDy / prevLen) * currUy;
        // 顺延直行（dot≈1）或顺向 45° 折转（dot≈0.707）均触发等距吸附，折返不触发
        if (dot > 0.65) {
          const eqX = primaryRay.anchor.x + currUx * prevLen;
          const eqY = primaryRay.anchor.y + currUy * prevLen;
          const errPx = Math.hypot(primaryRay.projX - eqX, primaryRay.projY - eqY) * safeScale;
          if (errPx <= EQUAL_SPACING_SNAP_PX) {
            return {
              x: eqX,
              y: eqY,
              snapped: true,
              isIntersection: false,
              isRightAngle: false,
              badgeLabel: isEn ? 'Equal spacing' : '等距对齐',
              guides: [
                {
                  kind: 'primary',
                  points: [primaryRay.anchor.x, primaryRay.anchor.y, eqX, eqY],
                  angleDeg: primaryRay.angleDeg
                }
              ],
              targets: [],
              spacingIndicator: {
                prevA: prevAnchorPoint,
                prevB: primaryRay.anchor,
                currA: primaryRay.anchor,
                currB: { x: eqX, y: eqY },
                worldDistance: prevLen
              }
            };
          }
        }
      }
    }

    // 4. 回退到主方向八方位射线吸附
    return {
      x: primaryRay.projX,
      y: primaryRay.projY,
      snapped: true,
      isIntersection: false,
      isRightAngle: false,
      guides: [
        {
          kind: 'primary',
          points: [primaryRay.anchor.x, primaryRay.anchor.y, primaryRay.projX, primaryRay.projY],
          angleDeg: primaryRay.angleDeg
        }
      ],
      targets: []
    };
  }

  // 5. 无主射线命中（如：新线落第一座站、或自由斜拖单站）：检索跨站 X 垂线 / Y 水平线（支持双站 X∩Y 交点）
  let bestVert: { cand: SmartAlignCandidate; errPx: number; score: number } | null = null;
  let bestHorz: { cand: SmartAlignCandidate; errPx: number; score: number } | null = null;

  for (let i = 0; i < nearbyCandidates.length; i += 1) {
    const cand = nearbyCandidates[i];
    const dxPx = Math.abs(rawPoint.x - cand.x) * safeScale;
    const dyPx = Math.abs(rawPoint.y - cand.y) * safeScale;

    if (dxPx <= FREE_AXIS_SNAP_PX && dyPx > 4) {
      const score = dxPx + Math.min(2.5, dyPx / 500);
      if (!bestVert || score < bestVert.score) {
        bestVert = { cand, errPx: dxPx, score };
      }
    }
    if (dyPx <= FREE_AXIS_SNAP_PX && dxPx > 4) {
      const score = dyPx + Math.min(2.5, dxPx / 500);
      if (!bestHorz || score < bestHorz.score) {
        bestHorz = { cand, errPx: dyPx, score };
      }
    }
  }

  if (bestVert && bestHorz) {
    const sx = bestVert.cand.x;
    const sy = bestHorz.cand.y;
    const targets: SmartAlignHighlightTarget[] = [
      { id: bestVert.cand.id, name: bestVert.cand.name, x: bestVert.cand.x, y: bestVert.cand.y }
    ];
    if (bestHorz.cand.id !== bestVert.cand.id) {
      targets.push({ id: bestHorz.cand.id, name: bestHorz.cand.name, x: bestHorz.cand.x, y: bestHorz.cand.y });
    }
    return {
      x: sx,
      y: sy,
      snapped: true,
      isIntersection: true,
      isRightAngle: true,
      badgeLabel: isEn ? 'X/Y Crosshair Align' : '十字交点对齐',
      guides: [
        { kind: 'cross', points: [bestVert.cand.x, bestVert.cand.y, sx, sy], angleDeg: 90, targetName: bestVert.cand.name },
        { kind: 'cross', points: [bestHorz.cand.x, bestHorz.cand.y, sx, sy], angleDeg: 0, targetName: bestHorz.cand.name }
      ],
      targets
    };
  }

  if (bestVert) {
    const sx = bestVert.cand.x;
    const sy = rawPoint.y;
    return {
      x: sx,
      y: sy,
      snapped: true,
      isIntersection: false,
      isRightAngle: false,
      badgeLabel: formatCrossAlignLabel(90, bestVert.cand.name, isEn),
      guides: [
        { kind: 'cross', points: [bestVert.cand.x, bestVert.cand.y, sx, sy], angleDeg: 90, targetName: bestVert.cand.name }
      ],
      targets: [{ id: bestVert.cand.id, name: bestVert.cand.name, x: bestVert.cand.x, y: bestVert.cand.y }]
    };
  }

  if (bestHorz) {
    const sx = rawPoint.x;
    const sy = bestHorz.cand.y;
    return {
      x: sx,
      y: sy,
      snapped: true,
      isIntersection: false,
      isRightAngle: false,
      badgeLabel: formatCrossAlignLabel(0, bestHorz.cand.name, isEn),
      guides: [
        { kind: 'cross', points: [bestHorz.cand.x, bestHorz.cand.y, sx, sy], angleDeg: 0, targetName: bestHorz.cand.name }
      ],
      targets: [{ id: bestHorz.cand.id, name: bestHorz.cand.name, x: bestHorz.cand.x, y: bestHorz.cand.y }]
    };
  }

  // 5b. 可选：无主射线且无 X/Y 命中时，若开启了 45° 斜线对齐，检查附近目标站的 45°/135° 斜参考线
  if (prefs.diagonalCrossGuides) {
    let bestDiag: {
      cand: SmartAlignCandidate;
      x: number;
      y: number;
      angleDeg: number;
      score: number;
    } | null = null;
    for (let i = 0; i < nearbyCandidates.length; i += 1) {
      const cand = nearbyCandidates[i];
      const dx = rawPoint.x - cand.x;
      const dy = rawPoint.y - cand.y;
      if (Math.hypot(dx, dy) * safeScale < 12) continue;
      for (const deg of [45, 135] as const) {
        const { ux, uy } = ANGLE_UNIT_VECTORS[deg];
        const t = dx * ux + dy * uy;
        const px = cand.x + ux * t;
        const py = cand.y + uy * t;
        const perpPx = Math.hypot(rawPoint.x - px, rawPoint.y - py) * safeScale;
        if (perpPx <= FREE_DIAG_SNAP_PX) {
          const score = perpPx + Math.min(2.5, (Math.abs(t) * safeScale) / 500);
          if (!bestDiag || score < bestDiag.score) {
            bestDiag = { cand, x: px, y: py, angleDeg: deg, score };
          }
        }
      }
    }
    if (bestDiag) {
      return {
        x: bestDiag.x,
        y: bestDiag.y,
        snapped: true,
        isIntersection: false,
        isRightAngle: false,
        badgeLabel: formatCrossAlignLabel(bestDiag.angleDeg, bestDiag.cand.name, isEn),
        guides: [
          {
            kind: 'cross',
            points: [bestDiag.cand.x, bestDiag.cand.y, bestDiag.x, bestDiag.y],
            angleDeg: bestDiag.angleDeg,
            targetName: bestDiag.cand.name
          }
        ],
        targets: [{ id: bestDiag.cand.id, name: bestDiag.cand.name, x: bestDiag.cand.x, y: bestDiag.cand.y }]
      };
    }
  }

  return {
    x: rawPoint.x,
    y: rawPoint.y,
    snapped: false,
    isIntersection: false,
    isRightAngle: false,
    guides: [],
    targets: []
  };
}

// ============================================================================
// 第二阶段：框选多站批量规整几何引擎（6 向对齐 · 等距分布 · 沿线八方向拉直）
// ============================================================================

export type StationAlignMode = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom';
export type StationDistributeAxis = 'horizontal' | 'vertical';

export interface AlignableStation {
  id: string;
  x: number;
  y: number;
  kind?: string;
}

export interface AlignableSection {
  id: string;
  startStationId: string;
  endStationId: string;
  waypoints?: ReadonlyArray<unknown>;
}

export interface BatchAlignOperationResult {
  /** 实际发生坐标变动的车站映射（stationId -> 新世界坐标） */
  updates: Map<string, SmartAlignPoint>;
  /** 需同步清理抖动途经点的内部区间 ID 列表 */
  clearWaypointSectionIds: string[];
  /** 八方向拉直命中的标准角度（0 | 45 | 90 | 135），自由直线拉直时为 undefined */
  snappedAngleDeg?: number;
  /** 参与规整的非道岔车站数量 */
  stationCount: number;
}

export interface StraightenStationsOptions {
  /** 是否吸附到最近的 0° / 45° / 90° / 135° 八方向标准线（默认 true） */
  octilinear?: boolean;
  /** 是否同时沿直线等距均分中间车站（默认 true）；false 时仅垂足投影保留原间距比例 */
  equalSpacing?: boolean;
  /** 是否返回选中区间内的途经点以便同步清理（默认 true） */
  clearWaypoints?: boolean;
  /** 优先保持不动的锚点站（如换乘枢纽）：若首末两站中仅有一端在此集合内，则以该枢纽站为不动锚点 */
  anchorStationIds?: ReadonlySet<string>;
}

const roundCoord = (v: number): number => Math.round(v * 10) / 10;

const OCTILINEAR_DIR_VECTORS: Record<number, { ux: number; uy: number }> = {
  0: { ux: 1, uy: 0 },
  45: { ux: Math.SQRT1_2, uy: Math.SQRT1_2 },
  90: { ux: 0, uy: 1 },
  135: { ux: -Math.SQRT1_2, uy: Math.SQRT1_2 },
  180: { ux: -1, uy: 0 },
  225: { ux: -Math.SQRT1_2, uy: -Math.SQRT1_2 },
  270: { ux: 0, uy: -1 },
  315: { ux: Math.SQRT1_2, uy: -Math.SQRT1_2 }
};

function collectSelectedRegularStations(
  stations: ReadonlyArray<AlignableStation>,
  selectedIds: ReadonlySet<string>
): AlignableStation[] {
  const out: AlignableStation[] = [];
  for (let i = 0; i < stations.length; i += 1) {
    const st = stations[i];
    if (st.kind === 'junction') continue;
    if (selectedIds.has(st.id)) out.push(st);
  }
  return out;
}

/**
 * 找出两端均在当前选中站集合内且包含途经点的区间 ID（用于一键拉直时自动清理多余抖动拐点）。
 */
export function findInternalWaypointSectionIds(
  sections: ReadonlyArray<AlignableSection>,
  selectedIds: ReadonlySet<string>
): string[] {
  const out: string[] = [];
  for (let i = 0; i < sections.length; i += 1) {
    const sec = sections[i];
    if (
      selectedIds.has(sec.startStationId) &&
      selectedIds.has(sec.endStationId) &&
      Array.isArray(sec.waypoints) &&
      sec.waypoints.length > 0
    ) {
      out.push(sec.id);
    }
  }
  return out;
}

/**
 * 基础 6 向批量对齐（左/水平居中/右/顶/垂直居中/底），要求至少选中 2 座普通/换乘车站。
 */
export function alignSelectedStations(
  stations: ReadonlyArray<AlignableStation>,
  selectedIds: ReadonlySet<string>,
  mode: StationAlignMode
): BatchAlignOperationResult {
  const picked = collectSelectedRegularStations(stations, selectedIds);
  const updates = new Map<string, SmartAlignPoint>();
  if (picked.length < 2) {
    return { updates, clearWaypointSectionIds: [], stationCount: picked.length };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < picked.length; i += 1) {
    const st = picked[i];
    if (st.x < minX) minX = st.x;
    if (st.x > maxX) maxX = st.x;
    if (st.y < minY) minY = st.y;
    if (st.y > maxY) maxY = st.y;
  }

  const targetX = mode === 'left' ? minX : mode === 'right' ? maxX : (minX + maxX) / 2;
  const targetY = mode === 'top' ? minY : mode === 'bottom' ? maxY : (minY + maxY) / 2;
  const isHorizontalAlign = mode === 'left' || mode === 'centerX' || mode === 'right';

  for (let i = 0; i < picked.length; i += 1) {
    const st = picked[i];
    const nx = isHorizontalAlign ? roundCoord(targetX) : st.x;
    const ny = isHorizontalAlign ? st.y : roundCoord(targetY);
    if (Math.hypot(nx - st.x, ny - st.y) > 0.05) {
      updates.set(st.id, { x: nx, y: ny });
    }
  }

  return { updates, clearWaypointSectionIds: [], stationCount: picked.length };
}

/**
 * 水平或垂直等距分布（首末两站位置锚定不动，中间车站均匀分布），要求至少选中 3 座车站。
 */
export function distributeSelectedStations(
  stations: ReadonlyArray<AlignableStation>,
  selectedIds: ReadonlySet<string>,
  axis: StationDistributeAxis
): BatchAlignOperationResult {
  const picked = collectSelectedRegularStations(stations, selectedIds);
  const updates = new Map<string, SmartAlignPoint>();
  if (picked.length < 3) {
    return { updates, clearWaypointSectionIds: [], stationCount: picked.length };
  }

  const sorted = [...picked].sort((a, b) => {
    if (axis === 'horizontal') {
      return a.x - b.x || a.y - b.y || a.id.localeCompare(b.id);
    }
    return a.y - b.y || a.x - b.x || a.id.localeCompare(b.id);
  });

  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const startCoord = axis === 'horizontal' ? first.x : first.y;
  const endCoord = axis === 'horizontal' ? last.x : last.y;
  const span = endCoord - startCoord;
  const intervals = sorted.length - 1;

  for (let i = 1; i < sorted.length - 1; i += 1) {
    const st = sorted[i];
    const nextCoord = roundCoord(startCoord + (span * i) / intervals);
    const nx = axis === 'horizontal' ? nextCoord : st.x;
    const ny = axis === 'horizontal' ? st.y : nextCoord;
    if (Math.hypot(nx - st.x, ny - st.y) > 0.05) {
      updates.set(st.id, { x: nx, y: ny });
    }
  }

  return { updates, clearWaypointSectionIds: [], stationCount: picked.length };
}

/**
 * 对选中车站进行智能排序：
 * 1) 若选中车站在路网拓扑中恰好构成一条连续简单链（无分岔/闭环），严格按线路连接顺序遍历；
 * 2) 否则用二维主成分主轴（PCA）投影排序，保证任意框选方向都能准确找出首末两站与中间顺序。
 */
function orderStationsForStraightening(
  picked: AlignableStation[],
  sections: ReadonlyArray<AlignableSection>,
  anchorStationIds?: ReadonlySet<string>
): AlignableStation[] {
  const byId = new Map<string, AlignableStation>();
  const adj = new Map<string, Set<string>>();
  for (let i = 0; i < picked.length; i += 1) {
    byId.set(picked[i].id, picked[i]);
    adj.set(picked[i].id, new Set());
  }

  for (let i = 0; i < sections.length; i += 1) {
    const sec = sections[i];
    if (sec.startStationId === sec.endStationId) continue;
    if (byId.has(sec.startStationId) && byId.has(sec.endStationId)) {
      adj.get(sec.startStationId)!.add(sec.endStationId);
      adj.get(sec.endStationId)!.add(sec.startStationId);
    }
  }

  const orientChain = (chain: AlignableStation[]): AlignableStation[] => {
    if (chain.length < 2) return chain;
    const first = chain[0];
    const last = chain[chain.length - 1];
    if (anchorStationIds && anchorStationIds.size > 0) {
      const firstAnchored = anchorStationIds.has(first.id);
      const lastAnchored = anchorStationIds.has(last.id);
      if (lastAnchored && !firstAnchored) {
        return [...chain].reverse();
      }
      if (firstAnchored && !lastAnchored) {
        return chain;
      }
    }
    const dx = last.x - first.x;
    const dy = last.y - first.y;
    const shouldReverse = Math.abs(dx) >= Math.abs(dy) ? dx < 0 : dy < 0;
    return shouldReverse ? [...chain].reverse() : chain;
  };

  // Attempt 1: Exact topological open chain
  let allDegLe2 = true;
  const endpoints: string[] = [];
  adj.forEach((neighbors, id) => {
    if (neighbors.size > 2) allDegLe2 = false;
    if (neighbors.size === 1) endpoints.push(id);
  });

  if (allDegLe2 && endpoints.length === 2) {
    const visited = new Set<string>();
    const chain: AlignableStation[] = [];
    let curr: string | undefined = endpoints[0];
    while (curr && !visited.has(curr)) {
      visited.add(curr);
      const st = byId.get(curr);
      if (st) chain.push(st);
      let nextId: string | undefined;
      adj.get(curr)?.forEach((nb) => {
        if (!visited.has(nb) && !nextId) nextId = nb;
      });
      curr = nextId;
    }
    if (chain.length === picked.length) {
      return orientChain(chain);
    }
  }

  // Attempt 2: 2D PCA principal axis projection
  let meanX = 0;
  let meanY = 0;
  for (let i = 0; i < picked.length; i += 1) {
    meanX += picked[i].x;
    meanY += picked[i].y;
  }
  meanX /= picked.length;
  meanY /= picked.length;

  let cxx = 0;
  let cxy = 0;
  let cyy = 0;
  for (let i = 0; i < picked.length; i += 1) {
    const dx = picked[i].x - meanX;
    const dy = picked[i].y - meanY;
    cxx += dx * dx;
    cxy += dx * dy;
    cyy += dy * dy;
  }

  let vx = 1;
  let vy = 0;
  const trace = cxx + cyy;
  if (trace > 1e-6) {
    const diff = cxx - cyy;
    const disc = Math.sqrt(diff * diff + 4 * cxy * cxy);
    const lambda1 = (trace + disc) / 2;
    if (Math.abs(cxy) > 1e-6) {
      vx = lambda1 - cyy;
      vy = cxy;
    } else if (cxx >= cyy) {
      vx = 1;
      vy = 0;
    } else {
      vx = 0;
      vy = 1;
    }
    const vLen = Math.hypot(vx, vy) || 1;
    vx /= vLen;
    vy /= vLen;
  }

  const sorted = [...picked].sort((a, b) => {
    const pa = (a.x - meanX) * vx + (a.y - meanY) * vy;
    const pb = (b.x - meanX) * vx + (b.y - meanY) * vy;
    return pa - pb || a.id.localeCompare(b.id);
  });

  return orientChain(sorted);
}

/**
 * 沿线一键拉直（支持八方向 0°/45°/90°/135° 标准角吸附、可选等距均分、自动识别并清理内部区间抖动拐点）。
 * 支持选中 >= 2 座车站（2 站可自动按八方向校直区间，>= 3 站将整段中间车站工整排列在直线上）。
 */
export function straightenSelectedStations(
  stations: ReadonlyArray<AlignableStation>,
  sections: ReadonlyArray<AlignableSection>,
  selectedIds: ReadonlySet<string>,
  options: StraightenStationsOptions = {}
): BatchAlignOperationResult {
  const {
    octilinear = true,
    equalSpacing = true,
    clearWaypoints = true,
    anchorStationIds
  } = options;

  const picked = collectSelectedRegularStations(stations, selectedIds);
  const updates = new Map<string, SmartAlignPoint>();
  const clearWaypointSectionIds = clearWaypoints ? findInternalWaypointSectionIds(sections, selectedIds) : [];

  if (picked.length < 2) {
    return { updates, clearWaypointSectionIds: [], stationCount: picked.length };
  }

  const ordered = orderStationsForStraightening(picked, sections, anchorStationIds);
  const start = ordered[0];
  const end = ordered[ordered.length - 1];
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const rawLen = Math.hypot(dx, dy);

  if (rawLen < 1e-4) {
    return { updates, clearWaypointSectionIds, stationCount: picked.length };
  }

  let ux = dx / rawLen;
  let uy = dy / rawLen;
  let span = rawLen;
  let snappedAngleDeg: number | undefined;

  if (octilinear) {
    const rawDeg = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
    const snappedDir = (Math.round(rawDeg / 45) * 45) % 360;
    const dirVec = OCTILINEAR_DIR_VECTORS[snappedDir] || { ux, uy };
    ux = dirVec.ux;
    uy = dirVec.uy;
    span = Math.max(0, dx * ux + dy * uy);
    snappedAngleDeg = snappedDir % 180;
  }

  const count = ordered.length;
  for (let i = 0; i < count; i += 1) {
    const st = ordered[i];
    let t: number;
    if (i === 0) {
      t = 0;
    } else if (i === count - 1) {
      t = span;
    } else if (equalSpacing) {
      t = (span * i) / (count - 1);
    } else {
      const proj = (st.x - start.x) * ux + (st.y - start.y) * uy;
      t = Math.max(0, Math.min(span, proj));
    }
    const nx = roundCoord(start.x + ux * t);
    const ny = roundCoord(start.y + uy * t);
    if (Math.hypot(nx - st.x, ny - st.y) > 0.05) {
      updates.set(st.id, { x: nx, y: ny });
    }
  }

  return {
    updates,
    clearWaypointSectionIds,
    snappedAngleDeg,
    stationCount: picked.length
  };
}
