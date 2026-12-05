'use strict';

module.exports = function registerAnalyticsRoutes(app, ctx) {
  const { auth, asyncHandler, membership, analytics, analyticsLimiter } = ctx;
  const noopLimiter = (_req, _res, next) => next();
  const useAnalyticsLimiter = analyticsLimiter || noopLimiter;

  async function assertAdminAccess(req, res) {
    const m = await membership.resolveUserContext(req.userId);
    if (!m.isAdmin) {
      res.status(403).json({ message: '仅管理员可访问数据统计看板' });
      return null;
    }
    return m;
  }

  // 匿名聚合计数上报：只接受严格白名单事件（禁止客户端伪造服务端统计事件），不记录作品内容或个人隐私，永远不阻断前端操作
  app.post('/api/analytics/event', useAnalyticsLimiter, asyncHandler(async (req, res) => {
    const body = req.body || {};
    if (Array.isArray(body.events)) {
      await analytics.recordEventsBatch(body.events, Date.now(), { allowServerOnly: false });
    } else if (body.event || body.eventKey) {
      await analytics.recordEvent(body.event || body.eventKey, body.dim || body.dimension, 1, Date.now(), { allowServerOnly: false });
    }
    res.status(204).end();
  }));

  // 管理员全站统计总览：严格鉴权，禁止缓存
  app.get('/api/admin/stats', auth, asyncHandler(async (req, res) => {
    if (!(await assertAdminAccess(req, res))) return;
    const rawDays = Number(req.query.days);
    const days = [7, 30, 90].includes(rawDays) ? rawDays : 30;
    const overview = await analytics.getAdminOverview({ days });
    res.set('Cache-Control', 'no-store');
    res.json(overview);
  }));
};
