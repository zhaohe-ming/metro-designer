import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Tooltip } from 'antd';
import {
  AimOutlined,
  CloseOutlined,
  CompressOutlined,
  DownOutlined,
  SwapOutlined,
  UpOutlined
} from '@ant-design/icons';
import { isJunctionStation, Line as LineType, Station } from '../../types';
import {
  formatRouteDistance,
  formatRouteDuration,
  RouteOption,
  RoutePlanResult,
  RoutePlanTag
} from '../../lib/routePlanner';

/** 轻盈双节点路线图标（与左侧栏搜索按钮及广场工具栏视觉统一） */
export const RouteNavIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.55"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    style={{ display: 'inline-block', verticalAlign: '-0.15em' }}
  >
    <circle cx="3.5" cy="3.5" r="2" />
    <circle cx="12.5" cy="12.5" r="2" />
    <path d="M5.5 3.5H10a2.5 2.5 0 0 1 0 5H6a2.5 2.5 0 0 0 0 5h4.5" />
  </svg>
);

export type RoutePickTarget = 'from' | 'to' | null;

export interface RoutePlannerPanelProps {
  open: boolean;
  readOnly: boolean;
  isCompact: boolean;
  language: 'zh-CN' | 'en-US';
  stations: Station[];
  stationById: Map<string, Station>;
  stationToLines: Map<string, LineType[]>;
  fromStationId: string | null;
  toStationId: string | null;
  pickTarget: RoutePickTarget;
  planResult: RoutePlanResult | null;
  selectedOptionIndex: number;
  hasNonOperatingTracks?: boolean;
  includePlanned?: boolean;
  onToggleIncludePlanned?: (next: boolean) => void;
  onChangeFromStationId: (id: string | null) => void;
  onChangeToStationId: (id: string | null) => void;
  onSwapStations: () => void;
  onSetPickTarget: (target: RoutePickTarget) => void;
  onSelectOptionIndex: (index: number) => void;
  onFitRoute: () => void;
  onCenterOnStation: (stationId: string) => void;
  onClear: () => void;
  onClose: () => void;
}

function getTagLabel(tag: RoutePlanTag, isEn: boolean): string {
  switch (tag) {
    case 'best':
      return isEn ? 'Best' : '综合推荐';
    case 'fastest':
      return isEn ? 'Fastest' : '推荐最快';
    case 'fewest_transfers':
      return isEn ? 'Fewest transfers' : '最少换乘';
    case 'shortest':
      return isEn ? 'Shortest' : '更短里程';
  }
}

const RoutePlannerPanel: React.FC<RoutePlannerPanelProps> = ({
  open,
  readOnly,
  isCompact,
  language,
  stations,
  stationById,
  stationToLines,
  fromStationId,
  toStationId,
  pickTarget,
  planResult,
  selectedOptionIndex,
  hasNonOperatingTracks = false,
  includePlanned = true,
  onToggleIncludePlanned,
  onChangeFromStationId,
  onChangeToStationId,
  onSwapStations,
  onSetPickTarget,
  onSelectOptionIndex,
  onFitRoute,
  onCenterOnStation,
  onClear,
  onClose
}) => {
  const isEn = language === 'en-US';
  const [activeField, setActiveField] = useState<'from' | 'to' | null>(null);
  const [fromQuery, setFromQuery] = useState('');
  const [toQuery, setToQuery] = useState('');
  const [expandedLegs, setExpandedLegs] = useState<Record<number, boolean>>({});
  const fromInputRef = useRef<HTMLInputElement>(null);
  const toInputRef = useRef<HTMLInputElement>(null);

  const fromStation = fromStationId ? stationById.get(fromStationId) || null : null;
  const toStation = toStationId ? stationById.get(toStationId) || null : null;

  useEffect(() => {
    setFromQuery(fromStation ? fromStation.name : '');
  }, [fromStationId, fromStation]);

  useEffect(() => {
    setToQuery(toStation ? toStation.name : '');
  }, [toStationId, toStation]);

  useEffect(() => {
    setExpandedLegs({});
  }, [fromStationId, toStationId, selectedOptionIndex]);

  useEffect(() => {
    if (!open) {
      setActiveField(null);
      return;
    }
    // 打开面板且尚缺起点或终点时自动聚焦空栏
    if (!pickTarget) {
      window.requestAnimationFrame(() => {
        if (!fromStationId) fromInputRef.current?.focus();
        else if (!toStationId) toInputRef.current?.focus();
      });
    }
  }, [open, fromStationId, toStationId, pickTarget]);

  const realStations = useMemo(
    () => stations.filter((st) => !isJunctionStation(st) && Boolean(st.name?.trim())),
    [stations]
  );

  const suggestions = useMemo(() => {
    if (!activeField) return [] as Station[];
    const raw = (activeField === 'from' ? fromQuery : toQuery).trim().toLowerCase().replace(/\s+/g, '');
    const selectedName =
      activeField === 'from'
        ? (fromStation?.name || '').trim().toLowerCase().replace(/\s+/g, '')
        : (toStation?.name || '').trim().toLowerCase().replace(/\s+/g, '');
    const query = raw && raw === selectedName ? '' : raw;
    if (!query) {
      // 无输入时优先展示换乘枢纽站，便于快速体验
      return [...realStations]
        .sort((a, b) => (stationToLines.get(b.id)?.length || 0) - (stationToLines.get(a.id)?.length || 0))
        .slice(0, 14);
    }
    return realStations
      .filter((st) => {
        const compactName = st.name.toLowerCase().replace(/\s+/g, '');
        if (compactName.includes(query)) return true;
        if (st.subName && st.subName.toLowerCase().replace(/\s+/g, '').includes(query)) return true;
        const lines = stationToLines.get(st.id) || [];
        return lines.some((l) => l.name.toLowerCase().replace(/\s+/g, '').includes(query));
      })
      .slice(0, 16);
  }, [activeField, fromQuery, toQuery, fromStation, toStation, realStations, stationToLines]);

  const activeOption: RouteOption | null =
    planResult?.status === 'ok' && planResult.options.length > 0
      ? planResult.options[Math.min(selectedOptionIndex, planResult.options.length - 1)]
      : null;

  if (!open) return null;

  const commitStation = (field: 'from' | 'to', st: Station) => {
    if (field === 'from') {
      onChangeFromStationId(st.id);
      setFromQuery(st.name);
      setActiveField(null);
      if (!toStationId) {
        window.requestAnimationFrame(() => toInputRef.current?.focus());
      }
    } else {
      onChangeToStationId(st.id);
      setToQuery(st.name);
      setActiveField(null);
    }
  };

  return (
    <section
      className={`metro-route-planner${readOnly ? ' is-readonly' : ''}${isCompact ? ' is-compact' : ''}`}
      role="region"
      aria-label={isEn ? 'Route planner' : '路线规划'}
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="metro-route-planner__header">
        <div className="metro-route-planner__title">
          <RouteNavIcon size={15} />
          <span>{isEn ? 'Route Planner' : '路线规划'}</span>
        </div>
        <div className="metro-route-planner__header-actions">
          {(fromStationId || toStationId) && (
            <button
              type="button"
              className="metro-route-planner__text-btn"
              onClick={() => {
                onClear();
                setFromQuery('');
                setToQuery('');
              }}
            >
              {isEn ? 'Clear' : '清空'}
            </button>
          )}
          <button
            type="button"
            className="metro-route-planner__icon-btn"
            onClick={onClose}
            aria-label={isEn ? 'Close route planner' : '关闭路线规划'}
          >
            <CloseOutlined style={{ fontSize: 12 }} />
          </button>
        </div>
      </div>

      {/* 起终点双输入区 + 一键互换 */}
      <div className="metro-route-planner__inputs">
        <div className="metro-route-planner__fields">
          <div className={`metro-route-planner__field${activeField === 'from' ? ' is-focused' : ''}${pickTarget === 'from' ? ' is-picking' : ''}`}>
            <span className="metro-route-planner__dot is-origin" aria-hidden="true" />
            <input
              ref={fromInputRef}
              className="metro-route-planner__input"
              value={fromQuery}
              placeholder={isEn ? 'Origin station…' : '输入或点选起点站…'}
              aria-label={isEn ? 'Origin station' : '起点站'}
              onFocus={() => {
                setActiveField('from');
                if (pickTarget) onSetPickTarget(null);
              }}
              onChange={(e) => {
                setFromQuery(e.target.value);
                if (!e.target.value.trim()) onChangeFromStationId(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && suggestions[0]) {
                  e.preventDefault();
                  commitStation('from', suggestions[0]);
                } else if (e.key === 'Escape') {
                  setActiveField(null);
                }
              }}
            />
            {fromQuery ? (
              <button
                type="button"
                className="metro-route-planner__mini-icon"
                onClick={() => {
                  setFromQuery('');
                  onChangeFromStationId(null);
                  fromInputRef.current?.focus();
                }}
                aria-label={isEn ? 'Clear origin' : '清除起点'}
              >
                <CloseOutlined style={{ fontSize: 10 }} />
              </button>
            ) : null}
            <Tooltip title={isEn ? 'Pick origin on map' : '在画布上点选起点'}>
              <button
                type="button"
                className={`metro-route-planner__mini-icon${pickTarget === 'from' ? ' is-active' : ''}`}
                onClick={() => {
                  setActiveField(null);
                  onSetPickTarget(pickTarget === 'from' ? null : 'from');
                }}
                aria-label={isEn ? 'Pick origin on map' : '在画布上点选起点'}
              >
                <AimOutlined style={{ fontSize: 12 }} />
              </button>
            </Tooltip>
          </div>

          <div className={`metro-route-planner__field${activeField === 'to' ? ' is-focused' : ''}${pickTarget === 'to' ? ' is-picking' : ''}`}>
            <span className="metro-route-planner__dot is-dest" aria-hidden="true" />
            <input
              ref={toInputRef}
              className="metro-route-planner__input"
              value={toQuery}
              placeholder={isEn ? 'Destination station…' : '输入或点选终点站…'}
              aria-label={isEn ? 'Destination station' : '终点站'}
              onFocus={() => {
                setActiveField('to');
                if (pickTarget) onSetPickTarget(null);
              }}
              onChange={(e) => {
                setToQuery(e.target.value);
                if (!e.target.value.trim()) onChangeToStationId(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && suggestions[0]) {
                  e.preventDefault();
                  commitStation('to', suggestions[0]);
                } else if (e.key === 'Escape') {
                  setActiveField(null);
                }
              }}
            />
            {toQuery ? (
              <button
                type="button"
                className="metro-route-planner__mini-icon"
                onClick={() => {
                  setToQuery('');
                  onChangeToStationId(null);
                  toInputRef.current?.focus();
                }}
                aria-label={isEn ? 'Clear destination' : '清除终点'}
              >
                <CloseOutlined style={{ fontSize: 10 }} />
              </button>
            ) : null}
            <Tooltip title={isEn ? 'Pick destination on map' : '在画布上点选终点'}>
              <button
                type="button"
                className={`metro-route-planner__mini-icon${pickTarget === 'to' ? ' is-active' : ''}`}
                onClick={() => {
                  setActiveField(null);
                  onSetPickTarget(pickTarget === 'to' ? null : 'to');
                }}
                aria-label={isEn ? 'Pick destination on map' : '在画布上点选终点'}
              >
                <AimOutlined style={{ fontSize: 12 }} />
              </button>
            </Tooltip>
          </div>
        </div>

        <Tooltip title={isEn ? 'Swap origin & destination' : '互换起终点'}>
          <button
            type="button"
            className="metro-route-planner__swap-btn"
            onClick={onSwapStations}
            disabled={!fromStationId && !toStationId}
            aria-label={isEn ? 'Swap origin & destination' : '互换起终点'}
          >
            <SwapOutlined rotate={90} style={{ fontSize: 13 }} />
          </button>
        </Tooltip>
      </div>

      {/* 在建 / 规划区间过滤切换（仅当线网存在非运营区间时自动显现） */}
      {hasNonOperatingTracks && onToggleIncludePlanned ? (
        <div className="metro-route-planner__scope" role="group" aria-label={isEn ? 'Track scope' : '线路范围'}>
          <button
            type="button"
            className={`metro-route-planner__scope-btn${!includePlanned ? ' is-active' : ''}`}
            onClick={() => onToggleIncludePlanned(false)}
          >
            {isEn ? 'Operating only' : '仅查已运营'}
          </button>
          <button
            type="button"
            className={`metro-route-planner__scope-btn${includePlanned ? ' is-active' : ''}`}
            onClick={() => onToggleIncludePlanned(true)}
          >
            {isEn ? 'Include U/C & planned' : '含在建 / 规划'}
          </button>
        </div>
      ) : null}

      {/* 模糊搜站下拉建议列表 */}
      {activeField ? (
        <div className="metro-route-planner__suggestions">
          {suggestions.length === 0 ? (
            <div className="metro-route-planner__empty">
              {isEn ? 'No matching stations' : '未找到匹配站点'}
            </div>
          ) : (
            suggestions.map((st) => {
              const passing = stationToLines.get(st.id) || [];
              return (
                <button
                  key={st.id}
                  type="button"
                  className="metro-route-planner__suggestion"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    commitStation(activeField, st);
                  }}
                >
                  <span className="metro-route-planner__suggestion-label">
                    <span className="metro-route-planner__suggestion-name">{st.name}</span>
                    {st.subName ? (
                      <span className="metro-route-planner__suggestion-sub">{st.subName}</span>
                    ) : null}
                  </span>
                  <span className="metro-route-planner__suggestion-dots">
                    {passing.slice(0, 5).map((l) => (
                      <i key={l.id} style={{ backgroundColor: l.color }} title={l.name} />
                    ))}
                    {passing.length > 5 ? <small>+{passing.length - 5}</small> : null}
                  </span>
                </button>
              );
            })
          )}
        </div>
      ) : null}

      {/* 路线结果区 */}
      {!activeField && !fromStationId && !toStationId ? (
        <div className="metro-route-planner__hint">
          {isEn
            ? 'Pick two stations above, or click/right-click any station on the map to set origin & destination.'
            : '输入站名、点右侧准星在图上选站，或点击/右键任意站点设为起点和终点。'}
        </div>
      ) : null}

      {!activeField && fromStationId && !toStationId ? (
        <div className="metro-route-planner__hint">
          {isEn
            ? 'Origin set. Choose a destination station or click a station on the map.'
            : '已设起点，请选择终点站或点右侧准星在画布点选。'}
        </div>
      ) : null}

      {!activeField && !fromStationId && toStationId ? (
        <div className="metro-route-planner__hint">
          {isEn
            ? 'Destination set. Choose an origin station or click a station on the map.'
            : '已设终点，请选择起点站或点右侧准星在画布点选。'}
        </div>
      ) : null}

      {!activeField && planResult?.status === 'same_station' ? (
        <div className="metro-route-planner__empty">
          {isEn ? 'Origin and destination are the same station.' : '起点与终点为同一车站'}
        </div>
      ) : null}

      {!activeField && planResult?.status === 'unreachable' ? (
        <div className="metro-route-planner__empty">
          {planResult.blockedByPlannedOnly && !includePlanned && onToggleIncludePlanned ? (
            <div className="metro-route-planner__empty-cta">
              <span>
                {isEn
                  ? 'No operating-only path found. A route exists via under-construction or planned sections.'
                  : '仅已运营线路暂未连通，该起终点需途经在建或规划区间'}
              </span>
              <button
                type="button"
                className="metro-route-planner__cta-btn"
                onClick={() => onToggleIncludePlanned(true)}
              >
                {isEn ? 'Include U/C & planned tracks' : '包含在建 / 规划重新查询'}
              </button>
            </div>
          ) : isEn ? (
            'No connected rail path found between these two stations.'
          ) : (
            '两站之间暂未通过线路连通，请检查线路区间或换乘连接'
          )}
        </div>
      ) : null}

      {!activeField && activeOption && planResult?.status === 'ok' ? (
        <div className="metro-route-planner__body">
          {/* 1–3 条对比方案选择条 */}
          <div className="metro-route-planner__options" role="tablist" aria-label={isEn ? 'Route options' : '推荐方案'}>
            {planResult.options.map((opt, idx) => {
              const isSelected = idx === Math.min(selectedOptionIndex, planResult.options.length - 1);
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`metro-route-planner__option${isSelected ? ' is-selected' : ''}`}
                  onClick={() => onSelectOptionIndex(idx)}
                >
                  <div className="metro-route-planner__option-top">
                    <span className="metro-route-planner__option-tag">{getTagLabel(opt.tag, isEn)}</span>
                    <span className="metro-route-planner__option-time">
                      {formatRouteDuration(opt.totalDurationSec, isEn)}
                    </span>
                  </div>
                  <div className="metro-route-planner__option-meta">
                    <span>
                      {isEn
                        ? `${opt.totalStops} stop${opt.totalStops === 1 ? '' : 's'}`
                        : `${opt.totalStops} 站`}
                    </span>
                    <span>·</span>
                    <span>
                      {opt.transferCount === 0
                        ? isEn
                          ? 'Direct'
                          : '直达'
                        : isEn
                          ? `${opt.transferCount} transfer${opt.transferCount === 1 ? '' : 's'}`
                          : `换乘 ${opt.transferCount} 次`}
                    </span>
                    <span>·</span>
                    <span>{formatRouteDistance(opt.totalDistanceMeters, opt.distanceIsApproximate, isEn)}</span>
                  </div>
                  {opt.usesExpress || opt.usesThroughService || opt.hasUnderConstruction || opt.hasPlanned ? (
                    <div className="metro-route-planner__option-badges">
                      {opt.usesExpress ? (
                        <span className="metro-route-planner__badge is-express">
                          {isEn ? 'Express' : '快车'}
                        </span>
                      ) : null}
                      {opt.usesThroughService ? (
                        <span className="metro-route-planner__badge is-through">
                          {isEn ? 'Through' : '直通免换乘'}
                        </span>
                      ) : null}
                      {opt.hasUnderConstruction ? (
                        <span className="metro-route-planner__badge is-uc">
                          {isEn ? 'Under Const.' : '含在建段'}
                        </span>
                      ) : null}
                      {opt.hasPlanned ? (
                        <span className="metro-route-planner__badge is-planned">
                          {isEn ? 'Planned' : '含规划段'}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* 详细换乘步骤时间轴 */}
          <div className="metro-route-planner__timeline">
            {(() => {
              const leadingWalk = (activeOption.outOfStationTransfers || []).find((w) => w.afterLegIndex === -1);
              if (!leadingWalk) return null;
              const fromName = stationById.get(leadingWalk.fromStationId)?.name || leadingWalk.fromStationId;
              const toName = stationById.get(leadingWalk.toStationId)?.name || leadingWalk.toStationId;
              return (
                <>
                  <button
                    type="button"
                    className="metro-route-planner__stop-row is-major"
                    onClick={() => onCenterOnStation(leadingWalk.fromStationId)}
                  >
                    <span className="metro-route-planner__node-pin is-origin">{isEn ? 'S' : '起'}</span>
                    <span className="metro-route-planner__stop-name">{fromName}</span>
                  </button>
                  <div className="metro-route-transfer-walk">
                    <span className="metro-route-transfer-walk__badge">{isEn ? 'Walk' : '站外步行'}</span>
                    <span>
                      {isEn ? `Walk to ${toName}` : `步行至「${toName}」进站`}
                      {leadingWalk.label ? ` · ${leadingWalk.label}` : ''}
                    </span>
                  </div>
                </>
              );
            })()}
            {activeOption.legs.map((leg, idx) => {
              const startName = stationById.get(leg.fromStationId)?.name || leg.fromStationId;
              const endName = stationById.get(leg.toStationId)?.name || leg.toStationId;
              const midStops = leg.stopStationIds.slice(1, -1);
              const isExpanded = Boolean(expandedLegs[idx]);
              const isLastLeg = idx === activeOption.legs.length - 1;
              const leadingWalk = (activeOption.outOfStationTransfers || []).find((w) => w.afterLegIndex === -1);
              const walkBeforeLeg = idx > 0
                ? (activeOption.outOfStationTransfers || []).find((w) => w.afterLegIndex === idx - 1)
                : undefined;
              const walkAfterLastLeg = isLastLeg
                ? (activeOption.outOfStationTransfers || []).find((w) => w.afterLegIndex === idx)
                : undefined;

              return (
                <div key={`${leg.lineId}-${idx}`} className="metro-route-planner__leg">
                  {walkBeforeLeg ? (
                    <>
                      <button
                        type="button"
                        className="metro-route-planner__stop-row is-major"
                        onClick={() => onCenterOnStation(walkBeforeLeg.fromStationId)}
                      >
                        <span className="metro-route-planner__node-pin is-transfer">
                          {isEn ? 'T' : '换'}
                        </span>
                        <span className="metro-route-planner__stop-name">
                          {stationById.get(walkBeforeLeg.fromStationId)?.name || walkBeforeLeg.fromStationId}
                        </span>
                        <span className="metro-route-planner__transfer-hint">
                          {isEn ? 'Exit station' : '出站'}
                        </span>
                      </button>
                      <div className="metro-route-transfer-walk">
                        <span className="metro-route-transfer-walk__badge">
                          {isEn ? 'Out-of-station' : '站外换乘'}
                        </span>
                        <span>
                          {isEn ? `Walk to ${startName}` : `出站步行至「${startName}」`}
                          {walkBeforeLeg.label ? ` · ${walkBeforeLeg.label}` : ''}
                        </span>
                      </div>
                    </>
                  ) : null}
                  {/* 上车站节点 */}
                  <button
                    type="button"
                    className="metro-route-planner__stop-row is-major"
                    onClick={() => onCenterOnStation(leg.fromStationId)}
                  >
                    <span
                      className={`metro-route-planner__node-pin ${idx === 0 && !leadingWalk ? 'is-origin' : 'is-transfer'}`}
                      style={idx > 0 || leadingWalk ? { borderColor: leg.lineColor } : undefined}
                    >
                      {idx === 0 && !leadingWalk ? (isEn ? 'S' : '起') : isEn ? 'T' : '换'}
                    </span>
                    <span className="metro-route-planner__stop-name">{startName}</span>
                    {idx > 0 ? (
                      <span className="metro-route-planner__transfer-hint">
                        {walkBeforeLeg
                          ? isEn
                            ? 'Re-enter'
                            : '重新进站'
                          : isEn
                            ? 'Transfer'
                            : '站内换乘'}
                      </span>
                    ) : null}
                  </button>

                  {/* 乘坐段 */}
                  <div
                    className={`metro-route-planner__segment${
                      leg.hasUnderConstruction || leg.hasPlanned ? ' is-non-operating' : ''
                    }`}
                    style={{ borderLeftColor: leg.lineColor }}
                  >
                    <div className="metro-route-planner__segment-head">
                      <span
                        className="metro-route-planner__line-pill"
                        style={{ backgroundColor: leg.lineColor }}
                      >
                        {leg.lineName}
                      </span>
                      {leg.servicePatternName ? (
                        <span className="metro-route-planner__badge is-express">
                          {leg.servicePatternName}
                          {leg.skippedStopCount
                            ? isEn
                              ? ` · skips ${leg.skippedStopCount}`
                              : ` · 越 ${leg.skippedStopCount} 站`
                            : ''}
                        </span>
                      ) : null}
                      {leg.isThroughService ? (
                        <span className="metro-route-planner__badge is-through">
                          {isEn ? 'Through' : '跨线直通'}
                        </span>
                      ) : null}
                      {leg.hasUnderConstruction ? (
                        <span className="metro-route-planner__badge is-uc">
                          {isEn ? 'Under Const.' : '在建中'}
                        </span>
                      ) : null}
                      {leg.hasPlanned ? (
                        <span className="metro-route-planner__badge is-planned">
                          {isEn ? 'Planned' : '规划中'}
                        </span>
                      ) : null}
                    </div>
                    <div className="metro-route-planner__segment-sub">
                      {leg.directionLabel
                        ? isEn
                          ? `Towards ${leg.directionLabel} · `
                          : `开往 ${leg.directionLabel} · `
                        : ''}
                      {isEn
                        ? `${leg.stopCount} stop${leg.stopCount === 1 ? '' : 's'} · ${formatRouteDuration(leg.durationSec, true)}`
                        : `乘坐 ${leg.stopCount} 站 · ${formatRouteDuration(leg.durationSec, false)}`}
                    </div>

                    {midStops.length > 0 ? (
                      <>
                        <button
                          type="button"
                          className="metro-route-planner__expand-btn"
                          onClick={() =>
                            setExpandedLegs((prev) => ({ ...prev, [idx]: !prev[idx] }))
                          }
                        >
                          {isExpanded ? <UpOutlined style={{ fontSize: 10 }} /> : <DownOutlined style={{ fontSize: 10 }} />}
                          <span>
                            {isExpanded
                              ? isEn
                                ? 'Hide stops'
                                : '收起途经站'
                              : isEn
                                ? `Show ${midStops.length} intermediate stop${midStops.length === 1 ? '' : 's'}`
                                : `展开途经 ${midStops.length} 站`}
                          </span>
                        </button>
                        {isExpanded ? (
                          <div className="metro-route-planner__mid-list">
                            {midStops.map((midId) => (
                              <button
                                key={midId}
                                type="button"
                                className="metro-route-planner__mid-stop"
                                onClick={() => onCenterOnStation(midId)}
                              >
                                <i style={{ borderColor: leg.lineColor }} />
                                <span>{stationById.get(midId)?.name || midId}</span>
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </>
                    ) : null}
                  </div>

                  {/* 末段终点节点 */}
                  {isLastLeg ? (
                    walkAfterLastLeg ? (
                      <>
                        <button
                          type="button"
                          className="metro-route-planner__stop-row is-major"
                          onClick={() => onCenterOnStation(leg.toStationId)}
                        >
                          <span className="metro-route-planner__node-pin is-transfer">
                            {isEn ? 'T' : '换'}
                          </span>
                          <span className="metro-route-planner__stop-name">{endName}</span>
                          <span className="metro-route-planner__transfer-hint">
                            {isEn ? 'Exit station' : '出站'}
                          </span>
                        </button>
                        <div className="metro-route-transfer-walk">
                          <span className="metro-route-transfer-walk__badge">{isEn ? 'Walk' : '站外步行'}</span>
                          <span>
                            {isEn
                              ? `Walk to ${stationById.get(walkAfterLastLeg.toStationId)?.name || walkAfterLastLeg.toStationId}`
                              : `步行至「${stationById.get(walkAfterLastLeg.toStationId)?.name || walkAfterLastLeg.toStationId}」`}
                            {walkAfterLastLeg.label ? ` · ${walkAfterLastLeg.label}` : ''}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="metro-route-planner__stop-row is-major"
                          onClick={() => onCenterOnStation(walkAfterLastLeg.toStationId)}
                        >
                          <span className="metro-route-planner__node-pin is-dest">
                            {isEn ? 'E' : '终'}
                          </span>
                          <span className="metro-route-planner__stop-name">
                            {stationById.get(walkAfterLastLeg.toStationId)?.name || walkAfterLastLeg.toStationId}
                          </span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="metro-route-planner__stop-row is-major"
                        onClick={() => onCenterOnStation(leg.toStationId)}
                      >
                        <span className="metro-route-planner__node-pin is-dest">
                          {isEn ? 'E' : '终'}
                        </span>
                        <span className="metro-route-planner__stop-name">{endName}</span>
                      </button>
                    )
                  ) : null}
                </div>
              );
            })}
          </div>

          <div className="metro-route-planner__footer">
            <button type="button" className="metro-route-planner__fit-btn" onClick={onFitRoute}>
              <CompressOutlined style={{ fontSize: 12 }} />
              <span>{isEn ? 'Fit route' : '定位路径视野'}</span>
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
};

export default RoutePlannerPanel;
