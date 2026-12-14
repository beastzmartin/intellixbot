import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { decideAsAssignedApprovers } from '../fixtures/assigned-approvers';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { PersonalWorkspaceService } from '../../src/modules/workspaces/services/personal-workspace.service';
import { PermissionKey, PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';

jest.setTimeout(300000);

describe('Module Switch & End-to-End RBAC Security Matrix (PostgreSQL 16 HTTP)', () => {
  let fx: HierarchyRbacFixture;
  let authz: AuthorizationService;
  let entitlements: EntitlementsService;
  let personalWsService: PersonalWorkspaceService;

  const grantHrmsToWorkspace = async (workspaceId: string, userIds: string[]) => {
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
      grant: [...hrmsEntitlements, 'automation', 'reports', 'attendance', 'leave', 'approvals'],
      limits: { hrms_employees_max: 50, seats: null },
    });

    const wsMods = [
      'tasks',
      'projects',
      'ideas',
      'employees',
      'departments',
      'clients',
      'templates',
      'checklists',
      'attendance',
      'leave',
      'approvals',
      'automation',
      'reports',
      'activity',
      'time_tracking',
      'calendar',
      'hrms',
    ];
    await fx.prisma.workspace.update({
      where: { id: workspaceId },
      data: { enabledModules: JSON.stringify(wsMods) },
    });
    await fx.prisma.workspaceSettings.upsert({
      where: { workspaceId },
      create: { workspaceId, enabledModules: JSON.stringify(wsMods) },
      update: { enabledModules: JSON.stringify(wsMods) },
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

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    authz = fx.app.get(AuthorizationService);
    entitlements = fx.app.get(EntitlementsService);
    personalWsService = fx.app.get(PersonalWorkspaceService);

    await grantHrmsToWorkspace(fx.wsA1Id, [
      fx.actors.orgAOwner.id,
      fx.actors.wsAdmin.id,
      fx.actors.level2Manager.id,
      fx.actors.level4Employee.id,
    ]);
    await grantHrmsToWorkspace(fx.wsB1Id, [fx.actors.orgBOwner.id]);

    // Ensure wsA2 has ONLY tasks, projects, employees (no attendance, no leave, no hrms)
    const wsA2Mods = ['tasks', 'projects', 'employees', 'departments'];
    await fx.ok(fx.actors.orgAOwner.token, 'patch', `/workspaces/${fx.wsA2Id}/settings`, {
      enabledModules: wsA2Mods,
      acknowledgeDependencyWarnings: true,
    });
    entitlements.invalidate(fx.wsA2Id);
    authz.invalidatePermissionCache(fx.wsA2Id);
  }, 300000);

  afterAll(async () => {
    if (!fx) return;
    await fx.teardown();
    expect(fx.badQueries).toEqual([]);
    expect(fx.serverErrors).toEqual([]);
  });

  it('enforces 4-layer module switching & clean fallback across org, non-HRMS, personal, guest and memberModuleAccess states', async () => {
    const ownerToken = fx.actors.orgAOwner.token;
    const empToken = fx.actors.level4Employee.token;
    const guestToken = fx.actors.guestEmpty.token;

    // 1. Owner switches to wsA1 with hrms -> activeModule stays hrms
    const swHrms = await fx.ok(ownerToken, 'post', '/me/context/switch-workspace', {
      workspaceId: fx.wsA1Id,
      lastModule: 'hrms',
    });
    expect(swHrms.activeModule).toBe('hrms');
    expect(swHrms.navigation.hrmsAvailable).toBe(true);
    expect(swHrms.navigation.attendanceAvailable).toBe(true);

    // 2. Owner switches to wsA2 (only tasks/projects/employees, NO attendance/leave/hrms) with lastModule: 'hrms'
    // Also proves employees-only workspace does NOT turn on attendanceAvailable!
    const swNoHr = await fx.ok(ownerToken, 'post', '/me/context/switch-workspace', {
      workspaceId: fx.wsA2Id,
      lastModule: 'hrms',
    });
    expect(swNoHr.activeModule).toBe('tasks');
    expect(swNoHr.navigation.hrmsAvailable).toBe(false);
    expect(swNoHr.navigation.attendanceAvailable).toBe(false);

    // 3. Owner switches to Personal Workspace -> clamps lastModule: 'hrms' -> 'tasks', zero org modules
    const personal = await personalWsService.getOrCreatePersonalWorkspace(fx.actors.orgAOwner.id);
    const swPersonal = await fx.ok(ownerToken, 'post', '/me/context/switch-workspace', {
      workspaceId: personal.id,
      lastModule: 'hrms',
    });
    expect(swPersonal.activeModule).toBe('tasks');
    expect(swPersonal.navigation.hrmsAvailable).toBe(false);
    expect(swPersonal.navigation.attendanceAvailable).toBe(false);

    // 4. Guest never sees Attendance or HRMS and cannot persist lastModule: 'attendance' / 'hrms'
    const guestCtx = await fx.ok(guestToken, 'post', '/me/context/switch-workspace', {
      workspaceId: fx.wsA1Id,
      lastModule: 'hrms',
    });
    expect(guestCtx.activeModule).toBe('tasks');
    expect(guestCtx.navigation.hrmsAvailable).toBe(false);
    expect(guestCtx.navigation.attendanceAvailable).toBe(false);
    const guestHrmsDenied = await fx.call(guestToken, 'get', `/workspaces/${fx.wsA1Id}/hrms/me/portal`);
    expect(guestHrmsDenied.status).toBe(403);

    // 5. Revoking memberModuleAccess.hrms hides HRMS nav AND blocks HRMS API with 403
    const leadToken = fx.actors.level3Lead.token;
    // Plain members never see HRMS (DEC-337), so this uses somebody whose role includes it
    expect((await fx.call(empToken, 'get', `/workspaces/${fx.wsA1Id}/hrms/me/portal`)).status).toBe(403);
    const empBefore = await fx.call(leadToken, 'get', `/workspaces/${fx.wsA1Id}/hrms/me/portal`);
    expect(empBefore.status).toBe(200);

    await fx.ok(
      ownerToken,
      'put',
      `/workspaces/${fx.wsA1Id}/members/${fx.actors.level3Lead.memberId}/module-access`,
      { moduleAccess: { hrms: false } },
    );

    const empSw = await fx.ok(leadToken, 'post', '/me/context/switch-workspace', {
      workspaceId: fx.wsA1Id,
      lastModule: 'hrms',
    });
    expect(empSw.activeModule).toBe('tasks');
    expect(empSw.navigation.hrmsAvailable).toBe(false);

    const empAfter = await fx.call(leadToken, 'get', `/workspaces/${fx.wsA1Id}/hrms/me/portal`);
    expect(empAfter.status).toBe(403);
    expect(empAfter.body.error?.code || empAfter.body.code).toBe('HRMS_MODULE_ACCESS_REVOKED');

    // Non-owner cannot change their own or workspace owner's module access
    const selfModAttempt = await fx.call(
      leadToken,
      'put',
      `/workspaces/${fx.wsA1Id}/members/${fx.actors.level3Lead.memberId}/module-access`,
      { moduleAccess: { hrms: true } },
    );
    expect(selfModAttempt.status).toBe(403);

    const ownerMembership = await fx.prisma.workspaceMembership.findFirstOrThrow({
      where: { workspaceId: fx.wsA1Id, userId: fx.actors.orgAOwner.id },
    });
    const adminModOwner = await fx.call(
      fx.actors.wsAdmin.token,
      'put',
      `/workspaces/${fx.wsA1Id}/members/${ownerMembership.id}/module-access`,
      { moduleAccess: { hrms: false } },
    );
    expect(adminModOwner.status).toBe(403);
  });

  it('enforces authorization on attendance SLA sweep endpoint', async () => {
    const empRes = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/approvals/sla-sweep`,
    );
    expect(empRes.status).toBe(403);

    const ownerRes = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/approvals/sla-sweep`,
    );
    expect([200, 201]).toContain(ownerRes.status);
  });

  it('enforces scope delegation partial order and blocks OWNER_ONLY escalation', async () => {
    const ownerToken = fx.actors.orgAOwner.token;
    const leadRole = await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/roles`, {
      name: 'Scoped Project Lead',
      permissionConfigs: [
        { key: PermissionKey.WORKSPACE_READ, scope: PermissionScope.ALL, granted: true },
        { key: PermissionKey.WORKSPACE_ROLES_READ, scope: PermissionScope.ALL, granted: true },
        { key: PermissionKey.WORKSPACE_ROLES_CREATE, scope: PermissionScope.ALL, granted: true },
        { key: PermissionKey.TASK_READ, scope: PermissionScope.SELECTED_PROJECTS, granted: true },
      ],
    });

    await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/roles/${leadRole.id}/assign-members`, {
      membershipIds: [fx.actors.level3Lead.memberId],
    });

    // Attempting to delegate DEPARTMENT or TEAM scope from SELECTED_PROJECTS must return 403
    const escalatedDept = await fx.call(
      fx.actors.level3Lead.token,
      'post',
      `/workspaces/${fx.wsA1Id}/roles`,
      {
        name: 'Illegal Dept Reader',
        permissionConfigs: [
          { key: PermissionKey.TASK_READ, scope: PermissionScope.DEPARTMENT, granted: true },
        ],
      },
    );
    expect(escalatedDept.status).toBe(403);

    const escalatedOwnerPerm = await fx.call(
      fx.actors.level3Lead.token,
      'post',
      `/workspaces/${fx.wsA1Id}/roles`,
      {
        name: 'Illegal Deleter',
        permissionConfigs: [
          { key: PermissionKey.WORKSPACE_DELETE, scope: PermissionScope.ALL, granted: true },
        ],
      },
    );
    expect(escalatedOwnerPerm.status).toBe(403);

    // Same or narrower scope (SELECTED_PROJECTS) is permitted
    const validChild = await fx.call(
      fx.actors.level3Lead.token,
      'post',
      `/workspaces/${fx.wsA1Id}/roles`,
      {
        name: 'Valid Scoped Child',
        permissionConfigs: [
          { key: PermissionKey.TASK_READ, scope: PermissionScope.SELECTED_PROJECTS, granted: true },
        ],
      },
    );
    expect(validChild.status).toBe(201);
  });

  it('blocks maker-checker self-approval on HRMS leave requests while allowing another approver', async () => {
    const ownerToken = fx.actors.orgAOwner.token;
    const mgr = fx.actors.level2Manager;

    // Give level2Manager explicit HRMS leave apply + approve grants
    await fx.ok(
      ownerToken,
      'put',
      `/workspaces/${fx.wsA1Id}/members/${mgr.memberId}/permission-overrides`,
      {
        overrides: [
          { permissionKey: PermissionKey.HRMS_VIEW, scope: PermissionScope.TEAM, effect: 'ALLOW' },
          { permissionKey: PermissionKey.HRMS_LEAVE_VIEW, scope: PermissionScope.TEAM, effect: 'ALLOW' },
          { permissionKey: PermissionKey.HRMS_LEAVE_APPLY, scope: PermissionScope.OWN, effect: 'ALLOW' },
          { permissionKey: PermissionKey.HRMS_LEAVE_APPROVE, scope: PermissionScope.ALL, effect: 'ALLOW' },
        ],
      },
    );

    const leaveType = await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/hrms/leave/types`, {
      code: 'ANNUAL_SEC',
      name: 'Annual Security Leave',
      isPaid: true,
    });

    const mgrEmp = await fx.prisma.employee.findFirstOrThrow({
      where: { workspaceId: fx.wsA1Id, userId: mgr.id, deletedAt: null },
    });

    // Ensure leave balance row exists so application succeeds cleanly
    await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/hrms/leave/balances/adjust`, {
      employeeId: mgrEmp.id,
      leaveTypeId: leaveType.id,
      deltaDays: 10,
      note: 'Security test balance seed',
    });

    const futureStart = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
    const futureEnd = new Date(Date.now() + 15 * 86_400_000).toISOString().slice(0, 10);

    const leaveReq = await fx.ok(mgr.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/leave/requests`, {
      employeeId: mgrEmp.id,
      leaveTypeId: leaveType.id,
      startDate: futureStart,
      endDate: futureEnd,
      reason: 'Maker-checker test leave',
    });
    const reqId = leaveReq.id || leaveReq.request?.id;
    expect(reqId).toBeTruthy();

    // Manager tries to self-approve their own leave request -> 403!
    const selfApprove = await fx.call(
      mgr.token,
      'post',
      `/workspaces/${fx.wsA1Id}/hrms/leave/requests/${reqId}/approve`,
      { comment: 'Approving myself' },
    );
    expect(selfApprove.status).toBe(403);

    // The assigned approver approves cleanly
    await decideAsAssignedApprovers(fx, (leaveReq.request || leaveReq).approvalRequestId, `/workspaces/${fx.wsA1Id}/hrms/leave/requests/${reqId}/approve`, { comment: 'Approved' });
    expect((await fx.prisma.leaveRequest.findUniqueOrThrow({ where: { id: reqId } })).status).toBe('APPROVED');
  });

  it('blocks cross-workspace IDOR mutations on HRMS leave types & performance cycles and strips employee PII in search', async () => {
    const ownerA = fx.actors.orgAOwner.token;
    const ownerB = fx.actors.orgBOwner.token;

    const ltA = await fx.ok(ownerA, 'post', `/workspaces/${fx.wsA1Id}/hrms/leave/types`, {
      code: 'IDOR_LT',
      name: 'Original Leave Type A',
      isPaid: true,
    });
    const cycleA = await fx.ok(
      ownerA,
      'post',
      `/workspaces/${fx.wsA1Id}/hrms/lifecycle/performance/cycles`,
      {
        code: 'CYC_IDOR_A',
        name: 'Cycle A Secret',
        periodStart: '2026-01-01',
        periodEnd: '2026-12-31',
      },
    );

    // Owner B (full owner of wsB1) passes wsA1 record IDs to wsB1 endpoints -> must reject (403/404)
    const idorLeaveType = await fx.call(
      ownerB,
      'put',
      `/workspaces/${fx.wsB1Id}/hrms/leave/types/${ltA.id}`,
      { code: 'IDOR_LT', name: 'Hacked by B' },
    );
    expect([403, 404]).toContain(idorLeaveType.status);

    const idorCycle = await fx.call(
      ownerB,
      'post',
      `/workspaces/${fx.wsB1Id}/hrms/lifecycle/performance/cycles`,
      {
        id: cycleA.id,
        code: 'CYC_IDOR_A',
        name: 'Hacked Cycle B',
        periodStart: '2026-01-01',
        periodEnd: '2026-12-31',
      },
    );
    expect([403, 404]).toContain(idorCycle.status);

    const verifyLt = await fx.prisma.hrmsLeaveType.findUniqueOrThrow({ where: { id: ltA.id } });
    expect(verifyLt.name).toBe('Original Leave Type A');

    // Search endpoint hides employees from guest and redacts financial PII for owner
    const guestSearch = await fx.ok(
      fx.actors.guestEmpty.token,
      'get',
      `/search?workspaceId=${fx.wsA1Id}&q=Reporting`,
    );
    expect(guestSearch.employees).toEqual([]);

    const ownerSearch = await fx.ok(
      ownerA,
      'get',
      `/search?workspaceId=${fx.wsA1Id}&q=Reporting`,
    );
    expect(ownerSearch.employees.length).toBeGreaterThanOrEqual(1);
    for (const emp of ownerSearch.employees) {
      expect(emp.baseSalary).toBeUndefined();
      expect(emp.bankDetailsEncrypted).toBeUndefined();
      expect(emp.taxIdentifier).toBeUndefined();
      expect(emp.emergencyContactPhone).toBeUndefined();
    }
  });
});
