import {
  AMAP_REFERENCE_ZOOM,
  computeAmapVisualScales,
  computePlainVisualScales,
  estimateSingleLineTextWidth,
  liveElementScaleRatio,
  plainCanvasChannelScale,
  plainCanvasElementScale,
  ZoomScaleChannel
} from './canvasZoom';

test.each(['adaptive', 'key'] as const)('%s all 4 visual channels agree during zoom and after settling', density => {
  const channels: ZoomScaleChannel[] = ['dot', 'stroke', 'label', 'pill'];
  for (const ch of channels) {
    for (const before of [0.1, 0.2, 0.47, 0.7, 1, 1.5, 3]) {
      const rendered = plainCanvasChannelScale(density, before, ch);
      for (const current of [0.08, 0.25, 0.47, 0.8, 1, 1.4, 2.5, 5]) {
        const liveSize = rendered * liveElementScaleRatio(density, current, rendered, ch) * current;
        const settledSize = plainCanvasChannelScale(density, current, ch) * current;
        expect(liveSize).toBeCloseTo(settledSize, 10);
      }
    }
  }
});

test('paper elements always follow the viewport with no compensating size change', () => {
  for (const current of [0.1, 0.5, 1, 2, 5]) {
    expect(plainCanvasElementScale('paper', current)).toBe(1);
    expect(liveElementScaleRatio('paper', current, 1)).toBe(1);
    expect(computePlainVisualScales('paper', current)).toMatchObject({
      dotScale: 1,
      strokeScale: 1,
      labelScale: 1,
      pillScale: 1
    });
  }
});

test('mid-zoom adaptive scales keep interchange dots restrained while keeping lines and labels crisp', () => {
  const mid = computePlainVisualScales('adaptive', 0.47);
  expect(mid.dotScale).toBeLessThanOrEqual(1.28);
  expect(mid.pillScale).toBeLessThanOrEqual(1.28);
  expect(mid.dotScale).toBeLessThan(mid.strokeScale);
  expect(mid.strokeScale).toBeLessThan(mid.labelScale);
  expect(mid.allowTier1OverlapCull).toBe(true);

  const macro = computePlainVisualScales('adaptive', 0.12);
  expect(macro.dotScale).toBeCloseTo(1.28, 5);
  expect(macro.strokeScale).toBeCloseTo(1.9, 5);
  expect(macro.labelScale).toBeCloseTo(1.75, 5);

  const exactOne = computePlainVisualScales('adaptive', 1);
  expect(exactOne.dotScale).toBeCloseTo(1, 5);
  expect(exactOne.strokeScale).toBeCloseTo(1, 5);
  expect(exactOne.labelScale).toBeCloseTo(1, 5);
  expect(exactOne.pillScale).toBeCloseTo(1, 5);
});

test('AMap visual scales are stateless, deterministic, and shrink dots/pills cleanly at city-wide zoom', () => {
  for (const density of ['paper', 'adaptive', 'key'] as const) {
    const ref = computeAmapVisualScales(density, AMAP_REFERENCE_ZOOM);
    expect(ref.dotScale).toBeCloseTo(1, 6);
    expect(ref.strokeScale).toBeCloseTo(1, 6);
    expect(ref.labelScale).toBeCloseTo(1, 6);
    expect(ref.pillScale).toBeCloseTo(1, 6);

    const macro = computeAmapVisualScales(density, 9.8);
    const closeUp = computeAmapVisualScales(density, 13.5);
    expect(macro.dotScale).toBeLessThan(macro.labelScale);
    expect(macro.dotScale).toBeLessThan(0.7);
    expect(macro.pillScale).toBeLessThan(0.85);
    expect(macro.allowTier1OverlapCull).toBe(true);
    expect(closeUp.allowTier1OverlapCull).toBe(false);
    expect(closeUp.dotScale).toBeGreaterThan(ref.dotScale);
    // Repeated calls with same zoom always produce identical scales regardless of prior zoom history
    expect(computeAmapVisualScales(density, 9.8)).toEqual(macro);
  }
});

test('single-line text width estimation distinguishes CJK and ASCII without underestimating mixed names', () => {
  expect(estimateSingleLineTextWidth('天津站南广场', 13)).toBeGreaterThan(6 * 13);
  expect(estimateSingleLineTextWidth('S1津滨快线', 12)).toBeGreaterThan(estimateSingleLineTextWidth('津滨快线', 12));
});
