import React, { useEffect, useState } from 'react';
import { Alert, Button, Input, InputNumber, Modal, Select, Tag, message } from 'antd';
import {
  BarChartOutlined,
  CheckOutlined,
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
  AdminInviteSimulationResult,
  AdminInviteSimulationScenario,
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
  simulateAdminInvite,
  toggleAdminInvite
} from '../lib/membership';

export type MembershipModalTab = 'plans' | 'invite' | 'admin';

interface MembershipModalProps {
  open: boolean;
  membership: MembershipSnapshot;
  isSignedIn?: boolean;
  userId?: string | null;
  initialTab?: MembershipModalTab;
  gateReason?: string | null;
  language: 'zh-CN' | 'en-US';
  onClose: () => void;
  onRequireLogin?: () => void;
  onMembershipChange: (next: MembershipSnapshot) => void;
  onOpenAdminStats?: () => void;
}

const MembershipModal: React.FC<MembershipModalProps> = ({
  open,
  membership,
  isSignedIn = true,
  userId = null,
  initialTab = 'plans',
  gateReason,
  language,
  onClose,
  onRequireLogin,
  onMembershipChange,
  onOpenAdminStats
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
  const [simPhaseMode, setSimPhaseMode] = useState<NonNullable<AdminInviteSimulationScenario['phaseMode']>>('simulated');
  const [simAccountState, setSimAccountState] = useState<NonNullable<AdminInviteSimulationScenario['accountState']>>('simulated');
  const [simLoadingCode, setSimLoadingCode] = useState<string | null>(null);
  const [simResult, setSimResult] = useState<AdminInviteSimulationResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab === 'admin' && !membership.isAdmin ? 'plans' : initialTab);
    if (membership.pendingInviteCode && !inviteInput) {
      setInviteInput(membership.pendingInviteCode);
    }
  }, [open, initialTab, membership.isAdmin, membership.pendingInviteCode]);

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

  const executeRealRedeem = async (val: string) => {
    setRedeemLoading(true);
    try {
      const res = await redeemInviteCode(val, userId);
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

  const handleRedeem = async () => {
    if (!isSignedIn) {
      onRequireLogin?.();
      return;
    }
    const val = inviteInput.trim();
    if (!val) {
      message.warning(isEn ? 'Please enter an invite code' : '请输入内测免费码或早鸟付费买断码');
      return;
    }
    if (membership.isAdmin) {
      Modal.confirm({
        title: isEn ? 'Confirm real code redemption?' : '确认执行真实核销？',
        content: isEn
          ? `Redeeming ${val} will consume 1 real use and permanently update your real account entitlement. To test expiry/grace/upgrade rules safely without mutating data, use "Simulate" in the Admin tab.`
          : `核销 ${val} 会真实消耗该码 1 个名额，并永久修改你当前账号的真实会员权益（切回模拟档位不会撤销）。如果只想测试过期、宽限期或升级规则，请到「内测控制台」使用「模拟演练」。`,
        okText: isEn ? 'Redeem for real' : '确认真实核销',
        cancelText: isEn ? 'Cancel' : '取消',
        onOk: () => executeRealRedeem(val)
      });
      return;
    }
    await executeRealRedeem(val);
  };

  const handleSimulateCode = async (code: string) => {
    setSimLoadingCode(code);
    try {
      const res = await simulateAdminInvite(code, {
        phaseMode: simPhaseMode,
        accountState: simAccountState
      });
      setSimResult(res.simulation);
    } catch (err: any) {
      message.error(err?.message || '模拟演练失败');
    } finally {
      setSimLoadingCode(null);
    }
  };

  const handleSwitchTier = async (nextTier: MembershipTier | null) => {
    setOverrideLoading(true);
    try {
      const updated = await setAdminMembershipOverride({ tier: nextTier }, userId);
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
      const updated = await setAdminMembershipOverride({ phase: nextPhase }, userId);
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
      width={900}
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
              {!isSignedIn && onRequireLogin ? (
                <Button size="small" type="primary" onClick={onRequireLogin}>
                  {isEn ? 'Sign in to unlock Pro / Founding' : '登录账号解锁 / 同步权益'}
                </Button>
              ) : (
                <Button size="small" type="primary" onClick={() => setActiveTab('invite')}>
                  {isEarlyBird ? '输入早鸟付费码永久解锁' : '输入兑换码解锁'}
                </Button>
              )}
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
              ) : membership.offlineActive ? (
                <div className="metro-mm-status-sub">
                  {membership.offlineLease
                    ? `当前离线运行中：已通过签名离线权益凭证解锁 ${tierMeta.shortLabel}（凭证有效至 ${membership.offlineLease.payload.leaseExpiresAt.slice(0, 10)}，联网后自动静默续期）。`
                    : '当前离线 / 未登录：本地 .metro 工程读写与基础功能永久免费，联网登录 Pro / Founding 账号后将自动缓存离线权益凭证。'}
                </div>
              ) : (
                <div className="metro-mm-status-sub">
                  本地 .metro 工程读写、全 6 套视觉风格、全 6 种轨道制式免费开放；当前基础版支持自有 API Key，模型调用费用按服务商规则计算。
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
                    {Math.max(0, usage.aiEditLimit - usage.aiEditRemaining)} / {usage.aiEditLimit}
                  </strong>
                </div>
              </div>
            ) : null}
          </div>

          {isEarlyBird ? (
            <>
              <div className="metro-mm-earlybird-banner">
                <div className="metro-mm-earlybird-banner__left">
                  <span className="metro-mm-live-dot" aria-hidden="true" />
                  <strong>创始早鸟特惠进行中</strong>
                  <span className="metro-mm-earlybird-sep">·</span>
                  <span>{earlyBirdCountdownText}</span>
                </div>
                <span className="metro-mm-earlybird-note">早鸟期仅提供永久买断，结束后恢复月/年订阅</span>
              </div>

              <div className="metro-mm-plan-grid metro-mm-plan-grid--early-bird">
                <div className={`metro-mm-plan-card${membership.effectiveTier === 'free' ? ' is-current' : ''}`}>
                  <div className="metro-mm-plan-top">
                    <div className="metro-mm-plan-title-row">
                      <h4>Free 基础版</h4>
                      {membership.effectiveTier === 'free' ? (
                        <span className="metro-mm-plan-badge is-neutral">当前方案</span>
                      ) : (
                        <span className="metro-mm-plan-badge is-neutral">免费内测码</span>
                      )}
                    </div>
                    <p className="metro-mm-plan-tagline">
                      适合日常创作与体验完整绘线能力，随时可导出本地 .metro 工程
                    </p>
                  </div>

                  <div className="metro-mm-plan-price-block">
                    <div className="metro-mm-plan-price">
                      <span className="metro-mm-plan-currency">¥</span>
                      <strong>0</strong>
                      <span className="metro-mm-plan-unit">/ 基础版</span>
                    </div>
                    <div className="metro-mm-plan-caption">
                      凭免费码开通云端账号 · 赠送 {pricing.freeBetaTrialDays} 天完整 Pro 体验
                    </div>
                  </div>

                  <div className="metro-mm-plan-cta">
                    {membership.effectiveTier === 'free' ? (
                      <Button block size="large" onClick={() => setActiveTab('invite')}>
                        输入免费码领取 {pricing.freeBetaTrialDays} 天 Pro
                      </Button>
                    ) : (
                      <Button block size="large" disabled>
                        已包含全部基础权益
                      </Button>
                    )}
                  </div>

                  <div className="metro-mm-plan-divider" />

                  <ul className="metro-mm-plan-list">
                    <li><CheckOutlined /><span>凭免费码激活云端登录，赠送 <strong>{pricing.freeBetaTrialDays} 天 Pro 体验</strong></span></li>
                    <li><CheckOutlined /><span>到期降回 Free 后，既有云端作品仍可打开编辑与导出 .metro；超出 5 张上限时不可新建云图</span></li>
                    <li><CheckOutlined /><span>全套绘线、6 风格、6 轨型、本地 .metro 读写与自带 Key 均免费可用</span></li>
                    <li><CheckOutlined /><span>Free 配额：5 张云图 · 2× PNG · 720P 视频 · 2 条交路</span></li>
                    <li><CheckOutlined /><span>过期后在早鸟截止前，随时可凭付费码 ¥{pricing.earlyBirdFoundingCny} 买断 Founding</span></li>
                  </ul>
                </div>

                <div className={`metro-mm-plan-card is-founding is-featured${membership.effectiveTier === 'founding' ? ' is-current' : ''}`}>
                  <div className="metro-mm-plan-top">
                    <div className="metro-mm-plan-title-row">
                      <h4>Founding 创始买断</h4>
                      <span className="metro-mm-plan-badge is-emerald">
                        {membership.effectiveTier === 'founding' ? '当前方案' : `推荐 · ${pricing.earlyBirdDiscountLabel}`}
                      </span>
                    </div>
                    <p className="metro-mm-plan-tagline">
                      一次激活无需续费，解锁完整专业导出、客流运营与多端云端同步
                    </p>
                  </div>

                  <div className="metro-mm-plan-price-block">
                    <div className="metro-mm-plan-price">
                      <span className="metro-mm-plan-currency is-emerald">¥</span>
                      <strong className="is-emerald">{pricing.earlyBirdFoundingCny}</strong>
                      <span className="metro-mm-plan-strike">¥{pricing.regularFoundingCny}</span>
                      <span className="metro-mm-plan-discount">立省 ¥{pricing.regularFoundingCny - pricing.earlyBirdFoundingCny}</span>
                    </div>
                    <div className="metro-mm-plan-caption">
                      早鸟一次性激活 · 比正式年卡（¥{pricing.yearlyProCny}/年）再省 ¥{pricing.yearlyProCny - pricing.earlyBirdFoundingCny}
                    </div>
                  </div>

                  <div className="metro-mm-plan-cta">
                    {membership.effectiveTier === 'founding' ? (
                      <Button block size="large" disabled className="metro-mm-plan-cta-owned">
                        ✓ 已激活 Founding 创始席位
                      </Button>
                    ) : (
                      <Button type="primary" block size="large" onClick={() => setActiveTab('invite')}>
                        凭早鸟付费码 · ¥{pricing.earlyBirdFoundingCny} 激活席位
                      </Button>
                    )}
                  </div>

                  <div className="metro-mm-plan-divider" />

                  <ul className="metro-mm-plan-list">
                    <li><CheckOutlined /><span><strong>Founding 席位一次激活，无需续费</strong>，包含完整 Pro 专业功能</span></li>
                    <li><CheckOutlined /><span>无水印 <strong>4× PNG、全网 SVG</strong> 与单线站台导视图矢量直出</span></li>
                    <li><CheckOutlined /><span>最高 <strong>1080p</strong>、目标 <strong>60 fps</strong> 无水印演进视频导出（按本机编码能力输出 MP4 或 WebM）</span></li>
                    <li><CheckOutlined /><span>每份工程最多保存 <strong>200 条运营交路</strong> + 完整四阶段客流预测与拥堵诊断</span></li>
                    <li><CheckOutlined /><span><strong>当前包含最多 100 张云端地图</strong> · 创始编号徽章 · Web / Win / Android 云端同步（Windows 支持本地离线绘图）</span></li>
                    <li><CheckOutlined /><span>官方 AI 每日 <strong>15 次绘图 / 60 次翻译</strong>；自有 API Key 不占官方每日额度（需联网并受频率限制）</span></li>
                  </ul>
                </div>
              </div>

              <div className="metro-mm-future-anchor">
                <span>
                  正式发布后标准价目：月度订阅 <strong>¥{pricing.monthlyProCny}/月</strong> · 年度订阅{' '}
                  <strong>¥{pricing.yearlyProCny}/年</strong> · 正式买断 <strong>¥{pricing.regularFoundingCny}</strong>
                  {' · '}若未来云服务调整，会提前通知并支持批量导出本地 .metro 工程。
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="metro-mm-plan-grid">
                <div className={`metro-mm-plan-card${membership.effectiveTier === 'free' ? ' is-current' : ''}`}>
                  <div className="metro-mm-plan-top">
                    <div className="metro-mm-plan-title-row">
                      <h4>Free 免费版</h4>
                      {membership.effectiveTier === 'free' ? (
                        <span className="metro-mm-plan-badge is-neutral">当前方案</span>
                      ) : null}
                    </div>
                    <p className="metro-mm-plan-tagline">全网开放，零门槛开始绘制你的轨道交通线网</p>
                  </div>

                  <div className="metro-mm-plan-price-block">
                    <div className="metro-mm-plan-price">
                      <span className="metro-mm-plan-currency">¥</span>
                      <strong>0</strong>
                      <span className="metro-mm-plan-unit">/ 免费</span>
                    </div>
                    <div className="metro-mm-plan-caption">核心绘制与本地 .metro 工程免费可用</div>
                  </div>

                  <div className="metro-mm-plan-cta">
                    <Button block size="large" disabled={membership.effectiveTier === 'free'} onClick={() => setActiveTab('invite')}>
                      {membership.effectiveTier === 'free' ? '当前方案' : '输入兑换码'}
                    </Button>
                  </div>

                  <div className="metro-mm-plan-divider" />

                  <ul className="metro-mm-plan-list">
                    <li><CheckOutlined /><span>全套线网绘制 + 6 风格 + 6 轨型</span></li>
                    <li><CheckOutlined /><span>本地 .metro 工程无限读写 + 自带 Key（需联网）</span></li>
                    <li><CheckOutlined /><span>云端存档 5 张 · 广场公开 3 件</span></li>
                    <li><CheckOutlined /><span>2× PNG（角标）· 720P 30fps 视频</span></li>
                    <li><CheckOutlined /><span>专业运营 2 条交路 · 早高峰客流预览</span></li>
                    <li><CheckOutlined /><span>官方 AI 每日 5 次绘图 / 20 次翻译</span></li>
                  </ul>
                </div>

                <div className={`metro-mm-plan-card is-highlight is-featured${membership.effectiveTier === 'pro' ? ' is-current' : ''}`}>
                  <div className="metro-mm-plan-top">
                    <div className="metro-mm-plan-title-row">
                      <h4>Pro 专业订阅</h4>
                      <span className="metro-mm-plan-badge is-blue">
                        {membership.effectiveTier === 'pro' ? '当前方案' : '最受欢迎'}
                      </span>
                    </div>
                    <p className="metro-mm-plan-tagline">面向高频创作者与轨交爱好者的全功能专业方案</p>
                  </div>

                  <div className="metro-mm-plan-price-block">
                    <div className="metro-mm-plan-price">
                      <span className="metro-mm-plan-currency is-blue">¥</span>
                      <strong className="is-blue">{pricing.monthlyProCny}</strong>
                      <span className="metro-mm-plan-unit">/ 月</span>
                    </div>
                    <div className="metro-mm-plan-caption">按年订阅仅 ¥{pricing.yearlyProCny} / 年（立省 37%）</div>
                  </div>

                  <div className="metro-mm-plan-cta">
                    <Button
                      type="primary"
                      block
                      size="large"
                      disabled={membership.effectiveTier === 'pro'}
                      onClick={() => setActiveTab('invite')}
                    >
                      {membership.effectiveTier === 'pro' ? '✓ 当前为 Pro 专业版' : '凭兑换码激活 Pro'}
                    </Button>
                  </div>

                  <div className="metro-mm-plan-divider" />

                  <ul className="metro-mm-plan-list">
                    <li><CheckOutlined /><span>无水印 <strong>4× PNG & 全网无损 SVG</strong></span></li>
                    <li><CheckOutlined /><span>最高 <strong>1080p</strong>、目标 <strong>60 fps</strong> 无水印演进视频导出（MP4 / WebM）</span></li>
                    <li><CheckOutlined /><span>单线站台 / 车厢导视图矢量 SVG 直出</span></li>
                    <li><CheckOutlined /><span>每份工程最多保存 <strong>200 条运营交路</strong> + 完整客流拥堵诊断</span></li>
                    <li><CheckOutlined /><span>云端存档 50 张 · 广场无限发布</span></li>
                    <li><CheckOutlined /><span>官方 AI 每日 30 次绘图 / 120 次翻译</span></li>
                  </ul>
                </div>

                <div className={`metro-mm-plan-card is-founding${membership.effectiveTier === 'founding' ? ' is-current' : ''}`}>
                  <div className="metro-mm-plan-top">
                    <div className="metro-mm-plan-title-row">
                      <h4>买断版（Founding）</h4>
                      <span className="metro-mm-plan-badge is-amber">
                        {membership.effectiveTier === 'founding' ? '当前方案' : '一次激活'}
                      </span>
                    </div>
                    <p className="metro-mm-plan-tagline">Founding 席位一次激活，无需续费</p>
                  </div>

                  <div className="metro-mm-plan-price-block">
                    <div className="metro-mm-plan-price">
                      <span className="metro-mm-plan-currency">¥</span>
                      <strong>{pricing.regularFoundingCny}</strong>
                      <span className="metro-mm-plan-unit">/ 买断</span>
                    </div>
                    <div className="metro-mm-plan-caption">一次性付费，约合 2 年年卡价</div>
                  </div>

                  <div className="metro-mm-plan-cta">
                    <Button
                      block
                      size="large"
                      disabled={membership.effectiveTier === 'founding'}
                      onClick={() => setActiveTab('invite')}
                    >
                      {membership.effectiveTier === 'founding' ? '✓ 已激活 Founding 席位' : '使用买断码激活'}
                    </Button>
                  </div>

                  <div className="metro-mm-plan-divider" />

                  <ul className="metro-mm-plan-list">
                    <li><CheckOutlined /><span><strong>一次激活无需续费</strong>，包含 Pro 全部专业功能</span></li>
                    <li><CheckOutlined /><span><strong>当前包含最多 100 张云端地图</strong> + 创始徽章</span></li>
                    <li><CheckOutlined /><span>Web / Windows / Android 云端同步（Windows 客户端另支持本地 .metro 离线绘图）</span></li>
                    <li><CheckOutlined /><span>官方 AI 每日 <strong>15 次绘图 / 60 次翻译</strong>；自有 Key 不占官方每日额度</span></li>
                  </ul>
                </div>
              </div>

              <div className="metro-mm-future-anchor">
                <span>
                  {membership.graceActive
                    ? '早鸟已截止，已购早鸟付费码仍可在 7 天宽限期内于「邀请码 / 付费码」页完成核销。'
                    : '如持有高校课程码、活动码或买断码，可点击上方按钮或切换至「邀请码 / 付费码」页直接激活。降级或超额时既有作品仍可打开编辑并导出本地 .metro 文件。'}
                </span>
              </div>
            </>
          )}
        </div>
      ) : null}

      {activeTab === 'invite' ? (
        <div className="metro-mm-section">
          {membership.pendingInviteCode ? (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message={isEn ? 'Pending invite code not redeemed yet' : '有一枚待核销的兑换码尚未到账'}
              description={
                isEn
                  ? `Your email is verified, but code ${membership.pendingInviteCode} failed to redeem automatically. Click "Redeem now" below to retry.`
                  : `你的邮箱已完成验证，但注册时填写的兑换码 ${membership.pendingInviteCode} 上次未能自动核销。已为你自动填入下方输入框，请点击「立即兑换」重试。`
              }
            />
          ) : null}
          <div className="metro-mm-box">
            <h4 className="metro-mm-box-title">核销内测免费码 / 早鸟付费买断码</h4>
            <p className="metro-mm-box-desc">
              免费码（<code>FREE-</code>）每个账号限兑 1 次，赠 {pricing.freeBetaTrialDays} 天 Pro 体验；早鸟付费码（<code>PAID-</code>）支持新号与 Pro 过期老号直接永久买断 Founding。
            </p>
            {membership.isAdmin ? (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 12 }}
                message="管理员提示：此处「立即兑换」会真实消耗 1 个名额并修改账号真实权益（按服务器真实时间判定）"
                description="若仅需验证过期、7 天宽限期、重复领免费码或升级规则，请切到「内测控制台」点击「模拟演练」，不会写入任何真实数据。"
              />
            ) : null}
            {!isSignedIn && onRequireLogin ? (
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 12 }}
                message={isEn ? 'Sign in required to redeem or sync Pro / Founding' : '请先登录账号再核销兑换码或同步已有会员权益'}
                action={
                  <Button size="small" type="primary" onClick={onRequireLogin}>
                    {isEn ? 'Sign in' : '去登录'}
                  </Button>
                }
              />
            ) : null}
            <div className="metro-mm-redeem-row">
              <Input
                value={inviteInput}
                disabled={!isSignedIn}
                onChange={(e) => {
                  setInviteInput(e.target.value.toUpperCase());
                  setPreview(null);
                }}
                onPressEnter={handleRedeem}
                placeholder="输入免费码 (FREE-...) 或早鸟付费码 (PAID-...)"
                maxLength={32}
              />
              <Button loading={previewLoading} disabled={!isSignedIn} onClick={() => handlePreviewCode()}>
                核验
              </Button>
              <Button type="primary" loading={redeemLoading} disabled={!isSignedIn} onClick={handleRedeem}>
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
                  <br />
                  桌面离线凭证：
                  {membership.offlineLease ? (
                    <>
                      <code>{membership.offlineLease.alg}</code> 已签发（<code>{membership.offlineLease.payload.tier}</code>，有效至{' '}
                      <code>{membership.offlineLease.payload.leaseExpiresAt.slice(0, 10)}</code>
                      {membership.offlineActive ? ' · 当前离线降级生效中' : ' · 联网自动续期'}）
                    </>
                  ) : (
                    <span>未签发（Free 档离线按基础限制执行）</span>
                  )}
                </p>
              </div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Tag color={membership.adminOverrideTier || membership.adminOverridePhase ? 'gold' : 'green'}>
                  {membership.adminOverrideTier ? `模拟：${tierMeta.shortLabel}` : `真实：${realMeta.shortLabel}`}
                </Tag>
                {onOpenAdminStats ? (
                  <Button
                    size="small"
                    type="primary"
                    ghost
                    icon={<BarChartOutlined />}
                    onClick={() => {
                      onClose();
                      onOpenAdminStats();
                    }}
                  >
                    数据统计看板
                  </Button>
                ) : null}
              </div>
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

              <span className="metro-mm-override-label">2. 模拟商业发布阶段（仅用于预览价目表与下方模拟演练；真实核销按服务器真实时间）：</span>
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
              <label className={genKind === 'beta_free' || genKind === 'beta_founding' ? 'is-span-2' : undefined}>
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

            <div className="metro-mm-gen-grid" style={{ marginTop: 12, marginBottom: 10 }}>
              <label>
                <span>模拟演练 · 商业阶段</span>
                <Select
                  size="small"
                  value={simPhaseMode}
                  onChange={(v) => setSimPhaseMode(v)}
                  options={[
                    { value: 'simulated', label: '跟随上方模拟阶段' },
                    { value: 'early_bird', label: '早鸟内测期（免费/付费码均开放）' },
                    { value: 'grace', label: '截止后 7 天宽限期（仅付费码可兑）' },
                    { value: 'public_launch', label: '宽限期结束后（早鸟码全部关闭）' }
                  ]}
                />
              </label>
              <label>
                <span>模拟演练 · 账号状态</span>
                <Select
                  size="small"
                  value={simAccountState}
                  onChange={(v) => setSimAccountState(v)}
                  options={[
                    { value: 'simulated', label: '跟随上方模拟档位' },
                    { value: 'free', label: 'Free 新账号' },
                    { value: 'pro_active', label: 'Pro 生效中（剩余 10 天）' },
                    { value: 'pro_expired', label: 'Pro 已过期（回落 Free）' },
                    { value: 'already_used_free', label: '已领过 1 次免费码' },
                    { value: 'founding', label: '已是 Founding 买断会员' }
                  ]}
                />
              </label>
            </div>

            {simResult ? (
              <Alert
                type={simResult.wouldSucceed ? 'success' : 'info'}
                showIcon
                closable
                onClose={() => setSimResult(null)}
                style={{ marginBottom: 10 }}
                message={`模拟演练结果（不扣名额 · 不改真实权益）：${simResult.code}`}
                description={
                  <div>
                    <div>{simResult.summary}</div>
                    <div style={{ marginTop: 4, opacity: 0.85, fontSize: 12 }}>
                      阶段：{simResult.graceActive ? '早鸟截止后 7 天宽限期' : simResult.simulatedPhase === 'early_bird' ? '早鸟内测期' : '正式发布后'}
                      {' · '}档位变化：{simResult.beforeTier.toUpperCase()} → {simResult.afterTier.toUpperCase()}
                      {' · '}该码真实剩余名额未变（仍为 {simResult.remainingUsesUnchanged} 次）
                    </div>
                  </div>
                }
              />
            ) : null}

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
                          loading={simLoadingCode === item.code}
                          onClick={() => {
                            void handleSimulateCode(item.code);
                          }}
                        >
                          模拟演练
                        </Button>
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
                          使用此码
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
