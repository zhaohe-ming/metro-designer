'use strict';

const os = require('os');
const path = require('path');
const { createStorage } = require('../server/lib/storage');
const { createMembershipService } = require('../server/lib/membership');
const createGalleryStore = require('../server/lib/galleryStore');
const { createAiUsageStore } = require('../server/lib/abuseGuard');
const { createAnalyticsService } = require('../server/lib/analytics');
const { createFeedbackService } = require('../server/lib/feedback');

// 按外键依赖拓扑排序的全部业务表清单（共 17 张表）。
// 新增任何 PostgreSQL 表时必须同步登记到此清单，否则搬库/校验脚本会主动报错中止。
const MIGRATION_ORDER = [
  'users',
  'email_tokens',
  'maps',
  'map_pro_ops',
  'user_entitlements',
  'invite_codes',
  'invite_redemptions',
  'gallery_works',
  'gallery_reactions',
  'gallery_reports',
  'gallery_origins',
  'rate_violations',
  'bans',
  'ai_daily_usage',
  'analytics_daily_events',
  'analytics_daily_active_users',
  'user_feedback'
];

// 核心业务数据表：迁移校验时目标库行数必须 >= 源库行数，缺一行即判定失败。
const CRITICAL_TABLES = [
  'users',
  'maps',
  'map_pro_ops',
  'user_entitlements',
  'invite_codes',
  'invite_redemptions',
  'gallery_works',
  'gallery_reactions',
  'gallery_reports',
  'gallery_origins',
  'analytics_daily_events',
  'analytics_daily_active_users',
  'user_feedback'
];

// 易变/带 TTL 自动清理的表：线上会周期清理过期记录，行数少于源库属正常现象。
const EPHEMERAL_TABLES = [
  'email_tokens',
  'rate_violations',
  'bans',
  'ai_daily_usage'
];

const KNOWN_TABLE_SET = new Set(MIGRATION_ORDER);

function findUnknownTables(tableNames) {
  return (Array.isArray(tableNames) ? tableNames : []).filter((t) => !KNOWN_TABLE_SET.has(t));
}

async function listPublicTables(pool) {
  const { rows } = await pool.query(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
     ORDER BY table_name`
  );
  return rows.map((r) => String(r.table_name));
}

/**
 * 复用服务端真实模块在目标库建表/补列，避免搬库脚本手写过期 DDL（如漏掉 maps.revision / users.token_version / map_pro_ops 等）。
 * 注意：galleryStore 仅调用 ensureSchema() 而不写入示例 seed，保证源库 gallery_works 原样迁移不冲突。
 */
async function ensureAllPgSchemas(pgPool) {
  const noopDir = os.tmpdir();
  const noopDb = path.join(noopDir, 'metro-migration-noop.json');
  const { ensurePgSchema } = createStorage({ pgPool, dataDir: noopDir, dbPath: noopDb });
  await ensurePgSchema();

  const membership = createMembershipService({ pgPool, ensurePgSchema });
  await membership.ensureSchema();

  const galleryStore = createGalleryStore({ pgPool });
  await galleryStore.ensureSchema();

  const aiUsageStore = createAiUsageStore({ pgPool, ensurePgSchema });
  await aiUsageStore.ensureSchema();

  const analytics = createAnalyticsService({ pgPool, ensurePgSchema });
  await analytics.ensureSchema();

  const feedback = createFeedbackService({ pgPool, ensurePgSchema });
  await feedback.ensureSchema();
}

module.exports = {
  MIGRATION_ORDER,
  CRITICAL_TABLES,
  EPHEMERAL_TABLES,
  KNOWN_TABLE_SET,
  findUnknownTables,
  listPublicTables,
  ensureAllPgSchemas
};
