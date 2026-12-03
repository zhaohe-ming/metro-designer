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
  DEFAULT_PRICING_CATALOG,
  formatMembershipExpiry,
  generateAdminInvites,
  getTierDisplayMeta,
  InviteCodeKind,
  InviteCodeRecord,
  InvitePreviewResult,
  LaunchPhase,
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
  const [genKind, setGenKind] = useState<InviteCodeKind>('beta_free');
  const [genTier, setGenTier] = useState<'pro' | 'founding'>('pro');
  const [genDays, setGenDays] = useState<number>(14);
  const [genMaxUses, setGenMaxUses] = useState<number>(20);
  const [genCount, setGenCount] = useState<number>(3);
  const [genCustomCode, setGenCustomCode] = useState('');
  const [genBatchTag, setGenBatchTag] = useState('beta-wave1');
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
  const pricing = membership.pricing || DEFAULT_PRICING_CATALOG;
  const isEarlyBird = membership.earlyBirdActive;

  const earlyBirdCountdownText = (() => {
    if (!membership.earlyBirdEndAt) return '截止日待公布 · 结束前可凭付费码 ¥99 永久买断';
    const diffMs = Date.parse(membership.earlyBirdEndAt) - Date.now();
    const dateStr = membership.earlyBirdEndAt.slice(0, 10);
    if (!Number.isFinite(diffMs) || diffMs <= 0) return `早鸟已于 ${dateStr} 截止`;
    const days = Math.ceil(diffMs / 86400_000);
    return `早鸟截止至 ${dateStr}（剩余 ${days} 天）`;
  })();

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
      message.warning(isEn ? 'Please enter an invite code' : '请输入内测免费码或早鸟付费买断码');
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
          : `兑换成功！${res.redemption.description}`
      );
    } catch (err: any) {
      message.error(err?.message || (isEn ? 'Redemption failed' : '兑换失败'));
    } finally {
      setRedeemLoading(false);
    }
  };

  const handleSwitchTier = async (nextTier: MembershipTier | null) => {
    setOverrideLoading(true);
    try {
      const updated = await setAdminMembershipOverride({ tier: nextTier });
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

  const handleSwitchPhase = async (nextPhase: LaunchPhase | null) => {
    setOverrideLoading(true);
    try {
      const updated = await setAdminMembershipOverride({ phase: nextPhase });
      onMembershipChange(updated);
      const label =
        nextPhase === 'early_bird'
          ? '早鸟内测期（¥99 买断 · 不开月卡）'
          : nextPhase === 'public_launch'
            ? '正式发布后（¥19.9 月 / ¥149 年 / ¥299 买断）'
            : '跟随环境变量真实阶段';
      message.success(`价目阶段已切换：${label}`);
    } catch (err: any) {
      message.error(err?.message || '切换阶段失败');
    } finally {
      setOverrideLoading(false);
    }
  };

  const handleGenerateInvites = async () => {
    setGenLoading(true);
    try {
      const effectiveTier: 'pro' | 'founding' =
        genKind === 'beta_founding' ? 'founding' : genKind === 'beta_free' ? 'pro' : genTier;
      const effectiveDays =
        effectiveTier === 'founding' ? undefined : genKind === 'beta_free' ? pricing.freeBetaTrialDays : genDays;
      const res = await generateAdminInvites({
        kind: genKind,
        grantTier: effectiveTier,
        grantDays: effectiveDays,
        maxUses: genMaxUses,
        count: genCustomCode.trim() ? 1 : genCount,
        customCode: genCustomCode.trim() || undefined,
        batchTag: genBatchTag.trim() || undefined
      });
      setAdminCodes(res.codes || []);
      setGenCustomCode('');
      message.success(`已生成 ${res.created.length} 枚${genKind === 'beta_founding' ? '早鸟付费买断码' : '内测邀请码'}`);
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
          <span>{isEn ? 'Invite Codes' : '邀请码 / 付费码'}</span>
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
      width={790}
      title={
        <div className="metro-mm-title-row">
          <span>
            {isEarlyBird
              ? isEn
                ? 'TransitCanvas Early Bird (Beta)'
                : 'TransitCanvas 创始早鸟计划（内测）'
              : isEn
                ? 'TransitCanvas Membership'
                : 'TransitCanvas 会员体系'}
          </span>
          <span className={`metro-mm-tier-pill ${tierMeta.toneClass}`}>
            {tierMeta.shortLabel}
            {membership.effectiveTier === 'founding' && membership.foundingNumber
              ? ` #${membership.foundingNumber}`
              : ''}
          </span>
          {membership.adminOverrideTier || membership.adminOverridePhase ? (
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
                {isEarlyBird ? '输入早鸟付费码永久解锁' : '输入兑换码解锁'}
              </Button>
              {membership.isAdmin ? (
                <Button
                  size="small"
                  loading={overrideLoading}
                  onClick={() => handleSwitchTier('founding')}
                >
                  一键模拟 Founding 测试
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
                  当前为管理员模拟视角（真实权益：{realMeta.label}），随时可在「内测控制台」切换。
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

          {isEarlyBird ? (
            <>
              <div className="metro-mm-earlybird-banner">
                <div>
                  <strong>创始早鸟特惠进行中</strong>
                  {' · '}
                  <span>{earlyBirdCountdownText}</span>
                </div>
                <span>早鸟期暂不开放月度订阅 · 到期后统一恢复正式定价</span>
              </div>

              <div className="metro-mm-plan-grid metro-mm-plan-grid--early-bird">
                <div className={`metro-mm-plan-card${membership.effectiveTier === 'free' ? ' is-current' : ''}`}>
                  <div className="metro-mm-plan-head">
                    <h4>免费内测码 · Free 基础版</h4>
                    <div className="metro-mm-plan-price">
                      <strong>¥0</strong>
                      <span>永久登录 + 赠 {pricing.freeBetaTrialDays} 天 Pro 体验</span>
                    </div>
                  </div>
                  <ul className="metro-mm-plan-list">
                    <li><CheckCircleFilled /> 凭免费码激活永久云端登录 + <strong>{pricing.freeBetaTrialDays} 天完整 Pro 体验</strong></li>
                    <li><CheckCircleFilled /> 到期后平滑降为 Free 版，已画作品永久保留可继续编辑</li>
                    <li><CheckCircleFilled /> 全套绘线、6 风格、6 轨型、本地 .metro 与自带 Key 永久免费</li>
                    <li><CheckCircleFilled /> Free 配额：5 张云图 · 2× PNG · 720P 30fps 视频 · 2 条交路</li>
                    <li><CheckCircleFilled /> 已登录或 Pro 过期后，截止前仍可随时凭付费码 ¥{pricing.earlyBirdFoundingCny} 买断</li>
                  </ul>
                </div>

                <div className={`metro-mm-plan-card is-founding${membership.effectiveTier === 'founding' ? ' is-current' : ''}`}>
                  <div className="metro-mm-plan-head">
                    <h4>早鸟付费码 · Founding 永久买断</h4>
                    <div className="metro-mm-plan-price">
                      <strong style={{ color: '#059669' }}>¥{pricing.earlyBirdFoundingCny}</strong>
                      <span className="metro-mm-plan-strike">¥{pricing.regularFoundingCny}</span>
                      <span className="metro-mm-plan-discount">{pricing.earlyBirdDiscountLabel}</span>
                    </div>
                  </div>
                  <ul className="metro-mm-plan-list">
                    <li><CheckCircleFilled /> <strong>比正式上线后 1 年年卡（¥{pricing.yearlyProCny}）还便宜 ¥{pricing.yearlyProCny - pricing.earlyBirdFoundingCny}，永久买断！</strong></li>
                    <li><CheckCircleFilled /> <strong>无水印 4× PNG、全网无损 SVG 与单线导视图矢量 SVG</strong></li>
                    <li><CheckCircleFilled /> <strong>1080P 60fps 无水印商用 MP4 视频导出</strong></li>
                    <li><CheckCircleFilled /> 无限交路运行图 + 完整四阶段客流预测与拥堵诊断建议</li>
                    <li><CheckCircleFilled /> <strong>100 张永久云端地图</strong> + 创始编号徽章 + 三端同步授权</li>
                    <li><CheckCircleFilled /> 每日 15 次官方 AI 额度 + 自带 API Key 永久不限次</li>
                  </ul>
                </div>
              </div>

              <div className="metro-mm-future-anchor">
                <span>
                  正式发布后价目预告：月度订阅 <strong>¥{pricing.monthlyProCny}/月</strong> · 年度订阅{' '}
                  <strong>¥{pricing.yearlyProCny}/年</strong> · 正式永久买断 <strong>¥{pricing.regularFoundingCny}</strong>
                </span>
                <Button type="primary" size="small" onClick={() => setActiveTab('invite')}>
                  使用免费码 / 早鸟付费码
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="metro-mm-plan-grid">
                <div className={`metro-mm-plan-card${membership.effectiveTier === 'free' ? ' is-current' : ''}`}>
                  <div className="metro-mm-plan-head">
                    <h4>Free 免费版</h4>
                    <div className="metro-mm-plan-price">
                      <strong>¥0</strong>
                      <span>全网开放 · 永久免费</span>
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
                    <h4>Pro 专业订阅</h4>
                    <div className="metro-mm-plan-price">
                      <strong>¥{pricing.monthlyProCny}</strong>
                      <span>/ 月（年付 ¥{pricing.yearlyProCny} / 年）</span>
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
                    <h4>正式永久买断版</h4>
                    <div className="metro-mm-plan-price">
                      <strong>¥{pricing.regularFoundingCny}</strong>
                      <span>一次买断（约 2 年年卡价）</span>
                    </div>
                  </div>
                  <ul className="metro-mm-plan-list">
                    <li><CheckCircleFilled /> <strong>一次付费，永久拥有 Pro 全功能</strong></li>
                    <li><CheckCircleFilled /> <strong>100 张永久云端地图</strong> + 专属徽章</li>
                    <li><CheckCircleFilled /> Web / Win 桌面 / Android 全端同步</li>
                    <li><CheckCircleFilled /> 桌面端离线授权（最多 3 台设备）</li>
                    <li><CheckCircleFilled /> 官方 AI 每日 15 次 + 自带 Key 无限用</li>
                  </ul>
                </div>
              </div>

              <div className="metro-mm-foot-note">
                <span>
                  {membership.graceActive
                    ? '早鸟已截止，已购早鸟付费码仍可在 7 天宽限期内完成核销。'
                    : '如持有高校课程码或兑换码，可在右侧「邀请码 / 付费码」页直接激活。'}
                </span>
                <Button type="primary" size="small" onClick={() => setActiveTab('invite')}>
                  前往兑换码页
                </Button>
              </div>
            </>
          )}
        </div>
      ) : null}

      {activeTab === 'invite' ? (
        <div className="metro-mm-section">
          <div className="metro-mm-box">
            <h4 className="metro-mm-box-title">核销内测免费码 / 早鸟付费买断码</h4>
            <p className="metro-mm-box-desc">
              免费码（<code>FREE-</code>）每个账号限兑 1 次，赠 {pricing.freeBetaTrialDays} 天 Pro 体验；早鸟付费码（<code>PAID-</code>）支持新号与 Pro 过期老号直接永久买断 Founding。
            </p>
            <div className="metro-mm-redeem-row">
              <Input
                value={inviteInput}
                onChange={(e) => {
                  setInviteInput(e.target.value.toUpperCase());
                  setPreview(null);
                }}
                onPressEnter={handleRedeem}
                placeholder="输入免费码 (FREE-...) 或早鸟付费码 (PAID-...)"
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
                  ? `✅ 有效（${preview.code}）：${preview.description}（剩余 ${preview.remainingUses} 次可用）`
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
                      {r.grantedTier === 'founding' ? 'Founding 永久买断' : `Pro +${r.grantedDays || 14} 天`}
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
                <h4 className="metro-mm-box-title">一键模拟会员档位与商业阶段（仅管理员可见）</h4>
                <p className="metro-mm-box-desc">
                  环境变量：<code>MEMBERSHIP_MODE={membership.mode}</code> ·{' '}
                  <code>INVITE_GATE_MODE={membership.inviteGateMode}</code> ·{' '}
                  <code>EARLY_BIRD_END_AT={membership.earlyBirdEndAt ? membership.earlyBirdEndAt.slice(0, 10) : '未设置(早鸟中)'}</code>
                </p>
              </div>
              <Tag color={membership.adminOverrideTier || membership.adminOverridePhase ? 'gold' : 'green'}>
                {membership.adminOverrideTier ? `模拟：${tierMeta.shortLabel}` : `真实：${realMeta.shortLabel}`}
              </Tag>
            </div>

            <div className="metro-mm-override-group">
              <span className="metro-mm-override-label">1. 模拟会员权限档位：</span>
              <div className="metro-mm-override-btns">
                <Button
                  size="small"
                  type={membership.adminOverrideTier === null ? 'primary' : 'default'}
                  loading={overrideLoading}
                  onClick={() => handleSwitchTier(null)}
                >
                  真实权益（{realMeta.shortLabel}）
                </Button>
                <Button
                  size="small"
                  type={membership.adminOverrideTier === 'free' ? 'primary' : 'default'}
                  loading={overrideLoading}
                  onClick={() => handleSwitchTier('free')}
                >
                  模拟 Free 免费版
                </Button>
                <Button
                  size="small"
                  type={membership.adminOverrideTier === 'pro' ? 'primary' : 'default'}
                  loading={overrideLoading}
                  onClick={() => handleSwitchTier('pro')}
                >
                  模拟 Pro 专业版
                </Button>
                <Button
                  size="small"
                  type={membership.adminOverrideTier === 'founding' ? 'primary' : 'default'}
                  loading={overrideLoading}
                  onClick={() => handleSwitchTier('founding')}
                >
                  模拟 Founding 永久买断
                </Button>
              </div>

              <span className="metro-mm-override-label">2. 模拟商业发布阶段（预览两套价目表）：</span>
              <div className="metro-mm-override-btns">
                <Button
                  size="small"
                  type={membership.adminOverridePhase === null ? 'primary' : 'default'}
                  loading={overrideLoading}
                  onClick={() => handleSwitchPhase(null)}
                >
                  跟随真实时间
                </Button>
                <Button
                  size="small"
                  type={membership.adminOverridePhase === 'early_bird' ? 'primary' : 'default'}
                  loading={overrideLoading}
                  onClick={() => handleSwitchPhase('early_bird')}
                >
                  早鸟内测期（¥99 买断 · 不开月卡）
                </Button>
                <Button
                  size="small"
                  type={membership.adminOverridePhase === 'public_launch' ? 'primary' : 'default'}
                  loading={overrideLoading}
                  onClick={() => handleSwitchPhase('public_launch')}
                >
                  正式发布后（¥19.9 月 / ¥149 年 / ¥299 买断）
                </Button>
              </div>
            </div>
          </div>

          <div className="metro-mm-box">
            <h4 className="metro-mm-box-title">批量生成免费码 / 早鸟付费买断码</h4>
            <div className="metro-mm-gen-grid">
              <label>
                <span>码种（严格区分）</span>
                <Select
                  size="small"
                  value={genKind}
                  onChange={(v) => {
                    setGenKind(v);
                    if (v === 'beta_free') {
                      setGenTier('pro');
                      setGenDays(pricing.freeBetaTrialDays);
                      setGenMaxUses(20);
                    } else if (v === 'beta_founding') {
                      setGenTier('founding');
                      setGenMaxUses(1);
                    } else if (v === 'edu') {
                      setGenTier('pro');
                      setGenDays(180);
                      setGenMaxUses(40);
                    } else {
                      setGenTier('pro');
                      setGenDays(14);
                      setGenMaxUses(50);
                    }
                  }}
                  options={[
                    { value: 'beta_free', label: '免费内测码（14天Pro · 单号限1次）' },
                    { value: 'beta_founding', label: '早鸟付费买断码（¥99 Founding 永久）' },
                    { value: 'edu', label: '高校课设码（180天Pro）' },
                    { value: 'campaign', label: '活动批次码（自定义天数）' }
                  ]}
                />
              </label>
              {genKind !== 'beta_free' && genKind !== 'beta_founding' ? (
                <label>
                  <span>授予天数</span>
                  <InputNumber size="small" min={1} max={3650} value={genDays} onChange={(v) => setGenDays(v || 14)} />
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
                  placeholder={genKind === 'beta_founding' ? '留空自动 PAID-...' : '如 GDZW2026'}
                  maxLength={24}
                />
              </label>
              <label>
                <span>批次备注</span>
                <Input
                  size="small"
                  value={genBatchTag}
                  onChange={(e) => setGenBatchTag(e.target.value)}
                  placeholder="beta-wave1"
                  maxLength={32}
                />
              </label>
            </div>
            <div className="metro-mm-gen-actions">
              <Button type="primary" size="small" loading={genLoading} onClick={handleGenerateInvites}>
                立即生成{genKind === 'beta_founding' ? '付费买断码' : '免费邀请码'}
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
                <div className="metro-mm-empty">暂未生成内测码，点击上方按钮即可创建免费码或早鸟付费码</div>
              ) : (
                adminCodes.slice(0, 20).map((item) => {
                  const isPaid = item.kind === 'beta_founding' || item.grantTier === 'founding';
                  return (
                    <div key={item.code} className={`metro-mm-code-row${item.disabled ? ' is-disabled' : ''}`}>
                      <span className={`metro-mm-code-badge ${isPaid ? 'is-paid-code' : 'is-free-code'}`}>
                        {isPaid ? '付费码' : '免费码'}
                      </span>
                      <code className="metro-mm-code-val">{item.code}</code>
                      <span className="metro-mm-code-meta">
                        {isPaid ? 'Founding 永久买断' : `Pro ${item.grantDays}天`}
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
                  );
                })
              )}
            </div>
          </div>
        </div>
      ) : null}
    </DraggableModal>
  );
};

export default MembershipModal;
