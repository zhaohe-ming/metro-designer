import React, { useEffect, useState } from 'react';
import { Button, Input, InputNumber, Select, Tag, message } from 'antd';
import {
  CheckCircleFilled,
  CopyOutlined,
  CrownOutlined,
  ExperimentOutlined,
  GiftOutlined,
  LockOutlined,
  ReloadOutlined,
  StopOutlined
} from '@ant-design/icons';
import DraggableModal from './DraggableModal';
import ElasticCapsuleTabs from './ElasticCapsuleTabs';
import {
  formatMembershipExpiry,
  generateAdminInvites,
  getTierDisplayMeta,
  InviteCodeKind,
  InviteCodeRecord,
  InvitePreviewResult,
  listAdminInvites,
  MembershipSnapshot,
  MembershipTier,
  previewInviteCode,
  redeemInviteCode,
  setAdminMembershipOverride,
  toggleAdminInvite
} from '../lib/membership';

export type MembershipModalTab = 'plans' | 'invite' | 'admin';

interface MembershipModalProps {
  open: boolean;
  membership: MembershipSnapshot;
  initialTab?: MembershipModalTab;
  gateReason?: string | null;
  language: 'zh-CN' | 'en-US';
  onClose: () => void;
  onMembershipChange: (next: MembershipSnapshot) => void;
}

const MembershipModal: React.FC<MembershipModalProps> = ({
  open,
  membership,
  initialTab = 'plans',
  gateReason,
  language,
  onClose,
  onMembershipChange
}) => {
  const isEn = language === 'en-US';
  const [activeTab, setActiveTab] = useState<MembershipModalTab>(initialTab);
  const [inviteInput, setInviteInput] = useState('');
  const [preview, setPreview] = useState<InvitePreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [redeemLoading, setRedeemLoading] = useState(false);

  // 管理员内测台状态
  const [overrideLoading, setOverrideLoading] = useState(false);
  const [adminCodes, setAdminCodes] = useState<InviteCodeRecord[]>([]);
  const [adminCodesLoading, setAdminCodesLoading] = useState(false);
  const [genKind, setGenKind] = useState<InviteCodeKind>('single');
  const [genTier, setGenTier] = useState<'pro' | 'founding'>('pro');
  const [genDays, setGenDays] = useState<number>(30);
  const [genMaxUses, setGenMaxUses] = useState<number>(1);
  const [genCount, setGenCount] = useState<number>(3);
  const [genCustomCode, setGenCustomCode] = useState('');
  const [genBatchTag, setGenBatchTag] = useState('beta-internal');
  const [genLoading, setGenLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab === 'admin' && !membership.isAdmin ? 'plans' : initialTab);
  }, [open, initialTab, membership.isAdmin]);

  useEffect(() => {
    if (!open || !membership.isAdmin || activeTab !== 'admin') return;
    let cancelled = false;
    setAdminCodesLoading(true);
    listAdminInvites()
      .then((res) => {
        if (!cancelled) setAdminCodes(res.codes || []);
      })
      .catch(() => {
        /* ignore transient errors */
      })
      .finally(() => {
        if (!cancelled) setAdminCodesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, membership.isAdmin, activeTab]);

  const tierMeta = getTierDisplayMeta(membership.effectiveTier, isEn);
  const realMeta = getTierDisplayMeta(membership.realTier, isEn);
  const expiryText = formatMembershipExpiry(membership.expiresAt, membership.effectiveTier, isEn);

  const handleCopy = async (text: string, hint: string) => {
    try {
      await navigator.clipboard.writeText(text);
      message.success(hint);
    } catch {
      message.info(text);
    }
  };

  const handlePreviewCode = async (raw?: string) => {
    const val = (raw ?? inviteInput).trim();
    if (!val) {
      setPreview(null);
      return;
    }
    setPreviewLoading(true);
    try {
      const res = await previewInviteCode(val);
      setPreview(res);
    } catch (err: any) {
      setPreview({ valid: false, reason: err?.message || '校验失败' });
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleRedeem = async () => {
    const val = inviteInput.trim();
    if (!val) {
      message.warning(isEn ? 'Please enter an invite code' : '请输入邀请码或兑换码');
      return;
    }
    setRedeemLoading(true);
    try {
      const res = await redeemInviteCode(val);
      onMembershipChange(res.membership);
      setInviteInput('');
      setPreview(null);
      message.success(
        isEn
          ? `Code redeemed: ${res.redemption.description}`
          : `兑换成功！已${res.redemption.description}`
      );
    } catch (err: any) {
      message.error(err?.message || (isEn ? 'Redemption failed' : '兑换失败'));
    } finally {
      setRedeemLoading(false);
    }
  };

  const handleSwitchOverride = async (nextTier: MembershipTier | null) => {
    setOverrideLoading(true);
    try {
      const updated = await setAdminMembershipOverride(nextTier);
      onMembershipChange(updated);
      const label = nextTier
        ? getTierDisplayMeta(nextTier, isEn).label
        : isEn
          ? 'Real entitlement'
          : '真实账号权益';
      message.success(isEn ? `Switched to: ${label}` : `内测身份已切换：${label}`);
    } catch (err: any) {
      message.error(err?.message || '切换模拟身份失败');
    } finally {
      setOverrideLoading(false);
    }
  };

  const handleGenerateInvites = async () => {
    setGenLoading(true);
    try {
      const res = await generateAdminInvites({
        kind: genKind,
        grantTier: genTier,
        grantDays: genTier === 'founding' ? undefined : genDays,
        maxUses: genMaxUses,
        count: genCustomCode.trim() ? 1 : genCount,
        customCode: genCustomCode.trim() || undefined,
        batchTag: genBatchTag.trim() || undefined
      });
      setAdminCodes(res.codes || []);
      setGenCustomCode('');
      message.success(`已生成 ${res.created.length} 枚内测邀请码`);
    } catch (err: any) {
      message.error(err?.message || '生成邀请码失败');
    } finally {
      setGenLoading(false);
    }
  };

  const handleToggleCode = async (item: InviteCodeRecord) => {
    try {
      const res = await toggleAdminInvite(item.code, !item.disabled);
      setAdminCodes((prev) => prev.map((c) => (c.code === item.code ? res.code : c)));
      message.success(res.code.disabled ? `已停用 ${item.code}` : `已重新启用 ${item.code}`);
    } catch (err: any) {
      message.error(err?.message || '操作失败');
    }
  };

  const tabOptions: Array<{ value: MembershipModalTab; label: React.ReactNode }> = [
    {
      value: 'plans',
      label: (
        <span className="metro-mm-tab-label">
          <CrownOutlined />
          <span>{isEn ? 'Plans & Limits' : '会员权益'}</span>
        </span>
      )
    },
    {
      value: 'invite',
      label: (
        <span className="metro-mm-tab-label">
          <GiftOutlined />
          <span>{isEn ? 'Invite Codes' : '邀请码兑换'}</span>
        </span>
      )
    },
    ...(membership.isAdmin
      ? [
          {
            value: 'admin' as MembershipModalTab,
            label: (
              <span className="metro-mm-tab-label">
                <ExperimentOutlined />
                <span>{isEn ? 'Beta Console' : '内测控制台'}</span>
              </span>
            )
          }
        ]
      : [])
  ];

  const usage = membership.usage;
  const limits = membership.limits;

  return (
    <DraggableModal
      open={open}
      onCancel={onClose}
      width={780}
      title={
        <div className="metro-mm-title-row">
          <span>{isEn ? 'TransitCanvas Membership (Beta)' : 'TransitCanvas 会员体系（内测）'}</span>
          <span className={`metro-mm-tier-pill ${tierMeta.toneClass}`}>
            {tierMeta.shortLabel}
            {membership.effectiveTier === 'founding' && membership.foundingNumber
              ? ` #${membership.foundingNumber}`
              : ''}
          </span>
          {membership.adminOverrideTier ? (
            <Tag color="gold" style={{ margin: 0, borderRadius: 999 }}>
              {isEn ? 'Simulated' : '管理员模拟中'}
            </Tag>
          ) : null}
        </div>
      }
      footer={null}
      className="metro-membership-modal"
    >
      {gateReason ? (
        <div className="metro-mm-gate-banner">
          <LockOutlined className="metro-mm-gate-banner__icon" />
          <div className="metro-mm-gate-banner__body">
            <div className="metro-mm-gate-banner__text">{gateReason}</div>
            <div className="metro-mm-gate-banner__actions">
              <Button size="small" type="primary" onClick={() => setActiveTab('invite')}>
                {isEn ? 'Redeem Invite Code' : '输入邀请码解锁'}
              </Button>
              {membership.isAdmin ? (
                <Button
                  size="small"
                  loading={overrideLoading}
                  onClick={() => handleSwitchOverride('pro')}
                >
                  {isEn ? 'Simulate Pro Now' : '一键模拟 Pro 测试'}
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      <div className="metro-mm-nav">
        <ElasticCapsuleTabs<MembershipModalTab>
          ariaLabel={isEn ? 'Membership sections' : '会员功能导航'}
          value={activeTab}
          onChange={setActiveTab}
          options={tabOptions}
        />
      </div>

      {activeTab === 'plans' ? (
        <div className="metro-mm-section">
          <div className="metro-mm-status-card">
            <div className="metro-mm-status-main">
              <div className="metro-mm-status-heading">
                <strong>{tierMeta.label}</strong>
                <span className="metro-mm-status-expiry">{expiryText}</span>
              </div>
              {membership.adminOverrideTier ? (
                <div className="metro-mm-status-sub">
                  当前为管理员模拟视角（真实权益：{realMeta.label}），随时可在「内测控制台」一键切换。
                </div>
              ) : (
                <div className="metro-mm-status-sub">
                  本地 .metro 工程读写、全 6 套视觉风格、全 6 种轨道制式与自带 API Key 永久免费开放。
                </div>
              )}
            </div>
            {usage ? (
              <div className="metro-mm-usage-grid">
                <div className="metro-mm-usage-item">
                  <span>{isEn ? 'Cloud Maps' : '云端地图'}</span>
                  <strong>
                    {usage.cloudMaps} / {limits.maxCloudMaps ?? '∞'}
                  </strong>
                </div>
                <div className="metro-mm-usage-item">
                  <span>{isEn ? 'Public Works' : '广场公开'}</span>
                  <strong>
                    {usage.publicGallery} / {limits.maxPublicGallery ?? '∞'}
                  </strong>
                </div>
                <div className="metro-mm-usage-item">
                  <span>{isEn ? 'Official AI / day' : '今日官方 AI'}</span>
                  <strong>
                    {usage.aiEditRemaining} / {usage.aiEditLimit}
                  </strong>
                </div>
              </div>
            ) : null}
          </div>

          <div className="metro-mm-plan-grid">
            <div className={`metro-mm-plan-card${membership.effectiveTier === 'free' ? ' is-current' : ''}`}>
              <div className="metro-mm-plan-head">
                <h4>Free 免费版</h4>
                <div className="metro-mm-plan-price">
                  <strong>¥0</strong>
                  <span>永久免费</span>
                </div>
              </div>
              <ul className="metro-mm-plan-list">
                <li><CheckCircleFilled /> 全套线网绘制 + 6 风格 + 6 轨型</li>
                <li><CheckCircleFilled /> 本地 .metro 工程无限读写 + 自带 Key</li>
                <li><CheckCircleFilled /> 云端存档 5 张 · 广场公开 3 件</li>
                <li><CheckCircleFilled /> 2× PNG（角标）· 720P 30fps 视频</li>
                <li><CheckCircleFilled /> 专业运营 2 条交路 · 早高峰客流预览</li>
                <li><CheckCircleFilled /> 官方 AI 每日 5 次绘图 / 20 次翻译</li>
              </ul>
            </div>

            <div className={`metro-mm-plan-card is-highlight${membership.effectiveTier === 'pro' ? ' is-current' : ''}`}>
              <div className="metro-mm-plan-head">
                <h4>Pro 专业会员</h4>
                <div className="metro-mm-plan-price">
                  <strong>¥16</strong>
                  <span>/ 月（年卡 ¥128）</span>
                </div>
              </div>
              <ul className="metro-mm-plan-list">
                <li><CheckCircleFilled /> <strong>无水印 4× PNG & 全网无损矢量 SVG</strong></li>
                <li><CheckCircleFilled /> <strong>1080P 60fps 无水印商用 MP4 视频</strong></li>
                <li><CheckCircleFilled /> 单线站台/车厢导视图矢量 SVG 直出</li>
                <li><CheckCircleFilled /> 无限交路运行图 + 完整客流诊断建议</li>
                <li><CheckCircleFilled /> 云端存档 50 张 · 广场无限发布</li>
                <li><CheckCircleFilled /> 官方 AI 每日 30 次绘图 / 120 次翻译</li>
              </ul>
            </div>

            <div className={`metro-mm-plan-card is-founding${membership.effectiveTier === 'founding' ? ' is-current' : ''}`}>
              <div className="metro-mm-plan-head">
                <h4>Founding 终身买断</h4>
                <div className="metro-mm-plan-price">
                  <strong>¥98</strong>
                  <span>早鸟买断（正式 ¥168）</span>
                </div>
              </div>
              <ul className="metro-mm-plan-list">
                <li><CheckCircleFilled /> <strong>一次付费，永久拥有 Pro 全功能</strong></li>
                <li><CheckCircleFilled /> <strong>100 张永久云端地图</strong> + 创始编号徽章</li>
                <li><CheckCircleFilled /> Web / Win 桌面 / Android 全端权益同步</li>
                <li><CheckCircleFilled /> 桌面端离线授权（最多 3 台设备）</li>
                <li><CheckCircleFilled /> 官方 AI 每日 15 次 + 自带 Key 无限用</li>
              </ul>
            </div>
          </div>

          <div className="metro-mm-foot-note">
            <span>内测阶段暂不接入线上收款，可通过内测邀请码免费体验 Pro / Founding 全功能。</span>
            <Button type="primary" size="small" onClick={() => setActiveTab('invite')}>
              去兑换邀请码
            </Button>
          </div>
        </div>
      ) : null}

      {activeTab === 'invite' ? (
        <div className="metro-mm-section">
          <div className="metro-mm-box">
            <h4 className="metro-mm-box-title">兑换内测邀请码 / 课程码</h4>
            <div className="metro-mm-redeem-row">
              <Input
                value={inviteInput}
                onChange={(e) => {
                  setInviteInput(e.target.value.toUpperCase());
                  setPreview(null);
                }}
                onPressEnter={handleRedeem}
                placeholder="输入邀请码，例如 TC-7K9M-2P4X 或 GDZW2026"
                maxLength={32}
              />
              <Button loading={previewLoading} onClick={() => handlePreviewCode()}>
                核验
              </Button>
              <Button type="primary" loading={redeemLoading} onClick={handleRedeem}>
                立即兑换
              </Button>
            </div>
            {preview ? (
              <div className={`metro-mm-preview-hint${preview.valid ? ' is-valid' : ' is-invalid'}`}>
                {preview.valid
                  ? `✅ 有效邀请码（${preview.code}）：${preview.description}（剩余 ${preview.remainingUses} 次可用）`
                  : `❌ ${preview.reason || '邀请码不可用'}`}
              </div>
            ) : null}
          </div>

          {membership.myReferralCode ? (
            <div className="metro-mm-box">
              <div className="metro-mm-referral-head">
                <div>
                  <h4 className="metro-mm-box-title">我的专属好友邀请码</h4>
                  <p className="metro-mm-box-desc">
                    好友使用此码可获赠 14 天 Pro 体验，每成功邀请 1 位好友你同步获赠 15 天（累计上限 90 天）。
                  </p>
                </div>
                <div className="metro-mm-referral-code-box">
                  <code>{membership.myReferralCode.code}</code>
                  <Button
                    size="small"
                    icon={<CopyOutlined />}
                    onClick={() => handleCopy(membership.myReferralCode!.code, '专属邀请码已复制')}
                  >
                    复制
                  </Button>
                </div>
              </div>
              <div className="metro-mm-referral-meta">
                已邀请 {membership.myReferralCode.usedCount} / {membership.myReferralCode.maxUses} 人
              </div>
            </div>
          ) : null}

          <div className="metro-mm-box">
            <h4 className="metro-mm-box-title">兑换记录</h4>
            {membership.redeemedCodes.length === 0 ? (
              <div className="metro-mm-empty">暂无邀请码兑换记录</div>
            ) : (
              <div className="metro-mm-history-list">
                {membership.redeemedCodes.map((r) => (
                  <div key={r.id} className="metro-mm-history-item">
                    <code>{r.code}</code>
                    <span>
                      {r.grantedTier === 'founding' ? 'Founding 终身版' : `Pro +${r.grantedDays || 14} 天`}
                    </span>
                    <span className="metro-mm-history-time">{r.redeemedAt.slice(0, 16).replace('T', ' ')}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {activeTab === 'admin' && membership.isAdmin ? (
        <div className="metro-mm-section">
          <div className="metro-mm-box metro-mm-admin-switch-box">
            <div className="metro-mm-admin-head">
              <div>
                <h4 className="metro-mm-box-title">一键模拟会员身份（仅管理员可见）</h4>
                <p className="metro-mm-box-desc">
                  当前环境变量模式：<code>MEMBERSHIP_MODE={membership.mode}</code>
                  {membership.mode === 'admin_only'
                    ? '（普通访客与其他注册用户完全无感知、全功能免费，仅你的管理员账号参与内测）'
                    : membership.mode === 'live'
                      ? '（全站已开启会员权益）'
                      : '（已关闭）'}
                </p>
              </div>
              <Tag color={membership.adminOverrideTier ? 'gold' : 'green'}>
                {membership.adminOverrideTier
                  ? `模拟：${tierMeta.shortLabel}`
                  : `真实：${realMeta.shortLabel}`}
              </Tag>
            </div>

            <div className="metro-mm-override-btns">
              <Button
                type={membership.adminOverrideTier === null ? 'primary' : 'default'}
                loading={overrideLoading}
                onClick={() => handleSwitchOverride(null)}
              >
                真实权益（{realMeta.shortLabel}）
              </Button>
              <Button
                type={membership.adminOverrideTier === 'free' ? 'primary' : 'default'}
                loading={overrideLoading}
                onClick={() => handleSwitchOverride('free')}
              >
                模拟 Free 免费版
              </Button>
              <Button
                type={membership.adminOverrideTier === 'pro' ? 'primary' : 'default'}
                loading={overrideLoading}
                onClick={() => handleSwitchOverride('pro')}
              >
                模拟 Pro 专业版
              </Button>
              <Button
                type={membership.adminOverrideTier === 'founding' ? 'primary' : 'default'}
                loading={overrideLoading}
                onClick={() => handleSwitchOverride('founding')}
              >
                模拟 Founding 终身版
              </Button>
            </div>
          </div>

          <div className="metro-mm-box">
            <h4 className="metro-mm-box-title">批量生成内测邀请码</h4>
            <div className="metro-mm-gen-grid">
              <label>
                <span>类型</span>
                <Select
                  size="small"
                  value={genKind}
                  onChange={(v) => {
                    setGenKind(v);
                    if (v === 'single') setGenMaxUses(1);
                    else if (v === 'campaign') setGenMaxUses(50);
                    else if (v === 'edu') {
                      setGenMaxUses(40);
                      setGenDays(180);
                    }
                  }}
                  options={[
                    { value: 'single', label: '一次性单人码' },
                    { value: 'campaign', label: '渠道批次码' },
                    { value: 'edu', label: '高校课设码' }
                  ]}
                />
              </label>
              <label>
                <span>授予档位</span>
                <Select
                  size="small"
                  value={genTier}
                  onChange={setGenTier}
                  options={[
                    { value: 'pro', label: 'Pro 体验时长' },
                    { value: 'founding', label: 'Founding 终身版' }
                  ]}
                />
              </label>
              {genTier === 'pro' ? (
                <label>
                  <span>天数</span>
                  <InputNumber size="small" min={1} max={3650} value={genDays} onChange={(v) => setGenDays(v || 30)} />
                </label>
              ) : null}
              <label>
                <span>单码可用次数</span>
                <InputNumber size="small" min={1} max={5000} value={genMaxUses} onChange={(v) => setGenMaxUses(v || 1)} />
              </label>
              <label>
                <span>生成数量</span>
                <InputNumber
                  size="small"
                  min={1}
                  max={50}
                  disabled={Boolean(genCustomCode.trim())}
                  value={genCount}
                  onChange={(v) => setGenCount(v || 1)}
                />
              </label>
              <label>
                <span>自定义码（选填）</span>
                <Input
                  size="small"
                  value={genCustomCode}
                  onChange={(e) => setGenCustomCode(e.target.value.toUpperCase())}
                  placeholder="如 GDZW2026"
                  maxLength={24}
                />
              </label>
              <label>
                <span>批次备注</span>
                <Input
                  size="small"
                  value={genBatchTag}
                  onChange={(e) => setGenBatchTag(e.target.value)}
                  placeholder="beta-internal"
                  maxLength={32}
                />
              </label>
            </div>
            <div className="metro-mm-gen-actions">
              <Button type="primary" size="small" loading={genLoading} onClick={handleGenerateInvites}>
                立即生成邀请码
              </Button>
              <Button
                size="small"
                icon={<ReloadOutlined />}
                loading={adminCodesLoading}
                onClick={() => {
                  setAdminCodesLoading(true);
                  listAdminInvites()
                    .then((res) => setAdminCodes(res.codes || []))
                    .finally(() => setAdminCodesLoading(false));
                }}
              >
                刷新列表
              </Button>
            </div>

            <div className="metro-mm-code-table">
              {adminCodes.length === 0 ? (
                <div className="metro-mm-empty">暂未生成批次邀请码，点击上方按钮即可创建</div>
              ) : (
                adminCodes.slice(0, 20).map((item) => (
                  <div key={item.code} className={`metro-mm-code-row${item.disabled ? ' is-disabled' : ''}`}>
                    <code className="metro-mm-code-val">{item.code}</code>
                    <span className="metro-mm-code-meta">
                      {item.grantTier === 'founding' ? 'Founding 终身' : `Pro ${item.grantDays}天`}
                      {' · '}
                      {item.usedCount}/{item.maxUses}
                      {item.batchTag ? ` · ${item.batchTag}` : ''}
                    </span>
                    <div className="metro-mm-code-ops">
                      <Button
                        size="small"
                        type="text"
                        icon={<CopyOutlined />}
                        onClick={() => handleCopy(item.code, `已复制 ${item.code}`)}
                      />
                      <Button
                        size="small"
                        type="link"
                        disabled={item.disabled || item.remainingUses <= 0}
                        onClick={() => {
                          setInviteInput(item.code);
                          setActiveTab('invite');
                          void handlePreviewCode(item.code);
                        }}
                      >
                        去兑换测试
                      </Button>
                      <Button
                        size="small"
                        type="text"
                        danger={!item.disabled}
                        icon={<StopOutlined />}
                        onClick={() => handleToggleCode(item)}
                      >
                        {item.disabled ? '启用' : '停用'}
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}
    </DraggableModal>
  );
};

export default MembershipModal;
