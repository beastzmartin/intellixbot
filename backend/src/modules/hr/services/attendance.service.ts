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
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { PrismaService } from '../../../core/database/prisma.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { AuditService } from '../../audit/audit.service';
import { resolveWorkspaceTimeBoundaries } from '../../dashboards/helpers/dashboard-metrics.helper';
import { OutboxService } from '../../events/services/outbox.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { buildConditionalApprovalDefinition, formatDateKeyInTz } from '../../hrms/domain/workforce-calculator';
import {
  deriveAttendanceLiveState,
  EffectiveAttendancePolicy,
} from '../domain/attendance-calculator';
import { evaluateVerificationRequirements } from '../domain/attendance-policy.domain';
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
import { AttendanceChannelsService } from './attendance-channels.service';
import { AttendanceReconciliationService } from './attendance-reconciliation.service';
import { EmployeesService } from './employees.service';

const VALID_WORK_MODES = ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'] as const;
const DEFAULT_MAX_LIVE_GPS_AGE_SECONDS = 900;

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
    phase: 'CHECK_IN' | 'CHECK_OUT';
    isOffline?: boolean;
    latitude?: unknown;
    longitude?: unknown;
    accuracyMeters?: unknown;
    clientRecordedAt?: string;
    isMocked?: boolean;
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
      if (!Number.isFinite(fixDate.getTime()) || fixDate.getTime() > nowMs + 5 * 60_000) {
        throw new BadRequestException({
          code: 'INVALID_GPS_TIMESTAMP',
          message: 'Location reading timestamp is invalid or too far in the future.',
        });
      }
      const maxAgeMs =
        Math.max(
          60,
          Number(wsSettings?.locationPolicy?.maxCoordinateAgeSeconds ?? DEFAULT_MAX_LIVE_GPS_AGE_SECONDS),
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

    if (params.isMocked && (gpsRequired || (workMode === 'ON_SITE' && policy.geofenceEnforcement === 'BLOCK'))) {
      throw new ForbiddenException({
        code: 'MOCK_LOCATION_DETECTED',
        message: 'Simulated or mocked GPS locations are not permitted by workspace attendance policy.',
        reasonCode: 'MOCKED',
        workMode,
      });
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
      const geo = await this.channels.evaluateCoordinates(
        workspaceId,
        latNum,
        lngNum,
        accNum,
        Boolean(params.isMocked),
      );
      if (geo.evaluated) {
        effectiveInsidePlace = geo.insidePlace;
        distanceMeters = geo.distanceMeters;
        radiusMeters = geo.radiusMeters ?? null;
        placeName = geo.placeName ?? null;
        matchedLocationId = geo.placeId ?? null;
        const combinedFlags = [effectiveFlags, geo.flags].filter(Boolean).join(',');
        effectiveFlags = combinedFlags || null;

        if (workMode === 'ON_SITE' && policy.geofenceEnforcement === 'BLOCK') {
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
            throw new ForbiddenException({
              code: geo.containment === 'UNCERTAIN' ? 'GEOFENCE_UNCERTAIN' : 'GEOFENCE_OUTSIDE_BLOCKED',
              message:
                geo.containment === 'UNCERTAIN'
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

  private async assertMethodAllowed(
    workspaceId: string,
    method: string,
    flags?: { hasCoords?: boolean; hasQr?: boolean; hasSelfie?: boolean },
  ) {
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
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
    const consentRow =
      typeof (this.prisma as any).locationConsent?.findUnique === 'function'
        ? await (this.prisma as any).locationConsent
          .findUnique({ where: { workspaceId_userId: { workspaceId, userId } } })
          .catch(() => null)
        : null;
    const consentStatus: string = consentRow?.status || 'NONE';
    const consentRequired = Boolean(settings?.locationPolicy?.consentRequired);
    const storeRawCoordinates = settings?.locationPolicy?.storeRawCoordinates !== false;
    if (!hasCoords) {
      return { consentMissing: false, stripCoordinates: !storeRawCoordinates, consentStatus };
    }
    if (consentRequired && consentStatus !== 'GRANTED') {
      if (gpsRequired) {
        throw new ForbiddenException({
          code: 'LOCATION_CONSENT_REQUIRED',
          message: 'Location collection consent must be granted before GPS attendance verification can proceed.',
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
          await rawTx
            .$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1))`, `att:${workspaceId}:${employeeId}`)
            .catch(() => null);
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
  ) {
    if (!idempotencyKey || !(db as any).attendancePunchEvent?.findUnique) return null;
    const existingEvt = await (db as any).attendancePunchEvent
      .findUnique({
        where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey } },
      })
      .catch(() => null);
    if (!existingEvt) return null;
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
      geofenceStatus?: string | null;
      distanceMeters?: number | null;
      selfieAssetId?: string | null;
      qrTerminalId?: string | null;
      deviceAdapterId?: string | null;
      externalEventId?: string | null;
      deviceMeta?: Record<string, unknown> | null;
      rawPayload?: Record<string, unknown> | null;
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
          geofenceStatus: data.geofenceStatus ?? null,
          distanceMeters: data.distanceMeters ?? null,
          selfieAssetId: data.selfieAssetId ?? null,
          qrTerminalId: data.qrTerminalId ?? null,
          deviceAdapterId: data.deviceAdapterId ?? null,
          externalEventId: data.externalEventId ?? null,
          deviceMeta: (data.deviceMeta as Prisma.InputJsonValue) ?? Prisma.JsonNull,
          rawPayload: (data.rawPayload as Prisma.InputJsonValue) ?? Prisma.JsonNull,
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

  private normalizeDateUtc(input?: string | Date): Date {
    const d = input ? new Date(input) : new Date();
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  }

  private async getWorkspaceTodayDateUtc(workspaceId: string): Promise<{ dateUtc: Date; dateKey: string }> {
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
    const boundaries = resolveWorkspaceTimeBoundaries(tz);
    const [y, m, d] = boundaries.todayKey.split('-').map((n) => parseInt(n, 10));
    return {
      dateUtc: new Date(Date.UTC(y, m - 1, d)),
      dateKey: boundaries.todayKey,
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

  async ensureEmployeeRecord(workspaceId: string, userId: string) {
    let emp = await this.prisma.employee.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
    });
    if (!emp) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { displayName: true, email: true, phoneNumber: true, avatarUrl: true },
      });
      const membership = await this.prisma.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId, userId } },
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
    }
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
        take: 250,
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

      return records.map((r) =>
        this.withLiveState({
          ...r,
          locationStamps: stampMap.get(r.id) || [],
        }),
      );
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

  async checkIn(actorId: string, workspaceId: string, dto: CheckInDto = {}) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const emp = await this.ensureEmployeeRecord(workspaceId, actorId);

    const idemHit = await this.findIdempotentPunchRecord(workspaceId, dto.idempotencyKey);
    if (idemHit?.record) {
      return idemHit.record;
    }

    const now = new Date();
    const { dateKey, dateUtc, shift } = await this.reconciliation.resolveOperationalDateKeyForEmployee(
      workspaceId,
      emp,
      now,
      'CHECK_IN',
    );
    const policy = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, dateUtc);

    const rawModeInput = (dto.workMode || (dto.isWfh ? 'REMOTE' : undefined) || emp.workMode || 'ON_SITE').toUpperCase();
    const requestedMode = rawModeInput === 'WFH' ? 'REMOTE' : rawModeInput;
    if (!(VALID_WORK_MODES as readonly string[]).includes(requestedMode)) {
      throw new BadRequestException({
        code: 'INVALID_WORK_MODE',
        message: `Unsupported workMode "${requestedMode}".`,
        workMode: requestedMode,
      });
    }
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

    let qrVerifiedMeta: { terminalId: string; branchId: string | null; terminalName: string; terminalCode: string; locationId: string | null; nonce: string; exp: number } | null = null;
    if (dto.qrToken && this.channels) {
      if (typeof (this.channels as any).verifyQrTokenMetadata === 'function') {
        qrVerifiedMeta = await (this.channels as any).verifyQrTokenMetadata(workspaceId, dto.qrToken);
      } else {
        const consumed = await this.channels.verifyAndConsumeQrToken(workspaceId, emp.id, dto.qrToken, 'CHECK_IN');
        qrVerifiedMeta = { ...consumed, exp: Math.floor(Date.now() / 1000) + 60 };
      }
    } else if (policy.qrVerificationMode === 'REQUIRED_ON_SITE' && requestedMode === 'ON_SITE') {
      throw new ForbiddenException({
        code: 'QR_VERIFICATION_REQUIRED',
        message: 'On-site check-in requires scanning a valid office QR code.',
        workMode: requestedMode,
      });
    }

    if (dto.selfieAssetId && this.channels) {
      await this.channels.verifySelfieOwnership(workspaceId, actorId, dto.selfieAssetId);
    } else if (
      policy.selfieVerificationMode === 'REQUIRED_ALL' ||
      (policy.selfieVerificationMode === 'REQUIRED_ON_SITE' && requestedMode === 'ON_SITE')
    ) {
      throw new ForbiddenException({
        code: 'SELFIE_VERIFICATION_REQUIRED',
        message: 'Your attendance policy requires selfie verification before checking in.',
        workMode: requestedMode,
      });
    }

    const hasLatInput = dto.latitude !== undefined && dto.latitude !== null;
    const hasLngInput = dto.longitude !== undefined && dto.longitude !== null;
    const method = (
      dto.method ||
      (qrVerifiedMeta ? 'QR' : dto.selfieAssetId ? 'SELFIE' : hasLatInput && hasLngInput ? 'GPS' : 'WEB')
    ).toUpperCase();
    const wsSettings = await this.assertMethodAllowed(workspaceId, method, {
      hasCoords: hasLatInput || hasLngInput,
      hasQr: Boolean(dto.qrToken || qrVerifiedMeta),
      hasSelfie: Boolean(dto.selfieAssetId),
    });

    const capture = await this.evaluateCaptureCoordinates({
      workspaceId,
      actorId,
      workMode: requestedMode,
      policy,
      wsSettings,
      method,
      hasQr: Boolean(qrVerifiedMeta),
      phase: 'CHECK_IN',
      latitude: dto.latitude,
      longitude: dto.longitude,
      accuracyMeters: dto.accuracyMeters,
      clientRecordedAt: dto.clientRecordedAt,
      isMocked: dto.isMocked,
    });

    const verCheck = evaluateVerificationRequirements(policy, {
      workMode: requestedMode,
      method,
      hasValidCoords: capture.hasCoords && !capture.privacy.consentMissing,
      accuracyMeters: capture.accuracyMeters,
      hasQr: Boolean(qrVerifiedMeta),
      hasSelfie: Boolean(dto.selfieAssetId),
      matchedLocationId: capture.matchedLocationId,
      shiftRequiredMethods: shift.requiredMethods ?? null,
    });
    if (!verCheck.ok) {
      throw new ForbiddenException({
        code: verCheck.code,
        message: verCheck.message,
        workMode: requestedMode,
        missingFactors: verCheck.missingFactors,
      });
    }
    if (verCheck.flags.length) {
      capture.effectiveFlags = [capture.effectiveFlags, ...verCheck.flags].filter(Boolean).join(',');
    }

    const verificationStatus =
      capture.effectiveFlags?.includes('MOCKED') || capture.effectiveInsidePlace === false
        ? 'FLAGGED'
        : qrVerifiedMeta || dto.selfieAssetId || capture.effectiveInsidePlace === true
          ? 'VERIFIED'
          : 'NONE';

    const txOutcome = await this.runWithEmployeeLock(workspaceId, emp.id, async (txDb, txClient) => {
      const innerIdem = await this.findIdempotentPunchRecord(workspaceId, dto.idempotencyKey, txDb);
      if (innerIdem?.record) {
        return { replayed: true, record: innerIdem.record };
      }

      const existing = await txDb.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dateUtc } },
        include: { sessions: { orderBy: { startedAt: 'asc' } } },
      });
      const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, dateKey, txClient);

      if (existing?.payrollLockedAt || (existing as any)?.periodLockedAt || lockedPeriod) {
        throw new ConflictException({
          code: existing?.payrollLockedAt ? 'PAYROLL_PERIOD_LOCKED' : 'ATTENDANCE_PERIOD_LOCKED',
          message: 'Attendance for this date is locked by a closed attendance/payroll period. Submit a regularization request or reopen the period.',
        });
      }

      const existingSessions = existing?.sessions || [];
      const openSession = existingSessions.find((s: any) => !s.endedAt);
      const isCurrentlyOpen = Boolean(openSession) || Boolean(existing?.checkInAt && !existing?.checkOutAt);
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
            selfieAssetId: dto.selfieAssetId || null,
            qrVerified: Boolean(qrVerifiedMeta),
            verificationStatus,
            idempotencyKey: dto.idempotencyKey || null,
            notes: dto.notes,
          },
        });
      } else {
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
            verificationStatus:
              existing.verificationStatus === 'NONE' || verificationStatus === 'FLAGGED'
                ? verificationStatus
                : existing.verificationStatus,
            notes: dto.notes ? [existing.notes, dto.notes].filter(Boolean).join(' | ') : existing.notes,
          },
        });
      }

      await txDb.attendanceSession.create({
        data: {
          workspaceId,
          attendanceRecordId: baseRecord.id,
          employeeId: emp.id,
          userId: actorId,
          sessionType: requestedMode === 'REMOTE' ? 'REMOTE' : requestedMode === 'FIELD' ? 'FIELD' : 'WORK',
          startedAt: now,
          workMode: requestedMode,
          source: 'TRACKER',
          method,
          selfieAssetId: dto.selfieAssetId || null,
          qrTerminalId: qrVerifiedMeta?.terminalId || null,
          clientEventId: dto.clientEventId || null,
          idempotencyKey: dto.idempotencyKey || null,
          geofenceStatus:
            capture.effectiveInsidePlace === true
              ? 'INSIDE'
              : capture.effectiveInsidePlace === false
                ? 'OUTSIDE'
                : 'UNVERIFIED',
          distanceMeters: capture.distanceMeters,
          locationFlags: capture.effectiveFlags,
          notes: dto.notes || null,
        },
      });

      await this.appendPunchEvent(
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
          geofenceStatus:
            capture.effectiveInsidePlace === true
              ? 'INSIDE'
              : capture.effectiveInsidePlace === false
                ? 'OUTSIDE'
                : 'UNVERIFIED',
          distanceMeters: capture.distanceMeters,
          selfieAssetId: dto.selfieAssetId || null,
          qrTerminalId: qrVerifiedMeta?.terminalId || null,
          createdById: actorId,
        },
        txDb,
        Boolean(txClient),
      );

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

      return { replayed: false, record: this.withLiveState(rec, policy) };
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
        dateKey,
        status: txOutcome.record.status,
        lateMinutes: txOutcome.record.lateMinutes,
        discrepancyCode: txOutcome.record.discrepancyCode,
        workMode: requestedMode,
        method,
        qrVerified: Boolean(qrVerifiedMeta),
      },
    });

    return txOutcome.record;
  }

  async checkOut(actorId: string, workspaceId: string, dto: CheckInDto = {}) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const emp = await this.ensureEmployeeRecord(workspaceId, actorId);

    const idemHit = await this.findIdempotentPunchRecord(workspaceId, dto.idempotencyKey);
    if (idemHit?.record) {
      return idemHit.record;
    }

    let qrVerifiedMeta: { terminalId: string; branchId: string | null; terminalName: string; terminalCode: string; locationId: string | null; nonce: string; exp: number } | null = null;
    if (dto.qrToken && this.channels) {
      if (typeof (this.channels as any).verifyQrTokenMetadata === 'function') {
        qrVerifiedMeta = await (this.channels as any).verifyQrTokenMetadata(workspaceId, dto.qrToken);
      } else {
        const consumed = await this.channels.verifyAndConsumeQrToken(workspaceId, emp.id, dto.qrToken, 'CHECK_OUT');
        qrVerifiedMeta = { ...consumed, exp: Math.floor(Date.now() / 1000) + 60 };
      }
    }
    if (dto.selfieAssetId && this.channels) {
      await this.channels.verifySelfieOwnership(workspaceId, actorId, dto.selfieAssetId);
    }

    const now = new Date();
    const { dateKey, dateUtc } = await this.reconciliation.resolveOperationalDateKeyForEmployee(
      workspaceId,
      emp,
      now,
      'CHECK_OUT',
    );

    const hasLatInput = dto.latitude !== undefined && dto.latitude !== null;
    const hasLngInput = dto.longitude !== undefined && dto.longitude !== null;
    const method = (
      dto.method ||
      (qrVerifiedMeta ? 'QR' : dto.selfieAssetId ? 'SELFIE' : hasLatInput && hasLngInput ? 'GPS' : 'WEB')
    ).toUpperCase();
    const wsSettings = await this.assertMethodAllowed(workspaceId, method, {
      hasCoords: hasLatInput || hasLngInput,
      hasQr: Boolean(dto.qrToken || qrVerifiedMeta),
      hasSelfie: Boolean(dto.selfieAssetId),
    });

    const txResult = await this.runWithEmployeeLock(workspaceId, emp.id, async (txDb, txClient) => {
      const innerIdem = await this.findIdempotentPunchRecord(workspaceId, dto.idempotencyKey, txDb);
      if (innerIdem?.record) {
        return { replayed: true as const, record: innerIdem.record };
      }

      let existing: any = await txDb.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dateUtc } },
        include: { sessions: { orderBy: { startedAt: 'asc' } } },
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
            include: { sessions: { orderBy: { startedAt: 'asc' } } },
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
            include: { sessions: { orderBy: { startedAt: 'asc' } } },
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

      const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, resolvedKey, txClient);
      if (existing.payrollLockedAt || (existing as any).periodLockedAt || lockedPeriod) {
        throw new ConflictException({
          code: existing.payrollLockedAt ? 'PAYROLL_PERIOD_LOCKED' : 'ATTENDANCE_PERIOD_LOCKED',
          message: 'Attendance for this date is locked by a closed attendance/payroll period. Submit a regularization request or reopen the period.',
        });
      }

      const policy = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, existing.date, undefined, txClient);
      const effectiveMode = (existing.workMode || 'ON_SITE').toUpperCase();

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
        phase: 'CHECK_OUT',
        latitude: dto.latitude,
        longitude: dto.longitude,
        accuracyMeters: dto.accuracyMeters,
        clientRecordedAt: dto.clientRecordedAt,
        isMocked: dto.isMocked,
      });

      const verCheck = evaluateVerificationRequirements(policy, {
        workMode: effectiveMode,
        method,
        hasValidCoords: capture.hasCoords && !capture.privacy.consentMissing,
        accuracyMeters: capture.accuracyMeters,
        hasQr: Boolean(qrVerifiedMeta),
        hasSelfie: Boolean(dto.selfieAssetId),
        matchedLocationId: capture.matchedLocationId,
      });
      if (!verCheck.ok) {
        throw new ForbiddenException({
          code: verCheck.code,
          message: verCheck.message,
          workMode: effectiveMode,
          missingFactors: verCheck.missingFactors,
        });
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

      for (const sess of openSessions.filter((s: any) => s.sessionType !== 'BREAK')) {
        const mins = Math.max(0, Math.round((now.getTime() - sess.startedAt.getTime()) / 60_000));
        await txDb.attendanceSession.update({
          where: { id: sess.id },
          data: { endedAt: now, durationMinutes: mins },
        });
      }

      await txDb.attendanceRecord.update({
        where: { id: existing.id },
        data: {
          checkOutAt: now,
          rawCheckOutAt: existing.rawCheckOutAt || now,
          ...(capture.effectiveFlags?.includes('MOCKED') ? { verificationStatus: 'FLAGGED' } : {}),
          notes: dto.notes ? [existing.notes, dto.notes].filter(Boolean).join(' | ') : existing.notes,
        },
      });

      await this.appendPunchEvent(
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
          geofenceStatus:
            capture.effectiveInsidePlace === true
              ? 'INSIDE'
              : capture.effectiveInsidePlace === false
                ? 'OUTSIDE'
                : 'UNVERIFIED',
          distanceMeters: capture.distanceMeters,
          selfieAssetId: dto.selfieAssetId || null,
          qrTerminalId: qrVerifiedMeta?.terminalId || null,
          createdById: actorId,
        },
        txDb,
        Boolean(txClient),
      );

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

  async startBreak(actorId: string, workspaceId: string, notes?: string, method = 'WEB', idempotencyKey?: string, breakCategory?: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const emp = await this.ensureEmployeeRecord(workspaceId, actorId);
    const now = new Date();

    return this.runWithEmployeeLock(workspaceId, emp.id, async (txDb, txClient) => {
      if (idempotencyKey) {
        const hit = await this.findIdempotentPunchRecord(workspaceId, idempotencyKey, txDb);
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

      return { ...session, liveState: 'ON_BREAK' };
    });
  }

  async endBreak(actorId: string, workspaceId: string, method = 'WEB', idempotencyKey?: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const emp = await this.ensureEmployeeRecord(workspaceId, actorId);
    const now = new Date();

    return this.runWithEmployeeLock(workspaceId, emp.id, async (txDb, txClient) => {
      const activeBreak = await txDb.attendanceSession.findFirst({
        where: { workspaceId, employeeId: emp.id, sessionType: 'BREAK', endedAt: null },
        orderBy: { startedAt: 'desc' },
      });
      if (!activeBreak) {
        throw new BadRequestException({ code: 'NO_ACTIVE_BREAK', message: 'No active break session found.' });
      }

      const durationMinutes = Math.max(1, Math.round((now.getTime() - activeBreak.startedAt.getTime()) / 60_000));
      const closed = await txDb.attendanceSession.update({
        where: { id: activeBreak.id },
        data: { endedAt: now, durationMinutes },
      });

      const record = await txDb.attendanceRecord.findUnique({ where: { id: activeBreak.attendanceRecordId } });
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
        const liveState = recalc?.record ? this.withLiveState(recalc.record).liveState : 'WORKING';
        return { ...closed, liveState };
      }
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

    const txOutcome = await this.runWithEmployeeLock(workspaceId, employee.id, async (txDb, txClient) => {
      const existing = await txDb.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date } },
      });

      const checkInDate = checkInInput ?? existing?.checkInAt ?? null;
      const checkOutDate = checkOutInput ?? existing?.checkOutAt ?? null;

      const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, dateKey, txClient);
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

    const updated = await this.prisma.attendanceRecord.update({
      where: { id: recordId },
      data: { approvedById: actorId, approvedAt: new Date() },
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

    const discDateKey = record.date.toISOString().slice(0, 10);
    const resolvedRecord = await this.runWithEmployeeLock(workspaceId, record.employeeId, async (txDb, txClient) => {
      const fresh = await txDb.attendanceRecord.findUnique({ where: { id: record.id } });
      if (!fresh) throw new NotFoundException('Attendance record not found.');
      const discLockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, discDateKey, txClient);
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
        return recalc?.record || fresh;
      }

      return txDb.attendanceRecord.findUnique({
        where: { id: fresh.id },
        include: { shift: true, sessions: { orderBy: { startedAt: 'asc' } } },
      });
    });

    return resolvedRecord ? this.withLiveState(resolvedRecord) : resolvedRecord;
  }

  async getAttendanceSettings(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    return this.reconciliation.getAttendanceSettings(workspaceId);
  }

  async updateAttendanceSettings(actorId: string, workspaceId: string, dto: UpdateAttendanceSettingsDto) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
    }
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
    return {
      locationPolicy: settings.locationPolicy,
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
      unpurgedCoordinatesCount: unpurgedPunchCount,
      lastPurgedAt: lastPurgedPunch?.locationPurgedAt ?? null,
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
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
    }
    const settings = await this.reconciliation.getAttendanceSettings(workspaceId);
    const retentionDays = settings.locationPolicy.retentionDays;
    const now = new Date();
    const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
    const [punchRes, stampRes] = await Promise.all([
      (this.prisma as any).attendancePunchEvent?.updateMany
        ? (this.prisma as any).attendancePunchEvent
          .updateMany({
            where: { workspaceId, occurredAt: { lt: cutoff }, locationPurgedAt: null, locationData: { not: Prisma.JsonNull } },
            data: { locationData: Prisma.JsonNull, locationPurgedAt: now },
          })
          .catch(() => ({ count: 0 }))
        : Promise.resolve({ count: 0 }),
      this.prisma.locationAttendanceStamp.updateMany({
        where: { workspaceId, recordedAt: { lt: cutoff }, coordinatesPurgedAt: null },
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
    if (regPolicy.maxRegularizationRequestsPerMonth != null && isSelfSubmission) {
      const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
      const usedThisMonth = await this.prisma.hrmsWorkforceRequest.count({
        where: {
          workspaceId,
          employeeId: emp.id,
          requestType: 'ATTENDANCE_REGULARIZATION',
          status: { in: ['PENDING', 'APPROVED'] },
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
    if (regPolicy.regularizationRequireEvidence && !dto.attachmentAssetId && !dto.proofUrl) {
      throw new BadRequestException({
        code: 'REGULARIZATION_EVIDENCE_REQUIRED',
        message: 'Supporting proof (attachment or proof link) is required by your effective attendance policy.',
      });
    }

    const row = await this.prisma.hrmsWorkforceRequest.create({
      data: {
        workspaceId,
        employeeId: emp.id,
        userId: emp.userId || actorId,
        requestType: 'ATTENDANCE_REGULARIZATION',
        title: dto.title?.trim() || `Attendance Regularization (${targetDateKey})`,
        targetDate,
        workMode: dto.workMode || emp.workMode || 'ON_SITE',
        payload: {
          checkInAt: dto.requestedCheckInAt || null,
          checkOutAt: dto.requestedCheckOutAt || null,
          attachmentAssetId: dto.attachmentAssetId || null,
          proofUrl: dto.proofUrl || null,
          source: 'ATTENDANCE_MODULE',
        } as Prisma.InputJsonValue,
        reason: dto.reason.trim(),
        status: 'PENDING',
      },
    });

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
    if (req.status !== 'PENDING') {
      return req;
    }

    if (req.approvalRequestId && this.approvalEngine) {
      const ar = await this.prisma.approvalRequest.findFirst({
        where: { id: req.approvalRequestId, workspaceId, status: { in: ['PENDING', 'IN_REVIEW'] } },
      });
      if (ar) {
        try {
          await this.approvalEngine.decide(actorId, ar.id, { decision: dto.decision, comment: dto.comment });
        } catch {
          await this.prisma.approvalRequest
            .update({
              where: { id: ar.id },
              data: {
                status: dto.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
                resolvedAt: new Date(),
                resolvedById: actorId,
              },
            })
            .catch(() => null);
        }
      }
    }

    const outcome = dto.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const updated = await this.runWithEmployeeLock(workspaceId, req.employeeId, async (txDb, txClient) => {
      const row = await txDb.hrmsWorkforceRequest.update({
        where: { id: req.id },
        data: {
          status: outcome,
          reviewedById: actorId,
          reviewedAt: new Date(),
          reviewComment: dto.comment || null,
        },
      });

      if (outcome === 'APPROVED' && req.targetDate) {
        const payload = (req.payload as Record<string, any> | null) || {};
        const dateKey = formatDateKeyInTz(req.targetDate, 'UTC');
        await this.reconciliation.recalculateEmployeeDay(workspaceId, req.employeeId, dateKey, {
          actorId,
          overrideCheckInAt: payload.checkInAt ? new Date(payload.checkInAt) : undefined,
          overrideCheckOutAt: payload.checkOutAt ? new Date(payload.checkOutAt) : undefined,
          regularized: true,
          regularizationRequestId: req.id,
          reason: req.reason || dto.comment || 'Approved attendance regularization',
          createIfMissing: true,
          prismaTx: txClient,
        });
      }

      await this.emitAttendanceOutbox(
        outcome === 'APPROVED' ? 'attendance.regularization.approved' : 'attendance.regularization.rejected',
        workspaceId,
        actorId,
        'ATTENDANCE_REGULARIZATION',
        req.id,
        {
          requestId: req.id,
          employeeId: req.employeeId,
          employeeCode: req.employee.employeeCode,
          employeeName: req.employee.fullName,
          userId: req.employee.userId || req.userId,
          departmentId: req.employee.departmentId ?? null,
          reportingManagerId: req.employee.reportingManagerId ?? null,
          targetDate: req.targetDate ? req.targetDate.toISOString().slice(0, 10) : null,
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
    const since30d = new Date(Date.now() - 30 * 86400_000);
    const [groupedSources, geofenceStamps, openDiscrepancies, qrActiveCount, adapterActiveCount, selfieCount, offlineCount] = await Promise.all([
      this.prisma.attendanceRecord.groupBy({
        by: ['source'],
        where: { workspaceId, date: { gte: since30d } },
        _count: { _all: true },
      }),
      this.prisma.locationAttendanceStamp.count({
        where: { workspaceId, recordedAt: { gte: since30d } },
      }),
      this.prisma.attendanceRecord.count({
        where: { workspaceId, discrepancyStatus: 'OPEN' },
      }),
      (this.prisma as any).attendanceQrTerminal?.count
        ? (this.prisma as any).attendanceQrTerminal.count({ where: { workspaceId, isActive: true } }).catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).attendanceDeviceAdapter?.count
        ? (this.prisma as any).attendanceDeviceAdapter.count({ where: { workspaceId, isActive: true } }).catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).attendancePunchEvent?.count
        ? (this.prisma as any).attendancePunchEvent.count({ where: { workspaceId, occurredAt: { gte: since30d }, selfieAssetId: { not: null } } }).catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).attendancePunchEvent?.count
        ? (this.prisma as any).attendancePunchEvent.count({ where: { workspaceId, occurredAt: { gte: since30d }, isOffline: true } }).catch(() => 0)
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
    if (allowRawCoords) return rows;
    return rows.map((p: any) => ({
      ...p,
      locationData: p.locationData ? { redacted: true, coordinatesMasked: true } : null,
    }));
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

    const results: Array<{ employeeId: string; date: string; status: string; lockedByPayroll: boolean }> = [];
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
        const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, dateKey, txClient);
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

    return { processed: results.length, results };
  }

  /**
   * Idempotent offline mobile punch replay with conflict preservation (never silently overwrites conflicts).
   */
  async syncOfflineEvents(actorId: string, workspaceId: string, dto: OfflineAttendanceSyncDto) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const wsSettings = await this.assertMethodAllowed(workspaceId, 'OFFLINE_SYNC');
    const emp = await this.ensureEmployeeRecord(workspaceId, actorId);
    const policy = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, new Date());

    if (policy.allowOfflineCheckIn === false) {
      throw new ForbiddenException({
        code: 'OFFLINE_SYNC_DISABLED',
        message: 'Offline attendance synchronization is disabled by workspace attendance policy.',
      });
    }

    const platformMaxOffline = wsSettings?.platformPolicy?.defaultOfflineMaxHours ?? 72;
    const effectiveOfflineMaxHours = Math.min(policy.offlineMaxAgeHours ?? 72, platformMaxOffline);
    const maxAgeMs = effectiveOfflineMaxHours * 3600_000;
    const now = new Date();
    const sorted = [...(dto.events || [])].sort(
      (a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime(),
    );

    const outcomes: Array<{
      idempotencyKey: string;
      eventType: string;
      outcome: 'SYNCED' | 'DUPLICATE_IDEMPOTENT' | 'CONFLICT' | 'REJECTED';
      code?: string;
      message?: string;
      dateKey?: string;
    }> = [];

    for (const evt of sorted) {
      const hit = await this.findIdempotentPunchRecord(workspaceId, evt.idempotencyKey);
      if (hit) {
        outcomes.push({
          idempotencyKey: evt.idempotencyKey,
          eventType: evt.eventType,
          outcome: 'DUPLICATE_IDEMPOTENT',
          dateKey: hit.event?.dateKey,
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
      const dayPolicy = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, op.dateUtc);
      const workMode = (evt.workMode || emp.workMode || 'ON_SITE').toUpperCase();
      if (!(VALID_WORK_MODES as readonly string[]).includes(workMode)) {
        outcomes.push({
          idempotencyKey: evt.idempotencyKey,
          eventType: evt.eventType,
          outcome: 'REJECTED',
          code: 'INVALID_WORK_MODE',
          message: `Unsupported workMode "${workMode}".`,
          dateKey: op.dateKey,
        });
        continue;
      }
      if (workMode === 'REMOTE' && !dayPolicy.allowRemoteCheckIn) {
        outcomes.push({
          idempotencyKey: evt.idempotencyKey,
          eventType: evt.eventType,
          outcome: 'REJECTED',
          code: 'REMOTE_CHECKIN_DISABLED',
          message: 'Remote attendance is disabled by policy.',
          dateKey: op.dateKey,
        });
        continue;
      }

      let capture: Awaited<ReturnType<AttendanceService['evaluateCaptureCoordinates']>>;
      try {
        capture = await this.evaluateCaptureCoordinates({
          workspaceId,
          actorId,
          workMode,
          policy: dayPolicy,
          wsSettings,
          method: 'OFFLINE_SYNC',
          hasQr: Boolean(evt.qrToken),
          phase: evt.eventType === 'CHECK_OUT' ? 'CHECK_OUT' : 'CHECK_IN',
          isOffline: true,
          latitude: evt.latitude,
          longitude: evt.longitude,
          accuracyMeters: evt.accuracyMeters,
          isMocked: evt.isMocked,
        });
        const verCheck = evaluateVerificationRequirements(dayPolicy, {
          workMode,
          method: 'OFFLINE_SYNC',
          hasValidCoords: capture.hasCoords && !capture.privacy.consentMissing,
          accuracyMeters: capture.accuracyMeters,
          hasQr: Boolean(evt.qrToken),
          hasSelfie: Boolean(evt.selfieAssetId),
          matchedLocationId: capture.matchedLocationId,
        });
        if (!verCheck.ok) {
          outcomes.push({
            idempotencyKey: evt.idempotencyKey,
            eventType: evt.eventType,
            outcome: 'REJECTED',
            code: verCheck.code,
            message: verCheck.message,
            dateKey: op.dateKey,
          });
          continue;
        }
      } catch (err: any) {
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

      const evtOutcome = await this.runWithEmployeeLock(workspaceId, emp.id, async (txDb, txClient) => {
        const innerHit = await this.findIdempotentPunchRecord(workspaceId, evt.idempotencyKey, txDb);
        if (innerHit) {
          return {
            outcome: 'DUPLICATE_IDEMPOTENT' as const,
            code: 'DUPLICATE_IDEMPOTENT',
          };
        }

        const existing = await txDb.attendanceRecord.findUnique({
          where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: op.dateUtc } },
          include: { sessions: { orderBy: { startedAt: 'asc' } } },
        });
        const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, op.dateKey, txClient);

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
                conflictReason: isCurrentlyOpen ? 'ALREADY_CHECKED_IN' : 'OVERLAPPING_SESSION',
                createdById: actorId,
              },
              txDb,
              Boolean(txClient),
            );
            return {
              outcome: 'CONFLICT' as const,
              code: isCurrentlyOpen ? 'ALREADY_CHECKED_IN' : 'OVERLAPPING_SESSION',
              message: isCurrentlyOpen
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

          const rec = existing
            ? await txDb.attendanceRecord.update({
              where: { id: existing.id },
              data: {
                checkInAt: existing.checkInAt || occurredAt,
                checkOutAt: null,
                rawCheckInAt: existing.rawCheckInAt || occurredAt,
                offlineSynced: true,
                workMode,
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
                offlineSynced: true,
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
              source: 'TRACKER',
              method: 'OFFLINE_SYNC',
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
              notes: evt.notes || null,
            },
          });

          await this.appendPunchEvent(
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
              createdById: actorId,
            },
            txDb,
            Boolean(txClient),
          );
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
          return { outcome: 'SYNCED' as const };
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
          for (const s of openSess) {
            await txDb.attendanceSession.update({
              where: { id: s.id },
              data: { endedAt: occurredAt, durationMinutes: Math.max(0, Math.round((occurredAt.getTime() - s.startedAt.getTime()) / 60_000)) },
            });
          }
          await txDb.attendanceRecord.update({
            where: { id: existing.id },
            data: { checkOutAt: occurredAt, rawCheckOutAt: existing.rawCheckOutAt || occurredAt, offlineSynced: true },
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
          return { outcome: 'SYNCED' as const };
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

        return { outcome: 'CONFLICT' as const, code: 'UNAPPLICABLE_EVENT', message: 'Event state mismatch against current server record.' };
      });

      outcomes.push({
        idempotencyKey: evt.idempotencyKey,
        eventType: evt.eventType,
        dateKey: op.dateKey,
        ...evtOutcome,
      });
    }

    return {
      total: sorted.length,
      syncedCount: outcomes.filter((o) => o.outcome === 'SYNCED' || o.outcome === 'DUPLICATE_IDEMPOTENT').length,
      conflictCount: outcomes.filter((o) => o.outcome === 'CONFLICT').length,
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

      if (!employee) {
        errors.push({ index: idx, identifier: ev.identifier, reason: 'Employee or badge credential not found' });
        continue;
      }

      const extId = ev.externalEventId || `${adapter.id}:${ev.identifier}:${occurredAt.toISOString()}`;
      const existingHit = await this.findIdempotentPunchRecord(workspaceId, `bio:${extId}`);
      if (existingHit) {
        processedCount += 1;
        continue;
      }

      const wasProcessed = await this.runWithEmployeeLock(workspaceId, employee.id, async (txDb, txClient) => {
        const innerHit = await this.findIdempotentPunchRecord(workspaceId, `bio:${extId}`, txDb);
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
        const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, op.dateKey, txClient);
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
            data: { checkOutAt: occurredAt, rawCheckOutAt: rec.rawCheckOutAt || occurredAt },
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
