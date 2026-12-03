import {
  DEFAULT_UNRESTRICTED_MEMBERSHIP,
  formatMembershipExpiry,
  getTierDisplayMeta
} from './membership';

describe('membership helpers', () => {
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
});
