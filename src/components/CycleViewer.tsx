'use client';

/**
 * Circular money flows: a list of detected cycles, with the selected one drawn.
 *
 * The subgraphs are merged on the server and shipped with the page — cycles
 * are small (4–8 nodes each) so there is nothing to gain from a second request
 * per selection.
 */

import { useState } from 'react';
import type { VizGraph } from '@/lib/graph';
import { money } from '@/lib/format';
import GraphCanvas from './GraphCanvas';
import { EmptyState } from './ui';

export interface CycleView {
  hops: number;
  totalAmount: number;
  accounts: string[];
  graph: VizGraph;
}

export default function CycleViewer({ cycles }: { cycles: CycleView[] }) {
  const [index, setIndex] = useState(0);

  if (cycles.length === 0) {
    return (
      <EmptyState
        title="No circular flows found"
        message="No money left an account and came back to it within four account-to-account hops. That is what a clean book looks like."
      />
    );
  }

  const selected = cycles[index];

  return (
    <div>
      <div className="card-body" style={{ paddingBottom: 12 }}>
        <div className="chips">
          {cycles.map((cycle, i) => (
            <button
              key={i}
              type="button"
              className="chip"
              onClick={() => setIndex(i)}
              style={{
                cursor: 'pointer',
                background: i === index ? 'var(--accent-soft)' : undefined,
                borderColor: i === index ? 'var(--accent-border)' : undefined,
                color: i === index ? 'var(--accent)' : undefined,
              }}
            >
              {cycle.hops} hops · {money(cycle.totalAmount)}
            </button>
          ))}
        </div>

        <div className="flow" style={{ marginTop: 14 }}>
          {selected.accounts.map((iban, i) => (
            <span key={`${iban}-${i}`} style={{ display: 'contents' }}>
              <span className="flow-node">{iban}</span>
              <span className="flow-arrow">→</span>
            </span>
          ))}
          <span className="flow-node" style={{ borderColor: 'var(--accent-border)', color: 'var(--accent)' }}>
            {selected.accounts[0]}
          </span>
        </div>

        <p style={{ margin: '10px 0 0', fontSize: 12.5, color: 'var(--text-dim)' }}>
          {money(selected.totalAmount)} moved across {selected.hops} transactions before returning to
          the account it started from.
        </p>
      </div>

      <GraphCanvas
        nodes={selected.graph.nodes}
        edges={selected.graph.edges}
        height={360}
        emptyTitle="Nothing to draw"
        emptyMessage="This cycle produced no drawable nodes."
      />
    </div>
  );
}
