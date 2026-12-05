import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { PlatformSettingsService } from '../../src/modules/saas/core/platform-settings.service';
import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { PersonalWorkspaceService } from '../../src/modules/workspaces/services/personal-workspace.service';

jest.setTimeout(120000);

describe('HRMS Ecosystem End-to-End (PostgreSQL 16)', () => {
  let fx: HierarchyRbacFixture;
  let authz: AuthorizationService;
  let entitlements: EntitlementsService;
  let platformSettings: PlatformSettingsService;
  let personalWsService: PersonalWorkspaceService;
  let hrmsEmployeeId: string;
  let linkedEmpId: string;

  const grantHrmsSubscription = async (
    workspaceId: string,
    opts: { status?: string; seats?: number; expiredPolicy?: string } = {},
  ) => {
    const status = opts.status ?? 'ACTIVE';
    const seats = opts.seats ?? 25;
    const hrmsEntitlements = ENTITLEMENT_CATALOG.filter(
      (e) => e.group === 'HRMS' && e.kind !== 'LIMIT',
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
      limits: { hrms_employees_max: seats },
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
        status,
        billingCycle: 'MONTHLY',
        features: JSON.stringify(hrmsEntitlements),
        overrides: overridesJson,
      },
      update: {
        billingMode: 'MODULAR',
        status,
        features: JSON.stringify(hrmsEntitlements),
        overrides: overridesJson,
      },
    });

    const existingItem = await fx.prisma.subscriptionItem.findFirst({
      where: { workspaceId, moduleCode: 'HRMS' },
    });
    const itemStatus = status === 'EXPIRED' ? 'ACTIVE' : status;
    const termsJson = JSON.stringify({ entitlements: hrmsEntitlements });
    if (existingItem) {
      await fx.prisma.subscriptionItem.update({
        where: { id: existingItem.id },
        data: { status: itemStatus, seats, terms: termsJson },
      });
    } else {
      await fx.prisma.subscriptionItem.create({
        data: {
          subscriptionId: sub.id,
          workspaceId,
          moduleId: hrmsProduct.id,
          moduleCode: 'HRMS',
          moduleName: 'HRMS',
          status: itemStatus,
          seats,
          terms: termsJson,
        },
      });
    }

    const seatUsers =
      workspaceId === fx.wsA1Id
        ? [fx.actors.orgAOwner.id, fx.actors.level4Employee.id]
        : [fx.actors.orgBOwner.id];
    for (const userId of seatUsers) {
      await fx.prisma.moduleSeatAssignment.upsert({
        where: { workspaceId_moduleCode_userId: { workspaceId, moduleCode: 'HRMS', userId } },
        create: { workspaceId, moduleCode: 'HRMS', userId },
        update: {},
      });
    }

    if (opts.expiredPolicy) {
      await platformSettings.set({ 'billing.hrms.expiredPolicy': opts.expiredPolicy } as any);
    }
    entitlements.invalidate(workspaceId);
    authz.invalidatePermissionCache(workspaceId);
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    authz = fx.app.get(AuthorizationService);
    entitlements = fx.app.get(EntitlementsService);
    platformSettings = fx.app.get(PlatformSettingsService);
    personalWsService = fx.app.get(PersonalWorkspaceService);

    await grantHrmsSubscription(fx.wsA1Id, { status: 'ACTIVE', seats: 25 });
    await grantHrmsSubscription(fx.wsB1Id, { status: 'ACTIVE', seats: 25 });
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('verifies Part 05 tables and Employee analytics composite indexes exist in PostgreSQL 16', async () => {
    const tables = await fx.prisma.$queryRawUnsafe<Array<{ tablename: string }>>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'hrms_%'`,
    );
    const names = new Set(tables.map((t) => t.tablename));
    expect(names.has('hrms_profile_correction_requests')).toBe(true);
    expect(names.has('hrms_tax_declarations')).toBe(true);
    expect(names.has('hrms_custom_forms')).toBe(true);
    expect(names.has('hrms_policy_exceptions')).toBe(true);
    expect(names.has('hrms_team_transfer_requests')).toBe(true);
    expect(names.has('hrms_automation_run_logs')).toBe(true);

    const indexes = await fx.prisma.$queryRawUnsafe<Array<{ indexname: string }>>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'employees'`,
    );
    const idxNames = new Set(indexes.map((i) => i.indexname));
    expect(idxNames.has('employees_workspace_id_joining_date_idx')).toBe(true);
    expect(idxNames.has('employees_workspace_id_exit_date_idx')).toBe(true);
  });

  it('keeps personal workspaces completely excluded from HRMS', async () => {
    const personal = await personalWsService.getOrCreatePersonalWorkspace(fx.actors.orgAOwner.id);
    const st = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${personal.id}/hrms/status`);
    expect(st.isPersonal).toBe(true);
    expect(st.available).toBe(false);

    const denied = await fx.call(fx.actors.orgAOwner.token, 'get', `/workspaces/${personal.id}/hrms/me/portal`);
    expect(denied.status).toBe(403);
  });

  it('enforces subscription seat limits and cross-workspace tenant isolation', async () => {
    // Tighten seat limit to current count so creating one more employee triggers 403 HRMS_SEAT_LIMIT_REACHED
    const currentSeats = await fx.prisma.employee.count({
      where: { workspaceId: fx.wsA1Id, deletedAt: null, archivedAt: null },
    });
    await grantHrmsSubscription(fx.wsA1Id, { status: 'ACTIVE', seats: Math.max(1, currentSeats) });

    const seatBlocked = await fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/employees`, {
      fullName: 'Over Seat Limit Hire',
      email: 'overseat@example.com',
      employmentType: 'FULL_TIME',
      status: 'ACTIVE',
    });
    expect(seatBlocked.status).toBe(403);
    expect(seatBlocked.body.error?.code || seatBlocked.body.code).toBe('HRMS_SEAT_LIMIT_REACHED');

    // Expand seat limit and create employee cleanly
    await grantHrmsSubscription(fx.wsA1Id, { status: 'ACTIVE', seats: currentSeats + 20 });

    // Cross-workspace tenant isolation: orgBOwner cannot access wsA1 HRMS portal, employees, or analytics
    const crossPortal = await fx.call(fx.actors.orgBOwner.token, 'get', `/workspaces/${fx.wsA1Id}/hrms/me/portal`);
    expect([403, 404]).toContain(crossPortal.status);
    const crossAnalytics = await fx.call(fx.actors.orgBOwner.token, 'get', `/workspaces/${fx.wsA1Id}/hrms/analytics/dashboard`);
    expect([403, 404]).toContain(crossAnalytics.status);
  });

  it('executes full Recruitment -> Hire -> Self-Service -> Encrypted Correction -> Tax -> Manager Transfer -> Analytics -> Automation flow', async () => {
    const owner = fx.actors.orgAOwner.token;
    const empUser = fx.actors.level4Employee;

    // Ensure level4Employee has a linked HRMS employee record in wsA1
    const existingLinked = await fx.prisma.employee.findFirst({
      where: { workspaceId: fx.wsA1Id, userId: empUser.id, deletedAt: null },
    });
    if (existingLinked) {
      linkedEmpId = existingLinked.id;
    } else {
      const createdEmp = await fx.ok(owner, 'post', `/workspaces/${fx.wsA1Id}/hrms/employees`, {
        fullName: 'Level Four Employee',
        userId: empUser.id,
        email: 'l4@acme.test',
        departmentId: fx.deptSalesId,
        employmentType: 'FULL_TIME',
        status: 'PROBATION',
        probationEndDate: new Date(Date.now() + 5 * 86_400_000).toISOString(),
      });
      linkedEmpId = createdEmp.id;
    }

    // 1. Recruitment -> Job Opening -> Candidate -> Convert to Employee
    const opening = await fx.ok(owner, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/openings`, {
      title: 'Staff Backend Engineer',
      description: 'Lead backend architecture and distributed systems for Intellix.Bot HRMS.',
      departmentId: fx.deptSalesId,
      employmentType: 'FULL_TIME',
      workMode: 'HYBRID',
      vacancyCount: 2,
      status: 'OPEN',
    });
    const appRes = await fx.ok(owner, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/applications`, {
      openingId: opening.id,
      fullName: 'Priya Menon',
      email: `priya.${Date.now()}@example.com`,
      phone: '+919900112233',
      source: 'DIRECT',
    });
    const applicationId = appRes.id || appRes.application?.id;
    const converted = await fx.ok(
      owner,
      'post',
      `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/applications/${applicationId}/convert-employee`,
      {},
    );
    hrmsEmployeeId = converted.employee?.id || converted.id;
    expect(hrmsEmployeeId).toBeTruthy();

    // 2. Employee Self-Service Portal + Restricted Profile Correction (encrypted BANK) + HR Approve
    const essPortal = await fx.ok(owner, 'get', `/workspaces/${fx.wsA1Id}/hrms/me/portal`);
    expect(essPortal.subscription.available).toBe(true);

    const corr = await fx.ok(owner, 'post', `/workspaces/${fx.wsA1Id}/hrms/me/correction-requests`, {
      employeeId: linkedEmpId,
      section: 'BANK',
      requestedChanges: { bankAccountNumber: '4455667788', ifscCode: 'ICIC0000111' },
      reason: 'Updated salary bank account',
    });
    expect(corr.id).toBeTruthy();

    const corrApproved = await fx.ok(owner, 'post', `/workspaces/${fx.wsA1Id}/hrms/correction-requests/${corr.id}/decide`, {
      decision: 'APPROVED',
      reviewNotes: 'Bank proof verified',
    });
    expect(corrApproved.status).toBe('APPROVED');

    const dbEmp = await fx.prisma.employee.findUnique({ where: { id: linkedEmpId } });
    expect(dbEmp?.bankDetailsEncrypted).toBeTruthy();
    expect(dbEmp?.bankDetailsEncrypted).not.toContain('4455667788');

    // 3. Fiscal-Year Tax Declaration & Payroll Verification
    const taxDecl = await fx.ok(owner, 'post', `/workspaces/${fx.wsA1Id}/hrms/tax-declarations`, {
      employeeId: linkedEmpId,
      fiscalYear: '2026-27',
      taxRegime: 'OLD_REGIME',
      declarationsJson: { section80C: 150000, section80D: 25000 },
      submitNow: true,
    });
    expect(taxDecl.status).toBe('SUBMITTED');
    const taxVerified = await fx.ok(owner, 'post', `/workspaces/${fx.wsA1Id}/hrms/tax-declarations/${taxDecl.id}/verify`, {
      status: 'VERIFIED',
      verifiedAmount: 150000,
      reviewerNotes: '80C receipts checked',
    });
    expect(taxVerified.status).toBe('VERIFIED');

    // 4. Manager Self-Service Hub & Approval-Backed Team Transfer
    const mgrHub = await fx.ok(owner, 'get', `/workspaces/${fx.wsA1Id}/hrms/manager/hub`);
    expect(mgrHub.summary.teamSize).toBeGreaterThanOrEqual(1);

    const transfer = await fx.ok(owner, 'post', `/workspaces/${fx.wsA1Id}/hrms/manager/transfer-requests`, {
      employeeId: hrmsEmployeeId,
      targetDepartmentId: fx.deptOpsId,
      effectiveDate: new Date().toISOString().slice(0, 10),
      reason: 'Cross-functional platform migration',
    });
    const transferApproved = await fx.ok(
      owner,
      'post',
      `/workspaces/${fx.wsA1Id}/hrms/manager/transfer-requests/${transfer.id}/decide`,
      { decision: 'APPROVED', decisionNotes: 'Approved by HR' },
    );
    expect(transferApproved.status).toBe('APPROVED');
    const movedEmp = await fx.prisma.employee.findUnique({ where: { id: hrmsEmployeeId } });
    expect(movedEmp?.departmentId).toBe(fx.deptOpsId);

    // 5. HR Analytics Dashboard, Custom Report & CSV Export
    const analytics = await fx.ok(owner, 'get', `/workspaces/${fx.wsA1Id}/hrms/analytics/dashboard`);
    expect(analytics.workforce.activeHeadcount).toBeGreaterThanOrEqual(2);

    const report = await fx.ok(owner, 'post', `/workspaces/${fx.wsA1Id}/hrms/analytics/report`, {
      dataset: 'WORKFORCE_ROSTER',
      limit: 50,
    });
    expect(report.totalRows).toBeGreaterThanOrEqual(2);

    const csvRes = await fx.call(owner, 'post', `/workspaces/${fx.wsA1Id}/hrms/analytics/export?format=csv`, {
      dataset: 'WORKFORCE_ROSTER',
      limit: 50,
    });
    expect(csvRes.status).toBeLessThan(300);
    expect(csvRes.headers['content-type']).toContain('text/csv');

    // 6. Automation Sweep & Deterministic Deduplication
    const sweep1 = await fx.ok(owner, 'post', `/workspaces/${fx.wsA1Id}/hrms/automation/run-sweep`, {});
    expect(sweep1.runLog.triggerMode).toBe('MANUAL');
    const sweep2 = await fx.ok(owner, 'post', `/workspaces/${fx.wsA1Id}/hrms/automation/run-sweep`, {});
    expect(sweep2.runLog.notificationsDispatched).toBe(0);
    if (sweep1.runLog.notificationsDispatched > 0) {
      expect(sweep2.runLog.deduplicatedSkips).toBeGreaterThanOrEqual(1);
    }

    // 7. Expired Subscription Policy (RESTRICTED_SELF_SERVICE preserves data & blocks admin writes)
    await grantHrmsSubscription(fx.wsA1Id, {
      status: 'EXPIRED',
      seats: 25,
      expiredPolicy: 'RESTRICTED_SELF_SERVICE',
    });

    const restrictedPortal = await fx.call(owner, 'get', `/workspaces/${fx.wsA1Id}/hrms/me/portal`);
    expect(restrictedPortal.status).toBe(200);

    const writeBlocked = await fx.call(owner, 'post', `/workspaces/${fx.wsA1Id}/hrms/employees`, {
      fullName: 'Blocked While Expired',
      email: 'blocked@example.com',
      employmentType: 'FULL_TIME',
      status: 'ACTIVE',
    });
    expect(writeBlocked.status).toBe(403);

    // Restore active state cleanly
    await grantHrmsSubscription(fx.wsA1Id, { status: 'ACTIVE', seats: 25, expiredPolicy: 'INHERIT' });
  });
});
