import {
  Controller,
  Get,
  Patch,
  Put,
  Post,
  Param,
  Body,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiParam } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { WorkloadService } from '../services/workload.service';
import {
  EvaluateAssignmentWorkloadDto,
  UpdateCapacityDto,
  WorkloadQueryDto,
} from '../dto/workload.dto';

@ApiTags('Workload & Capacity')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class WorkloadController {
  constructor(private readonly workloadService: WorkloadService) {}

  @Get('workspaces/:workspaceId/capacity')
  @ApiOperation({ summary: 'Get workspace default or user specific capacity configuration' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async getCapacity(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('userId') targetUserId?: string,
  ) {
    return this.workloadService.getCapacity(userId, workspaceId, targetUserId);
  }

  @Get('workspaces/:workspaceId/workload/capacity')
  @ApiOperation({ summary: 'Alias for getting workspace capacity configuration' })
  async getWorkloadCapacity(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('userId') targetUserId?: string,
  ) {
    return this.workloadService.getCapacity(userId, workspaceId, targetUserId);
  }

  @Patch('workspaces/:workspaceId/capacity')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update capacity configuration' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async updateCapacity(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateCapacityDto,
  ) {
    return this.workloadService.updateCapacity(userId, workspaceId, dto);
  }

  @Put('workspaces/:workspaceId/workload/capacity')
  @Patch('workspaces/:workspaceId/workload/capacity')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Alias for updating workspace capacity configuration' })
  async updateWorkloadCapacity(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateCapacityDto,
  ) {
    return this.workloadService.updateCapacity(userId, workspaceId, dto);
  }

  @Get('workspaces/:workspaceId/workload')
  @ApiOperation({ summary: 'Get configurable workload matrix and allocation analysis across team members' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async getWorkspaceWorkload(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: WorkloadQueryDto,
  ) {
    return this.workloadService.getWorkspaceWorkload(userId, workspaceId, query);
  }

  @Post('workspaces/:workspaceId/workload/evaluate-assignment')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Evaluate assignment overload risk and retrieve balanced assignee recommendations' })
  async evaluateAssignmentWorkload(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: EvaluateAssignmentWorkloadDto,
  ) {
    return this.workloadService.evaluateAssignmentWorkload(userId, workspaceId, dto);
  }
}
