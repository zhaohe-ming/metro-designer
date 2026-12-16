import React from 'react';
import { Button, ColorPicker, Input } from 'antd';
import {
  ArrowDownOutlined,
  ArrowLeftOutlined,
  ArrowRightOutlined,
  ArrowUpOutlined,
  CloseOutlined,
  DeleteOutlined,
  DisconnectOutlined,
  EditOutlined,
  EyeInvisibleOutlined,
  LoadingOutlined,
  NodeIndexOutlined,
  PlusCircleOutlined,
  SwapOutlined,
  TranslationOutlined
} from '@ant-design/icons';
import {
  BuildStatus,
  isJunctionStation,
  Line as LineType,
  LINE_COLORS,
  MapSettings,
  MAX_STATION_BADGES,
  normalizeStationBadges,
  Section,
  Station,
  StationBadgeKind,
  StationLabelPosition,
  Waypoint
} from '../../types';
import { getStationBadgeLabel, STATION_BADGE_DEFINITIONS } from '../../lib/stationBadges';
import StationBadgeIcon from '../StationBadgeIcon';
import { SectionParallelMeta } from '../../lib/offsetPath';
import { CornerHandleInfo } from '../../lib/roundedPath';
import DraggableModal from '../DraggableModal';
import ElasticCapsuleTabs from '../ElasticCapsuleTabs';
import {
  CanvasColorModalState,
  CanvasTool,
  generateNextStationName,
  getDefaultCanvasBackground,
  LABEL_POSITION_OPTIONS,
  StationInfoModalState
} from './canvasUtils';

export interface ActiveWaypointArcGeometry {
  section: Section;
  waypoint: Waypoint;
  waypointIndex: number;
  prevPt: { x: number; y: number };
  currPt: { x: number; y: number };
  nextPt: { x: number; y: number };
  effectiveRadius: number;
  handleInfo: CornerHandleInfo | null;
}

export interface CanvasSelectionModalsProps {
  readOnly: boolean;
  isCompact: boolean;
  isEn: boolean;
  terrainEditMode: boolean;
  hasInlineRename: boolean;
  hasArcEditorWaypoint: boolean;
  activeTool: CanvasTool;
  lines: LineType[];
  stations: Station[];
  lineById: Map<string, LineType>;
  stationById: Map<string, Station>;
  sectionById: Map<string, Section>;
  currentLineId: string | null;
  currentLine: LineType | null;
  mapSettings: MapSettings;
  stageSize: { width: number; height: number };
  selectedStationIds: Set<string>;
  selectedSectionId: string | null;
  mobileLabelPosOpen: boolean;
  parallelMetaBySectionId: Map<string, SectionParallelMeta>;
  lastSectionTap: { sectionId: string; world: { x: number; y: number }; screen: { x: number; y: number } } | null;
  activeWaypointArcGeometry: ActiveWaypointArcGeometry | null;
  canvasBackgroundColor: string;
  canvasColorModal: CanvasColorModalState;
  stationInfoModal: StationInfoModalState;
  imageInputRef: React.RefObject<HTMLInputElement>;
  getStationColor: (stationId: string) => string;
  getSectionWaypoints: (sectionId: string) => Waypoint[];
  writeSectionWaypoints: (sectionId: string, nextWaypoints: Waypoint[]) => void;
  worldToScreenPoint: (world: { x: number; y: number }) => { x: number; y: number };
  requireSelectedLineForDraw: () => LineType | null;
  onSelectLine?: (lineId: string) => void;
  onBeginInteraction?: () => void;
  onUpdateStation: (station: Station) => void;
  onDeleteStation: (stationId: string) => void;
  onRemoveStationFromLine?: (lineId: string, stationId: string) => void;
  onDeleteSection: (sectionId: string) => void;
  onUpdateSectionStatus?: (sectionId: string, status: BuildStatus) => void;
  onSetSelectedStationIds: (ids: Set<string>) => void;
  onSetSelectedSectionId: (id: string | null) => void;
  onSetActiveTool: (tool: CanvasTool) => void;
  onSetDrawAnchorStationId: (id: string | null) => void;
  onSetDrawPendingWaypoints: (wps: Waypoint[]) => void;
  onSetInlineRename: (next: { stationId: string; value: string; originalName: string } | null) => void;
  onToggleMobileLabelPosOpen: () => void;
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
  onSetCanvasColorModal: React.Dispatch<React.SetStateAction<CanvasColorModalState>>;
  onConfirmCanvasColor: () => void;
  onImportImage: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onSetStationInfoModal: React.Dispatch<React.SetStateAction<StationInfoModalState>>;
  onSaveStationNote: () => void;
  translatingSubName?: boolean;
  onTranslateStationSubName?: () => void;
  onSetRouteOrigin?: (stationId: string) => void;
  onSetRouteDestination?: (stationId: string) => void;
}

const CanvasSelectionModals: React.FC<CanvasSelectionModalsProps> = ({
  readOnly,
  isCompact,
  isEn,
  terrainEditMode,
  hasInlineRename,
  hasArcEditorWaypoint,
  activeTool,
  lines,
  stations,
  lineById,
  stationById,
  sectionById,
  currentLineId,
  currentLine,
  mapSettings,
  stageSize,
  selectedStationIds,
  selectedSectionId,
  mobileLabelPosOpen,
  parallelMetaBySectionId,
  lastSectionTap,
  activeWaypointArcGeometry,
  canvasBackgroundColor,
  canvasColorModal,
  stationInfoModal,
  imageInputRef,
  getStationColor,
  getSectionWaypoints,
  writeSectionWaypoints,
  worldToScreenPoint,
  requireSelectedLineForDraw,
  onSelectLine,
  onBeginInteraction,
  onUpdateStation,
  onDeleteStation,
  onRemoveStationFromLine,
  onDeleteSection,
  onUpdateSectionStatus,
  onSetSelectedStationIds,
  onSetSelectedSectionId,
  onSetActiveTool,
  onSetDrawAnchorStationId,
  onSetDrawPendingWaypoints,
  onSetInlineRename,
  onToggleMobileLabelPosOpen,
  onInsertStationIntoSectionAt,
  onBranchFromSectionAt,
  onReorderParallelSection,
  onSetSelectedWaypoint,
  onSetArcEditorWaypoint,
  onDeleteWaypoint,
  onSetCanvasColorModal,
  onConfirmCanvasColor,
  onImportImage,
  onSetStationInfoModal,
  onSaveStationNote,
  translatingSubName,
  onTranslateStationSubName,
  onSetRouteOrigin,
  onSetRouteDestination
}) => {
  return (
    <>
      {isCompact &&
        !readOnly &&
        !terrainEditMode &&
        !hasInlineRename &&
        !hasArcEditorWaypoint &&
        activeTool === 'select' &&
        (() => {
          if (selectedStationIds.size === 1) {
            const stId = Array.from(selectedStationIds)[0];
            const st = stationById.get(stId);
            if (!st) return null;
            if (isJunctionStation(st)) {
              return (
                <div className="metro-mobile-sel-bar" onMouseDown={(e) => e.stopPropagation()}>
                  <div className="metro-mobile-sel-bar__row">
                    <span className="metro-mobile-sel-bar__title">
                      <span
                        className="metro-floating-menu__dot"
                        style={{ backgroundColor: getStationColor(st.id) }}
                      />
                      <span>{isEn ? 'Junction' : '线路分岔点'}</span>
                    </span>
                    <div className="metro-mobile-sel-bar__actions">
                      <button
                        type="button"
                        className="metro-mobile-sel-bar__chip is-primary"
                        onClick={() => {
                          if (!currentLineId) {
                            const owning = lines.find((l) => l.stationIds.includes(st.id));
                            if (owning) onSelectLine?.(owning.id);
                            else if (!requireSelectedLineForDraw()) return;
                          }
                          onSetSelectedStationIds(new Set());
                          onSetActiveTool('draw');
                          onSetDrawAnchorStationId(st.id);
                          onSetDrawPendingWaypoints([]);
                        }}
                      >
                        <NodeIndexOutlined /> {isEn ? 'Branch' : '拉支线'}
                      </button>
                      <button
                        type="button"
                        className="metro-mobile-sel-bar__chip"
                        onClick={() => {
                          onBeginInteraction?.();
                          const promotedName = generateNextStationName(stations);
                          onUpdateStation({ ...st, kind: undefined, name: promotedName, labelPosition: 'auto' });
                          onSetSelectedStationIds(new Set());
                          onSetInlineRename({ stationId: st.id, value: promotedName, originalName: promotedName });
                        }}
                      >
                        <PlusCircleOutlined /> {isEn ? 'To Station' : '转为车站'}
                      </button>
                      <button
                        type="button"
                        className="metro-mobile-sel-bar__chip is-danger"
                        onClick={() => {
                          onDeleteStation(st.id);
                          onSetSelectedStationIds(new Set());
                        }}
                      >
                        <DeleteOutlined />
                      </button>
                      <button
                        type="button"
                        className="metro-mobile-sel-bar__close"
                        onClick={() => onSetSelectedStationIds(new Set())}
                        aria-label="关闭选中条"
                      >
                        <CloseOutlined />
                      </button>
                    </div>
                  </div>
                </div>
              );
            }
            const curLabelPos: StationLabelPosition = st.labelPosition || 'auto';
            const inCurrentLine = Boolean(currentLine && currentLine.stationIds.includes(st.id));
            return (
              <div className="metro-mobile-sel-bar" onMouseDown={(e) => e.stopPropagation()}>
                <div className="metro-mobile-sel-bar__row">
                  <span className="metro-mobile-sel-bar__title">
                    <span
                      className="metro-floating-menu__dot"
                      style={{ backgroundColor: getStationColor(st.id) }}
                    />
                    <span>{st.name}</span>
                  </span>
                  <div className="metro-mobile-sel-bar__actions">
                    <button
                      type="button"
                      className="metro-mobile-sel-bar__chip is-primary"
                      onClick={() =>
                        onSetInlineRename({ stationId: st.id, value: st.name, originalName: st.name })
                      }
                    >
                      <EditOutlined /> {isEn ? 'Rename' : '改名'}
                    </button>
                    <button
                      type="button"
                      className="metro-mobile-sel-bar__chip"
                      onClick={() => {
                        if (!currentLineId) {
                          const owning = lines.find((l) => l.stationIds.includes(st.id));
                          if (owning) onSelectLine?.(owning.id);
                          else if (!requireSelectedLineForDraw()) return;
                        }
                        onSetSelectedStationIds(new Set());
                        onSetActiveTool('draw');
                        onSetDrawAnchorStationId(st.id);
                        onSetDrawPendingWaypoints([]);
                      }}
                    >
                      <NodeIndexOutlined /> {isEn ? 'Extend' : '起笔/支线'}
                    </button>
                    <button
                      type="button"
                      className={`metro-mobile-sel-bar__chip${mobileLabelPosOpen ? ' is-active' : ''}`}
                      onClick={onToggleMobileLabelPosOpen}
                    >
                      {isEn ? 'Label' : '站名方位'}
                    </button>
                    <button
                      type="button"
                      className="metro-mobile-sel-bar__chip"
                      onClick={() =>
                        onSetStationInfoModal({
                          visible: true,
                          station: st,
                          note: st.note || '',
                          badges: normalizeStationBadges(st.badges),
                          subName: st.subName || '',
                          status: st.status || 'operating'
                        })
                      }
                    >
                      {isEn ? 'Note' : '备注'}
                    </button>
                    {inCurrentLine && currentLine && onRemoveStationFromLine ? (
                      <button
                        type="button"
                        className="metro-mobile-sel-bar__chip"
                        onClick={() => {
                          onRemoveStationFromLine(currentLine.id, st.id);
                          onSetSelectedStationIds(new Set());
                        }}
                      >
                        <DisconnectOutlined /> {isEn ? 'Detach' : '移出当前线'}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="metro-mobile-sel-bar__chip is-danger"
                      onClick={() => {
                        onDeleteStation(st.id);
                        onSetSelectedStationIds(new Set());
                      }}
                    >
                      <DeleteOutlined />
                    </button>
                    <button
                      type="button"
                      className="metro-mobile-sel-bar__close"
                      onClick={() => onSetSelectedStationIds(new Set())}
                      aria-label="关闭选中条"
                    >
                      <CloseOutlined />
                    </button>
                  </div>
                </div>
                {mobileLabelPosOpen ? (
                  <div className="metro-mobile-sel-bar__subrow">
                    {LABEL_POSITION_OPTIONS.map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        className={`metro-label-pos-chip${curLabelPos === opt.key ? ' is-active' : ''}`}
                        onClick={() => {
                          onBeginInteraction?.();
                          onUpdateStation({ ...st, labelPosition: opt.key });
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          }

          if (selectedSectionId) {
            const sec = sectionById.get(selectedSectionId);
            if (!sec) return null;
            const secLine = lineById.get(sec.lineId);
            const pMeta = parallelMetaBySectionId.get(sec.id);
            const isHoriz = pMeta?.axisHint === 'horizontal';
            const secWps = getSectionWaypoints(sec.id);
            return (
              <div className="metro-mobile-sel-bar" onMouseDown={(e) => e.stopPropagation()}>
                <div className="metro-mobile-sel-bar__row">
                  <span className="metro-mobile-sel-bar__title">
                    <span
                      className="metro-floating-menu__dot"
                      style={{ backgroundColor: secLine?.color || '#3b82f6' }}
                    />
                    <span>{secLine ? `${secLine.name} · 区间` : '区间'}</span>
                  </span>
                  <div className="metro-mobile-sel-bar__actions">
                    <button
                      type="button"
                      className="metro-mobile-sel-bar__chip is-primary"
                      onClick={() => {
                        const sSt = stationById.get(sec.startStationId);
                        const eSt = stationById.get(sec.endStationId);
                        const fallbackWorld =
                          sSt && eSt
                            ? { x: (sSt.x + eSt.x) / 2, y: (sSt.y + eSt.y) / 2 }
                            : { x: 0, y: 0 };
                        const tap =
                          lastSectionTap?.sectionId === sec.id
                            ? lastSectionTap
                            : { world: fallbackWorld, screen: worldToScreenPoint(fallbackWorld) };
                        onSetSelectedSectionId(null);
                        onInsertStationIntoSectionAt(sec, tap.world, tap.screen, false);
                      }}
                    >
                      <PlusCircleOutlined /> {isEn ? 'Insert Station' : '在此插站'}
                    </button>
                    <button
                      type="button"
                      className="metro-mobile-sel-bar__chip"
                      onClick={() => {
                        const sSt = stationById.get(sec.startStationId);
                        const eSt = stationById.get(sec.endStationId);
                        const fallbackWorld =
                          sSt && eSt
                            ? { x: (sSt.x + eSt.x) / 2, y: (sSt.y + eSt.y) / 2 }
                            : { x: 0, y: 0 };
                        const tap =
                          lastSectionTap?.sectionId === sec.id
                            ? lastSectionTap
                            : { world: fallbackWorld, screen: worldToScreenPoint(fallbackWorld) };
                        onSetSelectedSectionId(null);
                        onBranchFromSectionAt(sec, tap.world, tap.screen, { alsoConnectFromAnchor: false });
                      }}
                    >
                      <NodeIndexOutlined /> {isEn ? 'Branch' : '出岔引支线'}
                    </button>
                    {onUpdateSectionStatus ? (
                      <button
                        type="button"
                        className={`metro-mobile-sel-bar__chip${sec.status && sec.status !== 'operating' ? ' is-active' : ''}`}
                        onClick={() => {
                          const nextStatus: BuildStatus =
                            sec.status === 'under-construction'
                              ? 'planned'
                              : sec.status === 'planned'
                                ? 'operating'
                                : 'under-construction';
                          onUpdateSectionStatus(sec.id, nextStatus);
                        }}
                      >
                        {sec.status === 'under-construction'
                          ? isEn
                            ? 'Building'
                            : '在建中'
                          : sec.status === 'planned'
                            ? isEn
                              ? 'Planned'
                              : '规划中'
                            : isEn
                              ? 'Operating'
                              : '运营中'}
                      </button>
                    ) : null}
                    {pMeta && pMeta.totalSlots === 2 ? (
                      <button
                        type="button"
                        className="metro-mobile-sel-bar__chip"
                        onClick={() => onReorderParallelSection(sec.id, 'swap', false)}
                      >
                        <SwapOutlined /> {isHoriz ? '对调上下' : '对调左右'}
                      </button>
                    ) : null}
                    {pMeta && pMeta.totalSlots > 2 ? (
                      <>
                        <button
                          type="button"
                          className="metro-mobile-sel-bar__chip"
                          disabled={pMeta.slotIndex <= 0}
                          onClick={() => onReorderParallelSection(sec.id, 'prev', false)}
                        >
                          {isHoriz ? <ArrowUpOutlined /> : <ArrowLeftOutlined />}
                        </button>
                        <button
                          type="button"
                          className="metro-mobile-sel-bar__chip"
                          disabled={pMeta.slotIndex >= pMeta.totalSlots - 1}
                          onClick={() => onReorderParallelSection(sec.id, 'next', false)}
                        >
                          {isHoriz ? <ArrowDownOutlined /> : <ArrowRightOutlined />}
                        </button>
                      </>
                    ) : null}
                    {secWps.map((_, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className="metro-mobile-sel-bar__chip"
                        onClick={() => {
                          onSetSelectedWaypoint({ sectionId: sec.id, waypointIndex: idx });
                          onSetArcEditorWaypoint({ sectionId: sec.id, waypointIndex: idx });
                        }}
                      >
                        {isEn ? `Bend ${idx + 1}` : `拐点 ${idx + 1}`}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="metro-mobile-sel-bar__chip is-danger"
                      onClick={() => {
                        onDeleteSection(sec.id);
                        onSetSelectedSectionId(null);
                      }}
                    >
                      <DeleteOutlined />
                    </button>
                    <button
                      type="button"
                      className="metro-mobile-sel-bar__close"
                      onClick={() => onSetSelectedSectionId(null)}
                      aria-label="关闭选中条"
                    >
                      <CloseOutlined />
                    </button>
                  </div>
                </div>
              </div>
            );
          }
          return null;
        })()}

      {/* 途经点圆弧调节弹窗（桌面端悬浮在节点旁，移动端自动沉入底部主控坞正上方） */}
      {!readOnly && activeWaypointArcGeometry && (() => {
        const screen = worldToScreenPoint(activeWaypointArcGeometry.currPt);
        const left = Math.max(14, Math.min(screen.x + 18, stageSize.width - 276));
        const top = Math.max(58, Math.min(screen.y - 26, stageSize.height - 156));
        const wp = activeWaypointArcGeometry.waypoint;
        const secId = activeWaypointArcGeometry.section.id;
        const wpIdx = activeWaypointArcGeometry.waypointIndex;
        const isArcMode = wp.mode === 'arc';
        const curRadius = Math.round(activeWaypointArcGeometry.effectiveRadius);
        const maxSliderR = Math.max(
          120,
          Math.min(600, Math.round(activeWaypointArcGeometry.handleInfo?.maxRadius || 180))
        );

        const applyWpPatch = (patch: Partial<Waypoint>, record = true) => {
          if (record) onBeginInteraction?.();
          const cur = getSectionWaypoints(secId);
          writeSectionWaypoints(
            secId,
            cur.map((item, i) => (i === wpIdx ? { ...item, ...patch } : item))
          );
        };

        return (
          <div
            className={`metro-wp-arc-bar${isCompact ? ' is-mobile-docked' : ''}`}
            style={isCompact ? undefined : { left, top }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="metro-wp-arc-bar__top">
              <ElasticCapsuleTabs<'corner' | 'arc'>
                size="sm"
                ariaLabel="圆弧模式切换"
                value={isArcMode ? 'arc' : 'corner'}
                onChange={(mode) => {
                  if (mode === 'arc') applyWpPatch({ mode: 'arc' });
                  else applyWpPatch({ mode: 'corner', radius: curRadius || 28 });
                }}
                options={[
                  { value: 'corner', label: isEn ? 'Fillet Arc' : '相切圆弧' },
                  { value: 'arc', label: isEn ? '3-Pt Arc' : '过点正圆弧' }
                ]}
              />
              <div className="metro-wp-arc-bar__actions">
                <button
                  type="button"
                  className="metro-wp-arc-bar__icon-btn"
                  title="隐藏该途经点圆点手柄"
                  onClick={() => {
                    applyWpPatch({ hidden: true });
                    onSetArcEditorWaypoint(null);
                  }}
                >
                  <EyeInvisibleOutlined />
                </button>
                <button
                  type="button"
                  className="metro-wp-arc-bar__icon-btn is-danger"
                  title="删除该途经点"
                  onClick={() => onDeleteWaypoint(secId, wpIdx)}
                >
                  <DeleteOutlined />
                </button>
                <button
                  type="button"
                  className="metro-wp-arc-bar__icon-btn"
                  title="关闭"
                  onClick={() => onSetArcEditorWaypoint(null)}
                >
                  <CloseOutlined style={{ fontSize: 11 }} />
                </button>
              </div>
            </div>

            {!isArcMode ? (
              <>
                <div className="metro-wp-arc-bar__presets">
                  {[
                    { label: isEn ? 'Sharp' : '折角 0', r: 0 },
                    { label: isEn ? 'S 20' : '小弧 20', r: 20 },
                    { label: isEn ? 'M 48' : '中弧 48', r: 48 },
                    { label: isEn ? 'L 96' : '大弧 96', r: 96 }
                  ].map((preset) => (
                    <button
                      key={preset.r}
                      type="button"
                      className={`metro-wp-arc-bar__chip${Math.abs(curRadius - preset.r) <= 2 ? ' is-active' : ''}`}
                      onClick={() => applyWpPatch({ mode: 'corner', radius: preset.r })}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <div className="metro-wp-arc-bar__slider-row">
                  <span>{isEn ? 'Radius' : '圆弧半径'}</span>
                  <input
                    type="range"
                    className="metro-wp-arc-bar__slider"
                    min={0}
                    max={maxSliderR}
                    value={Math.min(maxSliderR, curRadius)}
                    onMouseDown={() => onBeginInteraction?.()}
                    onChange={(e) => applyWpPatch({ mode: 'corner', radius: Number(e.target.value) }, false)}
                  />
                  <span className="metro-wp-arc-bar__val">R {curRadius}</span>
                </div>
              </>
            ) : (
              <div className="metro-wp-arc-bar__hint">
                {isEn
                  ? 'Pure circular arc passing through prev → this point → next. Drag point 360° to sculpt.'
                  : '已生成穿过该点的标准正圆弧，直接 360° 拖动圆点即可调整曲率。'}
              </div>
            )}
          </div>
        );
      })()}

      {/* 画布颜色弹窗与隐藏底图上传 */}
      <DraggableModal
        title="更改画布颜色"
        open={canvasColorModal.visible}
        onOk={onConfirmCanvasColor}
        onCancel={() =>
          onSetCanvasColorModal((prev) => ({
            ...prev,
            visible: false,
            currentColor: canvasBackgroundColor,
            showPicker: false
          }))
        }
        okText="确认"
        cancelText="取消"
      >
        <div style={{ marginBottom: 16 }}>选择画布底色：</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {LINE_COLORS.map((color) => (
            <div
              key={color}
              style={{
                width: 32,
                height: 32,
                borderRadius: '50%',
                backgroundColor: color,
                border: color === canvasColorModal.currentColor ? '3px solid #1890ff' : '2px solid #d9d9d9',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
              onClick={() => onSetCanvasColorModal((prev) => ({ ...prev, currentColor: color }))}
            >
              {color === canvasColorModal.currentColor && (
                <span style={{ color: '#fff', fontSize: 15, fontWeight: 'bold' }}>✓</span>
              )}
            </div>
          ))}
        </div>
        <div style={{ marginTop: 16 }}>
          <Button
            type="dashed"
            block
            onClick={() => onSetCanvasColorModal((prev) => ({ ...prev, showPicker: true }))}
          >
            自定义颜色
          </Button>
        </div>
        {canvasColorModal.showPicker && (
          <div style={{ marginTop: 16, textAlign: 'center' }}>
            <ColorPicker
              value={canvasColorModal.currentColor || getDefaultCanvasBackground(mapSettings.canvasTheme)}
              onChange={(color) => onSetCanvasColorModal((prev) => ({ ...prev, currentColor: color.toHexString() }))}
              showText
            />
          </div>
        )}
      </DraggableModal>

      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        onChange={onImportImage}
        style={{ display: 'none' }}
      />

      {/* 站点详情与附加标注弹窗 */}
      <DraggableModal
        title={isEn ? 'Station Info' : '站点信息'}
        open={stationInfoModal.visible}
        onCancel={() =>
          onSetStationInfoModal({
            visible: false,
            station: null,
            note: '',
            badges: [],
            subName: '',
            status: 'operating'
          })
        }
        footer={null}
        width={480}
      >
        {stationInfoModal.station &&
          (() => {
            const st = stationInfoModal.station;
            const passingLines = lines.filter((line) => line.stationIds.includes(st.id));
            const isTransfer = passingLines.length > 1;
            const selectedBadges = stationInfoModal.badges || [];
            const noteLength = stationInfoModal.note.length;
            const isMaxBadges = selectedBadges.length >= MAX_STATION_BADGES;
            const displaySubName = readOnly ? st.subName || '' : stationInfoModal.subName;
            const currentStatus: BuildStatus = readOnly
              ? st.status || 'operating'
              : stationInfoModal.status || 'operating';

            const toggleBadge = (kind: StationBadgeKind) => {
              if (readOnly) return;
              onSetStationInfoModal((prev) => {
                const cur = prev.badges || [];
                if (cur.includes(kind)) {
                  return { ...prev, badges: cur.filter((b) => b !== kind) };
                }
                if (cur.length >= MAX_STATION_BADGES) {
                  return prev;
                }
                return { ...prev, badges: [...cur, kind] };
              });
            };

            return (
              <div className="metro-station-info">
                {/* 头部站名 + 换乘标识 + 经过线路彩色胶囊 */}
                <div className="metro-station-info__hero">
                  <div className="metro-station-info__title-row">
                    <div className="metro-station-info__name-stack">
                      <div className="metro-station-info__name" title={st.name}>
                        {st.name}
                      </div>
                      {displaySubName ? (
                        <div className="metro-station-info__subname" title={displaySubName}>
                          {displaySubName}
                        </div>
                      ) : null}
                    </div>
                    <div className="metro-station-info__hero-pills">
                      {currentStatus !== 'operating' ? (
                        <span className={`metro-station-info__status-tag is-${currentStatus}`}>
                          {currentStatus === 'under-construction'
                            ? isEn
                              ? 'Under Const.'
                              : '在建 / 暂缓'
                            : isEn
                              ? 'Planned'
                              : '规划中'}
                        </span>
                      ) : null}
                      <span className={`metro-station-info__kind-pill${isTransfer ? ' is-transfer' : ''}`}>
                        {isTransfer
                          ? isEn
                            ? `${passingLines.length}-Line Transfer`
                            : `${passingLines.length} 线换乘`
                          : isEn
                            ? 'Station'
                            : '普通站'}
                      </span>
                    </div>
                  </div>

                  <div className="metro-station-info__lines">
                    {passingLines.length > 0 ? (
                      passingLines.map((line) => (
                        <button
                          key={line.id}
                          type="button"
                          className={`metro-station-info__line-pill${!readOnly && onSelectLine ? ' is-clickable' : ''}`}
                          style={{ '--line-pill-color': line.color } as React.CSSProperties}
                          onClick={() => {
                            if (!readOnly && onSelectLine) {
                              onSelectLine(line.id);
                            }
                          }}
                          title={!readOnly && onSelectLine ? (isEn ? `Select ${line.name}` : `切换到 ${line.name}`) : line.name}
                        >
                          <span className="metro-station-info__line-dot" style={{ backgroundColor: line.color }} />
                          <span>{line.name}</span>
                        </button>
                      ))
                    ) : (
                      <span className="metro-station-info__lines-empty">{isEn ? 'Unassigned line' : '暂未归属线路'}</span>
                    )}
                  </div>
                </div>

                {/* 双语副站名 + 运营状态（编辑态） */}
                {!readOnly ? (
                  <div className="metro-station-info__section">
                    <div className="metro-station-info__section-head">
                      <span className="metro-station-info__section-title">
                        {isEn ? 'Bilingual Sub-name' : '双语副站名（英文 / 拼音 / 日文假名）'}
                      </span>
                      {mapSettings.showStationSubNames === false ? (
                        <span className="metro-station-info__section-meta">
                          {isEn ? 'Hidden in Settings' : '当前设置已隐藏副站名'}
                        </span>
                      ) : null}
                    </div>
                    <div className="metro-station-info__bilingual-row">
                      <Input
                        className="metro-station-info__subname-input"
                        value={stationInfoModal.subName}
                        onChange={(e) =>
                          onSetStationInfoModal((prev) => ({ ...prev, subName: e.target.value }))
                        }
                        placeholder={
                          isEn
                            ? 'e.g. Tianfu Square / Shinjuku (optional)'
                            : '如：Tianfu Square / しんじゅく（留空不显示）'
                        }
                        maxLength={64}
                        allowClear
                      />
                      {onTranslateStationSubName ? (
                        <button
                          type="button"
                          className="metro-station-info__ai-btn"
                          disabled={translatingSubName}
                          onClick={onTranslateStationSubName}
                          title={
                            isEn
                              ? 'AI translate station name to English / Pinyin'
                              : '调用 AI 自动生成英文 / 拼音副站名'
                          }
                        >
                          {translatingSubName ? <LoadingOutlined /> : <TranslationOutlined />}
                          <span>{isEn ? 'AI Translate' : 'AI 翻译'}</span>
                        </button>
                      ) : null}
                    </div>

                    <div className="metro-station-info__section-head" style={{ marginTop: 12 }}>
                      <span className="metro-station-info__section-title">
                        {isEn ? 'Station Status' : '车站运营状态'}
                      </span>
                    </div>
                    <div
                      className="metro-station-info__status-group"
                      role="group"
                      aria-label={isEn ? 'Station build status' : '车站运营状态'}
                    >
                      {(
                        [
                          { key: 'operating', zh: '运营中', en: 'Operating' },
                          { key: 'under-construction', zh: '在建 / 暂缓', en: 'Under Const.' },
                          { key: 'planned', zh: '规划中', en: 'Planned' }
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          className={`metro-station-info__status-btn is-${opt.key}${currentStatus === opt.key ? ' is-selected' : ''}`}
                          aria-pressed={currentStatus === opt.key}
                          onClick={() =>
                            onSetStationInfoModal((prev) => ({ ...prev, status: opt.key }))
                          }
                        >
                          <span className={`metro-station-info__status-dot is-${opt.key}`} aria-hidden="true" />
                          <span>{isEn ? opt.en : opt.zh}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* 站点标识图标选择器（编辑态 4×2 极简矢量网格；只读态展示已选徽章） */}
                {!readOnly ? (
                  <div className="metro-station-info__section">
                    <div className="metro-station-info__section-head">
                      <span className="metro-station-info__section-title">
                        {isEn ? 'Station Badges' : '站点标识'}
                      </span>
                      <div className="metro-station-info__section-meta">
                        <span>
                          {selectedBadges.length}/{MAX_STATION_BADGES}
                        </span>
                        {selectedBadges.length > 0 && (
                          <button
                            type="button"
                            className="metro-station-info__clear-btn"
                            onClick={() => onSetStationInfoModal((prev) => ({ ...prev, badges: [] }))}
                          >
                            {isEn ? 'Clear' : '清空'}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="metro-station-badge-grid" role="group" aria-label={isEn ? 'Station badges' : '站点标识选择'}>
                      {STATION_BADGE_DEFINITIONS.map((def) => {
                        const active = selectedBadges.includes(def.kind);
                        const disabled = !active && isMaxBadges;
                        const label = getStationBadgeLabel(def.kind, isEn);
                        return (
                          <button
                            key={def.kind}
                            type="button"
                            className={`metro-station-badge-option${active ? ' is-selected' : ''}${disabled ? ' is-disabled' : ''}`}
                            style={
                              {
                                '--badge-accent': def.accentLight,
                                '--badge-accent-dark': def.accentDark,
                                '--badge-tint': def.tintLight,
                                '--badge-tint-dark': def.tintDark,
                                '--badge-border': def.borderLight,
                                '--badge-border-dark': def.borderDark
                              } as React.CSSProperties
                            }
                            aria-pressed={active}
                            disabled={disabled}
                            onClick={() => toggleBadge(def.kind)}
                            title={
                              disabled
                                ? isEn
                                  ? `Up to ${MAX_STATION_BADGES} badges per station`
                                  : `每座车站最多选择 ${MAX_STATION_BADGES} 个标识`
                                : label
                            }
                          >
                            <span className="metro-station-badge-option__icon">
                              <StationBadgeIcon kind={def.kind} size={16} strokeWidth={2} />
                            </span>
                            <span className="metro-station-badge-option__label">{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : selectedBadges.length > 0 ? (
                  <div className="metro-station-info__section">
                    <div className="metro-station-info__section-head">
                      <span className="metro-station-info__section-title">
                        {isEn ? 'Station Badges' : '站点标识'}
                      </span>
                    </div>
                    <div className="metro-station-info__readonly-badges">
                      {selectedBadges.map((kind) => {
                        const def = STATION_BADGE_DEFINITIONS.find((d) => d.kind === kind);
                        if (!def) return null;
                        return (
                          <span
                            key={kind}
                            className="metro-station-info__readonly-badge"
                            style={
                              {
                                '--badge-accent': def.accentLight,
                                '--badge-accent-dark': def.accentDark,
                                '--badge-tint': def.tintLight,
                                '--badge-tint-dark': def.tintDark,
                                '--badge-border': def.borderLight,
                                '--badge-border-dark': def.borderDark
                              } as React.CSSProperties
                            }
                          >
                            <StationBadgeIcon kind={kind} size={14} strokeWidth={2.05} />
                            <span>{getStationBadgeLabel(kind, isEn)}</span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {/* 备注说明 */}
                <div className="metro-station-info__section">
                  <div className="metro-station-info__section-head">
                    <span className="metro-station-info__section-title">
                      {isEn ? 'Notes' : '备注说明'}
                    </span>
                    {!readOnly && (
                      <span className="metro-station-info__section-meta">{noteLength}/240</span>
                    )}
                  </div>
                  {readOnly ? (
                    <div className={`metro-station-info__note-readonly${stationInfoModal.note ? '' : ' is-empty'}`}>
                      {stationInfoModal.note || '暂无公开标注'}
                    </div>
                  ) : (
                    <Input.TextArea
                      className="metro-station-info__textarea"
                      value={stationInfoModal.note}
                      onChange={(e) => onSetStationInfoModal((prev) => ({ ...prev, note: e.target.value }))}
                      placeholder={
                        isEn
                          ? 'Add hub details, transfer tips, or opening notes...'
                          : '补充换乘通道、出口方位、枢纽说明或开通备注…'
                      }
                      maxLength={240}
                      autoSize={{ minRows: 3, maxRows: 5 }}
                      style={{ resize: 'none' }}
                    />
                  )}
                </div>

                {/* 底部操作栏：起终点捷径 + 保存 */}
                <div className="metro-station-info__footer">
                  {onSetRouteOrigin && onSetRouteDestination && !isJunctionStation(st) ? (
                    <div className="metro-station-info__route-actions">
                      <button
                        type="button"
                        className="metro-station-route-btn is-origin"
                        onClick={() => {
                          const id = st.id;
                          onSetStationInfoModal({
                            visible: false,
                            station: null,
                            note: '',
                            badges: [],
                            subName: '',
                            status: 'operating'
                          });
                          onSetRouteOrigin(id);
                        }}
                      >
                        <i aria-hidden="true" />
                        <span>{isEn ? 'Set as origin' : '设为起点'}</span>
                      </button>
                      <button
                        type="button"
                        className="metro-station-route-btn is-dest"
                        onClick={() => {
                          const id = st.id;
                          onSetStationInfoModal({
                            visible: false,
                            station: null,
                            note: '',
                            badges: [],
                            subName: '',
                            status: 'operating'
                          });
                          onSetRouteDestination(id);
                        }}
                      >
                        <i aria-hidden="true" />
                        <span>{isEn ? 'Set as destination' : '设为终点'}</span>
                      </button>
                    </div>
                  ) : (
                    <span />
                  )}
                  {!readOnly && (
                    <div className="metro-station-info__save-actions">
                      <Button
                        onClick={() =>
                          onSetStationInfoModal({
                            visible: false,
                            station: null,
                            note: '',
                            badges: [],
                            subName: '',
                            status: 'operating'
                          })
                        }
                      >
                        {isEn ? 'Cancel' : '取消'}
                      </Button>
                      <Button type="primary" onClick={onSaveStationNote}>
                        {isEn ? 'Save' : '保存标注'}
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
      </DraggableModal>
    </>
  );
};

export default CanvasSelectionModals;
