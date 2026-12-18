import { apiClient, apiDownloadBlob, apiUploadWithProgress } from './client';

export type ResourceModuleKey = 'records' | 'inventory' | 'assets' | 'procurement';
export type ResourcePresetKey = 'SIMPLE' | 'PROFESSIONAL' | 'ENTERPRISE';
export type IndustryTemplateKey =
  | 'GENERAL'
  | 'RETAIL'
  | 'WAREHOUSE'
  | 'CONSTRUCTION'
  | 'FIELD_SERVICE'
  | 'RESTAURANT'
  | 'FACILITY'
  | 'CLINIC_PHARMACY'
  | 'MANUFACTURING'
  | 'SERVICES';

export type EffectiveAvailabilityState =
  | 'AVAILABLE'
  | 'DISABLED_BY_WORKSPACE'
  | 'DISABLED_BY_DEPENDENCY'
  | 'BLOCKED_BY_PLAN'
  | 'BLOCKED_BY_PERMISSION'
  | 'NOT_YET_AVAILABLE'
  | 'WORKSPACE_ARCHIVED';

export interface TerminologyEntry {
  singular: string;
  plural: string;
}

export interface ResourceFeatureSnapshot {
  key: string;
  name: string;
  description: string;
  activatable: boolean;
  dependsOn: string[];
  workspaceEnabled: boolean;
  availabilityState: EffectiveAvailabilityState;
  plannedPhase?: string;
}

export interface ResourceModuleSnapshot {
  key: ResourceModuleKey;
  name: string;
  description: string;
  activatable: boolean;
  plannedPhase?: string;
  dependsOn: ResourceModuleKey[];
  workspaceStatus: string;
  availabilityState: EffectiveAvailabilityState;
  presetKey: string | null;
  version: number;
  enabledFeatures: string[];
  terminology: Record<string, TerminologyEntry>;
  settings: Record<string, any>;
  features: ResourceFeatureSnapshot[];
}

export interface ResourcePresetMeta {
  key: ResourcePresetKey;
  name: string;
  description: string;
  recommendedFor: string;
  enabledFeatures: string[];
  settings: {
    uiComplexity: 'SIMPLE' | 'STANDARD' | 'ENTERPRISE';
    autoGenerateCodes: boolean;
    requireCategoryForItems: boolean;
    enforceUniqueItemNames: boolean;
    defaultCurrencyFallbackToWorkspace: boolean;
  };
}

export interface ResourceIndustryMeta {
  key: IndustryTemplateKey;
  label: string;
  terminology: Record<string, TerminologyEntry>;
  starterRecordTypes: Array<{
    key: string;
    singularName: string;
    pluralName: string;
    codePrefix: string;
    icon: string;
    color: string;
    enableHierarchy?: boolean;
  }>;
  starterCategories: Array<{ name: string; slug: string; code: string }>;
  defaultLocationType: string;
  defaultLocationName: string;
}

export interface ResourceQuotaInfo {
  limit: number | null;
  used: number;
  remaining?: number | null;
}

export interface ResourceOnboardingState {
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  currentStep: number;
  completedSteps: number[];
  selectedModules: string[];
  industryTemplate: IndustryTemplateKey | string;
  presetKey: ResourcePresetKey | string;
  draftPayload: Record<string, any>;
  version: number;
  completedAt: string | null;
}

export interface ResourceModulesOverview {
  workspaceId: string;
  planCode: string;
  subscriptionAccess: string;
  terminology: Record<string, TerminologyEntry>;
  modules: ResourceModuleSnapshot[];
  presets: ResourcePresetMeta[];
  industries: ResourceIndustryMeta[];
  quotas: Record<string, ResourceQuotaInfo>;
  onboarding: ResourceOnboardingState;
}

export interface ResourceFieldOption {
  key: string;
  label: string;
  color?: string;
  isActive?: boolean;
}

export interface ResourceFieldDefinition {
  id: string;
  workspaceId: string;
  scopeKind: 'RECORD_TYPE' | 'INVENTORY_ITEM' | 'INVENTORY_VARIANT';
  recordTypeId: string | null;
  key: string;
  label: string;
  description?: string | null;
  placeholder?: string | null;
  fieldType: string;
  configJson?: string | null;
  optionsJson?: string | null;
  defaultValue?: string | null;
  isRequired: boolean;
  isUnique: boolean;
  isFilterable: boolean;
  isSearchable: boolean;
  includeInExports: boolean;
  viewRoleKeys?: string | null;
  editRoleKeys?: string | null;
  sortOrder: number;
  version: number;
  archivedAt?: string | null;
  populatedCount?: number;
}

export interface ResourceRecordType {
  id: string;
  workspaceId: string;
  key: string;
  singularName: string;
  pluralName: string;
  description?: string | null;
  icon: string;
  color: string;
  codePrefix: string;
  enableHierarchy: boolean;
  allowDuplicateNames: boolean;
  showInNavigation: boolean;
  status: 'ACTIVE' | 'ARCHIVED';
  isSystemPreset: boolean;
  version: number;
  fields?: ResourceFieldDefinition[];
  _count?: { records: number; fields: number };
}

export interface ResourceRecordFieldValue {
  id: string;
  fieldDefinitionId: string;
  fieldKey: string;
  label?: string;
  fieldType: string;
  rawValue?: string | null;
  typedValue?: unknown;
  canEdit?: boolean;
  fieldDefinition?: ResourceFieldDefinition;
}

export interface ResourceRecordRelationship {
  id: string;
  relationshipType: string;
  cardinalityMode: 'ONE_TO_ONE' | 'ONE_TO_MANY' | 'MANY_TO_MANY';
  isHierarchical: boolean;
  sourceRecordId: string;
  targetRecordId: string;
  notes?: string | null;
  sourceRecord?: { id: string; recordNumber: string; title: string; recordTypeId: string; status: string };
  targetRecord?: { id: string; recordNumber: string; title: string; recordTypeId: string; status: string };
}

export interface ResourceRecord {
  id: string;
  workspaceId: string;
  recordTypeId: string;
  recordNumber: string;
  title: string;
  summary?: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'INACTIVE' | 'ARCHIVED' | 'MERGED';
  ownerUserId?: string | null;
  departmentId?: string | null;
  locationId?: string | null;
  parentRecordId?: string | null;
  primaryEmail?: string | null;
  primaryPhone?: string | null;
  externalCode?: string | null;
  tagsJson?: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  recordType?: { id: string; key: string; singularName: string; pluralName: string; color: string; icon: string };
  fieldValues?: ResourceRecordFieldValue[];
  parentRecord?: { id: string; recordNumber: string; title: string } | null;
  childRecords?: Array<{ id: string; recordNumber: string; title: string; status: string }>;
  outgoingRelations?: ResourceRecordRelationship[];
  incomingRelations?: ResourceRecordRelationship[];
  location?: { id: string; code: string; name: string; locationType?: string } | null;
  department?: { id: string; name: string } | null;
}

export interface ResourceSavedView {
  id: string;
  workspaceId: string;
  scopeKind: 'RECORDS' | 'INVENTORY_ITEMS' | 'LOCATIONS';
  recordTypeId?: string | null;
  name: string;
  visibility: 'PRIVATE' | 'WORKSPACE' | 'ROLE_SCOPED';
  filtersJson?: string | null;
  columnsJson?: string | null;
  isDefault: boolean;
}

export interface DuplicateGroup {
  matchReason: string;
  matchKey: string;
  candidates: Array<{
    id: string;
    recordNumber: string;
    title: string;
    primaryEmail?: string | null;
    primaryPhone?: string | null;
    externalCode?: string | null;
    createdAt: string;
  }>;
}

export interface InventoryCategory {
  id: string;
  workspaceId: string;
  name: string;
  slug: string;
  code?: string | null;
  description?: string | null;
  parentId?: string | null;
  depth: number;
  defaultClassification?: string | null;
  defaultTrackingMode?: string | null;
  defaultUomId?: string | null;
  defaultUom?: { id: string; code: string; symbol: string; name: string } | null;
  sortOrder: number;
  status: 'ACTIVE' | 'ARCHIVED';
  itemCount?: number;
  childCount?: number;
}

export interface UnitOfMeasure {
  id: string;
  workspaceId: string;
  code: string;
  name: string;
  symbol: string;
  dimension: 'COUNT' | 'WEIGHT' | 'VOLUME' | 'LENGTH' | 'AREA' | 'TIME' | 'PACKAGING';
  isBaseUnit: boolean;
  decimalPrecision: number;
  status: string;
}

export interface UnitConversion {
  id: string;
  workspaceId: string;
  itemId?: string | null;
  fromUomId: string;
  toUomId: string;
  factor: string;
  factorNumeric: number;
  fromUom: { id: string; code: string; name: string; symbol: string; dimension: string };
  toUom: { id: string; code: string; name: string; symbol: string; dimension: string };
  item?: { id: string; itemCode: string; name: string } | null;
}

export interface ItemIdentifier {
  id: string;
  identifierType: 'SKU' | 'BARCODE' | 'QR' | 'INTERNAL_CODE' | 'MANUFACTURER_PART';
  barcodeFormat?: string | null;
  rawValue: string;
  normalizedValue: string;
  isPrimary: boolean;
  status: string;
  variantId?: string | null;
}

export interface InventoryVariant {
  id: string;
  variantCode: string;
  name: string;
  attributeSignature: string;
  attributes?: Record<string, string>;
  attributesJson?: string;
  uomId: string;
  status: string;
  defaultUnitCost?: string | null;
  defaultSellingPrice?: string | null;
  identifiers?: ItemIdentifier[];
}

export interface InventoryItem {
  id: string;
  workspaceId: string;
  itemCode: string;
  name: string;
  description?: string | null;
  classification: 'STOCKABLE' | 'NON_STOCKABLE' | 'SERVICE' | 'CONSUMABLE' | 'ASSET_TYPE';
  trackingMode: 'NONE' | 'BATCH' | 'SERIAL';
  categoryId?: string | null;
  category?: { id: string; name: string; slug: string } | null;
  baseUomId: string;
  baseUom?: { id: string; code: string; symbol: string; name: string; decimalPrecision?: number };
  defaultPurchaseUomId?: string | null;
  defaultIssueUomId?: string | null;
  hasVariants: boolean;
  brand?: string | null;
  manufacturer?: string | null;
  defaultUnitCost?: string | null;
  defaultSellingPrice?: string | null;
  currency: string;
  taxCode?: string | null;
  isTaxable: boolean;
  minStockThreshold?: string | null;
  reorderPoint?: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
  version: number;
  identifiers?: ItemIdentifier[];
  variants?: InventoryVariant[];
  locationConfigs?: Array<{
    id: string;
    locationId: string;
    variantId?: string | null;
    isEnabled: boolean;
    isDefault: boolean;
    preferredBinCode?: string | null;
    minThreshold?: string | null;
    maxThreshold?: string | null;
    reorderPoint?: string | null;
    location?: { id: string; code: string; name: string; locationType: string };
  }>;
  fieldValues?: ResourceRecordFieldValue[];
}

export interface ResourceLocation {
  id: string;
  workspaceId: string;
  code: string;
  name: string;
  locationType: string;
  parentId?: string | null;
  depth: number;
  isStockHolding: boolean;
  isDefault: boolean;
  addressLine?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  postalCode?: string | null;
  departmentId?: string | null;
  department?: { id: string; name: string } | null;
  allowedRoleKeys?: string | null;
  allowedRoleKeysList?: string[] | null;
  notes?: string | null;
  status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
  version: number;
  itemCount?: number;
  childCount?: number;
}

export interface ResourceBulkJob {
  id: string;
  workspaceId: string;
  jobType: 'RECORDS_IMPORT' | 'INVENTORY_ITEMS_IMPORT' | 'CATEGORIES_IMPORT' | 'LOCATIONS_IMPORT';
  targetKey?: string | null;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  status:
    | 'DRAFT'
    | 'VALIDATED'
    | 'QUEUED'
    | 'PROCESSING'
    | 'COMPLETED'
    | 'COMPLETED_WITH_ERRORS'
    | 'FAILED'
    | 'ROLLED_BACK';
  duplicatePolicy: 'FAIL' | 'SKIP' | 'UPDATE';
  rollbackOnFailure: boolean;
  totalRows: number;
  validRows: number;
  errorRows: number;
  processedRows: number;
  createdRows: number;
  updatedRows: number;
  skippedRows: number;
  mapping?: Record<string, string>;
  validationSummary?: any;
  rowErrors?: Array<{
    id: string;
    rowNumber: number;
    fieldKey?: string | null;
    errorCode: string;
    message: string;
  }>;
  createdAt: string;
  completedAt?: string | null;
  rolledBackAt?: string | null;
}

export const resourcesApi = {
  // Configuration, Modules, Presets, Terminology & 8-Step Onboarding
  getModulesOverview: (workspaceId: string) =>
    apiClient<ResourceModulesOverview>(`/workspaces/${workspaceId}/resources/modules`),

  activateModule: (
    workspaceId: string,
    moduleKey: string,
    payload: {
      presetKey?: ResourcePresetKey;
      industryTemplate?: string;
      includeDependencies?: boolean;
      enabledFeatures?: string[];
      expectedVersion?: number;
      idempotencyKey?: string;
    } = {},
  ) => apiClient<any>(`/workspaces/${workspaceId}/resources/modules/${moduleKey}/activate`, { method: 'POST', body: JSON.stringify(payload) }),

  deactivateModule: (
    workspaceId: string,
    moduleKey: string,
    payload: { acknowledgeDependentDisable?: boolean; expectedVersion?: number } = {},
  ) => apiClient<any>(`/workspaces/${workspaceId}/resources/modules/${moduleKey}/deactivate`, { method: 'POST', body: JSON.stringify(payload) }),

  applyPreset: (
    workspaceId: string,
    payload: { presetKey: ResourcePresetKey; dryRun?: boolean; expectedVersion?: number },
  ) => apiClient<any>(`/workspaces/${workspaceId}/resources/presets/apply`, { method: 'POST', body: JSON.stringify(payload) }),

  updateSettings: (
    workspaceId: string,
    payload: {
      moduleKey?: 'records' | 'inventory';
      enabledFeatures?: string[];
      terminologyOverrides?: Record<string, TerminologyEntry>;
      settings?: Record<string, unknown>;
      expectedVersion?: number;
    },
  ) => apiClient<any>(`/workspaces/${workspaceId}/resources/settings`, { method: 'PATCH', body: JSON.stringify(payload) }),

  getOnboarding: (workspaceId: string) =>
    apiClient<ResourceOnboardingState>(`/workspaces/${workspaceId}/resources/onboarding`),

  saveOnboardingStep: (
    workspaceId: string,
    payload: {
      step: number;
      selectedModules?: string[];
      industryTemplate?: string;
      presetKey?: ResourcePresetKey;
      draftPayload?: Record<string, unknown>;
      markStepCompleted?: boolean;
      expectedVersion?: number;
    },
  ) => apiClient<ResourceOnboardingState>(`/workspaces/${workspaceId}/resources/onboarding/step`, { method: 'PUT', body: JSON.stringify(payload) }),

  completeOnboarding: (
    workspaceId: string,
    payload: {
      selectedModules: string[];
      presetKey?: ResourcePresetKey;
      industryTemplate?: string;
      terminologyOverrides?: Record<string, TerminologyEntry>;
      enabledFeatures?: string[];
      setupOptions?: Record<string, unknown>;
    },
  ) => apiClient<any>(`/workspaces/${workspaceId}/resources/onboarding/complete`, { method: 'POST', body: JSON.stringify(payload) }),

  // Record Types & Custom Fields
  listRecordTypes: (workspaceId: string, includeArchived = false) =>
    apiClient<ResourceRecordType[]>(
      `/workspaces/${workspaceId}/records/types${includeArchived ? '?includeArchived=true' : ''}`,
    ),

  getRecordType: (workspaceId: string, id: string) =>
    apiClient<ResourceRecordType>(`/workspaces/${workspaceId}/records/types/${id}`),

  createRecordType: (
    workspaceId: string,
    payload: {
      singularName: string;
      pluralName: string;
      key?: string;
      description?: string;
      icon?: string;
      color?: string;
      codePrefix?: string;
      enableHierarchy?: boolean;
      allowDuplicateNames?: boolean;
      showInNavigation?: boolean;
    },
  ) => apiClient<ResourceRecordType>(`/workspaces/${workspaceId}/records/types`, { method: 'POST', body: JSON.stringify(payload) }),

  updateRecordType: (workspaceId: string, id: string, payload: Record<string, unknown>) =>
    apiClient<ResourceRecordType>(`/workspaces/${workspaceId}/records/types/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  archiveRecordType: (workspaceId: string, id: string) =>
    apiClient<ResourceRecordType>(`/workspaces/${workspaceId}/records/types/${id}/archive`, { method: 'POST' }),

  restoreRecordType: (workspaceId: string, id: string) =>
    apiClient<ResourceRecordType>(`/workspaces/${workspaceId}/records/types/${id}/restore`, { method: 'POST' }),

  listFields: (
    workspaceId: string,
    params: { scopeKind?: string; recordTypeId?: string; includeArchived?: boolean } = {},
  ) => {
    const qs = new URLSearchParams();
    if (params.scopeKind) qs.set('scopeKind', params.scopeKind);
    if (params.recordTypeId) qs.set('recordTypeId', params.recordTypeId);
    if (params.includeArchived) qs.set('includeArchived', 'true');
    const q = qs.toString();
    return apiClient<ResourceFieldDefinition[]>(`/workspaces/${workspaceId}/resources/fields${q ? `?${q}` : ''}`);
  },

  createField: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<ResourceFieldDefinition>(`/workspaces/${workspaceId}/resources/fields`, { method: 'POST', body: JSON.stringify(payload) }),

  updateField: (workspaceId: string, id: string, payload: Record<string, unknown>) =>
    apiClient<ResourceFieldDefinition>(`/workspaces/${workspaceId}/resources/fields/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  reorderFields: (workspaceId: string, fieldIds: string[]) =>
    apiClient<any>(`/workspaces/${workspaceId}/resources/fields/reorder`, { method: 'POST', body: JSON.stringify({ fieldIds }) }),

  archiveField: (workspaceId: string, id: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/resources/fields/${id}`, { method: 'DELETE' }),

  // Universal Records, Relationships, Saved Views & Merge
  listRecords: (
    workspaceId: string,
    params: {
      recordTypeId?: string;
      status?: string;
      search?: string;
      departmentId?: string;
      page?: number;
      limit?: number;
    } = {},
  ) => {
    const qs = new URLSearchParams();
    if (params.recordTypeId) qs.set('recordTypeId', params.recordTypeId);
    if (params.status) qs.set('status', params.status);
    if (params.search) qs.set('search', params.search);
    if (params.departmentId) qs.set('departmentId', params.departmentId);
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    const q = qs.toString();
    return apiClient<{ items: ResourceRecord[]; total: number; page: number; limit: number; totalPages: number }>(
      `/workspaces/${workspaceId}/records${q ? `?${q}` : ''}`,
    );
  },

  getRecord: (workspaceId: string, id: string) =>
    apiClient<ResourceRecord>(`/workspaces/${workspaceId}/records/${id}`),

  createRecord: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<ResourceRecord>(`/workspaces/${workspaceId}/records`, { method: 'POST', body: JSON.stringify(payload) }),

  updateRecord: (workspaceId: string, id: string, payload: Record<string, unknown>) =>
    apiClient<ResourceRecord>(`/workspaces/${workspaceId}/records/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  archiveRecord: (workspaceId: string, id: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/records/${id}`, { method: 'DELETE' }),

  addRelationship: (
    workspaceId: string,
    sourceRecordId: string,
    payload: {
      relationshipType: string;
      targetRecordId: string;
      cardinalityMode?: 'ONE_TO_ONE' | 'ONE_TO_MANY' | 'MANY_TO_MANY';
      isHierarchical?: boolean;
      notes?: string;
    },
  ) => apiClient<ResourceRecordRelationship>(`/workspaces/${workspaceId}/records/${sourceRecordId}/relationships`, { method: 'POST', body: JSON.stringify(payload) }),

  removeRelationship: (workspaceId: string, relationshipId: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/records/relationships/${relationshipId}`, { method: 'DELETE' }),

  listSavedViews: (workspaceId: string, scopeKind?: string, recordTypeId?: string) => {
    const qs = new URLSearchParams();
    if (scopeKind) qs.set('scopeKind', scopeKind);
    if (recordTypeId) qs.set('recordTypeId', recordTypeId);
    const q = qs.toString();
    return apiClient<ResourceSavedView[]>(`/workspaces/${workspaceId}/records/views${q ? `?${q}` : ''}`);
  },

  createSavedView: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<ResourceSavedView>(`/workspaces/${workspaceId}/records/views`, { method: 'POST', body: JSON.stringify(payload) }),

  deleteSavedView: (workspaceId: string, viewId: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/records/views/${viewId}`, { method: 'DELETE' }),

  detectDuplicates: (workspaceId: string, recordTypeId: string) =>
    apiClient<{ recordTypeId: string; duplicateGroupCount: number; groups: DuplicateGroup[] }>(
      `/workspaces/${workspaceId}/records/duplicates?recordTypeId=${encodeURIComponent(recordTypeId)}`,
    ),

  mergeRecords: (
    workspaceId: string,
    payload: {
      primaryRecordId: string;
      duplicateRecordId: string;
      resolutions?: Record<string, unknown>;
    },
  ) => apiClient<ResourceRecord>(`/workspaces/${workspaceId}/records/merge`, { method: 'POST', body: JSON.stringify(payload) }),

  // Bulk Import & Sanitized Exports
  downloadBulkTemplate: (
    workspaceId: string,
    jobType: ResourceBulkJob['jobType'],
    format: 'csv' | 'xlsx',
    targetKey?: string,
  ) => {
    const qs = new URLSearchParams({ jobType, format });
    if (targetKey) qs.set('targetKey', targetKey);
    return apiDownloadBlob(`/workspaces/${workspaceId}/resources/bulk/template?${qs.toString()}`);
  },

  uploadBulkFile: (
    workspaceId: string,
    file: File,
    jobType: ResourceBulkJob['jobType'],
    targetKey?: string,
    onProgress?: (pct: number) => void,
  ) => {
    const formData = new FormData();
    formData.append('file', file);
    const qs = new URLSearchParams({ jobType });
    if (targetKey) qs.set('targetKey', targetKey);
    return apiUploadWithProgress<{
      job: ResourceBulkJob;
      detectedHeaders: string[];
      suggestedMapping: Record<string, string>;
      previewRows: Array<Record<string, string>>;
    }>(`/workspaces/${workspaceId}/resources/bulk/upload?${qs.toString()}`, formData, onProgress);
  },

  validateBulkJob: (
    workspaceId: string,
    jobId: string,
    payload: { mapping: Record<string, string>; duplicatePolicy?: 'FAIL' | 'SKIP' | 'UPDATE'; rollbackOnFailure?: boolean },
  ) => apiClient<any>(`/workspaces/${workspaceId}/resources/bulk/${jobId}/validate`, { method: 'POST', body: JSON.stringify(payload) }),

  executeBulkJob: (workspaceId: string, jobId: string, executeImmediately = true) =>
    apiClient<ResourceBulkJob>(`/workspaces/${workspaceId}/resources/bulk/${jobId}/execute`, {
      method: 'POST',
      body: JSON.stringify({ executeImmediately }),
    }),

  rollbackBulkJob: (workspaceId: string, jobId: string) =>
    apiClient<ResourceBulkJob>(`/workspaces/${workspaceId}/resources/bulk/${jobId}/rollback`, { method: 'POST' }),

  listBulkJobs: (workspaceId: string) =>
    apiClient<ResourceBulkJob[]>(`/workspaces/${workspaceId}/resources/bulk/jobs`),

  getBulkJob: (workspaceId: string, jobId: string) =>
    apiClient<ResourceBulkJob>(`/workspaces/${workspaceId}/resources/bulk/jobs/${jobId}`),

  exportRecords: (workspaceId: string, recordTypeId: string, format: 'csv' | 'xlsx') =>
    apiDownloadBlob(`/workspaces/${workspaceId}/records/export/${recordTypeId}?format=${format}`),

  // Inventory Categories
  listCategories: (workspaceId: string, includeArchived = false) =>
    apiClient<InventoryCategory[]>(
      `/workspaces/${workspaceId}/inventory/categories${includeArchived ? '?includeArchived=true' : ''}`,
    ),

  createCategory: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<InventoryCategory>(`/workspaces/${workspaceId}/inventory/categories`, { method: 'POST', body: JSON.stringify(payload) }),

  updateCategory: (workspaceId: string, id: string, payload: Record<string, unknown>) =>
    apiClient<InventoryCategory>(`/workspaces/${workspaceId}/inventory/categories/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  archiveCategory: (workspaceId: string, id: string, reassignToCategoryId?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/inventory/categories/${id}/archive`, {
      method: 'POST',
      body: JSON.stringify({ reassignToCategoryId }),
    }),

  // Units of Measure & Exact Conversions
  listUoms: (workspaceId: string) =>
    apiClient<{ uoms: UnitOfMeasure[]; conversions: UnitConversion[] }>(`/workspaces/${workspaceId}/inventory/uoms`),

  createUom: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<UnitOfMeasure>(`/workspaces/${workspaceId}/inventory/uoms`, { method: 'POST', body: JSON.stringify(payload) }),

  upsertUomConversion: (
    workspaceId: string,
    payload: { itemId?: string; fromUomId: string; toUomId: string; factor: string },
  ) => apiClient<UnitConversion>(`/workspaces/${workspaceId}/inventory/uoms/conversions`, { method: 'POST', body: JSON.stringify(payload) }),

  convertUomQuantity: (
    workspaceId: string,
    payload: { itemId?: string; fromUomId: string; toUomId: string; quantity: string },
  ) =>
    apiClient<{ fromUomCode: string; toUomCode: string; quantity: string; convertedQuantity: string; factorUsed: string }>(
      `/workspaces/${workspaceId}/inventory/uoms/convert`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  archiveUom: (workspaceId: string, id: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/inventory/uoms/${id}`, { method: 'DELETE' }),

  // Inventory Items, Variants, Identifiers & Export
  listItems: (
    workspaceId: string,
    params: { search?: string; categoryId?: string; classification?: string; status?: string; page?: number; limit?: number } = {},
  ) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.categoryId) qs.set('categoryId', params.categoryId);
    if (params.classification) qs.set('classification', params.classification);
    if (params.status) qs.set('status', params.status);
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    const q = qs.toString();
    return apiClient<{ items: InventoryItem[]; total: number; page: number; limit: number; totalPages: number }>(
      `/workspaces/${workspaceId}/inventory/items${q ? `?${q}` : ''}`,
    );
  },

  getItem: (workspaceId: string, id: string) =>
    apiClient<InventoryItem>(`/workspaces/${workspaceId}/inventory/items/${id}`),

  createItem: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<InventoryItem>(`/workspaces/${workspaceId}/inventory/items`, { method: 'POST', body: JSON.stringify(payload) }),

  updateItem: (workspaceId: string, id: string, payload: Record<string, unknown>) =>
    apiClient<InventoryItem>(`/workspaces/${workspaceId}/inventory/items/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  archiveItem: (workspaceId: string, id: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/inventory/items/${id}`, { method: 'DELETE' }),

  generateVariants: (
    workspaceId: string,
    itemId: string,
    payload: { axes: Array<{ name: string; values: string[] }>; dryRun?: boolean; autoGenerateSkus?: boolean },
  ) => apiClient<any>(`/workspaces/${workspaceId}/inventory/items/${itemId}/variants/generate`, { method: 'POST', body: JSON.stringify(payload) }),

  upsertIdentifier: (
    workspaceId: string,
    itemId: string,
    payload: { variantId?: string; identifierType: string; barcodeFormat?: string; value: string; isPrimary?: boolean },
  ) => apiClient<ItemIdentifier>(`/workspaces/${workspaceId}/inventory/items/${itemId}/identifiers`, { method: 'POST', body: JSON.stringify(payload) }),

  deactivateIdentifier: (workspaceId: string, identifierId: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/inventory/identifiers/${identifierId}`, { method: 'DELETE' }),

  lookupIdentifier: (workspaceId: string, code: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/inventory/identifiers/lookup?code=${encodeURIComponent(code)}`),

  getQrPayload: (workspaceId: string, itemId: string, variantId?: string) =>
    apiClient<{ v: number; t: string; ws: string; itemId: string; variantId: string | null; code: string }>(
      `/workspaces/${workspaceId}/inventory/items/${itemId}/qr-payload${variantId ? `?variantId=${encodeURIComponent(variantId)}` : ''}`,
    ),

  upsertItemLocationConfig: (
    workspaceId: string,
    itemId: string,
    payload: {
      variantId?: string;
      locationId: string;
      isEnabled?: boolean;
      isDefault?: boolean;
      preferredBinCode?: string;
      minThreshold?: string;
      maxThreshold?: string;
      reorderPoint?: string;
      notes?: string;
    },
  ) => apiClient<any>(`/workspaces/${workspaceId}/inventory/items/${itemId}/locations`, { method: 'PUT', body: JSON.stringify(payload) }),

  exportInventoryItems: (workspaceId: string, format: 'csv' | 'xlsx') =>
    apiDownloadBlob(`/workspaces/${workspaceId}/inventory/items/export?format=${format}`),

  // Warehouses, Branches & Location Hierarchy
  listLocations: (workspaceId: string, includeArchived = false) =>
    apiClient<ResourceLocation[]>(
      `/workspaces/${workspaceId}/inventory/locations${includeArchived ? '?includeArchived=true' : ''}`,
    ),

  getLocation: (workspaceId: string, id: string) =>
    apiClient<ResourceLocation>(`/workspaces/${workspaceId}/inventory/locations/${id}`),

  createLocation: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<ResourceLocation>(`/workspaces/${workspaceId}/inventory/locations`, { method: 'POST', body: JSON.stringify(payload) }),

  updateLocation: (workspaceId: string, id: string, payload: Record<string, unknown>) =>
    apiClient<ResourceLocation>(`/workspaces/${workspaceId}/inventory/locations/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  archiveLocation: (workspaceId: string, id: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/inventory/locations/${id}`, { method: 'DELETE' }),
};
