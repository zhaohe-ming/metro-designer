const crypto = require('crypto');
const { publication, artwork, fail } = require('./galleryDomain');
const seeds = require('./gallerySeeds');

const PUBLIC_LIST_CACHE_TTL_MS = 20_000;
const PUBLIC_DETAIL_CACHE_TTL_MS = 30_000;
const PUBLIC_DETAIL_CACHE_MAX = 16;

function computeSeedRevision(seed) {
  const hash = crypto
    .createHash('sha256')
    .update(JSON.stringify({
      id: seed.id,
      title: seed.title,
      description: seed.description,
      city: seed.city,
      category: seed.category,
      allowFork: seed.allowFork,
      includeNotes: seed.includeNotes,
      coverCrop: seed.coverCrop,
      author: seed.author,
      snapshot: seed.snapshot
    }))
    .digest('hex')
    .slice(0, 20);
  return `seed-${hash}`;
}

module.exports = function createGalleryStore(ctx) {
  const { pgPool: pool, readJsonDb: read, writeJsonDb: write } = ctx;
  let ready;
  let publicListCache = null; // { items, expiresAt }
  const publicDetailCache = new Map(); // id -> { work, expiresAt }
  const coverMetaCache = new Map(); // id -> { meta, expiresAt }

  const invalidateCaches = (workId) => {
    publicListCache = null;
    if (workId) {
      publicDetailCache.delete(workId);
      coverMetaCache.delete(workId);
    } else {
      publicDetailCache.clear();
      coverMetaCache.clear();
    }
  };

  const compact = (value) => {
    const copy = JSON.parse(JSON.stringify(value));
    ['published', 'pending'].forEach((k) => {
      if (copy[k]) {
        delete copy[k].snapshot;
        delete copy[k].cover;
      }
    });
    return copy;
  };

  function json() {
    const db = read();
    db.gallery ||= { works: [], reactions: [], reports: [], origins: [] };
    return db;
  }

  function ensureSchema() {
    if (!pool) return Promise.resolve();
    return pool.query(`
      CREATE TABLE IF NOT EXISTS gallery_works(
        id TEXT PRIMARY KEY,
        owner_id TEXT,
        source_map_id TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        payload JSONB NOT NULL,
        UNIQUE(owner_id, source_map_id)
      );
      CREATE INDEX IF NOT EXISTS gallery_works_owner_idx ON gallery_works(owner_id);
      CREATE INDEX IF NOT EXISTS gallery_works_public_idx
        ON gallery_works((payload->>'visibility'))
        WHERE payload->>'visibility' = 'public';

      CREATE TABLE IF NOT EXISTS gallery_reactions(
        work_id TEXT REFERENCES gallery_works(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('like', 'save')),
        PRIMARY KEY(work_id, user_id, kind)
      );
      CREATE INDEX IF NOT EXISTS gallery_reactions_user_kind_idx ON gallery_reactions(user_id, kind);

      CREATE TABLE IF NOT EXISTS gallery_reports(
        id TEXT PRIMARY KEY,
        work_id TEXT REFERENCES gallery_works(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        payload JSONB NOT NULL,
        UNIQUE(work_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS gallery_origins(
        map_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        origin JSONB NOT NULL
      );
    `);
  }

  function initialize() {
    if (!ready) {
      ready = (async () => {
        if (pool) {
          await ensureSchema();
          // 仅读取已有官方种子的 revision，修订号未变化时跳过重复绘图与大 JSONB UPSERT，避免冷启动卡顿
          const existingRes = await pool.query(
            "SELECT id, payload->'published'->>'revision' AS rev FROM gallery_works WHERE owner_id IS NULL"
          );
          const existingRevs = new Map(existingRes.rows.map((r) => [String(r.id), String(r.rev || '')]));
          for (let i = 0; i < seeds.length; i += 1) {
            const seed = seeds[i];
            const seedRev = computeSeedRevision(seed);
            if (existingRevs.get(seed.id) === seedRev) continue;
            const published = publication(seed, seed.snapshot, seed.author);
            published.revision = seedRev;
            const now = new Date(Date.now() - i * 1000).toISOString();
            published.cover = artwork(published).svg;
            const work = {
              id: seed.id,
              ownerId: null,
              sourceMapId: null,
              version: 1,
              published,
              pending: null,
              visibility: 'public',
              reviewStatus: 'approved',
              featured: true,
              example: true,
              createdAt: now,
              updatedAt: now,
              publishedAt: now
            };
            await pool.query(
              'INSERT INTO gallery_works(id, owner_id, source_map_id, payload) VALUES($1, NULL, NULL, $2) ON CONFLICT(id) DO UPDATE SET payload = EXCLUDED.payload WHERE gallery_works.owner_id IS NULL',
              [work.id, work]
            );
          }
        } else {
          const db = json();
          let dirty = false;
          for (let i = 0; i < seeds.length; i += 1) {
            const seed = seeds[i];
            const seedRev = computeSeedRevision(seed);
            const idx = db.gallery.works.findIndex((w) => w.id === seed.id);
            if (
              idx >= 0 &&
              db.gallery.works[idx].ownerId === null &&
              db.gallery.works[idx].published?.revision === seedRev
            ) {
              continue;
            }
            const published = publication(seed, seed.snapshot, seed.author);
            published.revision = seedRev;
            const now = new Date(Date.now() - i * 1000).toISOString();
            published.cover = artwork(published).svg;
            const work = {
              id: seed.id,
              ownerId: null,
              sourceMapId: null,
              version: 1,
              published,
              pending: null,
              visibility: 'public',
              reviewStatus: 'approved',
              featured: true,
              example: true,
              createdAt: now,
              updatedAt: now,
              publishedAt: now
            };
            if (idx < 0) {
              db.gallery.works.push(work);
              dirty = true;
            } else if (db.gallery.works[idx].ownerId === null) {
              db.gallery.works[idx] = work;
              dirty = true;
            }
          }
          if (dirty) write(db);
        }
      })().catch((error) => {
        ready = null;
        throw error;
      });
    }
    return ready;
  }

  return {
    ensureSchema,
    invalidateCaches,
    computeSeedRevision,

    async get(id) {
      await initialize();
      if (pool) {
        return (
          await pool.query("SELECT payload || jsonb_build_object('version', version, 'ownerId', owner_id) AS work FROM gallery_works WHERE id = $1", [id])
        ).rows[0]?.work;
      }
      return json().gallery.works.find((w) => w.id === id);
    },

    // 公开作品详情短缓存（TTL 30s，写入/审核/撤回立即精确失效），避免爆量时重复从数据库拖取数 MB 线网快照
    async getPublicDetail(id) {
      await initialize();
      const now = Date.now();
      const cached = publicDetailCache.get(id);
      if (cached && cached.expiresAt > now) {
        return cached.work;
      }
      const work = await this.get(id);
      if (!work?.published || work.visibility !== 'public') {
        publicDetailCache.delete(id);
        return null;
      }
      if (publicDetailCache.size >= PUBLIC_DETAIL_CACHE_MAX) {
        publicDetailCache.delete(publicDetailCache.keys().next().value);
      }
      publicDetailCache.set(id, { work, expiresAt: now + PUBLIC_DETAIL_CACHE_TTL_MS });
      return work;
    },

    // 封面路由极轻元数据（仅读取约 100 字节字段，绝不解压/读取整张线网 snapshot）
    async getCoverMeta(id) {
      await initialize();
      const now = Date.now();
      const cached = coverMetaCache.get(id);
      if (cached && cached.expiresAt > now) {
        return cached.meta;
      }
      let meta = null;
      if (pool) {
        const { rows } = await pool.query(
          `SELECT
             payload->>'visibility' AS visibility,
             (payload->'published' IS NOT NULL) AS has_published,
             payload->'published'->>'revision' AS revision,
             payload->'published'->>'baseMap' AS base_map
           FROM gallery_works
           WHERE id = $1
           LIMIT 1`,
          [id]
        );
        const row = rows[0];
        if (row && row.visibility === 'public' && row.has_published && row.revision) {
          meta = {
            visibility: row.visibility,
            hasPublished: true,
            revision: String(row.revision),
            baseMap: String(row.base_map || 'plain')
          };
        }
      } else {
        const work = json().gallery.works.find((w) => w.id === id);
        if (work && work.visibility === 'public' && work.published && work.published.revision) {
          meta = {
            visibility: work.visibility,
            hasPublished: true,
            revision: String(work.published.revision),
            baseMap: String(work.published.baseMap || 'plain')
          };
        }
      }
      if (meta) {
        if (coverMetaCache.size >= 256) {
          coverMetaCache.delete(coverMetaCache.keys().next().value);
        }
        coverMetaCache.set(id, { meta, expiresAt: now + PUBLIC_DETAIL_CACHE_TTL_MS });
      }
      return meta;
    },

    // 封面冷未命中时按需取封面源数据：amap 仅取已落库 cover SVG 字符串（不拉 snapshot），非 amap 取 published 生成矢量封面
    async getPublishedForCover(id, baseMap) {
      await initialize();
      if (pool) {
        if (baseMap === 'amap') {
          const { rows } = await pool.query(
            `SELECT
               payload->'published'->>'cover' AS cover,
               payload->'published'->>'baseMap' AS base_map,
               payload->'published'->>'revision' AS revision
             FROM gallery_works
             WHERE id = $1 AND payload->>'visibility' = 'public' AND payload->'published' IS NOT NULL
             LIMIT 1`,
            [id]
          );
          if (rows[0]?.cover) {
            return { baseMap: rows[0].base_map || 'amap', revision: rows[0].revision, cover: rows[0].cover };
          }
        }
        const { rows } = await pool.query(
          `SELECT payload->'published' AS published
           FROM gallery_works
           WHERE id = $1 AND payload->>'visibility' = 'public' AND payload->'published' IS NOT NULL
           LIMIT 1`,
          [id]
        );
        return rows[0]?.published || null;
      }
      const work = json().gallery.works.find((w) => w.id === id);
      if (!work?.published || work.visibility !== 'public') return null;
      return work.published;
    },

    async list(ownerId) {
      await initialize();
      if (!ownerId && publicListCache && publicListCache.expiresAt > Date.now()) {
        return publicListCache.items;
      }
      let items;
      if (pool) {
        const args = ownerId ? [ownerId] : [];
        items = (
          await pool.query(
            `SELECT (payload #- '{published,snapshot}' #- '{published,cover}' #- '{pending,snapshot}' #- '{pending,cover}') || jsonb_build_object('version', version, 'ownerId', owner_id) AS work
             FROM gallery_works
             ${ownerId ? 'WHERE owner_id = $1' : "WHERE payload->>'visibility' = 'public' AND payload->'published' IS NOT NULL"}`,
            args
          )
        ).rows.map((r) => r.work);
      } else {
        items = json().gallery.works
          .filter((w) => (ownerId ? w.ownerId === ownerId : w.visibility === 'public' && w.published))
          .map(compact);
      }
      if (!ownerId) {
        publicListCache = { items, expiresAt: Date.now() + PUBLIC_LIST_CACHE_TTL_MS };
      }
      return items;
    },

    async all() {
      await initialize();
      return pool
        ? (
            await pool.query(
              "SELECT (payload #- '{published,snapshot}' #- '{published,cover}' #- '{pending,snapshot}' #- '{pending,cover}') || jsonb_build_object('version', version) AS work FROM gallery_works"
            )
          ).rows.map((r) => r.work)
        : json().gallery.works.map(compact);
    },

    async insert(work) {
      await initialize();
      if (pool) {
        try {
          await pool.query('INSERT INTO gallery_works(id, owner_id, source_map_id, payload) VALUES($1, $2, $3, $4)', [
            work.id,
            work.ownerId,
            work.sourceMapId,
            work
          ]);
        } catch (e) {
          if (e.code === '23505') throw fail('该地图已提交作品，请在我的作品中更新', 409);
          throw e;
        }
      } else {
        const db = json();
        if (db.gallery.works.some((w) => w.ownerId === work.ownerId && w.sourceMapId === work.sourceMapId)) {
          throw fail('该地图已提交作品，请在我的作品中更新', 409);
        }
        db.gallery.works.push(work);
        write(db);
      }
      invalidateCaches(work.id);
      return work;
    },

    async update(work, version) {
      await initialize();
      const next = { ...work, version: version + 1, updatedAt: new Date().toISOString() };
      if (pool) {
        const r = await pool.query('UPDATE gallery_works SET payload = $1, version = version + 1 WHERE id = $2 AND version = $3', [
          next,
          work.id,
          version
        ]);
        if (!r.rowCount) throw fail('作品已更新，请刷新后重试', 409);
      } else {
        const db = json();
        const index = db.gallery.works.findIndex((w) => w.id === work.id && w.version === version);
        if (index < 0) throw fail('作品已更新，请刷新后重试', 409);
        db.gallery.works[index] = next;
        write(db);
      }
      invalidateCaches(work.id);
      return next;
    },

    // SQL 侧 GROUP BY 聚合点赞与收藏计数，避免热门作品把数千/数万条明细行拉入 Node 内存
    async reactions(ids, userId) {
      await initialize();
      const safeIds = Array.isArray(ids) ? ids.filter(Boolean) : [];
      const result = Object.fromEntries(safeIds.map((id) => [id, { likes: 0, saves: 0, liked: false, saved: false }]));
      if (!safeIds.length) return result;

      if (pool) {
        const uid = userId ? String(userId) : '';
        const { rows } = await pool.query(
          `SELECT
             work_id AS "workId",
             kind,
             COUNT(*)::int AS cnt,
             CASE WHEN $2::text <> '' THEN BOOL_OR(user_id = $2) ELSE FALSE END AS mine
           FROM gallery_reactions
           WHERE work_id = ANY($1::text[])
           GROUP BY work_id, kind`,
          [safeIds, uid]
        );
        for (const row of rows) {
          const entry = result[row.workId];
          if (!entry) continue;
          if (row.kind === 'like') {
            entry.likes = Number(row.cnt) || 0;
            entry.liked = Boolean(row.mine);
          } else if (row.kind === 'save') {
            entry.saves = Number(row.cnt) || 0;
            entry.saved = Boolean(row.mine);
          }
        }
        return result;
      }

      const idSet = new Set(safeIds);
      const rows = json().gallery.reactions.filter((r) => idSet.has(r.workId));
      for (const r of rows) {
        const entry = result[r.workId];
        if (!entry) continue;
        if (r.kind === 'like') {
          entry.likes += 1;
          if (userId && r.userId === userId) entry.liked = true;
        } else if (r.kind === 'save') {
          entry.saves += 1;
          if (userId && r.userId === userId) entry.saved = true;
        }
      }
      return result;
    },

    // 收藏页专用轻量索引查询（只返回当前用户收藏的 work_id 集合）
    async savedWorkIds(userId) {
      await initialize();
      if (!userId) return new Set();
      if (pool) {
        const { rows } = await pool.query(
          "SELECT work_id FROM gallery_reactions WHERE user_id = $1 AND kind = 'save'",
          [String(userId)]
        );
        return new Set(rows.map((r) => String(r.work_id)));
      }
      return new Set(
        json().gallery.reactions
          .filter((r) => r.userId === String(userId) && r.kind === 'save')
          .map((r) => String(r.workId))
      );
    },

    async react(workId, userId, kind, active) {
      await initialize();
      if (pool) {
        if (active) {
          await pool.query(
            'INSERT INTO gallery_reactions(work_id, user_id, kind) VALUES($1, $2, $3) ON CONFLICT DO NOTHING',
            [workId, userId, kind]
          );
        } else {
          await pool.query('DELETE FROM gallery_reactions WHERE work_id = $1 AND user_id = $2 AND kind = $3', [
            workId,
            userId,
            kind
          ]);
        }
      } else {
        const db = json();
        db.gallery.reactions = db.gallery.reactions.filter(
          (r) => !(r.workId === workId && r.userId === userId && r.kind === kind)
        );
        if (active) db.gallery.reactions.push({ workId, userId, kind });
        write(db);
      }
      return (await this.reactions([workId], userId))[workId];
    },

    async report(workId, userId, payload) {
      await initialize();
      const id = crypto.randomUUID();
      if (pool) {
        await pool.query(
          'INSERT INTO gallery_reports(id, work_id, user_id, payload) VALUES($1, $2, $3, $4) ON CONFLICT(work_id, user_id) DO NOTHING',
          [id, workId, userId, payload]
        );
      } else {
        const db = json();
        if (!db.gallery.reports.some((r) => r.workId === workId && r.userId === userId)) {
          db.gallery.reports.push({ id, workId, userId, payload });
          write(db);
        }
      }
    },

    async reports() {
      await initialize();
      return pool
        ? (await pool.query('SELECT id, work_id AS "workId", payload FROM gallery_reports')).rows
        : json().gallery.reports.map(({ id, workId, payload }) => ({ id, workId, payload }));
    },

    async resolveReport(id) {
      await initialize();
      if (pool) {
        await pool.query("UPDATE gallery_reports SET payload = jsonb_set(payload, '{resolved}', 'true') WHERE id = $1", [id]);
      } else {
        const db = json();
        const r = db.gallery.reports.find((item) => item.id === id);
        if (r) {
          r.payload.resolved = true;
          write(db);
        }
      }
    },

    async origin(mapId, userId) {
      await initialize();
      return pool
        ? (await pool.query('SELECT origin FROM gallery_origins WHERE map_id = $1 AND user_id = $2', [mapId, userId])).rows[0]
            ?.origin
        : json().gallery.origins.find((o) => o.mapId === mapId && o.userId === userId)?.origin;
    },

    async setOrigin(mapId, userId, origin) {
      await initialize();
      if (pool) {
        await pool.query('INSERT INTO gallery_origins(map_id, user_id, origin) VALUES($1, $2, $3) ON CONFLICT DO NOTHING', [
          mapId,
          userId,
          origin
        ]);
      } else {
        const db = json();
        if (!db.gallery.origins.some((o) => o.mapId === mapId)) {
          db.gallery.origins.push({ mapId, userId, origin });
          write(db);
        }
      }
    }
  };
};
