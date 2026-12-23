import { Line, MapSettings, Section, Station } from './types';
import type { ProOpsDocument } from './pro-ops/types';
import {
  clearAuthSession,
  getStoredToken,
  setStoredToken,
  touchAuthActivity
} from './lib/authSession';
import { getActiveCustomAiHeaders } from './lib/aiCustomConfig';

export {
  AUTH_IDLE_TTL_MS,
  TOKEN_KEY,
  bootstrapAuthSession,
  clearAuthSession,
  saveAuthSession,
  touchAuthActivity,
  touchAuthSessionUser
} from './lib/authSession';

const API_BASE_URL = (process.env.REACT_APP_API_BASE_URL || '').replace(/\/$/, '');

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: Record<string, any>;

  constructor(message: string, status: number, code?: string, data?: Record<string, any>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
    Object.setPrototypeOf(this, ApiError.prototype);
  }
}

export interface AIStatusInfo {
  officialAvailable: boolean;
  defaultModel: string;
  editDailyLimit: number;
  editRemaining: number;
  translateDailyLimit: number;
  translateRemaining: number;
}

export interface UserDto {
  id: string;
  // 老账号会带 phone（升级前），新账号 phone 为空。
  phone: string;
  // 新主标识符：邮箱。注册即必填，登录前必须验证。
  email: string;
  emailVerified: boolean;
  username: string;
  avatar?: string;
}

export interface MapSummary {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  revision?: number;
  // 列表里展示用，老服务端可能不带这些字段，前端按 0 兜底
  lineCount?: number;
  stationCount?: number;
  sectionCount?: number;
}

export interface FullMap extends MapSummary {
  userId: string;
  lines: Line[];
  stations: Station[];
  sections: Section[];
  mapSettings?: MapSettings;
}

// 登录返回三种状态：
//  - ok                正常登录，给主 JWT 和完整 user
//  - verify_required   邮箱未验证，前端要引导用户去邮箱；带 pollKey 给跨设备轮询用
//  - upgrade_required  legacy 手机号账号，必须先绑邮箱并验证；upgradeToken 只能调 upgrade-email
export type LoginResult =
  | { status: 'ok'; token: string; user: UserDto }
  | { status: 'verify_required'; email: string; pollKey: string }
  | { status: 'upgrade_required'; upgradeToken: string; hint?: string };

// 注册 / 升级邮箱 / 重发都返回 verify_sent；其中只有"刚提交"那次会带 pollKey
export type RegisterResult = { status: 'verify_sent'; email: string; pollKey: string };
export type VerifySentResult = { status: 'verify_sent'; email: string; pollKey?: string };
export type ResetSentResult = { status: 'reset_sent'; email: string };

export interface InviteRedemptionOutcome {
  status: 'none' | 'redeemed' | 'failed';
  code?: string;
  grantedTier?: string;
  grantedDays?: number | null;
  newExpiresAt?: string | null;
  description?: string;
  message?: string;
}

// 跨设备等待验证的轮询响应。一旦后端见到 user.email_verified === true，
// 就消费 pollKey 并连同主 JWT 一起回来；前端拿到 ok 后停止轮询当登录处理。
export type CheckPendingResult =
  | { status: 'pending' }
  | { status: 'expired' }
  | { status: 'ok'; token: string; user: UserDto; inviteRedemption?: InviteRedemptionOutcome };

// AI 自然语言编辑返回的操作类型。后端用 DeepSeek tool calls 翻译用户意图，
// 已经过 id / 颜色 / 长度校验，前端直接 apply 即可。
export type BranchDirection =
  | 'east_west'
  | 'north_south'
  | 'nw_se'
  | 'sw_ne'
  | 'east'
  | 'west'
  | 'north'
  | 'south';

export type AIOperation =
  | {
      type: 'create_new_line_with_stations';
      name: string;
      color: string;
      stationNames: string[];
      direction?: 'east_west' | 'north_south' | 'nw_se' | 'sw_ne';
      targetCenter?: { x: number; y: number };
    }
  | {
      type: 'create_loop_line';
      name: string;
      color: string;
      stationNames: string[];
      radius?: number;
      centerX?: number;
      centerY?: number;
    }
  | { type: 'close_line_loop'; lineId: string }
  | {
      type: 'create_branch_line';
      lineId: string;
      branchFromStationId: string;
      newStationNames: string[];
      direction?: BranchDirection;
    }
  | {
      type: 'batch_rename_stations';
      renames: Array<{ stationId: string; name: string }>;
    }
  | {
      type: 'merge_stations';
      sourceStationId: string;
      targetStationId: string;
    }
  | {
      type: 'configure_map';
      canvasTheme?: 'light' | 'dark';
      cityStyle?: 'standard' | 'beijing' | 'shanghai' | 'mtr' | 'tokyo' | 'london';
      cornerRadius?: number;
      hideWaypoints?: boolean;
      lightCityArchetype?:
        | 'shanghai_wide'
        | 'london'
        | 'tokyo'
        | 'paris'
        | 'newyork'
        | 'shanghai'
        | 'river'
        | 'confluence'
        | 'bay'
        | 'ring'
        | 'delta'
        | 'lake'
        | 'shuffle';
    }
  | { type: 'create_line'; name: string; color: string; stationIds: string[] }
  | {
      type: 'create_line_via_extension';
      name: string;
      color: string;
      anchorStationId: string;
      newStationNames: string[];
      directionAwayFromStationId?: string;
    }
  | { type: 'recolor_line'; lineId: string; color: string }
  | { type: 'rename_line'; lineId: string; name: string }
  | { type: 'delete_line'; lineId: string }
  | { type: 'attach_station_to_line'; lineId: string; stationId: string; position: 'start' | 'end' }
  | { type: 'create_station_between'; lineId: string; afterStationId: string; beforeStationId: string; names: string[] }
  | { type: 'create_station_at_line_end'; lineId: string; position: 'start' | 'end'; names: string[] }
  | { type: 'rename_station'; stationId: string; name: string }
  | { type: 'delete_station'; stationId: string };

export interface AIMapStatePayload {
  lines: Array<{
    id: string;
    name: string;
    color: string;
    stationIds: string[];
    isLoop?: boolean;
    hasBranch?: boolean;
  }>;
  stations: Array<{
    id: string;
    name: string;
    x?: number;
    y?: number;
    isDefaultName?: boolean;
    isTransfer?: boolean;
  }>;
  spatialContext?: {
    baseMapMode: 'plain' | 'light-city' | 'amap';
    bounds?: { minX: number; minY: number; maxX: number; maxY: number; centerX: number; centerY: number };
    defaultNamedStationCount?: number;
    lightCitySummary?: string;
  };
}

export function getToken() {
  return getStoredToken();
}

export function setToken(token: string) {
  setStoredToken(token);
}

export function clearToken() {
  clearAuthSession();
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  authMode: 'none' | 'login' | 'custom' = 'none',
  customToken?: string
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined)
  };
  if (authMode === 'login') {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  } else if (authMode === 'custom' && customToken) {
    headers.Authorization = `Bearer ${customToken}`;
  }
  const url = `${API_BASE_URL}${path}`;
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message || '请求失败', res.status, data.code, data);
  if (authMode === 'login') {
    touchAuthActivity();
  }
  return data as T;
}

export const api = {
  // 邮箱或老手机号都从 `account` 字段送，后端会自动按是否含 @ 路由。
  login: (payload: { account: string; password: string }) =>
    request<LoginResult>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        account: payload.account.trim(),
        password: payload.password
      })
    }),

  register: (payload: {
    email: string;
    password: string;
    username: string;
    inviteCode?: string;
    acquisition?: {
      channel?: string;
      detail?: string;
      landingPath?: string;
      platform?: string;
    };
  }) =>
    request<RegisterResult>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: payload.email.trim().toLowerCase(),
        password: payload.password,
        username: payload.username.trim(),
        ...(payload.inviteCode?.trim() ? { inviteCode: payload.inviteCode.trim().toUpperCase() } : {}),
        ...(payload.acquisition ? { acquisition: payload.acquisition } : {})
      })
    }),

  // 用 upgradeToken（不是主 JWT）调，给 legacy 手机号账号补绑邮箱
  upgradeEmail: (payload: { email: string; upgradeToken: string }) =>
    request<VerifySentResult>(
      '/api/auth/upgrade-email',
      {
        method: 'POST',
        body: JSON.stringify({ email: payload.email.trim().toLowerCase() })
      },
      'custom',
      payload.upgradeToken
    ),

  // 消费一次性 verify token；服务端响应里带 token + user + inviteRedemption，前端区分邮箱已验证与权益核销状态
  verifyEmail: (token: string) =>
    request<{ status: 'ok'; token: string; user: UserDto; inviteRedemption?: InviteRedemptionOutcome }>('/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token })
    }),

  resendVerification: (email: string) =>
    request<VerifySentResult>('/api/auth/resend-verification', {
      method: 'POST',
      body: JSON.stringify({ email: email.trim().toLowerCase() })
    }),

  // 跨设备验证轮询：等待中的设备每 ~5s 调一次，确认另一设备是否完成了验证
  checkPending: (pollKey: string) =>
    request<CheckPendingResult>('/api/auth/check-pending', {
      method: 'POST',
      body: JSON.stringify({ pollKey })
    }),

  forgotPassword: (email: string) =>
    request<ResetSentResult>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email: email.trim().toLowerCase() })
    }),

  // 消费一次性 reset token，并设置新密码；成功后服务端也回主 JWT
  resetPassword: (payload: { token: string; password: string }) =>
    request<{ status: 'ok'; token: string; user: UserDto }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token: payload.token, password: payload.password })
    }),

  // AI 助手相关接口（支持官方免费额度 + 本地自填 API Key 透传）
  aiStatus: () => request<AIStatusInfo>('/api/ai/status', {}, 'login'),

  testAiKey: (payload: { apiKey: string; baseUrl?: string; model?: string }) =>
    request<{ ok: boolean; model: string; latencyMs: number }>('/api/ai/test-key', {
      method: 'POST',
      headers: {
        'X-Custom-AI-Key': payload.apiKey.trim(),
        ...(payload.baseUrl?.trim() ? { 'X-Custom-AI-Base-URL': payload.baseUrl.trim() } : {}),
        ...(payload.model?.trim() ? { 'X-Custom-AI-Model': payload.model.trim() } : {})
      },
      body: JSON.stringify({})
    }),

  translateStation: (name: string) =>
    request<{ name: string; english: string }>('/api/ai/translate-station', {
      method: 'POST',
      headers: getActiveCustomAiHeaders(),
      body: JSON.stringify({ name: name.trim() })
    }, 'login'),

  translateStationsBatch: (names: string[]) =>
    request<{ translations: Record<string, string>; translatedCount: number }>('/api/ai/translate-stations', {
      method: 'POST',
      headers: getActiveCustomAiHeaders(),
      body: JSON.stringify({ names })
    }, 'login'),

  // 自然语言编辑（多轮，非流式）：保留给 fallback / 测试。
  aiEdit: (payload: {
    messages: { role: 'user' | 'assistant'; content: string }[];
    mapState: AIMapStatePayload;
  }) =>
    request<{
      operations: AIOperation[];
      explanation: string;
      skipped: { name: string; reason: string }[];
    }>('/api/ai/edit', {
      method: 'POST',
      headers: getActiveCustomAiHeaders(),
      body: JSON.stringify(payload)
    }, 'login'),

  // 流式版本：用 fetch + ReadableStream 读 SSE。
  // onDelta 收到的是**累计文本**（不是单 token），方便前端直接 setState。
  // resolve 时返回最终 { operations, explanation, skipped }。
  // 传入 signal 可在弹窗关闭 / 重新提交时 abort。
  aiEditStream: async (
    payload: {
      messages: { role: 'user' | 'assistant'; content: string }[];
      mapState: AIMapStatePayload;
    },
    opts: { onDelta?: (cumulativeText: string) => void; signal?: AbortSignal } = {}
  ): Promise<{ operations: AIOperation[]; explanation: string; skipped: { name: string; reason: string }[] }> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...getActiveCustomAiHeaders()
    };
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${API_BASE_URL}/api/ai/edit-stream`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: opts.signal
    });
    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => ({}));
      throw new ApiError((data as any).message || '请求失败', res.status, (data as any).code);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let cumulative = '';
    let final: { operations: AIOperation[]; explanation: string; skipped: { name: string; reason: string }[] } | null = null;

    // 逐块读，按 SSE 的 "\n\n" 切事件
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split('\n\n');
      buffer = events.pop() || ''; // 末段可能不完整
      for (const evt of events) {
        const line = evt.trim();
        if (!line.startsWith('data:')) continue;
        const json = line.slice(5).trim();
        if (!json || json === '[DONE]') continue;
        let parsed: any;
        try {
          parsed = JSON.parse(json);
        } catch {
          continue;
        }
        if (parsed.type === 'delta') {
          cumulative += parsed.text || '';
          opts.onDelta?.(cumulative);
        } else if (parsed.type === 'done') {
          final = {
            operations: parsed.operations || [],
            explanation: parsed.explanation || '',
            skipped: parsed.skipped || []
          };
        } else if (parsed.type === 'error') {
          throw new Error(parsed.message || 'AI 调用失败');
        }
      }
    }
    if (!final) throw new Error('AI 响应不完整，请重试');
    return final;
  },

  me: () => request<{ user: UserDto; token?: string }>('/api/me', {}, 'login'),
  updateMe: (payload: { username?: string; avatar?: string; password?: string; currentPassword?: string }) =>
    request<{ user: UserDto; token?: string }>('/api/me', { method: 'PUT', body: JSON.stringify(payload) }, 'login'),
  listMaps: () => request<{ maps: MapSummary[] }>('/api/maps', {}, 'login'),
  getMapMeta: (id: string) => request<{ map: MapSummary }>(`/api/maps/${id}/meta`, {}, 'login'),
  getMap: (id: string) => request<{ map: FullMap }>(`/api/maps/${id}`, {}, 'login'),
  createMap: (payload: { gallerySourceToken?: string; sourcePrivateMapId?: string; clientDraftId?: string; name: string; lines: Line[]; stations: Station[]; sections: Section[]; mapSettings?: MapSettings; proOps?: ProOpsDocument | null }) =>
    request<{ map: MapSummary; deduplicated?: boolean }>('/api/maps', { method: 'POST', body: JSON.stringify(payload) }, 'login'),
  updateMap: (
    id: string,
    payload: {
      name?: string;
      lines?: Line[];
      stations?: Station[];
      sections?: Section[];
      mapSettings?: MapSettings;
      proOps?: ProOpsDocument | null;
      expectedRevision?: number;
      expectedUpdatedAt?: string;
      forceOverwrite?: boolean;
    }
  ) =>
    request<{ map: MapSummary }>(`/api/maps/${id}`, { method: 'PUT', body: JSON.stringify(payload) }, 'login'),
  deleteMap: (id: string) => request<{ ok: boolean }>(`/api/maps/${id}`, { method: 'DELETE' }, 'login'),
  getMapProOps: (id: string) =>
    request<{ proOps: ProOpsDocument | null; updatedAt: string | null }>(`/api/maps/${id}/pro-ops`, {}, 'login'),
  saveMapProOps: (id: string, proOps: ProOpsDocument) =>
    request<{ ok: boolean; proOps: ProOpsDocument; updatedAt: string }>(
      `/api/maps/${id}/pro-ops`,
      { method: 'PUT', body: JSON.stringify({ proOps }) },
      'login'
    ),
  getAmapStaticMap: async (params: {
    center: [number, number];
    zoom: number;
    width: number;
    height: number;
    style?: string;
    scale?: 1 | 2;
    signal?: AbortSignal;
  }): Promise<Blob> => {
    const token = getToken();
    const qs = new URLSearchParams({
      lng: params.center[0].toFixed(6),
      lat: params.center[1].toFixed(6),
      zoom: String(Math.round(params.zoom)),
      width: String(Math.round(params.width)),
      height: String(Math.round(params.height)),
      scale: String(params.scale === 2 ? 2 : 1)
    });
    const res = await fetch(`${API_BASE_URL}/api/amap/static-map?${qs.toString()}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: params.signal
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new ApiError((data as any).message || '未启用静态地理底图导出服务', res.status, (data as any).code);
    }
    return res.blob();
  }
};
