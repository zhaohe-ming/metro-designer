import { ApiError } from '../api';
import { getStoredToken } from './authSession';
import type { DesktopOfflineEntitlementState } from './desktopClient';

const API_BASE_URL = (process.env.REACT_APP_API_BASE_URL || '').replace(/\/$/, '');
const CLIENT_ENTITLEMENT_CACHE_KEY = 'metro_entitlement_cache_v1';
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

export type MembershipMode = 'off' | 'admin_only' | 'live';
export type InviteGateMode = 'off' | 'required';
export type LaunchPhase = 'early_bird' | 'public_launch';
export type MembershipTier = 'free' | 'pro' | 'founding';
export type InviteCodeKind = 'beta_free' | 'beta_founding' | 'single' | 'campaign' | 'referral' | 'edu';

export interface OfflineLeasePayload {
  v: 1;
  userId: string;
  tier: 'pro' | 'founding';
  mode: MembershipMode;
  isAdmin: boolean;
  foundingNumber: number | null;
  source: string;
  membershipExpiresAt: string | null;
  issuedAt: string;
  leaseExpiresAt: string;
  limits: MembershipLimits;
}

export interface OfflineEntitlementLease {
  v: 1;
  alg: 'Ed25519';
  kid: string;
  payload: OfflineLeasePayload;
  signature: string;
  publicKeyPem: string;
}

export interface PricingCatalog {
  earlyBirdFoundingCny: number;
  regularFoundingCny: number;
  monthlyProCny: number;
  yearlyProCny: number;
  earlyBirdDiscountLabel: string;
  freeBetaTrialDays: number;
  paidCodeGraceDays: number;
}

export const DEFAULT_PRICING_CATALOG: PricingCatalog = {
  earlyBirdFoundingCny: 99,
  regularFoundingCny: 299,
  monthlyProCny: 19.9,
  yearlyProCny: 149,
  earlyBirdDiscountLabel: '约 3.3 折',
  freeBetaTrialDays: 14,
  paidCodeGraceDays: 7
};

export interface RegistrationPolicy {
  membershipMode?: MembershipMode;
  phase?: LaunchPhase;
  earlyBirdActive?: boolean;
  earlyBirdEndAt?: string | null;
  graceActive?: boolean;
  graceEndAt?: string | null;
  inviteGateMode: InviteGateMode;
  inviteRequired: boolean;
  pricing?: PricingCatalog;
}

export interface AdminInviteSimulationScenario {
  phaseMode?: 'simulated' | 'early_bird' | 'grace' | 'public_launch';
  accountState?: 'simulated' | 'free' | 'pro_active' | 'pro_expired' | 'founding' | 'already_used_free';
}

export interface AdminInviteSimulationResult {
  simulatedOnly: true;
  code: string;
  kind: InviteCodeKind | null;
  phaseMode: string;
  accountState: string;
  simulatedPhase: LaunchPhase;
  graceActive: boolean;
  beforeTier: MembershipTier;
  beforeExpiresAt: string | null;
  afterTier: MembershipTier;
  afterExpiresAt: string | null;
  remainingUsesUnchanged: number;
  wouldSucceed: boolean;
  grantedTier?: 'pro' | 'founding';
  grantedDays?: number | null;
  description?: string;
  reason?: string;
  summary: string;
}

export interface MembershipLimits {
  maxCloudMaps: number | null;
  maxPublicGallery: number | null;
  allowSvgExport: boolean;
  allowSignageSvg: boolean;
  pngMaxScale: number;
  exportWatermark: boolean;
  videoMaxResolution: '720p' | '1080p';
  videoMaxFps: 30 | 60;
  videoWatermark: boolean;
  maxProOpsPatterns: number | null;
  maxProOpsExpressPatterns: number | null;
  allowFullRidership: boolean;
  aiDailyEditLimit: number;
  aiDailyTranslateLimit: number;
}

export interface MembershipUsage {
  cloudMaps: number;
  publicGallery: number;
  aiEditLimit: number;
  aiEditRemaining: number;
  aiTranslateLimit: number;
  aiTranslateRemaining: number;
}

export interface InviteCodeRecord {
  code: string;
  kind: InviteCodeKind;
  batchTag: string;
  createdByUserId: string | null;
  maxUses: number;
  usedCount: number;
  remainingUses: number;
  grantTier: 'pro' | 'founding';
  grantDays: number | null;
  expiresAt: string | null;
  disabled: boolean;
  createdAt: string;
}

export interface InviteRedemptionRecord {
  id: string;
  code: string;
  grantedTier: 'pro' | 'founding';
  grantedDays: number | null;
  newExpiresAt: string | null;
  redeemedAt: string;
}

export interface InvitePreviewResult {
  valid: boolean;
  reason?: string;
  code?: string;
  kind?: InviteCodeKind;
  grantTier?: 'pro' | 'founding';
  grantDays?: number | null;
  remainingUses?: number;
  description?: string;
}

export interface MembershipSnapshot {
  mode: MembershipMode;
  inviteGateMode: InviteGateMode;
  phase: LaunchPhase;
  earlyBirdActive: boolean;
  earlyBirdEndAt: string | null;
  graceActive: boolean;
  pricing: PricingCatalog;
  uiVisible: boolean;
  enforced: boolean;
  isAdmin: boolean;
  effectiveTier: MembershipTier;
  realTier: MembershipTier;
  source: string;
  expiresAt: string | null;
  foundingNumber: number | null;
  adminOverrideTier: MembershipTier | null;
  adminOverridePhase: LaunchPhase | null;
  pendingInviteCode?: string | null;
  limits: MembershipLimits;
  usage: MembershipUsage | null;
  myReferralCode: InviteCodeRecord | null;
  redeemedCodes: InviteRedemptionRecord[];
  offlineLease?: OfflineEntitlementLease | null;
  offlineActive?: boolean;
}

export const FREE_TIER_LIMITS: MembershipLimits = {
  maxCloudMaps: 5,
  maxPublicGallery: 3,
  allowSvgExport: false,
  allowSignageSvg: false,
  pngMaxScale: 2,
  exportWatermark: true,
  videoMaxResolution: '720p',
  videoMaxFps: 30,
  videoWatermark: true,
  maxProOpsPatterns: 2,
  maxProOpsExpressPatterns: 1,
  allowFullRidership: false,
  aiDailyEditLimit: 5,
  aiDailyTranslateLimit: 20
};

export const DEFAULT_UNRESTRICTED_MEMBERSHIP: MembershipSnapshot = {
  mode: 'admin_only',
  inviteGateMode: 'off',
  phase: 'early_bird',
  earlyBirdActive: true,
  earlyBirdEndAt: null,
  graceActive: false,
  pricing: DEFAULT_PRICING_CATALOG,
  uiVisible: false,
  enforced: false,
  isAdmin: false,
  effectiveTier: 'free',
  realTier: 'free',
  source: 'default',
  expiresAt: null,
  foundingNumber: null,
  adminOverrideTier: null,
  adminOverridePhase: null,
  pendingInviteCode: null,
  limits: {
    maxCloudMaps: null,
    maxPublicGallery: null,
    allowSvgExport: true,
    allowSignageSvg: true,
    pngMaxScale: 4,
    exportWatermark: false,
    videoMaxResolution: '1080p',
    videoMaxFps: 60,
    videoWatermark: false,
    maxProOpsPatterns: null,
    maxProOpsExpressPatterns: null,
    allowFullRidership: true,
    aiDailyEditLimit: 20,
    aiDailyTranslateLimit: 80
  },
  usage: null,
  myReferralCode: null,
  redeemedCodes: [],
  offlineLease: null,
  offlineActive: false
};

export function createFreeEnforcedMembership(
  policy?: RegistrationPolicy | null,
  options?: { isAdmin?: boolean; mode?: MembershipMode; offlineActive?: boolean }
): MembershipSnapshot {
  const mode: MembershipMode = options?.mode || policy?.membershipMode || 'live';
  return {
    mode,
    inviteGateMode: policy?.inviteGateMode || 'off',
    phase: policy?.phase || 'early_bird',
    earlyBirdActive: policy?.earlyBirdActive ?? true,
    earlyBirdEndAt: policy?.earlyBirdEndAt ?? null,
    graceActive: policy?.graceActive ?? false,
    pricing: policy?.pricing || DEFAULT_PRICING_CATALOG,
    uiVisible: true,
    enforced: true,
    isAdmin: Boolean(options?.isAdmin),
    effectiveTier: 'free',
    realTier: 'free',
    source: options?.offlineActive ? 'offline_free' : 'default',
    expiresAt: null,
    foundingNumber: null,
    adminOverrideTier: null,
    adminOverridePhase: null,
    pendingInviteCode: null,
    limits: { ...FREE_TIER_LIMITS },
    usage: null,
    myReferralCode: null,
    redeemedCodes: [],
    offlineLease: null,
    offlineActive: Boolean(options?.offlineActive)
  };
}

export function createOfflineLeaseMembership(
  lease: OfflineEntitlementLease,
  policy?: RegistrationPolicy | null
): MembershipSnapshot {
  const p = lease.payload;
  return {
    mode: p.mode,
    inviteGateMode: policy?.inviteGateMode || 'off',
    phase: policy?.phase || 'early_bird',
    earlyBirdActive: policy?.earlyBirdActive ?? true,
    earlyBirdEndAt: policy?.earlyBirdEndAt ?? null,
    graceActive: policy?.graceActive ?? false,
    pricing: policy?.pricing || DEFAULT_PRICING_CATALOG,
    uiVisible: true,
    enforced: true,
    isAdmin: Boolean(p.isAdmin),
    effectiveTier: p.tier,
    realTier: p.tier,
    source: 'offline_lease',
    expiresAt: p.membershipExpiresAt,
    foundingNumber: p.foundingNumber,
    adminOverrideTier: null,
    adminOverridePhase: null,
    pendingInviteCode: null,
    limits: { ...p.limits },
    usage: null,
    myReferralCode: null,
    redeemedCodes: [],
    offlineLease: lease,
    offlineActive: true
  };
}

export function getTierDisplayMeta(
  tier: MembershipTier,
  isEn = false
): { label: string; shortLabel: string; accent: string; toneClass: string } {
  if (tier === 'founding') {
    return {
      label: isEn ? 'Founding Lifetime' : 'Founding 永久买断版',
      shortLabel: 'Founding',
      accent: '#d97706',
      toneClass: 'is-founding'
    };
  }
  if (tier === 'pro') {
    return {
      label: isEn ? 'Pro Member' : 'Pro 专业会员',
      shortLabel: 'Pro',
      accent: '#2563eb',
      toneClass: 'is-pro'
    };
  }
  return {
    label: isEn ? 'Free Plan' : 'Free 免费版',
    shortLabel: 'Free',
    accent: '#64748b',
    toneClass: 'is-free'
  };
}

export function formatMembershipExpiry(expiresAt: string | null, tier: MembershipTier, isEn = false): string {
  if (tier === 'founding') return isEn ? 'Permanent access' : '永久有效';
  if (tier === 'free') return isEn ? 'Free forever' : '基础功能永久免费';
  if (!expiresAt) return isEn ? 'Active' : '长期有效';
  const diffMs = Date.parse(expiresAt) - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return isEn ? 'Expired' : '已到期';
  const days = Math.ceil(diffMs / 86400_000);
  const dateStr = expiresAt.slice(0, 10);
  return isEn ? `Expires ${dateStr} (${days}d left)` : `有效期至 ${dateStr}（剩余 ${days} 天）`;
}

async function membershipRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...((init.headers as Record<string, string>) || {})
  };
  const resp = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new ApiError(data?.message || `请求失败 (${resp.status})`, resp.status, data?.code);
  }
  return data as T;
}

export async function fetchRegistrationPolicy(): Promise<RegistrationPolicy | null> {
  try {
    const resp = await fetch(`${API_BASE_URL}/api/auth/registration-policy`);
    if (!resp.ok) return null;
    return (await resp.json()) as RegistrationPolicy;
  } catch {
    return null;
  }
}

export async function previewPublicInviteCode(code: string): Promise<InvitePreviewResult> {
  const resp = await fetch(
    `${API_BASE_URL}/api/invites/public-preview?code=${encodeURIComponent(code.trim())}`
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    return { valid: false, reason: data?.message || '邀请码校验失败' };
  }
  return data as InvitePreviewResult;
}

interface LocalEntitlementCache {
  mode: MembershipMode;
  maxSeenMs: number;
  lease: OfflineEntitlementLease | null;
  adminOfflineFreeUserId: string | null;
}

function normalizeMembershipMode(raw: unknown, fallback: MembershipMode = 'admin_only'): MembershipMode {
  if (raw === 'off' || raw === 'admin_only' || raw === 'live') return raw;
  return fallback;
}

export function getDefaultMembershipMode(): MembershipMode {
  return normalizeMembershipMode(
    String(process.env.REACT_APP_MEMBERSHIP_DEFAULT_MODE || '').trim().toLowerCase(),
    'admin_only'
  );
}

function readLocalEntitlementCache(): LocalEntitlementCache {
  const defaultMode = getDefaultMembershipMode();
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { mode: defaultMode, maxSeenMs: 0, lease: null, adminOfflineFreeUserId: null };
    }
    const raw = window.localStorage.getItem(CLIENT_ENTITLEMENT_CACHE_KEY);
    if (!raw) return { mode: defaultMode, maxSeenMs: 0, lease: null, adminOfflineFreeUserId: null };
    const parsed = JSON.parse(raw);
    return {
      mode: normalizeMembershipMode(parsed?.mode, defaultMode),
      maxSeenMs: Number.isFinite(Number(parsed?.maxSeenMs)) ? Math.max(0, Number(parsed.maxSeenMs)) : 0,
      lease: parsed?.lease && typeof parsed.lease === 'object' ? (parsed.lease as OfflineEntitlementLease) : null,
      adminOfflineFreeUserId:
        typeof parsed?.adminOfflineFreeUserId === 'string' && parsed.adminOfflineFreeUserId
          ? parsed.adminOfflineFreeUserId
          : null
    };
  } catch {
    return { mode: defaultMode, maxSeenMs: 0, lease: null, adminOfflineFreeUserId: null };
  }
}

function writeLocalEntitlementCache(next: LocalEntitlementCache): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(CLIENT_ENTITLEMENT_CACHE_KEY, JSON.stringify(next));
  } catch {
    /* ignore storage quota errors */
  }
}

function isLocalLeaseTemporallyValid(
  lease: OfflineEntitlementLease | null,
  maxSeenMs: number,
  nowMs = Date.now()
): lease is OfflineEntitlementLease {
  if (!lease || lease.v !== 1 || lease.alg !== 'Ed25519' || !lease.signature || !lease.payload) return false;
  const p = lease.payload;
  if (!p.userId || (p.tier !== 'pro' && p.tier !== 'founding') || !p.limits) return false;
  if (maxSeenMs > 0 && nowMs + CLOCK_SKEW_TOLERANCE_MS < maxSeenMs) return false;
  const issuedMs = Date.parse(p.issuedAt);
  const leaseExpMs = Date.parse(p.leaseExpiresAt);
  if (!Number.isFinite(issuedMs) || !Number.isFinite(leaseExpMs)) return false;
  if (issuedMs > nowMs + CLOCK_SKEW_TOLERANCE_MS || leaseExpMs <= nowMs) return false;
  if (p.membershipExpiresAt) {
    const memberExpMs = Date.parse(p.membershipExpiresAt);
    if (!Number.isFinite(memberExpMs) || memberExpMs <= nowMs) return false;
  }
  return true;
}

async function readOfflineEntitlementState(nowMs = Date.now()): Promise<DesktopOfflineEntitlementState> {
  const bridge = typeof window !== 'undefined' ? window.metroDesktop : undefined;
  if (bridge && typeof bridge.getOfflineEntitlementState === 'function') {
    try {
      const desktopState = await bridge.getOfflineEntitlementState();
      if (desktopState && typeof desktopState === 'object') {
        return {
          mode: normalizeMembershipMode(desktopState.mode, getDefaultMembershipMode()),
          lease: desktopState.lease || null,
          leaseStatus: desktopState.leaseStatus || 'none',
          maxSeenMs: Number(desktopState.maxSeenMs) || 0,
          adminOfflineFreeUserId: desktopState.adminOfflineFreeUserId || null
        };
      }
    } catch {
      /* fallback to local cache */
    }
  }
  const local = readLocalEntitlementCache();
  const rolledBack = local.maxSeenMs > 0 && nowMs + CLOCK_SKEW_TOLERANCE_MS < local.maxSeenMs;
  if (!rolledBack && nowMs > local.maxSeenMs + 60_000) {
    writeLocalEntitlementCache({ ...local, maxSeenMs: nowMs });
  }
  const validLease = isLocalLeaseTemporallyValid(local.lease, local.maxSeenMs, nowMs) ? local.lease : null;
  return {
    mode: local.mode,
    lease: validLease,
    leaseStatus: validLease ? 'valid' : rolledBack ? 'clock_rollback' : local.lease ? 'expired' : 'none',
    maxSeenMs: Math.max(local.maxSeenMs, rolledBack ? local.maxSeenMs : nowMs),
    adminOfflineFreeUserId: local.adminOfflineFreeUserId
  };
}

async function syncOfflineEntitlementState(
  patch: {
    mode?: MembershipMode;
    lease?: OfflineEntitlementLease | null;
    clearLease?: boolean;
    adminOfflineFreeUserId?: string | null;
  },
  nowMs = Date.now()
): Promise<void> {
  const prev = readLocalEntitlementCache();
  const next: LocalEntitlementCache = {
    mode: patch.mode ? normalizeMembershipMode(patch.mode, prev.mode) : prev.mode,
    maxSeenMs: Math.max(prev.maxSeenMs, nowMs),
    lease: patch.clearLease ? null : patch.lease !== undefined ? patch.lease : prev.lease,
    adminOfflineFreeUserId: patch.clearLease
      ? null
      : patch.adminOfflineFreeUserId !== undefined
        ? patch.adminOfflineFreeUserId
        : prev.adminOfflineFreeUserId
  };
  writeLocalEntitlementCache(next);

  const bridge = typeof window !== 'undefined' ? window.metroDesktop : undefined;
  if (bridge && typeof bridge.syncOfflineEntitlementState === 'function') {
    try {
      await bridge.syncOfflineEntitlementState(patch);
    } catch {
      /* ignore transient IPC failure */
    }
  }
}

export async function syncClientEntitlementFromSnapshot(
  snap: MembershipSnapshot,
  userId?: string | null
): Promise<void> {
  const effectiveUserId = userId || snap.offlineLease?.payload?.userId || null;
  const hasValidLease = Boolean(snap.offlineLease);
  const adminOfflineFreeUserId =
    !hasValidLease && snap.isAdmin && snap.enforced && snap.effectiveTier === 'free' && effectiveUserId
      ? String(effectiveUserId)
      : null;
  await syncOfflineEntitlementState({
    mode: snap.mode,
    lease: snap.offlineLease || null,
    clearLease: !hasValidLease && !adminOfflineFreeUserId,
    adminOfflineFreeUserId
  });
}

export async function clearClientOfflineLease(): Promise<void> {
  const prev = readLocalEntitlementCache();
  writeLocalEntitlementCache({
    mode: prev.mode,
    maxSeenMs: Math.max(prev.maxSeenMs, Date.now()),
    lease: null,
    adminOfflineFreeUserId: null
  });
  const bridge = typeof window !== 'undefined' ? window.metroDesktop : undefined;
  if (bridge && typeof bridge.clearOfflineEntitlementLease === 'function') {
    try {
      await bridge.clearOfflineEntitlementLease();
    } catch {
      /* ignore transient IPC failure */
    }
  }
}

/**
 * 统一解析当前端（Web / 桌面端）的有效会员快照：
 * - 管理员内测模式（admin_only）下，未登录与普通用户默认不受限制；管理员可完整测试含离线凭证在内的全链路；
 * - 正式开启收费（live）后，未登录或离线 Free 用户默认按 Free 档执行，避免退登/断网绕过限制；
 * - 付费 Pro / Founding 用户在桌面端登录一次后获得 Ed25519 签名的 14/30 天离线凭证，断网期间照常离线使用全功能，联网自动静默续期。
 */
export async function resolveClientMembership(options: {
  userId?: string | null;
  nowMs?: number;
} = {}): Promise<MembershipSnapshot> {
  const nowMs = options.nowMs ?? Date.now();
  const userId = options.userId ? String(options.userId) : null;
  const token = getStoredToken();

  if (userId && token) {
    try {
      const snap = await membershipRequest<MembershipSnapshot>('/api/membership/me', { method: 'GET' });
      await syncClientEntitlementFromSnapshot(snap, userId);
      return snap;
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        await clearClientOfflineLease();
      } else {
        const offline = await readOfflineEntitlementState(nowMs);
        if (offline.lease && String(offline.lease.payload?.userId) === userId) {
          return createOfflineLeaseMembership(offline.lease);
        }
        if (offline.mode === 'live') {
          return createFreeEnforcedMembership(null, { mode: 'live', offlineActive: true });
        }
        if (offline.mode === 'admin_only' && offline.adminOfflineFreeUserId === userId) {
          return createFreeEnforcedMembership(null, { mode: 'admin_only', isAdmin: true, offlineActive: true });
        }
        return DEFAULT_UNRESTRICTED_MEMBERSHIP;
      }
    }
  }

  // 未登录（或凭证失效）：若在线拉到注册策略则更新最新模式；
  // 仅当明确登出 / 401 时由调用方清空离线凭证，这样 14/30 天桌面离线凭证不会因 7 天免登会话空闲过期而被误删。
  const policy = await fetchRegistrationPolicy();
  if (policy?.membershipMode) {
    await syncOfflineEntitlementState({ mode: policy.membershipMode }, nowMs);
  }
  const persisted = await readOfflineEntitlementState(nowMs);
  const resolvedMode = policy?.membershipMode || persisted.mode;
  // 桌面端处于离线状态且主进程 DPAPI 持有未过期的有效签名离线凭证（且未被显式登出清理）时，继续平滑放行离线权益
  const isDesktop = typeof window !== 'undefined' && Boolean(window.metroDesktop?.getOfflineEntitlementState);
  if (isDesktop && !policy && persisted.lease) {
    return createOfflineLeaseMembership(persisted.lease, null);
  }
  if (resolvedMode === 'live') {
    return createFreeEnforcedMembership(policy, { mode: 'live', offlineActive: !policy });
  }
  return DEFAULT_UNRESTRICTED_MEMBERSHIP;
}

export async function fetchMyMembership(userId?: string | null): Promise<MembershipSnapshot> {
  return resolveClientMembership({ userId });
}

export async function setAdminMembershipOverride(
  patch: MembershipTier | null | { tier?: MembershipTier | null; phase?: LaunchPhase | null },
  userId?: string | null
): Promise<MembershipSnapshot> {
  const body =
    patch && typeof patch === 'object' ? patch : { tier: patch };
  const snap = await membershipRequest<MembershipSnapshot>('/api/membership/admin-override', {
    method: 'PUT',
    body: JSON.stringify(body)
  });
  await syncClientEntitlementFromSnapshot(snap, userId);
  return snap;
}

export async function previewInviteCode(code: string): Promise<InvitePreviewResult> {
  return membershipRequest<InvitePreviewResult>(
    `/api/invites/preview?code=${encodeURIComponent(code.trim())}`,
    { method: 'GET' }
  );
}

export async function redeemInviteCode(
  code: string,
  userId?: string | null
): Promise<{
  ok: boolean;
  redemption: { code: string; grantedTier: string; grantedDays: number | null; description: string };
  membership: MembershipSnapshot;
}> {
  const res = await membershipRequest<{
    ok: boolean;
    redemption: { code: string; grantedTier: string; grantedDays: number | null; description: string };
    membership: MembershipSnapshot;
  }>('/api/invites/redeem', {
    method: 'POST',
    body: JSON.stringify({ code: code.trim() })
  });
  if (res?.membership) {
    await syncClientEntitlementFromSnapshot(res.membership, userId);
  }
  return res;
}

export async function listAdminInvites(): Promise<{ codes: InviteCodeRecord[] }> {
  return membershipRequest('/api/admin/invites', { method: 'GET' });
}

export async function generateAdminInvites(payload: {
  kind: InviteCodeKind;
  grantTier: 'pro' | 'founding';
  grantDays?: number;
  maxUses?: number;
  count?: number;
  batchTag?: string;
  customCode?: string;
  expiresInDays?: number;
}): Promise<{ ok: boolean; created: InviteCodeRecord[]; codes: InviteCodeRecord[] }> {
  return membershipRequest('/api/admin/invites/generate', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export async function toggleAdminInvite(
  code: string,
  disabled: boolean
): Promise<{ ok: boolean; code: InviteCodeRecord }> {
  return membershipRequest(`/api/admin/invites/${encodeURIComponent(code)}/toggle`, {
    method: 'POST',
    body: JSON.stringify({ disabled })
  });
}

export async function simulateAdminInvite(
  code: string,
  scenario?: AdminInviteSimulationScenario
): Promise<{ ok: boolean; simulation: AdminInviteSimulationResult }> {
  return membershipRequest('/api/admin/invites/simulate', {
    method: 'POST',
    body: JSON.stringify({ code: code.trim(), scenario })
  });
}

/**
 * 为免费版 PNG 导出叠加低调右下角品牌角标（Pro / Founding / 未开启会员拦截时不调用）。
 */
export async function applyPngCornerWatermark(dataUrl: string, isDark: boolean): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0);
        const pad = Math.max(14, Math.round(Math.min(img.width, img.height) * 0.018));
        const fontSize = Math.max(13, Math.min(26, Math.round(img.width * 0.013)));
        const label = 'TransitCanvas · 轨道工坊';
        ctx.save();
        ctx.font = `600 ${fontSize}px "HarmonyOS Sans SC","PingFang SC","Microsoft YaHei",sans-serif`;
        const textW = ctx.measureText(label).width;
        const pillH = Math.round(fontSize * 1.9);
        const pillW = Math.round(textW + fontSize * 1.4);
        const x = img.width - pad - pillW;
        const y = img.height - pad - pillH;
        ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.72)' : 'rgba(255, 255, 255, 0.84)';
        ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.35)' : 'rgba(15, 23, 42, 0.14)';
        ctx.lineWidth = Math.max(1, fontSize * 0.08);
        const r = Math.round(pillH / 2);
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + pillW - r, y);
        ctx.quadraticCurveTo(x + pillW, y, x + pillW, y + r);
        ctx.lineTo(x + pillW, y + pillH - r);
        ctx.quadraticCurveTo(x + pillW, y + pillH, x + pillW - r, y + pillH);
        ctx.lineTo(x + r, y + pillH);
        ctx.quadraticCurveTo(x, y + pillH, x, y + pillH - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = isDark ? 'rgba(241, 245, 249, 0.88)' : 'rgba(15, 23, 42, 0.78)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x + pillW / 2, y + pillH / 2 + 0.5);
        ctx.restore();
        resolve(canvas.toDataURL('image/png', 1));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}
