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
  NodeIndexOutlined,
  PlusCircleOutlined,
  SwapOutlined
} from '@ant-design/icons';
import {
  isJunctionStation,
  Line as LineType,
  LINE_COLORS,
  MapSettings,
  Section,
  Station,
  StationLabelPosition,
  Waypoint
} from '../../types';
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
                      onClick={() => onSetStationInfoModal({ visible: true, station: st, note: st.note || '' })}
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
        title="站点信息"
        open={stationInfoModal.visible}
        onCancel={() => onSetStationInfoModal({ visible: false, station: null, note: '' })}
        footer={null}
      >
        {stationInfoModal.station && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <strong>名称：</strong>
              {stationInfoModal.station.name}
            </div>
            <div>
              <strong>经过线路：</strong>
              {lines
                .filter((line) => line.stationIds.includes(stationInfoModal.station!.id))
                .map((line) => line.name)
                .join('、') || '无'}
            </div>
            <div>
              <strong>是否换乘站：</strong>
              {lines.filter((line) => line.stationIds.includes(stationInfoModal.station!.id)).length > 1
                ? '是'
                : '否'}
            </div>
            <div>
              <div style={{ marginBottom: 6 }}>
                <strong>附加标注：</strong>
              </div>
              {readOnly ? (
                <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>
                  {stationInfoModal.note || '暂无公开标注'}
                </p>
              ) : (
                <Input.TextArea
                  value={stationInfoModal.note}
                  onChange={(e) => onSetStationInfoModal((prev) => ({ ...prev, note: e.target.value }))}
                  placeholder="如：机场、高铁站、交通枢纽等"
                  rows={3}
                />
              )}
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap',
                paddingTop: 4
              }}
            >
              {onSetRouteOrigin && onSetRouteDestination && !isJunctionStation(stationInfoModal.station) ? (
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="metro-station-route-btn is-origin"
                    onClick={() => {
                      const id = stationInfoModal.station!.id;
                      onSetStationInfoModal({ visible: false, station: null, note: '' });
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
                      const id = stationInfoModal.station!.id;
                      onSetStationInfoModal({ visible: false, station: null, note: '' });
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
                <Button type="primary" onClick={onSaveStationNote}>
                  保存标注
                </Button>
              )}
            </div>
          </div>
        )}
      </DraggableModal>
    </>
  );
};

export default CanvasSelectionModals;
