const jwt = require('jsonwebtoken');

module.exports = function registerAiRoutes(app, ctx) {
  const { ai, aiLimiter, asyncHandler, clientKey, JWT_SECRET, membership, aiUsageStore, verifyLoginPayload, analytics } = ctx;

  // ── AI 接入（支持官方每日免费额度 + 持久化 + 单 IP 硬顶 + 用户本地自填 API Key 安全透传）──
  const AI_DAILY_EDIT_LIMIT = Math.max(1, Number(process.env.AI_DAILY_EDIT_LIMIT) || 20);
  const AI_DAILY_TRANSLATE_LIMIT = Math.max(1, Number(process.env.AI_DAILY_TRANSLATE_LIMIT) || 80);
  const AI_DAILY_IP_EDIT_CAP = Math.max(10, Number(process.env.AI_DAILY_IP_EDIT_CAP) || 35);
  const AI_DAILY_IP_TRANSLATE_CAP = Math.max(30, Number(process.env.AI_DAILY_IP_TRANSLATE_CAP) || 140);
  const fallbackDailyUsageMap = new Map(); // 无 aiUsageStore 时的内存回退

  function currentUtc8DateKey() {
    return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  }

  function pruneAiUsageIfNeeded(today) {
    if (fallbackDailyUsageMap.size < 2000) return;
    for (const key of fallbackDailyUsageMap.keys()) {
      if (!key.startsWith(today)) fallbackDailyUsageMap.delete(key);
    }
  }

  async function resolveUserAiPolicy(userId) {
    if (userId && membership) {
      try {
        const m = await membership.resolveUserContext(userId);
        return {
          edit: m.active ? m.limits.aiDailyEditLimit : AI_DAILY_EDIT_LIMIT,
          translate: m.active ? m.limits.aiDailyTranslateLimit : AI_DAILY_TRANSLATE_LIMIT,
          isAdmin: Boolean(m.isAdmin)
        };
      } catch {
        /* 会员服务查询异常时优雅回退默认限额，绝不阻断主功能 */
      }
    }
    return { edit: AI_DAILY_EDIT_LIMIT, translate: AI_DAILY_TRANSLATE_LIMIT, isAdmin: false };
  }

  async function readSubjectUsage(kind, subjectKey) {
    if (!subjectKey) return 0;
    if (aiUsageStore) {
      try {
        return await aiUsageStore.getUsed(kind, subjectKey);
      } catch {
        /* DB 短暂抖动时优雅回退内存计数 */
      }
    }
    const today = currentUtc8DateKey();
    return fallbackDailyUsageMap.get(`${today}:${kind}:${subjectKey}`) || 0;
  }

  async function getAiQuotaRemaining(kind, userKey, limitOverride) {
    const fallback = kind === 'translate' ? AI_DAILY_TRANSLATE_LIMIT : AI_DAILY_EDIT_LIMIT;
    const limit = Number.isFinite(Number(limitOverride)) && Number(limitOverride) > 0 ? Number(limitOverride) : fallback;
    if (!userKey) return { limit, used: 0, remaining: limit };
    const used = await readSubjectUsage(kind, userKey);
    return { limit, used, remaining: Math.max(0, limit - used) };
  }

  async function checkIpDailyCap(kind, ipKey, isAdmin) {
    if (isAdmin || !ipKey) return { ok: true };
    const cap = kind === 'translate' ? AI_DAILY_IP_TRANSLATE_CAP : AI_DAILY_IP_EDIT_CAP;
    const used = await readSubjectUsage(kind, ipKey);
    if (used >= cap) {
      return {
        ok: false,
        cap,
        message: `当前网络环境今日官方 AI 体验额度已达上限（${cap} 次）。在「API 设置」填写自有 API Key 可继续调用；费用与额度由所选服务商决定，本站请求频率限制仍适用`
      };
    }
    return { ok: true, cap, remaining: Math.max(0, cap - used) };
  }

  async function getAiQuotaSnapshot(userId, limits) {
    const [editQ, transQ] = await Promise.all([
      getAiQuotaRemaining('edit', userId, limits?.aiDailyEditLimit),
      getAiQuotaRemaining('translate', userId, limits?.aiDailyTranslateLimit)
    ]);
    return {
      editLimit: editQ.limit,
      editRemaining: editQ.remaining,
      translateLimit: transQ.limit,
      translateRemaining: transQ.remaining
    };
  }

  async function consumeAiQuota(kind, userKey, ipKey) {
    const keys = [userKey, ipKey && ipKey !== userKey ? ipKey : null].filter(Boolean);
    for (const subject of keys) {
      if (aiUsageStore) {
        try {
          await aiUsageStore.increment(kind, subject);
          continue;
        } catch {
          /* fallback to memory */
        }
      }
      const today = currentUtc8DateKey();
      pruneAiUsageIfNeeded(today);
      const k = `${today}:${kind}:${subject}`;
      fallbackDailyUsageMap.set(k, (fallbackDailyUsageMap.get(k) || 0) + 1);
    }
    // 同步记入不含账号/IP 的长期每日聚合计数，确保 30/90 天趋势不受短期配额明细清理影响
    if (analytics && typeof analytics.recordEvent === 'function') {
      analytics.recordEvent('ai_official_use', kind === 'translate' ? 'translate' : 'edit').catch(() => {});
    }
  }

  function readCustomAiHeaders(req) {
    const apiKey = String(req.headers['x-custom-ai-key'] || '').trim();
    const baseUrl = String(req.headers['x-custom-ai-base-url'] || '').trim();
    const model = String(req.headers['x-custom-ai-model'] || '').trim();
    if (!apiKey) return undefined;
    return { apiKey, baseUrl, model };
  }

  // 允许已登录用户使用官方额度或自有 Key；未登录访客/离线桌面用户若配置了自有 Key 也直接放行
  async function authOrCustomKey(req, res, next) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (token) {
      try {
        const payload = jwt.verify(token, JWT_SECRET);
        if (!payload.purpose || payload.purpose === 'login') {
          const valid = verifyLoginPayload ? await verifyLoginPayload(payload) : true;
          if (valid) {
            req.userId = payload.userId;
            return next();
          }
        }
      } catch {
        // 若携带了自有 Key，即使登录 token 过期/失效也不阻断 AI 调用
      }
    }
    const custom = readCustomAiHeaders(req);
    if (custom?.apiKey) {
      req.userId = null;
      return next();
    }
    return res.status(401).json({
      code: 'AUTH_OR_KEY_REQUIRED',
      message: '请先登录使用免费 AI 额度，或在右上角「API 设置」中填入自有 API Key 直接使用'
    });
  }

  async function tryReadOptionalUserId(req) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!token) return null;
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      if (payload.purpose && payload.purpose !== 'login') return null;
      const valid = verifyLoginPayload ? await verifyLoginPayload(payload) : true;
      return valid ? payload.userId : null;
    } catch {
      return null;
    }
  }

  app.get('/api/ai/status', asyncHandler(async (req, res) => {
    const authUid = await tryReadOptionalUserId(req);
    const uid = authUid || `ip:${clientKey(req)}`;
    const policy = await resolveUserAiPolicy(authUid);
    const [editQ, transQ] = await Promise.all([
      getAiQuotaRemaining('edit', uid, policy.edit),
      getAiQuotaRemaining('translate', uid, policy.translate)
    ]);
    res.json({
      officialAvailable: ai.hasKey(),
      defaultModel: ai.DEEPSEEK_MODEL,
      editDailyLimit: editQ.limit,
      editRemaining: editQ.remaining,
      translateDailyLimit: transQ.limit,
      translateRemaining: transQ.remaining
    });
  }));

  app.post('/api/ai/test-key', aiLimiter, asyncHandler(async (req, res) => {
    // 优先读取请求头中的自定义 Key，保留 body 字段兼容旧客户端过渡
    const apiKey = String(req.headers['x-custom-ai-key'] || req.body?.apiKey || '').trim();
    const baseUrl = String(req.headers['x-custom-ai-base-url'] || req.body?.baseUrl || '').trim();
    const model = String(req.headers['x-custom-ai-model'] || req.body?.model || '').trim();
    if (!apiKey) {
      return res.status(400).json({ message: '请先填写 API Key' });
    }
    const t0 = Date.now();
    const result = await ai.chatCompletion({
      messages: [{ role: 'user', content: 'Reply with OK only.' }],
      temperature: 0,
      maxTokens: 8,
      timeoutMs: 15_000,
      customConfig: { apiKey, baseUrl, model }
    });
    if (!result.ok) {
      return res.status(400).json({
        ok: false,
        reason: result.reason,
        message: result.message || `连接测试失败（${result.reason}）`
      });
    }
    res.json({
      ok: true,
      model: result.model,
      latencyMs: Date.now() - t0
    });
  }));

  // 站名中 → 英 翻译：单次 chat 调用，限制字数防滥用。
  app.post('/api/ai/translate-station', authOrCustomKey, aiLimiter, asyncHandler(async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ message: '请提供要翻译的站名' });
    if (name.length > 64) return res.status(400).json({ message: '站名过长' });

    const customConfig = readCustomAiHeaders(req);
    const ipKey = `ip:${clientKey(req)}`;
    const quotaKey = req.userId || ipKey;

    if (!customConfig) {
      if (!ai.hasKey()) {
        return res.status(503).json({
          code: 'AI_KEY_REQUIRED',
          message: '平台暂未配置官方 AI 密钥，请在 AI 助手「API 设置」中填入自有 API Key'
        });
      }
      const policy = await resolveUserAiPolicy(req.userId);
      const q = await getAiQuotaRemaining('translate', quotaKey, policy.translate);
      res.setHeader('X-AI-Quota-Limit', String(q.limit));
      res.setHeader('X-AI-Quota-Remaining', String(q.remaining));
      if (q.remaining <= 0) {
        return res.status(429).json({
          code: 'AI_QUOTA_EXCEEDED',
          message: `今日官方站名翻译额度（${q.limit} 次）已用完。在 AI 助手「API 设置」填写自有 API Key 可继续调用；费用与额度由所选服务商决定，本站请求频率限制仍适用`
        });
      }
      const ipCheck = await checkIpDailyCap('translate', ipKey, policy.isAdmin);
      if (!ipCheck.ok) {
        return res.status(429).json({ code: 'AI_IP_QUOTA_EXCEEDED', message: ipCheck.message });
      }
    }

    // System prompt 锁死输出格式；约束 LLM 只回拼音 / 英文，不带任何额外文字。
    const result = await ai.chatCompletion({
      messages: [
        {
          role: 'system',
          content:
            '你是一个专业的轨道交通站名翻译。\n' +
            '规则：\n' +
            '1. 把用户给的中文站名翻译为常见的英文 / 拼音写法（用于地铁线路图）。\n' +
            '2. 通用规则：地名用拼音首字母大写（如 "北京西站" → "Beijing West Railway Station"）；\n' +
            '   含通用词的（机场、火车站、公园、广场、医院等）用英文意译 + 拼音地名。\n' +
            '3. 只输出最终英文 / 拼音，不要任何解释、引号、标点。\n' +
            '4. 严格控制在一行内，60 字符以内。'
        },
        { role: 'user', content: name }
      ],
      temperature: 0.2,
      maxTokens: 64,
      customConfig
    });

    if (!result.ok) {
      const status = result.reason?.startsWith('invalid_') || result.reason?.includes('base_url') ? 400 : 502;
      return res.status(status).json({ message: result.message || `翻译失败（${result.reason}），请稍后重试` });
    }
    if (!customConfig) {
      await consumeAiQuota('translate', quotaKey, ipKey);
    } else if (analytics) {
      analytics.recordEvent('ai_byok_use', 'translate').catch(() => {});
    }
    const choice = result.data?.choices?.[0]?.message?.content || '';
    // 防御性裁剪：模型偶尔会回带引号 / 多行的输出
    const english = String(choice)
      .split('\n')[0]
      .replace(/^["'""]+|["'""]+$/g, '')
      .trim()
      .slice(0, 80);
    if (!english) {
      return res.status(502).json({ message: '翻译返回为空，请重试' });
    }
    res.json({ name, english });
  }));

  // 批量站名中 → 英 翻译：单次 JSON chat 调用最多处理 40 个站名，消耗 1 次翻译额度。
  app.post('/api/ai/translate-stations', authOrCustomKey, aiLimiter, asyncHandler(async (req, res) => {
    const rawNames = Array.isArray(req.body?.names) ? req.body.names : null;
    if (!rawNames) return res.status(400).json({ message: '请提供要翻译的站名列表' });
    const uniqueNames = [];
    const seen = new Set();
    for (const item of rawNames) {
      const cleaned = String(item || '').trim().replace(/\s+/g, ' ');
      if (!cleaned) continue;
      if (cleaned.length > 64) {
        return res.status(400).json({ message: `站名过长：${cleaned.slice(0, 16)}…` });
      }
      if (!seen.has(cleaned)) {
        seen.add(cleaned);
        uniqueNames.push(cleaned);
      }
    }
    if (uniqueNames.length === 0) {
      return res.status(400).json({ message: '请至少提供一个有效站名' });
    }
    if (uniqueNames.length > 40) {
      return res.status(400).json({ message: '单次批量翻译最多支持 40 个站点，请分批请求' });
    }

    const customConfig = readCustomAiHeaders(req);
    const ipKey = `ip:${clientKey(req)}`;
    const quotaKey = req.userId || ipKey;

    if (!customConfig) {
      if (!ai.hasKey()) {
        return res.status(503).json({
          code: 'AI_KEY_REQUIRED',
          message: '平台暂未配置官方 AI 密钥，请在 AI 助手「API 设置」中填入自有 API Key'
        });
      }
      const policy = await resolveUserAiPolicy(req.userId);
      const q = await getAiQuotaRemaining('translate', quotaKey, policy.translate);
      res.setHeader('X-AI-Quota-Limit', String(q.limit));
      res.setHeader('X-AI-Quota-Remaining', String(q.remaining));
      if (q.remaining <= 0) {
        return res.status(429).json({
          code: 'AI_QUOTA_EXCEEDED',
          message: `今日官方站名翻译额度（${q.limit} 次）已用完。在 AI 助手「API 设置」填写自有 API Key 可继续调用；费用与额度由所选服务商决定，本站请求频率限制仍适用`
        });
      }
      const ipCheck = await checkIpDailyCap('translate', ipKey, policy.isAdmin);
      if (!ipCheck.ok) {
        return res.status(429).json({ code: 'AI_IP_QUOTA_EXCEEDED', message: ipCheck.message });
      }
    }

    const result = await ai.chatCompletion({
      messages: [
        {
          role: 'system',
          content:
            '你是一个专业的轨道交通站名翻译。\n' +
            '任务：将输入 JSON 数组中的每个中文轨道交通站名翻译为标准的英文 / 拼音副站名（用于地铁线路图与导视图）。\n' +
            '规则：\n' +
            '1. 地名用拼音首字母大写（如 "天府广场" → "Tianfu Square"，"北京西站" → "Beijing West Railway Station"）。\n' +
            '2. 含机场、火车站、公园、广场、医院、大学、体育中心等通用词用常见英文意译 + 拼音地名。\n' +
            '3. 如果输入已经是英文或日文站名，请输出其常用英文拼写/罗马音。\n' +
            '4. 只输出一个合法 JSON 对象，键必须与输入站名完全一致，值为 60 字符以内的单行字符串；严禁输出 Markdown 代码块或任何额外解释。'
        },
        { role: 'user', content: JSON.stringify(uniqueNames) }
      ],
      temperature: 0.2,
      maxTokens: Math.min(2048, Math.max(256, uniqueNames.length * 48)),
      customConfig
    });

    if (!result.ok) {
      const status = result.reason?.startsWith('invalid_') || result.reason?.includes('base_url') ? 400 : 502;
      return res.status(status).json({ message: result.message || `批量翻译失败（${result.reason}），请稍后重试` });
    }

    const rawText = String(result.data?.choices?.[0]?.message?.content || '').trim();
    const cleanedJson = rawText
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();

    let parsed = null;
    try {
      parsed = JSON.parse(cleanedJson);
    } catch {
      const start = cleanedJson.indexOf('{');
      const end = cleanedJson.lastIndexOf('}');
      if (start >= 0 && end > start) {
        try {
          parsed = JSON.parse(cleanedJson.slice(start, end + 1));
        } catch {
          parsed = null;
        }
      }
    }

    const sourceObj =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed.translations && typeof parsed.translations === 'object' && !Array.isArray(parsed.translations)
            ? parsed.translations
            : parsed)
        : null;

    if (!sourceObj) {
      return res.status(502).json({ message: '批量翻译结果解析失败，请重试' });
    }

    const translations = {};
    for (const origName of uniqueNames) {
      const candidate = sourceObj[origName];
      if (typeof candidate !== 'string') continue;
      const clean = candidate
        .split('\n')[0]
        .replace(/^["'""]+|["'""]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80);
      if (clean) translations[origName] = clean;
    }

    const translatedCount = Object.keys(translations).length;
    if (translatedCount === 0) {
      return res.status(502).json({ message: '批量翻译未返回有效结果，请重试' });
    }

    if (!customConfig) {
      await consumeAiQuota('translate', quotaKey, ipKey);
    } else if (analytics) {
      analytics.recordEvent('ai_byok_use', 'translate').catch(() => {});
    }

    res.json({ translations, translatedCount });
  }));

  // ── AI Phase B: 自然语言编辑 ─────────────────────────────────────────────
  // 思路：用户用中文描述意图 → DeepSeek tool calling 把它拆成一组结构化操作
  // → 后端做必要校验（id 存在、颜色合法、长度限制）→ 前端直接 apply（用现有 mutation 路径，
  // 走 pushHistory 拿到统一 undo）。本路由本身不修改地图持久化，只翻译意图。
  const AI_EDIT_TOOLS = [
    {
      type: 'function',
      function: {
        name: 'create_new_line_with_stations',
        description: '从零创建一条包含全新站点序列的干线或放射线。若 stationNames 中包含 1 个或多个当前地图已有同名站，前端会自动复用所有同名站作为精确换乘锚点并在锚点之间平滑分段排站！还可通过 targetCenter 指定线路围绕某个轻城市片区坐标落位。',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: '新线路名，如"1号线"' },
            color: { type: 'string', description: '6 位十六进制颜色，如 #e11d48' },
            stationNames: {
              type: 'array',
              items: { type: 'string' },
              description: '按线路顺序排列的站点名称数组，最少 2 个，最多 30 个。'
            },
            direction: {
              type: 'string',
              enum: ['east_west', 'north_south', 'nw_se', 'sw_ne'],
              description: '可选：整体走向（east_west / north_south / nw_se / sw_ne；穿过已有单站时缺省会自动取正交 90° 方向）'
            },
            targetCenter: {
              type: 'object',
              properties: {
                x: { type: 'number' },
                y: { type: 'number' }
              },
              required: ['x', 'y'],
              description: '可选：希望该线路中心对准的画布坐标（例如对准轻城市某个核心片区坐标）'
            }
          },
          required: ['name', 'color', 'stationNames']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'create_loop_line',
        description: '直接创建一条闭合圆弧/多边形环线（如"4号线环线"、"内环线"）。若 stationNames 中包含已有放射线站点名，会自动与这些站点交汇形成换乘站！',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: '环线名称，如"4号线"或"2号环线"' },
            color: { type: 'string', description: '6 位十六进制颜色' },
            stationNames: {
              type: 'array',
              items: { type: 'string' },
              description: '按顺时针排列的环线站名列表（首尾不要重复写同一站），最少 3 个，建议 6-14 个。'
            },
            radius: { type: 'number', description: '可选：环线半径像素（建议 140-340，不传则根据现有线网尺寸自动匹配）' },
            centerX: { type: 'number', description: '可选：环心 X 坐标' },
            centerY: { type: 'number', description: '可选：环心 Y 坐标' }
          },
          required: ['name', 'color', 'stationNames']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'close_line_loop',
        description: '把一条现有的非闭合线路首尾两端直接连起来闭合成为环线。',
        parameters: {
          type: 'object',
          properties: {
            lineId: { type: 'string', description: '要首尾闭环的既有线路 id' }
          },
          required: ['lineId']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'create_branch_line',
        description: '在某条既有线路的指定站点上分叉拉出一条 Y 型支线（支线仍属于同一条线路，不是新建独立线路）。',
        parameters: {
          type: 'object',
          properties: {
            lineId: { type: 'string', description: '所属既有线路 id' },
            branchFromStationId: { type: 'string', description: '分叉起点的既有站点 id（必须在该线路上）' },
            newStationNames: {
              type: 'array',
              items: { type: 'string' },
              description: '支线上依次延伸的站名列表，1-15 个'
            },
            direction: {
              type: 'string',
              enum: ['east_west', 'north_south', 'nw_se', 'sw_ne', 'east', 'west', 'north', 'south'],
              description: '可选：支线延伸方向；不传则自动沿主干线 45° 外侧优雅分叉'
            }
          },
          required: ['lineId', 'branchFromStationId', 'newStationNames']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'batch_rename_stations',
        description: '一次性批量重命名多个站点（最适合给手绘草图的"站点 1..N"统一按城市/片区/枢纽风格智能起名，或整条线改名）。只需调用一次即可改完所有目标站！',
        parameters: {
          type: 'object',
          properties: {
            renames: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  stationId: { type: 'string', description: '既有站点 id' },
                  name: { type: 'string', description: '新站名（≤32字）' }
                },
                required: ['stationId', 'name']
              },
              description: '要重命名的 {stationId, name} 列表，最多 200 项'
            }
          },
          required: ['renames']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'merge_stations',
        description: '将 sourceStationId 合并入 targetStationId，使两站合二为一成为换乘站。',
        parameters: {
          type: 'object',
          properties: {
            sourceStationId: { type: 'string', description: '被合并移除的站点 id' },
            targetStationId: { type: 'string', description: '保留下来的目标换乘站 id' }
          },
          required: ['sourceStationId', 'targetStationId']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'configure_map',
        description: '调整画布主题、城市视觉预设、线路圆角半径、默认隐藏途经点，或切换/刷新「轻城市」极简地理底图模板。',
        parameters: {
          type: 'object',
          properties: {
            canvasTheme: { type: 'string', enum: ['light', 'dark'] },
            cityStyle: { type: 'string', enum: ['standard', 'beijing', 'shanghai', 'mtr', 'tokyo', 'london'] },
            cornerRadius: { type: 'number', description: '线路转角圆角半径 0-40' },
            hideWaypoints: { type: 'boolean', description: '是否默认隐藏途经点控制柄' },
            lightCityArchetype: {
              type: 'string',
              enum: ['shanghai_wide', 'london', 'tokyo', 'paris', 'newyork', 'shanghai', 'river', 'confluence', 'bay', 'ring', 'delta', 'lake', 'shuffle'],
              description: '轻城市地貌模板：shanghai_wide(上海全域市域宏观) / london(伦敦实景精细街网) / tokyo(东京实景精细街网) / paris(巴黎实景精细街网) / newyork(纽约实景精细街网) / shanghai(上海主城精细街网) / river(穿城大江) / confluence(两江交汇) / bay(湾区海港) / ring(平原环城) / delta(河网水乡) / lake(湖山新城) / shuffle(换随机种子)'
            }
          }
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'create_line',
        description: '创建一条新线路；stationIds 必须按线路顺序排列，至少 2 个；所有 id 必须是当前地图中已存在的站点。',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: '线路名，如"2号线"' },
            color: { type: 'string', description: '6 位十六进制颜色，如 #ffaa00' },
            stationIds: { type: 'array', items: { type: 'string' }, description: '站点 id 顺序数组' }
          },
          required: ['name', 'color', 'stationIds']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'create_line_via_extension',
        description: '新建一条线路，以一个已存在的站点为起点（锚点 / 换乘站），然后追加若干全新站点。锚点之外的站点会沿"远离 directionAwayFromStationId"的方向等距外推；不传则前端会在锚点所在的其他线路上找邻站作为方向参照，否则默认向 +x 方向。适合"新建 X 线，从 Y 站（与 Z 线换乘）出发，途经 A、B、C..."这类场景。',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: '新线路名' },
            color: { type: 'string', description: '6 位十六进制颜色' },
            anchorStationId: { type: 'string', description: '已存在的锚点站 id，会作为新线路的第一站，通常用于换乘' },
            newStationNames: {
              type: 'array',
              items: { type: 'string' },
              description: '要新建的站点名列表，按线路顺序、紧接锚点之后排列。最少 1 个，建议不超过 20 个。'
            },
            directionAwayFromStationId: {
              type: 'string',
              description: '可选：已存在的站点 id。新线路会从锚点向"远离此站"的方向延伸（用作方向参照点）。不传则前端自动找。'
            }
          },
          required: ['name', 'color', 'anchorStationId', 'newStationNames']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'recolor_line',
        description: '修改某条线路的颜色',
        parameters: {
          type: 'object',
          properties: {
            lineId: { type: 'string' },
            color: { type: 'string', description: '6 位十六进制' }
          },
          required: ['lineId', 'color']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'rename_line',
        description: '重命名某条线路',
        parameters: {
          type: 'object',
          properties: { lineId: { type: 'string' }, name: { type: 'string' } },
          required: ['lineId', 'name']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'delete_line',
        description: '删除某条线路（站点保留，只移除线路 + 经过的区间）',
        parameters: {
          type: 'object',
          properties: { lineId: { type: 'string' } },
          required: ['lineId']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'attach_station_to_line',
        description: '把已存在的站点接到某条线路的端点（开头或末尾）',
        parameters: {
          type: 'object',
          properties: {
            lineId: { type: 'string' },
            stationId: { type: 'string' },
            position: { type: 'string', enum: ['start', 'end'] }
          },
          required: ['lineId', 'stationId', 'position']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'create_station_between',
        description: '在某条线路上、两个相邻站点之间插入一个或多个新站点。多个站点会沿 after → before 方向等距分布。',
        parameters: {
          type: 'object',
          properties: {
            lineId: { type: 'string' },
            afterStationId: { type: 'string', description: '插入位置前一站的 id' },
            beforeStationId: { type: 'string', description: '插入位置后一站的 id' },
            names: {
              type: 'array',
              items: { type: 'string' },
              description: '要插入的新站点名字列表，按从 after 到 before 的顺序。最少 1 个，建议不超过 10 个。'
            }
          },
          required: ['lineId', 'afterStationId', 'beforeStationId', 'names']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'create_station_at_line_end',
        description: '在线路的端点（start = 起点之前 / end = 终点之后）新建一个或多个全新站点并自动连上区间。多个站点会沿线路延伸方向、等距外推。线路必须至少已有 2 个站点。',
        parameters: {
          type: 'object',
          properties: {
            lineId: { type: 'string' },
            position: { type: 'string', enum: ['start', 'end'], description: 'start = 接到起点之前，end = 接到终点之后' },
            names: {
              type: 'array',
              items: { type: 'string' },
              description: '要追加的新站点名字列表，按从端点向外的顺序。最少 1 个，建议不超过 10 个。'
            }
          },
          required: ['lineId', 'position', 'names']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'rename_station',
        description: '重命名站点',
        parameters: {
          type: 'object',
          properties: { stationId: { type: 'string' }, name: { type: 'string' } },
          required: ['stationId', 'name']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'delete_station',
        description: '删除站点（会从所有经过它的线路中移除）',
        parameters: {
          type: 'object',
          properties: { stationId: { type: 'string' } },
          required: ['stationId']
        }
      }
    }
  ];

  const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  // 后端做防御性校验：LLM 偶尔幻觉出不存在的 id 或离谱的颜色，必须在我们这一层挡掉。
  function validateAIOperation(op, lineIds, stationIds) {
    const inLines = (id) => lineIds.has(id);
    const inStations = (id) => stationIds.has(id);
    const checkName = (n) => typeof n === 'string' && n.trim().length > 0 && [...n].length <= 32;
    const checkColor = (c) => typeof c === 'string' && HEX_COLOR_RE.test(c);
    switch (op.type) {
      case 'create_new_line_with_stations': {
        if (!checkName(op.name) || !checkColor(op.color)) return false;
        if (!Array.isArray(op.stationNames) || op.stationNames.length < 2 || op.stationNames.length > 30) return false;
        if (!op.stationNames.every(checkName)) return false;
        if (op.direction !== undefined && !['east_west', 'north_south', 'nw_se', 'sw_ne'].includes(op.direction)) return false;
        if (op.targetCenter !== undefined) {
          if (
            !op.targetCenter ||
            typeof op.targetCenter.x !== 'number' ||
            !Number.isFinite(op.targetCenter.x) ||
            typeof op.targetCenter.y !== 'number' ||
            !Number.isFinite(op.targetCenter.y)
          ) {
            return false;
          }
        }
        return true;
      }
      case 'create_loop_line': {
        if (!checkName(op.name) || !checkColor(op.color)) return false;
        if (!Array.isArray(op.stationNames) || op.stationNames.length < 3 || op.stationNames.length > 30) return false;
        if (!op.stationNames.every(checkName)) return false;
        if (op.radius !== undefined && (typeof op.radius !== 'number' || !Number.isFinite(op.radius))) return false;
        if (op.centerX !== undefined && (typeof op.centerX !== 'number' || !Number.isFinite(op.centerX))) return false;
        if (op.centerY !== undefined && (typeof op.centerY !== 'number' || !Number.isFinite(op.centerY))) return false;
        return true;
      }
      case 'close_line_loop':
        return inLines(op.lineId);
      case 'create_branch_line': {
        if (!inLines(op.lineId) || !inStations(op.branchFromStationId)) return false;
        if (!Array.isArray(op.newStationNames) || op.newStationNames.length < 1 || op.newStationNames.length > 20) return false;
        if (!op.newStationNames.every(checkName)) return false;
        if (
          op.direction !== undefined &&
          !['east_west', 'north_south', 'nw_se', 'sw_ne', 'east', 'west', 'north', 'south'].includes(op.direction)
        ) {
          return false;
        }
        return true;
      }
      case 'batch_rename_stations': {
        if (!Array.isArray(op.renames) || op.renames.length < 1 || op.renames.length > 200) return false;
        return op.renames.every((r) => r && inStations(r.stationId) && checkName(r.name));
      }
      case 'merge_stations':
        return (
          inStations(op.sourceStationId) &&
          inStations(op.targetStationId) &&
          op.sourceStationId !== op.targetStationId
        );
      case 'configure_map': {
        if (op.canvasTheme !== undefined && !['light', 'dark'].includes(op.canvasTheme)) return false;
        if (op.cityStyle !== undefined && !['standard', 'beijing', 'shanghai', 'mtr', 'tokyo', 'london'].includes(op.cityStyle)) return false;
        if (
          op.cornerRadius !== undefined &&
          (typeof op.cornerRadius !== 'number' || op.cornerRadius < 0 || op.cornerRadius > 40)
        ) {
          return false;
        }
        if (op.hideWaypoints !== undefined && typeof op.hideWaypoints !== 'boolean') return false;
        if (
          op.lightCityArchetype !== undefined &&
          !['shanghai_wide', 'london', 'tokyo', 'paris', 'newyork', 'shanghai', 'river', 'confluence', 'bay', 'ring', 'delta', 'lake', 'shuffle'].includes(op.lightCityArchetype)
        ) {
          return false;
        }
        return true;
      }
      case 'create_line':
        if (!checkName(op.name) || !checkColor(op.color)) return false;
        if (!Array.isArray(op.stationIds) || op.stationIds.length < 2) return false;
        return op.stationIds.every(inStations);
      case 'create_line_via_extension': {
        if (!checkName(op.name) || !checkColor(op.color)) return false;
        if (!inStations(op.anchorStationId)) return false;
        if (!Array.isArray(op.newStationNames) || op.newStationNames.length < 1 || op.newStationNames.length > 30) return false;
        if (!op.newStationNames.every(checkName)) return false;
        // directionAwayFromStationId 是可选；如果给了，必须存在
        if (op.directionAwayFromStationId !== undefined && op.directionAwayFromStationId !== null) {
          if (!inStations(op.directionAwayFromStationId)) return false;
          if (op.directionAwayFromStationId === op.anchorStationId) return false;
        }
        return true;
      }
      case 'recolor_line':
        return inLines(op.lineId) && checkColor(op.color);
      case 'rename_line':
        return inLines(op.lineId) && checkName(op.name);
      case 'delete_line':
        return inLines(op.lineId);
      case 'attach_station_to_line':
        return inLines(op.lineId) && inStations(op.stationId) && ['start', 'end'].includes(op.position);
      case 'create_station_between': {
        if (!inLines(op.lineId) || !inStations(op.afterStationId) || !inStations(op.beforeStationId)) return false;
        if (!Array.isArray(op.names) || op.names.length < 1 || op.names.length > 20) return false;
        return op.names.every(checkName);
      }
      case 'create_station_at_line_end': {
        if (!inLines(op.lineId) || !['start', 'end'].includes(op.position)) return false;
        if (!Array.isArray(op.names) || op.names.length < 1 || op.names.length > 20) return false;
        return op.names.every(checkName);
      }
      case 'rename_station':
        return inStations(op.stationId) && checkName(op.name);
      case 'delete_station':
        return inStations(op.stationId);
      default:
        return false;
    }
  }

  const AI_EDIT_SYSTEM_PROMPT =
    '你是一个专业的城市轨道交通线网规划师与设计助手。\n' +
    '规则：\n' +
    '1. 用户用自然语言描述规划或编辑意图，你将其拆解为精准的工具调用，并配一段精炼专业的中文规划说明。\n' +
    '2. 引用已有线路 / 站点必须严格使用地图状态提供的真实 id，不要编造不存在的 id；颜色使用协调高辨识度的 6 位十六进制色值（如 #e11d48, #2563eb, #16a34a, #d97706, #7c3aed, #0891b2）。\n' +
    '3. **空间与轻城市地貌感知**：地图状态中每个站点都带有画布坐标 @(x,y)（+x 向东/右，+y 向南/下），若处于「轻城市」模式还会提供河流走向与片区坐标：\n' +
    '   - 给未命名站（标有 [默认名] 的"站点 1..N"）批量起名时，**必须使用一次 `batch_rename_stations`**！结合每个站的 @(x,y) 方位、与轻城市片区/水系的距离，以及是否标有 [换乘]（换乘站应起大气枢纽名，如市民中心、人民广场、江北嘴、会展中心；靠近水系可起滨江、清澜渡等；末端站可起机场、高铁站、大学城等），严禁拆成几十个单站 rename_station！\n' +
    '   - 结合轻城市地貌规划线网时，参考各片区 @(x,y) 与河道坐标，用 `create_new_line_with_stations`（可带 targetCenter 或通过共享同名换乘站串联多条跨江干线）与 `create_loop_line`（环线）。\n' +
    '4. **精准选用高阶拓扑工具**：\n' +
    '   - **建环线** → 优先用 `create_loop_line`（自动排布平滑圆环，若 stationNames 中包含既有放射线站名会自动形成换乘！）；把现有线路首尾连成环用 `close_line_loop`。\n' +
    '   - **同线拉 Y 型支线**（如"1号线在科技园分出空港支线"）→ 用 `create_branch_line`。\n' +
    '   - **建干线/联络线** → 用 `create_new_line_with_stations`（支持穿过多个既有同名站点，前端会自动在多锚点间平滑插值排站！）。\n' +
    '   - **从既有站向外单向拉新线** → 用 `create_line_via_extension`。\n' +
    '   - **延长现有线路** → `create_station_at_line_end`；**两站间插站** → `create_station_between`；**合并两站换乘** → `merge_stations`。\n' +
    '   - **切换轻城市底图/圆角/深浅色/城市风格** → 用 `configure_map`。\n' +
    '5. **原子与批量优先**：一次请求可组合调用多个工具（如一次生成 3 条跨江骨干线 + 1 条环线），每个批量工具一次传完整数组。\n' +
    '6. 多轮对话请以【当前地图状态】的最新真实数据为准。';

  // 共享的请求预处理：校验 messages + 组装 LLM payload + 收集 id 集合。
  // 返回 { error, status } 表示校验失败；否则 { llmMessages, lineIds, stationIds }。
  // /api/ai/edit（一次性）和 /api/ai/edit-stream（流式）共用。
  async function prepareAiEdit(req) {
    let history = Array.isArray(req.body?.messages) ? req.body.messages : null;
    if (!history) {
      const single = String(req.body?.message || '').trim();
      if (!single) return { error: '请描述你想做的修改', status: 400 };
      history = [{ role: 'user', content: single }];
    }
    if (history.length === 0) return { error: '消息列表为空', status: 400 };
    for (const m of history) {
      if (!m || (m.role !== 'user' && m.role !== 'assistant')) {
        return { error: '消息格式无效：role 必须是 user 或 assistant', status: 400 };
      }
      if (typeof m.content !== 'string') return { error: '消息 content 必须是字符串', status: 400 };
      if (m.content.length > 3000) return { error: '单条消息过长（>3000 字）', status: 400 };
    }
    // 长多轮会话自动滑动窗口截取最近 40 条上下文，避免用户在连续创作时被 400 阻断
    if (history.length > 40) {
      history = history.slice(-40);
      if (history[0]?.role === 'assistant') history = history.slice(1);
    }
    if (history[history.length - 1].role !== 'user') {
      return { error: '最后一条消息必须是用户消息', status: 400 };
    }

    const customConfig = readCustomAiHeaders(req);
    const ipKey = `ip:${clientKey(req)}`;
    const quotaKey = req.userId || ipKey;
    let editLimit = AI_DAILY_EDIT_LIMIT;

    if (!customConfig) {
      if (!ai.hasKey()) {
        return {
          error: '平台暂未配置官方 AI 密钥，请点击右上角「API 设置」填入自有 API Key 继续使用',
          code: 'AI_KEY_REQUIRED',
          status: 503
        };
      }
      const policy = await resolveUserAiPolicy(req.userId);
      editLimit = policy.edit;
      const q = await getAiQuotaRemaining('edit', quotaKey, editLimit);
      if (q.remaining <= 0) {
        return {
          error: `今日官方 AI 规划额度（${q.limit} 次）已用完。点击右上角「API 设置」填写自有 API Key 可继续调用；费用与额度由所选服务商决定，本站请求频率限制仍适用`,
          code: 'AI_QUOTA_EXCEEDED',
          status: 429,
          quota: q
        };
      }
      const ipCheck = await checkIpDailyCap('edit', ipKey, policy.isAdmin);
      if (!ipCheck.ok) {
        return {
          error: ipCheck.message,
          code: 'AI_IP_QUOTA_EXCEEDED',
          status: 429
        };
      }
    } else {
      const check = ai.resolveAiEndpointConfig(customConfig);
      if (!check.ok) {
        return { error: check.message || '自定义 API 配置无效', code: check.reason, status: 400 };
      }
    }

    const mapState = req.body?.mapState || {};
    const linesArr = Array.isArray(mapState.lines) ? mapState.lines : [];
    const stationsArr = Array.isArray(mapState.stations) ? mapState.stations : [];
    const lineIds = new Set(linesArr.map((l) => String(l.id)));
    const stationIds = new Set(stationsArr.map((s) => String(s.id)));

    const stateLines = linesArr
      .slice(0, 60)
      .map((l) => {
        const flags = [l.isLoop ? '环线' : '', l.hasBranch ? '含支线' : ''].filter(Boolean).join(',');
        return `- {id: "${l.id}", name: "${l.name}", color: "${l.color}"${flags ? `, tag: "${flags}"` : ''}, stationIds: [${(l.stationIds || []).map((s) => `"${s}"`).join(', ')}]}`;
      })
      .join('\n');
    const stateStations = stationsArr
      .slice(0, 600)
      .map((s) => {
        const coord =
          typeof s.x === 'number' && typeof s.y === 'number'
            ? `@(${Math.round(s.x)},${Math.round(s.y)})`
            : '';
        const tags = [s.isTransfer ? '[换乘]' : '', s.isDefaultName ? '[默认名]' : ''].filter(Boolean).join('');
        return `- {id: "${s.id}", name: "${s.name}"}${coord}${tags ? ` ${tags}` : ''}`;
      })
      .join('\n');

    const sp = mapState.spatialContext || {};
    const spatialHeader = [
      sp.baseMapMode ? `底图模式: ${sp.baseMapMode}` : '',
      sp.bounds
        ? `线网范围: X[${sp.bounds.minX}..${sp.bounds.maxX}] Y[${sp.bounds.minY}..${sp.bounds.maxY}] 中心@(${sp.bounds.centerX},${sp.bounds.centerY})`
        : '',
      typeof sp.defaultNamedStationCount === 'number' && sp.defaultNamedStationCount > 0
        ? `待命名默认站点: ${sp.defaultNamedStationCount} 座`
        : '',
      sp.lightCitySummary ? `轻城市地理参考: ${sp.lightCitySummary}` : ''
    ]
      .filter(Boolean)
      .join('\n');

    const llmMessages = [
      { role: 'system', content: AI_EDIT_SYSTEM_PROMPT },
      {
        role: 'user',
        content:
          `【当前地图状态（始终是最新的，先于任何对话历史）】\n` +
          (spatialHeader ? `${spatialHeader}\n\n` : '') +
          `线路:\n${stateLines || '（无）'}\n\n` +
          `站点:\n${stateStations || '（无）'}`
      },
      { role: 'assistant', content: '收到当前地图状态。请告诉我你想做的修改。' },
      ...history.map((m) => ({ role: m.role, content: m.content }))
    ];

    return { llmMessages, lineIds, stationIds, customConfig, quotaKey, ipKey, editLimit };
  }

  // 把 tool calls（可能来自一次性 message.tool_calls，也可能来自流式累加的 {name,arguments}）
  // 解析 + 校验成 operations[]，非法的进 skipped。
  function toolCallsToOperations(toolCalls, lineIds, stationIds) {
    const operations = [];
    const skipped = [];
    for (const tc of toolCalls) {
      // 一次性版本：{ type:'function', function:{name, arguments} }
      // 流式版本：    { name, arguments }
      const name = tc.function?.name ?? tc.name;
      const rawArgs = tc.function?.arguments ?? tc.arguments;
      if (!name) continue;
      let args;
      try {
        args = JSON.parse(rawArgs || '{}');
      } catch {
        skipped.push({ name, reason: 'invalid_json' });
        continue;
      }
      const op = { type: name, ...args };
      if (!validateAIOperation(op, lineIds, stationIds)) {
        skipped.push({ name, reason: 'validation_failed' });
        continue;
      }
      operations.push(op);
    }
    return { operations, skipped };
  }

  // 一次性（非流式）AI 编辑路由。保留给老前端 / curl 测试。
  app.post('/api/ai/edit', authOrCustomKey, aiLimiter, asyncHandler(async (req, res) => {
    const prepared = await prepareAiEdit(req);
    if (prepared.error) {
      return res.status(prepared.status).json({ message: prepared.error, ...(prepared.code ? { code: prepared.code } : {}) });
    }

    const result = await ai.chatCompletion({
      messages: prepared.llmMessages,
      tools: AI_EDIT_TOOLS,
      toolChoice: 'auto',
      temperature: 0.15,
      maxTokens: 2000,
      customConfig: prepared.customConfig
    });
    if (!result.ok) {
      return res.status(502).json({ message: result.message || `AI 调用失败（${result.reason}），请稍后重试` });
    }
    if (!prepared.customConfig) {
      await consumeAiQuota('edit', prepared.quotaKey, prepared.ipKey);
      const q = await getAiQuotaRemaining('edit', prepared.quotaKey, prepared.editLimit);
      res.setHeader('X-AI-Quota-Limit', String(q.limit));
      res.setHeader('X-AI-Quota-Remaining', String(q.remaining));
    } else if (analytics) {
      analytics.recordEvent('ai_byok_use', 'edit').catch(() => {});
    }
    const msg = result.data?.choices?.[0]?.message;
    const toolCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];
    const explanation = (msg?.content || '').trim();
    const { operations, skipped } = toolCallsToOperations(toolCalls, prepared.lineIds, prepared.stationIds);
    res.json({ operations, explanation, skipped });
  }));

  // 流式 AI 编辑路由（SSE）。前端默认走这个，文字 token 实时吐，工具调用在流尾汇总成 operations。
  // 事件格式（每条 data: 一个 JSON）：
  //   { type: 'delta', text }                          文本增量
  //   { type: 'done', operations, explanation, skipped, quotaRemaining? } 流结束 + 解析结果
  //   { type: 'error', message, code? }                出错
  app.post('/api/ai/edit-stream', authOrCustomKey, aiLimiter, asyncHandler(async (req, res) => {
    const prepared = await prepareAiEdit(req);
    if (prepared.error) {
      return res.status(prepared.status).json({ message: prepared.error, ...(prepared.code ? { code: prepared.code } : {}) });
    }

    // SSE headers。X-Accel-Buffering 关掉反向代理缓冲，保证 token 实时到达
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

    let fullText = '';
    const result = await ai.chatCompletionStream({
      messages: prepared.llmMessages,
      tools: AI_EDIT_TOOLS,
      toolChoice: 'auto',
      temperature: 0.15,
      maxTokens: 2000,
      customConfig: prepared.customConfig,
      onDelta: (token) => {
        fullText += token;
        send({ type: 'delta', text: token });
      }
    });

    if (!result.ok) {
      send({
        type: 'error',
        code: result.status === 402 ? 'AI_KEY_REQUIRED' : result.reason,
        message: result.message || `AI 调用失败（${result.reason}），请稍后重试`
      });
      return res.end();
    }
    let quotaRemaining;
    if (!prepared.customConfig) {
      await consumeAiQuota('edit', prepared.quotaKey, prepared.ipKey);
      quotaRemaining = (await getAiQuotaRemaining('edit', prepared.quotaKey, prepared.editLimit)).remaining;
    } else if (analytics) {
      analytics.recordEvent('ai_byok_use', 'edit').catch(() => {});
    }
    const { operations, skipped } = toolCallsToOperations(result.toolCalls, prepared.lineIds, prepared.stationIds);
    send({
      type: 'done',
      operations,
      explanation: (result.content || fullText).trim(),
      skipped,
      ...(typeof quotaRemaining === 'number' ? { quotaRemaining } : {})
    });
    res.end();
  }));

  return { getAiQuotaSnapshot };
};
