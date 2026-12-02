import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import { IsEntityId } from '../../../common/dto/id-validators';
import { ONBOARDING_STEPS, OnboardingStep, TEAM_SIZES } from '../onboarding.rules';

const Trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class WelcomeStepDto {
  @ApiPropertyOptional({ example: 'Priya Sharma' })
  @Trim()
  @IsOptional()
  @IsString()
  @Length(2, 50)
  displayName?: string;

  @ApiPropertyOptional({
    example: 'Asia/Kolkata',
    description: 'Used only while the profile has no timezone yet',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({ description: 'Set up an own workspace although an invitation is waiting' })
  @IsOptional()
  @IsBoolean()
  startOwn?: boolean;
}

export class WorkspaceStepDto {
  @ApiProperty({ example: 'Acme Operations' })
  @Trim()
  @IsString()
  @Length(2, 64)
  name!: string;
}

export class JoinStepDto {
  @ApiPropertyOptional({ description: 'An invitation addressed to this account' })
  @IsOptional()
  @IsEntityId()
  invitationId?: string;

  @ApiPropertyOptional({ description: 'Invitation link, or the token in it' })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  link?: string;

  @ApiPropertyOptional({ description: 'Saved first, for an account that has no name yet' })
  @Trim()
  @IsOptional()
  @IsString()
  @Length(2, 50)
  displayName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;
}

export class BusinessStepDto {
  @ApiProperty({ example: 'Acme Pvt Ltd' })
  @Trim()
  @IsString()
  @Length(2, 100)
  businessName!: string;

  @ApiPropertyOptional({ example: 'Software & Technology' })
  @Trim()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  industry?: string;

  @ApiPropertyOptional({ enum: TEAM_SIZES })
  @IsOptional()
  @IsIn([...TEAM_SIZES, ''])
  teamSize?: string;

  @ApiProperty({ example: 'Asia/Kolkata' })
  @IsString()
  @MaxLength(64)
  timezone!: string;
}

export class ProfileStepDto {
  @ApiProperty({ example: 'Priya Sharma' })
  @Trim()
  @IsString()
  @Length(2, 50)
  displayName!: string;

  @ApiProperty({ example: 'Asia/Kolkata' })
  @IsString()
  @MaxLength(64)
  timezone!: string;
}

export class FirstActionStepDto {
  @ApiProperty({ enum: ['TASK', 'PROJECT'] })
  @IsIn(['TASK', 'PROJECT'])
  type!: 'TASK' | 'PROJECT';

  @ApiProperty({ example: 'Plan the launch' })
  @Trim()
  @IsString()
  @Length(2, 120)
  title!: string;

  @ApiPropertyOptional({ description: 'ISO date' })
  @IsOptional()
  @IsDateString()
  dueDate?: string;
}

export class SkipStepDto {
  @ApiProperty({ enum: ONBOARDING_STEPS })
  @IsIn([...ONBOARDING_STEPS])
  step!: OnboardingStep;
}

export class SaveProgressDto {
  @ApiPropertyOptional({ enum: ONBOARDING_STEPS, description: 'Go back to a step already reached' })
  @IsOptional()
  @IsIn([...ONBOARDING_STEPS])
  currentStep?: OnboardingStep;

  @ApiPropertyOptional({ enum: ONBOARDING_STEPS, description: 'Step the draft belongs to' })
  @IsOptional()
  @IsIn([...ONBOARDING_STEPS])
  draftStep?: OnboardingStep;

  @ApiPropertyOptional({ description: 'Unsent input, restored on the next visit' })
  @IsOptional()
  @IsObject()
  draft?: Record<string, unknown>;
}

export class ChecklistDto {
  @ApiProperty()
  @IsNotEmpty()
  @IsEntityId()
  workspaceId!: string;
}
