'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Users, UserMinus, AlertTriangle } from 'lucide-react';
import {
  AudienceOptions,
  AudiencePreview,
  AudienceSpec,
  workspaceNotificationsApi,
} from '@/lib/api/notifications.api';
import { AUDIENCE_GROUPS, cleanAudienceSpec, toggleInList } from '@/lib/notifications/audience';

export interface AudienceValue {
  recipientTypes: string[];
  audience: AudienceSpec;
}

const CHANNEL_LABELS: Record<string, string> = {
  IN_APP: 'In-app',
  EMAIL: 'Email',
  WHATSAPP: 'WhatsApp',
  WEB_PUSH: 'Browser push',
  MOBILE_PUSH: 'Mobile push',
};

/**
 * Picks who receives a notification: dynamic audiences (assignees, managers,
 * reports...), selected teams/departments/permissions/clients, and exclusions.
 * Shows a live preview resolved by the server against current membership.
 */
export function NotificationAudienceBuilder({
  workspaceId,
  eventKey,
  channels,
  value,
  onChange,
}: {
  workspaceId: string;
  eventKey?: string;
  channels: string[];
  value: AudienceValue;
  onChange: (v: AudienceValue) => void;
}) {
  const [options, setOptions] = useState<AudienceOptions | null>(null);
  const [preview, setPreview] = useState<AudiencePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [permissionInput, setPermissionInput] = useState('');
  const seq = useRef(0);

  useEffect(() => {
    workspaceNotificationsApi.getAudienceOptions(workspaceId).then(setOptions).catch(() => setOptions(null));
  }, [workspaceId]);

  const spec = value.audience || {};
  const types = value.recipientTypes;
  const labelOf = useMemo(() => new Map((options?.recipientTypes || []).map((t) => [t.key, t])), [options]);

  const set = (patch: Partial<AudienceValue>) => onChange({ ...value, ...patch, audience: cleanAudienceSpec({ ...spec, ...(patch.audience || {}) }) });
  const setSpec = (patch: Partial<AudienceSpec>) => onChange({ ...value, audience: cleanAudienceSpec({ ...spec, ...patch }) });
  const setExclude = (patch: Partial<NonNullable<AudienceSpec['exclude']>>) => setSpec({ exclude: { ...(spec.exclude || {}), ...patch } });

  // Live preview, debounced.
  useEffect(() => {
    if (types.length === 0) {
      setPreview(null);
      return;
    }
    const id = ++seq.current;
    const t = setTimeout(async () => {
      setPreviewing(true);
      setPreviewError(null);
      try {
        const res = await workspaceNotificationsApi.previewAudience(workspaceId, {
          eventKey,
          recipientTypes: types,
          audience: spec,
          channels: channels.length ? channels : ['IN_APP'],
        });
        if (id === seq.current) setPreview(res);
      } catch (e: any) {
        if (id === seq.current) setPreviewError(e?.message || 'Preview is not available.');
      } finally {
        if (id === seq.current) setPreviewing(false);
      }
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, eventKey, JSON.stringify(types), JSON.stringify(spec), JSON.stringify(channels)]);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_18rem]">
      <div className="space-y-4">
        {AUDIENCE_GROUPS.map((group) => (
          <fieldset key={group.title}>
            <legend className="mb-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">{group.title}</legend>
            <div className="flex flex-wrap gap-1.5">
              {group.types.map((key) => {
                const meta = labelOf.get(key);
                const on = types.includes(key);
                return (
                  <button
                    key={key}
                    type="button"
                    title={meta?.description}
                    aria-label={meta?.label || key}
                    aria-pressed={on}
                    onClick={() => set({ recipientTypes: toggleInList(types, key) })}
                    className={`rounded-md border px-2 py-1 text-xs ${
                      on
                        ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                        : 'border-slate-200 text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {meta?.label || key}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}

        {types.includes('SELECTED_TEAMS') || types.includes('TEAM_LEADERS') ? (
          <MultiPick
            label={types.includes('SELECTED_TEAMS') ? 'Teams' : 'Teams (leave empty to use the teams of the people involved)'}
            items={(options?.teams || []).map((t) => ({ id: t.id, name: t.name }))}
            selected={spec.teamIds || []}
            onChange={(teamIds) => setSpec({ teamIds })}
            empty="This organization has no teams yet."
          />
        ) : null}

        {types.includes('SELECTED_DEPARTMENTS') || types.includes('DEPARTMENT_HEADS') ? (
          <div className="space-y-1.5">
            <MultiPick
              label={types.includes('SELECTED_DEPARTMENTS') ? 'Departments' : 'Departments (leave empty to use the related department)'}
              items={(options?.departments || []).map((d) => ({ id: d.id, name: d.name }))}
              selected={spec.departmentIds || []}
              onChange={(departmentIds) => setSpec({ departmentIds })}
              empty="No departments yet."
            />
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={Boolean(spec.includeSubDepartments)} onChange={(e) => setSpec({ includeSubDepartments: e.target.checked })} />
              Include sub-departments
            </label>
          </div>
        ) : null}

        {types.includes('PERMISSION_GROUP') && (
          <div>
            <p className="mb-1 text-xs font-medium text-slate-700 dark:text-slate-300">Permissions</p>
            <div className="flex flex-wrap items-center gap-1.5">
              {(spec.permissionKeys || []).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSpec({ permissionKeys: (spec.permissionKeys || []).filter((x) => x !== k) })}
                  className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] dark:bg-slate-800"
                  title="Remove"
                >
                  {k} ×
                </button>
              ))}
              <input
                value={permissionInput}
                onChange={(e) => setPermissionInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && permissionInput.trim()) {
                    e.preventDefault();
                    setSpec({ permissionKeys: toggleInList(spec.permissionKeys || [], permissionInput.trim()) });
                    setPermissionInput('');
                  }
                }}
                placeholder="e.g. approvals.decide, then Enter"
                className="h-7 rounded-md border border-slate-200 px-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
          </div>
        )}

        {types.includes('CLIENT_CONTACTS') && (
          <div className="space-y-1">
            <MultiPick
              label="Clients (leave empty for every client on the project)"
              items={(options?.clients || []).map((c) => ({ id: c.id, name: c.name }))}
              selected={spec.clientIds || []}
              onChange={(clientIds) => setSpec({ clientIds })}
              empty="No clients yet."
            />
            <p className="text-[11px] text-slate-500">Clients only receive client-facing events, such as a completed milestone, for projects they are on.</p>
          </div>
        )}

        <details className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          <summary className="cursor-pointer text-xs font-medium text-slate-700 dark:text-slate-300">
            Exclusions{countExclusions(spec) ? ` (${countExclusions(spec)})` : ''}
          </summary>
          <div className="mt-3 space-y-3">
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={Boolean(spec.exclude?.externalUsers)} onChange={(e) => setExclude({ externalUsers: e.target.checked })} />
              Leave out guests, collaborators and client users
            </label>
            <MultiPick
              label="Leave out roles"
              items={(options?.roles || []).map((r) => ({ id: r.key, name: r.name }))}
              selected={spec.exclude?.roleKeys || []}
              onChange={(roleKeys) => setExclude({ roleKeys })}
              empty="No roles."
            />
            <MultiPick
              label="Leave out departments"
              items={(options?.departments || []).map((d) => ({ id: d.id, name: d.name }))}
              selected={spec.exclude?.departmentIds || []}
              onChange={(departmentIds) => setExclude({ departmentIds })}
              empty="No departments."
            />
            {(spec.exclude?.userIds || []).length > 0 && (
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {spec.exclude!.userIds!.length} person(s) left out by name.{' '}
                <button type="button" className="text-indigo-600 hover:underline" onClick={() => setExclude({ userIds: [] })}>
                  Clear
                </button>
              </p>
            )}
          </div>
        </details>
      </div>

      <aside className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-900/60" aria-live="polite">
        <div className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
          <Users className="h-4 w-4" />
          Who gets this right now
        </div>
        {types.length === 0 ? (
          <p className="mt-2 text-slate-500">Choose at least one audience.</p>
        ) : previewError ? (
          <p className="mt-2 text-red-600">{previewError}</p>
        ) : !preview ? (
          <p className="mt-2 text-slate-500">{previewing ? 'Working it out…' : '—'}</p>
        ) : (
          <div className="mt-2 space-y-3">
            <p className={previewing ? 'opacity-60' : ''}>
              <span className="text-lg font-semibold text-slate-900 dark:text-slate-100">{preview.estimatedRecipients}</span>{' '}
              {preview.estimatedRecipients === 1 ? 'person' : 'people'}
              {preview.truncated ? ' (limit reached)' : ''}
            </p>
            <p className="text-[11px] text-slate-500">
              Previewed for workspace-wide events. Item-based audiences such as assignees resolve when the event happens.
            </p>
            {Object.keys(preview.channelCounts).length > 0 && (
              <ul className="space-y-0.5">
                {Object.entries(preview.channelCounts).map(([ch, n]) => (
                  <li key={ch} className="flex justify-between">
                    <span>{CHANNEL_LABELS[ch] || ch}</span>
                    <span className="tabular-nums">{n} reachable</span>
                  </li>
                ))}
              </ul>
            )}
            {preview.unavailableChannels.map((u) => (
              <p key={u.channel} className="flex gap-1 text-amber-700 dark:text-amber-400">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                {CHANNEL_LABELS[u.channel] || u.channel}: {u.reason}
              </p>
            ))}
            {preview.warnings.map((w) => (
              <p key={w} className="flex gap-1 text-amber-700 dark:text-amber-400">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                {w}
              </p>
            ))}
            {preview.recipients.length > 0 && (
              <ul className="max-h-40 space-y-1 overflow-y-auto">
                {preview.recipients.map((r) => (
                  <li key={r.userId} className="flex items-center justify-between gap-2">
                    <span className="truncate">{r.displayName}</span>
                    <button
                      type="button"
                      title="Leave this person out"
                      onClick={() => setExclude({ userIds: toggleInList(spec.exclude?.userIds || [], r.userId) })}
                      className="shrink-0 text-slate-400 hover:text-red-600"
                    >
                      <UserMinus className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {preview.excludedCount > 0 && (
              <details>
                <summary className="cursor-pointer text-slate-600 dark:text-slate-300">{preview.excludedCount} left out</summary>
                <ul className="mt-1 max-h-32 space-y-1 overflow-y-auto">
                  {preview.excluded.map((e) => (
                    <li key={`${e.userId}:${e.reason}`}>
                      <span className="font-medium">{e.displayName}</span>
                      <span className="block text-[11px] text-slate-500">{e.reasonLabel}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}

function countExclusions(spec: AudienceSpec): number {
  const ex = spec.exclude || {};
  return (ex.userIds?.length || 0) + (ex.roleKeys?.length || 0) + (ex.departmentIds?.length || 0) + (ex.teamIds?.length || 0) + (ex.externalUsers ? 1 : 0);
}

function MultiPick({
  label,
  items,
  selected,
  onChange,
  empty,
}: {
  label: string;
  items: Array<{ id: string; name: string }>;
  selected: string[];
  onChange: (ids: string[]) => void;
  empty: string;
}) {
  const [q, setQ] = useState('');
  const shown = items.filter((i) => !q || i.name.toLowerCase().includes(q.toLowerCase())).slice(0, 50);
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-slate-700 dark:text-slate-300">{label}</p>
        {items.length > 8 && (
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search"
            aria-label={`Search ${label}`}
            className="h-6 w-32 rounded border border-slate-200 px-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-900"
          />
        )}
      </div>
      {items.length === 0 ? (
        <p className="text-[11px] text-slate-500">{empty}</p>
      ) : (
        <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
          {shown.map((i) => {
            const on = selected.includes(i.id);
            return (
              <button
                key={i.id}
                type="button"
                aria-pressed={on}
                onClick={() => onChange(toggleInList(selected, i.id))}
                className={`rounded-md border px-2 py-0.5 text-[11px] ${
                  on ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300' : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                {i.name}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
