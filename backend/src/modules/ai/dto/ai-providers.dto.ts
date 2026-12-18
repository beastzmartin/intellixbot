import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { MODEL_ID_PATTERN } from '../core/ai.constants';
import { AI_ROUTING_STRATEGIES, AI_TRANSPORT_PROVIDERS } from '../core/ai-provider';

class ReasonedDto {
  @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class ProviderKeyDto extends ReasonedDto {
  @ApiProperty({
    description: 'Provider API key; verified before it is saved, stored encrypted, never returned',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(400)
  @Matches(/^\S+$/, { message: 'apiKey must not contain spaces' })
  apiKey!: string;
}

export class ProviderReasonDto extends ReasonedDto {}

export class ProviderKeyDisabledDto extends ReasonedDto {
  @IsBoolean() disabled!: boolean;
}

class ProviderSwitchDto {
  @IsBoolean() enabled!: boolean;
}

class ProviderSwitchesDto {
  @IsOptional() @ValidateNested() @Type(() => ProviderSwitchDto) OPENROUTER?: ProviderSwitchDto;
  @IsOptional() @ValidateNested() @Type(() => ProviderSwitchDto) GROQ?: ProviderSwitchDto;
}

export class ProviderRoutingDto extends ReasonedDto {
  @ApiPropertyOptional({ enum: AI_ROUTING_STRATEGIES })
  @IsOptional()
  @IsIn(AI_ROUTING_STRATEGIES as unknown as string[])
  routingStrategy?: (typeof AI_ROUTING_STRATEGIES)[number];
  @ApiPropertyOptional({
    description: 'Allow a failure on one provider to move to another provider',
  })
  @IsOptional()
  @IsBoolean()
  crossProviderFallback?: boolean;
  @ApiPropertyOptional({ description: 'Allow a paid text model after a free first model fails' })
  @IsOptional()
  @IsBoolean()
  textPaidFallback?: boolean;
  @IsOptional() @IsBoolean() allowWorkspaceProviderChoice?: boolean;
  @ApiPropertyOptional({
    description: '{ "GROQ": { "enabled": true }, "OPENROUTER": { "enabled": true } }',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ProviderSwitchesDto)
  providers?: ProviderSwitchesDto;
}

export class WorkspaceProviderPreferenceDto extends ReasonedDto {
  @ApiProperty({ enum: AI_ROUTING_STRATEGIES })
  @IsIn(AI_ROUTING_STRATEGIES as unknown as string[])
  providerPreference!: (typeof AI_ROUTING_STRATEGIES)[number];
}

export class ProviderModelsQueryDto {
  @ApiPropertyOptional({ enum: AI_TRANSPORT_PROVIDERS })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.toUpperCase() : value))
  @IsIn(AI_TRANSPORT_PROVIDERS as unknown as string[])
  provider?: (typeof AI_TRANSPORT_PROVIDERS)[number];
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeUnavailable?: boolean;
}

export class ModelPriceDto extends ReasonedDto {
  @IsString() @Matches(MODEL_ID_PATTERN) modelId!: string;
  @ApiPropertyOptional({ description: 'Text models: USD per million input tokens' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0)
  @Max(10_000)
  promptPerMillionUsd?: number;
  @ApiPropertyOptional({ description: 'Text models: USD per million output tokens' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0)
  @Max(10_000)
  completionPerMillionUsd?: number;
  @ApiPropertyOptional({ description: 'Speech synthesis models: USD per million input characters' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0)
  @Max(100_000)
  perMillionCharactersUsd?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 6 }) @Min(0) @Max(100) perRequestUsd?: number | null;
  @ApiPropertyOptional({ description: 'Speech-to-text models: USD per hour of audio' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0)
  @Max(1_000)
  audioPerHourUsd?: number | null;
  @ApiProperty({
    description: 'Where the price was read, e.g. the provider pricing page URL and date',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  source!: string;
}

export class SpeechSettingsDto extends ReasonedDto {
  @IsOptional() @IsBoolean() speechEnabled?: boolean;
  @ApiPropertyOptional({
    description: 'A synced SPEECH model, e.g. "groq:canopylabs/orpheus-v1-english"',
  })
  @IsOptional()
  @IsString()
  @Matches(MODEL_ID_PATTERN)
  defaultSpeechModel?: string;
  @IsOptional() @IsString() @Matches(/^[a-z][a-z0-9_-]{0,39}$/i) defaultSpeechVoice?: string;
}

export class IntelligenceSettingsDto extends ReasonedDto {
  @ApiPropertyOptional({
    description: 'Offer server-owned read-only lookups (tool calling) to verified models',
  })
  @IsOptional()
  @IsBoolean()
  toolsEnabled?: boolean;
  @ApiPropertyOptional({ description: 'Allow image input to verified vision models' })
  @IsOptional()
  @IsBoolean()
  visionEnabled?: boolean;
  @ApiPropertyOptional({
    description: 'A synced model verified for images, e.g. "groq:qwen/qwen3.8-27b"',
  })
  @IsOptional()
  @IsString()
  @Matches(MODEL_ID_PATTERN)
  defaultVisionModel?: string;
  @IsOptional() @IsNumber() @Min(1) @Max(10) maxImagesPerRequest?: number;
  @IsOptional() @IsNumber() @Min(65_536) @Max(20 * 1024 * 1024) maxImageBytes?: number;
  @IsOptional() @IsNumber() @Min(5_000) @Max(90_000) agentDeadlineMs?: number;
  @IsOptional() @IsNumber() @Min(1) @Max(3) maxToolHops?: number;
}

export class ModelRefDto extends ReasonedDto {
  @IsString() @Matches(MODEL_ID_PATTERN) modelId!: string;
}

export class ModelCapabilitiesDto extends ModelRefDto {
  @IsBoolean() structuredOutputs!: boolean;
  @IsBoolean() jsonObject!: boolean;
  @IsBoolean() tools!: boolean;
  @IsBoolean() parallelTools!: boolean;
  @ApiProperty({
    description:
      'Provider values for reasoning_effort the model accepts, e.g. ["low","medium","high"]',
  })
  @IsArray()
  @ArrayMaxSize(8)
  @IsIn(['none', 'default', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'], { each: true })
  reasoningEfforts!: string[];
  @IsBoolean() hideReasoning!: boolean;
  @IsBoolean() vision!: boolean;
  @IsOptional() @IsString() @MaxLength(500) docsUrl?: string | null;
}
