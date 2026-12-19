import { BadRequestException } from '@nestjs/common';
import {
  FIELD_KINDS,
  FieldShape,
  FieldValueError,
  TypedValue,
  ValueContext,
  isSafeTypeChange,
  kindOf,
  normalizeConfig as baseNormalizeConfig,
  normalizeValue as baseNormalizeValue,
} from '../custom-fields/custom-field-types';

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

export interface ResourceModuleDefinition {
  key: ResourceModuleKey;
  name: string;
  description: string;
  activatable: boolean;
  availabilityState: 'AVAILABLE' | 'NOT_YET_AVAILABLE';
  dependsOn: ResourceModuleKey[];
  entitlementKey: string;
  plannedPhase?: string;
  features: Array<{
    key: string;
    name: string;
    description: string;
    activatable: boolean;
    dependsOn: string[];
    defaultEnabled: boolean;
    entitlementKey?: string;
    plannedPhase?: string;
  }>;
}

export const RESOURCE_MODULE_REGISTRY: ResourceModuleDefinition[] = [
  {
    key: 'records',
    name: 'Universal Records Database',
    description:
      'Configurable business directories, dynamic custom fields, typed relationships, saved views, deduplication and bulk CSV/XLSX import.',
    activatable: true,
    availabilityState: 'AVAILABLE',
    dependsOn: [],
    entitlementKey: 'records',
    features: [
      {
        key: 'records_types',
        name: 'Configurable Record Types',
        description: 'Define custom business entities with dynamic terminology, icons and atomic numbering.',
        activatable: true,
        dependsOn: ['records'],
        defaultEnabled: true,
        entitlementKey: 'records_types',
      },
      {
        key: 'records_custom_fields',
        name: 'Typed Custom Fields & Security',
        description: 'Typed schemas, safe regex validation, role visibility and schema evolution.',
        activatable: true,
        dependsOn: ['records'],
        defaultEnabled: true,
        entitlementKey: 'records_custom_fields',
      },
      {
        key: 'records_relationships',
        name: 'Typed Record Relationships',
        description: '1:1, 1:N, M:N and hierarchical links with cycle protection.',
        activatable: true,
        dependsOn: ['records'],
        defaultEnabled: true,
        entitlementKey: 'records_relationships',
      },
      {
        key: 'records_deduplication',
        name: 'Duplicate Detection & Merge',
        description: 'Deterministic candidate discovery and auditable record merges.',
        activatable: true,
        dependsOn: ['records'],
        defaultEnabled: false,
        entitlementKey: 'records_deduplication',
      },
      {
        key: 'records_task_links',
        name: 'Records on Tasks',
        description: 'Link customers, sites, equipment and other records to tasks, with a visit history on each record.',
        activatable: true,
        dependsOn: ['records'],
        defaultEnabled: false,
        entitlementKey: 'records_task_links',
      },
      {
        key: 'resource_bulk_import',
        name: 'Bulk CSV/XLSX Import',
        description: 'Guided multi-step import with column mapping, validation and safe rollback.',
        activatable: true,
        dependsOn: ['records'],
        defaultEnabled: true,
        entitlementKey: 'resource_bulk_import',
      },
      {
        key: 'resource_bulk_export',
        name: 'Sanitized CSV/XLSX Export',
        description: 'Scoped, formula-neutralized CSV and Excel exports.',
        activatable: true,
        dependsOn: ['records'],
        defaultEnabled: true,
        entitlementKey: 'resource_bulk_export',
      },
    ],
  },
  {
    key: 'inventory',
    name: 'Inventory Master Data',
    description:
      'Catalog classifications, parent/variant products, nested categories, Decimal units of measure, workspace-unique identifiers and warehouse/bin hierarchies.',
    activatable: true,
    availabilityState: 'AVAILABLE',
    dependsOn: ['records'],
    entitlementKey: 'inventory',
    features: [
      {
        key: 'inventory_catalog',
        name: 'Item Catalog & Classifications',
        description: 'Stockable, non-stockable, service, consumable and asset-type definitions.',
        activatable: true,
        dependsOn: ['inventory'],
        defaultEnabled: true,
        entitlementKey: 'inventory_catalog',
      },
      {
        key: 'inventory_categories',
        name: 'Nested Categories',
        description: 'Cycle-safe multi-level category trees with default templates.',
        activatable: true,
        dependsOn: ['inventory'],
        defaultEnabled: true,
        entitlementKey: 'inventory_categories',
      },
      {
        key: 'inventory_variants',
        name: 'Product Variants Matrix',
        description: 'Attribute axes, variant preview and SKU combination management.',
        activatable: true,
        dependsOn: ['inventory'],
        defaultEnabled: false,
        entitlementKey: 'inventory_variants',
      },
      {
        key: 'inventory_uoms',
        name: 'Units & Decimal Conversions',
        description: 'Exact fixed-point Decimal UOM conversions and packaging rules.',
        activatable: true,
        dependsOn: ['inventory'],
        defaultEnabled: false,
        entitlementKey: 'inventory_uoms',
      },
      {
        key: 'inventory_identifiers',
        name: 'SKUs, Barcodes & QR Payloads',
        description: 'Workspace-unique SKUs, barcode validation and structured QR payloads.',
        activatable: true,
        dependsOn: ['inventory'],
        defaultEnabled: true,
        entitlementKey: 'inventory_identifiers',
      },
      {
        key: 'inventory_locations',
        name: 'Warehouses, Branches & Bin Hierarchy',
        description: 'Multi-level stock-holding locations, access restrictions and item thresholds.',
        activatable: true,
        dependsOn: ['inventory'],
        defaultEnabled: false,
        entitlementKey: 'inventory_locations',
      },
      {
        key: 'inventory_stock_ledger',
        name: 'Stock Ledger, Balances & Movements',
        description:
          'Immutable movement ledger with opening stock, receiving, issuing, returns, adjustments, condition states and weighted-average valuation.',
        activatable: true,
        dependsOn: ['inventory', 'inventory_locations'],
        defaultEnabled: false,
        entitlementKey: 'inventory_stock_ledger',
      },
      {
        key: 'inventory_reservations',
        name: 'Stock Reservations',
        description: 'Reserve available stock with expiry, partial fulfilment and safe release.',
        activatable: true,
        dependsOn: ['inventory_stock_ledger'],
        defaultEnabled: false,
        entitlementKey: 'inventory_reservations',
      },
      {
        key: 'inventory_transfers',
        name: 'Multi-location Transfers',
        description: 'Dispatch, in-transit tracking, partial receipt and return-to-source between locations.',
        activatable: true,
        dependsOn: ['inventory_stock_ledger'],
        defaultEnabled: false,
        entitlementKey: 'inventory_transfers',
      },
      {
        key: 'inventory_task_materials',
        name: 'Task Materials & Employee Custody',
        description: 'Material requests with approvals, reservations, custody issue, consumption, returns and task reconciliation.',
        activatable: true,
        dependsOn: ['inventory_stock_ledger', 'inventory_reservations'],
        defaultEnabled: false,
        entitlementKey: 'inventory_task_materials',
      },
      {
        key: 'inventory_task_requirements',
        name: 'Task Material Planning & Service Kits',
        description: 'Planned materials on tasks, reusable versioned service kits and availability checks. Planning only: nothing is reserved or issued.',
        activatable: true,
        dependsOn: ['inventory_catalog'],
        defaultEnabled: false,
        entitlementKey: 'inventory_task_requirements',
      },
      {
        key: 'inventory_batches',
        name: 'Batch, Lot & Expiry Tracking (FEFO)',
        description: 'Not yet available. Batch-tracked items cannot be posted until this ships.',
        activatable: false,
        dependsOn: ['inventory_stock_ledger'],
        defaultEnabled: false,
        entitlementKey: 'inventory_batches',
        plannedPhase: 'Master Prompt 02 — continuation',
      },
      {
        key: 'inventory_serials',
        name: 'Serial-number Tracking',
        description: 'Not yet available. Serial-tracked items cannot be posted until this ships.',
        activatable: false,
        dependsOn: ['inventory_stock_ledger'],
        defaultEnabled: false,
        entitlementKey: 'inventory_serials',
        plannedPhase: 'Master Prompt 02 — continuation',
      },
      {
        key: 'inventory_stock_counts',
        name: 'Stock Counts, Blind & Cycle Counting',
        description: 'Not yet available.',
        activatable: false,
        dependsOn: ['inventory_stock_ledger'],
        defaultEnabled: false,
        entitlementKey: 'inventory_stock_counts',
        plannedPhase: 'Master Prompt 02 — continuation',
      },
    ],
  },
  {
    key: 'assets',
    name: 'Assets & Custody',
    description: 'Scheduled for Master Prompt 03 (Connected Operations). Not yet activatable.',
    activatable: false,
    availabilityState: 'NOT_YET_AVAILABLE',
    dependsOn: ['records', 'inventory'],
    entitlementKey: 'assets',
    plannedPhase: 'Master Prompt 03',
    features: [],
  },
  {
    key: 'procurement',
    name: 'Procurement & Suppliers',
    description: 'Scheduled for Master Prompt 03 (Connected Operations). Not yet activatable.',
    activatable: false,
    availabilityState: 'NOT_YET_AVAILABLE',
    dependsOn: ['inventory'],
    entitlementKey: 'procurement',
    plannedPhase: 'Master Prompt 03',
    features: [],
  },
];

export const RESOURCE_PRESETS: Record<
  ResourcePresetKey,
  {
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
> = {
  SIMPLE: {
    key: 'SIMPLE',
    name: 'Simple Mode',
    description: 'Clean essentials with progressive disclosure for shops, clinics, teams and small operators.',
    recommendedFor: 'Retail shops, restaurants, small offices and solo professionals',
    enabledFeatures: [
      'records_types',
      'records_custom_fields',
      'inventory_catalog',
      'inventory_categories',
      'inventory_identifiers',
      'inventory_locations',
      'inventory_stock_ledger',
      'resource_bulk_import',
      'resource_bulk_export',
    ],
    settings: {
      uiComplexity: 'SIMPLE',
      autoGenerateCodes: true,
      requireCategoryForItems: false,
      enforceUniqueItemNames: false,
      defaultCurrencyFallbackToWorkspace: true,
    },
  },
  PROFESSIONAL: {
    key: 'PROFESSIONAL',
    name: 'Professional Operations',
    description: 'Full catalog variants, units of measure conversions, relationships and duplicate merge tools.',
    recommendedFor: 'Growing distributors, contractors, service firms and multi-site operators',
    enabledFeatures: [
      'records_types',
      'records_custom_fields',
      'records_relationships',
      'records_deduplication',
      'records_task_links',
      'resource_bulk_import',
      'resource_bulk_export',
      'inventory_catalog',
      'inventory_categories',
      'inventory_variants',
      'inventory_uoms',
      'inventory_identifiers',
      'inventory_locations',
      'inventory_stock_ledger',
      'inventory_reservations',
      'inventory_transfers',
      'inventory_task_materials',
      'inventory_task_requirements',
    ],
    settings: {
      uiComplexity: 'STANDARD',
      autoGenerateCodes: true,
      requireCategoryForItems: true,
      enforceUniqueItemNames: false,
      defaultCurrencyFallbackToWorkspace: true,
    },
  },
  ENTERPRISE: {
    key: 'ENTERPRISE',
    name: 'Enterprise Governance',
    description: 'Full schema evolution, hierarchical locations, multi-level bins, strict controls and granular role field visibility.',
    recommendedFor: 'Multi-branch enterprises, warehouses, manufacturers and regulated organizations',
    enabledFeatures: [
      'records_types',
      'records_custom_fields',
      'records_relationships',
      'records_deduplication',
      'records_task_links',
      'resource_bulk_import',
      'resource_bulk_export',
      'inventory_catalog',
      'inventory_categories',
      'inventory_variants',
      'inventory_uoms',
      'inventory_identifiers',
      'inventory_locations',
      'inventory_stock_ledger',
      'inventory_reservations',
      'inventory_transfers',
      'inventory_task_materials',
      'inventory_task_requirements',
    ],
    settings: {
      uiComplexity: 'ENTERPRISE',
      autoGenerateCodes: true,
      requireCategoryForItems: true,
      enforceUniqueItemNames: true,
      defaultCurrencyFallbackToWorkspace: true,
    },
  },
};

export interface IndustryStarterDefinition {
  key: IndustryTemplateKey;
  label: string;
  terminology: Record<string, { singular: string; plural: string }>;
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
  defaultLocationType: 'WAREHOUSE' | 'BRANCH' | 'SITE' | 'ROOM' | 'COUNTER';
  defaultLocationName: string;
}

export const INDUSTRY_STARTER_TEMPLATES: Record<IndustryTemplateKey, IndustryStarterDefinition> = {
  GENERAL: {
    key: 'GENERAL',
    label: 'General Business',
    terminology: {
      records: { singular: 'Record', plural: 'Records' },
      items: { singular: 'Item', plural: 'Items' },
      locations: { singular: 'Location', plural: 'Locations' },
    },
    starterRecordTypes: [
      { key: 'vendors', singularName: 'Vendor', pluralName: 'Vendors', codePrefix: 'VND', icon: 'Building2', color: '#4f46e5' },
      { key: 'contacts', singularName: 'Directory Contact', pluralName: 'Directory Contacts', codePrefix: 'CNT', icon: 'Users', color: '#0891b2' },
    ],
    starterCategories: [
      { name: 'General Supplies', slug: 'general-supplies', code: 'SUP' },
      { name: 'Equipment', slug: 'equipment', code: 'EQP' },
    ],
    defaultLocationType: 'WAREHOUSE',
    defaultLocationName: 'Main Store',
  },
  RETAIL: {
    key: 'RETAIL',
    label: 'Retail Store & E-Commerce',
    terminology: {
      records: { singular: 'Directory Entry', plural: 'Directories' },
      items: { singular: 'Product', plural: 'Products' },
      locations: { singular: 'Store', plural: 'Stores' },
    },
    starterRecordTypes: [
      { key: 'suppliers', singularName: 'Supplier', pluralName: 'Suppliers', codePrefix: 'SUP', icon: 'Truck', color: '#2563eb' },
      { key: 'brands', singularName: 'Brand', pluralName: 'Brands', codePrefix: 'BRD', icon: 'Tag', color: '#7c3aed' },
    ],
    starterCategories: [
      { name: 'Apparel & Accessories', slug: 'apparel', code: 'APP' },
      { name: 'Electronics', slug: 'electronics', code: 'ELC' },
      { name: 'Consumables', slug: 'consumables', code: 'CON' },
    ],
    defaultLocationType: 'BRANCH',
    defaultLocationName: 'Main Storefront',
  },
  WAREHOUSE: {
    key: 'WAREHOUSE',
    label: 'Warehousing & Distribution',
    terminology: {
      records: { singular: 'Partner Record', plural: 'Partners' },
      items: { singular: 'SKU Item', plural: 'SKU Catalog' },
      locations: { singular: 'Warehouse', plural: 'Warehouses' },
    },
    starterRecordTypes: [
      { key: 'vendors', singularName: 'Vendor', pluralName: 'Vendors', codePrefix: 'VND', icon: 'Factory', color: '#4f46e5' },
      { key: 'carriers', singularName: 'Carrier', pluralName: 'Carriers', codePrefix: 'CAR', icon: 'Truck', color: '#d97706' },
    ],
    starterCategories: [
      { name: 'Finished Goods', slug: 'finished-goods', code: 'FG' },
      { name: 'Packaging Materials', slug: 'packaging', code: 'PKG' },
    ],
    defaultLocationType: 'WAREHOUSE',
    defaultLocationName: 'Central Warehouse',
  },
  CONSTRUCTION: {
    key: 'CONSTRUCTION',
    label: 'Construction & Contracting',
    terminology: {
      records: { singular: 'Site Resource', plural: 'Site Resources' },
      items: { singular: 'Material', plural: 'Materials' },
      locations: { singular: 'Job Site', plural: 'Job Sites' },
    },
    starterRecordTypes: [
      { key: 'subcontractors', singularName: 'Subcontractor', pluralName: 'Subcontractors', codePrefix: 'SUB', icon: 'HardHat', color: '#ea580c' },
      { key: 'machinery', singularName: 'Machinery Record', pluralName: 'Machinery', codePrefix: 'MCH', icon: 'Wrench', color: '#4f46e5' },
    ],
    starterCategories: [
      { name: 'Civil Materials', slug: 'civil-materials', code: 'CIV' },
      { name: 'Power Tools', slug: 'power-tools', code: 'TLS' },
    ],
    defaultLocationType: 'SITE',
    defaultLocationName: 'Central Yard',
  },
  FIELD_SERVICE: {
    key: 'FIELD_SERVICE',
    label: 'Field Service & Maintenance',
    terminology: {
      records: { singular: 'Service Record', plural: 'Service Records' },
      items: { singular: 'Spare Part', plural: 'Spare Parts' },
      locations: { singular: 'Depot / Van', plural: 'Depots' },
    },
    starterRecordTypes: [
      { key: 'installations', singularName: 'Client Site Equipment', pluralName: 'Client Equipment', codePrefix: 'EQP', icon: 'Cpu', color: '#0891b2' },
    ],
    starterCategories: [
      { name: 'Spare Parts', slug: 'spare-parts', code: 'SPR' },
      { name: 'Service Consumables', slug: 'service-consumables', code: 'CON' },
    ],
    defaultLocationType: 'WAREHOUSE',
    defaultLocationName: 'Main Parts Depot',
  },
  RESTAURANT: {
    key: 'RESTAURANT',
    label: 'Restaurant & Hospitality',
    terminology: {
      records: { singular: 'Vendor Record', plural: 'Vendors' },
      items: { singular: 'Ingredient / Supply', plural: 'Ingredients & Supplies' },
      locations: { singular: 'Kitchen / Store', plural: 'Kitchens & Stores' },
    },
    starterRecordTypes: [
      { key: 'food_suppliers', singularName: 'Food Supplier', pluralName: 'Food Suppliers', codePrefix: 'FSP', icon: 'Store', color: '#16a34a' },
    ],
    starterCategories: [
      { name: 'Produce & Dry Goods', slug: 'produce-dry', code: 'PRD' },
      { name: 'Beverages & Packaging', slug: 'beverages-pkg', code: 'BEV' },
    ],
    defaultLocationType: 'ROOM',
    defaultLocationName: 'Main Pantry & Dry Store',
  },
  FACILITY: {
    key: 'FACILITY',
    label: 'Facility & Property Operations',
    terminology: {
      records: { singular: 'Property Record', plural: 'Properties' },
      items: { singular: 'Supply / Part', plural: 'Supplies & Parts' },
      locations: { singular: 'Facility Zone', plural: 'Facilities' },
    },
    starterRecordTypes: [
      { key: 'properties', singularName: 'Property', pluralName: 'Properties', codePrefix: 'PRP', icon: 'Building', color: '#4f46e5', enableHierarchy: true },
    ],
    starterCategories: [{ name: 'Maintenance Supplies', slug: 'maintenance', code: 'MNT' }],
    defaultLocationType: 'SITE',
    defaultLocationName: 'Main Building Store',
  },
  CLINIC_PHARMACY: {
    key: 'CLINIC_PHARMACY',
    label: 'Clinic & Healthcare Supplies',
    terminology: {
      records: { singular: 'Compliance Record', plural: 'Records' },
      items: { singular: 'Supply Item', plural: 'Supply Catalog' },
      locations: { singular: 'Storage Room', plural: 'Storage Rooms' },
    },
    starterRecordTypes: [
      { key: 'medical_vendors', singularName: 'Medical Distributor', pluralName: 'Medical Distributors', codePrefix: 'MVN', icon: 'Stethoscope', color: '#0891b2' },
    ],
    starterCategories: [
      { name: 'Consumables & PPE', slug: 'consumables-ppe', code: 'PPE' },
      { name: 'Diagnostic Supplies', slug: 'diagnostics', code: 'DXS' },
    ],
    defaultLocationType: 'ROOM',
    defaultLocationName: 'Central Dispensary Store',
  },
  MANUFACTURING: {
    key: 'MANUFACTURING',
    label: 'Manufacturing & Assembly',
    terminology: {
      records: { singular: 'Engineering Record', plural: 'Records' },
      items: { singular: 'Part / Material', plural: 'Parts & Materials' },
      locations: { singular: 'Plant / Bin', plural: 'Plants & Bins' },
    },
    starterRecordTypes: [
      { key: 'suppliers', singularName: 'Raw Material Supplier', pluralName: 'Suppliers', codePrefix: 'RMS', icon: 'Factory', color: '#4f46e5' },
    ],
    starterCategories: [
      { name: 'Raw Materials', slug: 'raw-materials', code: 'RAW' },
      { name: 'Sub-Assemblies', slug: 'sub-assemblies', code: 'SUB' },
      { name: 'Finished Goods', slug: 'finished-goods', code: 'FG' },
    ],
    defaultLocationType: 'WAREHOUSE',
    defaultLocationName: 'Plant Store A',
  },
  SERVICES: {
    key: 'SERVICES',
    label: 'Professional Services',
    terminology: {
      records: { singular: 'Business Record', plural: 'Records' },
      items: { singular: 'Catalog Item', plural: 'Catalog' },
      locations: { singular: 'Office', plural: 'Offices' },
    },
    starterRecordTypes: [
      { key: 'partners', singularName: 'Partner', pluralName: 'Partners', codePrefix: 'PRT', icon: 'Briefcase', color: '#4f46e5' },
      { key: 'contracts', singularName: 'Contract', pluralName: 'Contracts', codePrefix: 'CTR', icon: 'FileText', color: '#7c3aed' },
    ],
    starterCategories: [{ name: 'Office Supplies', slug: 'office-supplies', code: 'OFC' }],
    defaultLocationType: 'BRANCH',
    defaultLocationName: 'Head Office',
  },
};

export const RESOURCE_CUSTOM_FIELD_TYPES = Object.keys(FIELD_KINDS).filter((k) => k !== 'FORMULA');

/**
 * Prevents catastrophic backtracking (ReDoS) in user-defined custom field regex patterns.
 * Rejects overly long patterns, lookarounds/backreferences, and nested quantifiers.
 */
export function validateSafeRegexPattern(rawPattern: unknown): string | undefined {
  if (rawPattern === undefined || rawPattern === null || rawPattern === '') return undefined;
  const pattern = String(rawPattern);
  if (pattern.length > 120) {
    throw new BadRequestException({
      code: 'UNSAFE_REGEX_PATTERN',
      message: 'Regex pattern cannot exceed 120 characters.',
    });
  }
  // Reject backreferences (\1..\9) and lookbehinds/lookaheads
  if (/\\[1-9]|\(\?[<!=]/.test(pattern)) {
    throw new BadRequestException({
      code: 'UNSAFE_REGEX_PATTERN',
      message: 'Regex backreferences and lookarounds are not allowed for security reasons.',
    });
  }
  // Reject nested quantifiers such as (a+)+, (.*)*, ([a-z]+){2,}, (a|aa)+
  if (/\([^)]*([+*]|\{\d+,\d*\})[^)]*\)\s*([+*?]|\{\d+)/.test(pattern)) {
    throw new BadRequestException({
      code: 'UNSAFE_REGEX_PATTERN',
      message: 'Nested quantifiers in regex pattern are rejected to prevent ReDoS.',
    });
  }
  if (/([+*])\s*\1/.test(pattern)) {
    throw new BadRequestException({
      code: 'UNSAFE_REGEX_PATTERN',
      message: 'Adjacent quantifiers are not allowed in regex pattern.',
    });
  }
  try {
    new RegExp(pattern);
  } catch {
    throw new BadRequestException({
      code: 'INVALID_REGEX_PATTERN',
      message: 'Invalid regular expression syntax.',
    });
  }
  return pattern;
}

export interface ResourceFieldConfig {
  min?: number;
  max?: number;
  precision?: number;
  currency?: string;
  symbol?: string;
  minLength?: number;
  maxLength?: number;
  format?: 'NONE' | 'LETTERS' | 'DIGITS' | 'ALPHANUMERIC' | 'UPPERCASE_CODE' | 'MASK';
  mask?: string;
  minDate?: string;
  maxDate?: string;
  requiredRule?: 'ANSWER' | 'CHECKED';
  pattern?: string;
  referenceTarget?: 'USER' | 'DEPARTMENT' | 'PROJECT' | 'CLIENT' | 'RECORD' | 'LOCATION';
}

export function normalizeResourceFieldConfig(
  fieldType: string,
  raw: Record<string, unknown> | null | undefined,
): ResourceFieldConfig {
  try {
    const base = baseNormalizeConfig(fieldType, raw) as ResourceFieldConfig;
    const c = (raw || {}) as Record<string, unknown>;
    if ((fieldType === 'TEXT' || fieldType === 'LONG_TEXT') && c.pattern !== undefined) {
      const safe = validateSafeRegexPattern(c.pattern);
      if (safe) base.pattern = safe;
    }
    if (c.referenceTarget !== undefined && c.referenceTarget !== null) {
      const target = String(c.referenceTarget).toUpperCase();
      if (['USER', 'DEPARTMENT', 'PROJECT', 'CLIENT', 'RECORD', 'LOCATION'].includes(target)) {
        base.referenceTarget = target as ResourceFieldConfig['referenceTarget'];
      }
    }
    return base;
  } catch (err) {
    if (err instanceof FieldValueError) {
      throw new BadRequestException({ code: err.code, message: err.message });
    }
    throw err;
  }
}

export function validateResourceFieldValue(
  def: {
    id: string;
    key: string;
    label: string;
    fieldType: string;
    configJson?: string | null;
    optionsJson?: string | null;
    isRequired?: boolean;
  },
  raw: string | null | undefined,
  ctx: ValueContext,
): TypedValue | null {
  let config: ResourceFieldConfig = {};
  if (def.configJson) {
    try {
      config = JSON.parse(def.configJson);
    } catch {
      config = {};
    }
  }
  let options: Array<{ key: string; label: string; isActive?: boolean }> = [];
  if (def.optionsJson) {
    try {
      const parsed = JSON.parse(def.optionsJson);
      if (Array.isArray(parsed)) options = parsed;
    } catch {
      options = [];
    }
  }

  const shape: FieldShape = {
    id: def.id,
    name: def.label,
    fieldType: def.fieldType,
    isRequired: def.isRequired,
    config: config as any,
    options,
  };

  try {
    const val = baseNormalizeValue(shape, raw, ctx);
    if (val && (def.fieldType === 'TEXT' || def.fieldType === 'LONG_TEXT') && config.pattern) {
      const safe = validateSafeRegexPattern(config.pattern);
      if (safe) {
        const rx = new RegExp(safe);
        if (!rx.test(val.value)) {
          throw new BadRequestException({
            code: 'REGEX_MISMATCH',
            message: `"${def.label}" does not match the required pattern.`,
          });
        }
      }
    }
    return val;
  } catch (err) {
    if (err instanceof FieldValueError) {
      throw new BadRequestException({ code: err.code, message: err.message });
    }
    throw err;
  }
}

export function isSafeResourceFieldEvolution(fromType: string, toType: string): boolean {
  if (fromType === toType) return true;
  if (isSafeTypeChange(fromType, toType)) return true;
  if (['URL', 'EMAIL', 'PHONE'].includes(fromType) && ['TEXT', 'LONG_TEXT'].includes(toType)) return true;
  if (fromType === 'DATE' && toType === 'DATETIME') return true;
  if (kindOf(fromType) === 'reference' && toType === 'TEXT') return true;
  return false;
}

export function slugifyResourceKey(raw: string, fallback = 'field'): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  if (!cleaned) return fallback;
  return /^[a-z]/.test(cleaned) ? cleaned : `f_${cleaned}`.slice(0, 60);
}
