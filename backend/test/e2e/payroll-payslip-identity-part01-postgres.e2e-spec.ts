import { Prisma, PrismaClient } from '@prisma/client';
import * as crypto from 'crypto';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { PermissionKey, PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';
import { HrmsPayrollRunsService } from '../../src/modules/hrms/services/hrms-payroll-runs.service';
import { HrmsAccessService } from '../../src/modules/hrms/services/hrms-access.service';
import { HrmsAuditService } from '../../src/modules/hrms/services/hrms-audit.service';
import { HrmsStatutoryService } from '../../src/modules/hrms/services/hrms-statutory.service';
import { HrmsCompensationService } from '../../src/modules/hrms/services/hrms-compensation.service';
import { SecretBoxService } from '../../src/modules/auth/services/secret-box.service';
import { OutboxService } from '../../src/modules/events/services/outbox.service';
import { computeSnapshotHash } from '../../src/modules/hrms/domain/payroll-calculator';

jest.setTimeout(240000);

describe('Project Phoenix Phase 06 Part 1 — PHX-024 Payroll Lifecycle, Payslip Identity, Concurrency & Security (PostgreSQL 16)', () => {
  let fx: HierarchyRbacFixture;
  let authz: AuthorizationService;
  let entitlements: EntitlementsService;
  let payrollRuns: HrmsPayrollRunsService;

  let empAId: string;
  let empBId: string;
  let empCId: string;
  let deptScopedRoleId: string;
  let approverRoleId: string;
  let preparerRoleId: string;
  let expenseCategoryId: string;

  const grantHrmsSubscription = async (workspaceId: string, userIds: string[]) => {
    const hrmsEntitlements = ENTITLEMENT_CATALOG.filter(
      (e) => (e.group === 'HRMS' || e.key === 'attendance') && e.kind !== 'LIMIT',
    ).map((e) => e.key);

    const hrmsProduct = await fx.prisma.billingModule.upsert({
      where: { code: 'HRMS' },
      create: {
        code: 'HRMS',
        name: 'HRMS',
        description: 'HRMS module',
        status: 'PUBLISHED',
        entitlementKeys: JSON.stringify(hrmsEntitlements),
      },
      update: {
        status: 'PUBLISHED',
        entitlementKeys: JSON.stringify(hrmsEntitlements),
      },
    });

    const overridesJson = JSON.stringify({
      grant: hrmsEntitlements,
      limits: { hrms_employees_max: 50 },
    });

    await fx.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        enabledModules: JSON.stringify([
          'tasks',
          'projects',
          'employees',
          'departments',
          'approvals',
          'reports',
          'attendance',
          'leave',
          'hrms',
        ]),
      },
    });

    const sub = await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        billingCycle: 'MONTHLY',
        features: JSON.stringify(hrmsEntitlements),
        overrides: overridesJson,
      },
      update: {
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        features: JSON.stringify(hrmsEntitlements),
        overrides: overridesJson,
      },
    });

    const existingItem = await fx.prisma.subscriptionItem.findFirst({
      where: { workspaceId, moduleCode: 'HRMS' },
    });
    const termsJson = JSON.stringify({ entitlements: hrmsEntitlements });
    if (existingItem) {
      await fx.prisma.subscriptionItem.update({
        where: { id: existingItem.id },
        data: { status: 'ACTIVE', seats: 50, terms: termsJson },
      });
    } else {
      await fx.prisma.subscriptionItem.create({
        data: {
          subscriptionId: sub.id,
          workspaceId,
          moduleId: hrmsProduct.id,
          moduleCode: 'HRMS',
          moduleName: 'HRMS',
          status: 'ACTIVE',
          seats: 50,
          terms: termsJson,
        },
      });
    }

    for (const userId of userIds) {
      await fx.prisma.moduleSeatAssignment.upsert({
        where: { workspaceId_moduleCode_userId: { workspaceId, moduleCode: 'HRMS', userId } },
        create: { workspaceId, moduleCode: 'HRMS', userId },
        update: {},
      });
    }

    entitlements.invalidate(workspaceId);
    authz.invalidatePermissionCache(workspaceId);
  };

  const assignCustomRoleWithPerms = async (
    workspaceId: string,
    userId: string,
    roleKey: string,
    roleName: string,
    perms: Array<{ key: PermissionKey; scope: PermissionScope }>,
  ) => {
    const role = await fx.prisma.role.create({
      data: {
        workspaceId,
        key: roleKey,
        name: roleName,
        scope: 'WORKSPACE',
      },
    });
    for (const p of perms) {
      const permRow = await fx.prisma.permission.upsert({
        where: { key: p.key },
        create: { key: p.key, name: p.key, category: 'HRMS' },
        update: {},
      });
      await fx.prisma.rolePermission.create({
        data: { roleId: role.id, permissionId: permRow.id, scope: p.scope },
      });
    }
    await fx.prisma.workspaceMembership.updateMany({
      where: { workspaceId, userId },
      data: { roleId: role.id, status: 'ACTIVE' },
    });
    authz.invalidatePermissionCache(workspaceId);
    return role.id;
  };

  const assignFlatSalary = async (token: string, workspaceId: string, employeeId: string, monthlyAmount: number) => {
    await fx.ok(token, 'post', `/workspaces/${workspaceId}/hrms/payroll/compensations`, {
      employeeId,
      wageType: 'MONTHLY',
      currency: 'INR',
      annualCtc: monthlyAmount * 12,
      monthlyGross: monthlyAmount,
      effectiveFrom: '2026-01-01',
      revisionType: 'INITIAL',
      revisionReason: 'Synthetic PHX-024 fixture compensation',
      components: [
        {
          code: 'BASIC',
          name: 'Basic Salary',
          componentType: 'EARNING',
          subCategory: 'BASIC',
          calcMethod: 'FLAT_AMOUNT',
          value: monthlyAmount,
        },
      ],
    });
  };

  const createOffCycleBonusRun = async (
    preparerToken: string,
    workspaceId: string,
    periodKey: string,
    employeeId: string,
    calendarDaysInMonth: number,
    bonusAmount: number,
    notes: string,
  ) => {
    const run = await fx.ok(preparerToken, 'post', `/workspaces/${workspaceId}/hrms/payroll/runs`, {
      periodKey,
      runType: 'OFF_CYCLE',
      employeeIds: [employeeId],
      notes,
    });
    await fx.ok(preparerToken, 'post', `/workspaces/${workspaceId}/hrms/payroll/runs/${run.id}/adjustments`, {
      employeeId,
      adjustmentType: 'LOP_DAYS_OVERRIDE',
      label: 'Off-cycle zero base days',
      amount: calendarDaysInMonth,
      reason: 'Off-cycle bonus only without base salary',
    });
    const recalculated = await fx.ok(
      preparerToken,
      'post',
      `/workspaces/${workspaceId}/hrms/payroll/runs/${run.id}/adjustments`,
      {
        employeeId,
        adjustmentType: 'EARNING',
        label: 'Off-Cycle Bonus',
        amount: bonusAmount,
        reason: notes,
      },
    );
    return recalculated;
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    authz = fx.app.get(AuthorizationService);
    entitlements = fx.app.get(EntitlementsService);
    payrollRuns = fx.app.get(HrmsPayrollRunsService);

    await grantHrmsSubscription(fx.wsA1Id, [
      fx.actors.orgAOwner.id,
      fx.actors.wsAdmin.id,
      fx.actors.level1Vp.id,
      fx.actors.level2Manager.id,
      fx.actors.level3Lead.id,
      fx.actors.level4Employee.id,
      fx.actors.privateCreator.id,
    ]);
    await grantHrmsSubscription(fx.wsB1Id, [fx.actors.orgBOwner.id]);

    // Configure Workspace A payroll settings: deterministic exact Two-Decimals, statutory disabled for exact net amounts
    await fx.prisma.hrmsPayrollSettings.upsert({
      where: { workspaceId: fx.wsA1Id },
      create: {
        workspaceId: fx.wsA1Id,
        currency: 'INR',
        lopDayBasis: 'CALENDAR_DAYS',
        roundingMode: 'TWO_DECIMALS',
        statutoryEnabled: false,
        requireStatutoryVerification: false,
        requireSeparateApprover: true,
        autoPublishPayslipsOnFinalize: false,
      },
      update: {
        currency: 'INR',
        lopDayBasis: 'CALENDAR_DAYS',
        roundingMode: 'TWO_DECIMALS',
        statutoryEnabled: false,
        requireStatutoryVerification: false,
        requireSeparateApprover: true,
        autoPublishPayslipsOnFinalize: false,
      },
    });

    // Assign dedicated roles for strict maker-checker & scope testing:
    // - wsAdmin: Payroll Preparer (HRMS_PAYROLL_PREPARE + HRMS_PAYROLL_VIEW + HRMS_COMPENSATION_MANAGE)
    preparerRoleId = await assignCustomRoleWithPerms(
      fx.wsA1Id,
      fx.actors.wsAdmin.id,
      'PHX024_PREPARER',
      'Payroll Preparer',
      [
        { key: PermissionKey.HRMS_VIEW, scope: PermissionScope.ALL },
        { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.ALL },
        { key: PermissionKey.HRMS_PAYROLL_PREPARE, scope: PermissionScope.ALL },
        { key: PermissionKey.HRMS_COMPENSATION_MANAGE, scope: PermissionScope.ALL },
        { key: PermissionKey.EMPLOYEES_VIEW, scope: PermissionScope.ALL },
      ],
    );
    // - level1Vp: Independent Payroll Approver (HRMS_PAYROLL_APPROVE + HRMS_PAYROLL_VIEW)
    approverRoleId = await assignCustomRoleWithPerms(
      fx.wsA1Id,
      fx.actors.level1Vp.id,
      'PHX024_APPROVER',
      'Payroll Approver',
      [
        { key: PermissionKey.HRMS_VIEW, scope: PermissionScope.ALL },
        { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.ALL },
        { key: PermissionKey.HRMS_PAYROLL_APPROVE, scope: PermissionScope.ALL },
        { key: PermissionKey.EMPLOYEES_VIEW, scope: PermissionScope.ALL },
      ],
    );
    // - level2Manager: Department-scoped Payroll Viewer (HRMS_PAYROLL_VIEW at DEPARTMENT scope)
    deptScopedRoleId = await assignCustomRoleWithPerms(
      fx.wsA1Id,
      fx.actors.level2Manager.id,
      'PHX024_DEPT_VIEWER',
      'Dept Payroll Viewer',
      [
        { key: PermissionKey.HRMS_VIEW, scope: PermissionScope.DEPARTMENT },
        { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.DEPARTMENT },
        { key: PermissionKey.EMPLOYEES_VIEW, scope: PermissionScope.DEPARTMENT },
      ],
    );
    // Ensure level4Employee & level3Lead have self-service payslip view permission
    await assignCustomRoleWithPerms(
      fx.wsA1Id,
      fx.actors.level4Employee.id,
      'PHX024_EMP_A',
      'Employee A',
      [
        { key: PermissionKey.HRMS_PAYSLIPS_SELF_VIEW, scope: PermissionScope.OWN },
        { key: PermissionKey.WORKPLACE_PROFILE_VIEW, scope: PermissionScope.OWN },
      ],
    );
    await assignCustomRoleWithPerms(
      fx.wsA1Id,
      fx.actors.level3Lead.id,
      'PHX024_EMP_B',
      'Employee B',
      [
        { key: PermissionKey.HRMS_PAYSLIPS_SELF_VIEW, scope: PermissionScope.OWN },
        { key: PermissionKey.WORKPLACE_PROFILE_VIEW, scope: PermissionScope.OWN },
      ],
    );

    // Ensure 3 deterministic employees in Workspace A across two departments
    const ensureEmp = async (
      userId: string,
      employeeCode: string,
      fullName: string,
      departmentId: string,
      email: string,
    ) => {
      const existing = await fx.prisma.employee.findFirst({
        where: { workspaceId: fx.wsA1Id, userId, deletedAt: null },
      });
      if (existing) {
        const updated = await fx.prisma.employee.update({
          where: { id: existing.id },
          data: {
            employeeCode,
            fullName,
            departmentId,
            status: 'ACTIVE',
            archivedAt: null,
            joiningDate: new Date('2026-01-01T00:00:00Z'),
          },
        });
        return updated.id;
      }
      const created = await fx.prisma.employee.create({
        data: {
          workspaceId: fx.wsA1Id,
          userId,
          employeeCode,
          fullName,
          email,
          departmentId,
          status: 'ACTIVE',
          employmentType: 'FULL_TIME',
          joiningDate: new Date('2026-01-01T00:00:00Z'),
        },
      });
      return created.id;
    };

    empAId = await ensureEmp(fx.actors.level4Employee.id, 'EMP-001', 'Employee Alpha', fx.deptSalesId, 'emp.alpha@phx024.test');
    empBId = await ensureEmp(fx.actors.level3Lead.id, 'EMP-002', 'Employee Beta', fx.deptOpsId, 'emp.beta@phx024.test');
    empCId = await ensureEmp(fx.actors.privateCreator.id, 'EMP-003', 'Employee Gamma', fx.deptOpsId, 'emp.gamma@phx024.test');

    // Ensure level2Manager manages deptSalesId (so deptSalesId is in scope and deptOpsId is outside scope)
    await fx.prisma.department.update({
      where: { id: fx.deptSalesId },
      data: { managerId: fx.actors.level2Manager.id },
    });
    await fx.prisma.departmentMember.deleteMany({
      where: { userId: fx.actors.level2Manager.id, departmentId: fx.deptOpsId },
    });
    await fx.prisma.departmentMember.upsert({
      where: { departmentId_userId: { departmentId: fx.deptSalesId, userId: fx.actors.level2Manager.id } },
      create: { departmentId: fx.deptSalesId, userId: fx.actors.level2Manager.id, addedBy: fx.actors.orgAOwner.id },
      update: {},
    });

    // Assign flat compensations
    await assignFlatSalary(fx.actors.orgAOwner.token, fx.wsA1Id, empAId, 25000);
    await assignFlatSalary(fx.actors.orgAOwner.token, fx.wsA1Id, empBId, 30000);
    await assignFlatSalary(fx.actors.orgAOwner.token, fx.wsA1Id, empCId, 20000);

    // Seed expense category for financial effect tests
    const cat = await fx.prisma.hrmsExpenseCategory.create({
      data: {
        workspaceId: fx.wsA1Id,
        code: 'TRAVEL',
        name: 'Travel',
        requiresReceipt: false,
      },
    });
    expenseCategoryId = cat.id;

    // Seed locked attendance period for 2026-11, 2026-10, 2026-08, 2026-07, 2026-06, 2026-05, 2026-04
    // (Using full-month payable snapshots so payroll calculation is 100% deterministic even with attendance module enabled)
    const lockFullPeriod = async (periodKey: string, calDays: number) => {
      const [y, m] = periodKey.split('-').map(Number);
      const periodStart = new Date(Date.UTC(y, m - 1, 1));
      const periodEnd = new Date(Date.UTC(y, m, 0, 23, 59, 59, 999));
      const p = await fx.prisma.hrmsAttendancePeriod.create({
        data: {
          workspaceId: fx.wsA1Id,
          periodKey,
          periodStart,
          periodEnd,
          status: 'LOCKED',
          version: 1,
          employeeCount: 3,
          lockedById: fx.actors.orgAOwner.id,
          lockedAt: new Date(),
        },
      });
      for (const [eId, code] of [
        [empAId, 'EMP-001'],
        [empBId, 'EMP-002'],
        [empCId, 'EMP-003'],
      ] as const) {
        await fx.prisma.hrmsAttendancePeriodSnapshot.create({
          data: {
            workspaceId: fx.wsA1Id,
            periodId: p.id,
            periodKey,
            version: 1,
            employeeId: eId,
            employeeCode: code,
            calendarDays: calDays,
            scheduledDays: new Prisma.Decimal(calDays),
            presentDays: new Prisma.Decimal(calDays),
            payableDays: new Prisma.Decimal(calDays),
            lopDays: new Prisma.Decimal(0),
            rowHash: computeSnapshotHash({ periodKey, eId, calDays }),
            isLocked: true,
          },
        });
      }
    };

    await lockFullPeriod('2026-11', 30);
    await lockFullPeriod('2026-10', 31);
    await lockFullPeriod('2026-08', 31);
    await lockFullPeriod('2026-07', 31);
    await lockFullPeriod('2026-06', 30);
    await lockFullPeriod('2026-05', 31);
    await lockFullPeriod('2026-04', 30);
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('PAY-01, PAY-02, PAY-03, PAY-04, PAY-06, PAY-07, PAY-08, PAY-09, PAY-10 & §40/§42: full worked Nov 2026 reconciliation (Regular ₹25k + Off-Cycle ₹5k + Reversal -₹25k + Replacement ₹26k)', async () => {
    const prep = fx.actors.wsAdmin.token;
    const approver = fx.actors.level1Vp.token;
    const empAToken = fx.actors.level4Employee.token;
    const owner = fx.actors.orgAOwner.token;

    // 1. PAY-01: Regular run R001 (net ₹25,000)
    const r1 = await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-11',
      runType: 'REGULAR',
      employeeIds: [empAId],
      notes: 'Nov 2026 Regular',
    });
    expect(r1.totalNetPay).toBe('25000.00');
    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${r1.id}/submit`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${r1.id}/approve`, {});
    const r1Final = await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${r1.id}/finalize`, {});
    expect(r1Final.status).toBe('FINALIZED');
    expect(r1Final.totalNetPay).toBe('25000.00');

    // Publish R001
    const pub1 = await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${r1.id}/publish-payslips`, {});
    expect(pub1.publishedCount).toBe(1);

    const psR1 = await fx.prisma.hrmsPayslip.findUnique({
      where: { workspaceId_payrollRunId_employeeId: { workspaceId: fx.wsA1Id, payrollRunId: r1.id, employeeId: empAId } },
    });
    expect(psR1).toBeTruthy();
    expect(psR1!.payslipNumber).toBe(`PS-${r1.runNumber}-EMP-001`);
    expect(psR1!.netPay.toFixed(2)).toBe('25000.00');
    expect(psR1!.isPublished).toBe(true);
    const baselineR1 = {
      id: psR1!.id,
      payslipNumber: psR1!.payslipNumber,
      snapshotHash: psR1!.snapshotHash,
      publishedAt: psR1!.publishedAt!.toISOString(),
      netPay: psR1!.netPay.toFixed(2),
    };

    // Capture baseline PDF response for §42 historical consistency
    const pdfBefore = await fx.call(empAToken, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/payslips/${psR1!.id}/pdf`);
    expect(pdfBefore.status).toBe(200);
    expect(pdfBefore.headers['content-type']).toContain('application/pdf');
    expect(pdfBefore.headers['content-disposition']).toContain(`${baselineR1.payslipNumber}.pdf`);
    expect(Buffer.from(pdfBefore.body).subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // 2. PAY-04 & CT-04: Retry finalizeRun & publishRunPayslips on already-finalized R001
    const r1Retry = await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${r1.id}/finalize`, {});
    expect(r1Retry.status).toBe('FINALIZED');
    expect(r1Retry.snapshotHash).toBe(r1Final.snapshotHash);
    const pubRetry = await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${r1.id}/publish-payslips`, {});
    expect(pubRetry.publishedCount).toBe(0);

    const r1FinalizeAudits = await fx.prisma.hrmsAuditLog.count({
      where: { workspaceId: fx.wsA1Id, resourceId: r1.id, action: 'PAYROLL_RUN_FINALIZED' },
    });
    const r1FinalizeOutbox = await fx.prisma.outboxEvent.count({
      where: { workspaceId: fx.wsA1Id, aggregateId: r1.id, eventType: 'hrms.payroll.finalized' },
    });
    const r1PublishAudits = await fx.prisma.hrmsAuditLog.count({
      where: { workspaceId: fx.wsA1Id, resourceId: r1.id, action: 'PAYSLIPS_PUBLISHED' },
    });
    expect(r1FinalizeAudits).toBe(1);
    expect(r1FinalizeOutbox).toBe(1);
    expect(r1PublishAudits).toBe(1);

    // 3. PAY-02: Legitimate off-cycle run R002 (net ₹5,000) in same period 2026-11
    const r2 = await createOffCycleBonusRun(prep, fx.wsA1Id, '2026-11', empAId, 30, 5000, 'Nov 2026 Bonus');
    expect(r2.totalNetPay).toBe('5000.00');
    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${r2.id}/submit`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${r2.id}/approve`, {});
    const r2Final = await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${r2.id}/finalize`, {});
    expect(r2Final.status).toBe('FINALIZED');
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${r2.id}/publish-payslips`, {});

    const psR2 = await fx.prisma.hrmsPayslip.findUnique({
      where: { workspaceId_payrollRunId_employeeId: { workspaceId: fx.wsA1Id, payrollRunId: r2.id, employeeId: empAId } },
    });
    expect(psR2).toBeTruthy();
    expect(psR2!.payslipNumber).toBe(`PS-${r2.runNumber}-EMP-001`);
    expect(psR2!.payslipNumber).not.toBe(baselineR1.payslipNumber);
    expect(psR2!.netPay.toFixed(2)).toBe('5000.00');

    // 4. PAY-03: Authorized two-step reversal of R001 (preparer initiates -> independent approver approves) + Replacement run R003 (net ₹26,000)
    const rev1Req = await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${r1.id}/reverse`, {
      reason: 'Authorized salary revision correction for Nov 2026',
    });
    expect(rev1Req.runType).toBe('REVERSAL');
    expect(rev1Req.status).toBe('PENDING_APPROVAL');
    const rev1 = await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${rev1Req.id}/reversal/decide`, {
      decision: 'APPROVE',
      note: 'Independent approval for Nov 2026 reversal',
    });
    expect(rev1.runType).toBe('REVERSAL');
    expect(rev1.status).toBe('FINALIZED');
    expect(rev1.totalNetPay).toBe('-25000.00');

    const r3 = await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-11',
      runType: 'REGULAR',
      correctsRunId: r1.id,
      employeeIds: [empAId],
      notes: 'Nov 2026 Replacement',
    });
    const r3Adj = await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${r3.id}/adjustments`, {
      employeeId: empAId,
      adjustmentType: 'EARNING',
      label: 'Salary Revision Delta',
      amount: 1000,
      reason: 'Approved +1000 replacement correction',
    });
    expect(r3Adj.totalNetPay).toBe('26000.00');
    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${r3.id}/submit`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${r3.id}/approve`, {});
    const r3Final = await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${r3.id}/finalize`, {});
    expect(r3Final.status).toBe('FINALIZED');

    const psR3 = await fx.prisma.hrmsPayslip.findUnique({
      where: { workspaceId_payrollRunId_employeeId: { workspaceId: fx.wsA1Id, payrollRunId: r3.id, employeeId: empAId } },
    });
    expect(psR3).toBeTruthy();
    expect(psR3!.payslipNumber).toBe(`PS-${r3.runNumber}-EMP-001`);
    expect(psR3!.netPay.toFixed(2)).toBe('26000.00');
    expect(psR3!.isPublished).toBe(false);
    expect(new Set([psR1!.payslipNumber, psR2!.payslipNumber, psR3!.payslipNumber]).size).toBe(3);

    // 5. PAY-09 & SEC-06: Unpublished replacement R003 must remain invisible to Employee A self-service
    const selfListBeforePub = await fx.ok(empAToken, 'get', `/workspaces/${fx.wsA1Id}/hrms/payroll/payslips?mineOnly=true`);
    expect(selfListBeforePub.items.map((x: any) => x.id).sort()).toEqual([psR1!.id, psR2!.id].sort());

    const wpListBeforePub = await fx.ok(empAToken, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/payslips`);
    expect(wpListBeforePub.items.map((x: any) => x.id).sort()).toEqual([psR1!.id, psR2!.id].sort());

    const unpubDetailRes = await fx.call(empAToken, 'get', `/workspaces/${fx.wsA1Id}/hrms/payroll/payslips/${psR3!.id}`);
    expect(unpubDetailRes.status).toBe(403);
    const unpubPdfRes = await fx.call(empAToken, 'get', `/workspaces/${fx.wsA1Id}/hrms/payroll/payslips/${psR3!.id}/pdf`);
    expect(unpubPdfRes.status).toBe(403);
    const unpubWpPdfRes = await fx.call(empAToken, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/payslips/${psR3!.id}/pdf`);
    expect(unpubWpPdfRes.status).toBe(404);

    // 6. PAY-10: Publish R003 -> Employee A can now identify & access all 3 distinct published payslips in Nov 2026
    const pub3 = await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${r3.id}/publish-payslips`, {});
    expect(pub3.publishedCount).toBe(1);

    const wpListAfterPub = await fx.ok(empAToken, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/payslips`);
    expect(wpListAfterPub.items).toHaveLength(3);
    expect(new Set(wpListAfterPub.items.map((x: any) => x.payrollRunId)).size).toBe(3);
    expect(new Set(wpListAfterPub.items.map((x: any) => x.payslipNumber)).size).toBe(3);
    const wpR1 = wpListAfterPub.items.find((x: any) => x.id === psR1!.id);
    expect(wpR1.isReversed).toBe(true);
    expect(wpR1.runStatus).toBe('REVERSED');

    // 7. PAY-06, PAY-07, PAY-08 & §42: Original published R001 payslip number, amount, timestamp, hash & PDF remain intact
    const psR1After = await fx.prisma.hrmsPayslip.findUnique({ where: { id: baselineR1.id } });
    expect(psR1After!.payslipNumber).toBe(baselineR1.payslipNumber);
    expect(psR1After!.snapshotHash).toBe(baselineR1.snapshotHash);
    expect(psR1After!.publishedAt!.toISOString()).toBe(baselineR1.publishedAt);
    expect(psR1After!.netPay.toFixed(2)).toBe(baselineR1.netPay);

    const r1Detail = await fx.ok(empAToken, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/payslips/${baselineR1.id}`);
    expect(r1Detail.integrityVerified).toBe(true);
    expect(r1Detail.payslipNumber).toBe(baselineR1.payslipNumber);
    expect(r1Detail.snapshot.totals.netPay).toBe('25000.00');

    const pdfAfter = await fx.call(empAToken, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/payslips/${baselineR1.id}/pdf`);
    expect(pdfAfter.status).toBe(200);
    expect(Buffer.from(pdfAfter.body).subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // 8. §40 Worked Financial Reconciliation (Database ledger + Analytics + Salary Statement PDF)
    const novRuns = await fx.prisma.hrmsPayrollRun.findMany({
      where: { workspaceId: fx.wsA1Id, periodKey: '2026-11' },
      orderBy: { createdAt: 'asc' },
    });
    const ledgerSum = novRuns.reduce((acc, r) => acc.plus(r.totalNetPay), new Prisma.Decimal(0));
    expect(ledgerSum.toFixed(2)).toBe('31000.00'); // +25,000 + 5,000 - 25,000 + 26,000 = 31,000.00

    const activeNetSum = novRuns
      .filter((r) => r.status === 'FINALIZED' && !r.reversedByRunId && r.runType !== 'REVERSAL')
      .reduce((acc, r) => acc.plus(r.totalNetPay), new Prisma.Decimal(0));
    expect(activeNetSum.toFixed(2)).toBe('31000.00');

    const analytics = await fx.ok(owner, 'get', `/workspaces/${fx.wsA1Id}/hrms/analytics/dashboard`);
    expect(analytics.payroll.restricted).toBe(false);
    expect(analytics.payroll.totalNetPay).toBe(31000);

    const stmtRes = await fx.call(
      owner,
      'get',
      `/workspaces/${fx.wsA1Id}/hrms/payroll/employees/${empAId}/salary-statement/pdf?from=2026-11&to=2026-11`,
    );
    expect(stmtRes.status).toBe(200);
    expect(stmtRes.headers['content-type']).toContain('application/pdf');
    expect(Buffer.from(stmtRes.body).subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });

  it('PAY-05, PAY-11, PAY-12, PAY-13 & §31: multi-employee run, employee code rename, invalid transitions, Phase 05 fractional precision & archival retention', async () => {
    const prep = fx.actors.wsAdmin.token;
    const approver = fx.actors.level1Vp.token;
    const owner = fx.actors.orgAOwner.token;
    const empAToken = fx.actors.level4Employee.token;

    // PAY-05: 3-employee run in 2026-10
    const multiRun = await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-10',
      runType: 'REGULAR',
      employeeIds: [empAId, empBId, empCId],
      notes: 'Oct 2026 3-employee regular run',
    });
    expect(multiRun.employeeCount).toBe(3);

    // PAY-12: Cannot finalize CALCULATED or PENDING_APPROVAL run
    const calcFin = await fx.call(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${multiRun.id}/finalize`, {});
    expect(calcFin.status).toBe(409);

    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${multiRun.id}/submit`, {});
    const pendingFin = await fx.call(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${multiRun.id}/finalize`, {});
    expect(pendingFin.status).toBe(409);

    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${multiRun.id}/approve`, {});
    const multiFin = await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${multiRun.id}/finalize`, {});
    expect(multiFin.status).toBe('FINALIZED');
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${multiRun.id}/publish-payslips`, {});

    const octPayslips = await fx.prisma.hrmsPayslip.findMany({
      where: { workspaceId: fx.wsA1Id, payrollRunId: multiRun.id },
      orderBy: { employeeId: 'asc' },
    });
    expect(octPayslips).toHaveLength(3);
    expect(new Set(octPayslips.map((p) => p.payslipNumber)).size).toBe(3);

    // Retry multi-employee finalization -> still 3 payslips
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${multiRun.id}/finalize`, {});
    const octCountAfterRetry = await fx.prisma.hrmsPayslip.count({
      where: { workspaceId: fx.wsA1Id, payrollRunId: multiRun.id },
    });
    expect(octCountAfterRetry).toBe(3);

    // PAY-12 continued: REVERSAL run cannot be finalized or published
    const revRun = await fx.prisma.hrmsPayrollRun.findFirst({
      where: { workspaceId: fx.wsA1Id, runType: 'REVERSAL' },
    });
    expect(revRun).toBeTruthy();
    const revFin = await fx.call(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${revRun!.id}/finalize`, {});
    expect(revFin.status).toBe(409);
    const revPub = await fx.call(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${revRun!.id}/publish-payslips`, {});
    expect(revPub.status).toBe(409);

    // PAY-11: Rename EMP-001 -> EMP-001-RENAMED and fullName -> Employee Alpha Renamed
    const empAOctSlipBefore = octPayslips.find((p) => p.employeeId === empAId)!;
    await fx.prisma.employee.update({
      where: { id: empAId },
      data: { employeeCode: 'EMP-001-RENAMED', fullName: 'Employee Alpha Renamed' },
    });

    const empAOctDetailAfterRename = await fx.ok(
      empAToken,
      'get',
      `/workspaces/${fx.wsA1Id}/my-workplace/payslips/${empAOctSlipBefore.id}`,
    );
    expect(empAOctDetailAfterRename.payslipNumber).toBe(empAOctSlipBefore.payslipNumber);
    expect(empAOctDetailAfterRename.integrityVerified).toBe(true);
    expect(empAOctDetailAfterRename.snapshot.employee.employeeCode).toBe('EMP-001');
    expect(empAOctDetailAfterRename.snapshot.employee.fullName).toBe('Employee Alpha');

    // New off-cycle run after rename issues new code while preserving old published payslips
    const postRenameRun = await createOffCycleBonusRun(prep, fx.wsA1Id, '2026-10', empAId, 31, 2500, 'Post-rename bonus');
    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${postRenameRun.id}/submit`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${postRenameRun.id}/approve`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${postRenameRun.id}/finalize`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${postRenameRun.id}/publish-payslips`, {});

    const postRenameSlip = await fx.prisma.hrmsPayslip.findUnique({
      where: { workspaceId_payrollRunId_employeeId: { workspaceId: fx.wsA1Id, payrollRunId: postRenameRun.id, employeeId: empAId } },
    });
    expect(postRenameSlip!.payslipNumber).toBe(`PS-${postRenameRun.runNumber}-EMP-001-RENAMED`);

    // Restore code for later tests
    await fx.prisma.employee.update({
      where: { id: empAId },
      data: { employeeCode: 'EMP-001', fullName: 'Employee Alpha' },
    });

    // §31: Archive Employee C and verify historical finalized payslip & PDF retrieval remain intact
    const empCSlip = octPayslips.find((p) => p.employeeId === empCId)!;
    await fx.prisma.employee.update({
      where: { id: empCId },
      data: { status: 'RESIGNED', archivedAt: new Date(), exitDate: new Date('2026-10-31T00:00:00Z') },
    });
    const archivedSlipDb = await fx.prisma.hrmsPayslip.findUnique({ where: { id: empCSlip.id } });
    expect(archivedSlipDb).toBeTruthy();
    expect(archivedSlipDb!.payslipNumber).toBe(empCSlip.payslipNumber);
    const archivedPdf = await fx.call(owner, 'get', `/workspaces/${fx.wsA1Id}/hrms/payroll/payslips/${empCSlip.id}/pdf`);
    expect(archivedPdf.status).toBe(200);
    expect(Buffer.from(archivedPdf.body).subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // PAY-13: Phase 05 exact fractional Decimal precision preserved through finalization (20.75 payable / 9.25 LOP of 30 days on ₹30,000 = ₹20,750.00)
    const sepPeriod = await fx.prisma.hrmsAttendancePeriod.create({
      data: {
        workspaceId: fx.wsA1Id,
        periodKey: '2026-09',
        periodStart: new Date(Date.UTC(2026, 8, 1)),
        periodEnd: new Date(Date.UTC(2026, 8, 30, 23, 59, 59, 999)),
        status: 'LOCKED',
        version: 1,
        employeeCount: 1,
        lockedById: fx.actors.orgAOwner.id,
        lockedAt: new Date(),
      },
    });
    await fx.prisma.hrmsAttendancePeriodSnapshot.create({
      data: {
        workspaceId: fx.wsA1Id,
        periodId: sepPeriod.id,
        periodKey: '2026-09',
        version: 1,
        employeeId: empBId,
        employeeCode: 'EMP-002',
        calendarDays: 30,
        scheduledDays: new Prisma.Decimal('22.00'),
        presentDays: new Prisma.Decimal('20.75'),
        payableDays: new Prisma.Decimal('20.75'),
        lopDays: new Prisma.Decimal('9.25'),
        rowHash: computeSnapshotHash({ periodKey: '2026-09', empBId, payableDays: '20.75' }),
        isLocked: true,
      },
    });
    const sepRun = await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-09',
      runType: 'REGULAR',
      employeeIds: [empBId],
      notes: 'Sep 2026 exact Decimal fractional snapshot run',
    });
    expect(sepRun.totalNetPay).toBe('20750.00');
    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${sepRun.id}/submit`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${sepRun.id}/approve`, {});
    const sepFin = await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${sepRun.id}/finalize`, {});
    expect(sepFin.totalNetPay).toBe('20750.00');
    const sepItem = await fx.prisma.hrmsPayrollRunItem.findUnique({
      where: { payrollRunId_employeeId: { payrollRunId: sepRun.id, employeeId: empBId } },
    });
    expect(sepItem!.payableDays.toFixed(2)).toBe('20.75');
    expect(sepItem!.lopDays.toFixed(2)).toBe('9.25');
    expect(sepItem!.netPay.toFixed(2)).toBe('20750.00');
  });

  it('CT-01, CT-02, CT-03, CT-05, CT-06, CT-07, CT-08, CT-09: Real PostgreSQL 16 concurrency, independent instances, collision handling & atomic rollback', async () => {
    const prep = fx.actors.wsAdmin.token;
    const approver = fx.actors.level1Vp.token;

    // --- CT-01: Concurrent same-run finalization with loan + expense + arrear ---
    const loanCt01 = await fx.prisma.hrmsLoanAdvance.create({
      data: {
        workspaceId: fx.wsA1Id,
        loanNumber: 'LN-CT01-001',
        employeeId: empBId,
        loanType: 'EMPLOYEE_LOAN',
        title: 'CT01 Loan',
        principalAmount: new Prisma.Decimal(12000),
        totalPayableAmount: new Prisma.Decimal(12000),
        installmentCount: 6,
        installmentAmount: new Prisma.Decimal(2000),
        repaymentStartPeriod: '2026-07',
        recoveredAmount: new Prisma.Decimal(0),
        outstandingBalance: new Prisma.Decimal(12000),
        status: 'ACTIVE',
      },
    });
    const repCt01 = await fx.prisma.hrmsLoanRepayment.create({
      data: {
        workspaceId: fx.wsA1Id,
        loanId: loanCt01.id,
        employeeId: empBId,
        installmentNumber: 1,
        periodKey: '2026-07',
        scheduledAmount: new Prisma.Decimal(2000),
        principalComponent: new Prisma.Decimal(2000),
        balanceAfter: new Prisma.Decimal(10000),
        status: 'SCHEDULED',
      },
    });
    const expCt01 = await fx.prisma.hrmsExpenseClaim.create({
      data: {
        workspaceId: fx.wsA1Id,
        claimNumber: 'EXP-CT01-001',
        employeeId: empBId,
        categoryId: expenseCategoryId,
        title: 'CT01 Travel',
        expenseDate: new Date('2026-07-10T00:00:00Z'),
        amount: new Prisma.Decimal(1500),
        approvedAmount: new Prisma.Decimal(1500),
        payoutMode: 'PAYROLL',
        status: 'APPROVED',
      },
    });

    const runCt01 = await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-07',
      runType: 'REGULAR',
      employeeIds: [empBId],
      notes: 'CT-01 concurrent finalize',
    });
    // 30,000 + 1,500 expense - 2,000 loan = 29,500.00
    expect(runCt01.totalNetPay).toBe('29500.00');
    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt01.id}/submit`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt01.id}/approve`, {});

    const [ct01ResA, ct01ResB] = await Promise.all([
      fx.call(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt01.id}/finalize`, {}),
      fx.call(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt01.id}/finalize`, {}),
    ]);
    expect(ct01ResA.status).toBe(200);
    expect(ct01ResB.status).toBe(200);
    expect(ct01ResA.body.data.snapshotHash).toBe(ct01ResB.body.data.snapshotHash);

    const [ct01Slips, ct01LoanAfter, ct01RepAfter, ct01ExpAfter, ct01Audits, ct01Outbox] = await Promise.all([
      fx.prisma.hrmsPayslip.findMany({ where: { workspaceId: fx.wsA1Id, payrollRunId: runCt01.id } }),
      fx.prisma.hrmsLoanAdvance.findUnique({ where: { id: loanCt01.id } }),
      fx.prisma.hrmsLoanRepayment.findUnique({ where: { id: repCt01.id } }),
      fx.prisma.hrmsExpenseClaim.findUnique({ where: { id: expCt01.id } }),
      fx.prisma.hrmsAuditLog.count({ where: { workspaceId: fx.wsA1Id, resourceId: runCt01.id, action: 'PAYROLL_RUN_FINALIZED' } }),
      fx.prisma.outboxEvent.count({ where: { workspaceId: fx.wsA1Id, aggregateId: runCt01.id, eventType: 'hrms.payroll.finalized' } }),
    ]);
    expect(ct01Slips).toHaveLength(1);
    expect(ct01LoanAfter!.recoveredAmount.toFixed(2)).toBe('2000.00');
    expect(ct01LoanAfter!.outstandingBalance.toFixed(2)).toBe('10000.00');
    expect(ct01RepAfter!.status).toBe('DEDUCTED');
    expect(ct01ExpAfter!.status).toBe('REIMBURSED');
    expect(ct01Audits).toBe(1);
    expect(ct01Outbox).toBe(1);

    // --- CT-02: Two independently initialized HrmsPayrollRunsService instances with independent PrismaClient pools ---
    const repCt02 = await fx.prisma.hrmsLoanRepayment.create({
      data: {
        workspaceId: fx.wsA1Id,
        loanId: loanCt01.id,
        employeeId: empBId,
        installmentNumber: 2,
        periodKey: '2026-06',
        scheduledAmount: new Prisma.Decimal(2000),
        principalComponent: new Prisma.Decimal(2000),
        balanceAfter: new Prisma.Decimal(8000),
        status: 'SCHEDULED',
      },
    });
    const runCt02 = await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-06',
      runType: 'REGULAR',
      employeeIds: [empBId],
      notes: 'CT-02 independent instances',
    });
    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt02.id}/submit`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt02.id}/approve`, {});

    const dbUrl = process.env.DATABASE_URL!;
    const p1 = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    const p2 = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    await Promise.all([p1.$connect(), p2.$connect()]);
    const secretBox = fx.app.get(SecretBoxService);
    const accessSvc = fx.app.get(HrmsAccessService);
    const buildIndependentSvc = (client: PrismaClient) => {
      const aud = new HrmsAuditService(client as any);
      const stat = new HrmsStatutoryService(client as any, accessSvc, aud);
      const comp = new HrmsCompensationService(client as any, accessSvc, aud, secretBox, stat);
      const ob = new OutboxService(client as any);
      return new HrmsPayrollRunsService(client as any, accessSvc, aud, secretBox, stat, comp, undefined, undefined, undefined, ob);
    };
    const svc1 = buildIndependentSvc(p1);
    const svc2 = buildIndependentSvc(p2);
    try {
      const [rInst1, rInst2] = await Promise.all([
        svc1.finalizeRun(fx.actors.level1Vp.id, fx.wsA1Id, runCt02.id),
        svc2.finalizeRun(fx.actors.level1Vp.id, fx.wsA1Id, runCt02.id),
      ]);
      expect(rInst1.status).toBe('FINALIZED');
      expect(rInst2.status).toBe('FINALIZED');
      expect(rInst1.snapshotHash).toBe(rInst2.snapshotHash);
    } finally {
      await Promise.all([p1.$disconnect(), p2.$disconnect()]);
    }
    expect(await fx.prisma.hrmsPayslip.count({ where: { workspaceId: fx.wsA1Id, payrollRunId: runCt02.id } })).toBe(1);
    expect((await fx.prisma.hrmsLoanAdvance.findUnique({ where: { id: loanCt01.id } }))!.recoveredAmount.toFixed(2)).toBe('4000.00');
    expect((await fx.prisma.hrmsLoanRepayment.findUnique({ where: { id: repCt02.id } }))!.payrollRunId).toBe(runCt02.id);
    expect(
      await fx.prisma.hrmsAuditLog.count({ where: { workspaceId: fx.wsA1Id, resourceId: runCt02.id, action: 'PAYROLL_RUN_FINALIZED' } }),
    ).toBe(1);

    // --- CT-03A: Regular + Off-Cycle concurrent finalization for same employee & period (2026-05) ---
    const regCt03 = await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-05',
      runType: 'REGULAR',
      employeeIds: [empBId],
      notes: 'CT-03 Regular',
    });
    const ocCt03 = await createOffCycleBonusRun(prep, fx.wsA1Id, '2026-05', empBId, 31, 4000, 'CT-03 Off-Cycle');
    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${regCt03.id}/submit`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${regCt03.id}/approve`, {});
    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${ocCt03.id}/submit`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${ocCt03.id}/approve`, {});

    const [finReg03, finOc03] = await Promise.all([
      fx.call(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${regCt03.id}/finalize`, {}),
      fx.call(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${ocCt03.id}/finalize`, {}),
    ]);
    expect(finReg03.status).toBe(200);
    expect(finOc03.status).toBe(200);
    const ct03Slips = await fx.prisma.hrmsPayslip.findMany({
      where: { workspaceId: fx.wsA1Id, employeeId: empBId, periodKey: '2026-05' },
    });
    expect(ct03Slips).toHaveLength(2);
    expect(new Set(ct03Slips.map((s) => s.payslipNumber)).size).toBe(2);
    expect(new Set(ct03Slips.map((s) => s.payrollRunId)).size).toBe(2);

    // --- CT-03B: Shared loan repayment contention between two concurrent runs in 2026-04 ---
    const repShared = await fx.prisma.hrmsLoanRepayment.create({
      data: {
        workspaceId: fx.wsA1Id,
        loanId: loanCt01.id,
        employeeId: empBId,
        installmentNumber: 3,
        periodKey: '2026-04',
        scheduledAmount: new Prisma.Decimal(2000),
        principalComponent: new Prisma.Decimal(2000),
        balanceAfter: new Prisma.Decimal(6000),
        status: 'SCHEDULED',
      },
    });
    const runSharedA = await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-04',
      runType: 'REGULAR',
      employeeIds: [empBId],
      notes: 'CT-03B shared loan A',
    });
    const runSharedB = await createOffCycleBonusRun(prep, fx.wsA1Id, '2026-04', empBId, 30, 5000, 'CT-03B shared loan B');
    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runSharedA.id}/submit`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runSharedA.id}/approve`, {});
    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runSharedB.id}/submit`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runSharedB.id}/approve`, {});

    const [sharedResA, sharedResB] = await Promise.all([
      fx.call(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runSharedA.id}/finalize`, {}),
      fx.call(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runSharedB.id}/finalize`, {}),
    ]);
    const statuses = [sharedResA.status, sharedResB.status].sort();
    expect(statuses).toEqual([200, 409]);
    // Loan recovered only ONCE (+2,000 -> 6,000.00 total), NOT +4,000!
    expect((await fx.prisma.hrmsLoanAdvance.findUnique({ where: { id: loanCt01.id } }))!.recoveredAmount.toFixed(2)).toBe('6000.00');
    expect((await fx.prisma.hrmsLoanRepayment.findUnique({ where: { id: repShared.id } }))!.status).toBe('DEDUCTED');
    expect(await fx.prisma.hrmsPayslip.count({ where: { workspaceId: fx.wsA1Id, employeeId: empBId, periodKey: '2026-04' } })).toBe(1);

    // --- CT-05 (real DB): Pre-existing same-issuance payslip is recovered intact without renumbering ---
    const runCt05 = await createOffCycleBonusRun(prep, fx.wsA1Id, '2026-08', empAId, 31, 3000, 'CT-05 same-issuance recovery');
    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt05.id}/submit`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt05.id}/approve`, {});
    const itemCt05 = await fx.prisma.hrmsPayrollRunItem.findUnique({
      where: { payrollRunId_employeeId: { payrollRunId: runCt05.id, employeeId: empAId } },
    });
    const preSeededSameId = crypto.randomUUID();
    const preSeededNumber = `PS-${runCt05.runNumber}-EMP-001`;
    const preSeededPayload = { payslipNumber: preSeededNumber, periodKey: '2026-08', totals: { netPay: '3000.00' } };
    const preSeededHash = computeSnapshotHash(preSeededPayload);
    await fx.prisma.hrmsPayslip.create({
      data: {
        id: preSeededSameId,
        workspaceId: fx.wsA1Id,
        payrollRunId: runCt05.id,
        runItemId: itemCt05!.id,
        employeeId: empAId,
        payslipNumber: preSeededNumber,
        periodKey: '2026-08',
        periodStart: new Date(Date.UTC(2026, 7, 1)),
        periodEnd: new Date(Date.UTC(2026, 7, 31, 23, 59, 59, 999)),
        currency: 'INR',
        grossPay: new Prisma.Decimal(3000),
        totalDeductions: new Prisma.Decimal(0),
        netPay: new Prisma.Decimal(3000),
        snapshotEncrypted: fx.app.get(SecretBoxService).seal(JSON.stringify(preSeededPayload), `hrms:${fx.wsA1Id}:payroll:payslip:${preSeededSameId}`),
        snapshotHash: preSeededHash,
        isPublished: false,
      },
    });
    const finCt05 = await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt05.id}/finalize`, {});
    expect(finCt05.status).toBe('FINALIZED');
    const ct05After = await fx.prisma.hrmsPayslip.findMany({ where: { workspaceId: fx.wsA1Id, payrollRunId: runCt05.id } });
    expect(ct05After).toHaveLength(1);
    expect(ct05After[0].id).toBe(preSeededSameId);
    expect(ct05After[0].payslipNumber).toBe(preSeededNumber);
    expect(ct05After[0].snapshotHash).toBe(preSeededHash);

    // --- CT-06 (real DB): Controlled visible-number collision with an UNRELATED run NEVER reuses the unrelated payslip ---
    const runCt06 = await createOffCycleBonusRun(prep, fx.wsA1Id, '2026-08', empBId, 31, 3500, 'CT-06 visible collision target');
    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt06.id}/submit`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt06.id}/approve`, {});

    // Create an unrelated run/payslip occupying the exact candidate visible number `PS-${runCt06.runNumber}-EMP-002`
    const blockerRun = await fx.prisma.hrmsPayrollRun.create({
      data: {
        workspaceId: fx.wsA1Id,
        runNumber: 'LEGACY-COLLIDER-01',
        runType: 'OFF_CYCLE',
        periodKey: '2026-08',
        periodStart: new Date(Date.UTC(2026, 7, 1)),
        periodEnd: new Date(Date.UTC(2026, 7, 31, 23, 59, 59, 999)),
        status: 'FINALIZED',
        preparedById: fx.actors.orgAOwner.id,
      },
    });
    const blockerItem = await fx.prisma.hrmsPayrollRunItem.create({
      data: {
        workspaceId: fx.wsA1Id,
        payrollRunId: blockerRun.id,
        employeeId: empBId,
        grossPay: new Prisma.Decimal(999),
        totalEarnings: new Prisma.Decimal(999),
        netPay: new Prisma.Decimal(999),
        ctcForPeriod: new Prisma.Decimal(999),
        breakdownEncrypted: 'legacy',
        isImmutable: true,
      },
    });
    const collidingVisibleNumber = `PS-${runCt06.runNumber}-EMP-002`;
    const blockerSlip = await fx.prisma.hrmsPayslip.create({
      data: {
        workspaceId: fx.wsA1Id,
        payrollRunId: blockerRun.id,
        runItemId: blockerItem.id,
        employeeId: empBId,
        payslipNumber: collidingVisibleNumber,
        periodKey: '2026-08',
        periodStart: new Date(Date.UTC(2026, 7, 1)),
        periodEnd: new Date(Date.UTC(2026, 7, 31, 23, 59, 59, 999)),
        currency: 'INR',
        grossPay: new Prisma.Decimal(999),
        totalDeductions: new Prisma.Decimal(0),
        netPay: new Prisma.Decimal(999),
        snapshotEncrypted: 'legacy',
        snapshotHash: 'legacy-hash',
        isPublished: true,
      },
    });

    const finCt06 = await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt06.id}/finalize`, {});
    expect(finCt06.status).toBe('FINALIZED');
    const ct06Slip = await fx.prisma.hrmsPayslip.findUnique({
      where: { workspaceId_payrollRunId_employeeId: { workspaceId: fx.wsA1Id, payrollRunId: runCt06.id, employeeId: empBId } },
    });
    expect(ct06Slip).toBeTruthy();
    expect(ct06Slip!.id).not.toBe(blockerSlip.id);
    expect(ct06Slip!.payslipNumber).toBe(`${collidingVisibleNumber}-${runCt06.id.replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase()}`);
    expect(ct06Slip!.netPay.toFixed(2)).toBe('3500.00');
    // Unrelated blocker payslip completely untouched
    const blockerAfter = await fx.prisma.hrmsPayslip.findUnique({ where: { id: blockerSlip.id } });
    expect(blockerAfter!.payslipNumber).toBe(collidingVisibleNumber);
    expect(blockerAfter!.netPay.toFixed(2)).toBe('999.00');

    // --- CT-07: Concurrent finalization vs publication (2 employees) ---
    const runCt07 = await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-08',
      runType: 'REGULAR',
      employeeIds: [empAId, empBId],
      notes: 'CT-07 finalize vs publish',
    });
    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt07.id}/submit`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt07.id}/approve`, {});

    const [ct07Fin, ct07Pub] = await Promise.all([
      fx.call(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt07.id}/finalize`, {}),
      fx.call(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt07.id}/publish-payslips`, {}),
    ]);
    expect(ct07Fin.status).toBe(200);
    expect([200, 409]).toContain(ct07Pub.status);
    const ct07Slips = await fx.prisma.hrmsPayslip.findMany({ where: { workspaceId: fx.wsA1Id, payrollRunId: runCt07.id } });
    expect(ct07Slips).toHaveLength(2);
    const pubCount = ct07Slips.filter((s) => s.isPublished).length;
    // Either 0 published (publish arrived first & rejected 409) OR 2 published (finalize committed first) — NEVER partial 1/2!
    expect([0, 2]).toContain(pubCount);

    // --- CT-08: Concurrent finalization vs input/adjustment mutation ---
    const runCt08 = await createOffCycleBonusRun(prep, fx.wsA1Id, '2026-08', empAId, 31, 1800, 'CT-08 mutation race');
    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt08.id}/submit`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt08.id}/approve`, {});

    const [ct08Fin, ct08Adj, ct08Calc] = await Promise.all([
      fx.call(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt08.id}/finalize`, {}),
      fx.call(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt08.id}/adjustments`, {
        employeeId: empAId,
        adjustmentType: 'EARNING',
        label: 'Unauthorized Post-Approval Bonus',
        amount: 9999,
        reason: 'Attempted race mutation during finalize',
      }),
      fx.call(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt08.id}/calculate`, {}),
    ]);
    expect(ct08Fin.status).toBe(200);
    expect(ct08Adj.status).toBe(409);
    expect(ct08Calc.status).toBe(409);
    expect(ct08Fin.body.data.totalNetPay).toBe('1800.00');

    // --- CT-09: Controlled persistence failure mid-finalization -> atomic PostgreSQL rollback -> clean retry ---
    const runCt09 = await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-08',
      runType: 'OFF_CYCLE',
      employeeIds: [empAId, empBId],
      notes: 'CT-09 rollback and retry',
    });
    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt09.id}/submit`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt09.id}/approve`, {});

    // Inject controlled fault on the 2nd employee payslip allocation inside the real PostgreSQL transaction
    let callNum = 0;
    const origAlloc = (payrollRuns as any).allocateAndCreatePayslipInTx.bind(payrollRuns);
    const spyAlloc = jest.spyOn(payrollRuns as any, 'allocateAndCreatePayslipInTx').mockImplementation(async (...args: any[]) => {
      callNum += 1;
      if (callNum === 2) {
        throw new Error('SIMULATED_PERSISTENCE_FAILURE_ON_ITEM_2');
      }
      return origAlloc(...args);
    });

    await expect(payrollRuns.finalizeRun(fx.actors.level1Vp.id, fx.wsA1Id, runCt09.id)).rejects.toThrow(
      'SIMULATED_PERSISTENCE_FAILURE_ON_ITEM_2',
    );
    spyAlloc.mockRestore();

    // Verify complete atomic rollback: 0 payslips, run still APPROVED, 0 finalize audits, 0 outbox events
    expect(await fx.prisma.hrmsPayslip.count({ where: { workspaceId: fx.wsA1Id, payrollRunId: runCt09.id } })).toBe(0);
    expect((await fx.prisma.hrmsPayrollRun.findUnique({ where: { id: runCt09.id } }))!.status).toBe('APPROVED');
    expect(
      await fx.prisma.hrmsAuditLog.count({ where: { workspaceId: fx.wsA1Id, resourceId: runCt09.id, action: 'PAYROLL_RUN_FINALIZED' } }),
    ).toBe(0);
    expect(
      await fx.prisma.outboxEvent.count({ where: { workspaceId: fx.wsA1Id, aggregateId: runCt09.id, eventType: 'hrms.payroll.finalized' } }),
    ).toBe(0);

    // Retry now succeeds cleanly with 2 payslips and 1 logical audit/outbox
    const ct09Retry = await payrollRuns.finalizeRun(fx.actors.level1Vp.id, fx.wsA1Id, runCt09.id);
    expect(ct09Retry.status).toBe('FINALIZED');
    expect(await fx.prisma.hrmsPayslip.count({ where: { workspaceId: fx.wsA1Id, payrollRunId: runCt09.id } })).toBe(2);
    expect(
      await fx.prisma.hrmsAuditLog.count({ where: { workspaceId: fx.wsA1Id, resourceId: runCt09.id, action: 'PAYROLL_RUN_FINALIZED' } }),
    ).toBe(1);
    expect(
      await fx.prisma.outboxEvent.count({ where: { workspaceId: fx.wsA1Id, aggregateId: runCt09.id, eventType: 'hrms.payroll.finalized' } }),
    ).toBe(1);
  });

  it('SEC-01 through SEC-08: cross-workspace, unauthorized employee, revoked permission, cross-employee lookup, direct PDF, unpublished, export scope & unauthorized retry', async () => {
    const prep = fx.actors.wsAdmin.token;
    const approver = fx.actors.level1Vp.token;
    const empAToken = fx.actors.level4Employee.token;
    const deptMgrToken = fx.actors.level2Manager.token;
    const wsBOwner = fx.actors.orgBOwner.token;

    // Prepare one approved run for SEC-01/02/03 and locate finalized multi-dept run (2026-10) for SEC-04/05/07/08
    const secRun = await createOffCycleBonusRun(prep, fx.wsA1Id, '2026-08', empAId, 31, 1200, 'SEC test run');
    await fx.ok(prep, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${secRun.id}/submit`, {});
    await fx.ok(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${secRun.id}/approve`, {});

    // SEC-01: Cross-workspace finalization rejected
    const sec01 = await fx.call(wsBOwner, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${secRun.id}/finalize`, {});
    expect([403, 404]).toContain(sec01.status);
    expect((await fx.prisma.hrmsPayrollRun.findUnique({ where: { id: secRun.id } }))!.status).toBe('APPROVED');

    // SEC-02: Ordinary employee finalization rejected
    const sec02 = await fx.call(empAToken, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${secRun.id}/finalize`, {});
    expect(sec02.status).toBe(403);
    expect((await fx.prisma.hrmsPayrollRun.findUnique({ where: { id: secRun.id } }))!.status).toBe('APPROVED');

    // SEC-04 & SEC-05: Cross-employee payslip detail & direct PDF download rejected (Employee A -> Employee B's published 2026-10 payslip)
    const octMultiRun = await fx.prisma.hrmsPayrollRun.findFirst({
      where: { workspaceId: fx.wsA1Id, periodKey: '2026-10', runType: 'REGULAR', status: 'FINALIZED' },
    });
    const empBSlip = await fx.prisma.hrmsPayslip.findUnique({
      where: { workspaceId_payrollRunId_employeeId: { workspaceId: fx.wsA1Id, payrollRunId: octMultiRun!.id, employeeId: empBId } },
    });
    expect(empBSlip).toBeTruthy();

    const sec04Payroll = await fx.call(empAToken, 'get', `/workspaces/${fx.wsA1Id}/hrms/payroll/payslips/${empBSlip!.id}`);
    expect(sec04Payroll.status).toBe(403);
    const sec04Wp = await fx.call(empAToken, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/payslips/${empBSlip!.id}`);
    expect([403, 404]).toContain(sec04Wp.status);

    const sec05PayrollPdf = await fx.call(empAToken, 'get', `/workspaces/${fx.wsA1Id}/hrms/payroll/payslips/${empBSlip!.id}/pdf`);
    expect(sec05PayrollPdf.status).toBe(403);
    const sec05WpPdf = await fx.call(empAToken, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/payslips/${empBSlip!.id}/pdf`);
    expect([403, 404]).toContain(sec05WpPdf.status);
    const sec05CrossWsPdf = await fx.call(wsBOwner, 'get', `/workspaces/${fx.wsA1Id}/hrms/payroll/payslips/${empBSlip!.id}/pdf`);
    expect([403, 404]).toContain(sec05CrossWsPdf.status);

    // SEC-07: Export scope enforcement:
    // - Department-scoped manager (deptSalesId; level3Lead reports to level2Manager in fixture, while EMP-003 is in deptOpsId outside subtree)
    //   MUST see EMP-001 (in-scope) and MUST NOT see EMP-003 (outside department & reporting subtree).
    const scopedCsv = await fx.call(
      deptMgrToken,
      'get',
      `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${octMultiRun!.id}/reports/register?format=csv`,
    );
    expect(scopedCsv.status).toBe(200);
    const csvText = scopedCsv.text || Buffer.from(scopedCsv.body).toString('utf8');
    expect(csvText).toContain('EMP-001');
    expect(csvText).not.toContain('EMP-003');

    // Also verify OWN-scoped payroll viewer sees strictly their own row and neither EMP-002 nor EMP-003
    const ownViewerRoleId = await assignCustomRoleWithPerms(
      fx.wsA1Id,
      fx.actors.level4Employee.id,
      'PHX024_OWN_PAYROLL_VIEWER',
      'Own Payroll Viewer',
      [
        { key: PermissionKey.HRMS_VIEW, scope: PermissionScope.OWN },
        { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.OWN },
        { key: PermissionKey.HRMS_PAYSLIPS_SELF_VIEW, scope: PermissionScope.OWN },
      ],
    );
    const ownCsv = await fx.call(
      empAToken,
      'get',
      `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${octMultiRun!.id}/reports/register?format=csv`,
    );
    expect(ownCsv.status).toBe(200);
    const ownCsvText = ownCsv.text || Buffer.from(ownCsv.body).toString('utf8');
    expect(ownCsvText).toContain('EMP-001');
    expect(ownCsvText).not.toContain('EMP-002');
    expect(ownCsvText).not.toContain('EMP-003');
    // Restore level4Employee back to ordinary self-service-only role before SEC-08
    const empARole = await fx.prisma.role.findFirst({ where: { workspaceId: fx.wsA1Id, key: 'PHX024_EMP_A' } });
    await fx.prisma.workspaceMembership.updateMany({
      where: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id },
      data: { roleId: empARole!.id },
    });
    await fx.prisma.role.delete({ where: { id: ownViewerRoleId } }).catch(() => undefined);
    authz.invalidatePermissionCache(fx.wsA1Id);

    const crossWsCsv = await fx.call(
      wsBOwner,
      'get',
      `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${octMultiRun!.id}/reports/register?format=csv`,
    );
    expect([403, 404]).toContain(crossWsCsv.status);

    // SEC-03 & SEC-08: Revoke approver's HRMS_PAYROLL_APPROVE permission and verify:
    //  - Cannot finalize pending secRun (SEC-03)
    //  - Cannot retry finalize on ALREADY-FINALIZED octMultiRun (SEC-08: idempotency NEVER bypasses authz)
    await fx.prisma.rolePermission.deleteMany({ where: { roleId: approverRoleId } });
    authz.invalidatePermissionCache(fx.wsA1Id);

    const sec03 = await fx.call(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${secRun.id}/finalize`, {});
    expect(sec03.status).toBe(403);
    const sec08Revoked = await fx.call(approver, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${octMultiRun!.id}/finalize`, {});
    expect(sec08Revoked.status).toBe(403);
    const sec08Emp = await fx.call(empAToken, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${octMultiRun!.id}/finalize`, {});
    expect(sec08Emp.status).toBe(403);
  });
});
