import { Module } from '@nestjs/common';
import { AnalyticsController } from './controllers/analytics.controller';
import { AnalyticsService } from './services/analytics.service';
import { RbacModule } from '../rbac/rbac.module';
import { ProjectsModule } from '../projects/projects.module';

@Module({
  imports: [RbacModule, ProjectsModule],
  controllers: [AnalyticsController],
  providers: [AnalyticsService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
