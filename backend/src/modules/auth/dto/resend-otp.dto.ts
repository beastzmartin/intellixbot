import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class ResendOtpDto {
  @ApiProperty({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'Previous challenge ID to rotate and replace',
  })
  @IsString()
  @IsNotEmpty()
  challengeId!: string;

  @ApiPropertyOptional({
    example: '+919876543210',
    description: 'The verified phone number for the challenge',
  })
  @IsString()
  @IsOptional()
  phoneNumber?: string;
}
