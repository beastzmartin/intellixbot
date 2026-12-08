import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Param,
  Query,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiParam, ApiQuery } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { ProductivityViewsService } from '../services/productivity-views.service';
import {
  CreateSavedViewDto,
  ReorderSavedViewsDto,
  UpdateSavedViewDto,
  UpsertTaskTablePreferenceDto,
} from '../dto/view.dto';

@ApiTags('Productivity & Views')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class ProductivityViewsController {
  constructor(private readonly viewsService: ProductivityViewsService) { }

  @Get('me/tasks')
  @ApiOperation({ summary: 'Personal productivity task feed (today, upcoming, overdue, completed, following)' })
  @ApiQuery({
    name: 'filter',
    required: false,
    enum: ['today', 'upcoming', 'overdue', 'completed', 'following', 'all'],
    description: 'Productivity filter option',
  })
  @ApiQuery({
    name: 'workspaceId',
    required: false,
    description: 'Optional workspace UUID to isolate tasks to active workspace',
  })
  async getMyTasks(
    @CurrentUser('id') userId: string,
    @Query('filter') filter?: 'today' | 'upcoming' | 'overdue' | 'completed' | 'following' | 'all',
    @Query('workspaceId') workspaceId?: string,
  ) {
    return this.viewsService.getMyTasks(userId, filter, workspaceId);
  }

  @Get('workspaces/:workspaceId/dashboard-summary')
  @ApiOperation({ summary: 'Get workspace analytics, metrics and task distributions' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async getDashboardSummary(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.viewsService.getDashboardSummary(userId, workspaceId);
  }

  @Get('search')
  @ApiOperation({ summary: 'Cross-entity search within workspace (tasks, projects, lists)' })
  @ApiQuery({ name: 'workspaceId', required: true, description: 'Workspace UUID' })
  @ApiQuery({ name: 'q', required: true, description: 'Search query string' })
  async searchWorkspace(
    @CurrentUser('id') userId: string,
    @Query('workspaceId') workspaceId: string,
    @Query('q') query: string,
  ) {
    return this.viewsService.searchWorkspace(userId, workspaceId, query);
  }

  @Post('workspaces/:workspaceId/views')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a saved custom view' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async createSavedView(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateSavedViewDto,
  ) {
    return this.viewsService.createSavedView(userId, workspaceId, dto);
  }

  @Get('workspaces/:workspaceId/views')
  @ApiOperation({ summary: 'List saved views in workspace' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  @ApiQuery({ name: 'projectId', required: false, description: 'Optional project filter' })
  async listSavedViews(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('projectId') projectId?: string,
    @Query('viewType') viewType?: string,
  ) {
    // Keep Approval inbox & Attendance Calendar views isolated from generic Task views
    const views: any[] = await this.viewsService.listSavedViews(userId, workspaceId, projectId);
    if (viewType === 'APPROVALS') return views.filter((v) => v.viewType === 'APPROVALS');
    if (viewType === 'ATTENDANCE_CALENDAR') return views.filter((v) => v.viewType === 'ATTENDANCE_CALENDAR');
    return views.filter((v) => v.viewType !== 'APPROVALS' && v.viewType !== 'ATTENDANCE_CALENDAR');
  }

  @Get('views/:viewId')
  @ApiOperation({ summary: 'Get saved view details' })
  @ApiParam({ name: 'viewId', description: 'Saved View UUID' })
  async getSavedView(
    @CurrentUser('id') userId: string,
    @Param('viewId') viewId: string,
  ) {
    return this.viewsService.getSavedView(userId, viewId);
  }

  @Patch('views/:viewId')
  @ApiOperation({ summary: 'Update saved view configuration' })
  @ApiParam({ name: 'viewId', description: 'Saved View UUID' })
  async updateSavedView(
    @CurrentUser('id') userId: string,
    @Param('viewId') viewId: string,
    @Body() dto: UpdateSavedViewDto,
  ) {
    return this.viewsService.updateSavedView(userId, viewId, dto);
  }

  @Delete('views/:viewId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a saved view' })
  @ApiParam({ name: 'viewId', description: 'Saved View UUID' })
  async deleteSavedView(
    @CurrentUser('id') userId: string,
    @Param('viewId') viewId: string,
  ) {
    return this.viewsService.deleteSavedView(userId, viewId);
  }

  @Post('views/:viewId/duplicate')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Duplicate an existing saved view' })
  async duplicateSavedView(
    @CurrentUser('id') userId: string,
    @Param('viewId') viewId: string,
  ) {
    return this.viewsService.duplicateSavedView(userId, viewId);
  }

  @Patch('workspaces/:workspaceId/views/reorder')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reorder pinned and saved views in workspace' })
  async reorderSavedViews(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: ReorderSavedViewsDto,
  ) {
    return this.viewsService.reorderSavedViews(userId, workspaceId, dto.orderedViewIds);
  }

  @Get('workspaces/:workspaceId/views/preset/:presetKey')
  @ApiOperation({ summary: 'Execute a dynamic predefined task filter in workspace timezone' })
  async getPredefinedFilterTasks(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('presetKey') presetKey: string,
  ) {
    return this.viewsService.getPredefinedFilterTasks(userId, workspaceId, presetKey);
  }

  @Get('views/:viewId/tasks')
  @ApiOperation({ summary: 'Execute a saved view query returning matching tasks, facet counts, and view metadata' })
  @ApiParam({ name: 'viewId', description: 'Saved View ID' })
  async executeSavedViewTasks(
    @CurrentUser('id') userId: string,
    @Param('viewId') viewId: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.viewsService.executeSavedView(userId, viewId, {
      limit: limit ? parseInt(limit, 10) : undefined,
      offset: offset ? parseInt(offset, 10) : undefined,
    });
  }

  @Get('workspaces/:workspaceId/task-table-preferences')
  @ApiOperation({ summary: 'Get persisted task table columns/layout preferences for current user in workspace' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace ID' })
  @ApiQuery({ name: 'contextKey', required: false, description: 'View context key (default TASKS_HUB)' })
  async getTaskTablePreference(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('contextKey') contextKey?: string,
  ) {
    return this.viewsService.getTaskTablePreference(userId, workspaceId, contextKey || 'TASKS_HUB');
  }

  @Put('workspaces/:workspaceId/task-table-preferences')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Persist per-user task table columns, widths, order, sorting, and view mode preferences' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace ID' })
  async upsertTaskTablePreference(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertTaskTablePreferenceDto,
  ) {
    return this.viewsService.upsertTaskTablePreference(userId, workspaceId, dto);
  }
}
