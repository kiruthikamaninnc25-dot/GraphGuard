import Link from 'next/link';
import { getStats, getTopRisk, detectRings } from '@/lib/queries';
import { safe } from '@/lib/safe';
import { compact, count, money, KIND_LABEL } from '@/lib/format';
import { Card, StatTile, RiskBadge, ErrorState, EmptyState, EntityChip } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default async function OverviewPage() {
  // The three panels are independent, so they are fetched together and each
  // renders its own failure state rather than taking the page down.
  const [stats, topRisk, rings] = await Promise.all([
    safe(() => getStats()),
    safe(() => getTopRisk(8)),
    safe(() => detectRings(3, 5)),
  ]);

  const ringMemberTotal = rings.ok
    ? rings.data.reduce((sum, r) => sum + r.size, 0)
    : 0;

  return (
    <main className="page">
      <header className="page-head">
        <div className="eyebrow">Financial crime · portfolio overview</div>
        <h1>Where the money and the identities overlap</h1>
        <p>
          GraphGuard holds a retail banking book as a graph: customers, the accounts they own, the
          money that moves between those accounts, and the devices, addresses, phones and IP
          addresses they touch. Fraud shows up as <em>shape</em> — rings that share a device, money
          that travels in a circle, deposits that stay just under a reporting threshold.
        </p>
      </header>

      {/* ---------------------------------------------------------------- */}
      {/* Portfolio statistics                                             */}
      {/* ---------------------------------------------------------------- */}

      {stats.ok && stats.data ? (
        <div className="grid grid-stats" style={{ marginBottom: 16 }}>
          <StatTile
            label="Customers"
            value={count(stats.data.customers)}
            foot={`${count(stats.data.accounts)} accounts`}
          />
          <StatTile
            label="Flagged"
            value={count(stats.data.flagged)}
            foot={`avg risk ${stats.data.avgRisk?.toFixed(1) ?? '—'}`}
            alert={stats.data.flagged > 0}
          />
          <StatTile
            label="Transactions"
            value={compact(stats.data.transactions)}
            foot={`${money(stats.data.volume)} moved`}
          />
          <StatTile
            label="Graph size"
            value={compact(stats.data.totalNodes)}
            foot={`${compact(stats.data.totalRelationships)} relationships`}
          />
        </div>
      ) : stats.ok ? (
        <Card>
          <EmptyState
            title="The graph is empty"
            message="No nodes were found. Run the seed script to load the demo dataset."
            action={<code className="mono">npm run seed</code>}
          />
        </Card>
      ) : (
        <div style={{ marginBottom: 16 }}>
          <ErrorState title="Portfolio statistics unavailable" message={stats.message} hint={stats.hint} />
        </div>
      )}

      <div className="grid grid-2">
        {/* -------------------------------------------------------------- */}
        {/* Highest risk customers                                         */}
        {/* -------------------------------------------------------------- */}

        <Card
          title="Highest-risk customers"
          subtitle="Ranked by risk score, then by how many other customers they share an identifier with."
          flush
          actions={
            <Link href="/customers" className="link">
              All customers →
            </Link>
          }
        >
          {!topRisk.ok ? (
            <ErrorState message={topRisk.message} hint={topRisk.hint} />
          ) : topRisk.data.length === 0 ? (
            <EmptyState title="No customers yet" message="Seed the database to populate this table." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Risk</th>
                    <th className="right">Accounts</th>
                    <th className="right">Linked people</th>
                  </tr>
                </thead>
                <tbody>
                  {topRisk.data.map((customer) => (
                    <tr key={customer.id}>
                      <td>
                        <Link href={`/customers/${customer.id}`} className="cell-primary link">
                          {customer.name}
                        </Link>
                        <div className="cell-sub mono">{customer.id} · {customer.country}</div>
                      </td>
                      <td>
                        <RiskBadge score={customer.riskScore} status={customer.status} />
                      </td>
                      <td className="right num">{customer.accounts}</td>
                      <td className="right num">{customer.linkedPeers}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {/* -------------------------------------------------------------- */}
        {/* Ring preview                                                   */}
        {/* -------------------------------------------------------------- */}

        <Card
          title="Identity clusters"
          subtitle="Identifiers that three or more unrelated customers have in common."
          flush
          actions={
            <Link href="/rings" className="link">
              Investigate →
            </Link>
          }
        >
          {!rings.ok ? (
            <ErrorState message={rings.message} hint={rings.hint} />
          ) : rings.data.length === 0 ? (
            <EmptyState
              title="No clusters found"
              message="No single device, address, phone or IP is shared by three or more customers."
            />
          ) : (
            <>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Shared identifier</th>
                      <th className="right">Members</th>
                      <th className="right">Avg risk</th>
                      <th className="right">Flagged</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rings.data.map((ring) => (
                      <tr key={`${ring.sharedKind}-${ring.sharedValue}`}>
                        <td>
                          <EntityChip kind={ring.sharedKind} value={ring.sharedValue} />
                          <div className="cell-sub">{KIND_LABEL[ring.sharedKind] ?? ring.sharedKind}</div>
                        </td>
                        <td className="right num cell-primary">{ring.size}</td>
                        <td className="right num">{ring.avgRisk.toFixed(0)}</td>
                        <td className="right num">{ring.flaggedMembers}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ padding: '12px 18px', borderTop: '1px solid var(--border)' }}>
                <div className="callout">
                  <strong>{ringMemberTotal} customers</strong> appear in the clusters above. Unrelated
                  people do not normally share a device fingerprint or a residential address — each
                  cluster is a candidate ring.
                </div>
              </div>
            </>
          )}
        </Card>
      </div>

      {/* ---------------------------------------------------------------- */}
      {/* Signposting                                                      */}
      {/* ---------------------------------------------------------------- */}

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <Card title="What to look at next">
          <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--text-muted)', lineHeight: 1.9 }}>
            <li>
              <Link href="/rings" className="link">Identity rings</Link> — customers who share a
              device, home address, phone or IP.
            </li>
            <li>
              <Link href="/flows" className="link">Suspicious flows</Link> — money that returns to
              where it started, layering chains, and deposits kept under the reporting threshold.
            </li>
            <li>
              <Link href="/paths" className="link">Connection finder</Link> — the shortest chain of
              relationships linking any two customers.
            </li>
            <li>
              <Link href="/model" className="link">Data model</Link> — the labels, relationships and
              Cypher behind every screen.
            </li>
          </ul>
        </Card>

        <Card title="Why this is a graph problem">
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>
            Every question on these pages is about the <em>shape</em> of connections rather than the
            contents of rows. &ldquo;Who else used this device?&rdquo; is a two-hop traversal.
            &ldquo;Did this money come back?&rdquo; is a cycle of unknown length. &ldquo;How are
            these two people related?&rdquo; is a shortest path over a mixture of relationship
            types. In a relational schema each of those is a different, worsening join problem; here
            they are all the same primitive.
          </p>
        </Card>
      </div>
    </main>
  );
}
