import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { containment, haversineMeters, isLat, isLng, LatLng } from '../../location-intelligence/domain/geo';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { evaluateLivenessChallengeState, inspectImageBuffer } from '../domain/attendance-verification.domain';
import { evaluateTemporaryGeofenceAuthorizations } from '../domain/field-workforce.domain';
import {
  CreateDeviceAdapterDto,
  CreateQrTerminalDto,
  EnrollEmployeeCredentialDto,
} from '../dto/hr.dto';
import { assertAttendanceCapability, resolveEvidenceEmployeeIds } from './attendance-capabilities.helper';
import { EmployeesService } from './employees.service';

const ALLOWED_SELFIE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const MAX_SELFIE_BYTES = 5 * 1024 * 1024;
const RANDOMIZED_LIVENESS_PROMPTS = ['BLINK', 'TURN_LEFT', 'TURN_RIGHT', 'SMILE'] as const;

export interface VerifiedQrResult {
  terminalId: string;
  terminalName: string;
  terminalCode: string;
  branchId: string | null;
  locationId: string | null;
  nonce: string;
  actionConstraint?: 'CHECK_IN' | 'CHECK_OUT' | null;
}

export interface GeofenceEvaluationResult {
  evaluated: boolean;
  insidePlace: boolean | null;
  containment?: 'INSIDE' | 'OUTSIDE' | 'UNCERTAIN' | 'NO_GEOFENCES';
  distanceMeters: number | null;
  radiusMeters?: number | null;
  placeId: string | null;
  placeName: string | null;
  temporaryAuthorizationId?: string | null;
  authorizationDeniedReason?: string | null;
  flags: string | null;
  accuracyMeters?: number | null;
  accuracyProvided?: boolean;
  maxAccuracyMeters?: number;
}

@Injectable()
export class AttendanceChannelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly employeesService: EmployeesService,
    private readonly audit: AuditService,
    @Optional() private readonly secretBox?: SecretBoxService,
    @Optional() private readonly storage?: PlatformStorageService,
    @Optional() private readonly entitlements?: EntitlementsService,
  ) {}

  private sealSecret(plain: string, context: string): string {
    if (this.secretBox) {
      return this.secretBox.seal(plain, context);
    }
    return `plain:${Buffer.from(plain, 'utf8').toString('base64url')}`;
  }

  private openSecret(sealed: string, context: string): string {
    if (sealed.startsWith('plain:')) {
      return Buffer.from(sealed.slice(6), 'base64url').toString('utf8');
    }
    if (this.secretBox) {
      return this.secretBox.open(sealed, context);
    }
    return sealed;
  }

  // ---------------------------------------------------------------------------
  // 1. Office / Branch QR Kiosk Terminals + HMAC Token + Nonce Replay Guard
  // ---------------------------------------------------------------------------

  async listQrTerminals(actorId: string, workspaceId: string) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'devices', { workspaceWide: true });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    return this.prisma.attendanceQrTerminal.findMany({
      where: { workspaceId },
      select: {
        id: true,
        workspaceId: true,
        name: true,
        code: true,
        branchId: true,
        locationId: true,
        rotationSeconds: true,
        isActive: true,
        lastIssuedAt: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
  }

  async createQrTerminal(actorId: string, workspaceId: string, dto: CreateQrTerminalDto) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'devices', { workspaceWide: true });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_qr');
    }
    const rawSecret = crypto.randomBytes(32).toString('hex');
    const code = (
      dto.code?.trim() ||
      `QR-${dto.name.trim().replace(/[^a-zA-Z0-9]+/g, '-').toUpperCase().slice(0, 12)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`
    ).toUpperCase();

    const terminal = await this.prisma.attendanceQrTerminal.create({
      data: {
        workspaceId,
        name: dto.name.trim(),
        code,
        branchId: dto.branchId || null,
        locationId: dto.locationId || null,
        rotationSeconds: dto.rotationSeconds ?? 60,
        hmacSecretSealed: this.sealSecret(rawSecret, `qr:${workspaceId}:${code}`),
        createdById: actorId,
      },
      select: {
        id: true,
        workspaceId: true,
        name: true,
        code: true,
        branchId: true,
        locationId: true,
        rotationSeconds: true,
        isActive: true,
        createdAt: true,
      },
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.qr_terminal_created',
      resourceType: 'attendance_qr_terminal',
      resourceId: terminal.id,
      newValues: { code: terminal.code, name: terminal.name, rotationSeconds: terminal.rotationSeconds },
    });

    return terminal;
  }

  async setQrTerminalActive(actorId: string, workspaceId: string, terminalId: string, isActive: boolean) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'devices', { workspaceWide: true });
    const existing = await this.prisma.attendanceQrTerminal.findFirst({
      where: { id: terminalId, workspaceId },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'QR_TERMINAL_NOT_FOUND', message: 'QR terminal not found.' });
    }
    return this.prisma.attendanceQrTerminal.update({
      where: { id: existing.id },
      data: { isActive },
      select: { id: true, name: true, code: true, isActive: true, rotationSeconds: true },
    });
  }

  async issueQrToken(
    actorId: string,
    workspaceId: string,
    terminalId: string,
    options?: { rotationSecondsOverride?: number; action?: 'CHECK_IN' | 'CHECK_OUT' | null },
  ) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'devices', { workspaceWide: true });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_qr');
    }
    const terminal = await this.prisma.attendanceQrTerminal.findFirst({
      where: { id: terminalId, workspaceId, isActive: true },
    });
    if (!terminal) {
      throw new NotFoundException({ code: 'QR_TERMINAL_NOT_FOUND', message: 'Active QR terminal not found.' });
    }

    const secret = this.openSecret(terminal.hmacSecretSealed, `qr:${workspaceId}:${terminal.code}`);
    const nowSec = Math.floor(Date.now() / 1000);
    const configuredRot = options?.rotationSecondsOverride ?? terminal.rotationSeconds ?? 60;
    const rotationSeconds = Math.max(15, Math.min(900, configuredRot));
    const expSec = nowSec + rotationSeconds;
    const nonce = crypto.randomBytes(12).toString('hex');

    const payloadObj: Record<string, unknown> = {
      v: 1,
      wid: workspaceId,
      tid: terminal.id,
      iat: nowSec,
      exp: expSec,
      nonce,
      ...(options?.action ? { act: options.action } : {}),
    };
    const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
    const sigHex = crypto.createHmac('sha256', secret).update(payloadB64).digest('hex');
    const token = `${payloadB64}.${sigHex}`;

    await this.prisma.attendanceQrTerminal.update({
      where: { id: terminal.id },
      data: { lastIssuedAt: new Date() },
    });

    return {
      terminalId: terminal.id,
      terminalName: terminal.name,
      terminalCode: terminal.code,
      branchId: terminal.branchId ?? null,
      locationId: terminal.locationId ?? null,
      token,
      expiresAt: new Date(expSec * 1000).toISOString(),
      expiresInSeconds: rotationSeconds,
      rotationSeconds,
    };
  }

  async verifyQrTokenMetadata(
    workspaceId: string,
    token: string,
    options?: {
      employeeBranchId?: string | null;
      expectedAction?: 'CHECK_IN' | 'CHECK_OUT';
      latitude?: number;
      longitude?: number;
      accuracyMeters?: number;
    },
  ): Promise<VerifiedQrResult & { exp: number }> {
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_qr');
    }
    const parts = (token || '').trim().split('.');
    if (parts.length !== 2) {
      throw new BadRequestException({ code: 'INVALID_QR_TOKEN', message: 'Malformed office QR attendance token.' });
    }
    const [payloadB64, sigHex] = parts;
    let payload: { v?: number; wid?: string; tid?: string; iat?: number; exp?: number; nonce?: string; act?: string };
    try {
      payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    } catch {
      throw new BadRequestException({ code: 'INVALID_QR_TOKEN', message: 'Invalid office QR token encoding.' });
    }

    if (!payload.tid || !payload.nonce || !payload.exp || payload.wid !== workspaceId) {
      throw new ForbiddenException({ code: 'INVALID_QR_TOKEN', message: 'Office QR token does not match this workspace.' });
    }

    const terminal = await this.prisma.attendanceQrTerminal.findFirst({
      where: { id: payload.tid, workspaceId },
    });
    if (!terminal) {
      throw new ForbiddenException({ code: 'INVALID_QR_TOKEN', message: 'QR terminal not found in this workspace.' });
    }
    if (!terminal.isActive) {
      throw new ForbiddenException({ code: 'QR_TERMINAL_INACTIVE', message: 'This QR terminal is inactive or revoked.' });
    }

    const secret = this.openSecret(terminal.hmacSecretSealed, `qr:${workspaceId}:${terminal.code}`);
    const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('hex');
    const sigBuf = Buffer.from(sigHex, 'hex');
    const expectedBuf = Buffer.from(expectedSig, 'hex');
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      throw new ForbiddenException({ code: 'INVALID_QR_SIGNATURE', message: 'QR token signature verification failed.' });
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.exp < nowSec) {
      throw new BadRequestException({
        code: 'QR_TOKEN_EXPIRED',
        message: 'This office QR code has expired. Scan the current rotating QR code on screen.',
      });
    }

    if (
      options?.expectedAction &&
      payload.act &&
      String(payload.act).toUpperCase() !== options.expectedAction
    ) {
      throw new ForbiddenException({
        code: 'QR_ACTION_MISMATCH',
        message: `This QR code is restricted to ${payload.act} punches and cannot be used for ${options.expectedAction}.`,
      });
    }

    if (terminal.branchId && options?.employeeBranchId !== undefined && options.employeeBranchId !== terminal.branchId) {
      throw new ForbiddenException({
        code: 'QR_TERMINAL_BRANCH_MISMATCH',
        message: 'This QR terminal belongs to a different office branch than your employee assignment.',
      });
    }

    if (terminal.locationId && isLat(options?.latitude) && isLng(options?.longitude)) {
      const boundLoc = await this.prisma.workspaceLocation
        .findFirst({
          where: { id: terminal.locationId, workspaceId, archivedAt: null },
          select: { id: true, name: true, latitude: true, longitude: true, defaultRadiusMeters: true, shape: true, polygon: true },
        })
        .catch(() => null);
      if (boundLoc) {
        const c = containment(
          {
            shape: boundLoc.shape === 'POLYGON' ? 'POLYGON' : 'CIRCLE',
            latitude: boundLoc.latitude,
            longitude: boundLoc.longitude,
            radiusMeters: boundLoc.defaultRadiusMeters || 100,
            polygon: Array.isArray(boundLoc.polygon) ? (boundLoc.polygon as LatLng[]) : null,
          },
          options!.latitude!,
          options!.longitude!,
          typeof options?.accuracyMeters === 'number' && Number.isFinite(options.accuracyMeters) ? options.accuracyMeters : 50,
        );
        if (c === 'OUTSIDE') {
          throw new ForbiddenException({
            code: 'QR_LOCATION_MISMATCH',
            message: `Your location does not match the office bound to QR terminal "${terminal.name}".`,
          });
        }
      }
    }

    return {
      terminalId: terminal.id,
      terminalName: terminal.name,
      terminalCode: terminal.code,
      branchId: terminal.branchId ?? null,
      locationId: terminal.locationId ?? null,
      nonce: payload.nonce,
      actionConstraint: (payload.act as 'CHECK_IN' | 'CHECK_OUT' | undefined) ?? null,
      exp: payload.exp,
    };
  }

  async consumeQrNonce(
    workspaceId: string,
    employeeId: string,
    verified: VerifiedQrResult & { exp: number },
    action: 'CHECK_IN' | 'CHECK_OUT',
    prismaTx?: Prisma.TransactionClient,
  ): Promise<void> {
    const db = (prismaTx || this.prisma) as PrismaService;
    try {
      await db.attendanceQrNonce.create({
        data: {
          workspaceId,
          terminalId: verified.terminalId,
          employeeId,
          nonce: verified.nonce,
          action,
          expiresAt: new Date(verified.exp * 1000),
        },
      });
    } catch (err: any) {
      if (err?.code === 'P2002') {
        throw new ConflictException({
          code: 'QR_TOKEN_REPLAYED',
          message: 'You have already used this QR code frame. Please scan the next rotating QR code.',
        });
      }
      throw err;
    }
  }

  async purgeExpiredQrNonces(workspaceId?: string) {
    if (typeof (this.prisma as any).attendanceQrNonce?.deleteMany !== 'function') return { purged: 0 };
    const cutoff = new Date(Date.now() - 24 * 3600_000);
    const res = await this.prisma.attendanceQrNonce
      .deleteMany({
        where: {
          ...(workspaceId ? { workspaceId } : {}),
          expiresAt: { lt: cutoff },
        },
      })
      .catch(() => ({ count: 0 }));
    return { purged: res.count };
  }

  async listQrVerificationHistory(
    actorId: string,
    workspaceId: string,
    options?: { terminalId?: string; limit?: number },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const visibleEmployeeIds = await resolveEvidenceEmployeeIds(this.authz, this.employeesService, actorId, workspaceId, ['devices', 'evidenceView']);
    const take = Math.min(200, Math.max(10, Number(options?.limit ?? 50)));

    const rows = await this.prisma.attendanceQrNonce.findMany({
      where: {
        workspaceId,
        ...(options?.terminalId ? { terminalId: options.terminalId } : {}),
        ...(visibleEmployeeIds !== null ? { employeeId: { in: visibleEmployeeIds } } : {}),
      },
      include: {
        terminal: { select: { id: true, name: true, code: true, branchId: true, locationId: true } },
      },
      orderBy: { consumedAt: 'desc' },
      take,
    });

    const empIds = Array.from(new Set(rows.map((r) => r.employeeId).filter(Boolean)));
    const employees = empIds.length
      ? await this.prisma.employee.findMany({
          where: { workspaceId, id: { in: empIds } },
          select: { id: true, employeeCode: true, firstName: true, lastName: true, fullName: true },
        })
      : [];
    const empMap = new Map(employees.map((e) => [e.id, e]));

    return rows.map((r) => ({
      id: r.id,
      terminalId: r.terminalId,
      terminal: r.terminal,
      employeeId: r.employeeId,
      employee: empMap.get(r.employeeId) || null,
      action: r.action,
      noncePrefix: `${r.nonce.slice(0, 6)}...`,
      consumedAt: r.consumedAt,
      expiresAt: r.expiresAt,
    }));
  }

  async verifyAndConsumeQrToken(
    workspaceId: string,
    employeeId: string,
    token: string,
    action: 'CHECK_IN' | 'CHECK_OUT',
    prismaTx?: Prisma.TransactionClient,
    options?: {
      employeeBranchId?: string | null;
      latitude?: number;
      longitude?: number;
      accuracyMeters?: number;
    },
  ): Promise<VerifiedQrResult> {
    const verified = await this.verifyQrTokenMetadata(workspaceId, token, {
      ...options,
      expectedAction: action,
    });
    await this.consumeQrNonce(workspaceId, employeeId, verified, action, prismaTx);
    const { exp: _exp, ...res } = verified;
    return res;
  }

  // ---------------------------------------------------------------------------
  // 2. Selfie Capture Challenges, Liveness Interface, Upload & Private Access
  // ---------------------------------------------------------------------------

  async issueCaptureChallenge(
    actorId: string,
    workspaceId: string,
    options?: {
      purpose?: 'SELFIE' | 'LIVENESS';
      ttlSeconds?: number;
      livenessMode?: 'OFF' | 'RANDOMIZED_PROMPT' | 'PROVIDER';
      accessibilityFallback?: boolean;
      accessibilityReason?: string;
    },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_selfie');
    }
    const emp = await this.employeesService.resolveEmployeeForActor(workspaceId, actorId).catch(() => null);
    if (!emp) {
      throw new ForbiddenException({ code: 'EMPLOYEE_PROFILE_REQUIRED', message: 'Active employee profile required for verification challenges.' });
    }
    const ttl = Math.max(30, Math.min(900, Math.round(options?.ttlSeconds ?? 180)));
    const expiresAt = new Date(Date.now() + ttl * 1000);
    const nonce = crypto.randomBytes(16).toString('hex');
    const livenessMode = options?.livenessMode && options.livenessMode !== 'OFF' ? options.livenessMode : 'NONE';
    const prompt =
      livenessMode === 'RANDOMIZED_PROMPT' || livenessMode === 'PROVIDER'
        ? RANDOMIZED_LIVENESS_PROMPTS[crypto.randomInt(0, RANDOMIZED_LIVENESS_PROMPTS.length)]
        : null;

    const challenge = await this.prisma.attendanceCaptureChallenge.create({
      data: {
        workspaceId,
        employeeId: emp.id,
        userId: actorId,
        purpose: options?.purpose || (livenessMode !== 'NONE' ? 'LIVENESS' : 'SELFIE'),
        nonce,
        livenessMode,
        challengePrompt: prompt,
        expiresAt,
        livenessStatus: options?.accessibilityFallback ? 'REVIEW_REQUIRED' : 'NOT_APPLICABLE',
        accessibilityFallback: Boolean(options?.accessibilityFallback),
        accessibilityReason: options?.accessibilityReason?.trim().slice(0, 300) || null,
      },
    });

    return {
      challengeId: challenge.id,
      nonce: challenge.nonce,
      purpose: challenge.purpose,
      livenessMode: challenge.livenessMode,
      challengePrompt: challenge.challengePrompt,
      expiresAt: challenge.expiresAt.toISOString(),
      ttlSeconds: ttl,
      accessibilityFallback: challenge.accessibilityFallback,
    };
  }

  async uploadSelfie(
    actorId: string,
    workspaceId: string,
    file: { originalname?: string; mimetype?: string; size?: number; buffer: Buffer },
    options?: {
      challengeId?: string;
      challengeNonce?: string;
      captureSource?: 'LIVE_CAMERA' | 'GALLERY' | 'ACCESSIBILITY_FALLBACK';
      livenessProviderToken?: string;
      livenessScore?: number;
      accessibilityFallback?: boolean;
      accessibilityReason?: string;
      requireChallenge?: boolean;
      requireLiveCapture?: boolean;
      livenessMode?: 'OFF' | 'RANDOMIZED_PROMPT' | 'PROVIDER';
      livenessMinConfidence?: number;
      livenessInconclusivePolicy?: 'FLAG_REVIEW' | 'BLOCK';
      retentionDays?: number | null;
      platformMaxRetentionDays?: number | null;
    },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_selfie');
    }
    if (!this.storage) {
      throw new BadRequestException({ code: 'STORAGE_UNAVAILABLE', message: 'Private storage service is unavailable.' });
    }
    if (options?.requireLiveCapture && options.captureSource === 'GALLERY' && !options.accessibilityFallback) {
      throw new ForbiddenException({
        code: 'LIVE_CAPTURE_REQUIRED',
        message: 'Gallery uploads are disabled by policy. Capture a live camera selfie or submit an authorized accessibility fallback.',
      });
    }

    const mime = (file.mimetype || '').toLowerCase();
    if (!ALLOWED_SELFIE_MIMES.has(mime)) {
      throw new BadRequestException({
        code: 'INVALID_SELFIE_TYPE',
        message: 'Selfie verification accepts JPEG, PNG, or WebP images only.',
      });
    }
    const effLimits =
      typeof (this.entitlements as any)?.getEffectiveAttendanceLimits === 'function'
        ? await (this.entitlements as any).getEffectiveAttendanceLimits(workspaceId).catch(() => null)
        : null;
    const maxSelfieBytes = effLimits?.selfieSizeKbMax ? effLimits.selfieSizeKbMax * 1024 : MAX_SELFIE_BYTES;
    const size = file.size ?? file.buffer.byteLength;
    if (!size || size > maxSelfieBytes) {
      throw new BadRequestException({
        code: 'SELFIE_TOO_LARGE',
        message: `Selfie image must be ${effLimits?.selfieSizeKbMax ? `${effLimits.selfieSizeKbMax} KB` : '5 MB'} or smaller.`,
      });
    }
    const effectiveRequireChallenge = Boolean(options?.requireChallenge || effLimits?.platformPolicy?.requireSelfieChallenge);

    const inspected = inspectImageBuffer(file.buffer, mime);
    if (!inspected.valid || !inspected.detectedMime) {
      throw new BadRequestException({
        code: inspected.errorCode || 'INVALID_SELFIE_IMAGE',
        message: inspected.errorMessage || 'Invalid selfie image file contents.',
      });
    }

    // Validate challenge when supplied or required
    let challenge: any = null;
    if (options?.challengeId || options?.challengeNonce) {
      challenge = await this.prisma.attendanceCaptureChallenge.findFirst({
        where: {
          workspaceId,
          userId: actorId,
          ...(options.challengeId ? { id: options.challengeId } : {}),
          ...(options.challengeNonce ? { nonce: options.challengeNonce } : {}),
        },
      });
      if (!challenge) {
        throw new BadRequestException({
          code: 'INVALID_CAPTURE_CHALLENGE',
          message: 'Selfie capture challenge was not found for your session.',
        });
      }
      if (challenge.consumedAt) {
        throw new ConflictException({
          code: 'CAPTURE_CHALLENGE_REUSED',
          message: 'This selfie capture challenge has already been consumed. Please initiate a new capture.',
        });
      }
      if (new Date(challenge.expiresAt).getTime() < Date.now()) {
        throw new BadRequestException({
          code: 'EXPIRED_CAPTURE_CHALLENGE',
          message: 'Your selfie capture challenge expired. Please take a new live photo.',
        });
      }
    } else if (effectiveRequireChallenge && !options?.accessibilityFallback) {
      throw new BadRequestException({
        code: 'CAPTURE_CHALLENGE_REQUIRED',
        message: 'A short-lived live capture challenge is required before uploading a verification selfie.',
      });
    }

    // Detect if exact image SHA-256 checksum has previously been submitted on an attendance record
    const existingDuplicateAsset = await this.prisma.storedFileAsset
      .findFirst({
        where: {
          workspaceId,
          entityType: 'ATTENDANCE_SELFIE',
          checksum: inspected.sha256,
          deletedAt: null,
        },
        select: { id: true, ownerUserId: true, createdAt: true },
      })
      .catch(() => null);

    // Optional liveness interface evaluation (never fakes verified biometric liveness)
    const livenessMode = options?.livenessMode || 'OFF';
    const livenessEval = evaluateLivenessChallengeState({
      livenessMode,
      minConfidence: options?.livenessMinConfidence ?? 0.8,
      inconclusivePolicy: options?.livenessInconclusivePolicy ?? 'FLAG_REVIEW',
      challengeFound: Boolean(challenge),
      challengeExpired: challenge ? new Date(challenge.expiresAt).getTime() < Date.now() : false,
      challengeConsumed: Boolean(challenge?.consumedAt),
      accessibilityFallback: Boolean(options?.accessibilityFallback),
      providerConfigured: false, // No built-in fake liveness engine enabled by default
      providerStatus: null,
      providerConfidence: options?.livenessScore ?? null,
    });
    if (livenessMode !== 'OFF' && livenessEval.verificationStatus === 'FAILED') {
      throw new BadRequestException({
        code: 'LIVENESS_VERIFICATION_FAILED',
        message: livenessEval.reason,
      });
    }

    const effectiveRetDays =
      options?.platformMaxRetentionDays != null && options.retentionDays != null
        ? Math.min(options.platformMaxRetentionDays, options.retentionDays)
        : options?.retentionDays ?? options?.platformMaxRetentionDays ?? 90;
    const expiresAt = effectiveRetDays && effectiveRetDays > 0 ? new Date(Date.now() + effectiveRetDays * 86_400_000) : null;

    const uploaded = await this.storage.uploadFile({
      workspaceId,
      ownerUserId: actorId,
      entityType: 'ATTENDANCE_SELFIE',
      entityId: actorId,
      originalFileName: file.originalname || `selfie-${Date.now()}.jpg`,
      mimeType: inspected.detectedMime,
      buffer: file.buffer,
      visibility: 'PRIVATE',
      isPrivate: true,
      expiresAt,
    });

    if (challenge) {
      await this.prisma.attendanceCaptureChallenge.update({
        where: { id: challenge.id },
        data: {
          consumedAt: new Date(),
          selfieAssetId: uploaded.assetId,
          livenessStatus: livenessEval.status,
          livenessConfidence: typeof options?.livenessScore === 'number' ? options.livenessScore : null,
          accessibilityFallback: Boolean(options?.accessibilityFallback),
          accessibilityReason: options?.accessibilityReason?.trim().slice(0, 300) || challenge.accessibilityReason,
        },
      });
    }

    return {
      ...uploaded,
      width: inspected.width,
      height: inspected.height,
      challengeId: challenge?.id ?? null,
      livenessStatus: livenessEval.status,
      duplicateImageDetected: Boolean(existingDuplicateAsset),
      captureSource: options?.captureSource || 'LIVE_CAMERA',
      expiresAt: expiresAt ? expiresAt.toISOString() : null,
    };
  }

  async verifySelfieOwnership(
    workspaceId: string,
    actorId: string,
    selfieAssetId: string,
    options?: {
      idempotencyKey?: string;
      requireUnused?: boolean;
      maxAgeMinutes?: number;
      requireChallenge?: boolean;
    },
  ) {
    const asset = await this.prisma.storedFileAsset.findFirst({
      where: {
        id: selfieAssetId,
        workspaceId,
        entityType: 'ATTENDANCE_SELFIE',
        ownerUserId: actorId,
        deletedAt: null,
      },
      select: { id: true, mimeType: true, sizeBytes: true, checksum: true, createdAt: true, expiresAt: true },
    });
    if (!asset) {
      throw new BadRequestException({
        code: 'INVALID_SELFIE_ASSET',
        message: 'Selfie verification asset was not found or does not belong to your workspace session.',
      });
    }
    if (asset.expiresAt && new Date(asset.expiresAt).getTime() < Date.now()) {
      throw new BadRequestException({
        code: 'SELFIE_EXPIRED',
        message: 'Selfie verification photo has expired under workspace retention policy. Capture a fresh photo.',
      });
    }
    if (options?.maxAgeMinutes && Date.now() - new Date(asset.createdAt).getTime() > options.maxAgeMinutes * 60_000) {
      throw new BadRequestException({
        code: 'SELFIE_STALE',
        message: 'Selfie verification photo is too old for live verification. Please capture a fresh photo.',
      });
    }

    // Prevent reusing previously submitted selfieAssetId across separate attendance punches
    const priorPunch =
      typeof (this.prisma as any).attendancePunchEvent?.findFirst === 'function'
        ? await this.prisma.attendancePunchEvent
            .findFirst({
              where: {
                workspaceId,
                selfieAssetId,
                ...(options?.idempotencyKey ? { NOT: { idempotencyKey: options.idempotencyKey } } : {}),
              },
              select: { id: true, idempotencyKey: true },
            })
            .catch(() => null)
        : null;
    if (priorPunch && options?.requireUnused !== false) {
      throw new ConflictException({
        code: 'SELFIE_ALREADY_USED',
        message: 'This selfie photo was already submitted for an attendance punch and cannot be reused.',
      });
    }

    // Detect if same binary checksum appeared on an earlier asset by any employee
    let duplicateChecksumDetected = false;
    if (asset.checksum) {
      const olderDup = await this.prisma.storedFileAsset
        .findFirst({
          where: {
            workspaceId,
            entityType: 'ATTENDANCE_SELFIE',
            checksum: asset.checksum,
            id: { not: asset.id },
            deletedAt: null,
            createdAt: { lt: asset.createdAt },
          },
          select: { id: true },
        })
        .catch(() => null);
      duplicateChecksumDetected = Boolean(olderDup);
    }

    const linkedChallenge =
      typeof (this.prisma as any).attendanceCaptureChallenge?.findFirst === 'function'
        ? await this.prisma.attendanceCaptureChallenge
            .findFirst({
              where: { workspaceId, selfieAssetId },
              select: { id: true, livenessStatus: true, accessibilityFallback: true, createdAt: true },
            })
            .catch(() => null)
        : null;
    if (options?.requireChallenge && !linkedChallenge) {
      throw new BadRequestException({
        code: 'CAPTURE_CHALLENGE_REQUIRED',
        message: 'Effective policy requires live capture challenge binding for selfie verification.',
      });
    }

    return {
      ...asset,
      duplicateChecksumDetected,
      captureChallengeId: linkedChallenge?.id ?? null,
      livenessStatus: linkedChallenge?.livenessStatus ?? 'NOT_APPLICABLE',
      accessibilityFallback: Boolean(linkedChallenge?.accessibilityFallback),
    };
  }

  async openSelfieStream(actorId: string, workspaceId: string, assetId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (!this.storage) {
      throw new NotFoundException({ code: 'STORAGE_UNAVAILABLE', message: 'Storage service unavailable.' });
    }
    const asset = await this.prisma.storedFileAsset.findFirst({
      where: { id: assetId, workspaceId, entityType: 'ATTENDANCE_SELFIE', deletedAt: null },
    });
    if (!asset) {
      throw new NotFoundException({ code: 'SELFIE_NOT_FOUND', message: 'Attendance selfie not found.' });
    }
    if (asset.ownerUserId !== actorId) {
      // Seeing that somebody was present does not include seeing their face: that needs evidence access for this employee
      const visibleEmployeeIds = await resolveEvidenceEmployeeIds(this.authz, this.employeesService, actorId, workspaceId);
      const owner = asset.ownerUserId
        ? await this.prisma.employee.findFirst({ where: { workspaceId, userId: asset.ownerUserId }, select: { id: true } })
        : null;
      if (visibleEmployeeIds !== null && (!owner || !visibleEmployeeIds.includes(owner.id))) {
        throw new ForbiddenException({
          code: 'SELFIE_SCOPE_FORBIDDEN',
          message: 'You are not authorized to inspect this attendance selfie.',
        });
      }
      await this.audit.logEvent({
        userId: actorId,
        workspaceId,
        action: 'attendance.selfie_viewed',
        resourceType: 'stored_file_asset',
        resourceId: asset.id,
        newValues: { ownerUserId: asset.ownerUserId },
      });
    }
    const obj = await this.storage.openObject({
      providerKey: asset.providerKey,
      storageKey: asset.storageKey,
      bucketName: asset.bucketName,
    });
    if (!obj) {
      throw new NotFoundException({ code: 'SELFIE_BLOB_MISSING', message: 'Selfie file missing from storage backend.' });
    }
    return { asset, ...obj };
  }

  // ---------------------------------------------------------------------------
  // 3. Standalone GPS / Geofence Evaluation (works without LocationIntel live module)
  // ---------------------------------------------------------------------------

  async evaluateCoordinates(
    workspaceId: string,
    latitude?: number,
    longitude?: number,
    accuracyMeters?: number,
    isMocked?: boolean,
    options?: {
      allowedLocationIds?: string[] | null;
      boundaryToleranceMeters?: number | null;
      employeeId?: string | null;
      departmentId?: string | null;
      workMode?: string | null;
      at?: Date;
      timeZone?: string | null;
    },
  ): Promise<GeofenceEvaluationResult> {
    const accuracyProvided = typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters) && accuracyMeters >= 0;
    const rawAcc = accuracyProvided ? accuracyMeters! : null;
    const evalAt = options?.at || new Date();
    if (!isLat(latitude) || !isLng(longitude)) {
      return {
        evaluated: false,
        insidePlace: null,
        containment: undefined,
        distanceMeters: null,
        radiusMeters: null,
        placeId: null,
        placeName: null,
        flags: isMocked ? 'MOCKED' : null,
        accuracyMeters: rawAcc,
        accuracyProvided,
      };
    }

    const allowedIds = Array.isArray(options?.allowedLocationIds)
      ? Array.from(new Set(options!.allowedLocationIds!.map(String).filter(Boolean)))
      : [];

    const [placesAll, tempAuthRows, locConfig] = await Promise.all([
      this.prisma.workspaceLocation.findMany({
        where: {
          workspaceId,
          archivedAt: null,
          geofenceEnabled: true,
          ...(allowedIds.length > 0 ? { id: { in: allowedIds } } : {}),
        },
        select: {
          id: true,
          name: true,
          shape: true,
          latitude: true,
          longitude: true,
          defaultRadiusMeters: true,
          minAccuracyMeters: true,
          polygon: true,
          status: true,
          effectiveFrom: true,
          effectiveTo: true,
          assignedDepartmentIds: true,
          assignedEmployeeIds: true,
        },
      }),
      typeof (this.prisma as any).fieldLocationAuthorization?.findMany === 'function'
        ? (this.prisma as any).fieldLocationAuthorization
            .findMany({
              where: {
                workspaceId,
                OR: [{ employeeId: null }, ...(options?.employeeId ? [{ employeeId: options.employeeId }] : [])],
              },
              orderBy: { createdAt: 'desc' },
              take: 100,
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof (this.prisma as any).locationWorkspaceConfig?.findUnique === 'function'
        ? (this.prisma as any).locationWorkspaceConfig
            .findUnique({ where: { workspaceId }, select: { maxAccuracyMeters: true } })
            .catch(() => null)
        : Promise.resolve(null),
    ]);

    const activePlacesAll = placesAll.filter((p) => {
      if (p.status && String(p.status).toUpperCase() !== 'ACTIVE') return false;
      if (p.effectiveFrom && evalAt.getTime() < new Date(p.effectiveFrom).getTime()) return false;
      if (p.effectiveTo && evalAt.getTime() > new Date(p.effectiveTo).getTime()) return false;
      return true;
    });

    const placesRaw = activePlacesAll.filter((p) => {
      const empScope = Array.isArray(p.assignedEmployeeIds) ? p.assignedEmployeeIds : [];
      const deptScope = Array.isArray(p.assignedDepartmentIds) ? p.assignedDepartmentIds : [];
      if ((empScope.length > 0 || deptScope.length > 0) && options?.employeeId) {
        const empMatch = empScope.includes(options.employeeId);
        const deptMatch = Boolean(options.departmentId && deptScope.includes(options.departmentId));
        if (!empMatch && !deptMatch) return false;
      }
      return true;
    });

    const hasUnpermittedWorkspaceGeofences = activePlacesAll.length > 0 && placesRaw.length === 0;
    const workspaceMaxAcc = Math.max(10, Number(locConfig?.maxAccuracyMeters || 150));
    const effectiveAcc = rawAcc !== null ? Math.max(0, rawAcc) : 100;
    const toleranceMeters = Math.max(0, Math.min(250, Number(options?.boundaryToleranceMeters ?? 0)));
    const tempEval = evaluateTemporaryGeofenceAuthorizations({
      latitude,
      longitude,
      at: evalAt,
      timeZone: options?.timeZone || 'UTC',
      toleranceMeters,
      candidates: tempAuthRows || [],
    });

    if (!placesRaw.length && !tempEval.matched) {
      const flagList = [
        !accuracyProvided ? 'MISSING_ACCURACY' : null,
        effectiveAcc > workspaceMaxAcc ? 'LOW_ACCURACY' : null,
        isMocked ? 'MOCKED' : null,
        tempEval.deniedReason ? `TEMP_AUTH_${tempEval.deniedReason}` : null,
        allowedIds.length > 0 || hasUnpermittedWorkspaceGeofences ? 'NO_PERMITTED_GEOFENCES' : null,
      ].filter(Boolean);
      const hasDeniedTemp =
        tempEval.deniedReason === 'PENDING_APPROVAL' ||
        tempEval.deniedReason === 'EXPIRED' ||
        tempEval.deniedReason === 'REVOKED' ||
        tempEval.deniedReason === 'OUTSIDE_TIME_WINDOW';
      const hasRestrictedScope = allowedIds.length > 0 || hasUnpermittedWorkspaceGeofences || hasDeniedTemp;
      return {
        evaluated: true,
        insidePlace: hasRestrictedScope ? false : null,
        containment: hasRestrictedScope ? 'OUTSIDE' : 'NO_GEOFENCES',
        distanceMeters: tempEval.distanceMeters ?? null,
        radiusMeters: null,
        placeId: null,
        placeName: null,
        temporaryAuthorizationId: null,
        authorizationDeniedReason: hasDeniedTemp ? tempEval.deniedReason : null,
        flags: flagList.length ? flagList.join(',') : null,
        accuracyMeters: rawAcc,
        accuracyProvided,
        maxAccuracyMeters: workspaceMaxAcc,
      };
    }

    let best: {
      inside: boolean;
      containment: 'INSIDE' | 'OUTSIDE' | 'UNCERTAIN';
      distance: number;
      radiusMeters: number;
      maxAccuracyMeters: number;
      placeId: string;
      placeName: string;
    } | null = null;

    for (const p of placesRaw) {
      const shape = p.shape === 'POLYGON' ? 'POLYGON' : 'CIRCLE';
      const poly = Array.isArray(p.polygon) ? (p.polygon as LatLng[]) : null;
      const radiusMeters = (p.defaultRadiusMeters || 100) + toleranceMeters;
      const placeMaxAcc = Math.max(10, Number(p.minAccuracyMeters ?? workspaceMaxAcc));
      const c = containment(
        {
          shape,
          latitude: p.latitude,
          longitude: p.longitude,
          radiusMeters,
          polygon: poly,
        },
        latitude,
        longitude,
        effectiveAcc,
      );
      const d = Math.round(haversineMeters(latitude, longitude, p.latitude, p.longitude));
      const inside = c === 'INSIDE';
      const rank = (item: { containment: 'INSIDE' | 'OUTSIDE' | 'UNCERTAIN' }) =>
        item.containment === 'INSIDE' ? 0 : item.containment === 'UNCERTAIN' ? 1 : 2;
      if (
        !best ||
        rank({ containment: c }) < rank(best) ||
        (rank({ containment: c }) === rank(best) && d < best.distance)
      ) {
        best = {
          inside,
          containment: c,
          distance: d,
          radiusMeters,
          maxAccuracyMeters: placeMaxAcc,
          placeId: p.id,
          placeName: p.name,
        };
      }
    }

    const effMaxAcc = best?.maxAccuracyMeters ?? workspaceMaxAcc;
    if ((!best || !best.inside) && tempEval.matched) {
      const flagList = [
        !accuracyProvided ? 'MISSING_ACCURACY' : null,
        accuracyProvided && effectiveAcc > effMaxAcc ? 'LOW_ACCURACY' : null,
        isMocked ? 'MOCKED' : null,
        'TEMP_AUTH_ACTIVE',
      ].filter(Boolean);
      return {
        evaluated: true,
        insidePlace: true,
        containment: 'INSIDE',
        distanceMeters: tempEval.distanceMeters,
        radiusMeters: null,
        placeId: tempEval.locationId,
        placeName: tempEval.label,
        temporaryAuthorizationId: tempEval.authorizationId,
        authorizationDeniedReason: null,
        flags: flagList.length ? flagList.join(',') : null,
        accuracyMeters: rawAcc,
        accuracyProvided,
        maxAccuracyMeters: effMaxAcc,
      };
    }

    const flagList = [
      !accuracyProvided ? 'MISSING_ACCURACY' : null,
      accuracyProvided && effectiveAcc > effMaxAcc ? 'LOW_ACCURACY' : null,
      isMocked ? 'MOCKED' : null,
      !best?.inside && tempEval.deniedReason ? `TEMP_AUTH_${tempEval.deniedReason}` : null,
    ].filter(Boolean);

    return {
      evaluated: true,
      insidePlace: best ? best.inside : false,
      containment: best?.containment ?? 'OUTSIDE',
      distanceMeters: best ? best.distance : null,
      radiusMeters: best?.radiusMeters ?? null,
      placeId: best?.placeId ?? null,
      placeName: best?.placeName ?? null,
      temporaryAuthorizationId: null,
      authorizationDeniedReason: !best?.inside ? tempEval.deniedReason : null,
      flags: flagList.length ? flagList.join(',') : null,
      accuracyMeters: rawAcc,
      accuracyProvided,
      maxAccuracyMeters: effMaxAcc,
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Extensible Biometric / External Device Adapters & Credentials
  // ---------------------------------------------------------------------------

  async listDeviceAdapters(actorId: string, workspaceId: string) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'devices', { workspaceWide: true });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const [adapters, activeCredentialsCount] = await Promise.all([
      this.prisma.attendanceDeviceAdapter.findMany({
        where: { workspaceId },
        select: {
          id: true,
          workspaceId: true,
          name: true,
          providerType: true,
          endpointUrl: true,
          branchId: true,
          employeeMappingField: true,
          isActive: true,
          lastSyncAt: true,
          lastSyncStatus: true,
          lastSyncSummary: true,
          createdAt: true,
          syncLogs: {
            orderBy: { createdAt: 'desc' },
            take: 5,
          },
          _count: { select: { credentials: true, punchEvents: true } },
        },
        orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.attendanceEmployeeCredential.count({
        where: { workspaceId, status: 'ACTIVE' },
      }),
    ]);

    return {
      activeCredentialsCount,
      adapters,
    };
  }

  async createDeviceAdapter(actorId: string, workspaceId: string, dto: CreateDeviceAdapterDto) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'devices', { workspaceWide: true });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'fingerprint_devices');
      await this.entitlements.assertCapacity(workspaceId, 'attendance_devices', 1);
    }

    const rawSecret = dto.webhookSecret?.trim() || crypto.randomBytes(24).toString('hex');
    const adapter = await this.prisma.attendanceDeviceAdapter.create({
      data: {
        workspaceId,
        name: dto.name.trim(),
        providerType: (dto.providerType || 'WEBHOOK_PUSH').toUpperCase(),
        endpointUrl: dto.endpointUrl?.trim() || null,
        webhookSecretSealed: this.sealSecret(rawSecret, `adapter:${workspaceId}:${dto.name.trim()}`),
        branchId: dto.branchId || null,
        employeeMappingField: dto.employeeMappingField || 'employeeCode',
        createdById: actorId,
      },
      select: {
        id: true,
        workspaceId: true,
        name: true,
        providerType: true,
        endpointUrl: true,
        branchId: true,
        employeeMappingField: true,
        isActive: true,
        createdAt: true,
      },
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.device_adapter_created',
      resourceType: 'attendance_device_adapter',
      resourceId: adapter.id,
      newValues: { name: adapter.name, providerType: adapter.providerType },
    });

    return {
      adapter,
      webhookSecretOnce: dto.webhookSecret?.trim() ? undefined : rawSecret,
    };
  }

  async listEmployeeCredentials(actorId: string, workspaceId: string, employeeId?: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    const visibleEmployeeIds = await resolveEvidenceEmployeeIds(this.authz, this.employeesService, actorId, workspaceId, ['devices']);
    if (visibleEmployeeIds && visibleEmployeeIds.length === 0) return [];
    if (employeeId && visibleEmployeeIds !== null && !visibleEmployeeIds.includes(employeeId)) {
      throw new ForbiddenException({ code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: 'Outside your scope.' });
    }

    return this.prisma.attendanceEmployeeCredential.findMany({
      where: {
        workspaceId,
        ...(employeeId ? { employeeId } : {}),
        ...(visibleEmployeeIds !== null && !employeeId ? { employeeId: { in: visibleEmployeeIds } } : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true } },
        adapter: { select: { id: true, name: true, providerType: true } },
      },
      orderBy: [{ status: 'asc' }, { enrolledAt: 'desc' }],
    });
  }

  async enrollEmployeeCredential(actorId: string, workspaceId: string, dto: EnrollEmployeeCredentialDto) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'devices', { workspaceWide: true });
    const emp = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, workspaceId, deletedAt: null },
      select: { id: true, fullName: true, employeeCode: true },
    });
    if (!emp) {
      throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found in workspace.' });
    }

    const cred = await this.prisma.attendanceEmployeeCredential.upsert({
      where: {
        workspaceId_credentialType_externalBadgeId: {
          workspaceId,
          credentialType: (dto.credentialType || 'BIOMETRIC_BADGE').toUpperCase(),
          externalBadgeId: dto.externalBadgeId.trim(),
        },
      },
      create: {
        workspaceId,
        employeeId: emp.id,
        adapterId: dto.adapterId || null,
        externalBadgeId: dto.externalBadgeId.trim(),
        credentialType: (dto.credentialType || 'BIOMETRIC_BADGE').toUpperCase(),
        status: 'ACTIVE',
      },
      update: {
        employeeId: emp.id,
        adapterId: dto.adapterId || null,
        status: 'ACTIVE',
        revokedAt: null,
      },
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.credential_enrolled',
      resourceType: 'attendance_employee_credential',
      resourceId: cred.id,
      newValues: { employeeId: emp.id, credentialType: cred.credentialType },
    });

    return cred;
  }

  async revokeEmployeeCredential(actorId: string, workspaceId: string, credentialId: string) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'devices', { workspaceWide: true });
    const existing = await this.prisma.attendanceEmployeeCredential.findFirst({
      where: { id: credentialId, workspaceId },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'CREDENTIAL_NOT_FOUND', message: 'Credential not found.' });
    }
    return this.prisma.attendanceEmployeeCredential.update({
      where: { id: existing.id },
      data: { status: 'REVOKED', revokedAt: new Date() },
    });
  }

  async verifyAndLoadWebhookAdapter(
    workspaceId: string,
    adapterId: string,
    secretHeader?: string,
    signatureHeader?: string,
    rawPayloadStr?: string,
  ) {
    const adapter = await this.prisma.attendanceDeviceAdapter.findFirst({
      where: { id: adapterId, workspaceId, isActive: true },
    });
    if (!adapter || !adapter.webhookSecretSealed) {
      throw new UnauthorizedException({
        code: 'DEVICE_ADAPTER_UNAUTHORIZED',
        message: 'Device adapter is missing, inactive, or lacks a configured webhook secret.',
      });
    }
    const secret = this.openSecret(adapter.webhookSecretSealed, `adapter:${workspaceId}:${adapter.name}`);

    if (signatureHeader && rawPayloadStr !== undefined) {
      const providedHex = signatureHeader.replace(/^sha256=/i, '').trim();
      const expectedHex = crypto.createHmac('sha256', secret).update(rawPayloadStr).digest('hex');
      const a = Buffer.from(providedHex, 'hex');
      const b = Buffer.from(expectedHex, 'hex');
      if (a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return adapter;
      }
    }

    if (secretHeader) {
      const a = Buffer.from(secretHeader.trim(), 'utf8');
      const b = Buffer.from(secret, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return adapter;
      }
    }

    throw new UnauthorizedException({
      code: 'INVALID_WEBHOOK_CREDENTIALS',
      message: 'Webhook secret or HMAC signature verification failed.',
    });
  }

  async recordDeviceSyncLog(params: {
    workspaceId: string;
    adapterId: string;
    direction?: 'PUSH' | 'POLL';
    receivedCount: number;
    processedCount: number;
    rejectedCount: number;
    errors: Array<{ index: number; identifier: string; reason: string }>;
  }) {
    const status =
      params.rejectedCount === 0
        ? 'SUCCESS'
        : params.processedCount > 0
          ? 'PARTIAL'
          : 'FAILED';
    const [log] = await Promise.all([
      this.prisma.attendanceDeviceSyncLog.create({
        data: {
          workspaceId: params.workspaceId,
          adapterId: params.adapterId,
          direction: params.direction || 'PUSH',
          status,
          receivedCount: params.receivedCount,
          processedCount: params.processedCount,
          rejectedCount: params.rejectedCount,
          errorDetails: params.errors.length ? (params.errors as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        },
      }),
      this.prisma.attendanceDeviceAdapter.update({
        where: { id: params.adapterId },
        data: {
          lastSyncAt: new Date(),
          lastSyncStatus: status,
          lastSyncSummary: {
            receivedCount: params.receivedCount,
            processedCount: params.processedCount,
            rejectedCount: params.rejectedCount,
          } as Prisma.InputJsonValue,
        },
      }),
    ]);
    return log;
  }
}
