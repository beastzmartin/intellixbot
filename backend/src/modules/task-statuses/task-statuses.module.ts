import { Module } from '@nestjs/common';
import { TaskStatusesController } from './controllers/task-statuses.controller';
import { TaskStatusesService } from './services/task-statuses.service';

@Module({
  controllers: [TaskStatusesController],
  providers: [TaskStatusesService],
  exports: [TaskStatusesService],
})
export class TaskStatusesModule {}
