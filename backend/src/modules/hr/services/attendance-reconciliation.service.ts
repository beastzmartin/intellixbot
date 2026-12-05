import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  dateKeyToUtcDate,
  eachDateKey,
  formatDateKeyInTz,
  getIsoWeekdayForKey,
  resolveTimeZone,
} from '../../hrms/domain/workforce-calculator';
import {
  ApprovedLeaveSlice,
  calculateAttendanceOutcome,
  EffectiveAttendancePolicy,
  resolveAttendancePolicy,
  ResolvedShiftConfig,
  resolveOperationalDateKey,
} from '../domain/attendance-calculator';

export interface UpdateAttendanceSettingsInput {
  workStartTime?: string;
  workEndTime?: string;
  workingDays?: number[];
  weeklyHolidays?: number[];
  graceMinutes?: number;
  halfDayThresholdRatio?: number;
  overtimeEnabled?: boolean;
  overtimeRequiresApproval?: boolean;
  overtimeThresholdMinutes?: number | null;
  requireCheckoutAfterHours?: number;
  geofenceEnforcement?: 'WARN' | 'BLOCK' | 'FLAG_DISCREPANCY';
  allowRemoteCheckIn?: boolean;
  allowWfh?: boolean;
  lateDeduction?: {
    enabled: boolean;
    thresholdMinutes?: number;
    latesPerHalfDay?: number;
    latesPerFullDay?: number;
  };
  syncHrmsPolicy?: boolean;
}

@Injectable()
export class AttendanceReconciliationService {
  private readonly logger = new Logger(AttendanceReconciliationService.name);

  constructor(private readonly prisma: PrismaService) {}

  async getWorkspaceMeta(workspaceId: string) {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        id: true,
        name: true,
        timezone: true,
        type: true,
        workspaceSettings: {
          select: {
            workStartTime: true,
            workEndTime: true,
            workingDays: true,
            weeklyHolidays: true,
            attendanceRules: true,
            leavePolicies: true,
            attendanceAlerts: true,
            inAppNotifications: true,
            emailNotifications: true,
            whatsappNotifications: true,
          },
        },
      },
    });
    if (!ws) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    return {
      ...ws,
      settings: ws.workspaceSettings || null,
      timezone: resolveTimeZone(ws.timezone),
    };
  }

  /** Resolves shift definition for a workspace employee on a specific YYYY-MM-DD dateKey. */
  async resolveEffectiveShift(
    workspaceId: string,
    employee: { id: string; departmentId?: string | null; branchId?: string | null; teamId?: string | null; workLocation?: string | null },
    dateKey: string,
    wsMeta?: Awaited<ReturnType<AttendanceReconciliationService['getWorkspaceMeta']>>,
  ): Promise<{ shift: ResolvedShiftConfig; rosterEntry: any | null }> {
    const meta = wsMeta || (await this.getWorkspaceMeta(workspaceId));
    const dateUtc = dateKeyToUtcDate(dateKey);

    const [rosterEntry, assignments, defaultShift] = await Promise.all([
      this.prisma.hrmsShiftRosterEntry.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date: dateUtc } },
        include: { shift: true },
      }),
      this.prisma.hrmsShiftAssignment.findMany({
        where: {
          workspaceId,
          isActive: true,
          effectiveFrom: { lte: dateUtc },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: dateUtc } }],
        },
        include: { shift: true },
        orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.hrmsShiftDefinition.findFirst({
        where: { workspaceId, deletedAt: null, isActive: true },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      }),
    ]);

    const rankAssignment = (a: (typeof assignments)[number]): number => {
      const t = (a.scopeType || '').toUpperCase();
      if (t === 'EMPLOYEE' && a.employeeId === employee.id) return 1;
      if (t === 'TEAM' && employee.teamId && a.teamId === employee.teamId) return 2;
      if (t === 'DEPARTMENT' && employee.departmentId && a.departmentId === employee.departmentId) return 3;
      if (t === 'BRANCH' && employee.branchId && a.branchId === employee.branchId) return 4;
      if (t === 'LOCATION' && employee.workLocation && a.workLocation === employee.workLocation) return 5;
      return 999;
    };

    const matchedAssignment = assignments
      .map((a) => ({ a, rank: rankAssignment(a) }))
      .filter((x) => x.rank < 999 && x.a.shift && !x.a.shift.deletedAt && x.a.shift.isActive)
      .sort((x, y) => x.rank - y.rank)[0]?.a;

    const picked = rosterEntry?.shift && !rosterEntry.shift.deletedAt
      ? rosterEntry.shift
      : matchedAssignment?.shift || defaultShift;

    const wsWeeklyOffs = parseIntArray(meta.settings?.weeklyHolidays, [6, 7]);
    const wsStart = meta.settings?.workStartTime || '09:00';
    const wsEnd = meta.settings?.workEndTime || '18:00';
    const wsStartMins = toMins(wsStart, 540);
    const wsEndMins = toMins(wsEnd, 1080);

    if (!picked) {
      return {
        rosterEntry,
        shift: {
          id: null,
          code: 'DEFAULT_WS',
          name: 'Workspace Standard Hours',
          shiftType: 'FIXED',
          startTime: wsStart,
          endTime: wsEnd,
          isOvernight: wsEndMins <= wsStartMins,
          breakMinutes: 60,
          graceMinutes: 15,
          minWorkMinutes: Math.max(240, wsEndMins - wsStartMins - 60),
          overtimeThresholdMinutes: Math.max(240, wsEndMins - wsStartMins - 60),
          weeklyOffDays: wsWeeklyOffs,
          timezone: meta.timezone,
          shiftAllowanceAmount: 0,
          shiftAllowanceMode: 'NONE',
        },
      };
    }

    return {
      rosterEntry,
      shift: {
        id: picked.id,
        code: picked.code,
        name: picked.name,
        shiftType: picked.shiftType,
        startTime: picked.startTime,
        endTime: picked.endTime,
        flexibleWindowStart: picked.flexibleWindowStart,
        flexibleWindowEnd: picked.flexibleWindowEnd,
        splitSegments: Array.isArray(picked.splitSegments) ? (picked.splitSegments as any) : null,
        isOvernight: picked.isOvernight,
        breakMinutes: picked.breakMinutes,
        graceMinutes: picked.graceMinutes,
        minWorkMinutes: picked.minWorkMinutes,
        overtimeThresholdMinutes: picked.overtimeThresholdMinutes,
        weeklyOffDays: parseIntArray(picked.weeklyOffDays, wsWeeklyOffs),
        timezone: picked.timezone || meta.timezone,
        shiftAllowanceAmount: Number(picked.shiftAllowanceAmount || 0),
        shiftAllowanceMode: picked.shiftAllowanceMode || 'NONE',
      },
    };
  }

  /** Resolves operational dateKey (handling overnight shifts cleanly). */
  async resolveOperationalDateKeyForEmployee(
    workspaceId: string,
    employee: { id: string; departmentId?: string | null; branchId?: string | null; teamId?: string | null; workLocation?: string | null },
    timestamp: Date,
  ): Promise<{ dateKey: string; dateUtc: Date; shift: ResolvedShiftConfig; timeZone: string }> {
    const wsMeta = await this.getWorkspaceMeta(workspaceId);
    const roughDateKey = formatDateKeyInTz(timestamp, wsMeta.timezone);
    // Check yesterday first in case timestamp is post-midnight checkout on yesterday's overnight shift
    const yDate = dateKeyToUtcDate(roughDateKey);
    yDate.setUTCDate(yDate.getUTCDate() - 1);
    const yesterdayKey = yDate.toISOString().slice(0, 10);

    const openYesterday = await this.prisma.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date: yDate } },
      select: { id: true, checkInAt: true, checkOutAt: true, shiftId: true },
    });

    const { shift: todayShift } = await this.resolveEffectiveShift(workspaceId, employee, roughDateKey, wsMeta);
    const yesterdayShiftRes = await this.resolveEffectiveShift(workspaceId, employee, yesterdayKey, wsMeta);
    const activeShift = openYesterday && openYesterday.checkInAt && !openYesterday.checkOutAt
      ? yesterdayShiftRes.shift
      : yesterdayShiftRes.shift.isOvernight
        ? yesterdayShiftRes.shift
        : todayShift;

    const dateKey =
      openYesterday && openYesterday.checkInAt && !openYesterday.checkOutAt
        ? yesterdayKey
        : resolveOperationalDateKey(timestamp, wsMeta.timezone, activeShift);

    const finalShiftRes =
      dateKey === roughDateKey
        ? { shift: todayShift }
        : yesterdayShiftRes;

    return {
      dateKey,
      dateUtc: dateKeyToUtcDate(dateKey),
      shift: finalShiftRes.shift,
      timeZone: wsMeta.timezone,
    };
  }

  async resolvePolicyForEmployee(
    workspaceId: string,
    employee: { id: string; departmentId?: string | null; branchId?: string | null; teamId?: string | null },
    refDate: Date,
    wsMeta?: Awaited<ReturnType<AttendanceReconciliationService['getWorkspaceMeta']>>,
  ): Promise<EffectiveAttendancePolicy> {
    const meta = wsMeta || (await this.getWorkspaceMeta(workspaceId));
    const policies = await this.prisma.hrmsWorkforcePolicy.findMany({
      where: {
        workspaceId,
        status: 'ACTIVE',
        category: { in: ['ATTENDANCE', 'OVERTIME'] },
      },
    });
    return resolveAttendancePolicy({
      employee,
      policies,
      workspaceSettings: meta.settings,
      referenceDate: refDate,
    });
  }

  /**
   * Authoritatively recalculates one employee's attendance record for a YYYY-MM-DD dateKey.
   * Preserves rawCheckInAt/rawCheckOutAt/rawSource separately from calculated status & payableUnits.
   * Respects finalized payroll locks cleanly: creates a PENDING_REVIEW HrmsPayrollRetroAdjustment
   * instead of mutating locked payroll period snapshots when post-finalization corrections arrive.
   */
  async recalculateEmployeeDay(
    workspaceId: string,
    employeeId: string,
    dateKey: string,
    options?: {
      actorId?: string | null;
      overrideCheckInAt?: Date | null;
      overrideCheckOutAt?: Date | null;
      regularized?: boolean;
      regularizationRequestId?: string | null;
      reason?: string | null;
      createIfMissing?: boolean;
      now?: Date;
    },
  ) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, workspaceId, deletedAt: null },
      select: {
        id: true,
        userId: true,
        departmentId: true,
        branchId: true,
        teamId: true,
        workLocation: true,
        workMode: true,
        joiningDate: true,
        exitDate: true,
        status: true,
      },
    });
    if (!employee) return null;

    const wsMeta = await this.getWorkspaceMeta(workspaceId);
    const dateUtc = dateKeyToUtcDate(dateKey);
    const existing = await this.prisma.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId, employeeId, date: dateUtc } },
      include: { sessions: { orderBy: { startedAt: 'asc' } } },
    });

    const [{ shift, rosterEntry }, policy, holidays, approvedLeavesRaw, approvedRequests, locStamp] = await Promise.all([
      this.resolveEffectiveShift(workspaceId, employee, dateKey, wsMeta),
      this.resolvePolicyForEmployee(workspaceId, employee, dateUtc, wsMeta),
      this.prisma.hrmsHoliday.findMany({
        where: {
          workspaceId,
          date: dateUtc,
          isOptional: false,
        },
        include: { calendar: true },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          workspaceId,
          employeeId,
          status: 'APPROVED',
          startDate: { lte: dateUtc },
          endDate: { gte: dateUtc },
        },
        include: { leaveTypeConfig: { select: { isPaid: true } } },
      }),
      this.prisma.hrmsWorkforceRequest.findMany({
        where: {
          workspaceId,
          employeeId,
          status: 'APPROVED',
          requestType: { in: ['WORK_FROM_HOME', 'ATTENDANCE_REGULARIZATION', 'OVERTIME'] },
          targetDate: { lte: dateUtc },
        },
      }),
      existing
        ? this.prisma.locationAttendanceStamp.findFirst({
            where: { workspaceId, attendanceRecordId: existing.id },
            orderBy: { recordedAt: 'desc' },
          })
        : Promise.resolve(null),
    ]);

    const holiday = holidays.find(
      (h) =>
        h.calendar?.scopeType === 'WORKSPACE' ||
        (h.calendar?.scopeType === 'BRANCH' && employee.branchId && h.calendar.branchId === employee.branchId) ||
        (h.calendar?.scopeType === 'DEPARTMENT' && employee.departmentId && h.calendar.departmentId === employee.departmentId),
    );
    const weekday = getIsoWeekdayForKey(dateKey);
    const isWeeklyOff =
      rosterEntry?.status === 'OFF' ||
      (!holiday && shift.weeklyOffDays.includes(weekday));

    const wfhApproved =
      rosterEntry?.workMode === 'REMOTE' ||
      approvedRequests.some(
        (r) =>
          r.requestType === 'WORK_FROM_HOME' &&
          r.targetDate &&
          r.targetDate.toISOString().slice(0, 10) <= dateKey &&
          (r.endDate ? r.endDate.toISOString().slice(0, 10) : r.targetDate.toISOString().slice(0, 10)) >= dateKey,
      );

    const regApproved =
      Boolean(options?.regularized) ||
      approvedRequests.some(
        (r) =>
          r.requestType === 'ATTENDANCE_REGULARIZATION' &&
          r.targetDate &&
          r.targetDate.toISOString().slice(0, 10) === dateKey,
      );

    const approvedLeaves: ApprovedLeaveSlice[] = approvedLeavesRaw.map((l) => ({
      id: l.id,
      leaveType: l.leaveType,
      isPaid: l.leaveTypeConfig ? l.leaveTypeConfig.isPaid : l.leaveType !== 'UNPAID',
      durationMode: l.durationMode || 'FULL_DAY',
      halfDaySlot: l.halfDaySlot,
      totalHours: l.totalHours,
    }));

    const rawIn = existing?.rawCheckInAt ?? existing?.checkInAt ?? null;
    const rawOut = existing?.rawCheckOutAt ?? existing?.checkOutAt ?? null;
    const effIn = options?.overrideCheckInAt !== undefined ? options.overrideCheckInAt : (existing?.checkInAt ?? rawIn);
    const effOut = options?.overrideCheckOutAt !== undefined ? options.overrideCheckOutAt : (existing?.checkOutAt ?? rawOut);

    if (!existing && !options?.createIfMissing && approvedLeaves.length === 0 && !holiday && !effIn) {
      return null;
    }

    const calc = calculateAttendanceOutcome({
      dateKey,
      timeZone: wsMeta.timezone,
      now: options?.now || new Date(),
      rawCheckInAt: rawIn,
      rawCheckOutAt: rawOut,
      effectiveCheckInAt: effIn,
      effectiveCheckOutAt: effOut,
      sessions: (existing?.sessions || []).map((s) => ({
        id: s.id,
        sessionType: s.sessionType,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        workMode: s.workMode,
        geofenceStatus: s.geofenceStatus,
        distanceMeters: s.distanceMeters,
        locationFlags: s.locationFlags,
      })),
      shift,
      policy,
      isHoliday: Boolean(holiday),
      holidayName: holiday?.name || null,
      isWeeklyOff,
      isWfhApproved: wfhApproved,
      workMode: wfhApproved ? 'REMOTE' : existing?.workMode || employee.workMode || 'ON_SITE',
      approvedLeaves,
      locationEvidence: locStamp
        ? {
            insidePlace: locStamp.insidePlace,
            distanceMeters: locStamp.distanceMeters,
            flags: locStamp.flags,
            placeId: locStamp.placeId,
            placeName: locStamp.placeName,
          }
        : null,
      regularized: regApproved,
      existingDiscrepancyStatus: options?.regularized ? 'RESOLVED' : existing?.discrepancyStatus,
    });

    // Payroll Freeze Lock Check: if already locked inside a FINALIZED payroll run, emit Retro Adjustment instead of overwriting payable snapshot!
    if (existing?.payrollLockedAt) {
      const prevPayable = Number(existing.payableUnits ?? 1);
      const nextPayable = calc.payableUnits;
      const prevOtHrs = Number((existing.overtimeMinutes || 0) / 60);
      const nextOtHrs = Number((calc.overtimeMinutes || 0) / 60);
      const deltaPayable = Number((nextPayable - prevPayable).toFixed(2));
      const deltaOt = Number((nextOtHrs - prevOtHrs).toFixed(2));

      if (Math.abs(deltaPayable) > 0.001 || Math.abs(deltaOt) > 0.01) {
        const nextPeriod = nextMonthPeriodKey(dateKey);
        await this.prisma.hrmsPayrollRetroAdjustment.create({
          data: {
            workspaceId,
            employeeId,
            sourceAttendanceRecordId: existing.id,
            sourceRequestId: options?.regularizationRequestId || calc.reconciledLeaveId || null,
            sourceRunId: existing.payrollRunId,
            targetPeriodKey: nextPeriod,
            deltaPayableDays: deltaPayable,
            deltaLopDays: deltaPayable < 0 ? Math.abs(deltaPayable) : -Math.max(0, deltaPayable),
            deltaOvertimeHours: deltaOt,
            deltaAmount: 0, // Calculated when target payroll run runs with employee's live compensation rate
            reason:
              options?.reason ||
              `Post-finalization attendance/leave update on ${dateKey} (frozen run ${existing.payrollRunId || ''})`.trim(),
            status: 'PENDING_REVIEW',
            createdById: options?.actorId || null,
          },
        });
      }
      return { record: existing, lockedByPayroll: true, retroAdjustmentCreated: true };
    }

    const dataPayload = {
      status: calc.status,
      workMode: calc.workMode,
      checkInAt: calc.checkInAt,
      checkOutAt: calc.checkOutAt,
      workMinutes: calc.workMinutes,
      breakMinutes: calc.breakMinutes,
      lateMinutes: calc.lateMinutes,
      earlyLeaveMinutes: calc.earlyLeaveMinutes,
      overtimeMinutes: calc.overtimeMinutes,
      paidLeaveMinutes: calc.paidLeaveMinutes,
      unpaidLeaveMinutes: calc.unpaidLeaveMinutes,
      payableUnits: calc.payableUnits,
      isHoliday: calc.isHoliday,
      isWeeklyOff: calc.isWeeklyOff,
      isWfh: calc.isWfh,
      shiftId: shift.id,
      reconciledLeaveId: calc.reconciledLeaveId,
      discrepancyCode: calc.discrepancyCode,
      discrepancyStatus: calc.discrepancyStatus,
      calculationVersion: (existing?.calculationVersion || 1) + (existing ? 1 : 0),
      calculatedAt: new Date(),
      calculationMeta: calc.calculationMeta as Prisma.InputJsonValue,
    };

    if (existing) {
      const updated = await this.prisma.attendanceRecord.update({
        where: { id: existing.id },
        data: {
          ...dataPayload,
          source: regApproved ? 'REGULARIZATION' : calc.reconciledLeaveId && !rawIn ? 'LEAVE_SYNC' : existing.source,
          rawCheckInAt: existing.rawCheckInAt ?? existing.checkInAt,
          rawCheckOutAt: existing.rawCheckOutAt ?? existing.checkOutAt,
          rawSource: existing.rawSource ?? existing.source,
        },
        include: { shift: true, sessions: true },
      });
      return { record: updated, lockedByPayroll: false, retroAdjustmentCreated: false };
    }

    const created = await this.prisma.attendanceRecord.create({
      data: {
        workspaceId,
        employeeId,
        userId: employee.userId,
        date: dateUtc,
        rawCheckInAt: calc.checkInAt,
        rawCheckOutAt: calc.checkOutAt,
        rawSource: regApproved ? 'REGULARIZATION' : calc.reconciledLeaveId ? 'LEAVE_SYNC' : calc.isHoliday ? 'HOLIDAY_SYNC' : 'TRACKER',
        source: regApproved ? 'REGULARIZATION' : calc.reconciledLeaveId ? 'LEAVE_SYNC' : calc.isHoliday ? 'HOLIDAY_SYNC' : 'TRACKER',
        ...dataPayload,
      },
      include: { shift: true, sessions: true },
    });
    return { record: created, lockedByPayroll: false, retroAdjustmentCreated: false };
  }

  /**
   * Batch reconciles existing AttendanceRecord rows + approved leaves + holidays + weekly offs across a date range.
   */
  async reconcileWorkspaceRange(
    workspaceId: string,
    fromKey: string,
    toKey: string,
    options?: {
      actorId?: string | null;
      employeeIds?: string[];
      createHolidayAndLeaveRows?: boolean;
    },
  ) {
    const keys = eachDateKey(fromKey, toKey, 92);
    if (keys.length === 0) return { processed: 0, retroAdjustmentsCreated: 0 };

    const employees = await this.prisma.employee.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        archivedAt: null,
        ...(options?.employeeIds?.length ? { id: { in: options.employeeIds } } : {}),
      },
      select: { id: true },
    });

    const startUtc = dateKeyToUtcDate(keys[0]);
    const endUtc = dateKeyToUtcDate(keys[keys.length - 1]);

    const existingRecords = await this.prisma.attendanceRecord.findMany({
      where: {
        workspaceId,
        date: { gte: startUtc, lte: endUtc },
        ...(options?.employeeIds?.length ? { employeeId: { in: options.employeeIds } } : {}),
      },
      select: { employeeId: true, date: true },
    });

    const approvedLeaves = await this.prisma.leaveRequest.findMany({
      where: {
        workspaceId,
        status: 'APPROVED',
        startDate: { lte: endUtc },
        endDate: { gte: startUtc },
        ...(options?.employeeIds?.length ? { employeeId: { in: options.employeeIds } } : {}),
      },
      select: { employeeId: true, startDate: true, endDate: true },
    });

    const targetPairs = new Set<string>();
    for (const r of existingRecords) {
      targetPairs.add(`${r.employeeId}::${r.date.toISOString().slice(0, 10)}`);
    }
    for (const l of approvedLeaves) {
      const lStart = l.startDate.toISOString().slice(0, 10);
      const lEnd = l.endDate.toISOString().slice(0, 10);
      for (const k of eachDateKey(lStart < keys[0] ? keys[0] : lStart, lEnd > keys[keys.length - 1] ? keys[keys.length - 1] : lEnd)) {
        targetPairs.add(`${l.employeeId}::${k}`);
      }
    }
    if (options?.createHolidayAndLeaveRows) {
      for (const emp of employees) {
        for (const k of keys) {
          targetPairs.add(`${emp.id}::${k}`);
        }
      }
    }

    let processed = 0;
    let retroAdjustmentsCreated = 0;
    for (const pair of targetPairs) {
      const [empId, dk] = pair.split('::');
      const res = await this.recalculateEmployeeDay(workspaceId, empId, dk, {
        actorId: options?.actorId || null,
        createIfMissing: true,
      });
      if (res) processed++;
      if (res?.retroAdjustmentCreated) retroAdjustmentsCreated++;
    }

    return { processed, retroAdjustmentsCreated, range: { fromKey: keys[0], toKey: keys[keys.length - 1] } };
  }

  /**
   * Returns unified Attendance Settings accessible to both Attendance-only and HRMS+Attendance workspaces.
   */
  async getAttendanceSettings(workspaceId: string) {
    const meta = await this.getWorkspaceMeta(workspaceId);
    const rules = parseJsonSafe<Record<string, any>>(meta.settings?.attendanceRules, {});
    const workingDays = parseIntArray(meta.settings?.workingDays, [1, 2, 3, 4, 5]);
    const weeklyHolidays = parseIntArray(meta.settings?.weeklyHolidays, [6, 7]);
    const activeWsPolicy = await this.prisma.hrmsWorkforcePolicy.findFirst({
      where: {
        workspaceId,
        category: 'ATTENDANCE',
        scopeType: 'WORKSPACE',
        status: 'ACTIVE',
      },
      orderBy: { version: 'desc' },
    });

    return {
      workspaceId,
      timezone: meta.timezone,
      workStartTime: meta.settings?.workStartTime || '09:00',
      workEndTime: meta.settings?.workEndTime || '18:00',
      workingDays,
      weeklyHolidays,
      graceMinutes: Number(rules.graceMinutes ?? 15),
      halfDayThresholdRatio: Number(rules.halfDayThresholdRatio ?? 0.55),
      overtimeEnabled: rules.overtimeEnabled !== false,
      overtimeRequiresApproval: rules.overtimeRequiresApproval !== false,
      overtimeThresholdMinutes: rules.overtimeThresholdMinutes ?? null,
      requireCheckoutAfterHours: Number(rules.requireCheckoutAfterHours ?? 14),
      geofenceEnforcement: rules.geofenceEnforcement || 'FLAG_DISCREPANCY',
      allowRemoteCheckIn: rules.allowRemoteCheckIn !== false,
      allowWfh: rules.allowWfh !== false,
      lateDeduction: rules.lateDeduction || {
        enabled: false,
        thresholdMinutes: 15,
        latesPerHalfDay: 3,
        latesPerFullDay: 6,
      },
      activePolicyVersion: activeWsPolicy
        ? { id: activeWsPolicy.id, code: activeWsPolicy.code, version: activeWsPolicy.version, title: activeWsPolicy.title }
        : null,
    };
  }

  /**
   * Persists Attendance Settings to WorkspaceSettings (and optionally versions the workspace ATTENDANCE policy when HRMS policies exist).
   */
  async updateAttendanceSettings(actorId: string, workspaceId: string, dto: UpdateAttendanceSettingsInput) {
    const current = await this.getAttendanceSettings(workspaceId);
    const nextRules = {
      graceMinutes: dto.graceMinutes ?? current.graceMinutes,
      halfDayThresholdRatio: dto.halfDayThresholdRatio ?? current.halfDayThresholdRatio,
      overtimeEnabled: dto.overtimeEnabled ?? current.overtimeEnabled,
      overtimeRequiresApproval: dto.overtimeRequiresApproval ?? current.overtimeRequiresApproval,
      overtimeThresholdMinutes:
        dto.overtimeThresholdMinutes !== undefined ? dto.overtimeThresholdMinutes : current.overtimeThresholdMinutes,
      requireCheckoutAfterHours: dto.requireCheckoutAfterHours ?? current.requireCheckoutAfterHours,
      geofenceEnforcement: dto.geofenceEnforcement ?? current.geofenceEnforcement,
      allowRemoteCheckIn: dto.allowRemoteCheckIn ?? current.allowRemoteCheckIn,
      allowWfh: dto.allowWfh ?? current.allowWfh,
      lateDeduction: dto.lateDeduction ?? current.lateDeduction,
    };

    await this.prisma.workspaceSettings.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        workStartTime: dto.workStartTime || current.workStartTime,
        workEndTime: dto.workEndTime || current.workEndTime,
        workingDays: JSON.stringify(dto.workingDays || current.workingDays),
        weeklyHolidays: JSON.stringify(dto.weeklyHolidays || current.weeklyHolidays),
        attendanceRules: JSON.stringify(nextRules),
      },
      update: {
        ...(dto.workStartTime !== undefined ? { workStartTime: dto.workStartTime } : {}),
        ...(dto.workEndTime !== undefined ? { workEndTime: dto.workEndTime } : {}),
        ...(dto.workingDays !== undefined ? { workingDays: JSON.stringify(dto.workingDays) } : {}),
        ...(dto.weeklyHolidays !== undefined ? { weeklyHolidays: JSON.stringify(dto.weeklyHolidays) } : {}),
        attendanceRules: JSON.stringify(nextRules),
      },
    });

    if (dto.syncHrmsPolicy) {
      const existingWsPolicy = await this.prisma.hrmsWorkforcePolicy.findFirst({
        where: { workspaceId, category: 'ATTENDANCE', scopeType: 'WORKSPACE', status: 'ACTIVE' },
        orderBy: { version: 'desc' },
      });
      if (existingWsPolicy) {
        await this.prisma.hrmsWorkforcePolicy.update({
          where: { id: existingWsPolicy.id },
          data: { rules: nextRules as Prisma.InputJsonValue },
        });
      }
    }

    return this.getAttendanceSettings(workspaceId);
  }
}

function nextMonthPeriodKey(dateKey: string): string {
  const [y, m] = dateKey.slice(0, 7).split('-').map(Number);
  if (m === 12) return `${y + 1}-01`;
  return `${y}-${String(m + 1).padStart(2, '0')}`;
}

function parseIntArray(raw: unknown, fallback: number[]): number[] {
  if (Array.isArray(raw)) {
    const nums = raw.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);
    return nums.length ? nums : fallback;
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const nums = parsed.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);
        return nums.length ? nums : fallback;
      }
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (!raw) return fallback;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  return raw as T;
}

function toMins(hhmm: string, fallback: number): number {
  const [h, m] = (hhmm || '').split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return fallback;
  return h * 60 + m;
}
