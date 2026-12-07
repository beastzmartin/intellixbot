import { Module, forwardRef } from '@nestjs/common';
import { TasksModule } from '../tasks/tasks.module';
import { ChecklistsModule } from '../checklists/checklists.module';
import { IdeasModule } from '../ideas/ideas.module';
import { AutomationsController } from './controllers/automations.controller';
import { AutomationRulesService } from './services/automation-rules.service';
import { AutomationRuntimeService } from './services/automation-runtime.service';
import { AutomationActionsService } from './services/automation-actions.service';
import { AutomationContextService } from './services/automation-context.service';

/** Automation Studio Quick Rules (DEC-301). Rbac, Audit, Events and Notifications are global modules. */
@Module({
  imports: [forwardRef(() => TasksModule), ChecklistsModule, IdeasModule],
  controllers: [AutomationsController],
  providers: [AutomationRulesService, AutomationRuntimeService, AutomationActionsService, AutomationContextService],
  exports: [AutomationRuntimeService],
})
export class AutomationsModule {}
