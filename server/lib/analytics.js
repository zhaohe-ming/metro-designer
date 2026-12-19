'use strict';

const { currentUtc8DateKey } = require('./abuseGuard');

const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * 白名单事件与维度枚举：严控基数防脏数据与刷表，单表一年仅数千行。
 */
const ALLOWED_EVENT_DIMS = {
  export_video: new Set(['mp4_1080p', 'mp4_720p', 'webm_1080p', 'webm_720p', 'other']),
  export_png: new Set(['plain', 'light-city', 'amap', 'other']),
  export_svg: new Set(['all']),
  export_signage: new Set(['png', 'svg']),
  export_metro: new Set(['all']),
  import_metro: new Set(['all']),
  app_launch: new Set(['web_desktop', 'web_mobile', 'windows', 'android']),
  app_session: new Set(['signed_in', 'guest']),
  app_locale: new Set(['zh-CN', 'en-US']),
  pro_ops_open: new Set(['all']),
  paywall_hit: new Set([
    'svg_export',
    'signage_svg',
    'video_hd',
    'cloud_maps',
    'pro_ops',
    'ridership',
    'ai_quota',
    'gallery_limit',
    'other'
  ]),
  ai_byok_use: new Set(['edit', 'translate']),
  ai_official_use: new Set(['edit', 'translate'])
};

const SERVER_ONLY_EVENT_KEYS = new Set(['ai_byok_use', 'ai_official_use']);

function sanitizeAnalyticsEvent(eventKey, dimension = '', { allowServerOnly = true } = {}) {
  const key = String(eventKey || '').trim();
  if (!allowServerOnly && SERVER_ONLY_EVENT_KEYS.has(key)) return null;
  const allowedDims = ALLOWED_EVENT_DIMS[key];
  if (!allowedDims) return null;
  let dim = String(dimension || '').trim();
  if (!dim) {
    dim = allowedDims.has('all') ? 'all' : allowedDims.has('other') ? 'other' : [...allowedDims][0];
  }
  if (!allowedDims.has(dim)) {
    dim = allowedDims.has('other') ? 'other' : allowedDims.has('all') ? 'all' : null;
  }
  if (!dim) return null;
  return { eventKey: key, dimension: dim };
}

function dateKeyFromTimestamp(ts) {
  if (!ts) return null;
  const ms = typeof ts === 'number' ? ts : Date.parse(ts);
  if (!Number.isFinite(ms)) return null;
  return currentUtc8DateKey(ms);
}

function dayKeyToEpochDay(dayKey) {
  if (!dayKey || typeof dayKey !== 'string') return null;
  const m = dayKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000);
}

function epochDayToDateKey(epochDay) {
  const d = new Date(epochDay * 86400000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function buildDateRangeKeys(days, nowMs = Date.now()) {
  const clamped = Math.max(1, Math.min(90, Number(days) || 30));
  const todayUtc8Ms = Math.floor((nowMs + UTC8_OFFSET_MS) / 86400000) * 86400000;
  const list = [];
  for (let i = clamped - 1; i >= 0; i -= 1) {
    const d = new Date(todayUtc8Ms - i * 86400000);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    list.push(`${yyyy}-${mm}-${dd}`);
  }
  return list;
}

function maskEmail(email) {
  const s = String(email || '').trim();
  const at = s.indexOf('@');
  if (at <= 0) return '';
  const local = s.slice(0, at);
  const domain = s.slice(at + 1);
  if (local.length <= 2) return `${local[0]}***@${domain}`;
  return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
}

function createAnalyticsService({
  pgPool,
  ensurePgSchema,
  readJsonDb,
  writeJsonDb,
  membership,
  galleryStore,
  feedbackService
} = {}) {
  let schemaPromise = null;
  const seenDailyActiveCache = new Set(); // `${day}:${userId}` 内存去重，每用户每日最多落库 1 次

  async function ensureSchema() {
    if (!pgPool) return;
    if (typeof ensurePgSchema === 'function') await ensurePgSchema();
    if (!schemaPromise) {
      schemaPromise = pgPool.query(`
        CREATE TABLE IF NOT EXISTS analytics_daily_events (
          event_date TEXT NOT NULL,
          event_key TEXT NOT NULL,
          dimension TEXT NOT NULL DEFAULT '',
          event_count INT NOT NULL DEFAULT 0,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (event_date, event_key, dimension)
        );
        CREATE INDEX IF NOT EXISTS analytics_daily_events_date_idx ON analytics_daily_events(event_date);

        CREATE TABLE IF NOT EXISTS analytics_daily_active_users (
          activity_date TEXT NOT NULL,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (activity_date, user_id)
        );
        CREATE INDEX IF NOT EXISTS analytics_daily_active_users_date_idx ON analytics_daily_active_users(activity_date);
      `);
    }
    await schemaPromise;
  }

  async function recordDailyActiveUser(userId, nowMs = Date.now()) {
    const uid = String(userId || '').trim();
    if (!uid) return false;
    const day = currentUtc8DateKey(nowMs);
    const cacheKey = `${day}:${uid}`;
    if (seenDailyActiveCache.has(cacheKey)) return false;
    if (seenDailyActiveCache.size > 10000) {
      for (const k of seenDailyActiveCache) {
        if (!k.startsWith(`${day}:`)) seenDailyActiveCache.delete(k);
      }
      if (seenDailyActiveCache.size > 10000) seenDailyActiveCache.clear();
    }

    if (pgPool) {
      await ensureSchema();
      await pgPool.query(
        `INSERT INTO analytics_daily_active_users (activity_date, user_id, first_seen_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (activity_date, user_id) DO NOTHING`,
        [day, uid, new Date(nowMs).toISOString()]
      );
      seenDailyActiveCache.add(cacheKey);
      return true;
    }

    if (typeof readJsonDb === 'function' && typeof writeJsonDb === 'function') {
      const db = readJsonDb();
      if (
        !db.analytics_daily_active_users ||
        typeof db.analytics_daily_active_users !== 'object' ||
        Array.isArray(db.analytics_daily_active_users)
      ) {
        db.analytics_daily_active_users = {};
      }
      const list = Array.isArray(db.analytics_daily_active_users[day]) ? db.analytics_daily_active_users[day] : [];
      if (!list.includes(uid)) {
        list.push(uid);
        db.analytics_daily_active_users[day] = list;
        writeJsonDb(db);
      }
      seenDailyActiveCache.add(cacheKey);
      return true;
    }
    return false;
  }

  async function recordEvent(eventKey, dimension = '', count = 1, nowMs = Date.now(), opts = {}) {
    const clean = sanitizeAnalyticsEvent(eventKey, dimension, {
      allowServerOnly: opts.allowServerOnly !== false
    });
    if (!clean) return false;
    const delta = Math.max(1, Math.min(20, Math.floor(Number(count) || 1)));
    const day = currentUtc8DateKey(nowMs);

    if (pgPool) {
      await ensureSchema();
      await pgPool.query(
        `INSERT INTO analytics_daily_events (event_date, event_key, dimension, event_count, updated_at)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (event_date, event_key, dimension)
         DO UPDATE SET event_count = analytics_daily_events.event_count + EXCLUDED.event_count, updated_at = NOW()`,
        [day, clean.eventKey, clean.dimension, delta]
      );
      return true;
    }

    if (typeof readJsonDb === 'function' && typeof writeJsonDb === 'function') {
      const db = readJsonDb();
      if (!db.analytics_daily_events || typeof db.analytics_daily_events !== 'object' || Array.isArray(db.analytics_daily_events)) {
        db.analytics_daily_events = {};
      }
      const key = `${day}|${clean.eventKey}|${clean.dimension}`;
      db.analytics_daily_events[key] = Number(db.analytics_daily_events[key] || 0) + delta;
      writeJsonDb(db);
      return true;
    }
    return false;
  }

  async function recordEventsBatch(events, nowMs = Date.now(), opts = {}) {
    if (!Array.isArray(events) || events.length === 0) return 0;
    const capped = events.slice(0, 8);
    let recorded = 0;
    for (const item of capped) {
      if (!item || typeof item !== 'object') continue;
      const ok = await recordEvent(item.event || item.eventKey, item.dim || item.dimension, 1, nowMs, opts);
      if (ok) recorded += 1;
    }
    return recorded;
  }

  function resolveBaseMapMode(mapSettings) {
    const mode = mapSettings?.baseMap?.mode;
    if (mode === 'light-city') return 'lightCity';
    if (mode === 'amap') return 'amap';
    return 'plain';
  }

  function computeMembershipBuckets(users, entitlementsByUserId, nowMs) {
    let free = 0;
    let proActive = 0;
    let proExpired = 0;
    let founding = 0;
    let proExpiring7d = 0;
    let foundingSlotsUsed = 0;
    const sevenDaysLater = nowMs + 7 * 86400000;

    for (const u of users) {
      const ent = entitlementsByUserId.get(u.id);
      if (!ent || ent.tier === 'free') {
        free += 1;
        continue;
      }
      if (ent.tier === 'founding') {
        founding += 1;
        if (ent.foundingNumber != null) foundingSlotsUsed = Math.max(foundingSlotsUsed, Number(ent.foundingNumber) || 0);
        continue;
      }
      if (ent.tier === 'pro') {
        const expMs = ent.expiresAt ? Date.parse(ent.expiresAt) : Infinity;
        if (!Number.isFinite(expMs) || expMs > nowMs) {
          proActive += 1;
          if (Number.isFinite(expMs) && expMs <= sevenDaysLater) proExpiring7d += 1;
        } else {
          proExpired += 1;
        }
      } else {
        free += 1;
      }
    }
    if (founding > foundingSlotsUsed) foundingSlotsUsed = founding;
    return {
      tiers: { free, proActive, proExpired, founding },
      proExpiring7d,
      foundingSlotsUsed
    };
  }

  function aggregateEventRows(rows, dateKeys, todayKey) {
    const rangeSet = new Set(dateKeys);
    const total = { video: 0, png: 0, svg: 0, signage: 0, metroExport: 0, metroImport: 0 };
    const range = { video: 0, png: 0, svg: 0, signage: 0, metroExport: 0, metroImport: 0 };
    const today = { video: 0, png: 0, svg: 0, signage: 0 };
    const videoBreakdown = { mp4_1080p: 0, mp4_720p: 0, webm_1080p: 0, webm_720p: 0, other: 0 };
    const platforms = { web_desktop: 0, web_mobile: 0, windows: 0, android: 0 };
    const sessions = { signed_in: 0, guest: 0 };
    const locales = { 'zh-CN': 0, 'en-US': 0 };
    const paywallMap = new Map();
    const officialAiEventByDateKind = new Map(); // `${date}|${kind}` -> count（无 PII 长期留存，支撑 30/90 天趋势）
    let proOpsOpensRange = 0;
    let byokEditTotal = 0;
    let byokTranslateTotal = 0;
    let byokEditRange = 0;
    let byokTranslateRange = 0;

    const perDay = new Map(
      dateKeys.map((date) => [
        date,
        { exportVideo: 0, exportPng: 0, exportSvg: 0, aiByok: 0, paywallHits: 0 }
      ])
    );

    for (const r of rows) {
      const date = String(r.event_date || r.eventDate || '');
      const key = String(r.event_key || r.eventKey || '');
      const dim = String(r.dimension || '');
      const cnt = Number(r.event_count ?? r.eventCount ?? 0) || 0;
      if (cnt <= 0) continue;

      const inRange = rangeSet.has(date);
      const isToday = date === todayKey;
      const dayBucket = perDay.get(date);

      if (key === 'export_video') {
        total.video += cnt;
        if (inRange) range.video += cnt;
        if (isToday) today.video += cnt;
        if (Object.prototype.hasOwnProperty.call(videoBreakdown, dim)) videoBreakdown[dim] += cnt;
        else videoBreakdown.other += cnt;
        if (dayBucket) dayBucket.exportVideo += cnt;
      } else if (key === 'export_png') {
        total.png += cnt;
        if (inRange) range.png += cnt;
        if (isToday) today.png += cnt;
        if (dayBucket) dayBucket.exportPng += cnt;
      } else if (key === 'export_svg') {
        total.svg += cnt;
        if (inRange) range.svg += cnt;
        if (isToday) today.svg += cnt;
        if (dayBucket) dayBucket.exportSvg += cnt;
      } else if (key === 'export_signage') {
        total.signage += cnt;
        if (inRange) range.signage += cnt;
        if (isToday) today.signage += cnt;
      } else if (key === 'export_metro') {
        total.metroExport += cnt;
        if (inRange) range.metroExport += cnt;
      } else if (key === 'import_metro') {
        total.metroImport += cnt;
        if (inRange) range.metroImport += cnt;
      } else if (key === 'app_launch' && inRange) {
        if (Object.prototype.hasOwnProperty.call(platforms, dim)) platforms[dim] += cnt;
      } else if (key === 'app_session' && inRange) {
        if (Object.prototype.hasOwnProperty.call(sessions, dim)) sessions[dim] += cnt;
      } else if (key === 'app_locale' && inRange) {
        if (Object.prototype.hasOwnProperty.call(locales, dim)) locales[dim] += cnt;
      } else if (key === 'pro_ops_open' && inRange) {
        proOpsOpensRange += cnt;
      } else if (key === 'paywall_hit') {
        if (inRange) {
          paywallMap.set(dim || 'other', (paywallMap.get(dim || 'other') || 0) + cnt);
        }
        if (dayBucket) dayBucket.paywallHits += cnt;
      } else if (key === 'ai_byok_use') {
        if (dim === 'translate') {
          byokTranslateTotal += cnt;
          if (inRange) byokTranslateRange += cnt;
        } else {
          byokEditTotal += cnt;
          if (inRange) byokEditRange += cnt;
        }
        if (dayBucket) dayBucket.aiByok += cnt;
      } else if (key === 'ai_official_use') {
        const kind = dim === 'translate' ? 'translate' : 'edit';
        const dk = `${date}|${kind}`;
        officialAiEventByDateKind.set(dk, (officialAiEventByDateKind.get(dk) || 0) + cnt);
      }
    }

    const paywallHits = [...paywallMap.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count);

    return {
      exports: { total, range, today, videoBreakdown },
      engagement: { platforms, sessions, locales, proOpsOpensRange, paywallHits },
      byok: {
        byokEditTotal,
        byokTranslateTotal,
        byokEditRange,
        byokTranslateRange
      },
      officialAiEventByDateKind,
      perDay
    };
  }

  function summarizeInvites(codes, redemptions) {
    const byKindMap = new Map();
    const batchMap = new Map();
    let activeCodes = 0;

    for (const c of codes) {
      const kind = String(c.kind || 'beta_free');
      const maxUses = Number(c.max_uses ?? c.maxUses ?? 1) || 0;
      const usedCount = Number(c.used_count ?? c.usedCount ?? 0) || 0;
      const disabled = Boolean(c.disabled);
      if (!disabled && usedCount < maxUses) activeCodes += 1;

      const kRec = byKindMap.get(kind) || { kind, codes: 0, maxUses: 0, usedCount: 0, redemptions: 0 };
      kRec.codes += 1;
      kRec.maxUses += maxUses;
      kRec.usedCount += usedCount;
      byKindMap.set(kind, kRec);

      const batchTag = String(c.batch_tag ?? c.batchTag ?? '').trim() || '(未分组)';
      const bKey = `${kind}::${batchTag}`;
      const bRec = batchMap.get(bKey) || { batchTag, kind, codes: 0, maxUses: 0, usedCount: 0 };
      bRec.codes += 1;
      bRec.maxUses += maxUses;
      bRec.usedCount += usedCount;
      batchMap.set(bKey, bRec);
    }

    for (const r of redemptions) {
      const kind = String(r.code_kind ?? r.codeKind ?? 'single');
      const kRec = byKindMap.get(kind);
      if (kRec) kRec.redemptions += 1;
    }

    const byKind = [...byKindMap.values()].sort((a, b) => b.usedCount - a.usedCount || b.codes - a.codes);
    const topBatches = [...batchMap.values()]
      .sort((a, b) => b.usedCount - a.usedCount || b.codes - a.codes)
      .slice(0, 8);

    return {
      totalCodes: codes.length,
      activeCodes,
      totalRedemptions: redemptions.length,
      byKind,
      topBatches
    };
  }

  async function getAdminOverview({ days = 30, nowMs = Date.now() } = {}) {
    const rangeDays = [7, 30, 90].includes(Number(days)) ? Number(days) : 30;
    const dateKeys = buildDateRangeKeys(rangeDays, nowMs);
    const todayKey = dateKeys[dateKeys.length - 1];
    const last7Keys = new Set(buildDateRangeKeys(7, nowMs));
    const last30Keys = new Set(buildDateRangeKeys(30, nowMs));
    const cutoff24hMs = nowMs - 24 * 3600 * 1000;
    const cutoff7dMs = nowMs - 7 * 86400000;
    const cutoff30dMs = nowMs - 30 * 86400000;

    let users = [];
    let entitlementsByUserId = new Map();
    let inviteCodes = [];
    let inviteRedemptions = [];
    let mapsMeta = [];
    let proOpsMapIds = new Set();
    let galleryWorks = [];
    let galleryReactions = [];
    let galleryReports = [];
    let galleryOriginsCount = 0;
    let aiRows = [];
    let eventRows = [];
    let dailyActiveRows = []; // [{ activityDate, userId }]（覆盖至少近 120 天，支撑留存与回访分析）
    let allTimeActiveSummaryByUser = new Map(); // userId -> { activeDays, firstDay, lastDay }
    let activeHistoryStartDate = null;
    let activeBans = 0;
    let violations24h = 0;
    let feedbackCounts = { total: 0, open: 0, inProgress: 0, pending: 0 };
    const retentionWindowStartKey = buildDateRangeKeys(Math.max(rangeDays, 90), nowMs)[0];

    if (pgPool) {
      await ensureSchema();
      if (membership && typeof membership.ensureSchema === 'function') await membership.ensureSchema();
      if (galleryStore && typeof galleryStore.ensureSchema === 'function') await galleryStore.ensureSchema();
      if (feedbackService && typeof feedbackService.ensureSchema === 'function') await feedbackService.ensureSchema();

      const [
        usersRes,
        entRes,
        codesRes,
        redRes,
        mapsRes,
        proOpsRes,
        worksRes,
        reactRes,
        reportsRes,
        originsRes,
        aiRes,
        eventsRes,
        dailyActiveRes,
        allTimeActiveRes,
        earliestActiveRes,
        bansRes,
        violRes
      ] = await Promise.all([
        pgPool.query(`
          SELECT id, username, email, email_verified, created_at, last_active_at,
                 register_source, register_source_detail, register_landing, register_platform
          FROM users
          ORDER BY created_at DESC
        `),
        pgPool.query('SELECT user_id, tier, source, founding_number, expires_at FROM user_entitlements'),
        pgPool.query('SELECT code, kind, batch_tag, max_uses, used_count, disabled FROM invite_codes'),
        pgPool.query('SELECT user_id, code_kind, granted_tier, redeemed_at FROM invite_redemptions'),
        pgPool.query(`
          SELECT
            id,
            user_id,
            created_at,
            updated_at,
            map_settings->'baseMap'->>'mode' AS base_mode,
            CASE WHEN jsonb_typeof(lines) = 'array' THEN jsonb_array_length(lines) ELSE 0 END AS line_count,
            CASE WHEN jsonb_typeof(stations) = 'array' THEN jsonb_array_length(stations) ELSE 0 END AS station_count,
            CASE WHEN jsonb_typeof(sections) = 'array' THEN jsonb_array_length(sections) ELSE 0 END AS section_count
          FROM maps
        `),
        pgPool.query('SELECT map_id FROM map_pro_ops'),
        pgPool.query(`
          SELECT
            id,
            owner_id,
            payload->>'visibility' AS visibility,
            payload->>'reviewStatus' AS review_status,
            COALESCE((payload->>'example')::boolean, false) AS is_example,
            (payload->'published' IS NOT NULL) AS has_published
          FROM gallery_works
        `),
        pgPool.query('SELECT kind, COUNT(*)::int AS cnt FROM gallery_reactions GROUP BY kind'),
        pgPool.query(`SELECT COALESCE((payload->>'resolved')::boolean, false) AS resolved FROM gallery_reports`),
        pgPool.query('SELECT COUNT(*)::int AS cnt FROM gallery_origins'),
        pgPool.query(`
          SELECT usage_date, kind, SUM(used_count)::int AS cnt
          FROM ai_daily_usage
          WHERE subject_key LIKE 'ip:%'
          GROUP BY usage_date, kind
        `),
        pgPool.query('SELECT event_date, event_key, dimension, event_count FROM analytics_daily_events'),
        pgPool.query('SELECT activity_date, user_id FROM analytics_daily_active_users WHERE activity_date >= $1', [retentionWindowStartKey]),
        pgPool.query(`
          SELECT user_id, COUNT(*)::int AS active_days, MIN(activity_date) AS first_day, MAX(activity_date) AS last_day
          FROM analytics_daily_active_users
          GROUP BY user_id
        `),
        pgPool.query('SELECT MIN(activity_date) AS earliest FROM analytics_daily_active_users'),
        pgPool.query('SELECT COUNT(*)::int AS cnt FROM bans WHERE unban_at > NOW()'),
        pgPool.query("SELECT COUNT(*)::int AS cnt FROM rate_violations WHERE occurred_at >= NOW() - INTERVAL '24 hours'")
      ]);

      users = usersRes.rows.map((r) => ({
        id: String(r.id),
        username: r.username || '',
        email: r.email || '',
        emailVerified: Boolean(r.email_verified),
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
        lastActiveAt: r.last_active_at ? new Date(r.last_active_at).toISOString() : null,
        registerSource: String(r.register_source || '').trim(),
        registerSourceDetail: String(r.register_source_detail || '').trim(),
        registerLanding: String(r.register_landing || '').trim(),
        registerPlatform: String(r.register_platform || '').trim()
      }));
      entitlementsByUserId = new Map(
        entRes.rows.map((r) => [
          String(r.user_id),
          {
            tier: r.tier || 'free',
            source: r.source || 'default',
            foundingNumber: r.founding_number ?? null,
            expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : null
          }
        ])
      );
      inviteCodes = codesRes.rows;
      inviteRedemptions = redRes.rows;
      mapsMeta = mapsRes.rows.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
        updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
        baseMode: r.base_mode === 'light-city' ? 'lightCity' : r.base_mode === 'amap' ? 'amap' : 'plain',
        lineCount: Number(r.line_count || 0),
        stationCount: Number(r.station_count || 0),
        sectionCount: Number(r.section_count || 0)
      }));
      proOpsMapIds = new Set(proOpsRes.rows.map((r) => String(r.map_id)));
      galleryWorks = worksRes.rows.map((r) => ({
        ownerId: r.owner_id ? String(r.owner_id) : null,
        visibility: r.visibility || '',
        reviewStatus: r.review_status || '',
        example: Boolean(r.is_example),
        hasPublished: Boolean(r.has_published)
      }));
      galleryReactions = reactRes.rows;
      galleryReports = reportsRes.rows;
      galleryOriginsCount = Number(originsRes.rows[0]?.cnt || 0);
      aiRows = aiRes.rows.map((r) => ({
        usageDate: String(r.usage_date),
        kind: String(r.kind),
        count: Number(r.cnt || 0)
      }));
      eventRows = eventsRes.rows;
      dailyActiveRows = dailyActiveRes.rows.map((r) => ({
        activityDate: String(r.activity_date),
        userId: String(r.user_id)
      }));
      allTimeActiveSummaryByUser = new Map(
        allTimeActiveRes.rows.map((r) => [
          String(r.user_id),
          {
            activeDays: Number(r.active_days || 0),
            firstDay: r.first_day ? String(r.first_day) : null,
            lastDay: r.last_day ? String(r.last_day) : null
          }
        ])
      );
      activeHistoryStartDate = earliestActiveRes.rows[0]?.earliest ? String(earliestActiveRes.rows[0].earliest) : null;
      activeBans = Number(bansRes.rows[0]?.cnt || 0);
      violations24h = Number(violRes.rows[0]?.cnt || 0);
      if (feedbackService && typeof feedbackService.getSummaryCounts === 'function') {
        try {
          const fc = await feedbackService.getSummaryCounts();
          feedbackCounts = {
            total: Number(fc.total || 0),
            open: Number(fc.open || 0),
            inProgress: Number(fc.inProgress || 0),
            pending: Number(fc.pending || 0)
          };
        } catch {
          /* ignore */
        }
      }
    } else if (typeof readJsonDb === 'function') {
      const db = readJsonDb();
      users = (db.users || [])
        .map((u) => ({
          id: String(u.id),
          username: u.username || '',
          email: u.email || '',
          emailVerified: Boolean(u.emailVerified),
          createdAt: u.createdAt || null,
          lastActiveAt: u.lastActiveAt || null,
          registerSource: String(u.registerSource || u.register_source || '').trim(),
          registerSourceDetail: String(u.registerSourceDetail || u.register_source_detail || '').trim(),
          registerLanding: String(u.registerLanding || u.register_landing || '').trim(),
          registerPlatform: String(u.registerPlatform || u.register_platform || '').trim()
        }))
        .sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0));

      const rawEnts = db.user_entitlements && typeof db.user_entitlements === 'object' ? db.user_entitlements : {};
      entitlementsByUserId = new Map(
        Object.entries(rawEnts).map(([uid, ent]) => [
          String(uid),
          {
            tier: ent?.tier || 'free',
            source: ent?.source || 'default',
            foundingNumber: ent?.foundingNumber ?? null,
            expiresAt: ent?.expiresAt || null
          }
        ])
      );
      inviteCodes = Array.isArray(db.invite_codes) ? db.invite_codes : [];
      inviteRedemptions = Array.isArray(db.invite_redemptions) ? db.invite_redemptions : [];
      mapsMeta = (db.maps || []).map((m) => ({
        id: String(m.id),
        userId: String(m.userId),
        createdAt: m.createdAt || null,
        updatedAt: m.updatedAt || null,
        baseMode: resolveBaseMapMode(m.mapSettings),
        lineCount: Array.isArray(m.lines) ? m.lines.length : 0,
        stationCount: Array.isArray(m.stations) ? m.stations.length : 0,
        sectionCount: Array.isArray(m.sections) ? m.sections.length : 0
      }));
      // 兼容 storage.js 真实写入键名 map_pro_ops，同时保留旧测试夹具 proOpsByMapId 回退
      const rawProOps =
        db.map_pro_ops && typeof db.map_pro_ops === 'object' && !Array.isArray(db.map_pro_ops)
          ? db.map_pro_ops
          : (db.proOpsByMapId && typeof db.proOpsByMapId === 'object' ? db.proOpsByMapId : {});
      proOpsMapIds = new Set(Object.keys(rawProOps));

      const g = db.gallery || { works: [], reactions: [], reports: [], origins: [] };
      galleryWorks = (g.works || []).map((w) => ({
        ownerId: w.ownerId ? String(w.ownerId) : null,
        visibility: w.visibility || '',
        reviewStatus: w.reviewStatus || '',
        example: Boolean(w.example),
        hasPublished: Boolean(w.published)
      }));
      const likeCount = (g.reactions || []).filter((r) => r.kind === 'like').length;
      const saveCount = (g.reactions || []).filter((r) => r.kind === 'save').length;
      galleryReactions = [
        { kind: 'like', cnt: likeCount },
        { kind: 'save', cnt: saveCount }
      ];
      galleryReports = (g.reports || []).map((r) => ({ resolved: Boolean(r?.payload?.resolved) }));
      galleryOriginsCount = Array.isArray(g.origins) ? g.origins.length : 0;

      const aiBucket = db.ai_daily_usage && typeof db.ai_daily_usage === 'object' ? db.ai_daily_usage : {};
      for (const [k, v] of Object.entries(aiBucket)) {
        const first = k.indexOf(':');
        const second = k.indexOf(':', first + 1);
        if (first < 0 || second < 0) continue;
        const usageDate = k.slice(0, first);
        const kind = k.slice(first + 1, second);
        const subjectKey = k.slice(second + 1);
        if (!subjectKey.startsWith('ip:')) continue;
        aiRows.push({ usageDate, kind, count: Number(v || 0) });
      }

      const evBucket = db.analytics_daily_events && typeof db.analytics_daily_events === 'object' ? db.analytics_daily_events : {};
      for (const [k, v] of Object.entries(evBucket)) {
        const [event_date, event_key, dimension] = k.split('|');
        eventRows.push({ event_date, event_key, dimension: dimension || '', event_count: Number(v || 0) });
      }

      const dauBucket =
        db.analytics_daily_active_users && typeof db.analytics_daily_active_users === 'object' && !Array.isArray(db.analytics_daily_active_users)
          ? db.analytics_daily_active_users
          : {};
      const recordedDates = Object.keys(dauBucket).filter((d) => Array.isArray(dauBucket[d]) && dauBucket[d].length > 0).sort();
      activeHistoryStartDate = recordedDates.length > 0 ? recordedDates[0] : null;
      for (const d of recordedDates) {
        for (const uid of dauBucket[d]) {
          const idStr = String(uid);
          dailyActiveRows.push({ activityDate: d, userId: idStr });
          const cur = allTimeActiveSummaryByUser.get(idStr);
          if (!cur) {
            allTimeActiveSummaryByUser.set(idStr, { activeDays: 1, firstDay: d, lastDay: d });
          } else {
            cur.activeDays += 1;
            if (d < cur.firstDay) cur.firstDay = d;
            if (d > cur.lastDay) cur.lastDay = d;
          }
        }
      }

      activeBans = (db.bans || []).filter((b) => Date.parse(b.unbanAt || 0) > nowMs).length;
      const violationsList = Array.isArray(db.rate_violations) ? db.rate_violations : (Array.isArray(db.rateViolations) ? db.rateViolations : []);
      violations24h = violationsList.filter((v) => Date.parse(v.occurredAt || 0) >= cutoff24hMs).length;
      const fbList = Array.isArray(db.user_feedback) ? db.user_feedback : [];
      const fbOpen = fbList.filter((f) => f.status === 'open').length;
      const fbInProg = fbList.filter((f) => f.status === 'in_progress').length;
      feedbackCounts = {
        total: fbList.length,
        open: fbOpen,
        inProgress: fbInProg,
        pending: fbOpen + fbInProg
      };
    }

    // 1. 地图聚合 & 映射到用户
    const mapCountByUser = new Map();
    const latestMapUpdateByUser = new Map();
    const proOpsUsers = new Set();
    const newMapsByDay = new Map();
    const baseMaps = { plain: 0, lightCity: 0, amap: 0 };
    let totalLines = 0;
    let totalStations = 0;
    let totalSections = 0;
    let mapsUpdated7d = 0;
    let mapsUpdated30d = 0;

    for (const m of mapsMeta) {
      mapCountByUser.set(m.userId, (mapCountByUser.get(m.userId) || 0) + 1);
      totalLines += m.lineCount;
      totalStations += m.stationCount;
      totalSections += m.sectionCount;
      if (Object.prototype.hasOwnProperty.call(baseMaps, m.baseMode)) baseMaps[m.baseMode] += 1;
      else baseMaps.plain += 1;

      if (proOpsMapIds.has(m.id)) proOpsUsers.add(m.userId);

      const updMs = Date.parse(m.updatedAt || m.createdAt || 0);
      if (Number.isFinite(updMs)) {
        if (updMs >= cutoff7dMs) mapsUpdated7d += 1;
        if (updMs >= cutoff30dMs) mapsUpdated30d += 1;
        const prev = latestMapUpdateByUser.get(m.userId) || 0;
        if (updMs > prev) latestMapUpdateByUser.set(m.userId, updMs);
      }

      const cDay = dateKeyFromTimestamp(m.createdAt);
      if (cDay) newMapsByDay.set(cDay, (newMapsByDay.get(cDay) || 0) + 1);
    }

    // 2. 用户统计、DAU/WAU/MAU、回访与留存、注册来源归因
    let verified = 0;
    let newToday = 0;
    let new7d = 0;
    let new30d = 0;
    const newUsersByDay = new Map();
    const dailyActiveSets = new Map(); // date -> Set<userId>（来自 analytics_daily_active_users，永不被后续登录覆盖）
    const activeDatesByUser = new Map(); // userId -> Set<date>
    const dauSet = new Set();
    const wauSet = new Set();
    const mauSet = new Set();
    const rangeDateSet = new Set(dateKeys);

    for (const row of dailyActiveRows) {
      if (!row.activityDate || !row.userId) continue;
      let set = dailyActiveSets.get(row.activityDate);
      if (!set) {
        set = new Set();
        dailyActiveSets.set(row.activityDate, set);
      }
      set.add(row.userId);
      let userDays = activeDatesByUser.get(row.userId);
      if (!userDays) {
        userDays = new Set();
        activeDatesByUser.set(row.userId, userDays);
      }
      userDays.add(row.activityDate);
      if (row.activityDate === todayKey) dauSet.add(row.userId);
      if (last7Keys.has(row.activityDate)) wauSet.add(row.userId);
      if (last30Keys.has(row.activityDate)) mauSet.add(row.userId);
    }

    const regDayByUser = new Map();
    const returnedByUser = new Map();
    const activeDaysCountByUser = new Map();
    let returningUsersTotal = 0;
    let matureUsersTotal = 0;
    let returningMatureUsers = 0;
    const returning7dSet = new Set();
    const returning30dSet = new Set();
    const rangeActiveDaysBuckets = { days1: 0, days2: 0, days3to5: 0, days6Plus: 0 };
    let rangeActiveUsersCount = 0;
    let rangeActiveDaysSum = 0;

    const todayEpoch = dayKeyToEpochDay(todayKey);
    const cohortDefs = [
      { key: 'd1', label: '次日留存 (D1)', horizon: 1, exact: true },
      { key: 'd3', label: '3 日内回访', horizon: 3, exact: false },
      { key: 'd7', label: '7 日内回访', horizon: 7, exact: false },
      { key: 'd30', label: '30 日内回访', horizon: 30, exact: false }
    ];
    const cohortStats = cohortDefs.map((def) => ({
      key: def.key,
      label: def.label,
      horizon: def.horizon,
      eligible: 0,
      returned: 0
    }));

    // 注册来源聚合辅助（同时维护全量与所选时间窗口，方便对比近期推广效果与全站大盘）
    let sourceHistoryStartDate = null;
    const makeAcqAgg = () => ({
      totalUsers: 0,
      trackedUsers: 0,
      channelsMap: new Map(), // channel -> { channel, users, verified, withMaps, returned }
      detailsMap: new Map(), // `${channel}::${detail}` -> { channel, detail, users }
      landings: { '/': 0, '/gallery': 0, '/works': 0, '/other': 0 },
      platforms: { web_desktop: 0, web_mobile: 0, windows: 0, android: 0 }
    });
    const acqAll = makeAcqAgg();
    const acqRange = makeAcqAgg();

    const recordAcqUser = (bucket, u, hasMaps, hasReturned) => {
      bucket.totalUsers += 1;
      const ch = u.registerSource || 'legacy';
      if (u.registerSource) bucket.trackedUsers += 1;
      let rec = bucket.channelsMap.get(ch);
      if (!rec) {
        rec = { channel: ch, users: 0, verified: 0, withMaps: 0, returned: 0 };
        bucket.channelsMap.set(ch, rec);
      }
      rec.users += 1;
      if (u.emailVerified) rec.verified += 1;
      if (hasMaps) rec.withMaps += 1;
      if (hasReturned) rec.returned += 1;

      if (u.registerSource && u.registerSourceDetail) {
        const dk = `${u.registerSource}::${u.registerSourceDetail}`;
        let dRec = bucket.detailsMap.get(dk);
        if (!dRec) {
          dRec = { channel: u.registerSource, detail: u.registerSourceDetail, users: 0 };
          bucket.detailsMap.set(dk, dRec);
        }
        dRec.users += 1;
      }
      if (u.registerLanding && Object.prototype.hasOwnProperty.call(bucket.landings, u.registerLanding)) {
        bucket.landings[u.registerLanding] += 1;
      }
      if (u.registerPlatform && Object.prototype.hasOwnProperty.call(bucket.platforms, u.registerPlatform)) {
        bucket.platforms[u.registerPlatform] += 1;
      }
    };

    for (const u of users) {
      if (u.emailVerified) verified += 1;
      const cDay = dateKeyFromTimestamp(u.createdAt);
      if (cDay) {
        regDayByUser.set(u.id, cDay);
        newUsersByDay.set(cDay, (newUsersByDay.get(cDay) || 0) + 1);
        if (cDay === todayKey) newToday += 1;
        if (last7Keys.has(cDay)) new7d += 1;
        if (last30Keys.has(cDay)) new30d += 1;
        if (u.registerSource && (!sourceHistoryStartDate || cDay < sourceHistoryStartDate)) {
          sourceHistoryStartDate = cDay;
        }
      }

      // 顶部 DAU/WAU/MAU 快照结合历史表与最近活跃时间（兼容刚上线按日活跃表前的老用户）
      const activeMs = Math.max(
        Date.parse(u.lastActiveAt || 0) || 0,
        latestMapUpdateByUser.get(u.id) || 0,
        Date.parse(u.createdAt || 0) || 0
      );
      const fallbackActiveDay = activeMs > 0 ? dateKeyFromTimestamp(activeMs) : null;
      if (fallbackActiveDay) {
        if (fallbackActiveDay === todayKey) dauSet.add(u.id);
        if (last7Keys.has(fallbackActiveDay)) wauSet.add(u.id);
        if (last30Keys.has(fallbackActiveDay)) mauSet.add(u.id);
      }

      // 回访判定：任一已记录活跃日严格晚于注册日，或兼容老用户的 lastActiveAt/地图更新日严格晚于注册日
      const userDays = activeDatesByUser.get(u.id);
      const allTimeSummary = allTimeActiveSummaryByUser.get(u.id);
      let hasReturned = false;
      if (cDay) {
        if (allTimeSummary?.lastDay && allTimeSummary.lastDay > cDay) hasReturned = true;
        if (!hasReturned && userDays) {
          for (const d of userDays) {
            if (d > cDay) {
              hasReturned = true;
              break;
            }
          }
        }
        if (!hasReturned && fallbackActiveDay && fallbackActiveDay > cDay) {
          hasReturned = true;
        }
      }
      returnedByUser.set(u.id, hasReturned);
      if (hasReturned) returningUsersTotal += 1;
      if (cDay && cDay < todayKey) {
        matureUsersTotal += 1;
        if (hasReturned) returningMatureUsers += 1;
      }

      // 累计活跃天数（结合按日活跃表与老用户兜底）
      let totalActiveDays = allTimeSummary?.activeDays || 0;
      if (totalActiveDays === 0) {
        totalActiveDays = cDay ? (hasReturned ? 2 : 1) : (fallbackActiveDay ? 1 : 0);
      } else if (cDay && allTimeSummary.firstDay > cDay) {
        totalActiveDays += 1;
      }
      activeDaysCountByUser.set(u.id, totalActiveDays);

      // 近 7 日 / 近 30 日老客回访
      if (cDay) {
        if (userDays) {
          for (const d of userDays) {
            if (d > cDay) {
              if (last7Keys.has(d)) returning7dSet.add(u.id);
              if (last30Keys.has(d)) returning30dSet.add(u.id);
            }
          }
        }
        if (fallbackActiveDay && fallbackActiveDay > cDay) {
          if (last7Keys.has(fallbackActiveDay)) returning7dSet.add(u.id);
          if (last30Keys.has(fallbackActiveDay)) returning30dSet.add(u.id);
        }
      }

      // 所选时间窗口内的活跃天数分布（回访频次）
      let daysInRange = 0;
      if (userDays) {
        for (const d of userDays) {
          if (rangeDateSet.has(d)) daysInRange += 1;
        }
      }
      if (daysInRange === 0 && fallbackActiveDay && rangeDateSet.has(fallbackActiveDay)) {
        daysInRange = 1;
      }
      if (daysInRange > 0) {
        rangeActiveUsersCount += 1;
        rangeActiveDaysSum += daysInRange;
        if (daysInRange === 1) rangeActiveDaysBuckets.days1 += 1;
        else if (daysInRange === 2) rangeActiveDaysBuckets.days2 += 1;
        else if (daysInRange <= 5) rangeActiveDaysBuckets.days3to5 += 1;
        else rangeActiveDaysBuckets.days6Plus += 1;
      }

      // 新用户留存 / 回访率队列（仅统计 activeHistoryStartDate 之后且已成熟的新注册用户，绝不把缺失历史误算为 0% 流失）
      if (cDay && activeHistoryStartDate && cDay >= activeHistoryStartDate && todayEpoch !== null) {
        const regEpoch = dayKeyToEpochDay(cDay);
        if (regEpoch !== null) {
          const ageDays = todayEpoch - regEpoch;
          for (let ci = 0; ci < cohortDefs.length; ci += 1) {
            const def = cohortDefs[ci];
            if (ageDays < def.horizon) continue;
            cohortStats[ci].eligible += 1;
            let hit = false;
            if (userDays && userDays.size > 0) {
              if (def.exact) {
                hit = userDays.has(epochDayToDateKey(regEpoch + def.horizon));
              } else {
                for (let offset = 1; offset <= def.horizon; offset += 1) {
                  if (userDays.has(epochDayToDateKey(regEpoch + offset))) {
                    hit = true;
                    break;
                  }
                }
              }
            }
            if (hit) cohortStats[ci].returned += 1;
          }
        }
      }

      // 归入注册来源统计（全量 + 所选窗口）
      const hasMaps = (mapCountByUser.get(u.id) || 0) > 0;
      recordAcqUser(acqAll, u, hasMaps, hasReturned);
      if (cDay && rangeDateSet.has(cDay)) {
        recordAcqUser(acqRange, u, hasMaps, hasReturned);
      }
    }

    const dau = dauSet.size;
    const wau = wauSet.size;
    const mau = mauSet.size;

    let todayReturningUsers = 0;
    let todayNewActiveUsers = 0;
    for (const uid of dauSet) {
      const cDay = regDayByUser.get(uid);
      if (cDay && cDay < todayKey) todayReturningUsers += 1;
      else todayNewActiveUsers += 1;
    }

    const finalizeAcq = (bucket) => ({
      totalUsers: bucket.totalUsers,
      trackedUsers: bucket.trackedUsers,
      channels: [...bucket.channelsMap.values()].sort((a, b) => {
        if (a.channel === 'legacy' && b.channel !== 'legacy') return 1;
        if (b.channel === 'legacy' && a.channel !== 'legacy') return -1;
        return b.users - a.users || a.channel.localeCompare(b.channel);
      }),
      topDetails: [...bucket.detailsMap.values()]
        .sort((a, b) => b.users - a.users || a.detail.localeCompare(b.detail))
        .slice(0, 8),
      landings: bucket.landings,
      platforms: bucket.platforms
    });

    const acquisition = {
      sourceHistoryStartDate,
      all: finalizeAcq(acqAll),
      range: finalizeAcq(acqRange)
    };

    const retention = {
      historyStartDate: activeHistoryStartDate,
      returningUsersTotal,
      matureUsersTotal,
      returningRate:
        matureUsersTotal > 0
          ? Math.round((returningMatureUsers / matureUsersTotal) * 1000) / 10
          : users.length > 0
            ? Math.round((returningUsersTotal / users.length) * 1000) / 10
            : 0,
      todayReturningUsers,
      todayNewActiveUsers,
      returning7d: returning7dSet.size,
      returning30d: returning30dSet.size,
      stickinessRate: mau > 0 ? Math.round((dau / mau) * 1000) / 10 : 0,
      wauMauRate: mau > 0 ? Math.round((wau / mau) * 1000) / 10 : 0,
      avgActiveDaysRange:
        rangeActiveUsersCount > 0 ? Math.round((rangeActiveDaysSum / rangeActiveUsersCount) * 10) / 10 : 0,
      activeUsersRange: rangeActiveUsersCount,
      frequencyBuckets: rangeActiveDaysBuckets,
      cohorts: cohortStats.map((c) => ({
        key: c.key,
        label: c.label,
        horizon: c.horizon,
        eligible: c.eligible,
        returned: c.returned,
        rate: c.eligible > 0 ? Math.round((c.returned / c.eligible) * 1000) / 10 : null
      }))
    };

    // 3. 会员与邀请码
    const membershipBuckets = computeMembershipBuckets(users, entitlementsByUserId, nowMs);
    const inviteSummary = summarizeInvites(inviteCodes, inviteRedemptions);
    const redeemedUserSet = new Set(inviteRedemptions.map((r) => String(r.user_id ?? r.userId ?? '')).filter(Boolean));
    for (const [uid, ent] of entitlementsByUserId.entries()) {
      if (ent.tier === 'pro' || ent.tier === 'founding') redeemedUserSet.add(uid);
    }

    // 4. 作品广场
    let publicWorks = 0;
    let userPublicWorks = 0;
    let officialExamples = 0;
    let pendingReview = 0;
    let returnedWorks = 0;
    let hiddenWorks = 0;
    for (const w of galleryWorks) {
      if (w.visibility === 'public' && w.hasPublished) {
        publicWorks += 1;
        if (w.example || !w.ownerId) officialExamples += 1;
        else userPublicWorks += 1;
      }
      if (w.reviewStatus === 'pending') pendingReview += 1;
      else if (w.reviewStatus === 'returned') returnedWorks += 1;
      if (w.visibility === 'hidden') hiddenWorks += 1;
    }
    const totalLikes = Number(galleryReactions.find((r) => r.kind === 'like')?.cnt || 0);
    const totalSaves = Number(galleryReactions.find((r) => r.kind === 'save')?.cnt || 0);
    const unresolvedReports = galleryReports.filter((r) => !r.resolved).length;

    // 5. 轻量埋点聚合（先执行，以便同时合并官方 AI 长期无 PII 每日总量）
    const evAgg = aggregateEventRows(eventRows, dateKeys, todayKey);

    // 6. 官方 AI 日用量（长期趋势取 analytics_daily_events 与短期配额明细 ai_daily_usage 的较大值，
    // 既让 30/90 天历史不受短期清理影响，又不遗漏本次升级前已记入配额表的当日数据）
    const officialAiByDateKind = new Map(evAgg.officialAiEventByDateKind);
    for (const r of aiRows) {
      const cnt = Number(r.count || 0);
      if (cnt <= 0) continue;
      const kind = r.kind === 'translate' ? 'translate' : 'edit';
      const dk = `${r.usageDate}|${kind}`;
      officialAiByDateKind.set(dk, Math.max(officialAiByDateKind.get(dk) || 0, cnt));
    }

    let todayEdit = 0;
    let todayTranslate = 0;
    let last7dEdit = 0;
    let last7dTranslate = 0;
    let last30dEdit = 0;
    let last30dTranslate = 0;
    const aiOfficialByDay = new Map();
    let aiHistoryStartDate = null;

    for (const [dk, cnt] of officialAiByDateKind.entries()) {
      if (cnt <= 0) continue;
      const [usageDate, kind] = dk.split('|');
      if (usageDate && (!aiHistoryStartDate || usageDate < aiHistoryStartDate)) {
        aiHistoryStartDate = usageDate;
      }
      aiOfficialByDay.set(usageDate, (aiOfficialByDay.get(usageDate) || 0) + cnt);
      if (kind === 'translate') {
        if (usageDate === todayKey) todayTranslate += cnt;
        if (last7Keys.has(usageDate)) last7dTranslate += cnt;
        if (last30Keys.has(usageDate)) last30dTranslate += cnt;
      } else {
        if (usageDate === todayKey) todayEdit += cnt;
        if (last7Keys.has(usageDate)) last7dEdit += cnt;
        if (last30Keys.has(usageDate)) last30dEdit += cnt;
      }
    }

    // 7. 趋势数组（历史按日活跃、每日老客回访与官方 AI 用量均在早于开始记录日时返回 null 表示暂无历史数据，避免误读为 0）
    const trends = dateKeys.map((date) => {
      const dEv = evAgg.perDay.get(date) || { exportVideo: 0, exportPng: 0, exportSvg: 0, aiByok: 0, paywallHits: 0 };
      const hasActiveHistory = Boolean(activeHistoryStartDate && date >= activeHistoryStartDate);
      const hasAiHistory = Boolean(aiHistoryStartDate && date >= aiHistoryStartDate);
      let dayReturning = null;
      if (hasActiveHistory) {
        const activeSet = dailyActiveSets.get(date);
        let retCnt = 0;
        if (activeSet) {
          for (const uid of activeSet) {
            const cDay = regDayByUser.get(uid);
            if (cDay && cDay < date) retCnt += 1;
          }
        }
        dayReturning = retCnt;
      }
      return {
        date,
        newUsers: newUsersByDay.get(date) || 0,
        activeUsers: hasActiveHistory ? (dailyActiveSets.get(date)?.size || 0) : null,
        returningUsers: dayReturning,
        newMaps: newMapsByDay.get(date) || 0,
        exportVideo: dEv.exportVideo,
        exportPng: dEv.exportPng,
        exportSvg: dEv.exportSvg,
        aiOfficial: hasAiHistory ? (aiOfficialByDay.get(date) || 0) : null,
        aiByok: dEv.aiByok,
        paywallHits: dEv.paywallHits
      };
    });

    // 8. 各功能累计使用人数（独立去重计数，非严格顺序付费转化漏斗）
    const funnel = [
      { key: 'registered', label: '注册用户', count: users.length },
      { key: 'verified', label: '邮箱已验证', count: verified },
      { key: 'created_map', label: '创建过云端地图', count: mapCountByUser.size },
      { key: 'used_pro_ops', label: '启用过专业运营', count: proOpsUsers.size },
      { key: 'redeemed_or_paid', label: '已兑换码 / 拥有 Pro·买断权益（含免费码）', count: redeemedUserSet.size }
    ];

    // 9. 最近 12 位注册用户（邮箱脱敏，方便排障）
    const recentUsers = users.slice(0, 12).map((u) => {
      const ent = entitlementsByUserId.get(u.id);
      let effectiveTier = 'free';
      if (ent?.tier === 'founding') effectiveTier = 'founding';
      else if (ent?.tier === 'pro') {
        const expMs = ent.expiresAt ? Date.parse(ent.expiresAt) : Infinity;
        effectiveTier = !Number.isFinite(expMs) || expMs > nowMs ? 'pro' : 'pro_expired';
      }
      const lastActiveMs = Math.max(
        Date.parse(u.lastActiveAt || 0) || 0,
        latestMapUpdateByUser.get(u.id) || 0
      );
      return {
        id: u.id,
        username: u.username,
        maskedEmail: maskEmail(u.email),
        emailVerified: u.emailVerified,
        tier: effectiveTier,
        foundingNumber: ent?.foundingNumber ?? null,
        mapCount: mapCountByUser.get(u.id) || 0,
        registerSource: u.registerSource || 'legacy',
        registerSourceDetail: u.registerSourceDetail || '',
        activeDays: activeDaysCountByUser.get(u.id) || 1,
        returned: Boolean(returnedByUser.get(u.id)),
        createdAt: u.createdAt,
        lastActiveAt: lastActiveMs > 0 ? new Date(lastActiveMs).toISOString() : u.createdAt
      };
    });

    const policy = membership && typeof membership.getRuntimePolicy === 'function'
      ? membership.getRuntimePolicy(nowMs)
      : membership && typeof membership.getPublicRegistrationPolicy === 'function'
        ? membership.getPublicRegistrationPolicy(nowMs)
        : { mode: 'off', inviteGateMode: 'off', phase: 'early_bird', earlyBirdActive: true, earlyBirdEndAt: null };

    return {
      generatedAt: new Date(nowMs).toISOString(),
      rangeDays,
      storageMode: pgPool ? 'postgres' : 'json',
      activeHistoryStartDate,
      aiHistoryStartDate,
      users: {
        total: users.length,
        verified,
        unverified: Math.max(0, users.length - verified),
        verifiedRate: users.length > 0 ? Math.round((verified / users.length) * 1000) / 10 : 0,
        newToday,
        new7d,
        new30d,
        dau,
        wau,
        mau,
        usersWithMaps: mapCountByUser.size,
        usersWithProOps: proOpsUsers.size
      },
      membership: {
        mode: policy.mode,
        inviteGateMode: policy.inviteGateMode,
        phase: policy.phase,
        earlyBirdActive: Boolean(policy.earlyBirdActive),
        earlyBirdEndAt: policy.earlyBirdEndAt || null,
        tiers: membershipBuckets.tiers,
        proExpiring7d: membershipBuckets.proExpiring7d,
        foundingSlotsUsed: membershipBuckets.foundingSlotsUsed,
        invites: inviteSummary
      },
      content: {
        totalMaps: mapsMeta.length,
        mapsUpdated7d,
        mapsUpdated30d,
        avgMapsPerCreator: mapCountByUser.size > 0 ? Math.round((mapsMeta.length / mapCountByUser.size) * 10) / 10 : 0,
        totalLines,
        totalStations,
        totalSections,
        proOpsMaps: proOpsMapIds.size,
        baseMaps
      },
      gallery: {
        publicWorks,
        userPublicWorks,
        officialExamples,
        pendingReview,
        returnedWorks,
        hiddenWorks,
        totalLikes,
        totalSaves,
        totalForks: galleryOriginsCount,
        unresolvedReports,
        totalReports: galleryReports.length
      },
      feedback: feedbackCounts,
      aiAndSecurity: {
        todayEdit,
        todayTranslate,
        last7dEdit,
        last7dTranslate,
        last30dEdit,
        last30dTranslate,
        byokEditTotal: evAgg.byok.byokEditTotal,
        byokTranslateTotal: evAgg.byok.byokTranslateTotal,
        byokEditRange: evAgg.byok.byokEditRange,
        byokTranslateRange: evAgg.byok.byokTranslateRange,
        activeBans,
        violations24h
      },
      exports: evAgg.exports,
      engagement: evAgg.engagement,
      acquisition,
      retention,
      funnel,
      trends,
      recentUsers
    };
  }

  return {
    ensureSchema,
    recordDailyActiveUser,
    recordEvent,
    recordEventsBatch,
    getAdminOverview
  };
}

module.exports = {
  ALLOWED_EVENT_DIMS,
  sanitizeAnalyticsEvent,
  createAnalyticsService
};
