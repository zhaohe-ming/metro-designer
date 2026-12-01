import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import Canvas from './Canvas';
import { DEFAULT_MAP_SETTINGS } from '../types';

let mockGroupProps: any[] = [];
let mockReadyDocument: string | null = null;
let mockError = '';
let mockZoom = 12;
const mockProject = jest.fn(([lng, lat]: number[]) => ({ x: (lng - 117) * 1000, y: (39.5 - lat) * 1000 }));
const mockUnproject = jest.fn(({ x, y }: { x: number; y: number }) => ({
  lng: Number((117 + x / 1000).toFixed(6)),
  lat: Number((39.5 - y / 1000).toFixed(6))
}));
jest.mock('../lib/useAmapViewport', () => ({ useAmapViewport: (options: any) => ({
  mapRef: { current: { lngLatToContainer: mockProject, containerToLngLat: mockUnproject, getZoom: () => mockZoom } },
  ready: options.documentKey === mockReadyDocument, error: mockError, renderTick: 0
}) }));
jest.mock('../lib/useElasticToolbar', () => ({ useElasticToolbar: () => require('react').useRef(null) }));
jest.mock('konva', () => ({ hitOnDragEnabled: false }));
jest.mock('./DraggableModal', () => ({open,children,title}:any) => open?require('react').createElement('section',{'data-modal':title},children):null);
jest.mock('./MobileViewControls', () => () => null);
jest.mock('./CanvasStartPrompt', () => () => null);
jest.mock('antd', () => {
  const React = require('react');
  const pass = ({ children }: any) => React.createElement('div', null, children);
  const Input = Object.assign(pass, { TextArea: pass });
  return { Input, Button: pass, message: {}, ColorPicker: pass, Select: pass, Dropdown: pass, Tooltip: pass, Spin: pass, Slider: pass };
});
jest.mock('react-konva', () => {
  const React = require('react');
  const node = (kind: string) => React.forwardRef((props:any, _ref:any) => {if(kind==='group')mockGroupProps.push(props);return React.createElement('div', { 'data-node': kind }, props.children);});
  const Stage = React.forwardRef(({ children, style }: any, ref: any) => {
    React.useImperativeHandle(ref, () => ({ scale() {}, position() {}, batchDraw() {}, find: () => [],
      x: () => 0, y: () => 0, scaleX: () => 1, scaleY: () => 1 }));
    return React.createElement('div', { 'data-testid': 'stage', style }, children);
  });
  return { Stage, Layer: node('layer'), Circle: node('circle'), Text: node('text'), Group: node('group'),
    Line: node('line'), Rect: node('rect'), Arc: node('arc'), Path: node('path'), Image: node('image'), Shape: node('shape') };
});
const stations = Array.from({ length: 1000 }, (_, index) => ({ id: String(index), name: `站点${index}`,
  x: 9000 + index, y: 9000 + index, lng: 117 + index % 40 * 0.005, lat: 39 + Math.floor(index / 40) * 0.005 }));
const line = { id: 'l', name: '一号线', color: '#ef4444', stationIds: stations.map(station => station.id), sectionIds: [] };
const settings = { ...DEFAULT_MAP_SETTINGS, labelDensity: 'key' as const, showLineNameLabels: false,
  baseMap: { mode: 'amap' as const, amap: { center: [117.1, 39.1] as [number, number], zoom: 12, style: 'normal' as const } } };
let host: HTMLDivElement; let root: Root;
const render = (documentKey: string, extra: any = {}) => act(() => root.render(<Canvas currentLineId="l" lines={[line]}
  stations={stations} sections={[]} mapSettings={settings} documentKey={documentKey} {...extra} {...({} as any)} />));
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  mockGroupProps=[];mockReadyDocument = null; mockError = ''; mockZoom = 12;
  mockProject.mockImplementation(([lng, lat]: number[]) => ({ x: (lng - 117) * 1000, y: (39.5 - lat) * 1000 }));
  mockUnproject.mockImplementation(({ x, y }: { x: number; y: number }) => ({
    lng: Number((117 + x / 1000).toFixed(6)),
    lat: Number((39.5 - y / 1000).toFixed(6))
  }));
  window.matchMedia = jest.fn().mockImplementation(() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as any;
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

test('1000 站加载期间没有坐标投影、旧图形或标签绘制', () => {
  render('a');
  expect(host.querySelector('[role="status"]')?.textContent).toContain('正在加载地图与线网');
  expect(host.querySelectorAll('[data-node="circle"], [data-node="line"], [data-node="text"]')).toHaveLength(0);
  expect(mockProject).not.toHaveBeenCalled();
  expect((host.querySelector('[data-testid="stage"]') as HTMLElement).style.visibility).toBe('hidden');
  mockReadyDocument = 'a'; render('a');
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(host.querySelectorAll('[data-node="circle"]').length).toBeGreaterThanOrEqual(1000);
  expect(mockProject).toHaveBeenCalled();
});
test('切换存档的首帧不显示上一张地图的图形和标签', () => {
  mockReadyDocument = 'a'; render('a'); const calls = mockProject.mock.calls.length;
  render('b');
  expect(host.querySelectorAll('[data-node="circle"], [data-node="text"]')).toHaveLength(0);
  expect(mockProject.mock.calls.length).toBe(calls);
  mockReadyDocument = 'b'; render('b');
  expect(host.querySelectorAll('[data-node="circle"]').length).toBeGreaterThanOrEqual(1000);
});
test('底图失败及云端文档未返回时保持清晰加载态', () => {
  mockError = '测试底图错误'; render('a');
  expect(host.querySelector('[role="status"]')?.textContent).toBe('测试底图错误');
  expect(mockProject).not.toHaveBeenCalled();
  mockError = ''; mockReadyDocument = 'a'; render('a', { isDocumentLoading: true });
  expect(host.querySelector('[role="status"]')).not.toBeNull();
  expect(mockProject).not.toHaveBeenCalled();
});

test('公开预览保留导航与站点信息，同时关闭拖动编辑和保存标注', () => {
  const onUpdateStation=jest.fn();mockReadyDocument='public';
  render('public',{readOnly:true,stations:stations.slice(0,3),lines:[{...line,stationIds:['0','1','2']}],onUpdateStation});
  expect(host.querySelector('[data-active-tool]')?.getAttribute('data-active-tool')).toBe('pan');
  const station=mockGroupProps.find(props=>props.id==='0');expect(station).toBeDefined();expect(station.draggable).toBe(false);
  act(()=>station.onClick({evt:{button:0}}));
  expect(host.querySelector('[data-modal="站点信息"]')?.textContent).toContain('站点0');
  expect(host.querySelector('[data-modal="站点信息"]')?.textContent).toContain('暂无公开标注');
  expect(host.textContent).not.toContain('保存标注');expect(onUpdateStation).not.toHaveBeenCalled();
});


test('纯画布或轻城市线网切入地理底图后自动绑定经纬度，且轻城市编辑底图按钮可点击切换造景栏', () => {
  mockReadyDocument = 'convert';
  const plainStations = [
    { id: 's1', name: '起点', x: 320, y: 260 },
    { id: 's2', name: '终点', x: 560, y: 340 }
  ];
  const plainSections = [
    { id: 'sec1', lineId: 'l', startStationId: 's1', endStationId: 's2', waypoints: [{ x: 440, y: 280 }] }
  ];
  let capturedGraph: any = null;
  const onApplyGraphTransaction = jest.fn((updater: any) => {
    capturedGraph = updater({
      lines: [{ ...line, stationIds: ['s1', 's2'], sectionIds: ['sec1'] }],
      stations: plainStations,
      sections: plainSections
    });
  });

  render('convert', {
    stations: plainStations,
    sections: plainSections,
    lines: [{ ...line, stationIds: ['s1', 's2'], sectionIds: ['sec1'] }],
    onApplyGraphTransaction
  });

  expect(onApplyGraphTransaction).toHaveBeenCalled();
  expect(typeof capturedGraph.stations[0].lng).toBe('number');
  expect(typeof capturedGraph.stations[0].lat).toBe('number');
  expect(typeof capturedGraph.sections[0].waypoints[0].lng).toBe('number');
  expect(typeof capturedGraph.sections[0].waypoints[0].lat).toBe('number');

  act(() => {
    root.render(
      <Canvas
        currentLineId="l"
        lines={[{ ...line, stationIds: ['s1', 's2'], sectionIds: ['sec1'] }]}
        stations={plainStations as any}
        sections={plainSections as any}
        mapSettings={{
          ...DEFAULT_MAP_SETTINGS,
          baseMap: {
            mode: 'light-city',
            lightCity: {
              theme: 'paper-grey',
              archetype: 'river',
              seed: 100,
              opacity: 1,
              layerVisibility: { zones: true, water: true, roads: true, labels: true },
              features: []
            }
          }
        }}
        documentKey="lc"
        onAddStation={() => {}}
        onUpdateStation={() => {}}
        onAddStationToLine={() => {}}
        onRenameStation={() => {}}
        onDeleteSection={() => {}}
        onReorderStations={() => {}}
        onDeleteStation={() => {}}
      />
    );
  });

  const editBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('编辑底图'));
  expect(editBtn).toBeDefined();
  act(() => {
    editBtn!.click();
  });
  expect(host.textContent).not.toContain('编辑底图');
  expect(host.textContent).toContain('塑形');
  expect(host.textContent).toContain('完成造景');
});

test('地理底图缩远态切换至纯画布时自动径向舒展站间距，避免世界坐标挤成一团', () => {
  mockReadyDocument = 'stretch';
  mockZoom = 10.0; // 远低于参考缩放级 11.8，此时屏幕相邻站仅相距 22px
  const crampedGeoStations = [
    { id: 's1', name: '甲站', x: 500, y: 400, lng: 117.5, lat: 39.1 },
    { id: 's2', name: '乙站', x: 522, y: 400, lng: 117.522, lat: 39.1 }
  ];
  const crampedSections = [{ id: 'sec1', lineId: 'l', startStationId: 's1', endStationId: 's2' }];
  let switchedGraph: any = null;
  const onApplyGraphTransaction = jest.fn((updater: any) => {
    switchedGraph = updater({
      lines: [{ ...line, stationIds: ['s1', 's2'], sectionIds: ['sec1'] }],
      stations: crampedGeoStations,
      sections: crampedSections
    });
  });

  render('stretch', {
    stations: crampedGeoStations,
    sections: crampedSections,
    lines: [{ ...line, stationIds: ['s1', 's2'], sectionIds: ['sec1'] }],
    onApplyGraphTransaction
  });

  act(() => {
    root.render(
      <Canvas
        currentLineId="l"
        lines={[{ ...line, stationIds: ['s1', 's2'], sectionIds: ['sec1'] }]}
        stations={crampedGeoStations as any}
        sections={crampedSections as any}
        mapSettings={{
          ...DEFAULT_MAP_SETTINGS,
          baseMap: { mode: 'plain' }
        }}
        documentKey="stretch"
        onApplyGraphTransaction={onApplyGraphTransaction}
        onAddStation={() => {}}
        onUpdateStation={() => {}}
        onAddStationToLine={() => {}}
        onRenameStation={() => {}}
        onDeleteSection={() => {}}
        onReorderStations={() => {}}
        onDeleteStation={() => {}}
      />
    );
  });

  expect(switchedGraph).not.toBeNull();
  const [outA, outB] = switchedGraph.stations;
  const stretchedWorldDist = Math.hypot(outB.x - outA.x, outB.y - outA.y);
  expect(stretchedWorldDist).toBeGreaterThanOrEqual(75);
  expect(outA.lng).toBeUndefined();
  expect(outB.lng).toBeUndefined();
});

test('从地理底图存档切换打开轻城市或纯画布存档（documentKey 变更）时绝不误触拉伸，站点与途经点纹丝不动', () => {
  mockReadyDocument = 'doc_amap';
  mockZoom = 9.5; // 缩得很远，若误触拉伸会放大约 4.9 倍
  const onApplyGraphTransaction = jest.fn();

  render('doc_amap', {
    stations: [{ id: 'g1', name: '地理站', x: 400, y: 300, lng: 117.4, lat: 39.2 }],
    sections: [],
    lines: [{ ...line, stationIds: ['g1'], sectionIds: [] }],
    onApplyGraphTransaction
  });
  onApplyGraphTransaction.mockClear();

  const lightCityStations = [
    { id: 'lc_s1', name: '江北站', x: 300, y: 260 },
    { id: 'lc_s2', name: '江南站', x: 520, y: 420 }
  ];
  const lightCitySections = [
    {
      id: 'lc_sec1',
      lineId: 'l',
      startStationId: 'lc_s1',
      endStationId: 'lc_s2',
      waypoints: [{ x: 410, y: 340, radius: 18 }]
    }
  ];

  act(() => {
    root.render(
      <Canvas
        currentLineId="l"
        lines={[{ ...line, stationIds: ['lc_s1', 'lc_s2'], sectionIds: ['lc_sec1'] }]}
        stations={lightCityStations as any}
        sections={lightCitySections as any}
        mapSettings={{
          ...DEFAULT_MAP_SETTINGS,
          baseMap: {
            mode: 'light-city',
            lightCity: {
              theme: 'paper-grey',
              archetype: 'river',
              seed: 2026,
              opacity: 1,
              layerVisibility: { zones: true, water: true, roads: true, labels: true },
              features: []
            }
          }
        }}
        documentKey="doc_light_city"
        onApplyGraphTransaction={onApplyGraphTransaction}
        onAddStation={() => {}}
        onUpdateStation={() => {}}
        onAddStationToLine={() => {}}
        onRenameStation={() => {}}
        onDeleteSection={() => {}}
        onReorderStations={() => {}}
        onDeleteStation={() => {}}
      />
    );
  });

  // 打开另一份轻城市存档时，绝不能触发地理->画布坐标变换写回！
  expect(onApplyGraphTransaction).not.toHaveBeenCalled();
});

test('大线网在纯画布放大局部时启用视口裁剪，显著减少挂载的 Konva 站点与区间节点', () => {
  // 300 座横向分布跨度 30,000px 的站点（0..29900），在默认 960x640 视口下仅小部分落在可视区+缓冲区内
  const wideStations = Array.from({ length: 300 }, (_, i) => ({
    id: `w_${i}`,
    name: `远景站${i}`,
    x: i * 100,
    y: 300
  }));
  const wideSections = Array.from({ length: 299 }, (_, i) => ({
    id: `ws_${i}`,
    lineId: 'l_wide',
    startStationId: `w_${i}`,
    endStationId: `w_${i + 1}`,
    waypoints: []
  }));
  const wideLine = {
    id: 'l_wide',
    name: '超长测试干线',
    color: '#2563eb',
    stationIds: wideStations.map((s) => s.id),
    sectionIds: wideSections.map((s) => s.id)
  };

  act(() => {
    root.render(
      <Canvas
        currentLineId="l_wide"
        lines={[wideLine]}
        stations={wideStations as any}
        sections={wideSections as any}
        mapSettings={{
          ...DEFAULT_MAP_SETTINGS,
          showLineNameLabels: false,
          baseMap: { mode: 'plain' }
        }}
        initialViewport={{ scale: 1, x: 0, y: 0 }}
        documentKey="doc_cull_test"
        onAddStation={() => {}}
        onUpdateStation={() => {}}
        onAddStationToLine={() => {}}
        onRenameStation={() => {}}
        onDeleteSection={() => {}}
        onReorderStations={() => {}}
        onDeleteStation={() => {}}
      />
    );
  });

  const mountedCircles = host.querySelectorAll('[data-node="circle"]').length;
  // 300 站应被视口裁剪到 10..60 座左右，远低于全量 300 站
  expect(mountedCircles).toBeGreaterThan(5);
  expect(mountedCircles).toBeLessThan(80);
});
