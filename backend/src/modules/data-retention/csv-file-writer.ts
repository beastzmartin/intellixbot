import * as crypto from 'crypto';
import * as fs from 'fs';

/** RFC 4180 field: quoted when it contains a comma, quote, CR or LF; dates as ISO; objects as JSON. */
export function csvField(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s: string;
  if (value instanceof Date) s = value.toISOString();
  else if (typeof value === 'bigint') s = value.toString();
  else if (typeof value === 'object') s = JSON.stringify(value);
  else s = String(value);
  // Neutralise spreadsheet formulas (CSV injection) for cells opened in Excel/Sheets.
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvLine(values: unknown[]): string {
  return `${values.map(csvField).join(',')}\r\n`;
}

/**
 * Writes a CSV to a temporary file (later uploaded and removed by the caller) and keeps a SHA-256 and a
 * row count, so the stored copy can be checked against what was written.
 */
export class CsvFileWriter {
  private readonly out: fs.WriteStream;
  private readonly hash = crypto.createHash('sha256');
  private columns: string[] | null = null;
  rows = 0;
  bytes = 0;

  constructor(
    readonly filePath: string,
    columns?: string[],
  ) {
    this.out = fs.createWriteStream(filePath, { encoding: 'utf8', mode: 0o600 });
    if (columns) this.writeHeader(columns);
  }

  private async write(text: string) {
    const buf = Buffer.from(text, 'utf8');
    this.hash.update(buf);
    this.bytes += buf.length;
    if (!this.out.write(buf))
      await new Promise<void>((resolve) => this.out.once('drain', () => resolve()));
  }

  private writeHeader(columns: string[]) {
    this.columns = columns;
    const text = '﻿' + csvLine(columns); // BOM so Excel opens UTF-8 correctly
    const buf = Buffer.from(text, 'utf8');
    this.hash.update(buf);
    this.bytes += buf.length;
    this.out.write(buf);
  }

  async writeRow(row: Record<string, unknown>) {
    if (!this.columns) this.writeHeader(Object.keys(row));
    await this.write(csvLine(this.columns!.map((c) => row[c])));
    this.rows++;
  }

  async close(): Promise<{ sha256: string; rows: number; bytes: number }> {
    if (!this.columns) this.writeHeader(['empty']);
    await new Promise<void>((resolve, reject) =>
      this.out.end((err?: Error | null) => (err ? reject(err) : resolve())),
    );
    return { sha256: this.hash.digest('hex'), rows: this.rows, bytes: this.bytes };
  }
}
