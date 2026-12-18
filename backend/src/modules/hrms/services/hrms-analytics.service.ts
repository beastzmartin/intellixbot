import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  ReportColumnHeader,
  ReportExportMetadata,
  generateSanitizedCsv,
  generateSanitizedExcel,
  generateStructuredPdf,
  generateStructuredPdfUnicode,
} from '../../reports/services/report-export.helper';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { HrmsReportDataset, RunHrmsCustomReportDto } from '../dto/hrms-part05.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';

export interface AnalyticsFilterInput {
  from?: string;
  to?: string;
  departmentId?: string;
  branchId?: string;
  employmentType?: string;
}

@Injectable()
export class HrmsAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
  ) {}

  private resolveDateRange(from?: string, to?: string) {
    const toDate = to ? new Date(to) : new Date();
    const fromDate = from ? new Date(from) : new Date(toDate.getTime() - 180 * 86_400_000);
    return { fromDate, toDate };
  }

  async getAnalyticsDashboard(actorId: string, workspaceId: string, filters: AnalyticsFilterInput = {}) {
    const auth = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ANALYTICS_VIEW, {
      feature: 'hrms_analytics',
    });

    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    const { fromDate, toDate } = this.resolveDateRange(filters.from, filters.to);
    const canSeePayroll =
      auth.isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_PAYROLL_VIEW));
    const canSeeExpenses =
      canSeePayroll || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_EXPENSES_APPROVE));

    const empWhere: any = {
      workspaceId,
      deletedAt: null,
      ...(visibleIds !== null ? { id: { in: visibleIds } } : {}),
      ...(filters.departmentId && filters.departmentId !== 'ALL' ? { departmentId: filters.departmentId } : {}),
      ...(filters.branchId && filters.branchId !== 'ALL' ? { branchId: filters.branchId } : {}),
      ...(filters.employmentType && filters.employmentType !== 'ALL' ? { employmentType: filters.employmentType } : {}),
    };

    const employees = await this.prisma.employee.findMany({
      where: empWhere,
      select: {
        id: true,
        status: true,
        employmentType: true,
        joiningDate: true,
        exitDate: true,
        archivedAt: true,
        departmentId: true,
        branchId: true,
        department: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true, city: true } },
      },
    });
    const scopedEmployeeIds = employees.map((e) => e.id);

    const [
      leaves,
      attendance,
      payrollRuns,
      salaryRevisionsCount,
      expenses,
      applications,
      onboardingPlans,
      reviews,
      enrollments,
      certifications,
    ] = await Promise.all([
      scopedEmployeeIds.length
        ? this.prisma.leaveRequest.findMany({
            where: { workspaceId, employeeId: { in: scopedEmployeeIds }, startDate: { gte: fromDate, lte: toDate } },
            select: { status: true, leaveType: true, totalDays: true, workingDaysCount: true },
          })
        : Promise.resolve([]),
      scopedEmployeeIds.length
        ? this.prisma.attendanceRecord.findMany({
            where: { workspaceId, employeeId: { in: scopedEmployeeIds }, date: { gte: fromDate, lte: toDate } },
            select: { status: true, lateMinutes: true, overtimeMinutes: true, workMinutes: true },
          })
        : Promise.resolve([]),
      canSeePayroll
        ? this.prisma.hrmsPayrollRun.findMany({
            where: {
              workspaceId,
              status: { in: ['APPROVED', 'LOCKED', 'FINALIZED'] },
              reversedByRunId: null,
              runType: { not: 'REVERSAL' },
              createdAt: { gte: fromDate, lte: toDate },
            },
            select: { periodKey: true, totalGross: true, totalDeductions: true, totalNetPay: true, totalCtcCost: true, employeeCount: true },
            orderBy: [{ periodKey: 'asc' }, { createdAt: 'asc' }],
          })
        : Promise.resolve([]),
      canSeePayroll
        ? this.prisma.hrmsSalaryRevision.count({
            where: { workspaceId, effectiveFrom: { gte: fromDate, lte: toDate } },
          })
        : Promise.resolve(0),
      canSeeExpenses && scopedEmployeeIds.length
        ? this.prisma.hrmsExpenseClaim.findMany({
            where: { workspaceId, employeeId: { in: scopedEmployeeIds }, expenseDate: { gte: fromDate, lte: toDate } },
            include: { category: { select: { name: true } } },
          })
        : Promise.resolve([]),
      this.prisma.hrmsCandidateApplication.findMany({
        where: { workspaceId, appliedAt: { gte: fromDate, lte: toDate } },
        select: { currentStage: true, status: true, appliedAt: true, updatedAt: true },
      }),
      scopedEmployeeIds.length
        ? this.prisma.hrmsOnboardingPlan.findMany({
            where: { workspaceId, employeeId: { in: scopedEmployeeIds } },
            select: { status: true, progressPct: true },
          })
        : Promise.resolve([]),
      scopedEmployeeIds.length
        ? this.prisma.hrmsPerformanceReview.findMany({
            where: { workspaceId, employeeId: { in: scopedEmployeeIds } },
            select: { status: true, finalRating: true },
          })
        : Promise.resolve([]),
      scopedEmployeeIds.length
        ? this.prisma.hrmsTrainingEnrollment.findMany({
            where: { workspaceId, employeeId: { in: scopedEmployeeIds } },
            select: { status: true, isMandatory: true, progressPct: true },
          })
        : Promise.resolve([]),
      scopedEmployeeIds.length
        ? this.prisma.hrmsEmployeeCertification.findMany({
            where: { workspaceId, employeeId: { in: scopedEmployeeIds } },
            select: { expiryDate: true, status: true },
          })
        : Promise.resolve([]),
    ]);

    const activeHeadcount = employees.filter((e) => !e.archivedAt && !['RESIGNED', 'TERMINATED', 'DEACTIVATED'].includes(e.status)).length;
    const periodHires = employees.filter((e) => e.joiningDate && e.joiningDate >= fromDate && e.joiningDate <= toDate).length;
    const periodExits = employees.filter((e) => e.exitDate && e.exitDate >= fromDate && e.exitDate <= toDate).length;
    const avgBase = Math.max(1, (activeHeadcount + (activeHeadcount - periodHires + periodExits)) / 2);
    const turnoverRatePct = Number(((periodExits / avgBase) * 100).toFixed(1));
    const retentionRatePct = Number(Math.max(0, 100 - turnoverRatePct).toFixed(1));

    const nowMs = Date.now();
    const tenureMonthsList = employees
      .filter((e) => e.joiningDate && !['RESIGNED', 'TERMINATED', 'DEACTIVATED'].includes(e.status))
      .map((e) => Math.max(0, (nowMs - e.joiningDate!.getTime()) / (30.4375 * 86_400_000)));
    const avgTenureMonths = tenureMonthsList.length
      ? Number((tenureMonthsList.reduce((a, b) => a + b, 0) / tenureMonthsList.length).toFixed(1))
      : 0;

    // Monthly headcount growth trend (last 6 months)
    const monthlyTrend: Array<{ month: string; hires: number; exits: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(toDate.getUTCFullYear(), toDate.getUTCMonth() - i, 1));
      const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      monthlyTrend.push({
        month: key,
        hires: employees.filter((e) => e.joiningDate && e.joiningDate >= d && e.joiningDate < next).length,
        exits: employees.filter((e) => e.exitDate && e.exitDate >= d && e.exitDate < next).length,
      });
    }

    const deptMap = new Map<string, { name: string; count: number }>();
    const branchMap = new Map<string, { name: string; count: number }>();
    for (const e of employees) {
      if (e.archivedAt || ['RESIGNED', 'TERMINATED', 'DEACTIVATED'].includes(e.status)) continue;
      const dk = e.department?.name || 'Unassigned';
      deptMap.set(dk, { name: dk, count: (deptMap.get(dk)?.count || 0) + 1 });
      const bk = e.branch?.name || 'Unassigned';
      branchMap.set(bk, { name: bk, count: (branchMap.get(bk)?.count || 0) + 1 });
    }

    // Leave & Attendance
    const leaveByType = new Map<string, { leaveType: string; requests: number; totalDays: number }>();
    let approvedLeaveDays = 0;
    for (const l of leaves) {
      const days = Number(l.workingDaysCount ?? l.totalDays ?? 0);
      if (l.status === 'APPROVED') approvedLeaveDays += days;
      const cur = leaveByType.get(l.leaveType) || { leaveType: l.leaveType, requests: 0, totalDays: 0 };
      cur.requests += 1;
      cur.totalDays = Number((cur.totalDays + days).toFixed(1));
      leaveByType.set(l.leaveType, cur);
    }
    const absentRecords = attendance.filter((a) => a.status === 'ABSENT').length;
    const lateRecords = attendance.filter((a) => (a.lateMinutes || 0) > 0).length;
    const totalOvertimeHours = Number(
      (attendance.reduce((sum, a) => sum + Number(a.overtimeMinutes || 0), 0) / 60).toFixed(1),
    );
    const absenteeismRatePct = attendance.length > 0 ? Number(((absentRecords / attendance.length) * 100).toFixed(1)) : 0;

    // Payroll & Expenses (strict confidentiality suppression if cohort < 3 for non-owners)
    const suppressPayrollDetails = !canSeePayroll || (!auth.isOwner && activeHeadcount < 3);
    const payrollSummary = suppressPayrollDetails
      ? {
          restricted: true,
          reason: !canSeePayroll
            ? 'Payroll cost analytics require payroll view permission.'
            : 'Cohort salary aggregates are suppressed for fewer than 3 employees to protect individual confidentiality.',
          runs: [],
          totalCtcCost: null,
          totalNetPay: null,
          revisionsCount: 0,
        }
      : {
          restricted: false,
          reason: null,
          runs: payrollRuns.map((r) => ({
            periodKey: r.periodKey,
            totalEmployees: r.employeeCount,
            totalGross: Number(r.totalGross),
            totalNetPay: Number(r.totalNetPay),
            totalCtcCost: Number(r.totalCtcCost),
          })),
          totalCtcCost: Number(payrollRuns.reduce((s, r) => s + Number(r.totalCtcCost), 0).toFixed(2)),
          totalNetPay: Number(payrollRuns.reduce((s, r) => s + Number(r.totalNetPay), 0).toFixed(2)),
          revisionsCount: salaryRevisionsCount,
        };

    const expenseByCat = new Map<string, { category: string; count: number; totalAmount: number }>();
    for (const ex of expenses) {
      const k = ex.category?.name || 'General';
      const cur = expenseByCat.get(k) || { category: k, count: 0, totalAmount: 0 };
      cur.count += 1;
      cur.totalAmount = Number((cur.totalAmount + Number(ex.approvedAmount ?? ex.amount ?? 0)).toFixed(2));
      expenseByCat.set(k, cur);
    }

    // Recruitment & Onboarding
    const stageCounts = new Map<string, number>();
    const hiredDurations: number[] = [];
    for (const a of applications) {
      stageCounts.set(a.currentStage, (stageCounts.get(a.currentStage) || 0) + 1);
      if (a.status === 'HIRED') {
        hiredDurations.push(Math.max(1, (a.updatedAt.getTime() - a.appliedAt.getTime()) / 86_400_000));
      }
    }
    const avgTimeToHireDays = hiredDurations.length
      ? Number((hiredDurations.reduce((a, b) => a + b, 0) / hiredDurations.length).toFixed(1))
      : 0;
    const avgOnboardingCompletionPct = onboardingPlans.length
      ? Math.round(onboardingPlans.reduce((s, p) => s + Number(p.progressPct || 0), 0) / onboardingPlans.length)
      : 0;

    // Performance & Learning
    const completedReviews = reviews.filter((r) => ['PUBLISHED', 'ACKNOWLEDGED'].includes(r.status)).length;
    const reviewCompletionPct = reviews.length ? Math.round((completedReviews / reviews.length) * 100) : 0;
    const mandatoryEnrollments = enrollments.filter((e) => e.isMandatory);
    const mandatoryCompleted = mandatoryEnrollments.filter((e) => e.status === 'COMPLETED').length;
    const trainingCompletionPct = enrollments.length
      ? Math.round((enrollments.filter((e) => e.status === 'COMPLETED').length / enrollments.length) * 100)
      : 0;
    const in30Days = new Date(nowMs + 30 * 86_400_000);
    const expiringCertifications = certifications.filter(
      (c) => c.expiryDate && c.expiryDate <= in30Days && c.status !== 'EXPIRED',
    ).length;

    return {
      scope: auth.scope,
      period: { from: fromDate.toISOString(), to: toDate.toISOString() },
      attendanceModuleSubscribed: auth.state.features.attendanceModuleSubscribed,
      tasksModuleSubscribed: auth.state.features.tasksModuleSubscribed,
      workforce: {
        activeHeadcount,
        periodHires,
        periodExits,
        netGrowth: periodHires - periodExits,
        turnoverRatePct,
        retentionRatePct,
        avgTenureMonths,
        monthlyTrend,
        departmentDistribution: [...deptMap.values()].sort((a, b) => b.count - a.count),
        locationDistribution: [...branchMap.values()].sort((a, b) => b.count - a.count),
      },
      leaveAndAttendance: {
        totalLeaveRequests: leaves.length,
        approvedLeaveDays: Number(approvedLeaveDays.toFixed(1)),
        leaveByType: [...leaveByType.values()].sort((a, b) => b.totalDays - a.totalDays),
        attendanceRecordsCount: attendance.length,
        absenteeismRatePct,
        lateArrivalsCount: lateRecords,
        totalOvertimeHours,
      },
      payroll: payrollSummary,
      expenses: {
        restricted: !canSeeExpenses,
        totalClaims: expenses.length,
        totalAmount: Number(expenses.reduce((s, e) => s + Number(e.approvedAmount ?? e.amount ?? 0), 0).toFixed(2)),
        byCategory: [...expenseByCat.values()].sort((a, b) => b.totalAmount - a.totalAmount),
      },
      recruitmentAndOnboarding: {
        totalApplications: applications.length,
        hiredCount: hiredDurations.length,
        avgTimeToHireDays,
        funnel: [...stageCounts.entries()].map(([stage, count]) => ({ stage, count })),
        onboardingPlansCount: onboardingPlans.length,
        avgOnboardingCompletionPct,
      },
      performanceAndLearning: {
        totalReviews: reviews.length,
        completedReviews,
        reviewCompletionPct,
        totalEnrollments: enrollments.length,
        trainingCompletionPct,
        mandatoryEnrollmentsCount: mandatoryEnrollments.length,
        mandatoryCompletedCount: mandatoryCompleted,
        expiringCertifications,
      },
    };
  }

  async runCustomReport(actorId: string, workspaceId: string, dto: RunHrmsCustomReportDto) {
    const auth = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ANALYTICS_VIEW, {
      feature: 'hrms_analytics',
    });

    if (dto.dataset === 'PAYROLL_COST_SUMMARY') {
      const canPayroll = auth.isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_PAYROLL_VIEW));
      if (!canPayroll) {
        throw new ForbiddenException({
          code: 'PAYROLL_REPORT_FORBIDDEN',
          message: 'Payroll cost summary reports require explicit payroll view permission.',
        });
      }
    }
    if (dto.dataset === 'EXPENSE_ANALYSIS' && !auth.isOwner) {
      const [payroll, expenses] = await Promise.all([
        this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_PAYROLL_VIEW),
        this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_EXPENSES_APPROVE),
      ]);
      if (!payroll && !expenses) {
        throw new ForbiddenException({
          code: 'EXPENSE_REPORT_FORBIDDEN',
          message: 'Expense reports require expense approval or payroll access.',
        });
      }
    }

    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    const { fromDate, toDate } = this.resolveDateRange(dto.from, dto.to);
    const limit = Math.min(500, Math.max(1, dto.limit || 200));

    const empWhere: any = {
      workspaceId,
      deletedAt: null,
      ...(visibleIds !== null ? { id: { in: visibleIds } } : {}),
      ...(dto.departmentId && dto.departmentId !== 'ALL' ? { departmentId: dto.departmentId } : {}),
      ...(dto.branchId && dto.branchId !== 'ALL' ? { branchId: dto.branchId } : {}),
      ...(dto.employmentType && dto.employmentType !== 'ALL' ? { employmentType: dto.employmentType } : {}),
      ...(dto.status && dto.status !== 'ALL' ? { status: dto.status } : {}),
    };

    const { title, headers, rows } = await this.buildDataset(dto.dataset, workspaceId, empWhere, fromDate, toDate, limit);
    const selectedHeaders = dto.columns?.length
      ? headers.filter((h) => dto.columns!.includes(h.key))
      : headers;

    return {
      dataset: dto.dataset,
      title,
      scope: auth.scope,
      period: { from: fromDate.toISOString().slice(0, 10), to: toDate.toISOString().slice(0, 10) },
      headers: selectedHeaders.length ? selectedHeaders : headers,
      rows,
      totalRows: rows.length,
    };
  }

  async exportCustomReport(
    actorId: string,
    workspaceId: string,
    dto: RunHrmsCustomReportDto,
    format: 'csv' | 'xlsx' | 'pdf',
  ): Promise<{ filename: string; mimeType: string; buffer: Buffer }> {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ANALYTICS_EXPORT, {
      feature: 'hrms_analytics',
    });

    const report = await this.runCustomReport(actorId, workspaceId, dto);
    const [ws, actor] = await Promise.all([
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } }),
      this.prisma.user.findUnique({ where: { id: actorId }, select: { displayName: true } }),
    ]);

    const metadata: ReportExportMetadata = {
      reportName: report.title,
      reportType: dto.dataset,
      siteName: 'Intellix.Bot HRMS',
      workspaceName: ws?.name || 'Workspace',
      dateRangeLabel: `${report.period.from} to ${report.period.to}`,
      appliedFiltersSummary: [
        dto.departmentId ? `Department: ${dto.departmentId}` : null,
        dto.branchId ? `Branch: ${dto.branchId}` : null,
        dto.employmentType ? `Type: ${dto.employmentType}` : null,
        `Scope: ${report.scope}`,
      ]
        .filter(Boolean)
        .join(' | '),
      generatedAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
      generatedBy: actor?.displayName || 'Authorized User',
      totalRows: report.totalRows,
    };

    let buffer: Buffer;
    let mimeType: string;
    let ext: string;

    if (format === 'xlsx') {
      buffer = await generateSanitizedExcel(report.title, report.headers, report.rows, metadata);
      mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      ext = 'xlsx';
    } else if (format === 'pdf') {
      try {
        buffer = await generateStructuredPdfUnicode(report.headers, report.rows, metadata);
      } catch {
        buffer = generateStructuredPdf(report.headers, report.rows, metadata);
      }
      mimeType = 'application/pdf';
      ext = 'pdf';
    } else {
      buffer = generateSanitizedCsv(report.headers, report.rows, metadata);
      mimeType = 'text/csv; charset=utf-8';
      ext = 'csv';
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'ANALYTICS',
      action: 'HR_REPORT_EXPORTED',
      resourceType: 'HrmsAnalyticsReport',
      resourceId: dto.dataset,
      summary: `Exported ${report.title} (${format.toUpperCase()}, ${report.totalRows} rows)`,
      metadata: { dataset: dto.dataset, format, totalRows: report.totalRows, scope: report.scope },
    });

    const slug = dto.dataset.toLowerCase().replace(/_/g, '-');
    return {
      filename: `hrms-${slug}-${new Date().toISOString().slice(0, 10)}.${ext}`,
      mimeType,
      buffer,
    };
  }

  private async buildDataset(
    dataset: HrmsReportDataset,
    workspaceId: string,
    empWhere: any,
    fromDate: Date,
    toDate: Date,
    limit: number,
  ): Promise<{ title: string; headers: ReportColumnHeader[]; rows: Record<string, any>[] }> {
    const emps = await this.prisma.employee.findMany({
      where: empWhere,
      include: {
        department: { select: { name: true } },
        branch: { select: { name: true } },
        designationRef: { select: { name: true } },
      },
      orderBy: { fullName: 'asc' },
      take: limit,
    });
    const empIds = emps.map((e) => e.id);

    switch (dataset) {
      case 'WORKFORCE_ROSTER':
        return {
          title: 'Workforce Roster Report',
          headers: [
            { key: 'employeeCode', label: 'Employee ID' },
            { key: 'fullName', label: 'Full Name' },
            { key: 'department', label: 'Department' },
            { key: 'branch', label: 'Branch' },
            { key: 'designation', label: 'Designation' },
            { key: 'employmentType', label: 'Type' },
            { key: 'status', label: 'Status' },
            { key: 'joiningDate', label: 'Joining Date' },
          ],
          rows: emps.map((e) => ({
            employeeCode: e.employeeCode,
            fullName: e.fullName,
            department: e.department?.name || 'Unassigned',
            branch: e.branch?.name || 'Unassigned',
            designation: e.designationRef?.name || e.designation || '—',
            employmentType: e.employmentType,
            status: e.status,
            joiningDate: e.joiningDate ? e.joiningDate.toISOString().slice(0, 10) : '—',
          })),
        };

      case 'TURNOVER_RETENTION': {
        const grouped = new Map<string, { department: string; active: number; hires: number; exits: number }>();
        for (const e of emps) {
          const d = e.department?.name || 'Unassigned';
          const cur = grouped.get(d) || { department: d, active: 0, hires: 0, exits: 0 };
          if (!['RESIGNED', 'TERMINATED', 'DEACTIVATED'].includes(e.status)) cur.active++;
          if (e.joiningDate && e.joiningDate >= fromDate && e.joiningDate <= toDate) cur.hires++;
          if (e.exitDate && e.exitDate >= fromDate && e.exitDate <= toDate) cur.exits++;
          grouped.set(d, cur);
        }
        return {
          title: 'Turnover & Retention by Department',
          headers: [
            { key: 'department', label: 'Department' },
            { key: 'active', label: 'Active Headcount', type: 'number' },
            { key: 'hires', label: 'Period Hires', type: 'number' },
            { key: 'exits', label: 'Period Exits', type: 'number' },
            { key: 'turnoverPct', label: 'Turnover %', type: 'number' },
          ],
          rows: [...grouped.values()].map((g) => ({
            ...g,
            turnoverPct: Number(((g.exits / Math.max(1, g.active)) * 100).toFixed(1)),
          })),
        };
      }

      case 'LEAVE_UTILIZATION': {
        const leaves = empIds.length
          ? await this.prisma.leaveRequest.findMany({
              where: { workspaceId, employeeId: { in: empIds }, startDate: { gte: fromDate, lte: toDate } },
              include: { employee: { select: { employeeCode: true, fullName: true } } },
              orderBy: { startDate: 'desc' },
              take: limit,
            })
          : [];
        return {
          title: 'Leave Utilization Report',
          headers: [
            { key: 'employeeCode', label: 'Employee ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'leaveType', label: 'Leave Type' },
            { key: 'startDate', label: 'From' },
            { key: 'endDate', label: 'To' },
            { key: 'days', label: 'Working Days', type: 'number' },
            { key: 'status', label: 'Status' },
          ],
          rows: leaves.map((l) => ({
            employeeCode: l.employee.employeeCode,
            employeeName: l.employee.fullName,
            leaveType: l.leaveType,
            startDate: l.startDate.toISOString().slice(0, 10),
            endDate: l.endDate.toISOString().slice(0, 10),
            days: Number(l.workingDaysCount ?? l.totalDays ?? 0),
            status: l.status,
          })),
        };
      }

      case 'ATTENDANCE_OVERTIME': {
        const records = empIds.length
          ? await this.prisma.attendanceRecord.findMany({
              where: { workspaceId, employeeId: { in: empIds }, date: { gte: fromDate, lte: toDate } },
              include: { employee: { select: { employeeCode: true, fullName: true } } },
              orderBy: { date: 'desc' },
              take: limit,
            })
          : [];
        return {
          title: 'Attendance & Overtime Summary',
          headers: [
            { key: 'date', label: 'Date' },
            { key: 'employeeCode', label: 'Employee ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'status', label: 'Status' },
            { key: 'lateMinutes', label: 'Late (mins)', type: 'number' },
            { key: 'overtimeMinutes', label: 'Overtime (mins)', type: 'number' },
            { key: 'source', label: 'Source' },
          ],
          rows: records.map((r) => ({
            date: r.date.toISOString().slice(0, 10),
            employeeCode: r.employee.employeeCode,
            employeeName: r.employee.fullName,
            status: r.status,
            lateMinutes: r.lateMinutes || 0,
            overtimeMinutes: r.overtimeMinutes || 0,
            source: r.source,
          })),
        };
      }

      case 'PAYROLL_COST_SUMMARY': {
        const runs = await this.prisma.hrmsPayrollRun.findMany({
          where: { workspaceId, createdAt: { gte: fromDate, lte: toDate } },
          orderBy: { periodKey: 'desc' },
          take: limit,
        });
        return {
          title: 'Aggregated Payroll Cost Summary',
          headers: [
            { key: 'runNumber', label: 'Run Number' },
            { key: 'periodKey', label: 'Period' },
            { key: 'runType', label: 'Run Type' },
            { key: 'status', label: 'Status' },
            { key: 'totalEmployees', label: 'Employees', type: 'number' },
            { key: 'totalGross', label: 'Total Gross', type: 'number' },
            { key: 'totalDeductions', label: 'Deductions', type: 'number' },
            { key: 'totalNetPay', label: 'Net Pay', type: 'number' },
            { key: 'totalCtcCost', label: 'CTC Cost', type: 'number' },
          ],
          rows: runs.map((r) => ({
            runNumber: r.runNumber,
            periodKey: r.periodKey,
            runType: r.runType,
            status: r.status,
            totalEmployees: r.employeeCount,
            totalGross: Number(r.totalGross),
            totalDeductions: Number(r.totalDeductions),
            totalNetPay: Number(r.totalNetPay),
            totalCtcCost: Number(r.totalCtcCost),
          })),
        };
      }

      case 'EXPENSE_ANALYSIS': {
        const claims = empIds.length
          ? await this.prisma.hrmsExpenseClaim.findMany({
              where: { workspaceId, employeeId: { in: empIds }, expenseDate: { gte: fromDate, lte: toDate } },
              include: {
                employee: { select: { employeeCode: true, fullName: true } },
                category: { select: { name: true } },
              },
              orderBy: { expenseDate: 'desc' },
              take: limit,
            })
          : [];
        return {
          title: 'Expense & Reimbursement Analysis',
          headers: [
            { key: 'claimNumber', label: 'Claim #' },
            { key: 'employeeCode', label: 'Employee ID' },
            { key: 'category', label: 'Category' },
            { key: 'expenseDate', label: 'Date' },
            { key: 'amount', label: 'Claimed Amount', type: 'number' },
            { key: 'status', label: 'Status' },
          ],
          rows: claims.map((c) => ({
            claimNumber: c.claimNumber,
            employeeCode: c.employee.employeeCode,
            category: c.category?.name || 'General',
            expenseDate: c.expenseDate.toISOString().slice(0, 10),
            amount: Number(c.amount),
            status: c.status,
          })),
        };
      }

      case 'RECRUITMENT_FUNNEL': {
        const openings = await this.prisma.hrmsJobOpening.findMany({
          where: { workspaceId },
          include: { _count: { select: { applications: true } } },
          orderBy: { createdAt: 'desc' },
          take: limit,
        });
        return {
          title: 'Recruitment Funnel & Vacancy Report',
          headers: [
            { key: 'openingCode', label: 'Opening Code' },
            { key: 'title', label: 'Job Title' },
            { key: 'status', label: 'Status' },
            { key: 'vacancies', label: 'Vacancies', type: 'number' },
            { key: 'filled', label: 'Filled', type: 'number' },
            { key: 'applications', label: 'Applications', type: 'number' },
          ],
          rows: openings.map((o) => ({
            openingCode: o.openingCode,
            title: o.title,
            status: o.status,
            vacancies: o.vacancyCount,
            filled: o.filledCount,
            applications: o._count.applications,
          })),
        };
      }

      case 'ONBOARDING_PROBATION': {
        const plans = empIds.length
          ? await this.prisma.hrmsOnboardingPlan.findMany({
              where: { workspaceId, employeeId: { in: empIds } },
              include: { employee: { select: { employeeCode: true, fullName: true } } },
              orderBy: { createdAt: 'desc' },
              take: limit,
            })
          : [];
        return {
          title: 'Onboarding & Probation Status Report',
          headers: [
            { key: 'employeeCode', label: 'Employee ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'status', label: 'Onboarding Status' },
            { key: 'progressPct', label: 'Progress %', type: 'number' },
            { key: 'probationStatus', label: 'Probation Status' },
            { key: 'probationEndDate', label: 'Probation End' },
          ],
          rows: plans.map((p) => ({
            employeeCode: p.employee.employeeCode,
            employeeName: p.employee.fullName,
            status: p.status,
            progressPct: p.progressPct,
            probationStatus: p.probationStatus,
            probationEndDate: p.probationEndDate ? p.probationEndDate.toISOString().slice(0, 10) : '—',
          })),
        };
      }

      case 'PERFORMANCE_LEARNING': {
        const enrollments = empIds.length
          ? await this.prisma.hrmsTrainingEnrollment.findMany({
              where: { workspaceId, employeeId: { in: empIds } },
              include: {
                employee: { select: { employeeCode: true, fullName: true } },
                program: { select: { code: true, title: true, isMandatory: true } },
              },
              orderBy: { updatedAt: 'desc' },
              take: limit,
            })
          : [];
        return {
          title: 'Learning & Training Completion Report',
          headers: [
            { key: 'employeeCode', label: 'Employee ID' },
            { key: 'employeeName', label: 'Employee' },
            { key: 'programCode', label: 'Program Code' },
            { key: 'programTitle', label: 'Training Program' },
            { key: 'mandatory', label: 'Mandatory', type: 'boolean' },
            { key: 'progressPct', label: 'Progress %', type: 'number' },
            { key: 'status', label: 'Status' },
          ],
          rows: enrollments.map((en) => ({
            employeeCode: en.employee.employeeCode,
            employeeName: en.employee.fullName,
            programCode: en.program.code,
            programTitle: en.program.title,
            mandatory: en.isMandatory,
            progressPct: en.progressPct,
            status: en.status,
          })),
        };
      }
    }
  }
}
