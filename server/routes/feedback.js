'use strict';

const jwt = require('jsonwebtoken');
const {
  validateCreateFeedbackInput,
  validateAdminUpdateInput
} = require('../lib/feedback');
const { currentUtc8DateKey } = require('../lib/abuseGuard');

module.exports = function registerFeedbackRoutes(app, ctx) {
  const {
    auth,
    asyncHandler,
    storage,
    membership,
    feedbackService,
    feedbackLimiter,
    JWT_SECRET,
    verifyLoginPayload,
    sendFeedbackNotificationEmail,
    notifyEmail = (process.env.FEEDBACK_NOTIFY_EMAIL || '3855166698@qq.com').trim()
  } = ctx;

  const noopLimiter = (_req, _res, next) => next();
  const useFeedbackLimiter = feedbackLimiter || noopLimiter;

  // 轻量防刷邮件提醒保护：15 秒冷却 + 每日 40 封上限，绝不抢占验证/找回密码邮件额度，也不阻断反馈落库。
  let lastNotifyAt = 0;
  let notifyDay = currentUtc8DateKey();
  let notifyCountToday = 0;

  function maybeNotifyAdmin(feedback) {
    if (!notifyEmail || typeof sendFeedbackNotificationEmail !== 'function') return;
    const now = Date.now();
    const today = currentUtc8DateKey(now);
    if (today !== notifyDay) {
      notifyDay = today;
      notifyCountToday = 0;
    }
    if (now - lastNotifyAt < 15_000 || notifyCountToday >= 40) return;
    lastNotifyAt = now;
    notifyCountToday += 1;
    Promise.resolve(sendFeedbackNotificationEmail({ to: notifyEmail, feedback })).catch(() => {});
  }

  async function tryResolveOptionalUser(req) {
    const authHeader = req.headers?.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!token || !JWT_SECRET) return null;
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      if (payload.purpose && payload.purpose !== 'login') return null;
      const valid = verifyLoginPayload ? await verifyLoginPayload(payload) : true;
      if (!valid || !payload.userId) return null;
      return await storage.findUserById(payload.userId);
    } catch {
      return null;
    }
  }

  async function assertAdminAccess(req, res) {
    const m = await membership.resolveUserContext(req.userId);
    if (!m.isAdmin) {
      res.status(403).json({ message: '仅管理员可访问反馈收件箱' });
      return null;
    }
    return m;
  }

  // 提交反馈：登录用户与访客均可提交，受独立限流保护
  app.post('/api/feedback', useFeedbackLimiter, asyncHandler(async (req, res) => {
    const check = validateCreateFeedbackInput(req.body || {});
    if (!check.ok) {
      return res.status(400).json({ message: check.message });
    }
    const user = await tryResolveOptionalUser(req);
    const created = await feedbackService.createFeedback({
      userId: user ? user.id : null,
      username: user ? user.username : '',
      contactEmail: check.value.contactEmail || (user ? user.email : ''),
      category: check.value.category,
      title: check.value.title,
      description: check.value.description,
      screenshotDataUrl: check.value.screenshotDataUrl,
      diagnostics: check.value.diagnostics
    });
    maybeNotifyAdmin(created);
    res.status(201).json({ feedback: created });
  }));

  // 我的反馈记录（登录用户查看状态与管理员回复）
  app.get('/api/feedback/mine', auth, asyncHandler(async (req, res) => {
    const items = await feedbackService.listMyFeedback(req.userId, 50);
    res.set('Cache-Control', 'no-store');
    res.json({ items });
  }));

  // 管理员反馈收件箱
  app.get('/api/admin/feedback', auth, asyncHandler(async (req, res) => {
    if (!(await assertAdminAccess(req, res))) return;
    const status = String(req.query.status || 'all').trim();
    const category = String(req.query.category || 'all').trim();
    const result = await feedbackService.listAdminFeedback({ status, category, limit: 120 });
    res.set('Cache-Control', 'no-store');
    res.json(result);
  }));

  // 管理员更新状态 / 回复反馈
  app.patch('/api/admin/feedback/:id', auth, asyncHandler(async (req, res) => {
    if (!(await assertAdminAccess(req, res))) return;
    const check = validateAdminUpdateInput(req.body || {});
    if (!check.ok) {
      return res.status(400).json({ message: check.message });
    }
    const updated = await feedbackService.updateAdminFeedback(req.params.id, check.value);
    if (!updated) {
      return res.status(404).json({ message: '反馈记录不存在' });
    }
    res.json({ feedback: updated });
  }));

  // 管理员删除垃圾/测试反馈
  app.delete('/api/admin/feedback/:id', auth, asyncHandler(async (req, res) => {
    if (!(await assertAdminAccess(req, res))) return;
    const deleted = await feedbackService.deleteAdminFeedback(req.params.id);
    if (!deleted) {
      return res.status(404).json({ message: '反馈记录不存在' });
    }
    res.json({ ok: true });
  }));
};
