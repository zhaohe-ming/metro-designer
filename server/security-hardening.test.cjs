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

test('PostgreSQL updateUser only updates provided fields and atomically increments token_version; consumeEmailToken is atomic', async () => {
  const queries = [];
  const row = {
    id: 'u_pg_1',
    phone: '',
    email: 'pg@example.com',
    email_verified: true,
    username: 'Initial',
    password_hash: 'hash_v1',
    avatar: '',
    token_version: 1,
    created_at: '2026-12-05T00:00:00.000Z',
    last_active_at: '2026-12-05T00:00:00.000Z'
  };
  let tokenUsed = false;

  const fakePgPool = {
    async query(sql, params = []) {
      queries.push({ sql: String(sql).trim(), params });
      if (/CREATE TABLE/i.test(sql)) return { rows: [], rowCount: 0 };
      if (/^UPDATE users/i.test(sql.trim())) {
        // Apply ONLY columns explicitly present in SET clause
        if (/username = \$(\d+)/.test(sql)) {
          row.username = params[Number(RegExp.$1) - 1];
        }
        if (/avatar = \$(\d+)/.test(sql)) {
          row.avatar = params[Number(RegExp.$1) - 1];
        }
        if (/password_hash = \$(\d+)/.test(sql)) {
          row.password_hash = params[Number(RegExp.$1) - 1];
        }
        if (/token_version = COALESCE\(token_version, 1\) \+ 1/i.test(sql)) {
          row.token_version += 1;
        }
        return { rows: [{ ...row }], rowCount: 1 };
      }
      if (/^UPDATE email_tokens/i.test(sql.trim())) {
        if (tokenUsed) return { rows: [], rowCount: 0 };
        tokenUsed = true;
        return { rows: [{ user_id: 'u_pg_1', type: 'reset' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
  };

  const { storage } = createStorage({
    pgPool: fakePgPool,
    dataDir: os.tmpdir(),
    dbPath: path.join(os.tmpdir(), 'unused-pg-sec.json'),
    violationKeepMs: 60_000
  });

  // 1) Password change atomically updates password_hash & bumps token_version
  const afterPwd = await storage.updateUser('u_pg_1', {
    passwordHash: 'hash_v2',
    bumpTokenVersion: true
  });
  assert.equal(afterPwd.passwordHash, 'hash_v2');
  assert.equal(afterPwd.tokenVersion, 2);

  // 2) Concurrent profile update ONLY touches username & avatar — NEVER reads or overwrites password_hash/token_version
  const afterProfile = await storage.updateUser('u_pg_1', {
    username: 'Renamed',
    avatar: 'data:image/png;base64,abc'
  });
  assert.equal(afterProfile.username, 'Renamed');
  assert.equal(afterProfile.passwordHash, 'hash_v2');
  assert.equal(afterProfile.tokenVersion, 2);

  const profileSql = queries.filter((q) => /^UPDATE users/i.test(q.sql))[1].sql;
  assert.doesNotMatch(profileSql, /password_hash/i);
  assert.doesNotMatch(profileSql, /token_version/i);
  assert.doesNotMatch(profileSql, /email_verified/i);
  assert.equal(queries.filter((q) => /^SELECT \* FROM users/i.test(q.sql)).length, 0);

  // 3) consumeEmailToken executes a single atomic UPDATE ... WHERE used_at IS NULL AND expires_at >= NOW()
  const firstConsume = await storage.consumeEmailToken('raw_reset_tok', 'reset');
  assert.deepEqual(firstConsume, { userId: 'u_pg_1', type: 'reset' });
  const secondConsume = await storage.consumeEmailToken('raw_reset_tok', 'reset');
  assert.equal(secondConsume, null);
  const consumeSql = queries.find((q) => /^UPDATE email_tokens/i.test(q.sql)).sql;
  assert.match(consumeSql, /used_at IS NULL/i);
  assert.match(consumeSql, /expires_at >= NOW\(\)/i);
});

test('AI custom endpoint pins outbound HTTPS connection to validated IP while preserving TLS SNI hostname (both non-stream & stream)', async () => {
  const { PassThrough } = require('node:stream');
  let lookupCalls = 0;
  const capturedOpts = [];

  const lookupImpl = async () => {
    lookupCalls += 1;
    return [{ address: '93.184.216.34', family: 4 }];
  };

  function makeMockHttpsRequest(statusCode, responsePayload) {
    return (opts, onRes) => {
      capturedOpts.push(opts);
      const reqStream = new PassThrough();
      reqStream.end = () => {
        const resStream = new PassThrough();
        resStream.statusCode = statusCode;
        resStream.headers = { 'content-type': 'application/json' };
        onRes(resStream);
        resStream.end(responsePayload);
      };
      return reqStream;
    };
  }

  // 1) Non-streaming chatCompletion without fetchImpl uses pinnedHttpsRequest
  const res = await ai.chatCompletion({
    messages: [{ role: 'user', content: 'hi' }],
    customConfig: {
      apiKey: 'sk-custom-valid-key-123456',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini'
    },
    lookupImpl,
    httpsRequestImpl: makeMockHttpsRequest(200, JSON.stringify({ choices: [{ message: { content: 'OK' } }] }))
  });
  assert.equal(res.ok, true);
  assert.equal(lookupCalls, 1);

  // 2) Streaming chatCompletionStream shares the same pinned outbound path
  let streamedText = '';
  const streamRes = await ai.chatCompletionStream({
    messages: [{ role: 'user', content: 'hi' }],
    customConfig: {
      apiKey: 'sk-custom-valid-key-123456',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini'
    },
    onDelta: (t) => { streamedText += t; },
    lookupImpl,
    httpsRequestImpl: makeMockHttpsRequest(
      200,
      'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\ndata: [DONE]\n\n'
    )
  });
  assert.equal(streamRes.ok, true);
  assert.equal(streamedText, 'Hello');
  assert.equal(lookupCalls, 2);

  // 3) Verify BOTH requests pinned lookup to 93.184.216.34 AND preserved SNI + cert verification
  assert.equal(capturedOpts.length, 2);
  for (const opt of capturedOpts) {
    assert.equal(opt.hostname, 'api.example.com');
    assert.equal(opt.servername, 'api.example.com');
    assert.equal(opt.rejectUnauthorized, true);
    assert.equal(typeof opt.lookup, 'function');

    // Verify scalar lookup callback returns pinned IP
    await new Promise((resolve, reject) => {
      opt.lookup('api.example.com', {}, (err, address, family) => {
        if (err) return reject(err);
        try {
          assert.equal(address, '93.184.216.34');
          assert.equal(family, 4);
          resolve();
        } catch (e) { reject(e); }
      });
    });

    // Verify { all: true } lookup callback (Node 20+ autoSelectFamily) returns pinned IP array
    await new Promise((resolve, reject) => {
      opt.lookup('api.example.com', { all: true }, (err, list) => {
        if (err) return reject(err);
        try {
          assert.deepEqual(list, [{ address: '93.184.216.34', family: 4 }]);
          resolve();
        } catch (e) { reject(e); }
      });
    });
  }

  // 4) 3xx redirect from pinned HTTPS request is blocked
  const redirRes = await ai.chatCompletion({
    messages: [{ role: 'user', content: 'hi' }],
    customConfig: {
      apiKey: 'sk-custom-valid-key-123456',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini'
    },
    lookupImpl,
    httpsRequestImpl: makeMockHttpsRequest(302, '')
  });
  assert.equal(redirRes.ok, false);
  assert.equal(redirRes.reason, 'redirect_blocked');
});

test('AI chatCompletion and chatCompletionStream enforce response byte limits and abort oversized payloads', async () => {
  const { PassThrough } = require('node:stream');
  const lookupPublic = async () => [{ address: '93.184.216.34', family: 4 }];
  const customConfig = {
    apiKey: 'sk-custom-valid-key-123456',
    baseUrl: 'https://api.example.com/v1',
    model: 'gpt-4o-mini'
  };

  // 1) Non-streaming pinnedHttpsRequest aborts when body exceeds maxResponseBytes
  let destroyedOnOversize = false;
  const oversizeHttps = (_opts, onRes) => {
    const reqStream = new PassThrough();
    reqStream.end = () => {
      const resStream = new PassThrough();
      resStream.statusCode = 200;
      resStream.headers = { 'content-type': 'application/json' };
      const origDestroy = resStream.destroy.bind(resStream);
      resStream.destroy = (...args) => {
        destroyedOnOversize = true;
        return origDestroy(...args);
      };
      onRes(resStream);
      resStream.write(JSON.stringify({ choices: [{ message: { content: 'A'.repeat(2048) } }] }));
      resStream.end();
    };
    return reqStream;
  };
  const nonStreamTooBig = await ai.chatCompletion({
    messages: [{ role: 'user', content: 'hi' }],
    customConfig,
    maxResponseBytes: 512,
    lookupImpl: lookupPublic,
    httpsRequestImpl: oversizeHttps
  });
  assert.equal(nonStreamTooBig.ok, false);
  assert.equal(nonStreamTooBig.reason, 'response_too_large');
  assert.equal(destroyedOnOversize, true);

  // 2) Streaming aborts when a single unterminated SSE line exceeds maxLineBytes (fetch Web stream)
  const makeStreamFetch = (chunks) => async () => {
    const enc = new TextEncoder();
    let idx = 0;
    const body = new ReadableStream({
      pull(controller) {
        if (idx >= chunks.length) {
          controller.close();
          return;
        }
        controller.enqueue(enc.encode(chunks[idx++]));
      }
    });
    return {
      ok: true,
      status: 200,
      headers: new Map([['content-type', 'text/event-stream']]),
      body
    };
  };

  const singleLineTooBig = await ai.chatCompletionStream({
    messages: [{ role: 'user', content: 'hi' }],
    customConfig,
    maxLineBytes: 128,
    maxStreamBytes: 4096,
    lookupImpl: lookupPublic,
    fetchImpl: makeStreamFetch(['data: ' + 'X'.repeat(300)]) // no newline!
  });
  assert.equal(singleLineTooBig.ok, false);
  assert.equal(singleLineTooBig.reason, 'response_too_large');

  // 3) Streaming aborts when cumulative SSE bytes exceed maxStreamBytes across valid small lines
  const smallLine = 'data: {"choices":[{"delta":{"content":"hello world"}}]}\n\n';
  const totalStreamTooBig = await ai.chatCompletionStream({
    messages: [{ role: 'user', content: 'hi' }],
    customConfig,
    maxLineBytes: 256,
    maxStreamBytes: 200,
    lookupImpl: lookupPublic,
    fetchImpl: makeStreamFetch([smallLine, smallLine, smallLine, smallLine, smallLine])
  });
  assert.equal(totalStreamTooBig.ok, false);
  assert.equal(totalStreamTooBig.reason, 'response_too_large');

  // 4) Streaming via pinnedHttpsRequest also aborts cleanly on oversized stream without ERR_INVALID_STATE
  let streamDestroyed = false;
  const oversizeStreamHttps = (_opts, onRes) => {
    const reqStream = new PassThrough();
    reqStream.end = () => {
      const resStream = new PassThrough();
      resStream.statusCode = 200;
      resStream.headers = { 'content-type': 'text/event-stream' };
      const origDestroy = resStream.destroy.bind(resStream);
      resStream.destroy = (...args) => {
        streamDestroyed = true;
        return origDestroy(...args);
      };
      onRes(resStream);
      resStream.write('data: ' + 'Y'.repeat(512));
      resStream.end();
    };
    return reqStream;
  };
  const pinnedStreamTooBig = await ai.chatCompletionStream({
    messages: [{ role: 'user', content: 'hi' }],
    customConfig,
    maxLineBytes: 128,
    maxStreamBytes: 4096,
    lookupImpl: lookupPublic,
    httpsRequestImpl: oversizeStreamHttps
  });
  assert.equal(pinnedStreamTooBig.ok, false);
  assert.equal(pinnedStreamTooBig.reason, 'response_too_large');
  assert.equal(streamDestroyed, true);
});
