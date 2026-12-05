import { Module } from '@nestjs/common';
import { ActivityController } from './controllers/activity.controller';
import { ActivityFeedService } from './services/activity-feed.service';
import { RbacModule } from '../rbac/rbac.module';
import { EventsModule } from '../events/events.module';
import { ProjectsModule } from '../projects/projects.module';

@Module({
  imports: [RbacModule, EventsModule, ProjectsModule],
  controllers: [ActivityController],
  providers: [ActivityFeedService],
  exports: [ActivityFeedService],
})
export class ActivityModule {}
