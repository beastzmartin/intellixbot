import { SyncGatewayService } from './sync/sync-gateway.service';
import { SyncController } from './controllers/sync.controller';
import { ScanResolverService } from './scan/scan-resolver.service';
import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { EventsModule } from '../events/events.module';
import { ResourcesModule } from '../resources/resources.module';
import { SaasCoreModule } from '../saas/core/saas-core.module';
import { InventoryController } from './controllers/inventory.controller';
import { InventoryStockController } from './controllers/inventory-stock.controller';
import { MaterialRequestsController } from './controllers/material-requests.controller';
import { TaskRequirementsController } from './controllers/task-requirements.controller';
import { ServiceRecipesService } from './requirements/service-recipes.service';
import { TaskRequirementsService } from './requirements/task-requirements.service';
import { ProjectsModule } from '../projects/projects.module';
import { MaterialRequestsService } from './materials/material-requests.service';
import { ReplenishmentService } from './stock/replenishment.service';
import { InventoryReservationsService } from './stock/inventory-reservations.service';
import { InventoryStockReadService } from './stock/inventory-stock-read.service';
import { InventoryStockService } from './stock/inventory-stock.service';
import { InventoryTransfersService } from './stock/inventory-transfers.service';
import { StockPostingEngine } from './stock/stock-posting.engine';
import { InventoryCatalogService } from './services/inventory-catalog.service';
import { InventoryCategoriesService } from './services/inventory-categories.service';
import { InventoryUomsService } from './services/inventory-uoms.service';
import { ResourceLocationsService } from './services/resource-locations.service';

@Module({
  imports: [AuditModule, EventsModule, SaasCoreModule, ResourcesModule, ProjectsModule],
  controllers: [InventoryController, InventoryStockController, MaterialRequestsController, TaskRequirementsController, SyncController],
  providers: [
    InventoryCatalogService,
    InventoryCategoriesService,
    InventoryUomsService,
    ResourceLocationsService,
    StockPostingEngine,
    InventoryStockReadService,
    ScanResolverService,
    SyncGatewayService,
    InventoryStockService,
    InventoryReservationsService,
    InventoryTransfersService,
    MaterialRequestsService,
    ReplenishmentService,
    ServiceRecipesService,
    TaskRequirementsService,
  ],
  exports: [
    InventoryCatalogService,
    InventoryCategoriesService,
    InventoryUomsService,
    ResourceLocationsService,
    StockPostingEngine,
    InventoryStockService,
    InventoryReservationsService,
    InventoryTransfersService,
    InventoryStockReadService,
    MaterialRequestsService,
    ServiceRecipesService,
    TaskRequirementsService,
  ],
})
export class InventoryModule {}
