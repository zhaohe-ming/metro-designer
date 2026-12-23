import React from 'react';
import { Line } from '../types';
import ElasticCapsuleTabs from '../components/ElasticCapsuleTabs';
import MareyChartView from './MareyChartView';
import ProSelect from './ProSelect';
import { ProLanguage } from './i18n';
import { CorridorDiagramModel } from './corridorDiagram';
import { formatClockSec, MareyDiagramModel, TimetableSolveResult } from './timetable';
import { ProServicePattern } from './types';

export interface CorridorCapacitySummary {
  maxTph: number;
  maxPphpd: number;
  overCap: boolean;
  signalMax: number;
}

export interface ProBottomDockProps {
  lines: Line[];
  language: ProLanguage;
  isDark: boolean;
  isMobileCompact: boolean;
  bottomView: 'strip' | 'marey';
  onChangeBottomView: (view: 'strip' | 'marey') => void;
  dockCollapsed: boolean;
  onToggleDockCollapsed: () => void;
  dockHeightPx: number;
  onStartResizeDock: (e: React.PointerEvent<HTMLDivElement>) => void;
  axisMode: 'line' | 'pattern';
  onChangeAxisMode: (mode: 'line' | 'pattern') => void;
  corridorLineId: string;
  onChangeCorridorLineId: (lineId: string) => void;
  onResetMareySubCorridor: () => void;
  onChangeMareySubCorridorId: (subId: string) => void;
  mareyDirection: 'both' | 'up' | 'down';
  onChangeMareyDirection: (dir: 'both' | 'up' | 'down') => void;
  mareyZoomX: number;
  onCycleMareyZoomX: () => void;
  activePattern: ProServicePattern | null;
  selectedPatternId: string | null;
  onSelectPattern: (patternId: string) => void;
  diagramModel: CorridorDiagramModel;
  mareyModel: MareyDiagramModel;
  corridorCapacitySummary: CorridorCapacitySummary | null;
  timetableResult: TimetableSolveResult;
  isPlaying: boolean;
  onTogglePlaying: () => void;
  simTimeSec: number;
  onScrubTime: (sec: number) => void;
  playbackSpeed: number;
  onCyclePlaybackSpeed: () => void;
  onExportSvg: () => void;
  onExportPng: () => void;
  onExitProMode: () => void;
  onBootstrapAllLinesLocal: () => void;
  onToggleStationPassingTrack: (stationId: string, explicitValue?: boolean) => void;
  onAutoResolveCorridor: (lineId: string) => void;
}

const ProBottomDock: React.FC<ProBottomDockProps> = ({
  lines,
  language,
  isDark,
  isMobileCompact,
  bottomView,
  onChangeBottomView,
  dockCollapsed,
  onToggleDockCollapsed,
  dockHeightPx,
  onStartResizeDock,
  axisMode,
  onChangeAxisMode,
  corridorLineId,
  onChangeCorridorLineId,
  onResetMareySubCorridor,
  onChangeMareySubCorridorId,
  mareyDirection,
  onChangeMareyDirection,
  mareyZoomX,
  onCycleMareyZoomX,
  activePattern,
  selectedPatternId,
  onSelectPattern,
  diagramModel,
  mareyModel,
  corridorCapacitySummary,
  timetableResult,
  isPlaying,
  onTogglePlaying,
  simTimeSec,
  onScrubTime,
  playbackSpeed,
  onCyclePlaybackSpeed,
  onExportSvg,
  onExportPng,
  onExitProMode,
  onBootstrapAllLinesLocal,
  onToggleStationPassingTrack,
  onAutoResolveCorridor
}) => {
  const isEn = language === 'en-US';

  return (
    <div
      className={`pro-strip-dock${dockCollapsed ? ' is-collapsed' : ''}`}
      style={!dockCollapsed ? { height: dockHeightPx } : undefined}
    >
      {!dockCollapsed && (
        <div
          className="pro-strip-dock__resizer"
          title={isEn ? 'Drag vertically to resize operations panel' : '上下拖拽调节运营面板高度'}
          onPointerDown={onStartResizeDock}
        />
      )}

      <div className="pro-strip-dock__bar">
        <div className="pro-strip-dock__bar-left">
          <ElasticCapsuleTabs
            size="sm"
            ariaLabel={isEn ? 'Bottom panel view' : '底部看板视图切换'}
            value={bottomView}
            onChange={(v) => onChangeBottomView(v)}
            options={[
              { value: 'strip', label: isEn ? 'Service Map' : '导乘图' },
              { value: 'marey', label: isEn ? 'Timetable' : '运行图' }
            ]}
          />

          {!dockCollapsed && bottomView === 'strip' && (
            <ProSelect
              dock
              value={axisMode === 'pattern' ? '__pattern__' : corridorLineId}
              ariaLabel={isEn ? 'Corridor axis' : '导乘图走廊轴'}
              onChange={(val) => {
                if (val === '__pattern__') {
                  onChangeAxisMode('pattern');
                } else {
                  onChangeAxisMode('line');
                  onChangeCorridorLineId(val);
                }
              }}
              options={[
                ...lines.map((l) => ({
                  value: l.id,
                  label: isEn ? `Corridor: ${l.name}` : `全拓扑走廊：${l.name}`
                })),
                ...(activePattern
                  ? [
                      {
                        value: '__pattern__',
                        label: isEn
                          ? `Pattern axis: ${activePattern.name}`
                          : `交路全程轴：「${activePattern.name}」`
                      }
                    ]
                  : [])
              ]}
            />
          )}

          {!dockCollapsed && bottomView === 'marey' && (
            <>
              <ProSelect
                dock
                value={corridorLineId}
                ariaLabel={isEn ? 'Timetable corridor' : '运行图走廊'}
                onChange={(val) => {
                  onChangeCorridorLineId(val);
                  onResetMareySubCorridor();
                }}
                options={lines.map((l) => ({
                  value: l.id,
                  label: isEn ? `Corridor: ${l.name}` : `走廊：${l.name}`
                }))}
              />

              {mareyModel.subCorridors.length > 1 && (
                <ProSelect
                  dock
                  searchable={false}
                  value={mareyModel.activeSubCorridorId}
                  ariaLabel={isEn ? 'Sub-corridor' : '子走廊选择'}
                  onChange={(val) => onChangeMareySubCorridorId(val)}
                  options={mareyModel.subCorridors.map((sc) => ({
                    value: sc.id,
                    label: sc.label
                  }))}
                />
              )}

              {!isMobileCompact && (
                <ElasticCapsuleTabs
                  size="sm"
                  ariaLabel={isEn ? 'Timetable direction filter' : '运行图上下行筛选'}
                  value={mareyDirection}
                  onChange={onChangeMareyDirection}
                  options={[
                    { value: 'both', label: isEn ? 'Both' : '双向' },
                    {
                      value: 'up',
                      label: mareyModel.isClosedLoop
                        ? isEn
                          ? 'Inner (CW)'
                          : '顺向(内环)'
                        : isEn
                          ? 'Up'
                          : '上行'
                    },
                    {
                      value: 'down',
                      label: mareyModel.isClosedLoop
                        ? isEn
                          ? 'Outer (CCW)'
                          : '逆向(外环)'
                        : isEn
                          ? 'Down'
                          : '下行'
                    }
                  ]}
                />
              )}

              <button
                type="button"
                className="pro-btn pro-btn--sm"
                onClick={onCycleMareyZoomX}
                title={isEn ? 'Cycle time-axis horizontal zoom' : '切换时间横轴缩放倍率'}
              >
                {mareyZoomX}x {isEn ? 'Zoom' : '展开'}
              </button>

              {corridorCapacitySummary && corridorCapacitySummary.maxTph > 0 && (
                <span
                  className={`pro-kpi-chip${corridorCapacitySummary.overCap ? ' pro-kpi-chip--conflict' : ''}`}
                  title={
                    isEn
                      ? `Minimum signaling headway cap ~${corridorCapacitySummary.signalMax} tph`
                      : `信号最小追踪上限约 ${corridorCapacitySummary.signalMax} 对/h`
                  }
                >
                  {isEn
                    ? `Peak ${corridorCapacitySummary.maxTph} tph · ${(corridorCapacitySummary.maxPphpd / 1000).toFixed(1)}k pphpd`
                    : `峰值 ${corridorCapacitySummary.maxTph} 对/h · ${(corridorCapacitySummary.maxPphpd / 10000).toFixed(2)} 万人/h`}
                </span>
              )}

              {mareyModel.bottlenecks.length > 0 ? (
                <span
                  className="pro-kpi-chip pro-kpi-chip--conflict"
                  title={mareyModel.bottlenecks.map((b) => b.summary).join('\n')}
                  onClick={() => onAutoResolveCorridor(corridorLineId)}
                >
                  {isEn
                    ? `${mareyModel.bottlenecks.length} bottleneck(s) (${mareyModel.markers.filter((m) => m.kind === 'conflict').length} conflicts) · Auto-fix`
                    : `瓶颈 ${mareyModel.bottlenecks.length} 站（涉 ${mareyModel.markers.filter((m) => m.kind === 'conflict').length} 车次）· 一键配越行错峰`}
                </span>
              ) : mareyModel.threads.length > 0 ? (
                <span className="pro-kpi-chip pro-kpi-chip--ok">
                  {isEn ? 'Zero conflicts' : '本线零冲突'}
                  {mareyModel.markers.filter((m) => m.kind === 'overtake').length > 0
                    ? isEn
                      ? ` · ${mareyModel.markers.filter((m) => m.kind === 'overtake').length} hold(s)`
                      : ` · 自动待避 ${mareyModel.markers.filter((m) => m.kind === 'overtake').length} 次`
                    : ''}
                  {mareyModel.markers.filter((m) => m.kind === 'lane_overtake').length > 0
                    ? isEn
                      ? ` · ${mareyModel.markers.filter((m) => m.kind === 'lane_overtake').length} quad pass(es)`
                      : ` · 复复线分轨越行 ${mareyModel.markers.filter((m) => m.kind === 'lane_overtake').length} 次`
                    : ''}
                </span>
              ) : null}
            </>
          )}
        </div>

        <div className="pro-strip-dock__bar-right">
          {timetableResult.trains.length > 0 && (
            <div className="pro-playback-pill">
              <button
                type="button"
                className={`pro-btn pro-btn--sm${isPlaying ? ' pro-btn--primary' : ''}`}
                onClick={onTogglePlaying}
              >
                {isPlaying ? (isEn ? 'Pause' : '暂停') : isEn ? 'Simulate' : '发车回放'}
              </button>
              <span className="pro-playback-pill__clock">
                {formatClockSec(simTimeSec, true)}
              </span>
              <button
                type="button"
                className="pro-btn pro-btn--sm"
                style={{ padding: '2px 6px' }}
                onClick={onCyclePlaybackSpeed}
                title={isEn ? 'Cycle live simulation playback speed' : '切换列车动态仿真倍速'}
              >
                {playbackSpeed}x
              </button>
            </div>
          )}

          {!dockCollapsed && (
            <>
              <button
                type="button"
                className="pro-btn pro-btn--sm"
                onClick={onExportSvg}
              >
                {isEn ? 'Export SVG' : '导出 SVG'}
              </button>
              <button
                type="button"
                className="pro-btn pro-btn--sm"
                onClick={onExportPng}
              >
                {isEn ? 'Export PNG' : '导出 PNG'}
              </button>
            </>
          )}
          {isMobileCompact && (
            <button
              type="button"
              className="pro-btn pro-btn--primary pro-btn--sm"
              onClick={onExitProMode}
            >
              {isEn ? 'Back to Studio' : '返回绘图'}
            </button>
          )}
          <button
            type="button"
            className="pro-btn pro-btn--sm"
            onClick={onToggleDockCollapsed}
          >
            {dockCollapsed ? (isEn ? 'Expand' : '展开面板') : isEn ? 'Collapse' : '收起'}
          </button>
        </div>
      </div>

      {!dockCollapsed && (
        <div
          className={`pro-strip-dock__scroll${
            bottomView !== 'marey' && diagramModel.columns.length > 0 ? ' is-matrix' : ''
          }`}
        >
          {bottomView === 'marey' ? (
            <MareyChartView
              model={mareyModel}
              zoomX={mareyZoomX}
              isDark={isDark}
              language={language}
              simTimeSec={simTimeSec}
              selectedPatternId={selectedPatternId}
              onSelectPattern={(pid) => onSelectPattern(pid)}
              onScrubTime={onScrubTime}
              onToggleStationPassingTrack={(sid) => onToggleStationPassingTrack(sid)}
              onResolveConflictPassingStation={(sid) => onToggleStationPassingTrack(sid, true)}
              onAutoResolveAllCorridorConflicts={() => onAutoResolveCorridor(corridorLineId)}
            />
          ) : diagramModel.columns.length === 0 ? (
            <div className="pro-card__hint" style={{ padding: '12px 4px' }}>
              {isEn
                ? 'No stations on this corridor yet. Draw lines and stations in Studio first.'
                : '当前走廊暂无车站，请先在线网绘制模式绘制线路与车站。'}
            </div>
          ) : (
            <div className="pro-strip-matrix">
              <div className="pro-strip-header-row">
                <div className="pro-strip-left-col">
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--color-text)' }}>
                    {diagramModel.title}
                  </div>
                  <div style={{ fontSize: 10.5, color: 'var(--color-text-muted)' }}>
                    {diagramModel.subtitle}
                  </div>
                </div>
                <div className="pro-strip-stations-track">
                  {diagramModel.columns.map((col) => {
                    const isBreak = col.colIndex > 0 && !col.connectToPrev;
                    return (
                      <div
                        key={`col_${col.colIndex}`}
                        className={`pro-strip-station-col${isBreak ? ' is-subcorridor-break' : ''}`}
                      >
                        {col.subCorridorLabel ? (
                          <span
                            className="pro-strip-station-col__subtag"
                            title={col.subCorridorLabel}
                          >
                            {col.subCorridorLabel}
                          </span>
                        ) : (
                          <span
                            className="pro-strip-station-col__line-pill"
                            style={{ background: col.lineColor }}
                          >
                            {col.lineName}
                          </span>
                        )}
                        <span className="pro-strip-station-col__km">
                          {col.cumulativeKm.toFixed(1)}km
                        </span>
                        <span className="pro-strip-station-col__name" title={col.stationName}>
                          {col.stationName}
                        </span>
                        <div className="pro-strip-station-col__transfers">
                          {col.transferLines.slice(0, 2).map((tr) => (
                            <span
                              key={tr.id}
                              className="pro-strip-transfer-dot"
                              style={{ background: tr.color }}
                            >
                              {tr.name.slice(0, 4)}
                            </span>
                          ))}
                          {col.hasTurnback ? (
                            <span
                              className="pro-strip-transfer-dot"
                              style={{ background: '#475569' }}
                              title={isEn ? 'Has turnback track' : '具备折返线'}
                            >
                              {isEn ? 'T' : '折'}
                            </span>
                          ) : null}
                          {col.hasPassingTrack ? (
                            <span
                              className="pro-strip-transfer-dot"
                              style={{ background: '#0284c7' }}
                              title={isEn ? 'Has passing track' : '具备越行线'}
                            >
                              {isEn ? 'P' : '越'}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {diagramModel.rows.length === 0 ? (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    border: '1px dashed var(--color-border-strong)',
                    fontSize: 12,
                    color: 'var(--color-text-muted)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8
                  }}
                >
                  <span>
                    {isEn
                      ? 'No service patterns configured for this corridor yet (Local / Express / Through)'
                      : '尚未给本走廊编排运行交路（普通车 / 快车 / 跨线车）'}
                  </span>
                  {!isMobileCompact && lines.length > 0 ? (
                    <button
                      type="button"
                      className="pro-btn pro-btn--primary pro-btn--sm"
                      onClick={onBootstrapAllLinesLocal}
                    >
                      {isEn ? 'Generate Base Local Patterns' : '一键生成基准交路'}
                    </button>
                  ) : null}
                </div>
              ) : (
                diagramModel.rows.map((row) => {
                  const p = row.pattern;
                  const kin = row.kinematics;
                  const isBroken = row.validation.status === 'broken';
                  const isRowActive = p.id === selectedPatternId;
                  const colW = 76;

                  return (
                    <div
                      key={p.id}
                      className={`pro-strip-service-row${isRowActive ? ' is-active' : ''}`}
                      onClick={() => onSelectPattern(p.id)}
                    >
                      <div className="pro-strip-left-col">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                          <span className="pro-code-pill" style={{ background: p.color }}>
                            {p.code}
                          </span>
                          <span
                            style={{
                              fontSize: 12,
                              fontWeight: 700,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            {p.name}
                          </span>
                        </div>
                        <div
                          style={{
                            fontSize: 10.5,
                            color: isBroken ? '#d97706' : 'var(--color-text-muted)',
                            marginTop: 2,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 5,
                            flexWrap: 'wrap'
                          }}
                        >
                          {isBroken ? (
                            <span>{isEn ? 'Broken' : '断链待修复'}</span>
                          ) : (
                            <>
                              <span>
                                {isEn
                                  ? `Every ${(p.headwaySec / 60).toFixed(1).replace(/\.0$/, '')}m · ${(kin.oneWayTravelSec / 60).toFixed(1)} min`
                                  : `每 ${(p.headwaySec / 60).toFixed(1).replace(/\.0$/, '')} 分 · ${(kin.oneWayTravelSec / 60).toFixed(1)} 分`}
                              </span>
                              {row.savedMinutesVsLocal ? (
                                <span className="pro-status-tag pro-status-tag--saved">
                                  {isEn
                                    ? `-${row.savedMinutesVsLocal}m`
                                    : `省 ${row.savedMinutesVsLocal} 分`}
                                </span>
                              ) : null}
                            </>
                          )}
                        </div>
                      </div>

                      {!isBroken && (
                        <div className="pro-strip-cells-wrap" style={{ color: p.color }}>
                          {row.spans.map((sp, spIdx) => {
                            const left = sp.startCol * colW + colW / 2;
                            const width = Math.max(0, (sp.endCol - sp.startCol) * colW);
                            const prevSp = spIdx > 0 ? row.spans[spIdx - 1] : null;
                            const showBridge =
                              prevSp &&
                              diagramModel.columns[prevSp.endCol]?.stationId ===
                                diagramModel.columns[sp.startCol]?.stationId;
                            const bridgeLeft = prevSp ? prevSp.endCol * colW + colW / 2 : 0;
                            return (
                              <React.Fragment key={`span_${p.id}_${spIdx}`}>
                                {showBridge && (
                                  <div
                                    className="pro-strip-band-bridge"
                                    style={{
                                      left: bridgeLeft,
                                      width: Math.max(0, left - bridgeLeft)
                                    }}
                                  />
                                )}
                                <div
                                  className="pro-strip-band-line"
                                  style={{
                                    left,
                                    width,
                                    background: p.color
                                  }}
                                />
                              </React.Fragment>
                            );
                          })}
                          {row.cells.map((cell) => {
                            const col = diagramModel.columns[cell.colIndex];
                            const isBreak = cell.colIndex > 0 && col && !col.connectToPrev;
                            return (
                              <div
                                key={`cell_${p.id}_${cell.colIndex}`}
                                className={`pro-strip-cell${isBreak ? ' is-subcorridor-break' : ''}`}
                                style={{ color: p.color }}
                                title={
                                  cell.kind === 'pass'
                                    ? isEn
                                      ? `Pass non-stop (${cell.passSpeedKmh || 0} km/h)`
                                      : `越站直通（通过速度 ${cell.passSpeedKmh || 0} km/h）`
                                    : cell.kind === 'stop'
                                      ? isEn
                                        ? `Stop (+${cell.arrivalMin ?? 0} min)`
                                        : `停靠站（+${cell.arrivalMin ?? 0} 分）`
                                      : undefined
                                }
                              >
                                {(cell.kind === 'origin' || cell.kind === 'terminus') && (
                                  <span className="pro-strip-node-terminal" />
                                )}
                                {cell.kind === 'stop' && <span className="pro-strip-node-stop" />}
                                {cell.arrivalMin !== undefined &&
                                  cell.kind !== 'none' &&
                                  cell.kind !== 'pass' &&
                                  cell.kind !== 'origin' && (
                                    <span className="pro-strip-cell__min">
                                      {cell.arrivalMin.toFixed(1)}&apos;
                                    </span>
                                  )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default ProBottomDock;
