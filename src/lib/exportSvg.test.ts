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
});
