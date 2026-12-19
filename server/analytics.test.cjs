'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const http = require('node:http');

const { sanitizeAnalyticsEvent, createAnalyticsService } = require('./lib/analytics');
const { createStorage } = require('./lib/storage');
const registerAnalyticsRoutes = require('./routes/analytics');

test('sanitizeAnalyticsEvent strictly enforces event & dimension whitelists', () => {
  assert.deepEqual(sanitizeAnalyticsEvent('export_video', 'mp4_1080p'), {
    eventKey: 'export_video',
    dimension: 'mp4_1080p'
  });
  assert.deepEqual(sanitizeAnalyticsEvent('export_video', 'unexpected_codec'), {
    eventKey: 'export_video',
    dimension: 'other'
  });
  assert.deepEqual(sanitizeAnalyticsEvent('export_svg', ''), {
    eventKey: 'export_svg',
    dimension: 'all'
  });
  assert.equal(sanitizeAnalyticsEvent('evil_drop_table', 'x'), null);
  assert.equal(sanitizeAnalyticsEvent('app_launch', 'smart_fridge'), null);
});

test('analytics service aggregates all core metrics accurately in JSON mode without double-counting AI', async () => {
  const nowMs = Date.parse('2026-12-05T03:00:00.000Z'); // 2026-12-05 11:00 UTC+8
  const todayIso = '2026-12-05T02:00:00.000Z';
  const threeDaysAgoIso = '2026-12-02T04:00:00.000Z';
  const twentyDaysAgoIso = '2026-11-15T04:00:00.000Z';

  let db = {
    seq: { user: 5, map: 5 },
    users: [
      { id: 'u1', username: 'Admin', email: 'admin@transitcanvas.com', emailVerified: true, createdAt: twentyDaysAgoIso, lastActiveAt: todayIso },
      { id: 'u2', username: 'ProUser', email: 'pro@example.com', emailVerified: true, createdAt: threeDaysAgoIso, lastActiveAt: threeDaysAgoIso },
      { id: 'u3', username: 'ExpiredUser', email: 'exp@example.com', emailVerified: true, createdAt: twentyDaysAgoIso, lastActiveAt: twentyDaysAgoIso },
      { id: 'u4', username: 'NewFree', email: 'free@example.com', emailVerified: false, createdAt: todayIso, lastActiveAt: todayIso }
    ],
    user_entitlements: {
      u1: { tier: 'founding', source: 'paid_code', foundingNumber: 1, expiresAt: null },
      u2: { tier: 'pro', source: 'beta_free', expiresAt: '2026-12-08T00:00:00.000Z' }, // expiring within 7d
      u3: { tier: 'pro', source: 'beta_free', expiresAt: '2026-12-01T00:00:00.000Z' }  // expired
    },
    invite_codes: [
      { code: 'PAID-001', kind: 'beta_founding', batch_tag: 'early-bird', max_uses: 1, used_count: 1, disabled: false },
      { code: 'FREE-001', kind: 'beta_free', batch_tag: 'wave1', max_uses: 20, used_count: 2, disabled: false }
    ],
    invite_redemptions: [
      { id: 'r1', code: 'PAID-001', user_id: 'u1', code_kind: 'beta_founding', granted_tier: 'founding' },
      { id: 'r2', code: 'FREE-001', user_id: 'u2', code_kind: 'beta_free', granted_tier: 'pro' }
    ],
    maps: [
      {
        id: 'm1',
        userId: 'u1',
        name: 'Shanghai',
        createdAt: threeDaysAgoIso,
        updatedAt: todayIso,
        lines: [{ id: 'l1' }, { id: 'l2' }],
        stations: [{ id: 's1' }, { id: 's2' }, { id: 's3' }],
        sections: [{ id: 'sec1' }],
        mapSettings: { baseMap: { mode: 'light-city' } }
      },
      {
        id: 'm2',
        userId: 'u2',
        name: 'Tokyo',
        createdAt: threeDaysAgoIso,
        updatedAt: threeDaysAgoIso,
        lines: [{ id: 'l3' }],
        stations: [{ id: 's4' }, { id: 's5' }],
        sections: [],
        mapSettings: { baseMap: { mode: 'amap' } }
      }
    ],
    map_pro_ops: {
      m1: { schemaVersion: 1, proOps: { schemaVersion: 1, servicePatterns: [{ id: 'sp1' }] } }
    },
    gallery: {
      works: [
        { id: 'ex1', ownerId: null, visibility: 'public', reviewStatus: 'approved', example: true, published: {} },
        { id: 'w1', ownerId: 'u1', visibility: 'public', reviewStatus: 'approved', example: false, published: {} },
        { id: 'w2', ownerId: 'u2', visibility: 'private', reviewStatus: 'pending', example: false, published: null }
      ],
      reactions: [
        { workId: 'w1', userId: 'u2', kind: 'like' },
        { workId: 'w1', userId: 'u3', kind: 'like' },
        { workId: 'w1', userId: 'u2', kind: 'save' }
      ],
      reports: [
        { id: 'rep1', workId: 'w1', userId: 'u3', payload: { resolved: false } },
        { id: 'rep2', workId: 'w1', userId: 'u4', payload: { resolved: true } }
      ],
      origins: [{ mapId: 'm2', userId: 'u2', origin: { id: 'ex1' } }]
    },
    // Includes BOTH userId and ip: rows for the same call -> must only count ip: rows so we don't double-count!
    ai_daily_usage: {
      '2026-12-05:edit:u1': 4,
      '2026-12-05:edit:ip:1.2.3.4': 4,
      '2026-12-05:translate:u2': 7,
      '2026-12-05:translate:ip:5.6.7.8': 7
    },
    bans: [{ id: 'b1', key: '9.9.9.9', unbanAt: '2026-12-06T00:00:00.000Z' }],
    rate_violations: [{ id: 'v1', occurredAt: todayIso }]
  };

  const analytics = createAnalyticsService({
    readJsonDb: () => db,
    writeJsonDb: (next) => { db = next; }
  });

  await analytics.recordEvent('export_video', 'mp4_1080p', 2, nowMs);
  await analytics.recordEvent('export_video', 'webm_720p', 1, nowMs);
  await analytics.recordEventsBatch(
    [
      { event: 'export_png', dim: 'light-city' },
      { event: 'export_svg', dim: 'all' },
      { event: 'export_signage', dim: 'png' },
      { event: 'app_launch', dim: 'windows' },
      { event: 'app_session', dim: 'signed_in' },
      { event: 'app_locale', dim: 'zh-CN' },
      { event: 'paywall_hit', dim: 'svg_export' },
      { event: 'ai_byok_use', dim: 'edit' }
    ],
    nowMs
  );

  const overview = await analytics.getAdminOverview({ days: 7, nowMs });

  assert.equal(overview.rangeDays, 7);
  assert.equal(overview.trends.length, 7);
  assert.equal(overview.users.total, 4);
  assert.equal(overview.users.verified, 3);
  assert.equal(overview.users.verifiedRate, 75);
  assert.equal(overview.users.newToday, 1);
  assert.equal(overview.users.dau, 2); // u1 + u4 active today
  assert.equal(overview.users.wau, 3); // u1 + u2 + u4 active in 7d
  assert.equal(overview.users.mau, 4);

  assert.deepEqual(overview.membership.tiers, { free: 1, proActive: 1, proExpired: 1, founding: 1 });
  assert.equal(overview.membership.proExpiring7d, 1);
  assert.equal(overview.membership.invites.totalCodes, 2);
  assert.equal(overview.membership.invites.totalRedemptions, 2);

  assert.equal(overview.content.totalMaps, 2);
  assert.equal(overview.content.totalLines, 3);
  assert.equal(overview.content.totalStations, 5);
  assert.equal(overview.content.proOpsMaps, 1);
  assert.deepEqual(overview.content.baseMaps, { plain: 0, lightCity: 1, amap: 1 });

  assert.equal(overview.gallery.publicWorks, 2);
  assert.equal(overview.gallery.userPublicWorks, 1);
  assert.equal(overview.gallery.pendingReview, 1);
  assert.equal(overview.gallery.totalLikes, 2);
  assert.equal(overview.gallery.totalSaves, 1);
  assert.equal(overview.gallery.totalForks, 1);
  assert.equal(overview.gallery.unresolvedReports, 1);

  assert.equal(overview.aiAndSecurity.todayEdit, 4);
  assert.equal(overview.aiAndSecurity.todayTranslate, 7);
  assert.equal(overview.aiAndSecurity.byokEditTotal, 1);
  assert.equal(overview.aiAndSecurity.activeBans, 1);
  assert.equal(overview.aiAndSecurity.violations24h, 1);

  assert.equal(overview.exports.total.video, 3);
  assert.equal(overview.exports.videoBreakdown.mp4_1080p, 2);
  assert.equal(overview.exports.videoBreakdown.webm_720p, 1);
  assert.equal(overview.exports.total.png, 1);
  assert.equal(overview.exports.total.svg, 1);
  assert.equal(overview.exports.total.signage, 1);
  assert.equal(overview.engagement.platforms.windows, 1);
  assert.equal(overview.engagement.paywallHits[0].reason, 'svg_export');
  assert.equal(overview.recentUsers[0].maskedEmail, 'fr***e@example.com');
});

test('admin stats route blocks non-admins with 403 and serves overview to admins', async () => {
  let db = { users: [], maps: [], gallery: { works: [], reactions: [], reports: [], origins: [] } };
  const analytics = createAnalyticsService({
    readJsonDb: () => db,
    writeJsonDb: (next) => { db = next; }
  });

  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => {
    req.userId = req.headers['x-test-user'] || null;
    if (!req.userId) return res.status(401).json({ message: '未登录' });
    next();
  };
  const membership = {
    async resolveUserContext(userId) {
      return { isAdmin: userId === 'admin-1' };
    },
    getPublicRegistrationPolicy() {
      return { mode: 'admin_only', inviteGateMode: 'off', phase: 'early_bird', earlyBirdActive: true, earlyBirdEndAt: null };
    }
  };
  registerAnalyticsRoutes(app, {
    auth,
    asyncHandler: (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next),
    membership,
    analytics
  });

  const server = await new Promise((resolve) => {
    const s = http.createServer(app);
    s.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const evRes = await fetch(`${baseUrl}/api/analytics/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'export_video', dim: 'mp4_1080p' })
    });
    assert.equal(evRes.status, 204);

    const denyRes = await fetch(`${baseUrl}/api/admin/stats`, {
      headers: { 'x-test-user': 'normal-user' }
    });
    assert.equal(denyRes.status, 403);

    const okRes = await fetch(`${baseUrl}/api/admin/stats?days=7`, {
      headers: { 'x-test-user': 'admin-1' }
    });
    assert.equal(okRes.status, 200);
    const body = await okRes.json();
    assert.equal(body.rangeDays, 7);
    assert.equal(body.exports.total.video, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('storage.touchUserLastActive updates lastActiveAt and throttles repeat writes within 15 minutes', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'metro-analytics-touch-'));
  const dbPath = path.join(tmpDir, 'db.json');
  const { storage, readJsonDb } = createStorage({ dataDir: tmpDir, dbPath });
  const created = await storage.createUser({ email: 'active@example.com', username: 'Active', passwordHash: 'h' });

  const t1 = Date.parse('2026-12-05T10:00:00.000Z');
  await storage.touchUserLastActive(created.id, t1);
  assert.equal(readJsonDb().users[0].lastActiveAt, new Date(t1).toISOString());

  // 5 minutes later -> throttled (no write)
  await storage.touchUserLastActive(created.id, t1 + 5 * 60 * 1000);
  assert.equal(readJsonDb().users[0].lastActiveAt, new Date(t1).toISOString());

  // 20 minutes later -> updated
  const t2 = t1 + 20 * 60 * 1000;
  await storage.touchUserLastActive(created.id, t2);
  assert.equal(readJsonDb().users[0].lastActiveAt, new Date(t2).toISOString());

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('historical daily active users are never overwritten by later logins, dates before history start are null, and 30d official AI survives ai_daily_usage cleanup', async () => {
  const dec4Ms = Date.parse('2026-12-04T04:00:00.000Z'); // 2026-12-04 12:00 UTC+8
  const dec5Ms = Date.parse('2026-12-05T04:00:00.000Z'); // 2026-12-05 12:00 UTC+8
  const nov15Ms = Date.parse('2026-11-15T04:00:00.000Z'); // 20 days ago

  let db = {
    users: [
      { id: 'u1', username: 'Alice', email: 'alice@example.com', emailVerified: true, createdAt: '2026-11-01T00:00:00.000Z', lastActiveAt: '2026-12-04T04:00:00.000Z' }
    ],
    maps: [],
    map_pro_ops: {},
    gallery: { works: [], reactions: [], reports: [], origins: [] },
    ai_daily_usage: {} // pruned: contains NO old rows!
  };

  const analytics = createAnalyticsService({
    readJsonDb: () => db,
    writeJsonDb: (next) => { db = next; }
  });

  // 1) Record official AI call 20 days ago (only stored in analytics_daily_events, NOT ai_daily_usage)
  await analytics.recordEvent('ai_official_use', 'edit', 5, nov15Ms);

  // 2) Public client endpoint must NOT be able to spoof server-only events
  const spoofed = await analytics.recordEvent('ai_official_use', 'edit', 10, dec5Ms, { allowServerOnly: false });
  assert.equal(spoofed, false);

  // 3) User u1 is active on Dec 4
  await analytics.recordDailyActiveUser('u1', dec4Ms);
  const beforeDec5 = await analytics.getAdminOverview({ days: 7, nowMs: dec5Ms });
  assert.equal(beforeDec5.activeHistoryStartDate, '2026-12-04');
  const byDateBefore = new Map(beforeDec5.trends.map((t) => [t.date, t]));
  assert.equal(byDateBefore.get('2026-12-03').activeUsers, null); // before tracking began
  assert.equal(byDateBefore.get('2026-12-04').activeUsers, 1);
  assert.equal(byDateBefore.get('2026-12-05').activeUsers, 0);

  // 4) User u1 logs in AGAIN on Dec 5 -> Dec 4 MUST remain 1 (NOT rewritten to 0!)
  db.users[0].lastActiveAt = new Date(dec5Ms).toISOString();
  await analytics.recordDailyActiveUser('u1', dec5Ms);
  const afterDec5 = await analytics.getAdminOverview({ days: 30, nowMs: dec5Ms });
  const byDateAfter = new Map(afterDec5.trends.map((t) => [t.date, t]));
  assert.equal(byDateAfter.get('2026-12-03').activeUsers, null);
  assert.equal(byDateAfter.get('2026-12-04').activeUsers, 1);
  assert.equal(byDateAfter.get('2026-12-05').activeUsers, 1);

  // 5) 30-day official AI trend retains Nov 15 count even though ai_daily_usage is empty,
  // and dates earlier than aiHistoryStartDate are marked null (not falsely shown as 0).
  assert.equal(afterDec5.aiHistoryStartDate, '2026-11-15');
  assert.equal(byDateAfter.get('2026-11-14').aiOfficial, null);
  assert.equal(byDateAfter.get('2026-11-15').aiOfficial, 5);
  assert.equal(byDateAfter.get('2026-11-16').aiOfficial, 0);
  assert.equal(afterDec5.aiAndSecurity.last30dEdit, 5);
});

test('sanitizeRegistrationAcquisition classifies UTM, referrers, in-app UAs, and desktop clients safely', () => {
  const { sanitizeRegistrationAcquisition } = require('./lib/acquisition');

  assert.deepEqual(
    sanitizeRegistrationAcquisition(
      { channel: '', utmSource: 'bilibili', utmCampaign: 'EP01_Launch', landingPath: '/gallery?tab=real', platform: 'web_desktop' },
      { headers: {} }
    ),
    {
      registerSource: 'bilibili',
      registerSourceDetail: 'bilibili/ep01_launch',
      registerLanding: '/gallery',
      registerPlatform: 'web_desktop'
    }
  );

  assert.deepEqual(
    sanitizeRegistrationAcquisition(
      { referrer: 'https://www.google.com/search?q=transitcanvas', landingPath: '/works/example-chongqing-full', platform: 'web_mobile' },
      { headers: {} }
    ),
    {
      registerSource: 'search',
      registerSourceDetail: 'google.com',
      registerLanding: '/works',
      registerPlatform: 'web_mobile'
    }
  );

  // Self-referrer must fall back to direct (never count own domain as external referral)
  assert.deepEqual(
    sanitizeRegistrationAcquisition(
      { referrer: 'https://transitcanvas.com/gallery', landingPath: '/', platform: 'web_desktop' },
      { headers: { referer: 'https://transitcanvas.com/' } }
    ),
    {
      registerSource: 'direct',
      registerSourceDetail: '',
      registerLanding: '/',
      registerPlatform: 'web_desktop'
    }
  );

  // Fallback to WeChat in-app UA when client omits acquisition
  assert.deepEqual(
    sanitizeRegistrationAcquisition(null, {
      headers: { 'user-agent': 'Mozilla/5.0 MicroMessenger/8.0.40' }
    }),
    {
      registerSource: 'wechat',
      registerSourceDetail: 'weixin-inapp',
      registerLanding: '',
      registerPlatform: ''
    }
  );

  // Desktop Electron app defaults to desktop_app
  assert.deepEqual(
    sanitizeRegistrationAcquisition({ platform: 'windows', landingPath: '/' }, { headers: {} }),
    {
      registerSource: 'desktop_app',
      registerSourceDetail: '',
      registerLanding: '/',
      registerPlatform: 'windows'
    }
  );
});

test('analytics aggregates registration sources, channel quality, return visits, and matured cohort retention accurately', async () => {
  const nowMs = Date.parse('2026-12-15T04:00:00.000Z'); // 2026-12-15 12:00 UTC+8
  const dayIso = (d) => `${d}T04:00:00.000Z`;

  let db = {
    users: [
      // Legacy pre-tracking user (registered Nov 1, returned Nov 20 via lastActiveAt)
      {
        id: 'u_legacy',
        username: 'OldUser',
        email: 'old@example.com',
        emailVerified: true,
        createdAt: dayIso('2026-11-01'),
        lastActiveAt: dayIso('2026-11-20')
      },
      // Bilibili user registered Dec 5, active on Dec 5, Dec 6 (D+1), Dec 9 (D+4), Dec 15 (today!)
      {
        id: 'u_bili',
        username: 'BiliCreator',
        email: 'bili@example.com',
        emailVerified: true,
        registerSource: 'bilibili',
        registerSourceDetail: 'bilibili/ep01',
        registerLanding: '/gallery',
        registerPlatform: 'web_desktop',
        createdAt: dayIso('2026-12-05'),
        lastActiveAt: dayIso('2026-12-15')
      },
      // Xiaohongshu user registered Dec 5, active ONLY on Dec 5 (never returned)
      {
        id: 'u_xhs',
        username: 'XhsVisitor',
        email: 'xhs@example.com',
        emailVerified: true,
        registerSource: 'xiaohongshu',
        registerSourceDetail: 'xhs/post2',
        registerLanding: '/works',
        registerPlatform: 'web_mobile',
        createdAt: dayIso('2026-12-05'),
        lastActiveAt: dayIso('2026-12-05')
      },
      // Brand new user registered TODAY (Dec 15) from Google search -> not mature for D1 yet
      {
        id: 'u_today',
        username: 'GoogleNew',
        email: 'goog@example.com',
        emailVerified: false,
        registerSource: 'search',
        registerSourceDetail: 'google.com',
        registerLanding: '/',
        registerPlatform: 'web_desktop',
        createdAt: dayIso('2026-12-15'),
        lastActiveAt: dayIso('2026-12-15')
      }
    ],
    maps: [
      { id: 'm1', userId: 'u_bili', createdAt: dayIso('2026-12-06'), updatedAt: dayIso('2026-12-15'), lines: [], stations: [], sections: [] }
    ],
    gallery: { works: [], reactions: [], reports: [], origins: [] },
    analytics_daily_active_users: {
      '2026-12-05': ['u_bili', 'u_xhs'],
      '2026-12-06': ['u_bili'],
      '2026-12-09': ['u_bili'],
      '2026-12-15': ['u_bili', 'u_today']
    }
  };

  const analytics = createAnalyticsService({
    readJsonDb: () => db,
    writeJsonDb: (next) => { db = next; }
  });

  const ov = await analytics.getAdminOverview({ days: 30, nowMs });

  // Acquisition verification
  assert.equal(ov.acquisition.sourceHistoryStartDate, '2026-12-05');
  assert.equal(ov.acquisition.all.totalUsers, 4);
  assert.equal(ov.acquisition.all.trackedUsers, 3);
  assert.equal(ov.acquisition.range.totalUsers, 3); // Dec 5 + Dec 15 users (excludes Nov 1 legacy)
  const biliRow = ov.acquisition.range.channels.find((c) => c.channel === 'bilibili');
  assert.deepEqual(biliRow, { channel: 'bilibili', users: 1, verified: 1, withMaps: 1, returned: 1 });
  const xhsRow = ov.acquisition.range.channels.find((c) => c.channel === 'xiaohongshu');
  assert.deepEqual(xhsRow, { channel: 'xiaohongshu', users: 1, verified: 1, withMaps: 0, returned: 0 });
  assert.equal(ov.acquisition.range.landings['/gallery'], 1);
  assert.equal(ov.acquisition.range.landings['/works'], 1);
  assert.equal(ov.acquisition.range.landings['/'], 1);
  assert.equal(ov.acquisition.range.topDetails.some((d) => d.detail === 'bilibili/ep01' && d.users === 1), true);

  // Return visits & retention verification
  assert.equal(ov.retention.returningUsersTotal, 2); // u_legacy + u_bili
  assert.equal(ov.retention.matureUsersTotal, 3); // excludes u_today
  assert.equal(ov.retention.returningRate, 66.7); // 2 / 3
  assert.equal(ov.retention.todayReturningUsers, 1); // u_bili
  assert.equal(ov.retention.todayNewActiveUsers, 1); // u_today
  assert.equal(ov.retention.returning7d, 1); // u_bili active on Dec 9 & Dec 15
  assert.equal(ov.retention.returning30d, 2); // u_legacy (Nov 20) + u_bili

  // Cohort retention (Dec 5 cohort has 2 matured users: u_bili & u_xhs; u_today is excluded; u_legacy predates history start)
  const cohortByKey = new Map(ov.retention.cohorts.map((c) => [c.key, c]));
  assert.equal(cohortByKey.get('d1').eligible, 2);
  assert.equal(cohortByKey.get('d1').returned, 1);
  assert.equal(cohortByKey.get('d1').rate, 50);
  assert.equal(cohortByKey.get('d7').eligible, 2);
  assert.equal(cohortByKey.get('d7').returned, 1);
  assert.equal(cohortByKey.get('d7').rate, 50);
  assert.equal(cohortByKey.get('d30').eligible, 0);
  assert.equal(cohortByKey.get('d30').rate, null);

  // Frequency distribution in 30d window: u_bili (4d -> days3to5), u_xhs (1d), u_today (1d), u_legacy (Nov 20 -> 1d)
  assert.equal(ov.retention.frequencyBuckets.days3to5, 1);
  assert.equal(ov.retention.frequencyBuckets.days1, 3);

  // Trends include daily returningUsers
  const trendByDate = new Map(ov.trends.map((t) => [t.date, t]));
  assert.equal(trendByDate.get('2026-12-05').returningUsers, 0);
  assert.equal(trendByDate.get('2026-12-06').returningUsers, 1);
  assert.equal(trendByDate.get('2026-12-15').returningUsers, 1);

  // Recent users carry source + return badge info
  const recentBili = ov.recentUsers.find((u) => u.id === 'u_bili');
  assert.equal(recentBili.registerSource, 'bilibili');
  assert.equal(recentBili.registerSourceDetail, 'bilibili/ep01');
  assert.equal(recentBili.activeDays, 4);
  assert.equal(recentBili.returned, true);
});
