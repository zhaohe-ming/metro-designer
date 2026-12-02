// 方向别复复线区段：按「线路 + 起止站」批量设置每方向轨道数，以及把逐区间的设置归并成连续区段列表。
import { Section } from '../types';
import { MapGraph } from '../lib/graphOps';
import { findLineStationPath } from './throughService';
import {
  DEFAULT_FAST_TRACK_CATEGORIES,
  ProOpsDocument,
  ProSectionOverride,
  ProServiceCategory,
  sectionTracksPerDirection
} from './types';

export interface QuadTrackZone {
  key: string;
  lineId: string;
  /** 区段内车站（按线路走向排列） */
  stationIds: string[];
  sectionIds: string[];
  /** 区段内各区间的快线车种（不一致时取第一段，mixed = true） */
  fastTrackCategories: ProServiceCategory[];
  mixed: boolean;
}

const sameCats = (a: ProServiceCategory[], b: ProServiceCategory[]) =>
  a.length === b.length && a.every((c) => b.includes(c));

/** 把某条线 from → to 之间的所有区间设为复复线（tracksPerDirection = 2）或恢复普通复线（1） */
export function applyQuadTrackRange(
  graph: MapGraph,
  proOps: ProOpsDocument,
  params: {
    lineId: string;
    fromStationId: string;
    toStationId: string;
    tracksPerDirection: number;
    fastTrackCategories?: ProServiceCategory[];
  }
): { next: ProOpsDocument; sectionIds: string[] } | null {
  const path = findLineStationPath(graph, params.lineId, params.fromStationId, params.toStationId);
  if (!path || path.length === 0) return null;
  const sectionOverrides = { ...proOps.sectionOverrides };
  const quad = params.tracksPerDirection >= 2;
  const cats = params.fastTrackCategories;
  const useDefaultCats = !cats || sameCats(cats, DEFAULT_FAST_TRACK_CATEGORIES);
  path.forEach(({ section }) => {
    const { tracksPerDirection: _t, fastTrackCategories: _c, ...rest } = sectionOverrides[section.id] || {};
    void _t;
    void _c;
    const nextOv: ProSectionOverride = quad
      ? { ...rest, tracksPerDirection: 2, ...(useDefaultCats ? {} : { fastTrackCategories: [...cats!] }) }
      : rest;
    if (Object.keys(nextOv).length > 0) sectionOverrides[section.id] = nextOv;
    else delete sectionOverrides[section.id];
  });
  return { next: { ...proOps, sectionOverrides }, sectionIds: path.map((p) => p.section.id) };
}

/** 全网复复线区段：同一条线上相互连通的复复线区间归为一段，按走向排出车站序列 */
export function listQuadTrackZones(graph: MapGraph, proOps: ProOpsDocument): QuadTrackZone[] {
  const zones: QuadTrackZone[] = [];
  const lineOrder = new Map(graph.lines.map((l, idx) => [l.id, idx]));
  const byLine = new Map<string, Section[]>();
  graph.sections.forEach((sec) => {
    if (sectionTracksPerDirection(proOps.sectionOverrides[sec.id]) < 2) return;
    const list = byLine.get(sec.lineId) || [];
    list.push(sec);
    byLine.set(sec.lineId, list);
  });

  byLine.forEach((secs, lineId) => {
    const line = graph.lines.find((l) => l.id === lineId);
    const rank = new Map((line?.stationIds || []).map((sid, idx) => [sid, idx]));
    const adj = new Map<string, Section[]>();
    secs.forEach((sec) => {
      [sec.startStationId, sec.endStationId].forEach((sid) => {
        const list = adj.get(sid) || [];
        list.push(sec);
        adj.set(sid, list);
      });
    });
    const usedSecs = new Set<string>();
    // 先从端点（度数 1）出发，按线路车站顺序靠前者优先
    const starts = Array.from(adj.keys()).sort((a, b) => {
      const da = adj.get(a)!.length === 1 ? 0 : 1;
      const db = adj.get(b)!.length === 1 ? 0 : 1;
      return da - db || (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9);
    });
    starts.forEach((start) => {
      if (adj.get(start)!.every((sec) => usedSecs.has(sec.id))) return;
      const stationIds = [start];
      const sectionIds: string[] = [];
      let cur = start;
      for (;;) {
        const nextSec = (adj.get(cur) || []).find((sec) => !usedSecs.has(sec.id));
        if (!nextSec) break;
        usedSecs.add(nextSec.id);
        sectionIds.push(nextSec.id);
        cur = nextSec.startStationId === cur ? nextSec.endStationId : nextSec.startStationId;
        stationIds.push(cur);
      }
      if (sectionIds.length === 0) return;
      const catsOf = (id: string) => proOps.sectionOverrides[id]?.fastTrackCategories || DEFAULT_FAST_TRACK_CATEGORIES;
      const first = catsOf(sectionIds[0]);
      zones.push({
        key: `${lineId}::${sectionIds[0]}`,
        lineId,
        stationIds,
        sectionIds,
        fastTrackCategories: [...first],
        mixed: sectionIds.some((id) => !sameCats(catsOf(id), first))
      });
    });
  });

  return zones.sort(
    (a, b) => (lineOrder.get(a.lineId) ?? 1e9) - (lineOrder.get(b.lineId) ?? 1e9) || b.sectionIds.length - a.sectionIds.length
  );
}
