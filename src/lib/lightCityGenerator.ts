// 轻城市（Light City）参数化架空地貌生成器与实景城市矢量数据包（按需懒加载）

import {
  LightCityArchetype,
  LightCityFeature,
  LightCityPoint,
  LightCitySettings,
  Station
} from '../types';
import { LONDON_LIGHT_CITY_DATA, PackedRealCityLightCityData } from './londonLightCityData';
import { TOKYO_LIGHT_CITY_DATA } from './tokyoLightCityData';
import { PARIS_LIGHT_CITY_DATA } from './parisLightCityData';
import { NEWYORK_LIGHT_CITY_DATA } from './newyorkLightCityData';
import { SHANGHAI_LIGHT_CITY_DATA } from './shanghaiLightCityData';
import { SHANGHAI_WIDE_LIGHT_CITY_DATA } from './shanghaiWideLightCityData';

const REAL_CITY_PACKS: Partial<Record<LightCityArchetype, PackedRealCityLightCityData>> = {
  shanghai_wide: SHANGHAI_WIDE_LIGHT_CITY_DATA,
  london: LONDON_LIGHT_CITY_DATA,
  tokyo: TOKYO_LIGHT_CITY_DATA,
  paris: PARIS_LIGHT_CITY_DATA,
  newyork: NEWYORK_LIGHT_CITY_DATA,
  shanghai: SHANGHAI_LIGHT_CITY_DATA
};


export interface LightCityArchetypeMeta {
  id: LightCityArchetype;
  zh: string;
  en: string;
  hintZh: string;
  hintEn: string;
}

export const LIGHT_CITY_ARCHETYPES: LightCityArchetypeMeta[] = [
  {
    id: 'shanghai_wide',
    zh: '上海全域（市域宏观）',
    en: 'Greater Shanghai (City-Wide)',
    hintZh: '长江口与杭州湾岸线 + 黄浦江全段/滴水湖/淀山湖 + 高速环放骨干（适合完整线网）',
    hintEn: 'Yangtze Estuary & Hangzhou Bay, full Huangpu, Dishui Lake & expressway rings'
  },
  {
    id: 'london',
    zh: '伦敦实景（精细街网）',
    en: 'London (Detailed Grid)',
    hintZh: '真实泰晤士河曲流 + 金丝雀船坞 + 皇家公园群 + 三级实景街网',
    hintEn: 'Real River Thames, Canary Wharf docks, Royal Parks & 3-tier street grid'
  },
  {
    id: 'tokyo',
    zh: '东京实景（精细街网）',
    en: 'Tokyo (Detailed Grid)',
    hintZh: '真实东京湾与台场丰洲群岛 + 皇居护城河与隅田川 + 首都高山手三级街网',
    hintEn: 'Tokyo Bay, Odaiba & Toyosu islands, Imperial moat, Sumida & 3-tier grid'
  },
  {
    id: 'paris',
    zh: '巴黎实景（精细街网）',
    en: 'Paris (Detailed Grid)',
    hintZh: '真实塞纳河大曲流与西岱岛 + 布洛涅/文森森林 + 奥斯曼星形放射街网',
    hintEn: 'La Seine loop, Île de la Cité, twin royal woods & Haussmannian boulevards'
  },
  {
    id: 'newyork',
    zh: '纽约实景（精细街网）',
    en: 'New York (Detailed Grid)',
    hintZh: '真实哈德逊与东河港湾 + 曼哈顿中央公园 + 大道街格与跨河桥隧',
    hintEn: 'Hudson & East Rivers, Manhattan grid, Central Park & harbor islands'
  },
  {
    id: 'shanghai',
    zh: '上海主城（精细街网）',
    en: 'Central Shanghai (Detailed)',
    hintZh: '真实黄浦江陆家嘴大弯 + 苏州河百转汇流 + 内环高架与浦江两岸精细街网',
    hintEn: 'Huangpu Lujiazui bend, Suzhou Creek, Fuxing Island & Puxi-Pudong grid'
  },
  {
    id: 'river',
    zh: '穿城大江',
    en: 'Grand River',
    hintZh: '蜿蜒主江 + 江心洲 + 两岸城区与跨江干道',
    hintEn: 'Meandering river, mid-stream island & twin banks'
  },
  {
    id: 'confluence',
    zh: '两江交汇',
    en: 'Twin Confluence',
    hintZh: 'Y 字双水系汇流，天然三镇半岛格局',
    hintEn: 'Y-shaped river confluence forming three boroughs'
  },
  {
    id: 'bay',
    zh: '海湾半岛',
    en: 'Harbor & Bay',
    hintZh: '曲折海岸线 + 主城半岛 + 对岸新城与空港岛',
    hintEn: 'Peninsula core, across-strait city & offshore island'
  },
  {
    id: 'ring',
    zh: '平原环城',
    en: 'Ring Metropolis',
    hintZh: '中轴对称 + 多重环路放射干道 + 护城水系',
    hintEn: 'Concentric ring expressways & radial boulevards'
  },
  {
    id: 'delta',
    zh: '水网三角洲',
    en: 'River Delta',
    hintZh: '多支流分叉入海与冲积沙洲 + 多组团中心',
    hintEn: 'Braided estuary channels & alluvial islands'
  },
  {
    id: 'lake',
    zh: '依山环湖',
    en: 'Lakeside Greenbelt',
    hintZh: '中心大湖 + 湖心岛 + 生态山体绿廊与环湖城',
    hintEn: 'Central lake, scenic hills & crescent urban belt'
  },
  {
    id: 'custom',
    zh: '空白造景',
    en: 'Blank Sculpt',
    hintZh: '清空预设，完全用地形画笔手绘专属城市',
    hintEn: 'Start clean and hand-craft rivers, parks & roads'
  }
];

function mulberry32(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

function rotatePt(pt: LightCityPoint, cx: number, cy: number, rad: number): LightCityPoint {
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = pt.x - cx;
  const dy = pt.y - cy;
  return {
    x: r1(cx + dx * cos - dy * sin),
    y: r1(cy + dx * sin + dy * cos)
  };
}

function makeOrganicBlob(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rotRad: number,
  rand: () => number,
  vertexCount = 10,
  wobble = 0.16
): LightCityPoint[] {
  const pts: LightCityPoint[] = [];
  const phase1 = rand() * Math.PI * 2;
  const phase2 = rand() * Math.PI * 2;
  for (let i = 0; i < vertexCount; i += 1) {
    const theta = (i / vertexCount) * Math.PI * 2;
    const mod =
      1 +
      wobble * Math.sin(theta * 2 + phase1) +
      wobble * 0.55 * Math.cos(theta * 3 + phase2) +
      (rand() - 0.5) * wobble * 0.6;
    const local = {
      x: cx + Math.cos(theta) * rx * mod,
      y: cy + Math.sin(theta) * ry * mod
    };
    pts.push(rotatePt(local, cx, cy, rotRad));
  }
  return pts;
}

/**
 * 将控制点采样为平滑开放 Catmull-Rom 样条曲线（返回扁平坐标数组 [x0, y0, x1, y1, ...]）
 */

const CORE_NAMES_ZH = ['老城中心', '中枢区', '鼓楼区', '人民广场', '万象城芯', '内城区'];
const NEW_TOWN_NAMES_ZH = ['滨江新区', '科学城', '金融湾', '空港新城', '东湖高新', '海湾新区', '南岸新城', '北辰新区'];
const SUB_NAMES_ZH = ['大学城', '高铁商务区', '西苑片区', '望江坊', '云谷科技园', '国际会展湾', '青林片区'];
const PARK_NAMES_ZH = ['中央绿洲', '翠微山公园', '滨水森林公园', '白鹭洲湿地', '西山植物园'];
const RIVER_NAMES_ZH = ['清澜江', '云川河', '沧澜江', '玉带河', '澄江', '星澜河'];
const BAY_NAMES_ZH = ['东澜湾', '镜湖', '星海湾', '云梦泽', '晴川湾'];

function pickFrom<T>(arr: T[], rand: () => number, used?: Set<T>): T {
  for (let tries = 0; tries < 8; tries += 1) {
    const item = arr[Math.floor(rand() * arr.length) % arr.length];
    if (!used || !used.has(item)) {
      used?.add(item);
      return item;
    }
  }
  return arr[Math.floor(rand() * arr.length) % arr.length];
}

export function inferNetworkViewportFrame(stations: Station[]): { cx: number; cy: number; span: number } {
  if (stations.length >= 2) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    stations.forEach((s) => {
      minX = Math.min(minX, s.x);
      minY = Math.min(minY, s.y);
      maxX = Math.max(maxX, s.x);
      maxY = Math.max(maxY, s.y);
    });
    const w = maxX - minX;
    const h = maxY - minY;
    return {
      cx: r1((minX + maxX) / 2),
      cy: r1((minY + maxY) / 2),
      span: Math.max(1200, Math.min(4200, Math.max(w, h) * 1.45))
    };
  }
  if (stations.length === 1) {
    return { cx: r1(stations[0].x), cy: r1(stations[0].y), span: 1600 };
  }
  return { cx: 760, cy: 470, span: 1600 };
}

/**
 * 基于原型与随机种子生成完整架空轻城市要素列表
 */
export function generateLightCity(params: {
  archetype: LightCityArchetype;
  seed?: number;
  stations?: Station[];
  language?: 'zh-CN' | 'en-US';
}): LightCitySettings {
  const seed = params.seed ?? Math.floor(100000 + Math.random() * 899999);
  const rand = mulberry32(seed);
  const { cx, cy, span } = inferNetworkViewportFrame(params.stations || []);
  const s = span / 1600;
  const isEn = params.language === 'en-US';
  const usedNames = new Set<string>();
  const features: LightCityFeature[] = [];
  let seq = 1;
  const nextId = (prefix: string) => `${prefix}_${seed % 10000}_${seq++}`;

  const baseAngle = (rand() - 0.5) * 0.72; // 适度旋转，让每次换城走向自然不同
  const tr = (dx: number, dy: number): LightCityPoint =>
    rotatePt({ x: cx + dx * s, y: cy + dy * s }, cx, cy, baseAngle);

  if (params.archetype === 'custom') {
    return {
      theme: 'paper-grey',
      archetype: 'custom',
      seed,
      opacity: 1,
      layerVisibility: { zones: true, water: true, roads: true, labels: true },
      features: []
    };
  }

  const realPack = REAL_CITY_PACKS[params.archetype];
  if (realPack) {
    const packBaseSpan = realPack.baseSpan || 1600;
    const rs = (params.stations?.length ?? 0) >= 2 ? Math.max(0.75, span / packBaseSpan) : 1;
    const unpackPts = (flat: number[]): LightCityPoint[] => {
      const pts: LightCityPoint[] = [];
      for (let i = 0; i < flat.length - 1; i += 2) {
        pts.push({ x: r1(cx + flat[i] * rs), y: r1(cy + flat[i + 1] * rs) });
      }
      return pts;
    };

    realPack.urbanZones.forEach((flat) => {
      const points = unpackPts(flat);
      if (points.length >= 3) {
        features.push({ id: nextId('zone'), type: 'zone', kind: 'urban', points });
      }
    });
    realPack.parks.forEach((flat) => {
      const points = unpackPts(flat);
      if (points.length >= 3) {
        features.push({ id: nextId('park'), type: 'zone', kind: 'park', points });
      }
    });
    realPack.waters.forEach((flat) => {
      const points = unpackPts(flat);
      if (points.length >= 3) {
        features.push({ id: nextId('water'), type: 'waterArea', points });
      }
    });
    (realPack.islands || []).forEach((flat) => {
      const points = unpackPts(flat);
      if (points.length >= 3) {
        features.push({ id: nextId('island'), type: 'zone', kind: 'island', points });
      }
    });
    realPack.rivers.forEach((rv) => {
      const points = unpackPts(rv.p);
      if (points.length >= 2) {
        features.push({
          id: nextId('river'),
          type: 'river',
          width: r1(Math.max(3.5, rv.w * rs)),
          points
        });
      }
    });
    // 按 街巷 -> 主干道 -> 快速路 顺序叠置，使高等级干道在双遍交叉融合中自然处于顶层
    realPack.streets.forEach((flat) => {
      const points = unpackPts(flat);
      if (points.length >= 2) {
        features.push({ id: nextId('st'), type: 'road', kind: 'street', points });
      }
    });
    realPack.arterial.forEach((flat) => {
      const points = unpackPts(flat);
      if (points.length >= 2) {
        features.push({ id: nextId('art'), type: 'road', kind: 'arterial', points });
      }
    });
    realPack.express.forEach((flat) => {
      const points = unpackPts(flat);
      if (points.length >= 2) {
        features.push({ id: nextId('exp'), type: 'road', kind: 'express', points });
      }
    });
    realPack.labels.forEach((lbl) => {
      features.push({
        id: nextId('lbl'),
        type: 'label',
        kind: lbl.kind,
        x: r1(cx + lbl.x * rs),
        y: r1(cy + lbl.y * rs),
        text: isEn ? lbl.en : lbl.zh
      });
    });

    return {
      theme: 'paper-grey',
      archetype: params.archetype,
      seed,
      opacity: 1,
      layerVisibility: {
        zones: true,
        water: true,
        roads: true,
        labels: true
      },
      features
    };
  }

  if (params.archetype === 'river') {
    // 1. 两岸建成区与滨江绿地
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'urban',
      points: makeOrganicBlob(cx - 40 * s, cy - 210 * s, 460 * s, 230 * s, baseAngle, rand, 12, 0.14)
    });
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'urban',
      points: makeOrganicBlob(cx + 60 * s, cy + 215 * s, 430 * s, 210 * s, baseAngle, rand, 12, 0.15)
    });
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'park',
      points: makeOrganicBlob(cx - 340 * s, cy - 110 * s, 145 * s, 95 * s, baseAngle + 0.3, rand, 9, 0.16)
    });
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'park',
      points: makeOrganicBlob(cx + 350 * s, cy + 125 * s, 155 * s, 100 * s, baseAngle - 0.2, rand, 9, 0.16)
    });

    // 2. 蜿蜒主江 + 支流 + 江心洲
    const bendAmp = (110 + rand() * 75) * (rand() > 0.5 ? 1 : -1);
    const riverPts = [
      tr(-1050, -90 + (rand() - 0.5) * 140),
      tr(-540, -bendAmp),
      tr(-90, bendAmp * 0.45),
      tr(360, -bendAmp * 0.65),
      tr(1050, 75 + (rand() - 0.5) * 140)
    ];
    features.push({
      id: nextId('river'),
      type: 'river',
      width: Math.round((86 + rand() * 24) * s),
      points: riverPts
    });
    features.push({
      id: nextId('river'),
      type: 'river',
      width: Math.round(32 * s),
      points: [tr(-240, -680), tr(-170, -320), riverPts[2]]
    });
    // 江心洲（叠在主江宽段上）
    const midRiver = riverPts[2];
    features.push({
      id: nextId('island'),
      type: 'zone',
      kind: 'island',
      points: makeOrganicBlob(midRiver.x + 85 * s, midRiver.y - 12 * s, 86 * s, 24 * s, baseAngle - 0.15, rand, 8, 0.1)
    });

    // 3. 环城与跨江干道骨架
    const ringPts = makeOrganicBlob(cx + 10 * s, cy + 5 * s, 360 * s, 290 * s, baseAngle, rand, 8, 0.06);
    features.push({ id: nextId('road'), type: 'road', kind: 'express', closed: true, points: ringPts });
    features.push({
      id: nextId('road'),
      type: 'road',
      kind: 'express',
      points: [tr(-720, -290), tr(-210, -180), tr(190, -165), tr(720, -240)]
    });
    features.push({
      id: nextId('road'),
      type: 'road',
      kind: 'arterial',
      points: [tr(-180, -560), tr(-120, -180), tr(-60, 190), tr(-20, 560)]
    });
    features.push({
      id: nextId('road'),
      type: 'road',
      kind: 'arterial',
      points: [tr(210, -520), tr(185, -140), tr(215, 220), tr(290, 560)]
    });
    features.push({
      id: nextId('road'),
      type: 'road',
      kind: 'arterial',
      points: [tr(-680, 240), tr(-140, 210), tr(260, 225), tr(700, 310)]
    });

    // 4. 克制水印地名
    const pNorth = tr(-30, -230);
    const pSouth = tr(80, 245);
    const pWest = tr(-370, -120);
    const pEast = tr(420, -195);
    const pRiver = tr(-430, -bendAmp * 0.72);
    features.push({
      id: nextId('lbl'),
      type: 'label',
      kind: 'district',
      x: pNorth.x,
      y: pNorth.y,
      text: isEn ? 'OLD TOWN' : pickFrom(CORE_NAMES_ZH, rand, usedNames)
    });
    features.push({
      id: nextId('lbl'),
      type: 'label',
      kind: 'district',
      x: pSouth.x,
      y: pSouth.y,
      text: isEn ? 'SOUTH BANK' : pickFrom(NEW_TOWN_NAMES_ZH, rand, usedNames)
    });
    features.push({
      id: nextId('lbl'),
      type: 'label',
      kind: 'subdistrict',
      x: pWest.x,
      y: pWest.y,
      text: isEn ? 'GREEN PARK' : pickFrom(PARK_NAMES_ZH, rand, usedNames)
    });
    features.push({
      id: nextId('lbl'),
      type: 'label',
      kind: 'subdistrict',
      x: pEast.x,
      y: pEast.y,
      text: isEn ? 'TECH HUB' : pickFrom(SUB_NAMES_ZH, rand, usedNames)
    });
    features.push({
      id: nextId('lbl'),
      type: 'label',
      kind: 'water',
      x: pRiver.x,
      y: pRiver.y,
      text: isEn ? 'GRAND RIVER' : pickFrom(RIVER_NAMES_ZH, rand, usedNames)
    });
  } else if (params.archetype === 'confluence') {
    // 两江交汇（三镇格局）
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'urban',
      points: makeOrganicBlob(cx - 250 * s, cy - 170 * s, 300 * s, 210 * s, baseAngle, rand, 10, 0.14)
    });
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'urban',
      points: makeOrganicBlob(cx - 230 * s, cy + 210 * s, 280 * s, 195 * s, baseAngle, rand, 10, 0.14)
    });
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'urban',
      points: makeOrganicBlob(cx + 270 * s, cy + 15 * s, 330 * s, 280 * s, baseAngle, rand, 11, 0.14)
    });
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'park',
      points: makeOrganicBlob(cx + 430 * s, cy - 190 * s, 165 * s, 115 * s, baseAngle, rand, 9, 0.18)
    });

    const meet = tr(30, 10);
    features.push({
      id: nextId('river'),
      type: 'river',
      width: Math.round(92 * s),
      points: [tr(-920, 480), tr(-380, 210), meet, tr(460, -140), tr(980, -340)]
    });
    features.push({
      id: nextId('river'),
      type: 'river',
      width: Math.round(56 * s),
      points: [tr(-920, -410), tr(-410, -165), meet]
    });

    const ringPts = makeOrganicBlob(cx + 10 * s, cy + 10 * s, 370 * s, 300 * s, baseAngle, rand, 8, 0.05);
    features.push({ id: nextId('road'), type: 'road', kind: 'express', closed: true, points: ringPts });
    features.push({
      id: nextId('road'),
      type: 'road',
      kind: 'arterial',
      points: [tr(-620, -15), tr(-150, 0), tr(280, 25), tr(690, 65)]
    });
    features.push({
      id: nextId('road'),
      type: 'road',
      kind: 'arterial',
      points: [tr(-240, -520), tr(-210, -160), tr(-195, 220), tr(-180, 540)]
    });

    const b1 = tr(-280, -175);
    const b2 = tr(-255, 235);
    const b3 = tr(285, 45);
    const w1 = tr(390, -115);
    features.push({ id: nextId('lbl'), type: 'label', kind: 'district', x: b1.x, y: b1.y, text: isEn ? 'NORTH BOROUGH' : '江北主城' });
    features.push({ id: nextId('lbl'), type: 'label', kind: 'district', x: b2.x, y: b2.y, text: isEn ? 'WEST PENINSULA' : '西岸新镇' });
    features.push({ id: nextId('lbl'), type: 'label', kind: 'district', x: b3.x, y: b3.y, text: isEn ? 'EAST METROPOLIS' : '东岸核心区' });
    features.push({ id: nextId('lbl'), type: 'label', kind: 'water', x: w1.x, y: w1.y, text: isEn ? 'CONFLUENCE' : pickFrom(RIVER_NAMES_ZH, rand, usedNames) });
  } else if (params.archetype === 'bay') {
    // 海湾半岛 + 对岸 + 离岛
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'urban',
      points: makeOrganicBlob(cx - 210 * s, cy - 30 * s, 390 * s, 320 * s, baseAngle, rand, 12, 0.14)
    });
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'park',
      points: makeOrganicBlob(cx - 460 * s, cy - 220 * s, 170 * s, 130 * s, baseAngle, rand, 9, 0.18)
    });

    // 东侧大海湾面
    const bayPoly: LightCityPoint[] = [
      tr(190, -850),
      tr(130, -460),
      tr(40, -180),
      tr(165, 40),
      tr(-20, 260),
      tr(150, 520),
      tr(240, 850),
      tr(1180, 850),
      tr(1180, -850)
    ];
    features.push({ id: nextId('water'), type: 'waterArea', points: bayPoly });
    // 入海河流
    features.push({
      id: nextId('river'),
      type: 'river',
      width: Math.round(48 * s),
      points: [tr(-920, 95), tr(-430, 55), tr(90, 20)]
    });
    // 海湾空港离岛 + 对岸半岛陆地
    features.push({
      id: nextId('island'),
      type: 'zone',
      kind: 'island',
      points: makeOrganicBlob(tr(460, -80).x, tr(460, -80).y, 175 * s, 110 * s, baseAngle + 0.25, rand, 10, 0.13)
    });
    features.push({
      id: nextId('island'),
      type: 'zone',
      kind: 'island',
      points: makeOrganicBlob(tr(520, 270).x, tr(520, 270).y, 130 * s, 72 * s, baseAngle - 0.1, rand, 8, 0.08)
    });

    features.push({
      id: nextId('road'),
      type: 'road',
      kind: 'express',
      points: [tr(-240, -560), tr(-90, -240), tr(-40, 30), tr(-110, 310), tr(-180, 560)]
    });
    features.push({
      id: nextId('road'),
      type: 'road',
      kind: 'express',
      points: [tr(-640, -60), tr(-210, -45), tr(90, -55), tr(455, -80)]
    });
    features.push({
      id: nextId('road'),
      type: 'road',
      kind: 'arterial',
      points: [tr(455, -80), tr(495, 110), tr(520, 270)]
    });

    const pMain = tr(-240, -85);
    const pIsl1 = tr(460, -80);
    const pIsl2 = tr(520, 270);
    const pBay = tr(285, 135);
    features.push({ id: nextId('lbl'), type: 'label', kind: 'district', x: pMain.x, y: pMain.y, text: isEn ? 'HARBOR CORE' : '海湾主城' });
    features.push({ id: nextId('lbl'), type: 'label', kind: 'district', x: pIsl1.x, y: pIsl1.y, text: isEn ? 'EAST ISLAND' : '东屿新城' });
    features.push({ id: nextId('lbl'), type: 'label', kind: 'subdistrict', x: pIsl2.x, y: pIsl2.y, text: isEn ? 'AIRPORT ISL.' : '空港人工岛' });
    features.push({ id: nextId('lbl'), type: 'label', kind: 'water', x: pBay.x, y: pBay.y, text: isEn ? 'AZURE BAY' : pickFrom(BAY_NAMES_ZH, rand, usedNames) });
  } else if (params.archetype === 'ring') {
    // 平原环城（多重环线 + 中轴放射）
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'urban',
      points: makeOrganicBlob(cx, cy, 480 * s, 410 * s, 0, rand, 14, 0.08)
    });
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'park',
      points: makeOrganicBlob(cx, cy - 55 * s, 110 * s, 85 * s, 0, rand, 8, 0.09)
    });
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'park',
      points: makeOrganicBlob(cx - 330 * s, cy - 290 * s, 150 * s, 105 * s, 0.2, rand, 9, 0.14)
    });

    features.push({
      id: nextId('river'),
      type: 'river',
      width: Math.round(34 * s),
      points: [
        { x: r1(cx - 940 * s), y: r1(cy - 310 * s) },
        { x: r1(cx - 340 * s), y: r1(cy - 190 * s) },
        { x: r1(cx + 180 * s), y: r1(cy + 210 * s) },
        { x: r1(cx + 940 * s), y: r1(cy + 340 * s) }
      ]
    });

    // 二环、三环、四环
    [
      { rx: 165 * s, ry: 145 * s, kind: 'arterial' as const },
      { rx: 315 * s, ry: 270 * s, kind: 'express' as const },
      { rx: 495 * s, ry: 415 * s, kind: 'express' as const }
    ].forEach(({ rx, ry, kind }) => {
      const pts: LightCityPoint[] = [];
      for (let i = 0; i < 8; i += 1) {
        const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
        pts.push({ x: r1(cx + Math.cos(a) * rx), y: r1(cy + Math.sin(a) * ry) });
      }
      features.push({ id: nextId('road'), type: 'road', kind, closed: true, points: pts });
    });

    // 中轴十字与对角放射干道
    features.push({
      id: nextId('road'),
      type: 'road',
      kind: 'express',
      points: [
        { x: cx, y: r1(cy - 620 * s) },
        { x: cx, y: r1(cy + 620 * s) }
      ]
    });
    features.push({
      id: nextId('road'),
      type: 'road',
      kind: 'express',
      points: [
        { x: r1(cx - 760 * s), y: cy },
        { x: r1(cx + 760 * s), y: cy }
      ]
    });

    features.push({ id: nextId('lbl'), type: 'label', kind: 'district', x: cx, y: r1(cy + 35 * s), text: isEn ? 'CENTRAL CORE' : '内城核心' });
    features.push({ id: nextId('lbl'), type: 'label', kind: 'subdistrict', x: r1(cx + 365 * s), y: r1(cy - 210 * s), text: isEn ? 'EAST SUBCENTER' : '东部副中心' });
    features.push({ id: nextId('lbl'), type: 'label', kind: 'subdistrict', x: r1(cx - 360 * s), y: r1(cy + 225 * s), text: isEn ? 'WEST HUB' : '西站枢纽区' });
  } else if (params.archetype === 'delta') {
    // 水网三角洲
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'urban',
      points: makeOrganicBlob(cx - 240 * s, cy - 40 * s, 340 * s, 290 * s, baseAngle, rand, 11, 0.15)
    });
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'urban',
      points: makeOrganicBlob(cx + 230 * s, cy - 170 * s, 260 * s, 175 * s, baseAngle, rand, 10, 0.15)
    });
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'park',
      points: makeOrganicBlob(cx + 120 * s, cy + 280 * s, 190 * s, 115 * s, baseAngle, rand, 9, 0.16)
    });

    const fork1 = tr(-260, -30);
    const fork2 = tr(80, 45);
    features.push({
      id: nextId('river'),
      type: 'river',
      width: Math.round(82 * s),
      points: [tr(-960, -140), tr(-560, -85), fork1, fork2, tr(520, 140), tr(980, 260)]
    });
    features.push({
      id: nextId('river'),
      type: 'river',
      width: Math.round(52 * s),
      points: [fork1, tr(70, -165), tr(510, -240), tr(980, -310)]
    });
    features.push({
      id: nextId('river'),
      type: 'river',
      width: Math.round(44 * s),
      points: [fork2, tr(290, 260), tr(680, 480)]
    });

    features.push({
      id: nextId('road'),
      type: 'road',
      kind: 'express',
      points: [tr(-620, -240), tr(-180, -110), tr(230, -155), tr(660, -180)]
    });
    features.push({
      id: nextId('road'),
      type: 'road',
      kind: 'express',
      points: [tr(-320, -480), tr(-240, -60), tr(-120, 260), tr(60, 520)]
    });
    features.push({
      id: nextId('road'),
      type: 'road',
      kind: 'arterial',
      points: [tr(190, -420), tr(180, -60), tr(240, 210), tr(320, 490)]
    });

    const d1 = tr(-320, -60);
    const d2 = tr(140, -65);
    const d3 = tr(260, -210);
    features.push({ id: nextId('lbl'), type: 'label', kind: 'district', x: d1.x, y: d1.y, text: isEn ? 'OLD DELTA' : '西关老城' });
    features.push({ id: nextId('lbl'), type: 'label', kind: 'subdistrict', x: d2.x, y: d2.y, text: isEn ? 'CENTRAL ISLAND' : '珠洲金融岛' });
    features.push({ id: nextId('lbl'), type: 'label', kind: 'district', x: d3.x, y: d3.y, text: isEn ? 'NORTH PORT' : '北岸科创新城' });
  } else {
    // lake: 依山环湖
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'urban',
      points: makeOrganicBlob(cx - 210 * s, cy + 20 * s, 340 * s, 350 * s, baseAngle, rand, 12, 0.14)
    });
    features.push({
      id: nextId('zone'),
      type: 'zone',
      kind: 'park',
      points: makeOrganicBlob(cx + 390 * s, cy - 150 * s, 210 * s, 260 * s, baseAngle + 0.2, rand, 11, 0.18)
    });

    const lakeCenter = tr(155, 20);
    features.push({
      id: nextId('water'),
      type: 'waterArea',
      points: makeOrganicBlob(lakeCenter.x, lakeCenter.y, 255 * s, 215 * s, baseAngle, rand, 12, 0.15)
    });
    features.push({
      id: nextId('island'),
      type: 'zone',
      kind: 'island',
      points: makeOrganicBlob(lakeCenter.x + 35 * s, lakeCenter.y - 25 * s, 52 * s, 36 * s, baseAngle, rand, 8, 0.12)
    });
    features.push({
      id: nextId('river'),
      type: 'river',
      width: Math.round(36 * s),
      points: [tr(-900, -320), tr(-420, -180), lakeCenter]
    });

    const lakeRing = makeOrganicBlob(lakeCenter.x - 40 * s, lakeCenter.y, 330 * s, 285 * s, baseAngle, rand, 10, 0.08);
    features.push({ id: nextId('road'), type: 'road', kind: 'express', closed: true, points: lakeRing });
    features.push({
      id: nextId('road'),
      type: 'road',
      kind: 'arterial',
      points: [tr(-680, 40), tr(-250, 25), tr(-95, 15)]
    });
    features.push({
      id: nextId('road'),
      type: 'road',
      kind: 'arterial',
      points: [tr(-240, -520), tr(-230, 20), tr(-210, 520)]
    });

    const lCity = tr(-265, 55);
    const lPark = tr(415, -165);
    features.push({ id: nextId('lbl'), type: 'label', kind: 'district', x: lCity.x, y: lCity.y, text: isEn ? 'LAKESIDE CORE' : '湖西主城' });
    features.push({ id: nextId('lbl'), type: 'label', kind: 'subdistrict', x: lPark.x, y: lPark.y, text: isEn ? 'SCENIC HILLS' : '东山生态绿廊' });
    features.push({ id: nextId('lbl'), type: 'label', kind: 'water', x: lakeCenter.x, y: lakeCenter.y + 40 * s, text: isEn ? 'MIRROR LAKE' : pickFrom(BAY_NAMES_ZH, rand, usedNames) });
  }

  return {
    theme: 'paper-grey',
    archetype: params.archetype,
    seed,
    opacity: 1,
    layerVisibility: {
      zones: true,
      water: true,
      roads: true,
      labels: true
    },
    features
  };
}

