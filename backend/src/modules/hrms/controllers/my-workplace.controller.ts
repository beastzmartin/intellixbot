import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { DecimalNumberInterceptor } from '../../../common/interceptors/decimal-number.interceptor';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { applySafeDownloadHeaders } from '../../integrations/file-security.util';
import {
  AcknowledgeMyItemDto,
  ApplyMyLeaveDto,
  CompleteMyOnboardingTaskDto,
  CreateMyExpenseClaimDto,
  CreateMyGrievanceDto,
  CreateMyHelpdeskTicketDto,
  ReplyMyHelpdeskTicketDto,
  SubmitMyAttendanceCorrectionDto,
  SubmitMyProfileCorrectionDto,
  SubmitMyWorkforceRequestDto,
  UpdateMyProfileDto,
  UpdateMySkillDto,
  UpdateMyTrainingProgressDto,
  UpdateMyWorkplaceConfigDto,
  UpsertMyTaxDeclarationDto,
} from '../dto/my-workplace.dto';
import { MyWorkplaceService } from '../services/my-workplace.service';

@ApiTags('My Workplace (Employee Self-Service)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@UseInterceptors(DecimalNumberInterceptor)
@Controller('workspaces/:workspaceId/my-workplace')
export class MyWorkplaceController {
  constructor(private readonly myWorkplace: MyWorkplaceService) {}

  private reqMeta(req: Request) {
    return {
      ipAddress: (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || null,
      userAgent: (req.headers['user-agent'] as string) || null,
    };
  }

  @Get('overview')
  @ApiOperation({ summary: 'Get authorized & entitled My Workplace overview and feature registry' })
  getOverview(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.getOverview(userId, workspaceId);
  }

  @Get('config')
  @ApiOperation({ summary: 'Get workspace My Workplace self-service configuration' })
  getConfig(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.getConfig(userId, workspaceId);
  }

  @Put('config')
  @ApiOperation({ summary: 'Configure workspace My Workplace self-service features' })
  updateConfig(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateMyWorkplaceConfigDto,
  ) {
    return this.myWorkplace.updateConfig(userId, workspaceId, dto);
  }

  @Get('profile')
  @ApiOperation({ summary: 'Get own non-confidential employee profile' })
  getProfile(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.getMyProfile(userId, workspaceId);
  }

  @Patch('profile')
  @ApiOperation({ summary: 'Update own permitted personal/contact fields' })
  updateProfile(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateMyProfileDto,
  ) {
    return this.myWorkplace.updateMyProfile(userId, workspaceId, dto);
  }

  @Post('profile/correction-requests')
  @ApiOperation({ summary: 'Submit own profile correction request' })
  createProfileCorrection(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: SubmitMyProfileCorrectionDto,
  ) {
    return this.myWorkplace.createMyProfileCorrectionRequest(userId, workspaceId, dto);
  }

  @Get('attendance')
  @ApiOperation({ summary: 'Get own attendance summary, punch logs, and corrections' })
  getAttendance(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.getMyAttendance(userId, workspaceId);
  }

  @Post('attendance/corrections')
  @ApiOperation({ summary: 'Submit own attendance correction request' })
  submitAttendanceCorrection(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: SubmitMyAttendanceCorrectionDto,
  ) {
    return this.myWorkplace.submitMyAttendanceCorrection(userId, workspaceId, dto);
  }

  @Get('shifts')
  @ApiOperation({ summary: 'Get own shift assignments, personal schedule, and open shifts' })
  getShifts(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.getMyShifts(userId, workspaceId);
  }

  @Get('holidays')
  @ApiOperation({ summary: 'Get company and regional holidays applicable to own profile' })
  getHolidays(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.getMyHolidays(userId, workspaceId);
  }

  @Get('leave')
  @ApiOperation({ summary: 'Get own leave balances, ledger, and applications' })
  getLeave(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.getMyLeave(userId, workspaceId);
  }

  @Post('leave')
  @ApiOperation({ summary: 'Submit own leave application' })
  applyLeave(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: ApplyMyLeaveDto,
  ) {
    return this.myWorkplace.applyMyLeave(userId, workspaceId, dto);
  }

  @Post('leave/:leaveId/cancel')
  @ApiOperation({ summary: 'Cancel own leave application' })
  cancelLeave(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('leaveId') leaveId: string,
    @Body() dto: AcknowledgeMyItemDto,
  ) {
    return this.myWorkplace.cancelMyLeave(userId, workspaceId, leaveId, dto.note);
  }

  @Get('payslips')
  @ApiOperation({ summary: 'List own published payslips' })
  listPayslips(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.listMyPayslips(userId, workspaceId);
  }

  @Get('payslips/:payslipId')
  @ApiOperation({ summary: 'Inspect own published payslip breakdown' })
  getPayslipDetail(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('payslipId') payslipId: string,
    @Req() req: Request,
  ) {
    return this.myWorkplace.getMyPayslipDetail(userId, workspaceId, payslipId, this.reqMeta(req));
  }

  @Get('payslips/:payslipId/pdf')
  @ApiOperation({ summary: 'Download own published payslip PDF' })
  async downloadPayslipPdf(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('payslipId') payslipId: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const file = await this.myWorkplace.downloadMyPayslipPdf(userId, workspaceId, payslipId, this.reqMeta(req));
    applySafeDownloadHeaders(res, {
      mimeType: 'application/pdf',
      fileName: file.filename,
      buffer: file.buffer,
      inlineRequested: false,
    });
    res.send(file.buffer);
  }

  @Get('tax-declarations')
  @ApiOperation({ summary: 'List own tax declarations' })
  listTaxDeclarations(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.listMyTaxDeclarations(userId, workspaceId);
  }

  @Post('tax-declarations')
  @ApiOperation({ summary: 'Submit or update own tax declaration' })
  upsertTaxDeclaration(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertMyTaxDeclarationDto,
  ) {
    return this.myWorkplace.upsertMyTaxDeclaration(userId, workspaceId, dto);
  }

  @Get('expenses')
  @ApiOperation({ summary: 'List own expense claims, categories, benefit enrollments, and loans' })
  listExpenses(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.listMyExpenses(userId, workspaceId);
  }

  @Post('expenses')
  @ApiOperation({ summary: 'Submit own expense claim' })
  createExpense(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateMyExpenseClaimDto,
  ) {
    return this.myWorkplace.createMyExpenseClaim(userId, workspaceId, dto);
  }

  @Get('assets')
  @ApiOperation({ summary: 'List company assets assigned to self' })
  listAssets(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.listMyAssets(userId, workspaceId);
  }

  @Post('assets/:assignmentId/acknowledge')
  @ApiOperation({ summary: 'Acknowledge assigned asset receipt' })
  acknowledgeAsset(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('assignmentId') assignmentId: string,
    @Body() dto: AcknowledgeMyItemDto,
  ) {
    return this.myWorkplace.acknowledgeMyAsset(userId, workspaceId, assignmentId, dto.note);
  }

  @Get('documents')
  @ApiOperation({ summary: 'List own non-confidential employee documents' })
  listDocuments(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.listMyDocuments(userId, workspaceId);
  }

  @Get('documents/:documentId/download')
  @ApiOperation({ summary: 'Download own non-confidential employee document' })
  async downloadDocument(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Res() res: Response,
  ) {
    const file = await this.myWorkplace.downloadMyDocument(userId, workspaceId, documentId);
    applySafeDownloadHeaders(res, {
      mimeType: file.mimeType,
      fileName: file.fileName,
      buffer: file.buffer,
      inlineRequested: false,
    });
    res.send(file.buffer);
  }

  @Post('documents/:documentId/acknowledge')
  @ApiOperation({ summary: 'Acknowledge own non-confidential employee document' })
  acknowledgeDocument(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Body() dto: AcknowledgeMyItemDto,
  ) {
    return this.myWorkplace.acknowledgeMyDocument(userId, workspaceId, documentId, dto.note);
  }

  @Get('policies')
  @ApiOperation({ summary: 'List published company policies and own acknowledgments' })
  listPolicies(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.listMyPolicies(userId, workspaceId);
  }

  @Post('policies/:policyId/acknowledge')
  @ApiOperation({ summary: 'Acknowledge a published company policy' })
  acknowledgePolicy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('policyId') policyId: string,
    @Body() dto: AcknowledgeMyItemDto,
  ) {
    return this.myWorkplace.acknowledgeMyPolicy(userId, workspaceId, policyId, dto.note);
  }

  @Get('helpdesk')
  @ApiOperation({ summary: 'List own HR helpdesk tickets (internal HR notes excluded)' })
  listHelpdesk(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.listMyHelpdeskTickets(userId, workspaceId);
  }

  @Post('helpdesk')
  @ApiOperation({ summary: 'Submit own HR helpdesk or document request' })
  createHelpdesk(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateMyHelpdeskTicketDto,
  ) {
    return this.myWorkplace.createMyHelpdeskTicket(userId, workspaceId, dto);
  }

  @Post('helpdesk/:ticketId/reply')
  @ApiOperation({ summary: 'Reply on own HR helpdesk ticket' })
  replyHelpdesk(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('ticketId') ticketId: string,
    @Body() dto: ReplyMyHelpdeskTicketDto,
  ) {
    return this.myWorkplace.replyMyHelpdeskTicket(userId, workspaceId, ticketId, dto);
  }

  @Get('grievances')
  @ApiOperation({ summary: 'List own non-anonymous grievances without investigation notes' })
  listGrievances(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.listMyGrievances(userId, workspaceId);
  }

  @Post('grievances')
  @ApiOperation({ summary: 'Submit encrypted confidential or anonymous grievance' })
  createGrievance(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateMyGrievanceDto,
  ) {
    return this.myWorkplace.createMyGrievance(userId, workspaceId, dto);
  }

  @Get('onboarding')
  @ApiOperation({ summary: 'List own onboarding plan and tasks' })
  listOnboarding(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.listMyOnboarding(userId, workspaceId);
  }

  @Post('onboarding/tasks/:taskId/complete')
  @ApiOperation({ summary: 'Update completion status on own employee-assigned onboarding task' })
  completeOnboardingTask(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('taskId') taskId: string,
    @Body() dto: CompleteMyOnboardingTaskDto,
  ) {
    return this.myWorkplace.completeMyOnboardingTask(userId, workspaceId, taskId, dto);
  }

  @Get('training')
  @ApiOperation({ summary: 'List own training enrollments, certifications, and skills' })
  listTraining(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.listMyTraining(userId, workspaceId);
  }

  @Post('training/enrollments/:enrollmentId/progress')
  @ApiOperation({ summary: 'Update progress on own training enrollment' })
  updateTrainingProgress(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('enrollmentId') enrollmentId: string,
    @Body() dto: UpdateMyTrainingProgressDto,
  ) {
    return this.myWorkplace.updateMyTrainingProgress(userId, workspaceId, enrollmentId, dto);
  }

  @Post('training/skills')
  @ApiOperation({ summary: 'Update self-assessed level on own skill profile' })
  upsertSkill(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateMySkillDto,
  ) {
    return this.myWorkplace.upsertMySkill(userId, workspaceId, dto);
  }

  @Get('requests')
  @ApiOperation({ summary: 'Unified My Requests & Approval Progress center' })
  getRequests(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('source') source?: string,
    @Query('status') status?: string,
  ) {
    return this.myWorkplace.getMyRequests(userId, workspaceId, { source, status });
  }

  @Post('requests/workforce')
  @ApiOperation({ summary: 'Submit own WFH, OD, overtime, shift change, or regularization request' })
  submitWorkforceRequest(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: SubmitMyWorkforceRequestDto,
  ) {
    return this.myWorkplace.submitMyWorkforceRequest(userId, workspaceId, dto);
  }

  @Post('requests/workforce/:requestId/withdraw')
  @ApiOperation({ summary: 'Withdraw own pending workforce request' })
  withdrawWorkforceRequest(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('requestId') requestId: string,
    @Body() dto: AcknowledgeMyItemDto,
  ) {
    return this.myWorkplace.withdrawMyWorkforceRequest(userId, workspaceId, requestId, dto.note);
  }

  @Get('reports')
  @ApiOperation({ summary: 'Get personal report summary and own saved report definitions' })
  getReports(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.myWorkplace.getMyPersonalReports(userId, workspaceId);
  }
}
