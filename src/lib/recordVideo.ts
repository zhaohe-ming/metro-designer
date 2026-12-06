import { videoFrameAtTime } from './videoModel';
import { addWebmDuration } from './webmDuration';
import { EncodedAvcSample, Mp4ColorSpaceMeta, muxAvcToMp4 } from './mp4Muxer';

export interface VideoExportProgress {
  phase: 'preparing' | 'recording' | 'paused' | 'finalizing';
  percent: number;
  elapsedSec: number;
  totalSec: number;
  detail?: string;
  mode?: 'webcodecs-mp4' | 'mediarecorder';
  renderedFrames?: number;
  totalFrames?: number;
  etaSec?: number;
}

function hasWebCodecsApi(): boolean {
  const g = globalThis as any;
  return typeof g.VideoEncoder === 'function' && typeof g.VideoFrame === 'function';
}

export interface DetectedVideoFormat {
  ext: 'mp4' | 'webm' | 'unsupported';
  label: string;
}

const WEBCODECS_H264_CANDIDATES = [
  'avc1.64002a', // High Profile Level 4.2 (1080p60)
  'avc1.640028', // High Profile Level 4.0 (1080p30)
  'avc1.4d002a', // Main Profile Level 4.2
  'avc1.4d0028', // Main Profile Level 4.0
  'avc1.420028', // Baseline Profile Level 4.0
  'avc1.42001f'  // Baseline Profile Level 3.1
];

const WEBCODECS_H264_HIGH_RES_CANDIDATES = [
  'avc1.640033', // High Profile Level 5.1 (>1080p auto stage)
  'avc1.4d0033', // Main Profile Level 5.1
  ...WEBCODECS_H264_CANDIDATES
];

const WEBCODECS_ENCODER_MODE_TIERS: ReadonlyArray<{
  latencyMode: 'quality' | 'realtime';
  bitrateMode?: 'variable';
}> = [
  // 离线导出优先质量模式 + VBR，避免 WebRTC 低延迟 realtime CBR 在缩放/高密度线条时出现蚊式噪点与满屏色块
  { latencyMode: 'quality', bitrateMode: 'variable' },
  { latencyMode: 'quality' },
  { latencyMode: 'realtime', bitrateMode: 'variable' },
  { latencyMode: 'realtime' }
];

/**
 * 按分辨率像素面积与帧率动态计算高清晰度导出目标码率（bps）。
 * 1080p@30 -> 22 Mbps, 1080p@60 -> 35 Mbps, 720p@30 -> 11 Mbps, 720p@60 -> 17 Mbps。
 */
export function computeTargetVideoBitrate(width: number, height: number, fps: number): number {
  const safeW = Math.max(2, Number.isFinite(width) && width > 0 ? width : 1280);
  const safeH = Math.max(2, Number.isFinite(height) && height > 0 ? height : 720);
  const safeFps = Math.max(15, Number.isFinite(fps) && fps > 0 ? fps : 30);
  const areaRatio = (safeW * safeH) / (1920 * 1080);
  const fpsFactor = Math.pow(safeFps / 30, 0.65);
  const raw = 22_000_000 * Math.pow(Math.max(0.25, areaRatio), 0.85) * fpsFactor;
  const roundedMbps = Math.round(raw / 1_000_000) * 1_000_000;
  return Math.max(10_000_000, Math.min(42_000_000, roundedMbps));
}

async function selectSupportedWebCodecsConfig(
  VideoEncoderCtor: any,
  width: number,
  height: number,
  fps: number,
  signal?: AbortSignal,
  hardwareAcceleration?: 'no-preference' | 'prefer-hardware' | 'prefer-software'
): Promise<any | null> {
  if (width < 2 || height < 2 || typeof VideoEncoderCtor?.isConfigSupported !== 'function') {
    return null;
  }
  const bitrate = computeTargetVideoBitrate(width, height, fps);
  const codecs =
    width * height > 1920 * 1080 ? WEBCODECS_H264_HIGH_RES_CANDIDATES : WEBCODECS_H264_CANDIDATES;

  for (let tierIdx = 0; tierIdx < WEBCODECS_ENCODER_MODE_TIERS.length; tierIdx += 1) {
    const tier = WEBCODECS_ENCODER_MODE_TIERS[tierIdx];
    for (let i = 0; i < codecs.length; i += 1) {
      throwIfVideoAborted(signal);
      const cfg: Record<string, unknown> = {
        codec: codecs[i],
        width,
        height,
        bitrate,
        framerate: fps,
        latencyMode: tier.latencyMode,
        avc: { format: 'avc' }
      };
      if (tier.bitrateMode) {
        cfg.bitrateMode = tier.bitrateMode;
      }
      if (hardwareAcceleration) {
        cfg.hardwareAcceleration = hardwareAcceleration;
      }
      try {
        const support = await VideoEncoderCtor.isConfigSupported(cfg);
        if (support && support.supported) {
          return support.config || cfg;
        }
      } catch {
        /* continue to next profile / tier */
      }
    }
  }
  return null;
}

/**
 * 异步探测当前浏览器在目标分辨率与帧率下实际可用的导出视频容器格式（MP4 或 WebM），
 * 用于在导出面板中如实展示本机实际输出格式，避免不支持 H.264 的环境误标 MP4。
 */
export async function detectPreferredVideoFormat(
  width: number,
  height: number,
  fps: number
): Promise<DetectedVideoFormat> {
  if (hasWebCodecsApi()) {
    const VideoEncoderCtor = (globalThis as any).VideoEncoder;
    const supportedCfg = await selectSupportedWebCodecsConfig(VideoEncoderCtor, width, height, fps);
    if (supportedCfg) {
      return { ext: 'mp4', label: 'MP4' };
    }
  }
  if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
    const mimeType = [
      'video/mp4;codecs=avc1',
      'video/mp4',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm'
    ].find((type) => MediaRecorder.isTypeSupported(type));
    if (mimeType) {
      return mimeType.startsWith('video/mp4')
        ? { ext: 'mp4', label: 'MP4' }
        : { ext: 'webm', label: 'WebM' };
    }
  }
  return { ext: 'unsupported', label: 'MP4 / WebM' };
}

export function checkVideoRecordingSupport() {
  if (hasWebCodecsApi()) {
    return 'video/mp4';
  }
  if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
    throw new Error('此浏览器不支持视频导出，请使用最新版 Chrome 或 Edge');
  }
  const mimeType = [
    'video/mp4;codecs=avc1',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm'
  ].find((type) => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw new Error('此浏览器没有可用的视频编码器，请使用最新版 Chrome 或 Edge');
  return mimeType;
}

export function throwIfVideoAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('已取消视频导出', 'AbortError');
}

function yieldFastMacrotask(): Promise<void> {
  if (typeof MessageChannel !== 'undefined') {
    return new Promise((resolve) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        ch.port1.onmessage = null;
        resolve();
      };
      ch.port2.postMessage(null);
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function tryRecordWithWebCodecsMp4(options: {
  canvas: HTMLCanvasElement;
  fps: number;
  totalFrames: number;
  drawFrame: (frame: number) => void;
  signal?: AbortSignal;
  onProgress?: (progress: VideoExportProgress) => void;
}): Promise<Blob | null> {
  if (!hasWebCodecsApi()) return null;
  const { canvas, fps, totalFrames, drawFrame, signal, onProgress } = options;
  const VideoEncoderCtor = (globalThis as any).VideoEncoder;
  const VideoFrameCtor = (globalThis as any).VideoFrame;

  const width = canvas.width;
  const height = canvas.height;
  if (width < 2 || height < 2 || typeof VideoEncoderCtor.isConfigSupported !== 'function') {
    return null;
  }

  const chosenConfig = await selectSupportedWebCodecsConfig(VideoEncoderCtor, width, height, fps, signal);
  if (!chosenConfig) return null;

  const encodeWithConfig = async (encoderConfig: any): Promise<Blob | null> => {
    const samples: EncodedAvcSample[] = [];
    let decoderDescription: Uint8Array | undefined;
    let decoderColorSpace: Mp4ColorSpaceMeta | undefined;
    let encodeError: unknown = null;

    const encoder = new VideoEncoderCtor({
      output: (chunk: any, meta?: any) => {
        const desc = meta?.decoderConfig?.description;
        if (desc && !decoderDescription) {
          decoderDescription =
            desc instanceof ArrayBuffer
              ? new Uint8Array(desc.slice(0))
              : ArrayBuffer.isView(desc)
                ? new Uint8Array(desc.buffer.slice(desc.byteOffset, desc.byteOffset + desc.byteLength))
                : undefined;
        }
        const cs = meta?.decoderConfig?.colorSpace;
        if (cs && !decoderColorSpace) {
          decoderColorSpace = {
            primaries: typeof cs.primaries === 'string' ? cs.primaries : null,
            transfer: typeof cs.transfer === 'string' ? cs.transfer : null,
            matrix: typeof cs.matrix === 'string' ? cs.matrix : null,
            fullRange: typeof cs.fullRange === 'boolean' ? cs.fullRange : null
          };
        }
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        samples.push({
          data: bytes,
          isKeyframe: chunk.type === 'key',
          timestampUs: typeof chunk.timestamp === 'number' && Number.isFinite(chunk.timestamp) ? chunk.timestamp : undefined
        });
      },
      error: (err: unknown) => {
        if (!encodeError) encodeError = err;
      }
    });

    const onAbort = () => {
      try {
        if (encoder.state !== 'closed') encoder.close();
      } catch {
        /* ignore */
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      try {
        encoder.configure(encoderConfig);
      } catch {
        return null;
      }

      const totalSec = totalFrames / fps;
      const startWallMs = performance.now();
      // 2 秒 GOP：在避免高复杂度线网 I 帧过度挤占 P 帧码率的同时保持丝滑拖拽定位
      const keyframeInterval = Math.max(fps, fps * 2);

      onProgress?.({
        phase: 'recording',
        percent: 1,
        elapsedSec: 0,
        totalSec,
        mode: 'webcodecs-mp4',
        renderedFrames: 0,
        totalFrames,
        detail: '正在编码 MP4 视频…'
      });

      for (let frame = 0; frame < totalFrames; frame += 1) {
        throwIfVideoAborted(signal);
        if (encodeError) {
          throw encodeError instanceof Error ? encodeError : new Error('硬件视频编码器异常');
        }

        drawFrame(frame);

        const timestampUs = Math.round((frame * 1_000_000) / fps);
        const durationUs = Math.round(1_000_000 / fps);
        const videoFrame = new VideoFrameCtor(canvas, { timestamp: timestampUs, duration: durationUs });
        try {
          encoder.encode(videoFrame, { keyFrame: frame === 0 || frame % keyframeInterval === 0 });
        } finally {
          videoFrame.close();
        }

        // 严格队列背压：把待编码帧控制在 <= 4 帧内，防止高速离线送帧撑爆硬件/软件编码器缓冲区引发花屏或码控失稳
        let waitLoops = 0;
        while (encoder.encodeQueueSize > 4 && waitLoops < 25 && !encodeError && !signal?.aborted) {
          waitLoops += 1;
          await new Promise<void>((resolve) => {
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              encoder.ondequeue = null;
              signal?.removeEventListener('abort', finish);
              clearTimeout(fallbackTimer);
              resolve();
            };
            const fallbackTimer = setTimeout(finish, 80);
            encoder.ondequeue = finish;
            signal?.addEventListener('abort', finish, { once: true });
          });
        }
        if (waitLoops === 0 && frame % 12 === 11) {
          await yieldFastMacrotask();
        }

        if (frame % 6 === 0 || frame === totalFrames - 1) {
          const doneCount = frame + 1;
          const ratio = doneCount / totalFrames;
          const wallSec = (performance.now() - startWallMs) / 1000;
          const etaSec = ratio > 0.03 ? Math.max(0, ((1 - ratio) / ratio) * wallSec) : undefined;
          onProgress?.({
            phase: 'recording',
            percent: Math.min(97, Math.max(1, Math.round(ratio * 96))),
            elapsedSec: doneCount / fps,
            totalSec,
            mode: 'webcodecs-mp4',
            renderedFrames: doneCount,
            totalFrames,
            etaSec,
            detail: `正在编码 MP4（${doneCount} / ${totalFrames} 帧）`
          });
        }
      }

      throwIfVideoAborted(signal);
      onProgress?.({
        phase: 'finalizing',
        percent: 98,
        elapsedSec: totalSec,
        totalSec,
        mode: 'webcodecs-mp4',
        renderedFrames: totalFrames,
        totalFrames,
        detail: '正在封装 MP4 文件头…'
      });

      await encoder.flush();
      if (encodeError) {
        throw encodeError instanceof Error ? encodeError : new Error('视频编码器冲刷失败');
      }
      throwIfVideoAborted(signal);

      if (!samples.length) {
        return null;
      }

      return muxAvcToMp4({
        width,
        height,
        fps,
        samples,
        decoderDescription,
        colorSpace: decoderColorSpace
      });
    } finally {
      signal?.removeEventListener('abort', onAbort);
      try {
        if (encoder.state !== 'closed') encoder.close();
      } catch {
        /* ignore */
      }
    }
  };

  try {
    const primaryBlob = await encodeWithConfig(chosenConfig);
    if (primaryBlob) return primaryBlob;
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw err;
    }
    if (chosenConfig.hardwareAcceleration === 'prefer-software') {
      throw err;
    }
    // 硬件编码器中途异常时自动回退至软件 H.264（同样保持 quality + VBR 高码率）
    const swConfig = await selectSupportedWebCodecsConfig(
      VideoEncoderCtor,
      width,
      height,
      fps,
      signal,
      'prefer-software'
    );
    if (swConfig) {
      const swBlob = await encodeWithConfig(swConfig);
      if (swBlob) return swBlob;
    }
    throw err;
  }

  // 默认配置 configure 返回不支持或无帧输出时，先尝试软件 H.264，再回退 MediaRecorder
  if (chosenConfig.hardwareAcceleration !== 'prefer-software') {
    const swConfig = await selectSupportedWebCodecsConfig(
      VideoEncoderCtor,
      width,
      height,
      fps,
      signal,
      'prefer-software'
    );
    if (swConfig) {
      const swBlob = await encodeWithConfig(swConfig);
      if (swBlob) return swBlob;
    }
  }
  return null;
}

export async function recordVideoCanvas(options: {
  canvas: HTMLCanvasElement;
  fps: number;
  totalFrames: number;
  drawFrame: (frame: number) => void;
  signal?: AbortSignal;
  onProgress?: (progress: VideoExportProgress) => void;
}) {
  const { canvas, fps, totalFrames, drawFrame, signal, onProgress } = options;
  throwIfVideoAborted(signal);

  // 优先走 WebCodecs 离线极速直出 H.264 MP4（提速 5~10 倍、切后台不暂停）；
  // 仅当环境支持 WebCodecs 时才进入异步探测，保持无 WebCodecs 时 MediaRecorder 同步初始化语义
  if (hasWebCodecsApi()) {
    const fastMp4 = await tryRecordWithWebCodecsMp4(options);
    if (fastMp4) {
      return fastMp4;
    }
  }

  // 自动回退：浏览器不支持 WebCodecs 时使用 MediaRecorder 实时录制
  const mimeType = checkVideoRecordingSupport();
  throwIfVideoAborted(signal);
  drawFrame(0);
  const manualCapture =
    typeof CanvasCaptureMediaStreamTrack !== 'undefined' &&
    typeof CanvasCaptureMediaStreamTrack.prototype.requestFrame === 'function';
  const stream = canvas.captureStream(manualCapture ? 0 : fps);
  try {
    const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
    if (!track) throw new Error('无法获取画布视频流');
    const fallbackBitrate = computeTargetVideoBitrate(canvas.width || 1280, canvas.height || 720, fps);
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: fallbackBitrate });
    const chunks: BlobPart[] = [];
    let recordedDurationMs = (totalFrames * 1000) / fps;
    const blob = await new Promise<Blob>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let startupTimer: ReturnType<typeof setTimeout> | undefined;
      let settled = false;
      let stopping = false;
      let started = false;
      let startedAt = performance.now();
      let recorderStartedAt = startedAt;
      let startupMs = 0;
      let elapsedBeforePause = 0;
      let paused = false;
      let lastFrame = -1;
      let lastProgressAt = -Infinity;
      const totalMs = (totalFrames * 1000) / fps;
      const elapsed = () => elapsedBeforePause + (paused ? 0 : performance.now() - startedAt);
      const report = (phase: VideoExportProgress['phase'], ms: number) =>
        onProgress?.({
          phase,
          mode: 'mediarecorder',
          percent: Math.min(99, Math.floor(((ms + startupMs) / recordedDurationMs) * 100)),
          elapsedSec: (Math.min(totalMs, ms) + startupMs) / 1000,
          totalSec: recordedDurationMs / 1000
        });
      const cleanup = () => {
        clearTimeout(timer);
        clearTimeout(startupTimer);
        signal?.removeEventListener('abort', abort);
        document.removeEventListener('visibilitychange', visibilityChanged);
        track.removeEventListener('ended', trackEnded);
      };
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
        if (recorder.state !== 'inactive') recorder.stop();
      };
      const abort = () => fail(new DOMException('已取消视频导出', 'AbortError'));
      const trackEnded = () => fail(new Error('视频流意外中断，请重新导出'));
      const tick = () => {
        if (settled || stopping || paused) return;
        try {
          const ms = elapsed();
          const { frame, done } = videoFrameAtTime(ms, fps, totalFrames);
          if (frame !== lastFrame) {
            drawFrame(frame);
            if (manualCapture) track.requestFrame();
            lastFrame = frame;
          }
          if (done) {
            stopping = true;
            report('finalizing', totalMs);
            timer = setTimeout(() => fail(new Error('视频编码器未完成保存，请重新导出')), 10_000);
            recorder.stop();
          } else {
            if (ms - lastProgressAt >= 250) {
              report('recording', ms);
              lastProgressAt = ms;
            }
            timer = setTimeout(tick, Math.max(1, ((frame + 1) * 1000) / fps - ms));
          }
        } catch (error) {
          fail(error);
        }
      };
      const visibilityChanged = () => {
        if (settled || stopping || !started) return;
        try {
          if (document.hidden && !paused) {
            elapsedBeforePause = elapsed();
            paused = true;
            clearTimeout(timer);
            recorder.pause();
            report('paused', elapsedBeforePause);
          } else if (!document.hidden && paused) {
            startedAt = performance.now();
            paused = false;
            recorder.resume();
            report('recording', elapsedBeforePause);
            tick();
          }
        } catch (error) {
          fail(error);
        }
      };
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onstart = () => {
        if (settled) return;
        clearTimeout(timer);
        clearTimeout(startupTimer);
        started = true;
        startedAt = performance.now();
        startupMs = startedAt - recorderStartedAt;
        recordedDurationMs = totalMs + startupMs;
        if (document.hidden) visibilityChanged();
        else tick();
      };
      recorder.onerror = () => fail(new Error('浏览器视频编码失败，请降低画布复杂度后重试'));
      recorder.onstop = () => {
        if (settled) return;
        if (!stopping) {
          fail(new Error('视频录制意外停止，请重新导出'));
          return;
        }
        settled = true;
        cleanup();
        const outBlob = new Blob(chunks, { type: recorder.mimeType || mimeType });
        if (!outBlob.size) reject(new Error('视频生成失败：浏览器没有录制到有效画面'));
        else resolve(outBlob);
      };
      signal?.addEventListener('abort', abort, { once: true });
      document.addEventListener('visibilitychange', visibilityChanged);
      track.addEventListener('ended', trackEnded);
      try {
        throwIfVideoAborted(signal);
        report('preparing', 0);
        startupTimer = setTimeout(() => fail(new Error('视频编码器启动超时，请重新导出')), 10_000);
        recorderStartedAt = performance.now();
        recorder.start(250);
        const warmup = () => {
          if (settled || started) return;
          try {
            drawFrame(0);
            if (manualCapture) track.requestFrame();
            timer = setTimeout(warmup, 1000 / fps);
          } catch (error) {
            fail(error);
          }
        };
        warmup();
      } catch (error) {
        fail(error);
      }
    });
    throwIfVideoAborted(signal);
    const result = blob.type.includes('webm') ? await addWebmDuration(blob, recordedDurationMs) : blob;
    throwIfVideoAborted(signal);
    return result;
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}
