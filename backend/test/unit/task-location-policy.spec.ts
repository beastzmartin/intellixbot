import {
  LOCATION_BOUNDS,
  LocationPolicyError,
  computeProgress,
  decideReading,
  haversineMeters,
  readPolicy,
  validatePolicyInput,
} from '../../src/modules/tasks/location/location-policy';

const SITE = { latitude: 25.204849, longitude: 55.270783, radiusMeters: 100 };
const POLICY = { maxAccuracyMeters: 50, maxReadingAgeSeconds: 120, allowOfflinePending: false };
const NOW = new Date('2026-12-04T10:00:00.000Z');
const at = (secondsAgo: number) => new Date(NOW.getTime() - secondsAgo * 1000).toISOString();
/** Point `meters` north of the site (1° latitude ≈ 111,195 m). */
const north = (meters: number) => SITE.latitude + meters / 111_195;

describe('location policy: geofence decisions', () => {
  it('computes WGS84 great-circle distances', () => {
    expect(haversineMeters(SITE.latitude, SITE.longitude, SITE.latitude, SITE.longitude)).toBe(0);
    const d = haversineMeters(SITE.latitude, SITE.longitude, north(1000), SITE.longitude);
    expect(d).toBeGreaterThan(995);
    expect(d).toBeLessThan(1005);
    // London → Paris ≈ 343.5 km
    expect(haversineMeters(51.5074, -0.1278, 48.8566, 2.3522) / 1000).toBeCloseTo(343.5, 0);
  });

  it('passes only when the whole accuracy circle is inside the radius', () => {
    const inside = decideReading(
      { latitude: north(40), longitude: SITE.longitude, accuracyMeters: 20, capturedAt: at(5) },
      SITE,
      POLICY,
      NOW,
    );
    expect(inside.status).toBe('VERIFIED');
    expect(inside.marginMeters!).toBeLessThanOrEqual(0);
  });

  it('marks a reading that straddles the boundary UNCERTAIN, not verified', () => {
    // 90 m away with ±20 m: could be 70–110 m, radius 100
    const edge = decideReading(
      { latitude: north(90), longitude: SITE.longitude, accuracyMeters: 20, capturedAt: at(5) },
      SITE,
      POLICY,
      NOW,
    );
    expect(edge.status).toBe('UNCERTAIN');
    // 105 m away with ±10 m: could be 95–115 m
    expect(
      decideReading(
        { latitude: north(105), longitude: SITE.longitude, accuracyMeters: 10, capturedAt: at(5) },
        SITE,
        POLICY,
        NOW,
      ).status,
    ).toBe('UNCERTAIN');
  });

  it('marks a reading wholly outside the radius OUTSIDE_RADIUS', () => {
    expect(
      decideReading(
        { latitude: north(200), longitude: SITE.longitude, accuracyMeters: 20, capturedAt: at(5) },
        SITE,
        POLICY,
        NOW,
      ).status,
    ).toBe('OUTSIDE_RADIUS');
  });

  it('rejects inaccurate, unreported-accuracy, stale and future readings', () => {
    const base = { latitude: SITE.latitude, longitude: SITE.longitude };
    expect(
      decideReading({ ...base, accuracyMeters: 80, capturedAt: at(5) }, SITE, POLICY, NOW).status,
    ).toBe('LOW_ACCURACY');
    expect(decideReading({ ...base, capturedAt: at(5) }, SITE, POLICY, NOW).status).toBe(
      'LOW_ACCURACY',
    );
    expect(
      decideReading({ ...base, accuracyMeters: 5, capturedAt: at(121) }, SITE, POLICY, NOW).status,
    ).toBe('STALE');
    const future = decideReading(
      { ...base, accuracyMeters: 5, capturedAt: at(-LOCATION_BOUNDS.clockSkewSeconds - 5) },
      SITE,
      POLICY,
      NOW,
    );
    expect(future.status).toBe('CLOCK_INVALID');
    expect(future.riskFlags).toContain('CAPTURE_TIME_IN_FUTURE');
    // Small clock skew is tolerated
    expect(
      decideReading({ ...base, accuracyMeters: 5, capturedAt: at(-10) }, SITE, POLICY, NOW).status,
    ).toBe('VERIFIED');
    expect(decideReading({ ...base, accuracyMeters: 5 }, SITE, POLICY, NOW).status).toBe(
      'CLOCK_INVALID',
    );
  });

  it('never passes a reading the OS flagged as mock', () => {
    const r = decideReading(
      {
        latitude: SITE.latitude,
        longitude: SITE.longitude,
        accuracyMeters: 5,
        capturedAt: at(1),
        isMocked: true,
      },
      SITE,
      POLICY,
      NOW,
    );
    expect(r.status).toBe('RISK_FLAGGED');
    expect(r.riskFlags).toContain('MOCK_LOCATION_REPORTED');
  });

  it('records late offline readings as PENDING_REVIEW only when the task allows it', () => {
    const reading = {
      latitude: SITE.latitude,
      longitude: SITE.longitude,
      accuracyMeters: 5,
      capturedAt: at(3600),
      queuedOffline: true,
    };
    expect(decideReading(reading, SITE, POLICY, NOW).status).toBe('STALE');
    expect(decideReading(reading, SITE, { ...POLICY, allowOfflinePending: true }, NOW).status).toBe(
      'PENDING_REVIEW',
    );
  });

  it('handles denied permission, missing coordinates and missing target', () => {
    expect(decideReading({ permissionDenied: true }, SITE, POLICY, NOW).status).toBe(
      'PERMISSION_DENIED',
    );
    expect(
      decideReading(
        { latitude: 91, longitude: 0, accuracyMeters: 5, capturedAt: at(1) },
        SITE,
        POLICY,
        NOW,
      ).status,
    ).toBe('FAILED');
    expect(
      decideReading(
        { latitude: 1, longitude: 1, accuracyMeters: 5, capturedAt: at(1) },
        null,
        POLICY,
        NOW,
      ).status,
    ).toBe('FAILED');
  });
});

describe('location policy: configuration', () => {
  it('reads version 1 configs exactly as before (completion, legacy thresholds)', () => {
    const p = readPolicy(
      JSON.stringify({ latitude: 1, longitude: 2, radiusMeters: 15, maxAccuracyMeters: 150 }),
      true,
    );
    expect(p.mode).toBe('COMPLETION');
    expect(p.site).toMatchObject({ latitude: 1, longitude: 2, radiusMeters: 15 });
    expect(p.maxAccuracyMeters).toBe(150);
    expect(p.maxReadingAgeSeconds).toBe(300);
    expect(readPolicy(null, false).mode).toBe('NONE');
    expect(readPolicy('not json', true).mode).toBe('COMPLETION');
    expect(readPolicy('not json', true).site).toBeNull();
  });

  it('validates and clamps version 2 input', () => {
    const p = validatePolicyInput(
      {
        version: 2,
        mode: 'START_AND_COMPLETION',
        site: { name: 'Depot', latitude: 10, longitude: 20, radiusMeters: 999999 },
        checkpoints: [
          { id: 'gate', name: 'Gate', latitude: 10.001, longitude: 20, radiusMeters: 1 },
        ],
        maxAccuracyMeters: 1,
        maxReadingAgeSeconds: 100000,
      },
      undefined,
    );
    expect(p.site!.radiusMeters).toBe(LOCATION_BOUNDS.radiusMeters.max);
    expect(p.checkpoints[0]).toMatchObject({
      id: 'gate',
      radiusMeters: LOCATION_BOUNDS.radiusMeters.min,
      required: true,
    });
    expect(p.maxAccuracyMeters).toBe(LOCATION_BOUNDS.maxAccuracyMeters.min);
    expect(p.maxReadingAgeSeconds).toBe(LOCATION_BOUNDS.maxReadingAgeSeconds.max);
  });

  it('refuses rules that cannot be enforced', () => {
    expect(() => validatePolicyInput({ version: 2, mode: 'COMPLETION' }, undefined)).toThrow(
      LocationPolicyError,
    );
    expect(() =>
      validatePolicyInput(
        { version: 2, mode: 'START', site: { latitude: 100, longitude: 0 } },
        undefined,
      ),
    ).toThrow(LocationPolicyError);
    expect(() => validatePolicyInput({ version: 2, mode: 'BOGUS' }, undefined)).toThrow(
      LocationPolicyError,
    );
    expect(() => validatePolicyInput(null, true)).toThrow(LocationPolicyError);
    expect(() =>
      validatePolicyInput(
        {
          version: 2,
          mode: 'COMPLETION',
          site: { latitude: 1, longitude: 1 },
          checkpoints: [
            { id: 'a', latitude: 1, longitude: 1 },
            { id: 'a', latitude: 1, longitude: 1 },
          ],
        },
        undefined,
      ),
    ).toThrow(/used twice/);
    expect(validatePolicyInput({ version: 2, mode: 'NONE' }, undefined).mode).toBe('NONE');
  });

  it('upgrades the flat shape older clients still send', () => {
    const p = validatePolicyInput(
      { latitude: 1, longitude: 2, radiusMeters: 150, locationLabel: 'Site A' },
      true,
    );
    expect(p).toMatchObject({
      version: 2,
      mode: 'COMPLETION',
      site: { name: 'Site A', radiusMeters: 150 },
    });
  });
});

describe('location policy: progress', () => {
  const policy = validatePolicyInput(
    {
      version: 2,
      mode: 'START_AND_COMPLETION',
      site: { latitude: 1, longitude: 1 },
      checkpoints: [
        { id: 'a', latitude: 1, longitude: 1 },
        { id: 'b', latitude: 1, longitude: 1, required: false },
      ],
    },
    undefined,
  );
  const rec = (phase: string, status: string, extra: object = {}) => ({
    phase,
    status,
    userId: 'u1',
    createdAt: new Date(),
    ...extra,
  });

  it('requires a check-in, required checkpoints and a check-out', () => {
    expect(computeProgress(policy, [])).toMatchObject({
      startSatisfied: false,
      completionSatisfied: false,
      checkpointsMissing: ['a'],
    });
    const p = computeProgress(policy, [
      rec('CHECK_IN', 'VERIFIED'),
      rec('CHECKPOINT', 'VERIFIED', { checkpointId: 'a' }),
      rec('CHECK_OUT', 'OUTSIDE_RADIUS'),
    ]);
    expect(p).toMatchObject({
      startSatisfied: true,
      completionSatisfied: false,
      checkedOut: false,
    });
    expect(
      computeProgress(policy, [
        rec('CHECK_IN', 'VERIFIED'),
        rec('CHECKPOINT', 'VERIFIED', { checkpointId: 'a' }),
        rec('CHECK_OUT', 'EXCEPTION_APPROVED'),
      ]).completionSatisfied,
    ).toBe(true);
  });

  it('treats rows without a phase as completion checks', () => {
    const legacy = readPolicy({ latitude: 1, longitude: 1 }, true);
    expect(
      computeProgress(legacy, [{ status: 'VERIFIED', userId: 'u', createdAt: new Date() }])
        .completionSatisfied,
    ).toBe(true);
    expect(
      computeProgress(legacy, [
        { status: 'EXCEPTION_REQUESTED', userId: 'u', createdAt: new Date() },
      ]),
    ).toMatchObject({ completionSatisfied: false, pendingException: true });
  });
});
