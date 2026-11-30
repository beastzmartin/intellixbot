import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Query,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiParam, ApiQuery } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { TaskStatusesService } from '../services/task-statuses.service';
import { CreateTaskStatusDto, UpdateTaskStatusDto } from '../dto/task-status.dto';

@ApiTags('Task Statuses')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class TaskStatusesController {
  constructor(private readonly taskStatusesService: TaskStatusesService) {}

  @Get('workspaces/:workspaceId/task-statuses')
  @ApiOperation({ summary: 'List workspace task statuses (seeds defaults if not initialized)' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  @ApiQuery({ name: 'projectId', required: false, description: 'Optional Project UUID filter' })
  async listStatuses(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('projectId') projectId?: string,
  ) {
    return this.taskStatusesService.listStatuses(userId, workspaceId, projectId);
  }

  @Post('workspaces/:workspaceId/task-statuses')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create custom task status with semantic category' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  @ApiResponse({ status: 201, description: 'Status created successfully.' })
  async createStatus(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateTaskStatusDto,
  ) {
    return this.taskStatusesService.createStatus(userId, workspaceId, dto);
  }

  @Patch('task-statuses/:statusId')
  @ApiOperation({ summary: 'Update custom task status details' })
  @ApiParam({ name: 'statusId', description: 'Task Status UUID' })
  async updateStatus(
    @CurrentUser('id') userId: string,
    @Param('statusId') statusId: string,
    @Body() dto: UpdateTaskStatusDto,
  ) {
    return this.taskStatusesService.updateStatus(userId, statusId, dto);
  }

  @Delete('task-statuses/:statusId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete custom task status and optionally reassign existing tasks' })
  @ApiParam({ name: 'statusId', description: 'Task Status UUID' })
  @ApiQuery({ name: 'replacementStatusId', required: false, description: 'UUID of status to reassign tasks to' })
  async deleteStatus(
    @CurrentUser('id') userId: string,
    @Param('statusId') statusId: string,
    @Query('replacementStatusId') replacementStatusId?: string,
  ) {
    return this.taskStatusesService.deleteStatus(userId, statusId, replacementStatusId);
  }
}
