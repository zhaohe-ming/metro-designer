import {
  clearClientOfflineLease,
  createFreeEnforcedMembership,
  DEFAULT_UNRESTRICTED_MEMBERSHIP,
  formatMembershipExpiry,
  FREE_TIER_LIMITS,
  getTierDisplayMeta,
  OfflineEntitlementLease,
  resolveClientMembership
} from './membership';
import { clearAuthSession, setStoredToken } from './authSession';

function makeMockLease(overrides: Partial<OfflineEntitlementLease['payload']> = {}): OfflineEntitlementLease {
  const now = Date.now();
  return {
    v: 1,
    alg: 'Ed25519',
    kid: 'testkid123456789',
    signature: 'mock_signature',
    publicKeyPem: '-----BEGIN PUBLIC KEY-----\nMOCK\n-----END PUBLIC KEY-----',
    payload: {
      v: 1,
      userId: 'u_pro',
      tier: 'pro',
      mode: 'live',
      isAdmin: false,
      foundingNumber: null,
      source: 'invite',
      membershipExpiresAt: new Date(now + 20 * 86400_000).toISOString(),
      issuedAt: new Date(now - 60_000).toISOString(),
      leaseExpiresAt: new Date(now + 14 * 86400_000).toISOString(),
      limits: {
        ...DEFAULT_UNRESTRICTED_MEMBERSHIP.limits,
        maxCloudMaps: 50,
        aiDailyEditLimit: 30,
        aiDailyTranslateLimit: 120
      },
      ...overrides
    }
  };
}

describe('membership helpers', () => {
  const origFetch = global.fetch;

  beforeEach(() => {
    localStorage.clear();
    clearAuthSession();
    delete (window as any).metroDesktop;
  });

  afterEach(() => {
    global.fetch = origFetch;
    localStorage.clear();
    clearAuthSession();
    delete (window as any).metroDesktop;
  });

  test('default unrestricted snapshot hides UI and enforces zero limits for regular users', () => {
    expect(DEFAULT_UNRESTRICTED_MEMBERSHIP.uiVisible).toBe(false);
    expect(DEFAULT_UNRESTRICTED_MEMBERSHIP.enforced).toBe(false);
    expect(DEFAULT_UNRESTRICTED_MEMBERSHIP.limits.allowSvgExport).toBe(true);
    expect(DEFAULT_UNRESTRICTED_MEMBERSHIP.limits.allowSignageSvg).toBe(true);
    expect(DEFAULT_UNRESTRICTED_MEMBERSHIP.limits.exportWatermark).toBe(false);
    expect(DEFAULT_UNRESTRICTED_MEMBERSHIP.limits.videoWatermark).toBe(false);
    expect(DEFAULT_UNRESTRICTED_MEMBERSHIP.limits.maxCloudMaps).toBeNull();
    expect(DEFAULT_UNRESTRICTED_MEMBERSHIP.limits.maxProOpsPatterns).toBeNull();
    expect(DEFAULT_UNRESTRICTED_MEMBERSHIP.limits.allowFullRidership).toBe(true);
  });

  test('tier display meta and expiry formatting cover free, pro, and founding cleanly', () => {
    expect(getTierDisplayMeta('free').shortLabel).toBe('Free');
    expect(getTierDisplayMeta('pro').toneClass).toBe('is-pro');
    expect(getTierDisplayMeta('founding').toneClass).toBe('is-founding');

    expect(formatMembershipExpiry(null, 'founding')).toBe('永久有效');
    expect(formatMembershipExpiry(null, 'free')).toBe('基础功能永久免费');
    const future = new Date(Date.now() + 10 * 86400_000).toISOString();
    expect(formatMembershipExpiry(future, 'pro')).toContain('剩余 10 天');
  });

  test('in admin_only mode, logged-out/regular users stay unrestricted while admin can test offline Pro lease', async () => {
    global.fetch = jest.fn(async (input: any) => {
      const url = String(input);
      if (url.includes('/api/auth/registration-policy')) {
        return {
          ok: true,
          json: async () => ({
            membershipMode: 'admin_only',
            phase: 'early_bird',
            earlyBirdActive: true,
            earlyBirdEndAt: null,
            graceActive: false,
            graceEndAt: null,
            inviteGateMode: 'off',
            inviteRequired: false,
            pricing: DEFAULT_UNRESTRICTED_MEMBERSHIP.pricing
          })
        } as any;
      }
      throw new Error('offline');
    }) as any;

    const guestSnap = await resolveClientMembership({ userId: null });
    expect(guestSnap.enforced).toBe(false);
    expect(guestSnap.uiVisible).toBe(false);

    // Admin signs in online with simulated Pro -> receives signed offline lease
    const adminLease = makeMockLease({ userId: 'u_admin', mode: 'admin_only', isAdmin: true, tier: 'pro' });
    setStoredToken('tok_admin');
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        ...DEFAULT_UNRESTRICTED_MEMBERSHIP,
        mode: 'admin_only',
        uiVisible: true,
        enforced: true,
        isAdmin: true,
        effectiveTier: 'pro',
        realTier: 'free',
        adminOverrideTier: 'pro',
        offlineLease: adminLease
      })
    })) as any;

    const onlineAdmin = await resolveClientMembership({ userId: 'u_admin' });
    expect(onlineAdmin.effectiveTier).toBe('pro');
    expect(onlineAdmin.offlineLease?.payload.userId).toBe('u_admin');

    // Disconnect network -> Admin continues on offline Pro lease
    global.fetch = jest.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as any;
    const offlineAdmin = await resolveClientMembership({ userId: 'u_admin' });
    expect(offlineAdmin.effectiveTier).toBe('pro');
    expect(offlineAdmin.enforced).toBe(true);
    expect(offlineAdmin.offlineActive).toBe(true);
    expect(offlineAdmin.limits.allowSvgExport).toBe(true);
  });

  test('in live mode, logged-out and offline Free desktop users are enforced at Free limits while verified Pro desktop lease works offline', async () => {
    let desktopState: any = {
      mode: 'admin_only',
      lease: null,
      leaseStatus: 'none',
      maxSeenMs: 0,
      adminOfflineFreeUserId: null
    };
    (window as any).metroDesktop = {
      version: '1.3.2',
      getOfflineEntitlementState: jest.fn(async () => ({ ...desktopState })),
      syncOfflineEntitlementState: jest.fn(async (patch: any) => {
        if (patch.mode) desktopState.mode = patch.mode;
        if (patch.clearLease) {
          desktopState.lease = null;
          desktopState.leaseStatus = 'none';
          desktopState.adminOfflineFreeUserId = null;
        } else if ('lease' in patch) {
          desktopState.lease = patch.lease;
          desktopState.leaseStatus = patch.lease ? 'valid' : 'none';
        }
        return { ...desktopState };
      }),
      clearOfflineEntitlementLease: jest.fn(async () => {
        desktopState.lease = null;
        desktopState.leaseStatus = 'none';
        desktopState.adminOfflineFreeUserId = null;
        return { ...desktopState };
      })
    };

    // 1) Logged-out desktop fetches policy -> mode=live latches and enforces Free limits
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        membershipMode: 'live',
        phase: 'early_bird',
        earlyBirdActive: true,
        earlyBirdEndAt: null,
        graceActive: false,
        graceEndAt: null,
        inviteGateMode: 'off',
        inviteRequired: false,
        pricing: DEFAULT_UNRESTRICTED_MEMBERSHIP.pricing
      })
    })) as any;

    const liveGuest = await resolveClientMembership({ userId: null });
    expect(liveGuest.mode).toBe('live');
    expect(liveGuest.enforced).toBe(true);
    expect(liveGuest.uiVisible).toBe(true);
    expect(liveGuest.effectiveTier).toBe('free');
    expect(liveGuest.limits).toEqual(FREE_TIER_LIMITS);

    // 2) Go completely offline while logged out -> STILL enforced Free (no bypass!)
    global.fetch = jest.fn(async () => {
      throw new TypeError('offline');
    }) as any;
    const offlineGuest = await resolveClientMembership({ userId: null });
    expect(offlineGuest.enforced).toBe(true);
    expect(offlineGuest.effectiveTier).toBe('free');
    expect(offlineGuest.limits.videoMaxResolution).toBe('720p');
    expect(offlineGuest.limits.videoWatermark).toBe(true);
    expect(offlineGuest.limits.allowSvgExport).toBe(false);

    // 3) Paid Pro user signs in online -> desktop DPAPI store caches verified Pro lease
    const proLease = makeMockLease({ userId: 'u_pro', mode: 'live', tier: 'pro' });
    setStoredToken('tok_pro');
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        ...createFreeEnforcedMembership(null, { mode: 'live' }),
        effectiveTier: 'pro',
        realTier: 'pro',
        limits: proLease.payload.limits,
        offlineLease: proLease
      })
    })) as any;
    const onlinePro = await resolveClientMembership({ userId: 'u_pro' });
    expect(onlinePro.effectiveTier).toBe('pro');

    // 4) Pro user unplugs Wi-Fi -> continues working offline at Pro tier (even if idle session cleared!)
    global.fetch = jest.fn(async () => {
      throw new TypeError('offline');
    }) as any;
    const offlineProSignedIn = await resolveClientMembership({ userId: 'u_pro' });
    expect(offlineProSignedIn.effectiveTier).toBe('pro');
    expect(offlineProSignedIn.offlineActive).toBe(true);
    expect(offlineProSignedIn.limits.videoMaxResolution).toBe('1080p');
    expect(offlineProSignedIn.limits.allowSvgExport).toBe(true);

    clearAuthSession();
    const offlineProAfter7dIdle = await resolveClientMembership({ userId: null });
    expect(offlineProAfter7dIdle.effectiveTier).toBe('pro');
    expect(offlineProAfter7dIdle.offlineActive).toBe(true);

    // 5) Explicit logout wipes Pro lease -> drops immediately back to enforced Free
    await clearClientOfflineLease();
    const afterExplicitLogout = await resolveClientMembership({ userId: null });
    expect(afterExplicitLogout.enforced).toBe(true);
    expect(afterExplicitLogout.effectiveTier).toBe('free');
    expect(afterExplicitLogout.limits.allowSvgExport).toBe(false);
  });
});
