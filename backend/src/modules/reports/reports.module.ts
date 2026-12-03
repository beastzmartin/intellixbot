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
import { ClientsModule } from '../clients/clients.module';
import { ProjectsModule } from '../projects/projects.module';
import {
  GeneratedReportsController,
  ReportBuilderController,
  ReportInsightsController,
  ReportTemplatesController,
} from './center/generated-reports.controller';
import { GeneratedReportsService } from './center/generated-reports.service';
import { ReportAccessService } from './center/report-access.service';
import { ReportGenerationService } from './center/report-generation.service';
import { ReportFactsService } from './center/report-facts.service';
import { ReportInsightsService } from './center/report-insights.service';
import { ReportQueryService } from './center/report-query.service';
import { ReportScopeService } from './center/report-scope.service';
import { ReportSummaryService } from './center/report-summary.service';
import { ReportTemplatesService } from './center/report-templates.service';
import { ReportWorkerService } from './center/report-worker.service';
import { ReportAiController } from './ai/report-ai.controller';
import { ReportAiAnalysisService } from './ai/report-ai-analysis.service';
import { ReportAiService } from './ai/report-ai.service';

@Module({
  imports: [
    DatabaseModule,
    AuditModule,
    RbacModule,
    EventsModule,
    NotificationsModule,
    ActivityModule,
    InvitationsModule,
    ProjectsModule,
    ClientsModule,
  ],
  controllers: [ReportsController, ReportBuilderController, ReportInsightsController, GeneratedReportsController, ReportTemplatesController, ReportAiController],
  providers: [
    ReportQueryEngineService,
    ReportsService,
    ReportScopeService,
    ReportQueryService,
    ReportFactsService,
    ReportInsightsService,
    ReportSummaryService,
    ReportAccessService,
    ReportGenerationService,
    ReportWorkerService,
    GeneratedReportsService,
    ReportTemplatesService,
    ReportAiAnalysisService,
    ReportAiService,
  ],
  exports: [ReportQueryEngineService, ReportsService, ReportWorkerService],
})
export class ReportsModule {}
