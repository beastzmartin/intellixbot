import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { FIELD_KINDS } from '../../custom-fields/custom-field-types';

/**
 * Industry template manifests (Master Prompt 04, Part A).
 * A manifest is declarative data — never code, SQL, URLs, credentials, people, prices or stock.
 * Published versions are immutable: changing content means a new `version`, and the integrity hash
 * of every manifest is computed at load time and pinned on each installation.
 */
export const MANIFEST_SCHEMA_VERSION = 1;

export type ComponentType = 'UOM' | 'CONVERSION' | 'CATEGORY' | 'LOCATION' | 'ITEM' | 'RECORD_TYPE' | 'RECORD_FIELD';
export type ComponentGroup = 'units' | 'categories' | 'locations' | 'items' | 'records';

/** A unit reference: a built-in workspace unit (`std:PCS`) or a template unit component key (`uom.bag`). */
export type UnitRef = string;

interface Base {
  key: string;
  type: ComponentType;
  group: ComponentGroup;
  name: string;
}
export interface UomComponent extends Base {
  type: 'UOM';
  code: string;
  symbol: string;
  dimension: 'COUNT' | 'WEIGHT' | 'VOLUME' | 'LENGTH' | 'AREA' | 'TIME' | 'PACKAGING';
  decimalPrecision: number;
}
export interface CategoryComponent extends Base {
  type: 'CATEGORY';
  parent?: string;
}
export interface LocationComponent extends Base {
  type: 'LOCATION';
  code: string;
  locationType: 'BRANCH' | 'WAREHOUSE' | 'ZONE' | 'AISLE' | 'RACK' | 'BIN' | 'SITE' | 'ROOM' | 'COUNTER' | 'OTHER';
  parent?: string;
  isStockHolding: boolean;
}
export interface ItemComponent extends Base {
  type: 'ITEM';
  category?: string;
  baseUnit: UnitRef;
  classification: 'STOCKABLE' | 'CONSUMABLE' | 'ASSET_TYPE';
  description?: string;
  /** Starter assumption shown as editable guidance; written as the item's reorder point. */
  reorderPoint?: string;
}
export interface ConversionComponent extends Base {
  type: 'CONVERSION';
  item?: string;
  from: UnitRef;
  to: UnitRef;
  factor: string;
}
export interface RecordTypeComponent extends Base {
  type: 'RECORD_TYPE';
  recordKey: string;
  singular: string;
  plural: string;
  codePrefix: string;
}
export interface RecordFieldComponent extends Base {
  type: 'RECORD_FIELD';
  recordType: string;
  fieldKey: string;
  fieldType: string;
  options?: string[];
}
export type TemplateComponent =
  | UomComponent
  | CategoryComponent
  | LocationComponent
  | ItemComponent
  | ConversionComponent
  | RecordTypeComponent
  | RecordFieldComponent;

export interface TemplateGuidance {
  /** Routine work suggestions. Guidance only: nothing is scheduled. */
  routines: string[];
  /** Service material recipe suggestions. Guidance only until service recipes exist. */
  recipes?: Array<{ name: string; lines: string[] }>;
  notes?: string[];
}

export interface TemplateManifest {
  schemaVersion: number;
  key: string;
  version: string;
  name: string;
  industry: string;
  category: string;
  description: string;
  modules: Array<'inventory' | 'records'>;
  /** Shown in the preview; never switched on by an installation. */
  recommendedFeatures: string[];
  components: TemplateComponent[];
  guidance: TemplateGuidance;
}

export interface LoadedTemplate {
  manifest: TemplateManifest;
  hash: string;
}

// ---------------------------------------------------------------------------
// Builder: compact authoring format → explicit components with stable keys
// ---------------------------------------------------------------------------

export const STANDARD_UNITS = ['PCS', 'KG', 'G', 'L', 'ML', 'M', 'CM', 'BOX', 'PACK', 'HR'];
export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

export interface TemplateSpec {
  key: string;
  version?: string;
  name: string;
  industry: string;
  category: string;
  description: string;
  units?: Array<[code: string, name: string, symbol: string, dimension: UomComponent['dimension'], precision: number]>;
  /** `Name` or `Parent > Name`. */
  categories: string[];
  locations: Array<[name: string, code: string, type: LocationComponent['locationType'], parentCode?: string, stockHolding?: boolean]>;
  items: Array<[name: string, category: string, unit: string, classification?: ItemComponent['classification'], reorderPoint?: string]>;
  /** [item name, from unit, to unit, factor]: 1 from = factor to (item-specific packaging). */
  packaging?: Array<[item: string, from: string, to: string, factor: string]>;
  records?: Array<{ singular: string; plural: string; key: string; prefix: string; fields: Array<[label: string, key: string, type: string, options?: string[]]> }>;
  features: string[];
  guidance: TemplateGuidance;
}

export function buildTemplate(spec: TemplateSpec): TemplateManifest {
  const components: TemplateComponent[] = [];
  const unitCodes = new Set((spec.units || []).map((u) => u[0]));
  const unitRef = (code: string): UnitRef => (unitCodes.has(code) ? `uom.${slug(code)}` : `std:${code}`);
  for (const [code, name, symbol, dimension, precision] of spec.units || []) {
    components.push({ key: `uom.${slug(code)}`, type: 'UOM', group: 'units', name, code, symbol, dimension, decimalPrecision: precision });
  }
  const categoryKey = (path: string) => `cat.${slug(path.replace('>', ' '))}`;
  for (const path of spec.categories) {
    const parts = path.split('>').map((p) => p.trim());
    const name = parts[parts.length - 1];
    components.push({ key: categoryKey(path), type: 'CATEGORY', group: 'categories', name, ...(parts.length > 1 ? { parent: categoryKey(parts[0]) } : {}) });
  }
  for (const [name, code, locationType, parentCode, stockHolding] of spec.locations) {
    components.push({
      key: `loc.${slug(code)}`,
      type: 'LOCATION',
      group: 'locations',
      name,
      code,
      locationType,
      isStockHolding: stockHolding ?? true,
      ...(parentCode ? { parent: `loc.${slug(parentCode)}` } : {}),
    });
  }
  const itemKey = (name: string) => `item.${slug(name)}`;
  for (const [name, category, unit, classification, reorderPoint] of spec.items) {
    components.push({
      key: itemKey(name),
      type: 'ITEM',
      group: 'items',
      name,
      category: categoryKey(category),
      baseUnit: unitRef(unit),
      classification: classification || 'CONSUMABLE',
      ...(reorderPoint ? { reorderPoint } : {}),
    });
  }
  for (const [item, from, to, factor] of spec.packaging || []) {
    components.push({ key: `conv.${slug(item)}.${slug(from)}`, type: 'CONVERSION', group: 'units', name: `${item}: 1 ${from} = ${factor} ${to}`, item: itemKey(item), from: unitRef(from), to: unitRef(to), factor });
  }
  for (const r of spec.records || []) {
    components.push({ key: `rec.${r.key}`, type: 'RECORD_TYPE', group: 'records', name: r.plural, recordKey: r.key, singular: r.singular, plural: r.plural, codePrefix: r.prefix });
    for (const [label, key, fieldType, options] of r.fields) {
      components.push({ key: `field.${r.key}.${key}`, type: 'RECORD_FIELD', group: 'records', name: label, recordType: `rec.${r.key}`, fieldKey: key, fieldType, ...(options ? { options } : {}) });
    }
  }
  const modules: TemplateManifest['modules'] = ['inventory'];
  if (spec.records?.length) modules.unshift('records');
  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    key: spec.key,
    version: spec.version || '1.0.0',
    name: spec.name,
    industry: spec.industry,
    category: spec.category,
    description: spec.description,
    modules,
    recommendedFeatures: spec.features,
    components,
    guidance: spec.guidance,
  };
}

// ---------------------------------------------------------------------------
// Validation and integrity
// ---------------------------------------------------------------------------

const FORBIDDEN_TEXT = /<\s*script|javascript:|https?:\/\/|\bselect\s+.+\s+from\b|\bdrop\s+table\b|\bpassword\b|\bapi[_ -]?key\b|\btoken\b/i;
const KEY = /^[a-z][a-z0-9._-]{1,90}$/;
const FEATURES_ALLOWED = /^(records|inventory)_[a-z_]+$/;

export class ManifestError extends Error {}

/** Throws ManifestError on anything that is not plain, well-formed, acyclic configuration data. */
export function validateManifest(m: TemplateManifest): void {
  const fail = (msg: string): never => {
    throw new ManifestError(`Template ${m?.key || '?'}: ${msg}`);
  };
  if (m.schemaVersion !== MANIFEST_SCHEMA_VERSION) fail('unsupported schema version');
  if (!/^[a-z][a-z0-9-]{2,60}$/.test(m.key)) fail('invalid template key');
  if (!/^\d+\.\d+\.\d+$/.test(m.version)) fail('version must be semantic (x.y.z)');
  const walk = (v: unknown, path: string) => {
    if (typeof v === 'string') {
      if (v.length > 400) fail(`${path} is too long`);
      if (FORBIDDEN_TEXT.test(v)) fail(`${path} contains forbidden content`);
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
    else if (typeof v === 'function') fail(`${path} is executable`);
  };
  walk(m, 'manifest');
  for (const f of m.recommendedFeatures) if (!FEATURES_ALLOWED.test(f)) fail(`unknown feature ${f}`);
  if (m.components.length === 0 || m.components.length > 400) fail('component count out of range');
  const byKey = new Map<string, TemplateComponent>();
  for (const c of m.components) {
    if (!KEY.test(c.key)) fail(`invalid component key ${c.key}`);
    if (byKey.has(c.key)) fail(`duplicate component key ${c.key}`);
    byKey.set(c.key, c);
  }
  const ref = (from: TemplateComponent, k: string | undefined, type: ComponentType) => {
    if (!k) return;
    if (k.startsWith('std:')) {
      if (type !== 'UOM' || !STANDARD_UNITS.includes(k.slice(4))) fail(`${from.key} references unknown standard unit ${k}`);
      return;
    }
    const target = byKey.get(k);
    if (!target || target.type !== type) fail(`${from.key} references missing ${type} ${k}`);
  };
  const codes = new Set<string>();
  for (const c of m.components) {
    switch (c.type) {
      case 'UOM':
        if (!/^[A-Z][A-Z0-9]{0,11}$/.test(c.code) || STANDARD_UNITS.includes(c.code)) fail(`${c.key} has an invalid unit code`);
        if (!Number.isInteger(c.decimalPrecision) || c.decimalPrecision < 0 || c.decimalPrecision > 6) fail(`${c.key} precision out of range`);
        break;
      case 'CATEGORY':
        ref(c, c.parent, 'CATEGORY');
        break;
      case 'LOCATION':
        if (!/^[A-Z0-9][A-Z0-9-]{1,19}$/.test(c.code) || codes.has(c.code)) fail(`${c.key} has an invalid or duplicate location code`);
        codes.add(c.code);
        ref(c, c.parent, 'LOCATION');
        break;
      case 'ITEM':
        ref(c, c.category, 'CATEGORY');
        ref(c, c.baseUnit, 'UOM');
        if (c.reorderPoint !== undefined && !/^\d{1,9}(\.\d{1,4})?$/.test(c.reorderPoint)) fail(`${c.key} reorder point is not a decimal`);
        break;
      case 'CONVERSION':
        ref(c, c.item, 'ITEM');
        ref(c, c.from, 'UOM');
        ref(c, c.to, 'UOM');
        if (!/^\d{1,9}(\.\d{1,10})?$/.test(c.factor) || new Prisma.Decimal(c.factor).lte(0)) fail(`${c.key} factor must be a positive decimal`);
        if (c.from === c.to) fail(`${c.key} converts a unit to itself`);
        break;
      case 'RECORD_TYPE':
        if (!/^[a-z][a-z0-9_]{1,40}$/.test(c.recordKey) || !/^[A-Z]{2,6}$/.test(c.codePrefix)) fail(`${c.key} has an invalid record key or prefix`);
        if (!m.modules.includes('records')) fail(`${c.key} needs the records module declared`);
        break;
      case 'RECORD_FIELD':
        ref(c, c.recordType, 'RECORD_TYPE');
        if (!/^[a-z][a-z0-9_]{1,40}$/.test(c.fieldKey)) fail(`${c.key} has an invalid field key`);
        if (!FIELD_KINDS[c.fieldType] || ['USER', 'DEPARTMENT', 'PROJECT', 'CLIENT', 'FILE', 'FORMULA'].includes(c.fieldType)) fail(`${c.key} uses an unsupported field type`);
        if (['SINGLE_SELECT', 'MULTI_SELECT'].includes(c.fieldType) && !(c.options && c.options.length)) fail(`${c.key} needs options`);
        break;
      default:
        fail(`unknown component type ${(c as Base).type}`);
    }
  }
  // Acyclic (dependencies always resolve before dependents).
  topologicalOrder(m);
}

export function dependenciesOf(c: TemplateComponent): string[] {
  const deps: Array<string | undefined> = [];
  switch (c.type) {
    case 'CATEGORY':
      deps.push(c.parent);
      break;
    case 'LOCATION':
      deps.push(c.parent);
      break;
    case 'ITEM':
      deps.push(c.category, c.baseUnit);
      break;
    case 'CONVERSION':
      deps.push(c.item, c.from, c.to);
      break;
    case 'RECORD_FIELD':
      deps.push(c.recordType);
      break;
    default:
      break;
  }
  return deps.filter((d): d is string => Boolean(d) && !d!.startsWith('std:'));
}

export function topologicalOrder(m: TemplateManifest): TemplateComponent[] {
  const byKey = new Map(m.components.map((c) => [c.key, c]));
  const out: TemplateComponent[] = [];
  const state = new Map<string, 1 | 2>();
  const visit = (c: TemplateComponent, trail: string[]) => {
    const s = state.get(c.key);
    if (s === 2) return;
    if (s === 1) throw new ManifestError(`Template ${m.key}: dependency cycle ${[...trail, c.key].join(' -> ')}`);
    state.set(c.key, 1);
    for (const d of dependenciesOf(c)) visit(byKey.get(d)!, [...trail, c.key]);
    state.set(c.key, 2);
    out.push(c);
  };
  for (const c of m.components) visit(c, []);
  return out;
}

function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    return Object.keys(v as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, k) => {
        acc[k] = canonical((v as Record<string, unknown>)[k]);
        return acc;
      }, {});
  }
  return v;
}

export function manifestHash(m: TemplateManifest): string {
  return createHash('sha256').update(JSON.stringify(canonical(m))).digest('hex');
}

/** Deterministic item code for a template component (stable across retries and workspaces). */
export function templateItemCode(templateKey: string, componentKey: string): string {
  return `TPL-${createHash('sha256').update(`${templateKey}:${componentKey}`).digest('hex').slice(0, 12).toUpperCase()}`;
}
