import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class RefreshTokenDto {
  @ApiPropertyOptional({
    example: 'sess_uuid.random_token_hex',
    description: 'Composite refresh token (optional if supplied via HttpOnly cookie)',
  })
  @IsString()
  @IsOptional()
  refreshToken?: string;
}
