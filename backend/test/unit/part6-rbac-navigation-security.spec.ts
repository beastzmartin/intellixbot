import { ForbiddenException } from '@nestjs/common';
import { memberTypeForRole } from '../../src/modules/people/people.constants';
import {
  PermissionKey,
  PermissionScope,
  SystemRoleKey,
  WORKSPACE_ROLE_PERMISSIONS,
} from '../../src/modules/rbac/constants/permissions.constant';
import { resolveAuthorizedNavigation } from '../../src/modules/user-context/constants/navigation-registry.constant';
import { RolesService } from '../../src/modules/rbac/services/roles.service';
import { RbacSeedService } from '../../src/modules/rbac/services/rbac-seed.service';
import { TenantSecurityService } from '../../src/modules/rbac/services/tenant-security.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { UserContextService } from '../../src/modules/user-context/services/user-context.service';

describe('Part 6 — Advanced RBAC, Role Sync, Client Context & Navigation Security', () => {
  describe('memberTypeForRole & consistent classification', () => {
    it('maps HR_ADMIN, HR_EXECUTIVE, PAYROLL_MANAGER, REPORTING_MANAGER, OWNER, and custom roles accurately', () => {
      expect(memberTypeForRole('OWNER')).toBe('OWNER');
      expect(memberTypeForRole('ADMIN')).toBe('ADMIN');
      expect(memberTypeForRole('REPORTING_MANAGER')).toBe('MANAGER');
      expect(memberTypeForRole('HR_ADMIN')).toBe('EMPLOYEE');
      expect(memberTypeForRole('HR_MANAGER')).toBe('EMPLOYEE');
      expect(memberTypeForRole('HR_EXECUTIVE')).toBe('EMPLOYEE');
      expect(memberTypeForRole('PAYROLL_MANAGER')).toBe('EMPLOYEE');
      expect(memberTypeForRole('VIEWER')).toBe('VIEWER');
      expect(memberTypeForRole('GUEST')).toBe('GUEST');
      expect(memberTypeForRole('PROJECT_COLLABORATOR')).toBe('PROJECT_COLLABORATOR');
      expect(memberTypeForRole('CLIENT')).toBe('CLIENT');
      expect(memberTypeForRole('EXTERNAL_CLIENT')).toBe('EXTERNAL_CLIENT');
      expect(memberTypeForRole('CUSTOM_FINANCE_REVIEWER', false)).toBe('EMPLOYEE');
      expect(memberTypeForRole('UNKNOWN_SYSTEM_ROLE', true)).toBeNull();
    });

    it('assignRoleToMembers updates memberType and increments permissionRevision for HR_ADMIN & custom roles', async () => {
      const updateMany = jest.fn().mockResolvedValue({ count: 1 });
      const logEvent = jest.fn().mockResolvedValue(undefined);
      const invalidateAndNotify = jest.fn().mockResolvedValue(undefined);
      const txMock: any = {
        workspaceMembership: { updateMany },
      };
      const prisma: any = {
        workspace: { findUnique: jest.fn().mockResolvedValue({ id: 'ws-1', ownerId: 'owner-1' }) },
        role: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'role-hr-admin',
            key: SystemRoleKey.HR_ADMIN,
            isSystemRole: true,
            workspaceId: null,
          }),
        },
        $transaction: jest.fn(async (cb: any) => cb(txMock)),
      };
      const authz: any = {
        assertPermission: jest.fn().mockResolvedValue(undefined),
        validateDelegationCeiling: jest.fn().mockResolvedValue(undefined),
        lockActorAuthority: jest.fn().mockResolvedValue(undefined),
        invalidateAndNotify,
      };
      const svc = new RolesService(prisma, authz, { logEvent } as any);
      const res = await svc.assignRoleToMembers('owner-1', 'ws-1', 'role-hr-admin', {
        membershipIds: ['mem-viewer'],
      });

      expect(res.updatedCount).toBe(1);
      expect(updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            roleId: 'role-hr-admin',
            memberType: 'EMPLOYEE',
            accountType: null,
            permissionRevision: { increment: 1 },
          }),
        }),
      );
      expect(logEvent).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'role.assigned_bulk' }),
        txMock,
      );
      expect(invalidateAndNotify).toHaveBeenCalledWith('ws-1', undefined, 'owner-1', 'ROLE_ASSIGNED', true);
    });
  });

  describe('Atomic clone-on-write rollback in RolesService.updateWorkspaceRole', () => {
    it('rolls back cloned role and does not invalidate caches when permission persistence fails', async () => {
      const globalRole = {
        id: 'global-member',
        key: SystemRoleKey.MEMBER,
        name: 'Employee / Member',
        description: 'Default',
        scope: 'WORKSPACE',
        workspaceId: null,
        isSystemRole: true,
        isProtected: true,
        permissions: [
          {
            permissionId: 'p-ws-read',
            scope: PermissionScope.ALL,
            granted: true,
            permission: { key: PermissionKey.WORKSPACE_READ },
          },
        ],
      };
      const invalidateAndNotify = jest.fn();
      const logEvent = jest.fn();
      const txMock: any = {
        role: {
          findFirst: jest
            .fn()
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(globalRole),
          create: jest.fn().mockResolvedValue({ id: 'cloned-member-1', key: SystemRoleKey.MEMBER }),
        },
        workspaceMembership: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
        permission: {
          findMany: jest.fn().mockResolvedValue([{ id: 'p-ws-read', key: PermissionKey.WORKSPACE_READ }]),
        },
        rolePermission: {
          deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
          create: jest.fn().mockRejectedValue(new Error('DB write failure')),
        },
      };
      const prisma: any = {
        role: { findFirst: jest.fn().mockResolvedValue(globalRole) },
        permission: {
          findMany: jest.fn().mockResolvedValue([{ id: 'p-ws-read', key: PermissionKey.WORKSPACE_READ }]),
        },
        $transaction: jest.fn(async (cb: any) => cb(txMock)),
      };
      const authz: any = {
        assertPermission: jest.fn().mockResolvedValue(undefined),
        assertCanDelegatePermissions: jest.fn().mockResolvedValue(undefined),
        lockActorAuthority: jest.fn().mockResolvedValue(undefined),
        invalidateAndNotify,
      };
      const svc = new RolesService(prisma, authz, { logEvent } as any);

      await expect(
        svc.updateWorkspaceRole('owner-1', 'ws-1', 'global-member', {
          permissionConfigs: [{ key: PermissionKey.WORKSPACE_READ, scope: PermissionScope.ALL, granted: true }],
        } as any),
      ).rejects.toThrow('DB write failure');

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(invalidateAndNotify).not.toHaveBeenCalled();
      expect(logEvent).not.toHaveBeenCalled();
    });
  });

  describe('Safe Cloned System Role Synchronization (RbacSeedService)', () => {
    it('syncs non-sensitive defaults, updates unmodified scopes, blocks sensitive grants, and preserves customer removals/customizations', async () => {
      const allKeys = Array.from(
        new Set<string>([
          ...(WORKSPACE_ROLE_PERMISSIONS[SystemRoleKey.MEMBER] as string[]),
          PermissionKey.CALENDAR_VIEW,
          PermissionKey.TASK_DELETE,
          PermissionKey.BILLING_MANAGE,
          PermissionKey.HRMS_PAYROLL_APPROVE,
        ]),
      );
      const permMap = new Map(allKeys.map((k) => [k, `perm:${k}`]));
      const prevBaseline = {
        [SystemRoleKey.MEMBER]: {
          [PermissionKey.WORKSPACE_READ]: PermissionScope.ALL,
          [PermissionKey.TASK_READ]: PermissionScope.TEAM,
          [PermissionKey.TASK_UPDATE]: PermissionScope.OWN,
          [PermissionKey.TASK_CREATE]: PermissionScope.OWN,
        },
      };
      const storeSettings = new Map<string, string>([
        ['rbac.system_role_baseline.v1', JSON.stringify(prevBaseline)],
      ]);

      const clonedRolePermissions = [
        {
          id: 'rp-1',
          permissionId: 'perm:workspace.read',
          scope: PermissionScope.ALL,
          granted: true,
          permission: { key: PermissionKey.WORKSPACE_READ },
        },
        {
          id: 'rp-2',
          permissionId: 'perm:task.read',
          scope: PermissionScope.TEAM, // untouched default -> should update when default changes to DEPARTMENT
          granted: true,
          permission: { key: PermissionKey.TASK_READ },
        },
        {
          id: 'rp-3',
          permissionId: 'perm:task.update',
          scope: PermissionScope.ALL, // customer widened/customized -> must stay ALL
          granted: true,
          permission: { key: PermissionKey.TASK_UPDATE },
        },
        // note: TASK_CREATE was explicitly removed by customer -> must NOT be re-granted!
      ];

      const rpUpsert = jest.fn().mockResolvedValue({});
      const rpDeleteMany = jest.fn().mockResolvedValue({ count: 0 });
      const auditEvents: any[] = [];
      const invalidateAndNotify = jest.fn().mockResolvedValue(undefined);

      const prisma: any = {
        permission: {
          upsert: jest.fn().mockResolvedValue({}),
          findMany: jest.fn().mockResolvedValue(allKeys.map((k) => ({ key: k, id: permMap.get(k) }))),
        },
        systemSetting: {
          findUnique: jest.fn().mockImplementation(({ where }: any) =>
            Promise.resolve(storeSettings.has(where.key) ? { key: where.key, value: storeSettings.get(where.key) } : null),
          ),
          upsert: jest.fn().mockImplementation(({ where, create }: any) => {
            storeSettings.set(where.key, create.value);
            return Promise.resolve({ key: where.key, value: create.value });
          }),
        },
        role: {
          findFirst: jest.fn().mockImplementation(({ where }: any) =>
            Promise.resolve({ id: `global:${where.scope}:${where.key}` }),
          ),
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'cloned-member-ws1',
              workspaceId: 'ws-sync-1',
              key: SystemRoleKey.MEMBER,
              isSystemRole: true,
              permissions: clonedRolePermissions,
            },
          ]),
          create: jest.fn(),
        },
        rolePermission: { upsert: rpUpsert, deleteMany: rpDeleteMany },
        workspaceMembership: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        auditLog: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
      };

      const seeder = new RbacSeedService(
        prisma,
        { invalidateAndNotify } as any,
        { logEvent: jest.fn(async (ev: any) => auditEvents.push(ev)) } as any,
      );

      await seeder.seedPermissionsAndRoles({
        rolePermissions: {
          [SystemRoleKey.MEMBER]: [
            PermissionKey.WORKSPACE_READ,
            PermissionKey.TASK_READ,
            PermissionKey.TASK_UPDATE,
            PermissionKey.TASK_CREATE,
            PermissionKey.CALENDAR_VIEW, // new non-sensitive -> SHOULD sync
            PermissionKey.BILLING_MANAGE, // new sensitive -> MUST NOT sync
            PermissionKey.TASK_DELETE, // new sensitive -> MUST NOT sync
          ],
        },
        defaultScopeResolver: (_rk, pk) => {
          if (pk === PermissionKey.TASK_READ) return PermissionScope.DEPARTMENT;
          if (pk === PermissionKey.TASK_UPDATE) return PermissionScope.OWN;
          return PermissionScope.ALL;
        },
      });

      const syncedCreates = rpUpsert.mock.calls
        .filter((c) => c[0].where.roleId_permissionId.roleId === 'cloned-member-ws1')
        .map((c) => ({
          permId: c[0].where.roleId_permissionId.permissionId,
          update: c[0].update,
        }));

      // CALENDAR_VIEW added cleanly
      expect(syncedCreates.some((x) => x.permId === `perm:${PermissionKey.CALENDAR_VIEW}`)).toBe(true);
      // TASK_READ scope updated cleanly
      expect(
        syncedCreates.some(
          (x) => x.permId === `perm:${PermissionKey.TASK_READ}` && x.update.scope === PermissionScope.DEPARTMENT,
        ),
      ).toBe(true);
      // Customer customized scope TASK_UPDATE was NOT overwritten, customer removal TASK_CREATE was NOT re-added
      expect(syncedCreates.some((x) => x.permId === `perm:${PermissionKey.TASK_UPDATE}`)).toBe(false);
      expect(syncedCreates.some((x) => x.permId === `perm:${PermissionKey.TASK_CREATE}`)).toBe(false);
      // Sensitive permissions NOT auto-granted
      expect(syncedCreates.some((x) => x.permId === `perm:${PermissionKey.BILLING_MANAGE}`)).toBe(false);
      expect(syncedCreates.some((x) => x.permId === `perm:${PermissionKey.TASK_DELETE}`)).toBe(false);

      expect(auditEvents).toHaveLength(1);
      expect(auditEvents[0]).toMatchObject({
        action: 'role.system_synced',
        workspaceId: 'ws-sync-1',
        resourceId: 'cloned-member-ws1',
        newValues: expect.objectContaining({
          addedKeys: [PermissionKey.CALENDAR_VIEW],
          updatedScopeKeys: [PermissionKey.TASK_READ],
          skippedSensitiveKeys: expect.arrayContaining([PermissionKey.BILLING_MANAGE, PermissionKey.TASK_DELETE]),
        }),
      });
      expect(invalidateAndNotify).toHaveBeenCalledWith(
        'ws-sync-1',
        undefined,
        undefined,
        'SYSTEM_ROLE_SYNCED',
        true,
      );
    });
  });

  describe('TenantSecurityService, AuthorizationService & UserContextService isolation', () => {
    it('blocks EXTERNAL_CLIENT on disallowClient, PROJECT_COLLABORATOR on disallowGuest, and SUSPENDED workspaces', async () => {
      const authz: any = {
        resolveEffectivePermissionMatrix: jest.fn().mockResolvedValue({
          permissions: { [PermissionKey.WORKSPACE_READ]: { granted: true, scope: PermissionScope.ALL } },
        }),
      };
      const extClientPrisma: any = {
        workspace: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'ws-1',
            ownerId: 'owner-1',
            status: 'ACTIVE',
            type: 'ORGANIZATION',
            members: [
              { id: 'm1', status: 'ACTIVE', expiresAt: null, memberType: 'EXTERNAL_CLIENT', role: { key: 'VIEWER' } },
            ],
          }),
        },
      };
      const sec = new TenantSecurityService(extClientPrisma, authz);
      await expect(
        sec.assertActiveWorkspaceMembership('u1', 'ws-1', { disallowClient: true }),
      ).rejects.toThrow(ForbiddenException);

      const collabPrisma: any = {
        workspace: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'ws-1',
            ownerId: 'owner-1',
            status: 'ACTIVE',
            type: 'ORGANIZATION',
            members: [
              {
                id: 'm2',
                status: 'ACTIVE',
                expiresAt: null,
                memberType: 'PROJECT_COLLABORATOR',
                role: { key: 'PROJECT_COLLABORATOR' },
              },
            ],
          }),
        },
      };
      await expect(
        new TenantSecurityService(collabPrisma, authz).assertActiveWorkspaceMembership('u2', 'ws-1', {
          disallowGuest: true,
        }),
      ).rejects.toThrow(ForbiddenException);

      const suspendedPrisma: any = {
        workspace: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'ws-1',
            ownerId: 'owner-1',
            status: 'SUSPENDED',
            type: 'ORGANIZATION',
            members: [{ id: 'm3', status: 'ACTIVE', expiresAt: null, memberType: 'ADMIN', role: { key: 'ADMIN' } }],
          }),
        },
      };
      await expect(
        new TenantSecurityService(suspendedPrisma, authz).assertActiveWorkspaceMembership('owner-1', 'ws-1'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('treats EXTERNAL_CLIENT with only expired, suspended, or client memberships as isExternalClientOnly in UserContextService', async () => {
      const prisma: any = {
        user: {
          findUnique: jest.fn().mockResolvedValue({ id: 'ext-1', accountType: 'EXTERNAL_CLIENT' }),
        },
        workspaceMembership: {
          // Prisma filter excludes expired/suspended/client memberships -> returns empty
          findMany: jest.fn().mockResolvedValue([]),
        },
        workspace: {
          count: jest.fn().mockResolvedValue(0),
        },
      };
      const svc = new UserContextService(prisma, {} as any, {} as any);
      expect(await (svc as any).computeExternalClientOnly('ext-1', 'EXTERNAL_CLIENT')).toBe(true);

      // When belonging to an org whose organizationMembership is SUSPENDED -> still external-client-only
      prisma.workspaceMembership.findMany.mockResolvedValue([
        { workspace: { organizationId: 'org-susp', ownerId: 'other', organization: { ownerId: 'other' } } },
      ]);
      prisma.organizationMembership = {
        findMany: jest.fn().mockResolvedValue([{ organizationId: 'org-susp', status: 'SUSPENDED' }]),
      };
      expect(await (svc as any).computeExternalClientOnly('ext-1', 'EXTERNAL_CLIENT')).toBe(true);

      // When active org + active internal membership -> NOT external-client-only
      prisma.organizationMembership.findMany.mockResolvedValue([{ organizationId: 'org-susp', status: 'ACTIVE' }]);
      expect(await (svc as any).computeExternalClientOnly('ext-1', 'EXTERNAL_CLIENT')).toBe(false);
    });

    it('returns an empty matrix for SUSPENDED workspaces except the owner\'s billing access (DEC-496)', async () => {
      const prisma: any = {
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ws-susp',
            ownerId: 'owner-1',
            status: 'SUSPENDED',
            type: 'TEAM',
            members: [],
          }),
        },
      };
      const authz = new AuthorizationService(prisma);
      const matrix = await authz.resolveEffectivePermissionMatrix('owner-1', 'ws-susp');
      expect(matrix.workspaceStatus).toBe('SUSPENDED');
      expect(matrix.isOwner).toBe(false);
      // The owner can still see and pay the bill, nothing else
      expect(Object.keys(matrix.permissions).sort()).toEqual(['billing.manage', 'billing.view', 'settings.security', 'workspace.read']);
      expect(Object.values(matrix.permissions).every((p: any) => p.granted && p.source === 'OWNER')).toBe(true);
      const other = await new AuthorizationService(prisma).resolveEffectivePermissionMatrix('member-1', 'ws-susp');
      expect(other.permissions).toEqual({});
    });
  });

  describe('Navigation Authorization (personal-analytics, notifications, workload, location, collaborators)', () => {
    const base = {
      workspaceType: 'ORGANIZATION',
      isOwner: false,
      memberType: 'EMPLOYEE',
      roleKey: 'MEMBER',
      enabledModules: ['tasks', 'projects', 'calendar', 'notifications'],
    };

    it('gates personal-analytics by tasks module, task.read/analytics.read, and excludes GUEST/PROJECT_COLLABORATOR/CLIENT', () => {
      const ok = resolveAuthorizedNavigation({
        ...base,
        effectivePermissions: ['workspace.read', 'task.read', 'notifications.view'],
      });
      expect(ok.items.some((i) => i.id === 'personal-analytics')).toBe(true);

      const noTaskPerm = resolveAuthorizedNavigation({
        ...base,
        effectivePermissions: ['workspace.read', 'notifications.view'],
      });
      expect(noTaskPerm.items.some((i) => i.id === 'personal-analytics')).toBe(false);

      const tasksDisabled = resolveAuthorizedNavigation({
        ...base,
        enabledModules: ['projects'],
        effectivePermissions: ['workspace.read', 'task.read'],
      });
      expect(tasksDisabled.items.some((i) => i.id === 'personal-analytics')).toBe(false);

      for (const mType of ['GUEST', 'PROJECT_COLLABORATOR', 'CLIENT', 'EXTERNAL_CLIENT']) {
        const restricted = resolveAuthorizedNavigation({
          ...base,
          memberType: mType,
          roleKey: mType,
          effectivePermissions: ['workspace.read', 'task.read', 'project.read', 'notifications.view'],
        });
        expect(restricted.items.some((i) => i.id === 'personal-analytics')).toBe(false);
        expect(restricted.items.some((i) => i.id === 'workload')).toBe(false);
        expect(restricted.items.some((i) => i.id === 'today')).toBe(false);
        expect(restricted.items.some((i) => i.id === 'upcoming')).toBe(false);
        expect(restricted.items.some((i) => i.id === 'inbox')).toBe(false);
      }
    });

    it('gates notifications by notifications.view / notifications.manage and workload by tasks module', () => {
      const guest = resolveAuthorizedNavigation({
        ...base,
        memberType: 'GUEST',
        roleKey: 'GUEST',
        effectivePermissions: ['workspace.read', 'project.read', 'task.read'],
      });
      expect(guest.items.some((i) => i.id === 'notifications')).toBe(false);

      const collab = resolveAuthorizedNavigation({
        ...base,
        memberType: 'PROJECT_COLLABORATOR',
        roleKey: 'PROJECT_COLLABORATOR',
        effectivePermissions: ['workspace.read', 'project.read', 'task.read', 'notifications.view'],
      });
      expect(collab.items.some((i) => i.id === 'notifications')).toBe(true);
      expect(collab.items.some((i) => i.id === 'projects')).toBe(true);

      const workloadDisabledMod = resolveAuthorizedNavigation({
        ...base,
        enabledModules: ['projects'],
        effectivePermissions: ['workspace.read', 'workload.read'],
      });
      expect(workloadDisabledMod.items.some((i) => i.id === 'workload')).toBe(false);

      const locationOff = resolveAuthorizedNavigation({
        ...base,
        effectivePermissions: ['workspace.read', 'location_intel.live_view'],
        locationIntelAvailable: false,
      });
      expect(locationOff.items.some((i) => i.id === 'location-intelligence')).toBe(false);
    });
  });
});
