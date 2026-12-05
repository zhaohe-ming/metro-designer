import { ApiError } from '../api';
import { getStoredToken } from './authSession';
import { androidVersion, isAndroidClient } from './androidClient';
import { desktopVersion, hasDesktopBridge, isDesktopClient } from './desktopClient';

const API_BASE_URL = (process.env.REACT_APP_API_BASE_URL || '').replace(/\/$/, '');

export type FeedbackCategory = 'bug' | 'feature' | 'experience' | 'other';
export type FeedbackStatus = 'open' | 'in_progress' | 'resolved' | 'adopted' | 'closed';

/**
 * 前端预览、请求载荷、后端白名单及隐私说明共享同一份 6 项基础环境诊断字段清单。
 */
export const FEEDBACK_DIAGNOSTIC_KEYS = [
  'platform',
  'appVersion',
  'locale',
  'viewport',
  'workspaceMode',
  'baseMapMode'
] as const;

export type FeedbackDiagnosticKey = (typeof FEEDBACK_DIAGNOSTIC_KEYS)[number];
export type FeedbackDiagnostics = Partial<Record<FeedbackDiagnosticKey, string>>;

export interface FeedbackItem {
  id: string;
  userId: string | null;
  username: string;
  category: FeedbackCategory;
  title: string;
  description: string;
  hasScreenshot: boolean;
  diagnostics: FeedbackDiagnostics;
  status: FeedbackStatus;
  adminReply: string;
  adminRepliedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface FeedbackStatusCounts {
  total: number;
  open: number;
  inProgress: number;
  resolved: number;
  adopted: number;
  closed: number;
  pending: number;
}

export interface PaginatedFeedbackResponse {
  items: FeedbackItem[];
  total: number;
  hasMore: boolean;
  nextOffset: number | null;
}

export interface PaginatedAdminFeedbackResponse extends PaginatedFeedbackResponse {
  counts: FeedbackStatusCounts;
}

export function buildFeedbackDiagnostics(params: {
  language: 'zh-CN' | 'en-US';
  workspaceMode?: 'studio' | 'pro';
  baseMapMode?: string;
}): FeedbackDiagnostics {
  const platform = isAndroidClient
    ? 'android'
    : (isDesktopClient || hasDesktopBridge())
      ? 'windows'
      : (typeof window !== 'undefined' && window.innerWidth <= 768 ? 'web_mobile' : 'web_desktop');

  const appVersion = androidVersion
    ? `android-v${androidVersion}`
    : desktopVersion
      ? `windows-v${desktopVersion}`
      : 'web';

  const viewport =
    typeof window !== 'undefined'
      ? `${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio || 1}x`
      : '';

  const out: FeedbackDiagnostics = {
    platform,
    appVersion,
    locale: params.language,
    workspaceMode: params.workspaceMode || 'studio',
    baseMapMode: params.baseMapMode || 'plain'
  };
  if (viewport) out.viewport = viewport;
  return out;
}

async function requestJson<T>(
  path: string,
  init: RequestInit = {},
  opts: { omitAuth?: boolean } = {}
): Promise<T> {
  const token = opts.omitAuth ? null : getStoredToken();
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined)
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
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
  return body as T;
}

export async function submitUserFeedback(payload: {
  category: FeedbackCategory;
  title: string;
  description: string;
  screenshotDataUrl?: string;
  includeDiagnostics: boolean;
  diagnostics?: FeedbackDiagnostics;
  asGuest?: boolean;
}): Promise<FeedbackItem> {
  const { asGuest, ...body } = payload;
  const res = await requestJson<{ feedback: FeedbackItem }>(
    '/api/feedback',
    {
      method: 'POST',
      body: JSON.stringify(body)
    },
    { omitAuth: Boolean(asGuest) }
  );
  return res.feedback;
}

export async function fetchMyFeedback(params: {
  limit?: number;
  offset?: number;
} = {}): Promise<PaginatedFeedbackResponse> {
  const qs = new URLSearchParams();
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.offset) qs.set('offset', String(params.offset));
  const query = qs.toString() ? `?${qs.toString()}` : '';
  const res = await requestJson<PaginatedFeedbackResponse>(`/api/feedback/mine${query}`, { method: 'GET' });
  return {
    items: Array.isArray(res.items) ? res.items : [],
    total: Number(res.total || 0),
    hasMore: Boolean(res.hasMore),
    nextOffset: typeof res.nextOffset === 'number' ? res.nextOffset : null
  };
}

export async function fetchMyFeedbackScreenshot(id: string): Promise<string> {
  const res = await requestJson<{ screenshotDataUrl: string }>(
    `/api/feedback/${encodeURIComponent(id)}/screenshot`,
    { method: 'GET' }
  );
  return res.screenshotDataUrl || '';
}

export async function fetchAdminFeedback(params: {
  status?: 'all' | FeedbackStatus;
  category?: 'all' | FeedbackCategory;
  limit?: number;
  offset?: number;
} = {}): Promise<PaginatedAdminFeedbackResponse> {
  const qs = new URLSearchParams();
  if (params.status && params.status !== 'all') qs.set('status', params.status);
  if (params.category && params.category !== 'all') qs.set('category', params.category);
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.offset) qs.set('offset', String(params.offset));
  const query = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson<PaginatedAdminFeedbackResponse>(`/api/admin/feedback${query}`, { method: 'GET' });
}

export async function fetchAdminFeedbackScreenshot(id: string): Promise<string> {
  const res = await requestJson<{ screenshotDataUrl: string }>(
    `/api/admin/feedback/${encodeURIComponent(id)}/screenshot`,
    { method: 'GET' }
  );
  return res.screenshotDataUrl || '';
}

export async function updateAdminFeedback(
  id: string,
  patch: { status?: FeedbackStatus; adminReply?: string }
): Promise<FeedbackItem> {
  const res = await requestJson<{ feedback: FeedbackItem }>(`/api/admin/feedback/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch)
  });
  return res.feedback;
}

export async function deleteAdminFeedback(id: string): Promise<void> {
  await requestJson<{ ok: boolean }>(`/api/admin/feedback/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
}
