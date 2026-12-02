// 多段直通交路：段 → 路由步编译、反转、停站切换，以及「两线同站终止、方向接续」的直通候选识别。
// 纯函数，不依赖 React；reconcile / 侧栏 / 单元测试共用同一实现。
import { Line, Section, Station } from '../types';
import { MapGraph } from '../lib/graphOps';
import {
  ProRouteStep,
  ProServicePattern,
  ProServiceSegment,
  ProTrackConnection,
  ProValidationIssue
} from './types';

const normalizePair = (a: string, b: string) => (a < b ? `${a}::${b}` : `${b}::${a}`);

type SectionStep = Extract<ProRouteStep, { kind: 'section' }>;
type ConnectionStep = Extract<ProRouteStep, { kind: 'connection' }>;

/** 段内是否在 stationId 停车（不含全程终点的强制停车） */
export const segmentStopsAt = (seg: ProServiceSegment, stationId: string): boolean =>
  seg.stopMode === 'all' || seg.stopStationIds.includes(stationId);

/** 在线路 lineId 上找 from → to 的最短车站链（from === to 时找经过该站的简单环） */
export function findLineStationPath(
  graph: MapGraph,
  lineId: string,
  fromStationId: string,
  toStationId: string
): Array<{ section: Section; fromId: string; toId: string }> | null {
  const adj = new Map<string, Array<{ to: string; section: Section }>>();
  graph.sections.forEach((sec) => {
    if (sec.lineId !== lineId || sec.startStationId === sec.endStationId) return;
    const a = adj.get(sec.startStationId) || [];
    a.push({ to: sec.endStationId, section: sec });
    adj.set(sec.startStationId, a);
    const b = adj.get(sec.endStationId) || [];
    b.push({ to: sec.startStationId, section: sec });
    adj.set(sec.endStationId, b);
  });
  if (!adj.has(fromStationId) || !adj.has(toStationId)) return null;

  if (fromStationId === toStationId) {
    // 环线：DFS 找一条回到起点、至少 3 段的简单环
    let found: Array<{ section: Section; fromId: string; toId: string }> | null = null;
    const path: Array<{ section: Section; fromId: string; toId: string }> = [];
    const visited = new Set<string>([fromStationId]);
    const dfs = (u: string) => {
      if (found) return;
      for (const { to, section } of adj.get(u) || []) {
        if (found) return;
        if (path.some((p) => p.section.id === section.id)) continue;
        if (to === fromStationId && path.length >= 2) {
          found = [...path, { section, fromId: u, toId: to }];
          return;
        }
        if (visited.has(to)) continue;
        visited.add(to);
        path.push({ section, fromId: u, toId: to });
        dfs(to);
        path.pop();
        visited.delete(to);
      }
    };
    dfs(fromStationId);
    return found;
  }

  const prev = new Map<string, { from: string; section: Section }>();
  const queue = [fromStationId];
  const seen = new Set([fromStationId]);
  while (queue.length > 0) {
    const u = queue.shift()!;
    if (u === toStationId) break;
    for (const { to, section } of adj.get(u) || []) {
      if (seen.has(to)) continue;
      seen.add(to);
      prev.set(to, { from: u, section });
      queue.push(to);
    }
  }
  if (!prev.has(toStationId)) return null;
  const chain: Array<{ section: Section; fromId: string; toId: string }> = [];
  let cur = toStationId;
  while (cur !== fromStationId) {
    const p = prev.get(cur)!;
    chain.unshift({ section: p.section, fromId: p.from, toId: cur });
    cur = p.from;
  }
  return chain;
}

/** 两段之间的跨线连接：优先 viaConnectionId；双向连接可反向使用 */
export function resolveSegmentConnection(
  prev: ProServiceSegment,
  seg: ProServiceSegment,
  connections: ReadonlyArray<ProTrackConnection>,
  brokenConnectionIds?: ReadonlySet<string>
): ProTrackConnection | null {
  const matches = (c: ProTrackConnection) => {
    if (brokenConnectionIds?.has(c.id)) return false;
    const forward =
      c.fromLineId === prev.lineId &&
      c.fromStationId === prev.toStationId &&
      c.toLineId === seg.lineId &&
      c.toStationId === seg.fromStationId;
    const reverse =
      c.bidirectional &&
      c.toLineId === prev.lineId &&
      c.toStationId === prev.toStationId &&
      c.fromLineId === seg.lineId &&
      c.fromStationId === seg.fromStationId;
    return forward || reverse;
  };
  if (seg.viaConnectionId) {
    const via = connections.find((c) => c.id === seg.viaConnectionId);
    return via && matches(via) ? via : null;
  }
  return connections.find(matches) || null;
}

/** 相邻两段是否在同一条线上首尾相接（只变更车种，不过跨线连接） */
export const isSameLineContinuation = (prev: ProServiceSegment, seg: ProServiceSegment): boolean =>
  !seg.viaConnectionId && prev.lineId === seg.lineId && prev.toStationId === seg.fromStationId;

/**
 * 把多段直通交路编译成扁平路由步。existingSteps 中某段的路径若仍首尾相接、区间都在，
 * 则沿用原路径（保留环线 / 支线上用户确认过的走向与停站时分覆盖），只按段重新写停站；否则按线路最短路径重建。
 */
export function compileServiceSegments(params: {
  graph: MapGraph;
  segments: ReadonlyArray<ProServiceSegment>;
  connections: ReadonlyArray<ProTrackConnection>;
  brokenConnectionIds?: ReadonlySet<string>;
  existingSteps?: ReadonlyArray<ProRouteStep>;
}): { routeSteps: ProRouteStep[]; issues: ProValidationIssue[] } {
  const { graph, segments, connections, brokenConnectionIds, existingSteps } = params;
  const stationMap = new Map<string, Station>(graph.stations.map((s) => [s.id, s]));
  const lineMap = new Map<string, Line>(graph.lines.map((l) => [l.id, l]));
  const sectionMap = new Map<string, Section>(graph.sections.map((s) => [s.id, s]));
  const nameOf = (sid: string, hint?: string) => stationMap.get(sid)?.name || hint || sid;

  const existingBySeg = new Map<number, SectionStep[]>();
  (existingSteps || []).forEach((step) => {
    if (step.kind !== 'section' || typeof step.segmentIndex !== 'number') return;
    const list = existingBySeg.get(step.segmentIndex) || [];
    list.push(step);
    existingBySeg.set(step.segmentIndex, list);
  });

  const isReusablePath = (seg: ProServiceSegment, steps: SectionStep[] | undefined): boolean => {
    if (!steps || steps.length === 0) return false;
    if (steps[0].fromStationId !== seg.fromStationId) return false;
    if (steps[steps.length - 1].toStationId !== seg.toStationId) return false;
    return steps.every((st, i) => {
      const sec = sectionMap.get(st.sectionId);
      if (!sec || sec.lineId !== seg.lineId || st.lineId !== seg.lineId) return false;
      if (normalizePair(sec.startStationId, sec.endStationId) !== normalizePair(st.fromStationId, st.toStationId)) return false;
      return i === 0 || steps[i - 1].toStationId === st.fromStationId;
    });
  };

  const routeSteps: ProRouteStep[] = [];
  const issues: ProValidationIssue[] = [];

  segments.forEach((seg, k) => {
    const label = `第 ${k + 1} 段`;
    const line = lineMap.get(seg.lineId);
    const isLastSeg = k === segments.length - 1;
    if (!line) {
      issues.push({
        stepIndex: routeSteps.length,
        code: 'missing_section',
        message: `${label}所在线路已被删除`
      });
      return;
    }

    if (k > 0) {
      const prev = segments[k - 1];
      if (!isSameLineContinuation(prev, seg)) {
        const conn = resolveSegmentConnection(prev, seg, connections, brokenConnectionIds);
        const prevLineName = lineMap.get(prev.lineId)?.name || prev.lineId;
        if (!conn) {
          issues.push({
            stepIndex: routeSteps.length,
            code: 'missing_connection',
            message: `${label}：${prevLineName}「${nameOf(prev.toStationId, prev.toStationNameHint)}」→ ${line.name}「${nameOf(
              seg.fromStationId,
              seg.fromStationNameHint
            )}」之间没有可用的跨线连接`
          });
        } else {
          const step: ConnectionStep = {
            kind: 'connection',
            connectionId: conn.id,
            fromLineId: prev.lineId,
            fromStationId: prev.toStationId,
            toLineId: seg.lineId,
            toStationId: seg.fromStationId,
            fromStationNameHint: nameOf(prev.toStationId, prev.toStationNameHint),
            toStationNameHint: nameOf(seg.fromStationId, seg.fromStationNameHint),
            // 同站道岔与上一段终点共用同一车站访问（kinematics 不重复计停站）；异站联络线按本段停站决定
            stopAtEnd: conn.kind === 'inter_station_link' ? segmentStopsAt(seg, seg.fromStationId) : true,
            segmentIndex: k
          };
          routeSteps.push(step);
        }
      }
    }

    const reuse = existingBySeg.get(k);
    let path: Array<{ sectionId: string; fromId: string; toId: string; dwellSecOverride?: number }> | null = null;
    if (isReusablePath(seg, reuse)) {
      path = reuse!.map((st) => ({
        sectionId: st.sectionId,
        fromId: st.fromStationId,
        toId: st.toStationId,
        ...(st.dwellSecOverride !== undefined ? { dwellSecOverride: st.dwellSecOverride } : {})
      }));
    } else {
      const found = findLineStationPath(graph, seg.lineId, seg.fromStationId, seg.toStationId);
      if (found && found.length > 0) {
        path = found.map((p) => ({ sectionId: p.section.id, fromId: p.fromId, toId: p.toId }));
      }
    }

    if (!path) {
      issues.push({
        stepIndex: routeSteps.length,
        code: 'missing_section',
        message: `${label}「${line.name} ${nameOf(seg.fromStationId, seg.fromStationNameHint)} → ${nameOf(
          seg.toStationId,
          seg.toStationNameHint
        )}」在本线上无法连通`
      });
      return;
    }

    path.forEach((p, i) => {
      const isEnd = isLastSeg && i === path!.length - 1;
      routeSteps.push({
        kind: 'section',
        sectionId: p.sectionId,
        lineId: seg.lineId,
        fromStationId: p.fromId,
        toStationId: p.toId,
        fromStationNameHint: nameOf(p.fromId),
        toStationNameHint: nameOf(p.toId),
        stopAtEnd: isEnd ? true : segmentStopsAt(seg, p.toId),
        ...(p.dwellSecOverride !== undefined ? { dwellSecOverride: p.dwellSecOverride } : {}),
        segmentIndex: k
      });
    });
  });

  return { routeSteps, issues };
}

/** 段内（按编译后的路由步）实际停靠的车站，用于把「站站停」改写成明确的停站表 */
function stationsStoppedInSegment(pattern: ProServicePattern, segIdx: number): string[] {
  const out: string[] = [];
  pattern.routeSteps.forEach((step, idx) => {
    if (step.segmentIndex !== segIdx) return;
    if (step.kind === 'connection' && step.fromStationId === step.toStationId) return;
    if (step.stopAtEnd || idx === pattern.routeSteps.length - 1) {
      if (!out.includes(step.toStationId)) out.push(step.toStationId);
    }
  });
  return out;
}

/** 侧栏点选某一步切换停 / 通：多段交路改写所属段的停站表（routeSteps 随后由 reconcile 重新编译） */
export function toggleSegmentStopAtStep(pattern: ProServicePattern, stepIndex: number): ProServicePattern {
  const segs = pattern.segments;
  const step = pattern.routeSteps[stepIndex];
  if (!segs || !step || typeof step.segmentIndex !== 'number' || !segs[step.segmentIndex]) return pattern;
  const k = step.segmentIndex;
  const seg = segs[k];
  const sid = step.toStationId;
  const current = seg.stopMode === 'all' ? stationsStoppedInSegment(pattern, k) : [...seg.stopStationIds];
  const nextStops = current.includes(sid) ? current.filter((id) => id !== sid) : [...current, sid];
  const nextSegs = segs.map((item, idx) =>
    idx === k ? { ...item, stopMode: 'list' as const, stopStationIds: nextStops } : item
  );
  return {
    ...pattern,
    segments: nextSegs,
    routeSteps: pattern.routeSteps.map((st, idx) => (idx === stepIndex ? { ...st, stopAtEnd: !st.stopAtEnd } : st))
  };
}

/**
 * 反转多段交路方向：段序倒置、起止互换，停站按「同一批物理车站」镜像，
 * 并给反转后的路由步重新编号所属段。reversedSteps 为已按停站规则反转好的路由步。
 */
export function reverseServiceSegments(
  segments: ReadonlyArray<ProServiceSegment>,
  reversedSteps: ReadonlyArray<ProRouteStep>
): { segments: ProServiceSegment[]; routeSteps: ProRouteStep[] } {
  const n = segments.length;
  const remapped = reversedSteps.map((st) =>
    typeof st.segmentIndex === 'number' ? { ...st, segmentIndex: n - 1 - st.segmentIndex } : { ...st }
  );
  const nextSegs: ProServiceSegment[] = [...segments].reverse().map((seg, newIdx) => {
    const oldNext = segments[n - newIdx]; // 原方向的下一段（反转后的上一段），用于搬移跨线连接
    const stops: string[] = [];
    remapped.forEach((st, idx) => {
      if (st.segmentIndex !== newIdx) return;
      if (st.kind === 'connection' && st.fromStationId === st.toStationId) return;
      if ((st.stopAtEnd || idx === remapped.length - 1) && !stops.includes(st.toStationId)) stops.push(st.toStationId);
    });
    const { viaConnectionId: _via, ...rest } = seg;
    void _via;
    return {
      ...rest,
      fromStationId: seg.toStationId,
      toStationId: seg.fromStationId,
      ...(seg.toStationNameHint ? { fromStationNameHint: seg.toStationNameHint } : {}),
      ...(seg.fromStationNameHint ? { toStationNameHint: seg.fromStationNameHint } : {}),
      stopMode: seg.stopMode,
      stopStationIds: seg.stopMode === 'all' ? [] : stops,
      ...(newIdx > 0 && oldNext?.viaConnectionId ? { viaConnectionId: oldNext.viaConnectionId } : {})
    };
  });
  return { segments: nextSegs, routeSteps: remapped };
}

export interface TerminalThroughCandidate {
  stationId: string;
  stationName: string;
  lineA: Line;
  lineB: Line;
  /** 两线进站方向夹角（度，180 = 完全对向，可直线贯通） */
  angleDeg: number;
}

/**
 * 「两线在同一站终止、方向能接续」的直通候选：两条线都以该站为端点（本线度数 = 1），
 * 且两线进站方向夹角 ≥ minAngleDeg（默认 120°，不需要折返即可直通）。已有跨线连接的组合不再列出。
 */
export function detectTerminalThroughCandidates(
  graph: MapGraph,
  connections: ReadonlyArray<ProTrackConnection>,
  minAngleDeg = 120
): TerminalThroughCandidate[] {
  const stationMap = new Map<string, Station>(graph.stations.map((s) => [s.id, s]));
  // 每条线在其端点站的「出站方向」向量（指向本线相邻车站，优先取区间第一个折点）
  const terminalDirs = new Map<string, Array<{ line: Line; dx: number; dy: number }>>();
  graph.lines.forEach((line) => {
    const lineSecs = graph.sections.filter(
      (s) => s.lineId === line.id && s.startStationId !== s.endStationId
    );
    const degree = new Map<string, Section[]>();
    lineSecs.forEach((sec) => {
      [sec.startStationId, sec.endStationId].forEach((sid) => {
        const list = degree.get(sid) || [];
        list.push(sec);
        degree.set(sid, list);
      });
    });
    degree.forEach((secs, sid) => {
      if (secs.length !== 1) return;
      const sec = secs[0];
      const here = stationMap.get(sid);
      const otherId = sec.startStationId === sid ? sec.endStationId : sec.startStationId;
      const wps = sec.waypoints || [];
      const nextPt =
        wps.length > 0 ? (sec.startStationId === sid ? wps[0] : wps[wps.length - 1]) : stationMap.get(otherId);
      if (!here || !nextPt) return;
      const dx = nextPt.x - here.x;
      const dy = nextPt.y - here.y;
      if (Math.hypot(dx, dy) < 1e-6) return;
      const list = terminalDirs.get(sid) || [];
      list.push({ line, dx, dy });
      terminalDirs.set(sid, list);
    });
  });

  const hasConn = (sid: string, a: string, b: string) =>
    connections.some(
      (c) =>
        c.fromStationId === sid &&
        c.toStationId === sid &&
        ((c.fromLineId === a && c.toLineId === b) || (c.fromLineId === b && c.toLineId === a))
    );

  const out: TerminalThroughCandidate[] = [];
  terminalDirs.forEach((dirs, sid) => {
    if (dirs.length < 2) return;
    for (let i = 0; i < dirs.length; i += 1) {
      for (let j = i + 1; j < dirs.length; j += 1) {
        const a = dirs[i];
        const b = dirs[j];
        const cos = (a.dx * b.dx + a.dy * b.dy) / (Math.hypot(a.dx, a.dy) * Math.hypot(b.dx, b.dy));
        const angleDeg = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
        if (angleDeg + 1e-6 < minAngleDeg) continue;
        if (hasConn(sid, a.line.id, b.line.id)) continue;
        out.push({
          stationId: sid,
          stationName: stationMap.get(sid)?.name || sid,
          lineA: a.line,
          lineB: b.line,
          angleDeg: Math.round(angleDeg)
        });
      }
    }
  });
  return out.sort((x, y) => y.angleDeg - x.angleDeg || x.stationName.localeCompare(y.stationName));
}
