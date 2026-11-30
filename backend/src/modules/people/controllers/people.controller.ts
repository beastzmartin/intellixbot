import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import {
  BulkAccountsDto,
  CheckIdentityDto,
  CreateAccountDto,
  ResendActivationDto,
  SetMemberDepartmentsDto,
  SetMemberProjectsDto,
  UpdateMemberAccessDto,
  UpdatePendingContactDto,
} from '../dto/people.dto';
import { AccountProvisioningService } from '../services/account-provisioning.service';
import { PeopleDirectoryService } from '../services/people-directory.service';

@ApiTags('People & Accounts')
@Controller('workspaces/:workspaceId/people')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class PeopleController {
  constructor(
    private readonly accounts: AccountProvisioningService,
    private readonly directory: PeopleDirectoryService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List People (members, clients, pending) With Tab Counts' })
  list(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('tab') tab?: string,
    @Query('search') search?: string,
    @Query('roleId') roleId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.directory.list(userId, workspaceId, {
      tab,
      search,
      roleId,
      departmentId,
      page,
      limit,
    });
  }

  @Get('presets')
  @ApiOperation({ summary: 'Account Types The Actor May Create' })
  presets(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.accounts.presets(userId, workspaceId);
  }

  @Post('check-identity')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Check For An Existing Account Before Creating One' })
  checkIdentity(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CheckIdentityDto,
  ) {
    return this.accounts.checkIdentity(userId, workspaceId, dto);
  }

  @Post('accounts')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Create An Account (pending until the recipient verifies their contact)',
  })
  create(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateAccountDto,
  ) {
    return this.accounts.createAccount(userId, workspaceId, dto);
  }

  @Post('accounts/bulk')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Validate Or Create Many Accounts' })
  bulk(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: BulkAccountsDto,
  ) {
    return this.accounts.bulk(userId, workspaceId, dto);
  }

  @Post('accounts/:memberId/activate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Give a waiting person access now, without an invitation' })
  activateNow(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
  ) {
    return this.accounts.activateNow(userId, workspaceId, memberId);
  }

  @Post('accounts/:memberId/resend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resend Activation (rotates the link)' })
  resend(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
    @Body() dto: ResendActivationDto,
  ) {
    return this.accounts.resendActivation(userId, workspaceId, memberId, dto);
  }

  @Patch('accounts/:memberId/contact')
  @ApiOperation({ summary: 'Correct The Contact Of A Pending Account' })
  updateContact(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
    @Body() dto: UpdatePendingContactDto,
  ) {
    return this.accounts.updatePendingContact(userId, workspaceId, memberId, dto);
  }

  @Get(':memberId')
  @ApiOperation({ summary: 'Member Details' })
  detail(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
  ) {
    return this.directory.detail(userId, workspaceId, memberId);
  }

  @Put(':memberId/departments')
  @ApiOperation({ summary: 'Set Department Memberships' })
  setDepartments(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
    @Body() dto: SetMemberDepartmentsDto,
  ) {
    return this.directory.setDepartments(userId, workspaceId, memberId, dto);
  }

  @Put(':memberId/projects')
  @ApiOperation({ summary: 'Set Project Memberships' })
  setProjects(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
    @Body() dto: SetMemberProjectsDto,
  ) {
    return this.directory.setProjects(userId, workspaceId, memberId, dto);
  }

  @Patch(':memberId/access')
  @ApiOperation({ summary: 'Set Access Expiry, Login Methods, And Guest Scope' })
  updateAccess(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
    @Body() dto: UpdateMemberAccessDto,
  ) {
    return this.directory.updateAccess(userId, workspaceId, memberId, dto);
  }

  @Post(':memberId/password-reset-request')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ask A Member To Reset Their Own Password' })
  passwordReset(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
  ) {
    return this.directory.requestPasswordReset(userId, workspaceId, memberId);
  }
}
