import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
  Length,
} from 'class-validator';

export class UpsertLeaveTypeDto {
  @ApiProperty() @IsString() @MaxLength(40) code!: string;
  @ApiProperty() @IsString() @MaxLength(120) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() category?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPaid?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowHalfDay?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowHourly?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requiresDocument?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsNumber() documentRequiredAfterDays?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() negativeBalanceAllowed?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsNumber() maxNegativeBalance?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() sandwichRuleEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() includeHolidaysInCount?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() includeWeeklyOffsInCount?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() color?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() sortOrder?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpsertLeavePolicyDto {
  @ApiProperty() @IsString() leaveTypeId!: string;
  @ApiProperty() @IsString() @MaxLength(160) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() scopeType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() departmentId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() branchId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() designationId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() employmentType?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() employeeId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() minTenureMonths?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() maxTenureMonths?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() priority?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() annualQuotaDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() accrualFrequency?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() accrualDayOfMonth?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() prorateOnJoin?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() probationAllowed?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() probationWaitDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() carryForwardEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsNumber() maxCarryForwardDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() carryForwardExpiryDays?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() encashmentEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsNumber() maxEncashmentDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() maxConsecutiveDays?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() noticeDaysRequired?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowCancellation?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowExtension?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() approvalWorkflowId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsObject() approvalChainConfig?: Record<string, unknown> | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveFrom?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveTo?: string | null;
}

export class CreateBlackoutDateDto {
  @ApiProperty() @IsString() @MaxLength(160) name!: string;
  @ApiProperty() @IsDateString() startDate!: string;
  @ApiProperty() @IsDateString() endDate!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() branchId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() departmentId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsArray() leaveTypeIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() enforcement?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class ApplyHrmsLeaveDto {
  @ApiPropertyOptional() @IsOptional() @IsString() employeeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() leaveTypeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() leaveType?: string;
  @ApiProperty() @IsDateString() startDate!: string;
  @ApiProperty() @IsDateString() endDate!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() durationMode?: 'FULL_DAY' | 'HALF_DAY' | 'HOURLY';
  @ApiPropertyOptional() @IsOptional() @IsString() halfDaySlot?: 'FIRST_HALF' | 'SECOND_HALF';
  @ApiPropertyOptional() @IsOptional() @IsString() startTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() endTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() timezone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
  @ApiPropertyOptional() @IsOptional() @IsArray() documentIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() bypassBlackoutOverride?: boolean;
}

export class ExtendHrmsLeaveDto {
  @ApiProperty() @IsDateString() newEndDate!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
}

export class DecideHrmsLeaveDto {
  @ApiPropertyOptional() @IsOptional() @IsString() comment?: string;
}

export class AdjustLeaveBalanceDto {
  @ApiProperty() @IsString() employeeId!: string;
  @ApiProperty() @IsString() leaveTypeId!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() year?: number;
  @ApiProperty() @IsNumber() deltaDays!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() entryType?: string;
  @ApiProperty() @IsString() note!: string;
}

export class RunAccrualOrCarryForwardDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() year?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() month?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() employeeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() fromYear?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() toYear?: number;
}

export class EncashLeaveDto {
  @ApiProperty() @IsString() employeeId!: string;
  @ApiProperty() @IsString() leaveTypeId!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() year?: number;
  @ApiProperty() @IsNumber() @Min(0.5) days!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
}

export class UpsertHolidayCalendarDto {
  @ApiProperty() @IsString() @MaxLength(160) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiProperty() @IsInt() year!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() scopeType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() branchId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() workLocation?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() departmentId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() categoryId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsArray() weeklyOffDays?: number[];
  @ApiPropertyOptional() @IsOptional() @IsString() timezone?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isDefault?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpsertHolidayDto {
  @ApiProperty() @IsString() @MaxLength(160) name!: string;
  @ApiProperty() @IsDateString() date!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() holidayType?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPaid?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isOptional?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() recurringYearly?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
}

export class SplitShiftSegmentDto {
  @ApiPropertyOptional() @IsOptional() @IsString() id?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() key?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() label?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() name?: string;
  @ApiProperty() @IsString() startTime!: string;
  @ApiProperty() @IsString() endTime!: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPaid?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isOptional?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() required?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() crossesMidnight?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) flexibleStartMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) flexibleEndMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) graceMinutes?: number;
}

export class UpsertShiftDefinitionDto {
  @ApiProperty() @IsString() @MaxLength(120) name!: string;
  @ApiProperty() @IsString() @MaxLength(40) code!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @ApiPropertyOptional({ enum: ['DRAFT', 'ACTIVE', 'ARCHIVED'] }) @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() shiftType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() startTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() endTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() flexibleWindowStart?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() flexibleWindowEnd?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() flexCoreStart?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() flexCoreEnd?: string | null;
  @ApiPropertyOptional({ type: [SplitShiftSegmentDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SplitShiftSegmentDto)
  splitSegments?: SplitShiftSegmentDto[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isOvernight?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) breakMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) paidBreakMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) graceMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) earlyDepartureGraceMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(30) minWorkMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(30) halfDayMinutes?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(30) maxDailyWorkMinutes?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) minRestMinutesAfter?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(30) overtimeThresholdMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsObject() requiredMethods?: Record<string, unknown> | null;
  @ApiPropertyOptional() @IsOptional() @IsArray() weeklyOffDays?: number[];
  @ApiPropertyOptional() @IsOptional() @IsArray() workingDays?: number[] | null;
  @ApiPropertyOptional() @IsOptional() @IsArray() applicableBranchIds?: string[] | null;
  @ApiPropertyOptional() @IsOptional() @IsArray() applicableDepartmentIds?: string[] | null;
  @ApiPropertyOptional() @IsOptional() @IsArray() compatiblePolicyIds?: string[] | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) minStaffingCount?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) targetStaffingCount?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveFrom?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveTo?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() timezone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() color?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isDefault?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) shiftAllowanceAmount?: number;
  @ApiPropertyOptional({ enum: ['NONE', 'PER_DAY', 'PER_HOUR', 'PER_MONTH', 'OVERNIGHT_BONUS'] }) @IsOptional() @IsString() shiftAllowanceMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) changeReason?: string;
}

export class CreateShiftAssignmentDto {
  @ApiProperty() @IsString() shiftId!: string;
  @ApiProperty() @IsString() scopeType!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() employeeId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() teamId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() departmentId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() branchId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() workLocation?: string | null;
  @ApiProperty() @IsDateString() effectiveFrom!: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveTo?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() rotationGroup?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() rotationCycleDays?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() rotationOrder?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() rotationPatternId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() rotationOffsetDays?: number;
}

export class UpsertRosterEntryDto {
  @ApiProperty() @IsString() employeeId!: string;
  @ApiProperty() @IsDateString() date!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() shiftId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() workMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
  @ApiPropertyOptional({ enum: ['DRAFT', 'PUBLISHED'] }) @IsOptional() @IsString() publishState?: 'DRAFT' | 'PUBLISHED';
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isLockedOverride?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) overrideConflictReason?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() source?: string;
}

export class CreateWorkforceRequestDto {
  @ApiPropertyOptional() @IsOptional() @IsString() employeeId?: string;
  @ApiProperty({ description: 'SHIFT_EXCHANGE | SHIFT_REPLACEMENT | OPEN_SHIFT_CLAIM | EMERGENCY_SHIFT_CHANGE | SHIFT_CHANGE | OVERTIME | WORK_FROM_HOME | ON_DUTY | ATTENDANCE_REGULARIZATION | POLICY_EXCEPTION' })
  @IsString()
  requestType!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() targetDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() endDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() targetEmployeeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() shiftId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() openShiftId?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() requestedMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() grantCompOff?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) compOffDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() workMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiresAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() payload?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
}

export class ManualHrmsAttendanceDto {
  @ApiProperty() @IsString() employeeId!: string;
  @ApiProperty() @IsDateString() date!: string;
  @ApiProperty() @IsString() status!: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() checkInAt?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsDateString() checkOutAt?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() workMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() workMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() shiftId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
}

export class BulkImportHrmsAttendanceDto {
  @ApiProperty() @IsArray() rows!: ManualHrmsAttendanceDto[];
}

export class UpsertWorkforcePolicyDto {
  @ApiPropertyOptional() @IsOptional() @IsString() policyGroupId?: string;
  @ApiProperty() @IsString() @MaxLength(60) code!: string;
  @ApiProperty() @IsString() @MaxLength(180) title!: string;
  @ApiProperty() @IsString() category!: string; // ATTENDANCE, LEAVE, OVERTIME, WORK_SCHEDULE, CONDUCT
  @ApiPropertyOptional() @IsOptional() @IsString() scopeType?: string; // WORKSPACE, DEPARTMENT, BRANCH, EMPLOYEE
  @ApiPropertyOptional() @IsOptional() @IsString() scopeTargetId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() summary?: string;
  @ApiProperty() @IsString() content!: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() rules?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requiresAcknowledgment?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowExceptions?: boolean;
  @ApiProperty() @IsDateString() effectiveFrom!: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveTo?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() status?: string;
}

export class AcknowledgeWorkforcePolicyDto {
  /** Both come from `GET hrms/policies/:id`. They prove that the text on screen is the version being acknowledged. */
  @ApiProperty() @IsInt() @Min(1) policyVersion!: number;
  @ApiProperty() @IsString() @Length(64, 64) contentHash!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
}

export class PrepareAttendancePeriodDto {
  @ApiProperty({ example: '2026-12' }) @IsString() periodKey!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) employeeIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() departmentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() teamId?: string;
}

export class AttendancePeriodActionDto {
  @ApiPropertyOptional() @IsOptional() @IsString() comment?: string;
}

export class DecideAttendancePeriodDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT'] }) @IsString() decision!: 'APPROVE' | 'REJECT';
  @ApiPropertyOptional() @IsOptional() @IsString() comment?: string;
}

export class ReopenAttendancePeriodDto {
  @ApiProperty() @IsString() reason!: string;
}

export class GrantHolidayCompOffDto {
  @ApiPropertyOptional({ minimum: 0.25, maximum: 5 })
  @IsOptional()
  @IsNumber()
  @Min(0.25)
  @Max(5)
  days?: number;
}
