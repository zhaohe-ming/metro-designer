/**
 * 迁移校验脚本（只读，纯 Node，只依赖项目已有的 pg）。
 * 只执行 SELECT，绝不写库，可安全反复运行。
 *
 * 覆盖全部登记业务表（见 scripts/db-migration-manifest.js）：
 *   - 校验源库/新库是否存在未登记的未知业务表（遇到未知表直接失败）；
 *   - 校验目标库是否缺少任意登记业务表；
 *   - 逐表对比核心业务表行数；
 *   - 校验全库外键完整性、邮箱唯一性及 JSONB 内容非空；
 *   - 提供旧库时，对 users / maps / map_pro_ops / user_entitlements 逐主键核对版本或内容摘要，发现缺键或同键异值立即报错。
 *   - 正式切换建议使用一致的只读/冻结源库快照。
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

const crypto = require('crypto');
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

function parseJsonValue(val) {
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return val;
    }
  }
  return val;
}

function canonicalizeValue(val) {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val.toISOString();
  if (Array.isArray(val)) return val.map(canonicalizeValue);
  if (typeof val === 'object') {
    const out = {};
    for (const key of Object.keys(val).sort()) {
      if (val[key] === undefined) continue;
      out[key] = canonicalizeValue(val[key]);
    }
    return out;
  }
  return val;
}

function digestCanonical(val) {
  return crypto.createHash('sha256').update(JSON.stringify(canonicalizeValue(val))).digest('hex').slice(0, 16);
}

function normalizeTimestampMs(val) {
  if (!val) return null;
  const ms = val instanceof Date ? val.getTime() : Date.parse(String(val));
  return Number.isFinite(ms) ? ms : String(val);
}

function buildRowSignature(table, row) {
  if (table === 'users') {
    return {
      pk: String(row.id),
      summary: `email=${String(row.email || '').toLowerCase()} tv=${Number(row.token_version ?? 1)}`,
      digest: digestCanonical({
        email: String(row.email || '').toLowerCase(),
        email_verified: Boolean(row.email_verified),
        username: String(row.username || ''),
        password_hash: String(row.password_hash || ''),
        token_version: Number(row.token_version ?? 1)
      })
    };
  }
  if (table === 'maps') {
    const rev = Number(row.revision ?? 1);
    const contentDigest = digestCanonical({
      lines: parseJsonValue(row.lines ?? []),
      stations: parseJsonValue(row.stations ?? []),
      sections: parseJsonValue(row.sections ?? []),
      map_settings: parseJsonValue(row.map_settings ?? {})
    });
    return {
      pk: String(row.id),
      summary: `rev=${rev} content=${contentDigest}`,
      digest: digestCanonical({
        user_id: String(row.user_id || ''),
        name: String(row.name || ''),
        revision: rev,
        contentDigest
      })
    };
  }
  if (table === 'map_pro_ops') {
    const schemaVer = Number(row.schema_version ?? 1);
    const docDigest = digestCanonical(parseJsonValue(row.pro_ops ?? {}));
    return {
      pk: String(row.map_id),
      summary: `schema=${schemaVer} doc=${docDigest}`,
      digest: digestCanonical({ schema_version: schemaVer, docDigest })
    };
  }
  if (table === 'user_entitlements') {
    const tier = String(row.tier || 'free');
    const foundingNum = row.founding_number == null ? null : Number(row.founding_number);
    const expMs = normalizeTimestampMs(row.expires_at);
    return {
      pk: String(row.user_id),
      summary: `tier=${tier} founding=${foundingNum ?? '-'} exp=${expMs ?? '-'}`,
      digest: digestCanonical({
        tier,
        source: String(row.source || 'default'),
        founding_number: foundingNum,
        expires_at: expMs,
        pending_invite_code: row.pending_invite_code ? String(row.pending_invite_code) : null
      })
    };
  }
  if (table === 'invite_codes') {
    const used = Number(row.used_count ?? 0);
    const maxUses = Number(row.max_uses ?? 1);
    const grantDays = row.grant_days == null ? null : Number(row.grant_days);
    return {
      pk: String(row.code),
      summary: `kind=${String(row.kind || '')} days=${grantDays ?? '-'} used=${used}/${maxUses} disabled=${Boolean(row.disabled)}`,
      digest: digestCanonical({
        kind: String(row.kind || ''),
        grant_tier: String(row.grant_tier || ''),
        grant_days: grantDays,
        max_uses: maxUses,
        used_count: used,
        disabled: Boolean(row.disabled),
        expires_at: normalizeTimestampMs(row.expires_at)
      })
    };
  }
  if (table === 'invite_redemptions') {
    return {
      pk: String(row.id),
      summary: `code=${String(row.code || '')} user=${String(row.user_id || '')} tier=${String(row.granted_tier || '')}`,
      digest: digestCanonical({
        code: String(row.code || ''),
        user_id: String(row.user_id || ''),
        code_kind: String(row.code_kind || ''),
        granted_tier: String(row.granted_tier || '')
      })
    };
  }
  if (table === 'gallery_works') {
    const ver = Number(row.version ?? 1);
    const payloadDigest = digestCanonical(parseJsonValue(row.payload ?? {}));
    return {
      pk: String(row.id),
      summary: `ver=${ver} payload=${payloadDigest}`,
      digest: digestCanonical({
        owner_id: row.owner_id == null ? null : String(row.owner_id),
        source_map_id: row.source_map_id == null ? null : String(row.source_map_id),
        version: ver,
        payloadDigest
      })
    };
  }
  if (table === 'user_feedback') {
    const ownerUserId = row.user_id == null ? null : String(row.user_id);
    const bodyDigest = digestCanonical({
      user_id: ownerUserId,
      category: String(row.category || ''),
      title: String(row.title || ''),
      description: String(row.description || ''),
      screenshot_data_url: String(row.screenshot_data_url || ''),
      diagnostics: parseJsonValue(row.diagnostics ?? {}),
      status: String(row.status || 'open'),
      admin_reply: String(row.admin_reply || '')
    });
    return {
      pk: String(row.id),
      summary: `user=${ownerUserId ?? 'guest'} status=${String(row.status || 'open')} body=${bodyDigest}`,
      digest: bodyDigest
    };
  }
  return null;
}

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

  // ── 1. 行数对比（全部登记业务表）────────────────────────────────────────────
  log('\n① 行数对比');
  log('  表'.padEnd(30) + (oldPool ? '旧库'.padEnd(8) : '') + '新库'.padEnd(8) + '判定');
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
      '  ' + t.padEnd(28) + (oldPool ? String(o).padEnd(8) : '') + String(n).padEnd(8) + verdict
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
    ['孤儿 gallery_works（作者 user 不存在）', 'gallery_works', 'users', 'SELECT COUNT(*)::int AS c FROM gallery_works w LEFT JOIN users u ON w.owner_id = u.id WHERE w.owner_id IS NOT NULL AND u.id IS NULL'],
    ['孤儿 analytics_daily_active_users（user 不存在）', 'analytics_daily_active_users', 'users', 'SELECT COUNT(*)::int AS c FROM analytics_daily_active_users a LEFT JOIN users u ON a.user_id = u.id WHERE u.id IS NULL'],
    ['孤儿 user_feedback（user 不存在）', 'user_feedback', 'users', 'SELECT COUNT(*)::int AS c FROM user_feedback f LEFT JOIN users u ON f.user_id = u.id WHERE f.user_id IS NOT NULL AND u.id IS NULL']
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

  // ── 5. 核心表逐主键版本与内容摘要核对（防止 ON CONFLICT DO NOTHING 跳过旧版本产生假成功）──
  if (oldPool) {
    log('\n⑤ 核心表逐主键版本与内容摘要核对（旧库 vs 新库）');
    const pkCompareTables = [
      'users',
      'maps',
      'map_pro_ops',
      'user_entitlements',
      'invite_codes',
      'invite_redemptions',
      'gallery_works',
      'user_feedback'
    ];
    for (const table of pkCompareTables) {
      if (!oldTableSet.has(table) || !newTableSet.has(table)) continue;
      const [{ rows: oldRows }, { rows: newRows }] = await Promise.all([
        oldPool.query(`SELECT * FROM "${table}"`),
        newPool.query(`SELECT * FROM "${table}"`)
      ]);
      const newByPk = new Map();
      for (const r of newRows) {
        const sig = buildRowSignature(table, r);
        if (sig) newByPk.set(sig.pk, sig);
      }
      const missingKeys = [];
      const driftEntries = [];
      for (const r of oldRows) {
        const oldSig = buildRowSignature(table, r);
        if (!oldSig) continue;
        const targetSig = newByPk.get(oldSig.pk);
        if (!targetSig) {
          missingKeys.push(oldSig.pk);
        } else if (targetSig.digest !== oldSig.digest) {
          driftEntries.push(`${oldSig.pk}（旧: ${oldSig.summary} vs 新: ${targetSig.summary}）`);
        }
      }
      if (missingKeys.length === 0 && driftEntries.length === 0) {
        log(`  ✓ ${table.padEnd(20)} 已逐主键核对 ${oldRows.length} 行，版本与内容摘要完全一致`);
      } else {
        if (missingKeys.length > 0) {
          const sample = missingKeys.slice(0, 5).join(', ');
          const msg = `${table} 在新库缺失 ${missingKeys.length} 条源主键（示例: ${sample}）`;
          log(`  ✗ ${msg}`);
          recordFailure(msg);
        }
        if (driftEntries.length > 0) {
          const sample = driftEntries.slice(0, 5).join('; ');
          const msg = `${table} 发现 ${driftEntries.length} 条同键异值（${sample}）`;
          log(`  ✗ ${msg}`);
          recordFailure(msg);
        }
      }
    }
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
