/**
 * 浏览器（桌面 Chromium GPU 进程重启 / 驱动 TDR，或移动端 WebView 弹窗/前后台切换）在发生
 * 硬件加速 2D Canvas 上下文丢失与重建（contextlost -> contextrestored）后，
 * HTML Canvas 规范会将 2D 上下文变换矩阵复位回单位阵 (1,0,0,1,0,0)；而 Konva 清屏仅调用
 * clearRect(0, 0, width/pixelRatio, height/pixelRatio) 且不会主动恢复 pixelRatio 缩放矩阵，
 * 导致高 DPI 屏（如 150%/200%）每次重绘只清屏左上角 1/dpr × 1/dpr 区域，右下 L 形区域永久残留重叠！
 *
 * 本模块提供双保险：
 * 1) 监听 Canvas contextlost / contextrestored，触发缓存失效 + 全 Layer setSize() 复位 + 重绘；
 * 2) 在每个 Layer 的 beforeDraw 钩子内 O(1) 校验 2D CTM 是否偏离 pixelRatio，偏离即同步复位，
 *    从根本上杜绝任何场景下的 1/dpr 残影重叠。
 */
export function ensureKonvaCanvasPixelRatio(konvaCanvas: any): boolean {
  if (!konvaCanvas) return false;
  const pixelRatio =
    typeof konvaCanvas.getPixelRatio === 'function'
      ? konvaCanvas.getPixelRatio()
      : typeof konvaCanvas.pixelRatio === 'number'
        ? konvaCanvas.pixelRatio
        : 0;
  if (!(pixelRatio > 0)) return false;

  const ctxWrapper = typeof konvaCanvas.getContext === 'function' ? konvaCanvas.getContext() : konvaCanvas.context;
  const rawCtx = ctxWrapper?._context as CanvasRenderingContext2D | undefined;
  if (!rawCtx || typeof rawCtx.getTransform !== 'function' || typeof rawCtx.setTransform !== 'function') {
    return false;
  }

  const mat = rawCtx.getTransform();
  const drifted =
    Math.abs(mat.a - pixelRatio) > 0.01 ||
    Math.abs(mat.d - pixelRatio) > 0.01 ||
    Math.abs(mat.b) > 0.01 ||
    Math.abs(mat.c) > 0.01 ||
    Math.abs(mat.e) > 0.5 ||
    Math.abs(mat.f) > 0.5;
  if (drifted) {
    rawCtx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    return true;
  }
  return false;
}

export function ensureKonvaLayerPixelRatio(layer: any): boolean {
  if (!layer) return false;
  const sceneCanvas = typeof layer.getCanvas === 'function' ? layer.getCanvas() : layer.canvas;
  const hitCanvas = typeof layer.getHitCanvas === 'function' ? layer.getHitCanvas() : layer.hitCanvas;
  const sceneDrifted = ensureKonvaCanvasPixelRatio(sceneCanvas);
  const hitDrifted = ensureKonvaCanvasPixelRatio(hitCanvas);
  return sceneDrifted || hitDrifted;
}

export function resetKonvaStageCanvases(stage: any): void {
  if (!stage) return;
  const width = typeof stage.width === 'function' ? stage.width() : 0;
  const height = typeof stage.height === 'function' ? stage.height() : 0;
  const layers = typeof stage.getLayers === 'function' ? stage.getLayers() : [];

  if (width > 0 && height > 0) {
    if (typeof stage.bufferCanvas?.setSize === 'function') {
      stage.bufferCanvas.setSize(width, height);
    }
    if (typeof stage.bufferHitCanvas?.setSize === 'function') {
      stage.bufferHitCanvas.setSize(width, height);
    }
    for (let i = 0; i < layers.length; i += 1) {
      const layer = layers[i];
      if (!layer) continue;
      if (typeof layer.setSize === 'function') {
        layer.setSize({ width, height });
      } else if (typeof layer.getContext === 'function') {
        layer.getContext()?.reset?.();
      }
      ensureKonvaLayerPixelRatio(layer);
    }
  }

  if (typeof stage.draw === 'function') {
    stage.draw();
  } else if (typeof stage.batchDraw === 'function') {
    stage.batchDraw();
  }
}

/**
 * 立即复位一次，并在下一动画帧再复位重绘一次（应对 Android WebView / GPU 进程重启后
 * GPU Surface 重挂可能滞后 1 帧的场景）。返回清理函数供 useEffect 取消挂起的帧回调。
 */
export function scheduleKonvaStageRecovery(stage: any): () => void {
  resetKonvaStageCanvases(stage);
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    return () => {};
  }
  const rafId = window.requestAnimationFrame(() => {
    resetKonvaStageCanvases(stage);
  });
  return () => {
    window.cancelAnimationFrame(rafId);
  };
}

export interface KonvaContextRecoveryOptions {
  onContextLost?: () => void;
  onContextRestored?: () => void;
  /** 仅在绘制前检测到 2D 变换矩阵漂移（如静默重建）时回调，用于清理已空白的离屏位图缓存 */
  onMatrixDrift?: () => void;
}

/**
 * 为 Konva Stage 及其全部 Layer 绑定硬件 2D Canvas 的 contextlost/contextrestored 自愈监听
 * 与 beforeDraw DPR 矩阵守卫，返回清理函数。
 */
export function attachKonvaContextRecovery(
  stage: any,
  options: KonvaContextRecoveryOptions = {}
): () => void {
  if (!stage) return () => {};
  const { onContextLost, onContextRestored, onMatrixDrift } = options;

  const boundCanvases = new Set<EventTarget>();
  const boundLayers: any[] = [];
  let restoreScheduled = false;
  let restoreRafId: number | null = null;
  let disposed = false;

  const triggerRestore = () => {
    if (disposed || restoreScheduled) return;
    restoreScheduled = true;
    const run = () => {
      restoreScheduled = false;
      restoreRafId = null;
      if (disposed) return;
      onContextRestored?.();
    };
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      restoreRafId = window.requestAnimationFrame(run);
    } else {
      run();
    }
  };

  const handleContextLost = (event: Event) => {
    if (typeof event?.preventDefault === 'function') {
      event.preventDefault();
    }
    onContextLost?.();
  };

  const handleContextRestored = () => {
    triggerRestore();
  };

  const bindCanvasTarget = (target: EventTarget | null | undefined) => {
    if (!target || typeof (target as EventTarget).addEventListener !== 'function') return;
    if (boundCanvases.has(target)) return;
    boundCanvases.add(target);
    target.addEventListener('contextlost', handleContextLost);
    target.addEventListener('contextrestored', handleContextRestored);
  };

  // Capture phase on stage container catches contextlost/contextrestored on any dynamically added child <canvas>
  const container: HTMLElement | null = typeof stage.container === 'function' ? stage.container() : null;
  const handleCapturedLost = (event: Event) => {
    if ((event?.target as { tagName?: string } | null)?.tagName === 'CANVAS') {
      handleContextLost(event);
    }
  };
  const handleCapturedRestored = (event: Event) => {
    if ((event?.target as { tagName?: string } | null)?.tagName === 'CANVAS') {
      handleContextRestored();
    }
  };
  if (container && typeof container.addEventListener === 'function') {
    container.addEventListener('contextlost', handleCapturedLost, true);
    container.addEventListener('contextrestored', handleCapturedRestored, true);
  }

  bindCanvasTarget(stage.bufferCanvas?._canvas);
  bindCanvasTarget(stage.bufferHitCanvas?._canvas);

  const layers = typeof stage.getLayers === 'function' ? stage.getLayers() : [];
  for (let i = 0; i < layers.length; i += 1) {
    const layer = layers[i];
    if (!layer) continue;
    const sceneEl =
      typeof layer.getNativeCanvasElement === 'function'
        ? layer.getNativeCanvasElement()
        : layer.canvas?._canvas;
    const hitEl =
      typeof layer.getHitCanvas === 'function' ? layer.getHitCanvas()?._canvas : layer.hitCanvas?._canvas;
    bindCanvasTarget(sceneEl);
    bindCanvasTarget(hitEl);

    if (typeof layer.on === 'function' && typeof layer.off === 'function') {
      layer.off('beforeDraw.tcRecovery');
      layer.on('beforeDraw.tcRecovery', () => {
        if (ensureKonvaLayerPixelRatio(layer)) {
          onMatrixDrift?.();
        }
      });
      boundLayers.push(layer);
    }
  }

  return () => {
    disposed = true;
    if (restoreRafId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(restoreRafId);
      restoreRafId = null;
    }
    if (container && typeof container.removeEventListener === 'function') {
      container.removeEventListener('contextlost', handleCapturedLost, true);
      container.removeEventListener('contextrestored', handleCapturedRestored, true);
    }
    boundCanvases.forEach((target) => {
      target.removeEventListener('contextlost', handleContextLost);
      target.removeEventListener('contextrestored', handleContextRestored);
    });
    boundCanvases.clear();
    for (let i = 0; i < boundLayers.length; i += 1) {
      boundLayers[i]?.off?.('beforeDraw.tcRecovery');
    }
  };
}

/**
 * 立即释放临时离屏导出 Canvas 的像素显存，避免手机浏览器/WebView 等待 GC 导致显存峰值。
 */
export function releaseOffscreenCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // ignore
  }
}
