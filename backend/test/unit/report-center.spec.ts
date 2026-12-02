import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { ReportAccessService } from '../../src/modules/reports/center/report-access.service';
import {
  parseBrandingSnapshot,
  parseReportConfig,
  safeReportFileName,
} from '../../src/modules/reports/center/report-config';
import {
  cellText,
  csvField,
  neutraliseFormula,
} from '../../src/modules/reports/center/report-exporters';
import { resolvePeriod } from '../../src/modules/reports/center/report-period';
import { REPORT_COLUMNS } from '../../src/modules/reports/center/report-columns.registry';
import { sumTime } from '../../src/modules/reports/center/report-time';
import { PdfWriter, TextLayout } from '../../src/modules/reports/center/report-pdf';
import PDFDocument = require('pdfkit');
import { Writable } from 'stream';

const period = (preset: string, extra: object = {}) =>
  parseReportConfig({ reportType: 'TASK', period: { preset, ...extra } }).period;
const span = (preset: string, now: string, tz = 'UTC', week = 1, extra: object = {}) => {
  const p = resolvePeriod(period(preset, extra), tz, week, new Date(now));
  return [p.start?.toISOString(), p.end?.toISOString()];
};

describe('Report periods', () => {
  it('uses the local calendar, not the UTC one', () => {
    expect(span('TODAY', '2026-03-10T20:00:00Z', 'Asia/Kolkata')).toEqual([
      '2026-03-10T18:30:00.000Z',
      '2026-03-11T18:30:00.000Z',
    ]);
  });
  it('keeps daylight saving days 23 or 25 hours long', () => {
    expect(span('TODAY', '2026-03-08T16:00:00Z', 'America/New_York')).toEqual([
      '2026-03-08T05:00:00.000Z',
      '2026-03-09T04:00:00.000Z',
    ]);
    expect(span('YESTERDAY', '2026-11-02T16:00:00Z', 'America/New_York')).toEqual([
      '2026-11-01T04:00:00.000Z',
      '2026-11-02T05:00:00.000Z',
    ]);
  });
  it('follows the first day of the week', () => {
    const now = '2026-03-11T12:00:00Z'; // Wednesday
    expect(span('THIS_WEEK', now, 'UTC', 1)[0]).toBe('2026-03-09T00:00:00.000Z');
    expect(span('THIS_WEEK', now, 'UTC', 0)[0]).toBe('2026-03-08T00:00:00.000Z');
    expect(span('LAST_WEEK', now, 'UTC', 6)).toEqual([
      '2026-02-28T00:00:00.000Z',
      '2026-03-07T00:00:00.000Z',
    ]);
  });
  it('crosses years in months and quarters', () => {
    expect(span('LAST_MONTH', '2026-01-05T00:00:00Z')).toEqual([
      '2025-12-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z',
    ]);
    expect(span('LAST_QUARTER', '2026-02-05T00:00:00Z')).toEqual([
      '2025-10-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z',
    ]);
    expect(span('LAST_7_DAYS', '2026-03-10T10:00:00Z')).toEqual([
      '2026-03-04T00:00:00.000Z',
      '2026-03-11T00:00:00.000Z',
    ]);
    expect(span('ALL_TIME', '2026-03-10T10:00:00Z')).toEqual([undefined, undefined]);
  });
  it('handles leap-year days, quarters, years, and custom reversed ranges cleanly', () => {
    expect(span('TODAY', '2024-02-29T12:00:00Z')).toEqual([
      '2024-02-29T00:00:00.000Z',
      '2024-03-01T00:00:00.000Z',
    ]);
    expect(span('THIS_MONTH', '2024-02-15T12:00:00Z')).toEqual([
      '2024-02-01T00:00:00.000Z',
      '2024-03-01T00:00:00.000Z',
    ]);
    expect(span('THIS_QUARTER', '2026-05-10T00:00:00Z')).toEqual([
      '2026-04-01T00:00:00.000Z',
      '2026-07-01T00:00:00.000Z',
    ]);
    expect(span('THIS_YEAR', '2026-06-01T00:00:00Z')).toEqual([
      '2026-01-01T00:00:00.000Z',
      '2027-01-01T00:00:00.000Z',
    ]);
    expect(span('LAST_YEAR', '2026-06-01T00:00:00Z')).toEqual([
      '2025-01-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z',
    ]);
    expect(span('LAST_14_DAYS', '2026-03-15T10:00:00Z')).toEqual([
      '2026-03-02T00:00:00.000Z',
      '2026-03-16T00:00:00.000Z',
    ]);
    expect(() =>
      parseReportConfig({
        reportType: 'TASK',
        columns: [{ key: 'title' }],
        period: { preset: 'CUSTOM', startDate: '2026-03-10', endDate: '2026-03-01' },
      }),
    ).toThrow();
  });
});

describe('Report files', () => {
  it('neutralises everything a spreadsheet could run', () => {
    for (const bad of [
      '=1',
      '+1',
      '-1+1',
      '@SUM(A1)',
      ' =1',
      '\t=1',
      '\r1',
      ' =1',
      '＝1',
      '|cmd',
    ]) {
      expect(neutraliseFormula(bad)).toBe(`'${bad}`);
    }
    for (const fine of ['a=b', 'Task - done', '']) expect(neutraliseFormula(fine)).toBe(fine);
    expect(cellText(-5, 'number', 'UTC')).toBe('-5');
  });
  it('quotes CSV fields', () => {
    expect(csvField('a,"b"\r\nc')).toBe('"a,""b""\r\nc"');
  });
  it('never yields an unsafe name', () => {
    for (const name of [
      '../../x',
      'a/b\\c',
      'CON',
      '...',
      '‮txt.exe',
      'x'.repeat(500),
      'r.csv.csv',
    ]) {
      const f = safeReportFileName(name, 'CSV');
      expect(f).toMatch(/^[^\\/:*?"<>|‮]{1,130}\.csv$/);
      expect(f).not.toMatch(/\.\.|^CON\.|\.csv\.csv$/);
    }
  });
});

describe('Report columns', () => {
  it('have unique keys', () => {
    const keys = REPORT_COLUMNS.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('do not turn missing time into zero', () => {
    expect(sumTime([])).toMatchObject({ total: null, billable: null, sessions: 0 });
  });
});

describe('Report access & branding snapshots', () => {
  const access = new ReportAccessService({} as any, {} as any, {} as any);
  const actorWith = (perms: PermissionKey[]): any => ({
    workspaceId: 'w1',
    userId: 'u1',
    roleId: null,
    isOwner: false,
    audience: 'INTERNAL',
    workspaceLabel: 'Acme Workspace',
    permissions: new Set(perms),
    boundary: { projectIds: new Set(), hiddenTaskIds: new Set(), clientProjectIds: new Set() },
    fields: { permissions: new Set(), isOwner: false, departmentIds: [] },
  });

  it('enforces format-specific export permissions including REPORTS_EXPORT_PDF', () => {
    const pdfOnly = actorWith([PermissionKey.REPORTS_EXPORT_PDF]);
    expect(access.canExport(pdfOnly, 'PDF')).toBe(true);
    expect(access.canExport(pdfOnly, 'XLSX')).toBe(false);
    expect(access.canExport(pdfOnly, 'CSV')).toBe(false);

    const xlsxOnly = actorWith([PermissionKey.REPORTS_EXPORT_XLSX]);
    expect(access.canExport(xlsxOnly, 'XLSX')).toBe(true);
    expect(access.canExport(xlsxOnly, 'PDF')).toBe(false);
    expect(access.canExport(xlsxOnly, 'CSV')).toBe(false);

    const allExport = actorWith([PermissionKey.REPORTS_EXPORT]);
    expect(access.canExport(allExport, 'PDF')).toBe(true);
    expect(access.canExport(allExport, 'XLSX')).toBe(true);
    expect(access.canExport(allExport, 'CSV')).toBe(true);
  });

  it('parses historical website and workspace branding snapshots safely with IntellixBot fallback', () => {
    expect(parseBrandingSnapshot(null, 'Alpha WS')).toEqual({
      siteName: 'IntellixBot',
      siteLogoUrl: null,
      siteTagline: null,
      workspaceName: 'Alpha WS',
    });
    expect(
      parseBrandingSnapshot(
        {
          siteName: 'CustomSite',
          siteLogoUrl: 'https://cdn.example.com/logo.png',
          siteTagline: 'Work unified',
          workspaceName: 'Original WS',
        },
        'Renamed WS',
      ),
    ).toEqual({
      siteName: 'CustomSite',
      siteLogoUrl: 'https://cdn.example.com/logo.png',
      siteTagline: 'Work unified',
      workspaceName: 'Original WS',
    });
  });
});

describe('Multilingual PDF TextLayout & PdfWriter (REPORT-009)', () => {
  const MULTISCRIPT_SAMPLES = [
    'Latin & Vietnamese: IntellixBot — Café naïve Łódź Türkçe Tiếng Việt Đa dạng',
    'Cyrillic & Greek: Отчёт о производительности — Αναφορά εργασιών',
    'Arabic RTL: تقرير المهام العربية ٢٠٢٦ (التطوير)',
    'Hebrew RTL: דוח ניהול משימות (2026) של צוות הפיתוח',
    'Hindi & Marathi: परियोजना कार्य सारांश रिपोर्ट — मराठी अहवाल २०२६',
    'Bengali: বাংলা প্রতিবেদন: কার্য সম্পাদন সারাংশ ও লক্ষ্যমাত্রা ক্ষ ঞ্জ হ্ম ৳500',
    'Assamese: অসমীয়া প্ৰতিবেদন: অসমৰ কাৰ্য তালিকা ক্ষ ঞ্জ ৰ ৱ',
    'Gujarati & Punjabi & Odia: ગુજરાતી ક્ષ — ਪੰਜਾਬੀ ਪ੍ਰਗਤੀ ਰਿਪੋਰਟ — ଓଡ଼ିଆ କାର୍ଯ୍ୟ',
    'South Indian: தமிழ் அறிக்கை — తెలుగు నివేదిక — ಕನ್ನಡ ವರದಿ ಪ್ರಗತಿ — മലയാളം റിപ്പോർട്ട് സംഗ്രഹം',
    'CJK: 简体中文报告 — 繁體中文報告 — 日本語レポート ひらがな — 한국어 보고서',
    'Math & Currency & Symbols: ∑ √ ∞ ≠ ≤ ≥ × ÷ ± ≈ ₹ € £ ¥ ₩ ₽ ৳ → ← ✓ ✔ ★ ●',
    'Emojis: 🚀 ✅ ⚠️ 📊 🔥 👍 ❤️ 👨‍💻 🇮🇳',
    'UnspacedWrap: 简体中文研发任务管理系统超长无空格标题অসমীয়াপ্ৰতিবেদনঅসমৰকাৰ্যতালিকাক্ষঞ্জবাংলাপ্রতিবেদন',
  ];

  it('resolves glyphs across all supported scripts without falling back to "?"', () => {
    const doc = new PDFDocument({ size: 'A4', margin: 36 });
    const layout = new TextLayout(doc);
    for (const sample of MULTISCRIPT_SAMPLES) {
      const wrapped = layout.lines(sample, 180, 9);
      expect(wrapped.length).toBeGreaterThan(0);
      for (const line of wrapped) {
        for (const word of line) {
          for (const run of word.runs) {
            expect(run.text).not.toContain('?');
          }
        }
      }
    }
    doc.end();
  });

  it('generates valid Summary & Detailed PDFs embedding multi-script text in Portrait and Landscape', async () => {
    for (const cfg of [
      { orientation: 'LANDSCAPE' as const, detail: 'DETAILED' as const },
      { orientation: 'PORTRAIT' as const, detail: 'SUMMARY' as const },
    ]) {
      const chunks: Buffer[] = [];
      const sink = new Writable({
        write(chunk, _enc, cb) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          cb();
        },
      });
      const writer = new PdfWriter(
        sink,
        [
          { key: 'title', label: 'Title / শিরোনাম / כותרת', type: 'text', group: 'Task' },
          { key: 'count', label: 'Count', type: 'number', group: 'Metrics' },
        ],
        {
          name: 'Global Multi-Script Report বাংলা অসমীয়া 中文 தமிழ் 🚀',
          reportType: 'TASK',
          siteName: 'IntellixBot',
          workspace: 'Assam & Tokyo & Tel Aviv Ops',
          period: '2026-Q4',
          timezone: 'Asia/Kolkata',
          dateBasis: 'Created',
          generatedAt: new Date('2026-12-01T10:00:00Z'),
          generatedBy: 'অৰ্ণৱ দাস',
          filters: ['Languages: Multi-Script'],
        },
        {
          options: { ...cfg, statistics: true, charts: true, branding: true },
          visibility: 'WORKSPACE',
          metrics: [{ key: 'total', label: 'মোট Total', value: MULTISCRIPT_SAMPLES.length, type: 'number' }],
          charts: [
            {
              key: 'scripts',
              title: 'Scripts / ভাষা',
              kind: 'bar',
              format: 'number',
              series: ['Rows'],
              points: [{ key: 'bn', label: 'অসমীয়া / বাংলা', value: 13 }],
            },
          ],
          groups: null,
          logo: null,
        },
      );
      await writer.write(MULTISCRIPT_SAMPLES.map((s, idx) => [s, idx + 1]));
      await writer.finish();
      const buf = Buffer.concat(chunks);
      const raw = buf.toString('latin1');
      expect(raw.startsWith('%PDF-')).toBe(true);
      expect(raw.trim().endsWith('%%EOF')).toBe(true);
      expect(buf.byteLength).toBeGreaterThan(25_000);
      expect((raw.match(/\/Type \/Font\b/g) || []).length).toBeGreaterThanOrEqual(8);
    }
  });
});
