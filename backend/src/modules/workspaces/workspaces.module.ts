import { Module, forwardRef } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { WorkspacesService } from './services/workspaces.service';
import { PersonalWorkspaceService } from './services/personal-workspace.service';
import { WorkspacesController } from './controllers/workspaces.controller';

@Module({
  imports: [forwardRef(() => ProjectsModule)],
  controllers: [WorkspacesController],
  providers: [WorkspacesService, PersonalWorkspaceService],
  exports: [WorkspacesService, PersonalWorkspaceService],
})
export class WorkspacesModule {}
