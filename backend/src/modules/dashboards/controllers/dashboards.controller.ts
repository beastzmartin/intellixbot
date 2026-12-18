import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiParam, ApiQuery } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { DashboardsService } from '../services/dashboards.service';
import { DashboardStatisticsService } from '../services/dashboard-statistics.service';
import { DashboardLayoutService } from '../services/dashboard-layout.service';
import { SmartActionCenterService } from '../services/smart-action-center.service';
import { DashboardTelemetryService } from '../services/dashboard-telemetry.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  CreateDashboardDto,
  UpdateDashboardDto,
  CreateWidgetDto,
  UpdateWidgetDto,
  DashboardOverviewQueryDto,
  SaveDashboardLayoutDto,
  ResetDashboardLayoutDto,
  ActionCenterQueryDto,
  SnoozeActionItemDto,
  DismissActionItemDto,
} from '../dto/dashboard.dto';

@ApiTags('Dashboards')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class DashboardsController {
  constructor(
    private readonly dashboardsService: DashboardsService,
    private readonly dashboardStats: DashboardStatisticsService,
    private readonly layoutService: DashboardLayoutService,
    private readonly actionCenterService: SmartActionCenterService,
    private readonly telemetryService: DashboardTelemetryService,
    private readonly authz: AuthorizationService,
  ) { }

  @Get('workspaces/:workspaceId/dashboards/overview')
  @Throttle({ default: { limit: 180, ttl: 60_000 } })
  @ApiOperation({ summary: 'Retrieve authorized role-specific dashboard statistics, charts, Action Center, and filtered sections' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace ID' })
  async getDashboardOverview(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: DashboardOverviewQueryDto,
  ) {
    return this.dashboardStats.getPerspectiveOverview(userId, workspaceId, query);
  }

  @Get('workspaces/:workspaceId/dashboards/catalog')
  @ApiOperation({ summary: 'List widget descriptors supported across dashboard perspectives' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace ID' })
  async getDashboardWidgetCatalog(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    await this.dashboardsService.resolveWorkspaceDashboards(userId, workspaceId);
    return this.dashboardStats.getWidgetCatalog();
  }

  @Get('workspaces/:workspaceId/dashboards/widgets/catalog')
  @ApiOperation({ summary: 'List dynamically authorized widgets for current user, workspace, and perspective' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace ID' })
  @ApiQuery({ name: 'perspective', required: false })
  async getAuthorizedWidgetsForPerspective(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('perspective') perspective?: string,
  ) {
    return this.layoutService.getAuthorizedWidgetCatalog(userId, workspaceId, perspective);
  }

  @Get('workspaces/:workspaceId/dashboards/filters/options')
  @ApiOperation({ summary: 'List authorized filter dropdown options scoped for user and perspective' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace ID' })
  @ApiQuery({ name: 'perspective', required: false })
  async getFilterOptions(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('perspective') perspective?: string,
  ) {
    return this.dashboardStats.getAuthorizedFilterOptions(userId, workspaceId, perspective);
  }

  @Get('workspaces/:workspaceId/dashboards/layout')
  @ApiOperation({ summary: 'Get persisted or dynamic default widget layout for user, workspace, and perspective' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace ID' })
  @ApiQuery({ name: 'perspective', required: false })
  async getDashboardLayout(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('perspective') perspective?: string,
  ) {
    return this.layoutService.getLayout(userId, workspaceId, perspective);
  }

  @Put('workspaces/:workspaceId/dashboards/layout')
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Save validated customized widget layout with permission and optimistic concurrency checks' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace ID' })
  async saveDashboardLayout(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: SaveDashboardLayoutDto,
  ) {
    return this.layoutService.saveLayout(userId, workspaceId, dto);
  }

  @Post('workspaces/:workspaceId/dashboards/layout/reset')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset customized dashboard layout back to role/capability default preset' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace ID' })
  async resetDashboardLayout(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: ResetDashboardLayoutDto,
  ) {
    return this.layoutService.resetLayout(userId, workspaceId, dto.perspective);
  }

  @Get('workspaces/:workspaceId/dashboards/action-center')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ApiOperation({ summary: 'Get prioritized, deduplicated Smart Action Center items for authorized perspective' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace ID' })
  async getActionCenter(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: ActionCenterQueryDto,
  ) {
    return this.actionCenterService.getActionCenter(userId, workspaceId, query);
  }

  @Post('workspaces/:workspaceId/dashboards/action-center/:actionKey/snooze')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Snooze an Action Center item without modifying underlying business record due dates' })
  async snoozeActionItem(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('actionKey') actionKey: string,
    @Body() dto: SnoozeActionItemDto,
  ) {
    return this.actionCenterService.snoozeActionItem(userId, workspaceId, decodeURIComponent(actionKey), dto);
  }

  @Post('workspaces/:workspaceId/dashboards/action-center/:actionKey/dismiss')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Dismiss an informational Action Center item (critical items cannot be dismissed)' })
  async dismissActionItem(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('actionKey') actionKey: string,
    @Body() dto: DismissActionItemDto,
  ) {
    return this.actionCenterService.dismissActionItem(
      userId,
      workspaceId,
      decodeURIComponent(actionKey),
      dto.category,
    );
  }

  @Post('workspaces/:workspaceId/dashboards/action-center/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore snoozed or dismissed Action Center items' })
  async restoreActionItems(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() body?: { actionKey?: string },
  ) {
    return this.actionCenterService.restoreActionStates(userId, workspaceId, body?.actionKey);
  }

  @Get('workspaces/:workspaceId/dashboards/telemetry')
  @ApiOperation({ summary: 'Inspect rolling operational latency, cache hit rate, and auth denial metrics (Owner/Admin only)' })
  async getDashboardTelemetry(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    const secCtx = await this.authz.resolveUserSecurityContext(userId, workspaceId);
    if (
      !secCtx.isOwner &&
      !secCtx.effectivePermissions.includes(PermissionKey.SETTINGS_UPDATE) &&
      !secCtx.effectivePermissions.includes(PermissionKey.WORKSPACE_UPDATE) &&
      !secCtx.effectivePermissions.includes(PermissionKey.WORKSPACE_ROLES_UPDATE)
    ) {
      throw new ForbiddenException({
        code: 'TELEMETRY_FORBIDDEN',
        message: 'Dashboard operational telemetry requires Owner or Administrator privileges.',
      });
    }
    return this.telemetryService.getSnapshot();
  }

  @Get('workspaces/:workspaceId/dashboards/resolve')
  @ApiOperation({ summary: 'Resolve eligible dashboards and active perspective for user in workspace' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace ID' })
  @ApiQuery({ name: 'view', required: false, description: 'Optional requested dashboard perspective key' })
  async resolveDashboards(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('view') view?: string,
  ) {
    return this.dashboardsService.resolveWorkspaceDashboards(userId, workspaceId, view);
  }

  @Post('workspaces/:workspaceId/dashboards')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a customizable dashboard' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async createDashboard(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateDashboardDto,
  ) {
    return this.dashboardsService.createDashboard(userId, workspaceId, dto);
  }

  @Get('workspaces/:workspaceId/dashboards')
  @ApiOperation({ summary: 'List all dashboards accessible to user in workspace' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async listDashboards(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.dashboardsService.listDashboards(userId, workspaceId);
  }

  @Get('dashboards/:dashboardId')
  @ApiOperation({ summary: 'Get dashboard metadata and widget definitions' })
  @ApiParam({ name: 'dashboardId', description: 'Dashboard UUID' })
  async getDashboard(
    @CurrentUser('id') userId: string,
    @Param('dashboardId') dashboardId: string,
  ) {
    return this.dashboardsService.getDashboard(userId, dashboardId);
  }

  @Patch('dashboards/:dashboardId')
  @ApiOperation({ summary: 'Update dashboard settings' })
  @ApiParam({ name: 'dashboardId', description: 'Dashboard UUID' })
  async updateDashboard(
    @CurrentUser('id') userId: string,
    @Param('dashboardId') dashboardId: string,
    @Body() dto: UpdateDashboardDto,
  ) {
    return this.dashboardsService.updateDashboard(userId, dashboardId, dto);
  }

  @Delete('dashboards/:dashboardId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a dashboard' })
  @ApiParam({ name: 'dashboardId', description: 'Dashboard UUID' })
  async deleteDashboard(
    @CurrentUser('id') userId: string,
    @Param('dashboardId') dashboardId: string,
  ) {
    return this.dashboardsService.deleteDashboard(userId, dashboardId);
  }

  @Post('dashboards/:dashboardId/widgets')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add a new widget to dashboard' })
  @ApiParam({ name: 'dashboardId', description: 'Dashboard UUID' })
  async addWidget(
    @CurrentUser('id') userId: string,
    @Param('dashboardId') dashboardId: string,
    @Body() dto: CreateWidgetDto,
  ) {
    return this.dashboardsService.addWidget(userId, dashboardId, dto);
  }

  @Patch('dashboard-widgets/:widgetId')
  @ApiOperation({ summary: 'Update widget layout or settings' })
  @ApiParam({ name: 'widgetId', description: 'Widget UUID' })
  async updateWidget(
    @CurrentUser('id') userId: string,
    @Param('widgetId') widgetId: string,
    @Body() dto: UpdateWidgetDto,
  ) {
    return this.dashboardsService.updateWidget(userId, widgetId, dto);
  }

  @Delete('dashboard-widgets/:widgetId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove widget from dashboard' })
  @ApiParam({ name: 'widgetId', description: 'Widget UUID' })
  async deleteWidget(
    @CurrentUser('id') userId: string,
    @Param('widgetId') widgetId: string,
  ) {
    return this.dashboardsService.deleteWidget(userId, widgetId);
  }

  @Post('dashboards/:dashboardId/query')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Execute queries for all widgets on the dashboard' })
  @ApiParam({ name: 'dashboardId', description: 'Dashboard UUID' })
  async queryDashboardData(
    @CurrentUser('id') userId: string,
    @Param('dashboardId') dashboardId: string,
  ) {
    return this.dashboardsService.queryDashboardData(userId, dashboardId);
  }
}
