'use client';

/**
 * The graph view on a customer page.
 *
 * Depth is chosen by the analyst; each change refetches
 * /api/customers/<id>/graph. Loading and failure are handled inside the canvas
 * overlay so the panel never collapses to nothing mid-interaction.
 */

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import GraphCanvas from './GraphCanvas';
import type { VizEdge, VizNode } from '@/lib/graph';

interface Props {
  customerId: string;
}

interface GraphPayload {
  nodes: VizNode[];
  edges: VizEdge[];
}

export default function NeighbourhoodPanel({ customerId }: Props) {
  const router = useRouter();
  const [depth, setDepth] = useState<1 | 2 | 3>(2);
  const [graph, setGraph] = useState<GraphPayload>({ nodes: [], edges: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; hint?: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetch(`/api/customers/${encodeURIComponent(customerId)}/graph?depth=${depth}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Object.assign(new Error(body.error), { hint: body.hint });
        setGraph({ nodes: body.nodes ?? [], edges: body.edges ?? [] });
      })
      .catch((err: Error & { hint?: string }) => {
        if (err.name === 'AbortError') return;
        setError({ message: err.message || 'Could not load the neighbourhood.', hint: err.hint });
        setGraph({ nodes: [], edges: [] });
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [customerId, depth]);

  // Clicking another customer in the canvas navigates to their page.
  const handleSelect = useCallback(
    (node: VizNode) => {
      if (node.kind === 'Customer' && node.ref && node.ref !== customerId) {
        router.push(`/customers/${node.ref}`);
      }
    },
    [router, customerId],
  );

  const rootId = graph.nodes.find((n) => n.kind === 'Customer' && n.ref === customerId)?.id;

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2>Neighbourhood</h2>
          <p>
            {loading
              ? 'Traversing…'
              : `${graph.nodes.length} nodes · ${graph.edges.length} relationships within ${depth} hop${depth === 1 ? '' : 's'}`}
          </p>
        </div>
        <div className="segmented" role="group" aria-label="Traversal depth">
          {([1, 2, 3] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={depth === value}
              onClick={() => setDepth(value)}
            >
              {value} hop{value === 1 ? '' : 's'}
            </button>
          ))}
        </div>
      </header>

      <GraphCanvas
        nodes={graph.nodes}
        edges={graph.edges}
        rootId={rootId}
        loading={loading}
        error={error}
        onSelect={handleSelect}
        emptyTitle="No connections at this depth"
        emptyMessage="This customer has no relationships within the selected number of hops."
      />

      <div className="card-body" style={{ borderTop: '1px solid var(--border)', paddingTop: 12, paddingBottom: 12 }}>
        <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-dim)' }}>
          Drag a node to reposition it · drag the background to pan · click a customer to open their
          file. Nodes ringed in red are flagged.
        </p>
      </div>
    </section>
  );
}
