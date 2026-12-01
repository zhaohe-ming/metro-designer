export interface WorldBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * Compute the visible world-space bounding box from the current Konva Stage viewport,
 * expanded by an overscan padding (in screen pixels) so nearby stations/labels/curves
 * stay pre-mounted during short drags and never pop at screen edges.
 */
export function computeVisibleWorldBounds(
  position: { x: number; y: number },
  scale: number,
  stageWidth: number,
  stageHeight: number,
  overscanPx = 360
): WorldBounds | null {
  if (
    !Number.isFinite(scale) ||
    scale <= 1e-6 ||
    !Number.isFinite(stageWidth) ||
    !Number.isFinite(stageHeight) ||
    stageWidth <= 0 ||
    stageHeight <= 0
  ) {
    return null;
  }
  const padScreen = Math.max(0, overscanPx);
  const minX = (-position.x - padScreen) / scale;
  const maxX = (stageWidth - position.x + padScreen) / scale;
  const minY = (-position.y - padScreen) / scale;
  const maxY = (stageHeight - position.y + padScreen) / scale;
  return { minX, maxX, minY, maxY };
}

/**
 * Compute an axis-aligned bounding box for a flat polyline `[x0, y0, x1, y1, ...]`.
 */
export function computeFlatPolylineBounds(flatPoints: readonly number[]): WorldBounds | null {
  if (!flatPoints || flatPoints.length < 2) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i + 1 < flatPoints.length; i += 2) {
    const x = flatPoints[i];
    const y = flatPoints[i + 1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, maxX, minY, maxY };
}

/**
 * Fast AABB intersection check with optional symmetric world-space margin.
 */
export function boundsIntersect(a: WorldBounds, b: WorldBounds, pad = 0): boolean {
  return (
    a.maxX + pad >= b.minX &&
    a.minX - pad <= b.maxX &&
    a.maxY + pad >= b.minY &&
    a.minY - pad <= b.maxY
  );
}

/**
 * Fast point-in-AABB check with optional world-space margin (e.g. for station dot + label).
 */
export function pointInBounds(x: number, y: number, bounds: WorldBounds, pad = 0): boolean {
  return (
    x + pad >= bounds.minX &&
    x - pad <= bounds.maxX &&
    y + pad >= bounds.minY &&
    y - pad <= bounds.maxY
  );
}

/**
 * Compute the world-space rectangle covered by a captured screen-resolution layer canvas
 * at the instant pan/zoom interaction starts.
 */
export function computeSnapshotWorldRect(
  position: { x: number; y: number },
  scale: number,
  stageWidth: number,
  stageHeight: number
): { x: number; y: number; width: number; height: number } | null {
  if (
    !Number.isFinite(scale) ||
    scale <= 1e-6 ||
    !Number.isFinite(stageWidth) ||
    !Number.isFinite(stageHeight) ||
    stageWidth <= 0 ||
    stageHeight <= 0
  ) {
    return null;
  }
  return {
    x: -position.x / scale,
    y: -position.y / scale,
    width: stageWidth / scale,
    height: stageHeight / scale
  };
}
