import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  Admin,
  AdminContext,
  Can,
  PlatformController,
  Sensitive,
} from '../../saas/platform/platform-admin.guard';
import { JsonSchema } from '../core/json-schema';
import { AiAlertsService } from './ai-alerts.service';
import { AiAnalyticsService, toCsv } from './ai-analytics.service';
import { AiBillingService } from './ai-billing.service';
import { AiControlAdminService } from './ai-control-admin.service';
import { AiCreditsService } from './ai-credits.service';
import { AiOpsService } from './ai-ops.service';
import { AiControlConfig } from './control.core';
import {
  AccountOptionsDto,
  AccountsQueryDto,
  AddonPlanDto,
  AdjustCreditsDto,
  AlertsQueryDto,
  AuditHistoryQueryDto,
  BillingRequestsQueryDto,
  ControlledTestDto,
  ControlledTestPreflightDto,
  DecideBillingRequestDto,
  ExportQueryDto,
  ModelOverrideByIdDto,
  RefundDto,
  TrendQueryDto,
  UsageInvoiceDto,
  WorkspaceListQueryDto,
  WorkspaceSettingsAdminDto,
  BreakdownQueryDto,
  ControlSettingsDto,
  DecideOrderDto,
  DefaultsDto,
  VoiceSettingsDto,
  EntriesQueryDto,
  ExplainQueryDto,
  FxRateDto,
  KeyStateDto,
  KillSwitchDto,
  ModelsQueryDto,
  ModelUpdateDto,
  PlanAllowanceDto,
  PlatformLimitDto,
  PlatformPolicyDto,
  PlaygroundDto,
  ReasonDto,
  RequestLogQueryDto,
  RotateKeyDto,
  RouteDto,
  SmokeTestDto,
  UsageFilterDto,
} from './ai-control.dto';

/** AI Management & Control Center for platform administrators (two-factor; changes need a reason and are audited). */
@ApiTags('Platform AI Control Center')
@PlatformController()
@Controller('platform/ai/control')
export class PlatformAiControlController {
  constructor(
    private readonly admin: AiControlAdminService,
    private readonly ops: AiOpsService,
    private readonly analytics: AiAnalyticsService,
    private readonly alerts: AiAlertsService,
    private readonly credits: AiCreditsService,
    private readonly billing: AiBillingService,
  ) {}

  // ---- overview & kill switch -------------------------------------------------------------------------------

  @Get('overview')
  @Can('ai.read')
  overview() {
    return this.admin.overview();
  }

  @Put('kill-switch')
  @Can('ai.manage')
  @Sensitive()
  @ApiOperation({ summary: 'Switch every AI feature off (or back on) for the whole platform' })
  killSwitch(@Admin() a: AdminContext, @Body() dto: KillSwitchDto) {
    return this.admin.setKillSwitch(a, dto.enabled, dto.reason);
  }

  @Get('settings')
  @Can('ai.read')
  settings() {
    return this.admin.controlSettings();
  }

  @Put('settings')
  @Can('ai.manage')
  updateSettings(@Admin() a: AdminContext, @Body() dto: ControlSettingsDto) {
    const { reason, ...patch } = dto;
    return this.admin.updateControlSettings(a, patch as Partial<AiControlConfig>, reason);
  }

  @Get('fx-rates')
  @Can('ai.read')
  fxRates() {
    return this.admin.fxRates();
  }

  @Post('fx-rates')
  @Can('ai.manage')
  addFxRate(@Admin() a: AdminContext, @Body() dto: FxRateDto) {
    return this.admin.addFxRate(
      a,
      dto.rate,
      dto.effectiveFrom || null,
      dto.note || null,
      dto.reason,
    );
  }

  // ---- API connection -----------------------------------------------------------------------------------------

  @Get('connection')
  @Can('ai.read')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @ApiOperation({
    summary:
      'Key status, OpenRouter limit and credits where the key can read them, and request health',
  })
  connection() {
    return this.ops.health();
  }

  @Put('connection/key')
  @Can('ai.manage')
  @Sensitive()
  @ApiOperation({
    summary: 'Save or rotate the platform key; the new key must pass a live check first',
  })
  rotateKey(@Admin() a: AdminContext, @Body() dto: RotateKeyDto) {
    return this.ops.rotateKey(a, dto.apiKey, dto.reason);
  }

  @Put('connection/key/state')
  @Can('ai.manage')
  @Sensitive()
  setKeyState(@Admin() a: AdminContext, @Body() dto: KeyStateDto) {
    return this.ops.setKeyDisabled(a, dto.disabled, dto.reason);
  }

  @Get('connection/history')
  @Can('ai.read')
  keyHistory() {
    return this.ops.keyHistory();
  }

  // ---- models & routes ----------------------------------------------------------------------------------------

  @Get('models')
  @Can('ai.read')
  models(@Query() q: ModelsQueryDto) {
    return this.admin.models(q);
  }

  @Post('models/sync')
  @Can('ai.manage')
  @Throttle({ default: { ttl: 60_000, limit: 6 } })
  sync(@Admin() a: AdminContext) {
    return this.ops.syncCatalog(a);
  }

  @Put('models/defaults')
  @Can('ai.manage')
  defaults(@Admin() a: AdminContext, @Body() dto: DefaultsDto) {
    const { reason, ...input } = dto;
    return this.admin.setDefaults(a, input, reason);
  }

  @Get('voice')
  @Can('ai.read')
  @ApiOperation({
    summary:
      'Voice settings: transcription and dictation switches, routing, limits, languages, retention',
  })
  voice() {
    return this.admin.voiceSettings();
  }

  @Put('voice')
  @Can('ai.manage')
  @ApiOperation({ summary: 'Change voice settings (audited)' })
  setVoice(@Admin() a: AdminContext, @Body() dto: VoiceSettingsDto) {
    const { reason, ...input } = dto;
    return this.admin.setVoiceSettings(a, input, reason);
  }

  @Get('models/prices')
  @Can('ai.read')
  priceHistory(@Query('model') model: string) {
    return this.ops.priceHistory(String(model || ''));
  }

  @Put('models/override')
  @Can('ai.manage')
  @ApiOperation({
    summary:
      'Switch a catalog model on/off, set its tier/label/notes, or allow-list it (supports groq:* and vendor/model ids)',
  })
  updateModelById(@Admin() a: AdminContext, @Body() dto: ModelOverrideByIdDto) {
    const { reason, modelId, ...input } = dto;
    return this.admin.updateModel(a, modelId, input, reason);
  }

  @Put('models/:provider/:name')
  @Can('ai.manage')
  updateModel(
    @Admin() a: AdminContext,
    @Param('provider') p: string,
    @Param('name') n: string,
    @Body() dto: ModelUpdateDto,
  ) {
    const { reason, ...input } = dto;
    return this.admin.updateModel(a, `${p}/${n}`, input, reason);
  }

  @Get('routes')
  @Can('ai.read')
  routes() {
    return this.admin.listRoutes();
  }

  @Put('routes/:feature')
  @Can('ai.manage')
  saveRoute(@Admin() a: AdminContext, @Param('feature') feature: string, @Body() dto: RouteDto) {
    const { reason, ...input } = dto;
    return this.admin.saveRoute(a, feature, input, reason);
  }

  @Delete('routes/:feature')
  @Can('ai.manage')
  deleteRoute(@Admin() a: AdminContext, @Param('feature') feature: string, @Body() dto: ReasonDto) {
    return this.admin.deleteRoute(a, feature, dto.reason);
  }

  // ---- feature controls ---------------------------------------------------------------------------------------

  @Get('policies')
  @Can('ai.read')
  policies() {
    return this.admin.listPolicies('PLATFORM');
  }

  @Put('policies')
  @Can('ai.manage')
  savePolicy(@Admin() a: AdminContext, @Body() dto: PlatformPolicyDto) {
    const { reason, note, ...input } = dto;
    return this.admin.upsertPolicy(
      { ...input, reason: note || null },
      { owner: 'PLATFORM', actor: a, reason },
    );
  }

  @Delete('policies/:id')
  @Can('ai.manage')
  deletePolicy(
    @Admin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.admin.deletePolicy(id, { owner: 'PLATFORM', actor: a, reason: dto.reason });
  }

  @Get('explain')
  @Can('ai.read')
  @ApiOperation({ summary: 'What one member gets for every AI feature, and which rule decided' })
  explain(@Query() q: ExplainQueryDto) {
    return this.admin.explain(q.workspaceId, q.userId);
  }

  // ---- limits & plans -----------------------------------------------------------------------------------------

  @Get('limits')
  @Can('ai.read')
  limits() {
    return this.admin.listLimits('PLATFORM');
  }

  @Post('limits')
  @Can('ai.manage')
  createLimit(@Admin() a: AdminContext, @Body() dto: PlatformLimitDto) {
    const { reason, ...input } = dto;
    return this.admin.saveLimit(null, input, { owner: 'PLATFORM', actor: a, reason });
  }

  @Put('limits/:id')
  @Can('ai.manage')
  updateLimit(
    @Admin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PlatformLimitDto,
  ) {
    const { reason, ...input } = dto;
    return this.admin.saveLimit(id, input, { owner: 'PLATFORM', actor: a, reason });
  }

  @Delete('limits/:id')
  @Can('ai.manage')
  deleteLimit(
    @Admin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.admin.deleteLimit(id, { owner: 'PLATFORM', actor: a, reason: dto.reason });
  }

  @Get('plans')
  @Can('ai.read')
  plans() {
    return this.admin.planAllowances();
  }

  @Put('plans/:code')
  @Can('ai.manage')
  savePlan(@Admin() a: AdminContext, @Param('code') code: string, @Body() dto: PlanAllowanceDto) {
    const { reason, ...input } = dto;
    return this.admin.savePlanAllowance(a, code, input, reason);
  }

  @Get('addons')
  @Can('ai.read')
  addons() {
    return this.admin.addonPlans(true);
  }

  @Post('addons')
  @Can('ai.manage')
  createAddon(@Admin() a: AdminContext, @Body() dto: AddonPlanDto) {
    const { reason, ...input } = dto;
    return this.admin.saveAddonPlan(a, null, input, reason);
  }

  @Put('addons/:id')
  @Can('ai.manage')
  updateAddon(
    @Admin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddonPlanDto,
  ) {
    const { reason, ...input } = dto;
    return this.admin.saveAddonPlan(a, id, input, reason);
  }

  @Get('addon-orders')
  @Can('ai.read')
  orders(@Query('status') status?: string) {
    return this.admin.addonOrders({ status: status || undefined });
  }

  @Post('addon-orders/:id/decision')
  @Can('ai.manage')
  @Sensitive()
  @ApiOperation({ summary: 'Approve (grants the credits once) or reject an add-on request' })
  async decide(
    @Admin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecideOrderDto,
  ) {
    const order = await this.admin.decideOrder(a, id, dto.decision, dto.reason);
    // Approved: a paid invoice for the add-on's price and a notification to the workspace
    if (dto.decision === 'APPROVED') await this.billing.invoiceAddonOrder(id);
    return order;
  }

  @Get('credits')
  @Can('ai.read')
  accounts(@Query() q: AccountsQueryDto) {
    return this.credits.accounts(q);
  }

  @Get('credits/:workspaceId')
  @Can('ai.read')
  async account(@Param('workspaceId', ParseUUIDPipe) ws: string, @Query() q: EntriesQueryDto) {
    return {
      summary: await this.credits.adminSummary(ws),
      entries: await this.credits.entries(ws, { ...q, internal: true }),
    };
  }

  @Post('credits/:workspaceId/adjust')
  @Can('ai.manage')
  @Sensitive()
  async adjust(
    @Admin() a: AdminContext,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Body() dto: AdjustCreditsDto,
  ) {
    const r = await this.admin.adjustCredits(a, ws, dto.amountUsd, dto.idempotencyKey, dto.reason);
    if (dto.amountUsd > 0 && !r.duplicate)
      await this.billing.notifyCredits(
        ws,
        BigInt(Math.round(dto.amountUsd * 1e9)),
        dto.reason,
        `manual:${dto.idempotencyKey}`,
      );
    return r;
  }

  @Post('credits/refund')
  @Can('ai.manage')
  @Sensitive()
  @ApiOperation({ summary: 'Refund one charged request in full, once' })
  async refund(@Admin() a: AdminContext, @Body() dto: RefundDto) {
    const r = await this.credits.refund(dto.entryId, dto.reason, a.userId as string);
    await this.billing.audit(a, 'ai.credits.refund', dto.entryId, r.workspaceId, dto.reason);
    return r;
  }

  // ---- workspaces (Super Admin's per-workspace AI management) --------------------------------------------------

  @Get('workspaces')
  @Can('ai.read')
  workspaces(@Query() q: WorkspaceListQueryDto) {
    return this.billing.workspaces(q);
  }

  @Get('workspaces/:workspaceId')
  @Can('ai.read')
  workspace(@Param('workspaceId', ParseUUIDPipe) ws: string) {
    return this.billing.workspaceDetail(ws);
  }

  @Put('workspaces/:workspaceId/settings')
  @Can('ai.manage')
  @ApiOperation({
    summary:
      'Workspace AI settings: on/off, features, daily limits, budget, models, cache, data policy',
  })
  workspaceSettings(
    @Admin() a: AdminContext,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Body() dto: WorkspaceSettingsAdminDto,
  ) {
    const { reason, ...patch } = dto;
    return this.billing.updateWorkspaceSettings(a, ws, patch, reason);
  }

  @Put('workspaces/:workspaceId/key')
  @Can('ai.manage')
  @Sensitive()
  workspaceKey(
    @Admin() a: AdminContext,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Body() dto: RotateKeyDto,
  ) {
    return this.billing.setWorkspaceKey(a, ws, dto.apiKey.trim(), dto.reason);
  }

  @Delete('workspaces/:workspaceId/key')
  @Can('ai.manage')
  @Sensitive()
  removeWorkspaceKey(
    @Admin() a: AdminContext,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Query() dto: ReasonDto,
  ) {
    return this.billing.setWorkspaceKey(a, ws, null, dto.reason);
  }

  @Put('workspaces/:workspaceId/rules')
  @Can('ai.manage')
  @ApiOperation({
    summary: 'A feature rule inside one workspace (the workspace, one of its roles or members)',
  })
  workspaceRule(
    @Admin() a: AdminContext,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Body() dto: PlatformPolicyDto,
  ) {
    const { reason, note, ...input } = dto;
    return this.admin.upsertPolicy(
      { ...input, reason: note || reason },
      { owner: 'WORKSPACE', userId: a.userId as string, workspaceId: ws, actor: a, reason },
    );
  }

  @Delete('workspaces/:workspaceId/rules/:id')
  @Can('ai.manage')
  deleteWorkspaceRule(
    @Admin() a: AdminContext,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() dto: ReasonDto,
  ) {
    return this.admin.deletePolicy(id, {
      owner: 'WORKSPACE',
      userId: a.userId as string,
      workspaceId: ws,
      actor: a,
      reason: dto.reason,
    });
  }

  @Post('workspaces/:workspaceId/limits')
  @Can('ai.manage')
  @ApiOperation({
    summary: 'A limit counted inside one workspace (the workspace, one of its roles or members)',
  })
  createWorkspaceLimit(
    @Admin() a: AdminContext,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Body() dto: PlatformLimitDto,
  ) {
    const { reason, ...input } = dto;
    return this.admin.saveLimit(null, input, {
      owner: 'WORKSPACE',
      userId: a.userId as string,
      workspaceId: ws,
      actor: a,
      reason,
    });
  }

  @Put('workspaces/:workspaceId/limits/:id')
  @Can('ai.manage')
  updateWorkspaceLimit(
    @Admin() a: AdminContext,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PlatformLimitDto,
  ) {
    const { reason, ...input } = dto;
    return this.admin.saveLimit(id, input, {
      owner: 'WORKSPACE',
      userId: a.userId as string,
      workspaceId: ws,
      actor: a,
      reason,
    });
  }

  @Delete('workspaces/:workspaceId/limits/:id')
  @Can('ai.manage')
  deleteWorkspaceLimit(
    @Admin() a: AdminContext,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() dto: ReasonDto,
  ) {
    return this.admin.deleteLimit(id, {
      owner: 'WORKSPACE',
      userId: a.userId as string,
      workspaceId: ws,
      actor: a,
      reason: dto.reason,
    });
  }

  // ---- billing requests and invoices ----------------------------------------------------------------------------

  @Get('billing-requests')
  @Can('ai.read')
  billingRequests(@Query() q: BillingRequestsQueryDto) {
    return this.billing.listRequests(q);
  }

  @Post('billing-requests/:id/decision')
  @Can('ai.manage')
  @Sensitive()
  @ApiOperation({
    summary:
      'Approve (grants the credit or raises the limit once, optionally with a paid invoice) or reject a request',
  })
  decideBillingRequest(
    @Admin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecideBillingRequestDto,
  ) {
    return this.billing.decideRequest(a, id, dto);
  }

  @Post('billing/usage-invoice')
  @Can('ai.manage')
  @Sensitive()
  @ApiOperation({ summary: 'Issue the usage invoice of a postpaid workspace for one month' })
  usageInvoice(@Admin() a: AdminContext, @Body() dto: UsageInvoiceDto) {
    return this.billing.usageInvoice(a, dto.workspaceId, dto.month, dto.currency, dto.reason);
  }

  // ---- analytics ---------------------------------------------------------------------------------------------------

  @Get('analytics/financials')
  @Can('ai.read')
  @ApiOperation({ summary: 'Provider cost, customer charges, refunds, revenue and profit margin' })
  financials(@Query() q: UsageFilterDto) {
    return this.analytics.financials(q);
  }

  @Get('analytics/trend')
  @Can('ai.read')
  trend(@Query() q: TrendQueryDto) {
    const { granularity, ...f } = q;
    return this.analytics.trend(f, granularity);
  }

  @Get('analytics/forecast')
  @Can('ai.read')
  forecast(@Query('workspaceId') workspaceId?: string) {
    return this.analytics.forecast(workspaceId || undefined);
  }

  @Get('analytics/export')
  @Can('ai.read')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async export(@Query() q: ExportQueryDto, @Res() res: Response) {
    const { dataset, ...f } = q;
    const csv = toCsv(await this.analytics.exportRows(f, dataset, true));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="ai-${dataset}.csv"`);
    res.send(csv);
  }

  @Put('credits/:workspaceId/options')
  @Can('ai.manage')
  accountOptions(
    @Admin() a: AdminContext,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Body() dto: AccountOptionsDto,
  ) {
    const { reason, ...input } = dto;
    return this.admin.setAccount(a, ws, input, reason);
  }

  // ---- usage, logs, alerts ------------------------------------------------------------------------------------

  @Get('usage')
  @Can('ai.read')
  usage(@Query() q: UsageFilterDto) {
    return this.analytics.totals(q);
  }

  @Get('usage/breakdown')
  @Can('ai.read')
  breakdown(@Query() q: BreakdownQueryDto) {
    const { by, limit, ...f } = q;
    return this.analytics.breakdown(f, by, limit);
  }

  @Get('requests')
  @Can('ai.read')
  requests(@Query() q: RequestLogQueryDto) {
    return this.analytics.requests(q);
  }

  @Get('errors')
  @Can('ai.read')
  errors(@Query() q: UsageFilterDto) {
    return this.analytics.errors(q);
  }

  @Get('alerts/summary')
  @Can('ai.read')
  @ApiOperation({ summary: 'Open AI alerts and how many are critical (sidebar badge)' })
  alertSummary() {
    return this.alerts.openSummary();
  }

  @Get('alerts')
  @Can('ai.read')
  listAlerts(@Query() q: AlertsQueryDto) {
    return this.alerts.list(q);
  }

  @Post('alerts/:id/acknowledge')
  @Can('ai.manage')
  ack(@Admin() a: AdminContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.alerts.acknowledge(id, a.userId);
  }

  @Post('upkeep')
  @Can('ai.manage')
  @Throttle({ default: { ttl: 60_000, limit: 4 } })
  @ApiOperation({
    summary: 'Run retention, price history, credit corrections and model/key checks now',
  })
  upkeep() {
    return this.ops.upkeep();
  }

  // ---- testing ------------------------------------------------------------------------------------------------

  @Post('tests/smoke')
  @Can('ai.manage')
  @Throttle({ default: { ttl: 60_000, limit: 4 } })
  @ApiOperation({
    summary:
      'Live checks with the platform key: key, catalog, text, structured output, speech-to-text',
  })
  smoke(@Admin() a: AdminContext, @Body() dto: SmokeTestDto) {
    return this.ops.runSmokeTests(a, dto);
  }

  @Get('tests/preflight')
  @Can('ai.read')
  @ApiOperation({
    summary:
      'Pre-flight route, funding and paid-usage check for a controlled playground test',
  })
  controlledPreflight(@Admin() a: AdminContext, @Query() q: ControlledTestPreflightDto) {
    return this.ops.controlledTestPreflight(a, q);
  }

  @Post('tests/run')
  @Can('ai.manage')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({
    summary:
      'Controlled multi-modal test (text, JSON, STT, translation, speech, vision, route) through production engine, quotas and ledger',
  })
  runControlled(@Admin() a: AdminContext, @Body() dto: ControlledTestDto) {
    return this.ops.runControlledTest(a, dto);
  }

  @Get('tests')
  @Can('ai.read')
  tests(@Query('kind') kind?: string) {
    return this.ops.testRuns(kind || undefined);
  }

  @Get('audit')
  @Can('ai.read')
  @ApiOperation({
    summary: 'Sanitized AI configuration, routing, policy and credential audit trail (zero secrets)',
  })
  auditHistory(@Query() q: AuditHistoryQueryDto) {
    return this.ops.auditHistory(q);
  }

  @Post('playground')
  @Can('ai.manage')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({
    summary: 'Run a prompt version or draft on up to three models and validate the answers',
  })
  playground(@Admin() a: AdminContext, @Body() dto: PlaygroundDto) {
    return this.ops.playground(a, { ...dto, schema: (dto.schema as JsonSchema) || null });
  }
}
