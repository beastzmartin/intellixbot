import { Module } from '@nestjs/common';
import { IntegrationCallbacksController, McpServerController, PersonalIntegrationsController } from './controllers/public-integrations.controller';
import { PlatformHubController } from './controllers/platform-hub.controller';
import { WorkspaceIntegrationsController } from './controllers/workspace-integrations.controller';
import { ConnectionsService } from './core/connections.service';
import { HubCoreService } from './core/hub-core.service';
import { HubJobsService } from './core/hub-jobs.service';
import { GoogleCalendarService } from './google/google-calendar.service';
import { McpConnectionsService } from './mcp/mcp-connections.service';
import { McpServerService } from './mcp/mcp-server.service';
import { ChannelRouterService } from './messaging/channel-router.service';
import { WhatsAppAssistantPolicyService } from './messaging/whatsapp-assistant-policy.service';
import { WhatsAppAssistantReplyService } from './messaging/whatsapp-assistant-reply.service';
import { WhatsAppAssistantConversationService } from './messaging/whatsapp-assistant-conversation.service';
import { WhatsAppAssistantSettingsService } from './messaging/whatsapp-assistant-settings.service';
import { WhatsAppAssistantQuotaService } from './messaging/whatsapp-assistant-quota.service';
import { WhatsAppAssistantSendsService } from './messaging/whatsapp-assistant-sends.service';
import { WhatsAppAssistantWorkspaceService } from './messaging/whatsapp-assistant-workspace.service';
import { WhatsAppAssistantRetentionService } from './messaging/whatsapp-assistant-retention.service';
import { WhatsAppAssistantMonitorService } from './messaging/whatsapp-assistant-monitor.service';
import { WhatsAppAssistantDraftingService } from './messaging/whatsapp-assistant-drafting.service';
import { WHATSAPP_ASSISTANT_INPUT_HANDLER } from './messaging/whatsapp-assistant.types';
import { WhatsAppIdentityService } from './messaging/whatsapp-identity.service';
import { WhatsAppInboundWorkerService } from './messaging/whatsapp-inbound-worker.service';
import { WhatsAppMediaService } from './messaging/whatsapp-media.service';
import { WhatsAppSessionService } from './messaging/whatsapp-session.service';
import { WhatsAppCloudService } from './messaging/whatsapp-cloud.service';
import { WhatsAppInboundController } from './messaging/whatsapp-inbound.controller';
import { WhatsAppInboundService } from './messaging/whatsapp-inbound.service';
import { WorkspaceSmtpService } from './messaging/workspace-smtp.service';
import { HubPlatformService } from './platform/hub-platform.service';

/**
 * Integrations Hub: personal Google Calendar sync, workspace-owned WhatsApp and SMTP, MCP connections and the
 * Intellix.Bot MCP server, with platform policies and monitoring. Depends only on global modules (database,
 * auth, RBAC, SaaS core, events, notifications, platform integrations); services from feature modules are
 * resolved lazily by the MCP server.
 */
@Module({
  controllers: [
    WorkspaceIntegrationsController,
    PersonalIntegrationsController,
    IntegrationCallbacksController,
    WhatsAppInboundController,
    McpServerController,
    PlatformHubController,
  ],
  providers: [
    HubCoreService,
    HubJobsService,
    ConnectionsService,
    GoogleCalendarService,
    WorkspaceSmtpService,
    WhatsAppCloudService,
    WhatsAppInboundService,
    WhatsAppAssistantPolicyService,
    WhatsAppAssistantReplyService,
    WhatsAppIdentityService,
    WhatsAppSessionService,
    WhatsAppMediaService,
    WhatsAppAssistantSettingsService,
    WhatsAppAssistantQuotaService,
    WhatsAppAssistantSendsService,
    WhatsAppAssistantWorkspaceService,
    WhatsAppAssistantRetentionService,
    WhatsAppAssistantMonitorService,
    WhatsAppAssistantDraftingService,
    { provide: WHATSAPP_ASSISTANT_INPUT_HANDLER, useExisting: WhatsAppAssistantDraftingService },
    WhatsAppAssistantConversationService,
    WhatsAppInboundWorkerService,
    ChannelRouterService,
    McpConnectionsService,
    McpServerService,
    HubPlatformService,
  ],
  exports: [
    HubCoreService,
    ConnectionsService,
    McpConnectionsService,
    HubJobsService,
    WhatsAppAssistantPolicyService,
    WhatsAppAssistantReplyService,
    WhatsAppIdentityService,
  ],
})
export class IntegrationsHubModule {}
