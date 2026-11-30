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
  controllers: [TasksController],
  providers: [TasksService, TaskUnifiedService, TaskCompletionEngineService],
  exports: [TasksService, TaskUnifiedService, TaskCompletionEngineService],
})
export class TasksModule { }
