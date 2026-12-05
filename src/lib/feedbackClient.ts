import { ApiError } from '../api';
import { getStoredToken } from './authSession';
import { androidVersion, isAndroidClient } from './androidClient';
import { desktopVersion, hasDesktopBridge, isDesktopClient } from './desktopClient';

const API_BASE_URL = (process.env.REACT_APP_API_BASE_URL || '').replace(/\/$/, '');

export type FeedbackCategory = 'bug' | 'feature' | 'experience' | 'other';
export type FeedbackStatus = 'open' | 'in_progress' | 'resolved' | 'adopted' | 'closed';

export interface FeedbackDiagnostics {
  platform?: string;
  appVersion?: string;
  locale?: string;
  viewport?: string;
  workspaceMode?: string;
  baseMapMode?: string;
  pagePath?: string;
  userAgent?: string;
}

export interface FeedbackItem {
  id: string;
  userId: string | null;
  username: string;
  contactEmail: string;
  category: FeedbackCategory;
  title: string;
  description: string;
  screenshotDataUrl: string;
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

  const pagePath = typeof window !== 'undefined' ? window.location.pathname : '/';
  const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 180) : '';

  return {
    platform,
    appVersion,
    locale: params.language,
    viewport,
    workspaceMode: params.workspaceMode || 'studio',
    baseMapMode: params.baseMapMode || 'plain',
    pagePath,
    userAgent
  };
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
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
  contactEmail?: string;
  screenshotDataUrl?: string;
  includeDiagnostics: boolean;
  diagnostics?: FeedbackDiagnostics;
}): Promise<FeedbackItem> {
  const res = await requestJson<{ feedback: FeedbackItem }>('/api/feedback', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
  return res.feedback;
}

export async function fetchMyFeedback(): Promise<FeedbackItem[]> {
  const res = await requestJson<{ items: FeedbackItem[] }>('/api/feedback/mine', {
    method: 'GET'
  });
  return Array.isArray(res.items) ? res.items : [];
}

export async function fetchAdminFeedback(params: {
  status?: 'all' | FeedbackStatus;
  category?: 'all' | FeedbackCategory;
} = {}): Promise<{ items: FeedbackItem[]; counts: FeedbackStatusCounts }> {
  const qs = new URLSearchParams();
  if (params.status && params.status !== 'all') qs.set('status', params.status);
  if (params.category && params.category !== 'all') qs.set('category', params.category);
  const query = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson<{ items: FeedbackItem[]; counts: FeedbackStatusCounts }>(`/api/admin/feedback${query}`, {
    method: 'GET'
  });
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
