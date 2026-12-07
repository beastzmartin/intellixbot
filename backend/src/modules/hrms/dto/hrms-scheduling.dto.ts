import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class RotationSequenceSlotDto {
  @ApiProperty() @IsInt() @Min(0) dayOffset!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() shiftId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isOff?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() workMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
}

export class RosterDraftEntryItemDto {
  @ApiProperty() @IsString() employeeId!: string;
  @ApiProperty() @IsDateString() date!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() shiftId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() workMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isLockedOverride?: boolean;
}

export class TemporaryAvailabilityBlockDto {
  @ApiProperty() @IsDateString() fromDate!: string;
  @ApiProperty() @IsDateString() toDate!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
}

export class DuplicateShiftDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) code?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() saveAsDraft?: boolean;
}

export class UpdateShiftStatusDto {
  @ApiProperty({ enum: ['DRAFT', 'ACTIVE', 'ARCHIVED'] })
  @IsString()
  @IsIn(['DRAFT', 'ACTIVE', 'ARCHIVED'])
  status!: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) changeReason?: string;
}

export class UpsertRotationPatternDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(48) code!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
  @ApiProperty({ enum: ['WEEKLY', 'MONTHLY', 'FOUR_ON_TWO_OFF', 'ALTERNATING_WEEKS', 'CUSTOM'] })
  @IsString()
  patternType!: string;
  @ApiProperty() @IsInt() @Min(1) @Max(90) cycleDays!: number;
  @ApiProperty({ type: [RotationSequenceSlotDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RotationSequenceSlotDto)
  sequence!: RotationSequenceSlotDto[];
  @ApiPropertyOptional({ enum: ['EMPLOYEE', 'TEAM', 'DEPARTMENT', 'BRANCH', 'WORKSPACE'] })
  @IsOptional()
  @IsString()
  scopeType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() scopeTargetId?: string | null;
  @ApiProperty() @IsDateString() effectiveFrom!: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveTo?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(-90) @Max(90) defaultOffsetDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class GenerateRotationScheduleDto {
  @ApiProperty() @IsString() patternId!: string;
  @ApiProperty() @IsDateString() from!: string;
  @ApiProperty() @IsDateString() to!: string;
  @ApiPropertyOptional() @IsOptional() @IsArray() employeeIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() departmentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() teamId?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(-90) @Max(90) offsetDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() overwriteManual?: boolean;
  @ApiPropertyOptional({ enum: ['DRAFT', 'PUBLISHED'] }) @IsOptional() @IsIn(['DRAFT', 'PUBLISHED']) publishState?: 'DRAFT' | 'PUBLISHED';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) overrideConflictReason?: string;
}

export class BulkAssignRosterDto {
  @ApiProperty() @IsArray() employeeIds!: string[];
  @ApiProperty() @IsDateString() from!: string;
  @ApiProperty() @IsDateString() to!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() shiftId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() workMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsArray() daysOfWeek?: number[];
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
  @ApiPropertyOptional({ enum: ['DRAFT', 'PUBLISHED'] }) @IsOptional() @IsIn(['DRAFT', 'PUBLISHED']) publishState?: 'DRAFT' | 'PUBLISHED';
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isLockedOverride?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() overwriteManual?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) overrideConflictReason?: string;
}

export class CopyRosterPeriodDto {
  @ApiProperty() @IsDateString() sourceFrom!: string;
  @ApiProperty() @IsDateString() sourceTo!: string;
  @ApiProperty() @IsDateString() targetFrom!: string;
  @ApiPropertyOptional() @IsOptional() @IsArray() employeeIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() departmentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() overwriteManual?: boolean;
  @ApiPropertyOptional({ enum: ['DRAFT', 'PUBLISHED'] }) @IsOptional() @IsIn(['DRAFT', 'PUBLISHED']) publishState?: 'DRAFT' | 'PUBLISHED';
}

export class SaveRosterDraftBatchDto {
  @ApiProperty({ type: [RosterDraftEntryItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RosterDraftEntryItemDto)
  entries!: RosterDraftEntryItemDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) overrideConflictReason?: string;
}

export class PublishRosterDto {
  @ApiProperty() @IsDateString() from!: string;
  @ApiProperty() @IsDateString() to!: string;
  @ApiPropertyOptional() @IsOptional() @IsArray() employeeIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() departmentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() scheduledFor?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requiresAcknowledgment?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() notifyEmployees?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(400) notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) overrideConflictReason?: string;
}

export class AcknowledgeRosterDto {
  @ApiPropertyOptional() @IsOptional() @IsString() publicationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
}

export class UpsertStaffingRequirementDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @ApiProperty({ enum: ['WORKSPACE', 'BRANCH', 'DEPARTMENT', 'TEAM'] }) @IsString() scopeType!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() branchId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() departmentId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() teamId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() shiftId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() segmentKey?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() designationId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(7) dayOfWeek?: number | null;
  @ApiProperty() @IsInt() @Min(1) @Max(500) minStaffCount!: number;
  @ApiProperty() @IsInt() @Min(1) @Max(500) targetStaffCount!: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreateOpenShiftDto {
  @ApiProperty() @IsString() shiftId!: string;
  @ApiProperty() @IsDateString() date!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() branchId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() departmentId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() teamId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() designationId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() workMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100) slotsRequired?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isEmergency?: boolean;
  @ApiPropertyOptional({ enum: ['INSTANT', 'APPROVAL_REQUIRED'] }) @IsOptional() @IsIn(['INSTANT', 'APPROVAL_REQUIRED']) claimMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiresAt?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(400) notes?: string;
}

export class ClaimOpenShiftDto {
  @ApiPropertyOptional() @IsOptional() @IsString() employeeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

export class AssignOpenShiftDto {
  @ApiProperty() @IsString() employeeId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) overrideConflictReason?: string;
}

export class UpsertEmployeeAvailabilityDto {
  @ApiPropertyOptional() @IsOptional() @IsString() employeeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsArray() preferredShiftIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsArray() availableDays?: number[];
  @ApiPropertyOptional() @IsOptional() @IsArray() unavailableDays?: number[];
  @ApiPropertyOptional() @IsOptional() @IsArray() preferredOffDays?: number[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() overtimeOptIn?: boolean;
  @ApiPropertyOptional({ type: [TemporaryAvailabilityBlockDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TemporaryAvailabilityBlockDto)
  temporaryBlocks?: TemporaryAvailabilityBlockDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(400) notes?: string;
}

export class UpdateSchedulingConfigDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(1440) minRestBetweenShiftsMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(31) maxConsecutiveWorkingDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(60) @Max(10080) maxWeeklyScheduledMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(60) @Max(1440) maxDailyScheduledMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowEmployeeShiftSwap?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requirePeerAcceptanceForSwap?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(720) swapExpiryHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requireScheduleAcknowledgment?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsObject() conflictEnforcement?: Record<string, string>;
}

export class PeerRespondSwapDto {
  @ApiProperty({ enum: ['ACCEPT', 'DECLINE'] }) @IsIn(['ACCEPT', 'DECLINE']) decision!: 'ACCEPT' | 'DECLINE';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) comment?: string;
}
