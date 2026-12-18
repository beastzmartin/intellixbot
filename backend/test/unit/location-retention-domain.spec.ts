import {
  LOCATION_RETENTION_DEFAULTS,
  clampRetentionBatchSize,
  computeRetentionCutoff,
  resolveWorkspaceRetentionPolicy,
} from '../../src/modules/location-intelligence/domain/location-retention.domain';

describe('PHX-028 Part 7.2 — Location Retention Domain Policy & Cutoff', () => {
  it('resolves workspace config retention capped by platform ceiling', () => {
    const res = resolveWorkspaceRetentionPolicy({
      workspaceExists: true,
      legalHold: false,
      platformMaxRetentionDays: 90,
      workspaceConfig: { retentionDays: 180 },
      attendanceMaxRetentionDays: 60,
    });
    expect(res).toEqual({
      eligible: true,
      effectiveDays: 90,
      punchRetentionDays: 60,
      policySource: 'WORKSPACE_CONFIG',
      platformMaxDays: 90,
      workspaceRetentionDays: 180,
    });

    const shorter = resolveWorkspaceRetentionPolicy({
      workspaceExists: true,
      legalHold: false,
      platformMaxRetentionDays: 365,
      workspaceConfig: { retentionDays: 30 },
      attendanceMaxRetentionDays: 90,
    });
    expect(shorter).toEqual({
      eligible: true,
      effectiveDays: 30,
      punchRetentionDays: 30,
      policySource: 'WORKSPACE_CONFIG',
      platformMaxDays: 365,
      workspaceRetentionDays: 30,
    });
  });

  it('falls back conservatively to finite platform ceiling when workspace config is missing', () => {
    const res = resolveWorkspaceRetentionPolicy({
      workspaceExists: true,
      legalHold: false,
      platformMaxRetentionDays: 365,
      workspaceConfig: null,
      attendanceMaxRetentionDays: 90,
    });
    expect(res).toEqual({
      eligible: true,
      effectiveDays: 365,
      punchRetentionDays: 90,
      policySource: 'PLATFORM_MAX_FALLBACK',
      platformMaxDays: 365,
      workspaceRetentionDays: null,
    });
  });

  it('fails closed on unresolved workspace, legal hold, or invalid policy settings', () => {
    expect(
      resolveWorkspaceRetentionPolicy({
        workspaceExists: false,
        legalHold: false,
        platformMaxRetentionDays: 365,
        workspaceConfig: { retentionDays: 30 },
      }),
    ).toEqual({ eligible: false, reason: 'UNRESOLVED_WORKSPACE' });

    expect(
      resolveWorkspaceRetentionPolicy({
        workspaceExists: true,
        legalHold: true,
        platformMaxRetentionDays: 365,
        workspaceConfig: { retentionDays: 30 },
      }),
    ).toEqual({ eligible: false, reason: 'LEGAL_HOLD' });

    for (const bad of [0, -5, 1.5, NaN, null, undefined, 99999]) {
      expect(
        resolveWorkspaceRetentionPolicy({
          workspaceExists: true,
          legalHold: false,
          platformMaxRetentionDays: bad,
          workspaceConfig: { retentionDays: 30 },
        }),
      ).toEqual({ eligible: false, reason: 'INVALID_PLATFORM_POLICY' });
    }

    for (const badWs of [0, -1, 12.5, NaN, null, 9999]) {
      expect(
        resolveWorkspaceRetentionPolicy({
          workspaceExists: true,
          legalHold: false,
          platformMaxRetentionDays: 365,
          workspaceConfig: { retentionDays: badWs },
        }),
      ).toEqual({ eligible: false, reason: 'INVALID_WORKSPACE_POLICY' });
    }
  });

  it('calculates exact millisecond cutoffs and clamps batch sizes safely', () => {
    const ref = new Date('2026-12-16T12:34:56.789Z');
    const cutoff30 = computeRetentionCutoff(ref, 30);
    expect(cutoff30.toISOString()).toBe(new Date(ref.getTime() - 30 * 86_400_000).toISOString());
    expect(new Date(cutoff30.getTime() - 1) < cutoff30).toBe(true);
    expect(cutoff30 < cutoff30).toBe(false);

    expect(() => computeRetentionCutoff(ref, 0)).toThrow();
    expect(() => computeRetentionCutoff(ref, 3651)).toThrow();

    expect(clampRetentionBatchSize(undefined)).toBe(LOCATION_RETENTION_DEFAULTS.batchSize);
    expect(clampRetentionBatchSize(0)).toBe(1);
    expect(clampRetentionBatchSize(-10)).toBe(1);
    expect(clampRetentionBatchSize(3)).toBe(3);
    expect(clampRetentionBatchSize(50_000)).toBe(LOCATION_RETENTION_DEFAULTS.maxBatchSize);
  });
});
