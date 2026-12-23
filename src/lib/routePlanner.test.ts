import { DEFAULT_MAP_SETTINGS, Line, Section, Station } from '../types';
import { DEFAULT_PRO_SCALE_CONFIG, ProOpsDocument } from '../pro-ops/types';
import {
  formatRouteDistance,
  formatRouteDuration,
  inspectNetworkTrackBuildStates,
  planTransitRoutes
} from './routePlanner';

function makeStation(id: string, name: string, x: number, y: number, extra?: Partial<Station>): Station {
  return { id, name, x, y, ...extra };
}

function makeLine(id: string, name: string, color: string, stationIds: string[], extra?: Partial<Line>): Line {
  return { id, name, color, stationIds, sectionIds: [], ...extra };
}

function makeSection(id: string, lineId: string, startStationId: string, endStationId: string): Section {
  return { id, lineId, startStationId, endStationId };
}

describe('routePlanner 起点到终点乘车路径规划引擎', () => {
  test('同线直达、单次换乘与不可达场景均给出精确结果', () => {
    const stations: Station[] = [
      makeStation('s1', '西港', 0, 0),
      makeStation('s2', '人民广场', 100, 0),
      makeStation('s3', '东岸', 200, 0),
      makeStation('s4', '北站', 100, -100),
      makeStation('s5', '孤岛站', 500, 500)
    ];
    const lines: Line[] = [
      makeLine('l1', '1号线', '#2563eb', ['s1', 's2', 's3']),
      makeLine('l2', '2号线', '#ef4444', ['s4', 's2'])
    ];
    const sections: Section[] = [
      makeSection('e1', 'l1', 's1', 's2'),
      makeSection('e2', 'l1', 's2', 's3'),
      makeSection('e3', 'l2', 's4', 's2')
    ];

    // 同线直达
    const direct = planTransitRoutes({ lines, stations, sections, fromStationId: 's1', toStationId: 's3' });
    expect(direct.status).toBe('ok');
    expect(direct.options).toHaveLength(1);
    expect(direct.options[0].tag).toBe('best');
    expect(direct.options[0].transferCount).toBe(0);
    expect(direct.options[0].totalStops).toBe(2);
    expect(direct.options[0].legs[0].stopStationIds).toEqual(['s1', 's2', 's3']);
    expect(direct.options[0].legs[0].sectionIds).toEqual(['e1', 'e2']);

    // 换乘 1 次
    const transfer = planTransitRoutes({ lines, stations, sections, fromStationId: 's1', toStationId: 's4' });
    expect(transfer.status).toBe('ok');
    expect(transfer.options[0].transferCount).toBe(1);
    expect(transfer.options[0].transferStationIds).toEqual(['s2']);
    expect(transfer.options[0].legs.map((l) => l.lineId)).toEqual(['l1', 'l2']);

    // 同站提示
    const same = planTransitRoutes({ lines, stations, sections, fromStationId: 's1', toStationId: 's1' });
    expect(same.status).toBe('same_station');

    // 不可达
    const unreachable = planTransitRoutes({ lines, stations, sections, fromStationId: 's1', toStationId: 's5' });
    expect(unreachable.status).toBe('unreachable');
  });

  test('能同时产出「推荐最快」与「最少换乘」两条有差异的对比方案', () => {
    // 1号线兜大圈直达 A -> M1 -> M2 -> M3 -> M4 -> B（0 换乘但很绕）
    // 快线2号线 A -> X -> B 需要换乘 3号线（实际这里 2号线从 A->X，3号线从 X->B，距离短且高速快轨）
    const stations: Station[] = [
      makeStation('A', '起点站', 0, 0),
      makeStation('M1', '绕行1', 0, 200),
      makeStation('M2', '绕行2', 200, 400),
      makeStation('M3', '绕行3', 500, 400),
      makeStation('M4', '绕行4', 700, 200),
      makeStation('X', '中转快站', 350, 0),
      makeStation('B', '终点站', 700, 0)
    ];
    const lines: Line[] = [
      makeLine('l_loop', '1号线慢线', '#2563eb', ['A', 'M1', 'M2', 'M3', 'M4', 'B'], { lineStyle: 'tram-fine' }),
      makeLine('l_fast1', '市域A线', '#10b981', ['A', 'X'], { lineStyle: 'hsr-double' }),
      makeLine('l_fast2', '市域B线', '#f59e0b', ['X', 'B'], { lineStyle: 'hsr-double' })
    ];
    const sections: Section[] = [
      makeSection('s_a1', 'l_loop', 'A', 'M1'),
      makeSection('s_a2', 'l_loop', 'M1', 'M2'),
      makeSection('s_a3', 'l_loop', 'M2', 'M3'),
      makeSection('s_a4', 'l_loop', 'M3', 'M4'),
      makeSection('s_a5', 'l_loop', 'M4', 'B'),
      makeSection('s_f1', 'l_fast1', 'A', 'X'),
      makeSection('s_f2', 'l_fast2', 'X', 'B')
    ];

    const res = planTransitRoutes({ lines, stations, sections, fromStationId: 'A', toStationId: 'B' });
    expect(res.status).toBe('ok');
    expect(res.options.length).toBeGreaterThanOrEqual(2);
    // 第一方案为最快（1 次换乘但快很多），第二方案为最少换乘（0 换乘直达）
    expect(res.options[0].tag).toBe('fastest');
    expect(res.options[0].transferCount).toBe(1);
    expect(res.options[1].tag).toBe('fewest_transfers');
    expect(res.options[1].transferCount).toBe(0);
    expect(res.options[0].totalDurationSec).toBeLessThan(res.options[1].totalDurationSec);
  });

  test('穿越无名分岔点（junction）时区间完整高亮，但分岔点不计入经停站数', () => {
    const stations: Station[] = [
      makeStation('A', '甲站', 0, 0),
      makeStation('J', '', 80, 0, { kind: 'junction' }),
      makeStation('B', '乙站', 160, 0)
    ];
    const lines: Line[] = [makeLine('l1', '1号线', '#2563eb', ['A', 'J', 'B'])];
    const sections: Section[] = [
      makeSection('e1', 'l1', 'A', 'J'),
      makeSection('e2', 'l1', 'J', 'B')
    ];

    const res = planTransitRoutes({ lines, stations, sections, fromStationId: 'A', toStationId: 'B' });
    expect(res.status).toBe('ok');
    expect(res.options[0].totalStops).toBe(1);
    expect(res.options[0].legs[0].stopStationIds).toEqual(['A', 'B']);
    expect(res.options[0].legs[0].sectionIds).toEqual(['e1', 'e2']);
    expect(res.options[0].sectionIdSet.has('e1')).toBe(true);
    expect(res.options[0].sectionIdSet.has('e2')).toBe(true);
  });

  test('存在专业运营大站快车交路时自动识别并优先推荐快车越站方案', () => {
    const stations: Station[] = Array.from({ length: 7 }, (_, i) =>
      makeStation(`s${i}`, `第${i}站`, i * 120, 0)
    );
    const lines: Line[] = [
      makeLine('l16', '16号线', '#22c55e', stations.map((s) => s.id))
    ];
    const sections: Section[] = Array.from({ length: 6 }, (_, i) =>
      makeSection(`e${i}`, 'l16', `s${i}`, `s${i + 1}`)
    );
    const proOps: ProOpsDocument = {
      schemaVersion: 1,
      scaleConfig: { ...DEFAULT_PRO_SCALE_CONFIG, metersPerUnit: 25 },
      lineSpecs: {},
      stationProfiles: {},
      sectionOverrides: {},
      trackConnections: [],
      servicePatterns: [
        {
          id: 'pat_exp',
          name: '大站快车',
          code: '快车',
          color: '#16a34a',
          category: 'express',
          stopAtStart: true,
          headwaySec: 300,
          bidirectional: true,
          routeSteps: sections.map((sec, idx) => ({
            kind: 'section' as const,
            sectionId: sec.id,
            lineId: 'l16',
            fromStationId: sec.startStationId,
            toStationId: sec.endStationId,
            stopAtEnd: idx === 5 // 中间 5 站全越站，直达终点
          }))
        }
      ],
      timetableConfig: { windowStartMin: 420, windowDurationMin: 60, defaultMinHeadwaySec: 120 }
    };

    const res = planTransitRoutes({ lines, stations, sections, proOps, fromStationId: 's0', toStationId: 's6' });
    expect(res.status).toBe('ok');
    expect(res.options[0].usesExpress).toBe(true);
    expect(res.options[0].legs[0].servicePatternName).toBe('大站快车');
    expect(res.options[0].legs[0].skippedStopCount).toBe(5);
    expect(res.options[0].legs[0].sectionIds).toHaveLength(6);
  });

  test('时间与里程文案格式化正确', () => {
    expect(formatRouteDuration(900, false)).toBe('约 15 分钟');
    expect(formatRouteDuration(4200, false)).toBe('约 1 小时 10 分');
    expect(formatRouteDuration(4200, true)).toBe('1h 10m');
    expect(formatRouteDistance(12400, false, false)).toBe('12.4 km');
    expect(formatRouteDistance(12400, true, false)).toBe('约 12.4 km');
  });

  it('支持通过站外换乘虚线连通物理分离的两条线路并记录步行换乘段', () => {
    const lines = [
      { id: 'l1', name: '1号线', color: '#e11d48', stationIds: ['a1', 'a2'], sectionIds: ['s1'] },
      { id: 'l2', name: '2号线', color: '#2563eb', stationIds: ['b1', 'b2'], sectionIds: ['s2'] }
    ];
    const stations = [
      { id: 'a1', name: '西站', x: 0, y: 0 },
      { id: 'a2', name: '上海火车站（1号线）', x: 160, y: 0 },
      { id: 'b1', name: '上海火车站（3/4号线）', x: 200, y: 40 },
      { id: 'b2', name: '东站', x: 360, y: 40 }
    ];
    const sections = [
      { id: 's1', lineId: 'l1', startStationId: 'a1', endStationId: 'a2' },
      { id: 's2', lineId: 'l2', startStationId: 'b1', endStationId: 'b2' }
    ];

    // 未连接站外换乘时不可达
    const disconnected = planTransitRoutes({
      lines,
      stations,
      sections,
      fromStationId: 'a1',
      toStationId: 'b2'
    });
    expect(disconnected.status).toBe('unreachable');

    // 添加站外换乘虚线后成功规划并携带出站换乘段
    const connected = planTransitRoutes({
      lines,
      stations,
      sections,
      mapSettings: {
        ...DEFAULT_MAP_SETTINGS,
        transferLinks: [{ id: 'tl_sh', fromStationId: 'a2', toStationId: 'b1', label: '出站步行 4 分钟' }]
      },
      fromStationId: 'a1',
      toStationId: 'b2'
    });
    expect(connected.status).toBe('ok');
    expect(connected.options).toHaveLength(1);
    const opt = connected.options[0];
    expect(opt.legs).toHaveLength(2);
    expect(opt.transferCount).toBe(1);
    expect(opt.outOfStationTransfers).toHaveLength(1);
    expect(opt.outOfStationTransfers![0]).toMatchObject({
      afterLegIndex: 0,
      fromStationId: 'a2',
      toStationId: 'b1',
      linkId: 'tl_sh',
      label: '出站步行 4 分钟'
    });
    expect(opt.transferLinkIdSet?.has('tl_sh')).toBe(true);
  });

  test('respects section-level under-construction / planned status and flags blockedByPlannedOnly', () => {
    const stations: Station[] = [
      { id: 's1', name: '既有枢纽', x: 0, y: 0 },
      { id: 's2', name: '既有中心', x: 160, y: 0 },
      { id: 's3', name: '在建东延', x: 320, y: 0 },
      { id: 's4', name: '远期新城', x: 480, y: 0 }
    ];
    const lines: Line[] = [
      { id: 'l1', name: '1号线', color: '#2563eb', stationIds: ['s1', 's2', 's3', 's4'], sectionIds: ['e1', 'e2', 'e3'] },
      // 规划虚线捷径 s1 -> s2
      { id: 'l2', name: '规划快线', color: '#9333ea', lineStyle: 'planned-dashed', stationIds: ['s1', 's2'], sectionIds: ['ep1'] }
    ];
    const sections: Section[] = [
      { id: 'e1', lineId: 'l1', startStationId: 's1', endStationId: 's2' },
      { id: 'e2', lineId: 'l1', startStationId: 's2', endStationId: 's3', status: 'under-construction' },
      { id: 'e3', lineId: 'l1', startStationId: 's3', endStationId: 's4', status: 'planned' },
      { id: 'ep1', lineId: 'l2', startStationId: 's1', endStationId: 's2' }
    ];

    expect(inspectNetworkTrackBuildStates(lines, sections)).toEqual({
      hasOperating: true,
      hasUnderConstruction: true,
      hasPlanned: true
    });

    // 1) 仅查已运营：s1 -> s4 不可达，但提示 blockedByPlannedOnly=true
    const operatingOnly = planTransitRoutes({
      lines,
      stations,
      sections,
      fromStationId: 's1',
      toStationId: 's4',
      includePlanned: false
    });
    expect(operatingOnly.status).toBe('unreachable');
    expect(operatingOnly.blockedByPlannedOnly).toBe(true);

    // 2) 含在建/规划：s1 -> s4 可达，且正确标记 hasUnderConstruction & hasPlanned
    const withPlanned = planTransitRoutes({
      lines,
      stations,
      sections,
      fromStationId: 's1',
      toStationId: 's4',
      includePlanned: true
    });
    expect(withPlanned.status).toBe('ok');
    const opt = withPlanned.options[0];
    expect(opt.hasUnderConstruction).toBe(true);
    expect(opt.hasPlanned).toBe(true);
    expect(opt.legs[0].hasUnderConstruction).toBe(true);
    expect(opt.legs[0].hasPlanned).toBe(true);

    // 3) s1 -> s2 并行存在已运营 1 号线与规划虚线快线：即使 includePlanned=true 也优先走已运营线路
    const preferOp = planTransitRoutes({
      lines,
      stations,
      sections,
      fromStationId: 's1',
      toStationId: 's2',
      includePlanned: true
    });
    expect(preferOp.status).toBe('ok');
    expect(preferOp.options[0].legs[0].lineId).toBe('l1');
    expect(preferOp.options[0].hasPlanned).toBeFalsy();
  });
});
