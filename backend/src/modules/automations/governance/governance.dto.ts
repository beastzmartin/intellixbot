import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class AutomationSpendingDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() paused?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) pausedReason?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Min(0) monthlyBudgetMinor?:
    number | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Min(0) dailyLimitMinor?:
    number | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Min(0) maxPerRunMinor?:
    number | null;
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'integer' },
    description: 'Monthly budget per automation id',
  })
  @IsOptional()
  @IsObject()
  ruleBudgets?: Record<string, number>;
  @ApiPropertyOptional({
    type: [Number],
    description: 'Percent of the monthly budget that alerts the owner',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(100, { each: true })
  warnAtPercents?: number[];
}

export class UpdateWorkspaceAutomationControlsDto {
  @ApiProperty({ description: 'revision you edited' }) @IsInt() @Min(0) expectedRevision!: number;
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description: 'Workspace controls (validated by the server)',
  })
  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;
  @ApiPropertyOptional({ description: 'Emergency execution pause' })
  @IsOptional()
  @IsBoolean()
  executionPaused?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) executionPausedReason?:
    string | null;
  @ApiPropertyOptional({
    type: AutomationSpendingDto,
    description: 'Central spending limits (needs billing.manage)',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => AutomationSpendingDto)
  spending?: AutomationSpendingDto;
}

export class UpdatePlatformAutomationControlsDto {
  @ApiProperty({ description: 'revision you edited' }) @IsInt() @Min(0) expectedRevision!: number;
  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() executionPaused?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) executionPausedReason?:
    string | null;
  @ApiPropertyOptional({ description: 'Platform-wide automation spending pause (global only)' })
  @IsOptional()
  @IsBoolean()
  spendPaused?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) spendPausedReason?:
    string | null;
}

export class AutomationTemplatesQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) category?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) search?: string;
}

export class CloneAutomationTemplateDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) name?: string;
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description: 'Placeholder key -> value',
  })
  @IsOptional()
  @IsObject()
  values?: Record<string, string | string[]>;
}

export class SaveAutomationTemplateDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @ApiProperty() @IsString() @Matches(/^[a-z][a-z0-9_]{1,39}$/) category!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[a-z][a-z0-9_.-]{1,79}$/)
  key?: string;
}

export class GlobalAutomationTemplateDto extends SaveAutomationTemplateDto {
  @ApiProperty({ type: 'object', additionalProperties: true }) @IsObject() definition!: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  requiredModules?: string[];
  @ApiPropertyOptional({ enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['DRAFT', 'PUBLISHED', 'ARCHIVED'])
  status?: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) expectedVersion?: number;
}

export class SimulationInputDto {
  @ApiProperty({ enum: ['SAMPLE', 'RECORD'] }) @IsIn(['SAMPLE', 'RECORD']) kind!:
    'SAMPLE' | 'RECORD';
  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  trigger?: Record<string, string | number | boolean | null>;
  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  task?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsUUID() taskId?: string;
}

export class SimulateAutomationDto {
  @ApiPropertyOptional({ enum: ['DRAFT', 'ACTIVE', 'VERSION', 'DEFINITION'] })
  @IsOptional()
  @IsIn(['DRAFT', 'ACTIVE', 'VERSION', 'DEFINITION'])
  source?: 'DRAFT' | 'ACTIVE' | 'VERSION' | 'DEFINITION';
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) version?: number;
  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  definition?: Record<string, unknown>;
  @ApiPropertyOptional({ type: SimulationInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SimulationInputDto)
  input?: SimulationInputDto;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() scenarioTime?: string;
  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'string' } })
  @IsOptional()
  @IsObject()
  waitOutcomes?: Record<string, string>;
}

export class AutomationAnalyticsQueryDto {
  @ApiPropertyOptional({ description: 'YYYY-MM-DD (local to tz) or ISO time' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  from?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) to?: string;
  @ApiPropertyOptional({ description: 'IANA time zone; default the workspace time zone' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  tz?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() ruleId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[a-z][a-z0-9_]{0,39}$/)
  module?: string;
}

export class AutomationHistoryQueryDto extends AutomationAnalyticsQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) triggerKind?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) cursor?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class TransferAutomationOwnerDto {
  @ApiProperty() @IsUUID() userId!: string;
}
