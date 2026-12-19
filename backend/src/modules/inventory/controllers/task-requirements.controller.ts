import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RequireModule } from '../../rbac/decorators/require-module.decorator';
import { RequirePermissions } from '../../rbac/decorators/require-permissions.decorator';
import { ModuleGuard } from '../../rbac/guards/module.guard';
import { PermissionGuard } from '../../rbac/guards/permission.guard';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  ApplyRecipeDto,
  CreateRecipeDto,
  PublishRecipeVersionDto,
  RecipeQueryDto,
  RecipeStatusDto,
  RequestFromRequirementsDto,
  ReviseRequirementsDto,
} from '../dto/requirements.dto';
import { ServiceRecipesService } from '../requirements/service-recipes.service';
import { TaskRequirementsService } from '../requirements/task-requirements.service';

/**
 * Task material planning and service kits (Master Prompt 03, sections 8–9). Planning only: nothing
 * here reserves or moves stock. Task access is checked in the services with the canonical task policy.
 */
@ApiTags('Inventory Task Requirements')
@Controller('workspaces/:workspaceId/inventory')
@UseGuards(JwtAuthGuard, PermissionGuard, ModuleGuard)
@RequireModule('inventory')
@ApiBearerAuth('JWT-Auth')
export class TaskRequirementsController {
  constructor(
    private readonly requirements: TaskRequirementsService,
    private readonly recipes: ServiceRecipesService,
  ) {}

  @Get('tasks/:taskId/requirements')
  @ApiOperation({ summary: 'Planned materials of a task with request/issue progress, availability and readiness' })
  get(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('taskId', ParseUUIDPipe) taskId: string) {
    return this.requirements.get(u, ws, taskId);
  }

  @Get('tasks/:taskId/requirements/revisions/:revision')
  revision(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('taskId', ParseUUIDPipe) taskId: string, @Param('revision', ParseIntPipe) revision: number) {
    return this.requirements.getRevision(u, ws, taskId, revision);
  }

  @Post('tasks/:taskId/requirements/revise')
  @RequirePermissions(PermissionKey.INVENTORY_REQUIREMENTS_MANAGE)
  @HttpCode(HttpStatus.OK)
  revise(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('taskId', ParseUUIDPipe) taskId: string, @Body() dto: ReviseRequirementsDto) {
    return this.requirements.revise(u, ws, taskId, dto);
  }

  @Post('tasks/:taskId/requirements/apply-kit')
  @RequirePermissions(PermissionKey.INVENTORY_REQUIREMENTS_MANAGE)
  @HttpCode(HttpStatus.OK)
  applyKit(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('taskId', ParseUUIDPipe) taskId: string, @Body() dto: ApplyRecipeDto) {
    return this.requirements.applyRecipe(u, ws, taskId, dto);
  }

  @Post('tasks/:taskId/requirements/request')
  @RequirePermissions(PermissionKey.INVENTORY_MATERIALS_REQUEST)
  @ApiOperation({ summary: 'Draft a material request for what is still unrequested (follows the normal approval workflow)' })
  request(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('taskId', ParseUUIDPipe) taskId: string, @Body() dto: RequestFromRequirementsDto) {
    return this.requirements.requestOutstanding(u, ws, taskId, dto);
  }

  @Get('service-kits')
  listKits(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Query() q: RecipeQueryDto) {
    return this.recipes.list(u, ws, q);
  }

  @Get('service-kits/:id')
  getKit(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string, @Query('version') version?: string) {
    return this.recipes.get(u, ws, id, version ? Number(version) : undefined);
  }

  @Post('service-kits')
  @RequirePermissions(PermissionKey.INVENTORY_RECIPES_MANAGE)
  createKit(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Body() dto: CreateRecipeDto) {
    return this.recipes.create(u, ws, dto);
  }

  @Post('service-kits/:id/versions')
  @RequirePermissions(PermissionKey.INVENTORY_RECIPES_MANAGE)
  publishKit(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PublishRecipeVersionDto) {
    return this.recipes.publishVersion(u, ws, id, dto);
  }

  @Post('service-kits/:id/status')
  @RequirePermissions(PermissionKey.INVENTORY_RECIPES_MANAGE)
  @HttpCode(HttpStatus.OK)
  kitStatus(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RecipeStatusDto) {
    return this.recipes.setStatus(u, ws, id, dto);
  }
}
