import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Param,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiParam } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { TaskRelationsService } from '../services/task-relations.service';
import {
  CreateDependencyDto,
  UpdateDependencyDto,
  CreateRelationshipDto,
  WatcherDto,
  SetWatchersDto,
} from '../dto/task-relation.dto';

@ApiTags('Task Dependencies & Relationships')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class TaskRelationsController {
  constructor(private readonly relationsService: TaskRelationsService) {}

  @Post('tasks/:taskId/dependencies')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add dependency constraint with graph cycle detection' })
  @ApiParam({ name: 'taskId', description: 'Predecessor Task ID' })
  @ApiResponse({ status: 201, description: 'Dependency created successfully.' })
  async addDependency(
    @CurrentUser('id') userId: string,
    @Param('taskId') predecessorTaskId: string,
    @Body() dto: CreateDependencyDto,
  ) {
    return this.relationsService.addDependency(userId, predecessorTaskId, dto);
  }

  @Get('tasks/:taskId/dependencies')
  @ApiOperation({ summary: 'List predecessors and successors for a task' })
  @ApiParam({ name: 'taskId', description: 'Task ID' })
  async listDependencies(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.relationsService.listDependencies(userId, taskId);
  }

  @Patch('dependencies/:dependencyId')
  @ApiOperation({ summary: 'Update dependency constraint type or lag minutes' })
  async updateDependency(
    @CurrentUser('id') userId: string,
    @Param('dependencyId') dependencyId: string,
    @Body() dto: UpdateDependencyDto,
  ) {
    return this.relationsService.updateDependency(userId, dependencyId, dto);
  }

  @Delete('dependencies/:dependencyId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove a task dependency' })
  @ApiParam({ name: 'dependencyId', description: 'Dependency ID' })
  async removeDependency(
    @CurrentUser('id') userId: string,
    @Param('dependencyId') dependencyId: string,
  ) {
    return this.relationsService.removeDependency(userId, dependencyId);
  }

  @Get('tasks/:taskId/relationships')
  @ApiOperation({ summary: 'List task relationships' })
  async listRelationships(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.relationsService.listRelationships(userId, taskId);
  }

  @Post('tasks/:taskId/relationships')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add task relationship (e.g. RELATED_TO, DUPLICATES)' })
  @ApiParam({ name: 'taskId', description: 'Source Task ID' })
  async addRelationship(
    @CurrentUser('id') userId: string,
    @Param('taskId') sourceTaskId: string,
    @Body() dto: CreateRelationshipDto,
  ) {
    return this.relationsService.addRelationship(userId, sourceTaskId, dto);
  }

  @Delete('relationships/:relationshipId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove task relationship' })
  @ApiParam({ name: 'relationshipId', description: 'Relationship ID' })
  async removeRelationship(
    @CurrentUser('id') userId: string,
    @Param('relationshipId') relationshipId: string,
  ) {
    return this.relationsService.removeRelationship(userId, relationshipId);
  }

  @Get('tasks/:taskId/watchers')
  @ApiOperation({ summary: 'List watchers subscribed to a task' })
  async listWatchers(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.relationsService.listWatchers(userId, taskId);
  }

  @Post('tasks/:taskId/watchers')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Subscribe to task updates as watcher' })
  @ApiParam({ name: 'taskId', description: 'Task ID' })
  async addWatcher(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto?: WatcherDto,
  ) {
    return this.relationsService.addWatcher(userId, taskId, dto?.userId);
  }

  @Put('tasks/:taskId/watchers')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Replace full watchers list for a task' })
  async setWatchers(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: SetWatchersDto,
  ) {
    return this.relationsService.setWatchers(userId, taskId, dto.userIds);
  }

  @Delete('tasks/:taskId/watchers/:targetUserId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove a specific watcher user from task' })
  async removeWatcherByParam(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Param('targetUserId') targetUserId: string,
  ) {
    return this.relationsService.removeWatcher(userId, taskId, targetUserId);
  }

  @Delete('tasks/:taskId/watchers')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Unsubscribe from task updates' })
  @ApiParam({ name: 'taskId', description: 'Task ID' })
  async removeWatcher(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto?: WatcherDto,
  ) {
    return this.relationsService.removeWatcher(userId, taskId, dto?.userId);
  }
}
