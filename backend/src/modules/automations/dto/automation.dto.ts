import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsIn,
  IsArray,
  ValidateNested,
  IsObject,
} from 'class-validator';
import { Type } from 'class-transformer';

export class TriggerConfigDto {
  @ApiProperty({ description: 'Trigger type identifier e.g. TASK_CREATED, TASK_STATUS_CHANGED' })
  @IsString()
  @IsNotEmpty()
  triggerType!: string;

  @ApiPropertyOptional({ description: 'Optional trigger filtering options e.g. fromStatus, toStatus' })
  @IsOptional()
  options?: Record<string, any>;
}

export class ConditionRuleDto {
  @ApiProperty({ description: 'Field to evaluate e.g. priority, status, departmentId' })
  @IsString()
  @IsNotEmpty()
  field!: string;

  @ApiProperty({ description: 'Operator e.g. EQUALS, NOT_EQUALS, IN, CONTAINS, IS_EMPTY' })
  @IsString()
  @IsNotEmpty()
  operator!: string;

  @ApiProperty({ description: 'Expected value for comparison' })
  value: any;
}

export class ConditionGroupDto {
  @ApiPropertyOptional({ description: 'Logical operator for group', default: 'AND' })
  @IsOptional()
  @IsIn(['AND', 'OR'])
  logicalOperator?: 'AND' | 'OR';

  @ApiProperty({ description: 'List of condition rules', type: [ConditionRuleDto] })
  @IsArray()
  conditions!: ConditionRuleDto[];
}

export class ActionConfigDto {
  @ApiProperty({ description: 'Action type identifier e.g. ASSIGN_USER, UPDATE_TASK_STATUS, ADD_COMMENT' })
  @IsString()
  @IsNotEmpty()
  actionType!: string;

  @ApiProperty({ description: 'Action specific parameters' })
  @IsObject()
  config!: Record<string, any>;
}

export class CreateAutomationRuleDto {
  @ApiProperty({ description: 'Human readable rule name' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiPropertyOptional({ description: 'Optional rule description' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: 'Scope type', default: 'WORKSPACE' })
  @IsOptional()
  @IsIn(['WORKSPACE', 'PROJECT', 'DEPARTMENT'])
  scopeType?: string;

  @ApiPropertyOptional({ description: 'Optional Scope UUID if project or department' })
  @IsOptional()
  @IsString()
  scopeId?: string;

  @ApiPropertyOptional({ description: 'Failure policy', default: 'STOP_ON_FAILURE' })
  @IsOptional()
  @IsIn(['STOP_ON_FAILURE', 'CONTINUE_INDEPENDENT'])
  executionPolicy?: string;

  @ApiProperty({ description: 'Rule trigger configuration' })
  @ValidateNested()
  @Type(() => TriggerConfigDto)
  trigger!: TriggerConfigDto;

  @ApiPropertyOptional({ description: 'Optional conditions group' })
  @IsOptional()
  conditions?: ConditionGroupDto | ConditionRuleDto[];

  @ApiProperty({ description: 'List of ordered actions to execute', type: [ActionConfigDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ActionConfigDto)
  actions!: ActionConfigDto[];
}

export class UpdateAutomationRuleDto {
  @ApiPropertyOptional({ description: 'Rule name' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: 'Rule description' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: 'Rule trigger configuration' })
  @IsOptional()
  trigger?: TriggerConfigDto;

  @ApiPropertyOptional({ description: 'Conditions' })
  @IsOptional()
  conditions?: ConditionGroupDto | ConditionRuleDto[];

  @ApiPropertyOptional({ description: 'Ordered actions' })
  @IsOptional()
  @IsArray()
  actions?: ActionConfigDto[];

  @ApiPropertyOptional({ description: 'Status' })
  @IsOptional()
  @IsIn(['ACTIVE', 'PAUSED', 'DRAFT', 'ARCHIVED'])
  status?: string;
}

export class SimulateAutomationDto {
  @ApiProperty({ description: 'Sample task UUID to test against' })
  @IsString()
  @IsNotEmpty()
  taskId!: string;

  @ApiProperty({ description: 'Trigger type' })
  @IsString()
  @IsNotEmpty()
  triggerType!: string;

  @ApiPropertyOptional({ description: 'Optional conditions' })
  @IsOptional()
  conditions?: ConditionGroupDto | ConditionRuleDto[];

  @ApiProperty({ description: 'Actions to simulate', type: [ActionConfigDto] })
  @IsArray()
  actions!: ActionConfigDto[];
}
