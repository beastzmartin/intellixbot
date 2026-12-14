import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { DecimalNumberInterceptor } from '../../../common/interceptors/decimal-number.interceptor';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import {
  AddPayrollAdjustmentDto,
  AssignEmployeeCompensationDto,
  BulkUpsertPayrollInputsDto,
  CreateExpenseClaimDto,
  CreateLoanAdvanceDto,
  CreatePayrollRunDto,
  DecideExpenseOrLoanDto,
  EnrollEmployeeBenefitDto,
  PayrollRunActionDto,
  PreviewPayrollFormulaDto,
  ReconcileDisbursementsDto,
  ResolvePayrollExceptionDto,
  ReversePayrollRunDto,
  UpdatePayrollSettingsDto,
  UpsertBenefitPlanDto,
  UpsertExpenseCategoryDto,
  UpsertSalaryComponentDto,
  UpsertSalaryTemplateDto,
  UpsertStatutoryRuleSetDto,
  VerifyStatutoryRuleSetDto,
} from '../dto/hrms-payroll.dto';
import { HrmsCompensationService } from '../services/hrms-compensation.service';
import { HrmsExpensesBenefitsService } from '../services/hrms-expenses-benefits.service';
import { HrmsPayrollPdfService } from '../services/hrms-payroll-pdf.service';
import { HrmsPayrollRunsService } from '../services/hrms-payroll-runs.service';
import { HrmsStatutoryService } from '../services/hrms-statutory.service';
import { HrmsWorkforceIntegrationService } from '../services/hrms-workforce-integration.service';
import { ReverseRetroAdjustmentDto, SalaryImpactPreviewDto } from '../dto/hrms-part10.dto';

@ApiTags('HRMS Payroll & Compensation')
@Controller('workspaces/:workspaceId/hrms/payroll')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class HrmsPayrollController {
  constructor(
    private readonly statutory: HrmsStatutoryService,
    private readonly compensation: HrmsCompensationService,
    private readonly expenses: HrmsExpensesBenefitsService,
    private readonly runs: HrmsPayrollRunsService,
    private readonly pdf: HrmsPayrollPdfService,
    private readonly integration: HrmsWorkforceIntegrationService,
  ) {}

  private reqMeta(req: Request) {
    return {
      ipAddress: (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || null,
      userAgent: (req.headers['user-agent'] as string) || null,
    };
  }

  // ============================================================================
  // Dashboard, Settings & Statutory Rule Sets
  // ============================================================================

  @Get('dashboard')
  @ApiOperation({ summary: 'Get Payroll & Compensation executive dashboard summary' })
  getDashboard(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('reveal') reveal?: string,
  ) {
    return this.runs.getDashboard(userId, workspaceId, reveal);
  }

  @Get('settings')
  @ApiOperation({ summary: 'Get workspace payroll cycle, cut-off, LOP, and statutory verification readiness' })
  getSettings(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.statutory.getSettings(userId, workspaceId);
  }

  @Put('settings')
  @ApiOperation({ summary: 'Update workspace payroll settings' })
  updateSettings(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdatePayrollSettingsDto,
  ) {
    return this.statutory.updateSettings(userId, workspaceId, dto);
  }

  @Get('statutory-rules')
  @ApiOperation({ summary: 'List configurable jurisdiction statutory rule sets (PF, ESI, PT, TDS, etc.)' })
  listStatutoryRules(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('jurisdiction') jurisdiction?: string,
    @Query('ruleType') ruleType?: string,
    @Query('includeSuperseded') includeSuperseded?: string,
  ) {
    return this.statutory.listStatutoryRules(userId, workspaceId, { jurisdiction, ruleType, includeSuperseded });
  }

  @Post('statutory-rules/seed-india')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Seed configurable Indian statutory starter rule sets in DRAFT state (verification required)' })
  seedIndianStatutoryRules(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.statutory.seedIndianStarterRules(userId, workspaceId);
  }

  @Post('statutory-rules')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create or version a configurable statutory rule set' })
  upsertStatutoryRule(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertStatutoryRuleSetDto,
  ) {
    return this.statutory.upsertStatutoryRule(userId, workspaceId, dto);
  }

  @Post('statutory-rules/:ruleId/verify')
  @ApiOperation({ summary: 'Authorized verification of a statutory rule set for production payroll processing' })
  verifyStatutoryRule(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('ruleId') ruleId: string,
    @Body() dto: VerifyStatutoryRuleSetDto,
  ) {
    return this.statutory.verifyStatutoryRule(userId, workspaceId, ruleId, dto);
  }

  // ============================================================================
  // Salary Components, Restricted Formula Engine & Templates
  // ============================================================================

  @Get('components')
  @ApiOperation({ summary: 'List workspace salary components' })
  listComponents(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.compensation.listComponents(userId, workspaceId);
  }

  @Post('components')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create or update a salary component with validated restricted formula' })
  upsertComponent(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertSalaryComponentDto,
  ) {
    return this.compensation.upsertComponent(userId, workspaceId, dto);
  }

  @Post('formulas/preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Validate and evaluate a restricted payroll formula against sample variables' })
  previewFormula(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: PreviewPayrollFormulaDto,
  ) {
    return this.compensation.previewFormula(userId, workspaceId, dto);
  }

  @Get('templates')
  @ApiOperation({ summary: 'List scoped salary structure templates' })
  listTemplates(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.compensation.listTemplates(userId, workspaceId);
  }

  @Post('templates')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create or update a scoped salary template' })
  upsertTemplate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertSalaryTemplateDto,
  ) {
    return this.compensation.upsertTemplate(userId, workspaceId, dto);
  }

  // ============================================================================
  // Employee Compensation, Revisions, Arrears & Branded Letters
  // ============================================================================

  @Get('compensations')
  @ApiOperation({ summary: 'List employee compensation records (masked by default; audited reveal supported)' })
  listCompensations(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Req() req: Request,
    @Query('search') search?: string,
    @Query('departmentId') departmentId?: string,
    @Query('wageType') wageType?: string,
    @Query('reveal') reveal?: string,
  ) {
    return this.compensation.listEmployeeCompensations(
      userId,
      workspaceId,
      { search, departmentId, wageType, reveal },
      this.reqMeta(req),
    );
  }

  @Get('employees/:employeeId/compensation')
  @ApiOperation({ summary: 'Get effective-dated employee compensation structure, revision history, and arrears' })
  getEmployeeCompensation(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
    @Req() req: Request,
  ) {
    return this.compensation.getEmployeeCompensationDetail(userId, workspaceId, employeeId, this.reqMeta(req));
  }

  @Post('compensations')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Assign or revise employee compensation with automatic retroactive arrears calculation' })
  assignOrReviseCompensation(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: AssignEmployeeCompensationDto,
  ) {
    return this.compensation.assignOrReviseCompensation(userId, workspaceId, dto);
  }

  @Get('employees/:employeeId/compensation-letter/pdf')
  @ApiOperation({ summary: 'Download branded Compensation / Increment Letter PDF' })
  async downloadCompensationLetterPdf(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
    @Req() req: Request,
    @Res() res: Response,
    @Query('compensationId') compensationId?: string,
  ) {
    const file = await this.pdf.generateCompensationLetterPdf(userId, workspaceId, employeeId, compensationId, this.reqMeta(req));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.buffer);
  }

  @Get('employees/:employeeId/salary-statement/pdf')
  @ApiOperation({ summary: 'Download branded multi-period Salary Statement PDF' })
  async downloadSalaryStatementPdf(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
    @Req() req: Request,
    @Res() res: Response,
    @Query('from') fromPeriod?: string,
    @Query('to') toPeriod?: string,
  ) {
    const file = await this.pdf.generateSalaryStatementPdf(userId, workspaceId, employeeId, fromPeriod, toPeriod, this.reqMeta(req));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.buffer);
  }

  // ============================================================================
  // Authorized Payroll Inputs & Payroll Runs
  // ============================================================================

  @Get('inputs')
  @ApiOperation({ summary: 'List authorized payroll inputs for a period (supports non-Attendance workspaces)' })
  listPayrollInputs(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('periodKey') periodKey: string,
  ) {
    return this.runs.listPayrollInputs(userId, workspaceId, periodKey || new Date().toISOString().slice(0, 7));
  }

  @Post('inputs')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bulk upsert authorized payroll inputs (payable days, LOP, hours, overtime, bonuses)' })
  bulkUpsertPayrollInputs(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: BulkUpsertPayrollInputsDto,
  ) {
    return this.runs.bulkUpsertPayrollInputs(userId, workspaceId, dto);
  }

  @Get('runs')
  @ApiOperation({ summary: 'List payroll runs' })
  listRuns(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('periodKey') periodKey?: string,
    @Query('status') status?: string,
    @Query('runType') runType?: string,
  ) {
    return this.runs.listRuns(userId, workspaceId, { periodKey, status, runType });
  }

  @Post('runs')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create and calculate a new payroll run (Regular, Off-cycle, Full & Final, Correction)' })
  createRun(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreatePayrollRunDto,
  ) {
    return this.runs.createRun(userId, workspaceId, dto);
  }

  @Get('runs/:runId')
  @ApiOperation({ summary: 'Get payroll run detail, items, exceptions, adjustments, and bank export batches' })
  getRunDetail(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('runId') runId: string,
    @Query('reveal') reveal?: string,
  ) {
    return this.runs.getRunDetail(userId, workspaceId, runId, reveal);
  }

  @Post('runs/:runId/calculate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Recalculate draft/calculated payroll run' })
  calculateRun(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('runId') runId: string,
  ) {
    return this.runs.calculateRun(userId, workspaceId, runId);
  }

  @Post('runs/:runId/adjustments')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add an employee-level payroll adjustment with mandatory reason' })
  addAdjustment(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('runId') runId: string,
    @Body() dto: AddPayrollAdjustmentDto,
  ) {
    return this.runs.addAdjustment(userId, workspaceId, runId, dto);
  }

  @Post('runs/:runId/items/:runItemId/resolve-exception')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark a non-blocking warning exception as reviewed with resolution note' })
  resolveItemException(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('runId') runId: string,
    @Param('runItemId') runItemId: string,
    @Body() dto: ResolvePayrollExceptionDto,
  ) {
    return this.runs.resolveItemException(userId, workspaceId, runId, runItemId, dto);
  }

  @Post('runs/:runId/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Validate statutory readiness and submit payroll run for approval' })
  submitRun(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('runId') runId: string,
    @Body() dto: PayrollRunActionDto,
  ) {
    return this.runs.submitForApproval(userId, workspaceId, runId, dto);
  }

  @Post('runs/:runId/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve a payroll run (separate HRMS_PAYROLL_APPROVE & maker-checker check)' })
  approveRun(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('runId') runId: string,
    @Body() dto: PayrollRunActionDto,
  ) {
    return this.runs.approveRun(userId, workspaceId, runId, dto);
  }

  @Post('runs/:runId/lock')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Lock an approved payroll run prior to finalization' })
  lockRun(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('runId') runId: string,
  ) {
    return this.runs.lockRun(userId, workspaceId, runId);
  }

  @Get('runs/:runId/attendance-reconciliation')
  @ApiOperation({ summary: 'Get attendance cut-off reconciliation status & open discrepancies for a payroll run' })
  getAttendanceCutoffStatus(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('runId') runId: string,
  ) {
    return this.runs.getAttendanceCutoffStatus(userId, workspaceId, runId);
  }

  @Post('runs/:runId/reconcile-attendance')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Run attendance reconciliation and stamp payroll cut-off readiness' })
  reconcileAttendanceForRun(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('runId') runId: string,
    @Body() body?: { waiveOpenDiscrepancies?: boolean; note?: string },
  ) {
    return this.runs.reconcileAttendanceForRun(userId, workspaceId, runId, body);
  }

  @Get('readiness')
  @ApiOperation({ summary: 'Get unified Payroll & Monthly Attendance Closing Readiness checklist for a period' })
  getPayrollReadiness(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('periodKey') periodKey?: string,
    @Query('departmentId') departmentId?: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.integration.getPayrollReadinessCenter(userId, workspaceId, { periodKey, departmentId, branchId });
  }

  @Post('salary-impact-preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Simulate attendance/LOP/overtime/allowance impact on employee payroll without mutating DB' })
  previewSalaryImpact(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: SalaryImpactPreviewDto,
  ) {
    return this.integration.previewSalaryImpact(userId, workspaceId, dto);
  }

  @Get('retro-adjustments')
  @UseInterceptors(DecimalNumberInterceptor)
  @ApiOperation({ summary: 'List post-finalization attendance retro payroll adjustments' })
  listRetroAdjustments(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('status') status?: string,
  ) {
    return this.runs.listRetroAdjustments(userId, workspaceId, status);
  }

  @Get('retro-adjustments/:adjustmentId/preview')
  @UseInterceptors(DecimalNumberInterceptor)
  @ApiOperation({ summary: 'Preview exact compensation-based monetary valuation of a retro payroll adjustment' })
  previewRetroAdjustment(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('adjustmentId') adjustmentId: string,
  ) {
    return this.runs.previewRetroAdjustmentValuation(userId, workspaceId, adjustmentId);
  }

  @Post('retro-adjustments/:adjustmentId/decide')
  @UseInterceptors(DecimalNumberInterceptor)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve or reject a post-finalization retro payroll adjustment' })
  decideRetroAdjustment(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('adjustmentId') adjustmentId: string,
    @Body() body: { decision: 'APPROVE' | 'REJECT'; note?: string },
  ) {
    return this.runs.decideRetroAdjustment(userId, workspaceId, adjustmentId, body.decision, body.note);
  }

  @Post('retro-adjustments/:adjustmentId/reverse')
  @UseInterceptors(DecimalNumberInterceptor)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reverse a retro payroll adjustment with audit trail and counter-entry if already applied' })
  reverseRetroAdjustment(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('adjustmentId') adjustmentId: string,
    @Body() dto: ReverseRetroAdjustmentDto,
  ) {
    return this.runs.reverseRetroAdjustment(userId, workspaceId, adjustmentId, dto.reason);
  }

  @Post('runs/:runId/finalize')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Idempotently finalize a payroll run, freeze immutable snapshots, and generate payslips' })
  finalizeRun(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('runId') runId: string,
  ) {
    return this.runs.finalizeRun(userId, workspaceId, runId);
  }

  @Post('runs/:runId/reverse')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a negating REVERSAL run for a finalized payroll run without altering immutable snapshots' })
  reverseRun(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('runId') runId: string,
    @Body() dto: ReversePayrollRunDto,
  ) {
    return this.runs.reverseRun(userId, workspaceId, runId, dto);
  }

  @Post('runs/:runId/publish-payslips')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Publish finalized payslips to employees' })
  publishPayslips(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('runId') runId: string,
  ) {
    return this.runs.publishRunPayslips(userId, workspaceId, runId);
  }

  @Get('runs/:runId/reports/:reportType')
  @ApiOperation({ summary: 'Get payroll register, department costs, deductions, reimbursements, or variance report (json/csv/xlsx)' })
  async getRunReport(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('runId') runId: string,
    @Param('reportType') reportType: 'register' | 'department-costs' | 'deductions' | 'reimbursements' | 'variance',
    @Res() res: Response,
    @Query('format') format: 'json' | 'csv' | 'xlsx' = 'json',
  ) {
    const out: any = await this.runs.getRunReport(userId, workspaceId, runId, reportType, format);
    if ((format === 'csv' || format === 'xlsx') && out?.buffer) {
      res.setHeader('Content-Type', out.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
      res.send(out.buffer);
      return;
    }
    res.json(out);
  }

  @Post('runs/:runId/bank-export')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Export formula-safe Bank Transfer Advice CSV for manual bank upload (no live payment initiated)' })
  async exportBankTransferAdvice(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('runId') runId: string,
    @Res() res: Response,
  ) {
    const file = await this.runs.exportBankTransferAdvice(userId, workspaceId, runId);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('X-Bank-Batch-Number', file.batchNumber);
    res.send(file.buffer);
  }

  @Post('runs/:runId/reconcile-payments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record manual bank UTR payment reconciliation against finalized payroll items' })
  reconcilePayments(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('runId') runId: string,
    @Body() dto: ReconcileDisbursementsDto,
  ) {
    return this.runs.reconcileDisbursements(userId, workspaceId, runId, dto);
  }

  // ============================================================================
  // Payslips Vault & Branded PDF Downloads
  // ============================================================================

  @Get('payslips')
  @ApiOperation({ summary: 'List own published payslips (self-service) or workspace payslips (authorized payroll roles)' })
  listPayslips(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('employeeId') employeeId?: string,
    @Query('periodKey') periodKey?: string,
    @Query('mineOnly') mineOnly?: string,
  ) {
    return this.runs.listPayslips(userId, workspaceId, { employeeId, periodKey, mineOnly });
  }

  @Get('payslips/:payslipId')
  @ApiOperation({ summary: 'Inspect immutable payslip snapshot and download/access history' })
  getPayslipDetail(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('payslipId') payslipId: string,
    @Req() req: Request,
  ) {
    return this.runs.getPayslipDetail(userId, workspaceId, payslipId, this.reqMeta(req));
  }

  @Get('payslips/:payslipId/pdf')
  @ApiOperation({ summary: 'Download branded Payslip PDF from immutable finalized snapshot' })
  async downloadPayslipPdf(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('payslipId') payslipId: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const file = await this.pdf.generatePayslipPdf(userId, workspaceId, payslipId, this.reqMeta(req));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.buffer);
  }

  // ============================================================================
  // Expenses, Reimbursements, Salary Advances, Loans & Benefits
  // ============================================================================

  @Get('expense-categories')
  @ApiOperation({ summary: 'List expense categories and claim eligibility limits' })
  listExpenseCategories(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.expenses.listExpenseCategories(userId, workspaceId);
  }

  @Post('expense-categories')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create or update an expense category' })
  upsertExpenseCategory(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertExpenseCategoryDto,
  ) {
    return this.expenses.upsertExpenseCategory(userId, workspaceId, dto);
  }

  @Get('expenses')
  @ApiOperation({ summary: 'List employee expense claims in scope' })
  listExpenseClaims(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('status') status?: string,
    @Query('employeeId') employeeId?: string,
    @Query('mineOnly') mineOnly?: string,
  ) {
    return this.expenses.listExpenseClaims(userId, workspaceId, { status, employeeId, mineOnly });
  }

  @Post('expenses')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('receipt', { limits: { fileSize: 10 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Submit an employee expense claim (with optional receipt upload)' })
  createExpenseClaim(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateExpenseClaimDto,
    @UploadedFile() receipt?: { originalname: string; mimetype: string; buffer: Buffer; size: number },
  ) {
    return this.expenses.createExpenseClaim(userId, workspaceId, dto, receipt);
  }

  @Post('expenses/:claimId/decide')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve or reject an expense claim' })
  decideExpenseClaim(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('claimId') claimId: string,
    @Body() dto: DecideExpenseOrLoanDto,
  ) {
    return this.expenses.decideExpenseClaim(userId, workspaceId, claimId, dto);
  }

  @Get('loans')
  @ApiOperation({ summary: 'List salary advances, employee loans, and repayment schedules' })
  listLoans(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('employeeId') employeeId?: string,
    @Query('status') status?: string,
  ) {
    return this.expenses.listLoans(userId, workspaceId, { employeeId, status });
  }

  @Post('loans')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Request a salary advance or employee loan with amortization schedule preview' })
  createLoanOrAdvance(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateLoanAdvanceDto,
  ) {
    return this.expenses.createLoanOrAdvance(userId, workspaceId, dto);
  }

  @Post('loans/:loanId/decide')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve or reject a salary advance or employee loan' })
  decideLoanOrAdvance(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('loanId') loanId: string,
    @Body() dto: DecideExpenseOrLoanDto,
  ) {
    return this.expenses.decideLoanOrAdvance(userId, workspaceId, loanId, dto);
  }

  @Get('benefits')
  @ApiOperation({ summary: 'List workspace benefit plans and employee enrollments' })
  listBenefits(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.expenses.listBenefits(userId, workspaceId);
  }

  @Post('benefits/plans')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create or update a benefit / insurance plan' })
  upsertBenefitPlan(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertBenefitPlanDto,
  ) {
    return this.expenses.upsertBenefitPlan(userId, workspaceId, dto);
  }

  @Post('benefits/enrollments')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Enroll or update an employee in a benefit plan (with eligibility verification)' })
  enrollEmployeeBenefit(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: EnrollEmployeeBenefitDto,
  ) {
    return this.expenses.enrollEmployeeBenefit(userId, workspaceId, dto);
  }
}
