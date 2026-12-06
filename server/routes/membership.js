module.exports = function registerMembershipRoutes(app, ctx) {
  const {
    auth,
    asyncHandler,
    storage,
    membership,
    getAiQuotaSnapshot,
    countUserPublicGalleryWorks,
    inviteLimiter,
    escalateViolation,
    clientKey
  } = ctx;
  const noopLimiter = (_req, _res, next) => next();
  const useInviteLimiter = inviteLimiter || noopLimiter;

  async function buildMePayload(userId) {
    const m = await membership.resolveUserContext(userId);
    const inviteGateMode = typeof membership.getInviteGateMode === 'function' ? membership.getInviteGateMode() : 'off';
    if (!m.active) {
      return {
        mode: m.mode,
        inviteGateMode,
        phase: m.phase,
        earlyBirdActive: m.earlyBirdActive,
        earlyBirdEndAt: m.earlyBirdEndAt,
        graceActive: m.graceActive,
        pricing: m.pricing,
        uiVisible: false,
        enforced: false,
        isAdmin: m.isAdmin,
        effectiveTier: 'free',
        realTier: m.realTier,
        source: 'default',
        expiresAt: null,
        foundingNumber: null,
        adminOverrideTier: null,
        adminOverridePhase: null,
        pendingInviteCode: m.pendingInviteCode || null,
        limits: m.limits,
        usage: null,
        myReferralCode: null,
        redeemedCodes: [],
        offlineLease: null
      };
    }

    const [maps, myReferralCode, redeemedCodes, publicGalleryCount, aiUsage] = await Promise.all([
      storage.listMaps(userId),
      membership.ensurePersonalReferralCode(userId),
      membership.listUserRedemptions(userId),
      typeof countUserPublicGalleryWorks === 'function' ? countUserPublicGalleryWorks(userId) : Promise.resolve(0),
      typeof getAiQuotaSnapshot === 'function'
        ? Promise.resolve(getAiQuotaSnapshot(userId, m.limits))
        : Promise.resolve({
            editLimit: m.limits.aiDailyEditLimit,
            editRemaining: m.limits.aiDailyEditLimit,
            translateLimit: m.limits.aiDailyTranslateLimit,
            translateRemaining: m.limits.aiDailyTranslateLimit
          })
    ]);

    return {
      mode: m.mode,
      inviteGateMode,
      phase: m.phase,
      earlyBirdActive: m.earlyBirdActive,
      earlyBirdEndAt: m.earlyBirdEndAt,
      graceActive: m.graceActive,
      pricing: m.pricing,
      uiVisible: true,
      enforced: true,
      isAdmin: m.isAdmin,
      effectiveTier: m.effectiveTier,
      realTier: m.realTier,
      source: m.source,
      expiresAt: m.expiresAt,
      foundingNumber: m.foundingNumber,
      adminOverrideTier: m.adminOverrideTier,
      adminOverridePhase: m.adminOverridePhase,
      pendingInviteCode: m.pendingInviteCode || null,
      limits: m.limits,
      usage: {
        cloudMaps: Array.isArray(maps) ? maps.length : 0,
        publicGallery: Number(publicGalleryCount) || 0,
        aiEditLimit: aiUsage.editLimit,
        aiEditRemaining: aiUsage.editRemaining,
        aiTranslateLimit: aiUsage.translateLimit,
        aiTranslateRemaining: aiUsage.translateRemaining
      },
      myReferralCode,
      redeemedCodes,
      offlineLease:
        typeof membership.issueOfflineLeaseForContext === 'function'
          ? membership.issueOfflineLeaseForContext(m)
          : null
    };
  }

  async function assertFeatureAccess(req, res) {
    const m = await membership.resolveUserContext(req.userId);
    if (!m.active) {
      res.status(404).json({ message: '会员内测功能当前未开放' });
      return null;
    }
    return m;
  }

  async function assertAdminAccess(req, res) {
    const m = await membership.resolveUserContext(req.userId);
    if (!m.isAdmin) {
      res.status(403).json({ message: '仅管理员可执行此操作' });
      return null;
    }
    return m;
  }

  // 公开注册策略：仅透出是否需邀请码与当前阶段/价目，未开启邀请制时普通用户注册表单完全不变
  app.get('/api/auth/registration-policy', asyncHandler(async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(membership.getPublicRegistrationPolicy());
  }));

  // 仅当开启注册邀请码门槛时允许未登录核验邀请码，受严格 inviteLimiter 与猜码封禁保护
  app.get('/api/invites/public-preview', useInviteLimiter, asyncHandler(async (req, res) => {
    const policy = membership.getPublicRegistrationPolicy();
    if (!policy.inviteRequired) {
      return res.status(404).json({ message: '当前无需邀请码注册' });
    }
    const result = await membership.previewInviteCode(req.query.code);
    if (!result.valid && typeof escalateViolation === 'function' && typeof clientKey === 'function') {
      escalateViolation('invite_guess', clientKey(req), req).catch(() => {});
    }
    res.json(result);
  }));

  app.get('/api/membership/me', auth, asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await buildMePayload(req.userId));
  }));

  app.put('/api/membership/admin-override', auth, asyncHandler(async (req, res) => {
    if (!(await assertAdminAccess(req, res))) return;
    const body = req.body || {};
    const patch = {};
    if (Object.prototype.hasOwnProperty.call(body, 'tier')) patch.tier = body.tier;
    if (Object.prototype.hasOwnProperty.call(body, 'phase')) patch.phase = body.phase;
    await membership.setAdminOverride(req.userId, Object.keys(patch).length ? patch : null);
    res.json(await buildMePayload(req.userId));
  }));

  app.get('/api/invites/preview', auth, useInviteLimiter, asyncHandler(async (req, res) => {
    const m = await assertFeatureAccess(req, res);
    if (!m) return;
    const result = await membership.previewInviteCode(req.query.code);
    if (!result.valid && !m.isAdmin && typeof escalateViolation === 'function' && typeof clientKey === 'function') {
      escalateViolation('invite_guess', clientKey(req), req).catch(() => {});
    }
    res.json(result);
  }));

  app.post('/api/invites/redeem', auth, useInviteLimiter, asyncHandler(async (req, res) => {
    const m = await assertFeatureAccess(req, res);
    if (!m) return;
    try {
      const redemption = await membership.redeemInviteCode(req.userId, req.body?.code);
      const snapshot = await buildMePayload(req.userId);
      res.json({ ok: true, redemption, membership: snapshot });
    } catch (err) {
      if ((err?.status === 400 || err?.status === 404) && !m.isAdmin && typeof escalateViolation === 'function' && typeof clientKey === 'function') {
        escalateViolation('invite_guess', clientKey(req), req).catch(() => {});
      }
      throw err;
    }
  }));

  app.get('/api/admin/invites', auth, asyncHandler(async (req, res) => {
    if (!(await assertAdminAccess(req, res))) return;
    const codes = await membership.listAdminInvites(req.query.limit);
    res.set('Cache-Control', 'no-store');
    res.json({ codes });
  }));

  app.post('/api/admin/invites/generate', auth, asyncHandler(async (req, res) => {
    if (!(await assertAdminAccess(req, res))) return;
    const created = await membership.generateAdminInvites(req.userId, req.body || {});
    const codes = await membership.listAdminInvites(100);
    res.json({ ok: true, created, codes });
  }));

  app.post('/api/admin/invites/simulate', auth, asyncHandler(async (req, res) => {
    if (!(await assertAdminAccess(req, res))) return;
    const simulation = await membership.simulateAdminRedeemInvite(req.userId, req.body?.code, {
      scenario: req.body?.scenario
    });
    res.json({ ok: true, simulation });
  }));

  app.post('/api/admin/invites/:code/toggle', auth, asyncHandler(async (req, res) => {
    if (!(await assertAdminAccess(req, res))) return;
    const updated = await membership.toggleAdminInvite(req.params.code, Boolean(req.body?.disabled));
    res.json({ ok: true, code: updated });
  }));
};
