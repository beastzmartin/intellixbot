import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateStudioAutomationDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  definition?: Record<string, unknown>;
}

export class SaveAutomationDraftDto {
  @ApiProperty({ type: 'object', additionalProperties: true }) @IsObject() definition!: Record<
    string,
    unknown
  >;
  @ApiProperty({ description: 'draftRevision you edited' })
  @IsInt()
  @Min(0)
  expectedRevision!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
}

export class PublishAutomationDto {
  @ApiProperty({ description: 'draftRevision you publish' })
  @IsInt()
  @Min(0)
  expectedRevision!: number;
}

export class CutoverAutomationDto {
  @ApiProperty({ description: 'activeVersion of the classic rule you checked' })
  @IsInt()
  @Min(0)
  expectedActiveVersion!: number;
}

export class StartAutomationRunDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() taskId?: string;
  @ApiPropertyOptional({ description: 'Same key = same run' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  idempotencyKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class ResolveAutomationStepDto {
  @ApiProperty({ enum: ['SUCCEEDED', 'FAILED'], description: 'What the provider actually did' })
  @IsIn(['SUCCEEDED', 'FAILED'])
  outcome!: 'SUCCEEDED' | 'FAILED';
}

export class ListAutomationRunsQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() ruleId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['QUEUED', 'RUNNING', 'WAITING', 'PAUSED', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'EXPIRED'])
  status?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class UpdateAutomationSpendDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() paused?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) pausedReason?: string;
  @ApiPropertyOptional({
    nullable: true,
    description: 'Monthly cap in wallet minor units; null removes it',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  monthlyBudgetMinor?: number | null;
}

export class AutomationCatalogQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) search?: string;
  @ApiPropertyOptional({ enum: ['DRAFT', 'ACTIVE', 'PAUSED', 'DISABLED', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['DRAFT', 'ACTIVE', 'PAUSED', 'DISABLED', 'ARCHIVED'])
  status?: string;
  @ApiPropertyOptional({ enum: ['LEGACY', 'STUDIO_V1'] })
  @IsOptional()
  @IsIn(['LEGACY', 'STUDIO_V1'])
  engine?: string;
  @ApiPropertyOptional({ description: 'Owning module of any step, e.g. automations, ai' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  module?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() ownerId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class AutomationDashboardQueryDto {
  @ApiPropertyOptional({
    enum: [1, 7, 30, 90],
    default: 7,
    description: 'Window in days, ending now',
  })
  @IsOptional()
  @Type(() => Number)
  @IsIn([1, 7, 30, 90])
  days?: number;
}

export class AutomationExecutionsQueryDto extends AutomationDashboardQueryDto {
  @ApiPropertyOptional({ enum: ['SUCCEEDED', 'FAILED', 'PENDING', 'OTHER'] })
  @IsOptional()
  @IsIn(['SUCCEEDED', 'FAILED', 'PENDING', 'OTHER'])
  outcome?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() ruleId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class EstimateAutomationDto {
  @ApiProperty({ type: 'object', additionalProperties: true }) @IsObject() definition!: Record<
    string,
    unknown
  >;
}

export class SetAutomationStatusDto {
  @ApiProperty({ enum: ['ACTIVE', 'PAUSED', 'ARCHIVED'] })
  @IsIn(['ACTIVE', 'PAUSED', 'ARCHIVED'])
  status!: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  @ApiPropertyOptional({
    description: 'The status you saw; the change applies only if it is still that',
  })
  @IsOptional()
  @IsIn(['DRAFT', 'ACTIVE', 'PAUSED', 'DISABLED', 'ARCHIVED'])
  expectedStatus?: string;
}

export class RollbackAutomationDto {
  @ApiProperty({ description: 'Earlier version to publish again' })
  @IsInt()
  @Min(1)
  version!: number;
  @ApiProperty({ description: 'activeVersion you saw in the history' })
  @IsInt()
  @Min(0)
  expectedActiveVersion!: number;
  @ApiPropertyOptional({ description: 'Replace an unpublished draft with the restored definition' })
  @IsOptional()
  @IsBoolean()
  discardDraft?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class CheckPublishAutomationDto {
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description: 'Definition to check; the saved draft when absent',
  })
  @IsOptional()
  @IsObject()
  definition?: Record<string, unknown>;
}

export class CompareAutomationVersionsQueryDto {
  @ApiProperty({ description: 'Version number or "draft"' })
  @IsString()
  @MaxLength(12)
  from!: string;
  @ApiProperty({ description: 'Version number or "draft"' })
  @IsString()
  @MaxLength(12)
  to!: string;
}
