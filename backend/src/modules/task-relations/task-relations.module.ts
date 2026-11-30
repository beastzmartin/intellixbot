import { Module, forwardRef } from '@nestjs/common';
import { TaskRelationsController } from './controllers/task-relations.controller';
import { TaskRelationsService } from './services/task-relations.service';
import { ProjectsModule } from '../projects/projects.module';

@Module({
  imports: [forwardRef(() => ProjectsModule)],
  controllers: [TaskRelationsController],
  providers: [TaskRelationsService],
  exports: [TaskRelationsService],
})
export class TaskRelationsModule {}
