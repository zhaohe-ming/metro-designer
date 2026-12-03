import React from 'react';
import { Circle, Group, Layer, Line as KonvaLine, Rect, Text as KonvaText } from 'react-konva';
import { Line, Section, Station } from '../types';
import { CanvasOverlayRenderContext } from '../components/Canvas';
import { ServiceKinematicsResult } from './kinematics';
import { LiveTrainSnapshot } from './timetable';
import {
  getDemandZoneColor,
  getDiffColor,
  getLoadFactorColor,
  NetworkRidershipResult,
  RidershipDiffResult
} from './ridership';
import { localizeTrainBadgeCode, ProLanguage } from './i18n';
import {
  ProOpsDocument,
  ProRidershipOverlayMode,
  ProServicePattern,
  ProServiceValidation
} from './types';

export interface ProCanvasOverlayProps {
  ctx: CanvasOverlayRenderContext;
  lines: Line[];
  sections: Section[];
  stations: Station[];
  proOps: ProOpsDocument;
  language?: ProLanguage;
  activePattern?: ProServicePattern | null;
  activeValidation?: ProServiceValidation | null;
  activeKinematics?: ServiceKinematicsResult | null;
  selectedStationId?: string | null;
  selectedSectionId?: string | null;
  rulerPoints?: Station[];
  liveTrains?: LiveTrainSnapshot[];
  amapZoom?: number;
  ridershipResult?: NetworkRidershipResult | null;
  ridershipOverlayMode?: ProRidershipOverlayMode;
  ridershipFocusStationId?: string | null;
  ridershipDiff?: RidershipDiffResult | null;
  showDemandZones?: boolean;
}

/** 沿折线法向偏移（正向取右手法向，反向取负值），用于双侧平行绘制上下行客流带 */
function offsetPolylineFlat(pts: Array<{ x: number; y: number }>, offsetDist: number): number[] {
  const n = pts.length;
  if (n < 2) return [];
  const flat: number[] = [];
  for (let i = 0; i < n; i += 1) {
    let nx = 0;
    let ny = 0;
    if (i === 0) {
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      const len = Math.hypot(dx, dy) || 1;
      nx = -dy / len;
      ny = dx / len;
    } else if (i === n - 1) {
      const dx = pts[n - 1].x - pts[n - 2].x;
      const dy = pts[n - 1].y - pts[n - 2].y;
      const len = Math.hypot(dx, dy) || 1;
      nx = -dy / len;
      ny = dx / len;
    } else {
      const dx1 = pts[i].x - pts[i - 1].x;
      const dy1 = pts[i].y - pts[i - 1].y;
      const l1 = Math.hypot(dx1, dy1) || 1;
      const n1x = -dy1 / l1;
      const n1y = dx1 / l1;

      const dx2 = pts[i + 1].x - pts[i].x;
      const dy2 = pts[i + 1].y - pts[i].y;
      const l2 = Math.hypot(dx2, dy2) || 1;
      const n2x = -dy2 / l2;
      const n2y = dx2 / l2;

      const bx = n1x + n2x;
      const by = n1y + n2y;
      const blen = Math.hypot(bx, by);
      if (blen < 1e-3) {
        nx = n1x;
        ny = n1y;
      } else {
        const ux = bx / blen;
        const uy = by / blen;
        const dot = Math.max(0.55, ux * n1x + uy * n1y);
        const scale = Math.min(1.75, 1 / dot);
        nx = ux * scale;
        ny = uy * scale;
      }
    }
    flat.push(pts[i].x + nx * offsetDist, pts[i].y + ny * offsetDist);
  }
  return flat;
}

/** 生成从起站到终站的平滑二次贝塞尔 OD 期望飞线 */
function buildOdArcFlat(p1: { x: number; y: number }, p2: { x: number; y: number }): number[] {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-2) return [p1.x, p1.y, p2.x, p2.y];
  const nx = -dy / dist;
  const ny = dx / dist;
  const bulge = Math.min(dist * 0.22, 180);
  const cx = (p1.x + p2.x) * 0.5 + nx * bulge;
  const cy = (p1.y + p2.y) * 0.5 + ny * bulge;
  const steps = 14;
  const flat: number[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const omt = 1 - t;
    flat.push(
      omt * omt * p1.x + 2 * omt * t * cx + t * t * p2.x,
      omt * omt * p1.y + 2 * omt * t * cy + t * t * p2.y
    );
  }
  return flat;
}

function interpolateAlongPts(
  pts: Array<{ x: number; y: number }>,
  progress: number
): { x: number; y: number; nx: number; ny: number } {
  if (pts.length === 0) return { x: 0, y: 0, nx: 0, ny: -1 };
  if (pts.length === 1) return { x: pts[0].x, y: pts[0].y, nx: 0, ny: -1 };

  const segLens: number[] = [];
  let totalLen = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const len = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    segLens.push(len);
    totalLen += len;
  }

  if (totalLen < 1e-3) {
    return { x: pts[0].x, y: pts[0].y, nx: 0, ny: -1 };
  }

  const target = Math.max(0, Math.min(1, progress)) * totalLen;
  let acc = 0;
  for (let i = 0; i < segLens.length; i += 1) {
    const sl = segLens[i];
    if (acc + sl >= target || i === segLens.length - 1) {
      const localT = sl > 1e-4 ? (target - acc) / sl : 0;
      const pA = pts[i];
      const pB = pts[i + 1];
      const dx = pB.x - pA.x;
      const dy = pB.y - pA.y;
      const norm = Math.hypot(dx, dy) || 1;
      // 右手法向偏移单位向量（使上下行双线对向列车各自靠右错开行驶，不迎头重叠）
      const nx = -dy / norm;
      const ny = dx / norm;
      return {
        x: pA.x + dx * localT,
        y: pA.y + dy * localT,
        nx,
        ny
      };
    }
    acc += sl;
  }

  const last = pts[pts.length - 1];
  return { x: last.x, y: last.y, nx: 0, ny: -1 };
}

const ProCanvasOverlay: React.FC<ProCanvasOverlayProps> = ({
  ctx,
  sections,
  stations,
  proOps,
  language = 'zh-CN',
  activePattern,
  activeValidation,
  activeKinematics,
  selectedStationId,
  selectedSectionId,
  rulerPoints = [],
  liveTrains = [],
  amapZoom = 12,
  ridershipResult = null,
  ridershipOverlayMode = 'off',
  ridershipFocusStationId = null,
  ridershipDiff = null,
  showDemandZones = false
}) => {
  const isEn = language === 'en-US';
  const { scale, isAmapMode, isDarkCanvas, getStationDisplayPoint, getWaypointDisplayPoint } = ctx;
  // 屏幕 1px 对应的画布世界单位；同时引入自适应阻尼系数 lodFactor，避免缩远到 20%~40% 时图标和药丸气泡遮满全图
  const worldPerPx = isAmapMode ? 1 : 1 / Math.max(0.06, scale);
  const effectiveZoomRatio = isAmapMode
    ? Math.pow(2, (amapZoom - 12) * 0.65)
    : scale;
  const lodFactor = Math.max(0.46, Math.min(1.08, Math.pow(Math.max(0.12, effectiveZoomRatio), 0.36)));
  const invScale = worldPerPx * lodFactor;

  const stationMap = React.useMemo(() => new Map(stations.map((s) => [s.id, s])), [stations]);
  const sectionMap = React.useMemo(() => new Map(sections.map((s) => [s.id, s])), [sections]);
  const connMap = React.useMemo(
    () => new Map(proOps.trackConnections.map((c) => [c.id, c])),
    [proOps.trackConnections]
  );

  const buildSectionOrderedPoints = (sec: Section, forward: boolean): Array<{ x: number; y: number }> => {
    const sStart = stationMap.get(sec.startStationId);
    const sEnd = stationMap.get(sec.endStationId);
    if (!sStart || !sEnd) return [];
    const rawPts = [
      getStationDisplayPoint(sStart),
      ...(sec.waypoints || []).map((wp) => getWaypointDisplayPoint(wp)),
      getStationDisplayPoint(sEnd)
    ];
    return forward ? rawPts : [...rawPts].reverse();
  };

  const buildSectionFlatPoints = (sec: Section, forward: boolean): number[] => {
    const ordered = buildSectionOrderedPoints(sec, forward);
    const flat: number[] = [];
    ordered.forEach((p) => {
      flat.push(p.x, p.y);
    });
    return flat;
  };

  const selectedSection = selectedSectionId ? sectionMap.get(selectedSectionId) : undefined;
  const selectedStation = selectedStationId ? stationMap.get(selectedStationId) : undefined;
  const isRidershipActive = Boolean(ridershipResult && ridershipOverlayMode !== 'off');
  const demandZones = proOps.ridershipConfig?.demandZones || [];

  const focusOdLinks = React.useMemo(() => {
    if (!ridershipResult || !isRidershipActive || !ridershipFocusStationId) return [];
    return ridershipResult.getStationTopOds(ridershipFocusStationId, 10);
  }, [ridershipResult, isRidershipActive, ridershipFocusStationId]);

  return (
    <Layer name="pro-ops-overlay" listening={false}>
      {/* 0z. Phase 2 区域人口 / 就业 / 枢纽热力画笔分区 */}
      {(isRidershipActive || showDemandZones) && demandZones.length > 0 && (
        <Group>
          {demandZones.map((zone) => {
            const center = getWaypointDisplayPoint({
              x: zone.x,
              y: zone.y,
              ...(typeof zone.lng === 'number' && typeof zone.lat === 'number'
                ? { lng: zone.lng, lat: zone.lat }
                : {})
            });
            const radiusDisplay = isAmapMode
              ? Math.max(24, (zone.radius * effectiveZoomRatio) / 1.5)
              : Math.max(20, zone.radius);
            const col = getDemandZoneColor(zone.kind, isDarkCanvas);
            const pillW = Math.max(66, (zone.name.length * 10 + 34)) * invScale;
            const pillH = 16 * invScale;
            return (
              <Group key={`dz_${zone.id}`} x={center.x} y={center.y}>
                <Circle
                  radius={radiusDisplay}
                  fill={col}
                  opacity={isDarkCanvas ? 0.14 : 0.11}
                  stroke={col}
                  strokeWidth={2 * invScale}
                  dash={[8 * invScale, 6 * invScale]}
                  perfectDrawEnabled={false}
                />
                <Circle
                  radius={radiusDisplay * 0.44}
                  fill={col}
                  opacity={isDarkCanvas ? 0.2 : 0.14}
                  perfectDrawEnabled={false}
                />
                <Rect
                  x={-pillW / 2}
                  y={-pillH / 2}
                  width={pillW}
                  height={pillH}
                  cornerRadius={pillH / 2}
                  fill={col}
                  opacity={0.92}
                  perfectDrawEnabled={false}
                />
                <KonvaText
                  x={-pillW / 2}
                  y={-pillH / 2 + 2.8 * invScale}
                  width={pillW}
                  align="center"
                  text={`${zone.name} · ${zone.strength.toFixed(1)}×`}
                  fontSize={9.5 * invScale}
                  fontStyle="bold"
                  fill="#ffffff"
                  perfectDrawEnabled={false}
                />
              </Group>
            );
          })}
        </Group>
      )}

      {/* 0. 客流预测可视化层（满载率双侧热力图 / 断面流量带 / 车站客流气泡 / A/B 对比 + 单站 OD 飞线） */}
      {isRidershipActive && ridershipResult && (() => {
        const peakVol = Math.max(1, ridershipResult.summary.peakSectionVolume);
        const haloColor = isDarkCanvas ? 'rgba(7, 17, 31, 0.85)' : 'rgba(255, 255, 255, 0.88)';
        const showSectionBands = ridershipOverlayMode === 'load_factor' || ridershipOverlayMode === 'flow_band';
        const showStationBubbles = ridershipOverlayMode === 'station_bubble';
        const showAbDiff = ridershipOverlayMode === 'ab_diff' && Boolean(ridershipDiff);

        // 满载率文字气泡仅在高缩放下标注最拥挤的前 24 个区间，防止大图拥挤
        const hotLabels =
          ridershipOverlayMode === 'load_factor' && effectiveZoomRatio >= 0.72
            ? [...ridershipResult.sectionFlows]
                .filter((s) => s.maxLoadFactor >= 0.92)
                .sort((a, b) => b.maxLoadFactor - a.maxLoadFactor)
                .slice(0, 24)
            : [];

        const diffLabels =
          showAbDiff && ridershipDiff && effectiveZoomRatio >= 0.62
            ? [...ridershipDiff.sectionDiffs]
                .filter((d) => d.isNewSection || Math.abs(d.deltaLoadFactor) >= 0.06)
                .sort((a, b) => (b.isNewSection ? 1 : Math.abs(b.deltaLoadFactor)) - (a.isNewSection ? 1 : Math.abs(a.deltaLoadFactor)))
                .slice(0, 24)
            : [];

        const maxStationFlow = Math.max(
          1,
          ...ridershipResult.stationFlows.map((s) => s.totalFlow)
        );
        const visibleBubbles = showStationBubbles
          ? [...ridershipResult.stationFlows]
              .filter((s) => s.totalFlow > 0)
              .sort((a, b) => b.totalFlow - a.totalFlow)
              .slice(0, effectiveZoomRatio < 0.45 ? 140 : 320)
          : [];

        const focusStation = ridershipFocusStationId ? stationMap.get(ridershipFocusStationId) : undefined;

        return (
          <Group>
            {/* 0ab. Phase 2 方案 A/B 对比减压/增压色带 */}
            {showAbDiff &&
              ridershipDiff &&
              ridershipDiff.sectionDiffs.map((d) => {
                const sec = sectionMap.get(d.sectionId);
                if (!sec) return null;
                const flat = buildSectionFlatPoints(sec, true);
                if (flat.length < 4) return null;
                const col = getDiffColor(d.deltaLoadFactor, d.isNewSection, isDarkCanvas);
                const mag = d.isNewSection ? 0.8 : Math.min(1, Math.abs(d.deltaLoadFactor) / 0.35);
                const sw = (2.8 + mag * 6.4) * invScale;
                return (
                  <React.Fragment key={`rid_diff_${d.sectionId}`}>
                    <KonvaLine
                      points={flat}
                      stroke={haloColor}
                      strokeWidth={sw + 2.6 * invScale}
                      lineCap="round"
                      lineJoin="round"
                      opacity={0.82}
                      perfectDrawEnabled={false}
                    />
                    <KonvaLine
                      points={flat}
                      stroke={col}
                      strokeWidth={sw}
                      lineCap="round"
                      lineJoin="round"
                      opacity={0.94}
                      perfectDrawEnabled={false}
                    />
                  </React.Fragment>
                );
              })}

            {diffLabels.map((d) => {
              const sec = sectionMap.get(d.sectionId);
              if (!sec) return null;
              const orderedPts = buildSectionOrderedPoints(sec, true);
              if (orderedPts.length < 2) return null;
              const mid = interpolateAlongPts(orderedPts, 0.5);
              const col = getDiffColor(d.deltaLoadFactor, d.isNewSection, isDarkCanvas);
              const pct = Math.round(d.deltaLoadFactor * 100);
              const txt = d.isNewSection ? (isEn ? 'NEW' : '新增') : `${pct > 0 ? '+' : ''}${pct}%`;
              const pillW = 38 * invScale;
              const pillH = 14 * invScale;
              return (
                <Group key={`rid_dtag_${d.sectionId}`} x={mid.x} y={mid.y}>
                  <Rect
                    x={-pillW / 2}
                    y={-pillH / 2}
                    width={pillW}
                    height={pillH}
                    cornerRadius={pillH / 2}
                    fill={col}
                    stroke={isDarkCanvas ? '#0f172a' : '#ffffff'}
                    strokeWidth={1.3 * invScale}
                    opacity={0.96}
                    perfectDrawEnabled={false}
                  />
                  <KonvaText
                    x={-pillW / 2}
                    y={-pillH / 2 + 2.2 * invScale}
                    width={pillW}
                    align="center"
                    text={txt}
                    fontSize={9 * invScale}
                    fontStyle="bold"
                    fill="#ffffff"
                    perfectDrawEnabled={false}
                  />
                </Group>
              );
            })}

            {/* 0a. 双侧断面热力图 / 流量带 */}
            {showSectionBands &&
              ridershipResult.sectionFlows.map((stat) => {
                const sec = sectionMap.get(stat.sectionId);
                if (!sec) return null;
                const orderedPts = buildSectionOrderedPoints(sec, true);
                if (orderedPts.length < 2) return null;

                const normFwd = Math.sqrt(Math.max(0, stat.forwardVolume) / peakVol);
                const normRev = Math.sqrt(Math.max(0, stat.reverseVolume) / peakVol);
                const wFwd =
                  ridershipOverlayMode === 'flow_band'
                    ? (1.6 + normFwd * 10.2) * invScale
                    : (2.2 + normFwd * 6.4) * invScale;
                const wRev =
                  ridershipOverlayMode === 'flow_band'
                    ? (1.6 + normRev * 10.2) * invScale
                    : (2.2 + normRev * 6.4) * invScale;

                const gap = 1.4 * invScale;
                const fwdFlat = offsetPolylineFlat(orderedPts, gap + wFwd * 0.5);
                const revFlat = offsetPolylineFlat(orderedPts, -(gap + wRev * 0.5));
                const fwdColor =
                  ridershipOverlayMode === 'load_factor'
                    ? getLoadFactorColor(stat.forwardLoadFactor, isDarkCanvas)
                    : stat.lineColor;
                const revColor =
                  ridershipOverlayMode === 'load_factor'
                    ? getLoadFactorColor(stat.reverseLoadFactor, isDarkCanvas)
                    : stat.lineColor;

                return (
                  <React.Fragment key={`rid_sec_${stat.sectionId}`}>
                    {stat.forwardVolume > 0 && fwdFlat.length >= 4 && (
                      <>
                        <KonvaLine
                          points={fwdFlat}
                          stroke={haloColor}
                          strokeWidth={wFwd + 2.2 * invScale}
                          lineCap="round"
                          lineJoin="round"
                          opacity={0.78}
                          perfectDrawEnabled={false}
                        />
                        <KonvaLine
                          points={fwdFlat}
                          stroke={fwdColor}
                          strokeWidth={wFwd}
                          lineCap="round"
                          lineJoin="round"
                          opacity={0.92}
                          perfectDrawEnabled={false}
                        />
                      </>
                    )}
                    {stat.reverseVolume > 0 && revFlat.length >= 4 && (
                      <>
                        <KonvaLine
                          points={revFlat}
                          stroke={haloColor}
                          strokeWidth={wRev + 2.2 * invScale}
                          lineCap="round"
                          lineJoin="round"
                          opacity={0.78}
                          perfectDrawEnabled={false}
                        />
                        <KonvaLine
                          points={revFlat}
                          stroke={revColor}
                          strokeWidth={wRev}
                          lineCap="round"
                          lineJoin="round"
                          opacity={0.92}
                          perfectDrawEnabled={false}
                        />
                      </>
                    )}
                  </React.Fragment>
                );
              })}

            {/* 0b. 高峰拥堵断面百分比胶囊标签（近景自动显示，不拥挤） */}
            {hotLabels.map((stat) => {
              const sec = sectionMap.get(stat.sectionId);
              if (!sec) return null;
              const orderedPts = buildSectionOrderedPoints(sec, true);
              if (orderedPts.length < 2) return null;
              const mid = interpolateAlongPts(orderedPts, 0.5);
              const pct = Math.round(stat.maxLoadFactor * 100);
              const bg = getLoadFactorColor(stat.maxLoadFactor, isDarkCanvas);
              const pillW = 36 * invScale;
              const pillH = 14 * invScale;
              return (
                <Group key={`rid_hot_${stat.sectionId}`} x={mid.x} y={mid.y}>
                  <Rect
                    x={-pillW / 2}
                    y={-pillH / 2}
                    width={pillW}
                    height={pillH}
                    cornerRadius={pillH / 2}
                    fill={bg}
                    stroke={isDarkCanvas ? '#0f172a' : '#ffffff'}
                    strokeWidth={1.3 * invScale}
                    opacity={0.95}
                    perfectDrawEnabled={false}
                  />
                  <KonvaText
                    x={-pillW / 2}
                    y={-pillH / 2 + 2.2 * invScale}
                    width={pillW}
                    align="center"
                    text={`${pct}%`}
                    fontSize={9 * invScale}
                    fontStyle="bold"
                    fill="#ffffff"
                    perfectDrawEnabled={false}
                  />
                </Group>
              );
            })}

            {/* 0c. 车站客流 & 换乘双环气泡图 */}
            {showStationBubbles &&
              visibleBubbles.map((stStat) => {
                const st = stationMap.get(stStat.stationId);
                if (!st) return null;
                const pt = getStationDisplayPoint(st);
                const norm = Math.sqrt(stStat.totalFlow / maxStationFlow);
                const outerR = (4.5 + norm * 19.5) * invScale;
                const transferRatio =
                  stStat.totalFlow > 0 ? Math.min(0.92, stStat.transfers / stStat.totalFlow) : 0;
                const innerR = outerR * Math.sqrt(transferRatio);
                const bubbleColor =
                  norm >= 0.72
                    ? isDarkCanvas
                      ? '#fb7185'
                      : '#e11d48'
                    : norm >= 0.45
                      ? isDarkCanvas
                        ? '#fb923c'
                        : '#ea580c'
                      : isDarkCanvas
                        ? '#38bdf8'
                        : '#0284c7';

                return (
                  <Group key={`rid_bub_${stStat.stationId}`} x={pt.x} y={pt.y}>
                    <Circle
                      radius={outerR}
                      fill={bubbleColor}
                      opacity={0.26}
                      stroke={bubbleColor}
                      strokeWidth={1.6 * invScale}
                      perfectDrawEnabled={false}
                    />
                    {stStat.transfers > 0 && innerR >= 2.2 * invScale && (
                      <Circle
                        radius={innerR}
                        fill={isDarkCanvas ? '#a78bfa' : '#7c3aed'}
                        opacity={0.44}
                        stroke={isDarkCanvas ? '#ddd6fe' : '#6d28d9'}
                        strokeWidth={1.2 * invScale}
                        perfectDrawEnabled={false}
                      />
                    )}
                  </Group>
                );
              })}

            {/* 0d. 单站 Top 10 OD 期望飞线（点击任意站点即刻点亮） */}
            {focusStation && focusOdLinks.length > 0 && (() => {
              const pOrigin = getStationDisplayPoint(focusStation);
              const maxShare = Math.max(0.01, focusOdLinks[0]?.share || 0.01);
              return (
                <Group>
                  {focusOdLinks.map((od, idx) => {
                    const destSt = stationMap.get(od.stationId);
                    if (!destSt) return null;
                    const pDest = getStationDisplayPoint(destSt);
                    const arcPts = buildOdArcFlat(pOrigin, pDest);
                    const weightNorm = od.share / maxShare;
                    const strokeW = (1.8 + weightNorm * 4.2) * invScale;
                    const arcColor =
                      idx < 3
                        ? isDarkCanvas
                          ? '#f472b6'
                          : '#db2777'
                        : isDarkCanvas
                          ? '#38bdf8'
                          : '#2563eb';
                    const pctLabel = `${Math.round(od.share * 100)}%`;

                    return (
                      <React.Fragment key={`rid_od_${od.stationId}`}>
                        <KonvaLine
                          points={arcPts}
                          stroke={haloColor}
                          strokeWidth={strokeW + 2.2 * invScale}
                          lineCap="round"
                          lineJoin="round"
                          opacity={0.75}
                          perfectDrawEnabled={false}
                        />
                        <KonvaLine
                          points={arcPts}
                          stroke={arcColor}
                          strokeWidth={strokeW}
                          lineCap="round"
                          lineJoin="round"
                          opacity={0.92}
                          perfectDrawEnabled={false}
                        />
                        <Circle
                          x={pDest.x}
                          y={pDest.y}
                          radius={(4.2 + weightNorm * 3.8) * invScale}
                          fill={arcColor}
                          stroke="#ffffff"
                          strokeWidth={1.8 * invScale}
                          perfectDrawEnabled={false}
                        />
                        {idx < 6 && (
                          <Group x={pDest.x + 8 * invScale} y={pDest.y - 8 * invScale}>
                            <Rect
                              x={0}
                              y={0}
                              width={34 * invScale}
                              height={14 * invScale}
                              cornerRadius={7 * invScale}
                              fill={arcColor}
                              opacity={0.94}
                              perfectDrawEnabled={false}
                            />
                            <KonvaText
                              x={0}
                              y={2.2 * invScale}
                              width={34 * invScale}
                              align="center"
                              text={pctLabel}
                              fontSize={9 * invScale}
                              fontStyle="bold"
                              fill="#ffffff"
                              perfectDrawEnabled={false}
                            />
                          </Group>
                        )}
                      </React.Fragment>
                    );
                  })}
                  {/* 出发聚焦站双圈光环 */}
                  <Circle
                    x={pOrigin.x}
                    y={pOrigin.y}
                    radius={17 * invScale}
                    fill={isDarkCanvas ? 'rgba(244, 114, 182, 0.22)' : 'rgba(219, 39, 119, 0.16)'}
                    stroke={isDarkCanvas ? '#f472b6' : '#db2777'}
                    strokeWidth={2.8 * invScale}
                    perfectDrawEnabled={false}
                  />
                  <Circle
                    x={pOrigin.x}
                    y={pOrigin.y}
                    radius={6 * invScale}
                    fill={isDarkCanvas ? '#f472b6' : '#db2777'}
                    stroke="#ffffff"
                    strokeWidth={2 * invScale}
                    perfectDrawEnabled={false}
                  />
                </Group>
              );
            })()}
          </Group>
        );
      })()}

      {/* 1. 所有异站跨线联络线（仅专业模式可见） */}
      {proOps.trackConnections
        .filter((conn) => conn.kind === 'inter_station_link')
        .map((conn) => {
          const fromSt = stationMap.get(conn.fromStationId);
          const toSt = stationMap.get(conn.toStationId);
          if (!fromSt || !toSt) return null;
          const p1 = getStationDisplayPoint(fromSt);
          const p2 = getStationDisplayPoint(toSt);
          return (
            <KonvaLine
              key={`link_${conn.id}`}
              points={[p1.x, p1.y, p2.x, p2.y]}
              stroke={isDarkCanvas ? '#38bdf8' : '#0284c7'}
              strokeWidth={3 * invScale}
              dash={[7 * invScale, 5 * invScale]}
              lineCap="round"
              opacity={0.82}
              perfectDrawEnabled={false}
            />
          );
        })}

      {/* 2. 当前选中运行交路走廊高亮与停靠/越站节点（开启客流热力叠层时退让，避免遮挡断面热力） */}
      {!isRidershipActive && activePattern && activeValidation?.status === 'valid' && activeKinematics?.status === 'valid' && (
        <Group>
          {activePattern.routeSteps.map((step, idx) => {
            if (step.kind === 'section') {
              const sec = sectionMap.get(step.sectionId);
              if (!sec) return null;
              const forward = sec.startStationId === step.fromStationId;
              const pts = buildSectionFlatPoints(sec, forward);
              if (pts.length < 4) return null;
              return (
                <React.Fragment key={`pat_sec_${idx}`}>
                  <KonvaLine
                    points={pts}
                    stroke={isDarkCanvas ? '#07111f' : '#ffffff'}
                    strokeWidth={11 * invScale}
                    lineCap="round"
                    lineJoin="round"
                    opacity={0.86}
                    perfectDrawEnabled={false}
                  />
                  <KonvaLine
                    points={pts}
                    stroke={activePattern.color}
                    strokeWidth={6.5 * invScale}
                    lineCap="round"
                    lineJoin="round"
                    perfectDrawEnabled={false}
                  />
                </React.Fragment>
              );
            }

            const conn = connMap.get(step.connectionId);
            if (!conn || conn.kind === 'same_station_junction') return null;
            const fromSt = stationMap.get(step.fromStationId);
            const toSt = stationMap.get(step.toStationId);
            if (!fromSt || !toSt) return null;
            const p1 = getStationDisplayPoint(fromSt);
            const p2 = getStationDisplayPoint(toSt);
            return (
              <KonvaLine
                key={`pat_conn_${idx}`}
                points={[p1.x, p1.y, p2.x, p2.y]}
                stroke={activePattern.color}
                strokeWidth={5.5 * invScale}
                dash={[8 * invScale, 5 * invScale]}
                lineCap="round"
                perfectDrawEnabled={false}
              />
            );
          })}

          {(() => {
            const byStation = new Map<
              string,
              { hasStop: boolean; hasPass: boolean; isEndpoint: boolean; hasJunction: boolean }
            >();
            activeKinematics.visits.forEach((v, idx) => {
              const prev = byStation.get(v.stationId) || {
                hasStop: false,
                hasPass: false,
                isEndpoint: false,
                hasJunction: false
              };
              if (idx === 0 || idx === activeKinematics.visits.length - 1) {
                prev.isEndpoint = true;
                prev.hasStop = true;
              } else if (v.isStop) {
                prev.hasStop = true;
              } else {
                prev.hasPass = true;
              }
              if (v.switchedToLineId) prev.hasJunction = true;
              byStation.set(v.stationId, prev);
            });

            return Array.from(byStation.entries()).map(([sid, role]) => {
              const st = stationMap.get(sid);
              if (!st) return null;
              const pt = getStationDisplayPoint(st);

              if (role.isEndpoint) {
                return (
                  <Group key={`visit_node_${sid}`} x={pt.x} y={pt.y}>
                    <Circle
                      radius={10.5 * invScale}
                      fill={isDarkCanvas ? '#0f172a' : '#ffffff'}
                      stroke={activePattern.color}
                      strokeWidth={3.6 * invScale}
                      perfectDrawEnabled={false}
                    />
                    <Circle
                      radius={4.2 * invScale}
                      fill={activePattern.color}
                      perfectDrawEnabled={false}
                    />
                  </Group>
                );
              }

              if (role.hasStop) {
                return (
                  <Group key={`visit_node_${sid}`} x={pt.x} y={pt.y}>
                    <Circle
                      radius={8 * invScale}
                      fill={isDarkCanvas ? '#0f172a' : '#ffffff'}
                      stroke={activePattern.color}
                      strokeWidth={3.2 * invScale}
                      perfectDrawEnabled={false}
                    />
                    {role.hasJunction ? (
                      <Circle
                        radius={12 * invScale}
                        stroke="#f59e0b"
                        strokeWidth={2 * invScale}
                        dash={[4 * invScale, 3 * invScale]}
                        perfectDrawEnabled={false}
                      />
                    ) : null}
                  </Group>
                );
              }

              return (
                <Group key={`visit_node_${sid}`} x={pt.x} y={pt.y}>
                  <Circle
                    radius={5.2 * invScale}
                    fill={activePattern.color}
                    stroke={isDarkCanvas ? '#0f172a' : '#ffffff'}
                    strokeWidth={1.8 * invScale}
                    opacity={0.92}
                    perfectDrawEnabled={false}
                  />
                </Group>
              );
            });
          })()}
        </Group>
      )}

      {/* 3. 点选区间检视高亮 */}
      {selectedSection && (() => {
        const pts = buildSectionFlatPoints(selectedSection, true);
        if (pts.length < 4) return null;
        return (
          <KonvaLine
            points={pts}
            stroke="#f59e0b"
            strokeWidth={9 * invScale}
            dash={[8 * invScale, 5 * invScale]}
            lineCap="round"
            lineJoin="round"
            perfectDrawEnabled={false}
          />
        );
      })()}

      {/* 4. 点选车站检视光环 */}
      {selectedStation && (() => {
        const pt = getStationDisplayPoint(selectedStation);
        return (
          <Circle
            x={pt.x}
            y={pt.y}
            radius={14 * invScale}
            fill="rgba(245, 158, 11, 0.16)"
            stroke="#f59e0b"
            strokeWidth={2.6 * invScale}
            perfectDrawEnabled={false}
          />
        );
      })()}

      {/* 5. 两点标尺校准锚点 */}
      {rulerPoints.length >= 1 && (() => {
        const p1 = getStationDisplayPoint(rulerPoints[0]);
        const p2 = rulerPoints[1] ? getStationDisplayPoint(rulerPoints[1]) : null;
        return (
          <Group>
            {p2 && (
              <KonvaLine
                points={[p1.x, p1.y, p2.x, p2.y]}
                stroke="#2563eb"
                strokeWidth={2.8 * invScale}
                dash={[6 * invScale, 4 * invScale]}
                perfectDrawEnabled={false}
              />
            )}
            {rulerPoints.map((st, idx) => {
              const p = getStationDisplayPoint(st);
              return (
                <Group key={`ruler_pt_${st.id}_${idx}`} x={p.x} y={p.y}>
                  <Circle
                    radius={12 * invScale}
                    fill="#2563eb"
                    stroke="#ffffff"
                    strokeWidth={2.5 * invScale}
                    perfectDrawEnabled={false}
                  />
                  <Rect
                    x={-28 * invScale}
                    y={-28 * invScale}
                    width={56 * invScale}
                    height={16 * invScale}
                    cornerRadius={8 * invScale}
                    fill="#1d4ed8"
                    perfectDrawEnabled={false}
                  />
                  <KonvaText
                    x={-28 * invScale}
                    y={-25 * invScale}
                    width={56 * invScale}
                    align="center"
                    text={isEn ? `Ruler ${idx === 0 ? 'A' : 'B'}` : `标尺点 ${idx === 0 ? 'A' : 'B'}`}
                    fontSize={10 * invScale}
                    fontStyle="bold"
                    fill="#ffffff"
                    perfectDrawEnabled={false}
                  />
                </Group>
              );
            })}
          </Group>
        );
      })()}

      {/* 6. Phase 2 实时列车动态仿真回放层（三级缩放自适应 LOD：远景灵动微光珠、中景仅显快车/待避签、近景完整车次签） */}
      {liveTrains.length > 0 && (
        <Group>
          {liveTrains.map((tr) => {
            const fromSt = stationMap.get(tr.fromStationId);
            const toSt = stationMap.get(tr.toStationId);
            if (!fromSt) return null;

            let pts: Array<{ x: number; y: number }>;
            if (tr.status !== 'running') {
              const pFrom = getStationDisplayPoint(fromSt);
              const pTo = toSt ? getStationDisplayPoint(toSt) : { x: pFrom.x + 1, y: pFrom.y };
              pts = [pFrom, pTo];
            } else if (tr.sectionId) {
              const sec = sectionMap.get(tr.sectionId);
              if (sec) {
                const forward = sec.startStationId === tr.fromStationId;
                pts = buildSectionOrderedPoints(sec, forward);
              } else {
                pts = toSt
                  ? [getStationDisplayPoint(fromSt), getStationDisplayPoint(toSt)]
                  : [getStationDisplayPoint(fromSt)];
              }
            } else {
              pts = toSt
                ? [getStationDisplayPoint(fromSt), getStationDisplayPoint(toSt)]
                : [getStationDisplayPoint(fromSt)];
            }

            const interp = interpolateAlongPts(pts, tr.status === 'running' ? tr.progress : 0);
            const isOverview = effectiveZoomRatio < 0.52;
            const isMidZoom = effectiveZoomRatio >= 0.52 && effectiveZoomRatio < 0.86;
            const isSpecialBadge = tr.status === 'yielding' || tr.badgeCode !== '普通';
            const showBadgePill = !isOverview && (!isMidZoom || isSpecialBadge);

            const dotScreenRadius = isOverview
              ? Math.max(2.6, 4.4 * Math.sqrt(Math.max(0.18, effectiveZoomRatio) / 0.52))
              : isMidZoom
                ? 4.8
                : 5.8;
            const lateralScreenPx =
              tr.status === 'yielding'
                ? isOverview
                  ? 5.2
                  : 8.6
                : isOverview
                  ? 1.8
                  : 3.2;

            const lateralOffset = lateralScreenPx * worldPerPx;
            const cx = interp.x + interp.nx * lateralOffset;
            const cy = interp.y + interp.ny * lateralOffset;
            const dotR = dotScreenRadius * worldPerPx;
            const strokeW = (isOverview ? 1.15 : 1.9) * worldPerPx;
            const pillScale = (isMidZoom ? 0.84 : 0.96) * worldPerPx;

            return (
              <Group key={tr.trainId} x={cx} y={cy}>
                {tr.status === 'yielding' && (
                  <Circle
                    radius={dotR * 1.65}
                    fill="rgba(16, 185, 129, 0.24)"
                    stroke="#10b981"
                    strokeWidth={1.3 * worldPerPx}
                    perfectDrawEnabled={false}
                  />
                )}
                <Circle
                  radius={dotR}
                  fill={tr.color}
                  stroke="#ffffff"
                  strokeWidth={strokeW}
                  perfectDrawEnabled={false}
                />
                {showBadgePill && (
                  <>
                    <Rect
                      x={-16 * pillScale}
                      y={-(dotScreenRadius + 13.5) * pillScale}
                      width={32 * pillScale}
                      height={11.5 * pillScale}
                      cornerRadius={5.75 * pillScale}
                      fill={tr.status === 'yielding' ? '#059669' : tr.color}
                      opacity={0.93}
                      perfectDrawEnabled={false}
                    />
                    <KonvaText
                      x={-16 * pillScale}
                      y={-(dotScreenRadius + 11.7) * pillScale}
                      width={32 * pillScale}
                      align="center"
                      text={
                        tr.status === 'yielding'
                          ? isEn
                            ? 'HOLD'
                            : '待避'
                          : localizeTrainBadgeCode(tr.badgeCode, language)
                      }
                      fontSize={8 * pillScale}
                      fontStyle="bold"
                      fill="#ffffff"
                      perfectDrawEnabled={false}
                    />
                  </>
                )}
              </Group>
            );
          })}
        </Group>
      )}
    </Layer>
  );
};

export default ProCanvasOverlay;
