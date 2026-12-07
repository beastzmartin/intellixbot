'use client';

/**
 * Schema-driven inputs for Automation Studio steps (moved from the retired form editor). Every field comes from the
 * server capability contract; pickers list workspace records the server returns.
 */
import React from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { Estimate, Option } from '@/lib/api/automation-studio.api';
import {
  CONDITION_FIELDS,
  OPERATORS_BY_TYPE,
  formatMinor,
  type ConditionFieldSpec,
  type FieldSpec,
  type JsonObject,
  type JsonValue,
  type SimpleCondition,
} from '@/lib/automations/studio';
import { cn } from '@/lib/utils';

export const INPUT =
  'h-9 w-full rounded-lg border border-input-border bg-input px-3 text-[13px] text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60';
const humanize = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');

export type Pickers = { task_status: Option[]; user: Option[]; department: Option[]; project: Option[]; task_list: Option[]; report: Option[] };

export function setOrDrop(config: JsonObject, key: string, v: JsonValue | undefined): JsonObject {
  const next = { ...config };
  if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) delete next[key];
  else next[key] = v;
  return next;
}

export function FieldError({ messages, id }: { messages?: string[]; id?: string }) {
  if (!messages?.length) return null;
  return (
    <p id={id} role="alert" className="mt-1.5 text-xs text-destructive">
      {messages.join(' ')}
    </p>
  );
}

export function FieldInput({
  field,
  value,
  disabled,
  pickers,
  variables,
  errors,
  onChange,
  idPrefix = 'f',
}: {
  idPrefix?: string;
  field: FieldSpec;
  value: JsonValue | undefined;
  disabled: boolean;
  pickers: Pickers;
  variables: Array<{ token: string; label: string }>;
  errors?: string[];
  onChange: (v: JsonValue | undefined) => void;
}) {
  const id = `${idPrefix}-${field.name}`;
  const errId = errors?.length ? `${id}-err` : undefined;
  const a11y = errors?.length ? { 'aria-invalid': true as const, 'aria-describedby': errId } : {};
  const options = field.entity && field.entity in pickers ? pickers[field.entity as keyof Pickers] : null;
  let control: React.ReactNode;
  if (field.type === 'enum') {
    control = (
      <select id={id} {...a11y} className={INPUT} disabled={disabled} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">Choose…</option>
        {field.enum?.map((o) => <option key={o} value={o}>{humanize(o)}</option>)}
      </select>
    );
  } else if (field.type === 'uuid' && options) {
    control = (
      <select id={id} {...a11y} className={INPUT} disabled={disabled} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">Choose…</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}{o.hint ? ` · ${humanize(o.hint)}` : ''}</option>)}
      </select>
    );
  } else if ((field.type === 'uuid[]' && options) || field.type === 'enum[]') {
    const chosen = Array.isArray(value) ? (value as string[]) : [];
    const list = field.type === 'enum[]' ? (field.enum || []).map((e) => ({ id: e, label: humanize(e) })) : (options as Option[]);
    control = (
      <div className="max-h-40 space-y-1 overflow-auto rounded-lg border border-border p-2">
        {list.map((o) => (
          <label key={o.id} className="flex items-center gap-2 text-[13px] text-foreground">
            <input type="checkbox" disabled={disabled} checked={chosen.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...chosen, o.id] : chosen.filter((x) => x !== o.id))} />
            {o.label}
          </label>
        ))}
        {!list.length && <p className="text-xs text-muted-foreground">Nothing to choose from</p>}
      </div>
    );
  } else if (field.type === 'boolean') {
    control = <input id={id} {...a11y} type="checkbox" disabled={disabled} checked={value === true} onChange={(e) => onChange(e.target.checked || undefined)} />;
  } else if (field.type === 'integer' || field.type === 'number') {
    control = <input id={id} {...a11y} type="number" className={INPUT} disabled={disabled} value={typeof value === 'number' ? value : ''} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />;
  } else if (field.type === 'text' || field.type === 'string') {
    const isLong = field.type === 'text';
    const common = { id, ...a11y, disabled, value: typeof value === 'string' ? value : '', maxLength: field.maxLength, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(e.target.value) };
    control = (
      <div>
        {isLong ? <textarea {...common} rows={3} className={cn(INPUT, 'h-auto py-2')} /> : <input {...common} className={INPUT} />}
        {variables.length > 0 && !disabled && (
          <select aria-label={`Insert a value into ${field.label}`} className="mt-1 h-7 rounded-md border border-border bg-surface px-2 text-xs text-muted-foreground" value="" onChange={(e) => e.target.value && onChange(`${typeof value === 'string' ? value : ''}${e.target.value}`)}>
            <option value="">Insert a value…</option>
            {variables.map((v) => <option key={v.token} value={v.token}>{v.label}</option>)}
          </select>
        )}
      </div>
    );
  } else {
    control = <p className="text-xs text-muted-foreground">This field type is not editable here yet</p>;
  }
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs text-muted-foreground">
        {field.label}
        {field.required && <span className="text-destructive"> *</span>}
      </label>
      {control}
      <FieldError id={errId} messages={errors} />
    </div>
  );
}

export function ConditionRow({
  rule,
  disabled,
  pickers,
  fields = CONDITION_FIELDS,
  onChange,
  onRemove,
  onSwitchCustom,
}: {
  rule: SimpleCondition;
  disabled: boolean;
  pickers: Pickers;
  fields?: ConditionFieldSpec[];
  onChange: (r: SimpleCondition) => void;
  onRemove: () => void;
  onSwitchCustom?: () => void;
}) {
  const field = fields.find((f) => f.path === rule.path) ?? fields[0] ?? CONDITION_FIELDS[0];
  const ops = OPERATORS_BY_TYPE[field.type] ?? OPERATORS_BY_TYPE.text;
  const op = ops.find((o) => o.op === rule.operator) ?? ops[0];
  const v = rule.value;
  let valueControl: React.ReactNode = null;
  if (op.needsValue) {
    if (field.type === 'enum' && rule.operator === 'IN') {
      const chosen = Array.isArray(v) ? (v as string[]) : [];
      valueControl = (
        <div className="flex flex-wrap gap-2">
          {field.options?.map((o) => (
            <label key={o} className="flex items-center gap-1 text-xs text-foreground">
              <input type="checkbox" disabled={disabled} checked={chosen.includes(o)} onChange={(e) => onChange({ ...rule, value: e.target.checked ? [...chosen, o] : chosen.filter((x) => x !== o) })} />
              {humanize(o)}
            </label>
          ))}
        </div>
      );
    } else if (field.type === 'enum') {
      valueControl = (
        <select aria-label="Value" className={INPUT} disabled={disabled} value={typeof v === 'string' ? v : ''} onChange={(e) => onChange({ ...rule, value: e.target.value })}>
          {field.options?.map((o) => <option key={o} value={o}>{humanize(o)}</option>)}
        </select>
      );
    } else if (field.type === 'boolean') {
      valueControl = (
        <select aria-label="Value" className={INPUT} disabled={disabled} value={v === false ? 'false' : 'true'} onChange={(e) => onChange({ ...rule, value: e.target.value === 'true' })}>
          <option value="true">True</option>
          <option value="false">False</option>
        </select>
      );
    } else if (field.type === 'number') {
      valueControl = (
        <input aria-label="Value" type="number" className={INPUT} disabled={disabled} value={typeof v === 'number' ? v : ''} onChange={(e) => onChange({ ...rule, value: e.target.value === '' ? 0 : Number(e.target.value) })} />
      );
    } else if (field.type === 'date') {
      const relative = v && typeof v === 'object' && !Array.isArray(v) && (v as JsonObject).relative === 'now';
      const hours = relative ? -Number((v as JsonObject).offsetSeconds || 0) / 3600 : 0;
      valueControl = (
        <div className="flex gap-2">
          <select aria-label="Compared with" className={INPUT} disabled={disabled} value={relative ? 'now' : 'date'} onChange={(e) => onChange({ ...rule, value: e.target.value === 'now' ? { relative: 'now' } : new Date().toISOString().slice(0, 10) })}>
            <option value="now">now</option>
            <option value="date">a date</option>
          </select>
          {relative ? (
            <label className="flex items-center gap-1 text-xs text-muted-foreground">
              minus
              <input aria-label="Hours ago" type="number" min={0} className={cn(INPUT, 'w-20')} disabled={disabled} value={hours} onChange={(e) => onChange({ ...rule, value: Number(e.target.value) > 0 ? { relative: 'now', offsetSeconds: -Number(e.target.value) * 3600 } : { relative: 'now' } })} />
              h
            </label>
          ) : (
            <input aria-label="Date" type="date" className={INPUT} disabled={disabled} value={typeof v === 'string' ? v.slice(0, 10) : ''} onChange={(e) => onChange({ ...rule, value: e.target.value })} />
          )}
        </div>
      );
    } else if (field.type === 'id' || field.type === 'ids') {
      const list = field.path === 'task.projectId' ? pickers.project : field.path === 'task.departmentId' ? pickers.department : field.path === 'task.statusId' ? pickers.task_status : pickers.user;
      valueControl = (
        <select aria-label="Value" className={INPUT} disabled={disabled} value={typeof v === 'string' ? v : ''} onChange={(e) => onChange({ ...rule, value: e.target.value })}>
          <option value="">Choose…</option>
          {list.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      );
    } else {
      valueControl = <input aria-label="Value" className={INPUT} disabled={disabled} value={typeof v === 'string' ? v : ''} onChange={(e) => onChange({ ...rule, value: e.target.value })} />;
    }
  }
  const groups = Array.from(new Set(fields.map((f) => f.group).filter((g): g is string => Boolean(g))));
  return (
    <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-[150px_150px_1fr_32px]">
      <select
        aria-label="Field"
        className={INPUT}
        disabled={disabled}
        value={field.path}
        onChange={(e) => {
          if (e.target.value === '__custom__' && onSwitchCustom) {
            onSwitchCustom();
            return;
          }
          const f = fields.find((x) => x.path === e.target.value) ?? fields[0] ?? CONDITION_FIELDS[0];
          const fOps = OPERATORS_BY_TYPE[f.type] ?? OPERATORS_BY_TYPE.text;
          const first = fOps[0];
          const defaultVal = f.type === 'enum' ? (f.options?.[0] ?? '') : f.type === 'date' ? { relative: 'now' } : f.type === 'boolean' ? true : f.type === 'number' ? 0 : '';
          onChange({ path: f.path, operator: first.op, ...(first.needsValue ? { value: defaultVal } : {}) });
        }}
      >
        {groups.length > 1
          ? groups.map((g) => (
              <optgroup key={g} label={g}>
                {fields.filter((f) => f.group === g).map((f) => <option key={f.path} value={f.path}>{f.label}</option>)}
              </optgroup>
            ))
          : fields.map((f) => <option key={f.path} value={f.path}>{f.label}</option>)}
        {onSwitchCustom && <option value="__custom__">Custom path…</option>}
      </select>
      <select
        aria-label="Comparison"
        className={INPUT}
        disabled={disabled}
        value={op.op}
        onChange={(e) => {
          const next = ops.find((o) => o.op === e.target.value) ?? ops[0];
          const value = !next.needsValue ? undefined : next.op === 'IN' ? (typeof v === 'string' ? [v] : []) : Array.isArray(v) ? v[0] ?? '' : v ?? (field.type === 'boolean' ? true : field.type === 'number' ? 0 : '');
          onChange({ path: rule.path, operator: next.op, ...(value !== undefined ? { value } : {}) });
        }}
      >
        {ops.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
      </select>
      <div>{valueControl}</div>
      {!disabled && (
        <Button variant="ghost" size="icon" aria-label="Remove condition" onClick={onRemove}>
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

export function ScheduleEditor({ config, disabled, tz, onChange }: { config: JsonObject; disabled: boolean; tz?: string; onChange: (c: JsonObject) => void }) {
  const s = (config.schedule && typeof config.schedule === 'object' && !Array.isArray(config.schedule) ? config.schedule : {}) as JsonObject;
  const set = (patch: JsonObject) => onChange({ ...config, timezone: String(config.timezone || tz || 'UTC'), schedule: { ...s, ...patch } });
  return (
    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
      <select aria-label="Repeats" className={INPUT} disabled={disabled} value={String(s.kind || 'RECURRING')} onChange={(e) => onChange({ ...config, schedule: e.target.value === 'ONCE' ? { kind: 'ONCE', at: new Date(Date.now() + 3600_000).toISOString() } : { kind: 'RECURRING', every: 'DAY', interval: 1, at: '09:00' } })}>
        <option value="RECURRING">Repeats</option>
        <option value="ONCE">Once</option>
      </select>
      <input aria-label="Time zone" className={INPUT} disabled={disabled} value={String(config.timezone || tz || '')} onChange={(e) => onChange({ ...config, timezone: e.target.value })} />
      {s.kind === 'ONCE' ? (
        <input aria-label="At" type="datetime-local" className={INPUT} disabled={disabled} value={typeof s.at === 'string' ? s.at.slice(0, 16) : ''} onChange={(e) => set({ at: new Date(e.target.value).toISOString() })} />
      ) : (
        <>
          <div className="flex gap-2">
            <input aria-label="Every" type="number" min={1} className={cn(INPUT, 'w-20')} disabled={disabled} value={Number(s.interval || 1)} onChange={(e) => set({ interval: Math.max(1, Number(e.target.value)) })} />
            <select aria-label="Unit" className={INPUT} disabled={disabled} value={String(s.every || 'DAY')} onChange={(e) => set({ every: e.target.value })}>
              {['HOUR', 'DAY', 'WEEK', 'MONTH'].map((u) => <option key={u} value={u}>{humanize(u)}s</option>)}
            </select>
          </div>
          {s.every !== 'HOUR' && <input aria-label="At time" type="time" className={INPUT} disabled={disabled} value={String(s.at || '09:00')} onChange={(e) => set({ at: e.target.value })} />}
        </>
      )}
    </div>
  );
}

export function classText(c: string) {
  return c === 'PER_USE'
    ? 'Charged per use'
    : c === 'SERVICE_METERED'
      ? 'Metered by its own service (for example AI credits)'
      : c === 'RUN_METER'
        ? 'Counts toward your monthly runs'
        : c === 'NONE'
          ? 'Free'
          : 'Unknown';
}

export function costText(e: Estimate['steps'][number]['estimate']) {
  switch (e.kind) {
    case 'CHARGEABLE':
      return formatMinor(e.amountMinor, e.currency);
    case 'INCLUDED':
      return 'Included';
    case 'FREE':
      return 'Free';
    case 'NONE':
    case 'RUN_METER':
      return '—';
    case 'HIDDEN':
      return 'Hidden';
    case 'UNAVAILABLE':
      return 'Not available';
    default:
      return e.reason === 'PRICE_MISSING' ? 'No price yet' : 'Unknown';
  }
}
