import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import {
  DashboardPerspectiveKey,
  resolveDashboardsForContext,
} from '../constants/dashboard-registry.constant';
import {
  PART3_WIDGET_REGISTRY,
  DashboardWidgetPlacement,
  WidgetDashboardKey,
  buildDynamicDefaultLayoutForContext,
  reconcileSavedLayout,
  resolveAuthorizedWidgetsForContext,
} from '../constants/dashboard-widget-registry.constant';
import { SaveDashboardLayoutDto } from '../dto/dashboard.dto';
import { DashboardTelemetryService } from './dashboard-telemetry.service';
import { isClientMemberType, isScopedMemberType } from '../../people/member-types';
import { PermissionKey } from '../../rbac/constants/permissions.constant';

export interface ResolvedLayoutResponse {
  workspaceId: string;
  perspective: WidgetDashboardKey;
  isCustomized: boolean;
  revision: number;
  presetVersion: number;
  widgets: DashboardWidgetPlacement[];
  defaultWidgets: DashboardWidgetPlacement[];
  availableWidgets: ReturnType<typeof resolveAuthorizedWidgetsForContext>;
  removedWidgetIds: string[];
  savedFilters: Record<string, any> | null;
  updatedAt: string | null;
}

@Injectable()
export class DashboardLayoutService {
  private readonly CURRENT_PRESET_VERSION = 1;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly telemetry?: DashboardTelemetryService,
  ) {}

  private async assertPerspectiveAuthorized(
    userId: string,
    workspaceId: string,
    perspectiveInput?: string,
  ) {
    const secCtx = await this.authz.resolveUserSecurityContext(userId, workspaceId);
    const isExternalClientOnly =
      isClientMemberType(secCtx.memberType) ||
      (!secCtx.membershipId && (secCtx.clientAccess || []).length > 0);
    const resolved = resolveDashboardsForContext({
      workspaceId: secCtx.workspaceId,
      workspaceType: secCtx.workspaceType,
      isOwner: secCtx.isOwner,
      isExternalClientOnly,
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
    });

    const requestedUpper = perspectiveInput ? perspectiveInput.toUpperCase() : resolved.activeDashboard;
    const isCommandCenter = requestedUpper === 'ATTENDANCE_COMMAND_CENTER';

    if (isCommandCenter) {
      const enabledModSet = new Set((secCtx.enabledModules || []).map((m) => m.toLowerCase()));
      const permSet = new Set(secCtx.effectivePermissions || []);
      const isScoped = isScopedMemberType(secCtx.memberType) || Boolean(secCtx.guestAccess?.isGuest);
      const attendanceAllowed =
        !isExternalClientOnly &&
        !isScoped &&
        (secCtx.workspaceType || '').toUpperCase() !== 'PERSONAL' &&
        enabledModSet.has('attendance') &&
        (!secCtx.memberModuleAccess || secCtx.memberModuleAccess.attendance !== false) &&
        (secCtx.isOwner || permSet.has(PermissionKey.ATTENDANCE_VIEW));

      if (!attendanceAllowed) {
        this.telemetry?.recordAuthDenial('DASHBOARD_PERSPECTIVE_FORBIDDEN', workspaceId, userId);
        throw new ForbiddenException({
          code: 'DASHBOARD_PERSPECTIVE_FORBIDDEN',
          message: `You are not authorized to access layout for perspective '${requestedUpper}'.`,
        });
      }
      return { secCtx, perspective: 'ATTENDANCE_COMMAND_CENTER' as WidgetDashboardKey };
    }

    const perspective = requestedUpper as DashboardPerspectiveKey;

    if (!resolved.eligibleDashboards.some((d) => d.key === perspective)) {
      this.telemetry?.recordAuthDenial('DASHBOARD_PERSPECTIVE_FORBIDDEN', workspaceId, userId);
      throw new ForbiddenException({
        code: 'DASHBOARD_PERSPECTIVE_FORBIDDEN',
        message: `You are not authorized to access layout for perspective '${perspective}'.`,
      });
    }

    return { secCtx, perspective: perspective as WidgetDashboardKey };
  }

  async getAuthorizedWidgetCatalog(
    userId: string,
    workspaceId: string,
    perspectiveInput?: string,
  ) {
    const { secCtx, perspective } = await this.assertPerspectiveAuthorized(
      userId,
      workspaceId,
      perspectiveInput,
    );
    return {
      workspaceId,
      perspective,
      widgets: resolveAuthorizedWidgetsForContext(secCtx, perspective),
    };
  }

  async getLayout(
    userId: string,
    workspaceId: string,
    perspectiveInput?: string,
  ): Promise<ResolvedLayoutResponse> {
    const { secCtx, perspective } = await this.assertPerspectiveAuthorized(
      userId,
      workspaceId,
      perspectiveInput,
    );

    const authorizedWidgets = resolveAuthorizedWidgetsForContext(secCtx, perspective);
    const defaultWidgets = buildDynamicDefaultLayoutForContext(secCtx, perspective);

    let savedRecord: any = null;
    try {
      if (typeof (this.prisma as any).userDashboardLayout?.findUnique === 'function') {
        savedRecord = await (this.prisma as any).userDashboardLayout.findUnique({
          where: {
            userId_workspaceId_perspective: { userId, workspaceId, perspective },
          },
        });
      }
    } catch (err) {
      if (!this.devStore?.isDatabaseConnectionError(err)) throw err;
    }

    if (!savedRecord && this.devStore?.isDevModeActive()) {
      savedRecord =
        this.devStore.userDashboardLayouts.get(`${userId}:${workspaceId}:${perspective}`) || null;
    }

    if (!savedRecord) {
      return {
        workspaceId,
        perspective,
        isCustomized: false,
        revision: 1,
        presetVersion: this.CURRENT_PRESET_VERSION,
        widgets: defaultWidgets,
        defaultWidgets,
        availableWidgets: authorizedWidgets,
        removedWidgetIds: [],
        savedFilters: null,
        updatedAt: null,
      };
    }

    let parsedItems: any[] = [];
    let parsedFilters: Record<string, any> | null = null;
    try {
      parsedItems = JSON.parse(savedRecord.layoutJson || '[]');
    } catch {
      parsedItems = [];
    }
    if (savedRecord.filtersJson) {
      try {
        parsedFilters = JSON.parse(savedRecord.filtersJson);
      } catch {
        parsedFilters = null;
      }
    }

    const reconciled = reconcileSavedLayout(parsedItems, authorizedWidgets);
    const hasSavedWidgets = reconciled.widgets.length > 0;
    const activeWidgets = hasSavedWidgets ? reconciled.widgets : defaultWidgets;

    return {
      workspaceId,
      perspective,
      isCustomized: hasSavedWidgets,
      revision: Number(savedRecord.revision || 1),
      presetVersion: Number(savedRecord.presetVersion || this.CURRENT_PRESET_VERSION),
      widgets: activeWidgets,
      defaultWidgets,
      availableWidgets: authorizedWidgets,
      removedWidgetIds: reconciled.removedWidgetIds,
      savedFilters: parsedFilters,
      updatedAt: savedRecord.updatedAt ? new Date(savedRecord.updatedAt).toISOString() : null,
    };
  }

  async saveLayout(
    userId: string,
    workspaceId: string,
    dto: SaveDashboardLayoutDto,
  ): Promise<ResolvedLayoutResponse> {
    const { secCtx, perspective } = await this.assertPerspectiveAuthorized(
      userId,
      workspaceId,
      dto.perspective,
    );

    if (!Array.isArray(dto.widgets) || dto.widgets.length === 0) {
      throw new BadRequestException({
        code: 'EMPTY_DASHBOARD_LAYOUT',
        message: 'A dashboard layout must contain at least one authorized widget.',
      });
    }

    const authorizedWidgets = resolveAuthorizedWidgetsForContext(secCtx, perspective);
    const authorizedIds = new Set(authorizedWidgets.map((w) => w.id));

    // Security check BEFORE saving: reject unknown or unauthorized widget IDs rather than silently accepting
    for (const slot of dto.widgets) {
      const wid = String(slot.widgetId || '').trim();
      if (!PART3_WIDGET_REGISTRY[wid]) {
        throw new BadRequestException({
          code: 'UNKNOWN_WIDGET_ID',
          message: `Unknown widget identifier '${wid}'.`,
        });
      }
      if (!authorizedIds.has(wid)) {
        this.telemetry?.recordAuthDenial(`WIDGET_FORBIDDEN:${wid}`, workspaceId, userId);
        throw new ForbiddenException({
          code: 'WIDGET_FORBIDDEN',
          message: `You are not authorized to add widget '${wid}' to '${perspective}'.`,
        });
      }
    }

    const { widgets: cleanWidgets } = reconcileSavedLayout(dto.widgets, authorizedWidgets);
    const serializedLayout = JSON.stringify(cleanWidgets);
    const serializedFilters = dto.savedFilters ? JSON.stringify(dto.savedFilters) : null;

    let currentRecord: any = null;
    let dbOffline = false;
    try {
      if (typeof (this.prisma as any).userDashboardLayout?.findUnique === 'function') {
        currentRecord = await (this.prisma as any).userDashboardLayout.findUnique({
          where: { userId_workspaceId_perspective: { userId, workspaceId, perspective } },
        });
      }
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) dbOffline = true;
      else throw err;
    }

    const devKey = `${userId}:${workspaceId}:${perspective}`;
    if (!currentRecord && this.devStore?.isDevModeActive()) {
      currentRecord = this.devStore.userDashboardLayouts.get(devKey) || null;
    }

    const existingRevision = currentRecord ? Number(currentRecord.revision || 1) : 1;
    if (
      dto.expectedRevision !== undefined &&
      dto.expectedRevision !== existingRevision
    ) {
      this.telemetry?.recordLayoutSave(true);
      throw new ConflictException({
        code: 'LAYOUT_REVISION_CONFLICT',
        message:
          'Your dashboard layout was updated from another session or device. Reload to sync changes.',
        currentRevision: existingRevision,
      });
    }

    const nextRevision = existingRevision + 1;
    const now = new Date();
    const layoutDelegate = (this.prisma as any).userDashboardLayout;

    if (!dbOffline && layoutDelegate) {
      try {
        if (!currentRecord && typeof layoutDelegate.create === 'function') {
          try {
            await layoutDelegate.create({
              data: {
                userId,
                workspaceId,
                perspective,
                presetVersion: this.CURRENT_PRESET_VERSION,
                revision: nextRevision,
                layoutJson: serializedLayout,
                filtersJson: serializedFilters,
              },
            });
          } catch (createErr: any) {
            if (createErr?.code === 'P2002') {
              const latest = await layoutDelegate
                .findUnique?.({
                  where: { userId_workspaceId_perspective: { userId, workspaceId, perspective } },
                  select: { revision: true },
                })
                .catch(() => null);
              this.telemetry?.recordLayoutSave(true);
              throw new ConflictException({
                code: 'LAYOUT_REVISION_CONFLICT',
                message:
                  'Your dashboard layout was already created from another session or device. Reload to sync changes.',
                currentRevision: Number(latest?.revision || 2),
              });
            }
            throw createErr;
          }
        } else if (currentRecord && typeof layoutDelegate.updateMany === 'function') {
          const updated = await layoutDelegate.updateMany({
            where: {
              userId,
              workspaceId,
              perspective,
              revision: existingRevision,
            },
            data: {
              presetVersion: this.CURRENT_PRESET_VERSION,
              revision: nextRevision,
              layoutJson: serializedLayout,
              ...(dto.savedFilters !== undefined ? { filtersJson: serializedFilters } : {}),
            },
          });
          if (Number(updated?.count ?? 0) === 0) {
            const latest = await layoutDelegate
              .findUnique?.({
                where: { userId_workspaceId_perspective: { userId, workspaceId, perspective } },
                select: { revision: true },
              })
              .catch(() => null);
            this.telemetry?.recordLayoutSave(true);
            throw new ConflictException({
              code: 'LAYOUT_REVISION_CONFLICT',
              message:
                'Your dashboard layout was updated from another session or device. Reload to sync changes.',
              currentRevision: Number(latest?.revision || existingRevision + 1),
            });
          }
        } else if (typeof layoutDelegate.upsert === 'function') {
          await layoutDelegate.upsert({
            where: { userId_workspaceId_perspective: { userId, workspaceId, perspective } },
            create: {
              userId,
              workspaceId,
              perspective,
              presetVersion: this.CURRENT_PRESET_VERSION,
              revision: nextRevision,
              layoutJson: serializedLayout,
              filtersJson: serializedFilters,
            },
            update: {
              presetVersion: this.CURRENT_PRESET_VERSION,
              revision: nextRevision,
              layoutJson: serializedLayout,
              ...(dto.savedFilters !== undefined ? { filtersJson: serializedFilters } : {}),
            },
          });
        }
      } catch (err) {
        if (err instanceof ConflictException) throw err;
        if (!this.devStore?.isDatabaseConnectionError(err)) throw err;
        dbOffline = true;
      }
    }

    if (this.devStore?.isDevModeActive()) {
      this.devStore.userDashboardLayouts.set(devKey, {
        userId,
        workspaceId,
        perspective,
        presetVersion: this.CURRENT_PRESET_VERSION,
        revision: nextRevision,
        layoutJson: serializedLayout,
        filtersJson: serializedFilters ?? currentRecord?.filtersJson ?? null,
        updatedAt: now.toISOString(),
      });
    }

    this.telemetry?.recordLayoutSave(false);

    return {
      workspaceId,
      perspective,
      isCustomized: true,
      revision: nextRevision,
      presetVersion: this.CURRENT_PRESET_VERSION,
      widgets: cleanWidgets,
      defaultWidgets: buildDynamicDefaultLayoutForContext(secCtx, perspective),
      availableWidgets: authorizedWidgets,
      removedWidgetIds: [],
      savedFilters: dto.savedFilters ?? null,
      updatedAt: now.toISOString(),
    };
  }

  async resetLayout(
    userId: string,
    workspaceId: string,
    perspectiveInput?: string,
  ): Promise<ResolvedLayoutResponse> {
    const { secCtx, perspective } = await this.assertPerspectiveAuthorized(
      userId,
      workspaceId,
      perspectiveInput,
    );

    try {
      if (typeof (this.prisma as any).userDashboardLayout?.deleteMany === 'function') {
        await (this.prisma as any).userDashboardLayout.deleteMany({
          where: { userId, workspaceId, perspective },
        });
      }
    } catch (err) {
      if (!this.devStore?.isDatabaseConnectionError(err)) throw err;
    }

    if (this.devStore?.isDevModeActive()) {
      this.devStore.userDashboardLayouts.delete(`${userId}:${workspaceId}:${perspective}`);
    }

    return this.getLayout(userId, workspaceId, perspective);
  }
}
