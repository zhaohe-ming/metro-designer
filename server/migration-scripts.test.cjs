'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  MIGRATION_ORDER,
  CRITICAL_TABLES,
  EPHEMERAL_TABLES,
  findUnknownTables
} = require('../scripts/db-migration-manifest');
const { runMigration } = require('../scripts/migrate-db');
const { runVerification } = require('../scripts/verify-migration');

function collectServerTables() {
  const serverDir = path.resolve(__dirname);
  const discovered = new Set();
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith('.js')) {
        const src = fs.readFileSync(full, 'utf8');
        const re = /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([a-zA-Z0-9_]+)/gi;
        let m;
        while ((m = re.exec(src)) !== null) {
          discovered.add(m[1].toLowerCase());
        }
      }
    }
  }
  walk(serverDir);
  return [...discovered].sort();
}

function makeMockPgPool(initialTables = {}) {
  const tables = new Map();
  for (const [name, rows] of Object.entries(initialTables)) {
    tables.set(name, rows.map((r) => ({ ...r })));
  }

  function rowKey(table, row) {
    if (table === 'map_pro_ops' || table === 'gallery_origins') return String(row.map_id);
    if (table === 'user_entitlements') return String(row.user_id);
    if (table === 'invite_codes') return String(row.code);
    if (table === 'gallery_reactions') return `${row.work_id}:${row.user_id}:${row.kind}`;
    if (table === 'ai_daily_usage') return `${row.usage_date}:${row.kind}:${row.subject_key}`;
    if (table === 'analytics_daily_events') return `${row.event_date}:${row.event_key}:${row.dimension}`;
    if (table === 'analytics_daily_active_users') return `${row.activity_date}:${row.user_id}`;
    return String(row.id);
  }

  return {
    tables,
    async query(rawSql, params = []) {
      const sql = String(rawSql).trim();

      if (/FROM\s+information_schema\.tables/i.test(sql)) {
        return { rows: [...tables.keys()].sort().map((table_name) => ({ table_name })) };
      }

      if (/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS/i.test(sql)) {
        const re = /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([a-zA-Z0-9_]+)/gi;
        let m;
        while ((m = re.exec(sql)) !== null) {
          const t = m[1].toLowerCase();
          if (!tables.has(t)) tables.set(t, []);
        }
        return { rows: [], rowCount: 0 };
      }

      const selectAll = sql.match(/^SELECT \* FROM "([a-zA-Z0-9_]+)"$/i);
      if (selectAll) {
        const t = selectAll[1];
        return { rows: (tables.get(t) || []).map((r) => ({ ...r })) };
      }

      const countMatch = sql.match(/^SELECT COUNT\(\*\)::int AS c FROM "([a-zA-Z0-9_]+)"$/i);
      if (countMatch) {
        const t = countMatch[1];
        return { rows: [{ c: (tables.get(t) || []).length }] };
      }

      const insertMatch = sql.match(/^INSERT INTO "([a-zA-Z0-9_]+)" \(([^)]+)\) VALUES \(([^)]+)\) ON CONFLICT DO NOTHING$/i);
      if (insertMatch) {
        const t = insertMatch[1];
        const cols = insertMatch[2].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
        const row = {};
        cols.forEach((col, i) => {
          row[col] = params[i];
        });
        if (!tables.has(t)) tables.set(t, []);
        const list = tables.get(t);
        const key = rowKey(t, row);
        if (list.some((existing) => rowKey(t, existing) === key)) {
          return { rows: [], rowCount: 0 };
        }
        list.push(row);
        return { rows: [], rowCount: 1 };
      }

      // Verification helper queries
      if (/LEFT JOIN/i.test(sql)) {
        // Compute orphan counts directly for the tested FK queries
        if (/FROM maps m LEFT JOIN users u/i.test(sql)) {
          const uIds = new Set((tables.get('users') || []).map((u) => u.id));
          return { rows: [{ c: (tables.get('maps') || []).filter((m) => !uIds.has(m.user_id)).length }] };
        }
        if (/FROM map_pro_ops p LEFT JOIN maps m/i.test(sql)) {
          const mIds = new Set((tables.get('maps') || []).map((m) => m.id));
          return { rows: [{ c: (tables.get('map_pro_ops') || []).filter((p) => !mIds.has(p.map_id)).length }] };
        }
        if (/FROM email_tokens e LEFT JOIN users u/i.test(sql)) {
          const uIds = new Set((tables.get('users') || []).map((u) => u.id));
          return { rows: [{ c: (tables.get('email_tokens') || []).filter((e) => !uIds.has(e.user_id)).length }] };
        }
        if (/FROM user_entitlements e LEFT JOIN users u/i.test(sql)) {
          const uIds = new Set((tables.get('users') || []).map((u) => u.id));
          return { rows: [{ c: (tables.get('user_entitlements') || []).filter((e) => !uIds.has(e.user_id)).length }] };
        }
        if (/FROM invite_redemptions r LEFT JOIN users u/i.test(sql)) {
          const uIds = new Set((tables.get('users') || []).map((u) => u.id));
          return { rows: [{ c: (tables.get('invite_redemptions') || []).filter((r) => !uIds.has(r.user_id)).length }] };
        }
        if (/FROM invite_redemptions r LEFT JOIN invite_codes c/i.test(sql)) {
          const codes = new Set((tables.get('invite_codes') || []).map((c) => c.code));
          return { rows: [{ c: (tables.get('invite_redemptions') || []).filter((r) => !codes.has(r.code)).length }] };
        }
        if (/FROM gallery_reactions r LEFT JOIN gallery_works w/i.test(sql)) {
          const wIds = new Set((tables.get('gallery_works') || []).map((w) => w.id));
          return { rows: [{ c: (tables.get('gallery_reactions') || []).filter((r) => !wIds.has(r.work_id)).length }] };
        }
        if (/FROM gallery_reports r LEFT JOIN gallery_works w/i.test(sql)) {
          const wIds = new Set((tables.get('gallery_works') || []).map((w) => w.id));
          return { rows: [{ c: (tables.get('gallery_reports') || []).filter((r) => !wIds.has(r.work_id)).length }] };
        }
        if (/FROM gallery_works w LEFT JOIN users u/i.test(sql)) {
          const uIds = new Set((tables.get('users') || []).map((u) => u.id));
          return { rows: [{ c: (tables.get('gallery_works') || []).filter((w) => w.owner_id != null && !uIds.has(w.owner_id)).length }] };
        }
        if (/FROM analytics_daily_active_users a LEFT JOIN users u/i.test(sql)) {
          const uIds = new Set((tables.get('users') || []).map((u) => u.id));
          return { rows: [{ c: (tables.get('analytics_daily_active_users') || []).filter((a) => !uIds.has(a.user_id)).length }] };
        }
        if (/FROM user_feedback f LEFT JOIN users u/i.test(sql)) {
          const uIds = new Set((tables.get('users') || []).map((u) => u.id));
          return { rows: [{ c: (tables.get('user_feedback') || []).filter((f) => f.user_id != null && !uIds.has(f.user_id)).length }] };
        }
      }

      if (/GROUP BY 1 HAVING COUNT\(\*\) > 1/i.test(sql)) {
        return { rows: [] };
      }
      if (/email_verified = TRUE/i.test(sql)) {
        return { rows: [{ c: (tables.get('users') || []).filter((u) => u.email_verified).length }] };
      }
      if (/AS nonempty_maps/i.test(sql)) {
        const maps = tables.get('maps') || [];
        let totalStations = 0;
        for (const m of maps) {
          const s = typeof m.stations === 'string' ? JSON.parse(m.stations) : m.stations;
          totalStations += Array.isArray(s) ? s.length : 0;
        }
        return {
          rows: [{
            maps: maps.length,
            nonempty_maps: totalStations > 0 ? maps.length : 0,
            total_lines: maps.length,
            total_stations: totalStations,
            total_sections: 0
          }]
        };
      }
      if (/AS valid_docs/i.test(sql)) {
        const rows = tables.get('map_pro_ops') || [];
        const valid = rows.filter((r) => {
          const doc = typeof r.pro_ops === 'string' ? JSON.parse(r.pro_ops) : r.pro_ops;
          return doc && typeof doc === 'object' && !Array.isArray(doc);
        }).length;
        return { rows: [{ total: rows.length, valid_docs: valid }] };
      }
      if (/AS user_works/i.test(sql)) {
        const rows = tables.get('gallery_works') || [];
        return { rows: [{ total: rows.length, user_works: rows.filter((w) => w.owner_id != null).length }] };
      }
      if (/AS paid_users/i.test(sql)) {
        const ents = tables.get('user_entitlements') || [];
        const reds = tables.get('invite_redemptions') || [];
        return { rows: [{ paid_users: ents.filter((e) => e.tier !== 'free').length, redemptions: reds.length }] };
      }

      throw new Error(`Unexpected mock SQL: ${sql}`);
    }
  };
}

test('migration manifest covers 100% of Postgres tables defined across server/', () => {
  const serverTables = collectServerTables();
  const manifestSorted = [...MIGRATION_ORDER].sort();
  assert.deepEqual(manifestSorted, serverTables);
  assert.deepEqual([...CRITICAL_TABLES, ...EPHEMERAL_TABLES].sort(), serverTables);
  assert.equal(serverTables.length, 17);
});

test('migration and verification both fail explicitly when an unknown table exists', async () => {
  assert.deepEqual(findUnknownTables(['users', 'surprise_ledger']), ['surprise_ledger']);

  const oldPool = makeMockPgPool({
    users: [],
    surprise_ledger: [{ id: '1' }]
  });
  const newPool = makeMockPgPool({});

  await assert.rejects(
    () => runMigration(oldPool, newPool, { log: () => {} }),
    /surprise_ledger/
  );

  const verifyRes = await runVerification(newPool, oldPool, { log: () => {} });
  assert.equal(verifyRes.ok, false);
  assert.ok(verifyRes.issues.some((msg) => msg.includes('surprise_ledger')));
});

test('full account recovery drill migrates and verifies all 17 tables idempotently and catches same-PK value drift', async () => {
  const oldPool = makeMockPgPool({
    users: [{ id: 'u1', email: 'builder@example.com', email_verified: true, username: 'Builder', password_hash: 'h', token_version: 2 }],
    email_tokens: [{ id: 'et1', user_id: 'u1', type: 'verify', token_hash: 'th1' }],
    maps: [{ id: 'm1', user_id: 'u1', name: 'Shanghai Pro', revision: 4, lines: [{ id: 'l1' }], stations: [{ id: 's1' }], sections: [], map_settings: {} }],
    map_pro_ops: [{ map_id: 'm1', schema_version: 1, pro_ops: { version: 1, servicePatterns: [{ id: 'sp1' }] } }],
    user_entitlements: [{ user_id: 'u1', tier: 'founding', source: 'paid_code', founding_number: 7, expires_at: null }],
    invite_codes: [{ code: 'FOUNDING-007', kind: 'founding_paid', grant_tier: 'founding', grant_days: 7, used_count: 1 }],
    invite_redemptions: [{ id: 'ir1', code: 'FOUNDING-007', user_id: 'u1', granted_tier: 'founding' }],
    gallery_works: [{ id: 'gw1', owner_id: 'u1', source_map_id: 'm1', version: 1, payload: { visibility: 'public' } }],
    gallery_reactions: [{ work_id: 'gw1', user_id: 'u1', kind: 'like' }],
    gallery_reports: [{ id: 'gr1', work_id: 'gw1', user_id: 'u1', payload: { reason: 'test' } }],
    gallery_origins: [{ map_id: 'm1', user_id: 'u1', origin: { workId: 'gw1' } }],
    rate_violations: [{ id: 'rv1', scope: 'login_fail', key: '1.2.3.4' }],
    bans: [{ id: 'b1', key: '9.9.9.9', reason: 'abuse' }],
    ai_daily_usage: [{ usage_date: '2026-12-04', kind: 'edit', subject_key: 'u1', used_count: 3 }],
    analytics_daily_events: [{ event_date: '2026-12-05', event_key: 'export_video', dimension: 'mp4_1080p', event_count: 2 }],
    analytics_daily_active_users: [{ activity_date: '2026-12-05', user_id: 'u1' }],
    user_feedback: [{ id: 'fb_1', user_id: 'u1', category: 'bug', title: '测试反馈', description: '详细描述内容', status: 'open', diagnostics: {} }]
  });
  const newPool = makeMockPgPool({});

  const firstRun = await runMigration(oldPool, newPool, { log: () => {} });
  assert.equal(firstRun.summary.length, 17);
  assert.equal(newPool.tables.get('maps')[0].revision, 4);
  assert.equal(newPool.tables.get('users')[0].token_version, 2);
  assert.equal(newPool.tables.get('map_pro_ops').length, 1);
  assert.equal(newPool.tables.get('gallery_works').length, 1);
  assert.equal(newPool.tables.get('invite_redemptions').length, 1);
  assert.equal(newPool.tables.get('ai_daily_usage').length, 1);
  assert.equal(newPool.tables.get('analytics_daily_events').length, 1);
  assert.equal(newPool.tables.get('analytics_daily_active_users').length, 1);

  // Idempotent second run writes 0 duplicate rows and reports skipped counts
  const secondRun = await runMigration(oldPool, newPool, { log: () => {} });
  assert.ok(secondRun.summary.every((s) => s.copied === 0));

  // Full verification passes (row counts + FK + per-PK content digests)
  const verified = await runVerification(newPool, oldPool, { log: () => {} });
  assert.equal(verified.ok, true, `unexpected issues: ${verified.issues.join('; ')}`);

  // Same row count & same PK, but stale map revision/stations in target -> MUST FAIL with 同键异值!
  const origTargetMap = { ...newPool.tables.get('maps')[0] };
  newPool.tables.set('maps', [{ ...origTargetMap, revision: 2, stations: JSON.stringify([{ id: 's_stale' }]) }]);
  const drifted = await runVerification(newPool, oldPool, { log: () => {} });
  assert.equal(drifted.ok, false);
  assert.ok(drifted.issues.some((msg) => msg.includes('maps') && msg.includes('同键异值')));

  // Restore maps, test same-PK drift in user_entitlements -> MUST FAIL
  newPool.tables.set('maps', [origTargetMap]);
  const origTargetEnt = { ...newPool.tables.get('user_entitlements')[0] };
  newPool.tables.set('user_entitlements', [{ ...origTargetEnt, tier: 'free', founding_number: null }]);
  const entDrifted = await runVerification(newPool, oldPool, { log: () => {} });
  assert.equal(entDrifted.ok, false);
  assert.ok(entDrifted.issues.some((msg) => msg.includes('user_entitlements') && msg.includes('同键异值')));

  // Restore entitlements, test same-PK drift in gallery_works, invite_codes, and user_feedback -> ALL MUST FAIL
  newPool.tables.set('user_entitlements', [origTargetEnt]);

  const origTargetWork = { ...newPool.tables.get('gallery_works')[0] };
  newPool.tables.set('gallery_works', [{ ...origTargetWork, version: 99 }]);
  const workDrifted = await runVerification(newPool, oldPool, { log: () => {} });
  assert.equal(workDrifted.ok, false);
  assert.ok(workDrifted.issues.some((msg) => msg.includes('gallery_works') && msg.includes('同键异值')));
  newPool.tables.set('gallery_works', [origTargetWork]);

  const origTargetCode = { ...newPool.tables.get('invite_codes')[0] };
  newPool.tables.set('invite_codes', [{ ...origTargetCode, grant_days: 30 }]);
  const codeDrifted = await runVerification(newPool, oldPool, { log: () => {} });
  assert.equal(codeDrifted.ok, false);
  assert.ok(codeDrifted.issues.some((msg) => msg.includes('invite_codes') && msg.includes('同键异值')));
  newPool.tables.set('invite_codes', [origTargetCode]);

  const origTargetFb = { ...newPool.tables.get('user_feedback')[0] };
  // Even when title/description/status match verbatim, drifting user_id ownership MUST be caught
  newPool.tables.set('user_feedback', [{ ...origTargetFb, user_id: 'u_other' }]);
  const fbOwnerDrifted = await runVerification(newPool, oldPool, { log: () => {} });
  assert.equal(fbOwnerDrifted.ok, false);
  assert.ok(fbOwnerDrifted.issues.some((msg) => msg.includes('user_feedback') && msg.includes('同键异值')));
  newPool.tables.set('user_feedback', [{ ...origTargetFb, status: 'closed', admin_reply: 'stale' }]);
  const fbDrifted = await runVerification(newPool, oldPool, { log: () => {} });
  assert.equal(fbDrifted.ok, false);
  assert.ok(fbDrifted.issues.some((msg) => msg.includes('user_feedback') && msg.includes('同键异值')));
  newPool.tables.set('user_feedback', [origTargetFb]);

  // Dropping map_pro_ops row in target must cause verification to FAIL
  newPool.tables.set('map_pro_ops', []);
  const broken = await runVerification(newPool, oldPool, { log: () => {} });
  assert.equal(broken.ok, false);
  assert.ok(broken.issues.some((msg) => msg.includes('map_pro_ops')));
});
