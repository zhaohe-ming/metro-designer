const { normalizeMapSettings } = require('../lib/mapSettings');
const { validateMapSafetyLimits } = require('../lib/abuseGuard');

module.exports = function registerMapRoutes(app, ctx) {
  const { auth, asyncHandler, storage, galleryService, membership, mapWriteLimiter } = ctx;
  const useWriteLimiter = mapWriteLimiter || ((_req, _res, next) => next());

  app.get('/api/maps', auth, asyncHandler(async (req, res) => {
    const maps = await storage.listMaps(req.userId);
    res.json({ maps });
  }));

  app.get('/api/maps/:id', auth, asyncHandler(async (req, res) => {
    const map = await storage.getMap(req.userId, req.params.id);
    if (!map) return res.status(404).json({ message: '地图不存在' });
    res.json({ map: { ...map, mapSettings: normalizeMapSettings(map.mapSettings) } });
  }));

  app.post('/api/maps', auth, useWriteLimiter, asyncHandler(async (req, res) => {
    const { name, lines, stations, sections, mapSettings, clientDraftId, proOps } = req.body || {};
    if (clientDraftId !== undefined && (typeof clientDraftId !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(clientDraftId))) {
      return res.status(400).json({ message: '草稿标识格式无效' });
    }
    if (!name || !Array.isArray(lines) || !Array.isArray(stations) || !Array.isArray(sections)) {
      return res.status(400).json({ message: '地图数据不完整' });
    }
    const existingMaps = await storage.listMaps(req.userId);
    const safetyCheck = validateMapSafetyLimits({
      lines,
      stations,
      sections,
      existingMapCount: existingMaps.length,
      isCreate: true
    });
    if (!safetyCheck.ok) {
      return res.status(safetyCheck.status).json({ code: safetyCheck.code, message: safetyCheck.message });
    }
    if (membership) {
      const m = await membership.resolveUserContext(req.userId);
      if (m.active && m.limits.maxCloudMaps !== null) {
        if (existingMaps.length >= m.limits.maxCloudMaps) {
          return res.status(403).json({
            code: 'MEMBERSHIP_LIMIT_CLOUD_MAPS',
            requiredTier: 'pro',
            limit: m.limits.maxCloudMaps,
            current: existingMaps.length,
            message: `当前方案最多保存 ${m.limits.maxCloudMaps} 张云端地图（本地 .metro 文件仍可无限保存），升级 Pro 可扩容至 50 张`
          });
        }
      }
    }
    const origin = galleryService.readOrigin(req.body.gallerySourceToken);
    const map = await storage.createMap(req.userId, { name, lines, stations, sections, mapSettings, clientDraftId });
    await galleryService.recordOrigin(map.id, req.userId, origin);
    if (typeof req.body.sourcePrivateMapId === 'string') {
      await galleryService.copyOrigin(req.body.sourcePrivateMapId, map.id, req.userId);
      if (proOps === undefined) {
        const sourcePro = await storage.getMapProOps(req.userId, req.body.sourcePrivateMapId);
        if (sourcePro?.proOps) {
          await storage.saveMapProOps(req.userId, map.id, sourcePro.proOps);
        }
      }
    }
    if (proOps && typeof proOps === 'object') {
      await storage.saveMapProOps(req.userId, map.id, proOps);
    }
    res.json({ map });
  }));

  app.put('/api/maps/:id', auth, useWriteLimiter, asyncHandler(async (req, res) => {
    const { name, lines, stations, sections, mapSettings, proOps } = req.body || {};
    const safetyCheck = validateMapSafetyLimits({ lines, stations, sections, isCreate: false });
    if (!safetyCheck.ok) {
      return res.status(safetyCheck.status).json({ code: safetyCheck.code, message: safetyCheck.message });
    }
    const map = await storage.updateMap(req.userId, req.params.id, { name, lines, stations, sections, mapSettings });
    if (!map) return res.status(404).json({ message: '地图不存在' });
    if (proOps && typeof proOps === 'object') {
      await storage.saveMapProOps(req.userId, map.id, proOps);
    }
    res.json({ map });
  }));

  app.delete('/api/maps/:id', auth, useWriteLimiter, asyncHandler(async (req, res) => {
    const deleted = await storage.deleteMap(req.userId, req.params.id);
    if (!deleted) return res.status(404).json({ message: '地图不存在' });
    res.json({ ok: true });
  }));

  app.get('/api/maps/:id/pro-ops', auth, asyncHandler(async (req, res) => {
    const result = await storage.getMapProOps(req.userId, req.params.id);
    if (!result.foundMap) return res.status(404).json({ message: '地图不存在' });
    res.json({ proOps: result.proOps, updatedAt: result.updatedAt || null });
  }));

  app.put('/api/maps/:id/pro-ops', auth, useWriteLimiter, asyncHandler(async (req, res) => {
    const saved = await storage.saveMapProOps(req.userId, req.params.id, req.body?.proOps);
    if (!saved) return res.status(404).json({ message: '地图不存在' });
    res.json({ ok: true, proOps: saved.proOps, updatedAt: saved.updatedAt });
  }));
};
