import {
  alignSelectedStations,
  computeSmartAlign,
  DEFAULT_SMART_ALIGN_PREFS,
  distributeSelectedStations,
  findInternalWaypointSectionIds,
  normalizeSmartAlignPreferences,
  straightenSelectedStations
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

describe('smartAlign phase 2 batch alignment, distribution & octilinear straightening', () => {
  const sampleStations = [
    { id: 's1', x: 100, y: 120 },
    { id: 's2', x: 210, y: 145 },
    { id: 's3', x: 340, y: 110 },
    { id: 's4', x: 400, y: 130 },
    { id: 'j1', x: 250, y: 125, kind: 'junction' }
  ];

  test('alignSelectedStations performs 6-way alignment and ignores junction stations', () => {
    const sel = new Set(['s1', 's2', 's3', 's4', 'j1']);

    const left = alignSelectedStations(sampleStations, sel, 'left');
    expect(left.stationCount).toBe(4);
    expect(left.updates.has('j1')).toBe(false);
    expect(left.updates.has('s1')).toBe(false);
    expect(left.updates.get('s2')).toEqual({ x: 100, y: 145 });
    expect(left.updates.get('s4')).toEqual({ x: 100, y: 130 });

    const centerX = alignSelectedStations(sampleStations, sel, 'centerX');
    expect(centerX.updates.get('s1')).toEqual({ x: 250, y: 120 });
    expect(centerX.updates.get('s4')).toEqual({ x: 250, y: 130 });

    const right = alignSelectedStations(sampleStations, sel, 'right');
    expect(right.updates.get('s1')).toEqual({ x: 400, y: 120 });

    const top = alignSelectedStations(sampleStations, sel, 'top');
    expect(top.updates.get('s2')).toEqual({ x: 210, y: 110 });
    expect(top.updates.has('s3')).toBe(false);

    const centerY = alignSelectedStations(sampleStations, sel, 'centerY');
    expect(centerY.updates.get('s1')).toEqual({ x: 100, y: 127.5 });

    const bottom = alignSelectedStations(sampleStations, sel, 'bottom');
    expect(bottom.updates.get('s3')).toEqual({ x: 340, y: 145 });
  });

  test('distributeSelectedStations spaces intermediates evenly while pinning outer stations', () => {
    const sel = new Set(['s1', 's2', 's3', 's4']);
    const horiz = distributeSelectedStations(sampleStations, sel, 'horizontal');
    // s1=100, s4=400 -> steps of 100 => s2=200, s3=300
    expect(horiz.updates.has('s1')).toBe(false);
    expect(horiz.updates.has('s4')).toBe(false);
    expect(horiz.updates.get('s2')).toEqual({ x: 200, y: 145 });
    expect(horiz.updates.get('s3')).toEqual({ x: 300, y: 110 });

    // Requires >= 3 stations
    const two = distributeSelectedStations(sampleStations, new Set(['s1', 's4']), 'horizontal');
    expect(two.updates.size).toBe(0);
  });

  test('straightenSelectedStations snaps a connected chain to 45° octilinear line with equal spacing and clears internal waypoints', () => {
    // Nearly 45° diagonal chain s1 -> s2 -> s3 -> s4 with jitter and internal waypoints
    const diagStations = [
      { id: 's1', x: 100, y: 100 },
      { id: 's2', x: 190, y: 165 },
      { id: 's3', x: 260, y: 280 },
      { id: 's4', x: 400, y: 390 }
    ];
    const sections = [
      { id: 'sec1', startStationId: 's1', endStationId: 's2', waypoints: [{ x: 140, y: 130 }] },
      { id: 'sec2', startStationId: 's2', endStationId: 's3', waypoints: [{ x: 220, y: 215 }] },
      { id: 'sec3', startStationId: 's3', endStationId: 's4', waypoints: [] },
      { id: 'secExt', startStationId: 's4', endStationId: 's5', waypoints: [{ x: 450, y: 400 }] }
    ];
    const sel = new Set(['s1', 's2', 's3', 's4']);

    expect(findInternalWaypointSectionIds(sections, sel)).toEqual(['sec1', 'sec2']);

    const res = straightenSelectedStations(diagStations, sections, sel, {
      octilinear: true,
      equalSpacing: true,
      clearWaypoints: true
    });

    expect(res.snappedAngleDeg).toBe(45);
    expect(res.clearWaypointSectionIds).toEqual(['sec1', 'sec2']);
    // s1 stays pinned at (100, 100); dx=300, dy=290 projected onto 45° -> (295, 295) offset => s4=(395, 395)
    expect(res.updates.has('s1')).toBe(false);
    const p4 = res.updates.get('s4')!;
    expect(p4.x).toBeCloseTo(395, 1);
    expect(p4.y).toBeCloseTo(395, 1);
    // All points lie strictly on y = x (45°) and are evenly spaced
    const p2 = res.updates.get('s2')!;
    const p3 = res.updates.get('s3')!;
    expect(p2.x).toBeCloseTo(p2.y, 1);
    expect(p3.x).toBeCloseTo(p3.y, 1);
    expect(Math.abs(p2.x - 100 - (p3.x - p2.x))).toBeLessThanOrEqual(0.15);
    expect(Math.abs(p3.x - p2.x - (p4.x - p3.x))).toBeLessThanOrEqual(0.15);
  });

  test('straightenSelectedStations keeps interchange endpoint anchored when only one end is an interchange', () => {
    const lineStations = [
      { id: 'a', x: 100, y: 112 },
      { id: 'b', x: 250, y: 125 },
      { id: 'hub', x: 400, y: 100 }
    ];
    const sections = [
      { id: 'e1', startStationId: 'a', endStationId: 'b' },
      { id: 'e2', startStationId: 'b', endStationId: 'hub' }
    ];
    const res = straightenSelectedStations(lineStations, sections, new Set(['a', 'b', 'hub']), {
      octilinear: true,
      equalSpacing: true,
      anchorStationIds: new Set(['hub'])
    });
    expect(res.snappedAngleDeg).toBe(0);
    // hub stays strictly pinned at y=100; a and b align to y=100
    expect(res.updates.has('hub')).toBe(false);
    expect(res.updates.get('a')).toEqual({ x: 100, y: 100 });
    expect(res.updates.get('b')).toEqual({ x: 250, y: 100 });
  });

  test('straightenSelectedStations supports free-angle projection preserving relative spacing', () => {
    const pts = [
      { id: 'p1', x: 0, y: 0 },
      { id: 'p2', x: 40, y: 30 },
      { id: 'p3', x: 200, y: 100 }
    ];
    const res = straightenSelectedStations(pts, [], new Set(['p1', 'p2', 'p3']), {
      octilinear: false,
      equalSpacing: false,
      clearWaypoints: false
    });
    expect(res.snappedAngleDeg).toBeUndefined();
    expect(res.updates.has('p1')).toBe(false);
    expect(res.updates.has('p3')).toBe(false);
    // p2 projected onto line from (0,0) to (200,100) (slope 0.5) => closer to p1 than midpoint
    const p2 = res.updates.get('p2')!;
    expect(p2.y).toBeCloseTo(p2.x * 0.5, 1);
    expect(p2.x).toBeLessThan(80);
  });
});
