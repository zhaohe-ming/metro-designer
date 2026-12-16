import React from 'react';
import { message } from 'antd';
import {
  ArrowDownOutlined,
  ArrowLeftOutlined,
  ArrowRightOutlined,
  ArrowUpOutlined,
  BgColorsOutlined,
  DeleteOutlined,
  DisconnectOutlined,
  EditOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  LinkOutlined,
  NodeIndexOutlined,
  PictureOutlined,
  PlusCircleOutlined,
  QuestionCircleOutlined,
  ReloadOutlined,
  SwapOutlined
} from '@ant-design/icons';
import {
  BuildStatus,
  isJunctionStation,
  Line as LineType,
  MapSettings,
  normalizeStationBadges,
  Section,
  Station,
  StationLabelPosition,
  TransferLink,
  Waypoint
} from '../../types';
import { LegendCardIcon } from './MapLegendCard';
import { SectionParallelMeta } from '../../lib/offsetPath';
import {
  CanvasColorModalState,
  CanvasContextMenuState,
  CanvasTool,
  generateNextStationName,
  getDefaultCanvasBackground,
  LABEL_POSITION_OPTIONS,
  SectionContextMenuState,
  StationContextMenuState,
  StationInfoModalState
} from './canvasUtils';

export interface CanvasContextMenusProps {
  isCompact: boolean;
  isEn: boolean;
  lines: LineType[];
  stations: Station[];
  lineById: Map<string, LineType>;
  sectionById: Map<string, Section>;
  currentLineId: string | null;
  currentLine: LineType | null;
  mapSettings: MapSettings;
  stageSize: { width: number; height: number };
  canvasBackgroundColor: string;
  hasReferenceBgImage: boolean;
  referenceBgOpacity: number;
  referenceBgCalibrating?: boolean;
  canvasContextMenu: CanvasContextMenuState;
  sectionContextMenu: SectionContextMenuState;
  stationContextMenu: StationContextMenuState;
  parallelMetaBySectionId: Map<string, SectionParallelMeta>;
  stageRef: React.MutableRefObject<any>;
  imageInputRef: React.RefObject<HTMLInputElement>;
  getStationColor: (stationId: string) => string;
  getSectionWaypoints: (sectionId: string) => Waypoint[];
  writeSectionWaypoints: (sectionId: string, nextWaypoints: Waypoint[]) => void;
  getWaypointDisplayPoint: (point: Waypoint) => { x: number; y: number };
  getPointerWorldPosition: (stage: any, pointer: { x: number; y: number }) => { x: number; y: number };
  requireSelectedLineForDraw: () => LineType | null;
  onCloseAllFloatingMenus: () => void;
  onOpenCheatsheet: () => void;
  onSetCanvasColorModal: (next: CanvasColorModalState) => void;
  onSetReferenceBgOpacity: (opacity: number) => void;
  onToggleReferenceBgCalibrating?: () => void;
  onClearReferenceBgImage: () => void;
  onSetCanvasBackgroundColor: (color: string) => void;
  onBeginInteraction?: () => void;
  onSelectLine?: (lineId: string) => void;
  onUpdateStation: (station: Station) => void;
  onDeleteStation: (stationId: string) => void;
  onRemoveStationFromLine?: (lineId: string, stationId: string) => void;
  onDeleteSection: (sectionId: string) => void;
  onUpdateSectionStatus?: (sectionId: string, status: BuildStatus) => void;
  onSetActiveTool: (tool: CanvasTool) => void;
  onSetDrawAnchorStationId: (id: string | null) => void;
  onSetDrawPendingWaypoints: (wps: Waypoint[]) => void;
  onSetInlineRename: (next: { stationId: string; value: string; originalName: string } | null) => void;
  onSetStationInfoModal: (next: StationInfoModalState) => void;
  onSetStationContextMenu: React.Dispatch<React.SetStateAction<StationContextMenuState>>;
  onInsertStationIntoSectionAt: (
    sec: Section,
    worldPos: { x: number; y: number },
    screenPos: { x: number; y: number },
    alsoConnectFromAnchor: boolean
  ) => void;
  onBranchFromSectionAt: (
    sec: Section,
    worldPos: { x: number; y: number },
    screenPos: { x: number; y: number },
    opts?: { atWaypointIndex?: number; alsoConnectFromAnchor?: boolean }
  ) => void;
  onReorderParallelSection: (sectionId: string, dir: 'swap' | 'prev' | 'next' | 'reset', singleOnly: boolean) => void;
  onSetSelectedWaypoint: (wp: { sectionId: string; waypointIndex: number } | null) => void;
  onSetArcEditorWaypoint: (wp: { sectionId: string; waypointIndex: number } | null) => void;
  onDeleteWaypoint: (sectionId: string, waypointIndex: number) => void;
  onSetRouteOrigin?: (stationId: string) => void;
  onSetRouteDestination?: (stationId: string) => void;
  legendVisible?: boolean;
  onToggleLegend?: () => void;
  transferLinks?: TransferLink[];
  onStartTransferLinkFrom?: (stationId: string) => void;
  onEditTransferLink?: (linkId: string) => void;
  onDeleteTransferLink?: (linkId: string) => void;
}

const CanvasContextMenus: React.FC<CanvasContextMenusProps> = ({
  isCompact,
  isEn,
  lines,
  stations,
  lineById,
  sectionById,
  currentLineId,
  currentLine,
  mapSettings,
  stageSize,
  canvasBackgroundColor,
  hasReferenceBgImage,
  referenceBgOpacity,
  referenceBgCalibrating,
  canvasContextMenu,
  sectionContextMenu,
  stationContextMenu,
  parallelMetaBySectionId,
  stageRef,
  imageInputRef,
  getStationColor,
  getSectionWaypoints,
  writeSectionWaypoints,
  getWaypointDisplayPoint,
  getPointerWorldPosition,
  requireSelectedLineForDraw,
  onCloseAllFloatingMenus,
  onOpenCheatsheet,
  onSetCanvasColorModal,
  onSetReferenceBgOpacity,
  onToggleReferenceBgCalibrating,
  onClearReferenceBgImage,
  onSetCanvasBackgroundColor,
  onBeginInteraction,
  onSelectLine,
  onUpdateStation,
  onDeleteStation,
  onRemoveStationFromLine,
  onDeleteSection,
  onUpdateSectionStatus,
  onSetActiveTool,
  onSetDrawAnchorStationId,
  onSetDrawPendingWaypoints,
  onSetInlineRename,
  onSetStationInfoModal,
  onSetStationContextMenu,
  onInsertStationIntoSectionAt,
  onBranchFromSectionAt,
  onReorderParallelSection,
  onSetSelectedWaypoint,
  onSetArcEditorWaypoint,
  onDeleteWaypoint,
  onSetRouteOrigin,
  onSetRouteDestination,
  legendVisible,
  onToggleLegend,
  transferLinks,
  onStartTransferLinkFrom,
  onEditTransferLink,
  onDeleteTransferLink
}) => {
  return (
    <>
      {isCompact && (stationContextMenu.visible || sectionContextMenu.visible || canvasContextMenu.visible) ? (
        <button
          type="button"
          className="metro-context-backdrop"
          aria-label="关闭编辑菜单"
          onClick={onCloseAllFloatingMenus}
        />
      ) : null}

      {/* 画布右键菜单 */}
      {canvasContextMenu.visible &&
        (() => {
          const menuLeft = Math.max(12, Math.min(canvasContextMenu.x, stageSize.width - 208));
          const menuTop = Math.max(12, Math.min(canvasContextMenu.y, stageSize.height - 220));
          return (
            <div
              className="canvas-context-menu metro-floating-menu"
              role="menu"
              aria-label="画布操作"
              onMouseDown={(e) => e.stopPropagation()}
              style={{ top: menuTop, left: menuLeft, zIndex: 1002 }}
            >
              <div className="metro-floating-menu__header">画布与引导</div>
              <button
                type="button"
                className="metro-floating-menu__item"
                onClick={() => {
                  onCloseAllFloatingMenus();
                  onOpenCheatsheet();
                }}
              >
                <QuestionCircleOutlined />
                <span>手势与快捷键指南</span>
              </button>
              {onToggleLegend ? (
                <button
                  type="button"
                  className="metro-floating-menu__item"
                  onClick={() => {
                    onCloseAllFloatingMenus();
                    onToggleLegend();
                  }}
                >
                  <LegendCardIcon size={14} />
                  <span>
                    {legendVisible
                      ? isEn
                        ? 'Hide Legend Card'
                        : '隐藏图例卡片'
                      : isEn
                        ? 'Show Legend Card'
                        : '显示自动图例卡片'}
                  </span>
                </button>
              ) : null}
              <div className="metro-floating-menu__divider" />
              <button
                type="button"
                className="metro-floating-menu__item"
                onClick={() => {
                  onCloseAllFloatingMenus();
                  onSetCanvasColorModal({
                    visible: true,
                    currentColor: canvasBackgroundColor,
                    showPicker: false
                  });
                }}
              >
                <BgColorsOutlined />
                <span>更改画布颜色</span>
              </button>
              <button
                type="button"
                className="metro-floating-menu__item"
                onClick={() => {
                  onCloseAllFloatingMenus();
                  imageInputRef.current?.click();
                }}
              >
                <PictureOutlined />
                <span>导入参考底图</span>
              </button>
              {hasReferenceBgImage ? (
                <>
                  {onToggleReferenceBgCalibrating ? (
                    <button
                      type="button"
                      className="metro-floating-menu__item"
                      onClick={() => {
                        onCloseAllFloatingMenus();
                        onToggleReferenceBgCalibrating();
                      }}
                    >
                      <SwapOutlined />
                      <span>
                        {referenceBgCalibrating
                          ? isEn
                            ? 'Lock Reference Image'
                            : '完成并锁定参考底图'
                          : isEn
                            ? 'Calibrate Position & Scale'
                            : '校准底图位置与大小'}
                      </span>
                    </button>
                  ) : null}
                  <div style={{ padding: '4px 10px 2px', fontSize: 11, fontWeight: 600, opacity: 0.65 }}>
                    {isEn ? 'Reference Opacity' : '参考底图透明度'}
                  </div>
                  <div className="metro-label-pos-row" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
                    {[0.3, 0.55, 0.8, 1].map((val) => (
                      <button
                        key={val}
                        type="button"
                        className={`metro-label-pos-chip${Math.abs(referenceBgOpacity - val) < 0.05 ? ' is-active' : ''}`}
                        onClick={() => onSetReferenceBgOpacity(val)}
                      >
                        {Math.round(val * 100)}%
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
              <button
                type="button"
                className="metro-floating-menu__item"
                disabled={!hasReferenceBgImage}
                onClick={() => {
                  onClearReferenceBgImage();
                  onCloseAllFloatingMenus();
                  message.success?.(isEn ? 'Reference image cleared' : '参考底图已清除');
                }}
              >
                <DeleteOutlined />
                <span>{isEn ? 'Clear Reference Image' : '清除参考底图'}</span>
              </button>
              <div className="metro-floating-menu__divider" />
              <button
                type="button"
                className="metro-floating-menu__item"
                onClick={() => {
                  onSetCanvasBackgroundColor(getDefaultCanvasBackground(mapSettings.canvasTheme));
                  onCloseAllFloatingMenus();
                }}
              >
                <ReloadOutlined />
                <span>恢复默认画布色</span>
              </button>
            </div>
          );
        })()}

      {/* 区间与途经点一级右键菜单（点击「调整圆弧」后才打开二级圆弧面板） */}
      {sectionContextMenu.visible && sectionContextMenu.sectionKey
        ? (() => {
            const sectionKey = sectionContextMenu.sectionKey!;
            const pointIndex = sectionContextMenu.waypointIndex;
            const sectionWaypoints = getSectionWaypoints(sectionKey);
            const currentPoint = pointIndex === null ? null : sectionWaypoints[pointIndex];
            const menuLeft = Math.max(12, Math.min(sectionContextMenu.x, stageSize.width - 236));
            const menuTop = Math.max(12, Math.min(sectionContextMenu.y, stageSize.height - 260));

            return (
              <div
                className="section-context-menu metro-floating-menu"
                role="region"
                aria-label="区间操作"
                onMouseDown={(e) => e.stopPropagation()}
                style={{ top: menuTop, left: menuLeft, zIndex: 1000, minWidth: 214 }}
              >
                {sectionContextMenu.waypointOnly && currentPoint && pointIndex !== null ? (
                  <>
                    <div className="metro-floating-menu__header">途经点 #{pointIndex + 1}</div>
                    <button
                      type="button"
                      className="metro-floating-menu__item"
                      onClick={() => {
                        const sec = sectionById.get(sectionKey);
                        onCloseAllFloatingMenus();
                        if (sec) {
                          onBranchFromSectionAt(
                            sec,
                            getWaypointDisplayPoint(currentPoint),
                            { x: sectionContextMenu.x, y: sectionContextMenu.y },
                            { atWaypointIndex: pointIndex, alsoConnectFromAnchor: false }
                          );
                        }
                      }}
                    >
                      <NodeIndexOutlined />
                      <span>{isEn ? 'Branch from this waypoint' : '在此途经点引出支线'}</span>
                    </button>
                    <button
                      type="button"
                      className="metro-floating-menu__item"
                      onClick={() => {
                        onCloseAllFloatingMenus();
                        onSetSelectedWaypoint({ sectionId: sectionKey, waypointIndex: pointIndex });
                        onSetArcEditorWaypoint({ sectionId: sectionKey, waypointIndex: pointIndex });
                      }}
                    >
                      <EditOutlined />
                      <span>调整圆弧半径 / 过点圆弧</span>
                    </button>
                    <button
                      type="button"
                      className="metro-floating-menu__item"
                      onClick={() => {
                        onBeginInteraction?.();
                        writeSectionWaypoints(
                          sectionKey,
                          sectionWaypoints.map((pt, idx) => (idx === pointIndex ? { ...pt, hidden: true } : pt))
                        );
                        onCloseAllFloatingMenus();
                      }}
                    >
                      <EyeInvisibleOutlined />
                      <span>隐藏途经点控制柄</span>
                    </button>
                    <div className="metro-floating-menu__divider" />
                    <button
                      type="button"
                      className="metro-floating-menu__item is-danger"
                      onClick={() => {
                        onDeleteWaypoint(sectionKey, pointIndex);
                        onCloseAllFloatingMenus();
                      }}
                    >
                      <DeleteOutlined />
                      <span>删除途经点</span>
                    </button>
                  </>
                ) : (
                  <>
                    <div className="metro-floating-menu__header">{isEn ? 'Section Actions' : '区间操作'}</div>
                    {onUpdateSectionStatus &&
                      (() => {
                        const sec = sectionById.get(sectionKey);
                        if (!sec) return null;
                        const curStatus: BuildStatus = sec.status || 'operating';
                        const options: Array<{ key: BuildStatus; label: string }> = [
                          { key: 'operating', label: isEn ? 'Operating' : '运营中' },
                          { key: 'under-construction', label: isEn ? 'Building' : '在建中' },
                          { key: 'planned', label: isEn ? 'Planned' : '规划中' }
                        ];
                        return (
                          <>
                            <div className="metro-floating-menu__status-block">
                              <span className="metro-floating-menu__status-label">
                                {isEn ? 'Track Status' : '区间建设状态'}
                              </span>
                              <div className="metro-floating-menu__status-row" role="group" aria-label={isEn ? 'Section status' : '区间状态'}>
                                {options.map((opt) => (
                                  <button
                                    key={opt.key}
                                    type="button"
                                    className={`metro-floating-menu__status-pill${curStatus === opt.key ? ' is-active' : ''}`}
                                    data-section-status={opt.key}
                                    aria-pressed={curStatus === opt.key}
                                    onClick={() => {
                                      onUpdateSectionStatus(sectionKey, opt.key);
                                      onCloseAllFloatingMenus();
                                    }}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div className="metro-floating-menu__divider" />
                          </>
                        );
                      })()}
                    {(() => {
                      const sec = sectionById.get(sectionKey);
                      const pMeta = parallelMetaBySectionId.get(sectionKey);
                      if (!sec || !pMeta || pMeta.totalSlots < 2) return null;
                      const isHoriz = pMeta.axisHint === 'horizontal';
                      const isMultiCorridor = pMeta.corridorSectionIds.length > pMeta.localGroupSectionIds.length;
                      const hasCustomOrder = Boolean(sec.parallelOrder && sec.parallelOrder.length >= 2);
                      return (
                        <>
                          <div
                            style={{
                              padding: '4px 10px 6px',
                              fontSize: 11.5,
                              display: 'flex',
                              flexWrap: 'wrap',
                              alignItems: 'center',
                              gap: 5,
                              opacity: 0.88
                            }}
                          >
                            <span style={{ opacity: 0.68 }}>{isHoriz ? '上→下：' : '左→右：'}</span>
                            {pMeta.orderedLineIds.map((lid, idx) => {
                              const lObj = lineById.get(lid);
                              if (!lObj) return null;
                              return (
                                <span
                                  key={lid}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 3,
                                    fontWeight: lid === sec.lineId ? 700 : 500
                                  }}
                                >
                                  {idx > 0 && <span style={{ opacity: 0.45 }}>·</span>}
                                  <span
                                    style={{
                                      width: 7,
                                      height: 7,
                                      borderRadius: '50%',
                                      backgroundColor: lObj.color,
                                      display: 'inline-block'
                                    }}
                                  />
                                  <span>{lObj.name}</span>
                                </span>
                              );
                            })}
                          </div>

                          {pMeta.totalSlots === 2 ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                              <button
                                type="button"
                                className="metro-floating-menu__item"
                                style={{ flex: 1 }}
                                onClick={(ev) => {
                                  onReorderParallelSection(sectionKey, 'swap', Boolean(ev.altKey));
                                  onCloseAllFloatingMenus();
                                }}
                              >
                                <SwapOutlined />
                                <span>{isHoriz ? '对调并行上下顺序' : '对调并行左右顺序'}</span>
                              </button>
                              {isMultiCorridor && (
                                <button
                                  type="button"
                                  className="metro-floating-menu__mini-btn"
                                  title="仅对调当前单区间的并行位置，保持其余共线段不变"
                                  onClick={() => {
                                    onReorderParallelSection(sectionKey, 'swap', true);
                                    onCloseAllFloatingMenus();
                                  }}
                                >
                                  仅本段
                                </button>
                              )}
                            </div>
                          ) : (
                            <div style={{ display: 'flex', gap: 4, padding: '2px 6px 4px' }}>
                              <button
                                type="button"
                                className="metro-floating-menu__mini-btn"
                                style={{ flex: 1, justifyContent: 'center' }}
                                disabled={pMeta.slotIndex <= 0}
                                onClick={(ev) => {
                                  onReorderParallelSection(sectionKey, 'prev', Boolean(ev.altKey));
                                  onCloseAllFloatingMenus();
                                }}
                              >
                                {isHoriz ? <ArrowUpOutlined /> : <ArrowLeftOutlined />}
                                <span>{isHoriz ? '上移' : '左移'}</span>
                              </button>
                              <button
                                type="button"
                                className="metro-floating-menu__mini-btn"
                                style={{ flex: 1, justifyContent: 'center' }}
                                disabled={pMeta.slotIndex >= pMeta.totalSlots - 1}
                                onClick={(ev) => {
                                  onReorderParallelSection(sectionKey, 'next', Boolean(ev.altKey));
                                  onCloseAllFloatingMenus();
                                }}
                              >
                                {isHoriz ? <ArrowDownOutlined /> : <ArrowRightOutlined />}
                                <span>{isHoriz ? '下移' : '右移'}</span>
                              </button>
                              {hasCustomOrder && (
                                <button
                                  type="button"
                                  className="metro-floating-menu__mini-btn"
                                  title="恢复按左侧线路列表排序"
                                  onClick={() => {
                                    onReorderParallelSection(sectionKey, 'reset', false);
                                    onCloseAllFloatingMenus();
                                  }}
                                >
                                  重置
                                </button>
                              )}
                            </div>
                          )}
                          <div className="metro-floating-menu__divider" />
                        </>
                      );
                    })()}
                    <button
                      type="button"
                      className="metro-floating-menu__item"
                      onClick={() => {
                        const sec = sectionById.get(sectionKey);
                        const stage = stageRef.current;
                        if (sec && stage) {
                          const worldPos = getPointerWorldPosition(stage, {
                            x: sectionContextMenu.x,
                            y: sectionContextMenu.y
                          });
                          onCloseAllFloatingMenus();
                          onInsertStationIntoSectionAt(
                            sec,
                            worldPos,
                            { x: sectionContextMenu.x, y: sectionContextMenu.y },
                            false
                          );
                        }
                      }}
                    >
                      <PlusCircleOutlined />
                      <span>在此处插入中间站</span>
                    </button>
                    <button
                      type="button"
                      className="metro-floating-menu__item"
                      onClick={() => {
                        const sec = sectionById.get(sectionKey);
                        const stage = stageRef.current;
                        if (sec && stage) {
                          const worldPos = getPointerWorldPosition(stage, {
                            x: sectionContextMenu.x,
                            y: sectionContextMenu.y
                          });
                          onCloseAllFloatingMenus();
                          onBranchFromSectionAt(
                            sec,
                            worldPos,
                            { x: sectionContextMenu.x, y: sectionContextMenu.y },
                            { alsoConnectFromAnchor: false }
                          );
                        }
                      }}
                    >
                      <NodeIndexOutlined />
                      <span>{isEn ? 'Branch from here (no station)' : '在此处出岔引支线（无站名）'}</span>
                    </button>
                    {sectionWaypoints.length > 0 ? (
                      <div className="metro-floating-menu__wp-list">
                        {sectionWaypoints.map((pt, idx) => (
                          <div key={idx} className="metro-floating-menu__wp-row">
                            <span className="metro-floating-menu__wp-label">拐点 {idx + 1}</span>
                            <button
                              type="button"
                              className="metro-floating-menu__mini-btn"
                              onClick={() => {
                                onCloseAllFloatingMenus();
                                onSetSelectedWaypoint({ sectionId: sectionKey, waypointIndex: idx });
                                onSetArcEditorWaypoint({ sectionId: sectionKey, waypointIndex: idx });
                              }}
                            >
                              圆弧
                            </button>
                            <button
                              type="button"
                              className="metro-floating-menu__mini-btn"
                              onClick={() => {
                                onBeginInteraction?.();
                                writeSectionWaypoints(
                                  sectionKey,
                                  sectionWaypoints.map((item, i) =>
                                    i === idx ? { ...item, hidden: !item.hidden } : item
                                  )
                                );
                                onCloseAllFloatingMenus();
                              }}
                            >
                              {pt.hidden ? (
                                <>
                                  <EyeOutlined /> 显示
                                </>
                              ) : (
                                <>
                                  <EyeInvisibleOutlined /> 隐藏
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              className="metro-floating-menu__mini-btn is-danger"
                              onClick={() => {
                                onDeleteWaypoint(sectionKey, idx);
                                onCloseAllFloatingMenus();
                              }}
                            >
                              删除
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="metro-floating-menu__empty">按住线段直接拖动即可生出 360° 途经点</div>
                    )}
                    <div className="metro-floating-menu__divider" />
                    <button
                      type="button"
                      className="metro-floating-menu__item is-danger"
                      onClick={() => {
                        onDeleteSection(sectionKey);
                        onCloseAllFloatingMenus();
                      }}
                    >
                      <DeleteOutlined />
                      <span>删除当前区间</span>
                    </button>
                  </>
                )}
              </div>
            );
          })()
        : null}

      {/* 站点右键菜单 */}
      {stationContextMenu.visible &&
        stationContextMenu.station &&
        (() => {
          const st = stationContextMenu.station!;
          const isJunction = isJunctionStation(st);
          const menuLeft = Math.max(12, Math.min(stationContextMenu.x, stageSize.width - 248));
          const menuTop = Math.max(12, Math.min(stationContextMenu.y, stageSize.height - (isJunction ? 210 : 415)));
          const curLabelPos: StationLabelPosition = st.labelPosition || 'auto';
          const inCurrentLine = Boolean(currentLine && currentLine.stationIds.includes(st.id));

          if (isJunction) {
            return (
              <div
                className="station-context-menu metro-floating-menu"
                role="region"
                aria-label="分岔点操作"
                onMouseDown={(e) => e.stopPropagation()}
                style={{ top: menuTop, left: menuLeft, zIndex: 1000, width: 236 }}
              >
                <div className="metro-floating-menu__header">
                  <span className="metro-floating-menu__dot" style={{ backgroundColor: getStationColor(st.id) }} />
                  <span className="metro-floating-menu__title">{isEn ? 'Track Junction' : '线路分岔点（无站名）'}</span>
                </div>

                <button
                  type="button"
                  className="metro-floating-menu__item"
                  onClick={() => {
                    onCloseAllFloatingMenus();
                    if (!currentLineId) {
                      const owning = lines.find((l) => l.stationIds.includes(st.id));
                      if (owning) onSelectLine?.(owning.id);
                      else if (!requireSelectedLineForDraw()) return;
                    }
                    onSetActiveTool('draw');
                    onSetDrawAnchorStationId(st.id);
                    onSetDrawPendingWaypoints([]);
                  }}
                >
                  <NodeIndexOutlined />
                  <span>{isEn ? 'Branch from this junction' : '从分岔点引出支线'}</span>
                </button>

                <button
                  type="button"
                  className="metro-floating-menu__item"
                  onClick={() => {
                    onCloseAllFloatingMenus();
                    onBeginInteraction?.();
                    const promotedName = generateNextStationName(stations);
                    onUpdateStation({
                      ...st,
                      kind: undefined,
                      name: promotedName,
                      labelPosition: 'auto'
                    });
                    onSetInlineRename({ stationId: st.id, value: promotedName, originalName: promotedName });
                  }}
                >
                  <PlusCircleOutlined />
                  <span>{isEn ? 'Convert to regular station' : '转为普通车站'}</span>
                </button>

                <div className="metro-floating-menu__divider" />
                <button
                  type="button"
                  className="metro-floating-menu__item is-danger"
                  onClick={() => {
                    onDeleteStation(st.id);
                    onCloseAllFloatingMenus();
                  }}
                >
                  <DeleteOutlined />
                  <span>{isEn ? 'Delete junction (merge sections)' : '删除分岔点（合并区间）'}</span>
                </button>
              </div>
            );
          }

          return (
            <div
              className="station-context-menu metro-floating-menu"
              role="region"
              aria-label="站点操作"
              onMouseDown={(e) => e.stopPropagation()}
              style={{ top: menuTop, left: menuLeft, zIndex: 1000, width: 236 }}
            >
              <div className="metro-floating-menu__header">
                <span className="metro-floating-menu__dot" style={{ backgroundColor: getStationColor(st.id) }} />
                <span className="metro-floating-menu__title">
                  {st.name}
                  {st.subName ? (
                    <span className="metro-floating-menu__subname">{st.subName}</span>
                  ) : null}
                </span>
              </div>

              <button
                type="button"
                className="metro-floating-menu__item"
                onClick={() => {
                  onCloseAllFloatingMenus();
                  if (!currentLineId) {
                    const owning = lines.find((l) => l.stationIds.includes(st.id));
                    if (owning) onSelectLine?.(owning.id);
                    else if (!requireSelectedLineForDraw()) return;
                  }
                  onSetActiveTool('draw');
                  onSetDrawAnchorStationId(st.id);
                  onSetDrawPendingWaypoints([]);
                }}
              >
                <NodeIndexOutlined />
                <span>从此处起笔延伸 / 拉支线</span>
              </button>

              <button
                type="button"
                className="metro-floating-menu__item"
                onClick={() => {
                  onCloseAllFloatingMenus();
                  onSetInlineRename({ stationId: st.id, value: st.name, originalName: st.name });
                }}
              >
                <EditOutlined />
                <span>修改站名</span>
              </button>

              <button
                type="button"
                className="metro-floating-menu__item"
                onClick={() => {
                  onCloseAllFloatingMenus();
                  onSetStationInfoModal({
                    visible: true,
                    station: st,
                    note: st.note || '',
                    badges: normalizeStationBadges(st.badges),
                    subName: st.subName || '',
                    status: st.status || 'operating'
                  });
                }}
              >
                <PlusCircleOutlined />
                <span>{isEn ? 'Station Info, Bilingual & Badges' : '站点详情 · 双语与标识'}</span>
              </button>

              {onStartTransferLinkFrom ? (
                <>
                  <button
                    type="button"
                    className="metro-floating-menu__item"
                    onClick={() => {
                      onCloseAllFloatingMenus();
                      onStartTransferLinkFrom(st.id);
                    }}
                  >
                    <LinkOutlined />
                    <span>{isEn ? 'Link out-of-station transfer' : '连接站外换乘虚线'}</span>
                  </button>
                  {(() => {
                    const stationTransfers = (transferLinks || []).filter(
                      (l) => l.fromStationId === st.id || l.toStationId === st.id
                    );
                    if (stationTransfers.length === 0) return null;
                    return (
                      <div className="metro-station-transfer-list">
                        {stationTransfers.map((link) => {
                          const peerId = link.fromStationId === st.id ? link.toStationId : link.fromStationId;
                          const peerName = stations.find((s) => s.id === peerId)?.name || peerId;
                          return (
                            <div key={link.id} className="metro-station-transfer-item">
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                ⇄ {peerName}
                                {link.label ? ` (${link.label})` : ''}
                              </span>
                              <span style={{ display: 'inline-flex', gap: 4, flexShrink: 0 }}>
                                {onEditTransferLink ? (
                                  <button
                                    type="button"
                                    className="metro-floating-menu__mini-btn"
                                    onClick={() => {
                                      onCloseAllFloatingMenus();
                                      onEditTransferLink(link.id);
                                    }}
                                  >
                                    {isEn ? 'Edit' : '备注'}
                                  </button>
                                ) : null}
                                {onDeleteTransferLink ? (
                                  <button
                                    type="button"
                                    className="metro-floating-menu__mini-btn is-danger"
                                    onClick={() => {
                                      onDeleteTransferLink(link.id);
                                      onCloseAllFloatingMenus();
                                    }}
                                  >
                                    {isEn ? 'Del' : '删除'}
                                  </button>
                                ) : null}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </>
              ) : null}

              {onSetRouteOrigin && onSetRouteDestination ? (
                <>
                  <div className="metro-floating-menu__divider" />
                  <div className="metro-station-route-row">
                    <button
                      type="button"
                      className="metro-station-route-btn is-origin"
                      onClick={() => {
                        onCloseAllFloatingMenus();
                        onSetRouteOrigin(st.id);
                      }}
                    >
                      <i aria-hidden="true" />
                      <span>{isEn ? 'Set origin' : '设为起点'}</span>
                    </button>
                    <button
                      type="button"
                      className="metro-station-route-btn is-dest"
                      onClick={() => {
                        onCloseAllFloatingMenus();
                        onSetRouteDestination(st.id);
                      }}
                    >
                      <i aria-hidden="true" />
                      <span>{isEn ? 'Set dest' : '设为终点'}</span>
                    </button>
                  </div>
                </>
              ) : null}

              <div className="metro-floating-menu__divider" />
              <div style={{ padding: '4px 10px 2px', fontSize: 11, fontWeight: 600, opacity: 0.65 }}>站名方位</div>
              <div className="metro-label-pos-row">
                {LABEL_POSITION_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    className={`metro-label-pos-chip${curLabelPos === opt.key ? ' is-active' : ''}`}
                    onClick={() => {
                      onBeginInteraction?.();
                      onUpdateStation({ ...st, labelPosition: opt.key });
                      onSetStationContextMenu((prev) =>
                        prev.station ? { ...prev, station: { ...prev.station, labelPosition: opt.key } } : prev
                      );
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="metro-floating-menu__divider" />
              <button
                type="button"
                className="metro-floating-menu__item"
                onClick={() => {
                  onBeginInteraction?.();
                  onUpdateStation({ ...st, kind: 'junction', labelPosition: 'hidden' });
                  onCloseAllFloatingMenus();
                }}
              >
                <EyeInvisibleOutlined />
                <span>{isEn ? 'Convert to hidden junction' : '转为无名分岔点'}</span>
              </button>
              {inCurrentLine && currentLine && onRemoveStationFromLine && (
                <button
                  type="button"
                  className="metro-floating-menu__item"
                  onClick={() => {
                    onRemoveStationFromLine(currentLine.id, st.id);
                    onCloseAllFloatingMenus();
                    message.success?.(`已将「${st.name}」移出${currentLine.name}`);
                  }}
                >
                  <DisconnectOutlined />
                  <span>从「{currentLine.name}」移除</span>
                </button>
              )}
              <button
                type="button"
                className="metro-floating-menu__item is-danger"
                onClick={() => {
                  onDeleteStation(st.id);
                  onCloseAllFloatingMenus();
                }}
              >
                <DeleteOutlined />
                <span>删除站点</span>
              </button>
            </div>
          );
        })()}
    </>
  );
};

export default CanvasContextMenus;
