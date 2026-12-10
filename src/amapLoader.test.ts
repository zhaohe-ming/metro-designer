import {
  __resetAmapLoaderForTests,
  AMAP_KEY_REQUIRED_ERROR,
  getAmapConfig,
  loadAmap,
  testCustomAmapConnection
} from './amapLoader';
import { clearCustomAmapConfig, saveCustomAmapConfig } from './lib/amapCustomConfig';
import { GeoBounds } from './lib/geoTileMap';

function createFakeRealAmap(tag: string) {
  const createdMaps: any[] = [];
  class FakeBounds {
    sw: [number, number];
    ne: [number, number];
    constructor(sw: [number, number], ne: [number, number]) {
      this.sw = sw;
      this.ne = ne;
    }
    getSouthWest() {
      return { lng: this.sw[0], lat: this.sw[1] };
    }
    getNorthEast() {
      return { lng: this.ne[0], lat: this.ne[1] };
    }
  }
  class FakeLngLat {
    lng: number;
    lat: number;
    constructor(lng: number, lat: number) {
      this.lng = lng;
      this.lat = lat;
    }
    getLng() {
      return this.lng;
    }
    getLat() {
      return this.lat;
    }
  }
  class FakePixel {
    x: number;
    y: number;
    constructor(x: number, y: number) {
      this.x = x;
      this.y = y;
    }
  }
  class FakeRealMap {
    tag = tag;
    opts: any;
    boundsArg: any = null;
    events = new Map<string, Set<() => void>>();
    constructor(_host: HTMLElement, opts: any) {
      this.opts = opts;
      createdMaps.push(this);
    }
    getCenter() {
      return new FakeLngLat(this.opts.center[0], this.opts.center[1]);
    }
    getZoom() {
      return this.opts.zoom;
    }
    getSize() {
      return { width: 960, height: 640 };
    }
    lngLatToContainer(ll: FakeLngLat) {
      return { x: ll.lng * 10, y: ll.lat * 10 };
    }
    containerToLngLat(px: FakePixel) {
      return new FakeLngLat(px.x / 10, px.y / 10);
    }
    setBounds(b: any) {
      this.boundsArg = b;
    }
    on(event: string, fn: () => void) {
      if (!this.events.has(event)) this.events.set(event, new Set());
      this.events.get(event)!.add(fn);
    }
    off(event: string, fn: () => void) {
      this.events.get(event)?.delete(fn);
    }
    emit(event: string) {
      this.events.get(event)?.forEach((fn) => fn());
    }
    destroy() {}
  }

  return {
    sdk: {
      __tag: tag,
      Map: FakeRealMap,
      Bounds: FakeBounds,
      LngLat: FakeLngLat,
      Pixel: FakePixel
    },
    createdMaps
  };
}

describe('amapLoader BYOK lifecycle', () => {
  beforeEach(() => {
    window.localStorage.clear();
    __resetAmapLoaderForTests();
  });

  afterEach(() => {
    window.localStorage.clear();
    __resetAmapLoaderForTests();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test('未配置 Key 时拒绝加载并抛出 AMAP_KEY_REQUIRED_ERROR', async () => {
    expect(getAmapConfig().key).toBe('');
    await expect(loadAmap()).rejects.toThrow(AMAP_KEY_REQUIRED_ERROR);
  });

  test('填一次 Key 后加载不覆盖原生 window.AMap，再次加载复用缓存且坐标纠偏正常', async () => {
    saveCustomAmapConfig({
      enabled: true,
      apiKey: '  11112222333344445555666677778888 \n',
      securityJsCode: ' aaaa1111bbbb2222cccc3333dddd4444 '
    });
    expect(getAmapConfig().key).toContain('11112222333344445555666677778888');

    const fakeA = createFakeRealAmap('keyA');
    const appendSpy = jest.spyOn(document.head, 'appendChild').mockImplementation((node: any) => {
      expect(node.src).toContain('key=11112222333344445555666677778888');
      expect((window as any)._AMapSecurityConfig).toEqual({
        securityJsCode: 'aaaa1111bbbb2222cccc3333dddd4444'
      });
      (window as any).AMap = fakeA.sdk;
      setTimeout(() => node.onload?.(), 0);
      return node;
    });

    const sdk1 = await loadAmap();
    // 原生 window.AMap 保持完整，绝不被适配对象覆盖
    expect((window as any).AMap).toBe(fakeA.sdk);

    const host = document.createElement('div');
    const map1 = new sdk1.Map(host, { center: [116.391276, 39.907335], zoom: 12, style: 'normal' });
    expect(fakeA.createdMaps).toHaveLength(1);
    const centerBack = map1.getCenter();
    expect(centerBack.lng).toBeCloseTo(116.391276, 4);
    expect(centerBack.lat).toBeCloseTo(39.907335, 4);

    // setBounds 接收 GeoBounds 时转换为 GCJ-02 并交给原生 AMap.Bounds
    map1.setBounds(new GeoBounds([116.3, 39.8], [116.5, 40.0]));
    expect(fakeA.createdMaps[0].boundsArg).toBeInstanceOf(fakeA.sdk.Bounds);
    expect(fakeA.createdMaps[0].boundsArg.sw[0]).toBeGreaterThan(116.3);

    // 第二次打开其他高德底图时直接复用已加载 SDK，不再重复插 script
    const sdk2 = await loadAmap();
    expect(appendSpy).toHaveBeenCalledTimes(1);
    const map2 = new sdk2.Map(host, { center: [121.4737, 31.2304], zoom: 11, style: 'dark' });
    expect(map2.getZoom()).toBe(11);
    expect(fakeA.createdMaps).toHaveLength(2);
  });

  test('更换 Key 时清理旧 window.AMap 并重新加载新 SDK，不会递归崩溃', async () => {
    saveCustomAmapConfig({
      enabled: true,
      apiKey: '11112222333344445555666677778888',
      securityJsCode: 'sec-a-1111222233334444'
    });
    const fakeA = createFakeRealAmap('keyA');
    const fakeB = createFakeRealAmap('keyB');
    let loadCount = 0;

    jest.spyOn(document.head, 'appendChild').mockImplementation((node: any) => {
      loadCount += 1;
      // 每次加载前旧 window.AMap 已被清空
      expect((window as any).AMap).toBeUndefined();
      (window as any).AMap = loadCount === 1 ? fakeA.sdk : fakeB.sdk;
      setTimeout(() => node.onload?.(), 0);
      return node;
    });

    await loadAmap();
    expect((window as any).AMap).toBe(fakeA.sdk);

    // 切换为新 Key
    saveCustomAmapConfig({
      enabled: true,
      apiKey: '99998888777766665555444433332222',
      securityJsCode: 'sec-b-9999888877776666'
    });
    const sdkB = await loadAmap();
    expect(loadCount).toBe(2);
    expect((window as any).AMap).toBe(fakeB.sdk);

    const host = document.createElement('div');
    new sdkB.Map(host, { center: [116.39, 39.9], zoom: 12 });
    expect(fakeB.createdMaps).toHaveLength(1);
  });

  test('测试连接超时失败后不会把坏 Key 留在缓存中', async () => {
    jest.useFakeTimers();
    const fakeBad = createFakeRealAmap('bad');
    let calls = 0;
    jest.spyOn(document.head, 'appendChild').mockImplementation((node: any) => {
      calls += 1;
      (window as any).AMap = fakeBad.sdk;
      node.onload?.();
      return node;
    });

    const probePromise = testCustomAmapConnection('badkey11112222333344445555666677', 'badsec');
    // 让 loadOfficialAmapJsSdk 的 await 微任务先完成并挂上 7500ms 鉴权超时计时器
    await Promise.resolve();
    await Promise.resolve();
    jest.advanceTimersByTime(8000);
    const res = await probePromise;
    expect(res.ok).toBe(false);

    // 再次尝试同一 Key 时不应命中坏缓存，会重新触发脚本加载
    saveCustomAmapConfig({
      enabled: true,
      apiKey: 'badkey11112222333344445555666677',
      securityJsCode: 'badsec'
    });
    await loadAmap();
    expect(calls).toBe(2);
    clearCustomAmapConfig();
  });
});
