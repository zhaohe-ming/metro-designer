import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import AIMarkdownProse from './AIMarkdownProse';

describe('AIMarkdownProse', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  test('renders headings, bold, inline code, color chips, lists, tables, blockquotes, and code blocks cleanly', () => {
    const md = [
      '### 轨道交通一期规划',
      '',
      '新建 **1号线**（主色调 #e11d48），调用 `create_new_line_with_stations` 并设置 *东西向* 走向。',
      '',
      '- **换乘枢纽**：人民广场站（颜色 `#2563eb`）',
      '- 末端延伸至大学城',
      '',
      '1. 先建骨干线',
      '2. 再补外环线',
      '',
      '> 建议换乘站预留双岛四线。',
      '',
      '| 线路 | 站数 |',
      '| --- | --- |',
      '| 1号线 | 12 |',
      '| 2号线 | 9 |',
      '',
      '---',
      '',
      '```json',
      '{"line": "L1"}',
      '```'
    ].join('\n');

    act(() => {
      root.render(<AIMarkdownProse content={md} />);
    });

    expect(host.querySelector('h3')?.textContent).toBe('轨道交通一期规划');
    expect(Array.from(host.querySelectorAll('strong')).map((el) => el.textContent)).toContain('1号线');
    expect(host.querySelector('em')?.textContent).toBe('东西向');
    expect(host.querySelector('code.metro-ai-md__code')?.textContent).toBe('create_new_line_with_stations');

    // Both bare #e11d48 and backtick `#2563eb` render color swatch chips
    const chips = Array.from(host.querySelectorAll('.metro-ai-color-chip')).map((el) => el.textContent);
    expect(chips).toEqual(['#e11d48', '#2563eb']);

    expect(host.querySelectorAll('ul li')).toHaveLength(2);
    expect(host.querySelectorAll('ol li')).toHaveLength(2);
    expect(host.querySelector('blockquote')?.textContent).toContain('双岛四线');
    expect(host.querySelectorAll('table th')).toHaveLength(2);
    expect(host.querySelectorAll('table tbody tr')).toHaveLength(2);
    expect(host.querySelector('hr')).not.toBeNull();
    expect(host.querySelector('pre code')?.textContent).toBe('{"line": "L1"}');
    // Raw markdown syntax markers must not leak into prose
    expect(host.textContent).not.toContain('###');
    expect(host.textContent).not.toContain('**1号线**');
  });

  test('blocks unsafe links and HTML/XSS payloads while rendering https links safely', () => {
    const md = [
      '安全链接：[官网](https://transitcanvas.com)',
      '危险链接：[点我](javascript:alert(1))',
      '原始标签：<script>alert(1)</script><img src=x onerror=alert(1)>'
    ].join('\n\n');

    act(() => {
      root.render(<AIMarkdownProse content={md} />);
    });

    const links = Array.from(host.querySelectorAll('a'));
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('https://transitcanvas.com');
    expect(links[0].getAttribute('rel')).toBe('noopener noreferrer');
    expect(host.querySelector('script')).toBeNull();
    expect(host.querySelector('img')).toBeNull();
    expect(host.textContent).toContain('点我');
    expect(host.textContent).toContain('<script>alert(1)</script>');
  });

  test('handles unclosed markdown tokens and places streaming cursor inline during SSE output', () => {
    act(() => {
      root.render(<AIMarkdownProse content={'正在规划 **2号线 东西干'} streaming />);
    });

    const p = host.querySelector('p');
    expect(p).not.toBeNull();
    expect(p?.textContent).toContain('正在规划 **2号线 东西干');
    expect(p?.querySelector('.metro-ai-typing-cursor')).not.toBeNull();
  });
});
