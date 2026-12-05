import * as request from 'supertest';
import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';
import { TeamsService } from '../../src/modules/teams/services/teams.service';
import { RbacSeedService } from '../../src/modules/rbac/services/rbac-seed.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { ApprovalRulesService } from '../../src/modules/approvals/services/approval-rules.service';
import { ApprovalEngineService } from '../../src/modules/approvals/services/approval-engine.service';
import { NotificationRecipientService } from '../../src/modules/notifications/services/notification-recipient.service';

jest.setTimeout(180000);

describe('Prompt 6 PostgreSQL E2E: Workspace Teams, Backfill/Rollback, Role Templates & Legacy Approvals v1 Adoption', () => {
  let fx: HierarchyRbacFixture;
  let authz: AuthorizationService;
  let rbaSeed: RbacSeedService;
  let approvalRules: ApprovalRulesService;
  let approvalEngine: ApprovalEngineService;
  let recipientService: NotificationRecipientService;
  let pubProjId: string;

  let seq = 850;
  const makeMemberAndLogin = async (accountType: string, fullName: string, deptId?: string) => {
    const phoneNumber = `+1202555${String(1000 + seq++).slice(-4)}`;
    const res = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/people/accounts`, {
      accountType,
      fullName,
      phoneNumber,
      activationMethod: 'DIRECT',
      ...(deptId ? { departmentId: deptId } : {}),
    });
    const server = fx.app.getHttpServer();
    fx.limiter.memoryStore.clear();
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
    rbaSeed = fx.app.get(RbacSeedService);
    approvalRules = fx.app.get(ApprovalRulesService);
    approvalEngine = fx.app.get(ApprovalEngineService);
    recipientService = fx.app.get(NotificationRecipientService);

    const p = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/projects`, {
      name: 'Prompt 6 Team Isolation Project',
      identifierPrefix: 'P6T',
      visibility: 'PUBLIC',
    });
    pubProjId = p.id;
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('HIER-009: keeps unmapped org-only teams out of workspace RBAC, runs preview/backfill/rollback cleanly, and isolates two teams in one department', async () => {
    const { prisma, orgAId, wsA1Id, wsA2Id, deptSalesId, teamSalesAId, actors, call, ok } = fx;

    // 1. Legacy org-only teams (workspaceId = null) MUST NOT appear in workspace teams, approval pickers, or TEAM_LEADERS notifications
    const initialWsTeams = await ok(actors.orgAOwner.token, 'get', `/workspaces/${wsA1Id}/teams`);
    expect(initialWsTeams.some((t: any) => t.id === teamSalesAId)).toBe(false);

    const pickerOptions = await ok(actors.orgAOwner.token, 'get', `/workspaces/${wsA1Id}/approval-rules/options`);
    expect((pickerOptions.teams || []).some((t: any) => t.id === teamSalesAId)).toBe(false);

    // 2. Seed an ambiguous multi-workspace team (multiWsUser belongs to BOTH wsA1 and wsA2) -> preview flags AMBIGUOUS_MULTIPLE_WORKSPACES
    const ambigOrgTeam = await ok(actors.orgAOwner.token, 'post', `/organizations/${orgAId}/teams`, {
      name: 'Cross-WS Ambiguous Team',
      visibility: 'ORGANIZATION',
    });
    await ok(actors.orgAOwner.token, 'post', `/teams/${ambigOrgTeam.id}/members`, {
      userId: actors.multiWsUser.id,
      role: 'LEADER',
    });
    // Remove creator so only multiWsUser remains (making BOTH wsA1 & wsA2 match!)
    const ownerTm = await prisma.teamMember.findFirstOrThrow({
      where: { teamId: ambigOrgTeam.id, userId: actors.orgAOwner.id },
    });
    await ok(actors.orgAOwner.token, 'delete', `/teams/${ambigOrgTeam.id}/members/${ownerTm.id}`);

    const preview = await ok(actors.orgAOwner.token, 'get', `/organizations/${orgAId}/teams/migration-preview`);
    expect(preview.autoMappable.some((x: any) => x.teamId === teamSalesAId)).toBe(true);
    expect(
      preview.exceptions.some(
        (x: any) => x.teamId === ambigOrgTeam.id && x.reason === 'AMBIGUOUS_MULTIPLE_WORKSPACES',
      ),
    ).toBe(true);

    // 3. Backfill idempotently & verify resumability (2nd run applies 0) + rollback restores workspaceId = null
    const backfill1 = await ok(actors.orgAOwner.token, 'post', `/organizations/${orgAId}/teams/migration-backfill`, {
      batchId: 'p6-batch-01',
    });
    expect(backfill1.appliedCount).toBeGreaterThanOrEqual(2);
    expect(backfill1.remainingExceptions.some((x: any) => x.teamId === ambigOrgTeam.id)).toBe(true);

    const backfill2 = await ok(actors.orgAOwner.token, 'post', `/organizations/${orgAId}/teams/migration-backfill`, {
      batchId: 'p6-batch-01',
    });
    expect(backfill2.appliedCount).toBe(0);

    const rolledBack = await ok(actors.orgAOwner.token, 'post', `/organizations/${orgAId}/teams/migration-rollback`, {
      batchId: 'p6-batch-01',
    });
    expect(rolledBack.revertedCount).toBe(backfill1.appliedCount);
    const afterRollback = await prisma.team.findUniqueOrThrow({ where: { id: teamSalesAId } });
    expect(afterRollback.workspaceId).toBeNull();

    // 4. Two workspace-linked teams inside the SAME department (deptSalesId) — strict team boundary without dept bleed
    const leadAlpha = await makeMemberAndLogin('MANAGER', 'Lead Alpha', deptSalesId);
    const memAlpha = await makeMemberAndLogin('EMPLOYEE', 'Member Alpha', deptSalesId);
    const leadBeta = await makeMemberAndLogin('MANAGER', 'Lead Beta', deptSalesId);
    const memBeta = await makeMemberAndLogin('EMPLOYEE', 'Member Beta', deptSalesId);

    // Make them all department MEMBER (NOT department MANAGER/HEAD) and public-project members so only led Team isolates Alpha vs Beta!
    await prisma.departmentMember.updateMany({
      where: { departmentId: deptSalesId, userId: { in: [leadAlpha.id, memAlpha.id, leadBeta.id, memBeta.id] } },
      data: { departmentRole: 'MEMBER' },
    });
    for (const uid of [leadAlpha.id, memAlpha.id, leadBeta.id, memBeta.id]) {
      await prisma.projectMember.upsert({
        where: { projectId_userId: { projectId: pubProjId, userId: uid } },
        create: { workspaceId: wsA1Id, projectId: pubProjId, userId: uid, role: 'MEMBER' },
        update: {},
      });
    }

    const wsTeamAlpha = await ok(actors.orgAOwner.token, 'post', `/workspaces/${wsA1Id}/teams`, {
      name: 'Sales Alpha WS Team',
      departmentId: deptSalesId,
      visibility: 'WORKSPACE',
    });
    await ok(actors.orgAOwner.token, 'post', `/teams/${wsTeamAlpha.id}/members`, {
      userId: leadAlpha.id,
      role: 'LEADER',
    });
    await ok(actors.orgAOwner.token, 'post', `/teams/${wsTeamAlpha.id}/members`, {
      userId: memAlpha.id,
      role: 'MEMBER',
    });
    const ownerAlphaTm = await prisma.teamMember.findFirstOrThrow({
      where: { teamId: wsTeamAlpha.id, userId: actors.orgAOwner.id },
    });
    await ok(actors.orgAOwner.token, 'delete', `/teams/${wsTeamAlpha.id}/members/${ownerAlphaTm.id}`);

    const wsTeamBeta = await ok(actors.orgAOwner.token, 'post', `/workspaces/${wsA1Id}/teams`, {
      name: 'Sales Beta WS Team',
      departmentId: deptSalesId,
      visibility: 'WORKSPACE',
    });
    await ok(actors.orgAOwner.token, 'post', `/teams/${wsTeamBeta.id}/members`, {
      userId: leadBeta.id,
      role: 'LEADER',
    });
    await ok(actors.orgAOwner.token, 'post', `/teams/${wsTeamBeta.id}/members`, {
      userId: memBeta.id,
      role: 'MEMBER',
    });
    const ownerBetaTm = await prisma.teamMember.findFirstOrThrow({
      where: { teamId: wsTeamBeta.id, userId: actors.orgAOwner.id },
    });
    await ok(actors.orgAOwner.token, 'delete', `/teams/${wsTeamBeta.id}/members/${ownerBetaTm.id}`);

    // Tasks created WITHOUT departmentId by each member to test pure led workspace team boundary
    const tAlpha = await ok(memAlpha.token, 'post', `/workspaces/${wsA1Id}/tasks/unified`, {
      title: 'Alpha Team Task',
      projectId: pubProjId,
      assigneeIds: [memAlpha.id],
    });
    const taskAlphaId = tAlpha.tasks?.[0]?.id || tAlpha.primaryTask?.id;

    const tBeta = await ok(memBeta.token, 'post', `/workspaces/${wsA1Id}/tasks/unified`, {
      title: 'Beta Team Task',
      projectId: pubProjId,
      assigneeIds: [memBeta.id],
    });
    const taskBetaId = tBeta.tasks?.[0]?.id || tBeta.primaryTask?.id;

    // leadAlpha reads Alpha task (200), blocked from Beta task in SAME department (403)!
    expect((await call(leadAlpha.token, 'get', `/tasks/${taskAlphaId}`)).status).toBe(200);
    expect((await call(leadAlpha.token, 'get', `/tasks/${taskBetaId}`)).status).toBe(403);

    // HR employees, Security Context, and Reports match Alpha only
    const hrRes = await ok(leadAlpha.token, 'get', `/workspaces/${wsA1Id}/employees`);
    const hrUserIds = new Set((Array.isArray(hrRes) ? hrRes : hrRes.items || hrRes.data || []).map((e: any) => e.userId));
    expect(hrUserIds.has(memAlpha.id)).toBe(true);
    expect(hrUserIds.has(memBeta.id)).toBe(false);

    const secCtx = await authz.resolveUserSecurityContext(leadAlpha.id, wsA1Id);
    expect(secCtx.managedTeamScope).toContain(memAlpha.id);
    expect(secCtx.managedTeamScope).not.toContain(memBeta.id);

    // Approval picker now includes workspace-linked wsTeamAlpha cleanly
    const updatedPicker = await ok(actors.orgAOwner.token, 'get', `/workspaces/${wsA1Id}/approval-rules/options`);
    expect((updatedPicker.teams || []).some((t: any) => t.id === wsTeamAlpha.id)).toBe(true);

    // Notification TEAM_LEADERS resolves ONLY leadAlpha for memAlpha in wsA1 (never org-only teams)
    const teamLeaderNotifs = await recipientService.resolveRecipients({
      eventKey: 'task.assigned',
      workspaceId: wsA1Id,
      actorId: memAlpha.id,
      targetUserId: memAlpha.id,
      recipientTypes: ['TEAM_LEADERS' as any],
      resourceType: 'TASK',
      resourceId: taskAlphaId,
      projectId: pubProjId,
    });
    const leaderIds = new Set(teamLeaderNotifs.map((r) => r.userId));
    expect(leaderIds.has(leadAlpha.id)).toBe(true);
    expect(leaderIds.has(leadBeta.id)).toBe(false);
    expect(leaderIds.has(actors.level2Manager.id)).toBe(false); // unmapped org-only teamSalesA leader excluded!

    // 5. PRIVATE team isolation & role validation + PG DB constraints
    const privTeam = await ok(actors.orgAOwner.token, 'post', `/workspaces/${wsA1Id}/teams`, {
      name: 'Secret Security Team',
      visibility: 'PRIVATE',
    });
    // memAlpha (MEMBER role with TEAM_READ, not a member of privTeam) is omitted from list & blocked from getTeam (403)
    const memAlphaTeams = await ok(memAlpha.token, 'get', `/workspaces/${wsA1Id}/teams`);
    expect(memAlphaTeams.some((t: any) => t.id === privTeam.id)).toBe(false);
    expect((await call(memAlpha.token, 'get', `/teams/${privTeam.id}`)).status).toBe(403);

    // Invalid role & last-leader protection
    const alphaLeadRow = await prisma.teamMember.findFirstOrThrow({
      where: { teamId: wsTeamAlpha.id, userId: leadAlpha.id },
    });
    expect(
      (await call(actors.orgAOwner.token, 'patch', `/teams/${wsTeamAlpha.id}/members/${alphaLeadRow.id}/role`, {
        role: 'NOT_A_ROLE',
      })).status,
    ).toBe(400);
    expect(
      (await call(actors.orgAOwner.token, 'patch', `/teams/${wsTeamAlpha.id}/members/${alphaLeadRow.id}/role`, {
        role: 'MEMBER',
      })).status,
    ).toBe(400);

    // PG constraints reject cross-org workspaceId and invalid check values directly in DB
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "teams" ("id","organization_id","workspace_id","name","slug","visibility","status","created_by","created_at","updated_at")
         VALUES (gen_random_uuid()::text, $1, $2, 'CrossOrg', 'cross-org-x', 'WORKSPACE', 'ACTIVE', $3, NOW(), NOW())`,
        orgAId,
        fx.wsB1Id,
        actors.orgAOwner.id,
      ),
    ).rejects.toThrow();

    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "team_members" ("id","team_id","user_id","role","joined_at","created_at","updated_at")
         VALUES (gen_random_uuid()::text, $1, $2, 'INVALID_ROLE', NOW(), NOW(), NOW())`,
        wsTeamAlpha.id,
        actors.orgAOwner.id,
      ),
    ).rejects.toThrow();

    // Workspace wsA2 does NOT see wsA1 team
    const wsA2Teams = await ok(actors.orgAOwner.token, 'get', `/workspaces/${wsA2Id}/teams`);
    expect(wsA2Teams.some((t: any) => t.id === wsTeamAlpha.id)).toBe(false);
  });

  it('HIER-025 & HIER-029: evaluates roles safely with reseed stability & exercises v1 approvals inventory + idempotent double adoption', async () => {
    const { prisma, wsA1Id, actors, call, ok } = fx;

    // 1. Role template evaluation endpoint & idempotent reseed stability (update: {} preserves custom edits)
    const roleEval = await ok(actors.orgAOwner.token, 'get', '/permissions/role-evaluation');
    expect(Array.isArray(roleEval)).toBe(true);
    expect(roleEval.find((r: any) => r.roleKey === 'TEAM_LEADER')?.status).toBe('COVERED_WITHOUT_DUPLICATION');

    const viewerWsRole = await prisma.role.findFirstOrThrow({ where: { key: 'VIEWER', scope: 'WORKSPACE', isSystemRole: true } });
    const permTaskRead = await prisma.permission.findUniqueOrThrow({ where: { key: 'task.read' } });
    const existingRp = await prisma.rolePermission.findUnique({
      where: { roleId_permissionId: { roleId: viewerWsRole.id, permissionId: permTaskRead.id } },
    });
    if (existingRp) {
      await prisma.rolePermission.update({
        where: { id: existingRp.id },
        data: { scope: 'ASSIGNED' },
      });
      await rbaSeed.seedPermissionsAndRoles();
      const postReseed = await prisma.rolePermission.findUniqueOrThrow({ where: { id: existingRp.id } });
      expect(postReseed.scope).toBe('ASSIGNED');
      await prisma.rolePermission.update({ where: { id: existingRp.id }, data: { scope: existingRp.scope } });
    }

    // Delegation ceiling prevents wsAdmin (ADMIN) from assigning OWNER role in workspace
    const ownerRole = await prisma.role.findFirstOrThrow({ where: { key: 'OWNER', scope: 'WORKSPACE', isSystemRole: true } });
    const empMem = await prisma.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: wsA1Id, userId: actors.level4Employee.id } },
    });
    expect(
      (
        await call(actors.wsAdmin.token, 'post', `/workspaces/${wsA1Id}/roles/${ownerRole.id}/assign-members`, {
          membershipIds: [empMem.id],
        })
      ).status,
    ).toBe(403);

    // 2. HIER-029: Seed synthetic v1 ApprovalWorkflow (definition: null), unlinked TaskApprovalRule, open v1 ApprovalRequest, & closed v1 ApprovalRequest
    const v1TaskWrap = await ok(actors.orgAOwner.token, 'post', `/workspaces/${wsA1Id}/tasks/unified`, {
      title: 'Legacy V1 Adopted Task',
      projectId: pubProjId,
      assigneeIds: [actors.level4Employee.id],
    });
    const v1TaskId = v1TaskWrap.tasks?.[0]?.id || v1TaskWrap.primaryTask?.id;

    const v1Workflow = await prisma.approvalWorkflow.create({
      data: {
        workspaceId: wsA1Id,
        name: 'Legacy V1 Completion Flow',
        module: 'TASK',
        status: 'ACTIVE',
        isActive: true,
        stages: JSON.stringify([
          { name: 'V1 Manager Stage', approverType: 'SPECIFIC_USER', approverIds: [actors.level2Manager.id] },
        ]),
        // definition intentionally NULL (v1 style)
      },
    });
    await prisma.taskApprovalRule.create({
      data: {
        workspaceId: wsA1Id,
        name: 'Legacy TaskRule Bridge',
        isActive: true,
        isArchived: false,
        workflowId: v1Workflow.id,
        matchConditions: JSON.stringify({}),
        approverConfig: JSON.stringify({ approverType: 'REPORTING_MANAGER' }),
        createdById: actors.orgAOwner.id,
      },
    });
    const openV1Req = await prisma.approvalRequest.create({
      data: {
        workspaceId: wsA1Id,
        taskId: v1TaskId,
        workflowId: v1Workflow.id,
        requestedById: actors.level4Employee.id,
        title: 'Legacy V1 Pending Request',
        module: 'TASK',
        entityType: 'TASK',
        entityId: v1TaskId,
        projectId: pubProjId,
        status: 'PENDING',
        currentStage: 1,
        totalStages: 1,
        engineVersion: 1,
      },
    });
    await prisma.approvalRequest.create({
      data: {
        workspaceId: wsA1Id,
        workflowId: v1Workflow.id,
        requestedById: actors.level4Employee.id,
        title: 'Historical Closed V1 Request',
        module: 'TASK',
        entityType: 'TASK',
        status: 'APPROVED',
        resolvedAt: new Date(),
        resolvedById: actors.level2Manager.id,
        engineVersion: 1,
      },
    });

    // Legacy inventory detects all blockers cleanly before conversion
    const preInv = await ok(actors.orgAOwner.token, 'get', `/workspaces/${wsA1Id}/approvals/legacy-inventory`);
    expect(preInv.safeToRetireV1).toBe(false);
    expect(preInv.counts.unconvertedWorkflows).toBeGreaterThanOrEqual(1);
    expect(preInv.counts.unconvertedTaskRules).toBeGreaterThanOrEqual(1);
    expect(preInv.counts.activeLegacyTaskRequests).toBeGreaterThanOrEqual(1);
    expect(preInv.counts.historicalClosedLegacyRequests).toBeGreaterThanOrEqual(1);

    // Exercise convertLegacy() & adoptLegacy() TWICE cleanly
    await approvalRules.convertLegacy();
    const movedRun1 = await approvalEngine.adoptLegacy();
    const movedRun2 = await approvalEngine.adoptLegacy();
    expect(movedRun1).toBe(1);
    expect(movedRun2).toBe(0);

    // Adopted request is now engineVersion=2 with active PENDING seat for level2Manager & REQUEST_ADOPTED audit
    const adopted = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: openV1Req.id } });
    expect(adopted.engineVersion).toBe(2);
    const pendingSeat = await prisma.approvalStageApprover.findFirst({
      where: { workspaceId: wsA1Id, userId: actors.level2Manager.id, status: 'PENDING', stage: { requestId: openV1Req.id } },
    });
    expect(pendingSeat).not.toBeNull();
    const adoptedAudit = await prisma.approvalAuditLog.findFirst({
      where: { requestId: openV1Req.id, action: 'REQUEST_ADOPTED' },
    });
    expect(adoptedAudit).not.toBeNull();

    // Re-check inventory: active/unconverted task rows = 0, closed historical v1 compatibility blocker stays visible
    const postInv = await ok(actors.orgAOwner.token, 'get', `/workspaces/${wsA1Id}/approvals/legacy-inventory`);
    expect(postInv.counts.unconvertedWorkflows).toBe(0);
    expect(postInv.counts.activeLegacyTaskRequests).toBe(0);
    expect(postInv.counts.historicalClosedLegacyRequests).toBeGreaterThanOrEqual(1);
    expect(postInv.safeToRetireV1).toBe(false);
  });
});
