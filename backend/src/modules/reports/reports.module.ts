import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module';
import { AuditModule } from '../audit/audit.module';
import { RbacModule } from '../rbac/rbac.module';
import { EventsModule } from '../events/events.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ActivityModule } from '../activity/activity.module';
import { InvitationsModule } from '../invitations/invitations.module';
import { ReportQueryEngineService } from './services/report-query-engine.service';
import { ReportsService } from './services/reports.service';
import { ReportsController } from './controllers/reports.controller';

@Module({
  imports: [
    DatabaseModule,
    AuditModule,
    RbacModule,
    EventsModule,
    NotificationsModule,
    ActivityModule,
    InvitationsModule,
  ],
  controllers: [ReportsController],
  providers: [ReportQueryEngineService, ReportsService],
  exports: [ReportQueryEngineService, ReportsService],
})
export class ReportsModule {}
