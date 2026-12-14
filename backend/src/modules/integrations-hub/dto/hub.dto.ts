import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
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

export class PageQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class ActivityQueryDto extends PageQueryDto {
  @IsOptional() @IsString() @MaxLength(64) connectionId?: string;
  @IsOptional() @IsString() @MaxLength(40) providerKey?: string;
  @IsOptional() @IsIn(['SUCCESS', 'FAILED', 'INFO']) status?: string;
}

export class MessagesQueryDto extends PageQueryDto {
  @IsOptional() @IsIn(['EMAIL', 'WHATSAPP']) channel?: string;
  @IsOptional() @IsIn(['ACCEPTED', 'SENT', 'DELIVERED', 'READ', 'FAILED']) status?: string;
  @IsOptional() @IsString() @MaxLength(64) connectionId?: string;
}

export class ExecutionsQueryDto extends PageQueryDto {
  @IsOptional() @IsString() @MaxLength(64) connectionId?: string;
  @IsOptional() @IsIn(['PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'BLOCKED']) status?: string;
  @IsOptional() @IsIn(['OUTBOUND', 'INBOUND']) direction?: string;
}

/** What a workspace allows the WhatsApp assistant. Confirmation before creating is not a setting. */
export class AssistantSettingsDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsBoolean() platformNumber?: boolean;
  @IsOptional() @IsBoolean() workspaceNumber?: boolean;
  @IsOptional() @IsBoolean() tasks?: boolean;
  @IsOptional() @IsBoolean() ideas?: boolean;
  @IsOptional() @IsBoolean() voice?: boolean;
  @ApiPropertyOptional({ description: 'Start and complete existing tasks from WhatsApp, each time after a confirmation.' })
  @IsOptional() @IsBoolean() manageTasks?: boolean;
  @ApiPropertyOptional({ enum: ['auto', 'en', 'hi', 'hinglish'], description: 'auto: the language each person writes in.' })
  @IsOptional() @IsIn(['auto', 'en', 'hi', 'hinglish']) language?: string;
}

/** Platform staff only: the same limits for every workspace. */
export class AssistantLimitsDto {
  @IsInt() @Min(1) @Max(1000) textPerUserPerDay!: number;
  @IsInt() @Min(0) @Max(200) voicePerUserPerDay!: number;
  @IsInt() @Min(1) @Max(20000) requestsPerDay!: number;
  @IsInt() @Min(1) @Max(100000) repliesPerMonth!: number;
  @IsString() @IsNotEmpty() @MaxLength(300) reason!: string;
}

export class AssistantPauseDto {
  @IsBoolean() paused!: boolean;
  @IsString() @IsNotEmpty() @MaxLength(300) reason!: string;
}

export class SetEnabledDto {
  @IsBoolean() enabled!: boolean;
}

export class CalendarConnectDto {
  @IsOptional() @IsString() @MaxLength(200) returnPath?: string;
}

export class CalendarSettingsDto {
  @IsOptional() @IsString() @MaxLength(64) timezone?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsInt({ each: true }) @Min(0, { each: true }) @Max(40320, { each: true }) reminders?: number[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) workspaceIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) projectIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) departmentIds?: string[];
  @IsOptional() @IsArray() @IsIn(['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'], { each: true }) priorities?: string[];
  @IsOptional() @IsArray() @IsIn(['NOT_STARTED', 'ACTIVE'], { each: true }) statusCategories?: string[];
  @IsOptional() @IsBoolean() includeOverdue?: boolean;
  @IsOptional() @IsBoolean() markOverdue?: boolean;
  @IsOptional() @IsBoolean() autoSync?: boolean;
  @IsOptional() @IsBoolean() removeCalendarOnDisconnect?: boolean;
  @IsOptional() @IsInt() @Min(5) @Max(480) defaultDurationMinutes?: number;
  @ApiPropertyOptional({ description: 'Events added to the Intellix.Bot calendar in Google become tasks; title and time edits there update the task.', default: true })
  @IsOptional() @IsBoolean() importFromGoogle?: boolean;
  @ApiPropertyOptional({ type: String, nullable: true, description: 'Workspace for tasks made from Google events. Null: the only workspace in the sync filter, otherwise the workspace you used most recently.' })
  @IsOptional() @IsString() @MaxLength(64) importWorkspaceId?: string | null;
}

export class SmtpSettingsDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(253) host?: string;
  @IsOptional() @IsInt() @Min(1) @Max(65535) port?: number;
  @IsOptional() @IsIn(['SSL_TLS', 'STARTTLS']) encryption?: 'SSL_TLS' | 'STARTTLS';
  @IsOptional() @IsString() @MaxLength(254) username?: string;
  @ApiPropertyOptional({ description: 'Write-only. Omit to keep the stored password.' })
  @IsOptional() @IsString() @MaxLength(512) password?: string | null;
  @IsOptional() @IsString() @MaxLength(80) senderName?: string;
  @IsOptional() @IsString() @MaxLength(254) senderEmail?: string;
  @IsOptional() @IsString() @MaxLength(254) replyTo?: string | null;
  @IsOptional() @IsBoolean() fallbackToPlatform?: boolean;
}

export class TestEmailDto {
  @IsEmail() @MaxLength(254) to!: string;
}

export class WhatsAppSettingsDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(30) wabaId?: string;
  @IsOptional() @IsString() @MaxLength(30) phoneNumberId?: string;
  @IsOptional() @IsString() @MaxLength(10) apiVersion?: string;
  @IsOptional() @IsString() @MaxLength(10) defaultLanguage?: string;
  @ApiPropertyOptional({ description: 'Write-only.' }) @IsOptional() @IsString() @MaxLength(1024) accessToken?: string | null;
  @ApiPropertyOptional({ description: 'Write-only.' }) @IsOptional() @IsString() @MaxLength(256) appSecret?: string | null;
  @IsOptional() @IsBoolean() fallbackToPlatform?: boolean;
}

export class TemplateMappingItemDto {
  @IsString() @MaxLength(80) eventKey!: string;
  @IsOptional() @IsString() @MaxLength(512) templateName?: string | null;
  @IsOptional() @IsString() @MaxLength(15) language?: string | null;
}

export class WhatsAppTestMessageDto {
  /** Recipient number with country code (digits; spaces and + are ignored). */
  @IsString() @MaxLength(20) to!: string;
  @IsOptional() @IsString() @MaxLength(120) eventKey?: string;
  @IsOptional() @IsString() @MaxLength(512) templateName?: string;
  @IsOptional() @IsString() @MaxLength(15) language?: string;
}

export class TemplateMappingDto {
  @IsArray() @ArrayMaxSize(300) @ValidateNested({ each: true }) @Type(() => TemplateMappingItemDto) mappings!: TemplateMappingItemDto[];
}

export class McpServerDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(2048) url?: string;
  @IsOptional() @IsIn(['STREAMABLE_HTTP', 'SSE']) transport?: 'STREAMABLE_HTTP' | 'SSE';
  @IsOptional() @IsIn(['NONE', 'BEARER', 'HEADER', 'OAUTH']) authType?: 'NONE' | 'BEARER' | 'HEADER' | 'OAUTH';
  @IsOptional() @IsString() @MaxLength(64) headerName?: string;
  @ApiPropertyOptional({ description: 'Write-only token or header value.' }) @IsOptional() @IsString() @MaxLength(4096) secret?: string | null;
  @IsOptional() @IsString() @MaxLength(256) oauthClientId?: string | null;
  @ApiPropertyOptional({ description: 'Write-only.' }) @IsOptional() @IsString() @MaxLength(512) oauthClientSecret?: string | null;
  @IsOptional() @IsString() @MaxLength(2048) oauthAuthorizationUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(2048) oauthTokenUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(500) oauthScopes?: string | null;
}

export class CapabilityUpdateDto {
  @IsOptional() @IsBoolean() isEnabled?: boolean;
  @IsOptional() @IsIn(['READ', 'WRITE']) accessLevel?: 'READ' | 'WRITE';
  @IsOptional() @IsBoolean() requiresApproval?: boolean;
  @IsOptional() @IsBoolean() allowAi?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) allowedRoleKeys?: string[];
  @IsOptional() @IsInt() @Min(1) @Max(600) rateLimitPerMinute?: number;
}

export class ExecuteToolDto {
  @IsString() @IsNotEmpty() @MaxLength(200) tool!: string;
  @IsOptional() @IsObject() arguments?: Record<string, unknown>;
}

export class DecideExecutionDto {
  @IsBoolean() approve!: boolean;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class CreateMcpTokenDto {
  @IsString() @IsNotEmpty() @MaxLength(80) name!: string;
  @IsIn(['READ', 'READ_WRITE']) accessLevel!: 'READ' | 'READ_WRITE';
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) allowedTools?: string[];
  @ApiPropertyOptional({ description: 'Days until expiry, 1 to 365; 0 = never. Default 90.' })
  @IsOptional() @IsInt() @Min(0) @Max(365) expiresInDays?: number;
  @IsOptional() @IsInt() @Min(1) @Max(600) rateLimitPerMinute?: number;
}

export class PolicyUpdateDto {
  @IsOptional() @IsBoolean() isEnabled?: boolean;
  @IsOptional() @IsBoolean() allowWorkspaceConnections?: boolean;
  @IsOptional() @IsIn(['ALWAYS_FALLBACK', 'WORKSPACE_CHOICE', 'NEVER_FALLBACK']) fallbackPolicy?: 'ALWAYS_FALLBACK' | 'WORKSPACE_CHOICE' | 'NEVER_FALLBACK';
  @IsOptional() @IsBoolean() requireOwnCredentials?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(100) maxConnectionsPerWorkspace?: number;
  @IsOptional() @IsInt() @Min(1) monthlyCallLimit?: number | null;
  @IsOptional() @IsInt() @Min(0) unitCostMicros?: number;
  @IsOptional() @IsString() @MaxLength(3) costCurrency?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) allowedPlanCodes?: string[];
  @IsOptional() @IsString() @MaxLength(40) requiredModule?: string | null;
  @IsOptional() @IsObject() config?: Record<string, unknown>;
  @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class ReasonDto {
  @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class PlatformConnectionsQueryDto extends PageQueryDto {
  @IsOptional() @IsString() @MaxLength(40) providerKey?: string;
  @IsOptional() @IsString() @MaxLength(20) status?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
}
