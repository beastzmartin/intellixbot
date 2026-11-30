import { Module, forwardRef } from '@nestjs/common';
import { AutomationsController } from './controllers/automations.controller';
import { AutomationsService } from './services/automations.service';
import { RbacModule } from '../rbac/rbac.module';
import { EventsModule } from '../events/events.module';
import { TasksModule } from '../tasks/tasks.module';

@Module({
  imports: [RbacModule, EventsModule, forwardRef(() => TasksModule)],
  controllers: [AutomationsController],
  providers: [AutomationsService],
  exports: [AutomationsService],
})
export class AutomationsModule {}
