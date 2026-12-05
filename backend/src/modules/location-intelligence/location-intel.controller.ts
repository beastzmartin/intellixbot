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
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Admin, AdminContext, Can, PlatformController } from '../saas/platform/platform-admin.guard';
import { LocationAccessService } from './services/location-access.service';
import { LocationAdminService } from './services/location-admin.service';
import { LocationGeocodingService } from './services/location-geocoding.service';
import { LocationGoogleService } from './services/location-google.service';
import { LocationIngestService } from './services/location-ingest.service';
import { LocationInsightsService } from './services/location-insights.service';
import { LocationOperationsService } from './services/location-operations.service';
import { LocationPlatformService } from './services/location-platform.service';

import {
  AttendanceReadingDto,
  ConsentDto,
  DeviceStatusDto,
  EraseDto,
  ExportQueryDto,
  GapQueryDto,
  GapReportDto,
  GapReviewDto,
  GeocodeQueryDto,
  GoogleServiceTestDto,
  PlaceDetailsQueryDto,
  PlaceSearchQueryDto,
  IngestPointsDto,
  LiveQueryDto,
  PauseDto,
  PlaceDto,
  PlatformAvailabilityDto,
  PlatformProvidersDto,
  PlatformWorkspaceAccessDto,
  PlatformWorkspaceQueryDto,
  PolicyDto,
  RangeQueryDto,
  WorkspaceConfigDto,
} from './dto/location-intel.dto';

@ApiTags('Location Intelligence')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/location-intelligence')
export class LocationIntelController {
  constructor(
    private readonly admin: LocationAdminService,
    private readonly insights: LocationInsightsService,
    private readonly ingestSvc: LocationIngestService,
    private readonly ops: LocationOperationsService,
    private readonly geocoding: LocationGeocodingService,
    private readonly access: LocationAccessService,
    private readonly google: LocationGoogleService,
  ) {}

  // ------------------------------------------------------------- self (employee)

  @Get('me')
  @ApiOperation({ summary: "The caller's own tracking status, active policy, disclosure and last reading" })
  me(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string) {
    return this.insights.me(userId, workspaceId);
  }

  @Get('me/history')
  @ApiOperation({ summary: "The caller's own recorded history (readings, stops, journeys, missing segments, visits)" })
  myHistory(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Query() q: RangeQueryDto) {
    return this.insights.myHistory(userId, workspaceId, q);
  }

  @Post('me/points')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ApiOperation({ summary: 'Upload buffered readings from the caller’s device (batch, idempotent per clientPointId)' })
  ingest(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Body() body: IngestPointsDto) {
    return this.ingestSvc.ingest(userId, workspaceId, body as any);
  }

  @Post('me/device-status')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Report why the device cannot record (permission revoked, services off, ...)' })
  deviceStatus(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Body() body: DeviceStatusDto) {
    return this.ingestSvc.reportDeviceStatus(userId, workspaceId, String(body?.status ?? ''), body?.devicePlatform ?? null);
  }

  @Post('me/consent')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Agree to (or withdraw from) the current tracking disclosure' })
  consent(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Body() body: ConsentDto) {
    return this.ingestSvc.setConsent(userId, workspaceId, body?.granted === true, Number(body?.disclosureVersion), body?.platform ?? null);
  }

  @Post('me/pause')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Pause tracking (when the workspace allows it); managers see the pause' })
  pause(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Body() body: PauseDto) {
    return this.ingestSvc.setPaused(userId, workspaceId, true, body?.reason ?? null);
  }

  @Post('me/resume')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resume tracking' })
  resume(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string) {
    return this.ingestSvc.setPaused(userId, workspaceId, false, null);
  }

  @Get('me/gaps')
  @ApiOperation({ summary: "The caller's explanations for missing location data" })
  myGaps(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string) {
    return this.ops.myGaps(userId, workspaceId);
  }

  @Post('me/gaps')
  @ApiOperation({ summary: 'Explain a stretch without location data (GPS unavailable, phone off, ...)' })
  reportGap(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Body() body: GapReportDto) {
    return this.ops.reportGap(userId, workspaceId, body);
  }

  @Post('me/attendance/check-in')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Attendance check-in with the device location (attendance rules apply)' })
  attendanceIn(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Body() body: AttendanceReadingDto) {
    return this.ops.attendanceWithLocation(userId, workspaceId, 'CHECK_IN', body);
  }

  @Post('me/attendance/check-out')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Attendance check-out with the device location' })
  attendanceOut(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Body() body: AttendanceReadingDto) {
    return this.ops.attendanceWithLocation(userId, workspaceId, 'CHECK_OUT', body);
  }

  // ------------------------------------------------------------------ config

  @Get('config')
  @ApiOperation({ summary: 'Module state, workspace settings and map provider' })
  getConfig(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string) {
    return this.admin.getConfig(userId, workspaceId);
  }

  @Put('config')
  @ApiOperation({ summary: 'Change workspace settings or turn the module on/off (location_intel.settings_manage)' })
  updateConfig(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Body() body: WorkspaceConfigDto) {
    return this.admin.updateConfig(userId, workspaceId, { ...body });
  }

  @Get('policies')
  listPolicies(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Query('includeArchived') includeArchived?: string) {
    return this.admin.listPolicies(userId, workspaceId, includeArchived === 'true');
  }

  @Post('policies')
  createPolicy(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Body() body: PolicyDto) {
    return this.admin.createPolicy(userId, workspaceId, body);
  }

  @Patch('policies/:policyId')
  updatePolicy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('policyId', ParseUUIDPipe) policyId: string,
    @Body() body: PolicyDto,
  ) {
    return this.admin.updatePolicy(userId, workspaceId, policyId, body);
  }

  // ------------------------------------------------------------------ places

  @Get('places')
  listPlaces(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Query('includeArchived') includeArchived?: string) {
    return this.admin.listPlaces(userId, workspaceId, includeArchived === 'true');
  }

  @Post('places')
  createPlace(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Body() body: PlaceDto) {
    return this.admin.createPlace(userId, workspaceId, body);
  }

  @Patch('places/:placeId')
  updatePlace(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('placeId', ParseUUIDPipe) placeId: string,
    @Body() body: PlaceDto,
  ) {
    return this.admin.updatePlace(userId, workspaceId, placeId, body);
  }

  // -------------------------------------------------------------- monitoring

  @Get('live')
  @ApiOperation({ summary: 'Current / last-known location of people in the caller’s scope' })
  live(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Query() q: LiveQueryDto) {
    return this.insights.live(userId, workspaceId, q);
  }

  @Get('people/:userId/history')
  @ApiOperation({ summary: 'Travel history of one person in scope (access is audited)' })
  history(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Query() q: RangeQueryDto,
  ) {
    return this.insights.history(actorId, workspaceId, userId, q);
  }

  @Post('people/:userId/erase')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Erase all recorded location data of one person (settings_manage, audited)' })
  erase(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: EraseDto,
  ) {
    return this.admin.erasePersonData(actorId, workspaceId, userId, body?.reason);
  }

  @Get('dashboard')
  dashboard(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Query() q: RangeQueryDto) {
    return this.insights.dashboard(userId, workspaceId, q);
  }

  @Get('heatmap')
  heatmap(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Query() q: RangeQueryDto) {
    return this.insights.heatmap(userId, workspaceId, q);
  }

  @Get('reports/export')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Download a location report as CSV or PDF (audited)' })
  async export(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() q: ExportQueryDto,
    @Res() res: Response,
  ) {
    const file = await this.ops.export(userId, workspaceId, q);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(file.body);
  }

  @Get('gaps')
  listGaps(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Query() q: GapQueryDto) {
    return this.ops.listGaps(userId, workspaceId, q);
  }

  @Patch('gaps/:gapId')
  reviewGap(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('gapId', ParseUUIDPipe) gapId: string,
    @Body() body: GapReviewDto,
  ) {
    return this.ops.reviewGap(userId, workspaceId, gapId, body);
  }

  @Get('geocode')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Address for a point (cached; provider set by the platform)' })
  async geocode(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() q: GeocodeQueryDto,
  ) {
    await this.access.assertMember(userId, workspaceId);
    await this.access.assertActive(workspaceId);
    return this.geocoding.reverse(Number(q.latitude), Number(q.longitude), workspaceId);
  }

  // ------------------------------------------------------------ Google Maps

  @Get('map-config')
  @ApiOperation({ summary: 'Map provider for this workspace; the Google browser key only when Google is the map (never server or mobile keys)' })
  mapConfig(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string) {
    return this.google.mapConfig(userId, workspaceId);
  }

  @Get('places/google/autocomplete')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Google place suggestions (server-proxied; only when Google is the workspace map)' })
  googleAutocomplete(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Query() q: PlaceSearchQueryDto) {
    return this.google.autocomplete(userId, workspaceId, q);
  }

  @Get('places/google/details')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Name, address and position of one Google place (server-proxied)' })
  googleDetails(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Query() q: PlaceDetailsQueryDto) {
    return this.google.placeDetails(userId, workspaceId, q.placeId, q.sessionToken);
  }

  @Get('people/:userId/estimated-routes')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Labelled estimated road routes across missing segments (display only, never in totals)' })
  estimatedRoutes(
    @CurrentUser('id') actorId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Query() q: RangeQueryDto,
  ) {
    return this.google.estimatedRoutes(actorId, workspaceId, userId, q);
  }
}

@ApiTags('Location Intelligence')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('tasks/:taskId/location-intelligence')
export class TaskLocationIntelController {
  constructor(private readonly ops: LocationOperationsService) {}

  @Get('visits')
  @ApiOperation({ summary: 'Tracked presence of assignees at the task site (arrival, departure, duration)' })
  visits(@CurrentUser('id') userId: string, @Param('taskId', ParseUUIDPipe) taskId: string, @Query() q: RangeQueryDto) {
    return this.ops.taskSiteVisits(userId, taskId, q);
  }
}

@ApiTags('Platform — Location Intelligence')
@PlatformController()
@Controller('platform/location-intelligence')
export class PlatformLocationIntelController {
  constructor(private readonly platform: LocationPlatformService) {}

  @Get('config')
  @Can('flags.read')
  getConfig() {
    return this.platform.getConfig();
  }

  @Put('availability')
  @Can('flags.manage')
  availability(@Admin() admin: AdminContext, @Body() body: PlatformAvailabilityDto) {
    return this.platform.updateAvailability(admin, body);
  }

  @Put('providers')
  @Can('integrations.manage')
  providers(@Admin() admin: AdminContext, @Body() body: PlatformProvidersDto) {
    return this.platform.updateProviders(admin, body);
  }

  @Post('providers/test-geocoding')
  @HttpCode(HttpStatus.OK)
  @Can('integrations.manage')
  testGeocoding() {
    return this.platform.testGeocoding();
  }

  @Get('workspaces')
  @Can('flags.read')
  workspaces(@Query() q: PlatformWorkspaceQueryDto) {
    return this.platform.listWorkspaces(q);
  }

  @Put('workspaces/:workspaceId')
  @Can('flags.manage')
  setWorkspace(@Admin() admin: AdminContext, @Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Body() body: PlatformWorkspaceAccessDto) {
    return this.platform.setWorkspaceAccess(admin, workspaceId, body);
  }

  @Get('usage')
  @Can('usage.read')
  usage() {
    return this.platform.usage();
  }

  @Post('providers/test-google')
  @HttpCode(HttpStatus.OK)
  @Can('integrations.manage')
  testGoogle(@Body() body: GoogleServiceTestDto) {
    return this.platform.testGoogle(body.service);
  }

  @Post('retention/run')
  @HttpCode(HttpStatus.OK)
  @Can('flags.manage')
  runRetention(@Admin() admin: AdminContext) {
    return this.platform.runRetentionNow(admin);
  }
}
