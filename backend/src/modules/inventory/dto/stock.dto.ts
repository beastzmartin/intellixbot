import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ADJUSTMENT_REASONS, ISSUE_REASONS, PLACEABLE_STATES, RECEIPT_REASONS } from '../stock/stock.constants';

/**
 * Inventory Core Engine command DTOs (Master Prompt 02).
 * Quantities and costs are decimal strings (e.g. "12.5"); they are parsed with exact Decimal
 * arithmetic in the service. Every command carries a client-generated idempotencyKey.
 */
const IDEMPOTENCY = /^[A-Za-z0-9._:-]{8,120}$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

abstract class CommandDto {
  @ApiProperty({ description: 'Client-generated key; retries with the same key and payload never double-post.' })
  @IsString()
  @Matches(IDEMPOTENCY)
  idempotencyKey!: string;
}

export class StockLineDto {
  @ApiProperty() @IsUUID() itemId!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() variantId?: string;
  @ApiProperty({ example: '12.5', description: 'Decimal string in the chosen unit' }) @IsDefined() quantity!: string;
  @ApiPropertyOptional({ description: 'Unit the quantity is entered in (defaults to the item base unit)' })
  @IsOptional()
  @IsUUID()
  uomId?: string;
}

export class CostedStockLineDto extends StockLineDto {
  @ApiPropertyOptional({ example: '420.00', description: 'Unit cost per entered unit, in the item currency' })
  @IsOptional()
  @IsDefined()
  unitCost?: string;

  @ApiPropertyOptional({ description: 'Required to post a zero unit cost (free stock)' })
  @IsOptional()
  @IsBoolean()
  zeroCostConfirmed?: boolean;
}

export class OpeningStockDto extends CommandDto {
  @ApiProperty() @IsUUID() locationId!: string;
  @ApiPropertyOptional({ example: '2026-12-01' }) @IsOptional() @Matches(DATE_ONLY) effectiveDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @ApiProperty({ type: [CostedStockLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => CostedStockLineDto)
  lines!: CostedStockLineDto[];
}

export class StockReceiptDto extends CommandDto {
  @ApiProperty() @IsUUID() locationId!: string;
  @ApiProperty({ enum: RECEIPT_REASONS }) @IsIn(RECEIPT_REASONS as unknown as string[]) reasonCode!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) externalReference?: string;
  @ApiPropertyOptional({ enum: PLACEABLE_STATES, default: 'AVAILABLE' })
  @IsOptional()
  @IsIn(PLACEABLE_STATES)
  targetState?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @ApiProperty({ type: [CostedStockLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => CostedStockLineDto)
  lines!: CostedStockLineDto[];
}

export class StockIssueDto extends CommandDto {
  @ApiProperty() @IsUUID() locationId!: string;
  @ApiProperty({ enum: ISSUE_REASONS }) @IsIn(ISSUE_REASONS as unknown as string[]) reasonCode!: string;
  @ApiPropertyOptional({ description: 'Free-text recipient reference (no custody tracking in this phase)' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  recipientReference?: string;
  @ApiPropertyOptional({ description: 'Fulfil this reservation (single-line issue of the reserved item)' })
  @IsOptional()
  @IsUUID()
  reservationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @ApiProperty({ type: [StockLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => StockLineDto)
  lines!: StockLineDto[];
}

export class StockAdjustmentDto extends CommandDto {
  @ApiProperty() @IsUUID() locationId!: string;
  @ApiProperty({ enum: ['INCREASE', 'DECREASE'] }) @IsIn(['INCREASE', 'DECREASE']) direction!: 'INCREASE' | 'DECREASE';
  @ApiProperty({ enum: ADJUSTMENT_REASONS }) @IsIn(ADJUSTMENT_REASONS as unknown as string[]) reasonCode!: string;
  @ApiPropertyOptional({ enum: PLACEABLE_STATES, default: 'AVAILABLE' })
  @IsOptional()
  @IsIn(PLACEABLE_STATES)
  stockState?: string;
  @ApiProperty() @IsString() @MaxLength(1000) notes!: string;
  @ApiProperty({ type: [CostedStockLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => CostedStockLineDto)
  lines!: CostedStockLineDto[];
}

export class StockConditionChangeDto extends CommandDto {
  @ApiProperty() @IsUUID() locationId!: string;
  @ApiProperty({ enum: PLACEABLE_STATES }) @IsIn(PLACEABLE_STATES) fromState!: string;
  @ApiProperty({ enum: PLACEABLE_STATES }) @IsIn(PLACEABLE_STATES) toState!: string;
  @ApiProperty() @IsString() @MaxLength(1000) reason!: string;
  @ApiProperty({ type: [StockLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => StockLineDto)
  lines!: StockLineDto[];
}

export class ReturnLineDto {
  @ApiProperty({ description: 'Movement id of the original issue line' }) @IsUUID() sourceMovementId!: string;
  @ApiProperty({ example: '4', description: 'Quantity in the item base unit' }) @IsDefined() quantity!: string;
}

export class StockReturnDto extends CommandDto {
  @ApiProperty() @IsUUID() sourceTransactionId!: string;
  @ApiPropertyOptional({ enum: PLACEABLE_STATES, default: 'AVAILABLE' })
  @IsOptional()
  @IsIn(PLACEABLE_STATES)
  targetState?: string;
  @ApiProperty() @IsString() @MaxLength(1000) reason!: string;
  @ApiProperty({ type: [ReturnLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ReturnLineDto)
  lines!: ReturnLineDto[];
}

export class ReverseTransactionDto extends CommandDto {
  @ApiProperty() @IsString() @MaxLength(1000) reason!: string;
}

export class CreateReservationDto extends CommandDto {
  @ApiProperty() @IsUUID() locationId!: string;
  @ApiProperty() @IsUUID() itemId!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() variantId?: string;
  @ApiProperty({ example: '7' }) @IsDefined() quantity!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() uomId?: string;
  @ApiPropertyOptional({ description: 'ISO timestamp after which the reservation stops holding stock' })
  @IsOptional()
  @IsISO8601()
  expiresAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) purpose?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) externalReference?: string;
}

export class ReleaseReservationDto extends CommandDto {
  @ApiPropertyOptional({ description: 'Base-unit quantity to release; omit to release everything outstanding' })
  @IsOptional()
  @IsDefined()
  quantity?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class TransferLineInputDto extends StockLineDto {}

export class CreateTransferDto extends CommandDto {
  @ApiProperty() @IsUUID() sourceLocationId!: string;
  @ApiProperty() @IsUUID() destinationLocationId!: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE_ONLY) requestedDate?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE_ONLY) expectedArrivalDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @ApiProperty({ type: [TransferLineInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => TransferLineInputDto)
  lines!: TransferLineInputDto[];
}

export class TransferLineQtyDto {
  @ApiProperty() @IsUUID() lineId!: string;
  @ApiProperty({ example: '20', description: 'Base-unit quantity' }) @IsDefined() quantity!: string;
}

export class TransferMovementDto extends CommandDto {
  @ApiPropertyOptional({ type: [TransferLineQtyDto], description: 'Omit to move every outstanding quantity' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => TransferLineQtyDto)
  lines?: TransferLineQtyDto[];
  @ApiPropertyOptional({ enum: PLACEABLE_STATES, description: 'Receipt only: state stock arrives in (default AVAILABLE)' })
  @IsOptional()
  @IsIn(PLACEABLE_STATES)
  targetState?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class CancelTransferDto {
  @ApiProperty() @IsInt() @Min(1) expectedVersion!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class StockQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() itemId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() locationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) search?: string;
  @ApiPropertyOptional({ enum: ['ALL', 'IN_STOCK', 'LOW', 'OUT'] }) @IsOptional() @IsIn(['ALL', 'IN_STOCK', 'LOW', 'OUT']) status?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) pageSize?: number;
}

export class MovementQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() itemId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() locationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) transactionType?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE_ONLY) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE_ONLY) to?: string;
  @ApiPropertyOptional({ description: 'Return transactions with postingSeq lower than this cursor' })
  @IsOptional()
  @Matches(/^\d{1,19}$/)
  cursor?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) limit?: number;
}
