import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class OnboardingDto {
  @ApiProperty({
    example: 'Sarah Connor',
    description: 'Mandatory display name to finalize account setup',
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(50)
  displayName!: string;

  @ApiPropertyOptional({
    example: 'sarah@company.com',
    description: 'Optional email address',
  })
  @IsEmail()
  @IsOptional()
  email?: string;

  @ApiPropertyOptional({
    example: 'https://cdn.taskplatform.internal/avatars/u123.jpg',
    description: 'Optional avatar profile picture URL',
  })
  @IsString()
  @IsOptional()
  avatarUrl?: string;

  @ApiPropertyOptional({
    example: 'en',
    description: 'Preferred language locale',
    default: 'en',
  })
  @IsString()
  @IsOptional()
  locale?: string;

  @ApiPropertyOptional({
    example: 'Asia/Kolkata',
    description: 'User local timezone identifier',
  })
  @IsString()
  @IsOptional()
  timezone?: string;

  @ApiPropertyOptional({
    example: 'Acme Workspace',
    description: 'Initial organization/team workspace name for new owners',
  })
  @IsString()
  @IsOptional()
  workspaceName?: string;

  @ApiPropertyOptional({
    example: 'Acme Corporation',
    description: 'Optional business or organization name',
  })
  @IsString()
  @IsOptional()
  businessName?: string;

  @ApiPropertyOptional({
    example: 'Technology',
    description: 'Optional industry type',
  })
  @IsString()
  @IsOptional()
  industryType?: string;

  @ApiPropertyOptional({ enum: ['BUSINESS', 'ORGANIZATION', 'TEAM'] })
  @IsString()
  @IsOptional()
  @IsIn(['BUSINESS', 'ORGANIZATION', 'TEAM'])
  workspaceType?: string;

  @ApiPropertyOptional({ example: 'India' })
  @IsString()
  @IsOptional()
  country?: string;

  @ApiPropertyOptional({ example: '11-50' })
  @IsString()
  @IsOptional()
  workspaceSize?: string;

  @ApiPropertyOptional({ example: 'USD' })
  @IsString()
  @IsOptional()
  currency?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsOptional()
  enabledModules?: string[];

  @ApiPropertyOptional({
    default: false,
    description: 'True when onboarding an invited user who should not auto-create an org workspace',
  })
  @IsBoolean()
  @IsOptional()
  skipWorkspaceCreation?: boolean;
}
