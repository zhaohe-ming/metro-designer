import { DEFAULT_MAP_SETTINGS, normalizeStationBadges, Station } from '../types';
import {
  buildStationBadgesSvg,
  computeStationLabelMetrics,
  STATION_BADGE_DEFINITIONS
} from './stationBadges';
import { buildMetroSvg } from './exportSvg';
import { buildLineSignageModel, buildLineSignageSvg } from './lineSignage';
import { parseMetroProjectJson, serializeMetroProject } from './projectFile';

describe('stationBadges', () => {
  test('provides 8 minimalist geometric Lucide badge definitions without emoji', () => {
    expect(STATION_BADGE_DEFINITIONS).toHaveLength(8);
    STATION_BADGE_DEFINITIONS.forEach((def) => {
      expect(def.paths.length).toBeGreaterThan(0);
      expect(def.labelZh.length).toBeGreaterThan(0);
      expect(def.labelEn.length).toBeGreaterThan(0);
    });
  });

  test('normalizeStationBadges deduplicates, filters invalid values, and caps at 3', () => {
    expect(normalizeStationBadges(undefined)).toEqual([]);
    expect(normalizeStationBadges(['airport', 'airport', 'bogus', 'rail', 'hospital', 'landmark'])).toEqual([
      'airport',
      'rail',
      'hospital'
    ]);
  });

  test('computeStationLabelMetrics expands width cleanly when badges are present', () => {
    const plain = computeStationLabelMetrics({
      name: '首都机场',
      badges: [],
      fontSize: 13,
      labelScale: 1,
      minWidth: 36,
      minHeight: 20
    });
    const withTwo = computeStationLabelMetrics({
      name: '首都机场',
      badges: ['airport', 'rail'],
      fontSize: 13,
      labelScale: 1,
      minWidth: 36,
      minHeight: 20
    });

    expect(plain.hasBadges).toBe(false);
    expect(withTwo.hasBadges).toBe(true);
    expect(withTwo.width).toBeGreaterThan(plain.width + 24);
    expect(withTwo.badgesStartX).toBeGreaterThan(withTwo.textEndX);

    const bilingual = computeStationLabelMetrics({
      name: '新宿',
      subName: 'Shinjuku / しんじゅく',
      badges: ['rail'],
      fontSize: 13,
      labelScale: 1,
      minWidth: 36,
      minHeight: 20
    });
    expect(bilingual.hasSubName).toBe(true);
    expect(bilingual.subName).toBe('Shinjuku / しんじゅく');
    expect(bilingual.height).toBeGreaterThan(plain.height + 6);
    expect(bilingual.subCenterY).toBeGreaterThan(bilingual.primaryCenterY);
    expect(bilingual.width).toBeGreaterThan(bilingual.textWidth);
  });

  test('buildStationBadgesSvg emits crisp vector SVG paths for light and dark themes', () => {
    const light = buildStationBadgesSvg(['airport', 'rail'], 10, 4, 14, 3, {
      isDark: false,
      haloColor: '#ffffff'
    });
    const dark = buildStationBadgesSvg(['hospital'], 10, 4, 14, 3, {
      isDark: true,
      counterRotateDeg: 45
    });

    expect(light).toContain('data-station-badge="airport"');
    expect(light).toContain('data-station-badge="rail"');
    expect(light).toContain('<path d="');
    expect(dark).toContain('data-station-badge="hospital"');
    expect(dark).toContain('rotate(45 ');
  });

  test('exportSvg and lineSignage include station badges in exported SVG', () => {
    const stations: Station[] = [
      { id: 's1', name: '首都机场T3', x: 100, y: 100, badges: ['airport', 'parking'] },
      { id: 's2', name: '北京南站', x: 300, y: 100, badges: ['rail'] }
    ];
    const lines = [
      { id: 'l1', name: '机场快线', color: '#0284c7', stationIds: ['s1', 's2'], sectionIds: ['sec1'] }
    ];
    const sections = [
      { id: 'sec1', lineId: 'l1', startStationId: 's1', endStationId: 's2' }
    ];

    const mapSvg = buildMetroSvg({
      lines,
      stations,
      sections,
      mapSettings: DEFAULT_MAP_SETTINGS
    });
    expect(mapSvg).toContain('data-station-badge="airport"');
    expect(mapSvg).toContain('data-station-badge="parking"');
    expect(mapSvg).toContain('data-station-badge="rail"');

    const signageModel = buildLineSignageModel({
      line: lines[0],
      lines,
      stations,
      sections
    });
    expect(signageModel.trunk[0].badges).toEqual(['airport', 'parking']);
    const signageSvg = buildLineSignageSvg(signageModel, { layout: 'strip', theme: 'light' });
    expect(signageSvg).toContain('data-station-badge="airport"');
    expect(signageSvg).toContain('data-station-badge="rail"');
  });

  test('.metro project round-trip preserves valid station badges and ignores badges on junctions', () => {
    const raw = serializeMetroProject({
      name: '测试枢纽图',
      lines: [{ id: 'l1', name: '1号线', color: '#2563eb', stationIds: ['s1', 'j1', 's2'], sectionIds: ['e1', 'e2'] }],
      stations: [
        { id: 's1', name: '枢纽站', x: 0, y: 0, badges: ['airport', 'rail'] },
        { id: 'j1', name: '道岔', x: 100, y: 0, kind: 'junction', badges: ['hospital'] },
        { id: 's2', name: '大学城', x: 200, y: 0, badges: ['university'] }
      ],
      sections: [
        { id: 'e1', lineId: 'l1', startStationId: 's1', endStationId: 'j1' },
        { id: 'e2', lineId: 'l1', startStationId: 'j1', endStationId: 's2' }
      ],
      mapSettings: DEFAULT_MAP_SETTINGS
    });

    const parsed = parseMetroProjectJson(raw);
    expect(parsed.stations.find((s) => s.id === 's1')?.badges).toEqual(['airport', 'rail']);
    expect(parsed.stations.find((s) => s.id === 'j1')?.badges).toBeUndefined();
    expect(parsed.stations.find((s) => s.id === 's2')?.badges).toEqual(['university']);
  });
});
