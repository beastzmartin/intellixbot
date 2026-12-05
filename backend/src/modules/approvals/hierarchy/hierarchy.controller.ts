import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsArray, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { HierarchyService } from './hierarchy.service';

export class DepartmentStructureDto {
  @ApiPropertyOptional({ description: 'User IDs per position' }) @IsOptional() @IsObject()
  roles?: Record<string, string[]>;

  @ApiPropertyOptional() @IsOptional() @IsString()
  defaultApprovalWorkflowId?: string | null;

  @ApiPropertyOptional() @IsOptional() @IsObject()
  rolePermissions?: Record<string, string[]>;
}
export class MemberReportingDto {
  @ApiPropertyOptional() @IsOptional() @IsString()
  reportingManagerId?: string | null;

  @ApiPropertyOptional() @IsOptional() @IsString()
  secondaryManagerId?: string | null;

  @ApiPropertyOptional() @IsOptional() @IsString()
  teamLeadId?: string | null;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120)
  designation?: string | null;

  @ApiPropertyOptional() @IsOptional() @IsString()
  primaryDepartmentId?: string | null;

  @ApiPropertyOptional() @IsOptional() @IsArray() @IsString({ each: true })
  additionalDepartmentIds?: string[];
}
export class ProjectApprovalStructureDto {
  @ApiPropertyOptional() @IsOptional() @IsObject()
  roles?: Record<string, string[]>;

  @ApiPropertyOptional() @IsOptional() @IsString()
  approvalWorkflowId?: string | null;

  @ApiPropertyOptional() @IsOptional() @IsArray()
  milestones?: Array<{ id: string; requiresApproval?: boolean; approvalWorkflowId?: string | null }>;

  @ApiPropertyOptional() @IsOptional() @IsArray() @IsString({ each: true })
  clientApproverIds?: string[];
}

@ApiTags('Organizational hierarchy')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class HierarchyController {
  constructor(private readonly hierarchy: HierarchyService) {}

  @Get('workspaces/:workspaceId/org-chart')
  @ApiOperation({ summary: 'Departments with their positions, and who reports to whom' })
  chart(@CurrentUser('id') u: string, @Param('workspaceId') ws: string) {
    return this.hierarchy.chart(u, ws);
  }
  @Get('workspaces/:workspaceId/hierarchy/consistency-report')
  @ApiOperation({ summary: 'Read-only consistency audit of workspace reporting and department links' })
  consistencyReport(@CurrentUser('id') u: string, @Param('workspaceId') ws: string) {
    return this.hierarchy.getConsistencyReport(u, ws);
  }
  @Get('departments/:departmentId/structure')
  department(@CurrentUser('id') u: string, @Param('departmentId') id: string) {
    return this.hierarchy.getDepartment(u, id);
  }
  @Put('departments/:departmentId/structure')
  saveDepartment(@CurrentUser('id') u: string, @Param('departmentId') id: string, @Body() dto: DepartmentStructureDto) {
    return this.hierarchy.saveDepartment(u, id, dto);
  }
  @Get('workspaces/:workspaceId/members/:userId/reporting')
  person(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('userId') id: string) {
    return this.hierarchy.getPerson(u, ws, id);
  }
  @Put('workspaces/:workspaceId/members/:userId/reporting')
  savePerson(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('userId') id: string, @Body() dto: MemberReportingDto) {
    return this.hierarchy.savePerson(u, ws, id, dto);
  }
  @Get('projects/:projectId/approval-structure')
  project(@CurrentUser('id') u: string, @Param('projectId') id: string) {
    return this.hierarchy.getProject(u, id);
  }
  @Put('projects/:projectId/approval-structure')
  saveProject(@CurrentUser('id') u: string, @Param('projectId') id: string, @Body() dto: ProjectApprovalStructureDto) {
    return this.hierarchy.saveProject(u, id, dto);
  }
}
