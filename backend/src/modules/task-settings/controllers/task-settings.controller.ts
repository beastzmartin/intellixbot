import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { TaskSettingsService } from '../services/task-settings.service';
import { TaskConfigurationService } from '../services/task-configuration.service';
import { TaskRemindersService } from '../services/task-reminders.service';
import {
  CreateTaskApprovalRuleDto,
  CreateTimeTrackingRuleDto,
  PreviewDeadlineDto,
  ReorderApprovalRulesDto,
  SetPersonalDueTimeDto,
  SetWorkspaceDueTimeDto,
  SimulateApprovalRuleDto,
  UpdateApprovalPolicyDto,
  UpdateChecklistPolicyDto,
  UpdateFiltersDefaultsPolicyDto,
  UpdatePersonalTaskPreferencesDto,
  UpdateRemindersSettingsDto,
  UpdateTaskApprovalRuleDto,
  UpdateTimeTrackingPolicyDto,
  UpdateTimeTrackingRuleDto,
  UpdateWorkloadPolicyDto,
  UpsertScopedConfigOverrideDto,
} from '../dto/task-settings.dto';
import { PREDEFINED_TASK_FILTER_DEFINITIONS } from '../task-settings.constants';

@ApiTags('Task Settings & Configuration')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class TaskSettingsController {
  constructor(
    private readonly taskSettingsService: TaskSettingsService,
    private readonly configService: TaskConfigurationService,
    private readonly remindersService: TaskRemindersService,
  ) {}

  @Get('workspaces/:workspaceId/task-settings')
  @ApiOperation({ summary: 'Get centralized Workspace Task Settings with hierarchy sources and user capabilities' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  @ApiQuery({ name: 'departmentId', required: false })
  @ApiQuery({ name: 'projectId', required: false })
  @ApiQuery({ name: 'templateId', required: false })
  async getWorkspaceTaskSettings(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('departmentId') departmentId?: string,
    @Query('projectId') projectId?: string,
    @Query('templateId') templateId?: string,
  ) {
    return this.taskSettingsService.getWorkspaceTaskSettingsBundle(userId, workspaceId, {
      departmentId,
      projectId,
      templateId,
    });
  }

  @Get('workspaces/:workspaceId/task-settings/effective')
  @ApiOperation({ summary: 'Resolve effective configuration hierarchy for a specific department, project, template, or task context' })
  async resolveEffectiveConfiguration(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('departmentId') departmentId?: string,
    @Query('projectId') projectId?: string,
    @Query('templateId') templateId?: string,
  ) {
    return this.configService.resolveEffectiveConfigurationForActor(userId, workspaceId, {
      departmentId,
      projectId,
      templateId,
    });
  }

  // TAB 01 — REMINDERS
  @Patch('workspaces/:workspaceId/task-settings/reminders')
  @ApiOperation({ summary: 'Update workspace Task Reminder settings' })
  async updateRemindersSettings(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateRemindersSettingsDto,
  ) {
    return this.taskSettingsService.updateRemindersSettings(userId, workspaceId, dto);
  }

  @Get('workspaces/:workspaceId/task-settings/reminders/estimate')
  @ApiOperation({ summary: 'Estimate WhatsApp reminder message usage across workspace' })
  async estimateWhatsAppReminderUsage(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.taskSettingsService.estimateWhatsAppReminderUsage(workspaceId, userId);
  }

  @Post('workspaces/:workspaceId/task-settings/reminders/dispatch-due')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Trigger workspace-scoped due reminder delivery check (admin only)' })
  async dispatchDueReminders(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.remindersService.dispatchWorkspaceDueReminders(userId, workspaceId);
  }

  // TAB 02 — APPROVAL
  @Patch('workspaces/:workspaceId/task-settings/approval')
  @ApiOperation({ summary: 'Update master Task Approval policy settings' })
  async updateApprovalPolicy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateApprovalPolicyDto,
  ) {
    return this.taskSettingsService.updateApprovalPolicy(userId, workspaceId, dto);
  }

  @Get('workspaces/:workspaceId/task-settings/approval-rules')
  @ApiOperation({ summary: 'List dynamic Task Approval Rules in deterministic evaluation order' })
  async listApprovalRules(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.taskSettingsService.listApprovalRules(
      userId,
      workspaceId,
      includeArchived === 'true',
    );
  }

  @Post('workspaces/:workspaceId/task-settings/approval-rules')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a dynamic Task Approval Rule' })
  async createApprovalRule(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateTaskApprovalRuleDto,
  ) {
    return this.taskSettingsService.createApprovalRule(userId, workspaceId, dto);
  }

  @Patch('workspaces/:workspaceId/task-settings/approval-rules/reorder')
  @ApiOperation({ summary: 'Reorder Task Approval Rules priority precedence' })
  async reorderApprovalRules(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: ReorderApprovalRulesDto,
  ) {
    return this.taskSettingsService.reorderApprovalRules(userId, workspaceId, dto);
  }

  @Post('workspaces/:workspaceId/task-settings/approval-rules/:ruleId/simulate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Test / simulate a Task Approval Rule against task attributes' })
  async simulateApprovalRule(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('ruleId') ruleId: string,
    @Body() dto: SimulateApprovalRuleDto,
  ) {
    return this.taskSettingsService.simulateApprovalRule(userId, workspaceId, ruleId, dto);
  }

  @Patch('task-settings/approval-rules/:ruleId')
  @ApiOperation({ summary: 'Update a Task Approval Rule' })
  async updateApprovalRule(
    @CurrentUser('id') userId: string,
    @Param('ruleId') ruleId: string,
    @Body() dto: UpdateTaskApprovalRuleDto,
  ) {
    return this.taskSettingsService.updateApprovalRule(userId, ruleId, dto);
  }

  @Delete('task-settings/approval-rules/:ruleId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive a Task Approval Rule safely without losing historical logs' })
  async archiveApprovalRule(
    @CurrentUser('id') userId: string,
    @Param('ruleId') ruleId: string,
  ) {
    return this.taskSettingsService.deleteOrArchiveApprovalRule(userId, ruleId);
  }

  // TAB 03 — CHECKLISTS
  @Patch('workspaces/:workspaceId/task-settings/checklists')
  @ApiOperation({ summary: 'Update workspace Checklist policies (page toggle, auto-complete, blocker, per-item approval & proof)' })
  async updateChecklistPolicy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateChecklistPolicyDto,
  ) {
    return this.taskSettingsService.updateChecklistPolicy(userId, workspaceId, dto);
  }

  // TAB 04 — FILTERS & DEFAULTS
  @Get('workspaces/:workspaceId/task-settings/due-time')
  @ApiOperation({ summary: 'Workspace default due time, own override and the time a new task gets' })
  async getDueTime(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.taskSettingsService.getDueTimeSettings(userId, workspaceId);
  }

  @Put('workspaces/:workspaceId/task-settings/due-time/workspace')
  @ApiOperation({ summary: 'Change the default due time for everyone. Existing tasks do not change' })
  async setWorkspaceDueTime(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: SetWorkspaceDueTimeDto,
  ) {
    return this.taskSettingsService.setWorkspaceDueTime(userId, workspaceId, dto);
  }

  @Put('workspaces/:workspaceId/task-settings/due-time/personal')
  @ApiOperation({ summary: 'Change only your own default due time in this workspace; null follows the workspace' })
  async setPersonalDueTime(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: SetPersonalDueTimeDto,
  ) {
    return this.taskSettingsService.setPersonalDueTime(userId, workspaceId, dto.time);
  }

  @Get('workspaces/:workspaceId/task-settings/due-time/resolve')
  @ApiOperation({ summary: 'Resolve a date, with or without a time, to the exact deadline a new task would get' })
  async previewDeadline(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() q: PreviewDeadlineDto,
  ) {
    return this.taskSettingsService.previewDeadline(userId, workspaceId, q);
  }

  @Get('workspaces/:workspaceId/task-settings/predefined-filters')
  @ApiOperation({ summary: 'List dynamic predefined task filter definitions' })
  async getPredefinedFilters(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.taskSettingsService.getPredefinedFilters(userId, workspaceId);
  }

  @Patch('workspaces/:workspaceId/task-settings/filters-defaults')
  @ApiOperation({ summary: 'Update workspace Default Due Time & Filter policies' })
  async updateFiltersDefaultsPolicy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateFiltersDefaultsPolicyDto,
  ) {
    return this.taskSettingsService.updateFiltersDefaultsPolicy(userId, workspaceId, dto);
  }

  @Patch('workspaces/:workspaceId/task-settings/personal-preferences')
  @ApiOperation({ summary: 'Update personal Just Me task preferences (personal due time override, personal default view)' })
  async updatePersonalTaskPreferences(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdatePersonalTaskPreferencesDto,
  ) {
    return this.taskSettingsService.updatePersonalTaskPreferences(userId, workspaceId, dto);
  }

  // TAB 05 — WORKLOAD
  @Patch('workspaces/:workspaceId/task-settings/workload')
  @ApiOperation({ summary: 'Update workspace Workload tiers, statuses, calculation mode, and overload actions' })
  async updateWorkloadPolicy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateWorkloadPolicyDto,
  ) {
    return this.taskSettingsService.updateWorkloadPolicy(userId, workspaceId, dto);
  }

  // TAB 06 — TIME TRACKING
  @Patch('workspaces/:workspaceId/task-settings/time-tracking')
  @ApiOperation({ summary: 'Update workspace automatic Time Tracking policy toggles and alert thresholds' })
  async updateTimeTrackingPolicy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateTimeTrackingPolicyDto,
  ) {
    return this.taskSettingsService.updateTimeTrackingPolicy(userId, workspaceId, dto);
  }

  @Get('workspaces/:workspaceId/task-settings/time-tracking-rules')
  @ApiOperation({ summary: 'List automatic time tracking rules in workspace' })
  async listTimeTrackingRules(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.taskSettingsService.listTimeTrackingRules(userId, workspaceId);
  }

  @Post('workspaces/:workspaceId/task-settings/time-tracking-rules')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create automatic time tracking rule' })
  async createTimeTrackingRule(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateTimeTrackingRuleDto,
  ) {
    return this.taskSettingsService.createTimeTrackingRule(userId, workspaceId, dto);
  }

  @Patch('task-settings/time-tracking-rules/:ruleId')
  @ApiOperation({ summary: 'Update automatic time tracking rule' })
  async updateTimeTrackingRule(
    @CurrentUser('id') userId: string,
    @Param('ruleId') ruleId: string,
    @Body() dto: UpdateTimeTrackingRuleDto,
  ) {
    return this.taskSettingsService.updateTimeTrackingRule(userId, ruleId, dto);
  }

  @Delete('task-settings/time-tracking-rules/:ruleId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete automatic time tracking rule' })
  async deleteTimeTrackingRule(
    @CurrentUser('id') userId: string,
    @Param('ruleId') ruleId: string,
  ) {
    return this.taskSettingsService.deleteTimeTrackingRule(userId, ruleId);
  }

  // SCOPED HIERARCHY OVERRIDES & AUDIT LOGS
  @Get('workspaces/:workspaceId/task-settings/overrides')
  @ApiOperation({ summary: 'List department/project/template task config overrides' })
  async listScopedOverrides(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('scopeType') scopeType?: string,
  ) {
    return this.taskSettingsService.listScopedOverrides(userId, workspaceId, scopeType);
  }

  @Put('workspaces/:workspaceId/task-settings/overrides')
  @ApiOperation({ summary: 'Create or update a department, project, or template task settings override' })
  async upsertScopedOverride(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertScopedConfigOverrideDto,
  ) {
    return this.taskSettingsService.upsertScopedOverride(userId, workspaceId, dto);
  }

  @Delete('workspaces/:workspaceId/task-settings/overrides')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset scoped overrides back to inherited defaults' })
  async resetScopedOverride(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('scopeType') scopeType: string,
    @Query('scopeId') scopeId: string,
  ) {
    return this.taskSettingsService.resetScopedOverride(userId, workspaceId, scopeType, scopeId);
  }

  @Get('workspaces/:workspaceId/task-settings/audit-logs')
  @ApiOperation({ summary: 'Get audit log trail of Task Settings changes' })
  async getAuditLogs(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('section') section?: string,
  ) {
    return this.taskSettingsService.getAuditLogs(userId, workspaceId, section);
  }
}
