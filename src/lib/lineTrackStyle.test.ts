import {
  buildTrackStyleSvgPaths,
  computePendingStationStatusMap,
  computeStationTangentAngles,
  getTrackStrokePasses,
  LINE_STROKE_STYLE_LIST,
  resolveSectionTrackStyle
} from './lineTrackStyle';
import {
  CITY_STYLE_ORDER,
  CITY_STYLE_PRESETS,
  getSolidBadgeTextColor,
  resolveLineBadgeVisual
} from '../stylePresets';
import { parseMetroProjectJson, serializeMetroProject } from './projectFile';
import { interpretCommand } from './commandParser';
import { DEFAULT_MAP_SETTINGS, normalizeLineStrokeStyle } from '../types';

describe('lineTrackStyle & 6-style visual system', () => {
  it('defines all 6 track styles and tints every pass from the line color', () => {
    expect(LINE_STROKE_STYLE_LIST.map((s) => s.id)).toEqual([
      'solid',
      'rail-checkered',
      'hsr-double',
      'suburban-casing',
      'tram-fine',
      'planned-dashed'
    ]);

    const checkered = getTrackStrokePasses({
      color: '#16a34a',
      lineStyle: 'rail-checkered',
      baseWidth: 5,
      isDark: false,
      surfaceColor: '#f8fafc',
      presetCasingWidth: 0
    });
    expect(checkered).toHaveLength(3);
    expect(checkered[0].stroke).toBe('#16a34a');
    expect(checkered[1].stroke).toBe('#ffffff');
    expect(checkered[2].stroke).toBe('#16a34a');
    expect(checkered[2].dash).toHaveLength(2);
    expect(checkered[2].lineCap).toBe('butt');

    const hsr = getTrackStrokePasses({
      color: '#1f2937',
      lineStyle: 'hsr-double',
      baseWidth: 5,
      isDark: true,
      surfaceColor: '#0b1220',
      presetCasingWidth: 1.25
    });
    // Casing + 3 HSR passes
    expect(hsr).toHaveLength(4);
    expect(hsr[0].stroke).toBe('#0b1220');
    expect(hsr[3].dash![0]).toBeGreaterThan(hsr[3].dash![1]);

    const suburban = getTrackStrokePasses({
      color: '#0ea5e9',
      lineStyle: 'suburban-casing',
      baseWidth: 5,
      isDark: false,
      surfaceColor: '#f8fafc'
    });
    expect(suburban).toHaveLength(2);
    expect(suburban[1].stroke).toBe('#f8fafc');

    const tram = getTrackStrokePasses({
      color: '#eab308',
      lineStyle: 'tram-fine',
      baseWidth: 5,
      isDark: false,
      surfaceColor: '#f8fafc'
    });
    expect(tram).toHaveLength(2);
    expect(tram[0].opacity).toBeLessThan(0.5);
    expect(tram[1].width).toBeLessThan(tram[0].width);

    const planned = getTrackStrokePasses({
      color: '#7c3aed',
      lineStyle: 'planned-dashed',
      baseWidth: 5,
      isDark: false,
      surfaceColor: '#f8fafc'
    });
    expect(planned).toHaveLength(1);
    expect(planned[0].dash).toHaveLength(2);
    expect(planned[0].opacity).toBeLessThan(1);
  });

  it('builds valid multi-pass SVG paths for checkered rail', () => {
    const paths = buildTrackStyleSvgPaths('M 0 0 L 100 0', {
      color: '#1f2937',
      lineStyle: 'rail-checkered',
      baseWidth: 5,
      isDark: false,
      surfaceColor: '#ffffff'
    });
    expect(paths).toHaveLength(3);
    expect(paths[2]).toContain('stroke-dasharray=');
    expect(paths[2]).toContain('stroke-linecap="butt"');
  });

  it('computes local tangent angles for horizontal, vertical, and diagonal stations', () => {
    const stations = [
      { id: 's1', name: 'A', x: 0, y: 0 },
      { id: 's2', name: 'B', x: 100, y: 0 },
      { id: 's3', name: 'C', x: 100, y: 100 }
    ];
    const sections = [
      { id: 'e1', lineId: 'l1', startStationId: 's1', endStationId: 's2' },
      { id: 'e2', lineId: 'l1', startStationId: 's2', endStationId: 's3' }
    ];
    const angles = computeStationTangentAngles(stations, sections, (st) => ({ x: st.x, y: st.y }));
    expect(Math.round(angles.get('s1')!)).toBe(0);
    expect(Math.round(angles.get('s3')!)).toBe(90);
    // Corner station averages (1, 0) and (0, 1) -> 45 deg
    expect(Math.round(angles.get('s2')!)).toBe(45);
  });

  it('provides 6 distinct visual presets with adaptive badge text contrast', () => {
    expect(CITY_STYLE_ORDER).toEqual(['standard', 'beijing', 'shanghai', 'mtr', 'tokyo', 'london']);
    const interchangeShapes = new Set(CITY_STYLE_ORDER.map((id) => CITY_STYLE_PRESETS[id].interchangeShape));
    // Every single one of the 6 presets has its own unique interchange design
    expect(interchangeShapes.size).toBe(6);

    expect(getSolidBadgeTextColor('#1f2937')).toBe('#ffffff');
    expect(getSolidBadgeTextColor('#facc15')).toBe('#0f172a');

    const mtrBadge = resolveLineBadgeVisual(CITY_STYLE_PRESETS.mtr, '#e11d48', { fill: '#fff', text: '#000' });
    expect(mtrBadge.fill).toBe('#e11d48');
    expect(mtrBadge.text).toBe('#ffffff');
    expect(mtrBadge.cornerRadiusRatio).toBe(0.5);

    const tokyoBadge = resolveLineBadgeVisual(CITY_STYLE_PRESETS.tokyo, '#facc15', { fill: '#fff', text: '#000' });
    expect(tokyoBadge.fill).toBe('#facc15');
    expect(tokyoBadge.text).toBe('#0f172a');
    expect(tokyoBadge.cornerRadiusRatio).toBeLessThan(0.5);
  });

  it('preserves lineStyle and new cityStyle across .metro project serialization round-trip', () => {
    expect(normalizeLineStrokeStyle('rail-checkered')).toBe('rail-checkered');
    expect(normalizeLineStrokeStyle('invalid')).toBe('solid');

    const json = serializeMetroProject({
      name: '国铁测试',
      lines: [
        { id: 'l1', name: '京沪线', color: '#1f2937', lineStyle: 'rail-checkered', stationIds: ['s1', 's2'], sectionIds: ['e1'] },
        { id: 'l2', name: '1号线', color: '#e11d48', stationIds: ['s1', 's2'], sectionIds: ['e2'] }
      ],
      stations: [
        { id: 's1', name: '北京南', x: 0, y: 0 },
        { id: 's2', name: '上海虹桥', x: 200, y: 0 }
      ],
      sections: [
        { id: 'e1', lineId: 'l1', startStationId: 's1', endStationId: 's2' },
        { id: 'e2', lineId: 'l2', startStationId: 's1', endStationId: 's2' }
      ],
      mapSettings: { ...DEFAULT_MAP_SETTINGS, cityStyle: 'tokyo' }
    });
    const parsed = parseMetroProjectJson(json);
    expect(parsed.mapSettings.cityStyle).toBe('tokyo');
    expect(parsed.lines[0].lineStyle).toBe('rail-checkered');
    expect(parsed.lines[1].lineStyle).toBeUndefined();
  });

  it('parses CLI preset commands for tokyo and london styles', () => {
    const emptyCtx = { lines: [], stations: [], sections: [] };
    expect(interpretCommand('preset tokyo', emptyCtx)).toMatchObject({
      kind: 'ops',
      ops: [{ type: 'configure_map', cityStyle: 'tokyo' }]
    });
    expect(interpretCommand('preset 伦敦', emptyCtx)).toMatchObject({
      kind: 'ops',
      ops: [{ type: 'configure_map', cityStyle: 'london' }]
    });
  });

  it('resolves section-level under-construction/planned styles, derives pending station rings, and round-trips .metro fields', () => {
    expect(resolveSectionTrackStyle('solid', undefined)).toBe('solid');
    expect(resolveSectionTrackStyle('solid', 'under-construction')).toBe('under-construction');
    expect(resolveSectionTrackStyle('rail-checkered', 'planned')).toBe('planned-dashed');

    const ucPasses = getTrackStrokePasses({
      color: '#e11d48',
      lineStyle: 'under-construction',
      baseWidth: 6,
      isDark: false,
      surfaceColor: '#ffffff'
    });
    expect(ucPasses).toHaveLength(2);
    expect(ucPasses[0].dash).toHaveLength(2);
    expect(ucPasses[1].stroke).toBe('#ffffff');
    expect(ucPasses[1].dash).toEqual(ucPasses[0].dash);

    const lines = [
      { id: 'l1', name: '1号线', color: '#e11d48', stationIds: ['s1', 's2', 's3', 's4'], sectionIds: ['e1', 'e2', 'e3'] }
    ];
    const stations = [
      { id: 's1', name: '既有站', subName: 'Existing', x: 0, y: 0 },
      { id: 's2', name: '延伸枢纽', subName: 'Hub', x: 120, y: 0 },
      { id: 's3', name: '在建站', subName: 'Under Const.', x: 240, y: 0 },
      { id: 's4', name: '远期终点', subName: 'Future Term.', x: 360, y: 0 },
      { id: 's5', name: '暂缓开通站', status: 'under-construction' as const, x: 60, y: 0 }
    ];
    const sections = [
      { id: 'e1', lineId: 'l1', startStationId: 's1', endStationId: 's2' },
      { id: 'e2', lineId: 'l1', startStationId: 's2', endStationId: 's3', status: 'under-construction' as const },
      { id: 'e3', lineId: 'l1', startStationId: 's3', endStationId: 's4', status: 'planned' as const }
    ];

    const pending = computePendingStationStatusMap(stations, sections, lines);
    expect(pending.has('s1')).toBe(false);
    expect(pending.has('s2')).toBe(false); // Connected to operating section e1 -> stays solid
    expect(pending.get('s3')).toBe('under-construction');
    expect(pending.get('s4')).toBe('planned');
    expect(pending.get('s5')).toBe('under-construction'); // Explicitly marked

    const raw = serializeMetroProject({
      name: '在建双语测试',
      lines,
      stations,
      sections,
      mapSettings: { ...DEFAULT_MAP_SETTINGS, showStationSubNames: false }
    });
    const parsed = parseMetroProjectJson(raw);
    expect(parsed.stations[0].subName).toBe('Existing');
    expect(parsed.stations[4].status).toBe('under-construction');
    expect(parsed.sections[1].status).toBe('under-construction');
    expect(parsed.sections[2].status).toBe('planned');
    expect(parsed.mapSettings.showStationSubNames).toBe(false);
  });
});
