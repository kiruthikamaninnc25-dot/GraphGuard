/**
 * Small presentational primitives shared across pages.
 *
 * These are plain server-renderable components — no state, no effects — so
 * they can be used from both Server and Client Components.
 */

import type { ReactNode } from 'react';
import { riskTier, RISK_COLOUR, entityColour, KIND_LABEL } from '@/lib/format';

/* -------------------------------------------------------------------------- */

export function StatTile({
  label,
  value,
  foot,
  alert = false,
}: {
  label: string;
  value: ReactNode;
  foot?: ReactNode;
  alert?: boolean;
}) {
  return (
    <div className={alert ? 'stat is-alert' : 'stat'}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {foot ? <div className="stat-foot">{foot}</div> : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

export function RiskBadge({ score, status }: { score: number; status?: string }) {
  const tier = riskTier(score);
  const flagged = status === 'FLAGGED';
  return (
    <span className="meter">
      <span className="meter-track" aria-hidden>
        <span
          className="meter-fill"
          style={{ width: `${Math.min(100, Math.max(3, score))}%`, background: RISK_COLOUR[tier] }}
        />
      </span>
      <span className={`badge badge-${tier} num`}>
        {score.toFixed(0)}
        {flagged ? ' · flagged' : ''}
      </span>
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    FLAGGED: 'badge-critical',
    ACTIVE: 'badge-neutral',
    OPEN: 'badge-neutral',
    CLOSED: 'badge-neutral',
  };
  return <span className={`badge ${map[status] ?? 'badge-neutral'}`}>{status.toLowerCase()}</span>;
}

export function EntityChip({ kind, value }: { kind: string; value: string }) {
  return (
    <span className="chip" title={`${KIND_LABEL[kind] ?? kind}: ${value}`}>
      <span className="swatch" style={{ background: entityColour(kind) }} />
      <span className="mono">{value}</span>
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* States                                                                     */
/* -------------------------------------------------------------------------- */

export function EmptyState({
  title,
  message,
  action,
}: {
  title: string;
  message: string;
  action?: ReactNode;
}) {
  return (
    <div className="state">
      <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" strokeLinecap="round" />
      </svg>
      <h3>{title}</h3>
      <p>{message}</p>
      {action}
    </div>
  );
}

/**
 * Rendered whenever a query could not be answered. `hint` is the actionable
 * half — for an unreachable database it tells the reader exactly what to check.
 */
export function ErrorState({
  title = 'Could not load this view',
  message,
  hint,
  action,
}: {
  title?: string;
  message: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="state state-error">
      <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M12 3 2.5 20h19L12 3Z" strokeLinejoin="round" />
        <path d="M12 10v4" strokeLinecap="round" />
        <circle cx="12" cy="17" r="0.8" fill="currentColor" stroke="none" />
      </svg>
      <h3>{title}</h3>
      <p>{message}</p>
      {hint ? <p style={{ color: 'var(--text-dim)' }}>{hint}</p> : null}
      {action}
    </div>
  );
}

export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div style={{ padding: '8px 0' }} aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="skeleton skeleton-row"
          style={{ width: `${92 - (i % 4) * 11}%`, opacity: 1 - i * 0.08 }}
        />
      ))}
    </div>
  );
}

export function InlineSpinner({ label }: { label?: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--text-dim)' }}>
      <span className="spinner" />
      {label}
    </span>
  );
}

/* -------------------------------------------------------------------------- */

export function Card({
  title,
  subtitle,
  actions,
  children,
  flush = false,
}: {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  flush?: boolean;
}) {
  return (
    <section className="card">
      {title ? (
        <header className="card-head">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          {actions}
        </header>
      ) : null}
      <div className={flush ? 'card-body flush' : 'card-body'}>{children}</div>
    </section>
  );
}
