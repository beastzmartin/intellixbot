import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { dec, decToNum, roundDec } from '../../../common/utils/decimal.util';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { PrismaService } from '../../../core/database/prisma.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { assertNotRequestMaker, decideLinkedApproval } from '../../approvals/services/linked-approval.helper';
import { AuditService } from '../../audit/audit.service';
import { resolveWorkspaceTimeBoundaries } from '../../dashboards/helpers/dashboard-metrics.helper';
import { OutboxService } from '../../events/services/outbox.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import {
  buildConditionalApprovalDefinition,
  formatDateKeyInTz,
  localDateTimeInTzToUtc,
  resolveTimeZone,
} from '../../hrms/domain/workforce-calculator';
import {
  deriveAttendanceLiveState,
  EffectiveAttendancePolicy,
  normalizeUnresolvedPunchPolicy,
} from '../domain/attendance-calculator';
import { evaluateVerificationRequirements, normalizeMakerCheckerConfig } from '../domain/attendance-policy.domain';
import { computeAttendanceStateHash } from '../domain/attendance-operations.domain';
import {
  BulkAttendanceCorrectionDto,
  CheckInDto,
  CreateAttendanceCorrectionDto,
  DecideAttendanceCorrectionDto,
  IngestDeviceWebhookDto,
  ManualAttendanceDto,
  OfflineAttendanceSyncDto,
  ResolveDiscrepancyDto,
  UpdateAttendanceSettingsDto,
} from '../dto/hr.dto';
import { assertAttendanceCapability, findAttendanceGrant, resolveEvidenceEmployeeIds } from './attendance-capabilities.helper';
import { AttendanceChannelsService } from './attendance-channels.service';
import { AttendanceOperationsService, MISSING_PUNCH_REQUEST_TYPES } from './attendance-operations.service';
import { AttendanceReconciliationService } from './attendance-reconciliation.service';
import { AttendanceVerificationService, RequestVerificationContext } from './attendance-verification.service';
import { EmployeesService } from './employees.service';

const VALID_WORK_MODES = ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'] as const;
const DEFAULT_MAX_LIVE_GPS_AGE_SECONDS = 900;
const UNRESOLVED_PUNCH_LOOKBACK_DAYS = 31;
const OPEN_REVIEW_STATUSES = ['PENDING', 'MORE_EVIDENCE_REQUESTED', 'APPEALED'];

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly employeesService: EmployeesService,
    private readonly audit: AuditService,
    private readonly reconciliation: AttendanceReconciliationService,
    @Optional()
    @Inject(forwardRef(() => ApprovalEngineService))
    private readonly approvalEngine?: ApprovalEngineService,
    @Optional() private readonly notifications?: NotificationEngineService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly channels?: AttendanceChannelsService,
    @Optional() private readonly entitlements?: EntitlementsService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly verification?: AttendanceVerificationService,
    @Optional() private readonly operations?: AttendanceOperationsService,
  ) { }

  private async emitAttendanceOutbox(
    eventType: string,
    workspaceId: string,
    actorId: string | null,
    resourceType: string,
    resourceId: string,
    data: Record<string, unknown>,
    prismaTx?: Prisma.TransactionClient,
  ) {
    if (!this.outbox) return;
    const event = {
      eventType,
      workspaceId,
      actorId,
      resourceType,
      resourceId,
      data,
    };
    if (prismaTx) {
      await this.outbox.recordEvent(event, prismaTx);
      return;
    }
    await this.outbox.recordEvent(event).catch(() => null);
  }

  private withLiveState<T extends Record<string, any>>(
    record: T,
    policy?: Partial<EffectiveAttendancePolicy> | null,
  ): T & ReturnType<typeof deriveAttendanceLiveState> {
    const derived = deriveAttendanceLiveState({
      record,
      sessions: Array.isArray(record?.sessions) ? record.sessions : [],
      checkoutDuringBreakPolicy: policy?.checkoutDuringBreakPolicy,
      allowMultipleSessionsPerDay: policy?.allowMultipleSessionsPerDay,
      now: new Date(),
    });
    return {
      ...record,
      ...derived,
    };
  }

  private async evaluateCaptureCoordinates(params: {
    workspaceId: string;
    actorId: string;
    workMode: string;
    policy: EffectiveAttendancePolicy;
    wsSettings: any;
    method: string;
    hasQr: boolean;
    hasSelfie?: boolean;
    phase: 'CHECK_IN' | 'CHECK_OUT';
    isOffline?: boolean;
    latitude?: unknown;
    longitude?: unknown;
    accuracyMeters?: unknown;
    clientRecordedAt?: string;
    isMocked?: boolean;
    employeeId?: string | null;
    departmentId?: string | null;
    occurredAt?: Date;
  }) {
    const { workspaceId, actorId, workMode, policy, wsSettings, method, hasQr, phase, isOffline } = params;
    const hasLatInput = params.latitude !== undefined && params.latitude !== null;
    const hasLngInput = params.longitude !== undefined && params.longitude !== null;
    if (hasLatInput !== hasLngInput) {
      throw new BadRequestException({
        code: 'INVALID_GPS_COORDINATES',
        message: 'Both latitude and longitude must be supplied together.',
        details: [
          { field: hasLatInput ? 'longitude' : 'latitude', message: 'Coordinate pair is incomplete.' },
        ],
      });
    }

    let hasCoords = hasLatInput && hasLngInput;
    let latNum = hasCoords ? Number(params.latitude) : undefined;
    let lngNum = hasCoords ? Number(params.longitude) : undefined;
    const accProvided = params.accuracyMeters !== undefined && params.accuracyMeters !== null;
    const accNum = accProvided ? Number(params.accuracyMeters) : undefined;

    if (hasCoords) {
      if (
        !Number.isFinite(latNum) ||
        latNum! < -90 ||
        latNum! > 90 ||
        !Number.isFinite(lngNum) ||
        lngNum! < -180 ||
        lngNum! > 180
      ) {
        throw new BadRequestException({
          code: 'INVALID_GPS_COORDINATES',
          message: 'Latitude must be between -90 and 90 and longitude between -180 and 180.',
        });
      }
      if (accProvided && (!Number.isFinite(accNum) || accNum! < 0)) {
        throw new BadRequestException({
          code: 'INVALID_GPS_ACCURACY',
          message: 'GPS accuracyMeters must be a non-negative finite number.',
        });
      }
    }

    const gpsRequired = Boolean(
      policy.gpsMode === 'REQUIRED_ALL' ||
      (policy.gpsMode === 'REQUIRED_ON_SITE' && workMode === 'ON_SITE') ||
      method === 'GPS' ||
      (phase === 'CHECK_IN' &&
        workMode === 'ON_SITE' &&
        policy.geofenceEnforcement === 'BLOCK' &&
        !hasQr),
    );

    let extraFlag: string | null = null;
    if (!isOffline && params.clientRecordedAt) {
      const fixDate = new Date(params.clientRecordedAt);
      const nowMs = Date.now();
      const futureSkewMs = Math.max(30, Number(policy.gpsFutureSkewSeconds ?? 300)) * 1000;
      if (!Number.isFinite(fixDate.getTime()) || fixDate.getTime() > nowMs + futureSkewMs) {
        throw new BadRequestException({
          code: 'INVALID_GPS_TIMESTAMP',
          message: 'Location reading timestamp is invalid or too far in the future.',
        });
      }
      const maxAgeMs =
        Math.max(
          30,
          Number(policy.gpsMaxAgeSeconds ?? wsSettings?.locationPolicy?.maxCoordinateAgeSeconds ?? DEFAULT_MAX_LIVE_GPS_AGE_SECONDS),
        ) * 1000;
      if (nowMs - fixDate.getTime() > maxAgeMs) {
        if (gpsRequired || method === 'GPS') {
          throw new UnprocessableEntityException({
            code: 'STALE_GPS_COORDINATES',
            message: 'GPS location reading is stale. Capture a fresh location fix and try again.',
            reasonCode: 'STALE_GPS',
          });
        }
        hasCoords = false;
        latNum = undefined;
        lngNum = undefined;
        extraFlag = 'STALE_GPS';
      }
    }

    const mockPolicy = policy.mockLocationPolicy || 'BLOCK';
    if (params.isMocked) {
      if (
        mockPolicy === 'BLOCK' &&
        (gpsRequired || (workMode === 'ON_SITE' && policy.geofenceEnforcement === 'BLOCK'))
      ) {
        throw new ForbiddenException({
          code: 'MOCK_LOCATION_DETECTED',
          message: 'Simulated or mocked GPS locations are not permitted by workspace attendance policy.',
          reasonCode: 'MOCKED',
          workMode,
        });
      }
      if (mockPolicy === 'REQUIRE_ADDITIONAL_VERIFICATION' && !hasQr && !params.hasSelfie) {
        throw new ForbiddenException({
          code: 'ADDITIONAL_VERIFICATION_REQUIRED',
          message: 'Mocked location indicator requires secondary verification (QR scan or live selfie).',
          reasonCode: 'MOCKED',
          workMode,
          missingFactors: ['QR', 'SELFIE'],
        });
      }
    }

    const privacy = await this.resolveLocationPrivacyForWrite(
      workspaceId,
      actorId,
      wsSettings,
      gpsRequired,
      hasCoords,
    );

    if (gpsRequired && (!hasCoords || privacy.consentMissing)) {
      throw new ForbiddenException({
        code: 'GPS_LOCATION_REQUIRED',
        message: 'Verified GPS coordinates are required for this attendance action under current policy.',
        workMode,
        reasonCode: privacy.consentMissing ? 'CONSENT_MISSING' : 'COORDINATES_MISSING',
      });
    }

    let effectiveInsidePlace: boolean | null = null;
    let distanceMeters: number | null = null;
    let radiusMeters: number | null = null;
    let placeName: string | null = null;
    let matchedLocationId: string | null = null;
    let effectiveFlags: string | null = [extraFlag, params.isMocked ? 'MOCKED' : null].filter(Boolean).join(',') || null;

    if (hasCoords && !privacy.consentMissing && this.channels) {
      const geoOpts: {
        allowedLocationIds?: string[] | null;
        boundaryToleranceMeters?: number | null;
        employeeId?: string | null;
        departmentId?: string | null;
        workMode?: string | null;
        at?: Date;
      } = {
        ...(policy.allowedLocationIds && policy.allowedLocationIds.length > 0
          ? { allowedLocationIds: policy.allowedLocationIds }
          : {}),
        ...(policy.geofenceBoundaryToleranceMeters
          ? { boundaryToleranceMeters: policy.geofenceBoundaryToleranceMeters }
          : {}),
        employeeId: params.employeeId ?? null,
        departmentId: params.departmentId ?? null,
        workMode,
        at: params.occurredAt || new Date(),
      };
      const geo = await (this.channels as any).evaluateCoordinates(
        workspaceId,
        latNum,
        lngNum,
        accNum,
        Boolean(params.isMocked),
        geoOpts,
      );
      if (geo.evaluated) {
        effectiveInsidePlace = geo.insidePlace;
        distanceMeters = geo.distanceMeters;
        radiusMeters = geo.radiusMeters ?? null;
        placeName = geo.placeName ?? null;
        matchedLocationId = geo.placeId ?? null;
        const combinedFlags = [effectiveFlags, geo.flags].filter(Boolean).join(',');
        effectiveFlags = combinedFlags || null;

        if ((workMode === 'ON_SITE' || workMode === 'FIELD') && policy.geofenceEnforcement === 'BLOCK') {
          if (geo.containment === 'UNCERTAIN' && geo.flags?.includes('LOW_ACCURACY')) {
            throw new UnprocessableEntityException({
              code: 'GPS_ACCURACY_TOO_LOW',
              message: `GPS accuracy (${Math.round(geo.accuracyMeters ?? 0)}m) is too coarse to verify geofence containment (max ${geo.maxAccuracyMeters ?? 150}m).`,
              accuracyMeters: geo.accuracyMeters ?? undefined,
              maxAccuracyMeters: geo.maxAccuracyMeters ?? 150,
              distanceMeters: geo.distanceMeters ?? undefined,
              radiusMeters: geo.radiusMeters ?? undefined,
              placeName: geo.placeName ?? undefined,
            });
          }
          if (geo.insidePlace === false) {
            const denied = geo.authorizationDeniedReason;
            throw new ForbiddenException({
              code:
                denied === 'PENDING_APPROVAL'
                  ? 'TEMP_LOCATION_PENDING_APPROVAL'
                  : denied === 'EXPIRED'
                    ? 'TEMP_LOCATION_EXPIRED'
                    : denied === 'REVOKED'
                      ? 'TEMP_LOCATION_REVOKED'
                      : denied === 'OUTSIDE_TIME_WINDOW'
                        ? 'TEMP_LOCATION_OUTSIDE_WINDOW'
                        : geo.containment === 'UNCERTAIN'
                          ? 'GEOFENCE_UNCERTAIN'
                          : 'GEOFENCE_OUTSIDE_BLOCKED',
              message:
                denied === 'PENDING_APPROVAL'
                  ? 'Action blocked: temporary location authorization is still pending supervisor approval.'
                  : denied === 'EXPIRED'
                    ? 'Action blocked: temporary location authorization has expired.'
                    : denied === 'REVOKED'
                      ? 'Action blocked: temporary location authorization was revoked.'
                      : denied === 'OUTSIDE_TIME_WINDOW'
                        ? 'Action blocked: current time is outside the authorized daily window for this location.'
                        : geo.containment === 'UNCERTAIN'
                          ? 'Location accuracy overlaps geofence boundary; move inside an authorized workplace location.'
                          : `Action blocked: current location (${geo.distanceMeters ?? 'unknown'}m) is outside the authorized geofence perimeter.`,
              distanceMeters: geo.distanceMeters ?? undefined,
              radiusMeters: geo.radiusMeters ?? undefined,
              accuracyMeters: geo.accuracyMeters ?? undefined,
              placeName: geo.placeName ?? undefined,
              workMode,
            });
          }
        }
      }
    }

    return {
      hasCoords,
      latitude: latNum,
      longitude: lngNum,
      accuracyMeters: accNum,
      privacy,
      effectiveInsidePlace,
      distanceMeters,
      radiusMeters,
      placeName,
      matchedLocationId,
      effectiveFlags,
    };
  }

  private resolveClientChannel(reqCtx?: RequestVerificationContext): 'WEB' | 'MOBILE' | undefined {
    const p = reqCtx?.platform?.toUpperCase();
    if (p === 'ANDROID' || p === 'IOS') return 'MOBILE';
    if (p === 'WEB') return 'WEB';
    return undefined;
  }

  private async assertMethodAllowed(
    workspaceId: string,
    method: string,
    flags?: { hasCoords?: boolean; hasQr?: boolean; hasSelfie?: boolean; clientChannel?: 'WEB' | 'MOBILE' },
  ) {
    if (this.entitlements) {
      await (this.entitlements as any).assertAttendanceAccess(workspaceId, 'WRITE', undefined, {
        clientChannel: flags?.clientChannel,
        method,
      });
      if (flags?.hasQr || method === 'QR') {
        await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_qr');
      }
      if (flags?.hasSelfie || method === 'SELFIE') {
        await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_selfie');
      }
      if (flags?.hasCoords || method === 'GPS') {
        await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_geofencing');
      }
      if (method === 'OFFLINE_SYNC') {
        await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_offline');
      }
      if (method === 'BIOMETRIC_WEBHOOK') {
        await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'fingerprint_devices');
      }
    }
    const settings = await this.reconciliation.getAttendanceSettings(workspaceId).catch(() => null);
    if (
      settings &&
      Array.isArray(settings.effectiveAllowedMethods) &&
      settings.effectiveAllowedMethods.length > 0 &&
      !settings.effectiveAllowedMethods.includes(method)
    ) {
      throw new ForbiddenException({
        code: 'ATTENDANCE_METHOD_DISABLED',
        message: `Attendance method ${method} is disabled by platform or workspace policy.`,
      });
    }
    return settings;
  }

  private async resolveLocationPrivacyForWrite(
    workspaceId: string,
    userId: string,
    settings: any,
    gpsRequired: boolean,
    hasCoords: boolean,
  ): Promise<{ consentMissing: boolean; stripCoordinates: boolean; consentStatus: string }> {
    const [consentRow, locCfg] = await Promise.all([
      typeof (this.prisma as any).locationConsent?.findUnique === 'function'
        ? (this.prisma as any).locationConsent
            .findUnique({ where: { workspaceId_userId: { workspaceId, userId } } })
            .catch(() => null)
        : Promise.resolve(null),
      typeof (this.prisma as any).locationWorkspaceConfig?.findUnique === 'function'
        ? (this.prisma as any).locationWorkspaceConfig
            .findUnique({ where: { workspaceId }, select: { disclosureVersion: true } })
            .catch(() => null)
        : Promise.resolve(null),
    ]);
    const consentStatus: string = consentRow?.status || 'NONE';
    const requiredVersion = locCfg?.disclosureVersion ?? 1;
    const versionValid =
      consentRow?.disclosureVersion == null || Number(consentRow.disclosureVersion) >= Number(requiredVersion);
    const consentRequired = Boolean(settings?.locationPolicy?.consentRequired);
    const storeRawCoordinates = settings?.locationPolicy?.storeRawCoordinates !== false;
    if (!hasCoords) {
      return { consentMissing: false, stripCoordinates: !storeRawCoordinates, consentStatus };
    }
    if (consentRequired && (consentStatus !== 'GRANTED' || !versionValid)) {
      if (gpsRequired) {
        throw new ForbiddenException({
          code: 'LOCATION_CONSENT_REQUIRED',
          message: !versionValid && consentStatus === 'GRANTED'
            ? 'Updated location privacy disclosure requires re-consent before GPS verification can proceed.'
            : 'Location collection consent must be granted before GPS attendance verification can proceed.',
        });
      }
      return { consentMissing: true, stripCoordinates: true, consentStatus };
    }
    return { consentMissing: false, stripCoordinates: !storeRawCoordinates, consentStatus };
  }

  private async canViewRawCoordinates(
    actorId: string,
    workspaceId: string,
    locationPolicy?: { coordinateViewerRoles?: string[] },
  ): Promise<boolean> {
    const [canManageAtt, canLiveLoc] = await Promise.all([
      this.authz.can(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId }).catch(() => false),
      this.authz.can(actorId, PermissionKey.LOCATION_INTEL_LIVE_VIEW, { workspaceId }).catch(() => false),
    ]);
    if (!canManageAtt && !canLiveLoc) return false;
    const allowedRoles = locationPolicy?.coordinateViewerRoles;
    if (!allowedRoles?.length || !this.prisma.workspaceMembership?.findFirst) return true;
    const membership = await this.prisma.workspaceMembership
      .findFirst({
        where: { workspaceId, userId: actorId, status: 'ACTIVE' },
        select: { memberType: true, role: { select: { key: true, name: true, isSystemRole: true } } },
      })
      .catch(() => null);
    if (!membership?.role) return true;
    const normalizedKey = (membership.role.key || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    const normalizedName = (membership.role.name || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    const normalizedAllowed = allowedRoles.map((r) => String(r).toUpperCase().replace(/[^A-Z0-9]+/g, '_'));
    if (normalizedAllowed.includes(normalizedKey) || normalizedAllowed.includes(normalizedName)) return true;
    if (canLiveLoc && normalizedAllowed.includes('LOCATION_VIEWER')) return true;
    return false;
  }

  private async runWithEmployeeLock<T>(
    workspaceId: string,
    employeeId: string,
    fn: (db: PrismaService, txClient?: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    if (typeof (this.prisma as any).$transaction === 'function') {
      return this.prisma.$transaction(async (rawTx: any) => {
        if (typeof rawTx?.$executeRawUnsafe === 'function') {
          await rawTx.$executeRawUnsafe(
            `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
            `att:${workspaceId}`,
            employeeId,
          );
        }
        const hasModels = Boolean(rawTx && typeof rawTx.attendanceRecord?.findUnique === 'function');
        const db = (hasModels ? rawTx : this.prisma) as PrismaService;
        const txClient = hasModels ? (rawTx as Prisma.TransactionClient) : undefined;
        return fn(db, txClient);
      });
    }
    return fn(this.prisma, undefined);
  }

  private async resolveVisibleScopeSets(actorId: string, workspaceId: string, scope: PermissionScope) {
    const hasEmpHelper = typeof (this.employeesService as any).getVisibleEmployeeIdsForScope === 'function';
    const [visibleEmployeeIds, visibleUserIds] = await Promise.all([
      hasEmpHelper
        ? (this.employeesService as any).getVisibleEmployeeIdsForScope(actorId, workspaceId, scope)
        : Promise.resolve(null),
      this.employeesService.getVisibleUserIdsForScope(actorId, workspaceId, scope),
    ]);
    return { visibleEmployeeIds: visibleEmployeeIds as string[] | null, visibleUserIds };
  }

  private assertEmployeeWithinVisibleScope(
    scopeSets: { visibleEmployeeIds: string[] | null; visibleUserIds: string[] | null },
    employee: { id: string; userId?: string | null },
    message: string,
  ) {
    if (scopeSets.visibleEmployeeIds !== null) {
      if (scopeSets.visibleEmployeeIds.includes(employee.id)) return;
      if (employee.userId && scopeSets.visibleUserIds?.includes(employee.userId)) return;
      throw new ForbiddenException({ code: 'ATTENDANCE_SCOPE_FORBIDDEN', message });
    }
    if (scopeSets.visibleUserIds !== null && (!employee.userId || !scopeSets.visibleUserIds.includes(employee.userId))) {
      throw new ForbiddenException({ code: 'ATTENDANCE_SCOPE_FORBIDDEN', message });
    }
  }

  private async findIdempotentPunchRecord(
    workspaceId: string,
    idempotencyKey?: string,
    db: PrismaService = this.prisma,
    employeeId?: string,
    expected?: {
      eventType?: string;
      workMode?: string;
      clientEventId?: string | null;
      occurredAt?: Date;
      maxOccurredAtSkewMs?: number;
    },
  ) {
    if (!idempotencyKey || !(db as any).attendancePunchEvent?.findUnique) return null;
    const existingEvt = await (db as any).attendancePunchEvent.findUnique({
      where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey } },
    });
    if (!existingEvt) return null;
    if (employeeId && existingEvt.employeeId && existingEvt.employeeId !== employeeId) {
      // Keys are unique per workspace: somebody else's punch is neither returned nor counted as this person's duplicate
      throw new ConflictException({
        code: 'IDEMPOTENCY_KEY_REUSED',
        message: 'This punch identifier was already used by someone else. Record the punch again.',
      });
    }
    if (expected?.eventType && existingEvt.eventType && existingEvt.eventType !== expected.eventType) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_CONFLICT',
        message: `This punch identifier was already used for a ${existingEvt.eventType} operation.`,
      });
    }
    if (
      expected?.clientEventId &&
      existingEvt.clientEventId &&
      existingEvt.clientEventId !== expected.clientEventId
    ) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_CONFLICT',
        message: 'This punch identifier is already bound to a different client event.',
      });
    }
    if (
      expected?.workMode &&
      existingEvt.workMode &&
      existingEvt.workMode.toUpperCase() !== expected.workMode.toUpperCase()
    ) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_CONFLICT',
        message: 'This punch identifier was already used with a different work mode.',
      });
    }
    if (expected?.occurredAt && Number.isFinite(expected.occurredAt.getTime()) && existingEvt.occurredAt) {
      const skew = Math.abs(new Date(existingEvt.occurredAt).getTime() - expected.occurredAt.getTime());
      if (skew > (expected.maxOccurredAtSkewMs ?? 120_000)) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_CONFLICT',
          message: 'This punch identifier was already recorded with a conflicting timestamp.',
        });
      }
    }
    if (existingEvt.attendanceRecordId) {
      const rec = await db.attendanceRecord.findUnique({
        where: { id: existingEvt.attendanceRecordId },
        include: { shift: true, sessions: { orderBy: { startedAt: 'asc' } } },
      });
      if (rec) return { event: existingEvt, record: this.withLiveState(rec) };
    }
    return { event: existingEvt, record: null };
  }

  private async appendPunchEvent(
    data: {
      workspaceId: string;
      employeeId: string;
      userId?: string | null;
      attendanceRecordId?: string | null;
      eventType: string;
      method?: string;
      workMode?: string;
      occurredAt: Date;
      dateKey: string;
      idempotencyKey?: string;
      clientEventId?: string;
      isOffline?: boolean;
      conflictStatus?: string;
      conflictReason?: string | null;
      locationData?: Record<string, unknown> | null;
      locationPurgedAt?: Date | null;
      locationStampId?: string | null;
      geofenceStatus?: string | null;
      distanceMeters?: number | null;
      selfieAssetId?: string | null;
      qrTerminalId?: string | null;
      deviceAdapterId?: string | null;
      externalEventId?: string | null;
      deviceMeta?: Record<string, unknown> | null;
      rawPayload?: Record<string, unknown> | null;
      verificationResults?: unknown[] | null;
      riskLevel?: string | null;
      riskScore?: number | null;
      riskSignals?: unknown[] | null;
      deviceId?: string | null;
      deviceTrustStatus?: string | null;
      networkStatus?: string | null;
      ipHash?: string | null;
      policyVersionId?: string | null;
      captureChallengeId?: string | null;
      createdById?: string | null;
    },
    db: PrismaService = this.prisma,
    strictInTx = false,
  ) {
    if (!(db as any).attendancePunchEvent?.create) return null;
    const write = () =>
      (db as any).attendancePunchEvent.create({
        data: {
          workspaceId: data.workspaceId,
          employeeId: data.employeeId,
          userId: data.userId ?? null,
          attendanceRecordId: data.attendanceRecordId ?? null,
          eventType: data.eventType,
          method: data.method || 'WEB',
          workMode: data.workMode || 'ON_SITE',
          occurredAt: data.occurredAt,
          dateKey: data.dateKey,
          idempotencyKey: data.idempotencyKey || null,
          clientEventId: data.clientEventId || null,
          isOffline: Boolean(data.isOffline),
          conflictStatus: data.conflictStatus || 'NONE',
          conflictReason: data.conflictReason ?? null,
          locationData: (data.locationData as Prisma.InputJsonValue) ?? Prisma.JsonNull,
          locationPurgedAt: data.locationPurgedAt ?? null,
          locationStampId: data.locationStampId ?? null,
          geofenceStatus: data.geofenceStatus ?? null,
          distanceMeters: data.distanceMeters ?? null,
          selfieAssetId: data.selfieAssetId ?? null,
          qrTerminalId: data.qrTerminalId ?? null,
          deviceAdapterId: data.deviceAdapterId ?? null,
          externalEventId: data.externalEventId ?? null,
          deviceMeta: (data.deviceMeta as Prisma.InputJsonValue) ?? Prisma.JsonNull,
          rawPayload: (data.rawPayload as Prisma.InputJsonValue) ?? Prisma.JsonNull,
          ...(data.verificationResults ? { verificationResults: data.verificationResults as Prisma.InputJsonValue } : {}),
          ...(data.riskLevel ? { riskLevel: data.riskLevel } : {}),
          ...(typeof data.riskScore === 'number' ? { riskScore: data.riskScore } : {}),
          ...(data.riskSignals ? { riskSignals: data.riskSignals as Prisma.InputJsonValue } : {}),
          ...(data.deviceId ? { deviceId: data.deviceId } : {}),
          ...(data.deviceTrustStatus ? { deviceTrustStatus: data.deviceTrustStatus } : {}),
          ...(data.networkStatus ? { networkStatus: data.networkStatus } : {}),
          ...(data.ipHash ? { ipHash: data.ipHash } : {}),
          ...(data.policyVersionId ? { policyVersionId: data.policyVersionId } : {}),
          ...(data.captureChallengeId ? { captureChallengeId: data.captureChallengeId } : {}),
          createdById: data.createdById ?? null,
        },
      });
    if (strictInTx) {
      return write();
    }
    try {
      return await write();
    } catch {
      return null;
    }
  }

  private async upsertLocationStampIfCoords(
    txDb: PrismaService,
    params: {
      workspaceId: string;
      userId: string;
      attendanceRecordId: string;
      phase: 'CHECK_IN' | 'CHECK_OUT';
      now: Date;
      capture: Awaited<ReturnType<AttendanceService['evaluateCaptureCoordinates']>>;
    },
  ): Promise<string | null> {
    if (!params.capture.hasCoords || params.capture.privacy.consentMissing) return null;
    if (typeof (txDb as any).locationAttendanceStamp?.upsert !== 'function') return null;
    const strip = params.capture.privacy.stripCoordinates;
    const flags = strip
      ? [params.capture.effectiveFlags, 'COORDINATES_REDACTED'].filter(Boolean).join(',') || null
      : params.capture.effectiveFlags;
    try {
      const stamp = await (txDb as any).locationAttendanceStamp.upsert({
        where: { attendanceRecordId_phase: { attendanceRecordId: params.attendanceRecordId, phase: params.phase } },
        create: {
          workspaceId: params.workspaceId,
          userId: params.userId,
          attendanceRecordId: params.attendanceRecordId,
          phase: params.phase,
          latitude: strip ? null : params.capture.latitude ?? null,
          longitude: strip ? null : params.capture.longitude ?? null,
          accuracyMeters: strip ? null : params.capture.accuracyMeters ?? null,
          coordinatesPurgedAt: strip ? params.now : null,
          recordedAt: params.now,
          placeId: params.capture.matchedLocationId ?? null,
          placeName: params.capture.placeName ?? null,
          insidePlace: params.capture.effectiveInsidePlace,
          distanceMeters: params.capture.distanceMeters ?? null,
          flags,
        },
        update: {
          latitude: strip ? null : params.capture.latitude ?? null,
          longitude: strip ? null : params.capture.longitude ?? null,
          accuracyMeters: strip ? null : params.capture.accuracyMeters ?? null,
          coordinatesPurgedAt: strip ? params.now : null,
          recordedAt: params.now,
          placeId: params.capture.matchedLocationId ?? null,
          placeName: params.capture.placeName ?? null,
          insidePlace: params.capture.effectiveInsidePlace,
          distanceMeters: params.capture.distanceMeters ?? null,
          flags,
        },
        select: { id: true },
      });
      return stamp?.id ?? null;
    } catch {
      return null;
    }
  }

  private async runPunchVerificationAndRisk(params: {
    workspaceId: string;
    emp: any;
    actorId: string;
    policy: EffectiveAttendancePolicy;
    phase: 'CHECK_IN' | 'CHECK_OUT';
    workMode: string;
    method: string;
    occurredAt: Date;
    capture: Awaited<ReturnType<AttendanceService['evaluateCaptureCoordinates']>>;
    qrVerifiedMeta: { terminalId: string; terminalCode?: string } | null;
    selfieMeta: { id: string; duplicateChecksumDetected?: boolean; captureChallengeId?: string | null; livenessStatus?: string; accessibilityFallback?: boolean } | null;
    accessibilityFallback?: boolean;
    shiftRequiredMethods?: Record<string, unknown> | null;
    dto: CheckInDto & { clientRecordedAt?: string; deviceId?: string; platform?: string };
    reqCtx?: RequestVerificationContext;
    isOffline?: boolean;
  }) {
    const { workspaceId, emp, actorId, policy, phase, workMode, method, occurredAt, capture, qrVerifiedMeta, selfieMeta, dto, reqCtx, isOffline } = params;

    const netRes = this.verification
      ? await this.verification.resolveRequestNetwork(workspaceId, policy, workMode, emp.branchId, reqCtx)
      : {
          network: {
            status: 'UNAVAILABLE' as const,
            networkResultStatus: 'UNAVAILABLE' as const,
            clientIp: null,
            matchedCidr: null,
            reason: 'Network verification inactive',
            ignoredUntrustedForwardHeader: false,
          },
          ipHash: null,
        };

    const rawCred = dto.deviceId || reqCtx?.rawDeviceIdHeader || reqCtx?.deviceCookie || null;
    const devRes = this.verification
      ? await this.verification.evaluateOrRegisterDeviceForPunch({
          workspaceId,
          employeeId: emp.id,
          userId: actorId,
          policy,
          rawCredential: rawCred,
          deviceLabel: dto.deviceLabel || null,
          platform: dto.platform || reqCtx?.platform || (method === 'MOBILE' ? 'ANDROID' : 'WEB'),
          userAgent: reqCtx?.userAgent || null,
          appVersion: dto.appVersion || reqCtx?.appVersion || null,
          osVersion: dto.osVersion || reqCtx?.osVersion || null,
          attestationStatus: dto.attestationStatus || reqCtx?.attestationStatus || 'NONE',
          attestationProvider: dto.attestationProvider || reqCtx?.attestationProvider || null,
          ipHash: netRes.ipHash,
        })
      : {
          deviceRecordId: null,
          status: 'NOT_REQUIRED' as const,
          factorStatus: 'UNAVAILABLE' as const,
          label: null,
          platform: null,
          attestationStatus: null,
          isNewRegistration: false,
        };

    const accFallback = Boolean(params.accessibilityFallback || selfieMeta?.accessibilityFallback);
    const verCheck = evaluateVerificationRequirements(policy, {
      phase,
      workMode,
      method,
      hasValidCoords: capture.hasCoords && !capture.privacy.consentMissing,
      accuracyMeters: capture.accuracyMeters,
      geofenceInside: capture.effectiveInsidePlace,
      hasQr: Boolean(qrVerifiedMeta),
      qrStatus: qrVerifiedMeta ? 'PASSED' : undefined,
      qrEvidenceRef: qrVerifiedMeta?.terminalId ?? null,
      hasSelfie: Boolean(selfieMeta || accFallback),
      selfieStatus: accFallback ? 'REVIEW_REQUIRED' : selfieMeta ? 'PASSED' : undefined,
      selfieEvidenceRef: selfieMeta?.id ?? null,
      livenessStatus:
        selfieMeta?.livenessStatus === 'REVIEW_REQUIRED'
          ? 'REVIEW_REQUIRED'
          : selfieMeta?.livenessStatus === 'PASSED'
            ? 'PASSED'
            : undefined,
      networkStatus: netRes.network.networkResultStatus,
      networkReason: netRes.network.reason,
      networkEvidenceRef: netRes.network.matchedCidr,
      deviceTrustStatus: devRes.status,
      deviceFactorStatus: devRes.factorStatus,
      deviceEvidenceRef: devRes.deviceRecordId,
      isOffline,
      matchedLocationId: capture.matchedLocationId,
      shiftRequiredMethods: params.shiftRequiredMethods ?? null,
      nowIso: occurredAt.toISOString(),
    });

    if (!verCheck.ok) {
      return { ok: false as const, verCheck, netRes, devRes };
    }

    const clientRecordedDate = dto.clientRecordedAt ? new Date(dto.clientRecordedAt) : null;
    const extraSignals: any[] = [];
    if (accFallback) {
      extraSignals.push({
        code: 'SELFIE_ACCESSIBILITY_FALLBACK',
        category: 'SELFIE',
        severity: 'LOW',
        weight: 10,
        advisoryOnly: true,
        message: 'Employee submitted accessibility/camera-unavailable fallback requiring authorized review.',
      });
    }
    if (policy.mockLocationPolicy === 'REQUIRE_ADDITIONAL_VERIFICATION' && capture.effectiveFlags?.includes('MOCKED') && !qrVerifiedMeta && !selfieMeta) {
      extraSignals.push({
        code: 'MOCK_REQUIRES_SECONDARY_FACTOR',
        category: 'LOCATION',
        severity: 'HIGH',
        weight: 30,
        advisoryOnly: true,
        message: 'Mocked GPS indicator requires secondary verification factor.',
      });
    }

    const risk = this.verification
      ? await this.verification.assessPunchRisk({
          workspaceId,
          employeeId: emp.id,
          policy,
          occurredAt,
          latitude: capture.latitude ?? null,
          longitude: capture.longitude ?? null,
          accuracyMeters: capture.accuracyMeters ?? null,
          clientRecordedAt: clientRecordedDate,
          isMocked: Boolean(dto.isMocked),
          insidePlace: capture.effectiveInsidePlace,
          geofenceEvaluated: capture.hasCoords && !capture.privacy.consentMissing,
          deviceTrustStatus: devRes.status,
          networkStatus: netRes.network.status,
          ignoredUntrustedProxyHeader: netRes.network.ignoredUntrustedForwardHeader,
          selfieReused: Boolean(selfieMeta?.duplicateChecksumDetected),
          isOffline,
          extraSignals,
        })
      : {
          riskScore: 0,
          riskLevel: 'LOW' as const,
          signals: [],
          triggeredActions: ['PERMIT_AND_LOG' as const],
          confidenceLimitations: [],
          recommendedQueueCategory: null,
          neverAutoDeductOrDiscipline: true as const,
          evaluatedAt: occurredAt.toISOString(),
        };

    if (!isOffline && risk.triggeredActions.includes('BLOCK_BY_POLICY')) {
      throw new ForbiddenException({
        code: 'VERIFICATION_RISK_BLOCKED',
        message: 'Attendance punch blocked by high-risk verification policy rules. Contact your manager or HR.',
        riskLevel: risk.riskLevel,
        riskScore: risk.riskScore,
        riskSignals: risk.signals.map((s) => ({ code: s.code, message: s.message })),
      });
    }

    const needsReviewFromRisk =
      risk.triggeredActions.includes('FLAG_FOR_REVIEW') ||
      (capture.effectiveFlags?.includes('MOCKED') && policy.mockLocationPolicy === 'FLAG_REVIEW') ||
      (netRes.network.status === 'FAILED' && policy.networkFailurePolicy === 'FLAG_REVIEW');

    const reviewRequired =
      accFallback ||
      verCheck.summaryStatus === 'REVIEW_REQUIRED' ||
      needsReviewFromRisk ||
      (isOffline &&
        (capture.effectiveInsidePlace !== true ||
          netRes.network.status === 'FAILED' ||
          netRes.network.status === 'UNAVAILABLE'));

    let verificationStatus: string = 'NONE';
    if (reviewRequired) {
      verificationStatus = 'REVIEW_REQUIRED';
    } else if (isOffline) {
      verificationStatus = qrVerifiedMeta || selfieMeta ? 'PENDING' : 'REVIEW_REQUIRED';
    } else if (
      capture.effectiveFlags?.includes('MOCKED') ||
      capture.effectiveInsidePlace === false ||
      netRes.network.status === 'FAILED' ||
      risk.triggeredActions.includes('WARN_EMPLOYEE')
    ) {
      verificationStatus = 'FLAGGED';
    } else if (
      qrVerifiedMeta ||
      selfieMeta ||
      capture.effectiveInsidePlace === true ||
      netRes.network.status === 'PASSED' ||
      devRes.status === 'TRUSTED'
    ) {
      verificationStatus = 'VERIFIED';
    }

    const queueCategory = accFallback
      ? 'SELFIE_FALLBACK'
      : isOffline && reviewRequired
        ? 'PENDING_OFFLINE'
        : risk.recommendedQueueCategory ||
          (needsReviewFromRisk ? (netRes.network.status === 'FAILED' ? 'FAILED_VERIFICATION' : 'SUSPICIOUS') : null);

    return {
      ok: true as const,
      verCheck,
      netRes,
      devRes,
      risk,
      verificationStatus,
      queueCategory,
    };
  }

  private normalizeDateUtc(input?: string | Date): Date {
    const d = input ? new Date(input) : new Date();
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  }

  private async getWorkspaceTodayDateUtc(workspaceId: string): Promise<{ dateUtc: Date; dateKey: string; timezone: string }> {
    let tz = 'UTC';
    try {
      const ws = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { timezone: true },
      });
      tz = ws?.timezone || 'UTC';
    } catch {
      tz = this.devStore?.workspaces.get(workspaceId)?.timezone || 'UTC';
    }
    const resolvedTz = resolveTimeZone(tz);
    const boundaries = resolveWorkspaceTimeBoundaries(resolvedTz);
    const [y, m, d] = boundaries.todayKey.split('-').map((n) => parseInt(n, 10));
    return {
      dateUtc: new Date(Date.UTC(y, m - 1, d)),
      dateKey: boundaries.todayKey,
      timezone: resolvedTz,
    };
  }

  private async resolveTargetEmployee(workspaceId: string, opts: { userId?: string; employeeId?: string }) {
    if (opts.employeeId) {
      const emp = await this.prisma.employee.findFirst({
        where: { id: opts.employeeId, workspaceId, deletedAt: null },
      });
      if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });
      return emp;
    }
    if (opts.userId) {
      return this.ensureEmployeeRecord(workspaceId, opts.userId);
    }
    throw new BadRequestException({ code: 'TARGET_REQUIRED', message: 'Either employeeId or userId is required.' });
  }

  private assertActiveEmployeeProfile(emp: any) {
    const statusUpper = String(emp?.status || 'ACTIVE').toUpperCase();
    if (
      !emp ||
      emp.deletedAt ||
      emp.archivedAt ||
      ['SUSPENDED', 'TERMINATED', 'RESIGNED', 'DEACTIVATED', 'INACTIVE', 'EXITED'].includes(statusUpper)
    ) {
      throw new ForbiddenException({
        code: 'EMPLOYEE_INACTIVE',
        message: 'Employee profile is inactive or suspended and cannot record attendance.',
      });
    }
  }

  async ensureEmployeeRecord(workspaceId: string, userId: string) {
    const hasMembershipRepo = typeof (this.prisma as any).workspaceMembership?.findUnique === 'function';
    const membership = hasMembershipRepo
      ? await this.prisma.workspaceMembership.findUnique({
          where: { workspaceId_userId: { workspaceId, userId } },
        })
      : null;

    if (membership && membership.status !== 'ACTIVE') {
      throw new ForbiddenException({
        code: 'MEMBERSHIP_INACTIVE',
        message: 'Your workspace membership is suspended or inactive.',
      });
    }

    let emp = await this.prisma.employee.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
    });
    if (emp) {
      this.assertActiveEmployeeProfile(emp);
      return emp;
    }

    if (hasMembershipRepo && !membership) {
      const ws =
        typeof (this.prisma as any).workspace?.findUnique === 'function'
          ? await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true, status: true } })
          : null;
      if (!ws || ws.ownerId !== userId || ['SUSPENDED', 'DELETED', 'ARCHIVED'].includes(String(ws.status || '').toUpperCase())) {
        throw new ForbiddenException({
          code: 'MEMBERSHIP_INACTIVE',
          message: 'Active workspace membership is required to record attendance.',
        });
      }
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { displayName: true, email: true, phoneNumber: true, avatarUrl: true },
    });
    const code = await this.employeesService.generateUniqueEmployeeCode(workspaceId);
    emp = await this.prisma.employee.create({
      data: {
        workspaceId,
        userId,
        membershipId: membership?.id,
        departmentId: membership?.departmentId ?? null,
        designation: membership?.designation ?? null,
        reportingManagerId: membership?.reportingManagerId ?? null,
        employmentType: membership?.employmentType || 'FULL_TIME',
        employeeCode: code,
        fullName: user?.displayName || 'Workspace Member',
        email: user?.email,
        phoneNumber: user?.phoneNumber,
        avatarUrl: user?.avatarUrl,
        status: 'ACTIVE',
      },
    });
    return emp;
  }

  async listAttendance(
    actorId: string,
    workspaceId: string,
    query?: {
      from?: string;
      to?: string;
      userId?: string;
      employeeId?: string;
      departmentId?: string;
      status?: string;
      discrepancyStatus?: string;
      limit?: number;
    },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_VIEW, {
      workspaceId,
    });
    try {
      const scopeSets = await this.resolveVisibleScopeSets(actorId, workspaceId, scope);
      if (scopeSets.visibleEmployeeIds && scopeSets.visibleEmployeeIds.length === 0) {
        return [];
      }

      const where: any = { workspaceId };
      if (scopeSets.visibleEmployeeIds !== null) {
        if (query?.userId) {
          const targetEmp = await this.prisma.employee.findFirst({
            where: { workspaceId, userId: query.userId, deletedAt: null },
            select: { id: true, userId: true },
          });
          if (!targetEmp) throw new ForbiddenException('You cannot view attendance outside your authorized scope.');
          this.assertEmployeeWithinVisibleScope(scopeSets, targetEmp, 'You cannot view attendance outside your authorized scope.');
          where.employeeId = targetEmp.id;
        } else if (query?.employeeId) {
          const targetEmp = await this.prisma.employee.findFirst({
            where: { id: query.employeeId, workspaceId, deletedAt: null },
            select: { id: true, userId: true },
          });
          if (!targetEmp) return [];
          this.assertEmployeeWithinVisibleScope(scopeSets, targetEmp, 'You cannot view attendance outside your authorized scope.');
          where.employeeId = query.employeeId;
        } else {
          where.employeeId = { in: scopeSets.visibleEmployeeIds };
        }
      } else {
        if (query?.employeeId) where.employeeId = query.employeeId;
        else if (query?.userId) where.userId = query.userId;
      }

      if (query?.status && query.status !== 'ALL') where.status = query.status;
      if (query?.discrepancyStatus && query.discrepancyStatus !== 'ALL') {
        where.discrepancyStatus = query.discrepancyStatus;
      }
      if (query?.departmentId) {
        where.employee = { departmentId: query.departmentId };
      }

      if (query?.from || query?.to) {
        where.date = {};
        if (query.from) where.date.gte = this.normalizeDateUtc(query.from);
        if (query.to) where.date.lte = this.normalizeDateUtc(query.to);
      }

      const records = await this.prisma.attendanceRecord.findMany({
        where,
        include: {
          user: { select: { id: true, displayName: true, email: true, avatarUrl: true } },
          employee: {
            select: {
              id: true,
              employeeCode: true,
              fullName: true,
              designation: true,
              workMode: true,
              department: { select: { id: true, name: true } },
              branch: { select: { id: true, name: true } },
            },
          },
          shift: {
            select: { id: true, code: true, name: true, shiftType: true, startTime: true, endTime: true, isOvernight: true },
          },
          sessions: { orderBy: { startedAt: 'asc' } },
        },
        orderBy: [{ date: 'desc' }, { checkInAt: 'desc' }],
        take: Math.min(5000, Math.max(1, Number(query?.limit) || (query?.from || query?.to ? 5000 : 1000))),
      });

      const recIds = records.map((r) => r.id);
      const [settings, stamps] = await Promise.all([
        this.reconciliation.getAttendanceSettings(workspaceId).catch(() => null),
        recIds.length
          ? this.prisma.locationAttendanceStamp.findMany({
            where: { workspaceId, attendanceRecordId: { in: recIds } },
            orderBy: { recordedAt: 'asc' },
          })
          : Promise.resolve([]),
      ]);
      const allowRawCoords = await this.canViewRawCoordinates(actorId, workspaceId, settings?.locationPolicy);
      const evidenceFor = await resolveEvidenceEmployeeIds(this.authz, this.employeesService, actorId, workspaceId);
      const stampMap = new Map<string, any[]>();
      for (const s of stamps) {
        const sanitized = allowRawCoords
          ? s
          : {
            ...s,
            latitude: null,
            longitude: null,
            accuracyMeters: null,
            coordinatesMasked: s.latitude != null || s.longitude != null,
          };
        if (!stampMap.has(s.attendanceRecordId)) stampMap.set(s.attendanceRecordId, []);
        stampMap.get(s.attendanceRecordId)!.push(sanitized);
      }

      return records.map((r) => {
        const mayReadEvidence = r.userId === actorId || evidenceFor === null || evidenceFor.includes(r.employeeId);
        const redactedRecord = mayReadEvidence
          ? { ...r, hasSelfie: Boolean(r.selfieAssetId) }
          : {
              ...r,
              selfieAssetId: null,
              hasSelfie: Boolean(r.selfieAssetId),
              rawEvidence: null,
              riskFlags: null,
              riskScore: null,
              riskLevel: null,
              deviceTrustStatus: null,
              networkStatus: null,
              verificationSummary: null,
              sessions: r.sessions.map((session) => ({
                ...session,
                selfieAssetId: null,
                deviceId: null,
                deviceTrustStatus: null,
                networkStatus: null,
                verificationResults: null,
                locationStampId: null,
              })),
            };
        return this.withLiveState({
          ...redactedRecord,
          locationStamps: stampMap.get(r.id) || [],
        });
      });
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err) && this.devStore.workspaces.has(workspaceId)) {
        const list = Array.from(this.devStore.attendanceRecords.values()).filter((a: any) => a.workspaceId === workspaceId);
        return list.map((a: any) =>
          this.withLiveState({
            ...a,
            user: null,
            employee: null,
            shift: null,
            sessions: [],
            locationStamps: [],
          }),
        );
      }
      throw err;
    }
  }

  private missingPunchError(unresolved: Array<{ recordId: string; dateKey: string; missing: 'CHECK_IN' | 'CHECK_OUT' }>) {
    const first = unresolved[0];
    return new ConflictException({
      code: 'MISSING_PUNCH_UNRESOLVED',
      message: `Your ${first.missing === 'CHECK_OUT' ? 'check-out' : 'check-in'} for ${first.dateKey} is missing. Submit the correct time before checking in again.`,
      currentState: 'MISSING_PUNCH',
      unresolved,
      resolution: 'SUBMIT_CORRECTION',
    });
  }

  /** Days of this person that still miss a punch, oldest first. Nothing is filled in here. */
  private async loadUnresolvedPunches(db: PrismaService, workspaceId: string, employeeId: string, now: Date, beforeDateKey?: string) {
    if (typeof (db as any).attendanceRecord?.findMany !== 'function') return [];
    const since = new Date(now.getTime() - UNRESOLVED_PUNCH_LOOKBACK_DAYS * 86_400_000);
    const rows = await db.attendanceRecord.findMany({
      where: {
        workspaceId,
        employeeId,
        payrollLockedAt: null,
        periodLockedAt: null,
        date: { gte: since, ...(beforeDateKey ? { lt: this.normalizeDateUtc(beforeDateKey) } : {}) },
        OR: [
          { checkInAt: { not: null }, checkOutAt: null },
          { checkInAt: null, checkOutAt: { not: null } },
          { discrepancyCode: 'MISSING_PUNCH', discrepancyStatus: 'OPEN' },
        ],
      },
      include: { sessions: { orderBy: { startedAt: 'asc' } } },
      orderBy: { date: 'asc' },
      take: 31,
    });
    return (rows || []).map((row) => ({
      record: row,
      dateKey: row.date.toISOString().slice(0, 10),
      liveState: this.withLiveState(row).liveState,
      missing: (row.checkInAt ? 'CHECK_OUT' : 'CHECK_IN') as 'CHECK_IN' | 'CHECK_OUT',
    }));
  }

  /**
   * An earlier shift that is still running always blocks a second check-in. An earlier day with a missing punch blocks
   * it as far as the workspace's `unresolvedPunchPolicy` says.
   */
  private async assertNoBlockingEarlierPunch(
    db: PrismaService,
    workspaceId: string,
    employeeId: string,
    dateKey: string,
    now: Date,
    wsSettings: any,
    txClient?: Prisma.TransactionClient,
  ) {
    const earlier = await this.loadUnresolvedPunches(db, workspaceId, employeeId, now, dateKey);
    const overdue: typeof earlier = [];
    for (const item of earlier) {
      if (['WORKING', 'ON_BREAK', 'PENDING_VERIFICATION'].includes(item.liveState) && item.missing === 'CHECK_OUT') {
        // Not flagged yet. The shift rules say whether it is a running shift or a forgotten check-out.
        const recalculated = await this.reconciliation.recalculateEmployeeDay(workspaceId, employeeId, item.dateKey, { now, prismaTx: txClient });
        if (recalculated?.record?.discrepancyCode !== 'MISSING_PUNCH') {
          throw new BadRequestException({
            code: 'ALREADY_CHECKED_IN',
            message: `You are still checked in from ${item.dateKey}. Check out first.`,
            currentState: item.liveState === 'ON_BREAK' ? 'ON_BREAK' : 'WORKING',
            openDateKey: item.dateKey,
          });
        }
        overdue.push(item);
      } else if (item.liveState === 'MISSING_PUNCH' || item.missing === 'CHECK_IN') {
        overdue.push(item);
      }
    }
    const policy = normalizeUnresolvedPunchPolicy(wsSettings?.unresolvedPunchPolicy);
    if (policy === 'BLOCK_SAME_DAY' || overdue.length === 0) return;

    let blocking = overdue;
    if (policy === 'BLOCK_UNTIL_SUBMITTED') {
      const open = await this.findPendingPunchFixes(db, workspaceId, employeeId, overdue.map((o) => o.record.date));
      blocking = overdue.filter((o) => !open.has(o.dateKey));
    }
    if (blocking.length > 0) {
      throw this.missingPunchError(blocking.map((b) => ({ recordId: b.record.id, dateKey: b.dateKey, missing: b.missing })));
    }
  }

  private async findPendingPunchFixes(db: PrismaService, workspaceId: string, employeeId: string, dates: Date[]) {
    const rows = dates.length
      ? await db.hrmsWorkforceRequest.findMany({
          where: {
            workspaceId,
            employeeId,
            requestType: { in: [...MISSING_PUNCH_REQUEST_TYPES] },
            status: { in: ['PENDING', 'IN_REVIEW'] },
            targetDate: { in: dates },
          },
          select: { id: true, targetDate: true, status: true, requestType: true },
        })
      : [];
    return new Map(rows.map((r) => [r.targetDate!.toISOString().slice(0, 10), r]));
  }

  /** What the signed-in person still has to settle, and whether it stops them from checking in. */
  async getMyUnresolvedPunches(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const [settings, emp] = await Promise.all([
      this.reconciliation.getAttendanceSettings(workspaceId),
      this.employeesService.resolveEmployeeForActor(workspaceId, actorId).catch(() => null),
    ]);
    const policy = normalizeUnresolvedPunchPolicy((settings as any).unresolvedPunchPolicy);
    if (!emp) return { timezone: settings.timezone, policy, blocksCheckIn: false, items: [] };

    const now = new Date();
    const found = (await this.loadUnresolvedPunches(this.prisma, workspaceId, emp.id, now)).filter(
      (x) => x.liveState === 'MISSING_PUNCH' || x.missing === 'CHECK_IN',
    );
    const fixes = await this.findPendingPunchFixes(this.prisma, workspaceId, emp.id, found.map((f) => f.record.date));
    const today = await this.getWorkspaceTodayDateUtc(workspaceId);
    const items = found.map((f) => {
      const fix = fixes.get(f.dateKey);
      const sameDay = f.dateKey === today.dateKey;
      return {
        recordId: f.record.id,
        dateKey: f.dateKey,
        missing: f.missing,
        checkInAt: f.record.checkInAt,
        checkOutAt: f.record.checkOutAt,
        workMode: f.record.workMode,
        pendingRequestId: fix?.id ?? null,
        pendingRequestStatus: fix?.status ?? null,
        blocksCheckIn: sameDay || policy === 'BLOCK_UNTIL_RESOLVED' || (policy === 'BLOCK_UNTIL_SUBMITTED' && !fix),
      };
    });
    return { timezone: settings.timezone, policy, blocksCheckIn: items.some((i) => i.blocksCheckIn), items };
  }

  async checkIn(actorId: string, workspaceId: string, dto: CheckInDto = {}, reqCtx?: RequestVerificationContext) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const emp = await this.ensureEmployeeRecord(workspaceId, actorId);

    const rawModeInput = (dto.workMode || (dto.isWfh ? 'REMOTE' : undefined) || emp.workMode || 'ON_SITE').toUpperCase();
    const requestedMode = rawModeInput === 'WFH' ? 'REMOTE' : rawModeInput;
    if (!(VALID_WORK_MODES as readonly string[]).includes(requestedMode)) {
      throw new BadRequestException({
        code: 'INVALID_WORK_MODE',
        message: `Unsupported workMode "${requestedMode}".`,
        workMode: requestedMode,
      });
    }

    const explicitModeForIdem = dto.workMode
      ? requestedMode
      : dto.isWfh
        ? 'REMOTE'
        : undefined;
    const idemHit = await this.findIdempotentPunchRecord(workspaceId, dto.idempotencyKey, undefined, emp.id, {
      eventType: 'CHECK_IN',
      workMode: explicitModeForIdem,
      clientEventId: dto.clientEventId,
    });
    if (idemHit?.record) {
      return idemHit.record;
    }

    let qrVerifiedMeta: { terminalId: string; branchId: string | null; terminalName: string; terminalCode: string; locationId: string | null; nonce: string; exp: number } | null = null;
    if (dto.qrToken && this.channels) {
      if (typeof (this.channels as any).verifyQrTokenMetadata === 'function') {
        qrVerifiedMeta = await (this.channels as any).verifyQrTokenMetadata(workspaceId, dto.qrToken, {
          employeeBranchId: emp.branchId ?? null,
          expectedAction: 'CHECK_IN',
          latitude: dto.latitude,
          longitude: dto.longitude,
          accuracyMeters: dto.accuracyMeters,
        });
      } else {
        const consumed = await this.channels.verifyAndConsumeQrToken(workspaceId, emp.id, dto.qrToken, 'CHECK_IN');
        qrVerifiedMeta = { ...consumed, exp: Math.floor(Date.now() / 1000) + 60 };
      }
    }

    const txOutcome = await this.runWithEmployeeLock(workspaceId, emp.id, async (txDb, txClient) => {
      // Sample authoritative server clock inside the employee lock so serialized transactions remain strictly monotonic
      const now = new Date();
      const innerIdem = await this.findIdempotentPunchRecord(workspaceId, dto.idempotencyKey, txDb, emp.id, {
        eventType: 'CHECK_IN',
        workMode: explicitModeForIdem,
        clientEventId: dto.clientEventId,
      });
      if (innerIdem?.record) {
        return { replayed: true as const, record: innerIdem.record };
      }

      const { dateKey, dateUtc, shift } = await this.reconciliation.resolveOperationalDateKeyForEmployee(
        workspaceId,
        emp,
        now,
        'CHECK_IN',
        txClient,
      );
      const policy = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, dateUtc, undefined, txClient);

      if (policy.allowedWorkModes?.length && !policy.allowedWorkModes.includes(requestedMode)) {
        throw new ForbiddenException({
          code: 'WORK_MODE_DISABLED',
          message: `Work mode ${requestedMode} is disabled by your workspace attendance policy.`,
          workMode: requestedMode,
        });
      }
      if (requestedMode === 'REMOTE' && !policy.allowRemoteCheckIn) {
        throw new ForbiddenException({
          code: 'REMOTE_CHECKIN_DISABLED',
          message: 'Remote check-in is disabled by your effective workspace attendance policy.',
          workMode: requestedMode,
        });
      }
      if ((dto.isWfh || rawModeInput === 'WFH') && !policy.allowWfh) {
        throw new ForbiddenException({
          code: 'WFH_CHECKIN_DISABLED',
          message: 'Work from home check-in is disabled by your effective workspace attendance policy.',
          workMode: requestedMode,
        });
      }
      if (!dto.qrToken && policy.qrVerificationMode === 'REQUIRED_ON_SITE' && requestedMode === 'ON_SITE') {
        throw new ForbiddenException({
          code: 'QR_VERIFICATION_REQUIRED',
          message: 'On-site check-in requires scanning a valid office QR code.',
          workMode: requestedMode,
        });
      }

      const useAccessibilityFallback = Boolean(dto.accessibilityFallback && policy.selfieAllowAccessibilityFallback !== false);
      let selfieMeta: { id: string; duplicateChecksumDetected?: boolean; captureChallengeId?: string | null; livenessStatus?: string; accessibilityFallback?: boolean } | null = null;
      if (dto.selfieAssetId && this.channels) {
        selfieMeta = await (this.channels as any).verifySelfieOwnership(workspaceId, actorId, dto.selfieAssetId, {
          idempotencyKey: dto.idempotencyKey,
          requireUnused: true,
          requireChallenge: Boolean(policy.selfieChallengeRequired),
        });
      } else if (
        !useAccessibilityFallback &&
        (policy.selfieVerificationMode === 'REQUIRED_ALL' ||
          (policy.selfieVerificationMode === 'REQUIRED_ON_SITE' && requestedMode === 'ON_SITE'))
      ) {
        throw new ForbiddenException({
          code: 'SELFIE_VERIFICATION_REQUIRED',
          message: 'Your attendance policy requires selfie verification before checking in.',
          workMode: requestedMode,
        });
      }

      const hasLatInput = dto.latitude !== undefined && dto.latitude !== null;
      const hasLngInput = dto.longitude !== undefined && dto.longitude !== null;
      const clientChannel = this.resolveClientChannel(reqCtx);
      const method = (
        dto.method ||
        (qrVerifiedMeta ? 'QR' : dto.selfieAssetId ? 'SELFIE' : hasLatInput && hasLngInput ? 'GPS' : clientChannel || 'WEB')
      ).toUpperCase();
      const wsSettings = await this.assertMethodAllowed(workspaceId, method, {
        hasCoords: hasLatInput || hasLngInput,
        hasQr: Boolean(dto.qrToken || qrVerifiedMeta),
        hasSelfie: Boolean(dto.selfieAssetId || useAccessibilityFallback),
        clientChannel,
      });

      const capture = await this.evaluateCaptureCoordinates({
        workspaceId,
        actorId,
        workMode: requestedMode,
        policy,
        wsSettings,
        method,
        hasQr: Boolean(qrVerifiedMeta),
        hasSelfie: Boolean(dto.selfieAssetId || useAccessibilityFallback),
        phase: 'CHECK_IN',
        latitude: dto.latitude,
        longitude: dto.longitude,
        accuracyMeters: dto.accuracyMeters,
        clientRecordedAt: dto.clientRecordedAt,
        isMocked: dto.isMocked,
        employeeId: emp.id,
        departmentId: emp.departmentId ?? null,
        occurredAt: now,
      });

      const orch = await this.runPunchVerificationAndRisk({
        workspaceId,
        emp,
        actorId,
        policy,
        phase: 'CHECK_IN',
        workMode: requestedMode,
        method,
        occurredAt: now,
        capture,
        qrVerifiedMeta,
        selfieMeta,
        accessibilityFallback: useAccessibilityFallback,
        shiftRequiredMethods: shift.requiredMethods ?? null,
        dto,
        reqCtx,
        isOffline: false,
      });
      if (!orch.ok) {
        throw new ForbiddenException({
          code: orch.verCheck.code,
          message: orch.verCheck.message,
          workMode: requestedMode,
          missingFactors: orch.verCheck.missingFactors,
          verificationResults: orch.verCheck.results,
        });
      }
      if (orch.verCheck.flags.length) {
        capture.effectiveFlags = [capture.effectiveFlags, ...orch.verCheck.flags].filter(Boolean).join(',');
      }

      const verificationStatus = orch.verificationStatus;
      const { netRes, devRes, risk, queueCategory } = orch;

      const existing = await txDb.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dateUtc } },
        include: { shift: true, sessions: { orderBy: { startedAt: 'asc' } } },
      });
      const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, dateKey, txClient, {
        employeeId: emp.id,
      });

      if (existing?.payrollLockedAt || (existing as any)?.periodLockedAt || lockedPeriod) {
        throw new ConflictException({
          code: existing?.payrollLockedAt ? 'PAYROLL_PERIOD_LOCKED' : 'ATTENDANCE_PERIOD_LOCKED',
          message: 'Attendance for this date is locked by a closed attendance/payroll period. Submit a regularization request or reopen the period.',
        });
      }

      const existingSessions = existing?.sessions || [];
      const openSession = existingSessions.find((s: any) => !s.endedAt);
      const isCurrentlyOpen = Boolean(openSession) || Boolean(existing?.checkInAt && !existing?.checkOutAt);
      if (isCurrentlyOpen && this.withLiveState(existing as any).liveState === 'MISSING_PUNCH') {
        throw this.missingPunchError([{ recordId: existing!.id, dateKey, missing: 'CHECK_OUT' }]);
      }
      if (isCurrentlyOpen) {
        throw new BadRequestException({
          code: 'ALREADY_CHECKED_IN',
          message:
            openSession?.sessionType === 'BREAK'
              ? 'You are currently on an active break session; end your break or check out first.'
              : 'You have already checked in for the current shift.',
          currentState: openSession?.sessionType === 'BREAK' ? 'ON_BREAK' : 'WORKING',
          openSessionType: openSession?.sessionType ?? 'WORK',
        });
      }

      await this.assertNoBlockingEarlierPunch(txDb, workspaceId, emp.id, dateKey, now, wsSettings, txClient);

      const hadCompletedSessionToday =
        existingSessions.some((s: any) => s.sessionType !== 'BREAK' && Boolean(s.endedAt)) ||
        Boolean(existing?.checkOutAt);
      if (hadCompletedSessionToday && policy.allowMultipleSessionsPerDay === false) {
        throw new ConflictException({
          code: 'MULTIPLE_SESSIONS_DISABLED',
          message: 'Multiple check-in/check-out sessions per day are disabled by workspace attendance policy.',
          currentState: 'CHECKED_OUT',
        });
      }

      if (qrVerifiedMeta && this.channels) {
        if (typeof (this.channels as any).consumeQrNonce === 'function') {
          await (this.channels as any).consumeQrNonce(workspaceId, emp.id, qrVerifiedMeta, 'CHECK_IN', txClient);
        }
      }

      let validatedLocName: string | null = capture.placeName || null;
      const requestedLocId = dto.locationId || capture.matchedLocationId || null;
      if (dto.locationId) {
        const locRow = await txDb.workspaceLocation.findFirst({
          where: { id: dto.locationId, workspaceId, archivedAt: null },
          select: { id: true, name: true },
        });
        if (!locRow) {
          throw new BadRequestException({ code: 'LOCATION_NOT_FOUND', message: 'Selected work location not found in this workspace.' });
        }
        validatedLocName = locRow.name;
      }
      if (dto.fieldVisitId) {
        const visitRow = await txDb.fieldClientVisit.findFirst({
          where: { id: dto.fieldVisitId, workspaceId },
          select: { id: true },
        });
        if (!visitRow) {
          throw new BadRequestException({ code: 'FIELD_VISIT_NOT_FOUND', message: 'Referenced client visit does not belong to this workspace.' });
        }
      }

      let baseRecord: any = existing;
      if (!existing) {
        baseRecord = await txDb.attendanceRecord.create({
          data: {
            workspaceId,
            employeeId: emp.id,
            userId: actorId,
            date: dateUtc,
            status: requestedMode === 'REMOTE' ? 'REMOTE' : 'PRESENT',
            workMode: requestedMode,
            checkInAt: now,
            rawCheckInAt: now,
            rawSource: 'TRACKER',
            source: 'TRACKER',
            shiftId: shift.id,
            shiftVersion: shift.shiftVersion ?? null,
            selfieAssetId: dto.selfieAssetId || null,
            qrVerified: Boolean(qrVerifiedMeta),
            verificationStatus,
            riskLevel: risk.riskLevel,
            riskScore: risk.riskScore,
            riskFlags: risk.signals.map((s) => s.code) as any,
            deviceTrustStatus: devRes.status,
            networkStatus: netRes.network.networkResultStatus,
            activeLocationId: requestedLocId,
            activeLocationName: validatedLocName,
            verificationSummary: {
              phase: 'CHECK_IN',
              results: orch.verCheck.results,
              riskScore: risk.riskScore,
              riskLevel: risk.riskLevel,
              limitations: risk.confidenceLimitations,
            } as any,
            idempotencyKey: dto.idempotencyKey || null,
            notes: dto.notes,
          },
        });
      } else {
        const escalateVer =
          verificationStatus === 'REVIEW_REQUIRED' ||
          existing.verificationStatus === 'NONE' ||
          verificationStatus === 'FLAGGED';
        baseRecord = await txDb.attendanceRecord.update({
          where: { id: existing.id },
          data: {
            checkInAt: existing.checkInAt || now,
            checkOutAt: null,
            rawCheckInAt: existing.rawCheckInAt || now,
            rawSource: existing.rawSource || 'TRACKER',
            workMode: requestedMode,
            selfieAssetId: dto.selfieAssetId || existing.selfieAssetId,
            qrVerified: existing.qrVerified || Boolean(qrVerifiedMeta),
            verificationStatus: escalateVer ? verificationStatus : existing.verificationStatus,
            riskLevel: risk.riskScore >= Number(existing.riskScore || 0) ? risk.riskLevel : existing.riskLevel,
            riskScore: Math.max(risk.riskScore, Number(existing.riskScore || 0)),
            riskFlags: risk.signals.map((s) => s.code) as any,
            deviceTrustStatus: devRes.status,
            networkStatus: netRes.network.networkResultStatus,
            ...(requestedLocId ? { activeLocationId: requestedLocId, activeLocationName: validatedLocName } : {}),
            verificationSummary: {
              phase: 'CHECK_IN',
              results: orch.verCheck.results,
              riskScore: risk.riskScore,
              riskLevel: risk.riskLevel,
              limitations: risk.confidenceLimitations,
            } as any,
            notes: dto.notes ? [existing.notes, dto.notes].filter(Boolean).join(' | ') : existing.notes,
          },
        });
      }

      const locationStampId = await this.upsertLocationStampIfCoords(txDb, {
        workspaceId,
        userId: emp.userId || actorId,
        attendanceRecordId: baseRecord.id,
        phase: 'CHECK_IN',
        now,
        capture,
      });

      const createdSession = await txDb.attendanceSession.create({
        data: {
          workspaceId,
          attendanceRecordId: baseRecord.id,
          employeeId: emp.id,
          userId: actorId,
          sessionType: requestedMode === 'REMOTE' ? 'REMOTE' : requestedMode === 'FIELD' ? 'FIELD' : 'WORK',
          startedAt: now,
          workMode: requestedMode,
          locationId: requestedLocId,
          fieldVisitId: dto.fieldVisitId || null,
          source: 'TRACKER',
          method,
          selfieAssetId: dto.selfieAssetId || null,
          qrTerminalId: qrVerifiedMeta?.terminalId || null,
          clientEventId: dto.clientEventId || null,
          idempotencyKey: dto.idempotencyKey || null,
          locationStampId,
          geofenceStatus:
            capture.effectiveInsidePlace === true
              ? 'INSIDE'
              : capture.effectiveInsidePlace === false
                ? 'OUTSIDE'
                : 'UNVERIFIED',
          distanceMeters: capture.distanceMeters,
          locationFlags: capture.effectiveFlags,
          verificationResults: orch.verCheck.results as any,
          deviceId: devRes.deviceRecordId,
          deviceTrustStatus: devRes.status,
          networkStatus: netRes.network.networkResultStatus,
          notes: dto.notes || null,
        },
      });
      if (dto.fieldVisitId) {
        await txDb.fieldClientVisit
          .updateMany({
            where: { id: dto.fieldVisitId, workspaceId },
            data: { attendanceRecordId: baseRecord.id, attendanceSessionId: createdSession.id },
          })
          .catch(() => null);
      }

      const punchEvt = await this.appendPunchEvent(
        {
          workspaceId,
          employeeId: emp.id,
          userId: actorId,
          attendanceRecordId: baseRecord.id,
          eventType: 'CHECK_IN',
          method,
          workMode: requestedMode,
          occurredAt: now,
          dateKey,
          idempotencyKey: dto.idempotencyKey,
          clientEventId: dto.clientEventId,
          locationData:
            capture.hasCoords && !capture.privacy.stripCoordinates
              ? {
                latitude: capture.latitude,
                longitude: capture.longitude,
                accuracyMeters: capture.accuracyMeters ?? null,
              }
              : null,
          locationPurgedAt: capture.hasCoords && capture.privacy.stripCoordinates ? now : null,
          locationStampId,
          geofenceStatus:
            capture.effectiveInsidePlace === true
              ? 'INSIDE'
              : capture.effectiveInsidePlace === false
                ? 'OUTSIDE'
                : 'UNVERIFIED',
          distanceMeters: capture.distanceMeters,
          selfieAssetId: dto.selfieAssetId || null,
          qrTerminalId: qrVerifiedMeta?.terminalId || null,
          verificationResults: orch.verCheck.results,
          riskLevel: risk.riskLevel,
          riskScore: risk.riskScore,
          riskSignals: risk.signals,
          deviceId: devRes.deviceRecordId,
          deviceTrustStatus: devRes.status,
          networkStatus: netRes.network.networkResultStatus,
          ipHash: netRes.ipHash,
          policyVersionId: policy.policyVersionId ?? null,
          captureChallengeId: selfieMeta?.captureChallengeId ?? dto.captureChallengeId ?? null,
          createdById: actorId,
        },
        txDb,
        Boolean(txClient),
      );

      if (queueCategory && this.verification) {
        await this.verification.createVerificationReviewTx(txDb, {
          workspaceId,
          employeeId: emp.id,
          userId: actorId,
          attendanceRecordId: baseRecord.id,
          punchEventId: punchEvt?.id ?? null,
          dateKey,
          queueCategory,
          riskAssessment: risk,
          verificationResults: orch.verCheck.results,
          actorId,
          departmentId: emp.departmentId ?? null,
        });
        await this.emitAttendanceOutbox(
          'attendance.verification.flagged',
          workspaceId,
          actorId,
          'ATTENDANCE_RECORD',
          baseRecord.id,
          {
            attendanceRecordId: baseRecord.id,
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            employeeName: emp.fullName,
            riskLevel: risk.riskLevel,
            queueCategory,
            dateKey,
          },
          txClient,
        );
      }

      const recalc = await this.reconciliation.recalculateEmployeeDay(workspaceId, emp.id, dateKey, {
        actorId,
        now,
        overrideCheckOutAt: null,
        createIfMissing: true,
        prismaTx: txClient,
      });
      const rec = recalc?.record || baseRecord;

      const baseEvtData = {
        attendanceRecordId: rec.id,
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        employeeName: emp.fullName,
        userId: emp.userId || actorId,
        departmentId: emp.departmentId ?? null,
        branchId: emp.branchId ?? null,
        reportingManagerId: emp.reportingManagerId ?? null,
        dateKey,
        status: rec.status,
        lateMinutes: Number(rec.lateMinutes || 0),
        workMode: requestedMode,
        method,
        geofenceStatus:
          capture.effectiveInsidePlace === true
            ? 'INSIDE'
            : capture.effectiveInsidePlace === false
              ? 'OUTSIDE'
              : 'UNVERIFIED',
        distanceMeters: capture.distanceMeters,
      };
      await this.emitAttendanceOutbox(
        'attendance.checked_in',
        workspaceId,
        actorId,
        'ATTENDANCE_RECORD',
        rec.id,
        baseEvtData,
        txClient,
      );
      if (Number(rec.lateMinutes || 0) > 0 || rec.status === 'LATE') {
        await this.emitAttendanceOutbox(
          'attendance.late_arrival',
          workspaceId,
          actorId,
          'ATTENDANCE_RECORD',
          rec.id,
          baseEvtData,
          txClient,
        );
      }
      if (capture.effectiveInsidePlace === false) {
        await this.emitAttendanceOutbox(
          'attendance.geofence_violation',
          workspaceId,
          actorId,
          'ATTENDANCE_RECORD',
          rec.id,
          { ...baseEvtData, phase: 'CHECK_IN' },
          txClient,
        );
      }

      return { replayed: false as const, record: this.withLiveState(rec, policy), dateKey, requestedMode, method };
    });

    if (txOutcome.replayed) {
      return txOutcome.record;
    }

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.checked_in',
      resourceType: 'attendance_record',
      resourceId: txOutcome.record.id,
      newValues: {
        dateKey: txOutcome.dateKey,
        status: txOutcome.record.status,
        lateMinutes: txOutcome.record.lateMinutes,
        discrepancyCode: txOutcome.record.discrepancyCode,
        workMode: txOutcome.requestedMode,
        method: txOutcome.method,
        qrVerified: Boolean(qrVerifiedMeta),
      },
    });

    return txOutcome.record;
  }

  async checkOut(actorId: string, workspaceId: string, dto: CheckInDto = {}, reqCtx?: RequestVerificationContext) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const emp = await this.ensureEmployeeRecord(workspaceId, actorId);

    const idemHit = await this.findIdempotentPunchRecord(workspaceId, dto.idempotencyKey, undefined, emp.id, {
      eventType: 'CHECK_OUT',
      clientEventId: dto.clientEventId,
    });
    if (idemHit?.record) {
      return idemHit.record;
    }

    let qrVerifiedMeta: { terminalId: string; branchId: string | null; terminalName: string; terminalCode: string; locationId: string | null; nonce: string; exp: number } | null = null;
    if (dto.qrToken && this.channels) {
      if (typeof (this.channels as any).verifyQrTokenMetadata === 'function') {
        qrVerifiedMeta = await (this.channels as any).verifyQrTokenMetadata(workspaceId, dto.qrToken, {
          employeeBranchId: emp.branchId ?? null,
          expectedAction: 'CHECK_OUT',
          latitude: dto.latitude,
          longitude: dto.longitude,
          accuracyMeters: dto.accuracyMeters,
        });
      } else {
        const consumed = await this.channels.verifyAndConsumeQrToken(workspaceId, emp.id, dto.qrToken, 'CHECK_OUT');
        qrVerifiedMeta = { ...consumed, exp: Math.floor(Date.now() / 1000) + 60 };
      }
    }
    let selfieMeta: { id: string; duplicateChecksumDetected?: boolean; captureChallengeId?: string | null; livenessStatus?: string; accessibilityFallback?: boolean } | null = null;
    if (dto.selfieAssetId && this.channels) {
      selfieMeta = await (this.channels as any).verifySelfieOwnership(workspaceId, actorId, dto.selfieAssetId, {
        idempotencyKey: dto.idempotencyKey,
        requireUnused: true,
      });
    }

    const hasLatInput = dto.latitude !== undefined && dto.latitude !== null;
    const hasLngInput = dto.longitude !== undefined && dto.longitude !== null;
    const clientChannel = this.resolveClientChannel(reqCtx);
    const method = (
      dto.method ||
      (qrVerifiedMeta ? 'QR' : dto.selfieAssetId ? 'SELFIE' : hasLatInput && hasLngInput ? 'GPS' : clientChannel || 'WEB')
    ).toUpperCase();
    const wsSettings = await this.assertMethodAllowed(workspaceId, method, {
      hasCoords: hasLatInput || hasLngInput,
      hasQr: Boolean(dto.qrToken || qrVerifiedMeta),
      hasSelfie: Boolean(dto.selfieAssetId),
      clientChannel,
    });

    const txResult = await this.runWithEmployeeLock(workspaceId, emp.id, async (txDb, txClient) => {
      // Sample authoritative server clock inside the employee lock so checkout stays monotonic with check-in
      const now = new Date();
      const innerIdem = await this.findIdempotentPunchRecord(workspaceId, dto.idempotencyKey, txDb, emp.id, {
        eventType: 'CHECK_OUT',
        clientEventId: dto.clientEventId,
      });
      if (innerIdem?.record) {
        return { replayed: true as const, record: innerIdem.record };
      }

      const { dateKey, dateUtc } = await this.reconciliation.resolveOperationalDateKeyForEmployee(
        workspaceId,
        emp,
        now,
        'CHECK_OUT',
        txClient,
      );

      let existing: any = await txDb.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dateUtc } },
        include: { shift: true, sessions: { orderBy: { startedAt: 'asc' } } },
      });
      let resolvedKey = dateKey;

      const hasOpenIn = (rec: any) =>
        Boolean(rec?.sessions?.some((s: any) => !s.endedAt)) || Boolean(rec?.checkInAt && !rec?.checkOutAt);

      if (!existing || !hasOpenIn(existing)) {
        const openSessionRow = await txDb.attendanceSession.findFirst({
          where: { workspaceId, employeeId: emp.id, endedAt: null },
          orderBy: { startedAt: 'desc' },
        });
        if (openSessionRow && now.getTime() - openSessionRow.startedAt.getTime() < 24 * 3600_000) {
          const openRec = await txDb.attendanceRecord.findUnique({
            where: { id: openSessionRow.attendanceRecordId },
            include: { shift: true, sessions: { orderBy: { startedAt: 'asc' } } },
          });
          if (openRec) {
            existing = openRec;
            resolvedKey = openRec.date.toISOString().slice(0, 10);
          }
        } else if (!existing?.checkInAt) {
          const latestOpen = await txDb.attendanceRecord.findFirst({
            where: {
              workspaceId,
              employeeId: emp.id,
              checkInAt: { not: null },
              checkOutAt: null,
            },
            include: { shift: true, sessions: { orderBy: { startedAt: 'asc' } } },
            orderBy: { date: 'desc' },
          });
          if (latestOpen && now.getTime() - latestOpen.checkInAt!.getTime() < 24 * 3600_000) {
            existing = latestOpen;
            resolvedKey = latestOpen.date.toISOString().slice(0, 10);
          }
        }
      }

      if (!existing || !hasOpenIn(existing)) {
        throw new BadRequestException({
          code: 'NO_ACTIVE_CHECKIN',
          message: 'You do not have an active check-in session to check out from.',
          currentState: existing?.checkOutAt ? 'CHECKED_OUT' : 'NOT_CHECKED_IN',
        });
      }

      const openWorkStartMs = (existing.sessions || [])
        .filter((s: any) => s.sessionType !== 'BREAK' && !s.endedAt && s.startedAt)
        .map((s: any) => new Date(s.startedAt).getTime());
      const minAllowedOutMs = Math.max(
        existing.checkInAt ? new Date(existing.checkInAt).getTime() : 0,
        ...(openWorkStartMs.length ? openWorkStartMs : [0]),
      );
      if (minAllowedOutMs > 0 && now.getTime() < minAllowedOutMs) {
        throw new ConflictException({
          code: 'CHECKOUT_BEFORE_CHECKIN',
          message: 'Check-out timestamp precedes the active check-in time.',
        });
      }

      const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, resolvedKey, txClient, {
        employeeId: emp.id,
      });
      if (existing.payrollLockedAt || (existing as any).periodLockedAt || lockedPeriod) {
        throw new ConflictException({
          code: existing.payrollLockedAt ? 'PAYROLL_PERIOD_LOCKED' : 'ATTENDANCE_PERIOD_LOCKED',
          message: 'Attendance for this date is locked by a closed attendance/payroll period. Submit a regularization request or reopen the period.',
        });
      }

      const policy = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, existing.date, undefined, txClient);
      const effectiveMode = (existing.workMode || 'ON_SITE').toUpperCase();
      const useAccessibilityFallback = Boolean(dto.accessibilityFallback && policy.selfieAllowAccessibilityFallback !== false);

      if (
        (policy.checkOutVerificationPolicy === 'INHERIT' || policy.checkOutVerificationPolicy === 'CUSTOM') &&
        policy.qrVerificationMode === 'REQUIRED_ON_SITE' &&
        effectiveMode === 'ON_SITE' &&
        !qrVerifiedMeta
      ) {
        throw new ForbiddenException({
          code: 'QR_VERIFICATION_REQUIRED',
          message: 'Checkout verification policy requires scanning an active office QR code.',
          workMode: effectiveMode,
        });
      }
      if (
        (policy.checkOutVerificationPolicy === 'INHERIT' || policy.checkOutVerificationPolicy === 'CUSTOM') &&
        !useAccessibilityFallback &&
        !selfieMeta &&
        (policy.selfieVerificationMode === 'REQUIRED_ALL' ||
          (policy.selfieVerificationMode === 'REQUIRED_ON_SITE' && effectiveMode === 'ON_SITE'))
      ) {
        throw new ForbiddenException({
          code: 'SELFIE_VERIFICATION_REQUIRED',
          message: 'Checkout verification policy requires live selfie verification.',
          workMode: effectiveMode,
        });
      }

      const openSessions = await txDb.attendanceSession.findMany({
        where: { workspaceId, attendanceRecordId: existing.id, endedAt: null },
        orderBy: { startedAt: 'asc' },
      });
      const activeBreaks = openSessions.filter((s: any) => s.sessionType === 'BREAK');
      if (activeBreaks.length > 0 && policy.checkoutDuringBreakPolicy === 'BLOCK') {
        throw new ConflictException({
          code: 'CHECKOUT_BLOCKED_ON_BREAK',
          message: 'End your active break before checking out.',
          currentState: 'ON_BREAK',
          openSessionType: 'BREAK',
        });
      }

      const capture = await this.evaluateCaptureCoordinates({
        workspaceId,
        actorId,
        workMode: effectiveMode,
        policy,
        wsSettings,
        method,
        hasQr: Boolean(qrVerifiedMeta),
        hasSelfie: Boolean(selfieMeta || useAccessibilityFallback),
        phase: 'CHECK_OUT',
        latitude: dto.latitude,
        longitude: dto.longitude,
        accuracyMeters: dto.accuracyMeters,
        clientRecordedAt: dto.clientRecordedAt,
        isMocked: dto.isMocked,
        employeeId: emp.id,
        departmentId: emp.departmentId ?? null,
        occurredAt: now,
      });

      const orch = await this.runPunchVerificationAndRisk({
        workspaceId,
        emp,
        actorId,
        policy,
        phase: 'CHECK_OUT',
        workMode: effectiveMode,
        method,
        occurredAt: now,
        capture,
        qrVerifiedMeta,
        selfieMeta,
        accessibilityFallback: useAccessibilityFallback,
        shiftRequiredMethods: existing.shift?.requiredMethods ?? null,
        dto,
        reqCtx,
        isOffline: false,
      });
      if (!orch.ok) {
        throw new ForbiddenException({
          code: orch.verCheck.code,
          message: orch.verCheck.message,
          workMode: effectiveMode,
          missingFactors: orch.verCheck.missingFactors,
          verificationResults: orch.verCheck.results,
        });
      }
      if (orch.verCheck.flags.length) {
        capture.effectiveFlags = [capture.effectiveFlags, ...orch.verCheck.flags].filter(Boolean).join(',');
      }

      if (qrVerifiedMeta && this.channels) {
        if (typeof (this.channels as any).consumeQrNonce === 'function') {
          await (this.channels as any).consumeQrNonce(workspaceId, emp.id, qrVerifiedMeta, 'CHECK_OUT', txClient);
        }
      }

      for (const brk of activeBreaks) {
        const bMins = Math.max(1, Math.round((now.getTime() - brk.startedAt.getTime()) / 60_000));
        await txDb.attendanceSession.update({
          where: { id: brk.id },
          data: { endedAt: now, durationMinutes: bMins },
        });
        await this.appendPunchEvent(
          {
            workspaceId,
            employeeId: emp.id,
            userId: actorId,
            attendanceRecordId: existing.id,
            eventType: 'BREAK_END',
            method,
            workMode: existing.workMode,
            occurredAt: now,
            dateKey: resolvedKey,
            rawPayload: { autoClosedOnCheckout: true },
            createdById: actorId,
          },
          txDb,
          Boolean(txClient),
        );
      }

      const checkoutStampId = await this.upsertLocationStampIfCoords(txDb, {
        workspaceId,
        userId: emp.userId || actorId,
        attendanceRecordId: existing.id,
        phase: 'CHECK_OUT',
        now,
        capture,
      });

      for (const sess of openSessions.filter((s: any) => s.sessionType !== 'BREAK')) {
        const mins = Math.max(0, Math.round((now.getTime() - sess.startedAt.getTime()) / 60_000));
        await txDb.attendanceSession.update({
          where: { id: sess.id },
          data: {
            endedAt: now,
            durationMinutes: mins,
            ...(dto.selfieAssetId && !sess.selfieAssetId ? { selfieAssetId: dto.selfieAssetId } : {}),
            ...(qrVerifiedMeta?.terminalId && !sess.qrTerminalId ? { qrTerminalId: qrVerifiedMeta.terminalId } : {}),
            ...(checkoutStampId && !sess.locationStampId ? { locationStampId: checkoutStampId } : {}),
            verificationResults: orch.verCheck.results as any,
            deviceId: orch.devRes.deviceRecordId || sess.deviceId,
            deviceTrustStatus: orch.devRes.status,
            networkStatus: orch.netRes.network.networkResultStatus,
          },
        });
      }

      const nextVerStatus =
        orch.verificationStatus === 'REVIEW_REQUIRED'
          ? 'REVIEW_REQUIRED'
          : orch.verificationStatus === 'FLAGGED' || existing.verificationStatus === 'FLAGGED'
            ? 'FLAGGED'
            : existing.verificationStatus === 'NONE'
              ? orch.verificationStatus
              : existing.verificationStatus;

      await txDb.attendanceRecord.update({
        where: { id: existing.id },
        data: {
          checkOutAt: now,
          rawCheckOutAt: existing.rawCheckOutAt || now,
          selfieAssetId: existing.selfieAssetId || dto.selfieAssetId || null,
          qrVerified: existing.qrVerified || Boolean(qrVerifiedMeta),
          verificationStatus: nextVerStatus,
          riskLevel: orch.risk.riskScore >= Number(existing.riskScore || 0) ? orch.risk.riskLevel : existing.riskLevel,
          riskScore: Math.max(orch.risk.riskScore, Number(existing.riskScore || 0)),
          riskFlags: orch.risk.signals.map((s) => s.code) as any,
          deviceTrustStatus: orch.devRes.status,
          networkStatus: orch.netRes.network.networkResultStatus,
          verificationSummary: {
            phase: 'CHECK_OUT',
            results: orch.verCheck.results,
            riskScore: orch.risk.riskScore,
            riskLevel: orch.risk.riskLevel,
            limitations: orch.risk.confidenceLimitations,
          } as any,
          notes: dto.notes ? [existing.notes, dto.notes].filter(Boolean).join(' | ') : existing.notes,
        },
      });

      const checkoutPunchEvt = await this.appendPunchEvent(
        {
          workspaceId,
          employeeId: emp.id,
          userId: actorId,
          attendanceRecordId: existing.id,
          eventType: 'CHECK_OUT',
          method,
          workMode: existing.workMode,
          occurredAt: now,
          dateKey: resolvedKey,
          idempotencyKey: dto.idempotencyKey,
          clientEventId: dto.clientEventId,
          locationData:
            capture.hasCoords && !capture.privacy.stripCoordinates
              ? {
                latitude: capture.latitude,
                longitude: capture.longitude,
                accuracyMeters: capture.accuracyMeters ?? null,
              }
              : null,
          locationPurgedAt: capture.hasCoords && capture.privacy.stripCoordinates ? now : null,
          locationStampId: checkoutStampId,
          geofenceStatus:
            capture.effectiveInsidePlace === true
              ? 'INSIDE'
              : capture.effectiveInsidePlace === false
                ? 'OUTSIDE'
                : 'UNVERIFIED',
          distanceMeters: capture.distanceMeters,
          selfieAssetId: dto.selfieAssetId || null,
          qrTerminalId: qrVerifiedMeta?.terminalId || null,
          verificationResults: orch.verCheck.results,
          riskLevel: orch.risk.riskLevel,
          riskScore: orch.risk.riskScore,
          riskSignals: orch.risk.signals,
          deviceId: orch.devRes.deviceRecordId,
          deviceTrustStatus: orch.devRes.status,
          networkStatus: orch.netRes.network.networkResultStatus,
          ipHash: orch.netRes.ipHash,
          policyVersionId: policy.policyVersionId ?? null,
          captureChallengeId: selfieMeta?.captureChallengeId ?? dto.captureChallengeId ?? null,
          createdById: actorId,
        },
        txDb,
        Boolean(txClient),
      );

      if (orch.queueCategory && this.verification) {
        await this.verification.createVerificationReviewTx(txDb, {
          workspaceId,
          employeeId: emp.id,
          userId: actorId,
          attendanceRecordId: existing.id,
          punchEventId: checkoutPunchEvt?.id ?? null,
          dateKey: resolvedKey,
          queueCategory: orch.queueCategory,
          riskAssessment: orch.risk,
          verificationResults: orch.verCheck.results,
          actorId,
          departmentId: emp.departmentId ?? null,
        });
        await this.emitAttendanceOutbox(
          'attendance.verification.flagged',
          workspaceId,
          actorId,
          'ATTENDANCE_RECORD',
          existing.id,
          {
            attendanceRecordId: existing.id,
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            employeeName: emp.fullName,
            riskLevel: orch.risk.riskLevel,
            queueCategory: orch.queueCategory,
            dateKey: resolvedKey,
          },
          txClient,
        );
      }

      const recalc = await this.reconciliation.recalculateEmployeeDay(workspaceId, emp.id, resolvedKey, {
        actorId,
        now,
        overrideCheckOutAt: now,
        createIfMissing: true,
        prismaTx: txClient,
      });
      const rec = recalc?.record || existing;

      const outEvtData = {
        attendanceRecordId: rec.id,
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        employeeName: emp.fullName,
        userId: emp.userId || actorId,
        departmentId: emp.departmentId ?? null,
        branchId: emp.branchId ?? null,
        reportingManagerId: emp.reportingManagerId ?? null,
        dateKey: resolvedKey,
        status: rec.status,
        workMinutes: Number(rec.workMinutes || 0),
        overtimeMinutes: Number(rec.overtimeMinutes || 0),
        earlyLeaveMinutes: Number(rec.earlyLeaveMinutes || 0),
        undertimeMinutes: Number(rec.undertimeMinutes || 0),
        method,
        geofenceStatus:
          capture.effectiveInsidePlace === true
            ? 'INSIDE'
            : capture.effectiveInsidePlace === false
              ? 'OUTSIDE'
              : 'UNVERIFIED',
        distanceMeters: capture.distanceMeters,
      };
      await this.emitAttendanceOutbox(
        'attendance.checked_out',
        workspaceId,
        actorId,
        'ATTENDANCE_RECORD',
        rec.id,
        outEvtData,
        txClient,
      );
      if (Number(rec.earlyLeaveMinutes || 0) > 0) {
        await this.emitAttendanceOutbox(
          'attendance.early_departure',
          workspaceId,
          actorId,
          'ATTENDANCE_RECORD',
          rec.id,
          outEvtData,
          txClient,
        );
      }
      if (Number(rec.overtimeMinutes || 0) > 0) {
        await this.emitAttendanceOutbox(
          'attendance.overtime_threshold_reached',
          workspaceId,
          actorId,
          'ATTENDANCE_RECORD',
          rec.id,
          outEvtData,
          txClient,
        );
      }
      if (capture.effectiveInsidePlace === false) {
        await this.emitAttendanceOutbox(
          'attendance.geofence_violation',
          workspaceId,
          actorId,
          'ATTENDANCE_RECORD',
          rec.id,
          { ...outEvtData, phase: 'CHECK_OUT' },
          txClient,
        );
      }

      return {
        replayed: false as const,
        record: this.withLiveState(rec, policy),
        dateKey: resolvedKey,
      };
    });

    if (txResult.replayed) {
      return txResult.record;
    }

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.checked_out',
      resourceType: 'attendance_record',
      resourceId: txResult.record.id,
      newValues: {
        dateKey: txResult.dateKey,
        workMinutes: txResult.record.workMinutes,
        overtimeMinutes: txResult.record.overtimeMinutes,
        earlyLeaveMinutes: txResult.record.earlyLeaveMinutes,
        undertimeMinutes: txResult.record.undertimeMinutes,
      },
    });

    return txResult.record;
  }

  /**
   * Transitions an already checked-in attendance session cleanly between OFFICE, FIELD,
   * TRAVEL, WAITING, or REMOTE modes while preserving immutable punch history, geofence
   * verification, and locked period immutability.
   */
  async switchWorkMode(
    actorId: string,
    workspaceId: string,
    dto: {
      targetMode: 'OFFICE' | 'FIELD' | 'TRAVEL' | 'WAITING' | 'REMOTE';
      locationId?: string;
      fieldVisitId?: string;
      isPayableTravel?: boolean;
      notes?: string;
      latitude?: number;
      longitude?: number;
      accuracyMeters?: number;
      isMocked?: boolean;
      clientRecordedAt?: string;
      idempotencyKey?: string;
      method?: string;
    },
    reqCtx?: RequestVerificationContext,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const emp = await this.ensureEmployeeRecord(workspaceId, actorId);

    const targetUpper = String(dto.targetMode || '').toUpperCase();
    const modeMap: Record<string, { workMode: string; sessionType: string }> = {
      OFFICE: { workMode: 'ON_SITE', sessionType: 'WORK' },
      ON_SITE: { workMode: 'ON_SITE', sessionType: 'WORK' },
      FIELD: { workMode: 'FIELD', sessionType: 'FIELD' },
      TRAVEL: { workMode: 'FIELD', sessionType: 'TRAVEL' },
      WAITING: { workMode: 'FIELD', sessionType: 'WAITING' },
      REMOTE: { workMode: 'REMOTE', sessionType: 'REMOTE' },
    };
    const resolvedTarget = modeMap[targetUpper];
    if (!resolvedTarget) {
      throw new BadRequestException({
        code: 'INVALID_TARGET_MODE',
        message: `Unsupported transition mode "${targetUpper}". Must be OFFICE, FIELD, TRAVEL, WAITING, or REMOTE.`,
      });
    }

    if (dto.idempotencyKey) {
      const hit = await this.findIdempotentPunchRecord(workspaceId, dto.idempotencyKey, undefined, emp.id, {
        eventType: 'WORK_MODE_SWITCH',
        workMode: resolvedTarget.workMode,
      });
      if (hit?.record) return hit.record;
    }

    const wsSettings = await this.reconciliation.getAttendanceSettings(workspaceId).catch(() => null);

    const txRes = await this.runWithEmployeeLock(workspaceId, emp.id, async (txDb, txClient) => {
      const now = new Date();
      if (dto.idempotencyKey) {
        const innerHit = await this.findIdempotentPunchRecord(workspaceId, dto.idempotencyKey, txDb, emp.id, {
          eventType: 'WORK_MODE_SWITCH',
          workMode: resolvedTarget.workMode,
        });
        if (innerHit?.record) return { replayed: true as const, record: innerHit.record };
      }

      const op = await this.reconciliation.resolveOperationalDateKeyForEmployee(workspaceId, emp, now, 'CHECK_OUT', txClient);

      let existing: any = await txDb.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: op.dateUtc } },
        include: { sessions: { orderBy: { startedAt: 'asc' } } },
      });
      let resolvedKey = op.dateKey;
      const hasOpen = (rec: any) =>
        Boolean(rec?.sessions?.some((s: any) => !s.endedAt)) || Boolean(rec?.checkInAt && !rec?.checkOutAt);
      if (!existing || !hasOpen(existing)) {
        const openSess = await txDb.attendanceSession.findFirst({
          where: { workspaceId, employeeId: emp.id, endedAt: null },
          orderBy: { startedAt: 'desc' },
        });
        if (openSess && now.getTime() - openSess.startedAt.getTime() < 24 * 3600_000) {
          existing = await txDb.attendanceRecord.findUnique({
            where: { id: openSess.attendanceRecordId },
            include: { sessions: { orderBy: { startedAt: 'asc' } } },
          });
          if (existing) resolvedKey = existing.date.toISOString().slice(0, 10);
        }
      }
      if (!existing || !hasOpen(existing)) {
        throw new BadRequestException({
          code: 'NO_ACTIVE_CHECKIN',
          message: 'Check in first before switching between Office, Field, Travel, or Remote modes.',
        });
      }

      const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, resolvedKey, txClient, {
        employeeId: emp.id,
      });
      if (existing.payrollLockedAt || (existing as any).periodLockedAt || lockedPeriod) {
        throw new ConflictException({
          code: existing.payrollLockedAt ? 'PAYROLL_PERIOD_LOCKED' : 'ATTENDANCE_PERIOD_LOCKED',
          message: 'Attendance for this date is locked by a closed period. Submit a work-mode correction request.',
        });
      }

      const activeBreaks = (existing.sessions || []).filter((s: any) => s.sessionType === 'BREAK' && !s.endedAt);
      if (activeBreaks.length > 0) {
        throw new ConflictException({
          code: 'BREAK_ACTIVE',
          message: 'End your active break before switching work modes.',
        });
      }

      const policy = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, existing.date, undefined, txClient);
      if (policy.allowedWorkModes?.length && !policy.allowedWorkModes.includes(resolvedTarget.workMode)) {
        throw new ForbiddenException({
          code: 'WORK_MODE_DISABLED',
          message: `Work mode ${resolvedTarget.workMode} is disabled by your workspace attendance policy.`,
        });
      }
      if (resolvedTarget.workMode === 'REMOTE' && !policy.allowRemoteCheckIn) {
        throw new ForbiddenException({
          code: 'REMOTE_CHECKIN_DISABLED',
          message: 'Remote work mode is disabled by your attendance policy.',
        });
      }

      const hasCoords = dto.latitude !== undefined && dto.longitude !== undefined;
      const method = (dto.method || (hasCoords ? 'GPS' : 'MOBILE')).toUpperCase();
      const capture = await this.evaluateCaptureCoordinates({
        workspaceId,
        actorId,
        workMode: resolvedTarget.workMode,
        policy,
        wsSettings,
        method,
        hasQr: false,
        phase: 'CHECK_IN',
        latitude: dto.latitude,
        longitude: dto.longitude,
        accuracyMeters: dto.accuracyMeters,
        clientRecordedAt: dto.clientRecordedAt,
        isMocked: dto.isMocked,
        employeeId: emp.id,
        departmentId: emp.departmentId ?? null,
        occurredAt: now,
      });

      let locId = dto.locationId || capture.matchedLocationId || null;
      let locName = capture.placeName || null;
      if (dto.locationId) {
        const loc = await txDb.workspaceLocation.findFirst({
          where: { id: dto.locationId, workspaceId, archivedAt: null },
          select: { id: true, name: true },
        });
        if (!loc) {
          throw new NotFoundException({ code: 'LOCATION_NOT_FOUND', message: 'Selected work location not found.' });
        }
        locId = loc.id;
        locName = loc.name;
      }
      if (dto.fieldVisitId) {
        const visit = await txDb.fieldClientVisit.findFirst({
          where: { id: dto.fieldVisitId, workspaceId },
          select: { id: true },
        });
        if (!visit) {
          throw new NotFoundException({ code: 'FIELD_VISIT_NOT_FOUND', message: 'Field visit not found in this workspace.' });
        }
      }

      const prevWorkMode = existing.workMode;
      const openWorkSessions = (existing.sessions || []).filter((s: any) => s.sessionType !== 'BREAK' && !s.endedAt);
      for (const s of openWorkSessions) {
        const mins = Math.max(0, Math.round((now.getTime() - new Date(s.startedAt).getTime()) / 60_000));
        await txDb.attendanceSession.update({
          where: { id: s.id },
          data: { endedAt: now, durationMinutes: mins },
        });
      }

      const stampId = await this.upsertLocationStampIfCoords(txDb, {
        workspaceId,
        userId: emp.userId || actorId,
        attendanceRecordId: existing.id,
        phase: 'CHECK_IN',
        now,
        capture,
      });

      const newSession = await txDb.attendanceSession.create({
        data: {
          workspaceId,
          attendanceRecordId: existing.id,
          employeeId: emp.id,
          userId: actorId,
          sessionType: resolvedTarget.sessionType,
          startedAt: now,
          workMode: resolvedTarget.workMode,
          locationId: locId,
          fieldVisitId: dto.fieldVisitId || null,
          isPayableTravel: dto.isPayableTravel !== false,
          source: 'TRACKER',
          method,
          idempotencyKey: dto.idempotencyKey || null,
          locationStampId: stampId,
          geofenceStatus:
            capture.effectiveInsidePlace === true
              ? 'INSIDE'
              : capture.effectiveInsidePlace === false
                ? 'OUTSIDE'
                : 'UNVERIFIED',
          distanceMeters: capture.distanceMeters,
          locationFlags: capture.effectiveFlags,
          notes: dto.notes || `Mode switch to ${targetUpper}`,
        },
      });

      await txDb.attendanceRecord.update({
        where: { id: existing.id },
        data: {
          workMode: resolvedTarget.workMode,
          activeLocationId: locId,
          activeLocationName: locName,
        },
      });

      await this.appendPunchEvent(
        {
          workspaceId,
          employeeId: emp.id,
          userId: actorId,
          attendanceRecordId: existing.id,
          eventType: 'WORK_MODE_SWITCH',
          method,
          workMode: resolvedTarget.workMode,
          occurredAt: now,
          dateKey: resolvedKey,
          idempotencyKey: dto.idempotencyKey,
          locationData:
            capture.hasCoords && !capture.privacy.stripCoordinates
              ? { latitude: capture.latitude, longitude: capture.longitude, accuracyMeters: capture.accuracyMeters ?? null }
              : null,
          geofenceStatus:
            capture.effectiveInsidePlace === true
              ? 'INSIDE'
              : capture.effectiveInsidePlace === false
                ? 'OUTSIDE'
                : 'UNVERIFIED',
          distanceMeters: capture.distanceMeters,
          rawPayload: { previousWorkMode: prevWorkMode, targetMode: targetUpper, sessionId: newSession.id },
          createdById: actorId,
        },
        txDb,
        Boolean(txClient),
      );

      const recalc = await this.reconciliation.recalculateEmployeeDay(workspaceId, emp.id, resolvedKey, {
        actorId,
        now,
        overrideWorkMode: resolvedTarget.workMode,
        prismaTx: txClient,
      });
      const rec = recalc?.record || existing;

      await this.emitAttendanceOutbox(
        'attendance.field_work_mode_changed',
        workspaceId,
        actorId,
        'ATTENDANCE_RECORD',
        rec.id,
        {
          attendanceRecordId: rec.id,
          employeeId: emp.id,
          userId: emp.userId || actorId,
          previousWorkMode: prevWorkMode,
          workMode: resolvedTarget.workMode,
          sessionType: resolvedTarget.sessionType,
          locationName: locName,
          dateKey: resolvedKey,
        },
        txClient,
      );

      return { replayed: false as const, record: this.withLiveState(rec, policy), session: newSession, dateKey: resolvedKey };
    });

    if (txRes.replayed) return txRes.record;

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.work_mode.switched',
      resourceType: 'attendance_record',
      resourceId: txRes.record.id,
      newValues: {
        targetMode: targetUpper,
        workMode: txRes.record.workMode,
        locationId: txRes.session?.locationId ?? null,
        fieldVisitId: txRes.session?.fieldVisitId ?? null,
        dateKey: txRes.dateKey,
      },
    });

    return txRes.record;
  }

  async startBreak(
    actorId: string,
    workspaceId: string,
    notes?: string,
    method = 'WEB',
    idempotencyKey?: string,
    breakCategory?: string,
    reqCtx?: RequestVerificationContext,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    await this.assertMethodAllowed(workspaceId, method.toUpperCase(), {
      clientChannel: this.resolveClientChannel(reqCtx) || (method.toUpperCase() === 'MOBILE' ? 'MOBILE' : 'WEB'),
    });
    const emp = await this.ensureEmployeeRecord(workspaceId, actorId);

    return this.runWithEmployeeLock(workspaceId, emp.id, async (txDb, txClient) => {
      const now = new Date();
      if (idempotencyKey) {
        const hit = await this.findIdempotentPunchRecord(workspaceId, idempotencyKey, txDb, emp.id, {
          eventType: 'BREAK_START',
        });
        if (hit?.event?.attendanceRecordId) {
          const existingSess = await txDb.attendanceSession.findFirst({
            where: { workspaceId, idempotencyKey },
          });
          if (existingSess) return { ...existingSess, liveState: 'ON_BREAK' };
        }
      }

      const { dateKey, dateUtc, shift } = await this.reconciliation.resolveOperationalDateKeyForEmployee(
        workspaceId,
        emp,
        now,
        'CHECK_OUT',
        txClient,
      );

      let record: any = await txDb.attendanceRecord.findFirst({
        where: { workspaceId, employeeId: emp.id, date: dateUtc },
        include: { sessions: { orderBy: { startedAt: 'asc' } } },
      });
      const isOpenWorkRecord = (r: any) =>
        Boolean(r?.sessions?.some((s: any) => s.sessionType !== 'BREAK' && !s.endedAt)) ||
        Boolean(r?.checkInAt && !r?.checkOutAt);

      if (!record || !isOpenWorkRecord(record)) {
        const openWorkSess = await txDb.attendanceSession.findFirst({
          where: { workspaceId, employeeId: emp.id, sessionType: { not: 'BREAK' }, endedAt: null },
          orderBy: { startedAt: 'desc' },
        });
        if (openWorkSess && now.getTime() - openWorkSess.startedAt.getTime() < 24 * 3600_000) {
          record = await txDb.attendanceRecord.findUnique({
            where: { id: openWorkSess.attendanceRecordId },
            include: { sessions: { orderBy: { startedAt: 'asc' } } },
          });
        } else {
          const latestOpen = await txDb.attendanceRecord.findFirst({
            where: { workspaceId, employeeId: emp.id, checkInAt: { not: null }, checkOutAt: null },
            include: { sessions: { orderBy: { startedAt: 'asc' } } },
            orderBy: { date: 'desc' },
          });
          if (latestOpen && now.getTime() - latestOpen.checkInAt!.getTime() < 24 * 3600_000) {
            record = latestOpen;
          } else {
            record = null;
          }
        }
      }
      if (!record || !isOpenWorkRecord(record)) {
        throw new BadRequestException({ code: 'NO_ACTIVE_CHECKIN', message: 'Check in first before starting a break.' });
      }

      const resolvedBreakKey = record.date ? record.date.toISOString().slice(0, 10) : dateKey;
      const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, resolvedBreakKey, txClient, {
        employeeId: emp.id,
      });
      if (record.payrollLockedAt || (record as any).periodLockedAt || lockedPeriod) {
        throw new ConflictException({
          code: record.payrollLockedAt ? 'PAYROLL_PERIOD_LOCKED' : 'ATTENDANCE_PERIOD_LOCKED',
          message: 'Attendance for this date is locked by a closed attendance/payroll period.',
        });
      }

      const activeBreak = await txDb.attendanceSession.findFirst({
        where: { workspaceId, attendanceRecordId: record.id, sessionType: 'BREAK', endedAt: null },
      });
      if (activeBreak) {
        throw new BadRequestException({ code: 'BREAK_ALREADY_ACTIVE', message: 'A break session is already running.' });
      }

      const policy = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, record.date, undefined, txClient);
      const paidCap = Math.max(policy.paidBreakMinutes ?? 0, shift.paidBreakMinutes ?? 0);
      const allBreaksToday = await txDb.attendanceSession.findMany({
        where: { workspaceId, attendanceRecordId: record.id, sessionType: 'BREAK' },
        select: { durationMinutes: true, endedAt: true, breakCategory: true },
      });
      const priorBreaks = allBreaksToday.filter((b: any) => Boolean(b.endedAt));
      const usedBreakMins = priorBreaks.reduce((s, b) => s + (b.durationMinutes || 0), 0);

      if (policy.maxBreakCountPerDay != null && allBreaksToday.length >= policy.maxBreakCountPerDay) {
        throw new ConflictException({
          code: 'MAX_BREAK_COUNT_EXCEEDED',
          message: `Daily maximum of ${policy.maxBreakCountPerDay} break session(s) reached under attendance policy.`,
        });
      }

      const normCategory = breakCategory ? breakCategory.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_') : null;
      const categoryRules = Array.isArray((policy.rulesSnapshot as any)?.breakCategories)
        ? ((policy.rulesSnapshot as any).breakCategories as any[])
        : [];
      const catRule = normCategory ? categoryRules.find((c) => String(c.key).toUpperCase() === normCategory) : null;
      if (catRule && catRule.maxPerDay != null) {
        const usedInCat = allBreaksToday.filter((b: any) => String(b.breakCategory || '').toUpperCase() === normCategory).length;
        if (usedInCat >= Number(catRule.maxPerDay)) {
          throw new ConflictException({
            code: 'BREAK_CATEGORY_LIMIT_EXCEEDED',
            message: `Daily limit of ${catRule.maxPerDay} "${catRule.label || normCategory}" break(s) reached.`,
          });
        }
      }
      const isPaid = catRule ? Boolean(catRule.isPaid) && paidCap > usedBreakMins : paidCap > usedBreakMins;

      const session = await txDb.attendanceSession.create({
        data: {
          workspaceId,
          attendanceRecordId: record.id,
          employeeId: emp.id,
          userId: actorId,
          sessionType: 'BREAK',
          isPaidBreak: isPaid,
          breakCategory: normCategory,
          startedAt: now,
          workMode: record.workMode,
          source: 'TRACKER',
          method: method.toUpperCase(),
          idempotencyKey: idempotencyKey || null,
          notes: notes || null,
        },
      });

      await this.appendPunchEvent(
        {
          workspaceId,
          employeeId: emp.id,
          userId: actorId,
          attendanceRecordId: record.id,
          eventType: 'BREAK_START',
          method: method.toUpperCase(),
          workMode: record.workMode,
          occurredAt: now,
          dateKey: record.date.toISOString().slice(0, 10) || dateKey,
          idempotencyKey,
          createdById: actorId,
        },
        txDb,
        Boolean(txClient),
      );

      await this.emitAttendanceOutbox(
        'attendance.break_started',
        workspaceId,
        actorId,
        'ATTENDANCE',
        record.id,
        {
          attendanceRecordId: record.id,
          employeeId: emp.id,
          userId: actorId,
          departmentId: emp.departmentId ?? null,
          branchId: emp.branchId ?? null,
          breakCategory: normCategory,
          method: method.toUpperCase(),
          occurredAt: now.toISOString(),
        },
        txClient,
      );

      return { ...session, liveState: 'ON_BREAK' };
    });
  }

  async endBreak(
    actorId: string,
    workspaceId: string,
    method = 'WEB',
    idempotencyKey?: string,
    reqCtx?: RequestVerificationContext,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    await this.assertMethodAllowed(workspaceId, method.toUpperCase(), {
      clientChannel: this.resolveClientChannel(reqCtx) || (method.toUpperCase() === 'MOBILE' ? 'MOBILE' : 'WEB'),
    });
    const emp = await this.ensureEmployeeRecord(workspaceId, actorId);

    return this.runWithEmployeeLock(workspaceId, emp.id, async (txDb, txClient) => {
      const now = new Date();
      if (idempotencyKey) {
        const hit = await this.findIdempotentPunchRecord(workspaceId, idempotencyKey, txDb, emp.id, {
          eventType: 'BREAK_END',
        });
        if (hit?.event?.attendanceRecordId) {
          const endedExact = hit.event.occurredAt
            ? await txDb.attendanceSession.findFirst({
                where: {
                  workspaceId,
                  attendanceRecordId: hit.event.attendanceRecordId,
                  sessionType: 'BREAK',
                  endedAt: hit.event.occurredAt,
                },
              })
            : null;
          const ended =
            endedExact ||
            (await txDb.attendanceSession.findFirst({
              where: { workspaceId, attendanceRecordId: hit.event.attendanceRecordId, sessionType: 'BREAK', endedAt: { not: null } },
              orderBy: { endedAt: 'desc' },
            }));
          if (ended) return { ...ended, liveState: hit.record?.liveState ?? 'WORKING' };
        }
      }
      const activeBreak = await txDb.attendanceSession.findFirst({
        where: { workspaceId, employeeId: emp.id, sessionType: 'BREAK', endedAt: null },
        orderBy: { startedAt: 'desc' },
      });
      if (!activeBreak) {
        throw new BadRequestException({ code: 'NO_ACTIVE_BREAK', message: 'No active break session found.' });
      }

      if (now.getTime() < new Date(activeBreak.startedAt).getTime()) {
        throw new ConflictException({
          code: 'BREAK_END_BEFORE_START',
          message: 'Break end timestamp precedes break start time.',
        });
      }

      const record = await txDb.attendanceRecord.findUnique({ where: { id: activeBreak.attendanceRecordId } });
      if (record) {
        const dk = record.date.toISOString().slice(0, 10);
        const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, dk, txClient, {
          employeeId: emp.id,
        });
        if (record.payrollLockedAt || (record as any).periodLockedAt || lockedPeriod) {
          throw new ConflictException({
            code: record.payrollLockedAt ? 'PAYROLL_PERIOD_LOCKED' : 'ATTENDANCE_PERIOD_LOCKED',
            message: 'Attendance for this date is locked by a closed attendance/payroll period.',
          });
        }
      }

      const durationMinutes = Math.max(1, Math.round((now.getTime() - activeBreak.startedAt.getTime()) / 60_000));
      const closed = await txDb.attendanceSession.update({
        where: { id: activeBreak.id },
        data: { endedAt: now, durationMinutes },
      });
      if (record) {
        const dk = record.date.toISOString().slice(0, 10);
        await this.appendPunchEvent(
          {
            workspaceId,
            employeeId: emp.id,
            userId: actorId,
            attendanceRecordId: record.id,
            eventType: 'BREAK_END',
            method: method.toUpperCase(),
            workMode: record.workMode,
            occurredAt: now,
            dateKey: dk,
            idempotencyKey,
            createdById: actorId,
          },
          txDb,
          Boolean(txClient),
        );
        const recalc = await this.reconciliation.recalculateEmployeeDay(workspaceId, emp.id, dk, {
          actorId,
          now,
          prismaTx: txClient,
        });
        await this.emitAttendanceOutbox(
          'attendance.break_ended',
          workspaceId,
          actorId,
          'ATTENDANCE',
          record.id,
          {
            attendanceRecordId: record.id,
            employeeId: emp.id,
            userId: actorId,
            departmentId: emp.departmentId ?? null,
            branchId: emp.branchId ?? null,
            durationMinutes,
            method: method.toUpperCase(),
            occurredAt: now.toISOString(),
          },
          txClient,
        );
        const liveState = recalc?.record ? this.withLiveState(recalc.record).liveState : 'WORKING';
        return { ...closed, liveState };
      }
      await this.emitAttendanceOutbox(
        'attendance.break_ended',
        workspaceId,
        actorId,
        'ATTENDANCE',
        activeBreak.attendanceRecordId,
        {
          attendanceRecordId: activeBreak.attendanceRecordId,
          employeeId: emp.id,
          userId: actorId,
          departmentId: emp.departmentId ?? null,
          branchId: emp.branchId ?? null,
          durationMinutes,
          method: method.toUpperCase(),
          occurredAt: now.toISOString(),
        },
        txClient,
      );
      return { ...closed, liveState: 'WORKING' };
    });
  }

  async upsertManualAttendance(
    actorId: string,
    workspaceId: string,
    dto: ManualAttendanceDto,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_EDIT, { workspaceId });
    await this.assertMethodAllowed(workspaceId, 'MANUAL');
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_corrections');
    }
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_EDIT, {
      workspaceId,
    });
    const scopeSets = await this.resolveVisibleScopeSets(actorId, workspaceId, scope);

    const employee = await this.resolveTargetEmployee(workspaceId, {
      employeeId: dto.employeeId,
      userId: dto.userId,
    });

    this.assertEmployeeWithinVisibleScope(scopeSets, employee, 'You cannot modify attendance outside your scope.');

    const dateKey = dto.date.slice(0, 10);
    const date = this.normalizeDateUtc(dateKey);
    const manualPolicy = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, employee, date);
    if (manualPolicy.manualEntryMode === 'PROHIBITED') {
      throw new ForbiddenException({
        code: 'MANUAL_ENTRY_PROHIBITED_BY_POLICY',
        message: `Manual attendance entry is prohibited by policy "${manualPolicy.policyName || manualPolicy.policyCode || 'Effective Policy'}".`,
      });
    }
    const checkInInput = dto.checkInAt ? new Date(dto.checkInAt) : undefined;
    const checkOutInput = dto.checkOutAt ? new Date(dto.checkOutAt) : undefined;
    if (checkInInput && checkOutInput && checkOutInput.getTime() <= checkInInput.getTime()) {
      throw new BadRequestException({
        code: 'INVALID_TIME_RANGE',
        message: 'Check-out timestamp must be later than check-in timestamp.',
      });
    }

    const gate = await this.operations?.evaluateDirectChange(actorId, workspaceId, 'MANUAL', employee, dateKey, { reason: dto.notes });
    if (gate?.requiresApproval) {
      // Same policy, same approval request as the manual entry screen: this older endpoint is no way around it
      return this.operations!.submitManualAttendanceV3(actorId, workspaceId, {
        employeeId: employee.id,
        date: dateKey,
        status: dto.status,
        checkInAt: dto.checkInAt,
        checkOutAt: dto.checkOutAt,
        workMode: dto.workMode,
        notes: dto.notes,
      } as any);
    }

    const txOutcome = await this.runWithEmployeeLock(workspaceId, employee.id, async (txDb, txClient) => {
      const existing = await txDb.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date } },
      });

      const checkInDate = checkInInput ?? existing?.checkInAt ?? null;
      const checkOutDate = checkOutInput ?? existing?.checkOutAt ?? null;

      const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, dateKey, txClient, {
        employeeId: employee.id,
      });
      if (existing?.payrollLockedAt || (existing as any)?.periodLockedAt || lockedPeriod) {
        const lockRes = await this.reconciliation.recalculateEmployeeDay(workspaceId, employee.id, dateKey, {
          actorId,
          overrideCheckInAt: checkInDate,
          overrideCheckOutAt: checkOutDate,
          regularized: true,
          reason: dto.notes || `Manual attendance override on locked payroll period (${dateKey})`,
          prismaTx: txClient,
        });
        return { locked: true, record: lockRes?.record || existing };
      }

      const record = await txDb.attendanceRecord.upsert({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date } },
        create: {
          workspaceId,
          employeeId: employee.id,
          userId: employee.userId,
          date,
          status: dto.status,
          workMode: dto.workMode || employee.workMode || 'ON_SITE',
          source: 'MANUAL',
          rawSource: 'MANUAL',
          checkInAt: checkInDate,
          checkOutAt: checkOutDate,
          rawCheckInAt: checkInDate,
          rawCheckOutAt: checkOutDate,
          workMinutes: dto.workMinutes || 0,
          payableUnits: dto.status === 'ABSENT' ? 0 : dto.status === 'HALF_DAY' ? 0.5 : 1,
          notes: dto.notes,
          approvedById: actorId,
          approvedAt: new Date(),
        },
        update: {
          status: dto.status,
          ...(dto.workMode !== undefined ? { workMode: dto.workMode } : {}),
          checkInAt: dto.checkInAt ? new Date(dto.checkInAt) : undefined,
          checkOutAt: dto.checkOutAt ? new Date(dto.checkOutAt) : undefined,
          workMinutes: dto.workMinutes !== undefined ? dto.workMinutes : undefined,
          notes: dto.notes,
          approvedById: actorId,
          approvedAt: new Date(),
        },
      });

      const finalRes =
        dto.checkInAt || dto.checkOutAt || dto.status === 'PRESENT' || dto.status === 'REMOTE'
          ? await this.reconciliation.recalculateEmployeeDay(workspaceId, employee.id, dateKey, {
            actorId,
            overrideCheckInAt: checkInDate,
            overrideCheckOutAt: checkOutDate,
            regularized: true,
            prismaTx: txClient,
          })
          : null;

      await this.appendPunchEvent(
        {
          workspaceId,
          employeeId: employee.id,
          userId: employee.userId,
          attendanceRecordId: finalRes?.record?.id || record.id,
          eventType: 'MANUAL_ADJUSTMENT',
          method: 'MANUAL',
          workMode: dto.workMode || employee.workMode || 'ON_SITE',
          occurredAt: new Date(),
          dateKey,
          rawPayload: { status: dto.status, checkInAt: dto.checkInAt, checkOutAt: dto.checkOutAt, notes: dto.notes },
          createdById: actorId,
        },
        txDb,
        Boolean(txClient),
      );

      return { locked: false, record: finalRes?.record || record };
    });

    if (!txOutcome.locked && txOutcome.record) {
      await this.audit.logEvent({
        userId: actorId,
        workspaceId,
        action: 'attendance.manual_updated',
        resourceType: 'attendance_record',
        resourceId: txOutcome.record.id,
        newValues: { employeeId: employee.id, targetUserId: employee.userId, status: dto.status, date: date.toISOString() },
      });
      await this.emitAttendanceOutbox('attendance.manual_updated', workspaceId, actorId, 'ATTENDANCE_RECORD', txOutcome.record.id, {
        attendanceRecordId: txOutcome.record.id,
        employeeId: employee.id,
        userId: employee.userId ?? null,
        departmentId: employee.departmentId ?? null,
        branchId: employee.branchId ?? null,
        status: dto.status,
        dateKey,
      });
    }

    return txOutcome.record ? this.withLiveState(txOutcome.record) : null;
  }

  async approveAttendance(actorId: string, workspaceId: string, recordId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
    }
    const scope =
      typeof (this.authz as any).getEffectiveScope === 'function'
        ? await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId })
        : PermissionScope.NO_ACCESS;
    const scopeSets = await this.resolveVisibleScopeSets(actorId, workspaceId, scope);

    const record = await this.prisma.attendanceRecord.findFirst({
      where: { id: recordId, workspaceId },
    });
    if (!record) throw new NotFoundException('Attendance record not found.');

    this.assertEmployeeWithinVisibleScope(
      scopeSets,
      { id: record.employeeId, userId: record.userId },
      'You cannot approve attendance outside your authorized reporting or department scope.',
    );
    await this.assertNotOwnRecord(actorId, workspaceId, record, 'You cannot approve your own attendance.');

    const openReviews =
      typeof (this.prisma as any).attendanceVerificationReview?.findMany === 'function'
        ? await this.prisma.attendanceVerificationReview.findMany({
            where: { workspaceId, attendanceRecordId: record.id, status: { in: OPEN_REVIEW_STATUSES } },
            select: { id: true },
          })
        : [];
    if (openReviews.length > 0) {
      // Flagged evidence goes through its own review and its own approval workflow
      if (!this.verification) {
        throw new ConflictException({ code: 'VERIFICATION_REVIEW_PENDING', message: 'Decide the open verification review first.' });
      }
      for (const review of openReviews) {
        const decided = await this.verification.decideVerificationReview(actorId, workspaceId, review.id, {
          decision: 'APPROVE',
          reason: 'Approved with the attendance record.',
        });
        if (decided?.status !== 'APPROVED') {
          throw new ConflictException({
            code: 'APPROVAL_PENDING',
            message: 'Your approval was recorded. Another approver still has to decide the verification review.',
          });
        }
      }
    }

    const updated = await this.runWithEmployeeLock(workspaceId, record.employeeId, async (txDb, txClient) => {
      const fresh = await txDb.attendanceRecord.findFirst({
        where: { id: recordId, workspaceId },
      });
      if (!fresh) throw new NotFoundException('Attendance record not found.');

      const dk = fresh.date.toISOString().slice(0, 10);
      const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, dk, txClient, {
        employeeId: fresh.employeeId,
      });
      if (fresh.payrollLockedAt || (fresh as any).periodLockedAt || lockedPeriod) {
        throw new ConflictException({
          code: fresh.payrollLockedAt ? 'PAYROLL_PERIOD_LOCKED' : 'ATTENDANCE_PERIOD_LOCKED',
          message: 'Cannot approve attendance in a locked attendance or payroll period.',
        });
      }

      return txDb.attendanceRecord.update({
        where: { id: recordId },
        data: {
          approvedById: actorId,
          approvedAt: new Date(),
          verificationReviewedById: actorId,
          verificationReviewedAt: new Date(),
          ...(fresh.verificationStatus === 'FLAGGED' || fresh.verificationStatus === 'REVIEW_REQUIRED' || fresh.verificationStatus === 'PENDING'
            ? { verificationStatus: 'VERIFIED' }
            : {}),
        },
      });
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.approved',
      resourceType: 'attendance_record',
      resourceId: recordId,
    });

    return updated;
  }

  /** Deciding about yourself is blocked by default; a workspace may switch that off in its maker-checker policy. */
  private async assertNotOwnRecord(
    actorId: string,
    workspaceId: string,
    record: { employeeId: string; userId: string | null; date: Date },
    message: string,
  ) {
    let ownerUserId = record.userId;
    if (!ownerUserId) {
      const emp = await this.prisma.employee.findFirst({ where: { id: record.employeeId, workspaceId }, select: { userId: true } });
      ownerUserId = emp?.userId ?? null;
    }
    if (ownerUserId !== actorId) return;
    const settings = await this.reconciliation.getAttendanceSettings(workspaceId);
    if (normalizeMakerCheckerConfig((settings as any)?.makerChecker).blockSelfApproval) {
      throw new ForbiddenException({ code: 'SELF_APPROVAL_DISALLOWED', message });
    }
  }

  async resolveDiscrepancy(
    actorId: string,
    workspaceId: string,
    recordId: string,
    dto: ResolveDiscrepancyDto,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
    }
    const scope =
      typeof (this.authz as any).getEffectiveScope === 'function'
        ? await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId })
        : PermissionScope.NO_ACCESS;
    const scopeSets = await this.resolveVisibleScopeSets(actorId, workspaceId, scope);

    const record = await this.prisma.attendanceRecord.findFirst({
      where: { id: recordId, workspaceId },
    });
    if (!record) throw new NotFoundException('Attendance record not found.');

    this.assertEmployeeWithinVisibleScope(
      scopeSets,
      { id: record.employeeId, userId: record.userId },
      'You cannot resolve attendance discrepancies outside your authorized reporting or department scope.',
    );
    await this.assertNotOwnRecord(actorId, workspaceId, record, 'You cannot resolve a discrepancy in your own attendance.');

    const discDateKey = record.date.toISOString().slice(0, 10);
    const changesTimes = Boolean(dto.checkInAt || dto.checkOutAt);
    const inAt = dto.checkInAt ? new Date(dto.checkInAt) : record.checkInAt;
    const outAt = dto.checkOutAt ? new Date(dto.checkOutAt) : record.checkOutAt;
    if (inAt && outAt && outAt.getTime() <= inAt.getTime()) {
      throw new BadRequestException({ code: 'INVALID_TIME_RANGE', message: 'Check-out must be later than check-in.' });
    }
    if (record.discrepancyCode === 'MISSING_PUNCH' && dto.resolutionStatus === 'RESOLVED' && (!inAt || !outAt)) {
      // "Resolved" without a time would leave a day that nobody can calculate and the employee still checked in
      throw new BadRequestException({
        code: 'PUNCH_TIME_REQUIRED',
        message: `Enter the missing ${!inAt ? 'check-in' : 'check-out'} time, or waive the discrepancy.`,
        missing: !inAt ? 'CHECK_IN' : 'CHECK_OUT',
      });
    }
    if (changesTimes && this.operations) {
      const gate = await this.operations.evaluateDirectChange(
        actorId,
        workspaceId,
        'MISSING_PUNCH',
        { id: record.employeeId, userId: record.userId },
        discDateKey,
        { reason: dto.note },
      );
      if (gate.requiresApproval) {
        return this.operations.resolveMissingPunch(actorId, workspaceId, record.id, {
          action: 'SUBMIT_REGULARIZATION',
          checkInAt: dto.checkInAt,
          checkOutAt: dto.checkOutAt,
          note: dto.note,
        });
      }
    }
    const resolvedRecord = await this.runWithEmployeeLock(workspaceId, record.employeeId, async (txDb, txClient) => {
      const fresh = await txDb.attendanceRecord.findUnique({ where: { id: record.id } });
      if (!fresh) throw new NotFoundException('Attendance record not found.');
      const discLockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, discDateKey, txClient, {
        employeeId: fresh.employeeId,
      });
      const discLocked = Boolean(fresh.payrollLockedAt || (fresh as any).periodLockedAt || discLockedPeriod);

      if (discLocked) {
        await this.reconciliation.recalculateEmployeeDay(
          workspaceId,
          fresh.employeeId,
          discDateKey,
          {
            actorId,
            overrideCheckInAt: dto.checkInAt ? new Date(dto.checkInAt) : undefined,
            overrideCheckOutAt: dto.checkOutAt ? new Date(dto.checkOutAt) : undefined,
            regularized: true,
            reason: `Discrepancy ${fresh.discrepancyCode || ''} ${dto.resolutionStatus}: ${dto.note}`,
            prismaTx: txClient,
          },
        );
      }

      await txDb.attendanceRecord.update({
        where: { id: fresh.id },
        data: {
          discrepancyStatus: dto.resolutionStatus,
          discrepancyResolutionNote: dto.note,
          resolvedById: actorId,
          resolvedAt: new Date(),
          ...(dto.checkInAt && !discLocked ? { checkInAt: new Date(dto.checkInAt) } : {}),
          ...(dto.checkOutAt && !discLocked ? { checkOutAt: new Date(dto.checkOutAt) } : {}),
        },
      });

      if (!discLocked) {
        if (dto.checkOutAt) {
          await txDb.attendanceSession.updateMany({
            where: { workspaceId, attendanceRecordId: fresh.id, endedAt: null },
            data: { endedAt: new Date(dto.checkOutAt) },
          });
        }
        const recalc = await this.reconciliation.recalculateEmployeeDay(
          workspaceId,
          fresh.employeeId,
          discDateKey,
          {
            actorId,
            overrideCheckInAt: dto.checkInAt ? new Date(dto.checkInAt) : undefined,
            overrideCheckOutAt: dto.checkOutAt ? new Date(dto.checkOutAt) : undefined,
            regularized: true,
            prismaTx: txClient,
          },
        );
        if (fresh.discrepancyCode === 'MISSING_PUNCH' && recalc?.record && !recalc.record.checkOutAt) {
          // Waived without a time: the decision has to stay on the record, or the next recalculation reports the day again
          return txDb.attendanceRecord.update({
            where: { id: fresh.id },
            data: {
              discrepancyCode: 'MISSING_PUNCH',
              discrepancyStatus: dto.resolutionStatus,
              discrepancyResolutionNote: dto.note,
              resolvedById: actorId,
              resolvedAt: new Date(),
            },
            include: { shift: true, sessions: { orderBy: { startedAt: 'asc' } } },
          });
        }
        return recalc?.record || fresh;
      }

      return txDb.attendanceRecord.findUnique({
        where: { id: fresh.id },
        include: { shift: true, sessions: { orderBy: { startedAt: 'asc' } } },
      });
    });

    if (resolvedRecord) {
      await this.emitAttendanceOutbox(
        'attendance.exception.resolved',
        workspaceId,
        actorId,
        'ATTENDANCE_RECORD',
        resolvedRecord.id,
        {
          attendanceRecordId: resolvedRecord.id,
          employeeId: resolvedRecord.employeeId,
          userId: resolvedRecord.userId ?? null,
          resolutionStatus: dto.resolutionStatus,
          discrepancyCode: resolvedRecord.discrepancyCode ?? null,
        },
      );
    }

    return resolvedRecord ? this.withLiveState(resolvedRecord) : resolvedRecord;
  }

  async getAttendanceSettings(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const settings = await this.reconciliation.getAttendanceSettings(workspaceId);
    const [settingsGrant, operationsGrant] = await Promise.all([
      findAttendanceGrant(this.authz, actorId, workspaceId, 'settings'),
      findAttendanceGrant(this.authz, actorId, workspaceId, 'operations'),
    ]);
    if (settingsGrant || operationsGrant) return settings;
    // Employees need the rules that apply to their punches, not how the workspace detects misuse
    return {
      ...settings,
      allowedNetworkCidrs: [],
      branchNetworkCidrs: {},
      riskPolicy: undefined,
      locationPolicy: { ...settings.locationPolicy, coordinateViewerRoles: [] },
    };
  }

  async updateAttendanceSettings(actorId: string, workspaceId: string, dto: UpdateAttendanceSettingsDto) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'settings', { workspaceWide: true });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
    }
    const previous = await this.reconciliation.getAttendanceSettings(workspaceId).catch(() => null);
    const updated = await this.reconciliation.updateAttendanceSettings(actorId, workspaceId, {
      ...dto,
      syncHrmsPolicy: true,
    });
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.settings_updated',
      resourceType: 'workspace_settings',
      resourceId: workspaceId,
      previousValues: previous
        ? {
            allowedMethods: previous.allowedMethods,
            offlineMaxAgeHours: previous.offlineMaxAgeHours,
            selfieRetentionDays: previous.selfieRetentionDays,
            deviceTrustMode: previous.deviceTrustMode,
            mockLocationPolicy: previous.mockLocationPolicy,
            locationPolicy: previous.locationPolicy,
          }
        : undefined,
      newValues: dto as unknown as Record<string, unknown>,
    });
    return updated;
  }

  async getAttendancePrivacyOverview(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const [settings, consentRow, locCfg, unpurgedPunchCount, lastPurgedPunch] = await Promise.all([
      this.reconciliation.getAttendanceSettings(workspaceId),
      this.prisma.locationConsent.findUnique({ where: { workspaceId_userId: { workspaceId, userId: actorId } } }),
      this.prisma.locationWorkspaceConfig.findUnique({
        where: { workspaceId },
        select: { disclosureVersion: true, disclosureText: true },
      }),
      (this.prisma as any).attendancePunchEvent?.count
        ? (this.prisma as any).attendancePunchEvent
          .count({
            where: { workspaceId, locationPurgedAt: null, locationData: { not: Prisma.JsonNull } },
          })
          .catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).attendancePunchEvent?.findFirst
        ? (this.prisma as any).attendancePunchEvent
          .findFirst({
            where: { workspaceId, locationPurgedAt: { not: null } },
            orderBy: { locationPurgedAt: 'desc' },
            select: { locationPurgedAt: true },
          })
          .catch(() => null)
        : Promise.resolve(null),
    ]);
    const canViewCoordinates = await this.canViewRawCoordinates(actorId, workspaceId, settings.locationPolicy);
    const evidenceGrant = await findAttendanceGrant(this.authz, actorId, workspaceId, 'evidenceManage');
    const seesWorkspaceTotals = evidenceGrant?.scope === PermissionScope.ALL;
    return {
      locationPolicy: seesWorkspaceTotals ? settings.locationPolicy : { ...settings.locationPolicy, coordinateViewerRoles: [] },
      platformPolicy: settings.platformPolicy,
      canViewCoordinates,
      myConsent: {
        status: consentRow?.status || 'NONE',
        disclosureVersion: consentRow?.disclosureVersion ?? null,
        decidedAt: consentRow?.decidedAt?.toISOString() ?? null,
      },
      disclosure: {
        version: locCfg?.disclosureVersion ?? 1,
        text:
          locCfg?.disclosureText ||
          'Location coordinates captured during attendance check-in/check-out are used strictly for workplace verification according to your workspace retention policy.',
      },
      unpurgedCoordinatesCount: seesWorkspaceTotals ? unpurgedPunchCount : null,
      lastPurgedAt: seesWorkspaceTotals ? lastPurgedPunch?.locationPurgedAt ?? null : null,
      canPurgeEvidence: seesWorkspaceTotals,
    };
  }

  async updateMyLocationConsent(actorId: string, workspaceId: string, granted: boolean, note?: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    const locCfg = await this.prisma.locationWorkspaceConfig.findUnique({
      where: { workspaceId },
      select: { disclosureVersion: true },
    });
    const version = locCfg?.disclosureVersion ?? 1;
    const now = new Date();
    const consent = await this.prisma.locationConsent.upsert({
      where: { workspaceId_userId: { workspaceId, userId: actorId } },
      create: {
        workspaceId,
        userId: actorId,
        status: granted ? 'GRANTED' : 'WITHDRAWN',
        disclosureVersion: version,
        decidedAt: now,
      },
      update: {
        status: granted ? 'GRANTED' : 'WITHDRAWN',
        disclosureVersion: version,
        decidedAt: now,
      },
    });
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: granted ? 'attendance.location_consent_granted' : 'attendance.location_consent_withdrawn',
      resourceType: 'location_consent',
      resourceId: consent.id,
      newValues: { status: consent.status, disclosureVersion: version, note: note?.trim() || null },
    });
    return consent;
  }

  async purgeExpiredLocationData(actorId: string, workspaceId: string) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'evidenceManage', { workspaceWide: true });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
    }
    if (typeof (this.prisma as any).workspaceDataRetentionSetting?.findUnique === 'function') {
      const hold = await this.prisma.workspaceDataRetentionSetting
        .findUnique({ where: { workspaceId }, select: { legalHold: true } })
        .catch(() => null);
      if (hold?.legalHold) {
        throw new ConflictException({
          code: 'LEGAL_HOLD_ACTIVE',
          message: 'Workspace data retention is paused under an active legal hold. Nothing was purged.',
        });
      }
    }
    const settings = await this.reconciliation.getAttendanceSettings(workspaceId);
    const retentionDays = settings.locationPolicy.retentionDays;
    if (!Number.isFinite(retentionDays) || retentionDays < 1) {
      throw new ConflictException({ code: 'INVALID_RETENTION_POLICY', message: 'The location retention period is not valid. Nothing was deleted.' });
    }
    const now = new Date();
    const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
    const openReviews =
      typeof (this.prisma as any).attendanceVerificationReview?.findMany === 'function'
        ? await this.prisma.attendanceVerificationReview
            .findMany({
              where: { workspaceId, status: { in: ['PENDING', 'MORE_EVIDENCE_REQUESTED', 'APPEALED'] } },
              select: { attendanceRecordId: true },
            })
            .catch(() => [])
        : [];
    const heldRecordIds = [...new Set(openReviews.map((r: any) => r.attendanceRecordId).filter(Boolean))];
    const openAttRequests =
      typeof (this.prisma as any).hrmsWorkforceRequest?.findMany === 'function'
        ? await (this.prisma as any).hrmsWorkforceRequest
            .findMany({
              where: {
                workspaceId,
                requestType: { startsWith: 'ATTENDANCE_' },
                status: { in: ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'] },
                targetDate: { not: null },
              },
              select: { employeeId: true, targetDate: true },
            })
            .catch(() => [])
        : [];
    if (openAttRequests.length && typeof (this.prisma as any).attendanceRecord?.findMany === 'function') {
      const matchingAtt = await this.prisma.attendanceRecord
        .findMany({
          where: {
            workspaceId,
            OR: openAttRequests.map((req: any) => ({
              employeeId: req.employeeId,
              date: req.targetDate,
            })),
          },
          select: { id: true },
        })
        .catch(() => []);
      for (const rec of matchingAtt) {
        if (!heldRecordIds.includes(rec.id)) heldRecordIds.push(rec.id);
      }
    }
    const [punchRes, stampRes] = await Promise.all([
      (this.prisma as any).attendancePunchEvent?.updateMany
        ? (this.prisma as any).attendancePunchEvent
          .updateMany({
            where: {
              workspaceId,
              occurredAt: { lt: cutoff },
              locationPurgedAt: null,
              locationData: { not: Prisma.JsonNull },
              ...(heldRecordIds.length ? { NOT: { attendanceRecordId: { in: heldRecordIds } } } : {}),
            },
            data: { locationData: Prisma.JsonNull, locationPurgedAt: now },
          })
          .catch(() => ({ count: 0 }))
        : Promise.resolve({ count: 0 }),
      this.prisma.locationAttendanceStamp.updateMany({
        where: {
          workspaceId,
          recordedAt: { lt: cutoff },
          coordinatesPurgedAt: null,
          ...(heldRecordIds.length ? { attendanceRecordId: { notIn: heldRecordIds } } : {}),
        },
        data: { latitude: null, longitude: null, accuracyMeters: null, coordinatesPurgedAt: now },
      }),
    ]);
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.locations_purged',
      resourceType: 'workspace_settings',
      resourceId: workspaceId,
      newValues: {
        retentionDays,
        cutoff: cutoff.toISOString(),
        punchEventsPurged: punchRes.count || 0,
        stampsPurged: stampRes.count || 0,
      },
    });
    return {
      retentionDays,
      cutoff: cutoff.toISOString(),
      punchEventsPurged: punchRes.count || 0,
      stampsPurged: stampRes.count || 0,
    };
  }

  /**
   * Lists unified attendance regularization / correction requests (shared with HRMS workforce requests).
   */
  async listCorrections(
    actorId: string,
    workspaceId: string,
    query?: { status?: string; employeeId?: string },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    const scopeSets = await this.resolveVisibleScopeSets(actorId, workspaceId, scope);
    if (scopeSets.visibleEmployeeIds && scopeSets.visibleEmployeeIds.length === 0) return [];
    if (query?.employeeId && scopeSets.visibleEmployeeIds !== null && !scopeSets.visibleEmployeeIds.includes(query.employeeId)) {
      throw new ForbiddenException({ code: 'ATTENDANCE_SCOPE_FORBIDDEN', message: 'You cannot inspect corrections outside your authorized scope.' });
    }

    return this.prisma.hrmsWorkforceRequest.findMany({
      where: {
        workspaceId,
        requestType: 'ATTENDANCE_REGULARIZATION',
        ...(query?.status && query.status !== 'ALL' ? { status: query.status.toUpperCase() } : {}),
        ...(query?.employeeId ? { employeeId: query.employeeId } : {}),
        ...(scopeSets.visibleEmployeeIds !== null && !query?.employeeId ? { employeeId: { in: scopeSets.visibleEmployeeIds } } : {}),
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            designation: true,
            department: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 150,
    });
  }

  /**
   * Submits an attendance regularization/correction request through the unified ApprovalEngineService
   * & HrmsWorkforceRequest ledger so Attendance-only and HRMS+Attendance workspaces share one pipeline.
   */
  async submitCorrection(actorId: string, workspaceId: string, dto: CreateAttendanceCorrectionDto) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_corrections');
    }
    const ownEmp = await this.ensureEmployeeRecord(workspaceId, actorId);
    let emp = ownEmp;
    if (dto.employeeId && dto.employeeId !== ownEmp.id) {
      await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_EDIT, { workspaceId });
      const editScope = await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_EDIT, { workspaceId });
      const scopeSets = await this.resolveVisibleScopeSets(actorId, workspaceId, editScope);
      emp = await this.resolveTargetEmployee(workspaceId, { employeeId: dto.employeeId });
      this.assertEmployeeWithinVisibleScope(scopeSets, emp, 'You cannot submit regularization requests for employees outside your scope.');
    }

    if (dto.requestedCheckInAt && dto.requestedCheckOutAt) {
      const inMs = new Date(dto.requestedCheckInAt).getTime();
      const outMs = new Date(dto.requestedCheckOutAt).getTime();
      if (!Number.isFinite(inMs) || !Number.isFinite(outMs) || outMs <= inMs) {
        throw new BadRequestException({
          code: 'INVALID_TIME_RANGE',
          message: 'Requested check-out time must be later than requested check-in time.',
        });
      }
    }

    for (const requested of [dto.requestedCheckInAt, dto.requestedCheckOutAt]) {
      if (requested && new Date(requested).getTime() > Date.now()) {
        throw new BadRequestException({ code: 'INVALID_PUNCH_TIME', message: 'A punch time cannot be in the future.' });
      }
    }

    const targetDateKey = dto.targetDate.slice(0, 10);
    const targetDate = this.normalizeDateUtc(targetDateKey);
    const regPolicy = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, targetDate);

    const isSelfSubmission = !dto.employeeId || dto.employeeId === ownEmp.id;
    if (isSelfSubmission && regPolicy.regularizationSubmissionWindowDays != null) {
      const wsDateNow = await this.getWorkspaceTodayDateUtc(workspaceId);
      const diffDays = Math.floor((wsDateNow.dateUtc.getTime() - targetDate.getTime()) / 86_400_000);
      if (diffDays > regPolicy.regularizationSubmissionWindowDays) {
        throw new ForbiddenException({
          code: 'REGULARIZATION_DEADLINE_EXCEEDED',
          message: `Regularization requests must be submitted within ${regPolicy.regularizationSubmissionWindowDays} day(s) of the attendance date.`,
        });
      }
    }
    if (regPolicy.regularizationRequireEvidence && !dto.attachmentAssetId && !dto.proofUrl) {
      throw new BadRequestException({
        code: 'REGULARIZATION_EVIDENCE_REQUIRED',
        message: 'Supporting proof (attachment or proof link) is required by your effective attendance policy.',
      });
    }

    const requestedCategory = (dto.correctionCategory || 'GENERAL').trim().toUpperCase();
    const trimmedIdempotencyKey = dto.idempotencyKey?.trim() || null;
    const requestedWorkMode = dto.workMode || emp.workMode || 'ON_SITE';
    const previewSnapshot = await this.reconciliation
      .previewEmployeeDay(workspaceId, emp.id, targetDateKey, {
        overrideCheckInAt: dto.requestedCheckInAt ? new Date(dto.requestedCheckInAt) : undefined,
        overrideCheckOutAt: dto.requestedCheckOutAt ? new Date(dto.requestedCheckOutAt) : undefined,
        overrideWorkMode: requestedWorkMode,
        regularized: true,
      })
      .catch(() => null);
    const mcCfg = (regPolicy as any)?.makerChecker || {};

    const txResult = await this.runWithEmployeeLock(workspaceId, emp.id, async (txDb) => {
      if (trimmedIdempotencyKey) {
        const recentReqs = await txDb.hrmsWorkforceRequest.findMany({
          where: {
            workspaceId,
            employeeId: emp.id,
            requestType: 'ATTENDANCE_REGULARIZATION',
            status: { notIn: ['CANCELLED', 'WITHDRAWN', 'EXPIRED'] },
          },
          include: { employee: { select: { id: true, fullName: true, employeeCode: true } } },
          orderBy: { createdAt: 'desc' },
          take: 50,
        });
        const idempHit = recentReqs.find(
          (r) => String((r.payload as any)?.idempotencyKey || '') === trimmedIdempotencyKey,
        );
        if (idempHit) {
          const hitDateKey = idempHit.targetDate ? idempHit.targetDate.toISOString().slice(0, 10) : null;
          const hitPayload = (idempHit.payload as any) || {};
          const sameIn = (hitPayload.checkInAt || null) === (dto.requestedCheckInAt || null);
          const sameOut = (hitPayload.checkOutAt || null) === (dto.requestedCheckOutAt || null);
          const sameMode = (idempHit.workMode || emp.workMode || 'ON_SITE') === requestedWorkMode;
          if (hitDateKey !== targetDateKey || !sameIn || !sameOut || !sameMode) {
            throw new ConflictException({
              code: 'IDEMPOTENCY_KEY_CONFLICT',
              message: 'Idempotency key already used for a different attendance correction payload.',
            });
          }
          return { deduplicated: true, row: idempHit };
        }
      }

      if (regPolicy.maxRegularizationRequestsPerMonth != null && isSelfSubmission) {
        const wsDateNow = await this.getWorkspaceTodayDateUtc(workspaceId);
        const monthStart = localDateTimeInTzToUtc(`${wsDateNow.dateKey.slice(0, 7)}-01`, '00:00', wsDateNow.timezone);
        const usedThisMonth = await txDb.hrmsWorkforceRequest.count({
          where: {
            workspaceId,
            employeeId: emp.id,
            requestType: 'ATTENDANCE_REGULARIZATION',
            status: { in: ['PENDING', 'IN_REVIEW', 'APPROVED'] },
            createdAt: { gte: monthStart },
          },
        });
        if (usedThisMonth >= regPolicy.maxRegularizationRequestsPerMonth) {
          throw new ConflictException({
            code: 'REGULARIZATION_MONTHLY_QUOTA_EXCEEDED',
            message: `Monthly regularization limit (${regPolicy.maxRegularizationRequestsPerMonth}) reached under your attendance policy.`,
          });
        }
      }

      const day = await txDb.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: targetDate } },
        include: { sessions: { orderBy: { startedAt: 'asc' } } },
      });
      if (dto.requestedCheckOutAt && !dto.requestedCheckInAt && day?.checkInAt) {
        if (new Date(dto.requestedCheckOutAt).getTime() <= new Date(day.checkInAt).getTime()) {
          throw new BadRequestException({
            code: 'INVALID_TIME_RANGE',
            message: 'Requested check-out time must be later than existing check-in time.',
          });
        }
      }
      if (dto.requestedCheckInAt && !dto.requestedCheckOutAt && day?.checkOutAt) {
        if (new Date(day.checkOutAt).getTime() <= new Date(dto.requestedCheckInAt).getTime()) {
          throw new BadRequestException({
            code: 'INVALID_TIME_RANGE',
            message: 'Requested check-in time must be earlier than existing check-out time.',
          });
        }
      }
      if (day && this.withLiveState(day).liveState === 'MISSING_PUNCH') {
        // Approving a request without the time would close the day with a number nobody stated
        const missing = !day.checkInAt && !dto.requestedCheckInAt ? 'CHECK_IN' : !day.checkOutAt && !dto.requestedCheckOutAt ? 'CHECK_OUT' : null;
        if (missing) {
          throw new BadRequestException({
            code: 'PUNCH_TIME_REQUIRED',
            message: `Enter the missing ${missing === 'CHECK_IN' ? 'check-in' : 'check-out'} time for ${targetDateKey}.`,
            missing,
          });
        }
      }

      const existingPendingCorrections = await txDb.hrmsWorkforceRequest.findMany({
        where: {
          workspaceId,
          employeeId: emp.id,
          requestType: 'ATTENDANCE_REGULARIZATION',
          status: { in: ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'] },
          targetDate,
        },
        select: { id: true, payload: true },
      });
      const hasDuplicateIssue = existingPendingCorrections.some((existingReq) => {
        const existingCategory = String((existingReq.payload as any)?.correctionCategory || 'GENERAL')
          .trim()
          .toUpperCase();
        return (
          existingCategory === requestedCategory ||
          existingCategory === 'GENERAL' ||
          requestedCategory === 'GENERAL'
        );
      });
      if (hasDuplicateIssue) {
        throw new ConflictException({
          code: 'DUPLICATE_CORRECTION_REQUEST',
          message: `An unresolved regularization request already exists for ${targetDateKey}.`,
        });
      }

      const createdRow = await (txDb.hrmsWorkforceRequest as any).create({
        data: {
          workspaceId,
          employeeId: emp.id,
          userId: emp.userId || actorId,
          requestType: 'ATTENDANCE_REGULARIZATION',
          title: dto.title?.trim() || `Attendance Regularization (${targetDateKey})`,
          targetDate,
          workMode: requestedWorkMode,
          beforeSnapshot: previewSnapshot?.diff?.before || null,
          afterSnapshot: previewSnapshot?.diff?.after || null,
          snapshotHash: previewSnapshot?.existingSnapshotHash || computeAttendanceStateHash(day || null),
          evidenceUrls: dto.proofUrl ? [dto.proofUrl] : [],
          attachmentAssetId: dto.attachmentAssetId || null,
          slaDueAt: new Date(Date.now() + Number(mcCfg.slaDeadlineHours ?? 48) * 3600_000),
          payload: {
            checkInAt: dto.requestedCheckInAt || null,
            checkOutAt: dto.requestedCheckOutAt || null,
            attachmentAssetId: dto.attachmentAssetId || null,
            proofUrl: dto.proofUrl || null,
            correctionCategory: requestedCategory,
            submittedByUserId: actorId,
            idempotencyKey: trimmedIdempotencyKey,
            source: 'ATTENDANCE_MODULE',
          } as Prisma.InputJsonValue,
          reason: dto.reason.trim(),
          status: 'PENDING',
        },
      });
      return { deduplicated: false, row: createdRow };
    });

    if (txResult.deduplicated) {
      return txResult.row;
    }
    const row = txResult.row;

    try {
      const definition = buildConditionalApprovalDefinition({
        chainConfig: { defaultChain: ['REPORTING_MANAGER', 'HR_MANAGER'] },
        hasApproverCandidates: {
          reportingManager: Boolean(emp.reportingManagerId || emp.primaryManagerEmployeeId),
          departmentHead: Boolean(emp.departmentId),
        },
        entityType: 'HRMS_ATTENDANCE_REGULARIZATION',
        entityId: row.id,
      });
      const appReq = await this.approvalEngine?.submit(actorId, {
        workspaceId,
        checkpoint: 'STATUS',
        checkpointKey: `att_reg:${row.id}`,
        module: 'HRMS',
        entityType: 'HRMS_ATTENDANCE_REGULARIZATION',
        entityId: row.id,
        departmentId: emp.departmentId || null,
        title: row.title,
        remarks: row.reason || null,
        idempotencyKey: `att_reg:${row.id}`,
        pendingChange: {
          type: 'HRMS_WORKFORCE',
          entityType: 'HRMS_ATTENDANCE_REGULARIZATION',
          entityId: row.id,
        },
        selection: {
          definition,
          name: 'Attendance Regularization Approval',
          workflowId: null,
          versionId: null,
          version: 1,
          outcome: 'DEFAULT',
          reason: 'Attendance regularization approval chain',
          evaluations: [],
        },
        skipReadiness: true,
      });
      if (appReq) {
        await this.prisma.hrmsWorkforceRequest.update({
          where: { id: row.id },
          data: { approvalRequestId: appReq.id },
        });
      }
    } catch {
      // Direct HR/manager approval remains available even when Approval Rules aren't enabled
    }

    await this.notifications
      ?.dispatch({
        eventKey: 'hrms.workforce_request.requested',
        workspaceId,
        actorId,
        targetUserId: emp.reportingManagerId || emp.userId || actorId,
        resourceType: 'HRMS_WORKFORCE_REQUEST',
        resourceId: row.id,
        departmentId: emp.departmentId || null,
        variables: {
          user_name: emp.fullName,
          request_type: 'ATTENDANCE_REGULARIZATION',
          date_range: targetDateKey,
        },
      })
      .catch(() => null);

    this.emitAttendanceOutbox('attendance.regularization.requested', workspaceId, actorId, 'ATTENDANCE_REGULARIZATION', row.id, {
      requestId: row.id,
      employeeId: emp.id,
      employeeCode: emp.employeeCode,
      employeeName: emp.fullName,
      userId: emp.userId || actorId,
      departmentId: emp.departmentId ?? null,
      reportingManagerId: emp.reportingManagerId ?? null,
      targetDate: targetDateKey,
      workMode: row.workMode,
      reason: row.reason,
    });

    return this.prisma.hrmsWorkforceRequest.findUnique({
      where: { id: row.id },
      include: { employee: { select: { id: true, fullName: true, employeeCode: true } } },
    });
  }

  async decideCorrection(
    actorId: string,
    workspaceId: string,
    requestId: string,
    dto: DecideAttendanceCorrectionDto,
  ) {
    if (typeof (this.authz as any).invalidatePermissionCache === 'function') {
      (this.authz as any).invalidatePermissionCache(workspaceId, actorId, false);
    }
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_corrections');
    }
    const scope =
      typeof (this.authz as any).getEffectiveScope === 'function'
        ? await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId })
        : PermissionScope.NO_ACCESS;
    const scopeSets = await this.resolveVisibleScopeSets(actorId, workspaceId, scope);

    const req = await this.prisma.hrmsWorkforceRequest.findFirst({
      where: { id: requestId, workspaceId, requestType: 'ATTENDANCE_REGULARIZATION' },
      include: { employee: true },
    });
    if (!req) throw new NotFoundException('Attendance regularization request not found.');
    this.assertEmployeeWithinVisibleScope(
      scopeSets,
      { id: req.employeeId, userId: req.employee?.userId ?? req.userId },
      'You cannot approve or reject regularization requests outside your authorized scope.',
    );
    if (req.status === 'CHANGES_REQUESTED') {
      throw new ConflictException({
        code: 'APPROVAL_AWAITING_RESUBMISSION',
        message: 'This request was sent back. It has to be submitted again before it can be decided.',
      });
    }
    if (!['PENDING', 'IN_REVIEW'].includes(req.status)) {
      return req;
    }

    const effPolicy = req.employee
      ? await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, req.employee, req.targetDate || new Date()).catch(() => null)
      : null;
    const blockSelf = (effPolicy as any)?.makerChecker?.blockSelfApproval !== false;
    if (blockSelf) {
      await assertNotRequestMaker(
        this.prisma,
        actorId,
        {
          workspaceId,
          userId: req.userId,
          employeeUserId: req.employee?.userId,
          payload: req.payload,
          approvalRequestId: req.approvalRequestId,
        },
        'Maker-checker policy prevents deciding your own attendance correction request.',
      );
    }

    if (dto.decision === 'APPROVE' && (req as any).snapshotHash && req.targetDate) {
      const targetDk = formatDateKeyInTz(req.targetDate, 'UTC');
      const liveRec = await this.prisma.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: req.employeeId, date: this.normalizeDateUtc(targetDk) } },
      }).catch(() => null);
      if (liveRec && computeAttendanceStateHash(liveRec) !== (req as any).snapshotHash) {
        await (this.prisma.hrmsWorkforceRequest as any).update({
          where: { id: req.id },
          data: { status: 'EXPIRED', reviewComment: 'Invalidated automatically (APPROVAL_STALE): attendance record changed after submission.' },
        });
        throw new ConflictException({
          code: 'APPROVAL_STALE',
          message: 'Underlying attendance record changed since submission. Please resubmit.',
        });
      }
    }

    const outcome =
      dto.decision === 'APPROVE'
        ? 'APPROVED'
        : dto.decision === 'REJECT'
          ? 'REJECTED'
          : 'CHANGES_REQUESTED';

    // Recovery support (CT-08): if linked ApprovalRequest already settled to the matching state while
    // HrmsWorkforceRequest is still PENDING/IN_REVIEW after a transient tx rollback, allow replay to finish applying.
    let existingLinkedStatus: string | null = null;
    if (req.approvalRequestId && (this.prisma as any).approvalRequest?.findUnique) {
      const existingLinked = await (this.prisma as any).approvalRequest
        .findUnique({ where: { id: req.approvalRequestId }, select: { status: true } })
        .catch(() => null);
      existingLinkedStatus = existingLinked?.status || null;
    }

    const alreadyMatchedTerminal =
      (existingLinkedStatus === 'APPROVED' && dto.decision === 'APPROVE') ||
      (existingLinkedStatus === 'REJECTED' && dto.decision === 'REJECT') ||
      (existingLinkedStatus === 'CHANGES_REQUESTED' && (dto.decision === 'REQUEST_CHANGES' || dto.decision === 'REQUEST_PROOF'));

    if (!alreadyMatchedTerminal) {
      // The approval engine has the final word: its refusals are never overridden here.
      const linked = await decideLinkedApproval(
        { prisma: this.prisma, engine: this.approvalEngine },
        { actorId, workspaceId, approvalRequestId: req.approvalRequestId, decision: dto.decision, comment: dto.comment },
      );
      if (linked.outcome === 'IN_REVIEW') {
        // This level is approved, the next one still has to decide: attendance stays as it is
        // It stays PENDING until the last level: month closing, payroll checks, counts and both apps look for that
        const waiting = await this.prisma.hrmsWorkforceRequest.update({
          where: { id: req.id },
          data: { status: 'PENDING', reviewComment: dto.comment || null },
        });
        return { ...waiting, status: 'IN_REVIEW' };
      }
    }

    const updated = await this.runWithEmployeeLock(workspaceId, req.employeeId, async (txDb, txClient) => {
      // Re-verify actor authority & active membership under lock against concurrent role/suspension revocation
      if (txClient && typeof (this.authz as any).lockActorAuthority === 'function') {
        await (this.authz as any).lockActorAuthority(txClient, actorId, { workspaceId });
      } else if (typeof (this.authz as any).invalidatePermissionCache === 'function') {
        (this.authz as any).invalidatePermissionCache(workspaceId, actorId, false);
      }
      await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId });
      const freshScope =
        typeof (this.authz as any).getEffectiveScope === 'function'
          ? await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId })
          : PermissionScope.NO_ACCESS;
      const freshSets = await this.resolveVisibleScopeSets(actorId, workspaceId, freshScope);
      this.assertEmployeeWithinVisibleScope(
        freshSets,
        { id: req.employeeId, userId: req.employee?.userId ?? req.userId },
        'You cannot approve or reject regularization requests outside your authorized scope.',
      );

      const currentReq = await txDb.hrmsWorkforceRequest.findFirst({
        where: { id: req.id, workspaceId },
      });
      if (!currentReq) throw new NotFoundException('Attendance regularization request not found.');
      if (currentReq.status === 'CHANGES_REQUESTED') {
        throw new ConflictException({
          code: 'APPROVAL_AWAITING_RESUBMISSION',
          message: 'This request was sent back. It has to be submitted again before it can be decided.',
        });
      }
      if (!['PENDING', 'IN_REVIEW'].includes(currentReq.status)) {
        return currentReq;
      }

      const payload = (currentReq.payload as Record<string, any> | null) || {};
      let dateKey: string | null = null;
      let existingBefore: any = null;
      if (outcome === 'APPROVED' && currentReq.targetDate) {
        dateKey = formatDateKeyInTz(currentReq.targetDate, 'UTC');
        const dateUtc = this.normalizeDateUtc(dateKey);
        existingBefore = await txDb.attendanceRecord.findUnique({
          where: { workspaceId_employeeId_date: { workspaceId, employeeId: currentReq.employeeId, date: dateUtc } },
          include: { sessions: { orderBy: { startedAt: 'asc' } } },
        });
        if ((currentReq as any).snapshotHash && existingBefore && computeAttendanceStateHash(existingBefore) !== (currentReq as any).snapshotHash) {
          throw new ConflictException({
            code: 'APPROVAL_STALE',
            message: 'Underlying attendance record changed since submission. Please resubmit.',
          });
        }
        const effIn = payload.checkInAt ? new Date(payload.checkInAt) : existingBefore?.checkInAt ? new Date(existingBefore.checkInAt) : null;
        const effOut = payload.checkOutAt ? new Date(payload.checkOutAt) : existingBefore?.checkOutAt ? new Date(existingBefore.checkOutAt) : null;
        if (effIn && effOut && effOut.getTime() <= effIn.getTime()) {
          throw new BadRequestException({
            code: 'INVALID_TIME_RANGE',
            message: 'Approved check-out time must be later than check-in time.',
          });
        }
      }

      // Whoever closes the open request applies it; the engine's own event may get here first
      const claimed = await txDb.hrmsWorkforceRequest.updateMany({
        where: { id: currentReq.id, status: { in: ['PENDING', 'IN_REVIEW'] } },
        data: {
          status: outcome,
          reviewedById: actorId,
          reviewedAt: new Date(),
          reviewComment: dto.comment || null,
        },
      });
      const row = await txDb.hrmsWorkforceRequest.findUniqueOrThrow({ where: { id: currentReq.id } });
      if (claimed.count === 0) return row;

      if (outcome === 'APPROVED' && dateKey) {
        const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, dateKey, txClient, {
          employeeId: currentReq.employeeId,
        });
        const isLocked = Boolean(existingBefore?.payrollLockedAt || (existingBefore as any)?.periodLockedAt || lockedPeriod);

        if (!isLocked && payload.checkOutAt && existingBefore?.id && typeof (txDb as any).attendanceSession?.findMany === 'function') {
          const outAtDate = new Date(payload.checkOutAt);
          const openSessions = await (txDb as any).attendanceSession.findMany({
            where: { attendanceRecordId: existingBefore.id, endedAt: null },
          });
          for (const sess of openSessions) {
            if (outAtDate.getTime() > new Date(sess.startedAt).getTime()) {
              const durationMinutes = Math.max(0, Math.round((outAtDate.getTime() - new Date(sess.startedAt).getTime()) / 60_000));
              await (txDb as any).attendanceSession.update({
                where: { id: sess.id },
                data: { endedAt: outAtDate, durationMinutes, source: 'REGULARIZATION' },
              });
            }
          }
        }

        const recalc = await this.reconciliation.recalculateEmployeeDay(workspaceId, currentReq.employeeId, dateKey, {
          actorId,
          overrideCheckInAt: payload.checkInAt ? new Date(payload.checkInAt) : undefined,
          overrideCheckOutAt: payload.checkOutAt ? new Date(payload.checkOutAt) : undefined,
          overrideWorkMode: (currentReq as any).workMode || undefined,
          regularized: true,
          regularizationRequestId: currentReq.id,
          reason: currentReq.reason || dto.comment || 'Approved attendance regularization',
          createIfMissing: true,
          prismaTx: txClient,
        });
        if (typeof (txDb as any).attendanceAdjustmentEntry?.create === 'function') {
          const beforeSnap = (currentReq as any).beforeSnapshot || (existingBefore
            ? {
                status: existingBefore.status,
                workMode: existingBefore.workMode,
                checkInAt: existingBefore.checkInAt ? new Date(existingBefore.checkInAt).toISOString() : null,
                checkOutAt: existingBefore.checkOutAt ? new Date(existingBefore.checkOutAt).toISOString() : null,
                workMinutes: Number(existingBefore.workMinutes || 0),
                overtimeMinutes: Number(existingBefore.overtimeMinutes || 0),
                payableUnits: decToNum(existingBefore.payableUnits ?? 0, 4),
              }
            : null);
          const afterSnap = recalc?.record
            ? {
                status: recalc.record.status,
                workMode: recalc.record.workMode,
                checkInAt: recalc.record.checkInAt ? new Date(recalc.record.checkInAt).toISOString() : null,
                checkOutAt: recalc.record.checkOutAt ? new Date(recalc.record.checkOutAt).toISOString() : null,
                workMinutes: Number(recalc.record.workMinutes || 0),
                overtimeMinutes: Number(recalc.record.overtimeMinutes || 0),
                payableUnits: decToNum(recalc.record.payableUnits ?? 0, 4),
              }
            : (currentReq as any).afterSnapshot || null;
          const deltaSummary =
            beforeSnap && afterSnap
              ? {
                  statusChanged: beforeSnap.status !== afterSnap.status,
                  workModeChanged: beforeSnap.workMode !== afterSnap.workMode,
                  checkInChanged: beforeSnap.checkInAt !== afterSnap.checkInAt,
                  checkOutChanged: beforeSnap.checkOutAt !== afterSnap.checkOutAt,
                  workMinutesDelta: Number(afterSnap.workMinutes || 0) - Number(beforeSnap.workMinutes || 0),
                  overtimeMinutesDelta: Number(afterSnap.overtimeMinutes || 0) - Number(beforeSnap.overtimeMinutes || 0),
                  payableUnitsDelta: roundDec(dec(afterSnap.payableUnits || 0).minus(dec(beforeSnap.payableUnits || 0)), 4).toNumber(),
                }
              : null;

          await (txDb as any).attendanceAdjustmentEntry.create({
            data: {
              workspaceId,
              employeeId: currentReq.employeeId,
              attendanceRecordId: recalc?.record?.id ?? existingBefore?.id ?? null,
              dateKey,
              source: 'REGULARIZATION',
              category: payload.correctionCategory || 'ATTENDANCE_REGULARIZATION',
              beforeSnapshot: beforeSnap,
              afterSnapshot: afterSnap,
              deltaSummary,
              reason: currentReq.reason || dto.comment || 'Approved attendance regularization',
              workforceRequestId: currentReq.id,
              approvalRequestId: currentReq.approvalRequestId || null,
              actorId: payload.submittedByUserId || currentReq.userId || currentReq.employeeId,
              approvedById: actorId,
              approvedAt: new Date(),
            },
          });
        }
      }

      const eventName =
        outcome === 'APPROVED'
          ? 'attendance.regularization.approved'
          : outcome === 'REJECTED'
            ? 'attendance.regularization.rejected'
            : 'attendance.regularization.changes_requested';

      await this.emitAttendanceOutbox(
        eventName,
        workspaceId,
        actorId,
        'ATTENDANCE_REGULARIZATION',
        currentReq.id,
        {
          requestId: currentReq.id,
          employeeId: currentReq.employeeId,
          employeeCode: req.employee.employeeCode,
          employeeName: req.employee.fullName,
          userId: req.employee.userId || currentReq.userId,
          departmentId: req.employee.departmentId ?? null,
          reportingManagerId: req.employee.reportingManagerId ?? null,
          targetDate: currentReq.targetDate ? currentReq.targetDate.toISOString().slice(0, 10) : null,
          decision: outcome,
          comment: dto.comment || null,
        },
        txClient,
      );

      return row;
    });

    await this.notifications
      ?.dispatch({
        eventKey: 'hrms.workforce_request.decided',
        workspaceId,
        actorId,
        targetUserId: req.employee.userId || actorId,
        recipientUserIds: req.employee.userId ? [req.employee.userId] : [],
        resourceType: 'HRMS_WORKFORCE_REQUEST',
        resourceId: req.id,
        variables: {
          user_name: req.employee.fullName,
          request_type: 'ATTENDANCE_REGULARIZATION',
          decision_status: outcome,
          decision_reason: dto.comment || '',
        },
      })
      .catch(() => null);

    return updated;
  }

  /**
   * Honest Attendance capture-source telemetry backed by real AttendancePunchEvent, QR terminals, adapters, and Location stamps.
   */
  async getAttendanceSources(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const viewScope = await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    const { visibleEmployeeIds } = await this.resolveVisibleScopeSets(actorId, workspaceId, viewScope);
    // Counts cover only the people whose attendance the actor may see
    const inScope = visibleEmployeeIds === null ? {} : { employeeId: { in: visibleEmployeeIds } };
    const stampScope =
      visibleEmployeeIds === null
        ? {}
        : { attendanceRecordId: { in: (await this.prisma.attendanceRecord.findMany({
            where: { workspaceId, ...inScope, date: { gte: new Date(Date.now() - 31 * 86400_000) } },
            select: { id: true },
          })).map((r) => r.id) } };
    const seesDevices = Boolean(await findAttendanceGrant(this.authz, actorId, workspaceId, 'devices'));
    const since30d = new Date(Date.now() - 30 * 86400_000);
    const [groupedSources, geofenceStamps, openDiscrepancies, qrActiveCount, adapterActiveCount, selfieCount, offlineCount] = await Promise.all([
      this.prisma.attendanceRecord.groupBy({
        by: ['source'],
        where: { workspaceId, ...inScope, date: { gte: since30d } },
        _count: { _all: true },
      }),
      this.prisma.locationAttendanceStamp.count({
        where: { workspaceId, ...stampScope, recordedAt: { gte: since30d } },
      }),
      this.prisma.attendanceRecord.count({
        where: { workspaceId, ...inScope, discrepancyStatus: 'OPEN' },
      }),
      seesDevices && (this.prisma as any).attendanceQrTerminal?.count
        ? (this.prisma as any).attendanceQrTerminal.count({ where: { workspaceId, isActive: true } }).catch(() => 0)
        : Promise.resolve(0),
      seesDevices && (this.prisma as any).attendanceDeviceAdapter?.count
        ? (this.prisma as any).attendanceDeviceAdapter.count({ where: { workspaceId, isActive: true } }).catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).attendancePunchEvent?.count
        ? (this.prisma as any).attendancePunchEvent.count({ where: { workspaceId, ...inScope, occurredAt: { gte: since30d }, selfieAssetId: { not: null } } }).catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).attendancePunchEvent?.count
        ? (this.prisma as any).attendancePunchEvent.count({ where: { workspaceId, ...inScope, occurredAt: { gte: since30d }, isOffline: true } }).catch(() => 0)
        : Promise.resolve(0),
    ]);

    const sourceCounts = new Map<string, number>();
    for (const g of groupedSources) {
      sourceCounts.set(g.source, g._count._all);
    }

    return {
      windowDays: 30,
      openDiscrepancies,
      sources: [
        {
          key: 'WEB_MOBILE_TRACKER',
          label: 'Web & Mobile Clock-In',
          status: 'ACTIVE',
          recordsCount30d: sourceCounts.get('TRACKER') || 0,
          description: 'Live & offline-synced employee check-in/out and break session capture.',
        },
        {
          key: 'LOCATION_GEOFENCING',
          label: 'GPS & Geofence Verification',
          status: geofenceStamps > 0 ? 'ACTIVE' : 'READY',
          recordsCount30d: geofenceStamps,
          description: 'Location Intelligence & Workspace Place geofence verification on check-in/out.',
        },
        {
          key: 'OFFICE_QR_TERMINAL',
          label: 'Office QR Kiosk Check-In',
          status: qrActiveCount > 0 ? 'ACTIVE' : 'READY',
          recordsCount30d: qrActiveCount,
          description: 'Rotating HMAC-SHA256 expiring office QR terminals with single-use replay protection.',
        },
        {
          key: 'SELFIE_VERIFICATION',
          label: 'Camera Selfie Proof',
          status: selfieCount > 0 ? 'ACTIVE' : 'READY',
          recordsCount30d: selfieCount,
          description: 'Private workspace-scoped photo verification stored via PlatformStorageService.',
        },
        {
          key: 'OFFLINE_AUTO_SYNC',
          label: 'Offline Mobile Outbox Sync',
          status: offlineCount > 0 ? 'ACTIVE' : 'READY',
          recordsCount30d: offlineCount,
          description: 'Idempotent mobile queue synchronization preserving client punch timestamps & conflict checks.',
        },
        {
          key: 'LEAVE_RECONCILIATION',
          label: 'Leave & Holiday Sync',
          status: 'ACTIVE',
          recordsCount30d: (sourceCounts.get('LEAVE_SYNC') || 0) + (sourceCounts.get('HOLIDAY_SYNC') || 0),
          description: 'Automatic reconciliation of approved full/half-day/hourly leaves and holidays.',
        },
        {
          key: 'MANUAL_AND_REGULARIZATION',
          label: 'HR Manual & Bulk Regularizations',
          status: 'ACTIVE',
          recordsCount30d: (sourceCounts.get('MANUAL') || 0) + (sourceCounts.get('REGULARIZATION') || 0),
          description: 'Approved regularizations, bulk corrections, and authorized supervisor adjustments.',
        },
        {
          key: 'BIOMETRIC_HARDWARE',
          label: 'External Biometric & Webhook Adapters',
          status: adapterActiveCount > 0 ? 'ACTIVE' : 'INTEGRATION_NOT_CONFIGURED',
          recordsCount30d: adapterActiveCount,
          description:
            adapterActiveCount > 0
              ? 'Active external biometric/access webhook adapters registered in this workspace.'
              : 'Configure an extensible Webhook Push or Bridge adapter under Device Adapters to ingest hardware punches.',
        },
      ],
    };
  }

  /**
   * Lists immutable raw punch events (`AttendancePunchEvent`) respecting employee RBAC visibility scope.
   */
  async listPunchEvents(
    actorId: string,
    workspaceId: string,
    query?: { employeeId?: string; dateKey?: string; limit?: number },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    const scopeSets = await this.resolveVisibleScopeSets(actorId, workspaceId, scope);
    if (scopeSets.visibleEmployeeIds && scopeSets.visibleEmployeeIds.length === 0) return [];
    if (query?.employeeId && scopeSets.visibleEmployeeIds !== null && !scopeSets.visibleEmployeeIds.includes(query.employeeId)) {
      throw new ForbiddenException({ code: 'ATTENDANCE_SCOPE_FORBIDDEN', message: 'Outside your scope.' });
    }

    const [settings, rows] = await Promise.all([
      this.reconciliation.getAttendanceSettings(workspaceId).catch(() => null),
      (this.prisma as any).attendancePunchEvent.findMany({
        where: {
          workspaceId,
          ...(query?.employeeId ? { employeeId: query.employeeId } : {}),
          ...(query?.dateKey ? { dateKey: query.dateKey } : {}),
          ...(scopeSets.visibleEmployeeIds !== null && !query?.employeeId ? { employeeId: { in: scopeSets.visibleEmployeeIds } } : {}),
        },
        include: {
          employee: { select: { id: true, employeeCode: true, fullName: true } },
          qrTerminal: { select: { id: true, name: true, code: true } },
          deviceAdapter: { select: { id: true, name: true, providerType: true } },
        },
        orderBy: { occurredAt: 'desc' },
        take: Math.min(250, Math.max(1, query?.limit || 100)),
      }),
    ]);
    const allowRawCoords = await this.canViewRawCoordinates(actorId, workspaceId, settings?.locationPolicy);
    const evidenceFor = await resolveEvidenceEmployeeIds(this.authz, this.employeesService, actorId, workspaceId);
    return rows.map((p: any) => {
      const isOwn = p.userId === actorId;
      if (isOwn || evidenceFor === null || evidenceFor.includes(p.employeeId)) {
        return {
          ...p,
          hasSelfie: Boolean(p.selfieAssetId && !p.selfiePurgedAt),
          ...(isOwn || allowRawCoords ? {} : { ipHash: null, locationData: p.locationData ? { redacted: true, coordinatesMasked: true } : null }),
        };
      }
      return {
        ...p,
        selfieAssetId: null,
        hasSelfie: Boolean(p.selfieAssetId && !p.selfiePurgedAt),
        ipHash: null,
        locationData: p.locationData ? { redacted: true, coordinatesMasked: true } : null,
        deviceId: null,
        deviceMeta: null,
        deviceTrustStatus: null,
        networkStatus: null,
        rawPayload: null,
        verificationResults: null,
        riskLevel: null,
        riskScore: null,
        riskSignals: null,
      };
    });
  }

  /**
   * Authorized Bulk Attendance Corrections (respecting target scope, atomic audit trail & finalized payroll retro locks).
   */
  async bulkCorrections(actorId: string, workspaceId: string, dto: BulkAttendanceCorrectionDto) {
    const canEdit = await this.authz.can(actorId, PermissionKey.ATTENDANCE_EDIT, { workspaceId });
    const perm = canEdit ? PermissionKey.ATTENDANCE_EDIT : PermissionKey.ATTENDANCE_APPROVE;
    if (!canEdit) {
      await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId });
    }
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_corrections');
    }
    const scope = await this.authz.getEffectiveScope(actorId, perm, { workspaceId });
    const scopeSets = await this.resolveVisibleScopeSets(actorId, workspaceId, scope);

    if (!dto.items || dto.items.length === 0 || dto.items.length > 100) {
      throw new BadRequestException({ code: 'INVALID_BULK_BATCH', message: 'Provide between 1 and 100 correction items.' });
    }

    if (this.operations) {
      // The bulk screen and this endpoint share one policy check: thresholds, own records, closing periods
      const preview = await this.operations.previewBulkOperations(actorId, workspaceId, {
        actionType: 'CORRECT_PUNCHES',
        reason: dto.reason,
        items: dto.items,
      } as any, scopeSets);
      if (preview.makerChecker.requiresApproval) {
        const submitted = await this.operations.executeBulkOperations(actorId, workspaceId, {
          actionType: 'CORRECT_PUNCHES',
          reason: dto.reason,
          items: dto.items,
        } as any, scopeSets);
        return { processed: 0, results: [], ...submitted };
      }
    }

    const results: Array<{
      employeeId: string;
      date: string;
      status: string;
      lockedByPayroll: boolean;
      lockedByPeriod: boolean;
      retroAdjustmentCreated: boolean;
    }> = [];
    for (const item of dto.items) {
      const emp = await this.resolveTargetEmployee(workspaceId, { employeeId: item.employeeId });
      this.assertEmployeeWithinVisibleScope(scopeSets, emp, `Cannot modify attendance outside your scope (${emp.employeeCode}).`);

      const dateKey = item.date.slice(0, 10);
      const dateUtc = this.normalizeDateUtc(dateKey);
      const inAt = item.checkInAt ? new Date(item.checkInAt) : undefined;
      const outAt = item.checkOutAt ? new Date(item.checkOutAt) : undefined;

      if (inAt && outAt && outAt.getTime() <= inAt.getTime()) {
        throw new BadRequestException({
          code: 'INVALID_TIME_RANGE',
          message: `Check-out must be later than check-in for ${emp.employeeCode} on ${dateKey}.`,
        });
      }

      const updatedRes = await this.runWithEmployeeLock(workspaceId, emp.id, async (txDb, txClient) => {
        const existing = await txDb.attendanceRecord.findUnique({
          where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dateUtc } },
        });
        const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, dateKey, txClient, {
          employeeId: emp.id,
        });
        const isLocked = Boolean(existing?.payrollLockedAt || (existing as any)?.periodLockedAt || lockedPeriod);
        if (!isLocked && item.status && !inAt && !outAt) {
          await txDb.attendanceRecord.upsert({
            where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dateUtc } },
            create: {
              workspaceId,
              employeeId: emp.id,
              userId: emp.userId,
              date: dateUtc,
              status: item.status,
              workMode: item.workMode || emp.workMode || 'ON_SITE',
              source: 'MANUAL',
              rawSource: 'MANUAL',
              notes: item.notes || dto.reason,
              approvedById: actorId,
              approvedAt: new Date(),
            },
            update: {
              status: item.status,
              ...(item.workMode ? { workMode: item.workMode } : {}),
              notes: item.notes || dto.reason,
              approvedById: actorId,
              approvedAt: new Date(),
            },
          });
        }
        const recalc = await this.reconciliation.recalculateEmployeeDay(workspaceId, emp.id, dateKey, {
          actorId,
          overrideCheckInAt: inAt,
          overrideCheckOutAt: outAt,
          regularized: true,
          reason: `${dto.reason}${item.notes ? ` (${item.notes})` : ''}`,
          createIfMissing: true,
          prismaTx: txClient,
        });
        await this.appendPunchEvent(
          {
            workspaceId,
            employeeId: emp.id,
            userId: emp.userId,
            attendanceRecordId: recalc?.record?.id ?? existing?.id ?? null,
            eventType: 'MANUAL_ADJUSTMENT',
            method: 'MANUAL',
            workMode: item.workMode || emp.workMode || 'ON_SITE',
            occurredAt: new Date(),
            dateKey,
            rawPayload: { reason: dto.reason, status: item.status, checkInAt: item.checkInAt, checkOutAt: item.checkOutAt },
            createdById: actorId,
          },
          txDb,
          Boolean(txClient),
        );
        return recalc;
      });

      results.push({
        employeeId: emp.id,
        date: dateKey,
        status: updatedRes?.record?.status || item.status || 'PRESENT',
        lockedByPayroll: Boolean(updatedRes?.lockedByPayroll),
        lockedByPeriod: Boolean((updatedRes as any)?.lockedByPeriod),
        retroAdjustmentCreated: Boolean((updatedRes as any)?.retroAdjustmentCreated),
      });
    }

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.bulk_corrected',
      resourceType: 'attendance_record',
      resourceId: workspaceId,
      newValues: { count: results.length, reason: dto.reason },
    });

    await this.emitAttendanceOutbox(
      'attendance.bulk_corrected',
      workspaceId,
      actorId,
      'ATTENDANCE',
      workspaceId,
      {
        count: results.length,
        dates: Array.from(new Set(results.map((r) => r.date))),
        employeeIds: Array.from(new Set(results.map((r) => r.employeeId))),
      },
    );

    return { processed: results.length, results };
  }

  /**
   * Idempotent offline mobile punch replay with conflict preservation (never silently overwrites conflicts).
   */
  async syncOfflineEvents(
    actorId: string,
    workspaceId: string,
    dto: OfflineAttendanceSyncDto,
    reqCtx?: RequestVerificationContext,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const wsSettings = await this.assertMethodAllowed(workspaceId, 'OFFLINE_SYNC', {
      clientChannel: this.resolveClientChannel(reqCtx),
    });
    const effLimits =
      typeof (this.entitlements as any)?.getEffectiveAttendanceLimits === 'function'
        ? await (this.entitlements as any).getEffectiveAttendanceLimits(workspaceId).catch(() => null)
        : null;
    const maxBatchSize = effLimits?.offlineBatchSizeMax ?? wsSettings?.platformLocks?.maxOfflineBatchSize ?? 200;
    const incomingEvents = dto.events || [];
    if (incomingEvents.length > maxBatchSize) {
      throw new BadRequestException({
        code: 'OFFLINE_BATCH_LIMIT_EXCEEDED',
        message: `Offline sync accepts at most ${maxBatchSize} queued events per batch (submitted ${incomingEvents.length}). Split your queue and sync again.`,
        limit: maxBatchSize,
        submitted: incomingEvents.length,
      });
    }
    const emp = await this.ensureEmployeeRecord(workspaceId, actorId);
    const policy = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, new Date());

    if (policy.allowOfflineCheckIn === false) {
      throw new ForbiddenException({
        code: 'OFFLINE_SYNC_DISABLED',
        message: 'Offline attendance synchronization is disabled by workspace attendance policy.',
      });
    }

    const platformMaxOffline =
      effLimits?.offlineMaxHours ?? wsSettings?.platformLocks?.maxOfflineMaxHours ?? wsSettings?.platformPolicy?.defaultOfflineMaxHours ?? 72;
    const effectiveOfflineMaxHours = Math.min(policy.offlineMaxAgeHours ?? 72, platformMaxOffline);
    const maxAgeMs = effectiveOfflineMaxHours * 3600_000;
    const now = new Date();
    const eventLifecycleRank: Record<string, number> = {
      CHECK_IN: 0,
      BREAK_START: 1,
      WORK_MODE_SWITCH: 2,
      FIELD_VISIT_CHECK_IN: 3,
      FIELD_VISIT_COMPLETE: 4,
      BREAK_END: 5,
      CHECK_OUT: 6,
    };
    const sorted = [...(dto.events || [])].sort((a, b) => {
      const diff = new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime();
      if (diff !== 0) return diff;
      return (eventLifecycleRank[a.eventType] ?? 99) - (eventLifecycleRank[b.eventType] ?? 99);
    });
    const failedCheckInDates = new Set<string>();
    const pushEarlyRejection = (
      evt: { idempotencyKey: string; eventType: string },
      code: string,
      message: string,
      dateKey?: string,
    ) => {
      if (evt.eventType === 'CHECK_IN' && dateKey) {
        failedCheckInDates.add(dateKey);
      }
      outcomes.push({
        idempotencyKey: evt.idempotencyKey,
        eventType: evt.eventType,
        outcome: 'REJECTED',
        code,
        message,
        ...(dateKey ? { dateKey } : {}),
      });
    };

    const outcomes: Array<{
      idempotencyKey: string;
      eventType: string;
      outcome: 'SYNCED' | 'DUPLICATE_IDEMPOTENT' | 'CONFLICT' | 'REJECTED' | 'RETRY';
      code?: string;
      message?: string;
      dateKey?: string;
      verificationStatus?: string;
    }> = [];

    for (const evt of sorted) {
      const parsedOccurredAt = evt.occurredAt ? new Date(evt.occurredAt) : undefined;
      const expectedOcc =
        parsedOccurredAt && Number.isFinite(parsedOccurredAt.getTime()) ? parsedOccurredAt : undefined;
      let hit: Awaited<ReturnType<AttendanceService['findIdempotentPunchRecord']>> = null;
      try {
        hit = await this.findIdempotentPunchRecord(workspaceId, evt.idempotencyKey, undefined, emp.id, {
          eventType: evt.eventType,
          workMode: evt.workMode || undefined,
          clientEventId: evt.clientEventId,
          occurredAt: expectedOcc,
          maxOccurredAtSkewMs: 1_000,
        });
      } catch (err: any) {
        const errCode = err?.getResponse?.()?.code || 'IDEMPOTENCY_KEY_REUSED';
        outcomes.push({
          idempotencyKey: evt.idempotencyKey,
          eventType: evt.eventType,
          outcome: errCode === 'IDEMPOTENCY_CONFLICT' ? 'CONFLICT' : 'REJECTED',
          code: errCode,
          message: err?.getResponse?.()?.message || 'This punch identifier was already used.',
        });
        continue;
      }
      if (hit) {
        outcomes.push({
          idempotencyKey: evt.idempotencyKey,
          eventType: evt.eventType,
          outcome: 'DUPLICATE_IDEMPOTENT',
          dateKey: hit.event?.dateKey,
          verificationStatus: hit.record?.verificationStatus,
        });
        continue;
      }

      const occurredAt = new Date(evt.occurredAt);
      if (!Number.isFinite(occurredAt.getTime()) || occurredAt.getTime() > now.getTime() + 5 * 60_000) {
        outcomes.push({
          idempotencyKey: evt.idempotencyKey,
          eventType: evt.eventType,
          outcome: 'REJECTED',
          code: 'INVALID_OFFLINE_TIMESTAMP',
          message: 'Offline timestamp is invalid or in the future.',
        });
        continue;
      }
      if (now.getTime() - occurredAt.getTime() > maxAgeMs) {
        outcomes.push({
          idempotencyKey: evt.idempotencyKey,
          eventType: evt.eventType,
          outcome: 'REJECTED',
          code: 'OFFLINE_EVENT_EXPIRED',
          message: `Offline punch exceeded max sync window of ${policy.offlineMaxAgeHours ?? 72} hours. Submit a regularization request.`,
        });
        continue;
      }

      const op = await this.reconciliation.resolveOperationalDateKeyForEmployee(
        workspaceId,
        emp,
        occurredAt,
        evt.eventType === 'CHECK_IN' ? 'CHECK_IN' : 'CHECK_OUT',
      );
      if (
        failedCheckInDates.has(op.dateKey) &&
        (evt.eventType === 'BREAK_START' || evt.eventType === 'BREAK_END' || evt.eventType === 'CHECK_OUT')
      ) {
        outcomes.push({
          idempotencyKey: evt.idempotencyKey,
          eventType: evt.eventType,
          outcome: 'CONFLICT',
          code: 'PREDECESSOR_PUNCH_FAILED',
          message: 'Cannot apply dependent punch because its earlier offline check-in in this sync batch failed or was rejected.',
          dateKey: op.dateKey,
        });
        continue;
      }
      const dayPolicy = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, op.dateUtc);
      const workMode = (evt.workMode || emp.workMode || 'ON_SITE').toUpperCase();
      const dayOfflineMaxHours =
        workMode === 'FIELD'
          ? Math.min(dayPolicy.fieldPolicy?.offlineFieldMaxAgeHours ?? dayPolicy.offlineMaxAgeHours ?? 72, platformMaxOffline)
          : Math.min(dayPolicy.offlineMaxAgeHours ?? 72, platformMaxOffline);
      if (now.getTime() - occurredAt.getTime() > dayOfflineMaxHours * 3600_000) {
        pushEarlyRejection(
          evt,
          'OFFLINE_EVENT_EXPIRED',
          `Offline ${workMode.toLowerCase()} punch exceeded policy sync window of ${dayOfflineMaxHours} hours. Submit a regularization request.`,
          op.dateKey,
        );
        continue;
      }
      if (!(VALID_WORK_MODES as readonly string[]).includes(workMode)) {
        pushEarlyRejection(evt, 'INVALID_WORK_MODE', `Unsupported workMode "${workMode}".`, op.dateKey);
        continue;
      }
      if (workMode === 'REMOTE' && !dayPolicy.allowRemoteCheckIn) {
        pushEarlyRejection(evt, 'REMOTE_CHECKIN_DISABLED', 'Remote attendance is disabled by policy.', op.dateKey);
        continue;
      }

      let qrVerifiedMeta: { terminalId: string; branchId: string | null; terminalName: string; terminalCode: string; locationId: string | null; nonce: string; exp: number } | null = null;
      let selfieMeta: { id: string; duplicateChecksumDetected?: boolean; captureChallengeId?: string | null; livenessStatus?: string; accessibilityFallback?: boolean } | null = null;
      let capture: Awaited<ReturnType<AttendanceService['evaluateCaptureCoordinates']>>;
      let orch: Awaited<ReturnType<AttendanceService['runPunchVerificationAndRisk']>>;

      try {
        // Offline mode must NEVER allow expired QR tokens or reused/unowned selfies to pass
        if (evt.qrToken && this.channels) {
          if (typeof (this.channels as any).verifyQrTokenMetadata === 'function') {
            qrVerifiedMeta = await (this.channels as any).verifyQrTokenMetadata(workspaceId, evt.qrToken, {
              employeeBranchId: emp.branchId ?? null,
              expectedAction: evt.eventType === 'CHECK_OUT' ? 'CHECK_OUT' : 'CHECK_IN',
              latitude: evt.latitude,
              longitude: evt.longitude,
              accuracyMeters: evt.accuracyMeters,
            });
          } else {
            const consumed = await this.channels.verifyAndConsumeQrToken(
              workspaceId,
              emp.id,
              evt.qrToken,
              evt.eventType === 'CHECK_OUT' ? 'CHECK_OUT' : 'CHECK_IN',
            );
            qrVerifiedMeta = { ...consumed, exp: Math.floor(Date.now() / 1000) + 60 };
          }
        }
        if (evt.selfieAssetId && this.channels) {
          selfieMeta = await (this.channels as any).verifySelfieOwnership(workspaceId, actorId, evt.selfieAssetId, {
            idempotencyKey: evt.idempotencyKey,
            requireUnused: true,
          });
        }

        capture = await this.evaluateCaptureCoordinates({
          workspaceId,
          actorId,
          workMode,
          policy: dayPolicy,
          wsSettings,
          method: 'OFFLINE_SYNC',
          hasQr: Boolean(qrVerifiedMeta),
          hasSelfie: Boolean(selfieMeta),
          phase: evt.eventType === 'CHECK_OUT' ? 'CHECK_OUT' : 'CHECK_IN',
          isOffline: true,
          latitude: evt.latitude,
          longitude: evt.longitude,
          accuracyMeters: evt.accuracyMeters,
          isMocked: evt.isMocked,
          employeeId: emp.id,
          departmentId: emp.departmentId ?? null,
          occurredAt,
        });

        orch = await this.runPunchVerificationAndRisk({
          workspaceId,
          emp,
          actorId,
          policy: dayPolicy,
          phase: evt.eventType === 'CHECK_OUT' ? 'CHECK_OUT' : 'CHECK_IN',
          workMode,
          method: 'OFFLINE_SYNC',
          occurredAt,
          capture,
          qrVerifiedMeta,
          selfieMeta,
          dto: {
            workMode,
            latitude: evt.latitude,
            longitude: evt.longitude,
            accuracyMeters: evt.accuracyMeters,
            clientRecordedAt: evt.clientRecordedAt,
            isMocked: evt.isMocked,
            selfieAssetId: evt.selfieAssetId,
            captureChallengeId: evt.captureChallengeId,
            accessibilityFallback: evt.accessibilityFallback,
            accessibilityReason: evt.accessibilityReason,
            qrToken: evt.qrToken,
            deviceId: evt.deviceId,
            platform: evt.platform,
            locationId: evt.locationId,
          },
          reqCtx,
          isOffline: true,
        });
        if (!orch.ok) {
          if (evt.eventType === 'CHECK_IN') failedCheckInDates.add(op.dateKey);
          outcomes.push({
            idempotencyKey: evt.idempotencyKey,
            eventType: evt.eventType,
            outcome: 'REJECTED',
            code: orch.verCheck.code,
            message: orch.verCheck.message,
            dateKey: op.dateKey,
          });
          continue;
        }
      } catch (err: any) {
        if (evt.eventType === 'CHECK_IN') failedCheckInDates.add(op.dateKey);
        const resObj = (err?.getResponse?.() || {}) as Record<string, any>;
        outcomes.push({
          idempotencyKey: evt.idempotencyKey,
          eventType: evt.eventType,
          outcome: 'REJECTED',
          code: resObj.code || 'CAPTURE_VALIDATION_FAILED',
          message: resObj.message || err?.message || 'Offline capture policy check failed.',
          dateKey: op.dateKey,
        });
        continue;
      }

      const punchLocationData =
        capture.hasCoords && !capture.privacy.stripCoordinates
          ? {
            latitude: capture.latitude!,
            longitude: capture.longitude!,
            accuracyMeters: capture.accuracyMeters ?? null,
          }
          : null;

      const applyEvent = () => this.runWithEmployeeLock(workspaceId, emp.id, async (txDb, txClient) => {
        const innerHit = await this.findIdempotentPunchRecord(workspaceId, evt.idempotencyKey, txDb, emp.id, {
          eventType: evt.eventType,
          workMode: evt.workMode || undefined,
          clientEventId: evt.clientEventId,
          occurredAt,
          maxOccurredAtSkewMs: 1_000,
        });
        if (innerHit) {
          return {
            outcome: 'DUPLICATE_IDEMPOTENT' as const,
            code: 'DUPLICATE_IDEMPOTENT',
            verificationStatus: innerHit.record?.verificationStatus,
          };
        }

        const existing = await txDb.attendanceRecord.findUnique({
          where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: op.dateUtc } },
          include: { sessions: { orderBy: { startedAt: 'asc' } } },
        });
        const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, op.dateKey, txClient, {
          employeeId: emp.id,
        });

        if (existing?.payrollLockedAt || (existing as any)?.periodLockedAt || lockedPeriod) {
          const lockCode = existing?.payrollLockedAt ? 'PAYROLL_PERIOD_LOCKED' : 'ATTENDANCE_PERIOD_LOCKED';
          await this.appendPunchEvent(
            {
              workspaceId,
              employeeId: emp.id,
              userId: actorId,
              attendanceRecordId: existing?.id ?? null,
              eventType: evt.eventType,
              method: 'OFFLINE_SYNC',
              workMode,
              occurredAt,
              dateKey: op.dateKey,
              idempotencyKey: evt.idempotencyKey,
              clientEventId: evt.clientEventId,
              isOffline: true,
              conflictStatus: 'CONFLICT',
              conflictReason: lockCode,
              createdById: actorId,
            },
            txDb,
            Boolean(txClient),
          );
          return { outcome: 'CONFLICT' as const, code: lockCode, message: 'Attendance period is locked for this date.' };
        }

        const existingSessions = existing?.sessions || [];
        const openWorkSess = existingSessions.find((s: any) => s.sessionType !== 'BREAK' && !s.endedAt);
        const isCurrentlyOpen = Boolean(openWorkSess) || Boolean(existing?.checkInAt && !existing?.checkOutAt);

        if (evt.eventType === 'CHECK_IN') {
          const overlapsExistingInterval =
            existingSessions.some((s: any) => {
              const sMs = s.startedAt.getTime();
              const eMs = s.endedAt ? s.endedAt.getTime() : Number.POSITIVE_INFINITY;
              return occurredAt.getTime() >= sMs && occurredAt.getTime() <= eMs;
            }) ||
            Boolean(existing?.checkOutAt && occurredAt.getTime() <= existing.checkOutAt.getTime());

          const openConflictCode = !isCurrentlyOpen
            ? null
            : this.withLiveState(existing as any).liveState === 'MISSING_PUNCH'
              ? 'MISSING_PUNCH_UNRESOLVED'
              : 'ALREADY_CHECKED_IN';
          if (isCurrentlyOpen || overlapsExistingInterval) {
            await this.appendPunchEvent(
              {
                workspaceId,
                employeeId: emp.id,
                userId: actorId,
                attendanceRecordId: existing?.id ?? null,
                eventType: 'CHECK_IN',
                method: 'OFFLINE_SYNC',
                workMode,
                occurredAt,
                dateKey: op.dateKey,
                idempotencyKey: evt.idempotencyKey,
                clientEventId: evt.clientEventId,
                isOffline: true,
                conflictStatus: 'CONFLICT',
                conflictReason: openConflictCode || 'OVERLAPPING_SESSION',
                createdById: actorId,
              },
              txDb,
              Boolean(txClient),
            );
            return {
              outcome: 'CONFLICT' as const,
              code: openConflictCode || 'OVERLAPPING_SESSION',
              message:
                openConflictCode === 'MISSING_PUNCH_UNRESOLVED'
                  ? `The check-out for ${op.dateKey} is missing. Submit the correct time before checking in again.`
                  : openConflictCode
                    ? 'Server already has an open check-in session for this shift.'
                    : 'Offline check-in overlaps an already recorded shift session.',
            };
          }

          if (
            (existingSessions.some((s: any) => Boolean(s.endedAt)) || Boolean(existing?.checkOutAt)) &&
            dayPolicy.allowMultipleSessionsPerDay === false
          ) {
            return {
              outcome: 'REJECTED' as const,
              code: 'MULTIPLE_SESSIONS_DISABLED',
              message: 'Multiple check-in sessions per day are disabled by workspace policy.',
            };
          }

          if (qrVerifiedMeta && this.channels && typeof (this.channels as any).consumeQrNonce === 'function') {
            await (this.channels as any).consumeQrNonce(workspaceId, emp.id, qrVerifiedMeta, 'CHECK_IN', txClient);
          }

          // Offline punches with deferred checks never mark as VERIFIED
          const offlineVerStatus = orch.verificationStatus === 'VERIFIED' ? 'PENDING' : orch.verificationStatus;

          const rec = existing
            ? await txDb.attendanceRecord.update({
              where: { id: existing.id },
              data: {
                checkInAt: existing.checkInAt || occurredAt,
                checkOutAt: null,
                rawCheckInAt: existing.rawCheckInAt || occurredAt,
                offlineSynced: true,
                workMode,
                selfieAssetId: evt.selfieAssetId || existing.selfieAssetId,
                qrVerified: existing.qrVerified || Boolean(qrVerifiedMeta),
                ...(evt.locationId || capture.matchedLocationId
                  ? {
                      activeLocationId: evt.locationId || capture.matchedLocationId,
                      activeLocationName: capture.placeName || existing.activeLocationName,
                    }
                  : {}),
                verificationStatus: offlineVerStatus,
                riskLevel: orch.risk.riskLevel,
                riskScore: orch.risk.riskScore,
                riskFlags: orch.risk.signals.map((s) => s.code) as any,
                deviceTrustStatus: orch.devRes.status,
                networkStatus: orch.netRes.network.networkResultStatus,
                idempotencyKey: evt.idempotencyKey,
              },
            })
            : await txDb.attendanceRecord.create({
              data: {
                workspaceId,
                employeeId: emp.id,
                userId: actorId,
                date: op.dateUtc,
                status: workMode === 'REMOTE' ? 'REMOTE' : 'PRESENT',
                workMode,
                checkInAt: occurredAt,
                rawCheckInAt: occurredAt,
                rawSource: 'TRACKER',
                source: 'TRACKER',
                shiftId: op.shift.id,
                shiftVersion: op.shift.shiftVersion ?? null,
                offlineSynced: true,
                selfieAssetId: evt.selfieAssetId || null,
                qrVerified: Boolean(qrVerifiedMeta),
                activeLocationId: evt.locationId || capture.matchedLocationId || null,
                activeLocationName: capture.placeName || null,
                verificationStatus: offlineVerStatus,
                riskLevel: orch.risk.riskLevel,
                riskScore: orch.risk.riskScore,
                riskFlags: orch.risk.signals.map((s) => s.code) as any,
                deviceTrustStatus: orch.devRes.status,
                networkStatus: orch.netRes.network.networkResultStatus,
                idempotencyKey: evt.idempotencyKey,
                notes: evt.notes,
              },
            });

          await txDb.attendanceSession.create({
            data: {
              workspaceId,
              attendanceRecordId: rec.id,
              employeeId: emp.id,
              userId: actorId,
              sessionType: workMode === 'REMOTE' ? 'REMOTE' : workMode === 'FIELD' ? 'FIELD' : 'WORK',
              startedAt: occurredAt,
              workMode,
              locationId: evt.locationId || capture.matchedLocationId || null,
              fieldVisitId: evt.fieldVisitId || null,
              isPayableTravel: evt.isPayableTravel !== false,
              source: 'TRACKER',
              method: 'OFFLINE_SYNC',
              selfieAssetId: evt.selfieAssetId || null,
              qrTerminalId: qrVerifiedMeta?.terminalId || null,
              clientEventId: evt.clientEventId || null,
              idempotencyKey: evt.idempotencyKey,
              geofenceStatus:
                capture.effectiveInsidePlace === true
                  ? 'INSIDE'
                  : capture.effectiveInsidePlace === false
                    ? 'OUTSIDE'
                    : 'UNVERIFIED',
              distanceMeters: capture.distanceMeters,
              locationFlags: capture.effectiveFlags,
              verificationResults: orch.verCheck.results as any,
              deviceId: orch.devRes.deviceRecordId,
              deviceTrustStatus: orch.devRes.status,
              networkStatus: orch.netRes.network.networkResultStatus,
              notes: evt.notes || null,
            },
          });

          const punchEvt = await this.appendPunchEvent(
            {
              workspaceId,
              employeeId: emp.id,
              userId: actorId,
              attendanceRecordId: rec.id,
              eventType: 'CHECK_IN',
              method: 'OFFLINE_SYNC',
              workMode,
              occurredAt,
              dateKey: op.dateKey,
              idempotencyKey: evt.idempotencyKey,
              clientEventId: evt.clientEventId,
              isOffline: true,
              locationData: punchLocationData,
              locationPurgedAt: capture.privacy.stripCoordinates && capture.hasCoords ? now : null,
              geofenceStatus:
                capture.effectiveInsidePlace === true
                  ? 'INSIDE'
                  : capture.effectiveInsidePlace === false
                    ? 'OUTSIDE'
                    : 'UNVERIFIED',
              distanceMeters: capture.distanceMeters,
              selfieAssetId: evt.selfieAssetId || null,
              qrTerminalId: qrVerifiedMeta?.terminalId || null,
              verificationResults: orch.verCheck.results,
              riskLevel: orch.risk.riskLevel,
              riskScore: orch.risk.riskScore,
              riskSignals: orch.risk.signals,
              deviceId: orch.devRes.deviceRecordId,
              deviceTrustStatus: orch.devRes.status,
              networkStatus: orch.netRes.network.networkResultStatus,
              ipHash: orch.netRes.ipHash,
              policyVersionId: dayPolicy.policyVersionId ?? null,
              createdById: actorId,
            },
            txDb,
            Boolean(txClient),
          );

          if ((orch.queueCategory || offlineVerStatus === 'REVIEW_REQUIRED') && this.verification) {
            await this.verification.createVerificationReviewTx(txDb, {
              workspaceId,
              employeeId: emp.id,
              userId: actorId,
              attendanceRecordId: rec.id,
              punchEventId: punchEvt?.id ?? null,
              dateKey: op.dateKey,
              queueCategory: orch.queueCategory || 'PENDING_OFFLINE',
              riskAssessment: orch.risk,
              verificationResults: orch.verCheck.results,
              actorId,
              departmentId: emp.departmentId ?? null,
            });
          }
          const recalc = await this.reconciliation.recalculateEmployeeDay(workspaceId, emp.id, op.dateKey, {
            actorId,
            now,
            overrideCheckOutAt: null,
            createIfMissing: true,
            prismaTx: txClient,
          });
          await this.emitAttendanceOutbox(
            'attendance.checked_in',
            workspaceId,
            actorId,
            'ATTENDANCE_RECORD',
            recalc?.record?.id || rec.id,
            {
              attendanceRecordId: recalc?.record?.id || rec.id,
              employeeId: emp.id,
              employeeCode: emp.employeeCode,
              employeeName: emp.fullName,
              userId: emp.userId || actorId,
              departmentId: emp.departmentId ?? null,
              branchId: emp.branchId ?? null,
              reportingManagerId: emp.reportingManagerId ?? null,
              dateKey: op.dateKey,
              status: recalc?.record?.status || rec.status,
              workMode,
              method: 'OFFLINE_SYNC',
            },
            txClient,
          );
          return { outcome: 'SYNCED' as const, verificationStatus: offlineVerStatus };
        }

        if (evt.eventType === 'CHECK_OUT') {
          if (!existing?.checkInAt || !isCurrentlyOpen) {
            await this.appendPunchEvent(
              {
                workspaceId,
                employeeId: emp.id,
                userId: actorId,
                attendanceRecordId: existing?.id ?? null,
                eventType: 'CHECK_OUT',
                method: 'OFFLINE_SYNC',
                workMode,
                occurredAt,
                dateKey: op.dateKey,
                idempotencyKey: evt.idempotencyKey,
                clientEventId: evt.clientEventId,
                isOffline: true,
                conflictStatus: 'CONFLICT',
                conflictReason: !existing?.checkInAt ? 'NO_ACTIVE_CHECKIN' : 'ALREADY_CHECKED_OUT',
                createdById: actorId,
              },
              txDb,
              Boolean(txClient),
            );
            return { outcome: 'CONFLICT' as const, code: 'CHECKOUT_CONFLICT', message: 'Cannot apply offline check-out against current server state.' };
          }
          const latestOpenStartMs = openWorkSess ? openWorkSess.startedAt.getTime() : existing.checkInAt.getTime();
          if (occurredAt.getTime() < latestOpenStartMs) {
            return { outcome: 'CONFLICT' as const, code: 'CHECKOUT_BEFORE_CHECKIN', message: 'Check-out timestamp precedes check-in.' };
          }
          const openSess = await txDb.attendanceSession.findMany({
            where: { workspaceId, attendanceRecordId: existing.id, endedAt: null },
          });
          const activeBrks = openSess.filter((s: any) => s.sessionType === 'BREAK');
          if (activeBrks.length > 0 && dayPolicy.checkoutDuringBreakPolicy === 'BLOCK') {
            return {
              outcome: 'CONFLICT' as const,
              code: 'CHECKOUT_BLOCKED_ON_BREAK',
              message: 'Cannot check out offline while a break session is active.',
            };
          }
          if (qrVerifiedMeta && this.channels && typeof (this.channels as any).consumeQrNonce === 'function') {
            await (this.channels as any).consumeQrNonce(workspaceId, emp.id, qrVerifiedMeta, 'CHECK_OUT', txClient);
          }
          for (const s of openSess) {
            await txDb.attendanceSession.update({
              where: { id: s.id },
              data: { endedAt: occurredAt, durationMinutes: Math.max(0, Math.round((occurredAt.getTime() - s.startedAt.getTime()) / 60_000)) },
            });
          }
          const offlineOutVer = orch.verificationStatus === 'VERIFIED' ? 'PENDING' : orch.verificationStatus;
          await txDb.attendanceRecord.update({
            where: { id: existing.id },
            data: {
              checkOutAt: occurredAt,
              rawCheckOutAt: existing.rawCheckOutAt || occurredAt,
              offlineSynced: true,
              selfieAssetId: existing.selfieAssetId || evt.selfieAssetId || null,
              qrVerified: existing.qrVerified || Boolean(qrVerifiedMeta),
              verificationStatus: offlineOutVer,
            },
          });
          await this.appendPunchEvent(
            {
              workspaceId,
              employeeId: emp.id,
              userId: actorId,
              attendanceRecordId: existing.id,
              eventType: 'CHECK_OUT',
              method: 'OFFLINE_SYNC',
              workMode,
              occurredAt,
              dateKey: op.dateKey,
              idempotencyKey: evt.idempotencyKey,
              clientEventId: evt.clientEventId,
              isOffline: true,
              locationData: punchLocationData,
              locationPurgedAt: capture.privacy.stripCoordinates && capture.hasCoords ? now : null,
              geofenceStatus:
                capture.effectiveInsidePlace === true
                  ? 'INSIDE'
                  : capture.effectiveInsidePlace === false
                    ? 'OUTSIDE'
                    : 'UNVERIFIED',
              distanceMeters: capture.distanceMeters,
              selfieAssetId: evt.selfieAssetId || null,
              qrTerminalId: qrVerifiedMeta?.terminalId || null,
              verificationResults: orch.verCheck.results,
              riskLevel: orch.risk.riskLevel,
              riskScore: orch.risk.riskScore,
              riskSignals: orch.risk.signals,
              deviceId: orch.devRes.deviceRecordId,
              deviceTrustStatus: orch.devRes.status,
              networkStatus: orch.netRes.network.networkResultStatus,
              ipHash: orch.netRes.ipHash,
              policyVersionId: dayPolicy.policyVersionId ?? null,
              createdById: actorId,
            },
            txDb,
            Boolean(txClient),
          );
          const recalcOut = await this.reconciliation.recalculateEmployeeDay(workspaceId, emp.id, op.dateKey, {
            actorId,
            now,
            overrideCheckOutAt: occurredAt,
            createIfMissing: true,
            prismaTx: txClient,
          });
          await this.emitAttendanceOutbox(
            'attendance.checked_out',
            workspaceId,
            actorId,
            'ATTENDANCE_RECORD',
            existing.id,
            {
              attendanceRecordId: existing.id,
              employeeId: emp.id,
              employeeCode: emp.employeeCode,
              employeeName: emp.fullName,
              userId: emp.userId || actorId,
              departmentId: emp.departmentId ?? null,
              branchId: emp.branchId ?? null,
              reportingManagerId: emp.reportingManagerId ?? null,
              dateKey: op.dateKey,
              status: recalcOut?.record?.status || existing.status,
              workMinutes: Number(recalcOut?.record?.workMinutes || 0),
              method: 'OFFLINE_SYNC',
            },
            txClient,
          );
          return { outcome: 'SYNCED' as const, verificationStatus: offlineOutVer };
        }

        if (evt.eventType === 'BREAK_START' && existing?.id && isCurrentlyOpen) {
          const activeBrk = existingSessions.find((s: any) => s.sessionType === 'BREAK' && !s.endedAt);
          if (activeBrk) {
            return { outcome: 'CONFLICT' as const, code: 'BREAK_ALREADY_ACTIVE', message: 'A break session is already open.' };
          }
          await txDb.attendanceSession.create({
            data: {
              workspaceId,
              attendanceRecordId: existing.id,
              employeeId: emp.id,
              userId: actorId,
              sessionType: 'BREAK',
              breakCategory: (evt as any).breakCategory || null,
              startedAt: occurredAt,
              workMode: existing.workMode,
              source: 'TRACKER',
              method: 'OFFLINE_SYNC',
              idempotencyKey: evt.idempotencyKey,
            },
          });
          await this.appendPunchEvent(
            {
              workspaceId,
              employeeId: emp.id,
              userId: actorId,
              attendanceRecordId: existing.id,
              eventType: 'BREAK_START',
              method: 'OFFLINE_SYNC',
              workMode,
              occurredAt,
              dateKey: op.dateKey,
              idempotencyKey: evt.idempotencyKey,
              clientEventId: evt.clientEventId,
              isOffline: true,
              createdById: actorId,
            },
            txDb,
            Boolean(txClient),
          );
          return { outcome: 'SYNCED' as const };
        }

        if (evt.eventType === 'BREAK_END' && existing?.id) {
          const activeBrk = await txDb.attendanceSession.findFirst({
            where: { workspaceId, attendanceRecordId: existing.id, sessionType: 'BREAK', endedAt: null },
            orderBy: { startedAt: 'desc' },
          });
          if (!activeBrk || occurredAt.getTime() < activeBrk.startedAt.getTime()) {
            return { outcome: 'CONFLICT' as const, code: 'NO_ACTIVE_BREAK', message: 'No matching active break for offline break end.' };
          }
          await txDb.attendanceSession.update({
            where: { id: activeBrk.id },
            data: { endedAt: occurredAt, durationMinutes: Math.max(1, Math.round((occurredAt.getTime() - activeBrk.startedAt.getTime()) / 60_000)) },
          });
          await this.appendPunchEvent(
            {
              workspaceId,
              employeeId: emp.id,
              userId: actorId,
              attendanceRecordId: existing.id,
              eventType: 'BREAK_END',
              method: 'OFFLINE_SYNC',
              workMode,
              occurredAt,
              dateKey: op.dateKey,
              idempotencyKey: evt.idempotencyKey,
              clientEventId: evt.clientEventId,
              isOffline: true,
              createdById: actorId,
            },
            txDb,
            Boolean(txClient),
          );
          await this.reconciliation.recalculateEmployeeDay(workspaceId, emp.id, op.dateKey, {
            actorId,
            now,
            prismaTx: txClient,
          });
          return { outcome: 'SYNCED' as const };
        }

        if (
          (evt.eventType === 'WORK_MODE_SWITCH' ||
            evt.eventType === 'FIELD_VISIT_CHECK_IN' ||
            evt.eventType === 'FIELD_VISIT_COMPLETE') &&
          existing?.id &&
          isCurrentlyOpen
        ) {
          const targetSessionType = evt.sessionType
            ? evt.sessionType.toUpperCase()
            : evt.eventType === 'FIELD_VISIT_CHECK_IN'
              ? 'FIELD'
              : workMode === 'REMOTE'
                ? 'REMOTE'
                : workMode === 'FIELD'
                  ? 'FIELD'
                  : 'WORK';
          for (const os of existingSessions.filter((s: any) => s.sessionType !== 'BREAK' && !s.endedAt)) {
            if (occurredAt.getTime() < new Date(os.startedAt).getTime()) {
              return { outcome: 'CONFLICT' as const, code: 'CHRONOLOGICAL_CONFLICT', message: 'Offline field event precedes open session start time.' };
            }
            const mins = Math.max(0, Math.round((occurredAt.getTime() - new Date(os.startedAt).getTime()) / 60_000));
            await txDb.attendanceSession.update({
              where: { id: os.id },
              data: { endedAt: occurredAt, durationMinutes: mins },
            });
          }
          const createdSeg = await txDb.attendanceSession.create({
            data: {
              workspaceId,
              attendanceRecordId: existing.id,
              employeeId: emp.id,
              userId: actorId,
              sessionType: targetSessionType,
              startedAt: occurredAt,
              workMode,
              locationId: evt.locationId || capture.matchedLocationId || null,
              fieldVisitId: evt.fieldVisitId || null,
              isPayableTravel: evt.isPayableTravel !== false,
              source: 'TRACKER',
              method: 'OFFLINE_SYNC',
              idempotencyKey: evt.idempotencyKey,
              geofenceStatus:
                capture.effectiveInsidePlace === true
                  ? 'INSIDE'
                  : capture.effectiveInsidePlace === false
                    ? 'OUTSIDE'
                    : 'UNVERIFIED',
              distanceMeters: capture.distanceMeters,
              locationFlags: capture.effectiveFlags,
              notes: evt.notes || null,
            },
          });
          if (evt.fieldVisitId && evt.eventType === 'FIELD_VISIT_CHECK_IN') {
            await txDb.fieldClientVisit
              .updateMany({
                where: { id: evt.fieldVisitId, workspaceId },
                data: {
                  status: 'CHECKED_IN',
                  actualArrivalAt: occurredAt,
                  checkInLatitude: capture.hasCoords && !capture.privacy.stripCoordinates ? capture.latitude : null,
                  checkInLongitude: capture.hasCoords && !capture.privacy.stripCoordinates ? capture.longitude : null,
                  checkInAccuracyMeters: capture.accuracyMeters ?? null,
                  checkInInsideGeofence: capture.effectiveInsidePlace,
                  attendanceRecordId: existing.id,
                  attendanceSessionId: createdSeg.id,
                },
              })
              .catch(() => null);
          } else if (evt.fieldVisitId && evt.eventType === 'FIELD_VISIT_COMPLETE') {
            await txDb.fieldClientVisit
              .updateMany({
                where: { id: evt.fieldVisitId, workspaceId },
                data: {
                  status: 'COMPLETED',
                  actualDepartureAt: occurredAt,
                  checkOutLatitude: capture.hasCoords && !capture.privacy.stripCoordinates ? capture.latitude : null,
                  checkOutLongitude: capture.hasCoords && !capture.privacy.stripCoordinates ? capture.longitude : null,
                  checkOutAccuracyMeters: capture.accuracyMeters ?? null,
                  outcome: evt.visitOutcome || 'COMPLETED_OFFLINE',
                  notes: evt.notes || undefined,
                },
              })
              .catch(() => null);
          }
          await txDb.attendanceRecord.update({
            where: { id: existing.id },
            data: {
              workMode,
              offlineSynced: true,
              ...(evt.locationId || capture.matchedLocationId
                ? {
                    activeLocationId: evt.locationId || capture.matchedLocationId,
                    activeLocationName: capture.placeName || existing.activeLocationName,
                  }
                : {}),
            },
          });
          await this.appendPunchEvent(
            {
              workspaceId,
              employeeId: emp.id,
              userId: actorId,
              attendanceRecordId: existing.id,
              eventType: evt.eventType,
              method: 'OFFLINE_SYNC',
              workMode,
              occurredAt,
              dateKey: op.dateKey,
              idempotencyKey: evt.idempotencyKey,
              clientEventId: evt.clientEventId,
              isOffline: true,
              locationData: punchLocationData,
              createdById: actorId,
            },
            txDb,
            Boolean(txClient),
          );
          await this.reconciliation.recalculateEmployeeDay(workspaceId, emp.id, op.dateKey, {
            actorId,
            now,
            prismaTx: txClient,
          });
          return { outcome: 'SYNCED' as const };
        }

        return { outcome: 'CONFLICT' as const, code: 'UNAPPLICABLE_EVENT', message: 'Event state mismatch against current server record.' };
      });

      let evtOutcome: Awaited<ReturnType<typeof applyEvent>> | { outcome: 'DUPLICATE_IDEMPOTENT' | 'CONFLICT' | 'REJECTED' | 'RETRY'; code?: string; message?: string; verificationStatus?: string };
      try {
        evtOutcome = await applyEvent();
      } catch (err: any) {
        const response = (typeof err?.getResponse === 'function' ? err.getResponse() : null) as Record<string, any> | null;
        if (err?.code === 'P2002') {
          try {
            const raceHit = await this.findIdempotentPunchRecord(workspaceId, evt.idempotencyKey, undefined, emp.id, {
              eventType: evt.eventType,
              workMode: evt.workMode || undefined,
              clientEventId: evt.clientEventId,
              occurredAt,
              maxOccurredAtSkewMs: 1_000,
            });
            evtOutcome = {
              outcome: 'DUPLICATE_IDEMPOTENT',
              code: 'DUPLICATE_IDEMPOTENT',
              verificationStatus: raceHit?.record?.verificationStatus,
            };
          } catch (conflictErr: any) {
            const cResp = (typeof conflictErr?.getResponse === 'function' ? conflictErr.getResponse() : null) as Record<string, any> | null;
            evtOutcome = {
              outcome: 'CONFLICT',
              code: cResp?.code || 'IDEMPOTENCY_CONFLICT',
              message: cResp?.message || 'This punch identifier was concurrently submitted with a conflicting payload.',
            };
          }
        } else if (response) {
          evtOutcome = {
            outcome: response.code === 'IDEMPOTENCY_CONFLICT' ? 'CONFLICT' : 'REJECTED',
            code: response.code || 'PUNCH_REJECTED',
            message: response.message,
          };
        } else {
          // Later events build on this one. Stop here and let the device send the rest of the queue again.
          outcomes.push({
            idempotencyKey: evt.idempotencyKey,
            eventType: evt.eventType,
            dateKey: op.dateKey,
            outcome: 'RETRY',
            code: 'SYNC_INTERRUPTED',
            message: 'The server could not save this punch. It stays on the device and is sent again.',
          });
          break;
        }
      }

      if (
        evt.eventType === 'CHECK_IN' &&
        (evtOutcome.outcome === 'REJECTED' ||
          (evtOutcome.outcome === 'CONFLICT' && evtOutcome.code !== 'ALREADY_CHECKED_IN'))
      ) {
        failedCheckInDates.add(op.dateKey);
      }

      outcomes.push({
        idempotencyKey: evt.idempotencyKey,
        eventType: evt.eventType,
        dateKey: op.dateKey,
        ...evtOutcome,
      });
    }

    const syncedCount = outcomes.filter((o) => o.outcome === 'SYNCED' || o.outcome === 'DUPLICATE_IDEMPOTENT').length;
    const conflictCount = outcomes.filter((o) => o.outcome === 'CONFLICT').length;

    if (syncedCount > 0 || conflictCount > 0) {
      await this.emitAttendanceOutbox('attendance.offline_synced', workspaceId, actorId, 'ATTENDANCE', emp.id, {
        employeeId: emp.id,
        userId: actorId,
        departmentId: emp.departmentId ?? null,
        branchId: emp.branchId ?? null,
        syncedCount,
        conflictCount,
        total: sorted.length,
      });
    }

    return {
      total: sorted.length,
      syncedCount,
      conflictCount,
      outcomes,
    };
  }

  async runMissingPunchSweep(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId });
    const [missingRes, absenceRes] = await Promise.all([
      this.reconciliation.runMissingPunchSweep(workspaceId, 7, actorId),
      typeof (this.reconciliation as any).runAbsenceSweep === 'function'
        ? (this.reconciliation as any).runAbsenceSweep(workspaceId, 7, actorId)
        : Promise.resolve({ evaluated: 0, markedAbsent: 0, flaggedForReview: 0, absentEventsEmitted: 0 }),
    ]);
    return {
      ...missingRes,
      absentEvaluated: absenceRes.evaluated,
      markedAbsent: absenceRes.markedAbsent,
      flaggedUnloggedForReview: absenceRes.flaggedForReview,
      absentEventsEmitted: absenceRes.absentEventsEmitted,
    };
  }

  /**
   * Extensible external biometric / access-control device punch ingestion endpoint.
   */
  async ingestBiometricWebhook(
    workspaceId: string,
    adapterId: string,
    dto: IngestDeviceWebhookDto,
    auth: { secretHeader?: string; signatureHeader?: string; rawBody?: string },
  ) {
    await this.assertMethodAllowed(workspaceId, 'BIOMETRIC_WEBHOOK');
    if (!this.channels) {
      throw new BadRequestException({ code: 'CHANNELS_UNAVAILABLE', message: 'Device channel handler unavailable.' });
    }
    const adapter = await this.channels.verifyAndLoadWebhookAdapter(
      workspaceId,
      adapterId,
      auth.secretHeader,
      auth.signatureHeader,
      auth.rawBody,
    );

    const errors: Array<{ index: number; identifier: string; reason: string }> = [];
    let processedCount = 0;

    for (let idx = 0; idx < (dto.events || []).length; idx += 1) {
      const ev = dto.events[idx];
      const occurredAt = new Date(ev.occurredAt);
      if (!Number.isFinite(occurredAt.getTime())) {
        errors.push({ index: idx, identifier: ev.identifier, reason: 'Invalid occurredAt timestamp' });
        continue;
      }

      // Map identifier via active AttendanceEmployeeCredential first, then fallback to Employee.employeeCode
      const cred = await (this.prisma as any).attendanceEmployeeCredential
        .findFirst({
          where: {
            workspaceId,
            externalBadgeId: ev.identifier.trim(),
            status: 'ACTIVE',
            OR: [{ adapterId: adapter.id }, { adapterId: null }],
          },
          include: { employee: true },
        })
        .catch(() => null);

      const employee =
        cred?.employee ||
        (await this.prisma.employee.findFirst({
          where: { workspaceId, employeeCode: ev.identifier.trim(), deletedAt: null },
        }));

      if (!employee || employee.deletedAt || (employee.status && employee.status !== 'ACTIVE')) {
        errors.push({
          index: idx,
          identifier: ev.identifier,
          reason: !employee ? 'Employee or badge credential not found' : 'Employee is not active in this workspace',
        });
        continue;
      }

      const extId = ev.externalEventId || `${adapter.id}:${ev.identifier}:${occurredAt.toISOString()}`;
      const existingHit = await this.findIdempotentPunchRecord(workspaceId, `bio:${extId}`, undefined, employee.id, {
        occurredAt,
      });
      if (existingHit) {
        processedCount += 1;
        continue;
      }

      const wasProcessed = await this.runWithEmployeeLock(workspaceId, employee.id, async (txDb, txClient) => {
        const innerHit = await this.findIdempotentPunchRecord(workspaceId, `bio:${extId}`, txDb, employee.id, {
          occurredAt,
        });
        if (innerHit) return true;

        const op = await this.reconciliation.resolveOperationalDateKeyForEmployee(
          workspaceId,
          employee,
          occurredAt,
          'AUTO',
          txClient,
        );
        const existingRec = await txDb.attendanceRecord.findUnique({
          where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date: op.dateUtc } },
          include: { sessions: { orderBy: { startedAt: 'asc' } } },
        });
        const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, op.dateKey, txClient, {
          employeeId: employee.id,
        });
        const recLocked = Boolean(existingRec?.payrollLockedAt || (existingRec as any)?.periodLockedAt || lockedPeriod);
        if (recLocked) {
          errors.push({ index: idx, identifier: ev.identifier, reason: `Date ${op.dateKey} is locked by closed attendance/payroll period` });
          return false;
        }
        const workMode = (ev.workMode || employee.workMode || 'ON_SITE').toUpperCase();
        const typeUpper = (ev.eventType || 'AUTO').toUpperCase();
        const hasOpenWork = Boolean(existingRec?.sessions?.some((s: any) => s.sessionType !== 'BREAK' && !s.endedAt)) ||
          Boolean(existingRec?.checkInAt && !existingRec?.checkOutAt);
        const resolvedAction =
          typeUpper === 'AUTO' ? (hasOpenWork ? 'CHECK_OUT' : 'CHECK_IN') : typeUpper;

        if (resolvedAction === 'CHECK_OUT' && existingRec?.checkInAt && occurredAt.getTime() < new Date(existingRec.checkInAt).getTime()) {
          errors.push({ index: idx, identifier: ev.identifier, reason: 'Check-out timestamp precedes active check-in time' });
          return false;
        }

        const bioVerResults = [
          {
            method: 'BIOMETRIC',
            status: 'PASSED',
            reason: `Verified via signed biometric adapter webhook "${adapter.name}".`,
            evidenceRef: adapter.id,
            timestamp: occurredAt.toISOString(),
            policyVersionId: null,
          },
        ];

        let rec: any = existingRec;
        if (resolvedAction === 'CHECK_IN') {
          if (!rec) {
            rec = await txDb.attendanceRecord.create({
              data: {
                workspaceId,
                employeeId: employee.id,
                userId: employee.userId,
                date: op.dateUtc,
                status: 'PRESENT',
                workMode,
                checkInAt: occurredAt,
                rawCheckInAt: occurredAt,
                rawSource: 'BIOMETRIC_WEBHOOK',
                source: 'TRACKER',
                shiftId: op.shift.id,
                shiftVersion: op.shift.shiftVersion ?? null,
                verificationStatus: 'VERIFIED',
              },
            });
          } else {
            rec = await txDb.attendanceRecord.update({
              where: { id: rec.id },
              data: {
                checkInAt: rec.checkInAt || occurredAt,
                checkOutAt: null,
                rawCheckInAt: rec.rawCheckInAt || occurredAt,
                workMode,
                verificationStatus: rec.verificationStatus === 'NONE' ? 'VERIFIED' : rec.verificationStatus,
              },
            });
          }
          await txDb.attendanceSession.create({
            data: {
              workspaceId,
              attendanceRecordId: rec.id,
              employeeId: employee.id,
              userId: employee.userId,
              sessionType: workMode === 'REMOTE' ? 'REMOTE' : workMode === 'FIELD' ? 'FIELD' : 'WORK',
              startedAt: occurredAt,
              workMode,
              source: 'BIOMETRIC_WEBHOOK',
              method: 'BIOMETRIC_WEBHOOK',
              verificationResults: bioVerResults as any,
              idempotencyKey: `bio:${extId}`,
            },
          });
        } else if (resolvedAction === 'CHECK_OUT' && rec) {
          const openSess = await txDb.attendanceSession.findMany({
            where: { workspaceId, attendanceRecordId: rec.id, endedAt: null },
          });
          for (const s of openSess) {
            await txDb.attendanceSession.update({
              where: { id: s.id },
              data: { endedAt: occurredAt, durationMinutes: Math.max(0, Math.round((occurredAt.getTime() - s.startedAt.getTime()) / 60_000)) },
            });
          }
          rec = await txDb.attendanceRecord.update({
            where: { id: rec.id },
            data: {
              checkOutAt: occurredAt,
              rawCheckOutAt: rec.rawCheckOutAt || occurredAt,
              verificationStatus: rec.verificationStatus === 'NONE' ? 'VERIFIED' : rec.verificationStatus,
            },
          });
        } else if (resolvedAction === 'BREAK_START' && rec) {
          await txDb.attendanceSession.create({
            data: {
              workspaceId,
              attendanceRecordId: rec.id,
              employeeId: employee.id,
              userId: employee.userId,
              sessionType: 'BREAK',
              startedAt: occurredAt,
              workMode: rec.workMode,
              source: 'BIOMETRIC_WEBHOOK',
              method: 'BIOMETRIC_WEBHOOK',
              idempotencyKey: `bio:${extId}`,
            },
          });
        } else if (resolvedAction === 'BREAK_END' && rec) {
          const activeBrk = await txDb.attendanceSession.findFirst({
            where: { workspaceId, attendanceRecordId: rec.id, sessionType: 'BREAK', endedAt: null },
            orderBy: { startedAt: 'desc' },
          });
          if (activeBrk) {
            await txDb.attendanceSession.update({
              where: { id: activeBrk.id },
              data: { endedAt: occurredAt, durationMinutes: Math.max(1, Math.round((occurredAt.getTime() - activeBrk.startedAt.getTime()) / 60_000)) },
            });
          }
        }

        await this.appendPunchEvent(
          {
            workspaceId,
            employeeId: employee.id,
            userId: employee.userId,
            attendanceRecordId: rec?.id ?? null,
            eventType: resolvedAction,
            method: 'BIOMETRIC_WEBHOOK',
            workMode,
            occurredAt,
            dateKey: op.dateKey,
            idempotencyKey: `bio:${extId}`,
            deviceAdapterId: adapter.id,
            externalEventId: extId,
            deviceMeta: ev.deviceMeta || null,
            verificationResults: bioVerResults,
          },
          txDb,
          Boolean(txClient),
        );

        await this.reconciliation.recalculateEmployeeDay(workspaceId, employee.id, op.dateKey, {
          now: new Date(),
          overrideCheckOutAt: resolvedAction === 'CHECK_IN' ? null : undefined,
          createIfMissing: true,
          prismaTx: txClient,
        });
        return true;
      });

      if (wasProcessed) {
        processedCount += 1;
      }
    }

    const log = await this.channels.recordDeviceSyncLog({
      workspaceId,
      adapterId: adapter.id,
      direction: 'PUSH',
      receivedCount: (dto.events || []).length,
      processedCount,
      rejectedCount: errors.length,
      errors,
    });

    return {
      adapterId: adapter.id,
      status: log.status,
      receivedCount: log.receivedCount,
      processedCount: log.processedCount,
      rejectedCount: log.rejectedCount,
      errors,
    };
  }
}
