'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');
const jwt = require('jsonwebtoken');

const {
  FEEDBACK_CATEGORIES,
  sanitizeDiagnostics,
  validateCreateFeedbackInput,
  createFeedbackService
} = require('./lib/feedback');
const registerFeedbackRoutes = require('./routes/feedback');

test('feedback validation allows only product categories, blocks SVG/XSS screenshots, and strips unknown diagnostic keys', () => {
  assert.deepEqual(FEEDBACK_CATEGORIES, ['bug', 'feature', 'experience', 'other']);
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

  // Accept JPEG screenshot and strip disallowed diagnostic fields
  const ok = validateCreateFeedbackInput({
    category: 'bug',
    title: '导出报错',
    description: '点击导出视频在 90% 卡住',
    contactEmail: 'User@Example.com',
    screenshotDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    includeDiagnostics: true,
    diagnostics: {
      platform: 'windows',
      appVersion: 'windows-v1.3.0',
      apiKey: 'sk-must-be-stripped',
      mapData: '{"secret":true}'
    }
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.contactEmail, 'user@example.com');
  assert.deepEqual(ok.value.diagnostics, {
    platform: 'windows',
    appVersion: 'windows-v1.3.0'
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

  assert.deepEqual(sanitizeDiagnostics({ locale: 'zh-CN', injected: 'bad' }), { locale: 'zh-CN' });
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
    // 1) Guest submits feedback -> 201 + notifies admin email
    const guestRes = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'experience',
        title: '手机横屏按钮偏小',
        description: '在手机横屏状态下点击导出按钮有点紧',
        contactEmail: 'guest@example.com',
        includeDiagnostics: true,
        diagnostics: { platform: 'web_mobile', locale: 'zh-CN' }
      })
    });
    assert.equal(guestRes.status, 201);
    const guestBody = await guestRes.json();
    assert.equal(guestBody.feedback.userId, null);
    assert.equal(guestBody.feedback.status, 'open');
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
    assert.equal(u1Body.feedback.contactEmail, 'alice@example.com');

    // 3) GET /api/feedback/mine isolates by user
    const mineU1 = await (await fetch(`${baseUrl}/api/feedback/mine`, {
      headers: { Authorization: `Bearer ${tokenU1}` }
    })).json();
    assert.equal(mineU1.items.length, 1);
    assert.equal(mineU1.items[0].title, '环线闭合后标签偏位');

    const mineU2 = await (await fetch(`${baseUrl}/api/feedback/mine`, {
      headers: { Authorization: `Bearer ${tokenU2}` }
    })).json();
    assert.equal(mineU2.items.length, 0);

    // 4) Non-admin is blocked from admin inbox with 403
    const denyAdmin = await fetch(`${baseUrl}/api/admin/feedback`, {
      headers: { Authorization: `Bearer ${tokenU1}` }
    });
    assert.equal(denyAdmin.status, 403);

    // 5) Admin views inbox, sees both items and counts
    const inboxRes = await fetch(`${baseUrl}/api/admin/feedback?status=open`, {
      headers: { Authorization: `Bearer ${tokenAdmin}` }
    });
    assert.equal(inboxRes.status, 200);
    const inbox = await inboxRes.json();
    assert.equal(inbox.counts.total, 2);
    assert.equal(inbox.counts.pending, 2);
    assert.equal(inbox.items.length, 2);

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
