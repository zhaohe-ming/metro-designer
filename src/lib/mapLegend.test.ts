import { DEFAULT_MAP_SETTINGS, Line, MapSettings, Station } from '../types';
import {
  buildMapLegendSvg,
  computeMapLegendGeometry,
  computeMapLegendModel,
  resolveLegendColumns
} from './mapLegend';

describe('mapLegend engine', () => {
  const sampleLines: Line[] = [
    { id: 'l1', name: '1号线', color: '#e11d48', stationIds: ['s1', 's2', 's3'], sectionIds: [] },
    { id: 'l2', name: '2号线', color: '#2563eb', lineStyle: 'planned-dashed', stationIds: ['s2', 's4'], sectionIds: [] },
    { id: 'l3', name: '市域铁路', color: '#0d9488', lineStyle: 'rail-checkered', stationIds: ['s5', 's6'], sectionIds: [] }
  ];

  const sampleStations: Station[] = [
    { id: 's1', name: '机场北', x: 0, y: 0, badges: ['airport'] },
    { id: 's2', name: '城市中心', x: 100, y: 0 },
    { id: 's3', name: '火车东站', x: 200, y: 0, badges: ['rail'] },
    { id: 's4', name: '南广场', x: 100, y: 120 },
    { id: 's5', name: '城际东站', x: 230, y: 40 },
    { id: 's6', name: '滨海新城', x: 360, y: 40 },
    { id: 'j1', name: '分岔点', kind: 'junction', x: 50, y: 0 }
  ];

  it('auto-computes stats, excludes junctions, detects interchanges, transfer links, planned lines, and active badges', () => {
    const mapSettings: MapSettings = {
      ...DEFAULT_MAP_SETTINGS,
      legend: {
        visible: true,
        position: 'top-right',
        showStats: true,
        showSymbols: true,
        layout: 'auto',
        includeInExport: true
      },
      transferLinks: [{ id: 'tl_1', fromStationId: 's3', toStationId: 's5', label: '步行 3 分钟' }]
    };

    const model = computeMapLegendModel({
      lines: sampleLines,
      stations: sampleStations,
      mapSettings,
      mapName: '滨海轨道交通'
    });

    expect(model.title).toBe('滨海轨道交通');
    expect(model.stats).toEqual({
      lineCount: 3,
      stationCount: 6,
      interchangeCount: 1,
      transferLinkCount: 1
    });
    expect(model.subtitle).toContain('3 条线路');
    expect(model.subtitle).toContain('6 座车站');
    expect(model.subtitle).toContain('1 座换乘站');
    expect(model.subtitle).toContain('1 处站外换乘');
    expect(model.symbols.map((s) => s.kind)).toEqual([
      'station',
      'interchange',
      'out-of-station-transfer',
      'planned'
    ]);
    expect(model.badges).toEqual(['airport', 'rail']);
  });

  it('chooses responsive column counts by layout mode and line count', () => {
    expect(resolveLegendColumns(4, 'auto')).toBe(1);
    expect(resolveLegendColumns(8, 'auto')).toBe(2);
    expect(resolveLegendColumns(16, 'auto')).toBe(3);
    expect(resolveLegendColumns(4, 'compact')).toBe(2);
    expect(resolveLegendColumns(12, 'compact')).toBe(3);
    expect(resolveLegendColumns(8, 'expanded')).toBe(1);
    expect(resolveLegendColumns(12, 'expanded')).toBe(2);
  });

  it('anchors card cleanly inside all 4 corners and exports standalone SVG legend', () => {
    const mapSettings: MapSettings = {
      ...DEFAULT_MAP_SETTINGS,
      canvasTheme: 'dark',
      legend: {
        visible: true,
        position: 'bottom-left',
        title: '自定义图例标题',
        showStats: true,
        showSymbols: true,
        layout: 'auto',
        includeInExport: true
      },
      transferLinks: [{ id: 'tl_1', fromStationId: 's3', toStationId: 's5' }]
    };

    const model = computeMapLegendModel({
      lines: sampleLines,
      stations: sampleStations,
      mapSettings
    });
    const viewport = { viewX: -100, viewY: -50, viewW: 1600, viewH: 1000 };
    const geom = computeMapLegendGeometry(model, viewport);

    expect(geom.x).toBeGreaterThanOrEqual(viewport.viewX);
    expect(geom.y + geom.height * geom.scale).toBeLessThanOrEqual(viewport.viewY + viewport.viewH);

    const svg = buildMapLegendSvg(model, mapSettings, viewport);
    expect(svg).toContain('id="transitcanvas-legend"');
    expect(svg).toContain('自定义图例标题');
    expect(svg).toContain('1号线');
    expect(svg).toContain('市域铁路');
    expect(svg).toContain('站外换乘');
    expect(svg).toContain('机场');
    expect(svg).toContain('火车 / 高铁');

    const statusModel = computeMapLegendModel({
      lines: [{ id: 'l1', name: '1号线', color: '#e11d48', stationIds: ['s1', 's2', 's3'], sectionIds: ['e1', 'e2'] }],
      stations: sampleStations.slice(0, 3),
      sections: [
        { id: 'e1', lineId: 'l1', startStationId: 's1', endStationId: 's2', status: 'under-construction' },
        { id: 'e2', lineId: 'l1', startStationId: 's2', endStationId: 's3', status: 'planned' }
      ],
      mapSettings
    });
    expect(statusModel.symbols.map((s) => s.kind)).toContain('under-construction');
    expect(statusModel.symbols.map((s) => s.kind)).toContain('planned');
    const statusSvg = buildMapLegendSvg(statusModel, mapSettings, viewport);
    expect(statusSvg).toContain('在建中');
    expect(statusSvg).toContain('规划中');
  });
});
