import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { DEVICE_STATUSES, GAP_REASONS, LI_BOUNDS, PLACE_KINDS, POINT_SOURCES } from '../location-intel.constants';

// Business rules (bounds, platform limits, cross-workspace checks) are enforced again in the services.

export class LocationPointDto {
  @ApiProperty() @IsString() @MaxLength(100) clientPointId!: string;
  @ApiProperty() @IsISO8601() recordedAt!: string;
  @ApiProperty() @IsNumber() latitude!: number;
  @ApiProperty() @IsNumber() longitude!: number;
  @ApiProperty() @IsNumber() accuracyMeters!: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() altitude?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() speedMps?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() headingDeg?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() batteryPct?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isCharging?: boolean | null;
  @ApiProperty({ enum: POINT_SOURCES }) @IsIn(POINT_SOURCES as unknown as string[]) source!: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isMocked?: boolean;
}

export class IngestPointsDto {
  @ApiProperty({ type: [LocationPointDto] })
  @IsArray()
  // One above the limit so the service answers with its own, clearer BATCH_TOO_LARGE error
  @ArrayMaxSize(LI_BOUNDS.batchMaxPoints + 1)
  @ValidateNested({ each: true })
  @Type(() => LocationPointDto)
  points!: LocationPointDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) deviceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) devicePlatform?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) appVersion?: string;
}

export class DeviceStatusDto {
  @ApiProperty({ enum: DEVICE_STATUSES }) @IsIn(DEVICE_STATUSES as unknown as string[]) status!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) devicePlatform?: string;
}

export class ConsentDto {
  @ApiProperty() @IsBoolean() granted!: boolean;
  @ApiProperty() @IsInt() disclosureVersion!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) platform?: string;
}

export class PauseDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

export class GapReportDto {
  @ApiProperty() @IsISO8601() fromAt!: string;
  @ApiProperty() @IsISO8601() toAt!: string;
  @ApiProperty({ enum: GAP_REASONS }) @IsIn(GAP_REASONS as unknown as string[]) reason!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class GapReviewDto {
  @ApiProperty({ enum: ['ACCEPTED', 'REJECTED'] }) @IsIn(['ACCEPTED', 'REJECTED']) decision!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class AttendanceReadingDto {
  @ApiProperty() @IsNumber() latitude!: number;
  @ApiProperty() @IsNumber() longitude!: number;
  @ApiProperty() @IsNumber() accuracyMeters!: number;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() recordedAt?: string;
  @ApiPropertyOptional({ enum: POINT_SOURCES }) @IsOptional() @IsIn(POINT_SOURCES as unknown as string[]) source?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isMocked?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class EraseDto {
  @ApiProperty() @IsString() @MaxLength(500) reason!: string;
}

export class WorkspaceConfigDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() movingIntervalSeconds?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() stationaryIntervalSeconds?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() staleAfterSeconds?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() maxAccuracyMeters?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() retentionDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() stopRadiusMeters?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() stopMinMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowEmployeePause?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() heatmapEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() googleMapsEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() estimatedRoutesEnabled?: boolean;
  @ApiPropertyOptional({ enum: ['SCOPE', 'ADMINS_ONLY'] }) @IsOptional() @IsIn(['SCOPE', 'ADMINS_ONLY']) managerVisibility?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) disclosureText?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() expectedUpdatedAt?: string;
}

export class PolicyAssignmentDto {
  @ApiProperty({ enum: ['MEMBER', 'DEPARTMENT', 'ROLE'] }) @IsIn(['MEMBER', 'DEPARTMENT', 'ROLE']) targetType!: string;
  @ApiProperty() @IsString() @MaxLength(64) targetId!: string;
}

export class PolicyDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string | null;
  @ApiPropertyOptional({ enum: ['WORKING_HOURS', 'ATTENDANCE', 'TASK', 'CUSTOM'] })
  @IsOptional()
  @IsIn(['WORKING_HOURS', 'ATTENDANCE', 'TASK', 'CUSTOM'])
  scheduleType?: string;
  @ApiPropertyOptional({ description: '{ timezone?, windows: [{ day, start, end }] }' }) @IsOptional() @IsObject() schedule?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsInt() movingIntervalSeconds?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() stationaryIntervalSeconds?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() priority?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() archived?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() version?: number;
  @ApiPropertyOptional({ type: [PolicyAssignmentDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => PolicyAssignmentDto)
  assignments?: PolicyAssignmentDto[];
}

export class PlaceDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) name?: string;
  @ApiPropertyOptional({ enum: PLACE_KINDS }) @IsOptional() @IsIn(PLACE_KINDS as unknown as string[]) kind?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) address?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string | null;
  @ApiPropertyOptional({ enum: ['CIRCLE', 'POLYGON'] }) @IsOptional() @IsIn(['CIRCLE', 'POLYGON']) shape?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() latitude?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() longitude?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() radiusMeters?: number;
  @ApiPropertyOptional({ description: '[[lat, lng], ...]' }) @IsOptional() @IsArray() @ArrayMaxSize(LI_BOUNDS.polygonVertices.max) polygon?: number[][];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() geofenceEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() dwellMinutes?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() notifyOnEntry?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() notifyOnExit?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() notifyOnDwell?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsObject() workingHours?: Record<string, unknown> | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() minAccuracyMeters?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsUUID() projectId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsUUID() clientId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) googlePlaceId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) referenceCode?: string | null;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'SCHEDULED', 'INACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'SCHEDULED', 'INACTIVE', 'ARCHIVED'])
  status?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() effectiveFrom?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() effectiveTo?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsArray() @ArrayMaxSize(20) permittedMethods?: string[] | null;
  @ApiPropertyOptional() @IsOptional() @IsObject() verificationRules?: Record<string, unknown> | null;
  @ApiPropertyOptional() @IsOptional() @IsArray() @ArrayMaxSize(200) assignedDepartmentIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsArray() @ArrayMaxSize(1000) assignedEmployeeIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isTemporary?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isRemoteAuthorized?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() archived?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() version?: number;
}

export class RangeQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsISO8601() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() departmentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() userId?: string;
}

export class LiveQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() departmentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) search?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['MOVING', 'STATIONARY', 'OFFLINE', 'PAUSED', 'UNAVAILABLE', 'OUTSIDE_SCHEDULE']) status?: string;
}

export class ExportQueryDto extends RangeQueryDto {
  @ApiPropertyOptional({ enum: ['SUMMARY', 'VISITS', 'JOURNEYS', 'EVENTS', 'ATTENDANCE'] })
  @IsOptional()
  @IsIn(['SUMMARY', 'VISITS', 'JOURNEYS', 'EVENTS', 'ATTENDANCE'])
  type?: string;
  @ApiPropertyOptional({ enum: ['csv', 'pdf'] }) @IsOptional() @IsIn(['csv', 'pdf']) format?: string;
}

export class GapQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsIn(['PENDING', 'ACCEPTED', 'REJECTED']) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() userId?: string;
}

export class PlatformAvailabilityDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean;
  @ApiPropertyOptional({ enum: ['ALL', 'SELECTED'] }) @IsOptional() @IsIn(['ALL', 'SELECTED']) workspaceMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() maxRetentionDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() minIntervalSeconds?: number;
}

export class PlatformProvidersDto {
  @ApiPropertyOptional({ enum: ['NONE', 'XYZ', 'GOOGLE_MAPS'] }) @IsOptional() @IsIn(['NONE', 'XYZ', 'GOOGLE_MAPS']) tileProvider?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) googleMapId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() googlePlacesDailyLimit?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() googleRoutesDailyLimit?: number;
  @ApiPropertyOptional({ description: 'Weekly cap for one workspace (Monday 00:00 UTC); null means a quarter of a week of the platform daily cap' }) @IsOptional() @IsInt() googlePlacesWorkspaceWeeklyLimit?: number | null;
  @ApiPropertyOptional({ description: 'Weekly cap for one workspace (Monday 00:00 UTC); null means a quarter of a week of the platform daily cap' }) @IsOptional() @IsInt() googleRoutesWorkspaceWeeklyLimit?: number | null;
  @ApiPropertyOptional({ description: 'Weekly cap for one workspace (Monday 00:00 UTC); null means a quarter of a week of the platform daily cap' }) @IsOptional() @IsInt() geocodingWorkspaceWeeklyLimit?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) tileUrlTemplate?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) tileAttribution?: string | null;
  @ApiPropertyOptional({ enum: ['NONE', 'NOMINATIM', 'GOOGLE_MAPS'] }) @IsOptional() @IsIn(['NONE', 'NOMINATIM', 'GOOGLE_MAPS']) geocodingProvider?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) geocodingBaseUrl?: string | null;
  @ApiPropertyOptional({ description: 'Write-only; empty string removes it' }) @IsOptional() @IsString() @MaxLength(500) geocodingApiKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() geocodingDailyLimit?: number;
}

export class PlatformWorkspaceAccessDto {
  @ApiProperty() @IsBoolean() allowed!: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class PlatformWorkspaceQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) search?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() take?: number;
}

export class GeocodeQueryDto {
  @ApiProperty() @Type(() => Number) @IsNumber() latitude!: number;
  @ApiProperty() @Type(() => Number) @IsNumber() longitude!: number;
}

export class PlaceSearchQueryDto {
  @ApiProperty() @IsString() @MaxLength(200) input!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) sessionToken?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() latitude?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() longitude?: number;
}

export class PlaceDetailsQueryDto {
  @ApiProperty() @IsString() @MaxLength(300) placeId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) sessionToken?: string;
}

export class GoogleServiceTestDto {
  @ApiProperty({ enum: ['MAPS_JS', 'GEOCODING', 'PLACES', 'ROUTES'] }) @IsIn(['MAPS_JS', 'GEOCODING', 'PLACES', 'ROUTES']) service!: string;
}
