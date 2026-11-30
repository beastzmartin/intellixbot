import { IsString, IsNotEmpty, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEntityId } from '../../../common/dto/id-validators';

export class TransferOwnershipDto {
  @ApiProperty({
    example: 'user-uuid-123',
    description: 'ID of the eligible active member to receive ownership',
  })
  @IsEntityId()
  @IsNotEmpty()
  newOwnerId!: string;

  @ApiPropertyOptional({ description: 'Verification OTP when security policy requires sensitive action verification' })
  @IsString()
  @IsOptional()
  otpCode?: string;
}
