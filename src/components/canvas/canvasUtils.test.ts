import {
  computeReferenceImageWorldPlacement,
  REFERENCE_BG_MAX_SCALE,
  REFERENCE_BG_MIN_SCALE,
  scaleReferenceImageCentered
} from './canvasUtils';

describe('computeReferenceImageWorldPlacement', () => {
  test('centers image in current visible world viewport and preserves aspect ratio at 1x zoom', () => {
    const rect = computeReferenceImageWorldPlacement({
      naturalWidth: 1600,
      naturalHeight: 800,
      stageWidth: 1000,
      stageHeight: 600,
      stageScale: 1,
      stagePosition: { x: 0, y: 0 }
    });

    expect(rect.width / rect.height).toBeCloseTo(2, 5);
    expect(rect.width).toBeCloseTo(860, 2);
    expect(rect.height).toBeCloseTo(430, 2);
    expect(rect.x + rect.width / 2).toBeCloseTo(500, 2);
    expect(rect.y + rect.height / 2).toBeCloseTo(300, 2);
  });

  test('maps world placement accurately when stage is zoomed and panned', () => {
    // At scale=2, position={x:-400, y:-200}, screen center (500, 300) maps to world ((500+400)/2, (300+200)/2) = (450, 250)
    // Visible world viewport is 500x300
    const rect = computeReferenceImageWorldPlacement({
      naturalWidth: 600,
      naturalHeight: 1200,
      stageWidth: 1000,
      stageHeight: 600,
      stageScale: 2,
      stagePosition: { x: -400, y: -200 }
    });

    expect(rect.width / rect.height).toBeCloseTo(0.5, 5);
    expect(rect.height).toBeCloseTo(300 * 0.86, 2);
    expect(rect.width).toBeCloseTo(150 * 0.86, 2);
    expect(rect.x + rect.width / 2).toBeCloseTo(450, 2);
    expect(rect.y + rect.height / 2).toBeCloseTo(250, 2);
  });
});

describe('scaleReferenceImageCentered', () => {
  const baseState = {
    url: 'blob:test',
    image: {} as HTMLImageElement,
    x: 100,
    y: 200,
    width: 400,
    height: 200,
    baseWidth: 400,
    baseHeight: 200,
    scale: 1,
    opacity: 0.8
  };

  test('scales around exact image center without drifting and preserves aspect ratio', () => {
    const scaled = scaleReferenceImageCentered(baseState, 1.5);
    expect(scaled.scale).toBe(1.5);
    expect(scaled.width).toBeCloseTo(600, 4);
    expect(scaled.height).toBeCloseTo(300, 4);
    expect(scaled.x + scaled.width / 2).toBeCloseTo(300, 4);
    expect(scaled.y + scaled.height / 2).toBeCloseTo(300, 4);
    expect(scaled.width / scaled.height).toBeCloseTo(2, 5);
  });

  test('clamps scale strictly within allowed min/max bounds', () => {
    expect(scaleReferenceImageCentered(baseState, 0.01).scale).toBe(REFERENCE_BG_MIN_SCALE);
    expect(scaleReferenceImageCentered(baseState, 99).scale).toBe(REFERENCE_BG_MAX_SCALE);
  });
});
