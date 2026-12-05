// 专业运营模式（Pro Operations Mode）独立数据类型与防御性归一化。
// 架构铁律：单向只读引用核心绘制图（Line / Station / Section 的 ID），
// 绝不向 src/types/index.ts 核心三元组注入任何字段。

export type ProRollingStockCode = '4B' | '6B' | '6A' | '8A' | '4D' | '8D' | 'custom';

export type ProServiceCategory =
  | 'local'
  | 'express'
  | 'rapid'
  | 'nonstop'
  | 'short_turn'
  | 'through';

export interface ProScaleConfig {
  /** 纯画布 / 轻城市模式下：1 个世界坐标单位对应多少米（默认 25，即 40px = 1km） */
  metersPerUnit: number;
  /** 地理底图模式下且具备经纬度时，优先采用 WGS84 测地线真实距离 */
  useGeoDistanceWhenAvailable: boolean;
}

export interface ProLineSpec {
  rollingStock: ProRollingStockCode;
  /** 单列额定载客量（人/列） */
  carCapacity: number;
  /** 线路最高运营时速（km/h） */
  maxSpeedKmh: number;
  /** 起步平均加速度（m/s²） */
  accelMps2: number;
  /** 进站平均制动减速度（m/s²） */
  decelMps2: number;
  /** 终点折返标准时间（秒） */
  turnbackSec: number;
  /** 信号系统最小追踪安全间隔（秒，默认 120s = 2分钟追踪，上限 30对/h） */
  minHeadwaySec?: number;
  /**
   * 整条线全长标定（米）。示意图往往不成比例，用户填入官方 / 规划全长后，
   * 未手填的区间按相对长度分摊（见 distance.ts getSectionDistanceTable）。
   */
  lengthMetersOverride?: number;
}

/**
 * 车站站型模板（配线形式）。站型统一换算成「每方向停车轨道数 / 有无通过线 / 可否越行 / 折返方式」，
 * 求解器只读换算后的能力（resolveStationCapability），不直接判断站型名称。
 */
export type ProStationType =
  | 'island_1p2t' // 1 岛 2 线（含侧式 2 线）：不能越行
  | 'side_2p4t' // 2 面 4 线（待避站）：每方向正线 + 待避线均可停车
  | 'island_2p4t' // 岛式 2 台 4 线：同方向缓急车同台换乘
  | 'through_track' // 带中间通过线：每方向 1 条站台线 + 1 条无站台通过线
  | 'terminal_front' // 终点 / 折返站（站前折返）
  | 'terminal_rear'; // 终点 / 折返站（站后折返）

export type ProTurnbackMode = 'none' | 'front' | 'rear';

export interface ProStationTypeTemplate {
  label: string;
  shortLabel: string;
  hint: string;
  /** 每方向可停车（有站台）的轨道数 */
  stopTracksPerDirection: number;
  /** 是否有无站台的通过线（越行时快车只能通过不停） */
  hasThroughTrack: boolean;
  /** 慢车能否在本站待避、让后车越行 */
  canOvertake: boolean;
  /** 同方向两条站台线是否在同一岛式站台两侧（缓急同台换乘） */
  crossPlatformTransfer: boolean;
  turnback: ProTurnbackMode;
}

export const STATION_TYPE_ORDER: ProStationType[] = [
  'island_1p2t',
  'side_2p4t',
  'island_2p4t',
  'through_track',
  'terminal_front',
  'terminal_rear'
];

export const STATION_TYPE_TEMPLATES: Record<ProStationType, ProStationTypeTemplate> = {
  island_1p2t: {
    label: '1 岛 2 线（不能越行）',
    shortLabel: '1岛2线',
    hint: '每方向 1 条站台线，后车只能跟随，不能在本站越行。侧式 2 线同此。',
    stopTracksPerDirection: 1,
    hasThroughTrack: false,
    canOvertake: false,
    crossPlatformTransfer: false,
    turnback: 'none'
  },
  side_2p4t: {
    label: '2 面 4 线（待避站）',
    shortLabel: '2面4线',
    hint: '每方向正线 + 待避线：慢车进待避线停车让行，快车走正线停站或通过。',
    stopTracksPerDirection: 2,
    hasThroughTrack: false,
    canOvertake: true,
    crossPlatformTransfer: false,
    turnback: 'none'
  },
  island_2p4t: {
    label: '岛式 2 台 4 线（同台换乘）',
    shortLabel: '岛式2台4线',
    hint: '同方向两条站台线分列同一岛式站台两侧，快慢车可同台对面换乘（缓急接续）。',
    stopTracksPerDirection: 2,
    hasThroughTrack: false,
    canOvertake: true,
    crossPlatformTransfer: true,
    turnback: 'none'
  },
  through_track: {
    label: '带中间通过线',
    shortLabel: '通过线',
    hint: '每方向 1 条站台线 + 1 条无站台通过线：慢车停站时，不停站的快车可从通过线越行。',
    stopTracksPerDirection: 1,
    hasThroughTrack: true,
    canOvertake: true,
    crossPlatformTransfer: false,
    turnback: 'none'
  },
  terminal_front: {
    label: '终点 / 折返站（站前折返）',
    shortLabel: '站前折返',
    hint: '站前交叉渡线折返，到发共用站台线；不能越行。',
    stopTracksPerDirection: 1,
    hasThroughTrack: false,
    canOvertake: false,
    crossPlatformTransfer: false,
    turnback: 'front'
  },
  terminal_rear: {
    label: '终点 / 折返站（站后折返）',
    shortLabel: '站后折返',
    hint: '站后折返线折返（中途站可作区间车折返点）；不能越行。',
    stopTracksPerDirection: 1,
    hasThroughTrack: false,
    canOvertake: false,
    crossPlatformTransfer: false,
    turnback: 'rear'
  }
};

export const DEFAULT_STATION_TYPE: ProStationType = 'island_1p2t';

/** 旧版「越行站」开关迁移后的站型 */
export const LEGACY_PASSING_STATION_TYPE: ProStationType = 'side_2p4t';

export const TURNBACK_MODE_LABEL: Record<ProTurnbackMode, string> = {
  none: '不折返',
  front: '站前折返',
  rear: '站后折返'
};

export interface ProStationCapability extends ProStationTypeTemplate {
  stationType: ProStationType;
  /** 站型模板 + 折返覆盖后的完整说明，如「2 面 4 线（待避站）· 站后折返」 */
  displayLabel: string;
}

/** 车站客流用地角色预设 */
export type ProStationRole =
  | 'auto'
  | 'cbd'
  | 'residential'
  | 'hub'
  | 'commercial'
  | 'suburban';

export const STATION_ROLE_ORDER: ProStationRole[] = [
  'auto',
  'cbd',
  'residential',
  'hub',
  'commercial',
  'suburban'
];

export type ProRidershipScenario = 'am_peak' | 'pm_peak' | 'off_peak';

export type ProRidershipOverlayMode = 'load_factor' | 'flow_band' | 'station_bubble' | 'ab_diff' | 'off';

/** 区域人口 / 就业热力画笔分区类型 */
export type ProDemandZoneKind = 'residential' | 'employment' | 'hub';

export const DEMAND_ZONE_KIND_ORDER: ProDemandZoneKind[] = ['residential', 'employment', 'hub'];

export interface ProDemandZone {
  id: string;
  name: string;
  kind: ProDemandZoneKind;
  x: number;
  y: number;
  lng?: number;
  lat?: number;
  /** 影响半径（世界坐标单位，默认 220） */
  radius: number;
  /** 强度倍率（0.3 ~ 4.0，默认 1.5） */
  strength: number;
}

export interface ProRidershipConfig {
  /** 预测时段：早高峰（强潮汐） / 晚高峰（反向潮汐） / 全天平峰（均衡） */
  scenario: ProRidershipScenario;
  /** 客流总需求倍率（0.2 ~ 4.0，默认 1.0） */
  demandMultiplier: number;
  /** 每次换乘的广义时间惩罚（分钟，2 ~ 15，默认 5.5） */
  transferPenaltyMin: number;
  /** Logit 多路径分配灵敏度（0.05 ~ 0.40，默认 0.14；越大越集中于最短/最快路径） */
  logitBeta: number;
  /** 高峰小时系数（占全日客流比例，0.06 ~ 0.18，默认 0.115） */
  peakHourShare: number;
  /** 画布区域人口 / 就业 / 枢纽热力分区（Phase 2 热力画笔） */
  demandZones?: ProDemandZone[];
}

export const DEFAULT_PRO_RIDERSHIP_CONFIG: ProRidershipConfig = {
  scenario: 'am_peak',
  demandMultiplier: 1.0,
  transferPenaltyMin: 5.5,
  logitBeta: 0.14,
  peakHourShare: 0.115
};

export interface ProStationProfile {
  /** 站型模板（未设置按 1 岛 2 线） */
  stationType?: ProStationType;
  /** 折返方式覆盖：非终点站型也可兼作折返（如待避站兼站后折返）；未设置时取站型模板 */
  turnbackMode?: ProTurnbackMode;
  /** @deprecated 旧版折返开关，仅在读取旧数据时识别；归一化后迁移为 stationType / turnbackMode */
  hasTurnback?: boolean;
  /** @deprecated 旧版越行站开关，仅在读取旧数据时识别；归一化后迁移为 stationType = 2 面 4 线 */
  hasPassingTrack?: boolean;
  /** 停站时间覆盖（秒；未指定时普通站 30s、换乘站 45s） */
  dwellSec?: number;
  /** 越站通过限速覆盖（km/h；未指定时不额外压速，受区间与线路最高速约束） */
  passSpeedLimitKmh?: number;
  /** 客流预测：车站用地角色（缺省 auto 自动推断） */
  stationRole?: ProStationRole;
  /** 客流预测：早高峰发生权重覆盖（0~500） */
  productionWeight?: number;
  /** 客流预测：早高峰吸引权重覆盖（0~500） */
  attractionWeight?: number;
}

export interface ProSectionOverride {
  /** 手工覆写区间长度（米） */
  distanceMetersOverride?: number;
  /** 区间限速（km/h，如小半径曲线/跨江桥隧限速） */
  speedLimitKmh?: number;
  /**
   * 每方向轨道数：缺省 / 1 = 普通复线；2 = 方向别复复线（每方向快线 + 缓行线，快慢车分轨运行，
   * 不同轨道上的列车互不检算追踪间隔，区间内可随时越行）。
   */
  tracksPerDirection?: number;
  /** 复复线区间走内侧快线的车种；其余车种走外侧缓行线。未设置时取 DEFAULT_FAST_TRACK_CATEGORIES */
  fastTrackCategories?: ProServiceCategory[];
}

/** 复复线默认走内侧快线的车种 */
export const DEFAULT_FAST_TRACK_CATEGORIES: ProServiceCategory[] = ['express', 'rapid', 'nonstop'];

/** 快车类车种：不会在越行站让行，复复线默认走快线 */
export const FAST_SERVICE_CATEGORIES: ProServiceCategory[] = ['express', 'rapid', 'nonstop'];

export const SERVICE_CATEGORY_LABEL: Record<ProServiceCategory, string> = {
  local: '普通 / 各停',
  express: '快车 / 急行',
  rapid: '快速 / 准急',
  nonstop: '直达 / 特急',
  short_turn: '区间车',
  through: '跨线直通'
};

export const SERVICE_CATEGORY_ORDER: ProServiceCategory[] = [
  'local',
  'rapid',
  'express',
  'nonstop',
  'short_turn',
  'through'
];

/**
 * 显式跨线物理轨行连接（道岔 / 联络线）。
 * 铁律：两条线路共享换乘站（乘客换乘）绝不等于列车可直接跨线，
 * 必须存在显式的 ProTrackConnection 才能编排跨线直通交路。
 */
export interface ProTrackConnection {
  id: string;
  name: string;
  /** same_station_junction: 同站跨线道岔；inter_station_link: 异站联络线 */
  kind: 'same_station_junction' | 'inter_station_link';
  fromLineId: string;
  fromStationId: string;
  toLineId: string;
  toStationId: string;
  fromStationNameHint?: string;
  toStationNameHint?: string;
  /** 道岔或联络线长度（米；同站道岔默认 180m，异站联络线默认按几何距离初始化） */
  distanceMeters: number;
  /** 道岔侧向/联络线限速（km/h，默认 45km/h） */
  speedLimitKmh: number;
  /** 是否允许双向跨线通行 */
  bidirectional: boolean;
}

/**
 * 交路路径步：停靠策略直接绑定在「本次站点访问」上（stopAtEnd），
 * 彻底解决环线首末同站、6字线/折返线同一车站多次经过且停靠策略不同的 Key 冲突问题。
 */
export type ProRouteStep =
  | {
      kind: 'section';
      sectionId: string;
      lineId: string;
      fromStationId: string;
      toStationId: string;
      fromStationNameHint?: string;
      toStationNameHint?: string;
      /** 本步到达 toStationId 时是否停靠载客（false 为越站通过） */
      stopAtEnd: boolean;
      dwellSecOverride?: number;
      /** 多段直通交路：本步所属 segments 下标（由 reconcile 编译时写入） */
      segmentIndex?: number;
    }
  | {
      kind: 'connection';
      connectionId: string;
      fromLineId: string;
      fromStationId: string;
      toLineId: string;
      toStationId: string;
      fromStationNameHint?: string;
      toStationNameHint?: string;
      /** 异站联络线到达对端车站时是否停靠（同站道岔与前一步共享同一车站访问，不重复计停站） */
      stopAtEnd: boolean;
      dwellSecOverride?: number;
      /** 多段直通交路：本步所属 segments 下标（跨线连接步归入被驶入的那一段） */
      segmentIndex?: number;
    };

/**
 * 多段直通交路的一段：在一条线路上从 fromStationId 开到 toStationId，全段同一车种。
 * 相邻两段若线路不同（或指定了 viaConnectionId），必须经由一处显式跨线连接；
 * 若线路相同、首尾相接，则表示在该站变更车种（如 特急 → 急行 → 各停）。
 */
export interface ProServiceSegment {
  lineId: string;
  fromStationId: string;
  toStationId: string;
  fromStationNameHint?: string;
  toStationNameHint?: string;
  /** 本段车种名，如 "特急" / "急行" / "各停" */
  code: string;
  category: ProServiceCategory;
  /** 停站方式：all = 站站停（新插入的车站自动停靠）；list = 仅停 stopStationIds */
  stopMode: 'all' | 'list';
  /**
   * stopMode = list 时本段停靠的车站：含本段终点（若停），
   * 经异站联络线驶入的段还可含本段起点；全程终点总是停车。
   */
  stopStationIds: string[];
  /** 从上一段驶入本段经由的跨线连接（首段、同线变更车种时为空；为空时按两端车站自动匹配） */
  viaConnectionId?: string;
}

export interface ProServicePattern {
  id: string;
  name: string;
  /** 种别简称，如 "普通" / "快车" / "直达" / "区间" / "跨线" */
  code: string;
  color: string;
  category: ProServiceCategory;
  /** 始发站是否停靠载客（默认 true） */
  stopAtStart: boolean;
  startDwellSecOverride?: number;
  routeSteps: ProRouteStep[];
  /** 高峰发车间隔（秒，如 240 = 4分钟一班） */
  headwaySec: number;
  /** 首班发车错峰相位偏移（秒，默认 0，用于快慢车错峰避让） */
  firstDepartureOffsetSec?: number;
  /** 是否允许本交路列车在越行站自动延长停站待避后方快车（普通车/区间车默认 true） */
  autoOvertake?: boolean;
  /** 是否双向对称开行（用于周转配车测算与双向上下行铺画） */
  bidirectional: boolean;
  /**
   * 多段直通：若干段串联（线路 / 起止站 / 车种 / 停站）。存在时为权威数据，
   * routeSteps 由 reconcile 按段编译生成（路径仍有效时沿用原路径）。
   */
  segments?: ProServiceSegment[];
}

export interface ProTimetableConfig {
  /** 运行图铺画时间窗起点（距 00:00 的分钟数，默认 420 = 07:00） */
  windowStartMin: number;
  /** 运行图铺画窗口时长（分钟，默认 60 分钟） */
  windowDurationMin: number;
  /** 全局默认最小追踪安全间隔（秒，默认 120s） */
  defaultMinHeadwaySec: number;
}

/**
 * Phase 2 运行图（Marey Chart）与一维导乘走廊轴约定：
 * 纵轴/横轴固定锚定「物理线路或共线物理走廊」，跨线交路在联络线/道岔节点切入或切出。
 */
export interface ProCorridorAxis {
  id: string;
  name: string;
  lineIds: string[];
}

export interface ProOpsDocument {
  schemaVersion: 1;
  scaleConfig: ProScaleConfig;
  lineSpecs: Record<string, ProLineSpec>;
  stationProfiles: Record<string, ProStationProfile>;
  sectionOverrides: Record<string, ProSectionOverride>;
  trackConnections: ProTrackConnection[];
  /**
   * 显式声明「共线共轨运行」的线路对（格式："minLineId::maxLineId"）。
   * 默认空数组：两条线路即便在相邻两站间平行经过，也视为「各自独立双隧」，互不混入对方运行图与追踪冲突检算；
   * 仅当在此声明为共线共轨（或列车通过跨线道岔实际驶入对方物理区间）时，才合并进入同一张运行图并联合检算追踪间隔。
   */
  sharedTrackLinePairs?: string[];
  servicePatterns: ProServicePattern[];
  timetableConfig?: ProTimetableConfig;
  ridershipConfig?: ProRidershipConfig;
}

export interface ProValidationIssue {
  stepIndex: number;
  code: 'missing_section' | 'missing_connection' | 'missing_station' | 'discontinuity';
  message: string;
}

export interface ProServiceValidation {
  patternId: string;
  status: 'valid' | 'broken';
  issues: ProValidationIssue[];
  healedSplitCount: number;
}

export const ROLLING_STOCK_PRESETS: Record<
  Exclude<ProRollingStockCode, 'custom'>,
  Omit<ProLineSpec, 'rollingStock'> & { label: string }
> = {
  '4B': {
    label: '4B（轻轨/中运量 4编B型）',
    carCapacity: 960,
    maxSpeedKmh: 80,
    accelMps2: 1.0,
    decelMps2: 1.1,
    turnbackSec: 120
  },
  '6B': {
    label: '6B（标准地铁 6编B型）',
    carCapacity: 1460,
    maxSpeedKmh: 80,
    accelMps2: 1.0,
    decelMps2: 1.1,
    turnbackSec: 140
  },
  '6A': {
    label: '6A（大运量干线 6编A型）',
    carCapacity: 1860,
    maxSpeedKmh: 100,
    accelMps2: 0.95,
    decelMps2: 1.1,
    turnbackSec: 150
  },
  '8A': {
    label: '8A（超大运量 8编A型）',
    carCapacity: 2480,
    maxSpeedKmh: 100,
    accelMps2: 0.9,
    decelMps2: 1.05,
    turnbackSec: 165
  },
  '4D': {
    label: '4D（市域快线 4编市域D型）',
    carCapacity: 980,
    maxSpeedKmh: 160,
    accelMps2: 0.85,
    decelMps2: 1.0,
    turnbackSec: 180
  },
  '8D': {
    label: '8D（市域快线 8编市域D型）',
    carCapacity: 1960,
    maxSpeedKmh: 160,
    accelMps2: 0.85,
    decelMps2: 1.0,
    turnbackSec: 195
  }
};

export const MAX_PRO_OPS_SERVICE_PATTERNS = 200;

export const DEFAULT_PRO_SCALE_CONFIG: ProScaleConfig = {
  metersPerUnit: 25,
  useGeoDistanceWhenAvailable: true
};

export const DEFAULT_PRO_TIMETABLE_CONFIG: ProTimetableConfig = {
  windowStartMin: 420,
  windowDurationMin: 60,
  defaultMinHeadwaySec: 120
};

export function createDefaultLineSpec(code: ProRollingStockCode = '6B'): ProLineSpec {
  if (code === 'custom') {
    return {
      rollingStock: 'custom',
      carCapacity: 1460,
      maxSpeedKmh: 100,
      accelMps2: 1.0,
      decelMps2: 1.1,
      turnbackSec: 150,
      minHeadwaySec: 120
    };
  }
  const preset = ROLLING_STOCK_PRESETS[code];
  return {
    rollingStock: code,
    carCapacity: preset.carCapacity,
    maxSpeedKmh: preset.maxSpeedKmh,
    accelMps2: preset.accelMps2,
    decelMps2: preset.decelMps2,
    turnbackSec: preset.turnbackSec,
    minHeadwaySec: 120
  };
}

export const isProStationType = (val: unknown): val is ProStationType =>
  typeof val === 'string' && Object.prototype.hasOwnProperty.call(STATION_TYPE_TEMPLATES, val);

const isTurnbackMode = (val: unknown): val is ProTurnbackMode =>
  val === 'none' || val === 'front' || val === 'rear';

/**
 * 站型 → 运营能力换算。未归一化的旧数据（只有 hasPassingTrack / hasTurnback）也能直接识别，
 * 保证绕过归一化构造的内存文档与迁移后的结果一致。
 */
export function resolveStationCapability(profile?: ProStationProfile | null): ProStationCapability {
  let stationType: ProStationType = DEFAULT_STATION_TYPE;
  let turnback: ProTurnbackMode | undefined;
  if (profile && isProStationType(profile.stationType)) {
    stationType = profile.stationType;
  } else if (profile?.hasPassingTrack) {
    stationType = LEGACY_PASSING_STATION_TYPE;
    if (profile.hasTurnback) turnback = 'rear';
  } else if (profile?.hasTurnback) {
    stationType = 'terminal_rear';
  }
  const template = STATION_TYPE_TEMPLATES[stationType];
  if (profile && isTurnbackMode(profile.turnbackMode)) turnback = profile.turnbackMode;
  const resolvedTurnback = turnback ?? template.turnback;
  const displayLabel =
    resolvedTurnback !== template.turnback
      ? `${template.label} · ${TURNBACK_MODE_LABEL[resolvedTurnback]}`
      : template.label;
  return { ...template, stationType, turnback: resolvedTurnback, displayLabel };
}

/** 车站当前能否让后车越行（求解器与运行图共用口径） */
export const stationCanOvertake = (profile?: ProStationProfile | null): boolean =>
  resolveStationCapability(profile).canOvertake;

/**
 * 切换站型时保留折返能力：若原站型带折返而新站型模板不带，写入 turnbackMode 覆盖；
 * 与新模板一致的覆盖则去掉，避免冗余字段。
 */
export function applyStationType(
  profile: ProStationProfile | undefined,
  nextType: ProStationType,
  options?: { keepTurnback?: boolean }
): ProStationProfile {
  const prevCap = resolveStationCapability(profile);
  const { hasPassingTrack: _p, hasTurnback: _t, turnbackMode: _m, ...rest } = profile || {};
  void _p;
  void _t;
  void _m;
  const template = STATION_TYPE_TEMPLATES[nextType];
  const keep = options?.keepTurnback !== false;
  const wantTurnback = keep && prevCap.turnback !== 'none' && template.turnback === 'none' ? prevCap.turnback : undefined;
  return {
    ...rest,
    stationType: nextType,
    ...(wantTurnback ? { turnbackMode: wantTurnback } : {})
  };
}

/** 设置折返方式：与站型模板一致时去掉覆盖字段 */
export function applyTurnbackMode(profile: ProStationProfile | undefined, mode: ProTurnbackMode): ProStationProfile {
  const cap = resolveStationCapability(profile);
  const { hasPassingTrack: _p, hasTurnback: _t, turnbackMode: _m, ...rest } = profile || {};
  void _p;
  void _t;
  void _m;
  const template = STATION_TYPE_TEMPLATES[cap.stationType];
  return {
    ...rest,
    stationType: cap.stationType,
    ...(mode !== template.turnback ? { turnbackMode: mode } : {})
  };
}

/** 复复线区间：每方向轨道数（缺省 1） */
export const sectionTracksPerDirection = (ov?: ProSectionOverride | null): number =>
  ov && typeof ov.tracksPerDirection === 'number' && ov.tracksPerDirection >= 2 ? 2 : 1;

/** 复复线区间：某车种走快线还是缓行线 */
export function resolveQuadTrackLane(
  ov: ProSectionOverride | null | undefined,
  category: ProServiceCategory
): 'fast' | 'slow' | null {
  if (sectionTracksPerDirection(ov) < 2) return null;
  const fastCats = ov?.fastTrackCategories || DEFAULT_FAST_TRACK_CATEGORIES;
  return fastCats.includes(category) ? 'fast' : 'slow';
}

/** 交路第 stepIdx 步的车种（多段直通按所属段，否则取交路车种） */
export function resolveStepServiceType(
  pattern: Pick<ProServicePattern, 'code' | 'category' | 'segments' | 'routeSteps'>,
  stepIdx: number
): { code: string; category: ProServiceCategory; segmentIndex: number | null } {
  const step = pattern.routeSteps[stepIdx];
  const segs = pattern.segments;
  if (segs && segs.length > 0 && step && typeof step.segmentIndex === 'number' && segs[step.segmentIndex]) {
    const seg = segs[step.segmentIndex];
    return { code: seg.code, category: seg.category, segmentIndex: step.segmentIndex };
  }
  return { code: pattern.code, category: pattern.category, segmentIndex: null };
}

/**
 * 旧版跨线直通交路（routeSteps 中含跨线连接、没有 segments）迁移为多段：
 * 在每处跨线连接处断开，每段沿用交路车种，停站从 stopAtEnd 读出（全停则记为站站停）。
 * 无法干净切分（首末步是连接、某段没有区间）时返回 null，保持旧结构不动。
 */
export function deriveSegmentsFromRouteSteps(
  pattern: Pick<ProServicePattern, 'code' | 'category' | 'routeSteps'>
): { segments: ProServiceSegment[]; routeSteps: ProRouteStep[] } | null {
  const steps = pattern.routeSteps;
  if (steps.length === 0 || !steps.some((s) => s.kind === 'connection')) return null;
  if (steps[0].kind === 'connection' || steps[steps.length - 1].kind === 'connection') return null;

  const segments: ProServiceSegment[] = [];
  const allStopFlags: boolean[][] = [];
  const nextSteps: ProRouteStep[] = [];
  let cur: ProServiceSegment | null = null;
  let pendingVia: string | undefined;
  let pendingStartStop: string | undefined;

  for (let idx = 0; idx < steps.length; idx += 1) {
    const step = steps[idx];
    if (step.kind === 'connection') {
      if (!cur) return null;
      segments.push(cur);
      cur = null;
      pendingVia = step.connectionId;
      pendingStartStop =
        step.fromStationId !== step.toStationId && step.stopAtEnd ? step.toStationId : undefined;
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
        code: pattern.code,
        category: pattern.category,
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
    const isLast = idx === steps.length - 1;
    const stops = step.stopAtEnd || isLast;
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

export function makeCanonicalLinePairKey(lineAId: string, lineBId: string): string {
  return lineAId < lineBId ? `${lineAId}::${lineBId}` : `${lineBId}::${lineAId}`;
}

export function createEmptyProOpsDocument(): ProOpsDocument {
  return {
    schemaVersion: 1,
    scaleConfig: { ...DEFAULT_PRO_SCALE_CONFIG },
    lineSpecs: {},
    stationProfiles: {},
    sectionOverrides: {},
    trackConnections: [],
    sharedTrackLinePairs: [],
    servicePatterns: [],
    timetableConfig: { ...DEFAULT_PRO_TIMETABLE_CONFIG }
  };
}

export function hasMeaningfulProOps(doc?: ProOpsDocument | null): boolean {
  if (!doc || typeof doc !== 'object') return false;
  const tt = doc.timetableConfig;
  const hasCustomTimetable = Boolean(
    tt &&
      (tt.windowStartMin !== DEFAULT_PRO_TIMETABLE_CONFIG.windowStartMin ||
        tt.windowDurationMin !== DEFAULT_PRO_TIMETABLE_CONFIG.windowDurationMin ||
        tt.defaultMinHeadwaySec !== DEFAULT_PRO_TIMETABLE_CONFIG.defaultMinHeadwaySec)
  );
  const rc = doc.ridershipConfig;
  const hasCustomRidership = Boolean(
    rc &&
      (rc.scenario !== DEFAULT_PRO_RIDERSHIP_CONFIG.scenario ||
        Math.abs((rc.demandMultiplier ?? DEFAULT_PRO_RIDERSHIP_CONFIG.demandMultiplier) - DEFAULT_PRO_RIDERSHIP_CONFIG.demandMultiplier) > 1e-3 ||
        Math.abs((rc.transferPenaltyMin ?? DEFAULT_PRO_RIDERSHIP_CONFIG.transferPenaltyMin) - DEFAULT_PRO_RIDERSHIP_CONFIG.transferPenaltyMin) > 1e-3 ||
        Math.abs((rc.logitBeta ?? DEFAULT_PRO_RIDERSHIP_CONFIG.logitBeta) - DEFAULT_PRO_RIDERSHIP_CONFIG.logitBeta) > 1e-3 ||
        Math.abs((rc.peakHourShare ?? DEFAULT_PRO_RIDERSHIP_CONFIG.peakHourShare) - DEFAULT_PRO_RIDERSHIP_CONFIG.peakHourShare) > 1e-4 ||
        (Array.isArray(rc.demandZones) && rc.demandZones.length > 0))
  );
  const mpu = doc.scaleConfig?.metersPerUnit ?? DEFAULT_PRO_SCALE_CONFIG.metersPerUnit;
  const useGeo = doc.scaleConfig?.useGeoDistanceWhenAvailable ?? DEFAULT_PRO_SCALE_CONFIG.useGeoDistanceWhenAvailable;
  return (
    (Array.isArray(doc.servicePatterns) && doc.servicePatterns.length > 0) ||
    (Array.isArray(doc.trackConnections) && doc.trackConnections.length > 0) ||
    (Array.isArray(doc.sharedTrackLinePairs) && doc.sharedTrackLinePairs.length > 0) ||
    (Boolean(doc.lineSpecs) && Object.keys(doc.lineSpecs).length > 0) ||
    (Boolean(doc.stationProfiles) && Object.keys(doc.stationProfiles).length > 0) ||
    (Boolean(doc.sectionOverrides) && Object.keys(doc.sectionOverrides).length > 0) ||
    Math.abs(mpu - DEFAULT_PRO_SCALE_CONFIG.metersPerUnit) > 1e-3 ||
    useGeo !== DEFAULT_PRO_SCALE_CONFIG.useGeoDistanceWhenAvailable ||
    hasCustomTimetable ||
    hasCustomRidership
  );
}

const clampNum = (val: unknown, fallback: number, min: number, max: number): number => {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.max(min, Math.min(max, n));
};

const cleanStr = (val: unknown, maxLen = 96): string =>
  typeof val === 'string' ? val.trim().slice(0, maxLen) : '';

export function normalizeProOpsDocument(raw: unknown): ProOpsDocument | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, any>;

  const rawScale = src.scaleConfig && typeof src.scaleConfig === 'object' ? src.scaleConfig : {};
  const scaleConfig: ProScaleConfig = {
    metersPerUnit: Math.round(clampNum(rawScale.metersPerUnit, DEFAULT_PRO_SCALE_CONFIG.metersPerUnit, 0, 10000) * 100) / 100,
    useGeoDistanceWhenAvailable: rawScale.useGeoDistanceWhenAvailable !== false
  };

  const validStocks: ProRollingStockCode[] = ['4B', '6B', '6A', '8A', '4D', '8D', 'custom'];
  const lineSpecs: Record<string, ProLineSpec> = {};
  if (src.lineSpecs && typeof src.lineSpecs === 'object' && !Array.isArray(src.lineSpecs)) {
    Object.entries(src.lineSpecs).slice(0, 200).forEach(([lineId, item]: [string, any]) => {
      const key = cleanStr(lineId, 96);
      if (!key || !item || typeof item !== 'object') return;
      const rollingStock: ProRollingStockCode = validStocks.includes(item.rollingStock)
        ? item.rollingStock
        : '6B';
      const fallback = createDefaultLineSpec(rollingStock);
      lineSpecs[key] = {
        rollingStock,
        carCapacity: Math.round(clampNum(item.carCapacity, fallback.carCapacity, 100, 5000)),
        maxSpeedKmh: Math.round(clampNum(item.maxSpeedKmh, fallback.maxSpeedKmh, 25, 350)),
        accelMps2: Math.round(clampNum(item.accelMps2, fallback.accelMps2, 0.2, 2.5) * 100) / 100,
        decelMps2: Math.round(clampNum(item.decelMps2, fallback.decelMps2, 0.2, 2.5) * 100) / 100,
        turnbackSec: Math.round(clampNum(item.turnbackSec, fallback.turnbackSec, 30, 900)),
        minHeadwaySec: Math.round(clampNum(item.minHeadwaySec, 120, 45, 900)),
        ...(typeof item.lengthMetersOverride === 'number' && Number.isFinite(item.lengthMetersOverride) && item.lengthMetersOverride > 0
          ? { lengthMetersOverride: Math.round(clampNum(item.lengthMetersOverride, 10000, 100, 2000000)) }
          : {})
      };
    });
  }

  // 站型迁移：stationType 优先；旧版 hasPassingTrack: true → 2 面 4 线（同时 hasTurnback 则兼站后折返）；
  // 仅 hasTurnback: true → 终点 / 折返站（站后）；明确关闭越行（hasPassingTrack: false）→ 1 岛 2 线。
  const stationProfiles: Record<string, ProStationProfile> = {};
  const explicitLayoutIds = new Set<string>();
  if (src.stationProfiles && typeof src.stationProfiles === 'object' && !Array.isArray(src.stationProfiles)) {
    Object.entries(src.stationProfiles).slice(0, 2000).forEach(([stationId, item]: [string, any]) => {
      const key = cleanStr(stationId, 96);
      if (!key || !item || typeof item !== 'object') return;
      const prof: ProStationProfile = {};
      if (isProStationType(item.stationType)) {
        prof.stationType = item.stationType;
      } else if (item.hasPassingTrack === true) {
        prof.stationType = LEGACY_PASSING_STATION_TYPE;
        if (item.hasTurnback === true) prof.turnbackMode = 'rear';
      } else if (item.hasTurnback === true) {
        prof.stationType = 'terminal_rear';
      } else if (item.hasPassingTrack === false) {
        prof.stationType = DEFAULT_STATION_TYPE;
      }
      if (isProStationType(item.stationType) || typeof item.hasPassingTrack === 'boolean') {
        explicitLayoutIds.add(key);
      }
      if (isTurnbackMode(item.turnbackMode)) {
        const tplTurnback = STATION_TYPE_TEMPLATES[prof.stationType || DEFAULT_STATION_TYPE].turnback;
        if (item.turnbackMode !== tplTurnback) prof.turnbackMode = item.turnbackMode;
        else delete prof.turnbackMode;
      }
      if (typeof item.dwellSec === 'number' && Number.isFinite(item.dwellSec)) {
        prof.dwellSec = Math.round(clampNum(item.dwellSec, 30, 5, 600));
      }
      if (typeof item.passSpeedLimitKmh === 'number' && Number.isFinite(item.passSpeedLimitKmh)) {
        prof.passSpeedLimitKmh = Math.round(clampNum(item.passSpeedLimitKmh, 80, 15, 350));
      }
      if (typeof item.stationRole === 'string' && (STATION_ROLE_ORDER as string[]).includes(item.stationRole)) {
        if (item.stationRole !== 'auto') {
          prof.stationRole = item.stationRole as ProStationRole;
        }
      }
      if (typeof item.productionWeight === 'number' && Number.isFinite(item.productionWeight)) {
        prof.productionWeight = Math.round(clampNum(item.productionWeight, 50, 0, 500));
      }
      if (typeof item.attractionWeight === 'number' && Number.isFinite(item.attractionWeight)) {
        prof.attractionWeight = Math.round(clampNum(item.attractionWeight, 50, 0, 500));
      }
      if (Object.keys(prof).length > 0) {
        stationProfiles[key] = prof;
      }
    });
  }

  // 旧版工程把越行站写在 lineSpecs[线].passingLoopStationIds 里，这里迁移为车站的待避站型（2 面 4 线）；
  // 用户已在车站上明确设置过站型或越行开关的（含关闭）保持不变。
  if (src.lineSpecs && typeof src.lineSpecs === 'object' && !Array.isArray(src.lineSpecs)) {
    Object.values(src.lineSpecs).forEach((item: any) => {
      if (!item || !Array.isArray(item.passingLoopStationIds)) return;
      item.passingLoopStationIds.slice(0, 200).forEach((rawId: unknown) => {
        const sid = cleanStr(rawId, 96);
        if (!sid || explicitLayoutIds.has(sid)) return;
        explicitLayoutIds.add(sid);
        stationProfiles[sid] = applyStationType(stationProfiles[sid], LEGACY_PASSING_STATION_TYPE);
      });
    });
  }

  const validCategoryList: ProServiceCategory[] = ['local', 'express', 'rapid', 'nonstop', 'short_turn', 'through'];
  const sectionOverrides: Record<string, ProSectionOverride> = {};
  if (src.sectionOverrides && typeof src.sectionOverrides === 'object' && !Array.isArray(src.sectionOverrides)) {
    Object.entries(src.sectionOverrides).slice(0, 3000).forEach(([sectionId, item]: [string, any]) => {
      const key = cleanStr(sectionId, 96);
      if (!key || !item || typeof item !== 'object') return;
      const ov: ProSectionOverride = {};
      if (typeof item.distanceMetersOverride === 'number' && Number.isFinite(item.distanceMetersOverride)) {
        ov.distanceMetersOverride = Math.round(clampNum(item.distanceMetersOverride, 1000, 20, 200000));
      }
      if (typeof item.speedLimitKmh === 'number' && Number.isFinite(item.speedLimitKmh)) {
        ov.speedLimitKmh = Math.round(clampNum(item.speedLimitKmh, 80, 15, 350));
      }
      if (typeof item.tracksPerDirection === 'number' && Number.isFinite(item.tracksPerDirection) && item.tracksPerDirection >= 2) {
        ov.tracksPerDirection = 2;
        if (Array.isArray(item.fastTrackCategories)) {
          ov.fastTrackCategories = validCategoryList.filter((c) => item.fastTrackCategories.includes(c));
        }
      }
      if (Object.keys(ov).length > 0) {
        sectionOverrides[key] = ov;
      }
    });
  }

  const usedConnIds = new Set<string>();
  const trackConnections: ProTrackConnection[] = [];
  if (Array.isArray(src.trackConnections)) {
    src.trackConnections.slice(0, 300).forEach((item: any, idx: number) => {
      if (!item || typeof item !== 'object') return;
      const fromLineId = cleanStr(item.fromLineId, 96);
      const fromStationId = cleanStr(item.fromStationId, 96);
      const toLineId = cleanStr(item.toLineId, 96);
      const toStationId = cleanStr(item.toStationId, 96);
      if (!fromLineId || !fromStationId || !toLineId || !toStationId) return;
      let id = cleanStr(item.id, 96) || `conn_${idx + 1}`;
      while (usedConnIds.has(id)) id += '_c';
      usedConnIds.add(id);
      const kind: ProTrackConnection['kind'] =
        item.kind === 'inter_station_link' || fromStationId !== toStationId
          ? 'inter_station_link'
          : 'same_station_junction';
      const fromStationNameHint = cleanStr(item.fromStationNameHint, 64);
      const toStationNameHint = cleanStr(item.toStationNameHint, 64);
      trackConnections.push({
        id,
        name: cleanStr(item.name, 64) || (kind === 'same_station_junction' ? '同站跨线道岔' : '跨线联络线'),
        kind,
        fromLineId,
        fromStationId,
        toLineId,
        toStationId,
        ...(fromStationNameHint ? { fromStationNameHint } : {}),
        ...(toStationNameHint ? { toStationNameHint } : {}),
        distanceMeters: Math.round(clampNum(item.distanceMeters, kind === 'same_station_junction' ? 180 : 650, 10, 50000)),
        speedLimitKmh: Math.round(clampNum(item.speedLimitKmh, 45, 15, 200)),
        bidirectional: item.bidirectional !== false
      });
    });
  }

  const validCategories: ProServiceCategory[] = ['local', 'express', 'rapid', 'nonstop', 'short_turn', 'through'];
  const usedSvcIds = new Set<string>();
  const servicePatterns: ProServicePattern[] = [];
  if (Array.isArray(src.servicePatterns)) {
    src.servicePatterns.slice(0, MAX_PRO_OPS_SERVICE_PATTERNS).forEach((item: any, idx: number) => {
      if (!item || typeof item !== 'object' || !Array.isArray(item.routeSteps)) return;
      let id = cleanStr(item.id, 96) || `svc_${idx + 1}`;
      while (usedSvcIds.has(id)) id += '_c';
      usedSvcIds.add(id);

      const routeSteps: ProRouteStep[] = [];
      item.routeSteps.slice(0, 600).forEach((step: any) => {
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

      const category: ProServiceCategory = validCategories.includes(item.category) ? item.category : 'local';
      const colorRaw = cleanStr(item.color, 24);
      const color = /^#[0-9a-fA-F]{6}$/.test(colorRaw) ? colorRaw : '#2563eb';
      const startDwell =
        typeof item.startDwellSecOverride === 'number' && Number.isFinite(item.startDwellSecOverride)
          ? Math.round(clampNum(item.startDwellSecOverride, 30, 5, 600))
          : undefined;

      const code = cleanStr(item.code, 16) || (category === 'express' ? '快车' : '普通');

      // 多段直通：逐段校验；旧版只经一处（或多处）跨线连接、没有 segments 的直通交路自动按连接处切段
      let segments: ProServiceSegment[] | undefined;
      let finalSteps = routeSteps;
      if (Array.isArray(item.segments)) {
        const cleaned: ProServiceSegment[] = [];
        item.segments.slice(0, 40).forEach((seg: any) => {
          if (!seg || typeof seg !== 'object') return;
          const lineId = cleanStr(seg.lineId, 96);
          const fromStationId = cleanStr(seg.fromStationId, 96);
          const toStationId = cleanStr(seg.toStationId, 96);
          if (!lineId || !fromStationId || !toStationId) return;
          const segCategory: ProServiceCategory = validCategories.includes(seg.category) ? seg.category : category;
          const fromHint = cleanStr(seg.fromStationNameHint, 64);
          const toHint = cleanStr(seg.toStationNameHint, 64);
          const via = cleanStr(seg.viaConnectionId, 96);
          const stopIds: string[] = Array.isArray(seg.stopStationIds)
            ? Array.from(new Set<string>(seg.stopStationIds.slice(0, 600).map((v: unknown) => cleanStr(v, 96)).filter(Boolean)))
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
        const derived = deriveSegmentsFromRouteSteps({ code, category, routeSteps });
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

  const sharedTrackSet = new Set<string>();
  if (Array.isArray(src.sharedTrackLinePairs)) {
    src.sharedTrackLinePairs.slice(0, 300).forEach((rawPair: unknown) => {
      if (typeof rawPair !== 'string') return;
      const sep = rawPair.includes('::') ? '::' : rawPair.includes('|') ? '|' : null;
      if (!sep) return;
      const parts = rawPair.split(sep).map((s) => cleanStr(s, 96));
      if (parts.length === 2 && parts[0] && parts[1] && parts[0] !== parts[1]) {
        sharedTrackSet.add(makeCanonicalLinePairKey(parts[0], parts[1]));
      }
    });
  }
  const sharedTrackLinePairs = Array.from(sharedTrackSet);

  const rawTt = src.timetableConfig && typeof src.timetableConfig === 'object' ? src.timetableConfig : {};
  const timetableConfig: ProTimetableConfig = {
    windowStartMin: Math.round(clampNum(rawTt.windowStartMin, DEFAULT_PRO_TIMETABLE_CONFIG.windowStartMin, 0, 1380)),
    windowDurationMin: Math.round(clampNum(rawTt.windowDurationMin, DEFAULT_PRO_TIMETABLE_CONFIG.windowDurationMin, 15, 240)),
    defaultMinHeadwaySec: Math.round(clampNum(rawTt.defaultMinHeadwaySec, DEFAULT_PRO_TIMETABLE_CONFIG.defaultMinHeadwaySec, 45, 900))
  };

  let ridershipConfig: ProRidershipConfig | undefined;
  if (src.ridershipConfig && typeof src.ridershipConfig === 'object' && !Array.isArray(src.ridershipConfig)) {
    const rawR = src.ridershipConfig;
    const scenario: ProRidershipScenario =
      rawR.scenario === 'pm_peak' || rawR.scenario === 'off_peak' ? rawR.scenario : 'am_peak';
    const demandZones: ProDemandZone[] = [];
    if (Array.isArray(rawR.demandZones)) {
      const usedZIds = new Set<string>();
      rawR.demandZones.slice(0, 60).forEach((z: any, idx: number) => {
        if (!z || typeof z !== 'object') return;
        if (typeof z.x !== 'number' || !Number.isFinite(z.x) || typeof z.y !== 'number' || !Number.isFinite(z.y)) return;
        let id = cleanStr(z.id, 96) || `dz_${idx + 1}`;
        while (usedZIds.has(id)) id += '_c';
        usedZIds.add(id);
        const kind: ProDemandZoneKind =
          z.kind === 'employment' || z.kind === 'hub' ? z.kind : 'residential';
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
      scenario,
      demandMultiplier: Math.round(clampNum(rawR.demandMultiplier, DEFAULT_PRO_RIDERSHIP_CONFIG.demandMultiplier, 0.2, 4.0) * 100) / 100,
      transferPenaltyMin: Math.round(clampNum(rawR.transferPenaltyMin, DEFAULT_PRO_RIDERSHIP_CONFIG.transferPenaltyMin, 2, 15) * 10) / 10,
      logitBeta: Math.round(clampNum(rawR.logitBeta, DEFAULT_PRO_RIDERSHIP_CONFIG.logitBeta, 0.05, 0.4) * 100) / 100,
      peakHourShare: Math.round(clampNum(rawR.peakHourShare, DEFAULT_PRO_RIDERSHIP_CONFIG.peakHourShare, 0.06, 0.18) * 1000) / 1000,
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

export function cloneProOpsDocument(doc: ProOpsDocument): ProOpsDocument {
  return {
    schemaVersion: 1,
    scaleConfig: { ...doc.scaleConfig },
    lineSpecs: Object.fromEntries(Object.entries(doc.lineSpecs).map(([k, v]) => [k, { ...v }])),
    stationProfiles: Object.fromEntries(Object.entries(doc.stationProfiles).map(([k, v]) => [k, { ...v }])),
    sectionOverrides: Object.fromEntries(
      Object.entries(doc.sectionOverrides).map(([k, v]) => [
        k,
        { ...v, ...(v.fastTrackCategories ? { fastTrackCategories: [...v.fastTrackCategories] } : {}) }
      ])
    ),
    trackConnections: doc.trackConnections.map((c) => ({ ...c })),
    sharedTrackLinePairs: [...(doc.sharedTrackLinePairs || [])],
    servicePatterns: doc.servicePatterns.map((p) => ({
      ...p,
      routeSteps: p.routeSteps.map((s) => ({ ...s })),
      ...(p.segments ? { segments: p.segments.map((seg) => ({ ...seg, stopStationIds: [...seg.stopStationIds] })) } : {})
    })),
    timetableConfig: doc.timetableConfig ? { ...doc.timetableConfig } : { ...DEFAULT_PRO_TIMETABLE_CONFIG },
    ...(doc.ridershipConfig
      ? {
          ridershipConfig: {
            ...doc.ridershipConfig,
            ...(doc.ridershipConfig.demandZones
              ? { demandZones: doc.ridershipConfig.demandZones.map((z) => ({ ...z })) }
              : {})
          }
        }
      : {})
  };
}
