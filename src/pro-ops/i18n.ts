import { DistanceSource } from './distance';
import {
  ProDemandZoneKind,
  ProRidershipOverlayMode,
  ProRidershipScenario,
  ProRollingStockCode,
  ProServiceCategory,
  ProStationRole,
  ProStationType,
  ProTurnbackMode,
  ROLLING_STOCK_PRESETS,
  SERVICE_CATEGORY_LABEL,
  STATION_TYPE_TEMPLATES,
  TURNBACK_MODE_LABEL
} from './types';

export type ProLanguage = 'zh-CN' | 'en-US';

const SERVICE_CATEGORY_LABEL_EN: Record<ProServiceCategory, string> = {
  local: 'Local / All-stop',
  express: 'Express',
  rapid: 'Rapid / Semi-express',
  nonstop: 'Limited / Non-stop',
  short_turn: 'Short-turn',
  through: 'Through-service'
};

const SERVICE_CATEGORY_SHORT_EN: Record<ProServiceCategory, string> = {
  local: 'Local',
  express: 'Express',
  rapid: 'Rapid',
  nonstop: 'Ltd Exp',
  short_turn: 'Short',
  through: 'Through'
};

const TURNBACK_MODE_LABEL_EN: Record<ProTurnbackMode, string> = {
  none: 'No turnback',
  front: 'Front crossover',
  rear: 'Rear siding'
};

const DISTANCE_SOURCE_LABEL_EN: Record<DistanceSource, string> = {
  override: 'Manual',
  line_total: 'Line total',
  geo: 'Geo coords',
  canvas_scale: 'Estimated'
};

const STATION_TYPE_EN: Record<
  ProStationType,
  { label: string; shortLabel: string; hint: string }
> = {
  island_1p2t: {
    label: '1 Island / 2 Tracks (No overtake)',
    shortLabel: '2-Track',
    hint: '1 platform track per direction; following trains cannot overtake here (same for 2-track side platforms).'
  },
  side_2p4t: {
    label: '2 Platforms / 4 Tracks (Passing loop)',
    shortLabel: '4-Track Loop',
    hint: 'Main + passing loop per direction: slow trains hold on the loop while express trains pass or stop on main.'
  },
  island_2p4t: {
    label: '2 Islands / 4 Tracks (Cross-platform)',
    shortLabel: '2-Island 4T',
    hint: 'Two same-direction platform tracks flank one island platform, enabling cross-platform local-express transfer.'
  },
  through_track: {
    label: 'Center Through Tracks',
    shortLabel: 'Through Track',
    hint: '1 platform track + 1 non-platform through track per direction: non-stop express trains overtake stopped locals.'
  },
  terminal_front: {
    label: 'Terminal / Turnback (Front crossover)',
    shortLabel: 'Front Turnback',
    hint: 'Reverses via front scissors crossover sharing platform tracks; no overtaking.'
  },
  terminal_rear: {
    label: 'Terminal / Turnback (Rear siding)',
    shortLabel: 'Rear Turnback',
    hint: 'Reverses via rear turnback siding (also serves intermediate short-turns); no overtaking.'
  }
};

const ROLLING_STOCK_LABEL_EN: Record<Exclude<ProRollingStockCode, 'custom'>, string> = {
  '4B': '4B (Light rail / 4-car Type B)',
  '6B': '6B (Standard metro / 6-car Type B)',
  '6A': '6A (High-capacity / 6-car Type A)',
  '8A': '8A (Ultra-capacity / 8-car Type A)',
  '4D': '4D (Regional express / 4-car Type D)',
  '8D': '8D (Regional express / 8-car Type D)'
};

export function getServiceCategoryLabel(cat: ProServiceCategory, lang: ProLanguage): string {
  return lang === 'en-US' ? SERVICE_CATEGORY_LABEL_EN[cat] : SERVICE_CATEGORY_LABEL[cat];
}

export function getServiceCategoryShortLabel(cat: ProServiceCategory, lang: ProLanguage): string {
  if (lang === 'en-US') return SERVICE_CATEGORY_SHORT_EN[cat];
  return SERVICE_CATEGORY_LABEL[cat].split(' / ')[0];
}

export function getTurnbackModeLabel(mode: ProTurnbackMode, lang: ProLanguage): string {
  return lang === 'en-US' ? TURNBACK_MODE_LABEL_EN[mode] : TURNBACK_MODE_LABEL[mode];
}

export function getDistanceSourceLabel(source: DistanceSource, lang: ProLanguage): string {
  if (lang === 'en-US') return DISTANCE_SOURCE_LABEL_EN[source];
  const zh: Record<DistanceSource, string> = {
    override: '手填',
    line_total: '全长标定',
    geo: '经纬度',
    canvas_scale: '示意估算'
  };
  return zh[source];
}

export function getStationTypeInfo(type: ProStationType, lang: ProLanguage) {
  if (lang === 'en-US') return STATION_TYPE_EN[type];
  const tpl = STATION_TYPE_TEMPLATES[type];
  return { label: tpl.label, shortLabel: tpl.shortLabel, hint: tpl.hint };
}

export function getStationDisplayLabel(
  type: ProStationType,
  turnback: ProTurnbackMode,
  lang: ProLanguage
): string {
  const base = getStationTypeInfo(type, lang).label;
  if (turnback !== 'none' && STATION_TYPE_TEMPLATES[type].turnback !== turnback) {
    return `${base} · ${getTurnbackModeLabel(turnback, lang)}`;
  }
  return base;
}

export function getRollingStockLabel(code: ProRollingStockCode, lang: ProLanguage): string {
  if (code === 'custom') return lang === 'en-US' ? 'Custom parameters' : '自定义参数';
  return lang === 'en-US' ? ROLLING_STOCK_LABEL_EN[code] : ROLLING_STOCK_PRESETS[code].label;
}

const BADGE_CODE_EN_MAP: Record<string, string> = {
  普通: 'LOC',
  各停: 'LOC',
  快车: 'EXP',
  急行: 'EXP',
  快速: 'RAP',
  准急: 'SEM',
  直达: 'LTD',
  特急: 'LTD',
  区间: 'SHT',
  环行: 'LOP',
  直通: 'THR',
  跨线: 'THR'
};

export function localizeTrainBadgeCode(code: string, lang: ProLanguage): string {
  if (lang !== 'en-US') return code.slice(0, 2);
  const mapped = BADGE_CODE_EN_MAP[code.trim()];
  if (mapped) return mapped;
  return code.slice(0, 3).toUpperCase();
}

const STATION_ROLE_ZH: Record<ProStationRole, string> = {
  auto: '自动推断',
  cbd: 'CBD 就业核心',
  residential: '大型居住区',
  hub: '对外交通枢纽',
  commercial: '商圈文旅中心',
  suburban: '郊区普通站'
};

const STATION_ROLE_EN: Record<ProStationRole, string> = {
  auto: 'Auto-inferred',
  cbd: 'CBD / Jobs Core',
  residential: 'Residential Belt',
  hub: 'Major Transit Hub',
  commercial: 'Commercial / Leisure',
  suburban: 'Suburban / Local'
};

export function getStationRoleLabel(role: ProStationRole, lang: ProLanguage): string {
  return lang === 'en-US' ? STATION_ROLE_EN[role] : STATION_ROLE_ZH[role];
}

export function getRidershipScenarioLabel(scenario: ProRidershipScenario, lang: ProLanguage): string {
  if (lang === 'en-US') {
    return scenario === 'am_peak' ? 'AM Peak' : scenario === 'pm_peak' ? 'PM Peak' : 'Off-Peak';
  }
  return scenario === 'am_peak' ? '早高峰' : scenario === 'pm_peak' ? '晚高峰' : '全天平峰';
}

export function getRidershipOverlayLabel(mode: ProRidershipOverlayMode, lang: ProLanguage): string {
  if (lang === 'en-US') {
    if (mode === 'load_factor') return 'Load Factor';
    if (mode === 'flow_band') return 'Flow Band';
    if (mode === 'station_bubble') return 'Station Bubbles';
    if (mode === 'ab_diff') return 'A/B Diff';
    return 'Off';
  }
  if (mode === 'load_factor') return '满载率热力';
  if (mode === 'flow_band') return '断面流量带';
  if (mode === 'station_bubble') return '车站气泡';
  if (mode === 'ab_diff') return '方案对比 (A→B)';
  return '关闭叠层';
}

export function getDemandZoneKindLabel(kind: ProDemandZoneKind, lang: ProLanguage): string {
  if (lang === 'en-US') {
    if (kind === 'residential') return 'Residential';
    if (kind === 'employment') return 'Employment / CBD';
    return 'Transit Hub';
  }
  if (kind === 'residential') return '居住人口区';
  if (kind === 'employment') return '就业 / CBD';
  return '交通枢纽核';
}
