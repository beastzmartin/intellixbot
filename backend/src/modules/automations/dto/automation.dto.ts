import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';

/** The rule definition is checked by the Automation Studio validator, not by class-validator. */
export class CreateAutomationRuleDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() definition?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) exampleId?: string;
}

export class UpdateAutomationRuleDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() definition?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) expectedRevision?: number;
}

export class PublishAutomationRuleDto {
  @ApiPropertyOptional({ description: 'Turn the rule on after publishing' }) @IsOptional() @IsBoolean() activate?: boolean;
}

export class TestAutomationRuleDto {
  @ApiPropertyOptional({ description: 'Real task, idea or approval to test against (read only)' }) @IsOptional() @IsUUID() resourceId?: string;
  @ApiPropertyOptional({ type: Object, description: 'Sample values for trigger fields' }) @IsOptional() @IsObject() sample?: Record<string, unknown>;
  @ApiPropertyOptional({ description: 'Fields to treat as changed' }) @IsOptional() @IsArray() @IsString({ each: true }) changed?: string[];
  @ApiPropertyOptional({ type: Object, description: 'Unsaved definition to test instead of the saved draft' }) @IsOptional() @IsObject() definition?: Record<string, unknown>;
}

export class AutomationRuleQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) search?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['DRAFT', 'ACTIVE', 'PAUSED', 'ERROR', 'ARCHIVED']) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) module?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['updated', 'name', 'lastRun', 'runs']) sort?: 'updated' | 'name' | 'lastRun' | 'runs';
}

export class AutomationRunQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() ruleId?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['QUEUED', 'RUNNING', 'WAITING', 'SUCCEEDED', 'SKIPPED', 'PARTIAL', 'FAILED', 'CANCELLED']) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) triggerKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() runId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
}
