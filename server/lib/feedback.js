'use strict';

const crypto = require('crypto');

const FEEDBACK_CATEGORIES = ['bug', 'feature', 'experience', 'other'];
const FEEDBACK_CATEGORY_SET = new Set(FEEDBACK_CATEGORIES);

const FEEDBACK_STATUSES = ['open', 'in_progress', 'resolved', 'adopted', 'closed'];
const FEEDBACK_STATUS_SET = new Set(FEEDBACK_STATUSES);

const MAX_TITLE_LEN = 80;
const MAX_DESC_LEN = 2000;
const MAX_REPLY_LEN = 1500;
const MAX_EMAIL_LEN = 120;
const MAX_SCREENSHOT_LEN = 360_000; // ~260KB 压缩后的 JPEG/PNG/WebP dataURL

const SCREENSHOT_DATA_URL_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ALLOWED_DIAGNOSTIC_KEYS = [
  'platform',
  'appVersion',
  'locale',
  'viewport',
  'workspaceMode',
  'baseMapMode',
  'pagePath',
  'userAgent',
  'recentRequestId'
];

function generateFeedbackId() {
  return `fb_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

function toIso(val) {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function sanitizeDiagnostics(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const key of ALLOWED_DIAGNOSTIC_KEYS) {
    if (typeof raw[key] !== 'string') continue;
    const cleaned = raw[key].replace(/[\u0000-\u001f]/g, ' ').trim();
    if (!cleaned) continue;
    const cap = key === 'userAgent' ? 200 : 80;
    out[key] = cleaned.slice(0, cap);
  }
  return out;
}

function validateCreateFeedbackInput(raw = {}) {
  const category = String(raw.category || 'bug').trim();
  if (!FEEDBACK_CATEGORY_SET.has(category)) {
    return { ok: false, message: '请选择有效的反馈分类' };
  }
  const title = String(raw.title || '').replace(/\s+/g, ' ').trim();
  if ([...title].length < 2) {
    return { ok: false, message: '请填写至少 2 个字的标题' };
  }
  if ([...title].length > MAX_TITLE_LEN) {
    return { ok: false, message: `标题请控制在 ${MAX_TITLE_LEN} 字以内` };
  }
  const description = String(raw.description || '').trim();
  if ([...description].length < 5) {
    return { ok: false, message: '请补充至少 5 个字的详细说明，方便定位与复现' };
  }
  if ([...description].length > MAX_DESC_LEN) {
    return { ok: false, message: `详细描述请控制在 ${MAX_DESC_LEN} 字以内` };
  }

  let contactEmail = String(raw.contactEmail || '').trim().toLowerCase();
  if (contactEmail) {
    if (contactEmail.length > MAX_EMAIL_LEN || !SIMPLE_EMAIL_RE.test(contactEmail)) {
      return { ok: false, message: '联系邮箱格式无效，请检查后重试或留空' };
    }
  } else {
    contactEmail = '';
  }

  let screenshotDataUrl = '';
  if (typeof raw.screenshotDataUrl === 'string' && raw.screenshotDataUrl.trim()) {
    const trimmed = raw.screenshotDataUrl.trim();
    if (trimmed.length > MAX_SCREENSHOT_LEN) {
      return { ok: false, message: '截图体积过大，请换一张较小的图片后重试' };
    }
    if (!SCREENSHOT_DATA_URL_RE.test(trimmed)) {
      return { ok: false, message: '仅支持 JPG / PNG / WebP 格式的截图' };
    }
    screenshotDataUrl = trimmed;
  }

  const diagnostics = raw.includeDiagnostics === false ? {} : sanitizeDiagnostics(raw.diagnostics);

  return {
    ok: true,
    value: {
      category,
      title,
      description,
      contactEmail,
      screenshotDataUrl,
      diagnostics
    }
  };
}

function validateAdminUpdateInput(raw = {}) {
  const patch = {};
  if (raw.status !== undefined) {
    const st = String(raw.status || '').trim();
    if (!FEEDBACK_STATUS_SET.has(st)) {
      return { ok: false, message: '无效的处理状态' };
    }
    patch.status = st;
  }
  if (raw.adminReply !== undefined) {
    const reply = String(raw.adminReply || '').trim();
    if ([...reply].length > MAX_REPLY_LEN) {
      return { ok: false, message: `回复内容请控制在 ${MAX_REPLY_LEN} 字以内` };
    }
    patch.adminReply = reply;
  }
  if (Object.keys(patch).length === 0) {
    return { ok: false, message: '未提供需要更新的状态或回复内容' };
  }
  return { ok: true, value: patch };
}

function rowToFeedback(row) {
  if (!row) return null;
  const diag =
    typeof row.diagnostics === 'string'
      ? (() => {
          try { return JSON.parse(row.diagnostics); } catch { return {}; }
        })()
      : (row.diagnostics && typeof row.diagnostics === 'object' ? row.diagnostics : {});
  return {
    id: String(row.id),
    userId: row.user_id != null ? String(row.user_id) : (row.userId ?? null),
    username: row.username_snapshot ?? row.username ?? '',
    contactEmail: row.contact_email ?? row.contactEmail ?? '',
    category: row.category || 'other',
    title: row.title || '',
    description: row.description || '',
    screenshotDataUrl: row.screenshot_data_url ?? row.screenshotDataUrl ?? '',
    diagnostics: diag,
    status: row.status || 'open',
    adminReply: row.admin_reply ?? row.adminReply ?? '',
    adminRepliedAt: toIso(row.admin_replied_at ?? row.adminRepliedAt),
    createdAt: toIso(row.created_at ?? row.createdAt),
    updatedAt: toIso(row.updated_at ?? row.updatedAt)
  };
}

function summarizeStatusCounts(items) {
  const counts = { total: 0, open: 0, inProgress: 0, resolved: 0, adopted: 0, closed: 0, pending: 0 };
  for (const item of items) {
    counts.total += 1;
    if (item.status === 'open') {
      counts.open += 1;
      counts.pending += 1;
    } else if (item.status === 'in_progress') {
      counts.inProgress += 1;
      counts.pending += 1;
    } else if (item.status === 'resolved') {
      counts.resolved += 1;
    } else if (item.status === 'adopted') {
      counts.adopted += 1;
    } else if (item.status === 'closed') {
      counts.closed += 1;
    }
  }
  return counts;
}

function createFeedbackService({ pgPool, ensurePgSchema, readJsonDb, writeJsonDb } = {}) {
  let schemaPromise = null;

  async function ensureSchema() {
    if (!pgPool) return;
    if (typeof ensurePgSchema === 'function') await ensurePgSchema();
    if (!schemaPromise) {
      schemaPromise = pgPool.query(`
        CREATE TABLE IF NOT EXISTS user_feedback (
          id TEXT PRIMARY KEY,
          user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
          username_snapshot TEXT NOT NULL DEFAULT '',
          contact_email TEXT NOT NULL DEFAULT '',
          category TEXT NOT NULL DEFAULT 'bug',
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          screenshot_data_url TEXT NOT NULL DEFAULT '',
          diagnostics JSONB NOT NULL DEFAULT '{}'::jsonb,
          status TEXT NOT NULL DEFAULT 'open',
          admin_reply TEXT NOT NULL DEFAULT '',
          admin_replied_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS user_feedback_user_created_idx ON user_feedback(user_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS user_feedback_status_created_idx ON user_feedback(status, created_at DESC);
      `);
    }
    await schemaPromise;
  }

  async function createFeedback({
    userId = null,
    username = '',
    contactEmail = '',
    category,
    title,
    description,
    screenshotDataUrl = '',
    diagnostics = {}
  }) {
    const id = generateFeedbackId();
    const now = new Date().toISOString();
    const cleanUsername = String(username || '').trim().slice(0, 48);
    const cleanEmail = String(contactEmail || '').trim().toLowerCase().slice(0, MAX_EMAIL_LEN);
    const cleanDiag = sanitizeDiagnostics(diagnostics);

    if (pgPool) {
      await ensureSchema();
      const { rows } = await pgPool.query(
        `INSERT INTO user_feedback (
           id, user_id, username_snapshot, contact_email, category,
           title, description, screenshot_data_url, diagnostics,
           status, admin_reply, admin_replied_at, created_at, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, 'open', '', NULL, $10, $10)
         RETURNING *`,
        [
          id,
          userId || null,
          cleanUsername,
          cleanEmail,
          category,
          title,
          description,
          screenshotDataUrl || '',
          JSON.stringify(cleanDiag),
          now
        ]
      );
      return rowToFeedback(rows[0]);
    }

    const db = readJsonDb();
    if (!Array.isArray(db.user_feedback)) db.user_feedback = [];
    const record = {
      id,
      userId: userId || null,
      username: cleanUsername,
      contactEmail: cleanEmail,
      category,
      title,
      description,
      screenshotDataUrl: screenshotDataUrl || '',
      diagnostics: cleanDiag,
      status: 'open',
      adminReply: '',
      adminRepliedAt: null,
      createdAt: now,
      updatedAt: now
    };
    db.user_feedback.push(record);
    writeJsonDb(db);
    return rowToFeedback(record);
  }

  async function listMyFeedback(userId, limit = 50) {
    if (!userId) return [];
    const cap = Math.max(1, Math.min(100, Number(limit) || 50));
    if (pgPool) {
      await ensureSchema();
      const { rows } = await pgPool.query(
        `SELECT * FROM user_feedback
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT $2`,
        [String(userId), cap]
      );
      return rows.map(rowToFeedback);
    }
    const db = readJsonDb();
    const list = Array.isArray(db.user_feedback) ? db.user_feedback : [];
    return list
      .filter((item) => String(item.userId || '') === String(userId))
      .sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0))
      .slice(0, cap)
      .map(rowToFeedback);
  }

  async function listAdminFeedback({ status = 'all', category = 'all', limit = 100 } = {}) {
    const cap = Math.max(1, Math.min(200, Number(limit) || 100));
    const filterStatus = FEEDBACK_STATUS_SET.has(status) ? status : null;
    const filterCategory = FEEDBACK_CATEGORY_SET.has(category) ? category : null;

    if (pgPool) {
      await ensureSchema();
      const conditions = [];
      const params = [];
      if (filterStatus) {
        params.push(filterStatus);
        conditions.push(`status = $${params.length}`);
      }
      if (filterCategory) {
        params.push(filterCategory);
        conditions.push(`category = $${params.length}`);
      }
      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      params.push(cap);
      const [itemsRes, countRes] = await Promise.all([
        pgPool.query(
          `SELECT * FROM user_feedback ${whereSql} ORDER BY created_at DESC LIMIT $${params.length}`,
          params
        ),
        pgPool.query('SELECT status, COUNT(*)::int AS cnt FROM user_feedback GROUP BY status')
      ]);
      const counts = { total: 0, open: 0, inProgress: 0, resolved: 0, adopted: 0, closed: 0, pending: 0 };
      for (const r of countRes.rows) {
        const cnt = Number(r.cnt || 0);
        counts.total += cnt;
        if (r.status === 'open') { counts.open += cnt; counts.pending += cnt; }
        else if (r.status === 'in_progress') { counts.inProgress += cnt; counts.pending += cnt; }
        else if (r.status === 'resolved') counts.resolved += cnt;
        else if (r.status === 'adopted') counts.adopted += cnt;
        else if (r.status === 'closed') counts.closed += cnt;
      }
      return {
        items: itemsRes.rows.map(rowToFeedback),
        counts
      };
    }

    const db = readJsonDb();
    const all = (Array.isArray(db.user_feedback) ? db.user_feedback : []).map(rowToFeedback);
    const counts = summarizeStatusCounts(all);
    const filtered = all
      .filter((item) => (!filterStatus || item.status === filterStatus) && (!filterCategory || item.category === filterCategory))
      .sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0))
      .slice(0, cap);
    return { items: filtered, counts };
  }

  async function updateAdminFeedback(id, patch = {}) {
    if (!id) return null;
    const now = new Date().toISOString();
    if (pgPool) {
      await ensureSchema();
      const setClauses = ['updated_at = $2'];
      const params = [String(id), now];
      const pushParam = (val) => {
        params.push(val);
        return `$${params.length}`;
      };
      if (patch.status !== undefined) {
        setClauses.push(`status = ${pushParam(patch.status)}`);
      }
      if (patch.adminReply !== undefined) {
        setClauses.push(`admin_reply = ${pushParam(patch.adminReply)}`);
        if (patch.adminReply) {
          setClauses.push(`admin_replied_at = ${pushParam(now)}`);
        } else {
          setClauses.push('admin_replied_at = NULL');
        }
      }
      const { rows } = await pgPool.query(
        `UPDATE user_feedback SET ${setClauses.join(', ')} WHERE id = $1 RETURNING *`,
        params
      );
      return rowToFeedback(rows[0]);
    }

    const db = readJsonDb();
    const list = Array.isArray(db.user_feedback) ? db.user_feedback : [];
    const target = list.find((item) => String(item.id) === String(id));
    if (!target) return null;
    if (patch.status !== undefined) target.status = patch.status;
    if (patch.adminReply !== undefined) {
      target.adminReply = patch.adminReply;
      target.adminRepliedAt = patch.adminReply ? now : null;
    }
    target.updatedAt = now;
    writeJsonDb(db);
    return rowToFeedback(target);
  }

  async function deleteAdminFeedback(id) {
    if (!id) return false;
    if (pgPool) {
      await ensureSchema();
      const res = await pgPool.query('DELETE FROM user_feedback WHERE id = $1', [String(id)]);
      return res.rowCount > 0;
    }
    const db = readJsonDb();
    const list = Array.isArray(db.user_feedback) ? db.user_feedback : [];
    const idx = list.findIndex((item) => String(item.id) === String(id));
    if (idx < 0) return false;
    list.splice(idx, 1);
    writeJsonDb(db);
    return true;
  }

  async function getSummaryCounts() {
    if (pgPool) {
      await ensureSchema();
      const { rows } = await pgPool.query('SELECT status, COUNT(*)::int AS cnt FROM user_feedback GROUP BY status');
      const counts = { total: 0, open: 0, inProgress: 0, resolved: 0, adopted: 0, closed: 0, pending: 0 };
      for (const r of rows) {
        const cnt = Number(r.cnt || 0);
        counts.total += cnt;
        if (r.status === 'open') { counts.open += cnt; counts.pending += cnt; }
        else if (r.status === 'in_progress') { counts.inProgress += cnt; counts.pending += cnt; }
        else if (r.status === 'resolved') counts.resolved += cnt;
        else if (r.status === 'adopted') counts.adopted += cnt;
        else if (r.status === 'closed') counts.closed += cnt;
      }
      return counts;
    }
    if (typeof readJsonDb !== 'function') {
      return { total: 0, open: 0, inProgress: 0, resolved: 0, adopted: 0, closed: 0, pending: 0 };
    }
    const db = readJsonDb();
    const all = (Array.isArray(db.user_feedback) ? db.user_feedback : []).map(rowToFeedback);
    return summarizeStatusCounts(all);
  }

  return {
    ensureSchema,
    createFeedback,
    listMyFeedback,
    listAdminFeedback,
    updateAdminFeedback,
    deleteAdminFeedback,
    getSummaryCounts
  };
}

module.exports = {
  FEEDBACK_CATEGORIES,
  FEEDBACK_STATUSES,
  ALLOWED_DIAGNOSTIC_KEYS,
  sanitizeDiagnostics,
  validateCreateFeedbackInput,
  validateAdminUpdateInput,
  createFeedbackService
};
