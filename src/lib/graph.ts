/**
 * Turn a list of Cypher paths into a de-duplicated node/edge set the
 * visualiser can lay out.
 *
 * Cypher returns overlapping paths — the same customer node appears in every
 * path that passes through it — so the merge happens here rather than forcing
 * an expensive DISTINCT/collect dance onto the database.
 */

import type { GraphPath, GraphNode, GraphRelationship } from './db';

export interface VizNode {
  id: string;
  label: string;
  kind: string;
  /** The domain id (e.g. `cus-0042`), where the node has one. */
  ref?: string;
  risk?: number;
  status?: string;
  detail?: string;
}

export interface VizEdge {
  id: string;
  source: string;
  target: string;
  type: string;
}

export interface VizGraph {
  nodes: VizNode[];
  edges: VizEdge[];
}

const currency = (n: unknown) =>
  typeof n === 'number'
    ? new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n)
    : '';

/** Pick the most human-readable label available for a node. */
function labelFor(node: GraphNode): string {
  const p = node.properties;
  const kind = node.labels[0];

  switch (kind) {
    case 'Customer':
      return String(p.name ?? p.id ?? 'Customer');
    case 'Account':
      return String(p.iban ?? p.id ?? 'Account');
    case 'Transaction':
      return currency(p.amount) || String(p.id ?? 'Transaction');
    default:
      return String(p.label ?? p.name ?? p.id ?? kind);
  }
}

function detailFor(node: GraphNode): string | undefined {
  const p = node.properties;
  switch (node.labels[0]) {
    case 'Customer':
      return [p.country, p.occupation].filter(Boolean).join(' · ') || undefined;
    case 'Account':
      return typeof p.type === 'string' ? p.type : undefined;
    case 'Transaction':
      return typeof p.channel === 'string' ? p.channel : undefined;
    case 'Merchant':
      return typeof p.category === 'string' ? p.category : undefined;
    default:
      return typeof p.city === 'string' ? p.city : undefined;
  }
}

export function mergePaths(rows: { path: GraphPath }[]): VizGraph {
  const nodes = new Map<string, VizNode>();
  const edges = new Map<string, VizEdge>();

  const addNode = (node: GraphNode) => {
    if (nodes.has(node.id)) return;
    const p = node.properties;
    nodes.set(node.id, {
      id: node.id,
      kind: node.labels[0] ?? 'Node',
      label: labelFor(node),
      ref: typeof p.id === 'string' ? p.id : undefined,
      risk: typeof p.riskScore === 'number' ? p.riskScore : undefined,
      status: typeof p.status === 'string' ? p.status : undefined,
      detail: detailFor(node),
    });
  };

  const addEdge = (rel: GraphRelationship) => {
    if (edges.has(rel.id)) return;
    edges.set(rel.id, { id: rel.id, source: rel.start, target: rel.end, type: rel.type });
  };

  for (const row of rows) {
    if (!row?.path) continue;
    row.path.nodes.forEach(addNode);
    row.path.relationships.forEach(addEdge);
  }

  // Drop edges whose endpoints were not collected (defensive — should not
  // happen for whole paths, but keeps the layout from referencing ghosts).
  const nodeIds = new Set(nodes.keys());
  const cleanEdges = [...edges.values()].filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target));

  return { nodes: [...nodes.values()], edges: cleanEdges };
}
