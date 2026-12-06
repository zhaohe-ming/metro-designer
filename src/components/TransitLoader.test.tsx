import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import TransitLoader, { TransitTrackGlyph } from './TransitLoader';

describe('TransitLoader', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    jest.useFakeTimers();
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    jest.useRealTimers();
  });

  test('page variant fills viewport container and reveals cleanly after anti-flash delay', () => {
    act(() => {
      root.render(<TransitLoader variant="page" label="正在进入作品广场…" />);
    });
    const el = host.querySelector('.metro-tl-page');
    expect(el).not.toBeNull();
    expect(el?.getAttribute('role')).toBe('status');
    expect(el?.classList.contains('is-visible')).toBe(false);
    expect(el?.querySelector('.metro-tl-ring__arc')).not.toBeNull();
    expect(el?.textContent).toContain('正在进入作品广场…');

    act(() => {
      jest.advanceTimersByTime(100);
    });
    expect(host.querySelector('.metro-tl-page')?.classList.contains('is-visible')).toBe(true);
  });

  test('bar variant avoids flicker on instant cached chunks and appears after 150ms', () => {
    act(() => {
      root.render(<TransitLoader variant="bar" label="正在加载视频导出工作台…" />);
    });
    expect(host.querySelector('.metro-tl-bar-root')).toBeNull();

    act(() => {
      jest.advanceTimersByTime(160);
    });
    expect(host.querySelector('.metro-tl-bar-root')).not.toBeNull();
    expect(host.textContent).toContain('正在加载视频导出工作台…');
  });

  test('stage and inline variants render immediately with track glyph SVG', () => {
    act(() => {
      root.render(
        <>
          <TransitLoader variant="stage" compact label="正在加载反馈记录…" />
          <TransitLoader variant="inline" label="正在读取云端运营方案…" />
          <TransitTrackGlyph size="sm" />
        </>
      );
    });
    expect(host.querySelector('.metro-tl-stage.is-compact.is-visible')).not.toBeNull();
    expect(host.querySelector('.metro-tl-inline')).not.toBeNull();
    expect(host.querySelectorAll('.metro-tl-glyph svg')).toHaveLength(3);
  });
});
