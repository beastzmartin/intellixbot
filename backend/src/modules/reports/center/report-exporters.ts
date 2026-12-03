import * as fs from 'fs';
import { once } from 'events';
import { finished } from 'stream/promises';
import * as ExcelJS from 'exceljs';
import { getZonedParts } from '../../../common/utils/timezone-date.util';
import { Cell, ColumnType } from './report-columns.registry';
import { ReportFormat } from './report-config';
import type { Chart, InsightTable, Metric } from './report-insights.service';
import { PdfExtras, PdfWriter } from './report-pdf';
import { PlannedColumn } from './report-query.service';

export interface ReportFileInfo {
  name: string;
  siteName?: string;
  siteTagline?: string | null;
  workspace: string;
  reportType: string;
  period: string;
  dateBasis: string;
  timezone: string;
  generatedBy: string;
  generatedAt: Date;
  filters: string[];
  summary?: { metrics: Metric[]; charts: Chart[]; groups: InsightTable | null };
  /** AI insights written from `summary`, each finding with the figures it rests on. */
  aiInsights?: FileInsights | null;
}

export interface FileInsights {
  siteName: string;
  headline: string;
  executiveSummary: string;
  findings: Array<{ title: string; summary: string; evidence: string[] }>;
  recommendations: Array<{ title: string; detail: string; priority: string; evidence: string[] }>;
  dataGaps: string[];
  note: string;
}

export const MIME: Record<ReportFormat, string> = {
  CSV: 'text/csv; charset=utf-8',
  XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  PDF: 'application/pdf',
};

/** Excel allows 1,048,576 rows per sheet; further rows continue on the next sheet. */
export const MAX_SHEET_ROWS = 1_000_000;
const MAX_CELL = 32_000;

/**
 * Text that a spreadsheet would run as a formula gets a leading apostrophe. Leading spaces, control characters and
 * full-width signs count too, because some programs drop or convert them first.
 */
export function neutraliseFormula(text: string): string {
  // eslint-disable-next-line no-control-regex
  return /^[\s\u0000-  ​﻿]*[=+\-@|＝＋－＠]/.test(text) || /^[\t\r\n]/.test(text)
    ? `'${text}`
    : text;
}

const clip = (s: string): string => (s.length > MAX_CELL ? `${s.slice(0, MAX_CELL - 1)}…` : s);

export function formatDuration(totalSeconds: number): string {
  const s = Math.round(Math.abs(totalSeconds));
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${totalSeconds < 0 ? '-' : ''}${two(Math.floor(s / 3600))}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
}

/** Local wall-clock time in the report's time zone. */
export function formatLocal(isoValue: string, type: ColumnType, timezone: string): string {
  const z = getZonedParts(new Date(isoValue), timezone);
  const two = (n: number): string => String(n).padStart(2, '0');
  const d = `${z.year}-${two(z.month)}-${two(z.day)}`;
  return type === 'date' ? d : `${d} ${two(z.hour)}:${two(z.minute)}`;
}

/** Neutralised text of a cell, for CSV. Numbers stay numbers. */
export function cellText(v: Cell, type: ColumnType, timezone: string): string {
  if (v === null || v === undefined) return '';
  switch (type) {
    case 'number':
    case 'percent':
      return typeof v === 'number' ? String(v) : neutraliseFormula(clip(String(v)));
    case 'duration':
      return typeof v === 'number' ? formatDuration(v) : neutraliseFormula(String(v));
    case 'boolean':
      return v ? 'Yes' : 'No';
    case 'date':
    case 'datetime':
      return formatLocal(String(v), type, timezone);
    default:
      return neutraliseFormula(clip(String(v)));
  }
}

export function csvField(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export interface ReportWriter {
  write(rows: Cell[][]): Promise<void>;
  finish(): Promise<void>;
  /** Releases the file after a failure. Never throws. */
  abort(): Promise<void>;
}

export function createWriter(
  format: ReportFormat,
  filePath: string,
  columns: PlannedColumn[],
  info: ReportFileInfo,
  options: { bom: boolean; maxSheetRows?: number; pdf?: PdfExtras },
): ReportWriter {
  if (format === 'CSV') return new CsvWriter(filePath, columns, info.timezone, options.bom);
  if (format === 'PDF') return new PdfWriter(filePath, columns, info, options.pdf!);
  return new XlsxWriter(filePath, columns, info, options.maxSheetRows ?? MAX_SHEET_ROWS);
}

class CsvWriter implements ReportWriter {
  private readonly out: fs.WriteStream;
  private failed: Error | null = null;
  private started = false;

  constructor(
    filePath: string,
    private readonly columns: PlannedColumn[],
    private readonly timezone: string,
    private readonly bom: boolean,
  ) {
    this.out = fs.createWriteStream(filePath, { encoding: 'utf8', mode: 0o600 });
    this.out.on('error', (e) => (this.failed = e));
  }

  private async push(text: string): Promise<void> {
    if (this.failed) throw this.failed;
    if (!this.out.write(text)) await once(this.out, 'drain');
  }

  private async header(): Promise<void> {
    if (this.started) return;
    this.started = true;
    const labels = this.columns.map((c) => csvField(neutraliseFormula(c.label))).join(',');
    await this.push(`${this.bom ? '﻿' : ''}${labels}\r\n`);
  }

  async write(rows: Cell[][]): Promise<void> {
    await this.header();
    const lines = rows.map((r) =>
      this.columns.map((c, i) => csvField(cellText(r[i], c.type, this.timezone))).join(','),
    );
    if (lines.length) await this.push(`${lines.join('\r\n')}\r\n`);
  }

  async finish(): Promise<void> {
    await this.header();
    this.out.end();
    await finished(this.out);
  }

  async abort(): Promise<void> {
    this.out.destroy();
  }
}

class XlsxWriter implements ReportWriter {
  private readonly book: ExcelJS.stream.xlsx.WorkbookWriter;
  private readonly out: fs.WriteStream;
  private sheet: ExcelJS.Worksheet | null = null;
  private sheetNumber = 0;
  private sheetRows = 0;
  private total = 0;

  constructor(
    filePath: string,
    private readonly columns: PlannedColumn[],
    private readonly info: ReportFileInfo,
    private readonly maxRows: number,
  ) {
    this.out = fs.createWriteStream(filePath, { mode: 0o600 });
    this.out.on('error', () => undefined); // Surfaces through commit()
    this.book = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: this.out,
      useStyles: true,
      useSharedStrings: false,
    });
    this.book.creator = info.siteName || 'IntellixBot';
    this.book.company = info.workspace;
    this.book.created = info.generatedAt;
  }

  private width(c: PlannedColumn): number {
    const base: Partial<Record<ColumnType, number>> = {
      datetime: 18,
      date: 13,
      duration: 14,
      number: 12,
      percent: 12,
      boolean: 10,
      url: 40,
    };
    const wide = [
      'title',
      'description',
      'completion_notes',
      'session_notes',
      'request_title',
    ].includes(c.key)
      ? 42
      : 20;
    return Math.min(60, Math.max(base[c.type] ?? wide, c.label.length + 4));
  }

  private format(type: ColumnType): string | undefined {
    const f: Partial<Record<ColumnType, string>> = {
      datetime: 'yyyy-mm-dd hh:mm',
      date: 'yyyy-mm-dd',
      duration: '[h]:mm:ss',
      percent: '0.0"%"',
    };
    return f[type];
  }

  private openSheet(): ExcelJS.Worksheet {
    if (this.sheet) this.closeSheet();
    this.sheetNumber++;
    this.sheetRows = 0;
    const sheet = this.book.addWorksheet(
      this.sheetNumber === 1 ? 'Report' : `Report ${this.sheetNumber}`,
      {
        views: [{ state: 'frozen', ySplit: 1 }],
      },
    );
    sheet.columns = this.columns.map((c) => ({
      header: neutraliseFormula(c.label),
      width: this.width(c),
      style: this.format(c.type) ? { numFmt: this.format(c.type)! } : {},
    }));
    const header = sheet.getRow(1);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    header.alignment = { vertical: 'middle' };
    header.height = 22;
    header.commit();
    this.sheet = sheet;
    return sheet;
  }

  private closeSheet(): void {
    if (!this.sheet) return;
    this.sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: this.sheetRows + 1, column: this.columns.length },
    };
    this.sheet.commit();
    this.sheet = null;
  }

  private value(v: Cell, type: ColumnType): ExcelJS.CellValue {
    if (v === null || v === undefined) return null;
    if (type === 'date' || type === 'datetime') {
      // Spreadsheets have no time zone, so the cell holds the local wall-clock time
      const z = getZonedParts(new Date(String(v)), this.info.timezone);
      return new Date(
        Date.UTC(
          z.year,
          z.month - 1,
          z.day,
          type === 'date' ? 0 : z.hour,
          type === 'date' ? 0 : z.minute,
        ),
      );
    }
    if (type === 'duration' && typeof v === 'number') return v < 0 ? formatDuration(v) : v / 86_400;
    if (type === 'boolean') return v ? 'Yes' : 'No';
    return typeof v === 'number' ? v : neutraliseFormula(clip(String(v)));
  }

  async write(rows: Cell[][]): Promise<void> {
    for (const row of rows) {
      const sheet = !this.sheet || this.sheetRows >= this.maxRows ? this.openSheet() : this.sheet;
      sheet.addRow(this.columns.map((c, i) => this.value(row[i], c.type))).commit();
      this.sheetRows++;
      this.total++;
    }
    // Lets other requests run and the file stream drain between batches
    await new Promise((r) => setImmediate(r));
  }

  private insightsSheet(): void {
    const ai = this.info.aiInsights;
    if (!ai) return;
    const sheet = this.book.addWorksheet('AI insights');
    sheet.columns = [{ width: 28 }, { width: 90 }, { width: 50 }];
    const add = (cells: string[], bold = false): void => {
      const row = sheet.addRow(cells.map((c) => neutraliseFormula(c)));
      row.alignment = { wrapText: true, vertical: 'top' };
      if (bold) row.font = { bold: true };
      row.commit();
    };
    add([`AI insights by ${ai.siteName}`, ai.headline], true);
    add(['Executive summary', ai.executiveSummary]);
    add([]);
    add(['Finding', 'What the figures show', 'Based on'], true);
    for (const f of ai.findings) add([f.title, f.summary, f.evidence.join('; ')]);
    if (ai.recommendations.length) {
      add([]);
      add(['Recommendation', 'Detail', 'Based on'], true);
      for (const r of ai.recommendations) add([`${r.title} (${r.priority.toLowerCase()})`, r.detail, r.evidence.join('; ')]);
    }
    if (ai.dataGaps.length) {
      add([]);
      add(['Data gaps', ai.dataGaps.join(' ')]);
    }
    add([]);
    add(['Note', ai.note]);
    sheet.commit();
  }

  private summarySheet(): void {
    const s = this.info.summary;
    if (!s || (!s.metrics.length && !s.groups)) return;
    const sheet = this.book.addWorksheet('Summary');
    sheet.columns = [
      { width: 34 },
      { width: 18 },
      { width: 60 },
      ...Array.from({ length: 6 }, () => ({ width: 16 })),
    ];
    const value = (v: Cell, type: ColumnType | Metric['type']): ExcelJS.CellValue =>
      v === null ? 'Not available' : this.value(v, type);
    const bold = (cells: ExcelJS.CellValue[]): void => {
      const row = sheet.addRow(cells);
      row.font = { bold: true };
      row.commit();
    };
    const siteName = this.info.siteName || 'IntellixBot';
    bold([neutraliseFormula(siteName), neutraliseFormula(this.info.name), neutraliseFormula(`Workspace: ${this.info.workspace}`)]);
    sheet.addRow([]).commit();
    bold(['Figure', 'Value', 'How it is counted']);
    for (const m of s.metrics) {
      const row = sheet.addRow([neutraliseFormula(m.label), value(m.value, m.type), m.help ?? '']);
      const f = this.format(m.type);
      if (f && m.value !== null) row.getCell(2).numFmt = f;
      row.commit();
    }
    for (const c of s.charts) {
      sheet.addRow([]).commit();
      bold([neutraliseFormula(c.title), ...c.series]);
      for (const p of c.points) {
        const row = sheet.addRow([
          neutraliseFormula(p.label),
          this.value(p.value, c.format),
          ...(c.series.length > 1 ? [this.value(p.value2 ?? 0, c.format)] : []),
        ]);
        const f = this.format(c.format);
        if (f) [2, 3].forEach((i) => (row.getCell(i).numFmt = f));
        row.commit();
      }
    }
    if (s.groups) {
      sheet.addRow([]).commit();
      bold([s.groups.labelHeading, ...s.groups.columns.map((c) => c.label)]);
      for (const r of s.groups.rows) {
        const row = sheet.addRow([
          neutraliseFormula(r.label),
          ...r.cells.map((v, i) => this.value(v, s.groups!.columns[i].type)),
        ]);
        s.groups.columns.forEach((c, i) => {
          const f = this.format(c.type);
          if (f) row.getCell(i + 2).numFmt = f;
        });
        row.commit();
      }
    }
    sheet.commit();
  }

  async finish(): Promise<void> {
    if (!this.sheet) this.openSheet();
    this.closeSheet();
    this.summarySheet();
    this.insightsSheet();
    const about = this.book.addWorksheet('Report information');
    about.columns = [{ width: 24 }, { width: 90 }];
    const i = this.info;
    const lines: Array<[string, string | number]> = [
      ['Website', i.siteName || 'IntellixBot'],
      ['Workspace', i.workspace],
      ['Report', i.name],
      ['Report type', i.reportType],
      ['Period', i.period],
      ['Date used', i.dateBasis],
      ['Time zone', i.timezone],
      ['Records', this.total],
      ['Columns', this.columns.length],
      ['Generated by', i.generatedBy],
      ['Generated at', formatLocal(i.generatedAt.toISOString(), 'datetime', i.timezone)],
      ...i.filters.map((f, n): [string, string] => [n === 0 ? 'Filters' : '', f]),
      ['Durations', 'Hours:minutes:seconds'],
      ['Empty cells', 'Not available in the application'],
    ];
    for (const [k, v] of lines) {
      const row = about.addRow([k, typeof v === 'number' ? v : neutraliseFormula(v)]);
      row.getCell(1).font = { bold: true };
      row.commit();
    }
    about.commit();
    const closed = finished(this.out);
    await this.book.commit();
    await closed;
  }

  async abort(): Promise<void> {
    this.out.destroy();
  }
}
