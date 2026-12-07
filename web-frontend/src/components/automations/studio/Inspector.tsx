'use client';

import React, { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Lock, Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import type { CatalogItem, EstimateStep } from '@/lib/api/automation-studio.api';
import {
  CONDITION_FIELDS,
  EXPRESSION_KEY,
  SCHEDULE_KEY,
  type Capability,
  type ConditionFieldSpec,
  type DefinitionNode,
  type FieldSpec,
  type JsonObject,
  type JsonValue,
  type WorkflowDefinition,
} from '@/lib/automations/studio';
import { PORT_LABEL, conditionFieldsAt, disconnect, portsFor, setEdgePort, setRuntime, updateNode, variablesAt, type PlacedIssue } from '@/lib/automations/graph';
import { availabilityLink, availabilityText, chargeabilityOf, variantOf } from '@/lib/automations/canvas';
import { ConditionRow, FieldError, FieldInput, INPUT, ScheduleEditor, costText, setOrDrop, type Pickers } from '../AutomationBuilder';
import { VariantChip } from './StudioNode';
import { CHARGE_TEXT_CLASS } from './NodeLibrary';

const capId = (r: { key: string; version: number }) => `${r.key}@${r.version}`;
const humanize = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');
const isObj = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);
const SMALL = 'h-8 rounded-md border border-input-border bg-input px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60';
const KIND_TAG: Record<string, string> = { TRIGGER: 'When', CONDITION: 'If', ACTION: 'Do' };

/** How this step is billed (server billing mode) and, for people who can view billing, the server's quote. */
function ChargeLine({ c, estimateStep, billingVisible }: { c: Capability; estimateStep: EstimateStep | null; billingVisible: boolean }) {
  const charge = chargeabilityOf(c);
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border border-border px-3 py-2">
      <div className="min-w-0">
        <p className={cn('text-xs font-medium', CHARGE_TEXT_CLASS[charge.tone])}>{charge.label}</p>
        <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">{charge.detail}</p>
      </div>
      {estimateStep && (c.billing.mode === 'PER_USE' || c.billing.mode === 'SERVICE_METERED') && (
        <span className="shrink-0 font-mono text-xs tabular-nums text-foreground" title={billingVisible ? 'Server estimate per use' : 'Amounts are visible to people who can view billing'}>
          {costText(estimateStep.estimate)}
        </span>
      )}
    </div>
  );
}

/**
 * Text fields that accept variables get autocomplete: typing {{ lists the values this step can use (trigger outputs
 * and outputs of steps certain to have run before it). Other fields use the shared schema-driven input.
 */
function SmartField(props: React.ComponentProps<typeof FieldInput>) {
  const { field, value, disabled, variables, errors, onChange, idPrefix = 'f', pickers } = props;
  // Lists without a picker (role keys, team ids, permission keys): one value per comma
  if (field.type.endsWith('[]') && !(field.type === 'enum[]') && !(field.entity && field.entity in pickers)) {
    const id = `${idPrefix}-${field.name}`;
    const list = Array.isArray(value) ? (value as JsonValue[]).map(String) : [];
    return (
      <div>
        <label htmlFor={id} className="mb-1 block text-xs text-muted-foreground">{field.label}{field.required && <span className="text-destructive"> *</span>}</label>
        <input
          id={id}
          className={INPUT}
          disabled={disabled}
          defaultValue={list.join(', ')}
          onBlur={(e) => {
            const next = e.target.value.split(',').map((x) => x.trim()).filter(Boolean);
            onChange(next.length ? next : undefined);
          }}
          aria-describedby={`${id}-hint`}
        />
        <p id={`${id}-hint`} className="mt-1 text-[11px] text-muted-foreground">Separate values with commas{field.description ? `. ${field.description}` : ''}</p>
        <FieldError messages={errors} />
      </div>
    );
  }
  if (!variables.length || disabled || !(field.type === 'string' || field.type === 'text')) return <FieldInput {...props} />;
  return <VariableField field={field} value={typeof value === 'string' ? value : ''} variables={variables} errors={errors} onChange={onChange} id={`${idPrefix}-${field.name}`} />;
}

function VariableField({ field, value, variables, errors, onChange, id }: { field: FieldSpec; value: string; variables: Array<{ token: string; label: string; group?: string }>; errors?: string[]; onChange: (v: JsonValue | undefined) => void; id: string }) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const before = caret === null ? '' : value.slice(0, caret);
  const open = before.lastIndexOf('{{') > before.lastIndexOf('}}');
  const partial = open ? before.slice(before.lastIndexOf('{{') + 2).trim().toLowerCase() : '';
  const matches = open ? variables.filter((v) => `${v.label} ${v.token}`.toLowerCase().includes(partial)).slice(0, 8) : [];
  const insert = (token: string) => {
    const start = before.lastIndexOf('{{');
    const next = `${value.slice(0, start)}${token}${value.slice(caret ?? value.length)}`;
    onChange(next);
    setCaret(null);
    setTimeout(() => {
      const el = ref.current;
      if (el) {
        const pos = start + token.length;
        el.focus();
        el.setSelectionRange(pos, pos);
      }
    }, 0);
  };
  const errId = errors?.length ? `${id}-err` : undefined;
  const common = {
    id,
    ref,
    value,
    maxLength: field.maxLength,
    'aria-invalid': errors?.length ? true : undefined,
    'aria-describedby': errId,
    'aria-autocomplete': 'list' as const,
    'aria-expanded': matches.length > 0,
    'aria-controls': `${id}-vars`,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      onChange(e.target.value === '' ? undefined : e.target.value);
      setCaret(e.target.selectionStart);
      setActive(0);
    },
    onSelect: (e: React.SyntheticEvent<HTMLInputElement | HTMLTextAreaElement>) => setCaret((e.target as HTMLInputElement).selectionStart),
    onBlur: () => setTimeout(() => setCaret(null), 120),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (!matches.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(matches.length - 1, a + 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
      else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insert(matches[active].token); }
      else if (e.key === 'Escape') { e.stopPropagation(); setCaret(null); }
    },
  };
  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1 block text-xs text-muted-foreground">
        {field.label}
        {field.required && <span className="text-destructive"> *</span>}
      </label>
      {field.type === 'text' ? <textarea {...common} rows={3} className={cn(INPUT, 'h-auto py-2')} /> : <input {...common} className={INPUT} />}
      {matches.length > 0 && (
        <ul id={`${id}-vars`} role="listbox" aria-label="Values you can insert" className="absolute left-0 right-0 z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-border bg-surface-elevated p-1 shadow-popover">
          {matches.map((v, i) => (
            <li key={v.token} role="option" aria-selected={i === active}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); insert(v.token); }} className={cn('flex w-full flex-col rounded-md px-2 py-1.5 text-left', i === active ? 'bg-surface-hover' : 'hover:bg-surface-hover')}>
                <span className="text-[13px] text-foreground">{v.label}</span>
                <span className="font-mono text-[11px] text-muted-foreground">{v.token}{v.group ? ` · ${v.group}` : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-1 text-[11px] text-muted-foreground">Type <kbd className="rounded border border-border px-1 font-mono text-[10px]">{'{{'}</kbd> to insert a value from the trigger or an earlier step</p>
      <FieldError id={errId} messages={errors} />
    </div>
  );
}

export type Change = (fn: (d: WorkflowDefinition) => WorkflowDefinition, message?: string, coalesceKey?: string) => void;

export function NodeInspector({
  def,
  node,
  caps,
  pickers,
  callable,
  readOnly,
  issues,
  titleOf,
  timezone,
  change,
  onConnect,
  onAddAfter,
  onSelect,
  onRemove,
  estimateStep,
  billingVisible,
}: {
  def: WorkflowDefinition;
  node: DefinitionNode;
  caps: Map<string, Capability>;
  pickers: Pickers;
  callable: CatalogItem[];
  readOnly: boolean;
  issues: PlacedIssue[];
  titleOf: (n: DefinitionNode) => string;
  timezone?: string;
  change: Change;
  onConnect: (from: string, port: string, to: string) => void;
  onAddAfter: (port: string) => void;
  onSelect: (s: { kind: 'node' | 'edge'; id: string }) => void;
  onRemove: () => void;
  estimateStep?: EstimateStep | null;
  billingVisible?: boolean;
}) {
  const c = caps.get(capId(node.capability));
  const fieldErr = (f: string) => issues.filter((i) => i.field === f).map((i) => i.message);
  const generalErr = issues.filter((i) => !i.field).map((i) => i.message);
  const ports = portsFor(node, c);
  const incoming = def.edges.filter((e) => e.to === node.id);
  const outgoing = def.edges.filter((e) => e.from === node.id);
  const vars = variablesAt(def, node.id, caps);
  const condFields = useMemo(() => conditionFieldsAt(def, node.id, caps), [def, node.id, caps]);
  const setConfig = (key: string, v: JsonValue | undefined) => change((d) => updateNode(d, node.id, { config: setOrDrop(node.config, key, v) }), undefined, `cfg:${node.id}:${key}`);
  const rt = (k: string) => node.runtime?.[k];
  const hasWaitPorts = Boolean(c?.ports?.includes('timeout'));
  const others = def.nodes.filter((n) => n.id !== node.id && n.kind !== 'TRIGGER');

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <VariantChip variant={variantOf(node.capability, node.kind)} />
        <div className="min-w-0 flex-1">
          <p className="text-[11px] text-muted-foreground">{KIND_TAG[node.kind]} · <span className="font-mono">{node.id}</span></p>
          <h2 className="text-sm font-medium leading-5 text-foreground">{c?.title ?? node.capability.key}</h2>
          {c?.description && <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{c.description}</p>}
        </div>
      </div>
      {c && c.availability.state !== 'AVAILABLE' && (
        <div role="note" className="rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-foreground">
          <p className="flex items-center gap-1.5 font-medium"><Lock className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />Not available</p>
          <ul className="mt-1 space-y-0.5 text-muted-foreground">
            {c.availability.reasons.map((r) => {
              const link = availabilityLink(r);
              return <li key={r}>{availabilityText(r)}{link && <> · <Link href={link.href} className="underline underline-offset-2">{link.label}</Link></>}</li>;
            })}
          </ul>
        </div>
      )}
      {!c && <p className="text-xs text-destructive">This step is not known here. It is kept as it is.</p>}
      {c && node.kind === 'ACTION' && <ChargeLine c={c} estimateStep={estimateStep ?? null} billingVisible={Boolean(billingVisible)} />}
      <FieldError messages={generalErr} />

      <label className="block text-xs text-muted-foreground">
        Label on the canvas
        <input id={`adv-${node.id}-name`} className={cn(INPUT, 'mt-1')} disabled={readOnly} value={node.name ?? ''} maxLength={120} placeholder={c?.title} onChange={(e) => change((d) => updateNode(d, node.id, { name: e.target.value }), undefined, `name:${node.id}`)} />
      </label>

      {node.kind === 'CONDITION' && node.capability.key === EXPRESSION_KEY && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Branch rules: continue on <b>yes</b> when</p>
          <GroupEditor value={(node.config.expression as JsonValue) ?? { op: 'AND', items: [] }} disabled={readOnly} pickers={pickers} fields={condFields} depth={0} onChange={(v) => setConfig('expression', v)} />
          <FieldError messages={fieldErr('expression')} />
        </div>
      )}
      {node.capability.key === SCHEDULE_KEY && (
        <div>
          <ScheduleEditor config={node.config} disabled={readOnly} tz={timezone} onChange={(config) => change((d) => updateNode(d, node.id, { config }), undefined, `cfg:${node.id}:schedule`)} />
          <FieldError messages={[...fieldErr('schedule'), ...fieldErr('timezone')]} />
        </div>
      )}
      {node.capability.key === 'flow.subworkflow' && (
        <div className="space-y-2">
          <label className="block text-xs text-muted-foreground">
            Automation to run
            <select id={`adv-${node.id}-ruleId`} className={cn(INPUT, 'mt-1')} disabled={readOnly} value={String(node.config.ruleId ?? '')} onChange={(e) => {
              const item = callable.find((x) => x.id === e.target.value);
              change((d) => updateNode(d, node.id, { config: item ? { ruleId: item.id, version: item.activeVersion } : {} }));
            }}>
              <option value="">Choose…</option>
              {callable.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              {node.config.ruleId && !callable.some((i) => i.id === node.config.ruleId) && <option value={String(node.config.ruleId)}>Another automation</option>}
            </select>
          </label>
          {node.config.ruleId && (
            <label className="block text-xs text-muted-foreground">
              Pinned version (runs keep this exact version)
              <select id={`adv-${node.id}-version`} className={cn(INPUT, 'mt-1')} disabled={readOnly} value={String(node.config.version ?? '')} onChange={(e) => setConfig('version', Number(e.target.value))}>
                {Array.from({ length: callable.find((i) => i.id === node.config.ruleId)?.activeVersion ?? Number(node.config.version ?? 1) }, (_, k) => k + 1).reverse().map((v) => <option key={v} value={v}>v{v}</option>)}
              </select>
            </label>
          )}
          <FieldError messages={[...fieldErr('ruleId'), ...fieldErr('version')]} />
          <p className="text-[11px] text-muted-foreground">The called automation receives this run&apos;s task, if it has one. Calls nest at most 3 deep and may not loop.</p>
        </div>
      )}
      {node.kind === 'TRIGGER' && node.capability.key !== SCHEDULE_KEY ? (
        <div className="space-y-3">
          {(c?.inputs || []).filter((f) => f.type !== 'object[]').map((f) => (
            <FieldInput key={f.name} idPrefix={`adv-${node.id}`} field={f} value={node.config[f.name]} disabled={readOnly} pickers={pickers} variables={[]} errors={fieldErr(f.name)} onChange={(v) => setConfig(f.name, v)} />
          ))}
          <p className="text-[11px] text-muted-foreground">Use a step from “Triggers” on the left to change what starts this automation.</p>
        </div>
      ) : node.kind === 'ACTION' && !['flow.subworkflow'].includes(node.capability.key) ? (
        <div className="space-y-3">
          {(c?.inputs || []).map((f) => (
            <SmartField key={f.name} idPrefix={`adv-${node.id}`} field={f} value={node.config[f.name]} disabled={readOnly} pickers={pickers} variables={f.allowVariables ? vars : []} errors={fieldErr(f.name)} onChange={(v) => setConfig(f.name, v)} />
          ))}
        </div>
      ) : null}

      {node.kind === 'ACTION' && (
        <fieldset className="space-y-2 border-t border-border pt-4">
          <legend className="text-xs font-medium text-foreground">Retries, timeout and funds</legend>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[11px] text-muted-foreground">
              Attempts
              <input id={`adv-${node.id}-rt-maxAttempts`} type="number" min={1} max={10} className={cn(SMALL, 'mt-0.5 w-full')} disabled={readOnly} value={typeof rt('maxAttempts') === 'number' ? Number(rt('maxAttempts')) : ''} placeholder="3" onChange={(e) => change((d) => setRuntime(d, node.id, 'maxAttempts', e.target.value ? Number(e.target.value) : undefined), undefined, `rt:${node.id}:a`)} />
            </label>
            {(hasWaitPorts || node.capability.key === 'flow.subworkflow') && (
              <label className="text-[11px] text-muted-foreground">
                Time out after (minutes)
                <input id={`adv-${node.id}-rt-timeoutSeconds`} type="number" min={1} className={cn(SMALL, 'mt-0.5 w-full')} disabled={readOnly} value={typeof rt('timeoutSeconds') === 'number' ? Math.round(Number(rt('timeoutSeconds')) / 60) : ''} onChange={(e) => change((d) => setRuntime(d, node.id, 'timeoutSeconds', e.target.value ? Number(e.target.value) * 60 : undefined), undefined, `rt:${node.id}:t`)} />
              </label>
            )}
          </div>
          {incoming.length > 1 && (
            <label className="block text-[11px] text-muted-foreground">
              When several paths lead here
              <select id={`adv-${node.id}-rt-join`} className={cn(SMALL, 'mt-0.5 w-full')} disabled={readOnly} value={String(rt('join') ?? 'ANY')} onChange={(e) => change((d) => setRuntime(d, node.id, 'join', e.target.value === 'ANY' ? undefined : e.target.value))}>
                <option value="ANY">Run once, when any path arrives (others may be skipped)</option>
                <option value="ALL">Run only if every path arrives; otherwise skip</option>
              </select>
              <span className="mt-0.5 block">Either way it waits until every incoming path has finished. Failed or skipped paths never count as arriving.</span>
            </label>
          )}
          {c?.billing.mode === 'PER_USE' && (
            <label className="block text-[11px] text-muted-foreground">
              If funds or budget run short
              <select id={`adv-${node.id}-rt-onInsufficientFunds`} className={cn(SMALL, 'mt-0.5 w-full')} disabled={readOnly} value={String(rt('onInsufficientFunds') ?? 'PAUSE')} onChange={(e) => change((d) => {
                const v = e.target.value;
                let next = setRuntime(d, node.id, 'onInsufficientFunds', v);
                if (v === 'SKIP') next = setRuntime(next, node.id, 'optional', true);
                return next;
              })}>
                <option value="PAUSE">Pause the run and tell an admin</option>
                <option value="BLOCK">Stop the run</option>
                <option value="SKIP">Skip this step</option>
                <option value="FALLBACK">Take the “if funds short” path</option>
              </select>
            </label>
          )}
          <FieldError messages={issues.filter((i) => i.field?.startsWith('runtime')).map((i) => i.message)} />
        </fieldset>
      )}

      <fieldset className="space-y-2 border-t border-border pt-4">
        <legend className="text-xs font-medium text-foreground">Connections</legend>
        {incoming.length > 0 && (
          <ul className="space-y-1 text-[12px]">
            {incoming.map((e) => {
              const from = def.nodes.find((n) => n.id === e.from);
              return (
                <li key={e.id} className="flex items-center justify-between gap-2 text-muted-foreground">
                  <button type="button" className="truncate text-left hover:text-foreground" onClick={() => onSelect({ kind: 'node', id: e.from })}>from {from ? titleOf(from) : e.from} · {PORT_LABEL[e.port ?? 'next'] ?? e.port}</button>
                  {!readOnly && <button type="button" aria-label={`Remove connection from ${from ? titleOf(from) : e.from}`} onClick={() => change((d) => disconnect(d, e.id), 'Connection removed')}><X className="h-3.5 w-3.5" aria-hidden="true" /></button>}
                </li>
              );
            })}
          </ul>
        )}
        {ports.map((p) => {
          const targets = outgoing.filter((e) => (e.port ?? 'next') === p);
          return (
            <div key={p} className="space-y-1 rounded-lg border border-border/60 p-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-medium text-foreground">{p === 'next' ? 'Then' : `Branch: ${PORT_LABEL[p] ?? p}`}</p>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => onAddAfter(p)}
                    className="text-[11px] text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    + Add step
                  </button>
                )}
              </div>
              {targets.length === 0 && p === 'timeout' && (
                <p className="text-[11px] text-muted-foreground">No escalation step attached — a timeout will fail the run.</p>
              )}
              <ul className="space-y-1 text-[12px]">
                {targets.map((e) => {
                  const to = def.nodes.find((n) => n.id === e.to);
                  return (
                    <li key={e.id} className="flex items-center justify-between gap-2">
                      <button type="button" className="truncate text-left text-foreground hover:underline" onClick={() => onSelect({ kind: 'node', id: e.to })}>{to ? titleOf(to) : e.to}</button>
                      {!readOnly && <button type="button" aria-label={`Remove connection to ${to ? titleOf(to) : e.to}`} onClick={() => change((d) => disconnect(d, e.id), 'Connection removed')}><X className="h-3.5 w-3.5" aria-hidden="true" /></button>}
                    </li>
                  );
                })}
              </ul>
              {!readOnly && (
                <select
                  id={p === ports[0] ? `adv-connect-${node.id}` : undefined}
                  aria-label={`Connect ${PORT_LABEL[p] ?? p} of ${titleOf(node)} to`}
                  className={cn(SMALL, 'w-full')}
                  value=""
                  onChange={(e) => e.target.value && onConnect(node.id, p, e.target.value)}
                >
                  <option value="">Connect to…</option>
                  {others.filter((o) => !outgoing.some((e) => e.to === o.id && (e.port ?? 'next') === p)).map((o) => (
                    <option key={o.id} value={o.id}>{titleOf(o)}{others.filter((x) => titleOf(x) === titleOf(o)).length > 1 ? ` · ${o.id}` : ''}</option>
                  ))}
                </select>
              )}
            </div>
          );
        })}
      </fieldset>

      {!readOnly && node.kind !== 'TRIGGER' && (
        <Button variant="ghost" size="sm" onClick={onRemove}>
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          Remove step
        </Button>
      )}
    </div>
  );
}

export function EdgeInspector({ def, edge, caps, readOnly, titleOf, change, onRemove, issues }: { def: WorkflowDefinition; edge: WorkflowDefinition['edges'][number]; caps: Map<string, Capability>; readOnly: boolean; titleOf: (n: DefinitionNode) => string; change: Change; onRemove: () => void; issues: PlacedIssue[] }) {
  const from = def.nodes.find((n) => n.id === edge.from);
  const to = def.nodes.find((n) => n.id === edge.to);
  const ports = from ? portsFor(from, caps.get(capId(from.capability))) : ['next'];
  return (
    <div className="space-y-3">
      <h2 className="text-sm font-medium text-foreground">Connection</h2>
      <p className="text-[13px] text-foreground">{from ? titleOf(from) : edge.from} → {to ? titleOf(to) : edge.to}</p>
      <label className="block text-xs text-muted-foreground">
        Leaves on
        <select className={cn(INPUT, 'mt-1')} disabled={readOnly} value={edge.port ?? 'next'} onChange={(e) => change((d) => setEdgePort(d, edge.id, e.target.value))}>
          {Array.from(new Set([...ports, edge.port ?? 'next'])).map((p) => <option key={p} value={p}>{PORT_LABEL[p] ?? p}</option>)}
        </select>
      </label>
      <FieldError messages={issues.map((i) => i.message)} />
      {!readOnly && <Button variant="ghost" size="sm" onClick={onRemove}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" />Remove connection</Button>}
    </div>
  );
}

export function WorkflowSettings({ def, pickers, readOnly, change, issues }: { def: WorkflowDefinition; pickers: Pickers; readOnly: boolean; change: Change; issues: PlacedIssue[] }) {
  const scopeErr = issues.filter((i) => i.field?.startsWith('scope')).map((i) => i.message);
  const policyErr = issues.filter((i) => !i.field?.startsWith('scope') && i.severity === 'ERROR').map((i) => i.message);
  return (
    <div className="space-y-3">
      <h2 className="text-sm font-medium text-foreground">Workflow</h2>
      <p className="text-xs text-muted-foreground">Select a step or connection to edit it.</p>
      <label className="block text-xs text-muted-foreground">
        Applies to
        <select id="adv-scope" className={cn(INPUT, 'mt-1')} disabled={readOnly} value={def.scope.type} onChange={(e) => change((d) => ({ ...d, scope: { type: e.target.value as WorkflowDefinition['scope']['type'], id: null } }))}>
          <option value="WORKSPACE">Whole workspace</option>
          <option value="PROJECT">One project</option>
          <option value="DEPARTMENT">One department</option>
        </select>
      </label>
      {def.scope.type !== 'WORKSPACE' && (
        <select id="adv-scope-id" aria-label={def.scope.type === 'PROJECT' ? 'Project' : 'Department'} aria-invalid={scopeErr.length > 0 || undefined} className={INPUT} disabled={readOnly} value={def.scope.id ?? ''} onChange={(e) => change((d) => ({ ...d, scope: { ...d.scope, id: e.target.value || null } }))}>
          <option value="">Choose…</option>
          {(def.scope.type === 'PROJECT' ? pickers.project : pickers.department).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      )}
      <FieldError messages={scopeErr} />
      <label className="block text-xs text-muted-foreground">
        When a step fails
        <select id="adv-failure-policy" className={cn(INPUT, 'mt-1')} disabled={readOnly} value={def.policy.onActionFailure} onChange={(e) => change((d) => ({ ...d, policy: { ...d.policy, onActionFailure: e.target.value as WorkflowDefinition['policy']['onActionFailure'] } }))}>
          <option value="STOP_ON_FAILURE">Stop the whole run</option>
          <option value="CONTINUE_INDEPENDENT">Keep running paths that do not depend on it</option>
        </select>
      </label>
      <FieldError messages={policyErr} />
      <label className="block text-xs text-muted-foreground">
        Notes (layout only)
        <textarea className={cn(INPUT, 'mt-1 h-auto py-2')} rows={3} disabled={readOnly} maxLength={2000} value={String(def.presentation?.notes ?? '')} onChange={(e) => change((d) => ({ ...d, presentation: { ...(d.presentation || {}), notes: e.target.value } }), undefined, 'notes')} />
      </label>
    </div>
  );
}

// ---------------------------------------------------------------- nested conditions

const DEFAULT_LEAF = (): JsonValue => ({ path: 'task.priority', operator: 'EQUALS', value: 'HIGH' });

function GroupEditor({ value, onChange, disabled, pickers, fields = CONDITION_FIELDS, depth }: { value: JsonValue; onChange: (v: JsonValue) => void; disabled: boolean; pickers: Pickers; fields?: ConditionFieldSpec[]; depth: number }) {
  const g = isObj(value) ? value : { op: 'AND', items: [] };
  if (g.op === 'NOT') {
    return (
      <div className="rounded-lg border border-dashed border-border p-2">
        <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
          <span>None of this is true:</span>
          {!disabled && <button type="button" className="underline" onClick={() => onChange(g.item ?? { op: 'AND', items: [] })}>Remove “not”</button>}
        </div>
        <ItemEditor item={g.item ?? DEFAULT_LEAF()} onChange={(item) => onChange({ op: 'NOT', item })} onRemove={() => onChange({ op: 'AND', items: [] })} disabled={disabled} pickers={pickers} fields={fields} depth={depth + 1} />
      </div>
    );
  }
  const items = Array.isArray(g.items) ? g.items : [];
  const set = (next: JsonValue[]) => onChange({ op: g.op === 'OR' ? 'OR' : 'AND', items: next });
  return (
    <div className={cn('space-y-2', depth > 0 && 'rounded-lg border border-border p-2')}>
      <select aria-label="Match" className={cn(SMALL, 'w-auto')} disabled={disabled} value={g.op === 'OR' ? 'OR' : 'AND'} onChange={(e) => onChange({ op: e.target.value, items })}>
        <option value="AND">All of these are true</option>
        <option value="OR">Any of these is true</option>
      </select>
      {items.map((it, i) => (
        <ItemEditor key={i} item={it} disabled={disabled} pickers={pickers} fields={fields} depth={depth + 1} onChange={(v) => set(items.map((x, j) => (j === i ? v : x)))} onRemove={() => set(items.filter((_, j) => j !== i))} />
      ))}
      {!disabled && (
        <div className="flex flex-wrap gap-1">
          <Button variant="ghost" size="sm" onClick={() => set([...items, DEFAULT_LEAF() as unknown as JsonValue])}><Plus className="h-3 w-3" aria-hidden="true" />Condition</Button>
          {depth < 4 && <Button variant="ghost" size="sm" onClick={() => set([...items, { op: g.op === 'OR' ? 'AND' : 'OR', items: [DEFAULT_LEAF() as unknown as JsonValue] }])}><Plus className="h-3 w-3" aria-hidden="true" />Group</Button>}
          {depth < 4 && <Button variant="ghost" size="sm" onClick={() => onChange({ op: 'NOT', item: g })}>Negate</Button>}
        </div>
      )}
    </div>
  );
}

function ItemEditor({ item, onChange, onRemove, disabled, pickers, fields, depth }: { item: JsonValue; onChange: (v: JsonValue) => void; onRemove: () => void; disabled: boolean; pickers: Pickers; fields: ConditionFieldSpec[]; depth: number }) {
  if (isObj(item) && 'op' in item) {
    return (
      <div className="relative">
        <GroupEditor value={item} onChange={onChange} disabled={disabled} pickers={pickers} fields={fields} depth={depth} />
        {!disabled && <button type="button" aria-label="Remove group" className="absolute right-1 top-1 text-muted-foreground hover:text-foreground" onClick={onRemove}><X className="h-3.5 w-3.5" aria-hidden="true" /></button>}
      </div>
    );
  }
  const leaf = (isObj(item) ? item : {}) as JsonObject;
  if (fields.some((f) => f.path === leaf.path)) {
    return (
      <ConditionRow
        rule={{ path: String(leaf.path), operator: String(leaf.operator), ...(leaf.value !== undefined ? { value: leaf.value } : {}) }}
        disabled={disabled}
        pickers={pickers}
        fields={fields}
        onChange={(r) => onChange(r as unknown as JsonValue)}
        onRemove={onRemove}
        onSwitchCustom={disabled ? undefined : () => onChange({ path: 'event.data.status', operator: 'EQUALS', value: '' })}
      />
    );
  }
  // Custom paths (event.data.*, task.customFields.*): edited as text, kept exactly, with an option to pick a typed field
  return (
    <div className="space-y-1">
      <div className="grid grid-cols-1 gap-1 sm:grid-cols-[1fr_110px_1fr_24px]">
        <input aria-label="Value path" className={SMALL} disabled={disabled} value={String(leaf.path ?? '')} onChange={(e) => onChange({ ...leaf, path: e.target.value })} placeholder="event.data.status" />
        <input aria-label="Comparison" className={cn(SMALL, 'font-mono')} disabled={disabled} value={String(leaf.operator ?? '')} onChange={(e) => onChange({ ...leaf, operator: e.target.value.toUpperCase() })} placeholder="EQUALS" />
        <input aria-label="Value" className={SMALL} disabled={disabled} value={leaf.value === undefined ? '' : typeof leaf.value === 'string' ? leaf.value : JSON.stringify(leaf.value)} onChange={(e) => {
          let v: JsonValue = e.target.value;
          try {
            if (/^[[{]|^-?\d|^(true|false|null)$/.test(e.target.value)) v = JSON.parse(e.target.value) as JsonValue;
          } catch {
            /* keep as text */
          }
          onChange({ ...leaf, value: v });
        }} />
        {!disabled && <button type="button" aria-label="Remove condition" onClick={onRemove}><X className="h-3.5 w-3.5" aria-hidden="true" /></button>}
      </div>
      {!disabled && (
        <button type="button" className="text-[11px] text-muted-foreground underline hover:text-foreground" onClick={() => onChange(DEFAULT_LEAF() as unknown as JsonValue)}>
          Pick a typed field
        </button>
      )}
    </div>
  );
}

