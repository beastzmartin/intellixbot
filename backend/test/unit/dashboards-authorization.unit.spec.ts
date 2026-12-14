import { ForbiddenException } from '@nestjs/common';
import { DashboardsService } from '../../src/modules/dashboards/services/dashboards.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';

describe('DashboardsService Authorization & Personal vs Shared Isolation', () => {
  const buildService = (opts: { perms: Set<string>; isGuest?: boolean; isExternalClientOnly?: boolean }) => {
    const prisma: any = {
      dashboard: {
        create: jest.fn(async ({ data }: any) => ({ id: 'dash-1', ...data })),
        findMany: jest.fn(async () => []),
        findUnique: jest.fn(async ({ where }: any) => {
          if (where.id === 'shared-1') {
            return { id: 'shared-1', workspaceId: 'ws-1', ownerId: 'user-1', visibility: 'WORKSPACE', scopeType: 'WORKSPACE' };
          }
          if (where.id === 'private-1') {
            return { id: 'private-1', workspaceId: 'ws-1', ownerId: 'user-1', visibility: 'PRIVATE', scopeType: 'PERSONAL' };
          }
          return null;
        }),
        update: jest.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
        delete: jest.fn(async () => ({ id: 'deleted' })),
      },
      dashboardWidget: {
        create: jest.fn(async ({ data }: any) => ({ id: 'w-1', ...data })),
      },
    };

    const authz: any = {
      can: jest.fn(async (_uid: string, key: string) => opts.perms.has(key)),
      assertPermission: jest.fn(async (_uid: string, key: string) => {
        if (!opts.perms.has(key)) {
          throw new ForbiddenException(`Missing permission: ${key}`);
        }
      }),
      resolveUserSecurityContext: jest.fn(async () => ({
        workspaceId: 'ws-1',
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        guestAccess: { isGuest: Boolean(opts.isGuest) },
        isExternalClientOnly: Boolean(opts.isExternalClientOnly),
        effectivePermissions: Array.from(opts.perms),
      })),
    };

    return { service: new DashboardsService(prisma, authz), prisma, authz };
  };

  it('denies shared WORKSPACE dashboard creation and default flags without dashboard.manage', async () => {
    const { service, prisma } = buildService({ perms: new Set([PermissionKey.DASHBOARD_VIEW, PermissionKey.WORKSPACE_READ]) });

    await expect(
      service.createDashboard('user-1', 'ws-1', { name: 'Main Executive Dashboard', visibility: 'WORKSPACE' } as any),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.createDashboard('user-1', 'ws-1', { name: 'Sneaky Default', visibility: 'PRIVATE', scopeType: 'PERSONAL', isDefault: true } as any),
    ).rejects.toThrow(ForbiddenException);

    expect(prisma.dashboard.create).not.toHaveBeenCalled();
  });

  it('allows member with dashboard.view to create & update own PRIVATE dashboard without dashboard.manage', async () => {
    const { service, prisma } = buildService({ perms: new Set([PermissionKey.DASHBOARD_VIEW]) });

    const created = await service.createDashboard('user-1', 'ws-1', {
      name: 'My Personal Focus',
      visibility: 'PRIVATE',
      scopeType: 'PERSONAL',
    } as any);
    expect(created.visibility).toBe('PRIVATE');
    expect(created.scopeType).toBe('PERSONAL');
    expect(created.isDefault).toBe(false);

    await service.updateDashboard('user-1', 'private-1', { name: 'Updated Focus' } as any);
    expect(prisma.dashboard.update).toHaveBeenCalledTimes(1);

    // Even owner of a PRIVATE dashboard cannot promote it to WORKSPACE without dashboard.manage
    await expect(
      service.updateDashboard('user-1', 'private-1', { visibility: 'WORKSPACE' } as any),
    ).rejects.toThrow(ForbiddenException);
  });

  it('blocks mutating shared dashboards or widgets without dashboard.manage even if ownerId matches', async () => {
    const { service, prisma } = buildService({ perms: new Set([PermissionKey.DASHBOARD_VIEW, PermissionKey.WORKSPACE_UPDATE]) });

    await expect(
      service.updateDashboard('user-1', 'shared-1', { name: 'Hijacked' } as any),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.addWidget('user-1', 'shared-1', { title: 'KPI', widgetType: 'KPI_CARD' } as any),
    ).rejects.toThrow(ForbiddenException);

    await expect(service.deleteDashboard('user-1', 'shared-1')).rejects.toThrow(ForbiddenException);
    expect(prisma.dashboard.update).not.toHaveBeenCalled();
    expect(prisma.dashboardWidget.create).not.toHaveBeenCalled();
    expect(prisma.dashboard.delete).not.toHaveBeenCalled();
  });

  it('allows dashboard.manage user to create and manage shared WORKSPACE dashboards, while protecting other users PRIVATE dashboards', async () => {
    const { service, prisma } = buildService({ perms: new Set([PermissionKey.DASHBOARD_VIEW, PermissionKey.DASHBOARD_MANAGE]) });

    const shared = await service.createDashboard('admin-1', 'ws-1', {
      name: 'Executive KPIs',
      visibility: 'WORKSPACE',
      isDefault: true,
    } as any);
    expect(shared.visibility).toBe('WORKSPACE');

    await service.addWidget('admin-1', 'shared-1', { title: 'Tasks KPI', widgetType: 'KPI_CARD' } as any);
    expect(prisma.dashboardWidget.create).toHaveBeenCalledTimes(1);

    // Another admin still cannot mutate user-1's PRIVATE dashboard
    await expect(
      service.deleteDashboard('admin-1', 'private-1'),
    ).rejects.toThrow(ForbiddenException);
  });
});
