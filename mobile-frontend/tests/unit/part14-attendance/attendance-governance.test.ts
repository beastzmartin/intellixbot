import {
  AttendanceGovernanceSchema,
  AttendanceSettingsSchema,
  resolveGovernanceFeatureState,
  resolveMobilePunchGate,
} from '../../../src/features/attendance/api';

describe('Part 14 — Mobile Attendance Governance & Entitlements', () => {
  const sampleGov = {
    workspaceId: 'ws-1',
    workspaceName: 'Acme Corp',
    available: true,
    readOnly: false,
    unavailableCode: null,
    unavailableReason: null,
    subscription: {
      status: 'ACTIVE',
      billingMode: 'PLAN',
      access: 'FULL',
      planName: 'Enterprise',
    },
    channels: {
      webEnabled: true,
      mobileEnabled: false,
      allowedMethods: ['WEB', 'GPS'],
      effectiveAllowedMethods: ['WEB', 'GPS'],
    },
    platformFloors: {
      enabled: true,
      locationConsentRequired: true,
      enforceMockLocationBlock: true,
      minDeviceTrustMode: 'REQUIRED_EXISTING',
      requireSelfieChallenge: true,
      defaultOfflineMaxHours: 24,
      maxOfflineBatchSize: 50,
    },
    features: [
      {key: 'attendance', name: 'Attendance', enabled: true, source: 'PLAN', reason: null},
      {
        key: 'attendance_field',
        name: 'Field Workforce & On-Duty',
        enabled: false,
        source: 'REVOKED',
        reason: 'Explicitly revoked for this workspace',
      },
      {
        key: 'attendance_offline',
        name: 'Offline Attendance Sync',
        enabled: true,
        source: 'PLAN',
        reason: null,
      },
    ],
    limits: [
      {key: 'attendance_policies_max', label: 'Policies', unit: 'policies', used: 2, limit: 10, source: 'PLAN'},
    ],
  };

  it('parses enriched AttendanceSettingsSchema with governance & platformLocks cleanly', () => {
    const parsed = AttendanceSettingsSchema.parse({
      workspaceId: 'ws-1',
      effectiveAllowedMethods: ['WEB', 'GPS'],
      platformLocks: {mockLocationBlockLocked: true, maxOfflineBatchSize: 50},
      governance: sampleGov,
    });
    expect(parsed.governance?.available).toBe(true);
    expect(parsed.governance?.channels?.mobileEnabled).toBe(false);
    expect(parsed.governance?.platformFloors?.maxOfflineBatchSize).toBe(50);
  });

  it('resolves mobile vs web punch gates and read-only / suspended reasons cleanly', () => {
    const nativeGate = resolveMobilePunchGate(AttendanceGovernanceSchema.parse(sampleGov), 'android');
    expect(nativeGate.allowed).toBe(false);
    expect(nativeGate.code).toBe('MOBILE_ATTENDANCE_DISABLED');
    expect(nativeGate.reason).toContain('Mobile app check-in is disabled');

    const webGate = resolveMobilePunchGate(AttendanceGovernanceSchema.parse(sampleGov), 'web');
    expect(webGate.allowed).toBe(true);

    const readOnlyGate = resolveMobilePunchGate(
      AttendanceGovernanceSchema.parse({...sampleGov, readOnly: true}),
      'web',
    );
    expect(readOnlyGate.allowed).toBe(false);
    expect(readOnlyGate.code).toBe('WORKSPACE_READ_ONLY');

    const suspendedGate = resolveMobilePunchGate(
      AttendanceGovernanceSchema.parse({
        ...sampleGov,
        available: false,
        unavailableCode: 'ATTENDANCE_WORKSPACE_SUSPENDED',
        unavailableReason: 'Audit review hold',
      }),
      'ios',
    );
    expect(suspendedGate.allowed).toBe(false);
    expect(suspendedGate.code).toBe('ATTENDANCE_WORKSPACE_SUSPENDED');
    expect(suspendedGate.reason).toBe('Audit review hold');
  });

  it('resolves per-feature governance enabled state and exact denial reasons', () => {
    const parsed = AttendanceGovernanceSchema.parse(sampleGov);
    expect(resolveGovernanceFeatureState(parsed, 'attendance_offline')).toEqual({enabled: true, reason: null});
    expect(resolveGovernanceFeatureState(parsed, 'attendance_field')).toEqual({
      enabled: false,
      reason: 'Explicitly revoked for this workspace',
    });
  });
});
