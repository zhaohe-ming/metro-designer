// 后端专业运营归一化：与 src/pro-ops/types.ts normalizeProOpsDocument 保持同口径（站型迁移 / 复复线 / 多段直通）
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeProOpsDocument } = require('./lib/proOps');

test('station profiles migrate legacy passing / turnback switches to station types', () => {
  const doc = normalizeProOpsDocument({
    lineSpecs: { L1: { rollingStock: '6A', passingLoopStationIds: ['S3', 'S5', 'S7'] } },
    stationProfiles: {
      P: { hasPassingTrack: true },
      PT: { hasPassingTrack: true, hasTurnback: true },
      T: { hasTurnback: true, dwellSec: 40 },
      S5: { hasPassingTrack: false },
      S7: { dwellSec: 45 },
      NEW: { stationType: 'through_track', turnbackMode: 'none', hasPassingTrack: false },
      BAD: { stationType: 'nope' }
    }
  });
  assert.deepEqual(doc.stationProfiles.P, { stationType: 'side_2p4t' });
  assert.deepEqual(doc.stationProfiles.PT, { stationType: 'side_2p4t', turnbackMode: 'rear' });
  assert.deepEqual(doc.stationProfiles.T, { stationType: 'terminal_rear', dwellSec: 40 });
  assert.deepEqual(doc.stationProfiles.NEW, { stationType: 'through_track' });
  assert.equal(doc.stationProfiles.BAD, undefined);
  // 旧 passingLoopStationIds：未设置过的车站迁移为待避站型，明确关闭过的保持不变
  assert.deepEqual(doc.stationProfiles.S3, { stationType: 'side_2p4t' });
  assert.deepEqual(doc.stationProfiles.S5, { stationType: 'island_1p2t' });
  assert.deepEqual(doc.stationProfiles.S7, { dwellSec: 45, stationType: 'side_2p4t' });
});

test('section overrides keep quad-track lanes only when 2 tracks per direction', () => {
  const doc = normalizeProOpsDocument({
    sectionOverrides: {
      q: { tracksPerDirection: 2, fastTrackCategories: ['express', 'bogus', 'nonstop'] },
      qd: { tracksPerDirection: 3 },
      single: { tracksPerDirection: 1, fastTrackCategories: ['express'] },
      lim: { speedLimitKmh: 60, tracksPerDirection: 2 }
    }
  });
  assert.deepEqual(doc.sectionOverrides.q, { tracksPerDirection: 2, fastTrackCategories: ['express', 'nonstop'] });
  assert.deepEqual(doc.sectionOverrides.qd, { tracksPerDirection: 2 });
  assert.equal(doc.sectionOverrides.single, undefined);
  assert.deepEqual(doc.sectionOverrides.lim, { speedLimitKmh: 60, tracksPerDirection: 2 });
});

test('multi-segment through services round-trip, legacy single-connection through services are split into segments', () => {
  const segments = [
    { lineId: 'A', fromStationId: 'A0', toStationId: 'H', code: '特急', category: 'nonstop', stopMode: 'list', stopStationIds: ['H'] },
    { lineId: 'B', fromStationId: 'H', toStationId: 'B5', code: '各停', category: 'local', stopMode: 'all', stopStationIds: ['ignored'], viaConnectionId: 'conn_h' }
  ];
  const doc = normalizeProOpsDocument({
    servicePatterns: [
      {
        id: 'multi',
        name: '直通',
        code: '直通',
        category: 'through',
        routeSteps: [{ kind: 'section', sectionId: 'a', lineId: 'A', fromStationId: 'A0', toStationId: 'H', stopAtEnd: true, segmentIndex: 0 }],
        segments
      },
      {
        id: 'legacy',
        name: '旧直通',
        code: '跨线',
        category: 'through',
        routeSteps: [
          { kind: 'section', sectionId: 'a2h', lineId: 'A', fromStationId: 'A2', toStationId: 'H', stopAtEnd: true },
          { kind: 'connection', connectionId: 'conn_h', fromLineId: 'A', fromStationId: 'H', toLineId: 'B', toStationId: 'H', stopAtEnd: true },
          { kind: 'section', sectionId: 'bh1', lineId: 'B', fromStationId: 'H', toStationId: 'B1', stopAtEnd: false },
          { kind: 'section', sectionId: 'b12', lineId: 'B', fromStationId: 'B1', toStationId: 'B2', stopAtEnd: true }
        ]
      },
      {
        id: 'plain',
        name: '普通',
        routeSteps: [{ kind: 'section', sectionId: 'a', lineId: 'A', fromStationId: 'A0', toStationId: 'A1', stopAtEnd: true }]
      }
    ]
  });
  const [multi, legacy, plain] = doc.servicePatterns;
  assert.deepEqual(multi.segments, [segments[0], { ...segments[1], stopStationIds: [] }]);
  assert.equal(multi.routeSteps[0].segmentIndex, 0);

  assert.equal(legacy.segments.length, 2);
  assert.deepEqual(legacy.segments[0], {
    lineId: 'A',
    fromStationId: 'A2',
    toStationId: 'H',
    code: '跨线',
    category: 'through',
    stopMode: 'all',
    stopStationIds: []
  });
  assert.deepEqual(legacy.segments[1], {
    lineId: 'B',
    fromStationId: 'H',
    toStationId: 'B2',
    code: '跨线',
    category: 'through',
    stopMode: 'list',
    stopStationIds: ['B2'],
    viaConnectionId: 'conn_h'
  });
  assert.deepEqual(legacy.routeSteps.map((s) => s.segmentIndex), [0, 1, 1, 1]);
  assert.equal(plain.segments, undefined);
});
