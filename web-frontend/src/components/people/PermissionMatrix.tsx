'use client';

import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { buildMatrix, cellValue, MATRIX_ACTIONS, Override, roleValue, SCOPE_LABELS, setCell } from '@/lib/people/helpers';
import { cn } from '@/lib/utils';

const SCOPES = ['OWN', 'ASSIGNED', 'TEAM', 'DEPARTMENT', 'SELECTED_PROJECTS', 'ALL'];

/**
 * Modules by action. Each cell follows the role until it is changed, and every change is a real
 * permission override enforced by the server.
 */
export function PermissionMatrix({
  keys,
  role,
  value,
  onChange,
  canGrant,
  readOnly,
}: {
  keys: string[];
  role: Array<{ key: string; scope: string }>;
  value: Override[];
  onChange: (v: Override[]) => void;
  /** Permissions the current person may hand out; others can only be withheld. */
  canGrant: (key: string) => boolean;
  readOnly?: boolean;
}) {
  const [q, setQ] = useState('');
  const [changedOnly, setChangedOnly] = useState(false);
  const query = q.trim().toLowerCase();
  const rows = useMemo(() => buildMatrix(keys), [keys]);
  const shown = rows.filter(
    (r) =>
      (!query ||
        r.label.toLowerCase().includes(query) ||
        Object.values(r.cells).some((cellKeys) =>
          (cellKeys || []).some((k) => k.toLowerCase().includes(query)),
        )) &&
      (!changedOnly || Object.values(r.cells).some((k) => cellValue(k || [], value) !== '')),
  );
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-input px-3">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Find a module or permission key"
            aria-label="Find a module or permission key"
            className="w-full min-w-0 bg-transparent text-sm outline-none"
          />
        </div>
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input
            type="checkbox"
            checked={changedOnly}
            onChange={(e) => setChangedOnly(e.target.checked)}
            className="h-4 w-4 accent-[var(--primary)]"
          />
          Customised only ({value.length})
        </label>
      </div>
      <div className="max-h-[420px] overflow-auto rounded-xl border border-border">
        <table className="w-full border-separate border-spacing-0 text-left text-xs">
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-20 border-b border-border bg-muted px-3 py-2 font-semibold text-foreground">Module</th>
              {MATRIX_ACTIONS.map((a) => (
                <th key={a} className="sticky top-0 z-10 border-b border-border bg-muted px-2 py-2 font-semibold text-foreground">
                  {a}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.module}>
                <th
                  scope="row"
                  className="sticky left-0 z-10 whitespace-nowrap border-b border-border bg-surface px-3 py-1.5 font-medium text-foreground"
                >
                  {r.label}
                </th>
                {MATRIX_ACTIONS.map((a) => {
                  const cell = r.cells[a];
                  if (!cell)
                    return (
                      <td key={a} className="border-b border-border px-2 py-1.5 text-muted-foreground" aria-label="Not applicable">
                        –
                      </td>
                    );
                  const v = cellValue(cell, value);
                  const grantable = cell.every(canGrant);
                  return (
                    <td key={a} className="border-b border-border px-1 py-1">
                      <select
                        aria-label={`${r.label}: ${a}`}
                        title={
                          grantable
                            ? `${cell.join(', ')} (following role or override)`
                            : `${cell.join(', ')} (delegation ceiling: only withholding / role default available)`
                        }
                        value={v}
                        disabled={readOnly}
                        onChange={(e) => onChange(setCell(cell, e.target.value, value))}
                        className={cn(
                          'h-8 w-[124px] rounded-lg border px-1.5 text-xs outline-none focus:ring-2 focus:ring-primary/30',
                          v === ''
                            ? 'border-transparent bg-transparent text-muted-foreground hover:border-border'
                            : v === 'NO_ACCESS'
                              ? 'border-destructive/40 bg-destructive/15 font-medium text-destructive-ink'
                              : 'border-primary/40 bg-primary/10 font-medium text-primary',
                        )}
                      >
                        <option value="">{roleValue(cell, role)} (inherited)</option>
                        {v === 'MIXED' && <option value="MIXED">Mixed</option>}
                        {grantable &&
                          SCOPES.map((s) => (
                            <option key={s} value={s}>
                              {SCOPE_LABELS[s]}
                            </option>
                          ))}
                        <option value="NO_ACCESS">No access (deny)</option>
                      </select>
                    </td>
                  );
                })}
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-center text-sm text-muted-foreground">
                  Nothing to show.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
