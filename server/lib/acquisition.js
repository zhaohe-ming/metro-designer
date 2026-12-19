'use strict';

/**
 * 统一的注册来源归因归一化模块（无 PII、低基数白名单）：
 * 将 UTM / ref 参数、外部 Referer 域名、客户端环境归类到标准渠道桶，
 * 既支持推广链接精准归因（如 ?utm_source=bilibili&utm_campaign=ep01），
 * 也支持无参数自然流量的自动域名识别。
 */
const ALLOWED_ACQUISITION_CHANNELS = new Set([
  'bilibili',
  'xiaohongshu',
  'douyin',
  'zhihu',
  'wechat',
  'weibo',
  'qq',
  'search',
  'github',
  'x_social',
  'desktop_app',
  'android_app',
  'referral',
  'direct'
]);

const ALLOWED_REGISTER_PLATFORMS = new Set([
  'web_desktop',
  'web_mobile',
  'windows',
  'android'
]);

const ALLOWED_LANDING_BUCKETS = new Set(['/', '/gallery', '/works', '/other']);

const SELF_HOSTS = new Set([
  'transitcanvas.com',
  'www.transitcanvas.com',
  'api.transitcanvas.com',
  'localhost',
  '127.0.0.1'
]);

function normalizeHost(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let host = raw.trim().toLowerCase();
  if (!host) return '';
  try {
    if (host.includes('://')) {
      host = new URL(host).hostname.toLowerCase();
    } else if (host.includes('/')) {
      host = host.split('/')[0].toLowerCase();
    }
  } catch {
    return '';
  }
  host = host.replace(/^www\./, '').replace(/:\d+$/, '');
  if (!/^[a-z0-9.-]{2,80}$/.test(host)) return '';
  return host;
}

function classifySourceToken(token) {
  const s = String(token || '').trim().toLowerCase();
  if (!s) return '';
  if (ALLOWED_ACQUISITION_CHANNELS.has(s)) return s;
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

function sanitizeDetail(raw) {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:/-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-:/]+|[-:/]+$/g, '')
    .slice(0, 64);
  return cleaned;
}

function normalizeLandingPath(raw) {
  if (typeof raw !== 'string') return '';
  const p = raw.trim().toLowerCase().split('?')[0].split('#')[0];
  if (!p || p === '/' || p === '/index.html') return '/';
  if (p === '/gallery' || p.startsWith('/gallery/')) return '/gallery';
  if (p === '/works' || p.startsWith('/works/')) return '/works';
  return '/other';
}

function normalizePlatform(raw) {
  const s = String(raw || '').trim();
  return ALLOWED_REGISTER_PLATFORMS.has(s) ? s : '';
}

function inferFromHeaders(req) {
  const referer = String(req?.headers?.referer || req?.headers?.referrer || '').trim();
  const ua = String(req?.headers?.['user-agent'] || '');
  const host = normalizeHost(referer);
  if (host && !SELF_HOSTS.has(host) && !host.endsWith('.transitcanvas.com')) {
    const ch = classifySourceToken(host) || 'referral';
    return { channel: ch, detail: sanitizeDetail(host) };
  }
  if (/MicroMessenger/i.test(ua)) return { channel: 'wechat', detail: 'weixin-inapp' };
  if (/\bQQ\//i.test(ua)) return { channel: 'qq', detail: 'qq-inapp' };
  if (/BiliApp/i.test(ua)) return { channel: 'bilibili', detail: 'bili-inapp' };
  if (/xhsdiscover|XiaoHongShu/i.test(ua)) return { channel: 'xiaohongshu', detail: 'xhs-inapp' };
  if (/aweme|BytedanceWebview/i.test(ua)) return { channel: 'douyin', detail: 'douyin-inapp' };
  return { channel: 'direct', detail: '' };
}

/**
 * 服务端最终归因清洗：接受前端首触归因载荷，严格白名单校验，缺失时安全回退到 HTTP Header 推断。
 */
function sanitizeRegistrationAcquisition(rawAcquisition, req) {
  const acq = rawAcquisition && typeof rawAcquisition === 'object' && !Array.isArray(rawAcquisition)
    ? rawAcquisition
    : null;

  const platform = normalizePlatform(acq?.platform);
  const landing = normalizeLandingPath(acq?.landingPath || acq?.landing);
  let channel = '';
  let detail = '';

  if (acq) {
    const rawChannel = String(acq.channel || '').trim();
    const rawUtmSource = String(acq.utmSource || '').trim();
    const rawUtmCampaign = String(acq.utmCampaign || '').trim();
    const rawDetail = String(acq.detail || '').trim();
    const rawRefHost = normalizeHost(acq.referrerHost || acq.referrer || '');

    if (rawChannel) {
      channel = classifySourceToken(rawChannel);
    }
    if (!channel && rawUtmSource) {
      channel = classifySourceToken(rawUtmSource) || 'referral';
    }
    if (!channel && rawRefHost && !SELF_HOSTS.has(rawRefHost) && !rawRefHost.endsWith('.transitcanvas.com')) {
      channel = classifySourceToken(rawRefHost) || 'referral';
    }

    if (rawDetail) {
      detail = sanitizeDetail(rawDetail);
    } else if (rawUtmSource && rawUtmCampaign) {
      detail = sanitizeDetail(`${rawUtmSource}/${rawUtmCampaign}`);
    } else if (rawUtmCampaign) {
      detail = sanitizeDetail(rawUtmCampaign);
    } else if (rawUtmSource) {
      detail = sanitizeDetail(rawUtmSource);
    } else if (rawRefHost && !SELF_HOSTS.has(rawRefHost) && !rawRefHost.endsWith('.transitcanvas.com')) {
      detail = sanitizeDetail(rawRefHost);
    }
  }

  if (!channel) {
    if (platform === 'windows') {
      channel = 'desktop_app';
    } else if (platform === 'android') {
      channel = 'android_app';
    } else {
      const inferred = inferFromHeaders(req);
      channel = inferred.channel;
      if (!detail && inferred.detail) detail = inferred.detail;
    }
  }

  if (!ALLOWED_ACQUISITION_CHANNELS.has(channel)) {
    channel = 'direct';
  }

  return {
    registerSource: channel,
    registerSourceDetail: detail,
    registerLanding: ALLOWED_LANDING_BUCKETS.has(landing) ? landing : '',
    registerPlatform: platform
  };
}

module.exports = {
  ALLOWED_ACQUISITION_CHANNELS,
  ALLOWED_REGISTER_PLATFORMS,
  classifySourceToken,
  sanitizeRegistrationAcquisition
};
