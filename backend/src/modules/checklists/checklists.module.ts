import { Module, forwardRef } from '@nestjs/common';
import { ChecklistsController } from './controllers/checklists.controller';
import { ChecklistsService } from './services/checklists.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProjectsModule } from '../projects/projects.module';
import { TasksModule } from '../tasks/tasks.module';

@Module({
  imports: [NotificationsModule, forwardRef(() => ProjectsModule), forwardRef(() => TasksModule)],
  controllers: [ChecklistsController],
  providers: [ChecklistsService],
  exports: [ChecklistsService],
})
export class ChecklistsModule {}
