const DISPOSABLE_EMAIL_DOMAINS = new Set([
  '10minutemail.com',
  '10minutemail.net',
  '10minutemail.org',
  '10minmail.com',
  '20minutemail.com',
  'bccto.me',
  'burnermail.io',
  'chacuo.net',
  'crazymailing.com',
  'discard.email',
  'dispostable.com',
  'dropmail.me',
  'emailondeck.com',
  'fakeinbox.com',
  'fakemail.net',
  'getairmail.com',
  'getnada.com',
  'grr.la',
  'guerrillamail.biz',
  'guerrillamail.com',
  'guerrillamail.de',
  'guerrillamail.info',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamailblock.com',
  'harakirimail.com',
  'incognitomail.org',
  'jetable.org',
  'linshi-email.com',
  'mailcatch.com',
  'maildrop.cc',
  'mailinator.com',
  'mailinator.net',
  'mailnesia.com',
  'mailnull.com',
  'mintemail.com',
  'moakt.com',
  'mohmal.com',
  'mytrashmail.com',
  'nada.email',
  'nowmymail.com',
  'pokemail.net',
  'sharklasers.com',
  'snapmail.cc',
  'spam4.me',
  'spambox.us',
  'spamgourmet.com',
  'temp-mail.io',
  'temp-mail.org',
  'tempail.com',
  'tempmail.com',
  'tempmail.net',
  'tempmail.plus',
  'tempmailo.com',
  'throwawaymail.com',
  'tmpmail.net',
  'tmpmail.org',
  'trashmail.com',
  'trashmail.de',
  'trashmail.net',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net'
]);

const SYSTEM_MAP_SAFETY_LIMITS = {
  maxMapsPerUser: Math.max(50, Number(process.env.MAX_SYSTEM_MAPS_PER_USER) || 150),
  maxLinesPerMap: Math.max(50, Number(process.env.MAX_LINES_PER_MAP) || 250),
  maxStationsPerMap: Math.max(500, Number(process.env.MAX_STATIONS_PER_MAP) || 3000),
  maxSectionsPerMap: Math.max(1000, Number(process.env.MAX_SECTIONS_PER_MAP) || 6000)
};

function currentUtc8DateKey(nowMs = Date.now()) {
  return new Date(nowMs + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function getExtraBlockedDomains(raw = process.env.EXTRA_BLOCKED_EMAIL_DOMAINS) {
  const extra = new Set();
  String(raw || '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
    .forEach((d) => extra.add(d));
  return extra;
}

function isDisposableEmail(email, extraRaw) {
  const clean = String(email || '').trim().toLowerCase();
  const atIdx = clean.lastIndexOf('@');
  if (atIdx < 1) return false;
  const domain = clean.slice(atIdx + 1);
  if (!domain) return false;
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) return true;
  const extra = getExtraBlockedDomains(extraRaw);
  if (extra.has(domain)) return true;
  // 子域名匹配（如 xxx.yopmail.com / xxx.mailinator.com）
  for (const blocked of DISPOSABLE_EMAIL_DOMAINS) {
    if (domain.endsWith(`.${blocked}`)) return true;
  }
  for (const blocked of extra) {
    if (domain.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function validateMapSafetyLimits({ lines, stations, sections, existingMapCount, isCreate = false, limits = SYSTEM_MAP_SAFETY_LIMITS }) {
  if (isCreate && Number.isFinite(existingMapCount) && existingMapCount >= limits.maxMapsPerUser) {
    return {
      ok: false,
      status: 403,
      code: 'SYSTEM_MAP_CAP_REACHED',
      message: `单个账号云端最多保存 ${limits.maxMapsPerUser} 张地图，请先清理旧图或使用本地 .metro 工程保存`
    };
  }
  if (Array.isArray(lines) && lines.length > limits.maxLinesPerMap) {
    return {
      ok: false,
      status: 400,
      code: 'MAP_TOO_MANY_LINES',
      message: `单张地图线路数超过上限（最多 ${limits.maxLinesPerMap} 条）`
    };
  }
  if (Array.isArray(stations) && stations.length > limits.maxStationsPerMap) {
    return {
      ok: false,
      status: 400,
      code: 'MAP_TOO_MANY_STATIONS',
      message: `单张地图站点数超过上限（最多 ${limits.maxStationsPerMap} 站）`
    };
  }
  if (Array.isArray(sections) && sections.length > limits.maxSectionsPerMap) {
    return {
      ok: false,
      status: 400,
      code: 'MAP_TOO_MANY_SECTIONS',
      message: `单张地图区间数超过上限（最多 ${limits.maxSectionsPerMap} 段）`
    };
  }
  return { ok: true };
}

/**
 * 邮件发送防滥用守卫：
 * 1) 同一邮箱 60 秒冷却，防止机器人轰炸他人收件箱；
 * 2) 全站每日发信总量熔断（默认 95 封，保护 Resend 免费日额度不被脚本瞬间打空）。
 */
function createEmailSendGuard({
  cooldownMs = Number(process.env.EMAIL_PER_ADDRESS_COOLDOWN_MS) || 60_000,
  dailyGlobalCap = Number(process.env.EMAIL_DAILY_GLOBAL_CAP) || 95
} = {}) {
  const lastSentByEmail = new Map(); // normalizedEmail -> timestampMs
  let countDate = currentUtc8DateKey();
  let dailyGlobalCount = 0;

  function rolloverIfNeeded(nowMs) {
    const today = currentUtc8DateKey(nowMs);
    if (today !== countDate) {
      countDate = today;
      dailyGlobalCount = 0;
    }
    if (lastSentByEmail.size > 2000) {
      for (const [k, ts] of lastSentByEmail.entries()) {
        if (nowMs - ts > cooldownMs * 2) lastSentByEmail.delete(k);
      }
    }
  }

  function checkAndReserve(email, nowMs = Date.now()) {
    rolloverIfNeeded(nowMs);
    const clean = String(email || '').trim().toLowerCase();
    const prevTs = lastSentByEmail.get(clean) || 0;
    if (prevTs && nowMs - prevTs < cooldownMs) {
      const waitSec = Math.max(1, Math.ceil((cooldownMs - (nowMs - prevTs)) / 1000));
      return {
        ok: false,
        status: 429,
        code: 'EMAIL_COOLDOWN',
        retryAfterSec: waitSec,
        message: `验证邮件发送过于频繁，请 ${waitSec} 秒后再试`
      };
    }
    if (dailyGlobalCount >= dailyGlobalCap) {
      return {
        ok: false,
        status: 503,
        code: 'EMAIL_DAILY_CAP',
        message: '今日验证邮件通道额度已满，请明日再试或联系管理员'
      };
    }
    lastSentByEmail.set(clean, nowMs);
    dailyGlobalCount += 1;
    return { ok: true };
  }

  function releaseOnSendFailure(email) {
    const clean = String(email || '').trim().toLowerCase();
    lastSentByEmail.delete(clean);
    if (dailyGlobalCount > 0) dailyGlobalCount -= 1;
  }

  return {
    checkAndReserve,
    releaseOnSendFailure,
    getDailyStats: (nowMs = Date.now()) => {
      rolloverIfNeeded(nowMs);
      return { date: countDate, sent: dailyGlobalCount, cap: dailyGlobalCap };
    }
  };
}

/**
 * 持久化官方 AI 每日用量存储（PostgreSQL `ai_daily_usage` + 本地 JSON 兜底），
 * 同时支持「单账号每日限额」+「单 IP 每日总额度封顶」（防换小号薅官方 DeepSeek 账单）。
 */
function createAiUsageStore({ pgPool, ensurePgSchema, readJsonDb, writeJsonDb } = {}) {
  let schemaPromise = null;
  // 内存镜像加速读取，并在写入时同步持久化到 PG / JSON
  const memCache = new Map(); // `${date}:${kind}:${subjectKey}` -> count

  async function ensureSchema() {
    if (!pgPool) return;
    if (typeof ensurePgSchema === 'function') await ensurePgSchema();
    if (!schemaPromise) {
      schemaPromise = pgPool.query(`
        CREATE TABLE IF NOT EXISTS ai_daily_usage (
          usage_date TEXT NOT NULL,
          kind TEXT NOT NULL,
          subject_key TEXT NOT NULL,
          used_count INT NOT NULL DEFAULT 0,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (usage_date, kind, subject_key)
        );
        CREATE INDEX IF NOT EXISTS ai_daily_usage_date_idx ON ai_daily_usage(usage_date);
      `);
    }
    await schemaPromise;
  }

  function pruneMem(today) {
    if (memCache.size < 4000) return;
    for (const k of memCache.keys()) {
      if (!k.startsWith(`${today}:`)) memCache.delete(k);
    }
  }

  function readJsonCount(today, kind, subjectKey) {
    if (typeof readJsonDb !== 'function') return memCache.get(`${today}:${kind}:${subjectKey}`) || 0;
    const db = readJsonDb();
    const bucket = db.ai_daily_usage && typeof db.ai_daily_usage === 'object' ? db.ai_daily_usage : {};
    return Number(bucket[`${today}:${kind}:${subjectKey}`] || 0);
  }

  async function getUsed(kind, subjectKey, nowMs = Date.now()) {
    if (!subjectKey) return 0;
    const today = currentUtc8DateKey(nowMs);
    const cacheKey = `${today}:${kind}:${subjectKey}`;
    if (memCache.has(cacheKey)) return memCache.get(cacheKey);
    if (pgPool) {
      await ensureSchema();
      const { rows } = await pgPool.query(
        'SELECT used_count FROM ai_daily_usage WHERE usage_date = $1 AND kind = $2 AND subject_key = $3 LIMIT 1',
        [today, kind, String(subjectKey)]
      );
      const count = Number(rows[0]?.used_count || 0);
      pruneMem(today);
      memCache.set(cacheKey, count);
      return count;
    }
    const count = readJsonCount(today, kind, subjectKey);
    memCache.set(cacheKey, count);
    return count;
  }

  function getCachedUsedSync(kind, subjectKey, nowMs = Date.now()) {
    if (!subjectKey) return 0;
    const today = currentUtc8DateKey(nowMs);
    const cacheKey = `${today}:${kind}:${subjectKey}`;
    if (memCache.has(cacheKey)) return memCache.get(cacheKey);
    if (!pgPool) return readJsonCount(today, kind, subjectKey);
    return 0;
  }

  async function increment(kind, subjectKey, nowMs = Date.now()) {
    if (!subjectKey) return 0;
    const today = currentUtc8DateKey(nowMs);
    const cacheKey = `${today}:${kind}:${subjectKey}`;
    if (pgPool) {
      await ensureSchema();
      const { rows } = await pgPool.query(
        `INSERT INTO ai_daily_usage (usage_date, kind, subject_key, used_count, updated_at)
         VALUES ($1, $2, $3, 1, NOW())
         ON CONFLICT (usage_date, kind, subject_key)
         DO UPDATE SET used_count = ai_daily_usage.used_count + 1, updated_at = NOW()
         RETURNING used_count`,
        [today, kind, String(subjectKey)]
      );
      const next = Number(rows[0]?.used_count || 1);
      pruneMem(today);
      memCache.set(cacheKey, next);
      return next;
    }
    if (typeof readJsonDb === 'function' && typeof writeJsonDb === 'function') {
      const db = readJsonDb();
      if (!db.ai_daily_usage || typeof db.ai_daily_usage !== 'object' || Array.isArray(db.ai_daily_usage)) {
        db.ai_daily_usage = {};
      }
      // 顺手清理非今日老记录，避免 db.json 膨胀
      for (const k of Object.keys(db.ai_daily_usage)) {
        if (!k.startsWith(`${today}:`)) delete db.ai_daily_usage[k];
      }
      const next = Number(db.ai_daily_usage[cacheKey] || 0) + 1;
      db.ai_daily_usage[cacheKey] = next;
      writeJsonDb(db);
      memCache.set(cacheKey, next);
      return next;
    }
    const next = (memCache.get(cacheKey) || 0) + 1;
    pruneMem(today);
    memCache.set(cacheKey, next);
    return next;
  }

  async function cleanupOldUsage(keepDays = 7) {
    if (!pgPool) return;
    await ensureSchema();
    const cutoff = currentUtc8DateKey(Date.now() - keepDays * 86400_000);
    await pgPool.query('DELETE FROM ai_daily_usage WHERE usage_date < $1', [cutoff]);
  }

  return {
    ensureSchema,
    getUsed,
    getCachedUsedSync,
    increment,
    cleanupOldUsage
  };
}

module.exports = {
  DISPOSABLE_EMAIL_DOMAINS,
  SYSTEM_MAP_SAFETY_LIMITS,
  currentUtc8DateKey,
  isDisposableEmail,
  validateMapSafetyLimits,
  createEmailSendGuard,
  createAiUsageStore
};
