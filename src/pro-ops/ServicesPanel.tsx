import React from 'react';
import { isJunctionStation, Line, Station } from '../types';
import ProNumberInput from './ProNumberInput';
import ProSelect from './ProSelect';
import {
  getServiceCategoryLabel,
  getStationDisplayLabel,
  getStationTypeInfo,
  ProLanguage
} from './i18n';
import { ServiceKinematicsResult } from './kinematics';
import { LineRouteVariant, ReconcileProOpsResult } from './reconcile';
import { isSameLineContinuation } from './throughService';
import {
  ProOpsDocument,
  ProServiceCategory,
  ProServicePattern,
  ProServiceSegment,
  ProStationType,
  resolveStationCapability,
  SERVICE_CATEGORY_ORDER,
  STATION_TYPE_ORDER,
  stationCanOvertake
} from './types';

export interface ServicesPanelProps {
  lines: Line[];
  lineMap: Map<string, Line>;
  stationMap: Map<string, Station>;
  proOps: ProOpsDocument;
  validations: ReconcileProOpsResult['validations'];
  kinematicsMap: Record<string, ServiceKinematicsResult>;
  language: ProLanguage;
  targetLineId: string;
  onChangeTargetLineId: (lineId: string) => void;
  lineVariants: LineRouteVariant[];
  targetVariantKey: string;
  onChangeTargetVariantKey: (key: string) => void;
  missingLocalLines: Line[];
  selectedPatternId: string | null;
  activePattern: ProServicePattern | null;
  onSelectPattern: (patternId: string) => void;
  onCommitDoc: (updater: ProOpsDocument | ((prev: ProOpsDocument) => ProOpsDocument)) => void;
  onBootstrapAllLinesLocal: () => void;
  onAddLocalPattern: () => void;
  onAddExpressPattern: () => void;
  onOpenShortTurnBuilder: () => void;
  onOpenThroughRunningBuilder: () => void;
  onReversePattern: (pattern: ProServicePattern) => void;
  onRepairBrokenPattern: (pattern: ProServicePattern) => void;
  onAutoOptimizeOffset: (pattern: ProServicePattern) => void;
  onPatchPatternSegment: (patternId: string, segIdx: number, patch: Partial<ProServiceSegment>) => void;
  onToggleStepStop: (patternId: string, stepIndex: number) => void;
  onSetStationType: (stationId: string, nextType: ProStationType) => void;
}

const ServicesPanel: React.FC<ServicesPanelProps> = ({
  lines,
  lineMap,
  stationMap,
  proOps,
  validations,
  kinematicsMap,
  language,
  targetLineId,
  onChangeTargetLineId,
  lineVariants,
  targetVariantKey,
  onChangeTargetVariantKey,
  missingLocalLines,
  selectedPatternId,
  activePattern,
  onSelectPattern,
  onCommitDoc,
  onBootstrapAllLinesLocal,
  onAddLocalPattern,
  onAddExpressPattern,
  onOpenShortTurnBuilder,
  onOpenThroughRunningBuilder,
  onReversePattern,
  onRepairBrokenPattern,
  onAutoOptimizeOffset,
  onPatchPatternSegment,
  onToggleStepStop,
  onSetStationType
}) => {
  const isEn = language === 'en-US';

  return (
    <>
      {proOps.servicePatterns.length === 0 && lines.length > 0 && (
        <div className="pro-card">
          <div className="pro-card__title">
            <span>{isEn ? 'Quick Start Service Patterns' : '快速开启运行体系'}</span>
          </div>
          <div className="pro-card__hint">
            {isEn
              ? 'Express, short-turn, and through-running services attach as separate patterns without adding physical lines.'
              : '越站快车、大小交路与跨线直通均作为独立交路挂载，不增加物理线路数。'}
          </div>
          <button
            type="button"
            className="pro-btn pro-btn--primary"
            onClick={onBootstrapAllLinesLocal}
          >
            {isEn ? 'Generate local service for all lines' : '一键生成各线普通车'}
          </button>
        </div>
      )}

      <div className="pro-card">
        <div className="pro-card__title">
          <span>{isEn ? 'New Service Pattern' : '新建运行交路'}</span>
        </div>
        <div className="pro-field">
          <label>{isEn ? 'Base Physical Line' : '基准物理线路'}</label>
          <ProSelect
            value={targetLineId}
            onChange={(v) => onChangeTargetLineId(v)}
            ariaLabel={isEn ? 'Base Physical Line' : '基准物理线路'}
            options={lines.map((l) => ({
              value: l.id,
              label: isEn
                ? `${l.name} (${l.stationIds.length} stops)`
                : `${l.name}（${l.stationIds.length}站）`
            }))}
          />
        </div>
        {lineVariants.length > 1 && (
          <div className="pro-field">
            <label>{isEn ? 'Corridor Path (Trunk / Branch / Segment)' : '走廊路径（主支线 / 独立区段）'}</label>
            <ProSelect
              value={targetVariantKey}
              onChange={(v) => onChangeTargetVariantKey(v)}
              ariaLabel={isEn ? 'Corridor Path' : '走廊路径'}
              options={lineVariants.map((v) => ({
                value: v.key,
                label: v.label
              }))}
            />
          </div>
        )}
        <div className="pro-quick-grid">
          <button type="button" className="pro-btn" onClick={onAddLocalPattern}>
            {isEn ? '+ All-Stop Local' : '+ 全程普通车'}
          </button>
          <button type="button" className="pro-btn" onClick={onAddExpressPattern}>
            {isEn ? '+ Express' : '+ 大站快车'}
          </button>
          <button type="button" className="pro-btn" onClick={onOpenShortTurnBuilder}>
            {isEn ? '+ Short / Loop' : '+ 区间 / 环行'}
          </button>
          <button
            type="button"
            className="pro-btn"
            onClick={onOpenThroughRunningBuilder}
            title={
              isEn
                ? 'Through-running across lines or mid-route service tier change (Ltd Exp → Express → Local)'
                : '跨线直通、或在途中变更车种（特急 → 急行 → 各停）'
            }
          >
            {isEn ? '+ Multi-Segment' : '+ 多段直通'}
          </button>
        </div>
        {proOps.servicePatterns.length > 0 && missingLocalLines.length > 0 && (
          <button
            type="button"
            className="pro-btn"
            style={{ width: '100%' }}
            onClick={onBootstrapAllLinesLocal}
            title={
              isEn
                ? 'Add default local service for physical lines that do not yet have one'
                : '为尚未配置普通车交路的物理线路批量补齐普通车，已配置普通车的线路会自动跳过'
            }
          >
            {isEn
              ? `Fill Local for Remaining ${missingLocalLines.length} Line(s)`
              : `一键补齐其余 ${missingLocalLines.length} 线普通车`}
          </button>
        )}
      </div>

      {proOps.servicePatterns.length > 0 && (
        <div className="pro-card">
          <div className="pro-card__title">
            <span>
              {isEn
                ? `Service Patterns (${proOps.servicePatterns.length})`
                : `已编排交路（${proOps.servicePatterns.length}）`}
            </span>
          </div>
          <div className="pro-pattern-list">
            {proOps.servicePatterns.map((p) => {
              const val = validations[p.id];
              const kin = kinematicsMap[p.id];
              const isBroken = val?.status === 'broken';
              const isSel = p.id === selectedPatternId;
              return (
                <div
                  key={p.id}
                  className={`pro-pattern-item${isSel ? ' is-selected' : ''}${
                    isBroken ? ' is-broken' : ''
                  }`}
                  onClick={() => onSelectPattern(p.id)}
                >
                  <div className="pro-pattern-item__top">
                    <span className="pro-code-pill" style={{ background: p.color }}>
                      {p.code}
                    </span>
                    <span className="pro-pattern-item__name">{p.name}</span>
                    {isBroken ? (
                      <span className="pro-status-tag pro-status-tag--broken">
                        {isEn ? 'Broken' : '断链待修复'}
                      </span>
                    ) : null}
                  </div>
                  {!isBroken && kin ? (
                    <div className="pro-pattern-item__metrics">
                      <span>
                        {isEn
                          ? `Every ${(p.headwaySec / 60).toFixed(1).replace(/\.0$/, '')}m`
                          : `每 ${(p.headwaySec / 60).toFixed(1).replace(/\.0$/, '')} 分`}
                      </span>
                      <span>
                        {isEn
                          ? `${(kin.oneWayTravelSec / 60).toFixed(1)} min`
                          : `${(kin.oneWayTravelSec / 60).toFixed(1)} 分`}
                      </span>
                      <span>{kin.commercialSpeedKmh} km/h</span>
                      <span>
                        {isEn ? `${kin.activeTrains} trains` : `配车 ${kin.activeTrains} 列`}
                      </span>
                    </div>
                  ) : (
                    <div className="pro-pattern-item__metrics" style={{ color: '#d97706' }}>
                      <span>
                        {val?.issues[0]?.message ||
                          (isEn ? 'Topology changed; click to repair' : '区间拓扑已变更，点击修复')}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {activePattern && (() => {
        const val = validations[activePattern.id];
        const kin = kinematicsMap[activePattern.id];
        const isBroken = val?.status === 'broken';
        const autoOvertakeOn =
          typeof activePattern.autoOvertake === 'boolean'
            ? activePattern.autoOvertake
            : activePattern.category === 'local' || activePattern.category === 'short_turn';

        return (
          <div className={`pro-card${isBroken ? ' pro-card--warn' : ''}`}>
            <div className="pro-card__title">
              <span>{isEn ? 'Pattern Settings & Stops' : '交路参数与停靠'}</span>
              <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                <button
                  type="button"
                  className="pro-btn pro-btn--sm"
                  onClick={() => onReversePattern(activePattern)}
                  title={isEn ? 'Reverse running direction' : '反转上下行方向'}
                >
                  {isEn ? 'Reverse' : '反转'}
                </button>
                <button
                  type="button"
                  className="pro-btn pro-btn--sm pro-btn--danger"
                  onClick={() => {
                    onCommitDoc((prev) => ({
                      ...prev,
                      servicePatterns: prev.servicePatterns.filter(
                        (item) => item.id !== activePattern.id
                      )
                    }));
                  }}
                >
                  {isEn ? 'Delete' : '删除'}
                </button>
              </div>
            </div>

            {isBroken && val && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div className="pro-card__hint" style={{ color: '#b45309', fontWeight: 600 }}>
                  {isEn
                    ? 'Topology edits broke this route (preserved without silent deletion):'
                    : '检测到线网拓扑修改导致断链（未静默删除交路）：'}
                </div>
                {val.issues.slice(0, 3).map((iss, idx) => (
                  <div key={idx} className="pro-card__hint" style={{ color: '#b45309' }}>
                    • {iss.message}
                  </div>
                ))}
                <button
                  type="button"
                  className="pro-btn pro-btn--primary pro-btn--sm"
                  onClick={() => onRepairBrokenPattern(activePattern)}
                >
                  {isEn ? 'Reconnect Along Current Line' : '沿当前线路首尾重新接续'}
                </button>
              </div>
            )}

            <div className="pro-field-row">
              <div className="pro-field">
                <label>{isEn ? 'Pattern Name' : '交路名称'}</label>
                <input
                  className="pro-input"
                  value={activePattern.name}
                  onChange={(e) => {
                    const valStr = e.target.value;
                    onCommitDoc((prev) => ({
                      ...prev,
                      servicePatterns: prev.servicePatterns.map((p) =>
                        p.id === activePattern.id ? { ...p, name: valStr } : p
                      )
                    }));
                  }}
                />
              </div>
              <div className="pro-field">
                <label>{isEn ? 'Tier Code' : '种别简称'}</label>
                <input
                  className="pro-input"
                  maxLength={8}
                  value={activePattern.code}
                  onChange={(e) => {
                    const valStr = e.target.value;
                    onCommitDoc((prev) => ({
                      ...prev,
                      servicePatterns: prev.servicePatterns.map((p) =>
                        p.id === activePattern.id ? { ...p, code: valStr } : p
                      )
                    }));
                  }}
                />
              </div>
            </div>

            <div className="pro-field-row">
              <div className="pro-field">
                <label>{isEn ? 'Headway' : '发车间隔'}</label>
                <ProNumberInput
                  value={activePattern.headwaySec}
                  min={60}
                  max={3600}
                  unitSuffix={isEn ? 's' : '秒'}
                  onChange={(sec) => {
                    onCommitDoc((prev) => ({
                      ...prev,
                      servicePatterns: prev.servicePatterns.map((p) =>
                        p.id === activePattern.id ? { ...p, headwaySec: sec } : p
                      )
                    }));
                  }}
                />
              </div>
              <div className="pro-field">
                <label>{isEn ? 'Phase Offset' : '首班相位偏移'}</label>
                <ProNumberInput
                  value={activePattern.firstDepartureOffsetSec || 0}
                  min={0}
                  max={3599}
                  allowZero
                  unitSuffix={isEn ? 's' : '秒'}
                  onChange={(offset) => {
                    onCommitDoc((prev) => ({
                      ...prev,
                      servicePatterns: prev.servicePatterns.map((p) =>
                        p.id === activePattern.id
                          ? { ...p, firstDepartureOffsetSec: offset }
                          : p
                      )
                    }));
                  }}
                />
              </div>
            </div>

            <div className="pro-quick-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
              <button
                type="button"
                className={`pro-btn pro-btn--sm${activePattern.bidirectional ? ' pro-btn--primary' : ''}`}
                onClick={() =>
                  onCommitDoc((prev) => ({
                    ...prev,
                    servicePatterns: prev.servicePatterns.map((p) =>
                      p.id === activePattern.id ? { ...p, bidirectional: !p.bidirectional } : p
                    )
                  }))
                }
                title={
                  isEn
                    ? 'When enabled, schedules both directions (both inner & outer loops); off = one-way'
                    : '开启后同时铺画上下行（环线同时铺画顺时针内环与逆时针外环）；关闭则为单向环行或单向车'
                }
              >
                {activePattern.bidirectional
                  ? isEn
                    ? 'Two-way'
                    : '双向对开'
                  : isEn
                    ? 'One-way'
                    : '单向开行'}
              </button>
              <button
                type="button"
                className="pro-btn pro-btn--sm"
                onClick={() => onAutoOptimizeOffset(activePattern)}
                title={
                  isEn
                    ? 'Automatically find the departure phase offset that minimizes timetable conflicts and holds'
                    : '自动搜索最小化运行图追踪冲突与待避延时的首班发车错峰秒数'
                }
              >
                {isEn ? 'Auto Phase' : '智能错峰'}
              </button>
              <button
                type="button"
                className={`pro-btn pro-btn--sm${autoOvertakeOn ? ' pro-btn--primary' : ''}`}
                onClick={() =>
                  onCommitDoc((prev) => ({
                    ...prev,
                    servicePatterns: prev.servicePatterns.map((p) =>
                      p.id === activePattern.id ? { ...p, autoOvertake: !autoOvertakeOn } : p
                    )
                  }))
                }
                title={
                  isEn
                    ? 'When enabled, trains on this pattern hold at passing-loop stations to let faster trains overtake'
                    : '开启后，该交路列车在设有越行配线的车站被后方快车追近时会自动延长停站让行'
                }
              >
                {autoOvertakeOn
                  ? isEn
                    ? 'Auto Yield'
                    : '自动让行'
                  : isEn
                    ? 'No Yield'
                    : '不让行'}
              </button>
            </div>

            {activePattern.segments && activePattern.segments.length > 0 && (
              <div className="pro-segment-list">
                <div className="pro-card__hint" style={{ fontWeight: 600, color: 'var(--color-text)' }}>
                  {isEn
                    ? `Segments (${activePattern.segments.length})`
                    : `分段车种（${activePattern.segments.length} 段）`}
                </div>
                {activePattern.segments.map((sg, idx) => {
                  const prevSg = idx > 0 ? activePattern.segments![idx - 1] : null;
                  const via = prevSg
                    ? isSameLineContinuation(prevSg, sg)
                      ? isEn
                        ? 'Same-line tier change'
                        : '同线变更车种'
                      : `${isEn ? 'Via ' : '经 '}${
                          proOps.trackConnections.find((c) => c.id === sg.viaConnectionId)
                            ?.name || (isEn ? 'Track link' : '跨线连接')
                        }`
                    : isEn
                      ? 'Origin'
                      : '始发';
                  return (
                    <div key={`pseg_${idx}`} className="pro-segment-row">
                      <div className="pro-segment-row__meta">
                        <span style={{ color: lineMap.get(sg.lineId)?.color, fontWeight: 700 }}>
                          {lineMap.get(sg.lineId)?.name || sg.lineId}
                        </span>{' '}
                        {stationMap.get(sg.fromStationId)?.name || sg.fromStationNameHint} →{' '}
                        {stationMap.get(sg.toStationId)?.name || sg.toStationNameHint}
                        <span className="pro-segment-row__via">
                          {via} ·{' '}
                          {sg.stopMode === 'all'
                            ? isEn
                              ? 'All stops'
                              : '站站停'
                            : isEn
                              ? `${sg.stopStationIds.length} stops`
                              : `停 ${sg.stopStationIds.length} 站`}
                        </span>
                      </div>
                      <div className="pro-segment-row__edit">
                        <input
                          className="pro-input"
                          maxLength={8}
                          value={sg.code}
                          onChange={(e) => onPatchPatternSegment(activePattern.id, idx, { code: e.target.value })}
                        />
                        <ProSelect
                          value={sg.category}
                          searchable={false}
                          ariaLabel={isEn ? 'Segment service category' : '分段车种类别'}
                          onChange={(v) =>
                            onPatchPatternSegment(activePattern.id, idx, { category: v as ProServiceCategory })
                          }
                          options={SERVICE_CATEGORY_ORDER.map((c) => ({
                            value: c,
                            label: getServiceCategoryLabel(c, language)
                          }))}
                        />
                        <button
                          type="button"
                          className="pro-btn pro-btn--sm"
                          title={isEn ? 'Set segment to all-stop' : '本段改为站站停'}
                          disabled={sg.stopMode === 'all'}
                          onClick={() =>
                            onPatchPatternSegment(activePattern.id, idx, { stopMode: 'all', stopStationIds: [] })
                          }
                        >
                          {isEn ? 'All-stop' : '站站停'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {!isBroken && kin && kin.visits.length >= 2 && (
              <>
                <div className="pro-card__hint">
                  {isEn ? 'Total ' : '全程 '}
                  <strong>{kin.totalDistanceKm} km</strong> · {isEn ? 'Run ' : '纯运行 '}
                  <strong>
                    {(kin.pureRunSec / 60).toFixed(1)} {isEn ? 'm' : '分'}
                  </strong>{' '}
                  + {isEn ? 'Dwell ' : '停站 '}
                  <strong>
                    {(kin.totalIntermediateDwellSec / 60).toFixed(1)} {isEn ? 'm' : '分'}
                  </strong>{' '}
                  · {isEn ? 'Cap ' : '运能 '}
                  <strong>
                    {kin.hourlyCapacityPphpd.toLocaleString()} {isEn ? 'pphpd' : '人/h'}
                  </strong>
                </div>
                <div className="pro-visit-list">
                  <div className="pro-visit-row">
                    <div className="pro-visit-row__left">
                      <span className="pro-visit-row__idx">1</span>
                      <span className="pro-visit-row__name">{kin.visits[0].stationName}</span>
                    </div>
                    <span className="pro-stop-toggle is-endpoint">
                      {isEn ? "Orig 0.0'" : "始发 0.0'"}
                    </span>
                  </div>

                  {activePattern.routeSteps.map((step, sIdx) => {
                    const segs = activePattern.segments;
                    const segIdx = step.segmentIndex;
                    const segHeader =
                      segs && typeof segIdx === 'number' && segs[segIdx] &&
                      (sIdx === 0 || activePattern.routeSteps[sIdx - 1].segmentIndex !== segIdx) ? (
                        <div key={`seg_head_${sIdx}`} className="pro-visit-seg-head">
                          <span className="pro-code-pill" style={{ background: activePattern.color }}>
                            {segs[segIdx].code}
                          </span>
                          <span>
                            {isEn ? `Seg ${segIdx + 1}` : `第 ${segIdx + 1} 段`} ·{' '}
                            {lineMap.get(segs[segIdx].lineId)?.name || segs[segIdx].lineId} ·{' '}
                            {getServiceCategoryLabel(segs[segIdx].category, language)}
                          </span>
                        </div>
                      ) : null;
                    const stepRow = (() => {
                      const isSameStJunction =
                        step.kind === 'connection' && step.fromStationId === step.toStationId;
                      if (isSameStJunction) {
                        const toL = lineMap.get(step.toLineId);
                        return (
                          <div key={`step_junc_${sIdx}`} className="pro-visit-row">
                            <div className="pro-visit-row__left">
                              <span className="pro-visit-row__idx">⇄</span>
                              <span className="pro-visit-row__name" style={{ color: '#0284c7' }}>
                                {isEn
                                  ? `Switch to ${toL?.name || step.toLineId}`
                                  : `道岔转入 ${toL?.name || step.toLineId}`}
                              </span>
                            </div>
                            <span className="pro-stop-toggle is-endpoint">
                              {isEn ? 'Track link' : '跨线轨行'}
                            </span>
                          </div>
                        );
                      }

                      const stName =
                        stationMap.get(step.toStationId)?.name ||
                        step.toStationNameHint ||
                        step.toStationId;
                      const isLast = sIdx === activePattern.routeSteps.length - 1;
                      const matchedSeg = kin.segments.find((sg) => sg.stepIndex === sIdx);
                      const visitTiming = matchedSeg ? kin.visits[matchedSeg.toVisitIndex] : undefined;

                      return (
                        <div key={`step_visit_${sIdx}`} className="pro-visit-row">
                          <div className="pro-visit-row__left">
                            <span className="pro-visit-row__idx">{sIdx + 2}</span>
                            <span className="pro-visit-row__name">{stName}</span>
                          </div>
                          {isLast ? (
                            <span className="pro-stop-toggle is-endpoint">
                              {isEn ? 'Term ' : '终到 '}
                              {visitTiming ? `${(visitTiming.arrivalSec / 60).toFixed(1)}'` : ''}
                            </span>
                          ) : (
                            <button
                              type="button"
                              className={`pro-stop-toggle ${step.stopAtEnd ? 'is-stop' : 'is-pass'}`}
                              onClick={() => onToggleStepStop(activePattern.id, sIdx)}
                            >
                              {step.stopAtEnd
                                ? `${isEn ? '● Stop ' : '● 停靠 '}${visitTiming ? `${(visitTiming.arrivalSec / 60).toFixed(1)}'` : ''}`
                                : `${isEn ? '○ Pass ' : '○ 越站 '}${visitTiming?.passSpeedKmh ? `${Math.round(visitTiming.passSpeedKmh)}km/h` : ''}`}
                            </button>
                          )}
                        </div>
                      );
                    })();
                    return segHeader ? (
                      <React.Fragment key={`step_frag_${sIdx}`}>
                        {segHeader}
                        {stepRow}
                      </React.Fragment>
                    ) : (
                      stepRow
                    );
                  })}
                </div>
              </>
            )}
          </div>
        );
      })()}

      {activePattern && (() => {
        const kin = kinematicsMap[activePattern.id];
        if (!kin || kin.visits.length < 2) return null;
        const seen = new Set<string>();
        const rows = kin.visits.filter((v) => {
          if (seen.has(v.stationId)) return false;
          seen.add(v.stationId);
          return !isJunctionStation(stationMap.get(v.stationId));
        });
        const passingCount = rows.filter((v) => stationCanOvertake(proOps.stationProfiles[v.stationId])).length;
        return (
          <div className="pro-card">
            <div className="pro-card__title">
              <span>{isEn ? 'Station Layouts (Passing / Turnback)' : '沿线站型（越行 / 折返配线）'}</span>
              <span className="pro-sider-header__badge">
                {isEn ? `${passingCount} overtaking` : `可越行 ${passingCount} 站`}
              </span>
            </div>
            <div className="pro-card__hint">
              {isEn
                ? 'Locals auto-hold only at overtaking stations; center-through stations require express trains to pass non-stop.'
                : '慢车只在「可越行」站型的车站自动待避；带中间通过线的车站要求快车通过不停。'}
            </div>
            <div className="pro-station-type-list">
              {rows.map((v) => {
                const cap = resolveStationCapability(proOps.stationProfiles[v.stationId]);
                return (
                  <div key={`stype_${v.stationId}`} className="pro-visit-row" style={{ gap: 6 }}>
                    <div className="pro-visit-row__left">
                      <span className={`pro-stype-dot${cap.canOvertake ? ' is-on' : ''}`} />
                      <span className="pro-visit-row__name">{v.stationName}</span>
                    </div>
                    <ProSelect
                      compact
                      searchable={false}
                      value={cap.stationType}
                      title={getStationDisplayLabel(cap.stationType, cap.turnback, language)}
                      ariaLabel={`${v.stationName} ${isEn ? 'station layout' : '站型'}`}
                      onChange={(nextVal) => onSetStationType(v.stationId, nextVal as ProStationType)}
                      options={STATION_TYPE_ORDER.map((t) => ({
                        value: t,
                        label: getStationTypeInfo(t, language).shortLabel
                      }))}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}
    </>
  );
};

export default ServicesPanel;
