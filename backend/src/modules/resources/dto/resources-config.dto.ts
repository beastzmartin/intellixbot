import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ActivateResourceModuleDto {
  @ApiPropertyOptional({ description: 'Preset configuration key', enum: ['SIMPLE', 'PROFESSIONAL', 'ENTERPRISE'] })
  @IsOptional()
  @IsIn(['SIMPLE', 'PROFESSIONAL', 'ENTERPRISE'])
  presetKey?: 'SIMPLE' | 'PROFESSIONAL' | 'ENTERPRISE';

  @ApiPropertyOptional({ description: 'Industry starter template', enum: ['GENERAL', 'RETAIL', 'WAREHOUSE', 'CONSTRUCTION', 'FIELD_SERVICE', 'RESTAURANT', 'FACILITY', 'CLINIC_PHARMACY', 'MANUFACTURING', 'SERVICES'] })
  @IsOptional()
  @IsString()
  industryTemplate?: string;

  @ApiPropertyOptional({ description: 'Also automatically enable required prerequisite modules (e.g., records when enabling inventory)' })
  @IsOptional()
  @IsBoolean()
  includeDependencies?: boolean;

  @ApiPropertyOptional({ description: 'Explicit list of sub-features to enable' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  enabledFeatures?: string[];

  @ApiPropertyOptional({ description: 'Optional expected version for optimistic concurrency' })
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;

  @ApiPropertyOptional({ description: 'Idempotency key to make activation calls retry-safe' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;
}

export class DeactivateResourceModuleDto {
  @ApiPropertyOptional({ description: 'Explicit acknowledgment when disabling a parent module also disables dependent modules' })
  @IsOptional()
  @IsBoolean()
  acknowledgeDependentDisable?: boolean;

  @ApiPropertyOptional({ description: 'Optional expected version for optimistic concurrency' })
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

export class ApplyResourcePresetDto {
  @ApiProperty({ enum: ['SIMPLE', 'PROFESSIONAL', 'ENTERPRISE'] })
  @IsIn(['SIMPLE', 'PROFESSIONAL', 'ENTERPRISE'])
  presetKey!: 'SIMPLE' | 'PROFESSIONAL' | 'ENTERPRISE';

  @ApiPropertyOptional({ description: 'Apply without persisting; returns exact diff impact summary' })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

export class UpdateResourceSettingsDto {
  @ApiPropertyOptional({ enum: ['records', 'inventory'] })
  @IsOptional()
  @IsIn(['records', 'inventory'])
  moduleKey?: 'records' | 'inventory';

  @ApiPropertyOptional({ description: 'Sub-feature toggles to enable for this module' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  enabledFeatures?: string[];

  @ApiPropertyOptional({ description: 'Dynamic workspace terminology overrides' })
  @IsOptional()
  @IsObject()
  terminologyOverrides?: Record<string, { singular: string; plural: string }>;

  @ApiPropertyOptional({ description: 'Structured operational settings (uiComplexity, autoGenerateCodes, requireCategoryForItems, etc.)' })
  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

export class SaveResourceOnboardingStepDto {
  @ApiProperty({ minimum: 1, maximum: 8 })
  @IsInt()
  @Min(1)
  @Max(8)
  step!: number;

  @ApiPropertyOptional({ description: 'Selected modules to configure (e.g., ["records", "inventory"])' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  selectedModules?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  industryTemplate?: string;

  @ApiPropertyOptional({ enum: ['SIMPLE', 'PROFESSIONAL', 'ENTERPRISE'] })
  @IsOptional()
  @IsIn(['SIMPLE', 'PROFESSIONAL', 'ENTERPRISE'])
  presetKey?: 'SIMPLE' | 'PROFESSIONAL' | 'ENTERPRISE';

  @ApiPropertyOptional({ description: 'Step form draft payload preserved across reloads' })
  @IsOptional()
  @IsObject()
  draftPayload?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  markStepCompleted?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

export class CompleteResourceOnboardingDto {
  @ApiProperty({ description: 'Modules to activate (only activatable modules permitted)', type: [String] })
  @IsArray()
  @IsString({ each: true })
  selectedModules!: string[];

  @ApiPropertyOptional({ enum: ['SIMPLE', 'PROFESSIONAL', 'ENTERPRISE'] })
  @IsOptional()
  @IsIn(['SIMPLE', 'PROFESSIONAL', 'ENTERPRISE'])
  presetKey?: 'SIMPLE' | 'PROFESSIONAL' | 'ENTERPRISE';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  industryTemplate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  terminologyOverrides?: Record<string, { singular: string; plural: string }>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  enabledFeatures?: string[];

  @ApiPropertyOptional({ description: 'Optional starter records/categories/UOMs/initial location setup' })
  @IsOptional()
  @IsObject()
  setupOptions?: Record<string, unknown>;
}
