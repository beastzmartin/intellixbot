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

@Module({
  imports: [RbacModule, EventsModule, ProjectsModule, forwardRef(() => TasksModule)],
  controllers: [AutomationFoundationController, AutomationsController],
  providers: [AutomationsService, AutomationFoundationService, CoreAutomationCapabilitiesRegistrar],
  exports: [AutomationsService, AutomationFoundationService],
})
export class AutomationsModule {}
