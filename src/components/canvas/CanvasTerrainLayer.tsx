import React from 'react';
import { Circle, Group, Line, Text } from 'react-konva';
import {
  LightCityFeature,
  LightCityPoint,
  LightCityRoadKind,
  LightCitySettings,
  LightCityZoneKind
} from '../../types';
import {
  LightCityPalette,
  resolveLightCityPolygonIterations,
  resolveLightCityRoadMetrics,
  resolveLightCitySplineSegments,
  sampleRoundedRoadPolyline,
  sampleSmoothClosedPolygon,
  sampleSmoothOpenSpline,
  shouldFeatherLightCityEdges,
  TerrainSnapResult
} from '../../lib/lightCityCanvas';
import { TerrainTool } from '../LightCitySculptBar';
import { CanvasTool, TerrainLabelDraftState } from './canvasUtils';

export interface CanvasTerrainLayerProps {
  readOnly: boolean;
  isLightCityMode: boolean;
  lightCity: LightCitySettings | undefined;
  lightCityPalette: LightCityPalette;
  terrainEditMode: boolean;
  terrainTool: TerrainTool;
  activeTool: CanvasTool;
  isSpaceHeld: boolean;
  viewportScaleForHit: number;
  selectedTerrainFeatureId: string | null;
  selectedTerrainFeature: LightCityFeature | null;
  terrainDraftPoints: LightCityPoint[];
  terrainHoverWorld: LightCityPoint | null;
  terrainSnap: TerrainSnapResult | null;
  terrainRiverWidth: number;
  terrainWaterSubKind: 'water' | 'island';
  terrainZoneSubKind: Exclude<LightCityZoneKind, 'island'>;
  terrainRoadSubKind: LightCityRoadKind;
  isEn: boolean;
  onSelectTerrainFeatureId: (id: string | null) => void;
  onSetTerrainLabelDraft: (draft: TerrainLabelDraftState | null) => void;
  onCommitLightCityUpdate: (updater: (current: LightCitySettings) => LightCitySettings, recordHistory?: boolean) => void;
}

const CanvasTerrainLayer: React.FC<CanvasTerrainLayerProps> = ({
  readOnly,
  isLightCityMode,
  lightCity,
  lightCityPalette,
  terrainEditMode,
  terrainTool,
  activeTool,
  isSpaceHeld,
  viewportScaleForHit,
  selectedTerrainFeatureId,
  selectedTerrainFeature,
  terrainDraftPoints,
  terrainHoverWorld,
  terrainSnap,
  terrainRiverWidth,
  terrainWaterSubKind,
  terrainZoneSubKind,
  terrainRoadSubKind,
  isEn,
  onSelectTerrainFeatureId,
  onSetTerrainLabelDraft,
  onCommitLightCityUpdate
}) => {
  if (!isLightCityMode || !lightCity || !terrainEditMode) return null;

  return (
    <>
      {/* 底图造景态（terrainEditMode）：挂载逐要素可交互 Konva 节点，支持直接点选拖拽塑形 */}
      <Group
        opacity={Math.max(0.25, Math.min(1, lightCity.opacity ?? 1))}
        listening={!readOnly && terrainEditMode && terrainTool === 'select' && activeTool !== 'pan' && !isSpaceHeld}
      >
        {/* 1. 城区板块与公园绿地 */}
        {lightCity.layerVisibility.zones &&
          lightCity.features.map((f) => {
            if (f.type !== 'zone' || f.kind === 'island') return null;
            if (shouldFeatherLightCityEdges(lightCity) && f.kind === 'urban') return null;
            const isSel = terrainEditMode && selectedTerrainFeatureId === f.id;
            const flat = sampleSmoothClosedPolygon(f.points, resolveLightCityPolygonIterations(f.points));
            return (
              <Line
                key={f.id}
                points={flat}
                closed
                fill={f.kind === 'park' ? lightCityPalette.parkFill : lightCityPalette.urbanFill}
                stroke={
                  isSel
                    ? '#2563eb'
                    : f.kind === 'park'
                      ? lightCityPalette.parkStroke
                      : lightCityPalette.urbanStroke
                }
                strokeWidth={isSel ? 2.4 / Math.max(0.35, viewportScaleForHit) : 1.2}
                perfectDrawEnabled={false}
                onClick={(e) => {
                  if (!terrainEditMode || terrainTool !== 'select') return;
                  e.cancelBubble = true;
                  onSelectTerrainFeatureId(f.id);
                }}
                onTap={(e) => {
                  if (!terrainEditMode || terrainTool !== 'select') return;
                  e.cancelBubble = true;
                  onSelectTerrainFeatureId(f.id);
                }}
              />
            );
          })}

        {/* 2. 湖海面与主干河流（双遍融合：Pass 1 先铺全部水系外岸线，Pass 2 再统一铺水体填充，彻底消除多条河流重合/分汊/入海口处的深色断缝） */}
        {lightCity.layerVisibility.water && (
          <>
            {lightCity.features.map((f) => {
              const isSel = terrainEditMode && selectedTerrainFeatureId === f.id;
              if (f.type === 'waterArea') {
                const flat = sampleSmoothClosedPolygon(f.points, resolveLightCityPolygonIterations(f.points));
                return (
                  <Line
                    key={`wb_${f.id}`}
                    points={flat}
                    closed
                    fill={lightCityPalette.waterBank}
                    stroke={isSel ? '#2563eb' : lightCityPalette.waterBank}
                    strokeWidth={isSel ? 3.2 / Math.max(0.35, viewportScaleForHit) : 2.6}
                    lineJoin="round"
                    perfectDrawEnabled={false}
                    listening={false}
                  />
                );
              }
              if (f.type === 'river') {
                const flat = sampleSmoothOpenSpline(f.points, resolveLightCitySplineSegments(f.points));
                const bankAdd = f.width < 12 ? 2 : 3;
                return (
                  <Line
                    key={`wb_${f.id}`}
                    points={flat}
                    stroke={isSel ? '#2563eb' : lightCityPalette.waterBank}
                    strokeWidth={f.width + bankAdd}
                    lineCap="round"
                    lineJoin="round"
                    perfectDrawEnabled={false}
                    listening={false}
                  />
                );
              }
              return null;
            })}
            {lightCity.features.map((f) => {
              if (f.type === 'waterArea') {
                const flat = sampleSmoothClosedPolygon(f.points, resolveLightCityPolygonIterations(f.points));
                return (
                  <Line
                    key={`wf_${f.id}`}
                    points={flat}
                    closed
                    fill={lightCityPalette.waterFill}
                    strokeEnabled={false}
                    perfectDrawEnabled={false}
                    onClick={(e) => {
                      if (!terrainEditMode || terrainTool !== 'select') return;
                      e.cancelBubble = true;
                      onSelectTerrainFeatureId(f.id);
                    }}
                    onTap={(e) => {
                      if (!terrainEditMode || terrainTool !== 'select') return;
                      e.cancelBubble = true;
                      onSelectTerrainFeatureId(f.id);
                    }}
                  />
                );
              }
              if (f.type === 'river') {
                const flat = sampleSmoothOpenSpline(f.points, resolveLightCitySplineSegments(f.points));
                return (
                  <Line
                    key={`wf_${f.id}`}
                    points={flat}
                    stroke={lightCityPalette.waterFill}
                    strokeWidth={f.width}
                    hitStrokeWidth={Math.max(f.width, 22 / Math.max(0.35, viewportScaleForHit))}
                    lineCap="round"
                    lineJoin="round"
                    perfectDrawEnabled={false}
                    onClick={(e) => {
                      if (!terrainEditMode || terrainTool !== 'select') return;
                      e.cancelBubble = true;
                      onSelectTerrainFeatureId(f.id);
                    }}
                    onTap={(e) => {
                      if (!terrainEditMode || terrainTool !== 'select') return;
                      e.cancelBubble = true;
                      onSelectTerrainFeatureId(f.id);
                    }}
                  />
                );
              }
              return null;
            })}
          </>
        )}

        {/* 3. 江心洲与海湾离岛 */}
        {(lightCity.layerVisibility.water || lightCity.layerVisibility.zones) &&
          lightCity.features.map((f) => {
            if (f.type !== 'zone' || f.kind !== 'island') return null;
            const isSel = terrainEditMode && selectedTerrainFeatureId === f.id;
            const flat = sampleSmoothClosedPolygon(f.points, resolveLightCityPolygonIterations(f.points));
            return (
              <Line
                key={f.id}
                points={flat}
                closed
                fill={lightCityPalette.islandFill}
                stroke={isSel ? '#2563eb' : lightCityPalette.islandStroke}
                strokeWidth={isSel ? 2.4 / Math.max(0.35, viewportScaleForHit) : 1.5}
                perfectDrawEnabled={false}
                onClick={(e) => {
                  if (!terrainEditMode || terrainTool !== 'select') return;
                  e.cancelBubble = true;
                  onSelectTerrainFeatureId(f.id);
                }}
                onTap={(e) => {
                  if (!terrainEditMode || terrainTool !== 'select') return;
                  e.cancelBubble = true;
                  onSelectTerrainFeatureId(f.id);
                }}
              />
            );
          })}

        {/* 4. 三级道路与环路（双遍融合：路口交汇无缝贯通） */}
        {lightCity.layerVisibility.roads && (
          <>
            {lightCity.features.map((f) => {
              if (f.type !== 'road') return null;
              const isSel = terrainEditMode && selectedTerrainFeatureId === f.id;
              const closed = Boolean(f.closed);
              const m = resolveLightCityRoadMetrics(f.kind, f.points.length, lightCityPalette);
              const flat = sampleRoundedRoadPolyline(f.points, closed, m.cornerRadius);
              return (
                <Line
                  key={`ro_${f.id}`}
                  points={flat}
                  closed={closed}
                  stroke={isSel ? '#2563eb' : m.outerColor}
                  strokeWidth={m.outerW}
                  lineCap="round"
                  lineJoin="round"
                  perfectDrawEnabled={false}
                  listening={false}
                />
              );
            })}
            {lightCity.features.map((f) => {
              if (f.type !== 'road') return null;
              const closed = Boolean(f.closed);
              const m = resolveLightCityRoadMetrics(f.kind, f.points.length, lightCityPalette);
              const flat = sampleRoundedRoadPolyline(f.points, closed, m.cornerRadius);
              return (
                <Line
                  key={`ri_${f.id}`}
                  points={flat}
                  closed={closed}
                  stroke={m.innerColor}
                  strokeWidth={m.innerW}
                  hitStrokeWidth={Math.max(m.outerW + 10, 18 / Math.max(0.35, viewportScaleForHit))}
                  lineCap="round"
                  lineJoin="round"
                  perfectDrawEnabled={false}
                  onClick={(e) => {
                    if (!terrainEditMode || terrainTool !== 'select') return;
                    e.cancelBubble = true;
                    onSelectTerrainFeatureId(f.id);
                  }}
                  onTap={(e) => {
                    if (!terrainEditMode || terrainTool !== 'select') return;
                    e.cancelBubble = true;
                    onSelectTerrainFeatureId(f.id);
                  }}
                />
              );
            })}
          </>
        )}

        {/* 5. 极简片区水印地名 */}
        {lightCity.layerVisibility.labels &&
          lightCity.features.map((f) => {
            if (f.type !== 'label') return null;
            const isSel = terrainEditMode && selectedTerrainFeatureId === f.id;
            const fontSize = f.kind === 'district' ? 20 : f.kind === 'water' ? 15 : 16;
            const boxW = Math.max(120, f.text.length * (fontSize + 6));
            const fill = isSel
              ? '#2563eb'
              : f.kind === 'district'
                ? lightCityPalette.labelDistrict
                : f.kind === 'water'
                  ? lightCityPalette.labelWater
                  : lightCityPalette.labelSubdistrict;
            return (
              <Text
                key={f.id}
                x={f.x - boxW / 2}
                y={f.y - fontSize * 0.7}
                width={boxW}
                height={fontSize * 1.4}
                align="center"
                verticalAlign="middle"
                text={f.text}
                fontSize={fontSize}
                fontStyle={f.kind === 'water' ? 'italic bold' : 'bold'}
                letterSpacing={3}
                fill={fill}
                perfectDrawEnabled={false}
                draggable={!readOnly && terrainEditMode && terrainTool === 'select' && !isSpaceHeld}
                onClick={(e) => {
                  if (!terrainEditMode || terrainTool !== 'select') return;
                  e.cancelBubble = true;
                  onSelectTerrainFeatureId(f.id);
                }}
                onTap={(e) => {
                  if (!terrainEditMode || terrainTool !== 'select') return;
                  e.cancelBubble = true;
                  if (selectedTerrainFeatureId === f.id) {
                    onSetTerrainLabelDraft({
                      x: f.x,
                      y: f.y,
                      value: f.text,
                      editingFeatureId: f.id
                    });
                  } else {
                    onSelectTerrainFeatureId(f.id);
                  }
                }}
                onDblClick={(e) => {
                  if (!terrainEditMode) return;
                  e.cancelBubble = true;
                  onSelectTerrainFeatureId(f.id);
                  onSetTerrainLabelDraft({
                    x: f.x,
                    y: f.y,
                    value: f.text,
                    editingFeatureId: f.id
                  });
                }}
                onDragEnd={(e) => {
                  const nx = Math.round((e.target.x() + boxW / 2) * 10) / 10;
                  const ny = Math.round((e.target.y() + fontSize * 0.7) * 10) / 10;
                  onCommitLightCityUpdate((cur) => ({
                    ...cur,
                    features: cur.features.map((item) =>
                      item.id === f.id && item.type === 'label' ? { ...item, x: nx, y: ny } : item
                    )
                  }));
                }}
              />
            );
          })}
      </Group>

      {/* 底图造景态：选中要素的节点拖拽与中点插入控制柄 + 正在绘制的河道/片区/干道实时预览 */}
      {!readOnly && (
        <Group listening={activeTool !== 'pan' && !isSpaceHeld}>
          {terrainTool === 'select' &&
            selectedTerrainFeature &&
            selectedTerrainFeature.type !== 'label' && (() => {
              const pts = selectedTerrainFeature.points;
              const isClosed =
                selectedTerrainFeature.type === 'zone' ||
                selectedTerrainFeature.type === 'waterArea' ||
                Boolean(selectedTerrainFeature.type === 'road' && selectedTerrainFeature.closed);
              const minPts =
                selectedTerrainFeature.type === 'river' ||
                (selectedTerrainFeature.type === 'road' && !selectedTerrainFeature.closed)
                  ? 2
                  : 3;
              const handleR = 6 / Math.max(0.35, viewportScaleForHit);
              const midR = 4.2 / Math.max(0.35, viewportScaleForHit);
              const edgeCount = isClosed ? pts.length : Math.max(0, pts.length - 1);

              return (
                <>
                  <Line
                    points={pts.flatMap((p) => [p.x, p.y])}
                    closed={isClosed}
                    stroke="#3b82f6"
                    strokeWidth={1.3 / Math.max(0.35, viewportScaleForHit)}
                    dash={[5 / Math.max(0.35, viewportScaleForHit), 4 / Math.max(0.35, viewportScaleForHit)]}
                    listening={false}
                    perfectDrawEnabled={false}
                  />
                  {/* 边中点加点手柄：单击即可在该边插入新节点方便精细塑形 */}
                  {Array.from({ length: edgeCount }).map((_, idx) => {
                    const a = pts[idx];
                    const b = pts[(idx + 1) % pts.length];
                    const mx = Math.round(((a.x + b.x) / 2) * 10) / 10;
                    const my = Math.round(((a.y + b.y) / 2) * 10) / 10;
                    return (
                      <Circle
                        key={`lc_mid_${selectedTerrainFeature.id}_${idx}`}
                        x={mx}
                        y={my}
                        radius={midR}
                        fill="#dbeafe"
                        stroke="#2563eb"
                        strokeWidth={1.4 / Math.max(0.35, viewportScaleForHit)}
                        hitStrokeWidth={12 / Math.max(0.35, viewportScaleForHit)}
                        onClick={(e) => {
                          e.cancelBubble = true;
                          onCommitLightCityUpdate((cur) => ({
                            ...cur,
                            features: cur.features.map((item) => {
                              if (item.id !== selectedTerrainFeature.id || item.type === 'label') return item;
                              const nextPts = [
                                ...item.points.slice(0, idx + 1),
                                { x: mx, y: my },
                                ...item.points.slice(idx + 1)
                              ];
                              return { ...item, points: nextPts };
                            })
                          }));
                        }}
                      />
                    );
                  })}
                  {/* 顶点拖拽与双击删点手柄 */}
                  {pts.map((pt, idx) => (
                    <Circle
                      key={`lc_vtx_${selectedTerrainFeature.id}_${idx}`}
                      x={pt.x}
                      y={pt.y}
                      radius={handleR}
                      fill="#ffffff"
                      stroke="#2563eb"
                      strokeWidth={2 / Math.max(0.35, viewportScaleForHit)}
                      hitStrokeWidth={14 / Math.max(0.35, viewportScaleForHit)}
                      draggable
                      onClick={(e) => {
                        e.cancelBubble = true;
                      }}
                      onDblClick={(e) => {
                        e.cancelBubble = true;
                        if (pts.length <= minPts) return;
                        onCommitLightCityUpdate((cur) => ({
                          ...cur,
                          features: cur.features.map((item) => {
                            if (item.id !== selectedTerrainFeature.id || item.type === 'label') return item;
                            return {
                              ...item,
                              points: item.points.filter((_, i) => i !== idx)
                            };
                          })
                        }));
                      }}
                      onDragEnd={(e) => {
                        const nx = Math.round(e.target.x() * 10) / 10;
                        const ny = Math.round(e.target.y() * 10) / 10;
                        onCommitLightCityUpdate((cur) => ({
                          ...cur,
                          features: cur.features.map((item) => {
                            if (item.id !== selectedTerrainFeature.id || item.type === 'label') return item;
                            return {
                              ...item,
                              points: item.points.map((p, i) => (i === idx ? { x: nx, y: ny } : p))
                            };
                          })
                        }));
                      }}
                    />
                  ))}
                </>
              );
            })()}

          {/* 绘制新河流/水体/干道/片区时：显影同类既有要素的历史节点锚点（大体量实景城市自动按鼠标邻域裁剪避免数千圆点卡顿） + 实时磁吸靶环 */}
          {terrainTool !== 'select' && terrainTool !== 'label' && (() => {
            const invS = 1 / Math.max(0.35, viewportScaleForHit);
            const denseScene = lightCity.features.length > 100;
            const localR = 160 * invS;
            const refVertices: Array<{ key: string; x: number; y: number }> = [];
            lightCity.features.forEach((f) => {
              if (f.type === 'label') return;
              const match =
                terrainTool === 'river' || terrainTool === 'waterArea'
                  ? f.type === 'river' || f.type === 'waterArea'
                  : terrainTool === 'road'
                    ? f.type === 'road'
                    : f.type === 'zone';
              if (!match) return;
              f.points.forEach((pt, idx) => {
                if (denseScene) {
                  if (!terrainHoverWorld) return;
                  if (Math.abs(pt.x - terrainHoverWorld.x) > localR || Math.abs(pt.y - terrainHoverWorld.y) > localR) return;
                  if (refVertices.length >= 260) return;
                }
                refVertices.push({ key: `ref_${f.id}_${idx}`, x: pt.x, y: pt.y });
              });
            });
            const snapText = terrainSnap?.snapped
              ? terrainSnap.kind === 'vertex'
                ? isEn
                  ? 'Snap to node'
                  : '接入既有节点'
                : isEn
                  ? 'Branch / merge'
                  : terrainTool === 'road'
                    ? '接入既有干道'
                    : '从河道分汊/汇入'
              : '';
            return (
              <>
                {refVertices.map((rv) => (
                  <Circle
                    key={rv.key}
                    x={rv.x}
                    y={rv.y}
                    radius={4.2 * invS}
                    fill="#ffffff"
                    stroke="#3b82f6"
                    strokeWidth={1.6 * invS}
                    opacity={0.78}
                    listening={false}
                    perfectDrawEnabled={false}
                  />
                ))}
                {terrainSnap?.snapped && (
                  <Group x={terrainSnap.x} y={terrainSnap.y} listening={false}>
                    <Circle
                      radius={8.5 * invS}
                      fill="rgba(37, 99, 235, 0.16)"
                      stroke="#2563eb"
                      strokeWidth={2 * invS}
                      perfectDrawEnabled={false}
                    />
                    <Circle
                      radius={3.4 * invS}
                      fill="#2563eb"
                      perfectDrawEnabled={false}
                    />
                    {snapText && (
                      <Text
                        x={11 * invS}
                        y={-7 * invS}
                        text={snapText}
                        fontSize={11.5 * invS}
                        fontStyle="bold"
                        fill="#1d4ed8"
                        perfectDrawEnabled={false}
                      />
                    )}
                  </Group>
                )}
              </>
            );
          })()}

          {/* 正在落点绘制中的地形草稿实时预览 */}
          {terrainDraftPoints.length > 0 && (() => {
            const previewPts = terrainHoverWorld
              ? [...terrainDraftPoints, terrainHoverWorld]
              : terrainDraftPoints;
            const isPoly = terrainTool === 'waterArea' || terrainTool === 'zone';
            const flat =
              terrainTool === 'river'
                ? sampleSmoothOpenSpline(previewPts, 8)
                : isPoly && previewPts.length >= 3
                  ? sampleSmoothClosedPolygon(previewPts, 2)
                  : sampleRoundedRoadPolyline(previewPts, false, 30);
            return (
              <>
                <Line
                  points={flat}
                  closed={isPoly && previewPts.length >= 3}
                  fill={
                    terrainTool === 'waterArea'
                      ? terrainWaterSubKind === 'island'
                        ? 'rgba(246, 247, 249, 0.86)'
                        : 'rgba(200, 225, 244, 0.72)'
                      : terrainTool === 'zone'
                        ? terrainZoneSubKind === 'park'
                          ? 'rgba(222, 237, 227, 0.78)'
                          : 'rgba(235, 239, 244, 0.8)'
                        : undefined
                  }
                  stroke={terrainTool === 'river' ? lightCityPalette.waterFill : '#2563eb'}
                  strokeWidth={
                    terrainTool === 'river'
                      ? terrainRiverWidth
                      : terrainTool === 'road'
                        ? terrainRoadSubKind === 'express'
                          ? 9
                          : terrainRoadSubKind === 'street'
                            ? 3.2
                            : 6
                        : 2 / Math.max(0.35, viewportScaleForHit)
                  }
                  lineCap="round"
                  lineJoin="round"
                  dash={
                    terrainTool === 'river'
                      ? undefined
                      : [6 / Math.max(0.35, viewportScaleForHit), 4 / Math.max(0.35, viewportScaleForHit)]
                  }
                  opacity={0.86}
                  listening={false}
                  perfectDrawEnabled={false}
                />
                {terrainDraftPoints.map((pt, idx) => (
                  <Circle
                    key={`draft_pt_${idx}`}
                    x={pt.x}
                    y={pt.y}
                    radius={(idx === 0 ? 6.5 : 4.8) / Math.max(0.35, viewportScaleForHit)}
                    fill={idx === 0 ? '#dbeafe' : '#ffffff'}
                    stroke="#2563eb"
                    strokeWidth={2 / Math.max(0.35, viewportScaleForHit)}
                    listening={false}
                    perfectDrawEnabled={false}
                  />
                ))}
              </>
            );
          })()}
        </Group>
      )}
    </>
  );
};

export default CanvasTerrainLayer;
