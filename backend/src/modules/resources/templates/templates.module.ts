import { Module } from '@nestjs/common';
import { InventoryModule } from '../../inventory/inventory.module';
import { SaasCoreModule } from '../../saas/core/saas-core.module';
import { ResourcesModule } from '../resources.module';
import { TemplateMarketplaceService } from './template-marketplace.service';
import { TemplatesController } from './templates.controller';

@Module({
  imports: [ResourcesModule, InventoryModule, SaasCoreModule],
  controllers: [TemplatesController],
  providers: [TemplateMarketplaceService],
  exports: [TemplateMarketplaceService],
})
export class TemplatesModule {}
