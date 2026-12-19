import { HttpException } from '@nestjs/common';

/**
 * Machine-readable inventory error codes (Master Prompt 02, section 33.4).
 * Rendered by the global HttpExceptionFilter with the repository's standard problem shape.
 */
export type InventoryErrorCode =
  | 'INVENTORY_DISABLED'
  | 'FEATURE_NOT_AVAILABLE'
  | 'INSUFFICIENT_AVAILABLE_STOCK'
  | 'RESERVATION_CONFLICT'
  | 'RESERVATION_EXPIRED'
  | 'RESERVATION_NOT_FOUND'
  | 'INVALID_STOCK_LOCATION'
  | 'INVALID_UNIT_CONVERSION'
  | 'INVALID_QUANTITY'
  | 'INVALID_ITEM'
  | 'TRACKING_NOT_AVAILABLE'
  | 'TRANSFER_ALREADY_RECEIVED'
  | 'INVALID_TRANSFER_STATE'
  | 'TRANSFER_NOT_FOUND'
  | 'DUPLICATE_IDEMPOTENCY_KEY'
  | 'IDEMPOTENCY_KEY_REQUIRED'
  | 'INVENTORY_CONCURRENCY_CONFLICT'
  | 'VALUATION_POLICY_CONFLICT'
  | 'OPENING_BALANCE_EXISTS'
  | 'BACKDATING_NOT_ALLOWED'
  | 'RETURN_EXCEEDS_SOURCE'
  | 'TRANSACTION_NOT_FOUND'
  | 'TRANSACTION_NOT_REVERSIBLE'
  | 'ALREADY_REVERSED'
  | 'LOCATION_ACCESS_DENIED'
  | 'INVALID_STOCK_STATE'
  | 'ZERO_COST_NOT_CONFIRMED'
  | 'BASE_UNIT_LOCKED'
  | 'COMMAND_IN_PROGRESS'
  | 'REQUIREMENT_BELOW_FULFILLED'
  | 'RECIPE_NOT_ACTIVE';

export class InventoryError extends HttpException {
  constructor(
    status: number,
    public readonly code: InventoryErrorCode,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    // Structured details travel under `stock` (allow-listed by the global HttpExceptionFilter).
    super(Object.keys(details).length ? { code, message, stock: details } : { code, message }, status);
  }
}
