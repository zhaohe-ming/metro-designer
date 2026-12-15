import { drawFastNetworkToCanvas2D, FastNetworkScene } from './canvasFastDraw';
import { planInterchange } from './interchange';
import { computeFlatPolylineBounds } from './viewportCull';

function createMockCanvas2DContext() {
  const calls: Array<{ op: string; args: unknown[] }> = [];
  const state = {
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'start',
    textBaseline: 'alphabetic'
  };

  const ctx = {
    ...state,
    save: jest.fn(() => calls.push({ op: 'save', args: [] })),
    restore: jest.fn(() => calls.push({ op: 'restore', args: [] })),
    translate: jest.fn((x: number, y: number) => calls.push({ op: 'translate', args: [x, y] })),
    rotate: jest.fn((a: number) => calls.push({ op: 'rotate', args: [a] })),
    beginPath: jest.fn(() => calls.push({ op: 'beginPath', args: [] })),
    closePath: jest.fn(() => calls.push({ op: 'closePath', args: [] })),
    moveTo: jest.fn((x: number, y: number) => calls.push({ op: 'moveTo', args: [x, y] })),
    lineTo: jest.fn((x: number, y: number) => calls.push({ op: 'lineTo', args: [x, y] })),
    arc: jest.fn((...args: unknown[]) => calls.push({ op: 'arc', args })),
    arcTo: jest.fn((...args: unknown[]) => calls.push({ op: 'arcTo', args })),
    setLineDash: jest.fn((dash: number[]) => calls.push({ op: 'setLineDash', args: [dash] })),
    stroke: jest.fn(function (this: any) {
      calls.push({ op: 'stroke', args: [this.strokeStyle, this.lineWidth] });
    }),
    fill: jest.fn(function (this: any) {
      calls.push({ op: 'fill', args: [this.fillStyle] });
    }),
    fillText: jest.fn(function (this: any, text: string, x: number, y: number) {
      calls.push({ op: 'fillText', args: [text, x, y, this.font] });
    }),
    strokeText: jest.fn(function (this: any, text: string, x: number, y: number) {
      calls.push({ op: 'strokeText', args: [text, x, y, this.lineWidth] });
    })
  };

  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

function makeBaseScene(): FastNetworkScene {
  const seg1 = [0, 0, 200, 0];
  const seg2 = [200, 0, 400, 0];
  const segFar = [4000, 0, 4400, 0];

  return {
    segments: [
      { flatPoints: seg1, color: '#e11d48', isSelected: false, bounds: computeFlatPolylineBounds(seg1)! },
      { flatPoints: seg2, color: '#e11d48', isSelected: false, bounds: computeFlatPolylineBounds(seg2)! },
      { flatPoints: segFar, color: '#2563eb', isSelected: true, bounds: computeFlatPolylineBounds(segFar)! }
    ],
    lineBadges: [
      { x: 10, y: -30, width: 64, height: 22, labelText: '1号线', strokeColor: '#e11d48' },
      { x: 4050, y: -30, width: 64, height: 22, labelText: '远郊线', strokeColor: '#2563eb' }
    ],
    stations: [
      {
        x: 0,
        y: 0,
        nx: 0,
        ny: 0,
        kind: 'normal',
        color: '#e11d48',
        label: { text: '起点站', relX: -20, relY: 14, width: 56, height: 20 }
      },
      {
        x: 200,
        y: 0,
        nx: 0,
        ny: 0,
        kind: 'interchange',
        color: '#e11d48',
        interchangePlan: planInterchange('curvedArrows', 'dark', ['#e11d48', '#2563eb']),
        outerStrokeColor: '#0f172a',
        highlight: {
          radiusExtra: 5,
          fill: 'transparent',
          stroke: '#3b82f6',
          strokeWidth: 2.2,
          dash: [4, 3]
        },
        label: { text: '换乘枢纽', relX: -24, relY: 16, width: 64, height: 20 }
      },
      {
        x: 400,
        y: 0,
        nx: 0,
        ny: 0,
        kind: 'interchange',
        color: '#2563eb',
        interchangePlan: planInterchange('lineColorArcs', 'none', ['#e11d48', '#2563eb'])
      },
      {
        x: 4200,
        y: 0,
        nx: 2,
        ny: -2,
        kind: 'normal',
        color: '#2563eb',
        label: { text: '远方站', relX: -20, relY: 14, width: 56, height: 20 }
      },
      {
        x: 100,
        y: 0,
        nx: 0,
        ny: 0,
        kind: 'junction',
        color: '#e11d48',
        showJunctionHandle: true
      }
    ],
    style: {
      labelDensity: 'adaptive',
      baseDotScale: 1,
      baseStrokeScale: 1,
      baseLabelScale: 1,
      basePillScale: 1,
      lineWidth: 8,
      stationShape: 'ring',
      normalStationRadius: 6,
      normalStationStrokeWidth: 2.5,
      interchangeRadius: 10,
      interchangeInnerRadius: 5,
      interchangeStrokeWidth: 2.5,
      junctionRadius: 5.2,
      junctionDiamondSize: 8.2,
      junctionStrokeWidth: 2.1,
      junctionCornerRadius: 1.4,
      stationStroke: '#ffffff',
      darkOutline: '#0f172a',
      fontSize: 13,
      fontWeight: 600,
      labelFill: '#0f172a',
      labelStroke: '#ffffff',
      labelStrokeWidth: 2.5,
      lineBadgeFill: '#ffffff',
      lineBadgeText: '#0f172a',
      lineBadgeFontSize: 12,
      lineBadgeFontWeight: 700,
      lineBadgeStrokeWidth: 2
    }
  };
}

describe('canvasFastDraw', () => {
  test('batches same-color visible segments and immediately draws newly revealed regions when panned far away', () => {
    const scene = makeBaseScene();

    // Initial viewport around x=0..800: only local segments/stations draw, far region culled
    const initial = createMockCanvas2DContext();
    const s1 = drawFastNetworkToCanvas2D(initial.ctx, scene, {
      x: 100,
      y: 300,
      scale: 1,
      width: 900,
      height: 600
    });
    expect(s1.drawnSegments).toBe(2);
    expect(s1.strokeBatches).toBe(1); // seg1 + seg2 share color & isSelected -> 1 stroke call
    expect(s1.drawnBadges).toBe(1);
    expect(s1.drawnStations).toBe(4); // normal + 2 interchanges + 1 visible junction
    expect(s1.drawnLabels).toBe(2);

    // Pan 4000px right without rebuilding scene: far region renders immediately (zero blank margin)
    const panned = createMockCanvas2DContext();
    const s2 = drawFastNetworkToCanvas2D(panned.ctx, scene, {
      x: -3800,
      y: 300,
      scale: 1,
      width: 900,
      height: 600
    });
    expect(s2.drawnSegments).toBe(1);
    expect(s2.strokeBatches).toBe(1);
    expect(s2.drawnBadges).toBe(1);
    expect(s2.drawnStations).toBe(1);
    expect(s2.drawnLabels).toBe(1);
    expect(panned.calls.some((c) => c.op === 'fillText' && c.args[0] === '远方站')).toBe(true);
  });

  test('zooming out reveals full network in one frame and keeps labels visible at overview scales', () => {
    const scene = makeBaseScene();
    const zoomedOut = createMockCanvas2DContext();
    const stats = drawFastNetworkToCanvas2D(zoomedOut.ctx, scene, {
      x: 50,
      y: 300,
      scale: 0.15,
      width: 900,
      height: 600
    });

    // All 3 segments (2 colors -> 2 batches) and all 5 stations appear immediately
    expect(stats.drawnSegments).toBe(3);
    expect(stats.strokeBatches).toBe(2);
    expect(stats.drawnBadges).toBe(2);
    expect(stats.drawnStations).toBe(5);
    // Selected blue segment has 1.18x stroke multiplier over red batch
    const strokeCalls = zoomedOut.calls.filter((c) => c.op === 'stroke');
    const redStroke = strokeCalls.find((c) => c.args[0] === '#e11d48');
    const blueStroke = strokeCalls.find((c) => c.args[0] === '#2563eb');
    expect(redStroke).toBeDefined();
    expect(blueStroke).toBeDefined();
    expect(Number(blueStroke!.args[1])).toBeCloseTo(Number(redStroke!.args[1]) * 1.18, 4);

    // Even at 10% overview zoom (e.g. GBA / Tokyo fitView) in paper mode, labels must stay visible just like Konva
    const paperScene: FastNetworkScene = {
      ...scene,
      style: { ...scene.style, labelDensity: 'paper', stationShape: 'solid' }
    };
    const tiny = createMockCanvas2DContext();
    const tinyStats = drawFastNetworkToCanvas2D(tiny.ctx, paperScene, {
      x: 50,
      y: 300,
      scale: 0.1,
      width: 900,
      height: 600
    });
    expect(tinyStats.drawnSegments).toBe(3);
    expect(tinyStats.drawnStations).toBe(5);
    expect(tinyStats.drawnLabels).toBe(3);
  });

  test('handles invalid viewport gracefully without drawing', () => {
    const scene = makeBaseScene();
    const { ctx } = createMockCanvas2DContext();
    const stats = drawFastNetworkToCanvas2D(ctx, scene, {
      x: 0,
      y: 0,
      scale: 0,
      width: 900,
      height: 600
    });
    expect(stats).toEqual({
      drawnSegments: 0,
      strokeBatches: 0,
      drawnBadges: 0,
      drawnStations: 0,
      drawnLabels: 0
    });
  });

  test('reveals hidden junction handles dynamically when showAllJunctions is true without rebuilding scene', () => {
    const base = makeBaseScene();
    const scene: FastNetworkScene = {
      ...base,
      stations: base.stations.map((st) =>
        st.kind === 'junction' ? { ...st, showJunctionHandle: false } : st
      )
    };
    const withoutDraw = createMockCanvas2DContext();
    const sOff = drawFastNetworkToCanvas2D(withoutDraw.ctx, scene, {
      x: 100,
      y: 300,
      scale: 1,
      width: 900,
      height: 600,
      showAllJunctions: false
    });
    const withDraw = createMockCanvas2DContext();
    const sOn = drawFastNetworkToCanvas2D(withDraw.ctx, scene, {
      x: 100,
      y: 300,
      scale: 1,
      width: 900,
      height: 600,
      showAllJunctions: true
    });
    expect(sOn.drawnStations).toBe(sOff.drawnStations + 1);
  });

  test('batches contiguous cased & checkered rail segments into shared multi-pass strokes', () => {
    const s1 = [0, 0, 100, 0];
    const s2 = [100, 0, 200, 0];
    const s3 = [200, 0, 300, 0];
    const base = makeBaseScene();
    const scene: FastNetworkScene = {
      ...base,
      segments: [
        { flatPoints: s1, color: '#16a34a', lineStyle: 'rail-checkered', isSelected: false, bounds: computeFlatPolylineBounds(s1)! },
        { flatPoints: s2, color: '#16a34a', lineStyle: 'rail-checkered', isSelected: false, bounds: computeFlatPolylineBounds(s2)! },
        { flatPoints: s3, color: '#16a34a', lineStyle: 'rail-checkered', isSelected: false, bounds: computeFlatPolylineBounds(s3)! }
      ],
      stations: [],
      lineBadges: [],
      style: { ...base.style, lineWidth: 5, lineCasingWidth: 1.25 }
    };
    const { ctx, calls } = createMockCanvas2DContext();
    const stats = drawFastNetworkToCanvas2D(ctx, scene, {
      x: 50,
      y: 200,
      scale: 1,
      width: 900,
      height: 600
    });
    // 3 contiguous rail-checkered segments collapse into 1 multi-pass batch (4 passes total, not 12!)
    expect(stats.drawnSegments).toBe(3);
    expect(stats.strokeBatches).toBe(1);
    const strokeOps = calls.filter((c) => c.op === 'stroke');
    expect(strokeOps).toHaveLength(4);
  });
});
