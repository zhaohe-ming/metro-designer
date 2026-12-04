import {
  buildSectionRenderGeometry,
  computeDirectedParallelOffset,
  computeNetworkParallelLayout,
  findWaypointInsertIndex,
  moveLineInParallelOrder,
  offsetPolylinePoints
} from './offsetPath';
import { buildMetroSvg } from './exportSvg';
import { DEFAULT_MAP_SETTINGS } from '../types';

describe('computeDirectedParallelOffset', () => {
  it('fixes opposite-direction overlap: A->B and B->A receive opposite world-space shifts', () => {
    const d1 = computeDirectedParallelOffset('s1', 's2', 0, 2, 8);
    const d2 = computeDirectedParallelOffset('s2', 's1', 1, 2, 8);

    const line1Shifted = offsetPolylinePoints([{ x: 0, y: 0 }, { x: 100, y: 0 }], d1);
    const line2Shifted = offsetPolylinePoints([{ x: 100, y: 0 }, { x: 0, y: 0 }], d2);

    expect(line1Shifted[0].y).toBeCloseTo(-4, 5);
    expect(line1Shifted[1].y).toBeCloseTo(-4, 5);
    expect(line2Shifted[0].y).toBeCloseTo(4, 5);
    expect(line2Shifted[1].y).toBeCloseTo(4, 5);
  });
});

describe('offsetPolylinePoints & concentric corner rounding', () => {
  it('computes exact miter bisector at 90-degree bends and concentric inner/outer radii', () => {
    const base = [
      { x: 0, y: 0 },
      { x: 100, y: 0, radius: 20 },
      { x: 100, y: 100 }
    ];

    const inner = offsetPolylinePoints(base, 4, 0);
    const outer = offsetPolylinePoints(base, -4, 0);

    expect(inner[1].x).toBeCloseTo(96, 5);
    expect(inner[1].y).toBeCloseTo(4, 5);
    expect(inner[1].radius).toBeCloseTo(16, 5);

    expect(outer[1].x).toBeCloseTo(104, 5);
    expect(outer[1].y).toBeCloseTo(-4, 5);
    expect(outer[1].radius).toBeCloseTo(24, 5);

    const innerGeom = buildSectionRenderGeometry(base, 4, 0);
    const outerGeom = buildSectionRenderGeometry(base, -4, 0);
    expect(innerGeom.renderPoints.length).toBeGreaterThan(4);
    expect(outerGeom.renderPoints.length).toBeGreaterThan(4);
  });
});

describe('findWaypointInsertIndex', () => {
  it('inserts into the exact sub-segment clicked regardless of start/end station order or U-turns', () => {
    const start = { x: 200, y: 0 };
    const waypoints = [
      { x: 120, y: 60 },
      { x: 60, y: 60 }
    ];
    const end = { x: 0, y: 0 };

    expect(findWaypointInsertIndex(start, waypoints, end, { x: 30, y: 31 }).insertIndex).toBe(2);
    expect(findWaypointInsertIndex(start, waypoints, end, { x: 90, y: 58 }).insertIndex).toBe(1);
    expect(findWaypointInsertIndex(start, waypoints, end, { x: 160, y: 29 }).insertIndex).toBe(0);
  });
});

describe('Corridor parallel continuity, custom ordering & express skip-stop avoidance', () => {
  test('multi-station shared corridor (including 90-degree turn & random UUIDs & reversed section) keeps each line on the exact same side without crossing', () => {
    const stations = {
      A: { x: 100, y: 300 }, // id: st_900
      B: { x: 220, y: 300 }, // id: st_102
      C: { x: 340, y: 300 }, // id: st_550
      D: { x: 340, y: 460 }  // id: st_007 (在 C 站向南 90° 拐弯)
    };

    const lineOrderMap = new Map<string, number>([
      ['l1', 0],
      ['l2', 1]
    ]);

    const sections = [
      { id: 's1_ab', lineId: 'l1', startStationId: 'st_900', endStationId: 'st_102', points: [stations.A, stations.B] },
      { id: 's1_bc', lineId: 'l1', startStationId: 'st_102', endStationId: 'st_550', points: [stations.B, stations.C] },
      { id: 's1_cd', lineId: 'l1', startStationId: 'st_550', endStationId: 'st_007', points: [stations.C, stations.D] },
      { id: 's2_ba', lineId: 'l2', startStationId: 'st_102', endStationId: 'st_900', points: [stations.B, stations.A] },
      { id: 's2_bc', lineId: 'l2', startStationId: 'st_102', endStationId: 'st_550', points: [stations.B, stations.C] },
      { id: 's2_dc', lineId: 'l2', startStationId: 'st_007', endStationId: 'st_550', points: [stations.D, stations.C] }
    ];

    const layout = computeNetworkParallelLayout({
      sections,
      lineOrderMap,
      gap: 9
    });

    const g1AB = buildSectionRenderGeometry([stations.A, stations.B], layout.bySectionId.get('s1_ab')!.directedOffset, 0);
    const g2BA = buildSectionRenderGeometry([stations.B, stations.A], layout.bySectionId.get('s2_ba')!.directedOffset, 0);
    const g1BC = buildSectionRenderGeometry([stations.B, stations.C], layout.bySectionId.get('s1_bc')!.directedOffset, 0);
    const g2BC = buildSectionRenderGeometry([stations.B, stations.C], layout.bySectionId.get('s2_bc')!.directedOffset, 0);

    expect(g1AB.shiftedPoints[0].y).toBeCloseTo(295.5, 3);
    expect(g1BC.shiftedPoints[0].y).toBeCloseTo(295.5, 3);
    expect(g2BA.shiftedPoints[0].y).toBeCloseTo(304.5, 3);
    expect(g2BC.shiftedPoints[0].y).toBeCloseTo(304.5, 3);

    const g1CD = buildSectionRenderGeometry([stations.C, stations.D], layout.bySectionId.get('s1_cd')!.directedOffset, 0);
    const g2DC = buildSectionRenderGeometry([stations.D, stations.C], layout.bySectionId.get('s2_dc')!.directedOffset, 0);
    expect(g1CD.shiftedPoints[0].x).toBeCloseTo(344.5, 3);
    expect(g2DC.shiftedPoints[0].x).toBeCloseTo(335.5, 3);

    expect(layout.bySectionId.get('s1_ab')!.corridorSectionIds).toHaveLength(6);
  });

  test('express line spanning multiple local sections (A -> D over A-B-C-D) triggers 2-slot parallel avoidance without affecting perpendicular crossing lines', () => {
    const A = { x: 100, y: 200 };
    const B = { x: 200, y: 200 };
    const C = { x: 300, y: 200 };
    const D = { x: 400, y: 200 };

    const lineOrderMap = new Map<string, number>([
      ['express', 0],
      ['local', 1],
      ['cross', 2]
    ]);

    const sections = [
      { id: 'exp_ad', lineId: 'express', startStationId: 'A', endStationId: 'D', points: [A, D] },
      { id: 'loc_ab', lineId: 'local', startStationId: 'A', endStationId: 'B', points: [A, B] },
      { id: 'loc_bc', lineId: 'local', startStationId: 'B', endStationId: 'C', points: [B, C] },
      { id: 'loc_cd', lineId: 'local', startStationId: 'C', endStationId: 'D', points: [C, D] },
      {
        id: 'crs_ns',
        lineId: 'cross',
        startStationId: 'N',
        endStationId: 'S',
        points: [
          { x: 250, y: 80 },
          { x: 250, y: 320 }
        ]
      }
    ];

    const layout = computeNetworkParallelLayout({
      sections,
      lineOrderMap,
      gap: 9,
      stationLineCounts: { A: 2, B: 1, C: 1, D: 2, N: 1, S: 1 }
    });

    const expMeta = layout.bySectionId.get('exp_ad')!;
    const locAB = layout.bySectionId.get('loc_ab')!;
    const locBC = layout.bySectionId.get('loc_bc')!;
    const locCD = layout.bySectionId.get('loc_cd')!;
    const crossMeta = layout.bySectionId.get('crs_ns')!;

    expect(expMeta.totalSlots).toBe(2);
    expect(locAB.totalSlots).toBe(2);
    expect(locBC.totalSlots).toBe(2);
    expect(locCD.totalSlots).toBe(2);

    expect(expMeta.directedOffset).toBeCloseTo(-4.5, 3);
    expect(locAB.directedOffset).toBeCloseTo(4.5, 3);
    expect(locBC.directedOffset).toBeCloseTo(4.5, 3);
    expect(locCD.directedOffset).toBeCloseTo(4.5, 3);

    expect(crossMeta.totalSlots).toBe(1);
    expect(crossMeta.directedOffset).toBe(0);

    expect(layout.stationTrackNudges.get('A')).toBeUndefined();
    expect(layout.stationTrackNudges.get('D')).toBeUndefined();
    expect(layout.stationTrackNudges.get('B')?.dy).toBeCloseTo(4.5, 3);
    expect(layout.stationTrackNudges.get('C')?.dy).toBeCloseTo(4.5, 3);
  });

  test('user parallelOrder swaps top/bottom or left/right order cleanly and integrates with SVG export', () => {
    const swapped = moveLineInParallelOrder(['l1', 'l2'], 'l1', 'swap');
    expect(swapped).toEqual(['l2', 'l1']);

    const svg = buildMetroSvg({
      lines: [
        { id: 'l1', name: '1号线', color: '#ef4444', stationIds: ['A', 'B', 'C'], sectionIds: ['s_ab', 's_bc'] },
        { id: 'r1', name: '快线', color: '#2563eb', stationIds: ['A', 'C'], sectionIds: ['s_ac'] }
      ],
      stations: [
        { id: 'A', name: '起点', x: 100, y: 200 },
        { id: 'B', name: '中间站', x: 220, y: 200 },
        { id: 'C', name: '终点', x: 340, y: 200 }
      ],
      sections: [
        { id: 's_ab', lineId: 'l1', startStationId: 'A', endStationId: 'B', parallelOrder: ['r1', 'l1'] },
        { id: 's_bc', lineId: 'l1', startStationId: 'B', endStationId: 'C', parallelOrder: ['r1', 'l1'] },
        { id: 's_ac', lineId: 'r1', startStationId: 'A', endStationId: 'C', parallelOrder: ['r1', 'l1'] }
      ],
      mapSettings: DEFAULT_MAP_SETTINGS
    });

    expect(svg).toContain('M 100 195.6 L 340 195.6');
    expect(svg).toContain('M 100 204.4 L 220 204.4');
    expect(svg).toContain('cy="204.4"');
  });

  test('shallow-angle X-crossing lines (~19deg like Guangfo vs Intercity) and zoomed-out nearby tracks never falsely offset or detach from station dots', () => {
    const lineOrderMap = new Map<string, number>([
      ['gf', 0],
      ['ic', 1],
      ['nearby', 2]
    ]);
    // Exact geometry from real Foshan 澜石 -> 世纪莲 crossing 广肇广惠城际 张槎 -> 顺德北 (~19.4° angle)
    const sections = [
      {
        id: 'gf_ls_sjl',
        lineId: 'gf',
        startStationId: 'lanshi',
        endStationId: 'shijilian',
        points: [
          { x: -2775.5, y: -682.4 },
          { x: -2734.7, y: -582.0 }
        ]
      },
      {
        id: 'ic_zc_sdb',
        lineId: 'ic',
        startStationId: 'zhangcha',
        endStationId: 'shundebei',
        points: [
          { x: -2880, y: -770 },
          { x: -2620, y: -480 }
        ]
      },
      // Separate parallel line 14px away (must stay unshifted even when zoomed-out gap = 14px!)
      {
        id: 'near_sep',
        lineId: 'nearby',
        startStationId: 'p1',
        endStationId: 'p2',
        points: [
          { x: -2761.5, y: -682.4 },
          { x: -2720.7, y: -582.0 }
        ]
      }
    ];

    for (const gap of [5.5, 9, 14.5]) {
      const layout = computeNetworkParallelLayout({
        sections,
        lineOrderMap,
        gap,
        stationLineCounts: { lanshi: 1, shijilian: 1, zhangcha: 1, shundebei: 1, p1: 1, p2: 1 }
      });
      expect(layout.bySectionId.get('gf_ls_sjl')!.directedOffset).toBe(0);
      expect(layout.bySectionId.get('ic_zc_sdb')!.directedOffset).toBe(0);
      expect(layout.bySectionId.get('near_sep')!.directedOffset).toBe(0);
    }
  });

  test('diverging overlap leaving a shared hub pins un-nudged single-line stations back to station centers', () => {
    const H = { x: 200, y: 100 }; // shared interchange (e.g. 罗山路)
    const A = { x: 200, y: 200 }; // line 11 next stop (秀沿路), then turns east
    const A2 = { x: 300, y: 200 };
    const B = { x: 200, y: 280 }; // line 16 next stop (周浦东), continues south
    const B2 = { x: 200, y: 380 };

    const layout = computeNetworkParallelLayout({
      sections: [
        { id: 'l11_ha', lineId: 'l11', startStationId: 'H', endStationId: 'A', points: [H, A] },
        { id: 'l11_aa2', lineId: 'l11', startStationId: 'A', endStationId: 'A2', points: [A, A2] },
        { id: 'l16_hb', lineId: 'l16', startStationId: 'H', endStationId: 'B', points: [H, B] },
        { id: 'l16_bb2', lineId: 'l16', startStationId: 'B', endStationId: 'B2', points: [B, B2] }
      ],
      lineOrderMap: new Map([['l11', 0], ['l16', 1]]),
      gap: 8,
      stationLineCounts: { H: 2, A: 1, A2: 1, B: 1, B2: 1 }
    });

    const m11 = layout.bySectionId.get('l11_ha')!;
    const m16 = layout.bySectionId.get('l16_hb')!;
    expect(m11.pinEndToCenter).toBe(true);
    expect(m16.pinEndToCenter).toBe(true);

    const g11 = buildSectionRenderGeometry([H, A], m11.directedOffset, 0, m11);
    const g16 = buildSectionRenderGeometry([H, B], m16.directedOffset, 0, m16);
    // Separated at hub H, yet landing dead-center on single-line dots A and B!
    expect(Math.abs(g11.shiftedPoints[0].x - g16.shiftedPoints[0].x)).toBeCloseTo(8, 3);
    expect(g11.shiftedPoints[1]).toMatchObject({ x: A.x, y: A.y });
    expect(g16.shiftedPoints[1]).toMatchObject({ x: B.x, y: B.y });
  });

  test('nearby diverging avenues and separate parallel corridors never snowball-merge into mega-clusters', () => {
    // Reproduces Midtown Manhattan geometry: Times Sq -> 50 St (1/2/3) vs Times Sq -> 49 St (N/R/W) diverging ~6.9 deg,
    // plus 7th Ave Chambers->Franklin vs 8th Ave WTC->Canal (~5.1px apart, zero shared stations).
    const timesSq = { x: -45.7, y: -324 };
    const st50 = { x: -23.2, y: -371.6 };
    const st59 = { x: -11, y: -423.6 };
    const st49 = { x: -24.9, y: -357 };
    const st57 = { x: -4, y: -394.9 };

    const wtc = { x: -181.3, y: 20.3 };
    const chambers = { x: -176.4, y: -3.8 };
    const franklin = { x: -162, y: -34.3 };
    const canal8 = { x: -152.1, y: -46.3 };

    const layout = computeNetworkParallelLayout({
      sections: [
        { id: 'r1_a', lineId: 'r1', startStationId: 'tsq', endStationId: 's50', points: [timesSq, st50] },
        { id: 'r1_b', lineId: 'r1', startStationId: 's50', endStationId: 's59', points: [st50, st59] },
        { id: 'r2_exp', lineId: 'r2', startStationId: 'tsq', endStationId: 's59', points: [timesSq, st50, st59] },
        { id: 'y1_a', lineId: 'y1', startStationId: 'tsq', endStationId: 's49', points: [timesSq, st49] },
        { id: 'y1_b', lineId: 'y1', startStationId: 's49', endStationId: 's57', points: [st49, st57] },
        { id: 'y2_exp', lineId: 'y2', startStationId: 'tsq', endStationId: 's57', points: [timesSq, st57] },
        { id: 'red_cf', lineId: 'r1', startStationId: 'chm', endStationId: 'frk', points: [chambers, franklin] },
        { id: 'blue_wc', lineId: 'b1', startStationId: 'wtc', endStationId: 'can8', points: [wtc, canal8] }
      ],
      lineOrderMap: new Map([
        ['r1', 0],
        ['r2', 1],
        ['y1', 2],
        ['y2', 3],
        ['b1', 4]
      ]),
      gap: 8.8,
      stationLineCounts: { tsq: 4, s50: 1, s59: 2, s49: 1, s57: 2, chm: 1, frk: 1, wtc: 1, can8: 1 }
    });

    // Red 7th Ave (2 lines) and Yellow Broadway (2 lines) stay strictly separate instead of merging into a 4-line mega-cluster
    expect(layout.bySectionId.get('r1_a')!.totalSlots).toBe(2);
    expect(layout.bySectionId.get('r2_exp')!.totalSlots).toBe(2);
    expect(layout.bySectionId.get('y1_a')!.totalSlots).toBe(2);
    expect(layout.bySectionId.get('y2_exp')!.totalSlots).toBe(2);

    // 7th Ave Chambers->Franklin and 8th Ave WTC->Canal never falsely cluster
    expect(layout.bySectionId.get('red_cf')!.totalSlots).toBe(1);
    expect(layout.bySectionId.get('blue_wc')!.totalSlots).toBe(1);
  });

  test('two disjoint trunk corridors crossing the same mega-hub both chain continuously without flipping sides', () => {
    // Hub H crossed by vertical Yellow (y1, y2, y3) AND parallel-running Green (g1, g2)
    // Southern green leg leans slightly west before H so without chaining across H it would flip sides
    const S_y = { x: 0, y: 200 };
    const H = { x: 0, y: 0 };
    const N_y = { x: 20, y: -200 };
    const S_g0 = { x: 80, y: 220 };
    const S_g1 = { x: -40, y: 120 };
    const N_g = { x: 60, y: -180 };

    const layout = computeNetworkParallelLayout({
      sections: [
        { id: 'y1_s', lineId: 'y1', startStationId: 'sy', endStationId: 'H', points: [S_y, H] },
        { id: 'y2_s', lineId: 'y2', startStationId: 'sy', endStationId: 'H', points: [S_y, H] },
        { id: 'y3_s', lineId: 'y3', startStationId: 'sy', endStationId: 'H', points: [S_y, H] },
        { id: 'y1_n', lineId: 'y1', startStationId: 'H', endStationId: 'ny', points: [H, N_y] },
        { id: 'y2_n', lineId: 'y2', startStationId: 'H', endStationId: 'ny', points: [H, N_y] },
        { id: 'y3_n', lineId: 'y3', startStationId: 'H', endStationId: 'ny', points: [H, N_y] },
        { id: 'g1_s0', lineId: 'g1', startStationId: 'sg0', endStationId: 'sg1', points: [S_g0, S_g1] },
        { id: 'g2_s0', lineId: 'g2', startStationId: 'sg0', endStationId: 'sg1', points: [S_g0, S_g1] },
        { id: 'g1_s1', lineId: 'g1', startStationId: 'sg1', endStationId: 'H', points: [S_g1, H] },
        { id: 'g2_s1', lineId: 'g2', startStationId: 'sg1', endStationId: 'H', points: [S_g1, H] },
        { id: 'g1_n', lineId: 'g1', startStationId: 'H', endStationId: 'ng', points: [H, N_g] },
        { id: 'g2_n', lineId: 'g2', startStationId: 'H', endStationId: 'ng', points: [H, N_g] }
      ],
      lineOrderMap: new Map([
        ['y1', 0],
        ['y2', 1],
        ['y3', 2],
        ['g1', 3],
        ['g2', 4]
      ]),
      gap: 8.8,
      stationLineCounts: { sy: 3, H: 5, ny: 3, sg0: 2, sg1: 2, ng: 2 }
    });

    // Both y1 and g1 preserve exact offset sign across hub H (no sign flip!)
    expect(Math.sign(layout.bySectionId.get('y1_s')!.directedOffset)).toBe(
      Math.sign(layout.bySectionId.get('y1_n')!.directedOffset)
    );
    expect(Math.sign(layout.bySectionId.get('g1_s1')!.directedOffset)).toBe(
      Math.sign(layout.bySectionId.get('g1_n')!.directedOffset)
    );
  });

  test('slot-count transitions and corner hubs anchor endpoints seamlessly with zero rendered break', () => {
    // 6-line trunk (A -> B) transitioning into 2-line branch (B -> C) and 1-line spur (B -> D)
    const A = { x: 0, y: 200 };
    const B = { x: 0, y: 0 };
    const C = { x: 0, y: -200 };
    const D = { x: 180, y: -40 };

    const lineIds = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6'];
    const sections = [
      ...lineIds.map((lid) => ({ id: `${lid}_ab`, lineId: lid, startStationId: 'A', endStationId: 'B', points: [A, B] })),
      { id: 'l1_bc', lineId: 'l1', startStationId: 'B', endStationId: 'C', points: [B, C] },
      { id: 'l2_bc', lineId: 'l2', startStationId: 'B', endStationId: 'C', points: [B, C] },
      { id: 'l6_bd', lineId: 'l6', startStationId: 'B', endStationId: 'D', points: [B, D] }
    ];

    const layout = computeNetworkParallelLayout({
      sections,
      lineOrderMap: new Map(lineIds.map((id, i) => [id, i])),
      gap: 8.8,
      stationLineCounts: { A: 6, B: 6, C: 2, D: 1 }
    });

    // Outer l1 (slot 0/6 -> slot 0/2) and l6 (slot 5/6 -> slot 0/1) meet with 0px gap at B!
    const g1AB = buildSectionRenderGeometry([A, B], layout.bySectionId.get('l1_ab')!.directedOffset, 12, layout.bySectionId.get('l1_ab'));
    const g1BC = buildSectionRenderGeometry([B, C], layout.bySectionId.get('l1_bc')!.directedOffset, 12, layout.bySectionId.get('l1_bc'));
    const g6AB = buildSectionRenderGeometry([A, B], layout.bySectionId.get('l6_ab')!.directedOffset, 12, layout.bySectionId.get('l6_ab'));
    const g6BD = buildSectionRenderGeometry([B, D], layout.bySectionId.get('l6_bd')!.directedOffset, 12, layout.bySectionId.get('l6_bd'));

    const end1AB = g1AB.renderPoints[g1AB.renderPoints.length - 1];
    const start1BC = g1BC.renderPoints[0];
    expect(Math.hypot(end1AB.x - start1BC.x, end1AB.y - start1BC.y)).toBeLessThan(0.01);

    const end6AB = g6AB.renderPoints[g6AB.renderPoints.length - 1];
    const start6BD = g6BD.renderPoints[0];
    expect(Math.hypot(end6AB.x - start6BD.x, end6AB.y - start6BD.y)).toBeLessThan(0.01);
    // And terminal l1 at A is pulled inside the hub ring instead of floating 22px outside A
    expect(Math.hypot(g1AB.renderPoints[0].x - A.x, g1AB.renderPoints[0].y - A.y)).toBeLessThanOrEqual(11.1);
  });
});
