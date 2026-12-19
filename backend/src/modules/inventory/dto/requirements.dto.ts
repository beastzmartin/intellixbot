import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/** Master Prompt 03, sections 8–9 — task material requirements and service kits. Quantities are decimal strings. */
const IDEMPOTENCY = /^[A-Za-z0-9._:-]{8,120}$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

abstract class CommandDto {
  @ApiProperty() @IsString() @Matches(IDEMPOTENCY) idempotencyKey!: string;
}

export class RecipeLineInputDto {
  @ApiProperty() @IsUUID() itemId!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() variantId?: string;
  @ApiProperty({ example: '250' }) @IsDefined() quantity!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() uomId?: string;
  @ApiPropertyOptional({ enum: ['MATERIAL', 'TOOL'] }) @IsOptional() @IsIn(['MATERIAL', 'TOOL']) lineKind?: 'MATERIAL' | 'TOOL';
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isOptional?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class RequirementLineInputDto extends RecipeLineInputDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() preferredLocationId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE_ONLY) requiredDate?: string;
  @ApiPropertyOptional({ example: '120', description: 'Estimated unit cost per base unit (needs cost visibility)' }) @IsOptional() estimatedUnitCost?: string;
  @ApiPropertyOptional({ description: 'Approved alternative item (planning note; never substituted automatically)' }) @IsOptional() @IsUUID() substituteItemId?: string;
}

export class ReviseRequirementsDto extends CommandDto {
  @ApiProperty({ description: 'Current requirement revision (0 when the task has none yet)' }) @IsInt() @Min(0) expectedRevision!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @ApiProperty({ type: [RequirementLineInputDto], description: 'Replaces the current lines; an empty list clears them' })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => RequirementLineInputDto)
  lines!: RequirementLineInputDto[];
}

export class ApplyRecipeDto extends CommandDto {
  @ApiProperty() @IsUUID() recipeId!: string;
  @ApiPropertyOptional({ description: 'Kit version (default: current)' }) @IsOptional() @IsInt() @Min(1) version?: number;
  @ApiProperty() @IsInt() @Min(0) expectedRevision!: number;
  @ApiPropertyOptional({ description: 'Copy optional kit lines too (default false)' }) @IsOptional() @IsBoolean() includeOptional?: boolean;
  @ApiPropertyOptional({ example: '2', description: 'Multiply kit quantities (e.g. 2 rooms)' }) @IsOptional() multiplier?: string;
}

export class RequestFromRequirementsDto extends CommandDto {
  @ApiProperty() @IsUUID() sourceLocationId!: string;
  @ApiPropertyOptional({ description: 'Requirement line ids (default: every required material line with something left to request)' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  lineIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() includeOptional?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class CreateRecipeDto extends CommandDto {
  @ApiProperty() @IsString() @MaxLength(160) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @ApiPropertyOptional({ example: 'AC servicing tasks' }) @IsOptional() @IsString() @MaxLength(160) appliesTo?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(10080) expectedDurationMinutes?: number;
  @ApiProperty({ type: [RecipeLineInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => RecipeLineInputDto)
  lines!: RecipeLineInputDto[];
}

export class PublishRecipeVersionDto extends CommandDto {
  @ApiProperty({ description: 'Version you edited (optimistic concurrency)' }) @IsInt() @Min(1) expectedVersion!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) changeNote?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) appliesTo?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(10080) expectedDurationMinutes?: number;
  @ApiProperty({ type: [RecipeLineInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => RecipeLineInputDto)
  lines!: RecipeLineInputDto[];
}

export class RecipeStatusDto extends CommandDto {
  @ApiProperty({ enum: ['ACTIVE', 'ARCHIVED'] }) @IsIn(['ACTIVE', 'ARCHIVED']) status!: 'ACTIVE' | 'ARCHIVED';
}

export class RecipeQueryDto {
  @ApiPropertyOptional({ enum: ['ACTIVE', 'ARCHIVED', 'ALL'] }) @IsOptional() @IsIn(['ACTIVE', 'ARCHIVED', 'ALL']) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) q?: string;
}
