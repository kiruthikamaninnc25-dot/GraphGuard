# GraphGuard

**A fraud-ring detection console for retail banking, backed by [CognoDB](https://console.cognodb.com).**

Financial crime is a *shape* problem. A single payment is never suspicious on its own — what gives a
laundering operation away is the structure it leaves behind: four "unrelated" customers who all log in
from the same handset, money that leaves an account and quietly returns three transfers later,
deposits that stop just short of a reporting threshold. GraphGuard stores a bank's book as a graph and
lets an analyst look for those shapes directly.

- **Live demo:** <https://graph-guard-five.vercel.app>
- **Source:** <https://github.com/kiruthikamaninnc25-dot/GraphGuard>
- **Screen recording:** <https://www.loom.com/share/83194bb9bf1a43f5b1d04001c5bc58af>

The demo runs against a live CognoDB free-tier (c0) instance. It is a small burstable box, so the
first request after an idle period may take a moment to warm up; the connection banner at the top of
every page reports the live round-trip time.

---

## Contents

1. [The use case](#1-the-use-case)
2. [Why a graph database?](#2-why-a-graph-database)
3. [Data model](#3-data-model)
4. [The queries, explained](#4-the-queries-explained)
5. [Screenshots](#5-screenshots)
6. [Setting it up](#6-setting-it-up)
7. [Deploying](#7-deploying)
8. [Project structure](#8-project-structure)
9. [Engineering notes](#9-engineering-notes)

---

## 1. The use case

A financial-crime analyst at a mid-sized retail bank has a list of accounts flagged by a transaction
monitoring rule and 40 minutes to decide which ones are worth escalating. The questions they actually
need answered are all relational in the everyday sense of the word:

- Who else has used this customer's phone, address, or device?
- Did this money come back to where it started?
- These two names appeared in the same report — are they connected at all, and how?
- Is this account collecting lots of small deposits and pushing out one large one?

GraphGuard answers each of those as a first-class screen:

| Screen | Question it answers |
| --- | --- |
| **Overview** | Where is the concentrated risk in the portfolio right now? |
| **Customers** | Search the book; open a file to see accounts, identifiers, peers and a live neighbourhood graph. |
| **Identity rings** | Which identifiers are shared by three or more supposedly unrelated customers? |
| **Suspicious flows** | Circular money movement, layering chains, and structured deposits. |
| **Connection finder** | The shortest chain of relationships between any two customers. |
| **Data model** | The schema and the exact Cypher behind every screen. |

The dataset is synthetic but realistic: ~620 customers, ~800 accounts and ~4,500 transactions of
ordinary retail noise, into which a known set of fraud structures has been deliberately planted
(8 identity rings, 6 circular flows, 7 layering chains, 9 structuring cases). Because the planted
patterns are known, the queries can be judged on whether they actually find them.

---

## 2. Why a graph database?

Every question above is about **paths of unknown length and unknown type**. That is precisely where a
relational schema stops being a good fit.

**Multi-hop traversal is a join per hop.** "Who shares an identifier with this customer?" is one
Cypher pattern:

```cypher
MATCH (me:Customer {id: $id})-[r1:USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]->(shared)
MATCH (shared)<-[r2:USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]-(peer:Customer)
WHERE peer.id <> me.id AND type(r2) = type(r1)
```

In SQL it is four separate two-join queries — one through `customer_device`, one through
`customer_ip`, one through `customer_address`, one through `customer_phone` — UNIONed together and
re-aggregated. Adding a fifth kind of identifier means editing every query that walks identifiers. In
the graph it means adding one name to the alternation.

**Variable-length paths have no fixed join count.** The circular-flow query looks for money that
returns to its origin after *some* number of hops:

```cypher
MATCH outward = (start)-[:SENT|RECEIVED_BY*2..6]->(last:Account)
MATCH closing = (last)-[:SENT]->(:Transaction)-[:RECEIVED_BY]->(start)
```

The relational equivalent is a recursive CTE that has to carry its own visited-set to avoid looping
forever, cannot use an index for the recursive step, and degrades sharply as depth grows. A graph
engine walks adjacency lists — cost is proportional to the neighbourhood actually visited, not to the
size of the transaction table.

The loop is written as an open walk plus one explicit closing hop rather than the more obvious
`(start)-[*4..8]->(start)`, because CognoDB's variable-length expansion enforces node uniqueness: a
path may not revisit a node, which is exactly what returning to `start` requires. The traversal is
still variable-length and the cycle length is still unknown in advance. See
[§4](#4-the-queries-explained) for the full query.

**Shortest path is not expressible at all.** "How are these two customers connected?" does not say
what kind of link to look for. `shortestPath()` over an alternation of seven relationship types is one
line; the SQL version does not exist without writing a graph traversal in application code.

**The schema absorbs change.** Adding an `:Alert` node linked to customers, or a `SHARES_EMPLOYER`
relationship, requires no migration of existing rows and breaks no existing query. A relational model
would need a new table and a new join path threaded through the queries that care.

**Where relational would still win** — and worth saying plainly: month-end aggregate reporting over
all transactions, strict multi-row ACID accounting, and anything that is fundamentally a scan over one
big table. GraphGuard is an *investigation* tool sitting beside the ledger, not a replacement for it.

---

## 3. Data model

```mermaid
graph LR
    C[Customer]
    A[Account]
    T[Transaction]
    M[Merchant]
    D[Device]
    I[IpAddress]
    AD[Address]
    P[PhoneNumber]

    C -->|OWNS| A
    A -->|SENT| T
    T -->|RECEIVED_BY| A
    T -->|AT_MERCHANT| M
    C -->|USED_DEVICE| D
    C -->|LOGGED_IN_FROM| I
    C -->|LIVES_AT| AD
    C -->|HAS_PHONE| P
```

### Node labels

| Label | Properties | Notes |
| --- | --- | --- |
| `Customer` | `id`, `name`, `email`, `country`, `occupation`, `riskScore`, `status`, `joinedAt` | A person on the book. `status` is `ACTIVE` or `FLAGGED`. |
| `Account` | `id`, `iban`, `type`, `status`, `balance`, `openedAt` | Owned by exactly one customer. |
| `Transaction` | `id`, `amount`, `currency`, `channel`, `timestamp` | A **node**, not a relationship — see below. |
| `Device` | `id`, `label`, `type`, `os` | Handset or machine fingerprint. |
| `IpAddress` | `id`, `label`, `city`, `country` | Login origin. |
| `Address` | `id`, `label`, `city`, `country`, `postcode` | Residential address on file. |
| `PhoneNumber` | `id`, `label` | Registered number. |
| `Merchant` | `id`, `label`, `category`, `highRisk` | Counterparty for payments. |

Every identifier node carries a `label` property holding its human-readable value, which is what lets
the ring query treat devices, IPs, addresses and phones uniformly.

### Relationship types

| Type | Direction | Properties |
| --- | --- | --- |
| `OWNS` | `Customer → Account` | — |
| `SENT` | `Account → Transaction` | — |
| `RECEIVED_BY` | `Transaction → Account` | — |
| `AT_MERCHANT` | `Transaction → Merchant` | — |
| `USED_DEVICE` | `Customer → Device` | `sessions`, `firstSeen`, `lastSeen` |
| `LOGGED_IN_FROM` | `Customer → IpAddress` | `sessions` |
| `LIVES_AT` | `Customer → Address` | `since` |
| `HAS_PHONE` | `Customer → PhoneNumber` | `verified` |

### Why `Transaction` is a node

The obvious modelling choice is `(:Account)-[:PAID {amount}]->(:Account)`. GraphGuard uses an
intermediate node instead, because a payment has its own identity: it needs to connect to a merchant
(and, in a real system, to a device, a session and any alerts raised against it), and a relationship
cannot connect to a third thing. Making it a node also lets a laundering chain be a single
variable-length path.

The trade-off is that one account-to-account move costs two relationships, which is why the cycle
query searches for paths of length **4 to 8** (2 to 4 account hops) rather than 2 to 4.

### Constraints and indexes

The seed script creates a uniqueness constraint on `id` for all eight labels, plus indexes on
`Customer.riskScore`, `Customer.name`, `Transaction.amount`, `Transaction.timestamp` and the `label`
property of each identifier node. Constraint creation is wrapped in a try/catch — a graph engine
exposing only a subset of the schema DDL costs performance, not correctness.

---

## 4. The queries, explained

All Cypher lives in [`src/lib/queries.ts`](src/lib/queries.ts). The `/model` page in the running app
shows these alongside the screens that use them.

### Q4 — Shared-identity peers · **2-hop traversal**

*Customer page → "People who share an identifier"*

```cypher
MATCH (me:Customer {id: $customerId})
      -[r1:USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]->(shared)
MATCH (shared)<-[r2:USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]-(peer:Customer)
WHERE peer.id <> me.id AND type(r2) = type(r1)
WITH peer, collect(DISTINCT {kind: labels(shared)[0], value: shared.label}) AS sharedWith
RETURN peer.id AS id, peer.name AS name, sharedWith, size(sharedWith) AS strength
ORDER BY strength DESC, peer.riskScore DESC
LIMIT $limit
```

Out through an identifier and back to another customer. `strength` — how many identifiers two people
have in common — is the ranking signal: sharing one address is a household, sharing an address *and* a
device *and* a phone is not.

### Q6 — Circular money flow · **variable-length, up to 8 hops** · *awkward in SQL*

*Suspicious flows → "Circular money flows"*

```cypher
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

RETURN outward AS path, closing AS closingPath,
       size(txns) + 1 AS hops,
       reduce(s = closeTx.amount, t IN txns | s + t.amount) AS totalAmount,
       [a IN accountNodes | a.iban] AS accounts
ORDER BY totalAmount DESC
LIMIT $limit
```

**This is the query a relational database finds genuinely hard.** The number of joins depends on the
cycle length, which is unknown before the query runs. The SQL version is a recursive CTE carrying an
array of visited accounts to avoid looping forever. Here the cycle is the shape of the pattern.

**One CognoDB detail shapes how it is written.** Its variable-length expansion enforces node
uniqueness — a path may never revisit a node it has already visited — so the natural spelling,
`(start)-[*4..8]->(start)`, can never match: returning to `start` is precisely what it forbids. The
loop is therefore an open variable-length walk to some other account, closed by one explicit hop back
to the origin. The traversal is still variable-length; only the final hop is spelled out. The
`ALL(a IN accountNodes WHERE start.id <= a.id)` filter keeps one canonical rotation, so a loop found
from three different starting accounts is reported once rather than three times.

The start set is bounded (`$seedAccounts` highest-risk accounts) so the traversal stays comfortably
inside the free tier's CPU budget.

### Q7 — Layering chains · **6 relationships deep** · *awkward in SQL*

*Suspicious flows → "Layering chains"*

```cypher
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
RETURN a1.iban AS origin, a2.iban AS hop1, a3.iban AS hop2, a4.iban AS destination,
       [t1.amount, t2.amount, t3.amount] AS amounts,
       t3.amount / t1.amount AS retained,
       (t3.timestamp.epochSeconds - t1.timestamp.epochSeconds) / 3600 AS elapsedHours
ORDER BY t1.amount DESC
LIMIT $limit
```

The difficulty here is not the joins — it is that **every predicate compares a row to the previous row
in the chain**: each hop must happen after the last one, within a window, and must retain a proportion
of the previous amount. In SQL that is six self-joins carrying inter-row temporal and arithmetic
conditions. The mule's cut falls out of the data as `retained`.

The time window is expressed in `epochSeconds` rather than the more idiomatic
`t1.timestamp + duration({hours: $windowHours})` because CognoDB's duration arithmetic returns the
datetime unchanged, which would make the window predicate contradict the ordering predicate and match
nothing. `duration.between(...)` is likewise unavailable, so elapsed time is arithmetic on epoch
seconds. See [§9](#9-engineering-notes) for the full list of engine differences.

### Q9 — Shortest path between two customers · *no relational equivalent*

*Connection finder*

```cypher
MATCH (a:Customer {id: $fromId}), (b:Customer {id: $toId})
MATCH path = shortestPath(
  (a)-[:OWNS|USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE|SENT|RECEIVED_BY*..8]-(b)
)
RETURN path
```

Neither the length nor the kind of link is specified. The app narrates the result in English —
*"owns → sent → received by → owns"* — and draws it.

### Q5 — Ring detection

*Identity rings*

```cypher
MATCH (shared)<-[:USED_DEVICE|LOGGED_IN_FROM|LIVES_AT|HAS_PHONE]-(c:Customer)
WHERE shared:Device OR shared:IpAddress OR shared:Address OR shared:PhoneNumber
WITH shared, collect(DISTINCT c) AS members
WHERE size(members) >= $minMembers
RETURN labels(shared)[0] AS sharedKind, shared.label AS sharedValue,
       size(members) AS size,
       reduce(s = 0.0, m IN members | s + m.riskScore) / size(members) AS avgRisk,
       size([m IN members WHERE m.status = 'FLAGGED']) AS flaggedMembers,
       [m IN members | {id: m.id, name: m.name, riskScore: m.riskScore, status: m.status}] AS members
ORDER BY size DESC, avgRisk DESC
LIMIT $limit
```

Grouped by the *identifier* rather than by the customer. The threshold is adjustable in the UI, which
makes the point nicely: at 2 you mostly see households, at 3+ you see organisation.

### The rest

| Query | Purpose |
| --- | --- |
| `Q1 STATS` | Portfolio counts for the overview tiles. |
| `Q2 SEARCH_CUSTOMERS` | Case-insensitive search over name, email and id. |
| `Q3 CUSTOMER_PROFILE` | One round trip for the whole customer file: accounts, identifiers, sent/received totals. |
| `Q8 STRUCTURING` | Accounts collecting many sub-threshold deposits. |
| `Q10 NEIGHBOURHOOD` | Depth-1/2/3 subgraph feeding the visualiser. |
| `Q11 RING_SUBGRAPH` | One ring plus everything its members have in common. |
| `Q12 TOP_RISK` | Risk ranking, tie-broken by how connected a customer is. |
| `Q13 CUSTOMER_PICKER` | Lightweight list for the path finder's selects. |

---

## 5. Screenshots

| | |
| --- | --- |
| ![Overview](docs/overview.png) | ![Customer file](docs/customer.png) |
| **Overview** — portfolio risk at a glance | **Customer file** — neighbourhood graph and shared identifiers |
| ![Identity rings](docs/rings.png) | ![Suspicious flows](docs/flows.png) |
| **Identity rings** — clusters behind one device | **Suspicious flows** — cycles, layering, structuring |

---

## 6. Setting it up

### Prerequisites

- Node.js 20 or newer
- A CognoDB Cloud account (free, no card)

### Step 1 — Create a CognoDB instance

1. Sign up at [console.cognodb.com/signup](https://console.cognodb.com/signup).
2. Create a **free (c0)** instance and pick a region. It provisions in under a minute.
3. When it is ready you get a connection URI of the form
   `bolt+s://<instance-id>.databases.cognodb.cloud`, the username `cognodb`, and a generated
   password.
   **The password is shown exactly once — copy or download it immediately.**

### Step 2 — Configure the app

```bash
git clone <your-repo-url>
cd GraphGuard
npm install
cp .env.example .env.local     # Windows: copy .env.example .env.local
```

Fill in `.env.local`:

```dotenv
COGNODB_URI=bolt+s://<instance-id>.databases.cognodb.cloud
COGNODB_USER=cognodb
COGNODB_PASSWORD=<the password you saved>
```

`.env.local` is in `.gitignore` and is never committed. Nothing in the codebase contains a connection
string or a password.

### Step 3 — Load the data

```bash
npm run seed          # idempotent: safe to run repeatedly
npm run seed:reset    # wipe first, then load
```

The script creates the constraints and indexes, then loads customers, identifiers, accounts and
transactions in batched `UNWIND` writes, printing progress and a final node count per label. Expect
roughly a minute against a free c0 instance.

### Step 4 — Check the queries

```bash
npm run verify
```

Runs every query in `src/lib/queries.ts` once and reports row counts and timings. This is the fastest
way to tell "the database or query is wrong" apart from "the UI is wrong".

```
✔ connected (86ms)

  ✔ Q1  stats                  1 row      41ms
  ✔ Q2  search "a"             10 rows    38ms
  ✔ Q5  detect rings           8 rows     67ms
  ✔ Q6  money cycles           6 rows     212ms
  ✔ Q7  mule chains            7 rows     158ms
  …
```

### Step 5 — Run it

```bash
npm run dev      # http://localhost:3000
```

or a production build:

```bash
npm run build && npm start
```

---

## 7. Deploying

The app is a standard Next.js project and deploys to any Node host. On **Vercel**:

1. Push the repository to GitHub and import it at [vercel.com/new](https://vercel.com/new).
2. Add the three environment variables (`COGNODB_URI`, `COGNODB_USER`, `COGNODB_PASSWORD`) under
   **Settings → Environment Variables** for the Production environment.
3. Deploy. No build configuration is needed.

Every page and route handler is marked `dynamic = 'force-dynamic'`, so nothing is prerendered at build
time and the build succeeds without database access — the credentials are only needed at request time.

---

## 8. Project structure

```
GraphGuard/
├── scripts/
│   ├── seed.ts                 Deterministic data generator + batched loader
│   └── verify.ts               Runs every query once; row counts and timings
├── src/
│   ├── lib/
│   │   ├── db.ts               Driver singleton, error classification, Bolt→JSON conversion
│   │   ├── queries.ts          Every Cypher statement, all parameterised
│   │   ├── graph.ts            Merges Cypher paths into a node/edge set
│   │   ├── api.ts              Route-handler wrapper; query-param clamping
│   │   ├── safe.ts             Per-panel error capture for Server Components
│   │   └── format.ts           Currency, dates, risk tiers, entity colours
│   ├── components/
│   │   ├── GraphCanvas.tsx     Dependency-free force-directed SVG graph
│   │   ├── Sidebar.tsx         Navigation
│   │   ├── ConnectionBanner.tsx Live health indicator with backoff
│   │   ├── CustomerSearch.tsx  Debounced, race-safe search
│   │   ├── NeighbourhoodPanel.tsx  Depth-selectable subgraph
│   │   ├── RingExplorer.tsx    Ring master/detail
│   │   ├── PathFinder.tsx      Shortest-path UI
│   │   ├── CycleViewer.tsx     Circular-flow viewer
│   │   └── ui.tsx              Stat tiles, badges, empty/error/loading states
│   └── app/
│       ├── layout.tsx          Shell: sidebar + connection banner
│       ├── error.tsx           Route-level error boundary
│       ├── globals.css         Design tokens and all styling
│       ├── page.tsx            Overview
│       ├── customers/          Search and customer file
│       ├── rings/              Identity rings
│       ├── flows/              Circular flows, layering, structuring
│       ├── paths/              Connection finder
│       ├── model/              Schema and query reference
│       └── api/                health · search · graph · path · ring subgraph
├── .env.example
└── next.config.mjs
```

The layering is deliberate: **`db.ts` is the only file that imports the driver**, `queries.ts` is the
only file containing Cypher, and no React component knows that Bolt exists. Swapping the data layer
would mean touching two files.

---

## 9. Engineering notes

**Parameterised queries, always.** Every Cypher statement is a module-level constant and every runtime
value travels as a `$parameter`, sent by the driver separately from the query text. Nothing is built
by concatenation or template literal. Cypher has one genuine exception — variable-length bounds
(`*1..3`) cannot be parameterised — so the depth-selectable neighbourhood query is stored as one
static constant per depth and chosen by a lookup (`NEIGHBOURHOOD_BY_DEPTH`), never by string building.

**Secrets.** `COGNODB_URI`, `COGNODB_USER` and `COGNODB_PASSWORD` are read from the environment in one
place ([`readConfig()`](src/lib/db.ts)). Missing configuration raises a typed `not-configured` error
that renders as a setup message rather than a stack trace.

**One driver, not one per request.** The Neo4j driver *is* the connection pool, so it is created once
and cached on `globalThis` — otherwise Next's hot reload would leak a pool per edit and exhaust the
free tier's 200-connection limit. The pool is capped at 20 connections.

**Error handling has three layers.**

1. `db.ts` classifies every driver rejection into `not-configured`, `unauthorized`, `unreachable` or
   `query-failed`, each with a human message and an actionable hint.
2. `safe()` lets a Server Component render a failing panel inline while the rest of the page still
   works — one broken query does not blank the screen. Route handlers get the same treatment through
   `handle()`, which maps the error kind onto an HTTP status (503 for unreachable, 401 for bad
   credentials).
3. `app/error.tsx` is the route-level backstop, and `ConnectionBanner` polls `/api/health` with
   exponential backoff so a cold-starting c0 instance recovers on its own without a page reload.

Pull the network cable and the app stays usable: a red banner explains what is wrong and what to
check, each panel shows an inline error, and everything reconnects by itself when the instance
answers again.

**Bolt values never reach React.** `toPlain()` in `db.ts` recursively unwraps `Node`, `Relationship`,
`Path`, temporal and spatial types into plain JSON, and the driver runs with
`disableLosslessIntegers` so counts arrive as numbers. Components deal only with plain objects.

**The visualiser has no dependencies.** `GraphCanvas.tsx` implements repulsion, edge springs and
gravity in about 120 lines of SVG. Initial positions are seeded by node index rather than
`Math.random`, so server and client agree and layouts are reproducible: small graphs are seeded around
a circle, which lets a money cycle settle into a legible loop, and larger ones onto a golden-angle
spiral, which spreads a dense neighbourhood evenly. The simulation cools down and stops rather than
running forever, then rescales node positions to fill the canvas — the forces reach equilibrium at a
cloud size set by the node count, not by the viewport, so without that step a five-node cycle renders
as a dot in the middle of an empty panel. Positions are rescaled rather than zoomed so that circles
and labels keep their designed size.

### CognoDB is not quite Neo4j

CognoDB speaks openCypher over Bolt and works with the official driver, but three differences in
temporal and traversal behaviour affected real queries here. Each was found by probing the live
instance, and `npm run verify` guards against regressions by asserting that every query returns rows.

| Behaviour | Neo4j | CognoDB | What this codebase does |
| --- | --- | --- | --- |
| `toString(date)` | `"2019-08-20"` | `"{2019 8 20}"` | Return the temporal itself and let the driver convert it — `toPlain()` already emits ISO strings. |
| `datetime + duration({hours: n})` | shifted datetime | returns the datetime **unchanged**, no error | Compare `.epochSeconds` arithmetic instead. |
| `duration.between(a, b).hours` | duration component | errors: *unknown duration property* | Subtract `.epochSeconds` and divide. |
| `(a)-[*4..8]->(a)` | matches cycles | never matches — expansion enforces node uniqueness | Open variable-length walk plus one explicit closing hop. |

The silent ones are the dangerous ones: duration addition returning its input made the layering-chain
window predicate contradict its own ordering predicate, so the query returned zero rows and looked
merely like a quiet dataset rather than a broken query.

**The seed data is deterministic.** A fixed-seed mulberry32 PRNG and a fixed date anchor mean the same
dataset is generated on every machine — screenshots stay accurate and the planted fraud patterns are
always in the same place.

**UI states are handled explicitly.** Loading (skeletons and canvas overlays), empty (each with copy
specific to *why* it is empty — "no shared identifiers" is stated as the healthy case, not as a
failure), and error (message plus what to do about it).

---

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server on :3000 |
| `npm run build` | Production build |
| `npm start` | Serve the production build |
| `npm run seed` | Load the dataset (idempotent) |
| `npm run seed:reset` | Wipe, then load |
| `npm run verify` | Run every query once; report rows and timings |
