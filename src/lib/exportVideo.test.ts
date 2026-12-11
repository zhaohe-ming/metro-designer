import { CITY_STYLE_PRESETS } from '../stylePresets';
import { DEFAULT_MAP_SETTINGS } from '../types';
import { computeVideoVisualMetrics, createVideoSceneRenderer, layoutIntroTitleLines } from './exportVideo';

describe('computeVideoVisualMetrics', () => {
  it('keeps small city nodes and labels crisp without ballooning on 2x-3x zoom', () => {
    const m = computeVideoVisualMetrics({
      plainMapScale: 2.2,
      uiScale: 1,
      isAmapVideo: false,
      isPortrait: false,
      width: 1920,
      height: 1080,
      realStationCount: 6,
      interchangeCount: 1,
      screenSpacingP25: 220,
      baseFontSize: 13,
      baseFontWeight: 700,
      preset: CITY_STYLE_PRESETS.standard
    });

    const icDia1x = (CITY_STYLE_PRESETS.standard.interchangeRadius * 2 + CITY_STYLE_PRESETS.standard.interchangeStrokeWidth) * m.nodeScaleAt(1);
    const icDia2x = (CITY_STYLE_PRESETS.standard.interchangeRadius * 2 + CITY_STYLE_PRESETS.standard.interchangeStrokeWidth) * m.nodeScaleAt(2);
    const icDia3x = (CITY_STYLE_PRESETS.standard.interchangeRadius * 2 + CITY_STYLE_PRESETS.standard.interchangeStrokeWidth) * m.nodeScaleAt(3);

    expect(m.densityT).toBe(0);
    expect(icDia1x).toBeGreaterThanOrEqual(14);
    expect(icDia1x).toBeLessThanOrEqual(19);
    expect(icDia2x).toBeLessThanOrEqual(24);
    expect(icDia3x).toBeLessThanOrEqual(27);
    expect(m.labelFontSizeBase).toBe(13);
    expect(Math.round(m.labelFontSizeBase * m.labelFontScaleAt(2))).toBeLessThanOrEqual(16);
  });

  it('shrinks interchange rings and widens label breathing room on dense megacities', () => {
    const shanghai = computeVideoVisualMetrics({
      plainMapScale: 0.26,
      uiScale: 1,
      isAmapVideo: false,
      isPortrait: false,
      width: 1920,
      height: 1080,
      realStationCount: 416,
      interchangeCount: 92,
      screenSpacingP25: 14.6,
      baseFontSize: 13,
      baseFontWeight: 700,
      preset: CITY_STYLE_PRESETS.shanghai
    });
    const gba = computeVideoVisualMetrics({
      plainMapScale: 0.108,
      uiScale: 1,
      isAmapVideo: false,
      isPortrait: false,
      width: 1920,
      height: 1080,
      realStationCount: 1005,
      interchangeCount: 202,
      screenSpacingP25: 6.9,
      baseFontSize: 13,
      baseFontWeight: 700,
      preset: CITY_STYLE_PRESETS.shanghai
    });

    const shDia1x = (CITY_STYLE_PRESETS.shanghai.interchangeRadius * 2 + CITY_STYLE_PRESETS.shanghai.interchangeStrokeWidth) * shanghai.nodeScaleAt(1);
    const gbaDia1x = (CITY_STYLE_PRESETS.shanghai.interchangeRadius * 2 + CITY_STYLE_PRESETS.shanghai.interchangeStrokeWidth) * gba.nodeScaleAt(1);

    expect(shDia1x).toBeLessThanOrEqual(9);
    expect(gbaDia1x).toBeLessThanOrEqual(7);
    expect(gbaDia1x).toBeLessThanOrEqual(shDia1x);
    expect(shanghai.labelFontSizeBase).toBeLessThanOrEqual(11);
    expect(gba.labelFontSizeBase).toBeLessThanOrEqual(10);
    expect(shanghai.labelFontWeight).toBeLessThanOrEqual(600);
    expect(shanghai.labelPadX).toBeGreaterThanOrEqual(11);
    expect(gba.labelPadX).toBeGreaterThanOrEqual(14);
    // Zooming in 2x must increase screen dot size strictly sub-linearly so dense hubs separate visually
    expect(shanghai.nodeScaleAt(2) / shanghai.nodeScaleAt(1)).toBeLessThan(1.32);
    expect(shanghai.labelFontScaleAt(3)).toBeLessThanOrEqual(1.25);
  });

  it('further dampens node and font scale for dense networks in portrait 9:16', () => {
    const landscape = computeVideoVisualMetrics({
      plainMapScale: 0.2,
      uiScale: 1,
      isAmapVideo: false,
      isPortrait: false,
      width: 1920,
      height: 1080,
      realStationCount: 420,
      interchangeCount: 95,
      screenSpacingP25: 13,
      baseFontSize: 13,
      baseFontWeight: 700,
      preset: CITY_STYLE_PRESETS.shanghai
    });
    const portrait = computeVideoVisualMetrics({
      plainMapScale: 0.18,
      uiScale: 1,
      isAmapVideo: false,
      isPortrait: true,
      width: 1080,
      height: 1920,
      realStationCount: 420,
      interchangeCount: 95,
      screenSpacingP25: 11,
      baseFontSize: 13,
      baseFontWeight: 700,
      preset: CITY_STYLE_PRESETS.shanghai
    });

    expect(portrait.nodeBaseScale).toBeLessThan(landscape.nodeBaseScale);
    expect(portrait.labelFontSizeBase).toBeLessThanOrEqual(landscape.labelFontSizeBase);
  });
});

describe('layoutIntroTitleLines', () => {
  it('wraps a 32-char CJK title into two balanced lines within 720p portrait width without clipping', () => {
    const title32 = '长三角城市群轨道交通一体化示范区远景线网规划演进历程完整记录';
    expect(Array.from(title32).length).toBe(30);
    const full32 = `${title32}图鉴`;
    expect(Array.from(full32).length).toBe(32);

    const maxWidth = 645; // 720p portrait width 720 - 112 * (720/1080)
    const measureCjk = (text: string, px: number) => Array.from(text).length * px;
    const layout = layoutIntroTitleLines({
      text: full32,
      maxWidth,
      initialFontSize: 43,
      minFontSize: 24,
      measureWidth: measureCjk
    });

    expect(layout.lines.length).toBe(2);
    expect(layout.lines.join('')).toBe(full32);
    layout.lines.forEach((line) => {
      expect(measureCjk(line, layout.fontSize)).toBeLessThanOrEqual(maxWidth);
    });
  });
});

describe('createVideoSceneRenderer out-of-station transfer links', () => {
  function createMockCtx() {
    const fillTexts: string[] = [];
    const dashedStrokes: Array<{ dash: number[]; strokeStyle: string }> = [];
    let currentDash: number[] = [];
    const gradient = { addColorStop: jest.fn() };
    const ctx: any = {
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      shadowColor: 'transparent',
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      font: '12px sans-serif',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      filter: 'none',
      save: jest.fn(),
      restore: jest.fn(),
      beginPath: jest.fn(),
      closePath: jest.fn(),
      moveTo: jest.fn(),
      lineTo: jest.fn(),
      arc: jest.fn(),
      arcTo: jest.fn(),
      quadraticCurveTo: jest.fn(),
      rect: jest.fn(),
      clip: jest.fn(),
      fill: jest.fn(),
      fillRect: jest.fn(),
      clearRect: jest.fn(),
      drawImage: jest.fn(),
      translate: jest.fn(),
      scale: jest.fn(),
      rotate: jest.fn(),
      setTransform: jest.fn(),
      createLinearGradient: jest.fn(() => gradient),
      createRadialGradient: jest.fn(() => gradient),
      measureText: jest.fn((text: string) => ({ width: String(text).length * 10 })),
      setLineDash: jest.fn((dash: number[]) => {
        currentDash = [...dash];
      }),
      stroke: jest.fn(() => {
        if (currentDash.length > 0) {
          dashedStrokes.push({ dash: [...currentDash], strokeStyle: String(ctx.strokeStyle) });
        }
      }),
      fillText: jest.fn((text: string) => {
        fillTexts.push(String(text));
      }),
      strokeText: jest.fn()
    };
    return { ctx: ctx as CanvasRenderingContext2D, fillTexts, dashedStrokes };
  }

  it('reveals out-of-station transfer dashed connector and label pill once both endpoint stations open', () => {
    const lines = [
      { id: 'l1', name: '1号线', color: '#e11d48', stationIds: ['a1', 'a2'], sectionIds: ['s1'] },
      { id: 'l2', name: '2号线', color: '#2563eb', stationIds: ['b1', 'b2'], sectionIds: ['s2'] }
    ];
    const stations = [
      { id: 'a1', name: '西门', x: 100, y: 200 },
      { id: 'a2', name: '北站1线', x: 300, y: 200 },
      { id: 'b1', name: '北站2线', x: 300, y: 380 },
      { id: 'b2', name: '东门', x: 520, y: 380 }
    ];
    const sections = [
      { id: 's1', lineId: 'l1', startStationId: 'a1', endStationId: 'a2' },
      { id: 's2', lineId: 'l2', startStationId: 'b1', endStationId: 'b2' }
    ];
    const settings = {
      ...DEFAULT_MAP_SETTINGS,
      transferLinks: [{ id: 'tl_vid', fromStationId: 'a2', toStationId: 'b1', label: '出站换乘3分' }]
    };

    const scene = createVideoSceneRenderer({
      segments: [
        { id: 'seg1', lineId: 'l1', startStationId: 'a1', endStationId: 'a2', openDate: '2020-01' },
        { id: 'seg2', lineId: 'l2', startStationId: 'b1', endStationId: 'b2', openDate: '2022-01' }
      ],
      lines,
      stations,
      sections,
      settings,
      resolution: '720p',
      fps: 30,
      unopenedStyle: 'hidden',
      titleDurationSec: 1
    });

    // After only segment 1 has opened (before segment 2 starts), hidden mode must NOT draw the transfer pill yet
    const early = createMockCtx();
    scene.drawFrame(early.ctx, scene.segmentMarkers[0].endFrame);
    expect(early.fillTexts).not.toContain('出站换乘3分');

    // Near the end of the video (both endpoints fully open), dashed transfer line and label pill MUST be drawn
    const late = createMockCtx();
    scene.drawFrame(late.ctx, scene.totalFrames - 5);
    expect(late.fillTexts).toContain('出站换乘3分');
    expect(late.dashedStrokes.some((s) => s.strokeStyle === '#475569')).toBe(true);
  });
});
