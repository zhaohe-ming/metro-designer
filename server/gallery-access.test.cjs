const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveGalleryAdmins } = require('./lib/galleryAccess');
const { snapshot, artwork, publication, summary, isOfficialWork } = require('./lib/galleryDomain');

test('reviewed server configuration grants only the approved account', () => {
  assert.deepEqual([...resolveGalleryAdmins(undefined)], ['3855166698@qq.com']);
});
test('environment override replaces rather than expands the configured accounts', () => {
  assert.deepEqual([...resolveGalleryAdmins(' ADMIN@EXAMPLE.TEST, admin@example.test ')], ['admin@example.test']);
});
test('explicitly empty environment override disables all moderation accounts', () => {
  assert.equal(resolveGalleryAdmins('').size, 0);
});

test('gallery snapshot preserves curved waypoint radius/mode, >20 waypoints, diagonal station labels, and custom line labelPosition', () => {
  const manyWaypoints = Array.from({ length: 25 }, (_, i) => ({
    x: 10 + i * 8,
    y: 20 + (i % 2) * 12,
    ...(i === 3 ? { radius: 24, mode: 'arc' } : { radius: 14, mode: 'corner' })
  }));
  const clean = snapshot(
    {
      lines: [
        {
          id: 'L1',
          name: '1号线',
          color: '#2563eb',
          stationIds: ['S1', 'S2'],
          sectionIds: ['E1'],
          labelPosition: { x: -45, y: 18 }
        }
      ],
      stations: [
        { id: 'S1', name: '起点', x: 0, y: 0, labelPosition: 'top-left', badges: ['airport', 'airport', 'bogus', 'rail', 'hospital', 'landmark'] },
        { id: 'S2', name: '终点', x: 240, y: 0, labelPosition: 'bottom-right' }
      ],
      sections: [
        {
          id: 'E1',
          lineId: 'L1',
          startStationId: 'S1',
          endStationId: 'S2',
          waypoints: manyWaypoints
        }
      ],
      mapSettings: { cornerRadius: 16 }
    },
    false
  );

  assert.equal(clean.sections[0].waypoints.length, 25);
  assert.equal(clean.sections[0].waypoints[3].radius, 24);
  assert.equal(clean.sections[0].waypoints[3].mode, 'arc');
  assert.equal(clean.stations[0].labelPosition, 'top-left');
  assert.deepEqual(clean.stations[0].badges, ['airport', 'rail', 'hospital']);
  assert.equal(clean.stations[1].badges, undefined);
  assert.deepEqual(clean.lines[0].labelPosition, { x: -45, y: 18 });

  const art = artwork({ title: '弯道测试', snapshot: clean }, 'data:image/png;base64,AA==', '© 高德地图');
  assert.match(art.svg, /<path d="M /);
  assert.match(art.svg, /© 高德地图/);
});

test('official Shanghai full network gallery seed validates with all 21 operating lines and light-city basemap', () => {
  const seeds = require('./lib/gallerySeeds');
  const sh = seeds.find(item => item.id === 'example-shanghai-full');
  assert.ok(sh, 'example-shanghai-full seed must exist');
  assert.equal(sh.category, 'real');
  assert.equal(sh.city, '上海');
  const clean = snapshot(sh.snapshot, false);
  assert.equal(clean.lines.length, 21);
  assert.equal(clean.stations.length, 416);
  assert.equal(clean.mapSettings.baseMap.mode, 'light-city');
  assert.equal(clean.mapSettings.baseMap.lightCity.archetype, 'shanghai_wide');
  const names = new Set(clean.stations.map(s => s.name));
  for (const required of ['蟠祥路·国家会计学院', '国家会展中心', '浦东南路', '向城路', '浦电路', '上海松江站', '金吉路', '康恒路', '景洪路', '西岑', '康文路', '汇臻路', '上海国际旅游度假区', '浦东1号2号航站楼', '滴水湖', '花桥']) {
    assert.ok(names.has(required), `missing required 2026 station: ${required}`);
  }
  const art = artwork({ title: sh.title, coverCrop: sh.coverCrop, snapshot: clean });
  assert.match(art.svg, /<svg /);
  assert.match(art.svg, /<path d="M /);
  assert.doesNotMatch(art.svg, /<text\b/);
});

test('official Greater Bay Area all-mode gallery seed validates with 70 lines, 1000+ stations, and gba_wide light-city basemap', () => {
  const seeds = require('./lib/gallerySeeds');
  const gba = seeds.find(item => item.id === 'example-gba-full');
  assert.ok(gba, 'example-gba-full seed must exist');
  assert.equal(gba.category, 'real');
  const clean = snapshot(gba.snapshot, false);
  assert.equal(clean.lines.length, 70);
  assert.ok(clean.stations.length >= 1000, 'GBA should have 1000+ unique stations');
  assert.equal(clean.mapSettings.baseMap.mode, 'light-city');
  assert.equal(clean.mapSettings.baseMap.lightCity.archetype, 'gba_wide');
  const seaPoly = clean.mapSettings.baseMap.lightCity.features.find(f => f.type === 'waterArea');
  assert.ok(seaPoly && seaPoly.points.length >= 100 && seaPoly.points.length <= 395, 'GBA sea polygon must stay intact under 400-vertex cap');
  const stById = new Map(clean.stations.map(s => [s.id, s.name]));
  const shenzhan = clean.lines.find(l => l.name === '深湛铁路');
  assert.deepEqual(shenzhan.stationIds.map(id => stById.get(id)), ['广州南站', '新会', '江门', '双水镇', '台山', '开平南']);
  const names = new Set(clean.stations.map(s => s.name));
  for (const required of ['广州南站', '广州白云站', '体育西路', '佛山西站', '东莞西站', '虎门火车站', '深圳北站', '福田', '深圳湾口岸', '光明城', '香港西九龙', '金钟', '妈阁', '横琴', '珠海机场', '惠州北', '肇庆', '飞霞']) {
    assert.ok(names.has(required), `missing required GBA station: ${required}`);
  }
  const art = artwork({ title: gba.title, coverCrop: gba.coverCrop, snapshot: clean });
  assert.match(art.svg, /<svg /);
  assert.match(art.svg, /<path d="M /);
  assert.doesNotMatch(art.svg, /<text\b/);
});

test('official Beijing 2026 full network gallery seed validates with all 28 operating lines, Airport Express junction loop, and beijing_wide light-city basemap', () => {
  const seeds = require('./lib/gallerySeeds');
  const bj = seeds.find(item => item.id === 'example-beijing-full');
  assert.ok(bj, 'example-beijing-full seed must exist');
  assert.equal(bj.category, 'real');
  assert.equal(bj.city, '北京');
  const clean = snapshot(bj.snapshot, false);
  assert.equal(clean.lines.length, 28);
  const realStations = clean.stations.filter(s => s.kind !== 'junction');
  const junctions = clean.stations.filter(s => s.kind === 'junction');
  assert.equal(realStations.length, 422);
  assert.equal(junctions.length, 1);
  assert.equal(junctions[0].labelPosition, 'hidden');
  const pub = publication(bj, clean, bj.author);
  assert.equal(pub.counts.stations, 422);
  assert.equal(clean.mapSettings.cityStyle, 'beijing');
  assert.equal(clean.mapSettings.baseMap.mode, 'light-city');
  assert.equal(clean.mapSettings.baseMap.lightCity.archetype, 'beijing_wide');
  const names = new Set(realStations.map(s => s.name));
  for (const required of ['苹果园', '环球度假区', '潞阳', '东坝北', '四季青桥', '马连洼', '回龙观西大街', '天通苑东', '东大桥', '潘家园西', '嘉会湖', '大红门', '朱房北', '大兴机场', '3号航站楼', '燕山']) {
    assert.ok(names.has(required), `missing required 2026 Beijing station: ${required}`);
  }
  const art = artwork({ title: bj.title, coverCrop: bj.coverCrop, snapshot: clean });
  assert.match(art.svg, /<svg /);
  assert.match(art.svg, /<path d="M /);
  assert.doesNotMatch(art.svg, /<text\b/);
});

test('official Greater Tokyo (一都三县) 2026 all-mode gallery seed validates with 88 lines, 1200+ stations, zero stray kana, and tokyo_wide light-city basemap', () => {
  const seeds = require('./lib/gallerySeeds');
  const tk = seeds.find(item => item.id === 'example-tokyo-full');
  assert.ok(tk, 'example-tokyo-full seed must exist');
  assert.equal(tk.category, 'real');
  assert.equal(tk.city, '东京');
  const clean = snapshot(tk.snapshot, false);
  assert.equal(clean.lines.length, 88);
  assert.ok(clean.stations.length >= 1200, 'Greater Tokyo should have 1200+ unique stations');
  assert.equal(clean.mapSettings.baseMap.mode, 'light-city');
  assert.equal(clean.mapSettings.baseMap.lightCity.archetype, 'tokyo_wide');
  const bayPoly = clean.mapSettings.baseMap.lightCity.features.find(f => f.id === 'tk_bay_1');
  assert.ok(bayPoly && bayPoly.points.length >= 150 && bayPoly.points.length <= 395, 'Tokyo OSM bay polygon must stay intact under 400-vertex cap');
  const stById = new Map(clean.stations.map(s => [s.id, s.name]));
  const keioNew = clean.lines.find(l => l.name === '京王新线');
  assert.ok(keioNew, '京王新线 must be split into a dedicated line');
  assert.deepEqual(keioNew.stationIds.map(id => stById.get(id)), ['新宿', '初台', '幡谷', '笹冢']);
  const noda = clean.lines.find(l => l.name === '东武野田线');
  const nodaNames = noda.stationIds.map(id => stById.get(id));
  const iHigashi = nodaNames.indexOf('东岩槻');
  assert.deepEqual(nodaNames.slice(iHigashi, iHigashi + 4), ['东岩槻', '丰春', '八木崎', '春日部']);
  const names = new Set(clean.stations.map(s => s.name));
  for (const required of ['新宿', '涩谷', '池袋', '东京', '大手町', '银座', '品川', '高轮Gateway', '上野', '浅草', '押上', '秋叶原', '北千住', '六本木', '都厅前', '台场', '羽田机场第3航站楼', '成田机场第1航站楼', '横滨', '港未来', '新横滨', '镰仓高校前', '片濑江之岛', '横须贺中央', '大宫', '川越', '筑波', '千叶', '海滨幕张', '立川', '八王子', '奥多摩']) {
    assert.ok(names.has(required), `missing required Greater Tokyo station: ${required}`);
  }
  const strayKana = clean.stations.filter(s => /[\u3040-\u309F\u30A0-\u30FF]/.test(s.name));
  assert.equal(strayKana.length, 0, 'Greater Tokyo Chinese station names must have zero stray kana');
  const art = artwork({ title: tk.title, coverCrop: tk.coverCrop, snapshot: clean });
  assert.match(art.svg, /<svg /);
  assert.match(art.svg, /<path d="M /);
  assert.doesNotMatch(art.svg, /<text\b/);
});

test('official New York City 2026 all-mode gallery seed validates with 30+ lines, 450+ stations, and newyork_wide light-city basemap', () => {
  const seeds = require('./lib/gallerySeeds');
  const ny = seeds.find(item => item.id === 'example-newyork-full');
  assert.ok(ny, 'official New York seed should be registered in gallerySeeds');
  assert.equal(ny.category, 'real');
  const clean = snapshot(ny.snapshot, false);
  assert.ok(clean.lines.length >= 30, 'New York seed should contain 30+ subway/SIR/PATH/AirTrain lines');
  assert.ok(clean.stations.length >= 450, 'New York seed should have 450+ unique stations');
  assert.equal(clean.mapSettings.baseMap.mode, 'light-city');
  assert.equal(clean.mapSettings.baseMap.lightCity.archetype, 'newyork_wide');
  const names = new Set(clean.stations.map(s => s.name));
  for (const required of ['Times Sq–42 St', 'Grand Central–42 St', 'World Trade Center', 'Fulton St', '14 St–Union Sq', '34 St–Herald Sq', 'Atlantic Av–Barclays Ctr', 'Coney Island–Stillwell Av', 'Flushing–Main St', 'St George', 'Newark Penn Station', 'Hoboken', 'JFK Terminal 4']) {
    assert.ok(names.has(required), `missing required New York station: ${required}`);
  }
  const art = artwork({ title: ny.title, coverCrop: ny.coverCrop, snapshot: clean });
  assert.match(art.svg, /<svg /);
  assert.match(art.svg, /<path d="M /);
  assert.doesNotMatch(art.svg, /<text\b/);
});

test('official Greater London 2026 all-mode gallery seed validates with 21 TfL lines, 450+ stations, london cityStyle, and london_wide basemap', () => {
  const seeds = require('./lib/gallerySeeds');
  const { publication } = require('./lib/galleryDomain');
  const ldn = seeds.find(item => item.id === 'example-london-full');
  assert.ok(ldn, 'official London seed should be registered in gallerySeeds');
  assert.equal(ldn.category, 'real');
  assert.equal(ldn.city, '伦敦');
  const pub = publication(ldn, ldn.snapshot, ldn.author);
  const clean = pub.snapshot;
  assert.equal(clean.lines.length, 21, 'London seed should contain 21 TfL rail/tube/elizabeth/overground/dlr/tram/cable lines');
  assert.ok(clean.stations.length >= 450, 'London seed should have 450+ unique stations');
  assert.equal(clean.mapSettings.cityStyle, 'london');
  assert.equal(clean.mapSettings.baseMap.mode, 'light-city');
  assert.equal(clean.mapSettings.baseMap.lightCity.archetype, 'london_wide');
  const lineNames = new Set(clean.lines.map(l => l.name));
  for (const requiredLine of ['Bakerloo', 'Central', 'Circle', 'District', 'Hammersmith & City', 'Jubilee', 'Metropolitan', 'Northern', 'Piccadilly', 'Victoria', 'Waterloo & City', 'Elizabeth line', 'Lioness', 'Mildmay', 'Windrush', 'Weaver', 'Suffragette', 'Liberty', 'DLR', 'London Trams', 'IFS Cloud Cable Car']) {
    assert.ok(lineNames.has(requiredLine), `missing required London line: ${requiredLine}`);
  }
  const names = new Set(clean.stations.map(s => s.name));
  for (const required of ["King's Cross St. Pancras", 'Paddington', 'Waterloo', 'Bank', 'Canary Wharf', 'Stratford', 'Heathrow Terminal 5', 'Battersea Power Station', 'Barking Riverside', 'Reading', 'Shenfield', 'Wimbledon', 'East Croydon', 'Richmond']) {
    assert.ok(names.has(required), `missing required London station: ${required}`);
  }
  const art = artwork(pub);
  assert.match(art.svg, /<svg /);
  assert.match(art.svg, /<path d="M /);
  assert.doesNotMatch(art.svg, /<text\b/);
});

test('official China HSR 2026 (incl. HK/Macau/Taiwan) gallery seed validates with 140+ lines, 1400+ stations, 2026 new lines, china_wide basemap, and intact coastline', () => {
  const seeds = require('./lib/gallerySeeds');
  const { publication } = require('./lib/galleryDomain');
  const cn = seeds.find(item => item.id === 'example-china-hsr-full');
  assert.ok(cn, 'official China HSR seed should be registered in gallerySeeds');
  assert.equal(cn.category, 'real');
  assert.equal(cn.city, '中国（含港澳台）');
  const pub = publication(cn, cn.snapshot, cn.author);
  const clean = pub.snapshot;
  assert.ok(clean.lines.length >= 140 && clean.lines.length <= 150, `China HSR seed should contain 140-150 complete national/regional lines (got ${clean.lines.length})`);
  assert.ok(clean.stations.length >= 1400, `China HSR seed should have 1400+ unique real stations (got ${clean.stations.length})`);
  assert.equal(clean.mapSettings.hideWaypoints, true);
  assert.equal(clean.mapSettings.labelDensity, 'adaptive');
  assert.equal(clean.mapSettings.baseMap.mode, 'light-city');
  assert.equal(clean.mapSettings.baseMap.lightCity.archetype, 'china_wide');
  const seaPoly = clean.mapSettings.baseMap.lightCity.features.find(f => f.type === 'waterArea' && f.id.startsWith('cn_sea_'));
  assert.ok(seaPoly && seaPoly.points.length >= 180 && seaPoly.points.length <= 395, 'China ocean polygon must stay intact under 400-vertex cap');
  const islands = clean.mapSettings.baseMap.lightCity.features.filter(f => f.type === 'zone' && f.kind === 'island');
  assert.ok(islands.length >= 4, 'china_wide basemap should include Taiwan, Hainan, and coastal Chinese islands');
  const lineByName = new Map(clean.lines.map(l => [l.name, l]));
  for (const requiredLine of ['京沪高铁', '京广—广深港高铁', '京哈高铁', '沪昆高铁', '兰新高铁', '西十高铁', '西康高铁（西渝高铁北段）', '京港高铁雄商段（雄商高铁）', '济郑高铁', '济滨高铁', '湖杭—杭温高铁', '杭衢高铁', '金建高铁（兰建段）', '合新高铁（合泗段）', '淮宿蚌—淮萧高铁', '阜淮高铁（淮阜高速铁路）', '巢马城际铁路', '沪苏湖高铁', '张吉怀高铁', '广汕—汕汕高铁', '成自宜高铁', '台湾高速铁路（THSR）', '台湾环岛快速干线（东部—南回线）', '澳门轻轨（氹仔—横琴线）', '海南环岛高速铁路', '拉林—拉日铁路（雪域复兴号）']) {
    assert.ok(lineByName.has(requiredLine), `missing required China HSR line: ${requiredLine}`);
  }
  assert.equal(lineByName.get('京沪高铁').lineStyle, 'hsr-double');
  assert.equal(lineByName.get('西十高铁').lineStyle, 'hsr-double');
  assert.equal(lineByName.get('台湾高速铁路（THSR）').lineStyle, 'hsr-double');
  assert.equal(lineByName.get('台湾环岛快速干线（东部—南回线）').lineStyle, 'suburban-casing');
  assert.equal(lineByName.get('澳门轻轨（氹仔—横琴线）').lineStyle, 'tram-fine');
  const names = new Set(clean.stations.map(s => s.name));
  for (const required of ['北京南', '雄安', '西安北', '西安东', '蓝田', '商洛西', '安康西', '延安', '滨州', '合肥西', '泗县东', '上海虹桥', '广州南', '深圳北', '香港西九龙', '珠海（拱北口岸）', '横琴（澳门口岸）', '澳门·妈阁', '澳门·莲花', '澳门国际机场', '南港', '台北', '台中', '左营', '花莲', '台东', '海口', '三亚', '拉萨', '日喀则', '林芝', '乌鲁木齐', '伊宁', '喀什', '格尔木', '香格里拉', '磨憨', '哈尔滨', '伊春西', '珲春', '武汉', '成都东', '重庆北', '郑州东', '昆明南']) {
    assert.ok(names.has(required), `missing required China HSR station: ${required}`);
  }
  const art = artwork(pub);
  assert.match(art.svg, /<svg /);
  assert.match(art.svg, /<path d="M /);
  assert.doesNotMatch(art.svg, /<text\b/);
});

test('official Greater Paris 2026 all-mode gallery seed validates with 40 IDFM lines, 770+ stations, RATP line styles, and paris_wide basemap', () => {
  const seeds = require('./lib/gallerySeeds');
  const { publication } = require('./lib/galleryDomain');
  const par = seeds.find(item => item.id === 'example-paris-full');
  assert.ok(par, 'official Paris seed should be registered in gallerySeeds');
  assert.equal(par.category, 'real');
  assert.equal(par.city, '巴黎');
  const pub = publication(par, par.snapshot, par.author);
  const clean = pub.snapshot;
  assert.equal(clean.lines.length, 40, 'Paris seed should contain 40 Metro/RER/Tram/VAL/Cable lines');
  assert.ok(clean.stations.length >= 770, 'Paris seed should have 770+ unique transfer-merged stations');
  assert.equal(clean.mapSettings.baseMap.mode, 'light-city');
  assert.equal(clean.mapSettings.baseMap.lightCity.archetype, 'paris_wide');
  const lineByName = new Map(clean.lines.map(l => [l.name, l]));
  for (const requiredLine of ['M1', 'M2', 'M3', 'M3bis', 'M4', 'M5', 'M6', 'M7', 'M7bis', 'M8', 'M9', 'M10', 'M11', 'M12', 'M13', 'M14', 'M18', 'RER A', 'RER B', 'RER C', 'RER D', 'RER E', 'T1', 'T2', 'T3a', 'T3b', 'T14', 'Orlyval', 'CDGVAL', 'Câble C1']) {
    assert.ok(lineByName.has(requiredLine), `missing required Paris line: ${requiredLine}`);
  }
  assert.equal(lineByName.get('RER A').lineStyle, 'suburban-casing');
  assert.equal(lineByName.get('T3a').lineStyle, 'tram-fine');
  const names = new Set(clean.stations.map(s => s.name));
  for (const required of ['Châtelet', 'Châtelet–Les Halles', 'Gare du Nord', 'Gare de Lyon', 'La Défense', 'Charles de Gaulle–Étoile', 'Nation', 'République', 'Bastille', 'Montparnasse–Bienvenüe', 'Aéroport Charles de Gaulle 2-TGV', "Aéroport d'Orly", 'Marne-la-Vallée–Chessy', 'Versailles Château Rive Gauche', 'Saint-Denis Pleyel', 'Massy–Palaiseau']) {
    assert.ok(names.has(required), `missing required Paris station: ${required}`);
  }
  const art = artwork(pub);
  assert.match(art.svg, /<svg /);
  assert.match(art.svg, /<path d="M /);
  assert.doesNotMatch(art.svg, /<text\b/);
});

test('official China HSR 2026 (incl. HK/Macau/Taiwan) gallery seed validates with 140+ lines, 1400+ stations, 2026 new lines, china_wide basemap, and intact coastline', () => {
  const seeds = require('./lib/gallerySeeds');
  const { publication } = require('./lib/galleryDomain');
  const cn = seeds.find(item => item.id === 'example-china-hsr-full');
  assert.ok(cn, 'official China HSR seed should be registered in gallerySeeds');
  assert.equal(cn.category, 'real');
  assert.equal(cn.city, '中国（含港澳台）');
  const pub = publication(cn, cn.snapshot, cn.author);
  const clean = pub.snapshot;
  assert.ok(clean.lines.length >= 140 && clean.lines.length <= 150, `China HSR seed should contain 140-150 complete national/regional lines (got ${clean.lines.length})`);
  assert.ok(clean.stations.length >= 1400, `China HSR seed should have 1400+ unique real stations (got ${clean.stations.length})`);
  assert.equal(clean.mapSettings.hideWaypoints, true);
  assert.equal(clean.mapSettings.labelDensity, 'adaptive');
  assert.equal(clean.mapSettings.baseMap.mode, 'light-city');
  assert.equal(clean.mapSettings.baseMap.lightCity.archetype, 'china_wide');
  const seaPoly = clean.mapSettings.baseMap.lightCity.features.find(f => f.type === 'waterArea' && f.id.startsWith('cn_sea_'));
  assert.ok(seaPoly && seaPoly.points.length >= 180 && seaPoly.points.length <= 395, 'China ocean polygon must stay intact under 400-vertex cap');
  const islands = clean.mapSettings.baseMap.lightCity.features.filter(f => f.type === 'zone' && f.kind === 'island');
  assert.ok(islands.length >= 4, 'china_wide basemap should include Taiwan, Hainan, and coastal Chinese islands');
  const lineByName = new Map(clean.lines.map(l => [l.name, l]));
  for (const requiredLine of ['京沪高铁', '京广—广深港高铁', '京哈高铁', '沪昆高铁', '兰新高铁', '西十高铁', '西康高铁（西渝高铁北段）', '京港高铁雄商段（雄商高铁）', '济郑高铁', '济滨高铁', '湖杭—杭温高铁', '杭衢高铁', '金建高铁（兰建段）', '合新高铁（合泗段）', '淮宿蚌—淮萧高铁', '阜淮高铁（淮阜高速铁路）', '巢马城际铁路', '沪苏湖高铁', '张吉怀高铁', '广汕—汕汕高铁', '成自宜高铁', '台湾高速铁路（THSR）', '台湾环岛快速干线（东部—南回线）', '澳门轻轨（氹仔—横琴线）', '海南环岛高速铁路', '拉林—拉日铁路（雪域复兴号）']) {
    assert.ok(lineByName.has(requiredLine), `missing required China HSR line: ${requiredLine}`);
  }
  assert.equal(lineByName.get('京沪高铁').lineStyle, 'hsr-double');
  assert.equal(lineByName.get('西十高铁').lineStyle, 'hsr-double');
  assert.equal(lineByName.get('台湾高速铁路（THSR）').lineStyle, 'hsr-double');
  assert.equal(lineByName.get('台湾环岛快速干线（东部—南回线）').lineStyle, 'suburban-casing');
  assert.equal(lineByName.get('澳门轻轨（氹仔—横琴线）').lineStyle, 'tram-fine');
  const names = new Set(clean.stations.map(s => s.name));
  for (const required of ['北京南', '雄安', '西安北', '西安东', '蓝田', '商洛西', '安康西', '延安', '滨州', '合肥西', '泗县东', '上海虹桥', '广州南', '深圳北', '香港西九龙', '珠海（拱北口岸）', '横琴（澳门口岸）', '澳门·妈阁', '澳门·莲花', '澳门国际机场', '南港', '台北', '台中', '左营', '花莲', '台东', '海口', '三亚', '拉萨', '日喀则', '林芝', '乌鲁木齐', '伊宁', '喀什', '格尔木', '香格里拉', '磨憨', '哈尔滨', '伊春西', '珲春', '武汉', '成都东', '重庆北', '郑州东', '昆明南']) {
    assert.ok(names.has(required), `missing required China HSR station: ${required}`);
  }
  const art = artwork(pub);
  assert.match(art.svg, /<svg /);
  assert.match(art.svg, /<path d="M /);
  assert.doesNotMatch(art.svg, /<text\b/);
});

test('official Chengdu 2026 all-mode gallery seed validates with 20 lines, 390+ stations, 2025-2026 new lines, chengdu_wide basemap, and label-free cover', () => {
  const seeds = require('./lib/gallerySeeds');
  const { publication } = require('./lib/galleryDomain');
  const cd = seeds.find(item => item.id === 'example-chengdu-full');
  assert.ok(cd, 'official Chengdu seed should be registered in gallerySeeds');
  assert.equal(cd.category, 'real');
  assert.equal(cd.city, '成都');
  const pub = publication(cd, cd.snapshot, cd.author);
  const clean = pub.snapshot;
  assert.equal(clean.lines.length, 20, 'Chengdu seed should contain 20 operating metro/suburban/tram lines & branches');
  assert.ok(clean.stations.length >= 390, `Chengdu seed should have 390+ unique physical stations (got ${clean.stations.length})`);
  assert.equal(clean.mapSettings.hideWaypoints, true);
  assert.equal(clean.mapSettings.labelDensity, 'adaptive');
  assert.equal(clean.mapSettings.baseMap.mode, 'light-city');
  assert.equal(clean.mapSettings.baseMap.lightCity.archetype, 'chengdu_wide');
  const lineByName = new Map(clean.lines.map(l => [l.name, l]));
  for (const requiredLine of ['1号线', '1号线（五根松支线）', '2号线', '3号线', '4号线', '5号线', '6号线', '7号线（环线）', '8号线', '9号线', '10号线', '13号线', '17号线', '18号线', '19号线', '27号线', '30号线', 'S3资阳线', '有轨电车蓉2号线', '蓉2号线（仁和支线）']) {
    assert.ok(lineByName.has(requiredLine), `missing required Chengdu line: ${requiredLine}`);
  }
  assert.equal(lineByName.get('18号线').lineStyle, 'suburban-casing');
  assert.equal(lineByName.get('19号线').lineStyle, 'suburban-casing');
  assert.equal(lineByName.get('S3资阳线').lineStyle, 'hsr-double');
  assert.equal(lineByName.get('有轨电车蓉2号线').lineStyle, 'tram-fine');
  const names = new Set(clean.stations.map(s => s.name));
  for (const required of ['天府广场', '春熙路', '骡马市', '火车北站', '火车南站', '成都东客站', '成都西站', '犀浦', '中医大·省医院', '宽窄巷子', '省体育馆', '太平园', '武侯祠', '高升桥', '杜甫草堂', '瓦窑滩', '龙安', '石佛', '蜀鑫路', '高洪', '双流机场2航站楼', '双流机场2航站楼东', '龙泉驿火车站', '龙泉驿火车站南', '兴隆湖', '科学城', '五根松', '西博城', '天府站', '三岔', '福田', '天府机场1号2号航站楼', '天府机场北', '资阳北站', '望丛祠', '郫县西站', '仁和']) {
    assert.ok(names.has(required), `missing required Chengdu station: ${required}`);
  }
  const art = artwork(pub);
  assert.match(art.svg, /<svg /);
  assert.match(art.svg, /<path d="M /);
  assert.doesNotMatch(art.svg, /<text\b/);
});

test('official Chongqing 2026 all-mode gallery seed validates with 16 lines, 280+ stations, 2025-2026 new lines, chongqing_wide basemap, and label-free cover', () => {
  const seeds = require('./lib/gallerySeeds');
  const { publication } = require('./lib/galleryDomain');
  const cq = seeds.find(item => item.id === 'example-chongqing-full');
  assert.ok(cq, 'official Chongqing seed should be registered in gallerySeeds');
  assert.equal(cq.category, 'real');
  assert.equal(cq.city, '重庆');
  const pub = publication(cq, cq.snapshot, cq.author);
  const clean = pub.snapshot;
  assert.equal(clean.lines.length, 16, 'Chongqing seed should contain 16 operating metro/monorail/express/suburban lines & branches');
  assert.ok(clean.stations.length >= 280, `Chongqing seed should have 280+ unique physical stations (got ${clean.stations.length})`);
  assert.equal(clean.mapSettings.hideWaypoints, true);
  assert.equal(clean.mapSettings.labelDensity, 'adaptive');
  assert.equal(clean.mapSettings.baseMap.mode, 'light-city');
  assert.equal(clean.mapSettings.baseMap.lightCity.archetype, 'chongqing_wide');
  const lineByName = new Map(clean.lines.map(l => [l.name, l]));
  for (const requiredLine of ['1号线', '2号线', '3号线', '3号线空港线', '4号线', '5号线', '6号线', '6号线国博线', '6号线东站段', '9号线', '10号线', '15号线（快线）', '18号线', '环线', '江跳线', '璧铜线']) {
    assert.ok(lineByName.has(requiredLine), `missing required Chongqing line: ${requiredLine}`);
  }
  assert.equal(lineByName.get('15号线（快线）').lineStyle, 'suburban-casing');
  assert.equal(lineByName.get('江跳线').lineStyle, 'suburban-casing');
  assert.equal(lineByName.get('璧铜线').lineStyle, 'suburban-casing');
  const names = new Set(clean.stations.map(s => s.name));
  for (const required of ['朝天门', '小什字', '较场口', '两路口', '牛角沱', '李子坝', '大礼堂', '曾家岩', '观音桥', '红旗河沟', '沙坪坝', '磁器口', '南坪', '上新街', '四公里', '重庆北站北广场', '重庆北站南广场', '重庆西站', '重庆东站', '江北机场T2航站楼', '江北机场T3航站楼', '两江影视城', '石马河立交', '井口', '礼嘉', '悦来', '北碚', '茶园', '鱼洞', '圣泉寺', '璧山', '铜梁西', '铜梁龙城天街']) {
    assert.ok(names.has(required), `missing required Chongqing station: ${required}`);
  }
  const art = artwork(pub);
  assert.match(art.svg, /<svg /);
  assert.match(art.svg, /<path d="M /);
  assert.doesNotMatch(art.svg, /<text\b/);
});

test('all 6 fictional gallery seeds have bespoke light-city basemaps, full unique station names, paper labelDensity, and label-free covers', () => {
  const seeds = require('./lib/gallerySeeds');
  const fictionalIds = [
    'example-yunchuan',
    'example-huanwan',
    'example-shanhai',
    'example-chenghu',
    'example-xinggang',
    'example-linjiang'
  ];
  for (const id of fictionalIds) {
    const seed = seeds.find(item => item.id === id);
    assert.ok(seed, `missing fictional seed ${id}`);
    assert.equal(seed.category, 'fictional');
    const clean = snapshot(seed.snapshot, false);
    assert.equal(clean.mapSettings.labelDensity, 'paper', `${id} must display all station names`);
    assert.equal(clean.mapSettings.baseMap.mode, 'light-city', `${id} should use bespoke light-city basemap`);
    assert.ok(clean.mapSettings.baseMap.lightCity.features.length >= 5, `${id} lightCity should have terrain features`);
    const names = clean.stations.map(s => s.name);
    assert.equal(new Set(names).size, names.length, `${id} must not have duplicate station names`);
    assert.ok(names.every(n => !/\d+$/.test(n) || /T\d$/.test(n)), `${id} must not have numbered clone station names`);
    const usedIds = new Set(clean.lines.flatMap(l => l.stationIds));
    assert.equal(clean.stations.filter(s => !usedIds.has(s.id)).length, 0, `${id} must have zero orphan stations`);
    assert.ok((clean.mapSettings.videoExport?.segments?.length || 0) >= clean.lines.length, `${id} should have chronicle video segments`);
    const art = artwork({ title: seed.title, coverCrop: seed.coverCrop, snapshot: clean });
    assert.match(art.svg, /<path d="M /);
    assert.doesNotMatch(art.svg, /<text\b/);
  }
});

test('all 10 official real-world network seeds include chronological videoExport segments and valid proOps service patterns', () => {
  const seeds = require('./lib/gallerySeeds');
  const expected = [
    { id: 'example-china-hsr-full', minSegs: 145, minPatterns: 8 },
    { id: 'example-chongqing-full', minSegs: 36, minPatterns: 8 },
    { id: 'example-chengdu-full', minSegs: 36, minPatterns: 8 },
    { id: 'example-paris-full', minSegs: 60, minPatterns: 6 },
    { id: 'example-shanghai-full', minSegs: 40, minPatterns: 5 },
    { id: 'example-beijing-full', minSegs: 28, minPatterns: 4 },
    { id: 'example-gba-full', minSegs: 70, minPatterns: 5 },
    { id: 'example-tokyo-full', minSegs: 85, minPatterns: 5 },
    { id: 'example-newyork-full', minSegs: 30, minPatterns: 5 },
    { id: 'example-london-full', minSegs: 40, minPatterns: 6 }
  ];
  for (const spec of expected) {
    const seed = seeds.find(item => item.id === spec.id);
    assert.ok(seed, `missing seed ${spec.id}`);
    const clean = snapshot(seed.snapshot, false);
    const segs = clean.mapSettings?.videoExport?.segments || [];
    assert.ok(segs.length >= spec.minSegs, `${spec.id} videoExport.segments (${segs.length}) < ${spec.minSegs}`);
    assert.ok(segs.every(s => typeof s.openDate === 'string' && /^\d{4}-\d{2}/.test(s.openDate)), `${spec.id} segments must carry YYYY-MM openDate`);
    assert.ok(clean.proOps && clean.proOps.schemaVersion === 1, `${spec.id} must preserve proOps v1`);
    assert.ok(clean.proOps.servicePatterns.length >= spec.minPatterns, `${spec.id} proOps patterns (${clean.proOps.servicePatterns.length}) < ${spec.minPatterns}`);
    assert.ok(Object.keys(clean.proOps.stationProfiles).length >= 2, `${spec.id} proOps should define passing/turnback stationProfiles`);
  }
  // All gallery seeds (official + fictional) and normalized gallery snapshots must hide waypoint handles by default
  for (const seed of seeds) {
    assert.equal(seed.snapshot.mapSettings.hideWaypoints, true, `${seed.id} must set hideWaypoints: true`);
  }
  const forcedHidden = snapshot(
    {
      lines: [{ id: 'l1', name: 'L1', color: '#2563eb', stationIds: ['s1', 's2'], sectionIds: ['e1'] }],
      stations: [{ id: 's1', name: 'A', x: 0, y: 0 }, { id: 's2', name: 'B', x: 100, y: 0 }],
      sections: [{ id: 'e1', lineId: 'l1', startStationId: 's1', endStationId: 's2', waypoints: [{ x: 50, y: 20 }] }],
      mapSettings: { hideWaypoints: false }
    },
    false
  );
  assert.equal(forcedHidden.mapSettings.hideWaypoints, true);
});

test('gallery snapshot preserves non-empty proOps and omits empty proOps cleanly', () => {
  const base = {
    lines: [{ id: 'L1', name: '1号线', color: '#2563eb', stationIds: ['S1', 'S2'], sectionIds: ['E1'] }],
    stations: [
      { id: 'S1', name: '起点', x: 0, y: 0 },
      { id: 'S2', name: '终点', x: 240, y: 0 }
    ],
    sections: [{ id: 'E1', lineId: 'L1', startStationId: 'S1', endStationId: 'S2', waypoints: [] }],
    mapSettings: {}
  };
  const emptyClean = snapshot({ ...base, proOps: { schemaVersion: 1, servicePatterns: [] } }, false);
  assert.equal(emptyClean.proOps, undefined);

  const populated = snapshot(
    {
      ...base,
      proOps: {
        schemaVersion: 1,
        lineSpecs: { L1: { rollingStock: '6A', maxSpeedKmh: 120 } },
        stationProfiles: { S1: { hasPassingTrack: true, stationRole: 'cbd' } },
        ridershipConfig: {
          scenario: 'pm_peak',
          demandMultiplier: 1.5,
          transferPenaltyMin: 6,
          logitBeta: 0.16,
          peakHourShare: 0.115,
          demandZones: [{ id: 'dz_1', name: '金融城', kind: 'employment', x: 120, y: 40, radius: 260, strength: 2.0 }]
        },
        servicePatterns: [
          {
            id: 'p1',
            name: '快车',
            code: '快',
            color: '#2563eb',
            category: 'express',
            stopAtStart: true,
            routeSteps: [{ kind: 'section', sectionId: 'E1', lineId: 'L1', fromStationId: 'S1', toStationId: 'S2', stopAtEnd: true }],
            headwaySec: 600,
            bidirectional: true
          }
        ]
      }
    },
    false
  );
  assert.ok(populated.proOps);
  assert.equal(populated.proOps.servicePatterns.length, 1);
  assert.equal(populated.proOps.lineSpecs.L1.maxSpeedKmh, 120);
  // 旧版越行站开关在归一化时迁移为 2 面 4 线待避站型，同时保留车站客流角色与客流预测配置
  assert.equal(populated.proOps.stationProfiles.S1.stationType, 'side_2p4t');
  assert.equal(populated.proOps.stationProfiles.S1.stationRole, 'cbd');
  assert.equal(populated.proOps.stationProfiles.S1.hasPassingTrack, undefined);
  assert.equal(populated.proOps.ridershipConfig.scenario, 'pm_peak');
  assert.equal(populated.proOps.ridershipConfig.demandMultiplier, 1.5);
  assert.equal(populated.proOps.ridershipConfig.demandZones.length, 1);
  assert.equal(populated.proOps.ridershipConfig.demandZones[0].kind, 'employment');
});

test('gallery snapshot and artwork preserve lineStyle and tokyo/london cityStyle presets', () => {
  const snap = snapshot(
    {
      lines: [
        { id: 'L1', name: '京沪国铁', color: '#1f2937', lineStyle: 'rail-checkered', stationIds: ['S1', 'S2'], sectionIds: ['E1'] },
        { id: 'L2', name: '1号线', color: '#e11d48', lineStyle: 'invalid-style', stationIds: ['S2', 'S3'], sectionIds: ['E2'] }
      ],
      stations: [
        { id: 'S1', name: '北京南', x: 0, y: 0 },
        { id: 'S2', name: '枢纽站', x: 160, y: 0 },
        { id: 'S3', name: '东站', x: 320, y: 80 }
      ],
      sections: [
        { id: 'E1', lineId: 'L1', startStationId: 'S1', endStationId: 'S2' },
        { id: 'E2', lineId: 'L2', startStationId: 'S2', endStationId: 'S3' }
      ],
      mapSettings: { cityStyle: 'tokyo', canvasTheme: 'light' }
    },
    false
  );
  assert.equal(snap.mapSettings.cityStyle, 'tokyo');
  assert.equal(snap.lines[0].lineStyle, 'rail-checkered');
  assert.equal(snap.lines[1].lineStyle, undefined);

  const cover = artwork({ title: '国铁样式测试', snapshot: snap, coverCrop: { zoom: 1, x: 0, y: 0 } });
  assert.match(cover.svg, /stroke-dasharray="/);
  assert.match(cover.svg, /stroke-linecap="butt"/);
});

test('all 5 official mega-city seeds carry authentic multi-mode lineStyle and cityStyle presets', () => {
  const seeds = require('./lib/gallerySeeds');
  const getSnap = (id) => snapshot(seeds.find(item => item.id === id).snapshot, false);

  const tk = getSnap('example-tokyo-full');
  assert.equal(tk.mapSettings.cityStyle, 'tokyo');
  assert.equal(tk.lines.find(l => l.id === 'jr_jy').lineStyle, 'rail-checkered');
  assert.equal(tk.lines.find(l => l.id === 'ty_ty').lineStyle, 'suburban-casing');
  assert.equal(tk.lines.find(l => l.id === 'tk_sa').lineStyle, 'tram-fine');
  assert.equal(tk.lines.find(l => l.id === 'tk_g').lineStyle, undefined);
  assert.equal(tk.lines.filter(l => l.lineStyle === 'rail-checkered').length, 19);

  const gba = getSnap('example-gba-full');
  assert.equal(gba.lines.find(l => l.id === 'cr_gsg').lineStyle, 'hsr-double');
  assert.equal(gba.lines.find(l => l.id === 'cr_gs').lineStyle, 'rail-checkered');
  assert.equal(gba.lines.find(l => l.id === 'ic_gzgh').lineStyle, 'suburban-casing');
  assert.equal(gba.lines.find(l => l.id === 'hk_ael').lineStyle, 'suburban-casing');
  assert.equal(gba.lines.find(l => l.id === 'mo_taipa').lineStyle, 'tram-fine');

  const bj = getSnap('example-beijing-full');
  assert.equal(bj.mapSettings.cityStyle, 'beijing');
  assert.equal(bj.lines.find(l => l.id === 'bj_dxj').lineStyle, 'suburban-casing');
  assert.equal(bj.lines.find(l => l.id === 'bj_xj').lineStyle, 'tram-fine');

  const sh = getSnap('example-shanghai-full');
  assert.equal(sh.mapSettings.cityStyle, 'shanghai');
  assert.equal(sh.lines.find(l => l.id === 'line_maglev').lineStyle, 'hsr-double');
  assert.equal(sh.lines.find(l => l.id === 'line_airport').lineStyle, 'suburban-casing');
  assert.equal(sh.lines.find(l => l.id === 'line_pj').lineStyle, 'tram-fine');

  const ny = getSnap('example-newyork-full');
  assert.equal(ny.mapSettings.cityStyle, 'standard');
  assert.equal(ny.lines.find(l => l.id === 'ny_sir').lineStyle, 'suburban-casing');
  assert.equal(ny.lines.find(l => l.id === 'ny_airtrain').lineStyle, 'tram-fine');
});

test('gallery snapshot preserves station subName, build statuses, and showStationSubNames while rendering dashed cover paths', () => {
  const snap = snapshot(
    {
      lines: [{ id: 'l1', name: '1号线', color: '#e11d48', stationIds: ['s1', 's2', 's3'], sectionIds: ['e1', 'e2'] }],
      stations: [
        { id: 's1', name: '朝天门', subName: 'Chaotianmen', x: 0, y: 0 },
        { id: 's2', name: '在建东延', subName: 'East Ext.', status: 'under-construction', x: 120, y: 0 },
        { id: 's3', name: '远期终点', subName: 'Future Term.', status: 'planned', x: 240, y: 0 }
      ],
      sections: [
        { id: 'e1', lineId: 'l1', startStationId: 's1', endStationId: 's2', status: 'under-construction' },
        { id: 'e2', lineId: 'l1', startStationId: 's2', endStationId: 's3', status: 'planned' }
      ],
      mapSettings: { showStationSubNames: false }
    },
    false
  );
  assert.equal(snap.stations[0].subName, 'Chaotianmen');
  assert.equal(snap.stations[1].status, 'under-construction');
  assert.equal(snap.stations[2].status, 'planned');
  assert.equal(snap.sections[0].status, 'under-construction');
  assert.equal(snap.sections[1].status, 'planned');
  assert.equal(snap.mapSettings.showStationSubNames, false);

  const cover = artwork({ title: '在建规划测试', snapshot: snap, coverCrop: { zoom: 1, x: 0, y: 0 } });
  assert.match(cover.svg, /stroke-dasharray="/);
});

test('gallery /api/gallery/works cleanly separates official seeds and community user works via source filter', async () => {
  const registerGallery = require('./lib/galleryRoutes');
  const sampleGraph = {
    lines: [{ id: 'l1', name: '1号线', color: '#2563eb', stationIds: ['s1', 's2'], sectionIds: ['e1'] }],
    stations: [
      { id: 's1', name: '甲站', x: 0, y: 0 },
      { id: 's2', name: '乙站', x: 120, y: 0 }
    ],
    sections: [{ id: 'e1', lineId: 'l1', startStationId: 's1', endStationId: 's2' }],
    mapSettings: { cornerRadius: 16 }
  };

  const userPubOlder = publication({ title: '社区老图', category: 'fictional', description: '用户自绘' }, sampleGraph, {
    name: 'Alice',
    avatar: '',
    official: false
  });
  const userPubNewer = publication({ title: '社区新图', category: 'concept', description: '规划草案' }, sampleGraph, {
    name: 'Bob',
    avatar: '',
    official: false
  });

  let db = {
    gallery: {
      works: [
        {
          id: 'user-work-1',
          ownerId: 'u_alice',
          sourceMapId: 'm_1',
          version: 1,
          published: userPubOlder,
          pending: null,
          visibility: 'public',
          reviewStatus: 'approved',
          featured: true,
          example: false,
          createdAt: '2026-10-01T00:00:00.000Z',
          updatedAt: '2026-10-01T00:00:00.000Z',
          publishedAt: '2026-10-01T00:00:00.000Z'
        },
        {
          id: 'user-work-2',
          ownerId: 'u_bob',
          sourceMapId: 'm_2',
          version: 1,
          published: userPubNewer,
          pending: null,
          visibility: 'public',
          reviewStatus: 'approved',
          featured: false,
          example: false,
          createdAt: '2026-12-20T00:00:00.000Z',
          updatedAt: '2026-12-20T00:00:00.000Z',
          publishedAt: '2026-12-20T00:00:00.000Z'
        }
      ],
      reactions: [],
      reports: [],
      origins: []
    }
  };

  assert.equal(isOfficialWork(db.gallery.works[0]), false);
  assert.equal(summary(db.gallery.works[0]).author.official, false);

  const routes = new Map();
  const mockApp = {
    get: (p, ...handlers) => routes.set(`GET ${p}`, handlers),
    post: (p, ...handlers) => routes.set(`POST ${p}`, handlers),
    put: (p, ...handlers) => routes.set(`PUT ${p}`, handlers)
  };
  registerGallery(mockApp, {
    auth: (_req, _res, next) => next(),
    storage: {},
    JWT_SECRET: 'test-secret',
    readJsonDb: () => db,
    writeJsonDb: (nextDb) => {
      db = nextDb;
    }
  });

  const invokeList = (query = {}) =>
    new Promise((resolve, reject) => {
      const handlers = routes.get('GET /api/gallery/works');
      const req = { headers: {}, query };
      let statusCode = 200;
      const res = {
        set: () => res,
        status: (c) => {
          statusCode = c;
          return res;
        },
        json: (body) => {
          try {
            assert.equal(statusCode, 200);
            resolve(body);
          } catch (err) {
            reject(err);
          }
          return res;
        }
      };
      let idx = 0;
      const next = (err) => {
        if (err) return reject(err);
        const fn = handlers[idx++];
        if (!fn) return;
        Promise.resolve(fn(req, res, next)).catch(reject);
      };
      next();
    });

  const officialRes = await invokeList({ source: 'official', page: '1' });
  assert.equal(officialRes.total, 16);
  assert.ok(officialRes.works.every((w) => w.example && w.author.official === true));

  const communityRes = await invokeList({ source: 'community', page: '1' });
  assert.equal(communityRes.total, 2);
  assert.deepEqual(
    communityRes.works.map((w) => w.id),
    ['user-work-2', 'user-work-1']
  );
  assert.ok(communityRes.works.every((w) => !w.example && w.author.official === false));

  const userAliasRes = await invokeList({ source: 'user', category: 'concept' });
  assert.equal(userAliasRes.total, 1);
  assert.equal(userAliasRes.works[0].id, 'user-work-2');

  const allRes = await invokeList({ sort: 'featured' });
  assert.equal(allRes.total, 18);
});
