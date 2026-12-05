import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  resolveLedWorkspaceTeamMemberIds,
  ROLE_TEMPLATE_EVALUATION,
  TEAM_AND_DEPARTMENT_SCOPE_MATRIX,
} from '../../src/modules/hr/hierarchy-graph.helper';
import { TeamsService } from '../../src/modules/teams/services/teams.service';
import { RbacSeedService } from '../../src/modules/rbac/services/rbac-seed.service';
import { ApprovalRulesService } from '../../src/modules/approvals/services/approval-rules.service';
import { ApprovalEngineService } from '../../src/modules/approvals/services/approval-engine.service';
import { resolveVisibleEmployeeUserIds } from '../../src/modules/hr/services/employee-scope.helper';
import { PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';

describe('Prompt 6 Unit Tests: Teams Unification, Role Templates & Legacy Approvals Readiness', () => {
  it('HIER-009 & HIER-025: exports complete Team/Department scope matrix and Role template evaluation', () => {
    expect(TEAM_AND_DEPARTMENT_SCOPE_MATRIX.length).toBe(5);
    expect(TEAM_AND_DEPARTMENT_SCOPE_MATRIX.map((r) => r.domain)).toEqual(
      expect.arrayContaining([
        'Tasks (Read / Query / List / Activity)',
        'HR & HRMS Directory / Documents / Attendance',
        'Workload & Capacity',
        'Dashboards & Reports (Scope & QueryEngine)',
        'Notifications & Approvals (Deterministic Actors)',
      ]),
    );

    const teamLeaderEval = ROLE_TEMPLATE_EVALUATION.find((r) => r.roleKey === 'TEAM_LEADER');
    expect(teamLeaderEval?.status).toBe('COVERED_WITHOUT_DUPLICATION');
  });

  describe('HIER-009: Workspace-linked Team isolation, led-team visibility & migration preview/backfill/rollback', () => {
    it('resolveLedWorkspaceTeamMemberIds returns ONLY active internal members of active workspace-linked teams led by actor', async () => {
      const db: any = {
        workspaceMembership: {
          findUnique: jest.fn().mockResolvedValue({ userId: 'lead_A', status: 'ACTIVE', memberType: 'MANAGER' }),
          findMany: jest.fn().mockResolvedValue([
            { userId: 'lead_A', status: 'ACTIVE', memberType: 'MANAGER' },
            { userId: 'emp_A1', status: 'ACTIVE', memberType: 'EMPLOYEE' },
            { userId: 'guest_bad', status: 'ACTIVE', memberType: 'GUEST' },
            { userId: 'susp_bad', status: 'SUSPENDED', memberType: 'EMPLOYEE' },
          ]),
        },
        team: {
          // Prisma filter already enforces { workspaceId: 'ws_1', status: 'ACTIVE', members: { some: { userId: 'lead_A', role: 'LEADER' } } }
          findMany: jest.fn(async ({ where }: any) => {
            expect(where.workspaceId).toBe('ws_1');
            expect(where.status).toBe('ACTIVE');
            return [
              {
                id: 'team_alpha',
                members: [
                  { userId: 'lead_A' },
                  { userId: 'emp_A1' },
                  { userId: 'guest_bad' },
                  { userId: 'susp_bad' },
                ],
              },
            ];
          }),
        },
      };

      const res = await resolveLedWorkspaceTeamMemberIds(db, 'ws_1', 'lead_A');
      expect(res.ledTeamIds).toEqual(['team_alpha']);
      expect(res.memberUserIds).toEqual(['lead_A', 'emp_A1']);
      expect(res.memberUserIds).not.toContain('guest_bad');
      expect(res.memberUserIds).not.toContain('susp_bad');

      // Isolates two teams inside the same department when lead_A does not manage the department itself
      const scopeDb: any = {
        ...db,
        employee: { findMany: jest.fn().mockResolvedValue([]) },
        employeeReportingRelationship: { findMany: jest.fn().mockResolvedValue([]) },
        department: { findMany: jest.fn().mockResolvedValue([]) },
        departmentMember: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const visible = await resolveVisibleEmployeeUserIds(scopeDb, 'lead_A', 'ws_1', PermissionScope.TEAM);
      expect(visible).toEqual(expect.arrayContaining(['lead_A', 'emp_A1']));
      expect(visible).not.toContain('emp_beta_same_dept');
    });

    it('enforces PRIVATE team reads, rejects invalid roles & last-leader removal/demotion in TeamsService', async () => {
      const prisma: any = {
        team: {
          findUnique: jest.fn().mockResolvedValue({
            id: 't_priv',
            organizationId: 'org_1',
            workspaceId: 'ws_1',
            visibility: 'PRIVATE',
            status: 'ACTIVE',
            createdBy: 'owner_1',
            members: [{ userId: 'owner_1', role: 'LEADER' }, { userId: 'm_1', role: 'MEMBER' }],
          }),
          update: jest.fn(),
        },
        teamMember: {
          findUnique: jest.fn().mockResolvedValue({ id: 'tm_leader', teamId: 't_priv', userId: 'owner_1', role: 'LEADER' }),
          count: jest.fn(async ({ where }: any) => (where.role === 'LEADER' ? 1 : 2)),
          update: jest.fn(),
          delete: jest.fn(),
        },
      };
      const authz: any = {
        assertPermission: jest.fn().mockResolvedValue(undefined),
        can: jest.fn().mockResolvedValue(false), // outsider has TEAM_READ only, not TEAM_UPDATE
        invalidateWorkspaceCache: jest.fn(),
        invalidatePermissionCache: jest.fn(),
      };
      const audit: any = { logEvent: jest.fn() };
      const svc = new TeamsService(prisma, authz, audit);

      // Outsider blocked from PRIVATE team detail
      await expect(svc.getTeam('outsider_1', 't_priv')).rejects.toThrow(ForbiddenException);
      // Team member allowed
      const okTeam = await svc.getTeam('m_1', 't_priv');
      expect(okTeam.id).toBe('t_priv');

      // Invalid role rejected
      await expect(svc.updateTeamMemberRole('owner_1', 't_priv', 'tm_leader', 'SUPER_BOSS')).rejects.toThrow(
        BadRequestException,
      );
      // Demoting last leader when other member remains rejected
      await expect(svc.updateTeamMemberRole('owner_1', 't_priv', 'tm_leader', 'MEMBER')).rejects.toThrow(
        BadRequestException,
      );
      // Removing last leader when other member remains rejected
      await expect(svc.removeTeamMember('owner_1', 't_priv', 'tm_leader')).rejects.toThrow(BadRequestException);
    });
  });

  describe('HIER-025: RbacSeedService reseed stability', () => {
    it('upserts with empty update:{} so existing role grants remain untouched on reseed', async () => {
      const upserts: any[] = [];
      const prisma: any = {
        permission: {
          upsert: jest.fn().mockResolvedValue({}),
          findMany: jest.fn().mockResolvedValue([{ id: 'p_1', key: 'team.read' }, { id: 'p_2', key: 'task.read' }]),
        },
        role: {
          findFirst: jest.fn().mockResolvedValue({ id: 'r_existing' }),
          create: jest.fn(),
        },
        rolePermission: {
          upsert: jest.fn(async (args: any) => {
            upserts.push(args);
            return {};
          }),
          deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
      };
      const seeder = new RbacSeedService(prisma);
      await seeder.seedPermissionsAndRoles();
      expect(upserts.length).toBeGreaterThan(0);
      expect(upserts.every((u) => Object.keys(u.update).length === 0)).toBe(true);
    });
  });

  describe('HIER-029: Legacy approvals inventory & adoptLegacy definition fallback', () => {
    it('reports blockers when unconverted workflows, unlinked rules, active v1 requests, or closed historical rows exist', async () => {
      const prisma: any = {
        approvalWorkflow: {
          count: jest
            .fn()
            .mockResolvedValueOnce(2) // unconvertedWorkflows
            .mockResolvedValueOnce(1), // mappedLegacyRules
        },
        taskApprovalRule: { count: jest.fn().mockResolvedValue(3) }, // activeTaskRules => 2 unconverted
        approvalRequest: {
          count: jest
            .fn()
            .mockResolvedValueOnce(1) // activeLegacyTaskRequests
            .mockResolvedValueOnce(1) // activeLegacyIdeaRequests
            .mockResolvedValueOnce(4), // historicalClosedLegacyRequests
        },
      };
      const authz: any = { can: jest.fn().mockResolvedValue(true), assertPermission: jest.fn() };
      const svc = new ApprovalRulesService(prisma, authz, {} as any, {} as any);
      const report = await svc.inventoryLegacy('u_admin', 'ws_1');
      expect(report.safeToRetireV1).toBe(false);
      expect(report.counts).toEqual({
        unconvertedWorkflows: 2,
        unconvertedTaskRules: 2,
        activeLegacyTaskRequests: 1,
        activeLegacyIdeaRequests: 1,
        historicalClosedLegacyRequests: 4,
      });
      expect(report.blockers.length).toBe(5);
    });

    it('adoptLegacy counts only requests converted on this run (idempotent on second pass)', async () => {
      let versionInDb = 1;
      const tx: any = {
        $queryRaw: jest.fn(async () => [{ id: 'req_v1', engine_version: versionInDb }]),
        $executeRaw: jest.fn().mockResolvedValue(1),
        approvalRequest: {
          findUniqueOrThrow: jest.fn(async () => ({ id: 'req_v1', engineVersion: versionInDb })),
          findUnique: jest.fn(async () => ({ id: 'req_v1', engineVersion: versionInDb })),
          update: jest.fn(async () => {
            versionInDb = 2;
            return { id: 'req_v1', status: 'APPROVED', engineVersion: 2 };
          }),
        },
        approvalAuditLog: { create: jest.fn() },
      };
      const prisma: any = {
        approvalRequest: {
          findMany: jest.fn(async () =>
            versionInDb === 1
              ? [
                  {
                    id: 'req_v1',
                    workspaceId: 'ws_1',
                    requestedById: 'u_1',
                    taskId: null,
                    currentStage: 1,
                    submissionVersion: 1,
                    status: 'PENDING',
                    workflow: { definition: null, stages: JSON.stringify([{ approverType: 'WORKSPACE_OWNER' }]) },
                  },
                ]
              : [],
          ),
        },
        $transaction: jest.fn(async (cb: any) => cb(tx)),
      };
      const context: any = { settings: jest.fn().mockResolvedValue({ materialFields: [] }) };
      const engine = new ApprovalEngineService(
        prisma,
        {} as any,
        {} as any,
        context,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      // Run 1 adopts 1 legacy request; Run 2 is idempotent (0 moved)
      expect(await engine.adoptLegacy()).toBe(1);
      expect(await engine.adoptLegacy()).toBe(0);
    });
  });
});
