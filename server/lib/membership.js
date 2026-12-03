const crypto = require('crypto');

const VALID_MODES = new Set(['off', 'admin_only', 'live']);
const VALID_TIERS = new Set(['free', 'pro', 'founding']);
const VALID_INVITE_KINDS = new Set(['single', 'campaign', 'referral', 'edu']);
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const DEFAULT_AI_EDIT_UNRESTRICTED = Math.max(1, Number(process.env.AI_DAILY_EDIT_LIMIT) || 20);
const DEFAULT_AI_TRANSLATE_UNRESTRICTED = Math.max(1, Number(process.env.AI_DAILY_TRANSLATE_LIMIT) || 80);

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
  return {
    code: row.code,
    kind: row.kind,
    batchTag: row.batchTag || '',
    createdByUserId: row.createdByUserId || null,
    maxUses: Number(row.maxUses) || 1,
    usedCount: Number(row.usedCount) || 0,
    remainingUses: Math.max(0, (Number(row.maxUses) || 1) - (Number(row.usedCount) || 0)),
    grantTier: row.grantTier === 'founding' ? 'founding' : 'pro',
    grantDays: row.grantTier === 'founding' ? null : (Number(row.grantDays) || 14),
    expiresAt: toIsoOrNull(row.expiresAt),
    disabled: Boolean(row.disabled),
    createdAt: toIsoOrNull(row.createdAt) || new Date().toISOString()
  };
}

function describeCodeBenefit(codeSummary) {
  if (codeSummary.grantTier === 'founding') {
    return '永久解锁 Founding 创始终身买断版全部权益';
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
  aiDefaults
}) {
  let schemaPromise = null;

  function getMode() {
    return resolveMembershipMode(modeOverride !== undefined ? modeOverride : process.env.MEMBERSHIP_MODE);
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
          referral_bonus_days INT NOT NULL DEFAULT 0,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS invite_codes (
          code TEXT PRIMARY KEY,
          kind TEXT NOT NULL DEFAULT 'single',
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
          granted_tier TEXT NOT NULL,
          granted_days INT,
          new_expires_at TIMESTAMPTZ,
          redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE(code, user_id)
        );
        CREATE INDEX IF NOT EXISTS invite_redemptions_user_idx ON invite_redemptions(user_id, redeemed_at DESC);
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
    return {
      userId: String(row.user_id ?? row.userId),
      tier: VALID_TIERS.has(row.tier) ? row.tier : 'free',
      source: row.source || 'default',
      foundingNumber: row.founding_number ?? row.foundingNumber ?? null,
      expiresAt: toIsoOrNull(row.expires_at ?? row.expiresAt),
      adminOverrideTier: VALID_TIERS.has(row.admin_override_tier ?? row.adminOverrideTier)
        ? (row.admin_override_tier ?? row.adminOverrideTier)
        : null,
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
      const { rows } = await client.query('SELECT COALESCE(MAX(founding_number), 0) AS max_num FROM user_entitlements');
      return Number(rows[0]?.max_num || 0) + 1;
    }
    const db = ensureJsonSections(readJsonDb());
    let maxNum = 0;
    for (const item of Object.values(db.user_entitlements)) {
      const n = Number(item?.foundingNumber || 0);
      if (n > maxNum) maxNum = n;
    }
    return maxNum + 1;
  }

  async function resolveUserContext(userId) {
    const mode = getMode();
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
        limits: makeUnrestrictedLimits(aiDefaults)
      };
    }
    const user = await storage.findUserById(userId);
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
        limits: makeUnrestrictedLimits(aiDefaults)
      };
    }
    const isAdmin = isAdminEmail(user.email);
    const active = isMembershipActiveForUser(mode, isAdmin);
    const ent = await readEntitlement(user.id);
    const real = computeRealTier(ent);
    const adminOverrideTier = isAdmin && ent?.adminOverrideTier && VALID_TIERS.has(ent.adminOverrideTier)
      ? ent.adminOverrideTier
      : null;
    const effectiveTier = adminOverrideTier || real.tier;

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
      limits: active ? { ...TIER_LIMITS[effectiveTier] } : makeUnrestrictedLimits(aiDefaults)
    };
  }

  async function setAdminOverride(userId, tier) {
    const user = await storage.findUserById(userId);
    if (!user || !isAdminEmail(user.email)) {
      const err = new Error('仅管理员可使用内测身份切换');
      err.status = 403;
      throw err;
    }
    const cleanTier = tier === null || tier === '' || tier === 'real' ? null : String(tier).trim().toLowerCase();
    if (cleanTier !== null && !VALID_TIERS.has(cleanTier)) {
      const err = new Error('无效的会员模拟档位');
      err.status = 400;
      throw err;
    }
    const now = new Date().toISOString();
    if (pgPool) {
      await ensureSchema();
      await pgPool.query(
        `INSERT INTO user_entitlements (user_id, tier, source, admin_override_tier, updated_at)
         VALUES ($1, 'free', 'default', $2, $3)
         ON CONFLICT (user_id) DO UPDATE SET admin_override_tier = $2, updated_at = $3`,
        [String(userId), cleanTier, now]
      );
    } else {
      const db = ensureJsonSections(readJsonDb());
      const prev = db.user_entitlements[String(userId)] || {
        userId: String(userId),
        tier: 'free',
        source: 'default',
        foundingNumber: null,
        expiresAt: null,
        referralBonusDays: 0
      };
      db.user_entitlements[String(userId)] = {
        ...prev,
        adminOverrideTier: cleanTier,
        updatedAt: now
      };
      writeJsonDb(db);
    }
    return resolveUserContext(userId);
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

  async function previewInviteCode(rawCode) {
    const code = normalizeInviteCode(rawCode);
    if (!code) return { valid: false, reason: '邀请码格式无效（需 4–32 位字母数字）' };
    let row = null;
    if (pgPool) {
      await ensureSchema();
      const { rows } = await pgPool.query('SELECT * FROM invite_codes WHERE code = $1 LIMIT 1', [code]);
      row = mapInviteRow(rows[0]);
    } else {
      const db = ensureJsonSections(readJsonDb());
      row = mapInviteRow(db.invite_codes.find(c => c.code === code));
    }
    if (!row) return { valid: false, reason: '未找到该邀请码，请检查拼写' };
    if (row.disabled) return { valid: false, reason: '该邀请码已停用' };
    if (row.expiresAt && Date.parse(row.expiresAt) <= Date.now()) {
      return { valid: false, reason: '该邀请码已过期' };
    }
    if (row.usedCount >= row.maxUses) {
      return { valid: false, reason: '该邀请码名额已领完' };
    }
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

  async function redeemInviteCode(userId, rawCode) {
    const code = normalizeInviteCode(rawCode);
    if (!code) {
      const err = new Error('邀请码格式无效');
      err.status = 400;
      throw err;
    }
    const nowIso = new Date().toISOString();
    const nowMs = Date.parse(nowIso);

    if (pgPool) {
      await ensureSchema();
      const client = await pgPool.connect();
      try {
        await client.query('BEGIN');
        const codeRes = await client.query('SELECT * FROM invite_codes WHERE code = $1 FOR UPDATE', [code]);
        const codeRow = mapInviteRow(codeRes.rows[0]);
        if (!codeRow) throw Object.assign(new Error('未找到该邀请码'), { status: 404 });
        if (codeRow.disabled) throw Object.assign(new Error('该邀请码已停用'), { status: 400 });
        if (codeRow.expiresAt && Date.parse(codeRow.expiresAt) <= nowMs) {
          throw Object.assign(new Error('该邀请码已过期'), { status: 400 });
        }
        if (codeRow.usedCount >= codeRow.maxUses) {
          throw Object.assign(new Error('该邀请码名额已用完'), { status: 400 });
        }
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

        const incRes = await client.query(
          'UPDATE invite_codes SET used_count = used_count + 1 WHERE code = $1 AND used_count < max_uses RETURNING *',
          [code]
        );
        if (!incRes.rows[0]) {
          throw Object.assign(new Error('该邀请码名额已用完'), { status: 409 });
        }

        const entRes = await client.query('SELECT * FROM user_entitlements WHERE user_id = $1 FOR UPDATE', [String(userId)]);
        const curEnt = mapEntitlementRow(entRes.rows[0]);
        const curReal = computeRealTier(curEnt, nowMs);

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
          `INSERT INTO user_entitlements (user_id, tier, source, founding_number, expires_at, updated_at)
           VALUES ($1, $2, 'invite', $3, $4, $5)
           ON CONFLICT (user_id) DO UPDATE
             SET tier = $2, source = 'invite', founding_number = COALESCE(user_entitlements.founding_number, $3),
                 expires_at = $4, updated_at = $5`,
          [String(userId), nextTier, nextFounding, nextExpiresAt, nowIso]
        );

        const redemptionId = `red_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        await client.query(
          `INSERT INTO invite_redemptions (id, code, user_id, granted_tier, granted_days, new_expires_at, redeemed_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [redemptionId, code, String(userId), codeRow.grantTier, codeRow.grantDays, nextExpiresAt, nowIso]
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
          grantedTier: codeRow.grantTier,
          grantedDays: codeRow.grantDays,
          newExpiresAt: nextExpiresAt,
          description: describeCodeBenefit(codeRow)
        };
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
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
    if (codeRow.disabled) throw Object.assign(new Error('该邀请码已停用'), { status: 400 });
    if (codeRow.expiresAt && Date.parse(codeRow.expiresAt) <= nowMs) {
      throw Object.assign(new Error('该邀请码已过期'), { status: 400 });
    }
    if (codeRow.usedCount >= codeRow.maxUses) {
      throw Object.assign(new Error('该邀请码名额已用完'), { status: 400 });
    }
    if (codeRow.kind === 'referral' && codeRow.createdByUserId === String(userId)) {
      throw Object.assign(new Error('不能兑换自己生成的专属邀请码'), { status: 400 });
    }
    if (db.invite_redemptions.some(r => r.code === code && r.userId === String(userId))) {
      throw Object.assign(new Error('您已兑换过该邀请码'), { status: 409 });
    }

    rawRow.usedCount = (Number(rawRow.usedCount) || 0) + 1;
    const curEnt = mapEntitlementRow(db.user_entitlements[String(userId)]);
    const curReal = computeRealTier(curEnt, nowMs);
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
      referralBonusDays: curEnt?.referralBonusDays || 0,
      updatedAt: nowIso
    };

    db.invite_redemptions.push({
      id: `red_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      code,
      userId: String(userId),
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
          referralBonusDays: alreadyBonus + bonusDays,
          updatedAt: nowIso
        };
      }
    }

    writeJsonDb(db);
    return {
      code: codeRow.code,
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
    const kind = VALID_INVITE_KINDS.has(options.kind) ? options.kind : 'single';
    const grantTier = options.grantTier === 'founding' ? 'founding' : 'pro';
    const grantDays = grantTier === 'founding' ? null : Math.max(1, Math.min(3650, Math.round(Number(options.grantDays) || 30)));
    const maxUses = Math.max(1, Math.min(5000, Math.round(Number(options.maxUses) || (kind === 'single' ? 1 : 50))));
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
    getMode,
    isAdminEmail,
    resolveUserContext,
    setAdminOverride,
    ensurePersonalReferralCode,
    previewInviteCode,
    redeemInviteCode,
    listUserRedemptions,
    generateAdminInvites,
    listAdminInvites,
    toggleAdminInvite
  };
}

module.exports = {
  TIER_LIMITS,
  makeUnrestrictedLimits,
  resolveMembershipMode,
  isMembershipActiveForUser,
  normalizeInviteCode,
  describeCodeBenefit,
  createMembershipService
};
