'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { createStorage } = require('./lib/storage');
const { createMembershipService } = require('./lib/membership');
const createGalleryStore = require('./lib/galleryStore');
const seeds = require('./lib/gallerySeeds');

test('storage lightweight auth queries avoid selecting large avatar column in PostgreSQL mode', async () => {
  const executedSql = [];
  const fakePool = {
    async query(sql, params) {
      const text = String(sql).trim();
      executedSql.push({ sql: text, params });
      if (/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS/i.test(text)) {
        return { rows: [], rowCount: 0 };
      }
      if (/SELECT\s+token_version\s+FROM\s+users/i.test(text)) {
        return { rows: [{ token_version: 3 }] };
      }
      if (/SELECT\s+id,\s*phone,\s*email,\s*email_verified/i.test(text)) {
        return {
          rows: [
            {
              id: 'u_1',
              phone: '',
              email: 'u1@example.test',
              email_verified: true,
              username: '画师1',
              token_version: 3,
              created_at: '2026-01-01T00:00:00.000Z',
              last_active_at: null
            }
          ]
        };
      }
      return { rows: [] };
    }
  };

  const { storage } = createStorage({
    pgPool: fakePool,
    dataDir: os.tmpdir(),
    dbPath: path.join(os.tmpdir(), 'noop-db-hardening.json'),
    violationKeepMs: 86400_000
  });

  const tv = await storage.findUserTokenVersion('u_1');
  assert.equal(tv, 3);
  const summary = await storage.findUserAuthSummary('u_1');
  assert.equal(summary.email, 'u1@example.test');
  assert.equal(summary.emailVerified, true);
  assert.equal(summary.avatar, '');

  const selectQueries = executedSql.filter((q) => /^SELECT/i.test(q.sql));
  assert.equal(selectQueries.length, 2);
  selectQueries.forEach((q) => {
    assert.ok(!/\bSELECT\s+\*/i.test(q.sql), `unexpected SELECT *: ${q.sql}`);
    assert.ok(!/\bavatar\b/i.test(q.sql), `lightweight query must not select avatar: ${q.sql}`);
    assert.ok(!/\bpassword_hash\b/i.test(q.sql), `lightweight query must not select password_hash: ${q.sql}`);
  });
});

test('galleryStore PG mode skips unchanged seeds, aggregates reactions in SQL, and caches/invalidates cover meta', async () => {
  const executedSql = [];
  const tempStore = createGalleryStore({ pgPool: null, readJsonDb: () => ({}), writeJsonDb: () => {} });
  const seedRevs = seeds.map((seed) => ({
    id: seed.id,
    rev: tempStore.computeSeedRevision(seed)
  }));

  let workVisibility = 'public';
  let workRevision = 'rev-v1';

  const fakePool = {
    async query(sql, params = []) {
      const text = String(sql).trim();
      executedSql.push({ sql: text, params });

      if (/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS/i.test(text)) {
        return { rows: [], rowCount: 0 };
      }
      if (/SELECT\s+id,\s*payload->'published'->>'revision'\s+AS\s+rev\s+FROM\s+gallery_works/i.test(text)) {
        return { rows: seedRevs };
      }
      if (/FROM\s+gallery_reactions/i.test(text) && /GROUP\s+BY\s+work_id,\s*kind/i.test(text)) {
        return {
          rows: [
            { workId: 'w_1', kind: 'like', cnt: 128, mine: true },
            { workId: 'w_1', kind: 'save', cnt: 45, mine: false }
          ]
        };
      }
      if (/SELECT[\s\S]*payload->>'visibility'\s+AS\s+visibility[\s\S]*FROM\s+gallery_works/i.test(text)) {
        return {
          rows: [
            {
              visibility: workVisibility,
              has_published: true,
              revision: workRevision,
              base_map: 'plain'
            }
          ]
        };
      }
      if (/^UPDATE\s+gallery_works/i.test(text)) {
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
  };

  const store = createGalleryStore({ pgPool: fakePool });

  // 1. Reactions use SQL GROUP BY aggregation instead of pulling every reaction row
  const reactions = await store.reactions(['w_1', 'w_2'], 'u_1');
  assert.deepEqual(reactions.w_1, { likes: 128, saves: 45, liked: true, saved: false });
  assert.deepEqual(reactions.w_2, { likes: 0, saves: 0, liked: false, saved: false });

  // Verify schema created covering indexes and zero seed UPSERTs ran when revisions matched
  const schemaQuery = executedSql.find((q) => /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS/i.test(q.sql));
  assert.ok(schemaQuery.sql.includes('gallery_works_owner_idx'));
  assert.ok(schemaQuery.sql.includes('gallery_works_public_idx'));
  assert.ok(schemaQuery.sql.includes('gallery_reactions_user_kind_idx'));
  const seedUpserts = executedSql.filter((q) => /INSERT\s+INTO\s+gallery_works/i.test(q.sql));
  assert.equal(seedUpserts.length, 0, 'matching official seeds must skip redundant UPSERT on boot');

  // 2. Cover meta query avoids full payload read, hits cache on repeat, and invalidates immediately on update()
  const meta1 = await store.getCoverMeta('w_1');
  assert.equal(meta1.revision, 'rev-v1');
  const meta2 = await store.getCoverMeta('w_1');
  assert.equal(meta2.revision, 'rev-v1');
  const metaQueriesBefore = executedSql.filter((q) => /payload->>'visibility'\s+AS\s+visibility/i.test(q.sql));
  assert.equal(metaQueriesBefore.length, 1, 'second cover meta read should hit memory cache');
  assert.ok(!/SELECT\s+payload\s+\|\|/i.test(metaQueriesBefore[0].sql), 'cover meta must not read full payload');

  workRevision = 'rev-v2';
  await store.update({ id: 'w_1', visibility: 'public', version: 1 }, 1);
  const meta3 = await store.getCoverMeta('w_1');
  assert.equal(meta3.revision, 'rev-v2', 'store.update must immediately invalidate coverMetaCache');
});

test('membership PG schema registers unique constraints/sequence, uses nextval atomically, and maps 23505 to 409', async () => {
  const executedSql = [];
  let seqVal = 41;
  let forceBetaFreeUniqueConflict = false;

  const client = {
    async query(sql, params = []) {
      const text = String(sql).trim();
      executedSql.push({ sql: text, params });
      if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(text)) return { rows: [], rowCount: 0 };
      if (/SELECT \* FROM invite_codes WHERE code = \$1 FOR UPDATE/i.test(text)) {
        const code = params[0];
        if (code === 'PAID-TEST-0001') {
          return {
            rows: [
              {
                code,
                kind: 'beta_founding',
                batch_tag: 'early',
                created_by_user_id: null,
                max_uses: 10,
                used_count: 0,
                grant_tier: 'founding',
                grant_days: null,
                expires_at: null,
                disabled: false,
                created_at: '2026-01-01T00:00:00.000Z'
              }
            ]
          };
        }
        return {
          rows: [
            {
              code,
              kind: 'beta_free',
              batch_tag: 'free',
              created_by_user_id: null,
              max_uses: 10,
              used_count: 0,
              grant_tier: 'pro',
              grant_days: 14,
              expires_at: null,
              disabled: false,
              created_at: '2026-01-01T00:00:00.000Z'
            }
          ]
        };
      }
      if (/FROM invite_redemptions WHERE/i.test(text)) return { rows: [] };
      if (/FROM user_entitlements WHERE user_id = \$1 FOR UPDATE/i.test(text)) return { rows: [] };
      if (/UPDATE invite_codes SET used_count/i.test(text)) return { rows: [{ code: params[0] }], rowCount: 1 };
      if (/SELECT nextval\('founding_member_number_seq'\)/i.test(text)) {
        seqVal += 1;
        return { rows: [{ next_num: seqVal }] };
      }
      if (/INSERT INTO invite_redemptions/i.test(text) && forceBetaFreeUniqueConflict) {
        const err = new Error('duplicate key value violates unique constraint');
        err.code = '23505';
        err.constraint = 'invite_redemptions_user_beta_free_unique_idx';
        throw err;
      }
      return { rows: [], rowCount: 1 };
    },
    release() {}
  };

  const fakePool = {
    async query(sql, params = []) {
      const text = String(sql).trim();
      executedSql.push({ sql: text, params });
      return { rows: [], rowCount: 0 };
    },
    async connect() {
      return client;
    }
  };

  const service = createMembershipService({
    pgPool: fakePool,
    storage: {
      async findUserAuthSummary(uid) {
        return { id: String(uid), email: 'buyer@example.test', emailVerified: true, username: '买家' };
      },
      async findUserById() {
        throw new Error('should use lightweight findUserAuthSummary');
      }
    },
    galleryAdmins: new Set(),
    modeOverride: 'live',
    earlyBirdEndAtOverride: '2099-01-01T00:00:00.000Z'
  });

  await service.ensureSchema();
  const schemaQuery = executedSql.find((q) => /CREATE TABLE IF NOT EXISTS user_entitlements/i.test(q.sql));
  assert.ok(schemaQuery.sql.includes('founding_member_number_seq'));
  assert.ok(schemaQuery.sql.includes('user_entitlements_founding_number_unique_idx'));
  assert.ok(schemaQuery.sql.includes('invite_redemptions_user_beta_free_unique_idx'));
  assert.ok(schemaQuery.sql.includes('setval('));

  // Founding code redemption allocates founding number via atomic sequence nextval()
  await service.redeemInviteCode('u_buyer', 'PAID-TEST-0001');
  assert.ok(
    executedSql.some((q) => /SELECT nextval\('founding_member_number_seq'\)/i.test(q.sql)),
    'founding number must be allocated via PostgreSQL sequence'
  );
  assert.ok(
    !executedSql.some((q) => /SELECT COALESCE\(MAX\(founding_number\)/i.test(q.sql)),
    'must not use racy MAX(founding_number) + 1 in PG mode'
  );
  const entInsert = executedSql.find((q) => /INSERT INTO user_entitlements/i.test(q.sql));
  assert.equal(entInsert.params[2], 42);

  // Concurrent beta_free unique violation maps cleanly to 409 Conflict with rollback
  forceBetaFreeUniqueConflict = true;
  await assert.rejects(
    () => service.redeemInviteCode('u_buyer', 'FREE-TEST-0002'),
    (err) => err.status === 409 && /仅可核销一次内测免费体验码/.test(err.message)
  );
  assert.ok(executedSql.some((q) => q.sql === 'ROLLBACK'));
});
