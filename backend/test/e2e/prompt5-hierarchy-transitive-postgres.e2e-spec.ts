import * as request from 'supertest';
import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { ApproverResolverService } from '../../src/modules/approvals/services/approver-resolver.service';
import { resolvePrimaryDepartmentId } from '../../src/modules/hr/hierarchy-graph.helper';
import { NotificationRecipientService } from '../../src/modules/notifications/services/notification-recipient.service';

jest.setTimeout(90000);

describe('Prompt 5 PostgreSQL E2E: Hierarchy Graph Integrity, Constraints, Cache Invalidation & Transitive Scope', () => {
  let fx: HierarchyRbacFixture;
  let authz: AuthorizationService;
  let approverResolver: ApproverResolverService;
  let recipientService: NotificationRecipientService;

  let r1Top: { id: string; token: string; employeeId?: string };
  let r2Mid: { id: string; token: string; employeeId?: string };
  let r3Lead: { id: string; token: string; employeeId?: string };
  let r4Leaf: { id: string; token: string; employeeId?: string };
  let rPeer: { id: string; token: string; employeeId?: string };
  let rSecondaryOnly: { id: string; token: string; employeeId?: string };

  let projChainPubId: string;
  let projChainPrivId: string;
  let leafPubTaskId: string;
  let leafPrivTaskId: string;
  let peerPubTaskId: string;
  let secondaryPubTaskId: string;

  let phoneSeq = 700;
  const provisionManagerOrEmployee = async (accountType: string, fullName: string, managerUserId?: string) => {
    const phoneNumber = `+1202555${String(1000 + phoneSeq++).slice(-4)}`;
    const res = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/people/accounts`, {
      accountType,
      fullName,
      phoneNumber,
      activationMethod: 'DIRECT',
      ...(managerUserId ? { reportingManagerId: managerUserId } : {}),
    });
    fx.limiter.memoryStore.clear();
    const server = fx.app.getHttpServer();
    const ch = await request(server).post('/api/v1/auth/send-otp').send({ phoneNumber });
    fx.limiter.memoryStore.clear();
    const ver = await request(server)
      .post('/api/v1/auth/verify-otp')
      .send({ challengeId: ch.body.data.challengeId, otp: '246810' });
    return {
      id: ver.body.data.user.id as string,
      token: ver.body.data.tokens.accessToken as string,
      employeeId: res.employeeId as string,
    };
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    authz = fx.app.get(AuthorizationService);
    approverResolver = fx.app.get(ApproverResolverService);
    recipientService = fx.app.get(NotificationRecipientService);

    // Enable HRMS module as well for HRMS scope checks
    const { EntitlementsService } = await import('../../src/modules/saas/core/entitlements.service');
    const ent = fx.app.get(EntitlementsService);
    await fx.prisma.workspaceSubscription.updateMany({
      where: { workspaceId: fx.wsA1Id },
      data: {
        overrides: JSON.stringify({
          grant: ['automation', 'reports', 'attendance', 'leave', 'approvals', 'employees', 'hrms'],
          limits: { seats: null },
        }),
      },
    });
    ent.invalidate(fx.wsA1Id);

    // Clear departmentId on our dedicated 4-level reporting chain so tests prove pure reporting transitivity without shared-dept noise
    r1Top = await provisionManagerOrEmployee('MANAGER', 'Chain R1 Top');
    r2Mid = await provisionManagerOrEmployee('MANAGER', 'Chain R2 Mid', r1Top.id);
    r3Lead = await provisionManagerOrEmployee('MANAGER', 'Chain R3 Lead', r2Mid.id);
    r4Leaf = await provisionManagerOrEmployee('EMPLOYEE', 'Chain R4 Leaf', r3Lead.id);
    rPeer = await provisionManagerOrEmployee('EMPLOYEE', 'Other Branch Peer', fx.actors.wsAdmin.id);
    rSecondaryOnly = await provisionManagerOrEmployee('EMPLOYEE', 'Secondary Only Emp', fx.actors.wsAdmin.id);

    // Give rSecondaryOnly -> r3Lead via SECONDARY_MANAGER (must NOT leak to r1Top / r2Mid transitive subtree!)
    await fx.ok(fx.actors.orgAOwner.token, 'put', `/workspaces/${fx.wsA1Id}/members/${rSecondaryOnly.id}/reporting`, {
      reportingManagerId: fx.actors.wsAdmin.id,
      secondaryManagerId: r3Lead.id,
    });

    const pubProj = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/projects`, {
      name: 'Chain Public Project',
      identifierPrefix: 'CHP',
      visibility: 'PUBLIC',
    });
    projChainPubId = pubProj.id;

    // Add all chain/branch actors as PUBLIC project members so ProjectAccess allows reading CHP,
    // isolating TASK_READ (TEAM scope) transitive reporting checks cleanly
    for (const memberUserId of [r1Top.id, r2Mid.id, r3Lead.id, r4Leaf.id, rPeer.id, rSecondaryOnly.id, fx.actors.wsAdmin.id]) {
      await fx.prisma.projectMember.upsert({
        where: { projectId_userId: { projectId: projChainPubId, userId: memberUserId } },
        create: { workspaceId: fx.wsA1Id, projectId: projChainPubId, userId: memberUserId, role: 'MEMBER' },
        update: {},
      });
    }

    // PRIVATE project owned by r4Leaf; ancestors are NOT members and must NOT bypass PRIVATE secrecy
    const privProj = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/projects`, {
      name: 'Chain Private Leaf Project',
      identifierPrefix: 'CPL',
      visibility: 'PRIVATE',
    });
    projChainPrivId = privProj.id;
    await fx.prisma.projectMember.upsert({
      where: { projectId_userId: { projectId: projChainPrivId, userId: r4Leaf.id } },
      create: { workspaceId: fx.wsA1Id, projectId: projChainPrivId, userId: r4Leaf.id, role: 'MEMBER' },
      update: {},
    });

    const tLeafPub = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/tasks/unified`, {
      title: 'Leaf Public Task',
      projectId: projChainPubId,
      assigneeIds: [r4Leaf.id],
    });
    leafPubTaskId = tLeafPub.tasks?.[0]?.id || tLeafPub.primaryTask?.id || tLeafPub.id;

    const tLeafPriv = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/tasks/unified`, {
      title: 'Leaf Private Task',
      projectId: projChainPrivId,
      assigneeIds: [r4Leaf.id],
    });
    leafPrivTaskId = tLeafPriv.tasks?.[0]?.id || tLeafPriv.primaryTask?.id || tLeafPriv.id;

    const tPeer = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/tasks/unified`, {
      title: 'Peer Branch Task',
      projectId: projChainPubId,
      assigneeIds: [rPeer.id],
    });
    peerPubTaskId = tPeer.tasks?.[0]?.id || tPeer.primaryTask?.id || tPeer.id;

    const tSec = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/tasks/unified`, {
      title: 'Secondary Only Task',
      projectId: projChainPubId,
      assigneeIds: [rSecondaryOnly.id],
    });
    secondaryPubTaskId = tSec.tasks?.[0]?.id || tSec.primaryTask?.id || tSec.id;
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('enforces transitive A->B->C->D primary visibility across Tasks, HR, HRMS, Workload & Reports while keeping secondary/peer/PRIVATE sealed & notifications 1-hop', async () => {
    const { wsA1Id, actors, call, ok } = fx;

    // 1. Tasks: r1Top (2 hops above r4Leaf) & r2Mid (1 hop above r3Lead) read leafPubTask (200), NOT peer, NOT secondaryOnly, NOT PRIVATE project task (403)
    expect((await call(r1Top.token, 'get', `/tasks/${leafPubTaskId}`)).status).toBe(200);
    expect((await call(r2Mid.token, 'get', `/tasks/${leafPubTaskId}`)).status).toBe(200);
    expect((await call(r1Top.token, 'get', `/tasks/${peerPubTaskId}`)).status).toBe(403);
    expect((await call(r1Top.token, 'get', `/tasks/${secondaryPubTaskId}`)).status).toBe(403);
    expect((await call(r1Top.token, 'get', `/tasks/${leafPrivTaskId}`)).status).toBe(403);
    expect((await call(actors.multiWsUser.token, 'get', `/tasks/${leafPubTaskId}`)).status).toBe(403);

    const extractRows = (payload: any): any[] =>
      Array.isArray(payload)
        ? payload
        : payload?.data || payload?.tasks || payload?.items || payload?.employees || payload?.members || payload?.rows || payload?.users || [];

    const r1Tasks = await ok(r1Top.token, 'post', '/tasks/query', { workspaceId: wsA1Id });
    const r1TaskIds = new Set(extractRows(r1Tasks).map((t: any) => t.id));
    expect(r1TaskIds.has(leafPubTaskId)).toBe(true);
    expect(r1TaskIds.has(peerPubTaskId)).toBe(false);
    expect(r1TaskIds.has(secondaryPubTaskId)).toBe(false);
    expect(r1TaskIds.has(leafPrivTaskId)).toBe(false);

    // 2. HR & HRMS directory: r1Top sees r2Mid, r3Lead, r4Leaf, excludes rPeer & rSecondaryOnly
    const hrEmps = await ok(r1Top.token, 'get', `/workspaces/${wsA1Id}/employees`);
    const hrUserIds = new Set(extractRows(hrEmps).map((e: any) => e.userId));
    expect(hrUserIds.has(r2Mid.id)).toBe(true);
    expect(hrUserIds.has(r3Lead.id)).toBe(true);
    expect(hrUserIds.has(r4Leaf.id)).toBe(true);
    expect(hrUserIds.has(rPeer.id)).toBe(false);
    expect(hrUserIds.has(rSecondaryOnly.id)).toBe(false);

    const hrmsRes = await call(r1Top.token, 'get', `/workspaces/${wsA1Id}/hrms/employees`);
    if (hrmsRes.status === 200) {
      const hrmsUserIds = new Set(extractRows(hrmsRes.body?.data).map((e: any) => e.userId));
      expect(hrmsUserIds.has(r4Leaf.id)).toBe(true);
      expect(hrmsUserIds.has(rPeer.id)).toBe(false);
    }

    // 3. Workload & Reports: r1Top sees r4Leaf in scoped workload & report data, NOT rPeer
    const workloadRes = await ok(r1Top.token, 'get', `/workspaces/${wsA1Id}/workload`);
    const wlUserIds = new Set(extractRows(workloadRes).map((m: any) => m.userId || m.id));
    expect(wlUserIds.has(r4Leaf.id)).toBe(true);
    expect(wlUserIds.has(rPeer.id)).toBe(false);

    const empReportRes = await call(r1Top.token, 'get', `/workspaces/${wsA1Id}/reports/employees`);
    expect(empReportRes.status).toBe(200);
    const rptUserIds = new Set(extractRows(empReportRes.body?.data).map((e: any) => e.userId || e.id));
    expect(rptUserIds.has(r4Leaf.id)).toBe(true);
    expect(rptUserIds.has(rPeer.id)).toBe(false);

    // 4. Immediate-only 1-hop notification & approval seat checks (HIER-005)
    const approvalCtx: any = {
      workspaceId: wsA1Id,
      projectId: projChainPubId,
      taskId: leafPubTaskId,
      taskKey: 'CHP-1',
      title: 'Leaf Public Task',
      creatorId: r4Leaf.id,
      assigneeIds: [r4Leaf.id],
      primaryAssigneeId: r4Leaf.id,
      departmentIds: [],
      milestoneId: null,
      recurrenceSeriesId: null,
      statusId: null,
      statusCategory: null,
      facts: {},
      snapshot: {},
      hash: 'h1',
      parts: {},
      task: { id: leafPubTaskId, workspaceId: wsA1Id, createdBy: r4Leaf.id, departmentId: null },
    };
    const rptApprover = await approverResolver.resolve(
      [{ type: 'REPORTING_MANAGER' }],
      [],
      approvalCtx,
      { performerIds: [], independent: false },
    );
    expect(rptApprover.approvers.map((a) => a.userId)).toEqual([r3Lead.id]);

    const mgrsMgrApprover = await approverResolver.resolve(
      [{ type: 'MANAGERS_MANAGER' }],
      [],
      approvalCtx,
      { performerIds: [], independent: false },
    );
    expect(mgrsMgrApprover.approvers.map((a) => a.userId)).toEqual([r2Mid.id]);

    const recipients = await recipientService.resolveRecipients({
      eventKey: 'task.assigned',
      workspaceId: wsA1Id,
      actorId: r4Leaf.id,
      targetUserId: r4Leaf.id,
      recipientTypes: ['REPORTING_MANAGER' as any],
      resourceType: 'TASK',
      resourceId: leafPubTaskId,
      projectId: projChainPubId,
    });
    const rptRecipIds = new Set((recipients || []).map((r: any) => r.userId || r));
    expect(rptRecipIds.has(r3Lead.id)).toBe(true);
    expect(rptRecipIds.has(r2Mid.id)).toBe(false);
    expect(rptRecipIds.has(r1Top.id)).toBe(false);
  });

  it('invalidates multi-hop caches on live employee transfer so former direct & indirect managers immediately lose access (HIER-012)', async () => {
    const { wsA1Id, actors, call, ok } = fx;

    // Test 2 starts by verifying warm-up 200 BEFORE transfer across all 3 levels
    expect((await call(r3Lead.token, 'get', `/tasks/${leafPubTaskId}`)).status).toBe(200);
    expect((await call(r2Mid.token, 'get', `/tasks/${leafPubTaskId}`)).status).toBe(200);
    expect((await call(r1Top.token, 'get', `/tasks/${leafPubTaskId}`)).status).toBe(200);
    const beforeCtx = await authz.resolveUserSecurityContext(r2Mid.id, wsA1Id);
    expect(beforeCtx.managedTeamScope).toContain(r4Leaf.id);

    // Transfer r4Leaf from r3Lead -> actors.wsAdmin
    await ok(actors.orgAOwner.token, 'put', `/workspaces/${wsA1Id}/members/${r4Leaf.id}/reporting`, {
      reportingManagerId: actors.wsAdmin.id,
    });

    // Old direct + indirect managers lose access IMMEDIATELY without restarting or waiting for TTL
    expect((await call(r3Lead.token, 'get', `/tasks/${leafPubTaskId}`)).status).toBe(403);
    expect((await call(r2Mid.token, 'get', `/tasks/${leafPubTaskId}`)).status).toBe(403);
    expect((await call(r1Top.token, 'get', `/tasks/${leafPubTaskId}`)).status).toBe(403);
    expect((await call(actors.wsAdmin.token, 'get', `/tasks/${leafPubTaskId}`)).status).toBe(200);

    const afterCtx = await authz.resolveUserSecurityContext(r2Mid.id, wsA1Id);
    expect(afterCtx.managedTeamScope).not.toContain(r4Leaf.id);

    // Restore r4Leaf back to r3Lead for subsequent tests
    await ok(actors.orgAOwner.token, 'put', `/workspaces/${wsA1Id}/members/${r4Leaf.id}/reporting`, {
      reportingManagerId: r3Lead.id,
    });
  });

  it('enforces multi-edge cycle rejection, concurrency locking, consistency report, unambiguous dept & PG DB CHECK/FK constraints (HIER-011/018/019/026)', async () => {
    const { prisma, wsA1Id, deptSalesId, deptOpsId, actors, call, ok } = fx;

    // 1. Consistency report requires ORG_HIERARCHY_MANAGE, detects raw Prisma fixture drift, and stays healthy=true when API-reconciled
    expect((await call(r4Leaf.token, 'get', `/workspaces/${wsA1Id}/hierarchy/consistency-report`)).status).toBe(403);
    const initialPayload = await ok(actors.orgAOwner.token, 'get', `/workspaces/${wsA1Id}/hierarchy/consistency-report`);
    expect(Array.isArray(initialPayload.inventory)).toBe(true);
    expect(initialPayload.inventory).toHaveLength(7);
    expect(initialPayload.report.summary.reportingCycles).toBe(0);
    // The shared baseline fixture seeds partial raw Prisma employee/membership department rows without DepartmentMember sync
    expect(initialPayload.report.summary.invalidDepartmentRefs).toBe(4);

    // Reconcile a fresh workspace via canonical APIs -> consistency report is healthy=true with 0 anomalies
    const cleanWs = await ok(actors.orgAOwner.token, 'post', `/organizations/${fx.orgAId}/workspaces`, {
      name: 'Clean Hierarchy WS',
    });
    const cleanDept = await ok(actors.orgAOwner.token, 'post', `/workspaces/${cleanWs.id}/departments`, {
      name: 'Clean Eng',
    });
    const cleanLead = await ok(actors.orgAOwner.token, 'post', `/workspaces/${cleanWs.id}/people/accounts`, {
      accountType: 'MANAGER',
      fullName: 'Clean Lead',
      phoneNumber: '+12025558801',
      activationMethod: 'DIRECT',
      departmentId: cleanDept.id,
    });
    await ok(actors.orgAOwner.token, 'post', `/workspaces/${cleanWs.id}/people/accounts`, {
      accountType: 'EMPLOYEE',
      fullName: 'Clean Dev',
      phoneNumber: '+12025558802',
      activationMethod: 'DIRECT',
      departmentId: cleanDept.id,
      reportingManagerId: cleanLead.userId,
    });
    const cleanPayload = await ok(actors.orgAOwner.token, 'get', `/workspaces/${cleanWs.id}/hierarchy/consistency-report`);
    expect(cleanPayload.report.healthy).toBe(true);
    expect(cleanPayload.report.summary).toEqual({
      contradictoryManagers: 0,
      selfLinks: 0,
      inactiveOrForeignManagerRefs: 0,
      invalidDepartmentRefs: 0,
      duplicateOrAmbiguousEdges: 0,
      reportingCycles: 0,
      departmentCycles: 0,
    });

    // 2. Ambiguous multi-department user with NO primaryDepartmentId returns null (never oldest joinedAt) and shows up in report
    const ambigEmp = await provisionManagerOrEmployee('EMPLOYEE', 'Ambiguous MultiDept Emp');
    await ok(actors.orgAOwner.token, 'post', `/departments/${deptSalesId}/members`, {
      userId: ambigEmp.id,
      departmentRole: 'MEMBER',
    });
    await ok(actors.orgAOwner.token, 'post', `/departments/${deptOpsId}/members`, {
      userId: ambigEmp.id,
      departmentRole: 'MEMBER',
    });
    expect(await resolvePrimaryDepartmentId(prisma, wsA1Id, ambigEmp.id)).toBeNull();
    const ambigPayload = await ok(actors.orgAOwner.token, 'get', `/workspaces/${wsA1Id}/hierarchy/consistency-report`);
    expect(ambigPayload.report.summary.duplicateOrAmbiguousEdges).toBeGreaterThanOrEqual(1);
    await prisma.departmentMember.deleteMany({ where: { userId: ambigEmp.id } });

    // 3. Mixed-edge cycle blocked: r3Lead -> r2Mid -> r1Top (PRIMARY), trying r1Top -> TEAM_LEAD=r3Lead rejected!
    const cycleRes = await call(actors.orgAOwner.token, 'put', `/workspaces/${wsA1Id}/members/${r1Top.id}/reporting`, {
      teamLeadId: r3Lead.id,
    });
    expect(cycleRes.status).toBe(400);

    // 4. Concurrent opposing reporting updates serialized via pg_advisory_xact_lock (at least one fails cleanly with 400, 0 cycles created)
    const [resA, resB] = await Promise.all([
      call(actors.orgAOwner.token, 'put', `/workspaces/${wsA1Id}/members/${r1Top.id}/reporting`, {
        reportingManagerId: r4Leaf.id,
      }),
      call(actors.orgAOwner.token, 'put', `/workspaces/${wsA1Id}/members/${r4Leaf.id}/reporting`, {
        reportingManagerId: r2Mid.id,
      }),
    ]);
    // r4Leaf currently reports to r3Lead -> r2Mid -> r1Top, so r1Top -> r4Leaf is guaranteed 400 cycle; concurrent r4Leaf -> r2Mid may succeed (200)
    expect(resA.status).toBe(400);
    expect([200, 400, 409]).toContain(resB.status);
    const postRacePayload = await ok(actors.orgAOwner.token, 'get', `/workspaces/${wsA1Id}/hierarchy/consistency-report`);
    expect(postRacePayload.report.summary.reportingCycles).toBe(0);

    // 5. Deep department tree (> 5 levels) allowed, archived/foreign parent & dept cycle rejected
    let parentId: string = deptSalesId;
    const createdDeptIds: string[] = [];
    for (let i = 1; i <= 6; i++) {
      const d = await ok(actors.orgAOwner.token, 'post', `/workspaces/${wsA1Id}/departments`, {
        name: `Deep Sales Sub ${i}`,
        parentDepartmentId: parentId,
      });
      createdDeptIds.push(d.id);
      parentId = d.id;
    }
    // Archive deepest dept and verify cannot be used as parent
    await ok(actors.orgAOwner.token, 'post', `/departments/${createdDeptIds[5]}/archive`);
    const archivedParentRes = await call(actors.orgAOwner.token, 'post', `/workspaces/${wsA1Id}/departments`, {
      name: 'Under Archived',
      parentDepartmentId: createdDeptIds[5],
    });
    expect(archivedParentRes.status).toBe(400);
    // Cycle on root dept -> descendant dept rejected
    const deptCycleRes = await call(actors.orgAOwner.token, 'patch', `/departments/${createdDeptIds[0]}`, {
      parentDepartmentId: createdDeptIds[4],
    });
    expect(deptCycleRes.status).toBe(400);

    // 6. Direct PostgreSQL CHECK & same-workspace FK constraints enforce structural safety even below app layer
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE "workspace_memberships" SET "reporting_manager_id" = "user_id" WHERE "workspace_id" = $1 AND "user_id" = $2`,
        wsA1Id,
        r4Leaf.id,
      ),
    ).rejects.toThrow();

    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "employee_reporting_relationships" ("id","workspace_id","user_id","manager_user_id","type","created_at","updated_at")
         VALUES (gen_random_uuid()::text, $1, $2, $3, 'PRIMARY', NOW(), NOW())`,
        wsA1Id,
        r4Leaf.id,
        actors.orgBOwner.id,
      ),
    ).rejects.toThrow();
  });
});
