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
