import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import ProWorkspace from './ProWorkspace';
import { DEFAULT_MAP_SETTINGS, Line, Section, Station } from '../types';

jest.mock('./ProCanvasOverlay', () => () => null);

const STATIONS: Station[] = [
  { id: 's1', name: 'Central', x: 0, y: 0 },
  { id: 's2', name: 'Midtown', x: 120, y: 0 },
  { id: 's3', name: 'Harbor', x: 240, y: 0 }
];

const LINES: Line[] = [
  { id: 'l1', name: 'Line 1', color: '#2563eb', stationIds: ['s1', 's2', 's3'], sectionIds: ['e1', 'e2'] }
];

const SECTIONS: Section[] = [
  { id: 'e1', lineId: 'l1', startStationId: 's1', endStationId: 's2' },
  { id: 'e2', lineId: 'l1', startStationId: 's2', endStationId: 's3' }
];

describe('ProWorkspace i18n and unified Select controls', () => {
  let host: HTMLDivElement;
  let siderHost: HTMLDivElement;
  let stageHost: HTMLDivElement;
  let dockHost: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    window.matchMedia = jest.fn().mockImplementation(() => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {}
    }));
    (global as any).ResizeObserver = class {
      observe() {}
      disconnect() {}
      unobserve() {}
    };
    host = document.createElement('div');
    siderHost = document.createElement('div');
    stageHost = document.createElement('div');
    dockHost = document.createElement('div');
    host.appendChild(siderHost);
    host.appendChild(stageHost);
    host.appendChild(dockHost);
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
  });

  test('renders English labels and Ant Design Select dropdowns with zero native <select> elements', () => {
    act(() => {
      root.render(
        <ProWorkspace
          lines={LINES}
          stations={STATIONS}
          sections={SECTIONS}
          mapSettings={DEFAULT_MAP_SETTINGS}
          mapDisplayName="Metro"
          language="en-US"
          initialProOps={null}
          isMobileCompact={false}
          siderHost={siderHost}
          stageHost={stageHost}
          dockHost={dockHost}
          onProOpsChange={jest.fn()}
          onExitProMode={jest.fn()}
          onBindCanvasBridge={jest.fn()}
          onBindUndoBridge={jest.fn()}
        />
      );
    });

    expect(siderHost.textContent).toContain('Pro Ops');
    expect(siderHost.textContent).toContain('Back to Studio');
    expect(siderHost.textContent).toContain('New Service Pattern');
    expect(siderHost.textContent).toContain('+ All-Stop Local');
    expect(dockHost.textContent).toContain('Service Map');
    expect(dockHost.textContent).toContain('Timetable');

    // No raw native <select> elements anywhere in Pro Ops
    expect(host.querySelectorAll('select')).toHaveLength(0);
    // Unified Ant Design Select controls are mounted in sider and bottom dock
    expect(siderHost.querySelectorAll('.pro-antd-select').length).toBeGreaterThanOrEqual(1);
    expect(dockHost.querySelectorAll('.pro-antd-select').length).toBeGreaterThanOrEqual(1);

    // Switch to Ridership (Flow) tab and verify English copy, floating legend HUD, and zero native <select>
    const flowTabBtn = Array.from(siderHost.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Flow'
    );
    expect(flowTabBtn).toBeTruthy();
    act(() => {
      flowTabBtn!.click();
    });
    expect(siderHost.textContent).toContain('Forecast Scenario & Overlay');
    expect(siderHost.textContent).toContain('Regional Demand Brush');
    expect(siderHost.textContent).toContain('Scenario A/B Comparison');
    expect(siderHost.textContent).toContain('Network KPIs');
    expect(siderHost.textContent).toContain('HD PNG');
    expect(stageHost.textContent).toContain('AM Peak');

    // Activate Demand Brush (CBD) and verify floating brush banner
    const cbdBrushBtn = Array.from(siderHost.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'CBD'
    );
    expect(cbdBrushBtn).toBeTruthy();
    act(() => {
      cbdBrushBtn!.click();
    });
    expect(stageHost.textContent).toContain('Demand Brush');

    // Save Baseline A and verify A/B comparison activates
    const saveBaselineBtn = Array.from(siderHost.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Save Baseline A'
    );
    expect(saveBaselineBtn).toBeTruthy();
    act(() => {
      saveBaselineBtn!.click();
    });
    expect(siderHost.textContent).toContain('A Saved');
    expect(host.querySelectorAll('select')).toHaveLength(0);
  });

  test('defaults cleanly to Chinese copy when language is zh-CN', () => {
    act(() => {
      root.render(
        <ProWorkspace
          lines={LINES}
          stations={STATIONS}
          sections={SECTIONS}
          mapSettings={DEFAULT_MAP_SETTINGS}
          mapDisplayName="地铁线网"
          language="zh-CN"
          initialProOps={null}
          isMobileCompact={false}
          siderHost={siderHost}
          stageHost={stageHost}
          dockHost={dockHost}
          onProOpsChange={jest.fn()}
          onExitProMode={jest.fn()}
          onBindCanvasBridge={jest.fn()}
          onBindUndoBridge={jest.fn()}
        />
      );
    });

    expect(siderHost.textContent).toContain('专业运营');
    expect(siderHost.textContent).toContain('返回绘制');
    expect(dockHost.textContent).toContain('导乘图');
    expect(dockHost.textContent).toContain('运行图');
    expect(host.querySelectorAll('select')).toHaveLength(0);
  });
});
