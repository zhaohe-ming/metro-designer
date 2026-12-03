import React, { useMemo, useState } from 'react';
import ElasticCapsuleTabs from '../components/ElasticCapsuleTabs';
import ProSelect from './ProSelect';
import {
  getDemandZoneKindLabel,
  getRidershipOverlayLabel,
  getRidershipScenarioLabel,
  getStationRoleLabel,
  ProLanguage
} from './i18n';
import {
  getDemandZoneColor,
  getDiffColor,
  getLoadFactorColor,
  NetworkRidershipResult,
  resolveRidershipConfig,
  RidershipBaselineSnapshot,
  RidershipDiffResult,
  STATION_ROLE_WEIGHTS
} from './ridership';
import {
  ProDemandZone,
  ProDemandZoneKind,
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
  demandBrushKind: ProDemandZoneKind | 'off';
  demandBrushRadius: number;
  demandBrushStrength: number;
  baseline: RidershipBaselineSnapshot | null;
  diffResult: RidershipDiffResult | null;
  isComputing?: boolean;
  isExportingImage?: boolean;
  allowFullRidership?: boolean;
  onRequireUpgrade?: (reason: string) => void;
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
  onChangeDemandBrushKind: (kind: ProDemandZoneKind | 'off') => void;
  onChangeDemandBrushRadius: (radius: number) => void;
  onChangeDemandBrushStrength: (strength: number) => void;
  onUpdateDemandZone: (zoneId: string, patch: Partial<ProDemandZone>) => void;
  onDeleteDemandZone: (zoneId: string) => void;
  onClearDemandZones: () => void;
  onSaveBaseline: () => void;
  onClearBaseline: () => void;
  onExportCsv: () => void;
  onExportSvg: () => void;
  onExportPng: () => void;
}

function formatPassengerCount(count: number, isEn: boolean): string {
  const sign = count < 0 ? '-' : '';
  const abs = Math.abs(count);
  if (isEn) {
    if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2)}M`;
    if (abs >= 10_000) return `${sign}${(abs / 1_000).toFixed(1)}k`;
    return `${sign}${abs.toLocaleString()}`;
  }
  if (abs >= 100_000_000) return `${sign}${(abs / 100_000_000).toFixed(2)} 亿`;
  if (abs >= 10_000) return `${sign}${(abs / 10_000).toFixed(1)} 万`;
  return `${sign}${abs.toLocaleString()}`;
}

const RidershipPanel: React.FC<RidershipPanelProps> = ({
  proOps,
  result,
  overlayMode,
  focusStationId,
  language,
  demandBrushKind,
  demandBrushRadius,
  demandBrushStrength,
  baseline,
  diffResult,
  isComputing = false,
  isExportingImage = false,
  allowFullRidership = true,
  onRequireUpgrade,
  onChangeOverlayMode,
  onUpdateConfig,
  onSelectFocusStation,
  onSelectFocusSection,
  onUpdateStationDemand,
  onResetAllStationRoles,
  onChangeDemandBrushKind,
  onChangeDemandBrushRadius,
  onChangeDemandBrushStrength,
  onUpdateDemandZone,
  onDeleteDemandZone,
  onClearDemandZones,
  onSaveBaseline,
  onClearBaseline,
  onExportCsv,
  onExportSvg,
  onExportPng
}) => {
  const isEn = language === 'en-US';
  const [rankTab, setRankTab] = useState<'sections' | 'stations' | 'lines' | 'advice'>('sections');

  // 场景胶囊与参数滑块始终直读实时 proOps 配置（而非延迟的 result.config），彻底杜绝点击切换时胶囊先弹回旧态再跳回新态的抖动
  const liveConfig = useMemo(() => resolveRidershipConfig(proOps), [proOps]);
  const { config, summary, sectionFlows, stationFlows, lineFlows, recommendations } = result;
  const demandZones = liveConfig.demandZones || [];

  const scenarioOptions = useMemo(
    () => [
      { value: 'am_peak' as ProRidershipScenario, label: isEn ? 'AM Peak' : '早高峰' },
      { value: 'pm_peak' as ProRidershipScenario, label: isEn ? 'PM Peak' : '晚高峰' },
      { value: 'off_peak' as ProRidershipScenario, label: isEn ? 'Off-Peak' : '全天平峰' }
    ],
    [isEn]
  );

  const brushOptions = useMemo(
    () => [
      { value: 'off' as const, label: isEn ? 'Off' : '关闭' },
      { value: 'residential' as const, label: isEn ? 'Res.' : '居住区' },
      { value: 'employment' as const, label: isEn ? 'CBD' : '就业区' },
      { value: 'hub' as const, label: isEn ? 'Hub' : '枢纽核' }
    ],
    [isEn]
  );

  const rankOptions = useMemo(
    () => [
      {
        value: 'sections' as const,
        label: isEn ? 'Sections' : '断面',
        ariaLabel: isEn ? 'Congested sections' : '拥堵断面'
      },
      {
        value: 'stations' as const,
        label: isEn ? 'Stations' : '车站',
        ariaLabel: isEn ? 'Busiest stations' : '大客流站'
      },
      {
        value: 'lines' as const,
        label: isEn ? 'Lines' : '分线',
        ariaLabel: isEn ? 'Line ridership' : '分线客流'
      },
      {
        value: 'advice' as const,
        label: isEn ? 'Advice' : '建议',
        ariaLabel: isEn ? 'Optimization advice' : '调图建议'
      }
    ],
    [isEn]
  );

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
        .sort(
          (a, b) =>
            b.maxLoadFactor - a.maxLoadFactor ||
            Math.max(b.forwardVolume, b.reverseVolume) - Math.max(a.forwardVolume, a.reverseVolume)
        )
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

  const overlayOptions = useMemo(() => {
    const modes: ProRidershipOverlayMode[] = [
      'load_factor',
      'flow_band',
      'station_bubble',
      ...(baseline ? (['ab_diff'] as ProRidershipOverlayMode[]) : []),
      'off'
    ];
    return modes.map((m) => ({
      value: m,
      label: getRidershipOverlayLabel(m, language)
    }));
  }, [baseline, language]);

  const maxLoadPct = Math.round(summary.maxLoadFactor * 100);
  const maxLoadColor = getLoadFactorColor(summary.maxLoadFactor, false);

  return (
    <>
      {/* 1. 预测时段、画布叠层与模型参数 + 高清图/报表导出 */}
      <div className="pro-card">
        <div className="pro-card__title">
          <span>{isEn ? 'Forecast Scenario & Overlay' : '客流预测与画布热力'}</span>
          <span className="pro-sider-header__badge">
            {isComputing
              ? isEn
                ? 'Solving…'
                : '计算中…'
              : summary.scheduledLineCount > 0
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
          value={allowFullRidership ? liveConfig.scenario : 'am_peak'}
          onChange={(v) => {
            if (!allowFullRidership && v !== 'am_peak') {
              onRequireUpgrade?.(
                isEn
                  ? 'PM Peak and Off-Peak multi-scenario ridership forecasting requires Pro / Founding.'
                  : '晚高峰 / 全天平峰多情景客流仿真为 Pro / Founding 会员权益，当前 Free 版支持早高峰基础客流热力预览。'
              );
              return;
            }
            onUpdateConfig({ scenario: v as ProRidershipScenario });
          }}
          options={scenarioOptions}
        />

        <div className="pro-field">
          <label>{isEn ? 'Canvas Visualization' : '画布可视化叠层'}</label>
          <ProSelect
            value={overlayMode}
            searchable={false}
            ariaLabel={isEn ? 'Canvas Visualization' : '画布可视化叠层'}
            onChange={(v) => onChangeOverlayMode(v as ProRidershipOverlayMode)}
            options={overlayOptions}
          />
        </div>

        <div className="pro-ridership-sliders">
          <div className="pro-ridership-slider-row">
            <div className="pro-ridership-slider-row__head">
              <span>{isEn ? 'Demand Scale' : '全网需求倍率'}</span>
              <strong>{liveConfig.demandMultiplier.toFixed(1)}×</strong>
            </div>
            <input
              type="range"
              min={0.3}
              max={3.0}
              step={0.1}
              value={liveConfig.demandMultiplier}
              onChange={(e) => onUpdateConfig({ demandMultiplier: Number(e.target.value) })}
            />
          </div>

          <div className="pro-ridership-slider-row">
            <div className="pro-ridership-slider-row__head">
              <span>{isEn ? 'Transfer Penalty' : '换乘时间惩罚'}</span>
              <strong>{liveConfig.transferPenaltyMin.toFixed(1)} min</strong>
            </div>
            <input
              type="range"
              min={2}
              max={12}
              step={0.5}
              value={liveConfig.transferPenaltyMin}
              onChange={(e) => onUpdateConfig({ transferPenaltyMin: Number(e.target.value) })}
            />
          </div>

          <div className="pro-ridership-slider-row">
            <div className="pro-ridership-slider-row__head">
              <span>{isEn ? 'Route Concentration (β)' : '快路径集中度 (β)'}</span>
              <strong>{liveConfig.logitBeta.toFixed(2)}</strong>
            </div>
            <input
              type="range"
              min={0.06}
              max={0.3}
              step={0.02}
              value={liveConfig.logitBeta}
              onChange={(e) => onUpdateConfig({ logitBeta: Number(e.target.value) })}
            />
          </div>
        </div>

        <div className="pro-ridership-export-row">
          <button
            type="button"
            className="pro-btn pro-btn--primary pro-btn--sm"
            disabled={isExportingImage}
            onClick={onExportPng}
          >
            {isExportingImage
              ? isEn
                ? 'Rendering…'
                : '渲染中…'
              : isEn
                ? 'HD PNG'
                : '导出高清 PNG'}
          </button>
          <button type="button" className="pro-btn pro-btn--sm" onClick={onExportSvg}>
            {isEn ? 'SVG' : '导出 SVG'}
          </button>
          <button type="button" className="pro-btn pro-btn--sm" onClick={onExportCsv}>
            {isEn ? 'CSV' : 'CSV'}
          </button>
        </div>

        {overriddenCount > 0 && (
          <button type="button" className="pro-btn pro-btn--sm" onClick={onResetAllStationRoles}>
            {isEn
              ? `Reset Station Roles (${overriddenCount})`
              : `重置车站客流角色 (${overriddenCount})`}
          </button>
        )}
      </div>

      {/* 2. Phase 2：区域人口 / 就业热力画笔 */}
      <div className="pro-card">
        <div className="pro-card__title">
          <span>{isEn ? 'Regional Demand Brush' : '区域人口 / 就业热力画笔'}</span>
          {demandZones.length > 0 && (
            <button type="button" className="pro-btn pro-btn--sm" onClick={onClearDemandZones}>
              {isEn ? `Clear (${demandZones.length})` : `清空 (${demandZones.length})`}
            </button>
          )}
        </div>

        <ElasticCapsuleTabs
          size="sm"
          block
          ariaLabel={isEn ? 'Regional demand brush tool' : '区域热力画笔类型'}
          value={allowFullRidership ? demandBrushKind : 'off'}
          onChange={(v) => {
            if (!allowFullRidership && v !== 'off') {
              onRequireUpgrade?.(
                isEn
                  ? 'Custom regional demand zone painting requires Pro / Founding.'
                  : '自定义居住/就业/枢纽需求区画笔为 Pro / Founding 会员权益，当前 Free 版支持基础热力预览。'
              );
              return;
            }
            onChangeDemandBrushKind(v as ProDemandZoneKind | 'off');
          }}
          options={brushOptions}
        />

        {demandBrushKind !== 'off' ? (
          <>
            <div className="pro-card__hint" style={{ color: 'var(--color-primary-600)' }}>
              {isEn
                ? `Brush active: click anywhere on the canvas to drop a "${getDemandZoneKindLabel(demandBrushKind, language)}" zone.`
                : `画笔已激活：直接点击画布任意位置，即可放置「${getDemandZoneKindLabel(demandBrushKind, language)}」并实时驱动周边客流。`}
            </div>
            <div className="pro-ridership-sliders">
              <div className="pro-ridership-slider-row">
                <div className="pro-ridership-slider-row__head">
                  <span>{isEn ? 'Influence Radius' : '辐射半径'}</span>
                  <strong>{Math.round(demandBrushRadius)} px</strong>
                </div>
                <input
                  type="range"
                  min={80}
                  max={1200}
                  step={20}
                  value={demandBrushRadius}
                  onChange={(e) => onChangeDemandBrushRadius(Number(e.target.value))}
                />
              </div>
              <div className="pro-ridership-slider-row">
                <div className="pro-ridership-slider-row__head">
                  <span>{isEn ? 'Intensity Multiplier' : '热力强度'}</span>
                  <strong>{demandBrushStrength.toFixed(1)}×</strong>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={3.5}
                  step={0.1}
                  value={demandBrushStrength}
                  onChange={(e) => onChangeDemandBrushStrength(Number(e.target.value))}
                />
              </div>
            </div>
          </>
        ) : (
          demandZones.length === 0 && (
            <div className="pro-card__hint">
              {isEn
                ? 'Paint Residential, CBD, or Hub zones directly on blank or light-city maps to shape commuter demand spatially.'
                : '适合架空造城或规划新城：选择画笔在画布直接涂抹居住区、就业 CBD 或枢纽核，周边车站客流按高斯衰减场实时重算。'}
            </div>
          )
        )}

        {demandZones.length > 0 && (
          <div className="pro-ridership-zone-list">
            {demandZones.map((z) => {
              const col = getDemandZoneColor(z.kind, false);
              return (
                <div key={z.id} className="pro-ridership-zone-row">
                  <div className="pro-ridership-zone-row__info">
                    <span className="pro-line-dot" style={{ background: col }} />
                    <span className="pro-ridership-zone-row__name">{z.name}</span>
                    <span className="pro-ridership-zone-row__meta">
                      {getDemandZoneKindLabel(z.kind, language)} · R{Math.round(z.radius)} · {z.strength.toFixed(1)}×
                    </span>
                  </div>
                  <div className="pro-ridership-zone-row__actions">
                    <button
                      type="button"
                      className="pro-btn pro-btn--sm"
                      title={isEn ? 'Boost strength' : '增强热力'}
                      onClick={() =>
                        onUpdateDemandZone(z.id, {
                          strength: Math.min(4.0, Math.round((z.strength + 0.3) * 10) / 10)
                        })
                      }
                    >
                      +
                    </button>
                    <button
                      type="button"
                      className="pro-btn pro-btn--sm pro-btn--danger"
                      title={isEn ? 'Remove zone' : '删除此热力区'}
                      onClick={() => onDeleteDemandZone(z.id)}
                    >
                      ×
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. Phase 2：线网方案 A/B 对比 */}
      <div className="pro-card">
        <div className="pro-card__title">
          <span>{isEn ? 'Scenario A/B Comparison' : '线网方案 A/B 对比'}</span>
          {baseline && (
            <span className="pro-ridership-tag">
              {isEn ? 'A Saved' : '已存基准 A'}
            </span>
          )}
        </div>

        <div className="pro-quick-grid">
          <button type="button" className="pro-btn pro-btn--sm" onClick={onSaveBaseline}>
            {baseline
              ? isEn
                ? 'Update Baseline A'
                : '更新基准方案 A'
              : isEn
                ? 'Save Baseline A'
                : '保存基准方案 A'}
          </button>
          {baseline ? (
            <button
              type="button"
              className={`pro-btn pro-btn--sm${overlayMode === 'ab_diff' ? ' pro-btn--primary' : ''}`}
              onClick={() =>
                onChangeOverlayMode(overlayMode === 'ab_diff' ? 'load_factor' : 'ab_diff')
              }
            >
              {overlayMode === 'ab_diff'
                ? isEn
                  ? 'Exit Diff Map'
                  : '退出对比视图'
                : isEn
                  ? 'Show Diff Map'
                  : '查看对比热力'}
            </button>
          ) : (
            <button type="button" className="pro-btn pro-btn--sm" disabled>
              {isEn ? 'Show Diff Map' : '查看对比热力'}
            </button>
          )}
        </div>

        {!baseline ? (
          <div className="pro-card__hint">
            {isEn
              ? 'Save Baseline A, then tweak headways, rolling stock, demand zones, or return to Studio to draw a new relief line—your baseline persists so you can measure exact relief.'
              : '先存当前状态为「基准方案 A」，随后调间隔、换编组、涂热力区，或点「返回绘制」修一条新分流线再回到这里，即可量化全网增客与既有线减压幅度。'}
          </div>
        ) : diffResult ? (
          <>
            <div className="pro-card__hint" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>
                {isEn ? 'Baseline A: ' : '基准 A：'}
                {getRidershipScenarioLabel(baseline.scenario, language)} · {baseline.lineCount}
                {isEn ? 'L' : '线'} {baseline.stationCount}
                {isEn ? 'S' : '站'}
              </span>
              <button
                type="button"
                className="pro-btn pro-btn--sm pro-btn--danger"
                onClick={onClearBaseline}
              >
                {isEn ? 'Clear A' : '清除 A'}
              </button>
            </div>

            <div className="pro-ridership-kpi-grid">
              <div className="pro-ridership-kpi">
                <span className="pro-ridership-kpi__label">{isEn ? 'Daily Trips Δ' : '日均客流变化'}</span>
                <strong
                  className="pro-ridership-kpi__val"
                  style={{ color: diffResult.deltaDailyTrips >= 0 ? '#059669' : '#ea580c' }}
                >
                  {diffResult.deltaDailyTrips >= 0 ? '+' : ''}
                  {formatPassengerCount(diffResult.deltaDailyTrips, isEn)}
                </strong>
              </div>
              <div className="pro-ridership-kpi">
                <span className="pro-ridership-kpi__label">{isEn ? 'Max Load Δ' : '最高满载率变化'}</span>
                <strong
                  className="pro-ridership-kpi__val"
                  style={{ color: diffResult.deltaMaxLoadFactor <= 0 ? '#059669' : '#e11d48' }}
                >
                  {diffResult.deltaMaxLoadFactor > 0 ? '+' : ''}
                  {Math.round(diffResult.deltaMaxLoadFactor * 100)}%
                </strong>
              </div>
              <div className="pro-ridership-kpi">
                <span className="pro-ridership-kpi__label">{isEn ? 'Overloaded' : '超载区间数'}</span>
                <strong
                  className="pro-ridership-kpi__val"
                  style={{ color: diffResult.deltaOverloadedSections <= 0 ? '#059669' : '#e11d48' }}
                >
                  {baseline.summary.overloadedSectionCount} → {summary.overloadedSectionCount}
                </strong>
              </div>
              <div className="pro-ridership-kpi">
                <span className="pro-ridership-kpi__label">{isEn ? 'Avg Xfer Δ' : '平均换乘变化'}</span>
                <strong className="pro-ridership-kpi__val">
                  {diffResult.deltaAvgTransfers > 0 ? '+' : ''}
                  {diffResult.deltaAvgTransfers.toFixed(2)}
                </strong>
              </div>
            </div>

            {diffResult.topRelievedSections.length > 0 && (
              <div className="pro-ridership-rank-list" style={{ maxHeight: 160 }}>
                <div className="pro-ridership-subhead">
                  {isEn ? 'Most Relieved Sections (A → B)' : '既有线减压最明显区间（A → B）'}
                </div>
                {diffResult.topRelievedSections.slice(0, 5).map((d) => (
                  <button
                    key={`rel_${d.sectionId}`}
                    type="button"
                    className="pro-ridership-rank-row"
                    onClick={() => onSelectFocusSection(d.sectionId, d.fromStationId)}
                  >
                    <div className="pro-ridership-rank-row__main">
                      <div className="pro-ridership-rank-row__title">
                        <span className="pro-line-dot" style={{ background: d.lineColor }} />
                        <span>
                          {d.fromStationName} ↔ {d.toStationName}
                        </span>
                      </div>
                      <div className="pro-ridership-rank-row__sub">
                        {d.lineName} · {Math.round(d.baselineLoadFactor * 100)}% →{' '}
                        {Math.round(d.currentLoadFactor * 100)}%
                      </div>
                    </div>
                    <span
                      className="pro-ridership-badge"
                      style={{ background: getDiffColor(d.deltaLoadFactor, false, false) }}
                    >
                      {Math.round(d.deltaLoadFactor * 100)}%
                    </span>
                  </button>
                ))}
              </div>
            )}

            {diffResult.topIncreasedSections.length > 0 && (
              <div className="pro-ridership-rank-list" style={{ maxHeight: 160 }}>
                <div className="pro-ridership-subhead">
                  {isEn ? 'Increased / New Sections (A → B)' : '新增或增压区间（A → B）'}
                </div>
                {diffResult.topIncreasedSections.slice(0, 5).map((d) => (
                  <button
                    key={`inc_${d.sectionId}`}
                    type="button"
                    className="pro-ridership-rank-row"
                    onClick={() => onSelectFocusSection(d.sectionId, d.fromStationId)}
                  >
                    <div className="pro-ridership-rank-row__main">
                      <div className="pro-ridership-rank-row__title">
                        <span className="pro-line-dot" style={{ background: d.lineColor }} />
                        <span>
                          {d.fromStationName} ↔ {d.toStationName}
                        </span>
                      </div>
                      <div className="pro-ridership-rank-row__sub">
                        {d.lineName} ·{' '}
                        {d.isNewSection
                          ? isEn
                            ? `New (${Math.round(d.currentLoadFactor * 100)}%)`
                            : `新增区间（当前 ${Math.round(d.currentLoadFactor * 100)}%）`
                          : `${Math.round(d.baselineLoadFactor * 100)}% → ${Math.round(d.currentLoadFactor * 100)}%`}
                      </div>
                    </div>
                    <span
                      className="pro-ridership-badge"
                      style={{ background: getDiffColor(d.deltaLoadFactor, d.isNewSection, false) }}
                    >
                      {d.isNewSection
                        ? isEn
                          ? 'NEW'
                          : '新增'
                        : `+${Math.round(d.deltaLoadFactor * 100)}%`}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </>
        ) : null}
      </div>

      {/* 4. 全网客流核心 KPI 看板 */}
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

      {/* 5. 单站客流检视、OD 飞线聚焦与用地角色标定 */}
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

      {/* 6. 断面 / 车站 / 分线 / 建议 */}
      <div className="pro-card">
        <ElasticCapsuleTabs
          size="sm"
          block
          ariaLabel={isEn ? 'Ridership breakdowns' : '客流排行与诊断'}
          value={!allowFullRidership && rankTab === 'advice' ? 'sections' : rankTab}
          onChange={(v) => {
            if (!allowFullRidership && v === 'advice') {
              onRequireUpgrade?.(
                isEn
                  ? 'Automated congestion diagnosis & service optimization recommendations require Pro / Founding.'
                  : '客流拥堵诊断与交路优化建议报告为 Pro / Founding 会员权益。'
              );
              return;
            }
            setRankTab(v as typeof rankTab);
          }}
          options={rankOptions}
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
