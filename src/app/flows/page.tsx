import { findMoneyCycles, findMuleChains, findStructuring } from '@/lib/queries';
import { safe } from '@/lib/safe';
import { mergePaths } from '@/lib/graph';
import { money, moneyPrecise, percent, shortDate } from '@/lib/format';
import { Card, EmptyState, ErrorState, RiskBadge } from '@/components/ui';
import CycleViewer, { type CycleView } from '@/components/CycleViewer';

export const dynamic = 'force-dynamic';

export default async function FlowsPage() {
  const [cycles, chains, structuring] = await Promise.all([
    safe(() => findMoneyCycles(50, 60, 12)),
    safe(() => findMuleChains(5_000, 72, 0.7, 20)),
    safe(() => findStructuring(9_500, 6, 20)),
  ]);

  // A cycle arrives as two paths — the outward walk and the hop that closes it.
  // Merging both gives the viewer one closed loop.
  const cycleViews: CycleView[] = cycles.ok
    ? cycles.data.map((row) => ({
        hops: row.hops,
        totalAmount: row.totalAmount,
        accounts: row.accounts,
        graph: mergePaths([{ path: row.path }, { path: row.closingPath }]),
      }))
    : [];

  return (
    <main className="page">
      <header className="page-head">
        <div className="eyebrow">Money movement</div>
        <h1>Suspicious flows</h1>
        <p>
          Three laundering shapes, each found by describing the shape itself rather than by
          filtering rows: money that returns to where it started, money passed quickly down a chain
          of accounts, and deposits deliberately kept under the reporting threshold.
        </p>
      </header>

      <div className="stack">
        {/* -------------------------------------------------------------- */}
        {/* Circular flows                                                 */}
        {/* -------------------------------------------------------------- */}

        <Card
          title="Circular money flows"
          subtitle="Funds that leave an account and return to it after passing through others. The cycle length is not known in advance."
          flush
        >
          {!cycles.ok ? (
            <ErrorState message={cycles.message} hint={cycles.hint} />
          ) : (
            <CycleViewer cycles={cycleViews} />
          )}
        </Card>

        {/* -------------------------------------------------------------- */}
        {/* Layering chains                                                */}
        {/* -------------------------------------------------------------- */}

        <Card
          title="Layering chains"
          subtitle="A large sum moved through three accounts inside 72 hours, each hop keeping at least 70% of the previous amount."
          flush
        >
          {!chains.ok ? (
            <ErrorState message={chains.message} hint={chains.hint} />
          ) : chains.data.length === 0 ? (
            <EmptyState
              title="No layering chains found"
              message="No sequence of three transfers matched the amount, timing and retention thresholds."
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Chain</th>
                    <th className="right">Entered</th>
                    <th className="right">Arrived</th>
                    <th className="right">Retained</th>
                    <th className="right">Elapsed</th>
                    <th className="right">Started</th>
                  </tr>
                </thead>
                <tbody>
                  {chains.data.map((chain, i) => (
                    <tr key={`${chain.origin}-${chain.destination}-${i}`}>
                      <td>
                        <div className="flow">
                          <span className="flow-node">{chain.origin}</span>
                          <span className="flow-arrow">→</span>
                          <span className="flow-node">{chain.hop1}</span>
                          <span className="flow-arrow">→</span>
                          <span className="flow-node">{chain.hop2}</span>
                          <span className="flow-arrow">→</span>
                          <span className="flow-node">{chain.destination}</span>
                        </div>
                        <div className="cell-sub" style={{ marginTop: 4 }}>
                          {chain.originCustomer} → {chain.destinationCustomer}
                        </div>
                      </td>
                      <td className="right num cell-primary">{money(chain.amounts[0])}</td>
                      <td className="right num">{money(chain.amounts[2])}</td>
                      <td className="right num">{percent(chain.retained)}</td>
                      <td className="right num">{chain.elapsedHours}h</td>
                      <td className="right cell-sub">{shortDate(chain.startedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {/* -------------------------------------------------------------- */}
        {/* Structuring                                                    */}
        {/* -------------------------------------------------------------- */}

        <Card
          title="Structuring"
          subtitle="Accounts receiving six or more separate deposits, every one of them under €9,500."
          flush
        >
          {!structuring.ok ? (
            <ErrorState message={structuring.message} hint={structuring.hint} />
          ) : structuring.data.length === 0 ? (
            <EmptyState
              title="No structuring detected"
              message="No account received enough sub-threshold deposits to look deliberate."
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Account holder</th>
                    <th>Account</th>
                    <th className="right">Deposits</th>
                    <th className="right">Average</th>
                    <th className="right">Total</th>
                    <th className="right">Over</th>
                    <th>Risk</th>
                  </tr>
                </thead>
                <tbody>
                  {structuring.data.map((row, i) => (
                    <tr key={`${row.accountId}-${i}`}>
                      <td>
                        <a href={`/customers/${row.customerId}`} className="cell-primary link">
                          {row.customerName}
                        </a>
                        <div className="cell-sub mono">{row.customerId}</div>
                      </td>
                      <td className="mono cell-sub">{row.accountId}</td>
                      <td className="right num">{row.depositCount}</td>
                      <td className="right num">{moneyPrecise(row.avgDeposit)}</td>
                      <td className="right num cell-primary">{money(row.total)}</td>
                      <td className="right num cell-sub">{row.spanDays}d</td>
                      <td>
                        <RiskBadge score={row.riskScore} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </main>
  );
}
