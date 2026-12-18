import { Module, forwardRef } from '@nestjs/common';
import { TasksController } from './controllers/tasks.controller';
import { TasksService } from './services/tasks.service';
import { TaskCompletionEngineService } from './services/task-completion-engine.service';
import { TaskUnifiedService } from './services/task-unified.service';
import { TaskStatusesModule } from '../task-statuses/task-statuses.module';
import { ProjectsModule } from '../projects/projects.module';
import { ChecklistsModule } from '../checklists/checklists.module';
import { CustomFieldsModule } from '../custom-fields/custom-fields.module';
import { TimeTrackingModule } from '../time-tracking/time-tracking.module';
import { WorkloadModule } from '../workload/workload.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { DepartmentsModule } from '../departments/departments.module';
import { TaskListsModule } from '../task-lists/task-lists.module';
import { LabelsModule } from '../labels/labels.module';
import { ClientsModule } from '../clients/clients.module';
import { TaskRelationsModule } from '../task-relations/task-relations.module';
import { AiTaskCreatorController } from './ai/ai-task-creator.controller';
import { AiTaskCreatorService } from './ai/ai-task-creator.service';
import { TaskVoiceCommentService } from './services/task-voice-comment.service';
import { TaskEvidenceRetentionService } from './services/task-evidence-retention.service';
import { TaskLocationService } from './location/task-location.service';
import { TaskLocationController } from './location/task-location.controller';
import { TaskProofAiController } from './ai/task-proof-ai.controller';
import { TaskProofAiService } from './ai/task-proof-ai.service';

@Module({
  imports: [
    TaskStatusesModule,
    forwardRef(() => ProjectsModule),
    forwardRef(() => WorkspacesModule),
    forwardRef(() => DepartmentsModule),
    forwardRef(() => TaskListsModule),
    forwardRef(() => ChecklistsModule),
    CustomFieldsModule,
    LabelsModule,
    forwardRef(() => TaskRelationsModule),
    ClientsModule,
    TimeTrackingModule,
    WorkloadModule,
    forwardRef(() => ApprovalsModule),
  ],
  // The AI routes are registered first so their fixed segments win over parameterised task routes
  controllers: [AiTaskCreatorController, TaskProofAiController, TaskLocationController, TasksController],
  providers: [TasksService, TaskUnifiedService, TaskCompletionEngineService, AiTaskCreatorService, TaskLocationService, TaskVoiceCommentService, TaskEvidenceRetentionService, TaskProofAiService],
  exports: [TasksService, TaskUnifiedService, TaskCompletionEngineService, TaskLocationService],
})
export class TasksModule { }
