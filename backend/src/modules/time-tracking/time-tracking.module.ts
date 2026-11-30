import { Module } from '@nestjs/common';
import { TimeTrackingController } from './controllers/time-tracking.controller';
import { TimeTrackingService } from './services/time-tracking.service';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [NotificationsModule],
  controllers: [TimeTrackingController],
  providers: [TimeTrackingService],
  exports: [TimeTrackingService],
})
export class TimeTrackingModule {}
