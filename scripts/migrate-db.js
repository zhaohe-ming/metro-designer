/**
 * 数据库整库搬家脚本（纯 Node，只依赖项目已有的 pg，无需 pg_dump / psql / docker）。
 *
 * 用途：把旧 Postgres 里的全部业务表复制到新库，覆盖用户、地图、专业运营配置、作品广场、会员权益/兑换码、运营统计及风控计数全部登记业务表（见 db-migration-manifest.js）。
 * 做法：
 *   1. 检查源库 public schema 全部业务表；若发现未登记在清单中的未知表，立即失败中止，绝不静默漏搬；
 *   2. 复用服务端真实 schema 初始化逻辑在新库建表/补列（包含 maps.revision、users.token_version 等最新列）；
 *   3. 按外键依赖顺序逐表 SELECT + INSERT ... ON CONFLICT DO NOTHING（兼容单列主键与联合主键，可幂等重跑）；
 *   4. 校验每张核心业务表的目标行数不少于源库行数，并对被跳过的已存在主键给出明确提示；
 *   5. 正式切换务必先冻结源库写入或使用一致快照，再运行 verify-migration.js 逐主键核对版本与内容摘要。
 *
 * 用法（Windows PowerShell）：
 *   $env:OLD_DATABASE_URL = "postgresql://user:pass@old-host/db?sslmode=require"
 *   $env:NEW_DATABASE_URL = "postgresql://user:pass@new-host/db?sslmode=require"
 *   node scripts/migrate-db.js
 *
 * SSL 配置（默认校验证书）：
 *   - 本地无 SSL 库可设 OLD_DB_SSL=false 或 NEW_DB_SSL=false；
 *   - 私有 CA 可设 OLD_DB_SSL_CA / NEW_DB_SSL_CA（PEM 文本或文件路径）。
 */

'use strict';

const { Pool } = require('pg');
const { buildPgSslConfig } = require('../server/lib/pgSsl');
const {
  MIGRATION_ORDER,
  CRITICAL_TABLES,
  findUnknownTables,
  listPublicTables,
  ensureAllPgSchemas
} = require('./db-migration-manifest');

// node-pg 对参数的默认编码：数组会被当成 Postgres 数组字面量（会破坏 jsonb），
// Date 能正确转 timestamptz。当前登记业务表无 PG 数组列，对象/数组统一 JSON.stringify 供 jsonb 解析。
function encodeValue(value) {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value;
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
}

async function copyTable(oldPool, newPool, table, log = console.log) {
  const { rows } = await oldPool.query(`SELECT * FROM "${table}"`);
  if (rows.length === 0) {
    log(`  ${table.padEnd(20)} 0 行（跳过）`);
    return { table, total: 0, copied: 0 };
  }
  const cols = Object.keys(rows[0]);
  const colList = cols.map((c) => `"${c}"`).join(', ');
  const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
  const sql = `INSERT INTO "${table}" (${colList}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`;

  let copied = 0;
  for (const row of rows) {
    const res = await newPool.query(sql, cols.map((c) => encodeValue(row[c])));
    copied += res.rowCount;
  }
  const skipped = rows.length - copied;
  log(
    `  ${table.padEnd(28)} 读到 ${rows.length} 行，写入 ${copied} 行` +
    (skipped > 0 ? `（⚠ ${skipped} 行因主键已存在被跳过，需通过 verify-migration.js 核对内容摘要）` : '')
  );
  return { table, total: rows.length, copied, skipped };
}

async function runMigration(oldPool, newPool, { log = console.log, ensureSchemas = ensureAllPgSchemas } = {}) {
  log('① 检查源库业务表清单 …');
  const sourceTables = await listPublicTables(oldPool);
  const unknown = findUnknownTables(sourceTables);
  if (unknown.length > 0) {
    throw new Error(
      `发现未登记的源库业务表，拒绝继续迁移以防漏搬数据：${unknown.join(', ')}。请先更新 scripts/db-migration-manifest.js`
    );
  }
  const sourceSet = new Set(sourceTables);

  log(`② 在新库创建 / 校验完整 schema（${MIGRATION_ORDER.length} 张表）…`);
  await ensureSchemas(newPool);

  log('③ 按外键依赖顺序逐表搬运数据 …');
  const summary = [];
  for (const table of MIGRATION_ORDER) {
    if (!sourceSet.has(table)) {
      log(`  ${table.padEnd(28)} 源库无此表（跳过）`);
      summary.push({ table, total: 0, copied: 0, skipped: 0, skippedMissingInSource: true });
      continue;
    }
    summary.push(await copyTable(oldPool, newPool, table, log));
  }
  const skippedTables = summary.filter((s) => (s.skipped || 0) > 0);
  if (skippedTables.length > 0) {
    log(
      `  ⚠ 提示：${skippedTables.map((s) => `${s.table}(跳过 ${s.skipped})`).join(', ')} 存在同主键已落库行。` +
      '请务必运行 verify-migration.js 逐主键核对版本与内容摘要，确认不存在旧版本覆盖风险。'
    );
  }

  log('④ 行数校验（旧 → 新）…');
  const criticalSet = new Set(CRITICAL_TABLES);
  const countMismatches = [];
  for (const table of MIGRATION_ORDER) {
    if (!sourceSet.has(table)) continue;
    const [{ rows: o }, { rows: n }] = await Promise.all([
      oldPool.query(`SELECT COUNT(*)::int AS c FROM "${table}"`),
      newPool.query(`SELECT COUNT(*)::int AS c FROM "${table}"`)
    ]);
    const oldCount = o[0].c;
    const newCount = n[0].c;
    const ok = newCount >= oldCount || !criticalSet.has(table);
    const mark = newCount >= oldCount ? '✓' : (criticalSet.has(table) ? '✗' : 'ℹ');
    log(`  ${mark} ${table.padEnd(20)} 旧=${oldCount}  新=${newCount}`);
    if (!ok) {
      countMismatches.push({ table, oldCount, newCount });
    }
  }

  if (countMismatches.length > 0) {
    const desc = countMismatches.map((m) => `${m.table}(旧=${m.oldCount}, 新=${m.newCount})`).join('; ');
    throw new Error(`核心业务表迁移后行数不足，请核查冲突或数据完整性：${desc}`);
  }

  return { sourceTables, summary };
}

if (require.main === module) {
  const OLD = (process.env.OLD_DATABASE_URL || '').trim();
  const NEW = (process.env.NEW_DATABASE_URL || '').trim();

  if (!OLD || !NEW) {
    console.error('✗ 需要同时设置 OLD_DATABASE_URL 和 NEW_DATABASE_URL 两个环境变量');
    process.exit(1);
  }
  if (OLD === NEW) {
    console.error('✗ 新旧连接串相同，拒绝执行');
    process.exit(1);
  }

  const oldPool = new Pool({ connectionString: OLD, ssl: buildPgSslConfig('OLD') });
  const newPool = new Pool({ connectionString: NEW, ssl: buildPgSslConfig('NEW') });

  runMigration(oldPool, newPool)
    .then(async () => {
      await oldPool.end();
      await newPool.end();
      console.log('\n✓ 迁移完成。建议再运行 node scripts/verify-migration.js 做一次只读全量校验。');
    })
    .catch(async (err) => {
      console.error('\n✗ 迁移失败：', err.message);
      try { await oldPool.end(); } catch {}
      try { await newPool.end(); } catch {}
      process.exit(1);
    });
}

module.exports = {
  encodeValue,
  copyTable,
  runMigration
};
