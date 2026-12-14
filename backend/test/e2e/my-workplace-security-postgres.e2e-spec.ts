import { createHash } from 'crypto';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { PermissionKey, PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';
import { SecretBoxService } from '../../src/modules/auth/services/secret-box.service';

jest.setTimeout(300000);

describe('My Workplace Self-Service & Confidentiality Security E2E (PostgreSQL HTTP)', () => {
  let fx: HierarchyRbacFixture;
  let authz: AuthorizationService;
  let entitlements: EntitlementsService;
  let secretBox: SecretBoxService;

  let peerPayslipId: string;
  let confidentialDocId: string;
  let visibleDocId: string;
  let emp2Code: string;

  const grantEntitlements = async (workspaceId: string, userIds: string[]) => {
    const hrmsEntitlements = ENTITLEMENT_CATALOG.filter(
      (e) => e.group === 'HRMS' && e.kind !== 'LIMIT',
    ).map((e) => e.key);
    const allGranted = [...hrmsEntitlements, 'attendance', 'leave', 'approvals', 'reports', 'automation'];
    const product = await fx.prisma.billingModule.upsert({
      where: { code: 'HRMS' },
      create: {
        code: 'HRMS',
        name: 'HRMS',
        description: 'HRMS module',
        status: 'PUBLISHED',
        entitlementKeys: JSON.stringify(hrmsEntitlements),
      },
      update: { status: 'PUBLISHED', entitlementKeys: JSON.stringify(hrmsEntitlements) },
    });
    const wsMods = ['tasks', 'projects', 'employees', 'departments', 'attendance', 'leave', 'approvals', 'reports', 'hrms'];
    await fx.prisma.workspace.update({ where: { id: workspaceId }, data: { enabledModules: JSON.stringify(wsMods) } });
    await fx.prisma.workspaceSettings.upsert({
      where: { workspaceId },
      create: { workspaceId, enabledModules: JSON.stringify(wsMods) },
      update: { enabledModules: JSON.stringify(wsMods) },
    });
    const overridesJson = JSON.stringify({ grant: allGranted, limits: { hrms_employees_max: 50, seats: null } });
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
    const existingItem = await fx.prisma.subscriptionItem.findFirst({ where: { workspaceId, moduleCode: 'HRMS' } });
    if (existingItem) {
      await fx.prisma.subscriptionItem.update({
        where: { id: existingItem.id },
        data: { status: 'ACTIVE', seats: 50, terms: JSON.stringify({ entitlements: hrmsEntitlements }) },
      });
    } else {
      await fx.prisma.subscriptionItem.create({
        data: {
          subscriptionId: sub.id,
          workspaceId,
          moduleId: product.id,
          moduleCode: 'HRMS',
          moduleName: 'HRMS',
          status: 'ACTIVE',
          seats: 50,
          terms: JSON.stringify({ entitlements: hrmsEntitlements }),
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

  const grantPermissionOverrides = async (workspaceId: string, userId: string, keys: PermissionKey[]) => {
    const member = await fx.prisma.workspaceMembership.findFirstOrThrow({
      where: { workspaceId, userId },
    });
    const perms = await fx.prisma.permission.findMany({ where: { key: { in: keys } } });
    for (const p of perms) {
      await fx.prisma.memberPermissionOverride.upsert({
        where: { membershipId_permissionId: { membershipId: member.id, permissionId: p.id } },
        create: { workspaceId, membershipId: member.id, permissionId: p.id, effect: 'ALLOW', scope: PermissionScope.OWN },
        update: { effect: 'ALLOW', scope: PermissionScope.OWN },
      });
    }
    authz.invalidatePermissionCache(workspaceId);
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    authz = fx.app.get(AuthorizationService);
    entitlements = fx.app.get(EntitlementsService);
    secretBox = fx.app.get(SecretBoxService);

    await grantEntitlements(fx.wsA1Id, [
      fx.actors.orgAOwner.id,
      fx.actors.wsAdmin.id,
      fx.actors.level2Manager.id,
      fx.actors.level4Employee.id,
    ]);
    await grantEntitlements(fx.wsB1Id, [fx.actors.orgBOwner.id]);

    // Reuse fixture employee records for level2Manager & level4Employee in wsA1
    const emp2 = await fx.prisma.employee.findUniqueOrThrow({
      where: { id: fx.actors.level2Manager.employeeId! },
    });
    const emp4 = await fx.prisma.employee.findUniqueOrThrow({
      where: { id: fx.actors.level4Employee.employeeId! },
    });
    emp2Code = emp2.employeeCode;

    // Restrict memberModuleAccess.hrms = false on level2Manager & level4Employee to simulate PM/Member without HR Admin visibility
    await fx.prisma.workspaceMembership.updateMany({
      where: { workspaceId: fx.wsA1Id, userId: { in: [fx.actors.level2Manager.id, fx.actors.level4Employee.id] } },
      data: { moduleAccess: JSON.stringify({ tasks: true, projects: true, hrms: false, attendance: true, leave: true, approvals: true }) },
    });

    // Grant level2Manager self-service overrides WITHOUT hrms.view
    await grantPermissionOverrides(fx.wsA1Id, fx.actors.level2Manager.id, [
      PermissionKey.WORKPLACE_PROFILE_VIEW,
      PermissionKey.WORKPLACE_PROFILE_EDIT,
      PermissionKey.WORKPLACE_HOLIDAYS_VIEW,
      PermissionKey.WORKPLACE_DOCUMENTS_VIEW,
      PermissionKey.HRMS_PAYSLIPS_SELF_VIEW,
      PermissionKey.HRMS_HELPDESK_SUBMIT,
      PermissionKey.HRMS_GRIEVANCES_SUBMIT,
      PermissionKey.HRMS_WORKFORCE_REQUEST_APPLY,
    ]);

    // Seed peer (emp4) published payslip so emp2 trying to access peerPayslipId is tested
    const periodStart = new Date('2026-10-01T00:00:00Z');
    const periodEnd = new Date('2026-10-31T23:59:59Z');
    const run = await fx.prisma.hrmsPayrollRun.create({
      data: {
        workspaceId: fx.wsA1Id,
        runNumber: 'PR-2026-10-01',
        periodKey: '2026-10',
        periodStart,
        periodEnd,
        status: 'FINALIZED',
        preparedById: fx.actors.orgAOwner.id,
      },
    });
    const breakdownEncrypted = secretBox.seal(
      JSON.stringify({ basicPay: 50000 }),
      `hrms:${fx.wsA1Id}:payroll-item:${emp4.id}`,
    );
    const runItem = await fx.prisma.hrmsPayrollRunItem.create({
      data: {
        workspaceId: fx.wsA1Id,
        payrollRunId: run.id,
        employeeId: emp4.id,
        grossPay: 50000,
        totalDeductions: 5000,
        netPay: 45000,
        breakdownEncrypted,
      },
    });
    const snapshotEncrypted = secretBox.seal(
      JSON.stringify({
        payslipNumber: 'PS-EMP4-001',
        grossPay: 50000,
        netPay: 45000,
      }),
      `payslip:${fx.wsA1Id}:${emp4.id}`,
    );
    const peerPayslip = await fx.prisma.hrmsPayslip.create({
      data: {
        workspaceId: fx.wsA1Id,
        payrollRunId: run.id,
        runItemId: runItem.id,
        employeeId: emp4.id,
        payslipNumber: 'PS-EMP4-001',
        periodKey: '2026-10',
        periodStart,
        periodEnd,
        grossPay: 50000,
        totalDeductions: 5000,
        netPay: 45000,
        snapshotEncrypted,
        snapshotHash: createHash('sha256').update(snapshotEncrypted).digest('hex'),
        isPublished: true,
        publishedAt: new Date(),
      },
    });
    peerPayslipId = peerPayslip.id;

    // Seed confidential & shared documents on emp2
    const visDoc = await fx.prisma.hrmsEmployeeDocument.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: emp2.id,
        title: 'Employee Handbook Letter',
        category: 'LETTER',
        visibility: 'EMPLOYEE_AND_HR',
        isConfidential: false,
        requiresAcknowledgment: true,
      },
    });
    visibleDocId = visDoc.id;

    const confDoc = await fx.prisma.hrmsEmployeeDocument.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: emp2.id,
        title: 'Internal HR Compensation Review Note',
        category: 'OTHER',
        visibility: 'CONFIDENTIAL_HR_ONLY',
        isConfidential: true,
      },
    });
    confidentialDocId = confDoc.id;

    // Seed Helpdesk ticket with internal HR note for emp2
    await fx.prisma.hrmsHelpdeskTicket.create({
      data: {
        workspaceId: fx.wsA1Id,
        ticketNumber: 'HRD-2026-0999',
        employeeId: emp2.id,
        category: 'HR_QUERY',
        subject: 'Tax statement inquiry',
        description: 'Please clarify my Form 16 schedule.',
        messagesJson: [
          { id: 'pub_1', body: 'Received, checking with payroll team.', isInternalNote: false },
          { id: 'priv_1', body: 'CONFIDENTIAL_HR_INTERNAL_AUDIT_NOTE', isInternalNote: true },
        ],
      },
    });

    // Seed Grievance with encrypted investigation notes for emp2
    await fx.prisma.hrmsGrievance.create({
      data: {
        workspaceId: fx.wsA1Id,
        caseNumber: 'GRV-2026-0001',
        complainantEmployeeId: emp2.id,
        isAnonymous: false,
        category: 'POLICY',
        severity: 'MEDIUM',
        descriptionEncrypted: secretBox.seal('Shift schedule mismatch inquiry', `hrms:${fx.wsA1Id}:grievance:seed:description`),
        investigationNotesEncrypted: secretBox.seal('CONFIDENTIAL_INVESTIGATOR_ONLY_NOTE', `hrms:${fx.wsA1Id}:grievance:seed:investigation`),
      },
    });

    authz.invalidatePermissionCache(fx.wsA1Id);
  }, 300000);

  afterAll(async () => {
    if (!fx) return;
    await fx.teardown();
    expect(fx.badQueries).toEqual([]);
    expect(fx.serverErrors).toEqual([]);
  });

  it('allows self-service My Workplace for permitted user with memberModuleAccess.hrms=false while keeping /hrms/* 403 Forbidden', async () => {
    const pmToken = fx.actors.level2Manager.token;

    // /me/context exposes My Workplace separately from HR Admin
    const sw = await fx.ok(pmToken, 'post', '/me/context/switch-workspace', { workspaceId: fx.wsA1Id });
    expect(sw.navigation?.hrmsAvailable).toBe(false);
    expect(sw.navigation?.workplaceAvailable).toBe(true);
    expect(sw.accessContract?.myWorkplace?.available).toBe(true);
    expect(sw.accessContract?.workplacePermissions).toContain(PermissionKey.WORKPLACE_PROFILE_VIEW);

    // Administrative HRMS stays strictly blocked (DEC-337)
    const hrDash = await fx.call(pmToken, 'get', `/workspaces/${fx.wsA1Id}/hrms/dashboard`);
    expect(hrDash.status).toBe(403);
    const hrEmp = await fx.call(pmToken, 'get', `/workspaces/${fx.wsA1Id}/hrms/employees`);
    expect(hrEmp.status).toBe(403);

    // My Workplace overview, profile & helpdesk succeed
    const overview = await fx.ok(pmToken, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/overview`);
    expect(overview.workplaceAvailable).toBe(true);
    expect(overview.employee?.employeeCode).toBe(emp2Code);

    const docs = await fx.ok(pmToken, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/documents`);
    expect(docs.items.map((d: any) => d.id)).toContain(visibleDocId);
    expect(docs.items.map((d: any) => d.id)).not.toContain(confidentialDocId);

    const tickets = await fx.ok(pmToken, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/helpdesk`);
    const serializedTickets = JSON.stringify(tickets);
    expect(serializedTickets).not.toContain('CONFIDENTIAL_HR_INTERNAL_AUDIT_NOTE');

    const grievances = await fx.ok(pmToken, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/grievances`);
    expect(JSON.stringify(grievances)).not.toContain('CONFIDENTIAL_INVESTIGATOR_ONLY_NOTE');
  });

  it('blocks peer payslips, confidential documents, forged employeeId, disabled features, cross-workspace & guest access', async () => {
    const pmToken = fx.actors.level2Manager.token;
    const empToken = fx.actors.level4Employee.token;
    const guestToken = fx.actors.guestEmpty.token;
    const ownerToken = fx.actors.orgAOwner.token;

    // Peer payslip & confidential doc access rejected
    const peerPayRes = await fx.call(pmToken, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/payslips/${peerPayslipId}`);
    expect([403, 404]).toContain(peerPayRes.status);
    const confDocAck = await fx.call(pmToken, 'post', `/workspaces/${fx.wsA1Id}/my-workplace/documents/${confidentialDocId}/acknowledge`, {});
    expect([403, 404]).toContain(confDocAck.status);

    // Forged employeeId in body is rejected by whitelist DTO validation
    const forgedLeave = await fx.call(pmToken, 'post', `/workspaces/${fx.wsA1Id}/my-workplace/leave`, {
      employeeId: 'forged_emp_id',
      startDate: '2026-12-20',
      endDate: '2026-12-21',
    });
    expect([400, 403]).toContain(forgedLeave.status);

    // Plain MEMBER (level4Employee) without self-service grants gets 403 on payslips & expenses
    const empPayslips = await fx.call(empToken, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/payslips`);
    expect(empPayslips.status).toBe(403);
    const empExpenses = await fx.call(empToken, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/expenses`);
    expect(empExpenses.status).toBe(403);

    // Guest & cross-tenant access blocked
    const guestOverview = await fx.call(guestToken, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/overview`);
    expect(guestOverview.status).toBe(403);
    const crossTenant = await fx.call(pmToken, 'get', `/workspaces/${fx.wsB1Id}/my-workplace/overview`);
    expect(crossTenant.status).toBe(403);

    // Admin disables payslips feature via My Workplace config -> immediately blocks pmToken
    await fx.ok(ownerToken, 'put', `/workspaces/${fx.wsA1Id}/my-workplace/config`, {
      enabled: true,
      features: { payslips: false },
    });
    const pmPayslipsAfterToggle = await fx.call(pmToken, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/payslips`);
    expect(pmPayslipsAfterToggle.status).toBe(403);
  });
});
