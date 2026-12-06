const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const STORE_VERSION = 1;
const LEASE_VERSION = 1;
const VALID_MODES = new Set(['off', 'admin_only', 'live']);
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;
const MAX_SEEN_FLUSH_INTERVAL_MS = 60 * 1000;
const ENCRYPTED_PREFIX = 'dpapi:v1:';
const PLAIN_PREFIX = 'plain:v1:';

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

function verifyLeaseEnvelope(lease, { pinnedPublicKeyPem, storedPublicKeyPem, nowMs = Date.now(), maxSeenMs = 0 } = {}) {
  if (!lease || typeof lease !== 'object') {
    return { valid: false, reason: 'none' };
  }
  if (lease.v !== LEASE_VERSION || lease.alg !== 'Ed25519' || typeof lease.signature !== 'string' || !lease.payload) {
    return { valid: false, reason: 'malformed' };
  }
  const payload = lease.payload;
  if (
    payload.v !== LEASE_VERSION ||
    !payload.userId ||
    (payload.tier !== 'pro' && payload.tier !== 'founding') ||
    !payload.limits ||
    typeof payload.limits !== 'object'
  ) {
    return { valid: false, reason: 'invalid_payload' };
  }

  const keyPem = String(pinnedPublicKeyPem || storedPublicKeyPem || lease.publicKeyPem || '').trim();
  if (!keyPem) {
    return { valid: false, reason: 'missing_key' };
  }

  let signatureOk = false;
  try {
    const pubKey = crypto.createPublicKey(keyPem);
    const canonical = canonicalJson(payload);
    signatureOk = crypto.verify(
      null,
      Buffer.from(canonical, 'utf8'),
      pubKey,
      Buffer.from(lease.signature, 'base64url')
    );
  } catch {
    return { valid: false, reason: 'invalid_signature' };
  }
  if (!signatureOk) {
    return { valid: false, reason: 'invalid_signature' };
  }

  if (Number.isFinite(maxSeenMs) && maxSeenMs > 0 && nowMs + CLOCK_SKEW_TOLERANCE_MS < maxSeenMs) {
    return { valid: false, reason: 'clock_rollback' };
  }

  const issuedMs = Date.parse(payload.issuedAt);
  const leaseExpMs = Date.parse(payload.leaseExpiresAt);
  if (!Number.isFinite(issuedMs) || !Number.isFinite(leaseExpMs)) {
    return { valid: false, reason: 'invalid_dates' };
  }
  if (issuedMs > nowMs + CLOCK_SKEW_TOLERANCE_MS) {
    return { valid: false, reason: 'clock_rollback' };
  }
  if (leaseExpMs <= nowMs) {
    return { valid: false, reason: 'expired' };
  }
  if (payload.membershipExpiresAt) {
    const memberExpMs = Date.parse(payload.membershipExpiresAt);
    if (!Number.isFinite(memberExpMs) || memberExpMs <= nowMs) {
      return { valid: false, reason: 'expired' };
    }
  }

  return { valid: true, reason: 'ok', payload };
}

function atomicWriteFileSync(targetPath, data) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, data);
  try {
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      /* ignore cleanup error */
    }
    throw err;
  }
}

function createDesktopEntitlementStore({
  userDataDir,
  safeStorage = null,
  pinnedPublicKeyPem = '',
  defaultMode = 'admin_only'
} = {}) {
  const safeDefaultMode = VALID_MODES.has(defaultMode) ? defaultMode : 'admin_only';
  const filePath = path.join(userDataDir, 'entitlement-state.dat');

  function canEncrypt() {
    return Boolean(
      safeStorage &&
        typeof safeStorage.isEncryptionAvailable === 'function' &&
        safeStorage.isEncryptionAvailable() &&
        typeof safeStorage.encryptString === 'function' &&
        typeof safeStorage.decryptString === 'function'
    );
  }

  function makeEmptyState() {
    return {
      v: STORE_VERSION,
      mode: safeDefaultMode,
      maxSeenMs: 0,
      publicKeyPem: '',
      lease: null,
      adminOfflineFreeUserId: null
    };
  }

  function readRawState() {
    try {
      if (!fs.existsSync(filePath)) return makeEmptyState();
      const raw = fs.readFileSync(filePath, 'utf8');
      let jsonStr = '';
      if (raw.startsWith(ENCRYPTED_PREFIX)) {
        if (!canEncrypt()) return makeEmptyState();
        const cipherBuf = Buffer.from(raw.slice(ENCRYPTED_PREFIX.length), 'base64');
        jsonStr = safeStorage.decryptString(cipherBuf);
      } else if (raw.startsWith(PLAIN_PREFIX)) {
        jsonStr = raw.slice(PLAIN_PREFIX.length);
      } else {
        return makeEmptyState();
      }
      const parsed = JSON.parse(jsonStr);
      if (!parsed || typeof parsed !== 'object') return makeEmptyState();
      return {
        v: STORE_VERSION,
        mode: VALID_MODES.has(parsed.mode) ? parsed.mode : safeDefaultMode,
        maxSeenMs: Number.isFinite(Number(parsed.maxSeenMs)) ? Math.max(0, Number(parsed.maxSeenMs)) : 0,
        publicKeyPem: typeof parsed.publicKeyPem === 'string' ? parsed.publicKeyPem : '',
        lease: parsed.lease && typeof parsed.lease === 'object' ? parsed.lease : null,
        adminOfflineFreeUserId:
          typeof parsed.adminOfflineFreeUserId === 'string' && parsed.adminOfflineFreeUserId
            ? parsed.adminOfflineFreeUserId
            : null
      };
    } catch {
      return makeEmptyState();
    }
  }

  function writeRawState(state) {
    const serialized = JSON.stringify(state);
    const payload = canEncrypt()
      ? `${ENCRYPTED_PREFIX}${safeStorage.encryptString(serialized).toString('base64')}`
      : `${PLAIN_PREFIX}${serialized}`;
    atomicWriteFileSync(filePath, payload);
  }

  function getVerifiedState(nowMs = Date.now()) {
    const state = readRawState();
    const clockRolledBack = state.maxSeenMs > 0 && nowMs + CLOCK_SKEW_TOLERANCE_MS < state.maxSeenMs;
    if (!clockRolledBack && nowMs > state.maxSeenMs + MAX_SEEN_FLUSH_INTERVAL_MS) {
      state.maxSeenMs = nowMs;
      try {
        writeRawState(state);
      } catch {
        /* non-fatal */
      }
    }

    if (!state.lease) {
      return {
        mode: state.mode,
        lease: null,
        leaseStatus: clockRolledBack ? 'clock_rollback' : 'none',
        maxSeenMs: state.maxSeenMs,
        adminOfflineFreeUserId: state.adminOfflineFreeUserId
      };
    }

    const check = verifyLeaseEnvelope(state.lease, {
      pinnedPublicKeyPem,
      storedPublicKeyPem: state.publicKeyPem,
      nowMs,
      maxSeenMs: state.maxSeenMs
    });

    return {
      mode: state.mode,
      lease: check.valid ? state.lease : null,
      leaseStatus: check.valid ? 'valid' : check.reason,
      maxSeenMs: state.maxSeenMs,
      adminOfflineFreeUserId: state.adminOfflineFreeUserId
    };
  }

  function syncState(patch = {}, nowMs = Date.now()) {
    const prev = readRawState();
    const next = {
      ...prev,
      maxSeenMs: Math.max(prev.maxSeenMs || 0, nowMs)
    };

    if (VALID_MODES.has(patch.mode)) {
      next.mode = patch.mode;
    }

    if (patch.clearLease) {
      next.lease = null;
      next.adminOfflineFreeUserId = null;
    } else if (Object.prototype.hasOwnProperty.call(patch, 'lease')) {
      if (patch.lease) {
        const candidateKey = String(pinnedPublicKeyPem || patch.lease.publicKeyPem || prev.publicKeyPem || '').trim();
        const check = verifyLeaseEnvelope(patch.lease, {
          pinnedPublicKeyPem,
          storedPublicKeyPem: candidateKey,
          nowMs,
          maxSeenMs: next.maxSeenMs
        });
        if (check.valid) {
          next.lease = patch.lease;
          next.publicKeyPem = candidateKey;
          next.adminOfflineFreeUserId = null;
        } else {
          next.lease = null;
        }
      } else {
        next.lease = null;
      }
    }

    if (Object.prototype.hasOwnProperty.call(patch, 'adminOfflineFreeUserId')) {
      next.adminOfflineFreeUserId =
        typeof patch.adminOfflineFreeUserId === 'string' && patch.adminOfflineFreeUserId
          ? patch.adminOfflineFreeUserId
          : null;
    }

    writeRawState(next);
    return getVerifiedState(nowMs);
  }

  function clearLease(nowMs = Date.now()) {
    return syncState({ clearLease: true }, nowMs);
  }

  return {
    filePath,
    getVerifiedState,
    syncState,
    clearLease
  };
}

module.exports = {
  canonicalJson,
  verifyLeaseEnvelope,
  createDesktopEntitlementStore
};
