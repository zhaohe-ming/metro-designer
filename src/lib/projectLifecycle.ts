import { DocumentSession, DocumentTicket } from './documentSession';
import {
  MAX_PRO_OPS_SERVICE_PATTERNS,
  normalizeProOpsDocument,
  type ProOpsDocument
} from '../pro-ops/types';

export type ProOpsLoadStatus = 'ready' | 'loading' | 'error';

/**
 * 统一判定当前专业运营工作台是否允许编辑：
 * 切入专业运营模式且当前云端地图尚未确认完成 map_pro_ops 读取时，
 * 从首帧起即强制锁定编辑（loading / error），彻底防止空白文档覆盖已有云端方案。
 */
export function resolveProOpsLoadGate(params: {
  workspaceMode: 'studio' | 'pro';
  cloudMapId: string | null | undefined;
  isSignedIn: boolean;
  loadedMapId: string | null | undefined;
  fetchState: ProOpsLoadStatus;
}): ProOpsLoadStatus {
  if (params.workspaceMode !== 'pro') return 'ready';
  if (!params.cloudMapId || !params.isSignedIn) return 'ready';
  if (params.loadedMapId === params.cloudMapId) return 'ready';
  return params.fetchState === 'error' ? 'error' : 'loading';
}

export type BackupProOpsHydrationResult =
  | {
      status: 'ready';
      proOps: ProOpsDocument | null;
      fetchedFromCloud: boolean;
    }
  | { status: 'stale' }
  | { status: 'failed'; error: Error };

/**
 * 导出 / 另存 .metro 工程前的统一运营数据补读护栏：
 * - 普通模式下打开云端工程后直接导出时，自动补拉云端 map_pro_ops；
 * - 若补读期间用户切换了工程，返回 stale 静默中止；
 * - 若补读失败，明确返回 failed（绝不静默丢弃运营数据还提示备份成功），由调用方引导“重试”或“明确标注仅导出当前线网”。
 */
export async function hydrateCloudProOpsForBackup(params: {
  session: DocumentSession;
  ticket: DocumentTicket;
  cloudMapId: string | null | undefined;
  isSignedIn: boolean;
  loadedMapId: string | null | undefined;
  proOpsDirty: boolean;
  currentProOps: ProOpsDocument | null;
  skipCloudFetch?: boolean;
  fetchProOps: (mapId: string) => Promise<{ proOps: ProOpsDocument | null }>;
}): Promise<BackupProOpsHydrationResult> {
  const {
    session,
    ticket,
    cloudMapId,
    isSignedIn,
    loadedMapId,
    proOpsDirty,
    currentProOps,
    skipCloudFetch,
    fetchProOps
  } = params;

  const needsCloudFetch = Boolean(
    !skipCloudFetch &&
    cloudMapId &&
    isSignedIn &&
    loadedMapId !== cloudMapId &&
    !proOpsDirty
  );

  if (!needsCloudFetch || !cloudMapId) {
    return {
      status: 'ready',
      proOps: currentProOps,
      fetchedFromCloud: false
    };
  }

  try {
    const fetched = await fetchProOps(cloudMapId);
    if (!session.isSameDocument(ticket)) {
      return { status: 'stale' };
    }
    const normalized = fetched?.proOps ? normalizeProOpsDocument(fetched.proOps) || null : null;
    return {
      status: 'ready',
      proOps: normalized,
      fetchedFromCloud: true
    };
  } catch (err: any) {
    if (!session.isSameDocument(ticket)) {
      return { status: 'stale' };
    }
    return {
      status: 'failed',
      error: err instanceof Error ? err : new Error(err?.message || '读取云端专业运营数据失败')
    };
  }
}

/**
 * 异步本地保存 / 导出完成后，仅当：
 * 1) 仍是同一份工程且保存期间没有发生新编辑；
 * 2) 本次导出是完整备份（并非跳过云端运营数据补读的残缺导出）；
 * 才允许清除未保存脏标记。
 */
export function shouldClearDirtyAfterLocalSave(
  session: DocumentSession,
  ticket: DocumentTicket,
  opts: { exportedWithoutCloudProOps?: boolean } = {}
): boolean {
  if (opts.exportedWithoutCloudProOps) return false;
  return session.isUnchanged(ticket);
}

export interface ProjectImportLimitWarning {
  rawServicePatternCount: number;
  maxServicePatterns: number;
  truncatedCount: number;
}

/**
 * 判定云端建档（createMap）成功后，前端是否可把新地图的 proOps 标为「已确认加载」：
 * - 若本次请求已携带 atomicProOps，则云端与本地内存完全一致 → 返回 newMapId；
 * - 若带有 sourcePrivateMapId（如冲突另存为副本）且本次未携带 atomicProOps，
 *   服务端可能已从原图复制了 map_pro_ops，必须返回 null（保持待按需读取），避免导出或进专业运营丢失交路！
 * - 若为纯新建且无 sourcePrivateMapId，确认云端尚无运营数据 → 返回 newMapId。
 */
export function resolvePostCreateProOpsLoadedMapId(params: {
  newMapId: string;
  sentAtomicProOps: boolean;
  sourcePrivateMapId?: string | null;
  sourceProOpsAlreadyLoaded: boolean;
}): string | null {
  if (params.sentAtomicProOps) return params.newMapId;
  if (params.sourcePrivateMapId && !params.sourceProOpsAlreadyLoaded) {
    return null;
  }
  return params.newMapId;
}

export type DraftCreateReconcileResult<TMap extends { id: string; revision?: number }> =
  | { kind: 'saved'; map: TMap }
  | { kind: 'conflict'; existingMap: TMap };

/**
 * 处理访客草稿首次云端保存时命中服务端幂等去重（deduplicated: true）的后续提交：
 * - 若云端已有地图仍停留在 revision === 1（说明只是首次响应丢失、尚无其他设备编辑过），
 *   立即携带 expectedRevision: 1 调用 updateMap 提交用户重试前新增的修改；
 * - 若云端 revision > 1（其他设备已修改过该地图），绝不静默丢弃或盲目覆盖，返回 conflict 交由冲突弹窗处理。
 */
export async function reconcileDeduplicatedDraftCreate<TMap extends { id: string; revision?: number }>(params: {
  created: { map: TMap; deduplicated?: boolean };
  commitUpdate: (existingMap: TMap) => Promise<{ map: TMap }>;
}): Promise<DraftCreateReconcileResult<TMap>> {
  const { created, commitUpdate } = params;
  if (!created.deduplicated) {
    return { kind: 'saved', map: created.map };
  }
  const existingRev = typeof created.map.revision === 'number' ? created.map.revision : 1;
  if (existingRev > 1) {
    return { kind: 'conflict', existingMap: created.map };
  }
  const updated = await commitUpdate(created.map);
  return { kind: 'saved', map: updated.map };
}

/**
 * 在解析截断前检查原始 .metro JSON 是否超过单工程 200 条运营交路上限，
 * 以便导入前明确提醒用户并保留磁盘上的原始文件不被静默覆写。
 */
export function inspectMetroProjectLimits(rawText: string): ProjectImportLimitWarning | null {
  try {
    const parsed = JSON.parse(rawText);
    const source = parsed?.map && typeof parsed.map === 'object' ? parsed.map : parsed;
    const rawPatterns = source?.proOps?.servicePatterns;
    if (Array.isArray(rawPatterns) && rawPatterns.length > MAX_PRO_OPS_SERVICE_PATTERNS) {
      return {
        rawServicePatternCount: rawPatterns.length,
        maxServicePatterns: MAX_PRO_OPS_SERVICE_PATTERNS,
        truncatedCount: rawPatterns.length - MAX_PRO_OPS_SERVICE_PATTERNS
      };
    }
  } catch {
    /* 格式错误交由 parseMetroProjectJson 统一报错 */
  }
  return null;
}
