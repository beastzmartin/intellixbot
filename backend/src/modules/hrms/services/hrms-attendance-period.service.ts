import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { OutboxService } from '../../events/services/outbox.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AttendanceReconciliationService } from '../../hr/services/attendance-reconciliation.service';
import {
  dateKeyToUtcDate,
  eachDateKey,
  getIsoWeekdayForKey,
} from '../domain/workforce-calculator';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';

export interface ComputedEmployeePeriodMetrics {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  departmentId: string | null;
  branchId: string | null;
  calendarDays: number;
  scheduledDays: number;
  presentDays: number;
  halfDays: number;
  wfhDays: number;
  onDutyDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  holidayDays: number;
  weeklyOffDays: number;
  compOffDaysEarned: number;
  absentDays: number;
  lopDays: number;
  payableDays: number;
  approvedAdjustmentDays: number;
  expectedMinutes: number;
  totalWorkMinutes: number;
  paidBreakMinutes: number;
  unpaidBreakMinutes: number;
  rawOvertimeMinutes: number;
  approvedOvertimeMinutes: number;
  undertimeMinutes: number;
  lateMinutes: number;
  earlyDepartureMinutes: number;
  discrepancyCount: number;
  regularizedCount: number;
  rowHash: string;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function sha256Hex(obj: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

@Injectable()
export class HrmsAttendancePeriodService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    @Optional() private readonly attendanceReconciliation?: AttendanceReconciliationService,
    @Inject(forwardRef(() => ApprovalEngineService))
    @Optional()
    private readonly approvalEngine?: ApprovalEngineService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  private parsePeriodKey(periodKey: string) {
    const clean = (periodKey || '').trim();
    const m = /^(\d{4})-(\d{2})$/.exec(clean);
    if (!m) {
      throw new BadRequestException({ code: 'INVALID_PERIOD_KEY', message: 'periodKey must be formatted YYYY-MM.' });
    }
    const year = Number(m[1]);
    const month = Number(m[2]);
    if (month < 1 || month > 12) {
      throw new BadRequestException({ code: 'INVALID_PERIOD_KEY', message: 'Month must be between 01 and 12.' });
    }
    const startKey = `${year}-${String(month).padStart(2, '0')}-01`;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const endKey = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    return {
      periodKey: `${year}-${String(month).padStart(2, '0')}`,
      startKey,
      endKey,
      periodStart: dateKeyToUtcDate(startKey),
      periodEnd: dateKeyToUtcDate(endKey),
      calendarDays: lastDay,
    };
  }

  private async computeWorkspacePeriodData(workspaceId: string, periodKey: string, runReconcile: boolean) {
    const { startKey, endKey, periodStart, periodEnd, calendarDays } = this.parsePeriodKey(periodKey);
    const state = await this.access.getSubscriptionState(workspaceId);

    if (runReconcile && state.features.attendanceModuleSubscribed && this.attendanceReconciliation) {
      await this.attendanceReconciliation.reconcileWorkspaceRange(workspaceId, startKey, endKey).catch(() => null);
    }

    const employees = await this.prisma.employee.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        archivedAt: null,
        status: { in: ['ACTIVE', 'PROBATION', 'CONTRACTUAL', 'INTERNSHIP', 'ON_LEAVE'] },
      },
      select: {
        id: true,
        employeeCode: true,
        fullName: true,
        departmentId: true,
        branchId: true,
        joiningDate: true,
        exitDate: true,
      },
      orderBy: [{ employeeCode: 'asc' }, { fullName: 'asc' }],
    });
    const empIds = employees.map((e) => e.id);

    const [
      attRecords,
      approvedLeaves,
      pendingLeaveCount,
      holidays,
      compOffLedgerRows,
      workforceReqs,
      pendingWorkforceRequestCount,
      retroRows,
      payrollInputs,
      wsSettings,
      publishedRosterEntries,
    ] = await Promise.all([
      empIds.length > 0
        ? this.prisma.attendanceRecord.findMany({
            where: { workspaceId, employeeId: { in: empIds }, date: { gte: periodStart, lte: periodEnd } },
          })
        : Promise.resolve([]),
      empIds.length > 0
        ? this.prisma.leaveRequest.findMany({
            where: { workspaceId, employeeId: { in: empIds }, status: 'APPROVED', startDate: { lte: periodEnd }, endDate: { gte: periodStart } },
            include: { leaveTypeConfig: { select: { isPaid: true } } },
          })
        : Promise.resolve([]),
      this.prisma.leaveRequest.count({
        where: { workspaceId, status: 'PENDING', startDate: { lte: periodEnd }, endDate: { gte: periodStart } },
      }),
      this.prisma.hrmsHoliday.findMany({
        where: { workspaceId, date: { gte: periodStart, lte: periodEnd }, isOptional: false },
        include: { calendar: { select: { scopeType: true, branchId: true, departmentId: true } } },
      }),
      empIds.length > 0
        ? this.prisma.hrmsLeaveLedger.findMany({
            where: {
              workspaceId,
              employeeId: { in: empIds },
              entryType: 'COMP_OFF_CREDIT',
              createdAt: { gte: periodStart, lte: new Date(periodEnd.getTime() + 86_400_000) },
            },
          })
        : Promise.resolve([]),
      empIds.length > 0
        ? this.prisma.hrmsWorkforceRequest.findMany({
            where: {
              workspaceId,
              employeeId: { in: empIds },
              status: 'APPROVED',
              requestType: { in: ['WORK_FROM_HOME', 'ON_DUTY', 'OVERTIME', 'ATTENDANCE_REGULARIZATION'] },
              targetDate: { gte: periodStart, lte: periodEnd },
            },
          })
        : Promise.resolve([]),
      this.prisma.hrmsWorkforceRequest.count({
        where: {
          workspaceId,
          status: 'PENDING',
          targetDate: { gte: periodStart, lte: periodEnd },
        },
      }),
      empIds.length > 0
        ? this.prisma.hrmsPayrollRetroAdjustment.findMany({
            where: { workspaceId, employeeId: { in: empIds }, targetPeriodKey: periodKey, status: 'APPROVED' },
          })
        : Promise.resolve([]),
      empIds.length > 0
        ? this.prisma.hrmsPayrollInput.findMany({
            where: { workspaceId, periodKey, employeeId: { in: empIds } },
          })
        : Promise.resolve([]),
      this.prisma.workspaceSettings.findUnique({
        where: { workspaceId },
        select: { weeklyHolidays: true },
      }),
      empIds.length > 0
        ? (this.prisma.hrmsShiftRosterEntry as any).findMany({
            where: {
              workspaceId,
              employeeId: { in: empIds },
              date: { gte: periodStart, lte: periodEnd },
              publishState: 'PUBLISHED',
            },
            select: { employeeId: true, date: true, status: true },
          })
        : Promise.resolve([]),
    ]);

    let weeklyOffNums = [6, 7];
    try {
      const parsed = JSON.parse(wsSettings?.weeklyHolidays || '[6,7]');
      if (Array.isArray(parsed)) weeklyOffNums = parsed.map(Number);
    } catch {
      weeklyOffNums = [6, 7];
    }

    const inputMap = new Map(payrollInputs.map((i) => [i.employeeId, i]));
    const rosterMap = new Map<string, any>(
      (publishedRosterEntries || []).map((r: any) => [`${r.employeeId}:${new Date(r.date).toISOString().slice(0, 10)}`, r]),
    );
    const dateKeys = eachDateKey(startKey, endKey);
    let openDiscrepancyCount = 0;

    const rows: ComputedEmployeePeriodMetrics[] = employees.map((emp) => {
      const empRecs = attRecords.filter((r) => r.employeeId === emp.id);
      const recByDate = new Map(empRecs.map((r) => [new Date(r.date).toISOString().slice(0, 10), r]));
      const empLeaves = approvedLeaves.filter((l) => l.employeeId === emp.id);
      const empReqs = workforceReqs.filter((w) => w.employeeId === emp.id);
      const compOffDaysEarned = round2(
        compOffLedgerRows.filter((l) => l.employeeId === emp.id).reduce((s, l) => s + Math.max(0, l.deltaDays), 0),
      );
      const approvedAdjustmentDays = round2(
        retroRows.filter((r) => r.employeeId === emp.id).reduce((s, r) => s + Number(r.deltaPayableDays || 0), 0),
      );

      const joinKey = emp.joiningDate ? new Date(emp.joiningDate).toISOString().slice(0, 10) : null;
      const exitKey = emp.exitDate ? new Date(emp.exitDate).toISOString().slice(0, 10) : null;

      let scheduledDays = 0;
      let presentDays = 0;
      let halfDays = 0;
      let wfhDays = 0;
      let onDutyDays = 0;
      let paidLeaveDays = 0;
      let unpaidLeaveDays = 0;
      let holidayDays = 0;
      let weeklyOffDays = 0;
      let absentDays = 0;
      let lopDays = 0;
      let payableDays = 0;
      let expectedMinutes = 0;
      let totalWorkMinutes = 0;
      let paidBreakMinutes = 0;
      let unpaidBreakMinutes = 0;
      let rawOvertimeMinutes = 0;
      let approvedOvertimeMinutes = 0;
      let undertimeMinutes = 0;
      let lateMinutes = 0;
      let earlyDepartureMinutes = 0;
      let discrepancyCount = 0;
      let regularizedCount = 0;

      const todayKey = new Date().toISOString().slice(0, 10);
      const seenFallbackLeaves = new Set<string>();

      for (const dk of dateKeys) {
        if ((joinKey && dk < joinKey) || (exitKey && dk > exitKey)) continue;

        const rec: any = recByDate.get(dk);
        const dayLeaves = empLeaves.filter((l) => {
          const ls = new Date(l.startDate).toISOString().slice(0, 10);
          const le = new Date(l.endDate).toISOString().slice(0, 10);
          return ls <= dk && le >= dk;
        });
        const dayLeave = dayLeaves[0];
        const dayOnDuty = empReqs.some(
          (r) =>
            r.requestType === 'ON_DUTY' &&
            r.targetDate &&
            new Date(r.targetDate).toISOString().slice(0, 10) <= dk &&
            new Date(r.endDate || r.targetDate).toISOString().slice(0, 10) >= dk,
        );
        const explicitRoster = rosterMap.get(`${emp.id}:${dk}`);
        const rosterStatus = explicitRoster ? String(explicitRoster.status || '').toUpperCase() : null;
        const rosterOff = rosterStatus === 'OFF' || rosterStatus === 'WEEKLY_OFF';
        const rosterHoliday = rosterStatus === 'HOLIDAY';
        const rosterWorking =
          rosterStatus !== null && ['SCHEDULED', 'MODIFIED', 'SWAPPED', 'REMOTE', 'ON_DUTY'].includes(rosterStatus);

        const isHoliday =
          Boolean(rec?.isHoliday) ||
          rosterHoliday ||
          holidays.some(
            (h) =>
              new Date(h.date).toISOString().slice(0, 10) === dk &&
              (h.calendar?.scopeType === 'WORKSPACE' ||
                (h.calendar?.scopeType === 'BRANCH' && emp.branchId && h.calendar.branchId === emp.branchId) ||
                (h.calendar?.scopeType === 'DEPARTMENT' && emp.departmentId && h.calendar.departmentId === emp.departmentId)),
          );
        const isWeeklyOff =
          Boolean(rec?.isWeeklyOff) ||
          (!isHoliday && (rosterOff || (!rosterWorking && weeklyOffNums.includes(getIsoWeekdayForKey(dk)))));

        if (!isHoliday && !isWeeklyOff) scheduledDays += 1;

        if (rec) {
          if (rec.discrepancyStatus === 'OPEN') {
            discrepancyCount += 1;
            openDiscrepancyCount += 1;
          }
          if (rec.source === 'REGULARIZATION' || empReqs.some((r) => r.requestType === 'ATTENDANCE_REGULARIZATION' && r.targetDate?.toISOString().slice(0, 10) === dk)) {
            regularizedCount += 1;
          }

          expectedMinutes += Number(rec.expectedMinutes || 0);
          totalWorkMinutes += Number(rec.workMinutes || 0);
          paidBreakMinutes += Number(rec.paidBreakMinutes || 0);
          unpaidBreakMinutes += Number(rec.unpaidBreakMinutes || 0);
          rawOvertimeMinutes += Number(rec.rawOvertimeMinutes || rec.overtimeMinutes || 0);
          approvedOvertimeMinutes += Number(rec.approvedOvertimeMinutes || 0);
          undertimeMinutes += Number(rec.undertimeMinutes || 0);
          lateMinutes += Number(rec.lateMinutes || 0);
          earlyDepartureMinutes += Number(rec.earlyLeaveMinutes || 0);

          if (rec.isOnDuty) onDutyDays += 1;
          if (rec.isWfh || rec.workMode === 'REMOTE') wfhDays += 1;

          if (rec.status === 'HOLIDAY' || isHoliday) holidayDays += 1;
          else if (rec.status === 'WEEKLY_OFF' || isWeeklyOff) weeklyOffDays += 1;
          else if (rec.status === 'HALF_DAY') halfDays += 1;
          else if (['PRESENT', 'LATE', 'REMOTE'].includes(rec.status)) presentDays += 1;
          else if (rec.status === 'ABSENT') absentDays += 1;

          const pUnits = Number(rec.payableUnits ?? 1);
          payableDays += pUnits;
          if (!isHoliday && !isWeeklyOff) {
            const pLeaveDay = rec.paidLeaveMinutes ? Math.min(1, rec.paidLeaveMinutes / Math.max(1, rec.expectedMinutes || 480)) : 0;
            const uLeaveDay = rec.unpaidLeaveMinutes ? Math.min(1, rec.unpaidLeaveMinutes / Math.max(1, rec.expectedMinutes || 480)) : 0;
            paidLeaveDays += pLeaveDay;
            unpaidLeaveDays += uLeaveDay;
            lopDays += Math.max(0, 1 - pUnits);
          }
        } else {
          // Fallback when AttendanceRecord hasn't been created for dk
          if (isHoliday) {
            holidayDays += 1;
            payableDays += 1;
          } else if (isWeeklyOff) {
            weeklyOffDays += 1;
            payableDays += 1;
          } else if (dayOnDuty) {
            onDutyDays += 1;
            presentDays += 1;
            payableDays += 1;
          } else if (dayLeave && !seenFallbackLeaves.has(dk)) {
            seenFallbackLeaves.add(dk);
            const isPaid = dayLeave.leaveTypeConfig ? dayLeave.leaveTypeConfig.isPaid : dayLeave.leaveType !== 'UNPAID';
            const mode = (dayLeave.durationMode || 'FULL_DAY').toUpperCase();
            const units =
              mode === 'HALF_DAY'
                ? 0.5
                : mode === 'HOURLY'
                  ? Math.min(1, Number((dayLeave as any).totalHours || 1) / 8)
                  : 1;
            if (isPaid) {
              paidLeaveDays += units;
              payableDays += mode === 'FULL_DAY' ? 1 : state.features.attendanceModuleSubscribed ? units : 1;
              if (state.features.attendanceModuleSubscribed && mode !== 'FULL_DAY' && dk <= todayKey) {
                lopDays += Math.max(0, 1 - units);
              }
            } else {
              unpaidLeaveDays += units;
              payableDays += Math.max(0, 1 - units);
              lopDays += units;
            }
          } else if (state.features.attendanceModuleSubscribed) {
            if (dk <= todayKey) {
              // Past/elapsed scheduled working days with zero attendance log are NOT silently paid
              absentDays += 1;
              lopDays += 1;
            } else {
              // Future dates in an ongoing period are projected until shift window elapses
              payableDays += 1;
            }
          } else {
            // In HRMS-only mode (no Attendance module), scheduled working days count as payable unless LOP is supplied via HrmsPayrollInput
            payableDays += 1;
          }
        }
      }

      // Apply manual HrmsPayrollInput overrides when Attendance module isn't authoritative
      const empInput = inputMap.get(emp.id);
      if (empInput && !state.features.attendanceModuleSubscribed) {
        if (empInput.lopDays !== null && empInput.lopDays !== undefined) {
          lopDays = Number(empInput.lopDays);
          payableDays = Math.max(0, calendarDays - lopDays);
        }
        if (empInput.payableDays !== null && empInput.payableDays !== undefined) {
          payableDays = Number(empInput.payableDays);
          lopDays = Math.max(0, calendarDays - payableDays);
        }
        if (empInput.paidHours !== null && empInput.paidHours !== undefined) {
          totalWorkMinutes = Math.round(Number(empInput.paidHours) * 60);
        }
        if (empInput.overtimeHours !== null && empInput.overtimeHours !== undefined) {
          approvedOvertimeMinutes = Math.round(Number(empInput.overtimeHours) * 60);
        }
      }

      const payload = {
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        departmentId: emp.departmentId ?? null,
        branchId: emp.branchId ?? null,
        calendarDays,
        scheduledDays: round2(scheduledDays),
        presentDays: round2(presentDays),
        halfDays: round2(halfDays),
        wfhDays: round2(wfhDays),
        onDutyDays: round2(onDutyDays),
        paidLeaveDays: round2(paidLeaveDays),
        unpaidLeaveDays: round2(unpaidLeaveDays),
        holidayDays: round2(holidayDays),
        weeklyOffDays: round2(weeklyOffDays),
        compOffDaysEarned,
        absentDays: round2(absentDays),
        lopDays: round2(lopDays),
        payableDays: round2(Math.max(0, payableDays)),
        approvedAdjustmentDays,
        expectedMinutes,
        totalWorkMinutes,
        paidBreakMinutes,
        unpaidBreakMinutes,
        rawOvertimeMinutes,
        approvedOvertimeMinutes,
        undertimeMinutes,
        lateMinutes,
        earlyDepartureMinutes,
        discrepancyCount,
        regularizedCount,
      };
      return { ...payload, rowHash: sha256Hex(payload) };
    });

    const summary = {
      periodKey,
      startKey,
      endKey,
      calendarDays,
      employeeCount: rows.length,
      attendanceModuleSubscribed: state.features.attendanceModuleSubscribed,
      openDiscrepancyCount,
      pendingLeaveCount,
      pendingWorkforceRequestCount,
      totalPayableDays: round2(rows.reduce((s, r) => s + r.payableDays, 0)),
      totalLopDays: round2(rows.reduce((s, r) => s + r.lopDays, 0)),
      totalApprovedOvertimeHours: round2(rows.reduce((s, r) => s + r.approvedOvertimeMinutes, 0) / 60),
      totalWorkHours: round2(rows.reduce((s, r) => s + r.totalWorkMinutes, 0) / 60),
    };

    return {
      periodStart,
      periodEnd,
      openDiscrepancyCount,
      pendingLeaveCount,
      pendingWorkforceRequestCount,
      rows,
      summary,
    };
  }

  async listPeriods(actorId: string, workspaceId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_ATTENDANCE_SYNC,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_PAYROLL_APPROVE,
        PermissionKey.HRMS_PAYROLL_VIEW,
        PermissionKey.HRMS_SHIFTS_VIEW,
      ],
    );
    return (this.prisma as any).hrmsAttendancePeriod.findMany({
      where: { workspaceId },
      orderBy: [{ periodKey: 'desc' }],
      take: 24,
    });
  }

  async getPeriodDetail(actorId: string, workspaceId: string, periodKey: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_ATTENDANCE_SYNC,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_PAYROLL_APPROVE,
        PermissionKey.HRMS_PAYROLL_VIEW,
        PermissionKey.HRMS_SHIFTS_VIEW,
      ],
    );
    const { periodKey: cleanKey } = this.parsePeriodKey(periodKey);
    const period = await (this.prisma as any).hrmsAttendancePeriod.findUnique({
      where: { workspaceId_periodKey: { workspaceId, periodKey: cleanKey } },
    });

    if (period?.status === 'LOCKED') {
      const snapshots = await (this.prisma as any).hrmsAttendancePeriodSnapshot.findMany({
        where: { periodId: period.id, version: period.version },
        include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
        orderBy: [{ employeeCode: 'asc' }],
      });
      return {
        period,
        isLocked: true,
        rows: snapshots.map((s: any) => ({ ...s, fullName: s.employee?.fullName || s.employeeCode })),
        summary: period.summaryJson || {},
        history: await (this.prisma as any).hrmsAttendancePeriodSnapshot.findMany({
          where: { periodId: period.id },
          distinct: ['version'],
          select: { version: true, createdAt: true, isLocked: true },
          orderBy: { version: 'desc' },
        }),
      };
    }

    const live = await this.computeWorkspacePeriodData(workspaceId, cleanKey, false);
    return {
      period: period || null,
      isLocked: false,
      rows: live.rows,
      summary: live.summary,
      history: period
        ? await (this.prisma as any).hrmsAttendancePeriodSnapshot.findMany({
            where: { periodId: period.id },
            distinct: ['version'],
            select: { version: true, createdAt: true, isLocked: true },
            orderBy: { version: 'desc' },
          })
        : [],
    };
  }

  async prepareOrReviewPeriod(actorId: string, workspaceId: string, periodKey: string, notes?: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_ATTENDANCE_SYNC,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_SHIFTS_MANAGE,
      ],
      { write: true },
    );

    const { periodKey: cleanKey, periodStart, periodEnd } = this.parsePeriodKey(periodKey);
    const existing = await (this.prisma as any).hrmsAttendancePeriod.findUnique({
      where: { workspaceId_periodKey: { workspaceId, periodKey: cleanKey } },
    });
    if (existing?.status === 'LOCKED') {
      throw new ConflictException({
        code: 'ATTENDANCE_PERIOD_LOCKED',
        message: `Attendance period ${cleanKey} is already locked (v${existing.version}). Reopen the period first before re-preparing.`,
      });
    }

    const live = await this.computeWorkspacePeriodData(workspaceId, cleanKey, true);
    const period = await (this.prisma as any).hrmsAttendancePeriod.upsert({
      where: { workspaceId_periodKey: { workspaceId, periodKey: cleanKey } },
      create: {
        workspaceId,
        periodKey: cleanKey,
        periodStart,
        periodEnd,
        status: 'UNDER_REVIEW',
        version: 1,
        employeeCount: live.rows.length,
        openDiscrepancyCount: live.openDiscrepancyCount,
        pendingLeaveCount: live.pendingLeaveCount,
        pendingWorkforceRequestCount: live.pendingWorkforceRequestCount,
        summaryJson: live.summary as Prisma.InputJsonValue,
        preparedById: actorId,
        preparedAt: new Date(),
        notes: notes?.trim() || null,
      },
      update: {
        status: existing?.status === 'REOPENED' ? 'REOPENED' : 'UNDER_REVIEW',
        employeeCount: live.rows.length,
        openDiscrepancyCount: live.openDiscrepancyCount,
        pendingLeaveCount: live.pendingLeaveCount,
        pendingWorkforceRequestCount: live.pendingWorkforceRequestCount,
        summaryJson: live.summary as Prisma.InputJsonValue,
        preparedById: actorId,
        preparedAt: new Date(),
        ...(notes !== undefined ? { notes: notes.trim() || null } : {}),
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'ATTENDANCE_PERIOD_REVIEWED',
      resourceType: 'HrmsAttendancePeriod',
      resourceId: period.id,
      summary: `Prepared & reviewed monthly attendance closing for ${cleanKey} (${live.rows.length} employees, ${live.openDiscrepancyCount} open discrepancies)`,
      metadata: { periodKey: cleanKey, blockers: { openDiscrepancyCount: live.openDiscrepancyCount, pendingLeaveCount: live.pendingLeaveCount, pendingWorkforceRequestCount: live.pendingWorkforceRequestCount } },
    });

    return { period, rows: live.rows, summary: live.summary };
  }

  async submitPeriodForApproval(actorId: string, workspaceId: string, periodKey: string, comment?: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_ATTENDANCE_SYNC,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_SHIFTS_MANAGE,
      ],
      { write: true },
    );

    const { periodKey: cleanKey } = this.parsePeriodKey(periodKey);
    const prepared = await this.prepareOrReviewPeriod(actorId, workspaceId, cleanKey, comment);
    const period = prepared.period;

    if (period.openDiscrepancyCount > 0 || period.pendingLeaveCount > 0 || period.pendingWorkforceRequestCount > 0) {
      throw new ConflictException({
        code: 'ATTENDANCE_PERIOD_BLOCKERS',
        message: `Cannot submit ${cleanKey} for closing approval: ${period.openDiscrepancyCount} open attendance discrepancies, ${period.pendingLeaveCount} pending leaves, and ${period.pendingWorkforceRequestCount} pending workforce requests must be resolved first.`,
        blockers: {
          openDiscrepancyCount: period.openDiscrepancyCount,
          pendingLeaveCount: period.pendingLeaveCount,
          pendingWorkforceRequestCount: period.pendingWorkforceRequestCount,
        },
      });
    }

    let approvalRequestId: string | null = period.approvalRequestId;
    if (this.approvalEngine) {
      try {
        const req = await this.approvalEngine.submit(actorId, {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `attendance_period:${period.id}:v${period.version}`,
          module: 'HRMS',
          entityType: 'HRMS_ATTENDANCE_PERIOD',
          entityId: period.id,
          title: `Monthly Attendance Closing ${cleanKey} (v${period.version})`,
          remarks: comment?.trim() || null,
          idempotencyKey: `hrms_att_period_submit:${period.id}:v${period.version}`,
          pendingChange: {
            type: 'HRMS_WORKFORCE',
            entityType: 'HRMS_ATTENDANCE_PERIOD',
            entityId: period.id,
          },
          skipReadiness: true,
        });
        approvalRequestId = req?.id || null;
      } catch {
        // Fallback allows authorized direct approval route
      }
    }

    const updated = await (this.prisma as any).hrmsAttendancePeriod.update({
      where: { id: period.id },
      data: {
        status: 'PENDING_APPROVAL',
        submittedById: actorId,
        submittedAt: new Date(),
        approvalRequestId,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'ATTENDANCE_PERIOD_SUBMITTED',
      resourceType: 'HrmsAttendancePeriod',
      resourceId: period.id,
      summary: `Submitted monthly attendance period ${cleanKey} v${period.version} for closing approval`,
    });

    await this.outbox
      ?.recordEvent({
        eventType: 'attendance.period.closing',
        workspaceId,
        actorId,
        resourceType: 'hrms_attendance_period',
        resourceId: period.id,
        resourceVersion: period.version,
        data: { periodKey: cleanKey, version: period.version },
      })
      ?.catch(() => null);

    return updated;
  }

  async decidePeriodApproval(
    actorId: string,
    workspaceId: string,
    periodKey: string,
    decision: 'APPROVE' | 'REJECT',
    comment?: string,
  ) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_PAYROLL_APPROVE,
        PermissionKey.HRMS_ATTENDANCE_SYNC,
        PermissionKey.HRMS_SHIFTS_MANAGE,
      ],
      { write: true },
    );

    const { periodKey: cleanKey } = this.parsePeriodKey(periodKey);
    const period = await (this.prisma as any).hrmsAttendancePeriod.findUnique({
      where: { workspaceId_periodKey: { workspaceId, periodKey: cleanKey } },
    });
    if (!period) throw new NotFoundException({ code: 'PERIOD_NOT_FOUND', message: `Attendance period ${cleanKey} not found.` });
    if (period.status === 'LOCKED') {
      throw new ConflictException({ code: 'ATTENDANCE_PERIOD_LOCKED', message: 'Locked attendance periods cannot be re-decided without reopening.' });
    }
    if (!['UNDER_REVIEW', 'PENDING_APPROVAL', 'REOPENED'].includes(period.status)) {
      throw new ConflictException({ code: 'INVALID_PERIOD_TRANSITION', message: `Cannot decide period in status ${period.status}.` });
    }

    if (period.approvalRequestId && this.approvalEngine) {
      const ar = await this.prisma.approvalRequest.findUnique({ where: { id: period.approvalRequestId } });
      if (ar && ['PENDING', 'IN_REVIEW'].includes(ar.status)) {
        try {
          await this.approvalEngine.decide(actorId, ar.id, { decision, comment });
        } catch {
          await this.prisma.approvalRequest
            .update({
              where: { id: ar.id },
              data: { status: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', resolvedAt: new Date(), resolvedById: actorId },
            })
            .catch(() => null);
        }
      }
    }

    return this.reconcilePeriodApproval(period.id, decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', actorId, comment);
  }

  async reconcilePeriodApproval(
    periodId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    actorId: string | null,
    comment?: string | null,
  ) {
    const period = await (this.prisma as any).hrmsAttendancePeriod.findUnique({ where: { id: periodId } });
    if (!period) return null;
    if (period.status === 'LOCKED') return period;

    const nextStatus = outcome === 'APPROVED' ? 'APPROVED' : 'UNDER_REVIEW';
    const updated = await (this.prisma as any).hrmsAttendancePeriod.update({
      where: { id: period.id },
      data: {
        status: nextStatus,
        ...(outcome === 'APPROVED' ? { approvedById: actorId, approvedAt: new Date() } : {}),
        ...(comment ? { notes: `${period.notes ? `${period.notes}\n` : ''}${outcome}: ${comment}` } : {}),
      },
    });

    await this.audit.log({
      workspaceId: period.workspaceId,
      actorId,
      category: 'PAYROLL',
      action: outcome === 'APPROVED' ? 'ATTENDANCE_PERIOD_APPROVED' : 'ATTENDANCE_PERIOD_REJECTED',
      resourceType: 'HrmsAttendancePeriod',
      resourceId: period.id,
      summary: `Monthly attendance period ${period.periodKey} v${period.version} ${outcome.toLowerCase()}`,
    });

    return updated;
  }

  async lockPeriod(actorId: string, workspaceId: string, periodKey: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_PAYROLL_APPROVE,
        PermissionKey.HRMS_ATTENDANCE_SYNC,
        PermissionKey.HRMS_SHIFTS_MANAGE,
      ],
      { write: true },
    );

    const { periodKey: cleanKey } = this.parsePeriodKey(periodKey);
    const existing = await (this.prisma as any).hrmsAttendancePeriod.findUnique({
      where: { workspaceId_periodKey: { workspaceId, periodKey: cleanKey } },
    });
    if (!existing) throw new NotFoundException({ code: 'PERIOD_NOT_FOUND', message: `Attendance period ${cleanKey} has not been prepared.` });
    if (existing.status === 'LOCKED') return existing;
    if (existing.status !== 'APPROVED') {
      throw new ConflictException({
        code: 'ATTENDANCE_PERIOD_NOT_APPROVED',
        message: `Attendance period ${cleanKey} must be APPROVED before locking and freezing payroll snapshots.`,
      });
    }

    const live = await this.computeWorkspacePeriodData(workspaceId, cleanKey, true);
    if (live.openDiscrepancyCount > 0 || live.pendingLeaveCount > 0 || live.pendingWorkforceRequestCount > 0) {
      throw new ConflictException({
        code: 'ATTENDANCE_PERIOD_BLOCKERS',
        message: `Cannot lock ${cleanKey}: ${live.openDiscrepancyCount} open attendance discrepancies, ${live.pendingLeaveCount} pending leaves, and ${live.pendingWorkforceRequestCount} pending workforce requests must be resolved before locking.`,
        blockers: {
          openDiscrepancyCount: live.openDiscrepancyCount,
          pendingLeaveCount: live.pendingLeaveCount,
          pendingWorkforceRequestCount: live.pendingWorkforceRequestCount,
        },
      });
    }

    const now = new Date();
    const snapshotHash = sha256Hex({ periodKey: cleanKey, version: existing.version, rows: live.rows.map((r) => r.rowHash) });

    const locked = await this.prisma.$transaction(async (tx) => {
      await (tx as any).hrmsAttendancePeriodSnapshot.deleteMany({
        where: { periodId: existing.id, version: existing.version },
      });

      for (const r of live.rows) {
        await (tx as any).hrmsAttendancePeriodSnapshot.create({
          data: {
            workspaceId,
            periodId: existing.id,
            periodKey: cleanKey,
            version: existing.version,
            employeeId: r.employeeId,
            employeeCode: r.employeeCode,
            departmentId: r.departmentId,
            branchId: r.branchId,
            calendarDays: r.calendarDays,
            scheduledDays: r.scheduledDays,
            presentDays: r.presentDays,
            halfDays: r.halfDays,
            wfhDays: r.wfhDays,
            onDutyDays: r.onDutyDays,
            paidLeaveDays: r.paidLeaveDays,
            unpaidLeaveDays: r.unpaidLeaveDays,
            holidayDays: r.holidayDays,
            weeklyOffDays: r.weeklyOffDays,
            compOffDaysEarned: r.compOffDaysEarned,
            absentDays: r.absentDays,
            lopDays: r.lopDays,
            payableDays: r.payableDays,
            approvedAdjustmentDays: r.approvedAdjustmentDays,
            expectedMinutes: r.expectedMinutes,
            totalWorkMinutes: r.totalWorkMinutes,
            paidBreakMinutes: r.paidBreakMinutes,
            unpaidBreakMinutes: r.unpaidBreakMinutes,
            rawOvertimeMinutes: r.rawOvertimeMinutes,
            approvedOvertimeMinutes: r.approvedOvertimeMinutes,
            undertimeMinutes: r.undertimeMinutes,
            lateMinutes: r.lateMinutes,
            earlyDepartureMinutes: r.earlyDepartureMinutes,
            discrepancyCount: r.discrepancyCount,
            regularizedCount: r.regularizedCount,
            breakdownJson: r as unknown as Prisma.InputJsonValue,
            rowHash: r.rowHash,
            isLocked: true,
          },
        });
      }

      await (tx.attendanceRecord as any).updateMany({
        where: { workspaceId, date: { gte: live.periodStart, lte: live.periodEnd } },
        data: { lockedPeriodId: existing.id, periodLockedAt: now },
      });

      return (tx as any).hrmsAttendancePeriod.update({
        where: { id: existing.id },
        data: {
          status: 'LOCKED',
          lockedById: actorId,
          lockedAt: now,
          employeeCount: live.rows.length,
          openDiscrepancyCount: 0,
          snapshotHash,
          summaryJson: live.summary as Prisma.InputJsonValue,
        },
      });
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'ATTENDANCE_PERIOD_LOCKED',
      resourceType: 'HrmsAttendancePeriod',
      resourceId: existing.id,
      summary: `Locked monthly attendance period ${cleanKey} v${existing.version} (${live.rows.length} employee snapshots, SHA-256 ${snapshotHash.slice(0, 12)})`,
      metadata: { periodKey: cleanKey, version: existing.version, snapshotHash },
    });

    await this.outbox
      ?.recordEvent({
        eventType: 'attendance.period.locked',
        workspaceId,
        actorId,
        resourceType: 'hrms_attendance_period',
        resourceId: existing.id,
        resourceVersion: existing.version,
        data: { periodKey: cleanKey, version: existing.version, snapshotHash, employeeCount: live.rows.length },
      })
      ?.catch(() => null);

    return locked;
  }

  async reopenPeriod(actorId: string, workspaceId: string, periodKey: string, reason: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_APPROVE, PermissionKey.HRMS_ATTENDANCE_SYNC, PermissionKey.HRMS_SHIFTS_MANAGE],
      { write: true },
    );

    const cleanReason = (reason || '').trim();
    if (cleanReason.length < 5) {
      throw new BadRequestException({
        code: 'REOPEN_REASON_REQUIRED',
        message: 'A clear audit reason (at least 5 characters) is required to reopen a locked attendance period.',
      });
    }

    const { periodKey: cleanKey, periodStart, periodEnd } = this.parsePeriodKey(periodKey);
    const existing = await (this.prisma as any).hrmsAttendancePeriod.findUnique({
      where: { workspaceId_periodKey: { workspaceId, periodKey: cleanKey } },
    });
    if (!existing) throw new NotFoundException({ code: 'PERIOD_NOT_FOUND', message: `Attendance period ${cleanKey} not found.` });
    if (existing.status !== 'LOCKED') {
      throw new ConflictException({
        code: 'PERIOD_NOT_LOCKED',
        message: `Attendance period ${cleanKey} is currently ${existing.status}, not LOCKED.`,
      });
    }

    const activeFinalizedRun = await this.prisma.hrmsPayrollRun.findFirst({
      where: { workspaceId, periodKey: cleanKey, status: 'FINALIZED', reversedByRunId: null },
      select: { id: true, runNumber: true },
    });
    if (activeFinalizedRun) {
      throw new ConflictException({
        code: 'FINALIZED_PAYROLL_BLOCKS_REOPEN',
        message: `Cannot reopen attendance period ${cleanKey} because payroll run ${activeFinalizedRun.runNumber} is FINALIZED. Reverse that payroll run or process retro adjustments instead.`,
      });
    }

    const nextVersion = (existing.version || 1) + 1;
    const reopened = await this.prisma.$transaction(async (tx) => {
      await (tx as any).hrmsAttendancePeriodSnapshot.updateMany({
        where: { periodId: existing.id, version: existing.version },
        data: { isLocked: false },
      });

      await (tx.attendanceRecord as any).updateMany({
        where: {
          workspaceId,
          date: { gte: periodStart, lte: periodEnd },
          lockedPeriodId: existing.id,
          payrollLockedAt: null,
        },
        data: { lockedPeriodId: null, periodLockedAt: null },
      });

      return (tx as any).hrmsAttendancePeriod.update({
        where: { id: existing.id },
        data: {
          status: 'REOPENED',
          version: nextVersion,
          reopenedById: actorId,
          reopenedAt: new Date(),
          reopenReason: cleanReason,
          reopenCount: (existing.reopenCount || 0) + 1,
        },
      });
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'ATTENDANCE_PERIOD_REOPENED',
      resourceType: 'HrmsAttendancePeriod',
      resourceId: existing.id,
      summary: `Controlled reopen of attendance period ${cleanKey} (next snapshot v${nextVersion}): ${cleanReason}`,
      metadata: { periodKey: cleanKey, previousVersion: existing.version, nextVersion, reason: cleanReason },
    });

    await this.outbox
      ?.recordEvent({
        eventType: 'attendance.period.reopened',
        workspaceId,
        actorId,
        resourceType: 'hrms_attendance_period',
        resourceId: existing.id,
        resourceVersion: nextVersion,
        data: { periodKey: cleanKey, nextVersion, reason: cleanReason },
      })
      ?.catch(() => null);

    return reopened;
  }
}
