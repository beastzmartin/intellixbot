import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsISO8601, IsObject, IsOptional, IsString, IsUUID,
  Length, Matches, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
const bool = () => Transform(({ obj, key }) => obj[key]);

export class ListQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) @trim() search?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) type?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) plan?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) category?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) workspaceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) sort?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['asc', 'desc']) order?: 'asc' | 'desc';
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}
export class ReasonDto {
  @ApiProperty({ description: 'Recorded in the audit log' }) @IsString() @trim() @Length(5, 500) reason!: string;
}
export class ImpersonateDto extends ReasonDto {
  @ApiPropertyOptional({ description: 'How long the sign-in lasts, 5-120 minutes (default 30)' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(5) @Max(120) minutes?: number;
}
export class CreateUserDto extends ReasonDto {
  @IsString() @trim() @Length(2, 50) fullName!: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @MaxLength(25) phone?: string;
  @IsOptional() @IsBoolean() @bool() notify?: boolean;
  /** Default: the account works at once with the number. False prepares it and sends an invitation. */
  @IsOptional() @IsBoolean() @bool() direct?: boolean;
}
export class CreateCustomerWorkspaceDto extends ReasonDto {
  @IsString() @trim() @Length(2, 80) name!: string;
  @IsOptional() @IsUUID() ownerUserId?: string;
  @IsOptional() @ValidateNested() @Type(() => CreateUserDto) owner?: CreateUserDto;
  @IsOptional() @IsUUID() planId?: string;
}
export class AssignPlanDto extends ReasonDto {
  @IsUUID() planId!: string;
  @IsIn(['MONTHLY', 'QUARTERLY', 'YEARLY']) cycle!: 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
  @IsOptional() @IsInt() @Min(0) @Max(100000) seats?: number;
  @IsIn(['COMPLIMENTARY', 'PENDING_PAYMENT', 'TRIAL', 'ACTIVE']) status!: 'COMPLIMENTARY' | 'PENDING_PAYMENT' | 'TRIAL' | 'ACTIVE';
  @IsOptional() @IsISO8601() endsAt?: string;
  @IsOptional() @IsBoolean() @bool() bypassPayment?: boolean;
}
export class AssignUserPlanDto extends AssignPlanDto {
  @IsOptional() @IsUUID() workspaceId?: string;
}
export class ExtendTrialDto extends ReasonDto {
  @IsInt() @Min(1) @Max(365) days!: number;
}
export class OverridesDto extends ReasonDto {
  @IsOptional() @IsArray() @IsString({ each: true }) grant?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) revoke?: string[];
  @IsOptional() @IsObject() limits?: Record<string, number | null>;
}
export class EntitlementInput {
  @IsString() @MaxLength(60) key!: string;
  @IsOptional() @IsBoolean() @bool() enabled?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(2_000_000_000) limitValue?: number | null;
}
export class PlanDto {
  @IsString() @trim() @Length(2, 60) name!: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @Matches(/^[A-Z][A-Z0-9_]{1,30}$/) code?: string;
  @IsOptional() @IsIn(['PUBLIC', 'HIDDEN']) visibility?: string;
  @IsOptional() @IsBoolean() @bool() isCustom?: boolean;
  @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string;
  @IsOptional() @IsIn(['FIXED', 'PER_SEAT']) pricingModel?: string;
  @IsOptional() @IsInt() @Min(0) monthlyMinor?: number | null;
  @IsOptional() @IsInt() @Min(0) quarterlyMinor?: number | null;
  @IsOptional() @IsInt() @Min(0) annualMinor?: number | null;
  @IsOptional() @IsInt() @Min(0) seatMonthlyMinor?: number | null;
  @IsOptional() @IsInt() @Min(0) seatQuarterlyMinor?: number | null;
  @IsOptional() @IsInt() @Min(0) seatAnnualMinor?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(365) trialDays?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000) includedSeats?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000) minSeats?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000) maxSeats?: number | null;
  @IsOptional() @IsString() @MaxLength(40) supportLevel?: string;
  @IsOptional() @IsInt() @Min(0) sortOrder?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => EntitlementInput) entitlements?: EntitlementInput[];
}
export class UpdatePlanDto extends PlanDto {
  @IsString() @trim() @Length(5, 500) reason!: string;
  /** KEEP leaves existing subscribers on their agreed terms. */
  @IsOptional() @IsIn(['KEEP', 'MIGRATE']) existing?: 'KEEP' | 'MIGRATE';
}
export class PlanStatusDto extends ReasonDto {
  @IsIn(['DRAFT', 'PUBLISHED', 'ARCHIVED']) status!: string;
}
export class FlagDto extends ReasonDto {
  @IsIn(['ON', 'OFF', 'RULES', 'MAINTENANCE']) mode!: string;
  @IsOptional() @IsArray() @IsString({ each: true }) workspaceIds?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) excludeWorkspaceIds?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) planCodes?: string[];
  @IsOptional() @IsInt() @Min(0) @Max(100) rolloutPercent?: number;
  @IsOptional() @IsString() @MaxLength(300) message?: string;
}
export class RollbackDto extends ReasonDto {
  @IsInt() @Min(1) version!: number;
}
export class CouponDto {
  @Matches(/^[A-Za-z0-9_-]{3,30}$/) code!: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsIn(['FIXED', 'PERCENT', 'TRIAL_DAYS', 'PROMO_CREDIT']) type!: string;
  @IsInt() @Min(1) value!: number;
  @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string;
  @IsOptional() @IsISO8601() startsAt?: string;
  @IsOptional() @IsISO8601() endsAt?: string;
  @IsOptional() @IsInt() @Min(1) maxRedemptions?: number | null;
  @IsOptional() @IsInt() @Min(1) perCustomerLimit?: number;
  @IsOptional() @IsArray() @IsString({ each: true }) planIds?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) moduleCodes?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) customerIds?: string[];
  @IsOptional() @IsBoolean() @bool() firstPurchaseOnly?: boolean;
  @IsOptional() @IsInt() @Min(0) minimumMinor?: number;
  @IsOptional() @IsInt() @Min(1) @Max(36) durationCycles?: number;
  @IsOptional() @IsBoolean() @bool() isActive?: boolean;
}
export class WalletAdjustDto extends ReasonDto {
  @IsIn(['CASH', 'PREPAID', 'PROMO']) kind!: 'CASH' | 'PREPAID' | 'PROMO';
  @IsIn(['CREDIT', 'DEBIT']) direction!: 'CREDIT' | 'DEBIT';
  @IsInt() @Min(1) @Max(1_000_000_000) amountMinor!: number;
  @IsString() @Length(8, 80) idempotencyKey!: string;
}
export class AdjustUserWalletDto extends WalletAdjustDto {
  @IsOptional() @IsUUID() workspaceId?: string;
}
export class WalletAlertDto extends ReasonDto {
  @IsIn(['CASH', 'PREPAID', 'PROMO']) kind!: 'CASH' | 'PREPAID' | 'PROMO';
  @IsOptional() @IsInt() @Min(0) alertMinor?: number | null;
}
export class UsageRateDto extends ReasonDto {
  @IsInt() @Min(0) amountMinor!: number;
  @IsInt() @Min(1) unitSize!: number;
  @IsBoolean() @bool() restrictWhenEmpty!: boolean;
  @IsBoolean() @bool() isActive!: boolean;
}
export class OfflinePaymentDto extends ReasonDto {
  @IsIn(['SUBSCRIPTION', 'SEATS', 'WALLET']) purpose!: 'SUBSCRIPTION' | 'SEATS' | 'WALLET';
  @IsOptional() @IsUUID() planId?: string;
  @IsOptional() @IsIn(['MONTHLY', 'QUARTERLY', 'YEARLY']) cycle?: 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
  @IsOptional() @IsInt() @Min(0) seats?: number;
  @IsOptional() @IsInt() @Min(100) amountMinor?: number;
  @IsString() @trim() @Length(4, 80) reference!: string;
}
export class RefundDto extends ReasonDto {
  @IsInt() @Min(1) amountMinor!: number;
  @IsString() @Length(8, 80) idempotencyKey!: string;
}
export class TicketUpdateDto {
  @IsOptional() @IsIn(['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED']) status?: string;
  @IsOptional() @IsIn(['LOW', 'NORMAL', 'HIGH', 'URGENT']) priority?: string;
  @IsOptional() @IsUUID() assigneeId?: string | null;
}
export class TicketReplyDto {
  @IsString() @trim() @Length(1, 5000) body!: string;
  @IsOptional() @IsBoolean() @bool() internal?: boolean;
}
export class SupportAccessDto extends ReasonDto {
  @IsUUID() workspaceId!: string;
  @IsOptional() @IsUUID() ticketId?: string;
  @IsArray() @IsIn(['SETTINGS', 'MEMBERS', 'DELIVERY', 'TASK_METADATA'], { each: true }) scope!: string[];
  @IsInt() @Min(1) @Max(72) hours!: number;
}
export class AnnouncementDto {
  @IsIn(['MAINTENANCE', 'NEW_FEATURE', 'RENEWAL', 'PROMOTION', 'SECURITY', 'INCIDENT']) type!: string;
  @IsString() @trim() @Length(3, 120) title!: string;
  @IsString() @trim() @Length(3, 2000) body!: string;
  @IsOptional() @IsString() @Matches(/^(\/|https:\/\/)/) @MaxLength(300) actionUrl?: string;
  @IsIn(['ALL', 'WORKSPACES', 'PLANS', 'TRIAL', 'PAID', 'ROLES']) audience!: string;
  @IsOptional() @IsArray() @IsString({ each: true }) targets?: string[];
  @IsArray() @IsIn(['IN_APP', 'EMAIL', 'WHATSAPP'], { each: true }) channels!: string[];
  @IsOptional() @IsISO8601() startsAt?: string;
  @IsOptional() @IsISO8601() endsAt?: string;
}
export class AdminDto extends ReasonDto {
  @IsUUID() userId!: string;
  @IsUUID() roleId!: string;
}
export class AdminUpdateDto extends ReasonDto {
  @IsOptional() @IsUUID() roleId?: string;
  @IsOptional() @IsIn(['ACTIVE', 'SUSPENDED', 'REVOKED']) status?: string;
}
export class PlatformRoleDto extends ReasonDto {
  @IsString() @trim() @Length(2, 60) name!: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsArray() @IsString({ each: true }) permissions!: string[];
}
export class SettingsDto extends ReasonDto {
  @IsObject() values!: Record<string, unknown>;
}
export class CustomerDto {
  @IsOptional() @IsString() @trim() @Length(1, 120) name?: string;
  @IsOptional() @IsString() @MaxLength(160) companyName?: string;
  @IsOptional() @IsEmail() billingEmail?: string;
  @IsOptional() @IsString() @MaxLength(25) billingPhone?: string;
  @IsOptional() @IsString() @MaxLength(30) taxId?: string;
  @IsOptional() @IsObject() address?: Record<string, string>;
}
export class AdminCustomerDto extends CustomerDto {
  @IsOptional() @IsBoolean() @bool() isEnterprise?: boolean;
}
export class NoteDto {
  @IsString() @trim() @Length(1, 2000) body!: string;
}
export class AffiliateUpdateDto extends ReasonDto {
  @IsOptional() @IsIn(['APPROVED', 'REJECTED', 'SUSPENDED']) status?: string;
  @IsOptional() @IsInt() @Min(0) @Max(9000) commissionBps?: number | null;
}
export class PayoutUpdateDto extends ReasonDto {
  @IsIn(['APPROVED', 'PAID', 'REJECTED']) status!: string;
  @IsOptional() @IsString() @MaxLength(80) reference?: string;
}
export class UpdatePlatformIntegrationDto extends ReasonDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @trim() @Length(2, 80) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() @bool() isEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsObject() config?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsObject() credentials?: Record<string, string | null>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() @bool() rotateCredentials?: boolean;
}
export class TogglePlatformIntegrationDto extends ReasonDto {
  @ApiProperty() @IsBoolean() @bool() enabled!: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() @bool() force?: boolean;
}
export class IntegrationAuditQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) integrationKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) action?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) status?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}
export class AuthLogQueryDto extends ListQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) userId?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['SUCCESS', 'FAILURE']) result?: 'SUCCESS' | 'FAILURE';
  @ApiPropertyOptional() @IsOptional() @IsIn(['true', 'false']) suspicious?: 'true' | 'false';
}

export const ATTENDANCE_PLATFORM_METHODS = [
  'WEB',
  'MOBILE',
  'GPS',
  'QR',
  'SELFIE',
  'OFFLINE_SYNC',
  'MANUAL',
  'BIOMETRIC_WEBHOOK',
] as const;

export const ATTENDANCE_DEVICE_TRUST_MODES = [
  'OFF',
  'OPTIONAL_REGISTER',
  'REQUIRED_EXISTING',
  'REQUIRE_APPROVAL',
] as const;

export const ATTENDANCE_MAINTENANCE_ACTIONS = [
  'INVALIDATE_GOVERNANCE_CACHE',
  'RECOMPUTE_ATTENDANCE_SUMMARIES',
  'PURGE_EXPIRED_EVIDENCE',
  'REPAIR_STALE_OUTBOX_MARKERS',
] as const;

export class UpdateAttendancePlatformDto extends ReasonDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() @bool() enabled?: boolean;
  @ApiPropertyOptional({ isArray: true })
  @IsOptional()
  @IsArray()
  @IsIn(ATTENDANCE_PLATFORM_METHODS, { each: true })
  allowedMethods?: string[];
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(720) defaultOfflineMaxHours?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) maxOfflineBatchSize?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() @bool() locationConsentRequired?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(3650) maxLocationRetentionDays?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) maxSelfieRetentionDays?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(64) @Max(10240) maxSelfieSizeKb?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(25) maxTrustedDevicesPerEmployee?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) maxPoliciesPerWorkspace?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) maxShiftsPerWorkspace?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(2000) maxLocationsPerWorkspace?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) maxBulkOperationRecords?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) maxImportRows?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() @bool() enforceMockLocationBlock?: boolean;
  @ApiPropertyOptional({ enum: ATTENDANCE_DEVICE_TRUST_MODES })
  @IsOptional()
  @IsIn(ATTENDANCE_DEVICE_TRUST_MODES)
  minDeviceTrustMode?: 'OFF' | 'OPTIONAL_REGISTER' | 'REQUIRED_EXISTING' | 'REQUIRE_APPROVAL';
  @ApiPropertyOptional() @IsOptional() @IsBoolean() @bool() requireSelfieChallenge?: boolean;
  @ApiPropertyOptional({ isArray: true })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  trustedProxyCidrs?: string[];
  @ApiPropertyOptional() @IsOptional() @IsIn(['INHERIT', 'READ_ONLY', 'BLOCKED']) expiredAccess?: 'INHERIT' | 'READ_ONLY' | 'BLOCKED';
}

export class AttendanceRestrictionsDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() @bool() suspended?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(240) @trim() suspensionReason?: string | null;
  @ApiPropertyOptional({ isArray: true })
  @IsOptional()
  @IsArray()
  @IsIn(ATTENDANCE_PLATFORM_METHODS, { each: true })
  disallowedMethods?: string[];
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(720) offlineMaxHours?: number | null;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) maxOfflineBatchSize?: number | null;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) maxBulkOperationRecords?: number | null;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) maxImportRows?: number | null;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(3650) maxLocationRetentionDays?: number | null;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) maxSelfieRetentionDays?: number | null;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(25) maxTrustedDevicesPerEmployee?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() @bool() forceMockLocationBlock?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() @bool() forceLocationConsentRequired?: boolean;
  @ApiPropertyOptional({ enum: ATTENDANCE_DEVICE_TRUST_MODES })
  @IsOptional()
  @IsIn(ATTENDANCE_DEVICE_TRUST_MODES)
  minDeviceTrustMode?: 'OFF' | 'OPTIONAL_REGISTER' | 'REQUIRED_EXISTING' | 'REQUIRE_APPROVAL' | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(400) @trim() notes?: string | null;
}

export class UpdateWorkspaceAttendanceGovernanceDto extends ReasonDto {
  @ApiPropertyOptional({ isArray: true }) @IsOptional() @IsArray() @IsString({ each: true }) grant?: string[];
  @ApiPropertyOptional({ isArray: true }) @IsOptional() @IsArray() @IsString({ each: true }) revoke?: string[];
  @ApiPropertyOptional() @IsOptional() @IsObject() limits?: Record<string, number | null>;
  @ApiPropertyOptional({ type: AttendanceRestrictionsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AttendanceRestrictionsDto)
  attendanceRestrictions?: AttendanceRestrictionsDto;
}

export class AttendanceWorkspaceMaintenanceDto extends ReasonDto {
  @ApiProperty({ enum: ATTENDANCE_MAINTENANCE_ACTIONS })
  @IsIn(ATTENDANCE_MAINTENANCE_ACTIONS)
  action!: 'INVALIDATE_GOVERNANCE_CACHE' | 'RECOMPUTE_ATTENDANCE_SUMMARIES' | 'PURGE_EXPIRED_EVIDENCE' | 'REPAIR_STALE_OUTBOX_MARKERS';
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(90) lookbackDays?: number;
}

export class AttendanceWorkspacesQueryDto extends ListQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) billingMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['ALL', 'HEALTHY', 'ATTENTION', 'SUSPENDED', 'UNSUBSCRIBED']) health?: string;
}

export class AttendanceAuditQueryDto extends ListQuery {}
