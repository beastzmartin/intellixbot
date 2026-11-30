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
import { LabelsService } from '../services/labels.service';
import { CreateLabelDto, UpdateLabelDto, AttachLabelsDto } from '../dto/label.dto';

@ApiTags('Labels')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class LabelsController {
  constructor(private readonly labelsService: LabelsService) {}

  @Post('workspaces/:workspaceId/labels')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a reusable label in a workspace' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  @ApiResponse({ status: 201, description: 'Label created successfully.' })
  async createLabel(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateLabelDto,
  ) {
    return this.labelsService.createLabel(userId, workspaceId, dto);
  }

  @Get('workspaces/:workspaceId/labels')
  @ApiOperation({ summary: 'List all labels in a workspace' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async listLabels(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.labelsService.listLabels(userId, workspaceId);
  }

  @Patch('labels/:labelId')
  @ApiOperation({ summary: 'Update label name, color or description' })
  @ApiParam({ name: 'labelId', description: 'Label UUID' })
  async updateLabel(
    @CurrentUser('id') userId: string,
    @Param('labelId') labelId: string,
    @Body() dto: UpdateLabelDto,
  ) {
    return this.labelsService.updateLabel(userId, labelId, dto);
  }

  @Delete('labels/:labelId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete label from workspace' })
  @ApiParam({ name: 'labelId', description: 'Label UUID' })
  async deleteLabel(
    @CurrentUser('id') userId: string,
    @Param('labelId') labelId: string,
  ) {
    return this.labelsService.deleteLabel(userId, labelId);
  }

  @Post('tasks/:taskId/labels')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Attach one or more labels to a task' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async attachLabels(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: AttachLabelsDto,
  ) {
    return this.labelsService.attachLabels(userId, taskId, dto);
  }

  @Put('tasks/:taskId/labels')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Replace all labels on a task' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async replaceTaskLabels(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: AttachLabelsDto,
  ) {
    return this.labelsService.setTaskLabels(userId, taskId, dto.labelIds);
  }

  @Delete('tasks/:taskId/labels/:labelId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Detach a label from a task' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  @ApiParam({ name: 'labelId', description: 'Label UUID' })
  async detachLabel(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Param('labelId') labelId: string,
  ) {
    return this.labelsService.detachLabel(userId, taskId, labelId);
  }
}
