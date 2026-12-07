import { Module, forwardRef } from '@nestjs/common';
import { AutomationsController } from './controllers/automations.controller';
import { AutomationsService } from './services/automations.service';
import { RbacModule } from '../rbac/rbac.module';
import { EventsModule } from '../events/events.module';
import { TasksModule } from '../tasks/tasks.module';
import { ProjectsModule } from '../projects/projects.module';
import { AutomationFoundationController } from './foundation/automation-foundation.controller';
import { AutomationFoundationService } from './foundation/automation-foundation.service';
import { CoreAutomationCapabilitiesRegistrar } from './foundation/core-capabilities.registrar';
import { AutomationCatalogService } from './runtime/automation-catalog.service';
import { AutomationRuntimeService } from './runtime/automation-runtime.service';
import { AutomationStudioService } from './runtime/automation-studio.service';
import {
  AutomationStudioController,
  AutomationWebhookController,
} from './runtime/automation-runtime.controller';
import { RuntimeCapabilitiesRegistrar } from './runtime/runtime-capabilities.registrar';
import { TaskActionExecutorsRegistrar } from './runtime/task-action-executors';
import { AUTOMATION_CLOCK } from './runtime/runtime.types';
import { DomainPackController } from './domain/domain-pack.controller';
import { DomainPackService } from './domain/domain-pack.service';
import { ChannelPackController } from './channels/channel-pack.controller';
import { ChannelPackService } from './channels/channel-pack.service';
import { AutomationGovernanceService } from './governance/automation-governance.service';
import { AutomationSimulationService } from './governance/automation-simulation.service';
import { AutomationTemplatesService } from './governance/automation-templates.service';
import { AutomationAnalyticsService } from './governance/automation-analytics.service';
import {
  AutomationGovernanceController,
  PlatformAutomationController,
} from './governance/governance.controller';

@Module({
  imports: [RbacModule, EventsModule, ProjectsModule, forwardRef(() => TasksModule)],
  controllers: [
    AutomationFoundationController,
    AutomationStudioController,
    AutomationWebhookController,
    AutomationsController,
    DomainPackController,
    ChannelPackController,
    AutomationGovernanceController,
    PlatformAutomationController,
  ],
  providers: [
    AutomationsService,
    AutomationFoundationService,
    CoreAutomationCapabilitiesRegistrar,
    RuntimeCapabilitiesRegistrar,
    TaskActionExecutorsRegistrar,
    AutomationRuntimeService,
    AutomationStudioService,
    AutomationCatalogService,
    DomainPackService,
    ChannelPackService,
    AutomationGovernanceService,
    AutomationSimulationService,
    AutomationTemplatesService,
    AutomationAnalyticsService,
    // A fresh object per app, so tests can drive time by replacing `now`
    { provide: AUTOMATION_CLOCK, useFactory: () => ({ now: () => new Date() }) },
  ],
  exports: [
    AutomationsService,
    AutomationFoundationService,
    AutomationRuntimeService,
    DomainPackService,
    AutomationGovernanceService,
    AUTOMATION_CLOCK,
  ],
})
export class AutomationsModule {}
