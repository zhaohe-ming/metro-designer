import { buildMetroSvg } from './exportSvg';
import { DEFAULT_MAP_SETTINGS } from '../types';

describe('buildMetroSvg', () => {
  it('exports valid standalone SVG with parallel tracks, custom arcs, and escaped station labels', () => {
    const svg = buildMetroSvg({
      lines: [
        { id: 'l1', name: '1号线', color: '#e11d48', stationIds: ['s1', 's2'], sectionIds: ['sec1'] },
        { id: 'l2', name: '2号线', color: '#2563eb', stationIds: ['s2', 's1'], sectionIds: ['sec2'] }
      ],
      stations: [
        { id: 's1', name: '人民广场 & 枢纽', x: 100, y: 100 },
        { id: 's2', name: '陆家嘴', x: 300, y: 100 }
      ],
      sections: [
        { id: 'sec1', lineId: 'l1', startStationId: 's1', endStationId: 's2', waypoints: [{ x: 200, y: 60, mode: 'arc' }] },
        { id: 'sec2', lineId: 'l2', startStationId: 's2', endStationId: 's1' }
      ],
      mapSettings: DEFAULT_MAP_SETTINGS
    });

    expect(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('人民广场 &amp; 枢纽');
    expect(svg).toContain('#e11d48');
    expect(svg).toContain('#2563eb');
  });

  it('omits station circles and labels for invisible track junction nodes while keeping continuous paths', () => {
    const svg = buildMetroSvg({
      lines: [
        {
          id: 'cap',
          name: '首都机场线',
          color: '#A192B2',
          stationIds: ['syq', 'j1', 't3', 't2'],
          sectionIds: ['e1', 'e2', 'e3', 'e4']
        }
      ],
      stations: [
        { id: 'syq', name: '三元桥', x: 0, y: 0 },
        { id: 'j1', name: '机场高速分岔点', kind: 'junction', labelPosition: 'hidden', x: 120, y: 0 },
        { id: 't3', name: '3号航站楼', x: 220, y: 40 },
        { id: 't2', name: '2号航站楼', x: 200, y: -50 }
      ],
      sections: [
        { id: 'e1', lineId: 'cap', startStationId: 'syq', endStationId: 'j1' },
        { id: 'e2', lineId: 'cap', startStationId: 'j1', endStationId: 't3' },
        { id: 'e3', lineId: 'cap', startStationId: 't3', endStationId: 't2' },
        { id: 'e4', lineId: 'cap', startStationId: 't2', endStationId: 'j1' }
      ],
      mapSettings: DEFAULT_MAP_SETTINGS
    });

    // 4 条区间路径完整保留，但仅渲染 3 座真实车站的圆点与站名，不含分岔点名字
    expect(svg).toContain('三元桥');
    expect(svg).toContain('3号航站楼');
    expect(svg).toContain('2号航站楼');
    expect(svg).not.toContain('机场高速分岔点');
    const circles = svg.match(/<circle /g) || [];
    expect(circles).toHaveLength(3);
  });

  it('exports checkered National Rail tracks and Tokyo/London/MTR distinct station and interchange geometry', () => {
    const baseInput = {
      lines: [
        { id: 'jr', name: '京广线', color: '#1f2937', lineStyle: 'rail-checkered' as const, stationIds: ['a', 'b'], sectionIds: ['s1'] },
        { id: 'm1', name: '1号线', color: '#e11d48', stationIds: ['b', 'c'], sectionIds: ['s2'] }
      ],
      stations: [
        { id: 'a', name: '北京西', x: 0, y: 0 },
        { id: 'b', name: '换乘枢纽', x: 140, y: 0 },
        { id: 'c', name: '东站', x: 140, y: 140 }
      ],
      sections: [
        { id: 's1', lineId: 'jr', startStationId: 'a', endStationId: 'b' },
        { id: 's2', lineId: 'm1', startStationId: 'b', endStationId: 'c' }
      ]
    };

    const tokyoSvg = buildMetroSvg({
      ...baseInput,
      mapSettings: { ...DEFAULT_MAP_SETTINGS, cityStyle: 'tokyo' }
    });
    // Checkered rail track emits dashed top pass with line color + white bed + Tokyo bridge casing
    expect(tokyoSvg).toContain('stroke-dasharray=');
    expect(tokyoSvg).toContain('stroke-linecap="butt"');
    expect(tokyoSvg).toContain('stroke="#1f2937"');
    expect(tokyoSvg).toContain('stroke="#ffffff"');

    const londonSvg = buildMetroSvg({
      ...baseInput,
      mapSettings: { ...DEFAULT_MAP_SETTINGS, cityStyle: 'london' }
    });
    // London Beck emits perpendicular <line> ticks for normal stations
    expect(londonSvg).toContain('<line x1="0" y1="0"');

    const mtrSvg = buildMetroSvg({
      ...baseInput,
      mapSettings: { ...DEFAULT_MAP_SETTINGS, cityStyle: 'mtr' }
    });
    // MTR renders solid line-colored pill badge (no border stroke on pill)
    expect(mtrSvg).toContain('fill="#1f2937"');
    expect(mtrSvg).toContain('fill="#e11d48"');
  });

  it('exports out-of-station transfer dashed links and auto-generated legend card when enabled', () => {
    const svg = buildMetroSvg({
      lines: [
        { id: 'l1', name: '1号线', color: '#e11d48', stationIds: ['a', 'b'], sectionIds: ['s1'] },
        { id: 'l2', name: '3号线', color: '#f59e0b', stationIds: ['c', 'd'], sectionIds: ['s2'] }
      ],
      stations: [
        { id: 'a', name: '西门', x: 0, y: 0 },
        { id: 'b', name: '北站A', x: 140, y: 0 },
        { id: 'c', name: '北站B', x: 185, y: 36 },
        { id: 'd', name: '东门', x: 320, y: 36 }
      ],
      sections: [
        { id: 's1', lineId: 'l1', startStationId: 'a', endStationId: 'b' },
        { id: 's2', lineId: 'l2', startStationId: 'c', endStationId: 'd' }
      ],
      mapName: '测试城市地铁',
      mapSettings: {
        ...DEFAULT_MAP_SETTINGS,
        transferLinks: [{ id: 'tl_1', fromStationId: 'b', toStationId: 'c', label: '出站换乘' }],
        legend: {
          visible: true,
          position: 'top-right',
          showStats: true,
          showSymbols: true,
          layout: 'auto',
          includeInExport: true
        }
      }
    });

    expect(svg).toContain('data-transfer-link="tl_1"');
    expect(svg).toContain('stroke-dasharray="5.5 4.5"');
    expect(svg).toContain('出站换乘');
    expect(svg).toContain('id="transitcanvas-legend"');
    expect(svg).toContain('测试城市地铁');
    expect(svg).toContain('站外换乘');

    // 当 includeInExport 为 false 时，导出 SVG 不含图例节点但仍保留站外换乘虚线
    const svgWithoutLegend = buildMetroSvg({
      lines: [{ id: 'l1', name: '1号线', color: '#e11d48', stationIds: ['a', 'b'], sectionIds: ['s1'] }],
      stations: [
        { id: 'a', name: '西门', x: 0, y: 0 },
        { id: 'b', name: '北站A', x: 140, y: 0 }
      ],
      sections: [{ id: 's1', lineId: 'l1', startStationId: 'a', endStationId: 'b' }],
      mapSettings: {
        ...DEFAULT_MAP_SETTINGS,
        legend: {
          visible: true,
          position: 'top-right',
          showStats: true,
          showSymbols: true,
          layout: 'auto',
          includeInExport: false
        }
      }
    });
    expect(svgWithoutLegend).not.toContain('id="transitcanvas-legend"');
  });

  it('exports section-level under-construction/planned dashed tracks, pending station rings, and bilingual station sub-names', () => {
    const baseInput = {
      lines: [
        { id: 'l1', name: '1号线', color: '#e11d48', stationIds: ['a', 'b', 'c'], sectionIds: ['s1', 's2'] }
      ],
      stations: [
        { id: 'a', name: '天府广场', subName: 'Tianfu Square', x: 0, y: 0 },
        { id: 'b', name: '东站延伸', subName: 'East Extension', x: 160, y: 0 },
        { id: 'c', name: '未来新城', subName: 'Future City', x: 320, y: 0 }
      ],
      sections: [
        { id: 's1', lineId: 'l1', startStationId: 'a', endStationId: 'b', status: 'under-construction' as const },
        { id: 's2', lineId: 'l1', startStationId: 'b', endStationId: 'c', status: 'planned' as const }
      ]
    };

    const svgShown = buildMetroSvg({
      ...baseInput,
      mapSettings: {
        ...DEFAULT_MAP_SETTINGS,
        legend: { visible: true, position: 'top-right', showStats: true, showSymbols: true, layout: 'auto', includeInExport: true }
      }
    });
    expect(svgShown).toContain('Tianfu Square');
    expect(svgShown).toContain('Future City');
    expect(svgShown).toContain('stroke-dasharray="2.6 2"'); // pending hollow station ring
    expect(svgShown).toContain('在建中');
    expect(svgShown).toContain('规划中');

    const svgHiddenSub = buildMetroSvg({
      ...baseInput,
      mapSettings: { ...DEFAULT_MAP_SETTINGS, showStationSubNames: false }
    });
    expect(svgHiddenSub).toContain('天府广场');
    expect(svgHiddenSub).not.toContain('Tianfu Square');
  });
});
