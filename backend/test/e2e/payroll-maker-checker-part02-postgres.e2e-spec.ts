import { Prisma, PrismaClient } from '@prisma/client';
import * as crypto from 'crypto';
import * as request from 'supertest';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { PermissionKey, PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';
import { HrmsPayrollRunsService } from '../../src/modules/hrms/services/hrms-payroll-runs.service';
import { HrmsAccessService } from '../../src/modules/hrms/services/hrms-access.service';
import { HrmsAuditService } from '../../src/modules/hrms/services/hrms-audit.service';
import { HrmsStatutoryService } from '../../src/modules/hrms/services/hrms-statutory.service';
import { HrmsCompensationService } from '../../src/modules/hrms/services/hrms-compensation.service';
import { SecretBoxService } from '../../src/modules/auth/services/secret-box.service';
import { OutboxService } from '../../src/modules/events/services/outbox.service';
import { computeSnapshotHash } from '../../src/modules/hrms/domain/payroll-calculator';
import { JwtService } from '@nestjs/jwt';
import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';

jest.setTimeout(180000);

describe('Project Phoenix Phase 06 Part 2 — PHX-025 Maker-Checker, Retro Adjustments, Reversals, Concurrency, Failure Injection & Security (PostgreSQL 16)', () => {
  let fx: HierarchyRbacFixture;
  let authz: AuthorizationService;
  let payrollRuns: HrmsPayrollRunsService;
  let accessSvc: HrmsAccessService;
  let auditSvc: HrmsAuditService;
  let secretBox: SecretBoxService;
  let statutorySvc: HrmsStatutoryService;
  let compSvc: HrmsCompensationService;
  let outboxSvc: OutboxService;
  let jwtService: JwtService;
  let entitlements: EntitlementsService;

  let empEId: string; // Employee E in deptSalesId (primary affected employee, ₹25,000)
  let empFId: string; // Employee F in deptOpsId (out-of-scope for deptSales manager, ₹20,000)

  let userAPreparerOnlyRoleId: string;
  let userAApproverOnlyRoleId: string;
  let userADualRoleId: string;
  let checkerRoleId: string;
  let deptScopedApproverRoleId: string;
  let empERoleId: string;

  async function grantHrmsSubscription(workspaceId: string, userIds: string[]) {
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
  }

  async function createCustomRole(
    workspaceId: string,
    key: string,
    name: string,
    perms: Array<{ key: PermissionKey; scope: PermissionScope }>,
  ) {
    const role = await fx.prisma.role.create({
      data: {
        workspace: { connect: { id: workspaceId } },
        key,
        name,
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
    return role.id;
  }

  async function assignRoleToUser(workspaceId: string, userId: string, roleId: string) {
    await fx.prisma.workspaceMembership.updateMany({
      where: { workspaceId, userId },
      data: { roleId, status: 'ACTIVE', moduleAccess: null },
    });
    authz.invalidatePermissionCache(workspaceId);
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
      revisionReason: 'PHX-025 synthetic baseline salary',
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

  async function lockFullPeriod(workspaceId: string, periodKey: string, calDays: number, empPairs: Array<[string, string]>) {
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
        employeeCount: empPairs.length,
        lockedById: fx.actors.orgAOwner.id,
        lockedAt: new Date(),
      },
    });
    for (const [eId, code] of empPairs) {
      await fx.prisma.hrmsAttendancePeriodSnapshot.create({
        data: {
          workspaceId,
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
  }

  async function issueFreshJwtForActor(userId: string): Promise<string> {
    const user = await fx.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    fx.limiter.memoryStore.clear();
    const challenge = await request(fx.app.getHttpServer())
      .post('/api/v1/auth/send-otp')
      .send({ phoneNumber: user.phoneNumber });
    fx.limiter.memoryStore.clear();
    const verified = await request(fx.app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ challengeId: challenge.body.data.challengeId, otp: '246810' });
    return verified.body.data.tokens.accessToken as string;
  }

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    authz = fx.app.get(AuthorizationService);
    payrollRuns = fx.app.get(HrmsPayrollRunsService);
    accessSvc = fx.app.get(HrmsAccessService);
    auditSvc = fx.app.get(HrmsAuditService);
    secretBox = fx.app.get(SecretBoxService);
    statutorySvc = fx.app.get(HrmsStatutoryService);
    compSvc = fx.app.get(HrmsCompensationService);
    outboxSvc = fx.app.get(OutboxService);
    jwtService = fx.app.get(JwtService);
    entitlements = fx.app.get(EntitlementsService);

    await grantHrmsSubscription(fx.wsA1Id, [
      fx.actors.orgAOwner.id,
      fx.actors.wsAdmin.id, // User A (Preparer / dual-role)
      fx.actors.level1Vp.id, // User B (Checker 1)
      fx.actors.level2Manager.id, // User D (Dept-scoped Approver)
      fx.actors.level3Lead.id, // User B2 (Checker 2 for CT-01/02)
      fx.actors.level4Employee.id, // Employee E (Affected Employee)
      fx.actors.privateCreator.id, // Employee F (Out-of-scope employee in deptOps)
    ]);
    await grantHrmsSubscription(fx.wsB1Id, [fx.actors.orgBOwner.id]);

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

    // Create explicit roles for PHX-025 test matrix
    userAPreparerOnlyRoleId = await createCustomRole(fx.wsA1Id, 'PHX025_PREP_ONLY', 'Preparer Only', [
      { key: PermissionKey.HRMS_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_PREPARE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_COMPENSATION_MANAGE, scope: PermissionScope.ALL },
      { key: PermissionKey.EMPLOYEES_VIEW, scope: PermissionScope.ALL },
    ]);
    userAApproverOnlyRoleId = await createCustomRole(fx.wsA1Id, 'PHX025_APP_ONLY', 'Approver Only', [
      { key: PermissionKey.HRMS_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_APPROVE, scope: PermissionScope.ALL },
      { key: PermissionKey.EMPLOYEES_VIEW, scope: PermissionScope.ALL },
    ]);
    userADualRoleId = await createCustomRole(fx.wsA1Id, 'PHX025_DUAL_ROLE', 'Dual Preparer & Approver', [
      { key: PermissionKey.HRMS_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_PREPARE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_APPROVE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_COMPENSATION_MANAGE, scope: PermissionScope.ALL },
      { key: PermissionKey.EMPLOYEES_VIEW, scope: PermissionScope.ALL },
    ]);
    checkerRoleId = await createCustomRole(fx.wsA1Id, 'PHX025_CHECKER', 'Independent Checker', [
      { key: PermissionKey.HRMS_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_APPROVE, scope: PermissionScope.ALL },
      { key: PermissionKey.EMPLOYEES_VIEW, scope: PermissionScope.ALL },
    ]);
    deptScopedApproverRoleId = await createCustomRole(fx.wsA1Id, 'PHX025_DEPT_CHECKER', 'Dept Scoped Approver', [
      { key: PermissionKey.HRMS_VIEW, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.HRMS_PAYROLL_APPROVE, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.EMPLOYEES_VIEW, scope: PermissionScope.DEPARTMENT },
    ]);
    empERoleId = await createCustomRole(fx.wsA1Id, 'PHX025_EMP_E', 'Employee E Self-Service', [
      { key: PermissionKey.HRMS_PAYSLIPS_SELF_VIEW, scope: PermissionScope.OWN },
      { key: PermissionKey.WORKPLACE_PROFILE_VIEW, scope: PermissionScope.OWN },
    ]);

    await assignRoleToUser(fx.wsA1Id, fx.actors.wsAdmin.id, userAPreparerOnlyRoleId);
    await assignRoleToUser(fx.wsA1Id, fx.actors.level1Vp.id, checkerRoleId);
    await assignRoleToUser(fx.wsA1Id, fx.actors.level3Lead.id, checkerRoleId);
    await assignRoleToUser(fx.wsA1Id, fx.actors.level2Manager.id, deptScopedApproverRoleId);
    await assignRoleToUser(fx.wsA1Id, fx.actors.level4Employee.id, empERoleId);

    const ensureEmp = async (userId: string, code: string, fullName: string, deptId: string, email: string) => {
      const existing = await fx.prisma.employee.findFirst({ where: { workspaceId: fx.wsA1Id, userId, deletedAt: null } });
      if (existing) {
        const up = await fx.prisma.employee.update({
          where: { id: existing.id },
          data: { employeeCode: code, fullName, departmentId: deptId, status: 'ACTIVE', archivedAt: null, joiningDate: new Date('2026-01-01T00:00:00Z') },
        });
        return up.id;
      }
      const created = await fx.prisma.employee.create({
        data: { workspaceId: fx.wsA1Id, userId, employeeCode: code, fullName, email, departmentId: deptId, status: 'ACTIVE', employmentType: 'FULL_TIME', joiningDate: new Date('2026-01-01T00:00:00Z') },
      });
      return created.id;
    };

    empEId = await ensureEmp(fx.actors.level4Employee.id, 'EMP-E01', 'Employee Echo', fx.deptSalesId, 'emp.echo@phx025.test');
    empFId = await ensureEmp(fx.actors.privateCreator.id, 'EMP-F01', 'Employee Foxtrot', fx.deptOpsId, 'emp.foxtrot@phx025.test');

    // Ensure level2Manager manages deptSalesId (EMP-E01 in scope, EMP-F01 out of scope)
    await fx.prisma.department.update({ where: { id: fx.deptSalesId }, data: { managerId: fx.actors.level2Manager.id } });
    await fx.prisma.departmentMember.deleteMany({ where: { userId: fx.actors.level2Manager.id, departmentId: fx.deptOpsId } });
    await fx.prisma.departmentMember.upsert({
      where: { departmentId_userId: { departmentId: fx.deptSalesId, userId: fx.actors.level2Manager.id } },
      create: { departmentId: fx.deptSalesId, userId: fx.actors.level2Manager.id, addedBy: fx.actors.orgAOwner.id },
      update: {},
    });

    await assignFlatSalary(fx.actors.orgAOwner.token, fx.wsA1Id, empEId, 25000);
    await assignFlatSalary(fx.actors.orgAOwner.token, fx.wsA1Id, empFId, 20000);

    for (const [pk, days] of [
      ['2026-12', 31],
      ['2026-11', 30],
      ['2026-10', 31],
      ['2026-09', 30],
      ['2026-08', 31],
      ['2026-07', 31],
      ['2026-06', 30],
      ['2026-05', 31],
      ['2026-04', 30],
      ['2026-03', 31],
    ] as const) {
      await lockFullPeriod(fx.wsA1Id, pk, days, [
        [empEId, 'EMP-E01'],
        [empFId, 'EMP-F01'],
      ]);
    }
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('MC-01..MC-10, RETRO-01..RETRO-08 & §46 Scenario A: strict maker-checker, role-switch/session/owner/conflict protection, exact Decimal +₹2,000.25 retro reconciliation', async () => {
    const userA = fx.actors.wsAdmin;
    const userB = fx.actors.level1Vp;
    const owner = fx.actors.orgAOwner;
    const empE = fx.actors.level4Employee;

    // 1. Baseline finalized 2026-11 regular payroll for EMP-E01 (₹25,000.00)
    const novRun = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-11',
      runType: 'REGULAR',
      employeeIds: [empEId],
      notes: 'Nov 2026 baseline regular run',
    });
    expect(novRun.totalNetPay).toBe('25000.00');
    await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${novRun.id}/submit`, {});
    await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${novRun.id}/approve`, {});
    await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${novRun.id}/finalize`, {});
    await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${novRun.id}/publish-payslips`, {});

    // MC-09: Single-owner workspace has NO implicit owner self-approval bypass on approveRun
    const ownerRun = await fx.ok(owner.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-11',
      runType: 'OFF_CYCLE',
      employeeIds: [empEId],
      notes: 'Owner prepared run',
    });
    await fx.ok(owner.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${ownerRun.id}/submit`, {});
    const ownerSelfApproveRun = await fx.call(owner.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${ownerRun.id}/approve`, {});
    expect(ownerSelfApproveRun.status).toBe(403);
    expect((await fx.prisma.hrmsPayrollRun.findUnique({ where: { id: ownerRun.id } }))!.status).toBe('PENDING_APPROVAL');

    // MC-10: Forged createdById / approvedById rejected by strict DTO validation
    const forgedSubmit = await fx.call(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments`, {
      employeeId: empEId,
      sourceRunId: novRun.id,
      sourcePeriodKey: '2026-11',
      targetPeriodKey: '2026-12',
      deltaCategory: 'SALARY_REVISION',
      deltaAmount: 2000.25,
      reason: 'Forged actor test',
      createdById: userB.id,
    });
    expect(forgedSubmit.status).toBe(400);

    // MC-01 & RETRO-01 & RETRO-06: User A submits +₹2,000.25 retro correction -> PENDING_REVIEW, 0 posted change
    const retro1 = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments`, {
      employeeId: empEId,
      sourceRunId: novRun.id,
      sourcePeriodKey: '2026-11',
      targetPeriodKey: '2026-12',
      deltaCategory: 'SALARY_REVISION',
      deltaAmount: 2000.25,
      reason: 'Approved shift differential backpay +2000.25',
      idempotencyKey: 'mc01-retro-1',
    });
    expect(retro1.status).toBe('PENDING_REVIEW');
    expect(retro1.createdById).toBe(userA.id);
    expect(retro1.approvedById).toBeNull();
    expect(Number(retro1.deltaAmount)).toBe(2000.25);
    expect(retro1.reviewPayloadHash).toBeTruthy();

    // Original Nov 2026 payroll remains ₹25,000.00
    expect((await fx.prisma.hrmsPayrollRun.findUnique({ where: { id: novRun.id } }))!.totalNetPay.toFixed(2)).toBe('25000.00');

    // MC-02: User A attempts same-role self-approval (PREPARE only -> 403)
    const mc02 = await fx.call(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retro1.id}/decide`, {
      decision: 'APPROVE',
    });
    expect(mc02.status).toBe(403);
    expect((await fx.prisma.hrmsPayrollRetroAdjustment.findUnique({ where: { id: retro1.id } }))!.status).toBe('PENDING_REVIEW');

    // MC-03: User A switches workspace role to APPROVER ONLY -> STILL 403 (same person identity!)
    await assignRoleToUser(fx.wsA1Id, userA.id, userAApproverOnlyRoleId);
    const mc03 = await fx.call(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retro1.id}/decide`, {
      decision: 'APPROVE',
    });
    expect(mc03.status).toBe(403);
    expect((await fx.prisma.hrmsPayrollRetroAdjustment.findUnique({ where: { id: retro1.id } }))!.status).toBe('PENDING_REVIEW');

    // MC-04: User A holds BOTH PREPARE and APPROVE simultaneously -> STILL 403
    await assignRoleToUser(fx.wsA1Id, userA.id, userADualRoleId);
    const mc04 = await fx.call(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retro1.id}/decide`, {
      decision: 'APPROVE',
    });
    expect(mc04.status).toBe(403);

    // MC-05: User A obtains a brand-new JWT session -> STILL 403
    const freshUserAToken = await issueFreshJwtForActor(userA.id);
    const mc05 = await fx.call(freshUserAToken, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retro1.id}/decide`, {
      decision: 'APPROVE',
    });
    expect(mc05.status).toBe(403);

    // MC-08: Affected Employee E temporarily granted APPROVE attempts to approve own retro -> 403 SELF_APPROVAL_DISALLOWED
    await assignRoleToUser(fx.wsA1Id, empE.id, checkerRoleId);
    const mc08 = await fx.call(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retro1.id}/decide`, {
      decision: 'APPROVE',
    });
    expect(mc08.status).toBe(403);
    await assignRoleToUser(fx.wsA1Id, empE.id, empERoleId);

    // MC-09 (retro): Owner submits a retro and tries to self-approve -> 403 (no implicit owner bypass!)
    const ownerRetro = await fx.ok(owner.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments`, {
      employeeId: empEId,
      sourceRunId: novRun.id,
      sourcePeriodKey: '2026-11',
      targetPeriodKey: '2026-12',
      deltaAmount: 500,
      reason: 'Owner retro single-owner check',
    });
    const mc09Retro = await fx.call(owner.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${ownerRetro.id}/decide`, {
      decision: 'APPROVE',
    });
    expect(mc09Retro.status).toBe(403);
    // Clean up ownerRetro by rejecting via User B so it doesn't interfere with Scenario A totals
    await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${ownerRetro.id}/decide`, {
      decision: 'REJECT',
      note: 'Cleanup after MC-09 verification',
    });

    // MC-07 & RETRO-03: Independent User B rejects retro1 -> REJECTED, 0 financial posting
    const rej1 = await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retro1.id}/decide`, {
      decision: 'REJECT',
      note: 'Missing supporting approval memo',
    });
    expect(rej1.status).toBe('REJECTED');
    expect(rej1.approvedById).toBe(userB.id);

    // RETRO-05: Attempting to approve already-REJECTED retro1 -> 409 RETRO_ALREADY_DECIDED
    const flipRejected = await fx.call(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retro1.id}/decide`, {
      decision: 'APPROVE',
    });
    expect(flipRejected.status).toBe(409);

    // Fresh eligible correction request (+₹2,000.25) for Scenario A + RETRO-08 reviewed payload binding
    const retro2 = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments`, {
      employeeId: empEId,
      sourceRunId: novRun.id,
      sourcePeriodKey: '2026-11',
      targetPeriodKey: '2026-12',
      deltaCategory: 'SALARY_REVISION',
      deltaAmount: 2000.25,
      reason: 'Verified backpay +2000.25',
    });
    const reviewedHash = retro2.reviewPayloadHash;

    // RETRO-08: Preparer alters pending amount to +₹20,000.00 -> checker approving stale reviewed amount 2000.25 / hash MUST fail 409!
    await fx.ok(userA.token, 'patch', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retro2.id}`, {
      deltaAmount: 20000.0,
    });
    const staleApprove = await fx.call(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retro2.id}/decide`, {
      decision: 'APPROVE',
      expectedDeltaAmount: 2000.25,
      expectedReviewHash: reviewedHash,
    });
    expect(staleApprove.status).toBe(409);

    // Restore to 2000.25 and approve cleanly with matching hash (MC-06, RETRO-02, RETRO-06)
    const restoredRetro2 = await fx.ok(userA.token, 'patch', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retro2.id}`, {
      deltaAmount: 2000.25,
    });
    const app2 = await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retro2.id}/decide`, {
      decision: 'APPROVE',
      expectedDeltaAmount: 2000.25,
      expectedReviewHash: restoredRetro2.reviewPayloadHash,
      note: 'Verified exact +2000.25',
    });
    expect(app2.status).toBe('APPROVED');
    expect(app2.approvedById).toBe(userB.id);
    expect(Number(app2.deltaAmount)).toBe(2000.25);

    // Post-approval edit MUST be rejected 409
    const postAppEdit = await fx.call(userA.token, 'patch', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retro2.id}`, {
      deltaAmount: 99999,
    });
    expect(postAppEdit.status).toBe(409);

    // RETRO-04: Retry identical approval -> idempotent 200, 1 audit, 1 outbox
    const app2Retry = await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retro2.id}/decide`, {
      decision: 'APPROVE',
    });
    expect(app2Retry.status).toBe('APPROVED');
    expect(
      await fx.prisma.hrmsAuditLog.count({
        where: { workspaceId: fx.wsA1Id, resourceId: retro2.id, action: 'RETRO_ADJUSTMENT_APPROVED' },
      }),
    ).toBe(1);
    expect(
      await fx.prisma.outboxEvent.count({
        where: { workspaceId: fx.wsA1Id, aggregateId: retro2.id, eventType: 'hrms.payroll.retro_decided' },
      }),
    ).toBe(1);

    // RETRO-05: Rejecting already-APPROVED retro2 -> 409
    const rejectApproved = await fx.call(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retro2.id}/decide`, {
      decision: 'REJECT',
    });
    expect(rejectApproved.status).toBe(409);

    // RETRO-07 & §46 Scenario A reconciliation: Nov 2026 finalized run stays ₹25,000.00;
    // Dec 2026 regular run applies exact +₹2,000.25 -> ₹27,000.25!
    const decRun = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-12',
      runType: 'REGULAR',
      employeeIds: [empEId],
      notes: 'Dec 2026 applying approved +2000.25 retro',
    });
    expect(decRun.totalNetPay).toBe('27000.25');
    await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${decRun.id}/submit`, {});
    await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${decRun.id}/approve`, {});
    const decFin = await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${decRun.id}/finalize`, {});
    expect(decFin.status).toBe('FINALIZED');
    expect(decFin.totalNetPay).toBe('27000.25');
    expect((await fx.prisma.hrmsPayrollRetroAdjustment.findUnique({ where: { id: retro2.id } }))!.status).toBe('APPLIED');
    expect((await fx.prisma.hrmsPayrollRun.findUnique({ where: { id: novRun.id } }))!.totalNetPay.toFixed(2)).toBe('25000.00');

    // Restore userA to dual role for subsequent tests
    await assignRoleToUser(fx.wsA1Id, userA.id, userADualRoleId);
  });

  it('REV-01..REV-10 & §46 Scenarios B & C: two-step retro reversal (-₹2,000.25 -> ₹25,000.00) and full payroll-run reversal (-₹25,000.00 -> ₹0.00) preserving historical payslips & Part 6.1 replacement', async () => {
    const userA = fx.actors.wsAdmin;
    const userB = fx.actors.level1Vp;
    const empE = fx.actors.level4Employee;

    // --- Scenario B: Retro Reversal (REV-01, REV-02, REV-03, REV-08) ---
    const appliedRetro = await fx.prisma.hrmsPayrollRetroAdjustment.findFirstOrThrow({
      where: { workspaceId: fx.wsA1Id, employeeId: empEId, status: 'APPLIED', targetPeriodKey: '2026-12' },
    });
    expect(appliedRetro.deltaAmount.toFixed(2)).toBe('2000.25');

    // REV-01: User A initiates retro reversal -> PENDING_REVIEW, original stays APPLIED, posted total stays ₹27,000.25!
    const revReq = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${appliedRetro.id}/reverse`, {
      reason: 'Retro adjustment superseded by policy review',
      idempotencyKey: 'rev01-retro-rev',
    });
    expect(revReq.status).toBe('PENDING_REVIEW');
    expect(revReq.reversalRequest.status).toBe('PENDING_REVIEW');
    expect(revReq.reversalRequest.reversalOfId).toBe(appliedRetro.id);
    expect(Number(revReq.reversalRequest.deltaAmount)).toBe(-2000.25);
    expect((await fx.prisma.hrmsPayrollRetroAdjustment.findUnique({ where: { id: appliedRetro.id } }))!.status).toBe('APPLIED');

    // REV-03: User A cannot self-approve their own retro reversal
    const rev03Self = await fx.call(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${revReq.reversalRequest.id}/decide`, {
      decision: 'APPROVE',
    });
    expect(rev03Self.status).toBe(403);
    expect((await fx.prisma.hrmsPayrollRetroAdjustment.findUnique({ where: { id: appliedRetro.id } }))!.status).toBe('APPLIED');

    // REV-02: Independent User B approves retro reversal -> original becomes REVERSED, counter -2000.25 becomes APPROVED
    const revApproved = await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${revReq.reversalRequest.id}/decide`, {
      decision: 'APPROVE',
      note: 'Independent approval of retro reversal',
    });
    expect(revApproved.status).toBe('APPROVED');
    expect(revApproved.approvedById).toBe(userB.id);
    const origAfterRev = await fx.prisma.hrmsPayrollRetroAdjustment.findUniqueOrThrow({ where: { id: appliedRetro.id } });
    expect(origAfterRev.status).toBe('REVERSED');
    expect(origAfterRev.reversedById).toBe(userB.id);

    // Exact Scenario B reconciliation: 27,000.25 + (-2,000.25) = 25,000.00
    const decRun = await fx.prisma.hrmsPayrollRun.findFirstOrThrow({
      where: { workspaceId: fx.wsA1Id, periodKey: '2026-12', runType: 'REGULAR', status: 'FINALIZED' },
    });
    const scenarioBReconciled = decRun.totalNetPay.plus(new Prisma.Decimal(revApproved.deltaAmount));
    expect(scenarioBReconciled.toFixed(2)).toBe('25000.00');

    // Retry retro reversal approval -> idempotent, still 1 audit & 1 outbox
    const revApprovedRetry = await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${revReq.reversalRequest.id}/decide`, {
      decision: 'APPROVE',
    });
    expect(revApprovedRetry.status).toBe('APPROVED');
    expect(
      await fx.prisma.hrmsAuditLog.count({
        where: { workspaceId: fx.wsA1Id, resourceId: revReq.reversalRequest.id, action: 'RETRO_ADJUSTMENT_REVERSAL_APPROVED' },
      }),
    ).toBe(1);

    // REV-08 (retro): Second reversal request on already-reversed retro -> 409 RETRO_ALREADY_REVERSED
    const dupRetroRev = await fx.call(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${appliedRetro.id}/reverse`, {
      reason: 'Duplicate retro reversal attempt',
    });
    expect(dupRetroRev.status).toBe(409);

    // --- Scenario C: Full Payroll-Run Reversal (REV-04..REV-10) ---
    // Clean 2026-10 finalized & published regular run for EMP-E01 (₹25,000.00)
    const octRun = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-10',
      runType: 'REGULAR',
      employeeIds: [empEId],
      notes: 'Oct 2026 clean fixture',
    });
    expect(octRun.totalNetPay).toBe('25000.00');
    await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${octRun.id}/submit`, {});
    await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${octRun.id}/approve`, {});
    await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${octRun.id}/finalize`, {});
    await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${octRun.id}/publish-payslips`, {});

    const octSlipBefore = await fx.prisma.hrmsPayslip.findUniqueOrThrow({
      where: { workspaceId_payrollRunId_employeeId: { workspaceId: fx.wsA1Id, payrollRunId: octRun.id, employeeId: empEId } },
    });
    const octItemBefore = await fx.prisma.hrmsPayrollRunItem.findUniqueOrThrow({
      where: { payrollRunId_employeeId: { payrollRunId: octRun.id, employeeId: empEId } },
    });

    // REV-04: User A initiates full reversal -> PENDING_APPROVAL; original stays FINALIZED (₹25,000.00)!
    const runRevReq1 = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${octRun.id}/reverse`, {
      reason: 'Incorrect attendance snapshot used for Oct 2026',
    });
    expect(runRevReq1.runType).toBe('REVERSAL');
    expect(runRevReq1.status).toBe('PENDING_APPROVAL');
    expect(runRevReq1.preparedById).toBe(userA.id);
    expect(runRevReq1.approvedById).toBeNull();
    expect((await fx.prisma.hrmsPayrollRun.findUniqueOrThrow({ where: { id: octRun.id } })).status).toBe('FINALIZED');
    expect(await fx.prisma.hrmsPayrollRunItem.count({ where: { payrollRunId: runRevReq1.id } })).toBe(0);

    // §23: Replacement REGULAR run while reversal is only PENDING_APPROVAL MUST be rejected (409)
    const prematureReplacement = await fx.call(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-10',
      runType: 'REGULAR',
      correctsRunId: octRun.id,
      employeeIds: [empEId],
    });
    expect(prematureReplacement.status).toBe(409);

    // Self-approval of reversal by User A -> 403
    const selfRevDecide = await fx.call(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runRevReq1.id}/reversal/decide`, {
      decision: 'APPROVE',
    });
    expect(selfRevDecide.status).toBe(403);

    // Affected Employee E temporarily granted APPROVE -> 403 SELF_APPROVAL_DISALLOWED
    await assignRoleToUser(fx.wsA1Id, empE.id, checkerRoleId);
    const empRevDecide = await fx.call(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runRevReq1.id}/reversal/decide`, {
      decision: 'APPROVE',
    });
    expect(empRevDecide.status).toBe(403);
    await assignRoleToUser(fx.wsA1Id, empE.id, empERoleId);

    // REV-06: Independent User B rejects reversal -> CANCELLED; original remains FINALIZED (₹25,000.00)
    const rejRev1 = await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runRevReq1.id}/reversal/decide`, {
      decision: 'REJECT',
      note: 'Snapshot verified valid initially',
    });
    expect(rejRev1.status).toBe('CANCELLED');
    expect((await fx.prisma.hrmsPayrollRun.findUniqueOrThrow({ where: { id: octRun.id } })).status).toBe('FINALIZED');

    // Fresh reversal request after rejection -> allocates collision-free REV-<run>-2 -> independent approval (REV-05)
    const runRevReq2 = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${octRun.id}/reverse`, {
      reason: 'Confirmed revision after HR audit',
    });
    expect(runRevReq2.status).toBe('PENDING_APPROVAL');
    expect(runRevReq2.runNumber).toBe(`REV-${octRun.runNumber}-2`);

    const appRev2 = await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runRevReq2.id}/reversal/decide`, {
      decision: 'APPROVE',
      expectedSnapshotHash: runRevReq2.snapshotHash,
      note: 'Independent approval confirmed',
    });
    expect(appRev2.status).toBe('FINALIZED');
    expect(appRev2.approvedById).toBe(userB.id);
    expect(appRev2.totalNetPay).toBe('-25000.00');

    const octAfterRev = await fx.prisma.hrmsPayrollRun.findUniqueOrThrow({ where: { id: octRun.id } });
    expect(octAfterRev.status).toBe('REVERSED');
    expect(octAfterRev.reversedByRunId).toBe(runRevReq2.id);
    expect(octAfterRev.totalNetPay.toFixed(2)).toBe('25000.00');

    // Exact Scenario C reconciliation: +25,000.00 + (-25,000.00) = 0.00
    const octNetApplicable = octAfterRev.totalNetPay.plus(new Prisma.Decimal(appRev2.totalNetPay));
    expect(octNetApplicable.toFixed(2)).toBe('0.00');

    // Payment disbursementStatus NOT falsely marked refunded
    const octItemAfter = await fx.prisma.hrmsPayrollRunItem.findUniqueOrThrow({ where: { id: octItemBefore.id } });
    expect(octItemAfter.disbursementStatus).toBe(octItemBefore.disbursementStatus);

    // REV-07: Repeated reversal approval -> idempotent, 0 duplicate compensating items/audits/outbox
    const appRev2Retry = await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runRevReq2.id}/reversal/decide`, {
      decision: 'APPROVE',
    });
    expect(appRev2Retry.status).toBe('FINALIZED');
    expect(await fx.prisma.hrmsPayrollRunItem.count({ where: { payrollRunId: runRevReq2.id } })).toBe(1);
    expect(
      await fx.prisma.hrmsAuditLog.count({
        where: { workspaceId: fx.wsA1Id, resourceId: runRevReq2.id, action: 'PAYROLL_RUN_REVERSED' },
      }),
    ).toBe(1);
    expect(
      await fx.prisma.outboxEvent.count({
        where: { workspaceId: fx.wsA1Id, aggregateId: runRevReq2.id, eventType: 'hrms.payroll.reversed' },
      }),
    ).toBe(1);

    // REV-08 (run): Second reversal attempt on already-reversed run -> 409 ALREADY_REVERSED
    const dupRunRev = await fx.call(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${octRun.id}/reverse`, {
      reason: 'Attempt second full reversal',
    });
    expect(dupRunRev.status).toBe(409);

    // REV-09: Original published payslip & PDF preserved completely intact
    const octSlipAfter = await fx.prisma.hrmsPayslip.findUniqueOrThrow({ where: { id: octSlipBefore.id } });
    expect(octSlipAfter.payslipNumber).toBe(octSlipBefore.payslipNumber);
    expect(octSlipAfter.netPay.toFixed(2)).toBe('25000.00');
    expect(octSlipAfter.snapshotHash).toBe(octSlipBefore.snapshotHash);
    const octPdf = await fx.call(empE.token, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/payslips/${octSlipBefore.id}/pdf`);
    expect(octPdf.status).toBe(200);
    expect(Buffer.from(octPdf.body).subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // REV-10: Post-reversal replacement run (₹26,000.00) finalizes with distinct Part 6.1 payslip
    const repRun = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-10',
      runType: 'REGULAR',
      correctsRunId: octRun.id,
      employeeIds: [empEId],
      notes: 'Oct 2026 Replacement',
    });
    await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${repRun.id}/adjustments`, {
      employeeId: empEId,
      adjustmentType: 'EARNING',
      label: 'Replacement Revision',
      amount: 1000,
      reason: 'Approved Oct replacement adjustment',
    });
    await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${repRun.id}/submit`, {});
    await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${repRun.id}/approve`, {});
    const repFin = await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${repRun.id}/finalize`, {});
    expect(repFin.status).toBe('FINALIZED');
    expect(repFin.totalNetPay).toBe('26000.00');
    const repSlip = await fx.prisma.hrmsPayslip.findUniqueOrThrow({
      where: { workspaceId_payrollRunId_employeeId: { workspaceId: fx.wsA1Id, payrollRunId: repRun.id, employeeId: empEId } },
    });
    expect(repSlip.payslipNumber).not.toBe(octSlipBefore.payslipNumber);
    expect(repSlip.isPublished).toBe(false);
  });

  it('CT-01..CT-11 & FAIL-01..FAIL-06: real PostgreSQL 16 concurrency, independent instances & transactional failure injection', async () => {
    const userA = fx.actors.wsAdmin;
    const userB1 = fx.actors.level1Vp;
    const userB2 = fx.actors.level3Lead;

    // --- CT-01: Concurrent APPROVE vs APPROVE on pending retro ---
    const rCt01 = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments`, {
      employeeId: empEId,
      sourcePeriodKey: '2026-09',
      targetPeriodKey: '2026-10',
      deltaAmount: 1250.75,
      reason: 'CT-01 concurrent approve',
    });
    const [ct01a, ct01b] = await Promise.all([
      fx.call(userB1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${rCt01.id}/decide`, { decision: 'APPROVE' }),
      fx.call(userB2.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${rCt01.id}/decide`, { decision: 'APPROVE' }),
    ]);
    expect(ct01a.status).toBe(200);
    expect(ct01b.status).toBe(200);
    expect(
      await fx.prisma.hrmsAuditLog.count({ where: { workspaceId: fx.wsA1Id, resourceId: rCt01.id, action: 'RETRO_ADJUSTMENT_APPROVED' } }),
    ).toBe(1);
    expect(
      await fx.prisma.outboxEvent.count({ where: { workspaceId: fx.wsA1Id, aggregateId: rCt01.id, eventType: 'hrms.payroll.retro_decided' } }),
    ).toBe(1);

    // --- CT-02: Concurrent APPROVE vs REJECT -> strictly 1 winner (200), loser 409 ---
    const rCt02 = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments`, {
      employeeId: empEId,
      sourcePeriodKey: '2026-09',
      targetPeriodKey: '2026-10',
      deltaAmount: 300,
      reason: 'CT-02 approve vs reject',
    });
    const [ct02App, ct02Rej] = await Promise.all([
      fx.call(userB1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${rCt02.id}/decide`, { decision: 'APPROVE' }),
      fx.call(userB2.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${rCt02.id}/decide`, { decision: 'REJECT' }),
    ]);
    expect([ct02App.status, ct02Rej.status].sort()).toEqual([200, 409]);
    const ct02Row = await fx.prisma.hrmsPayrollRetroAdjustment.findUniqueOrThrow({ where: { id: rCt02.id } });
    expect(['APPROVED', 'REJECTED']).toContain(ct02Row.status);
    expect(
      await fx.prisma.hrmsAuditLog.count({
        where: { workspaceId: fx.wsA1Id, resourceId: rCt02.id, action: { in: ['RETRO_ADJUSTMENT_APPROVED', 'RETRO_ADJUSTMENT_REJECTED'] } },
      }),
    ).toBe(1);

    // --- CT-03: Same initiator concurrent self-approvals from two separate sessions -> BOTH 403 ---
    const rCt03 = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments`, {
      employeeId: empEId,
      sourcePeriodKey: '2026-09',
      targetPeriodKey: '2026-10',
      deltaAmount: 450,
      reason: 'CT-03 concurrent self-approval',
    });
    const userASess2 = await issueFreshJwtForActor(userA.id);
    const [ct03a, ct03b] = await Promise.all([
      fx.call(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${rCt03.id}/decide`, { decision: 'APPROVE' }),
      fx.call(userASess2, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${rCt03.id}/decide`, { decision: 'APPROVE' }),
    ]);
    expect(ct03a.status).toBe(403);
    expect(ct03b.status).toBe(403);
    expect((await fx.prisma.hrmsPayrollRetroAdjustment.findUniqueOrThrow({ where: { id: rCt03.id } })).status).toBe('PENDING_REVIEW');

    // --- CT-04: Two competing pending retro reversal requests targeting the SAME APPLIED retro approved concurrently -> strictly 1 succeeds ---
    const origCt04 = await fx.prisma.hrmsPayrollRetroAdjustment.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: empEId,
        sourcePeriodKey: '2026-08',
        targetPeriodKey: '2026-09',
        deltaCategory: 'SALARY_REVISION',
        deltaAmount: new Prisma.Decimal('800.00'),
        reason: 'CT-04 applied source',
        status: 'APPLIED',
        createdById: userA.id,
        approvedById: userB1.id,
        approvedAt: new Date(),
      },
    });
    const revCt04A = await fx.prisma.hrmsPayrollRetroAdjustment.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: empEId,
        sourcePeriodKey: '2026-09',
        targetPeriodKey: '2026-10',
        deltaCategory: 'REVERSAL',
        reversalOfId: origCt04.id,
        deltaAmount: new Prisma.Decimal('-800.00'),
        reason: 'CT-04 competing reversal A',
        status: 'PENDING_REVIEW',
        createdById: userA.id,
      },
    });
    const revCt04B = await fx.prisma.hrmsPayrollRetroAdjustment.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: empEId,
        sourcePeriodKey: '2026-09',
        targetPeriodKey: '2026-10',
        deltaCategory: 'REVERSAL',
        reversalOfId: origCt04.id,
        deltaAmount: new Prisma.Decimal('-800.00'),
        reason: 'CT-04 competing reversal B',
        status: 'PENDING_REVIEW',
        createdById: userA.id,
      },
    });
    const [ct04a, ct04b] = await Promise.all([
      fx.call(userB1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${revCt04A.id}/decide`, { decision: 'APPROVE' }),
      fx.call(userB2.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${revCt04B.id}/decide`, { decision: 'APPROVE' }),
    ]);
    expect([ct04a.status, ct04b.status].sort()).toEqual([200, 409]);
    expect(
      await fx.prisma.hrmsPayrollRetroAdjustment.count({
        where: { workspaceId: fx.wsA1Id, reversalOfId: origCt04.id, status: 'APPROVED' },
      }),
    ).toBe(1);

    // --- CT-05: Two competing pending full-run reversals targeting SAME FINALIZED run approved concurrently -> strictly 1 succeeds ---
    const runCt05 = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-08',
      runType: 'REGULAR',
      employeeIds: [empEId],
      notes: 'CT-05 full run reversal race',
    });
    await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt05.id}/submit`, {});
    await fx.ok(userB1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt05.id}/approve`, {});
    await fx.ok(userB1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt05.id}/finalize`, {});

    const revRunCt05A = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt05.id}/reverse`, {
      reason: 'CT-05 competing run reversal A',
    });
    // Seed a 2nd competing PENDING_APPROVAL reversal row directly to test the DB-level race guard
    const revRunCt05B = await fx.prisma.hrmsPayrollRun.create({
      data: {
        workspaceId: fx.wsA1Id,
        runNumber: `REV-${runCt05.runNumber}-COMP`,
        runType: 'REVERSAL',
        periodKey: '2026-08',
        periodStart: new Date(Date.UTC(2026, 7, 1)),
        periodEnd: new Date(Date.UTC(2026, 7, 31, 23, 59, 59, 999)),
        currency: 'INR',
        status: 'PENDING_APPROVAL',
        employeeCount: 1,
        totalGross: new Prisma.Decimal(-25000),
        totalEarnings: new Prisma.Decimal(-25000),
        totalNetPay: new Prisma.Decimal(-25000),
        totalCtcCost: new Prisma.Decimal(-25000),
        reversesRunId: runCt05.id,
        preparedById: userA.id,
        submittedAt: new Date(),
        notes: 'CT-05 competing run reversal B',
      },
    });
    const [ct05a, ct05b] = await Promise.all([
      fx.call(userB1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${revRunCt05A.id}/reversal/decide`, { decision: 'APPROVE' }),
      fx.call(userB2.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${revRunCt05B.id}/reversal/decide`, { decision: 'APPROVE' }),
    ]);
    expect([ct05a.status, ct05b.status].sort()).toEqual([200, 409]);
    expect(
      await fx.prisma.hrmsPayrollRun.count({
        where: { workspaceId: fx.wsA1Id, reversesRunId: runCt05.id, status: 'FINALIZED' },
      }),
    ).toBe(1);

    // --- CT-06: Concurrent approval (expected 2000.25) vs pending edit (20000.00) -> never approves 2000.25 while posting 20000.00 ---
    const rCt06 = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments`, {
      employeeId: empEId,
      sourcePeriodKey: '2026-07',
      targetPeriodKey: '2026-08',
      deltaAmount: 2000.25,
      reason: 'CT-06 edit vs approve race',
    });
    const [ct06App, ct06Edit] = await Promise.all([
      fx.call(userB1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${rCt06.id}/decide`, {
        decision: 'APPROVE',
        expectedDeltaAmount: 2000.25,
        expectedReviewHash: rCt06.reviewPayloadHash,
      }),
      fx.call(userA.token, 'patch', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${rCt06.id}`, {
        deltaAmount: 20000.0,
      }),
    ]);
    expect([ct06App.status, ct06Edit.status].sort()).toEqual([200, 409]);
    const ct06After = await fx.prisma.hrmsPayrollRetroAdjustment.findUniqueOrThrow({ where: { id: rCt06.id } });
    if (ct06App.status === 200) {
      expect(ct06After.status).toBe('APPROVED');
      expect(ct06After.deltaAmount.toFixed(2)).toBe('2000.25');
    } else {
      expect(ct06After.status).toBe('PENDING_REVIEW');
      expect(ct06After.deltaAmount.toFixed(2)).toBe('20000.00');
    }

    // --- CT-07: Concurrent approval vs cancellation -> strictly 1 winner ---
    const rCt07 = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments`, {
      employeeId: empEId,
      sourcePeriodKey: '2026-07',
      targetPeriodKey: '2026-08',
      deltaAmount: 600,
      reason: 'CT-07 approve vs cancel',
    });
    const [ct07App, ct07Cancel] = await Promise.all([
      fx.call(userB1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${rCt07.id}/decide`, { decision: 'APPROVE' }),
      fx.call(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${rCt07.id}/cancel`, { comment: 'Withdraw' }),
    ]);
    expect([ct07App.status, ct07Cancel.status].sort()).toEqual([200, 409]);
    const ct07Row = await fx.prisma.hrmsPayrollRetroAdjustment.findUniqueOrThrow({ where: { id: rCt07.id } });
    expect(['APPROVED', 'CANCELLED']).toContain(ct07Row.status);

    // --- CT-08: Lost-response retry after commit -> idempotent, zero duplicate effects ---
    const rCt08 = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments`, {
      employeeId: empEId,
      sourcePeriodKey: '2026-07',
      targetPeriodKey: '2026-08',
      deltaAmount: 777.5,
      reason: 'CT-08 lost response retry',
    });
    await fx.ok(userB1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${rCt08.id}/decide`, { decision: 'APPROVE' });
    const ct08Retry = await fx.ok(userB1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${rCt08.id}/decide`, { decision: 'APPROVE' });
    expect(ct08Retry.status).toBe('APPROVED');
    expect(await fx.prisma.hrmsAuditLog.count({ where: { workspaceId: fx.wsA1Id, resourceId: rCt08.id, action: 'RETRO_ADJUSTMENT_APPROVED' } })).toBe(1);

    // --- CT-10: Concurrent reversal approval vs replacement run creation ---
    const runCt10 = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-07',
      runType: 'REGULAR',
      employeeIds: [empEId],
      notes: 'CT-10 reversal vs replacement',
    });
    await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt10.id}/submit`, {});
    await fx.ok(userB1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt10.id}/approve`, {});
    await fx.ok(userB1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt10.id}/finalize`, {});
    const revCt10 = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runCt10.id}/reverse`, {
      reason: 'CT-10 reversal approval vs replacement',
    });
    const [ct10RevApp, ct10RepCreate] = await Promise.all([
      fx.call(userB1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${revCt10.id}/reversal/decide`, { decision: 'APPROVE' }),
      fx.call(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
        periodKey: '2026-07',
        runType: 'REGULAR',
        correctsRunId: runCt10.id,
        employeeIds: [empEId],
      }),
    ]);
    expect(ct10RevApp.status).toBe(200);
    // Replacement either ran after reversal (201) or before reversal committed (409) — both are valid serializable outcomes!
    expect([201, 409]).toContain(ct10RepCreate.status);

    // --- CT-11: Multi-instance execution across TWO independent PrismaClient + HrmsPayrollRunsService instances ---
    const rCt11 = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments`, {
      employeeId: empEId,
      sourcePeriodKey: '2026-06',
      targetPeriodKey: '2026-07',
      deltaAmount: 950.0,
      reason: 'CT-11 multi-instance DB lock check',
    });
    const dbUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL!;
    const p1 = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    const p2 = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    await Promise.all([p1.$connect(), p2.$connect()]);
    try {
      const svc1 = new HrmsPayrollRunsService(p1 as any, accessSvc, new HrmsAuditService(p1 as any), secretBox, statutorySvc, compSvc, undefined, undefined, undefined, outboxSvc);
      const svc2 = new HrmsPayrollRunsService(p2 as any, accessSvc, new HrmsAuditService(p2 as any), secretBox, statutorySvc, compSvc, undefined, undefined, undefined, outboxSvc);
      const [mi1, mi2] = await Promise.all([
        svc1.decideRetroAdjustment(userB1.id, fx.wsA1Id, rCt11.id, 'APPROVE', 'Instance 1'),
        svc2.decideRetroAdjustment(userB2.id, fx.wsA1Id, rCt11.id, 'APPROVE', 'Instance 2'),
      ]);
      expect(mi1.status).toBe('APPROVED');
      expect(mi2.status).toBe('APPROVED');
      expect(mi1.approvedById).toBe(mi2.approvedById);
      expect(
        await fx.prisma.hrmsAuditLog.count({ where: { workspaceId: fx.wsA1Id, resourceId: rCt11.id, action: 'RETRO_ADJUSTMENT_APPROVED' } }),
      ).toBe(1);
    } finally {
      await Promise.all([p1.$disconnect(), p2.$disconnect()]);
    }

    // --- CT-09: Concurrent approval vs live permission revocation ---
    const tempCheckerRole = await createCustomRole(fx.wsA1Id, 'PHX025_TEMP_REVOKE', 'Temp Checker', [
      { key: PermissionKey.HRMS_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_APPROVE, scope: PermissionScope.ALL },
      { key: PermissionKey.EMPLOYEES_VIEW, scope: PermissionScope.ALL },
    ]);
    await assignRoleToUser(fx.wsA1Id, userB2.id, tempCheckerRole);
    const rCt09 = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments`, {
      employeeId: empEId,
      sourcePeriodKey: '2026-06',
      targetPeriodKey: '2026-07',
      deltaAmount: 320,
      reason: 'CT-09 revocation race',
    });
    const [ct09App] = await Promise.all([
      fx.call(userB2.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${rCt09.id}/decide`, { decision: 'APPROVE' }),
      (async () => {
        await fx.prisma.rolePermission.deleteMany({ where: { roleId: tempCheckerRole } });
        authz.invalidatePermissionCache(fx.wsA1Id);
      })(),
    ]);
    expect([200, 403]).toContain(ct09App.status);
    // After revocation has definitely committed, any subsequent decision MUST be 403
    const rCt09After = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments`, {
      employeeId: empEId,
      sourcePeriodKey: '2026-06',
      targetPeriodKey: '2026-07',
      deltaAmount: 325,
      reason: 'CT-09 post-revocation must reject',
    });
    const postRevoke = await fx.call(userB2.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${rCt09After.id}/decide`, { decision: 'APPROVE' });
    expect(postRevoke.status).toBe(403);
    await assignRoleToUser(fx.wsA1Id, userB2.id, checkerRoleId);

    // --- FAIL-01..FAIL-06: Controlled transaction failure injection + atomic rollback + clean retry ---
    // FAIL-01 & FAIL-03: Failure after decision write before audit commit -> atomic rollback!
    const rFail = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments`, {
      employeeId: empEId,
      sourcePeriodKey: '2026-05',
      targetPeriodKey: '2026-06',
      deltaAmount: 550.5,
      reason: 'FAIL-03 audit rollback test',
    });
    const spyAuditFail = jest.spyOn(auditSvc, 'logInTx').mockRejectedValueOnce(new Error('SIMULATED_AUDIT_FAILURE'));
    await expect(payrollRuns.decideRetroAdjustment(userB1.id, fx.wsA1Id, rFail.id, 'APPROVE')).rejects.toThrow('SIMULATED_AUDIT_FAILURE');
    spyAuditFail.mockRestore();

    // Rolled back completely: still PENDING_REVIEW, 0 audit, 0 outbox!
    expect((await fx.prisma.hrmsPayrollRetroAdjustment.findUniqueOrThrow({ where: { id: rFail.id } })).status).toBe('PENDING_REVIEW');
    expect(await fx.prisma.hrmsAuditLog.count({ where: { workspaceId: fx.wsA1Id, resourceId: rFail.id, action: 'RETRO_ADJUSTMENT_APPROVED' } })).toBe(0);
    expect(await fx.prisma.outboxEvent.count({ where: { workspaceId: fx.wsA1Id, aggregateId: rFail.id, eventType: 'hrms.payroll.retro_decided' } })).toBe(0);

    // FAIL-06: Retry succeeds cleanly with 1 audit & 1 outbox
    const failRetryOk = await payrollRuns.decideRetroAdjustment(userB1.id, fx.wsA1Id, rFail.id, 'APPROVE');
    expect(failRetryOk.status).toBe('APPROVED');
    expect(await fx.prisma.hrmsAuditLog.count({ where: { workspaceId: fx.wsA1Id, resourceId: rFail.id, action: 'RETRO_ADJUSTMENT_APPROVED' } })).toBe(1);

    // FAIL-02 & FAIL-04: Controlled failure mid-full-payroll-reversal (during audit/item step) -> complete atomic rollback!
    const runFailRev = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-05',
      runType: 'REGULAR',
      employeeIds: [empEId],
      notes: 'FAIL-04 reversal rollback fixture',
    });
    await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runFailRev.id}/submit`, {});
    await fx.ok(userB1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runFailRev.id}/approve`, {});
    await fx.ok(userB1.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runFailRev.id}/finalize`, {});
    const pendingFailRev = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runFailRev.id}/reverse`, {
      reason: 'FAIL-04 mid-reversal fault injection',
    });

    const spyRevAuditFail = jest.spyOn(auditSvc, 'logInTx').mockRejectedValueOnce(new Error('SIMULATED_REVERSAL_TX_FAILURE'));
    await expect(
      payrollRuns.decideRunReversal(userB1.id, fx.wsA1Id, pendingFailRev.id, { decision: 'APPROVE' }),
    ).rejects.toThrow('SIMULATED_REVERSAL_TX_FAILURE');
    spyRevAuditFail.mockRestore();

    // Verify 100% atomic rollback: original still FINALIZED (reversedByRunId=null), reversal still PENDING_APPROVAL, 0 compensating items!
    const origFailAfter = await fx.prisma.hrmsPayrollRun.findUniqueOrThrow({ where: { id: runFailRev.id } });
    const revFailAfter = await fx.prisma.hrmsPayrollRun.findUniqueOrThrow({ where: { id: pendingFailRev.id } });
    expect(origFailAfter.status).toBe('FINALIZED');
    expect(origFailAfter.reversedByRunId).toBeNull();
    expect(revFailAfter.status).toBe('PENDING_APPROVAL');
    expect(await fx.prisma.hrmsPayrollRunItem.count({ where: { payrollRunId: pendingFailRev.id } })).toBe(0);

    // Retry after rollback succeeds cleanly (FAIL-06)
    const revRetryOk = await payrollRuns.decideRunReversal(userB1.id, fx.wsA1Id, pendingFailRev.id, { decision: 'APPROVE' });
    expect(revRetryOk.status).toBe('FINALIZED');
    expect(await fx.prisma.hrmsPayrollRunItem.count({ where: { payrollRunId: pendingFailRev.id } })).toBe(1);
    expect((await fx.prisma.hrmsPayrollRun.findUniqueOrThrow({ where: { id: runFailRev.id } })).status).toBe('REVERSED');
  });

  it('SEC-01..SEC-10: cross-workspace, employee scope, missing permission, suspended reviewer, revoked permission, direct bypass, unauthorized retry & queue scoping', async () => {
    const userA = fx.actors.wsAdmin;
    const userB = fx.actors.level1Vp;
    const userDDept = fx.actors.level2Manager;
    const empE = fx.actors.level4Employee;
    const wsBOwner = fx.actors.orgBOwner;

    // Seed pending retro for EMP-F01 (in deptOpsId -> outside userDDept's deptSalesId scope!) and EMP-E01 (inside scope)
    const retroOutOfScope = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments`, {
      employeeId: empFId,
      sourcePeriodKey: '2026-04',
      targetPeriodKey: '2026-05',
      deltaAmount: 1100,
      reason: 'SEC-03/09 out-of-scope employee F',
    });
    const retroInScope = await fx.ok(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments`, {
      employeeId: empEId,
      sourcePeriodKey: '2026-04',
      targetPeriodKey: '2026-05',
      deltaAmount: 400,
      reason: 'SEC-09 in-scope employee E',
    });

    // SEC-01: Cross-workspace retro submission rejected
    const sec01 = await fx.call(wsBOwner.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments`, {
      employeeId: empEId,
      sourcePeriodKey: '2026-04',
      targetPeriodKey: '2026-05',
      deltaAmount: 500,
      reason: 'Cross-workspace attempt',
    });
    expect([403, 404]).toContain(sec01.status);

    // SEC-02: Cross-workspace decision rejected
    const sec02 = await fx.call(wsBOwner.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retroInScope.id}/decide`, {
      decision: 'APPROVE',
    });
    expect([403, 404]).toContain(sec02.status);

    // SEC-09: Review queue & valuation preview strictly enforce employee scope (userDDept sees EMP-E01, NOT EMP-F01!)
    const deptQueue = await fx.ok(userDDept.token, 'get', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments?status=PENDING_REVIEW`);
    const deptIds = deptQueue.map((r: any) => r.id);
    expect(deptIds).toContain(retroInScope.id);
    expect(deptIds).not.toContain(retroOutOfScope.id);

    const outOfScopePreview = await fx.call(userDDept.token, 'get', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retroOutOfScope.id}/preview`);
    expect(outOfScopePreview.status).toBe(403);

    // SEC-03: Out-of-scope reviewer attempting direct approval of EMP-F01 -> 403 EMPLOYEE_SCOPE_FORBIDDEN
    const sec03 = await fx.call(userDDept.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retroOutOfScope.id}/decide`, {
      decision: 'APPROVE',
    });
    expect(sec03.status).toBe(403);

    // SEC-04: Ordinary employee & PREPARE-only actor attempting approval -> 403
    const sec04Emp = await fx.call(empE.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retroInScope.id}/decide`, {
      decision: 'APPROVE',
    });
    expect(sec04Emp.status).toBe(403);

    await assignRoleToUser(fx.wsA1Id, userA.id, userAPreparerOnlyRoleId);
    const sec04Prep = await fx.call(userA.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retroOutOfScope.id}/decide`, {
      decision: 'APPROVE',
    });
    expect(sec04Prep.status).toBe(403);
    await assignRoleToUser(fx.wsA1Id, userA.id, userADualRoleId);

    // SEC-05: Suspended eligible checker attempting approval -> 403
    await fx.prisma.workspaceMembership.updateMany({
      where: { workspaceId: fx.wsA1Id, userId: userB.id },
      data: { status: 'SUSPENDED' },
    });
    authz.invalidatePermissionCache(fx.wsA1Id);
    const sec05 = await fx.call(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retroInScope.id}/decide`, {
      decision: 'APPROVE',
    });
    expect(sec05.status).toBe(403);

    // Restore userB active and approve retroInScope legitimately so we can test SEC-08 unauthorized retry
    await fx.prisma.workspaceMembership.updateMany({
      where: { workspaceId: fx.wsA1Id, userId: userB.id },
      data: { status: 'ACTIVE' },
    });
    authz.invalidatePermissionCache(fx.wsA1Id);
    const approvedInScope = await fx.ok(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retroInScope.id}/decide`, {
      decision: 'APPROVE',
    });
    expect(approvedInScope.status).toBe('APPROVED');

    // SEC-06 & SEC-08: Revoke userB's HRMS_PAYROLL_APPROVE -> cannot approve pending OR retry already-approved!
    await fx.prisma.rolePermission.deleteMany({ where: { roleId: checkerRoleId } });
    authz.invalidatePermissionCache(fx.wsA1Id);

    const sec06 = await fx.call(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retroOutOfScope.id}/decide`, {
      decision: 'APPROVE',
    });
    expect(sec06.status).toBe(403);

    const sec08 = await fx.call(userB.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${retroInScope.id}/decide`, {
      decision: 'APPROVE',
    });
    expect(sec08.status).toBe(403);

    // SEC-10: Part 6.1 historical payslip & publication confidentiality remains intact
    const empESlips = await fx.ok(empE.token, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/payslips`);
    expect(empESlips.items.length).toBeGreaterThanOrEqual(2);
    // Unpublished replacement run from Scenario C MUST stay hidden
    expect(empESlips.items.every((s: any) => s.isPublished === true)).toBe(true);
  });
});
