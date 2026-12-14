import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  resolveDashboardsForContext,
  ResolvedDashboardContext,
} from '../constants/dashboard-registry.constant';
import {
  CreateDashboardDto,
  UpdateDashboardDto,
  CreateWidgetDto,
  UpdateWidgetDto,
} from '../dto/dashboard.dto';

@Injectable()
export class DashboardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
  ) {}

  async resolveWorkspaceDashboards(
    userId: string,
    workspaceId: string,
    requestedView?: string,
  ): Promise<ResolvedDashboardContext> {
    const secCtx = await this.authz.resolveUserSecurityContext(userId, workspaceId);

    let savedPreferred: string | null = null;
    if (requestedView) {
      savedPreferred = requestedView;
    } else if (typeof (this.prisma as any).userWorkspaceState?.findUnique === 'function') {
      const state = await (this.prisma as any).userWorkspaceState
        .findUnique({ where: { userId_workspaceId: { userId, workspaceId } } })
        .catch(() => null);
      savedPreferred = state?.preferredDashboard || null;
    }

    return resolveDashboardsForContext(
      {
        workspaceId: secCtx.workspaceId,
        workspaceType: secCtx.workspaceType,
        isOwner: secCtx.isOwner,
        membershipStatus: secCtx.membershipStatus,
        memberType: secCtx.memberType,
        roleKey: secCtx.role?.key || null,
        enabledModules: secCtx.enabledModules,
        memberModuleAccess: secCtx.memberModuleAccess,
        effectivePermissions: secCtx.effectivePermissions,
        permissionScopes: secCtx.permissionScopes,
        departmentIds: secCtx.departmentIds,
        managedDepartmentIds: secCtx.managedDepartmentIds,
        managedTeamScope: secCtx.managedTeamScope,
        projectAccess: secCtx.projectAccess,
        clientAccess: secCtx.clientAccess,
      },
      savedPreferred,
    );
  }

  private isSharedDashboardTarget(visibility?: string | null, scopeType?: string | null, isDefault?: boolean): boolean {
    const vis = (visibility || 'WORKSPACE').toUpperCase();
    const scope = (scopeType || 'WORKSPACE').toUpperCase();
    return vis !== 'PRIVATE' || scope !== 'PERSONAL' || Boolean(isDefault);
  }

  private async assertCanReadDashboards(userId: string, workspaceId: string) {
    const canManage = await this.authz.can(userId, PermissionKey.DASHBOARD_MANAGE, { workspaceId });
    if (!canManage) {
      await this.authz.assertPermission(userId, PermissionKey.DASHBOARD_VIEW, { workspaceId });
    }
    const secCtx = await this.authz.resolveUserSecurityContext(userId, workspaceId);
    if (
      secCtx.guestAccess?.isGuest ||
      secCtx.accessRestrictions?.isClient ||
      ['CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(String(secCtx.memberType || '').toUpperCase())
    ) {
      throw new ForbiddenException({
        code: 'DASHBOARD_FORBIDDEN',
        message: 'Custom dashboards are not available for guest or external client accounts.',
      });
    }
    return { secCtx, canManage };
  }

  private async assertCanMutateDashboard(
    userId: string,
    dashboard: { workspaceId: string; ownerId: string; visibility: string; scopeType?: string | null },
    nextDto?: { visibility?: string; isDefault?: boolean },
  ) {
    const currentIsShared = (dashboard.visibility || 'WORKSPACE').toUpperCase() !== 'PRIVATE';
    const nextIsShared =
      (nextDto?.visibility && nextDto.visibility.toUpperCase() !== 'PRIVATE') ||
      Boolean(nextDto?.isDefault);

    if (currentIsShared || nextIsShared) {
      await this.authz.assertPermission(userId, PermissionKey.DASHBOARD_MANAGE, {
        workspaceId: dashboard.workspaceId,
      });
      return;
    }

    // Personal (PRIVATE) dashboard: strictly owner-only within active membership + dashboard read/manage
    await this.assertCanReadDashboards(userId, dashboard.workspaceId);
    if (dashboard.ownerId !== userId) {
      throw new ForbiddenException({
        code: 'DASHBOARD_PRIVATE',
        message: 'Only the owner of a personal dashboard can modify it.',
      });
    }
  }

  async createDashboard(userId: string, workspaceId: string, dto: CreateDashboardDto) {
    const ws = await this.prisma.workspace
      ?.findUnique?.({ where: { id: workspaceId }, select: { type: true } })
      .catch(() => null);
    const isPersonal = (ws?.type || '').toUpperCase() === 'PERSONAL';

    if (
      isPersonal &&
      (dto.visibility?.toUpperCase() === 'WORKSPACE' || dto.scopeType?.toUpperCase() === 'WORKSPACE')
    ) {
      throw new ForbiddenException({
        code: 'SHARED_DASHBOARD_FORBIDDEN_IN_PERSONAL',
        message: 'Personal workspaces only support private personal dashboards.',
      });
    }

    const requestedVisibility = isPersonal
      ? 'PRIVATE'
      : (dto.visibility || 'PRIVATE').toUpperCase();
    const requestedScopeType = isPersonal
      ? 'PERSONAL'
      : dto.scopeType || (requestedVisibility === 'PRIVATE' ? 'PERSONAL' : 'WORKSPACE');
    const isSharedTarget =
      !isPersonal &&
      this.isSharedDashboardTarget(requestedVisibility, requestedScopeType, dto.isDefault);

    if (isSharedTarget) {
      await this.authz.assertPermission(userId, PermissionKey.DASHBOARD_MANAGE, { workspaceId });
    } else {
      await this.assertCanReadDashboards(userId, workspaceId);
    }

    return this.prisma.dashboard.create({
      data: {
        workspaceId,
        ownerId: userId,
        name: dto.name,
        description: dto.description || null,
        scopeType: requestedScopeType,
        scopeId: dto.scopeId || null,
        visibility: requestedVisibility,
        isDefault: isSharedTarget ? Boolean(dto.isDefault) : false,
      },
    });
  }

  async listDashboards(userId: string, workspaceId: string) {
    await this.assertCanReadDashboards(userId, workspaceId);

    return this.prisma.dashboard.findMany({
      where: {
        workspaceId,
        OR: [{ visibility: 'WORKSPACE' }, { ownerId: userId }],
      },
      include: {
        owner: { select: { id: true, displayName: true } },
        widgets: { select: { id: true, widgetType: true, title: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getDashboard(userId: string, dashboardId: string) {
    const dashboard = await this.prisma.dashboard.findUnique({
      where: { id: dashboardId },
      include: {
        owner: { select: { id: true, displayName: true, avatarUrl: true } },
        widgets: { orderBy: { sortOrder: 'asc' } },
      },
    });

    if (!dashboard) {
      throw new NotFoundException({ code: 'DASHBOARD_NOT_FOUND', message: 'Dashboard not found.' });
    }

    await this.assertCanReadDashboards(userId, dashboard.workspaceId);

    if (dashboard.visibility === 'PRIVATE' && dashboard.ownerId !== userId) {
      throw new ForbiddenException({ code: 'DASHBOARD_PRIVATE', message: 'Private dashboard.' });
    }

    return {
      ...dashboard,
      widgets: dashboard.widgets.map((w) => ({
        ...w,
        queryConfig: w.queryConfig ? JSON.parse(w.queryConfig) : null,
        displayConfig: w.displayConfig ? JSON.parse(w.displayConfig) : null,
        layoutConfig: w.layoutConfig ? JSON.parse(w.layoutConfig) : null,
      })),
    };
  }

  async updateDashboard(userId: string, dashboardId: string, dto: UpdateDashboardDto) {
    const dashboard = await this.prisma.dashboard.findUnique({ where: { id: dashboardId } });
    if (!dashboard) throw new NotFoundException({ code: 'DASHBOARD_NOT_FOUND', message: 'Dashboard not found.' });

    const ws = await this.prisma.workspace
      ?.findUnique?.({ where: { id: dashboard.workspaceId }, select: { type: true } })
      .catch(() => null);
    if (
      (ws?.type || '').toUpperCase() === 'PERSONAL' &&
      (dto.visibility?.toUpperCase() === 'WORKSPACE' || Boolean(dto.isDefault))
    ) {
      throw new ForbiddenException({
        code: 'SHARED_DASHBOARD_FORBIDDEN_IN_PERSONAL',
        message: 'Personal dashboards cannot be shared at workspace scope inside a personal workspace.',
      });
    }

    await this.assertCanMutateDashboard(userId, dashboard, {
      visibility: dto.visibility,
      isDefault: dto.isDefault,
    });

    const nextVisibility = dto.visibility ? dto.visibility.toUpperCase() : dashboard.visibility;
    return this.prisma.dashboard.update({
      where: { id: dashboardId },
      data: {
        name: dto.name,
        description: dto.description,
        visibility: nextVisibility,
        scopeType: dto.visibility
          ? nextVisibility === 'PRIVATE'
            ? 'PERSONAL'
            : 'WORKSPACE'
          : undefined,
        isDefault: dto.isDefault,
      },
    });
  }

  async deleteDashboard(userId: string, dashboardId: string) {
    const dashboard = await this.prisma.dashboard.findUnique({ where: { id: dashboardId } });
    if (!dashboard) throw new NotFoundException({ code: 'DASHBOARD_NOT_FOUND', message: 'Dashboard not found.' });

    await this.assertCanMutateDashboard(userId, dashboard);

    await this.prisma.dashboard.delete({ where: { id: dashboardId } });
    return { success: true, message: 'Dashboard deleted.' };
  }

  async addWidget(userId: string, dashboardId: string, dto: CreateWidgetDto) {
    const dashboard = await this.prisma.dashboard.findUnique({ where: { id: dashboardId } });
    if (!dashboard) throw new NotFoundException({ code: 'DASHBOARD_NOT_FOUND', message: 'Dashboard not found.' });
    await this.assertCanMutateDashboard(userId, dashboard);

    return this.prisma.dashboardWidget.create({
      data: {
        dashboardId,
        widgetType: dto.widgetType,
        title: dto.title,
        metricId: dto.metricId || null,
        queryConfig: dto.queryConfig ? JSON.stringify(dto.queryConfig) : null,
        displayConfig: dto.displayConfig ? JSON.stringify(dto.displayConfig) : null,
        layoutConfig: dto.layoutConfig ? JSON.stringify(dto.layoutConfig) : null,
        sortOrder: dto.sortOrder || 0,
      },
    });
  }

  async updateWidget(userId: string, widgetId: string, dto: UpdateWidgetDto) {
    const widget = await this.prisma.dashboardWidget.findUnique({
      where: { id: widgetId },
      include: { dashboard: true },
    });
    if (!widget) throw new NotFoundException({ code: 'WIDGET_NOT_FOUND', message: 'Widget not found.' });
    await this.assertCanMutateDashboard(userId, widget.dashboard);

    return this.prisma.dashboardWidget.update({
      where: { id: widgetId },
      data: {
        title: dto.title,
        queryConfig: dto.queryConfig ? JSON.stringify(dto.queryConfig) : undefined,
        displayConfig: dto.displayConfig ? JSON.stringify(dto.displayConfig) : undefined,
        layoutConfig: dto.layoutConfig ? JSON.stringify(dto.layoutConfig) : undefined,
        sortOrder: dto.sortOrder,
      },
    });
  }

  async deleteWidget(userId: string, widgetId: string) {
    const widget = await this.prisma.dashboardWidget.findUnique({
      where: { id: widgetId },
      include: { dashboard: true },
    });
    if (!widget) throw new NotFoundException({ code: 'WIDGET_NOT_FOUND', message: 'Widget not found.' });
    await this.assertCanMutateDashboard(userId, widget.dashboard);

    await this.prisma.dashboardWidget.delete({ where: { id: widgetId } });
    return { success: true, message: 'Widget removed.' };
  }

  /**
   * Evaluates and populates permission-scoped live data for each custom dashboard widget.
   * Reuses UserWorkspaceSecurityContext so restricted users never see unscoped workspace totals.
   */
  async queryDashboardData(userId: string, dashboardId: string) {
    const dashboard = await this.getDashboard(userId, dashboardId);
    const workspaceId = dashboard.workspaceId;
    const secCtx = await this.authz.resolveUserSecurityContext(userId, workspaceId);

    const taskReadScope = secCtx.permissionScopes?.['task.read'] || 'OWN';
    const isWorkspaceWide = secCtx.isOwner || taskReadScope === 'ALL';
    const taskScopeWhere: any = { workspaceId, deletedAt: null, isArchived: false };

    if (!isWorkspaceWide) {
      if (secCtx.guestAccess?.isGuest) {
        const scopedProjIds = secCtx.guestAccess.scopedProjectIds || [];
        const scopedTaskIds = secCtx.guestAccess.scopedTaskIds || [];
        taskScopeWhere.OR = [
          ...(scopedTaskIds.length ? [{ id: { in: scopedTaskIds } }] : []),
          ...(scopedProjIds.length ? [{ projectId: { in: scopedProjIds } }] : []),
        ];
        if (!taskScopeWhere.OR.length) taskScopeWhere.id = '__none__';
      } else if (taskReadScope === 'DEPARTMENT' && secCtx.departmentIds.length > 0) {
        taskScopeWhere.OR = [
          { departmentId: { in: secCtx.departmentIds } },
          { assignments: { some: { userId } } },
          { ownerId: userId },
        ];
      } else if (taskReadScope === 'TEAM' && secCtx.managedTeamScope.length > 0) {
        const teamIds = [userId, ...secCtx.managedTeamScope];
        taskScopeWhere.OR = [
          { assignments: { some: { userId: { in: teamIds } } } },
          { ownerId: { in: teamIds } },
        ];
      } else {
        taskScopeWhere.OR = [
          { assignments: { some: { userId } } },
          { primaryAssigneeId: userId },
          { ownerId: userId },
        ];
      }
    }

    const widgetDataPromises = dashboard.widgets.map(async (widget) => {
      try {
        switch (widget.widgetType) {
          case 'KPI_CARD': {
            const total = await this.prisma.task.count({ where: taskScopeWhere });
            const completed = await this.prisma.task.count({
              where: { ...taskScopeWhere, status: { category: 'DONE' } },
            });
            const overdue = await this.prisma.task.count({
              where: {
                ...taskScopeWhere,
                status: { category: { not: 'DONE' } },
                dueDate: { lt: new Date() },
              },
            });
            return {
              widgetId: widget.id,
              data: {
                total,
                count: total,
                completed,
                overdue,
                completionRate: total > 0 ? Math.round((completed / total) * 100) : null,
              },
            };
          }

          case 'TASK_LIST': {
            const tasks = await this.prisma.task.findMany({
              where: { ...taskScopeWhere, status: { category: { notIn: ['DONE', 'CANCELLED'] } } },
              select: { id: true, taskKey: true, title: true, priority: true, dueDate: true },
              take: 8,
              orderBy: { dueDate: 'asc' },
            });
            return { widgetId: widget.id, data: tasks };
          }

          case 'BAR_CHART':
          case 'DONUT_CHART': {
            const tasks = await this.prisma.task.findMany({
              where: taskScopeWhere,
              select: { priority: true, status: { select: { category: true } } },
            });
            const priorities: Record<string, number> = { URGENT: 0, HIGH: 0, MEDIUM: 0, LOW: 0, NONE: 0 };
            const categories: Record<string, number> = { NOT_STARTED: 0, ACTIVE: 0, DONE: 0, CANCELLED: 0 };
            tasks.forEach((t) => {
              if (priorities[t.priority] !== undefined) priorities[t.priority]++;
              const cat = t.status?.category;
              if (cat && categories[cat] !== undefined) categories[cat]++;
            });
            return { widgetId: widget.id, data: { priorities, categories } };
          }

          case 'APPROVAL_QUEUE': {
            if (!secCtx.isOwner && !secCtx.effectivePermissions.includes('approval.read')) {
              return { widgetId: widget.id, data: [] };
            }
            const approvals = await this.prisma.approvalRequest.findMany({
              where: { workspaceId, module: { not: 'IDEA' }, status: { in: ['PENDING', 'IN_REVIEW'] }, stages: { some: { status: 'ACTIVE', approvers: { some: { userId, status: 'PENDING' } } } } },
              include: {
                task: { select: { id: true, taskKey: true, title: true } },
                requester: { select: { id: true, displayName: true } },
              },
              take: 5,
            });
            return { widgetId: widget.id, data: approvals };
          }

          default:
            return { widgetId: widget.id, data: {} };
        }
      } catch {
        return { widgetId: widget.id, data: null };
      }
    });

    const results = await Promise.all(widgetDataPromises);
    const dataMap: Record<string, any> = {};
    results.forEach((r) => {
      dataMap[r.widgetId] = r.data;
    });

    return {
      dashboardId,
      refreshedAt: new Date().toISOString(),
      widgetData: dataMap,
    };
  }
}
