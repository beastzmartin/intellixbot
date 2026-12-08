import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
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
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { EXTENDED_SITE_KINDS } from '../domain/field-workforce.domain';

export class FieldQueryDto {
  @ApiPropertyOptional({ example: '2026-06-15' })
  @IsOptional()
  @IsString()
  date?: string;

  @ApiPropertyOptional({ example: '2026-06-01' })
  @IsOptional()
  @IsString()
  from?: string;

  @ApiPropertyOptional({ example: '2026-06-30' })
  @IsOptional()
  @IsString()
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  clientId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  taskId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  workMode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  availabilityState?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class CreateFieldLocationDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ enum: EXTENDED_SITE_KINDS })
  @IsOptional()
  @IsIn(EXTENDED_SITE_KINDS as unknown as string[])
  kind?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  referenceCode?: string | null;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'SCHEDULED', 'INACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'SCHEDULED', 'INACTIVE', 'ARCHIVED'])
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string | null;

  @ApiPropertyOptional({ enum: ['CIRCLE', 'POLYGON'] })
  @IsOptional()
  @IsIn(['CIRCLE', 'POLYGON'])
  shape?: 'CIRCLE' | 'POLYGON';

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(20)
  @Max(50000)
  radiusMeters?: number;

  @ApiPropertyOptional({ description: '[[lat, lng], ...]' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  polygon?: number[][];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  geofenceEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveFrom?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveTo?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  permittedMethods?: string[] | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  verificationRules?: Record<string, unknown> | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  assignedDepartmentIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  assignedEmployeeIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  clientId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(2000)
  minAccuracyMeters?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isRemoteAuthorized?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}

export class UpdateFieldLocationDto extends CreateFieldLocationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  archived?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  version?: number;
}

export class CreateFieldAuthorizationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  clientId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  taskId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  label!: string;

  @ApiPropertyOptional({ enum: ['TEMPORARY_SITE', 'PROJECT_SITE', 'SCHEDULED_ACCESS', 'EMERGENCY_EXCEPTION', 'REMOTE_AUTHORIZED'] })
  @IsOptional()
  @IsIn(['TEMPORARY_SITE', 'PROJECT_SITE', 'SCHEDULED_ACCESS', 'EMERGENCY_EXCEPTION', 'REMOTE_AUTHORIZED'])
  authorizationType?: string;

  @ApiPropertyOptional({ enum: ['CIRCLE', 'POLYGON'] })
  @IsOptional()
  @IsIn(['CIRCLE', 'POLYGON'])
  shape?: 'CIRCLE' | 'POLYGON';

  @ApiProperty()
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude!: number;

  @ApiProperty()
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(20)
  @Max(50000)
  radiusMeters?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  polygon?: number[][];

  @ApiProperty()
  @IsDateString()
  validFrom!: string;

  @ApiProperty()
  @IsDateString()
  validTo!: string;

  @ApiPropertyOptional({ example: '08:00' })
  @IsOptional()
  @IsString()
  @MaxLength(5)
  dailyWindowStart?: string | null;

  @ApiPropertyOptional({ example: '19:00' })
  @IsOptional()
  @IsString()
  @MaxLength(5)
  dailyWindowEnd?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;

  @ApiPropertyOptional({ description: 'Only honored for authorized workspace HR/admin actors on other employees.' })
  @IsOptional()
  @IsBoolean()
  activateImmediately?: boolean;
}

export class DecideFieldAuthorizationDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT'] })
  @IsIn(['APPROVE', 'REJECT'])
  decision!: 'APPROVE' | 'REJECT';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class RevokeFieldAuthorizationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class CreateFieldVisitDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assignedTeamId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assignedDepartmentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  clientId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  taskId?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  purpose?: string;

  @ApiProperty()
  @IsDateString()
  plannedArrivalAt!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  plannedDepartureAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(1440)
  expectedDurationMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class UpdateFieldVisitDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  clientId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  taskId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  purpose?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  plannedArrivalAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  plannedDepartureAt?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(1440)
  expectedDurationMinutes?: number;

  @ApiPropertyOptional({ enum: ['SCHEDULED', 'IN_TRANSIT', 'CHECKED_IN', 'COMPLETED', 'MISSED', 'RESCHEDULED', 'CANCELLED'] })
  @IsOptional()
  @IsIn(['SCHEDULED', 'IN_TRANSIT', 'CHECKED_IN', 'COMPLETED', 'MISSED', 'RESCHEDULED', 'CANCELLED'])
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  notes?: string | null;
}

export class FieldVisitActionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  accuracyMeters?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isMocked?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  selfieAssetId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  occurredAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  outcome?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  evidenceUrls?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  attachmentAssetIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPayableTravel?: boolean;
}

export class LinkPlaceVisitDto {
  @ApiProperty()
  @IsUUID()
  placeVisitId!: string;
}

export class SwitchWorkModeDto {
  @ApiProperty({ enum: ['OFFICE', 'FIELD', 'TRAVEL', 'WAITING', 'REMOTE'] })
  @IsIn(['OFFICE', 'FIELD', 'TRAVEL', 'WAITING', 'REMOTE'])
  targetMode!: 'OFFICE' | 'FIELD' | 'TRAVEL' | 'WAITING' | 'REMOTE';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  fieldVisitId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPayableTravel?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  accuracyMeters?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isMocked?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  clientRecordedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  method?: string;
}

export class WorkModeCorrectionRequestDto {
  @ApiProperty({ example: '2026-06-15' })
  @IsString()
  @IsNotEmpty()
  date!: string;

  @ApiProperty({ enum: ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'] })
  @IsIn(['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'])
  requestedWorkMode!: 'ON_SITE' | 'REMOTE' | 'HYBRID' | 'FIELD';

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  evidenceUrls?: string[];
}
