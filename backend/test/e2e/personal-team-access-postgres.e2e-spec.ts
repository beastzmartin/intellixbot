import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { PersonalWorkspaceService } from '../../src/modules/workspaces/services/personal-workspace.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';

jest.setTimeout(120000);

describe('Track A Personal Workspaces, Analytics, Dashboards, Team Access & Public Projects (PostgreSQL)', () => {
  let fx: HierarchyRbacFixture;
  let authz: AuthorizationService;
  let personalWsId: string;

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    authz = fx.app.get(AuthorizationService);
    const personal = await fx.app
      .get(PersonalWorkspaceService)
      .getOrCreatePersonalWorkspace(fx.actors.level4Employee.id);
    personalWsId = personal.id;
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('allows personal workspace owner to access personal billing & AI overview while blocking org billing and foreign users', async () => {
    const ownerToken = fx.actors.level4Employee.token;
    const otherToken = fx.actors.orgBOwner.token;

    const matrix = await authz.resolveEffectivePermissionMatrix(fx.actors.level4Employee.id, personalWsId);
    expect(matrix.permissions[PermissionKey.PERSONAL_BILLING_MANAGE]?.granted).toBe(true);
    expect(matrix.permissions[PermissionKey.BILLING_VIEW]?.granted).toBe(false);
    expect(matrix.permissions[PermissionKey.BILLING_MANAGE]?.granted).toBe(false);

    const orgMatrix = await authz.resolveEffectivePermissionMatrix(fx.actors.orgAOwner.id, fx.wsA1Id);
    expect(orgMatrix.permissions[PermissionKey.PERSONAL_BILLING_MANAGE]?.granted).toBe(false);

    const p = await fx.ok(ownerToken, 'get', `/workspaces/${personalWsId}/billing/personal`);
    expect(p.personal).toBe(true);
    expect(p.subscription?.planCode).toBe('PERSONAL');
    expect(p.permissions).toMatchObject({ view: false, manage: false, personalManage: true });

    const aiOverview = await fx.call(ownerToken, 'get', `/workspaces/${personalWsId}/ai/billing`);
    expect(aiOverview.status).toBeLessThan(300);

    // Foreign user rejected on personal billing and AI billing
    expect((await fx.call(otherToken, 'get', `/workspaces/${personalWsId}/billing/personal`)).status).toBe(403);
    expect((await fx.call(otherToken, 'get', `/workspaces/${personalWsId}/ai/billing`)).status).toBe(403);

    // Organizational billing mutations rejected in personal workspace
    expect(
      (await fx.call(ownerToken, 'patch', `/workspaces/${personalWsId}/billing/details`, { companyName: 'Nope' })).status,
    ).toBe(400);
    expect((await fx.call(ownerToken, 'get', `/workspaces/${personalWsId}/billing/wallet`)).status).toBe(400);

    // Personal billing ownership does NOT grant access to wsA1 organizational billing
    expect((await fx.call(ownerToken, 'get', `/workspaces/${fx.wsA1Id}/billing`)).status).toBe(403);
    expect((await fx.call(ownerToken, 'get', `/workspaces/${fx.wsA1Id}/billing/personal`)).status).toBe(403);
  });

  it('serves /me/analytics to regular employees without analytics.read while denying org insights and foreign workspaces', async () => {
    const memberRole = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/roles`, {
      name: 'Analytics Personal Only',
      description: 'No org analytics.read',
      permissionConfigs: [
        { key: 'workspace.read', granted: true, scope: 'ALL' },
        { key: 'task.read', granted: true, scope: 'ASSIGNED' },
        { key: 'dashboard.view', granted: true, scope: 'OWN' },
        { key: 'project.read', granted: true, scope: 'ALL' },
      ],
    });
    await fx.prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id } },
      data: { roleId: memberRole.id },
    });
    authz.invalidatePermissionCache(fx.wsA1Id);

    const empToken = fx.actors.level4Employee.token;
    const personalStats = await fx.ok(empToken, 'get', `/me/analytics?workspaceId=${fx.wsA1Id}&range=THIS_MONTH`);
    expect(typeof personalStats.totalTasks).toBe('number');
    expect(typeof personalStats.completionRate).toBe('number');

    expect((await fx.call(empToken, 'get', `/workspaces/${fx.wsA1Id}/analytics/insights`)).status).toBe(403);
    expect((await fx.call(empToken, 'get', `/me/analytics?workspaceId=${fx.wsB1Id}`)).status).toBe(403);
  });

  it('keeps personal dashboards isolated and prevents shared dashboard creation in personal space or without dashboard.manage', async () => {
    const empToken = fx.actors.level4Employee.token;

    // Without visibility or with WORKSPACE visibility in personal space -> forbidden
    const personalShared = await fx.call(empToken, 'post', `/workspaces/${personalWsId}/dashboards`, {
      name: 'Illegal Shared In Personal',
      visibility: 'WORKSPACE',
    });
    expect(personalShared.status).toBe(403);

    // Omitting visibility in personal space creates PRIVATE/PERSONAL safely
    const personalOwn = await fx.ok(empToken, 'post', `/workspaces/${personalWsId}/dashboards`, {
      name: 'Personal Focus',
    });
    expect(personalOwn.visibility).toBe('PRIVATE');
    expect(personalOwn.scopeType).toBe('PERSONAL');

    // In org workspace without dashboard.manage, can create PRIVATE but not WORKSPACE
    const orgPrivate = await fx.ok(empToken, 'post', `/workspaces/${fx.wsA1Id}/dashboards`, {
      name: 'My Org Personal Board',
      visibility: 'PRIVATE',
    });
    expect(orgPrivate.visibility).toBe('PRIVATE');

    const orgSharedDenied = await fx.call(empToken, 'post', `/workspaces/${fx.wsA1Id}/dashboards`, {
      name: 'Shared Org Board',
      visibility: 'WORKSPACE',
    });
    expect(orgSharedDenied.status).toBe(403);

    const promoteDenied = await fx.call(empToken, 'patch', `/dashboards/${orgPrivate.id}`, {
      visibility: 'WORKSPACE',
    });
    expect(promoteDenied.status).toBe(403);
  });

  it('supports Team Access custom-role & non-impersonating permission preview with multi-layer explanations and cross-tenant isolation', async () => {
    const adminToken = fx.actors.orgAOwner.token;
    const empToken = fx.actors.level4Employee.token;

    expect((await fx.call(empToken, 'get', `/workspaces/${fx.wsA1Id}/team-access/roles`)).status).toBe(403);
    expect((await fx.call(empToken, 'get', `/workspaces/${fx.wsA1Id}/team-access/preview?subjectType=TIER&tier=team`)).status).toBe(403);

    // Turn off automations for team tier & enable workspace project discovery
    await fx.ok(adminToken, 'put', `/workspaces/${fx.wsA1Id}/team-access`, {
      sections: [{ key: 'automations', team: false }],
      projects: { team: 'WORKSPACE' },
    });

    const targets = await fx.ok(adminToken, 'get', `/workspaces/${fx.wsA1Id}/team-access/roles`);
    expect(Array.isArray(targets.customRoles)).toBe(true);
    expect(Array.isArray(targets.leadRoles)).toBe(true);

    const customRole = await fx.ok(adminToken, 'post', `/workspaces/${fx.wsA1Id}/roles`, {
      name: 'QA Analyst Custom',
      description: 'Custom QA permissions',
      permissionConfigs: [
        { key: 'workspace.read', granted: true, scope: 'ALL' },
        { key: 'project.read', granted: true, scope: 'ALL' },
        { key: 'task.read', granted: true, scope: 'TEAM' },
      ],
    });

    const rolePreview = await fx.ok(
      adminToken,
      'get',
      `/workspaces/${fx.wsA1Id}/team-access/preview?subjectType=ROLE&roleId=${customRole.id}`,
    );
    expect(rolePreview.readOnlyPreview).toBe(true);
    expect(rolePreview.impersonating).toBe(false);
    expect(rolePreview.subjectType).toBe('CUSTOM_ROLE');
    const reportsRow = rolePreview.sections.find((s: any) => s.key === 'reports');
    expect(reportsRow.allowed).toBe(false);
    expect(['ROLE', 'MODULE', 'PLAN']).toContain(reportsRow.category);

    const tierPreview = await fx.ok(
      adminToken,
      'get',
      `/workspaces/${fx.wsA1Id}/team-access/preview?subjectType=TIER&tier=team`,
    );
    expect(tierPreview.impersonating).toBe(false);
    const autoRow = tierPreview.sections.find((s: any) => s.key === 'automations');
    expect(autoRow.allowed).toBe(false);
    expect(autoRow.category).toBe('ADMIN_CONFIG');

    // Foreign workspace role cannot be previewed
    const foreignRole = await fx.ok(fx.actors.orgBOwner.token, 'post', `/workspaces/${fx.wsB1Id}/roles`, {
      name: 'Foreign Org B Role',
      description: 'Foreign role',
      permissionConfigs: [{ key: 'workspace.read', granted: true, scope: 'ALL' }],
    });
    const probeForeign = await fx.call(
      adminToken,
      'get',
      `/workspaces/${fx.wsA1Id}/team-access/preview?subjectType=ROLE&roleId=${foreignRole.id}`,
    );
    expect(probeForeign.status).toBe(404);
  });

  it('keeps public projects read-only for non-members while enabling membership request workflows', async () => {
    const adminToken = fx.actors.orgAOwner.token;
    const empToken = fx.actors.level4Employee.token;

    const pubProj = await fx.ok(adminToken, 'post', `/workspaces/${fx.wsA1Id}/projects`, {
      name: 'Company Handbook Public',
      visibility: 'PUBLIC',
    });

    const viewed = await fx.ok(empToken, 'get', `/projects/${pubProj.id}`);
    expect(viewed.currentUserRole).toBe('VIEWER');
    expect(viewed.currentUserPermissions?.edit_project).toBe(false);
    expect(viewed.currentUserPermissions?.create_edit_tasks).toBe(false);
    expect(viewed.isExplicitMember).toBe(false);

    const editAttempt = await fx.call(empToken, 'patch', `/projects/${pubProj.id}`, { name: 'Hijacked Name' });
    expect(editAttempt.status).toBe(403);

    const reqRes = await fx.ok(empToken, 'post', `/projects/${pubProj.id}/membership-request`, {
      note: 'Would like to contribute tasks',
      requestedRole: 'MEMBER',
    });
    expect(reqRes.status).toBe('PENDING');

    // Request does not auto-grant editing permissions
    expect((await fx.call(empToken, 'patch', `/projects/${pubProj.id}`, { name: 'Still Hijacked' })).status).toBe(403);
  });
});
