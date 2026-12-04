// 后端专用：专业运营旁路数据（map_pro_ops）轻量防御性归一化。
// 与普通地图视觉配置（server/lib/mapSettings.js）完全物理隔离。

const DEFAULT_SCALE_CONFIG = {
  metersPerUnit: 25,
  useGeoDistanceWhenAvailable: true
};

const VALID_STOCKS = ['4B', '6B', '6A', '8A', '4D', '8D', 'custom'];
const VALID_CATEGORIES = ['local', 'express', 'rapid', 'nonstop', 'short_turn', 'through'];
const VALID_STATION_ROLES = ['auto', 'cbd', 'residential', 'hub', 'commercial', 'suburban'];

// 与 src/pro-ops/types.ts STATION_TYPE_TEMPLATES 同步：站型 → 模板折返方式
const STATION_TYPE_TURNBACK = {
  island_1p2t: 'none',
  side_2p4t: 'none',
  island_2p4t: 'none',
  through_track: 'none',
  terminal_front: 'front',
  terminal_rear: 'rear'
};
const DEFAULT_STATION_TYPE = 'island_1p2t';
const LEGACY_PASSING_STATION_TYPE = 'side_2p4t';
const isStationType = (val) => typeof val === 'string' && Object.prototype.hasOwnProperty.call(STATION_TYPE_TURNBACK, val);
const isTurnbackMode = (val) => val === 'none' || val === 'front' || val === 'rear';

function clampNum(val, fallback, min, max) {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.max(min, Math.min(max, n));
}

function cleanStr(val, maxLen = 96) {
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

// 与 src/pro-ops/types.ts deriveSegmentsFromRouteSteps 同步：旧版跨线直通交路按跨线连接处切成多段
function deriveSegmentsFromRouteSteps(code, category, steps) {
  if (steps.length === 0 || !steps.some((s) => s.kind === 'connection')) return null;
  if (steps[0].kind === 'connection' || steps[steps.length - 1].kind === 'connection') return null;
  const segments = [];
  const allStopFlags = [];
  const nextSteps = [];
  let cur = null;
  let pendingVia;
  let pendingStartStop;
  for (let idx = 0; idx < steps.length; idx += 1) {
    const step = steps[idx];
    if (step.kind === 'connection') {
      if (!cur) return null;
      segments.push(cur);
      cur = null;
      pendingVia = step.connectionId;
      pendingStartStop = step.fromStationId !== step.toStationId && step.stopAtEnd ? step.toStationId : undefined;
      nextSteps.push({ ...step, segmentIndex: segments.length });
      continue;
    }
    if (cur && cur.lineId !== step.lineId) return null;
    if (!cur) {
      cur = {
        lineId: step.lineId,
        fromStationId: step.fromStationId,
        toStationId: step.toStationId,
        ...(step.fromStationNameHint ? { fromStationNameHint: step.fromStationNameHint } : {}),
        code,
        category,
        stopMode: 'list',
        stopStationIds: pendingStartStop ? [pendingStartStop] : [],
        ...(pendingVia ? { viaConnectionId: pendingVia } : {})
      };
      allStopFlags.push([]);
      pendingVia = undefined;
      pendingStartStop = undefined;
    }
    cur.toStationId = step.toStationId;
    if (step.toStationNameHint) cur.toStationNameHint = step.toStationNameHint;
    const stops = step.stopAtEnd || idx === steps.length - 1;
    allStopFlags[allStopFlags.length - 1].push(stops);
    if (stops && !cur.stopStationIds.includes(step.toStationId)) cur.stopStationIds.push(step.toStationId);
    nextSteps.push({ ...step, segmentIndex: segments.length });
  }
  if (cur) segments.push(cur);
  if (segments.length < 2 || allStopFlags.some((flags) => flags.length === 0)) return null;
  segments.forEach((seg, k) => {
    if (allStopFlags[k].every(Boolean)) {
      seg.stopMode = 'all';
      seg.stopStationIds = [];
    }
  });
  return { segments, routeSteps: nextSteps };
}

function normalizeProOpsDocument(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      schemaVersion: 1,
      scaleConfig: { ...DEFAULT_SCALE_CONFIG },
      lineSpecs: {},
      stationProfiles: {},
      sectionOverrides: {},
      trackConnections: [],
      servicePatterns: []
    };
  }

  const rawScale = raw.scaleConfig && typeof raw.scaleConfig === 'object' ? raw.scaleConfig : {};
  const scaleConfig = {
    metersPerUnit: Math.round(clampNum(rawScale.metersPerUnit, 25, 0, 10000) * 100) / 100,
    useGeoDistanceWhenAvailable: rawScale.useGeoDistanceWhenAvailable !== false
  };

  const lineSpecs = {};
  if (raw.lineSpecs && typeof raw.lineSpecs === 'object' && !Array.isArray(raw.lineSpecs)) {
    Object.entries(raw.lineSpecs).slice(0, 200).forEach(([lineId, item]) => {
      const key = cleanStr(lineId, 96);
      if (!key || !item || typeof item !== 'object') return;
      const rollingStock = VALID_STOCKS.includes(item.rollingStock) ? item.rollingStock : '6B';
      lineSpecs[key] = {
        rollingStock,
        carCapacity: Math.round(clampNum(item.carCapacity, 1460, 100, 5000)),
        maxSpeedKmh: Math.round(clampNum(item.maxSpeedKmh, 80, 25, 350)),
        accelMps2: Math.round(clampNum(item.accelMps2, 1.0, 0.2, 2.5) * 100) / 100,
        decelMps2: Math.round(clampNum(item.decelMps2, 1.1, 0.2, 2.5) * 100) / 100,
        turnbackSec: Math.round(clampNum(item.turnbackSec, 150, 30, 900)),
        minHeadwaySec: Math.round(clampNum(item.minHeadwaySec, 120, 45, 900)),
        // 与 src/pro-ops/types.ts 同步：整条线全长标定（米）
        ...(typeof item.lengthMetersOverride === 'number' && Number.isFinite(item.lengthMetersOverride) && item.lengthMetersOverride > 0
          ? { lengthMetersOverride: Math.round(clampNum(item.lengthMetersOverride, 10000, 100, 2000000)) }
          : {})
      };
    });
  }

  // 与 src/pro-ops/types.ts 同步：站型迁移（旧 hasPassingTrack: true → 2 面 4 线；仅 hasTurnback → 站后折返站）
  const stationProfiles = {};
  const explicitLayoutIds = new Set();
  if (raw.stationProfiles && typeof raw.stationProfiles === 'object' && !Array.isArray(raw.stationProfiles)) {
    Object.entries(raw.stationProfiles).slice(0, 2000).forEach(([stationId, item]) => {
      const key = cleanStr(stationId, 96);
      if (!key || !item || typeof item !== 'object') return;
      const prof = {};
      if (isStationType(item.stationType)) {
        prof.stationType = item.stationType;
      } else if (item.hasPassingTrack === true) {
        prof.stationType = LEGACY_PASSING_STATION_TYPE;
        if (item.hasTurnback === true) prof.turnbackMode = 'rear';
      } else if (item.hasTurnback === true) {
        prof.stationType = 'terminal_rear';
      } else if (item.hasPassingTrack === false) {
        prof.stationType = DEFAULT_STATION_TYPE;
      }
      if (isStationType(item.stationType) || typeof item.hasPassingTrack === 'boolean') explicitLayoutIds.add(key);
      if (isTurnbackMode(item.turnbackMode)) {
        const tplTurnback = STATION_TYPE_TURNBACK[prof.stationType || DEFAULT_STATION_TYPE];
        if (item.turnbackMode !== tplTurnback) prof.turnbackMode = item.turnbackMode;
        else delete prof.turnbackMode;
      }
      if (typeof item.dwellSec === 'number' && Number.isFinite(item.dwellSec)) {
        prof.dwellSec = Math.round(clampNum(item.dwellSec, 30, 5, 600));
      }
      if (typeof item.passSpeedLimitKmh === 'number' && Number.isFinite(item.passSpeedLimitKmh)) {
        prof.passSpeedLimitKmh = Math.round(clampNum(item.passSpeedLimitKmh, 80, 15, 350));
      }
      if (typeof item.stationRole === 'string' && VALID_STATION_ROLES.includes(item.stationRole) && item.stationRole !== 'auto') {
        prof.stationRole = item.stationRole;
      }
      if (typeof item.productionWeight === 'number' && Number.isFinite(item.productionWeight)) {
        prof.productionWeight = Math.round(clampNum(item.productionWeight, 50, 0, 500));
      }
      if (typeof item.attractionWeight === 'number' && Number.isFinite(item.attractionWeight)) {
        prof.attractionWeight = Math.round(clampNum(item.attractionWeight, 50, 0, 500));
      }
      if (Object.keys(prof).length > 0) stationProfiles[key] = prof;
    });
  }

  // 与 src/pro-ops/types.ts 同步：旧版 lineSpecs[线].passingLoopStationIds 迁移为待避站型，已明确设置站型/越行开关的车站不覆盖
  if (raw.lineSpecs && typeof raw.lineSpecs === 'object' && !Array.isArray(raw.lineSpecs)) {
    Object.values(raw.lineSpecs).forEach((item) => {
      if (!item || !Array.isArray(item.passingLoopStationIds)) return;
      item.passingLoopStationIds.slice(0, 200).forEach((rawId) => {
        const sid = cleanStr(rawId, 96);
        if (!sid || explicitLayoutIds.has(sid)) return;
        explicitLayoutIds.add(sid);
        const prev = stationProfiles[sid] || {};
        const prevTurnback = prev.turnbackMode || STATION_TYPE_TURNBACK[prev.stationType || DEFAULT_STATION_TYPE];
        const next = { ...prev, stationType: LEGACY_PASSING_STATION_TYPE };
        delete next.turnbackMode;
        if (prevTurnback && prevTurnback !== 'none') next.turnbackMode = prevTurnback;
        stationProfiles[sid] = next;
      });
    });
  }

  const sectionOverrides = {};
  if (raw.sectionOverrides && typeof raw.sectionOverrides === 'object' && !Array.isArray(raw.sectionOverrides)) {
    Object.entries(raw.sectionOverrides).slice(0, 3000).forEach(([sectionId, item]) => {
      const key = cleanStr(sectionId, 96);
      if (!key || !item || typeof item !== 'object') return;
      const ov = {};
      if (typeof item.distanceMetersOverride === 'number' && Number.isFinite(item.distanceMetersOverride)) {
        ov.distanceMetersOverride = Math.round(clampNum(item.distanceMetersOverride, 1000, 20, 200000));
      }
      if (typeof item.speedLimitKmh === 'number' && Number.isFinite(item.speedLimitKmh)) {
        ov.speedLimitKmh = Math.round(clampNum(item.speedLimitKmh, 80, 15, 350));
      }
      // 与 src/pro-ops/types.ts 同步：方向别复复线（每方向 2 条轨道）与快线车种
      if (typeof item.tracksPerDirection === 'number' && Number.isFinite(item.tracksPerDirection) && item.tracksPerDirection >= 2) {
        ov.tracksPerDirection = 2;
        if (Array.isArray(item.fastTrackCategories)) {
          ov.fastTrackCategories = VALID_CATEGORIES.filter((c) => item.fastTrackCategories.includes(c));
        }
      }
      if (Object.keys(ov).length > 0) sectionOverrides[key] = ov;
    });
  }

  const usedConnIds = new Set();
  const trackConnections = [];
  if (Array.isArray(raw.trackConnections)) {
    raw.trackConnections.slice(0, 300).forEach((item, idx) => {
      if (!item || typeof item !== 'object') return;
      const fromLineId = cleanStr(item.fromLineId, 96);
      const fromStationId = cleanStr(item.fromStationId, 96);
      const toLineId = cleanStr(item.toLineId, 96);
      const toStationId = cleanStr(item.toStationId, 96);
      if (!fromLineId || !fromStationId || !toLineId || !toStationId) return;
      let id = cleanStr(item.id, 96) || `conn_${idx + 1}`;
      while (usedConnIds.has(id)) id += '_c';
      usedConnIds.add(id);
      const kind =
        item.kind === 'inter_station_link' || fromStationId !== toStationId
          ? 'inter_station_link'
          : 'same_station_junction';
      const fromHint = cleanStr(item.fromStationNameHint, 64);
      const toHint = cleanStr(item.toStationNameHint, 64);
      trackConnections.push({
        id,
        name: cleanStr(item.name, 64) || (kind === 'same_station_junction' ? '同站跨线道岔' : '跨线联络线'),
        kind,
        fromLineId,
        fromStationId,
        toLineId,
        toStationId,
        ...(fromHint ? { fromStationNameHint: fromHint } : {}),
        ...(toHint ? { toStationNameHint: toHint } : {}),
        distanceMeters: Math.round(clampNum(item.distanceMeters, kind === 'same_station_junction' ? 180 : 650, 10, 50000)),
        speedLimitKmh: Math.round(clampNum(item.speedLimitKmh, 45, 15, 200)),
        bidirectional: item.bidirectional !== false
      });
    });
  }

  const usedSvcIds = new Set();
  const servicePatterns = [];
  if (Array.isArray(raw.servicePatterns)) {
    raw.servicePatterns.slice(0, 200).forEach((item, idx) => {
      if (!item || typeof item !== 'object' || !Array.isArray(item.routeSteps)) return;
      let id = cleanStr(item.id, 96) || `svc_${idx + 1}`;
      while (usedSvcIds.has(id)) id += '_c';
      usedSvcIds.add(id);

      const routeSteps = [];
      item.routeSteps.slice(0, 600).forEach((step) => {
        if (!step || typeof step !== 'object') return;
        const fromHint = cleanStr(step.fromStationNameHint, 64);
        const toHint = cleanStr(step.toStationNameHint, 64);
        const dwellOverride =
          typeof step.dwellSecOverride === 'number' && Number.isFinite(step.dwellSecOverride)
            ? Math.round(clampNum(step.dwellSecOverride, 30, 5, 600))
            : undefined;
        const segIdx =
          typeof step.segmentIndex === 'number' && Number.isInteger(step.segmentIndex) && step.segmentIndex >= 0 && step.segmentIndex < 60
            ? step.segmentIndex
            : undefined;
        if (step.kind === 'connection') {
          const connectionId = cleanStr(step.connectionId, 96);
          const fromLineId = cleanStr(step.fromLineId, 96);
          const fromStationId = cleanStr(step.fromStationId, 96);
          const toLineId = cleanStr(step.toLineId, 96);
          const toStationId = cleanStr(step.toStationId, 96);
          if (!connectionId || !fromLineId || !fromStationId || !toLineId || !toStationId) return;
          routeSteps.push({
            kind: 'connection',
            connectionId,
            fromLineId,
            fromStationId,
            toLineId,
            toStationId,
            ...(fromHint ? { fromStationNameHint: fromHint } : {}),
            ...(toHint ? { toStationNameHint: toHint } : {}),
            stopAtEnd: step.stopAtEnd !== false,
            ...(dwellOverride !== undefined ? { dwellSecOverride: dwellOverride } : {}),
            ...(segIdx !== undefined ? { segmentIndex: segIdx } : {})
          });
        } else {
          const sectionId = cleanStr(step.sectionId, 96);
          const lineId = cleanStr(step.lineId, 96);
          const fromStationId = cleanStr(step.fromStationId, 96);
          const toStationId = cleanStr(step.toStationId, 96);
          if (!sectionId || !lineId || !fromStationId || !toStationId) return;
          routeSteps.push({
            kind: 'section',
            sectionId,
            lineId,
            fromStationId,
            toStationId,
            ...(fromHint ? { fromStationNameHint: fromHint } : {}),
            ...(toHint ? { toStationNameHint: toHint } : {}),
            stopAtEnd: step.stopAtEnd !== false,
            ...(dwellOverride !== undefined ? { dwellSecOverride: dwellOverride } : {}),
            ...(segIdx !== undefined ? { segmentIndex: segIdx } : {})
          });
        }
      });

      const category = VALID_CATEGORIES.includes(item.category) ? item.category : 'local';
      const colorRaw = cleanStr(item.color, 24);
      const color = /^#[0-9a-fA-F]{6}$/.test(colorRaw) ? colorRaw : '#2563eb';
      const startDwell =
        typeof item.startDwellSecOverride === 'number' && Number.isFinite(item.startDwellSecOverride)
          ? Math.round(clampNum(item.startDwellSecOverride, 30, 5, 600))
          : undefined;

      const code = cleanStr(item.code, 16) || (category === 'express' ? '快车' : '普通');

      // 与 src/pro-ops/types.ts 同步：多段直通（每段线路 / 起止站 / 车种 / 停站），旧版直通交路按连接处自动切段
      let segments;
      let finalSteps = routeSteps;
      if (Array.isArray(item.segments)) {
        const cleaned = [];
        item.segments.slice(0, 40).forEach((seg) => {
          if (!seg || typeof seg !== 'object') return;
          const lineId = cleanStr(seg.lineId, 96);
          const fromStationId = cleanStr(seg.fromStationId, 96);
          const toStationId = cleanStr(seg.toStationId, 96);
          if (!lineId || !fromStationId || !toStationId) return;
          const segCategory = VALID_CATEGORIES.includes(seg.category) ? seg.category : category;
          const fromHint = cleanStr(seg.fromStationNameHint, 64);
          const toHint = cleanStr(seg.toStationNameHint, 64);
          const via = cleanStr(seg.viaConnectionId, 96);
          const stopIds = Array.isArray(seg.stopStationIds)
            ? Array.from(new Set(seg.stopStationIds.slice(0, 600).map((v) => cleanStr(v, 96)).filter(Boolean)))
            : [];
          cleaned.push({
            lineId,
            fromStationId,
            toStationId,
            ...(fromHint ? { fromStationNameHint: fromHint } : {}),
            ...(toHint ? { toStationNameHint: toHint } : {}),
            code: cleanStr(seg.code, 16) || code,
            category: segCategory,
            stopMode: seg.stopMode === 'list' ? 'list' : 'all',
            stopStationIds: seg.stopMode === 'list' ? stopIds : [],
            ...(via ? { viaConnectionId: via } : {})
          });
        });
        if (cleaned.length > 0) segments = cleaned;
      }
      if (!segments) {
        const derived = deriveSegmentsFromRouteSteps(code, category, routeSteps);
        if (derived) {
          segments = derived.segments;
          finalSteps = derived.routeSteps;
        }
      }

      const defaultAutoOvertake = category === 'local' || category === 'short_turn';
      servicePatterns.push({
        id,
        name: cleanStr(item.name, 64) || `运行交路 ${idx + 1}`,
        code,
        color,
        category,
        stopAtStart: item.stopAtStart !== false,
        ...(startDwell !== undefined ? { startDwellSecOverride: startDwell } : {}),
        routeSteps: finalSteps,
        headwaySec: Math.round(clampNum(item.headwaySec, 240, 60, 7200)),
        firstDepartureOffsetSec: Math.round(clampNum(item.firstDepartureOffsetSec, 0, 0, 7199)),
        autoOvertake: typeof item.autoOvertake === 'boolean' ? item.autoOvertake : defaultAutoOvertake,
        bidirectional: item.bidirectional !== false,
        ...(segments ? { segments } : {})
      });
    });
  }

  const sharedTrackSet = new Set();
  if (Array.isArray(raw.sharedTrackLinePairs)) {
    raw.sharedTrackLinePairs.slice(0, 300).forEach((rawPair) => {
      if (typeof rawPair !== 'string') return;
      const sep = rawPair.includes('::') ? '::' : rawPair.includes('|') ? '|' : null;
      if (!sep) return;
      const parts = rawPair.split(sep).map((s) => cleanStr(s, 96));
      if (parts.length === 2 && parts[0] && parts[1] && parts[0] !== parts[1]) {
        const key = parts[0] < parts[1] ? `${parts[0]}::${parts[1]}` : `${parts[1]}::${parts[0]}`;
        sharedTrackSet.add(key);
      }
    });
  }
  const sharedTrackLinePairs = Array.from(sharedTrackSet);

  const rawTt = raw.timetableConfig && typeof raw.timetableConfig === 'object' ? raw.timetableConfig : {};
  const timetableConfig = {
    windowStartMin: Math.round(clampNum(rawTt.windowStartMin, 420, 0, 1380)),
    windowDurationMin: Math.round(clampNum(rawTt.windowDurationMin, 60, 15, 240)),
    defaultMinHeadwaySec: Math.round(clampNum(rawTt.defaultMinHeadwaySec, 120, 45, 900))
  };

  let ridershipConfig;
  if (raw.ridershipConfig && typeof raw.ridershipConfig === 'object' && !Array.isArray(raw.ridershipConfig)) {
    const rawR = raw.ridershipConfig;
    const demandZones = [];
    if (Array.isArray(rawR.demandZones)) {
      const usedZIds = new Set();
      rawR.demandZones.slice(0, 60).forEach((z, idx) => {
        if (!z || typeof z !== 'object') return;
        if (typeof z.x !== 'number' || !Number.isFinite(z.x) || typeof z.y !== 'number' || !Number.isFinite(z.y)) return;
        let id = cleanStr(z.id, 96) || `dz_${idx + 1}`;
        while (usedZIds.has(id)) id += '_c';
        usedZIds.add(id);
        const kind = z.kind === 'employment' || z.kind === 'hub' ? z.kind : 'residential';
        const defaultName = kind === 'employment' ? `就业区 ${idx + 1}` : kind === 'hub' ? `枢纽核 ${idx + 1}` : `居住区 ${idx + 1}`;
        const hasGeo =
          typeof z.lng === 'number' &&
          Number.isFinite(z.lng) &&
          Math.abs(z.lng) <= 180 &&
          typeof z.lat === 'number' &&
          Number.isFinite(z.lat) &&
          Math.abs(z.lat) <= 85.05112878;
        demandZones.push({
          id,
          name: cleanStr(z.name, 40) || defaultName,
          kind,
          x: Math.round(z.x * 10) / 10,
          y: Math.round(z.y * 10) / 10,
          ...(hasGeo ? { lng: z.lng, lat: z.lat } : {}),
          radius: Math.round(clampNum(z.radius, 220, 40, 5000)),
          strength: Math.round(clampNum(z.strength, 1.5, 0.3, 4.0) * 100) / 100
        });
      });
    }
    ridershipConfig = {
      scenario: rawR.scenario === 'pm_peak' || rawR.scenario === 'off_peak' ? rawR.scenario : 'am_peak',
      demandMultiplier: Math.round(clampNum(rawR.demandMultiplier, 1.0, 0.2, 4.0) * 100) / 100,
      transferPenaltyMin: Math.round(clampNum(rawR.transferPenaltyMin, 5.5, 2, 15) * 10) / 10,
      logitBeta: Math.round(clampNum(rawR.logitBeta, 0.14, 0.05, 0.4) * 100) / 100,
      peakHourShare: Math.round(clampNum(rawR.peakHourShare, 0.115, 0.06, 0.18) * 1000) / 1000,
      ...(demandZones.length > 0 ? { demandZones } : {})
    };
  }

  return {
    schemaVersion: 1,
    scaleConfig,
    lineSpecs,
    stationProfiles,
    sectionOverrides,
    trackConnections,
    sharedTrackLinePairs,
    servicePatterns,
    timetableConfig,
    ...(ridershipConfig ? { ridershipConfig } : {})
  };
}

module.exports = {
  normalizeProOpsDocument
};
