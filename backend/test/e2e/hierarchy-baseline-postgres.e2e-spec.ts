import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';

describe('Prompt 0 Baseline & Hierarchy/RBAC Fixtures (PostgreSQL)', () => {
  let fx: HierarchyRbacFixture;

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
  }, 120_000);

  afterAll(async () => {
    await fx?.teardown();
  });

  afterEach(() => {
    if (!fx) return;
    const errs = [...new Set([...fx.serverErrors.splice(0), ...fx.badQueries.splice(0)])];
    expect(errs).toEqual([]);
  });

  it('connects to PostgreSQL *_test DB and builds multi-org, multi-workspace, 4-level chain, 2 teams, private/restricted projects, guest & external client', async () => {
    const dbCheck = await fx.prisma.$queryRawUnsafe<Array<{ db: string }>>(
      'SELECT current_database() AS db',
    );
    expect(dbCheck[0]?.db).toMatch(/_test$/);

    const [orgs, workspaces, depts, teams, projects] = await Promise.all([
      fx.prisma.organization.count({ where: { id: { in: [fx.orgAId, fx.orgBId] } } }),
      fx.prisma.workspace.count({ where: { id: { in: [fx.wsA1Id, fx.wsA2Id, fx.wsB1Id] } } }),
      fx.prisma.department.count({ where: { workspaceId: fx.wsA1Id, deletedAt: null } }),
      fx.prisma.team.count({ where: { organizationId: fx.orgAId } }),
      fx.prisma.project.count({ where: { workspaceId: fx.wsA1Id, deletedAt: null } }),
    ]);

    expect(orgs).toBe(2);
    expect(workspaces).toBe(3);
    expect(depts).toBe(2);
    expect(teams).toBe(2);
    expect(projects).toBe(3);

    // 4-level reporting chain L1 <- L2 <- L3 <- L4
    const chain = await fx.prisma.employee.findMany({
      where: {
        workspaceId: fx.wsA1Id,
        userId: {
          in: [
            fx.actors.level1Vp.id,
            fx.actors.level2Manager.id,
            fx.actors.level3Lead.id,
            fx.actors.level4Employee.id,
          ],
        },
      },
      select: { userId: true, reportingManagerId: true },
    });
    const mgrOf = new Map(chain.map((e) => [e.userId, e.reportingManagerId]));
    expect(mgrOf.get(fx.actors.level1Vp.id)).toBeNull();
    expect(mgrOf.get(fx.actors.level2Manager.id)).toBe(fx.actors.level1Vp.id);
    expect(mgrOf.get(fx.actors.level3Lead.id)).toBe(fx.actors.level2Manager.id);
    expect(mgrOf.get(fx.actors.level4Employee.id)).toBe(fx.actors.level3Lead.id);
  });

  it('enforces multi-workspace role separation, custom role explicit DENY, empty-allowlist guest isolation, and external client isolation', async () => {
    // 1. Cross-org tenant isolation: Org B owner cannot read Org A workspace A1
    const crossOrgRes = await fx.call(fx.actors.orgBOwner.token, 'get', `/workspaces/${fx.wsA1Id}/projects`);
    expect(crossOrgRes.status).toBe(403);

    // 2. Multi-workspace user holds MANAGER in wsA1 and VIEWER in wsA2
    const ctxRes = await fx.ok(fx.actors.multiWsUser.token, 'get', '/me/context');
    const ws1Entry = ctxRes.workspaces.find((w: any) => w.id === fx.wsA1Id);
    const ws2Entry = ctxRes.workspaces.find((w: any) => w.id === fx.wsA2Id);
    expect(ws1Entry?.role?.key).toBe('MANAGER');
    expect(ws2Entry?.role?.key).toBe('VIEWER');

    // 3. Custom role explicit DENY beats ALLOW on task.read
    const denyQuery = await fx.call(fx.actors.customDenyUser.token, 'post', '/tasks/query', {
      workspaceId: fx.wsA1Id,
      scope: 'MINE',
      limit: 10,
    });
    expect(denyQuery.status).toBe(403);

    // 4. Restricted Guest with empty scopedProjectIds sees zero workspace projects
    const guestProjects = await fx.ok(fx.actors.guestEmpty.token, 'get', `/workspaces/${fx.wsA1Id}/projects`);
    expect(guestProjects).toEqual([]);

    // 5. External Client is blocked from internal workspace projects & task endpoints
    const clientWsProjects = await fx.call(
      fx.actors.externalClient.token,
      'get',
      `/workspaces/${fx.wsA1Id}/projects`,
    );
    expect(clientWsProjects.status).toBe(403);
    const portalProjects = await fx.ok(fx.actors.externalClient.token, 'get', '/client-portal/projects');
    expect(portalProjects.map((p: any) => p.projectId || p.project?.id || p.id)).toEqual([fx.projPublicId]);
  });

  it('Prompt 1 (HIER-001, 002, 014, 016): enforces canonical task/project read scope across detail, sub-resources, archive/trash, checklists, activity feed/detail/export, and analytics', async () => {
    const request = (await import('supertest')).default || (await import('supertest'));
    const { ProjectAccessService } = await import('../../src/modules/projects/services/project-access.service');
    const projectAccess = fx.app.get(ProjectAccessService);

    // 1. Private project creator sees projPrivateId in both list and detail, while WS Admin is excluded
    const creatorProjects = await fx.ok(
      fx.actors.privateCreator.token,
      'get',
      `/workspaces/${fx.wsA1Id}/projects`,
    );
    expect(creatorProjects.map((p: any) => p.id)).toContain(fx.projPrivateId);
    const adminProjects = await fx.ok(fx.actors.wsAdmin.token, 'get', `/workspaces/${fx.wsA1Id}/projects`);
    expect(adminProjects.map((p: any) => p.id)).not.toContain(fx.projPrivateId);

    // 2. Guest with empty scopedProjectIds receives view=false in evaluateBatchPermissions
    const guestBatch = await projectAccess.evaluateBatchPermissions(
      fx.actors.guestEmpty.id,
      fx.wsA1Id,
      [{ id: fx.projPublicId, ownerId: fx.actors.orgAOwner.id, createdBy: fx.actors.orgAOwner.id, visibility: 'PUBLIC' }],
    );
    expect(guestBatch.get(fx.projPublicId)?.permissions.view).toBe(false);

    // 3. Create confidential task in PRIVATE project + public task assigned only to level2Manager
    const privCreated = await fx.ok(fx.actors.level2Manager.token, 'post', `/workspaces/${fx.wsA1Id}/tasks/unified`, {
      title: 'Private Acquisition Budget',
      projectId: fx.projPrivateId,
      departmentId: fx.deptSalesId,
      priority: 'URGENT',
      dueDate: new Date(Date.now() - 3600_000).toISOString(), // overdue high prio for operational insights
      requiresCompletionProof: true,
      completionProofType: 'COMMENT',
      completionProofTypes: ['COMMENT'],
      checklists: [{ title: 'Priv Checklist', items: [{ title: 'Priv Proof Gate', isRequired: true, approvalRequired: true }] }],
    });
    const privTask = privCreated.task || privCreated.tasks?.[0] || privCreated;

    await fx.ok(fx.actors.level2Manager.token, 'post', `/tasks/${privTask.id}/comments`, {
      content: 'Confidential board terms',
    });
    await fx.ok(fx.actors.level2Manager.token, 'post', `/tasks/${privTask.id}/completion-proof`, {
      proofType: 'COMMENT',
      notes: 'Board signed off',
    });

    const pubOtherCreated = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/tasks/unified`, {
      title: 'Leadership Ops Review',
      projectId: fx.projPublicId,
      departmentId: fx.deptOpsId,
      assigneeIds: [fx.actors.level2Manager.id],
    });
    const pubOtherTask = pubOtherCreated.task || pubOtherCreated.tasks?.[0] || pubOtherCreated;

    // 4. L4 employee (ASSIGNED scope, Ops dept outsider) is blocked on BOTH private task and unrelated Ops public task across all sub-resources
    for (const targetId of [privTask.id, pubOtherTask.id]) {
      for (const suffix of ['', '/activity', '/comments', '/attachments', '/completion-proofs', '/location/verifications']) {
        const res = await fx.call(fx.actors.level4Employee.token, 'get', `/tasks/${targetId}${suffix}`);
        expect(res.status).toBe(403);
      }
    }

    // Checklists review queue hides private task item from WS Admin & L4 Employee, shows for L2 Manager
    const adminQueue = await fx.ok(fx.actors.wsAdmin.token, 'get', `/workspaces/${fx.wsA1Id}/checklists/review-queue`);
    expect(JSON.stringify(adminQueue)).not.toContain('Priv Proof Gate');
    const mgrQueue = await fx.ok(fx.actors.level2Manager.token, 'get', `/workspaces/${fx.wsA1Id}/checklists/review-queue`);
    expect(JSON.stringify(mgrQueue)).toContain('Priv Proof Gate');

    // 5. Activity feed, counts, export, and direct activity detail exclude private task for WS Admin while Owner sees it
    const adminFeed = await fx.ok(fx.actors.wsAdmin.token, 'get', `/workspaces/${fx.wsA1Id}/activity`);
    expect(JSON.stringify(adminFeed)).not.toContain('Private Acquisition Budget');
    const ownerFeed = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/activity`);
    const privActivity = ownerFeed.items.find((i: any) => i.taskId === privTask.id);
    expect(privActivity).toBeDefined();

    const adminCounts = await fx.ok(fx.actors.wsAdmin.token, 'get', `/workspaces/${fx.wsA1Id}/activity/counts`);
    expect(adminCounts.ALL).toBe(adminFeed.total);
    const adminExport = await fx.call(fx.actors.wsAdmin.token, 'get', `/workspaces/${fx.wsA1Id}/activity/export?format=json`);
    expect(adminExport.status).toBe(200);
    expect(adminExport.text).not.toContain('Private Acquisition Budget');

    const adminDetail = await fx.call(
      fx.actors.wsAdmin.token,
      'get',
      `/workspaces/${fx.wsA1Id}/activity/${privActivity.id}`,
    );
    expect([403, 404]).toContain(adminDetail.status);
    const ownerDetail = await fx.ok(
      fx.actors.orgAOwner.token,
      'get',
      `/workspaces/${fx.wsA1Id}/activity/${privActivity.id}`,
    );
    expect(ownerDetail.activity.id).toBe(privActivity.id);

    // 6. Analytics (insights, department analytics, org overview) exclude hidden PRIVATE task for WS Admin
    const adminInsights = await fx.ok(fx.actors.wsAdmin.token, 'get', `/workspaces/${fx.wsA1Id}/analytics/insights`);
    expect(JSON.stringify(adminInsights)).not.toContain('Private Acquisition Budget');
    const mgrInsights = await fx.ok(fx.actors.level2Manager.token, 'get', `/workspaces/${fx.wsA1Id}/analytics/insights`);
    expect(JSON.stringify(mgrInsights)).toContain('Private Acquisition Budget');

    const adminDeptAnalytics = await fx.ok(fx.actors.wsAdmin.token, 'get', `/departments/${fx.deptSalesId}/analytics`);
    expect(adminDeptAnalytics.totalTasks).toBe(0);
    const mgrDeptAnalytics = await fx.ok(fx.actors.level2Manager.token, 'get', `/departments/${fx.deptSalesId}/analytics`);
    expect(mgrDeptAnalytics.totalTasks).toBeGreaterThanOrEqual(1);

    // Org Overview requires org-level ANALYTICS_READ (multiWsUser without OrgMembership gets 403),
    // and scopes each workspace independently (orgAOwner gets both workspaces; wsA2 explicit DENY contributes 1).
    const multiOrgDenied = await fx.call(fx.actors.multiWsUser.token, 'get', `/organizations/${fx.orgAId}/analytics`);
    expect(multiOrgDenied.status).toBe(403);

    const ownerOrgAnalytics = await fx.ok(fx.actors.orgAOwner.token, 'get', `/organizations/${fx.orgAId}/analytics`);
    expect(ownerOrgAnalytics.totalWorkspaces).toBeGreaterThanOrEqual(2);

    const { AuthorizationService } = await import('../../src/modules/rbac/services/authorization.service');
    const authzSvc = fx.app.get(AuthorizationService);
    const orgOwnerRole = await fx.prisma.role.findFirstOrThrow({ where: { key: 'OWNER', scope: 'ORGANIZATION' } });
    const analyticsPerm = await fx.prisma.permission.findUniqueOrThrow({ where: { key: 'analytics.read' } });
    const wsA2Membership = await fx.prisma.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: fx.wsA2Id, userId: fx.actors.multiWsUser.id } },
    });
    const tempOrgMem = await fx.prisma.organizationMembership.create({
      data: { organizationId: fx.orgAId, userId: fx.actors.multiWsUser.id, roleId: orgOwnerRole.id, status: 'ACTIVE' },
    });
    const tempDeny = await fx.prisma.memberPermissionOverride.create({
      data: {
        workspaceId: fx.wsA2Id,
        membershipId: wsA2Membership.id,
        permissionId: analyticsPerm.id,
        effect: 'DENY',
        scope: 'NO_ACCESS',
        grantedBy: fx.actors.orgAOwner.id,
        reason: 'Verify per-workspace analytics isolation',
      },
    });
    authzSvc.invalidatePermissionCache(fx.wsA1Id);
    authzSvc.invalidatePermissionCache(fx.wsA2Id);
    try {
      const multiOrgAnalytics = await fx.ok(fx.actors.multiWsUser.token, 'get', `/organizations/${fx.orgAId}/analytics`);
      expect(multiOrgAnalytics.totalWorkspaces).toBe(ownerOrgAnalytics.totalWorkspaces - 1);
    } finally {
      await fx.prisma.memberPermissionOverride.delete({ where: { id: tempDeny.id } });
      await fx.prisma.organizationMembership.delete({ where: { id: tempOrgMem.id } });
      authzSvc.invalidatePermissionCache(fx.wsA1Id);
      authzSvc.invalidatePermissionCache(fx.wsA2Id);
    }

    // Keep reference to request unused lint quiet
    expect(typeof request).toBe('function');
  }, 30_000);

  it('Prompt 1 (HIER-003, 004, 021): secures module-impact, files/assets by owning resource, HR documents, attendance approval, hierarchy profile, people directory & dashboard options', async () => {
    const request = (await import('supertest')).default || (await import('supertest'));

    // 1. Module-impact rejects unauthorized actors and allows settings-read holder
    const deniedImpact = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/settings/module-impact`,
      { enabledModules: ['tasks'] },
    );
    expect(deniedImpact.status).toBe(403);
    const crossOrgImpact = await fx.call(
      fx.actors.orgBOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/settings/module-impact`,
      { enabledModules: ['tasks'] },
    );
    expect(crossOrgImpact.status).toBe(403);
    const allowedImpact = await fx.call(
      fx.actors.wsAdmin.token,
      'post',
      `/workspaces/${fx.wsA1Id}/settings/module-impact`,
      { enabledModules: ['tasks'] },
    );
    expect(allowedImpact.status).toBe(200);

    // 2. HR documents + Hierarchy profile + Attendance approval enforce scope & preserve self-service
    const docUploadRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/employees/${fx.actors.level4Employee.employeeId}/documents`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .attach('file', Buffer.from('L4 Confidential Contract'), 'l4-contract.pdf');
    expect(docUploadRes.status).toBe(201);
    const l4DocId = docUploadRes.body.data.id;

    const adminDocUploadRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/employees/${fx.actors.wsAdmin.employeeId}/documents`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .attach('file', Buffer.from('Admin HR Contract'), 'admin-contract.pdf');
    expect(adminDocUploadRes.status).toBe(201);
    const adminDocId = adminDocUploadRes.body.data.id;

    // Direct manager (L3 Lead) can read L4 docs & download both via HR endpoint and /files/assets
    const mgrDocs = await fx.ok(
      fx.actors.level3Lead.token,
      'get',
      `/workspaces/${fx.wsA1Id}/employees/${fx.actors.level4Employee.employeeId}/documents`,
    );
    expect(mgrDocs.map((d: any) => d.id)).toContain(l4DocId);
    expect(
      (await fx.call(fx.actors.level3Lead.token, 'get', `/files/assets/${l4DocId}/download?workspaceId=${fx.wsA1Id}`)).status,
    ).toBe(200);

    // Self-service: L4 employee can read & download OWN document even without broader EMPLOYEES_VIEW scope
    expect(
      (await fx.call(fx.actors.level4Employee.token, 'get', `/workspaces/${fx.wsA1Id}/employees/${fx.actors.level4Employee.employeeId}/documents`)).status,
    ).toBe(200);
    expect(
      (await fx.call(fx.actors.level4Employee.token, 'get', `/files/assets/${l4DocId}/download?workspaceId=${fx.wsA1Id}`)).status,
    ).toBe(200);

    // L3 Lead CANNOT open WS Admin's HR doc or hierarchy profile (outside L3's reporting/dept scope)
    expect(
      (await fx.call(fx.actors.level3Lead.token, 'get', `/workspaces/${fx.wsA1Id}/employees/${fx.actors.wsAdmin.employeeId}/documents`)).status,
    ).toBe(403);
    expect(
      (await fx.call(fx.actors.level3Lead.token, 'get', `/files/assets/${adminDocId}/download?workspaceId=${fx.wsA1Id}`)).status,
    ).toBe(403);
    expect(
      (await fx.call(fx.actors.level3Lead.token, 'get', `/workspaces/${fx.wsA1Id}/members/${fx.actors.wsAdmin.id}/reporting`)).status,
    ).toBe(403);
    expect(
      (await fx.call(fx.actors.level3Lead.token, 'get', `/workspaces/${fx.wsA1Id}/members/${fx.actors.level4Employee.id}/reporting`)).status,
    ).toBe(200);

    // Attendance approval outside L3 Lead's reporting/dept scope (WS Admin is in Ops dept, not reporting to L3) fails 403
    const adminAtt = await fx.prisma.attendanceRecord.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: fx.actors.wsAdmin.employeeId!,
        userId: fx.actors.wsAdmin.id,
        date: new Date(Date.UTC(2026, 11, 4)),
        status: 'PRESENT',
      },
    });
    expect(
      (await fx.call(fx.actors.level3Lead.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/${adminAtt.id}/approve`)).status,
    ).toBe(403);

    // 3. FilesController private task attachment & general draft upload authorization
    const privTasks = await fx.ok(fx.actors.level2Manager.token, 'post', '/tasks/query', {
      workspaceId: fx.wsA1Id,
      projectId: fx.projPrivateId,
      limit: 5,
    });
    const privTaskId = (Array.isArray(privTasks) ? privTasks : privTasks.data || privTasks.tasks || privTasks.items)[0].id;
    const privAttRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/tasks/${privTaskId}/attachments/upload`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .attach('file', Buffer.from('Private Merger Terms'), 'merger.pdf');
    expect(privAttRes.status).toBe(201);
    const privStorageAsset = await fx.prisma.storedFileAsset.findFirstOrThrow({
      where: { workspaceId: fx.wsA1Id, entityType: 'TASK_ATTACHMENT', originalFileName: 'merger.pdf' },
    });
    expect(
      (await fx.call(fx.actors.level2Manager.token, 'get', `/files/assets/${privStorageAsset.id}/download?workspaceId=${fx.wsA1Id}`)).status,
    ).toBe(200);
    expect(
      (await fx.call(fx.actors.wsAdmin.token, 'get', `/files/assets/${privStorageAsset.id}/download?workspaceId=${fx.wsA1Id}`)).status,
    ).toBe(403);
    expect(
      (await fx.call(fx.actors.wsAdmin.token, 'get', `/files/assets/${privStorageAsset.id}/presigned-url?workspaceId=${fx.wsA1Id}`)).status,
    ).toBe(403);

    // 4. Dashboard filter-options empty managed scope yields empty employees array & PeopleDirectory intersects dual perms (HIER-021)
    const emptyMgrFilters = await fx.ok(
      fx.actors.privateCreator.token,
      'get',
      `/workspaces/${fx.wsA1Id}/dashboards/filters/options?perspective=MANAGER_OVERVIEW`,
    );
    expect(emptyMgrFilters.options.employees).toEqual([]);

    const pmPhone = '+12025559876';
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/people/accounts`, {
      accountType: 'PROJECT_MANAGER',
      fullName: 'Scoped Project Manager',
      phoneNumber: pmPhone,
      activationMethod: 'DIRECT',
    });
    fx.limiter.memoryStore.clear();
    const requestMod = (await import('supertest')).default || (await import('supertest'));
    const pmChal = await requestMod(fx.app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber: pmPhone });
    fx.limiter.memoryStore.clear();
    const pmSess = await requestMod(fx.app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ challengeId: pmChal.body.data.challengeId, otp: '246810' });
    const pmToken = pmSess.body.data.tokens.accessToken;
    const pmId = pmSess.body.data.user.id;
    const pmPeople = await fx.ok(pmToken, 'get', `/workspaces/${fx.wsA1Id}/people`);
    // PROJECT_MANAGER holds workspace.members.read=TEAM but employees.view=OWN -> intersection restricts MEMBER directory to self only.
    const pmMembers = pmPeople.items.filter((i: any) => i.kind === 'MEMBER');
    expect(pmMembers.map((i: any) => i.userId)).toEqual([pmId]);
  }, 30_000);
});
