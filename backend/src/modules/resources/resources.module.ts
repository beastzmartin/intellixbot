import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { EventsModule } from '../events/events.module';
import { PlatformIntegrationsModule } from '../integrations/integrations.module';
import { SaasCoreModule } from '../saas/core/saas-core.module';
import { ResourcesController } from './controllers/resources.controller';
import { ResourceBulkService } from './services/resource-bulk.service';
import { ResourceConfigService } from './services/resource-config.service';
import { ResourceRecordsService } from './services/resource-records.service';
import { ResourceTypesService } from './services/resource-types.service';

@Module({
  imports: [AuditModule, EventsModule, PlatformIntegrationsModule, SaasCoreModule],
  controllers: [ResourcesController],
  providers: [ResourceConfigService, ResourceTypesService, ResourceRecordsService, ResourceBulkService],
  exports: [ResourceConfigService, ResourceTypesService, ResourceRecordsService, ResourceBulkService],
})
export class ResourcesModule {}
