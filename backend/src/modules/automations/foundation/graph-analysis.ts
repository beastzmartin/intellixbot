import {
  DEFAULT_PORT,
  topologicalOrder,
  WorkflowDefinition,
  WorkflowEdge,
} from './workflow-definition';

/**
 * Static analysis of a workflow graph that both the validator and the cost estimate use. Pure, no registry access:
 * the caller says which nodes can leave through more than one exit (`altPorts`).
 *
 * Execution model it mirrors (AutomationRuntimeService.advance, docs/architecture/AUTOMATION_STUDIO_ADVANCED.md §3):
 * a node runs once every incoming edge's source has finished; with join `ANY` (default) it runs when at least one
 * incoming edge was taken, with join `ALL` only when every incoming edge was taken; otherwise it is SKIPPED. An edge is
 * taken when its source SUCCEEDED (or was SKIPPED by policy) and left through the edge's port.
 */

export type JoinMode = 'ANY' | 'ALL';
export type NodeReach = 'ALWAYS' | 'CONDITIONAL' | 'UNREACHABLE';

export interface GraphFacts {
  /** Topological order, null when the graph has a cycle (then nothing else is computed). */
  order: string[] | null;
  /** Nodes reachable from at least one trigger node. */
  reachable: Set<string>;
  /**
   * Choices that must have been made for the node to run: `"<nodeId>:<port>"` for every conditional exit on all of
   * its paths. Empty set = the node runs on every run whose earlier steps succeed (when reachable).
   */
  required: Map<string, Set<string>>;
  /** Nodes that have certainly run (and produced outputs) whenever the node runs. */
  guaranteed: Map<string, Set<string>>;
  /** Pairs of incoming edges of one node that can never both be taken in one run. */
  exclusiveInputs: Map<string, Array<[WorkflowEdge, WorkflowEdge]>>;
}

export const joinOf = (n: { runtime?: { join?: JoinMode } }): JoinMode =>
  n.runtime?.join === 'ALL' ? 'ALL' : 'ANY';

/**
 * @param altPorts exits other than `next` a node may take (condition: true/false; waits: rejected/timeout; paid
 *   steps with a FALLBACK policy: fallback). Leaving through any port of such a node is a run-time choice.
 */
export function analyzeGraph(
  def: Pick<WorkflowDefinition, 'nodes' | 'edges'>,
  altPorts: (nodeId: string) => readonly string[],
): GraphFacts {
  const order = topologicalOrder(def);
  const reachable = new Set<string>();
  const required = new Map<string, Set<string>>();
  const guaranteed = new Map<string, Set<string>>();
  const edgeChoices = new Map<string, Set<string>>();
  const exclusiveInputs = new Map<string, Array<[WorkflowEdge, WorkflowEdge]>>();

  const stack = def.nodes.filter((n) => n.kind === 'TRIGGER').map((n) => n.id);
  while (stack.length) {
    const cur = stack.pop() as string;
    if (reachable.has(cur)) continue;
    reachable.add(cur);
    for (const e of def.edges) {
      if (e.from === cur && !reachable.has(e.to)) stack.push(e.to);
    }
  }

  if (!order) return { order, reachable, required, guaranteed, exclusiveInputs };

  const byId = new Map(def.nodes.map((n) => [n.id, n]));
  const conditional = (e: WorkflowEdge) => {
    const from = byId.get(e.from);
    const port = e.port ?? DEFAULT_PORT;
    return from?.kind === 'CONDITION' || port !== DEFAULT_PORT || altPorts(e.from).length > 0;
  };

  for (const id of order) {
    const node = byId.get(id);
    const allIncoming = def.edges.filter((e) => e.to === id);
    const incoming = reachable.has(id)
      ? allIncoming.filter((e) => reachable.has(e.from))
      : allIncoming;
    if (!node || !incoming.length) {
      required.set(id, new Set());
      guaranteed.set(id, new Set());
      continue;
    }
    const perEdge = incoming.map((e) => {
      const r = new Set(required.get(e.from) || []);
      if (conditional(e)) r.add(`${e.from}:${e.port ?? DEFAULT_PORT}`);
      edgeChoices.set(e.id, r);
      return { e, r, g: new Set([...(guaranteed.get(e.from) || []), e.from]) };
    });
    const all = joinOf(node) === 'ALL';
    required.set(
      id,
      combine(
        perEdge.map((x) => x.r),
        all,
      ),
    );
    guaranteed.set(
      id,
      combine(
        perEdge.map((x) => x.g),
        all,
      ),
    );
    const pairs: Array<[WorkflowEdge, WorkflowEdge]> = [];
    for (let i = 0; i < perEdge.length; i++)
      for (let j = i + 1; j < perEdge.length; j++)
        if (contradict(perEdge[i].r, perEdge[j].r)) pairs.push([perEdge[i].e, perEdge[j].e]);
    if (pairs.length) exclusiveInputs.set(id, pairs);
  }
  return { order, reachable, required, guaranteed, exclusiveInputs };
}

/** ALL joins need every input, so they inherit every requirement (union); ANY joins only the shared ones. */
function combine(sets: Array<Set<string>>, union: boolean): Set<string> {
  if (!sets.length) return new Set();
  if (union) return new Set(sets.flatMap((s) => [...s]));
  return new Set([...sets[0]].filter((x) => sets.every((s) => s.has(x))));
}

/** Two requirement sets contradict when they need different exits of the same node. */
export function contradict(a: Set<string>, b: Set<string>): boolean {
  const ports = new Map<string, string>();
  for (const c of a) {
    const i = c.lastIndexOf(':');
    ports.set(c.slice(0, i), c.slice(i + 1));
  }
  for (const c of b) {
    const i = c.lastIndexOf(':');
    const p = ports.get(c.slice(0, i));
    if (p !== undefined && p !== c.slice(i + 1)) return true;
  }
  return false;
}

/** A node is reached on every run (when earlier steps succeed), only on some branches, or disconnected in a draft. */
export function reachOf(facts: GraphFacts, nodeId: string): NodeReach {
  if (!facts.reachable.has(nodeId)) return 'UNREACHABLE';
  return (facts.required.get(nodeId)?.size ?? 0) === 0 ? 'ALWAYS' : 'CONDITIONAL';
}
