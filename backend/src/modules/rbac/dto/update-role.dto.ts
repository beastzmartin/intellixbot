import {
  IsString,
  IsOptional,
  Length,
  IsArray,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { RolePermissionConfigDto } from './create-role.dto';

export class UpdateRoleDto {
  @ApiPropertyOptional({ example: 'Senior Project Manager', description: 'Updated display name' })
  @IsString()
  @IsOptional()
  @Length(2, 64)
  name?: string;

  @ApiPropertyOptional({ example: 'Updated description of responsibilities' })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiPropertyOptional({
    example: ['workspace.read', 'workspace.members.read', 'workspace.members.invite'],
    description: 'Updated array of permission keys',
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
