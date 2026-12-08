import { Module } from '@nestjs/common';
import { DatabaseConnectionManager } from './database-connection-manager.service';
import { DatabaseHealthMonitorService } from './database-health-monitor.service';
import { DatabaseRegistryService } from './database-registry.service';
import { DatabaseSecretVault } from './database-secret-vault.service';
import { PlatformDatabasesController } from './databases.controller';

/** Multi-PostgreSQL Phase 1. See docs/database/MULTI_DATABASE_PLAN.md. */
@Module({
  controllers: [PlatformDatabasesController],
  providers: [DatabaseSecretVault, DatabaseConnectionManager, DatabaseRegistryService, DatabaseHealthMonitorService],
  exports: [DatabaseRegistryService, DatabaseConnectionManager],
})
export class DatabasesModule {}
