'use client';

/**
 * Debounced customer search.
 *
 * Renders the server-supplied list until the analyst types, then swaps in
 * results from /api/search. Requests are debounced and each response carries
 * the term it was for, so a slow reply for an old term can never overwrite a
 * newer one.
 */

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { SearchHit } from '@/lib/queries';
import { RiskBadge, EmptyState, ErrorState, TableSkeleton } from './ui';

interface Props {
  initial: SearchHit[];
}

type Phase = 'idle' | 'loading' | 'ready' | 'error';

export default function CustomerSearch({ initial }: Props) {
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<SearchHit[]>(initial);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<{ message: string; hint?: string } | null>(null);
  const latestTerm = useRef('');

  useEffect(() => {
    const trimmed = term.trim();
    latestTerm.current = trimmed;

    if (trimmed.length === 0) {
      setResults(initial);
      setPhase('idle');
      setError(null);
      return;
    }

    setPhase('loading');
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}&limit=40`, {
          signal: controller.signal,
        });
        const body = await response.json();

        // Ignore anything that is no longer the current term.
        if (latestTerm.current !== trimmed) return;

        if (!response.ok) {
          setError({ message: body.error ?? 'Search failed.', hint: body.hint });
          setPhase('error');
          return;
        }
        setResults(body.results ?? []);
        setError(null);
        setPhase('ready');
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setError({ message: 'Could not reach the search endpoint.', hint: 'Is the server running?' });
        setPhase('error');
      }
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term, initial]);

  return (
    <div className="stack">
      <div className="toolbar" style={{ marginBottom: 0 }}>
        <div className="field" style={{ flex: 1, minWidth: 260 }}>
          <label htmlFor="customer-search">Search the customer book</label>
          <input
            id="customer-search"
            type="search"
            value={term}
            placeholder="Name, email or customer id…"
            onChange={(event) => setTerm(event.target.value)}
            autoComplete="off"
          />
        </div>
        {term.trim() ? (
          <button type="button" className="btn" onClick={() => setTerm('')}>
            Clear
          </button>
        ) : null}
      </div>

      <section className="card">
        <header className="card-head">
          <div>
            <h2>{term.trim() ? `Results for “${term.trim()}”` : 'Highest-risk customers'}</h2>
            <p>
              {phase === 'loading'
                ? 'Searching…'
                : `${results.length} customer${results.length === 1 ? '' : 's'}`}
            </p>
          </div>
        </header>

        <div className="card-body flush">
          {phase === 'loading' && results.length === 0 ? (
            <TableSkeleton rows={6} />
          ) : phase === 'error' && error ? (
            <ErrorState message={error.message} hint={error.hint} />
          ) : results.length === 0 ? (
            <EmptyState
              title="No customers match that search"
              message="Try part of a name, an email address, or a customer id such as cus-0042."
            />
          ) : (
            <div className="table-wrap" style={{ opacity: phase === 'loading' ? 0.55 : 1, transition: 'opacity 120ms' }}>
              <table>
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Email</th>
                    <th>Risk</th>
                    <th className="right">Accounts</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {results.map((customer) => (
                    <tr key={customer.id}>
                      <td>
                        <div className="cell-primary">{customer.name}</div>
                        <div className="cell-sub mono">{customer.id} · {customer.country}</div>
                      </td>
                      <td className="cell-sub mono">{customer.email}</td>
                      <td>
                        <RiskBadge score={customer.riskScore} status={customer.status} />
                      </td>
                      <td className="right num">{customer.accounts}</td>
                      <td className="right">
                        <Link href={`/customers/${customer.id}`} className="link">
                          Open →
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
