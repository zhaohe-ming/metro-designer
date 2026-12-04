import React, { useEffect, useState } from 'react';
import { Alert, Button, Input, message } from 'antd';
import {
  CheckCircleOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  KeyOutlined,
  SafetyCertificateOutlined
} from '@ant-design/icons';
import DraggableModal from './DraggableModal';
import ElasticCapsuleTabs from './ElasticCapsuleTabs';
import {
  AI_PROVIDER_PRESETS,
  AIProviderId,
  CustomAIConfig,
  loadCustomAIConfig,
  saveCustomAIConfig
} from '../lib/aiCustomConfig';
import { api, AIStatusInfo } from '../api';

interface AIApiSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onOpenAmapSettings?: () => void;
  language?: 'zh-CN' | 'en-US';
}

const PROVIDER_LABELS_EN: Record<AIProviderId, string> = {
  deepseek: 'DeepSeek',
  siliconflow: 'SiliconCloud',
  dashscope: 'Alibaba Bailian',
  moonshot: 'Kimi',
  openai: 'OpenAI',
  custom: 'Custom Compatible'
};

const PROVIDER_KEY_HINTS_EN: Record<AIProviderId, string> = {
  deepseek: 'Get sk-... from platform.deepseek.com',
  siliconflow: 'Get sk-... from cloud.siliconflow.cn',
  dashscope: 'Get sk-... from Alibaba Bailian Console',
  moonshot: 'Get sk-... from platform.moonshot.cn',
  openai: 'Get sk-... from platform.openai.com',
  custom: 'Any OpenAI-compatible HTTPS endpoint'
};

const PROVIDER_GUIDE_LINKS: Record<AIProviderId, { name: string; url: string; tip: string }> = {
  deepseek: {
    name: 'DeepSeek 开放平台',
    url: 'https://platform.deepseek.com/api_keys',
    tip: '注册后进入左侧「API keys」→ 点击「创建 API key」，充值 10 元即可规划上千次线网'
  },
  siliconflow: {
    name: '硅基流动 SiliconCloud',
    url: 'https://cloud.siliconflow.cn/account/ak',
    tip: '新用户实名注册常赠免费体验金，进入「API 密钥」→「新建 API 密钥」复制 sk- 开头密钥'
  },
  dashscope: {
    name: '阿里云百炼平台',
    url: 'https://bailian.console.aliyun.com/',
    tip: '支付宝扫码登录 → 右上角「API-KEY」→ 创建密钥（新开通赠送百万免费 Token）'
  },
  moonshot: {
    name: '月之暗面 Kimi 开放平台',
    url: 'https://platform.moonshot.cn/console/api-keys',
    tip: '登录后点击「API Key 管理 → 新建」，复制生成的 sk- 密钥'
  },
  openai: {
    name: 'OpenAI Platform',
    url: 'https://platform.openai.com/api-keys',
    tip: 'Create new secret key and ensure network/proxy reachability'
  },
  custom: {
    name: 'OpenAI 兼容接口服务商',
    url: '',
    tip: '填写任意兼容 /v1/chat/completions 协议的服务端地址、模型名与密钥'
  }
};

const PROVIDER_GUIDE_LINKS_EN: Record<AIProviderId, { name: string; url: string; tip: string }> = {
  deepseek: {
    name: 'DeepSeek Platform',
    url: 'https://platform.deepseek.com/api_keys',
    tip: 'Sign up, open "API keys" in the sidebar, and click "Create API key". Even a small balance covers thousands of map plans.'
  },
  siliconflow: {
    name: 'SiliconCloud',
    url: 'https://cloud.siliconflow.cn/account/ak',
    tip: 'Open "API Keys" -> "New API Key" and copy your sk- key (new accounts often include free trial credits).'
  },
  dashscope: {
    name: 'Alibaba Cloud Bailian',
    url: 'https://bailian.console.aliyun.com/',
    tip: 'Sign in, click "API-KEY" in the top-right corner, and create a key (new activations include free trial tokens).'
  },
  moonshot: {
    name: 'Moonshot Kimi Platform',
    url: 'https://platform.moonshot.cn/console/api-keys',
    tip: 'Sign in, go to "API Key Management" -> "Create", and copy the generated sk- key.'
  },
  openai: {
    name: 'OpenAI Platform',
    url: 'https://platform.openai.com/api-keys',
    tip: 'Create a new secret key and ensure network or proxy reachability.'
  },
  custom: {
    name: 'OpenAI-compatible provider',
    url: '',
    tip: 'Enter any server base URL supporting /v1/chat/completions along with the model name and API key.'
  }
};

const AIApiSettingsModal: React.FC<AIApiSettingsModalProps> = ({
  open,
  onClose,
  onOpenAmapSettings,
  language = 'zh-CN'
}) => {
  const isEn = language === 'en-US';
  const [draft, setDraft] = useState<CustomAIConfig>(() => loadCustomAIConfig());
  const [statusInfo, setStatusInfo] = useState<AIStatusInfo | null>(null);
  const [testing, setTesting] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraft(loadCustomAIConfig());
    setShowKey(false);
    setTestResult(null);
    api
      .aiStatus()
      .then((info) => setStatusInfo(info))
      .catch(() => setStatusInfo(null));
  }, [open]);

  const currentPreset =
    AI_PROVIDER_PRESETS.find((p) => p.id === draft.providerId) || AI_PROVIDER_PRESETS[0];
  const getPresetLabel = (id: AIProviderId, fallback: string) => (isEn ? PROVIDER_LABELS_EN[id] : fallback);
  const currentPresetLabel = getPresetLabel(currentPreset.id, currentPreset.label);
  const currentKeyHint = isEn ? PROVIDER_KEY_HINTS_EN[currentPreset.id] : currentPreset.keyHint;

  const handleSelectProvider = (providerId: AIProviderId) => {
    const preset = AI_PROVIDER_PRESETS.find((p) => p.id === providerId);
    if (!preset) return;
    setTestResult(null);
    setDraft((prev) => ({
      ...prev,
      providerId,
      baseUrl: preset.id === 'custom' ? prev.baseUrl : preset.baseUrl,
      model: preset.defaultModel
    }));
  };

  const handleTestConnection = async () => {
    const trimmedKey = draft.apiKey.trim();
    if (trimmedKey.length < 8) {
      setTestResult({
        ok: false,
        text: isEn
          ? 'Please enter a valid API key (at least 8 characters)'
          : '请先输入有效的 API Key（至少 8 位字符）'
      });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testAiKey({
        apiKey: trimmedKey,
        baseUrl: draft.baseUrl.trim() || 'https://api.deepseek.com',
        model: draft.model.trim() || 'deepseek-chat'
      });
      setTestResult({
        ok: true,
        text: isEn
          ? `Connected (model ${res.model} · ${res.latencyMs}ms)`
          : `连接成功（模型 ${res.model} · 延迟 ${res.latencyMs}ms）`
      });
    } catch (err: any) {
      setTestResult({
        ok: false,
        text:
          err?.message ||
          (isEn
            ? 'Connection failed. Check your API key and base URL.'
            : '连接测试失败，请检查密钥与接口地址')
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = () => {
    const hasValidKey = draft.apiKey.trim().length >= 8;
    // 若用户刚在输入框填好了新密钥，点保存自动激活启用，确保“填完即刻切换生效”
    const nextEnabled = draft.enabled ? true : false;
    if (nextEnabled && !hasValidKey) {
      message.warning(
        isEn
          ? 'Paste a valid API key above before enabling custom key mode'
          : '启用自有密钥模式前，请先按上方引导粘贴有效的 API Key'
      );
      return;
    }
    saveCustomAIConfig({ ...draft, enabled: nextEnabled });
    message.success(
      nextEnabled
        ? isEn
          ? `Switched to custom API key (${currentPresetLabel})`
          : `已立即切换为自有密钥（${currentPresetLabel}）`
        : isEn
          ? 'Switched back to free platform AI channel'
          : '已切换回平台免费 AI 通道'
    );
    onClose();
  };

  const hasSavedCustomKey = draft.apiKey.trim().length >= 8;
  const guideMap = isEn ? PROVIDER_GUIDE_LINKS_EN : PROVIDER_GUIDE_LINKS;
  const guideInfo = guideMap[draft.providerId] || guideMap.deepseek;

  return (
    <DraggableModal
      open={open}
      onCancel={onClose}
      width={520}
      title={isEn ? 'AI API & Custom Key Settings' : 'AI 接口与自有密钥设置'}
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <div>
            {draft.enabled ? (
              <Button loading={testing} onClick={handleTestConnection}>
                {isEn ? 'Test connection' : '测试连接'}
              </Button>
            ) : null}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button onClick={onClose}>{isEn ? 'Cancel' : '取消'}</Button>
            <Button type="primary" onClick={handleSave}>
              {draft.enabled
                ? isEn
                  ? 'Save & use custom key'
                  : '保存并启用自有 Key'
                : isEn
                  ? 'Save & use free channel'
                  : '保存并切回免费通道'}
            </Button>
          </div>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <ElasticCapsuleTabs<'official' | 'custom'>
          block
          ariaLabel={isEn ? 'AI channel mode' : 'AI 通道模式'}
          value={draft.enabled ? 'custom' : 'official'}
          onChange={(mode) => {
            setTestResult(null);
            const nextEnabled = mode === 'custom';
            setDraft((prev) => {
              const updated = { ...prev, enabled: nextEnabled };
              // 若本地已填过有效 Key，点击顶部胶囊即刻实时切换生效！
              if (!nextEnabled || prev.apiKey.trim().length >= 8) {
                saveCustomAIConfig(updated);
                message.success(
                  nextEnabled
                    ? isEn
                      ? `Switched to custom API key (${currentPresetLabel})`
                      : `已一键切换至自有 API Key（${currentPresetLabel}）`
                    : isEn
                      ? 'Switched back to free platform channel'
                      : '已一键切回平台免费通道'
                );
              }
              return updated;
            });
          }}
          options={[
            { value: 'official', label: isEn ? 'Free platform channel' : '平台免费通道' },
            {
              value: 'custom',
              label: hasSavedCustomKey
                ? isEn
                  ? 'Custom API Key (Ready)'
                  : '自有 API Key（已就绪）'
                : isEn
                  ? 'Custom API Key'
                  : '自有 API Key'
            }
          ]}
        />

        {onOpenAmapSettings ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: '7px 12px',
              borderRadius: 10,
              background: 'rgba(37, 99, 235, 0.07)',
              border: '1px solid rgba(37, 99, 235, 0.2)',
              fontSize: 12.5
            }}
          >
            {isEn ? (
              <span>
                Want sharper native <strong>AMap vector maps</strong> for the city basemap?
              </span>
            ) : (
              <span>
                想把地理底图升级为丝滑锐利的原版<strong>高德矢量地图</strong>？
              </span>
            )}
            <Button
              size="small"
              type="link"
              style={{ padding: 0, height: 'auto', fontWeight: 600 }}
              onClick={() => {
                onClose();
                onOpenAmapSettings();
              }}
            >
              {isEn ? 'Configure AMap Key →' : '配置高德底图 Key →'}
            </Button>
          </div>
        ) : null}

        {!draft.enabled ? (
          <div
            style={{
              padding: '14px 16px',
              borderRadius: 14,
              background: 'var(--color-surface-subtle, #f8fafc)',
              border: '1px solid var(--color-border, #e2e8f0)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8
            }}
          >
            <div style={{ fontWeight: 600, fontSize: 14 }}>
              {isEn
                ? `Status: ${
                    statusInfo?.officialAvailable === false
                      ? 'Built-in platform key unavailable'
                      : 'Free platform channel available'
                  }`
                : `当前状态：${
                    statusInfo?.officialAvailable === false ? '平台内置密钥暂未开启' : '平台免费通道可用'
                  }`}
            </div>
            {statusInfo ? (
              <div style={{ fontSize: 13, color: 'var(--color-text-muted, #64748b)', lineHeight: 1.6 }}>
                {isEn ? (
                  <>
                    Free planning remaining today: <strong>{statusInfo.editRemaining}</strong> /{' '}
                    {statusInfo.editDailyLimit}
                    &nbsp;·&nbsp; Station translation: <strong>{statusInfo.translateRemaining}</strong> /{' '}
                    {statusInfo.translateDailyLimit}
                  </>
                ) : (
                  <>
                    今日剩余免费规划次数：<strong>{statusInfo.editRemaining}</strong> / {statusInfo.editDailyLimit} 次
                    &nbsp;·&nbsp; 站名自动翻译：<strong>{statusInfo.translateRemaining}</strong> /{' '}
                    {statusInfo.translateDailyLimit} 次
                  </>
                )}
              </div>
            ) : null}
            <div style={{ fontSize: 12.5, color: 'var(--color-text-muted, #64748b)', lineHeight: 1.6 }}>
              {isEn
                ? 'Use the free daily quota for casual edits. Custom API Key works without signing in (internet required) and does not consume the platform daily free quota; requests remain subject to site rate limits and your provider quota.'
                : '日常轻量体验可直接使用免费额度。自有 Key 支持免登录使用，需联网，不占平台每日免费额度；请求仍受本站频率限制和模型服务商配额约束。'}
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
                {isEn ? 'Provider presets' : '快捷服务商预设'}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {AI_PROVIDER_PRESETS.map((preset) => {
                  const active = draft.providerId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectProvider(preset.id)}
                      style={{
                        padding: '5px 12px',
                        borderRadius: 999,
                        fontSize: 12.5,
                        fontWeight: active ? 600 : 500,
                        cursor: 'pointer',
                        border: active ? '1px solid var(--color-primary-500, #2563eb)' : '1px solid var(--color-border, #cbd5e1)',
                        background: active ? 'rgba(59, 130, 246, 0.14)' : 'transparent',
                        color: active ? 'var(--color-primary-500, #2563eb)' : 'var(--color-text, inherit)'
                      }}
                    >
                      {getPresetLabel(preset.id, preset.label)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              style={{
                padding: '10px 12px',
                borderRadius: 12,
                background: 'var(--color-surface-subtle, #f8fafc)',
                border: '1px solid var(--color-border, #e2e8f0)',
                fontSize: 12,
                lineHeight: 1.65,
                color: 'var(--color-text-soft, #475569)'
              }}
            >
              <div style={{ fontWeight: 700, color: 'var(--color-text, #0f172a)', marginBottom: 3 }}>
                {isEn ? 'Quick 3-step setup (~1 min):' : '新手 3 步获取密钥引导（约 1 分钟）：'}
              </div>
              <div>
                <strong>{isEn ? '1. Open console: ' : '1. 打开控制台：'}</strong>
                {guideInfo.url ? (
                  <a href={guideInfo.url} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 600 }}>
                    {isEn ? `Get a key at ${guideInfo.name} ↗` : `前往 ${guideInfo.name} 获取密钥 ↗`}
                  </a>
                ) : (
                  <span>
                    {isEn ? `Sign in to your ${guideInfo.name}` : `登录你使用的 ${guideInfo.name}`}
                  </span>
                )}
              </div>
              <div>
                <strong>{isEn ? '2. Create & copy: ' : '2. 创建并复制：'}</strong>
                {isEn ? guideInfo.tip : `${guideInfo.tip}。`}
              </div>
              <div>
                <strong>{isEn ? '3. Paste & save: ' : '3. 粘贴即生效：'}</strong>
                {isEn
                  ? 'Paste your key below, click "Test connection" to verify, then save. Switch channels anytime using the top tabs.'
                  : '粘贴至下方输入框，点「测试连接」验证后保存，之后点击顶部胶囊即可一键来回切换。'}
              </div>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>
                  <KeyOutlined style={{ marginRight: 5 }} />
                  API Key
                </span>
                <span style={{ fontSize: 12, color: 'var(--color-text-muted, #64748b)' }}>
                  {currentKeyHint}
                </span>
              </div>
              <Input
                type="text"
                name="metro_ai_custom_api_token"
                placeholder="sk-..."
                value={draft.apiKey}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                data-lpignore="true"
                data-1p-ignore="true"
                data-bwignore="true"
                data-form-type="other"
                className={!showKey && draft.apiKey ? 'metro-secret-token-masked' : undefined}
                suffix={
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
                    aria-label={showKey ? (isEn ? 'Hide key' : '隐藏密钥') : isEn ? 'Show key' : '显示密钥'}
                    style={{
                      border: 0,
                      background: 'transparent',
                      padding: 0,
                      cursor: 'pointer',
                      color: 'var(--color-text-muted, #64748b)',
                      display: 'inline-flex',
                      alignItems: 'center'
                    }}
                  >
                    {showKey ? <EyeOutlined /> : <EyeInvisibleOutlined />}
                  </button>
                }
                onChange={(e) => {
                  setTestResult(null);
                  setDraft((prev) => ({ ...prev, apiKey: e.target.value }));
                }}
              />
            </div>

            <div className="metro-ai-api-endpoint-grid">
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                  {isEn ? 'Base URL' : '接口地址 (Base URL)'}
                </div>
                <Input
                  name="metro_ai_custom_base_url"
                  placeholder="https://api.deepseek.com"
                  value={draft.baseUrl}
                  autoComplete="off"
                  spellCheck={false}
                  data-form-type="other"
                  onChange={(e) => {
                    setTestResult(null);
                    setDraft((prev) => ({ ...prev, baseUrl: e.target.value }));
                  }}
                />
              </div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                  {isEn ? 'Model' : '模型名称 (Model)'}
                </div>
                <Input
                  name="metro_ai_custom_model"
                  placeholder="deepseek-chat"
                  value={draft.model}
                  autoComplete="off"
                  spellCheck={false}
                  data-form-type="other"
                  onChange={(e) => {
                    setTestResult(null);
                    setDraft((prev) => ({ ...prev, model: e.target.value }));
                  }}
                />
              </div>
            </div>

            {testResult ? (
              <Alert
                type={testResult.ok ? 'success' : 'error'}
                showIcon
                icon={testResult.ok ? <CheckCircleOutlined /> : undefined}
                message={testResult.text}
              />
            ) : null}

            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 6,
                fontSize: 12,
                color: 'var(--color-text-muted, #64748b)',
                lineHeight: 1.55
              }}
            >
              <SafetyCertificateOutlined style={{ marginTop: 3, color: '#10b981' }} />
              {isEn ? (
                <span>
                  Privacy note: Your API key is <strong>stored locally in this browser/app only</strong> and is not
                  saved to our database. For connection tests and AI calls, it is sent over HTTPS via our backend to
                  reach your chosen provider. It works without signing in (internet required) and does not use the
                  platform daily free quota, while remaining subject to site rate limits and your provider quota.
                </span>
              ) : (
                <span>
                  隐私与传输说明：你的 API Key <strong>仅保存在本机浏览器/客户端本地存储</strong>，不写入本站数据库。连接测试和 AI 调用时，密钥经加密连接发送到本站后端以访问你选择的服务商；免登录可用（需联网），不占平台每日免费额度，仍受本站频率限制与模型服务商配额约束。
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </DraggableModal>
  );
};

export default AIApiSettingsModal;
