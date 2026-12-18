import { BadRequestException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import {
  DEFAULT_ACTIVE_WORKSPACE_MODULES,
  OPT_IN_WORKSPACE_MODULES,
  PermissionKey,
  getModuleForPermissionKey,
} from '../../src/modules/rbac/constants/permissions.constant';
import {
  RESOURCE_MODULE_REGISTRY,
  RESOURCE_PRESETS,
  isSafeResourceFieldEvolution,
  slugifyResourceKey,
  validateSafeRegexPattern,
} from '../../src/modules/resources/resources.constants';
import {
  assertSafeXlsxArchive,
  generateResourceExportBuffer,
  neutralizeSpreadsheetOutputCell,
  parseBoundedSpreadsheet,
} from '../../src/modules/resources/spreadsheet-security.util';
import { CATALOG_BY_KEY } from '../../src/modules/saas/core/catalog';
import { InventoryUomsService } from '../../src/modules/inventory/services/inventory-uoms.service';

describe('Universal Resource Foundation — Unit & Security Suites', () => {
  it('keeps records and inventory strictly opt-in and excludes them from default workspace modules', () => {
    expect(OPT_IN_WORKSPACE_MODULES).toContain('records');
    expect(OPT_IN_WORKSPACE_MODULES).toContain('inventory');
    expect(DEFAULT_ACTIVE_WORKSPACE_MODULES).not.toContain('records');
    expect(DEFAULT_ACTIVE_WORKSPACE_MODULES).not.toContain('inventory');

    expect(getModuleForPermissionKey(PermissionKey.RECORDS_READ)).toBe('records');
    expect(getModuleForPermissionKey(PermissionKey.INVENTORY_ITEMS_CREATE)).toBe('inventory');
    expect(getModuleForPermissionKey(PermissionKey.RESOURCES_SETTINGS_MANAGE)).toBeNull();
  });

  it('marks future phases (assets, procurement, batches/serials/counts) as non-activatable and the Prompt 02 stock ledger as available', () => {
    const assets = RESOURCE_MODULE_REGISTRY.find((m) => m.key === 'assets');
    const procurement = RESOURCE_MODULE_REGISTRY.find((m) => m.key === 'procurement');
    const inv = RESOURCE_MODULE_REGISTRY.find((m) => m.key === 'inventory');
    const ledgerFeat = inv?.features.find((f) => f.key === 'inventory_stock_ledger');

    expect(assets?.activatable).toBe(false);
    expect(assets?.availabilityState).toBe('NOT_YET_AVAILABLE');
    expect(procurement?.activatable).toBe(false);
    expect(procurement?.availabilityState).toBe('NOT_YET_AVAILABLE');
    expect(ledgerFeat?.activatable).toBe(true);
    expect(CATALOG_BY_KEY.get('inventory_stock_ledger')?.available).toBe(true);
    for (const key of ['inventory_batches', 'inventory_serials', 'inventory_stock_counts']) {
      expect(inv?.features.find((f) => f.key === key)?.activatable).toBe(false);
      expect(CATALOG_BY_KEY.get(key)?.available).toBe(false);
    }
  });

  it('registers all required resource limits and presets cleanly', () => {
    for (const limitKey of [
      'records_types_max',
      'records_max',
      'records_custom_fields_max',
      'inventory_items_max',
      'inventory_variants_max',
      'inventory_locations_max',
      'resource_import_rows_max',
    ]) {
      const def = CATALOG_BY_KEY.get(limitKey);
      expect(def).toBeDefined();
      expect(def?.kind).toBe('LIMIT');
    }
    expect(RESOURCE_PRESETS.SIMPLE.settings.uiComplexity).toBe('SIMPLE');
    expect(RESOURCE_PRESETS.PROFESSIONAL.enabledFeatures).toContain('records_deduplication');
    expect(RESOURCE_PRESETS.ENTERPRISE.settings.enforceUniqueItemNames).toBe(true);
  });

  it('blocks catastrophic ReDoS regex patterns while accepting safe patterns', () => {
    expect(validateSafeRegexPattern('^[A-Z]{2,4}-[0-9]{4}$')).toBe('^[A-Z]{2,4}-[0-9]{4}$');
    expect(() => validateSafeRegexPattern('(a+)+$')).toThrow(BadRequestException);
    expect(() => validateSafeRegexPattern('(.*)*foo')).toThrow(BadRequestException);
    expect(() => validateSafeRegexPattern('([a-z]+){2,}')).toThrow(BadRequestException);
    expect(() => validateSafeRegexPattern('(a)\\1')).toThrow(BadRequestException);
    expect(() => validateSafeRegexPattern('^(?=abc)def$')).toThrow(BadRequestException);
    expect(() => validateSafeRegexPattern('a'.repeat(121))).toThrow(BadRequestException);
  });

  it('enforces safe field type evolution and rejects destructive type narrowing', () => {
    expect(isSafeResourceFieldEvolution('NUMBER', 'DECIMAL')).toBe(true);
    expect(isSafeResourceFieldEvolution('TEXT', 'LONG_TEXT')).toBe(true);
    expect(isSafeResourceFieldEvolution('EMAIL', 'TEXT')).toBe(true);
    expect(isSafeResourceFieldEvolution('DATE', 'DATETIME')).toBe(true);

    expect(isSafeResourceFieldEvolution('TEXT', 'NUMBER')).toBe(false);
    expect(isSafeResourceFieldEvolution('BOOLEAN', 'DATE')).toBe(false);
    expect(isSafeResourceFieldEvolution('MULTISELECT', 'NUMBER')).toBe(false);
  });

  it('slugifies custom keys into valid schema identifiers', () => {
    expect(slugifyResourceKey('GSTIN Number')).toBe('gstin_number');
    expect(slugifyResourceKey('123 Code')).toBe('f_123_code');
    expect(slugifyResourceKey('   ')).toBe('field');
  });

  it('blocks macro-enabled formats, invalid PKZIPs, path traversal, and zip decompression bombs', async () => {
    await expect(
      parseBoundedSpreadsheet(Buffer.from('dummy'), 'evil.xlsm', 'application/vnd.ms-excel.sheet.macroEnabled.12'),
    ).rejects.toThrow(BadRequestException);

    // Craft minimal central directory with vbaProject.bin entry to prove macro archive rejection
    const buildFakeZip = (entryName: string, compSize: number, uncompSize: number) => {
      const nameBuf = Buffer.from(entryName, 'utf8');
      const localHeader = Buffer.alloc(30 + nameBuf.length);
      localHeader.writeUInt32LE(0x04034b50, 0);
      nameBuf.copy(localHeader, 30);

      const cdEntry = Buffer.alloc(46 + nameBuf.length);
      cdEntry.writeUInt32LE(0x02014b50, 0);
      cdEntry.writeUInt32LE(compSize, 20);
      cdEntry.writeUInt32LE(uncompSize, 24);
      cdEntry.writeUInt16LE(nameBuf.length, 28);
      nameBuf.copy(cdEntry, 46);

      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(1, 10);
      eocd.writeUInt32LE(cdEntry.length, 12);
      eocd.writeUInt32LE(localHeader.length, 16);

      return Buffer.concat([localHeader, cdEntry, eocd]);
    };

    expect(() => assertSafeXlsxArchive(buildFakeZip('xl/vbaProject.bin', 100, 200))).toThrow(BadRequestException);
    expect(() => assertSafeXlsxArchive(buildFakeZip('../../etc/passwd', 100, 200))).toThrow(BadRequestException);
    // 50 MB uncompressed in tiny zip -> decompression bomb
    expect(() => assertSafeXlsxArchive(buildFakeZip('xl/worksheets/sheet1.xml', 100, 50 * 1024 * 1024))).toThrow(
      BadRequestException,
    );
  });

  it('neutralizes spreadsheet formula injection in CSV & XLSX exports while round-tripping clean XLSX', async () => {
    expect(neutralizeSpreadsheetOutputCell('=SUM(A1:A5)')).toMatch(/^'/);
    expect(neutralizeSpreadsheetOutputCell('+cmd|"/C calc"!A0')).toMatch(/^'/);
    expect(neutralizeSpreadsheetOutputCell('-1+1')).toMatch(/^'/);
    expect(neutralizeSpreadsheetOutputCell('@SUM(1,2)')).toMatch(/^'/);

    const exported = await generateResourceExportBuffer({
      format: 'xlsx',
      sheetName: 'Records',
      headers: [
        { key: 'title', label: 'Title' },
        { key: 'notes', label: 'Notes' },
      ],
      rows: [{ title: 'Acme', notes: '=HYPERLINK("https://evil.example")' }],
      workspaceName: 'Test WS',
      reportName: 'Export',
      generatedBy: 'tester',
    });
    expect(exported.extension).toBe('xlsx');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(exported.buffer as any);
    const sheet = wb.worksheets[0];
    let foundEscapedFormula = false;
    sheet.eachRow((row) => {
      row.eachCell((cell) => {
        if (String(cell.value || '').includes("'=HYPERLINK")) {
          foundEscapedFormula = true;
        }
      });
    });
    expect(foundEscapedFormula).toBe(true);

    // Valid CSV bounded parse test
    const parsed = await parseBoundedSpreadsheet(
      Buffer.from('title,primaryEmail\n"Acme Corp",acme@example.com\n"Beta LLC",beta@example.com\n', 'utf8'),
      'vendors.csv',
      'text/csv',
      10,
    );
    expect(parsed.format).toBe('csv');
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0].title).toBe('Acme Corp');
  });

  it('computes exact multi-hop Decimal UOM conversions and honors item-specific overrides', async () => {
    const fakePrisma: any = {
      unitOfMeasure: {
        findFirst: jest.fn(({ where }: any) => {
          const map: Record<string, any> = {
            pcs: { id: 'pcs', code: 'PCS', symbol: 'pc', decimalPrecision: 0 },
            box: { id: 'box', code: 'BOX', symbol: 'box', decimalPrecision: 2 },
            case: { id: 'case', code: 'CASE', symbol: 'cs', decimalPrecision: 4 },
          };
          return Promise.resolve(map[where.id] || null);
        }),
      },
      unitConversion: {
        findMany: jest.fn(({ where }: any) => {
          const rows = [
            { itemId: null, fromUomId: 'box', toUomId: 'pcs', factor: '12', isActive: true },
            { itemId: null, fromUomId: 'case', toUomId: 'box', factor: '10', isActive: true },
            // Item-specific override: 1 BOX = 24 PCS for special item
            { itemId: 'item-1', fromUomId: 'box', toUomId: 'pcs', factor: '24', isActive: true },
          ];
          if (where?.OR) {
            const allowedItems = where.OR.map((o: any) => o.itemId);
            return Promise.resolve(rows.filter((r) => allowedItems.includes(r.itemId)));
          }
          return Promise.resolve(rows.filter((r) => r.itemId === (where?.itemId ?? null)));
        }),
      },
    };
    const svc = new InventoryUomsService(fakePrisma, {} as any, {} as any, {} as any);

    const globalConv = await svc.convertQuantity('ws-1', {
      fromUomId: 'case',
      toUomId: 'pcs',
      quantity: '0.1',
    });
    expect(globalConv.convertedQuantity).toBe('12');

    const itemOverrideConv = await svc.convertQuantity('ws-1', {
      itemId: 'item-1',
      fromUomId: 'box',
      toUomId: 'pcs',
      quantity: '1.5',
    });
    expect(itemOverrideConv.convertedQuantity).toBe('36');
  });
});
