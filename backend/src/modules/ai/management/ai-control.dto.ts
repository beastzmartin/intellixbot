import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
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
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { MODEL_ID_PATTERN } from '../core/ai.constants';
import { WorkspaceAiSettingsDto } from '../dto/ai.dto';
import {
  LIMIT_METRICS,
  LIMIT_PERIODS,
  POLICY_RULE_PATTERN,
  POLICY_SCOPES,
  ROUTING_PROFILES,
  SELECTION_STRATEGIES,
} from './control.core';
import { USAGE_DIMENSIONS } from './ai-analytics.service';

export class ReasonDto {
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}

export class KillSwitchDto extends ReasonDto {
  @IsBoolean() enabled!: boolean;
}

export class RotateKeyDto extends ReasonDto {
  @IsString() @IsNotEmpty() @MaxLength(300) apiKey!: string;
}

export class KeyStateDto extends ReasonDto {
  @IsBoolean() disabled!: boolean;
}

class PrivacyDto {
  @IsOptional() @IsBoolean() storePreviews?: boolean;
  @IsOptional() @IsInt() @Min(50) @Max(2000) previewChars?: number;
  @IsOptional() @IsInt() @Min(1) @Max(90) previewRetentionDays?: number;
  @IsOptional() @IsInt() @Min(90) @Max(3650) requestRetentionDays?: number;
}

export class ControlSettingsDto extends ReasonDto {
  @IsOptional() @IsInt() @Min(0) @Max(100000) defaultMarkupBps?: number;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(100, { each: true })
  budgetAlertPercents?: number[];
  @IsOptional() @IsNumber() @Min(0) @Max(1000000) lowCreditUsd?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(1000000) providerLowCreditUsd?: number;
  @IsOptional() @IsBoolean() adminAlertEmails?: boolean;
  @IsOptional() @IsInt() @Min(2) @Max(1000) providerFailureThreshold?: number;
  @IsOptional() @ValidateNested() @Type(() => PrivacyDto) privacy?: PrivacyDto;
  @IsOptional() @IsNumber() @Min(0) @Max(100) fixedFeeUsd?: number;
  /** { "<feature or group>": rate in basis points } (10 000 = 1×). */
  @IsOptional() @IsObject() featureRates?: Record<string, number>;
}

export class FxRateDto extends ReasonDto {
  @IsNumber() @Min(0.000001) @Max(10000) rate!: number;
  @IsOptional() @IsDateString() effectiveFrom?: string;
  @IsOptional() @IsString() @MaxLength(200) note?: string;
}

export class PolicyDto {
  @IsString() @Matches(POLICY_RULE_PATTERN) featureRule!: string;
  @IsIn(POLICY_SCOPES as unknown as string[]) scopeType!: (typeof POLICY_SCOPES)[number];
  @IsOptional() @IsString() @MaxLength(100) scopeId?: string | null;
  @IsIn(['ALLOW', 'DENY']) effect!: 'ALLOW' | 'DENY';
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class PlatformPolicyDto extends PolicyDto {
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}

export class LimitDto {
  @IsString() @IsNotEmpty() @MaxLength(80) name!: string;
  @IsOptional() @IsString() @Matches(POLICY_RULE_PATTERN) featureRule?: string | null;
  @IsIn(POLICY_SCOPES as unknown as string[]) scopeType!: (typeof POLICY_SCOPES)[number];
  @IsOptional() @IsString() @MaxLength(100) scopeId?: string | null;
  @IsIn(LIMIT_METRICS as unknown as string[]) metric!: (typeof LIMIT_METRICS)[number];
  @IsIn(LIMIT_PERIODS as unknown as string[]) period!: (typeof LIMIT_PERIODS)[number];
  @IsOptional() @IsBoolean() perMember?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(28) resetAnchorDay?: number | null;
  @IsNumber() @Min(0) @Max(1000000000) limitValue!: number;
  @IsOptional() @IsIn(['HARD', 'SOFT']) enforcement?: 'HARD' | 'SOFT';
  @IsOptional() @IsInt() @Min(1) @Max(100) alertAtPct?: number | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class PlatformLimitDto extends LimitDto {
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}

export class RouteDto extends ReasonDto {
  @IsOptional() @IsString() @Matches(MODEL_ID_PATTERN) primaryModel?: string | null;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @Matches(MODEL_ID_PATTERN, { each: true })
  fallbackModels?: string[];
  @IsOptional()
  @IsIn(ROUTING_PROFILES as unknown as string[])
  profile?: (typeof ROUTING_PROFILES)[number];
  @IsOptional() @IsNumber() @Min(0) @Max(10000) maxPromptPerMillion?: number | null;
  @IsOptional() @IsNumber() @Min(0) @Max(10000) maxOutputPerMillion?: number | null;
  @IsOptional() @IsInt() @Min(16) @Max(32000) maxOutputTokens?: number | null;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) providerOnly?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) providerIgnore?: string[];
  @IsOptional() @IsNumber() @Min(0) @Max(1.5) temperature?: number | null;
  @IsOptional() @IsIn(['NONE', 'LOW', 'MEDIUM', 'HIGH', null]) reasoningEffort?:
    'NONE' | 'LOW' | 'MEDIUM' | 'HIGH' | null;
  @IsOptional() @IsInt() @Min(2000) @Max(180000) timeoutMs?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(5) maxRetries?: number | null;
  @ApiPropertyOptional({
    enum: ['AUTO', 'OPENROUTER', 'GROQ'],
    nullable: true,
    description: 'Provider routing for this feature; null follows the platform strategy',
  })
  @IsOptional()
  @IsIn(['AUTO', 'OPENROUTER', 'GROQ', null])
  routingStrategy?: 'AUTO' | 'OPENROUTER' | 'GROQ' | null;
  @ApiPropertyOptional({
    enum: SELECTION_STRATEGIES,
    description:
      'Candidate ordering strategy: PRIMARY_WITH_FALLBACK, COST_FIRST or LATENCY_FIRST',
  })
  @IsOptional()
  @IsIn(SELECTION_STRATEGIES as unknown as string[])
  selectionStrategy?: (typeof SELECTION_STRATEGIES)[number];
  @ApiPropertyOptional({
    nullable: true,
    description:
      'Optimistic concurrency token: previous route updatedAt ISO timestamp, or "NONE" when creating',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  expectedUpdatedAt?: string | null;
  @ApiPropertyOptional({
    nullable: true,
    description: 'Allow a failure to move to another provider; null follows the platform setting',
  })
  @IsOptional()
  @IsBoolean()
  crossProviderFallback?: boolean | null;
}

export class ModelUpdateDto extends ReasonDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsString() @MaxLength(80) label?: string | null;
  @IsOptional() @IsIn(['ECONOMY', 'BALANCED', 'QUALITY', null, '']) tier?: string | null;
  @IsOptional() @IsString() @MaxLength(500) notes?: string | null;
  @IsOptional() @IsBoolean() allowListed?: boolean;
}

export class ModelOverrideByIdDto extends ModelUpdateDto {
  @IsString() @Matches(MODEL_ID_PATTERN) modelId!: string;
}

export class DefaultsDto extends ReasonDto {
  @IsOptional() @IsString() @Matches(MODEL_ID_PATTERN) defaultTextModel?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @Matches(MODEL_ID_PATTERN, { each: true })
  textFallbackModels?: string[];
  @IsOptional() @IsString() @Matches(MODEL_ID_PATTERN) defaultTranscriptionModel?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @Matches(MODEL_ID_PATTERN, { each: true })
  transcriptionFallbackModels?: string[];
}

export class VoiceSettingsDto extends ReasonDto {
  @IsOptional() @IsBoolean() transcriptionEnabled?: boolean;
  @IsOptional() @IsBoolean() deviceDictationEnabled?: boolean;
  @IsOptional() @IsBoolean() transcriptionPaidFallback?: boolean;
  @IsOptional() @IsInt() @Min(5) @Max(7_200) maxAudioSeconds?: number;
  @IsOptional() @IsInt() @Min(1) @Max(64) maxConcurrentTranscriptions?: number;
  @IsOptional() @IsInt() @Min(0) @Max(500) transcriptionQueueLimit?: number;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsIn(['auto', 'en', 'hi', 'bn', 'hinglish', 'as'], { each: true })
  voiceLanguages?: string[];
}

export const MODEL_CAPABILITY_FILTERS = [
  'text',
  'reasoning',
  'vision',
  'transcription',
  'translation',
  'speech',
  'structured_outputs',
  'tools',
] as const;

export class ModelsQueryDto {
  @IsOptional()
  @IsIn(['TEXT', 'TRANSCRIPTION', 'SPEECH', 'MODERATION'])
  kind?: 'TEXT' | 'TRANSCRIPTION' | 'SPEECH' | 'MODERATION';
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.toUpperCase() : value))
  @IsIn(['OPENROUTER', 'GROQ'])
  provider?: 'OPENROUTER' | 'GROQ';
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.toUpperCase() : value))
  @IsIn(['AVAILABLE', 'UNAVAILABLE', 'ALL'])
  availability?: 'AVAILABLE' | 'UNAVAILABLE' | 'ALL';
  @IsOptional()
  @IsIn(MODEL_CAPABILITY_FILTERS as unknown as string[])
  capability?: (typeof MODEL_CAPABILITY_FILTERS)[number];
  @IsOptional() @IsString() @MaxLength(80) search?: string;
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeUnavailable?: boolean;
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  onlyEnabled?: boolean;
}

export class PlanAllowanceDto extends ReasonDto {
  @IsNumber() @Min(0) @Max(100000) monthlyIncludedUsd!: number;
  @IsNumber() @Min(0) @Max(100000) trialUsd!: number;
  @IsInt() @Min(1) @Max(365) trialDays!: number;
  @IsBoolean() enforceCredits!: boolean;
  @IsOptional() @IsBoolean() aiIncluded?: boolean;
}

export class AddonPlanDto extends ReasonDto {
  @IsString() @Matches(/^[a-z0-9][a-z0-9_-]{1,40}$/) code!: string;
  @IsString() @IsNotEmpty() @MaxLength(80) name!: string;
  @IsOptional() @IsString() @MaxLength(400) description?: string | null;
  @IsNumber() @Min(0.000001) @Max(100000) creditsUsd!: number;
  @IsNumber() @Min(0) @Max(10000000) price!: number;
  @IsOptional() @IsString() @Matches(/^[A-Za-z]{3}$/) currency?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100000) markupBps?: number;
  @IsOptional() @IsIn(['DRAFT', 'PUBLISHED', 'ARCHIVED']) status?: string;
  @IsOptional() @IsInt() @Min(0) @Max(1000) sortOrder?: number;
}

export class DecideOrderDto extends ReasonDto {
  @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
}

export class AdjustCreditsDto extends ReasonDto {
  @IsNumber() @Min(-100000) @Max(100000) amountUsd!: number;
  /** Sent by the client once per intended adjustment, so a double click or a retry adjusts once. */
  @IsString() @Matches(/^[A-Za-z0-9_-]{8,80}$/) idempotencyKey!: string;
}

export class AccountOptionsDto extends ReasonDto {
  @IsOptional() @IsIn(['CREDITS', 'BUDGET', 'USAGE', 'FREE', null]) modeOverride?:
    'CREDITS' | 'BUDGET' | 'USAGE' | 'FREE' | null;
  @IsOptional() @IsNumber() @Min(0) @Max(100000) lowBalanceUsd?: number | null;
  @IsOptional() @IsBoolean() unlimited?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(100000) markupBps?: number | null;
  @IsOptional() @IsNumber() @Min(0) @Max(100) fixedFeeUsd?: number | null;
  @IsOptional() @IsObject() featureRates?: Record<string, number> | null;
  @IsOptional() @IsString() @MaxLength(400) pricingNote?: string | null;
}

/** The workspace AI settings, set by a platform administrator with a reason. */
export class WorkspaceSettingsAdminDto extends WorkspaceAiSettingsDto {
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}

export class RefundDto extends ReasonDto {
  @IsUUID() entryId!: string;
}

export class BillingRequestDto {
  @IsIn(['CREDITS', 'LIMIT_INCREASE']) kind!: 'CREDITS' | 'LIMIT_INCREASE';
  @IsString() @MinLength(3) @MaxLength(1000) message!: string;
  @IsOptional() @IsNumber() @Min(0.01) @Max(100000) creditsUsd?: number;
  @IsOptional() @IsUUID() limitId?: string;
  @IsOptional() @IsNumber() @Min(0) @Max(1000000000) requestedLimitValue?: number;
  @IsOptional() @IsString() @MaxLength(120) paymentReference?: string;
}

export class DecideBillingRequestDto extends ReasonDto {
  @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  /** CREDITS: the credit actually granted (defaults to what was asked). */
  @IsOptional() @IsNumber() @Min(0.000001) @Max(100000) creditsUsd?: number;
  /** LIMIT_INCREASE: the new limit value (defaults to what was asked). */
  @IsOptional() @IsNumber() @Min(0) @Max(1000000000) limitValue?: number;
  /** Issue a paid invoice for the payment confirmed outside the app. */
  @IsOptional() @IsNumber() @Min(0) @Max(100000000) invoiceAmount?: number;
  @IsOptional() @IsIn(['INR', 'USD']) invoiceCurrency?: 'INR' | 'USD';
}

export class BillingRequestsQueryDto {
  @IsOptional() @IsIn(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']) status?: string;
  @IsOptional() @IsIn(['CREDITS', 'LIMIT_INCREASE']) kind?: string;
  @IsOptional() @IsUUID() workspaceId?: string;
}

export class UsageInvoiceDto extends ReasonDto {
  @IsUUID() workspaceId!: string;
  @IsString() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month!: string;
  @IsIn(['INR', 'USD']) currency!: 'INR' | 'USD';
}

export class TrendQueryDto {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsUUID() workspaceId?: string;
  @IsOptional() @IsString() @MaxLength(80) feature?: string;
  @IsIn(['day', 'week', 'month', 'year']) granularity!: 'day' | 'week' | 'month' | 'year';
}

export class WorkspaceListQueryDto {
  @IsOptional() @IsString() @MaxLength(80) search?: string;
  @IsOptional() @IsIn(['CREDITS', 'BUDGET', 'USAGE', 'FREE']) mode?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class UsageFilterDto {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsUUID() workspaceId?: string;
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @IsString() @MaxLength(80) feature?: string;
  @IsOptional() @IsString() @Matches(MODEL_ID_PATTERN) model?: string;
  @IsOptional() @IsIn(['PENDING', 'SUCCESS', 'FAILED', 'CACHED', 'REJECTED']) status?: string;
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.toUpperCase() : value))
  @IsIn(['OPENROUTER', 'GROQ'])
  transportProvider?: 'OPENROUTER' | 'GROQ';
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.toUpperCase() : value))
  @IsIn(['PLATFORM', 'WORKSPACE'])
  keySource?: 'PLATFORM' | 'WORKSPACE';
}

export class BreakdownQueryDto extends UsageFilterDto {
  @IsIn(USAGE_DIMENSIONS as unknown as string[]) by!: (typeof USAGE_DIMENSIONS)[number];
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(400) limit?: number;
}

export class RequestLogQueryDto extends UsageFilterDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @Type(() => Boolean) @IsBoolean() errorsOnly?: boolean;
}

export class AlertsQueryDto {
  @IsOptional() @IsIn(['OPEN', 'ACKNOWLEDGED', 'RESOLVED']) status?: string;
  @IsOptional() @IsString() @MaxLength(40) kind?: string;
  @IsOptional() @IsUUID() workspaceId?: string;
}

export class SmokeTestDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.toUpperCase() : value))
  @IsIn(['OPENROUTER', 'GROQ'])
  provider?: 'OPENROUTER' | 'GROQ';
  @IsOptional() @IsBoolean() includeTranscription?: boolean;
  @IsOptional() @IsString() @Matches(MODEL_ID_PATTERN) textModel?: string;
  @IsOptional() @IsString() @Matches(MODEL_ID_PATTERN) transcriptionModel?: string;
}

export const CONTROLLED_TEST_MODES = [
  'TEXT',
  'STRUCTURED_JSON',
  'TRANSCRIPTION',
  'TRANSLATION',
  'SPEECH',
  'VISION',
  'ROUTE_CHECK',
] as const;

export class ControlledTestPreflightDto {
  @IsIn(CONTROLLED_TEST_MODES as unknown as string[])
  mode!: (typeof CONTROLLED_TEST_MODES)[number];
  @IsUUID() workspaceId!: string;
  @IsOptional() @IsString() @MaxLength(80) feature?: string;
  @IsOptional() @IsString() @Matches(MODEL_ID_PATTERN) model?: string;
}

export class ControlledTestDto extends ControlledTestPreflightDto {
  @IsOptional() @IsString() @MaxLength(12_000) prompt?: string;
  @IsOptional() @IsObject() schema?: Record<string, unknown>;
  /** Optional base64 audio for TRANSCRIPTION/TRANSLATION; synthetic 1s WAV used when omitted. */
  @IsOptional() @IsString() @MaxLength(12_000_000) audioBase64?: string;
  /** Optional base64 PNG/JPEG/WebP for VISION; synthetic 32x32 PNG used when omitted. */
  @IsOptional() @IsString() @MaxLength(12_000_000) imageBase64?: string;
  @IsOptional() @IsString() @MaxLength(40) imageMimeType?: string;
  @IsOptional() @IsString() @MaxLength(16) language?: string;
  @IsOptional() @IsString() @MaxLength(40) voice?: string;
  @IsOptional() @IsInt() @Min(16) @Max(2_000) maxOutputTokens?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(1.5) temperature?: number;
}

export class AuditHistoryQueryDto {
  @IsOptional() @IsString() @MaxLength(40) targetType?: string;
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.toUpperCase() : value))
  @IsIn(['OPENROUTER', 'GROQ'])
  provider?: 'OPENROUTER' | 'GROQ';
  @IsOptional() @IsUUID() workspaceId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

class DraftDto {
  @IsString() @MaxLength(20000) system!: string;
  @IsString() @IsNotEmpty() @MaxLength(20000) user!: string;
}

export class PlaygroundDto {
  @IsString() @Matches(/^[a-z][a-z0-9_.]{1,80}$/) templateKey!: string;
  @IsOptional() @IsInt() @Min(1) version?: number;
  @IsOptional() @ValidateNested() @Type(() => DraftDto) draft?: DraftDto;
  @IsObject() variables!: Record<string, string>;
  @IsArray() @ArrayMaxSize(3) @Matches(MODEL_ID_PATTERN, { each: true }) models!: string[];
  @IsOptional() @IsObject() schema?: Record<string, unknown>;
  @IsOptional() @IsInt() @Min(16) @Max(4000) maxOutputTokens?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(1.5) temperature?: number;
}

export class AccountsQueryDto {
  @IsOptional() @IsString() @MaxLength(80) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class EntriesQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsString() @MaxLength(30) type?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}

export class AddonRequestDto {
  @IsUUID() addonPlanId!: string;
  @IsOptional() @IsString() @MaxLength(400) note?: string;
}

export class ExplainQueryDto {
  @IsUUID() workspaceId!: string;
  @IsUUID() userId!: string;
}

export class ExportQueryDto extends UsageFilterDto {
  @IsIn(['requests', 'workspaces', 'members', 'features', 'models', 'credits'])
  dataset!: 'requests' | 'workspaces' | 'members' | 'features' | 'models' | 'credits';
}
