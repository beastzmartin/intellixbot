import { Module } from '@nestjs/common';
import { InvitationsModule } from '../invitations/invitations.module';
import { ProjectsModule } from '../projects/projects.module';
import { TasksModule } from '../tasks/tasks.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { OnboardingController } from './controllers/onboarding.controller';
import { ChecklistService } from './services/checklist.service';
import { OnboardingService } from './services/onboarding.service';

@Module({
  imports: [WorkspacesModule, InvitationsModule, ProjectsModule, TasksModule],
  controllers: [OnboardingController],
  providers: [OnboardingService, ChecklistService],
})
export class OnboardingModule {}
