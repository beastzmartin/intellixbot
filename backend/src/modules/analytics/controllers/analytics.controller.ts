import {
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiParam } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { AnalyticsService } from '../services/analytics.service';
import { AnalyticsQueryDto } from '../dto/analytics.dto';

@ApiTags('Analytics & Insights')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('me/analytics')
  @ApiOperation({ summary: 'Get personal productivity analytics for current user' })
  async getPersonalAnalytics(
    @CurrentUser('id') userId: string,
    @Query() query: AnalyticsQueryDto,
  ) {
    return this.analyticsService.getPersonalAnalytics(userId, query);
  }

  @Get('projects/:projectId/analytics')
  @ApiOperation({ summary: 'Get project progress and performance metrics' })
  @ApiParam({ name: 'projectId', description: 'Project UUID' })
  async getProjectAnalytics(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.analyticsService.getProjectAnalytics(userId, projectId);
  }

  @Get('departments/:departmentId/analytics')
  @ApiOperation({ summary: 'Get department work velocity, cycle time, and workload breakdown' })
  @ApiParam({ name: 'departmentId', description: 'Department UUID' })
  async getDepartmentAnalytics(
    @CurrentUser('id') userId: string,
    @Param('departmentId') departmentId: string,
  ) {
    return this.analyticsService.getDepartmentAnalytics(userId, departmentId);
  }

  @Get('organizations/:organizationId/analytics')
  @ApiOperation({ summary: 'Get organization-level executive operational summary' })
  @ApiParam({ name: 'organizationId', description: 'Organization UUID' })
  async getOrganizationOverview(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
  ) {
    return this.analyticsService.getOrganizationOverview(userId, organizationId);
  }

  @Get('workspaces/:workspaceId/analytics/insights')
  @ApiOperation({ summary: 'Get rule-based operational insights and bottleneck warnings' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async getOperationalInsights(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.analyticsService.getOperationalInsights(userId, workspaceId);
  }
}
