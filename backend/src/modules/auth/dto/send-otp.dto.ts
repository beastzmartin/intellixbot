import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class SendOtpDto {
  @ApiProperty({
    example: '+919876543210',
    description: 'International phone number in E.164 format or national digits with country code',
  })
  @IsString()
  @IsNotEmpty()
  phoneNumber!: string;

  @ApiPropertyOptional({
    example: '+91',
    description: 'Optional default country code if national format supplied',
    default: '+91',
  })
  @IsString()
  @IsOptional()
  defaultCountryCode?: string;
}
