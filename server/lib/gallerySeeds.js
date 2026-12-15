// 官方真实全网（中国高铁含港澳台、重庆、成都、巴黎、伦敦、东京、北京、大湾区、上海、纽约）与六份手工设计的架空城市线网，封面与预览均由同一份几何生成。

const chinaHsrFullSeed = require('./chinaHsrGallerySeed.json');
const chongqingFullSeed = require('./chongqingGallerySeed.json');
const chengduFullSeed = require('./chengduGallerySeed.json');
const parisFullSeed = require('./parisGallerySeed.json');
const tokyoFullSeed = require('./tokyoGallerySeed.json');
const beijingFullSeed = require('./beijingGallerySeed.json');
const gbaFullSeed = require('./gbaGallerySeed.json');
const shanghaiFullSeed = require('./shanghaiGallerySeed.json');
const newyorkFullSeed = require('./newyorkGallerySeed.json');
const londonFullSeed = require('./londonGallerySeed.json');

const pts = (list) => list.map(([x, y]) => ({ x, y }));

/**
 * 构建一份结构规整、全站独立命名、支持轻城市底图与编年史演示视频的架空城市示例。
 */
function buildFictionalCity(spec) {
  const {
    id,
    title,
    description,
    city = '',
    dark = false,
    cityStyle = 'standard',
    cornerRadius = 22,
    coverCrop = { zoom: 1.05, x: 0, y: 0 },
    lightCity,
    stations: stationSpecs,
    lines: lineSpecs,
    videoTitle,
    videoSubtitle
  } = spec;

  const stationMap = new Map();
  const stations = Object.entries(stationSpecs).map(([key, def]) => {
    const [x, y, name, labelPosition = 'auto'] = def;
    const stationId = `${id}-${key}`;
    const st = { id: stationId, name, x, y, labelPosition };
    stationMap.set(key, st);
    return st;
  });

  const sections = [];
  const lines = [];
  const videoSegments = [];

  lineSpecs.forEach((lineSpec, lineIdx) => {
    const lineId = `${id}-l${lineIdx + 1}`;
    const rawStops = lineSpec.stops;
    const isLoop = rawStops.length >= 4 && rawStops[0] === rawStops[rawStops.length - 1];
    const uniqueKeys = isLoop ? rawStops.slice(0, -1) : rawStops;
    const stationIds = uniqueKeys.map((k) => {
      const st = stationMap.get(k);
      if (!st) throw new Error(`gallerySeeds[${id}]: unknown station "${k}" on line "${lineSpec.name}"`);
      return st.id;
    });

    const sectionIds = [];
    const edgeCount = isLoop ? stationIds.length : stationIds.length - 1;
    for (let i = 0; i < edgeCount; i += 1) {
      const fromKey = uniqueKeys[i];
      const toKey = uniqueKeys[(i + 1) % stationIds.length];
      const startStationId = stationIds[i];
      const endStationId = stationIds[(i + 1) % stationIds.length];
      const sectionId = `${lineId}-e${i + 1}`;
      const wpList = lineSpec.waypoints && lineSpec.waypoints[`${fromKey}->${toKey}`];
      const edge = {
        id: sectionId,
        lineId,
        startStationId,
        endStationId,
        ...(wpList && wpList.length ? { waypoints: pts(wpList) } : {})
      };
      sections.push(edge);
      sectionIds.push(sectionId);
    }

    lines.push({
      id: lineId,
      name: lineSpec.name,
      color: lineSpec.color,
      stationIds,
      sectionIds
    });

    if (lineSpec.openDate) {
      const endIndex = isLoop ? Math.floor(stationIds.length / 2) : stationIds.length - 1;
      videoSegments.push({
        id: `${id}-v${lineIdx + 1}`,
        lineId,
        startStationId: stationIds[0],
        endStationId: stationIds[endIndex],
        openDate: lineSpec.openDate,
        phaseLabel: lineSpec.phaseLabel || `${lineSpec.name}开通运营`
      });
    }
  });

  const baseMap = lightCity
    ? {
        mode: 'light-city',
        amap: { center: [116.397428, 39.90923], zoom: 11, style: dark ? 'dark' : 'normal', coordSystem: 'wgs84' },
        lightCity: {
          theme: 'paper-grey',
          archetype: lightCity.archetype || 'river',
          seed: lightCity.seed || 2048,
          opacity: lightCity.opacity ?? (dark ? 0.92 : 0.96),
          layerVisibility: { zones: true, water: true, roads: true, labels: false },
          features: lightCity.features
        }
      }
    : {
        mode: 'plain',
        amap: { center: [116.397428, 39.90923], zoom: 11, style: dark ? 'dark' : 'normal', coordSystem: 'wgs84' }
      };

  return {
    id: `example-${id}`,
    title,
    description: `${description}\n这是可自由复制的架空设计示例，线路和站名均为虚构。`,
    category: 'fictional',
    coverCrop,
    city,
    author: { name: 'TransitCanvas 示例', avatar: '', official: true },
    allowFork: true,
    includeNotes: false,
    featured: true,
    example: true,
    snapshot: {
      lines,
      stations,
      sections,
      mapSettings: {
        mapStyle: 'dot-label',
        canvasTheme: dark ? 'dark' : 'light',
        cityStyle,
        showLineNameLabels: true,
        dotLabelStyle: {
          fontSize: 13,
          fontWeight: 700,
          color: dark ? '#f8fafc' : '#0f172a'
        },
        labelDensity: 'paper',
        cornerRadius,
        hideWaypoints: true,
        baseMap,
        ...(videoSegments.length
          ? {
              videoExport: {
                segments: videoSegments,
                title: videoTitle || title,
                subtitle: videoSubtitle || `${lines.length} 条线路 · ${stations.length} 座车站`,
                titleDurationSec: 3,
                aspectRatio: '16:9',
                resolution: '1080p',
                fps: 60,
                speedMultiplier: 1,
                cameraMode: 'gentle',
                unopenedStyle: 'hidden',
                dateMode: 'date',
                timelineMode: 'chronicle',
                showYearBadge: true,
                showLineLegend: true
              }
            }
          : {})
      }
    }
  };
}

// ==================== 1. 云川轨道交通线网（江城放射 + 完整内环） ====================
const yunchuanSeed = buildFictionalCity({
  id: 'yunchuan',
  title: '云川轨道交通线网',
  description: '八条线路沿云川江两岸展开：东西南北主轴交汇云川站，八边形内环串起鼓楼、江心洲与云川大学，空港快线直抵东岸 T2 航站楼。',
  city: '云川市',
  dark: false,
  cityStyle: 'standard',
  cornerRadius: 24,
  lightCity: {
    archetype: 'river',
    seed: 1021,
    features: [
      { id: 'yc_urban', type: 'zone', kind: 'urban', points: pts([[220,160],[1380,150],[1460,840],[180,860]]) },
      { id: 'yc_park_nw', type: 'zone', kind: 'park', points: pts([[60,60],[360,60],[320,240],[90,260]]) },
      { id: 'yc_park_mid', type: 'zone', kind: 'park', points: pts([[620,285],[785,285],[795,410],[615,410]]) },
      { id: 'yc_park_se', type: 'zone', kind: 'park', points: pts([[1120,730],[1460,720],[1490,940],[1100,920]]) },
      { id: 'yc_river', type: 'river', width: 78, points: pts([[-40,860],[220,780],[520,695],[775,585],[1050,435],[1350,275],[1680,120]]) },
      { id: 'yc_island', type: 'zone', kind: 'island', points: pts([[740,565],[830,520],[885,550],[820,610]]) },
      { id: 'yc_ring_road', type: 'road', kind: 'express', closed: true, points: pts([[380,220],[1120,220],[1220,380],[1220,720],[1080,840],[380,840],[260,700],[260,360]]) }
    ]
  },
  stations: {
    // 1号线（东西主轴 y=500）
    xijiao:   [100, 500, '西郊湿地', 'bottom'],
    cuiping:  [260, 500, '翠屏路', 'bottom'],
    shuyuan:  [440, 500, '书院门', 'top-left'],
    xiguan:   [570, 500, '西关广场', 'bottom'],
    yunchuan: [700, 500, '云川站', 'top-left'],
    gulou:    [860, 500, '鼓楼', 'top-left'],
    dongmen:  [1020, 500, '东门大街', 'top-right'],
    xiuchun:  [1180, 500, '绣春桥', 'bottom'],
    kechuang: [1340, 500, '科创园', 'top-right'],
    dongling: [1500, 500, '东岭新城', 'bottom'],
    // 2号线（南北主干 x=700）
    ycbei:    [700, 80,  '云川北站', 'right'],
    yuquan:   [700, 220, '玉泉路', 'top-right'],
    zhongyang:[700, 360, '中央公园', 'top-right'],
    wangjiang:[700, 650, '望江门', 'bottom-left'],
    nanguan:  [700, 790, '南关桥', 'right'],
    nankezhan:[700, 930, '南客站', 'right'],
    // 3号线（西北—东南）
    qinglin:  [160, 120, '青林谷', 'right'],
    fengqiao: [300, 240, '枫桥路', 'top-right'],
    beiyuan:  [440, 360, '北苑广场', 'top-left'],
    fuxue:    [570, 360, '府学街', 'top'],
    binjiang: [1020, 650, '滨江广场', 'bottom-right'],
    nanhu:    [1180, 790, '南湖公园', 'bottom'],
    jinrong:  [1340, 790, '金融港', 'bottom-right'],
    bailu:    [1500, 790, '白鹭湾', 'bottom'],
    // 4号线（西南—东北空港线）
    huagang:  [160, 860, '花港西', 'bottom'],
    xiyuan:   [300, 790, '西园', 'bottom'],
    chunxiao: [440, 790, '春晓路', 'bottom'],
    yudai:    [570, 725, '玉带桥', 'bottom-right'],
    ycda:     [1020, 360, '云川大学', 'top-right'],
    guanlan:  [1180, 220, '观澜阁', 'top-left'],
    dongan:   [1340, 220, '东岸高新', 'top'],
    konggang: [1500, 120, '空港T2', 'left'],
    // 5号线（北轴 + 东城纵轴）
    songlin:  [100, 360, '松林公园', 'top'],
    wenchang: [260, 360, '文昌街', 'top'],
    xingguang:[560, 220, '星光门', 'top-left'],
    bowuguan: [860, 220, '博物馆', 'top'],
    tiyu:     [1020, 220, '体育中心', 'top-right'],
    yunqiao:  [1340, 360, '云桥东', 'right'],
    huizhan:  [1340, 650, '会展中心', 'bottom-right'],
    // 6号线（南岸东西轴 y=650）
    nanshan:  [120, 650, '南山寺', 'bottom'],
    qiushi:   [280, 650, '秋实路', 'bottom'],
    hehua:    [440, 650, '荷花池', 'bottom-left'],
    jiangxin: [860, 650, '江心洲', 'bottom'],
    donghu:   [1180, 650, '东湖湿地', 'top'],
    haitang:  [1500, 650, '海棠湾', 'bottom'],
    // 7号线（东城纵线 x=1020）
    qingxi:   [1020, 80,  '清溪镇', 'right'],
    mingyue:  [1020, 790, '明月桥', 'bottom-left'],
    nancheng: [1020, 930, '南城高铁', 'right']
  },
  lines: [
    { name: '1号线', color: '#E11D48', openDate: '2006-09', phaseLabel: '1号线东西主轴开通',
      stops: ['xijiao','cuiping','shuyuan','xiguan','yunchuan','gulou','dongmen','xiuchun','kechuang','dongling'] },
    { name: '2号线', color: '#2563EB', openDate: '2009-12', phaseLabel: '2号线南北贯通双枢纽',
      stops: ['ycbei','yuquan','zhongyang','yunchuan','wangjiang','nanguan','nankezhan'] },
    { name: '3号线', color: '#10B981', openDate: '2012-06', phaseLabel: '3号线跨江连接金融港',
      stops: ['qinglin','fengqiao','beiyuan','fuxue','zhongyang','gulou','binjiang','nanhu','jinrong','bailu'],
      waypoints: { 'zhongyang->gulou': [[790,430]], 'gulou->binjiang': [[940,580]] } },
    { name: '4号线', color: '#F59E0B', openDate: '2015-10', phaseLabel: '4号线直达东岸空港T2',
      stops: ['huagang','xiyuan','chunxiao','yudai','wangjiang','gulou','ycda','guanlan','dongan','konggang'],
      waypoints: { 'huagang->xiyuan': [[230,790]], 'wangjiang->gulou': [[785,575]], 'dongan->konggang': [[1420,220]] } },
    { name: '5号线', color: '#8B5CF6', openDate: '2018-05', phaseLabel: '5号线串联科创园与会展中心',
      stops: ['songlin','wenchang','beiyuan','xingguang','yuquan','bowuguan','tiyu','guanlan','yunqiao','kechuang','huizhan','jinrong'],
      waypoints: { 'guanlan->yunqiao': [[1340,280]] } },
    { name: '6号线', color: '#06B6D4', openDate: '2020-12', phaseLabel: '6号线沿南岸全线通车',
      stops: ['nanshan','qiushi','hehua','wangjiang','jiangxin','binjiang','donghu','huizhan','haitang'] },
    { name: '7号线', color: '#EC4899', openDate: '2022-09', phaseLabel: '7号线南北串联东城组团',
      stops: ['qingxi','tiyu','ycda','dongmen','binjiang','mingyue','nancheng'] },
    { name: '环线', color: '#65A30D', openDate: '2024-06', phaseLabel: '城市内环闭环成网',
      stops: ['beiyuan','xingguang','yuquan','bowuguan','ycda','dongmen','binjiang','jiangxin','wangjiang','hehua','shuyuan','beiyuan'] }
  ],
  videoTitle: '云川轨道交通生长史',
  videoSubtitle: '2006 — 2024 · 8 条线路江城成网'
});

// ==================== 2. 环湾都市圈（深色夜间海湾大环 + 放射无重叠线网） ====================
const huanwanSeed = buildFictionalCity({
  id: 'huanwan',
  title: '环湾都市圈',
  description: '围绕星月湾构筑十二站无遮挡环湾主环，六条放射与跨海干线穿透湾心广场与珊瑚半岛，深色底图凸显夜间轨网层次。',
  city: '环湾市',
  dark: true,
  cityStyle: 'mtr',
  cornerRadius: 24,
  lightCity: {
    archetype: 'bay',
    seed: 2042,
    features: [
      { id: 'hw_urban', type: 'zone', kind: 'urban', points: pts([[80,60],[1520,60],[1540,620],[1120,660],[500,660],[80,600]]) },
      { id: 'hw_bay', type: 'waterArea', points: pts([[-40,610],[320,610],[540,565],[780,550],[1020,565],[1280,615],[1660,640],[1660,1040],[-40,1040]]) },
      { id: 'hw_peninsula', type: 'zone', kind: 'island', points: pts([[665,675],[935,675],[965,835],[800,910],[635,835]]) },
      { id: 'hw_park_n', type: 'zone', kind: 'park', points: pts([[680,40],[920,40],[900,155],[700,155]]) },
      { id: 'hw_park_w', type: 'zone', kind: 'park', points: pts([[120,240],[310,240],[290,380],[110,360]]) },
      { id: 'hw_ring_road', type: 'road', kind: 'express', closed: true, points: pts([[420,180],[1180,180],[1320,420],[1180,760],[420,760],[280,420]]) }
    ]
  },
  stations: {
    // 环湾大环（12站清晰八边形）
    beicheng:  [800, 195, '北城枢纽', 'top'],
    xingchen:  [995, 195, '星辰大道', 'top-right'],
    kejigang:  [1145, 325, '科技港', 'top-right'],
    dongwan:   [1190, 480, '东湾中心', 'top-right'],
    haimen:    [1145, 645, '海门大桥', 'bottom-right'],
    guanhai:   [995, 765, '观海台', 'bottom-right'],
    shanhu:    [800, 765, '珊瑚半岛', 'bottom-left'],
    nangang:   [605, 765, '南港码头', 'bottom'],
    chaoyin:   [455, 645, '潮音湾', 'bottom-left'],
    xihai:     [410, 480, '西海公园', 'top-left'],
    yuren:     [455, 325, '渔人码头', 'top-left'],
    mingzhu:   [605, 195, '明珠广场', 'top-left'],
    // 1号线（东西主干 y=480，全程独立无重叠）
    xiwan:     [110, 480, '西湾新城', 'bottom'],
    haiyun:    [260, 480, '海韵路', 'bottom'],
    jinsha:    [605, 480, '金沙大道', 'bottom'],
    wanxin:    [800, 480, '湾心广场', 'top-left'],
    yinwan:    [995, 480, '银湾广场', 'bottom'],
    lanhai:    [1345, 480, '蓝海高新', 'bottom'],
    jichang:   [1495, 480, '海滨机场', 'bottom'],
    // 2号线（南北跨海主轴 x=800）
    beiling:   [800, 75,  '北岭公园', 'right'],
    huizhan:   [800, 340, '会展大道', 'right'],
    changlang: [800, 625, '滨海长廊', 'right'],
    youlun:    [800, 915, '国际邮轮港', 'right'],
    // 3号线（西北—东南独立对角线，穿湾心）
    cuifeng:   [160, 100, '翠峰谷', 'right'],
    yunfan:    [305, 210, '云帆路', 'top-right'],
    bibo:      [625, 395, '碧波广场', 'top-right'],
    haiyue:    [975, 565, '海悦湾', 'top-right'],
    zimao:     [1310, 775, '东港自贸区', 'bottom'],
    dengta:    [1485, 880, '海角灯塔', 'left'],
    // 4号线（东北—西南独立对角线，穿湾心）
    yunding:   [1440, 100, '云顶山', 'left'],
    haiguang:  [1295, 210, '海光城', 'top-left'],
    haijing:   [975, 395, '海景公园', 'top-left'],
    nanwan:    [625, 565, '南湾广场', 'top-left'],
    yintan:    [290, 775, '银滩西', 'bottom'],
    qinglan:   [120, 880, '青澜湾', 'right'],
    // 5号线（北翼外环东西线 y=105）
    xishan:    [120, 210, '西山科教城', 'bottom'],
    beiyuan:   [455, 110, '北苑新城', 'top'],
    haiyang:   [1145, 110, '海洋大学', 'top'],
    dongling:  [1485, 240, '东岭站', 'left'],
    // 6号线（南翼跨海海岸线 y=645/860）
    xigang:    [145, 645, '西港客运站', 'top'],
    haibinxi:  [300, 645, '西岸灯塔', 'top'],
    xingguang: [1325, 645, '星光码头', 'top'],
    dongjiao:  [1495, 645, '东角湾', 'top']
  },
  lines: [
    { name: '环湾线', color: '#38BDF8', openDate: '2014-08', phaseLabel: '环湾主环闭环运营',
      stops: ['beicheng','xingchen','kejigang','dongwan','haimen','guanhai','shanhu','nangang','chaoyin','xihai','yuren','mingzhu','beicheng'] },
    { name: '1号线', color: '#F43F5E', openDate: '2008-10', phaseLabel: '1号线贯通海滨机场',
      stops: ['xiwan','haiyun','xihai','jinsha','wanxin','yinwan','dongwan','lanhai','jichang'] },
    { name: '2号线', color: '#34D399', openDate: '2011-05', phaseLabel: '2号线跨海直达邮轮港',
      stops: ['beiling','beicheng','huizhan','wanxin','changlang','shanhu','youlun'] },
    { name: '3号线', color: '#FBBF24', openDate: '2017-01', phaseLabel: '3号线串联自贸区与灯塔',
      stops: ['cuifeng','yunfan','yuren','bibo','wanxin','haiyue','haimen','zimao','dengta'] },
    { name: '4号线', color: '#A78BFA', openDate: '2019-09', phaseLabel: '4号线斜穿双岸连通银滩',
      stops: ['yunding','haiguang','kejigang','haijing','wanxin','nanwan','chaoyin','yintan','qinglan'] },
    { name: '5号线', color: '#FB923C', openDate: '2021-12', phaseLabel: '5号线北翼东西快线通车',
      stops: ['xishan','yunfan','beiyuan','beiling','haiyang','haiguang','dongling'] },
    { name: '6号线', color: '#2DD4BF', openDate: '2024-03', phaseLabel: '6号线跨海联络东西港区',
      stops: ['xigang','haibinxi','chaoyin','nangang','shanhu','guanhai','haimen','xingguang','dongjiao'] }
  ],
  videoTitle: '环湾都市圈轨网生长',
  videoSubtitle: '2008 — 2024 · 7 条线路环湾跨海'
});

// ==================== 3. 山海市轨道交通（北山南海岸带状弧形多核） ====================
const shanhaiSeed = buildFictionalCity({
  id: 'shanhai',
  title: '山海市轨道交通',
  description: '背倚苍山生态带、面向弧形山海湾：依山傍海展开三条弧形东西走廊与三条穿山纵线，空港快线斜穿核心直达国际机场。',
  city: '山海市',
  dark: false,
  cityStyle: 'shanghai',
  cornerRadius: 24,
  lightCity: {
    archetype: 'bay',
    seed: 3077,
    features: [
      { id: 'sh_urban', type: 'zone', kind: 'urban', points: pts([[60,210],[1540,210],[1540,760],[60,760]]) },
      { id: 'sh_mtn_w', type: 'zone', kind: 'park', points: pts([[40,20],[520,20],[480,220],[60,260]]) },
      { id: 'sh_mtn_m', type: 'zone', kind: 'park', points: pts([[550,20],[1050,20],[1010,185],[590,185]]) },
      { id: 'sh_mtn_e', type: 'zone', kind: 'park', points: pts([[1080,20],[1560,20],[1540,260],[1120,210]]) },
      { id: 'sh_sea', type: 'waterArea', points: pts([[-40,740],[340,770],[780,805],[1200,760],[1660,720],[1660,1040],[-40,1040]]) },
      { id: 'sh_island', type: 'zone', kind: 'island', points: pts([[880,835],[1045,820],[1065,915],[895,920]]) },
      { id: 'sh_river_w', type: 'river', width: 32, points: pts([[545,20],[560,260],[535,510],[555,800]]) },
      { id: 'sh_river_e', type: 'river', width: 34, points: pts([[1050,20],[1045,270],[1065,520],[1040,790]]) }
    ]
  },
  stations: {
    // 1号线（中城东西主干 y=480）
    xishanmen:  [100, 480, '西山门', 'bottom'],
    qingquan:   [260, 480, '清泉路', 'bottom'],
    shanqian:   [420, 480, '山前广场', 'top-left'],
    wutong:     [600, 480, '梧桐大道', 'bottom'],
    shanhai:    [780, 480, '山海中心', 'top-left'],
    binhai:     [960, 480, '滨海广场', 'top'],
    donggang:   [1140, 480, '东港新城', 'top-right'],
    haoyue:     [1320, 480, '皓月路', 'bottom'],
    langqin:    [1500, 480, '浪琴湾', 'bottom'],
    // 2号线（北麓弧形山前干线）
    cangshan:   [220, 310, '苍山北麓', 'top-left'],
    songtao:    [420, 250, '松涛谷', 'top-left'],
    cuiwei:     [600, 225, '翠微谷', 'top'],
    guanri:     [780, 225, '观日峰', 'top-right'],
    daxue:      [960, 225, '山海大学', 'top'],
    kejigu:     [1140, 250, '科技谷', 'top-right'],
    dongshan:   [1330, 300, '东山生态城', 'top'],
    yunhai:     [1500, 300, '云海镇', 'top'],
    // 3号线（南翼弧形滨海走廊）
    yucun:      [100, 665, '渔村古镇', 'bottom'],
    yinsha:     [260, 685, '银沙湾', 'bottom'],
    tingtao:    [420, 710, '听涛湾', 'bottom-left'],
    haibin:     [600, 735, '海滨公园', 'bottom'],
    yuchang:    [780, 735, '金沙浴场', 'bottom-left'],
    bibodao:    [960, 715, '碧波半岛', 'bottom'],
    dongmatou:  [1140, 685, '东港码头', 'bottom-right'],
    richujiao:  [1350, 650, '日出角', 'top-right'],
    // 4号线（西纵穿山向海，西南斜出西港）
    yunwu:      [420, 105, '云雾山庄', 'right'],
    haifeng:    [420, 595, '海风路', 'left'],
    xigang:     [300, 860, '西港客运站', 'right'],
    // 5号线（中轴纵线 x=780）
    tiantai:    [780, 95,  '天台观景', 'right'],
    bowuyuan:   [780, 355, '山海博物院', 'right'],
    shanhainan: [780, 880, '山海南站', 'right'],
    // 6号线（东纵港城线，东南斜出邮轮母港）
    beifeng:    [1140, 105, '北峰科创', 'right'],
    cuiweiguang:[1140, 365, '翠微广场', 'right'],
    youlun:     [1240, 865, '邮轮母港', 'left'],
    // 7号线（斜向空港快线，无任何重叠段）
    gaotie:     [135, 165, '山海西高铁', 'right'],
    jichang:    [1495, 830, '山海国际机场', 'left']
  },
  lines: [
    { name: '1号线', color: '#D92D20', openDate: '2008-06', phaseLabel: '1号线东西主轴开通',
      stops: ['xishanmen','qingquan','shanqian','wutong','shanhai','binhai','donggang','haoyue','langqin'] },
    { name: '2号线', color: '#0284C7', openDate: '2012-10', phaseLabel: '2号线串起苍山北麓组团',
      stops: ['cangshan','songtao','cuiwei','guanri','daxue','kejigu','dongshan','yunhai'] },
    { name: '3号线', color: '#16A34A', openDate: '2015-05', phaseLabel: '3号线滨海观光廊道通车',
      stops: ['yucun','yinsha','tingtao','haibin','yuchang','bibodao','dongmatou','richujiao'] },
    { name: '4号线', color: '#D97706', openDate: '2017-12', phaseLabel: '4号线西翼穿山向海贯通',
      stops: ['yunwu','songtao','shanqian','haifeng','tingtao','xigang'] },
    { name: '5号线', color: '#7C3AED', openDate: '2019-08', phaseLabel: '5号线中轴直达山海南站',
      stops: ['tiantai','guanri','bowuyuan','shanhai','yuchang','shanhainan'] },
    { name: '6号线', color: '#0D9488', openDate: '2021-10', phaseLabel: '6号线串联科技谷与邮轮母港',
      stops: ['beifeng','kejigu','cuiweiguang','donggang','dongmatou','youlun'] },
    { name: '7号线', color: '#DB2777', openDate: '2024-05', phaseLabel: '7号线空港快线直通国际机场',
      stops: ['gaotie','cangshan','shanqian','haibin','yuchang','bibodao','donggang','richujiao','jichang'],
      waypoints: { 'shanqian->haibin': [[510,610]], 'bibodao->donggang': [[1050,595]] } }
  ],
  videoTitle: '山海市轨道交通图谱',
  videoSubtitle: '2008 — 2024 · 山海格局 7 线成网'
});

// ==================== 4. 澄湖轨道 · 极简版（绕湖完整光环 + 四放射清爽模板） ====================
const chenghuSeed = buildFictionalCity({
  id: 'chenghu',
  title: '澄湖轨道 · 极简版',
  description: '围绕中央澄湖与湖心岛布局五条清晰线路：四条放射干线交汇湖心岛，优雅环湖线环抱碧波，站距舒朗，适合作为第一份线网模板。',
  city: '澄湖市',
  dark: false,
  cityStyle: 'standard',
  cornerRadius: 26,
  lightCity: {
    archetype: 'lake',
    seed: 4096,
    features: [
      { id: 'ch_urban', type: 'zone', kind: 'urban', points: pts([[180,140],[1420,140],[1420,860],[180,860]]) },
      { id: 'ch_lake', type: 'waterArea', points: pts([[560,390],[700,340],[900,340],[1040,390],[1070,500],[1030,615],[890,660],[710,660],[570,615],[530,500]]) },
      { id: 'ch_island', type: 'zone', kind: 'island', points: pts([[740,455],[860,455],[875,525],[800,555],[725,525]]) },
      { id: 'ch_park_n', type: 'zone', kind: 'park', points: pts([[680,65],[920,65],[920,175],[680,175]]) },
      { id: 'ch_park_w', type: 'zone', kind: 'park', points: pts([[80,410],[220,410],[220,590],[80,590]]) },
      { id: 'ch_park_se', type: 'zone', kind: 'park', points: pts([[1240,740],[1500,740],[1500,920],[1240,920]]) },
      { id: 'ch_road', type: 'road', kind: 'express', closed: true, points: pts([[420,240],[1180,240],[1240,500],[1180,760],[420,760],[360,500]]) }
    ]
  },
  stations: {
    // 1号线（东西穿湖 y=500）
    xijiao:   [120, 500, '西郊湿地', 'bottom'],
    qingfeng: [295, 500, '清风路', 'bottom'],
    huxi:     [460, 500, '湖西广场', 'top-left'],
    hefeng:   [630, 500, '荷风渡', 'bottom'],
    huxin:    [800, 500, '湖心岛', 'top-right'],
    yanbo:    [970, 500, '烟波桥', 'bottom'],
    hudong:   [1140, 500, '湖东中心', 'top-right'],
    kejigu:   [1310, 500, '科技谷', 'bottom'],
    dongzhan: [1480, 500, '澄湖东站', 'bottom'],
    // 2号线（南北穿湖 x=800）
    beishan:  [800, 90,  '北山公园', 'right'],
    shuyuan:  [800, 205, '书院门', 'right'],
    hubei:    [800, 315, '湖北广场', 'top-right'],
    hunan:    [800, 685, '湖南公园', 'bottom-right'],
    daxue:    [800, 800, '大学城', 'right'],
    nanzhan:  [800, 920, '澄湖南站', 'right'],
    // 环湖线四角节点
    wenchang: [560, 340, '文昌阁', 'top-left'],
    meishu:   [1040, 340, '湖岸美术馆', 'top-right'],
    yueya:    [1040, 660, '月牙湾', 'bottom-right'],
    hualang:  [560, 660, '西岸画廊', 'bottom-left'],
    // 3号线（西北—东南穿心放射）
    zhulin:   [210, 120, '竹林湾', 'right'],
    liudi:    [385, 230, '柳堤北', 'top-right'],
    yinyue:   [1220, 755, '音乐厅', 'top-right'],
    bailu:    [1410, 870, '白鹭湿地', 'left'],
    // 4号线（西南—东北穿心放射）
    xinghua:  [190, 870, '杏花村', 'right'],
    nandi:    [385, 755, '南堤渡', 'bottom-right'],
    tiyu:     [1220, 230, '体育公园', 'bottom-right'],
    yunqi:    [1410, 120, '云栖小镇', 'left']
  },
  lines: [
    { name: '1号线', color: '#2563EB', openDate: '2016-05', phaseLabel: '1号线东西穿湖开通',
      stops: ['xijiao','qingfeng','huxi','hefeng','huxin','yanbo','hudong','kejigu','dongzhan'] },
    { name: '2号线', color: '#EF4444', openDate: '2018-09', phaseLabel: '2号线南北贯通大学城',
      stops: ['beishan','shuyuan','hubei','huxin','hunan','daxue','nanzhan'] },
    { name: '3号线', color: '#10B981', openDate: '2020-10', phaseLabel: '3号线穿湖串联竹林湾与白鹭湿地',
      stops: ['zhulin','liudi','wenchang','huxin','yueya','yinyue','bailu'] },
    { name: '4号线', color: '#F59E0B', openDate: '2022-06', phaseLabel: '4号线穿湖直达云栖小镇',
      stops: ['xinghua','nandi','hualang','huxin','meishu','tiyu','yunqi'] },
    { name: '环湖线', color: '#8B5CF6', openDate: '2024-04', phaseLabel: '环湖观光线成环运营',
      stops: ['huxi','wenchang','hubei','meishu','hudong','yueya','hunan','hualang','huxi'] }
  ],
  videoTitle: '澄湖轨道 · 极简线网',
  videoSubtitle: '2016 — 2024 · 五线绕湖模板'
});

// ==================== 5. 星港轨道 · 夜间图（双岸海峡金融都市深色版） ====================
const xinggangSeed = buildFictionalCity({
  id: 'xinggang',
  title: '星港轨道 · 夜间图',
  description: '以星港海峡分隔九岸半岛与港岛核心：六条高对比荧光线路跨海穿隧，衔接国际航空港、星港总站与中环金融城。',
  city: '星港市',
  dark: true,
  cityStyle: 'mtr',
  cornerRadius: 22,
  lightCity: {
    archetype: 'delta',
    seed: 5120,
    features: [
      { id: 'xg_north', type: 'zone', kind: 'urban', points: pts([[180,80],[1520,80],[1520,445],[220,445]]) },
      { id: 'xg_south', type: 'zone', kind: 'urban', points: pts([[260,605],[1460,605],[1460,920],[260,920]]) },
      { id: 'xg_strait', type: 'waterArea', points: pts([[-40,440],[340,465],[780,455],[1180,470],[1660,445],[1660,615],[1220,590],[780,605],[360,595],[-40,625]]) },
      { id: 'xg_airport_isle', type: 'zone', kind: 'island', points: pts([[45,455],[215,455],[225,585],[55,595]]) },
      { id: 'xg_park_peak', type: 'zone', kind: 'park', points: pts([[610,775],[900,775],[920,910],[590,910]]) },
      { id: 'xg_park_ne', type: 'zone', kind: 'park', points: pts([[1220,90],[1520,90],[1520,250],[1240,240]]) }
    ]
  },
  stations: {
    // 港岛线（南岸东西 y=700）
    xihuan:    [255, 700, '西环角', 'bottom'],
    jianni:    [445, 700, '坚尼湾', 'bottom'],
    zhonghuan: [645, 700, '中环金融城', 'bottom-left'],
    wanzai:    [845, 700, '湾仔会展', 'bottom'],
    tongluo:   [1045, 700, '铜锣广场', 'bottom-right'],
    taigu:     [1245, 700, '太古东', 'bottom'],
    chaiwan:   [1445, 700, '柴湾港', 'bottom'],
    // 九岸线（北岸东西 y=330）
    xigang:    [160, 225, '葵涌货运港', 'right'],
    meifu:     [345, 330, '美孚西', 'top-left'],
    wangjiao:  [540, 330, '旺角夜市', 'top-left'],
    xinggang:  [740, 330, '星港总站', 'top-left'],
    qide:      [965, 330, '启德体育园', 'top-right'],
    guantang:  [1185, 330, '观塘湾', 'top'],
    jiangjun:  [1415, 330, '将军新城', 'top'],
    // 跨海快线（中轴南北）
    beishan:   [740, 85,  '北山隧道', 'right'],
    jiuanbei:  [740, 220, '九岸北', 'top-right'],
    jiansha:   [740, 440, '尖沙湾', 'right'],
    taiping:   [645, 820, '太平山脚', 'left'],
    nanwan:    [645, 930, '南湾海洋城', 'right'],
    // 星港环线独立跨海节点
    xihaisui:  [445, 520, '西海隧道', 'left'],
    donghaib:  [1090, 520, '东海大桥', 'right'],
    nangang:   [845, 620, '维港水岸', 'top-right'],
    // 翡翠线（东北—西南）
    lanhai:    [1365, 110, '蓝海科学园', 'left'],
    shatian:   [1165, 210, '沙田谷', 'top-left'],
    xianggangz:[845, 820, '渔港南湾', 'right'],
    feicui:    [1025, 915, '翡翠半岛', 'right'],
    // 机场快线（独立西向空港快线）
    konggang:  [125, 520, '国际航空港', 'bottom'],
    qingma:    [275, 445, '青马大桥', 'bottom-left'],
    xijiulong: [540, 445, '西九龙枢纽', 'top-left'],
    xinghai:   [1325, 520, '星海游艇港', 'right']
  },
  lines: [
    { name: '港岛线', color: '#0EA5E9', openDate: '2005-07', phaseLabel: '港岛东西干线通车',
      stops: ['xihuan','jianni','zhonghuan','wanzai','tongluo','taigu','chaiwan'] },
    { name: '九岸线', color: '#EF4444', openDate: '2008-11', phaseLabel: '九岸半岛东西线开通',
      stops: ['xigang','meifu','wangjiao','xinggang','qide','guantang','jiangjun'],
      waypoints: { 'xigang->meifu': [[255,330]] } },
    { name: '跨海快线', color: '#10B981', openDate: '2012-03', phaseLabel: '中轴过海隧道全线贯通',
      stops: ['beishan','jiuanbei','xinggang','jiansha','zhonghuan','taiping','nanwan'],
      waypoints: { 'jiansha->zhonghuan': [[740,565],[645,565]] } },
    { name: '星港环线', color: '#F59E0B', openDate: '2016-09', phaseLabel: '双跨海峡环线闭环',
      stops: ['wangjiao','jiuanbei','qide','donghaib','tongluo','nangang','zhonghuan','jianni','xihaisui','wangjiao'],
      waypoints: { 'qide->donghaib': [[1090,410]], 'xihaisui->wangjiao': [[445,410]] } },
    { name: '翡翠线', color: '#C084FC', openDate: '2020-06', phaseLabel: '翡翠线串联科学园与翡翠半岛',
      stops: ['lanhai','shatian','qide','jiansha','nangang','wanzai','xianggangz','feicui'] },
    { name: '机场快线', color: '#14B8A6', openDate: '2023-12', phaseLabel: '国际航空港快线直通双岸',
      stops: ['konggang','qingma','xijiulong','jiansha','guantang','xinghai','chaiwan'],
      waypoints: { 'jiansha->guantang': [[1020,445]], 'guantang->xinghai': [[1325,415]], 'xinghai->chaiwan': [[1325,610]] } }
  ],
  videoTitle: '星港轨道 · 夜间图谱',
  videoSubtitle: '2005 — 2023 · 6 条跨海线路'
});

// ==================== 6. 林江都市圈 · 双核连接（双城双核 + 中央大江，零共段重叠） ====================
const linjiangSeed = buildFictionalCity({
  id: 'linjiang',
  title: '林江都市圈 · 双核连接',
  description: '纵贯南北的林江把西岸林城老核与东岸江东新核分为双城，南北双桥与中央沙洲内环高效串联双核换乘网。',
  city: '林江市',
  dark: false,
  cityStyle: 'beijing',
  cornerRadius: 22,
  lightCity: {
    archetype: 'confluence',
    seed: 6188,
    features: [
      { id: 'lj_west_urban', type: 'zone', kind: 'urban', points: pts([[120,150],[710,150],[710,870],[120,870]]) },
      { id: 'lj_east_urban', type: 'zone', kind: 'urban', points: pts([[890,150],[1480,150],[1480,870],[890,870]]) },
      { id: 'lj_river', type: 'river', width: 92, points: pts([[790,-40],[815,240],[795,500],[820,760],[785,1040]]) },
      { id: 'lj_island', type: 'zone', kind: 'island', points: pts([[765,425],[835,425],[845,535],[755,535]]) },
      { id: 'lj_park_nw', type: 'zone', kind: 'park', points: pts([[80,55],[360,55],[360,190],[80,190]]) },
      { id: 'lj_park_e', type: 'zone', kind: 'park', points: pts([[1040,295],[1245,295],[1245,420],[1040,420]]) },
      { id: 'lj_park_sw', type: 'zone', kind: 'park', points: pts([[280,805],[580,805],[580,945],[280,945]]) }
    ]
  },
  stations: {
    // 1号线（双核东西快线 y=480）
    linchengxi:[110, 480, '林城西站', 'bottom'],
    guta:      [285, 480, '古塔路', 'bottom'],
    linjiang:  [460, 480, '林江总站', 'top-left'],
    zhonglou:  [630, 480, '老城钟楼', 'top'],
    shazhou:   [800, 480, '金融沙洲', 'top'],
    binjiang:  [970, 480, '滨江大道', 'top'],
    jiangdong: [1140, 480, '江东中心', 'top-right'],
    kejidong:  [1315, 480, '科技东城', 'bottom'],
    jichang:   [1490, 480, '东郊机场', 'bottom'],
    // 2号线（西岸林城纵线 x=460）
    beilin:    [460, 85,  '北林湿地', 'right'],
    linchengda:[460, 215, '林城大学', 'top-left'],
    wenhua:    [460, 350, '文化广场', 'left'],
    xiguan:    [460, 620, '西关古街', 'left'],
    nanhu:     [460, 765, '南湖公园', 'bottom-left'],
    linnan:    [460, 915, '林城南站', 'right'],
    // 3号线（东岸江东纵线 x=1140）
    jdbei:     [1140, 85,  '江东北站', 'right'],
    kechuangw: [1140, 215, '科创湾', 'top-right'],
    zhongyang: [1140, 350, '中央公园', 'right'],
    huizhan:   [1140, 620, '会展中心', 'right'],
    daxuedong: [1140, 765, '大学城东', 'bottom-right'],
    jdnangang: [1140, 915, '江东南港', 'right'],
    // 4号线（北跨江主走廊 y=215）
    zhiwuyuan: [145, 215, '西山植物园', 'bottom'],
    songfeng:  [305, 215, '松风桥', 'top'],
    beiandu:   [635, 215, '北岸渡口', 'top'],
    jiangbei:  [800, 215, '江北大桥', 'top'],
    mingzhu:   [965, 215, '明珠园', 'top'],
    dongshan:  [1315, 215, '东山湖', 'top'],
    yungu:     [1485, 215, '云谷新城', 'bottom'],
    // 5号线（南跨江主走廊 y=765）
    xiyuan:    [145, 765, '西苑新区', 'bottom'],
    hexiang:   [305, 765, '荷香路', 'bottom'],
    wangjiang: [635, 765, '望江亭', 'bottom'],
    nanjiang:  [800, 765, '南江大桥', 'bottom'],
    bishui:    [965, 765, '碧水湾', 'bottom'],
    tiyucheng: [1315, 765, '国际体育城', 'bottom'],
    wuliu:     [1485, 765, '新港物流园', 'bottom'],
    // 双核环线独立内环节点（完全不与 2/3/4/5 号线重叠！）
    beilinmen: [630, 350, '北林门', 'top'],
    jiangxinb: [800, 335, '江北公园', 'top'],
    jdguang:   [970, 350, '江东广场', 'top'],
    nananm:    [970, 620, '南岸码头', 'bottom'],
    nanjiangsd:[800, 635, '南江湿地', 'bottom'],
    laochengn: [630, 620, '老城南门', 'bottom']
  },
  lines: [
    { name: '1号线', color: '#B91C1C', openDate: '2007-10', phaseLabel: '1号线穿沙洲直连双核',
      stops: ['linchengxi','guta','linjiang','zhonglou','shazhou','binjiang','jiangdong','kejidong','jichang'] },
    { name: '2号线', color: '#1D4ED8', openDate: '2010-08', phaseLabel: '2号线贯通西岸林城主轴',
      stops: ['beilin','linchengda','wenhua','linjiang','xiguan','nanhu','linnan'] },
    { name: '3号线', color: '#047857', openDate: '2013-12', phaseLabel: '3号线串联江东新城纵轴',
      stops: ['jdbei','kechuangw','zhongyang','jiangdong','huizhan','daxuedong','jdnangang'] },
    { name: '4号线', color: '#B45309', openDate: '2017-05', phaseLabel: '4号线北桥跨江连通双城',
      stops: ['zhiwuyuan','songfeng','linchengda','beiandu','jiangbei','mingzhu','kechuangw','dongshan','yungu'] },
    { name: '5号线', color: '#6D28D9', openDate: '2020-09', phaseLabel: '5号线南桥跨江直达物流园',
      stops: ['xiyuan','hexiang','nanhu','wangjiang','nanjiang','bishui','daxuedong','tiyucheng','wuliu'] },
    { name: '双核环线', color: '#0891B2', openDate: '2023-10', phaseLabel: '双核内环闭环成网',
      stops: ['linjiang','beilinmen','jiangxinb','jdguang','jiangdong','nananm','nanjiangsd','laochengn','linjiang'] }
  ],
  videoTitle: '林江都市圈 · 双核生长史',
  videoSubtitle: '2007 — 2023 · 跨江双核 6 线成网'
});

module.exports = [
  chinaHsrFullSeed,
  chongqingFullSeed,
  chengduFullSeed,
  parisFullSeed,
  londonFullSeed,
  tokyoFullSeed,
  beijingFullSeed,
  gbaFullSeed,
  shanghaiFullSeed,
  newyorkFullSeed,
  yunchuanSeed,
  huanwanSeed,
  shanhaiSeed,
  chenghuSeed,
  xinggangSeed,
  linjiangSeed
];
