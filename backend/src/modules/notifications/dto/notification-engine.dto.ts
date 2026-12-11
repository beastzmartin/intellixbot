import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { IsEntityId } from '../../../common/dto/id-validators';

const CHANNELS = ['IN_APP', 'EMAIL', 'WHATSAPP', 'WEB_PUSH', 'MOBILE_PUSH'] as const;
const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
const ROUTING_MODES = ['ALL_SELECTED', 'PRIMARY_ONLY', 'PRIMARY_WITH_FAILOVER'] as const;

export class CreateSmtpProviderDto {
  @ApiProperty() @IsString() @IsNotEmpty() name!: string;
  @ApiProperty() @IsString() @IsNotEmpty() host!: string;
  @ApiProperty() @IsInt() @Min(1) @Max(65535) port!: number;
  @ApiPropertyOptional({ enum: ['SSL_TLS', 'STARTTLS', 'NONE'] })
  @IsOptional() @IsIn(['SSL_TLS', 'STARTTLS', 'NONE']) encryptionMode?: 'SSL_TLS' | 'STARTTLS' | 'NONE';
  @ApiPropertyOptional() @IsOptional() @IsString() username?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() password?: string;
  @ApiProperty() @IsString() @IsNotEmpty() senderEmail!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() senderName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() replyToEmail?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1000) @Max(60000) timeoutMs?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) rateLimitPerMinute?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) dailyLimit?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPrimary?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isFallback?: boolean;
}

export class UpdateNotificationProviderDto {
  @ApiPropertyOptional() @IsOptional() @IsString() name?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPrimary?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isFallback?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) rateLimitPerMinute?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) dailyLimit?: number;
  @ApiPropertyOptional() @IsOptional() @IsObject() config?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsObject() credentials?: Record<string, string>;
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
}

export class ToggleProviderDto {
  @ApiProperty() @IsBoolean() enabled!: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
}

export class TestSendEmailDto {
  @ApiProperty() @IsString() @IsNotEmpty() toEmail!: string;
}

export class TestSendWhatsAppDto {
  @ApiProperty() @IsString() @IsNotEmpty() toPhone!: string;
  @ApiProperty() @IsString() @IsNotEmpty() templateName!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() languageCode?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) bodyParams?: string[];
}

export class UpdatePlatformChannelConfigDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isForcedDisabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isAvailableToWorkspace?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) dailyLimit?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) monthlyLimit?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) rateLimitPerMinute?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100) quotaWarningThresholdPct?: number;
  @ApiPropertyOptional() @IsOptional() @IsIn(['BLOCK', 'FALLBACK_IN_APP', 'NOTIFY_ADMIN']) quotaExhaustedAction?: string;
  @ApiPropertyOptional({ enum: ROUTING_MODES }) @IsOptional() @IsIn(ROUTING_MODES) routingMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() primaryChannel?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() fallbackChannel?: string | null;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) mandatoryCategories?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
}

export class EmergencyKillSwitchDto {
  @ApiProperty() @IsBoolean() disabled!: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
}

export class UpdatePlatformWorkspacePolicyDto {
  @ApiProperty({ enum: CHANNELS }) @IsIn(CHANNELS) channel!: 'IN_APP' | 'EMAIL' | 'WHATSAPP' | 'WEB_PUSH' | 'MOBILE_PUSH';
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isForcedDisabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isAvailableToWorkspace?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) dailyLimit?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) monthlyLimit?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) rateLimitPerMinute?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100) quotaWarningThresholdPct?: number;
  @ApiPropertyOptional() @IsOptional() @IsIn(['BLOCK', 'FALLBACK_IN_APP', 'NOTIFY_ADMIN']) quotaExhaustedAction?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
}

export class UpdateSystemSettingsDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(7) @Max(3650) defaultRetentionDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(5) @Max(500) maxQueueBatchSize?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1000) @Max(60000) workerPollIntervalMs?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(10) maxRetryAttempts?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(10) @Max(3600) retryBaseBackoffSeconds?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(72) quietHoursMaxDeferHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requireWhatsAppConsent?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() includeEmailUnsubscribeLink?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowWorkspaceTemplates?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowWhatsAppWorkspaceMapping?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() defaultDigestTime?: string;
}

export class UpdatePlatformEventDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPlatformEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPlatformMandatory?: boolean;
  @ApiPropertyOptional({ enum: ['MANDATORY', 'OPTIONAL'] }) @IsOptional() @IsIn(['MANDATORY', 'OPTIONAL']) classification?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() defaultEnabled?: boolean;
  @ApiPropertyOptional({ enum: PRIORITIES }) @IsOptional() @IsIn(PRIORITIES) defaultPriority?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) availableChannels?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) defaultChannels?: string[];
}

export class UpsertNotificationTemplateDto {
  @ApiProperty() @IsString() @IsNotEmpty() eventKey!: string;
  @ApiProperty({ enum: CHANNELS }) @IsIn(CHANNELS) channel!: string;
  @ApiPropertyOptional({ default: 'en' }) @IsOptional() @IsString() language?: string;
  @ApiProperty() @IsString() @IsNotEmpty() name!: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isLocked?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() subject?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() htmlBody?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() textBody?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() titleTemplate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() bodyTemplate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() actionLabel?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() deepLinkTemplate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() icon?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() priorityOverride?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() providerTemplateName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() providerCategory?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() providerApprovalStatus?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) headerParams?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) bodyParams?: string[];
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() buttonParams?: any[];
  @ApiPropertyOptional() @IsOptional() @IsObject() brandingConfig?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsString() changeReason?: string;
}

export class PreviewTemplateDto {
  @ApiProperty() @IsString() @IsNotEmpty() eventKey!: string;
  @ApiProperty({ enum: CHANNELS }) @IsIn(CHANNELS) channel!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() language?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() templateId?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() variables?: Record<string, any>;
}

export class DeliveryFilterQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsEntityId() workspaceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() channel?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() eventKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsEntityId() userId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() search?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() to?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
  @ApiPropertyOptional({ enum: ['INTELLIX_OFFICIAL', 'WORKSPACE_OWN'] }) @IsOptional() @IsIn(['INTELLIX_OFFICIAL', 'WORKSPACE_OWN']) actualSender?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['FREE', 'INCLUDED', 'WORKSPACE_OWNED', 'PLATFORM_PROVIDED']) billingMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) errorCode?: string;
  /** Event key prefix such as `task.` or `attendance.` */
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) eventPrefix?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) correlationId?: string;
}

export class SenderModeDto {
  @ApiProperty({ enum: ['EMAIL', 'WHATSAPP'] }) @IsIn(['EMAIL', 'WHATSAPP']) channel!: 'EMAIL' | 'WHATSAPP';
  @ApiProperty({ enum: ['INTELLIX_OFFICIAL', 'WORKSPACE_OWN', 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK'] })
  @IsIn(['INTELLIX_OFFICIAL', 'WORKSPACE_OWN', 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK'])
  mode!: 'INTELLIX_OFFICIAL' | 'WORKSPACE_OWN' | 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK';
  /** Required when the mode can use the paid official sender and a price is active. */
  @ApiPropertyOptional() @IsOptional() @IsBoolean() acknowledgeCharges?: boolean;
}

export class ResolveUnknownOutcomeDto {
  @ApiProperty({ enum: ['SENT', 'NOT_SENT'] }) @IsIn(['SENT', 'NOT_SENT']) outcome!: 'SENT' | 'NOT_SENT';
}

export class BulkRetryDeliveriesDto {
  @ApiPropertyOptional() @IsOptional() @IsEntityId() workspaceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() channel?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100) limit?: number;
}

export class ActionReasonDto {
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
}

export class WorkspaceChannelToggleItemDto {
  @ApiProperty({ enum: CHANNELS }) @IsIn(CHANNELS) channel!: 'IN_APP' | 'EMAIL' | 'WHATSAPP' | 'WEB_PUSH' | 'MOBILE_PUSH';
  @ApiProperty() @IsBoolean() isEnabled!: boolean;
}

export class UpdateWorkspaceNotificationSettingsDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() suppressSelfNotifications?: boolean;
  @ApiPropertyOptional({ enum: ROUTING_MODES }) @IsOptional() @IsIn(ROUTING_MODES) defaultRoutingMode?: string;
  @ApiPropertyOptional({ enum: CHANNELS }) @IsOptional() @IsIn(CHANNELS) primaryChannel?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() fallbackChannel?: string | null;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) defaultRecipients?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() defaultTimingMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() quietHoursEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() quietStartTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() quietEndTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() quietWorkingDays?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() quietWeekendPolicy?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() quietTimezone?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() holidayCalendarEnabled?: boolean;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) allowedUrgentCategories?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() digestEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsIn(['DAILY', 'WEEKLY']) digestFrequency?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() digestTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() brandingFromName?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() brandingReplyTo?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() brandingLogoUrl?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() brandingAccentColor?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() brandingFooterText?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(7) @Max(3650) retentionDays?: number;
  @ApiPropertyOptional({ type: [WorkspaceChannelToggleItemDto] })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => WorkspaceChannelToggleItemDto)
  channelToggles?: WorkspaceChannelToggleItemDto[];
}

export class WorkspaceEventMatrixItemDto {
  @ApiProperty() @IsString() @IsNotEmpty() eventKey!: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() inAppEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() emailEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() whatsappEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() pushEnabled?: boolean;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) recipientTypes?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) specificUserIds?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) specificRoleKeys?: string[];
  @ApiPropertyOptional({ description: 'Engine V2 AudienceSpec: teamIds, departmentIds, includeSubDepartments, permissionKeys, clientIds, exclude' })
  @IsOptional() @IsObject() audience?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsString() deliveryTiming?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) delayMinutes?: number;
  @ApiPropertyOptional({ enum: PRIORITIES }) @IsOptional() @IsIn(PRIORITIES) priority?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['WORKSPACE', 'DEPARTMENT', 'PROJECT']) scopeType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() scopeId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsIn(['MANDATORY', 'OPTIONAL']) classification?: string;
}

export class UpdateWorkspaceEventMatrixDto {
  @ApiProperty({ type: [WorkspaceEventMatrixItemDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => WorkspaceEventMatrixItemDto)
  updates!: WorkspaceEventMatrixItemDto[];
}

export class RuleConditionDto {
  @ApiProperty() @IsString() @IsNotEmpty() field!: string;
  @ApiProperty() @IsString() @IsNotEmpty() operator!: string;
  @ApiPropertyOptional() @IsOptional() value?: any;
  @ApiPropertyOptional() @IsOptional() @IsInt() sortOrder?: number;
}

export class RuleActionDto {
  @ApiProperty({ type: [String] }) @IsArray() @IsString({ each: true }) recipientTypes!: any[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) specificUserIds?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) specificRoleKeys?: string[];
  @ApiPropertyOptional({ description: 'Engine V2 AudienceSpec: teamIds, departmentIds, includeSubDepartments, permissionKeys, clientIds, exclude' })
  @IsOptional() @IsObject() audience?: Record<string, any>;
  @ApiProperty({ type: [String] }) @IsArray() @IsString({ each: true }) channels!: any[];
  @ApiPropertyOptional() @IsOptional() @IsString() deliveryTiming?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) delayMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() targetLocalTime?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() templateId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsIn(PRIORITIES) priorityOverride?: any;
  @ApiPropertyOptional({ enum: ROUTING_MODES }) @IsOptional() @IsIn(ROUTING_MODES) routingMode?: any;
  @ApiPropertyOptional() @IsOptional() @IsString() fallbackChannel?: any;
}

export class CreateNotificationRuleDto {
  @ApiProperty() @IsString() @IsNotEmpty() name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string | null;
  @ApiProperty() @IsString() @IsNotEmpty() eventKey!: string;
  @ApiPropertyOptional({ enum: ['AND', 'OR'] }) @IsOptional() @IsIn(['AND', 'OR']) logicalOperator?: 'AND' | 'OR';
  @ApiPropertyOptional() @IsOptional() @IsInt() priorityOrder?: number;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'PAUSED', 'ARCHIVED'] }) @IsOptional() @IsIn(['ACTIVE', 'PAUSED', 'ARCHIVED']) status?: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  @ApiPropertyOptional({ enum: ['WORKSPACE', 'DEPARTMENT', 'PROJECT'] }) @IsOptional() @IsIn(['WORKSPACE', 'DEPARTMENT', 'PROJECT']) scopeType?: 'WORKSPACE' | 'DEPARTMENT' | 'PROJECT';
  @ApiPropertyOptional() @IsOptional() @IsString() scopeId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() suppressSelf?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() stopOnMatch?: boolean;
  @ApiPropertyOptional({ type: [RuleConditionDto] }) @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => RuleConditionDto) conditions?: RuleConditionDto[];
  @ApiProperty({ type: [RuleActionDto] }) @IsArray() @ValidateNested({ each: true }) @Type(() => RuleActionDto) actions!: RuleActionDto[];
}

export class UpdateNotificationRuleDto {
  @ApiPropertyOptional() @IsOptional() @IsString() name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() eventKey?: string;
  @ApiPropertyOptional({ enum: ['AND', 'OR'] }) @IsOptional() @IsIn(['AND', 'OR']) logicalOperator?: 'AND' | 'OR';
  @ApiPropertyOptional() @IsOptional() @IsInt() priorityOrder?: number;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'PAUSED', 'ARCHIVED'] }) @IsOptional() @IsIn(['ACTIVE', 'PAUSED', 'ARCHIVED']) status?: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  @ApiPropertyOptional({ enum: ['WORKSPACE', 'DEPARTMENT', 'PROJECT'] }) @IsOptional() @IsIn(['WORKSPACE', 'DEPARTMENT', 'PROJECT']) scopeType?: 'WORKSPACE' | 'DEPARTMENT' | 'PROJECT';
  @ApiPropertyOptional() @IsOptional() @IsString() scopeId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() suppressSelf?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() stopOnMatch?: boolean;
  @ApiPropertyOptional({ type: [RuleConditionDto] }) @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => RuleConditionDto) conditions?: RuleConditionDto[];
  @ApiPropertyOptional({ type: [RuleActionDto] }) @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => RuleActionDto) actions?: RuleActionDto[];
}

export class ReorderRulesDto {
  @ApiProperty({ type: [String] }) @IsArray() @IsString({ each: true }) orderedRuleIds!: string[];
}

export class TestNotificationRuleDto {
  @ApiPropertyOptional() @IsOptional() @IsString() ruleId?: string;
  @ApiPropertyOptional({ enum: ['AND', 'OR'] }) @IsOptional() @IsIn(['AND', 'OR']) logicalOperator?: 'AND' | 'OR';
  @ApiPropertyOptional({ type: [RuleConditionDto] }) @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => RuleConditionDto) conditions?: RuleConditionDto[];
  @ApiPropertyOptional({ type: [RuleActionDto] }) @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => RuleActionDto) actions?: RuleActionDto[];
  @ApiProperty() @IsObject() sampleFacts!: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsString() resourceType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() resourceId?: string;
}

export class CreateEscalationPolicyDto {
  @ApiProperty() @IsString() @IsNotEmpty() name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string | null;
  @ApiProperty() @IsString() @IsNotEmpty() eventKey!: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsObject() conditions?: Record<string, any>;
  @ApiProperty({ type: [Object] }) @IsArray() levels!: any[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) stopConditions?: string[];
}

export class UpdateEscalationPolicyDto {
  @ApiPropertyOptional() @IsOptional() @IsString() name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() eventKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsObject() conditions?: Record<string, any>;
  @ApiPropertyOptional({ type: [Object] }) @IsOptional() @IsArray() levels?: any[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) stopConditions?: string[];
}


export class AudiencePreviewDto {
  @ApiPropertyOptional() @IsOptional() @IsString() eventKey?: string;
  @ApiProperty({ type: [String] }) @IsArray() @IsString({ each: true }) recipientTypes!: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) specificUserIds?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) specificRoleKeys?: string[];
  @ApiPropertyOptional({ description: 'AudienceSpec: teamIds, departmentIds, includeSubDepartments, permissionKeys, clientIds, exclude' })
  @IsOptional() @IsObject() audience?: Record<string, any>;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsIn(CHANNELS, { each: true }) channels?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() resourceType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() resourceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() departmentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() projectId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() targetUserId?: string;
}
