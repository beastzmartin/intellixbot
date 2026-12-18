import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Inject,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService, UserWorkspaceSecurityContext } from '../../rbac/services/authorization.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { isClientMemberType, isScopedMemberType } from '../../people/member-types';
import { maskFieldActivity } from '../../custom-fields/custom-field-visibility';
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
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { resolveProjectBoundary } from '../../tasks/services/task-read-policy.helper';

@Injectable()
export class DashboardsService {
  // Property injection: these services are also built by hand in many tests
  @Optional() @Inject(forwardRef(() => ProjectAccessService)) private readonly projectAccess?: ProjectAccessService;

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
        isExternalClientOnly:
          isClientMemberType(secCtx.memberType) ||
          (!secCtx.membershipId && (secCtx.clientAccess || []).length > 0),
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
      isScopedMemberType(secCtx.memberType) ||
      secCtx.accessRestrictions?.isClient ||
      isClientMemberType(secCtx.memberType)
    ) {
      throw new ForbiddenException({
        code: 'DASHBOARD_FORBIDDEN',
        message: 'Custom dashboards are not available for guest or external client accounts.',
      });
    }
    return { secCtx, canManage };
  }

  private async runWriteTx<T>(fn: (tx: any) => Promise<T>): Promise<T> {
    if (typeof (this.prisma as any).$transaction === 'function') {
      return (this.prisma as any).$transaction(fn);
    }
    return fn(this.prisma);
  }

  private async validateDashboardScopeBinding(
    userId: string,
    workspaceId: string,
    secCtx: UserWorkspaceSecurityContext,
    scopeType: string,
    scopeId?: string | null,
  ): Promise<{ scopeType: string; scopeId: string | null }> {
    const normalizedType = (scopeType || 'WORKSPACE').toUpperCase();
    const trimmedId = scopeId ? String(scopeId).trim() : null;

    if (normalizedType === 'PERSONAL' || normalizedType === 'WORKSPACE') {
      return { scopeType: normalizedType, scopeId: null };
    }

    if (normalizedType === 'PROJECT') {
      if (!trimmedId) {
        throw new BadRequestException({
          code: 'SCOPE_ID_REQUIRED',
          message: 'A valid projectId is required for a project-scoped dashboard.',
        });
      }
      if (typeof (this.prisma as any).project?.findFirst === 'function') {
        const proj = await (this.prisma as any).project.findFirst({
          where: { id: trimmedId, workspaceId, deletedAt: null },
          select: { id: true },
        });
        if (!proj) {
          throw new NotFoundException({
            code: 'PROJECT_NOT_FOUND',
            message: 'Target project does not exist in this workspace.',
          });
        }
      }
      const boundary = await resolveProjectBoundary(
        { prisma: this.prisma, projectAccess: this.projectAccess },
        userId,
        workspaceId,
      );
      if (boundary.projectIds !== null && !boundary.projectIds.includes(trimmedId)) {
        throw new ForbiddenException({
          code: 'DASHBOARD_SCOPE_FORBIDDEN',
          message: 'You do not have access to bind a dashboard to that project.',
        });
      }
      return { scopeType: 'PROJECT', scopeId: trimmedId };
    }

    if (normalizedType === 'DEPARTMENT') {
      if (!trimmedId) {
        throw new BadRequestException({
          code: 'SCOPE_ID_REQUIRED',
          message: 'A valid departmentId is required for a department-scoped dashboard.',
        });
      }
      if (typeof (this.prisma as any).department?.findFirst === 'function') {
        const dept = await (this.prisma as any).department.findFirst({
          where: { id: trimmedId, workspaceId, deletedAt: null },
          select: { id: true },
        });
        if (!dept) {
          throw new NotFoundException({
            code: 'DEPARTMENT_NOT_FOUND',
            message: 'Target department does not exist in this workspace.',
          });
        }
      }
      const deptScope = String(
        secCtx.permissionScopes?.[PermissionKey.DEPARTMENT_VIEW] ||
          secCtx.permissionScopes?.[PermissionKey.DEPARTMENT_VIEW_REPORTS] ||
          '',
      ).toUpperCase();
      const allowedDepts = new Set([
        ...(secCtx.departmentIds || []),
        ...(secCtx.managedDepartmentIds || []),
      ]);
      if (!secCtx.isOwner && deptScope !== 'ALL' && !allowedDepts.has(trimmedId)) {
        throw new ForbiddenException({
          code: 'DASHBOARD_SCOPE_FORBIDDEN',
          message: 'You do not have access to bind a dashboard to that department.',
        });
      }
      return { scopeType: 'DEPARTMENT', scopeId: trimmedId };
    }

    throw new BadRequestException({
      code: 'INVALID_SCOPE_TYPE',
      message: `Unsupported dashboard scopeType '${scopeType}'.`,
    });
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
      (dto.visibility?.toUpperCase() === 'WORKSPACE' ||
        (dto.scopeType && !['PERSONAL'].includes(dto.scopeType.toUpperCase())) ||
        Boolean(dto.isDefault))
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
      : (dto.scopeType || (requestedVisibility === 'PRIVATE' ? 'PERSONAL' : 'WORKSPACE')).toUpperCase();
    const isSharedTarget =
      !isPersonal &&
      this.isSharedDashboardTarget(requestedVisibility, requestedScopeType, dto.isDefault);

    let secCtx: UserWorkspaceSecurityContext;
    if (isSharedTarget) {
      await this.authz.assertPermission(userId, PermissionKey.DASHBOARD_MANAGE, { workspaceId });
      secCtx = await this.authz.resolveUserSecurityContext(userId, workspaceId);
    } else {
      ({ secCtx } = await this.assertCanReadDashboards(userId, workspaceId));
    }

    const validatedScope = await this.validateDashboardScopeBinding(
      userId,
      workspaceId,
      secCtx,
      requestedScopeType,
      isPersonal ? null : dto.scopeId,
    );
    const nextIsDefault = isSharedTarget ? Boolean(dto.isDefault) : false;

    return this.runWriteTx(async (tx) => {
      if (nextIsDefault && typeof tx.dashboard?.updateMany === 'function') {
        await tx.dashboard.updateMany({
          where: { workspaceId, isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.dashboard.create({
        data: {
          workspaceId,
          ownerId: userId,
          name: dto.name,
          description: dto.description || null,
          scopeType: validatedScope.scopeType,
          scopeId: validatedScope.scopeId,
          visibility: requestedVisibility,
          isDefault: nextIsDefault,
        },
      });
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
    const isPersonalWs = (ws?.type || '').toUpperCase() === 'PERSONAL';
    if (
      isPersonalWs &&
      (dto.visibility?.toUpperCase() === 'WORKSPACE' ||
        (dto.scopeType && !['PERSONAL'].includes(dto.scopeType.toUpperCase())) ||
        Boolean(dto.isDefault))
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
    if (nextVisibility === 'PRIVATE' && dashboard.visibility !== 'PRIVATE' && dashboard.ownerId !== userId) {
      throw new ForbiddenException({
        code: 'DASHBOARD_OWNERSHIP_REQUIRED',
        message: 'Only the dashboard creator can convert a shared workspace dashboard to private.',
      });
    }

    const secCtx = await this.authz.resolveUserSecurityContext(userId, dashboard.workspaceId);
    const nextScopeTypeRaw = dto.scopeType
      ? dto.scopeType.toUpperCase()
      : dto.visibility
        ? nextVisibility === 'PRIVATE'
          ? 'PERSONAL'
          : dashboard.scopeType === 'PERSONAL'
            ? 'WORKSPACE'
            : dashboard.scopeType
        : dashboard.scopeType;
    const nextScopeIdRaw =
      dto.scopeId !== undefined
        ? dto.scopeId
        : dto.scopeType && ['PERSONAL', 'WORKSPACE'].includes(nextScopeTypeRaw)
          ? null
          : dashboard.scopeId;

    const validatedScope =
      dto.scopeType !== undefined || dto.scopeId !== undefined || dto.visibility !== undefined
        ? await this.validateDashboardScopeBinding(
            userId,
            dashboard.workspaceId,
            secCtx,
            nextScopeTypeRaw,
            nextScopeIdRaw,
          )
        : null;

    const nextIsDefault =
      nextVisibility === 'PRIVATE'
        ? false
        : dto.isDefault !== undefined
          ? Boolean(dto.isDefault)
          : undefined;

    return this.runWriteTx(async (tx) => {
      if (nextIsDefault === true && typeof tx.dashboard?.updateMany === 'function') {
        await tx.dashboard.updateMany({
          where: {
            workspaceId: dashboard.workspaceId,
            isDefault: true,
            id: { not: dashboardId },
          },
          data: { isDefault: false },
        });
      }
      return tx.dashboard.update({
        where: { id: dashboardId },
        data: {
          name: dto.name,
          description: dto.description,
          visibility: nextVisibility,
          ...(validatedScope
            ? { scopeType: validatedScope.scopeType, scopeId: validatedScope.scopeId }
            : {}),
          isDefault: nextIsDefault,
        },
      });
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

    const hasTaskRead = secCtx.isOwner || secCtx.effectivePermissions.includes(PermissionKey.TASK_READ);
    const taskReadScope = hasTaskRead
      ? String(secCtx.permissionScopes?.[PermissionKey.TASK_READ] || PermissionScope.OWN).toUpperCase()
      : PermissionScope.NO_ACCESS;
    const isWorkspaceWide = secCtx.isOwner || taskReadScope === PermissionScope.ALL;
    const boundary = await resolveProjectBoundary(
      { prisma: this.prisma, projectAccess: this.projectAccess },
      userId,
      workspaceId,
    );

    const taskAndClauses: any[] = [];
    if (!hasTaskRead || taskReadScope === PermissionScope.NO_ACCESS) {
      taskAndClauses.push({ id: '__none__' });
    } else if (!isWorkspaceWide) {
      if (secCtx.guestAccess?.isGuest || isScopedMemberType(secCtx.memberType)) {
        const scopedProjIds = secCtx.guestAccess?.scopedProjectIds || [];
        const scopedTaskIds = secCtx.guestAccess?.scopedTaskIds || [];
        const guestOr = [
          ...(scopedTaskIds.length ? [{ id: { in: scopedTaskIds } }] : []),
          ...(scopedProjIds.length ? [{ projectId: { in: scopedProjIds } }] : []),
        ];
        taskAndClauses.push(guestOr.length ? { OR: guestOr } : { id: '__none__' });
      } else if (taskReadScope === PermissionScope.SELECTED_PROJECTS) {
        const selectedProjectIds = Array.from(
          new Set([
            ...(secCtx.projectAccess || []).map((p) => p.projectId),
            ...(secCtx.clientAccess || []).map((c) => c.projectId),
            ...(secCtx.guestAccess?.scopedProjectIds || []),
          ]),
        );
        taskAndClauses.push(
          selectedProjectIds.length > 0
            ? { projectId: { in: selectedProjectIds } }
            : { id: '__none__' },
        );
      } else if (taskReadScope === PermissionScope.DEPARTMENT) {
        const allowedDepts = Array.from(
          new Set([...(secCtx.managedDepartmentIds || []), ...(secCtx.departmentIds || [])]),
        );
        const teamUsers = Array.from(new Set([userId, ...(secCtx.managedTeamScope || [])]));
        taskAndClauses.push({
          OR: [
            ...(allowedDepts.length > 0
              ? [
                  { departmentId: { in: allowedDepts } },
                  { departments: { some: { departmentId: { in: allowedDepts } } } },
                ]
              : []),
            { assignments: { some: { userId: { in: teamUsers } } } },
            { primaryAssigneeId: { in: teamUsers } },
            { ownerId: { in: teamUsers } },
          ],
        });
      } else if (taskReadScope === PermissionScope.TEAM) {
        const teamIds = Array.from(new Set([userId, ...(secCtx.managedTeamScope || [])]));
        taskAndClauses.push({
          OR: [
            { assignments: { some: { userId: { in: teamIds } } } },
            { primaryAssigneeId: { in: teamIds } },
            { ownerId: { in: teamIds } },
          ],
        });
      } else {
        taskAndClauses.push({
          OR: [
            { assignments: { some: { userId } } },
            { primaryAssigneeId: userId },
            { ownerId: userId },
            { createdBy: userId },
          ],
        });
      }
    }

    if (secCtx.isOwner || !secCtx.guestAccess?.isGuest) {
      taskAndClauses.push(boundary.task);
    }

    // Apply & revalidate dashboard-level PROJECT or DEPARTMENT binding against live permissions
    let scopeAuthorized = true;
    if (dashboard.scopeType === 'PROJECT' && dashboard.scopeId) {
      if (boundary.projectIds !== null && !boundary.projectIds.includes(dashboard.scopeId)) {
        scopeAuthorized = false;
      } else {
        taskAndClauses.push({ projectId: dashboard.scopeId });
      }
    } else if (dashboard.scopeType === 'DEPARTMENT' && dashboard.scopeId) {
      const deptScope = String(
        secCtx.permissionScopes?.[PermissionKey.DEPARTMENT_VIEW] ||
          secCtx.permissionScopes?.[PermissionKey.DEPARTMENT_VIEW_REPORTS] ||
          '',
      ).toUpperCase();
      const allowedDepts = new Set([
        ...(secCtx.departmentIds || []),
        ...(secCtx.managedDepartmentIds || []),
      ]);
      if (!secCtx.isOwner && deptScope !== 'ALL' && !allowedDepts.has(dashboard.scopeId)) {
        scopeAuthorized = false;
      } else {
        taskAndClauses.push({
          OR: [
            { departmentId: dashboard.scopeId },
            { departments: { some: { departmentId: dashboard.scopeId } } },
          ],
        });
      }
    }
    if (!scopeAuthorized) {
      taskAndClauses.push({ id: '__none__' });
    }

    const baseTaskWhere: any = {
      workspaceId,
      deletedAt: null,
      isArchived: false,
      ...(taskAndClauses.length > 0 ? { AND: taskAndClauses } : {}),
    };

    const canWorkload = secCtx.isOwner || secCtx.effectivePermissions.includes(PermissionKey.WORKLOAD_READ);
    const canActivity = secCtx.isOwner || secCtx.effectivePermissions.includes(PermissionKey.ACTIVITY_VIEW);
    const canApprovals =
      secCtx.isOwner ||
      secCtx.effectivePermissions.includes(PermissionKey.APPROVAL_READ) ||
      secCtx.effectivePermissions.includes(PermissionKey.APPROVAL_DECIDE);

    const resolveWidgetTaskWhere = (widget: any): any => {
      const qc = widget.queryConfig || {};
      const extra: any[] = [];
      if (typeof qc.projectId === 'string' && qc.projectId) {
        if (boundary.projectIds !== null && !boundary.projectIds.includes(qc.projectId)) {
          extra.push({ id: '__none__' });
        } else {
          extra.push({ projectId: qc.projectId });
        }
      }
      if (Array.isArray(qc.projectIds) && qc.projectIds.length > 0) {
        const permittedIds =
          boundary.projectIds === null
            ? qc.projectIds.map(String)
            : qc.projectIds.map(String).filter((id: string) => boundary.projectIds!.includes(id));
        extra.push({ projectId: { in: permittedIds.length > 0 ? permittedIds : ['__none__'] } });
      }
      if (typeof qc.departmentId === 'string' && qc.departmentId) {
        const deptScope = String(
          secCtx.permissionScopes?.[PermissionKey.DEPARTMENT_VIEW] ||
            secCtx.permissionScopes?.[PermissionKey.DEPARTMENT_VIEW_REPORTS] ||
            '',
        ).toUpperCase();
        const allowedDepts = new Set([...(secCtx.departmentIds || []), ...(secCtx.managedDepartmentIds || [])]);
        if (!secCtx.isOwner && deptScope !== 'ALL' && !allowedDepts.has(qc.departmentId)) {
          extra.push({ id: '__none__' });
        } else {
          extra.push({
            OR: [
              { departmentId: qc.departmentId },
              { departments: { some: { departmentId: qc.departmentId } } },
            ],
          });
        }
      }
      return extra.length > 0 ? { ...baseTaskWhere, AND: [...taskAndClauses, ...extra] } : baseTaskWhere;
    };

    const widgetDataPromises = dashboard.widgets.map(async (widget) => {
      try {
        const widgetTaskWhere = resolveWidgetTaskWhere(widget);
        switch (widget.widgetType) {
          case 'KPI_CARD': {
            if (!hasTaskRead || !scopeAuthorized) {
              return { widgetId: widget.id, data: { total: 0, count: 0, completed: 0, overdue: 0, completionRate: null } };
            }
            const total = await this.prisma.task.count({ where: widgetTaskWhere });
            const completed = await this.prisma.task.count({
              where: { ...widgetTaskWhere, status: { category: 'DONE' } },
            });
            const overdue = await this.prisma.task.count({
              where: {
                ...widgetTaskWhere,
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
            if (!hasTaskRead || !scopeAuthorized) {
              return { widgetId: widget.id, data: [] };
            }
            const limit = Math.min(20, Math.max(1, Number(widget.queryConfig?.limit || 8)));
            const tasks = await this.prisma.task.findMany({
              where: { ...widgetTaskWhere, status: { category: { notIn: ['DONE', 'CANCELLED'] } } },
              select: {
                id: true,
                taskKey: true,
                title: true,
                priority: true,
                dueDate: true,
                status: { select: { id: true, name: true, category: true, color: true } },
                project: { select: { id: true, name: true, color: true } },
              },
              take: limit,
              orderBy: { dueDate: 'asc' },
            });
            return { widgetId: widget.id, data: tasks };
          }

          case 'BAR_CHART':
          case 'DONUT_CHART': {
            const priorities: Record<string, number> = { URGENT: 0, HIGH: 0, MEDIUM: 0, LOW: 0, NONE: 0 };
            const categories: Record<string, number> = { NOT_STARTED: 0, ACTIVE: 0, DONE: 0, CANCELLED: 0 };
            if (!hasTaskRead || !scopeAuthorized) {
              return { widgetId: widget.id, data: { priorities, categories } };
            }
            const tasks = await this.prisma.task.findMany({
              where: widgetTaskWhere,
              select: { priority: true, status: { select: { category: true } } },
            });
            tasks.forEach((t) => {
              if (priorities[t.priority] !== undefined) priorities[t.priority]++;
              const cat = t.status?.category;
              if (cat && categories[cat] !== undefined) categories[cat]++;
            });
            return { widgetId: widget.id, data: { priorities, categories } };
          }

          case 'LINE_CHART': {
            const days = Math.min(30, Math.max(7, Number(widget.queryConfig?.days || 14)));
            const now = new Date();
            const dayMap = new Map<string, { date: string; created: number; completed: number }>();
            for (let i = days - 1; i >= 0; i--) {
              const d = new Date(now.getTime() - i * 86400_000);
              const key = d.toISOString().slice(0, 10);
              dayMap.set(key, { date: key, created: 0, completed: 0 });
            }
            if (!hasTaskRead || !scopeAuthorized) {
              return {
                widgetId: widget.id,
                data: { series: Array.from(dayMap.values()), totalCreated: 0, totalCompleted: 0 },
              };
            }
            const startWindow = new Date(now.getTime() - (days - 1) * 86400_000);
            startWindow.setUTCHours(0, 0, 0, 0);
            const trendTasks = await this.prisma.task.findMany({
              where: {
                ...widgetTaskWhere,
                OR: [{ createdAt: { gte: startWindow } }, { completedAt: { gte: startWindow } }],
              },
              select: { createdAt: true, completedAt: true, status: { select: { category: true } } },
              take: 2500,
            });
            let totalCreated = 0;
            let totalCompleted = 0;
            for (const t of trendTasks) {
              const cKey = t.createdAt ? new Date(t.createdAt).toISOString().slice(0, 10) : null;
              if (cKey && dayMap.has(cKey)) {
                dayMap.get(cKey)!.created++;
                totalCreated++;
              }
              const doneAt = t.completedAt || null;
              const dKey = doneAt ? new Date(doneAt).toISOString().slice(0, 10) : null;
              if (dKey && dayMap.has(dKey) && t.status?.category === 'DONE') {
                dayMap.get(dKey)!.completed++;
                totalCompleted++;
              }
            }
            return {
              widgetId: widget.id,
              data: {
                series: Array.from(dayMap.values()),
                totalCreated,
                totalCompleted,
              },
            };
          }

          case 'WORKLOAD_SUMMARY': {
            if (!canWorkload || !hasTaskRead || !scopeAuthorized) {
              return {
                widgetId: widget.id,
                data: { available: false, reason: 'PERMISSION_DENIED', members: [] },
              };
            }
            const workloadScope = String(
              secCtx.permissionScopes?.[PermissionKey.WORKLOAD_READ] || PermissionScope.OWN,
            ).toUpperCase();
            let allowedUserSet: Set<string> | null = null;
            if (!secCtx.isOwner && workloadScope !== PermissionScope.ALL) {
              if (workloadScope === PermissionScope.OWN || workloadScope === PermissionScope.ASSIGNED) {
                allowedUserSet = new Set([userId]);
              } else if (workloadScope === PermissionScope.TEAM) {
                allowedUserSet = new Set([userId, ...(secCtx.managedTeamScope || [])]);
              } else if (workloadScope === PermissionScope.DEPARTMENT) {
                allowedUserSet = new Set([userId, ...(secCtx.managedTeamScope || [])]);
              }
            }

            const [tasks, wsMembers] = await Promise.all([
              this.prisma.task.findMany({
                where: {
                  ...widgetTaskWhere,
                  status: { category: { notIn: ['DONE', 'CANCELLED'] } },
                },
                select: {
                  id: true,
                  primaryAssigneeId: true,
                  dueDate: true,
                  estimatedMinutes: true,
                  assignments: { select: { userId: true } },
                },
                take: 1500,
              }),
              this.prisma.workspaceMembership.findMany({
                where: {
                  workspaceId,
                  status: 'ACTIVE',
                  ...(allowedUserSet ? { userId: { in: Array.from(allowedUserSet) } } : {}),
                },
                include: { user: { select: { id: true, displayName: true, avatarUrl: true } } },
                orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
                take: 50,
              }),
            ]);

            const nowMs = Date.now();
            const statsByUser = new Map<
              string,
              {
                userId: string;
                displayName: string;
                avatarUrl: string | null;
                activeTasks: number;
                overdueTasks: number;
                estimatedMinutes: number;
              }
            >();
            for (const m of wsMembers) {
              statsByUser.set(m.userId, {
                userId: m.userId,
                displayName: m.user?.displayName || 'Member',
                avatarUrl: m.user?.avatarUrl || null,
                activeTasks: 0,
                overdueTasks: 0,
                estimatedMinutes: 0,
              });
            }
            for (const t of tasks) {
              const assignees = new Set<string>();
              if (t.primaryAssigneeId) assignees.add(t.primaryAssigneeId);
              for (const a of t.assignments || []) {
                if (a.userId) assignees.add(a.userId);
              }
              const isOverdue = Boolean(t.dueDate && new Date(t.dueDate).getTime() < nowMs);
              for (const uid of assignees) {
                const row = statsByUser.get(uid);
                if (!row) continue;
                row.activeTasks++;
                if (isOverdue) row.overdueTasks++;
                row.estimatedMinutes += Number(t.estimatedMinutes || 0);
              }
            }
            const members = Array.from(statsByUser.values())
              .map((r) => ({
                userId: r.userId,
                displayName: r.displayName,
                avatarUrl: r.avatarUrl,
                activeTasks: r.activeTasks,
                overdueTasks: r.overdueTasks,
                estimatedHours: Math.round((r.estimatedMinutes / 60) * 10) / 10,
              }))
              .sort((a, b) => b.activeTasks - a.activeTasks)
              .slice(0, 12);

            return {
              widgetId: widget.id,
              data: { available: true, members },
            };
          }

          case 'APPROVAL_QUEUE': {
            if (!canApprovals || !scopeAuthorized) {
              return { widgetId: widget.id, data: [] };
            }
            const approvals = await this.prisma.approvalRequest.findMany({
              where: {
                workspaceId,
                module: { not: 'IDEA' },
                status: { in: ['PENDING', 'IN_REVIEW'] },
                stages: { some: { status: 'ACTIVE', approvers: { some: { userId, status: 'PENDING' } } } },
                AND: [
                  boundary.byProjectId,
                  { OR: [{ taskId: null }, { task: boundary.task }] },
                  ...(dashboard.scopeType === 'PROJECT' && dashboard.scopeId
                    ? [{ projectId: dashboard.scopeId }]
                    : []),
                  ...(dashboard.scopeType === 'DEPARTMENT' && dashboard.scopeId
                    ? [{ departmentId: dashboard.scopeId }]
                    : []),
                ],
              },
              include: {
                task: { select: { id: true, taskKey: true, title: true } },
                requester: { select: { id: true, displayName: true } },
              },
              take: 5,
            });
            return { widgetId: widget.id, data: approvals };
          }

          case 'RECENT_ACTIVITY': {
            if (!canActivity || !hasTaskRead || !scopeAuthorized) {
              return {
                widgetId: widget.id,
                data: { available: false, reason: 'PERMISSION_DENIED', items: [] },
              };
            }
            const rawActivity = await this.prisma.taskActivity.findMany({
              where: { workspaceId, task: widgetTaskWhere },
              include: {
                actor: { select: { id: true, displayName: true, avatarUrl: true } },
                task: { select: { id: true, taskKey: true, title: true } },
              },
              orderBy: { createdAt: 'desc' },
              take: 12,
            });
            const masked = await maskFieldActivity(this.prisma, userId, workspaceId, rawActivity as any[]);
            return {
              widgetId: widget.id,
              data: { available: true, items: masked },
            };
          }

          default:
            return { widgetId: widget.id, data: null };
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
