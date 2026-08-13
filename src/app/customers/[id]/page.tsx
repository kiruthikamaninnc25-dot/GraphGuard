import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getCustomerProfile, getSharedIdentityPeers } from '@/lib/queries';
import { safe } from '@/lib/safe';
import { money, count, shortDate, KIND_LABEL } from '@/lib/format';
import {
  Card,
  StatTile,
  RiskBadge,
  StatusBadge,
  EntityChip,
  EmptyState,
  ErrorState,
} from '@/components/ui';
import NeighbourhoodPanel from '@/components/NeighbourhoodPanel';

export const dynamic = 'force-dynamic';

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const [profile, peers] = await Promise.all([
    safe(() => getCustomerProfile(id)),
    safe(() => getSharedIdentityPeers(id, 30)),
  ]);

  if (!profile.ok) {
    return (
      <main className="page">
        <ErrorState title="Customer file unavailable" message={profile.message} hint={profile.hint} />
      </main>
    );
  }

  if (!profile.data) notFound();

  const { customer, accounts, identifiers, sentCount, sentTotal, receivedCount, receivedTotal } =
    profile.data;

  const net = receivedTotal - sentTotal;

  return (
    <main className="page">
      <header className="page-head">
        <div className="eyebrow">
          <Link href="/customers" className="link">
            Customers
          </Link>{' '}
          / {customer.id}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <h1>{customer.name}</h1>
          <RiskBadge score={customer.riskScore} status={customer.status} />
          <StatusBadge status={customer.status} />
        </div>
        <p>
          {customer.occupation} · {customer.country} · customer since {shortDate(customer.joinedAt)}
          {' · '}
          <span className="mono">{customer.email}</span>
        </p>
      </header>

      <div className="grid grid-stats" style={{ marginBottom: 16 }}>
        <StatTile label="Accounts" value={accounts.length} foot={accounts.map((a) => a.type).join(', ') || '—'} />
        <StatTile label="Sent" value={money(sentTotal)} foot={`${count(sentCount)} transactions`} />
        <StatTile label="Received" value={money(receivedTotal)} foot={`${count(receivedCount)} transactions`} />
        <StatTile
          label="Net position"
          value={money(net)}
          foot={net >= 0 ? 'net inflow' : 'net outflow'}
          alert={Math.abs(net) > 50_000}
        />
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* Neighbourhood graph                                                */}
      {/* ------------------------------------------------------------------ */}

      <div style={{ marginBottom: 16 }}>
        <NeighbourhoodPanel customerId={customer.id} />
      </div>

      <div className="grid grid-2">
        {/* ---------------------------------------------------------------- */}
        {/* Shared identity peers — the 2-hop query                           */}
        {/* ---------------------------------------------------------------- */}

        <Card
          title="People who share an identifier"
          subtitle="Two hops out and back through a device, IP address, home address or phone number."
          flush
        >
          {!peers.ok ? (
            <ErrorState message={peers.message} hint={peers.hint} />
          ) : peers.data.length === 0 ? (
            <EmptyState
              title="No shared identifiers"
              message="Nobody else in the book uses this customer's device, address, phone or IP. That is the normal, healthy case."
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Shared</th>
                    <th>Risk</th>
                  </tr>
                </thead>
                <tbody>
                  {peers.data.map((peer) => (
                    <tr key={peer.id}>
                      <td>
                        <Link href={`/customers/${peer.id}`} className="cell-primary link">
                          {peer.name}
                        </Link>
                        <div className="cell-sub mono">{peer.id}</div>
                      </td>
                      <td>
                        <div className="chips">
                          {peer.sharedWith.map((s) => (
                            <EntityChip key={`${s.kind}-${s.value}`} kind={s.kind} value={s.value} />
                          ))}
                        </div>
                      </td>
                      <td>
                        <RiskBadge score={peer.riskScore} status={peer.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <div className="stack">
          {/* -------------------------------------------------------------- */}
          {/* Accounts                                                       */}
          {/* -------------------------------------------------------------- */}

          <Card title="Accounts" flush>
            {accounts.length === 0 ? (
              <EmptyState title="No accounts" message="This customer holds no accounts." />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>IBAN</th>
                      <th>Type</th>
                      <th className="right">Balance</th>
                      <th className="right">Opened</th>
                    </tr>
                  </thead>
                  <tbody>
                    {accounts.map((account) => (
                      <tr key={account.id}>
                        <td className="mono">{account.iban}</td>
                        <td>
                          <span className="badge badge-neutral">{account.type.toLowerCase()}</span>
                        </td>
                        <td className="right num">{money(account.balance)}</td>
                        <td className="right cell-sub">{shortDate(account.openedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* -------------------------------------------------------------- */}
          {/* Identifiers                                                    */}
          {/* -------------------------------------------------------------- */}

          <Card title="Identifiers" subtitle="Everything this customer is linked to besides money.">
            {identifiers.length === 0 ? (
              <EmptyState title="No identifiers" message="No device, address, phone or IP is recorded." />
            ) : (
              <dl className="kv">
                {['Device', 'IpAddress', 'Address', 'PhoneNumber'].map((kind) => {
                  const items = identifiers.filter((i) => i.kind === kind);
                  if (items.length === 0) return null;
                  return (
                    <div key={kind} style={{ display: 'contents' }}>
                      <dt>{KIND_LABEL[kind] ?? kind}</dt>
                      <dd>
                        <div className="chips">
                          {items.map((item) => (
                            <EntityChip key={item.value} kind={item.kind} value={item.value} />
                          ))}
                        </div>
                      </dd>
                    </div>
                  );
                })}
              </dl>
            )}
          </Card>
        </div>
      </div>
    </main>
  );
}
