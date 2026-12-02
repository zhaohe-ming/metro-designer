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

  test('detects Y-branch spurs and renders both strip and serpentine poster layouts cleanly', () => {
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
    expect(stripSvg).toContain('支线（自神田分岔）');
    expect(stripSvg).toContain('支线终');

    const posterSvg = buildLineSignageSvg(model, { layout: 'poster', theme: 'light' });
    expect(posterSvg).toContain('支线 · 自「神田」分岔');
    expect(posterSvg).toContain('支线终');
  });

  test('handles loop lines and long 28-station lines in serpentine poster mode', () => {
    const loopStations: Station[] = Array.from({ length: 28 }, (_, i) => ({
      id: `ls${i}`,
      name: `环站${i + 1}`,
      x: i * 50,
      y: 0
    }));
    const loopLine: Line = {
      id: 'l_loop',
      name: '2号线',
      color: '#004B87',
      stationIds: loopStations.map((s) => s.id),
      sectionIds: loopStations.map((_, i) => `le${i}`)
    };
    const loopSections: Section[] = loopStations.map((s, i) => ({
      id: `le${i}`,
      lineId: 'l_loop',
      startStationId: s.id,
      endStationId: loopStations[(i + 1) % loopStations.length].id
    }));

    const model = buildLineSignageModel({
      line: loopLine,
      lines: [loopLine],
      stations: loopStations,
      sections: loopSections
    });

    expect(model.isLoop).toBe(true);
    expect(model.totalStations).toBe(28);

    const stripSvg = buildLineSignageSvg(model, { layout: 'strip', theme: 'light' });
    expect(stripSvg).toContain('环线首尾闭环');

    const posterSvg = buildLineSignageSvg(model, { layout: 'poster', theme: 'dark' });
    expect(posterSvg).toContain('↺ 环线');
    // Multi-row serpentine uses rounded U-turn arcs safely inset from both left & right borders
    const widthMatch = posterSvg.match(/width="(\d+)"/);
    expect(widthMatch).not.toBeNull();
    const svgWidth = Number(widthMatch![1]);
    const railMatch = posterSvg.match(/<path d="(M [^"]+)"[^>]*stroke-width="10"/);
    expect(railMatch).not.toBeNull();
    const arcMatches = Array.from(railMatch![1].matchAll(/A [\d.]+ [\d.]+ 0 0 [01] ([\d.]+) [\d.]+/g));
    expect(arcMatches.length).toBeGreaterThanOrEqual(4); // right U-turn + left U-turn on 3-row poster
    arcMatches.forEach((m) => {
      const x = Number(m[1]);
      expect(x).toBeGreaterThanOrEqual(45);
      expect(x).toBeLessThanOrEqual(svgWidth - 45);
    });
  });
});
