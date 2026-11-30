import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class UpdateProfileDto {
  @ApiPropertyOptional({
    example: 'Sarah Connor',
    description: 'User display name',
  })
  @IsString()
  @IsOptional()
  @MinLength(2)
  @MaxLength(50)
  displayName?: string;

  @ApiPropertyOptional({
    example: 'sarah@company.com',
    description: 'User email address',
  })
  @IsEmail()
  @IsOptional()
  email?: string;

  @ApiPropertyOptional({
    example: 'https://cdn.taskplatform.internal/avatars/u123.jpg',
    description: 'Public URL to avatar image',
  })
  @IsString()
  @IsOptional()
  avatarUrl?: string;

  @ApiPropertyOptional({
    example: 'en',
    description: 'Preferred ISO language code',
  })
  @IsString()
  @IsOptional()
  locale?: string;

  @ApiPropertyOptional({
    example: 'Asia/Kolkata',
    description: 'User IANA timezone identifier',
  })
  @IsString()
  @IsOptional()
  timezone?: string;

  @ApiPropertyOptional({
    example: '12H',
    enum: ['12H', '24H'],
    description: 'Preferred time display format',
  })
  @IsOptional()
  @IsIn(['12H', '24H'])
  timeFormat?: '12H' | '24H';
}
