import { PrismaClient } from '@prisma/client';
import * as crypto from 'crypto';
import { resolveHierarchyTestDbUrl } from '../fixtures/hierarchy-rbac.fixture';
import {
  PermissionKey as P,
  PermissionScope as S,
  SystemRoleKey,
  WORKSPACE_ROLE_PERMISSIONS,
} from '../../src/modules/rbac/constants/permissions.constant';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { RbacSeedService } from '../../src/modules/rbac/services/rbac-seed.service';
import { RolesService } from '../../src/modules/rbac/services/roles.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { UserContextService } from '../../src/modules/user-context/services/user-context.service';
import { PersonalWorkspaceService } from '../../src/modules/workspaces/services/personal-workspace.service';
import { InvitationsService } from '../../src/modules/invitations/services/invitations.service';

jest.setTimeout(120_000);

describe('Part 6 RBAC, Atomic Role Cloning, Sync & External Client Isolation — Real PostgreSQL 16 E2E', () => {
  let prisma: PrismaClient;
  let db: any;
  let authz: AuthorizationService;
  let audit: AuditService;
  let rolesService: RolesService;
  let seeder: RbacSeedService;
  let userContext: UserContextService;

  beforeAll(async () => {
    const dbUrl = resolveHierarchyTestDbUrl();
    if (!/_test$/.test(dbUrl.split('?')[0])) {
      throw new Error('Refusing to run against a non-test database.');
    }
    prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    db = prisma as any;
    const tables = await prisma.$queryRaw<Array<{ t: string }>>`
      SELECT tablename AS t FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'
    `;
    if (tables.length > 0) {
      await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((x) => `"${x.t}"`).join(',')} CASCADE`);
    }
    authz = new AuthorizationService(db);
    audit = new AuditService(db, authz);
    rolesService = new RolesService(db, authz, audit);
    seeder = new RbacSeedService(db, authz, audit);
    await seeder.seedPermissionsAndRoles();
    userContext = new UserContextService(
      db,
      new PersonalWorkspaceService(db, authz),
      { getPendingInvitationsForUser: async () => [] } as unknown as InvitationsService,
      authz,
    );
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const makeUser = async (suffix: string, accountType = 'INTERNAL') =>
    prisma.user.create({
      data: {
        email: `part6-${suffix}-${crypto.randomUUID().slice(0, 8)}@example.com`,
        displayName: `User ${suffix}`,
        accountType,
        status: 'ACTIVE',
      },
    });

  it('rolls back atomic clone-on-write on PG failure leaving zero cloned role and intact global permissions', async () => {
    const owner = await makeUser('atomic-owner');
    const memberUser = await makeUser('atomic-member');
    const memberRole = await prisma.role.findFirstOrThrow({
      where: { key: SystemRoleKey.MEMBER, workspaceId: null, scope: 'WORKSPACE' },
    });
    const ws = await prisma.workspace.create({
      data: {
        name: 'Atomic RBAC WS',
        slug: `atomic-ws-${crypto.randomUUID().slice(0, 6)}`,
        type: 'TEAM',
        ownerId: owner.id,
        createdBy: owner.id,
        status: 'ACTIVE',
      },
    });
    const membership = await prisma.workspaceMembership.create({
      data: { workspaceId: ws.id, userId: memberUser.id, roleId: memberRole.id, memberType: 'EMPLOYEE', status: 'ACTIVE' },
    });

    const fn = `p6_abort_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
    await prisma.$executeRawUnsafe(
      `CREATE OR REPLACE FUNCTION ${fn}() RETURNS trigger AS $$ BEGIN
         IF EXISTS (SELECT 1 FROM roles r WHERE r.id = NEW.role_id AND r.workspace_id = '${ws.id}') THEN
           RAISE EXCEPTION 'part6 forced clone rollback';
         END IF;
         RETURN NEW;
       END $$ LANGUAGE plpgsql`,
    );
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER ${fn} BEFORE INSERT ON role_permissions FOR EACH ROW EXECUTE FUNCTION ${fn}()`,
    );

    try {
      await expect(
        rolesService.updateWorkspaceRole(owner.id, ws.id, memberRole.id, {
          permissionConfigs: [
            { key: P.WORKSPACE_READ, scope: S.ALL, granted: true },
            { key: P.TASK_READ, scope: S.OWN, granted: true },
          ],
        } as any),
      ).rejects.toThrow();
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${fn} ON role_permissions`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${fn}()`);
    }

    const clonedAfter = await prisma.role.findMany({ where: { workspaceId: ws.id, key: SystemRoleKey.MEMBER } });
    expect(clonedAfter).toHaveLength(0);
    const membershipAfter = await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: membership.id } });
    expect(membershipAfter.roleId).toBe(memberRole.id);
    expect(await authz.can(memberUser.id, P.TASK_READ, { workspaceId: ws.id })).toBe(true);
  });

  it('synchronizes memberType for HR_ADMIN, REPORTING_MANAGER and custom roles via assignRoleToMembers', async () => {
    const owner = await makeUser('map-owner');
    const target = await makeUser('map-viewer');
    const viewerRole = await prisma.role.findFirstOrThrow({
      where: { key: SystemRoleKey.VIEWER, workspaceId: null, scope: 'WORKSPACE' },
    });
    const hrAdminRole = await prisma.role.findFirstOrThrow({
      where: { key: SystemRoleKey.HR_ADMIN, workspaceId: null, scope: 'WORKSPACE' },
    });
    const reportingRole = await prisma.role.findFirstOrThrow({
      where: { key: SystemRoleKey.REPORTING_MANAGER, workspaceId: null, scope: 'WORKSPACE' },
    });
    const ws = await prisma.workspace.create({
      data: {
        name: 'MemberType WS',
        slug: `mt-ws-${crypto.randomUUID().slice(0, 6)}`,
        type: 'TEAM',
        ownerId: owner.id,
        createdBy: owner.id,
        status: 'ACTIVE',
      },
    });
    const mem = await prisma.workspaceMembership.create({
      data: { workspaceId: ws.id, userId: target.id, roleId: viewerRole.id, memberType: 'VIEWER', status: 'ACTIVE' },
    });

    await rolesService.assignRoleToMembers(owner.id, ws.id, hrAdminRole.id, { membershipIds: [mem.id] });
    expect((await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: mem.id } })).memberType).toBe('EMPLOYEE');

    await rolesService.assignRoleToMembers(owner.id, ws.id, reportingRole.id, { membershipIds: [mem.id] });
    expect((await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: mem.id } })).memberType).toBe('MANAGER');

    const customRole = await rolesService.createWorkspaceRole(owner.id, ws.id, {
      name: 'QA Reviewer',
      permissionConfigs: [{ key: P.WORKSPACE_READ, scope: S.ALL, granted: true }],
    });
    await rolesService.assignRoleToMembers(owner.id, ws.id, viewerRole.id, { membershipIds: [mem.id] });
    expect((await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: mem.id } })).memberType).toBe('VIEWER');
    await rolesService.assignRoleToMembers(owner.id, ws.id, customRole!.id, { membershipIds: [mem.id] });
    expect((await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: mem.id } })).memberType).toBe('EMPLOYEE');
  });

  it('safely synchronizes cloned system roles while preserving customer overrides and blocking silent sensitive grants', async () => {
    const owner = await makeUser('sync-owner');
    const ws = await prisma.workspace.create({
      data: {
        name: 'Sync WS',
        slug: `sync-ws-${crypto.randomUUID().slice(0, 6)}`,
        type: 'TEAM',
        ownerId: owner.id,
        createdBy: owner.id,
        status: 'ACTIVE',
      },
    });
    const globalViewer = await prisma.role.findFirstOrThrow({
      where: { key: SystemRoleKey.VIEWER, workspaceId: null, scope: 'WORKSPACE' },
    });

    // Customize cloned VIEWER: omit PROJECT_READ (customer removal), keep FOLDER_READ at inherited default OWN,
    // and customize TASK_READ to TEAM (custom scope override).
    const cloned = await rolesService.updateWorkspaceRole(owner.id, ws.id, globalViewer.id, {
      permissionConfigs: [
        { key: P.WORKSPACE_READ, scope: S.ALL, granted: true },
        { key: P.FOLDER_READ, scope: S.OWN, granted: true },
        { key: P.TASK_READ, scope: S.TEAM, granted: true },
      ],
    } as any);

    await prisma.systemSetting.upsert({
      where: { key: 'rbac.system_role_baseline.v1' },
      create: {
        key: 'rbac.system_role_baseline.v1',
        value: JSON.stringify({
          [SystemRoleKey.VIEWER]: {
            [P.WORKSPACE_READ]: S.ALL,
            [P.FOLDER_READ]: S.OWN,
            [P.TASK_READ]: S.OWN,
            [P.PROJECT_READ]: S.ALL,
          },
        }),
      },
      update: {
        value: JSON.stringify({
          [SystemRoleKey.VIEWER]: {
            [P.WORKSPACE_READ]: S.ALL,
            [P.FOLDER_READ]: S.OWN,
            [P.TASK_READ]: S.OWN,
            [P.PROJECT_READ]: S.ALL,
          },
        }),
      },
    });

    await seeder.seedPermissionsAndRoles({
      rolePermissions: {
        [SystemRoleKey.VIEWER]: [
          P.WORKSPACE_READ,
          P.FOLDER_READ,
          P.TASK_READ,
          P.PROJECT_READ,
          P.AI_USE, // newly introduced non-sensitive permission -> SHOULD sync
          P.TASK_DELETE, // newly introduced sensitive permission -> MUST NOT silently grant
        ],
      },
      defaultScopeResolver: (_rk, pk) => {
        if (pk === P.FOLDER_READ) return S.DEPARTMENT;
        if (pk === P.TASK_READ) return S.DEPARTMENT;
        return S.ALL;
      },
    });

    const syncedPerms = await prisma.rolePermission.findMany({
      where: { roleId: cloned!.id },
      include: { permission: true },
    });
    const keys = syncedPerms.map((p) => p.permission.key);
    expect(keys).toContain(P.WORKSPACE_READ);
    expect(keys).toContain(P.AI_USE); // non-sensitive addition synced
    expect(keys).not.toContain(P.PROJECT_READ); // customer removal preserved
    expect(keys).not.toContain(P.TASK_DELETE); // sensitive permission NOT silently granted
    expect(syncedPerms.find((p) => p.permission.key === P.TASK_READ)?.scope).toBe(S.TEAM); // custom scope preserved
    expect(syncedPerms.find((p) => p.permission.key === P.FOLDER_READ)?.scope).toBe(S.DEPARTMENT); // unmodified default updated

    const syncAudits = await prisma.auditLog.findMany({
      where: { workspaceId: ws.id, resourceId: cloned!.id, action: 'role.system_synced' },
    });
    expect(syncAudits).toHaveLength(1);

    // Re-running identical sync is idempotent (no duplicate sync audit logs)
    await seeder.seedPermissionsAndRoles({
      rolePermissions: {
        [SystemRoleKey.VIEWER]: [
          P.WORKSPACE_READ,
          P.FOLDER_READ,
          P.TASK_READ,
          P.PROJECT_READ,
          P.AI_USE,
          P.TASK_DELETE,
        ],
      },
      defaultScopeResolver: (_rk, pk) => {
        if (pk === P.FOLDER_READ) return S.DEPARTMENT;
        if (pk === P.TASK_READ) return S.DEPARTMENT;
        return S.ALL;
      },
    });
    const syncAuditsAfter = await prisma.auditLog.findMany({
      where: { workspaceId: ws.id, resourceId: cloned!.id, action: 'role.system_synced' },
    });
    expect(syncAuditsAfter).toHaveLength(1);

    // Restore standard baseline
    await seeder.seedPermissionsAndRoles({
      rolePermissions: { [SystemRoleKey.VIEWER]: WORKSPACE_ROLE_PERMISSIONS[SystemRoleKey.VIEWER] },
    });
  });

  it('classifies EXTERNAL_CLIENT as isExternalClientOnly when internal memberships are expired or in suspended workspaces', async () => {
    const ext = await makeUser('ext-only', 'EXTERNAL_CLIENT');
    const owner = await makeUser('ext-ws-owner');
    const memberRole = await prisma.role.findFirstOrThrow({
      where: { key: SystemRoleKey.MEMBER, workspaceId: null },
    });
    const expiredWs = await prisma.workspace.create({
      data: {
        name: 'Expired WS',
        slug: `exp-ws-${crypto.randomUUID().slice(0, 6)}`,
        type: 'TEAM',
        ownerId: owner.id,
        createdBy: owner.id,
        status: 'ACTIVE',
      },
    });
    await prisma.workspaceMembership.create({
      data: {
        workspaceId: expiredWs.id,
        userId: ext.id,
        roleId: memberRole.id,
        memberType: 'EMPLOYEE',
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    const suspendedWs = await prisma.workspace.create({
      data: {
        name: 'Suspended WS',
        slug: `susp-ws-${crypto.randomUUID().slice(0, 6)}`,
        type: 'TEAM',
        ownerId: owner.id,
        createdBy: owner.id,
        status: 'SUSPENDED',
      },
    });
    await prisma.workspaceMembership.create({
      data: {
        workspaceId: suspendedWs.id,
        userId: ext.id,
        roleId: memberRole.id,
        memberType: 'EMPLOYEE',
        status: 'ACTIVE',
      },
    });

    const ctx = await userContext.getContext(ext.id, null);
    expect(ctx.isExternalClientOnly).toBe(true);
    expect(ctx.activeContext.personalWorkspaceId).toBeNull();
  });
});
