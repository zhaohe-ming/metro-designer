const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDesktopEntitlementStore } = require('./entitlementStore.cjs');
const { createOfflineLeaseSigner } = require('../server/lib/offlineLease');
const { TIER_LIMITS } = require('../server/lib/membership');

function createMockSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(`ENC:${Buffer.from(plain, 'utf8').toString('base64')}`, 'utf8'),
    decryptString: (buf) => {
      const text = buf.toString('utf8');
      if (!text.startsWith('ENC:')) throw new Error('corrupt');
      return Buffer.from(text.slice(4), 'base64').toString('utf8');
    }
  };
}

test('desktop entitlement store encrypts state with safeStorage, verifies Ed25519 leases, blocks clock rollback, and keeps mode on clearLease', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-entitlement-'));
  try {
    const signer = createOfflineLeaseSigner({ secretSeed: 'unit-test-secret' });
    const store = createDesktopEntitlementStore({
      userDataDir: dir,
      safeStorage: createMockSafeStorage(),
      pinnedPublicKeyPem: signer.publicKeyPem,
      defaultMode: 'admin_only'
    });

    const t0 = Date.parse('2026-12-06T06:00:00.000Z');
    // Fresh install defaults to admin_only with no lease
    const initial = store.getVerifiedState(t0);
    assert.equal(initial.mode, 'admin_only');
    assert.equal(initial.lease, null);
    assert.equal(initial.leaseStatus, 'none');

    // Sync valid Pro lease in live mode -> persisted encrypted on disk
    const proLease = signer.issueLease({
      userId: 'u_paid',
      tier: 'pro',
      mode: 'live',
      membershipExpiresAt: new Date(t0 + 20 * 86400_000).toISOString(),
      limits: TIER_LIMITS.pro,
      nowMs: t0
    });
    const synced = store.syncState({ mode: 'live', lease: proLease }, t0);
    assert.equal(synced.mode, 'live');
    assert.equal(synced.leaseStatus, 'valid');
    assert.equal(synced.lease.payload.userId, 'u_paid');
    assert.equal(synced.lease.payload.tier, 'pro');

    const rawOnDisk = fs.readFileSync(store.filePath, 'utf8');
    assert.ok(rawOnDisk.startsWith('dpapi:v1:'));
    assert.equal(rawOnDisk.includes('u_paid'), false);

    // Works offline 5 days later
    const t5 = t0 + 5 * 86400_000;
    const atDay5 = store.getVerifiedState(t5);
    assert.equal(atDay5.leaseStatus, 'valid');
    assert.equal(atDay5.lease.payload.tier, 'pro');

    // Rolling Windows system clock back to Day 1 triggers clock_rollback rejection
    const rolledBack = store.getVerifiedState(t0 + 1 * 86400_000);
    assert.equal(rolledBack.lease, null);
    assert.equal(rolledBack.leaseStatus, 'clock_rollback');

    // Past 14-day Pro lease window -> expired
    const atDay15 = store.getVerifiedState(t0 + 15 * 86400_000);
    assert.equal(atDay15.lease, null);
    assert.equal(atDay15.leaseStatus, 'expired');

    // Forged signature from a different key MUST be rejected during sync
    const attackerSigner = createOfflineLeaseSigner({ secretSeed: 'attacker-key' });
    const forged = attackerSigner.issueLease({
      userId: 'u_hacker',
      tier: 'founding',
      mode: 'live',
      limits: TIER_LIMITS.founding,
      nowMs: t5
    });
    const afterForge = store.syncState({ mode: 'live', lease: forged }, t5);
    assert.equal(afterForge.lease, null);
    assert.equal(afterForge.mode, 'live');

    // Re-sync valid lease, then clearLease on logout -> wipes lease while preserving mode=live & maxSeenMs
    store.syncState({ mode: 'live', lease: proLease }, t5);
    const afterLogout = store.clearLease(t5 + 1000);
    assert.equal(afterLogout.lease, null);
    assert.equal(afterLogout.mode, 'live');
    assert.ok(afterLogout.maxSeenMs >= t5);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
