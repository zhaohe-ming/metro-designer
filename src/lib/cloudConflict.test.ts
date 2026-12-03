import {
  buildConflictCopyName,
  extractSaveConflict,
  isCloudMapNewer
} from './cloudConflict';

describe('cloudConflict helpers', () => {
  test('isCloudMapNewer prefers revision comparison over timestamps', () => {
    expect(
      isCloudMapNewer(
        { id: 'm1', revision: 3, updatedAt: '2026-12-03T10:00:00.000Z' },
        { id: 'm1', revision: 2, updatedAt: '2026-12-03T10:05:00.000Z' }
      )
    ).toBe(true);

    expect(
      isCloudMapNewer(
        { id: 'm1', revision: 2, updatedAt: '2026-12-03T10:05:00.000Z' },
        { id: 'm1', revision: 2, updatedAt: '2026-12-03T10:00:00.000Z' }
      )
    ).toBe(false);
  });

  test('isCloudMapNewer falls back to updatedAt when revision is absent', () => {
    expect(
      isCloudMapNewer(
        { id: 'm1', updatedAt: '2026-12-03T10:05:00.000Z' },
        { id: 'm1', updatedAt: '2026-12-03T10:00:00.000Z' }
      )
    ).toBe(true);

    expect(
      isCloudMapNewer(
        { id: 'm1', updatedAt: '2026-12-03T10:00:00.000Z' },
        { id: 'm1', updatedAt: '2026-12-03T10:00:00.000Z' }
      )
    ).toBe(false);

    expect(
      isCloudMapNewer(
        { id: 'm2', revision: 9, updatedAt: '2026-12-03T10:05:00.000Z' },
        { id: 'm1', revision: 1, updatedAt: '2026-12-03T10:00:00.000Z' }
      )
    ).toBe(false);
  });

  test('buildConflictCopyName avoids stacking suffixes and respects 40-char limit', () => {
    const fixedDate = new Date(2026, 11, 3, 23, 18);
    expect(buildConflictCopyName('广州地铁', fixedDate)).toBe('广州地铁（本机副本 12-03 23:18）');
    expect(buildConflictCopyName('广州地铁（本机副本 12-01 09:05）', fixedDate)).toBe(
      '广州地铁（本机副本 12-03 23:18）'
    );
    const veryLong = '超长城市轨道交通线网综合远期规划测试方案名称超过四十个字符限制的例子';
    const copyName = buildConflictCopyName(veryLong, fixedDate);
    expect(copyName.length).toBeLessThanOrEqual(40);
    expect(copyName.endsWith('（本机副本 12-03 23:18）')).toBe(true);
  });

  test('extractSaveConflict parses 409 conflict payload and ignores other errors', () => {
    const fallback = {
      mapId: 'map_1',
      mapName: '上海地铁',
      localCounts: { lineCount: 3, stationCount: 40, sectionCount: 38 },
      localUpdatedAt: '2026-12-03T10:00:00.000Z',
      localRevision: 2
    };
    expect(extractSaveConflict({ status: 500, message: 'boom' }, fallback)).toBeNull();

    const parsed = extractSaveConflict(
      {
        status: 409,
        code: 'MAP_VERSION_CONFLICT',
        data: {
          serverMap: {
            id: 'map_1',
            name: '上海地铁',
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-03T10:15:00.000Z',
            revision: 4,
            lineCount: 5,
            stationCount: 62,
            sectionCount: 58
          }
        }
      },
      fallback
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.serverMap.revision).toBe(4);
    expect(parsed?.serverMap.lineCount).toBe(5);
    expect(parsed?.localRevision).toBe(2);
    expect(parsed?.localCounts.stationCount).toBe(40);
  });
});
