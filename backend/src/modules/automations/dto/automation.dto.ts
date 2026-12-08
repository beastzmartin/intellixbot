import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** The rule definition is checked by the Automation Studio validator, not by class-validator. */
export class CreateAutomationRuleDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() definition?: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) exampleId?: string;
}

export class UpdateAutomationRuleDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() definition?: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedRevision?: number;
}

export class PublishAutomationRuleDto {
  @ApiPropertyOptional({ description: 'Turn the rule on after publishing' })
  @IsOptional()
  @IsBoolean()
  activate?: boolean;
}

export class TestAutomationRuleDto {
  @ApiPropertyOptional({ description: 'Real task, idea or approval to test against (read only)' })
  @IsOptional()
  @IsUUID()
  resourceId?: string;
  @ApiPropertyOptional({ type: Object, description: 'Sample values for trigger fields' })
  @IsOptional()
  @IsObject()
  sample?: Record<string, unknown>;
  @ApiPropertyOptional({ description: 'Fields to treat as changed' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  changed?: string[];
  @ApiPropertyOptional({
    type: Object,
    description: 'Unsaved definition to test instead of the saved draft',
  })
  @IsOptional()
  @IsObject()
  definition?: Record<string, unknown>;
}

export class AutomationRuleQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) search?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['DRAFT', 'ACTIVE', 'PAUSED', 'ERROR', 'ARCHIVED'])
  status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) module?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['updated', 'name', 'lastRun', 'runs']) sort?:
    'updated' | 'name' | 'lastRun' | 'runs';
}

export class AutomationRunQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() ruleId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['QUEUED', 'RUNNING', 'WAITING', 'SUCCEEDED', 'SKIPPED', 'PARTIAL', 'FAILED', 'CANCELLED'])
  status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) triggerKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() runId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) actionKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['LIVE', 'TEST']) mode?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
}

export class ResolveStepDto {
  @ApiPropertyOptional({ enum: ['RETRY', 'DONE'] }) @IsIn(['RETRY', 'DONE']) decision!:
    'RETRY' | 'DONE';
  @ApiPropertyOptional({
    description: 'I checked whether an action with an unknown outcome happened',
  })
  @IsOptional()
  @IsBoolean()
  confirmed?: boolean;
}

export class AnalyticsQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() to?: string;
}

export class CreateCredentialDto {
  @ApiPropertyOptional() @IsString() @MaxLength(80) name!: string;
  @ApiPropertyOptional({ enum: ['BEARER', 'HEADER', 'BASIC'] })
  @IsIn(['BEARER', 'HEADER', 'BASIC'])
  kind!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) headerName?: string;
  @ApiPropertyOptional() @IsString() @MaxLength(4000) value!: string;
}

export class AutomationPolicyDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  disabledTriggers?: string[];
  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  disabledActions?: string[];
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(25)
  maxActionsPerRule?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10)
  maxRetries?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  maxRunsPerWorkspacePerHour?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  maxMessagesPerRecipientPerHour?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  maxRecipientsPerAction?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(7)
  @Max(3650)
  retentionDays?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  skippedRetentionDays?: number;
  @ApiPropertyOptional({ description: 'Why the change was made (audit)' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
