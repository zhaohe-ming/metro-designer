import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import Sidebar, { matchesSidebarSearch, normalizeSidebarSearchText } from './Sidebar';
import { Line, Station } from '../types';

const SAMPLE_STATIONS: Station[] = [
  { id: 's1', name: '新宿', subName: 'Shinjuku', x: 0, y: 0 },
  { id: 's2', name: '高轮Gateway', subName: 'Takanawa Gateway', x: 100, y: 0 },
  { id: 's3', name: '银座', subName: 'Ginza', x: 200, y: 0 },
  { id: 's4', name: '中野坂上', x: 300, y: 0 }
];

const SAMPLE_LINES: Line[] = [
  { id: 'l1', name: 'JR山手线', color: '#80C241', stationIds: ['s1', 's2'], sectionIds: ['e1'] },
  { id: 'l2', name: '银座线', color: '#F39700', stationIds: ['s3'], sectionIds: [] },
  { id: 'l3', name: '丸之内线', color: '#F62E36', stationIds: ['s1', 's3', 's4'], sectionIds: ['e2', 'e3'] }
];

function setInputValue(input: HTMLInputElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('Sidebar on-demand search', () => {
  let host: HTMLDivElement;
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
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
  });

  test('normalizes and matches queries case- and space-insensitively', () => {
    expect(normalizeSidebarSearchText('  JR  山手 ')).toBe('jr山手');
    expect(matchesSidebarSearch('JR山手线', 'jr 山手')).toBe(true);
    expect(matchesSidebarSearch('高轮Gateway', 'gateway')).toBe(true);
    expect(matchesSidebarSearch('丸之内线', '银座')).toBe(false);
  });

  test('toggles line & station search on demand, filters with highlight, and supports Enter / Esc', () => {
    const onSelectLine = jest.fn();
    const onFocusStation = jest.fn();

    act(() => {
      root.render(
        <Sidebar
          lines={SAMPLE_LINES}
          stations={SAMPLE_STATIONS}
          currentLineId={null}
          onSelectLine={onSelectLine}
          onDeselectLine={jest.fn()}
          onAddLine={() => true}
          onDeleteLine={jest.fn()}
          onChangeLineColor={() => true}
          onRemoveStationFromLine={jest.fn()}
          onReorderStations={jest.fn()}
          onReorderLines={jest.fn()}
          onFocusStation={onFocusStation}
        />
      );
    });

    // Collapsed by default: no search input mounted
    expect(host.querySelectorAll('.metro-sidebar__search-bar')).toHaveLength(0);

    // 1) Open line search & filter case/space-insensitively
    const lineSearchBtn = host.querySelector('button[aria-label="搜索线路"]') as HTMLButtonElement;
    expect(lineSearchBtn).not.toBeNull();
    act(() => {
      lineSearchBtn.click();
    });

    const lineInput = host.querySelector('input[aria-label="搜索线路"]') as HTMLInputElement;
    expect(lineInput).not.toBeNull();

    act(() => {
      setInputValue(lineInput, 'jr 山手');
    });

    const lineCards = host.querySelectorAll('.metro-line-card');
    expect(lineCards).toHaveLength(1);
    expect(lineCards[0].textContent).toContain('JR山手线');
    expect(host.querySelector('.metro-line-card__name mark')?.textContent).toBe('JR山手');
    expect(host.querySelector('.metro-sidebar__match-count')).toBeNull();

    // Enter selects the first matched line
    act(() => {
      lineInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onSelectLine).toHaveBeenCalledWith('l1');

    // Esc closes and restores all lines
    act(() => {
      lineInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(host.querySelector('input[aria-label="搜索线路"]')).toBeNull();
    expect(host.querySelectorAll('.metro-line-card')).toHaveLength(3);

    // 2) Open station search, filter, Enter focuses first station, zero-match clears cleanly
    const stationSearchBtn = host.querySelector('button[aria-label="搜索站点"]') as HTMLButtonElement;
    expect(stationSearchBtn).not.toBeNull();
    act(() => {
      stationSearchBtn.click();
    });

    const stationInput = host.querySelector('input[aria-label="搜索站点"]') as HTMLInputElement;
    expect(stationInput).not.toBeNull();

    act(() => {
      setInputValue(stationInput, 'gateway');
    });

    const stationItems = host.querySelectorAll('.metro-station-item');
    expect(stationItems).toHaveLength(1);
    expect(stationItems[0].textContent).toContain('高轮Gateway');
    expect(stationItems[0].querySelector('mark')?.textContent).toBe('Gateway');

    act(() => {
      stationInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      stationInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
    });
    expect(onFocusStation).toHaveBeenCalledWith('s2');

    // Bilingual subName match (case-insensitive)
    act(() => {
      setInputValue(stationInput, 'shinjuku');
    });
    const subMatched = host.querySelectorAll('.metro-station-item');
    expect(subMatched).toHaveLength(1);
    expect(subMatched[0].textContent).toContain('新宿');
    expect(subMatched[0].querySelector('.metro-station-item__sub-text mark')?.textContent).toBe('Shinjuku');
    act(() => {
      stationInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      stationInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
    });
    expect(onFocusStation).toHaveBeenCalledWith('s1');

    // Zero-match state + clear button
    act(() => {
      setInputValue(stationInput, '不存在站');
    });
    expect(host.querySelector('.metro-sidebar__search-empty')?.textContent).toContain('未找到匹配站点');
    const clearBtn = host.querySelector('.metro-sidebar__search-clear') as HTMLButtonElement;
    act(() => {
      clearBtn.click();
    });
    expect(host.querySelectorAll('.metro-station-item')).toHaveLength(4);
  });

  test('closes line search automatically when entering reorder mode', () => {
    act(() => {
      root.render(
        <Sidebar
          lines={SAMPLE_LINES}
          stations={SAMPLE_STATIONS}
          currentLineId={null}
          onSelectLine={jest.fn()}
          onDeselectLine={jest.fn()}
          onAddLine={() => true}
          onDeleteLine={jest.fn()}
          onChangeLineColor={() => true}
          onRemoveStationFromLine={jest.fn()}
          onReorderStations={jest.fn()}
          onReorderLines={jest.fn()}
        />
      );
    });

    const lineSearchBtn = host.querySelector('button[aria-label="搜索线路"]') as HTMLButtonElement;
    act(() => {
      lineSearchBtn.click();
    });
    expect(host.querySelector('input[aria-label="搜索线路"]')).not.toBeNull();

    const reorderBtn = host.querySelector('button[aria-label="调整顺序"]') as HTMLButtonElement;
    act(() => {
      reorderBtn.click();
    });
    expect(host.querySelector('input[aria-label="搜索线路"]')).toBeNull();
  });
});
