import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { FEATURE_RULE_PATTERN, MODEL_ID_PATTERN } from '../core/ai.constants';
import { REWRITE_MODES, SUMMARY_LENGTHS } from '../prompts/prompt-templates';

const MAX_TEXT = 400_000; // the engine applies the platform's own, usually lower, limit

class ModelChoiceDto {
  @ApiPropertyOptional({
    description: 'Ask for this OpenRouter model first; it must be allowed and available.',
  })
  @IsOptional()
  @IsString()
  @Matches(MODEL_ID_PATTERN, {
    message: 'model must be an OpenRouter model id such as openai/gpt-oss-20b',
  })
  model?: string;
}

export class GenerateDto extends ModelChoiceDto {
  @IsString() @IsNotEmpty() @MaxLength(MAX_TEXT) instruction!: string;
  @IsOptional() @IsString() @MaxLength(MAX_TEXT) context?: string;
  @IsOptional() @IsString() @MaxLength(80) tone?: string;
  @IsOptional() @IsString() @MaxLength(80) format?: string;
  @IsOptional() @IsString() @MaxLength(40) outputLanguage?: string;
  @IsOptional() @IsInt() @Min(16) @Max(32_000) maxOutputTokens?: number;
}

export class RewriteDto extends ModelChoiceDto {
  @IsString() @IsNotEmpty() @MaxLength(MAX_TEXT) text!: string;
  @IsIn(Object.keys(REWRITE_MODES)) mode!: keyof typeof REWRITE_MODES;
  @IsOptional() @IsString() @MaxLength(80) tone?: string;
  @IsOptional() @IsString() @MaxLength(40) outputLanguage?: string;
}

export class SummarizeDto extends ModelChoiceDto {
  @IsString() @IsNotEmpty() @MaxLength(MAX_TEXT) text!: string;
  @IsOptional() @IsIn(Object.keys(SUMMARY_LENGTHS)) length?: keyof typeof SUMMARY_LENGTHS;
  @IsOptional() @IsString() @MaxLength(200) focus?: string;
  @IsOptional() @IsString() @MaxLength(40) outputLanguage?: string;
}

export class TranslateDto extends ModelChoiceDto {
  @IsString() @IsNotEmpty() @MaxLength(MAX_TEXT) text!: string;
  @ApiPropertyOptional({
    example: 'hinglish',
    description: 'A language name or code, including "hinglish".',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  targetLanguage!: string;
  @IsOptional() @IsString() @MaxLength(2000) glossary?: string;
}

export class ExtractDto extends ModelChoiceDto {
  @IsString() @IsNotEmpty() @MaxLength(MAX_TEXT) text!: string;
  @ApiPropertyOptional({ description: 'JSON Schema (supported subset) describing an object.' })
  @IsObject()
  schema!: Record<string, unknown>;
  @IsOptional() @IsString() @MaxLength(64) schemaName?: string;
  @IsOptional() @IsString() @MaxLength(2000) instructions?: string;
  @IsOptional() @IsString() @MaxLength(40) outputLanguage?: string;
}

export class TranscribeJsonDto extends ModelChoiceDto {
  @ApiPropertyOptional({
    description: 'Base64 audio (no data: prefix). Alternatively upload multipart field "file".',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(36 * 1024 * 1024)
  audioBase64!: string;
  @IsOptional() @IsString() @MaxLength(20) language?: string;
  @IsOptional() @IsString() @MaxLength(600) vocabulary?: string;
}

export class TranscribeFormDto extends ModelChoiceDto {
  @IsOptional() @IsString() @MaxLength(20) language?: string;
  @IsOptional() @IsString() @MaxLength(600) vocabulary?: string;
}

export class AskDto {
  @ApiPropertyOptional({
    description: 'A question about your own work, e.g. "What are my pending tasks today?"',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2_000)
  question!: string;
}

export class SpeechDto {
  @ApiPropertyOptional({
    description: 'Text to read aloud (the model limit applies, 200 characters for Orpheus)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2_000)
  text!: string;
  @IsOptional() @IsString() @Matches(/^[a-z][a-z0-9_-]{0,39}$/i) voice?: string;
  @ApiPropertyOptional({ description: 'ISO-639-1 language of the text, e.g. "en"' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z]{2}$/)
  language?: string;
}

export class FeatureModelDto {
  @IsString() @Matches(MODEL_ID_PATTERN) model!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) fallbacks?: string[];
}

export class WorkspaceAiSettingsDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @ApiPropertyOptional({ description: 'USD per calendar month; null uses the platform default.' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0)
  @Max(1_000_000)
  monthlyBudgetUsd?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(100_000) perUserDailyRequests?: number | null;
  @IsOptional() @IsString() @Matches(MODEL_ID_PATTERN) textModel?: string | null;
  @IsOptional() @IsString() @Matches(MODEL_ID_PATTERN) transcriptionModel?: string | null;
  @ApiPropertyOptional({
    description:
      'Per-feature model, e.g. {"text.summarize": {"model": "google/gemini-2.5-flash-lite"}}',
  })
  @IsOptional()
  @IsObject()
  featureModels?: Record<string, FeatureModelDto>;
  @IsOptional() @IsBoolean() cacheEnabled?: boolean;
  @IsOptional() @IsBoolean() requireOwnKey?: boolean;
  @IsOptional() @IsIn(['allow', 'deny']) dataCollection?: 'allow' | 'deny' | null;
  @ApiPropertyOptional({
    description:
      'CLOUD lets recordings go to speech-to-text models; DEVICE_ONLY keeps voice on the device or browser',
    enum: ['CLOUD', 'DEVICE_ONLY'],
  })
  @IsOptional()
  @IsIn(['CLOUD', 'DEVICE_ONLY'])
  voiceProcessing?: 'CLOUD' | 'DEVICE_ONLY';
  @ApiPropertyOptional({
    description: 'Feature rules switched off, e.g. ["ideas", "reports.ai_analysis"]',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @Matches(FEATURE_RULE_PATTERN, { each: true })
  disabledFeatures?: string[];
  @ApiPropertyOptional({
    description:
      'Requests per member per UTC day for a feature rule, e.g. {"reports.ai_analysis": 5}',
  })
  @IsOptional()
  @IsObject()
  featureDailyLimits?: Record<string, number>;
}

export class ApiKeyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(400)
  @Matches(/^\S+$/, { message: 'apiKey must not contain spaces' })
  apiKey!: string;
}

export class PlatformApiKeyDto extends ApiKeyDto {
  @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class AiReasonDto {
  @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class PlatformAiSettingsDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsString() @Matches(MODEL_ID_PATTERN) defaultTextModel?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  textFallbackModels?: string[];
  @IsOptional() @IsString() @Matches(MODEL_ID_PATTERN) defaultTranscriptionModel?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  transcriptionFallbackModels?: string[];
  @ApiPropertyOptional({ description: 'Allow a paid model after a free transcription model fails' })
  @IsOptional()
  @IsBoolean()
  transcriptionPaidFallback?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  allowedTextModels?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  allowedTranscriptionModels?: string[];
  @IsOptional() @IsObject() featureModels?: Record<string, FeatureModelDto>;
  @ApiPropertyOptional({
    description:
      'order, ignore, allowFallbacks, dataCollection ("allow"|"deny"), sort ("price"|"throughput"|"latency"|null)',
  })
  @IsOptional()
  @IsObject()
  provider?: Record<string, unknown>;
  @IsOptional() @IsInt() @Min(1_000) @Max(300_000) requestTimeoutMs?: number;
  @IsOptional() @IsInt() @Min(1_000) @Max(600_000) transcriptionTimeoutMs?: number;
  @IsOptional() @IsInt() @Min(0) @Max(5) maxRetries?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) retryBaseDelayMs?: number;
  @IsOptional() @IsInt() @Min(64) @Max(32_000) maxOutputTokens?: number;
  @IsOptional() @IsInt() @Min(500) @Max(400_000) maxInputChars?: number;
  @IsOptional() @IsInt() @Min(0) @Max(30 * 86_400) cacheTtlSeconds?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10_000) perUserPerMinute?: number;
  @IsOptional() @IsInt() @Min(1) @Max(100_000) perWorkspacePerMinute?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 6 }) @Min(0) defaultWorkspaceMonthlyBudgetUsd?:
    number | null;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 6 }) @Min(0) platformMonthlyBudgetUsd?: number | null;
  @IsOptional() @IsInt() @Min(10_000) @Max(25 * 1024 * 1024) maxAudioBytes?: number;
  @IsOptional() @IsInt() @Min(5) @Max(7_200) maxAudioSeconds?: number;
  @IsOptional() @IsBoolean() allowWorkspaceKeys?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) allowedPlanCodes?: string[];
  @IsOptional() @IsInt() @Min(1) @Max(168) catalogRefreshHours?: number;
  @ApiPropertyOptional({
    description: 'Feature rules switched off, e.g. ["ideas", "reports.ai_analysis"]',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @Matches(FEATURE_RULE_PATTERN, { each: true })
  disabledFeatures?: string[];
  @ApiPropertyOptional({
    description:
      'Requests per member per UTC day for a feature rule, e.g. {"reports.ai_analysis": 5}',
  })
  @IsOptional()
  @IsObject()
  featureDailyLimits?: Record<string, number>;
  @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class PromptVersionDto {
  @IsString() @MaxLength(20_000) system!: string;
  @IsString() @IsNotEmpty() @MaxLength(20_000) user!: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class UsageQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(366) days?: number;
}

export class RequestsQueryDto {
  @IsOptional() @IsIn(['PENDING', 'SUCCESS', 'FAILED', 'CACHED', 'REJECTED']) status?: string;
  @IsOptional() @IsString() @MaxLength(64) feature?: string;
  @IsOptional() @IsString() @MaxLength(200) model?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  mine?: boolean;
}

export class PlatformRequestsQueryDto extends RequestsQueryDto {
  @IsOptional() @IsString() @MaxLength(64) workspaceId?: string;
}

export class ModelsQueryDto {
  @IsOptional() @IsIn(['TEXT', 'TRANSCRIPTION']) kind?: 'TEXT' | 'TRANSCRIPTION';
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeUnavailable?: boolean;
}
