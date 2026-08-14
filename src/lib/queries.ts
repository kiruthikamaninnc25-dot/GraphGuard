/**
 * Every Cypher statement in the application lives in this file.
 *
 * Two rules hold throughout:
 *   1. Query text is a module-level constant. Nothing is ever concatenated,
 *      interpolated or templated from user input.
 *   2. All runtime values travel as `$parameters`, which the Bolt driver sends
 *      alongside (not inside) the query — so injection is structurally
 *      impossible and CognoDB can reuse the execution plan.
 *
 * Cypher has one genuine exception to rule 1: the bounds of a variable-length
 * pattern (`*1..3`) cannot be parameterised. Where depth is user-selectable we
 * therefore keep one static constant per depth and pick between them by key
 * (see `NEIGHBOURHOOD_BY_DEPTH`). Still no concatenation — just a lookup.
 */

import { read, readOne, type GraphPath } from './db';

/* -------------------------------------------------------------------------- */
/* Shared shapes                                                              */
/* -------------------------------------------------------------------------- */

export interface Stats {
  totalNodes: number;
  totalRelationships: number;
  customers: number;
  flagged: number;
  avgRisk: number;
  accounts: number;
  transactions: number;
  volume: number;
}

export interface CustomerSummary {
  id: string;
  name: string;
  email: string;
  country: string;
  riskScore: number;
  status: string;
}

export interface SearchHit extends CustomerSummary {
  accounts: number;
}

export interface AccountRow {
  id: string;
  iban: string;
  type: string;
  status: string;
  balance: number;
  openedAt: string;
}

export interface IdentifierRow {
  kind: string;
  value: string;
  rel: string;
}

export interface CustomerProfile {
  customer: CustomerSummary & { joinedAt: string; occupation: string };
  accounts: AccountRow[];
  identifiers: IdentifierRow[];
  sentCount: number;
  sentTotal: number;
  receivedCount: number;
  receivedTotal: number;
}

export interface SharedIdentityPeer extends CustomerSummary {
  sharedWith: { kind: string; value: string }[];
  strength: number;
}

export interface RingRow {
  sharedKind: string;
  sharedValue: string;
  size: number;
  avgRisk: number;
  maxRisk: number;
  flaggedMembers: number;
  members: CustomerSummary[];
}

export interface CycleRow {
  /** The outward walk, from the origin account to the last account in the loop. */
  path: GraphPath;
  /** The single hop that closes the loop back to the origin. */
  closingPath: GraphPath;
  hops: number;
  totalAmount: number;
  accounts: string[];
}

export interface MuleChainRow {
  origin: string;
  originCustomer: string;
  hop1: string;
  hop2: string;
  destination: string;
  destinationCustomer: string;
  amounts: number[];
  retained: number;
  elapsedHours: number;
  startedAt: string;
}

export interface StructuringRow {
  customerId: string;
  customerName: string;
  accountId: string;
  depositCount: number;
  total: number;
  avgDeposit: number;
  spanDays: number;
  riskScore: number;
}

export interface RiskRow extends CustomerSummary {
  accounts: number;
  linkedPeers: number;
}

/* -------------------------------------------------------------------------- */
/* Q1 — Portfolio statistics (dashboard header)                               */
/* -------------------------------------------------------------------------- */

const STATS = `
MATCH (n)
WITH count(n) AS totalNodes
MATCH ()-[r]->()
WITH totalNodes, count(r) AS totalRelationships
MATCH (c:Customer)
WITH totalNodes, totalRelationships,
     count(c) AS customers,
     sum(CASE WHEN c.status = 'FLAGGED' THEN 1 ELSE 0 END) AS flagged,
     avg(c.riskScore) AS avgRisk
MATCH (a:Account)
WITH totalNodes, totalRelationships, customers, flagged, avgRisk, count(a) AS accounts
MATCH (t:Transaction)
RETURN totalNodes, totalRelationships, customers, flagged, avgRisk, accounts,
       count(t) AS transactions,
       sum(t.amount) AS volume
`;

export function getStats() {
  return readOne<Stats>(STATS);
}

/* -------------------------------------------------------------------------- */
/* Q2 — Search                                                                */
/* -------------------------------------------------------------------------- */

const SEARCH_CUSTOMERS = `
MATCH (c:Customer)
WHERE toLower(c.name) CONTAINS toLower($term)
   OR toLower(c.email) CONTAINS toLower($term)
   OR toLower(c.id) CONTAINS toLower($term)
OPTIONAL MATCH (c)-[:OWNS]->(a:Account)
RETURN c.id AS id, c.name AS name, c.email AS email, c.country AS country,
       c.riskScore AS riskScore, c.status AS status,
       count(a) AS accounts
ORDER BY c.riskScore DESC, c.name ASC
LIMIT $limit
`;

export function searchCustomers(term: string, limit = 25) {
  return read<SearchHit>(SEARCH_CUSTOMERS, { term, limit });
}

/* -------------------------------------------------------------------------- */
/* Q3 — Customer profile                                                      */
/* -------------------------------------------------------------------------- */

const CUSTOMER_PROFILE = `
MATCH (c:Customer {id: $customerId})

OPTIONAL MATCH (c)-[:OWNS]->(a:Account)
WITH c, [x IN collect(DISTINCT {
           id: a.id, iban: a.iban, type: a.type, status: a.status,
           balance: a.balance, openedAt: a.openedAt
         }) WHERE x.id IS NOT NULL] AS accounts

OPTIONAL MATCH (c)-[r:USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]->(x)
WITH c, accounts, [i IN collect(DISTINCT {
           kind: labels(x)[0], value: x.label, rel: type(r)
         }) WHERE i.value IS NOT NULL] AS identifiers

OPTIONAL MATCH (c)-[:OWNS]->(:Account)-[:SENT]->(outTx:Transaction)
WITH c, accounts, identifiers,
     count(outTx) AS sentCount, coalesce(sum(outTx.amount), 0.0) AS sentTotal

OPTIONAL MATCH (c)-[:OWNS]->(:Account)<-[:RECEIVED_BY]-(inTx:Transaction)
RETURN {
         id: c.id, name: c.name, email: c.email, country: c.country,
         riskScore: c.riskScore, status: c.status,
         joinedAt: c.joinedAt, occupation: c.occupation
       } AS customer,
       accounts, identifiers, sentCount, sentTotal,
       count(inTx) AS receivedCount,
       coalesce(sum(inTx.amount), 0.0) AS receivedTotal
`;

export function getCustomerProfile(customerId: string) {
  return readOne<CustomerProfile>(CUSTOMER_PROFILE, { customerId });
}

/* -------------------------------------------------------------------------- */
/* Q4 — Shared-identity peers  (MULTI-HOP: 2 hops)                            */
/* -------------------------------------------------------------------------- */

/**
 * "Which other customers touch the same physical device, IP, home address or
 * phone number as this one — and how many of those do they share?"
 *
 * Two hops out and back through a shared identifier node. In a relational
 * schema this is four separate join paths (device, ip, address, phone), each
 * needing its own self-join through its own junction table, then UNIONed and
 * re-aggregated. Here it is one pattern with an alternation of edge types.
 */
const SHARED_IDENTITY_PEERS = `
MATCH (me:Customer {id: $customerId})-[r1:USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]->(shared)
MATCH (shared)<-[r2:USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]-(peer:Customer)
WHERE peer.id <> me.id AND type(r2) = type(r1)
WITH peer,
     collect(DISTINCT {kind: labels(shared)[0], value: shared.label}) AS sharedWith
RETURN peer.id AS id, peer.name AS name, peer.email AS email,
       peer.country AS country, peer.riskScore AS riskScore, peer.status AS status,
       sharedWith, size(sharedWith) AS strength
ORDER BY strength DESC, riskScore DESC
LIMIT $limit
`;

export function getSharedIdentityPeers(customerId: string, limit = 30) {
  return read<SharedIdentityPeer>(SHARED_IDENTITY_PEERS, { customerId, limit });
}

/* -------------------------------------------------------------------------- */
/* Q5 — Ring detection across the whole graph                                 */
/* -------------------------------------------------------------------------- */

/**
 * Every identifier node that more than `$minMembers` distinct customers point
 * at. Each such node is the hub of a candidate fraud ring: unrelated people do
 * not normally share a device fingerprint or a residential address.
 */
const DETECT_RINGS = `
MATCH (shared)<-[:USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]-(c:Customer)
WHERE shared:Device OR shared:IpAddress OR shared:Address OR shared:PhoneNumber
WITH shared, collect(DISTINCT c) AS members
WHERE size(members) >= $minMembers
RETURN labels(shared)[0] AS sharedKind,
       shared.label AS sharedValue,
       size(members) AS size,
       reduce(s = 0.0, m IN members | s + m.riskScore) / size(members) AS avgRisk,
       reduce(mx = 0.0, m IN members | CASE WHEN m.riskScore > mx THEN m.riskScore ELSE mx END) AS maxRisk,
       size([m IN members WHERE m.status = 'FLAGGED']) AS flaggedMembers,
       [m IN members | {
          id: m.id, name: m.name, email: m.email,
          country: m.country, riskScore: m.riskScore, status: m.status
       }] AS members
ORDER BY size DESC, avgRisk DESC
LIMIT $limit
`;

export function detectRings(minMembers = 3, limit = 40) {
  return read<RingRow>(DETECT_RINGS, { minMembers, limit });
}

/* -------------------------------------------------------------------------- */
/* Q6 — Circular money flow  (MULTI-HOP: variable length, up to 8 hops)       */
/* -------------------------------------------------------------------------- */

/**
 * Money that leaves an account and comes back to it after passing through
 * other accounts. Because a Transaction is a node, one account-to-account move
 * is two relationships (:SENT then :RECEIVED_BY), so a 2–4 party cycle is a
 * 4–8 relationship path.
 *
 * This is the query a relational database finds genuinely hard: the number of
 * self-joins depends on the cycle length, which is not known in advance, so it
 * becomes a recursive CTE with manual visited-set bookkeeping to avoid
 * infinite loops. Here the cycle is literally the shape of the pattern.
 *
 * One engine detail shapes how it is written. CognoDB's variable-length
 * expansion enforces node uniqueness, so a path may never revisit a node it has
 * already visited — which means the natural spelling, `(start)-[*4..8]->(start)`,
 * can never match: returning to `start` is exactly what it forbids. The cycle is
 * therefore expressed as an open variable-length walk to some other account,
 * closed by one explicit final hop back to the origin. The traversal is still
 * variable-length and the cycle length is still unknown in advance; only the
 * last hop is spelled out.
 *
 * `ALL(a IN accountNodes WHERE start.id <= a.id)` keeps one canonical rotation
 * of each cycle: the same loop found from three different starting accounts
 * would otherwise be reported three times.
 */
const MONEY_CYCLES = `
MATCH (c:Customer)-[:OWNS]->(start:Account)
WHERE c.riskScore >= $minRisk
WITH start, c.riskScore AS risk
ORDER BY risk DESC, start.id
LIMIT $seedAccounts

MATCH outward = (start)-[:SENT|RECEIVED_BY*2..6]->(last:Account)
WHERE last <> start
MATCH closing = (last)-[:SENT]->(closeTx:Transaction)-[:RECEIVED_BY]->(start)

WITH start, outward, closing, closeTx,
     [n IN nodes(outward) WHERE n:Transaction] AS txns,
     [n IN nodes(outward) WHERE n:Account] AS accountNodes
WHERE ALL(a IN accountNodes WHERE start.id <= a.id)

RETURN outward AS path,
       closing AS closingPath,
       size(txns) + 1 AS hops,
       reduce(s = closeTx.amount, t IN txns | s + t.amount) AS totalAmount,
       [a IN accountNodes | a.iban] AS accounts
ORDER BY totalAmount DESC
LIMIT $limit
`;

export function findMoneyCycles(minRisk = 0, seedAccounts = 60, limit = 15) {
  return read<CycleRow>(MONEY_CYCLES, { minRisk, seedAccounts, limit });
}

/* -------------------------------------------------------------------------- */
/* Q7 — Layering / mule chains  (MULTI-HOP: 3 account hops, 6 relationships)  */
/* -------------------------------------------------------------------------- */

/**
 * Classic layering: a large sum enters an account and is passed along a chain
 * of mule accounts, each hop happening soon after the previous one and keeping
 * most of the money (the difference is the mule's cut).
 *
 * The awkwardness for SQL is not the joins — it is that every predicate
 * compares a row to the *previous* row in the chain (t2.ts > t1.ts, t2.amount
 * >= t1.amount * retention). That is six self-joins with inter-row temporal and
 * arithmetic conditions.
 */
const MULE_CHAINS = `
MATCH (a1:Account)-[:SENT]->(t1:Transaction)-[:RECEIVED_BY]->(a2:Account)
WHERE t1.amount >= $minAmount
MATCH (a2)-[:SENT]->(t2:Transaction)-[:RECEIVED_BY]->(a3:Account)
WHERE t2.timestamp.epochSeconds > t1.timestamp.epochSeconds
  AND t2.timestamp.epochSeconds <= t1.timestamp.epochSeconds + $windowHours * 3600
  AND t2.amount >= t1.amount * $retention
MATCH (a3)-[:SENT]->(t3:Transaction)-[:RECEIVED_BY]->(a4:Account)
WHERE t3.timestamp.epochSeconds > t2.timestamp.epochSeconds
  AND t3.timestamp.epochSeconds <= t2.timestamp.epochSeconds + $windowHours * 3600
  AND t3.amount >= t2.amount * $retention
  AND a1 <> a3 AND a2 <> a4 AND a1 <> a4
MATCH (originCustomer:Customer)-[:OWNS]->(a1)
MATCH (destCustomer:Customer)-[:OWNS]->(a4)
RETURN a1.iban AS origin, originCustomer.name AS originCustomer,
       a2.iban AS hop1, a3.iban AS hop2,
       a4.iban AS destination, destCustomer.name AS destinationCustomer,
       [t1.amount, t2.amount, t3.amount] AS amounts,
       t3.amount / t1.amount AS retained,
       (t3.timestamp.epochSeconds - t1.timestamp.epochSeconds) / 3600 AS elapsedHours,
       t1.timestamp AS startedAt
ORDER BY t1.amount DESC
LIMIT $limit
`;

export function findMuleChains(
  minAmount = 5000,
  windowHours = 72,
  retention = 0.7,
  limit = 20,
) {
  return read<MuleChainRow>(MULE_CHAINS, { minAmount, windowHours, retention, limit });
}

/* -------------------------------------------------------------------------- */
/* Q8 — Structuring / smurfing                                                */
/* -------------------------------------------------------------------------- */

/**
 * Many deposits, each individually below the reporting threshold, landing in
 * one account. Aggregation is something SQL is good at — this query is here to
 * show the model supports ordinary analytics as well as traversal.
 */
const STRUCTURING = `
MATCH (t:Transaction)-[:RECEIVED_BY]->(a:Account)<-[:OWNS]-(c:Customer)
WHERE t.amount <= $threshold
WITH c, a, count(t) AS depositCount, sum(t.amount) AS total,
     min(t.timestamp.epochSeconds) AS firstSeen, max(t.timestamp.epochSeconds) AS lastSeen
WHERE depositCount >= $minCount
RETURN c.id AS customerId, c.name AS customerName, c.riskScore AS riskScore,
       a.iban AS accountId, depositCount, total,
       total / depositCount AS avgDeposit,
       (lastSeen - firstSeen) / 86400 AS spanDays
ORDER BY total DESC
LIMIT $limit
`;

export function findStructuring(threshold = 9500, minCount = 6, limit = 25) {
  return read<StructuringRow>(STRUCTURING, { threshold, minCount, limit });
}

/* -------------------------------------------------------------------------- */
/* Q9 — Shortest path between two customers                                   */
/* -------------------------------------------------------------------------- */

/**
 * "How are these two people connected at all?" — answered without knowing in
 * advance whether the link is a shared device, a common address, or three
 * transfers through an intermediary. There is no reasonable SQL equivalent.
 */
const SHORTEST_PATH = `
MATCH (a:Customer {id: $fromId}), (b:Customer {id: $toId})
MATCH path = shortestPath(
  (a)-[:OWNS|USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE|SENT|RECEIVED_BY*..8]-(b)
)
RETURN path
`;

export function findShortestPath(fromId: string, toId: string) {
  return readOne<{ path: GraphPath }>(SHORTEST_PATH, { fromId, toId });
}

/* -------------------------------------------------------------------------- */
/* Q10 — Neighbourhood subgraph (feeds the visualiser)                        */
/* -------------------------------------------------------------------------- */

/**
 * Variable-length bounds cannot be parameterised in Cypher, so depth is a key
 * into a map of static queries rather than an interpolated value.
 */
const NEIGHBOURHOOD_DEPTH_1 = `
MATCH (c:Customer {id: $customerId})
MATCH path = (c)-[:OWNS|USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE|SENT|RECEIVED_BY*1..1]-(n)
RETURN path
LIMIT $limit
`;

const NEIGHBOURHOOD_DEPTH_2 = `
MATCH (c:Customer {id: $customerId})
MATCH path = (c)-[:OWNS|USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE|SENT|RECEIVED_BY*1..2]-(n)
RETURN path
LIMIT $limit
`;

const NEIGHBOURHOOD_DEPTH_3 = `
MATCH (c:Customer {id: $customerId})
MATCH path = (c)-[:OWNS|USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE|SENT|RECEIVED_BY*1..3]-(n)
RETURN path
LIMIT $limit
`;

const NEIGHBOURHOOD_BY_DEPTH: Record<1 | 2 | 3, string> = {
  1: NEIGHBOURHOOD_DEPTH_1,
  2: NEIGHBOURHOOD_DEPTH_2,
  3: NEIGHBOURHOOD_DEPTH_3,
};

export type Depth = 1 | 2 | 3;

export function getNeighbourhood(customerId: string, depth: Depth = 2, limit = 220) {
  return read<{ path: GraphPath }>(NEIGHBOURHOOD_BY_DEPTH[depth], { customerId, limit });
}

/* -------------------------------------------------------------------------- */
/* Q11 — Ring subgraph (visualise one detected ring)                          */
/* -------------------------------------------------------------------------- */

/**
 * A node label cannot be parameterised either, and matching on `label` alone
 * would force a scan of every identifier node. Keeping one statement per label
 * lets each use its own `label` index — same lookup-not-concatenation pattern
 * as the depth queries above.
 */
const RING_SUBGRAPH_DEVICE = `
MATCH (shared:Device {label: $sharedValue})<-[:USED_DEVICE]-(c:Customer)
WITH collect(DISTINCT c) AS members
UNWIND members AS m
MATCH path = (m)-[:OWNS|USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]->(x)
RETURN path
LIMIT $limit
`;

const RING_SUBGRAPH_IP = `
MATCH (shared:IpAddress {label: $sharedValue})<-[:LOGGED_IN_FROM]-(c:Customer)
WITH collect(DISTINCT c) AS members
UNWIND members AS m
MATCH path = (m)-[:OWNS|USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]->(x)
RETURN path
LIMIT $limit
`;

const RING_SUBGRAPH_ADDRESS = `
MATCH (shared:Address {label: $sharedValue})<-[:LIVES_AT]-(c:Customer)
WITH collect(DISTINCT c) AS members
UNWIND members AS m
MATCH path = (m)-[:OWNS|USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]->(x)
RETURN path
LIMIT $limit
`;

const RING_SUBGRAPH_PHONE = `
MATCH (shared:PhoneNumber {label: $sharedValue})<-[:HAS_PHONE]-(c:Customer)
WITH collect(DISTINCT c) AS members
UNWIND members AS m
MATCH path = (m)-[:OWNS|USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]->(x)
RETURN path
LIMIT $limit
`;

const RING_SUBGRAPH_BY_KIND: Record<string, string> = {
  Device: RING_SUBGRAPH_DEVICE,
  IpAddress: RING_SUBGRAPH_IP,
  Address: RING_SUBGRAPH_ADDRESS,
  PhoneNumber: RING_SUBGRAPH_PHONE,
};

export function getRingSubgraph(sharedKind: string, sharedValue: string, limit = 200) {
  const cypher = RING_SUBGRAPH_BY_KIND[sharedKind];
  // An unknown label is a bad request, not a database problem — return nothing
  // rather than guessing at a query.
  if (!cypher) return Promise.resolve<{ path: GraphPath }[]>([]);
  return read<{ path: GraphPath }>(cypher, { sharedValue, limit });
}

/* -------------------------------------------------------------------------- */
/* Q12 — Highest-risk customers, ranked by how connected they are             */
/* -------------------------------------------------------------------------- */

const TOP_RISK = `
MATCH (c:Customer)
OPTIONAL MATCH (c)-[:OWNS]->(a:Account)
WITH c, count(DISTINCT a) AS accounts
OPTIONAL MATCH (c)-[:USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]->()
              <-[:USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]-(peer:Customer)
WHERE peer.id <> c.id
WITH c, accounts, count(DISTINCT peer) AS linkedPeers
RETURN c.id AS id, c.name AS name, c.email AS email, c.country AS country,
       c.riskScore AS riskScore, c.status AS status, accounts, linkedPeers
ORDER BY c.riskScore DESC, linkedPeers DESC
LIMIT $limit
`;

export function getTopRisk(limit = 12) {
  return read<RiskRow>(TOP_RISK, { limit });
}

/* -------------------------------------------------------------------------- */
/* Q13 — Customer picker (lightweight list for the path finder)               */
/* -------------------------------------------------------------------------- */

const CUSTOMER_PICKER = `
MATCH (c:Customer)
RETURN c.id AS id, c.name AS name, c.riskScore AS riskScore, c.status AS status
ORDER BY c.name ASC
LIMIT $limit
`;

export function getCustomerPicker(limit = 500) {
  return read<{ id: string; name: string; riskScore: number; status: string }>(
    CUSTOMER_PICKER,
    { limit },
  );
}
