import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateProfileCorrectionDto {
  @ApiProperty({ enum: ['EMPLOYMENT', 'PERSONAL', 'BANK', 'CONFIDENTIAL', 'TAX'] })
  @IsIn(['EMPLOYMENT', 'PERSONAL', 'BANK', 'CONFIDENTIAL', 'TAX'])
  section!: 'EMPLOYMENT' | 'PERSONAL' | 'BANK' | 'CONFIDENTIAL' | 'TAX';

  @ApiProperty({ description: 'Requested field key/value changes' })
  @IsObject()
  requestedChanges!: Record<string, unknown>;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  employeeId?: string;
}

export class DecideProfileCorrectionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'])
  decision!: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(1000)
  reviewNotes?: string;
}

export class UpsertTaxDeclarationDto {
  @ApiProperty({ example: '2026-27' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  fiscalYear!: string;

  @ApiProperty({ enum: ['NEW_REGIME', 'OLD_REGIME'] })
  @IsIn(['NEW_REGIME', 'OLD_REGIME'])
  taxRegime!: 'NEW_REGIME' | 'OLD_REGIME';

  @ApiProperty({ description: 'Section-wise investment declarations (e.g. sec80c, sec80d, hraRentPaid, homeLoanInterest)' })
  @IsObject()
  declarationsJson!: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsNumber()
  @Min(0)
  @IsOptional()
  totalDeclaredAmount?: number;

  @ApiPropertyOptional({ default: true })
  @IsBoolean()
  @IsOptional()
  submitNow?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  employeeId?: string;
}

export class VerifyTaxDeclarationDto {
  @ApiProperty({ enum: ['VERIFIED', 'REJECTED'] })
  @IsIn(['VERIFIED', 'REJECTED'])
  status!: 'VERIFIED' | 'REJECTED';

  @ApiPropertyOptional()
  @IsNumber()
  @Min(0)
  @IsOptional()
  verifiedAmount?: number;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(1000)
  reviewerNotes?: string;
}

export class CreateTeamTransferRequestDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  employeeId!: string;

  @ApiPropertyOptional() @IsString() @IsOptional() targetDepartmentId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() targetBranchId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() targetTeamId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() targetDesignationId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() targetManagerEmployeeId?: string | null;

  @ApiProperty()
  @IsDateString()
  effectiveDate!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}

export class DecideTeamTransferDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'])
  decision!: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(1000)
  decisionNotes?: string;
}

export class UpsertCustomFormDto {
  @ApiPropertyOptional() @IsString() @IsOptional() id?: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(40) code!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(160) title!: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(600) description?: string;
  @ApiPropertyOptional({ enum: ['ONBOARDING', 'EXIT', 'SURVEY', 'DECLARATION', 'GENERAL'] })
  @IsIn(['ONBOARDING', 'EXIT', 'SURVEY', 'DECLARATION', 'GENERAL'])
  @IsOptional()
  formType?: string;

  @ApiProperty({ type: [Object] })
  @IsArray()
  fieldsJson!: Array<Record<string, unknown>>;

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  targetDepartmentIds?: string[];

  @ApiPropertyOptional() @IsBoolean() @IsOptional() isMandatory?: boolean;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isActive?: boolean;
}

export class SubmitCustomFormDto {
  @ApiProperty()
  @IsObject()
  responsesJson!: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  employeeId?: string;
}

export class UpsertPolicyExceptionDto {
  @ApiPropertyOptional() @IsString() @IsOptional() id?: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(40) code!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(160) title!: string;
  @ApiProperty({ enum: ['LEAVE', 'ATTENDANCE', 'SHIFT', 'PROBATION', 'EXPENSE', 'NOTICE_PERIOD', 'DOCUMENT', 'CUSTOM'] })
  @IsIn(['LEAVE', 'ATTENDANCE', 'SHIFT', 'PROBATION', 'EXPENSE', 'NOTICE_PERIOD', 'DOCUMENT', 'CUSTOM'])
  policyArea!: string;

  @ApiProperty({ enum: ['DEPARTMENT', 'EMPLOYEE'] })
  @IsIn(['DEPARTMENT', 'EMPLOYEE'])
  scopeType!: 'DEPARTMENT' | 'EMPLOYEE';

  @ApiPropertyOptional() @IsString() @IsOptional() departmentId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() employeeId?: string | null;
  @ApiProperty() @IsObject() overrideRulesJson!: Record<string, unknown>;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(600) reason!: string;
  @ApiProperty() @IsDateString() effectiveFrom!: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() effectiveTo?: string | null;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'EXPIRED', 'REVOKED'] })
  @IsIn(['ACTIVE', 'EXPIRED', 'REVOKED'])
  @IsOptional()
  status?: string;
}

export const HRMS_REPORT_DATASETS = [
  'WORKFORCE_ROSTER',
  'TURNOVER_RETENTION',
  'LEAVE_UTILIZATION',
  'ATTENDANCE_OVERTIME',
  'PAYROLL_COST_SUMMARY',
  'EXPENSE_ANALYSIS',
  'RECRUITMENT_FUNNEL',
  'ONBOARDING_PROBATION',
  'PERFORMANCE_LEARNING',
] as const;
export type HrmsReportDataset = (typeof HRMS_REPORT_DATASETS)[number];

export class RunHrmsCustomReportDto {
  @ApiProperty({ enum: HRMS_REPORT_DATASETS })
  @IsIn(HRMS_REPORT_DATASETS)
  dataset!: HrmsReportDataset;

  @ApiPropertyOptional() @IsDateString() @IsOptional() from?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() to?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() departmentId?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() branchId?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() employmentType?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() status?: string;
  @ApiPropertyOptional({ type: [String] }) @IsArray() @IsString({ each: true }) @IsOptional() columns?: string[];
  @ApiPropertyOptional() @IsInt() @Min(1) @Max(500) @IsOptional() limit?: number;
}

export class RetryHrmsDeliveryDto {
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(300) reason?: string;
}
