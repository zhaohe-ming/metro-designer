/**
 * 迁移校验脚本（只读，纯 Node，只依赖项目已有的 pg）。
 * 只执行 SELECT，绝不写库，可安全反复运行。
 *
 * 覆盖全部 14 张业务表：
 *   - 校验源库/新库是否存在未登记的未知业务表（遇到未知表直接失败）；
 *   - 校验目标库是否缺少任意登记业务表；
 *   - 逐表对比核心业务表行数（用户、地图、专业运营、会员权益、邀请码、兑换记录、作品广场及互动/举报/来源）；
 *   - 校验全库外键完整性、邮箱唯一性及 JSONB 内容非空。
 *
 * 用法（Windows PowerShell）：
 *   # 完整对比（推荐）：同时给旧库和新库
 *   $env:OLD_DATABASE_URL = "Render External Database URL"
 *   $env:NEW_DATABASE_URL = "Neon 连接串"
 *   node scripts/verify-migration.js
 *
 *   # 旧库已删 / 只想自检新库：只设 NEW_DATABASE_URL 也能跑
 *   $env:NEW_DATABASE_URL = "Neon 连接串"
 *   node scripts/verify-migration.js
 *
 * SSL 配置（默认校验证书）：本地无 SSL 库可设 OLD_DB_SSL=false / NEW_DB_SSL=false。
 */

'use strict';

const { Pool } = require('pg');
const { buildPgSslConfig } = require('../server/lib/pgSsl');
const {
  MIGRATION_ORDER,
  CRITICAL_TABLES,
  findUnknownTables,
  listPublicTables
} = require('./db-migration-manifest');

const countTable = async (pool, table) => {
  const { rows } = await pool.query(`SELECT COUNT(*)::int AS c FROM "${table}"`);
  return rows[0].c;
};

async function runVerification(newPool, oldPool = null, { log = console.log } = {}) {
  let failed = false;
  const issues = [];
  const recordFailure = (msg) => {
    failed = true;
    issues.push(msg);
  };

  // ── 0. 表清单完整性校验（拒绝未知表漏检 & 检查目标缺表）────────────────────
  log('⓪ 表清单覆盖校验');
  const newTables = await listPublicTables(newPool);
  const newTableSet = new Set(newTables);
  const unknownNew = findUnknownTables(newTables);
  if (unknownNew.length > 0) {
    const msg = `新库存在未登记的业务表：${unknownNew.join(', ')}`;
    log(`  ✗ ${msg}`);
    recordFailure(msg);
  }
  const missingNew = MIGRATION_ORDER.filter((t) => !newTableSet.has(t));
  if (missingNew.length > 0) {
    const msg = `新库缺少业务表：${missingNew.join(', ')}`;
    log(`  ✗ ${msg}`);
    recordFailure(msg);
  }

  let oldTableSet = null;
  if (oldPool) {
    const oldTables = await listPublicTables(oldPool);
    oldTableSet = new Set(oldTables);
    const unknownOld = findUnknownTables(oldTables);
    if (unknownOld.length > 0) {
      const msg = `旧库存在未登记的业务表（可能未被搬运）：${unknownOld.join(', ')}`;
      log(`  ✗ ${msg}`);
      recordFailure(msg);
    }
  }
  if (!failed) {
    log(`  ✓ 已覆盖全部 ${MIGRATION_ORDER.length} 张业务表，无未登记未知表`);
  }

  // ── 1. 行数对比（全部 14 张表）──────────────────────────────────────────────
  log('\n① 行数对比');
  log('  表'.padEnd(22) + (oldPool ? '旧库'.padEnd(8) : '') + '新库'.padEnd(8) + '判定');
  const criticalSet = new Set(CRITICAL_TABLES);
  for (const t of MIGRATION_ORDER) {
    if (!newTableSet.has(t)) continue;
    const n = await countTable(newPool, t);
    const o = oldPool ? (oldTableSet.has(t) ? await countTable(oldPool, t) : 0) : null;
    let verdict;
    if (o === null) {
      verdict = '（无旧库，仅记录）';
    } else if (criticalSet.has(t)) {
      if (n >= o) verdict = n === o ? '✓ 一致' : `✓ 新增 ${n - o}（线上活动）`;
      else {
        verdict = `✗ 丢失 ${o - n} 行！`;
        recordFailure(`核心表 ${t} 丢失 ${o - n} 行（旧=${o}, 新=${n}）`);
      }
    } else {
      verdict = n <= o ? '✓（易变表/清理后，正常）' : 'ℹ 新>旧（线上新增）';
    }
    log(
      '  ' + t.padEnd(20) + (oldPool ? String(o).padEnd(8) : '') + String(n).padEnd(8) + verdict
    );
  }

  // ── 2. 外键完整性（新库）────────────────────────────────────────────────────
  log('\n② 外键完整性（新库）');
  const fkChecks = [
    ['孤儿 maps（user 不存在）', 'maps', 'users', 'SELECT COUNT(*)::int AS c FROM maps m LEFT JOIN users u ON m.user_id = u.id WHERE u.id IS NULL'],
    ['孤儿 map_pro_ops（map 不存在）', 'map_pro_ops', 'maps', 'SELECT COUNT(*)::int AS c FROM map_pro_ops p LEFT JOIN maps m ON p.map_id = m.id WHERE m.id IS NULL'],
    ['孤儿 email_tokens（user 不存在）', 'email_tokens', 'users', 'SELECT COUNT(*)::int AS c FROM email_tokens e LEFT JOIN users u ON e.user_id = u.id WHERE u.id IS NULL'],
    ['孤儿 user_entitlements（user 不存在）', 'user_entitlements', 'users', 'SELECT COUNT(*)::int AS c FROM user_entitlements e LEFT JOIN users u ON e.user_id = u.id WHERE u.id IS NULL'],
    ['孤儿 invite_redemptions（user 不存在）', 'invite_redemptions', 'users', 'SELECT COUNT(*)::int AS c FROM invite_redemptions r LEFT JOIN users u ON r.user_id = u.id WHERE u.id IS NULL'],
    ['孤儿 invite_redemptions（code 不存在）', 'invite_redemptions', 'invite_codes', 'SELECT COUNT(*)::int AS c FROM invite_redemptions r LEFT JOIN invite_codes c ON r.code = c.code WHERE c.code IS NULL'],
    ['孤儿 gallery_reactions（work 不存在）', 'gallery_reactions', 'gallery_works', 'SELECT COUNT(*)::int AS c FROM gallery_reactions r LEFT JOIN gallery_works w ON r.work_id = w.id WHERE w.id IS NULL'],
    ['孤儿 gallery_reports（work 不存在）', 'gallery_reports', 'gallery_works', 'SELECT COUNT(*)::int AS c FROM gallery_reports r LEFT JOIN gallery_works w ON r.work_id = w.id WHERE w.id IS NULL'],
    ['孤儿 gallery_works（作者 user 不存在）', 'gallery_works', 'users', 'SELECT COUNT(*)::int AS c FROM gallery_works w LEFT JOIN users u ON w.owner_id = u.id WHERE w.owner_id IS NOT NULL AND u.id IS NULL']
  ];
  for (const [label, t1, t2, sql] of fkChecks) {
    if (!newTableSet.has(t1) || !newTableSet.has(t2)) continue;
    const orphans = (await newPool.query(sql)).rows[0].c;
    log(`  ${label.padEnd(36)} ${orphans} ${orphans === 0 ? '✓' : '✗'}`);
    if (orphans > 0) recordFailure(`${label}: ${orphans}`);
  }

  // ── 3. 邮箱唯一性（新库）───────────────────────────────────────────────────
  if (newTableSet.has('users')) {
    log('\n③ 邮箱唯一性（新库）');
    const dupEmails = (await newPool.query(
      "SELECT LOWER(email) AS e, COUNT(*)::int AS c FROM users WHERE email <> '' GROUP BY 1 HAVING COUNT(*) > 1"
    )).rows;
    const verifiedUsers = (await newPool.query(
      'SELECT COUNT(*)::int AS c FROM users WHERE email_verified = TRUE'
    )).rows[0].c;
    const totalUsers = await countTable(newPool, 'users');
    log(`  重复邮箱: ${dupEmails.length} 组 ${dupEmails.length === 0 ? '✓' : '✗ ' + dupEmails.map((d) => d.e).join(', ')}`);
    log(`  已验证用户: ${verifiedUsers} / ${totalUsers}`);
    if (dupEmails.length) recordFailure(`重复邮箱 ${dupEmails.length} 组`);
  }

  // ── 4. JSONB 与关键业务数据抽检（新库）──────────────────────────────────────
  log('\n④ 地图 / 运营 / 广场 / 会员内容抽检（新库）');
  if (newTableSet.has('maps')) {
    const agg = (await newPool.query(`
      SELECT
        COUNT(*)::int AS maps,
        COUNT(*) FILTER (WHERE jsonb_array_length(COALESCE(stations,'[]'::jsonb)) > 0)::int AS nonempty_maps,
        COALESCE(SUM(jsonb_array_length(COALESCE(lines,'[]'::jsonb))),0)::int AS total_lines,
        COALESCE(SUM(jsonb_array_length(COALESCE(stations,'[]'::jsonb))),0)::int AS total_stations,
        COALESCE(SUM(jsonb_array_length(COALESCE(sections,'[]'::jsonb))),0)::int AS total_sections
      FROM maps
    `)).rows[0];
    log(`  地图数: ${agg.maps}，其中有站点的: ${agg.nonempty_maps}（线路=${agg.total_lines} 站点=${agg.total_stations} 区间=${agg.total_sections}）`);
    if (agg.maps > 0 && agg.total_stations === 0) {
      log('  ⚠ 有地图但站点总数为 0 —— JSONB 可能没搬过来，请重点核对！');
      recordFailure('maps JSONB stations 总数为 0');
    } else {
      log('  ✓ maps JSONB 内容非空');
    }
  }
  if (newTableSet.has('map_pro_ops')) {
    const proAgg = (await newPool.query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE pro_ops IS NOT NULL AND jsonb_typeof(pro_ops) = 'object')::int AS valid_docs
      FROM map_pro_ops
    `)).rows[0];
    log(`  专业运营配置: ${proAgg.valid_docs} / ${proAgg.total} 份有效对象`);
    if (proAgg.total > 0 && proAgg.valid_docs < proAgg.total) {
      recordFailure(`map_pro_ops 存在无效 JSONB 文档（${proAgg.total - proAgg.valid_docs} 份）`);
    }
  }
  if (newTableSet.has('gallery_works')) {
    const gAgg = (await newPool.query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE owner_id IS NOT NULL)::int AS user_works
      FROM gallery_works
    `)).rows[0];
    log(`  作品广场: 共 ${gAgg.total} 份（其中用户发布 ${gAgg.user_works} 份）`);
  }
  if (newTableSet.has('user_entitlements') && newTableSet.has('invite_redemptions')) {
    const mAgg = (await newPool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM user_entitlements WHERE tier <> 'free' OR founding_number IS NOT NULL) AS paid_users,
        (SELECT COUNT(*)::int FROM invite_redemptions) AS redemptions
    `)).rows[0];
    log(`  会员与兑换: 非免费权益用户 ${mAgg.paid_users} 人，兑换记录 ${mAgg.redemptions} 条`);
  }

  return { ok: !failed, issues };
}

if (require.main === module) {
  const OLD = (process.env.OLD_DATABASE_URL || '').trim();
  const NEW = (process.env.NEW_DATABASE_URL || '').trim();

  if (!NEW) {
    console.error('✗ 至少需要设置 NEW_DATABASE_URL');
    process.exit(1);
  }

  const newPool = new Pool({ connectionString: NEW, ssl: buildPgSslConfig('NEW') });
  const oldPool = OLD ? new Pool({ connectionString: OLD, ssl: buildPgSslConfig('OLD') }) : null;

  runVerification(newPool, oldPool)
    .then(async ({ ok }) => {
      await newPool.end();
      if (oldPool) await oldPool.end();
      console.log('\n' + (ok ? '✓ 全部校验通过，迁移完整' : '✗ 校验发现问题（见上方 ✗ / ⚠）'));
      process.exit(ok ? 0 : 1);
    })
    .catch(async (err) => {
      console.error('\n✗ 校验脚本出错：', err.message);
      try { await newPool.end(); } catch {}
      try { if (oldPool) await oldPool.end(); } catch {}
      process.exit(2);
    });
}

module.exports = { runVerification };
