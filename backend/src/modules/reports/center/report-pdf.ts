import * as fs from 'fs';
import * as path from 'path';
import { once } from 'events';
import { Writable } from 'stream';
import PDFDocument = require('pdfkit');
import { Cell, ColumnType } from './report-columns.registry';
import { PdfOptions } from './report-config';
import { formatDuration, formatLocal, ReportFileInfo, ReportWriter } from './report-exporters';
import { Chart, InsightTable, Metric } from './report-insights.service';
import { PlannedColumn } from './report-query.service';

export interface PdfExtras {
  options: PdfOptions;
  visibility: string;
  metrics: Metric[];
  charts: Chart[];
  groups: InsightTable | null;
  logo: Buffer | null;
  siteLogo?: Buffer | null;
}

interface FontSpec {
  id: string;
  regular: { source: 'npm' | 'asset'; file: string };
  bold: { source: 'npm' | 'asset'; file: string };
  ranges?: Array<[number, number]>;
  eager?: boolean;
  emoji?: boolean;
}

/**
 * SIL OFL-1.1 script fonts resolved lazily on demand per document.
 * `@fontsource` Latin/Cyrillic/Greek/Vietnamese/Arabic plus un-subsetted static Indic,
 * Hebrew, CJK, Math, Symbols, and monochrome vector Emoji assets in `backend/assets/fonts`.
 */
const FONT_SPECS: FontSpec[] = [
  {
    id: 'latin',
    regular: { source: 'npm', file: 'noto-sans/files/noto-sans-latin-400-normal.woff' },
    bold: { source: 'npm', file: 'noto-sans/files/noto-sans-latin-700-normal.woff' },
    ranges: [
      [0x0000, 0x00ff],
      [0x2000, 0x206f],
      [0x20a0, 0x20cf],
    ],
    eager: true,
  },
  {
    id: 'latin-ext',
    regular: { source: 'npm', file: 'noto-sans/files/noto-sans-latin-ext-400-normal.woff' },
    bold: { source: 'npm', file: 'noto-sans/files/noto-sans-latin-ext-700-normal.woff' },
    ranges: [
      [0x0100, 0x024f],
      [0x1e00, 0x1eff],
    ],
  },
  {
    id: 'cyrillic',
    regular: { source: 'npm', file: 'noto-sans/files/noto-sans-cyrillic-400-normal.woff' },
    bold: { source: 'npm', file: 'noto-sans/files/noto-sans-cyrillic-700-normal.woff' },
    ranges: [[0x0400, 0x04ff]],
  },
  {
    id: 'cyrillic-ext',
    regular: { source: 'npm', file: 'noto-sans/files/noto-sans-cyrillic-ext-400-normal.woff' },
    bold: { source: 'npm', file: 'noto-sans/files/noto-sans-cyrillic-ext-700-normal.woff' },
    ranges: [[0x0400, 0x052f]],
  },
  {
    id: 'greek',
    regular: { source: 'npm', file: 'noto-sans/files/noto-sans-greek-400-normal.woff' },
    bold: { source: 'npm', file: 'noto-sans/files/noto-sans-greek-700-normal.woff' },
    ranges: [[0x0370, 0x03ff]],
  },
  {
    id: 'greek-ext',
    regular: { source: 'npm', file: 'noto-sans/files/noto-sans-greek-ext-400-normal.woff' },
    bold: { source: 'npm', file: 'noto-sans/files/noto-sans-greek-ext-700-normal.woff' },
    ranges: [[0x1f00, 0x1fff]],
  },
  {
    id: 'vietnamese',
    regular: { source: 'npm', file: 'noto-sans/files/noto-sans-vietnamese-400-normal.woff' },
    bold: { source: 'npm', file: 'noto-sans/files/noto-sans-vietnamese-700-normal.woff' },
    ranges: [[0x1ea0, 0x1ef9]],
  },
  {
    id: 'arabic',
    regular: { source: 'npm', file: 'noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff' },
    bold: { source: 'npm', file: 'noto-sans-arabic/files/noto-sans-arabic-arabic-700-normal.woff' },
    ranges: [
      [0x0600, 0x06ff],
      [0x0750, 0x077f],
      [0x08a0, 0x08ff],
      [0xfb50, 0xfdff],
      [0xfe70, 0xfeff],
    ],
  },
  {
    id: 'hebrew',
    regular: { source: 'asset', file: 'NotoSansHebrew-Regular.woff' },
    bold: { source: 'asset', file: 'NotoSansHebrew-Bold.woff' },
    ranges: [
      [0x0590, 0x05ff],
      [0xfb1d, 0xfb4f],
    ],
  },
  {
    id: 'devanagari',
    regular: { source: 'asset', file: 'NotoSansDevanagari-Regular.ttf' },
    bold: { source: 'asset', file: 'NotoSansDevanagari-Bold.ttf' },
    ranges: [
      [0x0900, 0x097f],
      [0xa8e0, 0xa8ff],
    ],
  },
  {
    id: 'bengali',
    regular: { source: 'asset', file: 'NotoSansBengali-Regular.ttf' },
    bold: { source: 'asset', file: 'NotoSansBengali-Bold.ttf' },
    ranges: [[0x0980, 0x09ff]],
  },
  {
    id: 'gujarati',
    regular: { source: 'asset', file: 'NotoSansGujarati-Regular.ttf' },
    bold: { source: 'asset', file: 'NotoSansGujarati-Bold.ttf' },
    ranges: [[0x0a80, 0x0aff]],
  },
  {
    id: 'gurmukhi',
    regular: { source: 'asset', file: 'AnekGurmukhi-Regular.woff' },
    bold: { source: 'asset', file: 'AnekGurmukhi-Bold.woff' },
    ranges: [[0x0a00, 0x0a7f]],
  },
  {
    id: 'oriya',
    regular: { source: 'asset', file: 'NotoSansOriya-Regular.ttf' },
    bold: { source: 'asset', file: 'NotoSansOriya-Bold.ttf' },
    ranges: [[0x0b00, 0x0b7f]],
  },
  {
    id: 'tamil',
    regular: { source: 'asset', file: 'NotoSansTamil-Regular.ttf' },
    bold: { source: 'asset', file: 'NotoSansTamil-Bold.ttf' },
    ranges: [[0x0b80, 0x0bff]],
  },
  {
    id: 'telugu',
    regular: { source: 'asset', file: 'NotoSansTelugu-Regular.ttf' },
    bold: { source: 'asset', file: 'NotoSansTelugu-Bold.ttf' },
    ranges: [[0x0c00, 0x0c7f]],
  },
  {
    id: 'kannada',
    regular: { source: 'asset', file: 'NotoSansKannada-Regular.ttf' },
    bold: { source: 'asset', file: 'NotoSansKannada-Bold.ttf' },
    ranges: [[0x0c80, 0x0cff]],
  },
  {
    id: 'malayalam',
    regular: { source: 'asset', file: 'AnekMalayalam-Regular.woff' },
    bold: { source: 'asset', file: 'AnekMalayalam-Bold.woff' },
    ranges: [[0x0d00, 0x0d7f]],
  },
  {
    id: 'jp',
    regular: { source: 'asset', file: 'NotoSansJP-Regular.otf' },
    bold: { source: 'asset', file: 'NotoSansJP-Regular.otf' },
    ranges: [
      [0x3040, 0x30ff],
      [0x31f0, 0x31ff],
    ],
  },
  {
    id: 'kr',
    regular: { source: 'asset', file: 'NotoSansKR-Regular.otf' },
    bold: { source: 'asset', file: 'NotoSansKR-Regular.otf' },
    ranges: [
      [0x1100, 0x11ff],
      [0x3130, 0x318f],
      [0xac00, 0xd7af],
    ],
  },
  {
    id: 'tc',
    regular: { source: 'asset', file: 'NotoSansTC-Regular.otf' },
    bold: { source: 'asset', file: 'NotoSansTC-Regular.otf' },
    ranges: [[0x3100, 0x312f]],
  },
  {
    id: 'sc',
    regular: { source: 'asset', file: 'NotoSansSC-Regular.otf' },
    bold: { source: 'asset', file: 'NotoSansSC-Regular.otf' },
    ranges: [
      [0x2e80, 0x303f],
      [0x3400, 0x9fff],
      [0xf900, 0xfaff],
      [0xff00, 0xffef],
      [0x20000, 0x2fa1f],
    ],
  },
  {
    id: 'symbols',
    regular: { source: 'asset', file: 'NotoSansSymbols-Regular.woff' },
    bold: { source: 'asset', file: 'NotoSansSymbols-Regular.woff' },
    ranges: [
      [0x20a0, 0x20cf],
      [0x2100, 0x27bf],
    ],
  },
  {
    id: 'symbols2',
    regular: { source: 'asset', file: 'NotoSansSymbols2-Regular.woff' },
    bold: { source: 'asset', file: 'NotoSansSymbols2-Regular.woff' },
    ranges: [
      [0x2190, 0x27bf],
      [0x1f000, 0x1faff],
    ],
  },
  {
    id: 'math',
    regular: { source: 'asset', file: 'NotoSansMath-Regular.woff' },
    bold: { source: 'asset', file: 'NotoSansMath-Regular.woff' },
    ranges: [
      [0x2100, 0x22ff],
      [0x2a00, 0x2aff],
    ],
  },
  {
    id: 'emoji',
    regular: { source: 'asset', file: 'NotoEmoji-Regular.woff' },
    bold: { source: 'asset', file: 'NotoEmoji-Regular.woff' },
    ranges: [
      [0x2300, 0x27bf],
      [0x1f000, 0x1faff],
    ],
    emoji: true,
  },
];

const EMOJI_FONT_INDEX = FONT_SPECS.findIndex((s) => s.emoji);
const GRAPHEME_SEGMENTER = new Intl.Segmenter('en', { granularity: 'grapheme' });
const EMOJI_CLUSTER_RE = /\p{Extended_Pictographic}|\uFE0F|\u200D|[\u{1F1E6}-\u{1F1FF}]{2}/u;
const ARABIC_INDIC_DIGIT_RE = /^[\u0660-\u0669\u06F0-\u06F9]+$/;
const MIRROR_BRACKETS: Record<string, string> = {
  '(': ')',
  ')': '(',
  '[': ']',
  ']': '[',
  '{': '}',
  '}': '{',
  '<': '>',
  '>': '<',
};

let resolvedAssetsDir: string | null = null;
function assetsFontsDir(): string {
  if (resolvedAssetsDir) return resolvedAssetsDir;
  const candidates = [
    path.resolve(__dirname, '../../../../assets/fonts'),
    path.resolve(__dirname, '../../../../../assets/fonts'),
    path.join(process.cwd(), 'assets/fonts'),
    path.join(process.cwd(), 'backend/assets/fonts'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) {
      resolvedAssetsDir = dir;
      return dir;
    }
  }
  throw new Error(`Bundled PDF font assets directory not found. Checked: ${candidates.join(', ')}`);
}

const fontCache = new Map<string, Buffer>();
function fontBuffer(entry: { source: 'npm' | 'asset'; file: string }): Buffer {
  const cacheKey = `${entry.source}:${entry.file}`;
  let b = fontCache.get(cacheKey);
  if (!b) {
    const filePath =
      entry.source === 'npm'
        ? require.resolve(`@fontsource/${entry.file}`)
        : path.join(assetsFontsDir(), entry.file);
    b = fs.readFileSync(filePath);
    fontCache.set(cacheKey, b);
  }
  return b;
}

function inRanges(cp: number, ranges?: Array<[number, number]>): boolean {
  if (!ranges) return false;
  return ranges.some(([lo, hi]) => cp >= lo && cp <= hi);
}

// Excludes Eastern Arabic-Indic digits (\u0660-\u0669, \u06F0-\u06F9), which flow LTR
const RTL = /[\u0590-\u05FF\u0600-\u065F\u066E-\u06EF\u06FA-\u08FF\uFB1D-\uFDFD\uFE70-\uFEFC]/;
const COLORS = ['#4f46e5', '#0d9488', '#d97706', '#db2777', '#0284c7', '#64748b'];
const INK = '#0f172a';
const MUTED = '#64748b';
const LINE = '#e2e8f0';

interface Run {
  font: string;
  text: string;
  /** True for non-Arabic/Hebrew chunks drawn inside an RTL word (brackets or LTR digits). */
  ltrDigits?: boolean;
}
interface Word {
  runs: Run[];
  width: number;
  rtl: boolean;
}

/** Lays text out word by word: mixed scripts, BiDi RTL, Indic conjuncts, CJK, math & emojis without clipping. */
export class TextLayout {
  private readonly names: string[][] = [[], []];
  private readonly registered = new Set<string>();
  private readonly cover = new Map<string, { index: number; text: string }>();
  private readonly widths = new Map<string, number>();

  constructor(private readonly doc: PDFKit.PDFDocument) {
    FONT_SPECS.forEach((spec, n) => {
      this.names[0].push(`f400-${n}`);
      this.names[1].push(`f700-${n}`);
      if (spec.eager) {
        this.ensureRegistered(n, false);
        this.ensureRegistered(n, true);
      }
    });
  }

  private ensureRegistered(index: number, bold: boolean): string {
    const w = bold ? 1 : 0;
    const name = this.names[w][index];
    if (!this.registered.has(name)) {
      const spec = FONT_SPECS[index];
      this.doc.registerFont(name, fontBuffer(bold ? spec.bold : spec.regular));
      this.registered.add(name);
    }
    return name;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- pdfkit does not publish the embedded font object
  private fontObj(index: number, bold: boolean): any {
    const name = this.ensureRegistered(index, bold);
    this.doc.font(name);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (this.doc as any)._font?.font;
  }

  private canLayoutAll(index: number, bold: boolean, cluster: string): boolean {
    const font = this.fontObj(index, bold);
    if (!font) return false;
    const baseCp = cluster.codePointAt(0);
    if (!baseCp || !font.hasGlyphForCodePoint(baseCp)) return false;
    try {
      const laid = font.layout(cluster);
      return Array.isArray(laid?.glyphs) && laid.glyphs.length > 0 && laid.glyphs.every((g: { id: number }) => g.id !== 0);
    } catch {
      return false;
    }
  }

  private fontFor(grapheme: string, bold: boolean): { index: number; text: string } {
    const key = grapheme;
    const cached = this.cover.get(key);
    if (cached) return cached;

    const isEmoji = EMOJI_CLUSTER_RE.test(grapheme);
    if (isEmoji && EMOJI_FONT_INDEX >= 0) {
      for (const cand of [
        grapheme,
        grapheme.replace(/[\uFE0E\uFE0F]/g, ''),
        grapheme.replace(/[\uFE0E\uFE0F\u{1F3FB}-\u{1F3FF}]/gu, ''),
      ]) {
        if (cand && this.canLayoutAll(EMOJI_FONT_INDEX, bold, cand)) {
          const hit = { index: EMOJI_FONT_INDEX, text: cand };
          this.cover.set(key, hit);
          return hit;
        }
      }
    }

    const stripped = grapheme.replace(/[\uFE0E\uFE0F]/g, '');
    const probe = stripped || grapheme;
    const cp = probe.codePointAt(0) ?? 0;

    // 1. Check hinted script fonts whose Unicode ranges cover this codepoint
    const candidates: number[] = [];
    FONT_SPECS.forEach((spec, idx) => {
      if (inRanges(cp, spec.ranges)) candidates.push(idx);
    });
    // 2. Fallback scan across remaining fonts if no range hint matched
    FONT_SPECS.forEach((spec, idx) => {
      if (!inRanges(cp, spec.ranges) && (!spec.emoji || isEmoji)) candidates.push(idx);
    });
    if (!isEmoji && EMOJI_FONT_INDEX >= 0) candidates.push(EMOJI_FONT_INDEX);

    for (const idx of candidates) {
      const font = this.fontObj(idx, bold);
      if (font?.hasGlyphForCodePoint(cp)) {
        const text =
          probe === grapheme
            ? grapheme
            : font.hasGlyphForCodePoint(0xfe0f)
              ? grapheme
              : probe;
        const hit = { index: idx, text };
        this.cover.set(key, hit);
        return hit;
      }
    }

    const miss = { index: -1, text: '?' };
    this.cover.set(key, miss);
    return miss;
  }

  private runs(word: string, bold: boolean): Run[] {
    const out: Run[] = [];
    let current = -1;
    let currentLtrDigits = false;
    for (const { segment: rawSeg } of GRAPHEME_SEGMENTER.segment(word.normalize('NFC'))) {
      // Split contiguous Eastern Arabic-Indic digits out individually so fontkit does not reverse digit order
      if (ARABIC_INDIC_DIGIT_RE.test(rawSeg)) {
        for (const digit of Array.from(rawSeg)) {
          const match = this.fontFor(digit, bold);
          const idx = match.index >= 0 ? match.index : 0;
          const fontName = this.ensureRegistered(idx, bold);
          out.push({ font: fontName, text: match.index >= 0 ? match.text : '?', ltrDigits: true });
          current = idx;
          currentLtrDigits = true;
        }
        continue;
      }

      let idx: number;
      let text: string;
      if (/\p{M}|\u200C|\u200D/u.test(rawSeg) && current >= 0 && !currentLtrDigits && !EMOJI_CLUSTER_RE.test(rawSeg)) {
        idx = current;
        text = rawSeg;
      } else {
        const match = this.fontFor(rawSeg, bold);
        idx = match.index >= 0 ? match.index : 0;
        text = match.index >= 0 ? match.text : '?';
      }

      const fontName = this.ensureRegistered(idx, bold);
      if (idx === current && !currentLtrDigits && out.length) {
        out[out.length - 1].text += text;
      } else {
        out.push({ font: fontName, text });
      }
      current = idx;
      currentLtrDigits = false;
    }
    return out;
  }

  private measure(runs: Run[], size: number): number {
    return runs.reduce((w, r) => {
      const key = `${r.font}|${size}|${r.text}`;
      let x = this.widths.get(key);
      if (x === undefined) {
        x = this.doc.font(r.font).fontSize(size).widthOfString(r.text);
        if (this.widths.size > 50_000) this.widths.clear();
        this.widths.set(key, x);
      }
      return w + x;
    }, 0);
  }

  private word(text: string, size: number, bold: boolean): Word {
    const runs = this.runs(text, bold);
    return { runs, width: this.measure(runs, size), rtl: RTL.test(text) };
  }

  /** Lines that fit the width. A word wider than the line breaks cleanly on grapheme boundaries. */
  lines(text: string, width: number, size: number, bold = false, maxLines = 1000): Word[][] {
    const space = size * 0.26;
    const out: Word[][] = [];
    for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
      let line: Word[] = [];
      let used = 0;
      const push = (): void => {
        out.push(line);
        line = [];
        used = 0;
      };
      for (const raw of paragraph.split(/\s+/).filter(Boolean)) {
        let rest = raw;
        while (rest) {
          let w = this.word(rest, size, bold);
          const gap = line.length ? space : 0;
          if (used + gap + w.width <= width) {
            line.push(w);
            used += gap + w.width;
            break;
          }
          if (line.length) {
            push();
            continue;
          }
          // One word alone is too wide — wrap at grapheme cluster boundaries so conjuncts/emojis stay intact
          const clusters = Array.from(GRAPHEME_SEGMENTER.segment(rest), (s) => s.segment);
          let take = clusters.length;
          while (take > 1 && w.width > width) {
            take = Math.max(1, Math.min(take - 1, Math.floor((take * width) / w.width)));
            w = this.word(clusters.slice(0, take).join(''), size, bold);
          }
          line.push(w);
          push();
          rest = clusters.slice(take).join('');
        }
        if (out.length >= maxLines) return out.slice(0, maxLines);
      }
      push();
    }
    while (out.length > 1 && !out[out.length - 1].length) out.pop();
    return out.slice(0, maxLines);
  }

  draw(
    lines: Word[][],
    x: number,
    y: number,
    width: number,
    size: number,
    o: { color?: string; align?: 'left' | 'right' } = {},
  ): number {
    const space = size * 0.26;
    const height = size * 1.4;
    lines.forEach((line, i) => {
      const rtlLine = line.length > 0 && line[0].rtl;
      const total = line.reduce((n, w) => n + w.width, 0) + space * Math.max(0, line.length - 1);
      let cx = rtlLine || o.align === 'right' ? x + width - total : x;
      for (const w of visualOrder(line, rtlLine)) {
        const orderedRuns = orderWordRuns(w.runs, w.rtl);
        for (const r of orderedRuns) {
          const textToDraw =
            w.rtl && r.text.length === 1 && MIRROR_BRACKETS[r.text]
              ? MIRROR_BRACKETS[r.text]
              : r.text;
          this.doc
            .font(r.font)
            .fontSize(size)
            .fillColor(o.color ?? INK)
            .text(textToDraw, cx, y + i * height + size * 1.07, {
              lineBreak: false,
              baseline: 'alphabetic',
            });
          cx += this.measure([{ ...r, text: textToDraw }], size);
        }
        cx += space;
      }
    });
    return lines.length * height;
  }
}

/** Keeps contiguous LTR sub-runs (like Eastern Arabic digits inside Arabic words) left-to-right when reversing RTL runs. */
function orderWordRuns(runs: Run[], rtlWord: boolean): Run[] {
  if (!rtlWord) return runs;
  const groups: Run[][] = [];
  for (const r of runs) {
    const last = groups[groups.length - 1];
    if (r.ltrDigits && last && last[0].ltrDigits) last.push(r);
    else groups.push([r]);
  }
  return groups.reverse().flat();
}

/** Words of one direction keep their order; runs of the other direction are reversed inside the line. */
function visualOrder(line: Word[], rtlLine: boolean): Word[] {
  const groups: Word[][] = [];
  for (const w of line) {
    const last = groups[groups.length - 1];
    if (last && last[0].rtl === w.rtl) last.push(w);
    else groups.push([w]);
  }
  const ordered = rtlLine ? groups.reverse() : groups;
  return ordered.flatMap((g) => (g[0].rtl ? g.slice().reverse() : g));
}

export class PdfWriter implements ReportWriter {
  private readonly doc: PDFKit.PDFDocument;
  private readonly out: Writable;
  private readonly text: TextLayout;
  private readonly rows: Cell[][] = [];
  private failed: Error | null = null;
  private readonly margin = 36;
  private y = 0;

  constructor(
    target: string | Writable,
    private readonly columns: PlannedColumn[],
    private readonly info: ReportFileInfo,
    private readonly extras: PdfExtras,
  ) {
    this.out = typeof target === 'string' ? fs.createWriteStream(target, { mode: 0o600 }) : target;
    this.out.on('error', (e) => (this.failed = e));
    const siteName = info.siteName || 'IntellixBot';
    this.doc = new PDFDocument({
      size: 'A4',
      layout: extras.options.orientation === 'LANDSCAPE' ? 'landscape' : 'portrait',
      margin: this.margin,
      bufferPages: true,
      autoFirstPage: true,
      info: {
        Title: info.name,
        Author: info.workspace,
        Creator: siteName,
        Producer: siteName,
        Subject: `${siteName} - ${info.reportType} - ${info.workspace}`,
        CreationDate: info.generatedAt,
      },
    });
    this.doc.pipe(this.out);
    this.text = new TextLayout(this.doc);
    this.y = this.margin;
  }

  async write(rows: Cell[][]): Promise<void> {
    if (this.extras.options.detail === 'DETAILED') for (const r of rows) this.rows.push(r);
  }

  private get width(): number {
    return this.doc.page.width - this.margin * 2;
  }
  private get bottom(): number {
    return this.doc.page.height - this.margin - 18; // Room for the page number
  }
  private page(): void {
    this.doc.addPage();
    this.y = this.margin;
  }
  private room(height: number): void {
    if (this.y + height > this.bottom) this.page();
  }

  async finish(): Promise<void> {
    const o = this.extras.options;
    this.cover();
    if (o.statistics) this.statistics();
    this.aiInsights();
    if (o.charts) this.charts();
    if (this.extras.groups) await this.groupTable(this.extras.groups);
    if (o.detail === 'DETAILED') await this.dataTables();
    this.footers();
    this.doc.end();
    if (!this.out.writableFinished)
      await Promise.race([
        once(this.out, 'finish'),
        once(this.out, 'error').then(([e]) => Promise.reject(e)),
      ]);
    if (this.failed) throw this.failed;
  }

  async abort(): Promise<void> {
    this.out.destroy();
  }

  private cover(): void {
    const { info, extras, doc } = this;
    const siteName = info.siteName || 'IntellixBot';
    let bx = this.margin;
    if (extras.siteLogo) {
      try {
        doc.image(extras.siteLogo, bx, this.y, { fit: [18, 18] });
        bx += 24;
      } catch {
        // Ignore unsupported site logo image encoding
      }
    }
    const brandText = info.siteTagline ? `${siteName} — ${info.siteTagline}` : siteName;
    const brandHeight = this.text.draw(this.text.lines(brandText, this.width - (bx - this.margin), 9, true), bx, this.y + 2, this.width - (bx - this.margin), 9, {
      color: COLORS[0],
    });
    this.y += Math.max(brandHeight + 4, extras.siteLogo ? 22 : brandHeight + 4);

    let x = this.margin;
    if (extras.options.branding && extras.logo) {
      try {
        doc.image(extras.logo, x, this.y, { fit: [40, 40] });
        x += 52;
      } catch {
        // A logo in a format PDF cannot hold is left out
      }
    }
    const w = this.width - (x - this.margin);
    let h = this.text.draw(this.text.lines(info.workspace, w, 9), x, this.y, w, 9, {
      color: MUTED,
    });
    h += this.text.draw(this.text.lines(info.name, w, 16, true), x, this.y + h, w, 16);
    this.y += Math.max(h, x > this.margin ? 44 : 0) + 6;
    const facts: Array<[string, string]> = [
      ['Website', siteName],
      ['Workspace', info.workspace],
      ['Report type', info.reportType],
      ['Period', `${info.period} (${info.timezone})`],
      ['Date used', info.dateBasis],
      [
        'Generated',
        `${formatLocal(info.generatedAt.toISOString(), 'datetime', info.timezone)} by ${info.generatedBy}`,
      ],
      ['Visibility', extras.visibility],
      ...info.filters
        .map((f): [string, string] => {
          const i = f.indexOf(': ');
          return [f.slice(0, i), f.slice(i + 2)];
        })
        .filter(([k]) => k !== 'Report type'),
    ];
    const half = (this.width - 20) / 2;
    for (let i = 0; i < facts.length; i += 2) {
      const pair = facts.slice(i, i + 2).map(([k, v]) => ({
        k: this.text.lines(k, 80, 8),
        v: this.text.lines(v, half - 88, 8),
      }));
      const height = Math.max(...pair.map((p) => Math.max(p.k.length, p.v.length))) * 8 * 1.4 + 3;
      this.room(height);
      pair.forEach((p, n) => {
        const px = this.margin + n * (half + 20);
        this.text.draw(p.k, px, this.y, 80, 8, { color: MUTED });
        this.text.draw(p.v, px + 88, this.y, half - 88, 8);
      });
      this.y += height;
    }
    this.y += 8;
    this.rule();
  }

  private rule(): void {
    this.doc
      .moveTo(this.margin, this.y)
      .lineTo(this.margin + this.width, this.y)
      .lineWidth(0.5)
      .strokeColor(LINE)
      .stroke();
    this.y += 10;
  }

  private heading(title: string): void {
    this.room(40);
    this.y +=
      this.text.draw(
        this.text.lines(title, this.width, 11, true),
        this.margin,
        this.y,
        this.width,
        11,
      ) + 4;
  }

  private metricText(m: Metric): string {
    if (m.value === null) return 'Not available';
    return m.type === 'percent'
      ? `${m.value}%`
      : m.type === 'duration'
        ? formatDuration(m.value)
        : m.value.toLocaleString('en');
  }

  private paragraph(text: string, size = 9, bold = false, color?: string, indent = 0): void {
    const w = this.width - indent;
    const lines = this.text.lines(text, w, size, bold);
    const lineHeight = size * 1.4;
    // Long paragraphs continue on the next page instead of running past the footer
    for (let i = 0; i < lines.length; ) {
      let fit = Math.floor((this.bottom - this.y) / lineHeight);
      if (fit < 1) {
        this.page();
        fit = Math.floor((this.bottom - this.y) / lineHeight);
      }
      const chunk = lines.slice(i, i + fit);
      this.y += this.text.draw(chunk, this.margin + indent, this.y, w, size, color ? { color } : undefined);
      i += chunk.length;
    }
    this.y += 3;
  }

  /** AI insights, clearly labelled, each finding followed by the figures it rests on. */
  private aiInsights(): void {
    const ai = this.info.aiInsights;
    if (!ai) return;
    this.heading(`AI insights by ${ai.siteName}`);
    if (ai.headline) this.paragraph(ai.headline, 10, true);
    if (ai.executiveSummary) this.paragraph(ai.executiveSummary);
    for (const f of ai.findings) {
      this.y += 2;
      this.paragraph(f.title, 9, true);
      this.paragraph(f.summary);
      if (f.evidence.length) this.paragraph(`Based on: ${f.evidence.join('; ')}`, 7, false, MUTED, 8);
    }
    if (ai.recommendations.length) {
      this.y += 4;
      this.paragraph('Recommendations', 9, true);
      ai.recommendations.forEach((r, i) => {
        this.paragraph(`${i + 1}. ${r.title} (${r.priority.toLowerCase()} priority)${r.detail ? ` – ${r.detail}` : ''}`, 9, false, undefined, 8);
        if (r.evidence.length) this.paragraph(`Based on: ${r.evidence.join('; ')}`, 7, false, MUTED, 16);
      });
    }
    if (ai.dataGaps.length) this.paragraph(`Data gaps: ${ai.dataGaps.join(' ')}`, 8, false, MUTED);
    this.paragraph(ai.note, 7, false, MUTED);
    this.y += 6;
    this.rule();
  }

  private statistics(): void {
    const { metrics } = this.extras;
    if (!metrics.length) return;
    this.heading('Summary');
    const perRow = this.extras.options.orientation === 'LANDSCAPE' ? 6 : 4;
    const gap = 8;
    const w = (this.width - gap * (perRow - 1)) / perRow;
    for (let i = 0; i < metrics.length; i += perRow) {
      this.room(46);
      metrics.slice(i, i + perRow).forEach((m, n) => {
        const x = this.margin + n * (w + gap);
        this.doc.roundedRect(x, this.y, w, 40, 4).lineWidth(0.5).strokeColor(LINE).stroke();
        this.text.draw(
          this.text.lines(m.label, w - 12, 7, false, 2),
          x + 6,
          this.y + 4,
          w - 12,
          7,
          { color: MUTED },
        );
        this.text.draw(
          this.text.lines(this.metricText(m), w - 12, 11, true, 1),
          x + 6,
          this.y + 22,
          w - 12,
          11,
        );
      });
      this.y += 46;
    }
    this.y += 4;
  }

  private charts(): void {
    for (const chart of this.extras.charts) {
      const points = (
        chart.kind === 'line' ? chart.points.slice(-20) : chart.points.slice(0, 12)
      ).filter((p) => p.value || p.value2);
      if (!points.length) continue;
      const two = chart.series.length > 1;
      const rowH = two ? 22 : 15;
      this.room(30 + Math.min(points.length, 6) * rowH);
      this.heading(chart.title);
      if (two) {
        chart.series.forEach((s, n) => {
          this.doc.rect(this.margin + n * 110, this.y + 2, 7, 7).fill(COLORS[n]);
          this.text.draw(
            this.text.lines(s, 95, 7, false, 1),
            this.margin + n * 110 + 11,
            this.y,
            95,
            7,
            { color: MUTED },
          );
        });
        this.y += 14;
      }
      const max = Math.max(...points.map((p) => Math.max(p.value, p.value2 ?? 0)), 1);
      const label = 150;
      const value = 70;
      const area = this.width - label - value;
      const show = (v: number): string =>
        chart.format === 'duration'
          ? formatDuration(v)
          : chart.format === 'percent'
            ? `${v}%`
            : v.toLocaleString('en');
      for (const p of points) {
        this.room(rowH);
        const lines = this.text.lines(p.label, label - 8, 7.5, false, two ? 2 : 1);
        this.text.draw(lines, this.margin, this.y + 2, label - 8, 7.5);
        [p.value, ...(two ? [p.value2 ?? 0] : [])].forEach((v, n) => {
          const by = this.y + 2 + n * 10;
          const bw = (area * v) / max;
          this.doc.rect(this.margin + label, by, Math.max(bw, v ? 1 : 0), 8).fill(COLORS[n]);
          this.text.draw(
            this.text.lines(show(v), value, 7, false, 1),
            this.margin + label + bw + 4,
            by - 1,
            value,
            7,
            { color: MUTED },
          );
        });
        this.y += rowH;
      }
      this.y += 8;
    }
  }

  private async groupTable(g: InsightTable): Promise<void> {
    const columns = [
      { key: 'label', label: g.labelHeading, type: 'text' as ColumnType },
      ...g.columns,
    ];
    await this.table(
      g.title,
      columns,
      g.rows.map((r) => [r.label, ...r.cells]),
    );
  }

  /** Columns that do not fit one page width continue in a second table that repeats the first column. */
  private async dataTables(): Promise<void> {
    if (!this.columns.length) return;
    const weight = (c: PlannedColumn): number =>
      [
        'title',
        'description',
        'completion_notes',
        'session_notes',
        'request_title',
        's_label',
      ].includes(c.key)
        ? 130
        : c.type === 'text' || c.type === 'url'
          ? 72
          : c.type === 'datetime'
            ? 66
            : 54;
    const sets: number[][] = [];
    let current: number[] = [];
    let used = 0;
    this.columns.forEach((c, i) => {
      const w = weight(c);
      if (current.length && used + w > this.width) {
        sets.push(current);
        current = [0];
        used = weight(this.columns[0]);
      }
      current.push(i);
      used += w;
    });
    sets.push(current);
    for (let n = 0; n < sets.length; n++) {
      const set = sets[n];
      const total = set.reduce((s, i) => s + weight(this.columns[i]), 0);
      await this.table(
        sets.length > 1 ? `Details, columns ${n + 1} of ${sets.length}` : 'Details',
        set.map((i) => this.columns[i]),
        this.rows.map((r) => set.map((i) => r[i])),
        set.map((i) => (weight(this.columns[i]) / total) * this.width),
      );
    }
  }

  private cell(v: Cell, type: ColumnType): string {
    if (v === null || v === undefined) return '–';
    switch (type) {
      case 'date':
      case 'datetime':
        return formatLocal(String(v), type, this.info.timezone);
      case 'duration':
        return typeof v === 'number' ? formatDuration(v) : String(v);
      case 'percent':
        return `${v}%`;
      case 'boolean':
        return v ? 'Yes' : 'No';
      case 'number':
        return typeof v === 'number' ? v.toLocaleString('en') : String(v);
      default:
        return String(v);
    }
  }

  private async table(
    title: string,
    columns: Array<{ label: string; type: ColumnType }>,
    rows: Cell[][],
    widths: number[] = columns.map(() => this.width / columns.length),
  ): Promise<void> {
    const size = 7.5;
    const pad = 4;
    const lh = size * 1.4;
    const head = columns.map((c, i) => this.text.lines(c.label, widths[i] - pad * 2, size, true));
    const headH = Math.max(...head.map((l) => l.length)) * lh + pad * 2;
    const header = (): void => {
      this.doc.rect(this.margin, this.y, this.width, headH).fill('#f1f5f9');
      let x = this.margin;
      head.forEach((l, i) => {
        this.text.draw(l, x + pad, this.y + pad, widths[i] - pad * 2, size);
        x += widths[i];
      });
      this.y += headH;
    };
    this.room(headH + 60);
    this.heading(title);
    header();
    if (!rows.length) {
      this.text.draw(
        this.text.lines('No records in this selection.', this.width, 8),
        this.margin + pad,
        this.y + 6,
        this.width,
        8,
        { color: MUTED },
      );
      this.y += 24;
      return;
    }
    for (let n = 0; n < rows.length; n++) {
      const lines = rows[n].map((v, i) =>
        this.text.lines(this.cell(v, columns[i].type), widths[i] - pad * 2, size),
      );
      let from = 0;
      const most = Math.max(...lines.map((l) => l.length));
      // A row taller than the page goes on the next page instead of being cut
      while (from < most) {
        if (this.y + lh + pad * 2 > this.bottom) {
          this.page();
          header();
        }
        const fit = Math.max(1, Math.floor((this.bottom - this.y - pad * 2) / lh));
        const whole = most - from;
        if (
          from === 0 &&
          whole > fit &&
          whole * lh + pad * 2 <= this.bottom - this.margin - headH
        ) {
          this.page();
          header();
          continue;
        }
        const take = Math.min(fit, whole);
        let x = this.margin;
        lines.forEach((l, i) => {
          const numeric = ['number', 'percent', 'duration'].includes(columns[i].type);
          this.text.draw(
            l.slice(from, from + take),
            x + pad,
            this.y + pad,
            widths[i] - pad * 2,
            size,
            { align: numeric ? 'right' : 'left' },
          );
          x += widths[i];
        });
        this.y += take * lh + pad * 2;
        this.doc
          .moveTo(this.margin, this.y)
          .lineTo(this.margin + this.width, this.y)
          .lineWidth(0.4)
          .strokeColor(LINE)
          .stroke();
        from += take;
      }
      // Other requests run between batches
      if (n % 100 === 99) await new Promise((r) => setImmediate(r));
    }
    this.y += 14;
  }

  private footers(): void {
    const range = this.doc.bufferedPageRange();
    const siteName = this.info.siteName || 'IntellixBot';
    const footerLabel = `Generated by ${siteName}  |  ${this.info.name}`;
    for (let i = 0; i < range.count; i++) {
      this.doc.switchToPage(range.start + i);
      // Text below the bottom margin would otherwise start a new page
      this.doc.page.margins.bottom = 0;
      const y = this.doc.page.height - this.margin - 4;
      this.text.draw(
        this.text.lines(footerLabel, this.width - 100, 7, false, 1),
        this.margin,
        y,
        this.width - 100,
        7,
        { color: MUTED },
      );
      this.text.draw(
        this.text.lines(`Page ${i + 1} of ${range.count}`, 90, 7, false, 1),
        this.margin + this.width - 90,
        y,
        90,
        7,
        { color: MUTED, align: 'right' },
      );
    }
  }
}

export interface TabularPdfMetadata {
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

/** Generates an in-memory multi-script Unicode PDF buffer using the shared `PdfWriter` and Noto/Anek font assets. */
export async function generateUnicodeReportPdfBuffer(
  headers: Array<{ key: string; label: string; type?: string }>,
  rows: Record<string, unknown>[],
  metadata: TabularPdfMetadata,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const sink = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      callback();
    },
  });

  const mapType = (t?: string): ColumnType => {
    if (t === 'number' || t === 'boolean' || t === 'date') return t;
    return 'text';
  };
  const plannedColumns: PlannedColumn[] = headers.map((h) => ({
    key: h.key,
    label: h.label,
    type: mapType(h.type),
    group: 'General',
  }));

  const parsedDate = new Date(metadata.generatedAt);
  const generatedAt = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
  const info: ReportFileInfo = {
    name: metadata.reportName || 'Report',
    reportType: metadata.reportType || 'REPORT',
    siteName: metadata.siteName || 'IntellixBot',
    workspace: metadata.workspaceName || 'Workspace',
    period: metadata.dateRangeLabel || 'Current Period',
    timezone: 'UTC',
    dateBasis: 'Reported Period',
    generatedAt,
    generatedBy: metadata.generatedBy || 'System',
    filters: metadata.appliedFiltersSummary ? [`Filters: ${metadata.appliedFiltersSummary}`] : [],
  };

  const extras: PdfExtras = {
    options: {
      orientation: plannedColumns.length > 5 ? 'LANDSCAPE' : 'PORTRAIT',
      detail: 'DETAILED',
      statistics: true,
      charts: false,
      branding: true,
    },
    visibility: 'WORKSPACE',
    metrics: [{ key: 'total', label: 'Total Records', value: metadata.totalRows ?? rows.length, type: 'number' }],
    charts: [],
    groups: null,
    logo: null,
  };

  const writer = new PdfWriter(sink, plannedColumns, info, extras);
  const mappedRows: Cell[][] = rows.map((row) =>
    plannedColumns.map((col) => {
      const val = row[col.key];
      if (val === null || val === undefined || typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
        return val ?? null;
      }
      if (val instanceof Date) return val.toISOString();
      return String(val);
    }),
  );
  await writer.write(mappedRows);
  await writer.finish();
  return Buffer.concat(chunks);
}
