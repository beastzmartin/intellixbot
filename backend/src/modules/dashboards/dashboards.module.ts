import { Module, forwardRef } from '@nestjs/common';
import { DashboardsController } from './controllers/dashboards.controller';
import { DashboardsService } from './services/dashboards.service';
import { DashboardStatisticsService } from './services/dashboard-statistics.service';
import { DashboardLayoutService } from './services/dashboard-layout.service';
import { SmartActionCenterService } from './services/smart-action-center.service';
import { DashboardTelemetryService } from './services/dashboard-telemetry.service';
import { RbacModule } from '../rbac/rbac.module';
import { HrModule } from '../hr/hr.module';
import { ProjectsModule } from '../projects/projects.module';

@Module({
  imports: [RbacModule, forwardRef(() => HrModule), forwardRef(() => ProjectsModule)],
  controllers: [DashboardsController],
  providers: [
    DashboardsService,
    DashboardStatisticsService,
    DashboardLayoutService,
    SmartActionCenterService,
    DashboardTelemetryService,
  ],
  exports: [
    DashboardsService,
    DashboardStatisticsService,
    DashboardLayoutService,
    SmartActionCenterService,
    DashboardTelemetryService,
  ],
})
export class DashboardsModule { }
