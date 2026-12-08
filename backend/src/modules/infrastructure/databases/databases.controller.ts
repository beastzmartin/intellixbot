import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Admin, AdminContext, Can, PlatformController, Sensitive } from '../../saas/platform/platform-admin.guard';
import { DATABASE_PROVIDERS, DATABASE_PURPOSES } from './database-registry.constants';
import { DatabaseRegistryService } from './database-registry.service';
import {
  DatabaseConnectionDto, DatabaseReasonDto, DatabaseStatusDto, RegisterDatabaseDto, RotateDatabaseCredentialsDto, UpdateDatabaseDto,
} from './databases.dto';

/**
 * Super Admin → Infrastructure → Databases. Platform administrators only (MFA + permission);
 * changes need a recent step-up and are written to the hash-chained platform audit log.
 * No route returns a password or a full connection string, and none runs arbitrary SQL.
 */
@ApiTags('Platform Infrastructure: Databases')
@PlatformController()
@Controller('platform/databases')
export class PlatformDatabasesController {
  constructor(private readonly registry: DatabaseRegistryService) {}

  @Get() @Can('databases.read') @ApiOperation({ summary: 'Dashboard totals, control-plane status and every registered database' })
  summary() {
    return this.registry.summary();
  }

  @Get('providers') @Can('databases.read') @ApiOperation({ summary: 'Supported providers and purposes' })
  providers() {
    return {
      providers: Object.entries(DATABASE_PROVIDERS).map(([key, v]) => ({ key, ...v })),
      purposes: DATABASE_PURPOSES,
    };
  }

  @Get(':id') @Can('databases.read') @ApiOperation({ summary: 'One database: settings, recent health samples and audit history' })
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.registry.detail(id);
  }

  @Post('test') @Can('databases.manage') @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Test an unsaved configuration (read-only; never migrates or writes)' })
  test(@Body() dto: DatabaseConnectionDto) {
    return this.registry.testConfiguration(dto);
  }

  @Post() @Can('databases.manage') @Sensitive() @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @ApiOperation({ summary: 'Register a database (tested first; password sealed with AES-256-GCM)' })
  register(@Admin() a: AdminContext, @Body() dto: RegisterDatabaseDto) {
    return this.registry.register(a, dto);
  }

  @Patch(':id') @Can('databases.manage') @Sensitive()
  @ApiOperation({ summary: 'Change name, purpose, region, capacity, pool or TLS settings' })
  update(@Admin() a: AdminContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDatabaseDto) {
    return this.registry.update(a, id, dto);
  }

  @Post(':id/check') @Can('databases.read') @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Run a health check now' })
  check(@Param('id', ParseUUIDPipe) id: string) {
    return this.registry.checkServer(id);
  }

  @Post(':id/rotate-credentials') @Can('databases.manage') @Sensitive() @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @ApiOperation({ summary: 'Replace the username/password after testing them' })
  rotate(@Admin() a: AdminContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RotateDatabaseCredentialsDto) {
    return this.registry.rotateCredentials(a, id, dto);
  }

  @Post(':id/status') @Can('databases.manage') @Sensitive()
  @ApiOperation({ summary: 'Set ACTIVE, MAINTENANCE or DISABLED' })
  status(@Admin() a: AdminContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DatabaseStatusDto) {
    return this.registry.setStatus(a, id, dto.status, dto.reason);
  }

  @Post('reseal') @Can('databases.manage') @Sensitive()
  @ApiOperation({ summary: 'Re-encrypt every stored password with the active key' })
  reseal(@Admin() a: AdminContext, @Body() dto: DatabaseReasonDto) {
    return this.registry.resealAll(a, dto.reason);
  }
}
