import { Module, forwardRef } from '@nestjs/common';
import { WorkloadController } from './controllers/workload.controller';
import { WorkloadService } from './services/workload.service';
import { RbacModule } from '../rbac/rbac.module';
import { ProjectsModule } from '../projects/projects.module';

@Module({
  imports: [RbacModule, forwardRef(() => ProjectsModule)],
  controllers: [WorkloadController],
  providers: [WorkloadService],
  exports: [WorkloadService],
})
export class WorkloadModule {}
