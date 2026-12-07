import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProjectsModule } from '../projects/projects.module';
import { TasksModule } from '../tasks/tasks.module';
import { IdeaAiController } from './ai/idea-ai.controller';
import { IdeaAiService } from './ai/idea-ai.service';
import { IdeasController } from './controllers/ideas.controller';
import { IdeaCollaborationService } from './services/idea-collaboration.service';
import { IdeaConversionService } from './services/idea-conversion.service';
import { IdeaCoreService } from './services/idea-core.service';
import { IdeaReviewService } from './services/idea-review.service';
import { IdeasService } from './services/ideas.service';

@Module({
  imports: [EventsModule, NotificationsModule, ProjectsModule, TasksModule],
  controllers: [IdeasController, IdeaAiController],
  providers: [
    IdeaCoreService,
    IdeasService,
    IdeaCollaborationService,
    IdeaReviewService,
    IdeaConversionService,
    IdeaAiService,
  ],
  exports: [IdeaConversionService, IdeasService],
})
export class IdeasModule {}
