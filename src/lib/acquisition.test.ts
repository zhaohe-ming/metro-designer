import { captureVisitAcquisition, classifySourceToken, getStoredAcquisition } from './acquisition';

describe('acquisition attribution', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  test('classifies major Chinese and global traffic channels accurately', () => {
    expect(classifySourceToken('bilibili')).toBe('bilibili');
    expect(classifySourceToken('b23.tv')).toBe('bilibili');
    expect(classifySourceToken('xhs')).toBe('xiaohongshu');
    expect(classifySourceToken('小红书')).toBe('xiaohongshu');
    expect(classifySourceToken('douyin')).toBe('douyin');
    expect(classifySourceToken('zhihu.com')).toBe('zhihu');
    expect(classifySourceToken('mp.weixin.qq.com')).toBe('wechat');
    expect(classifySourceToken('google.com')).toBe('search');
    expect(classifySourceToken('baidu.com')).toBe('search');
    expect(classifySourceToken('github.com')).toBe('github');
    expect(classifySourceToken('youtube.com')).toBe('x_social');
  });

  test('captures first-touch UTM attribution, preserves it across direct revisits, and refreshes on new UTM', () => {
    const t0 = Date.parse('2026-12-15T00:00:00.000Z');
    window.history.replaceState({}, '', '/gallery?utm_source=bilibili&utm_campaign=ep01');

    const first = captureVisitAcquisition(t0);
    expect(first?.channel).toBe('bilibili');
    expect(first?.detail).toBe('bilibili/ep01');
    expect(first?.landingPath).toBe('/gallery');

    // User returns directly next day without UTM -> original bilibili attribution must stay intact!
    window.history.replaceState({}, '', '/');
    const second = captureVisitAcquisition(t0 + 86400000);
    expect(second?.channel).toBe('bilibili');
    expect(second?.detail).toBe('bilibili/ep01');
    expect(getStoredAcquisition(t0 + 86400000).channel).toBe('bilibili');

    // User clicks a new Xiaohongshu campaign link -> refreshes to xiaohongshu
    window.history.replaceState({}, '', '/works/example-chongqing-full?utm_source=xhs&utm_campaign=cq_map');
    const third = captureVisitAcquisition(t0 + 2 * 86400000);
    expect(third?.channel).toBe('xiaohongshu');
    expect(third?.detail).toBe('xhs/cq_map');
    expect(third?.landingPath).toBe('/works');
  });
});
