import { Global, Module, forwardRef } from '@nestjs/common';
import { AutomationsModule } from '../automations/automations.module';
import { CustomFieldsModule } from '../custom-fields/custom-fields.module';
import { EventsModule } from '../events/events.module';
import { LabelsModule } from '../labels/labels.module';
import { ProjectsModule } from '../projects/projects.module';
import { RbacModule } from '../rbac/rbac.module';
import { TasksModule } from '../tasks/tasks.module';
import { ApprovalRulesController } from './controllers/approval-rules.controller';
import { ApprovalsController } from './controllers/approvals.controller';
import { HierarchyController } from './hierarchy/hierarchy.controller';
import { HierarchyService } from './hierarchy/hierarchy.service';
import { ApprovalActionsService } from './services/approval-actions.service';
import { ApprovalContextService } from './services/approval-context.service';
import { ApprovalEngineService } from './services/approval-engine.service';
import { ApprovalGateService } from './services/approval-gate.service';
import { ApprovalQueryService } from './services/approval-query.service';
import { ApprovalReportsService } from './services/approval-reports.service';
import { ApprovalRulesService } from './services/approval-rules.service';
import { ApprovalWorkerService } from './services/approval-worker.service';
import { ApprovalsService } from './services/approvals.service';
import { ApproverResolverService } from './services/approver-resolver.service';

/** Global, because every module that can move a task forward asks the gate. */
@Global()
@Module({
  imports: [RbacModule, EventsModule, forwardRef(() => TasksModule), forwardRef(() => ProjectsModule), forwardRef(() => AutomationsModule), LabelsModule, CustomFieldsModule],
  controllers: [ApprovalsController, ApprovalRulesController, HierarchyController],
  providers: [
    ApprovalsService,
    ApprovalContextService,
    ApproverResolverService,
    ApprovalRulesService,
    ApprovalEngineService,
    ApprovalActionsService,
    ApprovalGateService,
    ApprovalQueryService,
    ApprovalReportsService,
    ApprovalWorkerService,
    HierarchyService,
  ],
  exports: [ApprovalsService, ApprovalRulesService, ApprovalGateService, ApprovalEngineService, ApprovalContextService, ApproverResolverService, HierarchyService],
})
export class ApprovalsModule {}
