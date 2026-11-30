import { Module } from '@nestjs/common';
import { TaskStatusesModule } from '../task-statuses/task-statuses.module';
import { ProjectsController } from './controllers/projects.controller';
import { ProjectsService } from './services/projects.service';
import { ProjectAccessService } from './services/project-access.service';
import { ProjectProgressService } from './services/project-progress.service';
import { ProjectCollaborationService } from './services/project-collaboration.service';

@Module({
  imports: [TaskStatusesModule],
  controllers: [ProjectsController],
  providers: [
    ProjectsService,
    ProjectAccessService,
    ProjectProgressService,
    ProjectCollaborationService,
  ],
  exports: [
    ProjectsService,
    ProjectAccessService,
    ProjectProgressService,
    ProjectCollaborationService,
  ],
})
export class ProjectsModule {}
