const crypto = require('crypto');
const { createOfflineLeaseSigner, verifyOfflineLease } = require('./offlineLease');

const VALID_MODES = new Set(['off', 'admin_only', 'live']);
const VALID_GATE_MODES = new Set(['off', 'required']);
const VALID_PHASES = new Set(['early_bird', 'public_launch']);
const VALID_TIERS = new Set(['free', 'pro', 'founding']);
const VALID_INVITE_KINDS = new Set(['beta_free', 'beta_founding', 'single', 'campaign', 'referral', 'edu']);
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const DEFAULT_AI_EDIT_UNRESTRICTED = Math.max(1, Number(process.env.AI_DAILY_EDIT_LIMIT) || 20);
const DEFAULT_AI_TRANSLATE_UNRESTRICTED = Math.max(1, Number(process.env.AI_DAILY_TRANSLATE_LIMIT) || 80);

const PRICING_CATALOG = {
  earlyBirdFoundingCny: 99,
  regularFoundingCny: 299,
  monthlyProCny: 19.9,
  yearlyProCny: 149,
  earlyBirdDiscountLabel: '约 3.3 折',
  freeBetaTrialDays: 14,
  paidCodeGraceDays: 7
};

const TIER_LIMITS = {
  free: {
    maxCloudMaps: 5,
    maxPublicGallery: 3,
    allowSvgExport: false,
    allowSignageSvg: false,
    pngMaxScale: 2,
    exportWatermark: true,
    videoMaxResolution: '720p',
    videoMaxFps: 30,
    videoWatermark: true,
    maxProOpsPatterns: 2,
    maxProOpsExpressPatterns: 1,
    allowFullRidership: false,
    aiDailyEditLimit: 5,
    aiDailyTranslateLimit: 20
  },
  pro: {
    maxCloudMaps: 50,
    maxPublicGallery: null,
    allowSvgExport: true,
    allowSignageSvg: true,
    pngMaxScale: 4,
    exportWatermark: false,
    videoMaxResolution: '1080p',
    videoMaxFps: 60,
    videoWatermark: false,
    maxProOpsPatterns: null,
    maxProOpsExpressPatterns: null,
    allowFullRidership: true,
    aiDailyEditLimit: 30,
    aiDailyTranslateLimit: 120
  },
  founding: {
    maxCloudMaps: 100,
    maxPublicGallery: null,
    allowSvgExport: true,
    allowSignageSvg: true,
    pngMaxScale: 4,
    exportWatermark: false,
    videoMaxResolution: '1080p',
    videoMaxFps: 60,
    videoWatermark: false,
    maxProOpsPatterns: null,
    maxProOpsExpressPatterns: null,
    allowFullRidership: true,
    aiDailyEditLimit: 15,
    aiDailyTranslateLimit: 60
  }
};

function makeUnrestrictedLimits(aiDefaults = {}) {
  return {
    maxCloudMaps: null,
    maxPublicGallery: null,
    allowSvgExport: true,
    allowSignageSvg: true,
    pngMaxScale: 4,
    exportWatermark: false,
    videoMaxResolution: '1080p',
    videoMaxFps: 60,
    videoWatermark: false,
    maxProOpsPatterns: null,
    maxProOpsExpressPatterns: null,
    allowFullRidership: true,
    aiDailyEditLimit: aiDefaults.edit || DEFAULT_AI_EDIT_UNRESTRICTED,
    aiDailyTranslateLimit: aiDefaults.translate || DEFAULT_AI_TRANSLATE_UNRESTRICTED
  };
}

function resolveMembershipMode(raw = process.env.MEMBERSHIP_MODE) {
  const normalized = String(raw ?? 'admin_only').trim().toLowerCase();
  if (VALID_MODES.has(normalized)) return normalized;
  return 'admin_only';
}

function resolveInviteGateMode(raw = process.env.INVITE_GATE_MODE) {
  const normalized = String(raw ?? 'off').trim().toLowerCase();
  if (VALID_GATE_MODES.has(normalized)) return normalized;
  return 'off';
}

function resolveEarlyBirdEndAt(raw = process.env.EARLY_BIRD_END_AT) {
  const str = String(raw ?? '').trim();
  if (!str) return null;
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function resolveLaunchPhase({ earlyBirdEndAt, nowMs = Date.now(), phaseOverride = null } = {}) {
  if (phaseOverride && VALID_PHASES.has(phaseOverride)) {
    const isEarly = phaseOverride === 'early_bird';
    return {
      phase: phaseOverride,
      earlyBirdActive: isEarly,
      freeCodesOpen: isEarly,
      foundingCodesOpen: isEarly,
      graceActive: false,
      earlyBirdEndAt: earlyBirdEndAt || null,
      graceEndAt: null
    };
  }
  if (!earlyBirdEndAt) {
    return {
      phase: 'early_bird',
      earlyBirdActive: true,
      freeCodesOpen: true,
      foundingCodesOpen: true,
      graceActive: false,
      earlyBirdEndAt: null,
      graceEndAt: null
    };
  }
  const endMs = Date.parse(earlyBirdEndAt);
  const graceMs = endMs + PRICING_CATALOG.paidCodeGraceDays * 86400_000;
  const graceEndAt = new Date(graceMs).toISOString();
  if (nowMs < endMs) {
    return {
      phase: 'early_bird',
      earlyBirdActive: true,
      freeCodesOpen: true,
      foundingCodesOpen: true,
      graceActive: false,
      earlyBirdEndAt,
      graceEndAt
    };
  }
  if (nowMs <= graceMs) {
    return {
      phase: 'public_launch',
      earlyBirdActive: false,
      freeCodesOpen: false,
      foundingCodesOpen: true,
      graceActive: true,
      earlyBirdEndAt,
      graceEndAt
    };
  }
  return {
    phase: 'public_launch',
    earlyBirdActive: false,
    freeCodesOpen: false,
    foundingCodesOpen: false,
    graceActive: false,
    earlyBirdEndAt,
    graceEndAt
  };
}

function isMembershipActiveForUser(mode, isAdmin) {
  if (mode === 'off') return false;
  if (mode === 'admin_only') return Boolean(isAdmin);
  return mode === 'live';
}

function normalizeInviteCode(raw) {
  const cleaned = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (cleaned.length < 4 || cleaned.length > 32) return '';
  return cleaned;
}

function randomCodeChunk(len) {
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

function generateFormattedCode(kind) {
  if (kind === 'beta_free') return `FREE-${randomCodeChunk(4)}-${randomCodeChunk(4)}`;
  if (kind === 'beta_founding') return `PAID-${randomCodeChunk(4)}-${randomCodeChunk(4)}`;
  if (kind === 'referral') return `INV-${randomCodeChunk(6)}`;
  if (kind === 'edu') return `EDU-${randomCodeChunk(4)}-${randomCodeChunk(4)}`;
  if (kind === 'campaign') return `BETA-${randomCodeChunk(4)}`;
  return `TC-${randomCodeChunk(4)}-${randomCodeChunk(4)}`;
}

function toIsoOrNull(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

function computeRealTier(ent, nowMs = Date.now()) {
  if (!ent) return { tier: 'free', source: 'default', expiresAt: null, foundingNumber: null };
  if (ent.tier === 'founding') {
    return {
      tier: 'founding',
      source: ent.source || 'invite',
      expiresAt: null,
      foundingNumber: ent.foundingNumber || null
    };
  }
  if (ent.tier === 'pro') {
    const expIso = toIsoOrNull(ent.expiresAt);
    if (!expIso || Date.parse(expIso) > nowMs) {
      return {
        tier: 'pro',
        source: ent.source || 'invite',
        expiresAt: expIso,
        foundingNumber: ent.foundingNumber || null
      };
    }
  }
  return {
    tier: 'free',
    source: 'default',
    expiresAt: null,
    foundingNumber: ent.foundingNumber || null
  };
}

function addDaysFromBase(currentExpiresAt, grantDays, nowMs = Date.now()) {
  const curMs = currentExpiresAt ? Date.parse(currentExpiresAt) : 0;
  const baseMs = Number.isFinite(curMs) && curMs > nowMs ? curMs : nowMs;
  return new Date(baseMs + Math.max(1, Number(grantDays) || 14) * 86400_000).toISOString();
}

function formatCodeSummary(row) {
  const kind = VALID_INVITE_KINDS.has(row.kind) ? row.kind : 'single';
  const grantTier = kind === 'beta_founding' ? 'founding' : kind === 'beta_free' ? 'pro' : (row.grantTier === 'founding' ? 'founding' : 'pro');
  const grantDays = grantTier === 'founding'
    ? null
    : kind === 'beta_free'
      ? (Number(row.grantDays) || PRICING_CATALOG.freeBetaTrialDays)
      : (Number(row.grantDays) || 14);
  return {
    code: row.code,
    kind,
    batchTag: row.batchTag || '',
    createdByUserId: row.createdByUserId || null,
    maxUses: Number(row.maxUses) || 1,
    usedCount: Number(row.usedCount) || 0,
    remainingUses: Math.max(0, (Number(row.maxUses) || 1) - (Number(row.usedCount) || 0)),
    grantTier,
    grantDays,
    expiresAt: toIsoOrNull(row.expiresAt),
    disabled: Boolean(row.disabled),
    createdAt: toIsoOrNull(row.createdAt) || new Date().toISOString()
  };
}

function describeCodeBenefit(codeSummary) {
  if (codeSummary.kind === 'beta_founding' || codeSummary.grantTier === 'founding') {
    return '早鸟付费买断码：永久解锁 Founding 创始终身版全部权益（已注册或 Pro 过期账号可直接升级）';
  }
  if (codeSummary.kind === 'beta_free') {
    return `内测免费邀请码：永久保留云端登录资格 + ${codeSummary.grantDays || 14} 天 Pro 完整体验`;
  }
  const days = codeSummary.grantDays || 14;
  if (codeSummary.kind === 'edu') {
    return `解锁 ${days} 天高校课程版（Pro 全功能）`;
  }
  if (codeSummary.kind === 'referral') {
    return `解锁 ${days} 天 Pro 专业版体验（邀请人同步获赠 15 天）`;
  }
  return `解锁 ${days} 天 Pro 专业版全部权益`;
}

function createMembershipService({
  pgPool,
  ensurePgSchema,
  readJsonDb,
  writeJsonDb,
  storage,
  galleryAdmins,
  modeOverride,
  inviteGateModeOverride,
  earlyBirdEndAtOverride,
  aiDefaults,
  leaseSecret,
  offlineLeaseSigner
}) {
  let schemaPromise = null;
  const leaseSigner =
    offlineLeaseSigner ||
    createOfflineLeaseSigner({
      privateKeyPem: process.env.OFFLINE_LEASE_PRIVATE_KEY,
      secretSeed: leaseSecret || process.env.JWT_SECRET
    });

  function getMode() {
    return resolveMembershipMode(modeOverride !== undefined ? modeOverride : process.env.MEMBERSHIP_MODE);
  }

  function getInviteGateMode() {
    return resolveInviteGateMode(inviteGateModeOverride !== undefined ? inviteGateModeOverride : process.env.INVITE_GATE_MODE);
  }

  function getEarlyBirdEndAt() {
    return resolveEarlyBirdEndAt(earlyBirdEndAtOverride !== undefined ? earlyBirdEndAtOverride : process.env.EARLY_BIRD_END_AT);
  }

  function getRealLaunchPhase(nowMs = Date.now()) {
    return resolveLaunchPhase({ earlyBirdEndAt: getEarlyBirdEndAt(), nowMs });
  }

  function getRuntimePolicy(nowMs = Date.now()) {
    const mode = getMode();
    const phaseState = getRealLaunchPhase(nowMs);
    const inviteGateMode = getInviteGateMode();
    return {
      mode,
      membershipMode: mode,
      phase: phaseState.phase,
      earlyBirdActive: phaseState.earlyBirdActive,
      earlyBirdEndAt: phaseState.earlyBirdEndAt,
      graceActive: phaseState.graceActive,
      graceEndAt: phaseState.graceEndAt,
      inviteGateMode,
      inviteRequired: mode === 'live' && inviteGateMode === 'required' && phaseState.earlyBirdActive,
      pricing: PRICING_CATALOG
    };
  }

  function getPublicRegistrationPolicy(nowMs = Date.now()) {
    const runtime = getRuntimePolicy(nowMs);
    // 管理员内测模式（admin_only）与关闭模式（off）不对外公布未定档期和价格表，且不强制普通用户输邀请码
    if (runtime.membershipMode !== 'live') {
      return {
        membershipMode: runtime.membershipMode,
        inviteGateMode: runtime.inviteGateMode,
        inviteRequired: false
      };
    }
    return {
      membershipMode: runtime.membershipMode,
      phase: runtime.phase,
      earlyBirdActive: runtime.earlyBirdActive,
      earlyBirdEndAt: runtime.earlyBirdEndAt,
      graceActive: runtime.graceActive,
      graceEndAt: runtime.graceEndAt,
      inviteGateMode: runtime.inviteGateMode,
      inviteRequired: runtime.inviteRequired,
      pricing: runtime.pricing
    };
  }

  function canEmailUseRegistrationInvite(email) {
    const mode = getMode();
    if (mode === 'live') return true;
    if (mode === 'admin_only') return isAdminEmail(email);
    return false;
  }

  const loadUserLite = (userId) => {
    if (!userId || !storage) return Promise.resolve(null);
    return typeof storage.findUserAuthSummary === 'function'
      ? storage.findUserAuthSummary(userId)
      : storage.findUserById(userId);
  };

  async function canUserAcquireEntitlement(userId) {
    const mode = getMode();
    if (mode === 'off') {
      return { allowed: false, mode, isAdmin: false, status: 404, reason: '会员功能当前未开放' };
    }
    const user = userId ? await loadUserLite(userId) : null;
    if (!user) {
      return { allowed: false, mode, isAdmin: false, status: 404, reason: '用户不存在' };
    }
    const isAdmin = isAdminEmail(user.email);
    if (!isMembershipActiveForUser(mode, isAdmin)) {
      return { allowed: false, mode, isAdmin, status: 404, reason: '会员内测功能当前仅对管理员开放' };
    }
    return { allowed: true, mode, isAdmin, user };
  }

  function issueOfflineLeaseForContext(ctx, nowMs = Date.now()) {
    if (!ctx || !ctx.active || !ctx.user?.id) return null;
    if (ctx.effectiveTier !== 'pro' && ctx.effectiveTier !== 'founding') return null;
    return leaseSigner.issueLease({
      userId: ctx.user.id,
      tier: ctx.effectiveTier,
      mode: ctx.mode,
      isAdmin: ctx.isAdmin,
      foundingNumber: ctx.foundingNumber ?? null,
      source: ctx.source || 'invite',
      membershipExpiresAt: ctx.expiresAt || null,
      limits: ctx.limits,
      nowMs
    });
  }

  function getOfflineLeasePublicKey() {
    return leaseSigner.publicKeyPem;
  }

  function isAdminEmail(email) {
    const clean = String(email || '').trim().toLowerCase();
    return Boolean(clean && galleryAdmins && galleryAdmins.has(clean));
  }

  async function ensureSchema() {
    if (!pgPool) return;
    if (typeof ensurePgSchema === 'function') await ensurePgSchema();
    if (!schemaPromise) {
      schemaPromise = pgPool.query(`
        CREATE TABLE IF NOT EXISTS user_entitlements (
          user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          tier TEXT NOT NULL DEFAULT 'free',
          source TEXT NOT NULL DEFAULT 'default',
          founding_number INT,
          expires_at TIMESTAMPTZ,
          admin_override_tier TEXT,
          admin_override_phase TEXT,
          pending_invite_code TEXT,
          referral_bonus_days INT NOT NULL DEFAULT 0,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE user_entitlements ADD COLUMN IF NOT EXISTS admin_override_phase TEXT;
        ALTER TABLE user_entitlements ADD COLUMN IF NOT EXISTS pending_invite_code TEXT;
        CREATE SEQUENCE IF NOT EXISTS founding_member_number_seq START WITH 1;
        CREATE UNIQUE INDEX IF NOT EXISTS user_entitlements_founding_number_unique_idx
          ON user_entitlements(founding_number)
          WHERE founding_number IS NOT NULL;
        SELECT setval(
          'founding_member_number_seq',
          GREATEST(COALESCE((SELECT MAX(founding_number) FROM user_entitlements), 0), 1),
          COALESCE((SELECT MAX(founding_number) FROM user_entitlements), 0) > 0
        );

        CREATE TABLE IF NOT EXISTS invite_codes (
          code TEXT PRIMARY KEY,
          kind TEXT NOT NULL DEFAULT 'beta_free',
          batch_tag TEXT NOT NULL DEFAULT '',
          created_by_user_id TEXT,
          max_uses INT NOT NULL DEFAULT 1,
          used_count INT NOT NULL DEFAULT 0,
          grant_tier TEXT NOT NULL DEFAULT 'pro',
          grant_days INT,
          expires_at TIMESTAMPTZ,
          disabled BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS invite_codes_creator_idx ON invite_codes(created_by_user_id);

        CREATE TABLE IF NOT EXISTS invite_redemptions (
          id TEXT PRIMARY KEY,
          code TEXT NOT NULL REFERENCES invite_codes(code) ON DELETE CASCADE,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          code_kind TEXT NOT NULL DEFAULT 'single',
          granted_tier TEXT NOT NULL,
          granted_days INT,
          new_expires_at TIMESTAMPTZ,
          redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE(code, user_id)
        );
        ALTER TABLE invite_redemptions ADD COLUMN IF NOT EXISTS code_kind TEXT NOT NULL DEFAULT 'single';
        CREATE INDEX IF NOT EXISTS invite_redemptions_user_idx ON invite_redemptions(user_id, redeemed_at DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS invite_redemptions_user_beta_free_unique_idx
          ON invite_redemptions(user_id)
          WHERE code_kind = 'beta_free';
      `);
    }
    await schemaPromise;
  }

  function ensureJsonSections(db) {
    if (!db.user_entitlements || typeof db.user_entitlements !== 'object' || Array.isArray(db.user_entitlements)) {
      db.user_entitlements = {};
    }
    if (!Array.isArray(db.invite_codes)) db.invite_codes = [];
    if (!Array.isArray(db.invite_redemptions)) db.invite_redemptions = [];
    return db;
  }

  function mapEntitlementRow(row) {
    if (!row) return null;
    const rawPhase = row.admin_override_phase ?? row.adminOverridePhase;
    return {
      userId: String(row.user_id ?? row.userId),
      tier: VALID_TIERS.has(row.tier) ? row.tier : 'free',
      source: row.source || 'default',
      foundingNumber: row.founding_number ?? row.foundingNumber ?? null,
      expiresAt: toIsoOrNull(row.expires_at ?? row.expiresAt),
      adminOverrideTier: VALID_TIERS.has(row.admin_override_tier ?? row.adminOverrideTier)
        ? (row.admin_override_tier ?? row.adminOverrideTier)
        : null,
      adminOverridePhase: VALID_PHASES.has(rawPhase) ? rawPhase : null,
      pendingInviteCode: row.pending_invite_code ?? row.pendingInviteCode ?? null,
      referralBonusDays: Number(row.referral_bonus_days ?? row.referralBonusDays ?? 0),
      updatedAt: toIsoOrNull(row.updated_at ?? row.updatedAt) || new Date().toISOString()
    };
  }

  function mapInviteRow(row) {
    if (!row) return null;
    return formatCodeSummary({
      code: row.code,
      kind: row.kind,
      batchTag: row.batch_tag ?? row.batchTag ?? '',
      createdByUserId: row.created_by_user_id ?? row.createdByUserId ?? null,
      maxUses: row.max_uses ?? row.maxUses ?? 1,
      usedCount: row.used_count ?? row.usedCount ?? 0,
      grantTier: row.grant_tier ?? row.grantTier ?? 'pro',
      grantDays: row.grant_days ?? row.grantDays ?? null,
      expiresAt: row.expires_at ?? row.expiresAt ?? null,
      disabled: row.disabled,
      createdAt: row.created_at ?? row.createdAt
    });
  }

  async function readEntitlement(userId) {
    if (!userId) return null;
    if (pgPool) {
      await ensureSchema();
      const { rows } = await pgPool.query('SELECT * FROM user_entitlements WHERE user_id = $1 LIMIT 1', [String(userId)]);
      return mapEntitlementRow(rows[0]);
    }
    const db = ensureJsonSections(readJsonDb());
    return mapEntitlementRow(db.user_entitlements[String(userId)]);
  }

  async function nextFoundingNumber(client) {
    if (client) {
      // 使用 PostgreSQL 原子序列，彻底消除高并发核销买断码时的 MAX + 1 重号竞态
      const { rows } = await client.query("SELECT nextval('founding_member_number_seq')::int AS next_num");
      return Number(rows[0]?.next_num || 1);
    }
    const db = ensureJsonSections(readJsonDb());
    let maxNum = 0;
    for (const item of Object.values(db.user_entitlements)) {
      const n = Number(item?.foundingNumber || 0);
      if (n > maxNum) maxNum = n;
    }
    return maxNum + 1;
  }

  async function resolveUserContext(userId, nowMs = Date.now()) {
    const mode = getMode();
    const realPhase = getRealLaunchPhase(nowMs);
    if (!userId) {
      return {
        mode,
        user: null,
        isAdmin: false,
        active: false,
        realTier: 'free',
        effectiveTier: 'free',
        source: 'default',
        expiresAt: null,
        foundingNumber: null,
        adminOverrideTier: null,
        adminOverridePhase: null,
        phase: realPhase.phase,
        earlyBirdActive: realPhase.earlyBirdActive,
        earlyBirdEndAt: realPhase.earlyBirdEndAt,
        graceActive: realPhase.graceActive,
        pricing: PRICING_CATALOG,
        limits: makeUnrestrictedLimits(aiDefaults)
      };
    }
    const user = await loadUserLite(userId);
    if (!user) {
      return {
        mode,
        user: null,
        isAdmin: false,
        active: false,
        realTier: 'free',
        effectiveTier: 'free',
        source: 'default',
        expiresAt: null,
        foundingNumber: null,
        adminOverrideTier: null,
        adminOverridePhase: null,
        phase: realPhase.phase,
        earlyBirdActive: realPhase.earlyBirdActive,
        earlyBirdEndAt: realPhase.earlyBirdEndAt,
        graceActive: realPhase.graceActive,
        pricing: PRICING_CATALOG,
        limits: makeUnrestrictedLimits(aiDefaults)
      };
    }
    const isAdmin = isAdminEmail(user.email);
    const active = isMembershipActiveForUser(mode, isAdmin);
    const ent = await readEntitlement(user.id);
    const real = computeRealTier(ent, nowMs);
    const adminOverrideTier = isAdmin && ent?.adminOverrideTier && VALID_TIERS.has(ent.adminOverrideTier)
      ? ent.adminOverrideTier
      : null;
    const adminOverridePhase = isAdmin && ent?.adminOverridePhase && VALID_PHASES.has(ent.adminOverridePhase)
      ? ent.adminOverridePhase
      : null;
    const effectiveTier = adminOverrideTier || real.tier;
    const effectivePhase = resolveLaunchPhase({
      earlyBirdEndAt: getEarlyBirdEndAt(),
      nowMs,
      phaseOverride: adminOverridePhase
    });

    return {
      mode,
      user,
      isAdmin,
      active,
      realTier: real.tier,
      effectiveTier,
      source: adminOverrideTier ? 'admin_override' : real.source,
      expiresAt: adminOverrideTier ? null : real.expiresAt,
      foundingNumber: real.foundingNumber,
      adminOverrideTier,
      adminOverridePhase,
      pendingInviteCode: ent?.pendingInviteCode || null,
      phase: effectivePhase.phase,
      earlyBirdActive: effectivePhase.earlyBirdActive,
      earlyBirdEndAt: effectivePhase.earlyBirdEndAt,
      graceActive: effectivePhase.graceActive,
      pricing: PRICING_CATALOG,
      limits: active ? { ...TIER_LIMITS[effectiveTier] } : makeUnrestrictedLimits(aiDefaults)
    };
  }

  async function setAdminOverride(userId, tierOrOptions) {
    const user = await loadUserLite(userId);
    if (!user || !isAdminEmail(user.email)) {
      const err = new Error('仅管理员可使用内测身份切换');
      err.status = 403;
      throw err;
    }
    const hasObjectArg = tierOrOptions && typeof tierOrOptions === 'object' && !Array.isArray(tierOrOptions);
    const hasTierField = hasObjectArg ? Object.prototype.hasOwnProperty.call(tierOrOptions, 'tier') : true;
    const hasPhaseField = hasObjectArg && Object.prototype.hasOwnProperty.call(tierOrOptions, 'phase');
    const rawTier = hasObjectArg ? tierOrOptions.tier : tierOrOptions;
    const rawPhase = hasObjectArg ? tierOrOptions.phase : undefined;

    const prevEnt = await readEntitlement(userId);
    let nextTier = prevEnt?.adminOverrideTier || null;
    let nextPhase = prevEnt?.adminOverridePhase || null;

    if (hasTierField) {
      const cleanTier = rawTier === null || rawTier === '' || rawTier === 'real' ? null : String(rawTier).trim().toLowerCase();
      if (cleanTier !== null && !VALID_TIERS.has(cleanTier)) {
        throw Object.assign(new Error('无效的会员模拟档位'), { status: 400 });
      }
      nextTier = cleanTier;
    }
    if (hasPhaseField) {
      const cleanPhase = rawPhase === null || rawPhase === '' || rawPhase === 'real' ? null : String(rawPhase).trim().toLowerCase();
      if (cleanPhase !== null && !VALID_PHASES.has(cleanPhase)) {
        throw Object.assign(new Error('无效的商业阶段模拟值'), { status: 400 });
      }
      nextPhase = cleanPhase;
    }

    const now = new Date().toISOString();
    if (pgPool) {
      await ensureSchema();
      await pgPool.query(
        `INSERT INTO user_entitlements (user_id, tier, source, admin_override_tier, admin_override_phase, updated_at)
         VALUES ($1, 'free', 'default', $2, $3, $4)
         ON CONFLICT (user_id) DO UPDATE
           SET admin_override_tier = $2, admin_override_phase = $3, updated_at = $4`,
        [String(userId), nextTier, nextPhase, now]
      );
    } else {
      const db = ensureJsonSections(readJsonDb());
      const prev = db.user_entitlements[String(userId)] || {
        userId: String(userId),
        tier: 'free',
        source: 'default',
        foundingNumber: null,
        expiresAt: null,
        pendingInviteCode: null,
        referralBonusDays: 0
      };
      db.user_entitlements[String(userId)] = {
        ...prev,
        adminOverrideTier: nextTier,
        adminOverridePhase: nextPhase,
        updatedAt: now
      };
      writeJsonDb(db);
    }
    return resolveUserContext(userId);
  }

  async function setPendingInviteCode(userId, rawCode) {
    const code = rawCode ? normalizeInviteCode(rawCode) : null;
    const now = new Date().toISOString();
    if (pgPool) {
      await ensureSchema();
      await pgPool.query(
        `INSERT INTO user_entitlements (user_id, tier, source, pending_invite_code, updated_at)
         VALUES ($1, 'free', 'default', $2, $3)
         ON CONFLICT (user_id) DO UPDATE SET pending_invite_code = $2, updated_at = $3`,
        [String(userId), code, now]
      );
      return;
    }
    const db = ensureJsonSections(readJsonDb());
    const prev = db.user_entitlements[String(userId)] || {
      userId: String(userId),
      tier: 'free',
      source: 'default',
      foundingNumber: null,
      expiresAt: null,
      adminOverrideTier: null,
      adminOverridePhase: null,
      referralBonusDays: 0
    };
    db.user_entitlements[String(userId)] = { ...prev, pendingInviteCode: code, updatedAt: now };
    writeJsonDb(db);
  }

  async function consumePendingInviteOnVerify(userId, opts = {}) {
    const access = await canUserAcquireEntitlement(userId);
    if (!access.allowed) {
      // 管理员内测/关闭模式下，普通账号验邮绝不触发自动核销、不扣邀请码名额、不写入真实会员权益
      return { status: 'none' };
    }
    const ent = await readEntitlement(userId);
    const pending = ent?.pendingInviteCode;
    if (!pending) return { status: 'none' };
    try {
      const redeemed = await redeemInviteCode(userId, pending, opts);
      await setPendingInviteCode(userId, null);
      return {
        status: 'redeemed',
        code: redeemed.code || pending,
        grantedTier: redeemed.grantedTier,
        grantedDays: redeemed.grantedDays ?? null,
        newExpiresAt: redeemed.newExpiresAt || null,
        description: redeemed.description || ''
      };
    } catch (err) {
      // 核销失败时保留 pendingInviteCode，避免付费码或内测码被静默清空，前端可展示明确提示并支持重试
      return {
        status: 'failed',
        code: pending,
        message: err?.message || '邀请码/付费码自动核销失败，请在会员与兑换码中点击重试'
      };
    }
  }

  async function peekPendingInviteStatus(userId) {
    const access = await canUserAcquireEntitlement(userId);
    if (!access.allowed) return { status: 'none' };
    const ent = await readEntitlement(userId);
    const pending = ent?.pendingInviteCode;
    if (!pending) return { status: 'none' };
    return {
      status: 'failed',
      code: pending,
      message: '邮箱已验证，但待兑换码未能自动核销，请在「会员与兑换码」中重试核销'
    };
  }

  async function ensurePersonalReferralCode(userId) {
    if (!userId) return null;
    if (pgPool) {
      await ensureSchema();
      const { rows } = await pgPool.query(
        "SELECT * FROM invite_codes WHERE created_by_user_id = $1 AND kind = 'referral' ORDER BY created_at ASC LIMIT 1",
        [String(userId)]
      );
      if (rows[0]) return mapInviteRow(rows[0]);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const code = generateFormattedCode('referral');
        try {
          const inserted = await pgPool.query(
            `INSERT INTO invite_codes (code, kind, batch_tag, created_by_user_id, max_uses, used_count, grant_tier, grant_days, disabled, created_at)
             VALUES ($1, 'referral', 'referral', $2, 5, 0, 'pro', 14, FALSE, $3)
             RETURNING *`,
            [code, String(userId), new Date().toISOString()]
          );
          return mapInviteRow(inserted.rows[0]);
        } catch (err) {
          if (err?.code !== '23505') throw err;
        }
      }
      return null;
    }
    const db = ensureJsonSections(readJsonDb());
    const existing = db.invite_codes.find(c => c.createdByUserId === String(userId) && c.kind === 'referral');
    if (existing) return mapInviteRow(existing);
    let code = generateFormattedCode('referral');
    while (db.invite_codes.some(c => c.code === code)) {
      code = generateFormattedCode('referral');
    }
    const record = {
      code,
      kind: 'referral',
      batchTag: 'referral',
      createdByUserId: String(userId),
      maxUses: 5,
      usedCount: 0,
      grantTier: 'pro',
      grantDays: 14,
      expiresAt: null,
      disabled: false,
      createdAt: new Date().toISOString()
    };
    db.invite_codes.push(record);
    writeJsonDb(db);
    return mapInviteRow(record);
  }

  function validateCodeLifecycle(codeRow, nowMs = Date.now(), phaseOverrideState = null) {
    if (!codeRow) return { ok: false, status: 404, reason: '未找到该邀请码，请检查拼写' };
    if (codeRow.disabled) return { ok: false, status: 400, reason: '该邀请码已停用' };
    if (codeRow.expiresAt && Date.parse(codeRow.expiresAt) <= nowMs) {
      return { ok: false, status: 400, reason: '该邀请码已过期' };
    }
    if (codeRow.usedCount >= codeRow.maxUses) {
      return { ok: false, status: 400, reason: '该邀请码名额已领完' };
    }
    const phaseState = phaseOverrideState || getRealLaunchPhase(nowMs);
    if (codeRow.kind === 'beta_free' && !phaseState.freeCodesOpen) {
      return { ok: false, status: 400, reason: '内测免费邀请码已随正式上线失效，现在可直接注册使用' };
    }
    if (codeRow.kind === 'beta_founding' && !phaseState.foundingCodesOpen) {
      return { ok: false, status: 400, reason: '早鸟付费买断码核销宽限期已结束，请按正式版方案升级' };
    }
    return { ok: true };
  }

  async function findInviteRow(code) {
    if (pgPool) {
      await ensureSchema();
      const { rows } = await pgPool.query('SELECT * FROM invite_codes WHERE code = $1 LIMIT 1', [code]);
      return mapInviteRow(rows[0]);
    }
    const db = ensureJsonSections(readJsonDb());
    return mapInviteRow(db.invite_codes.find(c => c.code === code));
  }

  async function previewInviteCode(rawCode, { nowMs = Date.now() } = {}) {
    const code = normalizeInviteCode(rawCode);
    if (!code) return { valid: false, reason: '邀请码格式无效（需 4–32 位字母数字）' };
    const row = await findInviteRow(code);
    const life = validateCodeLifecycle(row, nowMs);
    if (!life.ok) return { valid: false, reason: life.reason };
    return {
      valid: true,
      code: row.code,
      kind: row.kind,
      grantTier: row.grantTier,
      grantDays: row.grantDays,
      remainingUses: row.remainingUses,
      description: describeCodeBenefit(row)
    };
  }

  /**
   * 管理员纯只读模拟演练：按选定的商业阶段（含宽限期）与模拟账号状态推演兑换结果，
   * 绝不扣减邀请码名额、绝不修改任何用户真实权益或兑换记录。
   */
  async function simulateAdminRedeemInvite(adminUserId, rawCode, { nowMs = Date.now(), scenario = {} } = {}) {
    const adminUser = await loadUserLite(adminUserId);
    if (!adminUser || !isAdminEmail(adminUser.email)) {
      throw Object.assign(new Error('仅管理员可执行模拟兑换演练'), { status: 403 });
    }
    const code = normalizeInviteCode(rawCode);
    if (!code) {
      throw Object.assign(new Error('邀请码格式无效（需 4–32 位字母数字）'), { status: 400 });
    }
    const codeRow = await findInviteRow(code);
    const ctx = await resolveUserContext(adminUserId, nowMs);

    const phaseMode = String(scenario?.phaseMode || 'simulated').trim().toLowerCase();
    let phaseState;
    if (phaseMode === 'early_bird') {
      phaseState = {
        phase: 'early_bird',
        earlyBirdActive: true,
        freeCodesOpen: true,
        foundingCodesOpen: true,
        graceActive: false
      };
    } else if (phaseMode === 'grace') {
      phaseState = {
        phase: 'public_launch',
        earlyBirdActive: false,
        freeCodesOpen: false,
        foundingCodesOpen: true,
        graceActive: true
      };
    } else if (phaseMode === 'public_launch') {
      phaseState = {
        phase: 'public_launch',
        earlyBirdActive: false,
        freeCodesOpen: false,
        foundingCodesOpen: false,
        graceActive: false
      };
    } else {
      phaseState = resolveLaunchPhase({
        earlyBirdEndAt: getEarlyBirdEndAt(),
        nowMs,
        phaseOverride: ctx.adminOverridePhase
      });
    }

    const accountState = String(scenario?.accountState || 'simulated').trim().toLowerCase();
    let simTier = ctx.effectiveTier;
    let simExpiresAt = ctx.expiresAt;
    let simAlreadyUsedFree = false;
    let simAlreadyRedeemedSameCode = false;

    if (accountState === 'free') {
      simTier = 'free';
      simExpiresAt = null;
    } else if (accountState === 'pro_active') {
      simTier = 'pro';
      simExpiresAt = new Date(nowMs + 10 * 86400_000).toISOString();
    } else if (accountState === 'pro_expired') {
      simTier = 'free';
      simExpiresAt = new Date(nowMs - 2 * 86400_000).toISOString();
    } else if (accountState === 'founding') {
      simTier = 'founding';
      simExpiresAt = null;
    } else if (accountState === 'already_used_free') {
      simTier = 'free';
      simExpiresAt = null;
      simAlreadyUsedFree = true;
    } else {
      // 'simulated' 跟随管理员当前模拟档位，同时参考其真实核销历史
      const history = await listUserRedemptions(adminUserId);
      simAlreadyUsedFree = history.some(r => r.codeKind === 'beta_free');
      simAlreadyRedeemedSameCode = history.some(r => r.code === code);
      if (simTier === 'pro' && !simExpiresAt) {
        simExpiresAt = new Date(nowMs + 14 * 86400_000).toISOString();
      }
    }

    const baseResult = {
      simulatedOnly: true,
      code: codeRow?.code || code,
      kind: codeRow?.kind || null,
      phaseMode,
      accountState,
      simulatedPhase: phaseState.phase,
      graceActive: Boolean(phaseState.graceActive),
      beforeTier: simTier,
      beforeExpiresAt: simExpiresAt,
      remainingUsesUnchanged: codeRow ? codeRow.remainingUses : 0
    };

    const life = validateCodeLifecycle(codeRow, nowMs, phaseState);
    if (!life.ok) {
      return {
        ...baseResult,
        wouldSucceed: false,
        afterTier: simTier,
        afterExpiresAt: simExpiresAt,
        reason: life.reason,
        summary: `演练拦截：${life.reason}`
      };
    }
    if (codeRow.kind === 'referral' && codeRow.createdByUserId === String(adminUserId)) {
      const reason = '不能兑换自己生成的专属邀请码';
      return { ...baseResult, wouldSucceed: false, afterTier: simTier, afterExpiresAt: simExpiresAt, reason, summary: `演练拦截：${reason}` };
    }
    if (simAlreadyRedeemedSameCode) {
      const reason = '您已兑换过该邀请码';
      return { ...baseResult, wouldSucceed: false, afterTier: simTier, afterExpiresAt: simExpiresAt, reason, summary: `演练拦截：${reason}` };
    }
    if (codeRow.kind === 'beta_free' && simAlreadyUsedFree) {
      const reason = '每个账号仅可核销一次内测免费体验码；如需长期解锁 Pro，可使用早鸟付费买断码';
      return { ...baseResult, wouldSucceed: false, afterTier: simTier, afterExpiresAt: simExpiresAt, reason, summary: `演练拦截：${reason}` };
    }
    if (codeRow.grantTier === 'founding' && simTier === 'founding') {
      const reason = '您已是 Founding 创始终身会员，无需重复兑换付费买断码';
      return { ...baseResult, wouldSucceed: false, afterTier: simTier, afterExpiresAt: simExpiresAt, reason, summary: `演练拦截：${reason}` };
    }

    let afterTier = simTier;
    let afterExpiresAt = simExpiresAt;
    if (codeRow.grantTier === 'founding') {
      afterTier = 'founding';
      afterExpiresAt = null;
    } else if (simTier !== 'founding') {
      afterTier = 'pro';
      afterExpiresAt = addDaysFromBase(simTier === 'pro' ? simExpiresAt : null, codeRow.grantDays || 14, nowMs);
    }

    return {
      ...baseResult,
      wouldSucceed: true,
      grantedTier: codeRow.grantTier,
      grantedDays: codeRow.grantDays,
      afterTier,
      afterExpiresAt,
      description: describeCodeBenefit(codeRow),
      summary:
        afterTier === 'founding'
          ? `演练通过：账号将从 ${simTier.toUpperCase()} 升级为 FOUNDING 永久买断（未消耗真实名额）`
          : `演练通过：账号将变为 PRO（有效期至 ${afterExpiresAt ? afterExpiresAt.slice(0, 10) : '长期'}，未消耗真实名额）`
    };
  }

  async function redeemInviteCode(userId, rawCode, { nowMs = Date.now() } = {}) {
    const access = await canUserAcquireEntitlement(userId);
    if (!access.allowed) {
      throw Object.assign(new Error(access.reason), { status: access.status });
    }
    const code = normalizeInviteCode(rawCode);
    if (!code) {
      throw Object.assign(new Error('邀请码格式无效'), { status: 400 });
    }
    const nowIso = new Date(nowMs).toISOString();

    if (pgPool) {
      await ensureSchema();
      const client = await pgPool.connect();
      try {
        await client.query('BEGIN');
        const codeRes = await client.query('SELECT * FROM invite_codes WHERE code = $1 FOR UPDATE', [code]);
        const codeRow = mapInviteRow(codeRes.rows[0]);
        const life = validateCodeLifecycle(codeRow, nowMs);
        if (!life.ok) throw Object.assign(new Error(life.reason), { status: life.status });

        if (codeRow.kind === 'referral' && codeRow.createdByUserId === String(userId)) {
          throw Object.assign(new Error('不能兑换自己生成的专属邀请码'), { status: 400 });
        }
        const dup = await client.query(
          'SELECT id FROM invite_redemptions WHERE code = $1 AND user_id = $2 LIMIT 1',
          [code, String(userId)]
        );
        if (dup.rows[0]) {
          throw Object.assign(new Error('您已兑换过该邀请码'), { status: 409 });
        }

        // 严格规则：同一账号全生命周期仅允许核销 1 次内测免费码（beta_free）
        if (codeRow.kind === 'beta_free') {
          const prevFree = await client.query(
            "SELECT id FROM invite_redemptions WHERE user_id = $1 AND code_kind = 'beta_free' LIMIT 1",
            [String(userId)]
          );
          if (prevFree.rows[0]) {
            throw Object.assign(
              new Error('每个账号仅可核销一次内测免费体验码；如需长期解锁 Pro，可使用早鸟付费买断码'),
              { status: 409 }
            );
          }
        }

        const entRes = await client.query('SELECT * FROM user_entitlements WHERE user_id = $1 FOR UPDATE', [String(userId)]);
        const curEnt = mapEntitlementRow(entRes.rows[0]);
        const curReal = computeRealTier(curEnt, nowMs);

        if (codeRow.grantTier === 'founding' && curReal.tier === 'founding') {
          throw Object.assign(new Error('您已是 Founding 创始终身会员，无需重复兑换付费买断码'), { status: 409 });
        }

        const incRes = await client.query(
          'UPDATE invite_codes SET used_count = used_count + 1 WHERE code = $1 AND used_count < max_uses RETURNING *',
          [code]
        );
        if (!incRes.rows[0]) {
          throw Object.assign(new Error('该邀请码名额已用完'), { status: 409 });
        }

        let nextTier = curReal.tier;
        let nextExpiresAt = curReal.expiresAt;
        let nextFounding = curReal.foundingNumber;

        if (codeRow.grantTier === 'founding') {
          nextTier = 'founding';
          nextExpiresAt = null;
          if (!nextFounding) nextFounding = await nextFoundingNumber(client);
        } else if (curReal.tier !== 'founding') {
          nextTier = 'pro';
          nextExpiresAt = addDaysFromBase(curReal.expiresAt, codeRow.grantDays || 14, nowMs);
        }

        await client.query(
          `INSERT INTO user_entitlements (user_id, tier, source, founding_number, expires_at, pending_invite_code, updated_at)
           VALUES ($1, $2, 'invite', $3, $4, NULL, $5)
           ON CONFLICT (user_id) DO UPDATE
             SET tier = $2, source = 'invite', founding_number = COALESCE(user_entitlements.founding_number, $3),
                 expires_at = $4,
                 pending_invite_code = CASE WHEN user_entitlements.pending_invite_code = $6 THEN NULL ELSE user_entitlements.pending_invite_code END,
                 updated_at = $5`,
          [String(userId), nextTier, nextFounding, nextExpiresAt, nowIso, code]
        );

        const redemptionId = `red_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        await client.query(
          `INSERT INTO invite_redemptions (id, code, user_id, code_kind, granted_tier, granted_days, new_expires_at, redeemed_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [redemptionId, code, String(userId), codeRow.kind, codeRow.grantTier, codeRow.grantDays, nextExpiresAt, nowIso]
        );

        // 好友裂变奖励：邀请人每次获赠 +15 天 Pro（上限 90 天）
        if (codeRow.kind === 'referral' && codeRow.createdByUserId && codeRow.createdByUserId !== String(userId)) {
          const inviterRes = await client.query(
            'SELECT * FROM user_entitlements WHERE user_id = $1 FOR UPDATE',
            [String(codeRow.createdByUserId)]
          );
          const invEnt = mapEntitlementRow(inviterRes.rows[0]);
          const invReal = computeRealTier(invEnt, nowMs);
          const alreadyBonus = invEnt?.referralBonusDays || 0;
          const bonusDays = Math.min(15, Math.max(0, 90 - alreadyBonus));
          if (bonusDays > 0 && invReal.tier !== 'founding') {
            const invExp = addDaysFromBase(invReal.expiresAt, bonusDays, nowMs);
            await client.query(
              `INSERT INTO user_entitlements (user_id, tier, source, expires_at, referral_bonus_days, updated_at)
               VALUES ($1, 'pro', 'invite', $2, $3, $4)
               ON CONFLICT (user_id) DO UPDATE
                 SET tier = CASE WHEN user_entitlements.tier = 'founding' THEN 'founding' ELSE 'pro' END,
                     source = 'invite',
                     expires_at = CASE WHEN user_entitlements.tier = 'founding' THEN NULL ELSE $2 END,
                     referral_bonus_days = user_entitlements.referral_bonus_days + $3,
                     updated_at = $4`,
              [String(codeRow.createdByUserId), invExp, bonusDays, nowIso]
            );
          }
        }

        await client.query('COMMIT');
        return {
          code: codeRow.code,
          kind: codeRow.kind,
          grantedTier: codeRow.grantTier,
          grantedDays: codeRow.grantDays,
          newExpiresAt: nextExpiresAt,
          description: describeCodeBenefit(codeRow)
        };
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        if (err && err.code === '23505') {
          const constraint = String(err.constraint || err.detail || '');
          if (constraint.includes('beta_free')) {
            throw Object.assign(
              new Error('每个账号仅可核销一次内测免费体验码；如需长期解锁 Pro，可使用早鸟付费买断码'),
              { status: 409 }
            );
          }
          if (constraint.includes('founding_number')) {
            throw Object.assign(new Error('创始编号分配冲突，请稍后重试'), { status: 409 });
          }
          throw Object.assign(new Error('您已兑换过该邀请码'), { status: 409 });
        }
        throw err;
      } finally {
        client.release();
      }
    }

    // JSON 本地开发/测试模式
    const db = ensureJsonSections(readJsonDb());
    const idx = db.invite_codes.findIndex(c => c.code === code);
    if (idx < 0) throw Object.assign(new Error('未找到该邀请码'), { status: 404 });
    const rawRow = db.invite_codes[idx];
    const codeRow = mapInviteRow(rawRow);
    const life = validateCodeLifecycle(codeRow, nowMs);
    if (!life.ok) throw Object.assign(new Error(life.reason), { status: life.status });

    if (codeRow.kind === 'referral' && codeRow.createdByUserId === String(userId)) {
      throw Object.assign(new Error('不能兑换自己生成的专属邀请码'), { status: 400 });
    }
    if (db.invite_redemptions.some(r => r.code === code && r.userId === String(userId))) {
      throw Object.assign(new Error('您已兑换过该邀请码'), { status: 409 });
    }
    if (codeRow.kind === 'beta_free' && db.invite_redemptions.some(r => r.userId === String(userId) && r.codeKind === 'beta_free')) {
      throw Object.assign(
        new Error('每个账号仅可核销一次内测免费体验码；如需长期解锁 Pro，可使用早鸟付费买断码'),
        { status: 409 }
      );
    }

    const curEnt = mapEntitlementRow(db.user_entitlements[String(userId)]);
    const curReal = computeRealTier(curEnt, nowMs);
    if (codeRow.grantTier === 'founding' && curReal.tier === 'founding') {
      throw Object.assign(new Error('您已是 Founding 创始终身会员，无需重复兑换付费买断码'), { status: 409 });
    }

    rawRow.usedCount = (Number(rawRow.usedCount) || 0) + 1;
    let nextTier = curReal.tier;
    let nextExpiresAt = curReal.expiresAt;
    let nextFounding = curReal.foundingNumber;

    if (codeRow.grantTier === 'founding') {
      nextTier = 'founding';
      nextExpiresAt = null;
      if (!nextFounding) nextFounding = await nextFoundingNumber(null);
    } else if (curReal.tier !== 'founding') {
      nextTier = 'pro';
      nextExpiresAt = addDaysFromBase(curReal.expiresAt, codeRow.grantDays || 14, nowMs);
    }

    db.user_entitlements[String(userId)] = {
      userId: String(userId),
      tier: nextTier,
      source: 'invite',
      foundingNumber: nextFounding,
      expiresAt: nextExpiresAt,
      adminOverrideTier: curEnt?.adminOverrideTier || null,
      adminOverridePhase: curEnt?.adminOverridePhase || null,
      pendingInviteCode: curEnt?.pendingInviteCode === code ? null : (curEnt?.pendingInviteCode || null),
      referralBonusDays: curEnt?.referralBonusDays || 0,
      updatedAt: nowIso
    };

    db.invite_redemptions.push({
      id: `red_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      code,
      userId: String(userId),
      codeKind: codeRow.kind,
      grantedTier: codeRow.grantTier,
      grantedDays: codeRow.grantDays,
      newExpiresAt: nextExpiresAt,
      redeemedAt: nowIso
    });

    if (codeRow.kind === 'referral' && codeRow.createdByUserId && codeRow.createdByUserId !== String(userId)) {
      const invId = String(codeRow.createdByUserId);
      const invEnt = mapEntitlementRow(db.user_entitlements[invId]);
      const invReal = computeRealTier(invEnt, nowMs);
      const alreadyBonus = invEnt?.referralBonusDays || 0;
      const bonusDays = Math.min(15, Math.max(0, 90 - alreadyBonus));
      if (bonusDays > 0 && invReal.tier !== 'founding') {
        db.user_entitlements[invId] = {
          userId: invId,
          tier: 'pro',
          source: 'invite',
          foundingNumber: invEnt?.foundingNumber || null,
          expiresAt: addDaysFromBase(invReal.expiresAt, bonusDays, nowMs),
          adminOverrideTier: invEnt?.adminOverrideTier || null,
          adminOverridePhase: invEnt?.adminOverridePhase || null,
          pendingInviteCode: invEnt?.pendingInviteCode || null,
          referralBonusDays: alreadyBonus + bonusDays,
          updatedAt: nowIso
        };
      }
    }

    writeJsonDb(db);
    return {
      code: codeRow.code,
      kind: codeRow.kind,
      grantedTier: codeRow.grantTier,
      grantedDays: codeRow.grantDays,
      newExpiresAt: nextExpiresAt,
      description: describeCodeBenefit(codeRow)
    };
  }

  async function listUserRedemptions(userId) {
    if (!userId) return [];
    if (pgPool) {
      await ensureSchema();
      const { rows } = await pgPool.query(
        'SELECT * FROM invite_redemptions WHERE user_id = $1 ORDER BY redeemed_at DESC LIMIT 20',
        [String(userId)]
      );
      return rows.map(r => ({
        id: r.id,
        code: r.code,
        codeKind: r.code_kind || 'single',
        grantedTier: r.granted_tier,
        grantedDays: r.granted_days,
        newExpiresAt: toIsoOrNull(r.new_expires_at),
        redeemedAt: toIsoOrNull(r.redeemed_at)
      }));
    }
    const db = ensureJsonSections(readJsonDb());
    return db.invite_redemptions
      .filter(r => r.userId === String(userId))
      .sort((a, b) => String(b.redeemedAt).localeCompare(String(a.redeemedAt)))
      .slice(0, 20);
  }

  async function generateAdminInvites(adminUserId, options = {}) {
    const kind = VALID_INVITE_KINDS.has(options.kind) ? options.kind : 'beta_free';
    // 严格区分免费码（14天Pro）与付费码（Founding永久买断）
    const grantTier = kind === 'beta_founding'
      ? 'founding'
      : kind === 'beta_free'
        ? 'pro'
        : (options.grantTier === 'founding' ? 'founding' : 'pro');
    const grantDays = grantTier === 'founding'
      ? null
      : kind === 'beta_free'
        ? PRICING_CATALOG.freeBetaTrialDays
        : Math.max(1, Math.min(3650, Math.round(Number(options.grantDays) || 14)));
    const defaultMaxUses = kind === 'beta_founding' || kind === 'single' ? 1 : 50;
    const maxUses = Math.max(1, Math.min(5000, Math.round(Number(options.maxUses) || defaultMaxUses)));
    const batchTag = String(options.batchTag || '').trim().slice(0, 48);
    const customCode = options.customCode ? normalizeInviteCode(options.customCode) : '';
    const count = customCode ? 1 : Math.max(1, Math.min(50, Math.round(Number(options.count) || 1)));
    const expiresInDays = Number(options.expiresInDays);
    const expiresAt = Number.isFinite(expiresInDays) && expiresInDays > 0
      ? new Date(Date.now() + expiresInDays * 86400_000).toISOString()
      : null;
    const nowIso = new Date().toISOString();

    const created = [];
    if (pgPool) {
      await ensureSchema();
      for (let i = 0; i < count; i += 1) {
        const code = customCode || generateFormattedCode(kind);
        try {
          const { rows } = await pgPool.query(
            `INSERT INTO invite_codes (code, kind, batch_tag, created_by_user_id, max_uses, used_count, grant_tier, grant_days, expires_at, disabled, created_at)
             VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8, FALSE, $9)
             RETURNING *`,
            [code, kind, batchTag, String(adminUserId), maxUses, grantTier, grantDays, expiresAt, nowIso]
          );
          created.push(mapInviteRow(rows[0]));
        } catch (err) {
          if (err?.code === '23505' && customCode) {
            throw Object.assign(new Error(`邀请码 ${customCode} 已存在`), { status: 409 });
          }
          if (err?.code !== '23505') throw err;
        }
      }
      return created;
    }

    const db = ensureJsonSections(readJsonDb());
    for (let i = 0; i < count; i += 1) {
      let code = customCode || generateFormattedCode(kind);
      if (customCode && db.invite_codes.some(c => c.code === customCode)) {
        throw Object.assign(new Error(`邀请码 ${customCode} 已存在`), { status: 409 });
      }
      while (db.invite_codes.some(c => c.code === code)) {
        code = generateFormattedCode(kind);
      }
      const record = {
        code,
        kind,
        batchTag,
        createdByUserId: String(adminUserId),
        maxUses,
        usedCount: 0,
        grantTier,
        grantDays,
        expiresAt,
        disabled: false,
        createdAt: nowIso
      };
      db.invite_codes.push(record);
      created.push(mapInviteRow(record));
    }
    writeJsonDb(db);
    return created;
  }

  async function listAdminInvites(limit = 100) {
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 100));
    if (pgPool) {
      await ensureSchema();
      const { rows } = await pgPool.query(
        "SELECT * FROM invite_codes WHERE kind <> 'referral' ORDER BY created_at DESC LIMIT $1",
        [safeLimit]
      );
      return rows.map(mapInviteRow);
    }
    const db = ensureJsonSections(readJsonDb());
    return db.invite_codes
      .filter(c => c.kind !== 'referral')
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, safeLimit)
      .map(mapInviteRow);
  }

  async function toggleAdminInvite(rawCode, disabled) {
    const code = normalizeInviteCode(rawCode);
    if (!code) throw Object.assign(new Error('邀请码格式无效'), { status: 400 });
    if (pgPool) {
      await ensureSchema();
      const { rows } = await pgPool.query(
        'UPDATE invite_codes SET disabled = $2 WHERE code = $1 RETURNING *',
        [code, Boolean(disabled)]
      );
      if (!rows[0]) throw Object.assign(new Error('邀请码不存在'), { status: 404 });
      return mapInviteRow(rows[0]);
    }
    const db = ensureJsonSections(readJsonDb());
    const target = db.invite_codes.find(c => c.code === code);
    if (!target) throw Object.assign(new Error('邀请码不存在'), { status: 404 });
    target.disabled = Boolean(disabled);
    writeJsonDb(db);
    return mapInviteRow(target);
  }

  return {
    ensureSchema,
    getMode,
    getInviteGateMode,
    getEarlyBirdEndAt,
    getRealLaunchPhase,
    getRuntimePolicy,
    getPublicRegistrationPolicy,
    canEmailUseRegistrationInvite,
    canUserAcquireEntitlement,
    isAdminEmail,
    resolveUserContext,
    setAdminOverride,
    setPendingInviteCode,
    consumePendingInviteOnVerify,
    peekPendingInviteStatus,
    ensurePersonalReferralCode,
    previewInviteCode,
    simulateAdminRedeemInvite,
    redeemInviteCode,
    listUserRedemptions,
    generateAdminInvites,
    listAdminInvites,
    toggleAdminInvite,
    issueOfflineLeaseForContext,
    getOfflineLeasePublicKey
  };
}

module.exports = {
  PRICING_CATALOG,
  TIER_LIMITS,
  makeUnrestrictedLimits,
  resolveMembershipMode,
  resolveInviteGateMode,
  resolveEarlyBirdEndAt,
  resolveLaunchPhase,
  isMembershipActiveForUser,
  normalizeInviteCode,
  describeCodeBenefit,
  verifyOfflineLease,
  createMembershipService
};
