import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import {
  Admin,
  AdminContext,
  Can,
  PlatformController,
  Sensitive,
} from '../../saas/platform/platform-admin.guard';
import { AutomationAnalyticsService } from './automation-analytics.service';
import { AutomationGovernanceService } from './automation-governance.service';
import { AutomationSimulationService } from './automation-simulation.service';
import { AutomationTemplatesService } from './automation-templates.service';
import {
  AutomationAnalyticsQueryDto,
  AutomationHistoryQueryDto,
  AutomationTemplatesQueryDto,
  CloneAutomationTemplateDto,
  GlobalAutomationTemplateDto,
  SaveAutomationTemplateDto,
  SimulateAutomationDto,
  TransferAutomationOwnerDto,
  UpdatePlatformAutomationControlsDto,
  UpdateWorkspaceAutomationControlsDto,
} from './governance.dto';

/** Automation Studio Part 7: templates, Testing Studio, history and analytics, workspace controls. */
@ApiTags('Automations')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class AutomationGovernanceController {
  constructor(
    private readonly governance: AutomationGovernanceService,
    private readonly templates: AutomationTemplatesService,
    private readonly simulation: AutomationSimulationService,
    private readonly analytics: AutomationAnalyticsService,
  ) {}

  @Get('workspaces/:workspaceId/automations/controls')
  @ApiOperation({
    summary: 'Automation controls of this workspace (and the platform limits that apply)',
  })
  controls(@CurrentUser('id') u: string, @Param('workspaceId', ParseUUIDPipe) ws: string) {
    return this.governance.workspaceView(u, ws);
  }

  @Put('workspaces/:workspaceId/automations/controls')
  @ApiOperation({
    summary: 'Change workspace automation controls, emergency pause or spending limits',
  })
  updateControls(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Body() dto: UpdateWorkspaceAutomationControlsDto,
  ) {
    return this.governance.updateWorkspace(u, ws, dto);
  }

  @Get('workspaces/:workspaceId/automations/templates')
  @ApiOperation({ summary: 'Templates this workspace can use' })
  listTemplates(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Query() q: AutomationTemplatesQueryDto,
  ) {
    return this.templates.list(u, ws, q);
  }

  @Get('workspaces/:workspaceId/automations/templates/:templateId')
  @ApiOperation({ summary: 'One template with its workflow' })
  getTemplate(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Param('templateId', ParseUUIDPipe) id: string,
  ) {
    return this.templates.get(u, ws, id);
  }

  @Post('workspaces/:workspaceId/automations/templates/:templateId/clone')
  @ApiOperation({ summary: 'Create a private draft from a template' })
  clone(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Param('templateId', ParseUUIDPipe) id: string,
    @Body() dto: CloneAutomationTemplateDto,
  ) {
    return this.templates.clone(u, ws, id, dto);
  }

  @Delete('workspaces/:workspaceId/automations/templates/:templateId')
  @ApiOperation({ summary: 'Archive a workspace template' })
  archiveTemplate(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Param('templateId', ParseUUIDPipe) id: string,
  ) {
    return this.templates.archiveWorkspaceTemplate(u, ws, id);
  }

  @Post('automations/:automationId/save-as-template')
  @ApiOperation({ summary: 'Save this workflow as a workspace template (ids become placeholders)' })
  saveAsTemplate(
    @CurrentUser('id') u: string,
    @Param('automationId', ParseUUIDPipe) id: string,
    @Body() dto: SaveAutomationTemplateDto,
  ) {
    return this.templates.saveFromRule(u, id, dto);
  }

  @Post('automations/:automationId/simulate')
  @ApiOperation({ summary: 'Testing Studio: simulate a run without side effects' })
  simulate(
    @CurrentUser('id') u: string,
    @Param('automationId', ParseUUIDPipe) id: string,
    @Body() dto: SimulateAutomationDto,
  ) {
    return this.simulation.simulate(u, id, dto as never);
  }

  @Post('automations/:automationId/owner')
  @ApiOperation({ summary: 'Transfer ownership of an automation' })
  transfer(
    @CurrentUser('id') u: string,
    @Param('automationId', ParseUUIDPipe) id: string,
    @Body() dto: TransferAutomationOwnerDto,
  ) {
    return this.governance.transferOwnership(u, id, dto.userId);
  }

  @Get('workspaces/:workspaceId/automations/history')
  @ApiOperation({ summary: 'Paged execution history with timing, retries, failures and charges' })
  history(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Query() q: AutomationHistoryQueryDto,
  ) {
    return this.analytics.history(u, ws, q);
  }

  @Get('workspaces/:workspaceId/automations/analytics')
  @ApiOperation({ summary: 'Automation performance, reliability, usage and spend' })
  metrics(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Query() q: AutomationAnalyticsQueryDto,
  ) {
    return this.analytics.metrics(u, ws, q);
  }

  @Get('workspaces/:workspaceId/automations/reconciliation')
  @ApiOperation({ summary: 'Automation spend reconciled against the wallet ledger (billing.view)' })
  reconciliation(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Query() q: AutomationAnalyticsQueryDto,
  ) {
    return this.analytics.reconciliation(u, ws, q);
  }
}

/** Super Admin automation controls. Platform privileges are separate from every workspace role. */
@ApiTags('Platform Automations')
@PlatformController()
@Controller('platform/automations')
export class PlatformAutomationController {
  constructor(
    private readonly governance: AutomationGovernanceService,
    private readonly templates: AutomationTemplatesService,
  ) {}

  @Get('controls')
  @Can('automations.read')
  @ApiOperation({ summary: 'Platform-wide automation policy' })
  controls() {
    return this.governance.platformView(null);
  }

  @Put('controls')
  @Can('automations.manage')
  @Sensitive()
  @ApiOperation({
    summary: 'Change the platform-wide policy or pause execution or spending everywhere',
  })
  update(@Admin() a: AdminContext, @Body() dto: UpdatePlatformAutomationControlsDto) {
    return this.governance.updatePlatform(a, null, dto);
  }

  @Get('workspaces/:workspaceId/controls')
  @Can('automations.read')
  @ApiOperation({ summary: 'Automation availability and limits for one workspace' })
  workspace(@Param('workspaceId', ParseUUIDPipe) ws: string) {
    return this.governance.platformView(ws);
  }

  @Put('workspaces/:workspaceId/controls')
  @Can('automations.manage')
  @Sensitive()
  @ApiOperation({
    summary: 'Set availability and limits for one workspace, or pause its execution',
  })
  updateWorkspace(
    @Admin() a: AdminContext,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Body() dto: UpdatePlatformAutomationControlsDto,
  ) {
    return this.governance.updatePlatform(a, ws, dto);
  }

  @Get('queue')
  @Can('automations.read')
  @ApiOperation({ summary: 'Automation queue monitor' })
  queue() {
    return this.governance.queue();
  }

  @Get('finance')
  @Can('automations.finance')
  @ApiOperation({
    summary: 'Automation customer charges, provider cost and margin (where recorded)',
  })
  finance(@Query('from') from?: string, @Query('to') to?: string) {
    const t = to ? new Date(to) : new Date();
    const f = from ? new Date(from) : new Date(t.getTime() - 30 * 86_400_000);
    if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime()) || f >= t)
      throw new BadRequestException({
        code: 'WINDOW_INVALID',
        message: 'Use ISO dates with from before to.',
      });
    return this.governance.finance(f, t);
  }

  @Get('templates')
  @Can('automations.read')
  @ApiOperation({ summary: 'Global automation templates' })
  listTemplates() {
    return this.templates.listGlobal();
  }

  @Post('templates')
  @Can('automations.manage')
  @ApiOperation({ summary: 'Create a global template' })
  createTemplate(@Admin() a: AdminContext, @Body() dto: GlobalAutomationTemplateDto) {
    return this.templates.upsertGlobal(a, null, dto);
  }

  @Put('templates/:templateId')
  @Can('automations.manage')
  @ApiOperation({ summary: 'Change, publish or archive a global template' })
  updateTemplate(
    @Admin() a: AdminContext,
    @Param('templateId', ParseUUIDPipe) id: string,
    @Body() dto: GlobalAutomationTemplateDto,
  ) {
    return this.templates.upsertGlobal(a, id, dto);
  }
}
