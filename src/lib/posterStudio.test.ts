import { DEFAULT_MAP_SETTINGS, Line, Section, Station } from '../types';
import {
  buildPosterSvg,
  POSTER_ASPECT_PRESETS,
  POSTER_TEMPLATES,
  PosterStudioConfig
} from './posterStudio';

function makeSampleMap() {
  const stations: Station[] = [
    { id: 's1', name: '天府广场', subName: 'Tianfu Square', x: 100, y: 200 },
    { id: 's2', name: '春熙路', subName: 'Chunxi Road', x: 300, y: 200 },
    { id: 's3', name: '成都东客站', subName: 'Chengdu East', x: 500, y: 200 },
    { id: 's4', name: '金融城', subName: 'Financial City', x: 300, y: 380 }
  ];
  const lines: Line[] = [
    { id: 'l1', name: '2号线', color: '#EA580C', stationIds: ['s1', 's2', 's3'], sectionIds: ['e1', 'e2'] },
    { id: 'l2', name: '1号线', color: '#1D4ED8', stationIds: ['s2', 's4'], sectionIds: ['e3'] }
  ];
  const sections: Section[] = [
    { id: 'e1', lineId: 'l1', startStationId: 's1', endStationId: 's2' },
    { id: 'e2', lineId: 'l1', startStationId: 's2', endStationId: 's3', status: 'under-construction' },
    { id: 'e3', lineId: 'l2', startStationId: 's2', endStationId: 's4' }
  ];
  return { lines, stations, sections };
}

describe('posterStudio', () => {
  test('generates valid vector SVG for all 4 poster templates and 5 aspect ratios', () => {
    const { lines, stations, sections } = makeSampleMap();
    const baseConfig: PosterStudioConfig = {
      aspect: 'xhs_3_4',
      template: 'editorial',
      title: '成都轨道交通线网图',
      subtitle: 'CHENGDU RAIL TRANSIT',
      edition: '2026 EDITION',
      watermark: '@轨道工坊',
      showLegend: true,
      showStats: true,
      showCompass: true,
      mapPaddingPct: 6
    };

    for (const aspect of POSTER_ASPECT_PRESETS) {
      const svg = buildPosterSvg({
        lines,
        stations,
        sections,
        mapSettings: DEFAULT_MAP_SETTINGS,
        config: { ...baseConfig, aspect: aspect.id }
      });
      expect(svg).toContain(`width="${aspect.width}"`);
      expect(svg).toContain(`height="${aspect.height}"`);
      expect(svg).toContain('成都轨道交通线网图');
      expect(svg).toContain('天府广场');
      expect(svg).toContain('@轨道工坊');
      expect(svg).toContain('2 条线路 · 4 座车站');
    }

    for (const tpl of POSTER_TEMPLATES) {
      const svg = buildPosterSvg({
        lines,
        stations,
        sections,
        mapSettings: DEFAULT_MAP_SETTINGS,
        config: { ...baseConfig, template: tpl.id }
      });
      expect(svg).toContain('<svg ');
      expect(svg).toContain('preserveAspectRatio="xMidYMid meet"');
      if (tpl.id === 'midnight') {
        expect(svg).toContain('#060c18');
      }
      if (tpl.id === 'swiss') {
        expect(svg).toContain('height="10"');
      }
    }
  });

  test('enforces brand watermark when forceBrandWatermark is enabled and handles empty maps cleanly', () => {
    const { lines, stations, sections } = makeSampleMap();
    const watermarked = buildPosterSvg({
      lines,
      stations,
      sections,
      mapSettings: DEFAULT_MAP_SETTINGS,
      forceBrandWatermark: true,
      config: {
        aspect: 'wide_16_9',
        template: 'classic',
        title: 'Test Map',
        subtitle: 'SUB',
        edition: '2026',
        watermark: 'MyStudio',
        showLegend: false,
        showStats: false,
        showCompass: false,
        mapPaddingPct: 8
      }
    });
    expect(watermarked).toContain('MyStudio · TransitCanvas');

    const emptySvg = buildPosterSvg({
      lines: [],
      stations: [],
      sections: [],
      mapSettings: DEFAULT_MAP_SETTINGS,
      config: {
        aspect: 'square_1_1',
        template: 'editorial',
        title: '空画布',
        subtitle: '',
        edition: '',
        watermark: '',
        showLegend: true,
        showStats: true,
        showCompass: true,
        mapPaddingPct: 6
      }
    });
    expect(emptySvg).toContain('在画布中绘制线路与站点后');
  });
});
