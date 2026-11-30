import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { User } from '@prisma/client';
import { verifiedIdentity } from '../../../common/utils/invitation-recipient.util';
import { InvitationsService } from '../services/invitations.service';
import {
  CreateInvitationDto,
  BulkCreateInvitationsDto,
  CsvImportInvitationsDto,
  UpdateInvitationDto,
  ExtendInvitationDto,
  AcceptInvitationDto,
  UpdateDeliveryStatusDto,
} from '../dto/invitation.dto';

@ApiTags('Invitations')
@Controller()
export class InvitationsController {
  constructor(private readonly invitationsService: InvitationsService) {}

  @Get('invitations/token/:token')
  @ApiOperation({ summary: 'Verify Invitation Token & Preview Metadata (Public)' })
  async verifyInvitationToken(@Param('token') token: string) {
    return this.invitationsService.verifyInvitationToken(token);
  }

  @Post('organizations/:organizationId/invitations')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Invite Member to Organization' })
  @ApiResponse({ status: 201, description: 'Invitation created. Share token returned.' })
  async createOrganizationInvitation(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
    @Body() dto: CreateInvitationDto,
  ) {
    return this.invitationsService.createInvitation(userId, {
      ...dto,
      organizationId,
      workspaceId: undefined,
    });
  }

  @Get('organizations/:organizationId/invitations')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'List Organization Invitations' })
  async listOrganizationInvitations(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
    @Query('status') status?: string,
  ) {
    return this.invitationsService.listInvitationsForScope(userId, { organizationId }, status);
  }

  @Post('workspaces/:workspaceId/invitations')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Invite Member to Workspace (WhatsApp / Email / Link)' })
  async createWorkspaceInvitation(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateInvitationDto,
  ) {
    return this.invitationsService.createInvitation(userId, {
      ...dto,
      workspaceId,
      organizationId: undefined,
    });
  }

  @Post('workspaces/:workspaceId/invitations/bulk')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Bulk Invite Multiple Members to Workspace' })
  async bulkCreateWorkspaceInvitations(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: BulkCreateInvitationsDto,
  ) {
    return this.invitationsService.bulkCreateInvitations(userId, workspaceId, dto);
  }

  @Post('workspaces/:workspaceId/invitations/import-csv')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Import & Send Workspace Invitations from CSV' })
  async importCsvInvitations(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CsvImportInvitationsDto,
  ) {
    return this.invitationsService.importCsvInvitations(userId, workspaceId, dto);
  }

  @Get('workspaces/:workspaceId/invitations')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'List Workspace Invitations' })
  async listWorkspaceInvitations(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('status') status?: string,
  ) {
    return this.invitationsService.listInvitationsForScope(userId, { workspaceId }, status);
  }

  @Patch('invitations/:invitationId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Edit Invitation Details Before Acceptance' })
  async updateInvitation(
    @CurrentUser('id') userId: string,
    @Param('invitationId') invitationId: string,
    @Body() dto: UpdateInvitationDto,
  ) {
    return this.invitationsService.updateInvitation(userId, invitationId, dto);
  }

  @Post('invitations/:invitationId/resend')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resend Invitation & Rotate Token' })
  async resendInvitation(
    @CurrentUser('id') userId: string,
    @Param('invitationId') invitationId: string,
    @Body() body?: { sendViaWhatsapp?: boolean; sendViaEmail?: boolean },
  ) {
    return this.invitationsService.resendInvitation(userId, invitationId, body);
  }

  @Post('invitations/:invitationId/retry')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Retry Failed Invitation Channel Delivery' })
  async retryInvitationDelivery(
    @CurrentUser('id') userId: string,
    @Param('invitationId') invitationId: string,
    @Body() body?: { sendViaWhatsapp?: boolean; sendViaEmail?: boolean },
  ) {
    return this.invitationsService.retryFailedDelivery(userId, invitationId, body);
  }

  @Post('invitations/:invitationId/extend')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Extend Invitation Expiration' })
  async extendInvitation(
    @CurrentUser('id') userId: string,
    @Param('invitationId') invitationId: string,
    @Body() dto: ExtendInvitationDto,
  ) {
    return this.invitationsService.extendInvitation(userId, invitationId, dto);
  }

  @Patch('invitations/:invitationId/delivery-status')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Update Invitation Delivery Status' })
  async updateDeliveryStatus(
    @CurrentUser('id') userId: string,
    @Param('invitationId') invitationId: string,
    @Body() dto: UpdateDeliveryStatusDto,
  ) {
    return this.invitationsService.updateDeliveryStatus(userId, invitationId, dto);
  }

  @Post('invitations/:invitationId/accept')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Accept Invitation' })
  async acceptInvitation(
    @CurrentUser() user: User,
    @Param('invitationId') invitationId: string,
    @Body() dto?: AcceptInvitationDto,
  ) {
    const verified = verifiedIdentity(user);
    return this.invitationsService.acceptInvitation(
      user.id,
      verified.phone,
      invitationId,
      dto?.token,
      verified.email || undefined,
    );
  }

  @Post('invitations/:invitationId/decline')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Decline Invitation' })
  async declineInvitation(
    @CurrentUser() user: User,
    @Param('invitationId') invitationId: string,
  ) {
    const verified = verifiedIdentity(user);
    return this.invitationsService.declineInvitation(
      user.id,
      verified.phone,
      invitationId,
      verified.email || undefined,
    );
  }

  @Post('invitations/:invitationId/revoke')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke Pending Invitation' })
  async revokeInvitation(
    @CurrentUser('id') userId: string,
    @Param('invitationId') invitationId: string,
  ) {
    return this.invitationsService.revokeInvitation(userId, invitationId);
  }
}
