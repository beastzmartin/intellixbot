import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class ManualSessionSegmentDto {
  @ApiProperty({ enum: ['WORK', 'BREAK', 'REMOTE', 'FIELD'] })
  @IsIn(['WORK', 'BREAK', 'REMOTE', 'FIELD'])
  sessionType!: 'WORK' | 'BREAK' | 'REMOTE' | 'FIELD';

  @ApiProperty()
  @IsDateString()
  startedAt!: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  endedAt?: string | null;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isPaidBreak?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  breakCategory?: string;

  @ApiPropertyOptional({ enum: ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'] })
  @IsIn(['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'])
  @IsOptional()
  workMode?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string;
}

export class PreviewManualAttendanceDto {
  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  userId?: string;

  @ApiProperty({ example: '2026-12-01' })
  @IsString()
  @IsNotEmpty()
  date!: string;

  @ApiPropertyOptional({ enum: ['PRESENT', 'LATE', 'HALF_DAY', 'ABSENT', 'ON_LEAVE', 'HOLIDAY', 'WEEKLY_OFF', 'REMOTE', 'ON_DUTY'] })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  checkInAt?: string | null;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  checkOutAt?: string | null;

  @ApiPropertyOptional()
  @IsIn(['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'])
  @IsOptional()
  workMode?: string;

  @ApiPropertyOptional({ type: [ManualSessionSegmentDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ManualSessionSegmentDto)
  @IsOptional()
  sessions?: ManualSessionSegmentDto[];

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  notes?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  submitForApproval?: boolean;
}

export class SubmitManualAttendanceV3Dto extends PreviewManualAttendanceDto {
  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  evidenceUrls?: string[];

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  attachmentAssetId?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  allowRetroAdjustment?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(120)
  @IsOptional()
  idempotencyKey?: string;
}

export const BULK_ACTION_TYPES = [
  'CREATE_MISSING',
  'CORRECT_PUNCHES',
  'ADD_PUNCHES',
  'RESOLVE_DISCREPANCIES',
  'SUBMIT_REGULARIZATION',
  'APPROVE_RECORDS',
  'UPDATE_WORK_MODE',
  'APPLY_ADJUSTMENTS',
] as const;

export class BulkOperationItemDto {
  @ApiProperty()
  @IsUUID()
  employeeId!: string;

  @ApiProperty({ example: '2026-12-01' })
  @IsString()
  date!: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  status?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  checkInAt?: string | null;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  checkOutAt?: string | null;

  @ApiPropertyOptional()
  @IsIn(['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'])
  @IsOptional()
  workMode?: string;

  @ApiPropertyOptional()
  @IsInt()
  @Min(0)
  @Max(480)
  @IsOptional()
  breakMinutes?: number;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string;
}

export class BulkAttendanceOperationDto {
  @ApiProperty({ enum: BULK_ACTION_TYPES })
  @IsIn(BULK_ACTION_TYPES)
  actionType!: (typeof BULK_ACTION_TYPES)[number];

  @ApiPropertyOptional({ enum: ['ALL_OR_NOTHING', 'PARTIAL_SUCCESS'] })
  @IsIn(['ALL_OR_NOTHING', 'PARTIAL_SUCCESS'])
  @IsOptional()
  processingMode?: 'ALL_OR_NOTHING' | 'PARTIAL_SUCCESS';

  @ApiPropertyOptional({ type: [BulkOperationItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BulkOperationItemDto)
  @IsOptional()
  items?: BulkOperationItemDto[];

  // Filter-driven target generation when items omitted
  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsUUID('4', { each: true })
  @IsOptional()
  employeeIds?: string[];

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  departmentId?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  branchId?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  teamId?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  shiftId?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  policyId?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  dates?: string[];

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  fromDate?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  toDate?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  defaultStatus?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  defaultCheckInTime?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  defaultCheckOutTime?: string;

  @ApiPropertyOptional()
  @IsIn(['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'])
  @IsOptional()
  defaultWorkMode?: string;

  @ApiProperty()
  @IsString()
  @MinLengthIfNotEmpty()
  reason!: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(120)
  @IsOptional()
  idempotencyKey?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  submitForApproval?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  allowRetroAdjustment?: boolean;
}

function MinLengthIfNotEmpty() {
  return IsNotEmpty();
}

export const IMPORT_CONFLICT_STRATEGIES = [
  'SKIP',
  'CREATE_MISSING',
  'APPEND_PUNCHES',
  'SUBMIT_CORRECTION',
  'REPLACE_DERIVED',
  'ROUTE_REVIEW',
] as const;

export class ImportAttendanceRequestDto {
  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  batchId?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(200)
  @IsOptional()
  fileName?: string;

  @ApiPropertyOptional({ enum: ['CSV', 'XLSX'] })
  @IsIn(['CSV', 'XLSX'])
  @IsOptional()
  fileType?: 'CSV' | 'XLSX';

  @ApiPropertyOptional({ description: 'Raw CSV UTF-8 text or base64 content' })
  @IsString()
  @IsOptional()
  csvContent?: string;

  @ApiPropertyOptional({ description: 'Base64 encoded XLSX/CSV file buffer' })
  @IsString()
  @IsOptional()
  fileBase64?: string;

  @ApiPropertyOptional({ description: 'Pre-parsed rows when UI maps/edits directly' })
  @IsArray()
  @IsOptional()
  rows?: Array<Record<string, unknown>>;

  @ApiPropertyOptional()
  @IsObject()
  @IsOptional()
  columnMapping?: Record<string, string>;

  @ApiPropertyOptional({ enum: IMPORT_CONFLICT_STRATEGIES })
  @IsIn(IMPORT_CONFLICT_STRATEGIES)
  @IsOptional()
  conflictStrategy?: (typeof IMPORT_CONFLICT_STRATEGIES)[number];

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  templateId?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  allowDuplicateReimport?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  submitForApproval?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(500)
  @IsOptional()
  reason?: string;
}

export class UpsertImportTemplateDto {
  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  id?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ enum: ['CSV', 'XLSX', 'BOTH'] })
  @IsIn(['CSV', 'XLSX', 'BOTH'])
  @IsOptional()
  fileType?: 'CSV' | 'XLSX' | 'BOTH';

  @ApiProperty()
  @IsObject()
  columnMapping!: Record<string, string>;

  @ApiPropertyOptional({ enum: IMPORT_CONFLICT_STRATEGIES })
  @IsIn(IMPORT_CONFLICT_STRATEGIES)
  @IsOptional()
  conflictStrategy?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isDefault?: boolean;
}

export class ResolveMissingPunchDto {
  @ApiProperty({ enum: ['APPLY_FIX', 'REQUEST_CLARIFICATION', 'SUBMIT_REGULARIZATION'] })
  @IsIn(['APPLY_FIX', 'REQUEST_CLARIFICATION', 'SUBMIT_REGULARIZATION'])
  action!: 'APPLY_FIX' | 'REQUEST_CLARIFICATION' | 'SUBMIT_REGULARIZATION';

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  checkInAt?: string | null;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  checkOutAt?: string | null;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  closeBreakAt?: string | null;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  workMode?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  note!: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  submitForApproval?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(120)
  @IsOptional()
  idempotencyKey?: string;
}

export class CreateAttendanceDisputeDto {
  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  attendanceRecordId?: string;

  @ApiProperty({ example: '2026-12-01' })
  @IsString()
  @IsNotEmpty()
  date!: string;

  @ApiProperty({
    enum: [
      'MISSING_PUNCH',
      'WRONG_TIMESTAMP',
      'SHIFT_MISMATCH',
      'LEAVE_OVERLAP',
      'POLICY_CALCULATION',
      'VERIFICATION_APPEAL',
      'PAYROLL_PAYABLE',
      'OTHER',
    ],
  })
  @IsIn([
    'MISSING_PUNCH',
    'WRONG_TIMESTAMP',
    'SHIFT_MISMATCH',
    'LEAVE_OVERLAP',
    'POLICY_CALCULATION',
    'VERIFICATION_APPEAL',
    'PAYROLL_PAYABLE',
    'OTHER',
  ])
  disputeCategory!: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  requestedCheckInAt?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  requestedCheckOutAt?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  requestedStatus?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  requestedWorkMode?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason!: string;

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  evidenceUrls?: string[];

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  attachmentAssetId?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(120)
  @IsOptional()
  idempotencyKey?: string;
}

export class UnifiedApprovalDecisionDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT', 'REQUEST_CHANGES', 'REQUEST_PROOF'] })
  @IsIn(['APPROVE', 'REJECT', 'REQUEST_CHANGES', 'REQUEST_PROOF'])
  decision!: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES' | 'REQUEST_PROOF';

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(2000)
  @IsOptional()
  comment?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  entityKind?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  allowRetroAdjustment?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(120)
  @IsOptional()
  idempotencyKey?: string;
}

export class UnifiedApprovalDelegateDto {
  @ApiProperty()
  @IsUUID()
  toUserId!: string;

  @ApiProperty({ enum: ['DELEGATE', 'REASSIGN'] })
  @IsIn(['DELEGATE', 'REASSIGN'])
  mode!: 'DELEGATE' | 'REASSIGN';

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(500)
  @IsOptional()
  reason?: string;
}

export class UnifiedApprovalResubmitDto {
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(2000)
  @IsOptional()
  remarks?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  requestedCheckInAt?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  requestedCheckOutAt?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  requestedWorkMode?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  evidenceUrls?: string[];

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  attachmentAssetId?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(120)
  @IsOptional()
  idempotencyKey?: string;
}

export class UnifiedApprovalCommentDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  comment!: string;

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  evidenceUrls?: string[];

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  attachmentAssetId?: string;
}

export class SupervisorCrewMarkDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsUUID('4', { each: true })
  employeeIds!: string[];

  @ApiProperty({ example: '2026-12-01' })
  @IsString()
  @IsNotEmpty()
  date!: string;

  @ApiProperty({ enum: ['CHECK_IN', 'CHECK_OUT', 'BREAK_START', 'BREAK_END', 'MARK_STATUS'] })
  @IsIn(['CHECK_IN', 'CHECK_OUT', 'BREAK_START', 'BREAK_END', 'MARK_STATUS'])
  action!: 'CHECK_IN' | 'CHECK_OUT' | 'BREAK_START' | 'BREAK_END' | 'MARK_STATUS';

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  occurredAt?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  status?: string;

  @ApiPropertyOptional()
  @IsIn(['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'])
  @IsOptional()
  workMode?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isPaidBreak?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  breakCategory?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  submitForApproval?: boolean;
}

export class ReverseAdjustmentDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  submitForApproval?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(120)
  @IsOptional()
  idempotencyKey?: string;
}
