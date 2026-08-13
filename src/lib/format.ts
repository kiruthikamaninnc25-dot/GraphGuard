/** Presentation helpers shared by server and client components. */

const EUR = new Intl.NumberFormat('en-IE', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 0,
});

const EUR_PRECISE = new Intl.NumberFormat('en-IE', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const NUM = new Intl.NumberFormat('en-IE');

export const money = (n: number | null | undefined) => (typeof n === 'number' ? EUR.format(n) : '—');
export const moneyPrecise = (n: number | null | undefined) =>
  typeof n === 'number' ? EUR_PRECISE.format(n) : '—';
export const count = (n: number | null | undefined) => (typeof n === 'number' ? NUM.format(n) : '—');

/** Compact form for stat tiles: 1.2M, 48.3k, 912. */
export function compact(n: number | null | undefined): string {
  if (typeof n !== 'number') return '—';
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${Math.round(n / 1000)}k`;
  if (abs >= 1_000) return `${(n / 1000).toFixed(1)}k`;
  return NUM.format(Math.round(n));
}

export const percent = (n: number | null | undefined, dp = 0) =>
  typeof n === 'number' ? `${(n * 100).toFixed(dp)}%` : '—';

/** ISO date or datetime → "12 Mar 2026". */
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export type RiskTier = 'low' | 'mid' | 'high' | 'critical';

export function riskTier(score: number | null | undefined): RiskTier {
  const s = score ?? 0;
  if (s >= 80) return 'critical';
  if (s >= 60) return 'high';
  if (s >= 35) return 'mid';
  return 'low';
}

export const RISK_COLOUR: Record<RiskTier, string> = {
  low: 'var(--risk-low)',
  mid: 'var(--risk-mid)',
  high: 'var(--risk-high)',
  critical: 'var(--risk-critical)',
};

/** Human wording for a relationship type, for tooltips and path narration. */
export const REL_LABEL: Record<string, string> = {
  OWNS: 'owns',
  USED_DEVICE: 'used the same device',
  LOGGED_IN_FROM: 'logged in from',
  LIVES_AT: 'lives at',
  HAS_PHONE: 'registered phone',
  SENT: 'sent',
  RECEIVED_BY: 'received by',
  AT_MERCHANT: 'paid merchant',
};

/** Colour assigned to each node label, mirroring the CSS custom properties. */
export const ENTITY_COLOUR: Record<string, string> = {
  Customer: 'var(--entity-customer)',
  Account: 'var(--entity-account)',
  Transaction: 'var(--entity-transaction)',
  Device: 'var(--entity-device)',
  IpAddress: 'var(--entity-ip)',
  Address: 'var(--entity-address)',
  PhoneNumber: 'var(--entity-phone)',
  Merchant: 'var(--entity-merchant)',
};

export const entityColour = (kind: string) => ENTITY_COLOUR[kind] ?? 'var(--text-dim)';

/** Friendlier names for identifier labels used in ring cards. */
export const KIND_LABEL: Record<string, string> = {
  Device: 'Device',
  IpAddress: 'IP address',
  Address: 'Home address',
  PhoneNumber: 'Phone number',
  Customer: 'Customer',
  Account: 'Account',
  Transaction: 'Transaction',
  Merchant: 'Merchant',
};
