import { IsString, IsNotEmpty, Length, IsOptional, IsIn } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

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

  @ApiPropertyOptional({ example: 'ORGANIZATION', enum: ['ORGANIZATION', 'PRIVATE'] })
  @IsString()
  @IsOptional()
  @IsIn(['ORGANIZATION', 'PRIVATE'])
  visibility?: string;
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

  @ApiPropertyOptional({ example: 'ORGANIZATION', enum: ['ORGANIZATION', 'PRIVATE'] })
  @IsString()
  @IsOptional()
  @IsIn(['ORGANIZATION', 'PRIVATE'])
  visibility?: string;
}

export class AddTeamMemberDto {
  @ApiProperty({ example: 'user-uuid-123', description: 'User ID of the organization member' })
  @IsString()
  @IsNotEmpty()
  userId!: string;

  @ApiPropertyOptional({ example: 'MEMBER', enum: ['LEADER', 'MEMBER'] })
  @IsString()
  @IsOptional()
  @IsIn(['LEADER', 'MEMBER'])
  role?: string;
}
