const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStorage } = require('./lib/storage');
const registerMapRoutes = require('./routes/maps');

function createTempStorage() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'metro-concurrency-'));
  const dbPath = path.join(dir, 'db.json');
  const { storage } = createStorage({
    pgPool: null,
    dataDir: dir,
    dbPath,
    violationKeepMs: 3600_000
  });
  return {
    storage,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

function createFakeApp(storage, { membership = null } = {}) {
  const routes = new Map();
  const app = {
    get(pattern, ...handlers) { routes.set(`GET ${pattern}`, handlers); },
    post(pattern, ...handlers) { routes.set(`POST ${pattern}`, handlers); },
    put(pattern, ...handlers) { routes.set(`PUT ${pattern}`, handlers); },
    delete(pattern, ...handlers) { routes.set(`DELETE ${pattern}`, handlers); }
  };
  const galleryService = {
    readOrigin: () => null,
    recordOrigin: async () => {},
    copyOrigin: async () => {}
  };
  registerMapRoutes(app, {
    auth: (req, _res, next) => { req.userId = req.userId || 'u1'; next(); },
    asyncHandler: (fn) => async (req, res) => {
      try {
        await fn(req, res);
      } catch (err) {
        res.status(err.status || 500).json({ message: err.message });
      }
    },
    storage,
    galleryService,
    membership,
    mapWriteLimiter: (_req, _res, next) => next()
  });

  async function invoke(method, pattern, { params = {}, body = {}, userId = 'u1' } = {}) {
    const handlers = routes.get(`${method} ${pattern}`);
    assert.ok(handlers, `route not registered: ${method} ${pattern}`);
    const req = { params, body, userId };
    const result = { status: 200, body: null };
    const res = {
      status(code) { result.status = code; return res; },
      json(payload) { result.body = payload; return res; }
    };
    let idx = 0;
    const runNext = async () => {
      const fn = handlers[idx++];
      if (!fn) return;
      if (fn.length >= 3) {
        await new Promise((resolve, reject) => {
          try {
            fn(req, res, (err) => (err ? reject(err) : resolve()));
          } catch (e) {
            reject(e);
          }
        });
        await runNext();
      } else {
        await fn(req, res);
      }
    };
    await runNext();
    return result;
  }

  return { invoke };
}

test('two-device save conflict returns 409 with serverMap and protects newer cloud edits + proOps', async () => {
  const { storage, cleanup } = createTempStorage();
  try {
    const { invoke } = createFakeApp(storage);

    // 1. Device A creates map -> revision 1
    const created = await invoke('POST', '/api/maps', {
      body: {
        name: '广州地铁',
        lines: [{ id: 'l1', name: '1号线', color: '#f3d03e' }],
        stations: [{ id: 's1', name: '西塱', x: 0, y: 0, lineIds: ['l1'] }],
        sections: [],
        proOps: { schemaVersion: 1, scaleConfig: { metersPerUnit: 10, defaultDwellSec: 30 } }
      }
    });
    assert.equal(created.status, 200);
    const mapId = created.body.map.id;
    assert.equal(created.body.map.revision, 1);

    // 2. Device B opens same map (revision 1), adds line 2 + station 2 and saves -> revision 2
    const saveB = await invoke('PUT', '/api/maps/:id', {
      params: { id: mapId },
      body: {
        name: '广州地铁',
        lines: [
          { id: 'l1', name: '1号线', color: '#f3d03e' },
          { id: 'l2', name: '2号线', color: '#00629b' }
        ],
        stations: [
          { id: 's1', name: '西塱', x: 0, y: 0, lineIds: ['l1'] },
          { id: 's2', name: '广州南站', x: 100, y: 0, lineIds: ['l2'] }
        ],
        sections: [],
        proOps: { schemaVersion: 1, scaleConfig: { metersPerUnit: 25, defaultDwellSec: 45 } },
        expectedRevision: 1
      }
    });
    assert.equal(saveB.status, 200);
    assert.equal(saveB.body.map.revision, 2);

    // 3. Device A (still holding stale revision 1) clicks Save -> MUST fail with 409 and NOT overwrite Device B!
    const staleA = await invoke('PUT', '/api/maps/:id', {
      params: { id: mapId },
      body: {
        name: '广州地铁',
        lines: [{ id: 'l1', name: '1号线', color: '#f3d03e' }],
        stations: [{ id: 's1', name: '西塱改名', x: 0, y: 0, lineIds: ['l1'] }],
        sections: [],
        proOps: { schemaVersion: 1, scaleConfig: { metersPerUnit: 99, defaultDwellSec: 15 } },
        expectedRevision: 1
      }
    });
    assert.equal(staleA.status, 409);
    assert.equal(staleA.body.code, 'MAP_VERSION_CONFLICT');
    assert.equal(staleA.body.serverMap.revision, 2);
    assert.equal(staleA.body.serverMap.lineCount, 2);
    assert.equal(staleA.body.serverMap.stationCount, 2);

    // Verify Device B's geometry and proOps are completely intact!
    const afterConflict = await storage.getMap('u1', mapId);
    assert.equal(afterConflict.revision, 2);
    assert.equal(afterConflict.lines.length, 2);
    assert.equal(afterConflict.stations[0].name, '西塱');
    const proAfterConflict = await storage.getMapProOps('u1', mapId);
    assert.equal(proAfterConflict.proOps.scaleConfig.metersPerUnit, 25);

    // 4. Lightweight /meta endpoint reflects revision 2 + counts
    const metaRes = await invoke('GET', '/api/maps/:id/meta', { params: { id: mapId } });
    assert.equal(metaRes.status, 200);
    assert.equal(metaRes.body.map.revision, 2);
    assert.equal(metaRes.body.map.lineCount, 2);
    assert.equal(metaRes.body.map.stationCount, 2);

    // 5. Explicit forceOverwrite: true succeeds and bumps revision to 3
    const forceRes = await invoke('PUT', '/api/maps/:id', {
      params: { id: mapId },
      body: {
        name: '广州地铁',
        lines: [{ id: 'l1', name: '1号线', color: '#f3d03e' }],
        stations: [{ id: 's1', name: '西塱强制覆盖', x: 0, y: 0, lineIds: ['l1'] }],
        sections: [],
        expectedRevision: 1,
        forceOverwrite: true
      }
    });
    assert.equal(forceRes.status, 200);
    assert.equal(forceRes.body.map.revision, 3);
    const afterForce = await storage.getMap('u1', mapId);
    assert.equal(afterForce.stations[0].name, '西塱强制覆盖');
  } finally {
    cleanup();
  }
});

test('legacy clients without expectedRevision remain backward-compatible and still increment revision', async () => {
  const { storage, cleanup } = createTempStorage();
  try {
    const { invoke } = createFakeApp(storage);
    const created = await invoke('POST', '/api/maps', {
      body: { name: '旧客户端测试', lines: [], stations: [], sections: [] }
    });
    const mapId = created.body.map.id;
    assert.equal(created.body.map.revision, 1);

    const legacyUpdate = await invoke('PUT', '/api/maps/:id', {
      params: { id: mapId },
      body: { name: '旧客户端改名' }
    });
    assert.equal(legacyUpdate.status, 200);
    assert.equal(legacyUpdate.body.map.revision, 2);
  } finally {
    cleanup();
  }
});

test('expectedUpdatedAt fallback detects stale saves and deleted map returns 404 MAP_NOT_FOUND', async () => {
  const { storage, cleanup } = createTempStorage();
  try {
    const { invoke } = createFakeApp(storage);
    const created = await invoke('POST', '/api/maps', {
      body: { name: '时间戳回退测试', lines: [], stations: [], sections: [] }
    });
    const mapId = created.body.map.id;

    // Stale expectedUpdatedAt -> 409
    const staleTs = await invoke('PUT', '/api/maps/:id', {
      params: { id: mapId },
      body: {
        name: '时间戳回退测试',
        lines: [],
        stations: [],
        sections: [],
        expectedUpdatedAt: '2020-01-01T00:00:00.000Z'
      }
    });
    assert.equal(staleTs.status, 409);
    assert.equal(staleTs.body.code, 'MAP_VERSION_CONFLICT');

    // Delete map on Device B -> Device A save returns 404 MAP_NOT_FOUND
    await invoke('DELETE', '/api/maps/:id', { params: { id: mapId } });
    const afterDelete = await invoke('PUT', '/api/maps/:id', {
      params: { id: mapId },
      body: { name: '时间戳回退测试', lines: [], stations: [], sections: [], expectedRevision: 1 }
    });
    assert.equal(afterDelete.status, 404);
    assert.equal(afterDelete.body.code, 'MAP_NOT_FOUND');
  } finally {
    cleanup();
  }
});

test('PostgreSQL updateMap issues atomic transaction with revision guard SQL and maps 0-row update to conflict', async () => {
  const queries = [];
  let released = false;
  const runQuery = async (sql, params) => {
    queries.push({ sql, params });
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
    if (sql.includes('CREATE TABLE')) return { rows: [], rowCount: 0 };
    if (sql.startsWith('SELECT * FROM maps')) {
      return {
        rows: [{
          id: 'm_pg',
          user_id: 'u1',
          name: 'PG地图',
          lines: [],
          stations: [],
          sections: [],
          map_settings: {},
          revision: 3,
          created_at: '2026-12-03T10:00:00.000Z',
          updated_at: '2026-12-03T10:15:00.000Z'
        }],
        rowCount: 1
      };
    }
    if (sql.includes('UPDATE maps')) {
      // Simulate concurrent writer winning the row lock -> 0 rows updated
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('jsonb_array_length')) {
      return {
        rows: [{
          id: 'm_pg',
          name: 'PG地图',
          created_at: '2026-12-03T10:00:00.000Z',
          updated_at: '2026-12-03T10:20:00.000Z',
          revision: 4,
          line_count: 3,
          station_count: 28,
          section_count: 25
        }],
        rowCount: 1
      };
    }
    return { rows: [], rowCount: 0 };
  };
  const fakePgPool = {
    query: runQuery,
    async connect() {
      return {
        query: runQuery,
        release() { released = true; }
      };
    }
  };
  const { storage } = createStorage({
    pgPool: fakePgPool,
    dataDir: os.tmpdir(),
    dbPath: path.join(os.tmpdir(), 'unused.json'),
    violationKeepMs: 3600_000
  });

  const res = await storage.updateMap('u1', 'm_pg', {
    name: 'PG地图',
    lines: [],
    stations: [],
    sections: [],
    expectedRevision: 2
  });
  const updateQuery = queries.find(q => q.sql.includes('UPDATE maps'));
  assert.ok(updateQuery, 'expected atomic UPDATE maps query');
  assert.match(updateQuery.sql, /AND COALESCE\(revision, 1\) = \$9/);
  assert.equal(updateQuery.params[8], 2);
  assert.ok(queries.some(q => q.sql === 'BEGIN'), 'expected BEGIN');
  assert.ok(queries.some(q => q.sql === 'ROLLBACK'), 'expected ROLLBACK on conflict');
  assert.equal(released, true, 'expected client.release()');
  assert.equal(res.conflict, true);
  assert.equal(res.serverMap.revision, 4);
  assert.equal(res.serverMap.stationCount, 28);
});

test('PostgreSQL updateMap commits v1 -> v2 -> v3 cleanly without post-commit rollback or ReferenceError', async () => {
  const row = {
    id: 'm_pg_ok',
    user_id: 'u1',
    name: '初版线网',
    lines: [{ id: 'l1' }],
    stations: [{ id: 's1' }],
    sections: [],
    map_settings: {},
    revision: 1,
    created_at: '2026-12-05T10:00:00.000Z',
    updated_at: '2026-12-05T10:00:00.000Z'
  };
  const ops = [];
  const fakePool = {
    async query(sql) {
      if (sql.includes('CREATE TABLE')) return { rows: [], rowCount: 0 };
      if (/^SELECT \* FROM maps WHERE id = \$1 AND user_id = \$2/i.test(sql.trim())) {
        return { rows: [{ ...row }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    async connect() {
      return {
        async query(sql, params) {
          const trimmed = String(sql).trim();
          ops.push(trimmed.split(/\s+/)[0].toUpperCase());
          if (trimmed === 'BEGIN' || trimmed === 'COMMIT' || trimmed === 'ROLLBACK') {
            return { rows: [], rowCount: 0 };
          }
          if (trimmed.startsWith('SELECT * FROM maps')) {
            return { rows: [{ ...row }], rowCount: 1 };
          }
          if (trimmed.startsWith('UPDATE maps')) {
            const expectedRev = params[8];
            if (row.revision !== expectedRev) return { rows: [], rowCount: 0 };
            row.name = params[2];
            row.lines = JSON.parse(params[3]);
            row.stations = JSON.parse(params[4]);
            row.sections = JSON.parse(params[5]);
            row.map_settings = JSON.parse(params[6]);
            row.updated_at = params[7];
            row.revision += 1;
            return {
              rows: [{
                id: row.id,
                name: row.name,
                created_at: row.created_at,
                updated_at: row.updated_at,
                revision: row.revision
              }],
              rowCount: 1
            };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {}
      };
    }
  };

  const { storage } = createStorage({
    pgPool: fakePool,
    dataDir: os.tmpdir(),
    dbPath: path.join(os.tmpdir(), 'unused-pg-ok-test.json'),
    violationKeepMs: 60_000
  });

  // v1 -> v2
  const v2 = await storage.updateMap('u1', 'm_pg_ok', {
    name: '二版线网',
    lines: [{ id: 'l1' }],
    stations: [{ id: 's1' }, { id: 's2' }],
    sections: [],
    expectedRevision: 1
  });
  assert.equal(v2.revision, 2);
  assert.equal(v2.name, '二版线网');
  assert.equal('deduplicated' in v2, false);
  assert.equal(ops.includes('ROLLBACK'), false, 'successful commit must never trigger post-commit ROLLBACK');

  // Re-open reads v2
  const loaded = await storage.getMap('u1', 'm_pg_ok');
  assert.equal(loaded.revision, 2);
  assert.equal(loaded.stations.length, 2);

  // v2 -> v3
  const v3 = await storage.updateMap('u1', 'm_pg_ok', {
    name: '三版线网',
    lines: [{ id: 'l1' }],
    stations: [{ id: 's1' }, { id: 's2' }, { id: 's3' }],
    sections: [],
    expectedRevision: 2
  });
  assert.equal(v3.revision, 3);
  assert.equal(ops.includes('ROLLBACK'), false);
});

test('PostgreSQL updateMap rolls back entire transaction if map_pro_ops write fails', async () => {
  const queries = [];
  let released = false;
  const runQuery = async (sql, params) => {
    queries.push({ sql, params });
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
    if (sql.includes('CREATE TABLE')) return { rows: [], rowCount: 0 };
    if (sql.startsWith('SELECT * FROM maps')) {
      return {
        rows: [{
          id: 'm_tx',
          user_id: 'u1',
          name: 'TX地图',
          lines: [],
          stations: [],
          sections: [],
          map_settings: {},
          revision: 1,
          created_at: '2026-12-03T10:00:00.000Z',
          updated_at: '2026-12-03T10:00:00.000Z'
        }],
        rowCount: 1
      };
    }
    if (sql.includes('UPDATE maps')) {
      return {
        rows: [{
          id: 'm_tx',
          name: 'TX地图',
          created_at: '2026-12-03T10:00:00.000Z',
          updated_at: '2026-12-03T10:05:00.000Z',
          revision: 2
        }],
        rowCount: 1
      };
    }
    if (sql.includes('INSERT INTO map_pro_ops')) {
      throw new Error('simulated map_pro_ops write failure');
    }
    return { rows: [], rowCount: 0 };
  };
  const fakePgPool = {
    query: runQuery,
    async connect() {
      return {
        query: runQuery,
        release() { released = true; }
      };
    }
  };
  const { storage } = createStorage({
    pgPool: fakePgPool,
    dataDir: os.tmpdir(),
    dbPath: path.join(os.tmpdir(), 'unused.json'),
    violationKeepMs: 3600_000
  });

  await assert.rejects(
    storage.updateMap('u1', 'm_tx', {
      name: 'TX地图',
      lines: [],
      stations: [],
      sections: [],
      expectedRevision: 1,
      proOps: { schemaVersion: 1, servicePatterns: [] }
    }),
    /simulated map_pro_ops write failure/
  );
  assert.ok(queries.some(q => q.sql === 'BEGIN'));
  assert.ok(queries.some(q => q.sql === 'ROLLBACK'));
  assert.ok(!queries.some(q => q.sql === 'COMMIT'));
  assert.equal(released, true);
});

test('standalone PUT /api/maps/:id/pro-ops enforces expectedRevision and increments map revision', async () => {
  const { storage, cleanup } = createTempStorage();
  try {
    const { invoke } = createFakeApp(storage);
    const created = await invoke('POST', '/api/maps', {
      body: { name: '独立运营保存测试', lines: [], stations: [], sections: [] }
    });
    const mapId = created.body.map.id;
    assert.equal(created.body.map.revision, 1);

    // Matching revision succeeds and bumps revision to 2
    const okRes = await invoke('PUT', '/api/maps/:id/pro-ops', {
      params: { id: mapId },
      body: {
        expectedRevision: 1,
        proOps: { schemaVersion: 1, scaleConfig: { metersPerUnit: 18 } }
      }
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.revision, 2);

    // Stale revision returns 409 MAP_VERSION_CONFLICT
    const conflictRes = await invoke('PUT', '/api/maps/:id/pro-ops', {
      params: { id: mapId },
      body: {
        expectedRevision: 1,
        proOps: { schemaVersion: 1, scaleConfig: { metersPerUnit: 42 } }
      }
    });
    assert.equal(conflictRes.status, 409);
    assert.equal(conflictRes.body.code, 'MAP_VERSION_CONFLICT');
    const savedPro = await storage.getMapProOps('u1', mapId);
    assert.equal(savedPro.proOps.scaleConfig.metersPerUnit, 18);
  } finally {
    cleanup();
  }
});

test('guest draft clientDraftId retry succeeds at full cloud quota without overwriting edits made on another device', async () => {
  const { storage, cleanup } = createTempStorage();
  try {
    const { invoke } = createFakeApp(storage, {
      membership: {
        async resolveUserContext() {
          return { active: true, limits: { maxCloudMaps: 1 } };
        }
      }
    });

    const draftId = 'guest_draft_retry_0001';
    // 1. First creation consumes the last quota slot (1/1)
    const first = await invoke('POST', '/api/maps', {
      body: {
        name: '游客草稿初版',
        clientDraftId: draftId,
        lines: [{ id: 'l1', name: '1号线', color: '#2563eb' }],
        stations: [{ id: 's1', name: '起点', x: 0, y: 0, lineIds: ['l1'] }],
        sections: []
      }
    });
    assert.equal(first.status, 200);
    const mapId = first.body.map.id;
    assert.equal(first.body.map.revision, 1);

    // 2. Another device edits the created map -> revision 2
    const editOther = await invoke('PUT', '/api/maps/:id', {
      params: { id: mapId },
      body: {
        name: '别端已更新版本',
        lines: [{ id: 'l1', name: '1号线', color: '#2563eb' }],
        stations: [
          { id: 's1', name: '起点', x: 0, y: 0, lineIds: ['l1'] },
          { id: 's2', name: '终点', x: 100, y: 0, lineIds: ['l1'] }
        ],
        sections: [],
        expectedRevision: 1
      }
    });
    assert.equal(editOther.status, 200);
    assert.equal(editOther.body.map.revision, 2);

    // 3. Network retry replays original POST with same clientDraftId at 1/1 quota:
    //    MUST NOT fail with 403 MEMBERSHIP_LIMIT_CLOUD_MAPS and MUST NOT overwrite Device B's revision 2!
    const retry = await invoke('POST', '/api/maps', {
      body: {
        name: '游客草稿初版',
        clientDraftId: draftId,
        lines: [{ id: 'l1', name: '1号线', color: '#2563eb' }],
        stations: [{ id: 's1', name: '起点', x: 0, y: 0, lineIds: ['l1'] }],
        sections: []
      }
    });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.deduplicated, true);
    assert.equal(retry.body.map.id, mapId);
    assert.equal(retry.body.map.revision, 2);

    const persisted = await storage.getMap('u1', mapId);
    assert.equal(persisted.name, '别端已更新版本');
    assert.equal(persisted.stations.length, 2);

    // 4. Genuine new map creation at 1/1 quota is still blocked by membership quota
    const secondMap = await invoke('POST', '/api/maps', {
      body: {
        name: '第二张新图',
        lines: [],
        stations: [],
        sections: []
      }
    });
    assert.equal(secondMap.status, 403);
    assert.equal(secondMap.body.code, 'MEMBERSHIP_LIMIT_CLOUD_MAPS');
  } finally {
    cleanup();
  }
});
