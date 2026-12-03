import React, { useMemo, useState } from 'react';
import ElasticCapsuleTabs from '../components/ElasticCapsuleTabs';
import ProSelect from './ProSelect';
import {
  getRidershipOverlayLabel,
  getStationRoleLabel,
  ProLanguage
} from './i18n';
import {
  getLoadFactorColor,
  NetworkRidershipResult,
  STATION_ROLE_WEIGHTS
} from './ridership';
import {
  ProOpsDocument,
  ProRidershipConfig,
  ProRidershipOverlayMode,
  ProRidershipScenario,
  ProStationRole,
  STATION_ROLE_ORDER
} from './types';

export interface RidershipPanelProps {
  proOps: ProOpsDocument;
  result: NetworkRidershipResult;
  overlayMode: ProRidershipOverlayMode;
  focusStationId: string | null;
  language: ProLanguage;
  onChangeOverlayMode: (mode: ProRidershipOverlayMode) => void;
  onUpdateConfig: (patch: Partial<ProRidershipConfig>) => void;
  onSelectFocusStation: (stationId: string | null) => void;
  onSelectFocusSection: (sectionId: string, stationId: string) => void;
  onUpdateStationDemand: (
    stationId: string,
    patch: {
      stationRole?: ProStationRole;
      productionWeight?: number | null;
      attractionWeight?: number | null;
    }
  ) => void;
  onResetAllStationRoles: () => void;
  onExportCsv: () => void;
}

function formatPassengerCount(count: number, isEn: boolean): string {
  if (isEn) {
    if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(2)}M`;
    if (count >= 10_000) return `${(count / 1_000).toFixed(1)}k`;
    return count.toLocaleString();
  }
  if (count >= 100_000_000) return `${(count / 100_000_000).toFixed(2)} 亿`;
  if (count >= 10_000) return `${(count / 10_000).toFixed(1)} 万`;
  return count.toLocaleString();
}

const RidershipPanel: React.FC<RidershipPanelProps> = ({
  proOps,
  result,
  overlayMode,
  focusStationId,
  language,
  onChangeOverlayMode,
  onUpdateConfig,
  onSelectFocusStation,
  onSelectFocusSection,
  onUpdateStationDemand,
  onResetAllStationRoles,
  onExportCsv
}) => {
  const isEn = language === 'en-US';
  const [rankTab, setRankTab] = useState<'sections' | 'stations' | 'lines' | 'advice'>('sections');

  const { config, summary, sectionFlows, stationFlows, lineFlows, recommendations } = result;

  const overriddenCount = useMemo(
    () => stationFlows.filter((s) => s.isRoleOverridden).length,
    [stationFlows]
  );

  const focusStat = focusStationId ? result.stationFlowMap[focusStationId] : undefined;
  const focusOds = useMemo(() => {
    if (!focusStationId) return [];
    return result.getStationTopOds(focusStationId, 6);
  }, [result, focusStationId]);

  const topSections = useMemo(
    () =>
      [...sectionFlows]
        .sort((a, b) => b.maxLoadFactor - a.maxLoadFactor || Math.max(b.forwardVolume, b.reverseVolume) - Math.max(a.forwardVolume, a.reverseVolume))
        .slice(0, 15),
    [sectionFlows]
  );

  const topStations = useMemo(
    () => [...stationFlows].sort((a, b) => b.totalFlow - a.totalFlow).slice(0, 15),
    [stationFlows]
  );

  const stationSelectOptions = useMemo(
    () =>
      [...stationFlows]
        .sort((a, b) => b.totalFlow - a.totalFlow)
        .map((st) => ({
          value: st.stationId,
          label: `${st.stationName} (${formatPassengerCount(st.totalFlow, isEn)}/h)`
        })),
    [stationFlows, isEn]
  );

  const maxLoadPct = Math.round(summary.maxLoadFactor * 100);
  const maxLoadColor = getLoadFactorColor(summary.maxLoadFactor, false);

  return (
    <>
      {/* 1. 预测时段、画布叠层与模型参数 */}
      <div className="pro-card">
        <div className="pro-card__title">
          <span>{isEn ? 'Forecast Scenario & Overlay' : '客流预测与画布热力'}</span>
          <span className="pro-sider-header__badge">
            {summary.scheduledLineCount > 0
              ? isEn
                ? `${summary.scheduledLineCount} scheduled`
                : `${summary.scheduledLineCount} 线已排图`
              : isEn
                ? 'Baseline'
                : '默认基线'}
          </span>
        </div>

        <ElasticCapsuleTabs
          size="sm"
          block
          ariaLabel={isEn ? 'Forecast time period' : '预测时段切换'}
          value={config.scenario}
          onChange={(v) => onUpdateConfig({ scenario: v as ProRidershipScenario })}
          options={[
            { value: 'am_peak', label: isEn ? 'AM Peak' : '早高峰' },
            { value: 'pm_peak', label: isEn ? 'PM Peak' : '晚高峰' },
            { value: 'off_peak', label: isEn ? 'Off-Peak' : '全天平峰' }
          ]}
        />

        <div className="pro-field">
          <label>{isEn ? 'Canvas Visualization' : '画布可视化叠层'}</label>
          <ProSelect
            value={overlayMode}
            searchable={false}
            ariaLabel={isEn ? 'Canvas Visualization' : '画布可视化叠层'}
            onChange={(v) => onChangeOverlayMode(v as ProRidershipOverlayMode)}
            options={(['load_factor', 'flow_band', 'station_bubble', 'off'] as ProRidershipOverlayMode[]).map(
              (m) => ({
                value: m,
                label: getRidershipOverlayLabel(m, language)
              })
            )}
          />
        </div>

        <div className="pro-ridership-sliders">
          <div className="pro-ridership-slider-row">
            <div className="pro-ridership-slider-row__head">
              <span>{isEn ? 'Demand Scale' : '全网需求倍率'}</span>
              <strong>{config.demandMultiplier.toFixed(1)}×</strong>
            </div>
            <input
              type="range"
              min={0.3}
              max={3.0}
              step={0.1}
              value={config.demandMultiplier}
              onChange={(e) => onUpdateConfig({ demandMultiplier: Number(e.target.value) })}
            />
          </div>

          <div className="pro-ridership-slider-row">
            <div className="pro-ridership-slider-row__head">
              <span>{isEn ? 'Transfer Penalty' : '换乘时间惩罚'}</span>
              <strong>{config.transferPenaltyMin.toFixed(1)} min</strong>
            </div>
            <input
              type="range"
              min={2}
              max={12}
              step={0.5}
              value={config.transferPenaltyMin}
              onChange={(e) => onUpdateConfig({ transferPenaltyMin: Number(e.target.value) })}
            />
          </div>

          <div className="pro-ridership-slider-row">
            <div className="pro-ridership-slider-row__head">
              <span>{isEn ? 'Route Concentration (β)' : '快路径集中度 (β)'}</span>
              <strong>{config.logitBeta.toFixed(2)}</strong>
            </div>
            <input
              type="range"
              min={0.06}
              max={0.3}
              step={0.02}
              value={config.logitBeta}
              onChange={(e) => onUpdateConfig({ logitBeta: Number(e.target.value) })}
            />
          </div>
        </div>

        <div className="pro-quick-grid">
          <button type="button" className="pro-btn pro-btn--sm" onClick={onExportCsv}>
            {isEn ? 'Export CSV Report' : '导出 CSV 报表'}
          </button>
          <button
            type="button"
            className="pro-btn pro-btn--sm"
            disabled={overriddenCount === 0}
            onClick={onResetAllStationRoles}
          >
            {isEn
              ? `Reset Roles${overriddenCount > 0 ? ` (${overriddenCount})` : ''}`
              : `重置站点角色${overriddenCount > 0 ? ` (${overriddenCount})` : ''}`}
          </button>
        </div>
      </div>

      {/* 2. 全网客流核心 KPI 看板 */}
      <div className="pro-card">
        <div className="pro-card__title">
          <span>{isEn ? 'Network KPIs' : '全网客流总览'}</span>
          {summary.overloadedSectionCount > 0 && (
            <span className="pro-ridership-pill pro-ridership-pill--danger">
              {isEn
                ? `${summary.overloadedSectionCount} overloaded`
                : `${summary.overloadedSectionCount} 区间超载`}
            </span>
          )}
        </div>
        <div className="pro-ridership-kpi-grid">
          <div className="pro-ridership-kpi">
            <span className="pro-ridership-kpi__label">{isEn ? 'Est. Daily Trips' : '估算日均客流'}</span>
            <strong className="pro-ridership-kpi__val">
              {formatPassengerCount(summary.estimatedDailyTrips, isEn)}
            </strong>
          </div>
          <div className="pro-ridership-kpi">
            <span className="pro-ridership-kpi__label">
              {config.scenario === 'off_peak'
                ? isEn
                  ? 'Off-Peak / hr'
                  : '平峰小时客流'
                : isEn
                  ? 'Peak Hour Trips'
                  : '高峰小时客流'}
            </span>
            <strong className="pro-ridership-kpi__val">
              {formatPassengerCount(summary.peakHourTrips, isEn)}
            </strong>
          </div>
          <div className="pro-ridership-kpi">
            <span className="pro-ridership-kpi__label">{isEn ? 'Intensity' : '客运强度'}</span>
            <strong className="pro-ridership-kpi__val">
              {isEn
                ? `${(summary.dailyIntensityPerKm * 10).toFixed(1)}k/km`
                : `${summary.dailyIntensityPerKm.toFixed(2)} 万/km`}
            </strong>
          </div>
          <div className="pro-ridership-kpi">
            <span className="pro-ridership-kpi__label">{isEn ? 'Max Load' : '最高断面满载率'}</span>
            <strong className="pro-ridership-kpi__val" style={{ color: maxLoadColor }}>
              {maxLoadPct}%
            </strong>
          </div>
          <div className="pro-ridership-kpi">
            <span className="pro-ridership-kpi__label">{isEn ? 'Avg Trip Dist' : '平均运距'}</span>
            <strong className="pro-ridership-kpi__val">{summary.avgTripDistanceKm.toFixed(1)} km</strong>
          </div>
          <div className="pro-ridership-kpi">
            <span className="pro-ridership-kpi__label">{isEn ? 'Avg Transfers' : '平均换乘'}</span>
            <strong className="pro-ridership-kpi__val">
              {isEn ? `${summary.avgTransfers.toFixed(2)}x` : `${summary.avgTransfers.toFixed(2)} 次`}
            </strong>
          </div>
        </div>
      </div>

      {/* 3. 单站客流检视、OD 飞线聚焦与用地角色标定 */}
      <div className="pro-card">
        <div className="pro-card__title">
          <span>{isEn ? 'Station OD & Role' : '单站 OD 与用地角色'}</span>
          {focusStat && (
            <button
              type="button"
              className="pro-btn pro-btn--sm"
              onClick={() => onSelectFocusStation(null)}
            >
              {isEn ? 'Clear' : '清除聚焦'}
            </button>
          )}
        </div>

        <div className="pro-field">
          <ProSelect
            value={focusStationId || ''}
            placeholder={isEn ? 'Click a station on canvas or search…' : '点击画布车站或下拉搜索查看 OD…'}
            ariaLabel={isEn ? 'Focus station for OD arcs' : '选择单站查看 OD 飞线'}
            onChange={(v) => onSelectFocusStation(v || null)}
            options={stationSelectOptions}
          />
        </div>

        {focusStat ? (
          <>
            <div className="pro-ridership-st-stats">
              <div>
                <span>{isEn ? 'Board' : '进站'}</span>
                <strong>{focusStat.boardings.toLocaleString()}</strong>
              </div>
              <div>
                <span>{isEn ? 'Alight' : '出站'}</span>
                <strong>{focusStat.alightings.toLocaleString()}</strong>
              </div>
              <div>
                <span>{isEn ? 'Transfer' : '换乘'}</span>
                <strong>{focusStat.transfers.toLocaleString()}</strong>
              </div>
            </div>

            <div className="pro-field">
              <label>
                {isEn ? 'Land-use Role' : '车站用地角色'}{' '}
                <span style={{ opacity: 0.7, fontWeight: 400 }}>
                  ({isEn ? 'Auto: ' : '自动识别：'}
                  {getStationRoleLabel(focusStat.inferredRole, language)})
                </span>
              </label>
              <ProSelect
                value={proOps.stationProfiles[focusStat.stationId]?.stationRole || 'auto'}
                searchable={false}
                ariaLabel={isEn ? 'Station land-use role' : '车站用地角色'}
                onChange={(v) => {
                  const role = v as ProStationRole;
                  if (role === 'auto') {
                    onUpdateStationDemand(focusStat.stationId, {
                      stationRole: 'auto',
                      productionWeight: null,
                      attractionWeight: null
                    });
                  } else {
                    const preset = STATION_ROLE_WEIGHTS[role];
                    onUpdateStationDemand(focusStat.stationId, {
                      stationRole: role,
                      productionWeight: preset.prod,
                      attractionWeight: preset.attr
                    });
                  }
                }}
                options={STATION_ROLE_ORDER.map((r) => ({
                  value: r,
                  label: getStationRoleLabel(r, language)
                }))}
              />
            </div>

            <div className="pro-ridership-sliders">
              <div className="pro-ridership-slider-row">
                <div className="pro-ridership-slider-row__head">
                  <span>{isEn ? 'Origin Weight (AM Res.)' : '发生权重（居住/出发）'}</span>
                  <strong>{focusStat.productionWeight}</strong>
                </div>
                <input
                  type="range"
                  min={0}
                  max={300}
                  step={5}
                  value={Math.min(300, focusStat.productionWeight)}
                  onChange={(e) =>
                    onUpdateStationDemand(focusStat.stationId, {
                      productionWeight: Number(e.target.value)
                    })
                  }
                />
              </div>
              <div className="pro-ridership-slider-row">
                <div className="pro-ridership-slider-row__head">
                  <span>{isEn ? 'Dest Weight (AM Jobs)' : '吸引权重（岗位/商业）'}</span>
                  <strong>{focusStat.attractionWeight}</strong>
                </div>
                <input
                  type="range"
                  min={0}
                  max={300}
                  step={5}
                  value={Math.min(300, focusStat.attractionWeight)}
                  onChange={(e) =>
                    onUpdateStationDemand(focusStat.stationId, {
                      attractionWeight: Number(e.target.value)
                    })
                  }
                />
              </div>
            </div>

            {focusOds.length > 0 && (
              <div className="pro-ridership-od-list">
                <div className="pro-ridership-subhead">
                  {isEn ? 'Top Outbound Destinations (OD Arcs)' : '本站前 6 主要去向（画布同步飞线）'}
                </div>
                {focusOds.map((od) => (
                  <button
                    key={od.stationId}
                    type="button"
                    className="pro-ridership-od-item"
                    onClick={() => onSelectFocusStation(od.stationId)}
                  >
                    <div className="pro-ridership-od-item__top">
                      <span className="pro-ridership-od-item__name">{od.stationName}</span>
                      <span className="pro-ridership-od-item__meta">
                        {od.volume.toLocaleString()}/h · {Math.round(od.share * 100)}% · {od.travelTimeMin}m
                      </span>
                    </div>
                    <div className="pro-ridership-bar">
                      <div
                        className="pro-ridership-bar__fill"
                        style={{
                          width: `${Math.max(4, Math.min(100, (od.share / Math.max(0.01, focusOds[0].share)) * 100))}%`
                        }}
                      />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="pro-card__hint">
            {isEn
              ? 'Click any station on the map to light up its Top 10 outbound OD desire arcs and customize its CBD / residential / hub role.'
              : '直接点击画布上的任意车站，即可点亮该站 Top 10 出发 OD 飞线，并单独调整 CBD / 居住区 / 枢纽角色。'}
          </div>
        )}
      </div>

      {/* 4. 拥堵断面 / 大客流站 / 分线汇总 / 调图建议 */}
      <div className="pro-card">
        <ElasticCapsuleTabs
          size="sm"
          block
          ariaLabel={isEn ? 'Ridership breakdowns' : '客流排行与诊断'}
          value={rankTab}
          onChange={(v) => setRankTab(v as typeof rankTab)}
          options={[
            { value: 'sections', label: isEn ? 'Sections' : '拥堵断面' },
            { value: 'stations', label: isEn ? 'Stations' : '大客流站' },
            { value: 'lines', label: isEn ? 'Lines' : '分线' },
            { value: 'advice', label: isEn ? 'Advice' : '建议' }
          ]}
        />

        {rankTab === 'sections' && (
          <div className="pro-ridership-rank-list">
            {topSections.map((sec) => {
              const domVol = Math.max(sec.forwardVolume, sec.reverseVolume);
              const pct = Math.round(sec.maxLoadFactor * 100);
              const dirText =
                sec.dominantDirection === 'forward'
                  ? `${sec.fromStationName} → ${sec.toStationName}`
                  : `${sec.toStationName} → ${sec.fromStationName}`;
              const color = getLoadFactorColor(sec.maxLoadFactor, false);
              return (
                <button
                  key={sec.sectionId}
                  type="button"
                  className="pro-ridership-rank-row"
                  onClick={() =>
                    onSelectFocusSection(
                      sec.sectionId,
                      sec.dominantDirection === 'forward' ? sec.fromStationId : sec.toStationId
                    )
                  }
                >
                  <div className="pro-ridership-rank-row__main">
                    <div className="pro-ridership-rank-row__title">
                      <span className="pro-line-dot" style={{ background: sec.lineColor }} />
                      <span>{dirText}</span>
                    </div>
                    <div className="pro-ridership-rank-row__sub">
                      {sec.lineName} · {domVol.toLocaleString()} / {sec.capacityPphpd.toLocaleString()} pphpd
                      {sec.expressShare !== undefined
                        ? isEn
                          ? ` · Exp ${Math.round(sec.expressShare * 100)}%`
                          : ` · 快车 ${Math.round(sec.expressShare * 100)}%`
                        : ''}
                    </div>
                  </div>
                  <span className="pro-ridership-badge" style={{ background: color }}>
                    {pct}%
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {rankTab === 'stations' && (
          <div className="pro-ridership-rank-list">
            {topStations.map((st) => (
              <button
                key={st.stationId}
                type="button"
                className={`pro-ridership-rank-row${focusStationId === st.stationId ? ' is-active' : ''}`}
                onClick={() => onSelectFocusStation(st.stationId)}
              >
                <div className="pro-ridership-rank-row__main">
                  <div className="pro-ridership-rank-row__title">
                    <span>{st.stationName}</span>
                    {st.isTransfer && (
                      <span className="pro-ridership-tag">
                        {isEn ? `${st.lineIds.length}L` : `${st.lineIds.length}线换乘`}
                      </span>
                    )}
                  </div>
                  <div className="pro-ridership-rank-row__sub">
                    {isEn
                      ? `In ${st.boardings.toLocaleString()} · Out ${st.alightings.toLocaleString()} · Xfer ${st.transfers.toLocaleString()}`
                      : `进 ${st.boardings.toLocaleString()} · 出 ${st.alightings.toLocaleString()} · 换 ${st.transfers.toLocaleString()}`}
                  </div>
                </div>
                <strong className="pro-ridership-num">
                  {formatPassengerCount(st.totalFlow, isEn)}/h
                </strong>
              </button>
            ))}
          </div>
        )}

        {rankTab === 'lines' && (
          <div className="pro-ridership-rank-list">
            {lineFlows.map((ln) => {
              const pct = Math.round(ln.peakLoadFactor * 100);
              const color = getLoadFactorColor(ln.peakLoadFactor, false);
              return (
                <div key={ln.lineId} className="pro-ridership-rank-row pro-ridership-rank-row--static">
                  <div className="pro-ridership-rank-row__main">
                    <div className="pro-ridership-rank-row__title">
                      <span className="pro-line-dot" style={{ background: ln.color }} />
                      <span>{ln.lineName}</span>
                      {ln.expressShare !== undefined && (
                        <span className="pro-ridership-tag">
                          {isEn
                            ? `Exp ${Math.round(ln.expressShare * 100)}%`
                            : `快车 ${Math.round(ln.expressShare * 100)}%`}
                        </span>
                      )}
                    </div>
                    <div className="pro-ridership-rank-row__sub">
                      {isEn
                        ? `${formatPassengerCount(ln.estimatedDailyRidership, true)}/day · ${(ln.dailyIntensityPerKm * 10).toFixed(1)}k/km`
                        : `日均 ${formatPassengerCount(ln.estimatedDailyRidership, false)} · 强度 ${ln.dailyIntensityPerKm.toFixed(2)} 万/km`}
                    </div>
                  </div>
                  <span className="pro-ridership-badge" style={{ background: color }}>
                    {pct}%
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {rankTab === 'advice' && (
          <div className="pro-ridership-advice-list">
            {recommendations.length === 0 ? (
              <div className="pro-card__hint">
                {isEn
                  ? 'All corridors are balanced within healthy capacity headroom (<100% load).'
                  : '全网运能与客流匹配均衡，暂无超载红警区间。'}
              </div>
            ) : (
              recommendations.map((rec) => (
                <div
                  key={rec.id}
                  className={`pro-ridership-advice pro-ridership-advice--${rec.severity}`}
                  onClick={() => {
                    if (rec.stationId) onSelectFocusStation(rec.stationId);
                    else if (rec.sectionId) {
                      const sec = result.sectionFlowMap[rec.sectionId];
                      if (sec) onSelectFocusSection(rec.sectionId, sec.fromStationId);
                    }
                  }}
                >
                  <div className="pro-ridership-advice__title">
                    {isEn ? rec.titleEn : rec.titleZh}
                  </div>
                  <div className="pro-ridership-advice__detail">
                    {isEn ? rec.detailEn : rec.detailZh}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </>
  );
};

export default RidershipPanel;
