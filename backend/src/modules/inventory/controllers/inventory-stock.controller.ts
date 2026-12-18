import { ScanResolverService } from '../scan/scan-resolver.service';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RequireModule } from '../../rbac/decorators/require-module.decorator';
import { RequirePermissions } from '../../rbac/decorators/require-permissions.decorator';
import { ModuleGuard } from '../../rbac/guards/module.guard';
import { PermissionGuard } from '../../rbac/guards/permission.guard';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { ResourceConfigService } from '../../resources/services/resource-config.service';
import {
  CancelTransferDto,
  CreateReservationDto,
  CreateTransferDto,
  MovementQueryDto,
  OpeningStockDto,
  ReleaseReservationDto,
  ReverseTransactionDto,
  StockAdjustmentDto,
  StockConditionChangeDto,
  StockIssueDto,
  StockQueryDto,
  StockReceiptDto,
  StockReturnDto,
  TransferMovementDto,
} from '../dto/stock.dto';
import { InventoryReservationsService } from '../stock/inventory-reservations.service';
import { InventoryStockReadService } from '../stock/inventory-stock-read.service';
import { InventoryStockService } from '../stock/inventory-stock.service';
import { InventoryTransfersService } from '../stock/inventory-transfers.service';
import { ReplenishmentService } from '../stock/replenishment.service';

/**
 * Inventory Core Engine API (Master Prompt 02). Every command is an explicit business operation
 * with an idempotency key; there is deliberately no endpoint that sets a quantity directly.
 * Guards are the first gate; services re-check permission, module/feature state, location
 * access and cost visibility (and re-check again inside the posting transaction).
 */
@ApiTags('Inventory Stock Ledger')
@Controller('workspaces/:workspaceId/inventory')
@UseGuards(JwtAuthGuard, PermissionGuard, ModuleGuard)
@RequireModule('inventory')
@ApiBearerAuth('JWT-Auth')
export class InventoryStockController {
  constructor(
    private readonly stock: InventoryStockService,
    private readonly read: InventoryStockReadService,
    private readonly reservations: InventoryReservationsService,
    private readonly transfers: InventoryTransfersService,
    private readonly config: ResourceConfigService,
    private readonly replenishment: ReplenishmentService,
    private readonly scan: ScanResolverService,
  ) {}

  // ---------------------------------------------------------------- reads
  @Get('stock/overview')
  @RequirePermissions(PermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Inventory command center metrics for authorized locations' })
  overview(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Query('locationId') locationId?: string) {
    return this.read.overview(userId, ws, locationId || undefined);
  }

  @Get('stock')
  @RequirePermissions(PermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Stock directory: physical, reserved, available and restricted stock per item and location' })
  listStock(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Query() q: StockQueryDto) {
    return this.read.listStock(userId, ws, q);
  }

  @Get('stock/items/:itemId')
  @RequirePermissions(PermissionKey.INVENTORY_STOCK_READ)
  itemStock(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Param('itemId', ParseUUIDPipe) itemId: string) {
    return this.read.itemStock(userId, ws, itemId);
  }

  @Get('stock/movements')
  @RequirePermissions(PermissionKey.INVENTORY_LEDGER_READ)
  @ApiOperation({ summary: 'Immutable movement ledger (newest first, cursor paginated)' })
  movements(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Query() q: MovementQueryDto) {
    return this.read.listMovements(userId, ws, q);
  }

  @Get('stock/transactions/:id')
  @RequirePermissions(PermissionKey.INVENTORY_LEDGER_READ)
  transaction(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.read.getTransaction(userId, ws, id);
  }

  @Get('stock/valuation')
  @RequirePermissions(PermissionKey.INVENTORY_COSTS_READ)
  valuation(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string) {
    return this.read.valuation(userId, ws);
  }

  @Get('stock/wastage')
  @RequirePermissions(PermissionKey.INVENTORY_LEDGER_READ)
  wastage(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.read.wastage(userId, ws, from, to);
  }

  @Get('stock/history')
  @RequirePermissions(PermissionKey.INVENTORY_LEDGER_READ)
  @ApiOperation({ summary: 'Balances known at the end of a past date, rebuilt from the ledger' })
  history(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') ws: string,
    @Query('asOf') asOf: string,
    @Query('itemId') itemId?: string,
    @Query('locationId') locationId?: string,
  ) {
    return this.read.historical(userId, ws, asOf, itemId || undefined, locationId || undefined);
  }

  @Get('stock/reconciliation')
  @RequirePermissions(PermissionKey.INVENTORY_RECONCILE)
  @ApiOperation({ summary: 'Read-only integrity check of ledger, balances, reservations, transit and valuation' })
  reconciliation(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string) {
    return this.read.reconcile(userId, ws);
  }

  @Get('scan/resolve')
  @RequirePermissions(PermissionKey.INVENTORY_READ)
  @ApiOperation({ summary: 'Resolve a scanned or typed code inside this workspace (never posts stock, never opens URLs)' })
  resolveScan(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') ws: string,
    @Query('code') code?: string,
    @Query('context') context?: string,
  ) {
    return this.scan.resolve(userId, ws, code, context);
  }

  @Get('stock/replenishment')
  @RequirePermissions(PermissionKey.INVENTORY_STOCK_READ)
  @ApiOperation({ summary: 'Deterministic shortage and replenishment suggestions (read-only, no AI)' })
  replenishmentPlan(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') ws: string,
    @Query('locationId') locationId?: string,
    @Query('itemId') itemId?: string,
    @Query('onlyShortages') onlyShortages?: string,
  ) {
    return this.replenishment.plan(userId, ws, { locationId: locationId || undefined, itemId: itemId || undefined, onlyShortages: onlyShortages === 'true' });
  }

  @Get('stock/feature-impact/:featureKey')
  @RequirePermissions(PermissionKey.RESOURCES_SETTINGS_MANAGE)
  @ApiOperation({ summary: 'Preview whether an inventory stock feature can be switched off safely' })
  featureImpact(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Param('featureKey') featureKey: string) {
    return this.config.previewInventoryFeatureDisable(userId, ws, featureKey);
  }

  // ------------------------------------------------------------- commands
  @Post('stock/opening')
  @RequirePermissions(PermissionKey.INVENTORY_OPENING_POST)
  @ApiOperation({ summary: 'Post the one-time opening balance of items at a location' })
  opening(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Body() dto: OpeningStockDto) {
    return this.stock.postOpening(userId, ws, dto);
  }

  @Post('stock/receipts')
  @RequirePermissions(PermissionKey.INVENTORY_RECEIVE)
  receipt(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Body() dto: StockReceiptDto) {
    return this.stock.postReceipt(userId, ws, dto);
  }

  @Post('stock/issues')
  @RequirePermissions(PermissionKey.INVENTORY_ISSUE)
  issue(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Body() dto: StockIssueDto) {
    return this.stock.postIssue(userId, ws, dto);
  }

  @Post('stock/adjustments')
  @RequirePermissions(PermissionKey.INVENTORY_ADJUST)
  adjustment(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Body() dto: StockAdjustmentDto) {
    return this.stock.postAdjustment(userId, ws, dto);
  }

  @Post('stock/condition-changes')
  @ApiOperation({ summary: 'Move stock between usable, pending inspection, quarantined and damaged states' })
  conditionChange(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Body() dto: StockConditionChangeDto) {
    // Permission depends on direction (release needs inventory.stock.release); enforced in the service.
    return this.stock.postConditionChange(userId, ws, dto);
  }

  @Post('stock/returns')
  @RequirePermissions(PermissionKey.INVENTORY_RETURNS_POST)
  returns(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Body() dto: StockReturnDto) {
    return this.stock.postReturn(userId, ws, dto);
  }

  @Post('stock/transactions/:id/reverse')
  @RequirePermissions(PermissionKey.INVENTORY_REVERSE)
  reverse(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') ws: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReverseTransactionDto,
  ) {
    return this.stock.reverseTransaction(userId, ws, id, dto);
  }

  // --------------------------------------------------------- reservations
  @Get('reservations')
  @RequirePermissions(PermissionKey.INVENTORY_STOCK_READ)
  listReservations(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') ws: string,
    @Query('itemId') itemId?: string,
    @Query('locationId') locationId?: string,
    @Query('status') status?: string,
  ) {
    return this.read.listReservations(userId, ws, { itemId, locationId, status });
  }

  @Get('reservations/:id')
  @RequirePermissions(PermissionKey.INVENTORY_STOCK_READ)
  getReservation(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.read.getReservation(userId, ws, id);
  }

  @Post('reservations')
  @RequirePermissions(PermissionKey.INVENTORY_RESERVATIONS_MANAGE)
  createReservation(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Body() dto: CreateReservationDto) {
    return this.reservations.create(userId, ws, dto);
  }

  @Post('reservations/:id/release')
  @RequirePermissions(PermissionKey.INVENTORY_RESERVATIONS_MANAGE)
  @HttpCode(HttpStatus.OK)
  releaseReservation(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') ws: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReleaseReservationDto,
  ) {
    return this.reservations.release(userId, ws, id, dto);
  }

  // ------------------------------------------------------------ transfers
  @Get('transfers')
  @RequirePermissions(PermissionKey.INVENTORY_STOCK_READ)
  listTransfers(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') ws: string,
    @Query('status') status?: string,
    @Query('locationId') locationId?: string,
  ) {
    return this.read.listTransfers(userId, ws, { status, locationId });
  }

  @Get('transfers/:id')
  getTransfer(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string) {
    // Visible to stock readers and to transfer dispatchers/receivers at either end (checked in the service).
    return this.read.getTransfer(userId, ws, id);
  }

  @Post('transfers')
  @RequirePermissions(PermissionKey.INVENTORY_TRANSFERS_CREATE)
  createTransfer(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Body() dto: CreateTransferDto) {
    return this.transfers.create(userId, ws, dto);
  }

  @Post('transfers/:id/dispatch')
  @RequirePermissions(PermissionKey.INVENTORY_TRANSFERS_DISPATCH)
  @HttpCode(HttpStatus.OK)
  dispatch(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TransferMovementDto) {
    return this.transfers.dispatch(userId, ws, id, dto);
  }

  @Post('transfers/:id/receive')
  @RequirePermissions(PermissionKey.INVENTORY_TRANSFERS_RECEIVE)
  @HttpCode(HttpStatus.OK)
  receive(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TransferMovementDto) {
    return this.transfers.receive(userId, ws, id, dto);
  }

  @Post('transfers/:id/return-to-source')
  @RequirePermissions(PermissionKey.INVENTORY_TRANSFERS_DISPATCH)
  @HttpCode(HttpStatus.OK)
  returnToSource(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TransferMovementDto) {
    return this.transfers.returnToSource(userId, ws, id, dto);
  }

  @Post('transfers/:id/cancel')
  @RequirePermissions(PermissionKey.INVENTORY_TRANSFERS_CREATE)
  @HttpCode(HttpStatus.OK)
  cancelTransfer(@CurrentUser('id') userId: string, @Param('workspaceId') ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelTransferDto) {
    return this.transfers.cancel(userId, ws, id, dto);
  }
}
