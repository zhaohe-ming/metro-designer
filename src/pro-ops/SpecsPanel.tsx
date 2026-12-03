import React, { useMemo, useState } from 'react';
import { message } from 'antd';
import { Line, Section, Station } from '../types';
import { MapGraph } from '../lib/graphOps';
import ProNumberInput from './ProNumberInput';
import ProSelect from './ProSelect';
import {
  getDistanceSourceLabel,
  getRollingStockLabel,
  getServiceCategoryLabel,
  getServiceCategoryShortLabel,
  getStationTypeInfo,
  getTurnbackModeLabel,
  ProLanguage
} from './i18n';
import { LineMileageSummary, sectionDistance } from './distance';
import { applyQuadTrackRange, listQuadTrackZones } from './trackLayout';
import {
  createDefaultLineSpec,
  DEFAULT_FAST_TRACK_CATEGORIES,
  ProOpsDocument,
  ProRollingStockCode,
  ProServiceCategory,
  ProStationType,
  ProTurnbackMode,
  resolveStationCapability,
  ROLLING_STOCK_PRESETS,
  sectionTracksPerDirection,
  SERVICE_CATEGORY_ORDER,
  STATION_TYPE_ORDER
} from './types';

export interface SpecsPanelProps {
  graph: MapGraph;
  lines: Line[];
  stations: Station[];
  lineMap: Map<string, Line>;
  stationMap: Map<string, Station>;
  proOps: ProOpsDocument;
  getLatestDoc: () => ProOpsDocument;
  isGeoMode: boolean;
  language: ProLanguage;
  mileageSummary: { totalLineKm: number; lines: LineMileageSummary[] };
  rulerMode: boolean;
  onToggleRulerMode: () => void;
  targetLineId: string;
  onChangeTargetLineId: (lineId: string) => void;
  inspectedStation: Station | undefined;
  inspectedSection: Section | undefined;
  onCommitDoc: (updater: ProOpsDocument | ((prev: ProOpsDocument) => ProOpsDocument)) => void;
  onSetStationType: (stationId: string, nextType: ProStationType) => void;
  onSetStationTurnback: (stationId: string, mode: ProTurnbackMode) => void;
}

const SpecsPanel: React.FC<SpecsPanelProps> = ({
  graph,
  lines,
  stations,
  lineMap,
  stationMap,
  proOps,
  getLatestDoc,
  isGeoMode,
  language,
  mileageSummary,
  rulerMode,
  onToggleRulerMode,
  targetLineId,
  onChangeTargetLineId,
  inspectedStation,
  inspectedSection,
  onCommitDoc,
  onSetStationType,
  onSetStationTurnback
}) => {
  const isEn = language === 'en-US';

  // 方向别复复线区段批量设置局部表单状态
  const [quadLineId, setQuadLineId] = useState<string>(() => lines[0]?.id || '');
  const [quadFromId, setQuadFromId] = useState<string>('');
  const [quadToId, setQuadToId] = useState<string>('');
  const [quadFastCats, setQuadFastCats] = useState<ProServiceCategory[]>(() => [...DEFAULT_FAST_TRACK_CATEGORIES]);

  const quadZones = useMemo(() => listQuadTrackZones(graph, proOps), [graph, proOps]);

  const handleApplyQuadRange = (tracksPerDirection: number) => {
    if (!quadLineId || !quadFromId || !quadToId || quadFromId === quadToId) {
      message.warning(
        isEn
          ? 'Select two different stations on the same line for the quad-track range'
          : '请选择同一条线上的两座不同车站作为复复线区段起止'
      );
      return;
    }
    const res = applyQuadTrackRange(graph, getLatestDoc(), {
      lineId: quadLineId,
      fromStationId: quadFromId,
      toStationId: quadToId,
      tracksPerDirection,
      fastTrackCategories: quadFastCats
    });
    if (!res) {
      message.error(
        isEn ? 'Selected stations are not connected on this line' : '所选两站在本线上不连通'
      );
      return;
    }
    onCommitDoc(res.next);
    const fromName = stations.find((st) => st.id === quadFromId)?.name || '';
    const toName = stations.find((st) => st.id === quadToId)?.name || '';
    message.success(
      tracksPerDirection >= 2
        ? isEn
          ? `Set ${res.sectionIds.length} sections (${fromName} — ${toName}) to directional quad-track`
          : `已将「${fromName} — ${toName}」${res.sectionIds.length} 个区间设为方向别复复线`
        : isEn
          ? `Reverted "${fromName} — ${toName}" to standard double-track`
          : `已将「${fromName} — ${toName}」恢复为普通复线`
    );
  };

  return (
    <>
      <div className="pro-card">
        <div className="pro-card__title">
          <span>{isEn ? 'Scale & Network Mileage' : '标尺与全网里程'}</span>
          <span className="pro-sider-header__badge">{mileageSummary.totalLineKm} km</span>
        </div>
        <div className="pro-card__hint">
          {isEn
            ? 'Schematic maps are often not to scale. Distance priority: Manual section override → Line total calibration → Geo coords → Canvas scale estimate. Consider setting a total length below for estimated lines.'
            : '示意图通常不按比例画，里程按可信度从高到低取：区间手填 → 整线全长标定 → 车站经纬度 → 画布比例尺估算。标「示意估算」的线路建议在下方「车辆制式与信号追踪」里填一个全长。'}
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={proOps.scaleConfig.useGeoDistanceWhenAvailable}
            onChange={(e) => {
              const checked = e.target.checked;
              onCommitDoc((prev) => ({
                ...prev,
                scaleConfig: { ...prev.scaleConfig, useGeoDistanceWhenAvailable: checked }
              }));
            }}
          />
          <span>
            {isEn
              ? 'Use real geodesic distance when stations have geo coordinates'
              : '车站有经纬度时按真实距离计算（与底图无关）'}
          </span>
        </label>
        {!isGeoMode && (
          <>
            <div className="pro-field">
              <label>
                {isEn
                  ? 'Canvas Scale: 1 world unit equals (for estimates)'
                  : '画布比例尺：1 世界单位对应实际距离（仅用于示意估算）'}
              </label>
              <ProNumberInput
                value={proOps.scaleConfig.metersPerUnit}
                min={0}
                max={10000}
                allowDecimal
                allowZero
                unitSuffix={isEn ? 'm' : '米'}
                onChange={(v) => {
                  onCommitDoc((prev) => ({
                    ...prev,
                    scaleConfig: { ...prev.scaleConfig, metersPerUnit: v }
                  }));
                }}
              />
            </div>
            <button
              type="button"
              className={`pro-btn${rulerMode ? ' pro-btn--primary' : ''}`}
              onClick={onToggleRulerMode}
            >
              {rulerMode
                ? isEn
                  ? 'Exit 2-Point Ruler Calibration'
                  : '退出两点标尺校准'
                : isEn
                  ? '2-Point Canvas Ruler Calibration'
                  : '画布两点标尺校准'}
            </button>
          </>
        )}

        {mileageSummary.lines.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 2 }}>
            {mileageSummary.lines.map((lm) => (
              <div key={lm.lineId} className="pro-visit-row">
                <div className="pro-visit-row__left">
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background: lm.color,
                      flexShrink: 0
                    }}
                  />
                  <span className="pro-visit-row__name">{lm.lineName}</span>
                </div>
                <span
                  style={{ fontSize: 11, color: 'var(--color-text-muted)', whiteSpace: 'nowrap' }}
                  title={
                    isEn
                      ? `${lm.stationCount} stops · ${lm.sectionCount} sections`
                      : `${lm.stationCount} 站 · ${lm.sectionCount} 个区间`
                  }
                >
                  {lm.lengthKm} km ·{' '}
                  <span
                    style={{ color: lm.source === 'canvas_scale' ? '#b45309' : 'var(--color-text-muted)' }}
                    title={
                      lm.hasEstimated && lm.source !== 'canvas_scale'
                        ? isEn
                          ? 'Some sections are still estimated'
                          : '部分区间仍为示意估算'
                        : undefined
                    }
                  >
                    {getDistanceSourceLabel(lm.source, language)}
                    {lm.hasEstimated && lm.source !== 'canvas_scale' ? '*' : ''}
                  </span>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="pro-card">
        <div className="pro-card__title">
          <span>{isEn ? 'Rolling Stock & Signaling' : '车辆制式与信号追踪'}</span>
        </div>
        <div className="pro-field">
          <label>{isEn ? 'Physical Line' : '选择物理线路'}</label>
          <ProSelect
            value={targetLineId}
            onChange={(v) => onChangeTargetLineId(v)}
            ariaLabel={isEn ? 'Physical Line' : '选择物理线路'}
            options={lines.map((l) => ({ value: l.id, label: l.name }))}
          />
        </div>
        {targetLineId && (() => {
          const spec = proOps.lineSpecs[targetLineId] || createDefaultLineSpec('6B');
          const patchSpec = (patch: Partial<typeof spec>) => {
            onCommitDoc((prev) => ({
              ...prev,
              lineSpecs: {
                ...prev.lineSpecs,
                [targetLineId]: { ...spec, ...patch }
              }
            }));
          };
          return (
            <>
              <div className="pro-field">
                <label>{isEn ? 'Rolling Stock Preset' : '列车编组制式'}</label>
                <ProSelect
                  value={spec.rollingStock}
                  searchable={false}
                  ariaLabel={isEn ? 'Rolling Stock Preset' : '列车编组制式'}
                  onChange={(v) => {
                    const code = v as ProRollingStockCode;
                    patchSpec(createDefaultLineSpec(code));
                  }}
                  options={[
                    ...(Object.keys(ROLLING_STOCK_PRESETS) as Array<
                      Exclude<ProRollingStockCode, 'custom'>
                    >).map((code) => ({
                      value: code,
                      label: getRollingStockLabel(code, language)
                    })),
                    { value: 'custom', label: getRollingStockLabel('custom', language) }
                  ]}
                />
              </div>
              <div className="pro-field-row">
                <div className="pro-field">
                  <label>{isEn ? 'Max Speed' : '最高时速'}</label>
                  <ProNumberInput
                    value={spec.maxSpeedKmh}
                    min={25}
                    max={350}
                    unitSuffix="km/h"
                    onChange={(v) =>
                      patchSpec({
                        rollingStock: 'custom',
                        maxSpeedKmh: v
                      })
                    }
                  />
                </div>
                <div className="pro-field">
                  <label>{isEn ? 'Train Capacity' : '额定定员'}</label>
                  <ProNumberInput
                    value={spec.carCapacity}
                    min={100}
                    max={5000}
                    unitSuffix={isEn ? 'pax' : '人'}
                    onChange={(v) =>
                      patchSpec({
                        rollingStock: 'custom',
                        carCapacity: v
                      })
                    }
                  />
                </div>
              </div>
              <div className="pro-field">
                <label>
                  {isEn ? 'Total Line Length Override (0 = auto)' : '整线全长标定（0 = 不标定）'}
                </label>
                <ProNumberInput
                  value={spec.lengthMetersOverride ? Math.round(spec.lengthMetersOverride / 10) / 100 : 0}
                  min={0}
                  max={2000}
                  allowDecimal
                  allowZero
                  unitSuffix="km"
                  onChange={(v) => {
                    const { lengthMetersOverride: _drop, ...rest } = spec;
                    void _drop;
                    onCommitDoc((prev) => ({
                      ...prev,
                      lineSpecs: {
                        ...prev.lineSpecs,
                        [targetLineId]: v > 0 ? { ...rest, lengthMetersOverride: Math.round(v * 1000) } : rest
                      }
                    }));
                  }}
                />
                {(() => {
                  const lm = mileageSummary.lines.find((item) => item.lineId === targetLineId);
                  return lm ? (
                    <div className="pro-card__hint">
                      {isEn
                        ? `Currently ${lm.lengthKm} km (${getDistanceSourceLabel(lm.source, language)}). Entering an official total length proportionally calibrates unedited sections and updates runtimes.`
                        : `当前按「${getDistanceSourceLabel(lm.source, language)}」计 ${lm.lengthKm} km。填入官方或规划全长后，未手填的区间按相对长度分摊，运行时分随之更新。`}
                    </div>
                  ) : null;
                })()}
              </div>
              <div className="pro-field-row">
                <div className="pro-field">
                  <label>{isEn ? 'Min Headway' : '最小追踪间隔'}</label>
                  <ProNumberInput
                    value={spec.minHeadwaySec || 120}
                    min={45}
                    max={900}
                    unitSuffix={isEn ? 's' : '秒'}
                    onChange={(v) => patchSpec({ minHeadwaySec: v })}
                  />
                </div>
                <div className="pro-field">
                  <label>{isEn ? 'Turnback Time' : '折返时间'}</label>
                  <ProNumberInput
                    value={spec.turnbackSec}
                    min={30}
                    max={600}
                    unitSuffix={isEn ? 's' : '秒'}
                    onChange={(v) => patchSpec({ turnbackSec: v })}
                  />
                </div>
              </div>
            </>
          );
        })()}
      </div>

      <div className="pro-card">
        <div className="pro-card__title">
          <span>{isEn ? 'Inspect Station / Section' : '点选配线与限速'}</span>
        </div>
        {!inspectedStation && !inspectedSection && (
          <div className="pro-card__hint">
            {isEn ? (
              <>
                Click a <strong>station</strong> on the canvas (layout, passing/turnback, dwell) or a{' '}
                <strong>section</strong> (distance override, speed limit, quad-track).
              </>
            ) : (
              <>
                在右侧画布点击<strong>车站</strong>（选站型：越行 / 折返配线、停站时分）或
                <strong>区间</strong>（覆写里程 / 限速 / 复复线）。
              </>
            )}
          </div>
        )}

        {inspectedStation && (() => {
          const prof = proOps.stationProfiles[inspectedStation.id] || {};
          const cap = resolveStationCapability(prof);
          const typeInfo = getStationTypeInfo(cap.stationType, language);
          const updateProf = (patch: Partial<typeof prof>) => {
            onCommitDoc((prev) => ({
              ...prev,
              stationProfiles: {
                ...prev.stationProfiles,
                [inspectedStation.id]: { ...prev.stationProfiles[inspectedStation.id], ...patch }
              }
            }));
          };
          return (
            <>
              <div style={{ fontSize: 12.5, fontWeight: 700 }}>
                {isEn ? `Station: ${inspectedStation.name}` : `车站：${inspectedStation.name}`}
              </div>
              <div className="pro-field-row pro-field-row--wide-first">
                <div className="pro-field">
                  <label>{isEn ? 'Station Layout' : '站型（配线形式）'}</label>
                  <ProSelect
                    value={cap.stationType}
                    searchable={false}
                    ariaLabel={isEn ? 'Station Layout' : '站型'}
                    onChange={(v) => onSetStationType(inspectedStation.id, v as ProStationType)}
                    options={STATION_TYPE_ORDER.map((t) => ({
                      value: t,
                      label: getStationTypeInfo(t, language).label
                    }))}
                  />
                </div>
                <div className="pro-field">
                  <label>{isEn ? 'Turnback' : '折返'}</label>
                  <ProSelect
                    value={cap.turnback}
                    searchable={false}
                    ariaLabel={isEn ? 'Turnback mode' : '折返方式'}
                    onChange={(v) => onSetStationTurnback(inspectedStation.id, v as ProTurnbackMode)}
                    options={(['none', 'front', 'rear'] as ProTurnbackMode[]).map((m) => ({
                      value: m,
                      label: getTurnbackModeLabel(m, language)
                    }))}
                  />
                </div>
              </div>
              <div className="pro-card__hint">{typeInfo.hint}</div>
              <div className="pro-cap-chips">
                <span className="pro-cap-chip">
                  {isEn
                    ? `${cap.stopTracksPerDirection} platform track(s)/dir`
                    : `每方向 ${cap.stopTracksPerDirection} 条站台线`}
                </span>
                <span className={`pro-cap-chip${cap.hasThroughTrack ? ' is-on' : ''}`}>
                  {cap.hasThroughTrack
                    ? isEn
                      ? 'Through track'
                      : '有通过线'
                    : isEn
                      ? 'No through track'
                      : '无通过线'}
                </span>
                <span className={`pro-cap-chip${cap.canOvertake ? ' is-on' : ''}`}>
                  {cap.canOvertake
                    ? isEn
                      ? 'Can overtake'
                      : '可越行待避'
                    : isEn
                      ? 'No overtaking'
                      : '不能越行'}
                </span>
                <span className={`pro-cap-chip${cap.turnback !== 'none' ? ' is-on' : ''}`}>
                  {getTurnbackModeLabel(cap.turnback, language)}
                </span>
              </div>
              <div className="pro-field-row">
                <div className="pro-field">
                  <label>{isEn ? 'Dwell Time (s)' : '停站时间 (秒)'}</label>
                  <input
                    type="number"
                    className="pro-input"
                    placeholder={isEn ? 'Default 30/45' : '默认 30/45'}
                    value={prof.dwellSec ?? ''}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      updateProf({
                        dwellSec: raw === '' ? undefined : Math.max(5, Math.min(600, Number(raw)))
                      });
                    }}
                  />
                </div>
                <div className="pro-field">
                  <label>{isEn ? 'Pass Speed Limit (km/h)' : '越站限速 (km/h)'}</label>
                  <input
                    type="number"
                    className="pro-input"
                    placeholder={isEn ? 'Unlimited' : '不限速'}
                    value={prof.passSpeedLimitKmh ?? ''}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      updateProf({
                        passSpeedLimitKmh:
                          raw === '' ? undefined : Math.max(15, Math.min(350, Number(raw)))
                      });
                    }}
                  />
                </div>
              </div>
            </>
          );
        })()}

        {inspectedSection && (() => {
          const sA = stationMap.get(inspectedSection.startStationId);
          const sB = stationMap.get(inspectedSection.endStationId);
          const line = lineMap.get(inspectedSection.lineId);
          const measured = sectionDistance(graph, proOps, isGeoMode, inspectedSection);
          const ov = proOps.sectionOverrides[inspectedSection.id] || {};
          const updateOv = (patch: Partial<typeof ov>) => {
            onCommitDoc((prev) => ({
              ...prev,
              sectionOverrides: {
                ...prev.sectionOverrides,
                [inspectedSection.id]: { ...ov, ...patch }
              }
            }));
          };
          return (
            <>
              <div style={{ fontSize: 12.5, fontWeight: 700 }}>
                {line?.name || ''}
                {isEn ? ': ' : '：'}
                {sA?.name || ''} — {sB?.name || ''}
              </div>
              <div className="pro-card__hint">
                {isEn ? (
                  <>
                    Effective length: <strong>{(measured.meters / 1000).toFixed(2)} km</strong> (
                    {measured.meters} m · {getDistanceSourceLabel(measured.source, language)})
                  </>
                ) : (
                  <>
                    有效里程：<strong>{(measured.meters / 1000).toFixed(2)} km</strong>（
                    {measured.meters} 米 · 来源：{getDistanceSourceLabel(measured.source, language)}）
                  </>
                )}
              </div>
              <div className="pro-field-row">
                <div className="pro-field">
                  <label>{isEn ? 'Distance Override (m)' : '里程覆写 (米)'}</label>
                  <input
                    type="number"
                    className="pro-input"
                    placeholder={isEn ? 'Auto' : '自动测算'}
                    value={ov.distanceMetersOverride ?? ''}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      updateOv({
                        distanceMetersOverride:
                          raw === '' ? undefined : Math.max(30, Math.min(200000, Number(raw)))
                      });
                    }}
                  />
                </div>
                <div className="pro-field">
                  <label>{isEn ? 'Speed Limit (km/h)' : '区间限速 (km/h)'}</label>
                  <input
                    type="number"
                    className="pro-input"
                    placeholder={isEn ? 'Line max' : '同最高速'}
                    value={ov.speedLimitKmh ?? ''}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      updateOv({
                        speedLimitKmh:
                          raw === '' ? undefined : Math.max(15, Math.min(350, Number(raw)))
                      });
                    }}
                  />
                </div>
              </div>
              {(() => {
                const tracks = sectionTracksPerDirection(ov);
                const fastCats = ov.fastTrackCategories || DEFAULT_FAST_TRACK_CATEGORIES;
                const setTracks = (n: number) => {
                  const { tracksPerDirection: _t, fastTrackCategories: _c, ...rest } = ov;
                  void _t;
                  void _c;
                  onCommitDoc((prev) => ({
                    ...prev,
                    sectionOverrides: {
                      ...prev.sectionOverrides,
                      [inspectedSection.id]: n >= 2 ? { ...rest, tracksPerDirection: 2 } : rest
                    }
                  }));
                };
                return (
                  <>
                    <div className="pro-field">
                      <label>{isEn ? 'Tracks per Direction' : '每方向轨道数'}</label>
                      <div className="pro-quick-grid">
                        <button
                          type="button"
                          className={`pro-btn pro-btn--sm${tracks < 2 ? ' pro-btn--primary' : ''}`}
                          onClick={() => setTracks(1)}
                        >
                          {isEn ? '1 Track (Double)' : '1 条（复线）'}
                        </button>
                        <button
                          type="button"
                          className={`pro-btn pro-btn--sm${tracks >= 2 ? ' pro-btn--primary' : ''}`}
                          onClick={() => setTracks(2)}
                          title={
                            isEn
                              ? 'Directional quad-track: separate fast & local tracks per direction for free overtaking'
                              : '方向别复复线：每方向快线 + 缓行线，快慢车分轨运行、区间内可随时越行'
                          }
                        >
                          {isEn ? '2 Tracks (Quad)' : '2 条（复复线）'}
                        </button>
                      </div>
                    </div>
                    {tracks >= 2 && (
                      <div className="pro-field">
                        <label>
                          {isEn
                            ? 'Inner Fast-Track Services (others use outer local track)'
                            : '走内侧快线的车种（其余走外侧缓行线）'}
                        </label>
                        <div className="pro-cap-chips">
                          {SERVICE_CATEGORY_ORDER.map((c) => {
                            const on = fastCats.includes(c);
                            return (
                              <button
                                key={c}
                                type="button"
                                className={`pro-cap-chip pro-cap-chip--btn${on ? ' is-on' : ''}`}
                                onClick={() =>
                                  updateOv({
                                    fastTrackCategories: on ? fastCats.filter((x) => x !== c) : [...fastCats, c]
                                  })
                                }
                              >
                                {getServiceCategoryLabel(c, language)}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}
            </>
          );
        })()}
      </div>

      <div className="pro-card">
        <div className="pro-card__title">
          <span>{isEn ? 'Directional Quad-Track Zones' : '方向别复复线区段'}</span>
          {quadZones.length > 0 && (
            <span className="pro-sider-header__badge">
              {isEn ? `${quadZones.length} zone(s)` : `${quadZones.length} 段`}
            </span>
          )}
        </div>
        <div className="pro-card__hint">
          {isEn
            ? 'Assign 2 tracks per direction over a range: express trains use inner fast tracks while locals run on outer tracks, overtaking freely without headway conflicts.'
            : '同一条线在某些区间每方向 2 条轨道：快车走内侧快线、各停走外侧缓行线，快慢车互不检算追踪、区间内可随时越行，出口并回复线处慢车自动顺延让行（如小田急 代代木上原—登户）。'}
        </div>
        <div className="pro-field">
          <label>{isEn ? 'Line' : '线路'}</label>
          <ProSelect
            value={quadLineId}
            ariaLabel={isEn ? 'Quad-track line' : '复复线所属线路'}
            onChange={(v) => {
              setQuadLineId(v);
              setQuadFromId('');
              setQuadToId('');
            }}
            options={lines.map((l) => ({ value: l.id, label: l.name }))}
          />
        </div>
        <div className="pro-field-row">
          {[
            { label: isEn ? 'From Station' : '起点站', value: quadFromId, set: setQuadFromId },
            { label: isEn ? 'To Station' : '终点站', value: quadToId, set: setQuadToId }
          ].map((f) => (
            <div key={f.label} className="pro-field">
              <label>{f.label}</label>
              <ProSelect
                value={f.value}
                placeholder={isEn ? 'Select station' : '请选择车站'}
                ariaLabel={f.label}
                onChange={(v) => f.set(v)}
                options={(lines.find((l) => l.id === quadLineId)?.stationIds || []).map((sid) => ({
                  value: sid,
                  label: stationMap.get(sid)?.name || sid
                }))}
              />
            </div>
          ))}
        </div>
        <div className="pro-field">
          <label>{isEn ? 'Fast-Track Service Tiers' : '走内侧快线的车种'}</label>
          <div className="pro-cap-chips">
            {SERVICE_CATEGORY_ORDER.map((c) => {
              const on = quadFastCats.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  className={`pro-cap-chip pro-cap-chip--btn${on ? ' is-on' : ''}`}
                  onClick={() => setQuadFastCats((prev) => (on ? prev.filter((x) => x !== c) : [...prev, c]))}
                >
                  {getServiceCategoryLabel(c, language)}
                </button>
              );
            })}
          </div>
        </div>
        <div className="pro-quick-grid">
          <button type="button" className="pro-btn pro-btn--primary pro-btn--sm" onClick={() => handleApplyQuadRange(2)}>
            {isEn ? 'Set Quad-Track' : '设为复复线'}
          </button>
          <button type="button" className="pro-btn pro-btn--sm" onClick={() => handleApplyQuadRange(1)}>
            {isEn ? 'Revert to Double' : '恢复为复线'}
          </button>
        </div>
        {quadZones.map((zone) => {
          const zl = lineMap.get(zone.lineId);
          const first = stationMap.get(zone.stationIds[0])?.name || zone.stationIds[0];
          const last = stationMap.get(zone.stationIds[zone.stationIds.length - 1])?.name || '';
          return (
            <div key={zone.key} className="pro-visit-row" style={{ gap: 8 }}>
              <div
                className="pro-visit-row__left"
                style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 1 }}
              >
                <span className="pro-visit-row__name">
                  <span style={{ color: zl?.color }}>{zl?.name || zone.lineId}</span> {first} — {last}
                </span>
                <span style={{ fontSize: 10, color: 'var(--color-text-muted)' }}>
                  {isEn
                    ? `${zone.sectionIds.length} sec · Fast: `
                    : `${zone.sectionIds.length} 区间 · 快线：`}
                  {zone.fastTrackCategories.length > 0
                    ? zone.fastTrackCategories
                        .map((c) => getServiceCategoryShortLabel(c, language))
                        .join(isEn ? ', ' : '、')
                    : isEn
                      ? 'None'
                      : '无'}
                  {zone.mixed ? (isEn ? ' (mixed)' : '（各区间不一致）') : ''}
                </span>
              </div>
              <button
                type="button"
                className="pro-btn pro-btn--sm pro-btn--danger"
                style={{ flexShrink: 0 }}
                onClick={() =>
                  onCommitDoc((prev) => {
                    const nextOv = { ...prev.sectionOverrides };
                    zone.sectionIds.forEach((id) => {
                      const { tracksPerDirection: _t, fastTrackCategories: _c, ...rest } = nextOv[id] || {};
                      void _t;
                      void _c;
                      if (Object.keys(rest).length > 0) nextOv[id] = rest;
                      else delete nextOv[id];
                    });
                    return { ...prev, sectionOverrides: nextOv };
                  })
                }
              >
                {isEn ? 'Remove' : '移除'}
              </button>
            </div>
          );
        })}
      </div>
    </>
  );
};

export default SpecsPanel;
