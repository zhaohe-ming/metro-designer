const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  isDisposableEmail,
  validateMapSafetyLimits,
  createEmailSendGuard,
  createAiUsageStore
} = require('./lib/abuseGuard');

test('isDisposableEmail blocks throwaway domains and allows mainstream & academic mailboxes', () => {
  assert.equal(isDisposableEmail('bot@10minutemail.com'), true);
  assert.equal(isDisposableEmail('spam@sub.yopmail.com'), true);
  assert.equal(isDisposableEmail('abc@mailinator.com'), true);
  assert.equal(isDisposableEmail('test@custom-bad.org', 'custom-bad.org'), true);

  assert.equal(isDisposableEmail('3855166698@qq.com'), false);
  assert.equal(isDisposableEmail('designer@gmail.com'), false);
  assert.equal(isDisposableEmail('student@tsinghua.edu.cn'), false);
  assert.equal(isDisposableEmail('fan@163.com'), false);
  assert.equal(isDisposableEmail('creator@outlook.com'), false);
});

test('emailSendGuard enforces per-email cooldown, global daily cap, and releases quota on failure', () => {
  const guard = createEmailSendGuard({ cooldownMs: 60_000, dailyGlobalCap: 2 });
  const t0 = Date.parse('2026-12-03T12:00:00Z');

  assert.equal(guard.checkAndReserve('a@qq.com', t0).ok, true);
  const cool = guard.checkAndReserve('a@qq.com', t0 + 10_000);
  assert.equal(cool.ok, false);
  assert.equal(cool.code, 'EMAIL_COOLDOWN');
  assert.ok(cool.retryAfterSec >= 49);

  // Release after Resend failure allows immediate retry and restores global budget
  guard.releaseOnSendFailure('a@qq.com');
  assert.equal(guard.checkAndReserve('a@qq.com', t0 + 11_000).ok, true);
  assert.equal(guard.checkAndReserve('b@qq.com', t0 + 12_000).ok, true);

  // Third email hits global daily cap
  const capped = guard.checkAndReserve('c@qq.com', t0 + 13_000);
  assert.equal(capped.ok, false);
  assert.equal(capped.code, 'EMAIL_DAILY_CAP');
  assert.equal(capped.status, 503);

  // Next UTC+8 day resets global cap
  const nextDay = t0 + 24 * 3600 * 1000;
  assert.equal(guard.checkAndReserve('c@qq.com', nextDay).ok, true);
});

test('validateMapSafetyLimits allows mega-cities while rejecting oversized payloads and map flooding', () => {
  // Greater Tokyo scale (88 lines, 1225 stations, 1400 sections) passes comfortably
  assert.equal(
    validateMapSafetyLimits({
      lines: new Array(88),
      stations: new Array(1225),
      sections: new Array(1400),
      existingMapCount: 10,
      isCreate: true
    }).ok,
    true
  );

  // Map count flooding blocked at 150
  const flooded = validateMapSafetyLimits({
    lines: [],
    stations: [],
    sections: [],
    existingMapCount: 150,
    isCreate: true
  });
  assert.equal(flooded.ok, false);
  assert.equal(flooded.code, 'SYSTEM_MAP_CAP_REACHED');

  // Oversized station array blocked
  const huge = validateMapSafetyLimits({
    lines: [],
    stations: new Array(3001),
    sections: [],
    isCreate: false
  });
  assert.equal(huge.ok, false);
  assert.equal(huge.code, 'MAP_TOO_MANY_STATIONS');
});

test('aiUsageStore persists counts across fresh store instances and tracks user + IP separately', async () => {
  const persisted = { ai_daily_usage: {} };
  const store1 = createAiUsageStore({
    readJsonDb: () => persisted,
    writeJsonDb: (db) => {
      persisted.ai_daily_usage = { ...db.ai_daily_usage };
    }
  });
  const now = Date.parse('2026-12-03T12:00:00Z');
  assert.equal(await store1.getUsed('edit', 'u1', now), 0);
  assert.equal(await store1.increment('edit', 'u1', now), 1);
  assert.equal(await store1.increment('edit', 'u1', now), 2);
  assert.equal(await store1.increment('edit', 'ip:1.2.3.4', now), 1);

  // Simulate process restart with a brand new store instance reading persisted JSON
  const store2 = createAiUsageStore({
    readJsonDb: () => persisted,
    writeJsonDb: (db) => {
      persisted.ai_daily_usage = { ...db.ai_daily_usage };
    }
  });
  assert.equal(await store2.getUsed('edit', 'u1', now), 2);
  assert.equal(await store2.getUsed('edit', 'ip:1.2.3.4', now), 1);
});
