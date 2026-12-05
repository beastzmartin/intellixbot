import { IsString, IsNotEmpty, Length, IsOptional, IsIn, IsEmail, IsArray } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateWorkspaceDto {
  @ApiProperty({ example: 'Engineering Sprint Workspace', description: 'Name of the workspace' })
  @IsString()
  @IsNotEmpty()
  @Length(2, 64)
  name!: string;

  @ApiPropertyOptional({ example: 'eng-sprint', description: 'Optional unique slug' })
  @IsString()
  @IsOptional()
  slug?: string;

  @ApiPropertyOptional({ example: 'Dedicated workspace for cross-functional sprint tasks' })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiPropertyOptional({ example: 'https://cdn.example.com/logo.png' })
  @IsString()
  @IsOptional()
  logoUrl?: string;

  @ApiPropertyOptional({ example: 'Acme Corporation Pvt Ltd' })
  @IsString()
  @IsOptional()
  businessName?: string;

  @ApiPropertyOptional({ example: 'Software & Technology' })
  @IsString()
  @IsOptional()
  industryType?: string;

  @ApiPropertyOptional({ example: 'India' })
  @IsString()
  @IsOptional()
  country?: string;

  @ApiPropertyOptional({ example: '11-50' })
  @IsString()
  @IsOptional()
  workspaceSize?: string;

  @ApiPropertyOptional({ example: 'contact@acme.com' })
  @Transform(({ value }) => (typeof value === 'string' && value.trim() === '' ? undefined : value))
  @IsEmail()
  @IsOptional()
  contactEmail?: string;

  @ApiPropertyOptional({ example: '+919876543210' })
  @IsString()
  @IsOptional()
  contactPhone?: string;

  @ApiPropertyOptional({ example: '123 Tech Park, Bengaluru' })
  @IsString()
  @IsOptional()
  businessAddress?: string;

  @ApiPropertyOptional({ example: 'TEAM', enum: ['PERSONAL', 'TEAM', 'ORGANIZATION', 'BUSINESS'] })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @IsOptional()
  @IsIn(['PERSONAL', 'TEAM', 'ORGANIZATION', 'BUSINESS'])
  type?: string;

  @ApiPropertyOptional({ type: [String], description: 'Enabled module keys for this workspace' })
  @IsArray()
  @IsOptional()
  enabledModules?: string[];

  @ApiPropertyOptional({ example: 'PRIVATE', enum: ['PRIVATE', 'RESTRICTED', 'ORGANIZATION'] })
  @IsString()
  @IsOptional()
  @IsIn(['PRIVATE', 'RESTRICTED', 'ORGANIZATION'])
  visibility?: string;

  @ApiPropertyOptional({ example: '🚀' })
  @IsString()
  @IsOptional()
  icon?: string;

  @ApiPropertyOptional({ example: '#4f46e5' })
  @IsString()
  @IsOptional()
  color?: string;

  @ApiPropertyOptional({ example: 'Acme Workspace' })
  @IsString()
  @IsOptional()
  brandName?: string;

  @ApiPropertyOptional({ example: '#4f46e5' })
  @IsString()
  @IsOptional()
  brandColor?: string;

  @ApiPropertyOptional({ example: 'org-uuid-123', description: 'Owning organization ID' })
  @IsString()
  @IsOptional()
  organizationId?: string;

  @ApiPropertyOptional({ example: 'user-uuid-123', description: 'Explicit designated workspace owner ID' })
  @IsString()
  @IsOptional()
  ownerId?: string;

  @ApiPropertyOptional({ example: 'UTC' })
  @IsString()
  @IsOptional()
  timezone?: string;

  @ApiPropertyOptional({ example: 'en' })
  @IsString()
  @IsOptional()
  language?: string;

  @ApiPropertyOptional({ example: 'USD' })
  @IsString()
  @IsOptional()
  currency?: string;

  @ApiPropertyOptional({ example: 'YYYY-MM-DD' })
  @IsString()
  @IsOptional()
  dateFormat?: string;

  @ApiPropertyOptional({ example: '12H', enum: ['12H', '24H'] })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @IsOptional()
  @IsIn(['12H', '24H'])
  timeFormat?: string;
}
