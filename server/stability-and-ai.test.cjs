const { test } = require('node:test');
const assert = require('node:assert/strict');
const ai = require('./lib/ai');

test('resolveAiEndpointConfig normalizes valid HTTPS providers and rejects SSRF / private / HTTP targets', () => {
  // Auto-adds /v1 for OpenAI / SiliconFlow / Moonshot root domains & strips /chat/completions
  const sf = ai.resolveAiEndpointConfig({
    apiKey: 'sk-test1234567890',
    baseUrl: 'https://api.siliconflow.cn',
    model: 'deepseek-ai/DeepSeek-V3'
  });
  assert.equal(sf.ok, true);
  assert.equal(sf.baseUrl, 'https://api.siliconflow.cn/v1');
  assert.equal(sf.model, 'deepseek-ai/DeepSeek-V3');

  const stripped = ai.resolveAiEndpointConfig({
    apiKey: 'sk-test1234567890',
    baseUrl: 'https://api.deepseek.com/chat/completions/',
    model: 'deepseek-chat'
  });
  assert.equal(stripped.ok, true);
  assert.equal(stripped.baseUrl, 'https://api.deepseek.com');

  // Rejects HTTP, localhost, loopback, private LAN, and cloud metadata IPs
  for (const badUrl of [
    'http://api.deepseek.com',
    'https://localhost:8080/v1',
    'https://127.0.0.1/v1',
    'https://169.254.169.254/latest/meta-data',
    'https://192.168.1.10/v1',
    'https://10.0.0.5/v1',
    'https://[::1]:11434/v1'
  ]) {
    const res = ai.resolveAiEndpointConfig({ apiKey: 'sk-test1234567890', baseUrl: badUrl });
    assert.equal(res.ok, false, `Expected ${badUrl} to be rejected`);
  }
});

test('chatCompletion passes custom apiKey/baseUrl/model without leaking key on upstream error', async () => {
  let seenUrl = '';
  let seenAuth = '';
  const okRes = await ai.chatCompletion({
    messages: [{ role: 'user', content: 'hi' }],
    customConfig: {
      apiKey: 'sk-secret-user-key-999',
      baseUrl: 'https://api.moonshot.cn',
      model: 'moonshot-v1-8k'
    },
    fetchImpl: async (url, init) => {
      seenUrl = url;
      seenAuth = init.headers.Authorization;
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: 'OK' } }] })
      };
    }
  });
  assert.equal(okRes.ok, true);
  assert.equal(seenUrl, 'https://api.moonshot.cn/v1/chat/completions');
  assert.equal(seenAuth, 'Bearer sk-secret-user-key-999');

  const errRes = await ai.chatCompletion({
    messages: [{ role: 'user', content: 'hi' }],
    customConfig: {
      apiKey: 'sk-secret-user-key-999',
      baseUrl: 'https://api.deepseek.com'
    },
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      text: async () => 'Invalid key sk-secret-user-key-999'
    })
  });
  assert.equal(errRes.ok, false);
  assert.ok(!JSON.stringify(errRes).includes('sk-secret-user-key-999'));
});

test('email strict delivery does not silently pretend ok in production when Resend fails', async () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  delete require.cache[require.resolve('./lib/email')];
  const prodEmail = require('./lib/email');
  try {
    assert.equal(prodEmail.isStrictEmailDelivery(), true);
    const res = await prodEmail.sendVerificationEmail(
      { to: 'user@example.com', username: 'Tester', token: 'tok123' },
      async () => ({ ok: false, status: 429, text: async () => 'daily quota exceeded' })
    );
    assert.equal(res.ok, false);
  } finally {
    process.env.NODE_ENV = prevEnv;
    delete require.cache[require.resolve('./lib/email')];
  }
});

test('server normalizeMapSettings preserves light-city features and hideWaypoints', () => {
  const { normalizeMapSettings } = require('./lib/mapSettings');
  const norm = normalizeMapSettings({
    hideWaypoints: true,
    baseMap: {
      mode: 'light-city',
      lightCity: {
        archetype: 'confluence',
        seed: 777,
        opacity: 0.85,
        layerVisibility: { zones: true, water: true, roads: true, labels: false },
        features: [
          { id: 'r1', type: 'river', width: 80, points: [{ x: 10.14, y: 20.88 }, { x: 300, y: 400 }] },
          { id: 'l1', type: 'label', kind: 'district', x: 120, y: 150, text: '江北主城' }
        ]
      }
    }
  });
  assert.equal(norm.hideWaypoints, true);
  assert.equal(norm.baseMap.mode, 'light-city');
  assert.equal(norm.baseMap.lightCity.archetype, 'confluence');
  assert.equal(norm.baseMap.lightCity.layerVisibility.labels, false);
  assert.equal(norm.baseMap.lightCity.features.length, 2);
  assert.equal(norm.baseMap.lightCity.features[0].points[0].x, 10.1);
});

test('POST /api/ai/translate-stations translates batch JSON cleanly and enforces 40-station cap', async () => {
  const registerAiRoutes = require('./routes/ai');
  const handlers = {};
  const fakeApp = {
    get: () => {},
    post: (routePath, ...fns) => {
      handlers[routePath] = fns[fns.length - 1];
    }
  };
  let consumedCount = 0;
  const usageMap = new Map();
  registerAiRoutes(fakeApp, {
    asyncHandler: (fn) => fn,
    aiLimiter: (_req, _res, next) => next(),
    clientKey: () => '127.0.0.1',
    JWT_SECRET: 'test-secret',
    ai: {
      hasKey: () => true,
      chatCompletion: async () => ({
        ok: true,
        data: {
          choices: [
            {
              message: {
                content: '```json\n{"天府广场": "Tianfu Square", "成都东客站": "Chengdu East Railway Station"}\n```'
              }
            }
          ]
        }
      }),
      chatCompletionStream: async () => ({ ok: false })
    },
    aiUsageStore: {
      getUsed: async (kind, subject) => usageMap.get(`${kind}:${subject}`) || 0,
      increment: async (kind, subject) => {
        const key = `${kind}:${subject}`;
        const next = (usageMap.get(key) || 0) + 1;
        usageMap.set(key, next);
        if (subject === 'u1') consumedCount += 1;
        return next;
      }
    }
  });

  const handler = handlers['/api/ai/translate-stations'];
  assert.equal(typeof handler, 'function');

  const callRoute = async (body) => {
    const out = { status: 200, headers: {}, json: null };
    const req = { userId: 'u1', headers: {}, body };
    const res = {
      setHeader: (k, v) => {
        out.headers[k] = v;
      },
      status: (code) => {
        out.status = code;
        return res;
      },
      json: (payload) => {
        out.json = payload;
        return res;
      }
    };
    await handler(req, res);
    return out;
  };

  // Rejects empty list
  const emptyRes = await callRoute({ names: ['   '] });
  assert.equal(emptyRes.status, 400);

  // Rejects >40 unique names
  const tooMany = Array.from({ length: 41 }, (_, i) => `站${i + 1}`);
  const capRes = await callRoute({ names: tooMany });
  assert.equal(capRes.status, 400);

  // Valid batch strips markdown fences, deduplicates, and consumes 1 quota
  const okRes = await callRoute({ names: ['天府广场', '成都东客站', '天府广场'] });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.json.translatedCount, 2);
  assert.deepEqual(okRes.json.translations, {
    天府广场: 'Tianfu Square',
    成都东客站: 'Chengdu East Railway Station'
  });
  assert.equal(consumedCount, 1);
});
