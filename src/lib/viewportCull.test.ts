import {
  boundsIntersect,
  computeFlatPolylineBounds,
  computeSnapshotWorldRect,
  computeVisibleWorldBounds,
  pointInBounds
} from './viewportCull';

describe('viewportCull helpers', () => {
  test('computeVisibleWorldBounds projects screen rect + overscan into world space', () => {
    const b = computeVisibleWorldBounds({ x: -200, y: 100 }, 2, 1000, 600, 100);
    expect(b).toEqual({
      minX: (200 - 100) / 2,
      maxX: (1000 + 200 + 100) / 2,
      minY: (-100 - 100) / 2,
      maxY: (600 - 100 + 100) / 2
    });
  });

  test('computeVisibleWorldBounds returns null for degenerate stage or scale', () => {
    expect(computeVisibleWorldBounds({ x: 0, y: 0 }, 0, 1000, 600)).toBeNull();
    expect(computeVisibleWorldBounds({ x: 0, y: 0 }, 1, 0, 600)).toBeNull();
    expect(computeVisibleWorldBounds({ x: 0, y: 0 }, -1, 1000, 600)).toBeNull();
  });

  test('computeFlatPolylineBounds extracts exact AABB from flat coordinate array', () => {
    expect(computeFlatPolylineBounds([])).toBeNull();
    expect(computeFlatPolylineBounds([10, -20, 45, 30, -5, 12])).toEqual({
      minX: -5,
      maxX: 45,
      minY: -20,
      maxY: 30
    });
  });

  test('boundsIntersect handles disjoint, overlapping, and padded boxes', () => {
    const view = { minX: 0, maxX: 100, minY: 0, maxY: 100 };
    expect(boundsIntersect({ minX: -50, maxX: 20, minY: 50, maxY: 60 }, view)).toBe(true);
    expect(boundsIntersect({ minX: 110, maxX: 200, minY: 0, maxY: 100 }, view)).toBe(false);
    expect(boundsIntersect({ minX: 110, maxX: 200, minY: 0, maxY: 100 }, view, 15)).toBe(true);
  });

  test('pointInBounds respects world padding for wide station labels', () => {
    const view = { minX: 100, maxX: 500, minY: 100, maxY: 400 };
    expect(pointInBounds(250, 250, view)).toBe(true);
    expect(pointInBounds(80, 250, view, 0)).toBe(false);
    expect(pointInBounds(80, 250, view, 30)).toBe(true);
  });

  test('computeSnapshotWorldRect aligns captured screen canvas 1:1 with stage transform', () => {
    const rect = computeSnapshotWorldRect({ x: 300, y: -150 }, 0.5, 1200, 800);
    expect(rect).toEqual({ x: -600, y: 300, width: 2400, height: 1600 });
    // Verify mapping top-left & bottom-right corners back to screen yields (0,0) and (1200,800)
    expect(rect!.x * 0.5 + 300).toBeCloseTo(0);
    expect(rect!.y * 0.5 - 150).toBeCloseTo(0);
    expect((rect!.x + rect!.width) * 0.5 + 300).toBeCloseTo(1200);
    expect((rect!.y + rect!.height) * 0.5 - 150).toBeCloseTo(800);
  });
});
