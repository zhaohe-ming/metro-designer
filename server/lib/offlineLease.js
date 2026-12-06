const crypto = require('crypto');

const LEASE_VERSION = 1;
const PRO_LEASE_DAYS = 14;
const FOUNDING_LEASE_DAYS = 30;
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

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

function createEd25519KeyPair({ privateKeyPem, secretSeed } = {}) {
  let privateKey;
  const trimmedPem = String(privateKeyPem || '').trim();
  if (trimmedPem) {
    privateKey = crypto.createPrivateKey(trimmedPem);
  } else {
    const seedMaterial = String(secretSeed || 'transitcanvas-dev-offline-lease-seed');
    const seed32 = crypto
      .createHash('sha256')
      .update(`transitcanvas:offline-lease:ed25519:v1:${seedMaterial}`, 'utf8')
      .digest();
    const pkcs8Der = Buffer.concat([ED25519_PKCS8_PREFIX, seed32]);
    privateKey = crypto.createPrivateKey({ key: pkcs8Der, format: 'der', type: 'pkcs8' });
  }
  const publicKey = crypto.createPublicKey(privateKey);
  const publicKeyPem = publicKey.export({ format: 'pem', type: 'spki' }).toString('utf8');
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  const kid = crypto.createHash('sha256').update(spkiDer).digest('hex').slice(0, 16);
  return { privateKey, publicKey, publicKeyPem, kid };
}

function createOfflineLeaseSigner(options = {}) {
  const { privateKey, publicKeyPem, kid } = createEd25519KeyPair(options);

  function issueLease({
    userId,
    tier,
    mode,
    isAdmin = false,
    foundingNumber = null,
    source = 'invite',
    membershipExpiresAt = null,
    limits,
    nowMs = Date.now()
  }) {
    if (!userId || (tier !== 'pro' && tier !== 'founding')) return null;

    const maxDays = tier === 'founding' ? FOUNDING_LEASE_DAYS : PRO_LEASE_DAYS;
    let leaseExpMs = nowMs + maxDays * 86400_000;

    let normalizedMembershipExp = null;
    if (tier === 'pro' && membershipExpiresAt) {
      const parsed = Date.parse(membershipExpiresAt);
      if (!Number.isFinite(parsed) || parsed <= nowMs) return null;
      normalizedMembershipExp = new Date(parsed).toISOString();
      leaseExpMs = Math.min(leaseExpMs, parsed);
    }

    const payload = {
      v: LEASE_VERSION,
      userId: String(userId),
      tier,
      mode: mode === 'live' || mode === 'off' ? mode : 'admin_only',
      isAdmin: Boolean(isAdmin),
      foundingNumber: foundingNumber ?? null,
      source: String(source || 'invite'),
      membershipExpiresAt: normalizedMembershipExp,
      issuedAt: new Date(nowMs).toISOString(),
      leaseExpiresAt: new Date(leaseExpMs).toISOString(),
      limits: limits && typeof limits === 'object' ? { ...limits } : null
    };

    const canonical = canonicalJson(payload);
    const signature = crypto.sign(null, Buffer.from(canonical, 'utf8'), privateKey).toString('base64url');
    return {
      v: LEASE_VERSION,
      alg: 'Ed25519',
      kid,
      payload,
      signature,
      publicKeyPem
    };
  }

  return {
    kid,
    publicKeyPem,
    issueLease
  };
}

function verifyOfflineLease(lease, { publicKeyPem, nowMs = Date.now(), maxSeenMs = 0 } = {}) {
  if (!lease || typeof lease !== 'object') {
    return { valid: false, reason: 'missing' };
  }
  if (lease.v !== LEASE_VERSION || lease.alg !== 'Ed25519' || typeof lease.signature !== 'string' || !lease.payload) {
    return { valid: false, reason: 'malformed' };
  }
  const keyPem = String(publicKeyPem || lease.publicKeyPem || '').trim();
  if (!keyPem) {
    return { valid: false, reason: 'missing_key' };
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

  let verified = false;
  try {
    const pubKey = crypto.createPublicKey(keyPem);
    const canonical = canonicalJson(payload);
    verified = crypto.verify(
      null,
      Buffer.from(canonical, 'utf8'),
      pubKey,
      Buffer.from(lease.signature, 'base64url')
    );
  } catch {
    return { valid: false, reason: 'invalid_signature' };
  }
  if (!verified) {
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

module.exports = {
  LEASE_VERSION,
  PRO_LEASE_DAYS,
  FOUNDING_LEASE_DAYS,
  CLOCK_SKEW_TOLERANCE_MS,
  canonicalJson,
  createOfflineLeaseSigner,
  verifyOfflineLease
};
