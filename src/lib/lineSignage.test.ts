import { Line, Section, Station } from '../types';
import {
  buildLineSignageModel,
  buildLineSignageSvg,
  compactTransferLabel,
  contrastInkForHex
} from './lineSignage';

function makeSampleNetwork() {
  const stations: Station[] = [
    { id: 's1', name: '浅草', x: 0, y: 0 },
    { id: 's2', name: '田原町', x: 100, y: 0 },
    { id: 's3', name: '上野', x: 200, y: 0 },
    { id: 's4', name: '神田', x: 300, y: 0 },
    { id: 's5', name: '银座', x: 400, y: 0 },
    { id: 's6', name: '涩谷', x: 500, y: 0 },
    { id: 'b1', name: '支线一', x: 300, y: 120 },
    { id: 'b2', name: '支线终', x: 400, y: 120 },
    { id: 'j1', name: '分岔点', x: 150, y: 0, kind: 'junction' }
  ];

  const ginza: Line = {
    id: 'l_ginza',
    name: '银座线',
    color: '#F39700',
    stationIds: ['s1', 's2', 'j1', 's3', 's4', 's5', 's6'],
    sectionIds: ['e1', 'e2a', 'e2b', 'e3', 'e4', 'e5']
  };
  const hibiya: Line = {
    id: 'l_hibiya',
    name: '日比谷线',
    color: '#B5B5AC',
    stationIds: ['s3', 's5'],
    sectionIds: ['eh1']
  };
  const yamanote: Line = {
    id: 'l_yamanote',
    name: '山手线/环线',
    color: '#80C241',
    stationIds: ['s3', 's4', 's6'],
    sectionIds: ['ey1', 'ey2']
  };

  const sections: Section[] = [
    { id: 'e1', lineId: 'l_ginza', startStationId: 's1', endStationId: 's2' },
    { id: 'e2a', lineId: 'l_ginza', startStationId: 's2', endStationId: 'j1' },
    { id: 'e2b', lineId: 'l_ginza', startStationId: 'j1', endStationId: 's3' },
    { id: 'e3', lineId: 'l_ginza', startStationId: 's3', endStationId: 's4' },
    { id: 'e4', lineId: 'l_ginza', startStationId: 's4', endStationId: 's5' },
    { id: 'e5', lineId: 'l_ginza', startStationId: 's5', endStationId: 's6' },
    { id: 'eh1', lineId: 'l_hibiya', startStationId: 's3', endStationId: 's5' },
    { id: 'ey1', lineId: 'l_yamanote', startStationId: 's3', endStationId: 's4' },
    { id: 'ey2', lineId: 'l_yamanote', startStationId: 's4', endStationId: 's6' }
  ];

  return { stations, lines: [ginza, hibiya, yamanote], sections, ginza };
}

describe('lineSignage', () => {
  test('contrastInkForHex and compactTransferLabel handle bright/dark colors and slash names', () => {
    expect(contrastInkForHex('#004B87')).toBe('#ffffff');
    expect(contrastInkForHex('#FDE047')).toBe('#0f172a');
    expect(compactTransferLabel('1号线/八通线')).toBe('1号线');
    expect(compactTransferLabel('山手线/环线')).toBe('山手线');
  });

  test('builds ordered trunk across invisible junction nodes and attaches transfer badges', () => {
    const { stations, lines, sections, ginza } = makeSampleNetwork();
    const model = buildLineSignageModel({ line: ginza, lines, stations, sections });

    expect(model.isLoop).toBe(false);
    expect(model.hasBranch).toBe(false);
    expect(model.trunk.map((s) => s.name)).toEqual(['浅草', '田原町', '上野', '神田', '银座', '涩谷']);
    expect(model.totalStations).toBe(6);
    expect(model.transferStationCount).toBe(4); // 上野, 神田, 银座, 涩谷
    const ueno = model.trunk.find((s) => s.name === '上野')!;
    expect(ueno.transfers.map((t) => t.shortLabel)).toEqual(['日比谷线', '山手线']);

    const stripSvg = buildLineSignageSvg(model, { layout: 'strip', theme: 'light', mapName: '东京首都圈' });
    expect(stripSvg).toContain('<svg ');
    expect(stripSvg).toContain('银座线');
    expect(stripSvg).toContain('浅草  ⇄  涩谷');
    expect(stripSvg).toContain('日比谷线');
    expect(stripSvg).toContain('山手线');
    expect(stripSvg).not.toContain('分岔点');
  });

  test('detects Y-branch spurs and renders clean fork without cluttering caption text', () => {
    const { stations, lines, sections, ginza } = makeSampleNetwork();
    const branchedLine: Line = {
      ...ginza,
      stationIds: [...ginza.stationIds, 'b1', 'b2'],
      sectionIds: [...ginza.sectionIds, 'eb1', 'eb2']
    };
    const branchedSections: Section[] = [
      ...sections,
      { id: 'eb1', lineId: 'l_ginza', startStationId: 's4', endStationId: 'b1' },
      { id: 'eb2', lineId: 'l_ginza', startStationId: 'b1', endStationId: 'b2' }
    ];

    const model = buildLineSignageModel({
      line: branchedLine,
      lines: [branchedLine, ...lines.slice(1)],
      stations,
      sections: branchedSections
    });

    expect(model.hasBranch).toBe(true);
    expect(model.branches).toHaveLength(1);
    expect(model.branches[0].anchorStationName).toBe('神田');
    expect(model.branches[0].stops.map((s) => s.name)).toEqual(['支线一', '支线终']);

    const stripSvg = buildLineSignageSvg(model, { layout: 'strip', theme: 'dark' });
    expect(stripSvg).not.toContain('支线（自神田分岔）');
    expect(stripSvg).toContain('支线一');
    expect(stripSvg).toContain('支线终');

    const posterSvg = buildLineSignageSvg(model, { layout: 'poster', theme: 'light' });
    expect(posterSvg).not.toContain('支线 · 自「神田」分岔');
    expect(posterSvg).toContain('支线一');
    expect(posterSvg).toContain('支线终');
    // Visual anchor node renders dashed halo circle in poster branch section
    expect(posterSvg).toContain('stroke-dasharray="3.5 2.5"');
  });

  test('renders closed stadium ring for <=16 stop loop and closed 4-sided ring for 30-stop loop', () => {
    const buildLoop = (n: number) => {
      const loopStations: Station[] = Array.from({ length: n }, (_, i) => ({
        id: `ls${i}`,
        name: `环站${i + 1}`,
        x: i * 50,
        y: 0
      }));
      const loopLine: Line = {
        id: 'l_loop',
        name: n > 16 ? 'JR山手线' : '2号线',
        color: '#80C241',
        stationIds: loopStations.map((s) => s.id),
        sectionIds: loopStations.map((_, i) => `le${i}`)
      };
      const xferA: Line = {
        id: 'l_xa',
        name: '都营大江户线',
        color: '#B6007A',
        stationIds: loopStations.map((s) => s.id),
        sectionIds: []
      };
      const xferB: Line = {
        id: 'l_xb',
        name: 'JR京滨东北',
        color: '#00B2E5',
        stationIds: loopStations.map((s) => s.id),
        sectionIds: []
      };
      const loopSections: Section[] = loopStations.map((s, i) => ({
        id: `le${i}`,
        lineId: 'l_loop',
        startStationId: s.id,
        endStationId: loopStations[(i + 1) % loopStations.length].id
      }));
      return buildLineSignageModel({
        line: loopLine,
        lines: [loopLine, xferA, xferB],
        stations: loopStations,
        sections: loopSections
      });
    };

    const assertNoPillOverlap = (svg: string, minGap: number) => {
      // Transfer pills are <rect ... height="18" rx="9.0" .../>
      const pillRegex = /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="18" rx="9\.0"/g;
      const byRow = new Map<string, Array<{ x1: number; x2: number }>>();
      for (const m of Array.from(svg.matchAll(pillRegex))) {
        const x1 = Number(m[1]);
        const y = m[2];
        const x2 = x1 + Number(m[3]);
        const list = byRow.get(y);
        if (list) list.push({ x1, x2 });
        else byRow.set(y, [{ x1, x2 }]);
      }
      expect(byRow.size).toBeGreaterThan(0);
      byRow.forEach((rects) => {
        rects.sort((a, b) => a.x1 - b.x1);
        for (let i = 1; i < rects.length; i += 1) {
          expect(rects[i].x1 - rects[i - 1].x2).toBeGreaterThanOrEqual(minGap);
        }
      });
    };

    // 1) Compact 12-stop loop -> closed 2-row stadium ring
    const loop12 = buildLoop(12);
    expect(loop12.isLoop).toBe(true);
    const stadiumSvg = buildLineSignageSvg(loop12, { layout: 'poster', theme: 'light' });
    const stadiumRail = stadiumSvg.match(/<path d="(M [^"]+Z)"[^>]*stroke-width="10"/);
    expect(stadiumRail).not.toBeNull();
    expect(stadiumSvg).toContain('内环');
    assertNoPillOverlap(stadiumSvg, 10);

    // 2) Full 30-stop loop (Yamanote scale) -> closed 4-sided rounded-rectangle ring + zero overlap
    const loop30 = buildLoop(30);
    expect(loop30.isLoop).toBe(true);
    expect(loop30.totalStations).toBe(30);
    const stripSvg = buildLineSignageSvg(loop30, { layout: 'strip', theme: 'light' });
    expect(stripSvg).toContain('环线首尾闭环');
    assertNoPillOverlap(stripSvg, 10);

    const ring30Svg = buildLineSignageSvg(loop30, { layout: 'poster', theme: 'dark' });
    expect(ring30Svg).toContain('↺ 环线');
    const widthMatch = ring30Svg.match(/width="(\d+)"/);
    expect(widthMatch).not.toBeNull();
    const svgWidth = Number(widthMatch![1]);
    const railMatch = ring30Svg.match(/<path d="(M [^"]+Z)"[^>]*stroke-width="10"/);
    expect(railMatch).not.toBeNull();
    const arcMatches = Array.from(railMatch![1].matchAll(/A [\d.]+ [\d.]+ 0 0 1 ([\d.]+) [\d.]+/g));
    expect(arcMatches).toHaveLength(4); // 4 rounded corners closing the loop
    arcMatches.forEach((m) => {
      const x = Number(m[1]);
      expect(x).toBeGreaterThanOrEqual(100);
      expect(x).toBeLessThanOrEqual(svgWidth - 100);
    });
    // Side inline pills use 5px hGap; horizontal rows use >= 12px gap
    assertNoPillOverlap(ring30Svg, 4.5);
  });

  test('guarantees zero horizontal transfer pill overlap on dense non-loop serpentine posters', () => {
    const stations: Station[] = Array.from({ length: 24 }, (_, i) => ({
      id: `ns${i}`,
      name: `枢纽站${i + 1}`,
      x: i * 40,
      y: 0
    }));
    const mainLine: Line = {
      id: 'l_main',
      name: '1号线',
      color: '#E60012',
      stationIds: stations.map((s) => s.id),
      sectionIds: stations.slice(0, -1).map((_, i) => `me${i}`)
    };
    const otherLines: Line[] = [
      { id: 'ox1', name: '都营大江户线', color: '#B6007A', stationIds: stations.map((s) => s.id), sectionIds: [] },
      { id: 'ox2', name: 'JR中央线快速', color: '#F15A22', stationIds: stations.map((s) => s.id), sectionIds: [] },
      { id: 'ox3', name: '东武晴空塔线', color: '#0F6DB6', stationIds: stations.map((s) => s.id), sectionIds: [] }
    ];
    const sections: Section[] = stations.slice(0, -1).map((s, i) => ({
      id: `me${i}`,
      lineId: 'l_main',
      startStationId: s.id,
      endStationId: stations[i + 1].id
    }));

    const model = buildLineSignageModel({
      line: mainLine,
      lines: [mainLine, ...otherLines],
      stations,
      sections
    });
    const posterSvg = buildLineSignageSvg(model, { layout: 'poster', theme: 'light' });
    const widthMatch = posterSvg.match(/width="(\d+)"/);
    const svgWidth = Number(widthMatch![1]);
    const railMatch = posterSvg.match(/<path d="(M [^"]+)"[^>]*stroke-width="10"/);
    expect(railMatch).not.toBeNull();
    const arcMatches = Array.from(railMatch![1].matchAll(/A [\d.]+ [\d.]+ 0 0 [01] ([\d.]+) [\d.]+/g));
    expect(arcMatches.length).toBeGreaterThanOrEqual(4);
    arcMatches.forEach((m) => {
      const x = Number(m[1]);
      expect(x).toBeGreaterThanOrEqual(45);
      expect(x).toBeLessThanOrEqual(svgWidth - 45);
    });

    const pillRegex = /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="18" rx="9\.0"/g;
    const byRow = new Map<string, Array<{ x1: number; x2: number }>>();
    for (const m of Array.from(posterSvg.matchAll(pillRegex))) {
      const x1 = Number(m[1]);
      const y = m[2];
      const x2 = x1 + Number(m[3]);
      const list = byRow.get(y);
      if (list) list.push({ x1, x2 });
      else byRow.set(y, [{ x1, x2 }]);
    }
    expect(byRow.size).toBeGreaterThan(0);
    byRow.forEach((rects) => {
      rects.sort((a, b) => a.x1 - b.x1);
      for (let i = 1; i < rects.length; i += 1) {
        expect(rects[i].x1 - rects[i - 1].x2).toBeGreaterThanOrEqual(10);
      }
    });
  });

  test('renders non-solid lineStyle tracks faithfully across strip, poster, loop, and branch layouts', () => {
    const { stations, lines, sections, ginza } = makeSampleNetwork();
    const jrLine: Line = {
      ...ginza,
      name: 'JR山手线',
      color: '#9ACD32',
      lineStyle: 'rail-checkered',
      stationIds: [...ginza.stationIds, 'b1', 'b2'],
      sectionIds: [...ginza.sectionIds, 'eb1', 'eb2']
    };
    const allSections: Section[] = [
      ...sections,
      { id: 'eb1', lineId: 'l_ginza', startStationId: 's4', endStationId: 'b1' },
      { id: 'eb2', lineId: 'l_ginza', startStationId: 'b1', endStationId: 'b2' }
    ];
    const model = buildLineSignageModel({
      line: jrLine,
      lines: [jrLine, ...lines.slice(1)],
      stations,
      sections: allSections
    });

    const stripSvg = buildLineSignageSvg(model, { layout: 'strip', theme: 'light' });
    expect(stripSvg).toContain('国铁 / JR 铁轨');
    expect(stripSvg).toContain('stroke-dasharray="');
    expect(stripSvg).toContain('stroke-linecap="butt"');

    const hsrLine: Line = { ...ginza, name: '广深港高铁', color: '#334155', lineStyle: 'hsr-double' };
    const hsrModel = buildLineSignageModel({ line: hsrLine, lines: [hsrLine, ...lines.slice(1)], stations, sections });
    const posterSvg = buildLineSignageSvg(hsrModel, { layout: 'poster', theme: 'dark', language: 'en-US' });
    expect(posterSvg).toContain('High-Speed Rail');
    expect(posterSvg).toContain('stroke-dasharray="');
    expect(posterSvg).toContain('stroke-linecap="butt"');

    const suburbanLine: Line = { ...ginza, name: '市域机场线', color: '#005BAC', lineStyle: 'suburban-casing' };
    const subModel = buildLineSignageModel({ line: suburbanLine, lines: [suburbanLine], stations, sections });
    const subSvg = buildLineSignageSvg(subModel, { layout: 'strip', theme: 'light' });
    expect(subSvg).toContain('城际 / 市域双轨');
    expect(subSvg).toContain('stroke="#ffffff"');
  });

  test('renders bilingual subNames (respecting showSubNames) and mixed under-construction / planned spans', () => {
    const stations: Station[] = [
      { id: 'a', name: '天府广场', subName: 'Tianfu Square', x: 0, y: 0 },
      { id: 'b', name: '金融城', subName: 'Financial City', x: 120, y: 0 },
      { id: 'c', name: '科学城南', subName: 'Science City South', x: 240, y: 0 },
      { id: 'd', name: '未来机场', subName: 'Future Airport', x: 360, y: 0 }
    ];
    const line: Line = {
      id: 'l1',
      name: '1号线',
      color: '#1D4ED8',
      stationIds: ['a', 'b', 'c', 'd'],
      sectionIds: ['s1', 's2', 's3']
    };
    const sections: Section[] = [
      { id: 's1', lineId: 'l1', startStationId: 'a', endStationId: 'b' },
      { id: 's2', lineId: 'l1', startStationId: 'b', endStationId: 'c', status: 'under-construction' },
      { id: 's3', lineId: 'l1', startStationId: 'c', endStationId: 'd', status: 'planned' }
    ];

    const model = buildLineSignageModel({ line, lines: [line], stations, sections });
    expect(model.subNameCount).toBe(4);
    expect(model.hasUnderConstruction).toBe(true);
    expect(model.hasPlanned).toBe(true);
    expect(model.trunkEdgeStatuses).toEqual(['solid', 'under-construction', 'planned-dashed']);
    expect(model.trunk[2].buildStatus).toBe('under-construction');
    expect(model.trunk[3].buildStatus).toBe('planned');

    const stripWithSub = buildLineSignageSvg(model, { layout: 'strip', theme: 'light', showSubNames: true });
    expect(stripWithSub).toContain('Tianfu Square');
    expect(stripWithSub).toContain('Future Airport');
    expect(stripWithSub).toContain('含在建段');
    expect(stripWithSub).toContain('含规划段');
    expect(stripWithSub).toContain('stroke-dasharray="4.6 2.4"');
    expect(stripWithSub).toContain('stroke-dasharray="3.4 2.6"');

    const stripWithoutSub = buildLineSignageSvg(model, { layout: 'strip', theme: 'dark', showSubNames: false });
    expect(stripWithoutSub).toContain('天府广场');
    expect(stripWithoutSub).not.toContain('Tianfu Square');

    const posterSvg = buildLineSignageSvg(model, { layout: 'poster', theme: 'light', showSubNames: true });
    expect(posterSvg).toContain('Science City South');
    expect(posterSvg).toContain('含在建段');
  });
});
