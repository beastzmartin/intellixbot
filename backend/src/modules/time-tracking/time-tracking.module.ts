import { Module, forwardRef } from '@nestjs/common';
import { TimeTrackingController } from './controllers/time-tracking.controller';
import { TimeTrackingService } from './services/time-tracking.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProjectsModule } from '../projects/projects.module';

@Module({
  imports: [NotificationsModule, forwardRef(() => ProjectsModule)],
  controllers: [TimeTrackingController],
  providers: [TimeTrackingService],
  exports: [TimeTrackingService],
})
export class TimeTrackingModule {}
