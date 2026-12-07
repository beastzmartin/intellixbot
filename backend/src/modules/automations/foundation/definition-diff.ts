import {
  canonicalJson,
  DEFAULT_PORT,
  definitionHash,
  WorkflowDefinition,
  WorkflowNode,
} from './workflow-definition';

/** What changed between two definitions of one rule (version ↔ version, or version ↔ draft). Pure. */
export interface DefinitionDiff {
  semanticChange: boolean;
  /** Only names, positions, viewport or notes changed: runs behave the same. */
  layoutOnly: boolean;
  fromHash: string;
  toHash: string;
  scopeChanged: boolean;
  policyChanged: boolean;
  nodes: {
    added: Array<{ id: string; kind: string; capability: string; name: string | null }>;
    removed: Array<{ id: string; kind: string; capability: string; name: string | null }>;
    changed: Array<{
      id: string;
      fields: Array<'capability' | 'kind' | 'config' | 'runtime' | 'name' | 'position'>;
      configKeys: string[];
    }>;
  };
  edges: {
    added: Array<{ from: string; to: string; port: string }>;
    removed: Array<{ from: string; to: string; port: string }>;
  };
}

const brief = (n: WorkflowNode) => ({
  id: n.id,
  kind: n.kind,
  capability: `${n.capability.key}@${n.capability.version}`,
  name: n.name ?? null,
});
const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

export function diffDefinitions(from: WorkflowDefinition, to: WorkflowDefinition): DefinitionDiff {
  const a = new Map(from.nodes.map((n) => [n.id, n]));
  const b = new Map(to.nodes.map((n) => [n.id, n]));
  const changed: DefinitionDiff['nodes']['changed'] = [];
  for (const [id, nb] of b) {
    const na = a.get(id);
    if (!na) continue;
    const fields: DefinitionDiff['nodes']['changed'][number]['fields'] = [];
    if (!same(na.capability, nb.capability)) fields.push('capability');
    if (na.kind !== nb.kind) fields.push('kind');
    if (!same(na.config, nb.config)) fields.push('config');
    if (!same(na.runtime, nb.runtime)) fields.push('runtime');
    if ((na.name ?? null) !== (nb.name ?? null)) fields.push('name');
    if (na.x !== nb.x || na.y !== nb.y) fields.push('position');
    const configKeys = [...new Set([...Object.keys(na.config), ...Object.keys(nb.config)])]
      .filter((k) => !same(na.config[k], nb.config[k]))
      .sort();
    if (fields.length) changed.push({ id, fields, configKeys });
  }
  const key = (e: { from: string; to: string; port?: string }) =>
    `${e.from}>${e.to}:${e.port ?? DEFAULT_PORT}`;
  const ea = new Map(from.edges.map((e) => [key(e), e]));
  const eb = new Map(to.edges.map((e) => [key(e), e]));
  const edgeOut = (e: { from: string; to: string; port?: string }) => ({
    from: e.from,
    to: e.to,
    port: e.port ?? DEFAULT_PORT,
  });
  const fromHash = definitionHash(from);
  const toHash = definitionHash(to);
  const semanticChange = fromHash !== toHash;
  const presentationChanged =
    changed.some((c) => c.fields.some((f) => f === 'name' || f === 'position')) ||
    !same(from.presentation, to.presentation);
  return {
    semanticChange,
    layoutOnly: !semanticChange && presentationChanged,
    fromHash,
    toHash,
    scopeChanged: !same(from.scope, to.scope),
    policyChanged: !same(from.policy, to.policy),
    nodes: {
      added: to.nodes.filter((n) => !a.has(n.id)).map(brief),
      removed: from.nodes.filter((n) => !b.has(n.id)).map(brief),
      changed,
    },
    edges: {
      added: [...eb.entries()].filter(([k]) => !ea.has(k)).map(([, e]) => edgeOut(e)),
      removed: [...ea.entries()].filter(([k]) => !eb.has(k)).map(([, e]) => edgeOut(e)),
    },
  };
}
