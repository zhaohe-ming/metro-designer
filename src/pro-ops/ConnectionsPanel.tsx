import React, { useMemo, useState } from 'react';
import { message } from 'antd';
import { Line, Section, Station } from '../types';
import { MapGraph } from '../lib/graphOps';
import { createId } from '../utils/id';
import ProNumberInput from './ProNumberInput';
import ProSelect from './ProSelect';
import { ProLanguage } from './i18n';
import { detectTerminalThroughCandidates } from './throughService';
import {
  makeCanonicalLinePairKey,
  ProOpsDocument,
  ProTrackConnection
} from './types';

export interface ConnectionsPanelProps {
  graph: MapGraph;
  lines: Line[];
  stations: Station[];
  sections: Section[];
  stationMap: Map<string, Station>;
  proOps: ProOpsDocument;
  brokenConnectionIds: Set<string>;
  language: ProLanguage;
  onCommitDoc: (updater: ProOpsDocument | ((prev: ProOpsDocument) => ProOpsDocument)) => void;
}

const ConnectionsPanel: React.FC<ConnectionsPanelProps> = ({
  graph,
  lines,
  stations,
  sections,
  stationMap,
  proOps,
  brokenConnectionIds,
  language,
  onCommitDoc
}) => {
  const isEn = language === 'en-US';

  const [connFromLineId, setConnFromLineId] = useState<string>(() => lines[0]?.id || '');
  const [connFromStationId, setConnFromStationId] = useState<string>('');
  const [connToLineId, setConnToLineId] = useState<string>(() => lines[1]?.id || lines[0]?.id || '');
  const [connToStationId, setConnToStationId] = useState<string>('');
  const [connDistanceM, setConnDistanceM] = useState<number>(180);
  const [connSpeedKmh, setConnSpeedKmh] = useState<number>(45);

  // 识别两线路在相邻车站间并行重叠的区间走廊（用于让用户清晰切换「各自独立双隧」vs「共线共轨运行」）
  const parallelOverlapCorridors = useMemo(() => {
    const pairnorm = (a: string, b: string) => (a < b ? `${a}::${b}` : `${b}::${a}`);
    const stationMapLocal = new Map(stations.map((s) => [s.id, s]));
    const lineEdgeSets = new Map<string, Map<string, [string, string]>>();
    sections.forEach((sec) => {
      let m = lineEdgeSets.get(sec.lineId);
      if (!m) {
        m = new Map();
        lineEdgeSets.set(sec.lineId, m);
      }
      m.set(pairnorm(sec.startStationId, sec.endStationId), [sec.startStationId, sec.endStationId]);
    });

    const items: Array<{
      pairKey: string;
      lineA: Line;
      lineB: Line;
      sharedSectionCount: number;
      sampleRangeText: string;
      isSharedTrack: boolean;
    }> = [];
    const activeSharedSet = new Set(proOps.sharedTrackLinePairs || []);

    for (let i = 0; i < lines.length; i += 1) {
      for (let j = i + 1; j < lines.length; j += 1) {
        const edgesA = lineEdgeSets.get(lines[i].id);
        const edgesB = lineEdgeSets.get(lines[j].id);
        if (!edgesA || !edgesB) continue;
        const commonStations = new Set<string>();
        let overlapCount = 0;
        edgesA.forEach(([u, v], ek) => {
          if (edgesB.has(ek)) {
            overlapCount += 1;
            commonStations.add(u);
            commonStations.add(v);
          }
        });
        if (overlapCount === 0) continue;
        const stNames = Array.from(commonStations)
          .map((sid) => stationMapLocal.get(sid)?.name || sid)
          .filter(Boolean);
        const sampleRangeText =
          stNames.length >= 2
            ? isEn
              ? `${stNames[0]} — ${stNames[stNames.length - 1]} (${overlapCount} shared sections)`
              : `${stNames[0]} — ${stNames[stNames.length - 1]}（重叠 ${overlapCount} 区间）`
            : isEn
              ? `${overlapCount} shared sections`
              : `重叠 ${overlapCount} 区间`;
        const pk = makeCanonicalLinePairKey(lines[i].id, lines[j].id);
        items.push({
          pairKey: pk,
          lineA: lines[i],
          lineB: lines[j],
          sharedSectionCount: overlapCount,
          sampleRangeText,
          isSharedTrack: activeSharedSet.has(pk)
        });
      }
    }
    return items;
  }, [lines, sections, stations, proOps.sharedTrackLinePairs, isEn]);

  const handleToggleSharedTrackPair = (pairKeyStr: string, lineAName: string, lineBName: string) => {
    const currentlyShared = Boolean(proOps.sharedTrackLinePairs?.includes(pairKeyStr));
    onCommitDoc((prev) => {
      const set = new Set(prev.sharedTrackLinePairs || []);
      if (set.has(pairKeyStr)) set.delete(pairKeyStr);
      else set.add(pairKeyStr);
      return {
        ...prev,
        sharedTrackLinePairs: Array.from(set)
      };
    });
    message.success(
      currentlyShared
        ? isEn
          ? `Set "${lineAName} ∥ ${lineBName}" to independent twin tunnels (separate diagrams)`
          : `已将「${lineAName} ∥ ${lineBName}」恢复为各自独立双隧（运行图互不混入）`
        : isEn
          ? `Set "${lineAName} ∥ ${lineBName}" to shared tracks (merged timetable & headway check)`
          : `已将「${lineAName} ∥ ${lineBName}」设为共线共轨运行（合并运行图与追踪检算）`
    );
  };

  // 直通候选：两线在同一站终止、进站方向对向可接续（东京式相互直通的典型形态）
  const terminalThroughCandidates = useMemo(
    () => detectTerminalThroughCandidates(graph, proOps.trackConnections),
    [graph, proOps.trackConnections]
  );

  const terminalPairKeys = useMemo(
    () =>
      new Set(
        terminalThroughCandidates.map((c) => `${c.stationId}::${makeCanonicalLinePairKey(c.lineA.id, c.lineB.id)}`)
      ),
    [terminalThroughCandidates]
  );

  const sharedJunctionCandidates = useMemo(() => {
    const stationMapLocal = new Map(stations.map((s) => [s.id, s]));
    const existingSet = new Set(
      proOps.trackConnections.map(
        (c) => `${c.fromLineId}:${c.fromStationId}->${c.toLineId}:${c.toStationId}`
      )
    );
    const items: Array<{
      stationId: string;
      stationName: string;
      lineA: Line;
      lineB: Line;
    }> = [];
    for (let i = 0; i < lines.length; i += 1) {
      for (let j = i + 1; j < lines.length; j += 1) {
        const setB = new Set(lines[j].stationIds);
        lines[i].stationIds.forEach((sid) => {
          if (!setB.has(sid)) return;
          const keyAB = `${lines[i].id}:${sid}->${lines[j].id}:${sid}`;
          const keyBA = `${lines[j].id}:${sid}->${lines[i].id}:${sid}`;
          if (existingSet.has(keyAB) || existingSet.has(keyBA)) return;
          if (terminalPairKeys.has(`${sid}::${makeCanonicalLinePairKey(lines[i].id, lines[j].id)}`)) return;
          const st = stationMapLocal.get(sid);
          if (st) {
            items.push({
              stationId: sid,
              stationName: st.name,
              lineA: lines[i],
              lineB: lines[j]
            });
          }
        });
      }
    }
    return items;
  }, [lines, stations, proOps.trackConnections, terminalPairKeys]);

  const handleQuickAddSameStationJunction = (stationId: string, stationName: string, lineA: Line, lineB: Line) => {
    const conn: ProTrackConnection = {
      id: createId(),
      name: `${stationName} (${lineA.name}⇄${lineB.name})`,
      kind: 'same_station_junction',
      fromLineId: lineA.id,
      fromStationId: stationId,
      toLineId: lineB.id,
      toStationId: stationId,
      fromStationNameHint: stationName,
      toStationNameHint: stationName,
      distanceMeters: 180,
      speedLimitKmh: 45,
      bidirectional: true
    };
    onCommitDoc((prev) => ({
      ...prev,
      trackConnections: [...prev.trackConnections, conn]
    }));
    message.success(
      isEn ? `Enabled track junction "${conn.name}"` : `已启用跨线道岔「${conn.name}」`
    );
  };

  const handleCreateCustomConnection = () => {
    if (!connFromLineId || !connFromStationId || !connToLineId || !connToStationId) {
      message.warning(
        isEn
          ? 'Select both origin and target lines and stations'
          : '请完整选择跨线连接的两端线路与车站'
      );
      return;
    }
    if (connFromLineId === connToLineId && connFromStationId === connToStationId) {
      message.warning(
        isEn
          ? 'Both ends cannot be the same station on the same line'
          : '跨线连接两端不能是同一条线路的同一车站'
      );
      return;
    }
    const stationMapLocal = new Map(stations.map((s) => [s.id, s]));
    const lineMapLocal = new Map(lines.map((l) => [l.id, l]));
    const sFrom = stationMapLocal.get(connFromStationId);
    const sTo = stationMapLocal.get(connToStationId);
    const lFrom = lineMapLocal.get(connFromLineId);
    const lTo = lineMapLocal.get(connToLineId);
    const isSameSt = connFromStationId === connToStationId;
    const conn: ProTrackConnection = {
      id: createId(),
      name: isSameSt
        ? `${sFrom?.name || ''} (${lFrom?.name || ''}⇄${lTo?.name || ''})`
        : isEn
          ? `${sFrom?.name || ''}—${sTo?.name || ''} Link`
          : `${sFrom?.name || ''}—${sTo?.name || ''} 联络线`,
      kind: isSameSt ? 'same_station_junction' : 'inter_station_link',
      fromLineId: connFromLineId,
      fromStationId: connFromStationId,
      toLineId: connToLineId,
      toStationId: connToStationId,
      fromStationNameHint: sFrom?.name,
      toStationNameHint: sTo?.name,
      distanceMeters: Math.max(15, Math.round(connDistanceM || 180)),
      speedLimitKmh: Math.max(15, Math.min(200, Math.round(connSpeedKmh || 45))),
      bidirectional: true
    };
    onCommitDoc((prev) => ({
      ...prev,
      trackConnections: [...prev.trackConnections, conn]
    }));
    message.success(
      isEn ? `Added track connection "${conn.name}"` : `已添加轨行连接「${conn.name}」`
    );
  };

  return (
    <>
      <div className="pro-card">
        <div className="pro-card__title">
          <span>{isEn ? 'Parallel Sections: Twin Tunnels vs Shared Tracks' : '并行重叠区间：独立双隧 vs 共线共轨'}</span>
        </div>
        <div className="pro-card__hint">
          {isEn ? (
            <>
              Lines sharing adjacent stations default to <strong>Independent Twin Tunnels</strong>{' '}
              (separate diagrams). Switch to <strong>Shared Tracks</strong> for lines sharing one track pair
              to merge timetables and headway checks.
            </>
          ) : (
            <>
              两条线路经过相同相邻车站时，默认按<strong>「各自独立双隧」</strong>
              隔离铺画（互不混入对方运行图）；若现实中共用同一对轨道（如上海3/4号线），可切换为
              <strong>「共线共轨」</strong>合并检算。
            </>
          )}
        </div>
        {parallelOverlapCorridors.length === 0 ? (
          <div className="pro-card__hint" style={{ opacity: 0.78 }}>
            {isEn
              ? 'No parallel overlapping sections between lines in this network.'
              : '当前线网暂无两线并行重叠区间。'}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {parallelOverlapCorridors.map((item) => (
              <div key={item.pairKey} className="pro-visit-row" style={{ gap: 8 }}>
                <div
                  className="pro-visit-row__left"
                  style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 1 }}
                >
                  <span className="pro-visit-row__name">
                    {item.lineA.name} ∥ {item.lineB.name}
                  </span>
                  <span style={{ fontSize: 10, color: 'var(--color-text-muted)' }}>
                    {item.sampleRangeText}
                  </span>
                </div>
                <button
                  type="button"
                  className={`pro-btn pro-btn--sm${item.isSharedTrack ? ' pro-btn--primary' : ''}`}
                  style={{ flexShrink: 0 }}
                  onClick={() =>
                    handleToggleSharedTrackPair(
                      item.pairKey,
                      item.lineA.name,
                      item.lineB.name
                    )
                  }
                >
                  {item.isSharedTrack
                    ? isEn
                      ? 'Shared Tracks'
                      : '共线共轨'
                    : isEn
                      ? 'Twin Tunnels'
                      : '独立双隧'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="pro-card">
        <div className="pro-card__title">
          <span>{isEn ? 'Inter-Line Track Connections' : '跨线物理轨行连接'}</span>
        </div>
        <div className="pro-card__hint">
          {isEn
            ? 'Passenger interchange stations are not track-connected by default. Add a junction or connecting track before scheduling through-running trains.'
            : '共站换乘默认无轨道连通；仅添加跨线道岔或联络线后，方可编排跨线直通列车。'}
        </div>

        {terminalThroughCandidates.length > 0 && (
          <>
            <div className="pro-card__hint" style={{ fontWeight: 600, color: 'var(--color-text)' }}>
              {isEn
                ? `Through-service candidates: aligned terminals (${terminalThroughCandidates.length})`
                : `直通候选：两线在同一站终止、方向能接续（${terminalThroughCandidates.length}）`}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {terminalThroughCandidates.slice(0, 12).map((cand) => (
                <button
                  key={`term_${cand.stationId}_${cand.lineA.id}_${cand.lineB.id}`}
                  type="button"
                  className="pro-btn pro-btn--sm"
                  style={{ justifyContent: 'space-between' }}
                  title={
                    isEn
                      ? `Both lines terminate at "${cand.stationName}" at ${cand.angleDeg}° — direct through-running without reversal`
                      : `两线均以「${cand.stationName}」为终点，进站方向夹角 ${cand.angleDeg}°，无需折返即可贯通`
                  }
                  onClick={() =>
                    handleQuickAddSameStationJunction(cand.stationId, cand.stationName, cand.lineA, cand.lineB)
                  }
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {cand.stationName}
                    {isEn ? ': ' : '：'}
                    {cand.lineA.name} ⇄ {cand.lineB.name}
                    <span style={{ color: 'var(--color-text-muted)', marginLeft: 6 }}>{cand.angleDeg}°</span>
                  </span>
                  <span style={{ color: 'var(--color-primary-600)', flexShrink: 0 }}>
                    {isEn ? '+ Enable' : '+ 启用'}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}

        {sharedJunctionCandidates.length > 0 && (
          <>
            <div className="pro-card__hint" style={{ fontWeight: 600, color: 'var(--color-text)' }}>
              {isEn
                ? 'Other shared stations (one-click track junction):'
                : '其他共站枢纽（一键启用同站道岔）：'}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {sharedJunctionCandidates.slice(0, 8).map((cand, idx) => (
                <button
                  key={`${cand.stationId}_${idx}`}
                  type="button"
                  className="pro-btn pro-btn--sm"
                  style={{ justifyContent: 'space-between' }}
                  onClick={() =>
                    handleQuickAddSameStationJunction(
                      cand.stationId,
                      cand.stationName,
                      cand.lineA,
                      cand.lineB
                    )
                  }
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {cand.stationName}
                    {isEn ? ': ' : '：'}
                    {cand.lineA.name} ⇄ {cand.lineB.name}
                  </span>
                  <span style={{ color: 'var(--color-primary-600)', flexShrink: 0 }}>
                    {isEn ? '+ Enable' : '+ 启用'}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="pro-card">
        <div className="pro-card__title">
          <span>{isEn ? 'Custom Junction / Connecting Track' : '自定义道岔 / 联络线'}</span>
        </div>
        <div className="pro-field-row">
          <div className="pro-field">
            <label>{isEn ? 'From Line' : '引出线路'}</label>
            <ProSelect
              value={connFromLineId}
              ariaLabel={isEn ? 'From Line' : '引出线路'}
              onChange={(v) => {
                setConnFromLineId(v);
                const l = lines.find((item) => item.id === v);
                setConnFromStationId(l?.stationIds[0] || '');
              }}
              options={lines.map((l) => ({ value: l.id, label: l.name }))}
            />
          </div>
          <div className="pro-field">
            <label>{isEn ? 'From Station' : '引出车站'}</label>
            <ProSelect
              value={connFromStationId}
              placeholder={isEn ? 'Select station' : '请选择车站'}
              ariaLabel={isEn ? 'From Station' : '引出车站'}
              onChange={(v) => setConnFromStationId(v)}
              options={(lines.find((l) => l.id === connFromLineId)?.stationIds || []).map((sid) => ({
                value: sid,
                label: stationMap.get(sid)?.name || sid
              }))}
            />
          </div>
        </div>

        <div className="pro-field-row">
          <div className="pro-field">
            <label>{isEn ? 'To Line' : '接入线路'}</label>
            <ProSelect
              value={connToLineId}
              ariaLabel={isEn ? 'To Line' : '接入线路'}
              onChange={(v) => {
                setConnToLineId(v);
                const l = lines.find((item) => item.id === v);
                setConnToStationId(l?.stationIds[0] || '');
              }}
              options={lines.map((l) => ({ value: l.id, label: l.name }))}
            />
          </div>
          <div className="pro-field">
            <label>{isEn ? 'To Station' : '接入车站'}</label>
            <ProSelect
              value={connToStationId}
              placeholder={isEn ? 'Select station' : '请选择车站'}
              ariaLabel={isEn ? 'To Station' : '接入车站'}
              onChange={(v) => setConnToStationId(v)}
              options={(lines.find((l) => l.id === connToLineId)?.stationIds || []).map((sid) => ({
                value: sid,
                label: stationMap.get(sid)?.name || sid
              }))}
            />
          </div>
        </div>

        <div className="pro-field-row">
          <div className="pro-field">
            <label>{isEn ? 'Track Length' : '轨道长度'}</label>
            <ProNumberInput
              value={connDistanceM}
              min={15}
              max={30000}
              unitSuffix={isEn ? 'm' : '米'}
              onChange={setConnDistanceM}
            />
          </div>
          <div className="pro-field">
            <label>{isEn ? 'Speed Limit' : '连接限速'}</label>
            <ProNumberInput
              value={connSpeedKmh}
              min={15}
              max={160}
              unitSuffix="km/h"
              onChange={setConnSpeedKmh}
            />
          </div>
        </div>

        <button
          type="button"
          className="pro-btn pro-btn--primary"
          onClick={handleCreateCustomConnection}
        >
          {isEn ? '+ Add Track Connection' : '+ 添加轨行连接'}
        </button>
      </div>

      {proOps.trackConnections.length > 0 && (
        <div className="pro-card">
          <div className="pro-card__title">
            <span>
              {isEn
                ? `Active Connections (${proOps.trackConnections.length})`
                : `已启用连接（${proOps.trackConnections.length}）`}
            </span>
          </div>
          {proOps.trackConnections.map((conn) => {
            const isBroken = brokenConnectionIds.has(conn.id);
            return (
              <div key={conn.id} className="pro-visit-row">
                <div
                  className="pro-visit-row__left"
                  style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 1 }}
                >
                  <span className="pro-visit-row__name">{conn.name}</span>
                  <span
                    style={{
                      fontSize: 10,
                      color: isBroken ? '#d97706' : 'var(--color-text-muted)'
                    }}
                  >
                    {isBroken
                      ? isEn
                        ? 'Endpoints changed'
                        : '两端车站已变动'
                      : isEn
                        ? `${conn.distanceMeters}m · max ${conn.speedLimitKmh} km/h`
                        : `${conn.distanceMeters}m · 限速 ${conn.speedLimitKmh}km/h`}
                  </span>
                </div>
                <button
                  type="button"
                  className="pro-btn pro-btn--sm pro-btn--danger"
                  onClick={() =>
                    onCommitDoc((prev) => ({
                      ...prev,
                      trackConnections: prev.trackConnections.filter((c) => c.id !== conn.id)
                    }))
                  }
                >
                  {isEn ? 'Remove' : '移除'}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
};

export default ConnectionsPanel;
