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
  IsIn,
  IsObject,
  MaxLength,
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

  /**
   * @deprecated Ignored server-side; geofence status is always computed from validated coordinates.
   */
  @ApiPropertyOptional({ deprecated: true })
  @IsBoolean()
  @IsOptional()
  insidePlace?: boolean;

  /**
   * @deprecated Ignored server-side; location flags are always derived from server-side validation.
   */
  @ApiPropertyOptional({ deprecated: true })
  @IsString()
  @IsOptional()
  locationFlags?: string;

  @ApiPropertyOptional({ enum: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL'] })
  @IsString()
  @IsOptional()
  method?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  idempotencyKey?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  clientEventId?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  qrToken?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  selfieAssetId?: string;

  @ApiPropertyOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  @IsOptional()
  latitude?: number;

  @ApiPropertyOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  @IsOptional()
  longitude?: number;

  @ApiPropertyOptional()
  @IsNumber()
  @Min(0)
  @IsOptional()
  accuracyMeters?: number;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  clientRecordedAt?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isMocked?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isWfh?: boolean;
}

export class OfflineAttendanceEventDto {
  @ApiProperty({ enum: ['CHECK_IN', 'CHECK_OUT', 'BREAK_START', 'BREAK_END'] })
  @IsEnum(['CHECK_IN', 'CHECK_OUT', 'BREAK_START', 'BREAK_END'])
  eventType!: 'CHECK_IN' | 'CHECK_OUT' | 'BREAK_START' | 'BREAK_END';

  @ApiProperty()
  @IsDateString()
  @IsNotEmpty()
  occurredAt!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  clientEventId?: string;

  @ApiPropertyOptional({ enum: ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'] })
  @IsString()
  @IsOptional()
  workMode?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  notes?: string;

  @ApiPropertyOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  @IsOptional()
  latitude?: number;

  @ApiPropertyOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  @IsOptional()
  longitude?: number;

  @ApiPropertyOptional()
  @IsNumber()
  @Min(0)
  @IsOptional()
  accuracyMeters?: number;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isMocked?: boolean;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  selfieAssetId?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  qrToken?: string;
}

export class OfflineAttendanceSyncDto {
  @ApiProperty({ type: [OfflineAttendanceEventDto] })
  @IsArray()
  events!: OfflineAttendanceEventDto[];
}

export class BulkAttendanceCorrectionItemDto {
  @ApiProperty()
  @IsUUID()
  @IsNotEmpty()
  employeeId!: string;

  @ApiProperty({ example: '2026-12-05' })
  @IsDateString()
  @IsNotEmpty()
  date!: string;

  @ApiPropertyOptional({ enum: ['PRESENT', 'LATE', 'HALF_DAY', 'ABSENT', 'ON_LEAVE', 'HOLIDAY', 'WEEKLY_OFF', 'REMOTE'] })
  @IsString()
  @IsOptional()
  status?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  checkInAt?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  checkOutAt?: string;

  @ApiPropertyOptional({ enum: ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'] })
  @IsString()
  @IsOptional()
  workMode?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  notes?: string;
}

export class BulkAttendanceCorrectionDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  reason!: string;

  @ApiProperty({ type: [BulkAttendanceCorrectionItemDto] })
  @IsArray()
  items!: BulkAttendanceCorrectionItemDto[];
}

export class CreateQrTerminalDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  code?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  branchId?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  locationId?: string;

  @ApiPropertyOptional({ default: 60 })
  @IsInt()
  @Min(15)
  @Max(900)
  @IsOptional()
  rotationSeconds?: number;
}

export class CreateDeviceAdapterDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiPropertyOptional({ enum: ['WEBHOOK_PUSH', 'GENERIC_REST_POLL', 'CSV_BRIDGE'] })
  @IsString()
  @IsOptional()
  providerType?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  endpointUrl?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  webhookSecret?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  branchId?: string;

  @ApiPropertyOptional({ enum: ['employeeCode', 'biometricBadgeId'] })
  @IsString()
  @IsOptional()
  employeeMappingField?: string;
}

export class EnrollEmployeeCredentialDto {
  @ApiProperty()
  @IsUUID()
  @IsNotEmpty()
  employeeId!: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  adapterId?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  externalBadgeId!: string;

  @ApiPropertyOptional({ enum: ['BIOMETRIC_BADGE', 'RFID_CARD', 'DEVICE_PIN', 'SELFIE_ENROLLED'] })
  @IsString()
  @IsOptional()
  credentialType?: string;
}

export class BiometricWebhookEventDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  identifier!: string;

  @ApiProperty({ enum: ['CHECK_IN', 'CHECK_OUT', 'BREAK_START', 'BREAK_END', 'AUTO'] })
  @IsString()
  @IsNotEmpty()
  eventType!: string;

  @ApiProperty()
  @IsDateString()
  @IsNotEmpty()
  occurredAt!: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  externalEventId?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  workMode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  deviceMeta?: Record<string, unknown>;
}

export class IngestDeviceWebhookDto {
  @ApiProperty({ type: [BiometricWebhookEventDto] })
  @IsArray()
  events!: BiometricWebhookEventDto[];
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
  @IsInt()
  @Min(0)
  @Max(240)
  @IsOptional()
  paidBreakMinutes?: number;

  @ApiPropertyOptional({ enum: ['OFF', 'OPTIONAL', 'REQUIRED_ON_SITE', 'REQUIRED_ALL'] })
  @IsString()
  @IsOptional()
  selfieVerificationMode?: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE' | 'REQUIRED_ALL';

  @ApiPropertyOptional({ enum: ['OFF', 'OPTIONAL', 'REQUIRED_ON_SITE'] })
  @IsString()
  @IsOptional()
  qrVerificationMode?: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE';

  @ApiPropertyOptional({ enum: ['OFF', 'OPTIONAL', 'REQUIRED_ON_SITE', 'REQUIRED_ALL'] })
  @IsString()
  @IsOptional()
  gpsMode?: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE' | 'REQUIRED_ALL';

  @ApiPropertyOptional()
  @IsArray()
  @IsOptional()
  allowedWorkModes?: string[];

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  allowOfflineCheckIn?: boolean;

  @ApiPropertyOptional()
  @IsInt()
  @Min(1)
  @Max(336)
  @IsOptional()
  offlineMaxAgeHours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  lateDeduction?: {
    enabled: boolean;
    thresholdMinutes?: number;
    latesPerHalfDay?: number;
    latesPerFullDay?: number;
  };

  @ApiPropertyOptional({ isArray: true })
  @IsArray()
  @IsIn(['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL', 'BIOMETRIC_WEBHOOK'], { each: true })
  @IsOptional()
  allowedMethods?: string[];

  @ApiPropertyOptional()
  @IsObject()
  @IsOptional()
  approvalChainConfig?: {
    regularizationAutoCreateFlow?: boolean;
    overtimeAutoApproveBelowMinutes?: number | null;
    closingRequiresApproval?: boolean;
  };

  @ApiPropertyOptional()
  @IsObject()
  @IsOptional()
  locationPolicy?: {
    consentRequired?: boolean;
    captureMode?: 'PUNCH_ONLY' | 'CONTINUOUS_POLICY_ONLY';
    storeRawCoordinates?: boolean;
    retentionDays?: number;
    coordinateViewerRoles?: string[];
  };

  @ApiPropertyOptional({ enum: ['AUTO_ABSENT_LOP', 'FLAG_FOR_REVIEW'] })
  @IsIn(['AUTO_ABSENT_LOP', 'FLAG_FOR_REVIEW'])
  @IsOptional()
  absencePolicy?: 'AUTO_ABSENT_LOP' | 'FLAG_FOR_REVIEW';

  @ApiPropertyOptional({ enum: ['AUTO_CLOSE_BREAK', 'BLOCK'] })
  @IsIn(['AUTO_CLOSE_BREAK', 'BLOCK'])
  @IsOptional()
  checkoutDuringBreakPolicy?: 'AUTO_CLOSE_BREAK' | 'BLOCK';

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  allowMultipleSessionsPerDay?: boolean;

  @ApiPropertyOptional()
  @IsInt()
  @Min(60)
  @Max(720)
  @IsOptional()
  implicitBreakMinWorkedMinutes?: number;
}

export class UpdateLocationConsentDto {
  @ApiProperty()
  @IsBoolean()
  granted!: boolean;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(300)
  @IsOptional()
  note?: string;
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

  @ApiPropertyOptional({ description: 'Optional private attachment/document asset ID supporting this correction request.' })
  @IsString()
  @IsOptional()
  attachmentAssetId?: string;

  @ApiPropertyOptional({ description: 'Optional proof URL or evidence reference when policy requires evidence.' })
  @IsString()
  @IsOptional()
  proofUrl?: string;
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
  @Min(0.25)
  @Max(24)
  @IsOptional()
  totalHours?: number;

  @ApiPropertyOptional()
  @IsNumber()
  @Min(0.05)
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
