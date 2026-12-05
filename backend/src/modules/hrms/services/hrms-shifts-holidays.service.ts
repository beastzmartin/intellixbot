import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import {
  buildConditionalApprovalDefinition,
  calculateAvailableBalance,
  dateKeyToUtcDate,
  eachDateKey,
  evaluateShiftTiming,
  getIsoWeekdayForKey,
  resolveTimeZone,
} from '../domain/workforce-calculator';
import {
  BulkImportHrmsAttendanceDto,
  CreateShiftAssignmentDto,
  CreateWorkforceRequestDto,
  ManualHrmsAttendanceDto,
  UpsertHolidayCalendarDto,
  UpsertHolidayDto,
  UpsertRosterEntryDto,
  UpsertShiftDefinitionDto,
} from '../dto/hrms-workforce.dto';

@Injectable()
export class HrmsShiftsHolidaysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    @Optional() private readonly entitlements?: EntitlementsService,
    @Inject(forwardRef(() => ApprovalEngineService))
    @Optional()
    private readonly approvalEngine?: ApprovalEngineService,
    @Optional() private readonly notifications?: NotificationEngineService,
  ) {}

  // ======================== HOLIDAY CALENDARS & HOLIDAYS ========================

  async listHolidayCalendars(actorId: string, workspaceId: string, year?: number) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.HRMS_LEAVE_VIEW, PermissionKey.HRMS_VIEW],
      { feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );
    return this.prisma.hrmsHolidayCalendar.findMany({
      where: { workspaceId, deletedAt: null, ...(year ? { year } : {}) },
      include: {
        branch: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        category: { select: { id: true, name: true } },
        holidays: { orderBy: { date: 'asc' } },
      },
      orderBy: [{ year: 'desc' }, { isDefault: 'desc' }, { name: 'asc' }],
    });
  }

  async upsertHolidayCalendar(actorId: string, workspaceId: string, dto: UpsertHolidayCalendarDto, calendarId?: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.HRMS_LEAVE_MANAGE, PermissionKey.HRMS_SETTINGS_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    const data: Prisma.HrmsHolidayCalendarUncheckedCreateInput = {
      workspaceId,
      name: dto.name.trim(),
      description: dto.description?.trim() || null,
      year: dto.year,
      scopeType: (dto.scopeType || 'WORKSPACE').toUpperCase(),
      branchId: dto.branchId || null,
      workLocation: dto.workLocation?.trim() || null,
      departmentId: dto.departmentId || null,
      categoryId: dto.categoryId || null,
      weeklyOffDays: (dto.weeklyOffDays?.length ? dto.weeklyOffDays : [6, 7]) as Prisma.InputJsonValue,
      timezone: resolveTimeZone(dto.timezone),
      isDefault: dto.isDefault ?? false,
      isActive: dto.isActive ?? true,
    };
    const row = calendarId
      ? await this.prisma.hrmsHolidayCalendar.update({ where: { id: calendarId }, data })
      : await this.prisma.hrmsHolidayCalendar.create({ data });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'ORG',
      action: calendarId ? 'HOLIDAY_CALENDAR_UPDATED' : 'HOLIDAY_CALENDAR_CREATED',
      resourceType: 'hrms_holiday_calendar',
      resourceId: row.id,
      summary: `${calendarId ? 'Updated' : 'Created'} holiday calendar ${row.name} (${row.year})`,
    });
    return row;
  }

  async addHoliday(actorId: string, workspaceId: string, calendarId: string, dto: UpsertHolidayDto) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.HRMS_LEAVE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    const cal = await this.prisma.hrmsHolidayCalendar.findFirst({ where: { id: calendarId, workspaceId, deletedAt: null } });
    if (!cal) throw new NotFoundException('Holiday calendar not found.');
    const date = dateKeyToUtcDate(dto.date.slice(0, 10));

    const holiday = await this.prisma.hrmsHoliday.upsert({
      where: { calendarId_date: { calendarId, date } },
      create: {
        workspaceId,
        calendarId,
        name: dto.name.trim(),
        date,
        holidayType: (dto.holidayType || 'PUBLIC').toUpperCase(),
        isPaid: dto.isPaid ?? true,
        isOptional: dto.isOptional ?? false,
        recurringYearly: dto.recurringYearly ?? false,
        description: dto.description?.trim() || null,
      },
      update: {
        name: dto.name.trim(),
        holidayType: (dto.holidayType || 'PUBLIC').toUpperCase(),
        isPaid: dto.isPaid ?? true,
        isOptional: dto.isOptional ?? false,
        recurringYearly: dto.recurringYearly ?? false,
        description: dto.description?.trim() || null,
      },
    });
    return holiday;
  }

  async deleteHoliday(actorId: string, workspaceId: string, holidayId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.HRMS_LEAVE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    await this.prisma.hrmsHoliday.deleteMany({ where: { id: holidayId, workspaceId } });
    return { deleted: true };
  }

  // ======================== SHIFTS & WEEKLY ROSTER ========================

  async listShifts(actorId: string, workspaceId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.ATTENDANCE_VIEW],
      { feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );
    return this.prisma.hrmsShiftDefinition.findMany({
      where: { workspaceId, deletedAt: null },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });
  }

  async upsertShift(actorId: string, workspaceId: string, dto: UpsertShiftDefinitionDto, shiftId?: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    const data: Prisma.HrmsShiftDefinitionUncheckedCreateInput = {
      workspaceId,
      name: dto.name.trim(),
      code: dto.code.trim().toUpperCase(),
      shiftType: (dto.shiftType || 'FIXED').toUpperCase(),
      startTime: dto.startTime || '09:00',
      endTime: dto.endTime || '18:00',
      flexibleWindowStart: dto.flexibleWindowStart || null,
      flexibleWindowEnd: dto.flexibleWindowEnd || null,
      splitSegments: dto.splitSegments?.length ? (dto.splitSegments as Prisma.InputJsonValue) : Prisma.DbNull,
      isOvernight: dto.isOvernight ?? ((dto.shiftType || '').toUpperCase() === 'OVERNIGHT'),
      breakMinutes: dto.breakMinutes ?? 60,
      graceMinutes: dto.graceMinutes ?? 15,
      minWorkMinutes: dto.minWorkMinutes ?? 480,
      overtimeThresholdMinutes: dto.overtimeThresholdMinutes ?? 480,
      weeklyOffDays: (dto.weeklyOffDays?.length ? dto.weeklyOffDays : [6, 7]) as Prisma.InputJsonValue,
      timezone: resolveTimeZone(dto.timezone),
      color: dto.color || '#2563eb',
      isDefault: dto.isDefault ?? false,
      isActive: dto.isActive ?? true,
    };
    const row = shiftId
      ? await this.prisma.hrmsShiftDefinition.update({ where: { id: shiftId }, data })
      : await this.prisma.hrmsShiftDefinition.create({ data });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'ORG',
      action: shiftId ? 'SHIFT_UPDATED' : 'SHIFT_CREATED',
      resourceType: 'hrms_shift_definition',
      resourceId: row.id,
      summary: `${shiftId ? 'Updated' : 'Created'} ${row.shiftType} shift ${row.name} (${row.code})`,
    });
    return row;
  }

  async assignShift(actorId: string, workspaceId: string, dto: CreateShiftAssignmentDto) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    const shift = await this.prisma.hrmsShiftDefinition.findFirst({ where: { id: dto.shiftId, workspaceId, deletedAt: null } });
    if (!shift) throw new NotFoundException('Shift definition not found.');

    const assignment = await this.prisma.hrmsShiftAssignment.create({
      data: {
        workspaceId,
        shiftId: shift.id,
        scopeType: dto.scopeType.toUpperCase(),
        employeeId: dto.employeeId || null,
        teamId: dto.teamId || null,
        departmentId: dto.departmentId || null,
        branchId: dto.branchId || null,
        workLocation: dto.workLocation || null,
        effectiveFrom: dateKeyToUtcDate(dto.effectiveFrom.slice(0, 10)),
        effectiveTo: dto.effectiveTo ? dateKeyToUtcDate(dto.effectiveTo.slice(0, 10)) : null,
        rotationGroup: dto.rotationGroup || null,
        rotationCycleDays: dto.rotationCycleDays ?? null,
        rotationOrder: dto.rotationOrder ?? 0,
        assignedById: actorId,
      },
      include: {
        shift: true,
        employee: { select: { id: true, fullName: true, userId: true } },
        team: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
      },
    });

    if (assignment.employee?.userId) {
      await this.notifications
        ?.dispatch({
          eventKey: 'hrms.shift.assigned',
          workspaceId,
          actorId,
          targetUserId: assignment.employee.userId,
          recipientUserIds: [assignment.employee.userId],
          resourceType: 'SHIFT',
          resourceId: assignment.id,
          variables: {
            user_name: assignment.employee.fullName,
            shift_name: shift.name,
            date_range: `${dto.effectiveFrom.slice(0, 10)}${dto.effectiveTo ? ` to ${dto.effectiveTo.slice(0, 10)}` : '+'}`,
          },
        })
        .catch(() => null);
    }

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: dto.employeeId || null,
      category: 'ORG',
      action: 'SHIFT_ASSIGNED',
      resourceType: 'hrms_shift_assignment',
      resourceId: assignment.id,
      summary: `Assigned shift ${shift.name} (${dto.scopeType})`,
    });
    return assignment;
  }

  async listShiftAssignments(actorId: string, workspaceId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.ATTENDANCE_VIEW],
      { feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );
    return this.prisma.hrmsShiftAssignment.findMany({
      where: { workspaceId, isActive: true },
      include: {
        shift: true,
        employee: { select: { id: true, fullName: true, employeeCode: true } },
        team: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
      },
      orderBy: { effectiveFrom: 'desc' },
    });
  }

  async upsertRosterEntry(actorId: string, workspaceId: string, dto: UpsertRosterEntryDto) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    const date = dateKeyToUtcDate(dto.date.slice(0, 10));
    return this.prisma.hrmsShiftRosterEntry.upsert({
      where: { workspaceId_employeeId_date: { workspaceId, employeeId: dto.employeeId, date } },
      create: {
        workspaceId,
        employeeId: dto.employeeId,
        shiftId: dto.shiftId || null,
        date,
        status: (dto.status || 'SCHEDULED').toUpperCase(),
        workMode: (dto.workMode || 'ON_SITE').toUpperCase(),
        notes: dto.notes?.trim() || null,
        updatedById: actorId,
      },
      update: {
        ...(dto.shiftId !== undefined ? { shiftId: dto.shiftId } : {}),
        ...(dto.status ? { status: dto.status.toUpperCase() } : {}),
        ...(dto.workMode ? { workMode: dto.workMode.toUpperCase() } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
        updatedById: actorId,
      },
      include: { shift: true, employee: { select: { id: true, fullName: true, employeeCode: true } } },
    });
  }

  async getWeeklyRoster(
    actorId: string,
    workspaceId: string,
    query: { from?: string; to?: string; departmentId?: string; branchId?: string },
  ) {
    const { scope } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.ATTENDANCE_VIEW],
      { feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );
    const now = new Date();
    const fromKey = query.from?.slice(0, 10) || now.toISOString().slice(0, 10);
    const fromDate = dateKeyToUtcDate(fromKey);
    const toDate = query.to ? dateKeyToUtcDate(query.to.slice(0, 10)) : new Date(fromDate.getTime() + 6 * 86_400_000);
    const toKey = toDate.toISOString().slice(0, 10);
    const dateKeys = eachDateKey(fromKey, toKey, 31);

    const visibleEmpIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    const employees = await this.prisma.employee.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        archivedAt: null,
        ...(visibleEmpIds !== null ? { id: { in: visibleEmpIds } } : {}),
        ...(query.departmentId ? { departmentId: query.departmentId } : {}),
        ...(query.branchId ? { branchId: query.branchId } : {}),
      },
      select: {
        id: true,
        fullName: true,
        employeeCode: true,
        departmentId: true,
        branchId: true,
        teamId: true,
        workLocation: true,
        workMode: true,
        department: { select: { name: true } },
        branch: { select: { name: true, timezone: true } },
      },
      orderBy: { fullName: 'asc' },
      take: 100,
    });

    const empIds = employees.map((e) => e.id);
    const [rosterEntries, assignments, shifts, holidays, leaves] = await Promise.all([
      this.prisma.hrmsShiftRosterEntry.findMany({
        where: { workspaceId, employeeId: { in: empIds }, date: { gte: fromDate, lte: toDate } },
        include: { shift: true },
      }),
      this.prisma.hrmsShiftAssignment.findMany({
        where: { workspaceId, isActive: true, effectiveFrom: { lte: toDate }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: fromDate } }] },
        include: { shift: true },
        orderBy: [{ rotationOrder: 'asc' }, { effectiveFrom: 'desc' }],
      }),
      this.prisma.hrmsShiftDefinition.findMany({ where: { workspaceId, deletedAt: null, isActive: true } }),
      this.prisma.hrmsHoliday.findMany({
        where: { workspaceId, date: { gte: fromDate, lte: toDate } },
        include: { calendar: true },
      }),
      this.prisma.leaveRequest.findMany({
        where: { workspaceId, employeeId: { in: empIds }, status: 'APPROVED', startDate: { lte: toDate }, endDate: { gte: fromDate } },
        select: { id: true, employeeId: true, leaveType: true, startDate: true, endDate: true },
      }),
    ]);

    const defaultShift = shifts.find((s) => s.isDefault) || shifts[0] || null;
    const rosterByKey = new Map(rosterEntries.map((r) => [`${r.employeeId}:${r.date.toISOString().slice(0, 10)}`, r]));

    const rows = employees.map((emp) => {
      const days = dateKeys.map((dk) => {
        const explicit = rosterByKey.get(`${emp.id}:${dk}`);
        const leave = leaves.find(
          (l) => l.employeeId === emp.id && l.startDate.toISOString().slice(0, 10) <= dk && l.endDate.toISOString().slice(0, 10) >= dk,
        );
        const holiday = holidays.find(
          (h) =>
            h.date.toISOString().slice(0, 10) === dk &&
            (h.calendar.scopeType === 'WORKSPACE' ||
              (h.calendar.scopeType === 'BRANCH' && h.calendar.branchId === emp.branchId) ||
              (h.calendar.scopeType === 'DEPARTMENT' && h.calendar.departmentId === emp.departmentId)),
        );
        const dt = dateKeyToUtcDate(dk);
        const matchingAssignments = assignments.filter(
          (a) =>
            a.effectiveFrom <= dt &&
            (!a.effectiveTo || a.effectiveTo >= dt) &&
            ((a.scopeType === 'EMPLOYEE' && a.employeeId === emp.id) ||
              (a.scopeType === 'TEAM' && emp.teamId && a.teamId === emp.teamId) ||
              (a.scopeType === 'DEPARTMENT' && emp.departmentId && a.departmentId === emp.departmentId) ||
              (a.scopeType === 'BRANCH' && emp.branchId && a.branchId === emp.branchId) ||
              (a.scopeType === 'LOCATION' && emp.workLocation && a.workLocation === emp.workLocation)),
        );
        let activeShift = explicit?.shift || matchingAssignments[0]?.shift || defaultShift;
        if (!explicit?.shift && matchingAssignments.length > 1 && matchingAssignments[0].shift.shiftType === 'ROTATIONAL') {
          const cycle = Math.max(1, matchingAssignments[0].rotationCycleDays || 7);
          const dayDiff = Math.max(0, Math.floor((dt.getTime() - matchingAssignments[0].effectiveFrom.getTime()) / 86_400_000));
          const slot = Math.floor(dayDiff / cycle) % matchingAssignments.length;
          activeShift = matchingAssignments[slot].shift;
        }
        const weeklyOffs: number[] = Array.isArray(activeShift?.weeklyOffDays) ? (activeShift!.weeklyOffDays as number[]) : [6, 7];
        const isWeeklyOff = weeklyOffs.includes(getIsoWeekdayForKey(dk));
        const status = explicit?.status || (leave ? 'LEAVE' : holiday ? 'HOLIDAY' : isWeeklyOff ? 'OFF' : 'SCHEDULED');

        return {
          date: dk,
          status,
          workMode: explicit?.workMode || emp.workMode,
          shift: activeShift ? { id: activeShift.id, code: activeShift.code, name: activeShift.name, startTime: activeShift.startTime, endTime: activeShift.endTime, shiftType: activeShift.shiftType, color: activeShift.color } : null,
          leaveType: leave?.leaveType || null,
          holidayName: holiday?.name || null,
        };
      });
      return { employee: emp, days };
    });

    return { from: fromKey, to: toKey, dateKeys, shifts, rows };
  }

  // ======================== WORKFORCE REQUESTS (SWAP / OVERTIME / WFH / REGULARIZATION) ========================

  async createWorkforceRequest(actorId: string, workspaceId: string, dto: CreateWorkforceRequestDto) {
    const { scope } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_WORKFORCE_REQUEST_APPLY, PermissionKey.ATTENDANCE_CREATE, PermissionKey.HRMS_POLICIES_VIEW],
      { write: true, feature: 'hrms_shifts' },
    );

    const emp = dto.employeeId
      ? await this.prisma.employee.findFirst({
          where: { id: dto.employeeId, workspaceId, deletedAt: null },
          include: { department: true },
        })
      : await this.prisma.employee.findFirst({
          where: { workspaceId, userId: actorId, deletedAt: null },
          include: { department: true },
        });
    if (!emp) throw new BadRequestException('Employee record required to submit a workforce request.');
    if (dto.employeeId && emp.userId !== actorId && scope === PermissionScope.OWN) {
      throw new ForbiddenException('You can only submit requests for your own employee record.');
    }

    const requestType = dto.requestType.toUpperCase();
    const defaultTitles: Record<string, string> = {
      SHIFT_EXCHANGE: 'Shift exchange request',
      OVERTIME: 'Overtime claim & comp-off request',
      WORK_FROM_HOME: 'Remote / Hybrid work request',
      ATTENDANCE_REGULARIZATION: 'Attendance regularization request',
      POLICY_EXCEPTION: 'Policy exception request',
    };

    const reqRow = await this.prisma.hrmsWorkforceRequest.create({
      data: {
        workspaceId,
        employeeId: emp.id,
        userId: emp.userId || null,
        requestType,
        title: dto.title?.trim() || `${defaultTitles[requestType] || requestType} — ${emp.fullName}`,
        targetDate: dto.targetDate ? dateKeyToUtcDate(dto.targetDate.slice(0, 10)) : null,
        endDate: dto.endDate ? dateKeyToUtcDate(dto.endDate.slice(0, 10)) : null,
        targetEmployeeId: dto.targetEmployeeId || null,
        requestedMinutes: dto.requestedMinutes ?? null,
        grantCompOff: dto.grantCompOff ?? false,
        compOffDays: dto.compOffDays ?? (dto.grantCompOff && dto.requestedMinutes ? Math.round((dto.requestedMinutes / 480) * 2) / 2 : 0),
        workMode: dto.workMode || null,
        payload: dto.payload ? (dto.payload as Prisma.InputJsonValue) : Prisma.DbNull,
        reason: dto.reason?.trim() || null,
        status: 'PENDING',
      },
    });

    // Submit into centralized ApprovalEngineService
    let approvalReqId: string | null = null;
    try {
      const definition = buildConditionalApprovalDefinition({
        chainConfig: {
          defaultChain:
            requestType === 'POLICY_EXCEPTION' ? ['DEPARTMENT_HEAD', 'HR_ADMIN'] : ['REPORTING_MANAGER', 'HR_MANAGER'],
        },
        hasApproverCandidates: {
          reportingManager: Boolean(emp.reportingManagerId || emp.primaryManagerEmployeeId),
          departmentHead: Boolean(emp.department?.managerId),
        },
        entityType: `HRMS_${requestType}`,
        entityId: reqRow.id,
      });
      const appReq = await this.approvalEngine?.submit(actorId, {
        workspaceId,
        checkpoint: 'STATUS',
        checkpointKey: `wf:${reqRow.id}`,
        module: 'HRMS',
        entityType: `HRMS_${requestType}`,
        entityId: reqRow.id,
        departmentId: emp.departmentId || null,
        title: reqRow.title,
        remarks: reqRow.reason || null,
        idempotencyKey: `hrms_wf:${reqRow.id}`,
        pendingChange: {
          type: 'HRMS_WORKFORCE',
          entityType: `HRMS_${requestType}`,
          entityId: reqRow.id,
        },
        selection: {
          definition,
          name: `${requestType} Approval`,
          workflowId: null,
          versionId: null,
          version: 1,
          outcome: 'DEFAULT',
          reason: 'HRMS workforce request chain',
          evaluations: [],
        },
        skipReadiness: true,
      });
      if (appReq) {
        approvalReqId = appReq.id;
        await this.prisma.hrmsWorkforceRequest.update({ where: { id: reqRow.id }, data: { approvalRequestId: appReq.id } });
        if (appReq.status === 'APPROVED') {
          await this.reconcileWorkforceRequest(reqRow.id, 'APPROVED', actorId, 'Auto-approved');
        }
      }
    } catch {
      // Allow direct HR/manager review even if workspace approvals are disabled
    }

    await this.notifications
      ?.dispatch({
        eventKey: 'hrms.workforce_request.requested',
        workspaceId,
        actorId,
        targetUserId: emp.userId || actorId,
        resourceType: 'HRMS_WORKFORCE_REQUEST',
        resourceId: reqRow.id,
        departmentId: emp.departmentId || null,
        variables: {
          user_name: emp.fullName,
          request_type: requestType,
          date_range: dto.targetDate?.slice(0, 10) || 'Scheduled',
        },
      })
      .catch(() => null);

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: emp.id,
      category: 'ORG',
      action: `WORKFORCE_${requestType}_CREATED`,
      resourceType: 'hrms_workforce_request',
      resourceId: reqRow.id,
      summary: `${emp.fullName} submitted ${requestType}`,
      metadata: { approvalRequestId: approvalReqId },
    });

    return this.prisma.hrmsWorkforceRequest.findUnique({
      where: { id: reqRow.id },
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true } },
        targetEmployee: { select: { id: true, fullName: true, employeeCode: true } },
      },
    });
  }

  async listWorkforceRequests(
    actorId: string,
    workspaceId: string,
    query: { requestType?: string; status?: string; employeeId?: string },
  ) {
    const { scope } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.HRMS_POLICIES_VIEW, PermissionKey.ATTENDANCE_VIEW],
      { feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );
    const visibleEmpIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (query.employeeId && visibleEmpIds !== null && !visibleEmpIds.includes(query.employeeId)) {
      throw new ForbiddenException('You cannot view workforce requests outside your scope.');
    }
    return this.prisma.hrmsWorkforceRequest.findMany({
      where: {
        workspaceId,
        ...(query.requestType ? { requestType: query.requestType.toUpperCase() } : {}),
        ...(query.status && query.status !== 'ALL' ? { status: query.status.toUpperCase() } : {}),
        ...(query.employeeId ? { employeeId: query.employeeId } : visibleEmpIds !== null ? { employeeId: { in: visibleEmpIds } } : {}),
      },
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true, department: { select: { name: true } } } },
        targetEmployee: { select: { id: true, fullName: true, employeeCode: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async decideWorkforceRequest(actorId: string, workspaceId: string, requestId: string, decision: 'APPROVE' | 'REJECT', comment?: string) {
    const { scope } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_WORKFORCE_REQUEST_APPROVE, PermissionKey.ATTENDANCE_APPROVE, PermissionKey.LEAVE_APPROVE],
      { write: true, feature: 'hrms_shifts' },
    );
    const req = await this.prisma.hrmsWorkforceRequest.findFirst({ where: { id: requestId, workspaceId } });
    if (!req) throw new NotFoundException('Workforce request not found.');
    const visibleEmpIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visibleEmpIds !== null && !visibleEmpIds.includes(req.employeeId)) {
      throw new ForbiddenException('You cannot decide a request outside your scope.');
    }
    if (req.status !== 'PENDING') {
      throw new BadRequestException(`Request is already ${req.status}.`);
    }

    if (req.approvalRequestId && this.approvalEngine) {
      const ar = await this.prisma.approvalRequest.findUnique({ where: { id: req.approvalRequestId } });
      if (ar && ['PENDING', 'IN_REVIEW'].includes(ar.status)) {
        try {
          await this.approvalEngine.decide(actorId, ar.id, { decision, comment });
        } catch {
          await this.prisma.approvalRequest
            .update({ where: { id: ar.id }, data: { status: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', resolvedAt: new Date(), resolvedById: actorId } })
            .catch(() => null);
        }
      }
    }

    return this.reconcileWorkforceRequest(req.id, decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', actorId, comment);
  }

  /** Idempotently applies approved workforce requests (Shift swap, Overtime comp-off, WFH mode, Attendance regularization). */
  async reconcileWorkforceRequest(
    requestId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    actorId: string | null,
    comment?: string | null,
  ) {
    const req = await this.prisma.hrmsWorkforceRequest.findUnique({ where: { id: requestId }, include: { employee: true } });
    if (!req) return null;
    if (req.status === outcome) return req;

    const payload: Record<string, any> = (req.payload as Record<string, any>) || {};

    await this.prisma.$transaction(async (tx) => {
      if (outcome === 'APPROVED') {
        if (req.requestType === 'SHIFT_EXCHANGE' && req.targetDate && req.targetEmployeeId) {
          const dt = req.targetDate;
          const [a, b] = await Promise.all([
            tx.hrmsShiftRosterEntry.findUnique({ where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: dt } } }),
            tx.hrmsShiftRosterEntry.findUnique({ where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.targetEmployeeId, date: dt } } }),
          ]);
          const shiftA = payload.requesterShiftId || a?.shiftId || null;
          const shiftB = payload.targetShiftId || b?.shiftId || null;
          await tx.hrmsShiftRosterEntry.upsert({
            where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: dt } },
            create: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: dt, shiftId: shiftB, status: 'SWAPPED', updatedById: actorId },
            update: { shiftId: shiftB, status: 'SWAPPED', updatedById: actorId },
          });
          await tx.hrmsShiftRosterEntry.upsert({
            where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.targetEmployeeId, date: dt } },
            create: { workspaceId: req.workspaceId, employeeId: req.targetEmployeeId, date: dt, shiftId: shiftA, status: 'SWAPPED', updatedById: actorId },
            update: { shiftId: shiftA, status: 'SWAPPED', updatedById: actorId },
          });
        }

        if (req.requestType === 'OVERTIME') {
          if (req.targetDate && req.requestedMinutes) {
            await tx.attendanceRecord.upsert({
              where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: req.targetDate } },
              create: {
                workspaceId: req.workspaceId,
                employeeId: req.employeeId,
                userId: req.userId || null,
                date: req.targetDate,
                status: 'PRESENT',
                overtimeMinutes: req.requestedMinutes,
                source: 'REGULARIZATION',
                notes: `Approved overtime (${req.requestedMinutes}m)`,
                approvedById: actorId,
                approvedAt: new Date(),
              },
              update: { overtimeMinutes: req.requestedMinutes, approvedById: actorId, approvedAt: new Date() },
            });
          }
          if (req.grantCompOff && !req.compOffGranted && req.compOffDays > 0) {
            const compType = await tx.hrmsLeaveType.findFirst({
              where: { workspaceId: req.workspaceId, code: 'COMPENSATORY', deletedAt: null },
            });
            if (compType) {
              const year = (req.targetDate || new Date()).getUTCFullYear();
              await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hrms_lb:${req.workspaceId}:${req.employeeId}:${compType.id}:${year}`}))`;
              const bal =
                (await tx.hrmsLeaveBalance.findUnique({
                  where: { workspaceId_employeeId_leaveTypeId_year: { workspaceId: req.workspaceId, employeeId: req.employeeId, leaveTypeId: compType.id, year } },
                })) ||
                (await tx.hrmsLeaveBalance.create({
                  data: { workspaceId: req.workspaceId, employeeId: req.employeeId, leaveTypeId: compType.id, year },
                }));
              const updBal = await tx.hrmsLeaveBalance.update({
                where: { id: bal.id },
                data: { accrued: { increment: req.compOffDays }, version: { increment: 1 } },
              });
              await tx.hrmsLeaveLedger.create({
                data: {
                  workspaceId: req.workspaceId,
                  employeeId: req.employeeId,
                  leaveTypeId: compType.id,
                  year,
                  entryType: 'COMP_OFF_CREDIT',
                  deltaDays: req.compOffDays,
                  balanceAfter: calculateAvailableBalance(updBal),
                  referenceType: 'WORKFORCE_REQUEST',
                  referenceId: req.id,
                  idempotencyKey: `compoff:${req.id}`,
                  actorId,
                  note: `Compensatory off credited from approved overtime (${req.requestedMinutes || 0} mins)`,
                },
              });
            }
          }
        }

        if (req.requestType === 'WORK_FROM_HOME' && req.targetDate) {
          const end = req.endDate || req.targetDate;
          const keys = eachDateKey(req.targetDate.toISOString().slice(0, 10), end.toISOString().slice(0, 10), 60);
          for (const dk of keys) {
            const dt = dateKeyToUtcDate(dk);
            const mode = req.workMode || 'REMOTE';
            await tx.hrmsShiftRosterEntry.upsert({
              where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: dt } },
              create: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: dt, status: 'REMOTE', workMode: mode, notes: req.reason || 'Approved remote work', updatedById: actorId },
              update: { status: 'REMOTE', workMode: mode, updatedById: actorId },
            });
            await tx.attendanceRecord.upsert({
              where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: dt } },
              create: { workspaceId: req.workspaceId, employeeId: req.employeeId, userId: req.userId || null, date: dt, status: 'PRESENT', workMode: mode, source: 'REGULARIZATION', notes: req.reason || 'Approved remote work', approvedById: actorId, approvedAt: new Date() },
              update: { workMode: mode, approvedById: actorId, approvedAt: new Date() },
            });
          }
        }

        if (req.requestType === 'ATTENDANCE_REGULARIZATION' && req.targetDate) {
          const checkInAt = payload.requestedCheckInAt ? new Date(payload.requestedCheckInAt) : null;
          const checkOutAt = payload.requestedCheckOutAt ? new Date(payload.requestedCheckOutAt) : null;
          const workMinutes =
            payload.workMinutes !== undefined
              ? Number(payload.workMinutes)
              : checkInAt && checkOutAt
                ? Math.max(0, Math.round((checkOutAt.getTime() - checkInAt.getTime()) / 60_000))
                : 480;
          await tx.attendanceRecord.upsert({
            where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: req.targetDate } },
            create: {
              workspaceId: req.workspaceId,
              employeeId: req.employeeId,
              userId: req.userId || null,
              date: req.targetDate,
              status: payload.requestedStatus || 'PRESENT',
              checkInAt,
              checkOutAt,
              workMinutes,
              source: 'REGULARIZATION',
              notes: req.reason || 'Attendance regularized',
              approvedById: actorId,
              approvedAt: new Date(),
            },
            update: {
              status: payload.requestedStatus || 'PRESENT',
              ...(checkInAt ? { checkInAt } : {}),
              ...(checkOutAt ? { checkOutAt } : {}),
              workMinutes,
              lateMinutes: 0,
              earlyLeaveMinutes: 0,
              source: 'REGULARIZATION',
              approvedById: actorId,
              approvedAt: new Date(),
            },
          });
        }
      }

      await tx.hrmsWorkforceRequest.update({
        where: { id: req.id },
        data: {
          status: outcome,
          compOffGranted: outcome === 'APPROVED' && req.grantCompOff && req.compOffDays > 0 ? true : req.compOffGranted,
          reviewedById: actorId || req.reviewedById,
          reviewedAt: new Date(),
          reviewComment: comment ?? req.reviewComment,
        },
      });
    });

    if (req.userId) {
      await this.notifications
        ?.dispatch({
          eventKey: 'hrms.workforce_request.decided',
          workspaceId: req.workspaceId,
          actorId: actorId || req.userId,
          targetUserId: req.userId,
          recipientUserIds: [req.userId],
          resourceType: 'HRMS_WORKFORCE_REQUEST',
          resourceId: req.id,
          variables: {
            user_name: req.employee.fullName,
            request_type: req.requestType,
            decision_status: outcome,
            decision_reason: comment || '',
          },
        })
        .catch(() => null);
    }

    await this.audit.log({
      workspaceId: req.workspaceId,
      actorId,
      employeeId: req.employeeId,
      category: 'ORG',
      action: `WORKFORCE_${req.requestType}_${outcome}`,
      resourceType: 'hrms_workforce_request',
      resourceId: req.id,
      summary: `Workforce request ${req.requestType} marked ${outcome}`,
    });

    return this.prisma.hrmsWorkforceRequest.findUnique({ where: { id: req.id } });
  }

  // ======================== ATTENDANCE INTEGRATION & MANUAL/IMPORT FALLBACK ========================

  async getAttendanceOverview(
    actorId: string,
    workspaceId: string,
    query: { from?: string; to?: string; employeeId?: string },
  ) {
    const { state, scope } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_ATTENDANCE_SYNC, PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.ATTENDANCE_VIEW],
      { feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );
    const now = new Date();
    const fromDate = query.from ? dateKeyToUtcDate(query.from.slice(0, 10)) : dateKeyToUtcDate(new Date(now.getTime() - 14 * 86_400_000).toISOString().slice(0, 10));
    const toDate = query.to ? dateKeyToUtcDate(query.to.slice(0, 10)) : dateKeyToUtcDate(now.toISOString().slice(0, 10));
    const visibleEmpIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (query.employeeId && visibleEmpIds !== null && !visibleEmpIds.includes(query.employeeId)) {
      throw new ForbiddenException('You cannot inspect attendance outside your scope.');
    }

    const records = await this.prisma.attendanceRecord.findMany({
      where: {
        workspaceId,
        date: { gte: fromDate, lte: toDate },
        ...(query.employeeId ? { employeeId: query.employeeId } : visibleEmpIds !== null ? { employeeId: { in: visibleEmpIds } } : {}),
      },
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true, department: { select: { name: true } } } },
        shift: { select: { id: true, code: true, name: true, shiftType: true } },
      },
      orderBy: [{ date: 'desc' }, { employee: { fullName: 'asc' } }],
      take: 300,
    });

    return {
      attendanceModuleSubscribed: state.features.attendanceModuleSubscribed,
      manualEntryAllowed: !state.features.attendanceModuleSubscribed,
      from: fromDate.toISOString().slice(0, 10),
      to: toDate.toISOString().slice(0, 10),
      records,
    };
  }

  /** Reconciles AttendanceRecords against active Shifts, Holidays, Weekly Offs and Approved Leaves without recreating GPS/biometric tracking. */
  async reconcileAttendance(actorId: string, workspaceId: string, query: { from?: string; to?: string }) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_ATTENDANCE_SYNC, PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_attendance_sync' },
    );
    const now = new Date();
    const fromKey = query.from?.slice(0, 10) || new Date(now.getTime() - 7 * 86_400_000).toISOString().slice(0, 10);
    const toKey = query.to?.slice(0, 10) || now.toISOString().slice(0, 10);
    const fromDate = dateKeyToUtcDate(fromKey);
    const toDate = dateKeyToUtcDate(toKey);
    const dateKeys = eachDateKey(fromKey, toKey, 31);

    const [ws, employees, shifts, holidays, leaves, existingRecords] = await Promise.all([
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } }),
      this.prisma.employee.findMany({ where: { workspaceId, deletedAt: null, archivedAt: null, status: { in: ['ACTIVE', 'PROBATION', 'CONTRACTUAL', 'INTERNSHIP'] } }, include: { branch: true } }),
      this.prisma.hrmsShiftDefinition.findMany({ where: { workspaceId, deletedAt: null, isActive: true } }),
      this.prisma.hrmsHoliday.findMany({ where: { workspaceId, date: { gte: fromDate, lte: toDate } }, include: { calendar: true } }),
      this.prisma.leaveRequest.findMany({ where: { workspaceId, status: 'APPROVED', startDate: { lte: toDate }, endDate: { gte: fromDate } } }),
      this.prisma.attendanceRecord.findMany({ where: { workspaceId, date: { gte: fromDate, lte: toDate } } }),
    ]);

    const defaultShift = shifts.find((s) => s.isDefault) || shifts[0] || null;
    const recMap = new Map(existingRecords.map((r) => [`${r.employeeId}:${r.date.toISOString().slice(0, 10)}`, r]));
    let syncedCount = 0;

    for (const emp of employees) {
      const tz = resolveTimeZone(emp.branch?.timezone || ws?.timezone);
      for (const dk of dateKeys) {
        const dt = dateKeyToUtcDate(dk);
        const rec = recMap.get(`${emp.id}:${dk}`);
        const leave = leaves.find(
          (l) => l.employeeId === emp.id && l.startDate.toISOString().slice(0, 10) <= dk && l.endDate.toISOString().slice(0, 10) >= dk,
        );
        const holiday = holidays.find(
          (h) =>
            h.date.toISOString().slice(0, 10) === dk &&
            (h.calendar.scopeType === 'WORKSPACE' || (h.calendar.scopeType === 'BRANCH' && h.calendar.branchId === emp.branchId)),
        );

        if (leave) {
          await this.prisma.attendanceRecord.upsert({
            where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dt } },
            create: { workspaceId, employeeId: emp.id, userId: emp.userId || null, date: dt, status: leave.durationMode === 'HALF_DAY' ? 'HALF_DAY' : 'ON_LEAVE', source: 'LEAVE_SYNC', reconciledLeaveId: leave.id },
            update: { status: leave.durationMode === 'HALF_DAY' ? 'HALF_DAY' : 'ON_LEAVE', source: 'LEAVE_SYNC', reconciledLeaveId: leave.id },
          });
          syncedCount += 1;
          continue;
        }
        if (holiday && !rec?.checkInAt) {
          await this.prisma.attendanceRecord.upsert({
            where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dt } },
            create: { workspaceId, employeeId: emp.id, userId: emp.userId || null, date: dt, status: 'HOLIDAY', source: 'HOLIDAY_SYNC', notes: holiday.name },
            update: { status: 'HOLIDAY', source: 'HOLIDAY_SYNC', notes: holiday.name },
          });
          syncedCount += 1;
          continue;
        }
        if (rec?.checkInAt && defaultShift) {
          const evalRes = evaluateShiftTiming(
            {
              shiftType: defaultShift.shiftType,
              startTime: defaultShift.startTime,
              endTime: defaultShift.endTime,
              flexibleWindowStart: defaultShift.flexibleWindowStart,
              flexibleWindowEnd: defaultShift.flexibleWindowEnd,
              splitSegments: Array.isArray(defaultShift.splitSegments) ? (defaultShift.splitSegments as any[]) : null,
              isOvernight: defaultShift.isOvernight,
              breakMinutes: defaultShift.breakMinutes,
              graceMinutes: defaultShift.graceMinutes,
              minWorkMinutes: defaultShift.minWorkMinutes,
              overtimeThresholdMinutes: defaultShift.overtimeThresholdMinutes,
              timeZone: defaultShift.timezone || tz,
            },
            dk,
            rec.checkInAt,
            rec.checkOutAt,
          );
          await this.prisma.attendanceRecord.update({
            where: { id: rec.id },
            data: {
              shiftId: rec.shiftId || defaultShift.id,
              status: evalRes.status,
              workMinutes: evalRes.workMinutes || rec.workMinutes,
              lateMinutes: evalRes.lateMinutes,
              earlyLeaveMinutes: evalRes.earlyLeaveMinutes,
              overtimeMinutes: evalRes.overtimeMinutes,
            },
          });
          syncedCount += 1;
        }
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'ORG',
      action: 'ATTENDANCE_RECONCILED',
      resourceType: 'attendance_record',
      summary: `Reconciled ${syncedCount} attendance records (${fromKey}..${toKey})`,
    });
    return { from: fromKey, to: toKey, syncedCount };
  }

  /** Authorized manual/import attendance input when Attendance module is NOT subscribed. */
  async importManualAttendance(actorId: string, workspaceId: string, dto: BulkImportHrmsAttendanceDto) {
    const { state } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_ATTENDANCE_SYNC, PermissionKey.ATTENDANCE_EDIT, PermissionKey.HRMS_SHIFTS_MANAGE],
      { write: true, feature: 'hrms_attendance_sync' },
    );
    if (state.features.attendanceModuleSubscribed) {
      throw new BadRequestException({
        code: 'ATTENDANCE_MODULE_ACTIVE',
        message: 'Attendance module is subscribed on this workspace — use the Attendance tracker/approvals module instead of standalone HRMS manual import.',
      });
    }

    let imported = 0;
    for (const row of dto.rows.slice(0, 500)) {
      const emp = await this.prisma.employee.findFirst({ where: { id: row.employeeId, workspaceId, deletedAt: null } });
      if (!emp) continue;
      const dt = dateKeyToUtcDate(row.date.slice(0, 10));
      await this.prisma.attendanceRecord.upsert({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dt } },
        create: {
          workspaceId,
          employeeId: emp.id,
          userId: emp.userId || null,
          date: dt,
          status: row.status.toUpperCase(),
          checkInAt: row.checkInAt ? new Date(row.checkInAt) : null,
          checkOutAt: row.checkOutAt ? new Date(row.checkOutAt) : null,
          workMinutes: row.workMinutes ?? 0,
          workMode: (row.workMode || 'ON_SITE').toUpperCase(),
          shiftId: row.shiftId || null,
          source: 'IMPORT',
          notes: row.notes || 'Manual HRMS import',
          approvedById: actorId,
          approvedAt: new Date(),
        },
        update: {
          status: row.status.toUpperCase(),
          checkInAt: row.checkInAt ? new Date(row.checkInAt) : undefined,
          checkOutAt: row.checkOutAt ? new Date(row.checkOutAt) : undefined,
          ...(row.workMinutes !== undefined ? { workMinutes: row.workMinutes } : {}),
          ...(row.workMode ? { workMode: row.workMode.toUpperCase() } : {}),
          ...(row.shiftId !== undefined ? { shiftId: row.shiftId } : {}),
          source: 'IMPORT',
          notes: row.notes || 'Manual HRMS import',
          approvedById: actorId,
          approvedAt: new Date(),
        },
      });
      imported += 1;
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'BULK',
      action: 'ATTENDANCE_MANUAL_IMPORTED',
      resourceType: 'attendance_record',
      summary: `Imported ${imported} manual attendance entries into HRMS`,
    });
    return { imported };
  }

  /** Task integration helper: returns OOO leave windows & holidays for employees so Tasks/Scheduling can avoid assignment conflicts. */
  async getTaskSchedulingAvailability(
    actorId: string,
    workspaceId: string,
    query: { from?: string; to?: string; userIds?: string[] },
  ) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_VIEW, PermissionKey.HRMS_LEAVE_VIEW, PermissionKey.TASK_READ],
      { feature: 'hrms_leave', allowSelfServiceWhenRestricted: true },
    );
    const now = new Date();
    const fromDate = query.from ? dateKeyToUtcDate(query.from.slice(0, 10)) : dateKeyToUtcDate(now.toISOString().slice(0, 10));
    const toDate = query.to ? dateKeyToUtcDate(query.to.slice(0, 10)) : new Date(fromDate.getTime() + 14 * 86_400_000);

    const leaves = await this.prisma.leaveRequest.findMany({
      where: {
        workspaceId,
        status: 'APPROVED',
        startDate: { lte: toDate },
        endDate: { gte: fromDate },
        ...(query.userIds?.length ? { userId: { in: query.userIds } } : {}),
      },
      include: { employee: { select: { id: true, userId: true, fullName: true } } },
    });

    return leaves.map((l) => ({
      leaveId: l.id,
      employeeId: l.employeeId,
      userId: l.userId,
      fullName: l.employee?.fullName || 'Employee',
      leaveType: l.leaveType,
      durationMode: l.durationMode,
      startDate: l.startDate.toISOString().slice(0, 10),
      endDate: l.endDate.toISOString().slice(0, 10),
    }));
  }
}
