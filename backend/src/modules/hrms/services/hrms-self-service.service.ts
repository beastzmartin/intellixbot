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
import { dec, roundDec } from '../../../common/utils/decimal.util';
import { PrismaService } from '../../../core/database/prisma.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import {
  CreateProfileCorrectionDto,
  CreateTeamTransferRequestDto,
  DecideProfileCorrectionDto,
  DecideTeamTransferDto,
  SubmitCustomFormDto,
  UpsertCustomFormDto,
  UpsertPolicyExceptionDto,
  UpsertTaxDeclarationDto,
  VerifyTaxDeclarationDto,
} from '../dto/hrms-part05.dto';
import { maskCurrency, toMoneyString } from '../domain/payroll-calculator';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import { resolveAttendancePolicy } from '../../hr/domain/attendance-calculator';
import {
  categorizeOvertimeMinutes,
  classifyLeaveAttendanceConflicts,
  computeLateDeductionDays,
  computeShiftAndWorkAllowances,
  computeUnifiedPayableAndLop,
  evaluateCompOffLotsFifo,
} from '../domain/hrms-attendance-integration.domain';
import { resolveTimeZone } from '../domain/workforce-calculator';

@Injectable()
export class HrmsSelfServiceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    private readonly secretBox: SecretBoxService,
    @Optional()
    @Inject(forwardRef(() => ApprovalEngineService))
    private readonly approvalEngine?: ApprovalEngineService,
    @Optional() private readonly notifications?: NotificationEngineService,
  ) {}

  private sealSensitive(workspaceId: string, id: string, kind: string, payload: unknown): string {
    return this.secretBox.seal(JSON.stringify(payload), `hrms:${workspaceId}:${kind}:${id}`);
  }

  private openSensitive<T>(workspaceId: string, id: string, kind: string, cipher?: string | null): T | null {
    if (!cipher) return null;
    try {
      return JSON.parse(this.secretBox.open(cipher, `hrms:${workspaceId}:${kind}:${id}`)) as T;
    } catch {
      return null;
    }
  }

  // ============================================================================
  // 1. Unified Employee Self-Service Portal
  // ============================================================================

  async getEmployeePortalSummary(actorId: string, workspaceId: string, revealSalary = false) {
    const { state, roleKey, isOwner } = await this.access.assertAccess(
      actorId,
      workspaceId,
      PermissionKey.HRMS_VIEW,
      { feature: 'hrms_self_service', allowSelfServiceWhenRestricted: true },
    );

    const emp = await this.prisma.employee.findFirst({
      where: { workspaceId, userId: actorId, deletedAt: null },
      include: {
        department: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true, city: true, country: true } },
        designationRef: { select: { id: true, name: true } },
        jobGrade: { select: { id: true, name: true, code: true } },
        primaryManagerEmployee: { select: { id: true, employeeCode: true, fullName: true, designation: true } },
      },
    });

    if (!emp) {
      return {
        subscription: state,
        linkedEmployee: null,
        message: 'Your workspace account is not yet linked to an HRMS employee record. Ask HR to link your profile.',
      };
    }

    const fieldAccess = await this.access.getFieldAccess(actorId, workspaceId, roleKey, isOwner, true);
    const currentYear = new Date().getUTCFullYear();
    const fiscalYear =
      new Date().getUTCMonth() >= 3
        ? `${currentYear}-${String(currentYear + 1).slice(-2)}`
        : `${currentYear - 1}-${String(currentYear).slice(-2)}`;

    const todayStart = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
    const thirtyDaysAgo = new Date(todayStart.getTime() - 30 * 86_400_000);
    const currentPeriodKey = new Date().toISOString().slice(0, 7);
    const [pYear, pMonth] = currentPeriodKey.split('-').map(Number);
    const periodStart = new Date(Date.UTC(pYear, pMonth - 1, 1));
    const periodEnd = new Date(Date.UTC(pYear, pMonth, 0, 23, 59, 59, 999));
    const startDayMs = Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth(), periodStart.getUTCDate());
    const endDayMs = Date.UTC(periodEnd.getUTCFullYear(), periodEnd.getUTCMonth(), periodEnd.getUTCDate());
    const calendarDaysInPeriod = Math.max(1, Math.floor((endDayMs - startDayMs) / 86_400_000) + 1);

    const [
      leaveBalances,
      recentLeaves,
      workforceRequests,
      recentAttendance,
      recentPunchEvents,
      currentPeriodStatus,
      activeComp,
      payslips,
      taxDeclarations,
      expenses,
      tickets,
      assignedAssets,
      documents,
      policies,
      policyAcks,
      onboardingPlans,
      goals,
      reviews,
      enrollments,
      correctionRequests,
      customForms,
      formSubmissions,
      notifications,
      payrollSettings,
      periodAttendance,
      shiftsList,
      compOffLedgerRows,
      retroAdjustments,
      wsHolidays,
      wsSettingsRow,
      workspaceMeta,
    ] = await Promise.all([
      this.prisma.hrmsLeaveBalance.findMany({
        where: { workspaceId, employeeId: emp.id, year: currentYear },
        include: { leaveType: { select: { id: true, code: true, name: true, color: true, isPaid: true } } },
      }),
      this.prisma.leaveRequest.findMany({
        where: { workspaceId, employeeId: emp.id },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      this.prisma.hrmsWorkforceRequest.findMany({
        where: { workspaceId, employeeId: emp.id },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      this.prisma.attendanceRecord.findMany({
        where: { workspaceId, employeeId: emp.id, date: { gte: thirtyDaysAgo } },
        include: { shift: { select: { id: true, code: true, name: true, startTime: true, endTime: true } } },
        orderBy: { date: 'desc' },
        take: 20,
      }),
      (this.prisma as any).attendancePunchEvent.findMany({
        where: { workspaceId, employeeId: emp.id, occurredAt: { gte: thirtyDaysAgo } },
        orderBy: { occurredAt: 'desc' },
        take: 20,
      }),
      (this.prisma as any).hrmsAttendancePeriod.findUnique({
        where: { workspaceId_periodKey: { workspaceId, periodKey: currentPeriodKey } },
        select: { id: true, periodKey: true, status: true, version: true, lockedAt: true },
      }),
      this.prisma.hrmsEmployeeCompensation.findFirst({
        where: { workspaceId, employeeId: emp.id, status: 'ACTIVE' },
        orderBy: { version: 'desc' },
      }),
      this.prisma.hrmsPayslip.findMany({
        where: { workspaceId, employeeId: emp.id, isPublished: true },
        include: {
          payrollRun: { select: { id: true, runNumber: true, runType: true, status: true } },
          runItem: {
            select: { grossPay: true, totalDeductions: true, netPay: true, payableDays: true, lopDays: true, disbursementStatus: true },
          },
        },
        orderBy: [{ periodKey: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        take: 50,
      }),
      this.prisma.hrmsTaxDeclaration.findMany({
        where: { workspaceId, employeeId: emp.id },
        orderBy: { fiscalYear: 'desc' },
      }),
      this.prisma.hrmsExpenseClaim.findMany({
        where: { workspaceId, employeeId: emp.id },
        include: { category: { select: { id: true, name: true, code: true } } },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      this.prisma.hrmsHelpdeskTicket.findMany({
        where: { workspaceId, employeeId: emp.id },
        orderBy: { updatedAt: 'desc' },
        take: 10,
      }),
      this.prisma.hrmsAsset.findMany({
        where: { workspaceId, currentEmployeeId: emp.id },
        include: {
          assignments: {
            where: { employeeId: emp.id, returnedAt: null },
            orderBy: { assignedAt: 'desc' },
            take: 1,
          },
        },
      }),
      this.prisma.hrmsEmployeeDocument.findMany({
        where: {
          workspaceId,
          employeeId: emp.id,
          deletedAt: null,
          isConfidential: false,
          visibility: { in: ['EMPLOYEE_AND_HR', 'MANAGER_AND_HR'] },
        },
        orderBy: { updatedAt: 'desc' },
        take: 25,
      }),
      this.prisma.hrmsWorkforcePolicy.findMany({
        where: { workspaceId, status: 'ACTIVE' },
        orderBy: { publishedAt: 'desc' },
      }),
      this.prisma.hrmsPolicyAcknowledgment.findMany({
        where: { workspaceId, employeeId: emp.id },
      }),
      this.prisma.hrmsOnboardingPlan.findMany({
        where: { workspaceId, employeeId: emp.id },
        include: { tasks: { orderBy: [{ sortOrder: 'asc' }, { dueDate: 'asc' }] } },
        orderBy: { createdAt: 'desc' },
        take: 2,
      }),
      this.prisma.hrmsEmployeeGoal.findMany({
        where: { workspaceId, employeeId: emp.id },
        orderBy: { updatedAt: 'desc' },
        take: 15,
      }),
      this.prisma.hrmsPerformanceReview.findMany({
        where: { workspaceId, employeeId: emp.id },
        include: { cycle: { select: { id: true, name: true, status: true, selfReviewDueDate: true } } },
        orderBy: { updatedAt: 'desc' },
        take: 6,
      }),
      this.prisma.hrmsTrainingEnrollment.findMany({
        where: { workspaceId, employeeId: emp.id },
        include: { program: { select: { id: true, code: true, title: true, category: true, isMandatory: true } } },
        orderBy: [{ status: 'asc' }, { dueDate: 'asc' }],
        take: 15,
      }),
      this.prisma.hrmsProfileCorrectionRequest.findMany({
        where: { workspaceId, employeeId: emp.id },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
      this.prisma.hrmsCustomForm.findMany({
        where: { workspaceId, isActive: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.hrmsCustomFormSubmission.findMany({
        where: { workspaceId, employeeId: emp.id },
      }),
      this.prisma.notification
        .findMany({
          where: { workspaceId, recipientUserId: actorId },
          orderBy: { createdAt: 'desc' },
          take: 12,
          select: { id: true, title: true, body: true, readAt: true, type: true, createdAt: true, deepLink: true },
        })
        .then((rows) =>
          rows.map((r) => ({
            id: r.id,
            title: r.title,
            message: r.body,
            isRead: Boolean(r.readAt),
            type: r.type,
            createdAt: r.createdAt,
            actionUrl: r.deepLink,
          })),
        )
        .catch(() => []),
      typeof (this.prisma as any).hrmsPayrollSettings?.findUnique === 'function'
        ? (this.prisma as any).hrmsPayrollSettings.findUnique({ where: { workspaceId } }).catch(() => null)
        : Promise.resolve(null),
      this.prisma.attendanceRecord.findMany({
        where: { workspaceId, employeeId: emp.id, date: { gte: periodStart, lte: periodEnd } },
        include: {
          shift: {
            select: {
              id: true,
              code: true,
              name: true,
              isOvernight: true,
              shiftAllowanceAmount: true,
              shiftAllowanceMode: true,
              nightAllowanceAmount: true,
              weekendAllowanceAmount: true,
              holidayAllowanceAmount: true,
              fieldAllowanceAmount: true,
              minWorkMinutes: true,
            },
          },
        },
      }),
      typeof (this.prisma as any).hrmsShiftDefinition?.findMany === 'function'
        ? (this.prisma as any).hrmsShiftDefinition.findMany({ where: { workspaceId, deletedAt: null } }).catch(() => [])
        : Promise.resolve([]),
      typeof (this.prisma as any).hrmsLeaveLedger?.findMany === 'function'
        ? (this.prisma as any).hrmsLeaveLedger
            .findMany({
              where: {
                workspaceId,
                employeeId: emp.id,
                OR: [{ leaveType: { code: 'COMPENSATORY' } }, { entryType: { startsWith: 'COMP_OFF' } }],
              },
              orderBy: { effectiveDate: 'asc' },
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof (this.prisma as any).hrmsPayrollRetroAdjustment?.findMany === 'function'
        ? (this.prisma as any).hrmsPayrollRetroAdjustment
            .findMany({ where: { workspaceId, employeeId: emp.id }, orderBy: { createdAt: 'desc' }, take: 10 })
            .catch(() => [])
        : Promise.resolve([]),
      typeof (this.prisma as any).hrmsHoliday?.findMany === 'function'
        ? (this.prisma as any).hrmsHoliday
            .findMany({ where: { workspaceId, date: { gte: periodStart, lte: periodEnd } }, select: { date: true } })
            .catch(() => [])
        : Promise.resolve([]),
      typeof (this.prisma as any).workspaceSettings?.findUnique === 'function'
        ? (this.prisma as any).workspaceSettings.findUnique({ where: { workspaceId } }).catch(() => null)
        : Promise.resolve(null),
      typeof (this.prisma as any).workspace?.findUnique === 'function'
        ? (this.prisma as any).workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } }).catch(() => null)
        : Promise.resolve(null),
    ]);

    const lockedSnapshot =
      currentPeriodStatus?.status === 'LOCKED' &&
      typeof (this.prisma as any).hrmsAttendancePeriodSnapshot?.findFirst === 'function'
        ? await (this.prisma as any).hrmsAttendancePeriodSnapshot
            .findFirst({ where: { periodId: currentPeriodStatus.id, version: currentPeriodStatus.version, employeeId: emp.id } })
            .catch(() => null)
        : null;

    const wsTz = resolveTimeZone(workspaceMeta?.timezone);
    const stdDailyHours = Number(payrollSettings?.standardDailyHours || 8);
    const stdWorkingDays = Number(payrollSettings?.standardWorkingDays || 26);
    const lopDayBasis = String(payrollSettings?.lopDayBasis || 'CALENDAR_DAYS');
    const effPolicy = resolveAttendancePolicy({
      employee: emp as any,
      policies: (policies as any[]).filter((p) => p.category === 'ATTENDANCE' || p.category === 'OVERTIME'),
      workspaceSettings: wsSettingsRow,
      referenceDate: periodEnd,
    });
    const shiftsMap = new Map<string, any>(
      (shiftsList as any[]).map((sh) => [
        sh.id,
        {
          ...sh,
          shiftAllowanceAmount: Number(sh.shiftAllowanceAmount || 0),
          nightAllowanceAmount: Number(sh.nightAllowanceAmount || 0),
          weekendAllowanceAmount: Number(sh.weekendAllowanceAmount || 0),
          holidayAllowanceAmount: Number(sh.holidayAllowanceAmount || 0),
          fieldAllowanceAmount: Number(sh.fieldAllowanceAmount || 0),
        },
      ]),
    );
    let mePaidLeave = dec(0);
    let meWorkedScheduled = dec(0);
    let mePaidOffs = 0;
    let meScheduled = 0;
    let meRawLop = dec(0);
    let meWeekdayOt = 0;
    let meWeekendOt = 0;
    let meHolidayOt = 0;
    let meNightOt = 0;
    for (const r of periodAttendance as any[]) {
      const isOff = Boolean(r.isHoliday || r.isWeeklyOff || r.status === 'HOLIDAY' || r.status === 'WEEKLY_OFF');
      const baseMins = r.shift?.minWorkMinutes || stdDailyHours * 60 || 480;
      const pLeave = r.paidLeaveMinutes
        ? Prisma.Decimal.min(dec(1), dec(r.paidLeaveMinutes).dividedBy(baseMins))
        : dec(0);
      const units = dec(r.payableUnits ?? (r.status === 'ABSENT' ? 0 : r.status === 'HALF_DAY' ? '0.5' : 1));
      if (isOff) mePaidOffs += 1;
      else {
        meScheduled += 1;
        mePaidLeave = mePaidLeave.plus(pLeave);
        meWorkedScheduled = meWorkedScheduled.plus(Prisma.Decimal.max(dec(0), units.minus(pLeave)));
        if (units.lessThan(1)) meRawLop = meRawLop.plus(dec(1).minus(units));
      }
      const ot = effPolicy.overtimeRequiresApproval
        ? Number(r.approvedOvertimeMinutes || 0)
        : Number(r.approvedOvertimeMinutes || r.rawOvertimeMinutes || r.overtimeMinutes || 0);
      if (ot > 0) {
        const cat = categorizeOvertimeMinutes({
          overtimeMinutes: ot,
          workStart: r.checkInAt,
          workEnd: r.checkOutAt,
          isHoliday: Boolean(r.isHoliday),
          isWeeklyOff: Boolean(r.isWeeklyOff),
          nightWindowStart: effPolicy.nightWindowStart,
          nightWindowEnd: effPolicy.nightWindowEnd,
          timeZone: wsTz,
          multipliers: {
            weekday: 1.5,
            weekend: Number(payrollSettings?.weekendOvertimeMultiplier || 2.0),
            holiday: Number(payrollSettings?.holidayOvertimeMultiplier || 2.5),
            night: Number(payrollSettings?.nightOvertimeMultiplier || 1.75),
          },
        });
        meWeekdayOt += cat.weekdayMinutes;
        meWeekendOt += cat.weekendMinutes;
        meHolidayOt += cat.holidayMinutes;
        meNightOt += cat.nightMinutes;
      }
    }
    const meLateRes = computeLateDeductionDays({ records: periodAttendance as any[], lateDeduction: effPolicy.lateDeduction });
    const meAllowances = computeShiftAndWorkAllowances({
      records: periodAttendance as any[],
      shiftsById: shiftsMap,
      activeDaysInPeriod: calendarDaysInPeriod,
      totalCalendarDaysInPeriod: calendarDaysInPeriod,
    });
    const meUnified = computeUnifiedPayableAndLop({
      lopDayBasis,
      calendarDaysInPeriod,
      activeDaysInPeriod: calendarDaysInPeriod,
      scheduledWorkingDays: meScheduled || stdWorkingDays,
      standardWorkingDays: stdWorkingDays,
      rawCalendarPayableDays: Prisma.Decimal.max(dec(0), dec(calendarDaysInPeriod).minus(meRawLop)).toNumber(),
      rawLopDays: meRawLop.toNumber(),
      lateDeductionDays: meLateRes.lateDeductionDays,
      workedOnScheduledDays: meWorkedScheduled.toNumber(),
      paidLeaveDays: mePaidLeave.toNumber(),
      paidOffsAndHolidays: mePaidOffs,
    });
    const compOffSummary = evaluateCompOffLotsFifo({ entries: compOffLedgerRows as any[], asOfDate: new Date() });
    let weeklyOffNums = [6, 7];
    try {
      if (wsSettingsRow?.weeklyHolidays) {
        const parsed = JSON.parse(wsSettingsRow.weeklyHolidays);
        if (Array.isArray(parsed)) weeklyOffNums = parsed.map(Number);
      }
    } catch {
      weeklyOffNums = [6, 7];
    }
    const holidaySet = new Set<string>((wsHolidays as any[]).map((h) => new Date(h.date).toISOString().slice(0, 10)));
    const leaveAttendanceConflicts = classifyLeaveAttendanceConflicts({
      employeeId: emp.id,
      timeZone: wsTz,
      shiftStartTime: wsSettingsRow?.workStartTime || '09:00',
      shiftEndTime: wsSettingsRow?.workEndTime || '18:00',
      leaves: (recentLeaves as any[]).filter((l) => ['PENDING', 'APPROVED'].includes(l.status)),
      records: periodAttendance as any[],
      holidaysSet: holidaySet,
      weeklyOffDays: weeklyOffNums,
      workforceRequests: workforceRequests as any[],
    }).filter((c) => c.resolutionStatus === 'OPEN');

    const ackedPolicyIds = new Set(policyAcks.map((a) => `${a.policyId}:${a.policyVersion}`));
    const pendingPolicies = policies.filter(
      (p) =>
        p.requiresAcknowledgment &&
        p.content.trim().length > 0 &&
        !ackedPolicyIds.has(`${p.id}:${p.version}`) &&
        (p.scopeType === 'WORKSPACE' ||
          (p.scopeType === 'DEPARTMENT' && p.scopeTargetId === emp.departmentId) ||
          (p.scopeType === 'BRANCH' && p.scopeTargetId === emp.branchId) ||
          (p.scopeType === 'EMPLOYEE' && p.scopeTargetId === emp.id)),
    );
    const pendingDocuments = documents.filter((d) => d.requiresAcknowledgment && !d.acknowledgedAt);
    const unacknowledgedAssets = assignedAssets.filter((a) => a.assignments[0] && !a.assignments[0].acknowledgedAt);
    const submittedFormIds = new Set(formSubmissions.map((s) => s.formId));
    const applicableForms = customForms.filter((f) => {
      const targets = Array.isArray(f.targetDepartmentIds) ? (f.targetDepartmentIds as string[]) : [];
      return targets.length === 0 || (emp.departmentId && targets.includes(emp.departmentId));
    });

    const curr = activeComp?.currency || 'INR';
    const compensationSummary = activeComp
      ? {
          id: activeComp.id,
          version: activeComp.version,
          currency: curr,
          wageType: activeComp.wageType,
          taxRegime: activeComp.taxRegime,
          effectiveFrom: activeComp.effectiveFrom,
          masked: !revealSalary,
          annualCtc: revealSalary ? toMoneyString(activeComp.annualCtc) : maskCurrency(curr),
          monthlyGross: revealSalary ? toMoneyString(activeComp.monthlyGross) : maskCurrency(curr),
          monthlyNetEstimate: revealSalary ? toMoneyString(activeComp.monthlyNetEstimate) : maskCurrency(curr),
          hasCompensationLetterPdf: true,
        }
      : null;

    const canAny = async (keys: PermissionKey[]) => {
      if (isOwner) return true;
      for (const k of keys) {
        if (await this.access.hasPermission(actorId, workspaceId, k)) return true;
      }
      return false;
    };
    const [
      canCompView,
      canPayslipsView,
      canExpensesView,
      canHelpdeskView,
      canAssetsView,
      canDocsView,
      canPoliciesView,
      canOnboardingView,
      canLearningView,
      canPerfView,
    ] = await Promise.all([
      canAny([PermissionKey.HRMS_COMPENSATION_VIEW]),
      canAny([PermissionKey.HRMS_PAYSLIPS_SELF_VIEW, PermissionKey.HRMS_PAYROLL_VIEW]),
      canAny([PermissionKey.HRMS_EXPENSES_APPLY]),
      canAny([PermissionKey.HRMS_HELPDESK_SUBMIT, PermissionKey.HRMS_HELPDESK_MANAGE]),
      canAny([PermissionKey.WORKPLACE_ASSETS_VIEW, PermissionKey.HRMS_ASSETS_VIEW]),
      canAny([PermissionKey.WORKPLACE_DOCUMENTS_VIEW, PermissionKey.HRMS_DOCUMENTS_VIEW]),
      canAny([PermissionKey.HRMS_POLICIES_VIEW]),
      canAny([PermissionKey.WORKPLACE_ONBOARDING_VIEW, PermissionKey.HRMS_ONBOARDING_VIEW]),
      canAny([PermissionKey.WORKPLACE_LEARNING_VIEW, PermissionKey.HRMS_LEARNING_VIEW]),
      canAny([PermissionKey.HRMS_PERFORMANCE_VIEW]),
    ]);

    return {
      subscription: state,
      fiscalYear,
      linkedEmployee: {
        id: emp.id,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        workEmail: emp.workEmail || emp.email,
        personalEmail: emp.personalEmail,
        phoneNumber: emp.phoneNumber,
        alternatePhone: emp.alternatePhone,
        status: emp.status,
        employmentType: emp.employmentType,
        workMode: emp.workMode,
        workLocation: emp.workLocation,
        joiningDate: emp.joiningDate,
        probationEndDate: emp.probationEndDate,
        designation: emp.designationRef?.name || emp.designation,
        department: emp.department,
        branch: emp.branch,
        jobGrade: emp.jobGrade,
        primaryManager: emp.primaryManagerEmployee,
        personalInfo: emp.personalInfo || {},
        emergencyContacts: emp.emergencyContacts || [],
        qualifications: emp.qualifications || [],
        hasBankDetails: Boolean(emp.bankDetailsEncrypted),
      },
      fieldAccess,
      actionCounts: {
        pendingDocuments: pendingDocuments.length,
        pendingPolicies: pendingPolicies.length,
        unacknowledgedAssets: unacknowledgedAssets.length,
        openOnboardingTasks: onboardingPlans.flatMap((p) => p.tasks).filter((t) => t.status !== 'COMPLETED' && t.status !== 'SKIPPED').length,
        pendingSelfReviews: reviews.filter((r) => r.status === 'PENDING_SELF').length,
        pendingTrainings: enrollments.filter((e) => e.status !== 'COMPLETED').length,
        openCorrectionRequests: correctionRequests.filter((c) => c.status === 'PENDING').length,
      },
      leaveBalances,
      recentLeaves,
      workforceRequests,
      attendanceSummary: {
        present: recentAttendance.filter((r) => ['PRESENT', 'LATE', 'REMOTE'].includes(r.status)).length,
        late: recentAttendance.filter((r) => r.status === 'LATE' || r.lateMinutes > 0).length,
        onLeave: recentAttendance.filter((r) => r.status === 'ON_LEAVE').length,
        onDuty: recentAttendance.filter((r: any) => Boolean(r.isOnDuty)).length,
        totalWorkMinutes: recentAttendance.reduce((s, r) => s + (r.workMinutes || 0), 0),
        totalExpectedMinutes: recentAttendance.reduce((s, r) => s + (r.expectedMinutes || 0), 0),
        totalPaidBreakMinutes: recentAttendance.reduce((s, r) => s + (r.paidBreakMinutes || 0), 0),
        totalUnpaidBreakMinutes: recentAttendance.reduce((s, r) => s + (r.unpaidBreakMinutes || 0), 0),
        totalUndertimeMinutes: recentAttendance.reduce((s, r) => s + (r.undertimeMinutes || 0), 0),
        approvedOvertimeMinutes: recentAttendance.reduce((s, r: any) => s + (r.approvedOvertimeMinutes || 0), 0),
        openDiscrepancies: recentAttendance.filter((r) => r.discrepancyStatus === 'OPEN').length,
        currentPeriodKey,
        lopDayBasis: lockedSnapshot ? String(lockedSnapshot.lopDayBasisApplied || lopDayBasis) : lopDayBasis,
        payableDays: lockedSnapshot ? Number(lockedSnapshot.payableDays || 0) : meUnified.payableDays,
        lopDays: lockedSnapshot ? Number(lockedSnapshot.lopDays || 0) : meUnified.lopDays,
        lateDeductionDays: lockedSnapshot ? Number(lockedSnapshot.lateDeductionDays || 0) : meLateRes.lateDeductionDays,
        periodClosingStatus: currentPeriodStatus?.status || 'OPEN',
        overtimeBreakdown: {
          weekdayMinutes: lockedSnapshot ? Number(lockedSnapshot.weekdayOvertimeMinutes || 0) : meWeekdayOt,
          weekendMinutes: lockedSnapshot ? Number(lockedSnapshot.weekendOvertimeMinutes || 0) : meWeekendOt,
          holidayMinutes: lockedSnapshot ? Number(lockedSnapshot.holidayOvertimeMinutes || 0) : meHolidayOt,
          nightMinutes: lockedSnapshot ? Number(lockedSnapshot.nightOvertimeMinutes || 0) : meNightOt,
        },
        allowances: lockedSnapshot
          ? {
              totalAmount: roundDec(
                dec(lockedSnapshot.shiftAllowanceAmount || 0)
                  .plus(dec(lockedSnapshot.nightAllowanceAmount || 0))
                  .plus(dec(lockedSnapshot.weekendAllowanceAmount || 0))
                  .plus(dec(lockedSnapshot.holidayAllowanceAmount || 0))
                  .plus(dec(lockedSnapshot.fieldAllowanceAmount || 0)),
                2,
              ).toNumber(),
              shiftAllowanceAmount: Number(lockedSnapshot.shiftAllowanceAmount || 0),
              nightAllowanceAmount: Number(lockedSnapshot.nightAllowanceAmount || 0),
              weekendAllowanceAmount: Number(lockedSnapshot.weekendAllowanceAmount || 0),
              holidayAllowanceAmount: Number(lockedSnapshot.holidayAllowanceAmount || 0),
              fieldAllowanceAmount: Number(lockedSnapshot.fieldAllowanceAmount || 0),
              breakdown: Array.isArray(lockedSnapshot.allowanceBreakdownJson) ? lockedSnapshot.allowanceBreakdownJson : [],
            }
          : meAllowances,
      },
      compOffSummary,
      retroAdjustments,
      leaveAttendanceConflicts,
      recentAttendance,
      recentPunchEvents,
      currentPeriodStatus: currentPeriodStatus || null,
      compensationSummary: canCompView || (revealSalary && canPayslipsView) ? compensationSummary : null,
      payslips: canPayslipsView
        ? payslips.map((ps: any) => ({
            id: ps.id,
            payslipNumber: ps.payslipNumber,
            payrollRunId: ps.payrollRunId,
            runNumber: ps.payrollRun?.runNumber || '',
            runType: ps.payrollRun?.runType || 'REGULAR',
            runStatus: ps.payrollRun?.status || 'FINALIZED',
            isReversed: ps.payrollRun?.status === 'REVERSED',
            periodKey: ps.periodKey,
            periodStart: ps.periodStart,
            periodEnd: ps.periodEnd,
            payDate: ps.payDate,
            currency: ps.currency,
            grossPay: ps.grossPay,
            totalDeductions: ps.totalDeductions,
            netPay: ps.netPay,
            snapshotHash: ps.snapshotHash,
            isPublished: ps.isPublished,
            publishedAt: ps.publishedAt,
            createdAt: ps.createdAt,
            runItem: ps.runItem,
            payrollRun: ps.payrollRun,
          }))
        : [],
      taxDeclarations: canPayslipsView ? taxDeclarations : [],
      expenses: canExpensesView ? expenses : [],
      tickets: canHelpdeskView
        ? tickets.map((t) => ({
            ...t,
            messagesJson: Array.isArray(t.messagesJson) ? (t.messagesJson as any[]).filter((m) => !m.isInternalNote) : [],
          }))
        : [],
      assignedAssets: canAssetsView ? assignedAssets : [],
      documents: canDocsView
        ? documents.filter((d: any) => !d.isConfidential && d.visibility === 'EMPLOYEE_AND_HR')
        : [],
      pendingPolicies: canPoliciesView ? pendingPolicies : [],
      onboardingPlans: canOnboardingView ? onboardingPlans : [],
      goals: canPerfView ? goals : [],
      reviews: canPerfView ? reviews : [],
      enrollments: canLearningView ? enrollments : [],
      correctionRequests: correctionRequests.map((c) => ({
        id: c.id,
        requestNumber: c.requestNumber,
        section: c.section,
        requestedChangesJson: c.requestedChangesJson,
        hasEncryptedPayload: Boolean(c.encryptedPayload),
        reason: c.reason,
        status: c.status,
        reviewNotes: c.reviewNotes,
        reviewedAt: c.reviewedAt,
        createdAt: c.createdAt,
      })),
      customForms: applicableForms.map((f) => ({
        ...f,
        submitted: submittedFormIds.has(f.id),
      })),
      notifications,
    };
  }

  // ============================================================================
  // 2. Restricted Employee Information Correction Requests
  // ============================================================================

  async createProfileCorrectionRequest(actorId: string, workspaceId: string, dto: CreateProfileCorrectionDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_VIEW, {
      write: true,
      feature: 'hrms_self_service',
    });
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const employeeId = dto.employeeId && (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_EMPLOYEES_EDIT))
      ? dto.employeeId
      : actorEmp?.id;
    if (!employeeId) {
      throw new BadRequestException({ code: 'EMPLOYEE_NOT_LINKED', message: 'Your account must be linked to an employee record.' });
    }

    const isSensitive = dto.section === 'BANK' || dto.section === 'CONFIDENTIAL';
    const count = await this.prisma.hrmsProfileCorrectionRequest.count({ where: { workspaceId } });
    const requestNumber = `COR-${new Date().getUTCFullYear()}-${String(count + 1).padStart(4, '0')}`;

    const created = await this.prisma.hrmsProfileCorrectionRequest.create({
      data: {
        workspaceId,
        requestNumber,
        employeeId,
        section: dto.section,
        requestedChangesJson: isSensitive ? ({ fields: Object.keys(dto.requestedChanges || {}) } as Prisma.InputJsonValue) : (dto.requestedChanges as Prisma.InputJsonValue),
        encryptedPayload: null,
        reason: dto.reason.trim(),
        status: 'PENDING',
      },
    });

    const finalRow = isSensitive
      ? await this.prisma.hrmsProfileCorrectionRequest.update({
          where: { id: created.id },
          data: { encryptedPayload: this.sealSensitive(workspaceId, created.id, 'profile_correction', dto.requestedChanges) },
        })
      : created;

    if (this.approvalEngine) {
      try {
        const req = await this.approvalEngine.submit(actorId, {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `profile_correction:${finalRow.id}`,
          module: 'HRMS',
          entityType: 'HRMS_PROFILE_CORRECTION',
          entityId: finalRow.id,
          title: `Profile Correction ${finalRow.requestNumber} (${dto.section})`,
          remarks: dto.reason.trim(),
          idempotencyKey: `hrms_cor:${finalRow.id}`,
          pendingChange: { type: 'HRMS_WORKFORCE', entityType: 'HRMS_PROFILE_CORRECTION', entityId: finalRow.id },
          skipReadiness: true,
        });
        if (req?.id) {
          await this.prisma.hrmsProfileCorrectionRequest.update({
            where: { id: finalRow.id },
            data: { approvalRequestId: req.id },
          });
        }
      } catch {
        // Direct HR decision remains available
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId,
      category: 'SELF_SERVICE',
      action: 'PROFILE_CORRECTION_REQUESTED',
      resourceType: 'HrmsProfileCorrectionRequest',
      resourceId: finalRow.id,
      summary: `Submitted ${dto.section} profile correction request ${finalRow.requestNumber}`,
    });

    return {
      id: finalRow.id,
      requestNumber: finalRow.requestNumber,
      section: finalRow.section,
      status: finalRow.status,
      reason: finalRow.reason,
      createdAt: finalRow.createdAt,
    };
  }

  async listProfileCorrectionRequests(actorId: string, workspaceId: string, filters?: { status?: string; mineOnly?: string }) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_EMPLOYEES_EDIT, PermissionKey.HRMS_VIEW],
      { feature: 'hrms_self_service', allowSelfServiceWhenRestricted: true },
    );
    const canManage = auth.isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_EMPLOYEES_EDIT));
    const canConfidential = auth.isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_CONFIDENTIAL_VIEW));
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const mineOnly = !canManage || filters?.mineOnly === 'true';
    const visibleIds = mineOnly ? null : await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);

    const rows = await this.prisma.hrmsProfileCorrectionRequest.findMany({
      where: {
        workspaceId,
        ...(filters?.status && filters.status !== 'ALL' ? { status: filters.status } : {}),
        ...(mineOnly ? { employeeId: actorEmp?.id || '__none__' } : visibleIds !== null ? { employeeId: { in: visibleIds } } : {}),
      },
      include: { employee: { select: { id: true, employeeCode: true, fullName: true, designation: true } } },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    });

    return rows.map((r) => ({
      id: r.id,
      requestNumber: r.requestNumber,
      employeeId: r.employeeId,
      employee: r.employee,
      section: r.section,
      requestedChangesJson: r.requestedChangesJson,
      decryptedSensitiveChanges:
        r.encryptedPayload && (canConfidential || r.employeeId === actorEmp?.id)
          ? this.openSensitive(workspaceId, r.id, 'profile_correction', r.encryptedPayload)
          : null,
      reason: r.reason,
      status: r.status,
      reviewNotes: r.reviewNotes,
      reviewedById: r.reviewedById,
      reviewedAt: r.reviewedAt,
      createdAt: r.createdAt,
    }));
  }

  async decideProfileCorrectionRequest(
    actorId: string,
    workspaceId: string,
    requestId: string,
    dto: DecideProfileCorrectionDto,
  ) {
    const { isOwner } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_EMPLOYEES_EDIT, {
      write: true,
      feature: 'hrms_self_service',
    });
    const req = await this.prisma.hrmsProfileCorrectionRequest.findFirst({
      where: { id: requestId, workspaceId },
      include: { employee: true },
    });
    if (!req) throw new NotFoundException({ code: 'CORRECTION_REQUEST_NOT_FOUND', message: 'Correction request not found.' });
    if (req.employee?.userId === actorId && !isOwner) {
      throw new ForbiddenException({
        code: 'SELF_APPROVAL_DISALLOWED',
        message: 'You cannot approve or reject your own profile correction request.',
      });
    }
    if (req.status !== 'PENDING') {
      throw new BadRequestException({ code: 'CORRECTION_ALREADY_DECIDED', message: `Correction request is already ${req.status}.` });
    }
    if ((req.section === 'BANK' || req.section === 'CONFIDENTIAL') && !isOwner) {
      const canConfEdit = await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_CONFIDENTIAL_EDIT);
      if (!canConfEdit) {
        throw new ForbiddenException({
          code: 'CONFIDENTIAL_EDIT_FORBIDDEN',
          message: 'Approving bank or confidential corrections requires confidential edit permission.',
        });
      }
    }

    return this.applyProfileCorrectionDecision(req.id, dto.decision, actorId, dto.reviewNotes || null);
  }

  async reconcileProfileCorrectionApproval(requestId: string, outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED', actorId: string | null, notes?: string | null) {
    const req = await this.prisma.hrmsProfileCorrectionRequest.findUnique({ where: { id: requestId } });
    if (!req || req.status !== 'PENDING') return null;
    if (outcome === 'CANCELLED') {
      return this.prisma.hrmsProfileCorrectionRequest.update({
        where: { id: requestId },
        data: { status: 'CANCELLED', reviewNotes: notes || 'Withdrawn' },
      });
    }
    return this.applyProfileCorrectionDecision(requestId, outcome, actorId || 'SYSTEM', notes || null);
  }

  private async applyProfileCorrectionDecision(
    requestId: string,
    decision: 'APPROVED' | 'REJECTED',
    actorId: string,
    reviewNotes: string | null,
  ) {
    const req = await this.prisma.hrmsProfileCorrectionRequest.findUnique({
      where: { id: requestId },
      include: { employee: true },
    });
    if (!req) return null;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (decision === 'APPROVED') {
        const updateData: Prisma.EmployeeUncheckedUpdateInput = {};
        if (req.section === 'BANK' || req.section === 'CONFIDENTIAL') {
          const decrypted = this.openSensitive<Record<string, unknown>>(
            req.workspaceId,
            req.id,
            'profile_correction',
            req.encryptedPayload,
          );
          if (decrypted) {
            if (req.section === 'BANK') {
              updateData.bankDetailsEncrypted = this.secretBox.seal(
                JSON.stringify(decrypted),
                `hrms:${req.workspaceId}:${req.employeeId}:bank`,
              );
            } else {
              updateData.confidentialInfoEncrypted = this.secretBox.seal(
                JSON.stringify(decrypted),
                `hrms:${req.workspaceId}:${req.employeeId}:conf`,
              );
            }
          }
        } else {
          const changes = (req.requestedChangesJson as Record<string, any>) || {};
          const allowedSafeKeys = new Set([
            'fullName',
            'firstName',
            'lastName',
            'workEmail',
            'personalEmail',
            'phoneNumber',
            'alternatePhone',
            'workLocation',
            'workMode',
            'designation',
          ]);
          for (const [k, v] of Object.entries(changes)) {
            if (allowedSafeKeys.has(k) && v !== undefined) {
              (updateData as any)[k] = typeof v === 'string' ? v.trim() : v;
            }
          }
          if (changes.joiningDate) updateData.joiningDate = new Date(changes.joiningDate);
        }

        if (Object.keys(updateData).length > 0) {
          await tx.employee.update({ where: { id: req.employeeId }, data: updateData });
          await tx.hrmsEmploymentHistory.create({
            data: {
              workspaceId: req.workspaceId,
              employeeId: req.employeeId,
              changeType: 'PROFILE_CORRECTION_APPROVED',
              effectiveDate: new Date(),
              newValues: { section: req.section, requestNumber: req.requestNumber } as Prisma.InputJsonValue,
              reason: reviewNotes || req.reason,
              actorId,
            },
          });
        }
      }

      return tx.hrmsProfileCorrectionRequest.update({
        where: { id: req.id },
        data: {
          status: decision,
          reviewedById: actorId,
          reviewedAt: new Date(),
          reviewNotes,
        },
      });
    });

    if (this.notifications && req.employee.userId) {
      await this.notifications
        .dispatch({
          eventKey: 'hrms.profile_correction.decided',
          workspaceId: req.workspaceId,
          actorId,
          resourceType: 'HrmsProfileCorrectionRequest',
          resourceId: req.id,
          targetUserId: req.employee.userId,
          variables: {
            request_number: req.requestNumber,
            section: req.section,
            decision_status: decision,
          },
        })
        .catch(() => null);
    }

    await this.audit.log({
      workspaceId: req.workspaceId,
      actorId,
      employeeId: req.employeeId,
      category: req.section === 'BANK' ? 'BANK' : req.section === 'CONFIDENTIAL' ? 'CONFIDENTIAL' : 'SELF_SERVICE',
      action: `PROFILE_CORRECTION_${decision}`,
      resourceType: 'HrmsProfileCorrectionRequest',
      resourceId: req.id,
      summary: `${decision} profile correction ${req.requestNumber} (${req.section}) for ${req.employee.employeeCode}`,
    });

    return updated;
  }

  // ============================================================================
  // 3. Employee Tax Declarations & Documents (Strictly Isolated)
  // ============================================================================

  async listTaxDeclarations(actorId: string, workspaceId: string, filters?: { fiscalYear?: string; mineOnly?: string }) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_VIEW, PermissionKey.HRMS_COMPENSATION_VIEW, PermissionKey.HRMS_PAYSLIPS_SELF_VIEW],
      { feature: 'hrms_payslips', allowSelfServiceWhenRestricted: true },
    );
    const canViewAll =
      auth.isOwner ||
      auth.matchedPermission === PermissionKey.HRMS_PAYROLL_VIEW ||
      auth.matchedPermission === PermissionKey.HRMS_COMPENSATION_VIEW;
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const mineOnly = !canViewAll || filters?.mineOnly === 'true';
    const visibleTaxIds = mineOnly ? null : await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);

    const items = await this.prisma.hrmsTaxDeclaration.findMany({
      where: {
        workspaceId,
        ...(filters?.fiscalYear ? { fiscalYear: filters.fiscalYear } : {}),
        ...(mineOnly ? { employeeId: actorEmp?.id || '__none__' } : visibleTaxIds !== null ? { employeeId: { in: visibleTaxIds } } : {}),
      },
      include: { employee: { select: { id: true, employeeCode: true, fullName: true, designation: true } } },
      orderBy: [{ fiscalYear: 'desc' }, { updatedAt: 'desc' }],
    });
    return { canVerify: canViewAll, items };
  }

  async upsertTaxDeclaration(actorId: string, workspaceId: string, dto: UpsertTaxDeclarationDto) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYSLIPS_SELF_VIEW, PermissionKey.HRMS_COMPENSATION_MANAGE],
      { write: true, feature: 'hrms_payslips' },
    );
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const canManageOthers = auth.isOwner || auth.matchedPermission === PermissionKey.HRMS_COMPENSATION_MANAGE;
    const employeeId = dto.employeeId && canManageOthers ? dto.employeeId : actorEmp?.id;
    if (!employeeId) {
      throw new BadRequestException({ code: 'EMPLOYEE_NOT_LINKED', message: 'Employee record required for tax declaration.' });
    }

    const computedTotal =
      dto.totalDeclaredAmount !== undefined
        ? dto.totalDeclaredAmount
        : Object.values(dto.declarationsJson || {}).reduce<number>((sum, val) => {
            const n = Number(val);
            return Number.isFinite(n) && n > 0 ? sum + n : sum;
          }, 0);

    const row = await this.prisma.hrmsTaxDeclaration.upsert({
      where: {
        workspaceId_employeeId_fiscalYear: {
          workspaceId,
          employeeId,
          fiscalYear: dto.fiscalYear.trim(),
        },
      },
      create: {
        workspaceId,
        employeeId,
        fiscalYear: dto.fiscalYear.trim(),
        taxRegime: dto.taxRegime,
        declarationsJson: dto.declarationsJson as Prisma.InputJsonValue,
        totalDeclaredAmount: new Prisma.Decimal(computedTotal),
        status: dto.submitNow === false ? 'DRAFT' : 'SUBMITTED',
      },
      update: {
        taxRegime: dto.taxRegime,
        declarationsJson: dto.declarationsJson as Prisma.InputJsonValue,
        totalDeclaredAmount: new Prisma.Decimal(computedTotal),
        status: dto.submitNow === false ? 'DRAFT' : 'SUBMITTED',
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId,
      category: 'TAX',
      action: 'TAX_DECLARATION_SAVED',
      resourceType: 'HrmsTaxDeclaration',
      resourceId: row.id,
      summary: `Saved ${row.taxRegime} tax declaration for FY ${row.fiscalYear} (${row.status})`,
    });
    return row;
  }

  async verifyTaxDeclaration(actorId: string, workspaceId: string, declarationId: string, dto: VerifyTaxDeclarationDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_PREPARE, PermissionKey.HRMS_PAYROLL_APPROVE, PermissionKey.HRMS_COMPENSATION_MANAGE],
      { write: true, feature: 'hrms_payroll' },
    );
    const row = await this.prisma.hrmsTaxDeclaration.findFirst({ where: { id: declarationId, workspaceId } });
    if (!row) throw new NotFoundException({ code: 'TAX_DECLARATION_NOT_FOUND', message: 'Tax declaration not found.' });

    const updated = await this.prisma.hrmsTaxDeclaration.update({
      where: { id: row.id },
      data: {
        status: dto.status,
        verifiedAmount: dto.verifiedAmount !== undefined ? new Prisma.Decimal(dto.verifiedAmount) : row.totalDeclaredAmount,
        verifiedById: actorId,
        verifiedAt: new Date(),
        reviewerNotes: dto.reviewerNotes?.trim() || null,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: row.employeeId,
      category: 'TAX',
      action: `TAX_DECLARATION_${dto.status}`,
      resourceType: 'HrmsTaxDeclaration',
      resourceId: row.id,
      summary: `Marked FY ${row.fiscalYear} tax declaration as ${dto.status}`,
    });
    return updated;
  }

  // ============================================================================
  // 4. Manager Self-Service Hub & Team Transfer Requests
  // ============================================================================

  async getManagerHubSummary(actorId: string, workspaceId: string) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_LEAVE_APPROVE,
        PermissionKey.HRMS_WORKFORCE_REQUEST_APPROVE,
        PermissionKey.HRMS_EXPENSES_APPROVE,
        PermissionKey.HRMS_DIRECTORY_VIEW,
      ],
      { feature: 'hrms_self_service' },
    );

    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    // The directory tells who works here. It does not make somebody a manager of everyone in it.
    const directoryOnly = auth.matchedPermission === PermissionKey.HRMS_DIRECTORY_VIEW && !auth.isOwner;
    const visibleIds = directoryOnly
      ? actorEmp
        ? (
            await this.prisma.employee.findMany({
              where: {
                workspaceId,
                deletedAt: null,
                OR: [{ primaryManagerEmployeeId: actorEmp.id }, { secondaryManagerEmployeeId: actorEmp.id }],
              },
              select: { id: true },
            })
          ).map((e) => e.id)
        : []
      : await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    const [canSeePerformance, canSeeProbation] = await Promise.all([
      this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_VIEW),
      this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_ONBOARDING_VIEW),
    ]);

    const teamEmployees = await this.prisma.employee.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        archivedAt: null,
        status: { notIn: ['RESIGNED', 'TERMINATED', 'DEACTIVATED'] },
        ...(visibleIds !== null ? { id: { in: visibleIds } } : {}),
      },
      select: {
        id: true,
        employeeCode: true,
        fullName: true,
        designation: true,
        status: true,
        workMode: true,
        joiningDate: true,
        probationEndDate: true,
        primaryManagerEmployeeId: true,
        secondaryManagerEmployeeId: true,
        userId: true,
        department: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
      },
      orderBy: { fullName: 'asc' },
    });

    const teamIds = teamEmployees.map((e) => e.id);
    const directReports = actorEmp
      ? teamEmployees.filter(
          (e) => e.primaryManagerEmployeeId === actorEmp.id || e.secondaryManagerEmployeeId === actorEmp.id,
        )
      : teamEmployees;

    const todayStart = new Date();
    todayStart.setUTCHours(0, 0, 0, 0);
    const todayEnd = new Date(todayStart.getTime() + 86_400_000);
    const in14Days = new Date(todayStart.getTime() + 14 * 86_400_000);
    const in30Days = new Date(todayStart.getTime() + 30 * 86_400_000);

    const currentPeriodKey = new Date().toISOString().slice(0, 7);
    const [
      leavesToday,
      upcomingLeaves,
      wfhToday,
      onDutyToday,
      attendanceToday,
      probationPlans,
      pendingReviews,
      requisitions,
      transferRequests,
      delegations,
      pendingLeaveApprovals,
      pendingWorkforceApprovals,
      monthlyPeriodStatus,
    ] = await Promise.all([
      teamIds.length
        ? this.prisma.leaveRequest.findMany({
            where: { workspaceId, employeeId: { in: teamIds }, status: 'APPROVED', startDate: { lte: todayEnd }, endDate: { gte: todayStart } },
            select: { employeeId: true, leaveType: true, startDate: true, endDate: true },
          })
        : Promise.resolve([]),
      teamIds.length
        ? this.prisma.leaveRequest.findMany({
            where: { workspaceId, employeeId: { in: teamIds }, status: 'APPROVED', startDate: { gte: todayStart, lte: in14Days } },
            include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
            orderBy: { startDate: 'asc' },
            take: 25,
          })
        : Promise.resolve([]),
      teamIds.length
        ? this.prisma.hrmsWorkforceRequest.findMany({
            where: { workspaceId, employeeId: { in: teamIds }, requestType: 'WORK_FROM_HOME', status: 'APPROVED', targetDate: { gte: todayStart, lt: todayEnd } },
            select: { employeeId: true },
          })
        : Promise.resolve([]),
      teamIds.length
        ? this.prisma.hrmsWorkforceRequest.findMany({
            where: { workspaceId, employeeId: { in: teamIds }, requestType: 'ON_DUTY', status: 'APPROVED', targetDate: { gte: todayStart, lt: todayEnd } },
            select: { employeeId: true },
          })
        : Promise.resolve([]),
      teamIds.length
        ? this.prisma.attendanceRecord.findMany({
            where: { workspaceId, employeeId: { in: teamIds }, date: { gte: todayStart, lt: todayEnd } },
            select: { employeeId: true, status: true, checkInAt: true, checkOutAt: true, workMode: true, workMinutes: true, expectedMinutes: true, isOnDuty: true },
          })
        : Promise.resolve([]),
      teamIds.length && canSeeProbation
        ? this.prisma.hrmsOnboardingPlan.findMany({
            where: {
              workspaceId,
              employeeId: { in: teamIds },
              probationStatus: { in: ['IN_PROBATION', 'PENDING_REVIEW', 'EXTENDED'] },
              probationEndDate: { lte: in30Days },
            },
            include: { employee: { select: { id: true, employeeCode: true, fullName: true, designation: true } } },
            orderBy: { probationEndDate: 'asc' },
          })
        : Promise.resolve([]),
      teamIds.length && canSeePerformance
        ? this.prisma.hrmsPerformanceReview.findMany({
            where: { workspaceId, employeeId: { in: teamIds }, status: { in: ['PENDING_SELF', 'PENDING_MANAGER', 'PENDING_CALIBRATION'] } },
            // A to-do list: ratings, assessments and peer feedback stay on the review itself
            select: {
              id: true,
              status: true,
              employeeId: true,
              updatedAt: true,
              cycle: { select: { id: true, name: true, managerReviewDueDate: true } },
              employee: { select: { id: true, employeeCode: true, fullName: true, designation: true } },
            },
            orderBy: { updatedAt: 'desc' },
            take: 25,
          })
        : Promise.resolve([]),
      this.prisma.hrmsJobRequisition.findMany({
        where: {
          workspaceId,
          ...(auth.isOwner ? {} : { OR: [{ requestedById: actorId }, ...(actorEmp ? [{ hiringManagerEmployeeId: actorEmp.id }] : [])] }),
        },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
      this.prisma.hrmsTeamTransferRequest.findMany({
        where: {
          workspaceId,
          ...(teamIds.length && visibleIds !== null ? { OR: [{ requestedById: actorId }, { employeeId: { in: teamIds } }] } : {}),
        },
        include: { employee: { select: { id: true, employeeCode: true, fullName: true, designation: true } } },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      this.prisma.approvalDelegation.findMany({
        where: {
          workspaceId,
          isActive: true,
          revokedAt: null,
          OR: [{ primaryUserId: actorId }, { backupUserId: actorId }],
        },
        include: {
          primaryUser: { select: { id: true, displayName: true, email: true } },
          backupUser: { select: { id: true, displayName: true, email: true } },
        },
        orderBy: { startDate: 'desc' },
      }),
      teamIds.length
        ? this.prisma.leaveRequest.count({ where: { workspaceId, employeeId: { in: teamIds }, status: 'PENDING' } })
        : Promise.resolve(0),
      teamIds.length
        ? this.prisma.hrmsWorkforceRequest.count({ where: { workspaceId, employeeId: { in: teamIds }, status: 'PENDING' } })
        : Promise.resolve(0),
      (this.prisma as any).hrmsAttendancePeriod.findUnique({
        where: { workspaceId_periodKey: { workspaceId, periodKey: currentPeriodKey } },
        select: { id: true, periodKey: true, status: true, version: true, openDiscrepancyCount: true, lockedAt: true },
      }),
    ]);

    const onLeaveSet = new Set(leavesToday.map((l) => l.employeeId));
    const wfhSet = new Set(wfhToday.map((w) => w.employeeId));
    const onDutySet = new Set(onDutyToday.map((w) => w.employeeId));
    const attMap = new Map(attendanceToday.map((a) => [a.employeeId, a]));

    const availability = teamEmployees.map((e) => {
      const att: any = attMap.get(e.id);
      const todayStatus = onLeaveSet.has(e.id)
        ? 'ON_LEAVE'
        : wfhSet.has(e.id) || att?.workMode === 'REMOTE'
          ? 'WFH'
          : onDutySet.has(e.id) || att?.isOnDuty
            ? 'ON_DUTY'
            : att?.checkInAt
              ? 'PRESENT'
              : 'SCHEDULED';
      return {
        ...e,
        todayStatus,
        workMode: att?.workMode || null,
        workMinutes: att?.workMinutes ?? 0,
        expectedMinutes: att?.expectedMinutes ?? 0,
        checkInAt: att?.checkInAt || null,
        isDirectReport: Boolean(actorEmp && (e.primaryManagerEmployeeId === actorEmp.id || e.secondaryManagerEmployeeId === actorEmp.id)),
      };
    });

    return {
      subscription: auth.state,
      summary: {
        teamSize: teamEmployees.length,
        directReportsCount: directReports.length,
        presentToday: availability.filter((a) => a.todayStatus === 'PRESENT').length,
        onLeaveToday: availability.filter((a) => a.todayStatus === 'ON_LEAVE').length,
        wfhToday: availability.filter((a) => a.todayStatus === 'WFH').length,
        onDutyToday: availability.filter((a) => a.todayStatus === 'ON_DUTY').length,
        pendingApprovalsCount: pendingLeaveApprovals + pendingWorkforceApprovals,
        probationDueCount: probationPlans.length,
        pendingReviewsCount: pendingReviews.length,
        activeDelegationsCount: delegations.length,
      },
      monthlyPeriodStatus: monthlyPeriodStatus || null,
      availability,
      upcomingLeaves,
      probationPlans,
      pendingReviews,
      requisitions,
      transferRequests,
      delegations,
    };
  }

  async createTeamTransferRequest(actorId: string, workspaceId: string, dto: CreateTeamTransferRequestDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_ORG_MANAGE, PermissionKey.HRMS_ORG_VIEW, PermissionKey.HRMS_DIRECTORY_VIEW],
      { write: true, feature: 'hrms_org_structure' },
    );
    const emp = await this.prisma.employee.findFirst({ where: { id: dto.employeeId, workspaceId, deletedAt: null } });
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });

    const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    if (visible !== null && !visible.includes(emp.id)) {
      throw new ForbiddenException({ code: 'TRANSFER_SCOPE_FORBIDDEN', message: 'Employee is outside your management scope.' });
    }

    const count = await this.prisma.hrmsTeamTransferRequest.count({ where: { workspaceId } });
    const requestNumber = `TRF-${new Date().getUTCFullYear()}-${String(count + 1).padStart(4, '0')}`;

    const row = await this.prisma.hrmsTeamTransferRequest.create({
      data: {
        workspaceId,
        requestNumber,
        employeeId: emp.id,
        requestedById: actorId,
        targetDepartmentId: dto.targetDepartmentId ?? null,
        targetBranchId: dto.targetBranchId ?? null,
        targetTeamId: dto.targetTeamId ?? null,
        targetDesignationId: dto.targetDesignationId ?? null,
        targetManagerEmployeeId: dto.targetManagerEmployeeId ?? null,
        effectiveDate: new Date(dto.effectiveDate),
        reason: dto.reason.trim(),
        status: 'PENDING_APPROVAL',
      },
      include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
    });

    if (this.approvalEngine) {
      try {
        const req = await this.approvalEngine.submit(actorId, {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `transfer:${row.id}`,
          module: 'HRMS',
          entityType: 'HRMS_TRANSFER_REQUEST',
          entityId: row.id,
          departmentId: dto.targetDepartmentId || emp.departmentId || null,
          title: `Team Transfer ${row.requestNumber}: ${emp.fullName} (${emp.employeeCode})`,
          remarks: dto.reason.trim(),
          idempotencyKey: `hrms_trf:${row.id}`,
          pendingChange: { type: 'HRMS_WORKFORCE', entityType: 'HRMS_TRANSFER_REQUEST', entityId: row.id },
          skipReadiness: true,
        });
        if (req?.id) {
          await this.prisma.hrmsTeamTransferRequest.update({ where: { id: row.id }, data: { approvalRequestId: req.id } });
        }
      } catch {
        // Direct HR approval remains available
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: emp.id,
      category: 'TRANSFER',
      action: 'TEAM_TRANSFER_REQUESTED',
      resourceType: 'HrmsTeamTransferRequest',
      resourceId: row.id,
      summary: `Requested team transfer ${row.requestNumber} for ${emp.fullName}`,
    });
    return row;
  }

  async listTeamTransferRequests(actorId: string, workspaceId: string) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_ORG_MANAGE, PermissionKey.HRMS_ORG_VIEW, PermissionKey.HRMS_DIRECTORY_VIEW],
      { feature: 'hrms_org_structure' },
    );
    const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    return this.prisma.hrmsTeamTransferRequest.findMany({
      where: {
        workspaceId,
        ...(visible !== null ? { OR: [{ requestedById: actorId }, { employeeId: { in: visible } }] } : {}),
      },
      include: { employee: { select: { id: true, employeeCode: true, fullName: true, designation: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async decideTeamTransferRequest(actorId: string, workspaceId: string, id: string, dto: DecideTeamTransferDto) {
    const auth = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ORG_MANAGE, {
      write: true,
      feature: 'hrms_org_structure',
    });
    const trf = await this.prisma.hrmsTeamTransferRequest.findFirst({
      where: { id, workspaceId },
      include: { employee: { select: { id: true, userId: true } } },
    });
    if (!trf) throw new NotFoundException({ code: 'TRANSFER_REQUEST_NOT_FOUND', message: 'Team transfer request not found in this workspace.' });
    if ((trf.requestedById === actorId || trf.employee?.userId === actorId) && !auth.isOwner) {
      throw new ForbiddenException({
        code: 'SELF_APPROVAL_DISALLOWED',
        message: 'You cannot approve or reject a transfer request you submitted or belong to.',
      });
    }
    const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    if (visible !== null && !visible.includes(trf.employeeId)) {
      throw new ForbiddenException({ code: 'OUT_OF_SCOPE', message: 'Transfer request is outside your authorized scope.' });
    }
    return this.reconcileTransferApproval(trf.id, dto.decision, actorId, dto.decisionNotes || null, workspaceId);
  }

  async reconcileTransferApproval(
    requestId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    actorId: string | null,
    notes?: string | null,
    expectedWorkspaceId?: string,
  ) {
    const trf = await this.prisma.hrmsTeamTransferRequest.findFirst({
      where: expectedWorkspaceId ? { id: requestId, workspaceId: expectedWorkspaceId } : { id: requestId },
      include: { employee: true },
    });
    if (!trf || trf.status !== 'PENDING_APPROVAL') return null;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (outcome === 'APPROVED') {
        const desig = trf.targetDesignationId
          ? await tx.hrmsDesignation.findFirst({ where: { id: trf.targetDesignationId, workspaceId: trf.workspaceId } })
          : null;
        const mgr = trf.targetManagerEmployeeId
          ? await tx.employee.findFirst({ where: { id: trf.targetManagerEmployeeId, workspaceId: trf.workspaceId }, select: { userId: true } })
          : null;

        await tx.employee.update({
          where: { id: trf.employeeId },
          data: {
            ...(trf.targetDepartmentId ? { departmentId: trf.targetDepartmentId } : {}),
            ...(trf.targetBranchId ? { branchId: trf.targetBranchId } : {}),
            ...(trf.targetTeamId ? { teamId: trf.targetTeamId } : {}),
            ...(trf.targetDesignationId ? { designationId: trf.targetDesignationId, designation: desig?.name || undefined } : {}),
            ...(trf.targetManagerEmployeeId
              ? { primaryManagerEmployeeId: trf.targetManagerEmployeeId, reportingManagerId: mgr?.userId || null }
              : {}),
          },
        });
        await tx.hrmsEmploymentHistory.create({
          data: {
            workspaceId: trf.workspaceId,
            employeeId: trf.employeeId,
            changeType: 'TRANSFER',
            effectiveDate: trf.effectiveDate,
            newValues: {
              departmentId: trf.targetDepartmentId,
              branchId: trf.targetBranchId,
              teamId: trf.targetTeamId,
              designationId: trf.targetDesignationId,
              primaryManagerEmployeeId: trf.targetManagerEmployeeId,
            } as Prisma.InputJsonValue,
            reason: notes || trf.reason,
            actorId: actorId || undefined,
          },
        });
      }

      return tx.hrmsTeamTransferRequest.update({
        where: { id: trf.id },
        data: {
          status: outcome,
          decidedById: actorId || undefined,
          decidedAt: new Date(),
          decisionNotes: notes || null,
        },
      });
    });

    await this.audit.log({
      workspaceId: trf.workspaceId,
      actorId,
      employeeId: trf.employeeId,
      category: 'TRANSFER',
      action: `TEAM_TRANSFER_${outcome}`,
      resourceType: 'HrmsTeamTransferRequest',
      resourceId: trf.id,
      summary: `Team transfer ${trf.requestNumber} for ${trf.employee.employeeCode} marked ${outcome}`,
    });
    return updated;
  }

  // ============================================================================
  // 5. Custom HR Forms & Department/Employee Policy Exceptions
  // ============================================================================

  async listCustomForms(actorId: string, workspaceId: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_VIEW, {
      allowSelfServiceWhenRestricted: true,
    });
    return this.prisma.hrmsCustomForm.findMany({
      where: { workspaceId },
      include: { _count: { select: { submissions: true } } },
      orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  async upsertCustomForm(actorId: string, workspaceId: string, dto: UpsertCustomFormDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_SETTINGS_MANAGE, { write: true });
    const code = dto.code.trim().toUpperCase();
    const data = {
      title: dto.title.trim(),
      description: dto.description?.trim() || null,
      formType: (dto.formType || 'GENERAL').toUpperCase(),
      fieldsJson: dto.fieldsJson as Prisma.InputJsonValue,
      targetDepartmentIds: (dto.targetDepartmentIds || []) as Prisma.InputJsonValue,
      isMandatory: dto.isMandatory ?? false,
      isActive: dto.isActive ?? true,
    };
    if (dto.id) {
      const existing = await this.prisma.hrmsCustomForm.findFirst({ where: { id: dto.id, workspaceId } });
      if (!existing) throw new NotFoundException({ code: 'CUSTOM_FORM_NOT_FOUND', message: 'Custom form not found in this workspace.' });
    }
    const row = dto.id
      ? await this.prisma.hrmsCustomForm.update({ where: { id: dto.id }, data })
      : await this.prisma.hrmsCustomForm.upsert({
          where: { workspaceId_code: { workspaceId, code } },
          create: { workspaceId, code, createdById: actorId, ...data },
          update: data,
        });
    await this.audit.log({
      workspaceId,
      actorId,
      category: 'SETTINGS',
      action: 'CUSTOM_FORM_SAVED',
      resourceType: 'HrmsCustomForm',
      resourceId: row.id,
      summary: `Saved custom HR form ${row.code} (${row.title})`,
    });
    return row;
  }

  async submitCustomForm(actorId: string, workspaceId: string, formId: string, dto: SubmitCustomFormDto) {
    const { isOwner } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_VIEW, {
      write: true,
      feature: 'hrms_self_service',
    });
    const form = await this.prisma.hrmsCustomForm.findFirst({ where: { id: formId, workspaceId, isActive: true } });
    if (!form) throw new NotFoundException({ code: 'CUSTOM_FORM_NOT_FOUND', message: 'Active HR form not found.' });
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    let employeeId = actorEmp?.id;
    if (dto.employeeId && dto.employeeId !== actorEmp?.id) {
      if (!isOwner && !(await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_EMPLOYEES_EDIT))) {
        throw new ForbiddenException({
          code: 'CUSTOM_FORM_ON_BEHALF_FORBIDDEN',
          message: 'You can only submit HR forms for your own employee profile.',
        });
      }
      const targetEmp = await this.prisma.employee.findFirst({
        where: { id: dto.employeeId, workspaceId, deletedAt: null },
        select: { id: true },
      });
      if (!targetEmp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Target employee not found in this workspace.' });
      employeeId = targetEmp.id;
    }
    if (!employeeId) throw new BadRequestException({ code: 'EMPLOYEE_NOT_LINKED', message: 'Linked employee record required.' });

    const sub = await this.prisma.hrmsCustomFormSubmission.create({
      data: {
        workspaceId,
        formId: form.id,
        employeeId,
        responsesJson: dto.responsesJson as Prisma.InputJsonValue,
        submittedById: actorId,
      },
    });
    await this.audit.log({
      workspaceId,
      actorId,
      employeeId,
      category: 'SELF_SERVICE',
      action: 'CUSTOM_FORM_SUBMITTED',
      resourceType: 'HrmsCustomFormSubmission',
      resourceId: sub.id,
      summary: `Submitted response for HR form ${form.code}`,
    });
    return sub;
  }

  async listPolicyExceptions(actorId: string, workspaceId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SETTINGS_MANAGE, PermissionKey.HRMS_POLICIES_MANAGE, PermissionKey.HRMS_POLICIES_VIEW],
    );
    return this.prisma.hrmsPolicyException.findMany({
      where: { workspaceId },
      include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
      orderBy: [{ status: 'asc' }, { effectiveFrom: 'desc' }],
    });
  }

  async upsertPolicyException(actorId: string, workspaceId: string, dto: UpsertPolicyExceptionDto) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SETTINGS_MANAGE, PermissionKey.HRMS_POLICIES_MANAGE],
      { write: true },
    );
    if (dto.scopeType === 'DEPARTMENT' && !dto.departmentId) {
      throw new BadRequestException({ code: 'DEPARTMENT_REQUIRED', message: 'departmentId is required for department-level exceptions.' });
    }
    if (dto.scopeType === 'EMPLOYEE' && !dto.employeeId) {
      throw new BadRequestException({ code: 'EMPLOYEE_REQUIRED', message: 'employeeId is required for employee-level exceptions.' });
    }
    const code = dto.code.trim().toUpperCase();
    const data = {
      title: dto.title.trim(),
      policyArea: dto.policyArea.toUpperCase(),
      scopeType: dto.scopeType,
      departmentId: dto.scopeType === 'DEPARTMENT' ? dto.departmentId || null : null,
      employeeId: dto.scopeType === 'EMPLOYEE' ? dto.employeeId || null : null,
      overrideRulesJson: dto.overrideRulesJson as Prisma.InputJsonValue,
      reason: dto.reason.trim(),
      effectiveFrom: new Date(dto.effectiveFrom),
      effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
      status: (dto.status || 'ACTIVE').toUpperCase(),
      approvedById: actorId,
    };
    if (dto.id) {
      const existing = await this.prisma.hrmsPolicyException.findFirst({ where: { id: dto.id, workspaceId } });
      if (!existing) throw new NotFoundException({ code: 'POLICY_EXCEPTION_NOT_FOUND', message: 'Policy exception not found in this workspace.' });
    }
    const row = dto.id
      ? await this.prisma.hrmsPolicyException.update({ where: { id: dto.id }, data })
      : await this.prisma.hrmsPolicyException.upsert({
          where: { workspaceId_code: { workspaceId, code } },
          create: { workspaceId, code, ...data },
          update: data,
        });
    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: row.employeeId,
      category: 'POLICY',
      action: 'POLICY_EXCEPTION_SAVED',
      resourceType: 'HrmsPolicyException',
      resourceId: row.id,
      summary: `Saved ${row.scopeType} policy exception ${row.code} (${row.policyArea})`,
    });
    return row;
  }
}
