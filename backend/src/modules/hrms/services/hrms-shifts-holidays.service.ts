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
import { dec, decToNum, roundDec } from '../../../common/utils/decimal.util';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { TenantSecurityService } from '../../rbac/services/tenant-security.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { OutboxService } from '../../events/services/outbox.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { assertNotRequestMaker, decideLinkedApproval } from '../../approvals/services/linked-approval.helper';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import { AttendanceReconciliationService } from '../../hr/services/attendance-reconciliation.service';
import { computeAttendanceStateHash } from '../../hr/domain/attendance-operations.domain';
import { resolveAssignedShiftAssignment, resolveAttendancePolicy, ResolvedShiftConfig } from '../../hr/domain/attendance-calculator';
import {
  DEFAULT_SCHEDULING_CONFIG,
  evaluateScheduleConflicts,
  expandRotationPattern,
  normalizeSchedulingConfig,
  validateShiftDefinitionConfig,
} from '../domain/scheduling-engine.domain';
import {
  buildConditionalApprovalDefinition,
  calculateAvailableBalance,
  dateKeyToUtcDate,
  eachDateKey,
  evaluateShiftTiming,
  formatDateKeyInTz,
  getIsoWeekdayForKey,
  matchLeavePolicy,
  parseHhMmMinutes,
  resolveTimeZone,
} from '../domain/workforce-calculator';
import { DuplicateShiftDto, UpdateShiftStatusDto } from '../dto/hrms-scheduling.dto';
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
    @Optional() private readonly attendanceReconciliation?: AttendanceReconciliationService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly tenantSecurity?: TenantSecurityService,
  ) {}

  async safeReconcileDates(workspaceId: string, fromKey: string, toKey: string, employeeIds?: string[]) {
    if (!this.attendanceReconciliation) return;
    try {
      const state = await this.access.getSubscriptionState(workspaceId);
      if (!state.features.attendanceModuleSubscribed) return;
      await this.attendanceReconciliation.reconcileWorkspaceRange(workspaceId, fromKey, toKey, { employeeIds });
    } catch {
      // Never block shift/holiday save if optional reconciliation hits an edge condition
    }
  }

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
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'hrmsBranch', ids: [dto.branchId], field: 'branchId' },
        { model: 'department', ids: [dto.departmentId], field: 'departmentId' },
        { model: 'hrmsEmployeeCategory', ids: [dto.categoryId], field: 'categoryId' },
      ]);
    }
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
      ? this.tenantSecurity
        ? await this.tenantSecurity.atomicUpdateInWorkspace<any>(
            'hrmsHolidayCalendar',
            calendarId,
            workspaceId,
            data as unknown as Record<string, unknown>,
            { resourceLabel: 'Holiday calendar', code: 'HOLIDAY_CALENDAR_NOT_FOUND', extraWhere: { deletedAt: null } },
          )
        : await (async () => {
            const exCal = await this.prisma.hrmsHolidayCalendar.findFirst({ where: { id: calendarId, workspaceId, deletedAt: null } });
            if (!exCal) throw new NotFoundException('Holiday calendar not found.');
            return this.prisma.hrmsHolidayCalendar.update({ where: { id: exCal.id }, data });
          })()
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
    const dk = date.toISOString().slice(0, 10);
    await this.safeReconcileDates(workspaceId, dk, dk);
    return holiday;
  }

  async deleteHoliday(actorId: string, workspaceId: string, holidayId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.HRMS_LEAVE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    const existing = await this.prisma.hrmsHoliday.findFirst({ where: { id: holidayId, workspaceId } });
    await this.prisma.hrmsHoliday.deleteMany({ where: { id: holidayId, workspaceId } });
    if (existing) {
      const dk = existing.date.toISOString().slice(0, 10);
      await this.safeReconcileDates(workspaceId, dk, dk);
    }
    return { deleted: true };
  }

  // ======================== SHIFTS & WEEKLY ROSTER ========================

  shiftRowToResolvedConfig(row: any, wsTz = 'UTC'): ResolvedShiftConfig {
    const sM = parseHhMmMinutes(row.startTime || '09:00');
    const eM = parseHhMmMinutes(row.endTime || '18:00');
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      shiftType: row.shiftType,
      startTime: row.startTime,
      endTime: row.endTime,
      flexibleWindowStart: row.flexibleWindowStart ?? null,
      flexibleWindowEnd: row.flexibleWindowEnd ?? null,
      splitSegments: Array.isArray(row.splitSegments) ? row.splitSegments : null,
      isOvernight: Boolean(row.isOvernight) || eM < sM || (row.shiftType || '').toUpperCase() === 'OVERNIGHT',
      breakMinutes: row.breakMinutes ?? 60,
      paidBreakMinutes: row.paidBreakMinutes ?? 0,
      graceMinutes: row.graceMinutes ?? 15,
      earlyDepartureGraceMinutes: row.earlyDepartureGraceMinutes ?? 0,
      minWorkMinutes: row.minWorkMinutes ?? 480,
      halfDayMinutes: row.halfDayMinutes ?? null,
      maxDailyWorkMinutes: row.maxDailyWorkMinutes ?? null,
      overtimeThresholdMinutes: row.overtimeThresholdMinutes ?? 480,
      flexCoreStart: row.flexCoreStart ?? null,
      flexCoreEnd: row.flexCoreEnd ?? null,
      requiredMethods: row.requiredMethods && typeof row.requiredMethods === 'object' ? row.requiredMethods : null,
      weeklyOffDays: Array.isArray(row.weeklyOffDays) ? row.weeklyOffDays : [6, 7],
      workingDays: Array.isArray(row.workingDays) ? row.workingDays : null,
      timezone: row.timezone || wsTz,
      shiftAllowanceAmount: Number(row.shiftAllowanceAmount || 0),
      shiftAllowanceMode: row.shiftAllowanceMode || 'NONE',
      shiftVersion: row.currentVersion ?? 1,
    };
  }

  private async getWorkspaceTz(workspaceId: string): Promise<string> {
    const ws = await this.prisma.workspace
      .findUnique({ where: { id: workspaceId }, select: { timezone: true } })
      .catch(() => null);
    return resolveTimeZone(ws?.timezone);
  }

  async getWorkspaceSchedulingContext(workspaceId: string) {
    const [hrmsWs, ws] = await Promise.all([
      (this.prisma as any).hrmsWorkspaceSettings?.findUnique({
        where: { workspaceId },
        select: { schedulingConfig: true },
      }).catch(() => null),
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } }),
    ]);
    return {
      config: normalizeSchedulingConfig(hrmsWs?.schedulingConfig),
      timezone: resolveTimeZone(ws?.timezone),
    };
  }

  async listShifts(
    actorId: string,
    workspaceId: string,
    query?: { status?: string; search?: string; shiftType?: string; branchId?: string; departmentId?: string },
  ) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.ATTENDANCE_VIEW],
      { feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );
    const rows = await this.prisma.hrmsShiftDefinition.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        ...(query?.status && query.status !== 'ALL' ? { status: query.status.toUpperCase() } : {}),
        ...(query?.shiftType && query.shiftType !== 'ALL' ? { shiftType: query.shiftType.toUpperCase() } : {}),
      },
      include: {
        _count: { select: { assignments: { where: { isActive: true } }, versions: true } },
      },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });
    const search = query?.search?.trim().toLowerCase() || '';
    return rows.filter((r: any) => {
      if (search && !r.name.toLowerCase().includes(search) && !r.code.toLowerCase().includes(search)) return false;
      if (query?.branchId && Array.isArray(r.applicableBranchIds) && r.applicableBranchIds.length > 0 && !r.applicableBranchIds.includes(query.branchId)) {
        return false;
      }
      if (query?.departmentId && Array.isArray(r.applicableDepartmentIds) && r.applicableDepartmentIds.length > 0 && !r.applicableDepartmentIds.includes(query.departmentId)) {
        return false;
      }
      return true;
    });
  }

  async upsertShift(actorId: string, workspaceId: string, dto: UpsertShiftDefinitionDto, shiftId?: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    const shiftType = (dto.shiftType || 'FIXED').toUpperCase();
    const startTime = dto.startTime || '09:00';
    const endTime = dto.endTime || '18:00';
    const validation = validateShiftDefinitionConfig({
      shiftType,
      startTime,
      endTime,
      isOvernight: dto.isOvernight,
      flexibleWindowStart: dto.flexibleWindowStart,
      flexibleWindowEnd: dto.flexibleWindowEnd,
      flexCoreStart: dto.flexCoreStart,
      flexCoreEnd: dto.flexCoreEnd,
      splitSegments: dto.splitSegments,
      minWorkMinutes: dto.minWorkMinutes ?? (shiftType === 'PART_TIME' ? 240 : 480),
      halfDayMinutes: dto.halfDayMinutes ?? null,
      maxDailyWorkMinutes: dto.maxDailyWorkMinutes ?? null,
    });
    if (!validation.valid) {
      throw new BadRequestException({
        code: 'INVALID_SHIFT_CONFIGURATION',
        message: validation.errors.join(' '),
        errors: validation.errors,
      });
    }

    const existing = shiftId
      ? await this.prisma.hrmsShiftDefinition.findFirst({ where: { id: shiftId, workspaceId, deletedAt: null } })
      : null;
    if (shiftId && !existing) throw new NotFoundException('Shift definition not found.');
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'hrmsBranch', ids: dto.applicableBranchIds || [], field: 'applicableBranchIds' },
        { model: 'department', ids: dto.applicableDepartmentIds || [], field: 'applicableDepartmentIds' },
        { model: 'hrmsWorkforcePolicy', ids: dto.compatiblePolicyIds || [], field: 'compatiblePolicyIds' },
      ]);
    } else {
      const branchIds = Array.from(new Set((dto.applicableBranchIds || []).filter(Boolean)));
      if (branchIds.length > 0) {
        const count = await this.prisma.hrmsBranch.count({ where: { workspaceId, id: { in: branchIds } } });
        if (count !== branchIds.length) throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid applicableBranchIds for this workspace.' });
      }
      const deptIds = Array.from(new Set((dto.applicableDepartmentIds || []).filter(Boolean)));
      if (deptIds.length > 0) {
        const count = await this.prisma.department.count({ where: { workspaceId, id: { in: deptIds } } });
        if (count !== deptIds.length) throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid applicableDepartmentIds for this workspace.' });
      }
      const policyIds = Array.from(new Set((dto.compatiblePolicyIds || []).filter(Boolean)));
      if (policyIds.length > 0) {
        const count = await this.prisma.hrmsWorkforcePolicy.count({ where: { workspaceId, id: { in: policyIds } } });
        if (count !== policyIds.length) throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid compatiblePolicyIds for this workspace.' });
      }
    }
    if (!shiftId && this.entitlements) {
      if (typeof (this.entitlements as any).forWorkspace === 'function') {
        const ent = await (this.entitlements as any).forWorkspace(workspaceId).catch(() => null);
        if (ent && !ent.isPersonal && ent.denied?.['attendance_shifts'] && ent.modules?.has('attendance')) {
          throw new ForbiddenException({
            code: 'FEATURE_NOT_AVAILABLE',
            feature: 'attendance_shifts',
            message: 'Shift creation is currently disabled by platform governance or workspace overrides.',
          });
        }
      }
      if (typeof (this.entitlements as any).assertCapacity === 'function') {
        await (this.entitlements as any).assertCapacity(workspaceId, 'attendance_shifts_max', 1);
      }
    }

    const nextVersion = existing ? (existing.currentVersion || 1) + 1 : 1;
    const status = (dto.status || existing?.status || 'ACTIVE').toUpperCase();
    const isActive = dto.isActive !== undefined ? dto.isActive : status !== 'ARCHIVED';
    const defaultMinWork =
      dto.minWorkMinutes ??
      (shiftType === 'SPLIT' && validation.totalSegmentMinutes > 0
        ? validation.totalSegmentMinutes
        : shiftType === 'PART_TIME'
          ? 240
          : 480);

    const data: Prisma.HrmsShiftDefinitionUncheckedCreateInput = {
      workspaceId,
      name: dto.name.trim(),
      code: dto.code.trim().toUpperCase(),
      description: dto.description !== undefined ? dto.description?.trim() || null : existing?.description ?? null,
      status,
      currentVersion: nextVersion,
      shiftType,
      startTime,
      endTime,
      flexibleWindowStart: dto.flexibleWindowStart ?? null,
      flexibleWindowEnd: dto.flexibleWindowEnd ?? null,
      flexCoreStart: dto.flexCoreStart ?? null,
      flexCoreEnd: dto.flexCoreEnd ?? null,
      splitSegments: dto.splitSegments?.length
        ? (dto.splitSegments.map((s) => ({ ...s })) as unknown as Prisma.InputJsonValue)
        : Prisma.DbNull,
      isOvernight: dto.isOvernight ?? validation.inferredOvernight,
      breakMinutes: dto.breakMinutes ?? (shiftType === 'PART_TIME' ? 15 : 60),
      paidBreakMinutes: dto.paidBreakMinutes ?? 0,
      graceMinutes: dto.graceMinutes ?? 15,
      earlyDepartureGraceMinutes: dto.earlyDepartureGraceMinutes ?? 0,
      minWorkMinutes: defaultMinWork,
      halfDayMinutes: dto.halfDayMinutes !== undefined ? dto.halfDayMinutes : null,
      maxDailyWorkMinutes: dto.maxDailyWorkMinutes !== undefined ? dto.maxDailyWorkMinutes : null,
      minRestMinutesAfter: dto.minRestMinutesAfter !== undefined ? dto.minRestMinutesAfter : null,
      overtimeThresholdMinutes: dto.overtimeThresholdMinutes ?? defaultMinWork,
      requiredMethods: dto.requiredMethods ? (dto.requiredMethods as Prisma.InputJsonValue) : Prisma.DbNull,
      weeklyOffDays: (dto.weeklyOffDays?.length ? dto.weeklyOffDays : [6, 7]) as Prisma.InputJsonValue,
      workingDays: dto.workingDays?.length ? (dto.workingDays as Prisma.InputJsonValue) : Prisma.DbNull,
      applicableBranchIds: dto.applicableBranchIds?.length ? (dto.applicableBranchIds as Prisma.InputJsonValue) : Prisma.DbNull,
      applicableDepartmentIds: dto.applicableDepartmentIds?.length ? (dto.applicableDepartmentIds as Prisma.InputJsonValue) : Prisma.DbNull,
      compatiblePolicyIds: dto.compatiblePolicyIds?.length ? (dto.compatiblePolicyIds as Prisma.InputJsonValue) : Prisma.DbNull,
      minStaffingCount: dto.minStaffingCount ?? 0,
      targetStaffingCount: dto.targetStaffingCount ?? 0,
      effectiveFrom: dto.effectiveFrom ? dateKeyToUtcDate(dto.effectiveFrom.slice(0, 10)) : null,
      effectiveTo: dto.effectiveTo ? dateKeyToUtcDate(dto.effectiveTo.slice(0, 10)) : null,
      timezone: resolveTimeZone(dto.timezone),
      color: dto.color || '#2563eb',
      isDefault: dto.isDefault ?? false,
      isActive,
      shiftAllowanceAmount: dto.shiftAllowanceAmount ?? 0,
      shiftAllowanceMode: (dto.shiftAllowanceMode || 'NONE').toUpperCase(),
      updatedById: actorId,
    };

    const row = await this.prisma.$transaction(async (tx) => {
      if (data.isDefault) {
        await tx.hrmsShiftDefinition.updateMany({
          where: { workspaceId, id: shiftId ? { not: shiftId } : undefined },
          data: { isDefault: false },
        });
      }
      let saved: any;
      if (shiftId) {
        const res = await tx.hrmsShiftDefinition.updateMany({
          where: { id: shiftId, workspaceId, deletedAt: null },
          data: data as Prisma.HrmsShiftDefinitionUncheckedUpdateManyInput,
        });
        if (res.count === 0) throw new NotFoundException('Shift definition not found.');
        saved = await tx.hrmsShiftDefinition.findFirstOrThrow({ where: { id: shiftId, workspaceId, deletedAt: null } });
      } else {
        saved = await tx.hrmsShiftDefinition.create({ data });
      }

      await (tx as any).hrmsShiftDefinitionVersion.create({
        data: {
          workspaceId,
          shiftId: saved.id,
          version: nextVersion,
          snapshot: {
            ...saved,
            shiftAllowanceAmount: Number(saved.shiftAllowanceAmount || 0),
          } as unknown as Prisma.InputJsonValue,
          changeReason: dto.changeReason?.trim() || (shiftId ? 'Updated shift configuration' : 'Initial shift version'),
          createdById: actorId,
        },
      });
      return saved;
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'ORG',
      action: shiftId ? 'SHIFT_UPDATED' : 'SHIFT_CREATED',
      resourceType: 'hrms_shift_definition',
      resourceId: row.id,
      summary: `${shiftId ? 'Updated' : 'Created'} ${row.shiftType} shift ${row.name} (${row.code}) v${nextVersion}`,
    });
    // Note: Historical dates remain pinned to their stored AttendanceRecord.shiftVersion; only reconcile today cleanly for new punches.
    if (shiftId) {
      const wsTz = await this.getWorkspaceTz(workspaceId);
      const todayKey = formatDateKeyInTz(new Date(), wsTz);
      await this.safeReconcileDates(workspaceId, todayKey, todayKey);
    }
    return row;
  }

  async duplicateShift(actorId: string, workspaceId: string, shiftId: string, dto: DuplicateShiftDto) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    const src = await this.prisma.hrmsShiftDefinition.findFirst({ where: { id: shiftId, workspaceId, deletedAt: null } });
    if (!src) throw new NotFoundException('Source shift not found.');
    const suffix = Math.floor(100 + Math.random() * 900);
    const newCode = (dto.code || `${src.code}_COPY_${suffix}`).trim().toUpperCase().slice(0, 40);
    const newName = (dto.name || `${src.name} (Copy)`).trim().slice(0, 120);
    return this.upsertShift(actorId, workspaceId, {
      name: newName,
      code: newCode,
      description: src.description,
      status: dto.saveAsDraft ? 'DRAFT' : 'ACTIVE',
      shiftType: src.shiftType,
      startTime: src.startTime,
      endTime: src.endTime,
      flexibleWindowStart: src.flexibleWindowStart,
      flexibleWindowEnd: src.flexibleWindowEnd,
      flexCoreStart: src.flexCoreStart,
      flexCoreEnd: src.flexCoreEnd,
      splitSegments: Array.isArray(src.splitSegments) ? (src.splitSegments as any) : undefined,
      isOvernight: src.isOvernight,
      breakMinutes: src.breakMinutes,
      paidBreakMinutes: src.paidBreakMinutes,
      graceMinutes: src.graceMinutes,
      earlyDepartureGraceMinutes: (src as any).earlyDepartureGraceMinutes ?? 0,
      minWorkMinutes: src.minWorkMinutes,
      halfDayMinutes: src.halfDayMinutes,
      maxDailyWorkMinutes: (src as any).maxDailyWorkMinutes ?? null,
      minRestMinutesAfter: (src as any).minRestMinutesAfter ?? null,
      overtimeThresholdMinutes: src.overtimeThresholdMinutes,
      requiredMethods: src.requiredMethods as any,
      weeklyOffDays: Array.isArray(src.weeklyOffDays) ? (src.weeklyOffDays as number[]) : [6, 7],
      workingDays: Array.isArray((src as any).workingDays) ? ((src as any).workingDays as number[]) : null,
      applicableBranchIds: Array.isArray((src as any).applicableBranchIds) ? ((src as any).applicableBranchIds as string[]) : null,
      applicableDepartmentIds: Array.isArray((src as any).applicableDepartmentIds) ? ((src as any).applicableDepartmentIds as string[]) : null,
      compatiblePolicyIds: Array.isArray((src as any).compatiblePolicyIds) ? ((src as any).compatiblePolicyIds as string[]) : null,
      minStaffingCount: (src as any).minStaffingCount ?? 0,
      targetStaffingCount: (src as any).targetStaffingCount ?? 0,
      timezone: src.timezone,
      color: src.color,
      isDefault: false,
      isActive: !dto.saveAsDraft,
      shiftAllowanceAmount: Number(src.shiftAllowanceAmount || 0),
      shiftAllowanceMode: src.shiftAllowanceMode,
      changeReason: `Duplicated from ${src.code} v${src.currentVersion}`,
    });
  }

  async updateShiftStatus(actorId: string, workspaceId: string, shiftId: string, dto: UpdateShiftStatusDto) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    const shift = await this.prisma.hrmsShiftDefinition.findFirst({ where: { id: shiftId, workspaceId, deletedAt: null } });
    if (!shift) throw new NotFoundException('Shift definition not found.');
    if (shift.isDefault && dto.status === 'ARCHIVED') {
      throw new ConflictException({ code: 'CANNOT_ARCHIVE_DEFAULT_SHIFT', message: 'Designate another default shift before archiving this one.' });
    }
    const updated = this.tenantSecurity
      ? await this.tenantSecurity.atomicUpdateInWorkspace<any>(
          'hrmsShiftDefinition',
          shift.id,
          workspaceId,
          { status: dto.status, isActive: dto.status === 'ACTIVE', updatedById: actorId },
          { resourceLabel: 'Shift definition', extraWhere: { deletedAt: null } },
        )
      : await (async () => {
          const res = await this.prisma.hrmsShiftDefinition.updateMany({
            where: { id: shift.id, workspaceId, deletedAt: null },
            data: { status: dto.status, isActive: dto.status === 'ACTIVE', updatedById: actorId },
          });
          if (res.count === 0) throw new NotFoundException('Shift definition not found.');
          return this.prisma.hrmsShiftDefinition.findFirstOrThrow({ where: { id: shift.id, workspaceId } });
        })();
    await this.audit.log({
      workspaceId,
      actorId,
      category: 'ORG',
      action: `SHIFT_STATUS_${dto.status}`,
      resourceType: 'hrms_shift_definition',
      resourceId: shift.id,
      summary: `Shift ${shift.code} transitioned to ${dto.status}${dto.changeReason ? `: ${dto.changeReason}` : ''}`,
    });
    return updated;
  }

  async listShiftVersions(actorId: string, workspaceId: string, shiftId: string, compareFrom?: number, compareTo?: number) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.ATTENDANCE_VIEW],
      { feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );
    const shift = await this.prisma.hrmsShiftDefinition.findFirst({ where: { id: shiftId, workspaceId } });
    if (!shift) throw new NotFoundException('Shift not found.');
    const versions = await (this.prisma as any).hrmsShiftDefinitionVersion.findMany({
      where: { workspaceId, shiftId },
      orderBy: { version: 'desc' },
    });
    let diff: Array<{ field: string; before: unknown; after: unknown }> | null = null;
    if (compareFrom && compareTo) {
      const a = versions.find((v: any) => v.version === compareFrom)?.snapshot as Record<string, any> | undefined;
      const b = versions.find((v: any) => v.version === compareTo)?.snapshot as Record<string, any> | undefined;
      if (a && b) {
        const compareKeys = [
          'name', 'shiftType', 'startTime', 'endTime', 'isOvernight', 'breakMinutes', 'paidBreakMinutes',
          'graceMinutes', 'earlyDepartureGraceMinutes', 'minWorkMinutes', 'halfDayMinutes', 'flexCoreStart', 'flexCoreEnd',
          'splitSegments', 'overtimeThresholdMinutes', 'weeklyOffDays', 'workingDays', 'shiftAllowanceAmount', 'shiftAllowanceMode',
          'requiredMethods', 'minStaffingCount', 'targetStaffingCount', 'status',
        ];
        diff = compareKeys
          .filter((k) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null))
          .map((k) => ({ field: k, before: a[k] ?? null, after: b[k] ?? null }));
      }
    }
    return { shift, versions, diff };
  }

  async assignShift(actorId: string, workspaceId: string, dto: CreateShiftAssignmentDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    const shift = await this.prisma.hrmsShiftDefinition.findFirst({ where: { id: dto.shiftId, workspaceId, deletedAt: null } });
    if (!shift) throw new NotFoundException('Shift definition not found.');

    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'employee', ids: [dto.employeeId], field: 'employeeId', requireNotDeleted: true },
        { model: 'hrmsTeam', ids: [dto.teamId], field: 'teamId' },
        { model: 'department', ids: [dto.departmentId], field: 'departmentId' },
        { model: 'hrmsBranch', ids: [dto.branchId], field: 'branchId' },
        { model: 'hrmsRotationPattern', ids: [dto.rotationPatternId], field: 'rotationPatternId' },
      ]);
    }
    if (dto.employeeId && !auth.isOwner && auth.scope !== PermissionScope.ALL) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (visible !== null && !visible.includes(dto.employeeId)) {
        throw new ForbiddenException({
          code: 'SHIFT_SCOPE_DENIED',
          message: 'You cannot assign shifts outside your authorized scope.',
        });
      }
    }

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
        rotationPatternId: dto.rotationPatternId || null,
        rotationOffsetDays: dto.rotationOffsetDays ?? 0,
        assignedById: actorId,
      },
      include: {
        shift: true,
        rotationPattern: true,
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

    const wsTz = await this.getWorkspaceTz(workspaceId);
    const now = new Date();
    const todayKey = formatDateKeyInTz(now, wsTz);
    const minFromKey = formatDateKeyInTz(new Date(now.getTime() - 14 * 86_400_000), wsTz);
    const effFromKey = dto.effectiveFrom.slice(0, 10);
    const fromKey = effFromKey > minFromKey ? effFromKey : minFromKey;
    const effToKey = dto.effectiveTo ? dto.effectiveTo.slice(0, 10) : todayKey;
    const toKey = effToKey < todayKey ? effToKey : todayKey;
    if (fromKey <= toKey) {
      await this.safeReconcileDates(
        workspaceId,
        fromKey,
        toKey,
        dto.employeeId ? [dto.employeeId] : undefined,
      );
    }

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
        rotationPattern: true,
        employee: { select: { id: true, fullName: true, employeeCode: true } },
        team: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
      },
      orderBy: { effectiveFrom: 'desc' },
    });
  }

  async checkSlotConflicts(
    workspaceId: string,
    employeeId: string,
    dateKey: string,
    shiftId: string | null,
    status: string,
    workMode: string,
  ) {
    const [{ config, timezone }, emp, candShiftRow] = await Promise.all([
      this.getWorkspaceSchedulingContext(workspaceId),
      this.prisma.employee.findFirst({
        where: { id: employeeId, workspaceId, deletedAt: null },
        select: {
          id: true,
          fullName: true,
          joiningDate: true,
          exitDate: true,
          branchId: true,
          departmentId: true,
          teamId: true,
          designationId: true,
          designation: true,
          categoryId: true,
          employmentType: true,
          workMode: true,
          workLocation: true,
        },
      }),
      shiftId
        ? this.prisma.hrmsShiftDefinition.findFirst({ where: { id: shiftId, workspaceId, deletedAt: null } })
        : Promise.resolve(null),
    ]);
    if (!emp) throw new NotFoundException('Employee not found.');
    const dateUtc = dateKeyToUtcDate(dateKey);
    const wStart = new Date(dateUtc.getTime() - 14 * 86_400_000);
    const wEnd = new Date(dateUtc.getTime() + 14 * 86_400_000);

    const [neighbors, leaves, holidays, availability, effectivePolicy] = await Promise.all([
      this.prisma.hrmsShiftRosterEntry.findMany({
        where: { workspaceId, employeeId, date: { gte: wStart, lte: wEnd } },
        include: { shift: true },
      }),
      this.prisma.leaveRequest.findMany({
        where: { workspaceId, employeeId, status: 'APPROVED', startDate: { lte: dateUtc }, endDate: { gte: dateUtc } },
        select: { startDate: true, endDate: true, leaveType: true, durationMode: true },
      }),
      this.prisma.hrmsHoliday.findMany({
        where: { workspaceId, date: dateUtc, isOptional: false },
        include: { calendar: true },
      }),
      (this.prisma as any).hrmsEmployeeAvailability?.findFirst({
        where: { workspaceId, employeeId },
      }).catch(() => null),
      this.attendanceReconciliation
        ? this.attendanceReconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, dateUtc).catch(() => null)
        : Promise.resolve(null),
    ]);

    const empHolidays = holidays
      .filter(
        (h) =>
          h.calendar?.scopeType === 'WORKSPACE' ||
          (h.calendar?.scopeType === 'BRANCH' && emp.branchId && h.calendar.branchId === emp.branchId) ||
          (h.calendar?.scopeType === 'DEPARTMENT' && emp.departmentId && h.calendar.departmentId === emp.departmentId),
      )
      .map((h) => ({ dateKey: h.date.toISOString().slice(0, 10), name: h.name }));

    return evaluateScheduleConflicts({
      employee: emp,
      dateKey,
      candidateShift: candShiftRow ? this.shiftRowToResolvedConfig(candShiftRow, timezone) : null,
      candidateStatus: status,
      candidateWorkMode: workMode,
      config,
      neighborEntries: neighbors.map((n) => ({
        dateKey: n.date.toISOString().slice(0, 10),
        status: n.status,
        shift: n.shift ? this.shiftRowToResolvedConfig(n.shift, timezone) : null,
      })),
      approvedLeaves: leaves.map((l) => ({
        startKey: l.startDate.toISOString().slice(0, 10),
        endKey: l.endDate.toISOString().slice(0, 10),
        leaveType: l.leaveType,
        durationMode: l.durationMode,
      })),
      holidays: empHolidays,
      effectivePolicy,
      compatiblePolicyIds: Array.isArray((candShiftRow as any)?.compatiblePolicyIds) ? ((candShiftRow as any).compatiblePolicyIds as string[]) : null,
      availability: availability
        ? {
            preferredShiftIds: Array.isArray(availability.preferredShiftIds) ? availability.preferredShiftIds : [],
            availableDays: Array.isArray(availability.availableDays) ? availability.availableDays : [],
            unavailableDays: Array.isArray(availability.unavailableDays) ? availability.unavailableDays : [],
            preferredOffDays: Array.isArray(availability.preferredOffDays) ? availability.preferredOffDays : [],
            overtimeOptIn: Boolean(availability.overtimeOptIn),
            temporaryBlocks: Array.isArray(availability.temporaryBlocks) ? availability.temporaryBlocks : [],
          }
        : null,
    });
  }

  async upsertRosterEntry(actorId: string, workspaceId: string, dto: UpsertRosterEntryDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'employee', ids: [dto.employeeId], field: 'employeeId', requireNotDeleted: true },
      ]);
    }
    if (!auth.isOwner && auth.scope !== PermissionScope.ALL) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (visible !== null && !visible.includes(dto.employeeId)) {
        throw new ForbiddenException({
          code: 'ROSTER_SCOPE_DENIED',
          message: 'You cannot modify roster entries outside your authorized scope.',
        });
      }
    }
    const dateKey = dto.date.slice(0, 10);
    const date = dateKeyToUtcDate(dateKey);

    const [existingAtt, lockedPeriod] = await Promise.all([
      this.prisma.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: dto.employeeId, date } },
        select: { id: true, payrollLockedAt: true, periodLockedAt: true },
      }),
      this.attendanceReconciliation ? this.attendanceReconciliation.isDatePeriodLocked(workspaceId, dateKey) : Promise.resolve(null),
    ]);
    if (existingAtt?.payrollLockedAt || (existingAtt as any)?.periodLockedAt || lockedPeriod) {
      throw new ConflictException({
        code: existingAtt?.payrollLockedAt ? 'PAYROLL_PERIOD_LOCKED' : 'ATTENDANCE_PERIOD_LOCKED',
        message: `Cannot modify roster entry for ${dateKey} because that attendance/payroll period is locked.`,
      });
    }

    const nextStatus = (dto.status || 'SCHEDULED').toUpperCase();
    const nextWorkMode = (dto.workMode || 'ON_SITE').toUpperCase();
    const conflicts = await this.checkSlotConflicts(workspaceId, dto.employeeId, dateKey, dto.shiftId ?? null, nextStatus, nextWorkMode);
    if (conflicts.blocking.length > 0) {
      const canOverride = conflicts.blocking.every((b) => b.overridable) && Boolean(dto.overrideConflictReason?.trim());
      if (!canOverride) {
        throw new ConflictException({
          code: 'SCHEDULE_CONFLICT',
          message: conflicts.blocking.map((c) => c.message).join(' '),
          conflicts: conflicts.blocking,
          warnings: conflicts.warnings,
        });
      }
    }

    const targetShift = dto.shiftId
      ? await this.prisma.hrmsShiftDefinition.findFirst({ where: { id: dto.shiftId, workspaceId, deletedAt: null } })
      : null;
    if (dto.shiftId && !targetShift) {
      throw new NotFoundException('Shift definition not found in this workspace.');
    }

    const isDraft = dto.publishState === 'DRAFT';
    const now = new Date();
    const entry = isDraft
      ? await (this.prisma.hrmsShiftRosterEntry as any).upsert({
          where: { workspaceId_employeeId_date: { workspaceId, employeeId: dto.employeeId, date } },
          create: {
            workspaceId,
            employeeId: dto.employeeId,
            shiftId: null,
            date,
            status: nextStatus,
            workMode: nextWorkMode,
            publishState: 'DRAFT',
            draftShiftId: dto.shiftId ?? null,
            draftStatus: nextStatus,
            draftWorkMode: nextWorkMode,
            draftNotes: dto.notes?.trim() || null,
            source: dto.source || 'MANUAL',
            isLockedOverride: dto.isLockedOverride ?? true,
            updatedById: actorId,
          },
          update: {
            publishState: 'DRAFT',
            draftShiftId: dto.shiftId !== undefined ? dto.shiftId : undefined,
            draftStatus: nextStatus,
            draftWorkMode: nextWorkMode,
            draftNotes: dto.notes !== undefined ? dto.notes?.trim() || null : undefined,
            source: dto.source || undefined,
            ...(dto.isLockedOverride !== undefined ? { isLockedOverride: dto.isLockedOverride } : {}),
            updatedById: actorId,
          },
          include: { shift: true, draftShift: true, employee: { select: { id: true, fullName: true, employeeCode: true } } },
        })
      : await (this.prisma.hrmsShiftRosterEntry as any).upsert({
          where: { workspaceId_employeeId_date: { workspaceId, employeeId: dto.employeeId, date } },
          create: {
            workspaceId,
            employeeId: dto.employeeId,
            shiftId: dto.shiftId || null,
            shiftVersion: targetShift?.currentVersion ?? null,
            date,
            status: nextStatus,
            workMode: nextWorkMode,
            notes: dto.notes?.trim() || null,
            publishState: 'PUBLISHED',
            draftShiftId: null,
            draftStatus: null,
            draftWorkMode: null,
            draftNotes: null,
            source: dto.source || 'MANUAL',
            isLockedOverride: dto.isLockedOverride ?? false,
            publishedAt: now,
            publishedById: actorId,
            updatedById: actorId,
          },
          update: {
            ...(dto.shiftId !== undefined ? { shiftId: dto.shiftId, shiftVersion: targetShift?.currentVersion ?? null } : {}),
            ...(dto.status ? { status: nextStatus } : {}),
            ...(dto.workMode ? { workMode: nextWorkMode } : {}),
            ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
            publishState: 'PUBLISHED',
            draftShiftId: null,
            draftStatus: null,
            draftWorkMode: null,
            draftNotes: null,
            ...(dto.isLockedOverride !== undefined ? { isLockedOverride: dto.isLockedOverride } : {}),
            publishedAt: now,
            publishedById: actorId,
            updatedById: actorId,
          },
          include: { shift: true, draftShift: true, employee: { select: { id: true, fullName: true, employeeCode: true } } },
        });

    if (conflicts.blocking.length > 0 && dto.overrideConflictReason) {
      await this.audit.log({
        workspaceId,
        actorId,
        employeeId: dto.employeeId,
        category: 'ORG',
        action: 'SCHEDULE_CONFLICT_OVERRIDDEN',
        resourceType: 'hrms_shift_roster_entry',
        resourceId: entry.id,
        summary: `Overrode scheduling conflict on ${dateKey}: ${dto.overrideConflictReason}`,
      });
    }

    if (!isDraft) {
      await this.safeReconcileDates(workspaceId, dateKey, dateKey, [dto.employeeId]);
    }
    return { ...entry, conflicts };
  }

  async getWeeklyRoster(
    actorId: string,
    workspaceId: string,
    query: {
      from?: string;
      to?: string;
      view?: string;
      groupBy?: string;
      departmentId?: string;
      branchId?: string;
      teamId?: string;
      shiftId?: string;
      search?: string;
      includeDrafts?: boolean | string;
      page?: number | string;
      limit?: number | string;
    },
  ) {
    const { scope, isOwner } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.ATTENDANCE_VIEW],
      { feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );

    const canManageRoster =
      isOwner ||
      (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_SHIFTS_MANAGE)) ||
      (await this.access.hasPermission(actorId, workspaceId, PermissionKey.ATTENDANCE_MANAGE));
    const showDrafts = canManageRoster && String(query.includeDrafts ?? 'true').toLowerCase() !== 'false';

    const view = ['daily', 'weekly', 'monthly'].includes((query.view || '').toLowerCase())
      ? (query.view || 'weekly').toLowerCase()
      : 'weekly';
    const groupBy = ['employee', 'team', 'department', 'branch', 'shift'].includes((query.groupBy || '').toLowerCase())
      ? (query.groupBy || 'employee').toLowerCase()
      : 'employee';

    const wsTz = await this.getWorkspaceTz(workspaceId);
    const now = new Date();
    const fromKey = query.from?.slice(0, 10) || formatDateKeyInTz(now, wsTz);
    const fromDate = dateKeyToUtcDate(fromKey);
    const defaultSpanDays = view === 'daily' ? 0 : view === 'monthly' ? 29 : 6;
    const toDate = query.to ? dateKeyToUtcDate(query.to.slice(0, 10)) : new Date(fromDate.getTime() + defaultSpanDays * 86_400_000);
    const toKey = toDate.toISOString().slice(0, 10);
    const dateKeys = eachDateKey(fromKey, toKey, 45);

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 100));
    const search = query.search?.trim() || '';

    const visibleEmpIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    const empWhere: Prisma.EmployeeWhereInput = {
      workspaceId,
      deletedAt: null,
      archivedAt: null,
      ...(visibleEmpIds !== null ? { id: { in: visibleEmpIds } } : {}),
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      ...(query.branchId ? { branchId: query.branchId } : {}),
      ...(query.teamId ? { teamId: query.teamId } : {}),
      ...(search
        ? {
            OR: [
              { fullName: { contains: search, mode: 'insensitive' } },
              { employeeCode: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [totalEmployees, employees] = await Promise.all([
      this.prisma.employee.count({ where: empWhere }),
      this.prisma.employee.findMany({
        where: empWhere,
        select: {
          id: true,
          fullName: true,
          employeeCode: true,
          departmentId: true,
          branchId: true,
          teamId: true,
          designationId: true,
          designation: true,
          employmentType: true,
          categoryId: true,
          joiningDate: true,
          exitDate: true,
          workLocation: true,
          workMode: true,
          department: { select: { id: true, name: true } },
          branch: { select: { id: true, name: true, timezone: true } },
          team: { select: { id: true, name: true } },
        },
        orderBy: { fullName: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    const empIds = employees.map((e) => e.id);
    const [rosterEntries, assignments, shifts, holidays, leaves, availabilities] = await Promise.all([
      empIds.length > 0
        ? (this.prisma.hrmsShiftRosterEntry as any).findMany({
            where: { workspaceId, employeeId: { in: empIds }, date: { gte: fromDate, lte: toDate } },
            include: { shift: true, draftShift: true },
          })
        : Promise.resolve([]),
      this.prisma.hrmsShiftAssignment.findMany({
        where: { workspaceId, isActive: true, effectiveFrom: { lte: toDate }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: fromDate } }] },
        include: { shift: true, rotationPattern: true },
        orderBy: [{ rotationOrder: 'asc' }, { effectiveFrom: 'desc' }],
      }),
      this.prisma.hrmsShiftDefinition.findMany({ where: { workspaceId, deletedAt: null, isActive: true }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] }),
      this.prisma.hrmsHoliday.findMany({
        where: { workspaceId, date: { gte: fromDate, lte: toDate } },
        include: { calendar: true },
      }),
      empIds.length > 0
        ? this.prisma.leaveRequest.findMany({
            where: { workspaceId, employeeId: { in: empIds }, status: 'APPROVED', startDate: { lte: toDate }, endDate: { gte: fromDate } },
            select: { id: true, employeeId: true, leaveType: true, durationMode: true, startDate: true, endDate: true },
          })
        : Promise.resolve([]),
      empIds.length > 0 && (this.prisma as any).hrmsEmployeeAvailability?.findMany
        ? (this.prisma as any).hrmsEmployeeAvailability
            .findMany({ where: { workspaceId, employeeId: { in: empIds } } })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const shiftById = new Map(shifts.map((s) => [s.id, s]));
    const defaultShift = shifts.find((s) => s.isDefault) || shifts[0] || null;
    const rosterByKey = new Map<string, any>(rosterEntries.map((r: any) => [`${r.employeeId}:${r.date.toISOString().slice(0, 10)}`, r]));
    const availByEmp = new Map<string, any>((availabilities || []).map((a: any) => [a.employeeId, a]));

    let draftCount = 0;
    let scheduledCells = 0;
    let offCells = 0;
    let leaveCells = 0;
    let holidayCells = 0;
    let unassignedCells = 0;

    const rawRows = employees.map((emp) => {
      const avail = availByEmp.get(emp.id);
      const joinKey = emp.joiningDate ? emp.joiningDate.toISOString().slice(0, 10) : null;
      const exitKey = emp.exitDate ? emp.exitDate.toISOString().slice(0, 10) : null;

      const days = dateKeys.map((dk) => {
        const explicit: any = rosterByKey.get(`${emp.id}:${dk}`) || null;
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

        const isDraftRow = explicit?.publishState === 'DRAFT';
        if (isDraftRow && showDrafts) draftCount += 1;

        // Strict draft isolation: employees & includeDrafts=false see only published baseline or live fallback.
        const hasPublishedExplicit = explicit && !(isDraftRow && !explicit.shiftId && explicit.status === 'DRAFT');
        const effectiveExplicitShift = showDrafts
          ? explicit?.draftShift || explicit?.shift || null
          : isDraftRow
            ? explicit?.shift || null
            : explicit?.shift || null;
        const effectiveExplicitStatus = showDrafts
          ? explicit?.draftStatus || explicit?.status || null
          : isDraftRow
            ? explicit?.shiftId
              ? explicit?.status
              : null
            : explicit?.status || null;
        const effectiveExplicitWorkMode = showDrafts
          ? explicit?.draftWorkMode || explicit?.workMode || null
          : isDraftRow
            ? explicit?.workMode || null
            : explicit?.workMode || null;
        const effectiveNotes = showDrafts
          ? explicit?.draftNotes ?? explicit?.notes ?? null
          : explicit?.notes ?? null;

        const dt = dateKeyToUtcDate(dk);
        const matchingAssignments = assignments.filter((a) => a.effectiveFrom <= dt && (!a.effectiveTo || a.effectiveTo >= dt));
        const wonAssignment: any =
          effectiveExplicitShift || (effectiveExplicitStatus && ['OFF', 'WEEKLY_OFF', 'HOLIDAY', 'LEAVE'].includes(effectiveExplicitStatus))
            ? null
            : resolveAssignedShiftAssignment(matchingAssignments as any[], emp, dt);

        // Apply active linked RotationPattern when no explicit published roster override exists
        let rotationShift: any = null;
        let rotationOff = false;
        let rotationWorkMode: string | null = null;
        if (!hasPublishedExplicit && !showDrafts && wonAssignment?.rotationPattern?.isActive) {
          const rotDays = expandRotationPattern({
            pattern: {
              id: wonAssignment.rotationPattern.id,
              name: wonAssignment.rotationPattern.name,
              code: wonAssignment.rotationPattern.code,
              patternType: wonAssignment.rotationPattern.patternType,
              cycleDays: wonAssignment.rotationPattern.cycleDays,
              effectiveFrom: wonAssignment.rotationPattern.effectiveFrom,
              effectiveTo: wonAssignment.rotationPattern.effectiveTo ?? null,
              defaultOffsetDays: wonAssignment.rotationPattern.defaultOffsetDays ?? 0,
              sequence: Array.isArray(wonAssignment.rotationPattern.sequence) ? wonAssignment.rotationPattern.sequence : [],
            },
            fromKey: dk,
            toKey: dk,
            employeeOffsetDays: wonAssignment.rotationOffsetDays || 0,
          });
          if (rotDays[0]) {
            rotationOff = rotDays[0].isOff;
            rotationShift = rotDays[0].shiftId ? shiftById.get(rotDays[0].shiftId) || null : null;
            rotationWorkMode = rotDays[0].workMode || null;
          }
        } else if (!explicit && wonAssignment?.rotationPattern?.isActive) {
          const rotDays = expandRotationPattern({
            pattern: {
              id: wonAssignment.rotationPattern.id,
              name: wonAssignment.rotationPattern.name,
              code: wonAssignment.rotationPattern.code,
              patternType: wonAssignment.rotationPattern.patternType,
              cycleDays: wonAssignment.rotationPattern.cycleDays,
              effectiveFrom: wonAssignment.rotationPattern.effectiveFrom,
              effectiveTo: wonAssignment.rotationPattern.effectiveTo ?? null,
              defaultOffsetDays: wonAssignment.rotationPattern.defaultOffsetDays ?? 0,
              sequence: Array.isArray(wonAssignment.rotationPattern.sequence) ? wonAssignment.rotationPattern.sequence : [],
            },
            fromKey: dk,
            toKey: dk,
            employeeOffsetDays: wonAssignment.rotationOffsetDays || 0,
          });
          if (rotDays[0]) {
            rotationOff = rotDays[0].isOff;
            rotationShift = rotDays[0].shiftId ? shiftById.get(rotDays[0].shiftId) || null : null;
            rotationWorkMode = rotDays[0].workMode || null;
          }
        }

        const activeShift: any =
          effectiveExplicitShift || (rotationOff ? null : rotationShift || wonAssignment?.shift || defaultShift);
        const workingDaysArr: number[] | null =
          Array.isArray(activeShift?.workingDays) && activeShift.workingDays.length > 0
            ? (activeShift.workingDays as number[])
            : null;
        const weeklyOffs: number[] = Array.isArray(activeShift?.weeklyOffDays) ? (activeShift.weeklyOffDays as number[]) : [6, 7];
        const isoDay = getIsoWeekdayForKey(dk);
        const isWeeklyOff = rotationOff || (workingDaysArr ? !workingDaysArr.includes(isoDay) : weeklyOffs.includes(isoDay));
        const outsideEmployment = Boolean((joinKey && dk < joinKey) || (exitKey && dk > exitKey));

        const status =
          outsideEmployment
            ? 'UNASSIGNED'
            : effectiveExplicitStatus ||
              (leave ? 'LEAVE' : holiday ? 'HOLIDAY' : isWeeklyOff ? 'OFF' : activeShift ? 'SCHEDULED' : 'UNASSIGNED');

        if (status === 'LEAVE') leaveCells += 1;
        else if (status === 'HOLIDAY') holidayCells += 1;
        else if (status === 'OFF' || status === 'WEEKLY_OFF') offCells += 1;
        else if (status === 'UNASSIGNED' || !activeShift) unassignedCells += 1;
        else scheduledCells += 1;

        const unavailableDay = Array.isArray(avail?.unavailableDays) && avail.unavailableDays.includes(isoDay);
        const preferredOffDay = Array.isArray(avail?.preferredOffDays) && avail.preferredOffDays.includes(isoDay);

        return {
          date: dk,
          entryId: showDrafts || !isDraftRow || explicit?.shiftId ? explicit?.id || null : null,
          status,
          workMode: effectiveExplicitWorkMode || rotationWorkMode || emp.workMode,
          shift: activeShift
            ? {
                id: activeShift.id,
                code: activeShift.code,
                name: activeShift.name,
                startTime: activeShift.startTime,
                endTime: activeShift.endTime,
                shiftType: activeShift.shiftType,
                color: activeShift.color,
                isOvernight: activeShift.isOvernight,
                splitSegments: activeShift.splitSegments ?? null,
                currentVersion: activeShift.currentVersion ?? 1,
              }
            : null,
          publishState: showDrafts && explicit ? explicit.publishState : explicit ? 'PUBLISHED' : 'INHERITED',
          hasDraftChanges: showDrafts ? Boolean(isDraftRow) : false,
          draftShift: showDrafts && explicit?.draftShift ? { id: explicit.draftShift.id, code: explicit.draftShift.code, name: explicit.draftShift.name, color: explicit.draftShift.color } : null,
          draftStatus: showDrafts && isDraftRow ? explicit?.draftStatus || null : null,
          source: explicit?.source || (wonAssignment?.rotationPattern ? 'ROTATION' : wonAssignment ? 'ASSIGNMENT' : 'DEFAULT'),
          isLockedOverride: Boolean(explicit?.isLockedOverride),
          notes: effectiveNotes,
          acknowledgedAt: explicit?.acknowledgedAt || null,
          leaveType: leave?.leaveType || null,
          leaveDurationMode: leave?.durationMode || null,
          holidayName: holiday?.name || null,
          availabilityHint: unavailableDay ? 'UNAVAILABLE' : preferredOffDay ? 'PREFERRED_OFF' : null,
        };
      });
      return { employee: emp, days };
    });

    const rows = query.shiftId
      ? rawRows.filter((r) => r.days.some((d) => d.shift?.id === query.shiftId))
      : rawRows;

    const groupsMap = new Map<string, { key: string; label: string; rows: typeof rows }>();
    for (const row of rows) {
      let gKey = row.employee.id;
      let gLabel = row.employee.fullName;
      if (groupBy === 'department') {
        gKey = row.employee.departmentId || 'UNASSIGNED_DEPT';
        gLabel = row.employee.department?.name || 'No Department';
      } else if (groupBy === 'branch') {
        gKey = row.employee.branchId || 'UNASSIGNED_BRANCH';
        gLabel = row.employee.branch?.name || 'No Branch';
      } else if (groupBy === 'team') {
        gKey = row.employee.teamId || 'UNASSIGNED_TEAM';
        gLabel = row.employee.team?.name || 'No Team';
      } else if (groupBy === 'shift') {
        const primaryShift = row.days.find((d) => d.shift && d.status !== 'OFF')?.shift;
        gKey = primaryShift?.id || 'UNASSIGNED_SHIFT';
        gLabel = primaryShift ? `${primaryShift.name} (${primaryShift.startTime}-${primaryShift.endTime})` : 'Unassigned Shift';
      }
      const bucket = groupsMap.get(gKey) || { key: gKey, label: gLabel, rows: [] };
      bucket.rows.push(row);
      groupsMap.set(gKey, bucket);
    }

    return {
      from: fromKey,
      to: toKey,
      view,
      groupBy,
      dateKeys,
      shifts,
      rows,
      groups: Array.from(groupsMap.values()).map((g) => ({ key: g.key, label: g.label, count: g.rows.length, rows: g.rows })),
      pagination: {
        page,
        limit,
        total: totalEmployees,
        totalPages: Math.max(1, Math.ceil(totalEmployees / limit)),
      },
      draftCount: showDrafts ? draftCount : 0,
      summary: {
        totalEmployees,
        scheduledCells,
        offCells,
        leaveCells,
        holidayCells,
        unassignedCells,
      },
    };
  }

  // ======================== WORKFORCE REQUESTS (SWAP / REPLACEMENT / OPEN CLAIM / OVERTIME / WFH / REGULARIZATION) ========================

  async createWorkforceRequest(
    actorId: string,
    workspaceId: string,
    dto: CreateWorkforceRequestDto,
    internalOpts?: { workplaceSelfService?: boolean },
  ) {
    const { scope, isOwner } = internalOpts?.workplaceSelfService
      ? await this.access
          .assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'requests', {
            write: true,
            requiredAnyPermissions: [PermissionKey.HRMS_WORKFORCE_REQUEST_APPLY, PermissionKey.ATTENDANCE_CREATE],
          })
          .then((res) => ({ scope: PermissionScope.OWN, isOwner: res.isOwner }))
      : await this.access.assertAnyAccess(
          actorId,
          workspaceId,
          [PermissionKey.HRMS_WORKFORCE_REQUEST_APPLY, PermissionKey.ATTENDANCE_CREATE],
          { write: true, feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
        );

    const targetDto = internalOpts?.workplaceSelfService ? { ...dto, employeeId: undefined } : dto;
    const emp = targetDto.employeeId
      ? await this.prisma.employee.findFirst({
          where: { id: targetDto.employeeId, workspaceId, deletedAt: null },
          include: { department: true },
        })
      : await this.prisma.employee.findFirst({
          where: { workspaceId, userId: actorId, deletedAt: null },
          include: { department: true },
        });
    if (!emp) throw new BadRequestException('Employee record required to submit a workforce request.');
    if (targetDto.employeeId && emp.userId !== actorId) {
      if (scope === PermissionScope.OWN) {
        throw new ForbiddenException('You can only submit requests for your own employee record.');
      }
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
      if (visible !== null && !visible.includes(emp.id)) {
        throw new ForbiddenException('You cannot submit workforce requests for an employee outside your authorized scope.');
      }
    }
    if (this.tenantSecurity) {
      const p = (dto.payload as any) || {};
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'employee', ids: [dto.targetEmployeeId], field: 'targetEmployeeId', requireNotDeleted: true },
        {
          model: 'hrmsShiftDefinition',
          ids: [dto.shiftId, p.requesterShiftId, p.targetShiftId, p.shiftId],
          field: 'shiftId',
          requireNotDeleted: true,
        },
      ]);
    }

    const requestType = dto.requestType.toUpperCase();
    const { config } = await this.getWorkspaceSchedulingContext(workspaceId);
    const canManageShifts = isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_SHIFTS_MANAGE));

    if (
      ['SHIFT_EXCHANGE', 'SHIFT_REPLACEMENT'].includes(requestType) &&
      !config.allowEmployeeShiftSwap &&
      !canManageShifts
    ) {
      throw new ForbiddenException({
        code: 'SHIFT_SWAP_DISABLED',
        message: 'Employee shift swap and replacement requests are disabled by workspace scheduling policy.',
      });
    }

    let resolvedTargetDate = dto.targetDate ? dateKeyToUtcDate(dto.targetDate.slice(0, 10)) : null;
    let resolvedShiftId = dto.shiftId || null;
    let resolvedWorkMode = dto.workMode || null;
    const openShiftId = dto.openShiftId || (dto.payload as any)?.openShiftId || null;
    let conflictSummary: Record<string, any> | null = null;

    if (requestType === 'OPEN_SHIFT_CLAIM') {
      if (!openShiftId) {
        throw new BadRequestException('openShiftId is required for OPEN_SHIFT_CLAIM requests.');
      }
      const openShift: any = await (this.prisma as any).hrmsOpenShift?.findFirst({
        where: { id: openShiftId, workspaceId },
        include: { shift: true },
      });
      if (!openShift) throw new NotFoundException('Open shift not found.');
      if (openShift.status !== 'OPEN' || openShift.slotsFilled >= openShift.slotsRequired) {
        throw new ConflictException({
          code: 'OPEN_SHIFT_FILLED',
          message: 'This open shift is no longer available to claim.',
        });
      }
      resolvedTargetDate = openShift.date;
      resolvedShiftId = openShift.shiftId;
      resolvedWorkMode = resolvedWorkMode || openShift.workMode;

      const dateKey = openShift.date.toISOString().slice(0, 10);
      const conflicts = await this.checkSlotConflicts(workspaceId, emp.id, dateKey, openShift.shiftId, 'SCHEDULED', resolvedWorkMode || 'ON_SITE');
      if (conflicts.blocking.length > 0) {
        throw new ConflictException({
          code: 'SCHEDULE_CONFLICT',
          message: conflicts.blocking.map((c) => c.message).join(' '),
          conflicts: conflicts.blocking,
          warnings: conflicts.warnings,
        });
      }
      conflictSummary = conflicts as any;
    }

    if (requestType === 'SHIFT_EXCHANGE' || requestType === 'SHIFT_REPLACEMENT') {
      if (!resolvedTargetDate) {
        throw new BadRequestException(`targetDate is required for ${requestType}.`);
      }
      if (requestType === 'SHIFT_EXCHANGE') {
        if (!dto.targetEmployeeId) {
          throw new BadRequestException('targetEmployeeId is required for SHIFT_EXCHANGE.');
        }
        if (dto.targetEmployeeId === emp.id) {
          throw new BadRequestException('Cannot swap a shift with yourself.');
        }
      }
      if (dto.targetEmployeeId) {
        const targetEmp = await this.prisma.employee.findFirst({
          where: { id: dto.targetEmployeeId, workspaceId, deletedAt: null },
          select: { id: true, fullName: true },
        });
        if (!targetEmp) throw new NotFoundException('Peer target employee not found in this workspace.');

        const dateKey = resolvedTargetDate.toISOString().slice(0, 10);
        const [reqRoster, targetRoster] = await Promise.all([
          this.prisma.hrmsShiftRosterEntry.findUnique({
            where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: resolvedTargetDate } },
          }),
          this.prisma.hrmsShiftRosterEntry.findUnique({
            where: { workspaceId_employeeId_date: { workspaceId, employeeId: targetEmp.id, date: resolvedTargetDate } },
          }),
        ]);
        const targetShiftToGiveRequester =
          requestType === 'SHIFT_EXCHANGE' ? (dto.payload as any)?.targetShiftId || targetRoster?.shiftId || null : null;
        const requesterShiftToGiveTarget =
          resolvedShiftId || (dto.payload as any)?.requesterShiftId || reqRoster?.shiftId || null;

        const [reqConflicts, peerConflicts] = await Promise.all([
          targetShiftToGiveRequester
            ? this.checkSlotConflicts(workspaceId, emp.id, dateKey, targetShiftToGiveRequester, 'SWAPPED', resolvedWorkMode || 'ON_SITE')
            : Promise.resolve({ blocking: [], warnings: [], hints: [] }),
          requesterShiftToGiveTarget
            ? this.checkSlotConflicts(workspaceId, targetEmp.id, dateKey, requesterShiftToGiveTarget, 'SWAPPED', targetRoster?.workMode || 'ON_SITE')
            : Promise.resolve({ blocking: [], warnings: [], hints: [] }),
        ]);
        conflictSummary = {
          requester: reqConflicts,
          peer: peerConflicts,
        };
      }
    }

    if ((requestType === 'SHIFT_CHANGE' || requestType === 'EMERGENCY_SHIFT_CHANGE') && resolvedTargetDate && resolvedShiftId) {
      const dateKey = resolvedTargetDate.toISOString().slice(0, 10);
      const conflicts = await this.checkSlotConflicts(workspaceId, emp.id, dateKey, resolvedShiftId, 'MODIFIED', resolvedWorkMode || 'ON_SITE');
      conflictSummary = conflicts as any;
    }

    if (resolvedTargetDate && ['SHIFT_EXCHANGE', 'SHIFT_REPLACEMENT', 'OPEN_SHIFT_CLAIM', 'SHIFT_CHANGE', 'EMERGENCY_SHIFT_CHANGE'].includes(requestType)) {
      const locked = this.attendanceReconciliation
        ? await this.attendanceReconciliation.isDatePeriodLocked(workspaceId, resolvedTargetDate.toISOString().slice(0, 10), undefined, {
            employeeId: emp.id,
          })
        : null;
      if (locked) {
        throw new ConflictException({
          code: 'ATTENDANCE_PERIOD_LOCKED',
          message: 'Cannot submit schedule modification for a locked attendance/payroll period.',
        });
      }
    }

    const reqPayload = (dto.payload as Record<string, any> | undefined) || {};
    let regSnapshotHash: string | null = null;
    if (requestType === 'ATTENDANCE_REGULARIZATION') {
      const regInRaw = reqPayload.requestedCheckInAt || reqPayload.checkInAt;
      const regOutRaw = reqPayload.requestedCheckOutAt || reqPayload.checkOutAt;
      const regIn = regInRaw ? new Date(regInRaw) : null;
      const regOut = regOutRaw ? new Date(regOutRaw) : null;
      if ((regIn && (!Number.isFinite(regIn.getTime()) || regIn.getTime() > Date.now())) || (regOut && (!Number.isFinite(regOut.getTime()) || regOut.getTime() > Date.now()))) {
        throw new BadRequestException({ code: 'INVALID_PUNCH_TIME', message: 'A punch time cannot be invalid or in the future.' });
      }
      if (regIn && regOut && regOut.getTime() <= regIn.getTime()) {
        throw new BadRequestException({ code: 'INVALID_TIME_RANGE', message: 'Requested check-out must be later than check-in.' });
      }
    }

    const requiresPeer =
      ['SHIFT_EXCHANGE', 'SHIFT_REPLACEMENT'].includes(requestType) &&
      Boolean(dto.targetEmployeeId) &&
      config.requirePeerAcceptanceForSwap &&
      !canManageShifts;
    const expiresAt = dto.expiresAt
      ? new Date(dto.expiresAt)
      : ['SHIFT_EXCHANGE', 'SHIFT_REPLACEMENT', 'OPEN_SHIFT_CLAIM'].includes(requestType) && config.swapExpiryHours > 0
        ? new Date(Date.now() + config.swapExpiryHours * 3600_000)
        : null;

    const defaultTitles: Record<string, string> = {
      SHIFT_EXCHANGE: 'Shift exchange request',
      SHIFT_REPLACEMENT: 'Shift replacement request',
      OPEN_SHIFT_CLAIM: 'Open shift claim request',
      EMERGENCY_SHIFT_CHANGE: 'Emergency shift change request',
      SHIFT_CHANGE: 'Shift change request',
      OVERTIME: 'Overtime claim & comp-off request',
      WORK_FROM_HOME: 'Remote / Hybrid work request',
      ON_DUTY: 'On-duty / client site assignment request',
      ATTENDANCE_REGULARIZATION: 'Attendance regularization request',
      POLICY_EXCEPTION: 'Policy exception request',
    };

    const trimmedIdemp = typeof reqPayload.idempotencyKey === 'string' ? reqPayload.idempotencyKey.trim() || null : null;
    const createWorkforceRow = async (txDb: any) => {
      if (requestType === 'ATTENDANCE_REGULARIZATION') {
        if (trimmedIdemp) {
          const recent = await txDb.hrmsWorkforceRequest.findMany({
            where: {
              workspaceId,
              employeeId: emp.id,
              requestType: 'ATTENDANCE_REGULARIZATION',
              status: { notIn: ['CANCELLED', 'WITHDRAWN', 'EXPIRED'] },
            },
            orderBy: { createdAt: 'desc' },
            take: 30,
          });
          const hit = recent.find((r: any) => String(r.payload?.idempotencyKey || '') === trimmedIdemp);
          if (hit) {
            return { deduplicated: true, reqRow: hit };
          }
        }
        const existingRec = resolvedTargetDate
          ? await txDb.attendanceRecord.findUnique({
              where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: resolvedTargetDate } },
            })
          : null;
        regSnapshotHash = computeAttendanceStateHash(existingRec || null);
        const regInRaw = reqPayload.requestedCheckInAt || reqPayload.checkInAt;
        const regOutRaw = reqPayload.requestedCheckOutAt || reqPayload.checkOutAt;
        if (regOutRaw && !regInRaw && existingRec?.checkInAt && new Date(regOutRaw).getTime() <= new Date(existingRec.checkInAt).getTime()) {
          throw new BadRequestException({ code: 'INVALID_TIME_RANGE', message: 'Requested check-out must be later than existing check-in.' });
        }
        if (regInRaw && !regOutRaw && existingRec?.checkOutAt && new Date(existingRec.checkOutAt).getTime() <= new Date(regInRaw).getTime()) {
          throw new BadRequestException({ code: 'INVALID_TIME_RANGE', message: 'Requested check-in must be earlier than existing check-out.' });
        }
        if (resolvedTargetDate) {
          const duplicateOpen = await txDb.hrmsWorkforceRequest.findFirst({
            where: {
              workspaceId,
              employeeId: emp.id,
              targetDate: resolvedTargetDate,
              requestType: 'ATTENDANCE_REGULARIZATION',
              status: { in: ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'] },
            },
            select: { id: true },
          });
          if (duplicateOpen) {
            throw new ConflictException({
              code: 'DUPLICATE_CORRECTION_REQUEST',
              message: `An unresolved regularization request already exists for ${resolvedTargetDate.toISOString().slice(0, 10)}.`,
              workforceRequestId: duplicateOpen.id,
            });
          }
        }
      }
      const created = await (txDb.hrmsWorkforceRequest as any).create({
        data: {
          workspaceId,
          employeeId: emp.id,
          userId: emp.userId || null,
          requestType,
          title: dto.title?.trim() || `${defaultTitles[requestType] || requestType} — ${emp.fullName}`,
          targetDate: resolvedTargetDate,
          endDate: dto.endDate ? dateKeyToUtcDate(dto.endDate.slice(0, 10)) : null,
          targetEmployeeId: dto.targetEmployeeId || null,
          shiftId: resolvedShiftId,
          openShiftId,
          peerStatus: requiresPeer ? 'PENDING' : 'NOT_REQUIRED',
          expiresAt,
          conflictSummary: conflictSummary ? (conflictSummary as Prisma.InputJsonValue) : Prisma.DbNull,
          requestedMinutes: dto.requestedMinutes ?? null,
          grantCompOff: dto.grantCompOff ?? false,
          compOffDays:
            dto.compOffDays ??
            (dto.grantCompOff && dto.requestedMinutes
              ? dec(dto.requestedMinutes)
                  .dividedBy(480)
                  .times(2)
                  .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
                  .dividedBy(2)
                  .toNumber()
              : 0),
          workMode: resolvedWorkMode,
          ...(regSnapshotHash ? { snapshotHash: regSnapshotHash } : {}),
          // Set by the server: the submitter may never decide this request, also when it is about someone else
          payload: { ...reqPayload, submittedByUserId: actorId, ...(trimmedIdemp ? { idempotencyKey: trimmedIdemp } : {}) } as Prisma.InputJsonValue,
          reason: dto.reason?.trim() || null,
          status: 'PENDING',
        },
      });
      return { deduplicated: false, reqRow: created };
    };

    const submitOutcome =
      requestType === 'ATTENDANCE_REGULARIZATION' && typeof (this.prisma as any).$transaction === 'function'
        ? await this.prisma.$transaction(async (rawTx: any) => {
            if (typeof rawTx?.$executeRawUnsafe === 'function') {
              await rawTx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, `att:${workspaceId}`, emp.id);
            }
            const db = rawTx && typeof rawTx.hrmsWorkforceRequest?.create === 'function' ? rawTx : this.prisma;
            return createWorkforceRow(db);
          })
        : await createWorkforceRow(this.prisma);

    if (submitOutcome.deduplicated) {
      return submitOutcome.reqRow;
    }
    const reqRow = submitOutcome.reqRow;

    // Submit into centralized ApprovalEngineService (skip immediate auto-approve while peer acceptance is pending)
    let approvalReqId: string | null = null;
    if (!requiresPeer) {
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
          date_range: resolvedTargetDate ? resolvedTargetDate.toISOString().slice(0, 10) : 'Scheduled',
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
      metadata: { approvalRequestId: approvalReqId, requiresPeer, openShiftId },
    });

    const createdRow = await (this.prisma.hrmsWorkforceRequest as any).findUnique({
      where: { id: reqRow.id },
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true } },
        targetEmployee: { select: { id: true, fullName: true, employeeCode: true } },
      },
    });
    const [reqShift, reqOpenShift] = await Promise.all([
      createdRow?.shiftId
        ? this.prisma.hrmsShiftDefinition.findFirst({
            where: { id: createdRow.shiftId, workspaceId },
            select: { id: true, code: true, name: true, startTime: true, endTime: true, color: true },
          })
        : Promise.resolve(null),
      createdRow?.openShiftId
        ? (this.prisma as any).hrmsOpenShift?.findFirst({
            where: { id: createdRow.openShiftId, workspaceId },
            select: { id: true, date: true, status: true, slotsRequired: true, slotsFilled: true },
          }).catch(() => null)
        : Promise.resolve(null),
    ]);
    return createdRow ? { ...createdRow, shift: reqShift, openShift: reqOpenShift } : createdRow;
  }

  async peerRespondWorkforceRequest(
    actorId: string,
    workspaceId: string,
    requestId: string,
    accept: boolean,
    comment?: string,
  ) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_WORKFORCE_REQUEST_APPLY, PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.ATTENDANCE_VIEW],
      { write: true, feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );
    const req: any = await (this.prisma.hrmsWorkforceRequest as any).findFirst({
      where: { id: requestId, workspaceId },
      include: {
        employee: { select: { id: true, userId: true, fullName: true, departmentId: true } },
        targetEmployee: { select: { id: true, userId: true, fullName: true } },
      },
    });
    if (!req) throw new NotFoundException('Workforce request not found.');
    if (req.status !== 'PENDING') throw new BadRequestException(`Request is already ${req.status}.`);
    if (req.expiresAt && new Date(req.expiresAt).getTime() < Date.now()) {
      await (this.prisma.hrmsWorkforceRequest as any).update({
        where: { id: req.id },
        data: { status: 'EXPIRED', reviewComment: 'Expired before peer response.' },
      });
      throw new BadRequestException({ code: 'WORKFORCE_REQUEST_EXPIRED', message: 'This workforce request has expired.' });
    }
    if (!req.targetEmployeeId) {
      throw new BadRequestException('This request does not designate a peer employee.');
    }
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const canManage = await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_SHIFTS_MANAGE);
    if (actorEmp?.id !== req.targetEmployeeId && !canManage) {
      throw new ForbiddenException('Only the designated peer employee or a scheduling manager can respond.');
    }

    const updated = await (this.prisma.hrmsWorkforceRequest as any).update({
      where: { id: req.id },
      data: {
        peerStatus: accept ? 'ACCEPTED' : 'DECLINED',
        peerRespondedAt: new Date(),
        ...(!accept
          ? {
              status: 'REJECTED',
              reviewedAt: new Date(),
              reviewComment: comment?.trim() || `Declined by ${req.targetEmployee?.fullName || 'peer employee'}`,
            }
          : {}),
      },
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true } },
        targetEmployee: { select: { id: true, fullName: true, employeeCode: true } },
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: req.targetEmployeeId,
      category: 'ORG',
      action: accept ? 'WORKFORCE_PEER_ACCEPTED' : 'WORKFORCE_PEER_DECLINED',
      resourceType: 'hrms_workforce_request',
      resourceId: req.id,
      summary: `${req.targetEmployee?.fullName || 'Peer'} ${accept ? 'accepted' : 'declined'} ${req.requestType}`,
    });

    if (!accept && req.userId) {
      await this.notifications
        ?.dispatch({
          eventKey: 'hrms.workforce_request.decided',
          workspaceId,
          actorId,
          targetUserId: req.userId,
          recipientUserIds: [req.userId],
          resourceType: 'HRMS_WORKFORCE_REQUEST',
          resourceId: req.id,
          variables: {
            user_name: req.employee?.fullName || 'Employee',
            request_type: req.requestType,
            decision_status: 'DECLINED_BY_PEER',
            decision_reason: comment || 'Declined by peer',
          },
        })
        .catch(() => null);
    }

    return updated;
  }

  async withdrawWorkforceRequest(
    actorId: string,
    workspaceId: string,
    requestId: string,
    reason?: string,
    internalOpts?: { workplaceSelfService?: boolean },
  ) {
    if (internalOpts?.workplaceSelfService) {
      await this.access.assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'requests', {
        write: true,
        requiredAnyPermissions: [
          PermissionKey.HRMS_WORKFORCE_REQUEST_APPLY,
          PermissionKey.ATTENDANCE_CREATE,
          PermissionKey.HRMS_SHIFTS_MANAGE,
        ],
      });
    } else {
      await this.access.assertAnyAccess(
        actorId,
        workspaceId,
        [PermissionKey.HRMS_WORKFORCE_REQUEST_APPLY, PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_CREATE],
        { write: true, feature: 'hrms_shifts' },
      );
    }
    const req = await this.prisma.hrmsWorkforceRequest.findFirst({ where: { id: requestId, workspaceId } });
    if (!req) throw new NotFoundException('Workforce request not found.');
    if (!['PENDING', 'IN_REVIEW'].includes(req.status)) {
      throw new BadRequestException(`Only PENDING requests can be withdrawn (current status: ${req.status}).`);
    }
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const canManage = internalOpts?.workplaceSelfService
      ? false
      : await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_SHIFTS_MANAGE);
    if (req.userId !== actorId && actorEmp?.id !== req.employeeId && !canManage) {
      throw new ForbiddenException('You can only withdraw your own workforce requests.');
    }

    return this.prisma.hrmsWorkforceRequest.update({
      where: { id: req.id },
      data: {
        status: 'CANCELLED',
        reviewedAt: new Date(),
        reviewComment: reason?.trim() || 'Withdrawn by requester',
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
    const rows = await (this.prisma.hrmsWorkforceRequest as any).findMany({
      where: {
        workspaceId,
        ...(query.requestType ? { requestType: query.requestType.toUpperCase() } : {}),
        ...(query.status && query.status !== 'ALL' ? { status: query.status.toUpperCase() } : {}),
        ...(query.employeeId
          ? { OR: [{ employeeId: query.employeeId }, { targetEmployeeId: query.employeeId }] }
          : visibleEmpIds !== null
            ? { OR: [{ employeeId: { in: visibleEmpIds } }, { targetEmployeeId: { in: visibleEmpIds } }] }
            : {}),
      },
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true, department: { select: { name: true } } } },
        targetEmployee: { select: { id: true, fullName: true, employeeCode: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const shiftIds = Array.from(new Set(rows.map((r: any) => r.shiftId).filter(Boolean))) as string[];
    const openShiftIds = Array.from(new Set(rows.map((r: any) => r.openShiftId).filter(Boolean))) as string[];
    const [shiftsList, openShiftsList] = await Promise.all([
      shiftIds.length > 0
        ? this.prisma.hrmsShiftDefinition.findMany({
            where: { workspaceId, id: { in: shiftIds } },
            select: { id: true, code: true, name: true, startTime: true, endTime: true, color: true },
          })
        : Promise.resolve([]),
      openShiftIds.length > 0
        ? (this.prisma as any).hrmsOpenShift
            ?.findMany({
              where: { workspaceId, id: { in: openShiftIds } },
              select: { id: true, date: true, status: true, slotsRequired: true, slotsFilled: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);
    const shiftMap = new Map(shiftsList.map((s) => [s.id, s]));
    const openShiftMap = new Map((openShiftsList || []).map((o: any) => [o.id, o]));
    return rows.map((r: any) => ({
      ...r,
      shift: r.shiftId ? shiftMap.get(r.shiftId) || null : null,
      openShift: r.openShiftId ? openShiftMap.get(r.openShiftId) || null : null,
    }));
  }

  async decideWorkforceRequest(actorId: string, workspaceId: string, requestId: string, decision: 'APPROVE' | 'REJECT', comment?: string) {
    const { scope } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_WORKFORCE_REQUEST_APPROVE, PermissionKey.ATTENDANCE_APPROVE, PermissionKey.LEAVE_APPROVE],
      { write: true, feature: 'hrms_shifts' },
    );
    const req: any = await (this.prisma.hrmsWorkforceRequest as any).findFirst({
      where: { id: requestId, workspaceId },
      include: { employee: { select: { userId: true } } },
    });
    if (!req) throw new NotFoundException('Workforce request not found.');
    if (req.userId === actorId || req.employee?.userId === actorId) {
      throw new ForbiddenException({
        code: 'SELF_APPROVAL_DISALLOWED',
        message: 'Maker-checker policy blocks approving or rejecting your own workforce request.',
      });
    }
    const visibleEmpIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visibleEmpIds !== null && !visibleEmpIds.includes(req.employeeId)) {
      throw new ForbiddenException('You cannot decide a request outside your scope.');
    }
    if (!['PENDING', 'IN_REVIEW'].includes(req.status)) {
      throw new BadRequestException(`Request is already ${req.status}.`);
    }

    if (req.expiresAt && new Date(req.expiresAt).getTime() < Date.now()) {
      await (this.prisma.hrmsWorkforceRequest as any).update({
        where: { id: req.id },
        data: { status: 'EXPIRED', reviewComment: 'Request expired before manager decision.' },
      });
      throw new BadRequestException({ code: 'WORKFORCE_REQUEST_EXPIRED', message: 'This workforce request has expired.' });
    }

    if (decision === 'APPROVE') {
      if (req.peerStatus === 'PENDING') {
        throw new BadRequestException({
          code: 'SWAP_PEER_ACCEPTANCE_REQUIRED',
          message: 'The peer employee must accept this swap/replacement request before manager approval.',
        });
      }
      if (req.peerStatus === 'DECLINED') {
        throw new BadRequestException({
          code: 'SWAP_PEER_DECLINED',
          message: 'The peer employee declined this swap/replacement request.',
        });
      }

      if (req.targetDate && ['SHIFT_EXCHANGE', 'SHIFT_REPLACEMENT', 'OPEN_SHIFT_CLAIM', 'SHIFT_CHANGE', 'EMERGENCY_SHIFT_CHANGE'].includes(req.requestType)) {
        const dk = req.targetDate.toISOString().slice(0, 10);
        const locked = this.attendanceReconciliation
          ? await this.attendanceReconciliation.isDatePeriodLocked(workspaceId, dk, undefined, { employeeId: req.employeeId })
          : null;
        if (locked) {
          throw new ConflictException({
            code: 'ATTENDANCE_PERIOD_LOCKED',
            message: `Cannot approve schedule change for locked period (${dk}).`,
          });
        }
      }

      if (req.requestType === 'ATTENDANCE_REGULARIZATION' && req.snapshotHash && req.targetDate) {
        const liveRec = await this.prisma.attendanceRecord
          .findUnique({
            where: { workspaceId_employeeId_date: { workspaceId, employeeId: req.employeeId, date: req.targetDate } },
          })
          .catch(() => null);
        if (liveRec && computeAttendanceStateHash(liveRec) !== req.snapshotHash) {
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
    }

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
      'Maker-checker policy blocks deciding a workforce request that you submitted.',
    );

    // CT-08 recovery guard: if linked ApprovalRequest already settled to the matching state while
    // HrmsWorkforceRequest is still PENDING/IN_REVIEW, allow replay to finish applying.
    let existingLinkedStatus: string | null = null;
    if (req.approvalRequestId && (this.prisma as any).approvalRequest?.findUnique) {
      const existingLinked = await (this.prisma as any).approvalRequest
        .findUnique({ where: { id: req.approvalRequestId }, select: { status: true } })
        .catch(() => null);
      existingLinkedStatus = existingLinked?.status || null;
    }
    const alreadyMatchedTerminal =
      (existingLinkedStatus === 'APPROVED' && decision === 'APPROVE') ||
      (existingLinkedStatus === 'REJECTED' && decision === 'REJECT');

    if (!alreadyMatchedTerminal) {
      // The approval engine has the final word: its refusals are never overridden here.
      const linked = await decideLinkedApproval(
        { prisma: this.prisma, engine: this.approvalEngine },
        { actorId, workspaceId, approvalRequestId: req.approvalRequestId, decision, comment },
      );
      if (linked.outcome === 'IN_REVIEW') {
        // This level is approved, the next one still has to decide: the request stays pending.
        return (this.prisma.hrmsWorkforceRequest as any).findFirst({ where: { id: req.id, workspaceId } });
      }
    }

    return this.reconcileWorkforceRequest(req.id, decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', actorId, comment);
  }

  /** Idempotently applies approved workforce requests (Shift swap/replacement, Open claim, Emergency shift change, Overtime comp-off, WFH mode, Attendance regularization). */
  async reconcileWorkforceRequest(
    requestId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    actorId: string | null,
    comment?: string | null,
  ) {
    const req: any = await (this.prisma.hrmsWorkforceRequest as any).findUnique({ where: { id: requestId }, include: { employee: true } });
    if (!req) return null;
    if (req.status === outcome) return req;

    const payload: Record<string, any> = (req.payload as Record<string, any>) || {};
    const now = new Date();


    let alreadyHandled = false;
    await this.prisma.$transaction(async (tx: any) => {
      if (!actorId && req.approvalRequestId && typeof tx.approvalDecision?.findFirst === 'function') {
        const lastDecision = await tx.approvalDecision.findFirst({
          where: { requestId: req.approvalRequestId },
          orderBy: { decidedAt: 'desc' },
          select: { approverId: true },
        });
        if (lastDecision?.approverId) actorId = lastDecision.approverId;
      }
      // Serialize with AttendanceService/AttendanceOperationsService via shared employee advisory lock
      if (typeof tx.$executeRawUnsafe === 'function') {
        const lockEmpIds = Array.from(new Set([req.employeeId, req.targetEmployeeId].filter(Boolean))).sort();
        for (const empId of lockEmpIds) {
          await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, `att:${req.workspaceId}`, empId);
        }
      }
      // The approver's click and the approval event can arrive together: the row lock lets only the first one apply
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM hrms_workforce_requests WHERE id = ${req.id} FOR UPDATE`;
        const fresh = await tx.hrmsWorkforceRequest.findUnique({ where: { id: req.id }, select: { status: true } });
        if (fresh && (fresh.status === outcome || (outcome === 'APPROVED' && !['PENDING', 'IN_REVIEW'].includes(fresh.status)))) {
          alreadyHandled = true;
          return;
        }
      }
      if (outcome === 'APPROVED') {
        if (req.requestType === 'SHIFT_EXCHANGE' && req.targetDate && req.targetEmployeeId) {
          const dt = req.targetDate;
          const [a, b, empA, empB, fallbackShifts] = await Promise.all([
            tx.hrmsShiftRosterEntry.findUnique({
              where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: dt } },
              include: { shift: true },
            }),
            tx.hrmsShiftRosterEntry.findUnique({
              where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.targetEmployeeId, date: dt } },
              include: { shift: true },
            }),
            tx.employee.findFirst({ where: { id: req.employeeId, workspaceId: req.workspaceId }, select: { id: true, branchId: true, departmentId: true, teamId: true } }),
            tx.employee.findFirst({ where: { id: req.targetEmployeeId, workspaceId: req.workspaceId }, select: { id: true, branchId: true, departmentId: true, teamId: true } }),
            tx.hrmsShiftAssignment.findMany({
              where: { workspaceId: req.workspaceId, isActive: true, effectiveFrom: { lte: dt }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: dt } }] },
              include: { shift: true },
            }),
          ]);
          const defShift = await tx.hrmsShiftDefinition.findFirst({
            where: { workspaceId: req.workspaceId, deletedAt: null, isActive: true },
            orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
          });
          const shiftAId =
            payload.requesterShiftId ||
            a?.shiftId ||
            (empA ? resolveAssignedShiftAssignment(fallbackShifts, empA, dt)?.shift?.id : null) ||
            defShift?.id ||
            null;
          const shiftBId =
            payload.targetShiftId ||
            b?.shiftId ||
            (empB ? resolveAssignedShiftAssignment(fallbackShifts, empB, dt)?.shift?.id : null) ||
            defShift?.id ||
            null;
          const [shiftADef, shiftBDef] = await Promise.all([
            shiftAId ? tx.hrmsShiftDefinition.findFirst({ where: { id: shiftAId, workspaceId: req.workspaceId }, select: { currentVersion: true } }) : null,
            shiftBId ? tx.hrmsShiftDefinition.findFirst({ where: { id: shiftBId, workspaceId: req.workspaceId }, select: { currentVersion: true } }) : null,
          ]);

          await tx.hrmsShiftRosterEntry.upsert({
            where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: dt } },
            create: {
              workspaceId: req.workspaceId,
              employeeId: req.employeeId,
              date: dt,
              shiftId: shiftBId,
              shiftVersion: shiftBDef?.currentVersion ?? null,
              status: 'SWAPPED',
              publishState: 'PUBLISHED',
              source: 'SWAP',
              isLockedOverride: true,
              publishedAt: now,
              publishedById: actorId,
              updatedById: actorId,
            },
            update: {
              shiftId: shiftBId,
              shiftVersion: shiftBDef?.currentVersion ?? null,
              status: 'SWAPPED',
              publishState: 'PUBLISHED',
              source: 'SWAP',
              isLockedOverride: true,
              publishedAt: now,
              publishedById: actorId,
              updatedById: actorId,
            },
          });
          await tx.hrmsShiftRosterEntry.upsert({
            where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.targetEmployeeId, date: dt } },
            create: {
              workspaceId: req.workspaceId,
              employeeId: req.targetEmployeeId,
              date: dt,
              shiftId: shiftAId,
              shiftVersion: shiftADef?.currentVersion ?? null,
              status: 'SWAPPED',
              publishState: 'PUBLISHED',
              source: 'SWAP',
              isLockedOverride: true,
              publishedAt: now,
              publishedById: actorId,
              updatedById: actorId,
            },
            update: {
              shiftId: shiftAId,
              shiftVersion: shiftADef?.currentVersion ?? null,
              status: 'SWAPPED',
              publishState: 'PUBLISHED',
              source: 'SWAP',
              isLockedOverride: true,
              publishedAt: now,
              publishedById: actorId,
              updatedById: actorId,
            },
          });
        }

        if (req.requestType === 'SHIFT_REPLACEMENT' && req.targetDate && req.targetEmployeeId) {
          const dt = req.targetDate;
          const reqEntry = await tx.hrmsShiftRosterEntry.findUnique({
            where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: dt } },
          });
          const replacementShiftId = req.shiftId || payload.requesterShiftId || reqEntry?.shiftId || null;
          const shiftDef = replacementShiftId
            ? await tx.hrmsShiftDefinition.findFirst({ where: { id: replacementShiftId, workspaceId: req.workspaceId }, select: { currentVersion: true } })
            : null;
          await tx.hrmsShiftRosterEntry.upsert({
            where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: dt } },
            create: {
              workspaceId: req.workspaceId,
              employeeId: req.employeeId,
              date: dt,
              shiftId: null,
              status: 'OFF',
              publishState: 'PUBLISHED',
              source: 'SWAP',
              isLockedOverride: true,
              notes: `Replaced by peer (${req.targetEmployeeId})`,
              publishedAt: now,
              publishedById: actorId,
              updatedById: actorId,
            },
            update: {
              shiftId: null,
              status: 'OFF',
              publishState: 'PUBLISHED',
              source: 'SWAP',
              isLockedOverride: true,
              notes: `Replaced by peer (${req.targetEmployeeId})`,
              publishedAt: now,
              publishedById: actorId,
              updatedById: actorId,
            },
          });
          await tx.hrmsShiftRosterEntry.upsert({
            where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.targetEmployeeId, date: dt } },
            create: {
              workspaceId: req.workspaceId,
              employeeId: req.targetEmployeeId,
              date: dt,
              shiftId: replacementShiftId,
              shiftVersion: shiftDef?.currentVersion ?? null,
              status: 'SWAPPED',
              workMode: req.workMode || reqEntry?.workMode || 'ON_SITE',
              publishState: 'PUBLISHED',
              source: 'SWAP',
              isLockedOverride: true,
              notes: `Covering shift for ${req.employee.fullName}`,
              publishedAt: now,
              publishedById: actorId,
              updatedById: actorId,
            },
            update: {
              shiftId: replacementShiftId,
              shiftVersion: shiftDef?.currentVersion ?? null,
              status: 'SWAPPED',
              workMode: req.workMode || undefined,
              publishState: 'PUBLISHED',
              source: 'SWAP',
              isLockedOverride: true,
              publishedAt: now,
              publishedById: actorId,
              updatedById: actorId,
            },
          });
        }

        if ((req.requestType === 'SHIFT_CHANGE' || req.requestType === 'EMERGENCY_SHIFT_CHANGE') && req.targetDate) {
          const end = req.endDate || req.targetDate;
          const keys = eachDateKey(req.targetDate.toISOString().slice(0, 10), end.toISOString().slice(0, 10), 60);
          const targetShiftId = req.shiftId || payload.shiftId || null;
          const shiftDef = targetShiftId
            ? await tx.hrmsShiftDefinition.findFirst({ where: { id: targetShiftId, workspaceId: req.workspaceId }, select: { currentVersion: true } })
            : null;
          for (const dk of keys) {
            const dt = dateKeyToUtcDate(dk);
            await tx.hrmsShiftRosterEntry.upsert({
              where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: dt } },
              create: {
                workspaceId: req.workspaceId,
                employeeId: req.employeeId,
                date: dt,
                shiftId: targetShiftId,
                shiftVersion: shiftDef?.currentVersion ?? null,
                status: 'MODIFIED',
                workMode: req.workMode || 'ON_SITE',
                publishState: 'PUBLISHED',
                source: 'MANUAL',
                isLockedOverride: true,
                notes: req.reason || `Approved ${req.requestType}`,
                publishedAt: now,
                publishedById: actorId,
                updatedById: actorId,
              },
              update: {
                shiftId: targetShiftId,
                shiftVersion: shiftDef?.currentVersion ?? null,
                status: 'MODIFIED',
                ...(req.workMode ? { workMode: req.workMode } : {}),
                publishState: 'PUBLISHED',
                source: 'MANUAL',
                isLockedOverride: true,
                publishedAt: now,
                publishedById: actorId,
                updatedById: actorId,
              },
            });
          }
        }

        if (req.requestType === 'OPEN_SHIFT_CLAIM') {
          const openShiftId = req.openShiftId || payload.openShiftId;
          if (!openShiftId) throw new BadRequestException('openShiftId missing on OPEN_SHIFT_CLAIM request.');
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`openshift:${openShiftId}`}))`;
          const openShift = await tx.hrmsOpenShift.findFirst({
            where: { id: openShiftId, workspaceId: req.workspaceId },
            include: { shift: true },
          });
          if (!openShift || openShift.status !== 'OPEN' || openShift.slotsFilled >= openShift.slotsRequired) {
            throw new ConflictException({
              code: 'OPEN_SHIFT_FILLED',
              message: 'This open shift has already been filled or cancelled.',
            });
          }
          const claimedIds: string[] = Array.isArray(openShift.claimedByEmployeeIds) ? openShift.claimedByEmployeeIds : [];
          if (claimedIds.includes(req.employeeId)) {
            throw new ConflictException('Employee has already claimed this open shift.');
          }
          const nextFilled = openShift.slotsFilled + 1;
          await tx.hrmsShiftRosterEntry.upsert({
            where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: openShift.date } },
            create: {
              workspaceId: req.workspaceId,
              employeeId: req.employeeId,
              date: openShift.date,
              shiftId: openShift.shiftId,
              shiftVersion: openShift.shift?.currentVersion ?? 1,
              status: 'SCHEDULED',
              workMode: req.workMode || openShift.workMode || 'ON_SITE',
              publishState: 'PUBLISHED',
              source: 'OPEN_SHIFT',
              isLockedOverride: true,
              notes: openShift.notes || 'Approved open shift claim',
              publishedAt: now,
              publishedById: actorId,
              updatedById: actorId,
            },
            update: {
              shiftId: openShift.shiftId,
              shiftVersion: openShift.shift?.currentVersion ?? 1,
              status: 'SCHEDULED',
              workMode: req.workMode || openShift.workMode || undefined,
              publishState: 'PUBLISHED',
              source: 'OPEN_SHIFT',
              isLockedOverride: true,
              publishedAt: now,
              publishedById: actorId,
              updatedById: actorId,
            },
          });
          await tx.hrmsOpenShift.update({
            where: { id: openShift.id },
            data: {
              slotsFilled: nextFilled,
              claimedByEmployeeIds: [...claimedIds, req.employeeId],
              status: nextFilled >= openShift.slotsRequired ? 'FILLED' : 'OPEN',
            },
          });
        }

        if (req.requestType === 'OVERTIME') {
          const approvedOtMins = Math.max(0, Number((req as any).approvedMinutes ?? req.requestedMinutes ?? 0));
          const [payrollSettingsRow, wfPolicies, leavePolicies] = await Promise.all([
            tx.hrmsPayrollSettings.findUnique({ where: { workspaceId: req.workspaceId } }).catch(() => null),
            tx.hrmsWorkforcePolicy
              .findMany({ where: { workspaceId: req.workspaceId, status: 'ACTIVE', category: { in: ['ATTENDANCE', 'OVERTIME'] } } })
              .catch(() => []),
            tx.hrmsLeavePolicy
              .findMany({ where: { workspaceId: req.workspaceId, isActive: true, deletedAt: null } })
              .catch(() => []),
          ]);
          const empEffPolicy = resolveAttendancePolicy({
            employee: req.employee,
            policies: wfPolicies,
            referenceDate: req.targetDate || new Date(),
          });

          if (req.targetDate && approvedOtMins > 0) {
            const lockedPeriodRow =
              typeof (tx as any).hrmsAttendancePeriod?.findFirst === 'function'
                ? await (tx as any).hrmsAttendancePeriod
                    .findFirst({
                      where: {
                        workspaceId: req.workspaceId,
                        status: 'LOCKED',
                        periodStart: { lte: req.targetDate },
                        periodEnd: { gte: req.targetDate },
                      },
                      select: { id: true },
                    })
                    .catch(() => null)
                : null;
            const existingOtRec = await tx.attendanceRecord.findUnique({
              where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: req.targetDate } },
              select: { id: true, payrollLockedAt: true, periodLockedAt: true },
            });
            const isDateLocked = Boolean(existingOtRec?.payrollLockedAt || (existingOtRec as any)?.periodLockedAt || lockedPeriodRow);

            const isDualPayBlocked = payrollSettingsRow?.overtimePayWithCompOffAllowed === false;
            const cashApprovedMins = req.grantCompOff && isDualPayBlocked ? 0 : approvedOtMins;

            if (!isDateLocked) {
              await tx.attendanceRecord.upsert({
                where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: req.targetDate } },
                create: {
                  workspaceId: req.workspaceId,
                  employeeId: req.employeeId,
                  userId: req.userId || null,
                  date: req.targetDate,
                  status: 'PRESENT',
                  overtimeMinutes: cashApprovedMins,
                  approvedOvertimeMinutes: cashApprovedMins,
                  overtimeCategory: (req as any).overtimeCategory || null,
                  source: 'REGULARIZATION',
                  notes: `Approved overtime (${approvedOtMins}m${req.grantCompOff && isDualPayBlocked ? ', comp-off only' : ''})`,
                  approvedById: actorId,
                  approvedAt: new Date(),
                },
                update: {
                  overtimeMinutes: cashApprovedMins,
                  approvedOvertimeMinutes: cashApprovedMins,
                  ...((req as any).overtimeCategory ? { overtimeCategory: (req as any).overtimeCategory } : {}),
                  approvedById: actorId,
                  approvedAt: new Date(),
                },
              });
            }
          }
          if (req.grantCompOff && !req.compOffGranted && dec(req.compOffDays).greaterThan(0)) {
            const compType = await tx.hrmsLeaveType.findFirst({
              where: { workspaceId: req.workspaceId, code: 'COMPENSATORY', deletedAt: null },
            });
            if (compType) {
              const matchedLeavePol = matchLeavePolicy(leavePolicies, req.employee, compType.id, req.targetDate || new Date());
              const expiryDays = Number((matchedLeavePol as any)?.compOffExpiryDays || empEffPolicy.compOffExpiryDays || 90);
              const baseDt = req.targetDate || new Date();
              const expiresAt = expiryDays > 0 ? new Date(baseDt.getTime() + expiryDays * 86_400_000) : null;

              const year = baseDt.getUTCFullYear();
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
              await (tx.hrmsLeaveLedger as any).create({
                data: {
                  workspaceId: req.workspaceId,
                  employeeId: req.employeeId,
                  leaveTypeId: compType.id,
                  year,
                  entryType: 'COMP_OFF_CREDIT',
                  deltaDays: req.compOffDays,
                  remainingDays: req.compOffDays,
                  balanceAfter: calculateAvailableBalance(updBal),
                  referenceType: 'WORKFORCE_REQUEST',
                  referenceId: req.id,
                  workforceRequestId: req.id,
                  idempotencyKey: `compoff:${req.id}`,
                  expiresAt,
                  actorId,
                  note: `Compensatory off credited from approved overtime (${approvedOtMins} mins${expiresAt ? `, expires ${expiresAt.toISOString().slice(0, 10)}` : ''})`,
                },
              });
            }
          }
        }

        if ((req.requestType === 'WORK_FROM_HOME' || req.requestType === 'ON_DUTY') && req.targetDate) {
          const end = req.endDate || req.targetDate;
          const keys = eachDateKey(req.targetDate.toISOString().slice(0, 10), end.toISOString().slice(0, 10), 60);
          const isOnDutyReq = req.requestType === 'ON_DUTY';
          for (const dk of keys) {
            const dt = dateKeyToUtcDate(dk);
            const mode = req.workMode || (isOnDutyReq ? 'FIELD' : 'REMOTE');
            await tx.hrmsShiftRosterEntry.upsert({
              where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: dt } },
              create: {
                workspaceId: req.workspaceId,
                employeeId: req.employeeId,
                date: dt,
                status: isOnDutyReq ? 'ON_DUTY' : 'REMOTE',
                workMode: mode,
                notes: req.reason || (isOnDutyReq ? 'Approved on-duty' : 'Approved remote work'),
                updatedById: actorId,
              },
              update: { status: isOnDutyReq ? 'ON_DUTY' : 'REMOTE', workMode: mode, updatedById: actorId },
            });
          }
        }

        if (req.requestType === 'ATTENDANCE_REGULARIZATION' && req.targetDate && !this.attendanceReconciliation) {
          const checkInAt = payload.requestedCheckInAt || payload.checkInAt ? new Date(payload.requestedCheckInAt || payload.checkInAt) : null;
          const checkOutAt = payload.requestedCheckOutAt || payload.checkOutAt ? new Date(payload.requestedCheckOutAt || payload.checkOutAt) : null;
          const existingRec = await tx.attendanceRecord.findUnique({
            where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: req.targetDate } },
          });
          if (existingRec?.payrollLockedAt || (existingRec as any)?.periodLockedAt) {
            throw new ConflictException({
              code: existingRec?.payrollLockedAt ? 'PAYROLL_PERIOD_LOCKED' : 'ATTENDANCE_PERIOD_LOCKED',
              message: 'Cannot apply direct fallback regularization to a locked attendance/payroll record.',
            });
          }
          const effIn = checkInAt || existingRec?.checkInAt || null;
          const effOut = checkOutAt || existingRec?.checkOutAt || null;
          if (effIn && effOut && new Date(effOut).getTime() <= new Date(effIn).getTime()) {
            throw new BadRequestException({ code: 'INVALID_TIME_RANGE', message: 'Check-out must be later than check-in.' });
          }
          if (payload.workMinutes === undefined && !(effIn && effOut)) {
            throw new BadRequestException({
              code: 'PUNCH_TIME_REQUIRED',
              message: 'Check-in and check-out times are required when reconciliation engine is unavailable.',
            });
          }
          const workMinutes =
            payload.workMinutes !== undefined
              ? Number(payload.workMinutes)
              : Math.max(0, Math.round((new Date(effOut!).getTime() - new Date(effIn!).getTime()) / 60_000));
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
              rawCheckInAt: checkInAt,
              rawCheckOutAt: checkOutAt,
              rawSource: 'REGULARIZATION',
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
              discrepancyStatus: 'RESOLVED',
              approvedById: actorId,
              approvedAt: new Date(),
            },
          });
        }

        if (this.attendanceReconciliation && req.targetDate) {
          const dk = req.targetDate.toISOString().slice(0, 10);
          if (req.requestType === 'WORK_FROM_HOME' || req.requestType === 'ON_DUTY') {
            const end = req.endDate || req.targetDate;
            const keys = eachDateKey(dk, end.toISOString().slice(0, 10), 60);
            for (const dayKey of keys) {
              await this.attendanceReconciliation.recalculateEmployeeDay(req.workspaceId, req.employeeId, dayKey, {
                actorId,
                createIfMissing: true,
                reason: req.reason || (req.requestType === 'ON_DUTY' ? 'Approved on-duty' : 'Approved WFH'),
                prismaTx: tx,
              });
            }
          } else if (
            ['SHIFT_EXCHANGE', 'SHIFT_REPLACEMENT', 'OPEN_SHIFT_CLAIM', 'SHIFT_CHANGE', 'EMERGENCY_SHIFT_CHANGE'].includes(
              req.requestType,
            )
          ) {
            const end = req.endDate || req.targetDate;
            const keys = eachDateKey(dk, end.toISOString().slice(0, 10), 60);
            for (const dayKey of keys) {
              await this.attendanceReconciliation.recalculateEmployeeDay(req.workspaceId, req.employeeId, dayKey, {
                actorId,
                reason: req.reason || `Approved ${req.requestType}`,
                prismaTx: tx,
              });
              if (req.targetEmployeeId && ['SHIFT_EXCHANGE', 'SHIFT_REPLACEMENT'].includes(req.requestType)) {
                await this.attendanceReconciliation.recalculateEmployeeDay(req.workspaceId, req.targetEmployeeId, dayKey, {
                  actorId,
                  reason: req.reason || `Approved ${req.requestType}`,
                  prismaTx: tx,
                });
              }
            }
          } else if (req.requestType === 'ATTENDANCE_REGULARIZATION') {
            const checkInAt = payload.requestedCheckInAt || payload.checkInAt ? new Date(payload.requestedCheckInAt || payload.checkInAt) : undefined;
            const checkOutAt = payload.requestedCheckOutAt || payload.checkOutAt ? new Date(payload.requestedCheckOutAt || payload.checkOutAt) : undefined;
            const existingBefore = await tx.attendanceRecord.findUnique({
              where: { workspaceId_employeeId_date: { workspaceId: req.workspaceId, employeeId: req.employeeId, date: req.targetDate } },
              include: { sessions: { orderBy: { startedAt: 'asc' } } },
            });
            if (req.snapshotHash && existingBefore && computeAttendanceStateHash(existingBefore) !== req.snapshotHash) {
              throw new ConflictException({
                code: 'APPROVAL_STALE',
                message: 'Underlying attendance record changed since submission. Please resubmit.',
              });
            }
            const effIn = checkInAt || existingBefore?.checkInAt || null;
            const effOut = checkOutAt || existingBefore?.checkOutAt || null;
            if (effIn && effOut && new Date(effOut).getTime() <= new Date(effIn).getTime()) {
              throw new BadRequestException({ code: 'INVALID_TIME_RANGE', message: 'Check-out must be later than check-in.' });
            }
            const lockedPeriod = await this.attendanceReconciliation.isDatePeriodLocked(req.workspaceId, dk, tx, {
              employeeId: req.employeeId,
            });
            const isLocked = Boolean(existingBefore?.payrollLockedAt || (existingBefore as any)?.periodLockedAt || lockedPeriod);
            if (!isLocked && checkOutAt && existingBefore?.id && typeof tx.attendanceSession?.findMany === 'function') {
              const openSessions = await tx.attendanceSession.findMany({
                where: { attendanceRecordId: existingBefore.id, endedAt: null },
              });
              for (const sess of openSessions) {
                if (checkOutAt.getTime() > new Date(sess.startedAt).getTime()) {
                  await tx.attendanceSession.update({
                    where: { id: sess.id },
                    data: {
                      endedAt: checkOutAt,
                      durationMinutes: Math.max(0, Math.round((checkOutAt.getTime() - new Date(sess.startedAt).getTime()) / 60_000)),
                      source: 'REGULARIZATION',
                    },
                  });
                }
              }
            }
            const recalc = await this.attendanceReconciliation.recalculateEmployeeDay(req.workspaceId, req.employeeId, dk, {
              actorId,
              overrideCheckInAt: checkInAt,
              overrideCheckOutAt: checkOutAt,
              overrideWorkMode: req.workMode || undefined,
              regularized: true,
              regularizationRequestId: req.id,
              reason: req.reason || 'Approved attendance regularization',
              createIfMissing: true,
              prismaTx: tx,
            });
            if (typeof tx.attendanceAdjustmentEntry?.create === 'function') {
              const beforeSnap = existingBefore
                ? {
                    status: existingBefore.status,
                    workMode: existingBefore.workMode,
                    checkInAt: existingBefore.checkInAt ? new Date(existingBefore.checkInAt).toISOString() : null,
                    checkOutAt: existingBefore.checkOutAt ? new Date(existingBefore.checkOutAt).toISOString() : null,
                    workMinutes: Number(existingBefore.workMinutes || 0),
                    overtimeMinutes: Number(existingBefore.overtimeMinutes || 0),
                    payableUnits: decToNum(existingBefore.payableUnits ?? 0, 4),
                  }
                : null;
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
                : null;
              await tx.attendanceAdjustmentEntry.create({
                data: {
                  workspaceId: req.workspaceId,
                  employeeId: req.employeeId,
                  attendanceRecordId: recalc?.record?.id ?? existingBefore?.id ?? null,
                  dateKey: dk,
                  source: 'REGULARIZATION',
                  category: payload.correctionCategory || 'ATTENDANCE_REGULARIZATION',
                  beforeSnapshot: beforeSnap,
                  afterSnapshot: afterSnap,
                  deltaSummary:
                    beforeSnap && afterSnap
                      ? {
                          statusChanged: beforeSnap.status !== afterSnap.status,
                          checkInChanged: beforeSnap.checkInAt !== afterSnap.checkInAt,
                          checkOutChanged: beforeSnap.checkOutAt !== afterSnap.checkOutAt,
                          workMinutesDelta: Number(afterSnap.workMinutes || 0) - Number(beforeSnap.workMinutes || 0),
                          payableUnitsDelta: roundDec(dec(afterSnap.payableUnits || 0).minus(dec(beforeSnap.payableUnits || 0)), 4).toNumber(),
                        }
                      : null,
                  reason: req.reason || 'Approved attendance regularization',
                  workforceRequestId: req.id,
                  approvalRequestId: req.approvalRequestId || null,
                  actorId: payload.submittedByUserId || req.userId || req.employeeId,
                  approvedById: actorId,
                  approvedAt: new Date(),
                },
              });
            }
          } else if (req.requestType === 'OVERTIME') {
            await this.attendanceReconciliation.recalculateEmployeeDay(req.workspaceId, req.employeeId, dk, {
              actorId,
              reason: 'Approved overtime',
              prismaTx: tx,
            });
            if (req.grantCompOff && dec(req.compOffDays).greaterThan(0)) {
              await this.outbox
                ?.recordEvent(
                  {
                    eventType: 'hrms.compoff.credited',
                    workspaceId: req.workspaceId,
                    actorId: actorId || undefined,
                    resourceType: 'hrms_workforce_request',
                    resourceId: req.id,
                    data: { employeeId: req.employeeId, days: req.compOffDays, targetDate: dk },
                  },
                  tx,
                )
                ?.catch(() => null);
            }
          }
        }
      }

      await tx.hrmsWorkforceRequest.update({
        where: { id: req.id },
        data: {
          status: outcome,
          compOffGranted: outcome === 'APPROVED' && req.grantCompOff && dec(req.compOffDays).greaterThan(0) ? true : req.compOffGranted,
          reviewedById: actorId || req.reviewedById,
          reviewedAt: new Date(),
          reviewComment: comment ?? req.reviewComment,
        },
      });
    });
    if (alreadyHandled) {
      return (this.prisma.hrmsWorkforceRequest as any).findUnique({ where: { id: req.id }, include: { employee: true } });
    }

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
    const wsTz = await this.getWorkspaceTz(workspaceId);
    const now = new Date();
    const fromDate = query.from
      ? dateKeyToUtcDate(query.from.slice(0, 10))
      : dateKeyToUtcDate(formatDateKeyInTz(new Date(now.getTime() - 14 * 86_400_000), wsTz));
    const toDate = query.to ? dateKeyToUtcDate(query.to.slice(0, 10)) : dateKeyToUtcDate(formatDateKeyInTz(now, wsTz));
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
    const wsTz = await this.getWorkspaceTz(workspaceId);
    const now = new Date();
    const fromKey = query.from?.slice(0, 10) || formatDateKeyInTz(new Date(now.getTime() - 7 * 86_400_000), wsTz);
    const toKey = query.to?.slice(0, 10) || formatDateKeyInTz(now, wsTz);

    const summary = this.attendanceReconciliation
      ? await this.attendanceReconciliation.reconcileWorkspaceRange(workspaceId, fromKey, toKey, {
          actorId,
          createHolidayAndLeaveRows: false,
        })
      : { processed: 0, retroAdjustmentsCreated: 0 };

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'ORG',
      action: 'ATTENDANCE_RECONCILED',
      resourceType: 'attendance_record',
      summary: `Reconciled ${summary.processed} attendance records (${fromKey}..${toKey})`,
    });
    return {
      from: fromKey,
      to: toKey,
      syncedCount: summary.processed,
      retroAdjustmentsCreated: summary.retroAdjustmentsCreated,
    };
  }

  /** Authorized manual/import attendance input when Attendance module is NOT subscribed. */
  async importManualAttendance(actorId: string, workspaceId: string, dto: BulkImportHrmsAttendanceDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_ATTENDANCE_SYNC, PermissionKey.ATTENDANCE_EDIT, PermissionKey.HRMS_SHIFTS_MANAGE],
      { write: true, feature: 'hrms_attendance_sync' },
    );
    const { state } = auth;
    if (state.features.attendanceModuleSubscribed) {
      throw new BadRequestException({
        code: 'ATTENDANCE_MODULE_ACTIVE',
        message: 'Attendance module is subscribed on this workspace — use the Attendance tracker/approvals module instead of standalone HRMS manual import.',
      });
    }

    const boundedRows = dto.rows.slice(0, 500);
    const rowEmpIds = Array.from(new Set(boundedRows.map((r) => r.employeeId).filter(Boolean)));
    const rowShiftIds = Array.from(new Set(boundedRows.map((r) => r.shiftId).filter((v): v is string => Boolean(v))));
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'employee', ids: rowEmpIds, field: 'rows.employeeId', requireNotDeleted: true },
        { model: 'hrmsShiftDefinition', ids: rowShiftIds, field: 'rows.shiftId', requireNotDeleted: true },
      ]);
    } else {
      if (rowEmpIds.length > 0) {
        const empCount = await this.prisma.employee.count({ where: { workspaceId, id: { in: rowEmpIds }, deletedAt: null } });
        if (empCount !== rowEmpIds.length) {
          throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'One or more employeeId values do not belong to this workspace.' });
        }
      }
      if (rowShiftIds.length > 0) {
        const shiftCount = await this.prisma.hrmsShiftDefinition.count({ where: { workspaceId, id: { in: rowShiftIds }, deletedAt: null } });
        if (shiftCount !== rowShiftIds.length) {
          throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'One or more shiftId values do not belong to this workspace.' });
        }
      }
    }
    if (!auth.isOwner && auth.scope !== PermissionScope.ALL && rowEmpIds.length > 0) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (visible !== null && rowEmpIds.some((id) => !visible.includes(id))) {
        throw new ForbiddenException({
          code: 'ATTENDANCE_IMPORT_SCOPE_DENIED',
          message: 'You cannot import attendance for employees outside your authorized scope.',
        });
      }
    }

    const employees = await this.prisma.employee.findMany({
      where: { id: { in: rowEmpIds }, workspaceId, deletedAt: null },
      select: { id: true, userId: true },
    });
    const empById = new Map(employees.map((e) => [e.id, e]));

    const prepared: Array<{ row: (typeof boundedRows)[number]; emp: { id: string; userId: string | null }; dateKey: string; dt: Date }> = [];
    for (const row of boundedRows) {
      const emp = empById.get(row.employeeId);
      if (!emp) {
        throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid employeeId in attendance import.' });
      }
      const dateKey = row.date.slice(0, 10);
      const dt = dateKeyToUtcDate(dateKey);
      const [existingRec, lockedPeriod] = await Promise.all([
        this.prisma.attendanceRecord.findUnique({
          where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dt } },
          select: { id: true, payrollLockedAt: true, periodLockedAt: true },
        }),
        this.attendanceReconciliation ? this.attendanceReconciliation.isDatePeriodLocked(workspaceId, dateKey) : Promise.resolve(null),
      ]);
      if (existingRec?.payrollLockedAt || (existingRec as any)?.periodLockedAt || lockedPeriod) {
        throw new ConflictException({
          code: existingRec?.payrollLockedAt ? 'PAYROLL_PERIOD_LOCKED' : 'ATTENDANCE_PERIOD_LOCKED',
          message: `Cannot overwrite manual attendance on ${dateKey} because that period is locked.`,
        });
      }
      prepared.push({ row, emp, dateKey, dt });
    }

    const imported = await this.prisma.$transaction(async (tx) => {
      let count = 0;
      for (const { row, emp, dt } of prepared) {
        const normStatus = row.status.toUpperCase();
        await tx.attendanceRecord.upsert({
          where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dt } },
          create: {
            workspaceId,
            employeeId: emp.id,
            userId: emp.userId || null,
            date: dt,
            status: normStatus,
            checkInAt: row.checkInAt ? new Date(row.checkInAt) : null,
            checkOutAt: row.checkOutAt ? new Date(row.checkOutAt) : null,
            rawCheckInAt: row.checkInAt ? new Date(row.checkInAt) : null,
            rawCheckOutAt: row.checkOutAt ? new Date(row.checkOutAt) : null,
            rawSource: 'IMPORT',
            workMinutes: row.workMinutes ?? 0,
            payableUnits: normStatus === 'ABSENT' ? 0 : normStatus === 'HALF_DAY' ? 0.5 : 1,
            workMode: (row.workMode || 'ON_SITE').toUpperCase(),
            shiftId: row.shiftId || null,
            source: 'IMPORT',
            notes: row.notes || 'Manual HRMS import',
            approvedById: actorId,
            approvedAt: new Date(),
          },
          update: {
            status: normStatus,
            checkInAt: row.checkInAt ? new Date(row.checkInAt) : undefined,
            checkOutAt: row.checkOutAt ? new Date(row.checkOutAt) : undefined,
            ...(row.workMinutes !== undefined ? { workMinutes: row.workMinutes } : {}),
            payableUnits: normStatus === 'ABSENT' ? 0 : normStatus === 'HALF_DAY' ? 0.5 : 1,
            ...(row.workMode ? { workMode: row.workMode.toUpperCase() } : {}),
            ...(row.shiftId !== undefined ? { shiftId: row.shiftId } : {}),
            source: 'IMPORT',
            notes: row.notes || 'Manual HRMS import',
            approvedById: actorId,
            approvedAt: new Date(),
          },
        });
        count += 1;
      }
      return count;
    });

    if (this.attendanceReconciliation) {
      for (const { row, emp, dateKey } of prepared) {
        if (row.checkInAt || row.checkOutAt) {
          await this.attendanceReconciliation
            .recalculateEmployeeDay(workspaceId, emp.id, dateKey, { actorId })
            .catch(() => null);
        }
      }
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

  /** Credits compensatory off idempotently when an employee worked on an approved Holiday or Weekly Off. */
  async grantHolidayCompOff(actorId: string, workspaceId: string, attendanceRecordId: string, overrideDays?: number) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_WORKFORCE_REQUEST_APPROVE, PermissionKey.HRMS_LEAVE_MANAGE, PermissionKey.HRMS_ATTENDANCE_SYNC],
      { write: true, feature: 'hrms_leave' },
    );

    const rec = await this.prisma.attendanceRecord.findFirst({
      where: { id: attendanceRecordId, workspaceId },
      include: {
        employee: {
          select: {
            id: true,
            fullName: true,
            employeeCode: true,
            departmentId: true,
            branchId: true,
            teamId: true,
            categoryId: true,
            workLocation: true,
          },
        },
      },
    });
    if (!rec) throw new NotFoundException('Attendance record not found.');
    if (!rec.isHoliday && !rec.isWeeklyOff) {
      throw new BadRequestException('Holiday/weekly-off comp-off requires a holiday or weekly-off work record.');
    }
    if ((rec.workMinutes || 0) <= 0) {
      throw new BadRequestException('No logged work minutes exist on this holiday/weekly-off record.');
    }

    const [compType, wfPolicies, leavePolicies, payrollSettings] = await Promise.all([
      this.prisma.hrmsLeaveType.findFirst({ where: { workspaceId, code: 'COMPENSATORY', deletedAt: null } }),
      this.prisma.hrmsWorkforcePolicy.findMany({ where: { workspaceId, status: 'ACTIVE', category: { in: ['ATTENDANCE', 'OVERTIME'] } } }),
      this.prisma.hrmsLeavePolicy.findMany({ where: { workspaceId, isActive: true, deletedAt: null } }),
      this.prisma.hrmsPayrollSettings.findUnique({ where: { workspaceId } }),
    ]);
    if (!compType) {
      throw new NotFoundException('COMPENSATORY leave type is not configured in this workspace.');
    }

    const effPolicy = resolveAttendancePolicy({
      employee: rec.employee,
      policies: wfPolicies,
      referenceDate: rec.date,
    });
    const matchedLeavePol = matchLeavePolicy(leavePolicies, rec.employee, compType.id, rec.date);
    if ((matchedLeavePol as any)?.compOffEnabled === false && !effPolicy.compOffEnabled) {
      throw new BadRequestException({
        code: 'COMP_OFF_DISABLED',
        message: 'Compensatory off credits are disabled by leave/attendance policy for this employee.',
      });
    }

    if (
      payrollSettings?.overtimePayWithCompOffAllowed === false &&
      Number((rec as any).approvedOvertimeMinutes || 0) > 0
    ) {
      throw new ConflictException({
        code: 'COMP_OFF_OT_DOUBLE_CLAIM',
        message: 'Workspace payroll settings disallow granting compensatory off on a date that already has approved paid overtime.',
      });
    }

    const fullThresh = Math.max(60, effPolicy.compOffFullDayThresholdMinutes || 360);
    const halfThresh = Math.max(30, effPolicy.compOffHalfDayThresholdMinutes || 180);
    let creditDays = 0;
    if (overrideDays !== undefined && overrideDays > 0) {
      creditDays = Math.min(2, Math.max(0.5, overrideDays));
    } else if ((rec.workMinutes || 0) >= fullThresh) {
      creditDays = 1;
    } else if ((rec.workMinutes || 0) >= halfThresh) {
      creditDays = 0.5;
    } else {
      throw new BadRequestException({
        code: 'INSUFFICIENT_WORK_FOR_COMP_OFF',
        message: `Worked minutes (${rec.workMinutes || 0}m) is below the minimum half-day comp-off threshold (${halfThresh}m).`,
      });
    }

    const expiryDays = Number((matchedLeavePol as any)?.compOffExpiryDays || effPolicy.compOffExpiryDays || 90);
    const expiresAt = expiryDays > 0 ? new Date(rec.date.getTime() + expiryDays * 86_400_000) : null;
    const year = rec.date.getUTCFullYear();
    const idemp = `compoff_att:${rec.id}`;

    const existingLedger = await this.prisma.hrmsLeaveLedger.findFirst({
      where: { workspaceId, idempotencyKey: idemp },
    });
    if (existingLedger) {
      return { alreadyCredited: true, days: existingLedger.deltaDays, ledgerId: existingLedger.id, expiresAt: (existingLedger as any).expiresAt || null };
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hrms_lb:${workspaceId}:${rec.employeeId}:${compType.id}:${year}`}))`;
      const bal =
        (await tx.hrmsLeaveBalance.findUnique({
          where: {
            workspaceId_employeeId_leaveTypeId_year: {
              workspaceId,
              employeeId: rec.employeeId,
              leaveTypeId: compType.id,
              year,
            },
          },
        })) ||
        (await tx.hrmsLeaveBalance.create({
          data: { workspaceId, employeeId: rec.employeeId, leaveTypeId: compType.id, year },
        }));

      const updBal = await tx.hrmsLeaveBalance.update({
        where: { id: bal.id },
        data: { accrued: { increment: creditDays }, version: { increment: 1 } },
      });

      const ledger = await (tx.hrmsLeaveLedger as any).create({
        data: {
          workspaceId,
          employeeId: rec.employeeId,
          leaveTypeId: compType.id,
          year,
          entryType: 'COMP_OFF_CREDIT',
          deltaDays: creditDays,
          remainingDays: creditDays,
          balanceAfter: calculateAvailableBalance(updBal),
          referenceType: 'ATTENDANCE_RECORD',
          referenceId: rec.id,
          attendanceRecordId: rec.id,
          idempotencyKey: idemp,
          expiresAt,
          actorId,
          note: `Compensatory off credited for working ${rec.workMinutes} mins on ${rec.isHoliday ? 'holiday' : 'weekly off'} (${rec.date.toISOString().slice(0, 10)}${expiresAt ? `, expires ${expiresAt.toISOString().slice(0, 10)}` : ''})`,
        },
      });
      return { alreadyCredited: false, days: creditDays, ledgerId: ledger.id, balanceAfter: ledger.balanceAfter, expiresAt };
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: rec.employeeId,
      category: 'ORG',
      action: 'HOLIDAY_COMP_OFF_GRANTED',
      resourceType: 'attendance_record',
      resourceId: rec.id,
      summary: `Credited ${creditDays}d compensatory off to ${rec.employee.fullName} (${rec.employee.employeeCode}) for ${rec.date.toISOString().slice(0, 10)}`,
    });

    await this.outbox
      ?.recordEvent({
        eventType: 'hrms.compoff.credited',
        workspaceId,
        actorId,
        resourceType: 'attendance_record',
        resourceId: rec.id,
        data: { employeeId: rec.employeeId, days: creditDays, expiresAt: expiresAt?.toISOString() || null },
      })
      ?.catch(() => null);

    return result;
  }

  /** Task integration helper: returns OOO leave windows & holidays for employees so Tasks/Scheduling can avoid assignment conflicts. */
  async getTaskSchedulingAvailability(
    actorId: string,
    workspaceId: string,
    query: { from?: string; to?: string; userIds?: string[]; employeeIds?: string[] },
  ) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_VIEW, PermissionKey.HRMS_LEAVE_VIEW, PermissionKey.TASK_READ],
      { feature: 'hrms_leave', allowSelfServiceWhenRestricted: true },
    );
    const wsTz = await this.getWorkspaceTz(workspaceId);
    const now = new Date();
    const fromDate = query.from ? dateKeyToUtcDate(query.from.slice(0, 10)) : dateKeyToUtcDate(formatDateKeyInTz(now, wsTz));
    const toDate = query.to ? dateKeyToUtcDate(query.to.slice(0, 10)) : new Date(fromDate.getTime() + 14 * 86_400_000);

    const filterClauses: any[] = [];
    if (query.userIds?.length) filterClauses.push({ userId: { in: query.userIds } });
    if (query.employeeIds?.length) filterClauses.push({ employeeId: { in: query.employeeIds } });

    const leaves = await this.prisma.leaveRequest.findMany({
      where: {
        workspaceId,
        status: 'APPROVED',
        startDate: { lte: toDate },
        endDate: { gte: fromDate },
        ...(filterClauses.length > 0 ? { OR: filterClauses } : {}),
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
