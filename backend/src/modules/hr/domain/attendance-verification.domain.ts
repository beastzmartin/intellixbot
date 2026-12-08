import * as crypto from 'crypto';
import * as net from 'net';

/**
 * Attendance 3.0 Part 04 — Smart Verification, Network CIDR, GPS Risk, Device Trust,
 * Image Validation, Liveness Interface & Explainable Anti-Fraud Domain Engine.
 *
 * Strictly pure TypeScript using built-in `crypto` and `net` with zero external paid/AI dependencies.
 */

export type VerificationFactorMethod =
  | 'GPS'
  | 'GEOFENCE'
  | 'QR'
  | 'SELFIE'
  | 'LIVENESS'
  | 'DEVICE_TRUST'
  | 'NETWORK'
  | 'BIOMETRIC'
  | 'MANUAL'
  | 'OFFLINE_SYNC';

export type VerificationFactorStatus =
  | 'PASSED'
  | 'FAILED'
  | 'UNAVAILABLE'
  | 'EXPIRED'
  | 'PENDING'
  | 'REVIEW_REQUIRED';

export interface VerificationFactorResult {
  method: VerificationFactorMethod;
  status: VerificationFactorStatus;
  reason: string;
  evidenceRef: string | null;
  timestamp: string;
  policyVersionId: string | null;
  details?: Record<string, unknown>;
}

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type PolicyRiskAction =
  | 'PERMIT_AND_LOG'
  | 'WARN_EMPLOYEE'
  | 'REQUIRE_ADDITIONAL_VERIFICATION'
  | 'FLAG_FOR_REVIEW'
  | 'BLOCK_BY_POLICY';

export interface RiskPolicyConfig {
  enabled: boolean;
  lowMaxScore: number;
  mediumMaxScore: number;
  highMaxScore: number;
  impossibleTravelSpeedKmh: number;
  impossibleTravelMinDistanceMeters: number;
  repeatedCoordThreshold: number;
  deviceChangeWindowDays: number;
  deviceChangeAlertThreshold: number;
  lowAction: PolicyRiskAction;
  mediumAction: PolicyRiskAction;
  highAction: PolicyRiskAction;
  criticalAction: PolicyRiskAction;
}

export const DEFAULT_RISK_POLICY_CONFIG: RiskPolicyConfig = {
  enabled: true,
  lowMaxScore: 19,
  mediumMaxScore: 44,
  highMaxScore: 69,
  impossibleTravelSpeedKmh: 250,
  impossibleTravelMinDistanceMeters: 10_000,
  repeatedCoordThreshold: 5,
  deviceChangeWindowDays: 14,
  deviceChangeAlertThreshold: 3,
  lowAction: 'PERMIT_AND_LOG',
  mediumAction: 'WARN_EMPLOYEE',
  highAction: 'FLAG_FOR_REVIEW',
  criticalAction: 'FLAG_FOR_REVIEW',
};

export interface RiskSignal {
  code: string;
  category: 'LOCATION' | 'DEVICE' | 'NETWORK' | 'QR' | 'SELFIE' | 'OFFLINE' | 'BEHAVIOR';
  severity: RiskLevel;
  weight: number;
  message: string;
  advisoryOnly: boolean;
  details?: Record<string, unknown>;
}

export interface AttendanceRiskAssessment {
  riskScore: number;
  riskLevel: RiskLevel;
  signals: RiskSignal[];
  triggeredActions: PolicyRiskAction[];
  confidenceLimitations: string[];
  recommendedQueueCategory: string | null;
  /** Policy safeguard: risk scoring never deducts payroll or enforces disciplinary termination on its own. */
  neverAutoDeductOrDiscipline: true;
  evaluatedAt: string;
}

// ============================================================================
// 1. Privacy-Preserving Hashing & Image Magic-Byte Validation
// ============================================================================

export function hmacSha256Hex(key: string, input: string): string {
  return crypto.createHmac('sha256', key || 'atmp-attendance-v3-default-salt').update(input).digest('hex');
}

export function hashInstallationCredential(
  workspaceId: string,
  employeeId: string,
  rawCredential: string,
  hmacSecret = process.env.JWT_SECRET || process.env.APP_SECRET || 'atmp-device-trust-key',
): string {
  return hmacSha256Hex(hmacSecret, `${workspaceId}:${employeeId}:${rawCredential.trim()}`);
}

export function hashNetworkAddress(
  workspaceId: string,
  ipAddress: string,
  hmacSecret = process.env.JWT_SECRET || process.env.APP_SECRET || 'atmp-network-key',
): string {
  return hmacSha256Hex(hmacSecret, `${workspaceId}:ip:${ipAddress.trim()}`);
}

export interface InspectedImageResult {
  valid: boolean;
  detectedMime: 'image/jpeg' | 'image/png' | 'image/webp' | null;
  width: number | null;
  height: number | null;
  sha256: string;
  sizeBytes: number;
  errorCode?: string;
  errorMessage?: string;
}

/**
 * Validates actual image magic bytes and dimensions without external image binaries or libraries.
 * Prevents uploading renamed executables/text files disguised as image/jpeg.
 */
export function inspectImageBuffer(buffer: Buffer, declaredMime?: string): InspectedImageResult {
  const sizeBytes = buffer?.byteLength ?? 0;
  const sha256 = crypto.createHash('sha256').update(buffer || Buffer.alloc(0)).digest('hex');
  if (!buffer || sizeBytes < 12) {
    return {
      valid: false,
      detectedMime: null,
      width: null,
      height: null,
      sha256,
      sizeBytes,
      errorCode: 'INVALID_SELFIE_IMAGE',
      errorMessage: 'Uploaded file is empty or too short to be a valid image.',
    };
  }

  let detectedMime: InspectedImageResult['detectedMime'] = null;
  let width: number | null = null;
  let height: number | null = null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    detectedMime = 'image/jpeg';
    let offset = 2;
    while (offset + 9 < sizeBytes) {
      if (buffer[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buffer[offset + 1];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      const segLen = buffer.readUInt16BE(offset + 2);
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb)) {
        if (offset + 9 <= sizeBytes) {
          height = buffer.readUInt16BE(offset + 5);
          width = buffer.readUInt16BE(offset + 7);
          break;
        }
      }
      if (segLen < 2) break;
      offset += 2 + segLen;
    }
  } else if (
    // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR
    sizeBytes >= 24 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    detectedMime = 'image/png';
    if (buffer.toString('ascii', 12, 16) === 'IHDR') {
      width = buffer.readUInt32BE(16);
      height = buffer.readUInt32BE(20);
    }
  } else if (
    // WebP: RIFF....WEBP
    sizeBytes >= 30 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    detectedMime = 'image/webp';
    const chunk = buffer.toString('ascii', 12, 16);
    if (chunk === 'VP8X' && sizeBytes >= 30) {
      width = 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16));
      height = 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16));
    } else if (chunk === 'VP8 ' && sizeBytes >= 30) {
      width = buffer.readUInt16LE(26) & 0x3fff;
      height = buffer.readUInt16LE(28) & 0x3fff;
    } else if (chunk === 'VP8L' && sizeBytes >= 25) {
      const b0 = buffer[21];
      const b1 = buffer[22];
      const b2 = buffer[23];
      const b3 = buffer[24];
      width = 1 + (b0 | ((b1 & 0x3f) << 8));
      height = 1 + (((b1 >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10)) & 0x3fff);
    }
  }

  if (!detectedMime) {
    return {
      valid: false,
      detectedMime: null,
      width: null,
      height: null,
      sha256,
      sizeBytes,
      errorCode: 'INVALID_SELFIE_MAGIC_BYTES',
      errorMessage: 'File signature does not match a valid JPEG, PNG, or WebP image.',
    };
  }

  const normalizedDeclared = (declaredMime || '').toLowerCase() === 'image/jpg' ? 'image/jpeg' : (declaredMime || '').toLowerCase();
  if (normalizedDeclared && normalizedDeclared !== detectedMime) {
    return {
      valid: false,
      detectedMime,
      width,
      height,
      sha256,
      sizeBytes,
      errorCode: 'SELFIE_MIME_MISMATCH',
      errorMessage: `Uploaded image bytes (${detectedMime}) do not match declared content type (${declaredMime}).`,
    };
  }

  if (width !== null && height !== null && (width < 1 || height < 1 || width > 12000 || height > 12000)) {
    return {
      valid: false,
      detectedMime,
      width,
      height,
      sha256,
      sizeBytes,
      errorCode: 'INVALID_SELFIE_DIMENSIONS',
      errorMessage: `Image dimensions (${width}x${height}) are outside permitted bounds (1px–12000px).`,
    };
  }

  return {
    valid: true,
    detectedMime,
    width,
    height,
    sha256,
    sizeBytes,
  };
}

// ============================================================================
// 2. IPv4 / IPv6 CIDR Matching & Trusted Reverse-Proxy Extraction
// ============================================================================

export function normalizeIpString(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  let cleaned = raw.trim();
  if (!cleaned) return null;
  // Strip port if bracketed IPv6 [::1]:1234 or IPv4 1.2.3.4:1234
  if (cleaned.startsWith('[') && cleaned.includes(']')) {
    cleaned = cleaned.slice(1, cleaned.indexOf(']'));
  } else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(cleaned)) {
    cleaned = cleaned.slice(0, cleaned.lastIndexOf(':'));
  }
  // Normalize IPv4-mapped IPv6
  if (cleaned.toLowerCase().startsWith('::ffff:')) {
    const v4 = cleaned.slice(7);
    if (net.isIPv4(v4)) cleaned = v4;
  }
  const zoneIdx = cleaned.indexOf('%');
  if (zoneIdx > 0) cleaned = cleaned.slice(0, zoneIdx);
  return net.isIP(cleaned) ? cleaned : null;
}

export function ipToBigInt(ipStr: string): { version: 4 | 6; value: bigint } | null {
  const norm = normalizeIpString(ipStr);
  if (!norm) return null;
  const ver = net.isIP(norm);
  if (ver === 4) {
    const octets = norm.split('.').map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const val = (BigInt(octets[0]) << 24n) | (BigInt(octets[1]) << 16n) | (BigInt(octets[2]) << 8n) | BigInt(octets[3]);
    return { version: 4, value: val };
  }
  if (ver === 6) {
    const parts = norm.split('::');
    if (parts.length > 2) return null;
    const left = parts[0] ? parts[0].split(':') : [];
    const right = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
    const expandedRight: string[] = [];
    for (const seg of right) {
      if (net.isIPv4(seg)) {
        const octets = seg.split('.').map(Number);
        expandedRight.push(((octets[0] << 8) | octets[1]).toString(16), ((octets[2] << 8) | octets[3]).toString(16));
      } else {
        expandedRight.push(seg);
      }
    }
    const expandedLeft: string[] = [];
    for (const seg of left) {
      if (net.isIPv4(seg)) {
        const octets = seg.split('.').map(Number);
        expandedLeft.push(((octets[0] << 8) | octets[1]).toString(16), ((octets[2] << 8) | octets[3]).toString(16));
      } else {
        expandedLeft.push(seg);
      }
    }
    const total = expandedLeft.length + expandedRight.length;
    const missing = parts.length === 2 ? 8 - total : 0;
    if (missing < 0 || (parts.length === 1 && total !== 8)) return null;
    const groups = [...expandedLeft, ...Array(missing).fill('0'), ...expandedRight];
    if (groups.length !== 8) return null;
    let val = 0n;
    for (const g of groups) {
      const n = parseInt(g || '0', 16);
      if (Number.isNaN(n) || n < 0 || n > 0xffff) return null;
      val = (val << 16n) | BigInt(n);
    }
    return { version: 6, value: val };
  }
  return null;
}

export function isIpInCidr(ipStr: string, cidrOrIp: string): boolean {
  const parsedIp = ipToBigInt(ipStr);
  if (!parsedIp) return false;
  const trimmed = String(cidrOrIp || '').trim();
  if (!trimmed) return false;
  const [netAddrRaw, prefixRaw] = trimmed.split('/');
  const parsedNet = ipToBigInt(netAddrRaw);
  if (!parsedNet || parsedNet.version !== parsedIp.version) return false;
  const maxBits = parsedNet.version === 4 ? 32 : 128;
  const prefix = prefixRaw !== undefined ? Number(prefixRaw) : maxBits;
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > maxBits) return false;
  if (prefix === 0) return true;
  const shift = BigInt(maxBits - prefix);
  return (parsedIp.value >> shift) === (parsedNet.value >> shift);
}

export interface TrustedIpResolution {
  clientIp: string | null;
  socketIp: string | null;
  usedForwardedHeader: boolean;
  ignoredUntrustedForwardHeader: boolean;
}

/**
 * Extracts client IP strictly from socket remote address, accepting `X-Forwarded-For` /
 * `X-Real-IP` ONLY when the immediate peer `socketIp` belongs to configured `trustedProxyCidrs`.
 * Arbitrary proxy headers from untrusted peers are explicitly ignored and flagged.
 */
export function extractTrustedClientIp(params: {
  socketIp?: string | null;
  expressReqIp?: string | null;
  forwardedForHeader?: string | string[] | null;
  realIpHeader?: string | string[] | null;
  trustedProxyCidrs?: string[] | null;
}): TrustedIpResolution {
  const socketNorm = normalizeIpString(params.socketIp) || normalizeIpString(params.expressReqIp);
  const proxyCidrs = Array.isArray(params.trustedProxyCidrs)
    ? params.trustedProxyCidrs.filter((x) => typeof x === 'string' && x.trim().length > 0)
    : [];

  const rawXff = Array.isArray(params.forwardedForHeader)
    ? params.forwardedForHeader.join(',')
    : params.forwardedForHeader || '';
  const rawReal = Array.isArray(params.realIpHeader)
    ? params.realIpHeader[0] || ''
    : params.realIpHeader || '';
  const hasForwardHeader = Boolean(rawXff.trim() || rawReal.trim());

  const peerIsTrustedProxy = Boolean(socketNorm && proxyCidrs.some((cidr) => isIpInCidr(socketNorm, cidr)));

  if (!peerIsTrustedProxy) {
    return {
      clientIp: socketNorm,
      socketIp: socketNorm,
      usedForwardedHeader: false,
      ignoredUntrustedForwardHeader: hasForwardHeader,
    };
  }

  // Walk X-Forwarded-For from right to left skipping known trusted proxy hops
  if (rawXff.trim()) {
    const hops = rawXff
      .split(',')
      .map((s) => normalizeIpString(s))
      .filter((ip): ip is string => Boolean(ip));
    for (let i = hops.length - 1; i >= 0; i--) {
      const candidate = hops[i];
      if (!proxyCidrs.some((cidr) => isIpInCidr(candidate, cidr))) {
        return {
          clientIp: candidate,
          socketIp: socketNorm,
          usedForwardedHeader: true,
          ignoredUntrustedForwardHeader: false,
        };
      }
    }
    if (hops.length > 0) {
      return {
        clientIp: hops[0],
        socketIp: socketNorm,
        usedForwardedHeader: true,
        ignoredUntrustedForwardHeader: false,
      };
    }
  }

  const realNorm = normalizeIpString(rawReal);
  if (realNorm) {
    return {
      clientIp: realNorm,
      socketIp: socketNorm,
      usedForwardedHeader: true,
      ignoredUntrustedForwardHeader: false,
    };
  }

  return {
    clientIp: socketNorm,
    socketIp: socketNorm,
    usedForwardedHeader: false,
    ignoredUntrustedForwardHeader: false,
  };
}

export interface NetworkEvaluationResult {
  status: 'PASSED' | 'FAILED' | 'UNAVAILABLE' | 'BYPASSED_EXCEPTION';
  networkResultStatus: 'PASSED' | 'FAILED' | 'UNAVAILABLE';
  clientIp: string | null;
  matchedCidr: string | null;
  reason: string;
  ignoredUntrustedForwardHeader: boolean;
}

export function evaluateNetworkPolicy(params: {
  mode: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE' | 'REQUIRED_ALL';
  workMode: string;
  clientIp: string | null;
  ignoredUntrustedForwardHeader?: boolean;
  allowedCidrs?: string[];
  branchCidrs?: string[];
  vpnExceptionModes?: string[];
}): NetworkEvaluationResult {
  const mode = (params.mode || 'OFF').toUpperCase();
  const workMode = (params.workMode || 'ON_SITE').toUpperCase();
  const allowedList = Array.from(
    new Set([...(params.allowedCidrs || []), ...(params.branchCidrs || [])].map((s) => String(s).trim()).filter(Boolean)),
  );
  const exceptions = (params.vpnExceptionModes || ['REMOTE', 'WFH', 'FIELD']).map((m) => m.toUpperCase());

  if (mode === 'OFF') {
    return {
      status: 'UNAVAILABLE',
      networkResultStatus: 'UNAVAILABLE',
      clientIp: params.clientIp,
      matchedCidr: null,
      reason: 'Office network IP verification is disabled by policy.',
      ignoredUntrustedForwardHeader: Boolean(params.ignoredUntrustedForwardHeader),
    };
  }

  if (mode === 'REQUIRED_ON_SITE' && workMode !== 'ON_SITE' && exceptions.includes(workMode)) {
    return {
      status: 'BYPASSED_EXCEPTION',
      networkResultStatus: 'PASSED',
      clientIp: params.clientIp,
      matchedCidr: null,
      reason: `Network restriction exempted for ${workMode} work mode.`,
      ignoredUntrustedForwardHeader: Boolean(params.ignoredUntrustedForwardHeader),
    };
  }

  if (!params.clientIp) {
    return {
      status: 'UNAVAILABLE',
      networkResultStatus: 'UNAVAILABLE',
      clientIp: null,
      matchedCidr: null,
      reason: 'Trusted client IP could not be determined from network transport.',
      ignoredUntrustedForwardHeader: Boolean(params.ignoredUntrustedForwardHeader),
    };
  }

  if (allowedList.length === 0) {
    return {
      status: 'UNAVAILABLE',
      networkResultStatus: 'UNAVAILABLE',
      clientIp: params.clientIp,
      matchedCidr: null,
      reason: 'No office IPv4/IPv6 CIDR allowlist ranges are configured.',
      ignoredUntrustedForwardHeader: Boolean(params.ignoredUntrustedForwardHeader),
    };
  }

  const matched = allowedList.find((cidr) => isIpInCidr(params.clientIp!, cidr)) || null;
  if (matched) {
    return {
      status: 'PASSED',
      networkResultStatus: 'PASSED',
      clientIp: params.clientIp,
      matchedCidr: matched,
      reason: `Matched permitted network CIDR ${matched}.`,
      ignoredUntrustedForwardHeader: Boolean(params.ignoredUntrustedForwardHeader),
    };
  }

  return {
    status: 'FAILED',
    networkResultStatus: 'FAILED',
    clientIp: params.clientIp,
    matchedCidr: null,
    reason: 'Request source IP is outside configured office IP/CIDR ranges.',
    ignoredUntrustedForwardHeader: Boolean(params.ignoredUntrustedForwardHeader),
  };
}

// ============================================================================
// 3. Location Risk, Impossible Travel & GPS Spoof Signal Detection
// ============================================================================

export function haversineMetersBetween(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface RecentPunchLocationSample {
  occurredAt: Date;
  latitude: number | null;
  longitude: number | null;
  accuracyMeters?: number | null;
  geofenceStatus?: string | null;
}

export function detectLocationRiskSignals(params: {
  latitude?: number | null;
  longitude?: number | null;
  accuracyMeters?: number | null;
  isMocked?: boolean;
  clientRecordedAt?: Date | null;
  occurredAt: Date;
  maxAccuracyMeters?: number | null;
  maxAgeSeconds: number;
  futureSkewSeconds: number;
  insidePlace?: boolean | null;
  geofenceEvaluated?: boolean;
  recentSamples?: RecentPunchLocationSample[];
  riskConfig?: Partial<RiskPolicyConfig>;
}): RiskSignal[] {
  const cfg = { ...DEFAULT_RISK_POLICY_CONFIG, ...(params.riskConfig || {}) };
  const signals: RiskSignal[] = [];

  if (params.isMocked) {
    signals.push({
      code: 'OS_MOCK_LOCATION_SIGNAL',
      category: 'LOCATION',
      severity: 'HIGH',
      weight: 30,
      advisoryOnly: true,
      message: 'OS reported simulated or mock location provider (advisory indicator requiring context, not definitive proof).',
    });
  }

  if (
    params.accuracyMeters != null &&
    Number.isFinite(params.accuracyMeters) &&
    ((params.maxAccuracyMeters != null && params.accuracyMeters > params.maxAccuracyMeters) || params.accuracyMeters > 1000)
  ) {
    signals.push({
      code: 'ABNORMALLY_LOW_GPS_ACCURACY',
      category: 'LOCATION',
      severity: params.accuracyMeters > 1000 ? 'HIGH' : 'MEDIUM',
      weight: params.accuracyMeters > 1000 ? 25 : 12,
      advisoryOnly: true,
      message: `Location accuracy (${Math.round(params.accuracyMeters)}m) is unusually degraded.`,
      details: { accuracyMeters: params.accuracyMeters, maxAccuracyMeters: params.maxAccuracyMeters ?? 1000 },
    });
  }

  if (params.clientRecordedAt && !Number.isNaN(params.clientRecordedAt.getTime())) {
    const diffSec = (params.occurredAt.getTime() - params.clientRecordedAt.getTime()) / 1000;
    if (diffSec > params.maxAgeSeconds) {
      signals.push({
        code: 'STALE_GPS_FIX',
        category: 'LOCATION',
        severity: 'MEDIUM',
        weight: 18,
        advisoryOnly: true,
        message: `GPS fix was captured ${Math.round(diffSec)}s before submission (threshold ${params.maxAgeSeconds}s).`,
        details: { ageSeconds: Math.round(diffSec), maxAgeSeconds: params.maxAgeSeconds },
      });
    } else if (diffSec < -params.futureSkewSeconds) {
      signals.push({
        code: 'INCONSISTENT_GPS_TIMESTAMP',
        category: 'LOCATION',
        severity: 'MEDIUM',
        weight: 18,
        advisoryOnly: true,
        message: 'Location fix timestamp is anomalously ahead of punch timestamp.',
        details: { skewSeconds: Math.round(-diffSec) },
      });
    }
  }

  if (params.geofenceEvaluated && params.insidePlace === false) {
    signals.push({
      code: 'OUTSIDE_GEOFENCE',
      category: 'LOCATION',
      severity: 'MEDIUM',
      weight: 15,
      advisoryOnly: false,
      message: 'Coordinates fall outside configured office geofence radius.',
    });
  }

  const lat = params.latitude;
  const lng = params.longitude;
  if (typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) && params.recentSamples?.length) {
    // 1. Repeated identical coordinates check (exact same 6-decimal coordinates repeatedly reported with zero natural drift)
    const exactMatchCount = params.recentSamples.filter(
      (s) =>
        s.latitude != null &&
        s.longitude != null &&
        s.latitude.toFixed(6) === lat.toFixed(6) &&
        s.longitude.toFixed(6) === lng.toFixed(6) &&
        (s.accuracyMeters == null || params.accuracyMeters == null || Math.abs(s.accuracyMeters - params.accuracyMeters) < 0.01),
    ).length;

    if (exactMatchCount + 1 >= cfg.repeatedCoordThreshold) {
      signals.push({
        code: 'REPEATED_IDENTICAL_COORDINATES',
        category: 'LOCATION',
        severity: 'MEDIUM',
        weight: 20,
        advisoryOnly: true,
        message: `Exact identical coordinates repeated across ${exactMatchCount + 1} recent punches without sensor variance.`,
        details: { count: exactMatchCount + 1, threshold: cfg.repeatedCoordThreshold },
      });
    }

    // 2. Impossible travel against most recent verified punch coordinate
    const prevWithCoords = params.recentSamples
      .filter((s) => s.latitude != null && s.longitude != null && s.occurredAt.getTime() < params.occurredAt.getTime())
      .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())[0];

    if (prevWithCoords && prevWithCoords.latitude != null && prevWithCoords.longitude != null) {
      const distMeters = haversineMetersBetween(prevWithCoords.latitude, prevWithCoords.longitude, lat, lng);
      const deltaHours = Math.max(0.001, (params.occurredAt.getTime() - prevWithCoords.occurredAt.getTime()) / 3_600_000);
      const speedKmh = distMeters / 1000 / deltaHours;
      if (distMeters >= cfg.impossibleTravelMinDistanceMeters && speedKmh > cfg.impossibleTravelSpeedKmh) {
        signals.push({
          code: 'IMPOSSIBLE_TRAVEL_DETECTED',
          category: 'LOCATION',
          severity: 'HIGH',
          weight: 40,
          advisoryOnly: true,
          message: `Implausible travel of ${(distMeters / 1000).toFixed(1)} km in ${(deltaHours * 60).toFixed(1)} minutes (~${Math.round(speedKmh)} km/h).`,
          details: {
            distanceMeters: Math.round(distMeters),
            elapsedMinutes: Number((deltaHours * 60).toFixed(1)),
            estimatedSpeedKmh: Math.round(speedKmh),
          },
        });
      }
    }
  }

  return signals;
}

// ============================================================================
// 4. Explainable Attendance Risk Assessment Engine
// ============================================================================

export function assessAttendanceRisk(params: {
  policyConfig?: Partial<RiskPolicyConfig>;
  locationSignals?: RiskSignal[];
  deviceTrustStatus?: string | null;
  recentDeviceChanges?: number;
  qrReplayAttempt?: boolean;
  selfieReused?: boolean;
  challengeExpired?: boolean;
  livenessStatus?: string | null;
  unexpectedMethod?: boolean;
  networkStatus?: 'PASSED' | 'FAILED' | 'UNAVAILABLE' | 'BYPASSED_EXCEPTION' | null;
  ignoredUntrustedProxyHeader?: boolean;
  conflictingPunchTimestamp?: boolean;
  offlineConflictCount?: number;
  failedVerificationCount?: number;
  recentExceptionCount?: number;
  isOffline?: boolean;
}): AttendanceRiskAssessment {
  const cfg = { ...DEFAULT_RISK_POLICY_CONFIG, ...(params.policyConfig || {}) };
  const signals: RiskSignal[] = [...(params.locationSignals || [])];

  if (params.deviceTrustStatus === 'REVOKED' || params.deviceTrustStatus === 'BLOCKED') {
    signals.push({
      code: 'REVOKED_OR_BLOCKED_DEVICE',
      category: 'DEVICE',
      severity: 'CRITICAL',
      weight: 50,
      advisoryOnly: false,
      message: `Punch originated from a device in ${params.deviceTrustStatus} state.`,
    });
  } else if (params.deviceTrustStatus === 'UNREGISTERED' || params.deviceTrustStatus === 'PENDING') {
    signals.push({
      code: 'UNTRUSTED_OR_PENDING_DEVICE',
      category: 'DEVICE',
      severity: 'MEDIUM',
      weight: 18,
      advisoryOnly: true,
      message: `Punch came from an unapproved or pending device (${params.deviceTrustStatus}).`,
    });
  }

  if ((params.recentDeviceChanges || 0) >= cfg.deviceChangeAlertThreshold) {
    signals.push({
      code: 'REPEATED_DEVICE_CHANGES',
      category: 'DEVICE',
      severity: 'MEDIUM',
      weight: 20,
      advisoryOnly: true,
      message: `Employee used ${params.recentDeviceChanges} distinct devices within ${cfg.deviceChangeWindowDays} days.`,
      details: { count: params.recentDeviceChanges },
    });
  }

  if (params.qrReplayAttempt) {
    signals.push({
      code: 'QR_REPLAY_ATTEMPT',
      category: 'QR',
      severity: 'HIGH',
      weight: 45,
      advisoryOnly: false,
      message: 'Attempted to reuse a previously consumed dynamic QR nonce.',
    });
  }

  if (params.selfieReused) {
    signals.push({
      code: 'REUSED_SELFIE_EVIDENCE',
      category: 'SELFIE',
      severity: 'HIGH',
      weight: 40,
      advisoryOnly: false,
      message: 'Submitted selfie image or checksum matches previously used attendance evidence.',
    });
  }

  if (params.challengeExpired) {
    signals.push({
      code: 'EXPIRED_CAPTURE_CHALLENGE',
      category: 'SELFIE',
      severity: 'MEDIUM',
      weight: 20,
      advisoryOnly: false,
      message: 'Live capture challenge nonce expired before attendance submission.',
    });
  }

  if (params.livenessStatus === 'FAILED' || params.livenessStatus === 'INCONCLUSIVE') {
    signals.push({
      code: 'LIVENESS_NOT_CONFIRMED',
      category: 'SELFIE',
      severity: params.livenessStatus === 'FAILED' ? 'HIGH' : 'MEDIUM',
      weight: params.livenessStatus === 'FAILED' ? 35 : 20,
      advisoryOnly: true,
      message: `Optional liveness verification returned ${params.livenessStatus}.`,
    });
  }

  if (params.unexpectedMethod) {
    signals.push({
      code: 'UNEXPECTED_ATTENDANCE_METHOD',
      category: 'BEHAVIOR',
      severity: 'MEDIUM',
      weight: 15,
      advisoryOnly: true,
      message: 'Attendance method differed from employee shift or mode default.',
    });
  }

  if (params.ignoredUntrustedProxyHeader) {
    signals.push({
      code: 'SPOOFED_PROXY_HEADER_IGNORED',
      category: 'NETWORK',
      severity: 'HIGH',
      weight: 30,
      advisoryOnly: false,
      message: 'Forwarded IP headers were received from a non-trusted network peer and ignored.',
    });
  }

  if (params.networkStatus === 'FAILED') {
    signals.push({
      code: 'NETWORK_OUTSIDE_ALLOWLIST',
      category: 'NETWORK',
      severity: 'MEDIUM',
      weight: 22,
      advisoryOnly: false,
      message: 'Client IP address falls outside configured office IP/CIDR allowlist.',
    });
  }

  if (params.conflictingPunchTimestamp) {
    signals.push({
      code: 'CONFLICTING_PUNCH_TIMESTAMP',
      category: 'OFFLINE',
      severity: 'MEDIUM',
      weight: 22,
      advisoryOnly: false,
      message: 'Punch timestamp conflicts with existing chronological attendance session state.',
    });
  }

  if ((params.offlineConflictCount || 0) > 0) {
    signals.push({
      code: 'OFFLINE_SYNC_CONFLICT_HISTORY',
      category: 'OFFLINE',
      severity: 'MEDIUM',
      weight: 15,
      advisoryOnly: true,
      message: `Employee has ${params.offlineConflictCount} recent offline sync conflicts.`,
    });
  }

  if ((params.failedVerificationCount || 0) > 0) {
    signals.push({
      code: 'RECENT_FAILED_VERIFICATIONS',
      category: 'BEHAVIOR',
      severity: 'MEDIUM',
      weight: Math.min(30, (params.failedVerificationCount || 0) * 10),
      advisoryOnly: true,
      message: `${params.failedVerificationCount} failed verification attempt(s) recorded recently.`,
    });
  }

  if ((params.recentExceptionCount || 0) >= 3) {
    signals.push({
      code: 'REPEATED_ATTENDANCE_EXCEPTIONS',
      category: 'BEHAVIOR',
      severity: 'MEDIUM',
      weight: 18,
      advisoryOnly: true,
      message: `Employee has ${params.recentExceptionCount} recent attendance discrepancies/exceptions.`,
    });
  }

  if (params.isOffline) {
    signals.push({
      code: 'OFFLINE_SERVER_CHECKS_DEFERRED',
      category: 'OFFLINE',
      severity: 'LOW',
      weight: 5,
      advisoryOnly: true,
      message: 'Offline capture cannot be treated as real-time server-verified until reviewed.',
    });
  }

  const rawScore = signals.reduce((sum, s) => sum + Math.max(0, s.weight), 0);
  const riskScore = Math.max(0, Math.min(100, rawScore));

  let riskLevel: RiskLevel = 'LOW';
  if (riskScore > cfg.highMaxScore) riskLevel = 'CRITICAL';
  else if (riskScore > cfg.mediumMaxScore) riskLevel = 'HIGH';
  else if (riskScore > cfg.lowMaxScore) riskLevel = 'MEDIUM';

  const actionForBand =
    riskLevel === 'CRITICAL'
      ? cfg.criticalAction
      : riskLevel === 'HIGH'
        ? cfg.highAction
        : riskLevel === 'MEDIUM'
          ? cfg.mediumAction
          : cfg.lowAction;

  const triggeredActions: PolicyRiskAction[] = cfg.enabled && signals.length > 0 ? [actionForBand] : ['PERMIT_AND_LOG'];

  const confidenceLimitations: string[] = [
    'Automated risk assessment uses deterministic policy signals and cannot independently establish employee intent.',
  ];
  if (signals.some((s) => s.code === 'OS_MOCK_LOCATION_SIGNAL')) {
    confidenceLimitations.push('OS mock-location indicators can reflect developer tools or privacy utilities and require human context.');
  }
  if (params.isOffline) {
    confidenceLimitations.push('Offline punches depend on device clock and deferred evidence synchronization.');
  }

  let recommendedQueueCategory: string | null = null;
  if (riskLevel === 'HIGH' || riskLevel === 'CRITICAL' || actionForBand === 'FLAG_FOR_REVIEW') {
    if (params.deviceTrustStatus === 'REVOKED' || params.deviceTrustStatus === 'BLOCKED' || params.deviceTrustStatus === 'PENDING') {
      recommendedQueueCategory = 'DEVICE_TRUST';
    } else if (signals.some((s) => s.category === 'LOCATION')) {
      recommendedQueueCategory = 'LOCATION_DISCREPANCY';
    } else if (params.isOffline) {
      recommendedQueueCategory = 'PENDING_OFFLINE';
    } else {
      recommendedQueueCategory = 'SUSPICIOUS';
    }
  }

  return {
    riskScore,
    riskLevel,
    signals,
    triggeredActions,
    confidenceLimitations,
    recommendedQueueCategory,
    neverAutoDeductOrDiscipline: true,
    evaluatedAt: new Date().toISOString(),
  };
}

// ============================================================================
// 5. Optional Liveness Provider Interface (Never Faked / Never Default-AI)
// ============================================================================

export interface LivenessVerificationProvider {
  providerKey: string;
  isConfigured(): boolean;
  evaluateSubmission(input: {
    challengeNonce: string;
    challengePrompt: string | null;
    providerToken?: string | null;
    reportedScore?: number | null;
  }): Promise<{
    status: 'PASSED' | 'FAILED' | 'INCONCLUSIVE' | 'UNAVAILABLE';
    confidence: number | null;
    reason: string;
  }>;
}

export function evaluateLivenessChallengeState(params: {
  livenessMode: 'OFF' | 'RANDOMIZED_PROMPT' | 'PROVIDER';
  minConfidence: number;
  inconclusivePolicy: 'FLAG_REVIEW' | 'BLOCK';
  challengeFound?: boolean;
  challengeExpired?: boolean;
  challengeConsumed?: boolean;
  accessibilityFallback?: boolean;
  providerConfigured?: boolean;
  providerStatus?: 'PASSED' | 'FAILED' | 'INCONCLUSIVE' | 'UNAVAILABLE' | null;
  providerConfidence?: number | null;
}): {
  status: 'NOT_APPLICABLE' | 'PASSED' | 'FAILED' | 'INCONCLUSIVE' | 'REVIEW_REQUIRED';
  verificationStatus: VerificationFactorStatus;
  reason: string;
} {
  if (params.livenessMode === 'OFF') {
    return {
      status: 'NOT_APPLICABLE',
      verificationStatus: 'UNAVAILABLE',
      reason: 'Liveness verification is disabled.',
    };
  }
  if (params.accessibilityFallback) {
    return {
      status: 'REVIEW_REQUIRED',
      verificationStatus: 'REVIEW_REQUIRED',
      reason: 'Accessibility or camera-unavailable fallback submitted for authorized review.',
    };
  }
  if (!params.challengeFound) {
    return {
      status: 'FAILED',
      verificationStatus: 'FAILED',
      reason: 'Active short-lived capture challenge is missing.',
    };
  }
  if (params.challengeExpired) {
    return {
      status: 'FAILED',
      verificationStatus: 'EXPIRED',
      reason: 'Capture challenge expired before submission.',
    };
  }
  if (params.challengeConsumed) {
    return {
      status: 'FAILED',
      verificationStatus: 'FAILED',
      reason: 'Capture challenge was already consumed (replay rejected).',
    };
  }
  if (!params.providerConfigured || !params.providerStatus || params.providerStatus === 'UNAVAILABLE') {
    return {
      status: 'REVIEW_REQUIRED',
      verificationStatus: 'REVIEW_REQUIRED',
      reason: 'Liveness capture challenge validated, but automated liveness provider is not configured; routed for authorized review instead of faking biometric pass.',
    };
  }
  if (params.providerStatus === 'FAILED') {
    return {
      status: 'FAILED',
      verificationStatus: 'FAILED',
      reason: 'Liveness check failed provider threshold.',
    };
  }
  if (
    params.providerStatus === 'INCONCLUSIVE' ||
    (params.providerConfidence != null && params.providerConfidence < params.minConfidence)
  ) {
    return {
      status: params.inconclusivePolicy === 'BLOCK' ? 'FAILED' : 'REVIEW_REQUIRED',
      verificationStatus: params.inconclusivePolicy === 'BLOCK' ? 'FAILED' : 'REVIEW_REQUIRED',
      reason: 'Liveness confidence was inconclusive and requires review or retry.',
    };
  }
  return {
    status: 'PASSED',
    verificationStatus: 'PASSED',
    reason: 'Validated liveness challenge passed configured provider threshold.',
  };
}
