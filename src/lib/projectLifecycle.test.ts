import { DocumentSession } from './documentSession';
import {
  hydrateCloudProOpsForBackup,
  inspectMetroProjectLimits,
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
});
