import { detectClientPlatform } from './analyticsClient';

export type AcquisitionChannel =
  | 'bilibili'
  | 'xiaohongshu'
  | 'douyin'
  | 'zhihu'
  | 'wechat'
  | 'weibo'
  | 'qq'
  | 'search'
  | 'github'
  | 'x_social'
  | 'desktop_app'
  | 'android_app'
  | 'referral'
  | 'direct';

export interface StoredAcquisition {
  channel: AcquisitionChannel;
  detail: string;
  landingPath: '/' | '/gallery' | '/works' | '/other';
  platform: 'web_desktop' | 'web_mobile' | 'windows' | 'android';
  capturedAt: number;
}

const STORAGE_KEY = 'transitcanvas_acq_v1';
const ATTRIBUTION_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const SELF_HOSTS = new Set([
  'transitcanvas.com',
  'www.transitcanvas.com',
  'api.transitcanvas.com',
  'localhost',
  '127.0.0.1'
]);

function normalizeHost(raw: string): string {
  const s = (raw || '').trim().toLowerCase();
  if (!s) return '';
  try {
    const u = new URL(s.includes('://') ? s : `https://${s}`);
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function classifySourceToken(raw: string): AcquisitionChannel | '' {
  const s = (raw || '').trim().toLowerCase();
  if (!s) return '';
  if (/^(bili|bilibili|b23|b站)/.test(s) || s.includes('bilibili') || s === 'b23.tv') return 'bilibili';
  if (/^(xhs|red|xiaohongshu|小红书)/.test(s) || s.includes('xiaohongshu') || s.includes('xhslink')) return 'xiaohongshu';
  if (/^(dy|douyin|tiktok|抖音)/.test(s) || s.includes('douyin') || s.includes('tiktok')) return 'douyin';
  if (/^(zhihu|知乎)/.test(s) || s.includes('zhihu')) return 'zhihu';
  if (/^(wx|wechat|weixin|微信|mp\.weixin)/.test(s) || s.includes('weixin') || s.includes('wechat')) return 'wechat';
  if (/^(wb|weibo|微博)/.test(s) || s.includes('weibo') || s === 't.cn') return 'weibo';
  if (/^(qq|qzone|tieba|贴吧|qq群)/.test(s) || s.includes('qzone') || s.includes('tieba.baidu') || s.includes('qun.qq')) return 'qq';
  if (
    /^(google|bing|baidu|sogou|so|duckduckgo|yandex|yahoo|search|seo)/.test(s) ||
    /(^|\.)(google|bing|baidu|sogou|so|duckduckgo|yandex|yahoo)\./.test(s)
  ) {
    return 'search';
  }
  if (/^(gh|github)/.test(s) || s.includes('github')) return 'github';
  if (
    /^(x|twitter|reddit|youtube|yt|discord|telegram|tg)/.test(s) ||
    s === 't.co' ||
    s === 'x.com' ||
    s === 'youtu.be' ||
    s.includes('twitter.') ||
    s.includes('reddit.') ||
    s.includes('youtube.')
  ) {
    return 'x_social';
  }
  if (s === 'windows' || s === 'desktop' || s === 'electron') return 'desktop_app';
  if (s === 'android' || s === 'apk') return 'android_app';
  return '';
}

function sanitizeDetail(raw: string): string {
  return (raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:/-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-:/]+|[-:/]+$/g, '')
    .slice(0, 64);
}

function classifyLandingPath(pathname: string): StoredAcquisition['landingPath'] {
  const p = (pathname || '/').trim().toLowerCase();
  if (!p || p === '/' || p === '/index.html') return '/';
  if (p === '/gallery' || p.startsWith('/gallery/')) return '/gallery';
  if (p === '/works' || p.startsWith('/works/')) return '/works';
  return '/other';
}

function detectCurrentVisitAcquisition(nowMs = Date.now()): {
  acquisition: StoredAcquisition;
  hasExplicitCampaign: boolean;
  hasExternalReferrer: boolean;
} {
  const platform = detectClientPlatform();
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';
  const search = typeof window !== 'undefined' ? window.location.search : '';
  const referrer = typeof document !== 'undefined' ? document.referrer || '' : '';
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';

  const params = new URLSearchParams(search);
  const utmSource = (params.get('utm_source') || params.get('ref') || params.get('from') || '').trim();
  const utmCampaign = (params.get('utm_campaign') || params.get('utm_content') || '').trim();

  const refHost = normalizeHost(referrer);
  const isExternalRef = Boolean(
    refHost && !SELF_HOSTS.has(refHost) && !refHost.endsWith('.transitcanvas.com')
  );

  let channel: AcquisitionChannel = 'direct';
  let detail = '';

  if (utmSource) {
    channel = classifySourceToken(utmSource) || 'referral';
    detail = sanitizeDetail(utmCampaign ? `${utmSource}/${utmCampaign}` : utmSource);
  } else if (isExternalRef) {
    channel = classifySourceToken(refHost) || 'referral';
    detail = sanitizeDetail(refHost);
  } else if (platform === 'windows') {
    channel = 'desktop_app';
  } else if (platform === 'android') {
    channel = 'android_app';
  } else if (/MicroMessenger/i.test(ua)) {
    channel = 'wechat';
    detail = 'weixin-inapp';
  } else if (/\bQQ\//i.test(ua)) {
    channel = 'qq';
    detail = 'qq-inapp';
  } else if (/BiliApp/i.test(ua)) {
    channel = 'bilibili';
    detail = 'bili-inapp';
  } else if (/xhsdiscover|XiaoHongShu/i.test(ua)) {
    channel = 'xiaohongshu';
    detail = 'xhs-inapp';
  } else if (/aweme|BytedanceWebview/i.test(ua)) {
    channel = 'douyin';
    detail = 'douyin-inapp';
  }

  return {
    acquisition: {
      channel,
      detail,
      landingPath: classifyLandingPath(pathname),
      platform,
      capturedAt: nowMs
    },
    hasExplicitCampaign: Boolean(utmSource),
    hasExternalReferrer: isExternalRef
  };
}

/**
 * 在应用首屏启动时捕获并持久化 30 天归因窗口的首次来源（若带新 UTM 参数或从外部来源覆盖掉旧 direct 记录则刷新）。
 */
export function captureVisitAcquisition(nowMs = Date.now()): StoredAcquisition | null {
  if (typeof window === 'undefined') return null;
  const { acquisition, hasExplicitCampaign, hasExternalReferrer } = detectCurrentVisitAcquisition(nowMs);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const existing = JSON.parse(raw) as Partial<StoredAcquisition>;
      const validExisting =
        existing &&
        typeof existing.channel === 'string' &&
        typeof existing.capturedAt === 'number' &&
        nowMs - existing.capturedAt <= ATTRIBUTION_WINDOW_MS;
      if (validExisting) {
        // 已有有效来源时：仅当新访问明确带推广 UTM，或旧记录是 direct 而新访问有真实外部引荐时才刷新
        const shouldRefresh =
          hasExplicitCampaign ||
          (existing.channel === 'direct' && (hasExternalReferrer || acquisition.channel !== 'direct'));
        if (!shouldRefresh) {
          return {
            channel: existing.channel as AcquisitionChannel,
            detail: String(existing.detail || ''),
            landingPath: classifyLandingPath(String(existing.landingPath || '/')),
            platform: detectClientPlatform(),
            capturedAt: existing.capturedAt as number
          };
        }
      }
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(acquisition));
  } catch {
    /* localStorage 不可用时降级返回当前捕获结果 */
  }
  return acquisition;
}

export function getStoredAcquisition(nowMs = Date.now()): StoredAcquisition {
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StoredAcquisition>;
        if (
          parsed &&
          typeof parsed.channel === 'string' &&
          typeof parsed.capturedAt === 'number' &&
          nowMs - parsed.capturedAt <= ATTRIBUTION_WINDOW_MS
        ) {
          return {
            channel: parsed.channel as AcquisitionChannel,
            detail: String(parsed.detail || ''),
            landingPath: classifyLandingPath(String(parsed.landingPath || '/')),
            platform: detectClientPlatform(),
            capturedAt: parsed.capturedAt
          };
        }
      }
    } catch {
      /* ignore */
    }
  }
  return detectCurrentVisitAcquisition(nowMs).acquisition;
}
