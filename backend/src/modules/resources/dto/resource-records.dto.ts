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
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreateRecordTypeDto {
  @ApiProperty()
  @IsString()
  @MaxLength(80)
  singularName!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(80)
  pluralName!: string;

  @ApiPropertyOptional({ description: 'Immutable key slug (auto-generated if omitted)' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  @Matches(/^[a-z][a-z0-9_]*$/, { message: 'key must start with a letter and contain lowercase letters, numbers, or underscores.' })
  key?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  icon?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  color?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(12)
  codePrefix?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enableHierarchy?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowDuplicateNames?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  showInNavigation?: boolean;
}

export class UpdateRecordTypeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  singularName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  pluralName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  icon?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  color?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(12)
  codePrefix?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enableHierarchy?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowDuplicateNames?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  showInNavigation?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

export class FieldOptionInputDto {
  @ApiProperty()
  @IsString()
  @MaxLength(64)
  key!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  label!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  color?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateResourceFieldDto {
  @ApiProperty({ enum: ['RECORD_TYPE', 'INVENTORY_ITEM', 'INVENTORY_VARIANT'] })
  @IsIn(['RECORD_TYPE', 'INVENTORY_ITEM', 'INVENTORY_VARIANT'])
  scopeKind!: 'RECORD_TYPE' | 'INVENTORY_ITEM' | 'INVENTORY_VARIANT';

  @ApiPropertyOptional({ description: 'Required when scopeKind is RECORD_TYPE' })
  @IsOptional()
  @IsUUID()
  recordTypeId?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(80)
  label!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  @Matches(/^[a-z][a-z0-9_]*$/)
  key?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(400)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  placeholder?: string;

  @ApiProperty()
  @IsString()
  fieldType!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @ApiPropertyOptional({ type: [FieldOptionInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FieldOptionInputDto)
  options?: FieldOptionInputDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  defaultValue?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isUnique?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isFilterable?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isSearchable?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  includeInExports?: boolean;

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
  @IsNumber()
  sortOrder?: number;
}

export class UpdateResourceFieldDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  label?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(400)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  placeholder?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fieldType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @ApiPropertyOptional({ type: [FieldOptionInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FieldOptionInputDto)
  options?: FieldOptionInputDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  defaultValue?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isUnique?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isFilterable?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isSearchable?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  includeInExports?: boolean;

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
  @IsNumber()
  sortOrder?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

export class ReorderResourceFieldsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsUUID(undefined, { each: true })
  fieldIds!: string[];
}

export class CreateResourceRecordDto {
  @ApiProperty()
  @IsUUID()
  recordTypeId!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  summary?: string;

  @ApiPropertyOptional({ enum: ['DRAFT', 'ACTIVE', 'INACTIVE'] })
  @IsOptional()
  @IsIn(['DRAFT', 'ACTIVE', 'INACTIVE'])
  status?: 'DRAFT' | 'ACTIVE' | 'INACTIVE';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  ownerUserId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  parentRecordId?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(254)
  primaryEmail?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  primaryPhone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  externalCode?: string;

  @ApiPropertyOptional({ description: 'Map of field key or fieldDefinitionId -> raw string/primitive value' })
  @IsOptional()
  @IsObject()
  fieldValues?: Record<string, string | number | boolean | string[] | null>;
}

export class UpdateResourceRecordDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  summary?: string;

  @ApiPropertyOptional({ enum: ['DRAFT', 'ACTIVE', 'INACTIVE'] })
  @IsOptional()
  @IsIn(['DRAFT', 'ACTIVE', 'INACTIVE'])
  status?: 'DRAFT' | 'ACTIVE' | 'INACTIVE';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  ownerUserId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  departmentId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  parentRecordId?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(254)
  primaryEmail?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  primaryPhone?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  externalCode?: string | null;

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

export class CreateRecordRelationshipDto {
  @ApiProperty({ description: 'e.g., PARENT_CHILD, DEPENDS_ON, RELATED_TO, SUPPLIES, ASSIGNED_TO, REPLACEMENT_FOR' })
  @IsString()
  @MaxLength(60)
  relationshipType!: string;

  @ApiPropertyOptional({ enum: ['ONE_TO_ONE', 'ONE_TO_MANY', 'MANY_TO_MANY'] })
  @IsOptional()
  @IsIn(['ONE_TO_ONE', 'ONE_TO_MANY', 'MANY_TO_MANY'])
  cardinalityMode?: 'ONE_TO_ONE' | 'ONE_TO_MANY' | 'MANY_TO_MANY';

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isHierarchical?: boolean;

  @ApiProperty()
  @IsUUID()
  targetRecordId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CreateResourceSavedViewDto {
  @ApiProperty({ enum: ['RECORDS', 'INVENTORY_ITEMS', 'LOCATIONS'] })
  @IsIn(['RECORDS', 'INVENTORY_ITEMS', 'LOCATIONS'])
  scopeKind!: 'RECORDS' | 'INVENTORY_ITEMS' | 'LOCATIONS';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  recordTypeId?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(80)
  name!: string;

  @ApiPropertyOptional({ enum: ['PRIVATE', 'WORKSPACE', 'ROLE_SCOPED'] })
  @IsOptional()
  @IsIn(['PRIVATE', 'WORKSPACE', 'ROLE_SCOPED'])
  visibility?: 'PRIVATE' | 'WORKSPACE' | 'ROLE_SCOPED';

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedRoleKeys?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  filters?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  sorting?: Array<Record<string, unknown>>;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  columns?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class MergeResourceRecordsDto {
  @ApiProperty()
  @IsUUID()
  primaryRecordId!: string;

  @ApiProperty()
  @IsUUID()
  duplicateRecordId!: string;

  @ApiPropertyOptional({ description: 'Optional winning field values or title/email/phone overrides' })
  @IsOptional()
  @IsObject()
  resolutions?: {
    title?: 'PRIMARY' | 'DUPLICATE' | string;
    summary?: 'PRIMARY' | 'DUPLICATE' | string;
    primaryEmail?: 'PRIMARY' | 'DUPLICATE';
    primaryPhone?: 'PRIMARY' | 'DUPLICATE';
    externalCode?: 'PRIMARY' | 'DUPLICATE';
    fieldChoices?: Record<string, 'PRIMARY' | 'DUPLICATE'>;
  };
}
