import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RequireModule } from '../../rbac/decorators/require-module.decorator';
import { RequirePermissions } from '../../rbac/decorators/require-permissions.decorator';
import { ModuleGuard } from '../../rbac/guards/module.guard';
import { PermissionGuard } from '../../rbac/guards/permission.guard';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  ConsumeMaterialDto,
  CreateMaterialRequestDto,
  DecideMaterialRequestDto,
  MaterialLinesCommandDto,
  MaterialRequestQueryDto,
  ReturnMaterialDto,
  ReviseMaterialRequestDto,
  SimpleMaterialCommandDto,
} from '../dto/materials.dto';
import { MaterialRequestsService } from '../materials/material-requests.service';

/**
 * Task-connected materials (Master Prompt 03). Commands carry an idempotencyKey; physical steps post
 * canonical inventory transactions; approvals go through the existing approval engine.
 * Ownership rules (requester, custodian, supervisor) are enforced in the service.
 */
@ApiTags('Inventory Material Requests')
@Controller('workspaces/:workspaceId/inventory')
@UseGuards(JwtAuthGuard, PermissionGuard, ModuleGuard)
@RequireModule('inventory')
@ApiBearerAuth('JWT-Auth')
export class MaterialRequestsController {
  constructor(private readonly materials: MaterialRequestsService) {}

  @Get('material-requests')
  list(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Query() q: MaterialRequestQueryDto) {
    return this.materials.list(u, ws, q);
  }

  @Get('material-requests/:id')
  get(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.materials.get(u, ws, id);
  }

  @Get('tasks/:taskId/materials')
  @ApiOperation({ summary: 'Material requests, custody and reconciliation of one task' })
  task(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('taskId', ParseUUIDPipe) taskId: string) {
    return this.materials.taskSummary(u, ws, taskId);
  }

  @Get('my-custody')
  @RequirePermissions(PermissionKey.INVENTORY_MATERIALS_USE)
  myCustody(@CurrentUser('id') u: string, @Param('workspaceId') ws: string) {
    return this.materials.myCustody(u, ws);
  }

  @Post('material-requests')
  @RequirePermissions(PermissionKey.INVENTORY_MATERIALS_REQUEST)
  create(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Body() dto: CreateMaterialRequestDto) {
    return this.materials.create(u, ws, dto);
  }

  @Post('material-requests/:id/revise')
  @RequirePermissions(PermissionKey.INVENTORY_MATERIALS_REQUEST)
  @HttpCode(HttpStatus.OK)
  revise(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviseMaterialRequestDto) {
    return this.materials.revise(u, ws, id, dto);
  }

  @Post('material-requests/:id/submit')
  @RequirePermissions(PermissionKey.INVENTORY_MATERIALS_REQUEST)
  @HttpCode(HttpStatus.OK)
  submit(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SimpleMaterialCommandDto) {
    return this.materials.submit(u, ws, id, dto);
  }

  @Post('material-requests/:id/decide')
  @RequirePermissions(PermissionKey.INVENTORY_MATERIALS_APPROVE)
  @HttpCode(HttpStatus.OK)
  decide(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideMaterialRequestDto) {
    return this.materials.decide(u, ws, id, dto);
  }

  @Post('material-requests/:id/reserve')
  @RequirePermissions(PermissionKey.INVENTORY_MATERIALS_ISSUE)
  @HttpCode(HttpStatus.OK)
  reserve(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SimpleMaterialCommandDto) {
    return this.materials.reserve(u, ws, id, dto);
  }

  @Post('material-requests/:id/issue')
  @RequirePermissions(PermissionKey.INVENTORY_MATERIALS_ISSUE)
  @HttpCode(HttpStatus.OK)
  issue(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MaterialLinesCommandDto) {
    return this.materials.issue(u, ws, id, dto);
  }

  @Post('material-requests/:id/acknowledge')
  @RequirePermissions(PermissionKey.INVENTORY_MATERIALS_USE)
  @HttpCode(HttpStatus.OK)
  acknowledge(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MaterialLinesCommandDto) {
    return this.materials.acknowledge(u, ws, id, dto);
  }

  @Post('material-requests/:id/reject-handover')
  @RequirePermissions(PermissionKey.INVENTORY_MATERIALS_USE)
  @HttpCode(HttpStatus.OK)
  rejectHandover(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MaterialLinesCommandDto) {
    return this.materials.rejectHandover(u, ws, id, dto);
  }

  @Post('material-requests/:id/consume')
  @RequirePermissions(PermissionKey.INVENTORY_MATERIALS_USE)
  @HttpCode(HttpStatus.OK)
  consume(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConsumeMaterialDto) {
    return this.materials.consume(u, ws, id, dto);
  }

  @Post('material-requests/:id/returns')
  @RequirePermissions(PermissionKey.INVENTORY_MATERIALS_RETURN_ACCEPT)
  @HttpCode(HttpStatus.OK)
  acceptReturn(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReturnMaterialDto) {
    return this.materials.acceptReturn(u, ws, id, dto);
  }

  @Post('material-requests/:id/cancel')
  @RequirePermissions(PermissionKey.INVENTORY_MATERIALS_REQUEST)
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SimpleMaterialCommandDto) {
    return this.materials.cancel(u, ws, id, dto);
  }
}
