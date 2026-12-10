import { lngLatToWorldPx, worldPxToLngLat } from './geoTileMap';
import {
  clearCustomAmapConfig,
  hasConfiguredCustomAmapKey,
  isCustomAmapActive,
  loadCustomAmapConfig,
  saveCustomAmapConfig,
  subscribeCustomAmapConfig
} from './amapCustomConfig';
import {
  getActiveAiBadgeLabel,
  getActiveCustomAiHeaders,
  hasActiveCustomAiKey,
  saveCustomAIConfig
} from './aiCustomConfig';

describe('geo projection, amapCustomConfig & aiCustomConfig', () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  test('Web Mercator projection roundtrips lng/lat accurately across zoom levels', () => {
    const px = lngLatToWorldPx(116.391276, 39.907335, 13);
    const back = worldPxToLngLat(px.x, px.y, 13);
    expect(back.lng).toBeCloseTo(116.391276, 5);
    expect(back.lat).toBeCloseTo(39.907335, 5);
  });

  test('custom AMap BYOK config activates only when a valid key is saved and clears cleanly', () => {
    expect(hasConfiguredCustomAmapKey()).toBe(false);
    expect(isCustomAmapActive()).toBe(false);

    saveCustomAmapConfig({
      enabled: true,
      apiKey: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4',
      securityJsCode: '11223344556677889900aabbccddeeff'
    });
    expect(hasConfiguredCustomAmapKey()).toBe(true);
    expect(isCustomAmapActive()).toBe(true);

    clearCustomAmapConfig();
    expect(hasConfiguredCustomAmapKey()).toBe(false);
    expect(isCustomAmapActive()).toBe(false);
  });

  test('custom AMap BYOK config strips whitespace/newlines and notifies same-tab + cross-tab listeners', () => {
    const onChange = jest.fn();
    const unsub = subscribeCustomAmapConfig(onChange);

    saveCustomAmapConfig({
      enabled: true,
      apiKey: ' a1b2c3d4 e5f6a1b2\nc3d4e5f6a1b2c3d4 ',
      securityJsCode: ' 11223344 55667788\r\n9900aabbccddeeff '
    });
    expect(loadCustomAmapConfig()).toEqual({
      enabled: true,
      apiKey: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4',
      securityJsCode: '11223344556677889900aabbccddeeff'
    });
    expect(onChange).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new StorageEvent('storage', { key: 'metro_custom_amap_config_v1' }));
    expect(onChange).toHaveBeenCalledTimes(2);

    // 无关 localStorage key 变更不误触
    window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated_key' }));
    expect(onChange).toHaveBeenCalledTimes(2);

    unsub();
  });

  test('custom AI config persists locally and generates request headers only when enabled', () => {
    expect(hasActiveCustomAiKey()).toBe(false);
    expect(getActiveCustomAiHeaders()).toEqual({});

    saveCustomAIConfig({
      enabled: true,
      providerId: 'siliconflow',
      apiKey: 'sk-local-user-key-12345',
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'deepseek-ai/DeepSeek-V3'
    });

    expect(hasActiveCustomAiKey()).toBe(true);
    expect(getActiveAiBadgeLabel()).toBe('自有 Key · 硅基流动');
    expect(getActiveCustomAiHeaders()).toEqual({
      'X-Custom-AI-Key': 'sk-local-user-key-12345',
      'X-Custom-AI-Base-Url': 'https://api.siliconflow.cn/v1',
      'X-Custom-AI-Model': 'deepseek-ai/DeepSeek-V3'
    });

    // Disabling keeps saved key locally for convenience without sending headers
    saveCustomAIConfig({
      enabled: false,
      providerId: 'siliconflow',
      apiKey: 'sk-local-user-key-12345',
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'deepseek-ai/DeepSeek-V3'
    });
    expect(hasActiveCustomAiKey()).toBe(false);
    expect(getActiveCustomAiHeaders()).toEqual({});
  });
});
