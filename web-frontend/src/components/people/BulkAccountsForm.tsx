'use client';

import React, { useMemo, useRef, useState } from 'react';
import { Download, Plus, Trash2, Upload } from 'lucide-react';
import { Notice } from '@/components/auth/AuthShell';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { AccountType, ActivationMethod, BulkResult, BulkRow, peopleApi } from '@/lib/api/people.api';
import { applyMapping, autoMap, BULK_FIELDS, BulkField, CSV_TEMPLATE, parseCsv, toCsv } from '@/lib/people/helpers';
import { Group, MultiPick, Select } from './parts';
import { PeopleOptions } from './usePeopleOptions';

const MAX_ROWS = 200;
const blank = (): BulkRow => ({ fullName: '', email: '', phoneNumber: '', department: '', designation: '' });
const batch = () => `bulk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob(['﻿', text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const STATUS: Record<string, { label: string; variant: 'success' | 'warning' | 'destructive' | 'secondary' }> = {
  READY: { label: 'Ready', variant: 'success' },
  EXISTING_ACCOUNT: { label: 'Has account', variant: 'warning' },
  SKIPPED: { label: 'Skipped', variant: 'secondary' },
  ERROR: { label: 'Needs fixing', variant: 'destructive' },
  CREATED: { label: 'Created', variant: 'success' },
  FAILED: { label: 'Failed', variant: 'destructive' },
};

/** Enter rows or import a CSV, check them on the server, then create. Nothing is sent before the check. */
export function BulkAccountsForm({
  workspaceId,
  options,
  defaultType = 'EMPLOYEE',
  defaultDepartmentId,
  defaultProjectIds,
  onCreated,
  onClose,
}: {
  workspaceId: string;
  options: PeopleOptions;
  defaultType?: AccountType;
  defaultDepartmentId?: string | null;
  defaultProjectIds?: string[];
  onCreated: () => void;
  onClose: () => void;
}) {
  const [source, setSource] = useState<'rows' | 'csv'>('rows');
  const [rows, setRows] = useState<BulkRow[]>([blank(), blank(), blank()]);
  const [csv, setCsv] = useState<string[][] | null>(null);
  const [map, setMap] = useState<Partial<Record<BulkField, number>>>({});
  const [type, setType] = useState<AccountType>(defaultType === 'CUSTOM' ? 'EMPLOYEE' : defaultType);
  const [departmentId, setDepartmentId] = useState(defaultDepartmentId || '');
  const [projectIds, setProjectIds] = useState<string[]>(defaultProjectIds || []);
  const [activation, setActivation] = useState<ActivationMethod>('DIRECT');
  const [preview, setPreview] = useState<BulkResult | null>(null);
  const [key, setKey] = useState(batch);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const preset = options.presets.find((p) => p.type === type);
  const restricted = Boolean(preset?.scoped);
  const data = useMemo<BulkRow[]>(
    () =>
      source === 'csv'
        ? csv
          ? applyMapping(csv.slice(1), map)
          : []
        : rows.filter((r) => r.fullName.trim() || r.email?.trim() || r.phoneNumber?.trim()),
    [source, csv, map, rows],
  );
  const reset = () => {
    setPreview(null);
    setError(null);
    setKey(batch());
  };

  const readCsv = (text: string) => {
    reset();
    const parsed = parseCsv(text);
    if (parsed.length < 2) {
      setCsv(null);
      return setError('That file has no data rows. The first row must contain column names.');
    }
    if (parsed.length - 1 > MAX_ROWS) {
      setCsv(null);
      return setError(`Import up to ${MAX_ROWS} people at a time. This file has ${parsed.length - 1}.`);
    }
    setCsv(parsed);
    setMap(autoMap(parsed[0]));
  };

  const run = async (dryRun: boolean) => {
    setError(null);
    if (!data.length) return setError('Add at least one person.');
    if (restricted && !projectIds.length) return setError('Select at least one project for this account type.');
    setBusy(true);
    try {
      const res = await peopleApi.bulk(workspaceId, {
        rows: data.map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v?.trim())) as unknown as BulkRow)
          .map((r) => ({ ...r, fullName: r.fullName || '' })),
        common: {
          accountType: type,
          activationMethod: activation,
          departmentId: !restricted && departmentId ? departmentId : undefined,
          projectIds: projectIds.length ? projectIds : undefined,
        },
        dryRun,
        batchKey: key,
      });
      setPreview(res);
      if (!dryRun) onCreated();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The check failed. Nothing was created.');
    } finally {
      setBusy(false);
    }
  };

  if (preview) {
    const done = !preview.dryRun;
    const problems = preview.rows.filter((r) => ['ERROR', 'FAILED', 'SKIPPED'].includes(r.status));
    const overSeats = !done && preview.availableSeats !== null && preview.ready > preview.availableSeats;
    return (
      <>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-6">
          <p className="text-sm">
            {done
              ? `${preview.created} created, ${preview.skipped} skipped, ${preview.failed} failed.`
              : `${preview.ready} ready, ${preview.skipped} skipped, ${preview.failed} need fixing. Nothing has been created yet.`}
            {preview.availableSeats !== null && ` ${preview.availableSeats} seats left on your plan.`}
          </p>
          {overSeats && (
            <Notice>
              Your plan has {preview.availableSeats} seats left for {preview.ready} people. Those beyond the limit will fail.
            </Notice>
          )}
          {error && <Notice>{error}</Notice>}
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted text-xs">
                <tr>
                  <th className="px-3 py-2 font-semibold">Row</th>
                  <th className="px-3 py-2 font-semibold">Name</th>
                  <th className="px-3 py-2 font-semibold">Result</th>
                  <th className="px-3 py-2 font-semibold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {preview.rows.map((r) => (
                  <tr key={r.index}>
                    <td className="px-3 py-2 tabular-nums text-muted-foreground">{r.index + 1}</td>
                    <td className="px-3 py-2">{r.fullName || '—'}</td>
                    <td className="px-3 py-2">
                      <Badge variant={STATUS[r.status].variant}>{STATUS[r.status].label}</Badge>
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">{r.message || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <footer className="flex flex-wrap items-center gap-2 border-t border-border px-6 py-3.5">
          {problems.length > 0 && (
            <Button
              variant="ghost"
              onClick={() =>
                download(
                  'people-import-errors.csv',
                  toCsv([
                    ['Row', ...BULK_FIELDS.map((x) => x.label), 'Result', 'Reason'],
                    ...problems.map((p) => [
                      p.index + 1,
                      ...BULK_FIELDS.map((x) => (data[p.index] as BulkRow | undefined)?.[x.key] || ''),
                      STATUS[p.status].label,
                      p.message,
                    ]),
                  ]),
                )
              }
            >
              <Download className="h-4 w-4" /> Error report
            </Button>
          )}
          {done && preview.rows.some((r) => r.activationUrl) && (
            <Button
              variant="ghost"
              onClick={() =>
                download(
                  'activation-links.csv',
                  toCsv([['Name', 'Link'], ...preview.rows.filter((r) => r.activationUrl).map((r) => [r.fullName, r.activationUrl])]),
                )
              }
            >
              <Download className="h-4 w-4" /> Activation links
            </Button>
          )}
          <span className="flex-1" />
          {done ? (
            <Button onClick={onClose}>Done</Button>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setPreview(null)}>Back</Button>
              <Button loading={busy} disabled={preview.ready === 0} onClick={() => run(false)}>
                Create {preview.ready} {preview.ready === 1 ? 'account' : 'accounts'}
              </Button>
            </>
          )}
        </footer>
      </>
    );
  }

  const cell = (i: number, k: keyof BulkRow, label: string) => (
    <input
      value={rows[i][k] || ''}
      aria-label={`${label}, row ${i + 1}`}
      onChange={(e) => {
        reset();
        setRows((p) => p.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)));
      }}
      className="h-9 w-full min-w-[120px] rounded-lg border border-border bg-input px-2.5 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/30"
    />
  );

  return (
    <>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-6">
        {error && <Notice>{error}</Notice>}
        <Group title="Applied to everyone" hint="A row’s own account type or department wins.">
          <div className="grid gap-4 sm:grid-cols-3">
            <Select label="Account type" value={type} onChange={(v) => { setType(v as AccountType); reset(); }}>
              {options.presets.filter((p) => p.allowed && p.type !== 'CUSTOM').map((p) => (
                <option key={p.type} value={p.type}>{p.label}</option>
              ))}
            </Select>
            <Select label="Department" value={departmentId} disabled={restricted} onChange={(v) => { setDepartmentId(v); reset(); }}>
              <option value="">None</option>
              {options.departments.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </Select>
            <Select label="Activation" value={activation} onChange={(v) => { setActivation(v as ActivationMethod); reset(); }}>
              <option value="DIRECT">Add now (no invitation)</option>
              <option value="WHATSAPP">WhatsApp, or email if no number</option>
              <option value="EMAIL">Email, or WhatsApp if no address</option>
              <option value="PASSWORD_SETUP">Activation with password setup</option>
              <option value="LINK">I will share the links</option>
              <option value="NONE">Save as drafts</option>
            </Select>
          </div>
          <MultiPick label="Projects" options={options.projects} value={projectIds} onChange={(v) => { setProjectIds(v); reset(); }} empty="No projects yet." />
        </Group>

        <Group title="People">
          <div className="flex flex-wrap items-center gap-2">
            {(['rows', 'csv'] as const).map((s) => (
              <Button key={s} type="button" size="sm" variant={source === s ? 'primary' : 'secondary'} onClick={() => { setSource(s); reset(); }}>
                {s === 'rows' ? 'Type them in' : 'Import CSV'}
              </Button>
            ))}
            <span className="flex-1" />
            <Button type="button" size="sm" variant="ghost" onClick={() => download('people-template.csv', CSV_TEMPLATE)}>
              <Download className="h-3.5 w-3.5" /> Template
            </Button>
          </div>

          {source === 'rows' ? (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-muted-foreground">
                    <tr>
                      {['Full name', 'WhatsApp (with +code)', 'Email', 'Department', 'Designation', ''].map((h) => (
                        <th key={h} className="px-1 pb-1.5 font-medium">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((_, i) => (
                      <tr key={i}>
                        <td className="p-1">{cell(i, 'fullName', 'Full name')}</td>
                        <td className="p-1">{cell(i, 'phoneNumber', 'WhatsApp number')}</td>
                        <td className="p-1">{cell(i, 'email', 'Email')}</td>
                        <td className="p-1">{cell(i, 'department', 'Department')}</td>
                        <td className="p-1">{cell(i, 'designation', 'Designation')}</td>
                        <td className="p-1">
                          <button type="button" aria-label={`Remove row ${i + 1}`} disabled={rows.length === 1} onClick={() => { reset(); setRows((p) => p.filter((_r, j) => j !== i)); }} className="rounded-lg p-2 text-muted-foreground hover:text-destructive disabled:opacity-40">
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Button type="button" size="sm" variant="ghost" disabled={rows.length >= MAX_ROWS} onClick={() => setRows((p) => [...p, blank()])}>
                <Plus className="h-3.5 w-3.5" /> Add row
              </Button>
            </>
          ) : (
            <>
              <input
                ref={file}
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                onChange={async (e) => {
                  const picked = e.target.files?.[0];
                  e.target.value = '';
                  if (!picked) return;
                  if (picked.size > 1_000_000) return setError('That file is larger than 1 MB.');
                  readCsv(await picked.text());
                }}
              />
              <button type="button" onClick={() => file.current?.click()} className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 py-6 text-sm font-medium hover:bg-surface-hover">
                <Upload className="h-4 w-4" /> {csv ? 'Choose another file' : 'Choose a CSV file'}
              </button>
              {csv && (
                <>
                  <p className="text-sm text-muted-foreground">{csv.length - 1} people found. Match the columns:</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {BULK_FIELDS.map((x) => (
                      <Select key={x.key} label={'required' in x ? `${x.label} (required)` : x.label} value={map[x.key] === undefined ? '' : String(map[x.key])} onChange={(v) => { reset(); setMap((m) => ({ ...m, [x.key]: v === '' ? undefined : Number(v) })); }}>
                        <option value="">Not in this file</option>
                        {csv[0].map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                      </Select>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </Group>
      </div>
      <footer className="flex items-center justify-end gap-2 border-t border-border px-6 py-3.5">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button loading={busy} disabled={!data.length || (source === 'csv' && map.fullName === undefined)} onClick={() => run(true)}>
          Check {data.length || ''} {data.length === 1 ? 'person' : 'people'}
        </Button>
      </footer>
    </>
  );
}
