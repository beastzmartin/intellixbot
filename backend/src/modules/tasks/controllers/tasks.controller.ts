import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  Res,
  Inject,
  Optional,
  forwardRef,
  BadRequestException,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { TaskVoiceCommentService } from '../services/task-voice-comment.service';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiParam, ApiQuery } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { applySafeDownloadHeaders } from '../../integrations/file-security.util';
import { TasksService } from '../services/tasks.service';
import { TaskUnifiedService } from '../services/task-unified.service';
import { TaskCompletionEngineService } from '../services/task-completion-engine.service';
import { TaskRemindersService, RequestedTaskReminderInput } from '../../task-settings/services/task-reminders.service';
import {
  CreateTaskDto,
  CreateUnifiedTaskDto,
  UpdateTaskDto,
  CreateSubtaskDto,
  ReparentTaskDto,
  MoveTaskDto,
  BulkMoveTasksProjectDto,
  ReorderTaskDto,
  DuplicateTaskDto,
  AssignTaskDto,
  TaskQueryDto,
  BulkTaskOperationDto,
  CreateTaskCommentDto,
  EditVoiceTranscriptDto,
  CreateTaskAttachmentDto,
  ToggleCommentReactionDto,
  SaveTaskDraftDto,
  CreateTaskTemplateDto,
  UpdateTaskTemplateDto,
  SubmitTaskCompletionProofDto,
  ReviewTaskCompletionProofDto,
  VerifyTaskLocationDto,
  RequestLocationExceptionDto,
  ReviewLocationExceptionDto,
  UpsertTaskRecurrenceDto,
} from '../dto/task.dto';

@ApiTags('Tasks')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class TasksController {
  constructor(
    private readonly tasksService: TasksService,
    private readonly taskUnifiedService: TaskUnifiedService,
    @Optional()
    @Inject(forwardRef(() => TaskCompletionEngineService))
    private readonly completionEngine?: TaskCompletionEngineService,
    @Optional() private readonly taskRemindersService?: TaskRemindersService,
    @Optional() private readonly voiceComments?: TaskVoiceCommentService,
  ) { }

  @Get('workspaces/:workspaceId/tasks/archived')
  @ApiOperation({ summary: 'List archived tasks' })
  async listArchivedTasks(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.tasksService.listRemovedTasks(userId, workspaceId, 'archived');
  }

  @Get('workspaces/:workspaceId/tasks/trash')
  @ApiOperation({ summary: 'List deleted tasks' })
  async listTrashedTasks(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.tasksService.listRemovedTasks(userId, workspaceId, 'trash');
  }

  @Get('workspaces/:workspaceId/tasks/create-context')
  @ApiOperation({ summary: 'Get unified contextual bootstrap data for Advanced Add Task modal (projects, eligible assignees, departments, clients, custom fields, workflows, settings, drafts, templates)' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace ID' })
  @ApiQuery({ name: 'projectId', required: false })
  @ApiQuery({ name: 'departmentId', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'clientId', required: false })
  @ApiQuery({ name: 'templateId', required: false })
  @ApiQuery({ name: 'taskType', required: false })
  @ApiQuery({ name: 'contextKey', required: false })
  async getCreateContext(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('projectId') projectId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('employeeId') employeeId?: string,
    @Query('clientId') clientId?: string,
    @Query('templateId') templateId?: string,
    @Query('taskType') taskType?: string,
    @Query('contextKey') contextKey?: string,
  ) {
    return this.taskUnifiedService.getCreateContext(userId, workspaceId, {
      projectId,
      departmentId,
      employeeId,
      clientId,
      templateId,
      taskType,
      contextKey,
    });
  }

  @Post('workspaces/:workspaceId/tasks/unified')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create one or more tasks through the unified Add Task orchestration engine (supports Collaborative vs Individual multi-assignee modes)' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace ID' })
  async createUnifiedTask(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateUnifiedTaskDto,
  ) {
    return this.taskUnifiedService.createUnifiedTasks(userId, workspaceId, dto);
  }

  @Post('tasks/bulk-move-project')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bulk move multiple tasks to a target project or detach to Inbox with policy validation' })
  async bulkMoveTasksToProject(
    @CurrentUser('id') userId: string,
    @Body() dto: BulkMoveTasksProjectDto,
  ) {
    return this.tasksService.bulkMoveTasksToProject(userId, dto);
  }

  @Get('tasks/:taskId/completion-readiness')
  @ApiOperation({ summary: 'Evaluate all completion gates (permissions, checklists, dependencies, GPS, proof, custom fields, approvals) for a task' })
  async getCompletionReadiness(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    if (!this.completionEngine) {
      throw new BadRequestException({ code: 'ENGINE_UNAVAILABLE', message: 'Completion engine not available.' });
    }
    // The task must be readable by the caller; the answer changes nothing
    return this.completionEngine.getCompletionReadinessForUser(userId, taskId);
  }

  @Post('tasks/:taskId/completion-proof')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit task-level completion proof before marking task complete' })
  async submitCompletionProof(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: SubmitTaskCompletionProofDto,
  ) {
    return this.tasksService.submitCompletionProof(userId, taskId, dto);
  }

  @Get('tasks/:taskId/completion-proofs')
  @ApiOperation({ summary: 'List task completion proof submissions and review history' })
  async listCompletionProofs(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    if (!this.completionEngine) return [];
    return this.completionEngine.listCompletionProofs(userId, taskId);
  }

  @Post('tasks/:taskId/completion-proofs/review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve, reject, or request changes on task completion proof' })
  async reviewCompletionProof(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: ReviewTaskCompletionProofDto,
  ) {
    if (!this.completionEngine) {
      throw new BadRequestException({ code: 'ENGINE_UNAVAILABLE', message: 'Completion engine not available.' });
    }
    return this.completionEngine.reviewCompletionProof(userId, taskId, dto);
  }

  @Post('tasks/:taskId/location/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify one-time current device GPS coordinates against task on-site geofence' })
  async verifyTaskLocation(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: VerifyTaskLocationDto,
  ) {
    if (!this.completionEngine) {
      throw new BadRequestException({ code: 'ENGINE_UNAVAILABLE', message: 'Completion engine not available.' });
    }
    return this.completionEngine.verifyTaskLocation(userId, taskId, dto);
  }

  @Post('tasks/:taskId/location/exception')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request manager exception override when on-site GPS check cannot pass' })
  async requestLocationException(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: RequestLocationExceptionDto,
  ) {
    if (!this.completionEngine) {
      throw new BadRequestException({ code: 'ENGINE_UNAVAILABLE', message: 'Completion engine not available.' });
    }
    return this.completionEngine.requestLocationException(userId, taskId, dto.reason, { phase: dto.phase, checkpointId: dto.checkpointId });
  }

  @Post('tasks/:taskId/location/exception/review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve or reject employee on-site location verification exception request' })
  async reviewLocationException(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: ReviewLocationExceptionDto,
  ) {
    if (!this.completionEngine) {
      throw new BadRequestException({ code: 'ENGINE_UNAVAILABLE', message: 'Completion engine not available.' });
    }
    const normalizedDecision = dto.decision === 'APPROVED' || dto.decision === 'APPROVE' ? 'APPROVE' : 'REJECT';
    return this.completionEngine.reviewLocationException(userId, taskId, {
      decision: normalizedDecision,
      note: dto.note ?? dto.comment,
      verificationId: dto.verificationId,
    });
  }

  @Get('tasks/:taskId/location/verifications')
  @ApiOperation({ summary: 'List on-site location verification records & exceptions for a task' })
  async listLocationVerifications(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    if (!this.completionEngine) return [];
    return this.completionEngine.listLocationVerifications(userId, taskId);
  }

  // Persistent Task Drafts
  @Get('workspaces/:workspaceId/task-drafts')
  @ApiOperation({ summary: 'Get saved Add Task draft for workspace + contextKey' })
  async getTaskDraft(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('contextKey') contextKey = 'global',
  ) {
    return this.taskUnifiedService.getTaskDraft(userId, workspaceId, contextKey);
  }

  @Put('workspaces/:workspaceId/task-drafts')
  @ApiOperation({ summary: 'Save or update Add Task draft cleanly' })
  async saveTaskDraft(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: SaveTaskDraftDto,
  ) {
    return this.taskUnifiedService.saveTaskDraft(userId, workspaceId, dto);
  }

  @Delete('workspaces/:workspaceId/task-drafts')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Discard saved Add Task draft' })
  async deleteTaskDraft(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('contextKey') contextKey = 'global',
  ) {
    return this.taskUnifiedService.deleteTaskDraft(userId, workspaceId, contextKey);
  }

  // Reusable Task Templates
  @Get('workspaces/:workspaceId/task-templates')
  @ApiOperation({ summary: 'List accessible Task Templates in workspace' })
  async listTaskTemplates(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('scopeType') scopeType?: string,
    @Query('projectId') projectId?: string,
    @Query('departmentId') departmentId?: string,
  ) {
    return this.taskUnifiedService.listTaskTemplates(userId, workspaceId, {
      scopeType,
      projectId,
      departmentId,
    });
  }

  @Post('workspaces/:workspaceId/task-templates')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Save a Task configuration as a reusable Task Template' })
  async createTaskTemplate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateTaskTemplateDto,
  ) {
    return this.taskUnifiedService.createTaskTemplate(userId, workspaceId, dto);
  }

  @Patch('task-templates/:templateId')
  @ApiOperation({ summary: 'Update a Task Template' })
  async updateTaskTemplate(
    @CurrentUser('id') userId: string,
    @Param('templateId') templateId: string,
    @Body() dto: UpdateTaskTemplateDto,
  ) {
    return this.taskUnifiedService.updateTaskTemplate(userId, templateId, dto);
  }

  @Delete('task-templates/:templateId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive/remove a Task Template' })
  async deleteTaskTemplate(
    @CurrentUser('id') userId: string,
    @Param('templateId') templateId: string,
  ) {
    return this.taskUnifiedService.deleteTaskTemplate(userId, templateId);
  }

  @Post('workspaces/:workspaceId/task-templates/:templateId/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resolve and revalidate a Task Template against current permissions, projects, and active employees' })
  async resolveTaskTemplate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('templateId') templateId: string,
    @Body() body?: { projectId?: string | null },
  ) {
    return this.taskUnifiedService.resolveTemplateForAddTask(
      userId,
      workspaceId,
      templateId,
      body?.projectId,
    );
  }

  @Post('task-lists/:taskListId/tasks')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new Task in a Task List' })
  @ApiParam({ name: 'taskListId', description: 'Task List UUID' })
  @ApiResponse({ status: 201, description: 'Task created successfully.' })
  async createTask(
    @CurrentUser('id') userId: string,
    @Param('taskListId') taskListId: string,
    @Body() dto: CreateTaskDto,
  ) {
    return this.tasksService.createTask(userId, taskListId, dto);
  }

  @Post('projects/:projectId/tasks')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new Task directly inside a Project (with optional Task Group/Milestone)' })
  @ApiParam({ name: 'projectId', description: 'Project UUID' })
  @ApiResponse({ status: 201, description: 'Task created successfully.' })
  async createProjectTask(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: CreateTaskDto,
  ) {
    return this.tasksService.createProjectTask(userId, projectId, dto);
  }

  @Get('tasks/:taskId')
  @ApiOperation({ summary: 'Get full Task details with assignees, subtasks and checklists' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async getTask(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.tasksService.getTask(userId, taskId);
  }

  @Patch('tasks/:taskId')
  @ApiOperation({ summary: 'Update Task with optimistic locking (expectedVersion)' })
  @ApiParam({ name: 'taskId', description: 'Task ID' })
  async updateTask(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: UpdateTaskDto,
  ) {
    return this.tasksService.updateTask(userId, taskId, dto);
  }

  @Put('tasks/:taskId')
  @ApiOperation({ summary: 'Replace / Update Task properties cleanly preserving nested relations and history' })
  @ApiParam({ name: 'taskId', description: 'Task ID' })
  async replaceTask(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: UpdateTaskDto,
  ) {
    return this.tasksService.updateTask(userId, taskId, dto);
  }

  @Post('tasks/:taskId/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark task completed with automatic status change' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async completeTask(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.tasksService.completeTask(userId, taskId);
  }

  @Post('tasks/:taskId/reopen')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reopen a completed task' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async reopenTask(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.tasksService.reopenTask(userId, taskId);
  }

  @Post('tasks/:taskId/subtasks')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create nested subtask under parent task' })
  @ApiParam({ name: 'taskId', description: 'Parent Task UUID' })
  async createSubtask(
    @CurrentUser('id') userId: string,
    @Param('taskId') parentTaskId: string,
    @Body() dto: CreateSubtaskDto,
  ) {
    return this.tasksService.createSubtask(userId, parentTaskId, dto);
  }

  @Post('tasks/:taskId/reparent')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reparent a subtask or promote to root' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async reparentTask(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: ReparentTaskDto,
  ) {
    return this.tasksService.reparentTask(userId, taskId, dto);
  }

  @Post('tasks/:taskId/assignees')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Assign one or more users to task' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async assignUsers(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: AssignTaskDto,
  ) {
    return this.tasksService.assignUsers(userId, taskId, dto);
  }

  @Delete('tasks/:taskId/assignees/:userId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove an assignee from task' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  @ApiParam({ name: 'userId', description: 'User UUID to remove' })
  async removeAssignee(
    @CurrentUser('id') currentUserId: string,
    @Param('taskId') taskId: string,
    @Param('userId') targetUserId: string,
  ) {
    return this.tasksService.removeAssignee(currentUserId, taskId, targetUserId);
  }

  @Post('tasks/:taskId/move')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Move task to another list / project' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async moveTask(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: MoveTaskDto,
  ) {
    return this.tasksService.moveTask(userId, taskId, dto);
  }

  @Post('tasks/:taskId/reorder')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reorder task via float indexing' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async reorderTask(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: ReorderTaskDto,
  ) {
    return this.tasksService.reorderTask(userId, taskId, dto);
  }

  @Post('tasks/:taskId/duplicate')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Duplicate task with checklists and assignees' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async duplicateTask(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: DuplicateTaskDto,
  ) {
    return this.tasksService.duplicateTask(userId, taskId, dto);
  }

  @Get('tasks/:taskId/recurrence')
  @ApiOperation({ summary: 'Get task recurrence rule configuration' })
  async getRecurrence(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.tasksService.getTaskRecurrence(userId, taskId);
  }

  @Patch('tasks/:taskId/recurrence')
  @ApiOperation({ summary: 'Create or update task recurrence rule configuration' })
  async updateRecurrence(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: UpsertTaskRecurrenceDto,
  ) {
    return this.tasksService.upsertTaskRecurrence(userId, taskId, dto);
  }

  @Put('tasks/:taskId/recurrence')
  @ApiOperation({ summary: 'Upsert task recurrence rule configuration' })
  async putRecurrence(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: UpsertTaskRecurrenceDto,
  ) {
    return this.tasksService.upsertTaskRecurrence(userId, taskId, dto);
  }

  @Get('tasks/:taskId/reminders')
  @ApiOperation({ summary: 'List scheduled reminders and delivery logs for a task' })
  async getTaskReminders(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    await this.tasksService.getTask(userId, taskId);
    if (!this.taskRemindersService) return { reminders: [], deliveryLogs: [] };
    return this.taskRemindersService.listRemindersWithLogsForTask(taskId);
  }

  @Put('tasks/:taskId/reminders')
  @ApiOperation({ summary: 'Replace or update reminders on an existing task' })
  async putTaskReminders(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() body: { reminders?: RequestedTaskReminderInput[]; remindersDisabled?: boolean },
  ) {
    return this.tasksService.updateTask(userId, taskId, {
      ...(body.reminders !== undefined ? { reminders: body.reminders as any } : {}),
      ...(body.remindersDisabled !== undefined ? { remindersDisabled: body.remindersDisabled } : {}),
    });
  }

  @Get('tasks/:taskId/reminders/logs')
  @ApiOperation({ summary: 'Get WhatsApp and In-App reminder delivery audit logs for a task' })
  async getTaskReminderLogs(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    await this.tasksService.getTask(userId, taskId);
    if (!this.taskRemindersService) return [];
    const { deliveryLogs } = await this.taskRemindersService.listRemindersWithLogsForTask(taskId);
    return deliveryLogs;
  }

  @Delete('tasks/:taskId/recurrence')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Disable / remove task recurrence rule cleanly preserving existing instances' })
  async deleteRecurrence(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.tasksService.deleteTaskRecurrence(userId, taskId);
  }

  @Post('tasks/:taskId/recurrence/next')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Generate next recurring task occurrence resetting checklist/approval states and computing reminders' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async generateNextOccurrence(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.tasksService.generateNextRecurrenceOccurrence(userId, taskId);
  }

  @Post('tasks/:taskId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive task' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async archiveTask(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.tasksService.archiveTask(userId, taskId);
  }

  @Post('tasks/:taskId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore archived task' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async restoreTask(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.tasksService.restoreTask(userId, taskId);
  }

  @Delete('tasks/:taskId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Move task to trash' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async moveToTrash(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.tasksService.moveToTrash(userId, taskId);
  }

  @Post('tasks/:taskId/trash/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore task from trash' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async restoreFromTrash(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.tasksService.restoreFromTrash(userId, taskId);
  }

  @Get('tasks/:taskId/activity')
  @ApiOperation({ summary: 'Get task mutation and activity timeline' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async getTaskActivity(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.tasksService.getTaskActivity(userId, taskId);
  }

  @Post('tasks/query')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Advanced task query engine with multi-factor filters and pagination' })
  async queryTasks(
    @CurrentUser('id') userId: string,
    @Body() dto: TaskQueryDto,
  ) {
    return this.tasksService.queryTasks(userId, dto);
  }

  @Post('tasks/bulk')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Perform bulk updates across multiple tasks' })
  async bulkOperations(
    @CurrentUser('id') userId: string,
    @Body() dto: BulkTaskOperationDto,
  ) {
    return this.tasksService.bulkOperations(userId, dto);
  }

  @Get('tasks/:taskId/comments')
  @ApiOperation({ summary: 'Get all comments for a task' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async getTaskComments(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.tasksService.getTaskComments(userId, taskId);
  }

  @Post('tasks/:taskId/comments')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a comment on a task; with voiceAttachmentId it is a voice comment, optionally transcribed',
  })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async createTaskComment(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: CreateTaskCommentDto,
  ) {
    if (dto.voiceAttachmentId && this.voiceComments) return this.voiceComments.create(userId, taskId, dto);
    if (dto.voiceAttachmentId) {
      throw new BadRequestException({ code: 'VOICE_COMMENTS_UNAVAILABLE', message: 'Voice comments are not available.' });
    }
    return this.tasksService.createTaskComment(userId, taskId, dto);
  }

  @Post('tasks/:taskId/comments/:commentId/transcript/retry')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Transcribe a voice comment again after a recoverable failure (author only; one run at a time)',
  })
  async retryVoiceTranscript(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Param('commentId') commentId: string,
  ) {
    if (!this.voiceComments)
      throw new BadRequestException({ code: 'VOICE_COMMENTS_UNAVAILABLE', message: 'Voice comments are not available.' });
    return this.voiceComments.retry(userId, taskId, commentId);
  }

  @Patch('tasks/:taskId/comments/:commentId/transcript')
  @ApiOperation({
    summary: 'Correct a voice comment transcript (author only; the machine transcript is kept)',
  })
  async editVoiceTranscript(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Param('commentId') commentId: string,
    @Body() dto: EditVoiceTranscriptDto,
  ) {
    if (!this.voiceComments)
      throw new BadRequestException({ code: 'VOICE_COMMENTS_UNAVAILABLE', message: 'Voice comments are not available.' });
    return this.voiceComments.editTranscript(userId, taskId, commentId, dto.transcript);
  }

  @Post('tasks/:taskId/comments/:commentId/reactions')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Toggle reaction on a task comment' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  @ApiParam({ name: 'commentId', description: 'Comment UUID' })
  async toggleCommentReaction(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Param('commentId') commentId: string,
    @Body() dto: ToggleCommentReactionDto,
  ) {
    return this.tasksService.toggleCommentReaction(userId, taskId, commentId, dto.emoji);
  }

  @Delete('comments/:commentId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a task comment' })
  @ApiParam({ name: 'commentId', description: 'Comment UUID' })
  async deleteTaskComment(
    @CurrentUser('id') userId: string,
    @Param('commentId') commentId: string,
  ) {
    return this.tasksService.deleteTaskComment(userId, commentId);
  }

  @Get('tasks/:taskId/attachments')
  @ApiOperation({ summary: 'Get all attachments for a task' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async getTaskAttachments(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.tasksService.getTaskAttachments(userId, taskId);
  }

  @Post('tasks/:taskId/attachments')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Attach a file (base64 or metadata) to a task' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async createTaskAttachment(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: CreateTaskAttachmentDto,
  ) {
    return this.tasksService.createTaskAttachment(userId, taskId, dto);
  }

  @Post('tasks/:taskId/attachments/upload')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Upload multipart binary attachment file (photo/video/audio/document) to a task' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async uploadTaskAttachmentFile(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @UploadedFile() file: any,
    @Body('visibility') visibility?: string,
  ) {
    if (!file) {
      throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach a file under form field "file".' });
    }
    return this.tasksService.uploadTaskAttachmentBinary(userId, taskId, file, { visibility });
  }

  @Get('attachments/:attachmentId/download')
  @ApiOperation({ summary: 'Authorized binary download or inline preview for a task attachment' })
  @ApiParam({ name: 'attachmentId', description: 'Attachment UUID' })
  async downloadTaskAttachment(
    @CurrentUser('id') userId: string,
    @Param('attachmentId') attachmentId: string,
    @Query('inline') inline: string | undefined,
    @Res() res: Response,
  ) {
    const { attachment, buffer } = await this.tasksService.getTaskAttachmentForDownload(userId, attachmentId);
    applySafeDownloadHeaders(res, {
      mimeType: attachment.mimeType,
      fileName: attachment.originalFileName,
      buffer,
      inlineRequested: inline === '1' || inline === 'true',
    });
    return res.send(buffer);
  }

  @Delete('attachments/:attachmentId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a task attachment' })
  @ApiParam({ name: 'attachmentId', description: 'Attachment UUID' })
  async deleteTaskAttachment(
    @CurrentUser('id') userId: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    return this.tasksService.deleteTaskAttachment(userId, attachmentId);
  }
}
