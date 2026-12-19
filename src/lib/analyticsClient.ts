import { ApiError } from '../api';
import { getStoredToken } from './authSession';
import { isAndroidClient } from './androidClient';
import { hasDesktopBridge, isDesktopClient } from './desktopClient';

const API_BASE_URL = (process.env.REACT_APP_API_BASE_URL || '').replace(/\/$/, '');

export type AnalyticsEventKey =
  | 'export_video'
  | 'export_png'
  | 'export_svg'
  | 'export_signage'
  | 'export_metro'
  | 'import_metro'
  | 'app_launch'
  | 'app_session'
  | 'app_locale'
  | 'pro_ops_open'
  | 'paywall_hit'
  | 'ai_byok_use';

export type AdminStatsRangeDays = 7 | 30 | 90;

export interface AdminStatsInviteKindRow {
  kind: string;
  codes: number;
  maxUses: number;
  usedCount: number;
  redemptions: number;
}

export interface AdminStatsInviteBatchRow {
  batchTag: string;
  kind: string;
  codes: number;
  maxUses: number;
  usedCount: number;
}

export interface AdminStatsTrendPoint {
  date: string;
  newUsers: number;
  activeUsers: number | null;
  returningUsers?: number | null;
  newMaps: number;
  exportVideo: number;
  exportPng: number;
  exportSvg: number;
  aiOfficial: number | null;
  aiByok: number;
  paywallHits: number;
}

export interface AdminStatsRecentUser {
  id: string;
  username: string;
  maskedEmail: string;
  emailVerified: boolean;
  tier: 'free' | 'pro' | 'pro_expired' | 'founding';
  foundingNumber: number | null;
  mapCount: number;
  registerSource?: string;
  registerSourceDetail?: string;
  activeDays?: number;
  returned?: boolean;
  createdAt: string | null;
  lastActiveAt: string | null;
}

export interface AdminStatsAcquisitionChannelRow {
  channel: string;
  users: number;
  verified: number;
  withMaps: number;
  returned: number;
}

export interface AdminStatsAcquisitionDetailRow {
  channel: string;
  detail: string;
  users: number;
}

export interface AdminStatsAcquisitionBucket {
  totalUsers: number;
  trackedUsers: number;
  channels: AdminStatsAcquisitionChannelRow[];
  topDetails: AdminStatsAcquisitionDetailRow[];
  landings: {
    '/': number;
    '/gallery': number;
    '/works': number;
    '/other': number;
  };
  platforms: {
    web_desktop: number;
    web_mobile: number;
    windows: number;
    android: number;
  };
}

export interface AdminStatsRetentionCohortRow {
  key: string;
  label: string;
  horizon: number;
  eligible: number;
  returned: number;
  rate: number | null;
}

export interface AdminStatsRetention {
  historyStartDate: string | null;
  returningUsersTotal: number;
  matureUsersTotal: number;
  returningRate: number;
  todayReturningUsers: number;
  todayNewActiveUsers: number;
  returning7d: number;
  returning30d: number;
  stickinessRate: number;
  wauMauRate: number;
  avgActiveDaysRange: number;
  activeUsersRange: number;
  frequencyBuckets: {
    days1: number;
    days2: number;
    days3to5: number;
    days6Plus: number;
  };
  cohorts: AdminStatsRetentionCohortRow[];
}

export interface AdminStatsOverview {
  generatedAt: string;
  rangeDays: AdminStatsRangeDays;
  storageMode: 'postgres' | 'json';
  activeHistoryStartDate?: string | null;
  aiHistoryStartDate?: string | null;
  users: {
    total: number;
    verified: number;
    unverified: number;
    verifiedRate: number;
    newToday: number;
    new7d: number;
    new30d: number;
    dau: number;
    wau: number;
    mau: number;
    usersWithMaps: number;
    usersWithProOps: number;
  };
  membership: {
    mode: string;
    inviteGateMode: string;
    phase: string;
    earlyBirdActive: boolean;
    earlyBirdEndAt: string | null;
    tiers: {
      free: number;
      proActive: number;
      proExpired: number;
      founding: number;
    };
    proExpiring7d: number;
    foundingSlotsUsed: number;
    invites: {
      totalCodes: number;
      activeCodes: number;
      totalRedemptions: number;
      byKind: AdminStatsInviteKindRow[];
      topBatches: AdminStatsInviteBatchRow[];
    };
  };
  content: {
    totalMaps: number;
    mapsUpdated7d: number;
    mapsUpdated30d: number;
    avgMapsPerCreator: number;
    totalLines: number;
    totalStations: number;
    totalSections: number;
    proOpsMaps: number;
    baseMaps: {
      plain: number;
      lightCity: number;
      amap: number;
    };
  };
  gallery: {
    publicWorks: number;
    userPublicWorks: number;
    officialExamples: number;
    pendingReview: number;
    returnedWorks: number;
    hiddenWorks: number;
    totalLikes: number;
    totalSaves: number;
    totalForks: number;
    unresolvedReports: number;
    totalReports: number;
  };
  feedback?: {
    total: number;
    open: number;
    inProgress: number;
    pending: number;
  };
  aiAndSecurity: {
    todayEdit: number;
    todayTranslate: number;
    last7dEdit: number;
    last7dTranslate: number;
    last30dEdit: number;
    last30dTranslate: number;
    byokEditTotal: number;
    byokTranslateTotal: number;
    byokEditRange: number;
    byokTranslateRange: number;
    activeBans: number;
    violations24h: number;
  };
  exports: {
    total: {
      video: number;
      png: number;
      svg: number;
      signage: number;
      metroExport: number;
      metroImport: number;
    };
    range: {
      video: number;
      png: number;
      svg: number;
      signage: number;
      metroExport: number;
      metroImport: number;
    };
    today: {
      video: number;
      png: number;
      svg: number;
      signage: number;
    };
    videoBreakdown: {
      mp4_1080p: number;
      mp4_720p: number;
      webm_1080p: number;
      webm_720p: number;
      other: number;
    };
  };
  engagement: {
    platforms: {
      web_desktop: number;
      web_mobile: number;
      windows: number;
      android: number;
    };
    sessions: {
      signed_in: number;
      guest: number;
    };
    locales: {
      'zh-CN': number;
      'en-US': number;
    };
    proOpsOpensRange: number;
    paywallHits: Array<{ reason: string; count: number }>;
  };
  acquisition?: {
    sourceHistoryStartDate: string | null;
    all: AdminStatsAcquisitionBucket;
    range: AdminStatsAcquisitionBucket;
  };
  retention?: AdminStatsRetention;
  funnel: Array<{ key: string; label: string; count: number }>;
  trends: AdminStatsTrendPoint[];
  recentUsers: AdminStatsRecentUser[];
}

export function detectClientPlatform(): 'windows' | 'android' | 'web_mobile' | 'web_desktop' {
  if (isAndroidClient) return 'android';
  if (isDesktopClient || hasDesktopBridge()) return 'windows';
  if (typeof window !== 'undefined' && window.innerWidth <= 768) return 'web_mobile';
  return 'web_desktop';
}

export function inferPaywallReason(reason?: string | null): string {
  const s = String(reason || '').toLowerCase();
  if (!s) return 'other';
  if (s.includes('导视图') || s.includes('signage')) return 'signage_svg';
  if (s.includes('svg')) return 'svg_export';
  if (s.includes('1080') || s.includes('60fps') || s.includes('视频') || s.includes('video') || s.includes('水印')) return 'video_hd';
  if (s.includes('云端存档') || s.includes('cloud map') || s.includes('50 张')) return 'cloud_maps';
  if (s.includes('客流') || s.includes('ridership')) return 'ridership';
  if (s.includes('交路') || s.includes('快慢车') || s.includes('pro ops') || s.includes('pattern')) return 'pro_ops';
  if (s.includes('ai') || s.includes('额度')) return 'ai_quota';
  if (s.includes('广场') || s.includes('gallery')) return 'gallery_limit';
  return 'other';
}

function canSendAnalytics(): boolean {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return false;
  if (process.env.NODE_ENV === 'test') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return true;
}

export function trackEvents(events: Array<{ event: AnalyticsEventKey; dim?: string }>): void {
  if (!canSendAnalytics() || events.length === 0) return;
  try {
    void fetch(`${API_BASE_URL}/api/analytics/event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: events.slice(0, 8) }),
      keepalive: true
    }).catch(() => {});
  } catch {
    /* 埋点永不阻断主流程 */
  }
}

export function trackEvent(event: AnalyticsEventKey, dim?: string): void {
  trackEvents([{ event, dim }]);
}

export async function fetchAdminStats(days: AdminStatsRangeDays = 30): Promise<AdminStatsOverview> {
  const token = getStoredToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API_BASE_URL}/api/admin/stats?days=${days}`, {
    method: 'GET',
    headers,
    cache: 'no-store'
  });
  let body: any = {};
  try {
    body = await res.json();
  } catch {
    body = {};
  }
  if (!res.ok) {
    throw new ApiError(body?.message || `请求失败（${res.status}）`, res.status, body?.code, body);
  }
  return body as AdminStatsOverview;
}
