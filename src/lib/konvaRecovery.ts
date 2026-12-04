/**
 * 移动端（尤其是 Android WebView / iOS Safari）在弹出系统文件选择器、分享面板或前后台切换后，
 * 硬件加速 2D Canvas 表面可能被系统回收/重建，导致上下文变换矩阵退回 1×（而 Konva 清屏不调用 reset()，
 * 拖动透明线网层时会只清屏左上角 1/dpr² 区域从而留下重影/拖尾）。
 * 重新触发各 Layer 的 setSize() 会按 HTML Canvas 规范复位 2D 上下文并按 pixelRatio 重建 scale 矩阵，
 * 再同步重绘即可彻底消除残影。
 */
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
    }
  }

  if (typeof stage.draw === 'function') {
    stage.draw();
  } else if (typeof stage.batchDraw === 'function') {
    stage.batchDraw();
  }
}

/**
 * 立即复位一次，并在下一动画帧再复位重绘一次（应对 Android WebView 从系统 Activity 返回后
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
