import {
  attachKonvaContextRecovery,
  ensureKonvaLayerPixelRatio,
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

  test('ensureKonvaLayerPixelRatio restores drifted CTM back to DPR scale', () => {
    const setTransform = jest.fn();
    let mat = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    const layer = {
      getCanvas: () => ({
        getPixelRatio: () => 1.5,
        getContext: () => ({
          _context: {
            getTransform: () => mat,
            setTransform: (...args: number[]) => {
              setTransform(...args);
              mat = { a: args[0], b: args[1], c: args[2], d: args[3], e: args[4], f: args[5] };
            }
          }
        })
      }),
      getHitCanvas: () => ({
        getPixelRatio: () => 1,
        getContext: () => ({
          _context: {
            getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
            setTransform: jest.fn()
          }
        })
      })
    };

    expect(ensureKonvaLayerPixelRatio(layer)).toBe(true);
    expect(setTransform).toHaveBeenCalledWith(1.5, 0, 0, 1.5, 0, 0);
    // Second call sees healthy 1.5x matrix and does nothing
    setTransform.mockClear();
    expect(ensureKonvaLayerPixelRatio(layer)).toBe(false);
    expect(setTransform).not.toHaveBeenCalled();
  });

  test('attachKonvaContextRecovery handles contextlost/restored and beforeDraw CTM drift', () => {
    const origRaf = window.requestAnimationFrame;
    const origCancel = window.cancelAnimationFrame;
    const rafQueue: FrameRequestCallback[] = [];
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    }) as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = jest.fn();

    try {
      const container = document.createElement('div');
      const canvasEl = document.createElement('canvas');
      container.appendChild(canvasEl);

      let beforeDrawHandler: (() => void) | null = null;
      const setTransform = jest.fn();
      const layer = {
        getNativeCanvasElement: () => canvasEl,
        getHitCanvas: () => ({ _canvas: document.createElement('canvas') }),
        getCanvas: () => ({
          getPixelRatio: () => 1.5,
          getContext: () => ({
            _context: {
              getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
              setTransform
            }
          })
        }),
        on: jest.fn((evt: string, fn: () => void) => {
          if (evt === 'beforeDraw.tcRecovery') beforeDrawHandler = fn;
        }),
        off: jest.fn()
      };
      const stage = {
        container: () => container,
        getLayers: () => [layer]
      };

      const onContextLost = jest.fn();
      const onContextRestored = jest.fn();
      const onMatrixDrift = jest.fn();
      const detach = attachKonvaContextRecovery(stage, {
        onContextLost,
        onContextRestored,
        onMatrixDrift
      });

      const lostEvt = new Event('contextlost', { cancelable: true });
      canvasEl.dispatchEvent(lostEvt);
      expect(lostEvt.defaultPrevented).toBe(true);
      expect(onContextLost).toHaveBeenCalled();

      // Multiple simultaneous contextrestored events collapse into one restore callback
      canvasEl.dispatchEvent(new Event('contextrestored'));
      canvasEl.dispatchEvent(new Event('contextrestored'));
      expect(rafQueue).toHaveLength(1);
      rafQueue[0](16);
      expect(onContextRestored).toHaveBeenCalledTimes(1);

      // beforeDraw detects CTM drift and repairs it synchronously
      expect(beforeDrawHandler).not.toBeNull();
      beforeDrawHandler!();
      expect(setTransform).toHaveBeenCalledWith(1.5, 0, 0, 1.5, 0, 0);
      expect(onMatrixDrift).toHaveBeenCalledTimes(1);

      detach();
      expect(layer.off).toHaveBeenCalledWith('beforeDraw.tcRecovery');
    } finally {
      window.requestAnimationFrame = origRaf;
      window.cancelAnimationFrame = origCancel;
    }
  });
});
