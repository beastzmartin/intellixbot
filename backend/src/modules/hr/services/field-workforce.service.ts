import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../events/services/outbox.service';
import { dateKeyToUtcDate, formatDateKeyInTz } from '../../hrms/domain/workforce-calculator';
import { bboxOf, isLat, isLng, LatLng, polygonAreaM2 } from '../../location-intelligence/domain/geo';
import { placeShapeOf } from '../../location-intelligence/services/geofence.service';
import { LocationAccessService } from '../../location-intelligence/services/location-access.service';
import { LocationInsightsService } from '../../location-intelligence/services/location-insights.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { computeAttendanceStateHash } from '../domain/attendance-operations.domain';
import {
  DEFAULT_FIELD_POLICY_CONFIG,
  EXTENDED_SITE_KINDS,
  FieldAnomalyFinding,
  classifyFieldAvailabilityState,
  detectFieldVisitAnomalies,
} from '../domain/field-workforce.domain';
import {
  CreateFieldAuthorizationDto,
  CreateFieldLocationDto,
  CreateFieldVisitDto,
  DecideFieldAuthorizationDto,
  FieldQueryDto,
  FieldVisitActionDto,
  RevokeFieldAuthorizationDto,
  SwitchWorkModeDto,
  UpdateFieldLocationDto,
  UpdateFieldVisitDto,
  WorkModeCorrectionRequestDto,
} from '../dto/field-workforce.dto';
import { AttendanceChannelsService } from './attendance-channels.service';
import { AttendanceOperationsService } from './attendance-operations.service';
import { AttendanceReconciliationService } from './attendance-reconciliation.service';
import { AttendanceService } from './attendance.service';
import { assertAttendanceCapability, findAttendanceGrant } from './attendance-capabilities.helper';
import { EmployeesService } from './employees.service';

@Injectable()
export class FieldWorkforceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly employeesService: EmployeesService,
    private readonly attendanceService: AttendanceService,
    private readonly channels: AttendanceChannelsService,
    private readonly reconciliation: AttendanceReconciliationService,
    private readonly audit: AuditService,
    @Optional()
    @Inject(forwardRef(() => ApprovalEngineService))
    private readonly approvalEngine?: ApprovalEngineService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly notifications?: NotificationEngineService,
    @Optional() private readonly entitlements?: EntitlementsService,
    @Optional() private readonly attendanceOps?: AttendanceOperationsService,
    @Optional()
    @Inject(forwardRef(() => LocationAccessService))
    private readonly locationAccess?: LocationAccessService,
    @Optional()
    @Inject(forwardRef(() => LocationInsightsService))
    private readonly locationInsights?: LocationInsightsService,
  ) {}

  private async assertReadAccess(actorId: string, workspaceId: string, featureKey = 'attendance_field') {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ', featureKey);
    }
  }

  private async assertWriteAccess(
    actorId: string,
    workspaceId: string,
    perm: PermissionKey = PermissionKey.ATTENDANCE_CREATE,
    featureKey = 'attendance_field',
  ) {
    await this.authz.assertPermission(actorId, perm, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', featureKey);
    }
  }

  private async resolveScopeEmployeeIds(
    actorId: string,
    workspaceId: string,
    permission: PermissionKey = PermissionKey.ATTENDANCE_VIEW,
  ): Promise<{ scope: PermissionScope; visibleEmployeeIds: string[] | null; ownEmployee: any | null }> {
    const scope = await this.authz.getEffectiveScope(actorId, permission, { workspaceId });
    const ownEmployee = await this.employeesService.resolveEmployeeForActor(workspaceId, actorId).catch(() => null);
    // One scope resolver for all of Attendance: unknown or project scopes never widen to a whole department
    const visibleEmployeeIds = await this.employeesService.getVisibleEmployeeIdsForScope(actorId, workspaceId, scope);
    return { scope, visibleEmployeeIds, ownEmployee };
  }

  private async resolveLocationModuleCapability(actorId: string, workspaceId: string) {
    if (!this.locationAccess) {
      return {
        moduleActive: false,
        canViewLive: false,
        canViewHistory: false,
        reason: 'LOCATION_MODULE_NOT_ATTACHED',
      };
    }
    const [modState, canLive, canHistory] = await Promise.all([
      this.locationAccess.moduleState(workspaceId).catch(() => ({ active: false, platformEnabled: false, workspaceEnabled: false, allowed: false, reason: 'UNAVAILABLE' })),
      this.authz.can(actorId, PermissionKey.LOCATION_INTEL_LIVE_VIEW, { workspaceId }).catch(() => false),
      this.authz.can(actorId, PermissionKey.LOCATION_INTEL_HISTORY_VIEW, { workspaceId }).catch(() => false),
    ]);
    return {
      moduleActive: Boolean(modState.active),
      canViewLive: Boolean(modState.active && canLive),
      canViewHistory: Boolean(modState.active && canHistory),
      reason: modState.active ? null : (modState as any).reason || 'LOCATION_MODULE_OFF',
    };
  }

  private resolveDateRange(query: FieldQueryDto, tz: string): { fromKey: string; toKey: string; fromUtc: Date; toUtc: Date; focusKey: string } {
    const todayKey = formatDateKeyInTz(new Date(), tz);
    const focusKey = query.date && /^\d{4}-\d{2}-\d{2}$/.test(query.date) ? query.date : todayKey;
    const fromKey = query.from && /^\d{4}-\d{2}-\d{2}$/.test(query.from) ? query.from : focusKey;
    const toKey = query.to && /^\d{4}-\d{2}-\d{2}$/.test(query.to) ? query.to : focusKey;
    const fromUtc = dateKeyToUtcDate(fromKey <= toKey ? fromKey : toKey);
    const toUtc = dateKeyToUtcDate(toKey >= fromKey ? toKey : fromKey);
    return { fromKey: fromKey <= toKey ? fromKey : toKey, toKey: toKey >= fromKey ? toKey : fromKey, fromUtc, toUtc, focusKey };
  }

  // ---------------------------------------------------------------------------
  // 1. Field Overview & Analytics (Non-ranking factual metrics)
  // ---------------------------------------------------------------------------

  async getOverview(actorId: string, workspaceId: string, query: FieldQueryDto = {}) {
    await this.assertReadAccess(actorId, workspaceId);
    const [wsMeta, scopeInfo, locCap] = await Promise.all([
      this.reconciliation.getWorkspaceMeta(workspaceId),
      this.resolveScopeEmployeeIds(actorId, workspaceId),
      this.resolveLocationModuleCapability(actorId, workspaceId),
    ]);
    const range = this.resolveDateRange(query, wsMeta.timezone);
    const scopedFilter: Prisma.EmployeeWhereInput = {
      workspaceId,
      deletedAt: null,
      archivedAt: null,
      ...(scopeInfo.visibleEmployeeIds !== null ? { id: { in: scopeInfo.visibleEmployeeIds } } : {}),
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      ...(query.branchId ? { branchId: query.branchId } : {}),
      ...(query.employeeId ? { id: query.employeeId } : {}),
    };
    const employees = await this.prisma.employee.findMany({
      where: scopedFilter,
      select: { id: true, userId: true, fullName: true, employeeCode: true, departmentId: true, workMode: true },
    });
    const empIds = employees.map((e) => e.id);
    const fromStart = range.fromUtc;
    const toEnd = new Date(range.toUtc.getTime() + 86_400_000 - 1);

    const [records, visits, pendingAuths, activePlacesCount, openGapCount] = await Promise.all([
      empIds.length
        ? this.prisma.attendanceRecord.findMany({
            where: { workspaceId, employeeId: { in: empIds }, date: { gte: range.fromUtc, lte: range.toUtc } },
            select: {
              id: true,
              employeeId: true,
              workMode: true,
              workMinutes: true,
              fieldWorkMinutes: true,
              officeMinutes: true,
              travelMinutes: true,
              waitingMinutes: true,
              unclassifiedFieldMinutes: true,
            },
          })
        : [],
      empIds.length
        ? (this.prisma.fieldClientVisit.findMany({
            where: {
              workspaceId,
              ...(scopeInfo.scope === PermissionScope.OWN
                ? { employeeId: { in: empIds } }
                : { OR: [{ employeeId: { in: empIds } }, { employeeId: null }] }),
              plannedArrivalAt: { gte: fromStart, lte: toEnd },
              ...(query.projectId ? { projectId: query.projectId } : {}),
              ...(query.clientId ? { clientId: query.clientId } : {}),
            },
            include: {
              client: { select: { id: true, name: true } },
              project: { select: { id: true, name: true } },
            },
          }) as Promise<any[]>)
        : Promise.resolve([] as any[]),
      empIds.length
        ? this.prisma.fieldLocationAuthorization.count({
            where: { workspaceId, status: 'PENDING_APPROVAL', ...(scopeInfo.visibleEmployeeIds !== null ? { employeeId: { in: empIds } } : {}) },
          })
        : 0,
      this.prisma.workspaceLocation.count({ where: { workspaceId, archivedAt: null, status: 'ACTIVE' } }),
      locCap.moduleActive && empIds.length
        ? this.prisma.locationGapReport.count({
            where: {
              workspaceId,
              status: 'PENDING',
              fromAt: { gte: fromStart, lte: toEnd },
              ...(scopeInfo.visibleEmployeeIds !== null ? { userId: { in: employees.map((e) => e.userId).filter((id): id is string => Boolean(id)) } } : {}),
            },
          })
        : 0,
    ]);

    let officeMinutes = 0;
    let fieldWorkMinutes = 0;
    let travelMinutes = 0;
    let waitingMinutes = 0;
    let unclassifiedFieldMinutes = 0;
    const byEmpField = new Map<string, { employeeId: string; fullName: string; fieldMinutes: number; travelMinutes: number; visitCount: number }>();
    const empMap = new Map(employees.map((e) => [e.id, e]));

    for (const r of records) {
      const fMins = Number(r.fieldWorkMinutes || 0);
      const tMins = Number(r.travelMinutes || 0);
      const oMins = Number(r.officeMinutes || 0);
      const wMins = Number(r.waitingMinutes || 0);
      const uMins = Number(r.unclassifiedFieldMinutes || 0);
      officeMinutes += oMins || (String(r.workMode).toUpperCase() !== 'FIELD' ? Number(r.workMinutes || 0) : 0);
      fieldWorkMinutes += fMins;
      travelMinutes += tMins;
      waitingMinutes += wMins;
      unclassifiedFieldMinutes += uMins;

      const emp = empMap.get(r.employeeId);
      if (emp) {
        const cur = byEmpField.get(emp.id) || { employeeId: emp.id, fullName: emp.fullName, fieldMinutes: 0, travelMinutes: 0, visitCount: 0 };
        cur.fieldMinutes += fMins;
        cur.travelMinutes += tMins;
        byEmpField.set(emp.id, cur);
      }
    }

    const visitStats = {
      totalPlanned: visits.length,
      scheduled: 0,
      inTransit: 0,
      checkedIn: 0,
      completed: 0,
      missed: 0,
      cancelled: 0,
      outsideGeofenceCheckIns: 0,
      averageDurationVarianceMinutes: 0,
    };
    const byClient = new Map<string, { clientId: string; clientName: string; visits: number; completed: number }>();
    const byProject = new Map<string, { projectId: string; projectName: string; visits: number; completed: number }>();
    let varianceSum = 0;
    let varianceCount = 0;

    for (const v of visits) {
      if (v.status === 'SCHEDULED' || v.status === 'RESCHEDULED') visitStats.scheduled++;
      else if (v.status === 'IN_TRANSIT') visitStats.inTransit++;
      else if (v.status === 'CHECKED_IN') visitStats.checkedIn++;
      else if (v.status === 'COMPLETED') visitStats.completed++;
      else if (v.status === 'MISSED') visitStats.missed++;
      else if (v.status === 'CANCELLED') visitStats.cancelled++;

      if (v.checkInInsideGeofence === false) visitStats.outsideGeofenceCheckIns++;
      if (v.actualArrivalAt && v.actualDepartureAt) {
        const actualMins = Math.round((v.actualDepartureAt.getTime() - v.actualArrivalAt.getTime()) / 60_000);
        varianceSum += actualMins - v.expectedDurationMinutes;
        varianceCount++;
      }
      if (v.employeeId && byEmpField.has(v.employeeId)) {
        byEmpField.get(v.employeeId)!.visitCount++;
      }
      if (v.client) {
        const c = byClient.get(v.client.id) || { clientId: v.client.id, clientName: v.client.name, visits: 0, completed: 0 };
        c.visits++;
        if (v.status === 'COMPLETED') c.completed++;
        byClient.set(v.client.id, c);
      }
      if (v.project) {
        const p = byProject.get(v.project.id) || { projectId: v.project.id, projectName: v.project.name, visits: 0, completed: 0 };
        p.visits++;
        if (v.status === 'COMPLETED') p.completed++;
        byProject.set(v.project.id, p);
      }
    }
    visitStats.averageDurationVarianceMinutes = varianceCount > 0 ? Math.round(varianceSum / varianceCount) : 0;

    return {
      dateRange: { fromKey: range.fromKey, toKey: range.toKey, focusKey: range.focusKey, timezone: wsMeta.timezone },
      locationIntelligence: locCap,
      totals: {
        scopedEmployees: employees.length,
        activeLocationsCount: activePlacesCount,
        pendingTempAuthorizations: pendingAuths,
        openGapReports: openGapCount,
        officeMinutes,
        fieldWorkMinutes,
        travelMinutes,
        waitingMinutes,
        unclassifiedFieldMinutes,
        visitStats,
      },
      byClient: [...byClient.values()],
      byProject: [...byProject.values()],
      byEmployee: [...byEmpField.values()],
    };
  }

  // ---------------------------------------------------------------------------
  // 2. Live Field Availability & Operations Board
  // ---------------------------------------------------------------------------

  async getAvailabilityBoard(actorId: string, workspaceId: string, query: FieldQueryDto = {}) {
    await this.assertReadAccess(actorId, workspaceId);
    const [wsMeta, scopeInfo, locCap] = await Promise.all([
      this.reconciliation.getWorkspaceMeta(workspaceId),
      this.resolveScopeEmployeeIds(actorId, workspaceId),
      this.resolveLocationModuleCapability(actorId, workspaceId),
    ]);
    const range = this.resolveDateRange(query, wsMeta.timezone);
    const employees = await this.prisma.employee.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        archivedAt: null,
        status: 'ACTIVE',
        ...(scopeInfo.visibleEmployeeIds !== null ? { id: { in: scopeInfo.visibleEmployeeIds } } : {}),
        ...(query.departmentId ? { departmentId: query.departmentId } : {}),
        ...(query.branchId ? { branchId: query.branchId } : {}),
        ...(query.search
          ? {
              OR: [
                { fullName: { contains: query.search, mode: 'insensitive' } },
                { employeeCode: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        department: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
      },
      orderBy: { fullName: 'asc' },
      take: 500,
    });

    const empIds = employees.map((e) => e.id);
    const userIds = employees.map((e) => e.userId).filter((id): id is string => Boolean(id));
    const dayStart = range.fromUtc;
    const dayEnd = new Date(range.fromUtc.getTime() + 86_400_000 - 1);

    const [records, todayVisits, pendingAuths, trackerStates, liveLocPeople] = await Promise.all([
      empIds.length
        ? this.prisma.attendanceRecord.findMany({
            where: { workspaceId, employeeId: { in: empIds }, date: range.fromUtc },
            include: { sessions: { orderBy: { startedAt: 'asc' } } },
          })
        : [],
      empIds.length
        ? this.prisma.fieldClientVisit.findMany({
            where: { workspaceId, employeeId: { in: empIds }, plannedArrivalAt: { gte: dayStart, lte: dayEnd } },
            include: {
              location: { select: { id: true, name: true, kind: true } },
              client: { select: { id: true, name: true } },
              project: { select: { id: true, name: true } },
              task: { select: { id: true, title: true, taskKey: true } },
            },
            orderBy: { plannedArrivalAt: 'asc' },
          })
        : [],
      empIds.length
        ? this.prisma.fieldLocationAuthorization.findMany({
            where: { workspaceId, employeeId: { in: empIds }, status: 'PENDING_APPROVAL' },
            select: { id: true, employeeId: true, label: true },
          })
        : [],
      locCap.canViewLive && userIds.length
        ? this.prisma.locationTrackerState.findMany({
            where: { workspaceId, userId: { in: userIds } },
          })
        : [],
      locCap.canViewLive && this.locationInsights && userIds.length
        ? this.locationInsights.livePeople(workspaceId, userIds).catch(() => [])
        : Promise.resolve([]),
    ]);

    const recByEmp = new Map(records.map((r) => [r.employeeId, r]));
    const visitsByEmp = new Map<string, any[]>();
    for (const v of todayVisits) {
      if (!v.employeeId) continue;
      if (!visitsByEmp.has(v.employeeId)) visitsByEmp.set(v.employeeId, []);
      visitsByEmp.get(v.employeeId)!.push(v);
    }
    const pendingAuthByEmp = new Map<string, number>();
    for (const a of pendingAuths) {
      if (!a.employeeId) continue;
      pendingAuthByEmp.set(a.employeeId, (pendingAuthByEmp.get(a.employeeId) || 0) + 1);
    }
    const trackerByUser = new Map(trackerStates.map((t) => [t.userId, t]));
    const liveByUser = new Map(liveLocPeople.map((p: any) => [p.userId, p]));
    const now = new Date();

    const rows = employees
      .map((emp) => {
        const rec = recByEmp.get(emp.id) || null;
        const empVisits = visitsByEmp.get(emp.id) || [];
        const activeVisit = empVisits.find((v) => v.status === 'CHECKED_IN' || v.status === 'IN_TRANSIT') || null;
        const completedCount = empVisits.filter((v) => v.status === 'COMPLETED').length;
        const upcomingCount = empVisits.filter((v) => v.status === 'SCHEDULED' || v.status === 'RESCHEDULED').length;
        const openSess = (rec?.sessions || []).find((s) => !s.endedAt) || null;
        const livePerson = emp.userId ? liveByUser.get(emp.userId) : null;
        const tracker = emp.userId ? trackerByUser.get(emp.userId) : null;
        const effectiveMode = String(rec?.workMode || emp.workMode || 'ON_SITE').toUpperCase();
        const isRemote = effectiveMode === 'REMOTE';

        const lastPointAgeSeconds =
          tracker?.recordedAt != null ? Math.round((now.getTime() - new Date(tracker.recordedAt).getTime()) / 1000) : null;
        const permState = tracker?.deviceStatus === 'PERMISSION_DENIED'
          ? 'DENIED'
          : tracker?.deviceStatus === 'SERVICES_OFF' || tracker?.deviceStatus === 'NO_FIX'
            ? 'UNAVAILABLE'
            : tracker?.recordedAt
              ? 'GRANTED'
              : null;

        const hasOpenException = Boolean(
          (rec && rec.discrepancyStatus === 'OPEN') ||
            (rec && ['FLAGGED', 'FAILED', 'REVIEW_REQUIRED'].includes(String(rec.verificationStatus))) ||
            (pendingAuthByEmp.get(emp.id) || 0) > 0,
        );

        const availabilityState = classifyFieldAvailabilityState({
          hasCheckedIn: Boolean(rec?.checkInAt),
          hasCheckedOut: Boolean(rec?.checkOutAt && !openSess),
          openSessionType: openSess?.sessionType ?? null,
          workMode: effectiveMode,
          activeVisitStatus: activeVisit?.status ?? null,
          completedVisitTodayCount: completedCount,
          upcomingVisitCount: upcomingCount,
          hasOpenExceptionOrReview: hasOpenException,
          trackingEnabledForEmployee: Boolean(!isRemote && locCap.moduleActive && tracker && !tracker.paused),
          locationPermissionState: permState,
          lastPointAgeSeconds,
        });

        // Privacy protection: NEVER expose remote home coordinates by default unless self or explicitly non-remote live permission
        const isSelf = emp.userId === actorId;
        const canSeeLiveCoords = Boolean(
          locCap.canViewLive &&
            (!isRemote || isSelf) &&
            livePerson?.location,
        );

        return {
          employeeId: emp.id,
          userId: emp.userId,
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          avatarUrl: emp.avatarUrl,
          department: emp.department,
          branch: emp.branch,
          workMode: effectiveMode,
          availabilityState,
          attendanceRecordId: rec?.id ?? null,
          checkInAt: rec?.checkInAt ? rec.checkInAt.toISOString() : null,
          checkOutAt: rec?.checkOutAt ? rec.checkOutAt.toISOString() : null,
          activeSessionType: openSess?.sessionType ?? null,
          activeLocationId: rec?.activeLocationId ?? activeVisit?.locationId ?? null,
          activeLocationName: rec?.activeLocationName ?? activeVisit?.location?.name ?? null,
          fieldWorkMinutes: Number(rec?.fieldWorkMinutes || 0),
          travelMinutes: Number(rec?.travelMinutes || 0),
          officeMinutes: Number(rec?.officeMinutes || 0),
          waitingMinutes: Number(rec?.waitingMinutes || 0),
          activeVisit: activeVisit
            ? {
                id: activeVisit.id,
                title: activeVisit.title,
                status: activeVisit.status,
                clientName: activeVisit.client?.name ?? null,
                projectName: activeVisit.project?.name ?? null,
                taskTitle: activeVisit.task?.title ?? null,
                plannedArrivalAt: activeVisit.plannedArrivalAt.toISOString(),
              }
            : null,
          todayVisitSummary: {
            total: empVisits.length,
            completed: completedCount,
            upcoming: upcomingCount,
          },
          pendingTempAuthCount: pendingAuthByEmp.get(emp.id) || 0,
          verificationStatus: rec?.verificationStatus ?? 'NONE',
          locationVisibility: !locCap.moduleActive
            ? 'MODULE_OFF'
            : isRemote && !isSelf
              ? 'REMOTE_PRIVACY_PROTECTED'
              : canSeeLiveCoords
                ? 'VISIBLE'
                : 'PERMISSION_OR_UNAVAILABLE',
          liveLocation: canSeeLiveCoords ? livePerson.location : null,
          lastSyncAt: canSeeLiveCoords ? livePerson.lastSyncAt ?? null : null,
        };
      })
      .filter((row) => {
        if (query.workMode && query.workMode !== 'ALL' && row.workMode !== query.workMode.toUpperCase()) return false;
        if (query.availabilityState && query.availabilityState !== 'ALL' && row.availabilityState !== query.availabilityState.toUpperCase()) {
          return false;
        }
        return true;
      });

    return {
      dateKey: range.focusKey,
      timezone: wsMeta.timezone,
      locationIntelligence: locCap,
      counts: rows.reduce<Record<string, number>>((acc, r) => {
        acc[r.availabilityState] = (acc[r.availabilityState] || 0) + 1;
        return acc;
      }, {}),
      rows,
    };
  }

  // ---------------------------------------------------------------------------
  // 3. Work Locations & Field Geofences (works even when Location Intel is OFF)
  // ---------------------------------------------------------------------------

  async listLocations(actorId: string, workspaceId: string, query: FieldQueryDto = {}) {
    await this.assertReadAccess(actorId, workspaceId);
    const scopeInfo = await this.resolveScopeEmployeeIds(actorId, workspaceId);
    const rows = await this.prisma.workspaceLocation.findMany({
      where: {
        workspaceId,
        ...(query.status === 'ARCHIVED' ? {} : { archivedAt: null }),
        ...(query.status && query.status !== 'ALL' && query.status !== 'ARCHIVED' ? { status: query.status.toUpperCase() } : {}),
        ...(query.search ? { name: { contains: query.search, mode: 'insensitive' } } : {}),
      },
      orderBy: [{ status: 'asc' }, { name: 'asc' }],
    });

    const isAdminOrMgr = scopeInfo.scope === PermissionScope.ALL || scopeInfo.scope === PermissionScope.DEPARTMENT;
    return rows.map((r) => {
      const hidePrivateRemoteCoords = Boolean(r.isRemoteAuthorized && !isAdminOrMgr && scopeInfo.ownEmployee && !r.assignedEmployeeIds.includes(scopeInfo.ownEmployee.id));
      return {
        id: r.id,
        workspaceId: r.workspaceId,
        name: r.name,
        kind: r.kind,
        referenceCode: r.referenceCode ?? null,
        status: r.status ?? 'ACTIVE',
        address: hidePrivateRemoteCoords ? null : r.address,
        shape: r.shape,
        latitude: hidePrivateRemoteCoords ? null : r.latitude,
        longitude: hidePrivateRemoteCoords ? null : r.longitude,
        radiusMeters: r.defaultRadiusMeters,
        polygon: hidePrivateRemoteCoords ? null : (r.polygon ?? null),
        geofenceEnabled: r.geofenceEnabled,
        effectiveFrom: r.effectiveFrom ? r.effectiveFrom.toISOString() : null,
        effectiveTo: r.effectiveTo ? r.effectiveTo.toISOString() : null,
        permittedMethods: r.permittedMethods ?? null,
        verificationRules: r.verificationRules ?? null,
        assignedDepartmentIds: r.assignedDepartmentIds ?? [],
        assignedEmployeeIds: r.assignedEmployeeIds ?? [],
        projectId: r.projectId ?? null,
        clientId: r.clientId ?? null,
        minAccuracyMeters: r.minAccuracyMeters ?? null,
        isTemporary: Boolean(r.isTemporary),
        isRemoteAuthorized: Boolean(r.isRemoteAuthorized),
        notes: r.notes ?? null,
        archivedAt: r.archivedAt,
        version: r.version,
        updatedAt: r.updatedAt,
      };
    });
  }

  private async assertLocationWritePermission(actorId: string, workspaceId: string) {
    const canAtt = await findAttendanceGrant(this.authz, actorId, workspaceId, 'fieldWorkforce').then(Boolean);
    const canSettings = Boolean(await findAttendanceGrant(this.authz, actorId, workspaceId, 'settings'));
    const canPlace = await this.authz.can(actorId, PermissionKey.LOCATION_INTEL_PLACES_MANAGE, { workspaceId }).catch(() => false);
    if (!canAtt && !canPlace && !canSettings) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_LOCATION_MANAGE',
        message: 'You do not have permission to manage workspace attendance locations.',
      });
    }
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
    }
  }

  private async normalizeAndValidatePlaceData(
    workspaceId: string,
    dto: Partial<CreateFieldLocationDto & UpdateFieldLocationDto>,
    current: any | null,
  ) {
    const data: Record<string, any> = {};
    if (!current || dto.name !== undefined) {
      const name = String(dto.name ?? '').trim();
      if (name.length < 2 || name.length > 120) {
        throw new BadRequestException({ code: 'INVALID_LOCATION', message: 'Location name must be 2 to 120 characters.' });
      }
      data.name = name;
    }
    if (!current || dto.kind !== undefined) {
      const kind = String(dto.kind ?? current?.kind ?? 'OTHER').toUpperCase();
      if (!(EXTENDED_SITE_KINDS as readonly string[]).includes(kind)) {
        throw new BadRequestException({ code: 'INVALID_LOCATION', message: `Unsupported site kind "${kind}".` });
      }
      data.kind = kind;
    }
    if (dto.referenceCode !== undefined) data.referenceCode = dto.referenceCode ? String(dto.referenceCode).trim().slice(0, 64) : null;
    if (dto.status !== undefined) {
      data.status = String(dto.status).toUpperCase();
      if (data.status === 'ARCHIVED') data.archivedAt = new Date();
    }
    if (dto.archived === true) {
      data.archivedAt = new Date();
      data.status = 'ARCHIVED';
    } else if (dto.archived === false) {
      data.archivedAt = null;
      if (!data.status) data.status = 'ACTIVE';
    }
    if (dto.address !== undefined) data.address = dto.address ? String(dto.address).slice(0, 300) : null;
    if (dto.notes !== undefined) data.notes = dto.notes ? String(dto.notes).slice(0, 1000) : null;
    if (dto.geofenceEnabled !== undefined) data.geofenceEnabled = Boolean(dto.geofenceEnabled);
    else if (!current) data.geofenceEnabled = true;

    const shape = (dto.shape ?? current?.shape ?? 'CIRCLE').toUpperCase();
    data.shape = shape;
    if (shape === 'POLYGON') {
      const polyRaw = dto.polygon ?? current?.polygon;
      if (!Array.isArray(polyRaw) || polyRaw.length < 3 || polyRaw.length > 200) {
        throw new BadRequestException({ code: 'INVALID_POLYGON', message: 'Polygon geofence requires 3 to 200 coordinate pairs.' });
      }
      const verts: LatLng[] = polyRaw.map((p) => [Number(p[0]), Number(p[1])]);
      for (const [lat, lng] of verts) {
        if (!isLat(lat) || !isLng(lng)) {
          throw new BadRequestException({ code: 'INVALID_POLYGON', message: 'Every polygon vertex requires valid latitude and longitude.' });
        }
      }
      if (polygonAreaM2(verts) < 100) {
        throw new BadRequestException({ code: 'INVALID_POLYGON', message: 'Polygon area must be at least 100 m².' });
      }
      data.polygon = verts;
      data.latitude = verts.reduce((s, v) => s + v[0], 0) / verts.length;
      data.longitude = verts.reduce((s, v) => s + v[1], 0) / verts.length;
      if (!current) data.defaultRadiusMeters = 100;
    } else {
      data.polygon = null;
      if (!current || dto.latitude !== undefined || dto.longitude !== undefined) {
        const lat = Number(dto.latitude);
        const lng = Number(dto.longitude);
        if (!isLat(lat) || !isLng(lng)) {
          throw new BadRequestException({ code: 'INVALID_COORDINATES', message: 'Valid latitude (-90..90) and longitude (-180..180) are required.' });
        }
        data.latitude = lat;
        data.longitude = lng;
      }
      if (!current || dto.radiusMeters !== undefined) {
        data.defaultRadiusMeters = Math.max(20, Math.min(50_000, Math.round(Number(dto.radiusMeters ?? 150))));
      }
    }

    if (dto.effectiveFrom !== undefined) data.effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : null;
    if (dto.effectiveTo !== undefined) data.effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
    const effFrom = data.effectiveFrom !== undefined ? data.effectiveFrom : current?.effectiveFrom;
    const effTo = data.effectiveTo !== undefined ? data.effectiveTo : current?.effectiveTo;
    if (effFrom && effTo && new Date(effTo).getTime() < new Date(effFrom).getTime()) {
      throw new BadRequestException({ code: 'INVALID_DATE_RANGE', message: 'Effective end timestamp cannot precede start timestamp.' });
    }
    if (dto.permittedMethods !== undefined) {
      data.permittedMethods = Array.isArray(dto.permittedMethods)
        ? Array.from(new Set(dto.permittedMethods.map((m) => String(m).toUpperCase().trim()).filter(Boolean)))
        : null;
    }
    if (dto.verificationRules !== undefined) data.verificationRules = dto.verificationRules ?? null;
    if (dto.minAccuracyMeters !== undefined) data.minAccuracyMeters = dto.minAccuracyMeters ?? null;
    if (dto.isRemoteAuthorized !== undefined) data.isRemoteAuthorized = Boolean(dto.isRemoteAuthorized);
    if (dto.projectId !== undefined) {
      if (dto.projectId) {
        const ok = await this.prisma.project.count({ where: { id: dto.projectId, workspaceId, deletedAt: null } });
        if (!ok) throw new BadRequestException({ code: 'PROJECT_NOT_IN_WORKSPACE', message: 'Project not found in this workspace.' });
      }
      data.projectId = dto.projectId || null;
    }
    if (dto.clientId !== undefined) {
      if (dto.clientId) {
        const ok = await this.prisma.client.count({ where: { id: dto.clientId, workspaceId } });
        if (!ok) throw new BadRequestException({ code: 'CLIENT_NOT_IN_WORKSPACE', message: 'Client not found in this workspace.' });
      }
      data.clientId = dto.clientId || null;
    }
    if (dto.assignedDepartmentIds !== undefined) {
      const ids = Array.from(new Set((dto.assignedDepartmentIds || []).map(String).filter(Boolean)));
      if (ids.length > 0) {
        const found = await this.prisma.department.count({ where: { id: { in: ids }, workspaceId, deletedAt: null } });
        if (found !== ids.length) throw new BadRequestException({ code: 'DEPARTMENT_NOT_IN_WORKSPACE', message: 'One or more departments belong to another workspace.' });
      }
      data.assignedDepartmentIds = ids;
    }
    if (dto.assignedEmployeeIds !== undefined) {
      const ids = Array.from(new Set((dto.assignedEmployeeIds || []).map(String).filter(Boolean)));
      if (ids.length > 0) {
        const found = await this.prisma.employee.count({ where: { id: { in: ids }, workspaceId, deletedAt: null } });
        if (found !== ids.length) throw new BadRequestException({ code: 'EMPLOYEE_NOT_IN_WORKSPACE', message: 'One or more employees belong to another workspace.' });
      }
      data.assignedEmployeeIds = ids;
    }

    const merged = { ...current, ...data };
    const box = bboxOf(placeShapeOf(merged));
    Object.assign(data, { bboxMinLat: box.minLat, bboxMaxLat: box.maxLat, bboxMinLng: box.minLng, bboxMaxLng: box.maxLng });
    return data;
  }

  async createLocation(actorId: string, workspaceId: string, dto: CreateFieldLocationDto) {
    await this.assertLocationWritePermission(actorId, workspaceId);
    if (this.entitlements && typeof (this.entitlements as any).assertCapacity === 'function') {
      await (this.entitlements as any).assertCapacity(workspaceId, 'attendance_locations_max', 1);
    }
    const data = await this.normalizeAndValidatePlaceData(workspaceId, dto, null);
    const created = await this.prisma.workspaceLocation.create({
      data: { ...(data as any), workspaceId, createdById: actorId, updatedById: actorId },
    });
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.field_location.created',
      resourceType: 'WORKSPACE_LOCATION',
      resourceId: created.id,
      newValues: { name: created.name, kind: created.kind, geofenceEnabled: created.geofenceEnabled },
    });
    return created;
  }

  async updateLocation(actorId: string, workspaceId: string, locationId: string, dto: UpdateFieldLocationDto) {
    await this.assertLocationWritePermission(actorId, workspaceId);
    const existing = await this.prisma.workspaceLocation.findFirst({ where: { id: locationId, workspaceId } });
    if (!existing) throw new NotFoundException({ code: 'LOCATION_NOT_FOUND', message: 'Work location not found.' });
    if (dto.version !== undefined && dto.version !== existing.version) {
      throw new ConflictException({ code: 'LOCATION_VERSION_CONFLICT', message: 'Work location was modified concurrently.' });
    }
    const data = await this.normalizeAndValidatePlaceData(workspaceId, dto, existing);
    const updated = await this.prisma.workspaceLocation.update({
      where: { id: locationId },
      data: { ...(data as any), updatedById: actorId, version: { increment: 1 } },
    });
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.field_location.updated',
      resourceType: 'WORKSPACE_LOCATION',
      resourceId: locationId,
      newValues: { status: updated.status, geofenceEnabled: updated.geofenceEnabled },
    });
    return updated;
  }

  // ---------------------------------------------------------------------------
  // 4. Temporary / Project Geofence Authorizations (Strictly Approval-Gated)
  // ---------------------------------------------------------------------------

  async listAuthorizations(actorId: string, workspaceId: string, query: FieldQueryDto = {}) {
    await this.assertReadAccess(actorId, workspaceId);
    const scopeInfo = await this.resolveScopeEmployeeIds(actorId, workspaceId);
    const rows = await this.prisma.fieldLocationAuthorization.findMany({
      where: {
        workspaceId,
        ...(scopeInfo.visibleEmployeeIds !== null ? { employeeId: { in: scopeInfo.visibleEmployeeIds } } : {}),
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
        ...(query.projectId ? { projectId: query.projectId } : {}),
        ...(query.taskId ? { taskId: query.taskId } : {}),
        ...(query.status && query.status !== 'ALL' ? { status: query.status.toUpperCase() } : {}),
      },
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true } },
        project: { select: { id: true, name: true } },
        client: { select: { id: true, name: true } },
        task: { select: { id: true, title: true, taskKey: true } },
      },
      orderBy: [{ createdAt: 'desc' }],
      take: 300,
    });
    return rows;
  }

  async createAuthorization(actorId: string, workspaceId: string, dto: CreateFieldAuthorizationDto) {
    await this.assertWriteAccess(actorId, workspaceId, PermissionKey.ATTENDANCE_CREATE);
    const ownEmp = await this.employeesService.resolveEmployeeForActor(workspaceId, actorId).catch(() => null);
    const canManage = await findAttendanceGrant(this.authz, actorId, workspaceId, 'fieldWorkforce').then(Boolean);

    const targetEmployeeId = dto.employeeId || ownEmp?.id || null;
    if (!targetEmployeeId && !canManage) {
      throw new BadRequestException({ code: 'EMPLOYEE_REQUIRED', message: 'No employee profile found for current user.' });
    }
    const targetEmp = targetEmployeeId
      ? await this.prisma.employee.findFirst({ where: { id: targetEmployeeId, workspaceId, deletedAt: null } })
      : null;
    if (targetEmployeeId && !targetEmp) {
      throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found in this workspace.' });
    }
    if (targetEmp && targetEmp.userId !== actorId) {
      const grant =
        (await findAttendanceGrant(this.authz, actorId, workspaceId, 'fieldWorkforce')) ||
        (await assertAttendanceCapability(this.authz, actorId, workspaceId, 'operations'));
      const reachable = await this.employeesService.getVisibleEmployeeIdsForScope(actorId, workspaceId, grant.scope);
      if (reachable !== null && !reachable.includes(targetEmp.id)) {
        throw new ForbiddenException({ code: 'OUTSIDE_SCOPE', message: 'You cannot request a work site for an employee outside your scope.' });
      }
    }

    const validFrom = new Date(dto.validFrom);
    const validTo = new Date(dto.validTo);
    if (!Number.isFinite(validFrom.getTime()) || !Number.isFinite(validTo.getTime()) || validTo.getTime() <= validFrom.getTime()) {
      throw new BadRequestException({ code: 'INVALID_TIME_WINDOW', message: 'validTo must be strictly later than validFrom.' });
    }
    if ((dto.dailyWindowStart && !/^\d{2}:\d{2}$/.test(dto.dailyWindowStart)) || (dto.dailyWindowEnd && !/^\d{2}:\d{2}$/.test(dto.dailyWindowEnd))) {
      throw new BadRequestException({ code: 'INVALID_DAILY_WINDOW', message: 'Daily window times must use HH:MM format.' });
    }
    if (!isLat(dto.latitude) || !isLng(dto.longitude)) {
      throw new BadRequestException({ code: 'INVALID_COORDINATES', message: 'Valid latitude and longitude are required.' });
    }

    if (dto.projectId) {
      const ok = await this.prisma.project.count({ where: { id: dto.projectId, workspaceId, deletedAt: null } });
      if (!ok) throw new BadRequestException({ code: 'PROJECT_NOT_IN_WORKSPACE', message: 'Project not found in workspace.' });
    }
    if (dto.clientId) {
      const ok = await this.prisma.client.count({ where: { id: dto.clientId, workspaceId } });
      if (!ok) throw new BadRequestException({ code: 'CLIENT_NOT_IN_WORKSPACE', message: 'Client not found in workspace.' });
    }
    if (dto.taskId) {
      const ok = await this.prisma.task.count({ where: { id: dto.taskId, workspaceId, deletedAt: null } });
      if (!ok) throw new BadRequestException({ code: 'TASK_NOT_IN_WORKSPACE', message: 'Task not found in workspace.' });
    }
    if (dto.locationId) {
      const ok = await this.prisma.workspaceLocation.count({ where: { id: dto.locationId, workspaceId, archivedAt: null } });
      if (!ok) throw new BadRequestException({ code: 'LOCATION_NOT_IN_WORKSPACE', message: 'Work location not found in workspace.' });
    }

    const isSelfRequest = Boolean(targetEmp && targetEmp.userId === actorId);
    // Governance rule: self-requests are NEVER auto-activated; employees always submit for supervisor/HR approval
    const activateNow = Boolean(dto.activateImmediately && canManage && !isSelfRequest);

    const created = await this.prisma.fieldLocationAuthorization.create({
      data: {
        workspaceId,
        employeeId: targetEmployeeId,
        projectId: dto.projectId || null,
        clientId: dto.clientId || null,
        taskId: dto.taskId || null,
        locationId: dto.locationId || null,
        label: dto.label.trim(),
        authorizationType: dto.authorizationType || 'TEMPORARY_SITE',
        shape: dto.shape || 'CIRCLE',
        latitude: dto.latitude,
        longitude: dto.longitude,
        radiusMeters: Math.max(20, Math.min(50_000, Number(dto.radiusMeters ?? 150))),
        polygon: dto.polygon ? (dto.polygon as any) : undefined,
        validFrom,
        validTo,
        dailyWindowStart: dto.dailyWindowStart || null,
        dailyWindowEnd: dto.dailyWindowEnd || null,
        status: activateNow ? 'ACTIVE' : 'PENDING_APPROVAL',
        reason: dto.reason?.trim() || null,
        requestedById: actorId,
        approvedById: activateNow ? actorId : null,
        approvedAt: activateNow ? new Date() : null,
      },
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true } },
      },
    });

    if (!activateNow && targetEmp) {
      const wr = await (this.prisma.hrmsWorkforceRequest as any).create({
        data: {
          workspaceId,
          employeeId: targetEmp.id,
          userId: targetEmp.userId || actorId,
          requestType: 'TEMPORARY_LOCATION',
          title: `Temp Site Authorization: ${created.label}`,
          targetDate: validFrom,
          endDate: validTo,
          workMode: 'FIELD',
          reason: dto.reason?.trim() || `Temporary geofence request for ${created.label}`,
          status: 'PENDING',
          payload: {
            authorizationId: created.id,
            submittedByUserId: actorId,
            label: created.label,
            authorizationType: created.authorizationType,
            validFrom: validFrom.toISOString(),
            validTo: validTo.toISOString(),
          },
        },
      });
      const approvalReqId = this.attendanceOps
        ? await this.attendanceOps.submitWorkforceRequestToApprovalEngine({
            actorId,
            workspaceId,
            workforceRequestId: wr.id,
            entityType: 'TEMPORARY_LOCATION',
            title: wr.title,
            remarks: wr.reason,
            employee: targetEmp,
          })
        : null;
      await this.prisma.fieldLocationAuthorization.update({
        where: { id: created.id },
        data: { workforceRequestId: wr.id, approvalRequestId: approvalReqId },
      });
      await this.outbox
        ?.recordEvent({
          eventType: 'attendance.temporary_location.requested',
          workspaceId,
          actorId,
          resourceType: 'FIELD_LOCATION_AUTHORIZATION',
          resourceId: created.id,
          data: { authorizationId: created.id, employeeId: targetEmp.id, label: created.label, workforceRequestId: wr.id },
        })
        .catch(() => null);
    }

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: activateNow ? 'attendance.temp_location.activated' : 'attendance.temp_location.requested',
      resourceType: 'FIELD_LOCATION_AUTHORIZATION',
      resourceId: created.id,
      newValues: { label: created.label, status: created.status, validFrom, validTo },
    });

    return this.prisma.fieldLocationAuthorization.findUniqueOrThrow({ where: { id: created.id } });
  }

  async decideAuthorization(actorId: string, workspaceId: string, authorizationId: string, dto: DecideFieldAuthorizationDto) {
    const canApprove = await this.authz.can(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId }).catch(() => false);
    const canManage = await findAttendanceGrant(this.authz, actorId, workspaceId, 'fieldWorkforce').then(Boolean);
    if (!canApprove && !canManage) {
      throw new ForbiddenException({ code: 'FORBIDDEN_APPROVE', message: 'You lack approval permission for temporary geofences.' });
    }
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_field');
    }
    const auth = await this.prisma.fieldLocationAuthorization.findFirst({
      where: { id: authorizationId, workspaceId },
      include: { employee: { select: { userId: true } } },
    });
    if (!auth) throw new NotFoundException({ code: 'AUTHORIZATION_NOT_FOUND', message: 'Temporary location authorization not found.' });
    const scopeInfo = await this.resolveScopeEmployeeIds(
      actorId,
      workspaceId,
      canApprove ? PermissionKey.ATTENDANCE_APPROVE : PermissionKey.ATTENDANCE_MANAGE,
    );
    if (scopeInfo.visibleEmployeeIds !== null && auth.employeeId && !scopeInfo.visibleEmployeeIds.includes(auth.employeeId)) {
      throw new ForbiddenException({ code: 'OUTSIDE_SCOPE', message: 'You cannot decide temporary geofences outside your authorized scope.' });
    }
    if (auth.requestedById === actorId || auth.employee?.userId === actorId) {
      throw new ForbiddenException({ code: 'SELF_APPROVAL_FORBIDDEN', message: 'Maker-checker policy blocks approving your own temporary location request.' });
    }
    if (auth.status !== 'PENDING_APPROVAL') {
      throw new ConflictException({ code: 'AUTHORIZATION_ALREADY_DECIDED', message: `Authorization is already ${auth.status}.` });
    }

    if (auth.workforceRequestId && this.attendanceOps) {
      // The request may have an approval workflow with several levels: it is decided in one place only
      const result: any = await this.attendanceOps.decideUnifiedApproval(actorId, workspaceId, auth.workforceRequestId, {
        decision: dto.decision === 'APPROVE' ? 'APPROVE' : 'REJECT',
        comment: dto.comment || (dto.decision === 'APPROVE' ? undefined : 'Rejected by reviewer'),
      } as any);
      await this.audit.logEvent({
        userId: actorId,
        workspaceId,
        action: dto.decision === 'APPROVE' ? 'attendance.temp_location.approved' : 'attendance.temp_location.rejected',
        resourceType: 'FIELD_LOCATION_AUTHORIZATION',
        resourceId: authorizationId,
        newValues: { status: result.status, comment: dto.comment || null },
      });
      return this.prisma.fieldLocationAuthorization.findFirstOrThrow({ where: { id: authorizationId, workspaceId } });
    }

    const nextStatus = dto.decision === 'APPROVE' ? 'ACTIVE' : 'REJECTED';
    const updated = await this.prisma.fieldLocationAuthorization.update({
      where: { id: authorizationId },
      data: {
        status: nextStatus,
        ...(nextStatus === 'ACTIVE'
          ? { approvedById: actorId, approvedAt: new Date() }
          : { revokedById: actorId, revokedAt: new Date(), revokedReason: dto.comment || 'Rejected by reviewer' }),
      },
    });
    if (auth.workforceRequestId) {
      await (this.prisma.hrmsWorkforceRequest as any)
        .update({
          where: { id: auth.workforceRequestId },
          data: {
            status: dto.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
            reviewedById: actorId,
            reviewedAt: new Date(),
            reviewComment: dto.comment || null,
          },
        })
        .catch(() => null);
    }
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: dto.decision === 'APPROVE' ? 'attendance.temp_location.approved' : 'attendance.temp_location.rejected',
      resourceType: 'FIELD_LOCATION_AUTHORIZATION',
      resourceId: authorizationId,
      newValues: { status: nextStatus, comment: dto.comment || null },
    });
    return updated;
  }

  async revokeAuthorization(actorId: string, workspaceId: string, authorizationId: string, dto: RevokeFieldAuthorizationDto = {}) {
    await this.assertLocationWritePermission(actorId, workspaceId);
    const auth = await this.prisma.fieldLocationAuthorization.findFirst({ where: { id: authorizationId, workspaceId } });
    if (!auth) throw new NotFoundException({ code: 'AUTHORIZATION_NOT_FOUND', message: 'Temporary location authorization not found.' });
    const canManage = await findAttendanceGrant(this.authz, actorId, workspaceId, 'fieldWorkforce').then(Boolean);
    if (auth.requestedById !== actorId) {
      const scopeInfo = await this.resolveScopeEmployeeIds(
        actorId,
        workspaceId,
        canManage ? PermissionKey.ATTENDANCE_MANAGE : PermissionKey.ATTENDANCE_CREATE,
      );
      if (scopeInfo.visibleEmployeeIds !== null && auth.employeeId && !scopeInfo.visibleEmployeeIds.includes(auth.employeeId)) {
        throw new ForbiddenException({ code: 'OUTSIDE_SCOPE', message: 'You cannot revoke temporary geofences outside your authorized scope.' });
      }
    }
    const updated = await this.prisma.fieldLocationAuthorization.update({
      where: { id: authorizationId },
      data: {
        status: 'REVOKED',
        revokedById: actorId,
        revokedAt: new Date(),
        revokedReason: dto.reason?.trim() || 'Revoked by administrator',
      },
    });
    if (auth.workforceRequestId) {
      await (this.prisma.hrmsWorkforceRequest as any)
        .update({
          where: { id: auth.workforceRequestId },
          data: { status: 'CANCELLED', reviewedById: actorId, reviewedAt: new Date(), reviewComment: updated.revokedReason },
        })
        .catch(() => null);
    }
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.temp_location.revoked',
      resourceType: 'FIELD_LOCATION_AUTHORIZATION',
      resourceId: authorizationId,
      newValues: { status: 'REVOKED', reason: updated.revokedReason },
    });
    return updated;
  }

  // ---------------------------------------------------------------------------
  // 5. Client / Field Work Visits (Separated from passive stays & Task DONE)
  // ---------------------------------------------------------------------------

  async listVisits(actorId: string, workspaceId: string, query: FieldQueryDto = {}) {
    await this.assertReadAccess(actorId, workspaceId);
    const [wsMeta, scopeInfo] = await Promise.all([
      this.reconciliation.getWorkspaceMeta(workspaceId),
      this.resolveScopeEmployeeIds(actorId, workspaceId),
    ]);
    const hasRange = Boolean(query.from || query.to || query.date);
    const range = hasRange ? this.resolveDateRange(query, wsMeta.timezone) : null;

    const rows = await this.prisma.fieldClientVisit.findMany({
      where: {
        workspaceId,
        ...(scopeInfo.visibleEmployeeIds !== null
          ? { OR: [{ employeeId: { in: scopeInfo.visibleEmployeeIds } }, { createdById: actorId }] }
          : {}),
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
        ...(query.projectId ? { projectId: query.projectId } : {}),
        ...(query.clientId ? { clientId: query.clientId } : {}),
        ...(query.taskId ? { taskId: query.taskId } : {}),
        ...(query.status && query.status !== 'ALL' ? { status: query.status.toUpperCase() } : {}),
        ...(range
          ? { plannedArrivalAt: { gte: range.fromUtc, lte: new Date(range.toUtc.getTime() + 86_400_000 - 1) } }
          : {}),
      },
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true } },
        location: { select: { id: true, name: true, kind: true, address: true, latitude: true, longitude: true, defaultRadiusMeters: true } },
        client: { select: { id: true, name: true, companyName: true } },
        project: { select: { id: true, name: true } },
        task: { select: { id: true, title: true, taskKey: true, status: { select: { name: true, category: true } } } },
      },
      orderBy: { plannedArrivalAt: 'desc' },
      take: 300,
    });
    return rows;
  }

  async createVisit(actorId: string, workspaceId: string, dto: CreateFieldVisitDto) {
    await this.assertWriteAccess(actorId, workspaceId, PermissionKey.ATTENDANCE_CREATE);
    const ownEmp = await this.employeesService.resolveEmployeeForActor(workspaceId, actorId).catch(() => null);
    const employeeId = dto.employeeId || ownEmp?.id || null;
    if (employeeId) {
      const ok = await this.prisma.employee.count({ where: { id: employeeId, workspaceId, deletedAt: null } });
      if (!ok) throw new BadRequestException({ code: 'EMPLOYEE_NOT_IN_WORKSPACE', message: 'Employee not found in this workspace.' });
    }
    if (dto.locationId) {
      const ok = await this.prisma.workspaceLocation.count({ where: { id: dto.locationId, workspaceId, archivedAt: null } });
      if (!ok) throw new BadRequestException({ code: 'LOCATION_NOT_IN_WORKSPACE', message: 'Work location not found in workspace.' });
    }
    if (dto.clientId) {
      const ok = await this.prisma.client.count({ where: { id: dto.clientId, workspaceId } });
      if (!ok) throw new BadRequestException({ code: 'CLIENT_NOT_IN_WORKSPACE', message: 'Client not found in workspace.' });
    }
    if (dto.projectId) {
      const ok = await this.prisma.project.count({ where: { id: dto.projectId, workspaceId, deletedAt: null } });
      if (!ok) throw new BadRequestException({ code: 'PROJECT_NOT_IN_WORKSPACE', message: 'Project not found in workspace.' });
    }
    if (dto.taskId) {
      const ok = await this.prisma.task.count({ where: { id: dto.taskId, workspaceId, deletedAt: null } });
      if (!ok) throw new BadRequestException({ code: 'TASK_NOT_IN_WORKSPACE', message: 'Task not found in workspace.' });
    }

    const plannedArrival = new Date(dto.plannedArrivalAt);
    const plannedDep = dto.plannedDepartureAt ? new Date(dto.plannedDepartureAt) : null;
    if (plannedDep && plannedDep.getTime() < plannedArrival.getTime()) {
      throw new BadRequestException({ code: 'INVALID_VISIT_SCHEDULE', message: 'Planned departure cannot precede planned arrival.' });
    }

    const visit = await this.prisma.fieldClientVisit.create({
      data: {
        workspaceId,
        employeeId,
        assignedTeamId: dto.assignedTeamId || null,
        assignedDepartmentId: dto.assignedDepartmentId || null,
        locationId: dto.locationId || null,
        clientId: dto.clientId || null,
        projectId: dto.projectId || null,
        taskId: dto.taskId || null,
        title: dto.title.trim(),
        purpose: dto.purpose?.trim() || null,
        plannedArrivalAt: plannedArrival,
        plannedDepartureAt: plannedDep,
        expectedDurationMinutes: dto.expectedDurationMinutes ?? 60,
        notes: dto.notes?.trim() || null,
        createdById: actorId,
      },
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true } },
        location: { select: { id: true, name: true, kind: true } },
        client: { select: { id: true, name: true } },
        project: { select: { id: true, name: true } },
        task: { select: { id: true, title: true, taskKey: true } },
      },
    });
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.field_visit.created',
      resourceType: 'FIELD_CLIENT_VISIT',
      resourceId: visit.id,
      newValues: { title: visit.title, employeeId, taskId: dto.taskId || null, projectId: dto.projectId || null },
    });
    return visit;
  }

  async updateVisit(actorId: string, workspaceId: string, visitId: string, dto: UpdateFieldVisitDto) {
    await this.assertWriteAccess(actorId, workspaceId, PermissionKey.ATTENDANCE_CREATE);
    const visit = await this.prisma.fieldClientVisit.findFirst({ where: { id: visitId, workspaceId } });
    if (!visit) throw new NotFoundException({ code: 'FIELD_VISIT_NOT_FOUND', message: 'Field visit not found.' });
    if (dto.employeeId) {
      const ok = await this.prisma.employee.count({ where: { id: dto.employeeId, workspaceId, deletedAt: null } });
      if (!ok) throw new BadRequestException({ code: 'EMPLOYEE_NOT_IN_WORKSPACE', message: 'Employee not found in workspace.' });
    }
    if (dto.locationId) {
      const ok = await this.prisma.workspaceLocation.count({ where: { id: dto.locationId, workspaceId, archivedAt: null } });
      if (!ok) throw new BadRequestException({ code: 'LOCATION_NOT_IN_WORKSPACE', message: 'Location not found in workspace.' });
    }
    if (dto.taskId) {
      const ok = await this.prisma.task.count({ where: { id: dto.taskId, workspaceId, deletedAt: null } });
      if (!ok) throw new BadRequestException({ code: 'TASK_NOT_IN_WORKSPACE', message: 'Task not found in workspace.' });
    }
    const nextArrival = dto.plannedArrivalAt ? new Date(dto.plannedArrivalAt) : visit.plannedArrivalAt;
    const nextDep = dto.plannedDepartureAt !== undefined ? (dto.plannedDepartureAt ? new Date(dto.plannedDepartureAt) : null) : visit.plannedDepartureAt;
    if (nextDep && nextDep.getTime() < nextArrival.getTime()) {
      throw new BadRequestException({ code: 'INVALID_VISIT_SCHEDULE', message: 'Planned departure cannot precede planned arrival.' });
    }

    return this.prisma.fieldClientVisit.update({
      where: { id: visitId },
      data: {
        ...(dto.employeeId !== undefined ? { employeeId: dto.employeeId } : {}),
        ...(dto.locationId !== undefined ? { locationId: dto.locationId } : {}),
        ...(dto.clientId !== undefined ? { clientId: dto.clientId } : {}),
        ...(dto.projectId !== undefined ? { projectId: dto.projectId } : {}),
        ...(dto.taskId !== undefined ? { taskId: dto.taskId } : {}),
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.purpose !== undefined ? { purpose: dto.purpose } : {}),
        plannedArrivalAt: nextArrival,
        plannedDepartureAt: nextDep,
        ...(dto.expectedDurationMinutes !== undefined ? { expectedDurationMinutes: dto.expectedDurationMinutes } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      },
    });
  }

  async startVisitTravel(actorId: string, workspaceId: string, visitId: string, dto: FieldVisitActionDto = {}) {
    await this.assertWriteAccess(actorId, workspaceId, PermissionKey.ATTENDANCE_CREATE);
    const emp = await this.employeesService.resolveEmployeeForActor(workspaceId, actorId).catch(() => null);
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee profile required.' });
    const visit = await this.prisma.fieldClientVisit.findFirst({ where: { id: visitId, workspaceId } });
    if (!visit) throw new NotFoundException({ code: 'FIELD_VISIT_NOT_FOUND', message: 'Field visit not found.' });
    if (['COMPLETED', 'CANCELLED'].includes(visit.status)) {
      throw new ConflictException({ code: 'VISIT_CLOSED', message: `Cannot start travel on a ${visit.status.toLowerCase()} visit.` });
    }

    const now = dto.occurredAt ? new Date(dto.occurredAt) : new Date();
    // Switch active attendance session to TRAVEL only if already checked in (never silently create check-in!)
    const activeAtt = await this.attendanceService.switchWorkMode(actorId, workspaceId, {
      targetMode: 'TRAVEL',
      locationId: visit.locationId || undefined,
      fieldVisitId: visit.id,
      isPayableTravel: dto.isPayableTravel !== false,
      notes: dto.notes || `Travel to visit: ${visit.title}`,
      latitude: dto.latitude,
      longitude: dto.longitude,
      accuracyMeters: dto.accuracyMeters,
      isMocked: dto.isMocked,
    });

    const updated = await this.prisma.fieldClientVisit.update({
      where: { id: visitId },
      data: {
        status: 'IN_TRANSIT',
        travelStartedAt: visit.travelStartedAt || now,
        attendanceRecordId: activeAtt?.id ?? visit.attendanceRecordId,
      },
    });
    return { visit: updated, attendanceRecord: activeAtt };
  }

  async checkInVisit(actorId: string, workspaceId: string, visitId: string, dto: FieldVisitActionDto = {}) {
    await this.assertWriteAccess(actorId, workspaceId, PermissionKey.ATTENDANCE_CREATE);
    const emp = await this.employeesService.resolveEmployeeForActor(workspaceId, actorId).catch(() => null);
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee profile required.' });
    const visit = await this.prisma.fieldClientVisit.findFirst({ where: { id: visitId, workspaceId } });
    if (!visit) throw new NotFoundException({ code: 'FIELD_VISIT_NOT_FOUND', message: 'Field visit not found.' });
    if (['COMPLETED', 'CANCELLED'].includes(visit.status)) {
      throw new ConflictException({ code: 'VISIT_CLOSED', message: `Cannot check into a ${visit.status.toLowerCase()} visit.` });
    }

    const now = dto.occurredAt ? new Date(dto.occurredAt) : new Date();
    const policy = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, now);
    const fieldPol = policy.fieldPolicy ?? DEFAULT_FIELD_POLICY_CONFIG;
    if (fieldPol.requireSelfieOnFieldCheckIn && !dto.selfieAssetId) {
      throw new ForbiddenException({ code: 'SELFIE_VERIFICATION_REQUIRED', message: 'Field visit check-in requires live selfie verification.' });
    }

    // Evaluate coordinates against active workspace geofences AND approved temporary geofences
    const geo =
      dto.latitude !== undefined && dto.longitude !== undefined
        ? await this.channels.evaluateCoordinates(workspaceId, dto.latitude, dto.longitude, dto.accuracyMeters, dto.isMocked, {
            employeeId: emp.id,
            departmentId: emp.departmentId ?? null,
            workMode: 'FIELD',
            at: now,
            ...(visit.locationId ? { allowedLocationIds: [visit.locationId] } : {}),
            boundaryToleranceMeters: policy.geofenceBoundaryToleranceMeters ?? 0,
          })
        : null;

    if (geo && geo.insidePlace === false && policy.geofenceEnforcement === 'BLOCK') {
      throw new ForbiddenException({
        code: 'GEOFENCE_OUTSIDE_BLOCKED',
        message: 'Field visit check-in is outside the authorized client/site geofence.',
        distanceMeters: geo.distanceMeters,
        placeName: geo.placeName,
      });
    }

    // Transition existing checked-in attendance day to FIELD work at this visit site
    const activeAtt = await this.attendanceService.switchWorkMode(actorId, workspaceId, {
      targetMode: 'FIELD',
      locationId: visit.locationId || geo?.placeId || undefined,
      fieldVisitId: visit.id,
      notes: dto.notes || `Checked in to client visit: ${visit.title}`,
      latitude: dto.latitude,
      longitude: dto.longitude,
      accuracyMeters: dto.accuracyMeters,
      isMocked: dto.isMocked,
    });

    // Optionally link an already-open passive LocationPlaceVisit stay if one exists at this site
    let matchingPlaceVisitId: string | null = visit.detectedPlaceVisitId || null;
    if (!matchingPlaceVisitId && (visit.locationId || geo?.placeId) && emp.userId) {
      const openStay = await this.prisma.locationPlaceVisit.findFirst({
        where: {
          workspaceId,
          userId: emp.userId,
          placeId: visit.locationId || geo?.placeId!,
          status: 'OPEN',
        },
        orderBy: { enteredAt: 'desc' },
        select: { id: true },
      });
      if (openStay) matchingPlaceVisitId = openStay.id;
    }

    const updated = await this.prisma.fieldClientVisit.update({
      where: { id: visitId },
      data: {
        status: 'CHECKED_IN',
        actualArrivalAt: visit.actualArrivalAt || now,
        checkInLatitude: dto.latitude ?? null,
        checkInLongitude: dto.longitude ?? null,
        checkInAccuracyMeters: dto.accuracyMeters ?? null,
        checkInInsideGeofence: geo ? geo.insidePlace : null,
        checkInSelfieAssetId: dto.selfieAssetId ?? null,
        attendanceRecordId: activeAtt?.id ?? visit.attendanceRecordId,
        detectedPlaceVisitId: matchingPlaceVisitId,
      },
      include: {
        location: { select: { id: true, name: true } },
        client: { select: { id: true, name: true } },
        project: { select: { id: true, name: true } },
        task: { select: { id: true, title: true, taskKey: true } },
      },
    });

    await this.outbox
      ?.recordEvent({
        eventType: 'attendance.field_visit.checked_in',
        workspaceId,
        actorId,
        resourceType: 'FIELD_CLIENT_VISIT',
        resourceId: visit.id,
        data: {
          visitId: visit.id,
          employeeId: emp.id,
          clientId: visit.clientId,
          projectId: visit.projectId,
          taskId: visit.taskId,
          insideGeofence: geo?.insidePlace ?? null,
        },
      })
      .catch(() => null);

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.field_visit.checked_in',
      resourceType: 'FIELD_CLIENT_VISIT',
      resourceId: visit.id,
      newValues: { status: 'CHECKED_IN', insideGeofence: geo?.insidePlace ?? null, detectedPlaceVisitId: matchingPlaceVisitId },
    });

    return { visit: updated, attendanceRecord: activeAtt, geofence: geo };
  }

  async completeVisit(actorId: string, workspaceId: string, visitId: string, dto: FieldVisitActionDto = {}) {
    await this.assertWriteAccess(actorId, workspaceId, PermissionKey.ATTENDANCE_CREATE);
    const emp = await this.employeesService.resolveEmployeeForActor(workspaceId, actorId).catch(() => null);
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee profile required.' });
    const visit = await this.prisma.fieldClientVisit.findFirst({ where: { id: visitId, workspaceId } });
    if (!visit) throw new NotFoundException({ code: 'FIELD_VISIT_NOT_FOUND', message: 'Field visit not found.' });
    if (visit.status === 'CANCELLED') {
      throw new ConflictException({ code: 'VISIT_CANCELLED', message: 'Cancelled visit cannot be completed.' });
    }

    const now = dto.occurredAt ? new Date(dto.occurredAt) : new Date();
    const arrivalAt = visit.actualArrivalAt || now;
    if (now.getTime() < arrivalAt.getTime()) {
      throw new BadRequestException({
        code: 'CONFLICTING_VISIT_TIMESTAMPS',
        message: 'Visit completion time cannot precede visit arrival timestamp.',
      });
    }

    const policy = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, now);
    const fieldPol = policy.fieldPolicy ?? DEFAULT_FIELD_POLICY_CONFIG;
    if (fieldPol.requireVisitOutcomeOnComplete && !dto.outcome?.trim() && !dto.notes?.trim()) {
      throw new BadRequestException({
        code: 'VISIT_OUTCOME_REQUIRED',
        message: 'Field policy requires recording an outcome or visit notes before completing this client visit.',
      });
    }

    const updated = await this.prisma.fieldClientVisit.update({
      where: { id: visitId },
      data: {
        status: 'COMPLETED',
        actualArrivalAt: arrivalAt,
        actualDepartureAt: now,
        checkOutLatitude: dto.latitude ?? null,
        checkOutLongitude: dto.longitude ?? null,
        checkOutAccuracyMeters: dto.accuracyMeters ?? null,
        outcome: dto.outcome?.trim() || 'COMPLETED',
        notes: dto.notes !== undefined ? dto.notes.trim() : visit.notes,
        evidenceUrls: Array.isArray(dto.evidenceUrls) ? dto.evidenceUrls : visit.evidenceUrls,
        attachmentAssetIds: Array.isArray(dto.attachmentAssetIds) ? dto.attachmentAssetIds : visit.attachmentAssetIds,
      },
      include: {
        location: { select: { id: true, name: true } },
        client: { select: { id: true, name: true } },
        project: { select: { id: true, name: true } },
        task: { select: { id: true, title: true, taskKey: true, statusId: true } },
      },
    });

    // IMPORTANT RULE: NEVER mark the linked Task DONE automatically on geofence or visit completion!
    // Record a transparent activity entry on the Task instead.
    if (visit.taskId) {
      await this.prisma.taskActivity
        .create({
          data: {
            workspaceId,
            taskId: visit.taskId,
            actorId,
            activityType: 'task.field_visit.completed',
            changedField: 'fieldVisit',
            previousValue: visit.status,
            newValue: updated.outcome || 'COMPLETED',
            metadata: JSON.stringify({
              visitId: visit.id,
              durationMinutes: Math.max(0, Math.round((now.getTime() - arrivalAt.getTime()) / 60_000)),
            }),
          },
        })
        .catch(() => null);
    }

    if (visit.attendanceRecordId) {
      const attRec = await this.prisma.attendanceRecord.findUnique({ where: { id: visit.attendanceRecordId } });
      if (attRec && !attRec.checkOutAt) {
        const dateKey = attRec.date.toISOString().slice(0, 10);
        await this.reconciliation.recalculateEmployeeDay(workspaceId, attRec.employeeId, dateKey, { actorId, now }).catch(() => null);
      }
    }

    const durationMinutes = Math.max(0, Math.round((now.getTime() - arrivalAt.getTime()) / 60_000));
    await this.outbox
      ?.recordEvent({
        eventType: 'attendance.field_visit.completed',
        workspaceId,
        actorId,
        resourceType: 'FIELD_CLIENT_VISIT',
        resourceId: visit.id,
        data: { visitId: visit.id, employeeId: emp.id, outcome: updated.outcome, durationMinutes },
      })
      .catch(() => null);

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.field_visit.completed',
      resourceType: 'FIELD_CLIENT_VISIT',
      resourceId: visit.id,
      newValues: { status: 'COMPLETED', outcome: updated.outcome, durationMinutes },
    });

    return updated;
  }

  async linkDetectedPlaceVisit(actorId: string, workspaceId: string, visitId: string, placeVisitId: string) {
    await this.assertWriteAccess(actorId, workspaceId, PermissionKey.ATTENDANCE_CREATE);
    const [visit, placeVisit] = await Promise.all([
      this.prisma.fieldClientVisit.findFirst({ where: { id: visitId, workspaceId } }),
      this.prisma.locationPlaceVisit.findFirst({ where: { id: placeVisitId, workspaceId } }),
    ]);
    if (!visit) throw new NotFoundException({ code: 'FIELD_VISIT_NOT_FOUND', message: 'Field visit not found.' });
    if (!placeVisit) throw new NotFoundException({ code: 'PLACE_VISIT_NOT_FOUND', message: 'Detected location stay not found.' });
    return this.prisma.fieldClientVisit.update({
      where: { id: visitId },
      data: { detectedPlaceVisitId: placeVisit.id },
    });
  }

  async supervisorVerifyVisit(actorId: string, workspaceId: string, visitId: string) {
    const canApprove = await this.authz.can(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId }).catch(() => false);
    const canManage = await findAttendanceGrant(this.authz, actorId, workspaceId, 'fieldWorkforce').then(Boolean);
    if (!canApprove && !canManage) {
      throw new ForbiddenException({ code: 'FORBIDDEN_VERIFY', message: 'Supervisor verification requires approval or management permission.' });
    }
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_field');
    }
    const visit = await this.prisma.fieldClientVisit.findFirst({
      where: { id: visitId, workspaceId },
      include: { employee: { select: { userId: true } } },
    });
    if (!visit) throw new NotFoundException({ code: 'FIELD_VISIT_NOT_FOUND', message: 'Field visit not found.' });
    const scopeInfo = await this.resolveScopeEmployeeIds(
      actorId,
      workspaceId,
      canApprove ? PermissionKey.ATTENDANCE_APPROVE : PermissionKey.ATTENDANCE_MANAGE,
    );
    if (scopeInfo.visibleEmployeeIds !== null && visit.employeeId && !scopeInfo.visibleEmployeeIds.includes(visit.employeeId)) {
      throw new ForbiddenException({ code: 'OUTSIDE_SCOPE', message: 'You cannot verify field visits outside your authorized scope.' });
    }
    if (visit.employee?.userId === actorId) {
      throw new ForbiddenException({ code: 'SELF_VERIFY_FORBIDDEN', message: 'You cannot supervisor-verify your own field visit.' });
    }
    return this.prisma.fieldClientVisit.update({
      where: { id: visitId },
      data: { supervisorVerifiedById: actorId, supervisorVerifiedAt: new Date() },
    });
  }

  // ---------------------------------------------------------------------------
  // 6. Integrated Field Journey & Exceptions
  // ---------------------------------------------------------------------------

  async getEmployeeFieldTimeline(actorId: string, workspaceId: string, employeeId: string, query: FieldQueryDto = {}) {
    await this.assertReadAccess(actorId, workspaceId);
    const [wsMeta, scopeInfo, locCap] = await Promise.all([
      this.reconciliation.getWorkspaceMeta(workspaceId),
      this.resolveScopeEmployeeIds(actorId, workspaceId),
      this.resolveLocationModuleCapability(actorId, workspaceId),
    ]);
    if (scopeInfo.visibleEmployeeIds !== null && !scopeInfo.visibleEmployeeIds.includes(employeeId)) {
      throw new ForbiddenException({ code: 'OUTSIDE_SCOPE', message: 'You cannot view another team member outside your scope.' });
    }
    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, workspaceId, deletedAt: null },
      select: { id: true, userId: true, fullName: true, employeeCode: true, workMode: true },
    });
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });

    const range = this.resolveDateRange(query, wsMeta.timezone);
    const startTs = range.fromUtc;
    const endTs = new Date(range.toUtc.getTime() + 86_400_000 - 1);

    const [attendanceRecords, workVisits, detectedPlaceVisits, gapReports] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where: { workspaceId, employeeId: emp.id, date: { gte: range.fromUtc, lte: range.toUtc } },
        include: { sessions: { orderBy: { startedAt: 'asc' } }, punchEvents: { orderBy: { occurredAt: 'asc' } } },
        orderBy: { date: 'asc' },
      }),
      this.prisma.fieldClientVisit.findMany({
        where: { workspaceId, employeeId: emp.id, plannedArrivalAt: { gte: startTs, lte: endTs } },
        include: {
          location: { select: { id: true, name: true, kind: true } },
          client: { select: { id: true, name: true } },
          project: { select: { id: true, name: true } },
          task: { select: { id: true, title: true, taskKey: true } },
        },
        orderBy: { plannedArrivalAt: 'asc' },
      }),
      locCap.moduleActive && emp.userId
        ? this.prisma.locationPlaceVisit.findMany({
            where: { workspaceId, userId: emp.userId, enteredAt: { gte: startTs, lte: endTs } },
            include: { place: { select: { id: true, name: true, kind: true } } },
            orderBy: { enteredAt: 'asc' },
          })
        : [],
      locCap.moduleActive && emp.userId
        ? this.prisma.locationGapReport.findMany({
            where: { workspaceId, userId: emp.userId, fromAt: { lte: endTs }, toAt: { gte: startTs } },
            orderBy: { fromAt: 'asc' },
          })
        : [],
    ]);

    const isSelf = emp.userId === actorId;
    let routeHistory: any = null;
    if (locCap.moduleActive && (locCap.canViewHistory || isSelf) && emp.userId && this.locationInsights) {
      routeHistory = await this.locationInsights
        .history(actorId, workspaceId, emp.userId, { from: startTs.toISOString(), to: endTs.toISOString() })
        .catch(() => null);
    }

    return {
      employee: emp,
      dateRange: { fromKey: range.fromKey, toKey: range.toKey, timezone: wsMeta.timezone },
      locationIntelligence: {
        ...locCap,
        routeHistoryIncluded: Boolean(routeHistory),
        note: routeHistory
          ? null
          : locCap.moduleActive
            ? 'GPS route history requires location history permission or self-view.'
            : 'Location Intelligence module is off; displaying authoritative attendance sessions and client visits only.',
      },
      attendanceRecords,
      confirmedWorkVisits: workVisits,
      detectedPlaceVisits,
      gapReports,
      routeHistory,
    };
  }

  async getFieldExceptions(actorId: string, workspaceId: string, query: FieldQueryDto = {}) {
    await this.assertReadAccess(actorId, workspaceId);
    const [wsMeta, scopeInfo, locCap] = await Promise.all([
      this.reconciliation.getWorkspaceMeta(workspaceId),
      this.resolveScopeEmployeeIds(actorId, workspaceId),
      this.resolveLocationModuleCapability(actorId, workspaceId),
    ]);
    const range = this.resolveDateRange(query, wsMeta.timezone);
    const fromStart = range.fromUtc;
    const toEnd = new Date(range.toUtc.getTime() + 86_400_000 - 1);

    const employees = await this.prisma.employee.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        archivedAt: null,
        ...(scopeInfo.visibleEmployeeIds !== null ? { id: { in: scopeInfo.visibleEmployeeIds } } : {}),
        ...(query.employeeId ? { id: query.employeeId } : {}),
      },
      select: { id: true, userId: true, fullName: true, employeeCode: true },
    });
    const empIds = employees.map((e) => e.id);
    const empById = new Map(employees.map((e) => [e.id, e]));
    const empByUserId = new Map(employees.filter((e) => e.userId).map((e) => [e.userId!, e]));

    const [visits, pendingAuths, gapReports, offlineConflicts, workModeReqs] = await Promise.all([
      empIds.length
        ? this.prisma.fieldClientVisit.findMany({
            where: { workspaceId, employeeId: { in: empIds }, plannedArrivalAt: { gte: fromStart, lte: toEnd } },
          })
        : [],
      empIds.length
        ? this.prisma.fieldLocationAuthorization.findMany({
            where: { workspaceId, status: 'PENDING_APPROVAL', ...(scopeInfo.visibleEmployeeIds !== null ? { employeeId: { in: empIds } } : {}) },
            include: { employee: { select: { id: true, fullName: true } } },
          })
        : [],
      locCap.moduleActive && empIds.length
        ? this.prisma.locationGapReport.findMany({
            where: { workspaceId, status: 'PENDING', fromAt: { gte: fromStart, lte: toEnd } },
          })
        : [],
      empIds.length
        ? this.prisma.attendancePunchEvent.findMany({
            where: { workspaceId, employeeId: { in: empIds }, conflictStatus: 'CONFLICT', occurredAt: { gte: fromStart, lte: toEnd } },
            select: { id: true, employeeId: true, eventType: true, conflictReason: true, occurredAt: true },
          })
        : [],
      empIds.length
        ? (this.prisma.hrmsWorkforceRequest as any).findMany({
            where: { workspaceId, employeeId: { in: empIds }, requestType: { in: ['TEMPORARY_LOCATION', 'WORK_MODE_CORRECTION'] }, status: 'PENDING' },
            include: { employee: { select: { id: true, fullName: true } } },
          })
        : [],
    ]);

    const findings: Array<FieldAnomalyFinding & { employeeName: string | null }> = [];
    for (const emp of employees) {
      const empVisits = visits.filter((v) => v.employeeId === emp.id);
      const empPendingAuths = pendingAuths.filter((a) => a.employeeId === emp.id).length;
      const empGaps = emp.userId ? gapReports.filter((g) => g.userId === emp.userId).length : 0;
      const empConflicts = offlineConflicts.filter((c) => c.employeeId === emp.id).length;
      const list = detectFieldVisitAnomalies({
        employeeId: emp.id,
        visits: empVisits,
        unapprovedTempAuthCount: empPendingAuths,
        unreviewedGapCount: empGaps,
        offlineConflictCount: empConflicts,
      });
      for (const f of list) {
        findings.push({ ...f, employeeName: emp.fullName });
      }
    }

    return {
      dateRange: { fromKey: range.fromKey, toKey: range.toKey },
      findings,
      pendingAuthorizations: pendingAuths,
      pendingWorkModeRequests: workModeReqs,
      pendingGapReports: gapReports.map((g) => ({
        ...g,
        employee: empByUserId.get(g.userId) ?? null,
      })),
      offlineConflicts: offlineConflicts.map((c) => ({
        ...c,
        employeeName: empById.get(c.employeeId)?.fullName ?? null,
      })),
    };
  }

  // ---------------------------------------------------------------------------
  // 7. Work-Mode Correction Request -> Part 07 Approval Pipeline
  // ---------------------------------------------------------------------------

  async switchWorkMode(actorId: string, workspaceId: string, dto: SwitchWorkModeDto) {
    return this.attendanceService.switchWorkMode(actorId, workspaceId, dto);
  }

  async submitWorkModeCorrectionRequest(actorId: string, workspaceId: string, dto: WorkModeCorrectionRequestDto) {
    await this.assertWriteAccess(actorId, workspaceId, PermissionKey.ATTENDANCE_CREATE);
    const ownEmp = await this.employeesService.resolveEmployeeForActor(workspaceId, actorId).catch(() => null);
    const targetEmpId = dto.employeeId || ownEmp?.id;
    if (!targetEmpId) throw new BadRequestException({ code: 'EMPLOYEE_REQUIRED', message: 'Employee profile is required.' });
    const emp = await this.prisma.employee.findFirst({ where: { id: targetEmpId, workspaceId, deletedAt: null } });
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });

    const dateUtc = dateKeyToUtcDate(dto.date);
    const existing = await this.prisma.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dateUtc } },
    });

    const beforeSnap = existing
      ? {
          status: existing.status,
          workMode: existing.workMode,
          checkInAt: existing.checkInAt?.toISOString() ?? null,
          checkOutAt: existing.checkOutAt?.toISOString() ?? null,
        }
      : { status: 'NOT_RECORDED', workMode: emp.workMode || 'ON_SITE', checkInAt: null, checkOutAt: null };

    const afterSnap = {
      ...beforeSnap,
      status: existing?.status || (dto.requestedWorkMode === 'REMOTE' ? 'REMOTE' : 'PRESENT'),
      workMode: dto.requestedWorkMode,
    };

    const wr = await (this.prisma.hrmsWorkforceRequest as any).create({
      data: {
        workspaceId,
        employeeId: emp.id,
        userId: emp.userId || actorId,
        requestType: 'WORK_MODE_CORRECTION',
        title: `Work Mode Correction (${dto.date} -> ${dto.requestedWorkMode})`,
        targetDate: dateUtc,
        workMode: dto.requestedWorkMode,
        reason: dto.reason.trim(),
        evidenceUrls: dto.evidenceUrls || [],
        status: 'PENDING',
        beforeSnapshot: beforeSnap as any,
        afterSnapshot: afterSnap as any,
        snapshotHash: computeAttendanceStateHash(existing || null),
        payload: {
          requestedWorkMode: dto.requestedWorkMode,
          requestedStatus: existing?.status || (dto.requestedWorkMode === 'REMOTE' ? 'REMOTE' : 'PRESENT'),
          checkInAt: existing?.checkInAt?.toISOString() ?? undefined,
          checkOutAt: existing?.checkOutAt?.toISOString() ?? undefined,
        },
      },
    });

    if (this.attendanceOps) {
      await this.attendanceOps.submitWorkforceRequestToApprovalEngine({
        actorId,
        workspaceId,
        workforceRequestId: wr.id,
        entityType: 'WORK_MODE_CORRECTION',
        title: wr.title,
        remarks: wr.reason,
        evidenceUrls: dto.evidenceUrls,
        employee: emp,
      });
    }

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.work_mode_correction.requested',
      resourceType: 'HRMS_WORKFORCE_REQUEST',
      resourceId: wr.id,
      newValues: { date: dto.date, requestedWorkMode: dto.requestedWorkMode },
    });

    return this.prisma.hrmsWorkforceRequest.findUniqueOrThrow({ where: { id: wr.id } });
  }
}
