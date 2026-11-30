import { Module } from '@nestjs/common';
import { WorkloadController } from './controllers/workload.controller';
import { WorkloadService } from './services/workload.service';
import { RbacModule } from '../rbac/rbac.module';

@Module({
  imports: [RbacModule],
  controllers: [WorkloadController],
  providers: [WorkloadService],
  exports: [WorkloadService],
})
export class WorkloadModule {}
