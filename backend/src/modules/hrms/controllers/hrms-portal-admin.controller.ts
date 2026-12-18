import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { DecimalNumberInterceptor } from '../../../common/interceptors/decimal-number.interceptor';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { applySafeDownloadHeaders } from '../../integrations/file-security.util';
import {
  CreateProfileCorrectionDto,
  CreateTeamTransferRequestDto,
  DecideProfileCorrectionDto,
  DecideTeamTransferDto,
  RetryHrmsDeliveryDto,
  RunHrmsCustomReportDto,
  SubmitCustomFormDto,
  UpsertCustomFormDto,
  UpsertPolicyExceptionDto,
  UpsertTaxDeclarationDto,
  VerifyTaxDeclarationDto,
} from '../dto/hrms-part05.dto';
import { HrmsAnalyticsService } from '../services/hrms-analytics.service';
import { HrmsAutomationService } from '../services/hrms-automation.service';
import { HrmsSelfServiceService } from '../services/hrms-self-service.service';

@ApiTags('HRMS Self-Service, Administration, Analytics & Automation')
@Controller('workspaces/:workspaceId/hrms')
@UseGuards(JwtAuthGuard)
@UseInterceptors(DecimalNumberInterceptor)
@ApiBearerAuth('JWT-Auth')
export class HrmsPortalAdminController {
  constructor(
    private readonly selfService: HrmsSelfServiceService,
    private readonly analytics: HrmsAnalyticsService,
    private readonly automation: HrmsAutomationService,
  ) {}

  // ============================================================================
  // Employee Self-Service (ESS)
  // ============================================================================

  @Get('me/portal')
  @ApiOperation({ summary: 'Get unified Employee Self-Service portal summary' })
  getEmployeePortal(
    @CurrentUser() user: { id: string },
    @Param('workspaceId') workspaceId: string,
    @Query('revealSalary') revealSalary?: string,
  ) {
    return this.selfService.getEmployeePortalSummary(user.id, workspaceId, revealSalary === 'true');
  }

  @Post('me/correction-requests')
  @ApiOperation({ summary: 'Request correction to restricted employee information' })
  createCorrectionRequest(
    @CurrentUser() user: { id: string },
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateProfileCorrectionDto,
  ) {
    return this.selfService.createProfileCorrectionRequest(user.id, workspaceId, dto);
  }

  @Get('correction-requests')
  @ApiOperation({ summary: 'List employee profile correction requests' })
  listCorrectionRequests(
    @CurrentUser() user: { id: string },
    @Param('workspaceId') workspaceId: string,
    @Query('status') status?: string,
    @Query('mineOnly') mineOnly?: string,
  ) {
    return this.selfService.listProfileCorrectionRequests(user.id, workspaceId, { status, mineOnly });
  }

  @Post('correction-requests/:id/decide')
  @ApiOperation({ summary: 'Approve or reject a profile correction request' })
  decideCorrectionRequest(
    @CurrentUser() user: { id: string },
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: DecideProfileCorrectionDto,
  ) {
    return this.selfService.decideProfileCorrectionRequest(user.id, workspaceId, id, dto);
  }

  @Get('tax-declarations')
  @ApiOperation({ summary: 'List employee fiscal-year tax declarations' })
  listTaxDeclarations(
    @CurrentUser() user: { id: string },
    @Param('workspaceId') workspaceId: string,
    @Query('fiscalYear') fiscalYear?: string,
    @Query('mineOnly') mineOnly?: string,
  ) {
    return this.selfService.listTaxDeclarations(user.id, workspaceId, { fiscalYear, mineOnly });
  }

  @Post('tax-declarations')
  @ApiOperation({ summary: 'Create or update employee fiscal-year tax declaration' })
  upsertTaxDeclaration(
    @CurrentUser() user: { id: string },
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertTaxDeclarationDto,
  ) {
    return this.selfService.upsertTaxDeclaration(user.id, workspaceId, dto);
  }

  @Post('tax-declarations/:id/verify')
  @ApiOperation({ summary: 'Verify or reject an employee tax declaration (Payroll/HR)' })
  verifyTaxDeclaration(
    @CurrentUser() user: { id: string },
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: VerifyTaxDeclarationDto,
  ) {
    return this.selfService.verifyTaxDeclaration(user.id, workspaceId, id, dto);
  }

  // ============================================================================
  // Manager Self-Service (MSS)
  // ============================================================================

  @Get('manager/hub')
  @ApiOperation({ summary: 'Get Manager Self-Service hub overview (team, availability, approvals, reviews, delegations)' })
  getManagerHub(@CurrentUser() user: { id: string }, @Param('workspaceId') workspaceId: string) {
    return this.selfService.getManagerHubSummary(user.id, workspaceId);
  }

  @Get('manager/transfer-requests')
  @ApiOperation({ summary: 'List team transfer requests visible to manager or HR' })
  listTeamTransfers(@CurrentUser() user: { id: string }, @Param('workspaceId') workspaceId: string) {
    return this.selfService.listTeamTransferRequests(user.id, workspaceId);
  }

  @Post('manager/transfer-requests')
  @ApiOperation({ summary: 'Request an employee department/branch/team/manager transfer' })
  createTeamTransfer(
    @CurrentUser() user: { id: string },
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateTeamTransferRequestDto,
  ) {
    return this.selfService.createTeamTransferRequest(user.id, workspaceId, dto);
  }

  @Post('manager/transfer-requests/:id/decide')
  @ApiOperation({ summary: 'Approve or reject a team transfer request (HR)' })
  decideTeamTransfer(
    @CurrentUser() user: { id: string },
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: DecideTeamTransferDto,
  ) {
    return this.selfService.decideTeamTransferRequest(user.id, workspaceId, id, dto);
  }

  // ============================================================================
  // Centralized HR Administration: Custom Forms & Policy Exceptions
  // ============================================================================

  @Get('custom-forms')
  @ApiOperation({ summary: 'List HRMS custom forms' })
  listCustomForms(@CurrentUser() user: { id: string }, @Param('workspaceId') workspaceId: string) {
    return this.selfService.listCustomForms(user.id, workspaceId);
  }

  @Post('custom-forms')
  @ApiOperation({ summary: 'Create or update an HRMS custom form' })
  upsertCustomForm(
    @CurrentUser() user: { id: string },
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertCustomFormDto,
  ) {
    return this.selfService.upsertCustomForm(user.id, workspaceId, dto);
  }

  @Post('custom-forms/:id/submit')
  @ApiOperation({ summary: 'Submit a response to an HRMS custom form' })
  submitCustomForm(
    @CurrentUser() user: { id: string },
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: SubmitCustomFormDto,
  ) {
    return this.selfService.submitCustomForm(user.id, workspaceId, id, dto);
  }

  @Get('policy-exceptions')
  @ApiOperation({ summary: 'List department/employee HRMS policy exceptions' })
  listPolicyExceptions(@CurrentUser() user: { id: string }, @Param('workspaceId') workspaceId: string) {
    return this.selfService.listPolicyExceptions(user.id, workspaceId);
  }

  @Post('policy-exceptions')
  @ApiOperation({ summary: 'Create or update a department/employee HRMS policy exception' })
  upsertPolicyException(
    @CurrentUser() user: { id: string },
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertPolicyExceptionDto,
  ) {
    return this.selfService.upsertPolicyException(user.id, workspaceId, dto);
  }

  // ============================================================================
  // HR Analytics, Custom Report Builder & Branded Exports
  // ============================================================================

  @Get('analytics/dashboard')
  @ApiOperation({ summary: 'Get privacy-safe HRMS analytics dashboard metrics' })
  getAnalyticsDashboard(
    @CurrentUser() user: { id: string },
    @Param('workspaceId') workspaceId: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('departmentId') departmentId?: string,
    @Query('branchId') branchId?: string,
    @Query('employmentType') employmentType?: string,
  ) {
    return this.analytics.getAnalyticsDashboard(user.id, workspaceId, {
      from: fromDate,
      to: toDate,
      departmentId,
      branchId,
      employmentType,
    });
  }

  @Post('analytics/report')
  @ApiOperation({ summary: 'Execute an ad-hoc HRMS custom report query' })
  runCustomReport(
    @CurrentUser() user: { id: string },
    @Param('workspaceId') workspaceId: string,
    @Body() dto: RunHrmsCustomReportDto,
  ) {
    return this.analytics.runCustomReport(user.id, workspaceId, dto);
  }

  @Post('analytics/export')
  @ApiOperation({ summary: 'Export an HRMS custom report in CSV, XLSX, or branded PDF format' })
  async exportCustomReport(
    @CurrentUser() user: { id: string },
    @Param('workspaceId') workspaceId: string,
    @Body() dto: RunHrmsCustomReportDto,
    @Query('format') format: 'csv' | 'xlsx' | 'pdf' = 'csv',
    @Res() res: Response,
  ) {
    const safeFormat: 'csv' | 'xlsx' | 'pdf' = format === 'xlsx' || format === 'pdf' ? format : 'csv';
    const file = await this.analytics.exportCustomReport(user.id, workspaceId, dto, safeFormat);
    applySafeDownloadHeaders(res, {
      mimeType: file.mimeType,
      fileName: file.filename,
      buffer: file.buffer,
      inlineRequested: false,
    });
    res.send(file.buffer);
  }

  // ============================================================================
  // HRMS Automation Sweeps & Notification Delivery Governance
  // ============================================================================

  @Get('automation/overview')
  @ApiOperation({ summary: 'Get HRMS automation capabilities, scheduled run logs, and notification delivery health' })
  getAutomationOverview(@CurrentUser() user: { id: string }, @Param('workspaceId') workspaceId: string) {
    return this.automation.getAutomationOverview(user.id, workspaceId);
  }

  @Post('automation/run-sweep')
  @ApiOperation({ summary: 'Trigger an immediate HRMS milestone & compliance automation sweep' })
  runAutomationSweep(@CurrentUser() user: { id: string }, @Param('workspaceId') workspaceId: string) {
    return this.automation.runManualSweep(user.id, workspaceId);
  }

  @Post('automation/deliveries/:deliveryId/retry')
  @ApiOperation({ summary: 'Retry a failed HRMS notification delivery' })
  retryFailedDelivery(
    @CurrentUser() user: { id: string },
    @Param('workspaceId') workspaceId: string,
    @Param('deliveryId') deliveryId: string,
    @Body() dto: RetryHrmsDeliveryDto,
  ) {
    return this.automation.retryFailedDelivery(user.id, workspaceId, deliveryId, dto?.reason);
  }
}
