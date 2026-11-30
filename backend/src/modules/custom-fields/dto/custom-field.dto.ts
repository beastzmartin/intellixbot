import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  MaxLength,
  IsIn,
  IsBoolean,
  IsNumber,
  IsArray,
} from 'class-validator';
import { IsEntityId, NormalizeOptionalId } from '../../../common/dto/id-validators';

export const VALID_FIELD_TYPES = [
  'TEXT',
  'LONG_TEXT',
  'NUMBER',
  'DECIMAL',
  'CURRENCY',
  'PERCENTAGE',
  'CHECKBOX',
  'BOOLEAN_YES_NO',
  'SINGLE_SELECT',
  'MULTI_SELECT',
  'DATE',
  'DATETIME',
  'EMAIL',
  'PHONE',
  'URL',
  'USER',
  'DEPARTMENT',
  'PROJECT',
  'CLIENT',
  'FILE',
  'RATING',
  'DURATION',
  'FORMULA',
] as const;

export type CustomFieldType = (typeof VALID_FIELD_TYPES)[number];

export class CreateCustomFieldDto {
  @ApiProperty({ description: 'Custom field name', example: 'Estimated Sprint Points' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name!: string;

  @ApiPropertyOptional({ description: 'Field description' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;

  @ApiProperty({
    description: 'Custom field type',
    enum: VALID_FIELD_TYPES,
    example: 'NUMBER',
  })
  @IsIn(VALID_FIELD_TYPES as unknown as string[])
  fieldType!: CustomFieldType;

  @ApiPropertyOptional({ description: 'Project ID if scoped to a single project' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  projectId?: string;

  @ApiPropertyOptional({ description: 'JSON configuration string (options, min, max, symbol)' })
  @IsOptional()
  @IsString()
  configuration?: string;

  @ApiPropertyOptional({ description: 'Default value for this field' })
  @IsOptional()
  @IsString()
  defaultValue?: string;

  @ApiPropertyOptional({ description: 'Whether this field is mandatory' })
  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;

  @ApiPropertyOptional({ description: 'Sort order index' })
  @IsOptional()
  @IsNumber()
  sortOrder?: number;

  @ApiPropertyOptional({ enum: ['WORKSPACE', 'DEPARTMENT', 'PROJECT', 'TASK_TYPE'], default: 'WORKSPACE' })
  @IsOptional()
  @IsIn(['WORKSPACE', 'DEPARTMENT', 'PROJECT', 'TASK_TYPE'])
  scopeType?: string;

  @ApiPropertyOptional({ type: [String], description: 'Target IDs or task type keys when scoped' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  scopeIds?: string[];

  @ApiPropertyOptional({ enum: ['INTERNAL', 'CLIENT_SHARED'], default: 'INTERNAL' })
  @IsOptional()
  @IsIn(['INTERNAL', 'CLIENT_SHARED'])
  visibility?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  viewRoleKeys?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  editRoleKeys?: string[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  includeInExports?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  showInTaskCard?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  showInQuickCreate?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  formulaExpression?: string;
}

export class UpdateCustomFieldDto {
  @ApiPropertyOptional({ description: 'Custom field name' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name?: string;

  @ApiPropertyOptional({ description: 'Field description' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;

  @ApiPropertyOptional({ enum: VALID_FIELD_TYPES })
  @IsOptional()
  @IsIn(VALID_FIELD_TYPES as unknown as string[])
  fieldType?: CustomFieldType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  forceTypeChange?: boolean;

  @ApiPropertyOptional({ description: 'JSON configuration string' })
  @IsOptional()
  @IsString()
  configuration?: string;

  @ApiPropertyOptional({ description: 'Default value' })
  @IsOptional()
  @IsString()
  defaultValue?: string;

  @ApiPropertyOptional({ description: 'Mandatory toggle' })
  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;

  @ApiPropertyOptional({ description: 'Sort order index' })
  @IsOptional()
  @IsNumber()
  sortOrder?: number;

  @ApiPropertyOptional({ enum: ['WORKSPACE', 'DEPARTMENT', 'PROJECT', 'TASK_TYPE'] })
  @IsOptional()
  @IsIn(['WORKSPACE', 'DEPARTMENT', 'PROJECT', 'TASK_TYPE'])
  scopeType?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  scopeIds?: string[];

  @ApiPropertyOptional({ enum: ['INTERNAL', 'CLIENT_SHARED'] })
  @IsOptional()
  @IsIn(['INTERNAL', 'CLIENT_SHARED'])
  visibility?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  viewRoleKeys?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  editRoleKeys?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  includeInExports?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  showInTaskCard?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  showInQuickCreate?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  formulaExpression?: string;
}

export class SetCustomFieldValueDto {
  @ApiProperty({ description: 'Custom field value (JSON or primitive string)' })
  @IsString()
  value!: string;
}
