import {
  Controller,
  Get,
  Param,
  Query,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { Response } from 'express';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiParam } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { ActivityFeedService } from '../services/activity-feed.service';
import { ActivityQueryDto, ExportActivityDto } from '../dto/activity-query.dto';

@ApiTags('Activity Feed')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/activity')
export class ActivityController {
  constructor(private readonly activityFeedService: ActivityFeedService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get Workspace Activity Feed',
    description: 'Retrieves chronological activity timeline with advanced multi-category filters, search, and dynamic counts.',
  })
  @ApiParam({ name: 'workspaceId', description: 'ID of the workspace' })
  @ApiResponse({ status: 200, description: 'Filtered workspace activities and counts.' })
  async getWorkspaceActivity(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: ActivityQueryDto,
  ) {
    return this.activityFeedService.getWorkspaceActivity(userId, workspaceId, query);
  }

  @Get('counts')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get Activity Category Counts',
    description: 'Computes dynamic matching counts across all activity categories for active workspace filters.',
  })
  @ApiParam({ name: 'workspaceId', description: 'ID of the workspace' })
  @ApiResponse({ status: 200, description: 'Category count map.' })
  async getCategoryCounts(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: ActivityQueryDto,
  ) {
    return this.activityFeedService.getCategoryCounts(userId, workspaceId, query);
  }

  @Get('export')
  @ApiOperation({
    summary: 'Export Activity History',
    description: 'Exports filtered workspace activity records in CSV or JSON format.',
  })
  @ApiParam({ name: 'workspaceId', description: 'ID of the workspace' })
  async exportActivity(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: ExportActivityDto,
    @Res() res: Response,
  ) {
    const result = await this.activityFeedService.exportActivity(userId, workspaceId, query);
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    return res.send(result.data);
  }

  @Get(':activityId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get Activity Details',
    description: 'Retrieves comprehensive activity context, diffs, related records, and automation details.',
  })
  @ApiParam({ name: 'workspaceId', description: 'ID of the workspace' })
  @ApiParam({ name: 'activityId', description: 'ID of the activity item' })
  @ApiResponse({ status: 200, description: 'Detailed activity item and related events.' })
  async getActivityDetails(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('activityId') activityId: string,
  ) {
    return this.activityFeedService.getActivityDetails(userId, workspaceId, activityId);
  }
}
