import { DEFAULT_MAP_SETTINGS } from '../types';
import { insertStationOnSection, MapGraph, reconcileGraph } from '../lib/graphOps';
import { parseMetroProjectJson, serializeMetroProject } from '../lib/projectFile';
import {
  calibrateMetersPerUnitBetweenPoints,
  computeNetworkMileageSummary,
  getSectionDistanceTable,
  haversineMeters
} from './distance';
import { solveServiceKinematics } from './kinematics';
import {
  buildOrderedLineSteps,
  createAllSubCorridorPatternsForLine,
  createLineAllStopPattern,
  createLineExpressPattern,
  createMissingLocalPatternsForNetwork,
  decomposeLineIntoSubCorridors,
  findLinesMissingLocalPattern,
  reconcileProOps
} from './reconcile';
import { buildCorridorDiagramModel, buildServiceDiagramSvg } from './corridorDiagram';
import {
  detectTerminalThroughCandidates,
  reverseServiceSegments,
  toggleSegmentStopAtStep
} from './throughService';
import {
  autoResolveCorridorConflicts,
  buildReversedServicePattern,
  buildMareyDiagramModel,
  buildMareyDiagramSvg,
  computeLiveTrainSnapshots,
  recommendOptimalPhaseOffset,
  solveNetworkTimetable
} from './timetable';
import {
  applyStationType,
  applyTurnbackMode,
  cloneProOpsDocument,
  createEmptyProOpsDocument,
  makeCanonicalLinePairKey,
  normalizeProOpsDocument,
  ProOpsDocument,
  ProServicePattern,
  ProServiceSegment,
  resolveStationCapability,
  stationCanOvertake
} from './types';

function createFourStationLinearGraph(): MapGraph {
  // 4 座间距各 1500m（60 单位 × 25 m/单位 = 1500m）的车站：A - B - C - D
  return reconcileGraph({
    stations: [
      { id: 's_a', name: '西园', x: 0, y: 0 },
      { id: 's_b', name: '春晓', x: 60, y: 0 },
      { id: 's_c', name: '大学城', x: 120, y: 0 },
      { id: 's_d', name: '东岸', x: 180, y: 0 }
    ],
    sections: [
      { id: 'sec_ab', lineId: 'L1', startStationId: 's_a', endStationId: 's_b' },
      { id: 'sec_bc', lineId: 'L1', startStationId: 's_b', endStationId: 's_c' },
      { id: 'sec_cd', lineId: 'L1', startStationId: 's_c', endStationId: 's_d' }
    ],
    lines: [
      {
        id: 'L1',
        name: '1号线',
        color: '#2563eb',
        stationIds: ['s_a', 's_b', 's_c', 's_d'],
        sectionIds: ['sec_ab', 'sec_bc', 'sec_cd']
      }
    ]
  });
}

describe('Pro Operations Mode Phase 1 Engine & Isolation', () => {
  test('continuous velocity envelope solver keeps speed across skipped stations without false stop/start penalty', () => {
    const graph = createFourStationLinearGraph();
    const doc = createEmptyProOpsDocument();
    doc.lineSpecs.L1 = {
      rollingStock: '4D',
      carCapacity: 1200,
      maxSpeedKmh: 120,
      accelMps2: 1.0,
      decelMps2: 1.0,
      turnbackSec: 150
    };

    const local = createLineAllStopPattern(graph, 'L1')!;
    const express = createLineExpressPattern(graph, 'L1')!;
    // 强制大站快车：A停 -> B越 -> C越 -> D停
    express.routeSteps = express.routeSteps.map((s, idx, arr) => ({
      ...s,
      stopAtEnd: idx === arr.length - 1
    }));

    doc.servicePatterns = [local, express];
    const { proOps, validations } = reconcileProOps(graph, doc);

    const localKin = solveServiceKinematics(graph, proOps, proOps.servicePatterns[0], validations[local.id], false);
    const expressKin = solveServiceKinematics(graph, proOps, proOps.servicePatterns[1], validations[express.id], false);

    // 慢车 3 段独立起停 (3 * 78.33s = 235s) + 2 个中间站各 30s 停站 = 295s
    expect(localKin.pureRunSec).toBeCloseTo(235.0, 0);
    expect(localKin.oneWayTravelSec).toBeCloseTo(295.0, 0);

    // 快车连续越过 B、C 不减速至 0：以 120km/h 高速直接通过 B、C，总用时约 168.3s（比慢车纯运行 235s 还快 66.7s！）
    expect(expressKin.visits[1].isStop).toBe(false);
    expect(expressKin.visits[1].passSpeedKmh).toBeCloseTo(120, 0);
    expect(expressKin.visits[2].isStop).toBe(false);
    expect(expressKin.visits[2].passSpeedKmh).toBeCloseTo(120, 0);
    expect(expressKin.oneWayTravelSec).toBeCloseTo(168.3, 0);
    expect(expressKin.oneWayTravelSec).toBeLessThan(localKin.pureRunSec - 60);
  });

  test('piecewise speed restriction smoothly brakes before restricted middle section', () => {
    const graph = createFourStationLinearGraph();
    const doc = createEmptyProOpsDocument();
    doc.lineSpecs.L1 = {
      rollingStock: '4D',
      carCapacity: 1200,
      maxSpeedKmh: 120,
      accelMps2: 1.0,
      decelMps2: 1.0,
      turnbackSec: 150
    };
    // 中间区间 B-C 限速 60 km/h
    doc.sectionOverrides.sec_bc = { speedLimitKmh: 60 };

    const express = createLineAllStopPattern(graph, 'L1')!;
    express.routeSteps = express.routeSteps.map((s, idx, arr) => ({
      ...s,
      stopAtEnd: idx === arr.length - 1
    }));
    doc.servicePatterns = [express];

    const { proOps, validations } = reconcileProOps(graph, doc);
    const kin = solveServiceKinematics(graph, proOps, proOps.servicePatterns[0], validations[express.id], false);

    // 进入限速区间 B 站时的通过速度已被后向制动包络压制在 <= 60 km/h
    expect(kin.visits[1].passSpeedKmh).toBeLessThanOrEqual(60.1);
    expect(kin.visits[2].passSpeedKmh).toBeLessThanOrEqual(60.1);
    expect(kin.segments[0].peakSpeedKmh).toBeGreaterThan(95);
  });

  test('per-visit stopAtEnd handles 6-shaped / loop repeated station visits independently', () => {
    // 6 字线：A -> B -> C -> D -> B -> A（B 站经过两次：第一次越站，第二次停靠）
    const graph = reconcileGraph({
      stations: [
        { id: 's_a', name: '西门', x: 0, y: 0 },
        { id: 's_b', name: '枢纽站', x: 50, y: 0 },
        { id: 's_c', name: '北环', x: 100, y: -40 },
        { id: 's_d', name: '南环', x: 100, y: 40 }
      ],
      sections: [
        { id: 'sec_ab', lineId: 'L6', startStationId: 's_a', endStationId: 's_b' },
        { id: 'sec_bc', lineId: 'L6', startStationId: 's_b', endStationId: 's_c' },
        { id: 'sec_cd', lineId: 'L6', startStationId: 's_c', endStationId: 's_d' },
        { id: 'sec_db', lineId: 'L6', startStationId: 's_d', endStationId: 's_b' }
      ],
      lines: [
        {
          id: 'L6',
          name: '6号线',
          color: '#7c3aed',
          stationIds: ['s_a', 's_b', 's_c', 's_d'],
          sectionIds: ['sec_ab', 'sec_bc', 'sec_cd', 'sec_db']
        }
      ]
    });

    const pattern: ProServicePattern = {
      id: 'pat_6',
      name: '6字环快线',
      code: '环快',
      color: '#7c3aed',
      category: 'express',
      stopAtStart: true,
      headwaySec: 300,
      bidirectional: false,
      routeSteps: [
        { kind: 'section', sectionId: 'sec_ab', lineId: 'L6', fromStationId: 's_a', toStationId: 's_b', stopAtEnd: false },
        { kind: 'section', sectionId: 'sec_bc', lineId: 'L6', fromStationId: 's_b', toStationId: 's_c', stopAtEnd: true },
        { kind: 'section', sectionId: 'sec_cd', lineId: 'L6', fromStationId: 's_c', toStationId: 's_d', stopAtEnd: false },
        { kind: 'section', sectionId: 'sec_db', lineId: 'L6', fromStationId: 's_d', toStationId: 's_b', stopAtEnd: true },
        { kind: 'section', sectionId: 'sec_ab', lineId: 'L6', fromStationId: 's_b', toStationId: 's_a', stopAtEnd: true }
      ]
    };

    const doc = createEmptyProOpsDocument();
    doc.servicePatterns = [pattern];

    const { proOps, validations } = reconcileProOps(graph, doc);
    expect(validations.pat_6.status).toBe('valid');

    const kin = solveServiceKinematics(graph, proOps, proOps.servicePatterns[0], validations.pat_6, false);
    // visits[1] 是第一次经过 s_b（越站），visits[4] 是第二次经过 s_b（停靠）
    expect(kin.visits[1].stationId).toBe('s_b');
    expect(kin.visits[1].isStop).toBe(false);
    expect(kin.visits[1].passSpeedKmh).toBeGreaterThan(40);

    expect(kin.visits[4].stationId).toBe('s_b');
    expect(kin.visits[4].isStop).toBe(true);
    expect(kin.visits[4].dwellSec).toBeGreaterThan(0);
  });

  test('invisible track junction node (kind: junction) always runs non-stop with zero dwell in kinematics', () => {
    const graph = reconcileGraph({
      stations: [
        { id: 'syq', name: '三元桥', x: 0, y: 0 },
        { id: 'j_cap', name: '分岔点', kind: 'junction', labelPosition: 'hidden', x: 100, y: 0 },
        { id: 't3', name: '3号航站楼', x: 200, y: 40 },
        { id: 't2', name: '2号航站楼', x: 180, y: -50 }
      ],
      sections: [
        { id: 'e1', lineId: 'CAP', startStationId: 'syq', endStationId: 'j_cap' },
        { id: 'e2', lineId: 'CAP', startStationId: 'j_cap', endStationId: 't3' },
        { id: 'e3', lineId: 'CAP', startStationId: 't3', endStationId: 't2' },
        { id: 'e4', lineId: 'CAP', startStationId: 't2', endStationId: 'j_cap' }
      ],
      lines: [
        {
          id: 'CAP',
          name: '首都机场线',
          color: '#A192B2',
          stationIds: ['syq', 'j_cap', 't3', 't2'],
          sectionIds: ['e1', 'e2', 'e3', 'e4']
        }
      ]
    });

    const pattern: ProServicePattern = {
      id: 'pat_cap',
      name: '首都机场单向环',
      code: '机场环',
      color: '#A192B2',
      category: 'local',
      stopAtStart: true,
      headwaySec: 480,
      bidirectional: false,
      routeSteps: [
        // 即使路由步里默认写了 stopAtEnd: true，道岔分岔点也必须强制不停站贯通直过
        { kind: 'section', sectionId: 'e1', lineId: 'CAP', fromStationId: 'syq', toStationId: 'j_cap', stopAtEnd: true },
        { kind: 'section', sectionId: 'e2', lineId: 'CAP', fromStationId: 'j_cap', toStationId: 't3', stopAtEnd: true },
        { kind: 'section', sectionId: 'e3', lineId: 'CAP', fromStationId: 't3', toStationId: 't2', stopAtEnd: true },
        { kind: 'section', sectionId: 'e4', lineId: 'CAP', fromStationId: 't2', toStationId: 'j_cap', stopAtEnd: true },
        { kind: 'section', sectionId: 'e1', lineId: 'CAP', fromStationId: 'j_cap', toStationId: 'syq', stopAtEnd: true }
      ]
    };

    const doc = createEmptyProOpsDocument();
    doc.servicePatterns = [pattern];
    const { proOps, validations } = reconcileProOps(graph, doc);
    expect(validations.pat_cap.status).toBe('valid');

    const kin = solveServiceKinematics(graph, proOps, proOps.servicePatterns[0], validations.pat_cap, false);
    expect(kin.status).toBe('valid');
    // 两次经过 j_cap（visits[1] 与 visits[4]）均为不停车直过、停站时间 0s
    for (const idx of [1, 4]) {
      expect(kin.visits[idx].stationId).toBe('j_cap');
      expect(kin.visits[idx].isStop).toBe(false);
      expect(kin.visits[idx].dwellSec).toBe(0);
      expect(kin.visits[idx].passSpeedKmh).toBeGreaterThan(40);
    }
  });

  test('shared interchange station is NOT treated as track-connected without explicit ProTrackConnection', () => {
    const graph = reconcileGraph({
      stations: [
        { id: 's1', name: '起点1', x: 0, y: 0 },
        { id: 's_hub', name: '人民广场', x: 60, y: 0 },
        { id: 's2', name: '终点2', x: 120, y: 0 }
      ],
      sections: [
        { id: 'sec_1', lineId: 'L1', startStationId: 's1', endStationId: 's_hub' },
        { id: 'sec_2', lineId: 'L2', startStationId: 's_hub', endStationId: 's2' }
      ],
      lines: [
        { id: 'L1', name: '1号线', color: '#2563eb', stationIds: ['s1', 's_hub'], sectionIds: ['sec_1'] },
        { id: 'L2', name: '2号线', color: '#10b981', stationIds: ['s_hub', 's2'], sectionIds: ['sec_2'] }
      ]
    });

    // 未配置跨线道岔直接拼接两线区间 -> 必须判定为 broken
    const illegalThrough: ProServicePattern = {
      id: 'pat_illegal',
      name: '未授权跨线',
      code: '跨线',
      color: '#7c3aed',
      category: 'through',
      stopAtStart: true,
      headwaySec: 300,
      bidirectional: true,
      routeSteps: [
        { kind: 'section', sectionId: 'sec_1', lineId: 'L1', fromStationId: 's1', toStationId: 's_hub', stopAtEnd: true },
        { kind: 'section', sectionId: 'sec_2', lineId: 'L2', fromStationId: 's_hub', toStationId: 's2', stopAtEnd: true }
      ]
    };

    const doc = createEmptyProOpsDocument();
    doc.servicePatterns = [illegalThrough];
    const badCheck = reconcileProOps(graph, doc);
    expect(badCheck.validations.pat_illegal.status).toBe('broken');
    expect(badCheck.validations.pat_illegal.issues.some((i) => i.code === 'discontinuity')).toBe(true);

    // 显式添加同站跨线道岔并接入交路 -> 变为 valid
    doc.trackConnections = [
      {
        id: 'conn_hub',
        name: '人民广场 1-2道岔',
        kind: 'same_station_junction',
        fromLineId: 'L1',
        fromStationId: 's_hub',
        toLineId: 'L2',
        toStationId: 's_hub',
        distanceMeters: 180,
        speedLimitKmh: 45,
        bidirectional: true
      }
    ];
    doc.servicePatterns = [
      {
        ...illegalThrough,
        id: 'pat_legal',
        routeSteps: [
          { kind: 'section', sectionId: 'sec_1', lineId: 'L1', fromStationId: 's1', toStationId: 's_hub', stopAtEnd: true },
          { kind: 'connection', connectionId: 'conn_hub', fromLineId: 'L1', fromStationId: 's_hub', toLineId: 'L2', toStationId: 's_hub', stopAtEnd: true },
          { kind: 'section', sectionId: 'sec_2', lineId: 'L2', fromStationId: 's_hub', toStationId: 's2', stopAtEnd: true }
        ]
      }
    ];

    const goodCheck = reconcileProOps(graph, doc);
    expect(goodCheck.validations.pat_legal.status).toBe('valid');
    const kin = solveServiceKinematics(graph, goodCheck.proOps, goodCheck.proOps.servicePatterns[0], goodCheck.validations.pat_legal, false);
    expect(kin.status).toBe('valid');
    // 同站道岔不会产生重复乘客站名列，总访问站数仍为 3 座（起点1 -> 人民广场 -> 终点2）
    expect(kin.visits).toHaveLength(3);
    expect(kin.visits[1].switchedToLineName).toBe('2号线');
  });

  test('reconcileProOps heals deterministic interval split and degrades to broken without deleting on loop ambiguity', () => {
    const baseGraph = createFourStationLinearGraph();
    const local = createLineAllStopPattern(baseGraph, 'L1')!;
    const express = createLineExpressPattern(baseGraph, 'L1')!;
    express.routeSteps = express.routeSteps.map((s, idx, arr) => ({ ...s, stopAtEnd: idx === arr.length - 1 }));

    const doc: ProOpsDocument = {
      ...createEmptyProOpsDocument(),
      servicePatterns: [local, express]
    };

    // 1) 在 sec_bc 之间插入新站 s_mid -> 确定性裂变自愈
    const splitGraph = insertStationOnSection(baseGraph, {
      sectionId: 'sec_bc',
      station: { id: 's_mid', name: '科技园', x: 90, y: 0 }
    });
    const healed = reconcileProOps(splitGraph, doc);
    expect(healed.validations[local.id].status).toBe('valid');
    expect(healed.validations[local.id].healedSplitCount).toBe(1);
    expect(healed.proOps.servicePatterns[0].routeSteps).toHaveLength(4);
    // 普通车对新插中间站默认停靠，快车默认越站
    expect(healed.proOps.servicePatterns[0].routeSteps[1].stopAtEnd).toBe(true);
    expect(healed.proOps.servicePatterns[1].routeSteps[1].stopAtEnd).toBe(false);

    // 2) 环线删掉某段区间时：绝不反向绕环盲猜，也绝不静默删除交路，而是保留并标为 broken
    const loopGraph = reconcileGraph({
      stations: [
        { id: 'a', name: 'A站', x: 0, y: 0 },
        { id: 'b', name: 'B站', x: 50, y: 0 },
        { id: 'c', name: 'C站', x: 50, y: 50 },
        { id: 'd', name: 'D站', x: 0, y: 50 }
      ],
      sections: [
        { id: 'ab', lineId: 'LP', startStationId: 'a', endStationId: 'b' },
        { id: 'bc', lineId: 'LP', startStationId: 'b', endStationId: 'c' },
        { id: 'cd', lineId: 'LP', startStationId: 'c', endStationId: 'd' },
        { id: 'da', lineId: 'LP', startStationId: 'd', endStationId: 'a' }
      ],
      lines: [{ id: 'LP', name: '环线', color: '#e11d48', stationIds: ['a', 'b', 'c', 'd'], sectionIds: ['ab', 'bc', 'cd', 'da'] }]
    });
    const loopPattern = createLineAllStopPattern(loopGraph, 'LP')!;
    const loopDoc: ProOpsDocument = {
      ...createEmptyProOpsDocument(),
      servicePatterns: [loopPattern]
    };

    // 用户在普通模式删掉了 ab 区间（环断开）
    const brokenLoopGraph = reconcileGraph({
      ...loopGraph,
      sections: loopGraph.sections.filter((s) => s.id !== 'ab')
    });
    const brokenCheck = reconcileProOps(brokenLoopGraph, loopDoc);
    expect(brokenCheck.proOps.servicePatterns).toHaveLength(1);
    expect(brokenCheck.validations[loopPattern.id].status).toBe('broken');
    expect(brokenCheck.validations[loopPattern.id].issues[0].message).toContain('A站 → B站');
  });

  test('.metro project serializer omits empty proOps and round-trips active proOps cleanly alongside 1D SVG export', () => {
    const graph = createFourStationLinearGraph();
    const plainJson = serializeMetroProject({
      name: '纯净线网',
      lines: graph.lines,
      stations: graph.stations,
      sections: graph.sections,
      mapSettings: DEFAULT_MAP_SETTINGS
    });
    expect(plainJson.includes('"proOps"')).toBe(false);

    const doc = createEmptyProOpsDocument();
    const local = createLineAllStopPattern(graph, 'L1')!;
    const express = createLineExpressPattern(graph, 'L1')!;
    doc.servicePatterns = [local, express];

    const withProJson = serializeMetroProject({
      name: '含运营线网',
      lines: graph.lines,
      stations: graph.stations,
      sections: graph.sections,
      mapSettings: DEFAULT_MAP_SETTINGS,
      proOps: doc
    });
    const parsed = parseMetroProjectJson(withProJson);
    expect(parsed.proOps?.servicePatterns).toHaveLength(2);

    const { proOps, validations } = reconcileProOps(graph, parsed.proOps!);
    const kinMap = Object.fromEntries(
      proOps.servicePatterns.map((p) => [
        p.id,
        solveServiceKinematics(graph, proOps, p, validations[p.id], false)
      ])
    );
    const diagram = buildCorridorDiagramModel({
      graph,
      proOps,
      validations,
      kinematicsMap: kinMap,
      isGeoMode: false,
      axisMode: 'line',
      targetLineId: 'L1'
    });
    expect(diagram.columns).toHaveLength(4);
    expect(diagram.rows).toHaveLength(2);

    const svg = buildServiceDiagramSvg(diagram, 'dark');
    expect(svg.startsWith('<?xml')).toBe(true);
    expect(svg).toContain('1号线');
    expect(svg).toContain('大站快车');

    expect(calibrateMetersPerUnitBetweenPoints({ x: 0, y: 0 }, { x: 100, y: 0 }, 2500)).toBe(25);
    expect(haversineMeters(116.39, 39.9, 116.4, 39.9)).toBeGreaterThan(800);
  });

  test('line corridor covers main trunk, Y-branches, multiple disconnected segments, loops, and zero parked scale', () => {
    // 同一条 1 号线同时包含：
    // - 分量1（主线 A-B-C + 支线 B-E-F）
    // - 分量2（独立东段 X-Y-Z）
    // - 孤立未连线站 U
    const complexGraph: MapGraph = {
      stations: [
        { id: 'A', name: '西园', x: 0, y: 0 },
        { id: 'B', name: '科技园', x: 40, y: 0 },
        { id: 'C', name: '东岸', x: 80, y: 0 },
        { id: 'E', name: '空港北', x: 40, y: -40 },
        { id: 'F', name: '航站楼', x: 80, y: -40 },
        { id: 'X', name: '沙河', x: 200, y: 0 },
        { id: 'Y', name: '高教园', x: 240, y: 0 },
        { id: 'Z', name: '新城东', x: 280, y: 0 },
        { id: 'U', name: '远期预留站', x: 340, y: 0 }
      ],
      sections: [
        { id: 's_ab', lineId: 'L1', startStationId: 'A', endStationId: 'B' },
        { id: 's_bc', lineId: 'L1', startStationId: 'B', endStationId: 'C' },
        { id: 's_be', lineId: 'L1', startStationId: 'B', endStationId: 'E' },
        { id: 's_ef', lineId: 'L1', startStationId: 'E', endStationId: 'F' },
        { id: 's_xy', lineId: 'L1', startStationId: 'X', endStationId: 'Y' },
        { id: 's_yz', lineId: 'L1', startStationId: 'Y', endStationId: 'Z' }
      ],
      lines: [
        {
          id: 'L1',
          name: '1号线',
          color: '#2563eb',
          stationIds: ['A', 'B', 'C', 'E', 'F', 'X', 'Y', 'Z', 'U'],
          sectionIds: ['s_ab', 's_bc', 's_be', 's_ef', 's_xy', 's_yz']
        }
      ]
    };

    const subs = decomposeLineIntoSubCorridors(complexGraph, 'L1');
    // 包含：分量1主线、分量1支线、分量2独立区段、孤立站，共 4 个子走廊
    expect(subs.length).toBe(4);

    // 一键生成全线普通车自动覆盖主线、主支贯通与独立东段
    const allPatterns = createAllSubCorridorPatternsForLine(complexGraph, 'L1');
    expect(allPatterns.length).toBe(3);

    const doc = createEmptyProOpsDocument();
    doc.servicePatterns = allPatterns;
    const { proOps, validations } = reconcileProOps(complexGraph, doc);
    const kinMap = Object.fromEntries(
      proOps.servicePatterns.map((p) => [
        p.id,
        solveServiceKinematics(complexGraph, proOps, p, validations[p.id], false)
      ])
    );

    const model = buildCorridorDiagramModel({
      graph: complexGraph,
      proOps,
      validations,
      kinematicsMap: kinMap,
      isGeoMode: false,
      axisMode: 'line',
      targetLineId: 'L1'
    });

    // 全部 9 座唯一站点 100% 出现在走廊列中，无任何遗漏
    const uniqueColStations = new Set(model.columns.map((c) => c.stationId));
    expect(uniqueColStations.size).toBe(9);

    // 最长链 A-B-E-F(4站)被识别为主线（不点亮支线 C），而主支贯通 A-B-C 跨主干与支线两段色带（不点亮 E、F！）
    const mainTrunkRow = model.rows.find((r) => r.pattern.name.includes('主线'))!;
    const throughBranchRow = model.rows.find((r) => r.pattern.name.includes('主支贯通'))!;
    expect(mainTrunkRow).toBeDefined();
    expect(throughBranchRow).toBeDefined();
    expect(throughBranchRow.spans.length).toBe(2);
    const colC = model.columns.find((c) => c.stationId === 'C')!;
    const colE = model.columns.find((c) => c.stationId === 'E')!;
    const colF = model.columns.find((c) => c.stationId === 'F')!;
    expect(mainTrunkRow.cells[colC.colIndex].kind).toBe('none');
    expect(throughBranchRow.cells[colC.colIndex].kind).toBe('terminus');
    expect(throughBranchRow.cells[colE.colIndex].kind).toBe('none');
    expect(throughBranchRow.cells[colF.colIndex].kind).toBe('none');

    // 环线任意中间站始发（如从 C 出发 C -> D -> A -> B -> C）在闭合环走廊上精确映射为两段环绕色带
    const loopGraph = reconcileGraph({
      stations: [
        { id: 'a', name: 'A', x: 0, y: 0 },
        { id: 'b', name: 'B', x: 40, y: 0 },
        { id: 'c', name: 'C', x: 40, y: 40 },
        { id: 'd', name: 'D', x: 0, y: 40 }
      ],
      sections: [
        { id: 'ab', lineId: 'LP', startStationId: 'a', endStationId: 'b' },
        { id: 'bc', lineId: 'LP', startStationId: 'b', endStationId: 'c' },
        { id: 'cd', lineId: 'LP', startStationId: 'c', endStationId: 'd' },
        { id: 'da', lineId: 'LP', startStationId: 'd', endStationId: 'a' }
      ],
      lines: [{ id: 'LP', name: '环线', color: '#e11d48', stationIds: ['a', 'b', 'c', 'd'], sectionIds: ['ab', 'bc', 'cd', 'da'] }]
    });
    const midLoopSteps = buildOrderedLineSteps(loopGraph, 'LP', { startStationId: 'c', endStationId: 'c' });
    expect(midLoopSteps).toHaveLength(4);

    // 比例尺临时删空挂 0 时保持合法 0 值，不强制弹回 25 或 0.2
    const zeroNorm = normalizeProOpsDocument({ scaleConfig: { metersPerUnit: 0 } })!;
    expect(zeroNorm.scaleConfig.metersPerUnit).toBe(0);
    const zeroMileage = computeNetworkMileageSummary(complexGraph, zeroNorm, false);
    expect(zeroMileage.totalLineKm).toBe(0);
  });

  test('Phase 2 Marey timetable detects catch-up conflicts, auto-resolves via passing track hold, optimizes offset & interpolates live trains', () => {
    // 5 站干线（总长 6km，每段 1.5km）：S0 - S1 - S2 - S3 - S4
    const graph = reconcileGraph({
      stations: [
        { id: 'S0', name: '始发站', x: 0, y: 0 },
        { id: 'S1', name: '一站', x: 60, y: 0 },
        { id: 'S2', name: '中枢站', x: 120, y: 0 },
        { id: 'S3', name: '三站', x: 180, y: 0 },
        { id: 'S4', name: '终到站', x: 240, y: 0 }
      ],
      sections: [
        { id: 'e0', lineId: 'L1', startStationId: 'S0', endStationId: 'S1' },
        { id: 'e1', lineId: 'L1', startStationId: 'S1', endStationId: 'S2' },
        { id: 'e2', lineId: 'L1', startStationId: 'S2', endStationId: 'S3' },
        { id: 'e3', lineId: 'L1', startStationId: 'S3', endStationId: 'S4' }
      ],
      lines: [
        {
          id: 'L1',
          name: '1号线',
          color: '#2563eb',
          stationIds: ['S0', 'S1', 'S2', 'S3', 'S4'],
          sectionIds: ['e0', 'e1', 'e2', 'e3']
        }
      ]
    });

    const doc = createEmptyProOpsDocument();
    doc.lineSpecs.L1 = {
      rollingStock: '4D',
      carCapacity: 1200,
      maxSpeedKmh: 140,
      accelMps2: 1.0,
      decelMps2: 1.0,
      turnbackSec: 150,
      minHeadwaySec: 120
    };

    const local = createLineAllStopPattern(graph, 'L1')!;
    local.headwaySec = 600; // 每 10 分钟一班
    local.firstDepartureOffsetSec = 0;
    local.autoOvertake = true;
    local.bidirectional = false;

    const express = createLineAllStopPattern(graph, 'L1')!;
    express.id = 'pat_exp';
    express.name = '1号线直达快车';
    express.code = '快车';
    express.color = '#ea580c';
    express.category = 'express';
    express.headwaySec = 600;
    // 快车仅比慢车晚 120s 发车，中途全越站，必在后半程追上并超越慢车！
    express.firstDepartureOffsetSec = 120;
    express.autoOvertake = false;
    express.bidirectional = false;
    express.routeSteps = express.routeSteps.map((s, idx, arr) => ({
      ...s,
      stopAtEnd: idx === arr.length - 1
    }));

    doc.servicePatterns = [local, express];

    // 1) 未设越行站时：快车追上慢车，产生追踪冲突且给出建议设越行站的车站
    const state1 = reconcileProOps(graph, doc);
    const kinMap1 = Object.fromEntries(
      state1.proOps.servicePatterns.map((p) => [
        p.id,
        solveServiceKinematics(graph, state1.proOps, p, state1.validations[p.id], false)
      ])
    );
    const ttConflict = solveNetworkTimetable({
      graph,
      proOps: state1.proOps,
      validations: state1.validations,
      kinematicsMap: kinMap1,
      isGeoMode: false
    });
    expect(ttConflict.conflicts.length).toBeGreaterThan(0);
    expect(ttConflict.conflicts[0].suggestedPassingStationId).toBeDefined();
    expect(ttConflict.peakSectionTph).toBeCloseTo(12, 1);

    // 2) 智能错峰优化：即便不加越行线，在 10 分钟车隔下调整快车相位也能实现零冲突错峰
    const opt = recommendOptimalPhaseOffset({
      graph,
      proOps: state1.proOps,
      validations: state1.validations,
      kinematicsMap: kinMap1,
      targetPatternId: express.id,
      isGeoMode: false
    });
    expect(opt.conflictCount).toBe(0);

    // 3) 保持 120s 紧跟发车，但在中枢站 S2（及 S1）开启越行配线 -> 自动延长慢车停站待避，冲突清零！
    doc.stationProfiles.S1 = { hasPassingTrack: true };
    doc.stationProfiles.S2 = { hasPassingTrack: true };
    const state2 = reconcileProOps(graph, doc);
    const kinMap2 = Object.fromEntries(
      state2.proOps.servicePatterns.map((p) => [
        p.id,
        solveServiceKinematics(graph, state2.proOps, p, state2.validations[p.id], false)
      ])
    );
    const ttResolved = solveNetworkTimetable({
      graph,
      proOps: state2.proOps,
      validations: state2.validations,
      kinematicsMap: kinMap2,
      isGeoMode: false
    });
    expect(ttResolved.overtakes.length).toBeGreaterThan(0);
    expect(ttResolved.conflicts.length).toBe(0);

    // 4) 生成 Marey 斜线运行图模型、SVG 导出与实时列车位置快照（含 yielding 待避状态）
    const marey = buildMareyDiagramModel({
      graph,
      proOps: state2.proOps,
      timetable: ttResolved,
      isGeoMode: false,
      targetLineId: 'L1',
      directionFilter: 'both'
    });
    expect(marey.threads.length).toBeGreaterThan(4);
    expect(marey.markers.some((m) => m.kind === 'overtake')).toBe(true);

    const mareySvg = buildMareyDiagramSvg(marey, { theme: 'dark', zoomX: 1.5, playheadSec: ttResolved.overtakes[0].timeSec });
    expect(mareySvg.startsWith('<?xml')).toBe(true);
    expect(mareySvg).toContain('Marey Train Diagram');

    const snapsAtOvertake = computeLiveTrainSnapshots(ttResolved.trains, ttResolved.overtakes[0].timeSec);
    expect(snapsAtOvertake.length).toBeGreaterThanOrEqual(2);
    expect(snapsAtOvertake.some((s) => s.status === 'yielding' || s.status === 'dwelling')).toBe(true);
  });

  test('loop lines run bidirectionally (inner + outer ring) by default and project both directions cleanly onto Marey chart', () => {
    const loopGraph = reconcileGraph({
      stations: [
        { id: 's1', name: '北站', x: 0, y: -60 },
        { id: 's2', name: '东门', x: 60, y: 0 },
        { id: 's3', name: '南门', x: 0, y: 60 },
        { id: 's4', name: '西门', x: -60, y: 0 }
      ],
      sections: [
        { id: 'e12', lineId: 'LOOP', startStationId: 's1', endStationId: 's2' },
        { id: 'e23', lineId: 'LOOP', startStationId: 's2', endStationId: 's3' },
        { id: 'e34', lineId: 'LOOP', startStationId: 's3', endStationId: 's4' },
        { id: 'e41', lineId: 'LOOP', startStationId: 's4', endStationId: 's1' }
      ],
      lines: [
        {
          id: 'LOOP',
          name: '4号环线',
          color: '#db2777',
          stationIds: ['s1', 's2', 's3', 's4'],
          sectionIds: ['e12', 'e23', 'e34', 'e41']
        }
      ]
    });

    const loopLocal = createLineAllStopPattern(loopGraph, 'LOOP')!;
    expect(loopLocal.bidirectional).toBe(true);

    const doc: ProOpsDocument = {
      ...createEmptyProOpsDocument(),
      servicePatterns: [loopLocal]
    };
    const state = reconcileProOps(loopGraph, doc);
    const kinMap = {
      [loopLocal.id]: solveServiceKinematics(loopGraph, state.proOps, loopLocal, state.validations[loopLocal.id], false)
    };
    const tt = solveNetworkTimetable({
      graph: loopGraph,
      proOps: state.proOps,
      validations: state.validations,
      kinematicsMap: kinMap,
      isGeoMode: false
    });

    expect(tt.trains.some((t) => t.direction === 'up')).toBe(true);
    expect(tt.trains.some((t) => t.direction === 'down')).toBe(true);

    const marey = buildMareyDiagramModel({
      graph: loopGraph,
      proOps: state.proOps,
      timetable: tt,
      isGeoMode: false,
      targetLineId: 'LOOP',
      directionFilter: 'both'
    });
    expect(marey.isClosedLoop).toBe(true);
    expect(marey.threads.some((th) => th.direction === 'up' && th.points.length >= 5)).toBe(true);
    expect(marey.threads.some((th) => th.direction === 'down' && th.points.length >= 5)).toBe(true);
  });

  test('parallel separate tunnels stay isolated by default and merge only when sharedTrackLinePairs is enabled; autoResolveCorridorConflicts clears bottlenecks', () => {
    // 1号线 (A-B-C-D) 与 6号线 (X-B-C-Y) 在 B-C 区间平行经过
    const graph = reconcileGraph({
      stations: [
        { id: 'A', name: '青石路', x: 0, y: 0 },
        { id: 'B', name: '大学城', x: 60, y: 0 },
        { id: 'C', name: '科技园', x: 120, y: 0 },
        { id: 'D', name: '文化宫', x: 180, y: 0 },
        { id: 'X', name: '北苑', x: 60, y: -60 },
        { id: 'Y', name: '松林', x: 120, y: 60 }
      ],
      sections: [
        { id: 'l1_ab', lineId: 'L1', startStationId: 'A', endStationId: 'B' },
        { id: 'l1_bc', lineId: 'L1', startStationId: 'B', endStationId: 'C' },
        { id: 'l1_cd', lineId: 'L1', startStationId: 'C', endStationId: 'D' },
        { id: 'l6_xb', lineId: 'L6', startStationId: 'X', endStationId: 'B' },
        { id: 'l6_bc', lineId: 'L6', startStationId: 'B', endStationId: 'C' },
        { id: 'l6_cy', lineId: 'L6', startStationId: 'C', endStationId: 'Y' }
      ],
      lines: [
        { id: 'L1', name: '1号线', color: '#2563eb', stationIds: ['A', 'B', 'C', 'D'], sectionIds: ['l1_ab', 'l1_bc', 'l1_cd'] },
        { id: 'L6', name: '6号线', color: '#0891b2', stationIds: ['X', 'B', 'C', 'Y'], sectionIds: ['l6_xb', 'l6_bc', 'l6_cy'] }
      ]
    });

    const p1 = { ...createLineAllStopPattern(graph, 'L1')!, headwaySec: 240, firstDepartureOffsetSec: 0 };
    const p6 = { ...createLineAllStopPattern(graph, 'L6')!, headwaySec: 240, firstDepartureOffsetSec: 0 };

    // 默认：各自独立双隧 -> 6号线绝不混入1号线导乘图与运行图，且同秒进入 B-C 也不会误报共轨冲突！
    const separateDoc: ProOpsDocument = {
      ...createEmptyProOpsDocument(),
      servicePatterns: [p1, p6]
    };
    const sepState = reconcileProOps(graph, separateDoc);
    const sepKin = Object.fromEntries(
      sepState.proOps.servicePatterns.map((p) => [
        p.id,
        solveServiceKinematics(graph, sepState.proOps, p, sepState.validations[p.id], false)
      ])
    );

    const sepStripL1 = buildCorridorDiagramModel({
      graph,
      proOps: sepState.proOps,
      validations: sepState.validations,
      kinematicsMap: sepKin,
      isGeoMode: false,
      axisMode: 'line',
      targetLineId: 'L1'
    });
    expect(sepStripL1.rows).toHaveLength(1);
    expect(sepStripL1.rows[0].pattern.id).toBe(p1.id);

    const sepTt = solveNetworkTimetable({
      graph,
      proOps: sepState.proOps,
      validations: sepState.validations,
      kinematicsMap: sepKin,
      isGeoMode: false
    });
    expect(sepTt.conflicts).toHaveLength(0);

    const sepMareyL1 = buildMareyDiagramModel({
      graph,
      proOps: sepState.proOps,
      timetable: sepTt,
      isGeoMode: false,
      targetLineId: 'L1',
      directionFilter: 'both'
    });
    expect(sepMareyL1.threads.every((th) => th.patternId === p1.id)).toBe(true);

    // 显式开启「共线共轨」：1号线与6号线在 B-C 共用同一对轨道 -> 合并入同一运行图并检出共轨追踪冲突，且一键消解可自动错峰化解！
    const sharedDoc: ProOpsDocument = {
      ...separateDoc,
      sharedTrackLinePairs: [makeCanonicalLinePairKey('L1', 'L6')]
    };
    const shState = reconcileProOps(graph, sharedDoc);
    const shTt = solveNetworkTimetable({
      graph,
      proOps: shState.proOps,
      validations: shState.validations,
      kinematicsMap: sepKin,
      isGeoMode: false
    });
    expect(shTt.conflicts.length).toBeGreaterThan(0);
    expect(shTt.bottlenecks.length).toBeGreaterThan(0);

    const shMareyL1 = buildMareyDiagramModel({
      graph,
      proOps: shState.proOps,
      timetable: shTt,
      isGeoMode: false,
      targetLineId: 'L1',
      directionFilter: 'both'
    });
    expect(shMareyL1.threads.some((th) => th.patternId === p6.id)).toBe(true);

    const autoFixed = autoResolveCorridorConflicts({
      graph,
      proOps: shState.proOps,
      validations: shState.validations,
      kinematicsMap: sepKin,
      targetLineId: 'L1',
      isGeoMode: false
    });
    expect(autoFixed.remainingConflicts).toBe(0);
  });
});

/** 12 站直线：S0 … S11，每站间 60 单位（默认比例尺 1.5km）；第 2 站 S2 与一条短支线换乘，其余均非换乘站 */
function createLongLineGraph(): MapGraph {
  const stations = Array.from({ length: 12 }, (_, i) => ({ id: `S${i}`, name: `站${i}`, x: i * 60, y: 0 }));
  stations.push({ id: 'B1', name: '支线站', x: 120, y: 60 });
  const sections = Array.from({ length: 11 }, (_, i) => ({ id: `e${i}`, lineId: 'L1', startStationId: `S${i}`, endStationId: `S${i + 1}` }));
  sections.push({ id: 'b0', lineId: 'L2', startStationId: 'S2', endStationId: 'B1' });
  return reconcileGraph({
    stations,
    sections,
    lines: [
      { id: 'L1', name: '1号线', color: '#2563eb', stationIds: stations.slice(0, 12).map((st) => st.id), sectionIds: sections.slice(0, 11).map((e) => e.id) },
      { id: 'L2', name: '2号线', color: '#16a34a', stationIds: ['S2', 'B1'], sectionIds: ['b0'] }
    ]
  });
}

function solveDoc(graph: MapGraph, doc: ProOpsDocument) {
  const state = reconcileProOps(graph, doc);
  const kin = Object.fromEntries(
    state.proOps.servicePatterns.map((p) => [p.id, solveServiceKinematics(graph, state.proOps, p, state.validations[p.id], false)])
  );
  const tt = solveNetworkTimetable({ graph, proOps: state.proOps, validations: state.validations, kinematicsMap: kin, isGeoMode: false });
  return { state, kin, tt };
}

describe('里程来源分级与逐列插车求解器', () => {
  test('车站有经纬度时与底图无关地按真实距离计算；整线全长标定按相对长度分摊，手填区间保持不变', () => {
    const graph = createFourStationLinearGraph();
    // 只给 A、B 两站坐标：A-B 按经纬度，其余按画布比例尺
    const geoGraph: MapGraph = {
      ...graph,
      stations: graph.stations.map((st) =>
        st.id === 's_a' ? { ...st, lng: 121.4, lat: 31.2 } : st.id === 's_b' ? { ...st, lng: 121.41, lat: 31.2 } : st
      )
    };
    const doc = createEmptyProOpsDocument();
    const t1 = getSectionDistanceTable(geoGraph, doc, false);
    expect(t1.get('sec_ab')!.source).toBe('geo');
    expect(t1.get('sec_ab')!.meters).toBeCloseTo(haversineMeters(121.4, 31.2, 121.41, 31.2), -1);
    expect(t1.get('sec_bc')!.source).toBe('canvas_scale');
    expect(t1.get('sec_bc')!.meters).toBe(1500);

    // 轻城市 / 纯画布方案加载后坐标转存为参考坐标 refLng/refLat，同样按真实距离计算
    const refGraph: MapGraph = {
      ...graph,
      stations: graph.stations.map((st) =>
        st.id === 's_c' ? { ...st, refLng: 121.42, refLat: 31.2 } : st.id === 's_d' ? { ...st, refLng: 121.43, refLat: 31.2 } : st
      )
    };
    expect(getSectionDistanceTable(refGraph, createEmptyProOpsDocument(), false).get('sec_cd')!.source).toBe('geo');

    // 关闭「优先用经纬度」后回到画布比例尺
    const noGeo = { ...createEmptyProOpsDocument(), scaleConfig: { metersPerUnit: 25, useGeoDistanceWhenAvailable: false } };
    expect(getSectionDistanceTable(geoGraph, noGeo, true).get('sec_ab')!.source).toBe('canvas_scale');

    // 标定 1 号线全长 6km，且 C-D 手填 1000m：其余 5000m 按 A-B / B-C 的相对长度分摊
    const calibrated = createEmptyProOpsDocument();
    calibrated.lineSpecs.L1 = {
      rollingStock: '6B', carCapacity: 1460, maxSpeedKmh: 80, accelMps2: 1, decelMps2: 1.1, turnbackSec: 150, lengthMetersOverride: 6000
    };
    calibrated.sectionOverrides.sec_cd = { distanceMetersOverride: 1000 };
    const t2 = getSectionDistanceTable(geoGraph, calibrated, false);
    expect(t2.get('sec_cd')!).toEqual({ meters: 1000, source: 'override' });
    expect(t2.get('sec_ab')!.source).toBe('line_total');
    expect(t2.get('sec_ab')!.meters + t2.get('sec_bc')!.meters).toBeGreaterThanOrEqual(4999);
    expect(t2.get('sec_ab')!.meters + t2.get('sec_bc')!.meters).toBeLessThanOrEqual(5001);
    const summary = computeNetworkMileageSummary(geoGraph, calibrated, false);
    expect(summary.lines[0].lengthKm).toBeCloseTo(6, 1);
    expect(summary.lines[0].source).toBe('line_total');
    expect(summary.lines[0].hasEstimated).toBe(false);
  });

  test('旧版 lineSpecs.passingLoopStationIds 迁移为车站待避站型，已明确设置的车站不被覆盖', () => {
    const migrated = normalizeProOpsDocument({
      lineSpecs: { L1: { rollingStock: '6A', passingLoopStationIds: ['S3', 'S5', 'S7'] } },
      stationProfiles: { S5: { hasPassingTrack: false }, S7: { dwellSec: 45 } }
    })!;
    expect(migrated.stationProfiles.S3?.stationType).toBe('side_2p4t');
    expect(stationCanOvertake(migrated.stationProfiles.S3)).toBe(true);
    expect(migrated.stationProfiles.S5?.stationType).toBe('island_1p2t');
    expect(stationCanOvertake(migrated.stationProfiles.S5)).toBe(false);
    expect(migrated.stationProfiles.S7).toEqual({ dwellSec: 45, stationType: 'side_2p4t' });
    expect((migrated.lineSpecs.L1 as any).passingLoopStationIds).toBeUndefined();
  });

  test('默认大站快车连续越站不超过 3 座，发车间隔为普通车默认间隔的 3 倍', () => {
    const graph = createLongLineGraph();
    const express = createLineExpressPattern(graph, 'L1')!;
    const local = createLineAllStopPattern(graph, 'L1')!;
    expect(express.headwaySec).toBe(local.headwaySec * 3);
    let run = 0;
    let maxRun = 0;
    express.routeSteps.forEach((st) => {
      run = st.stopAtEnd ? 0 : run + 1;
      maxRun = Math.max(maxRun, run);
    });
    expect(maxRun).toBeLessThanOrEqual(3);
    expect(express.routeSteps.find((st) => st.toStationId === 'S2')!.stopAtEnd).toBe(true);
  });

  test('逐列插车：普通车在越行站给快车让行、同交路后车顺延，始发时刻不被改动；一键消解可达零冲突', () => {
    const graph = createLongLineGraph();
    const doc = createEmptyProOpsDocument();
    const local = createLineAllStopPattern(graph, 'L1')!;
    const express = createLineExpressPattern(graph, 'L1')!;
    doc.servicePatterns = [local, express];

    // 没有越行站：快车追上普通车，必须报冲突（不能靠悄悄推迟始发来"消解"）
    const before = solveDoc(graph, doc);
    expect(before.tt.conflicts.length).toBeGreaterThan(0);
    expect(before.tt.bottlenecks.some((b) => b.kind === 'missing_passing_track')).toBe(true);

    const fixed = autoResolveCorridorConflicts({
      graph,
      proOps: before.state.proOps,
      validations: before.state.validations,
      kinematicsMap: before.kin,
      targetLineId: 'L1',
      isGeoMode: false
    });
    expect(fixed.addedPassingStationNames.length).toBeGreaterThan(0);
    expect(fixed.remainingConflicts).toBe(0);

    const after = solveDoc(graph, fixed.nextProOps);
    expect(after.tt.conflicts).toHaveLength(0);
    expect(after.tt.overtakes.length).toBeGreaterThan(0);
    // 让行事件只发生在越行站；所有列车的始发站都没有被追加停站（始发间隔与相位保持用户设定）
    expect(after.tt.overtakes.every((o) => stationCanOvertake(fixed.nextProOps.stationProfiles[o.stationId]))).toBe(true);
    after.tt.trains.forEach((train) => expect(train.visits[0].overtakeHoldSec).toBe(0));
    // 快车从不为普通车让行
    after.tt.trains
      .filter((train) => train.patternId === express.id)
      .forEach((train) => train.visits.forEach((v) => expect(v.overtakeHoldSec).toBe(0)));
  });
});


describe('第二阶段：站型模板、方向别复复线、多段直通', () => {
  test('站型迁移：旧越行开关 → 2 面 4 线，旧折返开关 → 站后折返站；未归一化的旧数据按同一口径换算', () => {
    const migrated = normalizeProOpsDocument({
      stationProfiles: {
        P: { hasPassingTrack: true },
        PT: { hasPassingTrack: true, hasTurnback: true },
        T: { hasTurnback: true, dwellSec: 40 },
        OFF: { hasPassingTrack: false },
        NEW: { stationType: 'through_track', turnbackMode: 'none', hasPassingTrack: false },
        BAD: { stationType: 'nope', turnbackMode: 'sideways' }
      }
    })!;
    expect(migrated.stationProfiles.P).toEqual({ stationType: 'side_2p4t' });
    expect(migrated.stationProfiles.PT).toEqual({ stationType: 'side_2p4t', turnbackMode: 'rear' });
    expect(migrated.stationProfiles.T).toEqual({ stationType: 'terminal_rear', dwellSec: 40 });
    expect(migrated.stationProfiles.OFF).toEqual({ stationType: 'island_1p2t' });
    // stationType 优先于旧开关；与模板相同的折返覆盖被去掉
    expect(migrated.stationProfiles.NEW).toEqual({ stationType: 'through_track' });
    expect(migrated.stationProfiles.BAD).toBeUndefined();
    Object.values(migrated.stationProfiles).forEach((prof) => {
      expect(prof.hasPassingTrack).toBeUndefined();
      expect(prof.hasTurnback).toBeUndefined();
    });

    // 能力换算：未归一化的旧对象与迁移后的结果一致
    const legacyCap = resolveStationCapability({ hasPassingTrack: true, hasTurnback: true });
    const newCap = resolveStationCapability(migrated.stationProfiles.PT);
    expect(legacyCap).toEqual(newCap);
    expect(newCap).toMatchObject({ canOvertake: true, stopTracksPerDirection: 2, turnback: 'rear' });
    expect(newCap.displayLabel).toBe('2 面 4 线（待避站） · 站后折返');
    expect(resolveStationCapability(undefined)).toMatchObject({ stationType: 'island_1p2t', canOvertake: false, turnback: 'none' });
    expect(resolveStationCapability({ stationType: 'through_track' })).toMatchObject({
      stopTracksPerDirection: 1,
      hasThroughTrack: true,
      canOvertake: true
    });
    expect(resolveStationCapability({ stationType: 'island_2p4t' }).crossPlatformTransfer).toBe(true);

    // 切换站型保留折返能力；折返方式与模板一致时不写覆盖字段
    expect(applyStationType({ stationType: 'terminal_rear', dwellSec: 50 }, 'side_2p4t')).toEqual({
      stationType: 'side_2p4t',
      turnbackMode: 'rear',
      dwellSec: 50
    });
    expect(applyTurnbackMode({ stationType: 'terminal_front' }, 'front')).toEqual({ stationType: 'terminal_front' });
    expect(applyTurnbackMode({ stationType: 'side_2p4t' }, 'front')).toEqual({ stationType: 'side_2p4t', turnbackMode: 'front' });

    // 往返序列化不丢站型
    expect(normalizeProOpsDocument(JSON.parse(JSON.stringify(migrated)))!.stationProfiles).toEqual(migrated.stationProfiles);
  });

  test('带中间通过线的车站：不停站的快车可越行，快车也停站时慢车无法在此待避', () => {
    const graph = createLongLineGraph();
    const local = { ...createLineAllStopPattern(graph, 'L1')!, bidirectional: false };
    const express = { ...createLineExpressPattern(graph, 'L1')!, bidirectional: false };
    const base = createEmptyProOpsDocument();
    base.servicePatterns = [local, express];

    // S4、S5、S8 带通过线：快车在这些站都不停，慢车可以在此让行
    const passThrough = cloneProOpsDocument(base);
    ['S4', 'S5', 'S8'].forEach((sid) => (passThrough.stationProfiles[sid] = { stationType: 'through_track' }));
    const r1 = solveDoc(graph, passThrough);
    expect(r1.tt.overtakes.length).toBeGreaterThan(0);
    r1.tt.overtakes.forEach((o) => {
      expect(['S4', 'S5', 'S8']).toContain(o.stationId);
      const fast = r1.tt.trains.find((t) => t.trainId === o.fastTrainId)!;
      expect(fast.visits.find((v) => v.stationId === o.stationId)!.isStop).toBe(false);
    });

    // 只给快车停站的 S6 配通过线：慢车占着唯一的站台线，快车又要停站，不能在 S6 越行
    const stopStation = cloneProOpsDocument(base);
    stopStation.stationProfiles.S6 = { stationType: 'through_track' };
    const r2 = solveDoc(graph, stopStation);
    expect(r2.tt.overtakes.some((o) => o.stationId === 'S6')).toBe(false);
    // 同一车站改成 2 面 4 线（两条站台线）就可以在快车也停站时缓急接续
    stopStation.stationProfiles.S6 = { stationType: 'side_2p4t' };
    const r3 = solveDoc(graph, stopStation);
    expect(r3.tt.overtakes.some((o) => o.stationId === 'S6')).toBe(true);
    stopStation.stationProfiles.S6 = { stationType: 'island_2p4t' };
    const r4 = solveDoc(graph, stopStation);
    expect(r4.tt.overtakes.filter((o) => o.stationId === 'S6').every((o) => o.crossPlatform)).toBe(true);
  });

  test('方向别复复线：快慢车分轨零冲突、区间内越行不加停站；复复线以外的汇入冲突照常报出', () => {
    const graph = createLongLineGraph();
    const doc = createEmptyProOpsDocument();
    const local = createLineAllStopPattern(graph, 'L1')!;
    const express = createLineExpressPattern(graph, 'L1')!;
    doc.servicePatterns = [local, express];
    const allL1 = graph.sections.filter((s) => s.lineId === 'L1').map((s) => s.id);

    // 对照：普通复线、没有越行站 -> 快车追上普通车，报冲突
    const plain = solveDoc(graph, doc);
    expect(plain.tt.conflicts.length).toBeGreaterThan(0);

    // 全线复复线（快车走快线、普通车走缓行线）
    const quadAll = cloneProOpsDocument(doc);
    allL1.forEach((id) => (quadAll.sectionOverrides[id] = { tracksPerDirection: 2 }));
    const q = solveDoc(graph, quadAll);
    expect(q.tt.conflicts).toHaveLength(0);
    expect(q.tt.overtakes).toHaveLength(0);
    q.tt.trains.forEach((t) => t.visits.forEach((v) => expect(v.overtakeHoldSec).toBe(0)));
    expect(q.tt.laneOvertakes.length).toBeGreaterThan(0);
    expect(q.tt.laneOvertakes.every((o) => o.mode === 'quad_lane' && o.holdAddedSec === 0)).toBe(true);
    // 复复线区段信号能力按两条轨道计
    const capE0 = q.tt.sectionCapacity.find((c) => c.sectionId === 'e0')!;
    const capPlainE0 = plain.tt.sectionCapacity.find((c) => c.sectionId === 'e0')!;
    expect(capE0.signalMaxTph).toBeCloseTo(capPlainE0.signalMaxTph * 2, 1);

    // 运行图：复复线底带 + 分轨越行标记
    const marey = buildMareyDiagramModel({
      graph,
      proOps: q.state.proOps,
      timetable: q.tt,
      isGeoMode: false,
      targetLineId: 'L1',
      directionFilter: 'both'
    });
    expect(marey.quadSpans).toEqual([{ fromIdx: 0, toIdx: 11 }]);
    expect(marey.markers.some((m) => m.kind === 'lane_overtake')).toBe(true);
    expect(buildMareyDiagramSvg(marey)).toContain('复复线');

    // 快线车种不含「快车」时快慢车回到同一轨道，冲突重新出现
    const sameLane = cloneProOpsDocument(quadAll);
    allL1.forEach((id) => (sameLane.sectionOverrides[id] = { tracksPerDirection: 2, fastTrackCategories: ['nonstop'] }));
    expect(solveDoc(graph, sameLane).tt.conflicts.length).toBeGreaterThan(0);

    // 只有 S0–S6 是复复线：区段内不再有任何冲突，之后的普通复线段上快车追上普通车仍照常报冲突、不自动消解
    const quadPart = cloneProOpsDocument(doc);
    const quadIds = ['e0', 'e1', 'e2', 'e3', 'e4', 'e5'];
    quadIds.forEach((id) => (quadPart.sectionOverrides[id] = { tracksPerDirection: 2 }));
    const p = solveDoc(graph, quadPart);
    expect(p.tt.conflicts.length).toBeGreaterThan(0);
    expect(p.tt.conflicts.every((c) => !quadIds.includes(c.sectionId))).toBe(true);
    p.tt.trains.forEach((t) => expect(t.visits[0].overtakeHoldSec).toBe(0));
    // 复线段（S6–S11）再配两座待避站：上行慢车在复复线出口 S6 顺延让刚越行过的快车先并入、在 S8 待避；
    // 下行在进入复复线前的 S10 待避；出口站 S6 本身不必设站型（复复线快慢两线在出口站各有站台线）
    quadPart.stationProfiles.S8 = { stationType: 'side_2p4t' };
    quadPart.stationProfiles.S10 = { stationType: 'side_2p4t' };
    const p2 = solveDoc(graph, quadPart);
    expect(p2.tt.conflicts).toHaveLength(0);
    expect(p2.tt.overtakes.length).toBeGreaterThan(0);
    expect(p2.tt.overtakes.every((o) => ['S6', 'S8', 'S10'].includes(o.stationId))).toBe(true);
    expect(p2.tt.overtakes.some((o) => o.stationId === 'S6' && o.atLaneMerge)).toBe(true);
    // 在出口站停站让出次序的越行只记为停站待避，不再重复记为分轨越行
    p2.tt.laneOvertakes.forEach((lo) => {
      expect(
        p2.tt.overtakes.some(
          (o) => o.stationId === lo.stationId && o.slowTrainId === lo.slowTrainId && o.fastTrainId === lo.fastTrainId
        )
      ).toBe(false);
    });
    // 同交路列车之间不互相越行：每个车站的发车先后与始发先后一致
    const localTrains = p2.tt.trains.filter((t) => t.patternId === local.id && t.direction === 'up');
    for (const sid of ['S6', 'S7', 'S8', 'S9']) {
      const order = localTrains
        .map((t) => ({ first: t.visits[0].departureSec, dep: t.visits.find((v) => v.stationId === sid)!.departureSec }))
        .sort((a, b) => a.first - b.first);
      for (let i = 1; i < order.length; i += 1) expect(order[i].dep).toBeGreaterThan(order[i - 1].dep);
    }
    p2.tt.trains.forEach((t) => expect(t.visits[0].overtakeHoldSec).toBe(0));

    // 归一化往返保留每方向轨道数与快线车种
    const norm = normalizeProOpsDocument(JSON.parse(JSON.stringify(sameLane)))!;
    expect(norm.sectionOverrides.e0).toEqual({ tracksPerDirection: 2, fastTrackCategories: ['nonstop'] });
    expect(normalizeProOpsDocument({ sectionOverrides: { e0: { tracksPerDirection: 1 } } })!.sectionOverrides.e0).toBeUndefined();
  });

  test('多段直通：特急 → 急行 → 各停 跨线串联，按段停站 / 分轨 / 让行，插站自愈、反转与旧数据迁移', () => {
    // A 线自西向东终止于 H；B 线自 H 向东；D 线也终止于 H，但与 A 线几乎同向（不能直通）
    const graph = reconcileGraph({
      stations: [
        { id: 'A0', name: '西口', x: 0, y: 0 },
        { id: 'A1', name: '西一', x: 60, y: 0 },
        { id: 'A2', name: '西二', x: 120, y: 0 },
        { id: 'H', name: '中央', x: 180, y: 0 },
        { id: 'B1', name: '东一', x: 240, y: 0 },
        { id: 'B2', name: '东二', x: 300, y: 0 },
        { id: 'B3', name: '东三', x: 360, y: 0 },
        { id: 'B4', name: '东四', x: 420, y: 0 },
        { id: 'B5', name: '东口', x: 480, y: 0 },
        { id: 'D0', name: '北支', x: 120, y: 10 }
      ],
      sections: [
        { id: 'a01', lineId: 'A', startStationId: 'A0', endStationId: 'A1' },
        { id: 'a12', lineId: 'A', startStationId: 'A1', endStationId: 'A2' },
        { id: 'a2h', lineId: 'A', startStationId: 'A2', endStationId: 'H' },
        { id: 'bh1', lineId: 'B', startStationId: 'H', endStationId: 'B1' },
        { id: 'b12', lineId: 'B', startStationId: 'B1', endStationId: 'B2' },
        { id: 'b23', lineId: 'B', startStationId: 'B2', endStationId: 'B3' },
        { id: 'b34', lineId: 'B', startStationId: 'B3', endStationId: 'B4' },
        { id: 'b45', lineId: 'B', startStationId: 'B4', endStationId: 'B5' },
        { id: 'd0h', lineId: 'D', startStationId: 'D0', endStationId: 'H' }
      ],
      lines: [
        { id: 'A', name: 'A线', color: '#2563eb', stationIds: ['A0', 'A1', 'A2', 'H'], sectionIds: ['a01', 'a12', 'a2h'] },
        { id: 'B', name: 'B线', color: '#16a34a', stationIds: ['H', 'B1', 'B2', 'B3', 'B4', 'B5'], sectionIds: ['bh1', 'b12', 'b23', 'b34', 'b45'] },
        { id: 'D', name: 'D线', color: '#9333ea', stationIds: ['D0', 'H'], sectionIds: ['d0h'] }
      ]
    });

    // 「两线在同一站终止、方向能接续」候选：A–B 对向（180°）、D–B（约 170°）；A–D 几乎同向，不列出
    const cands = detectTerminalThroughCandidates(graph, []);
    const pairs = cands.map((c) => [c.lineA.id, c.lineB.id].sort().join('-'));
    expect(pairs).toContain('A-B');
    expect(pairs).toContain('B-D');
    expect(pairs).not.toContain('A-D');
    expect(cands[0]).toMatchObject({ stationId: 'H', angleDeg: 180 });

    const doc = createEmptyProOpsDocument();
    doc.trackConnections = [
      {
        id: 'conn_h',
        name: '中央 A⇄B',
        kind: 'same_station_junction',
        fromLineId: 'A',
        fromStationId: 'H',
        toLineId: 'B',
        toStationId: 'H',
        distanceMeters: 180,
        speedLimitKmh: 45,
        bidirectional: true
      }
    ];
    expect(detectTerminalThroughCandidates(graph, doc.trackConnections).some((c) => c.stationId === 'H' && [c.lineA.id, c.lineB.id].sort().join('-') === 'A-B')).toBe(false);

    const segments: ProServiceSegment[] = [
      { lineId: 'A', fromStationId: 'A0', toStationId: 'H', code: '特急', category: 'nonstop', stopMode: 'list', stopStationIds: ['H'] },
      { lineId: 'B', fromStationId: 'H', toStationId: 'B2', code: '急行', category: 'express', stopMode: 'list', stopStationIds: ['B2'] },
      { lineId: 'B', fromStationId: 'B2', toStationId: 'B5', code: '各停', category: 'local', stopMode: 'all', stopStationIds: [] }
    ];
    const through: ProServicePattern = {
      id: 'pat_thru',
      name: 'A-B 直通',
      code: '直通',
      color: '#7c3aed',
      category: 'through',
      stopAtStart: true,
      routeSteps: [],
      headwaySec: 600,
      firstDepartureOffsetSec: 0,
      autoOvertake: true,
      bidirectional: false,
      segments
    };
    doc.servicePatterns = [through];

    // 序列化往返保留段结构
    const roundTrip = normalizeProOpsDocument(JSON.parse(JSON.stringify(doc)))!;
    expect(roundTrip.servicePatterns[0].segments).toEqual(segments);

    const state = reconcileProOps(graph, roundTrip);
    expect(state.validations.pat_thru.status).toBe('valid');
    const steps = state.proOps.servicePatterns[0].routeSteps;
    expect(steps.map((st) => st.toStationId)).toEqual(['A1', 'A2', 'H', 'H', 'B1', 'B2', 'B3', 'B4', 'B5']);
    expect(steps.map((st) => st.segmentIndex)).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 2]);
    expect(steps.filter((st) => st.kind === 'connection')).toHaveLength(1);
    expect(steps.map((st) => st.stopAtEnd)).toEqual([false, false, true, true, false, true, true, true, true]);

    const kin = solveServiceKinematics(graph, state.proOps, state.proOps.servicePatterns[0], state.validations.pat_thru, false);
    expect(kin.status).toBe('valid');
    expect(kin.visits.map((v) => v.stationId)).toEqual(['A0', 'A1', 'A2', 'H', 'B1', 'B2', 'B3', 'B4', 'B5']);
    expect(kin.visits[3].switchedToLineId).toBe('B');

    // B 线快车从 H 始发，在直通车各停段（B2 起）追上它：直通车只在各停段的待避站 B3 让行，急行段终点 B2 不让行
    const bExpress: ProServicePattern = {
      ...createLineAllStopPattern(graph, 'B')!,
      id: 'pat_bexp',
      name: 'B线快车',
      code: '快车',
      category: 'express',
      autoOvertake: false,
      bidirectional: false,
      headwaySec: 600
    };
    bExpress.routeSteps = bExpress.routeSteps.map((st, idx, arr) => ({ ...st, stopAtEnd: idx === arr.length - 1 }));
    const hDep = kin.visits[3].departureSec;
    bExpress.firstDepartureOffsetSec = Math.round(hDep + 240) % 600;
    const withExpress = cloneProOpsDocument(state.proOps);
    withExpress.servicePatterns = [...withExpress.servicePatterns, bExpress];
    withExpress.stationProfiles.B2 = { stationType: 'side_2p4t' };
    withExpress.stationProfiles.B3 = { stationType: 'side_2p4t' };
    const solved = solveDoc(graph, withExpress);
    const thruTrains = solved.tt.trains.filter((t) => t.patternId === 'pat_thru');
    expect(thruTrains.length).toBeGreaterThan(0);
    expect(thruTrains[0].stepCodes).toEqual(['特急', '特急', '特急', '急行', '急行', '急行', '各停', '各停', '各停']);
    const thruYields = solved.tt.overtakes.filter((o) => o.slowTrainId.startsWith('pat_thru'));
    expect(thruYields.length).toBeGreaterThan(0);
    expect(thruYields.every((o) => o.stationId === 'B3')).toBe(true);
    expect(solved.tt.conflicts).toHaveLength(0);

    // 快车更早追上（在急行段 B2 → B3）：直通车此时是急行，不在 B2 让行，冲突照常报出
    const earlyCatch = cloneProOpsDocument(withExpress);
    earlyCatch.servicePatterns = earlyCatch.servicePatterns.map((p) =>
      p.id === 'pat_bexp' ? { ...p, firstDepartureOffsetSec: Math.round(hDep + 150) % 600 } : p
    );
    const early = solveDoc(graph, earlyCatch);
    expect(early.tt.overtakes.some((o) => o.slowTrainId.startsWith('pat_thru') && o.stationId === 'B2')).toBe(false);
    expect(early.tt.conflicts.some((c) => c.sectionId === 'b23')).toBe(true);
    // 同样的位置换成普通车（不分段）就会在待避站 B2 让行
    const plainLocal = cloneProOpsDocument(earlyCatch);
    plainLocal.servicePatterns = plainLocal.servicePatterns.map((p) => {
      if (p.id !== 'pat_thru') return p;
      const { segments: _segs, ...rest } = p;
      void _segs;
      return { ...rest, category: 'local' as const };
    });
    const plain = solveDoc(graph, plainLocal);
    expect(plain.tt.overtakes.some((o) => o.slowTrainId.startsWith('pat_thru') && o.stationId === 'B2')).toBe(true);

    // 运行图：直通车同时出现在 A 线、B 线两张运行图上
    ['A', 'B'].forEach((lineId) => {
      const marey = buildMareyDiagramModel({
        graph,
        proOps: solved.state.proOps,
        timetable: solved.tt,
        isGeoMode: false,
        targetLineId: lineId,
        directionFilter: 'both'
      });
      expect(marey.threads.some((th) => th.patternId === 'pat_thru')).toBe(true);
    });

    // 复复线按段车种分轨：特急段（nonstop）不在默认快线车种里时也可单独配置
    const quad = cloneProOpsDocument(withExpress);
    ['b23', 'b34'].forEach((id) => (quad.sectionOverrides[id] = { tracksPerDirection: 2 }));
    const quadSolved = solveDoc(graph, quad);
    expect(quadSolved.tt.conflicts).toHaveLength(0);
    // 区段内（B3）不再停站待避；快车在复复线内越过直通车，直通车只在出口 B4 顺延并线
    const thruQuadEvents = [...quadSolved.tt.overtakes, ...quadSolved.tt.laneOvertakes].filter((o) =>
      o.slowTrainId.startsWith('pat_thru')
    );
    expect(thruQuadEvents.length).toBeGreaterThan(0);
    expect(quadSolved.tt.overtakes.some((o) => o.slowTrainId.startsWith('pat_thru') && o.stationId === 'B3')).toBe(false);
    expect(thruQuadEvents.every((o) => o.mode === 'quad_lane' || o.stationId === 'B4')).toBe(true);

    // 插站自愈：各停段（站站停）新站自动停靠；特急段（指定停站）新站越站通过
    let healedGraph = insertStationOnSection(graph, { sectionId: 'b34', station: { id: 'BX', name: '东三半', x: 390, y: 0 } });
    healedGraph = insertStationOnSection(healedGraph, { sectionId: 'a12', station: { id: 'AX', name: '西一半', x: 90, y: 0 } });
    const healed = reconcileProOps(healedGraph, state.proOps);
    expect(healed.validations.pat_thru.status).toBe('valid');
    const healedSteps = healed.proOps.servicePatterns[0].routeSteps;
    expect(healedSteps.find((st) => st.toStationId === 'BX')!.stopAtEnd).toBe(true);
    expect(healedSteps.find((st) => st.toStationId === 'AX')!.stopAtEnd).toBe(false);

    // 侧栏点选停站：各停段改为指定停站表，B3 越站
    const toggled = toggleSegmentStopAtStep(state.proOps.servicePatterns[0], 6);
    expect(toggled.segments![2]).toMatchObject({ stopMode: 'list', stopStationIds: ['B4', 'B5'] });
    const reToggled = reconcileProOps(graph, { ...state.proOps, servicePatterns: [toggled] });
    expect(reToggled.proOps.servicePatterns[0].routeSteps[6]).toMatchObject({ toStationId: 'B3', stopAtEnd: false });

    // 反转方向：各停 → 急行 → 特急，停靠的是同一批车站
    const forward = state.proOps.servicePatterns[0];
    const reversedSteps = buildReversedServicePattern(forward, new Map(graph.stations.map((st) => [st.id, st]))).routeSteps;
    const rev = reverseServiceSegments(forward.segments!, reversedSteps);
    expect(rev.segments.map((sg) => sg.code)).toEqual(['各停', '急行', '特急']);
    expect(rev.segments[2].viaConnectionId).toBeUndefined();
    const revState = reconcileProOps(graph, {
      ...state.proOps,
      servicePatterns: [{ ...forward, segments: rev.segments, routeSteps: rev.routeSteps }]
    });
    expect(revState.validations.pat_thru.status).toBe('valid');
    const revStops = revState.proOps.servicePatterns[0].routeSteps
      .filter((st) => st.stopAtEnd && !(st.kind === 'connection' && st.fromStationId === st.toStationId))
      .map((st) => st.toStationId);
    expect(revStops).toEqual(['B4', 'B3', 'B2', 'H', 'A0']);

    // 段间缺少跨线连接时报出断链原因，不静默删除
    const noConn = reconcileProOps(graph, { ...state.proOps, trackConnections: [] });
    expect(noConn.validations.pat_thru.status).toBe('broken');
    expect(noConn.validations.pat_thru.issues[0].message).toContain('没有可用的跨线连接');

    // 旧版只经一处跨线连接的直通交路自动迁移为两段，原路径与停站不变
    const legacy = normalizeProOpsDocument({
      trackConnections: doc.trackConnections,
      servicePatterns: [
        {
          id: 'old_thru',
          name: '旧直通',
          code: '跨线',
          category: 'through',
          routeSteps: [
            { kind: 'section', sectionId: 'a12', lineId: 'A', fromStationId: 'A1', toStationId: 'A2', stopAtEnd: true },
            { kind: 'section', sectionId: 'a2h', lineId: 'A', fromStationId: 'A2', toStationId: 'H', stopAtEnd: true },
            { kind: 'connection', connectionId: 'conn_h', fromLineId: 'A', fromStationId: 'H', toLineId: 'B', toStationId: 'H', stopAtEnd: true },
            { kind: 'section', sectionId: 'bh1', lineId: 'B', fromStationId: 'H', toStationId: 'B1', stopAtEnd: false },
            { kind: 'section', sectionId: 'b12', lineId: 'B', fromStationId: 'B1', toStationId: 'B2', stopAtEnd: true }
          ]
        }
      ]
    })!;
    const legacyPattern = legacy.servicePatterns[0];
    expect(legacyPattern.segments).toEqual([
      expect.objectContaining({ lineId: 'A', fromStationId: 'A1', toStationId: 'H', code: '跨线', stopMode: 'all' }),
      expect.objectContaining({ lineId: 'B', fromStationId: 'H', toStationId: 'B2', stopMode: 'list', stopStationIds: ['B2'], viaConnectionId: 'conn_h' })
    ]);
    const legacyState = reconcileProOps(graph, legacy);
    expect(legacyState.validations.old_thru.status).toBe('valid');
    expect(legacyState.proOps.servicePatterns[0].routeSteps.map((st) => [st.toStationId, st.stopAtEnd])).toEqual([
      ['A2', true],
      ['H', true],
      ['H', true],
      ['B1', false],
      ['B2', true]
    ]);
  });

  test('一键补齐其余线路普通车：跳过已有普通车的线路与未连线草稿线路，不重复生成', () => {
    const graph: MapGraph = {
      stations: [
        { id: 'S1', name: '甲一', x: 0, y: 0 },
        { id: 'S2', name: '甲二', x: 100, y: 0 },
        { id: 'S3', name: '甲三', x: 200, y: 0 },
        { id: 'T1', name: '乙一', x: 0, y: 100 },
        { id: 'T2', name: '乙二', x: 100, y: 100 },
        { id: 'T3', name: '乙三', x: 200, y: 100 },
        { id: 'U1', name: '丙一', x: 0, y: 200 },
        { id: 'U2', name: '丙二', x: 100, y: 200 }
      ],
      lines: [
        { id: 'L1', name: '1号线', color: '#e11d48', stationIds: ['S1', 'S2', 'S3'], sectionIds: ['sec_l1_1', 'sec_l1_2'] },
        { id: 'L2', name: '2号线', color: '#2563eb', stationIds: ['T1', 'T2', 'T3'], sectionIds: ['sec_l2_1', 'sec_l2_2'] },
        { id: 'L3', name: '3号线', color: '#16a34a', stationIds: ['U1', 'U2'], sectionIds: ['sec_l3_1'] },
        { id: 'L4', name: '4号线草稿', color: '#9333ea', stationIds: [], sectionIds: [] }
      ],
      sections: [
        { id: 'sec_l1_1', lineId: 'L1', startStationId: 'S1', endStationId: 'S2' },
        { id: 'sec_l1_2', lineId: 'L1', startStationId: 'S2', endStationId: 'S3' },
        { id: 'sec_l2_1', lineId: 'L2', startStationId: 'T1', endStationId: 'T2' },
        { id: 'sec_l2_2', lineId: 'L2', startStationId: 'T2', endStationId: 'T3' },
        { id: 'sec_l3_1', lineId: 'L3', startStationId: 'U1', endStationId: 'U2' }
      ]
    };

    // 初始空交路：3 条已连通线路均缺普通车，未连线草稿 L4 被跳过
    expect(findLinesMissingLocalPattern(graph, []).map((l) => l.id)).toEqual(['L1', 'L2', 'L3']);

    // L1 已有普通车，L2 只有大站快车，L3 无任何交路
    const existing = [
      createLineAllStopPattern(graph, 'L1')!,
      createLineExpressPattern(graph, 'L2')!
    ];
    expect(findLinesMissingLocalPattern(graph, existing).map((l) => l.id)).toEqual(['L2', 'L3']);

    const filled = createMissingLocalPatternsForNetwork(graph, existing);
    expect(filled.coveredLineCount).toBe(2);
    expect(filled.patterns).toHaveLength(2);
    expect(
      filled.patterns.map((p) => {
        const first = p.routeSteps.find((st) => st.kind === 'section');
        return first && first.kind === 'section' ? first.lineId : undefined;
      })
    ).toEqual(['L2', 'L3']);

    // 补齐后再次检查：不再缺少任何线路，也不会重复生成
    const merged = [...existing, ...filled.patterns];
    expect(findLinesMissingLocalPattern(graph, merged)).toEqual([]);
    expect(createMissingLocalPatternsForNetwork(graph, merged)).toEqual({
      patterns: [],
      coveredLineCount: 0
    });
  });
});
