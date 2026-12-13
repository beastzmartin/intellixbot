import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { TenantSecurityService } from '../../rbac/services/tenant-security.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { AttendanceReconciliationService } from '../../hr/services/attendance-reconciliation.service';
import { resolveAssignedShiftAssignment } from '../../hr/domain/attendance-calculator';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import { HrmsShiftsHolidaysService } from './hrms-shifts-holidays.service';
import {
  evaluateScheduleConflicts,
  expandRotationPattern,
  normalizeSchedulingConfig,
  rankSchedulingCandidates,
  ScheduleConflictItem,
} from '../domain/scheduling-engine.domain';
import {
  dateKeyToUtcDate,
  eachDateKey,
  getIsoWeekdayForKey,
} from '../domain/workforce-calculator';
import {
  AcknowledgeRosterDto,
  AssignOpenShiftDto,
  BulkAssignRosterDto,
  ClaimOpenShiftDto,
  CopyRosterPeriodDto,
  CreateOpenShiftDto,
  GenerateRotationScheduleDto,
  PublishRosterDto,
  SaveRosterDraftBatchDto,
  UpdateSchedulingConfigDto,
  UpsertEmployeeAvailabilityDto,
  UpsertRotationPatternDto,
  UpsertStaffingRequirementDto,
} from '../dto/hrms-scheduling.dto';

@Injectable()
export class HrmsSchedulingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    private readonly shiftsHolidays: HrmsShiftsHolidaysService,
    @Optional() private readonly notifications?: NotificationEngineService,
    @Optional() private readonly attendanceReconciliation?: AttendanceReconciliationService,
    @Optional() private readonly tenantSecurity?: TenantSecurityService,
  ) {}

  private async assertSlotNotPeriodLocked(workspaceId: string, dateKey: string) {
    if (!this.attendanceReconciliation) return;
    const locked = await this.attendanceReconciliation.isDatePeriodLocked(workspaceId, dateKey);
    if (locked) {
      throw new ConflictException({
        code: 'ATTENDANCE_PERIOD_LOCKED',
        message: `Date ${dateKey} belongs to a locked attendance/payroll period and cannot be modified.`,
      });
    }
  }

  private async resolveTargetEmployees(
    workspaceId: string,
    filter: {
      employeeIds?: string[];
      departmentId?: string;
      branchId?: string;
      teamId?: string;
      designationId?: string;
      scopeType?: string;
      scopeTargetId?: string | null;
    },
  ) {
    const scopeUpper = (filter.scopeType || '').toUpperCase();
    const where: Prisma.EmployeeWhereInput = {
      workspaceId,
      deletedAt: null,
      archivedAt: null,
      ...(filter.employeeIds?.length ? { id: { in: filter.employeeIds } } : {}),
      ...(filter.departmentId ? { departmentId: filter.departmentId } : {}),
      ...(filter.branchId ? { branchId: filter.branchId } : {}),
      ...(filter.teamId ? { teamId: filter.teamId } : {}),
      ...(filter.designationId ? { designationId: filter.designationId } : {}),
      ...(scopeUpper === 'EMPLOYEE' && filter.scopeTargetId ? { id: filter.scopeTargetId } : {}),
      ...(scopeUpper === 'TEAM' && filter.scopeTargetId ? { teamId: filter.scopeTargetId } : {}),
      ...(scopeUpper === 'DEPARTMENT' && filter.scopeTargetId ? { departmentId: filter.scopeTargetId } : {}),
      ...(scopeUpper === 'BRANCH' && filter.scopeTargetId ? { branchId: filter.scopeTargetId } : {}),
    };
    return this.prisma.employee.findMany({
      where,
      select: {
        id: true,
        userId: true,
        fullName: true,
        employeeCode: true,
        branchId: true,
        departmentId: true,
        teamId: true,
        designationId: true,
        workMode: true,
        joiningDate: true,
        exitDate: true,
        department: { select: { name: true } },
        branch: { select: { name: true } },
        team: { select: { name: true } },
      },
      orderBy: { fullName: 'asc' },
      take: 300,
    });
  }

  // ======================== ROTATION PATTERNS ========================

  async listRotationPatterns(actorId: string, workspaceId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.ATTENDANCE_VIEW],
      { feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );
    return (this.prisma as any).hrmsRotationPattern.findMany({
      where: { workspaceId },
      include: { _count: { select: { assignments: { where: { isActive: true } } } } },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
  }

  async upsertRotationPattern(actorId: string, workspaceId: string, dto: UpsertRotationPatternDto, patternId?: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );

    const code = dto.code.trim().toUpperCase();
    const seq = Array.isArray(dto.sequence) ? dto.sequence : [];
    if (seq.length === 0) {
      throw new BadRequestException('Rotation sequence must contain at least one slot.');
    }
    const referencedShiftIds = Array.from(new Set(seq.map((s) => s.shiftId).filter((id): id is string => Boolean(id))));
    if (referencedShiftIds.length > 0) {
      const validShifts = await this.prisma.hrmsShiftDefinition.findMany({
        where: { workspaceId, deletedAt: null, id: { in: referencedShiftIds } },
        select: { id: true },
      });
      if (validShifts.length !== referencedShiftIds.length) {
        throw new BadRequestException('One or more rotation sequence shiftIds do not exist in this workspace.');
      }
    }

    const effectiveFrom = dateKeyToUtcDate(dto.effectiveFrom.slice(0, 10));
    const effectiveTo = dto.effectiveTo ? dateKeyToUtcDate(dto.effectiveTo.slice(0, 10)) : null;
    if (effectiveTo && effectiveTo < effectiveFrom) {
      throw new BadRequestException('effectiveTo cannot be earlier than effectiveFrom.');
    }

    const duplicate = await (this.prisma as any).hrmsRotationPattern.findFirst({
      where: { workspaceId, code, ...(patternId ? { id: { not: patternId } } : {}) },
    });
    if (duplicate) throw new ConflictException(`Rotation pattern code '${code}' already exists.`);

    const scopeType = (dto.scopeType || 'WORKSPACE').toUpperCase();
    if (this.tenantSecurity && dto.scopeTargetId) {
      const targetModelMap: Record<string, { model: string; requireNotDeleted?: boolean }> = {
        DEPARTMENT: { model: 'department' },
        BRANCH: { model: 'hrmsBranch' },
        TEAM: { model: 'hrmsTeam' },
        DESIGNATION: { model: 'hrmsDesignation' },
        EMPLOYEE: { model: 'employee', requireNotDeleted: true },
      };
      const spec = targetModelMap[scopeType];
      if (spec) {
        await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
          { model: spec.model, ids: [dto.scopeTargetId], field: 'scopeTargetId', requireNotDeleted: spec.requireNotDeleted },
        ]);
      }
    }

    const data = {
      workspaceId,
      name: dto.name.trim(),
      code,
      description: dto.description?.trim() || null,
      patternType: (dto.patternType || 'WEEKLY').toUpperCase(),
      cycleDays: Math.max(1, dto.cycleDays),
      sequence: seq as unknown as Prisma.InputJsonValue,
      scopeType,
      scopeTargetId: dto.scopeTargetId || null,
      effectiveFrom,
      effectiveTo,
      defaultOffsetDays: dto.defaultOffsetDays ?? 0,
      isActive: dto.isActive ?? true,
      createdById: actorId,
    };

    const row = patternId
      ? this.tenantSecurity
        ? await this.tenantSecurity.atomicUpdateInWorkspace<any>('hrmsRotationPattern', patternId, workspaceId, data, {
            resourceLabel: 'Rotation pattern',
            code: 'ROTATION_PATTERN_NOT_FOUND',
          })
        : await (async () => {
            const exPat = await (this.prisma as any).hrmsRotationPattern.findFirst({ where: { id: patternId, workspaceId } });
            if (!exPat) throw new NotFoundException('Rotation pattern not found.');
            return (this.prisma as any).hrmsRotationPattern.update({ where: { id: exPat.id }, data });
          })()
      : await (this.prisma as any).hrmsRotationPattern.create({ data });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'ORG',
      action: patternId ? 'ROTATION_PATTERN_UPDATED' : 'ROTATION_PATTERN_CREATED',
      resourceType: 'hrms_rotation_pattern',
      resourceId: row.id,
      summary: `${row.name} (${row.code}, cycle ${row.cycleDays}d)`,
    });

    return row;
  }

  async previewRotationSchedule(actorId: string, workspaceId: string, dto: GenerateRotationScheduleDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.HRMS_SHIFTS_MANAGE],
      { feature: 'hrms_shifts' },
    );
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'employee', ids: dto.employeeIds || [], field: 'employeeIds', requireNotDeleted: true },
        { model: 'department', ids: [dto.departmentId], field: 'departmentId' },
        { model: 'hrmsBranch', ids: [dto.branchId], field: 'branchId' },
        { model: 'hrmsTeam', ids: [dto.teamId], field: 'teamId' },
      ]);
    }
    const pattern = await (this.prisma as any).hrmsRotationPattern.findFirst({
      where: { id: dto.patternId, workspaceId },
    });
    if (!pattern) throw new NotFoundException('Rotation pattern not found.');

    const fromKey = dto.from.slice(0, 10);
    const toKey = dto.to.slice(0, 10);
    let employees = await this.resolveTargetEmployees(workspaceId, {
      employeeIds: dto.employeeIds,
      departmentId: dto.departmentId,
      branchId: dto.branchId,
      teamId: dto.teamId,
      scopeType: pattern.scopeType,
      scopeTargetId: pattern.scopeTargetId,
    });
    if (!auth.isOwner && auth.scope !== PermissionScope.ALL) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (visible !== null) {
        if (dto.employeeIds?.length && dto.employeeIds.some((id) => !visible.includes(id))) {
          throw new ForbiddenException({ code: 'ROTATION_SCOPE_DENIED', message: 'You cannot schedule employees outside your authorized scope.' });
        }
        employees = employees.filter((e) => visible.includes(e.id));
      }
    }
    if (employees.length === 0) {
      return { pattern, from: fromKey, to: toKey, slots: [], skippedLockedCount: 0, conflicts: [] };
    }

    const fromUtc = dateKeyToUtcDate(fromKey);
    const toUtc = dateKeyToUtcDate(toKey);
    const empIds = employees.map((e) => e.id);
    const existingEntries = await (this.prisma.hrmsShiftRosterEntry as any).findMany({
      where: { workspaceId, employeeId: { in: empIds }, date: { gte: fromUtc, lte: toUtc } },
    });
    const existingMap = new Map<string, any>(
      existingEntries.map((r: any) => [`${r.employeeId}:${r.date.toISOString().slice(0, 10)}`, r]),
    );

    const slots: Array<{
      employeeId: string;
      employeeName: string;
      dateKey: string;
      cycleIndex: number;
      shiftId: string | null;
      isOff: boolean;
      workMode: string;
      willSkipOverride: boolean;
      blockingConflicts: ScheduleConflictItem[];
      warningConflicts: ScheduleConflictItem[];
    }> = [];
    const conflicts: ScheduleConflictItem[] = [];
    let skippedLockedCount = 0;

    for (let empIdx = 0; empIdx < employees.length; empIdx += 1) {
      const emp = employees[empIdx];
      const expanded = expandRotationPattern({
        pattern: {
          id: pattern.id,
          name: pattern.name,
          code: pattern.code,
          patternType: pattern.patternType,
          cycleDays: pattern.cycleDays,
          effectiveFrom: pattern.effectiveFrom,
          effectiveTo: pattern.effectiveTo,
          defaultOffsetDays: pattern.defaultOffsetDays,
          sequence: Array.isArray(pattern.sequence) ? pattern.sequence : [],
        },
        fromKey,
        toKey,
        employeeOffsetDays: dto.offsetDays ?? 0,
      });

      for (const cell of expanded) {
        const ex = existingMap.get(`${emp.id}:${cell.dateKey}`);
        const willSkipOverride = Boolean(ex?.isLockedOverride && !dto.overwriteManual);
        if (willSkipOverride) {
          skippedLockedCount += 1;
        }
        const status = cell.isOff ? 'OFF' : 'SCHEDULED';
        const c = await this.shiftsHolidays.checkSlotConflicts(
          workspaceId,
          emp.id,
          cell.dateKey,
          cell.shiftId,
          status,
          cell.workMode,
        );
        if (!willSkipOverride) {
          conflicts.push(...c.blocking, ...c.warnings);
        }
        slots.push({
          employeeId: emp.id,
          employeeName: emp.fullName,
          dateKey: cell.dateKey,
          cycleIndex: cell.cycleIndex,
          shiftId: cell.shiftId,
          isOff: cell.isOff,
          workMode: cell.workMode,
          willSkipOverride,
          blockingConflicts: c.blocking,
          warningConflicts: c.warnings,
        });
      }
    }

    return {
      pattern,
      from: fromKey,
      to: toKey,
      totalEmployees: employees.length,
      totalSlots: slots.length,
      skippedLockedCount,
      conflicts,
      slots,
    };
  }

  async applyRotationSchedule(actorId: string, workspaceId: string, dto: GenerateRotationScheduleDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    const preview = await this.previewRotationSchedule(actorId, workspaceId, dto);
    if (!auth.isOwner && auth.scope !== PermissionScope.ALL && preview.slots.length > 0) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (visible !== null && preview.slots.some((s) => !visible.includes(s.employeeId))) {
        throw new ForbiddenException({ code: 'ROTATION_SCOPE_DENIED', message: 'You cannot apply rotation schedules outside your authorized scope.' });
      }
    }
    const actionableSlots = preview.slots.filter((s) => !s.willSkipOverride);

    const blockingAll = actionableSlots.flatMap((s) => s.blockingConflicts);
    if (blockingAll.length > 0) {
      const canOverride = blockingAll.every((b) => b.overridable) && Boolean(dto.overrideConflictReason?.trim());
      if (!canOverride) {
        throw new ConflictException({
          code: 'SCHEDULE_CONFLICT',
          message: `Rotation generation blocked by ${blockingAll.length} scheduling conflict(s): ${blockingAll[0].message}`,
          conflicts: blockingAll.slice(0, 20),
        });
      }
    }

    const shifts = await this.prisma.hrmsShiftDefinition.findMany({
      where: { workspaceId, deletedAt: null },
      select: { id: true, currentVersion: true },
    });
    const shiftVerById = new Map(shifts.map((s) => [s.id, s.currentVersion ?? 1]));
    const publishState = dto.publishState === 'DRAFT' ? 'DRAFT' : 'PUBLISHED';
    const now = new Date();

    const lockCache = new Map<string, boolean>();
    let generatedCount = 0;
    let skippedLockedPeriodCount = 0;
    const touchedEmpIds = new Set<string>();

    await this.prisma.$transaction(async (tx: any) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rot:${workspaceId}:${dto.patternId}`}))`;

      for (const slot of actionableSlots) {
        if (!lockCache.has(slot.dateKey)) {
          const locked = this.attendanceReconciliation
            ? Boolean(await this.attendanceReconciliation.isDatePeriodLocked(workspaceId, slot.dateKey))
            : false;
          lockCache.set(slot.dateKey, locked);
        }
        if (lockCache.get(slot.dateKey)) {
          skippedLockedPeriodCount += 1;
          continue;
        }
        const dt = dateKeyToUtcDate(slot.dateKey);
        const status = slot.isOff ? 'OFF' : 'SCHEDULED';
        const ver = slot.shiftId ? (shiftVerById.get(slot.shiftId) ?? 1) : null;

        if (publishState === 'DRAFT') {
          await tx.hrmsShiftRosterEntry.upsert({
            where: { workspaceId_employeeId_date: { workspaceId, employeeId: slot.employeeId, date: dt } },
            create: {
              workspaceId,
              employeeId: slot.employeeId,
              shiftId: null,
              date: dt,
              status,
              workMode: slot.workMode,
              publishState: 'DRAFT',
              draftShiftId: slot.shiftId,
              draftStatus: status,
              draftWorkMode: slot.workMode,
              draftNotes: `Rotation: ${preview.pattern.name}`,
              source: 'ROTATION',
              isLockedOverride: false,
              updatedById: actorId,
            },
            update: {
              publishState: 'DRAFT',
              draftShiftId: slot.shiftId,
              draftStatus: status,
              draftWorkMode: slot.workMode,
              draftNotes: `Rotation: ${preview.pattern.name}`,
              source: 'ROTATION',
              ...(dto.overwriteManual ? { isLockedOverride: false } : {}),
              updatedById: actorId,
            },
          });
        } else {
          await tx.hrmsShiftRosterEntry.upsert({
            where: { workspaceId_employeeId_date: { workspaceId, employeeId: slot.employeeId, date: dt } },
            create: {
              workspaceId,
              employeeId: slot.employeeId,
              shiftId: slot.shiftId,
              shiftVersion: ver,
              date: dt,
              status,
              workMode: slot.workMode,
              notes: `Rotation: ${preview.pattern.name}`,
              publishState: 'PUBLISHED',
              source: 'ROTATION',
              isLockedOverride: false,
              publishedAt: now,
              publishedById: actorId,
              updatedById: actorId,
            },
            update: {
              shiftId: slot.shiftId,
              shiftVersion: ver,
              status,
              workMode: slot.workMode,
              notes: `Rotation: ${preview.pattern.name}`,
              publishState: 'PUBLISHED',
              draftShiftId: null,
              draftStatus: null,
              draftWorkMode: null,
              draftNotes: null,
              source: 'ROTATION',
              ...(dto.overwriteManual ? { isLockedOverride: false } : {}),
              publishedAt: now,
              publishedById: actorId,
              updatedById: actorId,
            },
          });
        }
        generatedCount += 1;
        touchedEmpIds.add(slot.employeeId);
      }
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'ORG',
      action: 'ROTATION_SCHEDULE_GENERATED',
      resourceType: 'hrms_rotation_pattern',
      resourceId: dto.patternId,
      summary: `Generated ${generatedCount} rotation slot(s) (${publishState}) from ${preview.from} to ${preview.to}`,
      metadata: {
        skippedLockedOverrideCount: preview.skippedLockedCount,
        skippedLockedPeriodCount,
        overrideConflictReason: dto.overrideConflictReason || null,
      },
    });

    if (publishState === 'PUBLISHED' && touchedEmpIds.size > 0) {
      await this.shiftsHolidays.safeReconcileDates(workspaceId, preview.from, preview.to, Array.from(touchedEmpIds));
    }

    return {
      patternId: dto.patternId,
      from: preview.from,
      to: preview.to,
      publishState,
      generatedCount,
      skippedLockedOverrideCount: preview.skippedLockedCount,
      skippedLockedPeriodCount,
      affectedEmployeeCount: touchedEmpIds.size,
      warnings: preview.slots.flatMap((s) => s.warningConflicts),
    };
  }

  // ======================== BULK ROSTER, COPY, DRAFT BATCH & PUBLISH ========================

  async bulkAssignRoster(actorId: string, workspaceId: string, dto: BulkAssignRosterDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );

    const fromKey = dto.from.slice(0, 10);
    const toKey = dto.to.slice(0, 10);
    const dateKeys = eachDateKey(fromKey, toKey, 93).filter((dk) =>
      dto.daysOfWeek && dto.daysOfWeek.length > 0 ? dto.daysOfWeek.includes(getIsoWeekdayForKey(dk)) : true,
    );
    const empIds = Array.from(new Set(dto.employeeIds));
    if (empIds.length === 0 || dateKeys.length === 0) {
      return { updatedCount: 0, skippedLockedOverrideCount: 0, warnings: [] };
    }
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'employee', ids: empIds, field: 'employeeIds', requireNotDeleted: true },
      ]);
    } else {
      const validEmps = await this.prisma.employee.findMany({ where: { id: { in: empIds }, workspaceId, deletedAt: null }, select: { id: true } });
      if (validEmps.length !== empIds.length) {
        throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'One or more employeeIds do not belong to this workspace.' });
      }
    }
    if (!auth.isOwner && auth.scope !== PermissionScope.ALL) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (visible !== null && empIds.some((id) => !visible.includes(id))) {
        throw new ForbiddenException({ code: 'ROSTER_SCOPE_DENIED', message: 'You cannot bulk-assign roster entries outside your authorized scope.' });
      }
    }

    const shift = dto.shiftId
      ? await this.prisma.hrmsShiftDefinition.findFirst({ where: { id: dto.shiftId, workspaceId, deletedAt: null } })
      : null;
    if (dto.shiftId && !shift) throw new NotFoundException('Shift definition not found.');

    const nextStatus = (dto.status || 'SCHEDULED').toUpperCase();
    const nextWorkMode = (dto.workMode || 'ON_SITE').toUpperCase();
    const isDraft = dto.publishState === 'DRAFT';
    const existingEntries = await (this.prisma.hrmsShiftRosterEntry as any).findMany({
      where: { workspaceId, employeeId: { in: empIds }, date: { gte: dateKeyToUtcDate(fromKey), lte: dateKeyToUtcDate(toKey) } },
    });
    const existingMap = new Map<string, any>(
      existingEntries.map((r: any) => [`${r.employeeId}:${r.date.toISOString().slice(0, 10)}`, r]),
    );

    const blockingAll: ScheduleConflictItem[] = [];
    const warningsAll: ScheduleConflictItem[] = [];
    const actionable: Array<{ employeeId: string; dateKey: string }> = [];
    let skippedLockedOverrideCount = 0;

    for (const dk of dateKeys) {
      await this.assertSlotNotPeriodLocked(workspaceId, dk);
      for (const employeeId of empIds) {
        const ex = existingMap.get(`${employeeId}:${dk}`);
        if (ex?.isLockedOverride && !dto.overwriteManual) {
          skippedLockedOverrideCount += 1;
          continue;
        }
        const c = await this.shiftsHolidays.checkSlotConflicts(workspaceId, employeeId, dk, dto.shiftId ?? null, nextStatus, nextWorkMode);
        blockingAll.push(...c.blocking);
        warningsAll.push(...c.warnings);
        actionable.push({ employeeId, dateKey: dk });
      }
    }

    if (blockingAll.length > 0) {
      const canOverride = blockingAll.every((b) => b.overridable) && Boolean(dto.overrideConflictReason?.trim());
      if (!canOverride) {
        throw new ConflictException({
          code: 'SCHEDULE_CONFLICT',
          message: blockingAll[0].message,
          conflicts: blockingAll.slice(0, 20),
          warnings: warningsAll.slice(0, 20),
        });
      }
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx: any) => {
      for (const item of actionable) {
        const dt = dateKeyToUtcDate(item.dateKey);
        if (isDraft) {
          await tx.hrmsShiftRosterEntry.upsert({
            where: { workspaceId_employeeId_date: { workspaceId, employeeId: item.employeeId, date: dt } },
            create: {
              workspaceId,
              employeeId: item.employeeId,
              shiftId: null,
              date: dt,
              status: nextStatus,
              workMode: nextWorkMode,
              publishState: 'DRAFT',
              draftShiftId: dto.shiftId ?? null,
              draftStatus: nextStatus,
              draftWorkMode: nextWorkMode,
              draftNotes: dto.notes?.trim() || null,
              source: 'MANUAL',
              isLockedOverride: dto.isLockedOverride ?? true,
              updatedById: actorId,
            },
            update: {
              publishState: 'DRAFT',
              draftShiftId: dto.shiftId ?? null,
              draftStatus: nextStatus,
              draftWorkMode: nextWorkMode,
              draftNotes: dto.notes?.trim() || null,
              source: 'MANUAL',
              ...(dto.isLockedOverride !== undefined ? { isLockedOverride: dto.isLockedOverride } : {}),
              updatedById: actorId,
            },
          });
        } else {
          await tx.hrmsShiftRosterEntry.upsert({
            where: { workspaceId_employeeId_date: { workspaceId, employeeId: item.employeeId, date: dt } },
            create: {
              workspaceId,
              employeeId: item.employeeId,
              shiftId: dto.shiftId ?? null,
              shiftVersion: shift?.currentVersion ?? null,
              date: dt,
              status: nextStatus,
              workMode: nextWorkMode,
              notes: dto.notes?.trim() || null,
              publishState: 'PUBLISHED',
              source: 'MANUAL',
              isLockedOverride: dto.isLockedOverride ?? true,
              publishedAt: now,
              publishedById: actorId,
              updatedById: actorId,
            },
            update: {
              shiftId: dto.shiftId ?? null,
              shiftVersion: shift?.currentVersion ?? null,
              status: nextStatus,
              workMode: nextWorkMode,
              notes: dto.notes?.trim() || null,
              publishState: 'PUBLISHED',
              draftShiftId: null,
              draftStatus: null,
              draftWorkMode: null,
              draftNotes: null,
              source: 'MANUAL',
              ...(dto.isLockedOverride !== undefined ? { isLockedOverride: dto.isLockedOverride } : {}),
              publishedAt: now,
              publishedById: actorId,
              updatedById: actorId,
            },
          });
        }
      }
    });

    if (!isDraft && actionable.length > 0) {
      await this.shiftsHolidays.safeReconcileDates(workspaceId, fromKey, toKey, empIds);
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'ORG',
      action: 'ROSTER_BULK_ASSIGNED',
      resourceType: 'hrms_shift_roster_entry',
      summary: `Bulk assigned ${actionable.length} roster slot(s) (${isDraft ? 'DRAFT' : 'PUBLISHED'})`,
    });

    return { updatedCount: actionable.length, skippedLockedOverrideCount, warnings: warningsAll };
  }

  async copyRosterPeriod(actorId: string, workspaceId: string, dto: CopyRosterPeriodDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'employee', ids: dto.employeeIds || [], field: 'employeeIds', requireNotDeleted: true },
        { model: 'department', ids: [dto.departmentId], field: 'departmentId' },
        { model: 'hrmsBranch', ids: [dto.branchId], field: 'branchId' },
      ]);
    }

    const srcFromKey = dto.sourceFrom.slice(0, 10);
    const srcToKey = dto.sourceTo.slice(0, 10);
    const dstFromKey = dto.targetFrom.slice(0, 10);
    const srcDates = eachDateKey(srcFromKey, srcToKey, 62);
    let employees = await this.resolveTargetEmployees(workspaceId, {
      employeeIds: dto.employeeIds,
      departmentId: dto.departmentId,
      branchId: dto.branchId,
    });
    if (!auth.isOwner && auth.scope !== PermissionScope.ALL) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (visible !== null) {
        if (dto.employeeIds?.length && dto.employeeIds.some((id) => !visible.includes(id))) {
          throw new ForbiddenException({ code: 'ROSTER_SCOPE_DENIED', message: 'You cannot copy roster entries outside your authorized scope.' });
        }
        employees = employees.filter((e) => visible.includes(e.id));
      }
    }
    const empIds = employees.map((e) => e.id);
    if (empIds.length === 0 || srcDates.length === 0) return { copiedCount: 0, skippedLockedOverrideCount: 0 };

    const srcEntries = await (this.prisma.hrmsShiftRosterEntry as any).findMany({
      where: {
        workspaceId,
        employeeId: { in: empIds },
        date: { gte: dateKeyToUtcDate(srcFromKey), lte: dateKeyToUtcDate(srcToKey) },
      },
      include: { shift: true },
    });

    const srcMap = new Map<string, any>(
      srcEntries.map((r: any) => [`${r.employeeId}:${r.date.toISOString().slice(0, 10)}`, r]),
    );
    const srcFromMs = dateKeyToUtcDate(srcFromKey).getTime();
    const dstFromMs = dateKeyToUtcDate(dstFromKey).getTime();
    const shiftDeltaDays = Math.round((dstFromMs - srcFromMs) / 86_400_000);
    const dstKeys = srcDates.map((dk) => {
      const d = dateKeyToUtcDate(dk);
      d.setUTCDate(d.getUTCDate() + shiftDeltaDays);
      return { srcKey: dk, dstKey: d.toISOString().slice(0, 10) };
    });
    const dstFromActual = dstKeys[0].dstKey;
    const dstToActual = dstKeys[dstKeys.length - 1].dstKey;

    for (const pair of dstKeys) {
      await this.assertSlotNotPeriodLocked(workspaceId, pair.dstKey);
    }

    const existingDst = await (this.prisma.hrmsShiftRosterEntry as any).findMany({
      where: { workspaceId, employeeId: { in: empIds }, date: { gte: dateKeyToUtcDate(dstFromActual), lte: dateKeyToUtcDate(dstToActual) } },
    });
    const dstMap = new Map<string, any>(
      existingDst.map((r: any) => [`${r.employeeId}:${r.date.toISOString().slice(0, 10)}`, r]),
    );

    const publishState = dto.publishState === 'DRAFT' ? 'DRAFT' : 'PUBLISHED';
    const now = new Date();
    let copiedCount = 0;
    let skippedLockedOverrideCount = 0;
    const warnings: ScheduleConflictItem[] = [];

    await this.prisma.$transaction(async (tx: any) => {
      for (const empId of empIds) {
        for (const pair of dstKeys) {
          const src = srcMap.get(`${empId}:${pair.srcKey}`);
          if (!src) continue;
          const dstEx = dstMap.get(`${empId}:${pair.dstKey}`);
          if (dstEx?.isLockedOverride && !dto.overwriteManual) {
            skippedLockedOverrideCount += 1;
            continue;
          }
          const shiftId = src.draftShiftId || src.shiftId || null;
          const status = src.draftStatus || src.status || 'SCHEDULED';
          const workMode = src.draftWorkMode || src.workMode || 'ON_SITE';
          const c = await this.shiftsHolidays.checkSlotConflicts(workspaceId, empId, pair.dstKey, shiftId, status, workMode);
          warnings.push(...c.warnings);
          if (c.blocking.length > 0 && c.blocking.some((b) => !b.overridable)) continue;

          const dt = dateKeyToUtcDate(pair.dstKey);
          if (publishState === 'DRAFT') {
            await tx.hrmsShiftRosterEntry.upsert({
              where: { workspaceId_employeeId_date: { workspaceId, employeeId: empId, date: dt } },
              create: {
                workspaceId,
                employeeId: empId,
                date: dt,
                status,
                workMode,
                publishState: 'DRAFT',
                draftShiftId: shiftId,
                draftStatus: status,
                draftWorkMode: workMode,
                draftNotes: src.draftNotes ?? src.notes ?? null,
                source: 'COPY',
                updatedById: actorId,
              },
              update: {
                publishState: 'DRAFT',
                draftShiftId: shiftId,
                draftStatus: status,
                draftWorkMode: workMode,
                draftNotes: src.draftNotes ?? src.notes ?? null,
                source: 'COPY',
                updatedById: actorId,
              },
            });
          } else {
            await tx.hrmsShiftRosterEntry.upsert({
              where: { workspaceId_employeeId_date: { workspaceId, employeeId: empId, date: dt } },
              create: {
                workspaceId,
                employeeId: empId,
                shiftId,
                shiftVersion: src.shift?.currentVersion ?? src.shiftVersion ?? null,
                date: dt,
                status,
                workMode,
                notes: src.draftNotes ?? src.notes ?? null,
                publishState: 'PUBLISHED',
                source: 'COPY',
                publishedAt: now,
                publishedById: actorId,
                updatedById: actorId,
              },
              update: {
                shiftId,
                shiftVersion: src.shift?.currentVersion ?? src.shiftVersion ?? null,
                status,
                workMode,
                notes: src.draftNotes ?? src.notes ?? null,
                publishState: 'PUBLISHED',
                draftShiftId: null,
                draftStatus: null,
                draftWorkMode: null,
                draftNotes: null,
                source: 'COPY',
                publishedAt: now,
                publishedById: actorId,
                updatedById: actorId,
              },
            });
          }
          copiedCount += 1;
        }
      }
    });

    if (publishState === 'PUBLISHED' && copiedCount > 0) {
      await this.shiftsHolidays.safeReconcileDates(workspaceId, dstFromActual, dstToActual, empIds);
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'ORG',
      action: 'ROSTER_PERIOD_COPIED',
      resourceType: 'hrms_shift_roster_entry',
      summary: `Copied ${copiedCount} slot(s) from ${srcFromKey}..${srcToKey} to ${dstFromActual}..${dstToActual} (${publishState})`,
    });

    return { copiedCount, skippedLockedOverrideCount, targetFrom: dstFromActual, targetTo: dstToActual, warnings };
  }

  async saveDraftBatch(actorId: string, workspaceId: string, dto: SaveRosterDraftBatchDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    const items = Array.isArray(dto.entries) ? dto.entries : [];
    if (items.length === 0) return { savedCount: 0, entries: [], warnings: [] };

    const itemEmpIds = Array.from(new Set(items.map((i) => i.employeeId).filter(Boolean)));
    const itemShiftIds = Array.from(new Set(items.map((i) => i.shiftId).filter((v): v is string => Boolean(v))));
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'employee', ids: itemEmpIds, field: 'entries.employeeId', requireNotDeleted: true },
        { model: 'hrmsShiftDefinition', ids: itemShiftIds, field: 'entries.shiftId', requireNotDeleted: true },
      ]);
    } else {
      if (itemEmpIds.length > 0) {
        const count = await this.prisma.employee.count({ where: { workspaceId, id: { in: itemEmpIds }, deletedAt: null } });
        if (count !== itemEmpIds.length) {
          throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'One or more employeeId values do not belong to this workspace.' });
        }
      }
      if (itemShiftIds.length > 0) {
        const count = await this.prisma.hrmsShiftDefinition.count({ where: { workspaceId, id: { in: itemShiftIds }, deletedAt: null } });
        if (count !== itemShiftIds.length) {
          throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'One or more shiftId values do not belong to this workspace.' });
        }
      }
    }
    if (!auth.isOwner && auth.scope !== PermissionScope.ALL && itemEmpIds.length > 0) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (visible !== null && itemEmpIds.some((id) => !visible.includes(id))) {
        throw new ForbiddenException({ code: 'ROSTER_SCOPE_DENIED', message: 'You cannot save draft roster entries outside your authorized scope.' });
      }
    }

    const blockingAll: ScheduleConflictItem[] = [];
    const warningsAll: ScheduleConflictItem[] = [];

    for (const item of items) {
      const dk = item.date.slice(0, 10);
      await this.assertSlotNotPeriodLocked(workspaceId, dk);
      const status = (item.status || 'SCHEDULED').toUpperCase();
      const workMode = (item.workMode || 'ON_SITE').toUpperCase();
      const c = await this.shiftsHolidays.checkSlotConflicts(workspaceId, item.employeeId, dk, item.shiftId ?? null, status, workMode);
      blockingAll.push(...c.blocking);
      warningsAll.push(...c.warnings);
    }

    if (blockingAll.length > 0) {
      const canOverride = blockingAll.every((b) => b.overridable) && Boolean(dto.overrideConflictReason?.trim());
      if (!canOverride) {
        throw new ConflictException({
          code: 'SCHEDULE_CONFLICT',
          message: blockingAll[0].message,
          conflicts: blockingAll.slice(0, 20),
          warnings: warningsAll.slice(0, 20),
        });
      }
    }

    const saved = await this.prisma.$transaction(async (tx: any) => {
      const out = [];
      for (const item of items) {
        const dt = dateKeyToUtcDate(item.date.slice(0, 10));
        const status = (item.status || 'SCHEDULED').toUpperCase();
        const workMode = (item.workMode || 'ON_SITE').toUpperCase();
        const row = await tx.hrmsShiftRosterEntry.upsert({
          where: { workspaceId_employeeId_date: { workspaceId, employeeId: item.employeeId, date: dt } },
          create: {
            workspaceId,
            employeeId: item.employeeId,
            shiftId: null,
            date: dt,
            status,
            workMode,
            publishState: 'DRAFT',
            draftShiftId: item.shiftId ?? null,
            draftStatus: status,
            draftWorkMode: workMode,
            draftNotes: item.notes?.trim() || null,
            source: 'MANUAL',
            isLockedOverride: item.isLockedOverride ?? true,
            updatedById: actorId,
          },
          update: {
            publishState: 'DRAFT',
            draftShiftId: item.shiftId ?? null,
            draftStatus: status,
            draftWorkMode: workMode,
            draftNotes: item.notes?.trim() || null,
            source: 'MANUAL',
            ...(item.isLockedOverride !== undefined ? { isLockedOverride: item.isLockedOverride } : {}),
            updatedById: actorId,
          },
        });
        out.push(row);
      }
      return out;
    });

    return { savedCount: saved.length, entries: saved, warnings: warningsAll };
  }

  async getPublicationDiff(
    actorId: string,
    workspaceId: string,
    query: { from: string; to: string; departmentId?: string; branchId?: string },
  ) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { feature: 'hrms_shifts' },
    );
    const fromKey = query.from.slice(0, 10);
    const toKey = query.to.slice(0, 10);
    const fromDate = dateKeyToUtcDate(fromKey);
    const toDate = dateKeyToUtcDate(toKey);

    const draftEntries = await (this.prisma.hrmsShiftRosterEntry as any).findMany({
      where: {
        workspaceId,
        date: { gte: fromDate, lte: toDate },
        publishState: { in: ['DRAFT', 'SCHEDULED'] },
        employee: {
          deletedAt: null,
          ...(query.departmentId ? { departmentId: query.departmentId } : {}),
          ...(query.branchId ? { branchId: query.branchId } : {}),
        },
      },
      include: {
        employee: { select: { id: true, userId: true, fullName: true, employeeCode: true } },
        shift: { select: { id: true, code: true, name: true } },
        draftShift: { select: { id: true, code: true, name: true } },
      },
      orderBy: [{ date: 'asc' }],
    });

    const blockingConflicts: ScheduleConflictItem[] = [];
    const warningConflicts: ScheduleConflictItem[] = [];
    for (const d of draftEntries) {
      const dk = d.date.toISOString().slice(0, 10);
      const c = await this.shiftsHolidays.checkSlotConflicts(
        workspaceId,
        d.employeeId,
        dk,
        d.draftShiftId ?? d.shiftId ?? null,
        d.draftStatus || d.status,
        d.draftWorkMode || d.workMode,
      );
      blockingConflicts.push(...c.blocking);
      warningConflicts.push(...c.warnings);
    }

    const affectedEmpMap = new Map<string, { id: string; userId: string | null; fullName: string; employeeCode: string }>();
    for (const d of draftEntries) {
      if (d.employee) affectedEmpMap.set(d.employee.id, d.employee);
    }

    return {
      from: fromKey,
      to: toKey,
      changeCount: draftEntries.length,
      affectedEmployees: Array.from(affectedEmpMap.values()),
      changes: draftEntries.map((d: any) => ({
        id: d.id,
        employeeId: d.employeeId,
        employeeName: d.employee?.fullName || 'Employee',
        date: d.date.toISOString().slice(0, 10),
        previousShift: d.shift ? `${d.shift.name} (${d.shift.code})` : null,
        previousStatus: d.shiftId ? d.status : null,
        nextShift: d.draftShift ? `${d.draftShift.name} (${d.draftShift.code})` : null,
        nextStatus: d.draftStatus || d.status,
        nextWorkMode: d.draftWorkMode || d.workMode,
        publishState: d.publishState,
      })),
      blockingConflicts,
      warningConflicts,
    };
  }

  async publishRoster(actorId: string, workspaceId: string, dto: PublishRosterDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'employee', ids: dto.employeeIds || [], field: 'employeeIds', requireNotDeleted: true },
        { model: 'department', ids: [dto.departmentId], field: 'departmentId' },
        { model: 'hrmsBranch', ids: [dto.branchId], field: 'branchId' },
      ]);
    }

    const fromKey = dto.from.slice(0, 10);
    const toKey = dto.to.slice(0, 10);
    const fromDate = dateKeyToUtcDate(fromKey);
    const toDate = dateKeyToUtcDate(toKey);
    const scheduledFor = dto.scheduledFor ? new Date(dto.scheduledFor) : null;
    const isScheduledFuture = Boolean(scheduledFor && scheduledFor.getTime() > Date.now() + 5_000);

    const targets = await (this.prisma.hrmsShiftRosterEntry as any).findMany({
      where: {
        workspaceId,
        date: { gte: fromDate, lte: toDate },
        publishState: { in: ['DRAFT', 'SCHEDULED'] },
        ...(dto.employeeIds?.length ? { employeeId: { in: dto.employeeIds } } : {}),
        employee: {
          deletedAt: null,
          ...(dto.departmentId ? { departmentId: dto.departmentId } : {}),
          ...(dto.branchId ? { branchId: dto.branchId } : {}),
        },
      },
      include: {
        employee: { select: { id: true, userId: true, fullName: true } },
        draftShift: { select: { id: true, currentVersion: true } },
        shift: { select: { id: true, currentVersion: true } },
      },
    });
    if (!auth.isOwner && auth.scope !== PermissionScope.ALL && targets.length > 0) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (visible !== null && targets.some((t: any) => !visible.includes(t.employeeId))) {
        throw new ForbiddenException({ code: 'ROSTER_SCOPE_DENIED', message: 'You cannot publish roster entries outside your authorized scope.' });
      }
    }

    if (targets.length === 0) {
      throw new BadRequestException('No unpublished draft or scheduled roster changes exist in the selected window.');
    }

    const blockingAll: ScheduleConflictItem[] = [];
    for (const row of targets) {
      const dk = row.date.toISOString().slice(0, 10);
      await this.assertSlotNotPeriodLocked(workspaceId, dk);
      const c = await this.shiftsHolidays.checkSlotConflicts(
        workspaceId,
        row.employeeId,
        dk,
        row.draftShiftId ?? row.shiftId ?? null,
        row.draftStatus || row.status,
        row.draftWorkMode || row.workMode,
      );
      blockingAll.push(...c.blocking);
    }

    if (blockingAll.length > 0) {
      const canOverride = blockingAll.every((b) => b.overridable) && Boolean(dto.overrideConflictReason?.trim());
      if (!canOverride) {
        throw new ConflictException({
          code: 'SCHEDULE_CONFLICT',
          message: `Cannot publish roster due to ${blockingAll.length} blocking conflict(s): ${blockingAll[0].message}`,
          conflicts: blockingAll.slice(0, 20),
        });
      }
    }

    const latestPub = await (this.prisma as any).hrmsRosterPublication.findFirst({
      where: { workspaceId },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    const nextVersion = (latestPub?.version ?? 0) + 1;
    const now = new Date();
    const affectedEmps = new Map<string, { id: string; userId: string | null; fullName: string }>();
    for (const t of targets) {
      if (t.employee) affectedEmps.set(t.employee.id, t.employee);
    }

    const publication = await this.prisma.$transaction(async (tx: any) => {
      const pub = await tx.hrmsRosterPublication.create({
        data: {
          workspaceId,
          version: nextVersion,
          fromDate,
          toDate,
          status: isScheduledFuture ? 'SCHEDULED' : 'PUBLISHED',
          scheduledFor: isScheduledFuture ? scheduledFor : null,
          requiresAcknowledgment: dto.requiresAcknowledgment ?? false,
          affectedEmployeeCount: affectedEmps.size,
          changeSummary: {
            changedEntries: targets.length,
            employeeIds: Array.from(affectedEmps.keys()),
            overrideConflictReason: dto.overrideConflictReason || null,
          },
          notes: dto.notes?.trim() || null,
          publishedById: isScheduledFuture ? null : actorId,
          publishedAt: isScheduledFuture ? null : now,
        },
      });

      for (const row of targets) {
        if (isScheduledFuture) {
          await tx.hrmsShiftRosterEntry.update({
            where: { id: row.id },
            data: {
              publishState: 'SCHEDULED',
              scheduledPublishAt: scheduledFor,
              publicationId: pub.id,
              updatedById: actorId,
            },
          });
        } else {
          const finalShiftId = row.draftShiftId !== null ? row.draftShiftId : row.shiftId;
          const finalVer = row.draftShift?.currentVersion ?? row.shift?.currentVersion ?? row.shiftVersion ?? null;
          await tx.hrmsShiftRosterEntry.update({
            where: { id: row.id },
            data: {
              shiftId: finalShiftId,
              shiftVersion: finalVer,
              status: row.draftStatus || row.status,
              workMode: row.draftWorkMode || row.workMode,
              notes: row.draftNotes !== null && row.draftNotes !== undefined ? row.draftNotes : row.notes,
              publishState: 'PUBLISHED',
              draftShiftId: null,
              draftStatus: null,
              draftWorkMode: null,
              draftNotes: null,
              scheduledPublishAt: null,
              publicationId: pub.id,
              publishedAt: now,
              publishedById: actorId,
              acknowledgedAt: null,
              acknowledgedById: null,
              updatedById: actorId,
            },
          });
        }
      }

      return pub;
    });

    if (!isScheduledFuture) {
      if (dto.notifyEmployees !== false) {
        await this.notifyAffectedEmployeesOnPublish(workspaceId, publication, Array.from(affectedEmps.values()), actorId, fromKey, toKey, targets.length);
      }
      await this.shiftsHolidays.safeReconcileDates(workspaceId, fromKey, toKey, Array.from(affectedEmps.keys()));
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'ORG',
      action: isScheduledFuture ? 'ROSTER_PUBLICATION_SCHEDULED' : 'ROSTER_PUBLISHED',
      resourceType: 'hrms_roster_publication',
      resourceId: publication.id,
      summary: `${isScheduledFuture ? 'Scheduled' : 'Published'} roster v${publication.version} (${fromKey}..${toKey}, ${targets.length} slot(s), ${affectedEmps.size} employee(s))`,
    });

    return publication;
  }

  private async notifyAffectedEmployeesOnPublish(
    workspaceId: string,
    publication: { id: string; version: number },
    affectedEmployees: Array<{ id: string; userId: string | null; fullName: string }>,
    actorId: string | null,
    fromKey: string,
    toKey: string,
    changedCount: number,
  ) {
    if (!this.notifications) return;
    for (const emp of affectedEmployees) {
      if (!emp.userId) continue;
      await this.notifications
        .dispatch({
          eventKey: 'hrms.roster.published',
          workspaceId,
          actorId: actorId || emp.userId,
          targetUserId: emp.userId,
          recipientUserIds: [emp.userId],
          resourceType: 'HRMS_ROSTER_PUBLICATION',
          resourceId: publication.id,
          occurrenceKey: `roster_pub:${publication.id}:${emp.id}`,
          variables: {
            user_name: emp.fullName,
            date_range: `${fromKey} to ${toKey}`,
            schedule_version: String(publication.version),
            change_summary: `${changedCount} schedule update(s)`,
          },
        })
        .catch(() => null);
    }
  }

  async processScheduledPublications(now: Date = new Date()) {
    const duePublications = await (this.prisma as any).hrmsRosterPublication.findMany({
      where: { status: 'SCHEDULED', scheduledFor: { lte: now } },
      take: 25,
    });
    let publishedCount = 0;

    for (const pub of duePublications) {
      try {
        const entries = await (this.prisma.hrmsShiftRosterEntry as any).findMany({
          where: { workspaceId: pub.workspaceId, publicationId: pub.id, publishState: 'SCHEDULED' },
          include: {
            employee: { select: { id: true, userId: true, fullName: true } },
            draftShift: { select: { currentVersion: true } },
            shift: { select: { currentVersion: true } },
          },
        });
        const affectedMap = new Map<string, { id: string; userId: string | null; fullName: string }>();

        await this.prisma.$transaction(async (tx: any) => {
          for (const row of entries) {
            if (row.employee) affectedMap.set(row.employee.id, row.employee);
            const finalShiftId = row.draftShiftId !== null ? row.draftShiftId : row.shiftId;
            const finalVer = row.draftShift?.currentVersion ?? row.shift?.currentVersion ?? row.shiftVersion ?? null;
            await tx.hrmsShiftRosterEntry.update({
              where: { id: row.id },
              data: {
                shiftId: finalShiftId,
                shiftVersion: finalVer,
                status: row.draftStatus || row.status,
                workMode: row.draftWorkMode || row.workMode,
                notes: row.draftNotes !== null && row.draftNotes !== undefined ? row.draftNotes : row.notes,
                publishState: 'PUBLISHED',
                draftShiftId: null,
                draftStatus: null,
                draftWorkMode: null,
                draftNotes: null,
                scheduledPublishAt: null,
                publishedAt: now,
              },
            });
          }
          await tx.hrmsRosterPublication.update({
            where: { id: pub.id },
            data: { status: 'PUBLISHED', publishedAt: now },
          });
        });

        const fromKey = pub.fromDate.toISOString().slice(0, 10);
        const toKey = pub.toDate.toISOString().slice(0, 10);
        const emps = Array.from(affectedMap.values());
        await this.notifyAffectedEmployeesOnPublish(pub.workspaceId, pub, emps, pub.publishedById || null, fromKey, toKey, entries.length);
        await this.shiftsHolidays.safeReconcileDates(pub.workspaceId, fromKey, toKey, emps.map((e) => e.id));
        publishedCount += 1;
      } catch {
        // Isolate publication errors across workspaces
      }
    }

    return { publishedCount };
  }

  async listPublications(actorId: string, workspaceId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.ATTENDANCE_VIEW],
      { feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );
    return (this.prisma as any).hrmsRosterPublication.findMany({
      where: { workspaceId },
      orderBy: [{ version: 'desc' }],
      take: 50,
    });
  }

  async acknowledgeRoster(actorId: string, workspaceId: string, dto: AcknowledgeRosterDto) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.ATTENDANCE_VIEW],
      { feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );
    const emp = await this.access.resolveActorEmployee(actorId, workspaceId);
    if (!emp) throw new BadRequestException('Employee record required to acknowledge schedule.');

    const now = new Date();
    const where: any = {
      workspaceId,
      employeeId: emp.id,
      publishState: 'PUBLISHED',
      ...(dto.publicationId ? { publicationId: dto.publicationId } : {}),
      ...(dto.from && dto.to ? { date: { gte: dateKeyToUtcDate(dto.from.slice(0, 10)), lte: dateKeyToUtcDate(dto.to.slice(0, 10)) } } : {}),
    };
    const res = await (this.prisma.hrmsShiftRosterEntry as any).updateMany({
      where,
      data: { acknowledgedAt: now, acknowledgedById: actorId },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: emp.id,
      category: 'ORG',
      action: 'ROSTER_ACKNOWLEDGED',
      resourceType: 'hrms_roster_publication',
      resourceId: dto.publicationId || undefined,
      summary: `${emp.fullName} acknowledged ${res.count} published schedule slot(s)`,
    });

    return { acknowledgedCount: res.count, acknowledgedAt: now.toISOString() };
  }

  // ======================== STAFFING REQUIREMENTS, COVERAGE & DETERMINISTIC CANDIDATES ========================

  async listStaffingRequirements(actorId: string, workspaceId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.HRMS_SHIFTS_MANAGE],
      { feature: 'hrms_shifts' },
    );
    return (this.prisma as any).hrmsStaffingRequirement.findMany({
      where: { workspaceId },
      include: { shift: { select: { id: true, code: true, name: true, color: true, startTime: true, endTime: true } } },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
  }

  async upsertStaffingRequirement(actorId: string, workspaceId: string, dto: UpsertStaffingRequirementDto, reqId?: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    if (dto.targetStaffCount < dto.minStaffCount) {
      throw new BadRequestException('targetStaffCount cannot be less than minStaffCount.');
    }
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'hrmsBranch', ids: [dto.branchId], field: 'branchId' },
        { model: 'department', ids: [dto.departmentId], field: 'departmentId' },
        { model: 'hrmsTeam', ids: [dto.teamId], field: 'teamId' },
        { model: 'hrmsShiftDefinition', ids: [dto.shiftId], field: 'shiftId', requireNotDeleted: true },
        { model: 'hrmsDesignation', ids: [dto.designationId], field: 'designationId' },
      ]);
    }
    const data = {
      workspaceId,
      name: dto.name.trim(),
      scopeType: dto.scopeType.toUpperCase(),
      branchId: dto.branchId || null,
      departmentId: dto.departmentId || null,
      teamId: dto.teamId || null,
      shiftId: dto.shiftId || null,
      segmentKey: dto.segmentKey || null,
      designationId: dto.designationId || null,
      dayOfWeek: dto.dayOfWeek ?? null,
      minStaffCount: dto.minStaffCount,
      targetStaffCount: dto.targetStaffCount,
      isActive: dto.isActive ?? true,
    };
    return reqId
      ? this.tenantSecurity
        ? this.tenantSecurity.atomicUpdateInWorkspace('hrmsStaffingRequirement', reqId, workspaceId, data, {
            resourceLabel: 'Staffing requirement',
            code: 'STAFFING_REQUIREMENT_NOT_FOUND',
          })
        : (async () => {
            const exReq = await (this.prisma as any).hrmsStaffingRequirement.findFirst({ where: { id: reqId, workspaceId } });
            if (!exReq) throw new NotFoundException('Staffing requirement not found.');
            return (this.prisma as any).hrmsStaffingRequirement.update({ where: { id: exReq.id }, data });
          })()
      : (this.prisma as any).hrmsStaffingRequirement.create({ data });
  }

  async deleteStaffingRequirement(actorId: string, workspaceId: string, reqId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    await (this.prisma as any).hrmsStaffingRequirement.deleteMany({ where: { id: reqId, workspaceId } });
    return { deleted: true };
  }

  async getStaffingCoverage(
    actorId: string,
    workspaceId: string,
    query: { from?: string; to?: string; branchId?: string; departmentId?: string; teamId?: string; shiftId?: string },
  ) {
    const roster = await this.shiftsHolidays.getWeeklyRoster(actorId, workspaceId, {
      from: query.from,
      to: query.to,
      branchId: query.branchId,
      departmentId: query.departmentId,
      teamId: query.teamId,
      shiftId: query.shiftId,
      includeDrafts: false,
      limit: 200,
    });

    const fromDate = dateKeyToUtcDate(roster.from);
    const toDate = dateKeyToUtcDate(roster.to);

    const [requirements, openShifts] = await Promise.all([
      (this.prisma as any).hrmsStaffingRequirement.findMany({
        where: { workspaceId, isActive: true },
        include: { shift: { select: { id: true, code: true, name: true, color: true } } },
      }),
      (this.prisma as any).hrmsOpenShift.findMany({
        where: { workspaceId, date: { gte: fromDate, lte: toDate }, status: 'OPEN' },
      }),
    ]);

    // Build effective rules list (configured requirements + shift-level staffing counts if any shift lacks a dedicated rule)
    const rules: any[] = [...requirements];
    for (const sh of roster.shifts as any[]) {
      if ((sh.minStaffingCount > 0 || sh.targetStaffingCount > 0) && !requirements.some((r: any) => r.shiftId === sh.id)) {
        rules.push({
          id: `shift:${sh.id}`,
          name: `${sh.name} Staffing Target`,
          scopeType: 'WORKSPACE',
          branchId: null,
          departmentId: null,
          teamId: null,
          shiftId: sh.id,
          segmentKey: null,
          designationId: null,
          dayOfWeek: null,
          minStaffCount: Number(sh.minStaffingCount || 0),
          targetStaffCount: Number(sh.targetStaffingCount || sh.minStaffingCount || 0),
          shift: { id: sh.id, code: sh.code, name: sh.name, color: sh.color },
        });
      }
    }

    const cells: Array<{
      ruleId: string;
      ruleName: string;
      dateKey: string;
      shiftId: string | null;
      shiftName: string | null;
      minStaffCount: number;
      targetStaffCount: number;
      scheduledCount: number;
      availableCount: number;
      leaveImpactCount: number;
      openSlotsCount: number;
      shortageCount: number;
      overstaffedCount: number;
      coveragePercent: number;
      status: 'UNDERSTAFFED' | 'OPTIMAL' | 'OVERSTAFFED';
    }> = [];

    for (const dk of roster.dateKeys) {
      const isoDay = getIsoWeekdayForKey(dk);
      for (const rule of rules) {
        if (rule.dayOfWeek && rule.dayOfWeek !== isoDay) continue;
        if (query.shiftId && rule.shiftId && rule.shiftId !== query.shiftId) continue;

        let scheduledCount = 0;
        let leaveImpactCount = 0;

        for (const row of roster.rows) {
          const emp: any = row.employee;
          if (rule.scopeType === 'BRANCH' && rule.branchId && emp.branchId !== rule.branchId) continue;
          if (rule.scopeType === 'DEPARTMENT' && rule.departmentId && emp.departmentId !== rule.departmentId) continue;
          if (rule.scopeType === 'TEAM' && rule.teamId && emp.teamId !== rule.teamId) continue;
          if (rule.designationId && emp.designationId !== rule.designationId) continue;

          const day = row.days.find((d: any) => d.date === dk);
          if (!day) continue;
          if (rule.shiftId && day.shift?.id !== rule.shiftId) continue;
          if (rule.segmentKey && day.shift?.splitSegments) {
            const segs = Array.isArray(day.shift.splitSegments) ? day.shift.splitSegments : [];
            if (!segs.some((s: any) => String(s.key || s.name) === rule.segmentKey)) continue;
          }

          if (day.status === 'LEAVE') leaveImpactCount += 1;
          else if (['SCHEDULED', 'MODIFIED', 'SWAPPED', 'REMOTE', 'ON_DUTY'].includes(day.status)) {
            scheduledCount += 1;
          }
        }

        const openSlotsCount = (openShifts || [])
          .filter(
            (o: any) =>
              o.date.toISOString().slice(0, 10) === dk &&
              (!rule.shiftId || o.shiftId === rule.shiftId) &&
              (!rule.departmentId || o.departmentId === rule.departmentId) &&
              (!rule.branchId || o.branchId === rule.branchId),
          )
          .reduce((sum: number, o: any) => sum + Math.max(0, o.slotsRequired - o.slotsFilled), 0);

        const shortageCount = Math.max(0, rule.minStaffCount - scheduledCount);
        const overstaffedCount = Math.max(0, scheduledCount - rule.targetStaffCount);
        const denom = Math.max(1, rule.targetStaffCount || rule.minStaffCount || 1);
        const coveragePercent = Math.round((scheduledCount / denom) * 100);
        const status = scheduledCount < rule.minStaffCount ? 'UNDERSTAFFED' : scheduledCount > rule.targetStaffCount ? 'OVERSTAFFED' : 'OPTIMAL';

        cells.push({
          ruleId: rule.id,
          ruleName: rule.name,
          dateKey: dk,
          shiftId: rule.shiftId || null,
          shiftName: rule.shift?.name || null,
          minStaffCount: rule.minStaffCount,
          targetStaffCount: rule.targetStaffCount,
          scheduledCount,
          availableCount: scheduledCount,
          leaveImpactCount,
          openSlotsCount,
          shortageCount,
          overstaffedCount,
          coveragePercent,
          status,
        });
      }
    }

    const understaffedCount = cells.filter((c) => c.status === 'UNDERSTAFFED').length;
    const avgCoveragePercent =
      cells.length > 0 ? Math.round(cells.reduce((s, c) => s + Math.min(200, c.coveragePercent), 0) / cells.length) : 100;

    return {
      from: roster.from,
      to: roster.to,
      dateKeys: roster.dateKeys,
      rulesCount: rules.length,
      understaffedCount,
      avgCoveragePercent,
      unassignedEmployeesCount: roster.summary.unassignedCells,
      cells,
    };
  }

  async suggestCandidatesForSlot(
    actorId: string,
    workspaceId: string,
    query: { date: string; shiftId: string; branchId?: string; departmentId?: string; teamId?: string; designationId?: string; limit?: number },
  ) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { feature: 'hrms_shifts' },
    );
    const dateKey = query.date.slice(0, 10);
    const dateUtc = dateKeyToUtcDate(dateKey);
    const wd = getIsoWeekdayForKey(dateKey);
    const mon = dateKeyToUtcDate(dateKey);
    mon.setUTCDate(mon.getUTCDate() - (wd - 1));
    const sun = new Date(mon.getTime() + 6 * 86_400_000);

    const [{ config }, employees, shift, weekEntries, availabilities] = await Promise.all([
      this.shiftsHolidays.getWorkspaceSchedulingContext(workspaceId),
      this.prisma.employee.findMany({
        where: { workspaceId, deletedAt: null, archivedAt: null },
        select: {
          id: true,
          fullName: true,
          employeeCode: true,
          branchId: true,
          departmentId: true,
          teamId: true,
          designationId: true,
          workMode: true,
        },
        take: 150,
      }),
      this.prisma.hrmsShiftDefinition.findFirst({ where: { id: query.shiftId, workspaceId, deletedAt: null } }),
      this.prisma.hrmsShiftRosterEntry.findMany({
        where: { workspaceId, date: { gte: mon, lte: sun } },
        include: { shift: { select: { minWorkMinutes: true } } },
      }),
      (this.prisma as any).hrmsEmployeeAvailability
        .findMany({ where: { workspaceId } })
        .catch(() => []),
    ]);

    if (!shift) throw new NotFoundException('Shift definition not found.');
    const availByEmp = new Map<string, any>((availabilities || []).map((a: any) => [a.employeeId, a]));

    const candidateInputs = await Promise.all(
      employees.map(async (emp) => {
        const c = await this.shiftsHolidays.checkSlotConflicts(workspaceId, emp.id, dateKey, shift.id, 'SCHEDULED', emp.workMode || 'ON_SITE');
        const avail = availByEmp.get(emp.id);
        const empWeekEntries = weekEntries.filter((e) => e.employeeId === emp.id && !['OFF', 'LEAVE', 'HOLIDAY'].includes(e.status));
        const weeklyScheduledMinutes = empWeekEntries.reduce((sum, e) => sum + Number(e.shift?.minWorkMinutes || 480), 0);
        const matchesScope =
          (!query.branchId || emp.branchId === query.branchId) &&
          (!query.departmentId || emp.departmentId === query.departmentId) &&
          (!query.teamId || emp.teamId === query.teamId) &&
          (!query.designationId || emp.designationId === query.designationId);
        const isAvailableDay =
          !avail ||
          ((!Array.isArray(avail.unavailableDays) || !avail.unavailableDays.includes(wd)) &&
            (!Array.isArray(avail.availableDays) || avail.availableDays.length === 0 || avail.availableDays.includes(wd)));
        const hasPreferredShift = Boolean(Array.isArray(avail?.preferredShiftIds) && avail.preferredShiftIds.includes(shift.id));

        return {
          employeeId: emp.id,
          employeeName: emp.fullName,
          employeeCode: emp.employeeCode,
          matchesScope,
          hasPreferredShift,
          isAvailableDay,
          overtimeOptIn: Boolean(avail?.overtimeOptIn),
          blockingConflicts: c.blocking.length,
          warningConflicts: c.warnings.length,
          weeklyScheduledMinutes,
          maxWeeklyMinutes: config.maxWeeklyScheduledMinutes,
        };
      }),
    );

    const ranked = rankSchedulingCandidates(candidateInputs);
    const maxCount = Math.min(50, Math.max(1, Number(query.limit) || 10));
    return {
      date: dateKey,
      shiftId: shift.id,
      shiftName: shift.name,
      deterministicEngine: true,
      candidates: ranked.slice(0, maxCount),
    };
  }

  // ======================== OPEN SHIFTS ========================

  async listOpenShifts(
    actorId: string,
    workspaceId: string,
    query: { from?: string; to?: string; status?: string; departmentId?: string; branchId?: string },
  ) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.ATTENDANCE_VIEW],
      { feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );
    const fromDate = query.from ? dateKeyToUtcDate(query.from.slice(0, 10)) : dateKeyToUtcDate(new Date().toISOString().slice(0, 10));
    const toDate = query.to ? dateKeyToUtcDate(query.to.slice(0, 10)) : new Date(fromDate.getTime() + 30 * 86_400_000);
    return (this.prisma as any).hrmsOpenShift.findMany({
      where: {
        workspaceId,
        date: { gte: fromDate, lte: toDate },
        ...(query.status && query.status !== 'ALL' ? { status: query.status.toUpperCase() } : {}),
        ...(query.departmentId ? { departmentId: query.departmentId } : {}),
        ...(query.branchId ? { branchId: query.branchId } : {}),
      },
      include: {
        shift: { select: { id: true, code: true, name: true, startTime: true, endTime: true, shiftType: true, color: true, isOvernight: true } },
      },
      orderBy: [{ isEmergency: 'desc' }, { date: 'asc' }],
      take: 200,
    });
  }

  async createOpenShift(actorId: string, workspaceId: string, dto: CreateOpenShiftDto) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    const dateKey = dto.date.slice(0, 10);
    await this.assertSlotNotPeriodLocked(workspaceId, dateKey);

    const shift = await this.prisma.hrmsShiftDefinition.findFirst({
      where: { id: dto.shiftId, workspaceId, deletedAt: null },
    });
    if (!shift) throw new NotFoundException('Shift definition not found.');

    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'hrmsBranch', ids: [dto.branchId], field: 'branchId' },
        { model: 'department', ids: [dto.departmentId], field: 'departmentId' },
        { model: 'hrmsTeam', ids: [dto.teamId], field: 'teamId' },
        { model: 'hrmsDesignation', ids: [dto.designationId], field: 'designationId' },
      ]);
    }

    const openShift = await (this.prisma as any).hrmsOpenShift.create({
      data: {
        workspaceId,
        shiftId: shift.id,
        date: dateKeyToUtcDate(dateKey),
        branchId: dto.branchId || null,
        departmentId: dto.departmentId || null,
        teamId: dto.teamId || null,
        designationId: dto.designationId || null,
        workMode: (dto.workMode || 'ON_SITE').toUpperCase(),
        slotsRequired: Math.max(1, dto.slotsRequired ?? 1),
        slotsFilled: 0,
        status: 'OPEN',
        isEmergency: dto.isEmergency ?? false,
        claimMode: dto.claimMode || 'APPROVAL_REQUIRED',
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        notes: dto.notes?.trim() || null,
        createdById: actorId,
      },
      include: {
        shift: { select: { id: true, code: true, name: true, startTime: true, endTime: true, color: true } },
      },
    });

    // Notify eligible employees in targeted branch/dept/team (if userId attached)
    const eligible = await this.resolveTargetEmployees(workspaceId, {
      branchId: dto.branchId || undefined,
      departmentId: dto.departmentId || undefined,
      teamId: dto.teamId || undefined,
      designationId: dto.designationId || undefined,
    });
    const userIds = eligible.map((e) => e.userId).filter((u): u is string => Boolean(u));
    if (userIds.length > 0) {
      await this.notifications
        ?.dispatch({
          eventKey: 'hrms.open_shift.available',
          workspaceId,
          actorId,
          recipientUserIds: userIds.slice(0, 100),
          resourceType: 'HRMS_OPEN_SHIFT',
          resourceId: openShift.id,
          occurrenceKey: `open_shift:${openShift.id}`,
          variables: {
            shift_name: shift.name,
            date_range: dateKey,
            slots_required: String(openShift.slotsRequired),
          },
        })
        .catch(() => null);
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'ORG',
      action: 'OPEN_SHIFT_POSTED',
      resourceType: 'hrms_open_shift',
      resourceId: openShift.id,
      summary: `Posted ${openShift.slotsRequired} open slot(s) for ${shift.name} on ${dateKey}`,
    });

    return openShift;
  }

  async claimOpenShift(actorId: string, workspaceId: string, openShiftId: string, dto: ClaimOpenShiftDto) {
    const { isOwner } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_WORKFORCE_REQUEST_APPLY, PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.ATTENDANCE_VIEW],
      { write: true, feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );

    const canManage = isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_SHIFTS_MANAGE));
    if (dto.employeeId && this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'employee', ids: [dto.employeeId], field: 'employeeId', requireNotDeleted: true },
      ]);
    }
    const emp = dto.employeeId
      ? await this.prisma.employee.findFirst({ where: { id: dto.employeeId, workspaceId, deletedAt: null } })
      : await this.access.resolveActorEmployee(actorId, workspaceId);
    if (!emp) throw new BadRequestException('Employee record required to claim open shift.');
    if (dto.employeeId && emp.userId !== actorId && !canManage) {
      throw new ForbiddenException('Employees can only claim open shifts for themselves.');
    }

    const previewOpen: any = await (this.prisma as any).hrmsOpenShift.findFirst({
      where: { id: openShiftId, workspaceId },
      include: { shift: true },
    });
    if (!previewOpen) throw new NotFoundException('Open shift not found.');
    const dateKey = previewOpen.date.toISOString().slice(0, 10);
    await this.assertSlotNotPeriodLocked(workspaceId, dateKey);

    if (previewOpen.claimMode === 'APPROVAL_REQUIRED') {
      const req = await this.shiftsHolidays.createWorkforceRequest(actorId, workspaceId, {
        employeeId: emp.id,
        requestType: 'OPEN_SHIFT_CLAIM',
        openShiftId,
        targetDate: dateKey,
        shiftId: previewOpen.shiftId,
        workMode: previewOpen.workMode,
        reason: dto.reason || `Open shift claim for ${previewOpen.shift?.name || 'shift'}`,
      });
      return { mode: 'APPROVAL_REQUIRED', request: req, openShift: previewOpen };
    }

    // INSTANT mode: conflict check + concurrency-safe atomic transaction claim
    const conflicts = await this.shiftsHolidays.checkSlotConflicts(
      workspaceId,
      emp.id,
      dateKey,
      previewOpen.shiftId,
      'SCHEDULED',
      previewOpen.workMode || 'ON_SITE',
    );
    if (conflicts.blocking.length > 0) {
      throw new ConflictException({
        code: 'SCHEDULE_CONFLICT',
        message: conflicts.blocking[0].message,
        conflicts: conflicts.blocking,
        warnings: conflicts.warnings,
      });
    }

    const now = new Date();
    const result = await this.prisma.$transaction(async (tx: any) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`openshift:${openShiftId}`}))`;
      const locked = await tx.hrmsOpenShift.findFirst({
        where: { id: openShiftId, workspaceId },
        include: { shift: true },
      });
      if (!locked || locked.status !== 'OPEN' || locked.slotsFilled >= locked.slotsRequired) {
        throw new ConflictException({
          code: 'OPEN_SHIFT_FILLED',
          message: 'This open shift has already been filled or cancelled.',
        });
      }
      if (locked.expiresAt && new Date(locked.expiresAt).getTime() < now.getTime()) {
        throw new BadRequestException({ code: 'OPEN_SHIFT_EXPIRED', message: 'This open shift has expired.' });
      }
      const claimed: string[] = Array.isArray(locked.claimedByEmployeeIds) ? locked.claimedByEmployeeIds : [];
      if (claimed.includes(emp.id)) {
        throw new ConflictException('You have already claimed this open shift.');
      }

      const rosterEntry = await tx.hrmsShiftRosterEntry.upsert({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: locked.date } },
        create: {
          workspaceId,
          employeeId: emp.id,
          shiftId: locked.shiftId,
          shiftVersion: locked.shift?.currentVersion ?? 1,
          date: locked.date,
          status: 'SCHEDULED',
          workMode: locked.workMode || 'ON_SITE',
          notes: dto.reason?.trim() || locked.notes || 'Instant open shift claim',
          publishState: 'PUBLISHED',
          source: 'OPEN_SHIFT',
          isLockedOverride: true,
          publishedAt: now,
          publishedById: actorId,
          updatedById: actorId,
        },
        update: {
          shiftId: locked.shiftId,
          shiftVersion: locked.shift?.currentVersion ?? 1,
          status: 'SCHEDULED',
          workMode: locked.workMode || 'ON_SITE',
          publishState: 'PUBLISHED',
          source: 'OPEN_SHIFT',
          isLockedOverride: true,
          publishedAt: now,
          publishedById: actorId,
          updatedById: actorId,
        },
      });

      const nextFilled = locked.slotsFilled + 1;
      const updatedOpen = await tx.hrmsOpenShift.update({
        where: { id: locked.id },
        data: {
          slotsFilled: nextFilled,
          claimedByEmployeeIds: [...claimed, emp.id],
          status: nextFilled >= locked.slotsRequired ? 'FILLED' : 'OPEN',
        },
      });

      return { mode: 'INSTANT', openShift: updatedOpen, rosterEntry };
    });

    await this.shiftsHolidays.safeReconcileDates(workspaceId, dateKey, dateKey, [emp.id]);
    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: emp.id,
      category: 'ORG',
      action: 'OPEN_SHIFT_CLAIMED',
      resourceType: 'hrms_open_shift',
      resourceId: openShiftId,
      summary: `${emp.fullName} claimed open shift on ${dateKey}`,
    });

    return result;
  }

  async assignOpenShift(actorId: string, workspaceId: string, openShiftId: string, dto: AssignOpenShiftDto) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    const emp = await this.prisma.employee.findFirst({ where: { id: dto.employeeId, workspaceId, deletedAt: null } });
    if (!emp) throw new NotFoundException('Employee not found.');

    const openShift: any = await (this.prisma as any).hrmsOpenShift.findFirst({
      where: { id: openShiftId, workspaceId },
      include: { shift: true },
    });
    if (!openShift) throw new NotFoundException('Open shift not found.');
    const dateKey = openShift.date.toISOString().slice(0, 10);
    await this.assertSlotNotPeriodLocked(workspaceId, dateKey);

    const conflicts = await this.shiftsHolidays.checkSlotConflicts(
      workspaceId,
      emp.id,
      dateKey,
      openShift.shiftId,
      'SCHEDULED',
      openShift.workMode || 'ON_SITE',
    );
    if (conflicts.blocking.length > 0) {
      const canOverride = conflicts.blocking.every((b) => b.overridable) && Boolean(dto.overrideConflictReason?.trim());
      if (!canOverride) {
        throw new ConflictException({
          code: 'SCHEDULE_CONFLICT',
          message: conflicts.blocking[0].message,
          conflicts: conflicts.blocking,
          warnings: conflicts.warnings,
        });
      }
    }

    const now = new Date();
    const res = await this.prisma.$transaction(async (tx: any) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`openshift:${openShiftId}`}))`;
      const locked = await tx.hrmsOpenShift.findFirst({
        where: { id: openShiftId, workspaceId },
        include: { shift: true },
      });
      if (!locked || locked.status !== 'OPEN' || locked.slotsFilled >= locked.slotsRequired) {
        throw new ConflictException({ code: 'OPEN_SHIFT_FILLED', message: 'Open shift is already filled or closed.' });
      }
      const claimed: string[] = Array.isArray(locked.claimedByEmployeeIds) ? locked.claimedByEmployeeIds : [];
      if (claimed.includes(emp.id)) throw new ConflictException('Employee is already assigned to this open shift.');

      const rosterEntry = await tx.hrmsShiftRosterEntry.upsert({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: locked.date } },
        create: {
          workspaceId,
          employeeId: emp.id,
          shiftId: locked.shiftId,
          shiftVersion: locked.shift?.currentVersion ?? 1,
          date: locked.date,
          status: 'SCHEDULED',
          workMode: locked.workMode || 'ON_SITE',
          notes: dto.notes?.trim() || 'Assigned from open shift',
          publishState: 'PUBLISHED',
          source: 'OPEN_SHIFT',
          isLockedOverride: true,
          publishedAt: now,
          publishedById: actorId,
          updatedById: actorId,
        },
        update: {
          shiftId: locked.shiftId,
          shiftVersion: locked.shift?.currentVersion ?? 1,
          status: 'SCHEDULED',
          workMode: locked.workMode || 'ON_SITE',
          publishState: 'PUBLISHED',
          source: 'OPEN_SHIFT',
          isLockedOverride: true,
          publishedAt: now,
          publishedById: actorId,
          updatedById: actorId,
        },
      });
      const nextFilled = locked.slotsFilled + 1;
      const updated = await tx.hrmsOpenShift.update({
        where: { id: locked.id },
        data: {
          slotsFilled: nextFilled,
          claimedByEmployeeIds: [...claimed, emp.id],
          status: nextFilled >= locked.slotsRequired ? 'FILLED' : 'OPEN',
        },
      });
      return { openShift: updated, rosterEntry };
    });

    await this.shiftsHolidays.safeReconcileDates(workspaceId, dateKey, dateKey, [emp.id]);
    return res;
  }

  async cancelOpenShift(actorId: string, workspaceId: string, openShiftId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    const updated = await (this.prisma as any).hrmsOpenShift.updateMany({
      where: { id: openShiftId, workspaceId },
      data: { status: 'CANCELLED' },
    });
    if (updated.count === 0) throw new NotFoundException('Open shift not found.');
    return { cancelled: true };
  }

  // ======================== EMPLOYEE AVAILABILITY ========================

  async getAvailability(actorId: string, workspaceId: string, employeeId?: string) {
    const { scope, isOwner } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.ATTENDANCE_VIEW],
      { feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );
    const selfEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const targetId = employeeId || selfEmp?.id;
    if (!targetId) throw new BadRequestException('Employee profile not found.');

    if (targetId !== selfEmp?.id) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
      if (!isOwner && visible !== null && !visible.includes(targetId)) {
        throw new ForbiddenException('You cannot inspect availability preferences outside your scope.');
      }
    }

    const row = await (this.prisma as any).hrmsEmployeeAvailability.findFirst({
      where: { workspaceId, employeeId: targetId },
    });
    return (
      row || {
        workspaceId,
        employeeId: targetId,
        preferredShiftIds: [],
        availableDays: [1, 2, 3, 4, 5],
        unavailableDays: [],
        preferredOffDays: [6, 7],
        overtimeOptIn: false,
        temporaryBlocks: [],
        notes: null,
      }
    );
  }

  async upsertAvailability(actorId: string, workspaceId: string, dto: UpsertEmployeeAvailabilityDto) {
    const { scope, isOwner } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.ATTENDANCE_VIEW],
      { write: true, feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );
    const selfEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const targetId = dto.employeeId || selfEmp?.id;
    if (!targetId) throw new BadRequestException('Employee record required.');
    if (targetId !== selfEmp?.id) {
      const canManage = isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_SHIFTS_MANAGE));
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
      if (!canManage || (visible !== null && !visible.includes(targetId))) {
        throw new ForbiddenException('You can only update your own availability preferences.');
      }
    }
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'employee', ids: [targetId], field: 'employeeId', requireNotDeleted: true },
        { model: 'hrmsShiftDefinition', ids: dto.preferredShiftIds || [], field: 'preferredShiftIds', requireNotDeleted: true },
      ]);
    }

    return (this.prisma as any).hrmsEmployeeAvailability.upsert({
      where: { workspaceId_employeeId: { workspaceId, employeeId: targetId } },
      create: {
        workspaceId,
        employeeId: targetId,
        preferredShiftIds: dto.preferredShiftIds ?? [],
        availableDays: dto.availableDays ?? [1, 2, 3, 4, 5],
        unavailableDays: dto.unavailableDays ?? [],
        preferredOffDays: dto.preferredOffDays ?? [6, 7],
        overtimeOptIn: dto.overtimeOptIn ?? false,
        temporaryBlocks: dto.temporaryBlocks ?? [],
        notes: dto.notes?.trim() || null,
        updatedById: actorId,
      },
      update: {
        ...(dto.preferredShiftIds !== undefined ? { preferredShiftIds: dto.preferredShiftIds } : {}),
        ...(dto.availableDays !== undefined ? { availableDays: dto.availableDays } : {}),
        ...(dto.unavailableDays !== undefined ? { unavailableDays: dto.unavailableDays } : {}),
        ...(dto.preferredOffDays !== undefined ? { preferredOffDays: dto.preferredOffDays } : {}),
        ...(dto.overtimeOptIn !== undefined ? { overtimeOptIn: dto.overtimeOptIn } : {}),
        ...(dto.temporaryBlocks !== undefined ? { temporaryBlocks: dto.temporaryBlocks } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
        updatedById: actorId,
      },
    });
  }

  async listTeamAvailability(actorId: string, workspaceId: string, query: { departmentId?: string; branchId?: string }) {
    const { scope } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.HRMS_SHIFTS_VIEW],
      { feature: 'hrms_shifts' },
    );
    const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    return (this.prisma as any).hrmsEmployeeAvailability.findMany({
      where: {
        workspaceId,
        ...(visible !== null ? { employeeId: { in: visible } } : {}),
        employee: {
          deletedAt: null,
          ...(query.departmentId ? { departmentId: query.departmentId } : {}),
          ...(query.branchId ? { branchId: query.branchId } : {}),
        },
      },
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true, department: { select: { name: true } } } },
      },
      take: 200,
    });
  }

  // ======================== SCHEDULING COMPLIANCE CONFIG, CONFLICT CENTER & ANALYTICS ========================

  async getSchedulingConfig(actorId: string, workspaceId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_VIEW, PermissionKey.HRMS_SETTINGS_MANAGE, PermissionKey.ATTENDANCE_VIEW],
      { feature: 'hrms_shifts', allowSelfServiceWhenRestricted: true },
    );
    const { config, timezone } = await this.shiftsHolidays.getWorkspaceSchedulingContext(workspaceId);
    return { workspaceId, timezone, config };
  }

  async updateSchedulingConfig(actorId: string, workspaceId: string, dto: UpdateSchedulingConfigDto) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.HRMS_SETTINGS_MANAGE],
      { write: true, feature: 'hrms_shifts' },
    );
    const { config: current } = await this.shiftsHolidays.getWorkspaceSchedulingContext(workspaceId);
    const merged = normalizeSchedulingConfig({
      ...current,
      ...dto,
      conflictEnforcement: {
        ...current.conflictEnforcement,
        ...(dto.conflictEnforcement || {}),
      },
    });

    await (this.prisma as any).hrmsWorkspaceSettings.upsert({
      where: { workspaceId },
      create: { workspaceId, schedulingConfig: merged },
      update: { schedulingConfig: merged },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'SETTINGS',
      action: 'SCHEDULING_CONFIG_UPDATED',
      resourceType: 'hrms_workspace_settings',
      summary: `Updated scheduling compliance rules (minRest=${merged.minRestBetweenShiftsMinutes}m, maxConsecutive=${merged.maxConsecutiveWorkingDays}d)`,
    });

    return { workspaceId, config: merged };
  }

  async getConflictCenter(
    actorId: string,
    workspaceId: string,
    query: { from?: string; to?: string; departmentId?: string; branchId?: string },
  ) {
    const roster = await this.shiftsHolidays.getWeeklyRoster(actorId, workspaceId, {
      from: query.from,
      to: query.to,
      departmentId: query.departmentId,
      branchId: query.branchId,
      includeDrafts: true,
      limit: 100,
    });

    const blocking: ScheduleConflictItem[] = [];
    const warnings: ScheduleConflictItem[] = [];
    const hints: ScheduleConflictItem[] = [];

    for (const row of roster.rows) {
      for (const day of row.days) {
        if (!day.shift && ['OFF', 'WEEKLY_OFF', 'LEAVE', 'HOLIDAY', 'UNASSIGNED'].includes(day.status)) continue;
        const c = await this.shiftsHolidays.checkSlotConflicts(
          workspaceId,
          row.employee.id,
          day.date,
          day.shift?.id || null,
          day.status,
          day.workMode || 'ON_SITE',
        );
        blocking.push(...c.blocking);
        warnings.push(...c.warnings);
        hints.push(...c.hints);
      }
    }

    return {
      from: roster.from,
      to: roster.to,
      counts: {
        total: blocking.length + warnings.length,
        blocking: blocking.length,
        warnings: warnings.length,
        hints: hints.length,
      },
      blocking,
      warnings,
      hints,
    };
  }

  async getSchedulingAnalytics(
    actorId: string,
    workspaceId: string,
    query: { from?: string; to?: string; departmentId?: string; branchId?: string },
  ) {
    const roster = await this.shiftsHolidays.getWeeklyRoster(actorId, workspaceId, {
      from: query.from,
      to: query.to,
      departmentId: query.departmentId,
      branchId: query.branchId,
      includeDrafts: false,
      limit: 200,
    });

    const fromDate = dateKeyToUtcDate(roster.from);
    const toDate = dateKeyToUtcDate(roster.to);
    const empIds = roster.rows.map((r) => r.employee.id);

    const [attRecords, swapReqs, coverage, conflicts] = await Promise.all([
      empIds.length > 0
        ? this.prisma.attendanceRecord.findMany({
            where: { workspaceId, employeeId: { in: empIds }, date: { gte: fromDate, lte: toDate } },
            select: { employeeId: true, date: true, status: true, workMinutes: true, overtimeMinutes: true, lateMinutes: true },
          })
        : Promise.resolve([]),
      this.prisma.hrmsWorkforceRequest.count({
        where: {
          workspaceId,
          requestType: { in: ['SHIFT_EXCHANGE', 'SHIFT_REPLACEMENT', 'OPEN_SHIFT_CLAIM'] },
          createdAt: { gte: fromDate, lte: new Date(toDate.getTime() + 86_400_000) },
        },
      }),
      this.getStaffingCoverage(actorId, workspaceId, { from: roster.from, to: roster.to, departmentId: query.departmentId, branchId: query.branchId }),
      this.getConflictCenter(actorId, workspaceId, { from: roster.from, to: roster.to, departmentId: query.departmentId, branchId: query.branchId }),
    ]);

    const attByKey = new Map(attRecords.map((a) => [`${a.employeeId}:${a.date.toISOString().slice(0, 10)}`, a]));
    const shiftMinWorkMap = new Map<string, number>((roster.shifts as any[]).map((s) => [s.id, Number(s.minWorkMinutes || 480)]));

    let scheduledSlots = 0;
    let adheredSlots = 0;
    let scheduledMinutesTotal = 0;
    let actualMinutesTotal = 0;
    let overtimeMinutesTotal = 0;
    let unacknowledgedCount = 0;
    const workloadByEmp: Array<{
      employeeId: string;
      fullName: string;
      departmentName: string | null;
      scheduledHours: number;
      workedHours: number;
      overnightShifts: number;
      lateCount: number;
    }> = [];
    const deptAgg = new Map<string, { name: string; scheduled: number; leaves: number; unassigned: number }>();

    for (const row of roster.rows) {
      let empSchedMins = 0;
      let empWorkMins = 0;
      let overnightCount = 0;
      let lateCount = 0;
      const deptKey = row.employee.department?.name || 'General';
      const dBucket = deptAgg.get(deptKey) || { name: deptKey, scheduled: 0, leaves: 0, unassigned: 0 };

      for (const day of row.days) {
        const rec = attByKey.get(`${row.employee.id}:${day.date}`);
        if (day.status === 'LEAVE') dBucket.leaves += 1;
        else if (day.status === 'UNASSIGNED') dBucket.unassigned += 1;
        else if (['SCHEDULED', 'MODIFIED', 'SWAPPED', 'REMOTE', 'ON_DUTY'].includes(day.status)) {
          scheduledSlots += 1;
          dBucket.scheduled += 1;
          if (!day.acknowledgedAt && day.publishState === 'PUBLISHED') unacknowledgedCount += 1;
          if (day.shift?.isOvernight) overnightCount += 1;
          empSchedMins += (day.shift?.id ? shiftMinWorkMap.get(day.shift.id) : null) ?? 480;
          if (rec && ['PRESENT', 'LATE', 'HALF_DAY', 'REMOTE'].includes(rec.status)) {
            adheredSlots += 1;
          }
        }
        if (rec) {
          empWorkMins += Number(rec.workMinutes || 0);
          overtimeMinutesTotal += Number(rec.overtimeMinutes || 0);
          if ((rec.lateMinutes || 0) > 0) lateCount += 1;
        }
      }

      deptAgg.set(deptKey, dBucket);
      scheduledMinutesTotal += empSchedMins;
      actualMinutesTotal += empWorkMins;
      workloadByEmp.push({
        employeeId: row.employee.id,
        fullName: row.employee.fullName,
        departmentName: row.employee.department?.name || null,
        scheduledHours: Math.round((empSchedMins / 60) * 10) / 10,
        workedHours: Math.round((empWorkMins / 60) * 10) / 10,
        overnightShifts: overnightCount,
        lateCount,
      });
    }

    return {
      from: roster.from,
      to: roster.to,
      scheduleAdherenceRate: scheduledSlots > 0 ? Math.round((adheredSlots / scheduledSlots) * 100) : 100,
      scheduledHoursTotal: Math.round((scheduledMinutesTotal / 60) * 10) / 10,
      actualWorkedHoursTotal: Math.round((actualMinutesTotal / 60) * 10) / 10,
      overtimeForecastHours: Math.round((Math.max(overtimeMinutesTotal, Math.max(0, actualMinutesTotal - scheduledMinutesTotal)) / 60) * 10) / 10,
      avgCoveragePercent: coverage.avgCoveragePercent,
      understaffedAlerts: coverage.understaffedCount,
      unassignedCount: roster.summary.unassignedCells,
      unacknowledgedCount,
      conflictCounts: conflicts.counts,
      swapRequestsCount: swapReqs,
      leaveImpactCount: roster.summary.leaveCells,
      departmentBreakdown: Array.from(deptAgg.values()),
      workloadDistribution: workloadByEmp.slice(0, 50),
    };
  }
}
