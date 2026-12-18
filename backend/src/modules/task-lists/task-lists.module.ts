import { Module } from '@nestjs/common';
import { TaskListsController } from './controllers/task-lists.controller';
import { TaskListsService } from './services/task-lists.service';
import { ProjectsModule } from '../projects/projects.module';

@Module({
  imports: [ProjectsModule],
  controllers: [TaskListsController],
  providers: [TaskListsService],
  exports: [TaskListsService],
})
export class TaskListsModule {}
