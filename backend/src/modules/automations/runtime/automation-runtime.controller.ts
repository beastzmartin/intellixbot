import {
  ParseIntPipe,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { CentralWalletService } from '../../saas/core/central-wallet.service';
import { AutomationCatalogService } from './automation-catalog.service';
import { AutomationRuntimeService } from './automation-runtime.service';
import { AutomationStudioService } from './automation-studio.service';
import {
  AutomationCatalogQueryDto,
  CheckPublishAutomationDto,
  CompareAutomationVersionsQueryDto,
  RollbackAutomationDto,
  AutomationDashboardQueryDto,
  AutomationExecutionsQueryDto,
  CreateStudioAutomationDto,
  EstimateAutomationDto,
  SetAutomationStatusDto,
  CutoverAutomationDto,
  ListAutomationRunsQueryDto,
  PublishAutomationDto,
  ResolveAutomationStepDto,
  SaveAutomationDraftDto,
  StartAutomationRunDto,
  UpdateAutomationSpendDto,
} from './automation-runtime.dto';

@ApiTags('Automations')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class AutomationStudioController {
  constructor(
    private readonly studio: AutomationStudioService,
    private readonly runtime: AutomationRuntimeService,
    private readonly wallet: CentralWalletService,
    private readonly authz: AuthorizationService,
    private readonly catalog: AutomationCatalogService,
  ) {}

  @Get('workspaces/:workspaceId/automations/catalog')
  @ApiOperation({ summary: 'Rules you may see, with search, filters and paging (both engines)' })
  catalogList(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Query() q: AutomationCatalogQueryDto,
  ) {
    return this.catalog.catalog(u, ws, q);
  }

  @Get('workspaces/:workspaceId/automations/dashboard')
  @ApiOperation({
    summary: 'Rule and execution totals for a window; counts use the same visibility as the lists',
  })
  dashboard(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Query() q: AutomationDashboardQueryDto,
  ) {
    return this.catalog.dashboard(u, ws, q.days ?? 7);
  }

  @Get('workspaces/:workspaceId/automations/executions')
  @ApiOperation({ summary: 'Executions of both engines in the dashboard window, newest first' })
  executions(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Query() q: AutomationExecutionsQueryDto,
  ) {
    return this.catalog.executions(u, ws, q);
  }

  @Post('workspaces/:workspaceId/automations/estimate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Cost classification and current estimate per step (preview only, never authorizes spend)',
  })
  estimate(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Body() dto: EstimateAutomationDto,
  ) {
    return this.catalog.estimate(u, ws, dto.definition);
  }

  @Post('automations/:automationId/duplicate')
  @ApiOperation({ summary: 'Copy a rule into a new Studio draft' })
  duplicate(@CurrentUser('id') u: string, @Param('automationId', ParseUUIDPipe) id: string) {
    return this.catalog.duplicate(u, id);
  }

  @Delete('automations/:automationId')
  @ApiOperation({
    summary: 'Delete a rule that was never published and never ran (archive anything with history)',
  })
  remove(@CurrentUser('id') u: string, @Param('automationId', ParseUUIDPipe) id: string) {
    return this.catalog.remove(u, id);
  }

  @Post('automations/:automationId/status')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Activate, pause or archive, only if the status is still the one you saw',
  })
  setStatus(
    @CurrentUser('id') u: string,
    @Param('automationId', ParseUUIDPipe) id: string,
    @Body() dto: SetAutomationStatusDto,
  ) {
    return this.studio.setStatus(u, id, dto);
  }

  @Post('workspaces/:workspaceId/automations/studio')
  @ApiOperation({ summary: 'Create an Automation Studio rule (draft)' })
  create(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Body() dto: CreateStudioAutomationDto,
  ) {
    return this.studio.createStudioRule(u, ws, dto);
  }

  @Put('automations/:automationId/draft')
  @ApiOperation({ summary: 'Save the draft (compare-and-set on draftRevision)' })
  saveDraft(
    @CurrentUser('id') u: string,
    @Param('automationId', ParseUUIDPipe) id: string,
    @Body() dto: SaveAutomationDraftDto,
  ) {
    return this.studio.saveDraft(u, id, dto);
  }

  @Post('automations/:automationId/publish')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Publish the draft as a new immutable version' })
  publish(
    @CurrentUser('id') u: string,
    @Param('automationId', ParseUUIDPipe) id: string,
    @Body() dto: PublishAutomationDto,
  ) {
    return this.studio.publish(u, id, dto);
  }

  @Post('automations/:automationId/publish-check')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Run every publish check (validation, references, sub-workflow chain, schedule, budget vs worst-case run cost) without publishing',
  })
  checkPublish(
    @CurrentUser('id') u: string,
    @Param('automationId', ParseUUIDPipe) id: string,
    @Body() dto: CheckPublishAutomationDto,
  ) {
    return this.studio.checkPublish(u, id, dto.definition);
  }

  @Get('automations/:automationId/versions')
  @ApiOperation({ summary: 'Published versions, newest first, with lineage and run counts' })
  versions(@CurrentUser('id') u: string, @Param('automationId', ParseUUIDPipe) id: string) {
    return this.studio.listVersions(u, id);
  }

  @Get('automations/:automationId/versions/compare')
  @ApiOperation({ summary: 'Differences between two versions, or a version and the draft' })
  compareVersions(
    @CurrentUser('id') u: string,
    @Param('automationId', ParseUUIDPipe) id: string,
    @Query() q: CompareAutomationVersionsQueryDto,
  ) {
    return this.studio.compare(u, id, q.from, q.to);
  }

  @Get('automations/:automationId/versions/:version')
  @ApiOperation({ summary: 'One published version and its definition' })
  version(
    @CurrentUser('id') u: string,
    @Param('automationId', ParseUUIDPipe) id: string,
    @Param('version', ParseIntPipe) version: number,
  ) {
    return this.studio.getVersion(u, id, version);
  }

  @Post('automations/:automationId/rollback')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Publish an earlier version again as a new version, revalidated under current policies; running instances keep their version',
  })
  rollback(
    @CurrentUser('id') u: string,
    @Param('automationId', ParseUUIDPipe) id: string,
    @Body() dto: RollbackAutomationDto,
  ) {
    return this.studio.rollback(u, id, dto);
  }

  @Post('automations/:automationId/cutover')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Move a classic rule to the Studio engine (one engine per rule)' })
  cutover(
    @CurrentUser('id') u: string,
    @Param('automationId', ParseUUIDPipe) id: string,
    @Body() dto: CutoverAutomationDto,
  ) {
    return this.studio.cutover(u, id, dto);
  }

  @Post('automations/:automationId/webhook-endpoint')
  @ApiOperation({
    summary: 'Create or rotate the signed webhook endpoint; the secret is shown once',
  })
  webhookEndpoint(@CurrentUser('id') u: string, @Param('automationId', ParseUUIDPipe) id: string) {
    return this.studio.issueWebhookEndpoint(u, id);
  }

  @Post('automations/:automationId/runs')
  @ApiOperation({ summary: 'Start a run of an on-demand automation' })
  start(
    @CurrentUser('id') u: string,
    @Param('automationId', ParseUUIDPipe) id: string,
    @Body() dto: StartAutomationRunDto,
  ) {
    return this.studio.startManual(u, id, dto);
  }

  @Get('workspaces/:workspaceId/automation-runs')
  @ApiOperation({ summary: 'Runs of this workspace, newest first' })
  list(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Query() q: ListAutomationRunsQueryDto,
  ) {
    return this.runtime.listRuns(u, ws, q);
  }

  @Get('automation-runs/:runId')
  @ApiOperation({ summary: 'One run: execution state, billing state and steps' })
  get(@CurrentUser('id') u: string, @Param('runId', ParseUUIDPipe) runId: string) {
    return this.runtime.getRun(u, runId);
  }

  @Post('automation-runs/:runId/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentUser('id') u: string, @Param('runId', ParseUUIDPipe) runId: string) {
    return this.runtime.cancelRun(u, runId);
  }

  @Post('automation-runs/:runId/resume')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resume a run paused for funds, after re-checking every control' })
  resume(@CurrentUser('id') u: string, @Param('runId', ParseUUIDPipe) runId: string) {
    return this.runtime.resumeRun(u, runId);
  }

  @Post('automation-runs/:runId/steps/:stepId/retry')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Retry a dead-lettered step' })
  retry(
    @CurrentUser('id') u: string,
    @Param('runId', ParseUUIDPipe) runId: string,
    @Param('stepId', ParseUUIDPipe) stepId: string,
  ) {
    return this.runtime.retryStep(u, runId, stepId);
  }

  @Post('automation-runs/:runId/steps/:stepId/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Confirm the outcome of a step whose provider result was unknown (settles or releases its hold)',
  })
  resolve(
    @CurrentUser('id') u: string,
    @Param('runId', ParseUUIDPipe) runId: string,
    @Param('stepId', ParseUUIDPipe) stepId: string,
    @Body() dto: ResolveAutomationStepDto,
  ) {
    return this.runtime.resolveStep(u, runId, stepId, dto.outcome);
  }

  @Get('workspaces/:workspaceId/billing/automation-spend')
  @ApiOperation({ summary: 'Automation spending pause and monthly budget' })
  async spend(@CurrentUser('id') u: string, @Param('workspaceId', ParseUUIDPipe) ws: string) {
    await this.authz.assertPermission(u, PermissionKey.BILLING_VIEW, { workspaceId: ws });
    return this.wallet.getControl(ws, 'AUTOMATION');
  }

  @Put('workspaces/:workspaceId/billing/automation-spend')
  @ApiOperation({ summary: 'Pause automation spending or set a monthly budget' })
  async setSpend(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Body() dto: UpdateAutomationSpendDto,
  ) {
    await this.authz.assertPermission(u, PermissionKey.BILLING_MANAGE, { workspaceId: ws });
    return this.wallet.setControl(ws, 'AUTOMATION', dto, u);
  }
}

/** Public: authenticated by the endpoint's HMAC signature, not by a session. */
@ApiTags('Automations')
@Controller()
export class AutomationWebhookController {
  constructor(private readonly studio: AutomationStudioService) {}

  @Post('automations/webhooks/:endpointId')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Signed webhook into an Automation Studio rule' })
  receive(
    @Param('endpointId', ParseUUIDPipe) endpointId: string,
    @Headers() headers: Record<string, string | undefined>,
    @Req() req: Request & { rawBody?: Buffer },
  ) {
    return this.studio.receiveWebhook(
      endpointId,
      headers,
      req.rawBody ? req.rawBody.toString('utf8') : null,
    );
  }
}
