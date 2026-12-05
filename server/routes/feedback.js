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

  /**
   * 严格区分「未携带凭证（游客提交）」与「携带已过期/失效凭证（返回 401，绝不静默降级为游客导致归属丢失）」。
   */
  async function resolveSubmissionIdentity(req) {
    const authHeader = String(req.headers?.authorization || '').trim();
    if (!authHeader) return { ok: true, user: null };
    if (!authHeader.startsWith('Bearer ') || !JWT_SECRET) {
      return { ok: false, status: 401, code: 'FEEDBACK_AUTH_EXPIRED', message: '登录会话已失效，请重新登录后提交，或选择以游客身份发送' };
    }
    const token = authHeader.slice(7).trim();
    if (!token) {
      return { ok: false, status: 401, code: 'FEEDBACK_AUTH_EXPIRED', message: '登录会话已失效，请重新登录后提交，或选择以游客身份发送' };
    }
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      if (payload.purpose && payload.purpose !== 'login') {
        return { ok: false, status: 401, code: 'FEEDBACK_AUTH_EXPIRED', message: '登录会话已失效，请重新登录后提交，或选择以游客身份发送' };
      }
      const valid = verifyLoginPayload ? await verifyLoginPayload(payload) : true;
      if (!valid || !payload.userId) {
        return { ok: false, status: 401, code: 'FEEDBACK_AUTH_EXPIRED', message: '登录会话已失效，请重新登录后提交，或选择以游客身份发送' };
      }
      const user = await storage.findUserById(payload.userId);
      if (!user) {
        return { ok: false, status: 401, code: 'FEEDBACK_AUTH_EXPIRED', message: '账号状态已变更，请重新登录后提交，或选择以游客身份发送' };
      }
      return { ok: true, user };
    } catch {
      return { ok: false, status: 401, code: 'FEEDBACK_AUTH_EXPIRED', message: '登录会话已失效，请重新登录后提交，或选择以游客身份发送' };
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

  // 提交反馈：未带凭证按游客提交；携带有效凭证关联账号；携带失效凭证明确 401 绝不静默降级
  app.post('/api/feedback', useFeedbackLimiter, asyncHandler(async (req, res) => {
    const identity = await resolveSubmissionIdentity(req);
    if (!identity.ok) {
      return res.status(identity.status).json({ code: identity.code, message: identity.message });
    }
    const check = validateCreateFeedbackInput(req.body || {});
    if (!check.ok) {
      return res.status(400).json({ message: check.message });
    }
    const user = identity.user;
    const created = await feedbackService.createFeedback({
      userId: user ? user.id : null,
      username: user ? user.username : '',
      category: check.value.category,
      title: check.value.title,
      description: check.value.description,
      screenshotDataUrl: check.value.screenshotDataUrl,
      diagnostics: check.value.diagnostics
    });
    maybeNotifyAdmin(created);
    res.status(201).json({ feedback: created });
  }));

  // 我的反馈记录（摘要分页，不含内联大图）
  app.get('/api/feedback/mine', auth, asyncHandler(async (req, res) => {
    const limit = Number(req.query.limit) || 20;
    const offset = Number(req.query.offset) || 0;
    const result = await feedbackService.listMyFeedback(req.userId, { limit, offset });
    res.set('Cache-Control', 'no-store');
    res.json(result);
  }));

  // 登录用户按需查看自己单条反馈的截图
  app.get('/api/feedback/:id/screenshot', auth, asyncHandler(async (req, res) => {
    const result = await feedbackService.getFeedbackScreenshot(req.params.id, {
      userId: req.userId,
      isAdmin: false
    });
    if (!result.found) return res.status(404).json({ message: '反馈记录不存在' });
    if (result.forbidden) return res.status(403).json({ message: '无权查看他人反馈截图' });
    res.set('Cache-Control', 'no-store');
    res.json({ screenshotDataUrl: result.screenshotDataUrl });
  }));

  // 管理员反馈收件箱（分页摘要，不含内联大图，默认每页 20 条）
  app.get('/api/admin/feedback', auth, asyncHandler(async (req, res) => {
    if (!(await assertAdminAccess(req, res))) return;
    const status = String(req.query.status || 'all').trim();
    const category = String(req.query.category || 'all').trim();
    const limit = Number(req.query.limit) || 20;
    const offset = Number(req.query.offset) || 0;
    const result = await feedbackService.listAdminFeedback({ status, category, limit, offset });
    res.set('Cache-Control', 'no-store');
    res.json(result);
  }));

  // 管理员按需查看单条反馈截图
  app.get('/api/admin/feedback/:id/screenshot', auth, asyncHandler(async (req, res) => {
    if (!(await assertAdminAccess(req, res))) return;
    const result = await feedbackService.getFeedbackScreenshot(req.params.id, { isAdmin: true });
    if (!result.found) return res.status(404).json({ message: '反馈记录不存在' });
    res.set('Cache-Control', 'no-store');
    res.json({ screenshotDataUrl: result.screenshotDataUrl });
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
