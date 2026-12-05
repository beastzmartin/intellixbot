import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { HierarchyService } from '../../src/modules/approvals/hierarchy/hierarchy.service';
import { DepartmentsService } from '../../src/modules/departments/services/departments.service';

describe('Prompt 2 — Org/Workspace Lifecycle, Inheritance Matrix, Cache Invalidation & Reconciliation (PostgreSQL)', () => {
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

  it('enforces org-admin workspace creation ownership, private workspace filtering, and non-member org capability matrix (HIER-008, HIER-020, HIER-021)', async () => {
    // 1. Org Admin creates a workspace in Org A -> ownerId MUST default to orgAOwner, creator receives ADMIN membership (no OWNER_ONLY delete)
    const adminCreatedWs = await fx.ok(
      fx.actors.orgAAdminNoWs.token,
      'post',
      `/organizations/${fx.orgAId}/workspaces`,
      { name: 'Admin Created Org WS', visibility: 'ORGANIZATION' },
    );
    expect(adminCreatedWs.ownerId).toBe(fx.actors.orgAOwner.id);
    expect(adminCreatedWs.createdBy).toBe(fx.actors.orgAAdminNoWs.id);

    // Org Admin attempting to designate self as owner is rejected
    const hijackAttempt = await fx.call(
      fx.actors.orgAAdminNoWs.token,
      'post',
      `/organizations/${fx.orgAId}/workspaces`,
      { name: 'Hijack WS', ownerId: fx.actors.orgAAdminNoWs.id },
    );
    expect(hijackAttempt.status).toBe(403);

    // Org Admin creator holds ADMIN membership (can read/update), NOT supreme delete
    const adminDelete = await fx.call(
      fx.actors.orgAAdminNoWs.token,
      'post',
      `/workspaces/${adminCreatedWs.id}/permanent-delete`,
      { confirmationName: adminCreatedWs.name },
    );
    expect([403, 404]).toContain(adminDelete.status);

    // 2. Private Org A workspace owned by orgAOwner is hidden from orgAAdminNoWs in workspace discovery
    const privateOrgWs = await fx.ok(
      fx.actors.orgAOwner.token,
      'post',
      `/organizations/${fx.orgAId}/workspaces`,
      { name: 'Owner Secret Lab', visibility: 'PRIVATE' },
    );
    const adminDiscovered = await fx.ok(
      fx.actors.orgAAdminNoWs.token,
      'get',
      `/organizations/${fx.orgAId}/workspaces`,
    );
    expect(adminDiscovered.map((w: any) => w.id)).toContain(adminCreatedWs.id);
    expect(adminDiscovered.map((w: any) => w.id)).not.toContain(privateOrgWs.id);

    const ownerDiscovered = await fx.ok(
      fx.actors.orgAOwner.token,
      'get',
      `/organizations/${fx.orgAId}/workspaces`,
    );
    expect(ownerDiscovered.map((w: any) => w.id)).toContain(privateOrgWs.id);

    // 3. Non-member org admin (orgAAdminNoWs in wsA1) gets only documented org-management caps, NOT workspace tasks/people/dashboard
    const wsMetaForOrgAdmin = await fx.call(fx.actors.orgAAdminNoWs.token, 'get', `/workspaces/${fx.wsA1Id}`);
    expect(wsMetaForOrgAdmin.status).toBe(200);

    const tasksForNonMemberOrgAdmin = await fx.call(
      fx.actors.orgAAdminNoWs.token,
      'post',
      '/tasks/query',
      { workspaceId: fx.wsA1Id },
    );
    expect(tasksForNonMemberOrgAdmin.status).toBe(403);

    const peopleForNonMemberOrgAdmin = await fx.call(
      fx.actors.orgAAdminNoWs.token,
      'get',
      `/workspaces/${fx.wsA1Id}/people`,
    );
    expect(peopleForNonMemberOrgAdmin.status).toBe(403);

    const dashForNonMemberOrgAdmin = await fx.call(
      fx.actors.orgAAdminNoWs.token,
      'get',
      `/workspaces/${fx.wsA1Id}/dashboards/filters/options`,
    );
    expect(dashForNonMemberOrgAdmin.status).toBe(403);

    const delForNonMemberOrgAdmin = await fx.call(
      fx.actors.orgAAdminNoWs.token,
      'post',
      `/workspaces/${fx.wsA1Id}/permanent-delete`,
      { confirmationName: 'WS Alpha One' },
    );
    expect([403, 404]).toContain(delForNonMemberOrgAdmin.status);
  }, 30_000);

  it('immediately revokes access on org suspension, preserves independent workspace & separate workspace suspensions, repairs pending approval seats once, and cleans up on org removal + reconciliation (HIER-007)', async () => {
    // Prepare dedicated actor belonging to Org A (ADMIN), wsA1 (MANAGER), wsA2 (ACTIVE then workspace-suspended), AND wsB1 (Org B MANAGER)
    const requestMod = (await import('supertest')).default || (await import('supertest'));
    const phone = '+12025558844';
    const wsA1Acct = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/people/accounts`, {
      accountType: 'MANAGER',
      fullName: 'Lifecycle Actor',
      phoneNumber: phone,
      activationMethod: 'DIRECT',
    });
    fx.limiter.memoryStore.clear();
    const ch = await requestMod(fx.app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber: phone });
    fx.limiter.memoryStore.clear();
    const vr = await requestMod(fx.app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ challengeId: ch.body.data.challengeId, otp: '246810' });
    const actorId = vr.body.data.user.id as string;
    const actorToken = vr.body.data.tokens.accessToken as string;

    const orgAdminRole = await fx.prisma.role.findFirstOrThrow({ where: { key: 'ADMIN', scope: 'ORGANIZATION' } });
    const wsManagerRole = await fx.prisma.role.findFirstOrThrow({ where: { key: 'MANAGER', scope: 'WORKSPACE' } });

    const orgMem = await fx.prisma.organizationMembership.create({
      data: { organizationId: fx.orgAId, userId: actorId, roleId: orgAdminRole.id, status: 'ACTIVE' },
    });
    const wsA2Mem = await fx.prisma.workspaceMembership.create({
      data: {
        workspaceId: fx.wsA2Id,
        userId: actorId,
        roleId: wsManagerRole.id,
        memberType: 'MANAGER',
        status: 'ACTIVE',
        invitedBy: fx.actors.orgAOwner.id,
      },
    });
    await fx.prisma.workspaceMembership.create({
      data: {
        workspaceId: fx.wsB1Id,
        userId: actorId,
        roleId: wsManagerRole.id,
        memberType: 'MANAGER',
        status: 'ACTIVE',
        invitedBy: fx.actors.orgBOwner.id,
      },
    });

    // Attach subordinate + department HEAD + project membership + pending internal approval seat in wsA1
    await fx.prisma.workspaceMembership.update({
      where: { id: fx.actors.level4Employee.memberId! },
      data: { reportingManagerId: actorId },
    });
    await fx.prisma.employee.updateMany({
      where: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id },
      data: { reportingManagerId: actorId },
    });
    const extraDept = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/departments`, {
      name: 'Lifecycle Dept',
      managerId: actorId,
    });

    // Create a pending ApprovalRequest + ACTIVE stage + PENDING ApprovalStageApprover seat for actorId in wsA1 (plus an unrelated request in wsB1)
    const wfA1 = await fx.prisma.approvalWorkflow.create({
      data: {
        workspaceId: fx.wsA1Id,
        name: 'Lifecycle Test Workflow',
        stages: JSON.stringify([{ name: 'Manager', approvers: [{ type: 'USER', userId: actorId }] }]),
        publishedVersion: 1,
      },
    });
    const reqA1 = await fx.prisma.approvalRequest.create({
      data: {
        workspaceId: fx.wsA1Id,
        workflowId: wfA1.id,
        requestedById: fx.actors.level4Employee.id,
        title: 'Seat Repair Check',
        status: 'PENDING',
        engineVersion: 2,
      },
    });
    const stageA1 = await fx.prisma.approvalRequestStage.create({
      data: {
        workspaceId: fx.wsA1Id,
        requestId: reqA1.id,
        submissionVersion: 1,
        sequence: 1,
        nodeId: 'n1',
        nodeType: 'APPROVAL',
        name: 'Manager Stage',
        mode: 'SINGLE',
        status: 'ACTIVE',
        config: {},
      },
    });
    const seatA1 = await fx.prisma.approvalStageApprover.create({
      data: {
        workspaceId: fx.wsA1Id,
        stageId: stageA1.id,
        userId: actorId,
        source: 'DIRECT',
        status: 'PENDING',
      },
    });
    // Preserved historical decision
    const histDecision = await fx.prisma.approvalDecision.create({
      data: {
        requestId: reqA1.id,
        stageIndex: 0,
        approverId: actorId,
        decision: 'APPROVE',
        submissionVersion: 0,
      },
    });
    const beforeWsB1Tasks = await fx.ok(fx.actors.orgBOwner.token, 'post', '/tasks/query', { workspaceId: fx.wsB1Id });

    // Suspend wsA2 separately BEFORE org suspension so reactivation of Org A must NOT revive wsA2
    await fx.ok(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA2Id}/members/${wsA2Mem.id}/suspend`,
    );

    const authzSvc = fx.app.get(AuthorizationService);
    authzSvc.invalidatePermissionCache(fx.wsA1Id, actorId);
    authzSvc.invalidatePermissionCache(fx.wsA2Id, actorId);
    authzSvc.invalidatePermissionCache(fx.wsB1Id, actorId);

    // Warm wsA1 access
    expect((await fx.call(actorToken, 'post', '/tasks/query', { workspaceId: fx.wsA1Id })).status).toBe(200);
    expect((await fx.call(actorToken, 'post', '/tasks/query', { workspaceId: fx.wsB1Id })).status).toBe(200);

    // Suspend at Organization A level (twice -> idempotent)
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/organizations/${fx.orgAId}/members/${orgMem.id}/suspend`);
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/organizations/${fx.orgAId}/members/${orgMem.id}/suspend`);

    // Access to wsA1 is blocked immediately (even with Org ADMIN role), while wsB1 (Org B) continues working cleanly
    expect((await fx.call(actorToken, 'post', '/tasks/query', { workspaceId: fx.wsA1Id })).status).toBe(403);
    expect((await fx.call(actorToken, 'post', `/workspaces/${fx.wsA1Id}/tasks/unified`, { title: 'Blocked queued op' })).status).toBe(403);
    expect((await fx.call(actorToken, 'post', '/me/context/switch-workspace', { workspaceId: fx.wsA1Id })).status).toBe(403);
    const ctxAfterSuspend = await fx.ok(actorToken, 'get', '/me/context');
    const ctxWsIds = (ctxAfterSuspend.workspaces || []).map((w: any) => w.id);
    expect(ctxWsIds).not.toContain(fx.wsA1Id);
    expect(ctxWsIds).not.toContain(fx.wsA2Id);
    expect(ctxWsIds).toContain(fx.wsB1Id);
    expect((await fx.call(actorToken, 'post', '/tasks/query', { workspaceId: fx.wsB1Id })).status).toBe(200);

    // Approval seat was repaired once cleanly (INELIGIBLE) and historical decision preserved
    const repairedSeat = await fx.prisma.approvalStageApprover.findUniqueOrThrow({ where: { id: seatA1.id } });
    expect(repairedSeat.status).toBe('INELIGIBLE');
    const unavailableAudits = await fx.prisma.approvalAuditLog.count({
      where: { requestId: reqA1.id, action: 'APPROVER_UNAVAILABLE' },
    });
    expect(unavailableAudits).toBe(1);
    const keptDecision = await fx.prisma.approvalDecision.findUnique({ where: { id: histDecision.id } });
    expect(keptDecision).toBeTruthy();

    // Unrelated tenant Org B count unchanged
    const afterWsB1Tasks = await fx.ok(fx.actors.orgBOwner.token, 'post', '/tasks/query', { workspaceId: fx.wsB1Id });
    expect(afterWsB1Tasks.total).toBe(beforeWsB1Tasks.total);

    // Reactivate at Org A level: restores wsA1 (ORG_SUSPENDED), NEVER restores separately-suspended wsA2!
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/organizations/${fx.orgAId}/members/${orgMem.id}/reactivate`);
    expect((await fx.call(actorToken, 'post', '/tasks/query', { workspaceId: fx.wsA1Id })).status).toBe(200);
    expect((await fx.call(actorToken, 'post', '/tasks/query', { workspaceId: fx.wsA2Id })).status).toBe(403);

    // Permanent removal from Org A cleans up wsA1/wsA2 memberships, employee, reporting links, dept manager, approvals
    await fx.ok(fx.actors.orgAOwner.token, 'delete', `/organizations/${fx.orgAId}/members/${orgMem.id}`);
    expect((await fx.call(actorToken, 'post', '/tasks/query', { workspaceId: fx.wsA1Id })).status).toBe(403);
    expect((await fx.call(actorToken, 'post', '/tasks/query', { workspaceId: fx.wsB1Id })).status).toBe(200);

    const cleanedSubWs = await fx.prisma.workspaceMembership.findUniqueOrThrow({
      where: { id: fx.actors.level4Employee.memberId! },
    });
    expect(cleanedSubWs.reportingManagerId).toBeNull();
    const cleanedDept = await fx.prisma.department.findUniqueOrThrow({ where: { id: extraDept.id } });
    expect(cleanedDept.managerId).toBeNull();
    const terminatedEmp = await fx.prisma.employee.findUniqueOrThrow({ where: { id: wsA1Acct.employeeId } });
    expect(terminatedEmp.status).toBe('TERMINATED');

    // Reconciliation preview + explicit apply fixes simulated suspended-org / active-ws drift while keeping wsLegacy owner intact
    await fx.prisma.organizationMembership.updateMany({
      where: { organizationId: fx.orgAId, userId: actorId },
      data: { status: 'SUSPENDED' },
    }).catch(() => null);
    await fx.prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: fx.actors.privateCreator.id } },
      data: { status: 'ACTIVE' },
    });
    const privOrgMem = await fx.prisma.organizationMembership.create({
      data: {
        organizationId: fx.orgAId,
        userId: fx.actors.privateCreator.id,
        roleId: orgAdminRole.id,
        status: 'SUSPENDED',
      },
    });
    const preview = await fx.ok(
      fx.actors.orgAOwner.token,
      'get',
      `/organizations/${fx.orgAId}/lifecycle/reconcile-preview`,
    );
    expect(preview.summary.staleCount).toBe(1);
    const applied = await fx.ok(
      fx.actors.orgAOwner.token,
      'post',
      `/organizations/${fx.orgAId}/lifecycle/reconcile`,
    );
    expect(applied.reconciledCount).toBe(1);
    const recWsMem = await fx.prisma.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: fx.actors.privateCreator.id } },
    });
    expect(recWsMem.status).toBe('SUSPENDED');
    expect(recWsMem.suspensionReason).toBe('ORG_SUSPENDED');

    // Restore privateCreator cleanly for any subsequent state assumptions
    await fx.prisma.organizationMembership.delete({ where: { id: privOrgMem.id } });
    await fx.prisma.workspaceMembership.update({
      where: { id: recWsMem.id },
      data: { status: 'ACTIVE', suspendedAt: null, suspensionReason: null },
    });
    authzSvc.invalidatePermissionCache(fx.wsA1Id, fx.actors.privateCreator.id);
  }, 45_000);

  it('invalidates secCtxCache immediately after HierarchyService.savePerson & DepartmentsService.removeMember (HIER-012)', async () => {
    const authzSvc = fx.app.get(AuthorizationService);
    const hierarchySvc = fx.app.get(HierarchyService);
    const deptsSvc = fx.app.get(DepartmentsService);

    // Warm level2Manager's secCtxCache (initially level3Lead reports to level2Manager)
    const before = await authzSvc.resolveUserSecurityContext(fx.actors.level2Manager.id, fx.wsA1Id);
    expect(before.managedTeamScope).toContain(fx.actors.level3Lead.id);
    expect(before.departmentIds).toContain(fx.deptSalesId);

    // Mutate reporting line via HierarchyService (within 15s cache window -> cache must be invalidated post-commit)
    await hierarchySvc.savePerson(fx.actors.orgAOwner.id, fx.wsA1Id, fx.actors.level3Lead.id, {
      reportingManagerId: fx.actors.level1Vp.id,
    });
    const afterTransfer = await authzSvc.resolveUserSecurityContext(fx.actors.level2Manager.id, fx.wsA1Id);
    expect(afterTransfer.managedTeamScope).not.toContain(fx.actors.level3Lead.id);

    // Mutate department membership via DepartmentsService
    await deptsSvc.removeMember(fx.actors.orgAOwner.id, fx.deptSalesId, fx.actors.level3Lead.id);
    const afterDeptRemove = await authzSvc.resolveUserSecurityContext(fx.actors.level3Lead.id, fx.wsA1Id);
    expect(afterDeptRemove.departmentIds).not.toContain(fx.deptSalesId);
  }, 30_000);
});
