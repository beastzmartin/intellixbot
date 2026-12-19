import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { EventsModule } from '../events/events.module';
import { PlatformIntegrationsModule } from '../integrations/integrations.module';
import { ProjectsModule } from '../projects/projects.module';
import { SaasCoreModule } from '../saas/core/saas-core.module';
import { ResourcesController } from './controllers/resources.controller';
import { TaskRecordLinksController } from './controllers/task-record-links.controller';
import { ResourceBulkService } from './services/resource-bulk.service';
import { ResourceConfigService } from './services/resource-config.service';
import { ResourceRecordsService } from './services/resource-records.service';
import { ResourceTypesService } from './services/resource-types.service';
import { TaskRecordLinksService } from './task-links/task-record-links.service';

@Module({
  imports: [AuditModule, EventsModule, PlatformIntegrationsModule, SaasCoreModule, ProjectsModule],
  controllers: [ResourcesController, TaskRecordLinksController],
  providers: [ResourceConfigService, ResourceTypesService, ResourceRecordsService, ResourceBulkService, TaskRecordLinksService],
  exports: [ResourceConfigService, ResourceTypesService, ResourceRecordsService, ResourceBulkService, TaskRecordLinksService],
})
export class ResourcesModule {}
