import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDefined,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/** Master Prompt 03 — material request DTOs. Quantities are decimal strings. */
const IDEMPOTENCY = /^[A-Za-z0-9._:-]{8,120}$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

abstract class MaterialCommandDto {
  @ApiProperty() @IsString() @Matches(IDEMPOTENCY) idempotencyKey!: string;
}

export class MaterialRequestLineInputDto {
  @ApiProperty() @IsUUID() itemId!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() variantId?: string;
  @ApiProperty({ example: '5' }) @IsDefined() quantity!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() uomId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class CreateMaterialRequestDto extends MaterialCommandDto {
  @ApiProperty({ description: 'Warehouse the materials should come from' }) @IsUUID() sourceLocationId!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() taskId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @ApiPropertyOptional({ enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] }) @IsOptional() @IsIn(['LOW', 'MEDIUM', 'HIGH', 'URGENT']) priority?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE_ONLY) requiredDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @ApiProperty({ type: [MaterialRequestLineInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => MaterialRequestLineInputDto)
  lines!: MaterialRequestLineInputDto[];
}

export class ReviseMaterialRequestDto extends MaterialCommandDto {
  @ApiProperty() @IsInt() @Min(1) expectedRevision!: number;
  @ApiPropertyOptional({ type: [MaterialRequestLineInputDto], description: 'Replaces all lines (only before anything is issued)' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => MaterialRequestLineInputDto)
  lines?: MaterialRequestLineInputDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class SimpleMaterialCommandDto extends MaterialCommandDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class ApprovedLineDto {
  @ApiProperty() @IsUUID() lineId!: string;
  @ApiProperty({ example: '15', description: 'Approved base-unit quantity (may be lower than requested)' }) @IsDefined() approvedQuantity!: string;
}

export class DecideMaterialRequestDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT'] }) @IsIn(['APPROVE', 'REJECT']) decision!: 'APPROVE' | 'REJECT';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) comment?: string;
  @ApiPropertyOptional({ type: [ApprovedLineDto], description: 'Partial approval: lower approved quantities' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ApprovedLineDto)
  lines?: ApprovedLineDto[];
}

export class MaterialLineQtyDto {
  @ApiProperty() @IsUUID() lineId!: string;
  @ApiProperty({ example: '4', description: 'Base-unit quantity' }) @IsDefined() quantity!: string;
}

export class MaterialLinesCommandDto extends MaterialCommandDto {
  @ApiPropertyOptional({ type: [MaterialLineQtyDto], description: 'Omit to act on every outstanding quantity' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => MaterialLineQtyDto)
  lines?: MaterialLineQtyDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class ConsumeMaterialDto extends MaterialCommandDto {
  @ApiProperty() @IsUUID() lineId!: string;
  @ApiProperty({ example: '4' }) @IsDefined() quantity!: string;
  @ApiProperty({ enum: ['USED', 'WASTED'] }) @IsIn(['USED', 'WASTED']) kind!: 'USED' | 'WASTED';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class ReturnMaterialDto extends MaterialCommandDto {
  @ApiProperty({ type: [MaterialLineQtyDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => MaterialLineQtyDto)
  lines!: MaterialLineQtyDto[];
  @ApiPropertyOptional({ enum: ['AVAILABLE', 'DAMAGED', 'QUARANTINED'], default: 'AVAILABLE' })
  @IsOptional()
  @IsIn(['AVAILABLE', 'DAMAGED', 'QUARANTINED'])
  condition?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class MaterialRequestQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() taskId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) status?: string;
  @ApiPropertyOptional({ description: 'Only my own requests' }) @IsOptional() @IsIn(['true', 'false']) mine?: string;
}
