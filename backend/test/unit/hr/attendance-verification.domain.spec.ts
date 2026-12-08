import {
  DEFAULT_RISK_POLICY_CONFIG,
  assessAttendanceRisk,
  detectLocationRiskSignals,
  evaluateLivenessChallengeState,
  evaluateNetworkPolicy,
  extractTrustedClientIp,
  hashInstallationCredential,
  hashNetworkAddress,
  inspectImageBuffer,
  isIpInCidr,
} from '../../../src/modules/hr/domain/attendance-verification.domain';
import {
  DEFAULT_ATTENDANCE_POLICY_RULESET,
  evaluateVerificationRequirements,
  normalizePolicyRuleSet,
  validatePolicyRuleSet,
} from '../../../src/modules/hr/domain/attendance-policy.domain';
import type { EffectiveAttendancePolicy } from '../../../src/modules/hr/domain/attendance-calculator';

function buildPolicy(overrides: Partial<EffectiveAttendancePolicy> = {}): EffectiveAttendancePolicy {
  return {
    ...DEFAULT_ATTENDANCE_POLICY_RULESET,
    policyId: 'pol-1',
    policyVersionId: 'polv-1',
    policyVersion: 1,
    policyCode: 'DEFAULT',
    policyName: 'Default Policy',
    scopeType: 'WORKSPACE',
    ...overrides,
  };
}

describe('Attendance 3.0 Part 04 Verification, Trust & Anti-Fraud Domain Engine', () => {
  describe('IPv4 / IPv6 CIDR matching & Trusted Reverse Proxy extraction', () => {
    it('matches valid IPv4, IPv4-mapped IPv6, and native IPv6 CIDRs cleanly', () => {
      expect(isIpInCidr('10.20.30.40', '10.20.0.0/16')).toBe(true);
      expect(isIpInCidr('::ffff:10.20.30.40', '10.20.0.0/16')).toBe(true);
      expect(isIpInCidr('192.168.1.5', '10.20.0.0/16')).toBe(false);
      expect(isIpInCidr('2001:db8:abcd::42', '2001:db8:abcd::/48')).toBe(true);
      expect(isIpInCidr('2001:db8:9999::42', '2001:db8:abcd::/48')).toBe(false);
    });

    it('rejects spoofed X-Forwarded-For headers from untrusted peers and accepts only configured proxy hops', () => {
      const untrusted = extractTrustedClientIp({
        socketIp: '198.51.100.77',
        forwardedForHeader: '10.20.0.5',
        trustedProxyCidrs: ['127.0.0.1/32', '10.0.0.0/8'],
      });
      expect(untrusted.clientIp).toBe('198.51.100.77');
      expect(untrusted.usedForwardedHeader).toBe(false);
      expect(untrusted.ignoredUntrustedForwardHeader).toBe(true);

      const trusted = extractTrustedClientIp({
        socketIp: '10.0.1.4',
        forwardedForHeader: '1.2.3.4, 203.0.113.19, 10.0.1.2',
        trustedProxyCidrs: ['127.0.0.1/32', '10.0.0.0/8'],
      });
      expect(trusted.clientIp).toBe('203.0.113.19');
      expect(trusted.usedForwardedHeader).toBe(true);
      expect(trusted.ignoredUntrustedForwardHeader).toBe(false);
    });

    it('evaluates VPN / REMOTE exceptions strictly by policy without silently weakening ON_SITE checks', () => {
      const remoteExempt = evaluateNetworkPolicy({
        mode: 'REQUIRED_ON_SITE',
        workMode: 'REMOTE',
        clientIp: '198.51.100.99',
        allowedCidrs: ['203.0.113.0/24'],
        vpnExceptionModes: ['REMOTE', 'FIELD'],
      });
      expect(remoteExempt.status).toBe('BYPASSED_EXCEPTION');
      expect(remoteExempt.networkResultStatus).toBe('PASSED');

      const onSiteDenied = evaluateNetworkPolicy({
        mode: 'REQUIRED_ON_SITE',
        workMode: 'ON_SITE',
        clientIp: '198.51.100.99',
        allowedCidrs: ['203.0.113.0/24'],
      });
      expect(onSiteDenied.status).toBe('FAILED');
      expect(onSiteDenied.networkResultStatus).toBe('FAILED');
    });

    it('hashes raw installation IDs and network IPs deterministically with HMAC without leaking plaintext', () => {
      const devHash = hashInstallationCredential('ws-1', 'emp-1', 'dev-secret-abc', 'k');
      const netHash = hashNetworkAddress('ws-1', '203.0.113.5', 'k');
      expect(devHash).toHaveLength(64);
      expect(devHash).not.toContain('dev-secret-abc');
      expect(netHash).toHaveLength(64);
      expect(netHash).not.toContain('203.0.113.5');
    });
  });

  describe('Image magic bytes & dimension inspection', () => {
    it('accepts genuine PNG signatures and rejects renamed executables / mismatched MIME uploads', () => {
      const tinyPng = Buffer.from(
        '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
        'hex',
      );
      const valid = inspectImageBuffer(tinyPng, 'image/png');
      expect(valid.valid).toBe(true);
      expect(valid.detectedMime).toBe('image/png');
      expect(valid.width).toBe(1);
      expect(valid.height).toBe(1);

      const exeFakeJpg = Buffer.from('MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00\xff\xff', 'binary');
      const badMagic = inspectImageBuffer(exeFakeJpg, 'image/jpeg');
      expect(badMagic.valid).toBe(false);
      expect(badMagic.errorCode).toBe('INVALID_SELFIE_MAGIC_BYTES');

      const mismatch = inspectImageBuffer(tinyPng, 'image/jpeg');
      expect(mismatch.valid).toBe(false);
      expect(mismatch.errorCode).toBe('SELFIE_MIME_MISMATCH');
    });
  });

  describe('GPS Spoof, Stale Fix, Repeated Coords & Impossible Travel Risk Detection', () => {
    it('flags mocked GPS, stale timestamps, identical repeated coordinates, and impossible travel speed', () => {
      const now = new Date('2026-12-07T09:00:00.000Z');
      const staleAt = new Date('2026-12-07T08:00:00.000Z');
      const signals = detectLocationRiskSignals({
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 1500,
        isMocked: true,
        clientRecordedAt: staleAt,
        occurredAt: now,
        maxAccuracyMeters: 200,
        maxAgeSeconds: 180,
        futureSkewSeconds: 60,
        insidePlace: false,
        geofenceEvaluated: true,
        recentSamples: [
          // 4 previous identical hits trigger threshold=5
          { occurredAt: new Date('2026-12-07T08:50:00.000Z'), latitude: 28.6139, longitude: 77.209, accuracyMeters: 12 }, // ~1740 km away 10m ago!
          { occurredAt: new Date('2026-12-06T09:00:00.000Z'), latitude: 12.9716, longitude: 77.5946, accuracyMeters: 1500 },
          { occurredAt: new Date('2026-12-05T09:00:00.000Z'), latitude: 12.9716, longitude: 77.5946, accuracyMeters: 1500 },
          { occurredAt: new Date('2026-12-04T09:00:00.000Z'), latitude: 12.9716, longitude: 77.5946, accuracyMeters: 1500 },
          { occurredAt: new Date('2026-12-03T09:00:00.000Z'), latitude: 12.9716, longitude: 77.5946, accuracyMeters: 1500 },
        ],
      });

      const codes = signals.map((s) => s.code);
      expect(codes).toContain('OS_MOCK_LOCATION_SIGNAL');
      expect(codes).toContain('ABNORMALLY_LOW_GPS_ACCURACY');
      expect(codes).toContain('STALE_GPS_FIX');
      expect(codes).toContain('OUTSIDE_GEOFENCE');
      expect(codes).toContain('REPEATED_IDENTICAL_COORDINATES');
      expect(codes).toContain('IMPOSSIBLE_TRAVEL_DETECTED');

      const assessment = assessAttendanceRisk({
        locationSignals: signals,
        ignoredUntrustedProxyHeader: true,
        qrReplayAttempt: true,
        policyConfig: DEFAULT_RISK_POLICY_CONFIG,
      });
      expect(assessment.riskLevel).toBe('CRITICAL');
      expect(assessment.riskScore).toBeGreaterThan(70);
      expect(assessment.neverAutoDeductOrDiscipline).toBe(true);
      expect(assessment.confidenceLimitations.length).toBeGreaterThan(0);
    });
  });

  describe('Liveness interface safety & policy validation / orchestration', () => {
    it('never fabricates a liveness pass when no external provider is configured', () => {
      const noProvider = evaluateLivenessChallengeState({
        livenessMode: 'RANDOMIZED_PROMPT',
        minConfidence: 0.8,
        inconclusivePolicy: 'FLAG_REVIEW',
        challengeFound: true,
        challengeExpired: false,
        challengeConsumed: false,
        providerConfigured: false,
      });
      expect(noProvider.verificationStatus).toBe('REVIEW_REQUIRED');
      expect(noProvider.status).toBe('REVIEW_REQUIRED');

      const accFallback = evaluateLivenessChallengeState({
        livenessMode: 'PROVIDER',
        minConfidence: 0.85,
        inconclusivePolicy: 'BLOCK',
        challengeFound: true,
        accessibilityFallback: true,
      });
      expect(accFallback.verificationStatus).toBe('REVIEW_REQUIRED');
    });

    it('enforces AND/OR combinations and non-bypassable platform method restrictions', () => {
      const policy = buildPolicy({
        allowedMethods: ['MOBILE', 'GPS', 'QR', 'SELFIE'],
        verificationCombinations: {
          FIELD: [['GPS', 'SELFIE'], ['QR']],
        },
        platformRestrictions: {
          allowedMethods: ['MOBILE', 'GPS'], // QR + SELFIE restricted by platform
        },
      });

      const blockedByPlatform = evaluateVerificationRequirements(policy, {
        phase: 'CHECK_IN',
        workMode: 'FIELD',
        method: 'QR',
        hasValidCoords: false,
        hasQr: true,
        hasSelfie: false,
      });
      expect(blockedByPlatform.ok).toBe(false);
      if (!blockedByPlatform.ok) {
        expect(blockedByPlatform.code).toBe('PLATFORM_METHOD_RESTRICTED');
      }

      const comboPolicy = buildPolicy({
        allowedMethods: ['MOBILE', 'GPS', 'QR', 'SELFIE'],
        verificationCombinations: {
          FIELD: [['GPS', 'SELFIE'], ['QR']],
        },
      });
      const failMissingSelfie = evaluateVerificationRequirements(comboPolicy, {
        phase: 'CHECK_IN',
        workMode: 'FIELD',
        method: 'GPS',
        hasValidCoords: true,
        accuracyMeters: 20,
        geofenceInside: true,
        hasQr: false,
        hasSelfie: false,
      });
      expect(failMissingSelfie.ok).toBe(false);

      const passAlternativeQr = evaluateVerificationRequirements(comboPolicy, {
        phase: 'CHECK_IN',
        workMode: 'FIELD',
        method: 'GPS',
        hasValidCoords: false,
        hasQr: true,
        qrStatus: 'PASSED',
        hasSelfie: false,
      });
      expect(passAlternativeQr.ok).toBe(true);
      if (passAlternativeQr.ok) {
        expect(passAlternativeQr.results.some((r) => r.method === 'QR' && r.status === 'PASSED')).toBe(true);
      }
    });

    it('rejects invalid IPv4/IPv6 CIDR strings and invalid risk threshold ordering in validatePolicyRuleSet', () => {
      const normalized = normalizePolicyRuleSet({
        allowedNetworkCidrs: ['not-a-cidr'],
        riskPolicy: { lowMaxScore: 80, mediumMaxScore: 40, highMaxScore: 60 },
      });
      const check = validatePolicyRuleSet(normalized);
      expect(Array.isArray(check)).toBe(true);
      expect(check.length).toBeGreaterThanOrEqual(2);
    });
  });
});
