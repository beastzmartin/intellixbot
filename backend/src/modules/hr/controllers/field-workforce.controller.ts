import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { DecimalNumberInterceptor } from '../../../common/interceptors/decimal-number.interceptor';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import {
  CreateFieldAuthorizationDto,
  CreateFieldLocationDto,
  CreateFieldVisitDto,
  DecideFieldAuthorizationDto,
  FieldQueryDto,
  FieldVisitActionDto,
  LinkPlaceVisitDto,
  RevokeFieldAuthorizationDto,
  SwitchWorkModeDto,
  UpdateFieldLocationDto,
  UpdateFieldVisitDto,
  WorkModeCorrectionRequestDto,
} from '../dto/field-workforce.dto';
import { FieldWorkforceService } from '../services/field-workforce.service';

@ApiTags('Field Workforce & Location Attendance')
@Controller('workspaces/:workspaceId/attendance/field')
@UseGuards(JwtAuthGuard)
@UseInterceptors(DecimalNumberInterceptor)
@ApiBearerAuth('JWT-Auth')
export class FieldWorkforceController {
  constructor(private readonly fieldWorkforce: FieldWorkforceService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Get field workforce analytics & summary metrics' })
  getOverview(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() query: FieldQueryDto,
  ) {
    return this.fieldWorkforce.getOverview(actorId, workspaceId, query);
  }

  @Get('board')
  @ApiOperation({ summary: 'Get live field availability & operations board' })
  getAvailabilityBoard(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() query: FieldQueryDto,
  ) {
    return this.fieldWorkforce.getAvailabilityBoard(actorId, workspaceId, query);
  }

  @Get('locations')
  @ApiOperation({ summary: 'List workspace locations & field geofence sites' })
  listLocations(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() query: FieldQueryDto,
  ) {
    return this.fieldWorkforce.listLocations(actorId, workspaceId, query);
  }

  @Post('locations')
  @ApiOperation({ summary: 'Create a work location or field site geofence' })
  createLocation(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: CreateFieldLocationDto,
  ) {
    return this.fieldWorkforce.createLocation(actorId, workspaceId, dto);
  }

  @Patch('locations/:locationId')
  @ApiOperation({ summary: 'Update or archive a work location or field site' })
  updateLocation(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Body() dto: UpdateFieldLocationDto,
  ) {
    return this.fieldWorkforce.updateLocation(actorId, workspaceId, locationId, dto);
  }

  @Get('authorizations')
  @ApiOperation({ summary: 'List temporary, project, or emergency geofence authorizations' })
  listAuthorizations(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() query: FieldQueryDto,
  ) {
    return this.fieldWorkforce.listAuthorizations(actorId, workspaceId, query);
  }

  @Post('authorizations')
  @ApiOperation({ summary: 'Create or request a temporary/project geofence authorization' })
  createAuthorization(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: CreateFieldAuthorizationDto,
  ) {
    return this.fieldWorkforce.createAuthorization(actorId, workspaceId, dto);
  }

  @Post('authorizations/:authorizationId/decide')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve or reject a pending temporary location authorization' })
  decideAuthorization(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('authorizationId', ParseUUIDPipe) authorizationId: string,
    @Body() dto: DecideFieldAuthorizationDto,
  ) {
    return this.fieldWorkforce.decideAuthorization(actorId, workspaceId, authorizationId, dto);
  }

  @Post('authorizations/:authorizationId/revoke')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke an active temporary location authorization immediately' })
  revokeAuthorization(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('authorizationId', ParseUUIDPipe) authorizationId: string,
    @Body() dto: RevokeFieldAuthorizationDto,
  ) {
    return this.fieldWorkforce.revokeAuthorization(actorId, workspaceId, authorizationId, dto);
  }

  @Get('visits')
  @ApiOperation({ summary: 'List planned and confirmed client/field visits' })
  listVisits(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() query: FieldQueryDto,
  ) {
    return this.fieldWorkforce.listVisits(actorId, workspaceId, query);
  }

  @Post('visits')
  @ApiOperation({ summary: 'Schedule a client or project field visit' })
  createVisit(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: CreateFieldVisitDto,
  ) {
    return this.fieldWorkforce.createVisit(actorId, workspaceId, dto);
  }

  @Patch('visits/:visitId')
  @ApiOperation({ summary: 'Update, reschedule, or cancel a planned client visit' })
  updateVisit(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('visitId', ParseUUIDPipe) visitId: string,
    @Body() dto: UpdateFieldVisitDto,
  ) {
    return this.fieldWorkforce.updateVisit(actorId, workspaceId, visitId, dto);
  }

  @Post('visits/:visitId/start-travel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Start travel toward a scheduled field client visit' })
  startVisitTravel(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('visitId', ParseUUIDPipe) visitId: string,
    @Body() dto: FieldVisitActionDto,
  ) {
    return this.fieldWorkforce.startVisitTravel(actorId, workspaceId, visitId, dto);
  }

  @Post('visits/:visitId/check-in')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm arrival / check in at a field client visit' })
  checkInVisit(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('visitId', ParseUUIDPipe) visitId: string,
    @Body() dto: FieldVisitActionDto,
  ) {
    return this.fieldWorkforce.checkInVisit(actorId, workspaceId, visitId, dto);
  }

  @Post('visits/:visitId/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Complete a field client visit with outcome & evidence (never auto-completes Task)' })
  completeVisit(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('visitId', ParseUUIDPipe) visitId: string,
    @Body() dto: FieldVisitActionDto,
  ) {
    return this.fieldWorkforce.completeVisit(actorId, workspaceId, visitId, dto);
  }

  @Post('visits/:visitId/link-place-visit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Link a passive geofence stay (LocationPlaceVisit) to a planned client visit' })
  linkPlaceVisit(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('visitId', ParseUUIDPipe) visitId: string,
    @Body() dto: LinkPlaceVisitDto,
  ) {
    return this.fieldWorkforce.linkDetectedPlaceVisit(actorId, workspaceId, visitId, dto.placeVisitId);
  }

  @Post('visits/:visitId/supervisor-verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Supervisor verification sign-off on a completed client visit' })
  supervisorVerifyVisit(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('visitId', ParseUUIDPipe) visitId: string,
  ) {
    return this.fieldWorkforce.supervisorVerifyVisit(actorId, workspaceId, visitId);
  }

  @Get('timeline/:employeeId')
  @ApiOperation({ summary: 'Get integrated daily field timeline & optional route history' })
  getEmployeeFieldTimeline(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Query() query: FieldQueryDto,
  ) {
    return this.fieldWorkforce.getEmployeeFieldTimeline(actorId, workspaceId, employeeId, query);
  }

  @Get('exceptions')
  @ApiOperation({ summary: 'List field anomalies, missing confirmations, pending temp geofences, and sync conflicts' })
  getFieldExceptions(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() query: FieldQueryDto,
  ) {
    return this.fieldWorkforce.getFieldExceptions(actorId, workspaceId, query);
  }

  @Post('work-mode/switch')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Switch active attendance mode (OFFICE <-> FIELD <-> TRAVEL <-> WAITING <-> REMOTE)' })
  switchWorkMode(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: SwitchWorkModeDto,
  ) {
    return this.fieldWorkforce.switchWorkMode(actorId, workspaceId, dto);
  }

  @Post('work-mode/requests')
  @ApiOperation({ summary: 'Submit an approval-governed work-mode correction request' })
  submitWorkModeRequest(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: WorkModeCorrectionRequestDto,
  ) {
    return this.fieldWorkforce.submitWorkModeCorrectionRequest(actorId, workspaceId, dto);
  }
}
