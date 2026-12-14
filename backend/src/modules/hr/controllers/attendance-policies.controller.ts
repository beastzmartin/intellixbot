import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { DecimalNumberInterceptor } from '../../../common/interceptors/decimal-number.interceptor';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import {
  ActivateAttendancePolicyVersionDto,
  CreateAttendancePolicyDto,
  CreateAttendancePolicyVersionDto,
  CreateAttendancePolicyWaiverDto,
  CreatePolicyFromTemplateDto,
  DuplicateAttendancePolicyDto,
  RecalculateUnlockedRangeDto,
  SimulateAttendancePolicyDto,
  UpdateAttendancePolicyMetaDto,
  UpdateScopePriorityOrderDto,
  UpsertPolicyAssignmentDto,
} from '../dto/attendance-policy.dto';
import { AttendancePoliciesService } from '../services/attendance-policies.service';

@ApiTags('Attendance Policies')
@Controller('workspaces/:workspaceId/attendance/policies')
@UseGuards(JwtAuthGuard)
@UseInterceptors(DecimalNumberInterceptor)
@ApiBearerAuth('JWT-Auth')
export class AttendancePoliciesController {
  constructor(
    private readonly policiesService: AttendancePoliciesService,
    private readonly authz: AuthorizationService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List Workspace Attendance Policy Profiles & Assignment Conflicts' })
  async listPolicies(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('scopeType') scopeType?: string,
  ) {
    return this.policiesService.listPolicies(userId, workspaceId, { status, search, scopeType });
  }

  @Get('templates')
  @ApiOperation({ summary: 'List Built-in Reusable Attendance Policy Templates' })
  async listTemplates(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.policiesService.listTemplates(userId, workspaceId);
  }

  @Get('metadata')
  @ApiOperation({ summary: 'Get Organizational Scopes, Priority Order & Policy Options' })
  async getMetadataOptions(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.policiesService.getMetadataOptions(userId, workspaceId);
  }

  @Get('my-allowances')
  @ApiOperation({ summary: 'Get Current Employee Effective Policy, Quotas & Monthly Allowances' })
  async getMyAllowances(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.policiesService.getMyPolicyAndAllowances(userId, workspaceId);
  }

  @Get('team-overview')
  @ApiOperation({ summary: 'Get Manager Team Policy Assignments, Waivers & Exception Overview' })
  async getTeamPolicyOverview(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.policiesService.getTeamPolicyOverview(userId, workspaceId);
  }

  @Get('assignments')
  @ApiOperation({ summary: 'List Workspace Attendance Policy Scope Assignments' })
  async listAssignments(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('policyId') policyId?: string,
  ) {
    return this.policiesService.listAssignments(userId, workspaceId, policyId);
  }

  @Put('priority-order')
  @ApiOperation({ summary: 'Update Workspace Policy Scope Priority Precedence' })
  async updateScopePriorityOrder(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateScopePriorityOrderDto,
  ) {
    return this.policiesService.updateScopePriorityOrder(userId, workspaceId, dto.scopePriorityOrder);
  }

  @Get('waivers')
  @ApiOperation({ summary: 'List Time-Bounded Employee Attendance Policy Waivers' })
  async listWaivers(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.policiesService.listWaivers(userId, workspaceId, employeeId);
  }

  @Post('waivers')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Time-Bounded Employee Attendance Policy Waiver' })
  async createWaiver(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateAttendancePolicyWaiverDto,
  ) {
    return this.policiesService.createWaiver(userId, workspaceId, dto);
  }

  @Post('waivers/:waiverId/revoke')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke Employee Attendance Policy Waiver' })
  async revokeWaiver(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('waiverId') waiverId: string,
  ) {
    return this.policiesService.revokeWaiver(userId, workspaceId, waiverId);
  }

  @Get('effective/:employeeId')
  @ApiOperation({ summary: 'Inspect Resolved Effective Attendance Policy & Rule Precedence for Employee' })
  async inspectEffectivePolicy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
    @Query('date') dateKey?: string,
  ) {
    return this.policiesService.inspectEffectivePolicy(userId, workspaceId, employeeId, dateKey);
  }

  @Post('simulate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Run Side-Effect-Free What-If Attendance Policy Simulation' })
  async simulatePolicy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: SimulateAttendancePolicyDto,
  ) {
    return this.policiesService.simulatePolicy(userId, workspaceId, dto);
  }

  @Post('recalculate-unlocked')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Preview or Re-Evaluate Unlocked Attendance Days Under Policy Rules' })
  async recalculateUnlocked(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: RecalculateUnlockedRangeDto,
  ) {
    return this.policiesService.previewOrRecalculateUnlockedRange(userId, workspaceId, dto);
  }

  @Post('from-template')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Attendance Policy from Built-In Template' })
  async createFromTemplate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreatePolicyFromTemplateDto,
  ) {
    return this.policiesService.createFromTemplate(userId, workspaceId, dto);
  }

  @Post('process-scheduled')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Process Due Scheduled Attendance Policy Activations' })
  async processScheduled(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId });
    return this.policiesService.processScheduledActivations(workspaceId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create New Attendance Policy Profile' })
  async createPolicy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateAttendancePolicyDto,
  ) {
    return this.policiesService.createPolicy(userId, workspaceId, dto);
  }

  @Delete('assignments/:assignmentId')
  @ApiOperation({ summary: 'Remove Attendance Policy Scope Assignment' })
  async deleteAssignment(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('assignmentId') assignmentId: string,
  ) {
    return this.policiesService.deleteAssignment(userId, workspaceId, assignmentId);
  }

  @Get(':policyId')
  @ApiOperation({ summary: 'Get Attendance Policy Profile, Versions & Assignments' })
  async getPolicyDetail(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('policyId') policyId: string,
  ) {
    return this.policiesService.getPolicyDetail(userId, workspaceId, policyId);
  }

  @Patch(':policyId')
  @ApiOperation({ summary: 'Update Attendance Policy Profile Metadata & Default Designation' })
  async updatePolicyMeta(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('policyId') policyId: string,
    @Body() dto: UpdateAttendancePolicyMetaDto,
  ) {
    return this.policiesService.updatePolicyMeta(userId, workspaceId, policyId, dto);
  }

  @Post(':policyId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive Attendance Policy Profile' })
  async archivePolicy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('policyId') policyId: string,
  ) {
    return this.policiesService.archivePolicy(userId, workspaceId, policyId);
  }

  @Post(':policyId/duplicate')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Duplicate Attendance Policy Profile into New Draft' })
  async duplicatePolicy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('policyId') policyId: string,
    @Body() dto: DuplicateAttendancePolicyDto,
  ) {
    return this.policiesService.duplicatePolicy(userId, workspaceId, policyId, dto);
  }

  @Post(':policyId/versions')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create New Immutable Version of Attendance Policy' })
  async createVersion(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('policyId') policyId: string,
    @Body() dto: CreateAttendancePolicyVersionDto,
  ) {
    return this.policiesService.createDraftVersion(userId, workspaceId, policyId, dto);
  }

  @Post(':policyId/versions/:versionId/activate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Activate or Schedule Attendance Policy Version' })
  async activateVersion(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('policyId') policyId: string,
    @Param('versionId') versionId: string,
    @Body() dto?: ActivateAttendancePolicyVersionDto,
  ) {
    return this.policiesService.activateVersion(userId, workspaceId, policyId, versionId, dto || {});
  }

  @Post(':policyId/assignments')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Hierarchical Scope Assignment for Attendance Policy' })
  async createAssignment(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('policyId') policyId: string,
    @Body() dto: UpsertPolicyAssignmentDto,
  ) {
    return this.policiesService.upsertAssignment(userId, workspaceId, policyId, dto);
  }

  @Patch(':policyId/assignments/:assignmentId')
  @ApiOperation({ summary: 'Update Hierarchical Scope Assignment for Attendance Policy' })
  async updateAssignment(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('policyId') policyId: string,
    @Param('assignmentId') assignmentId: string,
    @Body() dto: UpsertPolicyAssignmentDto,
  ) {
    return this.policiesService.upsertAssignment(userId, workspaceId, policyId, dto, assignmentId);
  }
}
