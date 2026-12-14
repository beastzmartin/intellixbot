import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { DecimalNumberInterceptor } from '../../../common/interceptors/decimal-number.interceptor';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import {
  BulkAttendanceOperationDto,
  CreateAttendanceDisputeDto,
  ImportAttendanceRequestDto,
  PreviewManualAttendanceDto,
  ResolveMissingPunchDto,
  ReverseAdjustmentDto,
  SubmitManualAttendanceV3Dto,
  SupervisorCrewMarkDto,
  UnifiedApprovalCommentDto,
  UnifiedApprovalDecisionDto,
  UnifiedApprovalDelegateDto,
  UnifiedApprovalResubmitDto,
  UpsertImportTemplateDto,
} from '../dto/attendance-operations.dto';
import { AttendanceOperationsService } from '../services/attendance-operations.service';

@ApiTags('Attendance Operations & Approvals')
@Controller('workspaces/:workspaceId/attendance')
@UseGuards(JwtAuthGuard)
@UseInterceptors(DecimalNumberInterceptor)
@ApiBearerAuth('JWT-Auth')
export class AttendanceOperationsController {
  constructor(private readonly operationsService: AttendanceOperationsService) {}

  // ======================== OPERATIONS OVERVIEW & BLOCKERS ========================

  @Get('operations/overview')
  @ApiOperation({ summary: 'Attendance Operations Overview, Pending Queues & Payroll Closing Blockers' })
  async getOperationsOverview(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.operationsService.getOperationsOverview(userId, workspaceId, { from, to });
  }

  // ======================== MANUAL ATTENDANCE V3 & LIVE PREVIEW ========================

  @Post('manual/preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Side-Effect-Free Before/After Preview for Manual Attendance Entry (Multi-Session + Breaks)' })
  async previewManualAttendance(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: PreviewManualAttendanceDto,
  ) {
    return this.operationsService.previewManualAttendance(userId, workspaceId, dto);
  }

  @Post('manual/v3')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit Extended Manual Attendance Entry (Maker-Checker Aware, Multi-Session, Accountless)' })
  async submitManualAttendanceV3(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: SubmitManualAttendanceV3Dto,
  ) {
    return this.operationsService.submitManualAttendanceV3(userId, workspaceId, dto);
  }

  // ======================== BULK OPERATIONS ENGINE ========================

  @Post('bulk/preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Preview Bulk Attendance Operation Impact, Locked Periods & Maker-Checker Gating' })
  async previewBulkOperations(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: BulkAttendanceOperationDto,
  ) {
    return this.operationsService.previewBulkOperations(userId, workspaceId, dto);
  }

  @Post('bulk/execute')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Execute Bulk Attendance Operation (All-or-Nothing / Partial Success / Idempotent)' })
  async executeBulkOperations(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: BulkAttendanceOperationDto,
  ) {
    return this.operationsService.executeBulkOperations(userId, workspaceId, dto);
  }

  @Get('bulk/jobs')
  @ApiOperation({ summary: 'List Attendance Bulk Operation Jobs' })
  async listBulkOperationJobs(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.operationsService.listBulkOperationJobs(userId, workspaceId);
  }

  @Get('bulk/jobs/:jobId')
  @ApiOperation({ summary: 'Get Attendance Bulk Operation Job Status & Summary' })
  async getBulkOperationJob(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
  ) {
    return this.operationsService.getBulkOperationJob(userId, workspaceId, jobId);
  }

  // ======================== CSV & XLSX IMPORT ENGINE ========================

  @Get('import/template')
  @ApiOperation({ summary: 'Download Guided CSV or XLSX Attendance Import Template' })
  async downloadImportTemplate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('format') format: 'csv' | 'xlsx' = 'xlsx',
    @Res() res?: Response,
  ) {
    const out = await this.operationsService.downloadImportTemplate(
      userId,
      workspaceId,
      format === 'csv' ? 'csv' : 'xlsx',
    );
    if (res) {
      res.setHeader('Content-Type', out.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${out.fileName}"`);
      res.send(out.buffer);
      return;
    }
    return out;
  }

  @Get('import/templates')
  @ApiOperation({ summary: 'List Saved Attendance Import Mapping Templates' })
  async listImportTemplates(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.operationsService.listImportTemplates(userId, workspaceId);
  }

  @Post('import/templates')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Create or Update Saved Attendance Import Mapping Template' })
  async upsertImportTemplate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertImportTemplateDto,
  ) {
    return this.operationsService.upsertImportTemplate(userId, workspaceId, dto);
  }

  @Delete('import/templates/:templateId')
  @ApiOperation({ summary: 'Delete Saved Attendance Import Mapping Template' })
  async deleteImportTemplate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('templateId') templateId: string,
  ) {
    return this.operationsService.deleteImportTemplate(userId, workspaceId, templateId);
  }

  @Post('import/preview')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Upload & Preview CSV/XLSX Attendance Import (Validation, Conflicts & Mapping)' })
  async previewImport(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: ImportAttendanceRequestDto,
    @UploadedFile() file?: { buffer: Buffer; originalname?: string },
  ) {
    const enriched: ImportAttendanceRequestDto = {
      ...dto,
      ...(file
        ? {
            fileBase64: file.buffer.toString('base64'),
            fileName: dto.fileName || file.originalname,
            fileType:
              dto.fileType || (file.originalname?.toLowerCase().endsWith('.xlsx') ? 'XLSX' : 'CSV'),
          }
        : {}),
    };
    return this.operationsService.previewImport(userId, workspaceId, enriched);
  }

  @Post('import/execute')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Execute Previewed CSV/XLSX Attendance Import Batch (Conflict-Aware & Maker-Checker)' })
  async executeImport(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: ImportAttendanceRequestDto,
    @UploadedFile() file?: { buffer: Buffer; originalname?: string },
  ) {
    const enriched: ImportAttendanceRequestDto = {
      ...dto,
      ...(file
        ? {
            fileBase64: file.buffer.toString('base64'),
            fileName: dto.fileName || file.originalname,
            fileType:
              dto.fileType || (file.originalname?.toLowerCase().endsWith('.xlsx') ? 'XLSX' : 'CSV'),
          }
        : {}),
    };
    return this.operationsService.executeImport(userId, workspaceId, enriched);
  }

  @Get('import/batches')
  @ApiOperation({ summary: 'List Attendance Import Batches History' })
  async listImportBatches(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.operationsService.listImportBatches(userId, workspaceId);
  }

  @Get('import/batches/:batchId')
  @ApiOperation({ summary: 'Get Attendance Import Batch Detail & Row Results' })
  async getImportBatch(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('batchId') batchId: string,
  ) {
    return this.operationsService.getImportBatch(userId, workspaceId, batchId);
  }

  @Get('import/batches/:batchId/errors')
  @ApiOperation({ summary: 'Download Sanitized CSV or XLSX Report of Import Row Outcomes & Errors' })
  async downloadImportErrors(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('batchId') batchId: string,
    @Query('format') format: 'csv' | 'xlsx' = 'csv',
    @Res() res?: Response,
  ) {
    const out = await this.operationsService.downloadImportErrors(
      userId,
      workspaceId,
      batchId,
      format === 'xlsx' ? 'xlsx' : 'csv',
    );
    if (res) {
      res.setHeader('Content-Type', out.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${out.fileName}"`);
      res.send(out.buffer);
      return;
    }
    return out;
  }

  // ======================== SMART MISSING PUNCH RESOLUTION CENTER ========================

  @Get('missing-punches/queue')
  @ApiOperation({ summary: 'Smart Missing Punch & Open Anomaly Resolution Queue (All 9 Categories)' })
  async getMissingPunchQueue(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('category') category?: string,
    @Query('departmentId') departmentId?: string,
  ) {
    return this.operationsService.getMissingPunchQueue(userId, workspaceId, {
      from,
      to,
      category,
      departmentId,
    });
  }

  @Post('missing-punches/:recordId/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resolve, Clarify, or Regularize a Missing Punch / Unclosed Break Anomaly' })
  async resolveMissingPunch(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('recordId') recordId: string,
    @Body() dto: ResolveMissingPunchDto,
  ) {
    return this.operationsService.resolveMissingPunch(userId, workspaceId, recordId, dto);
  }

  // ======================== DISPUTES & UNIFIED APPROVAL CENTER ========================

  @Post('disputes')
  @ApiOperation({ summary: 'Submit Employee Attendance Dispute / Grievance with Evidence & Comparison Snapshot' })
  async submitDispute(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateAttendanceDisputeDto,
  ) {
    return this.operationsService.submitDispute(userId, workspaceId, dto);
  }

  @Get('approvals/unified')
  @ApiOperation({ summary: 'Unified Attendance Approval Center Queue (All Request Types, Verification Reviews & SLAs)' })
  async listUnifiedApprovals(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('tab') tab?: string,
    @Query('requestType') requestType?: string,
    @Query('status') status?: string,
    @Query('employeeId') employeeId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('search') search?: string,
    @Query('includeVerificationReviews') includeVerificationReviews?: string,
  ) {
    return this.operationsService.listUnifiedApprovals(userId, workspaceId, {
      tab,
      requestType,
      status,
      employeeId,
      departmentId,
      from,
      to,
      search,
      includeVerificationReviews,
    });
  }

  @Get('approvals/unified/:requestId')
  @ApiOperation({ summary: 'Unified Approval Detail View (Before/After Comparison, Stale Drift Check, Comments & History)' })
  async getUnifiedApprovalDetail(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('requestId') requestId: string,
  ) {
    return this.operationsService.getUnifiedApprovalDetail(userId, workspaceId, requestId);
  }

  @Post('approvals/unified/:requestId/decide')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Decide Unified Attendance Approval (Approve / Reject / Request Changes / Proof)' })
  async decideUnifiedApproval(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('requestId') requestId: string,
    @Body() dto: UnifiedApprovalDecisionDto,
  ) {
    return this.operationsService.decideUnifiedApproval(userId, workspaceId, requestId, dto);
  }

  @Post('approvals/unified/:requestId/resubmit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resubmit Requested Changes or Updated Evidence on Attendance Request' })
  async resubmitUnifiedApproval(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('requestId') requestId: string,
    @Body() dto: UnifiedApprovalResubmitDto,
  ) {
    return this.operationsService.resubmitUnifiedApproval(userId, workspaceId, requestId, dto);
  }

  @Post('approvals/unified/:requestId/withdraw')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Withdraw Own Pending Attendance Request' })
  async withdrawUnifiedApproval(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('requestId') requestId: string,
    @Body() body?: { reason?: string },
  ) {
    return this.operationsService.withdrawUnifiedApproval(userId, workspaceId, requestId, body?.reason);
  }

  @Post('approvals/unified/:requestId/delegate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delegate or Reassign Pending Attendance Approval' })
  async delegateUnifiedApproval(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('requestId') requestId: string,
    @Body() dto: UnifiedApprovalDelegateDto,
  ) {
    return this.operationsService.delegateUnifiedApproval(userId, workspaceId, requestId, dto);
  }

  @Post('approvals/unified/:requestId/escalate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Escalate Overdue Attendance Approval Request' })
  async escalateUnifiedApproval(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('requestId') requestId: string,
    @Body() body?: { reason?: string },
  ) {
    return this.operationsService.escalateUnifiedApproval(userId, workspaceId, requestId, body?.reason);
  }

  @Post('approvals/unified/:requestId/comments')
  @ApiOperation({ summary: 'Add Discussion Comment / Evidence Note on Attendance Approval or Dispute' })
  async addApprovalComment(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('requestId') requestId: string,
    @Body() dto: UnifiedApprovalCommentDto,
  ) {
    return this.operationsService.addApprovalComment(userId, workspaceId, requestId, dto);
  }

  @Post('approvals/sla-sweep')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Run Deduplicated Attendance Approval SLA Reminder & Escalation Sweep' })
  async runApprovalSlaSweep(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.operationsService.runApprovalSlaSweep(workspaceId, userId, { systemSweep: false });
  }

  // ======================== SUPERVISOR & CREW ATTENDANCE ========================

  @Get('supervisor/roster')
  @ApiOperation({ summary: 'Supervisor & Crew Attendance Roster View (Scoped, Accountless Supported)' })
  async getSupervisorRoster(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('date') date?: string,
    @Query('branchId') branchId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('teamId') teamId?: string,
  ) {
    return this.operationsService.getSupervisorRoster(userId, workspaceId, {
      date,
      branchId,
      departmentId,
      teamId,
    });
  }

  @Post('supervisor/mark')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Supervisor Group or Individual Attendance & Break Marking (Supervisor Attribution)' })
  async markSupervisorCrewAttendance(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: SupervisorCrewMarkDto,
  ) {
    return this.operationsService.markSupervisorCrewAttendance(userId, workspaceId, dto);
  }

  // ======================== ADJUSTMENT LEDGER & REVERSAL ========================

  @Get('adjustments')
  @ApiOperation({ summary: 'List Immutable Attendance Adjustment Ledger Entries' })
  async listAdjustments(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('employeeId') employeeId?: string,
    @Query('source') source?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
  ) {
    return this.operationsService.listAdjustments(userId, workspaceId, {
      employeeId,
      source,
      from,
      to,
      limit,
    });
  }

  @Get('adjustments/export')
  @ApiOperation({ summary: 'Export Formula-Safe CSV of Attendance Adjustment Ledger' })
  async exportAdjustmentsCsv(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('employeeId') employeeId?: string,
    @Query('source') source?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Res() res?: Response,
  ) {
    const out = await this.operationsService.exportAdjustmentsCsv(userId, workspaceId, {
      employeeId,
      source,
      from,
      to,
    });
    if (res) {
      res.setHeader('Content-Type', out.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${out.fileName}"`);
      res.send(out.buffer);
      return;
    }
    return out;
  }

  @Post('adjustments/:entryId/reverse')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Create Compensating Reversal Entry for Prior Attendance Adjustment' })
  async reverseAdjustment(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('entryId') entryId: string,
    @Body() dto: ReverseAdjustmentDto,
  ) {
    return this.operationsService.reverseAdjustment(userId, workspaceId, entryId, dto);
  }
}
