'use client';

import React from 'react';
import { ArrowDown, ArrowUp, Network, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import {
  fromSimpleModel,
  moveAction,
  newNodeId,
  pathOrder,
  simpleModeBlockers,
  toSimpleModel,
  type Capability,
  type DefinitionNode,
  type WorkflowDefinition,
} from '@/lib/automations/studio';
import { chargeabilityOf, missingInputs, nodeHealth, variantOf, VARIANT_META } from '@/lib/automations/canvas';
import { autoLayout, type PlacedIssue } from '@/lib/automations/graph';
import { VariantChip } from './StudioNode';
import { CHARGE_TEXT_CLASS } from './NodeLibrary';

const capId = (r: { key: string; version: number }) => `${r.key}@${r.version}`;

/**
 * Simple mode: the same definition read as WHEN → IF → THEN → NEXT. It edits the definition through the lossless
 * simple model (node ids, names, positions, policies and presentation are kept). Graphs that are not one straight
 * path are not converted: the reasons are shown and the canvas keeps them as they are.
 */
export function SimpleFlow({
  def,
  caps,
  issues,
  readOnly,
  selectedId,
  titleOf,
  onSelect,
  change,
  onAddAfter,
  onChangeTrigger,
  onOpenCanvas,
}: {
  def: WorkflowDefinition;
  caps: Map<string, Capability>;
  issues: PlacedIssue[];
  readOnly: boolean;
  selectedId: string | null;
  titleOf: (n: DefinitionNode) => string;
  onSelect: (id: string) => void;
  change: (fn: (d: WorkflowDefinition) => WorkflowDefinition, message?: string) => void;
  onAddAfter: (anchor: { nodeId: string; port: string }, screen: { x: number; y: number }) => void;
  onChangeTrigger: (screen: { x: number; y: number }) => void;
  onOpenCanvas: () => void;
}) {
  const blockers = simpleModeBlockers(def);
  const model = blockers.length ? null : toSimpleModel(def);

  if (!model) {
    return (
      <div className="mx-auto max-w-xl px-6 py-16">
        <Network className="h-5 w-5 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
        <h2 className="mt-3 text-base font-medium text-foreground">This workflow needs the canvas</h2>
        <p className="mt-1 text-sm text-muted-foreground">Simple mode shows one straight path. Converting this graph would lose parts of it, so it stays as it is:</p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-foreground">
          {blockers.map((b) => <li key={b}>{b}</li>)}
        </ul>
        <Button className="mt-5" size="sm" onClick={onOpenCanvas}>Open the canvas</Button>
      </div>
    );
  }

  const byId = new Map(def.nodes.map((n) => [n.id, n]));
  const trigger = byId.get(model.trigger.nodeId) as DefinitionNode;
  const condition = model.conditions ? byId.get(model.conditions.nodeId) ?? null : null;
  const actions = model.actions.map((a) => byId.get(a.nodeId) as DefinitionNode);
  const order = pathOrder(def) ?? [];
  const last = order[order.length - 1];
  const lastPort = byId.get(last)?.kind === 'CONDITION' ? 'true' : 'next';

  // Simple mode edits one straight path; after a structural edit the canvas column is re-arranged (positions only)
  const restructure = (fn: (d: WorkflowDefinition) => WorkflowDefinition, message: string) => change((d) => {
    const next = fn(d);
    return next === d ? d : autoLayout(next);
  }, message);
  const addCondition = () =>
    restructure((d) => {
      const m = toSimpleModel(d);
      if (!m) return d;
      return fromSimpleModel({ ...m, conditions: { nodeId: newNodeId('cond', d.nodes.map((n) => n.id)), match: 'AND', rules: [{ path: 'task.priority', operator: 'EQUALS', value: 'HIGH' }] } }, d);
    }, 'Condition added');
  const removeCondition = () =>
    restructure((d) => {
      const m = toSimpleModel(d);
      return m ? fromSimpleModel({ ...m, conditions: null }, d) : d;
    }, 'Condition removed');
  const move = (i: number, delta: -1 | 1) =>
    restructure((d) => {
      const m = toSimpleModel(d);
      return m ? fromSimpleModel({ ...m, actions: moveAction(m.actions, i, delta) }, d) : d;
    }, delta < 0 ? 'Moved up' : 'Moved down');
  const remove = (id: string) =>
    restructure((d) => {
      const m = toSimpleModel(d);
      return m ? fromSimpleModel({ ...m, actions: m.actions.filter((a) => a.nodeId !== id) }, d) : d;
    }, 'Action removed');

  const row = (n: DefinitionNode, index?: number, total?: number) => {
    const c = caps.get(capId(n.capability));
    const v = variantOf(n.capability, n.kind);
    const health = nodeHealth(n, c, issues);
    const missing = missingInputs(n, c);
    const charge = c && n.kind === 'ACTION' ? chargeabilityOf(c) : null;
    const selected = selectedId === n.id;
    return (
      <div key={n.id} className={cn('group flex items-center gap-3 rounded-xl border bg-surface px-3 py-2.5 shadow-card transition-colors', selected ? 'border-primary ring-1 ring-primary' : health === 'invalid' ? 'border-destructive/60' : 'border-border hover:border-border-strong')}>
        <button type="button" onClick={() => onSelect(n.id)} aria-pressed={selected} aria-label={`${titleOf(n)}${health === 'invalid' ? ', has problems to fix' : missing.length ? `, needs ${missing.join(', ')}` : ''}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <VariantChip variant={v} />
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-medium text-foreground">{titleOf(n)}</span>
            <span className="block truncate text-[11px] text-muted-foreground">
              {health === 'invalid' ? <span className="text-destructive">Has problems to fix</span> : missing.length ? <span className="text-warning">Needs {missing.join(', ')}</span> : health === 'unavailable' ? 'Not available' : VARIANT_META[v].label}
              {charge && charge.tone !== 'free' && <> · <span className={CHARGE_TEXT_CLASS[charge.tone]}>{charge.label}</span></>}
            </span>
          </span>
        </button>
        {!readOnly && index !== undefined && total !== undefined && (
          <span className="flex shrink-0 items-center gap-0.5 opacity-100 sm:opacity-0 sm:transition-opacity sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
            <Button variant="ghost" size="icon" aria-label={`Move ${titleOf(n)} up`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" /></Button>
            <Button variant="ghost" size="icon" aria-label={`Move ${titleOf(n)} down`} disabled={index === total - 1} onClick={() => move(index, 1)}><ArrowDown className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" /></Button>
            <Button variant="ghost" size="icon" aria-label={`Remove ${titleOf(n)}`} onClick={() => remove(n.id)}><Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" /></Button>
          </span>
        )}
      </div>
    );
  };

  const stage = (label: string, hint: string, children: React.ReactNode) => (
    <section aria-label={label} className="grid grid-cols-1 gap-1 sm:grid-cols-[56px_minmax(0,1fr)] sm:gap-4">
      <div className="flex items-baseline gap-2 sm:block sm:pt-2.5 sm:text-right">
        <p className="font-mono text-[11px] text-foreground">{label}</p>
        <p className="text-[11px] leading-4 text-muted-foreground">{hint}</p>
      </div>
      <div className="space-y-2 pb-6 sm:border-l sm:border-border sm:pl-4">{children}</div>
    </section>
  );

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-6">
      {stage("WHEN", "starts it", <>
        {row(trigger)}
        {!readOnly && (
          <button type="button" onClick={(e) => onChangeTrigger({ x: e.clientX, y: e.clientY })} className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">Change trigger</button>
        )}
      </>)}
      {stage("IF", "optional", <>
        {condition ? (
          <>
            {row(condition)}
            {!readOnly && <button type="button" onClick={removeCondition} className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">Remove condition</button>}
          </>
        ) : readOnly ? (
          <p className="pt-2.5 text-xs text-muted-foreground">Every time</p>
        ) : (
          <Button variant="outline" size="sm" onClick={addCondition}><Plus className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />Add condition</Button>
        )}
      </>)}
      {stage("THEN", "in order", <>
        {actions.length === 0 && <p className="pt-1 text-xs text-muted-foreground">No actions yet.</p>}
        {actions.map((n, i) => row(n, i, actions.length))}
        {!readOnly && (
          <Button variant="outline" size="sm" onClick={(e) => onAddAfter({ nodeId: last, port: lastPort }, { x: e.clientX, y: e.clientY })}>
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />Add action
          </Button>
        )}
      </>)}
      {stage("NEXT", "after", <>
        <label className="block text-xs text-muted-foreground">
          If an action fails
          <select
            className="mt-1 h-8 w-full rounded-lg border border-input-border bg-input px-2 text-[13px] text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60"
            disabled={readOnly}
            value={def.policy.onActionFailure}
            onChange={(e) => change((d) => ({ ...d, policy: { ...d.policy, onActionFailure: e.target.value as WorkflowDefinition['policy']['onActionFailure'] } }), 'Failure handling changed')}
          >
            <option value="STOP_ON_FAILURE">Stop the run</option>
            <option value="CONTINUE_INDEPENDENT">Keep going with the remaining actions</option>
          </select>
        </label>
        <p className="text-[11px] text-muted-foreground">The run ends after the last action. Branches, waits, approvals and retries are set on the canvas. Changes here re-arrange the canvas column.</p>
      </>)}
    </div>
  );
}
