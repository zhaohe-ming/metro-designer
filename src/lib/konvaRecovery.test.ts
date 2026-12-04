import {
  releaseOffscreenCanvas,
  resetKonvaStageCanvases,
  scheduleKonvaStageRecovery
} from './konvaRecovery';

describe('konvaRecovery', () => {
  test('resetKonvaStageCanvases resizes stage buffers and all layers then redraws synchronously', () => {
    const layer1 = { setSize: jest.fn() };
    const layer2 = { setSize: jest.fn() };
    const bufferCanvas = { setSize: jest.fn() };
    const bufferHitCanvas = { setSize: jest.fn() };
    const stage = {
      width: () => 390,
      height: () => 720,
      bufferCanvas,
      bufferHitCanvas,
      getLayers: () => [layer1, layer2],
      draw: jest.fn(),
      batchDraw: jest.fn()
    };

    resetKonvaStageCanvases(stage);

    expect(bufferCanvas.setSize).toHaveBeenCalledWith(390, 720);
    expect(bufferHitCanvas.setSize).toHaveBeenCalledWith(390, 720);
    expect(layer1.setSize).toHaveBeenCalledWith({ width: 390, height: 720 });
    expect(layer2.setSize).toHaveBeenCalledWith({ width: 390, height: 720 });
    expect(stage.draw).toHaveBeenCalledTimes(1);
    expect(stage.batchDraw).not.toHaveBeenCalled();
  });

  test('scheduleKonvaStageRecovery runs immediately and once more on next animation frame', () => {
    const callbacks: FrameRequestCallback[] = [];
    const origRaf = window.requestAnimationFrame;
    const origCancel = window.cancelAnimationFrame;
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      callbacks.push(cb);
      return callbacks.length;
    }) as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = jest.fn();

    try {
      const stage = {
        width: () => 400,
        height: () => 600,
        getLayers: () => [{ setSize: jest.fn() }],
        draw: jest.fn()
      };
      const cancel = scheduleKonvaStageRecovery(stage);
      expect(stage.draw).toHaveBeenCalledTimes(1);
      expect(callbacks).toHaveLength(1);
      callbacks[0](16);
      expect(stage.draw).toHaveBeenCalledTimes(2);
      cancel();
      expect(window.cancelAnimationFrame).toHaveBeenCalledWith(1);
    } finally {
      window.requestAnimationFrame = origRaf;
      window.cancelAnimationFrame = origCancel;
    }
  });

  test('releaseOffscreenCanvas zeros canvas backing dimensions safely', () => {
    const fakeCanvas = { width: 4096, height: 3072 } as HTMLCanvasElement;
    releaseOffscreenCanvas(fakeCanvas);
    expect(fakeCanvas.width).toBe(0);
    expect(fakeCanvas.height).toBe(0);
    expect(() => releaseOffscreenCanvas(null)).not.toThrow();
  });
});
