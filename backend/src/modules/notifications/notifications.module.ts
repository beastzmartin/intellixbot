import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule } from '@nestjs/config';
import { EventsModule } from '../events/events.module';
import { NotificationsService } from './services/notifications.service';
import { NotificationRegistryService } from './services/notification-registry.service';
import { NotificationAuditService } from './services/notification-audit.service';
import { SmtpTransportService } from './services/smtp-transport.service';
import { PushTransportService } from './services/push-transport.service';
import { NotificationProviderService } from './services/notification-provider.service';
import { NotificationTemplateService } from './services/notification-template.service';
import { NotificationUsageService } from './services/notification-usage.service';
import { NotificationPolicyService } from './services/notification-policy.service';
import { NotificationRecipientService } from './services/notification-recipient.service';
import { NotificationRuleService } from './services/notification-rule.service';
import { NotificationEscalationService } from './services/notification-escalation.service';
import { NotificationDeliveryService } from './services/notification-delivery.service';
import { NotificationDispatchGuardService } from './services/notification-dispatch-guard.service';
import { NotificationWebhookService } from './services/notification-webhook.service';
import { NotificationDeviceService } from './services/notification-device.service';
import { NotificationEngineService } from './services/notification-engine.service';
import { NotificationCommandCenterService } from './services/notification-command-center.service';
import { NotificationAudienceService } from './services/notification-audience.service';
import { NotificationsController } from './controllers/notifications.controller';
import { WorkspaceNotificationsController } from './controllers/workspace-notifications.controller';
import { NotificationWebhooksController } from './controllers/notification-webhooks.controller';

@Global()
@Module({
  imports: [
    ConfigModule,
    EventsModule,
    JwtModule.register({}),
  ],
  controllers: [
    NotificationsController,
    WorkspaceNotificationsController,
    NotificationWebhooksController,
  ],
  providers: [
    NotificationsService,
    NotificationRegistryService,
    NotificationAuditService,
    SmtpTransportService,
    PushTransportService,
    NotificationProviderService,
    NotificationTemplateService,
    NotificationUsageService,
    NotificationPolicyService,
    NotificationRecipientService,
    NotificationRuleService,
    NotificationEscalationService,
    NotificationDeliveryService,
    NotificationDispatchGuardService,
    NotificationWebhookService,
    NotificationDeviceService,
    NotificationEngineService,
    NotificationAudienceService,
    NotificationCommandCenterService,
  ],
  exports: [
    NotificationCommandCenterService,
    NotificationsService,
    NotificationRegistryService,
    NotificationAuditService,
    SmtpTransportService,
    PushTransportService,
    NotificationProviderService,
    NotificationTemplateService,
    NotificationUsageService,
    NotificationPolicyService,
    NotificationRecipientService,
    NotificationRuleService,
    NotificationEscalationService,
    NotificationDeliveryService,
    NotificationWebhookService,
    NotificationDeviceService,
    NotificationEngineService,
    NotificationAudienceService,
  ],
})
export class NotificationsModule {}
