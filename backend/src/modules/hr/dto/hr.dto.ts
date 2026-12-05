import {
  IsString,
  IsOptional,
  IsUUID,
  IsDateString,
  IsNotEmpty,
  IsEnum,
  IsNumber,
  IsBoolean,
  IsArray,
  IsInt,
  Min,
  Max,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateEmployeeDto {
  @ApiProperty()
  @IsUUID()
  @IsNotEmpty()
  userId!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  fullName!: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  email?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  phoneNumber?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  employeeCode?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  departmentId?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  designation?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  reportingManagerId?: string;

  @ApiPropertyOptional({ default: 'FULL_TIME' })
  @IsString()
  @IsOptional()
  employmentType?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  joiningDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  settings?: Record<string, unknown>;
}

export class UpdateEmployeeDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  fullName?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  email?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  departmentId?: string | null;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  designation?: string | null;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  reportingManagerId?: string | null;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  employmentType?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  status?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  joiningDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  settings?: Record<string, unknown>;
}

export class CheckInDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  notes?: string;

  @ApiPropertyOptional({ enum: ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'] })
  @IsString()
  @IsOptional()
  workMode?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  insidePlace?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  locationFlags?: string;
}

export class ManualAttendanceDto {
  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  userId?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  employeeId?: string;

  @ApiProperty({ example: '2026-11-26' })
  @IsDateString()
  @IsNotEmpty()
  date!: string;

  @ApiProperty({ enum: ['PRESENT', 'LATE', 'HALF_DAY', 'ABSENT', 'ON_LEAVE', 'HOLIDAY', 'WEEKLY_OFF', 'REMOTE'] })
  @IsEnum(['PRESENT', 'LATE', 'HALF_DAY', 'ABSENT', 'ON_LEAVE', 'HOLIDAY', 'WEEKLY_OFF', 'REMOTE'])
  status!: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  checkInAt?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  checkOutAt?: string;

  @ApiPropertyOptional()
  @IsNumber()
  @Min(0)
  @IsOptional()
  workMinutes?: number;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  workMode?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  notes?: string;
}

export class UpdateAttendanceSettingsDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  workStartTime?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  workEndTime?: string;

  @ApiPropertyOptional()
  @IsArray()
  @IsOptional()
  workingDays?: number[];

  @ApiPropertyOptional()
  @IsArray()
  @IsOptional()
  weeklyHolidays?: number[];

  @ApiPropertyOptional()
  @IsInt()
  @Min(0)
  @Max(180)
  @IsOptional()
  graceMinutes?: number;

  @ApiPropertyOptional()
  @IsNumber()
  @Min(0.2)
  @Max(0.9)
  @IsOptional()
  halfDayThresholdRatio?: number;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  overtimeEnabled?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  overtimeRequiresApproval?: boolean;

  @ApiPropertyOptional()
  @IsInt()
  @Min(60)
  @Max(1440)
  @IsOptional()
  overtimeThresholdMinutes?: number | null;

  @ApiPropertyOptional()
  @IsInt()
  @Min(4)
  @Max(24)
  @IsOptional()
  requireCheckoutAfterHours?: number;

  @ApiPropertyOptional({ enum: ['WARN', 'BLOCK', 'FLAG_DISCREPANCY'] })
  @IsString()
  @IsOptional()
  geofenceEnforcement?: 'WARN' | 'BLOCK' | 'FLAG_DISCREPANCY';

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  allowRemoteCheckIn?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  allowWfh?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  lateDeduction?: {
    enabled: boolean;
    thresholdMinutes?: number;
    latesPerHalfDay?: number;
    latesPerFullDay?: number;
  };
}

export class CreateAttendanceCorrectionDto {
  @ApiProperty()
  @IsDateString()
  @IsNotEmpty()
  targetDate!: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  title?: string;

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
  workMode?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  reason!: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  employeeId?: string;
}

export class DecideAttendanceCorrectionDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT'] })
  @IsEnum(['APPROVE', 'REJECT'])
  decision!: 'APPROVE' | 'REJECT';

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  comment?: string;
}

export class ResolveDiscrepancyDto {
  @ApiProperty({ enum: ['RESOLVED', 'WAIVED'] })
  @IsEnum(['RESOLVED', 'WAIVED'])
  resolutionStatus!: 'RESOLVED' | 'WAIVED';

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  note!: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  checkInAt?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  checkOutAt?: string;
}

export class CreateLeaveRequestDto {
  @ApiProperty({ example: 'CASUAL' })
  @IsString()
  @IsNotEmpty()
  leaveType!: string;

  @ApiProperty({ example: '2026-12-01' })
  @IsDateString()
  @IsNotEmpty()
  startDate!: string;

  @ApiProperty({ example: '2026-12-03' })
  @IsDateString()
  @IsNotEmpty()
  endDate!: string;

  @ApiPropertyOptional({ enum: ['FULL_DAY', 'HALF_DAY', 'HOURLY'] })
  @IsString()
  @IsOptional()
  durationMode?: string;

  @ApiPropertyOptional({ enum: ['FIRST_HALF', 'SECOND_HALF'] })
  @IsString()
  @IsOptional()
  halfDaySlot?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  startTime?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  endTime?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsNumber()
  @Min(0.5)
  @IsOptional()
  totalDays?: number;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  reason?: string;
}

export class ReviewLeaveRequestDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  comment?: string;
}
