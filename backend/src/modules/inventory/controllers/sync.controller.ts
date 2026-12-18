import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RequireModule } from '../../rbac/decorators/require-module.decorator';
import { ModuleGuard } from '../../rbac/guards/module.guard';
import { PermissionGuard } from '../../rbac/guards/permission.guard';
import { SyncGatewayService } from '../sync/sync-gateway.service';
import { SyncBatchDto } from '../sync/sync.dto';

/**
 * Master Prompt 05 — offline sync gateway. Only allowlisted typed commands; each one is re-checked
 * against current membership, permissions, features, stock and approval rules before it runs.
 */
@ApiTags('Inventory Offline Sync')
@Controller('workspaces/:workspaceId/inventory/sync')
@UseGuards(JwtAuthGuard, PermissionGuard, ModuleGuard)
@RequireModule('inventory')
@ApiBearerAuth('JWT-Auth')
export class SyncController {
  constructor(private readonly sync: SyncGatewayService) {}

  @Get('capabilities')
  @ApiOperation({ summary: 'What this person may do offline in this workspace (policy, limits, allowed commands)' })
  capabilities(@CurrentUser('id') u: string, @Param('workspaceId') ws: string) {
    return this.sync.capabilities(u, ws);
  }

  @Post('commands')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit queued offline commands; returns one outcome per command' })
  submit(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Body() dto: SyncBatchDto) {
    return this.sync.submit(u, ws, dto);
  }

  @Get('commands/:clientCommandId')
  @ApiOperation({ summary: 'Outcome of one of my commands (after a lost response)' })
  status(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('clientCommandId') id: string) {
    return this.sync.status(u, ws, id.toLowerCase());
  }
}
