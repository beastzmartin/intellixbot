import {
  Controller,
  Get,
  Post,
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
import { TaskListsService } from '../services/task-lists.service';
import {
  CreateTaskListDto,
  UpdateTaskListDto,
  MoveTaskListDto,
  ReorderTaskListDto,
} from '../dto/task-list.dto';

@ApiTags('Task Lists')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class TaskListsController {
  constructor(private readonly taskListsService: TaskListsService) {}

  @Post('projects/:projectId/task-lists')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new Task List in a Project' })
  @ApiParam({ name: 'projectId', description: 'Project UUID' })
  @ApiResponse({ status: 201, description: 'Task List successfully created.' })
  async createTaskList(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: CreateTaskListDto,
  ) {
    return this.taskListsService.createTaskList(userId, projectId, dto);
  }

  @Get('workspaces/:workspaceId/inbox')
  @ApiOperation({ summary: 'Get or initialize personal Quick Capture Inbox' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async getOrCreateInbox(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.taskListsService.getOrCreateInbox(userId, workspaceId);
  }

  @Get('projects/:projectId/task-lists')
  @ApiOperation({ summary: 'List all Task Lists in a Project' })
  @ApiParam({ name: 'projectId', description: 'Project UUID' })
  async listTaskLists(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.taskListsService.listTaskLists(userId, projectId);
  }

  @Get('task-lists/:taskListId')
  @ApiOperation({ summary: 'Get Task List details' })
  @ApiParam({ name: 'taskListId', description: 'Task List UUID' })
  async getTaskList(
    @CurrentUser('id') userId: string,
    @Param('taskListId') taskListId: string,
  ) {
    return this.taskListsService.getTaskList(userId, taskListId);
  }

  @Patch('task-lists/:taskListId')
  @ApiOperation({ summary: 'Update Task List name, description or default settings' })
  @ApiParam({ name: 'taskListId', description: 'Task List UUID' })
  async updateTaskList(
    @CurrentUser('id') userId: string,
    @Param('taskListId') taskListId: string,
    @Body() dto: UpdateTaskListDto,
  ) {
    return this.taskListsService.updateTaskList(userId, taskListId, dto);
  }

  @Post('task-lists/:taskListId/move')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Move Task List to another project or folder' })
  @ApiParam({ name: 'taskListId', description: 'Task List UUID' })
  async moveTaskList(
    @CurrentUser('id') userId: string,
    @Param('taskListId') taskListId: string,
    @Body() dto: MoveTaskListDto,
  ) {
    return this.taskListsService.moveTaskList(userId, taskListId, dto);
  }

  @Post('task-lists/:taskListId/reorder')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reorder Task List using float indexing' })
  @ApiParam({ name: 'taskListId', description: 'Task List UUID' })
  async reorderTaskList(
    @CurrentUser('id') userId: string,
    @Param('taskListId') taskListId: string,
    @Body() dto: ReorderTaskListDto,
  ) {
    return this.taskListsService.reorderTaskList(userId, taskListId, dto);
  }

  @Delete('task-lists/:taskListId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Soft delete Task List and its tasks' })
  @ApiParam({ name: 'taskListId', description: 'Task List UUID' })
  async deleteTaskList(
    @CurrentUser('id') userId: string,
    @Param('taskListId') taskListId: string,
  ) {
    return this.taskListsService.deleteTaskList(userId, taskListId);
  }
}
