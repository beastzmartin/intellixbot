import { Module, forwardRef } from '@nestjs/common';
import { ProductivityViewsController } from './controllers/productivity-views.controller';
import { ProductivityViewsService } from './services/productivity-views.service';
import { ProjectsModule } from '../projects/projects.module';
import { TasksModule } from '../tasks/tasks.module';

@Module({
  imports: [forwardRef(() => ProjectsModule), forwardRef(() => TasksModule)],
  controllers: [ProductivityViewsController],
  providers: [ProductivityViewsService],
  exports: [ProductivityViewsService],
})
export class ProductivityViewsModule {}
