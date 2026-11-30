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
import { ApiTags, ApiOperation, ApiBearerAuth, ApiParam, ApiQuery } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { ApprovalsService } from '../services/approvals.service';
import {
  CreateApprovalWorkflowDto,
  UpdateApprovalWorkflowDto,
  CreateApprovalRequestDto,
  SubmitApprovalDecisionDto,
  ResubmitApprovalRequestDto,
  BulkApprovalActionDto,
  CreateApprovalCommentDto,
  CreateApprovalDelegationDto,
  UpdateApprovalSettingsDto,
} from '../dto/approval.dto';

@ApiTags('Approvals & Workflows')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class ApprovalsController {
  constructor(private readonly approvalsService: ApprovalsService) {}

  // ==========================================
  // DASHBOARD & ANALYTICS
  // ==========================================

  @Get('workspaces/:workspaceId/approval-dashboard')
  @ApiOperation({ summary: 'Get workspace approval dashboard KPIs and queues' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async getDashboardSummary(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.approvalsService.getDashboardSummary(userId, workspaceId);
  }

  // ==========================================
  // WORKFLOWS
  // ==========================================

  @Post('workspaces/:workspaceId/approval-workflows')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create an Approval Workflow definition' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async createWorkflow(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateApprovalWorkflowDto,
  ) {
    return this.approvalsService.createWorkflow(userId, workspaceId, dto);
  }

  @Get('workspaces/:workspaceId/approval-workflows')
  @ApiOperation({ summary: 'List all approval workflows in workspace' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  @ApiQuery({ name: 'module', required: false })
  @ApiQuery({ name: 'status', required: false })
  async listWorkflows(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('module') module?: string,
    @Query('status') status?: string,
  ) {
    return this.approvalsService.listWorkflows(userId, workspaceId, { module, status });
  }

  @Get('approval-workflows/:workflowId')
  @ApiOperation({ summary: 'Get single workflow details and version history' })
  @ApiParam({ name: 'workflowId', description: 'Workflow UUID' })
  async getWorkflow(
    @CurrentUser('id') userId: string,
    @Param('workflowId') workflowId: string,
  ) {
    return this.approvalsService.getWorkflow(userId, workflowId);
  }

  @Patch('approval-workflows/:workflowId')
  @ApiOperation({ summary: 'Update approval workflow definition (creates version if stages change)' })
  @ApiParam({ name: 'workflowId', description: 'Workflow UUID' })
  async updateWorkflow(
    @CurrentUser('id') userId: string,
    @Param('workflowId') workflowId: string,
    @Body() dto: UpdateApprovalWorkflowDto,
  ) {
    return this.approvalsService.updateWorkflow(userId, workflowId, dto);
  }

  @Post('approval-workflows/:workflowId/duplicate')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Duplicate an existing approval workflow' })
  @ApiParam({ name: 'workflowId', description: 'Workflow UUID' })
  async duplicateWorkflow(
    @CurrentUser('id') userId: string,
    @Param('workflowId') workflowId: string,
  ) {
    return this.approvalsService.duplicateWorkflow(userId, workflowId);
  }

  @Post('approval-workflows/:workflowId/activate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Activate an approval workflow' })
  @ApiParam({ name: 'workflowId', description: 'Workflow UUID' })
  async activateWorkflow(
    @CurrentUser('id') userId: string,
    @Param('workflowId') workflowId: string,
  ) {
    return this.approvalsService.setWorkflowStatus(userId, workflowId, 'ACTIVE');
  }

  @Post('approval-workflows/:workflowId/deactivate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Deactivate an approval workflow' })
  @ApiParam({ name: 'workflowId', description: 'Workflow UUID' })
  async deactivateWorkflow(
    @CurrentUser('id') userId: string,
    @Param('workflowId') workflowId: string,
  ) {
    return this.approvalsService.setWorkflowStatus(userId, workflowId, 'INACTIVE');
  }

  @Post('approval-workflows/:workflowId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive an approval workflow' })
  @ApiParam({ name: 'workflowId', description: 'Workflow UUID' })
  async archiveWorkflow(
    @CurrentUser('id') userId: string,
    @Param('workflowId') workflowId: string,
  ) {
    return this.approvalsService.setWorkflowStatus(userId, workflowId, 'ARCHIVED');
  }

  @Post('workspaces/:workspaceId/approval-workflows/simulate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Simulate workflow condition matching and approver resolution' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async simulateWorkflow(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() body: {
      module: string;
      departmentId?: string;
      projectId?: string;
      employeeId?: string;
      priority?: string;
      attributes?: Record<string, any>;
    },
  ) {
    return this.approvalsService.simulateWorkflow(userId, workspaceId, body);
  }

  // ==========================================
  // REQUESTS
  // ==========================================

  @Post('workspaces/:workspaceId/approvals')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create an approval request for a record (Task, Project, etc.)' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async createRequest(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateApprovalRequestDto,
  ) {
    return this.approvalsService.createApprovalRequest(userId, workspaceId, dto);
  }

  @Post('tasks/:taskId/approval-requests')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Submit a task for formal approval review' })
  @ApiParam({ name: 'taskId', description: 'Task UUID' })
  async createTaskApprovalRequest(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: CreateApprovalRequestDto,
  ) {
    return this.approvalsService.createApprovalRequest(userId, '', { ...dto, taskId, module: 'TASK' });
  }

  @Get('workspaces/:workspaceId/approvals')
  @ApiOperation({ summary: 'List approval requests with filtering and search' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  @ApiQuery({ name: 'tab', required: false })
  @ApiQuery({ name: 'module', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'priority', required: false })
  @ApiQuery({ name: 'projectId', required: false })
  @ApiQuery({ name: 'departmentId', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  async listRequests(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('tab') tab?: string,
    @Query('module') module?: string,
    @Query('status') status?: string,
    @Query('priority') priority?: string,
    @Query('projectId') projectId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('search') search?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.approvalsService.listRequests(userId, workspaceId, {
      tab,
      module,
      status,
      priority,
      projectId,
      departmentId,
      search,
      page,
      limit,
    });
  }

  @Get('approvals/:approvalId')
  @ApiOperation({ summary: 'Get full approval request details, pipeline, evidence, and audit logs' })
  @ApiParam({ name: 'approvalId', description: 'Approval Request UUID' })
  async getRequestDetails(
    @CurrentUser('id') userId: string,
    @Param('approvalId') approvalId: string,
  ) {
    return this.approvalsService.getRequestDetails(userId, approvalId);
  }

  @Post('approvals/:approvalId/decisions')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit an approval decision (APPROVE, REJECT, REQUEST_CHANGES, DELEGATE)' })
  @ApiParam({ name: 'approvalId', description: 'Approval Request UUID' })
  async submitDecision(
    @CurrentUser('id') userId: string,
    @Param('approvalId') approvalId: string,
    @Body() dto: SubmitApprovalDecisionDto,
  ) {
    return this.approvalsService.submitDecision(userId, approvalId, dto);
  }

  @Post('approvals/:approvalId/resubmit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resubmit an approval request after changes requested' })
  @ApiParam({ name: 'approvalId', description: 'Approval Request UUID' })
  async resubmitRequest(
    @CurrentUser('id') userId: string,
    @Param('approvalId') approvalId: string,
    @Body() dto: ResubmitApprovalRequestDto,
  ) {
    return this.approvalsService.resubmitRequest(userId, approvalId, dto);
  }

  @Post('approvals/:approvalId/withdraw')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Withdraw a pending approval request' })
  @ApiParam({ name: 'approvalId', description: 'Approval Request UUID' })
  async withdrawRequest(
    @CurrentUser('id') userId: string,
    @Param('approvalId') approvalId: string,
    @Body() body: { reason?: string },
  ) {
    return this.approvalsService.withdrawRequest(userId, approvalId, body?.reason);
  }

  @Post('approvals/:approvalId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel an approval request (admin/manager action)' })
  @ApiParam({ name: 'approvalId', description: 'Approval Request UUID' })
  async cancelRequest(
    @CurrentUser('id') userId: string,
    @Param('approvalId') approvalId: string,
    @Body() body: { reason: string },
  ) {
    return this.approvalsService.cancelRequest(userId, approvalId, body.reason);
  }

  // ==========================================
  // BULK ACTIONS
  // ==========================================

  @Post('workspaces/:workspaceId/approvals/bulk')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Perform bulk approval actions (APPROVE, REJECT, REASSIGN, REMIND)' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async bulkAction(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: BulkApprovalActionDto,
  ) {
    return this.approvalsService.bulkAction(userId, workspaceId, dto);
  }

  // ==========================================
  // COMMENTS
  // ==========================================

  @Post('approvals/:approvalId/comments')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add a comment or discussion note to an approval request' })
  @ApiParam({ name: 'approvalId', description: 'Approval Request UUID' })
  async addComment(
    @CurrentUser('id') userId: string,
    @Param('approvalId') approvalId: string,
    @Body() dto: CreateApprovalCommentDto,
  ) {
    return this.approvalsService.addComment(userId, approvalId, dto);
  }

  // ==========================================
  // DELEGATIONS
  // ==========================================

  @Post('workspaces/:workspaceId/approval-delegations')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a temporary approval delegation to a backup approver' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async createDelegation(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateApprovalDelegationDto,
  ) {
    return this.approvalsService.createDelegation(userId, workspaceId, dto);
  }

  @Get('workspaces/:workspaceId/approval-delegations')
  @ApiOperation({ summary: 'List approval delegations in workspace' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async listDelegations(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.approvalsService.listDelegations(userId, workspaceId);
  }

  @Delete('approval-delegations/:delegationId')
  @ApiOperation({ summary: 'Revoke an approval delegation' })
  @ApiParam({ name: 'delegationId', description: 'Delegation UUID' })
  async revokeDelegation(
    @CurrentUser('id') userId: string,
    @Param('delegationId') delegationId: string,
  ) {
    return this.approvalsService.revokeDelegation(userId, delegationId);
  }

  // ==========================================
  // SETTINGS
  // ==========================================

  @Get('workspaces/:workspaceId/approval-settings')
  @ApiOperation({ summary: 'Get workspace approval settings' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async getSettings(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.approvalsService.getSettings(userId, workspaceId);
  }

  @Patch('workspaces/:workspaceId/approval-settings')
  @ApiOperation({ summary: 'Update workspace approval settings' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async updateSettings(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateApprovalSettingsDto,
  ) {
    return this.approvalsService.updateSettings(userId, workspaceId, dto);
  }
}
