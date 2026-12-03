'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, Columns3, Download, ExternalLink, Info, Maximize2, Minimize2, Printer, RefreshCw, Search, X } from 'lucide-react';
import { errorText } from '@/components/ideas/IdeaShared';
import { isRequestAborted } from '@/lib/api/client';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import type { Cell, InsightTable, PlannedColumn, ReportCenterApi, ReportData, ReportDetail } from '@/lib/api/report-center.api';
import { formatCell, formatInstant, metricText } from '@/lib/reports/center-helpers';
import { cn } from '@/lib/utils';
import { ChartCard, chartValue } from './Charts';
import { MetricGrid } from './InsightPage';
import { AiInsightsPanel } from '../ai/AiInsightsPanel';
import { inputClass, Notice, VisibilityMark } from './parts';

const WIDE = new Set(['title', 'description', 'session_notes', 'completion_notes', 'request_title']);
const defaultWidth = (c: PlannedColumn) => (WIDE.has(c.key) ? 280 : c.type === 'datetime' ? 170 : c.type === 'text' || c.type === 'url' ? 170 : 130);

/** Shows the stored snapshot. Nothing here reads live task data. */
export function ReportViewer({
  api, reportId, links, defaultView, fallbackSiteName, fallbackWorkspaceName, onClose, onRegenerate, workspaceId,
}: {
  /** Inside the app only: enables AI insights on completed reports */
  workspaceId?: string;
  api: ReportCenterApi; reportId: string; /** Task pages exist only inside the app, not in the client portal */ links: boolean; defaultView?: 'summary' | 'detailed';
  fallbackSiteName?: string; fallbackWorkspaceName?: string;
  onClose: () => void; onRegenerate: (r: ReportDetail) => void;
}) {
  const [report, setReport] = useState<ReportDetail | null>(null);
  const [data, setData] = useState<ReportData | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [sort, setSort] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [widths, setWidths] = useState<Record<string, number>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [full, setFull] = useState(false);
  const [panel, setPanel] = useState<'info' | 'columns' | null>(null);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [mode, setMode] = useState<'summary' | 'detailed'>(defaultView ?? 'detailed');
  const [printing, setPrinting] = useState(false);
  const sequence = useRef(0);

  useEffect(() => {
    const ctrl = new AbortController();
    api
      .get(reportId, ctrl.signal)
      .then(setReport)
      .catch((e) => !isRequestAborted(e) && setError(errorText(e)));
    return () => ctrl.abort();
  }, [api, reportId]);
  useEffect(() => {
    const t = setTimeout(() => { setDebounced(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const ready = report?.status === 'COMPLETED';
  useEffect(() => {
    if (!ready) return;
    const ctrl = new AbortController();
    const mine = ++sequence.current;
    api
      .data(
        reportId,
        { page, pageSize, search: debounced || undefined, sort: sort?.key, direction: sort?.direction },
        ctrl.signal,
      )
      .then((d) => { if (mine === sequence.current) { setData(d); setError(''); } })
      .catch((e) => mine === sequence.current && !isRequestAborted(e) && setError(errorText(e)));
    return () => ctrl.abort();
  }, [api, reportId, ready, page, pageSize, debounced, sort]);

  const columns = (data?.columns || report?.columns || []).map((c, i) => ({ ...c, i })).filter((c) => !hidden.has(c.key));
  const identity = columns.find((c) => c.key === 'title') || columns[0];
  const width = (c: PlannedColumn) => widths[c.key] ?? defaultWidth(c);

  const resize = (c: PlannedColumn, e: React.PointerEvent) => {
    e.preventDefault();
    const from = e.clientX;
    const start = width(c);
    const onMove = (m: PointerEvent) => setWidths((w) => ({ ...w, [c.key]: Math.min(800, Math.max(70, start + m.clientX - from)) }));
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const download = async () => {
    setDownloading(true);
    try { await api.download(reportId); } catch (e) { setError(errorText(e)); } finally { setDownloading(false); }
  };

  const hasSummary = Boolean(report?.summaryData?.metrics.length);
  const summary = hasSummary && mode === 'summary';
  const brandSite = report?.branding?.siteName || fallbackSiteName || 'IntellixBot';
  const brandWorkspace = report?.branding?.workspaceName || fallbackWorkspaceName;
  const print = async () => {
    setPrinting(true);
    try {
      await printReport(api, report!, summary, brandSite, brandWorkspace);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPrinting(false);
    }
  };

  const cell = (v: Cell, c: PlannedColumn & { i: number }, row: number, taskId: string | null) => {
    const text = formatCell(v, c.type, data!.timezone, c.key);
    if (text === '') return <span className="text-muted-foreground" title="Not available">–</span>;
    if (c.type === 'url') return <a href={text} target="_blank" rel="noreferrer noopener" className="text-primary hover:underline">Open task</a>;
    const id = `${row}:${c.key}`;
    const long = text.length > 80 || text.includes('\n');
    const open = expanded.has(id);
    return (
      <span className="flex items-start gap-1">
        <span className={cn('min-w-0 flex-1', open ? 'whitespace-pre-wrap [overflow-wrap:anywhere]' : 'truncate')}>{text}</span>
        {long && (
          <button type="button" className="shrink-0 text-primary hover:underline" aria-expanded={open} onClick={() => setExpanded((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; })}>
            {open ? 'less' : 'more'}
          </button>
        )}
        {links && taskId && c.key === identity?.key && (
          <Link href={`/tasks/${taskId}`} target="_blank" aria-label={`Open task ${text}`} className="shrink-0 text-muted-foreground hover:text-primary"><ExternalLink className="h-3.5 w-3.5" /></Link>
        )}
      </span>
    );
  };

  return (
    <Dialog open variant="side" ariaLabel="Report" onClose={onClose} className={full ? 'max-w-none' : 'max-w-7xl'}>
      <header className="shrink-0 space-y-3 border-b border-border px-4 py-4 sm:px-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {report && (
              <p className="mb-0.5 flex flex-wrap items-center gap-x-2 text-xs font-medium text-muted-foreground">
                <span>{brandSite}</span>
                {brandWorkspace && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{brandWorkspace}</span>
                  </>
                )}
              </p>
            )}
            <h2 className="truncate text-lg font-bold">{report?.name || 'Report'}</h2>
            {report && (
              <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span>{report.reportTypeLabel}</span>
                <span>{report.periodLabel}</span>
                {report.completedAt && <span>Generated {formatInstant(report.completedAt, report.timezone)}</span>}
                <span>by {report.createdBy.name}</span>
                <VisibilityMark value={report.visibility} />
                <span>{(report.recordCount ?? 0).toLocaleString()} records</span>
                <span>{report.columnCount} columns</span>
              </p>
            )}
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-lg p-1 text-muted-foreground hover:bg-surface-hover"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasSummary && (
            <div role="tablist" aria-label="Report view" className="flex rounded-xl border border-border p-0.5">
              {(['summary', 'detailed'] as const).map((v) => (
                <button key={v} type="button" role="tab" aria-selected={mode === v} onClick={() => setMode(v)} className={cn('rounded-lg px-3 py-1 text-xs font-medium', mode === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')}>
                  {v === 'summary' ? 'Summary' : 'Details'}
                </button>
              ))}
            </div>
          )}
          <div className={cn('relative w-full sm:w-64', summary && 'hidden')}>
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
            <input aria-label="Search this report" placeholder="Search this report" value={search} onChange={(e) => setSearch(e.target.value)} className={cn(inputClass, 'pl-8')} />
          </div>
          <span className="hidden flex-1 sm:block" />
          <Button size="sm" variant="secondary" className={summary ? 'hidden' : undefined} aria-expanded={panel === 'columns'} onClick={() => setPanel((p) => (p === 'columns' ? null : 'columns'))}><Columns3 className="h-4 w-4" /> Columns</Button>
          <Button size="sm" variant="secondary" aria-expanded={panel === 'info'} onClick={() => setPanel((p) => (p === 'info' ? null : 'info'))}><Info className="h-4 w-4" /> Information</Button>
          <Button size="sm" variant="secondary" className="hidden lg:inline-flex" onClick={() => setFull((f) => !f)}>{full ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />} {full ? 'Exit full screen' : 'Full screen'}</Button>
          {ready && <Button size="sm" variant="secondary" loading={printing} onClick={print}><Printer className="h-4 w-4" /> Print</Button>}
          {report?.actions.includes('regenerate') && <Button size="sm" variant="secondary" onClick={() => onRegenerate(report)}><RefreshCw className="h-4 w-4" /> Regenerate</Button>}
          {report?.actions.includes('download') && <Button size="sm" loading={downloading} onClick={download}><Download className="h-4 w-4" /> Download</Button>}
        </div>
        {panel === 'columns' && (
          <div className="flex max-h-40 flex-wrap gap-x-4 gap-y-1 overflow-y-auto rounded-xl border border-border p-3">
            {(data?.columns || []).map((c) => (
              <label key={c.key} className="flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox" className="accent-primary" checked={!hidden.has(c.key)}
                  disabled={!hidden.has(c.key) && columns.length === 1}
                  onChange={() => setHidden((s) => { const n = new Set(s); if (n.has(c.key)) n.delete(c.key); else n.add(c.key); return n; })}
                />
                {c.label}
              </label>
            ))}
          </div>
        )}
        {panel === 'info' && report && (
          <dl className="grid max-h-56 gap-x-8 overflow-y-auto rounded-xl border border-border p-3 sm:grid-cols-2">
            {[
              { label: 'Website', value: brandSite },
              ...(brandWorkspace ? [{ label: 'Workspace', value: brandWorkspace }] : []),
              ...report.summary,
              ...(report.expiresAt ? [{ label: 'Kept until', value: formatInstant(report.expiresAt, report.timezone) }] : []),
              { label: 'Version', value: String(report.versionNumber) },
            ].map((l) => (
              <div key={l.label} className="flex justify-between gap-4 py-1 text-xs"><dt className="text-muted-foreground">{l.label}</dt><dd className="text-right font-medium">{l.value}</dd></div>
            ))}
          </dl>
        )}
        {report?.notice && <Notice text={report.notice} bad />}
      </header>

      <div className="min-h-0 flex-1 overflow-auto" tabIndex={0} aria-label="Report rows">
        {error && <div className="p-4"><Notice bad text={error} /></div>}
        {!data && !error && (report && !ready ? <p className="p-10 text-center text-sm text-muted-foreground">This report has no results to show.</p> : <div className="p-4"><Skeleton className="h-96" /></div>)}
        {ready && workspaceId && report?.summaryData && (
          <div className="px-4 pt-4 sm:px-6"><AiInsightsPanel workspaceId={workspaceId} source={{ kind: 'saved', reportId }} compact /></div>
        )}
        {summary && report?.summaryData && (
          <div className="space-y-5 p-4 sm:p-6">
            <p className="text-xs text-muted-foreground">Figures of this saved report. They do not change when tasks change.</p>
            <MetricGrid metrics={report.summaryData.metrics} />
            {report.summaryData.charts.length > 0 && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{report.summaryData.charts.map((c) => <ChartCard key={c.key} chart={c} />)}</div>}
            {report.summaryData.groups && <GroupTable g={report.summaryData.groups} timezone={report.timezone} />}
          </div>
        )}
        {data && !summary && (
          <>
            <table className="hidden border-separate border-spacing-0 text-left text-xs md:table" style={{ tableLayout: 'fixed', width: columns.reduce((n, c) => n + width(c), 0) }}>
              <caption className="sr-only">{report?.name}</caption>
              <colgroup>{columns.map((c) => <col key={c.key} style={{ width: width(c) }} />)}</colgroup>
              <thead>
                <tr>
                  {columns.map((c, n) => {
                    const on = sort?.key === c.key;
                    return (
                      <th
                        key={c.key} scope="col" aria-sort={on ? (sort!.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
                        className={cn('sticky top-0 border-b border-r border-border bg-muted px-3 py-2 font-semibold', n === 0 ? 'left-0 z-20' : 'z-10')}
                      >
                        <button
                          type="button" className="flex w-full items-center gap-1 text-left"
                          onClick={() => { setPage(1); setSort(!on ? { key: c.key, direction: 'asc' } : sort!.direction === 'asc' ? { key: c.key, direction: 'desc' } : null); }}
                        >
                          <span className="truncate">{c.label}</span>
                          {on && (sort!.direction === 'asc' ? <ArrowUp className="h-3 w-3 shrink-0" aria-hidden /> : <ArrowDown className="h-3 w-3 shrink-0" aria-hidden />)}
                        </button>
                        <span role="separator" aria-hidden onPointerDown={(e) => resize(c, e)} className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize touch-none hover:bg-primary/40" />
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.n} className="group">
                    {columns.map((c, n) => (
                      <td
                        key={c.key}
                        className={cn('border-b border-r border-border px-3 py-2 align-top group-hover:bg-surface-hover', n === 0 && 'sticky left-0 z-[5] bg-surface', ['number', 'percent', 'duration'].includes(c.type) && 'tabular-nums')}
                      >
                        {cell(r.cells[c.i], c, r.n, r.taskId)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="space-y-3 p-3 md:hidden">
              {data.rows.map((r) => (
                <li key={r.n} className="rounded-2xl border border-border p-3 text-sm">
                  {identity && <div className="mb-2 font-semibold">{cell(r.cells[identity.i], identity, r.n, r.taskId)}</div>}
                  <dl className="space-y-1">
                    {columns.filter((c) => c.key !== identity?.key).map((c) => (
                      <div key={c.key} className="flex justify-between gap-4 text-xs"><dt className="shrink-0 text-muted-foreground">{c.label}</dt><dd className="min-w-0 text-right">{cell(r.cells[c.i], c, r.n, r.taskId)}</dd></div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
            {!data.rows.length && <p className="p-10 text-center text-sm text-muted-foreground">{debounced ? 'Nothing in this report matches your search.' : 'This report has no records.'}</p>}
          </>
        )}
      </div>

      {data && !summary && (
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2 text-xs sm:px-6">
          <span className="text-muted-foreground" aria-live="polite">{data.meta.total.toLocaleString()} records, page {data.meta.page} of {data.meta.totalPages}</span>
          <span className="flex items-center gap-2">
            <select aria-label="Rows per page" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className={cn(inputClass, 'h-8 w-auto text-xs')}>
              {[25, 50, 100, 200].map((n) => <option key={n} value={n}>{n} rows</option>)}
            </select>
            <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
            <Button size="sm" variant="secondary" disabled={page >= data.meta.totalPages} onClick={() => setPage(page + 1)}>Next</Button>
          </span>
        </footer>
      )}
    </Dialog>
  );
}

function GroupTable({ g, timezone }: { g: InsightTable; timezone: string }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-border">
      <table className="w-full text-left text-xs">
        <caption className="p-3 text-left text-sm font-semibold">{g.title}</caption>
        <thead className="bg-muted"><tr><th scope="col" className="px-3 py-2">{g.labelHeading}</th>{g.columns.map((c) => <th key={c.key} scope="col" className="px-3 py-2">{c.label}</th>)}</tr></thead>
        <tbody>{g.rows.map((r) => <tr key={r.id} className="border-t border-border"><td className="px-3 py-2 font-medium">{r.label}</td>{r.cells.map((v, i) => <td key={i} className="px-3 py-2 tabular-nums">{formatCell(v, g.columns[i].type, timezone) || '–'}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const PRINT_ROWS = 2000;

/** Prints the saved snapshot from an isolated frame. Text is inserted as text, never as markup. */
async function printReport(api: ReportCenterApi, report: ReportDetail, summaryOnly: boolean, siteName: string, workspaceName?: string): Promise<void> {
  const rows: Cell[][] = [];
  if (!summaryOnly) {
    for (let page = 1; rows.length < PRINT_ROWS; page++) {
      const d = await api.data(report.id, { page, pageSize: 200 });
      rows.push(...d.rows.map((r) => r.cells));
      if (page >= d.meta.totalPages) break;
    }
  }
  const frame = document.createElement('iframe');
  frame.title = `Print ${report.name}`;
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, parent: Node = doc.body): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    if (text !== undefined) e.textContent = text;
    parent.appendChild(e);
    return e;
  };
  doc.title = `${report.name} | ${siteName}`;
  el('style', 'body{font:11px system-ui,sans-serif;color:#111827;background:#fff}.brand-bar{display:flex;justify-content:space-between;align-items:baseline;border-bottom:1.5px solid #e5e7eb;padding-bottom:6px;margin-bottom:10px;font-size:10px;color:#4b5563}.brand-site{font-weight:700;color:#111827;font-size:12px}h1{font-size:18px;margin:0 0 4px}h2{font-size:13px;margin:14px 0 4px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #d1d5db;padding:3px 5px;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#f3f4f6}thead{display:table-header-group}tr{break-inside:avoid}p{margin:2px 0}.print-footer{margin-top:16px;padding-top:6px;border-top:1px solid #e5e7eb;font-size:9px;color:#6b7280}@page{size:A4 landscape;margin:12mm}', doc.head);
  const bar = el('div');
  bar.className = 'brand-bar';
  const leftBrand = el('span', siteName, bar);
  leftBrand.className = 'brand-site';
  if (workspaceName) el('span', `Workspace: ${workspaceName}`, bar);
  el('h1', report.name);
  report.summary.forEach((l) => el('p', `${l.label}: ${l.value}`));
  const table = (heads: string[], body: string[][]): void => {
    const t = el('table');
    const tr = el('tr', undefined, el('thead', undefined, t));
    heads.forEach((h) => el('th', h, tr));
    const tb = el('tbody', undefined, t);
    body.forEach((r) => { const x = el('tr', undefined, tb); r.forEach((c) => el('td', c, x)); });
  };
  const s = report.summaryData;
  if (s?.metrics.length) {
    el('h2', 'Summary');
    table(['Figure', 'Value'], s.metrics.map((m) => [m.label, metricText(m)]));
    if (summaryOnly) s.charts.forEach((c) => { el('h2', c.title); table(['', ...c.series], c.points.map((p) => [p.label, chartValue(p.value, c.format), ...(c.series.length > 1 ? [chartValue(p.value2 ?? 0, c.format)] : [])])); });
  }
  if (!summaryOnly) {
    el('h2', 'Details');
    table(report.columns.map((c) => c.label), rows.map((r) => r.map((v, i) => formatCell(v, report.columns[i].type, report.timezone, report.columns[i].key))));
    if ((report.recordCount ?? 0) > rows.length) el('p', `Printed ${rows.length} of ${report.recordCount} records. Download the report for all of them.`);
  }
  const foot = el('p', `Generated by ${siteName}${workspaceName ? ` · Workspace: ${workspaceName}` : ''}`);
  foot.className = 'print-footer';
  await new Promise((r) => setTimeout(r, 50));
  frame.contentWindow!.focus();
  frame.contentWindow!.print();
  setTimeout(() => frame.remove(), 60_000);
}
