const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const ai = require('./lib/ai');
const { createTileProxyHandler } = require('./lib/tileProxy');
const { hasResendKey, APP_BASE_URL, sendFeedbackNotificationEmail } = require('./lib/email');
const { DEFAULT_MAP_SETTINGS } = require('./lib/mapSettings');
const { createStorage } = require('./lib/storage');
const { buildPgSslConfig } = require('./lib/pgSsl');
const { resolveGalleryAdmins } = require('./lib/galleryAccess');
const { createMembershipService } = require('./lib/membership');
const { createEmailSendGuard, createAiUsageStore } = require('./lib/abuseGuard');
const { createAnalyticsService } = require('./lib/analytics');
const { createFeedbackService } = require('./lib/feedback');
const registerAuthRoutes = require('./routes/auth');
const registerAiRoutes = require('./routes/ai');
const registerMapRoutes = require('./routes/maps');
const registerMembershipRoutes = require('./routes/membership');
const registerAnalyticsRoutes = require('./routes/analytics');
const registerFeedbackRoutes = require('./routes/feedback');

const app = express();
const PORT = process.env.PORT || 4000;

// ── 速率限制 + 自动封禁策略 ────────────────────────────────────────────────
// 触发任何一个速率限制器 = 一次 'rate_429' violation
// 登录失败 = 一次 'login_fail' violation
// 24 小时内 violation 累计达 BAN_THRESHOLD 自动拉黑 IP 24 小时
const VIOLATION_WINDOW_MS = 24 * 60 * 60 * 1000;
const BAN_DURATION_MS = 24 * 60 * 60 * 1000;
const BAN_THRESHOLD = 50;          // 登录失败 / 限流触发数量阈值（24h 内）
const VIOLATION_KEEP_MS = 7 * 24 * 60 * 60 * 1000; // 老 violation 7 天清理
const RAW_JWT_SECRET = (process.env.JWT_SECRET || '').trim();
if (!RAW_JWT_SECRET) {
  if (process.env.NODE_ENV === 'production') {
    // 生产环境强制要求；否则签出的 token 一旦默认值泄露就等于敞开后门
    console.error('[FATAL] JWT_SECRET must be set in production');
    process.exit(1);
  }
  console.warn(
    '[WARN] JWT_SECRET is not set. Falling back to a random per-process secret. ' +
    'All issued tokens will be invalidated on restart. Set JWT_SECRET in .env to persist sessions.'
  );
}
const JWT_SECRET = RAW_JWT_SECRET || crypto.randomBytes(48).toString('hex');
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN || '';
const DATABASE_URL = process.env.DATABASE_URL || '';
const AMAP_WEB_SERVICE_KEY = process.env.AMAP_WEB_SERVICE_KEY || '';
const DATA_DIR = process.env.METRO_DATA_DIR || path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');
// 头像图片以 dataURL 形式落库，限一个合理上限避免拖慢用户列表/me 接口
const MAX_AVATAR_LENGTH = 200_000; // ≈ 150KB 二进制

// ── 邮箱验证 / 找回密码 token ────────────────────────────────────────────
const EMAIL_TOKEN_TTL_MS = 15 * 60 * 1000;
// 升级 JWT 用：legacy 手机号用户登录后拿到的 short-lived token，只能调 /api/auth/upgrade-email
const UPGRADE_TOKEN_TTL = '15m';

console.log(`[email] provider=${hasResendKey() ? 'resend' : 'console-fallback'} app_base=${APP_BASE_URL}`);
console.log(`[ai] provider=${ai.hasKey() ? `deepseek (${ai.DEEPSEEK_MODEL})` : 'disabled'}`);

const allowedOrigins = FRONTEND_ORIGIN
  ? FRONTEND_ORIGIN.split(',').map(origin => origin.trim()).filter(Boolean)
  : [];

const pgPool = DATABASE_URL
  ? new Pool({
      connectionString: DATABASE_URL,
      max: Number(process.env.PG_POOL_MAX) || 15,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      ssl: buildPgSslConfig()
    })
  : null;
if (pgPool) {
  // 防止云端 Postgres（Render / Neon / Supabase）回收空闲连接时触发未捕获 error 事件导致进程崩溃
  pgPool.on('error', (err) => {
    console.error('[pg] unexpected idle client error:', err?.message || err);
  });
}
process.on('unhandledRejection', (reason) => {
  console.error('[process] unhandledRejection:', reason);
});

// Render / Vercel 都把流量走代理，req.ip 必须信任 X-Forwarded-For 第一跳，
// 否则所有限流器看到的都是 127.0.0.1 / 0.0.0.0 等同形同虚设。
// 注意：只信任 1 跳，多层代理需手动调整。
app.set('trust proxy', 1);

// 安全 HTTP headers：X-Content-Type-Options / X-Frame-Options / HSTS / Referrer-Policy 等。
// 后端只返回 JSON，CSP 默认配置不会阻挡前端（前端 HTML 由 Vercel 单独 serve），
// 所以放心用默认；contentSecurityPolicy 留默认（仅影响 JSON 响应）。
app.use(helmet({
  // crossOriginResourcePolicy: 'same-site' 会阻止跨域 fetch 拿 amap proxy 图片，
  // 而 amap proxy 必须能被前端跨域取，所以放松到 cross-origin。
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error('Not allowed by CORS'));
  },
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Custom-AI-Key',
    'X-Custom-AI-Base-Url',
    'X-Custom-AI-Model'
  ],
  exposedHeaders: ['X-Request-Id', 'X-AI-Quota-Limit', 'X-AI-Quota-Remaining']
}));
// 轻量内置 JSON Gzip 压缩（无需额外外部依赖；对 >1.5KB 的 JSON 响应自动压缩约 80%+，自动跳过 SSE 流）
app.use((req, res, next) => {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!/\bgzip\b/i.test(acceptEncoding)) return next();
  const rawJson = res.json.bind(res);
  res.json = (body) => {
    const contentType = String(res.getHeader('Content-Type') || '');
    if (contentType.includes('text/event-stream') || res.headersSent) {
      return rawJson(body);
    }
    const serialized = JSON.stringify(body);
    if (!serialized || Buffer.byteLength(serialized, 'utf8') < 1536) {
      return rawJson(body);
    }
    try {
      const gz = zlib.gzipSync(Buffer.from(serialized, 'utf8'), { level: zlib.constants.Z_BEST_SPEED });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      return res.send(gz);
    } catch {
      return rawJson(body);
    }
  };
  next();
});
// body limit 收紧到 1MB：avatar 上限 200KB，地图 payload 历史上不超过几百 KB。
// 真有大数据需求再单独走分块或专用 endpoint。
app.use(express.json({ limit: '4mb' }));

// 每个请求生成 requestId，500 时透出去方便定位日志
app.use((req, res, next) => {
  req.requestId = crypto.randomBytes(6).toString('hex');
  res.setHeader('X-Request-Id', req.requestId);
  next();
});

const asyncHandler = fn => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};


const {
  ensureJsonDb,
  readJsonDb,
  writeJsonDb,
  toIsoDate,
  normalizePhone,
  normalizeEmail,
  sanitizeUser,
  hashToken,
  ensurePgSchema,
  storage
} = createStorage({
  pgPool,
  dataDir: DATA_DIR,
  dbPath: DB_PATH,
  violationKeepMs: VIOLATION_KEEP_MS
});

// 会话版本短缓存（TTL 15s）：每次鉴权校验 payload.tv === user.tokenVersion，改密/重置密码立即失效缓存。
const TOKEN_VERSION_CACHE_TTL_MS = 15_000;
const tokenVersionCache = new Map();

function invalidateTokenVersionCache(userId) {
  if (userId !== undefined && userId !== null) {
    tokenVersionCache.delete(String(userId));
  }
}

async function getCurrentUserTokenVersion(userId) {
  const key = String(userId || '');
  if (!key) return null;
  const now = Date.now();
  const cached = tokenVersionCache.get(key);
  if (cached && cached.expiresAt > now) return cached.tv;
  const user = await storage.findUserById(key);
  if (!user) {
    tokenVersionCache.delete(key);
    return null;
  }
  const tv = Number.isInteger(Number(user.tokenVersion)) && Number(user.tokenVersion) >= 1 ? Number(user.tokenVersion) : 1;
  if (tokenVersionCache.size > 5000) {
    tokenVersionCache.delete(tokenVersionCache.keys().next().value);
  }
  tokenVersionCache.set(key, { tv, expiresAt: now + TOKEN_VERSION_CACHE_TTL_MS });
  return tv;
}

async function verifyLoginPayload(payload) {
  if (!payload || !payload.userId) return false;
  if (payload.purpose && payload.purpose !== 'login') return false;
  const currentTv = await getCurrentUserTokenVersion(payload.userId);
  if (currentTv === null) return false;
  const tokenTv = Number.isInteger(Number(payload.tv)) && Number(payload.tv) >= 1 ? Number(payload.tv) : 1;
  return tokenTv === currentTv;
}

async function auth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) return res.status(401).json({ message: '未登录' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    // 兼容 purpose 缺省的旧 token；新签出的都有 purpose='login'。
    // 升级专用 token（purpose='upgrade'）禁止访问业务接口。
    if (payload.purpose && payload.purpose !== 'login') {
      return res.status(401).json({ message: '当前会话不允许访问该资源' });
    }
    const valid = await verifyLoginPayload(payload);
    if (!valid) {
      return res.status(401).json({ code: 'SESSION_REVOKED', message: '登录会话已失效（可能已修改或重置密码），请重新登录' });
    }
    req.userId = payload.userId;
    storage.touchUserLastActive(req.userId).catch(() => {});
    analytics?.recordDailyActiveUser?.(req.userId).catch(() => {});
    next();
  } catch (_e) {
    return res.status(401).json({ message: '登录已过期' });
  }
}

// 升级专用：只用在 /api/auth/upgrade-email 上，必须是 purpose='upgrade' 的短期 token
function authUpgrade(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) return res.status(401).json({ message: '缺少升级令牌' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    if (payload.purpose !== 'upgrade') {
      return res.status(401).json({ message: '令牌用途不匹配' });
    }
    req.userId = payload.userId;
    storage.touchUserLastActive(req.userId).catch(() => {});
    analytics?.recordDailyActiveUser?.(req.userId).catch(() => {});
    next();
  } catch (_e) {
    return res.status(401).json({ message: '升级令牌已过期，请重新登录' });
  }
}

// ── 输入校验工具 ──────────────────────────────────────────────────────────
// 长度上限保护两件事：1) bcrypt 72 字节静默截断 → 我们直接拒绝 >128；
// 2) JSON body 内逻辑字段不应单独超过 1KB，避免下游 storage 被滥用。
const validatePhone = (raw) => {
  const v = normalizePhone(raw);
  if (!/^\d{6,15}$/.test(v)) return { ok: false, message: '手机号格式无效' };
  return { ok: true, value: v };
};
const validatePassword = (raw) => {
  const v = String(raw || '');
  if (v.length < 6) return { ok: false, message: '密码至少 6 位' };
  if (v.length > 128) return { ok: false, message: '密码过长（≤128）' };
  return { ok: true, value: v };
};
const validateUsername = (raw) => {
  const v = String(raw || '').trim();
  if (!v) return { ok: false, message: '昵称必填' };
  if ([...v].length > 32) return { ok: false, message: '昵称过长（≤32）' };
  return { ok: true, value: v };
};
// 邮箱：简单 RFC 兼容正则，过滤明显畸形；最终以发邮件能不能到为准。
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const validateEmail = (raw) => {
  const v = normalizeEmail(raw);
  if (!v) return { ok: false, message: '邮箱必填' };
  if (v.length > 254) return { ok: false, message: '邮箱过长' };
  if (!EMAIL_RE.test(v)) return { ok: false, message: '邮箱格式无效' };
  return { ok: true, value: v };
};

// 发主登录 token（30d）和"升级专用"短期 token（15m）分开签：
// 升级 token 只能调 /api/auth/upgrade-email，不能拿来访问 /api/maps 等业务接口。
function signLoginToken(userId, tokenVersion = 1) {
  const tv = Number.isInteger(Number(tokenVersion)) && Number(tokenVersion) >= 1 ? Number(tokenVersion) : 1;
  return jwt.sign({ userId, purpose: 'login', tv }, JWT_SECRET, { expiresIn: '30d' });
}
function signUpgradeToken(userId) {
  return jwt.sign({ userId, purpose: 'upgrade' }, JWT_SECRET, { expiresIn: UPGRADE_TOKEN_TTL });
}

// ── 拉黑检查 + 违规计数升级到 BAN ─────────────────────────────────────────
// 进程内缓存封禁查询结果（TTL 30s），避免刷列表/封面图时每个 HTTP 请求都打一次数据库。
const BAN_CACHE_TTL_MS = 30_000;
const banLookupCache = new Map(); // key -> { ban, expiresAt }

const clientKey = (req) => req.ip || req.headers['x-forwarded-for']?.split(',')[0]?.trim() || 'unknown';

async function getCachedActiveBan(key) {
  if (!key) return null;
  const now = Date.now();
  const cached = banLookupCache.get(key);
  if (cached && cached.expiresAt > now) {
    if (cached.ban && new Date(cached.ban.unbanAt).getTime() <= now) {
      banLookupCache.delete(key);
    } else {
      return cached.ban;
    }
  }
  const ban = await storage.findActiveBan(key);
  if (banLookupCache.size > 5000) {
    banLookupCache.delete(banLookupCache.keys().next().value);
  }
  banLookupCache.set(key, { ban, expiresAt: now + BAN_CACHE_TTL_MS });
  return ban;
}

async function banCheck(req, res, next) {
  const key = clientKey(req);
  const ban = await getCachedActiveBan(key);
  if (ban) {
    const retryAfterSec = Math.max(1, Math.ceil((new Date(ban.unbanAt).getTime() - Date.now()) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    return res.status(403).json({
      message: '请求过于频繁，已被临时限制访问，请稍后再试',
      unbanAt: ban.unbanAt
    });
  }
  next();
}

// 记录一次违规事件；若 24h 内累计达 BAN_THRESHOLD，自动开 24h 封禁。
async function escalateViolation(scope, key, req) {
  await storage.recordViolation(scope, key);
  const count = await storage.countRecentViolations(key, VIOLATION_WINDOW_MS);
  if (count >= BAN_THRESHOLD) {
    const existing = await storage.findActiveBan(key);
    if (!existing) {
      const created = await storage.createBan(key, `${scope}_threshold_${count}_in_24h`, BAN_DURATION_MS);
      if (created) banLookupCache.set(key, { ban: created, expiresAt: Date.now() + BAN_CACHE_TTL_MS });
      console.warn(`[rate] auto-ban key=${key} after ${count} violations (reqId=${req?.requestId || '-'})`);
    }
  }
}

// ── 速率限制器 ────────────────────────────────────────────────────────────
// 命中 429 后通过 handler 回调记录一次 'rate_429' violation 并尝试升级到封禁。
const buildLimiter = (options) => rateLimit({
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  // express-rate-limit v7 在 trust proxy 设置不当时会报错。我们已 app.set('trust proxy', 1)
  validate: { trustProxy: false }, // 已自行处理，关掉它自己的 X-Forwarded-For 警告
  handler: async (req, res /* next, options */) => {
    const key = clientKey(req);
    // 不要 await，让响应尽快回出去；记录失败也只是丢一条日志
    escalateViolation('rate_429', key, req).catch(() => {});
    res.status(429).json({
      message: '请求过于频繁，请稍后重试',
      requestId: req.requestId
    });
  },
  ...options
});

// /api/auth/login + /register + /forgot-password：10 次 / 15 分钟 / IP
const authLimiter = buildLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
// PUT /api/me：30 次 / 15 分钟 / 用户（按 userId 限，未登录场景退化到 IP）
const meLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyGenerator: (req) => req.userId || clientKey(req)
});
// AMap 静态地图代理：60 次 / 15 分钟 / 用户。保 amap 配额。
const amapLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyGenerator: (req) => req.userId || clientKey(req)
});
// 全局兜底：每个 IP 每 5 分钟最多 300 次（跳过独立受 tileLimiter 管控的开源地图瓦片路由，避免缩放地图误伤限流）
const globalLimiter = buildLimiter({
  windowMs: 5 * 60 * 1000,
  max: 300,
  skip: (req) => req.path.startsWith('/api/basemap/tile/')
});
// 跨设备验证轮询：前端每 5 秒查一次"我这个会话验证好了没"，所以 1 分钟里有上限 12 次正常请求。
// 设 60/min/IP 给点裕量；触发限流照样记 violation。
const pollLimiter = buildLimiter({ windowMs: 60 * 1000, max: 60 });
// AI 接口：每用户 30 次 / 15 分钟。超出走 429 触发自动封禁累计。
// 单次 prompt 后端会强制截到合理长度，所以这里只控频次不控字符。
const aiLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyGenerator: (req) => req.userId || clientKey(req)
});
// 邀请码核验与兑换防暴力猜码：10 次 / 15 分钟 / (用户 + IP)
const inviteLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: (req) => `${req.userId || ''}:${clientKey(req)}`
});
// 云端地图写操作频控：60 次 / 5 分钟 / 用户，防止恶意灌库
const mapWriteLimiter = buildLimiter({
  windowMs: 5 * 60 * 1000,
  max: 60,
  keyGenerator: (req) => req.userId || clientKey(req)
});
// 轻量聚合埋点上报频控：60 次 / 分钟 / IP，防止异常刷计数
const analyticsLimiter = buildLimiter({ windowMs: 60 * 1000, max: 60 });
// 反馈提交频控：每 IP / 10 分钟最多 5 条，防止垃圾反馈灌库
const feedbackLimiter = buildLimiter({ windowMs: 10 * 60 * 1000, max: 5 });
const emailSendGuard = createEmailSendGuard();
const aiUsageStore = createAiUsageStore({ pgPool, ensurePgSchema, readJsonDb, writeJsonDb });

// 顺序：requestId → 拉黑检查 → 全局兜底限流 → 业务路由
app.use(banCheck);
app.use(globalLimiter);

// 每 30 分钟跑一次清理（删过期 ban + 7 天前的 violation + 过期 AI 日用量）
setInterval(() => {
  storage.cleanupExpired().catch(() => {});
  storage.cleanupExpiredEmailTokens().catch(() => {});
  aiUsageStore.cleanupOldUsage().catch(() => {});
}, 30 * 60 * 1000).unref();

app.get('/api/health', asyncHandler(async (_req, res) => {
  let dbOk = true;
  if (pgPool) {
    try {
      await pgPool.query('SELECT 1');
    } catch {
      dbOk = false;
    }
  }
  res.status(dbOk ? 200 : 503).json({
    ok: dbOk,
    uptimeSec: Math.round(process.uptime()),
    storage: pgPool ? 'postgres' : 'json',
    features: {
      galleryModeration: require('./lib/galleryAccess').resolveGalleryAdmins(process.env.GALLERY_ADMIN_EMAILS).size > 0,
      worksGallery: true,
      guestDraftImport: true,
      openTileProxy: true,
      officialAi: ai.hasKey(),
      customAiByok: true,
      amapStaticMap: Boolean(AMAP_WEB_SERVICE_KEY)
    }
  });
}));

// 免 Key 开源地理底图瓦片缓存代理（每 IP/用户 15 分钟内允许充足的瓦片浏览请求）
const tileLimiter = buildLimiter({
  windowMs: 5 * 60 * 1000,
  max: 900,
  keyGenerator: (req) => clientKey(req)
});
const tileProxyHandler = createTileProxyHandler();
app.get('/api/basemap/tile/:style/:z/:x/:y', tileLimiter, asyncHandler(tileProxyHandler));

app.get('/api/amap/static-map', auth, amapLimiter, asyncHandler(async (req, res) => {
  if (!AMAP_WEB_SERVICE_KEY) {
    return res.status(400).json({ message: '高德静态地图服务未配置 AMAP_WEB_SERVICE_KEY' });
  }

  const lng = Number(req.query.lng);
  const lat = Number(req.query.lat);
  const zoom = Math.max(1, Math.min(17, Math.round(Number(req.query.zoom) || DEFAULT_MAP_SETTINGS.baseMap.amap.zoom)));
  const width = Number(req.query.width || 960);
  const height = Number(req.query.height || 540);
  const scale = req.query.scale === undefined ? 1 : Number(req.query.scale);
  if (scale !== 1 && scale !== 2) return res.status(400).json({ message: '高德静态地图清晰度参数无效' });

  if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < -180 || lng > 180 || lat < -85.05112878 || lat > 85.05112878) {
    return res.status(400).json({ message: '高德静态地图中心点无效' });
  }

  // 拒绝无效尺寸，不能悄悄改变宽高后让前端投影错位。
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 1024 || height > 1024) {
    return res.status(400).json({ message: '高德静态地图尺寸需为 1–1024 的整数' });
  }
  const query = new URLSearchParams({
    location: `${lng.toFixed(6)},${lat.toFixed(6)}`,
    zoom: String(zoom),
    size: `${width}*${height}`,
    scale: String(scale),
    key: AMAP_WEB_SERVICE_KEY
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  const abortUpstream = () => controller.abort();
  res.once('close', abortUpstream);
  try {
    const upstream = await fetch(`https://restapi.amap.com/v3/staticmap?${query.toString()}`, { signal: controller.signal });
    const contentType = upstream.headers.get('content-type') || '';
    if (!upstream.ok || !contentType.startsWith('image/')) {
      const text = await upstream.text().catch(() => '');
      let code = ''; let info = '';
      try {
        const failure = JSON.parse(text);
        code = /^\d{5}$/.test(String(failure.infocode)) ? String(failure.infocode) : '';
        info = /^[A-Z_]{1,80}$/.test(failure.info) ? failure.info : '';
      } catch { /* 非 JSON 响应只返回通用错误，不回传上游原文或 Key。 */ }
      const hints = {
        '10001': '请检查高德 Key 是否有效',
        '10002': '请检查高德静态地图服务权限',
        '10003': '高德今日调用配额已用完',
        '10004': '高德请求过于频繁，请稍后重试',
        '10005': '请检查高德 Key 的服务器 IP 白名单',
        '10009': '请使用 Web服务 类型的高德 Key',
        '20000': '高德地图请求参数无效'
      };
      console.error('AMap static map failed:', upstream.status, code || 'unknown', info);
      return res.status(502).json({ message: `高德静态地图获取失败${code ? `（${code}${info ? ` / ${info}` : ''}）` : ''}：${hints[code] || '请检查 Web Service Key、服务权限和配额'}` });
    }

    const arrayBuffer = await upstream.arrayBuffer();
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(Buffer.from(arrayBuffer));
  } catch (error) {
    if (!res.destroyed) return res.status(502).json({ message: controller.signal.aborted ? '高德静态地图请求超时，请重试' : '高德静态地图获取失败，请重试' });
  } finally {
    clearTimeout(timeout);
    res.off('close', abortUpstream);
  }
}));


// 注册：认证、用户资料、AI 助手、画廊、会员与云端线网路由
const membership = createMembershipService({
  pgPool,
  ensurePgSchema,
  readJsonDb,
  writeJsonDb,
  storage,
  galleryAdmins: resolveGalleryAdmins(process.env.GALLERY_ADMIN_EMAILS)
});
console.log(
  `[membership] mode=${membership.getMode()} inviteGate=${membership.getInviteGateMode()} earlyBirdEndAt=${membership.getEarlyBirdEndAt() || 'unset'}`
);

registerAuthRoutes(app, {
  storage,
  pgPool,
  ensurePgSchema,
  readJsonDb,
  toIsoDate,
  hashToken,
  normalizePhone,
  sanitizeUser,
  auth,
  authUpgrade,
  authLimiter,
  pollLimiter,
  meLimiter,
  asyncHandler,
  escalateViolation,
  clientKey,
  validateEmail,
  validatePassword,
  validateUsername,
  signLoginToken,
  signUpgradeToken,
  invalidateTokenVersionCache,
  EMAIL_TOKEN_TTL_MS,
  MAX_AVATAR_LENGTH,
  emailSendGuard,
  membership
});

const galleryService = require('./lib/galleryRoutes')(app, {
  auth,
  storage,
  pgPool,
  readJsonDb,
  writeJsonDb,
  JWT_SECRET,
  verifyLoginPayload,
  AMAP_WEB_SERVICE_KEY,
  membership
});

const feedbackService = createFeedbackService({
  pgPool,
  ensurePgSchema,
  readJsonDb,
  writeJsonDb
});

const analytics = createAnalyticsService({
  pgPool,
  ensurePgSchema,
  readJsonDb,
  writeJsonDb,
  membership,
  galleryStore: galleryService,
  feedbackService
});

const aiService = registerAiRoutes(app, {
  ai,
  aiLimiter,
  asyncHandler,
  clientKey,
  JWT_SECRET,
  verifyLoginPayload,
  membership,
  aiUsageStore,
  analytics
});

registerMapRoutes(app, {
  auth,
  asyncHandler,
  storage,
  galleryService,
  membership,
  mapWriteLimiter
});

registerMembershipRoutes(app, {
  auth,
  asyncHandler,
  storage,
  membership,
  getAiQuotaSnapshot: aiService?.getAiQuotaSnapshot,
  countUserPublicGalleryWorks: galleryService?.countUserPublicWorks,
  inviteLimiter,
  escalateViolation,
  clientKey
});

registerAnalyticsRoutes(app, {
  auth,
  asyncHandler,
  membership,
  analytics,
  analyticsLimiter
});

registerFeedbackRoutes(app, {
  auth,
  asyncHandler,
  storage,
  membership,
  feedbackService,
  feedbackLimiter,
  JWT_SECRET,
  verifyLoginPayload,
  sendFeedbackNotificationEmail
});

app.use((error, req, res, _next) => {
  if (error?.status >= 400 && error.status < 500) {
    return res.status(error.status).json({
      message: error.message,
      ...(error.code ? { code: error.code } : {})
    });
  }
  // CORS 拒绝的 origin 走错误中间件，单独返回 403 + 明确信息（不算 500）
  if (error && /CORS/i.test(error.message || '')) {
    return res.status(403).json({ message: '来源不允许', requestId: req.requestId });
  }
  // 完整堆栈写日志，响应只透 requestId，方便用户提交工单时定位
  console.error(`[500] reqId=${req.requestId} ${req.method} ${req.originalUrl}`, error);
  res.status(500).json({
    message: '服务器错误，请稍后重试',
    requestId: req.requestId
  });
});

if (!pgPool) ensureJsonDb();
app.listen(PORT, () => {
  console.log(`Metro backend running at http://localhost:${PORT} (${pgPool ? 'postgres' : 'json'} storage)`);
});
