import {
  IsString,
  IsNotEmpty,
  Length,
  IsOptional,
  IsArray,
  IsUUID,
  ValidateNested,
  IsEnum,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PermissionScope } from '../constants/permissions.constant';

export class DuplicateRoleDto {
  @ApiProperty({ example: 'Senior Project Manager' })
  @IsString()
  @IsNotEmpty()
  @Length(2, 64)
  name!: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  description?: string;
}

export class AssignRoleMembersDto {
  @ApiProperty({ type: [String], description: 'WorkspaceMembership IDs to assign to this role' })
  @IsArray()
  @IsUUID('4', { each: true })
  membershipIds!: string[];
}

export class MemberPermissionOverrideItemDto {
  @ApiProperty({ example: 'task.delete' })
  @IsString()
  @IsNotEmpty()
  permissionKey!: string;

  @ApiProperty({ enum: ['ALLOW', 'DENY'] })
  @IsEnum(['ALLOW', 'DENY'])
  effect!: 'ALLOW' | 'DENY';

  @ApiPropertyOptional({ enum: PermissionScope, default: PermissionScope.ALL })
  @IsEnum(PermissionScope)
  @IsOptional()
  scope?: PermissionScope;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  reason?: string;
}

export class UpdateMemberPermissionOverridesDto {
  @ApiProperty({ type: [MemberPermissionOverrideItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MemberPermissionOverrideItemDto)
  overrides!: MemberPermissionOverrideItemDto[];
}
