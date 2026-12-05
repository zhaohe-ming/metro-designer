import { DocumentSession } from './documentSession';
import {
  hydrateCloudProOpsForBackup,
  inspectMetroProjectLimits,
  reconcileDeduplicatedDraftCreate,
  resolvePostCreateProOpsLoadedMapId,
  resolveProOpsLoadGate,
  shouldClearDirtyAfterLocalSave
} from './projectLifecycle';
import { createEmptyProOpsDocument, MAX_PRO_OPS_SERVICE_PATTERNS } from '../pro-ops/types';

describe('projectLifecycle guards', () => {
  test('resolveProOpsLoadGate locks editing from frame 0 while entering Pro Ops on an unhydrated cloud map', () => {
    // Entering Pro Ops on an unhydrated cloud map starts locked ('loading') even before fetch effect fires
    expect(
      resolveProOpsLoadGate({
        workspaceMode: 'pro',
        cloudMapId: 'map_1',
        isSignedIn: true,
        loadedMapId: null,
        fetchState: 'ready'
      })
    ).toBe('loading');

    // Fetch error stays locked ('error') so user cannot overwrite cloud services with empty doc
    expect(
      resolveProOpsLoadGate({
        workspaceMode: 'pro',
        cloudMapId: 'map_1',
        isSignedIn: true,
        loadedMapId: null,
        fetchState: 'error'
      })
    ).toBe('error');

    // Once loadedMapId matches cloudMapId -> unlocked ('ready')
    expect(
      resolveProOpsLoadGate({
        workspaceMode: 'pro',
        cloudMapId: 'map_1',
        isSignedIn: true,
        loadedMapId: 'map_1',
        fetchState: 'ready'
      })
    ).toBe('ready');

    // Studio mode or local/unsaved project stays 'ready'
    expect(
      resolveProOpsLoadGate({
        workspaceMode: 'studio',
        cloudMapId: 'map_1',
        isSignedIn: true,
        loadedMapId: null,
        fetchState: 'ready'
      })
    ).toBe('ready');
    expect(
      resolveProOpsLoadGate({
        workspaceMode: 'pro',
        cloudMapId: null,
        isSignedIn: true,
        loadedMapId: null,
        fetchState: 'ready'
      })
    ).toBe('ready');
  });

  test('hydrateCloudProOpsForBackup returns failed on network error instead of silently exporting incomplete backup', async () => {
    const session = new DocumentSession();
    const ticket = session.capture();

    const failed = await hydrateCloudProOpsForBackup({
      session,
      ticket,
      cloudMapId: 'map_cloud',
      isSignedIn: true,
      loadedMapId: null,
      proOpsDirty: false,
      currentProOps: null,
      fetchProOps: async () => {
        throw new Error('network offline');
      }
    });
    expect(failed.status).toBe('failed');
    if (failed.status === 'failed') {
      expect(failed.error.message).toMatch(/network offline/);
    }

    // Explicit opt-in skipCloudFetch succeeds with current memory
    const linesOnly = await hydrateCloudProOpsForBackup({
      session,
      ticket,
      cloudMapId: 'map_cloud',
      isSignedIn: true,
      loadedMapId: null,
      proOpsDirty: false,
      currentProOps: null,
      skipCloudFetch: true,
      fetchProOps: async () => {
        throw new Error('should not be called');
      }
    });
    expect(linesOnly).toEqual({
      status: 'ready',
      proOps: null,
      fetchedFromCloud: false
    });
  });

  test('hydrateCloudProOpsForBackup detects stale document switch during async fetch', async () => {
    const session = new DocumentSession();
    const ticket = session.capture();

    const result = await hydrateCloudProOpsForBackup({
      session,
      ticket,
      cloudMapId: 'map_cloud',
      isSignedIn: true,
      loadedMapId: null,
      proOpsDirty: false,
      currentProOps: null,
      fetchProOps: async () => {
        session.reset(); // user opened another project mid-flight
        return { proOps: createEmptyProOpsDocument() };
      }
    });
    expect(result.status).toBe('stale');
  });

  test('shouldClearDirtyAfterLocalSave only clears dirty for unchanged complete backups', () => {
    const session = new DocumentSession();
    const ticket = session.capture();

    // Complete backup with no edits during async save -> clear dirty
    expect(shouldClearDirtyAfterLocalSave(session, ticket)).toBe(true);

    // Incomplete backup (skipped failed cloud proOps) -> MUST NOT clear dirty
    expect(shouldClearDirtyAfterLocalSave(session, ticket, { exportedWithoutCloudProOps: true })).toBe(false);

    // User kept editing while Windows save dialog was open -> MUST NOT clear dirty
    session.edit();
    expect(shouldClearDirtyAfterLocalSave(session, ticket)).toBe(false);

    // User switched to another document -> MUST NOT clear dirty
    const ticket2 = session.capture();
    session.reset();
    expect(shouldClearDirtyAfterLocalSave(session, ticket2)).toBe(false);
  });

  test('inspectMetroProjectLimits warns before silently truncating >200 service patterns', () => {
    const withinLimit = JSON.stringify({
      lines: [],
      stations: [],
      sections: [],
      proOps: { servicePatterns: Array.from({ length: MAX_PRO_OPS_SERVICE_PATTERNS }, (_, i) => ({ id: `s${i}` })) }
    });
    expect(inspectMetroProjectLimits(withinLimit)).toBeNull();

    const overLimit = JSON.stringify({
      lines: [],
      stations: [],
      sections: [],
      proOps: { servicePatterns: Array.from({ length: MAX_PRO_OPS_SERVICE_PATTERNS + 17 }, (_, i) => ({ id: `s${i}` })) }
    });
    expect(inspectMetroProjectLimits(overLimit)).toEqual({
      rawServicePatternCount: MAX_PRO_OPS_SERVICE_PATTERNS + 17,
      maxServicePatterns: MAX_PRO_OPS_SERVICE_PATTERNS,
      truncatedCount: 17
    });
  });

  test('resolvePostCreateProOpsLoadedMapId keeps copy pending when server copied unloaded source proOps', () => {
    // Conflict "Save as copy" from a cloud map whose proOps was NOT loaded in memory -> MUST stay null
    expect(
      resolvePostCreateProOpsLoadedMapId({
        newMapId: 'copy_map_2',
        sentAtomicProOps: false,
        sourcePrivateMapId: 'orig_map_1',
        sourceProOpsAlreadyLoaded: false
      })
    ).toBeNull();

    // If atomicProOps was sent alongside create -> safe to mark loaded
    expect(
      resolvePostCreateProOpsLoadedMapId({
        newMapId: 'copy_map_2',
        sentAtomicProOps: true,
        sourcePrivateMapId: 'orig_map_1',
        sourceProOpsAlreadyLoaded: false
      })
    ).toBe('copy_map_2');

    // Brand-new map with no sourcePrivateMapId -> safe to mark loaded
    expect(
      resolvePostCreateProOpsLoadedMapId({
        newMapId: 'brand_new_3',
        sentAtomicProOps: false,
        sourcePrivateMapId: null,
        sourceProOpsAlreadyLoaded: false
      })
    ).toBe('brand_new_3');
  });

  test('reconcileDeduplicatedDraftCreate persists edits after lost first response and flags conflict when cloud moved ahead', async () => {
    // 1) Normal non-deduplicated creation -> returns directly without extra update
    let updateCalls = 0;
    const normal = await reconcileDeduplicatedDraftCreate({
      created: { map: { id: 'm1', revision: 1, stationCount: 3 }, deduplicated: false },
      commitUpdate: async () => {
        updateCalls += 1;
        return { map: { id: 'm1', revision: 2, stationCount: 4 } };
      }
    });
    expect(normal).toEqual({ kind: 'saved', map: { id: 'm1', revision: 1, stationCount: 3 } });
    expect(updateCalls).toBe(0);

    // 2) First response lost -> user added a station -> retry hits deduplicated with cloud revision === 1 -> auto-commits update
    const recovered = await reconcileDeduplicatedDraftCreate({
      created: { map: { id: 'm1', revision: 1, stationCount: 3 }, deduplicated: true },
      commitUpdate: async (existing) => {
        updateCalls += 1;
        expect(existing.id).toBe('m1');
        expect(existing.revision).toBe(1);
        return { map: { id: 'm1', revision: 2, stationCount: 4 } };
      }
    });
    expect(recovered).toEqual({ kind: 'saved', map: { id: 'm1', revision: 2, stationCount: 4 } });
    expect(updateCalls).toBe(1);

    // 3) Another device already advanced cloud map to revision 3 -> returns conflict without overwriting
    const conflict = await reconcileDeduplicatedDraftCreate({
      created: { map: { id: 'm1', revision: 3, stationCount: 5 }, deduplicated: true },
      commitUpdate: async () => {
        updateCalls += 1;
        throw new Error('must not auto-overwrite when revision > 1');
      }
    });
    expect(conflict).toEqual({ kind: 'conflict', existingMap: { id: 'm1', revision: 3, stationCount: 5 } });
    expect(updateCalls).toBe(1);
  });
});
