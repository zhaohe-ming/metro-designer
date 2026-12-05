'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');
const jwt = require('jsonwebtoken');

const {
  FEEDBACK_CATEGORIES,
  ALLOWED_DIAGNOSTIC_KEYS,
  sanitizeDiagnostics,
  validateCreateFeedbackInput,
  createFeedbackService
} = require('./lib/feedback');
const registerFeedbackRoutes = require('./routes/feedback');
const { createStorage } = require('./lib/storage');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('feedback validation allows only product categories, blocks SVG/XSS screenshots, removes contactEmail, and strips unknown diagnostic keys', () => {
  assert.deepEqual(FEEDBACK_CATEGORIES, ['bug', 'feature', 'experience', 'other']);
  assert.deepEqual(ALLOWED_DIAGNOSTIC_KEYS, [
    'platform',
    'appVersion',
    'locale',
    'viewport',
    'workspaceMode',
    'baseMapMode'
  ]);
  assert.equal(validateCreateFeedbackInput({ category: 'membership', title: 'abc', description: '123456' }).ok, false);
  assert.equal(validateCreateFeedbackInput({ category: 'invite', title: 'abc', description: '123456' }).ok, false);

  // Reject SVG data URL (XSS vector)
  const svgAttempt = validateCreateFeedbackInput({
    category: 'bug',
    title: '导出报错',
    description: '点击导出没有反应',
    screenshotDataUrl: 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+'
  });
  assert.equal(svgAttempt.ok, false);

  // Accept JPEG screenshot and strip disallowed diagnostic fields (including pagePath/userAgent/apiKey/mapData)
  const ok = validateCreateFeedbackInput({
    category: 'bug',
    title: '导出报错',
    description: '点击导出视频在 90% 卡住',
    contactEmail: 'User@Example.com',
    screenshotDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    includeDiagnostics: true,
    diagnostics: {
      platform: 'windows',
      appVersion: 'windows-v1.3.1',
      pagePath: '/should-be-stripped',
      userAgent: 'Mozilla/5.0 should-be-stripped',
      apiKey: 'sk-must-be-stripped',
      mapData: '{"secret":true}'
    }
  });
  assert.equal(ok.ok, true);
  assert.equal('contactEmail' in ok.value, false);
  assert.deepEqual(ok.value.diagnostics, {
    platform: 'windows',
    appVersion: 'windows-v1.3.1'
  });

  // When includeDiagnostics is false, diagnostics must be empty even if supplied
  const optOut = validateCreateFeedbackInput({
    category: 'feature',
    title: '希望支持快捷键',
    description: '希望能按快捷键切换标尺模式',
    includeDiagnostics: false,
    diagnostics: { platform: 'web_desktop' }
  });
  assert.equal(optOut.ok, true);
  assert.deepEqual(optOut.value.diagnostics, {});

  assert.deepEqual(
    sanitizeDiagnostics({ locale: 'zh-CN', pagePath: '/secret', userAgent: 'UA', injected: 'bad' }),
    { locale: 'zh-CN' }
  );
});

test('feedback end-to-end flow: guest & signed-in submission, email alert, user history, admin inbox & reply/delete', async () => {
  const JWT_SECRET = 'feedback-test-secret';
  let db = {
    users: [
      { id: 'u1', username: 'Alice', email: 'alice@example.com' },
      { id: 'u2', username: 'Bob', email: 'bob@example.com' },
      { id: 'admin1', username: 'Admin', email: 'admin@transitcanvas.com' }
    ],
    user_feedback: []
  };

  const storage = {
    async findUserById(id) {
      return db.users.find((u) => u.id === id) || null;
    }
  };

  const feedbackService = createFeedbackService({
    readJsonDb: () => db,
    writeJsonDb: (next) => { db = next; }
  });

  const sentAlerts = [];
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => {
    const h = req.headers.authorization || '';
    if (!h.startsWith('Bearer ')) return res.status(401).json({ message: '未登录' });
    const payload = jwt.verify(h.slice(7), JWT_SECRET);
    req.userId = payload.userId;
    next();
  };

  registerFeedbackRoutes(app, {
    auth,
    asyncHandler: (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next),
    storage,
    membership: {
      async resolveUserContext(uid) {
        return { isAdmin: uid === 'admin1' };
      }
    },
    feedbackService,
    JWT_SECRET,
    verifyLoginPayload: async () => true,
    sendFeedbackNotificationEmail: async (payload) => {
      sentAlerts.push(payload);
      return { ok: true };
    },
    notifyEmail: 'owner@transitcanvas.com'
  });

  const server = await new Promise((resolve) => {
    const s = http.createServer(app);
    s.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const tokenU1 = jwt.sign({ userId: 'u1', purpose: 'login' }, JWT_SECRET);
  const tokenU2 = jwt.sign({ userId: 'u2', purpose: 'login' }, JWT_SECRET);
  const tokenAdmin = jwt.sign({ userId: 'admin1', purpose: 'login' }, JWT_SECRET);

  try {
    // 0) Expired/invalid Bearer token MUST return 401 FEEDBACK_AUTH_EXPIRED instead of silently submitting as guest
    const expiredToken = jwt.sign({ userId: 'u1', purpose: 'login' }, 'wrong-secret');
    const expiredRes = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${expiredToken}`
      },
      body: JSON.stringify({
        category: 'bug',
        title: '登录过期测试',
        description: '携带过期 token 时不得悄悄变成游客反馈'
      })
    });
    assert.equal(expiredRes.status, 401);
    const expiredBody = await expiredRes.json();
    assert.equal(expiredBody.code, 'FEEDBACK_AUTH_EXPIRED');
    assert.equal(db.user_feedback.length, 0);

    // 1) Guest submits feedback (no Authorization header) -> 201 + notifies admin email
    const guestRes = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'experience',
        title: '手机横屏按钮偏小',
        description: '在手机横屏状态下点击导出按钮有点紧',
        includeDiagnostics: true,
        diagnostics: { platform: 'web_mobile', locale: 'zh-CN' }
      })
    });
    assert.equal(guestRes.status, 201);
    const guestBody = await guestRes.json();
    assert.equal(guestBody.feedback.userId, null);
    assert.equal(guestBody.feedback.status, 'open');
    assert.equal(guestBody.feedback.hasScreenshot, false);
    assert.equal(sentAlerts.length, 1);
    assert.equal(sentAlerts[0].to, 'owner@transitcanvas.com');

    // 2) Signed-in user u1 submits bug report with screenshot
    const u1Res = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenU1}`
      },
      body: JSON.stringify({
        category: 'bug',
        title: '环线闭合后标签偏位',
        description: '把 4 号线首尾连成环后，某个站名标签挡住了线路。',
        screenshotDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
        includeDiagnostics: true,
        diagnostics: { platform: 'web_desktop', workspaceMode: 'studio' }
      })
    });
    assert.equal(u1Res.status, 201);
    const u1Body = await u1Res.json();
    assert.equal(u1Body.feedback.userId, 'u1');
    assert.equal(u1Body.feedback.username, 'Alice');
    assert.equal(u1Body.feedback.hasScreenshot, true);
    assert.equal(u1Body.feedback.screenshotDataUrl, undefined);

    // 3) GET /api/feedback/mine isolates by user, omits inline screenshotDataUrl, and returns pagination metadata
    const mineU1 = await (await fetch(`${baseUrl}/api/feedback/mine?limit=10&offset=0`, {
      headers: { Authorization: `Bearer ${tokenU1}` }
    })).json();
    assert.equal(mineU1.items.length, 1);
    assert.equal(mineU1.total, 1);
    assert.equal(mineU1.hasMore, false);
    assert.equal(mineU1.items[0].title, '环线闭合后标签偏位');
    assert.equal(mineU1.items[0].hasScreenshot, true);
    assert.equal(mineU1.items[0].screenshotDataUrl, undefined);

    const mineU2 = await (await fetch(`${baseUrl}/api/feedback/mine`, {
      headers: { Authorization: `Bearer ${tokenU2}` }
    })).json();
    assert.equal(mineU2.items.length, 0);

    // 3b) On-demand screenshot endpoint enforces owner/admin permissions
    const u1ShotRes = await fetch(`${baseUrl}/api/feedback/${u1Body.feedback.id}/screenshot`, {
      headers: { Authorization: `Bearer ${tokenU1}` }
    });
    assert.equal(u1ShotRes.status, 200);
    const u1Shot = await u1ShotRes.json();
    assert.equal(u1Shot.screenshotDataUrl, 'data:image/jpeg;base64,/9j/4AAQSkZJRg==');

    const u2ShotDeny = await fetch(`${baseUrl}/api/feedback/${u1Body.feedback.id}/screenshot`, {
      headers: { Authorization: `Bearer ${tokenU2}` }
    });
    assert.equal(u2ShotDeny.status, 403);

    const adminShotDeny = await fetch(`${baseUrl}/api/admin/feedback/${u1Body.feedback.id}/screenshot`, {
      headers: { Authorization: `Bearer ${tokenU1}` }
    });
    assert.equal(adminShotDeny.status, 403);

    const adminShotOk = await fetch(`${baseUrl}/api/admin/feedback/${u1Body.feedback.id}/screenshot`, {
      headers: { Authorization: `Bearer ${tokenAdmin}` }
    });
    assert.equal(adminShotOk.status, 200);
    assert.equal((await adminShotOk.json()).screenshotDataUrl, 'data:image/jpeg;base64,/9j/4AAQSkZJRg==');

    // 4) Non-admin is blocked from admin inbox with 403
    const denyAdmin = await fetch(`${baseUrl}/api/admin/feedback`, {
      headers: { Authorization: `Bearer ${tokenU1}` }
    });
    assert.equal(denyAdmin.status, 403);

    // 5) Admin views paginated inbox (limit=1, offset=0 -> offset=1) without inline screenshots
    const inboxPage1 = await (await fetch(`${baseUrl}/api/admin/feedback?status=open&limit=1&offset=0`, {
      headers: { Authorization: `Bearer ${tokenAdmin}` }
    })).json();
    assert.equal(inboxPage1.counts.total, 2);
    assert.equal(inboxPage1.counts.pending, 2);
    assert.equal(inboxPage1.total, 2);
    assert.equal(inboxPage1.items.length, 1);
    assert.equal(inboxPage1.hasMore, true);
    assert.equal(inboxPage1.nextOffset, 1);
    assert.equal(inboxPage1.items[0].screenshotDataUrl, undefined);

    const inboxPage2 = await (await fetch(`${baseUrl}/api/admin/feedback?status=open&limit=1&offset=1`, {
      headers: { Authorization: `Bearer ${tokenAdmin}` }
    })).json();
    assert.equal(inboxPage2.items.length, 1);
    assert.equal(inboxPage2.hasMore, false);
    assert.equal(inboxPage2.nextOffset, null);

    // 6) Admin updates u1's feedback to resolved + writes reply
    const patchRes = await fetch(`${baseUrl}/api/admin/feedback/${u1Body.feedback.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenAdmin}`
      },
      body: JSON.stringify({
        status: 'resolved',
        adminReply: '已复现并在最新版本修复了环线标签避让，刷新页面即可生效。'
      })
    });
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.equal(patched.feedback.status, 'resolved');
    assert.ok(patched.feedback.adminRepliedAt);

    // 7) u1 sees the updated status & developer reply in /api/feedback/mine
    const mineAfter = await (await fetch(`${baseUrl}/api/feedback/mine`, {
      headers: { Authorization: `Bearer ${tokenU1}` }
    })).json();
    assert.equal(mineAfter.items[0].status, 'resolved');
    assert.match(mineAfter.items[0].adminReply, /修复了环线标签避让/);

    // 8) Admin deletes guest test feedback
    const delRes = await fetch(`${baseUrl}/api/admin/feedback/${guestBody.feedback.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenAdmin}` }
    });
    assert.equal(delRes.status, 200);
    const summary = await feedbackService.getSummaryCounts();
    assert.equal(summary.total, 1);
    assert.equal(summary.pending, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('sendFeedbackNotificationEmail sends minimal metadata only (no user description, screenshot, or diagnostics)', async () => {
  const prevKey = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 're_test_minimal_check';
  delete require.cache[require.resolve('./lib/email')];
  const emailMod = require('./lib/email');
  let sentBody = null;
  try {
    const result = await emailMod.sendFeedbackNotificationEmail(
      {
        to: 'admin@transitcanvas.com',
        feedback: {
          id: 'fb_minimal_42',
          category: 'bug',
          title: 'CONFIDENTIAL_TITLE_DO_NOT_EMAIL',
          description: 'CONFIDENTIAL_BODY_DO_NOT_EMAIL',
          diagnostics: { platform: 'windows', locale: 'zh-CN' },
          screenshotDataUrl: 'data:image/jpeg;base64,SECRET_IMAGE',
          createdAt: '2026-12-05T12:00:00.000Z'
        }
      },
      async (_url, init) => {
        sentBody = JSON.parse(init.body);
        return { ok: true, status: 200, json: async () => ({ id: 'em_1' }) };
      }
    );
    assert.equal(result.ok, true);
    assert.ok(sentBody);
    assert.match(sentBody.subject, /fb_minimal_42/);
    assert.match(sentBody.text, /fb_minimal_42/);
    assert.doesNotMatch(sentBody.subject, /CONFIDENTIAL_TITLE/);
    assert.doesNotMatch(sentBody.text, /CONFIDENTIAL_TITLE|CONFIDENTIAL_BODY|SECRET_IMAGE|windows/);
    assert.doesNotMatch(sentBody.html, /CONFIDENTIAL_TITLE|CONFIDENTIAL_BODY|SECRET_IMAGE|windows/);
  } finally {
    if (prevKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevKey;
    delete require.cache[require.resolve('./lib/email')];
  }
});

test('JSON storage.deleteUser cascades user deletion across maps, proOps, entitlements, feedback, DAU, and gallery', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'metro-del-user-'));
  const dbPath = path.join(tmpDir, 'db.json');
  const { storage, readJsonDb, writeJsonDb } = createStorage({ dataDir: tmpDir, dbPath });
  try {
    const u1 = await storage.createUser({ email: 'gone@example.com', username: 'Gone', passwordHash: 'h' });
    const u2 = await storage.createUser({ email: 'keep@example.com', username: 'Keep', passwordHash: 'h' });
    await storage.createEmailToken(u1.id, 'verify', 60_000);
    const m1 = await storage.createMap(u1.id, { name: 'U1 Map', lines: [], stations: [], sections: [] });
    const m2 = await storage.createMap(u2.id, { name: 'U2 Map', lines: [], stations: [], sections: [] });

    const db = readJsonDb();
    db.map_pro_ops[m1.id] = { schemaVersion: 1, proOps: { version: 1 } };
    db.map_pro_ops[m2.id] = { schemaVersion: 1, proOps: { version: 1 } };
    db.user_entitlements = { [u1.id]: { tier: 'pro' }, [u2.id]: { tier: 'founding' } };
    db.invite_redemptions = [
      { id: 'r1', user_id: u1.id, code: 'C1' },
      { id: 'r2', user_id: u2.id, code: 'C2' }
    ];
    db.user_feedback = [
      { id: 'fb1', userId: u1.id, title: 'u1 fb' },
      { id: 'fb2', userId: u2.id, title: 'u2 fb' }
    ];
    db.analytics_daily_active_users = {
      '2026-12-05': [u1.id, u2.id]
    };
    db.gallery = {
      works: [
        { id: 'w1', ownerId: u1.id },
        { id: 'w2', ownerId: u2.id }
      ],
      reactions: [
        { workId: 'w2', userId: u1.id, kind: 'like' },
        { workId: 'w2', userId: u2.id, kind: 'like' }
      ],
      reports: [{ id: 'rep1', workId: 'w2', userId: u1.id }],
      origins: [
        { mapId: m1.id, userId: u1.id, origin: {} },
        { mapId: m2.id, userId: u2.id, origin: {} }
      ]
    };
    writeJsonDb(db);

    await storage.deleteUser(u1.id);
    const after = readJsonDb();
    assert.deepEqual(after.users.map((u) => u.id), [u2.id]);
    assert.deepEqual(after.maps.map((m) => m.id), [m2.id]);
    assert.equal(after.map_pro_ops[m1.id], undefined);
    assert.ok(after.map_pro_ops[m2.id]);
    assert.equal(after.user_entitlements[u1.id], undefined);
    assert.ok(after.user_entitlements[u2.id]);
    assert.equal(after.invite_redemptions.length, 1);
    assert.equal(after.invite_redemptions[0].user_id, u2.id);
    assert.equal(after.email_tokens.filter((t) => t.userId === u1.id).length, 0);
    // user_feedback preserves row with userId=null (matching PG ON DELETE SET NULL) or removes user link
    const fb1 = after.user_feedback.find((f) => f.id === 'fb1');
    assert.ok(!fb1 || fb1.userId === null);
    assert.deepEqual(after.analytics_daily_active_users['2026-12-05'], [u2.id]);
    assert.equal(after.gallery.reactions.filter((r) => r.userId === u1.id).length, 0);
    assert.equal(after.gallery.origins.filter((o) => o.userId === u1.id).length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
