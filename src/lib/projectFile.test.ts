import fs from 'fs';
import path from 'path';
import { DEFAULT_MAP_SETTINGS } from '../types';
import { createEmptyProOpsDocument, DEFAULT_PRO_RIDERSHIP_CONFIG } from '../pro-ops/types';
import {
  METRO_PROJECT_FORMAT,
  parseMetroProjectJson,
  sanitizeProjectFilename,
  serializeMetroProject
} from './projectFile';

describe('projectFile serialization & compatibility', () => {
  test('round-trips .metro project data including viewport and currentLineId', () => {
    const raw = serializeMetroProject({
      name: '天津线网规划.metro',
      lines: [{ id: 'l1', name: '1号线', color: '#e11d48', stationIds: ['s1', 's2'], sectionIds: ['sec1'] }],
      stations: [
        { id: 's1', name: '刘园', x: 100, y: 120 },
        { id: 's2', name: '西站', x: 220, y: 120 }
      ],
      sections: [{ id: 'sec1', lineId: 'l1', startStationId: 's1', endStationId: 's2' }],
      mapSettings: { ...DEFAULT_MAP_SETTINGS, cornerRadius: 16 },
      currentLineId: 'l1',
      viewport: { scale: 1.25, x: -40, y: 30 }
    });

    const parsed = parseMetroProjectJson(raw, 'fallback.metro');
    expect(parsed.format).toBe(METRO_PROJECT_FORMAT);
    expect(parsed.name).toBe('天津线网规划');
    expect(parsed.lines).toHaveLength(1);
    expect(parsed.stations).toHaveLength(2);
    expect(parsed.mapSettings.cornerRadius).toBe(16);
    expect(parsed.viewport).toEqual({ scale: 1.25, x: -40, y: 30 });
  });

  test('compatibly parses legacy guest draft backup JSON', () => {
    const legacyJson = JSON.stringify({
      version: 1,
      id: 'draft_1',
      updatedAt: 1700000000000,
      name: '',
      lines: [],
      stations: [{ id: 'st1', name: '人民广场', x: 50, y: 80 }],
      sections: [],
      mapSettings: DEFAULT_MAP_SETTINGS
    });
    const parsed = parseMetroProjectJson(legacyJson, '上海备份.json');
    expect(parsed.name).toBe('上海备份');
    expect(parsed.stations[0].name).toBe('人民广场');
  });

  test('sanitizes unsafe Windows filename characters and rejects invalid JSON', () => {
    expect(sanitizeProjectFilename('1号线: 东段/西段?.metro')).toBe('1号线_ 东段_西段_');
    expect(() => parseMetroProjectJson('{bad json')).toThrow(/有效/);
    expect(() => parseMetroProjectJson('{"hello":1}')).toThrow(/线路与站点/);
  });

  test('preserves invisible track junction kind and hidden labelPosition across .metro round-trip', () => {
    const raw = serializeMetroProject({
      name: '机场线测试',
      lines: [{ id: 'cap', name: '首都机场线', color: '#A192B2', stationIds: ['s1', 'j1', 's2'], sectionIds: ['e1', 'e2'] }],
      stations: [
        { id: 's1', name: '三元桥', x: 0, y: 0 },
        { id: 'j1', name: '分岔点', kind: 'junction', x: 100, y: 0 },
        { id: 's2', name: '3号航站楼', x: 200, y: 40 }
      ],
      sections: [
        { id: 'e1', lineId: 'cap', startStationId: 's1', endStationId: 'j1' },
        { id: 'e2', lineId: 'cap', startStationId: 'j1', endStationId: 's2' }
      ],
      mapSettings: DEFAULT_MAP_SETTINGS
    });
    const parsed = parseMetroProjectJson(raw);
    const junc = parsed.stations.find((s) => s.id === 'j1')!;
    expect(junc.kind).toBe('junction');
    expect(junc.labelPosition).toBe('hidden');
  });

  test('normalizes legacy .metro partial proOps without throwing on header servicePatterns.length', () => {
    // Self-contained legacy .metro payload mirroring historical partial proOps (missing servicePatterns, partial lineSpecs + sharedTrackLinePairs)
    const legacyPartialPayload = JSON.stringify({
      format: METRO_PROJECT_FORMAT,
      version: 1,
      name: '上海轨道交通全网_1993-2025',
      lines: [
        { id: 'sh_1', name: '1号线', color: '#E4002B', stationIds: ['s1', 's2'], sectionIds: ['e1'] },
        { id: 'sh_3', name: '3号线', color: '#FFD100', stationIds: ['s1', 's2'], sectionIds: ['e2'] }
      ],
      stations: [
        { id: 's1', name: '上海火车站', x: 0, y: 0 },
        { id: 's2', name: '宝山路', x: 120, y: 0 }
      ],
      sections: [
        { id: 'e1', lineId: 'sh_1', startStationId: 's1', endStationId: 's2' },
        { id: 'e2', lineId: 'sh_3', startStationId: 's1', endStationId: 's2' }
      ],
      mapSettings: DEFAULT_MAP_SETTINGS,
      proOps: {
        lineSpecs: {
          sh_1: { trainType: '8A', maxSpeedKmh: 80 }
        },
        sharedTrackLinePairs: ['sh_1|sh_3']
      }
    });

    const verifyRoundTrip = (rawText: string, fileName: string) => {
      const parsed = parseMetroProjectJson(rawText, fileName);

      expect(parsed.proOps).toBeDefined();
      expect(Array.isArray(parsed.proOps!.servicePatterns)).toBe(true);
      expect(parsed.proOps!.servicePatterns.length).toBe(0);
      expect(Object.keys(parsed.proOps!.lineSpecs).length).toBeGreaterThan(0);
      expect((parsed.proOps!.sharedTrackLinePairs || []).length).toBeGreaterThan(0);

      // Round-trip save -> reopen preserves normalized proOps
      const reserialized = serializeMetroProject({
        name: parsed.name,
        lines: parsed.lines,
        stations: parsed.stations,
        sections: parsed.sections,
        mapSettings: parsed.mapSettings,
        currentLineId: parsed.currentLineId,
        viewport: parsed.viewport,
        proOps: parsed.proOps
      });
      const reopened = parseMetroProjectJson(reserialized, fileName);
      expect(reopened.proOps).toBeDefined();
      expect(Array.isArray(reopened.proOps!.servicePatterns)).toBe(true);
      expect(Object.keys(reopened.proOps!.lineSpecs)).toEqual(Object.keys(parsed.proOps!.lineSpecs));
      expect(reopened.proOps!.sharedTrackLinePairs).toEqual(parsed.proOps!.sharedTrackLinePairs);
    };

    verifyRoundTrip(legacyPartialPayload, '上海轨道交通全网_1993-2025.metro');

    // Also verify the real local archive if present on developer workstations (excluded from git repo)
    const shanghaiPath = path.resolve(process.cwd(), '上海轨道交通全网_1993-2025.metro');
    if (fs.existsSync(shanghaiPath)) {
      verifyRoundTrip(fs.readFileSync(shanghaiPath, 'utf8'), '上海轨道交通全网_1993-2025.metro');
    }
  });

  test('preserves ridership-only and demand-zone-only proOps edits across .metro save -> reopen', () => {
    const doc = createEmptyProOpsDocument();
    doc.ridershipConfig = {
      ...DEFAULT_PRO_RIDERSHIP_CONFIG,
      demandZones: [
        {
          id: 'dz_1',
          name: '金融城核',
          kind: 'employment',
          x: 320,
          y: 180,
          radius: 260,
          strength: 2.2
        }
      ]
    };
    const raw = serializeMetroProject({
      name: '仅改客流需求区',
      lines: [{ id: 'l1', name: '1号线', color: '#2563eb', stationIds: ['s1', 's2'], sectionIds: ['e1'] }],
      stations: [
        { id: 's1', name: '西站', x: 0, y: 0 },
        { id: 's2', name: '金融城', x: 320, y: 180 }
      ],
      sections: [{ id: 'e1', lineId: 'l1', startStationId: 's1', endStationId: 's2' }],
      mapSettings: DEFAULT_MAP_SETTINGS,
      proOps: doc
    });
    const parsed = parseMetroProjectJson(raw, '仅改客流需求区.metro');
    expect(parsed.proOps).toBeDefined();
    expect(parsed.proOps!.ridershipConfig?.demandZones).toHaveLength(1);
    expect(parsed.proOps!.ridershipConfig?.demandZones?.[0]).toMatchObject({
      id: 'dz_1',
      name: '金融城核',
      kind: 'employment',
      radius: 260,
      strength: 2.2
    });

    // Also verify modifying demandMultiplier alone (without demandZones) preserves proOps
    const multDoc = createEmptyProOpsDocument();
    multDoc.ridershipConfig = { ...DEFAULT_PRO_RIDERSHIP_CONFIG, demandMultiplier: 1.6 };
    const rawMult = serializeMetroProject({
      name: '仅改客流倍率',
      lines: [{ id: 'l1', name: '1号线', color: '#2563eb', stationIds: ['s1', 's2'], sectionIds: ['e1'] }],
      stations: [
        { id: 's1', name: 'A', x: 0, y: 0 },
        { id: 's2', name: 'B', x: 100, y: 0 }
      ],
      sections: [{ id: 'e1', lineId: 'l1', startStationId: 's1', endStationId: 's2' }],
      mapSettings: DEFAULT_MAP_SETTINGS,
      proOps: multDoc
    });
    const parsedMult = parseMetroProjectJson(rawMult, '仅改客流倍率.metro');
    expect(parsedMult.proOps?.ridershipConfig?.demandMultiplier).toBe(1.6);
  });
});
