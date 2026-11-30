import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class VerifyOtpDto {
  @ApiProperty({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'Opaque challenge ID issued during send-otp request',
  })
  @IsString()
  @IsNotEmpty()
  challengeId!: string;

  @ApiPropertyOptional({
    example: '+919876543210',
    description: 'The phone number matching the challenge',
  })
  @IsString()
  @IsOptional()
  phoneNumber?: string;

  @ApiPropertyOptional({
    example: '123456',
    description: 'Six-digit OTP code received on WhatsApp',
  })
  @IsString()
  @IsOptional()
  otp?: string;

  @ApiPropertyOptional({
    example: '123456',
    description: 'Six-digit OTP code (alias for otp)',
  })
  @IsString()
  @IsOptional()
  code?: string;

  @ApiPropertyOptional({
    example: 'iPhone 15 Pro / Chrome 120',
    description: 'Optional client device metadata',
  })
  @IsString()
  @IsOptional()
  deviceId?: string;

  @ApiPropertyOptional({
    example: 'WEB',
    description: 'Client platform: WEB, ANDROID, IOS, or API',
    enum: ['WEB', 'ANDROID', 'IOS', 'API'],
    default: 'WEB',
  })
  @IsString()
  @IsOptional()
  clientPlatform?: string;

  @ApiPropertyOptional({ description: 'False ends the session when the browser closes' })
  @IsBoolean()
  @IsOptional()
  rememberMe?: boolean;
}
