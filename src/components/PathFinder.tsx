'use client';

/**
 * Shortest-path finder between any two customers.
 *
 * "Not connected" is a legitimate, useful answer here, so it gets its own
 * empty state rather than being treated as an error.
 */

import { useState } from 'react';
import GraphCanvas, { describePath } from './GraphCanvas';
import type { VizEdge, VizNode } from '@/lib/graph';
import { EmptyState, ErrorState, InlineSpinner } from './ui';

interface Person {
  id: string;
  name: string;
  riskScore: number;
  status: string;
}

interface Result {
  found: boolean;
  reason?: string;
  hops?: number;
  steps?: string[];
  nodes: VizNode[];
  edges: VizEdge[];
}

export default function PathFinder({ people }: { people: Person[] }) {
  const [fromId, setFromId] = useState(people[0]?.id ?? '');
  const [toId, setToId] = useState(people[1]?.id ?? '');
  const [result, setResult] = useState<Result | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; hint?: string } | null>(null);

  const run = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/path?from=${encodeURIComponent(fromId)}&to=${encodeURIComponent(toId)}`,
      );
      const body = await response.json();
      if (!response.ok) {
        setError({ message: body.error, hint: body.hint });
        setResult(null);
        return;
      }
      setResult(body);
    } catch {
      setError({ message: 'Could not reach the server.', hint: 'Check that the app is still running.' });
      setResult(null);
    } finally {
      setLoading(false);
    }
  };

  const label = (person: Person) =>
    `${person.name} · ${person.id}${person.status === 'FLAGGED' ? ' · flagged' : ''}`;

  const rootId = result?.nodes.find((n) => n.ref === fromId)?.id;

  return (
    <div className="stack">
      <section className="card">
        <div className="card-body">
          <div className="toolbar" style={{ marginBottom: 0 }}>
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="from">From</label>
              <select id="from" value={fromId} onChange={(e) => setFromId(e.target.value)}>
                {people.map((person) => (
                  <option key={person.id} value={person.id}>
                    {label(person)}
                  </option>
                ))}
              </select>
            </div>

            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="to">To</label>
              <select id="to" value={toId} onChange={(e) => setToId(e.target.value)}>
                {people.map((person) => (
                  <option key={person.id} value={person.id}>
                    {label(person)}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              className="btn btn-primary"
              onClick={run}
              disabled={loading || !fromId || !toId || fromId === toId}
            >
              {loading ? 'Searching…' : 'Find connection'}
            </button>

            <button
              type="button"
              className="btn"
              onClick={() => {
                setFromId(toId);
                setToId(fromId);
              }}
              disabled={loading}
            >
              Swap
            </button>
          </div>
        </div>
      </section>

      <section className="card">
        <header className="card-head">
          <div>
            <h2>Result</h2>
            <p>
              {loading
                ? 'Searching up to 8 hops in both directions…'
                : result?.found
                  ? `Connected in ${result.hops} hop${result.hops === 1 ? '' : 's'}`
                  : 'Pick two customers and run the search.'}
            </p>
          </div>
          {result?.found ? (
            <span className="badge badge-accent num">{result.hops} hops</span>
          ) : null}
        </header>

        {error ? (
          <div className="card-body">
            <ErrorState message={error.message} hint={error.hint} />
          </div>
        ) : loading ? (
          <div className="card-body">
            <div className="state">
              <InlineSpinner label="Traversing the graph…" />
            </div>
          </div>
        ) : !result ? (
          <div className="card-body">
            <EmptyState
              title="No search run yet"
              message="Choose two customers above. GraphGuard will find the shortest chain of relationships between them, whatever it is made of — a shared device, a common address, or a sequence of transfers."
            />
          </div>
        ) : !result.found ? (
          <div className="card-body">
            <EmptyState title="No connection found" message={result.reason ?? 'These customers are not connected.'} />
          </div>
        ) : (
          <>
            <div className="card-body" style={{ paddingBottom: 12 }}>
              <div className="callout">
                The link runs: <strong>{describePath(result.steps ?? [])}</strong>
              </div>
            </div>
            <GraphCanvas
              nodes={result.nodes}
              edges={result.edges}
              rootId={rootId}
              height={380}
              emptyTitle="Nothing to draw"
              emptyMessage="The path returned no drawable nodes."
            />
          </>
        )}
      </section>
    </div>
  );
}
