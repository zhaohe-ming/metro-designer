const { normalizeMapSettings } = require('../lib/mapSettings');
const { validateMapSafetyLimits } = require('../lib/abuseGuard');

module.exports = function registerMapRoutes(app, ctx) {
  const { auth, asyncHandler, storage, galleryService, membership, mapWriteLimiter } = ctx;
  const useWriteLimiter = mapWriteLimiter || ((_req, _res, next) => next());

  app.get('/api/maps', auth, asyncHandler(async (req, res) => {
    const maps = await storage.listMaps(req.userId);
    res.json({ maps });
  }));

  app.get('/api/maps/:id/meta', auth, asyncHandler(async (req, res) => {
    const meta = await storage.getMapMeta(req.userId, req.params.id);
    if (!meta) return res.status(404).json({ code: 'MAP_NOT_FOUND', message: '地图不存在或已在其他设备被删除' });
    res.json({ map: meta });
  }));

  app.get('/api/maps/:id', auth, asyncHandler(async (req, res) => {
    const map = await storage.getMap(req.userId, req.params.id);
    if (!map) return res.status(404).json({ code: 'MAP_NOT_FOUND', message: '地图不存在或已在其他设备被删除' });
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
    // 访客草稿首次建档幂等识别必须在配额校验之前：
    // 首次保存已成功但网络掉响应时，重试必须认出已有地图直接返回，不能误判超额或覆盖别端后续编辑。
    if (clientDraftId && typeof storage.findMapByClientDraftId === 'function') {
      const existingDraftMap = await storage.findMapByClientDraftId(req.userId, clientDraftId);
      if (existingDraftMap) {
        const meta =
          typeof storage.getMapMeta === 'function'
            ? (await storage.getMapMeta(req.userId, existingDraftMap.id)) || existingDraftMap
            : existingDraftMap;
        return res.json({ map: meta, deduplicated: true });
      }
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
    const copyProOpsFromMapId =
      typeof req.body.sourcePrivateMapId === 'string' && proOps === undefined
        ? req.body.sourcePrivateMapId
        : undefined;
    const createdResult = await storage.createMap(req.userId, {
      name,
      lines,
      stations,
      sections,
      mapSettings,
      clientDraftId,
      proOps,
      copyProOpsFromMapId
    });
    const deduplicated = Boolean(createdResult?.deduplicated);
    const { deduplicated: _omitDedupe, ...map } = createdResult || {};
    if (!deduplicated) {
      await galleryService.recordOrigin(map.id, req.userId, origin);
      if (typeof req.body.sourcePrivateMapId === 'string') {
        await galleryService.copyOrigin(req.body.sourcePrivateMapId, map.id, req.userId);
      }
    }
    res.json(deduplicated ? { map, deduplicated: true } : { map });
  }));

  app.put('/api/maps/:id', auth, useWriteLimiter, asyncHandler(async (req, res) => {
    const {
      name,
      lines,
      stations,
      sections,
      mapSettings,
      proOps,
      expectedRevision,
      expectedUpdatedAt,
      forceOverwrite
    } = req.body || {};
    if (expectedRevision !== undefined && expectedRevision !== null) {
      const parsed = Number(expectedRevision);
      if (!Number.isInteger(parsed) || parsed < 1) {
        return res.status(400).json({ message: '版本号格式无效' });
      }
    }
    const safetyCheck = validateMapSafetyLimits({ lines, stations, sections, isCreate: false });
    if (!safetyCheck.ok) {
      return res.status(safetyCheck.status).json({ code: safetyCheck.code, message: safetyCheck.message });
    }
    const result = await storage.updateMap(req.userId, req.params.id, {
      name,
      lines,
      stations,
      sections,
      mapSettings,
      proOps,
      expectedRevision,
      expectedUpdatedAt,
      forceOverwrite: Boolean(forceOverwrite)
    });
    if (!result) {
      return res.status(404).json({ code: 'MAP_NOT_FOUND', message: '地图不存在或已在其他设备被删除' });
    }
    if (result.conflict) {
      return res.status(409).json({
        code: 'MAP_VERSION_CONFLICT',
        message: '云端地图已被另一台设备更新，为避免覆盖另一端编辑，已暂停保存',
        serverMap: result.serverMap
      });
    }
    res.json({ map: result });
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
    const { proOps, expectedRevision, forceOverwrite } = req.body || {};
    if (expectedRevision !== undefined && expectedRevision !== null) {
      const parsed = Number(expectedRevision);
      if (!Number.isInteger(parsed) || parsed < 1) {
        return res.status(400).json({ message: '版本号格式无效' });
      }
    }
    const saved = await storage.saveMapProOps(req.userId, req.params.id, proOps, {
      expectedRevision,
      forceOverwrite: Boolean(forceOverwrite)
    });
    if (!saved) return res.status(404).json({ code: 'MAP_NOT_FOUND', message: '地图不存在或已在其他设备被删除' });
    if (saved.conflict) {
      return res.status(409).json({
        code: 'MAP_VERSION_CONFLICT',
        message: '云端地图已被另一台设备更新，为避免覆盖另一端编辑，已暂停保存',
        serverMap: saved.serverMap
      });
    }
    res.json({ ok: true, proOps: saved.proOps, updatedAt: saved.updatedAt, revision: saved.revision });
  }));
};
