import { computeReferenceImageWorldPlacement } from './canvasUtils';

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
