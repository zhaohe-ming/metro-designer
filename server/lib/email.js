// 邮件发送工具：默认走 Resend；本地开发环境未配置 RESEND_API_KEY 时退化到 console.log。
// 生产环境（NODE_ENV === 'production'）或已显式配置 RESEND_API_KEY 时，若发信失败绝不静默伪装成功，
// 而是明确返回 { ok: false, reason } 以便路由回滚孤儿注册记录并提示用户稍后重试。

const RESEND_API_KEY = (process.env.RESEND_API_KEY || '').trim();
const EMAIL_FROM = (process.env.EMAIL_FROM || 'TransitCanvas <onboarding@resend.dev>').trim();
const APP_BASE_URL = (process.env.APP_BASE_URL || process.env.FRONTEND_ORIGIN || 'http://localhost:3000')
  .split(',')[0]
  .trim()
  .replace(/\/$/, '');

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

function isStrictEmailDelivery() {
  if (process.env.EMAIL_CONSOLE_FALLBACK === '1') return false;
  return process.env.NODE_ENV === 'production' || Boolean(RESEND_API_KEY);
}

function logToConsole(label, to, subject, html, text) {
  console.log('────────────────────────────────────────────────────────');
  console.log(`[email:${label}] to=${to}`);
  console.log(`[email:${label}] subject=${subject}`);
  console.log(`[email:${label}] text:\n${text}`);
  if (process.env.EMAIL_DEBUG_HTML === '1') {
    console.log(`[email:${label}] html:\n${html}`);
  }
  console.log('────────────────────────────────────────────────────────');
}

async function sendViaResend({ to, subject, html, text }, fetchImpl = fetch) {
  if (!RESEND_API_KEY) {
    return { ok: false, reason: 'no_key' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetchImpl(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${RESEND_API_KEY}`
      },
      body: JSON.stringify({
        from: EMAIL_FROM,
        to: [to],
        subject,
        html,
        text
      }),
      signal: controller.signal
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      console.error(`[email] Resend rejected ${response.status} ${body.slice(0, 300)}`);
      return { ok: false, reason: `resend_${response.status}` };
    }
    return { ok: true };
  } catch (err) {
    console.error('[email] Resend network error', err.message || err);
    return { ok: false, reason: err.name === 'AbortError' ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
  }
}

function escape(value) {
  return String(value || '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

function brandedShell(title, body, footerHtml) {
  const foot =
    footerHtml ||
    '如果不是你本人操作，请忽略此邮件，密码不会变化。<br/>链接将在 15 分钟后失效。';
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif">
  <div style="max-width:520px;margin:32px auto;background:#ffffff;border-radius:14px;padding:32px 32px 28px;box-shadow:0 8px 24px rgba(15,23,42,.06)">
    <div style="font-size:14px;letter-spacing:.04em;color:#2563eb;font-weight:700;margin-bottom:18px">TRANSITCANVAS · 轨道工坊</div>
    <h1 style="font-size:20px;line-height:1.35;color:#0f172a;margin:0 0 16px">${escape(title)}</h1>
    ${body}
    <div style="margin-top:28px;padding-top:18px;border-top:1px solid #e2e8f0;font-size:12px;color:#94a3b8;line-height:1.6">
      ${foot}
    </div>
  </div>
</body></html>`;
}

async function deliverOrFallback(label, payload, fetchImpl = fetch) {
  const viaResend = await sendViaResend(payload, fetchImpl);
  if (viaResend.ok) return viaResend;
  if (isStrictEmailDelivery()) {
    return viaResend;
  }
  logToConsole(label, payload.to, payload.subject, payload.html, payload.text);
  return { ok: true, fallback: 'console' };
}

async function sendVerificationEmail({ to, username, token }, fetchImpl = fetch) {
  const link = `${APP_BASE_URL}/verify-email?token=${encodeURIComponent(token)}`;
  const subject = '验证你的 TransitCanvas（轨道工坊）邮箱';
  const text = [
    `你好 ${username || '设计师'}，`,
    '',
    '请点击下方链接完成邮箱验证（15 分钟内有效）：',
    link,
    '',
    '如果不是你本人操作，请忽略此邮件。'
  ].join('\n');
  const html = brandedShell(
    '验证你的邮箱',
    `<p style="font-size:15px;color:#334155;line-height:1.65;margin:0 0 18px">
      你好 <strong>${escape(username || '设计师')}</strong>，欢迎加入 TransitCanvas（轨道工坊）。点击下方按钮完成邮箱验证：
    </p>
    <p style="margin:0 0 18px">
      <a href="${link}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:11px 22px;border-radius:8px;font-weight:600;font-size:15px">完成验证</a>
    </p>
    <p style="font-size:13px;color:#64748b;line-height:1.6;margin:0;word-break:break-all">
      如果按钮无法点击，请复制以下链接到浏览器：<br/>${link}
    </p>`
  );
  return deliverOrFallback('verify', { to, subject, html, text }, fetchImpl);
}

async function sendPasswordResetEmail({ to, username, token }, fetchImpl = fetch) {
  const link = `${APP_BASE_URL}/reset-password?token=${encodeURIComponent(token)}`;
  const subject = '重置你的 TransitCanvas（轨道工坊）密码';
  const text = [
    `你好 ${username || '设计师'}，`,
    '',
    '你刚刚发起了密码重置请求，请点击下方链接完成（15 分钟内有效）：',
    link,
    '',
    '如果不是你本人操作，请忽略此邮件。'
  ].join('\n');
  const html = brandedShell(
    '重置你的密码',
    `<p style="font-size:15px;color:#334155;line-height:1.65;margin:0 0 18px">
      你好 <strong>${escape(username || '设计师')}</strong>，我们收到了重置 TransitCanvas（轨道工坊）密码的请求。点击下方按钮设置新密码：
    </p>
    <p style="margin:0 0 18px">
      <a href="${link}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:11px 22px;border-radius:8px;font-weight:600;font-size:15px">设置新密码</a>
    </p>
    <p style="font-size:13px;color:#64748b;line-height:1.6;margin:0;word-break:break-all">
      如果按钮无法点击，请复制以下链接到浏览器：<br/>${link}
    </p>`
  );
  return deliverOrFallback('reset', { to, subject, html, text }, fetchImpl);
}

const FEEDBACK_CATEGORY_CN = {
  bug: 'Bug 报错',
  feature: '功能建议',
  experience: '交互与性能',
  other: '其他反馈'
};

async function sendFeedbackNotificationEmail({ to, feedback }, fetchImpl = fetch) {
  if (!to || !feedback) return { ok: false, reason: 'missing_params' };
  const catLabel = FEEDBACK_CATEGORY_CN[feedback.category] || feedback.category || '其他反馈';
  const subject = `[TransitCanvas 反馈 · ${catLabel}] ${String(feedback.title || '').slice(0, 60)}`;
  const diagEntries = Object.entries(feedback.diagnostics || {}).map(([k, v]) => `${k}: ${v}`);
  const text = [
    `收到一条新的站内反馈（${catLabel}）：`,
    '',
    `标题：${feedback.title}`,
    `提交人：${feedback.username || '游客'}${feedback.contactEmail ? ` (${feedback.contactEmail})` : ''}`,
    `是否附带截图：${feedback.screenshotDataUrl ? '是（请登录站内管理员收件箱查看）' : '否'}`,
    '',
    '详细描述：',
    feedback.description,
    '',
    diagEntries.length > 0 ? `环境诊断：\n${diagEntries.join('\n')}` : '环境诊断：未附带',
    '',
    `前往处理：${APP_BASE_URL}`
  ].join('\n');
  const html = brandedShell(
    `新反馈 · ${catLabel}`,
    `<p style="font-size:14px;color:#334155;line-height:1.6;margin:0 0 12px">
      <strong>标题：</strong>${escape(feedback.title)}<br/>
      <strong>提交人：</strong>${escape(feedback.username || '游客')}${feedback.contactEmail ? `（${escape(feedback.contactEmail)}）` : ''}<br/>
      <strong>截图：</strong>${feedback.screenshotDataUrl ? '已附带截图（请登录站内反馈收件箱查看）' : '未附带'}
    </p>
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px 14px;font-size:14px;color:#0f172a;line-height:1.65;white-space:pre-wrap;margin:0 0 14px">${escape(feedback.description)}</div>
    ${
      diagEntries.length > 0
        ? `<p style="font-size:12px;color:#64748b;line-height:1.6;margin:0 0 14px"><strong>环境诊断：</strong><br/>${diagEntries.map((line) => escape(line)).join('<br/>')}</p>`
        : ''
    }
    <p style="margin:0">
      <a href="${APP_BASE_URL}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;font-size:14px">打开工作台处理反馈</a>
    </p>`,
    '这是一封由 TransitCanvas 反馈中心自动触发的管理员提醒邮件，请登录站内「问题反馈 → 收件箱」直接回复用户。'
  );
  return deliverOrFallback('feedback', { to, subject, html, text }, fetchImpl);
}

module.exports = {
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendFeedbackNotificationEmail,
  isStrictEmailDelivery,
  APP_BASE_URL,
  EMAIL_FROM,
  hasResendKey: () => Boolean(RESEND_API_KEY)
};
