import {
  IsString,
  IsNotEmpty,
  Length,
  IsOptional,
  IsArray,
  ValidateNested,
  IsBoolean,
  IsEnum,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PermissionScope } from '../constants/permissions.constant';

export class RolePermissionConfigDto {
  @ApiProperty({ example: 'task.read' })
  @IsString()
  @IsNotEmpty()
  key!: string;

  @ApiPropertyOptional({ enum: PermissionScope, default: PermissionScope.ALL })
  @IsEnum(PermissionScope)
  @IsOptional()
  scope?: PermissionScope;

  @ApiPropertyOptional({ default: true })
  @IsBoolean()
  @IsOptional()
  granted?: boolean;
}

export class CreateRoleDto {
  @ApiProperty({ example: 'Project Manager', description: 'Display name of the custom role' })
  @IsString()
  @IsNotEmpty()
  @Length(2, 64)
  name!: string;

  @ApiPropertyOptional({ example: 'project_manager', description: 'Internal programmatic key' })
  @IsString()
  @IsOptional()
  key?: string;

  @ApiPropertyOptional({ example: 'Oversees project delivery and team capacity' })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiPropertyOptional({
    example: ['workspace.read', 'workspace.members.read'],
    description: 'Array of valid permission keys to grant',
  })
  @IsArray()
  @IsOptional()
  @IsString({ each: true })
  permissions?: string[];

  @ApiPropertyOptional({
    type: [RolePermissionConfigDto],
    description: 'Granular permission configs with data visibility scopes',
  })
  @IsArray()
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => RolePermissionConfigDto)
  permissionConfigs?: RolePermissionConfigDto[];
}
