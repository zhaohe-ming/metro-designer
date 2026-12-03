// 专业运营 Phase 2：高清客流热力图 / A/B 对比图矢量 SVG 与 PNG 海报导出（含轻城市底图、图例与 KPI 统计角标）。

import { isJunctionStation, MapSettings } from '../types';
import { MapGraph } from '../lib/graphOps';
import {
  getDemandZoneKindLabel,
  getRidershipOverlayLabel,
  getRidershipScenarioLabel,
  ProLanguage
} from './i18n';
import {
  getDemandZoneColor,
  getDiffColor,
  getLoadFactorColor,
  NetworkRidershipResult,
  RidershipDiffResult
} from './ridership';
import { ProRidershipOverlayMode } from './types';

export interface BuildRidershipSvgParams {
  graph: MapGraph;
  mapSettings: MapSettings;
  title: string;
  result: NetworkRidershipResult;
  overlayMode: ProRidershipOverlayMode;
  diffResult?: RidershipDiffResult | null;
  focusStationId?: string | null;
  language?: ProLanguage;
  width?: number;
  height?: number;
}

const escXml = (s: string) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

function fmtTrips(count: number, isEn: boolean): string {
  if (isEn) {
    if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(2)}M`;
    if (count >= 10_000) return `${(count / 1_000).toFixed(1)}k`;
    return count.toLocaleString();
  }
  if (count >= 100_000_000) return `${(count / 100_000_000).toFixed(2)}亿`;
  if (count >= 10_000) return `${(count / 10_000).toFixed(1)}万`;
  return count.toLocaleString();
}

function offsetPoints(pts: Array<{ x: number; y: number }>, offset: number): Array<{ x: number; y: number }> {
  const n = pts.length;
  if (n < 2) return pts;
  const out: Array<{ x: number; y: number }> = [];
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
      const bl = Math.hypot(bx, by);
      if (bl < 1e-3) {
        nx = n1x;
        ny = n1y;
      } else {
        const ux = bx / bl;
        const uy = by / bl;
        const dot = Math.max(0.55, ux * n1x + uy * n1y);
        const s = Math.min(1.75, 1 / dot);
        nx = ux * s;
        ny = uy * s;
      }
    }
    out.push({ x: pts[i].x + nx * offset, y: pts[i].y + ny * offset });
  }
  return out;
}

const ptsToPolyline = (pts: Array<{ x: number; y: number }>) =>
  pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

export function buildRidershipReportSvg(params: BuildRidershipSvgParams): string {
  const {
    graph,
    mapSettings,
    title,
    result,
    overlayMode,
    diffResult = null,
    focusStationId = null,
    language = 'zh-CN',
    width = 2400,
    height = 1500
  } = params;

  const isEn = language === 'en-US';
  const isDark = mapSettings.canvasTheme === 'dark';
  const effectiveMode: ProRidershipOverlayMode =
    overlayMode === 'off' ? 'load_factor' : overlayMode === 'ab_diff' && !diffResult ? 'load_factor' : overlayMode;

  const realStations = graph.stations.filter((s) => !isJunctionStation(s));
  const stationMap = new Map(graph.stations.map((s) => [s.id, s]));
  const sectionMap = new Map(graph.sections.map((s) => [s.id, s]));

  // 计算网络外接框并自适应等比缩放
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const includePt = (p: { x: number; y: number }) => {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  };
  graph.stations.forEach(includePt);
  graph.sections.forEach((sec) => (sec.waypoints || []).forEach(includePt));
  (result.config.demandZones || []).forEach((z) => {
    includePt({ x: z.x - z.radius, y: z.y - z.radius });
    includePt({ x: z.x + z.radius, y: z.y + z.radius });
  });
  if (!Number.isFinite(minX)) {
    minX = -400;
    maxX = 400;
    minY = -250;
    maxY = 250;
  }

  const padLeft = 110;
  const padRight = 110;
  const padTop = 165;
  const padBottom = 135;
  const spanX = Math.max(120, maxX - minX);
  const spanY = Math.max(120, maxY - minY);
  const scale = Math.min((width - padLeft - padRight) / spanX, (height - padTop - padBottom) / spanY);
  const cxWorld = (minX + maxX) / 2;
  const cyWorld = (minY + maxY) / 2;
  const cxView = padLeft + (width - padLeft - padRight) / 2;
  const cyView = padTop + (height - padTop - padBottom) / 2;
  const toView = (p: { x: number; y: number }) => ({
    x: (p.x - cxWorld) * scale + cxView,
    y: (p.y - cyWorld) * scale + cyView
  });

  const bg = isDark ? '#0b1627' : '#f6f8fb';
  const cardBg = isDark ? 'rgba(15, 23, 42, 0.90)' : 'rgba(255, 255, 255, 0.92)';
  const cardBorder = isDark ? '#1e3a5f' : '#d8e2ee';
  const textMain = isDark ? '#f1f5f9' : '#0f172a';
  const textMuted = isDark ? '#94a3b8' : '#475569';
  const haloColor = isDark ? '#07111f' : '#ffffff';
  const denseFactor = realStations.length > 500 ? 0.62 : realStations.length > 160 ? 0.8 : 1.0;

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="HarmonyOS Sans SC, Microsoft YaHei, PingFang SC, Inter, system-ui, sans-serif">`
  );
  parts.push(`<rect width="${width}" height="${height}" fill="${bg}"/>`);

  // 1. 轻城市底图背景
  const lc = mapSettings.baseMap.mode === 'light-city' ? mapSettings.baseMap.lightCity : null;
  if (lc && Array.isArray(lc.features) && lc.features.length > 0) {
    parts.push(`<g opacity="${lc.opacity ?? 1}">`);
    lc.features
      .filter((f) => f.type === 'waterArea' && lc.layerVisibility?.water !== false)
      .forEach((f) => {
        if (f.type !== 'waterArea' || f.points.length < 3) return;
        parts.push(
          `<polygon points="${ptsToPolyline(f.points.map(toView))}" fill="${isDark ? '#0f2942' : '#cbe2f4'}" stroke="${isDark ? '#1e3a5f' : '#b2d2ea'}" stroke-width="1.5"/>`
        );
      });
    lc.features
      .filter((f) => f.type === 'river' && lc.layerVisibility?.water !== false)
      .forEach((f) => {
        if (f.type !== 'river' || f.points.length < 2) return;
        parts.push(
          `<polyline points="${ptsToPolyline(f.points.map(toView))}" fill="none" stroke="${isDark ? '#0f2942' : '#cbe2f4'}" stroke-width="${Math.max(1.5, f.width * scale).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`
        );
      });
    lc.features
      .filter((f) => f.type === 'zone' && f.kind === 'island' && lc.layerVisibility?.zones !== false)
      .forEach((f) => {
        if (f.type !== 'zone' || f.points.length < 3) return;
        parts.push(
          `<polygon points="${ptsToPolyline(f.points.map(toView))}" fill="${bg}" stroke="${isDark ? '#1e3a5f' : '#b2d2ea'}" stroke-width="1.2"/>`
        );
      });
    lc.features
      .filter((f) => f.type === 'zone' && f.kind !== 'island' && lc.layerVisibility?.zones !== false)
      .forEach((f) => {
        if (f.type !== 'zone' || f.points.length < 3) return;
        const fill = f.kind === 'park' ? (isDark ? '#132620' : '#dfece3') : isDark ? '#141e30' : '#eceff4';
        parts.push(`<polygon points="${ptsToPolyline(f.points.map(toView))}" fill="${fill}"/>`);
      });
    lc.features
      .filter((f) => f.type === 'road' && lc.layerVisibility?.roads !== false)
      .forEach((f) => {
        if (f.type !== 'road' || f.points.length < 2) return;
        const sw = Math.max(0.8, (f.kind === 'express' ? 4.5 : f.kind === 'street' ? 1.4 : 2.6) * scale);
        parts.push(
          `<polyline points="${ptsToPolyline(f.points.map(toView))}" fill="none" stroke="${isDark ? '#1f324d' : '#ffffff'}" stroke-width="${sw.toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" opacity="0.72"/>`
        );
      });
    parts.push('</g>');
  }

  // 2. 区域人口 / 就业热力画笔分区
  const demandZones = result.config.demandZones || [];
  if (demandZones.length > 0) {
    parts.push('<g>');
    demandZones.forEach((z) => {
      const p = toView(z);
      const r = Math.max(16, z.radius * scale);
      const col = getDemandZoneColor(z.kind, isDark);
      parts.push(
        `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r.toFixed(1)}" fill="${col}" fill-opacity="0.14" stroke="${col}" stroke-width="2" stroke-dasharray="7 5" stroke-opacity="0.78"/>`
      );
      parts.push(
        `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${(r * 0.45).toFixed(1)}" fill="${col}" fill-opacity="0.16"/>`
      );
      parts.push(
        `<text x="${p.x.toFixed(1)}" y="${(p.y + 4).toFixed(1)}" text-anchor="middle" font-size="14" font-weight="700" fill="${col}">${escXml(z.name)} · ${z.strength.toFixed(1)}×</text>`
      );
    });
    parts.push('</g>');
  }

  // 3. 底网淡化骨架
  parts.push('<g opacity="0.34">');
  graph.sections.forEach((sec) => {
    const a = stationMap.get(sec.startStationId);
    const b = stationMap.get(sec.endStationId);
    if (!a || !b) return;
    const pts = [a, ...(sec.waypoints || []), b].map(toView);
    parts.push(
      `<polyline points="${ptsToPolyline(pts)}" fill="none" stroke="${isDark ? '#475569' : '#94a3b8'}" stroke-width="${(2.6 * denseFactor).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`
    );
  });
  parts.push('</g>');

  // 4. 核心客流叠层（满载率双侧热力 / 流量带 / 车站气泡 / A/B 对比）
  const peakVol = Math.max(1, result.summary.peakSectionVolume);
  if (effectiveMode === 'load_factor' || effectiveMode === 'flow_band') {
    parts.push('<g>');
    result.sectionFlows.forEach((stat) => {
      const sec = sectionMap.get(stat.sectionId);
      if (!sec) return;
      const a = stationMap.get(sec.startStationId);
      const b = stationMap.get(sec.endStationId);
      if (!a || !b) return;
      const pts = [a, ...(sec.waypoints || []), b].map(toView);
      const normF = Math.sqrt(Math.max(0, stat.forwardVolume) / peakVol);
      const normR = Math.sqrt(Math.max(0, stat.reverseVolume) / peakVol);
      const wF = (effectiveMode === 'flow_band' ? 2.2 + normF * 13.5 : 2.8 + normF * 8.6) * denseFactor;
      const wR = (effectiveMode === 'flow_band' ? 2.2 + normR * 13.5 : 2.8 + normR * 8.6) * denseFactor;
      const gap = 1.6 * denseFactor;
      const fwdPts = offsetPoints(pts, gap + wF * 0.5);
      const revPts = offsetPoints(pts, -(gap + wR * 0.5));
      const cF = effectiveMode === 'load_factor' ? getLoadFactorColor(stat.forwardLoadFactor, isDark) : stat.lineColor;
      const cR = effectiveMode === 'load_factor' ? getLoadFactorColor(stat.reverseLoadFactor, isDark) : stat.lineColor;

      if (stat.forwardVolume > 0) {
        parts.push(
          `<polyline points="${ptsToPolyline(fwdPts)}" fill="none" stroke="${haloColor}" stroke-width="${(wF + 2.4).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" opacity="0.82"/>`
        );
        parts.push(
          `<polyline points="${ptsToPolyline(fwdPts)}" fill="none" stroke="${cF}" stroke-width="${wF.toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" opacity="0.94"/>`
        );
      }
      if (stat.reverseVolume > 0) {
        parts.push(
          `<polyline points="${ptsToPolyline(revPts)}" fill="none" stroke="${haloColor}" stroke-width="${(wR + 2.4).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" opacity="0.82"/>`
        );
        parts.push(
          `<polyline points="${ptsToPolyline(revPts)}" fill="none" stroke="${cR}" stroke-width="${wR.toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" opacity="0.94"/>`
        );
      }
    });
    parts.push('</g>');
  } else if (effectiveMode === 'ab_diff' && diffResult) {
    parts.push('<g>');
    diffResult.sectionDiffs.forEach((d) => {
      const sec = sectionMap.get(d.sectionId);
      if (!sec) return;
      const a = stationMap.get(sec.startStationId);
      const b = stationMap.get(sec.endStationId);
      if (!a || !b) return;
      const pts = [a, ...(sec.waypoints || []), b].map(toView);
      const col = getDiffColor(d.deltaLoadFactor, d.isNewSection, isDark);
      const mag = d.isNewSection ? 0.75 : Math.min(1, Math.abs(d.deltaLoadFactor) / 0.35);
      const sw = (3.0 + mag * 7.8) * denseFactor;
      parts.push(
        `<polyline points="${ptsToPolyline(pts)}" fill="none" stroke="${haloColor}" stroke-width="${(sw + 3.0).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/>`
      );
      parts.push(
        `<polyline points="${ptsToPolyline(pts)}" fill="none" stroke="${col}" stroke-width="${sw.toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" opacity="0.95"/>`
      );
    });
    parts.push('</g>');
  } else if (effectiveMode === 'station_bubble') {
    const maxFlow = Math.max(1, ...result.stationFlows.map((s) => s.totalFlow));
    parts.push('<g>');
    [...result.stationFlows]
      .sort((a, b) => b.totalFlow - a.totalFlow)
      .forEach((st) => {
        const sObj = stationMap.get(st.stationId);
        if (!sObj || st.totalFlow <= 0) return;
        const p = toView(sObj);
        const norm = Math.sqrt(st.totalFlow / maxFlow);
        const r = (5 + norm * 24) * denseFactor;
        const col = norm >= 0.72 ? '#e11d48' : norm >= 0.45 ? '#ea580c' : '#0284c7';
        parts.push(
          `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r.toFixed(1)}" fill="${col}" fill-opacity="0.26" stroke="${col}" stroke-width="1.8"/>`
        );
        if (st.transfers > 0) {
          const ir = r * Math.sqrt(Math.min(0.92, st.transfers / st.totalFlow));
          if (ir >= 2.2) {
            parts.push(
              `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${ir.toFixed(1)}" fill="#7c3aed" fill-opacity="0.44" stroke="#6d28d9" stroke-width="1.2"/>`
            );
          }
        }
      });
    parts.push('</g>');
  }

  // 5. 站点圆点与重点大客流站名称（防重叠）
  parts.push('<g>');
  realStations.forEach((st) => {
    const p = toView(st);
    const stat = result.stationFlowMap[st.id];
    const r = (stat?.isTransfer ? 3.8 : 2.1) * denseFactor;
    parts.push(
      `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r.toFixed(1)}" fill="${isDark ? '#0f172a' : '#ffffff'}" stroke="${isDark ? '#cbd5e1' : '#1e293b'}" stroke-width="1.2"/>`
    );
  });

  const placedLabels: Array<{ x: number; y: number }> = [];
  [...result.stationFlows]
    .sort((a, b) => b.totalFlow - a.totalFlow)
    .slice(0, 48)
    .forEach((st) => {
      const sObj = stationMap.get(st.stationId);
      if (!sObj) return;
      const p = toView(sObj);
      if (placedLabels.some((q) => Math.abs(q.x - p.x) < 110 && Math.abs(q.y - p.y) < 26)) return;
      placedLabels.push(p);
      parts.push(
        `<text x="${(p.x + 8).toFixed(1)}" y="${(p.y + 4).toFixed(1)}" font-size="14" font-weight="700" stroke="${haloColor}" stroke-width="4" paint-order="stroke" fill="${textMain}">${escXml(st.stationName)}</text>`
      );
    });
  parts.push('</g>');

  // 6. 单站 OD 飞线（若当前已聚焦某车站）
  if (focusStationId && stationMap.has(focusStationId)) {
    const originSt = stationMap.get(focusStationId)!;
    const p1 = toView(originSt);
    const ods = result.getStationTopOds(focusStationId, 10);
    const maxShare = Math.max(0.01, ods[0]?.share || 0.01);
    parts.push('<g>');
    ods.forEach((od, idx) => {
      const destSt = stationMap.get(od.stationId);
      if (!destSt) return;
      const p2 = toView(destSt);
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const dist = Math.hypot(dx, dy) || 1;
      const bulge = Math.min(dist * 0.22, 220);
      const cx = (p1.x + p2.x) * 0.5 + (-dy / dist) * bulge;
      const cy = (p1.y + p2.y) * 0.5 + (dx / dist) * bulge;
      const sw = 2.4 + (od.share / maxShare) * 5.2;
      const col = idx < 3 ? '#db2777' : '#2563eb';
      parts.push(
        `<path d="M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}" fill="none" stroke="${haloColor}" stroke-width="${(sw + 2.8).toFixed(1)}" stroke-linecap="round" opacity="0.78"/>`
      );
      parts.push(
        `<path d="M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}" fill="none" stroke="${col}" stroke-width="${sw.toFixed(1)}" stroke-linecap="round" opacity="0.94"/>`
      );
      parts.push(`<circle cx="${p2.x.toFixed(1)}" cy="${p2.y.toFixed(1)}" r="6" fill="${col}" stroke="#ffffff" stroke-width="2"/>`);
    });
    parts.push(`<circle cx="${p1.x.toFixed(1)}" cy="${p1.y.toFixed(1)}" r="15" fill="#db2777" fill-opacity="0.22" stroke="#db2777" stroke-width="3"/>`);
    parts.push('</g>');
  }

  // 7. 顶部标题角标（左上）
  const scenarioText = getRidershipScenarioLabel(result.config.scenario, language);
  const modeText = getRidershipOverlayLabel(effectiveMode, language);
  const subLine =
    effectiveMode === 'ab_diff' && diffResult
      ? isEn
        ? `A/B Diff vs "${diffResult.baseline.label}" · ${scenarioText}`
        : `方案 A/B 对比（基准：${diffResult.baseline.label}）· ${scenarioText}`
      : isEn
        ? `${scenarioText} · ${modeText} · ${graph.lines.length} Lines · ${realStations.length} Stations`
        : `${scenarioText} · ${modeText} · ${graph.lines.length} 条线路 · ${realStations.length} 座车站`;

  parts.push(
    `<g transform="translate(36, 28)">
      <rect x="0" y="0" width="660" height="96" rx="16" fill="${cardBg}" stroke="${cardBorder}" stroke-width="1.5"/>
      <text x="24" y="42" font-size="28" font-weight="800" fill="${textMain}">${escXml(title || (isEn ? 'Transit Ridership Forecast' : '轨道交通客流预测图'))}</text>
      <text x="24" y="74" font-size="16" font-weight="600" fill="${textMuted}">${escXml(subLine)}</text>
    </g>`
  );

  // 8. 右上 KPI 统计角标卡片
  const kpiItems: Array<{ label: string; val: string; color?: string }> =
    effectiveMode === 'ab_diff' && diffResult
      ? [
          {
            label: isEn ? 'Daily Trips Δ' : '日均客流变化',
            val: `${diffResult.deltaDailyTrips >= 0 ? '+' : ''}${fmtTrips(Math.abs(diffResult.deltaDailyTrips), isEn)} (${diffResult.deltaDailyPct >= 0 ? '+' : ''}${Math.round(diffResult.deltaDailyPct * 100)}%)`,
            color: diffResult.deltaDailyTrips >= 0 ? '#10b981' : '#ea580c'
          },
          {
            label: isEn ? 'Max Load Δ' : '最高满载率变化',
            val: `${diffResult.deltaMaxLoadFactor > 0 ? '+' : ''}${Math.round(diffResult.deltaMaxLoadFactor * 100)}%`,
            color: diffResult.deltaMaxLoadFactor <= 0 ? '#10b981' : '#e11d48'
          },
          {
            label: isEn ? 'Overloaded Δ' : '超载区间数',
            val: `${diffResult.baseline.summary.overloadedSectionCount} → ${result.summary.overloadedSectionCount}`,
            color: diffResult.deltaOverloadedSections <= 0 ? '#10b981' : '#e11d48'
          },
          {
            label: isEn ? 'New Sections' : '新增区间',
            val: `${diffResult.newSectionCount}`,
            color: '#7c3aed'
          }
        ]
      : [
          {
            label: isEn ? 'Est. Daily' : '估算日均客流',
            val: fmtTrips(result.summary.estimatedDailyTrips, isEn)
          },
          {
            label: isEn ? 'Peak Hour' : '高峰小时客流',
            val: fmtTrips(result.summary.peakHourTrips, isEn)
          },
          {
            label: isEn ? 'Intensity' : '客运强度',
            val: isEn
              ? `${(result.summary.dailyIntensityPerKm * 10).toFixed(1)}k/km`
              : `${result.summary.dailyIntensityPerKm.toFixed(2)}万/km`
          },
          {
            label: isEn ? 'Max Load' : '最高断面满载率',
            val: `${Math.round(result.summary.maxLoadFactor * 100)}%`,
            color: getLoadFactorColor(result.summary.maxLoadFactor, isDark)
          }
        ];

  parts.push(`<g transform="translate(${width - 796}, 28)">`);
  parts.push(`<rect x="0" y="0" width="760" height="96" rx="16" fill="${cardBg}" stroke="${cardBorder}" stroke-width="1.5"/>`);
  kpiItems.forEach((k, idx) => {
    const x = 24 + idx * 184;
    parts.push(`<text x="${x}" y="34" font-size="14" font-weight="600" fill="${textMuted}">${escXml(k.label)}</text>`);
    parts.push(`<text x="${x}" y="70" font-size="24" font-weight="800" fill="${k.color || textMain}">${escXml(k.val)}</text>`);
  });
  parts.push('</g>');

  // 9. 左下图例条
  const swatches: Array<{ color: string; label: string }> =
    effectiveMode === 'ab_diff'
      ? [
          { color: '#047857', label: isEn ? 'Relieved ≤-15%' : '明显减压 ≤-15%' },
          { color: '#10b981', label: isEn ? 'Relieved -4~-15%' : '轻度减压' },
          { color: '#94a3b8', label: isEn ? 'Stable ±4%' : '基本持平' },
          { color: '#ea580c', label: isEn ? 'Increased +4~+15%' : '轻度增压' },
          { color: '#be123c', label: isEn ? 'Increased ≥+15%' : '明显增压' },
          { color: '#7c3aed', label: isEn ? 'New Section' : '新增线路区间' }
        ]
      : effectiveMode === 'station_bubble'
        ? [
            { color: '#0284c7', label: isEn ? 'Normal Station' : '常规客流站' },
            { color: '#ea580c', label: isEn ? 'Busy Station' : '大客流站' },
            { color: '#e11d48', label: isEn ? 'Super Hub' : '超大客流核心站' },
            { color: '#7c3aed', label: isEn ? 'Inner Ring: Transfers' : '内环：换乘客流' }
          ]
        : [
            { color: '#0ea5e9', label: '<30%' },
            { color: '#10b981', label: '30–60%' },
            { color: '#ca8a04', label: '60–85%' },
            { color: '#ea580c', label: '85–100%' },
            { color: '#e11d48', label: '100–115%' },
            { color: '#be123c', label: '>115%' }
          ];

  if (demandZones.length > 0) {
    swatches.push({
      color: getDemandZoneColor('residential', isDark),
      label: getDemandZoneKindLabel('residential', language)
    });
    swatches.push({
      color: getDemandZoneColor('employment', isDark),
      label: getDemandZoneKindLabel('employment', language)
    });
  }

  const legendW = Math.min(width - 420, 44 + swatches.length * 165);
  parts.push(`<g transform="translate(36, ${height - 86})">`);
  parts.push(`<rect x="0" y="0" width="${legendW}" height="54" rx="27" fill="${cardBg}" stroke="${cardBorder}" stroke-width="1.5"/>`);
  swatches.forEach((sw, idx) => {
    const sx = 24 + idx * 160;
    if (sx + 130 > legendW) return;
    parts.push(`<rect x="${sx}" y="19" width="16" height="16" rx="4" fill="${sw.color}"/>`);
    parts.push(`<text x="${sx + 24}" y="32" font-size="14" font-weight="600" fill="${textMain}">${escXml(sw.label)}</text>`);
  });
  parts.push('</g>');

  // 10. 右下角标
  parts.push(
    `<text x="${width - 36}" y="${height - 46}" text-anchor="end" font-size="15" font-weight="600" fill="${textMuted}">TransitCanvas · ${isEn ? 'Pro Ops Ridership Forecast' : '专业运营客流预测'}</text>`
  );

  parts.push('</svg>');
  return parts.join('\n');
}
