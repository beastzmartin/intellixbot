import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Res,
} from '@nestjs/common';
import { Response } from 'express';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { ClientsService } from '../services/clients.service';
import { ProjectClientsService } from '../services/project-clients.service';
import { ClientPortalService } from '../services/client-portal.service';
import { applySafeDownloadHeaders } from '../../integrations/file-security.util';
import {
  CreateClientDto,
  UpdateClientDto,
  ClientContactInputDto,
  AttachExistingClientDto,
  InviteNewProjectClientDto,
  UpdateProjectClientAccessDto,
  AcceptClientInvitationDto,
  CreateClientApprovalRequestDto,
  ResubmitClientApprovalDto,
  DecideClientApprovalDto,
  ClientPortalTaskRequestDto,
  ClientPortalCommentDto,
  ClientPortalPreferencesDto,
  UploadClientPortalFileDto,
  UpdateClientPortalProfileDto,
} from '../dto/client.dto';

@ApiTags('Clients & Client Portal')
@Controller()
export class ClientsController {
  constructor(
    private readonly clientsService: ClientsService,
    private readonly projectClientsService: ProjectClientsService,
    private readonly clientPortalService: ClientPortalService,
  ) {}

  // ==========================================
  // WORKSPACE CLIENTS DIRECTORY (INTERNAL)
  // ==========================================

  @Get('workspaces/:workspaceId/clients')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'List clients in workspace' })
  listWorkspaceClients(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('clientType') clientType?: string,
  ) {
    return this.clientsService.listWorkspaceClients(userId, workspaceId, {
      search,
      status,
      clientType,
    });
  }

  @Get('workspaces/:workspaceId/clients/:clientId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Get workspace client details with contacts and project history' })
  getClient(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('clientId') clientId: string,
  ) {
    return this.clientsService.getClient(userId, workspaceId, clientId);
  }

  @Post('workspaces/:workspaceId/clients')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a workspace client record' })
  createClient(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateClientDto,
  ) {
    return this.clientsService.createClient(userId, workspaceId, dto);
  }

  @Patch('workspaces/:workspaceId/clients/:clientId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Update client profile, status, or internal notes' })
  updateClient(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('clientId') clientId: string,
    @Body() dto: UpdateClientDto,
  ) {
    return this.clientsService.updateClient(userId, workspaceId, clientId, dto);
  }

  @Post('workspaces/:workspaceId/clients/:clientId/archive')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive client and suspend active portal access' })
  archiveClient(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('clientId') clientId: string,
  ) {
    return this.clientsService.archiveClient(userId, workspaceId, clientId);
  }

  @Post('workspaces/:workspaceId/clients/:clientId/contacts')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add a contact representative to a client' })
  addContact(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('clientId') clientId: string,
    @Body() dto: ClientContactInputDto,
  ) {
    return this.clientsService.addContact(userId, workspaceId, clientId, dto);
  }

  @Delete('workspaces/:workspaceId/clients/:clientId/contacts/:contactId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove/revoke a contact representative' })
  removeContact(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('clientId') clientId: string,
    @Param('contactId') contactId: string,
  ) {
    return this.clientsService.removeContact(userId, workspaceId, clientId, contactId);
  }

  // ==========================================
  // PROJECT CLIENTS, INVITATIONS & APPROVALS
  // ==========================================

  @Get('projects/:projectId/clients')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'List clients, invitations, and client approvals on a project' })
  listProjectClients(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.projectClientsService.listProjectClients(userId, projectId);
  }

  @Post('projects/:projectId/clients/attach')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Attach an existing workspace client to a project' })
  attachClient(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: AttachExistingClientDto,
  ) {
    return this.projectClientsService.attachExistingClient(userId, projectId, dto);
  }

  @Post('projects/:projectId/clients/invite')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create and invite a new external client to a project' })
  inviteNewClient(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: InviteNewProjectClientDto,
  ) {
    return this.projectClientsService.inviteNewClient(userId, projectId, dto);
  }

  @Patch('projects/:projectId/clients/:projectClientId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Update client role, permissions, or status on project' })
  updateProjectClient(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('projectClientId') projectClientId: string,
    @Body() dto: UpdateProjectClientAccessDto,
  ) {
    return this.projectClientsService.updateProjectClient(userId, projectId, projectClientId, dto);
  }

  @Delete('projects/:projectId/clients/:projectClientId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove/revoke client access from project' })
  removeProjectClient(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('projectClientId') projectClientId: string,
  ) {
    return this.projectClientsService.removeProjectClient(userId, projectId, projectClientId);
  }

  @Post('projects/:projectId/client-invitations/:invitationId/resend')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resend project client invitation and rotate token' })
  resendClientInvitation(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('invitationId') invitationId: string,
  ) {
    return this.projectClientsService.resendClientInvitation(userId, projectId, invitationId);
  }

  @Post('projects/:projectId/client-invitations/:invitationId/revoke')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke a pending project client invitation' })
  revokeClientInvitation(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('invitationId') invitationId: string,
  ) {
    return this.projectClientsService.revokeClientInvitation(userId, projectId, invitationId);
  }

  @Post('projects/:projectId/client-approvals')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Request client feedback or approval on task, milestone, or deliverable' })
  requestClientApproval(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: CreateClientApprovalRequestDto,
  ) {
    return this.projectClientsService.createClientApprovalRequest(userId, projectId, dto);
  }

  @Post('projects/:projectId/client-approvals/:approvalId/resubmit')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resubmit deliverable after client change requests' })
  resubmitClientApproval(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('approvalId') approvalId: string,
    @Body() dto: ResubmitClientApprovalDto,
  ) {
    return this.projectClientsService.resubmitClientApproval(userId, projectId, approvalId, dto);
  }

  // Public invitation token preview + authenticated acceptance
  @Get('client-invitations/token/:token')
  @ApiOperation({ summary: 'Verify client invitation token and preview project details' })
  verifyClientInvitationToken(@Param('token') token: string) {
    return this.projectClientsService.verifyClientInvitationToken(token);
  }

  @Post('client-invitations/token/:token/accept')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Accept project client invitation after OTP authentication' })
  acceptClientInvitation(
    @CurrentUser('id') userId: string,
    @Param('token') token: string,
    @Body() dto: AcceptClientInvitationDto,
  ) {
    return this.projectClientsService.acceptClientInvitation(userId, token, dto);
  }

  // ==========================================
  // DEDICATED CLIENT PORTAL ENDPOINTS
  // ==========================================

  @Get('client-portal/projects')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'List projects accessible to the authenticated external client' })
  listPortalProjects(@CurrentUser('id') userId: string) {
    return this.clientPortalService.listClientProjects(userId);
  }

  @Get('client-portal/projects/:projectId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Load permission-filtered Client Portal workspace for a project' })
  getPortalProject(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.clientPortalService.getClientProjectWorkspace(userId, projectId);
  }

  @Post('client-portal/projects/:projectId/task-requests')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Submit a task request from the Client Portal when permitted' })
  submitTaskRequest(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: ClientPortalTaskRequestDto,
  ) {
    return this.clientPortalService.submitTaskRequest(userId, projectId, dto);
  }

  @Post('client-portal/projects/:projectId/comments')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Post a client-visible discussion comment from Client Portal' })
  postPortalComment(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: ClientPortalCommentDto,
  ) {
    return this.clientPortalService.addPortalComment(userId, projectId, dto);
  }

  @Post('client-portal/projects/:projectId/files')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Upload a requested file from Client Portal' })
  uploadPortalFile(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: UploadClientPortalFileDto,
  ) {
    return this.clientPortalService.uploadPortalFile(userId, projectId, dto);
  }

  @Get('client-portal/projects/:projectId/files/:fileId/download')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Download a client-visible shared project/task file' })
  async downloadPortalFile(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('fileId') fileId: string,
    @Query('inline') inline: string | undefined,
    @Res() res: Response,
  ) {
    const { file, buffer } = await this.clientPortalService.downloadPortalFile(userId, projectId, fileId);
    if (!buffer) {
      throw new NotFoundException({ code: 'FILE_BINARY_MISSING', message: 'File binary was not found on storage.' });
    }
    applySafeDownloadHeaders(res, {
      mimeType: file.mimeType,
      fileName: file.originalFileName,
      buffer,
      inlineRequested: inline === '1' || inline === 'true',
    });
    return res.send(buffer);
  }

  @Post('client-portal/projects/:projectId/approvals/:approvalId/decide')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve, reject, or request changes on a deliverable from Client Portal' })
  decideApproval(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('approvalId') approvalId: string,
    @Body() dto: DecideClientApprovalDto,
  ) {
    return this.clientPortalService.decideApproval(userId, projectId, approvalId, dto);
  }

  @Patch('client-portal/projects/:projectId/preferences')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Update client notification preferences for a project' })
  updatePortalPreferences(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: ClientPortalPreferencesDto,
  ) {
    return this.clientPortalService.updatePortalNotificationPreferences(userId, projectId, dto);
  }

  @Get('client-portal/notifications')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'List client portal project notifications' })
  listPortalNotifications(@CurrentUser('id') userId: string) {
    return this.clientPortalService.listClientNotifications(userId);
  }

  @Get('client-portal/profile')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Get authenticated client profile' })
  getPortalProfile(@CurrentUser('id') userId: string) {
    return this.clientPortalService.getPortalProfile(userId);
  }

  @Patch('client-portal/profile')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Update authenticated client profile' })
  updatePortalProfile(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateClientPortalProfileDto,
  ) {
    return this.clientPortalService.updatePortalProfile(userId, dto);
  }
}
