const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  TIER_LIMITS,
  resolveMembershipMode,
  isMembershipActiveForUser,
  verifyOfflineLease,
  createMembershipService
} = require('./lib/membership');

function createMockEnv(modeOverride = 'admin_only') {
  const db = {
    users: [
      { id: 'u_admin', email: '3855166698@qq.com', username: '站长', emailVerified: true },
      { id: 'u_user1', email: 'fan@example.test', username: '画师A', emailVerified: true },
      { id: 'u_user2', email: 'fan2@example.test', username: '画师B', emailVerified: true }
    ],
    maps: [],
    user_entitlements: {},
    invite_codes: [],
    invite_redemptions: []
  };
  const storage = {
    async findUserById(id) {
      return db.users.find(u => u.id === String(id)) || null;
    },
    async listMaps(userId) {
      return db.maps.filter(m => m.userId === String(userId));
    }
  };
  const service = createMembershipService({
    pgPool: null,
    readJsonDb: () => db,
    writeJsonDb: () => {},
    storage,
    galleryAdmins: new Set(['3855166698@qq.com']),
    modeOverride
  });
  return { db, storage, service };
}

test('MEMBERSHIP_MODE defaults to admin_only and hides enforcement from regular users', async () => {
  assert.equal(resolveMembershipMode(undefined), 'admin_only');
  assert.equal(resolveMembershipMode('off'), 'off');
  assert.equal(resolveMembershipMode('live'), 'live');
  assert.equal(isMembershipActiveForUser('admin_only', true), true);
  assert.equal(isMembershipActiveForUser('admin_only', false), false);
  assert.equal(isMembershipActiveForUser('off', true), false);
  assert.equal(isMembershipActiveForUser('live', false), true);

  const { service } = createMockEnv('admin_only');
  const adminCtx = await service.resolveUserContext('u_admin');
  assert.equal(adminCtx.active, true);
  assert.equal(adminCtx.isAdmin, true);
  assert.equal(adminCtx.effectiveTier, 'free');
  assert.equal(adminCtx.limits.maxCloudMaps, TIER_LIMITS.free.maxCloudMaps);
  assert.equal(adminCtx.limits.allowSvgExport, false);

  const regularCtx = await service.resolveUserContext('u_user1');
  assert.equal(regularCtx.active, false);
  assert.equal(regularCtx.isAdmin, false);
  assert.equal(regularCtx.limits.maxCloudMaps, null);
  assert.equal(regularCtx.limits.allowSvgExport, true);
  assert.equal(regularCtx.limits.exportWatermark, false);
});

test('admin can switch simulated tiers and non-admin is rejected with 403', async () => {
  const { service } = createMockEnv('admin_only');
  await assert.rejects(() => service.setAdminOverride('u_user1', 'pro'), (err) => err.status === 403);

  const proCtx = await service.setAdminOverride('u_admin', 'pro');
  assert.equal(proCtx.effectiveTier, 'pro');
  assert.equal(proCtx.adminOverrideTier, 'pro');
  assert.equal(proCtx.limits.maxCloudMaps, 50);
  assert.equal(proCtx.limits.allowSvgExport, true);
  assert.equal(proCtx.limits.aiDailyEditLimit, 30);

  const foundingCtx = await service.setAdminOverride('u_admin', 'founding');
  assert.equal(foundingCtx.effectiveTier, 'founding');
  assert.equal(foundingCtx.limits.maxCloudMaps, 100);
  assert.equal(foundingCtx.limits.aiDailyEditLimit, 15);

  const resetCtx = await service.setAdminOverride('u_admin', null);
  assert.equal(resetCtx.effectiveTier, 'free');
  assert.equal(resetCtx.adminOverrideTier, null);
});

test('invite code generation, preview, atomic redemption, stacking, referral bonus, and disable toggle', async () => {
  const { service } = createMockEnv('live');
  const [singleCode] = await service.generateAdminInvites('u_admin', {
    kind: 'single',
    grantTier: 'pro',
    grantDays: 30,
    maxUses: 1,
    batchTag: 'beta-test'
  });
  assert.match(singleCode.code, /^TC-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

  const preview = await service.previewInviteCode(singleCode.code);
  assert.equal(preview.valid, true);
  assert.equal(preview.grantDays, 30);

  // Redeem once -> upgrades user1 to Pro for 30 days
  const red1 = await service.redeemInviteCode('u_user1', singleCode.code);
  assert.equal(red1.grantedTier, 'pro');
  assert.ok(red1.newExpiresAt);
  const ctx1 = await service.resolveUserContext('u_user1');
  assert.equal(ctx1.realTier, 'pro');
  assert.equal(ctx1.limits.allowSvgExport, true);

  // Exhausted single-use code cannot be redeemed by user2
  await assert.rejects(() => service.redeemInviteCode('u_user2', singleCode.code), /已领完|已用完/);

  // Referral code: user1 invites user2 -> user2 gets +14d Pro and user1 gets +15d bonus
  const ref = await service.ensurePersonalReferralCode('u_user1');
  assert.match(ref.code, /^INV-[A-Z0-9]{6}$/);
  await assert.rejects(() => service.redeemInviteCode('u_user1', ref.code), /自己/);

  const beforeExp = Date.parse(ctx1.expiresAt);
  await service.redeemInviteCode('u_user2', ref.code);
  const ctx2 = await service.resolveUserContext('u_user2');
  assert.equal(ctx2.realTier, 'pro');
  const ctx1After = await service.resolveUserContext('u_user1');
  assert.ok(Date.parse(ctx1After.expiresAt) - beforeExp >= 14.9 * 86400_000);

  // Founding code permanently upgrades user2 and assigns foundingNumber = 1
  const [foundingCode] = await service.generateAdminInvites('u_admin', {
    kind: 'campaign',
    customCode: 'FOUNDING2026',
    grantTier: 'founding',
    maxUses: 2
  });
  await service.redeemInviteCode('u_user2', foundingCode.code);
  const ctx2Founding = await service.resolveUserContext('u_user2');
  assert.equal(ctx2Founding.realTier, 'founding');
  assert.equal(ctx2Founding.foundingNumber, 1);
  assert.equal(ctx2Founding.expiresAt, null);

  // Disabled code is rejected
  await service.toggleAdminInvite(foundingCode.code, true);
  const previewDisabled = await service.previewInviteCode(foundingCode.code);
  assert.equal(previewDisabled.valid, false);
  await assert.rejects(() => service.redeemInviteCode('u_user1', foundingCode.code), /已停用/);
});

test('strict beta_free vs beta_founding rules, expired-Pro upgrade, and EARLY_BIRD_END_AT deadline + 7d grace window', async () => {
  const deadlineIso = '2027-02-01T00:00:00.000Z';
  const db = {
    users: [
      { id: 'u_admin', email: '3855166698@qq.com', username: '站长', emailVerified: true },
      { id: 'u_a', email: 'a@example.test', username: 'A', emailVerified: true },
      { id: 'u_b', email: 'b@example.test', username: 'B', emailVerified: true }
    ],
    maps: [],
    user_entitlements: {},
    invite_codes: [],
    invite_redemptions: []
  };
  const storage = {
    async findUserById(id) {
      return db.users.find(u => u.id === String(id)) || null;
    },
    async listMaps() {
      return [];
    }
  };
  const service = createMembershipService({
    pgPool: null,
    readJsonDb: () => db,
    writeJsonDb: () => {},
    storage,
    galleryAdmins: new Set(['3855166698@qq.com']),
    modeOverride: 'live',
    inviteGateModeOverride: 'required',
    earlyBirdEndAtOverride: deadlineIso
  });

  const beforeDeadline = Date.parse('2027-01-10T00:00:00.000Z');
  const policyBefore = service.getPublicRegistrationPolicy(beforeDeadline);
  assert.equal(policyBefore.phase, 'early_bird');
  assert.equal(policyBefore.inviteRequired, true);
  assert.equal(policyBefore.pricing.earlyBirdFoundingCny, 99);
  assert.equal(policyBefore.pricing.regularFoundingCny, 299);
  assert.equal(policyBefore.pricing.monthlyProCny, 19.9);
  assert.equal(policyBefore.pricing.yearlyProCny, 149);

  // Generate 2 free codes and 2 paid codes
  const [free1, free2] = await service.generateAdminInvites('u_admin', { kind: 'beta_free', count: 2, maxUses: 5 });
  const [paid1, paid2] = await service.generateAdminInvites('u_admin', { kind: 'beta_founding', count: 2, maxUses: 1 });
  assert.match(free1.code, /^FREE-/);
  assert.equal(free1.grantDays, 14);
  assert.match(paid1.code, /^PAID-/);
  assert.equal(paid1.grantTier, 'founding');

  // User A redeems free1 -> gets 14d Pro; cannot stack a second beta_free code!
  await service.redeemInviteCode('u_a', free1.code, { nowMs: beforeDeadline });
  const ctxAPro = await service.resolveUserContext('u_a', beforeDeadline + 2 * 86400_000);
  assert.equal(ctxAPro.realTier, 'pro');
  await assert.rejects(
    () => service.redeemInviteCode('u_a', free2.code, { nowMs: beforeDeadline + 3 * 86400_000 }),
    /仅可核销一次/
  );

  // 16 days later (still before deadline), User A's 14d Pro has expired back to Free -> upgrades permanently via paid1!
  const afterTrialBeforeDeadline = beforeDeadline + 16 * 86400_000;
  const ctxAExpired = await service.resolveUserContext('u_a', afterTrialBeforeDeadline);
  assert.equal(ctxAExpired.realTier, 'free');
  await service.redeemInviteCode('u_a', paid1.code, { nowMs: afterTrialBeforeDeadline });
  const ctxAFounding = await service.resolveUserContext('u_a', afterTrialBeforeDeadline);
  assert.equal(ctxAFounding.realTier, 'founding');
  assert.equal(ctxAFounding.foundingNumber, 1);

  // 2 days AFTER deadline (inside 7-day grace window):
  // - Registration invite wall lifts automatically
  // - beta_free codes are rejected
  // - Already-issued beta_founding paid code STILL redeems cleanly
  const inGrace = Date.parse(deadlineIso) + 2 * 86400_000;
  const policyAfter = service.getPublicRegistrationPolicy(inGrace);
  assert.equal(policyAfter.phase, 'public_launch');
  assert.equal(policyAfter.inviteRequired, false);
  assert.equal(policyAfter.graceActive, true);
  await assert.rejects(() => service.redeemInviteCode('u_b', free2.code, { nowMs: inGrace }), /失效/);
  await service.redeemInviteCode('u_b', paid2.code, { nowMs: inGrace });
  const ctxBFounding = await service.resolveUserContext('u_b', inGrace);
  assert.equal(ctxBFounding.realTier, 'founding');

  // 8 days AFTER deadline (past 7-day grace window): beta_founding also expires
  const afterGrace = Date.parse(deadlineIso) + 8 * 86400_000;
  const [paid3] = await service.generateAdminInvites('u_admin', { kind: 'beta_founding', count: 1, maxUses: 1 });
  await assert.rejects(() => service.redeemInviteCode('u_admin', paid3.code, { nowMs: afterGrace }), /宽限期已结束/);

  // Admin can simulate public_launch vs early_bird phase independently
  const simLaunch = await service.setAdminOverride('u_admin', { phase: 'public_launch' });
  assert.equal(simLaunch.phase, 'public_launch');
  assert.equal(simLaunch.earlyBirdActive, false);
  const simEarly = await service.setAdminOverride('u_admin', { phase: 'early_bird' });
  assert.equal(simEarly.phase, 'early_bird');
  assert.equal(simEarly.earlyBirdActive, true);
});

test('consumePendingInviteOnVerify retains pendingInviteCode on failure and allows clean retry without losing paid code', async () => {
  const { service } = createMockEnv('live');
  const [paid] = await service.generateAdminInvites('u_admin', {
    kind: 'beta_founding',
    count: 1,
    maxUses: 1
  });
  await service.setPendingInviteCode('u_user1', paid.code);

  // Temporarily disable code so auto-redemption during email verify fails
  await service.toggleAdminInvite(paid.code, true);
  const failedOutcome = await service.consumePendingInviteOnVerify('u_user1');
  assert.equal(failedOutcome.status, 'failed');
  assert.equal(failedOutcome.code, paid.code);
  assert.match(failedOutcome.message, /停用/);

  // pendingInviteCode MUST still be preserved in entitlement & peekPendingInviteStatus
  const ctxAfterFail = await service.resolveUserContext('u_user1');
  assert.equal(ctxAfterFail.pendingInviteCode, paid.code);
  assert.equal(ctxAfterFail.realTier, 'free');
  const peeked = await service.peekPendingInviteStatus('u_user1');
  assert.equal(peeked.status, 'failed');
  assert.equal(peeked.code, paid.code);

  // Re-enable code and retry -> succeeds and clears pendingInviteCode
  await service.toggleAdminInvite(paid.code, false);
  const retryOutcome = await service.consumePendingInviteOnVerify('u_user1');
  assert.equal(retryOutcome.status, 'redeemed');
  assert.equal(retryOutcome.grantedTier, 'founding');
  const ctxAfterRetry = await service.resolveUserContext('u_user1');
  assert.equal(ctxAfterRetry.realTier, 'founding');
  assert.equal(ctxAfterRetry.pendingInviteCode, null);
});

test('offline entitlement lease signing respects admin_only vs live mode, caps pro duration, and detects tampering/clock rollback', async () => {
  const nowMs = Date.parse('2026-12-06T05:00:00.000Z');
  const { service: adminOnlySvc } = createMockEnv('admin_only');
  assert.equal(adminOnlySvc.getPublicRegistrationPolicy(nowMs).membershipMode, 'admin_only');

  // Regular user in admin_only mode gets no lease
  const regularCtx = await adminOnlySvc.resolveUserContext('u_user1', nowMs);
  assert.equal(adminOnlySvc.issueOfflineLeaseForContext(regularCtx, nowMs), null);

  // Admin in admin_only mode: Free -> no lease; simulated Pro -> valid 14d Ed25519 lease
  const adminFreeCtx = await adminOnlySvc.resolveUserContext('u_admin', nowMs);
  assert.equal(adminOnlySvc.issueOfflineLeaseForContext(adminFreeCtx, nowMs), null);

  const adminProCtx = await adminOnlySvc.setAdminOverride('u_admin', 'pro');
  const adminProLease = adminOnlySvc.issueOfflineLeaseForContext(adminProCtx, nowMs);
  assert.ok(adminProLease);
  assert.equal(adminProLease.alg, 'Ed25519');
  assert.equal(adminProLease.payload.tier, 'pro');
  assert.equal(adminProLease.payload.mode, 'admin_only');
  assert.equal(adminProLease.payload.isAdmin, true);
  assert.equal(
    verifyOfflineLease(adminProLease, { publicKeyPem: adminOnlySvc.getOfflineLeasePublicKey(), nowMs }).valid,
    true
  );

  // Live mode: short 5-day Pro caps lease at 5 days (never exceeds membership expiry)
  const { service: liveSvc } = createMockEnv('live');
  assert.equal(liveSvc.getPublicRegistrationPolicy(nowMs).membershipMode, 'live');
  const [shortCode] = await liveSvc.generateAdminInvites('u_admin', {
    kind: 'single',
    grantTier: 'pro',
    grantDays: 5,
    maxUses: 1
  });
  await liveSvc.redeemInviteCode('u_user1', shortCode.code, { nowMs });
  const proCtx = await liveSvc.resolveUserContext('u_user1', nowMs);
  const proLease = liveSvc.issueOfflineLeaseForContext(proCtx, nowMs);
  assert.ok(proLease);
  assert.equal(proLease.payload.leaseExpiresAt, proCtx.expiresAt);

  // Founding gets 30-day renewable lease
  const [paidCode] = await liveSvc.generateAdminInvites('u_admin', { kind: 'beta_founding', count: 1, maxUses: 1 });
  await liveSvc.redeemInviteCode('u_user2', paidCode.code, { nowMs });
  const foundingCtx = await liveSvc.resolveUserContext('u_user2', nowMs);
  const foundingLease = liveSvc.issueOfflineLeaseForContext(foundingCtx, nowMs);
  assert.ok(foundingLease);
  assert.equal(foundingLease.payload.tier, 'founding');
  assert.equal(Date.parse(foundingLease.payload.leaseExpiresAt) - nowMs, 30 * 86400_000);

  // Tampered payload MUST fail signature check
  const tampered = {
    ...proLease,
    payload: { ...proLease.payload, tier: 'founding', membershipExpiresAt: null }
  };
  assert.equal(
    verifyOfflineLease(tampered, { publicKeyPem: liveSvc.getOfflineLeasePublicKey(), nowMs }).reason,
    'invalid_signature'
  );

  // Expired lease MUST fail
  const afterExpiry = Date.parse(proLease.payload.leaseExpiresAt) + 1000;
  assert.equal(
    verifyOfflineLease(proLease, { publicKeyPem: liveSvc.getOfflineLeasePublicKey(), nowMs: afterExpiry }).reason,
    'expired'
  );

  // Clock rollback MUST fail
  assert.equal(
    verifyOfflineLease(proLease, {
      publicKeyPem: liveSvc.getOfflineLeasePublicKey(),
      nowMs: nowMs + 60_000,
      maxSeenMs: nowMs + 2 * 86400_000
    }).reason,
    'clock_rollback'
  );
});
