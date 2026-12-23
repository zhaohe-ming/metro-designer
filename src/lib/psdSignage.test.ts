import { Line, Section, Station } from '../types';
import { buildLineSignageModel, buildLineSignageSvg, deriveLineCodePrefix } from './lineSignage';
import { SIGNAGE_STYLE_PRESETS } from './psdSignage';

function makeBilingualMixedLine() {
  const stations: Station[] = [
    { id: 's1', name: '天府广场', subName: 'Tianfu Square', x: 0, y: 0 },
    { id: 's2', name: '锦江宾馆', subName: 'Jinjiang Hotel', x: 140, y: 0 },
    { id: 's3', name: '省体育馆', subName: 'Sichuan Gymnasium', x: 280, y: 0 },
    { id: 's4', name: '科学城南', subName: 'Science City South', x: 420, y: 0 },
    { id: 's5', name: '未来机场', subName: 'Future Airport', x: 560, y: 0 }
  ];
  const l1: Line = {
    id: 'l1',
    name: '1号线',
    color: '#1D4ED8',
    stationIds: ['s1', 's2', 's3', 's4', 's5'],
    sectionIds: ['e1', 'e2', 'e3', 'e4']
  };
  const l2: Line = {
    id: 'l2',
    name: '2号线',
    color: '#E11D48',
    stationIds: ['s1', 's3'],
    sectionIds: ['e2a']
  };
  const sections: Section[] = [
    { id: 'e1', lineId: 'l1', startStationId: 's1', endStationId: 's2' },
    { id: 'e2', lineId: 'l1', startStationId: 's2', endStationId: 's3' },
    { id: 'e3', lineId: 'l1', startStationId: 's3', endStationId: 's4', status: 'under-construction' },
    { id: 'e4', lineId: 'l1', startStationId: 's4', endStationId: 's5', status: 'planned' },
    { id: 'e2a', lineId: 'l2', startStationId: 's1', endStationId: 's3' }
  ];
  return buildLineSignageModel({ line: l1, lines: [l1, l2], stations, sections });
}

describe('psdSignage', () => {
  test('deriveLineCodePrefix resolves iconic Tokyo, numeric Chinese, and alphanumeric line prefixes', () => {
    expect(deriveLineCodePrefix('银座线')).toBe('G');
    expect(deriveLineCodePrefix('JR山手线')).toBe('JY');
    expect(deriveLineCodePrefix('18号线')).toBe('18');
    expect(deriveLineCodePrefix('S1线')).toBe('S1');
    expect(deriveLineCodePrefix('环线')).toBe('O');
  });

  test('renders all 5 representative city PSD presets with current station, direction arrow, and passed-stop greying', () => {
    const model = makeBilingualMixedLine();
    expect(SIGNAGE_STYLE_PRESETS.filter((p) => p.isPsd)).toHaveLength(5);

    // 1) MTR / Shenzhen
    const mtrSvg = buildLineSignageSvg(model, {
      stylePreset: 'mtr',
      theme: 'light',
      currentStationId: 's2',
      direction: 'forward',
      doorCode: '3-2',
      mapName: '成都线网'
    });
    expect(mtrSvg).toContain('往 未来机场 方向');
    expect(mtrSvg).toContain('屏蔽门 3-2');
    expect(mtrSvg).toContain('本站');
    expect(mtrSvg).toContain('灰显 = 已过站');
    expect(mtrSvg).toContain('#cbd5e1'); // passed rail grey-out
    expect(mtrSvg).toContain('Tianfu Square');

    // 2) Guangzhou / Chengdu
    const gzcdSvg = buildLineSignageSvg(model, {
      stylePreset: 'gzcd',
      theme: 'light',
      currentStationId: 's3',
      direction: 'reverse',
      doorCode: '2-4'
    });
    expect(gzcdSvg).toContain('开往 天府广场 方向');
    expect(gzcdSvg).toContain('站台门 2-4');
    expect(gzcdSvg).toContain('>01<');
    expect(gzcdSvg).toContain('>05<');

    // 3) Beijing / Shanghai symmetric header (opposite direction greyed out)
    const bjshSvg = buildLineSignageSvg(model, {
      stylePreset: 'bjsh',
      theme: 'light',
      currentStationId: 's2',
      direction: 'forward'
    });
    expect(bjshSvg).toContain('开往 天府广场');
    expect(bjshSvg).toContain('开往 未来机场');
    expect(bjshSvg).toContain('To Future Airport');
    expect(bjshSvg).toContain('对面站台乘车');
    expect(bjshSvg).toContain('锦江宾馆');

    // 4) Tokyo alphanumeric ring codes
    const tokyoSvg = buildLineSignageSvg(model, {
      stylePreset: 'tokyo',
      theme: 'light',
      currentStationId: 's2',
      direction: 'forward',
      stationCodePrefix: 'G'
    });
    expect(tokyoSvg).toContain('未来机场 方面');
    expect(tokyoSvg).toContain('G-01 — G-05');
    expect(tokyoSvg).toContain('現在地');

    // 5) Dynamic Door LCD screen (forced dark + NEXT stop readout)
    const lcdSvg = buildLineSignageSvg(model, {
      stylePreset: 'lcd',
      theme: 'light', // forced dark regardless
      currentStationId: 's2',
      direction: 'forward'
    });
    expect(lcdSvg).toContain('#071021');
    expect(lcdSvg).toContain('下一站 · NEXT');
    expect(lcdSvg).toContain('省体育馆');
    expect(lcdSvg).toContain('>NEXT<');
  });
});
