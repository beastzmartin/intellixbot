import { Module } from '@nestjs/common';
import { WorkspacesService } from './services/workspaces.service';
import { PersonalWorkspaceService } from './services/personal-workspace.service';
import { WorkspacesController } from './controllers/workspaces.controller';

@Module({
  controllers: [WorkspacesController],
  providers: [WorkspacesService, PersonalWorkspaceService],
  exports: [WorkspacesService, PersonalWorkspaceService],
})
export class WorkspacesModule {}
