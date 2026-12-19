import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RequireModule } from '../../rbac/decorators/require-module.decorator';
import { ModuleGuard } from '../../rbac/guards/module.guard';
import { PermissionGuard } from '../../rbac/guards/permission.guard';
import { LinkTaskRecordDto } from '../dto/task-record-links.dto';
import { TaskRecordLinksService } from '../task-links/task-record-links.service';

/**
 * Records on tasks (Master Prompt 03, section 7). Permission, task and record access are enforced in
 * the service because each call needs task access and record access together.
 */
@ApiTags('Task Record Links')
@Controller('workspaces/:workspaceId')
@UseGuards(JwtAuthGuard, PermissionGuard, ModuleGuard)
@RequireModule('records')
@ApiBearerAuth('JWT-Auth')
export class TaskRecordLinksController {
  constructor(private readonly links: TaskRecordLinksService) {}

  @Get('tasks/:taskId/records')
  @ApiOperation({ summary: 'Records linked to a task (snapshot + live data where the reader may open the record)' })
  list(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('taskId', ParseUUIDPipe) taskId: string, @Query('includeRemoved') includeRemoved?: string) {
    return this.links.listForTask(u, ws, taskId, includeRemoved === 'true');
  }

  @Post('tasks/:taskId/records')
  link(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('taskId', ParseUUIDPipe) taskId: string, @Body() dto: LinkTaskRecordDto) {
    return this.links.link(u, ws, taskId, dto);
  }

  @Delete('tasks/:taskId/records/:linkId')
  unlink(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('taskId', ParseUUIDPipe) taskId: string, @Param('linkId', ParseUUIDPipe) linkId: string) {
    return this.links.unlink(u, ws, taskId, linkId);
  }

  @Get('records/:recordId/tasks')
  @ApiOperation({ summary: 'Record activity: linked tasks the reader may also open' })
  recordTasks(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('recordId', ParseUUIDPipe) recordId: string, @Query('limit') limit?: string) {
    return this.links.recordTasks(u, ws, recordId, { limit: Number(limit) || undefined });
  }
}
