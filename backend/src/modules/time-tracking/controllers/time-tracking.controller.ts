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
import { TimeTrackingService } from '../services/time-tracking.service';
import {
  StartTimerDto,
  StopTimerDto,
  CreateManualTimeEntryDto,
  UpdateTimeEntryDto,
  DecideTimeEntryApprovalDto,
} from '../dto/time-tracking.dto';

@ApiTags('Time Tracking')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class TimeTrackingController {
  constructor(private readonly timeTrackingService: TimeTrackingService) {}

  @Post('time-tracking/start')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Start live timer (respecting workspace simultaneous timer & auto-pause policies)' })
  @ApiResponse({ status: 201, description: 'Timer started successfully.' })
  async startTimer(
    @CurrentUser('id') userId: string,
    @Body() dto: StartTimerDto,
  ) {
    return this.timeTrackingService.startTimer(userId, dto);
  }

  @Post('time-tracking/stop')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Stop active timer with server-calculated duration and estimate threshold checks' })
  async stopTimer(
    @CurrentUser('id') userId: string,
    @Body() dto?: StopTimerDto,
  ) {
    return this.timeTrackingService.stopTimer(userId, dto);
  }

  @Get('time-tracking/active')
  @ApiOperation({ summary: 'Get current user primary active running timer' })
  async getActiveTimer(@CurrentUser('id') userId: string) {
    return this.timeTrackingService.getActiveTimer(userId);
  }

  @Get('time-tracking/active/all')
  @ApiOperation({ summary: 'Get all active running timers for current user (when simultaneous tracking is enabled)' })
  async getAllActiveTimers(@CurrentUser('id') userId: string) {
    return this.timeTrackingService.getAllActiveTimers(userId);
  }

  @Get('workspaces/:workspaceId/time-entries')
  @ApiOperation({ summary: 'List task time logs across workspace (separate from HR attendance logs)' })
  @ApiQuery({ name: 'approvalStatus', required: false })
  @ApiQuery({ name: 'userId', required: false })
  @ApiQuery({ name: 'entryType', required: false })
  async listWorkspaceTimeEntries(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('approvalStatus') approvalStatus?: string,
    @Query('userId') targetUserId?: string,
    @Query('entryType') entryType?: string,
  ) {
    return this.timeTrackingService.listWorkspaceTimeEntries(userId, workspaceId, {
      approvalStatus,
      userId: targetUserId,
      entryType,
    });
  }

  @Post('tasks/:taskId/time-entries')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create manual time entry on a task' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async createManualEntry(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: CreateManualTimeEntryDto,
  ) {
    return this.timeTrackingService.createManualEntry(userId, taskId, dto);
  }

  @Get('tasks/:taskId/time-entries')
  @ApiOperation({ summary: 'List all time entries recorded on a task' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async listTaskTimeEntries(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.timeTrackingService.listTaskTimeEntries(userId, taskId);
  }

  @Get('time-entries/:entryId')
  @ApiOperation({ summary: 'Get a single time entry within task and time-tracking scope' })
  @ApiParam({ name: 'entryId', description: 'Time Entry UUID' })
  async getTimeEntry(
    @CurrentUser('id') userId: string,
    @Param('entryId') entryId: string,
  ) {
    return this.timeTrackingService.getTimeEntry(userId, entryId);
  }

  @Patch('time-entries/:entryId')
  @ApiOperation({ summary: 'Update a time entry with revision history and optional approval submission' })
  @ApiParam({ name: 'entryId', description: 'Time Entry UUID' })
  async updateTimeEntry(
    @CurrentUser('id') userId: string,
    @Param('entryId') entryId: string,
    @Body() dto: UpdateTimeEntryDto,
  ) {
    return this.timeTrackingService.updateTimeEntry(userId, entryId, dto);
  }

  @Post('time-entries/:entryId/decision')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve or reject a pending manual time entry' })
  @ApiParam({ name: 'entryId', description: 'Time Entry UUID' })
  async decideTimeEntryApproval(
    @CurrentUser('id') userId: string,
    @Param('entryId') entryId: string,
    @Body() dto: DecideTimeEntryApprovalDto,
  ) {
    return this.timeTrackingService.decideTimeEntryApproval(userId, entryId, dto);
  }

  @Delete('time-entries/:entryId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a time entry' })
  @ApiParam({ name: 'entryId', description: 'Time Entry UUID' })
  async deleteTimeEntry(
    @CurrentUser('id') userId: string,
    @Param('entryId') entryId: string,
  ) {
    return this.timeTrackingService.deleteTimeEntry(userId, entryId);
  }
}
