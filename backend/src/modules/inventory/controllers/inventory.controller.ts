import {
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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RequireModule } from '../../rbac/decorators/require-module.decorator';
import { RequirePermissions } from '../../rbac/decorators/require-permissions.decorator';
import { ModuleGuard } from '../../rbac/guards/module.guard';
import { PermissionGuard } from '../../rbac/guards/permission.guard';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { ResourceBulkService } from '../../resources/services/resource-bulk.service';
import {
  ConvertUomQueryDto,
  CreateInventoryCategoryDto,
  CreateInventoryItemDto,
  CreateResourceLocationDto,
  CreateUomDto,
  GenerateVariantsDto,
  UpdateInventoryCategoryDto,
  UpdateInventoryItemDto,
  UpdateResourceLocationDto,
  UpsertItemIdentifierDto,
  UpsertItemLocationConfigDto,
  UpsertUomConversionDto,
} from '../dto/inventory.dto';
import { InventoryCatalogService } from '../services/inventory-catalog.service';
import { InventoryCategoriesService } from '../services/inventory-categories.service';
import { InventoryUomsService } from '../services/inventory-uoms.service';
import { ResourceLocationsService } from '../services/resource-locations.service';

@ApiTags('Inventory Master Data & Locations')
@Controller('workspaces/:workspaceId/inventory')
@UseGuards(JwtAuthGuard, PermissionGuard, ModuleGuard)
@RequireModule('inventory')
@ApiBearerAuth('JWT-Auth')
export class InventoryController {
  constructor(
    private readonly catalog: InventoryCatalogService,
    private readonly categories: InventoryCategoriesService,
    private readonly uoms: InventoryUomsService,
    private readonly locations: ResourceLocationsService,
    private readonly bulk: ResourceBulkService,
  ) {}

  // ---------------------------------------------------------------------------
  // Categories
  // ---------------------------------------------------------------------------

  @Get('categories')
  @RequirePermissions(PermissionKey.INVENTORY_READ)
  @ApiOperation({ summary: 'List nested inventory categories' })
  listCategories(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.categories.listTree(userId, workspaceId, includeArchived === 'true');
  }

  @Post('categories')
  @RequirePermissions(PermissionKey.INVENTORY_CATEGORIES_MANAGE)
  createCategory(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateInventoryCategoryDto,
  ) {
    return this.categories.createCategory(userId, workspaceId, dto);
  }

  @Patch('categories/:id')
  @RequirePermissions(PermissionKey.INVENTORY_CATEGORIES_MANAGE)
  updateCategory(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: UpdateInventoryCategoryDto,
  ) {
    return this.categories.updateCategory(userId, workspaceId, id, dto);
  }

  @Post('categories/:id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PermissionKey.INVENTORY_CATEGORIES_MANAGE)
  archiveCategory(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() body: { reassignToCategoryId?: string },
  ) {
    return this.categories.archiveCategory(userId, workspaceId, id, body?.reassignToCategoryId);
  }

  // ---------------------------------------------------------------------------
  // Units of Measure & Exact Decimal Conversions
  // ---------------------------------------------------------------------------

  @Get('uoms')
  @RequirePermissions(PermissionKey.INVENTORY_READ)
  listUoms(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.uoms.listUoms(userId, workspaceId);
  }

  @Post('uoms')
  @RequirePermissions(PermissionKey.INVENTORY_UOMS_MANAGE)
  createUom(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateUomDto,
  ) {
    return this.uoms.createUom(userId, workspaceId, dto);
  }

  @Post('uoms/conversions')
  @RequirePermissions(PermissionKey.INVENTORY_UOMS_MANAGE)
  upsertConversion(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertUomConversionDto,
  ) {
    return this.uoms.upsertConversion(userId, workspaceId, dto);
  }

  @Post('uoms/convert')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PermissionKey.INVENTORY_READ)
  convertQuantity(@Param('workspaceId') workspaceId: string, @Body() dto: ConvertUomQueryDto) {
    return this.uoms.convertQuantity(workspaceId, dto);
  }

  @Delete('uoms/:id')
  @RequirePermissions(PermissionKey.INVENTORY_UOMS_MANAGE)
  archiveUom(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.uoms.archiveUom(userId, workspaceId, id);
  }

  // ---------------------------------------------------------------------------
  // Catalog Items, Product Variants & Workspace Identifiers
  // ---------------------------------------------------------------------------

  @Get('items/export')
  @RequirePermissions(PermissionKey.INVENTORY_EXPORT)
  @ApiOperation({ summary: 'Export inventory catalog to sanitized CSV or XLSX' })
  async exportItems(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('format') format: 'csv' | 'xlsx' = 'csv',
    @Res() res: Response,
  ) {
    const safeFormat: 'csv' | 'xlsx' = format === 'xlsx' ? 'xlsx' : 'csv';
    const out = await this.bulk.exportInventoryItems(userId, workspaceId, safeFormat);
    res.setHeader('Content-Type', out.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="inventory-catalog.${out.extension}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(out.buffer);
  }

  @Get('identifiers/lookup')
  @RequirePermissions(PermissionKey.INVENTORY_READ)
  @ApiOperation({ summary: 'Lookup item or variant within workspace by SKU, barcode, or code' })
  lookupIdentifier(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('code') code: string,
  ) {
    return this.catalog.lookupByIdentifier(userId, workspaceId, code);
  }

  @Get('items')
  @RequirePermissions(PermissionKey.INVENTORY_READ)
  listItems(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('search') search?: string,
    @Query('categoryId') categoryId?: string,
    @Query('classification') classification?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.catalog.listItems(userId, workspaceId, {
      search,
      categoryId,
      classification,
      status,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 25,
    });
  }

  @Get('items/:id')
  @RequirePermissions(PermissionKey.INVENTORY_READ)
  getItem(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.catalog.getItem(userId, workspaceId, id);
  }

  @Post('items')
  @RequirePermissions(PermissionKey.INVENTORY_ITEMS_CREATE)
  createItem(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateInventoryItemDto,
  ) {
    return this.catalog.createItem(userId, workspaceId, dto);
  }

  @Patch('items/:id')
  @RequirePermissions(PermissionKey.INVENTORY_ITEMS_UPDATE)
  updateItem(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: UpdateInventoryItemDto,
  ) {
    return this.catalog.updateItem(userId, workspaceId, id, dto);
  }

  @Delete('items/:id')
  @RequirePermissions(PermissionKey.INVENTORY_ITEMS_ARCHIVE)
  archiveItem(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.catalog.archiveItem(userId, workspaceId, id);
  }

  @Post('items/:id/variants/generate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PermissionKey.INVENTORY_VARIANTS_MANAGE)
  generateVariants(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') itemId: string,
    @Body() dto: GenerateVariantsDto,
  ) {
    return this.catalog.generateVariants(userId, workspaceId, itemId, dto);
  }

  @Post('items/:id/identifiers')
  @RequirePermissions(PermissionKey.INVENTORY_ITEMS_UPDATE)
  upsertIdentifier(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') itemId: string,
    @Body() dto: UpsertItemIdentifierDto,
  ) {
    return this.catalog.upsertIdentifier(userId, workspaceId, itemId, dto);
  }

  @Delete('identifiers/:identifierId')
  @RequirePermissions(PermissionKey.INVENTORY_ITEMS_UPDATE)
  deactivateIdentifier(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('identifierId') identifierId: string,
  ) {
    return this.catalog.deactivateIdentifier(userId, workspaceId, identifierId);
  }

  @Get('items/:id/qr-payload')
  @RequirePermissions(PermissionKey.INVENTORY_READ)
  getQrPayload(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') itemId: string,
    @Query('variantId') variantId?: string,
  ) {
    return this.catalog.buildQrPayload(userId, workspaceId, itemId, variantId);
  }

  @Put('items/:id/locations')
  @RequirePermissions(PermissionKey.INVENTORY_LOCATIONS_MANAGE)
  upsertItemLocationConfig(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') itemId: string,
    @Body() dto: UpsertItemLocationConfigDto,
  ) {
    return this.locations.upsertItemLocationConfig(userId, workspaceId, itemId, dto);
  }

  // ---------------------------------------------------------------------------
  // Warehouses, Branches, Zones & Bin Hierarchies
  // ---------------------------------------------------------------------------

  @Get('locations')
  @RequirePermissions(PermissionKey.INVENTORY_LOCATIONS_READ)
  listLocations(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.locations.listLocationsTree(userId, workspaceId, includeArchived === 'true');
  }

  @Get('locations/:id')
  @RequirePermissions(PermissionKey.INVENTORY_LOCATIONS_READ)
  getLocation(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.locations.getLocation(userId, workspaceId, id);
  }

  @Post('locations')
  @RequirePermissions(PermissionKey.INVENTORY_LOCATIONS_MANAGE)
  createLocation(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateResourceLocationDto,
  ) {
    return this.locations.createLocation(userId, workspaceId, dto);
  }

  @Patch('locations/:id')
  @RequirePermissions(PermissionKey.INVENTORY_LOCATIONS_MANAGE)
  updateLocation(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: UpdateResourceLocationDto,
  ) {
    return this.locations.updateLocation(userId, workspaceId, id, dto);
  }

  @Delete('locations/:id')
  @RequirePermissions(PermissionKey.INVENTORY_LOCATIONS_MANAGE)
  archiveLocation(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.locations.archiveLocation(userId, workspaceId, id);
  }
}
