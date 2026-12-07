import type { DomainEvent } from '../../events/interfaces/domain-event.interface';

/**
 * What an automation receives. Built from an outbox `DomainEvent`; it carries identity and references only, and
 * never a copy of the resource: the worker re-reads the resource with the rule principal's access.
 */
export const AUTOMATION_ENVELOPE_SCHEMA_VERSION = 1 as const;
export const MAX_AUTOMATION_CHAIN_DEPTH = 5;

export interface AutomationResourceRef {
  type: string;
  id: string;
  version: number;
}

export interface AutomationEventEnvelope {
  schemaVersion: typeof AUTOMATION_ENVELOPE_SCHEMA_VERSION;
  workspaceId: string;
  organizationId: string | null;
  /** The outbox event id. Together with a published version id it identifies one execution. */
  sourceEventId: string;
  sourceEventType: string;
  sourceEventVersion: number;
  occurredAt: string;
  actorId: string | null;
  resource: AutomationResourceRef;
  /** Shared by everything one user action set off, across automation hops. */
  correlationId: string;
  /** The event that directly caused this one, when an automation produced it. */
  causationId: string | null;
  /** How many automation hops led here; the engine stops at MAX_AUTOMATION_CHAIN_DEPTH. */
  chainDepth: number;
  /** Rule whose Studio step caused this event (loop prevention); null for events people or schedulers caused. */
  originRuleId?: string | null;
  originRunId?: string | null;
}

export type EnvelopeProblem =
  | 'WORKSPACE_MISSING'
  | 'GLOBAL_EVENT'
  | 'EVENT_ID_MISSING'
  | 'EVENT_TYPE_MISSING'
  | 'RESOURCE_MISSING'
  | 'OCCURRED_AT_INVALID';

const str = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** Null plus the reason when the event cannot drive an automation; never throws. */
export function toAutomationEnvelope(
  event: DomainEvent,
):
  | { envelope: AutomationEventEnvelope; problem: null }
  | { envelope: null; problem: EnvelopeProblem } {
  if (!str(event?.workspaceId)) return { envelope: null, problem: 'WORKSPACE_MISSING' };
  if (event.workspaceId === 'global') return { envelope: null, problem: 'GLOBAL_EVENT' };
  if (!str(event.eventId)) return { envelope: null, problem: 'EVENT_ID_MISSING' };
  if (!str(event.eventType)) return { envelope: null, problem: 'EVENT_TYPE_MISSING' };
  if (!str(event.resourceType) || !str(event.resourceId))
    return { envelope: null, problem: 'RESOURCE_MISSING' };
  if (!str(event.occurredAt) || Number.isNaN(Date.parse(event.occurredAt))) {
    return { envelope: null, problem: 'OCCURRED_AT_INVALID' };
  }
  const data = (event.data && typeof event.data === 'object' ? event.data : {}) as Record<
    string,
    unknown
  >;
  const depth = Number(data._chainDepth);
  const causation = data._causationEventId;
  return {
    envelope: {
      schemaVersion: AUTOMATION_ENVELOPE_SCHEMA_VERSION,
      workspaceId: event.workspaceId,
      organizationId: event.organizationId ?? null,
      sourceEventId: event.eventId,
      sourceEventType: event.eventType,
      sourceEventVersion:
        Number.isInteger(event.eventVersion) && event.eventVersion > 0 ? event.eventVersion : 1,
      occurredAt: new Date(event.occurredAt).toISOString(),
      actorId: str(event.actorId) ? event.actorId : null,
      resource: {
        type: event.resourceType.toLowerCase(),
        id: event.resourceId,
        version:
          Number.isInteger(event.resourceVersion) && event.resourceVersion > 0
            ? event.resourceVersion
            : 1,
      },
      correlationId: str(event.correlationId) ? event.correlationId : event.eventId,
      causationId: str(causation) ? causation : null,
      chainDepth: Number.isInteger(depth) && depth > 0 ? depth : 0,
      originRuleId: str(data._originRuleId) ? data._originRuleId : null,
      originRunId: str(data._originRunId) ? data._originRunId : null,
    },
    problem: null,
  };
}
