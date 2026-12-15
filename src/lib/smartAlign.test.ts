import {
  computeSmartAlign,
  DEFAULT_SMART_ALIGN_PREFS,
  normalizeSmartAlignPreferences
} from './smartAlign';

describe('smartAlign geometry engine', () => {
  test('snaps horizontal drawing ray to exact vertical plumb line of another station', () => {
    // Drawing horizontally from A(100, 200) eastwards; target station B is at (320, 420)
    const res = computeSmartAlign({
      rawPoint: { x: 315, y: 203 },
      anchorPoints: [{ x: 100, y: 200 }],
      candidates: [{ id: 'b', name: '城市中心', x: 320, y: 420 }],
      viewScale: 1,
      prefs: DEFAULT_SMART_ALIGN_PREFS,
      mode: 'draw'
    });

    expect(res.snapped).toBe(true);
    expect(res.isIntersection).toBe(true);
    expect(res.isRightAngle).toBe(true);
    expect(res.x).toBeCloseTo(320, 5);
    expect(res.y).toBeCloseTo(200, 5);
    expect(res.guides).toHaveLength(2);
    expect(res.guides[0].kind).toBe('primary');
    expect(res.guides[1].kind).toBe('cross');
    expect(res.targets).toHaveLength(1);
    expect(res.targets[0].id).toBe('b');
    expect(res.badgeLabel).toContain('垂线对齐');
    expect(res.badgeLabel).toContain('城市中心');
  });

  test('snaps 45-degree diagonal drawing ray to exact vertical plumb line of target station so next leg is vertical', () => {
    // Drawing 45° south-east from A(100, 100) -> ray y = x; target station B is at (260, 440)
    // Exact intersection with vertical x = 260 is Q(260, 260)
    const res = computeSmartAlign({
      rawPoint: { x: 256, y: 261 },
      anchorPoints: [{ x: 100, y: 100 }],
      candidates: [{ id: 'b', name: '新城', x: 260, y: 440 }],
      viewScale: 1,
      prefs: DEFAULT_SMART_ALIGN_PREFS,
      mode: 'draw'
    });

    expect(res.snapped).toBe(true);
    expect(res.isIntersection).toBe(true);
    expect(res.isRightAngle).toBe(false);
    expect(res.x).toBeCloseTo(260, 5);
    expect(res.y).toBeCloseTo(260, 5);
    // Vector A->Q is strictly 45°, and Q->B is strictly vertical (Q.x === B.x)
    expect(res.x - 100).toBeCloseTo(res.y - 100, 5);
    expect(res.x).toBeCloseTo(260, 5);
    expect(res.badgeLabel).toContain('垂线对齐');
  });

  test('respects diagonalCrossGuides preference for 45-degree cross-station rays', () => {
    // Drawing horizontally along y = 100 from A(0, 100).
    // Station B is at (300, 200): its 135° diagonal line passes through (200, 100) because (200-300) = -(100-200).
    const baseInput = {
      rawPoint: { x: 197, y: 101 },
      anchorPoints: [{ x: 0, y: 100 }],
      candidates: [{ id: 'b', name: '东岸', x: 300, y: 200 }],
      viewScale: 1,
      mode: 'draw' as const
    };

    // With diagonalCrossGuides OFF: only snaps to primary horizontal ray (x stays ~197, no cross intersection)
    const offRes = computeSmartAlign({
      ...baseInput,
      prefs: { ...DEFAULT_SMART_ALIGN_PREFS, diagonalCrossGuides: false }
    });
    expect(offRes.isIntersection).toBe(false);
    expect(offRes.x).toBeCloseTo(197, 3);
    expect(offRes.y).toBeCloseTo(100, 5);

    // With diagonalCrossGuides ON: locks to exact intersection (200, 100)
    const onRes = computeSmartAlign({
      ...baseInput,
      prefs: { ...DEFAULT_SMART_ALIGN_PREFS, diagonalCrossGuides: true }
    });
    expect(onRes.isIntersection).toBe(true);
    expect(onRes.x).toBeCloseTo(200, 5);
    expect(onRes.y).toBeCloseTo(100, 5);
    expect(onRes.badgeLabel).toContain('斜线对齐');
    expect(onRes.targets[0].id).toBe('b');
  });

  test('snaps to equal station spacing along straight continuation when enabled', () => {
    // Previous segment: (0, 200) -> (120, 200), distance = 120. Next equal stop is (240, 200).
    const res = computeSmartAlign({
      rawPoint: { x: 235, y: 202 },
      anchorPoints: [{ x: 120, y: 200 }],
      prevAnchorPoint: { x: 0, y: 200 },
      candidates: [],
      viewScale: 1,
      prefs: { ...DEFAULT_SMART_ALIGN_PREFS, equalSpacing: true },
      mode: 'draw'
    });

    expect(res.snapped).toBe(true);
    expect(res.x).toBeCloseTo(240, 5);
    expect(res.y).toBeCloseTo(200, 5);
    expect(res.spacingIndicator?.worldDistance).toBeCloseTo(120, 5);
    expect(res.badgeLabel).toBe('等距对齐');

    const disabledRes = computeSmartAlign({
      rawPoint: { x: 235, y: 202 },
      anchorPoints: [{ x: 120, y: 200 }],
      prevAnchorPoint: { x: 0, y: 200 },
      candidates: [],
      viewScale: 1,
      prefs: { ...DEFAULT_SMART_ALIGN_PREFS, equalSpacing: false },
      mode: 'draw'
    });
    expect(disabledRes.spacingIndicator).toBeUndefined();
    expect(disabledRes.x).toBeCloseTo(235, 3);
    expect(disabledRes.y).toBeCloseTo(200, 5);
  });

  test('supports 2D X/Y crosshair intersection against two distinct stations when placing first station or dragging freely', () => {
    const res = computeSmartAlign({
      rawPoint: { x: 304, y: 196 },
      anchorPoints: [],
      candidates: [
        { id: 's1', name: '北站', x: 300, y: 50 },
        { id: 's2', name: '西站', x: 80, y: 200 }
      ],
      viewScale: 1,
      prefs: DEFAULT_SMART_ALIGN_PREFS,
      mode: 'draw'
    });

    expect(res.snapped).toBe(true);
    expect(res.isIntersection).toBe(true);
    expect(res.isRightAngle).toBe(true);
    expect(res.x).toBe(300);
    expect(res.y).toBe(200);
    expect(res.targets.map((t) => t.id)).toEqual(['s1', 's2']);
  });

  test('returns raw point untouched when disabled in settings or bypassed with Alt', () => {
    const raw = { x: 315, y: 203 };
    const off = computeSmartAlign({
      rawPoint: raw,
      anchorPoints: [{ x: 100, y: 200 }],
      candidates: [{ id: 'b', name: '城市中心', x: 320, y: 420 }],
      viewScale: 1,
      prefs: { enabled: false, diagonalCrossGuides: true, equalSpacing: true },
      mode: 'draw'
    });
    expect(off.snapped).toBe(false);
    expect(off.x).toBe(315);
    expect(off.y).toBe(203);
    expect(off.guides).toEqual([]);

    const altBypass = computeSmartAlign({
      rawPoint: raw,
      anchorPoints: [{ x: 100, y: 200 }],
      candidates: [{ id: 'b', name: '城市中心', x: 320, y: 420 }],
      viewScale: 1,
      prefs: DEFAULT_SMART_ALIGN_PREFS,
      bypassSnap: true,
      mode: 'draw'
    });
    expect(altBypass.snapped).toBe(false);
    expect(altBypass.guides).toEqual([]);
  });

  test('normalizes stored preference objects safely', () => {
    expect(normalizeSmartAlignPreferences(null)).toEqual(DEFAULT_SMART_ALIGN_PREFS);
    expect(normalizeSmartAlignPreferences({ enabled: false, diagonalCrossGuides: true })).toEqual({
      enabled: false,
      diagonalCrossGuides: true,
      equalSpacing: true
    });
  });
});
