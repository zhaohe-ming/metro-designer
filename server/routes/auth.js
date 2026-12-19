const bcrypt = require('bcryptjs');
const { sendVerificationEmail, sendPasswordResetEmail } = require('../lib/email');
const { isDisposableEmail } = require('../lib/abuseGuard');
const { sanitizeRegistrationAcquisition } = require('../lib/acquisition');

module.exports = function registerAuthRoutes(app, ctx) {
  const {
    storage,
    pgPool,
    ensurePgSchema,
    readJsonDb,
    toIsoDate,
    hashToken,
    normalizePhone,
    sanitizeUser,
    auth,
    authUpgrade,
    authLimiter,
    pollLimiter,
    meLimiter,
    asyncHandler,
    escalateViolation,
    clientKey,
    validateEmail,
    validatePassword,
    validateUsername,
    signLoginToken,
    signUpgradeToken,
    invalidateTokenVersionCache,
    EMAIL_TOKEN_TTL_MS,
    MAX_AVATAR_LENGTH,
    emailSendGuard,
    membership,
    recordDailyActiveUser
  } = ctx;

  // 注册：新用户走纯邮箱路径。注册成功后并不直接 issue JWT —— 必须先点验证邮件链接。
  // 返回 { status: 'verify_sent', email } 让前端展示"请前往邮箱完成验证"。
  app.post('/api/auth/register', authLimiter, asyncHandler(async (req, res) => {
    const emailCheck = validateEmail(req.body?.email);
    if (!emailCheck.ok) return res.status(400).json({ message: emailCheck.message });
    if (isDisposableEmail(emailCheck.value)) {
      return res.status(400).json({ message: '暂不支持使用一次性临时邮箱注册，请改用常用邮箱' });
    }
    const passwordCheck = validatePassword(req.body?.password);
    if (!passwordCheck.ok) return res.status(400).json({ message: passwordCheck.message });
    const usernameCheck = validateUsername(req.body?.username);
    if (!usernameCheck.ok) return res.status(400).json({ message: usernameCheck.message });

    const regPolicy = membership?.getPublicRegistrationPolicy?.();
    const rawInviteCode = String(req.body?.inviteCode || '').trim();
    const canAcceptInvite = membership?.canEmailUseRegistrationInvite?.(emailCheck.value) ?? false;
    let validatedInviteCode = null;
    if (regPolicy?.inviteRequired) {
      if (!rawInviteCode) {
        return res.status(400).json({
          code: 'INVITE_CODE_REQUIRED',
          message: '当前处于内测邀请期，请输入内测免费码或早鸟付费买断码完成注册'
        });
      }
      const preview = await membership.previewInviteCode(rawInviteCode);
      if (!preview.valid) {
        await escalateViolation('invite_guess', clientKey(req), req);
        return res.status(400).json({ code: 'INVITE_CODE_INVALID', message: preview.reason || '邀请码无效' });
      }
      validatedInviteCode = preview.code;
    } else if (rawInviteCode && membership && canAcceptInvite) {
      const preview = await membership.previewInviteCode(rawInviteCode);
      if (!preview.valid) {
        await escalateViolation('invite_guess', clientKey(req), req);
        return res.status(400).json({ code: 'INVITE_CODE_INVALID', message: preview.reason || '邀请码无效' });
      }
      validatedInviteCode = preview.code;
    }

    const existing = await storage.findUserByEmail(emailCheck.value);
    if (existing) {
      return res.status(409).json({ message: '该邮箱已注册，如已忘记密码可使用"忘记密码"功能' });
    }
    if (emailSendGuard) {
      const guardRes = emailSendGuard.checkAndReserve(emailCheck.value);
      if (!guardRes.ok) {
        if (guardRes.retryAfterSec) res.setHeader('Retry-After', String(guardRes.retryAfterSec));
        return res.status(guardRes.status).json({ code: guardRes.code, message: guardRes.message });
      }
    }
    const passwordHash = await bcrypt.hash(passwordCheck.value, 10);
    const acq = sanitizeRegistrationAcquisition(req.body?.acquisition, req);
    const user = await storage.createUser({
      email: emailCheck.value,
      username: usernameCheck.value,
      passwordHash,
      emailVerified: false,
      registerSource: acq.registerSource,
      registerSourceDetail: acq.registerSourceDetail,
      registerLanding: acq.registerLanding,
      registerPlatform: acq.registerPlatform
    });
    if (validatedInviteCode && membership) {
      await membership.setPendingInviteCode(user.id, validatedInviteCode);
    }
    const raw = await storage.createEmailToken(user.id, 'verify', EMAIL_TOKEN_TTL_MS);
    const mailResult = await sendVerificationEmail({ to: emailCheck.value, username: usernameCheck.value, token: raw });
    if (!mailResult.ok) {
      emailSendGuard?.releaseOnSendFailure(emailCheck.value);
      // 生产环境发信失败（如 Resend 额度耗尽）时立即回滚未验证账号，防止该邮箱被死锁无法重试注册
      await storage.deleteUser(user.id).catch(() => {});
      return res.status(503).json({
        message: '验证邮件发送失败（邮件服务暂时繁忙或今日发信额度已满），请稍后重试'
      });
    }
    // 跨设备轮询令牌：注册端本来停在"等待验证"状态，
    // 用这个 pollKey 静默 polling /api/auth/check-pending，
    // 一旦用户在另一设备上点验证链接，下次 poll 就回主 JWT。
    const pollKey = await storage.createEmailToken(user.id, 'poll', EMAIL_TOKEN_TTL_MS);
    res.json({ status: 'verify_sent', email: emailCheck.value, pollKey });
  }));

  // 登录：支持 account = 邮箱 或 (legacy) 手机号 两种格式。
  // 三种结果状态：
  //   - { status: 'ok', token, user }                    正常登录
  //   - { status: 'verify_required', email }             已注册但未验证 → 前端提示去邮箱
  //   - { status: 'upgrade_required', upgradeToken }     legacy 手机号账号 → 必须先补邮箱
  app.post('/api/auth/login', authLimiter, asyncHandler(async (req, res) => {
    const rawAccount = String(req.body?.account || req.body?.email || req.body?.phone || '').trim();
    const password = String(req.body?.password || '');
    if (!rawAccount || !password) {
      await escalateViolation('login_fail', clientKey(req), req);
      return res.status(400).json({ message: '请输入账号和密码' });
    }
    if (password.length > 256) {
      await escalateViolation('login_fail', clientKey(req), req);
      return res.status(400).json({ message: '密码过长' });
    }
    // 先按邮箱查；查不到再按手机号兜底，兼容老账号。
    let user = null;
    if (rawAccount.includes('@')) {
      user = await storage.findUserByEmail(rawAccount);
    } else if (/^\d{6,15}$/.test(normalizePhone(rawAccount))) {
      user = await storage.findUserByPhone(normalizePhone(rawAccount));
    }
    if (!user || !user.passwordHash) {
      await escalateViolation('login_fail', clientKey(req), req);
      return res.status(401).json({ message: '账号或密码错误' });
    }
    const trimmedPassword = password.trim();
    const ok =
      (await bcrypt.compare(password, user.passwordHash)) ||
      (trimmedPassword !== password && (await bcrypt.compare(trimmedPassword, user.passwordHash)));
    if (!ok) {
      await escalateViolation('login_fail', clientKey(req), req);
      return res.status(401).json({ message: '账号或密码错误' });
    }

    // 强制升级路径：legacy 用户没绑邮箱 → 发短期升级 token，不直接放行
    if (!user.email) {
      const upgradeToken = signUpgradeToken(user.id);
      return res.json({
        status: 'upgrade_required',
        upgradeToken,
        hint: '为提升账户安全，请补充邮箱并完成验证'
      });
    }
    // 已有邮箱但未验证 → 提示用户去邮箱（前端可以加重发按钮）
    if (!user.emailVerified) {
      // 同样发一个 pollKey，让等待中的设备能跨设备自动登录
      const pollKey = await storage.createEmailToken(user.id, 'poll', EMAIL_TOKEN_TTL_MS);
      return res.json({
        status: 'verify_required',
        email: user.email,
        pollKey
      });
    }
    // 正常登录：同步刷新活跃时间与按日活跃表，确保回访行为实时计入统计
    storage.touchUserLastActive?.(user.id)?.catch?.(() => {});
    Promise.resolve(recordDailyActiveUser?.(user.id)).catch(() => {});
    res.json({ status: 'ok', token: signLoginToken(user.id, user.tokenVersion), user: sanitizeUser(user) });
  }));

  // 升级邮箱：用 login 返回的 upgradeToken 来调，绑定 + 发验证邮件
  app.post('/api/auth/upgrade-email', authLimiter, authUpgrade, asyncHandler(async (req, res) => {
    const emailCheck = validateEmail(req.body?.email);
    if (!emailCheck.ok) return res.status(400).json({ message: emailCheck.message });
    if (isDisposableEmail(emailCheck.value)) {
      return res.status(400).json({ message: '暂不支持使用一次性临时邮箱，请改用常用邮箱' });
    }
    const user = await storage.findUserById(req.userId);
    if (!user) return res.status(404).json({ message: '用户不存在' });

    // 邮箱被别的账号占用就直接拒绝（不能两个用户绑同一邮箱）
    const occupying = await storage.findUserByEmail(emailCheck.value);
    if (occupying && occupying.id !== user.id) {
      return res.status(409).json({ message: '该邮箱已被其他账号绑定' });
    }
    if (emailSendGuard) {
      const guardRes = emailSendGuard.checkAndReserve(emailCheck.value);
      if (!guardRes.ok) {
        if (guardRes.retryAfterSec) res.setHeader('Retry-After', String(guardRes.retryAfterSec));
        return res.status(guardRes.status).json({ code: guardRes.code, message: guardRes.message });
      }
    }
    await storage.updateUser(user.id, { email: emailCheck.value, emailVerified: false });
    const raw = await storage.createEmailToken(user.id, 'verify', EMAIL_TOKEN_TTL_MS);
    const mailResult = await sendVerificationEmail({ to: emailCheck.value, username: user.username, token: raw });
    if (!mailResult.ok) {
      emailSendGuard?.releaseOnSendFailure(emailCheck.value);
      return res.status(503).json({
        message: '验证邮件发送失败（邮件服务暂时繁忙或今日发信额度已满），请稍后重试'
      });
    }
    // 升级路径同样发 pollKey：legacy 用户在电脑上补完邮箱后，可以在手机点链接，电脑端自动进系统
    const pollKey = await storage.createEmailToken(user.id, 'poll', EMAIL_TOKEN_TTL_MS);
    res.json({ status: 'verify_sent', email: emailCheck.value, pollKey });
  }));

  // 验证邮箱：消费一次性 token，标记 verified，发主登录 JWT
  app.post('/api/auth/verify-email', authLimiter, asyncHandler(async (req, res) => {
    const rawToken = String(req.body?.token || '').trim();
    if (!rawToken) return res.status(400).json({ message: '缺少验证令牌' });
    const consumed = await storage.consumeEmailToken(rawToken, 'verify');
    if (!consumed) {
      await escalateViolation('login_fail', clientKey(req), req);
      return res.status(400).json({ message: '验证链接无效或已过期，请重新获取' });
    }
    const user = await storage.findUserById(consumed.userId);
    if (!user) return res.status(404).json({ message: '用户不存在' });
    await storage.updateUser(user.id, { emailVerified: true });
    storage.touchUserLastActive?.(user.id)?.catch?.(() => {});
    Promise.resolve(recordDailyActiveUser?.(user.id)).catch(() => {});
    let inviteRedemption = { status: 'none' };
    if (membership) {
      inviteRedemption = (await membership.consumePendingInviteOnVerify(user.id)) || { status: 'none' };
    }
    const updated = await storage.findUserById(user.id);
    res.json({
      status: 'ok',
      token: signLoginToken(user.id, updated?.tokenVersion ?? user.tokenVersion),
      user: sanitizeUser(updated),
      inviteRedemption
    });
  }));

  // 重发验证邮件：用 email 查用户。无论是否存在都返回 200，避免枚举攻击。
  app.post('/api/auth/resend-verification', authLimiter, asyncHandler(async (req, res) => {
    const emailCheck = validateEmail(req.body?.email);
    if (!emailCheck.ok) return res.status(400).json({ message: emailCheck.message });
    const user = await storage.findUserByEmail(emailCheck.value);
    if (user && !user.emailVerified) {
      const guardRes = emailSendGuard ? emailSendGuard.checkAndReserve(emailCheck.value) : { ok: true };
      if (guardRes.ok) {
        const raw = await storage.createEmailToken(user.id, 'verify', EMAIL_TOKEN_TTL_MS);
        const mailResult = await sendVerificationEmail({ to: emailCheck.value, username: user.username, token: raw });
        if (!mailResult.ok) emailSendGuard?.releaseOnSendFailure(emailCheck.value);
      }
    }
    // 不暴露用户是否存在 / 是否已验证 / 是否命中发信冷却
    res.json({ status: 'verify_sent', email: emailCheck.value });
  }));

  // 跨设备轮询：等待验证的设备每 5 秒静默查一次"我那台用户的邮箱验证好了没"。
  // 三种状态：
  //   pending  → 还没验证，继续轮
  //   ok       → 已验证，连同主 JWT 一起回；前端拿到就当登录成功
  //   expired  → pollKey 已过期 / 已消费 / 找不到，前端应停止轮询并提示重新登录
  app.post('/api/auth/check-pending', pollLimiter, asyncHandler(async (req, res) => {
    const rawPollKey = String(req.body?.pollKey || '').trim();
    if (!rawPollKey) return res.status(400).json({ message: '缺少 pollKey' });
    // 先 peek 这个 poll token 是否还有效，不要消费它（用户可能要继续 poll）
    const tokenHash = hashToken(rawPollKey);
    const now = new Date().toISOString();

    let tokenRow = null;
    if (pgPool) {
      await ensurePgSchema();
      const { rows } = await pgPool.query(
        "SELECT * FROM email_tokens WHERE token_hash = $1 AND type = 'poll' LIMIT 1",
        [tokenHash]
      );
      tokenRow = rows[0];
    } else {
      const db = readJsonDb();
      tokenRow = db.email_tokens.find(t => t.tokenHash === tokenHash && t.type === 'poll');
    }
    if (!tokenRow) return res.json({ status: 'expired' });
    const usedAt = tokenRow.used_at || tokenRow.usedAt;
    const expiresAt = tokenRow.expires_at ? toIsoDate(tokenRow.expires_at) : tokenRow.expiresAt;
    if (usedAt) return res.json({ status: 'expired' });
    if (expiresAt < now) return res.json({ status: 'expired' });

    const userId = tokenRow.user_id ? String(tokenRow.user_id) : tokenRow.userId;
    const user = await storage.findUserById(userId);
    if (!user) return res.json({ status: 'expired' });
    if (!user.emailVerified) return res.json({ status: 'pending' });

    // 已验证：消费 poll token（一次性签出主 JWT 后就失效），回给前端
    await storage.consumeEmailToken(rawPollKey, 'poll');
    const inviteRedemption = membership?.peekPendingInviteStatus
      ? await membership.peekPendingInviteStatus(user.id)
      : { status: 'none' };
    res.json({
      status: 'ok',
      token: signLoginToken(user.id, user.tokenVersion),
      user: sanitizeUser(user),
      inviteRedemption
    });
  }));

  // 忘记密码：发 reset 邮件。无论邮箱是否存在，统一回 200。
  app.post('/api/auth/forgot-password', authLimiter, asyncHandler(async (req, res) => {
    const emailCheck = validateEmail(req.body?.email);
    if (!emailCheck.ok) return res.status(400).json({ message: emailCheck.message });
    const user = await storage.findUserByEmail(emailCheck.value);
    if (user && user.emailVerified) {
      const guardRes = emailSendGuard ? emailSendGuard.checkAndReserve(emailCheck.value) : { ok: true };
      if (guardRes.ok) {
        const raw = await storage.createEmailToken(user.id, 'reset', EMAIL_TOKEN_TTL_MS);
        const mailResult = await sendPasswordResetEmail({ to: emailCheck.value, username: user.username, token: raw });
        if (!mailResult.ok) emailSendGuard?.releaseOnSendFailure(emailCheck.value);
      }
    }
    // 即使不存在或未验证也回成功，避免枚举；前端文案说"若邮箱已注册则邮件已发送"
    res.json({ status: 'reset_sent', email: emailCheck.value });
  }));

  // 重置密码：消费 reset token，更新密码并轮换会话版本（吊销所有旧设备会话），回新登录 JWT
  app.post('/api/auth/reset-password', authLimiter, asyncHandler(async (req, res) => {
    const rawToken = String(req.body?.token || '').trim();
    if (!rawToken) return res.status(400).json({ message: '缺少重置令牌' });
    const passwordCheck = validatePassword(req.body?.password);
    if (!passwordCheck.ok) return res.status(400).json({ message: passwordCheck.message });
    const consumed = await storage.consumeEmailToken(rawToken, 'reset');
    if (!consumed) {
      await escalateViolation('login_fail', clientKey(req), req);
      return res.status(400).json({ message: '重置链接无效或已过期，请重新申请' });
    }
    const passwordHash = await bcrypt.hash(passwordCheck.value, 10);
    const updated = await storage.updateUser(consumed.userId, { passwordHash, bumpTokenVersion: true });
    invalidateTokenVersionCache?.(consumed.userId);
    res.json({
      status: 'ok',
      token: signLoginToken(consumed.userId, updated?.tokenVersion),
      user: sanitizeUser(updated)
    });
  }));

  app.get('/api/me', auth, asyncHandler(async (req, res) => {
    const user = await storage.findUserById(req.userId);
    if (!user) return res.status(404).json({ message: '用户不存在' });
    res.json({ user: sanitizeUser(user), token: signLoginToken(user.id, user.tokenVersion) });
  }));

  app.put('/api/me', auth, meLimiter, asyncHandler(async (req, res) => {
    const { username, avatar, password, currentPassword } = req.body || {};
    const user = await storage.findUserById(req.userId);
    if (!user) return res.status(404).json({ message: '用户不存在' });

    const updates = {};
    if (typeof username === 'string' && username.trim()) {
      const u = validateUsername(username);
      if (!u.ok) return res.status(400).json({ message: u.message });
      updates.username = u.value;
    }
    if (typeof avatar === 'string') {
      if (avatar.length > MAX_AVATAR_LENGTH) {
        return res.status(413).json({ message: '头像过大，请使用 150KB 以内的图片' });
      }
      updates.avatar = avatar;
    }
    let passwordChanged = false;
    if (typeof password === 'string' && password.trim()) {
      if (typeof currentPassword !== 'string' || !currentPassword) {
        return res.status(400).json({ code: 'CURRENT_PASSWORD_REQUIRED', message: '修改密码需先验证当前密码' });
      }
      const curOk = await bcrypt.compare(currentPassword, user.passwordHash);
      if (!curOk) {
        await escalateViolation('login_fail', clientKey(req), req);
        return res.status(401).json({ code: 'CURRENT_PASSWORD_INVALID', message: '当前密码错误' });
      }
      const p = validatePassword(password.trim());
      if (!p.ok) return res.status(400).json({ message: p.message });
      updates.passwordHash = await bcrypt.hash(p.value, 10);
      updates.bumpTokenVersion = true;
      passwordChanged = true;
    }

    const updatedUser = await storage.updateUser(req.userId, updates);
    if (passwordChanged) {
      invalidateTokenVersionCache?.(req.userId);
      return res.json({
        user: sanitizeUser(updatedUser),
        token: signLoginToken(req.userId, updatedUser?.tokenVersion)
      });
    }
    res.json({ user: sanitizeUser(updatedUser) });
  }));
};
