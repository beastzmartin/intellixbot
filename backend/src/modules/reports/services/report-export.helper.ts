import * as ExcelJS from 'exceljs';
import { neutraliseFormula } from '../center/report-exporters';
import { generateUnicodeReportPdfBuffer } from '../center/report-pdf';

export interface ReportColumnHeader {
  key: string;
  label: string;
  type?: 'string' | 'number' | 'date' | 'boolean';
}

export interface ReportExportMetadata {
  reportName: string;
  reportType: string;
  siteName?: string;
  workspaceName: string;
  dateRangeLabel: string;
  appliedFiltersSummary: string;
  generatedAt: string;
  generatedBy: string;
  totalRows: number;
}

/**
 * Guards against Spreadsheet Formula Injection (`=`, `+`, `-`, `@`, `\t`, `\r`, `\n`, leading whitespace, full-width operators).
 */
export function sanitizeSpreadsheetCell(value: any): any {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();

  const str = String(value);
  const safe = neutraliseFormula(str);
  return safe === str ? str.trim() : safe;
}

function escapeCsvValue(val: any): string {
  const str = val === null || val === undefined ? '' : String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates sanitized CSV with explicit workspace, date-range, and applied filters header rows.
 */
export function generateSanitizedCsv(
  headers: ReportColumnHeader[],
  rows: Record<string, any>[],
  metadata?: ReportExportMetadata,
): Buffer {
  const csvLines: string[] = [];

  if (metadata) {
    csvLines.push(`"Website","${String(sanitizeSpreadsheetCell(metadata.siteName || 'IntellixBot')).replace(/"/g, '""')}"`);
    csvLines.push(`"Report","${String(sanitizeSpreadsheetCell(metadata.reportName)).replace(/"/g, '""')}"`);
    csvLines.push(`"Workspace","${String(sanitizeSpreadsheetCell(metadata.workspaceName)).replace(/"/g, '""')}"`);
    csvLines.push(`"Date Range","${String(sanitizeSpreadsheetCell(metadata.dateRangeLabel)).replace(/"/g, '""')}"`);
    csvLines.push(`"Applied Filters","${String(sanitizeSpreadsheetCell(metadata.appliedFiltersSummary)).replace(/"/g, '""')}"`);
    csvLines.push(`"Generated At","${metadata.generatedAt}"`);
    csvLines.push('');
  }

  csvLines.push(headers.map((h) => escapeCsvValue(h.label)).join(','));

  for (const row of rows) {
    const line = headers.map((h) => {
      const val = sanitizeSpreadsheetCell(row[h.key]);
      return escapeCsvValue(val);
    });
    csvLines.push(line.join(','));
  }

  return Buffer.from(csvLines.join('\r\n'), 'utf8');
}

/**
 * Generates formatted, sanitized multi-column XLSX workbook with metadata banner.
 */
export async function generateSanitizedExcel(
  sheetName: string,
  headers: ReportColumnHeader[],
  rows: Record<string, any>[],
  metadata?: ReportExportMetadata,
): Promise<Buffer> {
  const siteName = metadata?.siteName || 'IntellixBot';
  const workbook = new ExcelJS.Workbook();
  workbook.creator = siteName;
  workbook.company = metadata?.workspaceName || 'Workspace';
  workbook.created = new Date();

  const worksheet = workbook.addWorksheet(sheetName.substring(0, 31) || 'Report');

  if (metadata) {
    worksheet.addRow([`Report: ${sanitizeSpreadsheetCell(metadata.reportName)}`]);
    worksheet.getRow(1).font = { bold: true, size: 13 };
    worksheet.addRow([`Website: ${sanitizeSpreadsheetCell(siteName)} | Workspace: ${sanitizeSpreadsheetCell(metadata.workspaceName)} | Date Range: ${sanitizeSpreadsheetCell(metadata.dateRangeLabel)}`]);
    worksheet.addRow([`Applied Filters: ${sanitizeSpreadsheetCell(metadata.appliedFiltersSummary)} | Generated: ${metadata.generatedAt}`]);
    worksheet.addRow([]);
  }

  const headerRowIndex = metadata ? 5 : 1;
  const headerValues = headers.map((h) => h.label);
  const headerRow = worksheet.getRow(headerRowIndex);
  headerValues.forEach((lbl, idx) => {
    headerRow.getCell(idx + 1).value = lbl;
  });
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E293B' },
  };
  headerRow.height = 24;

  headers.forEach((h, idx) => {
    const col = worksheet.getColumn(idx + 1);
    col.width = Math.max(h.label.length + 5, 16);
  });

  for (const row of rows) {
    const values = headers.map((h) => sanitizeSpreadsheetCell(row[h.key]));
    worksheet.addRow(values);
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

function escapePdfText(input: string): string {
  // Replace non-printable / non-ASCII cleanly with ASCII fallback before PDF escaping
  const ascii = input
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
  return ascii;
}

/**
 * Full Unicode multi-script tabular PDF generator backed by `PdfWriter` and bundled Noto/Anek fonts.
 */
export async function generateStructuredPdfUnicode(
  headers: ReportColumnHeader[],
  rows: Record<string, any>[],
  metadata: ReportExportMetadata,
): Promise<Buffer> {
  return generateUnicodeReportPdfBuffer(headers, rows, metadata);
}

/**
 * Pure TypeScript standards-compliant PDF 1.4 multi-page landscape table generator.
 * Generates clean tabular reports with workspace metadata, date range, applied filters, and pagination.
 */
export function generateStructuredPdf(
  headers: ReportColumnHeader[],
  rows: Record<string, any>[],
  metadata: ReportExportMetadata,
): Buffer {
  // Landscape A4 dimensions in points: 842 x 595
  const pageWidth = 842;
  const pageHeight = 595;
  const margin = 36;
  const contentWidth = pageWidth - margin * 2;
  const maxCols = Math.min(headers.length, 8);
  const visibleHeaders = headers.slice(0, maxCols);
  const colWidth = contentWidth / Math.max(visibleHeaders.length, 1);

  const rowHeight = 20;
  const maxRowsFirstPage = 19;
  const maxRowsNextPage = 23;

  const chunks: Record<string, any>[][] = [];
  if (rows.length === 0) {
    chunks.push([]);
  } else {
    chunks.push(rows.slice(0, maxRowsFirstPage));
    let offset = maxRowsFirstPage;
    while (offset < rows.length) {
      chunks.push(rows.slice(offset, offset + maxRowsNextPage));
      offset += maxRowsNextPage;
    }
  }

  const pageStreams: string[] = chunks.map((chunk, pageIndex) => {
    const cmds: string[] = [];
    const totalPages = chunks.length;

    // Header banner bar on every page
    cmds.push('0.118 0.161 0.231 rg'); // Slate-800
    cmds.push(`${margin} ${pageHeight - 62} ${contentWidth} 32 re f`);

    cmds.push('BT');
    cmds.push('/F2 12 Tf');
    cmds.push('1 1 1 rg');
    cmds.push(`${margin + 10} ${pageHeight - 50} Td`);
    cmds.push(`(${escapePdfText(metadata.reportName.slice(0, 70))}) Tj`);
    cmds.push('ET');

    const siteName = metadata.siteName || 'IntellixBot';
    cmds.push('BT');
    cmds.push('/F1 8 Tf');
    cmds.push('0.85 0.88 0.94 rg');
    cmds.push(`${pageWidth - margin - 230} ${pageHeight - 49} Td`);
    cmds.push(`(${escapePdfText(`${siteName} | ${metadata.workspaceName}`.slice(0, 44))}) Tj`);
    cmds.push('ET');

    let cursorY = pageHeight - 78;

    if (pageIndex === 0) {
      cmds.push('BT');
      cmds.push('/F1 8.5 Tf');
      cmds.push('0.28 0.33 0.41 rg');
      cmds.push(`${margin} ${cursorY} Td`);
      cmds.push(
        `(${escapePdfText(`Date Range: ${metadata.dateRangeLabel}   |   Records: ${metadata.totalRows}   |   By: ${metadata.generatedBy}`)}) Tj`,
      );
      cmds.push('ET');
      cursorY -= 14;

      cmds.push('BT');
      cmds.push('/F1 8 Tf');
      cmds.push('0.39 0.45 0.54 rg');
      cmds.push(`${margin} ${cursorY} Td`);
      cmds.push(
        `(${escapePdfText(`Filters: ${metadata.appliedFiltersSummary.slice(0, 125)}`)}) Tj`,
      );
      cmds.push('ET');
      cursorY -= 14;

      cmds.push('BT');
      cmds.push('/F1 8 Tf');
      cmds.push('0.39 0.45 0.54 rg');
      cmds.push(`${margin} ${cursorY} Td`);
      cmds.push(`(${escapePdfText(`Generated At: ${metadata.generatedAt}`)}) Tj`);
      cmds.push('ET');
      cursorY -= 18;
    } else {
      cursorY -= 8;
    }

    // Table header row
    cmds.push('0.94 0.96 0.98 rg');
    cmds.push(`${margin} ${cursorY - rowHeight + 4} ${contentWidth} ${rowHeight} re f`);
    cmds.push('0.80 0.84 0.89 RG');
    cmds.push(`0.5 w ${margin} ${cursorY - rowHeight + 4} ${contentWidth} ${rowHeight} re S`);

    const maxCharsPerCell = Math.max(8, Math.floor((colWidth - 8) / 4.6));
    visibleHeaders.forEach((h, colIdx) => {
      const x = margin + colIdx * colWidth + 4;
      cmds.push('BT');
      cmds.push('/F2 8 Tf');
      cmds.push('0.12 0.16 0.23 rg');
      cmds.push(`${x.toFixed(1)} ${cursorY - 10} Td`);
      cmds.push(`(${escapePdfText(h.label.slice(0, maxCharsPerCell))}) Tj`);
      cmds.push('ET');
    });

    cursorY -= rowHeight;

    if (chunk.length === 0) {
      cmds.push('BT');
      cmds.push('/F1 9 Tf');
      cmds.push('0.4 0.45 0.52 rg');
      cmds.push(`${margin + 10} ${cursorY - 18} Td`);
      cmds.push('(No matching records found for selected criteria.) Tj');
      cmds.push('ET');
    } else {
      chunk.forEach((row, rIdx) => {
        if (rIdx % 2 === 1) {
          cmds.push('0.98 0.985 0.995 rg');
          cmds.push(`${margin} ${cursorY - rowHeight + 4} ${contentWidth} ${rowHeight} re f`);
        }
        cmds.push('0.90 0.92 0.95 RG');
        cmds.push(`0.3 w ${margin} ${cursorY - rowHeight + 4} m ${margin + contentWidth} ${cursorY - rowHeight + 4} l S`);

        visibleHeaders.forEach((h, colIdx) => {
          const x = margin + colIdx * colWidth + 4;
          const rawVal = row[h.key];
          const textVal = rawVal === null || rawVal === undefined ? '-' : String(rawVal);
          cmds.push('BT');
          cmds.push('/F1 7.5 Tf');
          cmds.push('0.15 0.20 0.27 rg');
          cmds.push(`${x.toFixed(1)} ${cursorY - 10} Td`);
          cmds.push(`(${escapePdfText(textVal.slice(0, maxCharsPerCell))}) Tj`);
          cmds.push('ET');
        });
        cursorY -= rowHeight;
      });
    }

    // Footer
    cmds.push('BT');
    cmds.push('/F1 8 Tf');
    cmds.push('0.5 0.55 0.62 rg');
    cmds.push(`${margin} 22 Td`);
    cmds.push(
      `(${escapePdfText(`${metadata.siteName || 'IntellixBot'} Reports & Analytics  |  Page ${pageIndex + 1} of ${totalPages}`)}) Tj`,
    );
    cmds.push('ET');

    return cmds.join('\n');
  });

  // Build PDF object graph cleanly
  // Obj 1: Catalog, Obj 2: Pages, Obj 3: F1 Helvetica, Obj 4: F2 Helvetica-Bold
  // For each page i: Obj (5 + 2*i) = Page, Obj (6 + 2*i) = Contents stream
  const objects: string[] = [];
  const pageObjectIds: number[] = [];

  for (let i = 0; i < pageStreams.length; i++) {
    pageObjectIds.push(5 + i * 2);
  }

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjectIds.length} >>\nendobj\n`,
  );
  objects.push(
    `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n`,
  );
  objects.push(
    `4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n`,
  );

  pageStreams.forEach((streamContent, idx) => {
    const pageObjId = 5 + idx * 2;
    const contentObjId = 6 + idx * 2;
    const streamBytes = Buffer.byteLength(streamContent, 'utf8');
    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${streamBytes} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
    );
  });

  let pdfBody = '%PDF-1.4\n';
  const offsets: number[] = [0];

  for (const objStr of objects) {
    offsets.push(Buffer.byteLength(pdfBody, 'utf8'));
    pdfBody += objStr;
  }

  const xrefOffset = Buffer.byteLength(pdfBody, 'utf8');
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }

  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdfBody + xref + trailer, 'utf8');
}
