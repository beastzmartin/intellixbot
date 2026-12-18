import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMinSize,
  Equals,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { LOGIN_METHODS, LoginMethod } from '../auth.constants';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

const PLATFORMS = ['WEB', 'ANDROID', 'IOS', 'API'];

class IdentifierFields {
  @ApiProperty({ description: 'Email address or mobile number', example: 'sam@example.com' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(254)
  identifier!: string;

  @ApiPropertyOptional({ example: '+91', description: 'Applied to national-format mobile numbers' })
  @IsOptional()
  @Matches(/^\+?[1-9]\d{0,3}$/)
  defaultCountryCode?: string;
}

class ClientFields {
  @ApiPropertyOptional({ description: 'False ends the session when the browser closes' })
  @IsBoolean()
  @IsOptional()
  rememberMe?: boolean;

  @ApiPropertyOptional({ enum: PLATFORMS, default: 'WEB' })
  @IsIn(PLATFORMS)
  @IsOptional()
  clientPlatform?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(200)
  @IsOptional()
  deviceId?: string;
}

export class PasswordLoginDto extends IdentifierFields {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  password!: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  rememberMe?: boolean;

  @ApiPropertyOptional({ enum: PLATFORMS, default: 'WEB' })
  @IsIn(PLATFORMS)
  @IsOptional()
  clientPlatform?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(200)
  @IsOptional()
  deviceId?: string;
}

export class SendEmailOtpDto {
  @ApiProperty({ example: 'sam@example.com' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(254)
  email!: string;
}

export class RegisterDto extends IdentifierFields {
  @ApiProperty({ example: 'Sam Rivera' })
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  displayName!: string;

  @ApiPropertyOptional({ description: 'Optional; a password can also be created later' })
  @IsString()
  @MaxLength(256)
  @IsOptional()
  password?: string;

  @ApiProperty({ description: 'Must be true' })
  @Equals(true, { message: 'You must accept the Terms of Service and Privacy Policy.' })
  acceptTerms!: boolean;
}

export class VerifyRegistrationDto extends ClientFields {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  challengeId!: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @IsNotEmpty()
  otp!: string;
}

export class CompleteRegistrationDto extends ClientFields {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  registrationToken!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  displayName!: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(256)
  @IsOptional()
  password?: string;

  @ApiProperty()
  @Equals(true, { message: 'You must accept the Terms of Service and Privacy Policy.' })
  acceptTerms!: boolean;
}

export class ChallengeProofDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  challengeId!: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @IsNotEmpty()
  otp!: string;
}

export class MfaProofDto {
  @ApiPropertyOptional({ description: '6-digit authenticator code' })
  @IsString()
  @MaxLength(12)
  @IsOptional()
  code?: string;

  @ApiPropertyOptional({ description: 'Single-use recovery code' })
  @IsString()
  @MaxLength(40)
  @IsOptional()
  recoveryCode?: string;
}

export class MfaLoginDto extends MfaProofDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  mfaToken!: string;
}

export class ForgotPasswordDto extends IdentifierFields {}

export class ResetPasswordDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  resetToken!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  newPassword!: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  mfaCode?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  recoveryCode?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  secondOtp?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  secondChallengeId?: string;
}

export class StepUpOtpDto {
  @ApiProperty({ enum: ['WHATSAPP', 'EMAIL'] })
  @IsIn(['WHATSAPP', 'EMAIL'])
  channel!: 'WHATSAPP' | 'EMAIL';
}

export class ReauthenticateDto extends MfaProofDto {
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(256)
  @IsOptional()
  password?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  challengeId?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  otp?: string;
}

export class StartIdentifierChangeDto {
  @ApiProperty({ enum: ['EMAIL', 'PHONE'] })
  @IsIn(['EMAIL', 'PHONE'])
  type!: 'EMAIL' | 'PHONE';

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(254)
  value!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\+?[1-9]\d{0,3}$/)
  defaultCountryCode?: string;
}

export class ResolveIdentifierDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  resolutionToken!: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  mfaCode?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  recoveryCode?: string;
}

export class SetPasswordDto {
  @ApiPropertyOptional({ description: 'Required when a password already exists' })
  @IsString()
  @MaxLength(256)
  @IsOptional()
  currentPassword?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  newPassword!: string;
}

export class SetMethodDto {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;
}

export class TotpCodeDto {
  @ApiProperty({ example: '123456' })
  @Matches(/^\d{3}\s?\d{3}$/, { message: 'Enter the 6-digit code.' })
  code!: string;
}

export class GoogleStartDto {
  @ApiPropertyOptional({ description: 'Internal application path to open afterwards' })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  redirect?: string;
}

export class GoogleExchangeDto {
  @ApiProperty({ description: 'Single-use Google callback exchange code' })
  @IsString()
  @MinLength(16)
  @MaxLength(256)
  code!: string;
}

export class GoogleNativeDto extends ClientFields {
  @ApiProperty({ description: 'Google OIDC ID token issued by Google Sign-In SDK' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  idToken!: string;

  @ApiPropertyOptional({
    description: 'Required to sign in: challengeToken from POST /auth/google/native/start',
  })
  @IsString()
  @MaxLength(256)
  @IsOptional()
  challengeToken?: string;

  @ApiPropertyOptional({
    description: 'Ignored. The expected nonce is the one the server issued with the challenge.',
    deprecated: true,
  })
  @IsString()
  @MaxLength(256)
  @IsOptional()
  nonce?: string;
}

export class GoogleLinkChallengeDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  linkToken!: string;

  @ApiProperty({ enum: ['WHATSAPP', 'EMAIL'] })
  @IsIn(['WHATSAPP', 'EMAIL'])
  channel!: 'WHATSAPP' | 'EMAIL';
}

export class GoogleLinkConfirmDto extends ClientFields {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  linkToken!: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(256)
  @IsOptional()
  password?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  challengeId?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(16)
  @IsOptional()
  otp?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(16)
  @IsOptional()
  mfaCode?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  recoveryCode?: string;
}

export class EmailRegisterStartDto {
  @ApiProperty({ example: 'Sam Rivera' })
  @trim()
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  fullName!: string;

  @ApiProperty({ example: 'sam@example.com' })
  @trim()
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ example: '+919876543210' })
  @trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(24)
  phoneNumber!: string;

  @ApiPropertyOptional({ example: '+91' })
  @IsOptional()
  @Matches(/^\+?[1-9]\d{0,3}$/)
  defaultCountryCode?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  password!: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(256)
  confirmPassword?: string;

  @ApiProperty({ description: 'Must be true' })
  @Equals(true, { message: 'You must accept the Terms of Service and Privacy Policy.' })
  acceptTerms!: boolean;
}

export class RegistrationPhoneSendDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  registrationToken!: string;

  @ApiProperty({ example: '+919876543210' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(24)
  phoneNumber!: string;

  @ApiPropertyOptional({ example: '+91' })
  @IsOptional()
  @Matches(/^\+?[1-9]\d{0,3}$/)
  defaultCountryCode?: string;

  @ApiPropertyOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  @IsOptional()
  displayName?: string;
}

export class RegistrationPhoneVerifyDto extends ClientFields {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  registrationToken!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  challengeId!: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(16)
  otp!: string;

  @ApiPropertyOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  @IsOptional()
  displayName?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(256)
  @IsOptional()
  password?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  acceptTerms?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(16)
  @IsOptional()
  mfaCode?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  recoveryCode?: string;
}

export class PhoneGateSendDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  phoneVerificationToken!: string;

  @ApiPropertyOptional({ example: '+919876543210' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(24)
  @IsOptional()
  phoneNumber?: string;

  @ApiPropertyOptional({ example: '+91' })
  @IsOptional()
  @Matches(/^\+?[1-9]\d{0,3}$/)
  defaultCountryCode?: string;
}

export class PhoneGateVerifyDto extends ClientFields {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  phoneVerificationToken!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  challengeId!: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(16)
  otp!: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(64)
  @IsOptional()
  resolutionToken?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(16)
  @IsOptional()
  mfaCode?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  recoveryCode?: string;
}

export class WorkspaceAuthPolicyDto {
  @ApiPropertyOptional({ enum: LoginMethod, isArray: true, nullable: true })
  @ValidateIf((o: WorkspaceAuthPolicyDto) => o.allowedMethods !== null)
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsIn(LOGIN_METHODS, { each: true })
  allowedMethods?: LoginMethod[] | null;

  @ApiPropertyOptional({ enum: LoginMethod, isArray: true, nullable: true })
  @ValidateIf((o: WorkspaceAuthPolicyDto) => o.privilegedAllowedMethods !== null)
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsIn(LOGIN_METHODS, { each: true })
  privilegedAllowedMethods?: LoginMethod[] | null;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  requireVerifiedEmail?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  requireVerifiedPhone?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  requireMfa?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  requireMfaForPrivileged?: boolean;

  @ApiPropertyOptional({ nullable: true, minimum: 15, maximum: 43200 })
  @ValidateIf((o: WorkspaceAuthPolicyDto) => o.sessionMaxAgeMinutes !== null)
  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(43200)
  sessionMaxAgeMinutes?: number | null;

  @ApiPropertyOptional({ nullable: true, minimum: 1, maximum: 90 })
  @ValidateIf((o: WorkspaceAuthPolicyDto) => o.invitationExpiryDays !== null)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(90)
  invitationExpiryDays?: number | null;

  @ApiPropertyOptional({ nullable: true, minimum: 1, maximum: 365 })
  @ValidateIf((o: WorkspaceAuthPolicyDto) => o.guestAccessDays !== null)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  guestAccessDays?: number | null;
}
