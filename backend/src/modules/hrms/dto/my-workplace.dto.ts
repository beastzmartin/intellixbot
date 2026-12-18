import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class MyWorkplaceFeatureTogglesDto {
  @IsOptional() @IsBoolean() profile?: boolean;
  @IsOptional() @IsBoolean() attendance?: boolean;
  @IsOptional() @IsBoolean() shifts?: boolean;
  @IsOptional() @IsBoolean() leave?: boolean;
  @IsOptional() @IsBoolean() holidays?: boolean;
  @IsOptional() @IsBoolean() payslips?: boolean;
  @IsOptional() @IsBoolean() expenses?: boolean;
  @IsOptional() @IsBoolean() assets?: boolean;
  @IsOptional() @IsBoolean() documents?: boolean;
  @IsOptional() @IsBoolean() policies?: boolean;
  @IsOptional() @IsBoolean() helpdesk?: boolean;
  @IsOptional() @IsBoolean() grievances?: boolean;
  @IsOptional() @IsBoolean() onboarding?: boolean;
  @IsOptional() @IsBoolean() training?: boolean;
  @IsOptional() @IsBoolean() requests?: boolean;
  @IsOptional() @IsBoolean() reports?: boolean;
}

export class UpdateMyWorkplaceConfigDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean;

  @ApiPropertyOptional({ type: MyWorkplaceFeatureTogglesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => MyWorkplaceFeatureTogglesDto)
  features?: MyWorkplaceFeatureTogglesDto;

  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowProfileSelfEdit?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requireApprovalForProfileCorrection?: boolean;
}

export class UpdateMyProfileDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) phoneNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) alternatePhone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) personalEmail?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) workLocation?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() personalInfo?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsArray() emergencyContacts?: Array<Record<string, unknown>>;
  @ApiPropertyOptional() @IsOptional() @IsArray() qualifications?: Array<Record<string, unknown>>;
}

export class SubmitMyProfileCorrectionDto {
  @ApiProperty({ enum: ['EMPLOYMENT', 'PERSONAL', 'BANK', 'TAX'] })
  @IsString()
  @IsIn(['EMPLOYMENT', 'PERSONAL', 'BANK', 'TAX'])
  section!: string;

  @ApiProperty()
  @IsObject()
  requestedChanges!: Record<string, unknown>;

  @ApiProperty()
  @IsString()
  @MaxLength(1000)
  reason!: string;
}

export class ApplyMyLeaveDto {
  @ApiPropertyOptional() @IsOptional() @IsString() leaveTypeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() leaveType?: string;
  @ApiProperty() @IsString() startDate!: string;
  @ApiProperty() @IsString() endDate!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @IsIn(['FULL_DAY', 'HALF_DAY', 'HOURLY']) durationMode?: 'FULL_DAY' | 'HALF_DAY' | 'HOURLY';
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isHalfDay?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @IsIn(['FIRST_HALF', 'SECOND_HALF']) halfDaySlot?: 'FIRST_HALF' | 'SECOND_HALF';
  @ApiPropertyOptional() @IsOptional() @IsString() startTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() endTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) reason?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isEmergency?: boolean;
}

export class SubmitMyWorkforceRequestDto {
  @ApiProperty({
    enum: [
      'WORK_FROM_HOME',
      'ON_DUTY',
      'OVERTIME',
      'SHIFT_CHANGE',
      'OPEN_SHIFT_CLAIM',
      'ATTENDANCE_REGULARIZATION',
    ],
  })
  @IsString()
  @IsIn([
    'WORK_FROM_HOME',
    'ON_DUTY',
    'OVERTIME',
    'SHIFT_CHANGE',
    'OPEN_SHIFT_CLAIM',
    'ATTENDANCE_REGULARIZATION',
  ])
  requestType!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() targetDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() endDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() shiftId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() openShiftId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() workMode?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(1440) requestedMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

export class SubmitMyAttendanceCorrectionDto {
  @ApiProperty() @IsString() targetDate!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() requestedCheckInAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() requestedCheckOutAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() requestedStatus?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() correctionCategory?: string;
  @ApiProperty() @IsString() @MaxLength(1000) reason!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) proofUrl?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() attachmentAssetId?: string;
}

export class CreateMyExpenseClaimDto {
  @ApiProperty() @IsString() categoryId!: string;
  @ApiProperty() @IsString() @MaxLength(160) title!: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.01) amount!: number;
  @ApiProperty() @IsString() expenseDate!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) merchant?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(12) currency?: string;
  @ApiPropertyOptional({ enum: ['PAYROLL', 'DIRECT_REIMBURSEMENT'] })
  @IsOptional()
  @IsIn(['PAYROLL', 'DIRECT_REIMBURSEMENT'])
  payoutMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) idempotencyKey?: string;
}

export class AcknowledgeMyItemDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class CreateMyHelpdeskTicketDto {
  @ApiProperty({
    enum: ['IT_ASSET', 'HR_QUERY', 'PAYROLL_QUERY', 'ADDRESS_BANK_UPDATE', 'LETTER_REQUEST', 'BENEFITS', 'FACILITIES', 'OTHER'],
  })
  @IsString()
  @IsIn(['IT_ASSET', 'HR_QUERY', 'PAYROLL_QUERY', 'ADDRESS_BANK_UPDATE', 'LETTER_REQUEST', 'BENEFITS', 'FACILITIES', 'OTHER'])
  category!: string;

  @ApiProperty() @IsString() @MaxLength(200) subject!: string;
  @ApiProperty() @IsString() @MaxLength(4000) description!: string;
  @ApiPropertyOptional({ enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] })
  @IsOptional()
  @IsIn(['LOW', 'MEDIUM', 'HIGH', 'URGENT'])
  priority?: string;
}

export class ReplyMyHelpdeskTicketDto {
  @ApiProperty() @IsString() @MaxLength(4000) message!: string;
}

export class CreateMyGrievanceDto {
  @ApiProperty() @IsString() @MaxLength(80) category!: string;
  @ApiPropertyOptional({ enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] })
  @IsOptional()
  @IsIn(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
  severity?: string;

  @ApiProperty() @IsString() @MaxLength(6000) description!: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isAnonymous?: boolean;
}

export class UpsertMyTaxDeclarationDto {
  @ApiProperty() @IsString() @MaxLength(20) fiscalYear!: string;
  @ApiProperty({ enum: ['NEW_REGIME', 'OLD_REGIME'] })
  @IsString()
  @IsIn(['NEW_REGIME', 'OLD_REGIME'])
  taxRegime!: string;

  @ApiProperty() @IsObject() declarations!: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) totalDeclaredAmount?: number;
}

export class UpdateMyTrainingProgressDto {
  @ApiProperty({ enum: ['ENROLLED', 'IN_PROGRESS', 'COMPLETED'] })
  @IsString()
  @IsIn(['ENROLLED', 'IN_PROGRESS', 'COMPLETED'])
  status!: string;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) progressPercent?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) score?: number;
}

export class UpdateMySkillDto {
  @ApiPropertyOptional() @IsOptional() @IsString() skillId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) skillName?: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(1) @Max(5) proficiencyLevel!: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(60) yearsExperience?: number;
}

export class CompleteMyOnboardingTaskDto {
  @ApiPropertyOptional({ enum: ['PENDING', 'IN_PROGRESS', 'COMPLETED'] })
  @IsOptional()
  @IsIn(['PENDING', 'IN_PROGRESS', 'COMPLETED'])
  status?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) notes?: string;
}
