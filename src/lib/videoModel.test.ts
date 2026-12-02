import { Line, Section, Station } from '../types';
import { activeVideoStationLines, buildVideoRouteGeometry, buildVideoTimelineSchedule, computeVideoDimensions,
  computeVideoRouteKilometers, easeVideoProgress, formatVideoDateLabel, generateAutoVideoSegments, mercatorProject,
  parseVideoDecimalYear, resolveCompleteVideoRoutes, resolveVideoRoute, staticMapViewport, videoArrivalProgress, videoFrameAtTime, VideoSegmentInput } from './videoModel';

const stations: Station[] = [
  { id: 'a', name: '甲', x: 0, y: 0 },
  { id: 'b', name: '乙', x: 100, y: 100 },
  { id: 'c', name: '丙', x: 200, y: 100 }
];
const line: Line = { id: 'l', name: '一号线', color: '#f00', stationIds: ['a', 'b', 'c'], sectionIds: ['ab', 'bc'] };
const sections: Section[] = [
  { id: 'ab', lineId: 'l', startStationId: 'a', endStationId: 'b', waypoints: [{ x: 100, y: 0 }] },
  { id: 'bc', lineId: 'l', startStationId: 'b', endStationId: 'c' }
];
const segment: VideoSegmentInput = { id: '1', lineId: 'l', startStationId: 'a', endStationId: 'c', openDate: '2020-01-01' };
const stationById = new Map(stations.map(station => [station.id, station]));
const geometry = (input = segment, edges = sections, radius = 0) => buildVideoRouteGeometry(
  resolveVideoRoute(input, [line], stations, edges), stationById, point => ({ x: point.x, y: point.y }), radius
);

test('导出经过实际折点，站点到达距离不受采样点数量影响', () => {
  const path = geometry();
  expect(path.points).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 200, y: 100 }]);
  expect(path.stationDistances).toEqual([0, 200, 300]);
  const rounded = geometry(segment, sections, 20);
  expect(rounded.points.length).toBeGreaterThan(path.points.length);
  expect(rounded.points).not.toContainEqual({ x: 100, y: 0 });
  expect(rounded.stationDistances[1]).toBeGreaterThan(185);
  expect(rounded.stationDistances[1]).toBeLessThan(200);
  expect(rounded.stationDistances[2] - rounded.stationDistances[1]).toBeCloseTo(100);
});

test('反向播放保留折点与圆角，站点距离从反向起点计算', () => {
  const reverse = { ...segment, startStationId: 'c', endStationId: 'a' };
  expect(geometry(reverse).points).toEqual([...geometry().points].reverse());
  expect(geometry(reverse).stationDistances).toEqual([0, 100, 300]);
  expect(geometry(reverse, sections, 20).points).toEqual([...geometry(segment, sections, 20).points].reverse());
});

test('不能跨过未连接的站点；分支路径从真实区间寻找', () => {
  expect(() => geometry(segment, sections.slice(0, 1))).toThrow('找不到视频路径');
  const branches = [sections[0], { id: 'ac', lineId: 'l', startStationId: 'a', endStationId: 'c' }];
  expect(resolveVideoRoute(segment, [line], stations, branches).stationIds).toEqual(['a', 'c']);
});

test('拒绝不存在的日期和重合区间', () => {
  expect(() => geometry({ ...segment, openDate: '2023-02-29' })).toThrow('配置无效');
  expect(() => geometry({ ...segment, openDate: '2024-02-29' })).not.toThrow();
  expect(() => geometry({ ...segment, endStationId: 'a' })).toThrow('配置无效');
});

test.each([60, 120, 144])('%iHz 回调不能缩短 10 秒动画', refreshRate => {
  let doneAt = 0;
  for (let tick = 0; tick <= refreshRate * 11; tick += 1) {
    const elapsed = tick * 1000 / refreshRate;
    const result = videoFrameAtTime(elapsed, 30, 300);
    expect(result.frame).toBeLessThanOrEqual(Math.floor(elapsed * 30 / 1000));
    if (result.done) { doneAt = elapsed; break; }
  }
  expect(doneAt).toBeGreaterThanOrEqual(10000);
  expect(doneAt).toBeLessThan(10000 + 1000 / refreshRate + 1);
  expect(videoFrameAtTime(4200, 30, 300)).toEqual({ frame: 126, done: false });
});

test('站名到达时间与缓动后的线路距离相同', () => {
  [0, 0.1, 0.25, 0.5, 0.8, 1].forEach(distance => {
    expect(easeVideoProgress(videoArrivalProgress(distance))).toBeCloseTo(distance, 10);
  });
});

test('换乘关系按开通区间去重，不显示未来线路', () => {
  const opened = [{ line, stationIds: ['a', 'b'] }, { line, stationIds: ['b'] }];
  const future = { line: { ...line, id: 'future' }, stationIds: ['c', 'b'], stationDistances: [0, 100] };
  expect(Array.from(activeVideoStationLines(opened).get('b')!)).toEqual(['l']);
  expect(Array.from(activeVideoStationLines(opened, future, 99).get('b')!)).toEqual(['l']);
  expect(Array.from(activeVideoStationLines(opened, future, 100).get('b')!)).toEqual(['l', 'future']);
});

test.each([[1920, 1080], [1080, 1920], [1920, 1920]])('底图 %ix%i 保持宽高比和一致的投影比例', (width, height) => {
  const viewport = staticMapViewport(width, height, 11.6);
  expect(viewport.width).toBeLessThanOrEqual(1024);
  expect(viewport.height).toBeLessThanOrEqual(1024);
  expect(viewport.width / viewport.height).toBeCloseTo(width / height);
  expect(viewport.zoom).toBe(12);
  const center = mercatorProject(116.4, 39.9, viewport.zoom);
  const station = mercatorProject(116.5, 40, viewport.zoom);
  const imagePixelX = viewport.width / 2 + station.x - center.x;
  const overlayPixelX = width / 2 + (station.x - center.x) * viewport.scale;
  expect(imagePixelX * viewport.scale).toBeCloseTo(overlayPixelX);
  expect(staticMapViewport(width, height, 20).zoom).toBe(17);
});

test('支持仅填年份、年月、无日期阶段模式以及一键从画布生成区间', () => {
  expect(() => resolveVideoRoute({ ...segment, openDate: '2018' }, [line], stations, sections)).not.toThrow();
  expect(() => resolveVideoRoute({ ...segment, openDate: '2018-09' }, [line], stations, sections)).not.toThrow();
  expect(() =>
    resolveVideoRoute({ ...segment, openDate: '' }, [line], stations, sections, { dateMode: 'sequence' })
  ).not.toThrow();

  expect(formatVideoDateLabel({ openDate: '2018', phaseLabel: '首通段' }, 0, 'date')).toBe('2018 年 · 首通段');
  expect(formatVideoDateLabel({ openDate: '2018-06' }, 0, 'date')).toBe('2018 年 6 月');
  expect(formatVideoDateLabel({ openDate: '' }, 1, 'sequence')).toBe('第 2 阶段');

  const auto = generateAutoVideoSegments([line], stations, sections, 'date');
  expect(auto).toHaveLength(1);
  expect(auto[0]).toMatchObject({ lineId: 'l', startStationId: 'a', endStationId: 'c' });

  expect(computeVideoDimensions('9:16', '1080p')).toEqual({ width: 1080, height: 1920 });
  expect(computeVideoDimensions('16:9', '720p')).toEqual({ width: 1280, height: 720 });
});

test('编年史连续年份流支持同期多线并开、空窗年份滚表插值与物理里程换算', () => {
  expect(parseVideoDecimalYear('2018')).toBeCloseTo(2018.0, 3);
  expect(parseVideoDecimalYear('2018-07')).toBeCloseTo(2018.5, 2);

  const sched = buildVideoTimelineSchedule({
    mode: 'chronicle',
    dateMode: 'date',
    fps: 30,
    speedMultiplier: 1,
    titleFrames: 60,
    outroFrames: 90,
    items: [
      { openDate: '2010-06', durationFrames: 90, holdFrames: 15 },
      { openDate: '2018-12', durationFrames: 90, holdFrames: 15 },
      { openDate: '2018-12', durationFrames: 90, holdFrames: 15 }
    ]
  });

  expect(sched.mode).toBe('chronicle');
  // 2018-12 的两条线应被聚入同一批次微错峰同步生长，而非串行排队
  expect(sched.waves).toHaveLength(2);
  expect(sched.waves[1].segmentIndices).toEqual([1, 2]);
  expect(sched.segments[2].startFrame).toBeLessThan(sched.segments[1].endFrame);

  // 2010 -> 2018 空窗桥期间年份平滑递增
  const midGapFrame = Math.floor((sched.waves[0].holdEndFrame + sched.waves[1].startFrame) / 2);
  const midYear = sched.yearAtFrame(midGapFrame)!;
  expect(midYear).toBeGreaterThan(2011);
  expect(midYear).toBeLessThan(2018);

  const km = computeVideoRouteKilometers({
    edges: [],
    stationById,
    worldLength: 400,
    isGeoMode: false,
    metersPerUnit: 25
  });
  expect(km).toBeCloseTo(10, 3);
});

// 环线 r0..r5（r5-r0 闭合）+ 从 r2 伸出的支线 r2-x1-x2
const ringStations: Station[] = [
  ...['r0', 'r1', 'r2', 'r3', 'r4', 'r5'].map((id, i) => ({ id, name: id, x: Math.cos(i) * 100, y: Math.sin(i) * 100 })),
  { id: 'x1', name: 'x1', x: 300, y: 0 },
  { id: 'x2', name: 'x2', x: 400, y: 0 }
];
const ringLine: Line = { id: 'ring', name: '环线', color: '#0a0', stationIds: ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'x1', 'x2'], sectionIds: [] };
const ringSections: Section[] = [
  ...['r0', 'r1', 'r2', 'r3', 'r4', 'r5'].map((id, i, all) => ({
    id: `e${i}`, lineId: 'ring', startStationId: id, endStationId: all[(i + 1) % all.length]
  })),
  { id: 'b1', lineId: 'ring', startStationId: 'r2', endStationId: 'x1' },
  { id: 'b2', lineId: 'ring', startStationId: 'x1', endStationId: 'x2' }
];
const ringSeg = (id: string, from: string, to: string, openDate: string): VideoSegmentInput =>
  ({ id, lineId: 'ring', startStationId: from, endStationId: to, openDate });

test('环线两期起讫点相同但方向相反时，第二期走还没画过的那一半弧', () => {
  const ringOnly = ringSections.slice(0, 6);
  const routes = resolveCompleteVideoRoutes(
    [ringSeg('1', 'r0', 'r3', '2005-12'), ringSeg('2', 'r3', 'r0', '2007-12')],
    [{ ...ringLine, stationIds: ringLine.stationIds.slice(0, 6) }], ringStations, ringOnly
  );
  expect(routes.map(r => r.stationIds)).toEqual([['r0', 'r1', 'r2', 'r3'], ['r3', 'r4', 'r5', 'r0']]);
  expect(routes.every(r => !r.fill)).toBe(true);
  // 不传已画区段时保持旧行为（按站序截取）
  expect(resolveVideoRoute(ringSeg('2', 'r3', 'r0', '2007'), [ringLine], ringStations, ringOnly).stationIds)
    .toEqual(['r3', 'r2', 'r1', 'r0']);
});

test('用户区间没覆盖到的环线另一半和支线自动补齐，挂在同线区间后同批开通', () => {
  const other: Line = { id: 'o', name: '二号线', color: '#00f', stationIds: ['a', 'b', 'c'], sectionIds: [] };
  const routes = resolveCompleteVideoRoutes(
    [ringSeg('1', 'r0', 'r3', '2005-12'), { ...segment, lineId: 'o', openDate: '2010-01' }],
    [ringLine, other], [...ringStations, ...stations], [...ringSections, ...sections.map(s => ({ ...s, lineId: 'o' }))]
  );
  const counts = new Map<string, number>();
  routes.forEach(r => r.edges.forEach(e => counts.set(e.section.id, (counts.get(e.section.id) || 0) + 1)));
  expect(Array.from(counts.keys()).sort()).toEqual(['ab', 'b1', 'b2', 'bc', 'e0', 'e1', 'e2', 'e3', 'e4', 'e5']);
  expect(Array.from(counts.values()).every(n => n === 1)).toBe(true);

  // 输出顺序：用户区间 → 它的补全段 → 下一条用户区间
  expect(routes.map(r => (r.fill ? `fill>${r.fill.attachTo}` : r.segment.id))).toEqual(['1', 'fill>0', 'fill>0', '1']);
  const [, ringRest, branch] = routes;
  // 环线剩下的半边从起点 r0 反向长出去，支线从 r2 长出
  expect(ringRest.stationIds).toEqual(['r0', 'r5', 'r4', 'r3']);
  expect(branch.stationIds).toEqual(['r2', 'x1', 'x2']);
  expect(branch.fill?.attachStationId).toBe('r2');
  expect(ringRest.segment.openDate).toBe('2005-12');
  expect(ringRest.edges[0]).toMatchObject({ reversed: true });
  // 用户区间全覆盖时不额外生成
  expect(resolveCompleteVideoRoutes([segment], [line], stations, sections)).toHaveLength(1);
});

test('补全段跟宿主同批生长，不单独占批次', () => {
  const items = [
    { openDate: '2005-12', durationFrames: 100, holdFrames: 10 },
    { openDate: '2005-12', durationFrames: 60, holdFrames: 10, attachTo: 0, attachAt: 0.5 },
    { openDate: '2010-01', durationFrames: 90, holdFrames: 10 }
  ];
  (['chronicle', 'sequential'] as const).forEach(mode => {
    const sched = buildVideoTimelineSchedule({ mode, dateMode: 'date', fps: 30, speedMultiplier: 1, titleFrames: 30, outroFrames: 30, items });
    expect(sched.waves).toHaveLength(2);
    expect(sched.waves[0].segmentIndices).toEqual([0, 1]);
    expect(sched.segments[1].startFrame).toBe(sched.segments[0].startFrame + 50);
    expect(sched.segments[1].endFrame).toBe(sched.segments[1].startFrame + 60);
    expect(sched.waves[0].holdEndFrame).toBeGreaterThanOrEqual(sched.segments[1].endFrame);
    expect(sched.segments[0].holdEndFrame).toBe(sched.waves[0].holdEndFrame);
    expect(sched.segments[2].startFrame).toBeGreaterThanOrEqual(sched.waves[0].holdEndFrame);
  });
});
