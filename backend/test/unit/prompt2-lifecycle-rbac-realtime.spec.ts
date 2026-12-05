import { ForbiddenException } from '@nestjs/common';
import {
  OWNER_ONLY_PERMISSIONS,
  PermissionKey,
  PermissionScope,
  SystemRoleKey,
} from '../../src/modules/rbac/constants/permissions.constant';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { SubscriptionService, parseSocketChannel, toWorkspaceQualifiedRoom } from '../../src/modules/realtime/services/subscription.service';
import { RealtimeGateway } from '../../src/modules/realtime/gateways/realtime.gateway';
import { fieldViewer, mayEdit, mayView } from '../../src/modules/custom-fields/custom-field-visibility';

describe('Prompt 2 — Org Inheritance Matrix, Custom Field Visibility, Distributed Cache Invalidation & Realtime Rooms', () => {
  describe('1. Explicit Org Inheritance Matrix & Owner-Only Invariant (HIER-008)', () => {
    it('grants non-member Org Owner only documented org-management caps, never OWNER_ONLY or domain data, and blocks PRIVATE workspaces', async () => {
      const makePrisma = (visibility: string) =>
        ({
          workspace: {
            findUnique: jest.fn().mockResolvedValue({
              id: 'ws_other',
              ownerId: 'ws_owner_1',
              organizationId: 'org_1',
              type: 'ORGANIZATION',
              visibility,
              status: 'ACTIVE',
              members: [],
            }),
          },
          organization: {
            findUnique: jest.fn().mockResolvedValue({
              id: 'org_1',
              ownerId: 'org_owner_1',
              status: 'ACTIVE',
              deletedAt: null,
              members: [],
            }),
          },
        }) as any;

      const authzPublic = new AuthorizationService(makePrisma('ORGANIZATION'));
      expect(
        await authzPublic.can('org_owner_1', PermissionKey.WORKSPACE_UPDATE, { workspaceId: 'ws_other' }),
      ).toBe(true);
      expect(
        await authzPublic.can('org_owner_1', PermissionKey.WORKSPACE_MEMBERS_READ, { workspaceId: 'ws_other' }),
      ).toBe(true);
      // Owner-only actions remain restricted to workspace.ownerId
      expect(
        await authzPublic.can('org_owner_1', PermissionKey.WORKSPACE_DELETE, { workspaceId: 'ws_other' }),
      ).toBe(false);
      expect(
        await authzPublic.can('org_owner_1', PermissionKey.WORKSPACE_TRANSFER_OWNERSHIP, { workspaceId: 'ws_other' }),
      ).toBe(false);
      // Workspace domain data requires explicit workspace membership
      expect(
        await authzPublic.can('org_owner_1', PermissionKey.TASK_READ, { workspaceId: 'ws_other' }),
      ).toBe(false);
      expect(
        await authzPublic.can('org_owner_1', PermissionKey.EMPLOYEES_VIEW, { workspaceId: 'ws_other' }),
      ).toBe(false);

      const authzPrivate = new AuthorizationService(makePrisma('PRIVATE'));
      expect(
        await authzPrivate.can('org_owner_1', PermissionKey.WORKSPACE_UPDATE, { workspaceId: 'ws_other' }),
      ).toBe(false);
      const privMatrix = await authzPrivate.resolveEffectivePermissionMatrix('org_owner_1', 'ws_other');
      expect(privMatrix.permissions[PermissionKey.WORKSPACE_UPDATE]).toBeUndefined();
    });

    it('blocks inactive workspace members, suspended orgs, and inactive org members from falling back to ORG_INHERITED', async () => {
      const suspendedWsMemPrisma = {
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ws_1',
            ownerId: 'ws_owner',
            organizationId: 'org_1',
            type: 'ORGANIZATION',
            visibility: 'ORGANIZATION',
            status: 'ACTIVE',
            members: [
              {
                userId: 'org_admin_suspended_here',
                status: 'SUSPENDED',
                role: { key: 'ADMIN', permissions: [{ granted: true, scope: 'ALL', permission: { key: 'workspace.update' } }] },
                permissionOverrides: [],
              },
            ],
          }),
        },
        organization: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'org_1',
            ownerId: 'org_owner',
            status: 'ACTIVE',
            deletedAt: null,
            members: [
              {
                userId: 'org_admin_suspended_here',
                status: 'ACTIVE',
                role: { key: 'ADMIN', permissions: [{ granted: true, scope: 'ALL', permission: { key: 'workspace.update' } }] },
              },
            ],
          }),
        },
      } as any;

      const authz = new AuthorizationService(suspendedWsMemPrisma);
      expect(
        await authz.can('org_admin_suspended_here', PermissionKey.WORKSPACE_UPDATE, { workspaceId: 'ws_1' }),
      ).toBe(false);

      // Suspended organization blocks even active workspace members
      suspendedWsMemPrisma.workspace.findUnique.mockResolvedValue({
        id: 'ws_1',
        ownerId: 'ws_owner',
        organizationId: 'org_1',
        type: 'ORGANIZATION',
        visibility: 'ORGANIZATION',
        status: 'ACTIVE',
        members: [
          {
            userId: 'active_member',
            status: 'ACTIVE',
            role: { key: 'MEMBER', permissions: [{ granted: true, scope: 'ALL', permission: { key: 'task.read' } }] },
            permissionOverrides: [],
          },
        ],
      });
      suspendedWsMemPrisma.organization.findUnique.mockResolvedValue({
        id: 'org_1',
        ownerId: 'org_owner',
        status: 'SUSPENDED',
        deletedAt: null,
        members: [{ userId: 'active_member', status: 'ACTIVE', role: { key: 'MEMBER', permissions: [] } }],
      });
      expect(
        await authz.can('active_member', PermissionKey.TASK_READ, { workspaceId: 'ws_1' }),
      ).toBe(false);
    });

    it('denies custom field view/edit for non-member Org Owners/Admins even when viewRoleKeys is empty', async () => {
      const prisma = {
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            ownerId: 'ws_owner',
            members: [],
          }),
        },
      } as any;
      const viewer = await fieldViewer(prisma, 'org_admin_non_member', 'ws_1');
      expect(viewer.isOwner).toBe(false);
      expect(viewer.hasMembership).toBe(false);
      expect(mayView(viewer, { visibility: 'INTERNAL', viewRoleKeys: '[]' })).toBe(false);
      expect(mayEdit(viewer, { visibility: 'INTERNAL', viewRoleKeys: '[]', editRoleKeys: '[]' })).toBe(false);

      // Workspace owner retains full custom field visibility
      const ownerViewer = await fieldViewer(prisma, 'ws_owner', 'ws_1');
      expect(ownerViewer.isOwner).toBe(true);
      expect(mayView(ownerViewer, { visibility: 'INTERNAL', viewRoleKeys: '[]' })).toBe(true);
    });
  });

  describe('2. Multi-Instance Cache Invalidation via Redis PubSub & Version Stamps (HIER-012)', () => {
    it('invalidates secCtxCache & matrixCache on a sibling AuthorizationService instance immediately', async () => {
      const counters = new Map<string, number>();
      const listeners: Array<(ch: string, payload: string) => void> = [];
      const makeRedisService = () => {
        const client: any = {
          status: 'ready',
          duplicate: () => ({
            on: jest.fn((ev: string, cb: any) => {
              if (ev === 'message') listeners.push(cb);
            }),
            subscribe: jest.fn().mockResolvedValue(1),
            quit: jest.fn().mockResolvedValue('OK'),
          }),
          mget: jest.fn(async (...keys: string[]) => keys.map((k) => String(counters.get(k) || 0))),
          incr: jest.fn(async (k: string) => {
            const next = (counters.get(k) || 0) + 1;
            counters.set(k, next);
            return next;
          }),
          publish: jest.fn(async (ch: string, payload: string) => {
            listeners.forEach((cb) => cb(ch, payload));
            return listeners.length;
          }),
        };
        return {
          isReady: () => true,
          getClient: () => client,
        } as any;
      };

      const prismaA: any = {
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ws_1',
            ownerId: 'owner_1',
            status: 'ACTIVE',
            type: 'TEAM',
            members: [
              {
                id: 'm1',
                userId: 'u_target',
                status: 'ACTIVE',
                role: {
                  id: 'r1',
                  key: SystemRoleKey.MANAGER,
                  name: 'Manager',
                  isSystemRole: true,
                  permissions: [{ granted: true, scope: PermissionScope.ALL, permission: { key: PermissionKey.TASK_READ } }],
                },
                permissionOverrides: [],
              },
            ],
          }),
        },
        organization: { findUnique: jest.fn().mockResolvedValue(null) },
        workspaceMembership: { findFirst: jest.fn().mockResolvedValue(null), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      };

      const prismaB: any = {
        ...prismaA,
        workspace: {
          findUnique: jest.fn()
            .mockResolvedValueOnce(await prismaA.workspace.findUnique())
            .mockResolvedValueOnce({
              id: 'ws_1',
              ownerId: 'owner_1',
              status: 'ACTIVE',
              type: 'TEAM',
              members: [
                {
                  id: 'm1',
                  userId: 'u_target',
                  status: 'SUSPENDED',
                  role: { id: 'r1', key: SystemRoleKey.MANAGER, name: 'Manager', isSystemRole: true, permissions: [] },
                  permissionOverrides: [],
                },
              ],
            }),
        },
      };

      const instA = new AuthorizationService(prismaA, undefined, undefined, undefined, undefined, makeRedisService());
      const instB = new AuthorizationService(prismaB, undefined, undefined, undefined, undefined, makeRedisService());
      instA.onModuleInit();
      instB.onModuleInit();

      // Instance B warms BOTH matrixCache and secCtxCache while user is ACTIVE
      const beforeCtx = await instB.resolveUserSecurityContext('u_target', 'ws_1');
      expect(beforeCtx.effectivePermissions).toContain(PermissionKey.TASK_READ);

      // Instance A commits suspension & broadcasts invalidation
      await instA.invalidateAndNotify('ws_1', 'u_target', 'admin_1', 'MEMBERSHIP_SUSPENDED', true);

      // Instance B must immediately recompute and deny
      const afterCtx = await instB.resolveUserSecurityContext('u_target', 'ws_1');
      expect(afterCtx.effectivePermissions).toEqual([]);

      await instA.onModuleDestroy();
      await instB.onModuleDestroy();
    });
  });

  describe('3. Workspace-Qualified Socket.IO Subscription, Partial Eviction & Multi-Device Safety (HIER-013)', () => {
    it('qualifies rooms by workspace and isolates eviction across workspaces & revoked projects', async () => {
      expect(toWorkspaceQualifiedRoom('ws_A', 'task', 't1')).toBe('ws:ws_A:task:t1');
      expect(parseSocketChannel('task:t1')).toEqual({ scope: 'task', id: 't1', workspaceIdHint: null });
      expect(parseSocketChannel('ws:ws_A:task:t1')).toEqual({ workspaceIdHint: 'ws_A', scope: 'task', id: 't1' });

      const projectMembership = new Set(['proj_1', 'proj_2']);
      const prisma: any = {
        workspace: {
          findUnique: jest.fn(async ({ where }: any) => ({
            id: where.id,
            ownerId: 'owner',
            organizationId: null,
            type: 'TEAM',
            status: 'ACTIVE',
            deletedAt: null,
          })),
        },
        workspaceMembership: {
          findUnique: jest.fn(async () => ({ userId: 'u1', status: 'ACTIVE', expiresAt: null })),
        },
        organization: { findUnique: jest.fn().mockResolvedValue(null) },
        project: {
          findUnique: jest.fn(async ({ where }: any) => ({
            id: where.id,
            workspaceId: where.id === 'proj_B' ? 'ws_B' : 'ws_A',
            deletedAt: null,
          })),
        },
        task: {
          findUnique: jest.fn(async ({ where }: any) => {
            if (where.id === 't_denied') {
              return {
                id: 't_denied',
                workspaceId: 'ws_A',
                projectId: null,
                createdBy: 'other',
                ownerId: 'other',
                departmentId: null,
                deletedAt: null,
                assignments: [],
                watchers: [],
                departments: [],
                parentTask: null,
              };
            }
            const proj = where.id === 't_B' ? 'proj_B' : 'proj_1';
            const ws = where.id === 't_B' ? 'ws_B' : 'ws_A';
            return {
              id: where.id,
              workspaceId: ws,
              projectId: proj,
              createdBy: 'u1',
              ownerId: 'u1',
              departmentId: null,
              deletedAt: null,
              assignments: [{ userId: 'u1' }],
              watchers: [],
              departments: [],
              parentTask: null,
            };
          }),
        },
        department: {
          findUnique: jest.fn(async ({ where }: any) => ({
            id: where.id,
            workspaceId: 'ws_A',
            deletedAt: null,
            status: 'ACTIVE',
          })),
        },
        departmentMember: { findMany: jest.fn().mockResolvedValue([]) },
        employee: { findFirst: jest.fn().mockResolvedValue(null) },
      };

      const projectAccess: any = {
        assertProjectAction: jest.fn(async (_uid: string, pid: string) => {
          if (pid === 'proj_B' || projectMembership.has(pid)) return { canView: true };
          throw new ForbiddenException('PROJECT_ACCESS_DENIED');
        }),
        getAccessibleProjectIds: jest.fn(async (_uid: string, wsId: string) =>
          wsId === 'ws_B' ? ['proj_B'] : Array.from(projectMembership),
        ),
      };

      const authz: any = {
        can: jest.fn().mockResolvedValue(true),
        assertPermission: jest.fn(async (uid: string, key: string, ctx: any) => {
          const ok = await authz.can(uid, key, ctx);
          if (!ok) throw new ForbiddenException('DENIED');
        }),
        getEffectiveScope: jest.fn(async (_uid: string, key: string) =>
          key === PermissionKey.DEPARTMENT_VIEW ? PermissionScope.DEPARTMENT : PermissionScope.ALL,
        ),
        resolveEffectivePermissionMatrix: jest.fn().mockResolvedValue({ permissions: { [PermissionKey.TASK_READ]: { granted: true, scope: PermissionScope.ALL } } }),
      };

      const subService = new SubscriptionService(prisma, projectAccess, undefined, authz);

      // Denies non-project task without TASK_READ access (or wrong workspace hint)
      authz.can.mockResolvedValueOnce(false);
      await expect(subService.authorizeSubscriptionDetailed('u1', 'task:t_denied')).rejects.toThrow(
        ForbiddenException,
      );
      await expect(subService.authorizeSubscriptionDetailed('u1', 'ws:ws_B:task:t_1')).rejects.toThrow(
        ForbiddenException,
      );
      // Denies department if user has DEPARTMENT scope and is not a member of dept_unowned
      await expect(subService.authorizeSubscriptionDetailed('u1', 'department:dept_unowned')).rejects.toThrow(
        ForbiddenException,
      );

      // Allowed subscription returns workspace-qualified server room
      const sub = await subService.authorizeSubscriptionDetailed('u1', 'task:t_1');
      expect(sub.roomName).toBe('ws:ws_A:task:t_1');

      // Multi-device sockets with both ws_A and ws_B rooms
      const makeSocket = (initialRooms: string[]) => {
        const rooms = new Set<string>(initialRooms);
        return {
          rooms,
          data: { user: { id: 'u1' } },
          leave: jest.fn((r: string) => rooms.delete(r)),
          emit: jest.fn(),
        };
      };
      const dev1 = makeSocket([
        'user:u1',
        'workspace:ws_A',
        'ws:ws_A:project:proj_1',
        'ws:ws_A:project:proj_2',
        'ws:ws_A:task:t_1',
        'workspace:ws_B',
        'ws:ws_B:project:proj_B',
        'ws:ws_B:task:t_B',
      ]);
      const dev2 = makeSocket([
        'user:u1',
        'ws:ws_A:project:proj_1',
        'ws:ws_B:project:proj_B',
      ]);

      const emittedRooms: Array<{ room: string; event: string; payload: any }> = [];
      const fakeServer: any = {
        in: jest.fn(() => ({ fetchSockets: jest.fn().mockResolvedValue([dev1, dev2]) })),
        to: jest.fn((room: string) => ({
          emit: (event: string, payload: any) => emittedRooms.push({ room, event, payload }),
        })),
      };

      const outbox: any = { subscribe: jest.fn() };
      const gateway = new RealtimeGateway(
        {} as any,
        { get: () => 'secret' } as any,
        subService,
        { removeTaskViewer: jest.fn(), clearTyping: jest.fn() } as any,
        outbox,
        prisma,
      );
      gateway.server = fakeServer;

      // 1) Restricted/private task event NEVER leaks to bare `task:t_1` or `workspace:ws_A`
      (gateway as any).routeDomainEvent({
        eventId: 'evt_1',
        eventType: 'task.updated',
        eventVersion: 1,
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws_A',
        resourceType: 'task',
        resourceId: 't_1',
        resourceVersion: 1,
        correlationId: 'c1',
        data: { visibility: 'PRIVATE', title: 'Top Secret' },
      });
      expect(emittedRooms.map((e) => e.room)).toEqual(['ws:ws_A:task:t_1']);

      // 2) Partial revocation: remove proj_1 -> ONLY proj_1 + task t_1 in ws_A are evicted across BOTH devices;
      //    proj_2 in ws_A and ALL ws_B rooms remain subscribed!
      projectMembership.delete('proj_1');
      await gateway.reauthorizeUserWorkspaceSubscriptions('u1', 'ws_A', 'PROJECT_ACCESS_REVOKED');
      expect(dev1.rooms.has('ws:ws_A:project:proj_1')).toBe(false);
      expect(dev1.rooms.has('ws:ws_A:task:t_1')).toBe(false);
      expect(dev2.rooms.has('ws:ws_A:project:proj_1')).toBe(false);
      expect(dev1.rooms.has('ws:ws_A:project:proj_2')).toBe(true);
      expect(dev1.rooms.has('workspace:ws_B')).toBe(true);
      expect(dev1.rooms.has('ws:ws_B:task:t_B')).toBe(true);
      expect(dev2.rooms.has('ws:ws_B:project:proj_B')).toBe(true);

      // 3) Full workspace revocation on ws_A keeps ws_B live on both devices
      await gateway.revokeUserWorkspaceSubscriptions('u1', 'ws_A', 'MEMBERSHIP_SUSPENDED');
      expect(dev1.rooms.has('workspace:ws_A')).toBe(false);
      expect(dev1.rooms.has('ws:ws_A:project:proj_2')).toBe(false);
      expect(dev1.rooms.has('workspace:ws_B')).toBe(true);
      expect(dev1.rooms.has('ws:ws_B:project:proj_B')).toBe(true);
      expect(dev2.rooms.has('ws:ws_B:project:proj_B')).toBe(true);
    });
  });

  it('keeps OWNER_ONLY_PERMISSIONS strictly protected', () => {
    expect(OWNER_ONLY_PERMISSIONS).toContain(PermissionKey.WORKSPACE_DELETE);
    expect(OWNER_ONLY_PERMISSIONS).toContain(PermissionKey.WORKSPACE_TRANSFER_OWNERSHIP);
    expect(OWNER_ONLY_PERMISSIONS).toContain(PermissionKey.ORGANIZATION_DELETE);
    expect(OWNER_ONLY_PERMISSIONS).toContain(PermissionKey.ORGANIZATION_TRANSFER_OWNERSHIP);
  });
});
