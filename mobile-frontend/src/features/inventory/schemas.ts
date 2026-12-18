/**
 * Response shapes for the Master Prompt 05 inventory endpoints. Quantities and amounts stay decimal
 * strings exactly as the server sends them; the app never does arithmetic on them.
 */

import {z} from 'zod';

const Dec = z.string();

export const ScanCandidateSchema = z.object({
  kind: z.enum(['ITEM', 'VARIANT', 'LOCATION', 'MATERIAL_REQUEST', 'TRANSFER', 'STOCK_TRANSACTION', 'RESERVATION']),
  id: z.string(),
  itemId: z.string().optional(),
  variantId: z.string().nullable().optional(),
  name: z.string(),
  code: z.string(),
  status: z.string(),
  matchedBy: z.string(),
  restrictions: z.array(z.string()),
  availability: z
    .object({
      available: Dec,
      physical: Dec,
      uom: z.string(),
      locations: z.array(z.object({locationId: z.string(), name: z.string(), available: Dec})),
    })
    .nullable()
    .optional(),
  actions: z.array(z.string()),
});
export type ScanCandidate = z.infer<typeof ScanCandidateSchema>;

export const SCAN_CONTEXTS = ['IDENTIFY', 'RECEIVE', 'ISSUE', 'COUNT', 'MATERIAL_REQUEST', 'LOCATION_SELECT'] as const;
export type ScanContext = (typeof SCAN_CONTEXTS)[number];

export const ScanResultSchema = z.object({
  status: z.enum(['RESOLVED', 'AMBIGUOUS', 'UNKNOWN', 'INVALID', 'EXTERNAL_URL']),
  context: z.enum(SCAN_CONTEXTS),
  candidates: z.array(ScanCandidateSchema),
  reason: z.string().optional(),
  host: z.string().nullable().optional(),
  resolvedAt: z.string(),
});
export type ScanResult = z.infer<typeof ScanResultSchema>;

export const OfflineCapabilitiesSchema = z.object({
  policyVersion: z.number(),
  supportedSchemaVersions: z.array(z.number()),
  maxBatchSize: z.number(),
  offlineAccessMaxHours: z.number(),
  serverTime: z.string(),
  operations: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      category: z.enum(['CACHED_READ', 'LOCAL_DRAFT', 'QUEUED_COMMAND', 'ONLINE_ONLY']),
      implemented: z.boolean(),
      allowed: z.boolean(),
      note: z.string().optional(),
    }),
  ),
});
export type OfflineCapabilities = z.infer<typeof OfflineCapabilitiesSchema>;

export const SyncResultSchema = z.object({
  clientCommandId: z.string(),
  commandType: z.string(),
  state: z.enum(['ACCEPTED', 'CONFLICT', 'REJECTED', 'BLOCKED', 'RETRY_LATER']),
  outcomeCode: z.string().nullable(),
  message: z.string().nullable(),
  replay: z.boolean(),
  retryable: z.boolean(),
  result: z
    .object({
      type: z.string(),
      id: z.string(),
      reference: z.string().nullable().optional(),
      status: z.string().nullable().optional(),
      approvalState: z.string().nullable().optional(),
    })
    .nullable(),
});
export type SyncResult = z.infer<typeof SyncResultSchema>;
export const SyncBatchResultSchema = z.object({results: z.array(SyncResultSchema), summary: z.record(z.number())});

export const MaterialRequestRowSchema = z.object({
  id: z.string(),
  reference: z.string(),
  status: z.string(),
  approvalState: z.string(),
  requesterId: z.string(),
  taskId: z.string().nullable(),
  priority: z.string(),
  sourceLocationId: z.string(),
  lineCount: z.number(),
  linesAwaitingIssue: z.number(),
  linesUnreconciled: z.number(),
  createdAt: z.string(),
});
export type MaterialRequestRow = z.infer<typeof MaterialRequestRowSchema>;
export const MaterialRequestListSchema = z.object({items: z.array(MaterialRequestRowSchema)});

export const MaterialRequestLineSchema = z.object({
  id: z.string(),
  lineNo: z.number(),
  item: z.object({id: z.string(), name: z.string().optional(), itemCode: z.string().optional(), baseUom: z.string().optional()}),
  requested: Dec,
  approved: Dec.nullable(),
  issued: Dec,
  pendingHandover: Dec,
  acknowledged: Dec,
  consumed: Dec,
  wasted: Dec,
  returned: Dec,
  inCustody: Dec,
  unreconciled: Dec,
});
export type MaterialRequestLine = z.infer<typeof MaterialRequestLineSchema>;

export const MaterialRequestDetailSchema = z.object({
  id: z.string(),
  reference: z.string(),
  status: z.string(),
  approvalState: z.string(),
  accountingModel: z.enum(['CUSTODY', 'DIRECT']),
  requesterId: z.string(),
  reason: z.string().nullable(),
  version: z.number(),
  lines: z.array(MaterialRequestLineSchema),
});
export type MaterialRequestDetail = z.infer<typeof MaterialRequestDetailSchema>;

export const LocationListSchema = z.array(
  z.object({id: z.string(), name: z.string(), code: z.string(), isStockHolding: z.boolean(), status: z.string().optional()}),
);
export const ItemSearchSchema = z.object({
  items: z.array(z.object({id: z.string(), name: z.string(), itemCode: z.string(), status: z.string().optional()})),
});
