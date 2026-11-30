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
import { CustomFieldsService } from '../services/custom-fields.service';
import {
  CreateCustomFieldDto,
  UpdateCustomFieldDto,
  SetCustomFieldValueDto,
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
  @ApiOperation({ summary: 'Delete custom field and associated task values permanently' })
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
