import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Admin, AdminContext, Can, PlatformController } from './platform-admin.guard';
import { NotificationRegistryService } from '../../notifications/services/notification-registry.service';
import { NotificationProviderService } from '../../notifications/services/notification-provider.service';
import { NotificationPolicyService } from '../../notifications/services/notification-policy.service';
import { NotificationTemplateService } from '../../notifications/services/notification-template.service';
import { NotificationDeliveryService } from '../../notifications/services/notification-delivery.service';
import { NotificationUsageService } from '../../notifications/services/notification-usage.service';
import { NotificationWebhookService } from '../../notifications/services/notification-webhook.service';
import { NotificationAuditService } from '../../notifications/services/notification-audit.service';
import {
  ActionReasonDto,
  BulkRetryDeliveriesDto,
  CreateSmtpProviderDto,
  DeliveryFilterQueryDto,
  EmergencyKillSwitchDto,
  PreviewTemplateDto,
  TestSendEmailDto,
  TestSendWhatsAppDto,
  ToggleProviderDto,
  UpdateNotificationProviderDto,
  UpdatePlatformChannelConfigDto,
  UpdatePlatformEventDto,
  UpdatePlatformWorkspacePolicyDto,
  UpdateSystemSettingsDto,
  UpsertNotificationTemplateDto,
} from '../../notifications/dto/notification-engine.dto';
import { NotificationChannelType } from '../../notifications/constants/notification.types';

@ApiTags('Platform Notification Management')
@PlatformController()
@Controller('platform/notifications')
export class PlatformNotificationsController {
  constructor(
    private readonly registry: NotificationRegistryService,
    private readonly providers: NotificationProviderService,
    private readonly policy: NotificationPolicyService,
    private readonly templates: NotificationTemplateService,
    private readonly delivery: NotificationDeliveryService,
    private readonly usage: NotificationUsageService,
    private readonly webhooks: NotificationWebhookService,
    private readonly audit: NotificationAuditService,
  ) {}

  private actor(a: AdminContext, req: any) {
    return { userId: a.userId, label: a.label, ipAddress: req?.ip };
  }

  // 1. Overview
  @Get('overview')
  @Can('notifications.read')
  @ApiOperation({ summary: 'Platform notification analytics overview & health' })
  overview(
    @Query('workspaceId') workspaceId?: string,
    @Query('channel') channel?: string,
    @Query('eventKey') eventKey?: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.delivery.getOverviewAnalytics({ workspaceId, channel, eventKey, status, from, to });
  }

  // 2. Notification Channels & Emergency Kill Switches
  @Get('channels')
  @Can('notifications.read')
  @ApiOperation({ summary: 'List global notification channel configs' })
  listChannels() {
    return this.policy.getPlatformChannelConfigs();
  }

  @Put('channels/:channel')
  @Can('notifications.manage')
  @ApiOperation({ summary: 'Update global notification channel availability, limits & routing' })
  updateChannel(
    @Admin() a: AdminContext,
    @Param('channel') channel: NotificationChannelType,
    @Body() dto: UpdatePlatformChannelConfigDto,
    @Req() req: any,
  ) {
    return this.policy.updatePlatformChannelConfig(channel, dto, this.actor(a, req));
  }

  @Post('channels/:channel/kill-switch')
  @Can('notifications.manage')
  @ApiOperation({ summary: 'Toggle emergency channel disable switch across entire platform' })
  emergencyKillSwitch(
    @Admin() a: AdminContext,
    @Param('channel') channel: NotificationChannelType,
    @Body() dto: EmergencyKillSwitchDto,
    @Req() req: any,
  ) {
    return this.policy.setEmergencyKillSwitch(channel, dto.disabled, dto.reason, this.actor(a, req));
  }

  // 3-5. Providers: SMTP, WhatsApp IntellixAPI, Web & Mobile Push
  @Get('providers')
  @Can('notifications.read')
  @ApiOperation({ summary: 'List configured SMTP, WhatsApp, and Push providers (secrets never returned)' })
  listProviders(@Query('channel') channel?: string) {
    return this.providers.listProviders(channel);
  }

  @Post('providers/smtp')
  @Can('notifications.providers.manage')
  @ApiOperation({ summary: 'Create new SMTP configuration with encrypted credentials' })
  createSmtp(@Admin() a: AdminContext, @Body() dto: CreateSmtpProviderDto, @Req() req: any) {
    return this.providers.createSmtpProvider(this.actor(a, req), {
      name: dto.name,
      config: {
        host: dto.host,
        port: dto.port,
        encryptionMode: dto.encryptionMode || 'STARTTLS',
        username: dto.username,
        senderEmail: dto.senderEmail,
        senderName: dto.senderName,
        replyToEmail: dto.replyToEmail,
        timeoutMs: dto.timeoutMs,
      },
      credentials: dto.password ? { password: dto.password } : undefined,
      rateLimitPerMinute: dto.rateLimitPerMinute,
      dailyLimit: dto.dailyLimit,
      isEnabled: dto.isEnabled,
      isPrimary: dto.isPrimary,
      isFallback: dto.isFallback,
    });
  }

  @Put('providers/:id')
  @Can('notifications.providers.manage')
  @ApiOperation({ summary: 'Update provider config or rotate encrypted credentials' })
  updateProvider(
    @Admin() a: AdminContext,
    @Param('id') id: string,
    @Body() dto: UpdateNotificationProviderDto,
    @Req() req: any,
  ) {
    return this.providers.updateProvider(id, this.actor(a, req), dto);
  }

  @Patch('providers/:id/toggle')
  @Can('notifications.providers.manage')
  @ApiOperation({ summary: 'Enable or disable notification provider' })
  toggleProvider(
    @Admin() a: AdminContext,
    @Param('id') id: string,
    @Body() dto: ToggleProviderDto,
    @Req() req: any,
  ) {
    return this.providers.toggleProvider(id, dto.enabled, this.actor(a, req), dto.reason);
  }

  @Post('providers/:id/role')
  @Can('notifications.providers.manage')
  @ApiOperation({ summary: 'Promote SMTP provider to Primary or Fallback' })
  setProviderRole(
    @Admin() a: AdminContext,
    @Param('id') id: string,
    @Body('role') role: 'PRIMARY' | 'FALLBACK',
    @Req() req: any,
  ) {
    return this.providers.setPrimaryOrFallback(id, role, this.actor(a, req));
  }

  @Delete('providers/:id')
  @Can('notifications.providers.manage')
  @ApiOperation({ summary: 'Delete secondary SMTP provider configuration' })
  deleteProvider(
    @Admin() a: AdminContext,
    @Param('id') id: string,
    @Req() req: any,
  ) {
    return this.providers.deleteProvider(id, this.actor(a, req));
  }

  @Post('providers/:id/test')
  @Can('notifications.providers.manage')
  @ApiOperation({ summary: 'Live test provider handshake / connection' })
  testConnection(@Admin() a: AdminContext, @Param('id') id: string, @Req() req: any) {
    return this.providers.testConnection(id, this.actor(a, req));
  }

  @Post('providers/:id/test-push')
  @Can('notifications.providers.manage')
  @ApiOperation({ summary: "Send a real test push to the calling admin's own registered mobile devices" })
  sendTestPush(@Admin() a: AdminContext, @Param('id') id: string, @Req() req: any) {
    return this.providers.sendTestPush(id, this.actor(a, req));
  }

  @Post('providers/:id/verify-sender')
  @Can('notifications.providers.manage')
  @ApiOperation({ summary: 'Verify SMTP sender domain DNS MX and SPF records' })
  verifySender(@Param('id') id: string) {
    return this.providers.verifySmtpSender(id);
  }

  @Post('providers/:id/test-email')
  @Can('notifications.providers.manage')
  @ApiOperation({ summary: 'Send live test email via selected SMTP configuration' })
  sendTestEmail(
    @Admin() a: AdminContext,
    @Param('id') id: string,
    @Body() dto: TestSendEmailDto,
    @Req() req: any,
  ) {
    return this.providers.sendTestEmail(id, dto.toEmail, this.actor(a, req));
  }

  @Post('whatsapp/sync-templates')
  @Can('notifications.providers.manage')
  @ApiOperation({ summary: 'Synchronize approved WhatsApp templates from IntellixAPI' })
  syncWhatsAppTemplates(@Admin() a: AdminContext, @Req() req: any) {
    return this.providers.syncWhatsAppTemplates(this.actor(a, req));
  }

  @Post('whatsapp/test-template')
  @Can('notifications.providers.manage')
  @ApiOperation({ summary: 'Send live test WhatsApp template via IntellixAPI' })
  sendTestWhatsApp(@Admin() a: AdminContext, @Body() dto: TestSendWhatsAppDto, @Req() req: any) {
    return this.providers.sendWhatsAppTestTemplate(this.actor(a, req), dto);
  }

  @Post('push/vapid/generate')
  @Can('notifications.providers.manage')
  @ApiOperation({ summary: 'Generate new VAPID ES256 keypair for Web Push' })
  generateVapid(@Admin() a: AdminContext, @Req() req: any) {
    return this.providers.generateAndSaveVapidKeys(this.actor(a, req));
  }

  // 6. Notification Events Registry
  @Get('events')
  @Can('notifications.read')
  @ApiOperation({ summary: 'List all platform notification events' })
  listEvents(@Query('module') module?: string, @Query('search') search?: string) {
    return this.registry.listEvents({ module, search, includeInactive: true });
  }

  @Put('events/:eventKey')
  @Can('notifications.manage')
  @ApiOperation({ summary: 'Enable/disable or classify a notification event globally' })
  updateEvent(
    @Param('eventKey') eventKey: string,
    @Body() dto: UpdatePlatformEventDto,
  ) {
    return this.registry.updatePlatformEvent(eventKey, dto as any);
  }

  // 7. Global & Workspace Templates + Versioning
  @Get('templates')
  @Can('notifications.read')
  @ApiOperation({ summary: 'List global and workspace notification templates' })
  listTemplates(
    @Query('scopeKey') scopeKey?: string,
    @Query('eventKey') eventKey?: string,
    @Query('channel') channel?: string,
  ) {
    return this.templates.listTemplates({
      workspaceId: scopeKey && scopeKey !== 'PLATFORM' ? scopeKey : null,
      eventKey,
      channel,
      includePlatformFallback: Boolean(scopeKey && scopeKey !== 'PLATFORM'),
    });
  }

  @Get('templates/:id')
  @Can('notifications.read')
  @ApiOperation({ summary: 'Get template detail with immutable version history' })
  getTemplate(@Param('id') id: string) {
    return this.templates.getTemplate(id);
  }

  @Post('templates')
  @Can('notifications.templates.manage')
  @ApiOperation({ summary: 'Create or update global notification template (with version history)' })
  upsertTemplate(
    @Admin() a: AdminContext,
    @Body() dto: UpsertNotificationTemplateDto,
    @Req() req: any,
  ) {
    return this.templates.upsertTemplate(
      { ...this.actor(a, req), isPlatformAdmin: true },
      { ...dto, workspaceId: null },
    );
  }

  @Post('templates/preview')
  @Can('notifications.read')
  @ApiOperation({ summary: 'Render template preview with sample or provided variables' })
  previewTemplate(@Body() dto: PreviewTemplateDto) {
    const vars = {
      ...this.templates.sampleVariablesForEvent(dto.eventKey),
      ...(dto.variables || {}),
    };
    return this.templates.renderForDelivery({
      eventKey: dto.eventKey,
      channel: dto.channel,
      language: dto.language || 'en',
      templateId: dto.templateId,
      variables: vars,
    });
  }

  // 8. Per-Workspace Policies
  @Get('workspace-policies')
  @Can('notifications.read')
  @ApiOperation({ summary: 'List workspace-level notification channel overrides & limits' })
  listWorkspacePolicies(
    @Query('search') search?: string,
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
  ) {
    return this.policy.listPlatformWorkspacePolicies({ search, page, pageSize });
  }

  @Put('workspace-policies/:workspaceId')
  @Can('notifications.manage')
  @ApiOperation({ summary: 'Override channel availability & quotas for a specific workspace' })
  updateWorkspacePolicy(
    @Admin() a: AdminContext,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdatePlatformWorkspacePolicyDto,
    @Req() req: any,
  ) {
    return this.policy.updatePlatformWorkspacePolicy(workspaceId, dto.channel, dto, this.actor(a, req));
  }

  // 9. Usage & Limits
  @Get('usage')
  @Can('notifications.read')
  @ApiOperation({ summary: 'View platform-wide notification usage, quotas & limits' })
  getUsage(@Query('workspaceId') workspaceId?: string, @Query('periodKey') periodKey?: string) {
    return this.usage.getPlatformUsageOverview({ workspaceId, periodKey });
  }

  // 10. Message Queue
  @Get('queue')
  @Can('notifications.read')
  @ApiOperation({ summary: 'View pending, scheduled, retrying & delayed notification queue' })
  listQueue(
    @Query('workspaceId') workspaceId?: string,
    @Query('channel') channel?: string,
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
  ) {
    return this.delivery.listQueue({ workspaceId, channel, page, pageSize });
  }

  @Post('queue/process-now')
  @Can('notifications.retry')
  @ApiOperation({ summary: 'Trigger immediate queue worker batch run' })
  processQueueNow() {
    return this.delivery.runWorkerTick();
  }

  // 11 & 12. Delivery Logs & Failed Notifications Retry / Cancel
  @Get('deliveries')
  @Can('notifications.read')
  @ApiOperation({ summary: 'Query notification delivery logs & per-attempt details' })
  listDeliveries(@Query() query: DeliveryFilterQueryDto) {
    return this.delivery.listDeliveries(query);
  }

  @Post('deliveries/:id/retry')
  @Can('notifications.retry')
  @ApiOperation({ summary: 'Retry a single failed notification delivery' })
  retryDelivery(@Admin() a: AdminContext, @Param('id') id: string, @Body() dto: ActionReasonDto) {
    return this.delivery.retryDelivery(id, { userId: a.userId, label: a.label }, dto.reason);
  }

  @Post('deliveries/bulk-retry')
  @Can('notifications.retry')
  @ApiOperation({ summary: 'Bulk retry failed notification deliveries' })
  bulkRetry(@Admin() a: AdminContext, @Body() dto: BulkRetryDeliveriesDto) {
    return this.delivery.bulkRetryFailed(dto, { userId: a.userId, label: a.label });
  }

  @Post('deliveries/:id/cancel')
  @Can('notifications.retry')
  @ApiOperation({ summary: 'Cancel pending/scheduled/retrying delivery' })
  cancelDelivery(@Admin() a: AdminContext, @Param('id') id: string, @Body() dto: ActionReasonDto) {
    return this.delivery.cancelDelivery(id, { userId: a.userId, label: a.label }, dto.reason);
  }

  // 13. System Settings & Retention
  @Get('system-settings')
  @Can('notifications.read')
  @ApiOperation({ summary: 'Get global notification system retention, retry & worker settings' })
  getSystemSettings() {
    return this.policy.getSystemSettings();
  }

  @Put('system-settings')
  @Can('notifications.manage')
  @ApiOperation({ summary: 'Update global notification system settings' })
  updateSystemSettings(
    @Admin() a: AdminContext,
    @Body() dto: UpdateSystemSettingsDto,
    @Req() req: any,
  ) {
    return this.policy.updateSystemSettings(dto, this.actor(a, req));
  }

  @Post('retention/purge')
  @Can('notifications.manage')
  @ApiOperation({ summary: 'Purge settled notification deliveries older than configured retention days' })
  purgeRetention() {
    return this.delivery.purgeExpiredByRetention();
  }

  // 14. Webhook & Audit Logs
  @Get('webhooks')
  @Can('notifications.read')
  @ApiOperation({ summary: 'List inbound WhatsApp & Email webhook telemetry logs' })
  listWebhooks(
    @Query('channel') channel?: string,
    @Query('processingStatus') processingStatus?: string,
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
  ) {
    return this.webhooks.listWebhookEvents({ channel, processingStatus, page, pageSize });
  }

  @Get('audit-logs')
  @Can('notifications.read')
  @ApiOperation({ summary: 'View platform notification configuration & admin audit trail' })
  listAuditLogs(
    @Query('workspaceId') workspaceId?: string,
    @Query('action') action?: string,
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
  ) {
    return this.audit.list({ workspaceId, action, page, limit: pageSize });
  }
}
