import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

// ============================================================================
// Payroll Settings & Statutory Configuration DTOs
// ============================================================================

export class UpdatePayrollSettingsDto {
  @ApiPropertyOptional() @IsOptional() @IsString() currency?: string;
  @ApiPropertyOptional({ enum: ['MONTHLY', 'BI_WEEKLY', 'WEEKLY'] })
  @IsOptional()
  @IsIn(['MONTHLY', 'BI_WEEKLY', 'WEEKLY'])
  cycleFrequency?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(28) payPeriodStartDay?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(31) attendanceCutoffDay?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(31) payDayOfMonth?: number;
  @ApiPropertyOptional({ enum: ['CALENDAR_DAYS', 'WORKING_DAYS', 'FIXED_30_DAYS'] })
  @IsOptional()
  @IsIn(['CALENDAR_DAYS', 'WORKING_DAYS', 'FIXED_30_DAYS'])
  lopDayBasis?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(1) @Max(31) standardWorkingDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(1) @Max(24) standardDailyHours?: number;
  @ApiPropertyOptional({ enum: ['NEAREST_UNIT', 'TWO_DECIMALS', 'CEIL_UNIT'] })
  @IsOptional()
  @IsIn(['NEAREST_UNIT', 'TWO_DECIMALS', 'CEIL_UNIT'])
  roundingMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(12) fiscalYearStartMonth?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() jurisdiction?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() statutoryEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requireStatutoryVerification?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requireSeparateApprover?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(100) varianceAlertThresholdPct?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(1) @Max(5) weekendOvertimeMultiplier?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(1) @Max(5) holidayOvertimeMultiplier?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(1) @Max(5) nightOvertimeMultiplier?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() overtimePayWithCompOffAllowed?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() autoPublishPayslipsOnFinalize?: boolean;
  @ApiPropertyOptional({ enum: ['CSV_GENERIC', 'INDIA_NEFT', 'ACH_BATCH'] })
  @IsOptional()
  @IsIn(['CSV_GENERIC', 'INDIA_NEFT', 'ACH_BATCH'])
  bankExportFormat?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() approvalWorkflowId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsObject() approvalChainConfig?: Record<string, unknown> | null;
}

export class UpsertStatutoryRuleSetDto {
  @ApiPropertyOptional() @IsOptional() @IsString() id?: string;
  @ApiProperty() @IsString() jurisdiction!: string;
  @ApiProperty({ enum: ['PF', 'ESI', 'PT', 'TDS', 'LWF', 'SOCIAL_SECURITY', 'CUSTOM_STATUTORY'] })
  @IsIn(['PF', 'ESI', 'PT', 'TDS', 'LWF', 'SOCIAL_SECURITY', 'CUSTOM_STATUTORY'])
  ruleType!: string;
  @ApiProperty() @IsString() code!: string;
  @ApiProperty() @IsString() name!: string;
  @ApiProperty() @IsDateString() effectiveFrom!: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveTo?: string | null;
  @ApiProperty() @IsObject() config!: Record<string, unknown>;
}

export class VerifyStatutoryRuleSetDto {
  @ApiProperty() @IsString() @MinLength(3) verificationNotes!: string;
}

// ============================================================================
// Salary Components, Templates, Employee Compensation & Revisions DTOs
// ============================================================================

export class UpsertSalaryComponentDto {
  @ApiPropertyOptional() @IsOptional() @IsString() id?: string;
  @ApiProperty() @IsString() code!: string;
  @ApiProperty() @IsString() name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiProperty({ enum: ['EARNING', 'DEDUCTION', 'EMPLOYER_CONTRIBUTION', 'REIMBURSEMENT', 'BENEFIT'] })
  @IsIn(['EARNING', 'DEDUCTION', 'EMPLOYER_CONTRIBUTION', 'REIMBURSEMENT', 'BENEFIT'])
  componentType!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() subCategory?: string;
  @ApiPropertyOptional({ enum: ['FIXED', 'VARIABLE'] }) @IsOptional() @IsIn(['FIXED', 'VARIABLE']) payNature?: string;
  @ApiProperty({
    enum: ['FLAT_AMOUNT', 'PERCENT_OF_CTC', 'PERCENT_OF_BASIC', 'PERCENT_OF_GROSS', 'FORMULA', 'HOURLY_RATE', 'DAILY_RATE', 'STATUTORY_RULE'],
  })
  @IsIn(['FLAT_AMOUNT', 'PERCENT_OF_CTC', 'PERCENT_OF_BASIC', 'PERCENT_OF_GROSS', 'FORMULA', 'HOURLY_RATE', 'DAILY_RATE', 'STATUTORY_RULE'])
  calcMethod!: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() defaultValue?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() formulaExpression?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isTaxable?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPfWageEligible?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isEsiWageEligible?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPtWageEligible?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isProratedOnLop?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() includeInCtc?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() includeInGross?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() includeInNet?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() showOnPayslip?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() payslipOrder?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class PreviewPayrollFormulaDto {
  @ApiProperty() @IsString() formulaExpression!: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() sampleVariables?: Record<string, number>;
}

export class TemplateComponentLineDto {
  @ApiPropertyOptional() @IsOptional() @IsString() componentId?: string;
  @ApiProperty() @IsString() code!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() componentType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() subCategory?: string;
  @ApiProperty() @IsString() calcMethod!: string;
  @ApiProperty() @IsNumber() value!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() formulaExpression?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isMandatory?: boolean;
}

export class UpsertSalaryTemplateDto {
  @ApiPropertyOptional() @IsOptional() @IsString() id?: string;
  @ApiProperty() @IsString() code!: string;
  @ApiProperty() @IsString() name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiPropertyOptional({ enum: ['MONTHLY', 'HOURLY', 'DAILY'] }) @IsOptional() @IsIn(['MONTHLY', 'HOURLY', 'DAILY']) wageType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() currency?: string;
  @ApiProperty({ enum: ['WORKSPACE', 'DESIGNATION', 'JOB_GRADE', 'DEPARTMENT', 'EMPLOYMENT_TYPE', 'EMPLOYEE'] })
  @IsIn(['WORKSPACE', 'DESIGNATION', 'JOB_GRADE', 'DEPARTMENT', 'EMPLOYMENT_TYPE', 'EMPLOYEE'])
  scopeType!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() designationId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() jobGradeId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() departmentId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() employmentType?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() employeeId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() priority?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() defaultAnnualCtc?: number | null;
  @ApiProperty({ type: [TemplateComponentLineDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TemplateComponentLineDto)
  components!: TemplateComponentLineDto[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class AssignEmployeeCompensationDto {
  @ApiProperty() @IsString() employeeId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() templateId?: string | null;
  @ApiProperty({ enum: ['MONTHLY', 'HOURLY', 'DAILY'] }) @IsIn(['MONTHLY', 'HOURLY', 'DAILY']) wageType!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() currency?: string;
  @ApiProperty() @IsNumber() @Min(0) annualCtc!: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) monthlyGross?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) variableAnnualTarget?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) hourlyRate?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) dailyRate?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(1) @Max(5) overtimeHourlyMultiplier?: number;
  @ApiPropertyOptional({ enum: ['NEW', 'OLD', 'CUSTOM'] }) @IsOptional() @IsIn(['NEW', 'OLD', 'CUSTOM']) taxRegime?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() statutoryConfig?: Record<string, unknown>;
  @ApiPropertyOptional({ type: [TemplateComponentLineDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TemplateComponentLineDto)
  components?: TemplateComponentLineDto[];
  @ApiProperty() @IsDateString() effectiveFrom!: string;
  @ApiPropertyOptional({ enum: ['INITIAL', 'INCREMENT', 'PROMOTION', 'MARKET_CORRECTION', 'RESTRUCTURE', 'ADJUSTMENT'] })
  @IsOptional()
  @IsIn(['INITIAL', 'INCREMENT', 'PROMOTION', 'MARKET_CORRECTION', 'RESTRUCTURE', 'ADJUSTMENT'])
  revisionType?: string;
  @ApiProperty() @IsString() @MinLength(3) revisionReason!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() computeArrears?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() submitForApproval?: boolean;
}

// ============================================================================
// Payroll Inputs, Runs, Adjustments & Reconciliation DTOs
// ============================================================================

export class PayrollInputItemDto {
  @ApiProperty() @IsString() employeeId!: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(31) payableDays?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(31) lopDays?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) paidHours?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) overtimeHours?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) incentiveAmount?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) bonusAmount?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) adhocEarnings?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) adhocDeductions?: number;
  @ApiPropertyOptional() @IsOptional() @IsObject() componentOverrides?: Record<string, number> | null;
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
}

export class BulkUpsertPayrollInputsDto {
  @ApiProperty({ example: '2026-12' }) @IsString() periodKey!: string;
  @ApiPropertyOptional({ enum: ['MANUAL', 'CSV_IMPORT'] }) @IsOptional() @IsIn(['MANUAL', 'CSV_IMPORT']) source?: string;
  @ApiProperty({ type: [PayrollInputItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PayrollInputItemDto)
  items!: PayrollInputItemDto[];
}

export class CreatePayrollRunDto {
  @ApiProperty({ example: '2026-12' }) @IsString() periodKey!: string;
  @ApiPropertyOptional({ enum: ['REGULAR', 'OFF_CYCLE', 'FULL_AND_FINAL', 'CORRECTION'] })
  @IsOptional()
  @IsIn(['REGULAR', 'OFF_CYCLE', 'FULL_AND_FINAL', 'CORRECTION'])
  runType?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodStart?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodEnd?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() cutoffDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() payDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() legalEntityId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() branchId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() departmentId?: string | null;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) employeeIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() correctsRunId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() idempotencyKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
}

export class AddPayrollAdjustmentDto {
  @ApiProperty() @IsString() employeeId!: string;
  @ApiProperty({ enum: ['EARNING', 'DEDUCTION', 'REIMBURSEMENT', 'LOP_DAYS_OVERRIDE', 'TAX_OVERRIDE', 'NOTICE_PAY', 'SEVERANCE'] })
  @IsIn(['EARNING', 'DEDUCTION', 'REIMBURSEMENT', 'LOP_DAYS_OVERRIDE', 'TAX_OVERRIDE', 'NOTICE_PAY', 'SEVERANCE'])
  adjustmentType!: string;
  @ApiProperty() @IsString() @MinLength(2) label!: string;
  @ApiProperty() @IsNumber() amount!: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isTaxable?: boolean;
  @ApiProperty() @IsString() @MinLength(3) reason!: string;
}

export class ResolvePayrollExceptionDto {
  @ApiProperty() @IsString() @MinLength(3) note!: string;
}

export class PayrollRunActionDto {
  @ApiPropertyOptional() @IsOptional() @IsString() comment?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() idempotencyKey?: string;
}

export class ReversePayrollRunDto {
  @ApiProperty() @IsString() @MinLength(5) @MaxLength(500) reason!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) idempotencyKey?: string;
}

export class DecidePayrollReversalDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT'] })
  @IsIn(['APPROVE', 'REJECT'])
  decision!: 'APPROVE' | 'REJECT';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(128) expectedSnapshotHash?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) idempotencyKey?: string;
}

export class CreateRetroAdjustmentDto {
  @ApiProperty() @IsString() employeeId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() sourceRunId?: string;
  @ApiProperty({ example: '2026-11' })
  @IsString()
  @Matches(/^\d{4}-\d{2}$/, { message: 'sourcePeriodKey must follow YYYY-MM format.' })
  sourcePeriodKey!: string;
  @ApiProperty({ example: '2026-12' })
  @IsString()
  @Matches(/^\d{4}-\d{2}$/, { message: 'targetPeriodKey must follow YYYY-MM format.' })
  targetPeriodKey!: string;
  @ApiPropertyOptional({
    enum: [
      'ATTENDANCE_CHANGE',
      'LEAVE_CHANGE',
      'OVERTIME_CHANGE',
      'ALLOWANCE_CHANGE',
      'SALARY_REVISION',
      'MANUAL_CORRECTION',
    ],
  })
  @IsOptional()
  @IsIn([
    'ATTENDANCE_CHANGE',
    'LEAVE_CHANGE',
    'OVERTIME_CHANGE',
    'ALLOWANCE_CHANGE',
    'SALARY_REVISION',
    'MANUAL_CORRECTION',
  ])
  deltaCategory?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() deltaPayableDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() deltaLopDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() deltaOvertimeHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() deltaAmount?: number;
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(500) reason!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) idempotencyKey?: string;
}

export class UpdatePendingRetroAdjustmentDto {
  @ApiPropertyOptional() @IsOptional() @IsNumber() deltaPayableDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() deltaLopDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() deltaOvertimeHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() deltaAmount?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(3) @MaxLength(500) reason?: string;
}

export class DecideRetroAdjustmentDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT'] })
  @IsIn(['APPROVE', 'REJECT'])
  decision!: 'APPROVE' | 'REJECT';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() expectedDeltaAmount?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() expectedDeltaPayableDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(128) expectedReviewHash?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) idempotencyKey?: string;
}

export class ReconcileDisbursementLineDto {
  @ApiProperty() @IsString() runItemId!: string;
  @ApiProperty({ enum: ['PAID_RECONCILED', 'FAILED', 'HELD'] })
  @IsIn(['PAID_RECONCILED', 'FAILED', 'HELD'])
  disbursementStatus!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() paymentReference?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() paidAt?: string;
}

export class ReconcileDisbursementsDto {
  @ApiProperty({ type: [ReconcileDisbursementLineDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReconcileDisbursementLineDto)
  items!: ReconcileDisbursementLineDto[];
}

// ============================================================================
// Expenses, Loans/Advances & Benefits DTOs
// ============================================================================

export class UpsertExpenseCategoryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() id?: string;
  @ApiProperty() @IsString() code!: string;
  @ApiProperty() @IsString() name!: string;
  @ApiPropertyOptional({ enum: ['TRAVEL', 'MEALS', 'ACCOMMODATION', 'EQUIPMENT', 'COMMUNICATION', 'MEDICAL', 'MILEAGE', 'OTHER'] })
  @IsOptional()
  @IsIn(['TRAVEL', 'MEALS', 'ACCOMMODATION', 'EQUIPMENT', 'COMMUNICATION', 'MEDICAL', 'MILEAGE', 'OTHER'])
  categoryType?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) perClaimLimit?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) monthlyLimit?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requiresReceipt?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) receiptRequiredAbove?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isTaxExempt?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsObject() approvalChainConfig?: Record<string, unknown> | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreateExpenseClaimDto {
  @ApiPropertyOptional() @IsOptional() @IsString() employeeId?: string;
  @ApiProperty() @IsString() categoryId!: string;
  @ApiProperty() @IsString() @MinLength(2) title!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiProperty() @IsDateString() expenseDate!: string;
  @ApiProperty() @IsNumber() @Min(0.01) amount!: number;
  @ApiPropertyOptional({ enum: ['PAYROLL', 'DIRECT_REIMBURSEMENT'] })
  @IsOptional()
  @IsIn(['PAYROLL', 'DIRECT_REIMBURSEMENT'])
  payoutMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) idempotencyKey?: string;
}

export class UpdatePendingExpenseClaimDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(2) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0.01) amount?: number;
  @ApiPropertyOptional({ enum: ['PAYROLL', 'DIRECT_REIMBURSEMENT'] })
  @IsOptional()
  @IsIn(['PAYROLL', 'DIRECT_REIMBURSEMENT'])
  payoutMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) idempotencyKey?: string;
}

export class DecideExpenseOrLoanDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) approvedAmount?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) expectedAmount?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(128) expectedReviewHash?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) idempotencyKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() comment?: string;
}

export class WithdrawHrRequestDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class CreateLoanAdvanceDto {
  @ApiPropertyOptional() @IsOptional() @IsString() employeeId?: string;
  @ApiProperty({ enum: ['SALARY_ADVANCE', 'EMPLOYEE_LOAN'] })
  @IsIn(['SALARY_ADVANCE', 'EMPLOYEE_LOAN'])
  loanType!: string;
  @ApiProperty() @IsString() @MinLength(2) title!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
  @ApiProperty() @IsNumber() @Min(1) principalAmount!: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(50) interestRateAnnualPct?: number;
  @ApiPropertyOptional({ enum: ['ZERO', 'SIMPLE', 'REDUCING_BALANCE'] })
  @IsOptional()
  @IsIn(['ZERO', 'SIMPLE', 'REDUCING_BALANCE'])
  interestMethod?: string;
  @ApiProperty() @IsInt() @Min(1) @Max(120) installmentCount!: number;
  @ApiProperty({ example: '2026-12' }) @IsString() repaymentStartPeriod!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) idempotencyKey?: string;
}

export class UpsertBenefitPlanDto {
  @ApiPropertyOptional() @IsOptional() @IsString() id?: string;
  @ApiProperty() @IsString() code!: string;
  @ApiProperty() @IsString() name!: string;
  @ApiPropertyOptional({ enum: ['HEALTH_INSURANCE', 'LIFE_INSURANCE', 'ACCIDENT_INSURANCE', 'MEAL_ALLOWANCE', 'WELLNESS', 'RETIREMENT', 'EDUCATION', 'OTHER'] })
  @IsOptional()
  @IsIn(['HEALTH_INSURANCE', 'LIFE_INSURANCE', 'ACCIDENT_INSURANCE', 'MEAL_ALLOWANCE', 'WELLNESS', 'RETIREMENT', 'EDUCATION', 'OTHER'])
  benefitType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() providerName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) employerMonthlyCost?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) employeeMonthlyDeduction?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) coverageAmount?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isTaxableBenefit?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsObject() eligibilityRules?: Record<string, unknown> | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class EnrollEmployeeBenefitDto {
  @ApiProperty() @IsString() employeeId!: string;
  @ApiProperty() @IsString() benefitPlanId!: string;
  @ApiPropertyOptional({ enum: ['ELIGIBLE', 'ENROLLED', 'WAIVED', 'ENDED'] })
  @IsOptional()
  @IsIn(['ELIGIBLE', 'ENROLLED', 'WAIVED', 'ENDED'])
  status?: string;
  @ApiProperty() @IsDateString() effectiveFrom!: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveTo?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) employerMonthlyAmount?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) employeeMonthlyDeduction?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() policyMemberNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsArray() dependents?: Array<Record<string, unknown>>;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) idempotencyKey?: string;
}

export class DecideBenefitEnrollmentDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) idempotencyKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) comment?: string;
}
