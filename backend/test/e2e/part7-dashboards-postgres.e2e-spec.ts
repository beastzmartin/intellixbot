/**
 * Part 7 Regression & Security E2E Suite (Real PostgreSQL + HTTP):
 * Verifies intelligent user-wise perspectives, ADMIN/HR/TEAM/DEPARTMENT/PM/CLIENT/GUEST isolation,
 * custom dashboard scope bindings, LINE_CHART / WORKLOAD_SUMMARY / RECENT_ACTIVITY widgets,
 * optimistic layout concurrency (409), and Smart Action Center critical-item dismissal blocks.
 */
import * as request from 'supertest';
import {
  createHierarchyRbacFixture,
  FixtureActor,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';

jest.setTimeout(240000);

describe('Part 7 User-Wise Dashboards, Custom Builder & Action Center (PostgreSQL, HTTP)', () => {
  let fx: HierarchyRbacFixture;
  let authz: AuthorizationService;
  let hrAdmin: FixtureActor;
  let billingDelegate: FixtureActor;
  let collaborator: FixtureActor;
  let publicTaskId: string;
  let privateTaskId: string;
  let urgentOverdueTaskId: string;

  async function provisionWithPhone(
    fullName: string,
    phoneNumber: string,
    accountType = 'EMPLOYEE',
    extra: Record<string, any> = {},
  ): Promise<FixtureActor> {
    const acc = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/people/accounts`, {
      accountType,
      fullName,
      phoneNumber,
      activationMethod: 'DIRECT',
      ...extra,
    });
    fx.limiter.memoryStore.clear();
    const ch = await request(fx.app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber });
    fx.limiter.memoryStore.clear();
    const ver = await request(fx.app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ challengeId: ch.body.data.challengeId, otp: '246810' });
    return {
      id: ver.body.data.user.id,
      token: ver.body.data.tokens.accessToken,
      phoneNumber,
      memberId: acc.memberId,
      employeeId: acc.employeeId,
    };
  }

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    authz = fx.app.get(AuthorizationService);

    hrAdmin = await provisionWithPhone('HR Director', '+12025559701', 'EMPLOYEE');
    const hrRole = await fx.prisma.role.findFirst({ where: { key: 'HR_ADMIN', scope: 'WORKSPACE' } });
    if (hrRole) {
      await fx.prisma.workspaceMembership.update({
        where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: hrAdmin.id } },
        data: { roleId: hrRole.id, memberType: 'HR_ADMIN' },
      });
    }

    const billingRole = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/roles`, {
      name: 'Billing Delegate Admin',
      description: 'Admin-level workspace operator with delegated billing rights',
      permissionConfigs: [
        { key: PermissionKey.WORKSPACE_READ, granted: true, scope: 'ALL' },
        { key: PermissionKey.WORKSPACE_UPDATE, granted: true, scope: 'ALL' },
        { key: PermissionKey.BILLING_VIEW, granted: true, scope: 'ALL' },
        { key: PermissionKey.BILLING_MANAGE, granted: true, scope: 'ALL' },
        { key: PermissionKey.TASK_READ, granted: true, scope: 'ASSIGNED' },
      ],
    });
    billingDelegate = await provisionWithPhone('Billing Delegate', '+12025559702', 'EMPLOYEE');
    await fx.prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: billingDelegate.id } },
      data: { roleId: billingRole.id },
    });

    collaborator = await provisionWithPhone('Scoped Collaborator', '+12025559703', 'PROJECT_COLLABORATOR', {
      projectIds: [fx.projPublicId],
    });
    await fx.prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: collaborator.id } },
      data: { scopedProjectIds: '[]', scopedTaskIds: '[]' },
    });

    const existingTodo = await fx.prisma.taskStatus.findFirst({
      where: { workspaceId: fx.wsA1Id, projectId: null, category: 'NOT_STARTED' },
    });
    const todoStatusId = existingTodo
      ? existingTodo.id
      : (
          await fx.prisma.taskStatus.create({
            data: {
              workspaceId: fx.wsA1Id,
              name: 'Todo',
              category: 'NOT_STARTED',
              color: '#64748b',
              sortOrder: 1,
              isDefault: true,
            },
          })
        ).id;

    const pubTask = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: fx.projPublicId,
        departmentId: fx.deptSalesId,
        taskNumber: 7101,
        taskKey: 'P7-7101',
        title: 'Part7 Public Deliverable',
        statusId: todoStatusId,
        priority: 'MEDIUM',
        createdBy: fx.actors.orgAOwner.id,
        ownerId: fx.actors.orgAOwner.id,
        primaryAssigneeId: fx.actors.wsAdmin.id,
        assignments: {
          create: {
            workspaceId: fx.wsA1Id,
            userId: fx.actors.wsAdmin.id,
            assignedBy: fx.actors.orgAOwner.id,
          },
        },
      },
    });
    publicTaskId = pubTask.id;

    const privTask = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: fx.projPrivateId,
        taskNumber: 7102,
        taskKey: 'P7-7102',
        title: 'Part7 Top Secret M&A Task',
        statusId: todoStatusId,
        priority: 'URGENT',
        createdBy: fx.actors.privateCreator.id,
        ownerId: fx.actors.privateCreator.id,
        primaryAssigneeId: fx.actors.level2Manager.id,
        assignments: {
          create: {
            workspaceId: fx.wsA1Id,
            userId: fx.actors.level2Manager.id,
            assignedBy: fx.actors.privateCreator.id,
          },
        },
      },
    });
    privateTaskId = privTask.id;

    const overdueUrgent = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: fx.projPublicId,
        taskNumber: 7103,
        taskKey: 'P7-7103',
        title: 'Part7 Critical Overdue Escalation',
        statusId: todoStatusId,
        priority: 'URGENT',
        dueDate: new Date(Date.now() - 3 * 86400_000),
        createdBy: fx.actors.orgAOwner.id,
        ownerId: fx.actors.orgAOwner.id,
        primaryAssigneeId: fx.actors.level4Employee.id,
        assignments: {
          create: {
            workspaceId: fx.wsA1Id,
            userId: fx.actors.level4Employee.id,
            assignedBy: fx.actors.orgAOwner.id,
          },
        },
      },
    });
    urgentOverdueTaskId = overdueUrgent.id;

    authz.invalidatePermissionCache(fx.wsA1Id);
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  afterEach(() => {
    expect([...new Set(fx.badQueries.splice(0))]).toEqual([]);
    expect([...new Set(fx.serverErrors.splice(0))]).toEqual([]);
  });

  it('isolates perspectives across HR_ADMIN, delegated billing ADMIN, TEAM vs DEPARTMENT managers, external clients & collaborators', async () => {
    // 1. HR_ADMIN resolves HR_ATTENDANCE_OVERVIEW; L2 manager (only hrms.view + leave.approve) does not
    const hrResolve = await fx.ok(hrAdmin.token, 'get', `/workspaces/${fx.wsA1Id}/dashboards/resolve`);
    expect(hrResolve.eligibleDashboards.map((d: any) => d.key)).toContain('HR_ATTENDANCE_OVERVIEW');

    const mgrResolve = await fx.ok(fx.actors.level2Manager.token, 'get', `/workspaces/${fx.wsA1Id}/dashboards/resolve`);
    expect(mgrResolve.eligibleDashboards.map((d: any) => d.key)).toContain('MANAGER_OVERVIEW');
    expect(mgrResolve.eligibleDashboards.map((d: any) => d.key)).not.toContain('HR_ATTENDANCE_OVERVIEW');

    // 2. Delegated billing admin accesses ADMIN_OVERVIEW billing summary; non-owner wsAdmin cannot
    const billingAdminView = await fx.ok(
      billingDelegate.token,
      'get',
      `/workspaces/${fx.wsA1Id}/dashboards/overview?perspective=ADMIN_OVERVIEW&fresh=1`,
    );
    expect(billingAdminView.sections.billingSummary).toBeTruthy();

    // 3. Private project task must NOT leak to non-member wsAdmin on ADMIN_OVERVIEW
    const wsAdminRes = await fx.ok(
      fx.actors.wsAdmin.token,
      'get',
      `/workspaces/${fx.wsA1Id}/dashboards/overview?perspective=ADMIN_OVERVIEW&fresh=1`,
    );
    expect(JSON.stringify(wsAdminRes)).not.toContain('Part7 Top Secret M&A Task');

    // 4. Filter spoofing into Private project rejected with 403
    const spoofedRes = await fx.call(
      fx.actors.level4Employee.token,
      'get',
      `/workspaces/${fx.wsA1Id}/dashboards/overview?perspective=MY_WORK&projectId=${fx.projPrivateId}`,
    );
    expect(spoofedRes.status).toBe(403);

    // 5. External client strictly confined to CLIENT_PORTAL and blocked from internal perspectives
    const clientResolve = await fx.ok(fx.actors.externalClient.token, 'get', `/workspaces/${fx.wsA1Id}/dashboards/resolve`);
    expect(clientResolve.eligibleDashboards.map((d: any) => d.key)).toEqual(['CLIENT_PORTAL']);

    const clientInternalAttempt = await fx.call(
      fx.actors.externalClient.token,
      'get',
      `/workspaces/${fx.wsA1Id}/dashboards/overview?perspective=MY_WORK`,
    );
    expect(clientInternalAttempt.status).toBe(403);

    const clientPortal = await fx.ok(
      fx.actors.externalClient.token,
      'get',
      `/workspaces/${fx.wsA1Id}/dashboards/overview?perspective=CLIENT_PORTAL`,
    );
    expect(JSON.stringify(clientPortal)).not.toContain('Part7 Top Secret M&A Task');

    // 6. Empty allowlist collaborator & multiWsUser workspace boundary
    const collabOverview = await fx.ok(
      collaborator.token,
      'get',
      `/workspaces/${fx.wsA1Id}/dashboards/overview?perspective=GUEST_WORKSPACE`,
    );
    expect(collabOverview.summary.totalTasks ?? collabOverview.summary.total ?? 0).toBe(0);

    const multiWsA2 = await fx.ok(
      fx.actors.multiWsUser.token,
      'get',
      `/workspaces/${fx.wsA2Id}/dashboards/resolve`,
    );
    expect(multiWsA2.eligibleDashboards.map((d: any) => d.key)).not.toContain('ADMIN_OVERVIEW');
  });

  it('validates custom dashboard scopeType/scopeId, queries real widgets without private leaks, enforces default uniqueness & 409 layout concurrency, and blocks critical dismissal', async () => {
    // 1. Invalid project scope rejected cleanly
    const badScope = await fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/dashboards`, {
      name: 'Invalid Proj Board',
      visibility: 'WORKSPACE',
      scopeType: 'PROJECT',
      scopeId: '00000000-0000-4000-8000-000000000000',
    });
    expect([400, 403, 404]).toContain(badScope.status);

    // 2. Default uniqueness across shared dashboards
    const d1 = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/dashboards`, {
      name: 'Exec Board One',
      visibility: 'WORKSPACE',
      scopeType: 'WORKSPACE',
      isDefault: true,
    });
    const d2 = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/dashboards`, {
      name: 'Exec Board Two',
      visibility: 'WORKSPACE',
      scopeType: 'WORKSPACE',
      isDefault: true,
    });
    const d1Refetched = await fx.ok(fx.actors.orgAOwner.token, 'get', `/dashboards/${d1.id}`);
    const d2Refetched = await fx.ok(fx.actors.orgAOwner.token, 'get', `/dashboards/${d2.id}`);
    expect(d1Refetched.isDefault).toBe(false);
    expect(d2Refetched.isDefault).toBe(true);

    // 3. Non-owner wsAdmin cannot convert owner's shared dashboard to PRIVATE
    const lockAttempt = await fx.call(fx.actors.wsAdmin.token, 'patch', `/dashboards/${d2.id}`, {
      visibility: 'PRIVATE',
    });
    expect(lockAttempt.status).toBe(403);

    // 4. Add LINE_CHART, WORKLOAD_SUMMARY, RECENT_ACTIVITY widgets and query as wsAdmin -> privateTaskId excluded
    const wLine = await fx.ok(fx.actors.orgAOwner.token, 'post', `/dashboards/${d2.id}/widgets`, {
      title: 'Velocity Trend',
      widgetType: 'LINE_CHART',
      queryConfig: { days: 7 },
    });
    const wWork = await fx.ok(fx.actors.orgAOwner.token, 'post', `/dashboards/${d2.id}/widgets`, {
      title: 'Team Workload',
      widgetType: 'WORKLOAD_SUMMARY',
    });
    const wAct = await fx.ok(fx.actors.orgAOwner.token, 'post', `/dashboards/${d2.id}/widgets`, {
      title: 'Recent Updates',
      widgetType: 'RECENT_ACTIVITY',
    });

    const queryAsAdmin = await fx.ok(fx.actors.wsAdmin.token, 'post', `/dashboards/${d2.id}/query`);
    expect(queryAsAdmin.widgetData[wLine.id].series.length).toBe(7);
    expect(typeof queryAsAdmin.widgetData[wWork.id].available).toBe('boolean');
    expect(queryAsAdmin.widgetData[wAct.id]).toBeDefined();
    expect(JSON.stringify(queryAsAdmin)).not.toContain(privateTaskId);

    // 5. Optimistic concurrency on layout save
    const initialLayout = await fx.ok(
      fx.actors.orgAOwner.token,
      'get',
      `/workspaces/${fx.wsA1Id}/dashboards/layout?perspective=OWNER_OVERVIEW`,
    );
    expect(initialLayout.revision).toBe(1);
    const savedLayout = await fx.ok(
      fx.actors.orgAOwner.token,
      'put',
      `/workspaces/${fx.wsA1Id}/dashboards/layout`,
      {
        perspective: 'OWNER_OVERVIEW',
        widgets: [{ instanceId: 'w_1', widgetId: 'workspace_kpis', colSpan: 12 }],
        expectedRevision: 1,
      },
    );
    expect(savedLayout.revision).toBe(2);

    const staleSave = await fx.call(
      fx.actors.orgAOwner.token,
      'put',
      `/workspaces/${fx.wsA1Id}/dashboards/layout`,
      {
        perspective: 'OWNER_OVERVIEW',
        widgets: [{ instanceId: 'w_1', widgetId: 'workspace_kpis', colSpan: 6 }],
        expectedRevision: 1,
      },
    );
    expect(staleSave.status).toBe(409);

    // 6. Smart Action Center blocks dismissing CRITICAL overdue urgent item even with INFORMATIONAL hint
    const acRes = await fx.ok(
      fx.actors.level4Employee.token,
      'get',
      `/workspaces/${fx.wsA1Id}/dashboards/action-center?perspective=MY_WORK`,
    );
    const criticalItem = (acRes.items || []).find(
      (it: any) => it.sourceResourceId === urgentOverdueTaskId || it.category === 'CRITICAL',
    );
    expect(criticalItem).toBeTruthy();
    expect(criticalItem.canDismiss).toBe(false);

    const dismissAttempt = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/dashboards/action-center/${encodeURIComponent(criticalItem.actionKey)}/dismiss`,
      { category: 'INFORMATIONAL' },
    );
    expect([400, 403]).toContain(dismissAttempt.status);

    // Public task reference sanity check
    expect(publicTaskId).toBeTruthy();
  });
});
