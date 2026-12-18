/**
 * Inventory stock shapes (inventory-stock-read.service.ts). Quantities and money are decimal STRINGS from
 * the server and are displayed as given: the app never adds up stock or values (B7/B31).
 * Cost fields only exist when the server decided the viewer may see costs.
 */
import {z} from 'zod';

const Dec = z.string();
const nDec = z.string().nullable().optional();

export const StockOverviewSchema = z.object({
  scope: z.string(),
  itemsInStock: z.number(),
  outOfStockPositions: z.number(),
  lowStockPositions: z.number(),
  restrictedPositions: z.number(),
  reservedPositions: z.number(),
  transfersInTransit: z.number(),
  openReservations: z.number(),
  staleReservations: z.number(),
  activity: z.array(z.object({day: z.string(), transactionType: z.string(), count: z.number()})).default([]),
  ownedValueByCurrency: z.record(z.string()).optional(),
});
export type StockOverview = z.infer<typeof StockOverviewSchema>;

export const StockRowSchema = z.object({
  item: z.object({id: z.string(), name: z.string(), itemCode: z.string(), baseUom: z.string().nullable().optional()}),
  variant: z.object({id: z.string(), name: z.string()}).nullable().optional(),
  location: z.object({id: z.string(), name: z.string(), code: z.string().nullable().optional()}),
  physical: Dec,
  usable: Dec.optional(),
  reserved: Dec,
  available: Dec,
  pendingInspection: nDec,
  quarantined: nDec,
  damaged: nDec,
  incomingInTransit: nDec,
  reorderPoint: nDec,
  status: z.string(),
  lastMovementAt: z.string().nullable().optional(),
  averageUnitCost: nDec,
  estimatedValue: nDec,
  currency: z.string().nullable().optional(),
});
export type StockRow = z.infer<typeof StockRowSchema>;

export const StockPageSchema = z.object({page: z.number(), pageSize: z.number(), total: z.number(), quantitiesAre: z.string().optional(), items: z.array(StockRowSchema)});
export type StockPage = z.infer<typeof StockPageSchema>;

export const MovementSchema = z.object({
  id: z.string(),
  transactionId: z.string(),
  reference: z.string().nullable().optional(),
  transactionType: z.string(),
  movementType: z.string(),
  postedAt: z.string(),
  item: z.object({id: z.string(), name: z.string(), itemCode: z.string(), baseUom: z.string().nullable().optional()}),
  location: z.object({id: z.string(), name: z.string()}),
  stockState: z.string(),
  quantity: Dec,
  enteredQuantity: nDec,
  enteredUom: z.string().nullable().optional(),
  actor: z.object({id: z.string().nullable(), name: z.string().nullable()}).optional(),
  reasonCode: z.string().nullable().optional(),
  isReversal: z.boolean().optional(),
  extendedCost: nDec,
  currency: z.string().nullable().optional(),
});
export type Movement = z.infer<typeof MovementSchema>;
export const MovementPageSchema = z.object({items: z.array(MovementSchema), nextCursor: z.string().nullable().optional()});
export type MovementPage = z.infer<typeof MovementPageSchema>;

export const ReservationSchema = z.object({id: z.string(), status: z.string()}).passthrough();

export const ItemStockSchema = z.object({
  item: z.object({id: z.string(), name: z.string(), itemCode: z.string(), trackingMode: z.string().nullable().optional(), baseUom: z.object({code: z.string(), name: z.string()}).nullable().optional()}),
  totals: z.object({physical: Dec, available: Dec, reserved: Dec, inTransit: Dec}),
  locations: z.array(StockRowSchema),
  reservations: z.array(ReservationSchema).default([]),
  recentMovements: z.array(MovementSchema).default([]),
});
export type ItemStock = z.infer<typeof ItemStockSchema>;

/** Posting answer: the server's transaction reference (shape varies by command; only these are read). */
export const PostingResultSchema = z.object({id: z.string().optional(), reference: z.string().nullable().optional(), idempotentReplay: z.boolean().optional()}).passthrough();
