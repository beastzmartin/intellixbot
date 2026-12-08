import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, IsString, Length, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { DATABASE_PURPOSES, POOLER_MODES, PROVIDER_KEYS, SERVER_STATUSES, SSL_MODES } from './database-registry.constants';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

/** Connection details: either `connectionUrl`, or host/port/database/username/password. */
export class DatabaseConnectionDto {
  @ApiProperty({ enum: PROVIDER_KEYS }) @IsIn(PROVIDER_KEYS) provider!: (typeof PROVIDER_KEYS)[number];
  @ApiPropertyOptional({ description: 'postgresql://user:password@host:port/db?sslmode=require. Never returned.' })
  @IsOptional() @IsString() @MaxLength(2048) connectionUrl?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @trim() @Length(1, 253) host?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1024) @Max(65535) directPort?: number;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1024) @Max(65535) pooledPort?: number | null;
  @ApiPropertyOptional({ enum: POOLER_MODES }) @IsOptional() @IsIn(POOLER_MODES) poolerMode?: (typeof POOLER_MODES)[number];
  @ApiPropertyOptional() @IsOptional() @IsString() @trim() @Length(1, 63) databaseName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @trim() @Length(1, 63) username?: string;
  @ApiPropertyOptional({ description: 'Write-only.' }) @IsOptional() @IsString() @Length(1, 512) password?: string;
  @ApiPropertyOptional({ enum: SSL_MODES }) @IsOptional() @IsIn(SSL_MODES) sslMode?: (typeof SSL_MODES)[number];
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1000) @Max(60000) connectTimeoutMs?: number;
}

export class RegisterDatabaseDto extends DatabaseConnectionDto {
  @ApiProperty() @IsString() @trim() @Length(2, 80) name!: string;
  @ApiProperty({ enum: DATABASE_PURPOSES }) @IsIn(DATABASE_PURPOSES) purpose!: (typeof DATABASE_PURPOSES)[number];
  @ApiPropertyOptional() @IsOptional() @IsString() @trim() @MaxLength(80) region?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(1_000_000) workspaceCapacity?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0.1) @Max(1_000_000) storageCapacityGb?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(500) poolMaxConnections?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(5000) @Max(3_600_000) idleTimeoutMs?: number;
  @ApiProperty({ description: 'Recorded in the audit log' }) @IsString() @trim() @Length(5, 500) reason!: string;
}

export class UpdateDatabaseDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @trim() @Length(2, 80) name?: string;
  @ApiPropertyOptional({ enum: DATABASE_PURPOSES }) @IsOptional() @IsIn(DATABASE_PURPOSES) purpose?: (typeof DATABASE_PURPOSES)[number];
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @trim() @MaxLength(80) region?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) @Max(1_000_000) workspaceCapacity?: number | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsNumber() @Min(0.1) @Max(1_000_000) storageCapacityGb?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(500) poolMaxConnections?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1000) @Max(60000) connectTimeoutMs?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(5000) @Max(3_600_000) idleTimeoutMs?: number;
  @ApiPropertyOptional({ enum: SSL_MODES }) @IsOptional() @IsIn(SSL_MODES) sslMode?: (typeof SSL_MODES)[number];
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1024) @Max(65535) pooledPort?: number | null;
  @ApiPropertyOptional({ enum: POOLER_MODES }) @IsOptional() @IsIn(POOLER_MODES) poolerMode?: (typeof POOLER_MODES)[number];
  @ApiProperty() @IsString() @trim() @Length(5, 500) reason!: string;
}

export class RotateDatabaseCredentialsDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @trim() @Length(1, 63) username?: string;
  @ApiProperty({ description: 'Write-only.' }) @IsString() @Length(1, 512) password!: string;
  @ApiProperty() @IsString() @trim() @Length(5, 500) reason!: string;
}

export class DatabaseStatusDto {
  @ApiProperty({ enum: SERVER_STATUSES }) @IsIn(SERVER_STATUSES) status!: (typeof SERVER_STATUSES)[number];
  @ApiProperty() @IsString() @trim() @Length(5, 500) reason!: string;
}

export class DatabaseReasonDto {
  @ApiProperty() @IsString() @trim() @Length(5, 500) reason!: string;
}
