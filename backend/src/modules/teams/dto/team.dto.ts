import {
  IsString,
  IsNotEmpty,
  Length,
  IsOptional,
  IsIn,
  IsArray,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEntityId, NormalizeOptionalId } from '../../../common/dto/id-validators';

export const TEAM_VISIBILITIES = ['ORGANIZATION', 'WORKSPACE', 'PRIVATE'] as const;
export const TEAM_MEMBER_ROLES = ['LEADER', 'MEMBER'] as const;

export class CreateTeamDto {
  @ApiProperty({ example: 'Core Engineering', description: 'Name of the team' })
  @IsString()
  @IsNotEmpty()
  @Length(2, 64)
  name!: string;

  @ApiPropertyOptional({ example: 'core-eng', description: 'Unique team slug in the organization' })
  @IsString()
  @IsOptional()
  slug?: string;

  @ApiPropertyOptional({ example: 'Cross-functional engineering and backend development team' })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiPropertyOptional({ example: '💻' })
  @IsString()
  @IsOptional()
  icon?: string;

  @ApiPropertyOptional({ example: '#3b82f6' })
  @IsString()
  @IsOptional()
  color?: string;

  @ApiPropertyOptional({ example: 'WORKSPACE', enum: TEAM_VISIBILITIES })
  @IsString()
  @IsOptional()
  @IsIn(TEAM_VISIBILITIES)
  visibility?: string;

  @ApiPropertyOptional({ description: 'Optional owning workspace ID (null preserves legacy org-only team)' })
  @IsString()
  @IsOptional()
  workspaceId?: string;

  @ApiPropertyOptional({ description: 'Optional department ID within workspaceId' })
  @IsString()
  @IsOptional()
  departmentId?: string;
}

export class UpdateTeamDto {
  @ApiPropertyOptional({ example: 'Platform Infrastructure' })
  @IsString()
  @IsOptional()
  @Length(2, 64)
  name?: string;

  @ApiPropertyOptional({ example: 'Updated description of team' })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiPropertyOptional({ example: '🛠️' })
  @IsString()
  @IsOptional()
  icon?: string;

  @ApiPropertyOptional({ example: '#6366f1' })
  @IsString()
  @IsOptional()
  color?: string;

  @ApiPropertyOptional({ example: 'WORKSPACE', enum: TEAM_VISIBILITIES })
  @IsString()
  @IsOptional()
  @IsIn(TEAM_VISIBILITIES)
  visibility?: string;

  @ApiPropertyOptional({ description: 'Link/move team to a workspace in the same organization, or null to unmap' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  workspaceId?: string | null;

  @ApiPropertyOptional({ description: 'Optional active department inside workspaceId, or null to clear' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  departmentId?: string | null;
}

export class AddTeamMemberDto {
  @ApiProperty({ example: 'user-uuid-123', description: 'User ID of the organization/workspace member' })
  @IsString()
  @IsNotEmpty()
  userId!: string;

  @ApiPropertyOptional({ example: 'MEMBER', enum: TEAM_MEMBER_ROLES })
  @IsString()
  @IsOptional()
  @IsIn(TEAM_MEMBER_ROLES)
  role?: string;
}

export class UpdateTeamMemberRoleDto {
  @ApiProperty({ example: 'LEADER', enum: TEAM_MEMBER_ROLES })
  @IsString()
  @IsNotEmpty()
  @IsIn(TEAM_MEMBER_ROLES)
  role!: 'LEADER' | 'MEMBER';
}

export class TeamMigrationMappingDto {
  @IsString()
  @IsNotEmpty()
  teamId!: string;

  @IsString()
  @IsNotEmpty()
  workspaceId!: string;

  @IsString()
  @IsOptional()
  departmentId?: string;
}

export class BackfillTeamsDto {
  @ApiPropertyOptional({ description: 'Optional caller-supplied batch identifier for resumability' })
  @IsString()
  @IsOptional()
  batchId?: string;

  @ApiPropertyOptional({ type: [TeamMigrationMappingDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TeamMigrationMappingDto)
  @IsOptional()
  mappings?: TeamMigrationMappingDto[];
}

export class RollbackTeamMigrationDto {
  @ApiProperty({ description: 'Migration batchId to roll back safely' })
  @IsString()
  @IsNotEmpty()
  batchId!: string;
}
