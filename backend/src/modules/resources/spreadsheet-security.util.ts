import { BadRequestException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { parseCsvText, sanitizeImportedText } from '../hr/domain/attendance-operations.domain';
import { neutraliseFormula } from '../reports/center/report-exporters';
import { generateSanitizedCsv, generateSanitizedExcel, ReportColumnHeader } from '../reports/services/report-export.helper';

export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_XLSX_UNCOMPRESSED_BYTES = 35 * 1024 * 1024; // 35 MB decompression ceiling
export const MAX_XLSX_COMPRESSION_RATIO = 40;
export const MAX_XLSX_ENTRIES = 250;
export const MAX_IMPORT_COLUMNS = 250;
export const HARD_MAX_IMPORT_ROWS = 50_000;

/**
 * Inspects PKZIP headers before inflating an XLSX archive in ExcelJS.
 * Blocks decompression bombs, excessive archive entries, and VBA macros.
 */
export function assertSafeXlsxArchive(buf: Buffer): void {
  if (!buf || buf.length < 30 || buf.readUInt32LE(0) !== 0x04034b50) {
    throw new BadRequestException({
      code: 'INVALID_XLSX_ARCHIVE',
      message: 'Uploaded file is not a valid XLSX OpenXML archive.',
    });
  }

  // Locate End of Central Directory (PK\x05\x06) scanning backwards within tail 65KB
  const minOff = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOff; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new BadRequestException({
      code: 'INVALID_XLSX_ARCHIVE',
      message: 'Malformed XLSX archive structure (missing directory trailer).',
    });
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);

  if (totalEntries > MAX_XLSX_ENTRIES || cdOffset + cdSize > buf.length) {
    throw new BadRequestException({
      code: 'UNSAFE_SPREADSHEET_ARCHIVE',
      message: `XLSX archive contains too many entries (${totalEntries}) or invalid directory bounds.`,
    });
  }

  let cursor = cdOffset;
  let totalUncompressed = 0;
  let totalCompressed = 0;
  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new BadRequestException({
        code: 'INVALID_XLSX_ARCHIVE',
        message: 'Corrupted XLSX central directory entry.',
      });
    }
    const compSize = buf.readUInt32LE(cursor + 20);
    const uncompSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);

    const entryName = buf
      .subarray(cursor + 46, cursor + 46 + nameLen)
      .toString('utf8')
      .toLowerCase();

    if (entryName.includes('vbaproject.bin') || entryName.includes('activex') || entryName.endsWith('.bin')) {
      throw new BadRequestException({
        code: 'UNSAFE_MACRO_WORKBOOK',
        message: 'Macro-enabled or binary embedded spreadsheets are rejected.',
      });
    }
    if (entryName.includes('..')) {
      throw new BadRequestException({
        code: 'UNSAFE_SPREADSHEET_ARCHIVE',
        message: 'Invalid path traversal entry detected in XLSX archive.',
      });
    }

    totalCompressed += Math.max(compSize, 1);
    totalUncompressed += uncompSize;
    if (totalUncompressed > MAX_XLSX_UNCOMPRESSED_BYTES) {
      throw new BadRequestException({
        code: 'DECOMPRESSION_BOMB_DETECTED',
        message: 'Spreadsheet expands beyond the safe uncompressed limit (35 MB).',
      });
    }

    cursor += 46 + nameLen + extraLen + commentLen;
  }

  const ratio = totalUncompressed / Math.max(totalCompressed, buf.length, 1);
  if (totalUncompressed > 1024 * 1024 && ratio > MAX_XLSX_COMPRESSION_RATIO) {
    throw new BadRequestException({
      code: 'DECOMPRESSION_BOMB_DETECTED',
      message: 'Spreadsheet compression ratio exceeds safety ceiling.',
    });
  }
}

export async function parseBoundedSpreadsheet(
  buffer: Buffer,
  fileName: string,
  mimeType: string,
  maxRows: number = HARD_MAX_IMPORT_ROWS,
): Promise<{ format: 'csv' | 'xlsx'; headers: string[]; rows: Array<Record<string, string>> }> {
  if (!buffer || buffer.length === 0) {
    throw new BadRequestException({ code: 'EMPTY_FILE', message: 'Uploaded file is empty.' });
  }
  if (buffer.length > MAX_IMPORT_FILE_BYTES) {
    throw new BadRequestException({
      code: 'FILE_TOO_LARGE',
      message: `Import file exceeds maximum allowed size (${MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MB).`,
    });
  }

  const lower = fileName.toLowerCase();
  if (/\.(xlsm|xlsb|exe|bat|cmd|ps1|sh)$/.test(lower)) {
    throw new BadRequestException({
      code: 'UNSUPPORTED_SPREADSHEET_FORMAT',
      message: 'Only .csv and .xlsx files are supported; macro workbooks (.xlsm/.xlsb) are blocked.',
    });
  }

  const effectiveLimit = Math.min(Math.max(1, maxRows), HARD_MAX_IMPORT_ROWS);

  if (lower.endsWith('.xlsx') || mimeType.includes('spreadsheetml')) {
    assertSafeXlsxArchive(buffer);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);
    const sheet = wb.worksheets[0];
    if (!sheet) {
      throw new BadRequestException({ code: 'EMPTY_WORKBOOK', message: 'Workbook has no worksheets.' });
    }

    const headers: string[] = [];
    const headerRow = sheet.getRow(1);
    const colCount = Math.min(headerRow.cellCount || 0, MAX_IMPORT_COLUMNS + 1);
    if (colCount > MAX_IMPORT_COLUMNS) {
      throw new BadRequestException({
        code: 'TOO_MANY_COLUMNS',
        message: `Spreadsheet cannot exceed ${MAX_IMPORT_COLUMNS} columns.`,
      });
    }
    for (let c = 1; c <= colCount; c += 1) {
      const val = sanitizeImportedText(headerRow.getCell(c).text ?? headerRow.getCell(c).value);
      if (val) headers[c - 1] = val;
    }
    const cleanHeaders = headers.filter(Boolean);
    if (cleanHeaders.length === 0) {
      throw new BadRequestException({ code: 'MISSING_HEADERS', message: 'First worksheet row must contain column headers.' });
    }

    const rows: Array<Record<string, string>> = [];
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber === 1) return;
      if (rows.length >= effectiveLimit) {
        throw new BadRequestException({
          code: 'IMPORT_ROW_LIMIT_EXCEEDED',
          message: `Spreadsheet exceeds maximum allowed ${effectiveLimit} rows for this workspace plan.`,
        });
      }
      const record: Record<string, string> = {};
      let nonEmpty = false;
      for (let c = 1; c <= headers.length; c += 1) {
        const key = headers[c - 1];
        if (!key) continue;
        const cell = row.getCell(c);
        const rawVal = cell.value instanceof Date ? cell.value.toISOString().slice(0, 10) : (cell.text ?? cell.value);
        const text = rawVal === null || rawVal === undefined ? '' : String(rawVal).replace(/\u0000/g, '').trim();
        if (text) nonEmpty = true;
        record[key] = text;
      }
      if (nonEmpty) rows.push(record);
    });

    return { format: 'xlsx', headers: cleanHeaders, rows };
  }

  // CSV path
  if (!lower.endsWith('.csv') && !mimeType.includes('csv') && !mimeType.includes('text/plain')) {
    throw new BadRequestException({
      code: 'UNSUPPORTED_FILE_TYPE',
      message: 'Please upload a valid .csv or .xlsx file.',
    });
  }

  const text = buffer.toString('utf8').replace(/\u0000/g, '');
  const parsed = parseCsvText(text);
  if (parsed.headers.length === 0) {
    throw new BadRequestException({ code: 'MISSING_HEADERS', message: 'CSV file must contain a header row.' });
  }
  if (parsed.headers.length > MAX_IMPORT_COLUMNS) {
    throw new BadRequestException({
      code: 'TOO_MANY_COLUMNS',
      message: `CSV cannot exceed ${MAX_IMPORT_COLUMNS} columns.`,
    });
  }
  if (parsed.rows.length > effectiveLimit) {
    throw new BadRequestException({
      code: 'IMPORT_ROW_LIMIT_EXCEEDED',
      message: `CSV has ${parsed.rows.length} rows, exceeding the plan cap of ${effectiveLimit} rows.`,
    });
  }
  return { format: 'csv', headers: parsed.headers, rows: parsed.rows };
}

export function neutralizeSpreadsheetOutputCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (val instanceof Date) return val.toISOString();
  return neutraliseFormula(String(val));
}

export async function generateResourceExportBuffer(params: {
  format: 'csv' | 'xlsx';
  sheetName: string;
  headers: ReportColumnHeader[];
  rows: Array<Record<string, unknown>>;
  workspaceName: string;
  reportName: string;
  generatedBy: string;
}): Promise<{ buffer: Buffer; contentType: string; extension: 'csv' | 'xlsx' }> {
  const safeRows = params.rows.map((r) => {
    const out: Record<string, unknown> = {};
    for (const h of params.headers) {
      out[h.key] = neutralizeSpreadsheetOutputCell(r[h.key]);
    }
    return out;
  });

  const metadata = {
    reportName: params.reportName,
    reportType: params.sheetName,
    siteName: 'IntellixBot',
    workspaceName: params.workspaceName,
    dateRangeLabel: 'Current Snapshot',
    appliedFiltersSummary: 'Workspace & RBAC Scoped',
    generatedAt: new Date().toISOString(),
    generatedBy: params.generatedBy,
    totalRows: safeRows.length,
  };

  if (params.format === 'xlsx') {
    const buffer = await generateSanitizedExcel(params.sheetName, params.headers, safeRows, metadata);
    return {
      buffer,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      extension: 'xlsx',
    };
  }

  const buffer = generateSanitizedCsv(params.headers, safeRows, metadata);
  return {
    buffer,
    contentType: 'text/csv; charset=utf-8',
    extension: 'csv',
  };
}
