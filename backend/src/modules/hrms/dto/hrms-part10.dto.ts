import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class SalaryImpactPreviewDto {
  @ApiProperty() @IsString() @IsNotEmpty() employeeId!: string;
  @ApiPropertyOptional({ example: '2026-12' }) @IsOptional() @IsString() periodKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(31) payableDaysOverride?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(31) lopDaysOverride?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) approvedOvertimeHoursOverride?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) weekdayOvertimeHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) weekendOvertimeHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) holidayOvertimeHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) nightOvertimeHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) shiftAllowanceOverride?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) bonusAmount?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) incentiveAmount?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) adhocEarnings?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) adhocDeductions?: number;
}

export class ResolveLeaveConflictDto {
  @ApiPropertyOptional() @IsOptional() @IsString() conflictId?: string;
  @ApiProperty() @IsString() @IsNotEmpty() employeeId!: string;
  @ApiProperty({ example: '2026-12-08' }) @IsString() @IsNotEmpty() dateKey!: string;
  @ApiProperty() @IsString() @IsNotEmpty() conflictType!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() leaveRequestId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() attendanceRecordId?: string;
  @ApiProperty({ enum: ['WAIVE_CONFLICT', 'MARK_RESOLVED', 'RECONCILE_RECORD'] })
  @IsIn(['WAIVE_CONFLICT', 'MARK_RESOLVED', 'RECONCILE_RECORD'])
  action!: 'WAIVE_CONFLICT' | 'MARK_RESOLVED' | 'RECONCILE_RECORD';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class SweepCompOffExpiryDto {
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() dryRun?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() asOfDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() employeeId?: string;
}

export class AdjustCompOffLedgerDto {
  @ApiProperty() @IsString() @IsNotEmpty() employeeId!: string;
  @ApiProperty({ enum: ['CREDIT', 'REVOKE', 'EXPIRE'] })
  @IsIn(['CREDIT', 'REVOKE', 'EXPIRE'])
  action!: 'CREDIT' | 'REVOKE' | 'EXPIRE';
  @ApiProperty() @IsNumber() @Min(0.25) @Max(365) days!: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiresAt?: string;
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}

export class ReverseRetroAdjustmentDto {
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(500) reason!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) idempotencyKey?: string;
}

export const CONSISTENCY_CATEGORIES = [
  'LEAVE_LEDGER_DRIFT',
  'ORPHAN_DEBIT_HOLD',
  'LEGACY_LEDGER_ENTRY',
  'UNSYNCED_LEAVE',
  'UNSYNCED_WORKFORCE_REQUEST',
  'MISSING_ATTENDANCE_USER',
] as const;

export class ConsistencyRepairDto {
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() dryRun?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional({ type: [String], enum: CONSISTENCY_CATEGORIES })
  @IsOptional()
  @IsArray()
  @IsIn(CONSISTENCY_CATEGORIES, { each: true })
  categories?: Array<(typeof CONSISTENCY_CATEGORIES)[number]>;
}
