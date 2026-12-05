import { DEFAULT_MAP_SETTINGS, Line, Section, Station } from '../types';
import { MapGraph } from '../lib/graphOps';
import { solveServiceKinematics, ServiceKinematicsResult } from './kinematics';
import { createLineAllStopPattern, createLineExpressPattern, reconcileProOps } from './reconcile';
import { solveNetworkTimetable } from './timetable';
import {
  buildRidershipCsv,
  computeRidershipDiff,
  createRidershipBaselineSnapshot,
  getDiffColor,
  getLoadFactorColor,
  hydrateRidershipResult,
  solveNetworkRidership,
  solveNetworkRidershipSerializable
} from './ridership';
import { createRidershipWorkerClient } from './ridershipWorkerClient';
import { buildRidershipReportSvg } from './ridershipExport';
import {
  cloneProOpsDocument,
  createDefaultLineSpec,
  createEmptyProOpsDocument,
  normalizeProOpsDocument,
  ProOpsDocument
} from './types';

function makeTwoLineGraph(): MapGraph {
  const stations: Station[] = [
    { id: 's1', name: '郊区居住区', x: -360, y: 0 },
    { id: 's2', name: '西苑', x: -240, y: 0 },
    { id: 's3', name: '新村', x: -120, y: 0 },
    { id: 's4', name: '中央广场', x: 0, y: 0 },
    { id: 's5', name: '金融中心', x: 120, y: 0 },
    { id: 's6', name: '国际机场', x: 240, y: 0 },
    { id: 's7', name: '北城社区', x: 0, y: -160 },
    { id: 's8', name: '南湖公园', x: 0, y: 160 }
  ];
  const sections: Section[] = [
    { id: 'e1', lineId: 'l1', startStationId: 's1', endStationId: 's2' },
    { id: 'e2', lineId: 'l1', startStationId: 's2', endStationId: 's3' },
    { id: 'e3', lineId: 'l1', startStationId: 's3', endStationId: 's4' },
    { id: 'e4', lineId: 'l1', startStationId: 's4', endStationId: 's5' },
    { id: 'e5', lineId: 'l1', startStationId: 's5', endStationId: 's6' },
    { id: 'e6', lineId: 'l2', startStationId: 's7', endStationId: 's4' },
    { id: 'e7', lineId: 'l2', startStationId: 's4', endStationId: 's8' }
  ];
  const lines: Line[] = [
    {
      id: 'l1',
      name: '1号线',
      color: '#2563eb',
      stationIds: ['s1', 's2', 's3', 's4', 's5', 's6'],
      sectionIds: ['e1', 'e2', 'e3', 'e4', 'e5']
    },
    {
      id: 'l2',
      name: '2号线',
      color: '#10b981',
      stationIds: ['s7', 's4', 's8'],
      sectionIds: ['e6', 'e7']
    }
  ];
  return { lines, stations, sections };
}

function runForecast(graph: MapGraph, proOps: ProOpsDocument) {
  const rec = reconcileProOps(graph, proOps);
  const kinMap: Record<string, ServiceKinematicsResult> = {};
  rec.proOps.servicePatterns.forEach((p) => {
    kinMap[p.id] = solveServiceKinematics(
      graph,
      rec.proOps,
      p,
      rec.validations[p.id],
      false
    );
  });
  const timetable = solveNetworkTimetable({
    graph,
    proOps: rec.proOps,
    validations: rec.validations,
    kinematicsMap: kinMap,
    isGeoMode: false
  });
  return solveNetworkRidership({
    graph,
    proOps: rec.proOps,
    mapSettings: DEFAULT_MAP_SETTINGS,
    validations: rec.validations,
    kinematicsMap: kinMap,
    timetable,
    isGeoMode: false
  });
}

describe('Pro Ops Ridership Forecast Engine (Phase 1)', () => {
  test('zero-config baseline produces realistic flows, transfers, and on-demand OD arcs', () => {
    const graph = makeTwoLineGraph();
    const doc = createEmptyProOpsDocument();
    const res = runForecast(graph, doc);

    expect(res.summary.peakHourTrips).toBeGreaterThan(0);
    expect(res.summary.estimatedDailyTrips).toBeGreaterThan(res.summary.peakHourTrips);
    expect(res.summary.baselineLineCount).toBe(2);
    expect(res.summary.scheduledLineCount).toBe(0);
    expect(res.stationFlowMap['s4'].isTransfer).toBe(true);
    expect(res.stationFlowMap['s4'].transfers).toBeGreaterThan(0);
    // 机场站自动语义识别为对外枢纽
    expect(res.stationFlowMap['s6'].inferredRole).toBe('hub');

    const ods = res.getStationTopOds('s1', 5);
    expect(ods.length).toBeGreaterThan(0);
    expect(ods[0].volume).toBeGreaterThan(0);
    expect(ods[0].travelTimeMin).toBeGreaterThan(0);
  });

  test('AM Peak vs PM Peak reverses dominant tidal flow between residential belt and CBD', () => {
    const graph = makeTwoLineGraph();
    const base = createEmptyProOpsDocument();
    base.stationProfiles = {
      s1: { stationRole: 'residential', productionWeight: 220, attractionWeight: 10 },
      s2: { stationRole: 'residential', productionWeight: 180, attractionWeight: 15 },
      s4: { stationRole: 'cbd', productionWeight: 15, attractionWeight: 240 },
      s5: { stationRole: 'cbd', productionWeight: 15, attractionWeight: 240 }
    };

    const am = runForecast(graph, {
      ...cloneProOpsDocument(base),
      ridershipConfig: { scenario: 'am_peak', demandMultiplier: 1, transferPenaltyMin: 5.5, logitBeta: 0.14, peakHourShare: 0.115 }
    });
    const pm = runForecast(graph, {
      ...cloneProOpsDocument(base),
      ridershipConfig: { scenario: 'pm_peak', demandMultiplier: 1, transferPenaltyMin: 5.5, logitBeta: 0.14, peakHourShare: 0.115 }
    });

    // e3: s3 -> s4（早高峰正向进城流更大，晚高峰反向出城流更大）
    expect(am.sectionFlowMap['e3'].forwardVolume).toBeGreaterThan(am.sectionFlowMap['e3'].reverseVolume);
    expect(pm.sectionFlowMap['e3'].reverseVolume).toBeGreaterThan(pm.sectionFlowMap['e3'].forwardVolume);
  });

  test('upgrading rolling stock and tightening headway immediately reduces section load factor', () => {
    const graph = makeTwoLineGraph();
    const lowCap = createEmptyProOpsDocument();
    lowCap.lineSpecs.l1 = createDefaultLineSpec('4B');
    const l1LocalSlow = createLineAllStopPattern(graph, 'l1');
    expect(l1LocalSlow).not.toBeNull();
    l1LocalSlow!.headwaySec = 420;
    lowCap.servicePatterns = [l1LocalSlow!];
    lowCap.ridershipConfig = {
      scenario: 'am_peak',
      demandMultiplier: 2.0,
      transferPenaltyMin: 5.5,
      logitBeta: 0.14,
      peakHourShare: 0.115
    };

    const highCap = cloneProOpsDocument(lowCap);
    highCap.lineSpecs.l1 = createDefaultLineSpec('8A');
    highCap.servicePatterns[0].headwaySec = 150;

    const resLow = runForecast(graph, lowCap);
    const resHigh = runForecast(graph, highCap);

    const lowPeak = Math.max(...resLow.sectionFlows.filter((s) => s.lineId === 'l1').map((s) => s.maxLoadFactor));
    const highPeak = Math.max(...resHigh.sectionFlows.filter((s) => s.lineId === 'l1').map((s) => s.maxLoadFactor));

    expect(highPeak).toBeLessThan(lowPeak * 0.45);
    expect(resHigh.summary.scheduledLineCount).toBe(1);
  });

  test('express + local on same corridor yields non-zero express ridership share via Dial Logit', () => {
    const graph = makeTwoLineGraph();
    const doc = createEmptyProOpsDocument();
    const localPat = createLineAllStopPattern(graph, 'l1')!;
    localPat.headwaySec = 240;
    const expPat = createLineExpressPattern(graph, 'l1')!;
    expPat.headwaySec = 360;
    doc.servicePatterns = [localPat, expPat];

    const res = runForecast(graph, doc);
    const line1 = res.lineFlows.find((l) => l.lineId === 'l1')!;
    expect(line1.expressShare).toBeDefined();
    expect(line1.expressShare!).toBeGreaterThan(0.05);
    expect(line1.expressShare!).toBeLessThan(0.95);
  });

  test('ridershipConfig & stationRole normalize/clone cleanly and CSV exports with UTF-8 BOM', () => {
    const raw = {
      schemaVersion: 1,
      stationProfiles: {
        s1: { stationRole: 'cbd', productionWeight: 40, attractionWeight: 180 }
      },
      ridershipConfig: {
        scenario: 'pm_peak',
        demandMultiplier: 1.8,
        transferPenaltyMin: 7.5,
        logitBeta: 0.2,
        peakHourShare: 0.12
      }
    };
    const norm = normalizeProOpsDocument(raw)!;
    expect(norm.stationProfiles.s1.stationRole).toBe('cbd');
    expect(norm.ridershipConfig?.scenario).toBe('pm_peak');
    expect(norm.ridershipConfig?.demandMultiplier).toBe(1.8);

    const cloned = cloneProOpsDocument(norm);
    expect(cloned.ridershipConfig).toEqual(norm.ridershipConfig);

    const graph = makeTwoLineGraph();
    const res = runForecast(graph, norm);
    const csvZh = buildRidershipCsv(res, 'zh-CN');
    const csvEn = buildRidershipCsv(res, 'en-US');
    expect(csvZh.startsWith('\uFEFF')).toBe(true);
    expect(csvZh).toContain('全网客流预测总览');
    expect(csvEn).toContain('Network Ridership Summary');
    expect(getLoadFactorColor(1.2)).toBe('#be123c');
    expect(getLoadFactorColor(0.45)).toBe('#10b981');
  });

  test('solves 1,225-station Greater Tokyo 2026 mega-network cleanly with realistic KPIs and fast runtime', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const tokyoSeed = require('../../server/lib/tokyoGallerySeed.json');
    const snap = tokyoSeed.snapshot;
    const graph: MapGraph = {
      lines: snap.lines,
      stations: snap.stations,
      sections: snap.sections
    };
    const proOps = normalizeProOpsDocument(snap.proOps) || createEmptyProOpsDocument();
    const rec = reconcileProOps(graph, proOps);
    const kinMap: Record<string, ServiceKinematicsResult> = {};
    rec.proOps.servicePatterns.forEach((p) => {
      kinMap[p.id] = solveServiceKinematics(graph, rec.proOps, p, rec.validations[p.id], false);
    });
    const tt = solveNetworkTimetable({
      graph,
      proOps: rec.proOps,
      validations: rec.validations,
      kinematicsMap: kinMap,
      isGeoMode: false
    });

    const t0 = performance.now();
    const res = solveNetworkRidership({
      graph,
      proOps: rec.proOps,
      mapSettings: snap.mapSettings,
      validations: rec.validations,
      kinematicsMap: kinMap,
      timetable: tt,
      isGeoMode: false
    });
    const elapsedMs = performance.now() - t0;

    expect(res.stationFlows.length).toBeGreaterThanOrEqual(1200);
    expect(res.lineFlows.length).toBe(88);
    expect(res.summary.estimatedDailyTrips).toBeGreaterThan(1_000_000);
    expect(res.summary.maxLoadFactor).toBeGreaterThan(0.2);
    expect(res.summary.avgTripDistanceKm).toBeGreaterThan(2);
    // 多 Worker 并发跑全量 Jest / 2-vCPU CI 时 wall-clock 波动较大，放宽至 15s 避免并发误报同时守住退化底线
    expect(elapsedMs).toBeLessThan(15000);

    // 验证单站 OD 按需查询在 1225 站大网上也毫秒级响应
    const shinjuku = snap.stations.find((s: Station) => s.name === '新宿');
    expect(shinjuku).toBeTruthy();
    const tOd0 = performance.now();
    const ods = res.getStationTopOds(shinjuku.id, 10);
    const odMs = performance.now() - tOd0;
    expect(ods.length).toBe(10);
    expect(odMs).toBeLessThan(500);
  });

  test('Phase 2 demand zones Gaussian field shifts nearby station weights and corridor flow', () => {
    const graph = makeTwoLineGraph();
    const base = createEmptyProOpsDocument();
    const resBase = runForecast(graph, base);

    const withZones = createEmptyProOpsDocument();
    withZones.ridershipConfig = {
      scenario: 'am_peak',
      demandMultiplier: 1.0,
      transferPenaltyMin: 5.5,
      logitBeta: 0.14,
      peakHourShare: 0.115,
      demandZones: [
        { id: 'dz1', name: '西郊新城', kind: 'residential', x: -360, y: 0, radius: 160, strength: 2.5 },
        { id: 'dz2', name: '东翼CBD', kind: 'employment', x: 240, y: 0, radius: 160, strength: 2.5 }
      ]
    };
    const resZones = runForecast(graph, withZones);

    expect(resZones.stationFlowMap['s1'].productionWeight).toBeGreaterThan(
      resBase.stationFlowMap['s1'].productionWeight + 200
    );
    expect(resZones.stationFlowMap['s6'].attractionWeight).toBeGreaterThan(
      resBase.stationFlowMap['s6'].attractionWeight + 200
    );
    expect(resZones.sectionFlowMap['e5'].forwardVolume).toBeGreaterThan(
      resBase.sectionFlowMap['e5'].forwardVolume
    );
  });

  test('Phase 2 A/B scenario diff detects new relief line sections and existing trunk relief', () => {
    const graphA = makeTwoLineGraph();
    const doc = createEmptyProOpsDocument();
    const resA = runForecast(graphA, doc);
    const baselineA = createRidershipBaselineSnapshot(resA, '方案 A');

    // 新增一条并行快线 l3 (s1 -> s4 -> s6) 分流 1 号线
    const graphB: MapGraph = {
      stations: [...graphA.stations],
      sections: [
        ...graphA.sections,
        { id: 'e8', lineId: 'l3', startStationId: 's1', endStationId: 's4' },
        { id: 'e9', lineId: 'l3', startStationId: 's4', endStationId: 's6' }
      ],
      lines: [
        ...graphA.lines,
        { id: 'l3', name: '3号线快线', color: '#7c3aed', stationIds: ['s1', 's4', 's6'], sectionIds: ['e8', 'e9'] }
      ]
    };
    const resB = runForecast(graphB, doc);
    const diff = computeRidershipDiff(baselineA, resB);

    expect(diff.newSectionCount).toBe(2);
    expect(diff.sectionDiffMap['e8'].isNewSection).toBe(true);
    expect(diff.topRelievedSections.length).toBeGreaterThan(0);
    expect(diff.topRelievedSections[0].deltaLoadFactor).toBeLessThan(0);
    expect(getDiffColor(-0.2, false)).toBe('#047857');
    expect(getDiffColor(0.2, false)).toBe('#be123c');
    expect(getDiffColor(0, true)).toBe('#7c3aed');

    // 同步验证高清 SVG 导出器在普通满载率模式与 A/B 对比模式均产出完整矢量海报
    const svgLoad = buildRidershipReportSvg({
      graph: graphB,
      mapSettings: DEFAULT_MAP_SETTINGS,
      title: '测试线网',
      result: resB,
      overlayMode: 'load_factor',
      focusStationId: 's4',
      language: 'zh-CN'
    });
    expect(svgLoad).toContain('<svg ');
    expect(svgLoad).toContain('测试线网');
    expect(svgLoad).toContain('估算日均客流');

    const svgDiff = buildRidershipReportSvg({
      graph: graphB,
      mapSettings: DEFAULT_MAP_SETTINGS,
      title: 'Relief Plan B',
      result: resB,
      overlayMode: 'ab_diff',
      diffResult: diff,
      language: 'en-US'
    });
    expect(svgDiff).toContain('A/B Diff');
    expect(svgDiff).toContain('New Sections');
  });

  test('serializable ridership result hydrates identically and Worker client handles superseding and cancel', async () => {
    const graph = makeTwoLineGraph();
    const doc = createEmptyProOpsDocument();
    const rec = reconcileProOps(graph, doc);
    const kinMap: Record<string, ServiceKinematicsResult> = {};
    rec.proOps.servicePatterns.forEach((p) => {
      kinMap[p.id] = solveServiceKinematics(graph, rec.proOps, p, rec.validations[p.id], false);
    });
    const timetable = solveNetworkTimetable({
      graph,
      proOps: rec.proOps,
      validations: rec.validations,
      kinematicsMap: kinMap,
      isGeoMode: false
    });
    const params = {
      graph,
      proOps: rec.proOps,
      mapSettings: DEFAULT_MAP_SETTINGS,
      validations: rec.validations,
      kinematicsMap: kinMap,
      timetable,
      isGeoMode: false
    };

    const direct = solveNetworkRidership(params);
    const serialized = solveNetworkRidershipSerializable(params);
    // Ensure pure serializable payload (no functions attached)
    expect((serialized as any).getStationTopOds).toBeUndefined();
    expect(serialized.odContext).not.toBeNull();
    const hydrated = hydrateRidershipResult(serialized);
    expect(hydrated.summary).toEqual(direct.summary);
    expect(hydrated.getStationTopOds('s4', 5)).toEqual(direct.getStationTopOds('s4', 5));

    // Mock Worker to verify async solve, race superseding, and cancel/terminate
    let terminatedCount = 0;
    const queued: Array<() => void> = [];
    const mockWorkerFactory = () => {
      const worker = {
        onmessage: null as ((ev: MessageEvent) => void) | null,
        onerror: null as ((ev: ErrorEvent) => void) | null,
        postMessage(req: { reqId: number; params: typeof params }) {
          queued.push(() => {
            const res = solveNetworkRidershipSerializable(req.params);
            worker.onmessage?.({ data: { reqId: req.reqId, ok: true, result: res } } as MessageEvent);
          });
        },
        terminate() {
          terminatedCount += 1;
        }
      };
      return worker as unknown as Worker;
    };

    const client = createRidershipWorkerClient(mockWorkerFactory);
    expect(client).not.toBeNull();

    // Two overlapping requests: first is superseded, second resolves with hydrated result
    const p1 = client!.solve(params);
    const p2 = client!.solve(params);
    await expect(p1).rejects.toThrow('RIDERSHIP_SUPERSEDED');
    await Promise.resolve();
    queued.forEach((fn) => fn());
    const workerRes = await p2;
    expect(workerRes.summary).toEqual(direct.summary);
    expect(workerRes.getStationTopOds('s4', 5)).toEqual(direct.getStationTopOds('s4', 5));

    // Cancellation rejects in-flight solve and terminates the worker immediately
    const p3 = client!.solve(params);
    client!.cancel();
    await expect(p3).rejects.toThrow('RIDERSHIP_CANCELLED');
    expect(terminatedCount).toBe(1);
  });
});
