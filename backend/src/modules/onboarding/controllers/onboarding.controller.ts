import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { User } from '@prisma/client';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import {
  BusinessStepDto,
  ChecklistDto,
  FirstActionStepDto,
  JoinStepDto,
  ProfileStepDto,
  SaveProgressDto,
  SkipStepDto,
  WelcomeStepDto,
  WorkspaceStepDto,
} from '../dto/onboarding-flow.dto';
import { ChecklistService } from '../services/checklist.service';
import { OnboardingService } from '../services/onboarding.service';

@ApiTags('User Profile & Onboarding')
@Controller('me/onboarding')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class OnboardingController {
  constructor(
    private readonly onboarding: OnboardingService,
    private readonly checklist: ChecklistService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Onboarding state: track, steps, saved progress and what this person may do',
  })
  state(@CurrentUser() user: User) {
    return this.onboarding.getState(user.id);
  }

  @Patch()
  @ApiOperation({ summary: 'Save unsent input, or go back to a step already reached' })
  save(@CurrentUser('id') userId: string, @Body() dto: SaveProgressDto) {
    return this.onboarding.saveProgress(userId, dto);
  }

  @Post('welcome')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Finish the welcome step' })
  welcome(@CurrentUser('id') userId: string, @Body() dto: WelcomeStepDto) {
    return this.onboarding.welcome(userId, dto);
  }

  @Post('workspace')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Create the workspace once; calling it again renames that workspace' })
  workspace(@CurrentUser('id') userId: string, @Body() dto: WorkspaceStepDto) {
    return this.onboarding.createWorkspace(userId, dto);
  }

  @Post('join')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Join an existing workspace with an invitation' })
  join(@CurrentUser('id') userId: string, @Body() dto: JoinStepDto) {
    return this.onboarding.join(userId, dto);
  }

  @Post('business')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Save business details on the workspace' })
  business(@CurrentUser('id') userId: string, @Body() dto: BusinessStepDto) {
    return this.onboarding.business(userId, dto);
  }

  @Post('profile')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm name and timezone (invited members)' })
  profile(@CurrentUser('id') userId: string, @Body() dto: ProfileStepDto) {
    return this.onboarding.profile(userId, dto);
  }

  @Post('team')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Finish team setup. Departments and invitations use their own endpoints',
  })
  team(@CurrentUser('id') userId: string) {
    return this.onboarding.team(userId);
  }

  @Post('first-action')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Create the first task or project, at most once' })
  firstAction(@CurrentUser('id') userId: string, @Body() dto: FirstActionStepDto) {
    return this.onboarding.firstAction(userId, dto);
  }

  @Post('skip')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Skip an optional step' })
  skip(@CurrentUser('id') userId: string, @Body() dto: SkipStepDto) {
    return this.onboarding.skip(userId, dto.step);
  }

  @Get('checklist')
  @ApiOperation({ summary: 'Getting-started checklist for a workspace, computed from real data' })
  getChecklist(@CurrentUser('id') userId: string, @Query() dto: ChecklistDto) {
    return this.checklist.get(userId, dto.workspaceId);
  }

  @Post('checklist/dismiss')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Dismiss the checklist for this person in this workspace' })
  dismissChecklist(@CurrentUser('id') userId: string, @Body() dto: ChecklistDto) {
    return this.checklist.dismiss(userId, dto.workspaceId);
  }
}
