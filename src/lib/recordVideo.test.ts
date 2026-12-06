import { computeTargetVideoBitrate, recordVideoCanvas } from './recordVideo';

class FakeRecorder {
  static instances: FakeRecorder[] = [];
  static isTypeSupported = () => true;
  state = 'inactive';
  mimeType = 'video/webm';
  options?: MediaRecorderOptions;
  ondataavailable?: (event: { data: Blob }) => void;
  onstop?: () => void;
  onerror?: () => void;
  onstart?: () => void;
  constructor(_stream?: MediaStream, opts?: MediaRecorderOptions) {
    this.options = opts;
    FakeRecorder.instances.push(this);
  }
  start() { this.state = 'recording'; this.onstart?.(); }
  stop() {
    this.state = 'inactive';
    setTimeout(() => { this.ondataavailable?.({ data: new Blob(['video']) }); this.onstop?.(); }, 0);
  }
  pause() { this.state = 'paused'; }
  resume() { this.state = 'recording'; }
}

let track: EventTarget & { stop: jest.Mock };
let capture: jest.Mock;
let hidden: jest.SpyInstance;
const originalRecorder = global.MediaRecorder;
beforeEach(() => {
  jest.useFakeTimers('modern');
  FakeRecorder.instances = [];
  global.MediaRecorder = FakeRecorder as any;
  track = Object.assign(new EventTarget(), { stop: jest.fn() });
  capture = jest.fn(() => ({ getVideoTracks: () => [track], getTracks: () => [track] }));
  Object.defineProperty(HTMLCanvasElement.prototype, 'captureStream', { configurable: true, value: capture });
  hidden = jest.spyOn(document, 'hidden', 'get').mockReturnValue(false);
});
afterEach(() => {
  hidden.mockRestore();
  global.MediaRecorder = originalRecorder;
  jest.useRealTimers();
});
const record = (extra = {}) => recordVideoCanvas({
  canvas: document.createElement('canvas'), fps: 30, totalFrames: 90, drawFrame: jest.fn(), ...extra
});

test('完整录制到计划时长后才停止，并释放视频流', async () => {
  const drawFrame = jest.fn();
  const promise = record({ drawFrame });
  jest.advanceTimersByTime(1500);
  expect(FakeRecorder.instances[0].state).toBe('recording');
  expect(drawFrame.mock.calls[drawFrame.mock.calls.length - 1][0]).toBeLessThanOrEqual(45);
  jest.advanceTimersByTime(1600);
  expect((await promise).size).toBeGreaterThan(0);
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

test('编码器启动延迟不消耗片头和动画的播放时间', async () => {
  const delayedStart = jest.spyOn(FakeRecorder.prototype, 'start').mockImplementation(function (this: FakeRecorder) {
    this.state = 'recording';
    setTimeout(() => this.onstart?.(), 500);
  });
  const drawFrame = jest.fn();
  const onProgress = jest.fn();
  const promise = record({ drawFrame, onProgress });
  jest.advanceTimersByTime(500);
  expect(drawFrame.mock.calls[drawFrame.mock.calls.length - 1][0]).toBe(0);
  jest.advanceTimersByTime(2500);
  expect(FakeRecorder.instances[0].state).toBe('recording');
  jest.advanceTimersByTime(600);
  await expect(promise).resolves.toHaveProperty('type', 'video/webm');
  expect(onProgress.mock.calls[onProgress.mock.calls.length - 1][0]).toMatchObject({ totalSec: 3.5 });
  delayedStart.mockRestore();
});

test('取消会立即拒绝结果、停止录制并清理定时器', async () => {
  const controller = new AbortController();
  const promise = record({ signal: controller.signal });
  controller.abort();
  await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  jest.runOnlyPendingTimers();
  expect(FakeRecorder.instances[0].state).toBe('inactive');
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

test('编码失败与流意外结束都不能让导出一直等待', async () => {
  const errorPromise = record();
  FakeRecorder.instances[0].onerror?.();
  await expect(errorPromise).rejects.toThrow('编码失败');
  const endedPromise = record();
  track.dispatchEvent(new Event('ended'));
  await expect(endedPromise).rejects.toThrow('意外中断');
  expect(track.stop).toHaveBeenCalledTimes(2);
});

test('后台暂停不消耗动画时间，返回后继续录制', async () => {
  const onProgress = jest.fn();
  const promise = record({ onProgress });
  jest.advanceTimersByTime(1000);
  hidden.mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(FakeRecorder.instances[0].state).toBe('paused');
  jest.advanceTimersByTime(5000);
  expect(onProgress.mock.calls[onProgress.mock.calls.length - 1][0]).toMatchObject({ phase: 'paused', elapsedSec: 1 });
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event('visibilitychange'));
  jest.advanceTimersByTime(2100);
  await expect(promise).resolves.toHaveProperty('type', 'video/webm');
  expect(track.stop).toHaveBeenCalledTimes(1);
});

test('开始前已取消时不创建流；编码器初始化失败也释放流', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(record({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  expect(capture).not.toHaveBeenCalled();
  const failingRecorder = jest.fn(() => { throw new Error('constructor failed'); });
  Object.assign(failingRecorder, { isTypeSupported: () => true });
  global.MediaRecorder = failingRecorder as any;
  await expect(record()).rejects.toThrow('constructor failed');
  expect(track.stop).toHaveBeenCalledTimes(1);
});

test('支持 WebCodecs 的现代浏览器优先走离线极速 H.264 MP4 编码且不受后台暂停影响', async () => {
  jest.useRealTimers();
  const fakeAvcC = new Uint8Array([1, 0x4d, 0x00, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x4d, 0, 0x28, 1, 0, 2, 0x68, 0xee]);

  class FakeVideoFrame {
    closed = false;
    close() {
      this.closed = true;
    }
  }

  class FakeVideoEncoder {
    static isConfigSupported = jest.fn(async (cfg: any) => ({ supported: true, config: cfg }));
    state = 'unconfigured';
    encodeQueueSize = 0;
    private output: any;
    private emittedKey = false;
    constructor(init: any) {
      this.output = init.output;
    }
    configure() {
      this.state = 'configured';
    }
    encode(_frame: any, opts?: { keyFrame?: boolean }) {
      const sample = new Uint8Array([0, 0, 0, 4, opts?.keyFrame ? 0x65 : 0x41, 1, 2, 3]);
      const meta = !this.emittedKey ? { decoderConfig: { description: fakeAvcC.buffer } } : undefined;
      this.emittedKey = true;
      this.output(
        {
          type: opts?.keyFrame ? 'key' : 'delta',
          byteLength: sample.byteLength,
          copyTo: (dest: Uint8Array) => dest.set(sample)
        },
        meta
      );
    }
    async flush() {}
    close() {
      this.state = 'closed';
    }
  }

  (global as any).VideoFrame = FakeVideoFrame;
  (global as any).VideoEncoder = FakeVideoEncoder;

  try {
    const c = document.createElement('canvas');
    c.width = 1280;
    c.height = 720;
    const drawFrame = jest.fn();
    const blob = await recordVideoCanvas({ canvas: c, fps: 30, totalFrames: 15, drawFrame });
    expect(blob.type).toBe('video/mp4');
    expect(blob.size).toBeGreaterThan(100);
    expect(drawFrame).toHaveBeenCalledTimes(15);
    expect(FakeRecorder.instances).toHaveLength(0);
    // 优先请求 quality + variable VBR 高码率，而非低延迟 realtime CBR
    expect(FakeVideoEncoder.isConfigSupported).toHaveBeenCalledWith(
      expect.objectContaining({
        codec: 'avc1.64002a',
        width: 1280,
        height: 720,
        framerate: 30,
        latencyMode: 'quality',
        bitrateMode: 'variable',
        bitrate: computeTargetVideoBitrate(1280, 720, 30)
      })
    );
  } finally {
    delete (global as any).VideoFrame;
    delete (global as any).VideoEncoder;
  }
});

test('computeTargetVideoBitrate 按分辨率与帧率动态分配高清晰度码率', () => {
  expect(computeTargetVideoBitrate(1280, 720, 30)).toBe(11_000_000);
  expect(computeTargetVideoBitrate(1280, 720, 60)).toBe(17_000_000);
  expect(computeTargetVideoBitrate(1920, 1080, 30)).toBe(22_000_000);
  expect(computeTargetVideoBitrate(1920, 1080, 60)).toBe(35_000_000);
  expect(computeTargetVideoBitrate(1080, 1920, 60)).toBe(35_000_000);
  expect(computeTargetVideoBitrate(320, 240, 24)).toBeGreaterThanOrEqual(10_000_000);
  expect(computeTargetVideoBitrate(3840, 2160, 60)).toBeLessThanOrEqual(42_000_000);
});

test('WebCodecs 默认硬件编码器初始化失败时自动回退软件 quality VBR 编码', async () => {
  jest.useRealTimers();
  const fakeAvcC = new Uint8Array([1, 0x64, 0x00, 0x2a, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x2a, 1, 0, 2, 0x68, 0xee]);
  const configuredWith: any[] = [];

  class FakeVideoFrame {
    timestamp: number;
    constructor(_src: any, init: { timestamp: number }) {
      this.timestamp = init.timestamp;
    }
    close() {}
  }

  class FallbackVideoEncoder {
    static isConfigSupported = jest.fn(async (cfg: any) => ({ supported: true, config: cfg }));
    state = 'unconfigured';
    encodeQueueSize = 0;
    private output: any;
    private emittedKey = false;
    constructor(init: any) {
      this.output = init.output;
    }
    configure(cfg: any) {
      configuredWith.push(cfg);
      if (cfg.hardwareAcceleration !== 'prefer-software') {
        throw new Error('HW MFT init failed');
      }
      this.state = 'configured';
    }
    encode(frame: any, opts?: { keyFrame?: boolean }) {
      const sample = new Uint8Array([0, 0, 0, 4, opts?.keyFrame ? 0x65 : 0x41, 1, 2, 3]);
      const meta = !this.emittedKey
        ? {
            decoderConfig: {
              description: fakeAvcC.buffer,
              colorSpace: { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'bt709', fullRange: false }
            }
          }
        : undefined;
      this.emittedKey = true;
      this.output(
        {
          type: opts?.keyFrame ? 'key' : 'delta',
          timestamp: frame.timestamp,
          byteLength: sample.byteLength,
          copyTo: (dest: Uint8Array) => dest.set(sample)
        },
        meta
      );
    }
    async flush() {}
    close() {
      this.state = 'closed';
    }
  }

  (global as any).VideoFrame = FakeVideoFrame;
  (global as any).VideoEncoder = FallbackVideoEncoder;

  try {
    const c = document.createElement('canvas');
    c.width = 1920;
    c.height = 1080;
    const blob = await recordVideoCanvas({ canvas: c, fps: 60, totalFrames: 6, drawFrame: jest.fn() });
    expect(blob.type).toBe('video/mp4');
    expect(configuredWith).toHaveLength(2);
    expect(configuredWith[0].hardwareAcceleration).toBeUndefined();
    expect(configuredWith[1]).toMatchObject({
      hardwareAcceleration: 'prefer-software',
      latencyMode: 'quality',
      bitrateMode: 'variable',
      bitrate: 35_000_000
    });
    expect(FakeRecorder.instances).toHaveLength(0);
  } finally {
    delete (global as any).VideoFrame;
    delete (global as any).VideoEncoder;
  }
});
