import { Card } from '@/components/ui';
import { entityColour } from '@/lib/format';

export const metadata = {
  title: 'Data model — GraphGuard',
};

const LABELS = [
  { name: 'Customer', props: 'id, name, email, country, occupation, riskScore, status, joinedAt', note: 'A person on the book.' },
  { name: 'Account', props: 'id, iban, type, status, balance, openedAt', note: 'Owned by exactly one customer.' },
  { name: 'Transaction', props: 'id, amount, currency, channel, timestamp', note: 'A node, not an edge — see the note below.' },
  { name: 'Device', props: 'id, label, type, os', note: 'A handset or machine fingerprint.' },
  { name: 'IpAddress', props: 'id, label, city, country', note: 'Login origin.' },
  { name: 'Address', props: 'id, label, city, country, postcode', note: 'Residential address on file.' },
  { name: 'PhoneNumber', props: 'id, label', note: 'Registered number.' },
  { name: 'Merchant', props: 'id, label, category, highRisk', note: 'Counterparty for card and transfer payments.' },
];

const RELATIONSHIPS = [
  { type: 'OWNS', from: 'Customer', to: 'Account', props: '—' },
  { type: 'SENT', from: 'Account', to: 'Transaction', props: '—' },
  { type: 'RECEIVED_BY', from: 'Transaction', to: 'Account', props: '—' },
  { type: 'AT_MERCHANT', from: 'Transaction', to: 'Merchant', props: '—' },
  { type: 'USED_DEVICE', from: 'Customer', to: 'Device', props: 'sessions, firstSeen, lastSeen' },
  { type: 'LOGGED_IN_FROM', from: 'Customer', to: 'IpAddress', props: 'sessions' },
  { type: 'LIVES_AT', from: 'Customer', to: 'Address', props: 'since' },
  { type: 'HAS_PHONE', from: 'Customer', to: 'PhoneNumber', props: 'verified' },
];

const QUERIES = [
  {
    id: 'Q4',
    title: 'Shared-identity peers',
    where: 'Customer page · “People who share an identifier”',
    why: 'Two hops out through an identifier and back to another customer. Relationally this is four separate join paths that have to be UNIONed and re-aggregated.',
    cypher: `MATCH (me:Customer {id: $customerId})
      -[r1:USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]->(shared)
MATCH (shared)<-[r2:USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]-(peer:Customer)
WHERE peer.id <> me.id AND type(r2) = type(r1)
WITH peer, collect(DISTINCT {kind: labels(shared)[0], value: shared.label}) AS sharedWith
RETURN peer.id AS id, peer.name AS name, sharedWith, size(sharedWith) AS strength
ORDER BY strength DESC, peer.riskScore DESC
LIMIT $limit`,
  },
  {
    id: 'Q6',
    title: 'Circular money flow',
    where: 'Suspicious flows · “Circular money flows”',
    why: 'A variable-length path that ends where it began. The number of joins depends on the cycle length, which is unknown up front — in SQL this becomes a recursive CTE with manual visited-set bookkeeping.',
    cypher: `MATCH (c:Customer)-[:OWNS]->(start:Account)
WHERE c.riskScore >= $minRisk
WITH start ORDER BY start.id LIMIT $seedAccounts
MATCH cycle = (start)-[:SENT|RECEIVED_BY*4..8]->(start)
WITH cycle, [n IN nodes(cycle) WHERE n:Transaction] AS txns,
     [n IN nodes(cycle) WHERE n:Account | n.iban] AS accounts
WHERE size(txns) >= 2
RETURN cycle AS path, size(txns) AS hops,
       reduce(s = 0.0, t IN txns | s + t.amount) AS totalAmount, accounts
ORDER BY totalAmount DESC
LIMIT $limit`,
  },
  {
    id: 'Q7',
    title: 'Layering chain',
    where: 'Suspicious flows · “Layering chains”',
    why: 'Six relationships deep, and every predicate compares a transaction to the previous one in the chain — temporal ordering plus a proportional amount test.',
    cypher: `MATCH (a1:Account)-[:SENT]->(t1:Transaction)-[:RECEIVED_BY]->(a2:Account)
WHERE t1.amount >= $minAmount
MATCH (a2)-[:SENT]->(t2:Transaction)-[:RECEIVED_BY]->(a3:Account)
WHERE t2.timestamp > t1.timestamp
  AND t2.timestamp <= t1.timestamp + duration({hours: $windowHours})
  AND t2.amount >= t1.amount * $retention
MATCH (a3)-[:SENT]->(t3:Transaction)-[:RECEIVED_BY]->(a4:Account)
WHERE t3.timestamp > t2.timestamp
  AND t3.timestamp <= t2.timestamp + duration({hours: $windowHours})
  AND t3.amount >= t2.amount * $retention
  AND a1 <> a3 AND a2 <> a4 AND a1 <> a4
RETURN a1.iban AS origin, a2.iban AS hop1, a3.iban AS hop2, a4.iban AS destination,
       [t1.amount, t2.amount, t3.amount] AS amounts,
       t3.amount / t1.amount AS retained
ORDER BY t1.amount DESC
LIMIT $limit`,
  },
  {
    id: 'Q9',
    title: 'Shortest path between two customers',
    where: 'Connection finder',
    why: 'Neither the length nor the kind of link is known in advance. There is no reasonable relational equivalent.',
    cypher: `MATCH (a:Customer {id: $fromId}), (b:Customer {id: $toId})
MATCH path = shortestPath(
  (a)-[:OWNS|USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE|SENT|RECEIVED_BY*..8]-(b)
)
RETURN path`,
  },
  {
    id: 'Q5',
    title: 'Ring detection',
    where: 'Identity rings',
    why: 'Group by the identifier rather than by the customer: any identifier node with three or more customers pointing at it is a candidate ring.',
    cypher: `MATCH (shared)<-[:USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]-(c:Customer)
WHERE shared:Device OR shared:IpAddress OR shared:Address OR shared:PhoneNumber
WITH shared, collect(DISTINCT c) AS members
WHERE size(members) >= $minMembers
RETURN labels(shared)[0] AS sharedKind, shared.label AS sharedValue,
       size(members) AS size,
       reduce(s = 0.0, m IN members | s + m.riskScore) / size(members) AS avgRisk
ORDER BY size DESC, avgRisk DESC
LIMIT $limit`,
  },
];

/** Node box in the schema diagram. */
function SchemaNode({ x, y, label, w = 118 }: { x: number; y: number; label: string; w?: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect
        x={-w / 2}
        y={-16}
        width={w}
        height={32}
        rx={8}
        fill="var(--surface-3)"
        stroke={entityColour(label)}
        strokeWidth={1.4}
      />
      <circle cx={-w / 2 + 14} cy={0} r={4} fill={entityColour(label)} />
      <text x={-w / 2 + 25} y={4} fontSize={11.5} fill="var(--text)">
        {label}
      </text>
    </g>
  );
}

function Edge({
  d,
  label,
  labelX,
  labelY,
}: {
  d: string;
  label: string;
  labelX: number;
  labelY: number;
}) {
  return (
    <g>
      <path d={d} fill="none" stroke="var(--border-strong)" strokeWidth={1.2} markerEnd="url(#arrow)" />
      <text x={labelX} y={labelY} fontSize={9.5} fill="var(--text-dim)" textAnchor="middle">
        {label}
      </text>
    </g>
  );
}

export default function ModelPage() {
  return (
    <main className="page">
      <header className="page-head">
        <div className="eyebrow">Reference</div>
        <h1>Data model</h1>
        <p>
          Eight labels, eight relationship types. Every screen in the application is one of the
          queries below run against this shape.
        </p>
      </header>

      <div className="stack">
        {/* -------------------------------------------------------------- */}
        {/* Diagram                                                        */}
        {/* -------------------------------------------------------------- */}

        <Card title="Schema" subtitle="Arrows point in the direction the relationship is stored.">
          <div style={{ overflowX: 'auto' }}>
            <svg viewBox="0 0 760 380" style={{ width: '100%', minWidth: 640, height: 'auto' }} role="img" aria-label="Graph schema diagram">
              <defs>
                <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--border-strong)" />
                </marker>
              </defs>

              {/* Identity side */}
              <SchemaNode x={110} y={40} label="Device" />
              <SchemaNode x={110} y={110} label="IpAddress" />
              <SchemaNode x={110} y={250} label="Address" />
              <SchemaNode x={110} y={320} label="PhoneNumber" w={132} />

              {/* Core */}
              <SchemaNode x={360} y={180} label="Customer" />
              <SchemaNode x={560} y={180} label="Account" />
              <SchemaNode x={560} y={60} label="Transaction" />
              <SchemaNode x={560} y={320} label="Merchant" />

              {/* Customer → identifiers (drawn right-to-left) */}
              <Edge d="M 305 170 L 174 50" label="USED_DEVICE" labelX={238} labelY={100} />
              <Edge d="M 305 176 L 174 116" label="LOGGED_IN_FROM" labelX={244} labelY={139} />
              <Edge d="M 305 190 L 174 250" label="LIVES_AT" labelX={236} labelY={232} />
              <Edge d="M 305 196 L 178 314" label="HAS_PHONE" labelX={244} labelY={272} />

              {/* Customer → Account */}
              <Edge d="M 419 180 L 497 180" label="OWNS" labelX={458} labelY={172} />

              {/* Account → Transaction → Account */}
              <Edge d="M 545 164 L 528 78" label="SENT" labelX={510} labelY={122} />
              <Edge d="M 592 78 L 578 164" label="RECEIVED_BY" labelX={640} labelY={122} />

              {/* Transaction → Merchant */}
              <Edge d="M 625 66 L 700 66 L 700 314 L 625 314" label="AT_MERCHANT" labelX={700} labelY={190} />
            </svg>
          </div>

          <div className="callout" style={{ marginTop: 14 }}>
            <strong>Why Transaction is a node, not a relationship.</strong> A payment has its own
            identity — an amount, a channel, a timestamp, a merchant. Modelling it as a node lets a
            transaction connect to things other than the two accounts (the merchant, and later a
            device or an alert), and lets a laundering chain be expressed as one variable-length
            path. The cost is that one account-to-account move is two relationships, which is why the
            cycle query looks for paths of length 4 to 8.
          </div>
        </Card>

        {/* -------------------------------------------------------------- */}
        {/* Labels & relationships                                         */}
        {/* -------------------------------------------------------------- */}

        <div className="grid grid-2">
          <Card title="Node labels" flush>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Label</th>
                    <th>Properties</th>
                  </tr>
                </thead>
                <tbody>
                  {LABELS.map((label) => (
                    <tr key={label.name}>
                      <td>
                        <span className="chip">
                          <span className="swatch" style={{ background: entityColour(label.name) }} />
                          {label.name}
                        </span>
                        <div className="cell-sub" style={{ marginTop: 4 }}>{label.note}</div>
                      </td>
                      <td className="cell-sub mono">{label.props}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="Relationship types" flush>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Direction</th>
                    <th>Properties</th>
                  </tr>
                </thead>
                <tbody>
                  {RELATIONSHIPS.map((rel) => (
                    <tr key={rel.type}>
                      <td className="cell-primary mono">{rel.type}</td>
                      <td className="cell-sub">
                        {rel.from} → {rel.to}
                      </td>
                      <td className="cell-sub mono">{rel.props}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>

        {/* -------------------------------------------------------------- */}
        {/* Queries                                                        */}
        {/* -------------------------------------------------------------- */}

        <Card
          title="The queries behind each screen"
          subtitle="Every value is a $parameter sent separately from the query text — no Cypher is built by concatenation."
        >
          <div className="stack">
            {QUERIES.map((query) => (
              <div key={query.id}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                  <span className="badge badge-accent">{query.id}</span>
                  <h3 style={{ fontSize: 14 }}>{query.title}</h3>
                  <span className="cell-sub">{query.where}</span>
                </div>
                <p style={{ color: 'var(--text-muted)', margin: '6px 0 8px', maxWidth: '78ch' }}>{query.why}</p>
                <pre
                  className="mono"
                  style={{
                    margin: 0,
                    padding: '12px 14px',
                    background: 'var(--surface-2)',
                    border: '1px solid var(--border)',
                    borderRadius: 'var(--radius-sm)',
                    overflowX: 'auto',
                    fontSize: 12,
                    lineHeight: 1.6,
                    color: 'var(--text-muted)',
                  }}
                >
                  {query.cypher}
                </pre>
                <div className="divider" />
              </div>
            ))}
          </div>
        </Card>
      </div>
    </main>
  );
}
