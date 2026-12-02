import { Global, Module } from '@nestjs/common';
import { TaskSettingsController } from './controllers/task-settings.controller';
import { TaskConfigurationService } from './services/task-configuration.service';
import { TaskDeadlineService } from './services/task-deadline.service';
import { TaskSettingsService } from './services/task-settings.service';
import { TaskRemindersService } from './services/task-reminders.service';
import { NotificationsModule } from '../notifications/notifications.module';

@Global()
@Module({
  imports: [NotificationsModule],
  controllers: [TaskSettingsController],
  providers: [TaskConfigurationService, TaskDeadlineService, TaskSettingsService, TaskRemindersService],
  exports: [TaskConfigurationService, TaskDeadlineService, TaskSettingsService, TaskRemindersService],
})
export class TaskSettingsModule {}
