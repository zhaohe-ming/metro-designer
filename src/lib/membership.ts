import { ApiError } from '../api';
import { getStoredToken } from './authSession';

const API_BASE_URL = (process.env.REACT_APP_API_BASE_URL || '').replace(/\/$/, '');

export type MembershipMode = 'off' | 'admin_only' | 'live';
export type MembershipTier = 'free' | 'pro' | 'founding';
export type InviteCodeKind = 'single' | 'campaign' | 'referral' | 'edu';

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
  uiVisible: boolean;
  enforced: boolean;
  isAdmin: boolean;
  effectiveTier: MembershipTier;
  realTier: MembershipTier;
  source: string;
  expiresAt: string | null;
  foundingNumber: number | null;
  adminOverrideTier: MembershipTier | null;
  limits: MembershipLimits;
  usage: MembershipUsage | null;
  myReferralCode: InviteCodeRecord | null;
  redeemedCodes: InviteRedemptionRecord[];
}

export const DEFAULT_UNRESTRICTED_MEMBERSHIP: MembershipSnapshot = {
  mode: 'admin_only',
  uiVisible: false,
  enforced: false,
  isAdmin: false,
  effectiveTier: 'free',
  realTier: 'free',
  source: 'default',
  expiresAt: null,
  foundingNumber: null,
  adminOverrideTier: null,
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
  redeemedCodes: []
};

export function getTierDisplayMeta(
  tier: MembershipTier,
  isEn = false
): { label: string; shortLabel: string; accent: string; toneClass: string } {
  if (tier === 'founding') {
    return {
      label: isEn ? 'Founding Lifetime' : 'Founding 终身买断',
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

export async function fetchMyMembership(): Promise<MembershipSnapshot> {
  const token = getStoredToken();
  if (!token) return DEFAULT_UNRESTRICTED_MEMBERSHIP;
  try {
    return await membershipRequest<MembershipSnapshot>('/api/membership/me', { method: 'GET' });
  } catch {
    return DEFAULT_UNRESTRICTED_MEMBERSHIP;
  }
}

export async function setAdminMembershipOverride(
  tier: MembershipTier | null
): Promise<MembershipSnapshot> {
  return membershipRequest<MembershipSnapshot>('/api/membership/admin-override', {
    method: 'PUT',
    body: JSON.stringify({ tier })
  });
}

export async function previewInviteCode(code: string): Promise<InvitePreviewResult> {
  return membershipRequest<InvitePreviewResult>(
    `/api/invites/preview?code=${encodeURIComponent(code.trim())}`,
    { method: 'GET' }
  );
}

export async function redeemInviteCode(
  code: string
): Promise<{
  ok: boolean;
  redemption: { code: string; grantedTier: string; grantedDays: number | null; description: string };
  membership: MembershipSnapshot;
}> {
  return membershipRequest('/api/invites/redeem', {
    method: 'POST',
    body: JSON.stringify({ code: code.trim() })
  });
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
