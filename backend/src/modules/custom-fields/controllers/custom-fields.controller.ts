import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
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
import { CustomFieldsService } from '../services/custom-fields.service';
import {
  CreateCustomFieldDto,
  UpdateCustomFieldDto,
  ReorderCustomFieldsDto,
  SetCustomFieldValueDto,
  SetTaskFieldValuesDto,
} from '../dto/custom-field.dto';

@ApiTags('Custom Fields')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class CustomFieldsController {
  constructor(private readonly customFieldsService: CustomFieldsService) {}

  @Post('workspaces/:workspaceId/custom-fields')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create custom field definition (Text, Number, Currency, Date, Select, User, Client, Formula, etc.)' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  @ApiResponse({ status: 201, description: 'Custom field created successfully.' })
  async createCustomField(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateCustomFieldDto,
  ) {
    return this.customFieldsService.createCustomField(userId, workspaceId, dto);
  }

  @Get('workspaces/:workspaceId/custom-fields')
  @ApiOperation({ summary: 'List custom fields available in workspace with scope and archive filters' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  @ApiQuery({ name: 'projectId', required: false, description: 'Optional Project UUID filter' })
  @ApiQuery({ name: 'departmentId', required: false, description: 'Optional Department UUID filter' })
  @ApiQuery({ name: 'taskType', required: false, description: 'Optional Task type filter' })
  @ApiQuery({ name: 'includeArchived', required: false, description: 'Include archived fields' })
  async listCustomFields(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('projectId') projectId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('taskType') taskType?: string,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.customFieldsService.listCustomFields(userId, workspaceId, {
      projectId,
      departmentId,
      taskType,
      includeArchived: includeArchived === 'true',
    });
  }

  @Get('workspaces/:workspaceId/custom-fields/context')
  @ApiOperation({ summary: 'What this person may do with custom fields, and how many tasks answer each field' })
  async managementContext(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.customFieldsService.managementContext(userId, workspaceId);
  }

  @Get('workspaces/:workspaceId/custom-fields/applicable')
  @ApiOperation({ summary: 'Fields of the task form for a project, departments and task type, with their starting values' })
  @ApiQuery({ name: 'projectId', required: false })
  @ApiQuery({ name: 'departmentIds', required: false, description: 'Comma-separated department IDs' })
  @ApiQuery({ name: 'taskType', required: false })
  async applicableFields(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('projectId') projectId?: string,
    @Query('departmentIds') departmentIds?: string,
    @Query('taskType') taskType?: string,
  ) {
    return this.customFieldsService.applicable(userId, workspaceId, {
      projectId: projectId || null,
      departmentIds: (departmentIds || '').split(',').filter(Boolean).slice(0, 100),
      taskType: taskType || 'TASK',
    });
  }

  @Put('workspaces/:workspaceId/custom-fields/order')
  @ApiOperation({ summary: 'Reorder custom fields' })
  async reorderCustomFields(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: ReorderCustomFieldsDto,
  ) {
    return this.customFieldsService.reorderCustomFields(userId, workspaceId, dto.fieldIds);
  }

  @Post('custom-fields/:fieldId/duplicate')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Duplicate a custom field without its answers' })
  async duplicateCustomField(@CurrentUser('id') userId: string, @Param('fieldId') fieldId: string) {
    return this.customFieldsService.duplicateCustomField(userId, fieldId);
  }

  @Get('tasks/:taskId/custom-field-form')
  @ApiOperation({ summary: 'Custom fields that apply to a task with answers, and earlier answers of fields that no longer apply' })
  async getTaskFieldForm(@CurrentUser('id') userId: string, @Param('taskId') taskId: string) {
    return this.customFieldsService.getTaskFieldForm(userId, taskId);
  }

  @Put('tasks/:taskId/custom-fields')
  @ApiOperation({ summary: 'Save several custom field answers of a task together' })
  async setTaskFieldValues(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: SetTaskFieldValuesDto,
  ) {
    return this.customFieldsService.setTaskFieldValues(userId, taskId, dto.values);
  }

  @Patch('custom-fields/:fieldId')
  @ApiOperation({ summary: 'Update custom field definition' })
  @ApiParam({ name: 'fieldId', description: 'Custom Field UUID' })
  async updateCustomField(
    @CurrentUser('id') userId: string,
    @Param('fieldId') fieldId: string,
    @Body() dto: UpdateCustomFieldDto,
  ) {
    return this.customFieldsService.updateCustomField(userId, fieldId, dto);
  }

  @Post('custom-fields/:fieldId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive custom field safely preserving historical task values' })
  async archiveCustomField(
    @CurrentUser('id') userId: string,
    @Param('fieldId') fieldId: string,
  ) {
    return this.customFieldsService.archiveCustomField(userId, fieldId);
  }

  @Post('custom-fields/:fieldId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore archived custom field along with all historical values' })
  async restoreCustomField(
    @CurrentUser('id') userId: string,
    @Param('fieldId') fieldId: string,
  ) {
    return this.customFieldsService.restoreCustomField(userId, fieldId);
  }

  @Delete('custom-fields/:fieldId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a custom field that no task has answered' })
  @ApiParam({ name: 'fieldId', description: 'Custom Field UUID' })
  async deleteCustomField(
    @CurrentUser('id') userId: string,
    @Param('fieldId') fieldId: string,
  ) {
    return this.customFieldsService.deleteCustomField(userId, fieldId);
  }

  @Get('tasks/:taskId/custom-fields')
  @ApiOperation({ summary: 'List custom field definitions and values for a task' })
  @ApiParam({ name: 'taskId', description: 'Task ID' })
  async getTaskFieldValues(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.customFieldsService.getTaskFieldValues(userId, taskId);
  }

  @Post('tasks/:taskId/custom-fields/:fieldId/value')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Set or update custom field value on a task' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  @ApiParam({ name: 'fieldId', description: 'Custom Field UUID' })
  async setTaskFieldValue(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Param('fieldId') fieldId: string,
    @Body() dto: SetCustomFieldValueDto,
  ) {
    return this.customFieldsService.setTaskFieldValue(userId, taskId, fieldId, dto);
  }

  @Delete('tasks/:taskId/custom-fields/:fieldId/value')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove custom field value from a task' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  @ApiParam({ name: 'fieldId', description: 'Custom Field UUID' })
  async deleteTaskFieldValue(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Param('fieldId') fieldId: string,
  ) {
    return this.customFieldsService.deleteTaskFieldValue(userId, taskId, fieldId);
  }
}
