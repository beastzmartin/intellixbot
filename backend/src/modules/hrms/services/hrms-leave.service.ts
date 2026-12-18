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
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { TenantSecurityService } from '../../rbac/services/tenant-security.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { ApprovalRulesService } from '../../approvals/services/approval-rules.service';
import { OutboxService } from '../../events/services/outbox.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { assertNotRequestMaker, decideLinkedApproval } from '../../approvals/services/linked-approval.helper';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import { AttendanceReconciliationService } from '../../hr/services/attendance-reconciliation.service';
import {
  ApprovalChainRuleConfig,
  DEFAULT_LEAVE_TYPES,
  buildConditionalApprovalDefinition,
  buildIcsCalendar,
  calculateAvailableBalance,
  calculateExpectedAccrualYtd,
  calculateLeaveBreakdown,
  calculateProratedQuota,
  dateKeyToUtcDate,
  eachDateKey,
  formatDateKeyInTz,
  matchLeavePolicy,
  parseHhMmMinutes,
  resolveTimeZone,
} from '../domain/workforce-calculator';
import {
  evaluateCompOffLotsFifo,
  resolveLeaveDurationUnits,
  resolveShiftDailyMinutes,
} from '../domain/hrms-attendance-integration.domain';
import {
  AdjustLeaveBalanceDto,
  ApplyHrmsLeaveDto,
  CreateBlackoutDateDto,
  EncashLeaveDto,
  ExtendHrmsLeaveDto,
  RunAccrualOrCarryForwardDto,
  UpsertLeavePolicyDto,
  UpsertLeaveTypeDto,
} from '../dto/hrms-workforce.dto';

@Injectable()
export class HrmsLeaveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    @Inject(forwardRef(() => ApprovalEngineService))
    private readonly approvalEngine: ApprovalEngineService,
    @Inject(forwardRef(() => ApprovalRulesService))
    private readonly approvalRules: ApprovalRulesService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly notifications?: NotificationEngineService,
    @Optional() private readonly attendanceReconciliation?: AttendanceReconciliationService,
    @Optional() private readonly tenantSecurity?: TenantSecurityService,
  ) {}

  /** Idempotently ensures default leave types & baseline workspace policies exist for an organization workspace. */
  async ensureDefaultLeaveSetup(workspaceId: string): Promise<void> {
    const count = await this.prisma.hrmsLeaveType.count({ where: { workspaceId, deletedAt: null } });
    if (count > 0) return;

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hrms_leave_seed:${workspaceId}`}))`;
      const existing = await tx.hrmsLeaveType.count({ where: { workspaceId, deletedAt: null } });
      if (existing > 0) return;

      for (const seed of DEFAULT_LEAVE_TYPES) {
        const lt = await tx.hrmsLeaveType.create({
          data: {
            workspaceId,
            code: seed.code,
            name: seed.name,
            category: seed.category,
            description: seed.description,
            isPaid: seed.isPaid,
            isSystem: seed.isSystem,
            allowHalfDay: seed.allowHalfDay,
            allowHourly: seed.allowHourly,
            requiresDocument: seed.requiresDocument,
            documentRequiredAfterDays: seed.documentRequiredAfterDays,
            negativeBalanceAllowed: seed.negativeBalanceAllowed,
            maxNegativeBalance: seed.maxNegativeBalance,
            sandwichRuleEnabled: seed.sandwichRuleEnabled,
            color: seed.color,
            sortOrder: seed.sortOrder,
            isActive: true,
          },
        });

        await tx.hrmsLeavePolicy.create({
          data: {
            workspaceId,
            leaveTypeId: lt.id,
            name: `${seed.name} — Workspace Default`,
            scopeType: 'WORKSPACE',
            priority: 100,
            annualQuotaDays: seed.defaultAnnualQuota,
            accrualFrequency: seed.accrualFrequency,
            prorateOnJoin: true,
            probationAllowed: seed.code === 'SICK' || seed.code === 'UNPAID' || seed.code === 'CASUAL',
            probationWaitDays: 0,
            carryForwardEnabled: seed.code === 'EARNED' || seed.code === 'PAID',
            maxCarryForwardDays: seed.code === 'EARNED' ? 15 : seed.code === 'PAID' ? 5 : 0,
            carryForwardExpiryDays: seed.code === 'EARNED' ? 90 : null,
            encashmentEnabled: seed.code === 'EARNED',
            maxEncashmentDays: seed.code === 'EARNED' ? 10 : 0,
            compOffEnabled: seed.code === 'COMPENSATORY',
            approvalChainConfig: {
              defaultChain: ['REPORTING_MANAGER', 'HR_MANAGER'],
              conditionalRules: [
                {
                  name: 'Long or Extended Leave (>= 4 days)',
                  minDays: 4,
                  levels: [
                    { name: 'Reporting Manager', approverType: 'REPORTING_MANAGER', deadlineHours: 48 },
                    { name: 'Department Head', approverType: 'DEPARTMENT_HEAD', deadlineHours: 48 },
                    { name: 'HR Manager Review', approverType: 'ROLE', roleKeys: ['HR_ADMIN', 'HR_MANAGER', 'ADMIN'], deadlineHours: 48 },
                  ],
                },
              ],
            } as Prisma.InputJsonValue,
          },
        });
      }
    });
  }

  private async resolveEmployeeForLeave(workspaceId: string, actorId: string, targetEmployeeId?: string) {
    if (targetEmployeeId) {
      const emp = await this.prisma.employee.findFirst({
        where: { id: targetEmployeeId, workspaceId, deletedAt: null },
        include: {
          branch: { select: { id: true, name: true, timezone: true } },
          department: { select: { id: true, name: true, managerId: true } },
          primaryManagerEmployee: { select: { id: true, userId: true, fullName: true } },
          secondaryManagerEmployee: { select: { id: true, userId: true, fullName: true } },
        },
      });
      if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee record not found.' });
      return emp;
    }
    const own = await this.prisma.employee.findFirst({
      where: { workspaceId, userId: actorId, deletedAt: null },
      include: {
        branch: { select: { id: true, name: true, timezone: true } },
        department: { select: { id: true, name: true, managerId: true } },
        primaryManagerEmployee: { select: { id: true, userId: true, fullName: true } },
        secondaryManagerEmployee: { select: { id: true, userId: true, fullName: true } },
      },
    });
    if (!own) {
      throw new BadRequestException({
        code: 'EMPLOYEE_RECORD_REQUIRED',
        message: 'Create or link an HRMS employee record before applying for leave.',
      });
    }
    return own;
  }

  private async getHolidayContextForEmployee(
    workspaceId: string,
    emp: { id: string; branchId: string | null; workLocation: string | null; departmentId: string | null; categoryId: string | null; branch?: { timezone: string | null } | null },
    years: number[],
  ) {
    const [ws, calendars, blackouts, workingCal] = await Promise.all([
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } }),
      this.prisma.hrmsHolidayCalendar.findMany({
        where: { workspaceId, isActive: true, deletedAt: null, year: { in: years } },
        include: { holidays: true },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      }),
      this.prisma.hrmsBlackoutDate.findMany({ where: { workspaceId, isActive: true } }),
      this.prisma.workingCalendar.findFirst({ where: { workspaceId, userId: null } }),
    ]);

    const matchedCalendars = calendars.filter((c) => {
      if (c.scopeType === 'BRANCH') return Boolean(emp.branchId && c.branchId === emp.branchId);
      if (c.scopeType === 'LOCATION') return Boolean(emp.workLocation && c.workLocation?.toLowerCase() === emp.workLocation.toLowerCase());
      if (c.scopeType === 'DEPARTMENT') return Boolean(emp.departmentId && c.departmentId === emp.departmentId);
      if (c.scopeType === 'CATEGORY') return Boolean(emp.categoryId && c.categoryId === emp.categoryId);
      return c.isDefault || c.scopeType === 'WORKSPACE';
    });

    const selectedCalendars = matchedCalendars.length > 0 ? matchedCalendars : calendars.filter((c) => c.isDefault);
    const holidayKeys = new Set<string>();
    const holidaysList: Array<{ id: string; name: string; dateKey: string; holidayType: string; isOptional: boolean; calendarName: string }> = [];

    for (const cal of selectedCalendars) {
      for (const h of cal.holidays) {
        const key = h.date.toISOString().slice(0, 10);
        holidayKeys.add(key);
        holidaysList.push({
          id: h.id,
          name: h.name,
          dateKey: key,
          holidayType: h.holidayType,
          isOptional: h.isOptional,
          calendarName: cal.name,
        });
      }
    }

    // Fallback to WorkingCalendar JSON holidays if no HrmsHoliday rows exist
    if (workingCal?.holidays) {
      try {
        const arr = JSON.parse(workingCal.holidays);
        if (Array.isArray(arr)) {
          arr.forEach((d) => {
            if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d)) {
              holidayKeys.add(d.slice(0, 10));
            }
          });
        }
      } catch {
        // Ignore malformed legacy holidays JSON
      }
    }

    let weeklyOffDays = new Set<number>([6, 7]);
    const calWithOff = selectedCalendars.find((c) => Array.isArray(c.weeklyOffDays));
    if (calWithOff && Array.isArray(calWithOff.weeklyOffDays)) {
      weeklyOffDays = new Set((calWithOff.weeklyOffDays as number[]).map(Number).filter((n) => n >= 1 && n <= 7));
    } else if (workingCal?.workingDays) {
      try {
        const workIndices = JSON.parse(workingCal.workingDays);
        if (Array.isArray(workIndices) && workIndices.length > 0) {
          weeklyOffDays = new Set([1, 2, 3, 4, 5, 6, 7].filter((d) => !workIndices.includes(d)));
        }
      } catch {
        // keep Sat/Sun default
      }
    }

    const timeZone = resolveTimeZone(emp.branch?.timezone || selectedCalendars[0]?.timezone || ws?.timezone || workingCal?.timezone);
    const blackoutRanges = blackouts
      .filter((b) => (!b.branchId || b.branchId === emp.branchId) && (!b.departmentId || b.departmentId === emp.departmentId))
      .map((b) => ({
        id: b.id,
        name: b.name,
        startKey: b.startDate.toISOString().slice(0, 10),
        endKey: b.endDate.toISOString().slice(0, 10),
        enforcement: b.enforcement,
        leaveTypeIds: Array.isArray(b.leaveTypeIds) ? (b.leaveTypeIds as string[]) : null,
      }));

    return { timeZone, holidayKeys, weeklyOffDays, holidaysList, blackoutRanges, dailyWorkHours: (workingCal?.dailyCapacityMinutes || 480) / 60 };
  }

  private async ensureBalanceTx(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    employee: { id: string; joiningDate: Date | null; departmentId: string | null; branchId: string | null; designationId: string | null; employmentType: string | null; categoryId: string | null; status: string },
    leaveTypeId: string,
    year: number,
    policy?: { id: string; annualQuotaDays: Prisma.Decimal.Value | number; accrualFrequency: string; prorateOnJoin: boolean } | null,
    actorId?: string | null,
  ) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hrms_lb:${workspaceId}:${employee.id}:${leaveTypeId}:${year}`}))`;
    let bal = await tx.hrmsLeaveBalance.findUnique({
      where: {
        workspaceId_employeeId_leaveTypeId_year: { workspaceId, employeeId: employee.id, leaveTypeId, year },
      },
    });
    if (!bal) {
      const initialAllocated =
        policy && (policy.accrualFrequency === 'UPFRONT' || policy.accrualFrequency === 'YEARLY')
          ? calculateProratedQuota({
              annualQuotaDays: policy.annualQuotaDays,
              joinDate: employee.joiningDate,
              year,
              prorateOnJoin: policy.prorateOnJoin,
            })
          : 0;
      bal = await tx.hrmsLeaveBalance.create({
        data: {
          workspaceId,
          employeeId: employee.id,
          leaveTypeId,
          year,
          allocated: initialAllocated,
        },
      });
      if (initialAllocated > 0) {
        await tx.hrmsLeaveLedger.create({
          data: {
            workspaceId,
            employeeId: employee.id,
            leaveTypeId,
            year,
            entryType: 'ALLOCATION',
            deltaDays: initialAllocated,
            balanceAfter: initialAllocated,
            referenceType: 'POLICY_ALLOCATION',
            referenceId: policy?.id || null,
            idempotencyKey: `init:${employee.id}:${leaveTypeId}:${year}`,
            actorId: actorId || null,
            note: `Initial ${year} annual allocation`,
          },
        });
      }
    }
    return bal;
  }

  // ======================== DASHBOARD & CONFIG ========================

  async getLeaveDashboard(actorId: string, workspaceId: string) {
    const { scope } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_VIEW, PermissionKey.LEAVE_VIEW],
      { feature: 'hrms_leave', allowSelfServiceWhenRestricted: true },
    );
    await this.ensureDefaultLeaveSetup(workspaceId);

    const now = new Date();
    const currentYear = now.getUTCFullYear();
    const visibleEmpIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    const empFilter: Prisma.LeaveRequestWhereInput = visibleEmpIds !== null ? { employeeId: { in: visibleEmpIds } } : {};

    const myEmp = await this.prisma.employee.findFirst({
      where: { workspaceId, userId: actorId, deletedAt: null },
      include: { branch: true },
    });

    if (myEmp) {
      // Ensure balance records exist for actor so dashboard shows real-time balances immediately
      const activeTypes = await this.prisma.hrmsLeaveType.findMany({ where: { workspaceId, isActive: true, deletedAt: null } });
      const policies = await this.prisma.hrmsLeavePolicy.findMany({ where: { workspaceId, isActive: true, deletedAt: null } });
      await this.prisma.$transaction(async (tx) => {
        for (const lt of activeTypes) {
          const matched = matchLeavePolicy(policies, myEmp, lt.id, now);
          await this.ensureBalanceTx(tx, workspaceId, myEmp, lt.id, currentYear, matched, actorId);
        }
      });
    }

    const next14 = new Date(now.getTime() + 14 * 86_400_000);
    const [leaveTypes, myBalances, pendingRequests, onLeaveToday, upcomingTeamLeaves, recentHistory, holidays, blackouts] =
      await Promise.all([
        this.prisma.hrmsLeaveType.findMany({ where: { workspaceId, isActive: true, deletedAt: null }, orderBy: { sortOrder: 'asc' } }),
        myEmp
          ? this.prisma.hrmsLeaveBalance.findMany({
              where: { workspaceId, employeeId: myEmp.id, year: currentYear },
              include: { leaveType: true },
              orderBy: { leaveType: { sortOrder: 'asc' } },
            })
          : Promise.resolve([]),
        this.prisma.leaveRequest.findMany({
          where: { workspaceId, status: 'PENDING', ...empFilter },
          include: {
            employee: { select: { id: true, fullName: true, employeeCode: true, department: { select: { id: true, name: true } } } },
            leaveTypeConfig: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 25,
        }),
        this.prisma.leaveRequest.findMany({
          where: {
            workspaceId,
            status: 'APPROVED',
            startDate: { lte: now },
            endDate: { gte: dateKeyToUtcDate(now.toISOString().slice(0, 10)) },
            ...empFilter,
          },
          include: { employee: { select: { id: true, fullName: true, employeeCode: true, department: { select: { name: true } } } }, leaveTypeConfig: true },
        }),
        this.prisma.leaveRequest.findMany({
          where: {
            workspaceId,
            status: 'APPROVED',
            startDate: { gte: dateKeyToUtcDate(now.toISOString().slice(0, 10)), lte: next14 },
            ...empFilter,
          },
          include: { employee: { select: { id: true, fullName: true, department: { select: { name: true } } } }, leaveTypeConfig: true },
          orderBy: { startDate: 'asc' },
          take: 20,
        }),
        myEmp
          ? this.prisma.leaveRequest.findMany({
              where: { workspaceId, employeeId: myEmp.id },
              include: { leaveTypeConfig: true },
              orderBy: { createdAt: 'desc' },
              take: 15,
            })
          : Promise.resolve([]),
        this.prisma.hrmsHoliday.findMany({
          where: { workspaceId, date: { gte: dateKeyToUtcDate(now.toISOString().slice(0, 10)) } },
          include: { calendar: { select: { name: true, scopeType: true } } },
          orderBy: { date: 'asc' },
          take: 10,
        }),
        this.prisma.hrmsBlackoutDate.findMany({
          where: { workspaceId, isActive: true, endDate: { gte: now } },
          orderBy: { startDate: 'asc' },
          take: 10,
        }),
      ]);

    return {
      year: currentYear,
      myEmployeeId: myEmp?.id || null,
      leaveTypes,
      myBalances: myBalances.map((b) => ({
        ...b,
        available: calculateAvailableBalance(b),
      })),
      summary: {
        pendingCount: pendingRequests.length,
        onLeaveTodayCount: onLeaveToday.length,
        upcomingCount: upcomingTeamLeaves.length,
        totalAvailableDays: roundDec(
          myBalances
            .filter((b) => b.leaveType.isPaid)
            .reduce((sum, b) => sum.plus(Prisma.Decimal.max(dec(0), dec(calculateAvailableBalance(b)))), dec(0)),
          4,
        ).toNumber(),
      },
      pendingRequests,
      onLeaveToday,
      upcomingTeamLeaves,
      recentHistory,
      upcomingHolidays: holidays,
      upcomingBlackouts: blackouts,
    };
  }

  async listLeaveTypes(actorId: string, workspaceId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_VIEW, PermissionKey.LEAVE_VIEW],
      { feature: 'hrms_leave', allowSelfServiceWhenRestricted: true },
    );
    await this.ensureDefaultLeaveSetup(workspaceId);
    return this.prisma.hrmsLeaveType.findMany({
      where: { workspaceId, deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async upsertLeaveType(actorId: string, workspaceId: string, dto: UpsertLeaveTypeDto, typeId?: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_MANAGE, PermissionKey.LEAVE_MANAGE],
      { write: true, feature: 'hrms_leave' },
    );
    const code = dto.code.trim().toUpperCase();
    const data = {
      code,
      name: dto.name.trim(),
      category: (dto.category || 'CUSTOM').toUpperCase(),
      description: dto.description?.trim() || null,
      isPaid: dto.isPaid ?? true,
      allowHalfDay: dto.allowHalfDay ?? true,
      allowHourly: dto.allowHourly ?? false,
      requiresDocument: dto.requiresDocument ?? false,
      documentRequiredAfterDays: dto.documentRequiredAfterDays ?? null,
      negativeBalanceAllowed: dto.negativeBalanceAllowed ?? false,
      maxNegativeBalance: dto.maxNegativeBalance ?? 0,
      sandwichRuleEnabled: dto.sandwichRuleEnabled ?? false,
      includeHolidaysInCount: dto.includeHolidaysInCount ?? false,
      includeWeeklyOffsInCount: dto.includeWeeklyOffsInCount ?? false,
      color: dto.color || '#3b82f6',
      sortOrder: dto.sortOrder ?? 100,
      isActive: dto.isActive ?? true,
    };
    const row = typeId
      ? this.tenantSecurity
        ? await this.tenantSecurity.atomicUpdateInWorkspace<any>('hrmsLeaveType', typeId, workspaceId, data, {
            resourceLabel: 'Leave type',
            code: 'LEAVE_TYPE_NOT_FOUND',
          })
        : await (async () => {
            const res = await this.prisma.hrmsLeaveType.updateMany({ where: { id: typeId, workspaceId }, data });
            if (res.count === 0) {
              throw new NotFoundException({ code: 'LEAVE_TYPE_NOT_FOUND', message: 'Leave type not found in this workspace.' });
            }
            return this.prisma.hrmsLeaveType.findFirstOrThrow({ where: { id: typeId, workspaceId } });
          })()
      : await this.prisma.hrmsLeaveType.create({ data: { workspaceId, ...data } });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'SETTINGS',
      action: typeId ? 'LEAVE_TYPE_UPDATED' : 'LEAVE_TYPE_CREATED',
      resourceType: 'hrms_leave_type',
      resourceId: row.id,
      summary: `${typeId ? 'Updated' : 'Created'} leave type ${row.name} (${row.code})`,
    });
    return row;
  }

  async listLeavePolicies(actorId: string, workspaceId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_VIEW, PermissionKey.LEAVE_VIEW],
      { feature: 'hrms_leave', allowSelfServiceWhenRestricted: true },
    );
    await this.ensureDefaultLeaveSetup(workspaceId);
    return this.prisma.hrmsLeavePolicy.findMany({
      where: { workspaceId, deletedAt: null },
      include: {
        leaveType: { select: { id: true, code: true, name: true, color: true } },
        department: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
        designation: { select: { id: true, name: true } },
        employee: { select: { id: true, fullName: true, employeeCode: true } },
      },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async upsertLeavePolicy(actorId: string, workspaceId: string, dto: UpsertLeavePolicyDto, policyId?: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_MANAGE, PermissionKey.LEAVE_MANAGE],
      { write: true, feature: 'hrms_leave' },
    );
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'hrmsLeaveType', ids: [dto.leaveTypeId], field: 'leaveTypeId' },
        { model: 'department', ids: [dto.departmentId], field: 'departmentId' },
        { model: 'hrmsBranch', ids: [dto.branchId], field: 'branchId' },
        { model: 'hrmsDesignation', ids: [dto.designationId], field: 'designationId' },
        { model: 'employee', ids: [dto.employeeId], field: 'employeeId', requireNotDeleted: true },
        { model: 'approvalWorkflow', ids: [dto.approvalWorkflowId], field: 'approvalWorkflowId' },
      ]);
    }
    const data: Prisma.HrmsLeavePolicyUncheckedCreateInput = {
      workspaceId,
      leaveTypeId: dto.leaveTypeId,
      name: dto.name.trim(),
      description: dto.description?.trim() || null,
      scopeType: (dto.scopeType || 'WORKSPACE').toUpperCase(),
      departmentId: dto.departmentId || null,
      branchId: dto.branchId || null,
      designationId: dto.designationId || null,
      employmentType: dto.employmentType || null,
      employeeId: dto.employeeId || null,
      minTenureMonths: dto.minTenureMonths ?? null,
      maxTenureMonths: dto.maxTenureMonths ?? null,
      priority: dto.priority ?? 100,
      annualQuotaDays: dto.annualQuotaDays ?? 12,
      accrualFrequency: (dto.accrualFrequency || 'MONTHLY').toUpperCase(),
      accrualDayOfMonth: dto.accrualDayOfMonth ?? 1,
      prorateOnJoin: dto.prorateOnJoin ?? true,
      probationAllowed: dto.probationAllowed ?? true,
      probationWaitDays: dto.probationWaitDays ?? 0,
      carryForwardEnabled: dto.carryForwardEnabled ?? true,
      maxCarryForwardDays: dto.maxCarryForwardDays ?? 0,
      carryForwardExpiryDays: dto.carryForwardExpiryDays ?? null,
      encashmentEnabled: dto.encashmentEnabled ?? false,
      maxEncashmentDays: dto.maxEncashmentDays ?? 0,
      maxConsecutiveDays: dto.maxConsecutiveDays ?? null,
      noticeDaysRequired: dto.noticeDaysRequired ?? 0,
      allowCancellation: dto.allowCancellation ?? true,
      allowExtension: dto.allowExtension ?? true,
      approvalWorkflowId: dto.approvalWorkflowId || null,
      approvalChainConfig: dto.approvalChainConfig ? (dto.approvalChainConfig as Prisma.InputJsonValue) : Prisma.DbNull,
      isActive: dto.isActive ?? true,
      effectiveFrom: dto.effectiveFrom ? new Date(dto.effectiveFrom) : null,
      effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
    };
    const row = policyId
      ? this.tenantSecurity
        ? await this.tenantSecurity.atomicUpdateInWorkspace<any>('hrmsLeavePolicy', policyId, workspaceId, data as unknown as Record<string, unknown>, {
            resourceLabel: 'Leave policy',
            code: 'LEAVE_POLICY_NOT_FOUND',
          })
        : await (async () => {
            const existingPol = await this.prisma.hrmsLeavePolicy.findFirst({ where: { id: policyId, workspaceId } });
            if (!existingPol) throw new NotFoundException({ code: 'LEAVE_POLICY_NOT_FOUND', message: 'Leave policy not found.' });
            return this.prisma.hrmsLeavePolicy.update({ where: { id: existingPol.id }, data });
          })()
      : await this.prisma.hrmsLeavePolicy.create({ data });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'SETTINGS',
      action: policyId ? 'LEAVE_POLICY_UPDATED' : 'LEAVE_POLICY_CREATED',
      resourceType: 'hrms_leave_policy',
      resourceId: row.id,
      summary: `${policyId ? 'Updated' : 'Created'} leave policy ${row.name}`,
    });
    return row;
  }

  async listBlackoutDates(actorId: string, workspaceId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_VIEW, PermissionKey.LEAVE_VIEW],
      { feature: 'hrms_leave', allowSelfServiceWhenRestricted: true },
    );
    return this.prisma.hrmsBlackoutDate.findMany({
      where: { workspaceId },
      include: { branch: { select: { id: true, name: true } }, department: { select: { id: true, name: true } } },
      orderBy: { startDate: 'asc' },
    });
  }

  async createBlackoutDate(actorId: string, workspaceId: string, dto: CreateBlackoutDateDto) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_MANAGE, PermissionKey.LEAVE_MANAGE],
      { write: true, feature: 'hrms_leave' },
    );
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'hrmsBranch', ids: [dto.branchId], field: 'branchId' },
        { model: 'department', ids: [dto.departmentId], field: 'departmentId' },
        { model: 'hrmsLeaveType', ids: dto.leaveTypeIds || [], field: 'leaveTypeIds' },
      ]);
    }
    const startDate = new Date(dto.startDate);
    const endDate = new Date(dto.endDate);
    if (endDate < startDate) throw new BadRequestException('Blackout end date cannot precede start date.');
    const row = await this.prisma.hrmsBlackoutDate.create({
      data: {
        workspaceId,
        name: dto.name.trim(),
        startDate,
        endDate,
        branchId: dto.branchId || null,
        departmentId: dto.departmentId || null,
        leaveTypeIds: dto.leaveTypeIds?.length ? (dto.leaveTypeIds as Prisma.InputJsonValue) : Prisma.DbNull,
        enforcement: (dto.enforcement || 'BLOCK').toUpperCase(),
        reason: dto.reason?.trim() || null,
        isActive: dto.isActive ?? true,
      },
    });
    await this.audit.log({
      workspaceId,
      actorId,
      category: 'SETTINGS',
      action: 'BLACKOUT_DATE_CREATED',
      resourceType: 'hrms_blackout_date',
      resourceId: row.id,
      summary: `Created blackout date ${row.name}`,
    });
    return row;
  }

  async deleteBlackoutDate(actorId: string, workspaceId: string, id: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_MANAGE, PermissionKey.LEAVE_MANAGE],
      { write: true, feature: 'hrms_leave' },
    );
    await this.prisma.hrmsBlackoutDate.deleteMany({ where: { id, workspaceId } });
    return { deleted: true };
  }

  // ======================== BALANCES, LEDGER & ACCRUALS ========================

  async listBalances(actorId: string, workspaceId: string, query: { employeeId?: string; year?: number }) {
    const { scope } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_VIEW, PermissionKey.LEAVE_VIEW],
      { feature: 'hrms_leave', allowSelfServiceWhenRestricted: true },
    );
    await this.ensureDefaultLeaveSetup(workspaceId);
    const year = query.year || new Date().getUTCFullYear();
    const visibleEmpIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (query.employeeId && visibleEmpIds !== null && !visibleEmpIds.includes(query.employeeId)) {
      throw new ForbiddenException('You cannot inspect balances outside your authorized scope.');
    }

    const where: Prisma.HrmsLeaveBalanceWhereInput = {
      workspaceId,
      year,
      ...(query.employeeId ? { employeeId: query.employeeId } : visibleEmpIds !== null ? { employeeId: { in: visibleEmpIds } } : {}),
    };
    const rows = await this.prisma.hrmsLeaveBalance.findMany({
      where,
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true, department: { select: { id: true, name: true } } } },
        leaveType: { select: { id: true, code: true, name: true, color: true, isPaid: true, negativeBalanceAllowed: true, maxNegativeBalance: true } },
      },
      orderBy: [{ employee: { fullName: 'asc' } }, { leaveType: { sortOrder: 'asc' } }],
    });
    return rows.map((r) => ({ ...r, available: calculateAvailableBalance(r) }));
  }

  async listLedger(actorId: string, workspaceId: string, query: { employeeId?: string; leaveTypeId?: string; year?: number }) {
    const { scope } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_VIEW, PermissionKey.LEAVE_VIEW],
      { feature: 'hrms_leave', allowSelfServiceWhenRestricted: true },
    );
    const visibleEmpIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (query.employeeId && visibleEmpIds !== null && !visibleEmpIds.includes(query.employeeId)) {
      throw new ForbiddenException('You cannot inspect ledger entries outside your scope.');
    }

    return this.prisma.hrmsLeaveLedger.findMany({
      where: {
        workspaceId,
        ...(query.year ? { year: query.year } : {}),
        ...(query.leaveTypeId ? { leaveTypeId: query.leaveTypeId } : {}),
        ...(query.employeeId ? { employeeId: query.employeeId } : visibleEmpIds !== null ? { employeeId: { in: visibleEmpIds } } : {}),
      },
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true } },
        leaveType: { select: { id: true, code: true, name: true, color: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async adjustBalance(actorId: string, workspaceId: string, dto: AdjustLeaveBalanceDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_MANAGE, PermissionKey.LEAVE_MANAGE],
      { write: true, feature: 'hrms_leave' },
    );
    const year = dto.year || new Date().getUTCFullYear();
    const emp = await this.resolveEmployeeForLeave(workspaceId, actorId, dto.employeeId);
    const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    if (visible !== null && !visible.includes(emp.id)) {
      throw new ForbiddenException({ code: 'LEAVE_SCOPE_DENIED', message: 'You cannot adjust leave balances outside your authorized scope.' });
    }
    const lt = await this.prisma.hrmsLeaveType.findFirst({ where: { id: dto.leaveTypeId, workspaceId, deletedAt: null } });
    if (!lt) throw new NotFoundException('Leave type not found.');

    const result = await this.prisma.$transaction(async (tx) => {
      const bal = await this.ensureBalanceTx(tx, workspaceId, emp, lt.id, year, null, actorId);
      const updated = await tx.hrmsLeaveBalance.update({
        where: { id: bal.id },
        data: { adjusted: { increment: dto.deltaDays }, version: { increment: 1 } },
      });
      const available = calculateAvailableBalance(updated);
      const entry = await tx.hrmsLeaveLedger.create({
        data: {
          workspaceId,
          employeeId: emp.id,
          leaveTypeId: lt.id,
          year,
          entryType: dto.entryType || 'ADJUSTMENT',
          deltaDays: dto.deltaDays,
          balanceAfter: available,
          referenceType: 'MANUAL',
          actorId,
          note: dto.note,
        },
      });
      return { balance: { ...updated, available }, ledger: entry };
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: emp.id,
      category: 'LEAVE',
      action: 'LEAVE_BALANCE_ADJUSTED',
      resourceType: 'hrms_leave_balance',
      resourceId: result.balance.id,
      summary: `Adjusted ${lt.code} balance for ${emp.fullName} by ${dto.deltaDays}d (${dto.note})`,
    });
    return result;
  }

  async runAccruals(actorId: string, workspaceId: string, dto: RunAccrualOrCarryForwardDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_MANAGE, PermissionKey.LEAVE_MANAGE],
      { write: true, feature: 'hrms_leave' },
    );
    if (this.tenantSecurity && dto.employeeId) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'employee', ids: [dto.employeeId], field: 'employeeId', requireNotDeleted: true },
      ]);
    }
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    if (dto.employeeId && visibleIds !== null && !visibleIds.includes(dto.employeeId)) {
      throw new ForbiddenException({ code: 'LEAVE_SCOPE_DENIED', message: 'Target employee is outside your authorized scope.' });
    }
    await this.ensureDefaultLeaveSetup(workspaceId);
    const now = new Date();
    const year = dto.year || now.getUTCFullYear();
    const month = Math.min(12, Math.max(1, dto.month || now.getUTCMonth() + 1));

    const [employees, leaveTypes, policies] = await Promise.all([
      this.prisma.employee.findMany({
        where: {
          workspaceId,
          deletedAt: null,
          archivedAt: null,
          status: { in: ['ACTIVE', 'PROBATION', 'CONTRACTUAL', 'INTERNSHIP'] },
          ...(dto.employeeId ? { id: dto.employeeId } : visibleIds !== null ? { id: { in: visibleIds } } : {}),
        },
      }),
      this.prisma.hrmsLeaveType.findMany({ where: { workspaceId, isActive: true, deletedAt: null } }),
      this.prisma.hrmsLeavePolicy.findMany({ where: { workspaceId, isActive: true, deletedAt: null } }),
    ]);

    let creditedCount = 0;
    let totalDaysCredited = 0;

    await this.prisma.$transaction(async (tx) => {
      for (const emp of employees) {
        for (const lt of leaveTypes) {
          const policy = matchLeavePolicy(policies, emp, lt.id, now);
          if (!policy || dec(policy.annualQuotaDays).lessThanOrEqualTo(0)) continue;
          const bal = await this.ensureBalanceTx(tx, workspaceId, emp, lt.id, year, policy, actorId);
          if (policy.accrualFrequency === 'UPFRONT' || policy.accrualFrequency === 'YEARLY' || policy.accrualFrequency === 'NONE') {
            continue;
          }
          const expectedYtd = calculateExpectedAccrualYtd({
            annualQuotaDays: policy.annualQuotaDays,
            accrualFrequency: policy.accrualFrequency,
            monthIndex1To12: month,
            joinDate: emp.joiningDate,
            year,
            prorateOnJoin: policy.prorateOnJoin,
          });
          const alreadyCredited = dec(bal.allocated).plus(dec(bal.accrued));
          const delta = roundDec(dec(expectedYtd).minus(alreadyCredited), 4).toNumber();
          if (delta <= 0) continue;

          const idemKey = `accrual:${emp.id}:${lt.id}:${year}:m${month}`;
          const dup = await tx.hrmsLeaveLedger.findUnique({ where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey: idemKey } } });
          if (dup) continue;

          const updated = await tx.hrmsLeaveBalance.update({
            where: { id: bal.id },
            data: { accrued: { increment: delta }, lastAccruedAt: now, version: { increment: 1 } },
          });
          await tx.hrmsLeaveLedger.create({
            data: {
              workspaceId,
              employeeId: emp.id,
              leaveTypeId: lt.id,
              year,
              entryType: 'ACCRUAL',
              deltaDays: delta,
              balanceAfter: calculateAvailableBalance(updated),
              referenceType: 'POLICY_ACCRUAL',
              referenceId: policy.id,
              idempotencyKey: idemKey,
              actorId,
              note: `${policy.accrualFrequency} accrual for ${year}-${String(month).padStart(2, '0')}`,
            },
          });
          creditedCount += 1;
          totalDaysCredited += delta;
        }
      }
    });

    const totalDaysCreditedExact = roundDec(totalDaysCredited, 4).toNumber();
    await this.audit.log({
      workspaceId,
      actorId,
      category: 'LEAVE',
      action: 'LEAVE_ACCRUAL_RUN',
      resourceType: 'hrms_leave_balance',
      summary: `Executed leave accrual (${year}-${String(month).padStart(2, '0')}): ${creditedCount} balances credited (+${totalDaysCreditedExact}d)`,
    });
    return { year, month, creditedCount, totalDaysCredited: totalDaysCreditedExact };
  }

  async runCarryForwardAndExpiry(actorId: string, workspaceId: string, dto: RunAccrualOrCarryForwardDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_MANAGE, PermissionKey.LEAVE_MANAGE],
      { write: true, feature: 'hrms_leave' },
    );
    if (this.tenantSecurity && dto.employeeId) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'employee', ids: [dto.employeeId], field: 'employeeId', requireNotDeleted: true },
      ]);
    }
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    if (dto.employeeId && visibleIds !== null && !visibleIds.includes(dto.employeeId)) {
      throw new ForbiddenException({ code: 'LEAVE_SCOPE_DENIED', message: 'Target employee is outside your authorized scope.' });
    }
    const fromYear = dto.fromYear || new Date().getUTCFullYear() - 1;
    const toYear = dto.toYear || fromYear + 1;

    const [balances, policies] = await Promise.all([
      this.prisma.hrmsLeaveBalance.findMany({
        where: {
          workspaceId,
          year: fromYear,
          ...(dto.employeeId ? { employeeId: dto.employeeId } : visibleIds !== null ? { employeeId: { in: visibleIds } } : {}),
        },
        include: { employee: true, leaveType: true },
      }),
      this.prisma.hrmsLeavePolicy.findMany({ where: { workspaceId, isActive: true, deletedAt: null } }),
    ]);

    let processed = 0;
    let totalCarried = dec(0);
    let totalExpired = dec(0);

    await this.prisma.$transaction(async (tx) => {
      for (const prev of balances) {
        const available = calculateAvailableBalance(prev);
        if (dec(available).lessThanOrEqualTo(0)) continue;

        const idemCf = `cf:${prev.employeeId}:${prev.leaveTypeId}:${fromYear}->${toYear}`;
        const existingCf = await tx.hrmsLeaveLedger.findUnique({ where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey: idemCf } } });
        if (existingCf) continue;

        const policy = matchLeavePolicy(policies, prev.employee, prev.leaveTypeId);
        const carryCap = policy?.carryForwardEnabled ? Prisma.Decimal.max(dec(0), dec(policy.maxCarryForwardDays)) : dec(0);
        const carryDaysDec = roundDec(Prisma.Decimal.min(dec(available), carryCap), 4);
        const expireDaysDec = roundDec(dec(available).minus(carryDaysDec), 4);
        const carryDays = carryDaysDec.toNumber();
        const expireDays = expireDaysDec.toNumber();

        if (expireDaysDec.greaterThan(0)) {
          const updatedPrev = await tx.hrmsLeaveBalance.update({
            where: { id: prev.id },
            data: { expired: { increment: expireDays }, version: { increment: 1 } },
          });
          await tx.hrmsLeaveLedger.create({
            data: {
              workspaceId,
              employeeId: prev.employeeId,
              leaveTypeId: prev.leaveTypeId,
              year: fromYear,
              entryType: 'EXPIRY',
              deltaDays: expireDaysDec.negated(),
              balanceAfter: calculateAvailableBalance(updatedPrev),
              referenceType: 'YEAR_END_EXPIRY',
              idempotencyKey: `exp:${prev.employeeId}:${prev.leaveTypeId}:${fromYear}`,
              actorId,
              note: `Expired remaining ${fromYear} balance above carry-forward cap (${carryCap.toString()}d)`,
            },
          });
          totalExpired = totalExpired.plus(expireDaysDec);
        }

        if (carryDaysDec.greaterThan(0)) {
          const nextBal = await this.ensureBalanceTx(tx, workspaceId, prev.employee, prev.leaveTypeId, toYear, policy, actorId);
          const updatedNext = await tx.hrmsLeaveBalance.update({
            where: { id: nextBal.id },
            data: { carriedForward: { increment: carryDays }, version: { increment: 1 } },
          });
          const cfExpiryDays = Number(policy?.carryForwardExpiryDays || 0);
          const cfExpiresAt =
            cfExpiryDays > 0
              ? new Date(Date.UTC(toYear, 0, 1) + cfExpiryDays * 86_400_000)
              : null;
          await tx.hrmsLeaveLedger.create({
            data: {
              workspaceId,
              employeeId: prev.employeeId,
              leaveTypeId: prev.leaveTypeId,
              year: toYear,
              entryType: 'CARRY_FORWARD',
              deltaDays: carryDays,
              remainingDays: carryDays,
              balanceAfter: calculateAvailableBalance(updatedNext),
              referenceType: 'YEAR_END_CARRY_FORWARD',
              idempotencyKey: idemCf,
              expiresAt: cfExpiresAt,
              actorId,
              note: cfExpiresAt
                ? `Carried forward from ${fromYear} (expires ${cfExpiresAt.toISOString().slice(0, 10)})`
                : `Carried forward from ${fromYear}`,
            },
          });
          totalCarried = totalCarried.plus(carryDaysDec);
        }
        processed += 1;
      }
    });

    const totalCarriedOut = roundDec(totalCarried, 4).toNumber();
    const totalExpiredOut = roundDec(totalExpired, 4).toNumber();
    await this.audit.log({
      workspaceId,
      actorId,
      category: 'LEAVE',
      action: 'LEAVE_CARRY_FORWARD_RUN',
      resourceType: 'hrms_leave_balance',
      summary: `Carry-forward ${fromYear} -> ${toYear}: ${processed} balances (${totalCarriedOut}d carried, ${totalExpiredOut}d expired)`,
    });
    return { fromYear, toYear, processed, totalCarried: totalCarriedOut, totalExpired: totalExpiredOut };
  }

  async sweepExpiredCompOffLots(
    actorId: string,
    workspaceId: string,
    dto?: { asOfDate?: string; employeeId?: string; dryRun?: boolean },
  ) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_MANAGE, PermissionKey.LEAVE_MANAGE],
      { write: !dto?.dryRun, feature: 'hrms_leave' },
    );
    if (this.tenantSecurity && dto?.employeeId) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'employee', ids: [dto.employeeId], field: 'employeeId', requireNotDeleted: true },
      ]);
    }
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    if (dto?.employeeId && visibleIds !== null && !visibleIds.includes(dto.employeeId)) {
      throw new ForbiddenException({ code: 'LEAVE_SCOPE_DENIED', message: 'Target employee is outside your authorized scope.' });
    }
    const asOf = dto?.asOfDate ? dateKeyToUtcDate(dto.asOfDate.slice(0, 10)) : new Date();
    const dryRun = Boolean(dto?.dryRun);

    const candidateLots = await this.prisma.hrmsLeaveLedger.findMany({
      where: {
        workspaceId,
        entryType: 'COMP_OFF_CREDIT',
        expiredAt: null,
        expiresAt: { lte: asOf },
        ...(dto?.employeeId ? { employeeId: dto.employeeId } : visibleIds !== null ? { employeeId: { in: visibleIds } } : {}),
      },
      include: {
        employee: { select: { id: true, userId: true, employeeCode: true, fullName: true } },
      },
      orderBy: [{ expiresAt: 'asc' }, { effectiveDate: 'asc' }],
    });

    const empTypePairs = new Set<string>();
    const allLedgersByPair = new Map<string, any[]>();
    if (candidateLots.length > 0) {
      const empIds = Array.from(new Set(candidateLots.map((c) => c.employeeId)));
      const allLedgers = await this.prisma.hrmsLeaveLedger.findMany({
        where: { workspaceId, employeeId: { in: empIds } },
        orderBy: [{ effectiveDate: 'asc' }, { createdAt: 'asc' }],
      });
      for (const l of allLedgers) {
        const k = `${l.employeeId}:${l.leaveTypeId}`;
        const list = allLedgersByPair.get(k) || [];
        list.push(l);
        allLedgersByPair.set(k, list);
        empTypePairs.add(k);
      }
    }

    const itemsToExpire: Array<{
      ledgerId: string;
      employeeId: string;
      employeeCode: string;
      fullName: string;
      leaveTypeId: string;
      year: number;
      expiredDays: number;
      expiresAt: string | null;
    }> = [];

    for (const key of empTypePairs) {
      const entries = allLedgersByPair.get(key) || [];
      const fifo = evaluateCompOffLotsFifo({ entries, asOfDate: asOf });
      for (const lot of fifo.lots) {
        if (!lot.isExpired || lot.remainingDays <= 0) continue;
        const src = candidateLots.find((c) => c.id === lot.ledgerId);
        if (!src || src.expiredAt) continue;
        itemsToExpire.push({
          ledgerId: src.id,
          employeeId: src.employeeId,
          employeeCode: src.employee?.employeeCode || '',
          fullName: src.employee?.fullName || '',
          leaveTypeId: src.leaveTypeId,
          year: src.year,
          expiredDays: lot.remainingDays,
          expiresAt: lot.expiresAt,
        });
      }
    }

    if (!dryRun && itemsToExpire.length > 0) {
      await this.prisma.$transaction(async (tx) => {
        for (const item of itemsToExpire) {
          const idem = `compoff_exp:${item.ledgerId}`;
          const dup = await tx.hrmsLeaveLedger.findUnique({
            where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey: idem } },
          });
          if (dup) continue;

          await (tx.hrmsLeaveLedger as any).update({
            where: { id: item.ledgerId },
            data: { expiredAt: asOf, expiredById: actorId, remainingDays: 0 },
          });

          const bal = await tx.hrmsLeaveBalance.findUnique({
            where: {
              workspaceId_employeeId_leaveTypeId_year: {
                workspaceId,
                employeeId: item.employeeId,
                leaveTypeId: item.leaveTypeId,
                year: item.year,
              },
            },
          });
          let balAfter = 0;
          if (bal) {
            const updatedBal = await tx.hrmsLeaveBalance.update({
              where: { id: bal.id },
              data: { expired: { increment: item.expiredDays }, version: { increment: 1 } },
            });
            balAfter = calculateAvailableBalance(updatedBal);
          }

          await tx.hrmsLeaveLedger.create({
            data: {
              workspaceId,
              employeeId: item.employeeId,
              leaveTypeId: item.leaveTypeId,
              year: item.year,
              entryType: 'COMP_OFF_EXPIRED',
              deltaDays: -item.expiredDays,
              balanceAfter: balAfter,
              referenceType: 'COMP_OFF_EXPIRY',
              referenceId: item.ledgerId,
              idempotencyKey: idem,
              actorId,
              note: `Expired unused comp-off credit (expired ${item.expiresAt?.slice(0, 10) || asOf.toISOString().slice(0, 10)})`,
            },
          });
        }
      });

      const totalExpiredInSweep = roundDec(
        itemsToExpire.reduce((s, i) => s.plus(dec(i.expiredDays)), dec(0)),
        4,
      ).toNumber();
      await this.audit.log({
        workspaceId,
        actorId,
        category: 'LEAVE',
        action: 'COMP_OFF_EXPIRY_SWEPT',
        resourceType: 'hrms_leave_ledger',
        summary: `Swept ${itemsToExpire.length} expired comp-off credit lot(s) totaling ${totalExpiredInSweep}d`,
      });
    }

    const totalExpiredDays = roundDec(
      itemsToExpire.reduce((s, i) => s.plus(dec(i.expiredDays)), dec(0)),
      4,
    ).toNumber();
    if (totalExpiredDays > 0) {
      await this.outbox
        ?.recordEvent({
          eventType: 'hrms.compoff.expiring',
          workspaceId,
          actorId,
          resourceType: 'hrms_leave_ledger',
          resourceId: itemsToExpire[0]?.ledgerId || workspaceId,
          data: { dryRun, lotCount: itemsToExpire.length, totalExpiredDays },
        })
        ?.catch(() => null);
    }

    return { dryRun, asOfDate: asOf.toISOString().slice(0, 10), lotCount: itemsToExpire.length, totalExpiredDays, lots: itemsToExpire };
  }

  async encashLeave(actorId: string, workspaceId: string, dto: EncashLeaveDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_MANAGE, PermissionKey.LEAVE_MANAGE],
      { write: true, feature: 'hrms_leave' },
    );
    const year = dto.year || new Date().getUTCFullYear();
    const emp = await this.resolveEmployeeForLeave(workspaceId, actorId, dto.employeeId);
    const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    if (visible !== null && !visible.includes(emp.id)) {
      throw new ForbiddenException({ code: 'LEAVE_SCOPE_DENIED', message: 'You cannot encash leave outside your authorized scope.' });
    }
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'hrmsLeaveType', ids: [dto.leaveTypeId], field: 'leaveTypeId', extraWhere: { deletedAt: null } },
      ]);
    }
    const policies = await this.prisma.hrmsLeavePolicy.findMany({ where: { workspaceId, isActive: true, deletedAt: null } });
    const policy = matchLeavePolicy(policies, emp, dto.leaveTypeId);
    if (!policy?.encashmentEnabled) {
      throw new BadRequestException({ code: 'ENCASHMENT_NOT_ALLOWED', message: 'Encashment is not enabled on this leave policy.' });
    }

    const res = await this.prisma.$transaction(async (tx) => {
      const bal = await this.ensureBalanceTx(tx, workspaceId, emp, dto.leaveTypeId, year, policy, actorId);
      const available = calculateAvailableBalance(bal);
      if (dec(bal.encashed).plus(dec(dto.days)).greaterThan(dec(policy.maxEncashmentDays))) {
        throw new BadRequestException(`Encashment exceeds annual policy limit of ${policy.maxEncashmentDays} days.`);
      }
      if (dec(dto.days).greaterThan(dec(available))) {
        throw new BadRequestException(`Insufficient balance (${available}d available) for encashment.`);
      }
      const updated = await tx.hrmsLeaveBalance.update({
        where: { id: bal.id },
        data: { encashed: { increment: dto.days }, version: { increment: 1 } },
      });
      await tx.hrmsLeaveLedger.create({
        data: {
          workspaceId,
          employeeId: emp.id,
          leaveTypeId: dto.leaveTypeId,
          year,
          entryType: 'ENCASHMENT',
          deltaDays: dec(dto.days).negated(),
          balanceAfter: calculateAvailableBalance(updated),
          referenceType: 'ENCASHMENT',
          actorId,
          note: dto.note || `Leave encashment (${dto.days}d)`,
        },
      });
      return { ...updated, available: calculateAvailableBalance(updated) };
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: emp.id,
      category: 'LEAVE',
      action: 'LEAVE_ENCASHED',
      resourceType: 'hrms_leave_balance',
      resourceId: res.id,
      summary: `Encashed ${dto.days}d leave for ${emp.fullName}`,
    });
    return res;
  }

  // ======================== LEAVE REQUESTS & LIFECYCLE ========================

  async applyLeave(
    actorId: string,
    workspaceId: string,
    dto: ApplyHrmsLeaveDto,
    internalOpts?: { workplaceSelfService?: boolean },
  ) {
    const auth = internalOpts?.workplaceSelfService
      ? await this.access
          .assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'leave', {
            write: true,
            requiredAnyPermissions: [PermissionKey.HRMS_LEAVE_APPLY, PermissionKey.LEAVE_CREATE],
          })
          .then((res) => ({ scope: PermissionScope.OWN, isOwner: res.isOwner }))
      : await this.access.assertAnyAccess(
          actorId,
          workspaceId,
          [PermissionKey.HRMS_LEAVE_APPLY, PermissionKey.LEAVE_CREATE],
          { write: true, feature: 'hrms_leave' },
        );
    const { scope } = auth;
    await this.ensureDefaultLeaveSetup(workspaceId);

    const effectiveDto = internalOpts?.workplaceSelfService ? { ...dto, employeeId: undefined } : dto;
    const emp = await this.resolveEmployeeForLeave(workspaceId, actorId, effectiveDto.employeeId);
    if (effectiveDto.employeeId && emp.userId !== actorId) {
      if (scope === PermissionScope.OWN) {
        throw new ForbiddenException('You can only apply leave for your own employee record.');
      }
      const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
      if (visibleIds !== null && !visibleIds.includes(emp.id)) {
        throw new ForbiddenException('You cannot apply leave for an employee outside your authorized scope.');
      }
    }
    if (this.tenantSecurity && dto.documentIds?.length) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'hrmsEmployeeDocument', ids: dto.documentIds, field: 'documentIds' },
      ]);
    }

    const leaveType = await this.prisma.hrmsLeaveType.findFirst({
      where: {
        workspaceId,
        deletedAt: null,
        isActive: true,
        ...(dto.leaveTypeId
          ? { id: dto.leaveTypeId }
          : { code: (dto.leaveType || 'CASUAL').toUpperCase() === 'ANNUAL' ? { in: ['ANNUAL', 'EARNED'] } : (dto.leaveType || 'CASUAL').toUpperCase() }),
      },
    });
    if (!leaveType) {
      throw new NotFoundException({ code: 'LEAVE_TYPE_NOT_FOUND', message: 'Leave type is inactive or not configured.' });
    }

    const mode = (dto.durationMode || 'FULL_DAY').toUpperCase();
    if (mode === 'HALF_DAY' && !leaveType.allowHalfDay) {
      throw new BadRequestException(`${leaveType.name} does not permit half-day applications.`);
    }
    if (mode === 'HOURLY' && !leaveType.allowHourly) {
      throw new BadRequestException(`${leaveType.name} does not permit hourly leave applications.`);
    }

    const policies = await this.prisma.hrmsLeavePolicy.findMany({ where: { workspaceId, isActive: true, deletedAt: null } });
    const policy = matchLeavePolicy(policies, emp, leaveType.id, new Date(dto.startDate));

    if (emp.status === 'PROBATION' && policy && !policy.probationAllowed) {
      throw new BadRequestException({ code: 'PROBATION_LEAVE_RESTRICTED', message: `${leaveType.name} is restricted during probation.` });
    }
    if (policy && policy.probationWaitDays > 0 && emp.joiningDate) {
      const waitEnd = new Date(emp.joiningDate.getTime() + policy.probationWaitDays * 86_400_000);
      if (new Date(dto.startDate) < waitEnd) {
        throw new BadRequestException(`Minimum ${policy.probationWaitDays} days since joining required for ${leaveType.name}.`);
      }
    }

    const yearStart = new Date(dto.startDate).getUTCFullYear();
    const yearEnd = new Date(dto.endDate).getUTCFullYear();
    const holCtx = await this.getHolidayContextForEmployee(workspaceId, emp, [...new Set([yearStart, yearEnd])]);
    const tz = resolveTimeZone(dto.timezone || holCtx.timeZone);
    const startKey = formatDateKeyInTz(dto.startDate, tz);
    const endKey = formatDateKeyInTz(dto.endDate, tz);

    if (policy && policy.noticeDaysRequired > 0) {
      const todayKey = formatDateKeyInTz(new Date(), tz);
      const daysNotice = Math.round(
        (dateKeyToUtcDate(startKey).getTime() - dateKeyToUtcDate(todayKey).getTime()) / 86_400_000,
      );
      if (daysNotice < policy.noticeDaysRequired) {
        throw new BadRequestException(`${leaveType.name} requires at least ${policy.noticeDaysRequired} day(s) advance notice.`);
      }
    }

    // Fetch existing requests for this employee (+/- 3 days) to detect overlaps & adjacent sandwich borders
    const startDateUtc = dateKeyToUtcDate(startKey);
    const endDateUtc = dateKeyToUtcDate(endKey);
    const [ownOverlaps, nearbyLeaves, teamOverlaps] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where: {
          workspaceId,
          employeeId: emp.id,
          status: { in: ['PENDING', 'APPROVED'] },
          startDate: { lte: endDateUtc },
          endDate: { gte: startDateUtc },
        },
      }),
      leaveType.sandwichRuleEnabled
        ? this.prisma.leaveRequest.findMany({
            where: {
              workspaceId,
              employeeId: emp.id,
              status: { in: ['PENDING', 'APPROVED'] },
              startDate: { lte: new Date(endDateUtc.getTime() + 4 * 86_400_000) },
              endDate: { gte: new Date(startDateUtc.getTime() - 4 * 86_400_000) },
            },
          })
        : Promise.resolve([]),
      this.prisma.leaveRequest.findMany({
        where: {
          workspaceId,
          employeeId: { not: emp.id },
          status: { in: ['PENDING', 'APPROVED'] },
          startDate: { lte: endDateUtc },
          endDate: { gte: startDateUtc },
          ...(emp.departmentId ? { employee: { departmentId: emp.departmentId } } : {}),
        },
        include: { employee: { select: { id: true, fullName: true } } },
        take: 10,
      }),
    ]);

    if (ownOverlaps.length > 0) {
      // Allow multiple hourly leaves on the same date ONLY if HH:mm time windows do NOT overlap
      const conflictSame = ownOverlaps.some((o) => {
        if (o.durationMode !== 'HOURLY' || mode !== 'HOURLY') return true;
        if (!o.startTime || !o.endTime || !dto.startTime || !dto.endTime) return true;
        const s1 = parseHhMmMinutes(o.startTime);
        const e1 = parseHhMmMinutes(o.endTime);
        const s2 = parseHhMmMinutes(dto.startTime);
        const e2 = parseHhMmMinutes(dto.endTime);
        if (!Number.isFinite(s1) || !Number.isFinite(e1) || !Number.isFinite(s2) || !Number.isFinite(e2)) return true;
        return s1 < e2 && s2 < e1;
      });
      if (conflictSame) {
        throw new BadRequestException({
          code: 'LEAVE_OVERLAP',
          message: 'Employee already has a pending or approved leave overlapping these dates/times.',
        });
      }
    }

    const existingAttendancePunches =
      typeof (this.prisma.attendanceRecord as any)?.findMany === 'function'
        ? await this.prisma.attendanceRecord
            .findMany({
              where: {
                workspaceId,
                employeeId: emp.id,
                date: { gte: startDateUtc, lte: endDateUtc },
                OR: [{ checkInAt: { not: null } }, { workMinutes: { gt: 0 } }],
              },
              select: { id: true, date: true, workMinutes: true, status: true, checkInAt: true, checkOutAt: true },
            })
            .catch(() => [])
        : [];

    const lockedPeriodOverlap =
      typeof (this.prisma as any).hrmsAttendancePeriod?.findFirst === 'function'
        ? await (this.prisma as any).hrmsAttendancePeriod
            .findFirst({
              where: {
                workspaceId,
                status: 'LOCKED',
                periodStart: { lte: endDateUtc },
                periodEnd: { gte: startDateUtc },
              },
              select: { id: true, periodKey: true },
            })
            .catch(() => null)
        : null;

    const adjacentLeaveKeys = new Set<string>();
    for (const nl of nearbyLeaves) {
      for (const k of eachDateKey(nl.startDate.toISOString().slice(0, 10), nl.endDate.toISOString().slice(0, 10))) {
        adjacentLeaveKeys.add(k);
      }
    }

    const breakdown = calculateLeaveBreakdown({
      startDateKey: startKey,
      endDateKey: endKey,
      durationMode: mode,
      halfDaySlot: dto.halfDaySlot,
      startTime: dto.startTime,
      endTime: dto.endTime,
      dailyWorkHours: holCtx.dailyWorkHours,
      leaveTypeId: leaveType.id,
      holidayKeys: holCtx.holidayKeys,
      weeklyOffDays: holCtx.weeklyOffDays,
      includeHolidaysInCount: leaveType.includeHolidaysInCount,
      includeWeeklyOffsInCount: leaveType.includeWeeklyOffsInCount,
      sandwichRuleEnabled: leaveType.sandwichRuleEnabled,
      adjacentLeaveKeys,
      blackoutRanges: holCtx.blackoutRanges,
    });

    if (!breakdown.valid) {
      throw new BadRequestException({ code: 'LEAVE_VALIDATION_FAILED', message: breakdown.errors[0], details: breakdown });
    }
    if (
      breakdown.blackoutHits.some((b) => b.enforcement === 'REQUIRE_OVERRIDE') &&
      !dto.bypassBlackoutOverride
    ) {
      throw new BadRequestException({
        code: 'BLACKOUT_OVERRIDE_REQUIRED',
        message: `Dates overlap restricted blackout period (${breakdown.blackoutHits.map((b) => b.name).join(', ')}). Confirm override to submit for exception approval.`,
        blackoutHits: breakdown.blackoutHits,
      });
    }
    if (policy?.maxConsecutiveDays != null && dec(breakdown.totalDays).greaterThan(dec(policy.maxConsecutiveDays))) {
      throw new BadRequestException(`Requested duration (${breakdown.totalDays}d) exceeds max consecutive limit of ${policy.maxConsecutiveDays} days.`);
    }
    if (
      leaveType.requiresDocument &&
      (leaveType.documentRequiredAfterDays == null || dec(breakdown.totalDays).greaterThanOrEqualTo(dec(leaveType.documentRequiredAfterDays))) &&
      (!dto.documentIds || dto.documentIds.length === 0)
    ) {
      throw new BadRequestException({
        code: 'SUPPORTING_DOCUMENT_REQUIRED',
        message: `${leaveType.name} requires a supporting document when requesting ${leaveType.documentRequiredAfterDays ?? 1}+ day(s).`,
      });
    }

    const attendanceConflicts = existingAttendancePunches.map((p: any) => ({
      attendanceRecordId: p.id,
      dateKey: new Date(p.date).toISOString().slice(0, 10),
      status: p.status,
      workMinutes: p.workMinutes || 0,
    }));

    const overlapWarning = {
      overlappingColleagues: teamOverlaps.map((o) => ({
        employeeId: o.employeeId,
        fullName: o.employee?.fullName || 'Colleague',
        status: o.status,
        startDate: o.startDate.toISOString().slice(0, 10),
        endDate: o.endDate.toISOString().slice(0, 10),
      })),
      blackoutOverride: breakdown.blackoutHits.filter((b) => b.enforcement === 'REQUIRE_OVERRIDE'),
      attendanceConflicts,
      payrollPeriodLocked: Boolean(lockedPeriodOverlap),
    };

    // Transactional concurrency-safe balance hold + leave request creation
    const createdLeave = await this.prisma.$transaction(async (tx) => {
      const bal = await this.ensureBalanceTx(tx, workspaceId, emp, leaveType.id, yearStart, policy, actorId);
      const available = calculateAvailableBalance(bal);
      const floorDec = leaveType.negativeBalanceAllowed ? dec(leaveType.maxNegativeBalance).abs().negated() : dec(0);
      if (dec(available).minus(dec(breakdown.totalDays)).lessThan(floorDec)) {
        throw new BadRequestException({
          code: 'INSUFFICIENT_LEAVE_BALANCE',
          message: `Insufficient ${leaveType.name} balance. Available: ${available}d, Requested: ${breakdown.totalDays}d.`,
          available,
          requested: breakdown.totalDays,
        });
      }

      const leave = await tx.leaveRequest.create({
        data: {
          workspaceId,
          employeeId: emp.id,
          userId: emp.userId || null,
          leaveType: leaveType.code,
          leaveTypeId: leaveType.id,
          startDate: startDateUtc,
          endDate: endDateUtc,
          durationMode: mode,
          halfDaySlot: mode === 'HALF_DAY' ? dto.halfDaySlot || 'FIRST_HALF' : null,
          startTime: mode === 'HOURLY' ? dto.startTime || null : null,
          endTime: mode === 'HOURLY' ? dto.endTime || null : null,
          totalHours: breakdown.totalHours,
          totalDays: breakdown.totalDays,
          workingDaysCount: breakdown.workingDaysCount,
          sandwichDaysCount: breakdown.sandwichDaysCount,
          holidayDaysCount: breakdown.holidayDaysCount,
          weeklyOffDaysCount: breakdown.weeklyOffDaysCount,
          reason: dto.reason?.trim() || null,
          documentIds: dto.documentIds?.length ? (dto.documentIds as Prisma.InputJsonValue) : Prisma.DbNull,
          timezone: tz,
          overlapWarning: overlapWarning as Prisma.InputJsonValue,
          conflictStatus: attendanceConflicts.length > 0 ? 'CONFLICT_DETECTED' : 'NONE',
          payrollPeriodLocked: Boolean(lockedPeriodOverlap),
          status: 'PENDING',
        },
        include: { employee: true, leaveTypeConfig: true },
      });

      const updatedBal = await tx.hrmsLeaveBalance.update({
        where: { id: bal.id },
        data: { pending: { increment: breakdown.totalDays }, version: { increment: 1 } },
      });

      await tx.hrmsLeaveLedger.create({
        data: {
          workspaceId,
          employeeId: emp.id,
          leaveTypeId: leaveType.id,
          year: yearStart,
          entryType: 'DEBIT_HOLD',
          deltaDays: -breakdown.totalDays,
          balanceAfter: calculateAvailableBalance(updatedBal),
          referenceType: 'LEAVE_REQUEST',
          referenceId: leave.id,
          idempotencyKey: `hold:${leave.id}`,
          actorId,
          note: `Hold for ${leaveType.code} (${startKey} to ${endKey})`,
        },
      });

      return leave;
    });

    // Submit into centralized Approval Engine (if workflow or conditional chain applies)
    const approvalReq = await this.submitLeaveToApprovalEngine(actorId, workspaceId, createdLeave, emp, policy, leaveType);
    if (approvalReq) {
      await this.prisma.leaveRequest.update({
        where: { id: createdLeave.id },
        data: { approvalRequestId: approvalReq.id },
      });
      if (approvalReq.status === 'APPROVED') {
        await this.reconcileApprovedLeave(createdLeave.id, 'APPROVED', actorId, 'Auto-approved by policy.');
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: emp.id,
      category: 'LEAVE',
      action: 'LEAVE_REQUESTED',
      resourceType: 'leave_request',
      resourceId: createdLeave.id,
      summary: `${emp.fullName} requested ${breakdown.totalDays}d ${leaveType.name} (${startKey}..${endKey})`,
      metadata: { approvalRequestId: approvalReq?.id || null, breakdown },
    });

    await this.notifications
      ?.dispatch({
        eventKey: 'leave.requested',
        workspaceId,
        actorId,
        targetUserId: emp.userId || actorId,
        resourceType: 'LEAVE',
        resourceId: createdLeave.id,
        departmentId: emp.departmentId || null,
        variables: {
          user_name: emp.fullName,
          employee_name: emp.fullName,
          leave_type: leaveType.name,
          date_range: `${startKey} to ${endKey}`,
          start_date: startKey,
          end_date: endKey,
          total_days: breakdown.totalDays,
        },
      })
      .catch(() => null);

    await this.outbox
      ?.recordEvent({
        eventType: 'hrms.leave.submitted',
        workspaceId,
        actorId,
        resourceType: 'leave_request',
        resourceId: createdLeave.id,
        data: {
          employeeId: emp.id,
          leaveType: leaveType.code,
          totalDays: breakdown.totalDays,
          startDate: startKey,
          endDate: endKey,
          hasAttendanceConflict: attendanceConflicts.length > 0,
          payrollPeriodLocked: Boolean(lockedPeriodOverlap),
        },
      })
      ?.catch(() => null);

    if (attendanceConflicts.length > 0) {
      await this.outbox
        ?.recordEvent({
          eventType: 'hrms.leave.conflict_detected',
          workspaceId,
          actorId,
          resourceType: 'leave_request',
          resourceId: createdLeave.id,
          data: { employeeId: emp.id, leaveType: leaveType.code, attendanceConflicts },
        })
        ?.catch(() => null);
    }

    return this.prisma.leaveRequest.findUnique({
      where: { id: createdLeave.id },
      include: { employee: true, leaveTypeConfig: true },
    });
  }

  private async submitLeaveToApprovalEngine(
    actorId: string,
    workspaceId: string,
    leave: any,
    emp: any,
    policy: any,
    leaveType: any,
  ) {
    try {
      const settings = await this.prisma.approvalSettings.findUnique({ where: { workspaceId } });
      if (settings && !settings.enabled) return null;

      let selection: any = null;
      if (policy?.approvalWorkflowId) {
        const wf = await this.prisma.approvalWorkflow.findFirst({
          where: { id: policy.approvalWorkflowId, workspaceId, isActive: true, archivedAt: null },
        });
        if (wf?.definition) {
          selection = {
            definition: wf.definition,
            name: wf.name,
            workflowId: wf.id,
            versionId: null,
            version: wf.publishedVersion || 1,
            outcome: 'MATCHED',
            reason: 'Matched leave policy workflow',
            evaluations: [],
          };
        }
      }

      if (!selection) {
        const definition = buildConditionalApprovalDefinition({
          chainConfig: (policy?.approvalChainConfig as ApprovalChainRuleConfig) || null,
          leaveTypeCode: leaveType.code,
          totalDays: leave.totalDays,
          categoryId: emp.categoryId,
          departmentId: emp.departmentId,
          hasApproverCandidates: {
            reportingManager: Boolean(emp.reportingManagerId || emp.primaryManagerEmployeeId),
            departmentHead: Boolean(emp.department?.managerId),
          },
          entityType: 'HRMS_LEAVE',
          entityId: leave.id,
          allowDelegation: true,
        });
        selection = {
          definition,
          name: `${leaveType.name} Approval`,
          workflowId: null,
          versionId: null,
          version: 1,
          outcome: 'DEFAULT',
          reason: 'HRMS conditional leave approval chain',
          evaluations: [],
        };
      }

      return await this.approvalEngine.submit(actorId, {
        workspaceId,
        checkpoint: 'STATUS',
        checkpointKey: `leave:${leave.id}`,
        module: 'HRMS',
        entityType: 'HRMS_LEAVE',
        entityId: leave.id,
        departmentId: emp.departmentId || null,
        title: `Leave: ${emp.fullName} — ${leaveType.name} (${leave.totalDays}d)`,
        remarks: leave.reason || null,
        idempotencyKey: `hrms_leave:${leave.id}`,
        pendingChange: {
          type: 'HRMS_WORKFORCE',
          entityType: 'HRMS_LEAVE',
          entityId: leave.id,
        },
        selection,
        skipReadiness: true,
      });
    } catch {
      // Fall back gracefully if workspace has no ApprovalSettings/APPROVAL_SUBMIT permission so direct HR leave review still works
      return null;
    }
  }

  /** Idempotent approval outcome reconciler: updates balance ledger & attendance records atomically. */
  async reconcileApprovedLeave(
    leaveId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    actorId: string | null,
    comment?: string | null,
  ) {
    const leave = await this.prisma.leaveRequest.findUnique({
      where: { id: leaveId },
      include: { employee: { include: { branch: true } }, leaveTypeConfig: true },
    });
    if (!leave) return null;
    if (leave.status === outcome) return leave;

    const year = leave.startDate.getUTCFullYear();
    const ltId = leave.leaveTypeId;

    await this.prisma.$transaction(async (tx) => {
      if (ltId) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hrms_lb:${leave.workspaceId}:${leave.employeeId}:${ltId}:${year}`}))`;
        const bal = await tx.hrmsLeaveBalance.findUnique({
          where: {
            workspaceId_employeeId_leaveTypeId_year: {
              workspaceId: leave.workspaceId,
              employeeId: leave.employeeId,
              leaveTypeId: ltId,
              year,
            },
          },
        });

        if (bal) {
          const leaveTotalDec = dec(leave.totalDays);
          if (outcome === 'APPROVED' && leave.status === 'PENDING') {
            const idem = `final:${leave.id}`;
            const exists = await tx.hrmsLeaveLedger.findUnique({
              where: { workspaceId_idempotencyKey: { workspaceId: leave.workspaceId, idempotencyKey: idem } },
            });
            if (!exists) {
              const updatedBal = await tx.hrmsLeaveBalance.update({
                where: { id: bal.id },
                data: {
                  pending: Prisma.Decimal.max(dec(0), dec(bal.pending).minus(leaveTotalDec)),
                  used: { increment: leaveTotalDec },
                  version: { increment: 1 },
                },
              });
              await tx.hrmsLeaveLedger.create({
                data: {
                  workspaceId: leave.workspaceId,
                  employeeId: leave.employeeId,
                  leaveTypeId: ltId,
                  year,
                  entryType: 'DEBIT_FINAL',
                  deltaDays: 0, // Pending hold already deducted available balance
                  balanceAfter: calculateAvailableBalance(updatedBal),
                  referenceType: 'LEAVE_REQUEST',
                  referenceId: leave.id,
                  idempotencyKey: idem,
                  actorId: actorId || null,
                  note: `Approved ${leave.leaveType} (${leave.totalDays}d converted from pending hold to used)`,
                },
              });
            }
          } else if (outcome === 'REJECTED' || outcome === 'CANCELLED') {
            const wasApproved = leave.status === 'APPROVED';
            const idem = `release:${outcome}:${leave.id}`;
            const exists = await tx.hrmsLeaveLedger.findUnique({
              where: { workspaceId_idempotencyKey: { workspaceId: leave.workspaceId, idempotencyKey: idem } },
            });
            if (!exists) {
              const updatedBal = await tx.hrmsLeaveBalance.update({
                where: { id: bal.id },
                data: {
                  pending: wasApproved ? bal.pending : Prisma.Decimal.max(dec(0), dec(bal.pending).minus(leaveTotalDec)),
                  used: wasApproved ? Prisma.Decimal.max(dec(0), dec(bal.used).minus(leaveTotalDec)) : bal.used,
                  version: { increment: 1 },
                },
              });
              await tx.hrmsLeaveLedger.create({
                data: {
                  workspaceId: leave.workspaceId,
                  employeeId: leave.employeeId,
                  leaveTypeId: ltId,
                  year,
                  entryType: wasApproved ? 'REVERSAL' : 'RELEASE_HOLD',
                  deltaDays: leave.totalDays,
                  balanceAfter: calculateAvailableBalance(updatedBal),
                  referenceType: 'LEAVE_REQUEST',
                  referenceId: leave.id,
                  idempotencyKey: idem,
                  actorId: actorId || null,
                  note: `${outcome === 'REJECTED' ? 'Rejected' : 'Cancelled'} leave credit restored (+${leave.totalDays}d)`,
                },
              });
            }
          }
        }
      }

      await tx.leaveRequest.update({
        where: { id: leave.id },
        data: {
          status: outcome,
          reviewedById: actorId || leave.reviewedById,
          reviewedAt: new Date(),
          reviewComment: comment ?? leave.reviewComment,
          ...(outcome === 'CANCELLED' ? { cancelledAt: new Date(), cancelledById: actorId, cancellationReason: comment || null } : {}),
        },
      });
    });

    // Reconcile AttendanceRecord & Shift Roster entries outside lock cleanly without overwriting raw punches or frozen snapshots
    const days = eachDateKey(leave.startDate.toISOString().slice(0, 10), leave.endDate.toISOString().slice(0, 10));
    const leaveMode = (leave.durationMode || 'FULL_DAY').toUpperCase();
    const lockedPeriodsCoveringLeave =
      typeof (this.prisma as any).hrmsAttendancePeriod?.findMany === 'function'
        ? await (this.prisma as any).hrmsAttendancePeriod
            .findMany({
              where: {
                workspaceId: leave.workspaceId,
                status: 'LOCKED',
                periodStart: { lte: leave.endDate },
                periodEnd: { gte: leave.startDate },
              },
              select: { id: true, periodKey: true, periodStart: true, periodEnd: true },
            })
            .catch(() => [])
        : [];
    const lockedRecordDates = new Set(
      (
        await this.prisma.attendanceRecord
          .findMany({
            where: {
              workspaceId: leave.workspaceId,
              employeeId: leave.employeeId,
              date: { gte: leave.startDate, lte: leave.endDate },
              OR: [{ payrollLockedAt: { not: null } }, { periodLockedAt: { not: null } }],
            },
            select: { date: true },
          })
          .catch(() => [])
      ).map((r: any) => new Date(r.date).toISOString().slice(0, 10)),
    );
    const isDayLocked = (dk: string) => {
      if (lockedRecordDates.has(dk)) return true;
      const dt = dateKeyToUtcDate(dk).getTime();
      return lockedPeriodsCoveringLeave.some(
        (p: any) => dt >= new Date(p.periodStart).getTime() && dt <= new Date(p.periodEnd).getTime(),
      );
    };
    const hasAnyLockedDay = days.some((dk) => isDayLocked(dk));

    if (outcome === 'APPROVED') {
      const units = resolveLeaveDurationUnits({
        durationMode: leaveMode,
        totalHours: (leave as any).totalHours,
        startTime: leave.startTime,
        endTime: leave.endTime,
        standardDailyHours: 8,
      });
      const leaveMins = Math.round(dec(units).times(resolveShiftDailyMinutes(null, 8)).toNumber());
      const isPaidLeave = leave.leaveTypeConfig ? leave.leaveTypeConfig.isPaid : leave.leaveType !== 'UNPAID';

      for (const dk of days) {
        const dt = dateKeyToUtcDate(dk);
        const dayLocked = isDayLocked(dk);
        if (!dayLocked && leaveMode === 'FULL_DAY') {
          await this.prisma.hrmsShiftRosterEntry.upsert({
            where: {
              workspaceId_employeeId_date: { workspaceId: leave.workspaceId, employeeId: leave.employeeId, date: dt },
            },
            create: {
              workspaceId: leave.workspaceId,
              employeeId: leave.employeeId,
              date: dt,
              status: 'LEAVE',
              notes: `Approved ${leave.leaveType}`,
              updatedById: actorId || null,
            },
            update: { status: 'LEAVE', updatedById: actorId || null },
          });
        }
        if (this.attendanceReconciliation) {
          await this.attendanceReconciliation.recalculateEmployeeDay(leave.workspaceId, leave.employeeId, dk, {
            actorId,
            createIfMissing: !dayLocked,
            reason: `Approved ${leave.leaveType}`,
          });
        } else if (!dayLocked) {
          await this.prisma.attendanceRecord.upsert({
            where: {
              workspaceId_employeeId_date: { workspaceId: leave.workspaceId, employeeId: leave.employeeId, date: dt },
            },
            create: {
              workspaceId: leave.workspaceId,
              employeeId: leave.employeeId,
              userId: leave.userId || null,
              date: dt,
              status: leaveMode === 'HALF_DAY' ? 'HALF_DAY' : leaveMode === 'HOURLY' ? 'PRESENT' : 'ON_LEAVE',
              paidLeaveMinutes: isPaidLeave ? leaveMins : 0,
              unpaidLeaveMinutes: isPaidLeave ? 0 : leaveMins,
              source: 'LEAVE_SYNC',
              reconciledLeaveId: leave.id,
              notes: `Approved ${leave.leaveType}`,
            },
            update: {
              status: leaveMode === 'HALF_DAY' ? 'HALF_DAY' : leaveMode === 'HOURLY' ? 'PRESENT' : 'ON_LEAVE',
              paidLeaveMinutes: isPaidLeave ? leaveMins : 0,
              unpaidLeaveMinutes: isPaidLeave ? 0 : leaveMins,
              source: 'LEAVE_SYNC',
              reconciledLeaveId: leave.id,
            },
          });
        }
      }
    } else {
      for (const dk of days) {
        const dt = dateKeyToUtcDate(dk);
        const dayLocked = isDayLocked(dk);
        if (!dayLocked) {
          await this.prisma.hrmsShiftRosterEntry
            .updateMany({
              where: { workspaceId: leave.workspaceId, employeeId: leave.employeeId, date: dt, status: 'LEAVE' },
              data: { status: 'SCHEDULED', updatedById: actorId || null },
            })
            .catch(() => null);
        }
        if (this.attendanceReconciliation) {
          await this.attendanceReconciliation.recalculateEmployeeDay(leave.workspaceId, leave.employeeId, dk, {
            actorId,
            reason: `Leave ${outcome.toLowerCase()} (${leave.leaveType})`,
          });
        } else if (!dayLocked) {
          await this.prisma.attendanceRecord.deleteMany({
            where: {
              workspaceId: leave.workspaceId,
              employeeId: leave.employeeId,
              date: dt,
              reconciledLeaveId: leave.id,
              source: 'LEAVE_SYNC',
              rawCheckInAt: null,
            },
          });
        }
      }
    }

    if (hasAnyLockedDay) {
      await this.prisma.leaveRequest
        .update({ where: { id: leave.id }, data: { payrollPeriodLocked: true } })
        .catch(() => null);
    }

    if (leave.userId) {
      await this.notifications
        ?.dispatch({
          eventKey: 'leave.decided',
          workspaceId: leave.workspaceId,
          actorId: actorId || leave.userId,
          targetUserId: leave.userId,
          recipientUserIds: [leave.userId],
          resourceType: 'LEAVE',
          resourceId: leave.id,
          variables: {
            leave_type: leave.leaveType,
            decision_status: outcome,
            decision_reason: comment || '',
          },
        })
        .catch(() => null);
    }

    await this.audit.log({
      workspaceId: leave.workspaceId,
      actorId,
      employeeId: leave.employeeId,
      category: 'LEAVE',
      action: `LEAVE_${outcome}`,
      resourceType: 'leave_request',
      resourceId: leave.id,
      summary: `Leave ${leave.leaveType} (${leave.totalDays}d) marked ${outcome}`,
    });

    await this.outbox
      ?.recordEvent({
        eventType: 'hrms.leave.decided',
        workspaceId: leave.workspaceId,
        actorId: actorId || undefined,
        resourceType: 'leave_request',
        resourceId: leave.id,
        data: {
          employeeId: leave.employeeId,
          leaveType: leave.leaveType,
          outcome,
          totalDays: leave.totalDays,
          payrollPeriodLocked: hasAnyLockedDay,
        },
      })
      ?.catch(() => null);

    return this.prisma.leaveRequest.findUnique({ where: { id: leave.id }, include: { employee: true, leaveTypeConfig: true } });
  }

  async listLeaveRequests(
    actorId: string,
    workspaceId: string,
    query: { status?: string; employeeId?: string; departmentId?: string; leaveType?: string; from?: string; to?: string },
  ) {
    const { scope } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_VIEW, PermissionKey.LEAVE_VIEW],
      { feature: 'hrms_leave', allowSelfServiceWhenRestricted: true },
    );
    const visibleEmpIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (query.employeeId && visibleEmpIds !== null && !visibleEmpIds.includes(query.employeeId)) {
      throw new ForbiddenException('You cannot view leave requests outside your authorized scope.');
    }

    return this.prisma.leaveRequest.findMany({
      where: {
        workspaceId,
        ...(query.employeeId ? { employeeId: query.employeeId } : visibleEmpIds !== null ? { employeeId: { in: visibleEmpIds } } : {}),
        ...(query.status && query.status !== 'ALL' ? { status: query.status } : {}),
        ...(query.leaveType ? { leaveType: query.leaveType } : {}),
        ...(query.departmentId ? { employee: { departmentId: query.departmentId } } : {}),
        ...(query.from ? { endDate: { gte: dateKeyToUtcDate(query.from.slice(0, 10)) } } : {}),
        ...(query.to ? { startDate: { lte: dateKeyToUtcDate(query.to.slice(0, 10)) } } : {}),
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            designation: true,
            department: { select: { id: true, name: true } },
            branch: { select: { id: true, name: true } },
          },
        },
        leaveTypeConfig: true,
        extendedFrom: { select: { id: true, startDate: true, endDate: true, totalDays: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async decideLeave(actorId: string, workspaceId: string, leaveId: string, decision: 'APPROVE' | 'REJECT', comment?: string) {
    const perm = decision === 'APPROVE' ? [PermissionKey.HRMS_LEAVE_APPROVE, PermissionKey.LEAVE_APPROVE] : [PermissionKey.HRMS_LEAVE_APPROVE, PermissionKey.LEAVE_REJECT];
    const { scope } = await this.access.assertAnyAccess(actorId, workspaceId, perm, {
      write: true,
      feature: 'hrms_leave',
    });

    const leave = await this.prisma.leaveRequest.findFirst({
      where: { id: leaveId, workspaceId },
      include: { employee: { select: { userId: true } } },
    });
    if (!leave) throw new NotFoundException('Leave request not found.');
    if (leave.employee?.userId === actorId) {
      throw new ForbiddenException({
        code: 'SELF_APPROVAL_DISALLOWED',
        message: 'Maker-checker policy prevents approving or rejecting your own leave request.',
      });
    }
    const visibleEmpIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visibleEmpIds !== null && !visibleEmpIds.includes(leave.employeeId)) {
      throw new ForbiddenException('You do not have authority to decide this leave request.');
    }
    if (leave.status !== 'PENDING') {
      throw new BadRequestException(`Leave request is already ${leave.status}.`);
    }

    await assertNotRequestMaker(
      this.prisma,
      actorId,
      { workspaceId, userId: leave.userId, approvalRequestId: leave.approvalRequestId },
      'Maker-checker policy prevents deciding a leave request that you submitted.',
    );

    // The approval engine has the final word: its refusals are never overridden here.
    const linked = await decideLinkedApproval(
      { prisma: this.prisma, engine: this.approvalEngine },
      { actorId, workspaceId, approvalRequestId: leave.approvalRequestId, decision, comment },
    );
    if (linked.outcome === 'IN_REVIEW') {
      // This level is approved, the next one still has to decide: the leave stays pending.
      return this.prisma.leaveRequest.findFirst({ where: { id: leave.id, workspaceId } });
    }

    return this.reconcileApprovedLeave(leave.id, decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', actorId, comment);
  }

  async cancelLeave(
    actorId: string,
    workspaceId: string,
    leaveId: string,
    reason?: string,
    internalOpts?: { workplaceSelfService?: boolean },
  ) {
    const { scope } = internalOpts?.workplaceSelfService
      ? await this.access
          .assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'leave', {
            write: true,
            requiredAnyPermissions: [
              PermissionKey.HRMS_LEAVE_APPLY,
              PermissionKey.LEAVE_CREATE,
              PermissionKey.LEAVE_EDIT,
              PermissionKey.HRMS_LEAVE_MANAGE,
            ],
          })
          .then(() => ({ scope: PermissionScope.OWN }))
      : await this.access.assertAnyAccess(
          actorId,
          workspaceId,
          [PermissionKey.HRMS_LEAVE_APPLY, PermissionKey.LEAVE_EDIT, PermissionKey.HRMS_LEAVE_MANAGE],
          { write: true, feature: 'hrms_leave' },
        );
    const leave = await this.prisma.leaveRequest.findFirst({ where: { id: leaveId, workspaceId } });
    if (!leave) throw new NotFoundException('Leave request not found.');

    if (internalOpts?.workplaceSelfService) {
      const me = await this.access.resolveActorEmployee(actorId, workspaceId);
      if (leave.userId !== actorId && (!me || leave.employeeId !== me.id)) {
        throw new ForbiddenException('You cannot cancel this leave request.');
      }
    } else {
      const visibleEmpIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
      if (leave.userId !== actorId && visibleEmpIds !== null && !visibleEmpIds.includes(leave.employeeId)) {
        throw new ForbiddenException('You cannot cancel this leave request.');
      }
    }
    if (!['PENDING', 'APPROVED'].includes(leave.status)) {
      throw new BadRequestException(`Cannot cancel a ${leave.status} leave request.`);
    }

    if (leave.approvalRequestId) {
      await this.approvalEngine.withdraw(actorId, leave.approvalRequestId, reason || 'Leave cancelled').catch(() => null);
    }
    return this.reconcileApprovedLeave(leave.id, 'CANCELLED', actorId, reason);
  }

  async extendLeave(actorId: string, workspaceId: string, leaveId: string, dto: ExtendHrmsLeaveDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_APPLY, PermissionKey.LEAVE_CREATE],
      { write: true, feature: 'hrms_leave' },
    );
    const base = await this.prisma.leaveRequest.findFirst({
      where: { id: leaveId, workspaceId },
      include: { employee: { include: { branch: true } } },
    });
    if (!base) throw new NotFoundException('Original leave request not found.');
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    if (auth.scope === PermissionScope.OWN) {
      if (!actorEmp || base.employeeId !== actorEmp.id) {
        throw new ForbiddenException('You can only extend your own leave request.');
      }
    } else {
      const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (visibleIds !== null && !visibleIds.includes(base.employeeId)) {
        throw new ForbiddenException('You cannot extend a leave request outside your authorized scope.');
      }
    }
    if (!['PENDING', 'APPROVED'].includes(base.status)) {
      throw new BadRequestException('Only pending or approved leaves can be extended.');
    }
    const newEnd = dateKeyToUtcDate(dto.newEndDate.slice(0, 10));
    if (newEnd <= base.endDate) {
      throw new BadRequestException('Extended end date must be after the original end date.');
    }
    const nextStart = new Date(base.endDate.getTime() + 86_400_000);

    const ext = await this.applyLeave(actorId, workspaceId, {
      employeeId: base.employeeId,
      leaveTypeId: base.leaveTypeId || undefined,
      leaveType: base.leaveType,
      startDate: nextStart.toISOString(),
      endDate: newEnd.toISOString(),
      durationMode: 'FULL_DAY',
      reason: dto.reason || `Extension of leave ${base.id}`,
    });

    if (ext) {
      await this.prisma.leaveRequest.update({
        where: { id: ext.id },
        data: { extendedFromId: base.id },
      });
    }
    return this.prisma.leaveRequest.findUnique({ where: { id: ext!.id }, include: { employee: true, leaveTypeConfig: true, extendedFrom: true } });
  }

  async getTeamCalendar(
    actorId: string,
    workspaceId: string,
    query: { from?: string; to?: string; departmentId?: string; branchId?: string },
  ) {
    const { scope } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_VIEW, PermissionKey.LEAVE_VIEW],
      { feature: 'hrms_leave', allowSelfServiceWhenRestricted: true },
    );
    const now = new Date();
    const fromDate = query.from ? dateKeyToUtcDate(query.from.slice(0, 10)) : dateKeyToUtcDate(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10));
    const toDate = query.to ? dateKeyToUtcDate(query.to.slice(0, 10)) : new Date(fromDate.getTime() + 31 * 86_400_000);
    const visibleEmpIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);

    const [leaves, holidays, blackouts] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where: {
          workspaceId,
          status: { in: ['PENDING', 'APPROVED'] },
          startDate: { lte: toDate },
          endDate: { gte: fromDate },
          ...(visibleEmpIds !== null ? { employeeId: { in: visibleEmpIds } } : {}),
          ...(query.departmentId || query.branchId
            ? {
                employee: {
                  ...(query.departmentId ? { departmentId: query.departmentId } : {}),
                  ...(query.branchId ? { branchId: query.branchId } : {}),
                },
              }
            : {}),
        },
        include: {
          employee: { select: { id: true, fullName: true, employeeCode: true, departmentId: true, branchId: true, department: { select: { name: true } } } },
          leaveTypeConfig: { select: { id: true, code: true, name: true, color: true } },
        },
        orderBy: { startDate: 'asc' },
      }),
      this.prisma.hrmsHoliday.findMany({
        where: { workspaceId, date: { gte: fromDate, lte: toDate } },
        include: { calendar: { select: { name: true, branchId: true, scopeType: true } } },
        orderBy: { date: 'asc' },
      }),
      this.prisma.hrmsBlackoutDate.findMany({
        where: { workspaceId, isActive: true, startDate: { lte: toDate }, endDate: { gte: fromDate } },
        orderBy: { startDate: 'asc' },
      }),
    ]);

    return {
      from: fromDate.toISOString().slice(0, 10),
      to: toDate.toISOString().slice(0, 10),
      leaves,
      holidays,
      blackouts,
    };
  }

  async exportCalendarIcs(actorId: string, workspaceId: string) {
    const cal = await this.getTeamCalendar(actorId, workspaceId, {});
    const events: Array<{ uid: string; title: string; description?: string; startDateKey: string; endDateKeyExclusive: string }> = [];

    for (const l of cal.leaves.filter((x) => x.status === 'APPROVED')) {
      const endEx = new Date(l.endDate.getTime() + 86_400_000).toISOString().slice(0, 10);
      events.push({
        uid: `hrms-leave-${l.id}@intellix.bot`,
        title: `${l.employee?.fullName || 'Employee'} — ${l.leaveTypeConfig?.name || l.leaveType}`,
        description: l.reason || undefined,
        startDateKey: l.startDate.toISOString().slice(0, 10),
        endDateKeyExclusive: endEx,
      });
    }
    for (const h of cal.holidays) {
      const endEx = new Date(h.date.getTime() + 86_400_000).toISOString().slice(0, 10);
      events.push({
        uid: `hrms-holiday-${h.id}@intellix.bot`,
        title: `Holiday: ${h.name}`,
        description: h.calendar?.name,
        startDateKey: h.date.toISOString().slice(0, 10),
        endDateKeyExclusive: endEx,
      });
    }
    return buildIcsCalendar('Intellix HRMS Leave & Holidays', events);
  }
}
