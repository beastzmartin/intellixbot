import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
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
import { Type } from 'class-transformer';

export class CreateInventoryCategoryDto {
  @ApiProperty()
  @IsString()
  @MaxLength(80)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  parentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ enum: ['STOCKABLE', 'NON_STOCKABLE', 'SERVICE', 'CONSUMABLE', 'ASSET_TYPE'] })
  @IsOptional()
  @IsIn(['STOCKABLE', 'NON_STOCKABLE', 'SERVICE', 'CONSUMABLE', 'ASSET_TYPE'])
  defaultClassification?: string;

  @ApiPropertyOptional({ enum: ['NONE', 'BATCH', 'SERIAL'] })
  @IsOptional()
  @IsIn(['NONE', 'BATCH', 'SERIAL'])
  defaultTrackingMode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  defaultUomId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class UpdateInventoryCategoryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  code?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['STOCKABLE', 'NON_STOCKABLE', 'SERVICE', 'CONSUMABLE', 'ASSET_TYPE'])
  defaultClassification?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['NONE', 'BATCH', 'SERIAL'])
  defaultTrackingMode?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  defaultUomId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

export class CreateUomDto {
  @ApiProperty()
  @IsString()
  @MaxLength(20)
  @Matches(/^[A-Za-z0-9_-]+$/)
  code!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(80)
  name!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(20)
  symbol!: string;

  @ApiProperty({ enum: ['COUNT', 'WEIGHT', 'VOLUME', 'LENGTH', 'AREA', 'TIME', 'PACKAGING'] })
  @IsIn(['COUNT', 'WEIGHT', 'VOLUME', 'LENGTH', 'AREA', 'TIME', 'PACKAGING'])
  dimension!: 'COUNT' | 'WEIGHT' | 'VOLUME' | 'LENGTH' | 'AREA' | 'TIME' | 'PACKAGING';

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isBaseUnit?: boolean;

  @ApiPropertyOptional({ minimum: 0, maximum: 10 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  decimalPrecision?: number;
}

export class UpsertUomConversionDto {
  @ApiPropertyOptional({ description: 'Leave empty for workspace global conversion, or pass itemId for item-specific packaging' })
  @IsOptional()
  @IsUUID()
  itemId?: string;

  @ApiProperty()
  @IsUUID()
  fromUomId!: string;

  @ApiProperty()
  @IsUUID()
  toUomId!: string;

  @ApiProperty({ description: 'Decimal string or positive number: 1 fromUom = factor * toUom' })
  @IsString()
  factor!: string;
}

export class ConvertUomQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  itemId?: string;

  @ApiProperty()
  @IsUUID()
  fromUomId!: string;

  @ApiProperty()
  @IsUUID()
  toUomId!: string;

  @ApiProperty()
  @IsString()
  quantity!: string;
}

export class VariantAxisInputDto {
  @ApiProperty()
  @IsString()
  @MaxLength(40)
  name!: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  values!: string[];
}

export class CreateInventoryItemDto {
  @ApiProperty()
  @IsString()
  @MaxLength(160)
  name!: string;

  @ApiPropertyOptional({ description: 'Auto-generated if omitted' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  itemCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ enum: ['STOCKABLE', 'NON_STOCKABLE', 'SERVICE', 'CONSUMABLE', 'ASSET_TYPE'] })
  @IsOptional()
  @IsIn(['STOCKABLE', 'NON_STOCKABLE', 'SERVICE', 'CONSUMABLE', 'ASSET_TYPE'])
  classification?: string;

  @ApiPropertyOptional({ enum: ['NONE', 'BATCH', 'SERIAL'] })
  @IsOptional()
  @IsIn(['NONE', 'BATCH', 'SERIAL'])
  trackingMode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiProperty()
  @IsUUID()
  baseUomId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  defaultPurchaseUomId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  defaultIssueUomId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  hasVariants?: boolean;

  @ApiPropertyOptional({ type: [VariantAxisInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => VariantAxisInputDto)
  variantAxes?: VariantAxisInputDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  brand?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  manufacturer?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  defaultUnitCost?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  defaultSellingPrice?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  currency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  taxCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isTaxable?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  minStockThreshold?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reorderPoint?: string;

  @ApiPropertyOptional({ description: 'Optional initial SKU identifier' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  sku?: string;

  @ApiPropertyOptional({ description: 'Optional initial barcode identifier' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  barcode?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional({ enum: ['DRAFT', 'ACTIVE', 'INACTIVE'] })
  @IsOptional()
  @IsIn(['DRAFT', 'ACTIVE', 'INACTIVE'])
  status?: 'DRAFT' | 'ACTIVE' | 'INACTIVE';

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  fieldValues?: Record<string, string | number | boolean | string[] | null>;
}

export class UpdateInventoryItemDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['STOCKABLE', 'NON_STOCKABLE', 'SERVICE', 'CONSUMABLE', 'ASSET_TYPE'])
  classification?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['NONE', 'BATCH', 'SERIAL'])
  trackingMode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  baseUomId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  defaultPurchaseUomId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  defaultIssueUomId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  brand?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  manufacturer?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  defaultUnitCost?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  defaultSellingPrice?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  currency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  taxCode?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isTaxable?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  minStockThreshold?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reorderPoint?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional({ enum: ['DRAFT', 'ACTIVE', 'INACTIVE'] })
  @IsOptional()
  @IsIn(['DRAFT', 'ACTIVE', 'INACTIVE'])
  status?: 'DRAFT' | 'ACTIVE' | 'INACTIVE';

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  fieldValues?: Record<string, string | number | boolean | string[] | null>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

export class GenerateVariantsDto {
  @ApiProperty({ type: [VariantAxisInputDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => VariantAxisInputDto)
  axes!: VariantAxisInputDto[];

  @ApiPropertyOptional({ description: 'Preview candidate variant combinations without persisting' })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;

  @ApiPropertyOptional({ description: 'Auto-assign SKUs to newly generated variants' })
  @IsOptional()
  @IsBoolean()
  autoGenerateSkus?: boolean;
}

export class UpsertItemIdentifierDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  variantId?: string;

  @ApiProperty({ enum: ['SKU', 'BARCODE', 'QR', 'INTERNAL_CODE', 'MANUFACTURER_PART'] })
  @IsIn(['SKU', 'BARCODE', 'QR', 'INTERNAL_CODE', 'MANUFACTURER_PART'])
  identifierType!: 'SKU' | 'BARCODE' | 'QR' | 'INTERNAL_CODE' | 'MANUFACTURER_PART';

  @ApiPropertyOptional({ enum: ['EAN13', 'UPCA', 'CODE128', 'QR', 'CUSTOM'] })
  @IsOptional()
  @IsIn(['EAN13', 'UPCA', 'CODE128', 'QR', 'CUSTOM'])
  barcodeFormat?: 'EAN13' | 'UPCA' | 'CODE128' | 'QR' | 'CUSTOM';

  @ApiProperty()
  @IsString()
  @MaxLength(256)
  value!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean;
}

export class CreateResourceLocationDto {
  @ApiProperty()
  @IsString()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  code?: string;

  @ApiProperty({ enum: ['BRANCH', 'WAREHOUSE', 'ZONE', 'AISLE', 'RACK', 'BIN', 'SITE', 'ROOM', 'COUNTER', 'OTHER'] })
  @IsIn(['BRANCH', 'WAREHOUSE', 'ZONE', 'AISLE', 'RACK', 'BIN', 'SITE', 'ROOM', 'COUNTER', 'OTHER'])
  locationType!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  parentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isStockHolding?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(250)
  addressLine?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  city?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  state?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  country?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  postalCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  hrmsBranchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  workspaceLocationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  managerUserId?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedRoleKeys?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class UpdateResourceLocationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['BRANCH', 'WAREHOUSE', 'ZONE', 'AISLE', 'RACK', 'BIN', 'SITE', 'ROOM', 'COUNTER', 'OTHER'])
  locationType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isStockHolding?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'])
  status?: 'ACTIVE' | 'INACTIVE';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(250)
  addressLine?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  city?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  state?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  country?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  postalCode?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedRoleKeys?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

export class UpsertItemLocationConfigDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  variantId?: string;

  @ApiProperty()
  @IsUUID()
  locationId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  preferredBinCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  minThreshold?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  maxThreshold?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reorderPoint?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(400)
  notes?: string;
}
