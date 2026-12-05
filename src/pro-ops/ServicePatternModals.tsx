import React, { forwardRef, useCallback, useImperativeHandle, useMemo, useState } from 'react';
import { Modal, message } from 'antd';
import { Line, Section, Station } from '../types';
import { MapGraph } from '../lib/graphOps';
import { createId } from '../utils/id';
import ProSelect from './ProSelect';
import { getServiceCategoryLabel, ProLanguage } from './i18n';
import { buildOrderedLineSteps } from './reconcile';
import { compileServiceSegments, findLineStationPath } from './throughService';
import {
  applyTurnbackMode,
  FAST_SERVICE_CATEGORIES,
  MAX_PRO_OPS_SERVICE_PATTERNS,
  ProOpsDocument,
  ProRouteStep,
  ProServiceCategory,
  ProServicePattern,
  ProServiceSegment,
  ProTrackConnection,
  resolveStationCapability,
  SERVICE_CATEGORY_ORDER
} from './types';

/** 多段直通编排弹窗中的一段草稿 */
interface ThroughDraftSegment {
  lineId: string;
  fromStationId: string;
  toStationId: string;
  code: string;
  category: ProServiceCategory;
  /** all = 站站停；major = 只停换乘站与段终点；ends = 只停段终点 */
  stopRule: 'all' | 'major' | 'ends';
  /** 从上一段驶入本段经由的跨线连接；为空表示同线变更车种 */
  viaConnectionId?: string;
}

export interface ServicePatternModalsHandle {
  openShortTurn: () => void;
  openThroughRunning: () => void;
}

export interface ServicePatternModalsProps {
  graph: MapGraph;
  lines: Line[];
  stations: Station[];
  sections: Section[];
  stationMap: Map<string, Station>;
  proOps: ProOpsDocument;
  brokenConnectionIds: Set<string>;
  language: ProLanguage;
  targetLineId: string;
  onChangeTargetLineId: (lineId: string) => void;
  onCommitDoc: (updater: ProOpsDocument | ((prev: ProOpsDocument) => ProOpsDocument)) => void;
  onSelectPattern: (patternId: string) => void;
  onSetCorridorLineId: (lineId: string) => void;
  onSetAxisMode: (mode: 'line' | 'pattern') => void;
  onSwitchToConnectionsTab: () => void;
}

const ServicePatternModals = forwardRef<ServicePatternModalsHandle, ServicePatternModalsProps>(
  (
    {
      graph,
      lines,
      stations,
      sections,
      stationMap,
      proOps,
      brokenConnectionIds,
      language,
      targetLineId,
      onChangeTargetLineId,
      onCommitDoc,
      onSelectPattern,
      onSetCorridorLineId,
      onSetAxisMode,
      onSwitchToConnectionsTab
    },
    ref
  ) => {
    const isEn = language === 'en-US';

    const [shortTurnModalOpen, setShortTurnModalOpen] = useState(false);
    const [stStartId, setStStartId] = useState<string>('');
    const [stEndId, setStEndId] = useState<string>('');

    const [throughModalOpen, setThroughModalOpen] = useState(false);
    const [thSegments, setThSegments] = useState<ThroughDraftSegment[]>([]);

    const validConnections = useMemo(
      () => proOps.trackConnections.filter((c) => !brokenConnectionIds.has(c.id)),
      [proOps.trackConnections, brokenConnectionIds]
    );

    /**
     * 从 fromStationId 出发、在本线上走得最远的端点站（新段默认终点）。
     * avoidStationId：上一段进站方向的前一站，同线续段不折回（第一步不走向它）。
     */
    const farthestLineEnd = useCallback(
      (lineId: string, fromStationId: string, avoidStationId?: string): string => {
        const line = lines.find((l) => l.id === lineId);
        if (!line) return fromStationId;
        const degree = new Map<string, number>();
        sections
          .filter((sec) => sec.lineId === lineId)
          .forEach((sec) => {
            degree.set(sec.startStationId, (degree.get(sec.startStationId) || 0) + 1);
            degree.set(sec.endStationId, (degree.get(sec.endStationId) || 0) + 1);
          });
        let best = fromStationId;
        let bestLen = 0;
        degree.forEach((deg, sid) => {
          if (deg !== 1 || sid === fromStationId) return;
          const path = findLineStationPath(graph, lineId, fromStationId, sid);
          if (path && avoidStationId && path[0]?.toId === avoidStationId) return;
          if (path && path.length > bestLen) {
            best = sid;
            bestLen = path.length;
          }
        });
        if (bestLen === 0) {
          if (avoidStationId) {
            degree.forEach((deg, sid) => {
              if (deg !== 1 || sid === fromStationId) return;
              const path = findLineStationPath(graph, lineId, fromStationId, sid);
              if (path && path.length > bestLen) {
                best = sid;
                bestLen = path.length;
              }
            });
            if (bestLen > 0) return best;
          }
          const others = line.stationIds.filter((sid) => sid !== fromStationId);
          return others[others.length - 1] || fromStationId;
        }
        return best;
      },
      [graph, lines, sections]
    );

    /** 草稿段终点的进站前一站（同线续段据此避免折回） */
    const stationBeforeSegmentEnd = useCallback(
      (seg: ThroughDraftSegment): string | undefined => {
        const path = findLineStationPath(graph, seg.lineId, seg.fromStationId, seg.toStationId);
        return path && path.length > 0 ? path[path.length - 1].fromId : undefined;
      },
      [graph]
    );

    /** 第 k 段可选的接续方式：同线变更车种，或上一段所在线路上的各处跨线连接 */
    const connectionOptionsFrom = useCallback(
      (prevLineId: string) =>
        validConnections
          .map((c) => {
            if (c.fromLineId === prevLineId) {
              return { conn: c, prevStationId: c.fromStationId, lineId: c.toLineId, startStationId: c.toStationId };
            }
            if (c.bidirectional && c.toLineId === prevLineId) {
              return { conn: c, prevStationId: c.toStationId, lineId: c.fromLineId, startStationId: c.fromStationId };
            }
            return null;
          })
          .filter(
            (item): item is { conn: ProTrackConnection; prevStationId: string; lineId: string; startStationId: string } =>
              Boolean(item)
          ),
      [validConnections]
    );

    const openShortTurn = useCallback(() => {
      const line = lines.find((l) => l.id === targetLineId);
      if (!line || line.stationIds.length < 2) {
        message.warning(
          isEn ? 'Select a line with at least 2 stations first' : '请先选择一条至少含 2 座车站的线路'
        );
        return;
      }
      setStStartId(line.stationIds[0]);
      setStEndId(
        line.stationIds[Math.min(line.stationIds.length - 1, Math.max(1, Math.floor(line.stationIds.length * 0.6)))]
      );
      setShortTurnModalOpen(true);
    }, [lines, targetLineId, isEn]);

    const openThroughRunning = useCallback(() => {
      const first = validConnections[0];
      if (first) {
        const fromLine = lines.find((l) => l.id === first.fromLineId);
        const start = fromLine ? farthestLineEnd(first.fromLineId, first.fromStationId) : first.fromStationId;
        const defaultThroughCode = isEn ? 'Through' : '直通';
        setThSegments([
          {
            lineId: first.fromLineId,
            fromStationId: start,
            toStationId: first.fromStationId,
            code: defaultThroughCode,
            category: 'through',
            stopRule: 'all'
          },
          {
            lineId: first.toLineId,
            fromStationId: first.toStationId,
            toStationId: farthestLineEnd(first.toLineId, first.toStationId),
            code: defaultThroughCode,
            category: 'through',
            stopRule: 'all',
            viaConnectionId: first.id
          }
        ]);
      } else {
        const line = lines.find((l) => l.id === targetLineId) || lines[0];
        if (!line || line.stationIds.length < 3) {
          onSwitchToConnectionsTab();
          message.info(
            isEn
              ? 'Shared stations are not track-connected: enable a track junction or link under Connections first.'
              : '共站换乘不等于轨道连通：跨线直通请先在「跨线连接」页启用跨线道岔或联络线'
          );
          return;
        }
        const start = line.stationIds[0];
        const end = farthestLineEnd(line.id, start);
        const mid = findLineStationPath(graph, line.id, start, end);
        const midId = mid && mid.length >= 2 ? mid[Math.floor(mid.length / 2) - 1].toId : line.stationIds[1];
        setThSegments([
          {
            lineId: line.id,
            fromStationId: start,
            toStationId: midId,
            code: isEn ? 'Express' : '急行',
            category: 'express',
            stopRule: 'major'
          },
          {
            lineId: line.id,
            fromStationId: midId,
            toStationId: end,
            code: isEn ? 'Local' : '各停',
            category: 'local',
            stopRule: 'all'
          }
        ]);
      }
      setThroughModalOpen(true);
    }, [validConnections, lines, targetLineId, farthestLineEnd, graph, isEn, onSwitchToConnectionsTab]);

    useImperativeHandle(
      ref,
      () => ({
        openShortTurn,
        openThroughRunning
      }),
      [openShortTurn, openThroughRunning]
    );

    const handleConfirmShortTurn = () => {
      const line = lines.find((l) => l.id === targetLineId);
      if (!line || !stStartId || !stEndId) return;
      const steps = buildOrderedLineSteps(graph, line.id, {
        startStationId: stStartId,
        endStationId: stEndId
      });
      if (steps.length === 0) {
        message.error(
          isEn
            ? 'Selected endpoints are not connected on this line. Pick stations within the same connected segment.'
            : '所选起止站在本线上处于不连通分段或无法连通，请选择同一连通区段内的车站'
        );
        return;
      }
      const stationMapLocal = new Map(stations.map((s) => [s.id, s]));
      const sName = stationMapLocal.get(stStartId)?.name || (isEn ? 'Origin' : '起点');
      const eName = stationMapLocal.get(stEndId)?.name || (isEn ? 'Terminus' : '终点');
      const pattern: ProServicePattern = {
        id: createId(),
        name:
          stStartId === stEndId
            ? isEn
              ? `${line.name} Loop (from ${sName})`
              : `${line.name} 双向环行 (${sName}始发)`
            : isEn
              ? `${line.name} Short-turn (${sName}-${eName})`
              : `${line.name} 区间 (${sName}-${eName})`,
        code: stStartId === stEndId ? (isEn ? 'Loop' : '环行') : isEn ? 'Short' : '区间',
        color: line.color,
        category: stStartId === stEndId ? 'local' : 'short_turn',
        stopAtStart: true,
        routeSteps: steps,
        headwaySec: 300,
        firstDepartureOffsetSec: 120,
        autoOvertake: true,
        bidirectional: true
      };
      if (proOps.servicePatterns.length >= MAX_PRO_OPS_SERVICE_PATTERNS) {
        message.warning(
          isEn
            ? `Each project can store up to ${MAX_PRO_OPS_SERVICE_PATTERNS} service patterns.`
            : `每份工程最多保存 ${MAX_PRO_OPS_SERVICE_PATTERNS} 条运营交路，当前已达上限`
        );
        return;
      }
      const withTurnback = (prof: ProOpsDocument['stationProfiles'][string] | undefined) =>
        resolveStationCapability(prof).turnback === 'none' ? applyTurnbackMode(prof, 'rear') : prof || {};
      onCommitDoc((prev) => ({
        ...prev,
        stationProfiles: {
          ...prev.stationProfiles,
          [stStartId]: withTurnback(prev.stationProfiles[stStartId]),
          [stEndId]: withTurnback(prev.stationProfiles[stEndId])
        },
        servicePatterns: [...prev.servicePatterns, pattern]
      }));
      onSelectPattern(pattern.id);
      onSetCorridorLineId(line.id);
      setShortTurnModalOpen(false);
      message.success(isEn ? `Created pattern "${pattern.name}"` : `已创建交路「${pattern.name}」`);
    };

    const stationLineCounts = useMemo(() => {
      const counts = new Map<string, number>();
      lines.forEach((l) => {
        new Set(l.stationIds).forEach((sid) => counts.set(sid, (counts.get(sid) || 0) + 1));
      });
      return counts;
    }, [lines]);

    const draftToSegments = useCallback(
      (drafts: ThroughDraftSegment[]): ProServiceSegment[] =>
        drafts.map((d, k) => {
          const viaConn = d.viaConnectionId ? validConnections.find((c) => c.id === d.viaConnectionId) : undefined;
          const enteredByLink = k > 0 && viaConn?.kind === 'inter_station_link';
          const base = {
            lineId: d.lineId,
            fromStationId: d.fromStationId,
            toStationId: d.toStationId,
            code: d.code.trim() || '直通',
            category: d.category,
            ...(k > 0 && d.viaConnectionId ? { viaConnectionId: d.viaConnectionId } : {})
          };
          if (d.stopRule === 'all') return { ...base, stopMode: 'all' as const, stopStationIds: [] };
          const path = findLineStationPath(graph, d.lineId, d.fromStationId, d.toStationId) || [];
          const stops: string[] = enteredByLink ? [d.fromStationId] : [];
          path.forEach((p, i) => {
            const isEnd = i === path.length - 1;
            if (isEnd || (d.stopRule === 'major' && (stationLineCounts.get(p.toId) || 1) >= 2)) stops.push(p.toId);
          });
          return { ...base, stopMode: 'list' as const, stopStationIds: stops };
        }),
      [graph, stationLineCounts, validConnections]
    );

    const throughDraftCheck = useMemo(() => {
      if (!throughModalOpen || thSegments.length === 0) return { routeSteps: [] as ProRouteStep[], issues: [] as string[] };
      const segs = draftToSegments(thSegments);
      const compiled = compileServiceSegments({
        graph,
        segments: segs,
        connections: validConnections
      });
      const issues = compiled.issues.map((iss) => iss.message);
      thSegments.forEach((d, k) => {
        if (d.fromStationId === d.toStationId) {
          issues.push(
            isEn
              ? `Segment ${k + 1} has identical origin and destination`
              : `第 ${k + 1} 段起止站相同`
          );
        }
      });
      return { routeSteps: compiled.routeSteps, issues };
    }, [throughModalOpen, thSegments, draftToSegments, graph, validConnections, isEn]);

    const patchThroughSegment = (k: number, patch: Partial<ThroughDraftSegment>) => {
      setThSegments((prev) => {
        const next = prev.map((seg, idx) => (idx === k ? { ...seg, ...patch } : seg));
        if (patch.toStationId && next[k + 1] && !next[k + 1].viaConnectionId && next[k + 1].lineId === next[k].lineId) {
          next[k + 1] = { ...next[k + 1], fromStationId: patch.toStationId };
        }
        return next;
      });
    };

    const setThroughSegmentVia = (k: number, viaValue: string) => {
      setThSegments((prev) => {
        const next = [...prev];
        const prevSeg = next[k - 1];
        if (!prevSeg) return prev;
        if (viaValue === '__same__') {
          next[k] = {
            ...next[k],
            viaConnectionId: undefined,
            lineId: prevSeg.lineId,
            fromStationId: prevSeg.toStationId,
            toStationId: farthestLineEnd(prevSeg.lineId, prevSeg.toStationId, stationBeforeSegmentEnd(prevSeg))
          };
          return next;
        }
        const opt = connectionOptionsFrom(prevSeg.lineId).find((o) => o.conn.id === viaValue);
        if (!opt) return prev;
        next[k - 1] = { ...prevSeg, toStationId: opt.prevStationId };
        next[k] = {
          ...next[k],
          viaConnectionId: opt.conn.id,
          lineId: opt.lineId,
          fromStationId: opt.startStationId,
          toStationId: farthestLineEnd(opt.lineId, opt.startStationId)
        };
        return next;
      });
    };

    const appendThroughSegment = () => {
      setThSegments((prev) => {
        const last = prev[prev.length - 1];
        if (!last) return prev;
        return [
          ...prev,
          {
            lineId: last.lineId,
            fromStationId: last.toStationId,
            toStationId: farthestLineEnd(last.lineId, last.toStationId, stationBeforeSegmentEnd(last)),
            code: isEn ? 'Local' : '各停',
            category: 'local',
            stopRule: 'all'
          }
        ];
      });
    };

    const handleConfirmThroughPattern = () => {
      if (thSegments.length === 0) return;
      if (throughDraftCheck.issues.length > 0) {
        message.error(throughDraftCheck.issues[0]);
        return;
      }
      const segs = draftToSegments(thSegments);
      const lineMapLocal = new Map(lines.map((l) => [l.id, l]));
      const lineNames = Array.from(new Set(segs.map((sg) => lineMapLocal.get(sg.lineId)?.name || sg.lineId)));
      const codes = segs.map((sg) => sg.code).filter((c, i, arr) => i === 0 || arr[i - 1] !== c);
      const crossesLines = new Set(segs.map((sg) => sg.lineId)).size > 1;
      const pattern: ProServicePattern = {
        id: createId(),
        name: `${lineNames.join('-')} ${codes.join('→')}`.slice(0, 64),
        code: (codes.length === 1 ? codes[0] : codes.join('→')).slice(0, 16),
        color: '#7c3aed',
        category: crossesLines ? 'through' : segs[0].category,
        stopAtStart: true,
        routeSteps: throughDraftCheck.routeSteps,
        headwaySec: 600,
        firstDepartureOffsetSec: 90,
        autoOvertake: segs.some((sg) => !FAST_SERVICE_CATEGORIES.includes(sg.category)),
        bidirectional: true,
        segments: segs
      };

      if (proOps.servicePatterns.length >= MAX_PRO_OPS_SERVICE_PATTERNS) {
        message.warning(
          isEn
            ? `Each project can store up to ${MAX_PRO_OPS_SERVICE_PATTERNS} service patterns.`
            : `每份工程最多保存 ${MAX_PRO_OPS_SERVICE_PATTERNS} 条运营交路，当前已达上限`
        );
        return;
      }
      onCommitDoc((prev) => ({
        ...prev,
        servicePatterns: [...prev.servicePatterns, pattern]
      }));
      onSelectPattern(pattern.id);
      onSetAxisMode('pattern');
      setThroughModalOpen(false);
      message.success(
        isEn
          ? `Created ${crossesLines ? 'through-service' : 'multi-segment'} pattern "${pattern.name}"`
          : `已创建${crossesLines ? '跨线直通' : '多段'}交路「${pattern.name}」`
      );
    };

    return (
      <>
        <Modal
          open={shortTurnModalOpen}
          title={isEn ? 'New Short-Turn / Loop Pattern' : '新建区间 / 环行交路'}
          okText={isEn ? 'Create Pattern' : '创建交路'}
          cancelText={isEn ? 'Cancel' : '取消'}
          onCancel={() => setShortTurnModalOpen(false)}
          onOk={handleConfirmShortTurn}
          destroyOnHidden
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 8 }}>
            <div className="pro-field">
              <label>{isEn ? 'Physical Line' : '所属物理线路'}</label>
              <ProSelect
                value={targetLineId}
                ariaLabel={isEn ? 'Physical Line' : '所属物理线路'}
                onChange={(lid) => {
                  onChangeTargetLineId(lid);
                  const l = lines.find((item) => item.id === lid);
                  setStStartId(l?.stationIds[0] || '');
                  setStEndId(l?.stationIds[l.stationIds.length - 1] || '');
                }}
                options={lines.map((l) => ({ value: l.id, label: l.name }))}
              />
            </div>
            <div className="pro-field-row">
              <div className="pro-field">
                <label>
                  {isEn
                    ? 'Origin Turnback (same station for loop)'
                    : '折返起点站（环线可选同站绕圈）'}
                </label>
                <ProSelect
                  value={stStartId}
                  ariaLabel={isEn ? 'Origin Turnback' : '折返起点站'}
                  onChange={(v) => setStStartId(v)}
                  options={(lines.find((l) => l.id === targetLineId)?.stationIds || []).map((sid) => ({
                    value: sid,
                    label: stationMap.get(sid)?.name || sid
                  }))}
                />
              </div>
              <div className="pro-field">
                <label>{isEn ? 'Terminus Turnback' : '折返终点站'}</label>
                <ProSelect
                  value={stEndId}
                  ariaLabel={isEn ? 'Terminus Turnback' : '折返终点站'}
                  onChange={(v) => setStEndId(v)}
                  options={(lines.find((l) => l.id === targetLineId)?.stationIds || []).map((sid) => ({
                    value: sid,
                    label: stationMap.get(sid)?.name || sid
                  }))}
                />
              </div>
            </div>
            <div className="pro-card__hint">
              {isEn
                ? 'Selected endpoints will automatically be enabled with turnback capability.'
                : '创建后将自动为所选起止车站标记「具备折返配线」。'}
            </div>
          </div>
        </Modal>

        <Modal
          open={throughModalOpen}
          title={isEn ? 'New Multi-Segment / Through-Service Pattern' : '新建多段直通交路'}
          okText={isEn ? 'Create Pattern' : '创建交路'}
          cancelText={isEn ? 'Cancel' : '取消'}
          width={640}
          onCancel={() => setThroughModalOpen(false)}
          onOk={handleConfirmThroughPattern}
          okButtonProps={{ disabled: throughDraftCheck.issues.length > 0 }}
          destroyOnHidden
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 6 }}>
            <div className="pro-card__hint">
              {isEn
                ? 'Chain multiple segments across lines or tiers. Changing lines requires an active track junction/link under Connections; continuing on the same line switches service tier mid-route (e.g. Ltd Exp → Express → Local).'
                : '若干段串联：每段在一条线上运行、车种与停站各自设定。换线必须经由「跨线连接」页启用的道岔 / 联络线；同线相接表示在该站变更车种（如 特急 → 急行 → 各停）。'}
            </div>
            {thSegments.map((seg, k) => {
              const segLine = lines.find((l) => l.id === seg.lineId);
              const prevSeg = k > 0 ? thSegments[k - 1] : null;
              const viaOptions = prevSeg ? connectionOptionsFrom(prevSeg.lineId) : [];
              const isSameLine = Boolean(prevSeg) && !seg.viaConnectionId;
              return (
                <div key={`th_seg_${k}`} className="pro-segment-draft">
                  <div className="pro-segment-draft__head">
                    <span className="pro-code-pill" style={{ background: '#7c3aed' }}>
                      {isEn ? `Seg ${k + 1}` : `第 ${k + 1} 段`}
                    </span>
                    <span className="pro-segment-draft__line" style={{ color: segLine?.color }}>
                      {segLine?.name || seg.lineId}
                    </span>
                    {k > 0 && k === thSegments.length - 1 && (
                      <button
                        type="button"
                        className="pro-btn pro-btn--sm pro-btn--danger"
                        style={{ marginLeft: 'auto' }}
                        onClick={() => setThSegments((prev) => prev.slice(0, -1))}
                      >
                        {isEn ? 'Delete Segment' : '删除此段'}
                      </button>
                    )}
                  </div>
                  {k === 0 ? (
                    <div className="pro-field">
                      <label>{isEn ? 'Line' : '线路'}</label>
                      <ProSelect
                        value={seg.lineId}
                        ariaLabel={isEn ? 'Segment 1 Line' : '第 1 段线路'}
                        onChange={(lid) => {
                          const l = lines.find((item) => item.id === lid);
                          const from = l?.stationIds[0] || '';
                          patchThroughSegment(0, { lineId: lid, fromStationId: from, toStationId: farthestLineEnd(lid, from) });
                        }}
                        options={lines.map((l) => ({ value: l.id, label: l.name }))}
                      />
                    </div>
                  ) : (
                    <div className="pro-field">
                      <label>{isEn ? 'Continuation' : '接续方式'}</label>
                      <ProSelect
                        value={isSameLine ? '__same__' : seg.viaConnectionId}
                        searchable={false}
                        ariaLabel={isEn ? 'Segment Continuation' : '接续方式'}
                        onChange={(v) => setThroughSegmentVia(k, v)}
                        options={[
                          {
                            value: '__same__',
                            label: isEn
                              ? `Same-line tier change at "${stationMap.get(prevSeg!.toStationId)?.name || prevSeg!.toStationId}"`
                              : `同线变更车种（在「${stationMap.get(prevSeg!.toStationId)?.name || prevSeg!.toStationId}」）`
                          },
                          ...viaOptions.map((opt) => ({
                            value: opt.conn.id,
                            label: `${isEn ? 'Via ' : '经 '}${opt.conn.name} → ${lines.find((l) => l.id === opt.lineId)?.name || opt.lineId}`
                          }))
                        ]}
                      />
                    </div>
                  )}
                  <div className="pro-field-row">
                    <div className="pro-field">
                      <label>{isEn ? 'Origin Station' : '起点站'}</label>
                      {k === 0 ? (
                        <ProSelect
                          value={seg.fromStationId}
                          ariaLabel={isEn ? 'Origin Station' : '起点站'}
                          onChange={(v) => patchThroughSegment(0, { fromStationId: v })}
                          options={(segLine?.stationIds || []).map((sid) => ({
                            value: sid,
                            label: stationMap.get(sid)?.name || sid
                          }))}
                        />
                      ) : (
                        <div className="pro-input pro-input--readonly">{stationMap.get(seg.fromStationId)?.name || seg.fromStationId}</div>
                      )}
                    </div>
                    <div className="pro-field">
                      <label>{isEn ? 'Destination Station' : '终点站'}</label>
                      <ProSelect
                        value={seg.toStationId}
                        ariaLabel={isEn ? 'Destination Station' : '终点站'}
                        onChange={(v) => patchThroughSegment(k, { toStationId: v })}
                        options={(segLine?.stationIds || []).map((sid) => ({
                          value: sid,
                          label: stationMap.get(sid)?.name || sid
                        }))}
                      />
                    </div>
                  </div>
                  <div className="pro-field-row pro-field-row--3">
                    <div className="pro-field">
                      <label>{isEn ? 'Tier Code' : '车种名'}</label>
                      <input
                        className="pro-input"
                        maxLength={8}
                        value={seg.code}
                        onChange={(e) => patchThroughSegment(k, { code: e.target.value })}
                      />
                    </div>
                    <div className="pro-field">
                      <label>{isEn ? 'Service Category' : '车种类别'}</label>
                      <ProSelect
                        value={seg.category}
                        searchable={false}
                        ariaLabel={isEn ? 'Service Category' : '车种类别'}
                        onChange={(v) => patchThroughSegment(k, { category: v as ProServiceCategory })}
                        options={SERVICE_CATEGORY_ORDER.map((c) => ({
                          value: c,
                          label: getServiceCategoryLabel(c, language)
                        }))}
                      />
                    </div>
                    <div className="pro-field">
                      <label>{isEn ? 'Stopping Pattern' : '停站'}</label>
                      <ProSelect
                        value={seg.stopRule}
                        searchable={false}
                        ariaLabel={isEn ? 'Stopping Pattern' : '停站'}
                        onChange={(v) => patchThroughSegment(k, { stopRule: v as ThroughDraftSegment['stopRule'] })}
                        options={[
                          { value: 'all', label: isEn ? 'All stops' : '站站停' },
                          { value: 'major', label: isEn ? 'Transfers only' : '只停换乘站' },
                          { value: 'ends', label: isEn ? 'Segment end only' : '只停本段终点' }
                        ]}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
            <button type="button" className="pro-btn pro-btn--sm" onClick={appendThroughSegment}>
              {isEn ? '+ Add Segment' : '+ 追加一段'}
            </button>
            {throughDraftCheck.issues.length > 0 ? (
              <div className="pro-card__hint" style={{ color: '#b45309' }}>
                {throughDraftCheck.issues.slice(0, 3).map((msg, idx) => (
                  <div key={idx}>• {msg}</div>
                ))}
              </div>
            ) : (
              <div className="pro-card__hint">
                {isEn
                  ? `${throughDraftCheck.routeSteps.filter((st) => st.kind === 'section').length} sections, ${throughDraftCheck.routeSteps.filter((st) => st.kind === 'connection').length} track link(s). You can fine-tune stops and segment tiers after creating.`
                  : `共 ${throughDraftCheck.routeSteps.filter((st) => st.kind === 'section').length} 个区间、${throughDraftCheck.routeSteps.filter((st) => st.kind === 'connection').length} 处跨线连接。创建后可在交路卡片里逐站改停站、改各段车种。`}
              </div>
            )}
          </div>
        </Modal>
      </>
    );
  }
);

ServicePatternModals.displayName = 'ServicePatternModals';

export default ServicePatternModals;
