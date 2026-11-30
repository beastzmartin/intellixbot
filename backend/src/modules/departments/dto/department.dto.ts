import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  MaxLength,
  IsIn,
  IsArray,
  IsInt,
  Min,
  Max,
} from 'class-validator';
import { IsEntityId, NormalizeIdArray, NormalizeOptionalId } from '../../../common/dto/id-validators';

export class CreateDepartmentDto {
  @ApiProperty({ description: 'Department Name', example: 'Product Engineering' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({ description: 'Department short code (auto-generated if omitted)', example: 'ENG' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  code?: string;

  @ApiPropertyOptional({ description: 'Department Description' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ description: 'Lucide SVG icon identifier', default: 'Building2' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  icon?: string;

  @ApiPropertyOptional({ description: 'Hex color identifier', default: '#4f46e5' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  color?: string;

  @ApiPropertyOptional({ description: 'User ID of Department Head / Manager' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  managerId?: string;

  @ApiPropertyOptional({ description: 'Parent Department ID for organizational nesting' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  parentDepartmentId?: string;

  @ApiPropertyOptional({ description: 'Initial department member User IDs' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  memberIds?: string[];

  @ApiPropertyOptional({ description: 'Department operational status', enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE' })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'])
  status?: string;
}

export class UpdateDepartmentDto {
  @ApiPropertyOptional({ description: 'Department Name' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: 'Department short code' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  code?: string;

  @ApiPropertyOptional({ description: 'Department Description' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ description: 'Icon identifier' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  icon?: string;

  @ApiPropertyOptional({ description: 'Hex color identifier' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  color?: string;

  @ApiPropertyOptional({ description: 'Department Head / Manager User UUID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  managerId?: string | null;

  @ApiPropertyOptional({ description: 'Parent Department ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  parentDepartmentId?: string | null;

  @ApiPropertyOptional({ description: 'Status', enum: ['ACTIVE', 'INACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE', 'ARCHIVED'])
  status?: string;
}

export class AddDepartmentMemberDto {
  @ApiProperty({ description: 'User ID of employee to add to department' })
  @IsEntityId()
  @IsNotEmpty()
  userId!: string;

  @ApiPropertyOptional({
    description: 'Department role',
    enum: ['HEAD', 'MANAGER', 'MEMBER'],
    default: 'MEMBER',
  })
  @IsOptional()
  @IsIn(['HEAD', 'MANAGER', 'MEMBER'])
  departmentRole?: string;
}

export class UpdateDepartmentMemberRoleDto {
  @ApiProperty({
    description: 'Updated Department role',
    enum: ['HEAD', 'MANAGER', 'MEMBER'],
  })
  @IsIn(['HEAD', 'MANAGER', 'MEMBER'])
  departmentRole!: string;
}

export class AssignDepartmentManagerDto {
  @ApiPropertyOptional({ description: 'User ID of new manager (null to unassign)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  managerId?: string | null;

  @ApiPropertyOptional({
    description: 'Manager role designation',
    enum: ['HEAD', 'MANAGER'],
    default: 'HEAD',
  })
  @IsOptional()
  @IsIn(['HEAD', 'MANAGER'])
  departmentRole?: string;
}

export class DepartmentQueryDto {
  @ApiPropertyOptional({ description: 'Search term for department name or code' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Filter by status', enum: ['ACTIVE', 'INACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE', 'ARCHIVED'])
  status?: string;

  @ApiPropertyOptional({ description: 'Page limit', default: 50 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ description: 'Page offset', default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  offset?: number;
}
