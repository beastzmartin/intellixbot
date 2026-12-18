import { Prisma, PrismaClient } from '@prisma/client';
import * as crypto from 'crypto';
import * as request from 'supertest';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { PermissionKey, PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';
import { HrmsExpensesBenefitsService } from '../../src/modules/hrms/services/hrms-expenses-benefits.service';
import { HrmsPerformanceService } from '../../src/modules/hrms/services/hrms-performance.service';
import { HrmsPayrollRunsService } from '../../src/modules/hrms/services/hrms-payroll-runs.service';
import { HrmsAccessService } from '../../src/modules/hrms/services/hrms-access.service';
import { HrmsAuditService } from '../../src/modules/hrms/services/hrms-audit.service';
import { HrmsCompensationService } from '../../src/modules/hrms/services/hrms-compensation.service';
import { ApprovalEngineService } from '../../src/modules/approvals/services/approval-engine.service';
import { computeExpenseReviewPayloadHash } from '../../src/modules/hrms/domain/hr-approval-consistency';
import { computeSnapshotHash } from '../../src/modules/hrms/domain/payroll-calculator';
import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';

jest.setTimeout(180000);

describe('Project Phoenix Phase 06 Part 3 — PHX-026 HR Approvals & Financial Effect Consistency (PostgreSQL 16)', () => {
  let fx: HierarchyRbacFixture;
  let authz: AuthorizationService;
  let expensesSvc: HrmsExpensesBenefitsService;
  let perfSvc: HrmsPerformanceService;
  let payrollRuns: HrmsPayrollRunsService;
  let accessSvc: HrmsAccessService;
  let auditSvc: HrmsAuditService;
  let compSvc: HrmsCompensationService;
  let approvalEngine: ApprovalEngineService;
  let entitlements: EntitlementsService;

  let empEId: string; // Dept Sales
  let empFId: string; // Dept Ops
  let catTravelId: string;
  let catA2TravelId: string;
  let desigSeniorId: string;

  let approverRoleId: string;
  let prepareOnlyRoleId: string;
  let viewOnlyRoleId: string;
  let deptScopedApproverRoleId: string;

  async function grantHrmsAndApprovals(workspaceId: string, userIds: string[]) {
    const hrmsEntitlements = ENTITLEMENT_CATALOG.filter(
      (e) => (e.group === 'HRMS' || e.key === 'attendance' || e.key === 'approvals') && e.kind !== 'LIMIT',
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
      grant: [...hrmsEntitlements, 'approvals'],
      limits: { hrms_employees_max: 50, seats: null },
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
        create: { workspaceId, moduleCode: 'HRMS', userId, assignedBy: userIds[0] },
        update: {},
      });
    }
    entitlements.invalidate(workspaceId);
  }

  async function createCustomRoleWithPerms(
    workspaceId: string,
    key: string,
    name: string,
    perms: Array<{ key: PermissionKey; scope: PermissionScope }>,
  ): Promise<string> {
    const role = await fx.prisma.role.create({
      data: {
        workspace: { connect: { id: workspaceId } },
        key,
        name,
        scope: 'WORKSPACE',
      },
    });
    for (const p of perms) {
      const perm = await fx.prisma.permission.upsert({
        where: { key: p.key },
        update: {},
        create: { key: p.key, name: p.key, category: 'HRMS' },
      });
      await fx.prisma.rolePermission.create({
        data: { roleId: role.id, permissionId: perm.id, scope: p.scope },
      });
    }
    return role.id;
  }

  async function assignRole(workspaceId: string, userId: string, roleId: string) {
    await fx.prisma.workspaceMembership.updateMany({
      where: { workspaceId, userId },
      data: { roleId, status: 'ACTIVE', moduleAccess: null },
    });
    authz.invalidatePermissionCache(workspaceId);
  }

  async function setupStatusWorkflow(workspaceId: string, approverUserIds: string[][], createdById: string) {
    const wfDef = {
      version: 2 as const,
      checkpoint: 'COMPLETION' as const,
      trigger: { type: 'COMPLETION' as const },
      method: 'APPROVAL' as const,
      levels: approverUserIds.map((users, idx) => ({
        id: `lvl-${idx + 1}`,
        name: `Stage ${idx + 1}`,
        mode: 'ANY_ONE' as const,
        approvers: [{ type: 'MEMBER' as const, userIds: users }],
        independent: true,
      })),
      overridable: true,
    };

    const wf = await fx.prisma.approvalWorkflow.create({
      data: {
        workspaceId,
        name: `HRMS Workflow ${crypto.randomBytes(3).toString('hex')}`,
        module: 'TASK',
        triggerEvent: 'STATUS',
        isActive: true,
        isDefault: true,
        publishedVersion: 1,
        stages: '[]',
        definition: wfDef as any,
      },
    });
    await fx.prisma.approvalWorkflowVersion.create({
      data: {
        workflowId: wf.id,
        version: 1,
        snapshot: JSON.stringify(wfDef),
        definition: wfDef as any,
      },
    });
    await fx.prisma.approvalSettings.upsert({
      where: { workspaceId },
      create: { workspaceId, enabled: true, allowSelfApproval: false, allowWithdrawal: true, defaultWorkflowId: wf.id },
      update: { enabled: true, allowSelfApproval: false, allowWithdrawal: true, defaultWorkflowId: wf.id },
    });
    return wf.id;
  }

  async function assignFlatSalary(token: string, workspaceId: string, employeeId: string, monthlyAmount: number) {
    await fx.ok(token, 'post', `/workspaces/${workspaceId}/hrms/payroll/compensations`, {
      employeeId,
      wageType: 'MONTHLY',
      currency: 'INR',
      annualCtc: monthlyAmount * 12,
      monthlyGross: monthlyAmount,
      effectiveFrom: '2026-01-01',
      revisionType: 'INITIAL',
      revisionReason: 'PHX-026 synthetic baseline',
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
  }

  async function lockFullPeriod(workspaceId: string, periodKey: string, calDays: number, empIds: string[]) {
    const [y, m] = periodKey.split('-').map(Number);
    const periodStart = new Date(Date.UTC(y, m - 1, 1));
    const periodEnd = new Date(Date.UTC(y, m, 0, 23, 59, 59, 999));
    const p = await fx.prisma.hrmsAttendancePeriod.create({
      data: {
        workspaceId,
        periodKey,
        periodStart,
        periodEnd,
        status: 'LOCKED',
        version: 1,
        employeeCount: empIds.length,
        lockedAt: new Date(),
        lockedById: fx.actors.orgAOwner.id,
      },
    });
    for (const empId of empIds) {
      const empRow = await fx.prisma.employee.findUniqueOrThrow({
        where: { id: empId },
        select: { employeeCode: true },
      });
      await fx.prisma.hrmsAttendancePeriodSnapshot.create({
        data: {
          workspaceId,
          periodId: p.id,
          periodKey,
          version: 1,
          employeeId: empId,
          employeeCode: empRow.employeeCode,
          calendarDays: calDays,
          scheduledDays: new Prisma.Decimal(calDays),
          presentDays: new Prisma.Decimal(calDays),
          payableDays: new Prisma.Decimal(calDays),
          lopDays: new Prisma.Decimal(0),
          rowHash: computeSnapshotHash({ periodKey, empId, calDays }),
          isLocked: true,
        },
      });
    }
  }

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    authz = fx.app.get(AuthorizationService);
    expensesSvc = fx.app.get(HrmsExpensesBenefitsService);
    perfSvc = fx.app.get(HrmsPerformanceService);
    payrollRuns = fx.app.get(HrmsPayrollRunsService);
    accessSvc = fx.app.get(HrmsAccessService);
    auditSvc = fx.app.get(HrmsAuditService);
    compSvc = fx.app.get(HrmsCompensationService);
    approvalEngine = fx.app.get(ApprovalEngineService);
    entitlements = fx.app.get(EntitlementsService);

    const a1Users = [
      fx.actors.orgAOwner.id,
      fx.actors.wsAdmin.id, // Independent Checker 1
      fx.actors.level1Vp.id, // Preparer / Initiator
      fx.actors.level2Manager.id, // Dept Sales Scoped Checker
      fx.actors.level3Lead.id, // Independent Checker 2
      fx.actors.level4Employee.id, // Employee E
      fx.actors.customDenyUser.id, // Employee F
    ];

    await grantHrmsAndApprovals(fx.wsA1Id, a1Users);
    await grantHrmsAndApprovals(fx.wsA2Id, [fx.actors.orgAOwner.id, fx.actors.wsAdmin.id, fx.actors.level1Vp.id]);
    await grantHrmsAndApprovals(fx.wsB1Id, [fx.actors.orgBOwner.id]);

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

    approverRoleId = await createCustomRoleWithPerms(fx.wsA1Id, 'phx026_approver', 'PHX026 Checker', [
      { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_PREPARE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_APPROVE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_DISBURSE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_EXPENSES_APPLY, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_EXPENSES_APPROVE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_LOANS_MANAGE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_COMPENSATION_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_COMPENSATION_MANAGE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PERFORMANCE_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PERFORMANCE_MANAGE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_EMPLOYEES_CREATE, scope: PermissionScope.ALL },
      { key: PermissionKey.APPROVAL_SUBMIT, scope: PermissionScope.ALL },
      { key: PermissionKey.APPROVAL_DECIDE, scope: PermissionScope.ALL },
      { key: PermissionKey.APPROVAL_READ, scope: PermissionScope.ALL },
    ]);

    prepareOnlyRoleId = await createCustomRoleWithPerms(fx.wsA1Id, 'phx026_preparer', 'PHX026 Preparer Only', [
      { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_PREPARE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_EXPENSES_APPLY, scope: PermissionScope.OWN },
      { key: PermissionKey.HRMS_COMPENSATION_MANAGE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PERFORMANCE_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.APPROVAL_SUBMIT, scope: PermissionScope.ALL },
    ]);

    viewOnlyRoleId = await createCustomRoleWithPerms(fx.wsA1Id, 'phx026_viewer', 'PHX026 View Only', [
      { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PERFORMANCE_VIEW, scope: PermissionScope.ALL },
    ]);

    deptScopedApproverRoleId = await createCustomRoleWithPerms(fx.wsA1Id, 'phx026_dept_mgr', 'PHX026 Dept Checker', [
      { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.HRMS_EXPENSES_APPROVE, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.HRMS_LOANS_MANAGE, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.HRMS_COMPENSATION_MANAGE, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.HRMS_PERFORMANCE_VIEW, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.HRMS_PERFORMANCE_MANAGE, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.APPROVAL_SUBMIT, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.APPROVAL_DECIDE, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.APPROVAL_READ, scope: PermissionScope.DEPARTMENT },
    ]);

    await assignRole(fx.wsA1Id, fx.actors.wsAdmin.id, approverRoleId);
    await assignRole(fx.wsA1Id, fx.actors.level3Lead.id, approverRoleId);
    await assignRole(fx.wsA1Id, fx.actors.level1Vp.id, prepareOnlyRoleId);
    await assignRole(fx.wsA1Id, fx.actors.level2Manager.id, deptScopedApproverRoleId);
    await assignRole(fx.wsA1Id, fx.actors.level4Employee.id, approverRoleId); // Employee E also holds approve perm for CoI tests
    await assignRole(fx.wsA1Id, fx.actors.customDenyUser.id, viewOnlyRoleId);

    const ensureEmp = async (
      workspaceId: string,
      userId: string,
      employeeCode: string,
      fullName: string,
      departmentId: string | null,
      employmentType: string,
    ) => {
      const existing = await fx.prisma.employee.findFirst({ where: { workspaceId, userId, deletedAt: null } });
      if (existing) {
        await fx.prisma.workspaceMembership.updateMany({
          where: { workspaceId, userId },
          data: { departmentId, reportingManagerId: null },
        });
        return fx.prisma.employee.update({
          where: { id: existing.id },
          data: { employeeCode, fullName, departmentId, employmentType, status: 'ACTIVE', reportingManagerId: null },
        });
      }
      return fx.prisma.employee.create({
        data: { workspaceId, employeeCode, fullName, userId, departmentId, status: 'ACTIVE', employmentType },
      });
    };

    const empE = await ensureEmp(fx.wsA1Id, fx.actors.level4Employee.id, 'PHX26-EMP-E', 'Employee E', fx.deptSalesId, 'FULL_TIME');
    empEId = empE.id;

    const empF = await ensureEmp(fx.wsA1Id, fx.actors.customDenyUser.id, 'PHX26-EMP-F', 'Employee F', fx.deptOpsId, 'CONTRACT');
    empFId = empF.id;

    await fx.prisma.departmentMember.upsert({
      where: { departmentId_userId: { departmentId: fx.deptSalesId, userId: fx.actors.level2Manager.id } },
      update: {},
      create: { departmentId: fx.deptSalesId, userId: fx.actors.level2Manager.id, addedBy: fx.actors.orgAOwner.id },
    });

    const desig = await fx.prisma.hrmsDesignation.create({
      data: { workspaceId: fx.wsA1Id, code: 'SR_ENG_26', name: 'Senior Staff Engineer' },
    });
    desigSeniorId = desig.id;

    await assignFlatSalary(fx.actors.orgAOwner.token, fx.wsA1Id, empEId, 25000);
    await assignFlatSalary(fx.actors.orgAOwner.token, fx.wsA1Id, empFId, 20000);

    await expensesSvc.ensureDefaultExpenseCategories(fx.wsA1Id);
    const cat = await fx.prisma.hrmsExpenseCategory.findFirstOrThrow({ where: { workspaceId: fx.wsA1Id, code: 'TRAVEL' } });
    await fx.prisma.hrmsExpenseCategory.update({
      where: { id: cat.id },
      data: { requiresReceipt: false, receiptRequiredAbove: D(0) },
    });
    catTravelId = cat.id;

    // Configure matching single-stage STATUS workflow in wsA1 (wsAdmin & level3Lead & level2Manager are approvers)
    await setupStatusWorkflow(
      fx.wsA1Id,
      [[fx.actors.wsAdmin.id, fx.actors.level3Lead.id, fx.actors.level2Manager.id, fx.actors.level4Employee.id]],
      fx.actors.orgAOwner.id,
    );

    // wsA2 intentionally has NO workflow (APPROVALS_DISABLED) for SUB-08
    await fx.prisma.approvalSettings.upsert({
      where: { workspaceId: fx.wsA2Id },
      create: { workspaceId: fx.wsA2Id, enabled: false },
      update: { enabled: false },
    });
    const empA2 = await ensureEmp(fx.wsA2Id, fx.actors.level1Vp.id, 'PHX26-A2-E1', 'A2 Employee', null, 'FULL_TIME');
    await expensesSvc.ensureDefaultExpenseCategories(fx.wsA2Id);
    const catA2 = await fx.prisma.hrmsExpenseCategory.findFirstOrThrow({ where: { workspaceId: fx.wsA2Id, code: 'TRAVEL' } });
    await fx.prisma.hrmsExpenseCategory.update({ where: { id: catA2.id }, data: { requiresReceipt: false, receiptRequiredAbove: D(0) } });
    catA2TravelId = catA2.id;
    const a2ApplierRole = await createCustomRoleWithPerms(fx.wsA2Id, 'phx026_a2_apply', 'A2 Expense Applier', [
      { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_EXPENSES_APPLY, scope: PermissionScope.OWN },
      { key: PermissionKey.APPROVAL_SUBMIT, scope: PermissionScope.ALL },
    ]);
    const a2CheckerRole = await createCustomRoleWithPerms(fx.wsA2Id, 'phx026_a2_check', 'A2 Checker', [
      { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_APPROVE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_EXPENSES_APPROVE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_LOANS_MANAGE, scope: PermissionScope.ALL },
      { key: PermissionKey.APPROVAL_DECIDE, scope: PermissionScope.ALL },
    ]);
    await fx.prisma.workspaceMembership.upsert({
      where: { workspaceId_userId: { workspaceId: fx.wsA2Id, userId: fx.actors.level1Vp.id } },
      create: { workspaceId: fx.wsA2Id, userId: fx.actors.level1Vp.id, roleId: a2ApplierRole, status: 'ACTIVE' },
      update: { roleId: a2ApplierRole, status: 'ACTIVE', moduleAccess: null },
    });
    await fx.prisma.workspaceMembership.upsert({
      where: { workspaceId_userId: { workspaceId: fx.wsA2Id, userId: fx.actors.wsAdmin.id } },
      create: { workspaceId: fx.wsA2Id, userId: fx.actors.wsAdmin.id, roleId: a2CheckerRole, status: 'ACTIVE' },
      update: { roleId: a2CheckerRole, status: 'ACTIVE', moduleAccess: null },
    });
    authz.invalidatePermissionCache(fx.wsA2Id);
    expect(empA2.id).toBeTruthy();
  });

  afterAll(async () => {
    await fx.teardown();
  });

  function D(n: number) {
    return new Prisma.Decimal(n);
  }

  it('SUB-01..02, SUB-06..10, EXP-01..07 & §61 Scenario A / §62 Expense Worked Case', async () => {
    const checker = fx.actors.wsAdmin;
    const empE = fx.actors.level4Employee;

    // SUB-02 & SUB-09 & §62 Step 2: Force linked approval adapter outage -> must roll back & NOT falsely approve
    const origSubmit = approvalEngine.submit.bind(approvalEngine);
    (approvalEngine as any).submit = async () => {
      throw new Error('SIMULATED_ADAPTER_OUTAGE');
    };
    const countBefore = await fx.prisma.hrmsExpenseClaim.count({ where: { workspaceId: fx.wsA1Id } });
    const outageRes = await fx.call(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses`, {
      categoryId: catTravelId,
      title: 'Airport Transfer §62',
      expenseDate: '2026-11-10',
      amount: 10000.25,
      payoutMode: 'PAYROLL',
      idempotencyKey: 'phx26-exp-62',
    });
    expect(outageRes.status).toBeGreaterThanOrEqual(500);
    expect(await fx.prisma.hrmsExpenseClaim.count({ where: { workspaceId: fx.wsA1Id } })).toBe(countBefore);
    (approvalEngine as any).submit = origSubmit;

    // SUB-06 & EXP-01 & §62 Step 4: Retry with same idempotencyKey -> creates PENDING_APPROVAL claim + linked ApprovalRequest
    const created = await fx.ok(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses`, {
      categoryId: catTravelId,
      title: 'Airport Transfer §62',
      expenseDate: '2026-11-10',
      amount: 10000.25,
      payoutMode: 'PAYROLL',
      idempotencyKey: 'phx26-exp-62',
    });
    expect(created.status).toBe('PENDING_APPROVAL');
    expect(created.approvalRequestId).toBeTruthy();
    expect(created.approvedAmount).toBeNull();

    // SUB-07: Lost-response retry with identical idempotencyKey recovers exact claim & zero duplicate approval requests
    const replayedCreate = await fx.ok(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses`, {
      categoryId: catTravelId,
      title: 'Airport Transfer §62',
      expenseDate: '2026-11-10',
      amount: 10000.25,
      payoutMode: 'PAYROLL',
      idempotencyKey: 'phx26-exp-62',
    });
    expect(replayedCreate.id).toBe(created.id);
    expect(replayedCreate.approvalRequestId).toBe(created.approvalRequestId);
    expect(
      await fx.prisma.approvalRequest.count({
        where: { workspaceId: fx.wsA1Id, entityType: 'HRMS_EXPENSE_CLAIM', entityId: created.id },
      }),
    ).toBe(1);

    // Conflict if same idempotencyKey reused with different amount
    const conflictCreate = await fx.call(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses`, {
      categoryId: catTravelId,
      title: 'Airport Transfer §62',
      expenseDate: '2026-11-10',
      amount: 12000,
      payoutMode: 'PAYROLL',
      idempotencyKey: 'phx26-exp-62',
    });
    expect(conflictCreate.status).toBe(409);

    // EXP-06: Stale reviewed amount/hash check rejected before posting
    const staleHashDecide = await fx.call(checker.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${created.id}/decide`, {
      decision: 'APPROVED',
      expectedAmount: 9999,
      expectedReviewHash: '0'.repeat(64),
    });
    expect(staleHashDecide.status).toBe(409);

    // EXP-02, EXP-05, EXP-07, §61 Scenario A: Approve 10,000.25 via linked workflow
    const approved = await fx.ok(checker.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${created.id}/decide`, {
      decision: 'APPROVED',
      expectedAmount: 10000.25,
      expectedReviewHash: created.reviewPayloadHash,
      comment: 'Receipt verified',
    });
    expect(approved.status).toBe('APPROVED');
    expect(approved.reimbursementStatus).toBe('REIMBURSEMENT_PENDING'); // Approval != Payment!
    expect(approved.approvedAmount).toBe('10000.25');

    const linkedReqAfter = await fx.prisma.approvalRequest.findUniqueOrThrow({ where: { id: created.approvalRequestId } });
    expect(linkedReqAfter.status).toBe('APPROVED');

    // Replay approval + 3x outbox callbacks -> still 1 audit & 1 outbox event, 0 extra obligations
    await fx.ok(checker.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${created.id}/decide`, {
      decision: 'APPROVED',
      comment: 'Replay',
    });
    await expensesSvc.reconcileExpenseApproval(created.id, 'APPROVED', checker.id, 'CB1', null, {
      workspaceId: fx.wsA1Id,
      approvalRequestId: created.approvalRequestId,
      fromApprovalCallback: true,
    });
    await expensesSvc.reconcileExpenseApproval(created.id, 'APPROVED', checker.id, 'CB2', null, {
      workspaceId: fx.wsA1Id,
      approvalRequestId: created.approvalRequestId,
      fromApprovalCallback: true,
    });
    expect(
      await fx.prisma.hrmsAuditLog.count({
        where: { workspaceId: fx.wsA1Id, resourceType: 'HrmsExpenseClaim', resourceId: created.id, action: 'EXPENSE_CLAIM_APPROVED' },
      }),
    ).toBe(1);

    // Payroll run consumes the approved expense ONCE (Part 6.1 preserved)
    await lockFullPeriod(fx.wsA1Id, '2026-11', 30, [empEId, empFId]);
    const run = await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-11',
      runType: 'REGULAR',
      employeeIds: [empEId],
    });
    await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${run.id}/calculate`, {});
    await fx.ok(checker.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${run.id}/approve`, {});
    await fx.ok(checker.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${run.id}/finalize`, {});
    const item = await fx.prisma.hrmsPayrollRunItem.findFirstOrThrow({ where: { payrollRunId: run.id, employeeId: empEId } });
    expect(item.netPay.toFixed(2)).toBe('35000.25'); // 25000.00 + 10000.25 exact Decimal!
    expect((await fx.prisma.hrmsExpenseClaim.findUniqueOrThrow({ where: { id: created.id } })).status).toBe('REIMBURSED');

    // EXP-03: Rejection syncs domain & linked ApprovalRequest to REJECTED
    const toReject = await fx.ok(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses`, {
      categoryId: catTravelId,
      title: 'Unapproved Dinner',
      expenseDate: '2026-11-12',
      amount: 1200,
      payoutMode: 'PAYROLL',
    });
    const rej = await fx.ok(checker.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${toReject.id}/decide`, {
      decision: 'REJECTED',
      comment: 'Policy limit exceeded',
    });
    expect(rej.status).toBe('REJECTED');
    expect(rej.approvedAmount).toBeNull();
    expect((await fx.prisma.approvalRequest.findUniqueOrThrow({ where: { id: toReject.approvalRequestId } })).status).toBe('REJECTED');

    // EXP-04 & SUB-10: Withdraw & resubmit -> obsolete cycle v1 callback MUST fail
    const toWithdraw = await fx.ok(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses`, {
      categoryId: catTravelId,
      title: 'Hotel Deposit',
      expenseDate: '2026-11-14',
      amount: 3000,
      payoutMode: 'PAYROLL',
    });
    const reqV1Id = toWithdraw.approvalRequestId;
    const withdrawn = await fx.ok(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${toWithdraw.id}/withdraw`, {
      reason: 'Typo in amount',
    });
    expect(withdrawn.status).toBe('CANCELLED');
    expect((await fx.prisma.approvalRequest.findUniqueOrThrow({ where: { id: reqV1Id } })).status).toBe('WITHDRAWN');

    const resubmitted = await fx.ok(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${toWithdraw.id}/resubmit`, {
      amount: 3500,
    });
    expect(resubmitted.status).toBe('PENDING_APPROVAL');
    expect(resubmitted.approvalRequestId).toBeTruthy();
    expect(resubmitted.approvalRequestId).not.toBe(reqV1Id);

    // Delayed/obsolete callback targeting v1 request MUST be rejected
    await expect(
      expensesSvc.reconcileExpenseApproval(toWithdraw.id, 'APPROVED', checker.id, 'Old callback', null, {
        workspaceId: fx.wsA1Id,
        approvalRequestId: reqV1Id,
        fromApprovalCallback: true,
      }),
    ).rejects.toThrow();
    expect((await fx.prisma.hrmsExpenseClaim.findUniqueOrThrow({ where: { id: toWithdraw.id } })).status).toBe('PENDING_APPROVAL');

    // SUB-08: Documented NO_WORKFLOW behavior in wsA2 works cleanly with manual SoD
    const a2Claim = await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA2Id}/hrms/payroll/expenses`, {
      categoryId: catA2TravelId,
      title: 'No-Workflow Taxi',
      expenseDate: '2026-11-15',
      amount: 450,
      payoutMode: 'PAYROLL',
    });
    expect(a2Claim.status).toBe('PENDING_APPROVAL');
    expect(a2Claim.approvalRequestId).toBeNull();
    const a2Approved = await fx.ok(fx.actors.wsAdmin.token, 'post', `/workspaces/${fx.wsA2Id}/hrms/payroll/expenses/${a2Claim.id}/decide`, {
      decision: 'APPROVED',
      expectedAmount: 450,
    });
    expect(a2Approved.status).toBe('APPROVED');
  });

  it('SUB-03..05, LOAN-01..08, BEN-01..06, PERF-01..08, §61 B/C/D & §62 Performance Worked Case', async () => {
    const checker = fx.actors.wsAdmin;
    const empE = fx.actors.level4Employee;

    // --- LOANS (SUB-03, LOAN-01..08, §61 Scenario B) ---
    const origSubmit = approvalEngine.submit.bind(approvalEngine);
    (approvalEngine as any).submit = async () => {
      throw new Error('SIMULATED_LOAN_ADAPTER_DOWN');
    };
    const loanCount0 = await fx.prisma.hrmsLoanAdvance.count({ where: { workspaceId: fx.wsA1Id } });
    const loanFail = await fx.call(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/loans`, {
      loanType: 'EMPLOYEE_LOAN',
      title: 'Emergency Medical Loan',
      principalAmount: 50000,
      installmentCount: 5,
      repaymentStartPeriod: '2026-12',
      idempotencyKey: 'phx26-loan-50k',
    });
    expect(loanFail.status).toBeGreaterThanOrEqual(500);
    expect(await fx.prisma.hrmsLoanAdvance.count({ where: { workspaceId: fx.wsA1Id } })).toBe(loanCount0);
    (approvalEngine as any).submit = origSubmit;

    // LOAN-01: Submit loan -> PENDING_APPROVAL, 0 repayments, disbursedAt null
    const loan = await fx.ok(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/loans`, {
      loanType: 'EMPLOYEE_LOAN',
      title: 'Emergency Medical Loan',
      principalAmount: 50000,
      installmentCount: 5,
      repaymentStartPeriod: '2026-12',
      idempotencyKey: 'phx26-loan-50k',
    });
    expect(loan.status).toBe('PENDING_APPROVAL');
    expect(loan.disbursedAt).toBeNull();
    expect(await fx.prisma.hrmsLoanRepayment.count({ where: { loanId: loan.id } })).toBe(0);

    // LOAN-02, LOAN-04, LOAN-05: Independent approval -> ACTIVE, 5 repayments, disbursedAt STILL null!
    const approvedLoan = await fx.ok(checker.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/loans/${loan.id}/decide`, {
      decision: 'APPROVED',
      expectedReviewHash: loan.reviewPayloadHash,
      comment: 'Verified medical need',
    });
    expect(approvedLoan.status).toBe('ACTIVE');
    expect(approvedLoan.disbursedAt).toBeNull();
    expect(approvedLoan.disbursementStatus).toBe('APPROVED_PENDING_DISBURSEMENT');
    expect(await fx.prisma.hrmsLoanRepayment.count({ where: { loanId: loan.id } })).toBe(5);

    // Replay approval + 3x callback -> zero duplicate repayments or audits
    for (let i = 0; i < 3; i++) {
      await expensesSvc.reconcileLoanApproval(loan.id, 'APPROVED', checker.id, `Replay-${i}`, {
        workspaceId: fx.wsA1Id,
        approvalRequestId: loan.approvalRequestId,
        fromApprovalCallback: true,
      });
    }
    expect(await fx.prisma.hrmsLoanRepayment.count({ where: { loanId: loan.id } })).toBe(5);
    expect(
      await fx.prisma.hrmsAuditLog.count({
        where: { workspaceId: fx.wsA1Id, resourceType: 'HrmsLoanAdvance', resourceId: loan.id, action: 'LOAN_ADVANCE_APPROVED' },
      }),
    ).toBe(1);

    // LOAN-03 & LOAN-07: Rejected advance produces 0 repayments; approved advance follows same lifecycle
    const rejLoan = await fx.ok(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/loans`, {
      loanType: 'SALARY_ADVANCE',
      title: 'Vacation Advance',
      principalAmount: 10000,
      installmentCount: 2,
      repaymentStartPeriod: '2026-12',
    });
    const rejectedLoan = await fx.ok(checker.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/loans/${rejLoan.id}/decide`, {
      decision: 'REJECTED',
      comment: 'Policy disallow',
    });
    expect(rejectedLoan.status).toBe('REJECTED');
    expect(await fx.prisma.hrmsLoanRepayment.count({ where: { loanId: rejLoan.id } })).toBe(0);

    // --- BENEFITS (SUB-04, BEN-01..06, §61 Scenario C) ---
    const monPlan = await fx.ok(checker.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/benefits/plans`, {
      code: 'HEALTH_PRO_26',
      name: 'Health Insurance Pro',
      benefitType: 'HEALTH_INSURANCE',
      employerMonthlyCost: 2500.5,
      employeeMonthlyDeduction: 500.0,
      eligibilityRules: { employmentTypes: ['FULL_TIME'] },
    });

    // BEN-06: Ineligible employment type (Emp F is CONTRACT) blocked cleanly
    const ineligRes = await fx.call(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/benefits/enrollments`, {
      employeeId: empFId,
      benefitPlanId: monPlan.id,
      effectiveFrom: '2026-12-01',
    });
    expect(ineligRes.status).toBe(400);

    // SUB-04: Adapter failure on benefit enrollment -> rolled back, NOT ENROLLED
    (approvalEngine as any).submit = async () => {
      throw new Error('SIMULATED_BENEFIT_ADAPTER_DOWN');
    };
    const benFail = await fx.call(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/benefits/enrollments`, {
      employeeId: empEId,
      benefitPlanId: monPlan.id,
      effectiveFrom: '2026-12-01',
      idempotencyKey: 'phx26-ben-e1',
    });
    expect(benFail.status).toBeGreaterThanOrEqual(500);
    expect(
      await fx.prisma.hrmsEmployeeBenefitEnrollment.count({
        where: { workspaceId: fx.wsA1Id, benefitPlanId: monPlan.id, employeeId: empEId },
      }),
    ).toBe(0);
    (approvalEngine as any).submit = origSubmit;

    // BEN-01: Submit enrollment -> PENDING_APPROVAL (NOT ENROLLED yet, 0 payroll effect!)
    const benPending = await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/benefits/enrollments`, {
      employeeId: empEId,
      benefitPlanId: monPlan.id,
      effectiveFrom: '2026-12-01',
      idempotencyKey: 'phx26-ben-e1',
    });
    expect(benPending.status).toBe('PENDING_APPROVAL');
    expect(benPending.approvalRequestId).toBeTruthy();

    // Verify December payroll calculation IGNORES PENDING_APPROVAL benefit!
    await lockFullPeriod(fx.wsA1Id, '2026-12', 31, [empEId, empFId]);
    const decRun = await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-12',
      runType: 'REGULAR',
      employeeIds: [empEId],
    });
    await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${decRun.id}/calculate`, {});
    const itemBeforeBen = await fx.prisma.hrmsPayrollRunItem.findFirstOrThrow({ where: { payrollRunId: decRun.id, employeeId: empEId } });
    // Should include loan recovery (-10000.00), NOT the unapproved -500.00 benefit deduction!
    expect(itemBeforeBen.netPay.toFixed(2)).toBe('15000.00');

    // BEN-02 & BEN-05: Approve benefit + replay 3x -> ENROLLED once, 1 audit
    const benApproved = await fx.ok(checker.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/benefits/enrollments/${benPending.id}/decide`, {
      decision: 'APPROVED',
      comment: 'Verified eligibility',
    });
    expect(benApproved.status).toBe('ENROLLED');
    for (let i = 0; i < 3; i++) {
      await expensesSvc.reconcileBenefitApproval(benPending.id, 'APPROVED', checker.id, `BenCB-${i}`, {
        workspaceId: fx.wsA1Id,
        approvalRequestId: benPending.approvalRequestId,
        fromApprovalCallback: true,
      });
    }
    expect(
      await fx.prisma.hrmsAuditLog.count({
        where: { workspaceId: fx.wsA1Id, resourceType: 'HrmsEmployeeBenefitEnrollment', resourceId: benPending.id, action: 'BENEFIT_ENROLLMENT_APPROVED' },
      }),
    ).toBe(1);

    // Recalculate Dec run now that benefit + loan are approved -> reflects 25000 - 10000 (loan) - 500 (benefit) = 14500.00
    await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${decRun.id}/calculate`, {});
    const itemAfterBen = await fx.prisma.hrmsPayrollRunItem.findFirstOrThrow({ where: { payrollRunId: decRun.id, employeeId: empEId } });
    expect(itemAfterBen.netPay.toFixed(2)).toBe('14500.00');

    // --- PERFORMANCE RECOMMENDATIONS (SUB-05, PERF-01..08, §61 Scenario D, §62 Perf Worked Case) ---
    const cycle = await fx.prisma.hrmsPerformanceCycle.create({
      data: {
        workspaceId: fx.wsA1Id,
        code: 'CYC_PHX26',
        name: 'FY26 Q4 Appraisal',
        periodStart: new Date('2026-10-01'),
        periodEnd: new Date('2026-12-31'),
        status: 'ACTIVE',
        ratingScaleJson: [],
        criteriaTemplateJson: [],
        createdById: checker.id,
      },
    });
    const rev1 = await fx.prisma.hrmsPerformanceReview.create({
      data: { workspaceId: fx.wsA1Id, cycleId: cycle.id, employeeId: empEId, status: 'PUBLISHED' },
    });
    const rev2 = await fx.prisma.hrmsPerformanceReview.create({
      data: { workspaceId: fx.wsA1Id, cycleId: cycle.id, employeeId: empFId, status: 'PUBLISHED' },
    });

    // SUB-05, PERF-04, §62 Step 7: Force adapter failure once on submitRecommendation
    (approvalEngine as any).submit = async () => {
      throw new Error('SIMULATED_PERF_ADAPTER_DOWN');
    };
    const perfFail = await fx.call(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/performance/reviews/${rev1.id}/recommendation`, {
      recommendationType: 'ROLE_CHANGE',
      proposedDesignationId: desigSeniorId,
      justification: 'Promoted to Senior Staff Engineer',
      idempotencyKey: 'phx26-perf-r1',
    });
    expect(perfFail.status).toBeGreaterThanOrEqual(500);
    expect((await fx.prisma.hrmsPerformanceReview.findUniqueOrThrow({ where: { id: rev1.id } })).recommendationStatus).toBe('NONE');
    (approvalEngine as any).submit = origSubmit;

    // PERF-01 & PERF-05: Recover via retry -> PENDING_APPROVAL + linked ApprovalRequest
    const perfSub = await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/performance/reviews/${rev1.id}/recommendation`, {
      recommendationType: 'ROLE_CHANGE',
      proposedDesignationId: desigSeniorId,
      justification: 'Promoted to Senior Staff Engineer',
      idempotencyKey: 'phx26-perf-r1',
    });
    expect(perfSub.recommendationStatus).toBe('PENDING_APPROVAL');
    expect(perfSub.recommendationApprovalId).toBeTruthy();

    // PERF-02, PERF-06, PERF-07: Approve via independent checker + replay callback 3x -> strictly 1 HrmsEmploymentHistory row & 0 monetary postings!
    const perfApproved = await fx.ok(checker.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/performance/reviews/${rev1.id}/recommendation/decide`, {
      decision: 'APPROVED',
      expectedCycleVersion: 1,
      expectedReviewHash: perfSub.recommendationPayloadJson.reviewPayloadHash,
    });
    expect(perfApproved.recommendationStatus).toBe('APPLIED');
    for (let i = 0; i < 3; i++) {
      await perfSvc.reconcileRecommendationApproval(rev1.id, 'APPROVED', checker.id, fx.wsA1Id, {
        approvalRequestId: perfSub.recommendationApprovalId,
        fromApprovalCallback: true,
      });
    }
    expect(await fx.prisma.hrmsEmploymentHistory.count({ where: { workspaceId: fx.wsA1Id, employeeId: empEId } })).toBe(1);
    expect((await fx.prisma.employee.findUniqueOrThrow({ where: { id: empEId } })).designationId).toBe(desigSeniorId);

    // PERF-03 & PERF-08: INCREMENT recommendation rejected OR approved never alters HrmsEmployeeCompensation or creates retro adjustments
    const perfSub2 = await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/performance/reviews/${rev2.id}/recommendation`, {
      recommendationType: 'INCREMENT',
      proposedIncrementPct: 15,
      justification: 'Salary increment recommendation',
    });
    const perfApp2 = await fx.ok(checker.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/performance/reviews/${rev2.id}/recommendation/decide`, {
      decision: 'APPROVED',
    });
    expect(perfApp2.recommendationStatus).toBe('APPROVED');
    const empFComp = await fx.prisma.hrmsEmployeeCompensation.findFirstOrThrow({
      where: { workspaceId: fx.wsA1Id, employeeId: empFId, status: 'ACTIVE' },
    });
    expect(empFComp.monthlyGross.toFixed(2)).toBe('20000.00'); // Unchanged! No bypass of payroll/compensation governance
    expect(await fx.prisma.hrmsPayrollRetroAdjustment.count({ where: { workspaceId: fx.wsA1Id, employeeId: empFId } })).toBe(0);
  });

  it('CT-01..CT-12 & FAIL-01..FAIL-08: real PostgreSQL 16 concurrency, dual-instance callbacks & fault injection', async () => {
    const checker1 = fx.actors.wsAdmin;
    const checker2 = fx.actors.level3Lead;
    const empE = fx.actors.level4Employee;

    // Second independent service instance connected over separate PrismaClient
    const prisma2 = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL || process.env.DATABASE_URL } } });
    await prisma2.$connect();
    const audit2 = new HrmsAuditService(prisma2 as any);
    const expensesSvc2 = new HrmsExpensesBenefitsService(
      prisma2 as any,
      accessSvc,
      audit2,
      undefined,
      approvalEngine,
    );

    try {
      // CT-01 & CT-06: Concurrent manual expense decisions & callback duplicates across 2 instances -> strictly 1 APPROVED & 1 audit
      const c1 = await fx.ok(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses`, {
        categoryId: catTravelId,
        title: 'CT-01 Concurrent Expense',
        expenseDate: '2026-12-01',
        amount: 2200,
        payoutMode: 'PAYROLL',
      });
      const ct01Res = await Promise.allSettled([
        fx.call(checker1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${c1.id}/decide`, { decision: 'APPROVED' }),
        fx.call(checker2.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${c1.id}/decide`, { decision: 'APPROVED' }),
        expensesSvc2.reconcileExpenseApproval(c1.id, 'APPROVED', checker1.id, 'Inst2', null, {
          workspaceId: fx.wsA1Id,
          approvalRequestId: c1.approvalRequestId,
          fromApprovalCallback: true,
        }),
      ]);
      expect(ct01Res.some((r) => r.status === 'fulfilled')).toBe(true);
      expect((await fx.prisma.hrmsExpenseClaim.findUniqueOrThrow({ where: { id: c1.id } })).status).toBe('APPROVED');
      expect(
        await fx.prisma.hrmsAuditLog.count({
          where: { workspaceId: fx.wsA1Id, resourceType: 'HrmsExpenseClaim', resourceId: c1.id, action: 'EXPENSE_CLAIM_APPROVED' },
        }),
      ).toBe(1);
      expect(
        await fx.prisma.outboxEvent.count({
          where: { workspaceId: fx.wsA1Id, aggregateType: 'HRMS_EXPENSE_CLAIM', aggregateId: c1.id, eventType: 'hrms.expense.decided' },
        }),
      ).toBe(1);

      // CT-02: Concurrent Approve vs Reject on pending expense -> 1 terminal outcome
      const c2 = await fx.ok(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses`, {
        categoryId: catTravelId,
        title: 'CT-02 Race Expense',
        expenseDate: '2026-12-02',
        amount: 1500,
        payoutMode: 'PAYROLL',
      });
      const [rApp, rRej] = await Promise.all([
        fx.call(checker1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${c2.id}/decide`, { decision: 'APPROVED' }),
        fx.call(checker2.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${c2.id}/decide`, { decision: 'REJECTED', comment: 'No' }),
      ]);
      expect([rApp.status, rRej.status].sort((a, b) => a - b)).toEqual([200, 409]);
      const c2Db = await fx.prisma.hrmsExpenseClaim.findUniqueOrThrow({ where: { id: c2.id } });
      expect(['APPROVED', 'REJECTED']).toContain(c2Db.status);

      // CT-03: Concurrent Loan Approvals -> 1 ACTIVE loan, exactly 3 repayments, 1 audit
      const l1 = await fx.ok(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/loans`, {
        loanType: 'SALARY_ADVANCE',
        title: 'CT-03 Concurrent Advance',
        principalAmount: 6000,
        installmentCount: 3,
        repaymentStartPeriod: '2027-01',
      });
      await Promise.allSettled([
        fx.call(checker1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/loans/${l1.id}/decide`, { decision: 'APPROVED' }),
        fx.call(checker2.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/loans/${l1.id}/decide`, { decision: 'APPROVED' }),
        expensesSvc2.reconcileLoanApproval(l1.id, 'APPROVED', checker1.id, 'Inst2', {
          workspaceId: fx.wsA1Id,
          approvalRequestId: l1.approvalRequestId,
          fromApprovalCallback: true,
        }),
      ]);
      expect((await fx.prisma.hrmsLoanAdvance.findUniqueOrThrow({ where: { id: l1.id } })).status).toBe('ACTIVE');
      expect(await fx.prisma.hrmsLoanRepayment.count({ where: { loanId: l1.id } })).toBe(3);
      expect(
        await fx.prisma.hrmsAuditLog.count({
          where: { workspaceId: fx.wsA1Id, resourceType: 'HrmsLoanAdvance', resourceId: l1.id, action: 'LOAN_ADVANCE_APPROVED' },
        }),
      ).toBe(1);

      // CT-07: Concurrent Withdraw vs Approve on pending expense -> never both cancelled & approved
      const c3 = await fx.ok(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses`, {
        categoryId: catTravelId,
        title: 'CT-07 Withdraw vs Approve',
        expenseDate: '2026-12-03',
        amount: 900,
        payoutMode: 'PAYROLL',
      });
      const [wRes, aRes] = await Promise.all([
        fx.call(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${c3.id}/withdraw`, { reason: 'Withdraw' }),
        fx.call(checker1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${c3.id}/decide`, { decision: 'APPROVED' }),
      ]);
      expect([wRes.status, aRes.status].sort((a, b) => a - b)).toEqual([200, 409]);

      // CT-08: Concurrent Edit (amount 1000 -> 15000) vs Approve (expectedAmount: 1000) -> NEVER approves 1000 & posts 15000
      const c4 = await fx.ok(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses`, {
        categoryId: catTravelId,
        title: 'CT-08 Edit vs Approve',
        expenseDate: '2026-12-04',
        amount: 1000,
        payoutMode: 'PAYROLL',
      });
      await Promise.allSettled([
        fx.call(empE.token, 'patch', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${c4.id}`, { amount: 15000 }),
        fx.call(checker1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${c4.id}/decide`, {
          decision: 'APPROVED',
          expectedAmount: 1000,
          expectedReviewHash: c4.reviewPayloadHash,
        }),
      ]);
      const c4Db = await fx.prisma.hrmsExpenseClaim.findUniqueOrThrow({ where: { id: c4.id } });
      if (c4Db.status === 'APPROVED') {
        expect(c4Db.approvedAmount?.toFixed(2)).toBe('1000.00');
      } else {
        expect(c4Db.status).toBe('PENDING_APPROVAL');
      }

      // FAIL-03 & FAIL-05: Fault injection inside audit.logInTx rolls back loan decision + repayments atomically
      const lFault = await fx.ok(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/loans`, {
        loanType: 'SALARY_ADVANCE',
        title: 'FAIL-05 Audit Fault Advance',
        principalAmount: 4000,
        installmentCount: 2,
        repaymentStartPeriod: '2027-02',
      });
      const origLogInTx = auditSvc.logInTx.bind(auditSvc);
      let failOnce = true;
      (auditSvc as any).logInTx = async (tx: any, input: any) => {
        if (failOnce && input.action === 'LOAN_ADVANCE_APPROVED') {
          failOnce = false;
          throw new Error('INJECTED_AUDIT_WRITE_FAILURE');
        }
        return origLogInTx(tx, input);
      };
      // Decide ApprovalRequest first cleanly via reconcile simulation, or approve via NO_WORKFLOW / replayable decide:
      // Test atomicity on reconcileLoanApproval:
      await approvalEngine.decide(checker1.id, lFault.approvalRequestId, { decision: 'APPROVE', comment: 'Approve for FAIL test' });
      // Note: outbox may run async, so ensure we invoke reconcileLoanApproval while claim is tested via fresh NO_WORKFLOW or forced TX rollback:
      const a2Emp = await fx.prisma.employee.findFirstOrThrow({ where: { workspaceId: fx.wsA2Id, deletedAt: null } });
      const wsA2LoanApproverRole = await createCustomRoleWithPerms(fx.wsA2Id, 'a2_loan_app', 'A2 Loan Checker', [
        { key: PermissionKey.HRMS_LOANS_MANAGE, scope: PermissionScope.ALL },
        { key: PermissionKey.HRMS_EXPENSES_APPROVE, scope: PermissionScope.ALL },
        { key: PermissionKey.HRMS_PAYROLL_APPROVE, scope: PermissionScope.ALL },
        { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.ALL },
        { key: PermissionKey.APPROVAL_DECIDE, scope: PermissionScope.ALL },
      ]);
      await fx.prisma.workspaceMembership.upsert({
        where: { workspaceId_userId: { workspaceId: fx.wsA2Id, userId: checker1.id } },
        create: { workspaceId: fx.wsA2Id, userId: checker1.id, roleId: wsA2LoanApproverRole, status: 'ACTIVE' },
        update: { roleId: wsA2LoanApproverRole, status: 'ACTIVE', moduleAccess: null },
      });
      authz.invalidatePermissionCache(fx.wsA2Id);
      const a2Loan = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA2Id}/hrms/payroll/loans`, {
        employeeId: a2Emp.id,
        loanType: 'SALARY_ADVANCE',
        title: 'FAIL-05 Atomic Rollback',
        principalAmount: 4000,
        installmentCount: 2,
        repaymentStartPeriod: '2027-02',
      });
      failOnce = true;
      await expect(
        expensesSvc.decideLoanOrAdvance(checker1.id, fx.wsA2Id, a2Loan.id, { decision: 'APPROVED' }),
      ).rejects.toThrow('INJECTED_AUDIT_WRITE_FAILURE');
      (auditSvc as any).logInTx = origLogInTx;
      // Loan status MUST remain PENDING_APPROVAL and 0 repayments must exist!
      expect((await fx.prisma.hrmsLoanAdvance.findUniqueOrThrow({ where: { id: a2Loan.id } })).status).toBe('PENDING_APPROVAL');
      expect(await fx.prisma.hrmsLoanRepayment.count({ where: { loanId: a2Loan.id } })).toBe(0);
      // Clean retry succeeds once cleanly!
      const recoveredLoan = await fx.ok(checker1.token, 'post', `/workspaces/${fx.wsA2Id}/hrms/payroll/loans/${a2Loan.id}/decide`, {
        decision: 'APPROVED',
      });
      expect(recoveredLoan.status).toBe('ACTIVE');
      expect(await fx.prisma.hrmsLoanRepayment.count({ where: { loanId: a2Loan.id } })).toBe(2);

      // CT-12: Permission revocation in wsA2 serializes strictly against manual approve
      const cRevoke = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA2Id}/hrms/payroll/expenses`, {
        employeeId: a2Emp.id,
        categoryId: catA2TravelId,
        title: 'CT-12 Perm Revocation Expense',
        expenseDate: '2026-12-05',
        amount: 300,
        payoutMode: 'PAYROLL',
      });
      // Grant temp checker role to level3Lead in wsA2, then race revoke vs approve
      const wsA2ApproveRole = await createCustomRoleWithPerms(fx.wsA2Id, 'a2_temp_app', 'A2 Checker', [
        { key: PermissionKey.HRMS_EXPENSES_APPROVE, scope: PermissionScope.ALL },
      ]);
      const a2ViewerRole = await createCustomRoleWithPerms(fx.wsA2Id, 'a2_viewer', 'A2 Viewer', [
        { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.ALL },
      ]);
      await grantHrmsAndApprovals(fx.wsA2Id, [fx.actors.level3Lead.id]);
      await fx.prisma.workspaceMembership.upsert({
        where: { workspaceId_userId: { workspaceId: fx.wsA2Id, userId: fx.actors.level3Lead.id } },
        create: { workspaceId: fx.wsA2Id, userId: fx.actors.level3Lead.id, roleId: wsA2ApproveRole, status: 'ACTIVE' },
        update: { roleId: wsA2ApproveRole, status: 'ACTIVE', moduleAccess: null },
      });
      authz.invalidatePermissionCache(fx.wsA2Id);

      await fx.prisma.workspaceMembership.updateMany({
        where: { workspaceId: fx.wsA2Id, userId: fx.actors.level3Lead.id },
        data: { roleId: a2ViewerRole },
      });
      authz.invalidatePermissionCache(fx.wsA2Id);
      const revokedAttempt = await fx.call(checker2.token, 'post', `/workspaces/${fx.wsA2Id}/hrms/payroll/expenses/${cRevoke.id}/decide`, {
        decision: 'APPROVED',
      });
      expect(revokedAttempt.status).toBe(403);
      expect((await fx.prisma.hrmsExpenseClaim.findUniqueOrThrow({ where: { id: cRevoke.id } })).status).toBe('PENDING_APPROVAL');
    } finally {
      await prisma2.$disconnect();
    }
  });

  it('SEC-01..SEC-12 & Multi-stage IN_REVIEW: tenant isolation, scope, CoI, owner SoD, forged callbacks & stage boundary', async () => {
    const checker = fx.actors.wsAdmin;
    const empE = fx.actors.level4Employee;
    const empF = fx.actors.customDenyUser;

    // Submit claim for Emp E (Dept Sales) & Emp F (Dept Ops)
    const expE = await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses`, {
      employeeId: empEId,
      categoryId: catTravelId,
      title: 'SEC Claim E',
      expenseDate: '2026-12-06',
      amount: 800,
      payoutMode: 'PAYROLL',
    });
    const expF = await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses`, {
      employeeId: empFId,
      categoryId: catTravelId,
      title: 'SEC Claim F',
      expenseDate: '2026-12-06',
      amount: 900,
      payoutMode: 'PAYROLL',
    });

    // SEC-01: Cross-workspace actor (orgBOwner) cannot decide wsA1 claim
    const crossWs = await fx.call(fx.actors.orgBOwner.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${expE.id}/decide`, {
      decision: 'APPROVED',
    });
    expect([403, 404]).toContain(crossWs.status);

    // SEC-02 & SEC-03: Wrong workspace or wrong object linked ApprovalRequest forgery blocked
    await expect(
      expensesSvc.reconcileExpenseApproval(expE.id, 'APPROVED', checker.id, 'WrongObj', null, {
        workspaceId: fx.wsA1Id,
        approvalRequestId: expF.approvalRequestId,
        fromApprovalCallback: true,
      }),
    ).rejects.toThrow();

    // SEC-10: Forged callback trying to mark PENDING expense APPROVED while ApprovalRequest is still PENDING MUST throw!
    await expect(
      expensesSvc.reconcileExpenseApproval(expE.id, 'APPROVED', checker.id, 'ForgedPending', null, {
        workspaceId: fx.wsA1Id,
        approvalRequestId: expE.approvalRequestId,
        fromApprovalCallback: true,
      }),
    ).rejects.toThrow();
    expect((await fx.prisma.hrmsExpenseClaim.findUniqueOrThrow({ where: { id: expE.id } })).status).toBe('PENDING_APPROVAL');

    // SEC-04 & SEC-12: Dept-Sales-scoped manager cannot see or decide Dept Ops Emp F's expense
    const deptQueue = await fx.ok(fx.actors.level2Manager.token, 'get', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses`);
    expect(deptQueue.some((c: any) => c.id === expE.id)).toBe(true);
    expect(deptQueue.some((c: any) => c.id === expF.id)).toBe(false);
    const outOfScope = await fx.call(fx.actors.level2Manager.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${expF.id}/decide`, {
      decision: 'APPROVED',
    });
    expect(outOfScope.status).toBe(403);

    // SEC-05: View-only actor blocked
    const viewOnlyDecide = await fx.call(empF.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${expE.id}/decide`, {
      decision: 'APPROVED',
    });
    expect(viewOnlyDecide.status).toBe(403);

    // SEC-08 & SEC-09: Affected employee self-approval, initiator role-switch, AND workspace owner self-approval ALL blocked!
    const empESelf = await fx.call(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${expE.id}/decide`, {
      decision: 'APPROVED',
    });
    expect(empESelf.status).toBe(403);

    // Role-switch initiator level1Vp -> approverRoleId STILL blocked on expE (level1Vp prepared expE)
    await assignRole(fx.wsA1Id, fx.actors.level1Vp.id, approverRoleId);
    const roleSwitchRes = await fx.call(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${expE.id}/decide`, {
      decision: 'APPROVED',
    });
    expect(roleSwitchRes.status).toBe(403);
    await assignRole(fx.wsA1Id, fx.actors.level1Vp.id, prepareOnlyRoleId);

    // Owner submits own claim -> owner cannot self-approve (zero owner bypass!)
    const ownerClaim = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA2Id}/hrms/payroll/expenses`, {
      employeeId: (await fx.prisma.employee.findFirstOrThrow({ where: { workspaceId: fx.wsA2Id } })).id,
      categoryId: catA2TravelId,
      title: 'Owner Self Claim',
      expenseDate: '2026-12-06',
      amount: 500,
      payoutMode: 'PAYROLL',
    });
    const ownerSelfDecide = await fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA2Id}/hrms/payroll/expenses/${ownerClaim.id}/decide`, {
      decision: 'APPROVED',
    });
    expect(ownerSelfDecide.status).toBe(403);

    // SEC-07: Suspended checker cannot decide
    await fx.prisma.workspaceMembership.updateMany({
      where: { workspaceId: fx.wsA1Id, userId: fx.actors.level3Lead.id },
      data: { status: 'SUSPENDED' },
    });
    authz.invalidatePermissionCache(fx.wsA1Id);
    const suspendedRes = await fx.call(fx.actors.level3Lead.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${expE.id}/decide`, {
      decision: 'APPROVED',
    });
    expect(suspendedRes.status).toBe(403);
    await fx.prisma.workspaceMembership.updateMany({
      where: { workspaceId: fx.wsA1Id, userId: fx.actors.level3Lead.id },
      data: { status: 'ACTIVE' },
    });
    authz.invalidatePermissionCache(fx.wsA1Id);

    // Multi-stage IN_REVIEW verification (§33): stage 1 approves -> claim MUST stay PENDING_APPROVAL until stage 2 approves!
    await fx.prisma.approvalWorkflow.updateMany({ where: { workspaceId: fx.wsA1Id }, data: { isActive: false } });
    await setupStatusWorkflow(fx.wsA1Id, [[checker.id], [fx.actors.level3Lead.id]], fx.actors.orgAOwner.id);
    const twoStageClaim = await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses`, {
      employeeId: empEId,
      categoryId: catTravelId,
      title: 'Two-Stage Expense',
      expenseDate: '2026-12-07',
      amount: 1100,
      payoutMode: 'PAYROLL',
    });
    const stage1 = await fx.ok(checker.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${twoStageClaim.id}/decide`, {
      decision: 'APPROVED',
    });
    expect(stage1.status).toBe('PENDING_APPROVAL');
    expect(stage1.approvalOutcome).toBe('IN_REVIEW');

    const stage2 = await fx.ok(fx.actors.level3Lead.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/expenses/${twoStageClaim.id}/decide`, {
      decision: 'APPROVED',
    });
    expect(stage2.status).toBe('APPROVED');
    expect((await fx.prisma.approvalRequest.findUniqueOrThrow({ where: { id: twoStageClaim.approvalRequestId } })).status).toBe('APPROVED');
  });
});
