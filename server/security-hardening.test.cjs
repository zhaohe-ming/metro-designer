'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

const { buildPgSslConfig } = require('./lib/pgSsl');
const ai = require('./lib/ai');
const { createStorage } = require('./lib/storage');
const registerAuthRoutes = require('./routes/auth');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'metro-sec-test-'));
}

test('buildPgSslConfig verifies server certificate by default and honors overrides', () => {
  assert.deepEqual(buildPgSslConfig('', {}), { rejectUnauthorized: true });
  assert.equal(buildPgSslConfig('', { DB_SSL: 'false' }), false);
  assert.deepEqual(
    buildPgSslConfig('', { DB_SSL_REJECT_UNAUTHORIZED: 'false' }),
    { rejectUnauthorized: false }
  );

  const pemInline = '-----BEGIN CERTIFICATE-----\\nABC\\n-----END CERTIFICATE-----';
  assert.deepEqual(
    buildPgSslConfig('NEW', { NEW_DB_SSL_CA: pemInline }),
    {
      rejectUnauthorized: true,
      ca: '-----BEGIN CERTIFICATE-----\nABC\n-----END CERTIFICATE-----'
    }
  );
  assert.equal(buildPgSslConfig('OLD', { OLD_DB_SSL: 'false' }), false);
});

test('AI custom endpoint blocks DNS resolution to loopback/private/metadata IPs without calling fetch', async () => {
  const forbiddenIps = ['127.0.0.1', '169.254.169.254', '10.0.0.8', '::1', 'fc00::1', '::ffff:127.0.0.1'];

  for (const ip of forbiddenIps) {
    let fetchCalled = false;
    const res = await ai.chatCompletion({
      messages: [{ role: 'user', content: 'ping' }],
      customConfig: {
        apiKey: 'sk-custom-valid-key-123456',
        baseUrl: 'https://evil-rebind.example.com/v1',
        model: 'gpt-4o-mini'
      },
      lookupImpl: async () => [{ address: ip, family: ip.includes(':') ? 6 : 4 }],
      fetchImpl: async () => {
        fetchCalled = true;
        throw new Error('fetch should not be called');
      }
    });
    assert.equal(fetchCalled, false, `fetch should not run for resolved IP ${ip}`);
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'forbidden_resolved_ip');
  }

  // Mixed public + private A records must also be rejected
  let streamFetchCalled = false;
  const streamRes = await ai.chatCompletionStream({
    messages: [{ role: 'user', content: 'ping' }],
    customConfig: {
      apiKey: 'sk-custom-valid-key-123456',
      baseUrl: 'https://mixed-dns.example.com/v1',
      model: 'gpt-4o-mini'
    },
    lookupImpl: async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '192.168.1.10', family: 4 }
    ],
    fetchImpl: async () => {
      streamFetchCalled = true;
      throw new Error('fetch should not be called');
    }
  });
  assert.equal(streamFetchCalled, false);
  assert.equal(streamRes.ok, false);
  assert.equal(streamRes.reason, 'forbidden_resolved_ip');
});

test('AI custom endpoint blocks 3xx redirects in both chatCompletion and chatCompletionStream', async () => {
  const seenRedirectModes = [];
  const lookupPublic = async () => [{ address: '93.184.216.34', family: 4 }];
  const mockRedirectFetch = async (_url, init) => {
    seenRedirectModes.push(init.redirect);
    return {
      status: 302,
      ok: false,
      headers: new Map([['location', 'http://169.254.169.254/latest/meta-data/']]),
      text: async () => ''
    };
  };

  const res = await ai.chatCompletion({
    messages: [{ role: 'user', content: 'ping' }],
    customConfig: {
      apiKey: 'sk-custom-valid-key-123456',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini'
    },
    lookupImpl: lookupPublic,
    fetchImpl: mockRedirectFetch
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'redirect_blocked');

  const streamRes = await ai.chatCompletionStream({
    messages: [{ role: 'user', content: 'ping' }],
    customConfig: {
      apiKey: 'sk-custom-valid-key-123456',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini'
    },
    lookupImpl: lookupPublic,
    fetchImpl: mockRedirectFetch
  });
  assert.equal(streamRes.ok, false);
  assert.equal(streamRes.reason, 'redirect_blocked');
  assert.deepEqual(seenRedirectModes, ['manual', 'manual']);
});

test('Password change requires currentPassword and rotates tokenVersion; password reset revokes prior sessions', async () => {
  const dir = makeTempDir();
  const dbPath = path.join(dir, 'db.json');
  const JWT_SECRET = 'test-secret-for-revocation-unit-test';
  const { storage, readJsonDb, toIsoDate, hashToken, normalizePhone, sanitizeUser } = createStorage({
    pgPool: null,
    dataDir: dir,
    dbPath,
    violationKeepMs: 60_000
  });

  const tokenVersionCache = new Map();
  const invalidateTokenVersionCache = (userId) => tokenVersionCache.delete(String(userId));
  const signLoginToken = (userId, tokenVersion = 1) =>
    jwt.sign({ userId, purpose: 'login', tv: Number(tokenVersion) || 1 }, JWT_SECRET, { expiresIn: '30d' });
  const signUpgradeToken = (userId) =>
    jwt.sign({ userId, purpose: 'upgrade' }, JWT_SECRET, { expiresIn: '15m' });

  async function auth(req, res, next) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!token) return res.status(401).json({ message: '未登录' });
    const payload = jwt.verify(token, JWT_SECRET);
    const user = await storage.findUserById(payload.userId);
    const currentTv = user?.tokenVersion || 1;
    const tokenTv = Number(payload.tv) || 1;
    if (!user || tokenTv !== currentTv) {
      return res.status(401).json({ code: 'SESSION_REVOKED', message: '登录会话已失效' });
    }
    req.userId = payload.userId;
    return next();
  }

  const routes = new Map();
  const app = {
    get(routePath, ...handlers) { routes.set(`GET ${routePath}`, handlers); },
    post(routePath, ...handlers) { routes.set(`POST ${routePath}`, handlers); },
    put(routePath, ...handlers) { routes.set(`PUT ${routePath}`, handlers); }
  };
  const noopMiddleware = (_req, _res, next) => next();

  registerAuthRoutes(app, {
    storage,
    pgPool: null,
    ensurePgSchema: async () => {},
    readJsonDb,
    toIsoDate,
    hashToken,
    normalizePhone,
    sanitizeUser,
    auth,
    authUpgrade: noopMiddleware,
    authLimiter: noopMiddleware,
    pollLimiter: noopMiddleware,
    meLimiter: noopMiddleware,
    asyncHandler: (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next),
    escalateViolation: async () => {},
    clientKey: () => '127.0.0.1',
    validateEmail: (v) => ({ ok: true, value: String(v || '').trim().toLowerCase() }),
    validatePassword: (v) => (String(v || '').length >= 6 ? { ok: true, value: String(v) } : { ok: false, message: '短' }),
    validateUsername: (v) => ({ ok: true, value: String(v || '').trim() }),
    signLoginToken,
    signUpgradeToken,
    invalidateTokenVersionCache,
    EMAIL_TOKEN_TTL_MS: 30 * 60 * 1000,
    MAX_AVATAR_LENGTH: 200_000,
    emailSendGuard: null,
    membership: null
  });

  async function invoke(method, routePath, { headers = {}, body = {} } = {}) {
    const handlers = routes.get(`${method} ${routePath}`);
    assert.ok(handlers, `route ${method} ${routePath} should exist`);
    let statusCode = 200;
    let jsonBody = null;
    const req = { headers, body };
    const res = {
      status(code) { statusCode = code; return this; },
      json(data) { jsonBody = data; return this; }
    };
    let idx = 0;
    async function runNext(err) {
      if (err) throw err;
      const fn = handlers[idx++];
      if (!fn) return;
      await fn(req, res, runNext);
    }
    await runNext();
    return { statusCode, body: jsonBody };
  }

  try {
    const initialHash = await bcrypt.hash('OldPass123', 10);
    const user = await storage.createUser({
      email: 'alice@example.com',
      username: 'Alice',
      passwordHash: initialHash,
      emailVerified: true
    });
    assert.equal(user.tokenVersion, 1);

    const tokenV1 = signLoginToken(user.id, 1);

    // 1. Valid v1 session works
    const me1 = await invoke('GET', '/api/me', { headers: { authorization: `Bearer ${tokenV1}` } });
    assert.equal(me1.statusCode, 200);
    assert.equal(me1.body.user.username, 'Alice');

    // 2. Password change without currentPassword is rejected
    const noCur = await invoke('PUT', '/api/me', {
      headers: { authorization: `Bearer ${tokenV1}` },
      body: { password: 'NewPass456' }
    });
    assert.equal(noCur.statusCode, 400);
    assert.equal(noCur.body.code, 'CURRENT_PASSWORD_REQUIRED');

    // 3. Password change with wrong currentPassword is rejected
    const badCur = await invoke('PUT', '/api/me', {
      headers: { authorization: `Bearer ${tokenV1}` },
      body: { currentPassword: 'WrongPassword', password: 'NewPass456' }
    });
    assert.equal(badCur.statusCode, 401);
    assert.equal(badCur.body.code, 'CURRENT_PASSWORD_INVALID');

    // 4. Password change with valid currentPassword succeeds and rotates session token
    const okChange = await invoke('PUT', '/api/me', {
      headers: { authorization: `Bearer ${tokenV1}` },
      body: { currentPassword: 'OldPass123', password: 'NewPass456' }
    });
    assert.equal(okChange.statusCode, 200);
    assert.ok(okChange.body.token, 'rotated token should be returned');
    const tokenV2 = okChange.body.token;
    assert.equal(jwt.decode(tokenV2).tv, 2);

    // 5. Old device tokenV1 is now revoked (even against GET /api/me renewal endpoint)
    const oldMe = await invoke('GET', '/api/me', { headers: { authorization: `Bearer ${tokenV1}` } });
    assert.equal(oldMe.statusCode, 401);
    assert.equal(oldMe.body.code, 'SESSION_REVOKED');

    // 6. Rotated tokenV2 works
    const newMe = await invoke('GET', '/api/me', { headers: { authorization: `Bearer ${tokenV2}` } });
    assert.equal(newMe.statusCode, 200);

    // 7. Reset password via email token revokes tokenV2 and issues tokenV3
    const resetRaw = await storage.createEmailToken(user.id, 'reset', 60_000);
    const resetRes = await invoke('POST', '/api/auth/reset-password', {
      body: { token: resetRaw, password: 'ResetPass789' }
    });
    assert.equal(resetRes.statusCode, 200);
    const tokenV3 = resetRes.body.token;
    assert.equal(jwt.decode(tokenV3).tv, 3);

    const revokedV2 = await invoke('GET', '/api/me', { headers: { authorization: `Bearer ${tokenV2}` } });
    assert.equal(revokedV2.statusCode, 401);
    assert.equal(revokedV2.body.code, 'SESSION_REVOKED');

    const okV3 = await invoke('GET', '/api/me', { headers: { authorization: `Bearer ${tokenV3}` } });
    assert.equal(okV3.statusCode, 200);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
