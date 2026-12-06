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

@Module({
  imports: [RbacModule, EventsModule, ProjectsModule, forwardRef(() => TasksModule)],
  controllers: [
    AutomationFoundationController,
    AutomationStudioController,
    AutomationWebhookController,
    AutomationsController,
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
    // A fresh object per app, so tests can drive time by replacing `now`
    { provide: AUTOMATION_CLOCK, useFactory: () => ({ now: () => new Date() }) },
  ],
  exports: [
    AutomationsService,
    AutomationFoundationService,
    AutomationRuntimeService,
    AUTOMATION_CLOCK,
  ],
})
export class AutomationsModule {}
