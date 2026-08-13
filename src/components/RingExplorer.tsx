'use client';

/**
 * Master/detail for detected rings: the list on the left, the selected ring's
 * members and subgraph on the right.
 *
 * The list is computed on the server and passed in whole (it is small); only
 * the subgraph for the selected ring is fetched on demand.
 */

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { RingRow } from '@/lib/queries';
import type { VizEdge, VizNode } from '@/lib/graph';
import { KIND_LABEL } from '@/lib/format';
import GraphCanvas from './GraphCanvas';
import { RiskBadge, EmptyState, EntityChip } from './ui';

interface Props {
  rings: RingRow[];
}

export default function RingExplorer({ rings }: Props) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [graph, setGraph] = useState<{ nodes: VizNode[]; edges: VizEdge[] }>({ nodes: [], edges: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; hint?: string } | null>(null);

  const selected = rings[selectedIndex];

  useEffect(() => {
    if (!selected) return;

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetch(
      `/api/rings/subgraph?kind=${encodeURIComponent(selected.sharedKind)}` +
        `&shared=${encodeURIComponent(selected.sharedValue)}`,
      { signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Object.assign(new Error(body.error), { hint: body.hint });
        setGraph({ nodes: body.nodes ?? [], edges: body.edges ?? [] });
      })
      .catch((err: Error & { hint?: string }) => {
        if (err.name === 'AbortError') return;
        setError({ message: err.message || 'Could not load the ring.', hint: err.hint });
        setGraph({ nodes: [], edges: [] });
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [selected]);

  if (rings.length === 0) {
    return (
      <section className="card">
        <EmptyState
          title="No rings detected"
          message="No device, IP address, home address or phone number is shared by enough customers to form a cluster at the current threshold. Lower the threshold to widen the net."
        />
      </section>
    );
  }

  return (
    <div className="grid" style={{ gridTemplateColumns: 'minmax(280px, 380px) 1fr', alignItems: 'start' }}>
      {/* ------------------------------------------------------------------ */}
      {/* Ring list                                                          */}
      {/* ------------------------------------------------------------------ */}

      <section className="card">
        <header className="card-head">
          <div>
            <h2>Detected clusters</h2>
            <p>{rings.length} shared identifiers</p>
          </div>
        </header>
        <div className="card-body flush" style={{ maxHeight: 620, overflowY: 'auto' }}>
          <table>
            <tbody>
              {rings.map((ring, index) => (
                <tr
                  key={`${ring.sharedKind}-${ring.sharedValue}`}
                  className="linked"
                  onClick={() => setSelectedIndex(index)}
                  style={
                    index === selectedIndex
                      ? { background: 'var(--accent-soft)', boxShadow: 'inset 2px 0 0 var(--accent)' }
                      : undefined
                  }
                >
                  <td>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, marginBottom: 5 }}>
                      <span className="cell-sub">{KIND_LABEL[ring.sharedKind] ?? ring.sharedKind}</span>
                      <span className="badge badge-accent num">{ring.size} members</span>
                    </div>
                    <div className="cell-primary mono" style={{ wordBreak: 'break-all', fontSize: 12 }}>
                      {ring.sharedValue}
                    </div>
                    <div className="cell-sub num" style={{ marginTop: 4 }}>
                      avg risk {ring.avgRisk.toFixed(0)} · {ring.flaggedMembers} flagged
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* Selected ring                                                      */}
      {/* ------------------------------------------------------------------ */}

      <div className="stack">
        <section className="card">
          <header className="card-head">
            <div>
              <h2>{KIND_LABEL[selected.sharedKind] ?? selected.sharedKind} shared by {selected.size} customers</h2>
              <p>
                <EntityChip kind={selected.sharedKind} value={selected.sharedValue} />
              </p>
            </div>
            <span className={selected.flaggedMembers > 0 ? 'badge badge-critical' : 'badge badge-neutral'}>
              {selected.flaggedMembers} flagged
            </span>
          </header>

          <GraphCanvas
            nodes={graph.nodes}
            edges={graph.edges}
            loading={loading}
            error={error}
            height={400}
            emptyTitle="Nothing to draw"
            emptyMessage="This cluster has no relationships to display."
          />
        </section>

        <section className="card">
          <header className="card-head">
            <div>
              <h2>Members</h2>
              <p>Everyone linked to this identifier.</p>
            </div>
          </header>
          <div className="card-body flush">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Country</th>
                    <th>Risk</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {[...selected.members]
                    .sort((a, b) => b.riskScore - a.riskScore)
                    .map((member) => (
                      <tr key={member.id}>
                        <td>
                          <div className="cell-primary">{member.name}</div>
                          <div className="cell-sub mono">{member.id}</div>
                        </td>
                        <td className="cell-sub">{member.country}</td>
                        <td>
                          <RiskBadge score={member.riskScore} status={member.status} />
                        </td>
                        <td className="right">
                          <Link href={`/customers/${member.id}`} className="link">
                            Open →
                          </Link>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
