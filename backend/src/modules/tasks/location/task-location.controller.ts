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
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import {
  LocationSettingsDto,
  RequestLocationExceptionDto,
  SavedLocationDto,
  UpdateSavedLocationDto,
  VerifyTaskLocationDto,
} from '../dto/task.dto';
import { TaskLocationService } from './task-location.service';

/**
 * Location-aware task execution, saved workspace locations and location
 * privacy settings. The older routes (`/location/verify`, `/location/exception`,
 * `/location/exception/review`, `/location/verifications`) stay on
 * TasksController and use the same service.
 */
@ApiTags('Task Location')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class TaskLocationController {
  constructor(private readonly location: TaskLocationService) {}

  @Get('tasks/:taskId/location')
  @ApiOperation({ summary: "Task location rules, progress and the caller's next step" })
  getState(@CurrentUser('id') userId: string, @Param('taskId') taskId: string) {
    return this.location.getState(userId, taskId);
  }

  @Post('tasks/:taskId/location/check-in')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Check in with one device reading (assignees only). Recorded even when it fails.',
  })
  checkIn(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: VerifyTaskLocationDto,
  ) {
    return this.location.submitReading(userId, taskId, 'CHECK_IN', dto);
  }

  @Post('tasks/:taskId/location/check-out')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Check out with one device reading (assignees only). Recorded even when it fails.',
  })
  checkOut(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: VerifyTaskLocationDto,
  ) {
    return this.location.submitReading(userId, taskId, 'CHECK_OUT', dto);
  }

  @Post('tasks/:taskId/location/checkpoints/:checkpointId/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify one checkpoint with one device reading' })
  verifyCheckpoint(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Param('checkpointId') checkpointId: string,
    @Body() dto: VerifyTaskLocationDto,
  ) {
    return this.location.submitReading(userId, taskId, 'CHECKPOINT', dto, checkpointId);
  }

  @Post('tasks/:taskId/location/exceptions')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request a location exception for a specific step' })
  requestException(
    @CurrentUser('id') userId: string,
    @Param('taskId') taskId: string,
    @Body() dto: RequestLocationExceptionDto,
  ) {
    return this.location.requestException(userId, taskId, dto);
  }

  @Get('workspaces/:workspaceId/locations')
  @ApiOperation({ summary: 'Saved workspace locations' })
  @ApiQuery({ name: 'includeArchived', required: false, type: Boolean })
  listSaved(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.location.listSaved(userId, workspaceId, includeArchived === 'true');
  }

  @Post('workspaces/:workspaceId/locations')
  @ApiOperation({ summary: 'Create a saved location (settings.update)' })
  createSaved(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: SavedLocationDto,
  ) {
    return this.location.createSaved(userId, workspaceId, dto);
  }

  @Patch('workspaces/:workspaceId/locations/:locationId')
  @ApiOperation({
    summary:
      'Edit, archive or restore a saved location (settings.update). Existing tasks keep their own copy.',
  })
  updateSaved(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('locationId') locationId: string,
    @Body() dto: UpdateSavedLocationDto,
  ) {
    return this.location.updateSaved(userId, workspaceId, locationId, dto);
  }

  @Get('workspaces/:workspaceId/location-tasks/nearby')
  @ApiOperation({ summary: 'Open tasks assigned to the caller near a point (point is not stored)' })
  @ApiQuery({ name: 'latitude', type: Number })
  @ApiQuery({ name: 'longitude', type: Number })
  @ApiQuery({ name: 'radiusMeters', type: Number, required: false })
  nearby(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('latitude') latitude: string,
    @Query('longitude') longitude: string,
    @Query('radiusMeters') radiusMeters?: string,
  ) {
    return this.location.nearby(userId, workspaceId, {
      latitude: Number(latitude),
      longitude: Number(longitude),
      radiusMeters: radiusMeters ? Number(radiusMeters) : undefined,
    });
  }

  @Get('workspaces/:workspaceId/location-settings')
  @ApiOperation({ summary: 'Location privacy settings (settings.read)' })
  getSettings(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.location.getSettings(userId, workspaceId);
  }

  @Put('workspaces/:workspaceId/location-settings')
  @ApiOperation({ summary: 'Change location data retention (settings.security)' })
  updateSettings(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: LocationSettingsDto,
  ) {
    return this.location.updateSettings(userId, workspaceId, dto);
  }

  @Post('workspaces/:workspaceId/location-settings/purge')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Erase captured coordinates past the retention period now (settings.security)',
  })
  purge(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.location.purgeNow(userId, workspaceId);
  }
}
