import { createHash } from 'crypto';
import type { Calendar } from '../../approvals/engine/business-time';
import type { CapabilityDescriptor } from '../foundation/capability-registry';
import {
  canonicalJson,
  JsonObject,
  JsonValue,
  topologicalOrder,
  WorkflowDefinition,
  WorkflowNode,
} from '../foundation/workflow-definition';
import { evaluateExpression, evaluateTaskFieldGroup } from '../runtime/condition-evaluator';
import { buildEvaluationScope, resolveVariables } from '../runtime/evaluation-scope';
import { redact } from '../runtime/redact';
import {
  EXPRESSION_CONDITION,
  FLOW_DELAY,
  FLOW_SUBWORKFLOW,
  FLOW_WAIT_APPROVAL,
  FLOW_WAIT_EVENT,
} from '../runtime/runtime-capabilities';

/**
 * Testing Studio (Part 7, DEC-253): the workflow walked by the same graph rules, condition evaluator and variable
 * resolver as the worker, with every action replaced by a simulation. Nothing here writes, queues, sends, reserves
 * or meters: the only inputs from outside are the read-only hooks the service passes in (pricing quotes, funds
 * check, policy check, recipient preview).
 */

export type SimStatus =
  'WOULD_RUN' | 'WOULD_SKIP' | 'NOT_REACHED' | 'WOULD_FAIL' | 'WOULD_PAUSE' | 'WOULD_NOT_RUN';

export interface StepPricing {
  kind: 'NONE' | 'RUN_METER' | 'FREE' | 'INCLUDED' | 'CHARGEABLE' | 'SERVICE_METERED' | 'UNKNOWN';
  amountMinor?: number;
  currency?: string | null;
  meterKey?: string;
  owner?: string;
  /** Funds/budget/pause refusal the live run would meet now (read-only check). */
  fundsRefusal?: string | null;
}

export interface SimHooks {
  descriptorOf(n: WorkflowNode): CapabilityDescriptor | undefined;
  /** Governance refusal (policy, quota) the live run would meet now. */
  policyRefusal(n: WorkflowNode): Promise<string | null>;
  price(n: WorkflowNode, d: CapabilityDescriptor, input: JsonObject): Promise<StepPricing>;
  recipients?(n: WorkflowNode, input: JsonObject): Promise<JsonObject | null>;
  /** Default funds behaviour when a node does not set one (workspace control). */
  lowBalanceBehavior: 'PAUSE' | 'BLOCK' | 'FALLBACK' | 'SKIP' | null;
}

export interface SimRequest {
  def: WorkflowDefinition;
  definitionHash: string;
  context: JsonObject;
  task: Record<string, unknown> | null;
  now: Date;
  calendar: Calendar | null;
  /** Exit a wait takes: `next` (event/approval arrives), `timeout`, `rejected`. Default `next`. */
  waitOutcomes?: Record<string, string>;
}

export interface SimStep {
  nodeId: string;
  name: string | null;
  kind: string;
  capability: string;
  status: SimStatus;
  port: string | null;
  reason: string | null;
  input: JsonObject | null;
  output: JsonObject | null;
  pricing: StepPricing | null;
  recipients: JsonObject | null;
  simulated: true;
}

export interface SimResult {
  simulated: true;
  sideEffects: 'NONE';
  scenarioTime: string;
  outcome: 'WOULD_SUCCEED' | 'WOULD_FAIL' | 'WOULD_PAUSE';
  steps: SimStep[];
  branches: Array<{ nodeId: string; port: string }>;
  skipped: string[];
  cost: {
    chargeable: Array<{ currency: string | null; amountMinor: number }>;
    includedSteps: number;
    serviceMetered: Array<{ nodeId: string; meterKey: string; owner: string }>;
    unknownSteps: string[];
  };
  fingerprint: string;
}

const isObj = (v: unknown): v is JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Simulated outputs: each declared output present with a null value, so later references resolve to empty. */
function simulatedOutput(d: CapabilityDescriptor | undefined, extra: JsonObject = {}): JsonObject {
  const out: JsonObject = {};
  for (const o of d?.outputs ?? []) out[o.name] = null;
  return { ...out, ...extra, simulated: true };
}

export async function simulateWorkflow(req: SimRequest, hooks: SimHooks): Promise<SimResult> {
  const { def } = req;
  const order = topologicalOrder(def) ?? def.nodes.map((n) => n.id);
  const byId = new Map(def.nodes.map((n) => [n.id, n]));
  const state = new Map<string, { status: SimStatus; port: string | null }>();
  const outputs = new Map<string, JsonObject>();
  const steps: SimStep[] = [];
  const stopOnFailure = def.policy.onActionFailure === 'STOP_ON_FAILURE';
  let failed = false;
  let paused = false;
  const trigger = (isObj(req.context.trigger) ? req.context.trigger : {}) as JsonObject;

  for (const id of order) {
    const node = byId.get(id) as WorkflowNode;
    const d = hooks.descriptorOf(node);
    const push = (s: Partial<SimStep> & { status: SimStatus }) => {
      const step: SimStep = {
        nodeId: node.id,
        name: node.name ?? null,
        kind: node.kind,
        capability: `${node.capability.key}@${node.capability.version}`,
        port: null,
        reason: null,
        input: null,
        output: null,
        pricing: null,
        recipients: null,
        simulated: true,
        ...s,
      };
      steps.push(step);
      state.set(node.id, { status: step.status, port: step.port });
      if (step.output) outputs.set(node.id, step.output);
    };

    if (node.kind === 'TRIGGER') {
      push({
        status: 'WOULD_RUN',
        port: 'next',
        output: { ...(redact(trigger) as JsonObject), simulated: true },
      });
      continue;
    }
    if (failed && stopOnFailure) {
      push({ status: 'WOULD_NOT_RUN', reason: 'RUN_FAILED' });
      continue;
    }
    const incoming = def.edges.filter((e) => e.to === node.id);
    const sources = incoming.map((e) => ({ e, src: state.get(e.from) }));
    if (
      sources.some(({ src }) => src?.status === 'WOULD_PAUSE' || src?.status === 'WOULD_NOT_RUN')
    ) {
      push({ status: 'WOULD_NOT_RUN', reason: 'WAITS_FOR_PAUSED_STEP' });
      continue;
    }
    // Same join rule as the worker: ANY needs one taken input, ALL needs every input taken
    const took = ({ e, src }: (typeof sources)[number]) =>
      Boolean(
        src && ['WOULD_RUN', 'WOULD_SKIP'].includes(src.status) && src.port === (e.port ?? 'next'),
      );
    const taken = node.runtime?.join === 'ALL' ? sources.every(took) : sources.some(took);
    if (!taken) {
      push({ status: 'NOT_REACHED', reason: 'BRANCH_NOT_TAKEN' });
      continue;
    }
    const input = resolveVariables(node.config, req.context, outputs);
    const safeInput = redact(input) as JsonObject;

    if (node.kind === 'CONDITION') {
      const passed =
        node.capability.key === EXPRESSION_CONDITION
          ? evaluateExpression(
              node.config.expression as JsonValue,
              buildEvaluationScope({
                context: req.context,
                task: req.task,
                outputs,
                now: req.now,
                calendar: req.calendar,
              }),
            )
          : req.task
            ? evaluateTaskFieldGroup(node.config, req.task)
            : false;
      push({
        status: 'WOULD_RUN',
        port: passed ? 'true' : 'false',
        output: { passed, simulated: true },
      });
      continue;
    }

    const refusal = await hooks.policyRefusal(node);
    if (refusal) {
      failed = true;
      push({ status: 'WOULD_FAIL', reason: refusal, input: safeInput });
      continue;
    }

    const key = node.capability.key;
    if (key === FLOW_DELAY) {
      const seconds = Number(input.seconds ?? 0);
      const until =
        typeof input.until === 'string' && !Number.isNaN(Date.parse(input.until))
          ? new Date(input.until)
          : new Date(req.now.getTime() + Math.max(0, seconds) * 1000);
      push({
        status: 'WOULD_RUN',
        port: 'next',
        input: safeInput,
        output: { wokeAt: until.toISOString(), simulated: true },
        reason: input.businessHours ? 'BUSINESS_HOURS_NOT_APPLIED_IN_SIMULATION' : null,
      });
      continue;
    }
    if (key === FLOW_WAIT_EVENT || key === FLOW_WAIT_APPROVAL) {
      const allowed = ['next', ...(d?.ports ?? [])];
      const chosen = req.waitOutcomes?.[node.id] ?? 'next';
      const port = allowed.includes(chosen) ? chosen : 'next';
      push({
        status: 'WOULD_RUN',
        port,
        input: safeInput,
        output: simulatedOutput(d),
        reason: port === 'next' ? 'ASSUMED_EVENT_ARRIVES' : `ASSUMED_${port.toUpperCase()}`,
      });
      continue;
    }
    if (key === FLOW_SUBWORKFLOW) {
      push({
        status: 'WOULD_RUN',
        port: 'next',
        input: safeInput,
        output: simulatedOutput(d),
        reason: 'SUBWORKFLOW_NOT_EXPANDED',
      });
      continue;
    }
    if (!d) {
      failed = true;
      push({ status: 'WOULD_FAIL', reason: 'CAPABILITY_VERSION_UNAVAILABLE', input: safeInput });
      continue;
    }
    const pricing = await hooks.price(node, d, input);
    const recipients = hooks.recipients ? await hooks.recipients(node, input) : null;
    if (pricing.fundsRefusal) {
      const policy = node.runtime?.onInsufficientFunds ?? hooks.lowBalanceBehavior ?? 'PAUSE';
      if (policy === 'SKIP' && node.runtime?.optional) {
        push({
          status: 'WOULD_SKIP',
          port: 'next',
          reason: pricing.fundsRefusal,
          input: safeInput,
          pricing,
          recipients,
          output: { skipped: true, reason: pricing.fundsRefusal, simulated: true },
        });
      } else if (policy === 'FALLBACK') {
        push({
          status: 'WOULD_RUN',
          port: 'fallback',
          reason: pricing.fundsRefusal,
          input: safeInput,
          pricing,
          recipients,
          output: { fallback: true, reason: pricing.fundsRefusal, simulated: true },
        });
      } else if (policy === 'BLOCK') {
        failed = true;
        push({
          status: 'WOULD_FAIL',
          reason: pricing.fundsRefusal,
          input: safeInput,
          pricing,
          recipients,
        });
      } else {
        paused = true;
        push({
          status: 'WOULD_PAUSE',
          reason: pricing.fundsRefusal,
          input: safeInput,
          pricing,
          recipients,
        });
      }
      continue;
    }
    push({
      status: 'WOULD_RUN',
      port: 'next',
      input: safeInput,
      output: simulatedOutput(d),
      pricing,
      recipients,
    });
  }

  const byCurrency = new Map<string | null, number>();
  const serviceMetered: SimResult['cost']['serviceMetered'] = [];
  const unknownSteps: string[] = [];
  let includedSteps = 0;
  for (const s of steps) {
    if (s.status !== 'WOULD_RUN' || !s.pricing) continue;
    if (s.pricing.kind === 'CHARGEABLE')
      byCurrency.set(
        s.pricing.currency ?? null,
        (byCurrency.get(s.pricing.currency ?? null) ?? 0) + (s.pricing.amountMinor ?? 0),
      );
    else if (s.pricing.kind === 'INCLUDED') includedSteps++;
    else if (s.pricing.kind === 'SERVICE_METERED')
      serviceMetered.push({
        nodeId: s.nodeId,
        meterKey: s.pricing.meterKey ?? '',
        owner: s.pricing.owner ?? '',
      });
    else if (s.pricing.kind === 'UNKNOWN') unknownSteps.push(s.nodeId);
  }
  const body = {
    simulated: true as const,
    sideEffects: 'NONE' as const,
    scenarioTime: req.now.toISOString(),
    outcome: failed
      ? ('WOULD_FAIL' as const)
      : paused
        ? ('WOULD_PAUSE' as const)
        : ('WOULD_SUCCEED' as const),
    steps,
    branches: steps
      .filter((s) => s.kind === 'CONDITION' && s.status === 'WOULD_RUN')
      .map((s) => ({ nodeId: s.nodeId, port: s.port as string })),
    skipped: steps.filter((s) => s.status !== 'WOULD_RUN').map((s) => s.nodeId),
    cost: {
      chargeable: [...byCurrency.entries()].map(([currency, amountMinor]) => ({
        currency,
        amountMinor,
      })),
      includedSteps,
      serviceMetered,
      unknownSteps,
    },
  };
  // Same definition + input + scenario time => same fingerprint: a replay can be checked to match
  const fingerprint = createHash('sha256')
    .update(
      canonicalJson({
        definitionHash: req.definitionHash,
        context: req.context,
        task: req.task,
        waitOutcomes: req.waitOutcomes ?? {},
        result: body,
      }),
    )
    .digest('hex');
  return { ...body, fingerprint };
}
