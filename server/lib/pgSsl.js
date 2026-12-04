'use strict';
const fs = require('fs');

/**
 * 构建 PostgreSQL SSL 配置：
 * - 默认开启证书与主机名校验（rejectUnauthorized: true）；
 * - 本地无 SSL 库可设 DB_SSL=false（或 OLD_DB_SSL=false / NEW_DB_SSL=false）；
 * - 使用私有 CA 时可通过 DB_SSL_CA 传入 PEM 文本或证书文件路径；
 * - 仅在明确知晓风险的受控环境才可通过 DB_SSL_REJECT_UNAUTHORIZED=false 关闭校验。
 */
function buildPgSslConfig(prefix = '', env = process.env) {
  const sslKey = prefix ? `${prefix}_DB_SSL` : 'DB_SSL';
  const rejectKey = prefix ? `${prefix}_DB_SSL_REJECT_UNAUTHORIZED` : 'DB_SSL_REJECT_UNAUTHORIZED';
  const caKey = prefix ? `${prefix}_DB_SSL_CA` : 'DB_SSL_CA';

  if (env[sslKey] === 'false') return false;

  const rawReject = env[rejectKey] ?? env.DB_SSL_REJECT_UNAUTHORIZED;
  const rejectUnauthorized = rawReject === 'false' ? false : true;

  const rawCa = String(env[caKey] || env.DB_SSL_CA || '').trim();
  let ca;
  if (rawCa) {
    if (rawCa.includes('-----BEGIN')) {
      ca = rawCa.replace(/\\n/g, '\n');
    } else if (fs.existsSync(rawCa)) {
      ca = fs.readFileSync(rawCa, 'utf8');
    }
  }

  return {
    rejectUnauthorized,
    ...(ca ? { ca } : {})
  };
}

module.exports = { buildPgSslConfig };
