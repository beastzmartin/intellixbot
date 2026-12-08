import { Module, forwardRef } from '@nestjs/common';
import { TasksModule } from '../tasks/tasks.module';
import { ChecklistsModule } from '../checklists/checklists.module';
import { IdeasModule } from '../ideas/ideas.module';
import { AutomationsController } from './controllers/automations.controller';
import { AutomationWebhookController } from './controllers/automation-webhook.controller';
import { PlatformAutomationsController } from './controllers/platform-automations.controller';
import { AutomationRulesService } from './services/automation-rules.service';
import { AutomationRuntimeService } from './services/automation-runtime.service';
import { AutomationActionsService } from './services/automation-actions.service';
import { AutomationContextService } from './services/automation-context.service';
import { AutomationPolicyService } from './services/automation-policy.service';
import { AutomationWebhooksService } from './services/automation-webhooks.service';

/**
 * Automation Studio (DEC-301, Part 2 DEC-302). Rbac, Audit, Events, Notifications, Auth (SecretBox) and SaaS core
 * (entitlements, platform audit and admin guard) are global modules.
 */
@Module({
  imports: [forwardRef(() => TasksModule), ChecklistsModule, IdeasModule],
  controllers: [AutomationsController, AutomationWebhookController, PlatformAutomationsController],
  providers: [
    AutomationRulesService,
    AutomationRuntimeService,
    AutomationActionsService,
    AutomationContextService,
    AutomationPolicyService,
    AutomationWebhooksService,
  ],
  exports: [AutomationRuntimeService],
})
export class AutomationsModule {}
