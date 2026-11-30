import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiParam, ApiQuery } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { ChecklistsService } from '../services/checklists.service';
import {
  CreateChecklistDto,
  UpdateChecklistDto,
  CreateChecklistItemDto,
  UpdateChecklistItemDto,
  SubmitChecklistProofDto,
  ReviewChecklistItemDto,
  ReorderChecklistsDto,
  ReorderChecklistItemsDto,
} from '../dto/checklist.dto';

@ApiTags('Checklists')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class ChecklistsController {
  constructor(private readonly checklistsService: ChecklistsService) {}

  @Get('workspaces/:workspaceId/checklists/review-queue')
  @ApiOperation({ summary: 'Centralized Checklists page queue with proof & review filters' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'projectId', required: false })
  @ApiQuery({ name: 'departmentId', required: false })
  @ApiQuery({ name: 'assigneeId', required: false })
  @ApiQuery({ name: 'search', required: false })
  async listReviewQueue(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('status') status?: string,
    @Query('projectId') projectId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('assigneeId') assigneeId?: string,
    @Query('search') search?: string,
  ) {
    return this.checklistsService.listReviewQueue(userId, workspaceId, {
      status,
      projectId,
      departmentId,
      assigneeId,
      search,
    });
  }

  @Get('tasks/:taskId/checklists')
  @ApiOperation({ summary: 'List all checklists and items for a task' })
  @ApiParam({ name: 'taskId', description: 'Task ID' })
  @ApiQuery({ name: 'includeArchived', required: false })
  async getTaskChecklists(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.checklistsService.getTaskChecklists(
      userId,
      taskId,
      includeArchived === 'true' || includeArchived === '1',
    );
  }

  @Post('tasks/:taskId/checklists')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a checklist (optionally with initial items) for a task' })
  @ApiParam({ name: 'taskId', description: 'Task ID' })
  @ApiResponse({ status: 201, description: 'Checklist created successfully.' })
  async createChecklist(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: CreateChecklistDto,
  ) {
    return this.checklistsService.createChecklist(userId, taskId, dto);
  }

  @Patch('tasks/:taskId/checklists/reorder')
  @ApiOperation({ summary: 'Reorder checklists within a task' })
  @ApiParam({ name: 'taskId', description: 'Task ID' })
  async reorderChecklists(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: ReorderChecklistsDto,
  ) {
    return this.checklistsService.reorderChecklists(userId, taskId, dto.orderedChecklistIds);
  }

  @Patch('checklists/:checklistId')
  @ApiOperation({ summary: 'Update checklist title, sort order, or sync items' })
  @ApiParam({ name: 'checklistId', description: 'Checklist ID' })
  async updateChecklist(
    @CurrentUser('id') userId: string,
    @Param('checklistId') checklistId: string,
    @Body() dto: UpdateChecklistDto,
  ) {
    return this.checklistsService.updateChecklist(userId, checklistId, dto);
  }

  @Post('checklists/:checklistId/duplicate')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Duplicate a checklist group preserving item rules cleanly' })
  async duplicateChecklist(
    @CurrentUser('id') userId: string,
    @Param('checklistId') checklistId: string,
  ) {
    return this.checklistsService.duplicateChecklist(userId, checklistId);
  }

  @Delete('checklists/:checklistId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a checklist and its items' })
  @ApiParam({ name: 'checklistId', description: 'Checklist ID' })
  async deleteChecklist(
    @CurrentUser('id') userId: string,
    @Param('checklistId') checklistId: string,
  ) {
    return this.checklistsService.deleteChecklist(userId, checklistId);
  }

  @Post('checklists/:checklistId/items')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add an item to a checklist' })
  @ApiParam({ name: 'checklistId', description: 'Checklist ID' })
  async addItem(
    @CurrentUser('id') userId: string,
    @Param('checklistId') checklistId: string,
    @Body() dto: CreateChecklistItemDto,
  ) {
    return this.checklistsService.addItem(userId, checklistId, dto);
  }

  @Patch('checklists/:checklistId/items/reorder')
  @ApiOperation({ summary: 'Reorder checklist items cleanly (drag-and-drop safe)' })
  @ApiParam({ name: 'checklistId', description: 'Checklist ID' })
  async reorderItems(
    @CurrentUser('id') userId: string,
    @Param('checklistId') checklistId: string,
    @Body() dto: ReorderChecklistItemsDto,
  ) {
    return this.checklistsService.reorderItems(userId, checklistId, dto.orderedItemIds);
  }

  @Patch('checklist-items/:itemId')
  @ApiOperation({ summary: 'Update checklist item completion, instructions, rules, assignee, or proof config' })
  @ApiParam({ name: 'itemId', description: 'Checklist Item ID' })
  async updateItem(
    @CurrentUser('id') userId: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateChecklistItemDto,
  ) {
    return this.checklistsService.updateItem(userId, itemId, dto);
  }

  @Post('checklist-items/:itemId/duplicate')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Duplicate an individual checklist item resetting completion state' })
  async duplicateItem(
    @CurrentUser('id') userId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.checklistsService.duplicateItem(userId, itemId);
  }

  @Post('checklist-items/:itemId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive a checklist item while preserving proof & review history' })
  async archiveItem(
    @CurrentUser('id') userId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.checklistsService.archiveOrRestoreItem(userId, itemId, true);
  }

  @Post('checklist-items/:itemId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore an archived checklist item' })
  async restoreItem(
    @CurrentUser('id') userId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.checklistsService.archiveOrRestoreItem(userId, itemId, false);
  }

  @Post('checklist-items/:itemId/submit-proof')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Submit required proof evidence and trigger checklist item review' })
  async submitItemProof(
    @CurrentUser('id') userId: string,
    @Param('itemId') itemId: string,
    @Body() dto: SubmitChecklistProofDto,
  ) {
    return this.checklistsService.submitItemProof(userId, itemId, dto);
  }

  @Post('checklist-items/:itemId/review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve or request changes on a checklist item submission' })
  async reviewChecklistItem(
    @CurrentUser('id') userId: string,
    @Param('itemId') itemId: string,
    @Body() dto: ReviewChecklistItemDto,
  ) {
    return this.checklistsService.reviewChecklistItem(userId, itemId, dto);
  }

  @Get('checklist-items/:itemId/submissions')
  @ApiOperation({ summary: 'List revision history of proof submissions for a checklist item' })
  async getItemSubmissions(
    @CurrentUser('id') userId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.checklistsService.getItemSubmissions(userId, itemId);
  }

  @Delete('checklist-items/:itemId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a checklist item permanently' })
  @ApiParam({ name: 'itemId', description: 'Checklist Item ID' })
  async deleteItem(
    @CurrentUser('id') userId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.checklistsService.deleteItem(userId, itemId);
  }
}
