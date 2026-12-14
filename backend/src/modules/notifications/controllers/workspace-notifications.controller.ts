import {
  NotFoundException,
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Param,
  Query,
  Body,
  UseGuards,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { ALL_RECIPIENT_TYPES } from '../constants/notification.types';
import { NotificationPolicyService } from '../services/notification-policy.service';
import { NotificationRuleService } from '../services/notification-rule.service';
import { NotificationEscalationService } from '../services/notification-escalation.service';
import { NotificationTemplateService } from '../services/notification-template.service';
import { NotificationDeliveryService } from '../services/notification-delivery.service';
import { NotificationUsageService } from '../services/notification-usage.service';
import { NotificationAuditService } from '../services/notification-audit.service';
import {
  UpdateWorkspaceNotificationSettingsDto,
  UpdateWorkspaceEventMatrixDto,
  CreateNotificationRuleDto,
  UpdateNotificationRuleDto,
  ReorderRulesDto,
  TestNotificationRuleDto,
  CreateEscalationPolicyDto,
  UpdateEscalationPolicyDto,
  UpsertNotificationTemplateDto,
  PreviewTemplateDto,
  DeliveryFilterQueryDto,
  ActionReasonDto,
  AudiencePreviewDto,
  SenderModeDto,
  ResolveUnknownOutcomeDto,
} from '../dto/notification-engine.dto';
import { NotificationCommandCenterService } from '../services/notification-command-center.service';
import { NotificationAudienceService } from '../services/notification-audience.service';

@ApiTags('Workspace Notifications')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/notifications')
export class WorkspaceNotificationsController {
  constructor(
    private readonly authz: AuthorizationService,
    private readonly policy: NotificationPolicyService,
    private readonly rules: NotificationRuleService,
    private readonly escalation: NotificationEscalationService,
    private readonly templates: NotificationTemplateService,
    private readonly delivery: NotificationDeliveryService,
    private readonly usage: NotificationUsageService,
    private readonly audit: NotificationAuditService,
    private readonly audience: NotificationAudienceService,
    private readonly commandCenter: NotificationCommandCenterService,
  ) {}

  // ---- Notification Command Center (DEC-353) ------------------------------------------------------------------

  @Get('alerts-wallet-overview')
  @ApiOperation({ summary: 'Command center overview: only the sections the caller may see (wallet, delivery, channels, actions)' })
  async commandCenterOverview(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.commandCenter.overview(userId, workspaceId);
  }

  @Get('sender-modes')
  @ApiOperation({ summary: 'WhatsApp and email sender modes, the routing in force, and which modes may be chosen' })
  async senderModes(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.commandCenter.senderModes(userId, workspaceId);
  }

  @Put('sender-modes')
  @ApiOperation({ summary: 'Choose the WhatsApp or email sender: official, own account, or own with official fallback' })
  async setSenderMode(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Body() dto: SenderModeDto) {
    return this.commandCenter.updateSenderMode(userId, workspaceId, dto);
  }

  @Get('analytics')
  @ApiOperation({ summary: 'Delivery trends, sender split, cost by channel (billing rights), errors, latency and reconciliation' })
  async analytics(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Query('days') days?: string) {
    return this.commandCenter.analytics(userId, workspaceId, Number(days) || 30);
  }

  @Get('deliveries/:deliveryId')
  @ApiOperation({ summary: 'One delivery: route, attempts, settlement (billing rights) and the safe actions' })
  async deliveryDetail(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Param('deliveryId') deliveryId: string) {
    return this.commandCenter.deliveryDetail(userId, workspaceId, deliveryId);
  }

  @Post('deliveries/:deliveryId/resolve')
  @ApiOperation({ summary: 'Decide an unknown provider outcome: SENT charges the held amount, NOT_SENT releases it' })
  async resolveUnknown(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('deliveryId') deliveryId: string,
    @Body() dto: ResolveUnknownOutcomeDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.NOTIFICATIONS_RETRY, { workspaceId });
    const res = await this.delivery.resolveUnknownOutcome(deliveryId, workspaceId, dto.outcome);
    if (!res) throw new NotFoundException({ code: 'DELIVERY_NOT_FOUND', message: 'Delivery not found.' });
    return res;
  }

  private actor(user: any, req: any) {
    return {
      userId: user?.id,
      label: user?.displayName || user?.email || user?.id,
      ipAddress: req?.ip,
    };
  }

  @Get('settings')
  @ApiOperation({ summary: 'Get full workspace notification policy, channels, and event matrix' })
  async getSettings(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.NOTIFICATIONS_MANAGE, { workspaceId });
    return this.policy.getWorkspacePolicy(workspaceId);
  }

  @Put('settings')
  @ApiOperation({ summary: 'Update workspace notification general settings, quiet hours, branding & channels' })
  async updateSettings(
    @CurrentUser() user: any,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateWorkspaceNotificationSettingsDto,
    @Req() req: any,
  ) {
    await this.authz.assertPermission(user.id, PermissionKey.NOTIFICATIONS_MANAGE, { workspaceId });
    return this.policy.updateWorkspaceSettings(workspaceId, dto, this.actor(user, req));
  }

  @Put('events')
  @ApiOperation({ summary: 'Save workspace notification event matrix toggles' })
  async updateEvents(
    @CurrentUser() user: any,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateWorkspaceEventMatrixDto,
    @Req() req: any,
  ) {
    await this.authz.assertPermission(user.id, PermissionKey.NOTIFICATIONS_MANAGE, { workspaceId });
    return this.policy.updateWorkspaceEventMatrix(workspaceId, dto.updates, this.actor(user, req));
  }

  @Post('events/reset-defaults')
  @ApiOperation({ summary: 'Reset workspace event matrix to platform defaults' })
  async resetDefaults(
    @CurrentUser() user: any,
    @Param('workspaceId') workspaceId: string,
    @Req() req: any,
  ) {
    await this.authz.assertPermission(user.id, PermissionKey.NOTIFICATIONS_MANAGE, { workspaceId });
    return this.policy.resetWorkspaceToDefaults(workspaceId, this.actor(user, req));
  }

  @Post('events/enable-all-eligible')
  @ApiOperation({ summary: 'Enable all platform-eligible notification events in workspace' })
  async enableAllEligible(
    @CurrentUser() user: any,
    @Param('workspaceId') workspaceId: string,
    @Req() req: any,
  ) {
    await this.authz.assertPermission(user.id, PermissionKey.NOTIFICATIONS_MANAGE, { workspaceId });
    return this.policy.enableAllEligibleEvents(workspaceId, this.actor(user, req));
  }

  @Post('events/disable-all-optional')
  @ApiOperation({ summary: 'Disable all optional notification events in workspace' })
  async disableAllOptional(
    @CurrentUser() user: any,
    @Param('workspaceId') workspaceId: string,
    @Req() req: any,
  ) {
    await this.authz.assertPermission(user.id, PermissionKey.NOTIFICATIONS_MANAGE, { workspaceId });
    return this.policy.disableAllOptionalEvents(workspaceId, this.actor(user, req));
  }

  @Get('preview-effective')
  @ApiOperation({ summary: 'Preview deterministic effective configuration for user and event' })
  async previewEffective(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('eventKey') eventKey: string,
    @Query('targetUserId') targetUserId?: string,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.NOTIFICATIONS_MANAGE, { workspaceId });
    return this.policy.evaluateDeliveryPolicy({
      workspaceId,
      userId: targetUserId || userId,
      eventKey: eventKey || 'task.assigned',
    });
  }

  @Get('recipients-catalog')
  @ApiOperation({ summary: 'List supported dynamic recipient types' })
  async recipientsCatalog(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.NOTIFICATIONS_MANAGE, { workspaceId });
    return { recipientTypes: ALL_RECIPIENT_TYPES };
  }

  @Get('audience/options')
  @ApiOperation({ summary: 'Teams, departments, roles and clients available to the audience selector' })
  async audienceOptions(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.NOTIFICATIONS_MANAGE, { workspaceId });
    return this.audience.selectorOptions(workspaceId);
  }

  @Post('audience/preview')
  @ApiOperation({ summary: 'Preview recipients, reachable channels and exclusions for an audience' })
  async previewAudience(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: AudiencePreviewDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.NOTIFICATIONS_MANAGE, { workspaceId });
    return this.audience.preview(workspaceId, userId, dto);
  }

  @Get('rules')
  @ApiOperation({ summary: 'List workspace notification automation rules' })
  async listRules(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('eventKey') eventKey?: string,
    @Query('status') status?: string,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.NOTIFICATIONS_MANAGE, { workspaceId });
    return this.rules.listRules(workspaceId, { eventKey, status });
  }

  @Post('rules')
  @ApiOperation({ summary: 'Create notification automation rule' })
  async createRule(
    @CurrentUser() user: any,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateNotificationRuleDto,
    @Req() req: any,
  ) {
    await this.authz.assertPermission(user.id, PermissionKey.NOTIFICATIONS_RULES_MANAGE, { workspaceId });
    return this.rules.createRule(workspaceId, dto, this.actor(user, req));
  }

  @Put('rules/reorder')
  @ApiOperation({ summary: 'Reorder workspace notification rules priority' })
  async reorderRules(
    @CurrentUser() user: any,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: ReorderRulesDto,
    @Req() req: any,
  ) {
    await this.authz.assertPermission(user.id, PermissionKey.NOTIFICATIONS_RULES_MANAGE, { workspaceId });
    return this.rules.reorderRules(workspaceId, dto.orderedRuleIds, this.actor(user, req));
  }

  @Post('rules/test')
  @ApiOperation({ summary: 'Dry-run test notification rule conditions and recipients' })
  async testRule(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: TestNotificationRuleDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.NOTIFICATIONS_RULES_MANAGE, { workspaceId });
    return this.rules.testRulePreview(workspaceId, dto);
  }

  @Put('rules/:ruleId')
  @ApiOperation({ summary: 'Update notification automation rule' })
  async updateRule(
    @CurrentUser() user: any,
    @Param('workspaceId') workspaceId: string,
    @Param('ruleId') ruleId: string,
    @Body() dto: UpdateNotificationRuleDto,
    @Req() req: any,
  ) {
    await this.authz.assertPermission(user.id, PermissionKey.NOTIFICATIONS_RULES_MANAGE, { workspaceId });
    return this.rules.updateRule(workspaceId, ruleId, dto, this.actor(user, req));
  }

  @Post('rules/:ruleId/duplicate')
  @ApiOperation({ summary: 'Duplicate notification rule' })
  async duplicateRule(
    @CurrentUser() user: any,
    @Param('workspaceId') workspaceId: string,
    @Param('ruleId') ruleId: string,
    @Req() req: any,
  ) {
    await this.authz.assertPermission(user.id, PermissionKey.NOTIFICATIONS_RULES_MANAGE, { workspaceId });
    return this.rules.duplicateRule(workspaceId, ruleId, this.actor(user, req));
  }

  @Patch('rules/:ruleId/status')
  @ApiOperation({ summary: 'Toggle notification rule active, paused, or archived status' })
  async toggleRule(
    @CurrentUser() user: any,
    @Param('workspaceId') workspaceId: string,
    @Param('ruleId') ruleId: string,
    @Body('status') status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED',
    @Req() req: any,
  ) {
    await this.authz.assertPermission(user.id, PermissionKey.NOTIFICATIONS_RULES_MANAGE, { workspaceId });
    return this.rules.toggleRule(workspaceId, ruleId, status, this.actor(user, req));
  }

  @Delete('rules/:ruleId')
  @ApiOperation({ summary: 'Archive notification rule' })
  async archiveRule(
    @CurrentUser() user: any,
    @Param('workspaceId') workspaceId: string,
    @Param('ruleId') ruleId: string,
    @Req() req: any,
  ) {
    await this.authz.assertPermission(user.id, PermissionKey.NOTIFICATIONS_RULES_MANAGE, { workspaceId });
    return this.rules.toggleRule(workspaceId, ruleId, 'ARCHIVED', this.actor(user, req));
  }

  @Get('escalations')
  @ApiOperation({ summary: 'List workspace escalation policies and active states' })
  async listEscalations(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.NOTIFICATIONS_MANAGE, { workspaceId });
    const [policies, activeStates] = await Promise.all([
      this.escalation.listPolicies(workspaceId),
      this.escalation.listStates(workspaceId, 'ACTIVE'),
    ]);
    return { policies, activeStates };
  }

  @Post('escalations')
  @ApiOperation({ summary: 'Create multi-level notification escalation policy' })
  async createEscalation(
    @CurrentUser() user: any,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateEscalationPolicyDto,
    @Req() req: any,
  ) {
    await this.authz.assertPermission(user.id, PermissionKey.NOTIFICATIONS_RULES_MANAGE, { workspaceId });
    return this.escalation.createPolicy(workspaceId, dto, this.actor(user, req));
  }

  @Put('escalations/:id')
  @ApiOperation({ summary: 'Update escalation policy' })
  async updateEscalation(
    @CurrentUser() user: any,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: UpdateEscalationPolicyDto,
    @Req() req: any,
  ) {
    await this.authz.assertPermission(user.id, PermissionKey.NOTIFICATIONS_RULES_MANAGE, { workspaceId });
    return this.escalation.updatePolicy(workspaceId, id, dto, this.actor(user, req));
  }

  @Delete('escalations/:id')
  @ApiOperation({ summary: 'Delete escalation policy' })
  async deleteEscalation(
    @CurrentUser() user: any,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Req() req: any,
  ) {
    await this.authz.assertPermission(user.id, PermissionKey.NOTIFICATIONS_RULES_MANAGE, { workspaceId });
    return this.escalation.deletePolicy(workspaceId, id, this.actor(user, req));
  }

  @Get('templates')
  @ApiOperation({ summary: 'List workspace and inherited platform notification templates' })
  async listTemplates(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('eventKey') eventKey?: string,
    @Query('channel') channel?: string,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.NOTIFICATIONS_MANAGE, { workspaceId });
    return this.templates.listTemplates({ workspaceId, includePlatformFallback: true, eventKey, channel });
  }

  @Post('templates')
  @ApiOperation({ summary: 'Create or update permitted workspace notification template' })
  async upsertTemplate(
    @CurrentUser() user: any,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertNotificationTemplateDto,
    @Req() req: any,
  ) {
    await this.authz.assertPermission(user.id, PermissionKey.NOTIFICATIONS_TEMPLATES_MANAGE, { workspaceId });
    return this.templates.upsertTemplate(
      { ...this.actor(user, req), isPlatformAdmin: false },
      { ...dto, workspaceId },
    );
  }

  @Post('templates/preview')
  @ApiOperation({ summary: 'Preview rendered workspace notification template' })
  async previewTemplate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: PreviewTemplateDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.NOTIFICATIONS_MANAGE, { workspaceId });
    const vars = {
      ...this.templates.sampleVariablesForEvent(dto.eventKey),
      ...(dto.variables || {}),
    };
    const ws = await this.policy.ensureWorkspaceDefaults(workspaceId);
    return this.templates.renderForDelivery({
      workspaceId,
      eventKey: dto.eventKey,
      channel: dto.channel,
      language: dto.language || 'en',
      templateId: dto.templateId,
      variables: vars,
      workspaceBranding: {
        name: ws.brandingFromName,
        logoUrl: ws.brandingLogoUrl,
        accentColor: ws.brandingAccentColor,
        footerText: ws.brandingFooterText,
      },
    });
  }

  @Delete('templates/:templateId')
  @ApiOperation({ summary: 'Reset workspace custom template back to platform default' })
  async resetTemplate(
    @CurrentUser() user: any,
    @Param('workspaceId') workspaceId: string,
    @Param('templateId') templateId: string,
    @Req() req: any,
  ) {
    await this.authz.assertPermission(user.id, PermissionKey.NOTIFICATIONS_TEMPLATES_MANAGE, { workspaceId });
    return this.templates.resetWorkspaceTemplateToDefault(workspaceId, templateId, this.actor(user, req));
  }

  @Get('deliveries')
  @ApiOperation({ summary: 'View workspace notification delivery history and attempts' })
  async listDeliveries(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: DeliveryFilterQueryDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.NOTIFICATIONS_LOGS_VIEW, { workspaceId });
    return this.delivery.listDeliveries({ ...query, workspaceId });
  }

  @Post('deliveries/:deliveryId/retry')
  @ApiOperation({ summary: 'Retry a failed notification delivery in this workspace' })
  async retryDelivery(
    @CurrentUser() user: any,
    @Param('workspaceId') workspaceId: string,
    @Param('deliveryId') deliveryId: string,
    @Body() dto: ActionReasonDto,
  ) {
    await this.authz.assertPermission(user.id, PermissionKey.NOTIFICATIONS_RETRY, { workspaceId });
    return this.delivery.retryDelivery(deliveryId, { userId: user.id, label: user.email, workspaceId }, dto.reason);
  }

  @Get('usage')
  @ApiOperation({ summary: 'View workspace notification channel quotas and daily/monthly usage' })
  async getUsage(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.NOTIFICATIONS_LOGS_VIEW, { workspaceId });
    const [usageSummary, overview, billingOwnership] = await Promise.all([
      this.usage.getWorkspaceUsageSummary(workspaceId),
      this.delivery.getOverviewAnalytics({ workspaceId }),
      this.usage.getBillingOwnership({ workspaceId }),
    ]);
    return {
      ...usageSummary,
      analytics: overview.summary,
      channelBreakdown: overview.channelBreakdown,
      billingOwnership,
    };
  }

  @Get('audit-logs')
  @ApiOperation({ summary: 'View workspace notification configuration audit logs' })
  async listAuditLogs(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.NOTIFICATIONS_LOGS_VIEW, { workspaceId });
    return this.audit.list({ scope: 'WORKSPACE', workspaceId, page, limit: pageSize });
  }
}
