const fs = require('fs');
const crypto = require('crypto');
const { DEFAULT_MAP_SETTINGS, normalizeMapSettings } = require('./mapSettings');
const { normalizeProOpsDocument } = require('./proOps');

function createStorage({ pgPool, dataDir, dbPath, violationKeepMs }) {
  const DATA_DIR = dataDir;
  const DB_PATH = dbPath;
  const VIOLATION_KEEP_MS = violationKeepMs;
  let pgReadyPromise = null;

  function ensureJsonDb() {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(DB_PATH)) {
      fs.writeFileSync(
        DB_PATH,
        JSON.stringify(
          { users: [], maps: [], map_pro_ops: {}, bans: [], rate_violations: [], email_tokens: [], seq: { user: 1, map: 1 } },
          null,
          2
        ),
        'utf8'
      );
    }
  }

  function readJsonDb() {
    ensureJsonDb();
    const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    db.users = Array.isArray(db.users) ? db.users : [];
    db.maps = Array.isArray(db.maps) ? db.maps : [];
    db.map_pro_ops = db.map_pro_ops && typeof db.map_pro_ops === 'object' && !Array.isArray(db.map_pro_ops) ? db.map_pro_ops : {};
    // bans / rate_violations / email_tokens 在 dev JSON 模式下也保存，跨重启不丢
    db.bans = Array.isArray(db.bans) ? db.bans : [];
    db.rate_violations = Array.isArray(db.rate_violations) ? db.rate_violations : [];
    db.email_tokens = Array.isArray(db.email_tokens) ? db.email_tokens : [];
    // 给老用户补 email / emailVerified / tokenVersion 字段，迁移到强制升级路径与会话撤销
    db.users.forEach(u => {
      if (typeof u.email !== 'string') u.email = '';
      if (typeof u.emailVerified !== 'boolean') u.emailVerified = false;
      u.tokenVersion = normalizeRevision(u.tokenVersion);
    });
    db.seq = db.seq || { user: 1, map: 1 };
    return db;
  }

  function writeJsonDb(db) {
    ensureJsonDb();
    const tmp = `${DB_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
    fs.renameSync(tmp, DB_PATH);
  }

  function generateId() {
    return `${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  }

  function toIsoDate(value) {
    return value ? new Date(value).toISOString() : new Date().toISOString();
  }

  function normalizePhone(value) {
    return String(value || '').replace(/\s+/g, '').trim();
  }

  function sanitizeUser(user) {
    return {
      id: user.id,
      phone: user.phone || '',
      email: user.email || '',
      emailVerified: !!user.emailVerified,
      username: user.username,
      avatar: user.avatar || ''
    };
  }

  function rowToUser(row) {
    if (!row) return null;
    return {
      id: String(row.id),
      phone: row.phone || '',
      email: row.email || '',
      emailVerified: !!row.email_verified,
      username: row.username,
      passwordHash: row.password_hash,
      avatar: row.avatar || '',
      tokenVersion: normalizeRevision(row.token_version),
      createdAt: toIsoDate(row.created_at),
      lastActiveAt: row.last_active_at ? toIsoDate(row.last_active_at) : null,
      registerSource: row.register_source || '',
      registerSourceDetail: row.register_source_detail || '',
      registerLanding: row.register_landing || '',
      registerPlatform: row.register_platform || ''
    };
  }

  function normalizeEmail(value) {
    return String(value || '').trim().toLowerCase();
  }

  // 邮件 token 原值 → DB 存的 hash。token 本身从 emails 发出后我们手里不留明文。
  function hashToken(rawToken) {
    return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
  }
  function generateEmailTokenRaw() {
    return crypto.randomBytes(32).toString('hex');
  }

  function buildGuestDraftMapId(userId, clientDraftId) {
    if (!clientDraftId) return null;
    return `guest_${crypto.createHash('sha256').update(`${userId}:${clientDraftId}`).digest('hex')}`;
  }

  function normalizeRevision(value) {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 ? n : 1;
  }

  function buildJsonMapMeta(map) {
    return {
      id: map.id,
      name: map.name,
      createdAt: map.createdAt,
      updatedAt: map.updatedAt,
      revision: normalizeRevision(map.revision),
      lineCount: Array.isArray(map.lines) ? map.lines.length : 0,
      stationCount: Array.isArray(map.stations) ? map.stations.filter(s => s?.kind !== 'junction').length : 0,
      sectionCount: Array.isArray(map.sections) ? map.sections.length : 0
    };
  }

  function rowToMap(row) {
    if (!row) return null;
    return {
      id: String(row.id),
      userId: String(row.user_id),
      name: row.name,
      lines: row.lines || [],
      stations: row.stations || [],
      sections: row.sections || [],
      mapSettings: normalizeMapSettings(row.map_settings),
      createdAt: toIsoDate(row.created_at),
      updatedAt: toIsoDate(row.updated_at),
      revision: normalizeRevision(row.revision)
    };
  }

  async function ensurePgSchema() {
    if (!pgPool) return;
    if (!pgReadyPromise) {
      pgReadyPromise = pgPool.query(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          phone TEXT NOT NULL,
          username TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          avatar TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        -- 邮箱迁移：老 schema 没有 email 字段，IF NOT EXISTS 保证可重入。
        -- email 在已设置时唯一；'' 视为未设置（用唯一 partial index 兼容）。
        ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '';
        ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ;
        CREATE INDEX IF NOT EXISTS users_last_active_idx ON users(last_active_at DESC);
        ALTER TABLE users ADD COLUMN IF NOT EXISTS register_source TEXT NOT NULL DEFAULT '';
        ALTER TABLE users ADD COLUMN IF NOT EXISTS register_source_detail TEXT NOT NULL DEFAULT '';
        ALTER TABLE users ADD COLUMN IF NOT EXISTS register_landing TEXT NOT NULL DEFAULT '';
        ALTER TABLE users ADD COLUMN IF NOT EXISTS register_platform TEXT NOT NULL DEFAULT '';
        CREATE INDEX IF NOT EXISTS users_register_source_idx ON users(register_source) WHERE register_source <> '';
        -- phone 从必填变可选：新用户走纯邮箱注册，phone 留空字符串。
        ALTER TABLE users ALTER COLUMN phone DROP NOT NULL;
        ALTER TABLE users ALTER COLUMN phone SET DEFAULT '';
        -- 历史遗留：phone 早期是唯一主标识，老 CREATE TABLE 留下的 users_phone_key
        -- 唯一约束会让第二个 phone='' 的纯邮箱用户注册时撞唯一键。幂等清掉它，
        -- phone 的唯一性现在不再要求（邮箱才是主标识，见 users_email_unique_idx）。
        ALTER TABLE users DROP CONSTRAINT IF EXISTS users_phone_key;
        CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique_idx
          ON users(LOWER(email)) WHERE email <> '';
        CREATE INDEX IF NOT EXISTS users_phone_idx ON users(phone) WHERE phone <> '';

        -- 邮件 token 表：用于 verify 和 reset 两种用途。
        -- token_hash 存 SHA256(raw_token)，原 token 只在邮件中出现；
        -- 即使数据库泄露也无法直接拿来重置别人密码。
        CREATE TABLE IF NOT EXISTS email_tokens (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          type TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          expires_at TIMESTAMPTZ NOT NULL,
          used_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS email_tokens_user_type_idx
          ON email_tokens(user_id, type, expires_at DESC);

        CREATE TABLE IF NOT EXISTS maps (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          lines JSONB NOT NULL DEFAULT '[]'::jsonb,
          stations JSONB NOT NULL DEFAULT '[]'::jsonb,
          sections JSONB NOT NULL DEFAULT '[]'::jsonb,
          map_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
          revision INTEGER NOT NULL DEFAULT 1,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        ALTER TABLE maps ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;
        CREATE INDEX IF NOT EXISTS maps_user_updated_idx ON maps(user_id, updated_at DESC);

        -- 专业运营模式旁路表：与 maps 主表物理隔离，普通绘图加载/保存零读写开销
        CREATE TABLE IF NOT EXISTS map_pro_ops (
          map_id TEXT PRIMARY KEY REFERENCES maps(id) ON DELETE CASCADE,
          schema_version INT NOT NULL DEFAULT 1,
          pro_ops JSONB NOT NULL DEFAULT '{}'::jsonb,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        -- 速率限制相关：违规事件流水 + 当前生效封禁
        CREATE TABLE IF NOT EXISTS rate_violations (
          id TEXT PRIMARY KEY,
          scope TEXT NOT NULL,
          key TEXT NOT NULL,
          occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS rate_violations_key_time_idx
          ON rate_violations(key, occurred_at DESC);

        CREATE TABLE IF NOT EXISTS bans (
          id TEXT PRIMARY KEY,
          key TEXT NOT NULL,
          reason TEXT NOT NULL,
          banned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          unban_at TIMESTAMPTZ NOT NULL,
          created_by TEXT NOT NULL DEFAULT 'system'
        );
        CREATE INDEX IF NOT EXISTS bans_key_unban_idx ON bans(key, unban_at DESC);
      `);
    }
    await pgReadyPromise;
  }

  const storage = {
    async findUserByPhone(phone) {
      if (!phone) return null;
      if (pgPool) {
        await ensurePgSchema();
        const { rows } = await pgPool.query("SELECT * FROM users WHERE phone = $1 AND phone <> '' LIMIT 1", [phone]);
        return rowToUser(rows[0]);
      }
      const db = readJsonDb();
      return db.users.find(user => normalizePhone(user.phone) === phone && user.phone) || null;
    },

    async findUserByEmail(email) {
      const e = normalizeEmail(email);
      if (!e) return null;
      if (pgPool) {
        await ensurePgSchema();
        const { rows } = await pgPool.query("SELECT * FROM users WHERE LOWER(email) = $1 AND email <> '' LIMIT 1", [e]);
        return rowToUser(rows[0]);
      }
      const db = readJsonDb();
      return db.users.find(user => normalizeEmail(user.email) === e && user.email) || null;
    },

    async findUserById(userId) {
      if (pgPool) {
        await ensurePgSchema();
        const { rows } = await pgPool.query('SELECT * FROM users WHERE id = $1 LIMIT 1', [userId]);
        return rowToUser(rows[0]);
      }
      const db = readJsonDb();
      return db.users.find(user => user.id === userId) || null;
    },

    // 鉴权热路径专用：只取 4 字节 token_version，避免每 15s 刷新缓存时把最大 200KB 的 base64 头像从库里拉出来
    async findUserTokenVersion(userId) {
      if (!userId) return null;
      if (pgPool) {
        await ensurePgSchema();
        const { rows } = await pgPool.query('SELECT token_version FROM users WHERE id = $1 LIMIT 1', [userId]);
        if (!rows[0]) return null;
        return normalizeRevision(rows[0].token_version);
      }
      const db = readJsonDb();
      const user = db.users.find(item => item.id === userId);
      return user ? normalizeRevision(user.tokenVersion) : null;
    },

    // 轻量用户基础信息（不含 avatar 与 password_hash），用于会话校验、会员档位解析、管理员权限判定等高频路径
    async findUserAuthSummary(userId) {
      if (!userId) return null;
      if (pgPool) {
        await ensurePgSchema();
        const { rows } = await pgPool.query(
          'SELECT id, phone, email, email_verified, username, token_version, created_at, last_active_at FROM users WHERE id = $1 LIMIT 1',
          [userId]
        );
        const row = rows[0];
        if (!row) return null;
        return {
          id: String(row.id),
          phone: row.phone || '',
          email: row.email || '',
          emailVerified: !!row.email_verified,
          username: row.username,
          avatar: '',
          tokenVersion: normalizeRevision(row.token_version),
          createdAt: toIsoDate(row.created_at),
          lastActiveAt: row.last_active_at ? toIsoDate(row.last_active_at) : null
        };
      }
      const db = readJsonDb();
      const user = db.users.find(item => item.id === userId);
      if (!user) return null;
      return {
        id: user.id,
        phone: user.phone || '',
        email: user.email || '',
        emailVerified: !!user.emailVerified,
        username: user.username,
        avatar: '',
        tokenVersion: normalizeRevision(user.tokenVersion),
        createdAt: user.createdAt,
        lastActiveAt: user.lastActiveAt || null
      };
    },

    async createUser({
      phone = '',
      email = '',
      username,
      passwordHash,
      emailVerified = false,
      registerSource = '',
      registerSourceDetail = '',
      registerLanding = '',
      registerPlatform = ''
    }) {
      const now = new Date().toISOString();
      const normalizedEmail = normalizeEmail(email);
      const src = String(registerSource || '').slice(0, 32);
      const srcDetail = String(registerSourceDetail || '').slice(0, 64);
      const srcLanding = String(registerLanding || '').slice(0, 32);
      const srcPlatform = String(registerPlatform || '').slice(0, 32);
      if (pgPool) {
        await ensurePgSchema();
        const id = generateId();
        const { rows } = await pgPool.query(
          `INSERT INTO users (
             id, phone, email, email_verified, username, password_hash, avatar,
             created_at, last_active_at, register_source, register_source_detail, register_landing, register_platform
           )
           VALUES ($1, $2, $3, $4, $5, $6, '', $7, $7, $8, $9, $10, $11)
           RETURNING *`,
          [id, phone, normalizedEmail, emailVerified, username, passwordHash, now, src, srcDetail, srcLanding, srcPlatform]
        );
        return rowToUser(rows[0]);
      }

      const db = readJsonDb();
      const user = {
        id: String(db.seq.user++),
        phone,
        email: normalizedEmail,
        emailVerified,
        username,
        passwordHash,
        avatar: '',
        tokenVersion: 1,
        createdAt: now,
        lastActiveAt: now,
        ...(src ? { registerSource: src } : {}),
        ...(srcDetail ? { registerSourceDetail: srcDetail } : {}),
        ...(srcLanding ? { registerLanding: srcLanding } : {}),
        ...(srcPlatform ? { registerPlatform: srcPlatform } : {})
      };
      db.users.push(user);
      writeJsonDb(db);
      return user;
    },

    async updateUser(userId, updates) {
      if (pgPool) {
        await ensurePgSchema();
        const setClauses = [];
        const params = [userId];
        const pushParam = (val) => {
          params.push(val);
          return `$${params.length}`;
        };
        if (updates.username !== undefined) {
          setClauses.push(`username = ${pushParam(updates.username)}`);
        }
        if (updates.avatar !== undefined) {
          setClauses.push(`avatar = ${pushParam(updates.avatar)}`);
        }
        if (updates.passwordHash !== undefined) {
          setClauses.push(`password_hash = ${pushParam(updates.passwordHash)}`);
        }
        if (updates.email !== undefined) {
          setClauses.push(`email = ${pushParam(normalizeEmail(updates.email))}`);
        }
        if (updates.emailVerified !== undefined) {
          setClauses.push(`email_verified = ${pushParam(!!updates.emailVerified)}`);
        }
        if (updates.bumpTokenVersion) {
          setClauses.push('token_version = COALESCE(token_version, 1) + 1');
        } else if (updates.tokenVersion !== undefined) {
          setClauses.push(`token_version = ${pushParam(normalizeRevision(updates.tokenVersion))}`);
        }
        if (setClauses.length === 0) {
          return this.findUserById(userId);
        }
        const { rows } = await pgPool.query(
          `UPDATE users
           SET ${setClauses.join(', ')}
           WHERE id = $1
           RETURNING *`,
          params
        );
        return rowToUser(rows[0]);
      }

      const db = readJsonDb();
      const user = db.users.find(item => item.id === userId);
      if (!user) return null;
      const patch = { ...updates };
      if (patch.email !== undefined) patch.email = normalizeEmail(patch.email);
      if (patch.bumpTokenVersion) {
        patch.tokenVersion = normalizeRevision(user.tokenVersion) + 1;
        delete patch.bumpTokenVersion;
      }
      Object.assign(user, patch);
      writeJsonDb(db);
      return user;
    },

    async deleteUser(userId) {
      if (!userId) return false;
      if (pgPool) {
        await ensurePgSchema();
        const res = await pgPool.query('DELETE FROM users WHERE id = $1', [userId]);
        return res.rowCount > 0;
      }
      const db = readJsonDb();
      const targetId = String(userId);
      const idx = db.users.findIndex(item => String(item.id) === targetId);
      if (idx < 0) return false;
      db.users.splice(idx, 1);
      // 与 PostgreSQL ON DELETE CASCADE 保持完全一致：级联清理全部用户归属数据
      db.email_tokens = db.email_tokens.filter(t => String(t.userId) !== targetId);
      const ownedMapIds = new Set(db.maps.filter(m => String(m.userId) === targetId).map(m => String(m.id)));
      db.maps = db.maps.filter(m => String(m.userId) !== targetId);
      if (db.map_pro_ops && typeof db.map_pro_ops === 'object') {
        ownedMapIds.forEach((mid) => { delete db.map_pro_ops[mid]; });
      }
      if (db.user_entitlements && typeof db.user_entitlements === 'object') {
        delete db.user_entitlements[targetId];
      }
      if (Array.isArray(db.invite_redemptions)) {
        db.invite_redemptions = db.invite_redemptions.filter(r => String(r.userId ?? r.user_id ?? '') !== targetId);
      }
      if (Array.isArray(db.user_feedback)) {
        db.user_feedback = db.user_feedback.filter(f => String(f.userId || '') !== targetId);
      }
      if (db.analytics_daily_active_users && typeof db.analytics_daily_active_users === 'object' && !Array.isArray(db.analytics_daily_active_users)) {
        for (const day of Object.keys(db.analytics_daily_active_users)) {
          if (Array.isArray(db.analytics_daily_active_users[day])) {
            db.analytics_daily_active_users[day] = db.analytics_daily_active_users[day].filter(uid => String(uid) !== targetId);
            if (db.analytics_daily_active_users[day].length === 0) {
              delete db.analytics_daily_active_users[day];
            }
          }
        }
      }
      if (db.gallery && typeof db.gallery === 'object') {
        if (Array.isArray(db.gallery.reactions)) {
          db.gallery.reactions = db.gallery.reactions.filter(r => String(r.userId || '') !== targetId);
        }
        if (Array.isArray(db.gallery.reports)) {
          db.gallery.reports = db.gallery.reports.filter(r => String(r.userId || '') !== targetId);
        }
        if (Array.isArray(db.gallery.origins)) {
          db.gallery.origins = db.gallery.origins.filter(o => String(o.userId || '') !== targetId && !ownedMapIds.has(String(o.mapId || '')));
        }
      }
      writeJsonDb(db);
      return true;
    },

    // ── 邮件 token CRUD ────────────────────────────────────────────────────
    // 一个用户一类型最多保留 1 个有效 token：新建时先把同用户同类型的旧 token 失效
    // （used_at=now）—— 避免攻击者在重发后还能用上一次的旧链接。
    async createEmailToken(userId, type, ttlMs) {
      const raw = generateEmailTokenRaw();
      const tokenHash = hashToken(raw);
      const now = new Date();
      const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
      const id = generateId();
      try {
        if (pgPool) {
          await ensurePgSchema();
          await pgPool.query(
            'UPDATE email_tokens SET used_at = NOW() WHERE user_id = $1 AND type = $2 AND used_at IS NULL',
            [userId, type]
          );
          await pgPool.query(
            'INSERT INTO email_tokens (id, user_id, type, token_hash, expires_at) VALUES ($1, $2, $3, $4, $5)',
            [id, userId, type, tokenHash, expiresAt]
          );
          return raw;
        }
        const db = readJsonDb();
        db.email_tokens.forEach(t => {
          if (t.userId === userId && t.type === type && !t.usedAt) t.usedAt = now.toISOString();
        });
        db.email_tokens.push({ id, userId, type, tokenHash, expiresAt, usedAt: null, createdAt: now.toISOString() });
        writeJsonDb(db);
        return raw;
      } catch (e) {
        console.error('[email_token] create failed', e);
        throw e;
      }
    },

    async consumeEmailToken(rawToken, type) {
      if (!rawToken) return null;
      const tokenHash = hashToken(rawToken);
      const now = new Date().toISOString();
      if (pgPool) {
        await ensurePgSchema();
        const { rows } = await pgPool.query(
          `UPDATE email_tokens
           SET used_at = NOW()
           WHERE token_hash = $1
             AND type = $2
             AND used_at IS NULL
             AND expires_at >= NOW()
           RETURNING user_id, type`,
          [tokenHash, type]
        );
        const row = rows[0];
        if (!row) return null;
        return { userId: String(row.user_id), type: row.type };
      }
      const db = readJsonDb();
      const token = db.email_tokens.find(t => t.tokenHash === tokenHash && t.type === type);
      if (!token) return null;
      if (token.usedAt) return null;
      if (token.expiresAt < now) return null;
      token.usedAt = now;
      writeJsonDb(db);
      return { userId: token.userId, type: token.type };
    },

    async cleanupExpiredEmailTokens() {
      const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      try {
        if (pgPool) {
          await ensurePgSchema();
          await pgPool.query('DELETE FROM email_tokens WHERE expires_at < $1', [cutoff]);
          return;
        }
        const db = readJsonDb();
        const before = db.email_tokens.length;
        db.email_tokens = db.email_tokens.filter(t => t.expiresAt >= cutoff);
        if (db.email_tokens.length !== before) writeJsonDb(db);
      } catch (e) {
        console.error('[email_token] cleanup failed', e);
      }
    },

    async listMaps(userId) {
      if (pgPool) {
        await ensurePgSchema();
        // 用 jsonb_array_length 在数据库侧直接拿到三个 array 字段的长度，
        // 比把整张 map 拉回应用层再 .length 便宜得多。
        const { rows } = await pgPool.query(
          `SELECT id, name, created_at, updated_at, COALESCE(revision, 1) AS revision,
                  jsonb_array_length(COALESCE(lines, '[]'::jsonb))    AS line_count,
                  COALESCE((SELECT count(*) FROM jsonb_array_elements(COALESCE(stations, '[]'::jsonb)) elem WHERE COALESCE(elem->>'kind', 'station') <> 'junction'), 0) AS station_count,
                  jsonb_array_length(COALESCE(sections, '[]'::jsonb)) AS section_count
           FROM maps
           WHERE user_id = $1
           ORDER BY updated_at DESC`,
          [userId]
        );
        return rows.map(row => ({
          id: String(row.id),
          name: row.name,
          createdAt: toIsoDate(row.created_at),
          updatedAt: toIsoDate(row.updated_at),
          revision: normalizeRevision(row.revision),
          lineCount: Number(row.line_count) || 0,
          stationCount: Number(row.station_count) || 0,
          sectionCount: Number(row.section_count) || 0
        }));
      }

      const db = readJsonDb();
      return db.maps
        .filter(map => map.userId === userId)
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
        .map(map => buildJsonMapMeta(map));
    },

    async getMapMeta(userId, mapId) {
      if (pgPool) {
        await ensurePgSchema();
        const { rows } = await pgPool.query(
          `SELECT id, name, created_at, updated_at, COALESCE(revision, 1) AS revision,
                  jsonb_array_length(COALESCE(lines, '[]'::jsonb))    AS line_count,
                  COALESCE((SELECT count(*) FROM jsonb_array_elements(COALESCE(stations, '[]'::jsonb)) elem WHERE COALESCE(elem->>'kind', 'station') <> 'junction'), 0) AS station_count,
                  jsonb_array_length(COALESCE(sections, '[]'::jsonb)) AS section_count
           FROM maps
           WHERE id = $1 AND user_id = $2
           LIMIT 1`,
          [mapId, userId]
        );
        const row = rows[0];
        if (!row) return null;
        return {
          id: String(row.id),
          name: row.name,
          createdAt: toIsoDate(row.created_at),
          updatedAt: toIsoDate(row.updated_at),
          revision: normalizeRevision(row.revision),
          lineCount: Number(row.line_count) || 0,
          stationCount: Number(row.station_count) || 0,
          sectionCount: Number(row.section_count) || 0
        };
      }

      const db = readJsonDb();
      const map = db.maps.find(item => item.id === mapId && item.userId === userId);
      return map ? buildJsonMapMeta(map) : null;
    },

    async getMap(userId, mapId) {
      if (pgPool) {
        await ensurePgSchema();
        const { rows } = await pgPool.query('SELECT * FROM maps WHERE id = $1 AND user_id = $2 LIMIT 1', [mapId, userId]);
        return rowToMap(rows[0]);
      }

      const db = readJsonDb();
      const map = db.maps.find(item => item.id === mapId && item.userId === userId);
      return map
        ? { ...map, revision: normalizeRevision(map.revision), mapSettings: normalizeMapSettings(map.mapSettings) }
        : null;
    },

    async findMapByClientDraftId(userId, clientDraftId) {
      const importId = buildGuestDraftMapId(userId, clientDraftId);
      if (!importId) return null;
      if (pgPool) {
        await ensurePgSchema();
        const { rows } = await pgPool.query(
          `SELECT id, name, created_at, updated_at, COALESCE(revision, 1) AS revision
           FROM maps
           WHERE id = $1 AND user_id = $2
           LIMIT 1`,
          [importId, userId]
        );
        const row = rows[0];
        if (!row) return null;
        return {
          id: String(row.id),
          name: row.name,
          createdAt: toIsoDate(row.created_at),
          updatedAt: toIsoDate(row.updated_at),
          revision: normalizeRevision(row.revision)
        };
      }
      const db = readJsonDb();
      const existing = db.maps.find(map => map.id === importId && map.userId === userId);
      if (!existing) return null;
      return {
        id: existing.id,
        name: existing.name,
        createdAt: existing.createdAt,
        updatedAt: existing.updatedAt,
        revision: normalizeRevision(existing.revision)
      };
    },

    async createMap(userId, { name, lines, stations, sections, mapSettings, clientDraftId, proOps, copyProOpsFromMapId }) {
      const now = new Date().toISOString();
      const normalizedMapSettings = normalizeMapSettings(mapSettings || DEFAULT_MAP_SETTINGS);
      const mapName = String(name).trim() || '未命名地图';
      const explicitProOps =
        proOps && typeof proOps === 'object' && !Array.isArray(proOps)
          ? normalizeProOpsDocument(proOps)
          : null;
      // A guest draft has one stable, account-scoped ID across retries and reloads.
      const importId = buildGuestDraftMapId(userId, clientDraftId);

      if (pgPool) {
        await ensurePgSchema();
        const id = importId || generateId();
        const client = await pgPool.connect();
        try {
          await client.query('BEGIN');
          let proOpsToWrite = explicitProOps;
          if (!proOpsToWrite && copyProOpsFromMapId) {
            const ownSrc = await client.query(
              'SELECT 1 FROM maps WHERE id = $1 AND user_id = $2 LIMIT 1',
              [copyProOpsFromMapId, userId]
            );
            if (ownSrc.rowCount > 0) {
              const srcPro = await client.query(
                'SELECT pro_ops FROM map_pro_ops WHERE map_id = $1 LIMIT 1',
                [copyProOpsFromMapId]
              );
              if (srcPro.rows[0]?.pro_ops) {
                proOpsToWrite = normalizeProOpsDocument(srcPro.rows[0].pro_ops);
              }
            }
          }
          // 首次创建严格幂等：相同 clientDraftId 重试时绝不覆写其他设备后续编辑，直接返回已有记录。
          const inserted = await client.query(
            `INSERT INTO maps (id, user_id, name, lines, stations, sections, map_settings, revision, created_at, updated_at)
             VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, 1, $8, $9)
             ON CONFLICT (id) DO NOTHING
             RETURNING id, name, created_at, updated_at, revision`,
            [
              id,
              userId,
              mapName,
              JSON.stringify(lines),
              JSON.stringify(stations),
              JSON.stringify(sections),
              JSON.stringify(normalizedMapSettings),
              now,
              now
            ]
          );
          let row = inserted.rows[0];
          const didInsert = Boolean(row);
          if (!row) {
            const existingRes = await client.query(
              `SELECT id, name, created_at, updated_at, COALESCE(revision, 1) AS revision
               FROM maps
               WHERE id = $1 AND user_id = $2
               LIMIT 1`,
              [id, userId]
            );
            row = existingRes.rows[0];
            if (!row) {
              throw new Error('创建地图时发生标识冲突，请重试');
            }
          }
          if (didInsert && proOpsToWrite) {
            await client.query(
              `INSERT INTO map_pro_ops (map_id, schema_version, pro_ops, updated_at)
               VALUES ($1, 1, $2::jsonb, $3)
               ON CONFLICT (map_id) DO NOTHING`,
              [String(row.id), JSON.stringify(proOpsToWrite), now]
            );
          }
          await client.query('COMMIT');
          return {
            id: String(row.id),
            name: row.name,
            createdAt: toIsoDate(row.created_at),
            updatedAt: toIsoDate(row.updated_at),
            revision: normalizeRevision(row.revision),
            ...(didInsert ? {} : { deduplicated: true })
          };
        } catch (err) {
          try { await client.query('ROLLBACK'); } catch { /* ignore */ }
          throw err;
        } finally {
          client.release();
        }
      }

      const db = readJsonDb();
      const existing = importId ? db.maps.find(map => map.id === importId && map.userId === userId) : null;
      if (existing) {
        return {
          ...buildJsonMapMeta(existing),
          deduplicated: true
        };
      }
      let proOpsToWrite = explicitProOps;
      if (!proOpsToWrite && copyProOpsFromMapId) {
        const srcOwned = db.maps.some(m => m.id === copyProOpsFromMapId && m.userId === userId);
        const srcRecord = srcOwned && db.map_pro_ops ? db.map_pro_ops[copyProOpsFromMapId] : null;
        if (srcRecord?.proOps) {
          proOpsToWrite = normalizeProOpsDocument(srcRecord.proOps);
        }
      }
      const map = {
        id: importId || String(db.seq.map++),
        userId,
        name: mapName,
        lines,
        stations,
        sections,
        mapSettings: normalizedMapSettings,
        revision: 1,
        createdAt: now,
        updatedAt: now
      };
      db.maps.push(map);
      if (proOpsToWrite) {
        db.map_pro_ops[map.id] = { schemaVersion: 1, proOps: proOpsToWrite, updatedAt: now };
      }
      writeJsonDb(db);
      return { id: map.id, name: map.name, createdAt: now, updatedAt: now, revision: 1 };
    },

    async updateMap(userId, mapId, updates) {
      const forceOverwrite = Boolean(updates?.forceOverwrite);
      const hasExpectedRevision =
        !forceOverwrite &&
        updates?.expectedRevision !== undefined &&
        updates?.expectedRevision !== null;
      const expectedRevision = hasExpectedRevision ? Number(updates.expectedRevision) : null;
      const hasExpectedUpdatedAt =
        !forceOverwrite &&
        !hasExpectedRevision &&
        typeof updates?.expectedUpdatedAt === 'string' &&
        updates.expectedUpdatedAt.trim().length > 0;
      const explicitProOps =
        updates?.proOps && typeof updates.proOps === 'object' && !Array.isArray(updates.proOps)
          ? normalizeProOpsDocument(updates.proOps)
          : null;

      if (pgPool) {
        await ensurePgSchema();
        const client = await pgPool.connect();
        try {
          await client.query('BEGIN');
          const curRes = await client.query(
            'SELECT * FROM maps WHERE id = $1 AND user_id = $2 LIMIT 1 FOR UPDATE',
            [mapId, userId]
          );
          const current = rowToMap(curRes.rows[0]);
          if (!current) {
            await client.query('ROLLBACK');
            return null;
          }
          const next = {
            name: typeof updates.name === 'string' && updates.name.trim() ? updates.name.trim() : current.name,
            lines: Array.isArray(updates.lines) ? updates.lines : current.lines,
            stations: Array.isArray(updates.stations) ? updates.stations : current.stations,
            sections: Array.isArray(updates.sections) ? updates.sections : current.sections,
            mapSettings: updates.mapSettings ? normalizeMapSettings(updates.mapSettings) : current.mapSettings
          };
          const now = new Date().toISOString();
          const params = [
            mapId,
            userId,
            next.name,
            JSON.stringify(next.lines),
            JSON.stringify(next.stations),
            JSON.stringify(next.sections),
            JSON.stringify(next.mapSettings),
            now
          ];
          let guardSql = '';
          if (hasExpectedRevision) {
            params.push(expectedRevision);
            guardSql = ' AND COALESCE(revision, 1) = $9';
          } else if (hasExpectedUpdatedAt) {
            const parsedMs = Date.parse(updates.expectedUpdatedAt);
            if (!Number.isFinite(parsedMs)) {
              await client.query('ROLLBACK');
              const latestMeta = await this.getMapMeta(userId, mapId);
              return latestMeta ? { conflict: true, serverMap: latestMeta } : null;
            }
            params.push(new Date(parsedMs).toISOString());
            guardSql = " AND date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', $9::timestamptz)";
          }
          const { rows } = await client.query(
            `UPDATE maps
             SET name = $3,
                 lines = $4::jsonb,
                 stations = $5::jsonb,
                 sections = $6::jsonb,
                 map_settings = $7::jsonb,
                 updated_at = $8,
                 revision = COALESCE(revision, 1) + 1
             WHERE id = $1 AND user_id = $2${guardSql}
             RETURNING id, name, created_at, updated_at, revision`,
            params
          );
          const row = rows[0];
          if (!row) {
            await client.query('ROLLBACK');
            const latestMeta = await this.getMapMeta(userId, mapId);
            return latestMeta ? { conflict: true, serverMap: latestMeta } : null;
          }
          if (explicitProOps) {
            await client.query(
              `INSERT INTO map_pro_ops (map_id, schema_version, pro_ops, updated_at)
               VALUES ($1, 1, $2::jsonb, $3)
               ON CONFLICT (map_id) DO UPDATE SET
                 schema_version = 1,
                 pro_ops = EXCLUDED.pro_ops,
                 updated_at = EXCLUDED.updated_at`,
              [String(row.id), JSON.stringify(explicitProOps), now]
            );
          }
          await client.query('COMMIT');
          return {
            id: String(row.id),
            name: row.name,
            createdAt: toIsoDate(row.created_at),
            updatedAt: toIsoDate(row.updated_at),
            revision: normalizeRevision(row.revision)
          };
        } catch (err) {
          try { await client.query('ROLLBACK'); } catch { /* ignore */ }
          throw err;
        } finally {
          client.release();
        }
      }

      const db = readJsonDb();
      const map = db.maps.find(item => item.id === mapId && item.userId === userId);
      if (!map) return null;
      const currentRevision = normalizeRevision(map.revision);
      if (hasExpectedRevision && currentRevision !== expectedRevision) {
        return { conflict: true, serverMap: buildJsonMapMeta(map) };
      }
      if (hasExpectedUpdatedAt) {
        const expectedMs = Date.parse(updates.expectedUpdatedAt);
        const actualMs = Date.parse(map.updatedAt);
        if (!Number.isFinite(expectedMs) || Math.abs(actualMs - expectedMs) > 1) {
          return { conflict: true, serverMap: buildJsonMapMeta(map) };
        }
      }
      if (typeof updates.name === 'string' && updates.name.trim()) map.name = updates.name.trim();
      if (Array.isArray(updates.lines)) map.lines = updates.lines;
      if (Array.isArray(updates.stations)) map.stations = updates.stations;
      if (Array.isArray(updates.sections)) map.sections = updates.sections;
      if (updates.mapSettings) map.mapSettings = normalizeMapSettings(updates.mapSettings);
      const now = new Date().toISOString();
      map.revision = currentRevision + 1;
      map.updatedAt = now;
      if (explicitProOps) {
        db.map_pro_ops[map.id] = {
          schemaVersion: 1,
          proOps: explicitProOps,
          updatedAt: now
        };
      }
      writeJsonDb(db);
      return {
        id: map.id,
        name: map.name,
        updatedAt: map.updatedAt,
        createdAt: map.createdAt,
        revision: map.revision
      };
    },

    async deleteMap(userId, mapId) {
      if (pgPool) {
        await ensurePgSchema();
        const result = await pgPool.query('DELETE FROM maps WHERE id = $1 AND user_id = $2', [mapId, userId]);
        return result.rowCount > 0;
      }

      const db = readJsonDb();
      const index = db.maps.findIndex(map => map.id === mapId && map.userId === userId);
      if (index < 0) return false;
      db.maps.splice(index, 1);
      if (db.map_pro_ops && db.map_pro_ops[mapId]) {
        delete db.map_pro_ops[mapId];
      }
      writeJsonDb(db);
      return true;
    },

    async getMapProOps(userId, mapId) {
      if (pgPool) {
        await ensurePgSchema();
        const own = await pgPool.query('SELECT 1 FROM maps WHERE id = $1 AND user_id = $2 LIMIT 1', [mapId, userId]);
        if (own.rowCount === 0) return { foundMap: false, proOps: null };
        const { rows } = await pgPool.query('SELECT pro_ops, updated_at FROM map_pro_ops WHERE map_id = $1 LIMIT 1', [mapId]);
        if (!rows[0]) return { foundMap: true, proOps: null };
        return {
          foundMap: true,
          proOps: normalizeProOpsDocument(rows[0].pro_ops),
          updatedAt: toIsoDate(rows[0].updated_at)
        };
      }

      const db = readJsonDb();
      const map = db.maps.find(item => item.id === mapId && item.userId === userId);
      if (!map) return { foundMap: false, proOps: null };
      const record = db.map_pro_ops ? db.map_pro_ops[mapId] : null;
      if (!record) return { foundMap: true, proOps: null };
      return {
        foundMap: true,
        proOps: normalizeProOpsDocument(record.proOps),
        updatedAt: record.updatedAt || map.updatedAt
      };
    },

    async saveMapProOps(userId, mapId, rawProOps, opts = {}) {
      const normalized = normalizeProOpsDocument(rawProOps);
      const now = new Date().toISOString();
      const forceOverwrite = Boolean(opts?.forceOverwrite);
      const hasExpectedRevision =
        !forceOverwrite &&
        opts?.expectedRevision !== undefined &&
        opts?.expectedRevision !== null;
      const expectedRevision = hasExpectedRevision ? Number(opts.expectedRevision) : null;

      if (pgPool) {
        await ensurePgSchema();
        const client = await pgPool.connect();
        try {
          await client.query('BEGIN');
          const guardSql = hasExpectedRevision ? ' AND COALESCE(revision, 1) = $4' : '';
          const params = hasExpectedRevision ? [mapId, userId, now, expectedRevision] : [mapId, userId, now];
          const updatedMap = await client.query(
            `UPDATE maps
             SET updated_at = $3,
                 revision = COALESCE(revision, 1) + 1
             WHERE id = $1 AND user_id = $2${guardSql}
             RETURNING id, name, created_at, updated_at, revision`,
            params
          );
          if (updatedMap.rowCount === 0) {
            await client.query('ROLLBACK');
            const latestMeta = await this.getMapMeta(userId, mapId);
            if (!latestMeta) return null;
            return { conflict: true, serverMap: latestMeta };
          }
          await client.query(
            `INSERT INTO map_pro_ops (map_id, schema_version, pro_ops, updated_at)
             VALUES ($1, 1, $2::jsonb, $3)
             ON CONFLICT (map_id) DO UPDATE SET
               schema_version = 1,
               pro_ops = EXCLUDED.pro_ops,
               updated_at = EXCLUDED.updated_at`,
            [mapId, JSON.stringify(normalized), now]
          );
          await client.query('COMMIT');
          const row = updatedMap.rows[0];
          return {
            proOps: normalized,
            updatedAt: now,
            revision: normalizeRevision(row.revision)
          };
        } catch (err) {
          try { await client.query('ROLLBACK'); } catch { /* ignore */ }
          throw err;
        } finally {
          client.release();
        }
      }

      const db = readJsonDb();
      const map = db.maps.find(item => item.id === mapId && item.userId === userId);
      if (!map) return null;
      const currentRevision = normalizeRevision(map.revision);
      if (hasExpectedRevision && currentRevision !== expectedRevision) {
        return { conflict: true, serverMap: buildJsonMapMeta(map) };
      }
      map.revision = currentRevision + 1;
      map.updatedAt = now;
      db.map_pro_ops[mapId] = {
        schemaVersion: 1,
        proOps: normalized,
        updatedAt: now
      };
      writeJsonDb(db);
      return { proOps: normalized, updatedAt: now, revision: map.revision };
    },

    // ── 限流违规事件 & 自动封禁 ────────────────────────────────────────────
    // 这些方法都 try/catch 包了一层，永远不让限流/记录失败影响业务请求。
    async recordViolation(scope, key) {
      if (!key) return;
      const id = generateId();
      const now = new Date().toISOString();
      try {
        if (pgPool) {
          await ensurePgSchema();
          await pgPool.query(
            'INSERT INTO rate_violations (id, scope, key, occurred_at) VALUES ($1, $2, $3, $4)',
            [id, scope, key, now]
          );
          return;
        }
        const db = readJsonDb();
        db.rate_violations.push({ id, scope, key, occurredAt: now });
        writeJsonDb(db);
      } catch (e) {
        console.error('[rate] recordViolation failed', e);
      }
    },

    async countRecentViolations(key, windowMs) {
      if (!key) return 0;
      const since = new Date(Date.now() - windowMs).toISOString();
      try {
        if (pgPool) {
          await ensurePgSchema();
          const { rows } = await pgPool.query(
            'SELECT COUNT(*)::int AS n FROM rate_violations WHERE key = $1 AND occurred_at >= $2',
            [key, since]
          );
          return rows[0]?.n || 0;
        }
        const db = readJsonDb();
        return db.rate_violations.filter(v => v.key === key && v.occurredAt >= since).length;
      } catch (e) {
        console.error('[rate] countRecentViolations failed', e);
        return 0;
      }
    },

    async findActiveBan(key) {
      if (!key) return null;
      const now = new Date().toISOString();
      try {
        if (pgPool) {
          await ensurePgSchema();
          const { rows } = await pgPool.query(
            'SELECT * FROM bans WHERE key = $1 AND unban_at > $2 ORDER BY unban_at DESC LIMIT 1',
            [key, now]
          );
          const row = rows[0];
          return row
            ? { id: String(row.id), key: row.key, reason: row.reason, bannedAt: toIsoDate(row.banned_at), unbanAt: toIsoDate(row.unban_at) }
            : null;
        }
        const db = readJsonDb();
        const ban = db.bans
          .filter(b => b.key === key && b.unbanAt > now)
          .sort((a, b) => (a.unbanAt < b.unbanAt ? 1 : -1))[0];
        return ban || null;
      } catch (e) {
        console.error('[rate] findActiveBan failed', e);
        return null;
      }
    },

    async createBan(key, reason, durationMs) {
      if (!key) return null;
      const id = generateId();
      const now = Date.now();
      const bannedAt = new Date(now).toISOString();
      const unbanAt = new Date(now + durationMs).toISOString();
      try {
        if (pgPool) {
          await ensurePgSchema();
          await pgPool.query(
            'INSERT INTO bans (id, key, reason, banned_at, unban_at, created_by) VALUES ($1, $2, $3, $4, $5, $6)',
            [id, key, reason, bannedAt, unbanAt, 'system']
          );
        } else {
          const db = readJsonDb();
          db.bans.push({ id, key, reason, bannedAt, unbanAt, createdBy: 'system' });
          writeJsonDb(db);
        }
        console.warn(`[rate] BAN created key=${key} reason=${reason} unban=${unbanAt}`);
        return { id, key, reason, bannedAt, unbanAt };
      } catch (e) {
        console.error('[rate] createBan failed', e);
        return null;
      }
    },

    async touchUserLastActive(userId, nowMs = Date.now()) {
      if (!userId) return;
      const key = String(userId);
      const THROTTLE_MS = 15 * 60 * 1000;
      const prev = this._lastActiveThrottle?.get(key) || 0;
      if (nowMs - prev < THROTTLE_MS) return;
      if (!this._lastActiveThrottle) this._lastActiveThrottle = new Map();
      if (this._lastActiveThrottle.size > 5000) this._lastActiveThrottle.clear();
      this._lastActiveThrottle.set(key, nowMs);
      const iso = new Date(nowMs).toISOString();
      if (pgPool) {
        await ensurePgSchema();
        await pgPool.query('UPDATE users SET last_active_at = $2 WHERE id = $1', [key, iso]);
        return;
      }
      const db = readJsonDb();
      const user = (db.users || []).find(item => String(item.id) === key);
      if (user) {
        user.lastActiveAt = iso;
        writeJsonDb(db);
      }
    },

    async cleanupExpired() {
      const violationCutoff = new Date(Date.now() - VIOLATION_KEEP_MS).toISOString();
      const now = new Date().toISOString();
      try {
        if (pgPool) {
          await ensurePgSchema();
          await pgPool.query('DELETE FROM rate_violations WHERE occurred_at < $1', [violationCutoff]);
          await pgPool.query('DELETE FROM bans WHERE unban_at < $1', [now]);
          return;
        }
        const db = readJsonDb();
        const beforeV = db.rate_violations.length;
        const beforeB = db.bans.length;
        db.rate_violations = db.rate_violations.filter(v => v.occurredAt >= violationCutoff);
        db.bans = db.bans.filter(b => b.unbanAt >= now);
        if (db.rate_violations.length !== beforeV || db.bans.length !== beforeB) {
          writeJsonDb(db);
        }
      } catch (e) {
        console.error('[rate] cleanupExpired failed', e);
      }
    }
  };

  return {
    ensureJsonDb,
    readJsonDb,
    writeJsonDb,
    generateId,
    toIsoDate,
    normalizePhone,
    normalizeEmail,
    sanitizeUser,
    hashToken,
    generateEmailTokenRaw,
    ensurePgSchema,
    storage
  };
}

module.exports = { createStorage };
