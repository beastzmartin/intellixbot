/**
 * Integration registry (Part 2). A module that connects another application contributes triggers and actions here
 * at start-up instead of adding forms to the engine. Each contribution carries its own parameter schema (the
 * editor renders it generically), required permissions, and an executor. Contributed triggers name the domain
 * events that start them, so the runtime picks them up with no other change.
 */
import { ACTIONS, ActionDef, TRIGGERS, TriggerDef, actionByKey, triggerByKey } from './catalog';
import type { Vars } from './definition';

export interface IntegrationExecutionContext {
  workspaceId: string;
  ownerId: string;
  config: Record<string, unknown>;
  vars: Vars;
  /** Stable per action per run: pass it to the remote system as an idempotency key */
  operationKey: string;
}
export type IntegrationExecutor = (
  ctx: IntegrationExecutionContext,
) => Promise<{ output: Record<string, unknown> }>;

export interface IntegrationContribution {
  /** Integration key, for example GOOGLE_CALENDAR; contributed keys must start with `<prefix>.` */
  integration: string;
  triggers?: TriggerDef[];
  actions?: Array<{ def: ActionDef; execute: IntegrationExecutor; idempotent?: boolean }>;
}

const executors = new Map<string, { execute: IntegrationExecutor; idempotent: boolean }>();

export function registerIntegration(c: IntegrationContribution): void {
  const prefix = `${c.integration.toLowerCase()}.`;
  for (const t of c.triggers || []) {
    if (!t.key.startsWith(prefix)) throw new Error(`Trigger ${t.key} must start with ${prefix}`);
    if (triggerByKey.has(t.key)) continue;
    const def = { ...t, integration: c.integration, module: 'Integrations' as const };
    TRIGGERS.push(def);
    triggerByKey.set(def.key, def);
  }
  for (const a of c.actions || []) {
    if (!a.def.key.startsWith(prefix))
      throw new Error(`Action ${a.def.key} must start with ${prefix}`);
    if (actionByKey.has(a.def.key)) continue;
    const def = { ...a.def, module: 'Integrations' as const };
    ACTIONS.push(def);
    actionByKey.set(def.key, def);
    executors.set(def.key, { execute: a.execute, idempotent: Boolean(a.idempotent) });
  }
}

export const integrationExecutor = (key: string) => executors.get(key);
export const isIdempotentIntegrationAction = (key: string) =>
  Boolean(executors.get(key)?.idempotent);
