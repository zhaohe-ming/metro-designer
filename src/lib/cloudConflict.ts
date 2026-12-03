import type { MapSummary } from '../api';
import type { SaveConflictState } from '../components/SaveConflictModal';

export interface LocalMapVersionInfo {
  id: string;
  updatedAt?: string;
  revision?: number;
}

/**
 * 判断云端返回的版本摘要是否严格新于本机当前打开的地图版本。
 * 优先按递增 revision 比对（不受时钟漂移或毫秒精度影响），老服务端缺省时回退到 updatedAt。
 */
export function isCloudMapNewer(
  remote: Pick<MapSummary, 'id' | 'updatedAt' | 'revision'> | null | undefined,
  local: LocalMapVersionInfo | null | undefined
): boolean {
  if (!remote || !local || remote.id !== local.id) return false;
  if (typeof remote.revision === 'number' && typeof local.revision === 'number') {
    return remote.revision > local.revision;
  }
  const remoteMs = Date.parse(remote.updatedAt);
  const localMs = local.updatedAt ? Date.parse(local.updatedAt) : NaN;
  return Number.isFinite(remoteMs) && Number.isFinite(localMs) && remoteMs > localMs + 1;
}

/**
 * 为冲突「另存为新副本」生成清晰且不无限叠加的副本名称（长度控制在 40 字以内）。
 */
export function buildConflictCopyName(baseName: string, now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const cleaned = String(baseName || '未命名地图')
    .trim()
    .replace(/（本机副本(?:\s+\d{2}-\d{2}\s+\d{2}:\d{2})?）$/g, '')
    .trim();
  const suffix = `（本机副本 ${stamp}）`;
  const maxBaseLen = Math.max(4, 40 - suffix.length);
  const head = (cleaned || '未命名地图').slice(0, maxBaseLen).trim();
  return `${head}${suffix}`;
}

/**
 * 从后端 409 错误对象中提取标准冲突状态；若非版本冲突则返回 null。
 */
export function extractSaveConflict(
  error: any,
  fallback: {
    mapId: string;
    mapName: string;
    localCounts: { lineCount: number; stationCount: number; sectionCount: number };
    localUpdatedAt?: string;
    localRevision?: number;
  }
): SaveConflictState | null {
  const isConflict = error?.code === 'MAP_VERSION_CONFLICT' || error?.status === 409;
  if (!isConflict) return null;
  const rawServer = error?.data?.serverMap;
  const serverMap: MapSummary =
    rawServer && typeof rawServer === 'object'
      ? {
          id: String(rawServer.id || fallback.mapId),
          name: typeof rawServer.name === 'string' && rawServer.name ? rawServer.name : fallback.mapName,
          createdAt: typeof rawServer.createdAt === 'string' ? rawServer.createdAt : '',
          updatedAt: typeof rawServer.updatedAt === 'string' ? rawServer.updatedAt : '',
          revision: typeof rawServer.revision === 'number' ? rawServer.revision : undefined,
          lineCount: typeof rawServer.lineCount === 'number' ? rawServer.lineCount : undefined,
          stationCount: typeof rawServer.stationCount === 'number' ? rawServer.stationCount : undefined,
          sectionCount: typeof rawServer.sectionCount === 'number' ? rawServer.sectionCount : undefined
        }
      : {
          id: fallback.mapId,
          name: fallback.mapName,
          createdAt: '',
          updatedAt: ''
        };

  return {
    mapId: fallback.mapId,
    mapName: fallback.mapName,
    serverMap,
    localCounts: fallback.localCounts,
    localUpdatedAt: fallback.localUpdatedAt,
    localRevision: fallback.localRevision
  };
}
