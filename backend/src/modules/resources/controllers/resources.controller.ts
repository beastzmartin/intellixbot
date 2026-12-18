import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RequireModule } from '../../rbac/decorators/require-module.decorator';
import { RequirePermissions } from '../../rbac/decorators/require-permissions.decorator';
import { ModuleGuard } from '../../rbac/guards/module.guard';
import { PermissionGuard } from '../../rbac/guards/permission.guard';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  ActivateResourceModuleDto,
  ApplyResourcePresetDto,
  CompleteResourceOnboardingDto,
  DeactivateResourceModuleDto,
  SaveResourceOnboardingStepDto,
  UpdateResourceSettingsDto,
} from '../dto/resources-config.dto';
import {
  CreateRecordRelationshipDto,
  CreateRecordTypeDto,
  CreateResourceFieldDto,
  CreateResourceRecordDto,
  CreateResourceSavedViewDto,
  MergeResourceRecordsDto,
  ReorderResourceFieldsDto,
  UpdateRecordTypeDto,
  UpdateResourceFieldDto,
  UpdateResourceRecordDto,
} from '../dto/resource-records.dto';
import { ExecuteBulkImportDto, ValidateBulkImportDto } from '../dto/resource-bulk.dto';
import { ResourceConfigService } from '../services/resource-config.service';
import { ResourceTypesService } from '../services/resource-types.service';
import { ResourceRecordsService } from '../services/resource-records.service';
import { BulkImportJobType, ResourceBulkService } from '../services/resource-bulk.service';
import { MAX_IMPORT_FILE_BYTES } from '../spreadsheet-security.util';

@ApiTags('Universal Resources & Configuration')
@Controller('workspaces/:workspaceId')
@UseGuards(JwtAuthGuard, PermissionGuard, ModuleGuard)
@ApiBearerAuth('JWT-Auth')
export class ResourcesController {
  constructor(
    private readonly config: ResourceConfigService,
    private readonly types: ResourceTypesService,
    private readonly records: ResourceRecordsService,
    private readonly bulk: ResourceBulkService,
  ) {}

  // ---------------------------------------------------------------------------
  // Workspace Module Activation, Presets, Settings & 8-Step Onboarding
  // ---------------------------------------------------------------------------

  @Get('resources/modules')
  @ApiOperation({ summary: 'Get optional Resource modules, availability states, presets, quotas and terminology' })
  getModulesOverview(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.config.getModulesOverview(userId, workspaceId);
  }

  @Post('resources/modules/:moduleKey/activate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Activate an optional Resource module (records or inventory) for a workspace' })
  activateModule(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('moduleKey') moduleKey: string,
    @Body() dto: ActivateResourceModuleDto,
  ) {
    return this.config.activateModule(userId, workspaceId, moduleKey, dto);
  }

  @Post('resources/modules/:moduleKey/deactivate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Safely disable an optional Resource module while preserving all workspace records' })
  deactivateModule(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('moduleKey') moduleKey: string,
    @Body() dto: DeactivateResourceModuleDto,
  ) {
    return this.config.deactivateModule(userId, workspaceId, moduleKey, dto);
  }

  @Post('resources/presets/apply')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Preview or apply Simple / Professional / Enterprise resource configuration preset' })
  applyPreset(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: ApplyResourcePresetDto,
  ) {
    return this.config.applyPreset(userId, workspaceId, dto);
  }

  @Patch('resources/settings')
  @ApiOperation({ summary: 'Update Resource module features, terminology overrides, and preferences' })
  updateSettings(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateResourceSettingsDto,
  ) {
    return this.config.updateSettings(userId, workspaceId, dto);
  }

  @Get('resources/onboarding')
  @ApiOperation({ summary: 'Get resumable 8-step Resource & Inventory setup wizard state' })
  getOnboarding(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.config.getOnboardingState(userId, workspaceId);
  }

  @Put('resources/onboarding/step')
  @ApiOperation({ summary: 'Save draft state and step progress for the 8-step setup wizard' })
  saveOnboardingStep(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: SaveResourceOnboardingStepDto,
  ) {
    return this.config.saveOnboardingStep(userId, workspaceId, dto);
  }

  @Post('resources/onboarding/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Complete 8-step wizard and atomically activate selected modules & starter schemas' })
  completeOnboarding(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CompleteResourceOnboardingDto,
  ) {
    return this.config.completeOnboarding(userId, workspaceId, dto);
  }

  // ---------------------------------------------------------------------------
  // Record Types & Custom Field Definitions
  // ---------------------------------------------------------------------------

  @Get('records/types')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_TYPES_READ)
  @ApiOperation({ summary: 'List workspace record types' })
  listRecordTypes(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.types.listRecordTypes(userId, workspaceId, includeArchived === 'true');
  }

  @Get('records/types/:id')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_TYPES_READ)
  @ApiOperation({ summary: 'Get single record type and its fields' })
  getRecordType(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.types.getRecordType(userId, workspaceId, id);
  }

  @Post('records/types')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_TYPES_MANAGE)
  @ApiOperation({ summary: 'Create configurable record type' })
  createRecordType(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateRecordTypeDto,
  ) {
    return this.types.createRecordType(userId, workspaceId, dto);
  }

  @Patch('records/types/:id')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_TYPES_MANAGE)
  @ApiOperation({ summary: 'Update record type terminology, icon, or numbering settings' })
  updateRecordType(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: UpdateRecordTypeDto,
  ) {
    return this.types.updateRecordType(userId, workspaceId, id, dto);
  }

  @Post('records/types/:id/archive')
  @HttpCode(HttpStatus.OK)
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_TYPES_MANAGE)
  @ApiOperation({ summary: 'Archive record type without deleting historical records' })
  archiveRecordType(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.types.archiveRecordType(userId, workspaceId, id);
  }

  @Post('records/types/:id/restore')
  @HttpCode(HttpStatus.OK)
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_TYPES_MANAGE)
  @ApiOperation({ summary: 'Restore archived record type' })
  restoreRecordType(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.types.restoreRecordType(userId, workspaceId, id);
  }

  @Get('resources/fields')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_READ)
  @ApiOperation({ summary: 'List resource custom field definitions (with populated stats)' })
  listFields(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('scopeKind') scopeKind?: string,
    @Query('recordTypeId') recordTypeId?: string,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.types.listFieldDefinitions(userId, workspaceId, {
      scopeKind,
      recordTypeId,
      includeArchived: includeArchived === 'true',
    });
  }

  @Post('resources/fields')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_FIELDS_MANAGE)
  @ApiOperation({ summary: 'Create resource custom field definition' })
  createField(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateResourceFieldDto,
  ) {
    return this.types.createFieldDefinition(userId, workspaceId, dto);
  }

  @Patch('resources/fields/:id')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_FIELDS_MANAGE)
  @ApiOperation({ summary: 'Update or safely evolve a resource custom field definition' })
  updateField(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: UpdateResourceFieldDto,
  ) {
    return this.types.updateFieldDefinition(userId, workspaceId, id, dto);
  }

  @Post('resources/fields/reorder')
  @HttpCode(HttpStatus.OK)
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_FIELDS_MANAGE)
  @ApiOperation({ summary: 'Reorder resource custom fields' })
  reorderFields(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: ReorderResourceFieldsDto,
  ) {
    return this.types.reorderFields(userId, workspaceId, dto);
  }

  @Delete('resources/fields/:id')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_FIELDS_MANAGE)
  @ApiOperation({ summary: 'Archive custom field definition cleanly' })
  archiveField(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.types.archiveFieldDefinition(userId, workspaceId, id);
  }

  // ---------------------------------------------------------------------------
  // Universal Records Directory, Profile, Relationships, Saved Views & Merge
  // ---------------------------------------------------------------------------

  @Get('records/views')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_READ)
  listSavedViews(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('scopeKind') scopeKind?: string,
    @Query('recordTypeId') recordTypeId?: string,
  ) {
    return this.records.listSavedViews(userId, workspaceId, scopeKind, recordTypeId);
  }

  @Post('records/views')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_READ)
  createSavedView(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateResourceSavedViewDto,
  ) {
    return this.records.createSavedView(userId, workspaceId, dto);
  }

  @Delete('records/views/:viewId')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_READ)
  deleteSavedView(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('viewId') viewId: string,
  ) {
    return this.records.deleteSavedView(userId, workspaceId, viewId);
  }

  @Get('records/duplicates')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_MERGE)
  detectDuplicates(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('recordTypeId') recordTypeId: string,
  ) {
    return this.records.detectDuplicates(userId, workspaceId, recordTypeId);
  }

  @Post('records/merge')
  @HttpCode(HttpStatus.OK)
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_MERGE)
  mergeRecords(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: MergeResourceRecordsDto,
  ) {
    return this.records.mergeRecords(userId, workspaceId, dto);
  }

  @Get('records')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_READ)
  listRecords(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('recordTypeId') recordTypeId?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('departmentId') departmentId?: string,
    @Query('ownerUserId') ownerUserId?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.records.listRecords(userId, workspaceId, {
      recordTypeId,
      status,
      search,
      departmentId,
      ownerUserId,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 25,
    });
  }

  @Get('records/:id')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_READ)
  getRecord(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.records.getRecord(userId, workspaceId, id);
  }

  @Post('records')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_CREATE)
  createRecord(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateResourceRecordDto,
  ) {
    return this.records.createRecord(userId, workspaceId, dto);
  }

  @Patch('records/:id')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_UPDATE)
  updateRecord(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: UpdateResourceRecordDto,
  ) {
    return this.records.updateRecord(userId, workspaceId, id, dto);
  }

  @Delete('records/:id')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_DELETE)
  archiveRecord(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.records.archiveRecord(userId, workspaceId, id);
  }

  @Post('records/:id/relationships')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_RELATIONSHIPS_MANAGE)
  addRelationship(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') sourceRecordId: string,
    @Body() dto: CreateRecordRelationshipDto,
  ) {
    return this.records.addRelationship(userId, workspaceId, sourceRecordId, dto);
  }

  @Delete('records/relationships/:relationshipId')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_RELATIONSHIPS_MANAGE)
  removeRelationship(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('relationshipId') relationshipId: string,
  ) {
    return this.records.removeRelationship(userId, workspaceId, relationshipId);
  }

  // ---------------------------------------------------------------------------
  // Bulk Import / Export Endpoints
  // ---------------------------------------------------------------------------

  @Get('resources/bulk/template')
  @RequireModule('records')
  @ApiOperation({ summary: 'Download CSV or XLSX bulk import template' })
  async downloadTemplate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('jobType') jobType: BulkImportJobType = 'RECORDS_IMPORT',
    @Query('format') format: 'csv' | 'xlsx' = 'csv',
    @Query('targetKey') targetKey: string | undefined,
    @Res() res: Response,
  ) {
    const safeFormat: 'csv' | 'xlsx' = format === 'xlsx' ? 'xlsx' : 'csv';
    const out = await this.bulk.generateTemplate(userId, workspaceId, jobType, safeFormat, targetKey);
    res.setHeader('Content-Type', out.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${jobType.toLowerCase()}-template.${out.extension}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(out.buffer);
  }

  @Post('resources/bulk/upload')
  @HttpCode(HttpStatus.CREATED)
  @RequireModule('records')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_FILE_BYTES } }))
  @ApiOperation({ summary: 'Upload CSV/XLSX spreadsheet for guided import preview and validation' })
  uploadBulkFile(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @UploadedFile() file: any,
    @Query('jobType') jobType: BulkImportJobType = 'RECORDS_IMPORT',
    @Query('targetKey') targetKey?: string,
    @Query('idempotencyKey') idempotencyKey?: string,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Upload file under field name "file".' });
    }
    return this.bulk.uploadImportFile(userId, workspaceId, {
      jobType,
      targetKey,
      fileName: file.originalname || 'import.csv',
      mimeType: file.mimetype || 'text/csv',
      buffer: file.buffer,
      idempotencyKey,
    });
  }

  @Post('resources/bulk/:jobId/validate')
  @HttpCode(HttpStatus.OK)
  @RequireModule('records')
  validateBulkJob(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Body() dto: ValidateBulkImportDto,
  ) {
    return this.bulk.validateJob(
      userId,
      workspaceId,
      jobId,
      dto.mapping,
      dto.duplicatePolicy || 'FAIL',
      Boolean(dto.rollbackOnFailure),
    );
  }

  @Post('resources/bulk/:jobId/execute')
  @HttpCode(HttpStatus.OK)
  @RequireModule('records')
  executeBulkJob(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
    @Body() dto: ExecuteBulkImportDto,
  ) {
    return this.bulk.executeJob(userId, workspaceId, jobId, dto.executeImmediately !== false);
  }

  @Post('resources/bulk/:jobId/rollback')
  @HttpCode(HttpStatus.OK)
  @RequireModule('records')
  rollbackBulkJob(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
  ) {
    return this.bulk.rollbackJob(userId, workspaceId, jobId);
  }

  @Get('resources/bulk/jobs')
  @RequireModule('records')
  listBulkJobs(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.bulk.listJobs(userId, workspaceId);
  }

  @Get('resources/bulk/jobs/:jobId')
  @RequireModule('records')
  getBulkJob(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('jobId') jobId: string,
  ) {
    return this.bulk.getJob(userId, workspaceId, jobId);
  }

  @Get('records/export/:recordTypeId')
  @RequireModule('records')
  @RequirePermissions(PermissionKey.RECORDS_EXPORT)
  @ApiOperation({ summary: 'Export permitted records and viewable fields to CSV or XLSX' })
  async exportRecords(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('recordTypeId') recordTypeId: string,
    @Query('format') format: 'csv' | 'xlsx' = 'csv',
    @Res() res: Response,
  ) {
    const safeFormat: 'csv' | 'xlsx' = format === 'xlsx' ? 'xlsx' : 'csv';
    const out = await this.bulk.exportRecords(userId, workspaceId, recordTypeId, safeFormat);
    res.setHeader('Content-Type', out.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="records-export.${out.extension}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(out.buffer);
  }
}
