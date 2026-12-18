import { Body, Controller, Get, Header, HttpCode, Param, Patch, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors, Inject, forwardRef } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { TasksService } from '../../tasks/services/tasks.service';
import {
  ApprovalRuleDto,
  EscalateApprovalDto,
  HandOverApprovalDto,
  OverrideApprovalDto,
  PublishApprovalRuleDto,
  ReorderApprovalRuleDto,
  SimulateApprovalDto,
  SubmitTaskApprovalDto,
  UpdateApprovalRuleDto,
  ValidateApprovalDto,
} from '../dto/approval.dto';
import { ApprovalQueryService } from '../services/approval-query.service';
import { ApprovalReportsService } from '../services/approval-reports.service';
import { ApprovalRulesService } from '../services/approval-rules.service';
import { ApprovalsService } from '../services/approvals.service';
import { bad } from '../services/approval-support';
import { PrismaService } from '../../../core/database/prisma.service';

@ApiTags('Approval rules, inbox actions and reports')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class ApprovalRulesController {
  constructor(
    @Inject(forwardRef(() => ApprovalRulesService)) private readonly rules: ApprovalRulesService,
    @Inject(forwardRef(() => ApprovalsService)) private readonly approvals: ApprovalsService,
    @Inject(forwardRef(() => ApprovalQueryService)) private readonly queries: ApprovalQueryService,
    @Inject(forwardRef(() => ApprovalReportsService)) private readonly reports: ApprovalReportsService,
    @Inject(forwardRef(() => TasksService)) private readonly tasks: TasksService,
    private readonly prisma: PrismaService,
  ) {}

  // Rules
  @Get('workspaces/:workspaceId/approval-rules')
  @ApiOperation({ summary: 'Approval rules in evaluation order' })
  list(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Query('archived') archived?: string) {
    return this.rules.list(u, ws, archived === 'true');
  }
  @Post('workspaces/:workspaceId/approval-rules')
  @ApiOperation({ summary: 'Create a draft rule, empty or from a template' })
  create(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Body() dto: ApprovalRuleDto) {
    return this.rules.create(u, ws, dto);
  }
  @Patch('workspaces/:workspaceId/approval-rules/order')
  @ApiOperation({ summary: 'Set the priority order of the rules' })
  reorder(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Body() dto: ReorderApprovalRuleDto) {
    return this.rules.reorder(u, ws, dto.ids);
  }
  @Get('workspaces/:workspaceId/approval-rules/options')
  @ApiOperation({ summary: 'Fields, operators, members and everything else the builders offer' })
  options(@CurrentUser('id') u: string, @Param('workspaceId') ws: string) {
    return this.rules.options(u, ws);
  }
  @Get('workspaces/:workspaceId/approval-rules/templates')
  @ApiOperation({ summary: 'Ready-made rules. Using one creates a draft' })
  async templates(@CurrentUser('id') u: string, @Param('workspaceId') ws: string) {
    await this.rules.needView(u, ws);
    return this.rules.templates();
  }
  @Get('workspaces/:workspaceId/approvals/legacy-inventory')
  @ApiOperation({ summary: 'Inventory unconverted legacy v1 workflows, rules, requests, and parser dependencies' })
  legacyInventory(@CurrentUser('id') u: string, @Param('workspaceId') ws: string) {
    return this.rules.inventoryLegacy(u, ws);
  }
  @Get('workspaces/:workspaceId/approval-rules/executions')
  @ApiOperation({ summary: 'Which rules were evaluated, which one was selected and why' })
  executions(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Query() q: Record<string, string>) {
    return this.rules.executions(u, ws, { workflowId: q.workflowId, page: Number(q.page), limit: Number(q.limit) });
  }
  @Post('workspaces/:workspaceId/approval-rules/validate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Check a definition without saving it' })
  async validate(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Body() dto: ValidateApprovalDto) {
    await this.rules.needView(u, ws);
    return this.rules.validate(ws, dto.definition);
  }
  @Post('workspaces/:workspaceId/approval-rules/simulate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Show what would happen, without creating or sending anything' })
  simulate(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Body() dto: SimulateApprovalDto) {
    return this.rules.simulate(u, ws, dto);
  }
  @Get('approval-rules/:ruleId')
  get(@CurrentUser('id') u: string, @Param('ruleId') id: string) {
    return this.rules.get(u, id);
  }
  @Get('approval-rules/:ruleId/versions/:version')
  version(@CurrentUser('id') u: string, @Param('ruleId') id: string, @Param('version') v: string) {
    return this.rules.version(u, id, Number(v));
  }
  @Patch('approval-rules/:ruleId')
  update(@CurrentUser('id') u: string, @Param('ruleId') id: string, @Body() dto: UpdateApprovalRuleDto) {
    return this.rules.update(u, id, dto);
  }
  @Post('approval-rules/:ruleId/duplicate')
  duplicate(@CurrentUser('id') u: string, @Param('ruleId') id: string) {
    return this.rules.duplicate(u, id);
  }
  @Post('approval-rules/:ruleId/publish')
  @HttpCode(200)
  publish(@CurrentUser('id') u: string, @Param('ruleId') id: string, @Body() dto: PublishApprovalRuleDto) {
    return this.rules.publish(u, id, dto.notes);
  }
  @Post('approval-rules/:ruleId/versions/:version/restore')
  @HttpCode(200)
  restoreVersion(@CurrentUser('id') u: string, @Param('ruleId') id: string, @Param('version') v: string) {
    return this.rules.restoreVersion(u, id, Number(v));
  }
  @Post('approval-rules/:ruleId/enable')
  @HttpCode(200)
  enable(@CurrentUser('id') u: string, @Param('ruleId') id: string) {
    return this.rules.setActive(u, id, true);
  }
  @Post('approval-rules/:ruleId/disable')
  @HttpCode(200)
  disable(@CurrentUser('id') u: string, @Param('ruleId') id: string) {
    return this.rules.setActive(u, id, false);
  }
  @Post('approval-rules/:ruleId/archive')
  @HttpCode(200)
  archive(@CurrentUser('id') u: string, @Param('ruleId') id: string) {
    return this.rules.archive(u, id);
  }
  @Post('approval-rules/:ruleId/restore')
  @HttpCode(200)
  restore(@CurrentUser('id') u: string, @Param('ruleId') id: string) {
    return this.rules.archive(u, id, true);
  }

  // Tasks
  @Get('tasks/:taskId/approval')
  @ApiOperation({ summary: 'Approval section of a task: rule, levels, approvers, deadlines and timeline' })
  task(@CurrentUser('id') u: string, @Param('taskId') id: string) {
    return this.queries.forTask(u, id);
  }
  @Post('tasks/:taskId/approval/submit')
  @ApiOperation({ summary: 'Submit the finished work for approval' })
  async submit(@CurrentUser('id') u: string, @Param('taskId') id: string, @Body() dto: SubmitTaskApprovalDto) {
    return this.approvals.createApprovalRequest(u, '', { taskId: id, notes: dto.remarks, evidenceUrls: dto.evidenceUrls, idempotencyKey: dto.idempotencyKey });
  }

  // Reviewers
  @Post('approvals/:approvalId/delegate')
  @HttpCode(200)
  delegate(@CurrentUser('id') u: string, @Param('approvalId') id: string, @Body() dto: HandOverApprovalDto) {
    return this.approvals.handOver(u, id, 'DELEGATE', dto);
  }
  @Post('approvals/:approvalId/reassign')
  @HttpCode(200)
  reassign(@CurrentUser('id') u: string, @Param('approvalId') id: string, @Body() dto: HandOverApprovalDto) {
    return this.approvals.handOver(u, id, 'REASSIGN', dto);
  }
  @Post('approvals/:approvalId/escalate')
  @HttpCode(200)
  escalate(@CurrentUser('id') u: string, @Param('approvalId') id: string, @Body() dto: EscalateApprovalDto) {
    return this.approvals.escalate(u, id, dto);
  }
  @Post('approvals/:approvalId/override')
  @HttpCode(200)
  override(@CurrentUser('id') u: string, @Param('approvalId') id: string, @Body() dto: OverrideApprovalDto) {
    return this.approvals.override(u, id, dto);
  }
  @Post('approvals/:approvalId/resolve-approvers')
  @HttpCode(200)
  @ApiOperation({ summary: 'Look for approvers of a blocked level again' })
  retryBlocked(@CurrentUser('id') u: string, @Param('approvalId') id: string) {
    return this.approvals.retryBlocked(u, id);
  }
  @Post('approvals/:approvalId/retry-actions')
  @HttpCode(200)
  retryActions(@CurrentUser('id') u: string, @Param('approvalId') id: string) {
    return this.approvals.retryActions(u, id);
  }
  @Post('approvals/:approvalId/attachments')
  @ApiOperation({ summary: 'Upload a review attachment. It is kept apart from the submitted work' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024 } }))
  async attach(@CurrentUser('id') u: string, @Param('approvalId') id: string, @UploadedFile() file: any) {
    await this.queries.assertVisible(u, id);
    const r = await this.prisma.approvalRequest.findUnique({ where: { id }, select: { taskId: true } });
    if (!r?.taskId) throw bad('NO_TASK', 'Files can only be attached to the approval of a task.');
    const a: any = await this.tasks.uploadTaskAttachmentBinary(u, r.taskId, file, { visibility: 'INTERNAL_ONLY', status: 'REVIEW' } as any);
    return { id: a.id, originalFileName: a.originalFileName, mimeType: a.mimeType, sizeBytes: a.sizeBytes };
  }

  // Audit and reports
  @Get('workspaces/:workspaceId/approval-audit')
  audit(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Query() q: Record<string, string>) {
    return this.queries.auditTrail(u, ws, { ...q, page: Number(q.page), limit: Number(q.limit) } as any);
  }
  @Get('workspaces/:workspaceId/approval-permissions')
  permissions(@CurrentUser('id') u: string, @Param('workspaceId') ws: string) {
    return this.queries.permissions(u, ws);
  }
  @Get('workspaces/:workspaceId/approval-reports/:key')
  report(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('key') key: string, @Query() q: Record<string, string>) {
    return this.reports.report(u, ws, key, q);
  }
  @Get('workspaces/:workspaceId/approval-reports/:key/csv')
  @Header('Cache-Control', 'no-store')
  async csv(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('key') key: string, @Query() q: Record<string, string>, @Res() res: Response) {
    const text = await this.reports.csv(u, ws, key, q);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="approvals-${key.replace(/[^a-z]/g, '')}.csv"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(text);
  }
}
