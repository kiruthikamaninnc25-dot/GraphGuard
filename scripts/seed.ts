/**
 * Seed script — builds the GraphGuard dataset in CognoDB.
 *
 *   npm run seed          load (idempotent, MERGE-based)
 *   npm run seed:reset    wipe everything first, then load
 *
 * The generator is deterministic (fixed-seed PRNG, fixed date anchor) so the
 * same dataset is produced on every machine and the screenshots in the README
 * always match what a reviewer sees.
 *
 * The population is ordinary retail-banking noise, into which a small number of
 * known fraud structures are deliberately planted: identity rings, circular
 * money flows, layering chains and structured deposits. Those are the patterns
 * the app's queries are designed to surface.
 */

import { config as loadEnv } from 'dotenv';
loadEnv({ path: '.env.local' });
loadEnv({ path: '.env' });

import { write, read, closeDriver, DbError } from '../src/lib/db';

/* -------------------------------------------------------------------------- */
/* Deterministic randomness                                                   */
/* -------------------------------------------------------------------------- */

/** mulberry32 — small, fast, seedable PRNG. */
function makeRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = makeRng(20260813);

const randInt = (min: number, max: number) => Math.floor(rng() * (max - min + 1)) + min;
const randFloat = (min: number, max: number, dp = 2) =>
  Number((rng() * (max - min) + min).toFixed(dp));
const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];
const chance = (p: number) => rng() < p;

/** Fixed "today" so the dataset is reproducible. */
const ANCHOR = Date.UTC(2026, 7, 1); // 2026-08-01
const DAY_MS = 86_400_000;

const isoDateTime = (msAgo: number) => new Date(ANCHOR - msAgo).toISOString();
const isoDate = (msAgo: number) => new Date(ANCHOR - msAgo).toISOString().slice(0, 10);
const daysAgo = (days: number, hourJitter = true) =>
  isoDateTime(days * DAY_MS - (hourJitter ? randInt(0, 23) * 3_600_000 : 0));

/* -------------------------------------------------------------------------- */
/* Vocabulary                                                                 */
/* -------------------------------------------------------------------------- */

const FIRST_NAMES = [
  'Aarav', 'Priya', 'Liam', 'Sofia', 'Noah', 'Mia', 'Ethan', 'Zara', 'Lucas', 'Ava',
  'Omar', 'Ines', 'Mateo', 'Nina', 'Kofi', 'Elena', 'Hugo', 'Amara', 'Jonas', 'Leila',
  'Tomas', 'Rania', 'Felix', 'Yuki', 'Idris', 'Clara', 'Dmitri', 'Aisha', 'Pablo', 'Freya',
  'Samir', 'Nadia', 'Oskar', 'Lucia', 'Karim', 'Hanna', 'Diego', 'Meera', 'Anton', 'Senna',
];

const LAST_NAMES = [
  'Kapoor', 'Novak', 'Fischer', 'Costa', 'Okafor', 'Haddad', 'Lindqvist', 'Moreau', 'Silva', 'Weber',
  'Doyle', 'Kowalski', 'Bergman', 'Rossi', 'Nakamura', 'Petrov', 'Ferreira', 'Bauer', 'Ahmed', 'Laurent',
  'Vargas', 'Jensen', 'Marchetti', 'Osei', 'Halvorsen', 'Dubois', 'Iqbal', 'Sorensen', 'Almeida', 'Voss',
];

const COUNTRIES = ['DE', 'NL', 'FR', 'IE', 'ES', 'PT', 'PL', 'SE', 'IT', 'BE'];
const CITIES = ['Berlin', 'Amsterdam', 'Lyon', 'Dublin', 'Valencia', 'Porto', 'Krakow', 'Malmo', 'Turin', 'Ghent'];
const STREETS = ['Lindenweg', 'Kanaalstraat', 'Rue Verte', 'Mill Lane', 'Calle Mayor', 'Rua Nova', 'Dluga', 'Storgatan', 'Via Roma', 'Kerkstraat'];

const OCCUPATIONS = [
  'Software engineer', 'Nurse', 'Logistics coordinator', 'Teacher', 'Chef', 'Electrician',
  'Graphic designer', 'Accountant', 'Warehouse operative', 'Sales manager', 'Student',
  'Physiotherapist', 'Delivery driver', 'Retail assistant', 'Consultant', 'Unemployed',
];

const ACCOUNT_TYPES = ['CURRENT', 'SAVINGS', 'BUSINESS'] as const;
const CHANNELS = ['SEPA', 'CARD', 'INSTANT', 'STANDING_ORDER', 'ATM'] as const;
const DEVICE_TYPES = ['iPhone', 'Android', 'Windows PC', 'MacBook', 'iPad'] as const;
const OS_VERSIONS = ['iOS 19.2', 'Android 16', 'Windows 11', 'macOS 16.1', 'iPadOS 19'] as const;

const MERCHANT_CATEGORIES: Record<string, string[]> = {
  Groceries: ['Bloomfield Market', 'Corner Fresh', 'Vega Foods', 'Daily Basket'],
  Travel: ['Northline Rail', 'AeroBalt', 'CityCab', 'Harbour Ferries'],
  Electronics: ['Volt & Co', 'PixelHaus', 'Circuit Bay'],
  Gambling: ['LuckyPier', 'RollHouse', 'BetNorth'],
  Crypto: ['CoinBridge', 'ChainVault', 'SatoshiGate'],
  Utilities: ['Nordgas', 'HydroCity', 'FibreOne'],
  Dining: ['Olive & Ash', 'Tako House', 'The Larder'],
  Luxury: ['Maison Reve', 'Auric Watches', 'Velluto'],
};

/* -------------------------------------------------------------------------- */
/* Row types                                                                  */
/* -------------------------------------------------------------------------- */

interface CustomerRow {
  id: string; name: string; email: string; country: string;
  occupation: string; riskScore: number; status: string; joinedAt: string;
}
interface AccountRow {
  id: string; iban: string; type: string; status: string;
  balance: number; openedAt: string; ownerId: string;
}
interface LabelledRow { id: string; label: string; [k: string]: unknown }
interface EdgeRow { customerId: string; targetId: string; [k: string]: unknown }
interface TxRow {
  id: string; from: string; to: string; amount: number;
  currency: string; channel: string; timestamp: string; merchantId: string | null;
}

const customers: CustomerRow[] = [];
const accounts: AccountRow[] = [];
const devices: LabelledRow[] = [];
const ips: LabelledRow[] = [];
const addresses: LabelledRow[] = [];
const phones: LabelledRow[] = [];
const merchants: LabelledRow[] = [];
const transactions: TxRow[] = [];

const usedDevice: EdgeRow[] = [];
const loggedInFrom: EdgeRow[] = [];
const livesAt: EdgeRow[] = [];
const hasPhone: EdgeRow[] = [];

const pad = (n: number, width = 4) => String(n).padStart(width, '0');

/* -------------------------------------------------------------------------- */
/* 1. Identifier pools                                                        */
/* -------------------------------------------------------------------------- */

const CUSTOMER_COUNT = 620;

// Pools are sized slightly below the customer count so incidental sharing is
// rare (two people, occasionally). Anything shared by three or more customers
// is therefore a genuine signal — which is exactly what the ring query looks for.
for (let i = 0; i < 580; i++) {
  devices.push({
    id: `dev-${pad(i)}`,
    label: `${pick(DEVICE_TYPES)} · ${rng().toString(16).slice(2, 10)}`,
    type: pick(DEVICE_TYPES),
    os: pick(OS_VERSIONS),
  });
}

for (let i = 0; i < 560; i++) {
  const address = `${randInt(23, 220)}.${randInt(0, 255)}.${randInt(0, 255)}.${randInt(1, 254)}`;
  const idx = randInt(0, COUNTRIES.length - 1);
  ips.push({ id: `ip-${pad(i)}`, label: address, city: CITIES[idx], country: COUNTRIES[idx] });
}

for (let i = 0; i < 540; i++) {
  const idx = randInt(0, COUNTRIES.length - 1);
  addresses.push({
    id: `addr-${pad(i)}`,
    label: `${randInt(1, 180)} ${STREETS[idx]}, ${CITIES[idx]}`,
    city: CITIES[idx],
    country: COUNTRIES[idx],
    postcode: `${randInt(1000, 9999)} ${String.fromCharCode(65 + randInt(0, 25))}${String.fromCharCode(65 + randInt(0, 25))}`,
  });
}

for (let i = 0; i < 600; i++) {
  phones.push({ id: `ph-${pad(i)}`, label: `+${randInt(31, 49)} ${randInt(600, 799)} ${randInt(100000, 999999)}` });
}

let merchantSeq = 0;
for (const [category, names] of Object.entries(MERCHANT_CATEGORIES)) {
  for (const name of names) {
    merchants.push({
      id: `mer-${pad(merchantSeq++, 3)}`,
      label: name,
      category,
      highRisk: category === 'Gambling' || category === 'Crypto',
    });
  }
}

/* -------------------------------------------------------------------------- */
/* 2. Customers, accounts and their identifiers                               */
/* -------------------------------------------------------------------------- */

for (let i = 0; i < CUSTOMER_COUNT; i++) {
  const first = pick(FIRST_NAMES);
  const last = pick(LAST_NAMES);
  const id = `cus-${pad(i)}`;
  const country = pick(COUNTRIES);

  customers.push({
    id,
    name: `${first} ${last}`,
    email: `${first.toLowerCase()}.${last.toLowerCase()}${randInt(1, 99)}@mailbox.example`,
    country,
    occupation: pick(OCCUPATIONS),
    // Baseline risk is low for most of the book; planted ring members are
    // raised later so the dashboard ranking is meaningful.
    riskScore: randFloat(2, 38, 1),
    status: 'ACTIVE',
    joinedAt: isoDate(randInt(90, 2600) * DAY_MS),
  });

  const accountCount = chance(0.28) ? 2 : 1;
  for (let a = 0; a < accountCount; a++) {
    const accountId = `acc-${pad(accounts.length, 5)}`;
    accounts.push({
      id: accountId,
      iban: `${country}${randInt(10, 99)} ${randInt(1000, 9999)} ${randInt(1000, 9999)} ${randInt(1000, 9999)}`,
      type: a === 0 ? 'CURRENT' : pick(ACCOUNT_TYPES),
      status: 'OPEN',
      balance: randFloat(120, 48_000),
      openedAt: isoDate(randInt(60, 2400) * DAY_MS),
      ownerId: id,
    });
  }

  // Identifiers: drawn from the pools by index proximity so the sharing that
  // does occur looks like households and shared machines, not uniform noise.
  const base = Math.floor((i / CUSTOMER_COUNT) * devices.length);

  usedDevice.push({
    customerId: id,
    targetId: devices[Math.min(devices.length - 1, base + randInt(0, 2))].id,
    sessions: randInt(4, 900),
    firstSeen: daysAgo(randInt(200, 1400)),
    lastSeen: daysAgo(randInt(0, 60)),
  });
  if (chance(0.35)) {
    usedDevice.push({
      customerId: id,
      targetId: pick(devices).id,
      sessions: randInt(1, 60),
      firstSeen: daysAgo(randInt(30, 400)),
      lastSeen: daysAgo(randInt(0, 30)),
    });
  }

  loggedInFrom.push({ customerId: id, targetId: ips[Math.min(ips.length - 1, base + randInt(0, 2))].id, sessions: randInt(3, 500) });
  if (chance(0.4)) loggedInFrom.push({ customerId: id, targetId: pick(ips).id, sessions: randInt(1, 40) });

  livesAt.push({ customerId: id, targetId: addresses[Math.min(addresses.length - 1, base + randInt(0, 1))].id, since: isoDate(randInt(100, 2000) * DAY_MS) });
  hasPhone.push({ customerId: id, targetId: phones[Math.min(phones.length - 1, base)].id, verified: chance(0.85) });
}

const accountsByOwner = new Map<string, AccountRow[]>();
for (const acc of accounts) {
  const list = accountsByOwner.get(acc.ownerId) ?? [];
  list.push(acc);
  accountsByOwner.set(acc.ownerId, list);
}
const primaryAccount = (customerId: string) => accountsByOwner.get(customerId)![0];

/* -------------------------------------------------------------------------- */
/* 3. Background transaction traffic                                          */
/* -------------------------------------------------------------------------- */

let txSeq = 0;
function addTransaction(
  from: string,
  to: string,
  amount: number,
  dayOffset: number,
  opts: { channel?: string; merchantId?: string | null; hourOffset?: number } = {},
): TxRow {
  const tx: TxRow = {
    id: `tx-${pad(txSeq++, 6)}`,
    from,
    to,
    amount: Number(amount.toFixed(2)),
    currency: 'EUR',
    channel: opts.channel ?? pick(CHANNELS),
    timestamp: isoDateTime(dayOffset * DAY_MS - (opts.hourOffset ?? randInt(0, 23)) * 3_600_000),
    merchantId: opts.merchantId ?? null,
  };
  transactions.push(tx);
  return tx;
}

const NORMAL_TX = 4200;
for (let i = 0; i < NORMAL_TX; i++) {
  const from = pick(accounts);
  let to = pick(accounts);
  let guard = 0;
  while (to.ownerId === from.ownerId && guard++ < 6) to = pick(accounts);
  if (to.ownerId === from.ownerId) continue;

  // Long tail: mostly small everyday payments, occasionally something large.
  const amount = chance(0.05) ? randFloat(3000, 24_000) : randFloat(5, 850);
  addTransaction(from.id, to.id, amount, randInt(1, 540), {
    merchantId: chance(0.55) ? pick(merchants).id : null,
  });
}

/* -------------------------------------------------------------------------- */
/* 4. Planted pattern A — shared-identity rings                               */
/* -------------------------------------------------------------------------- */

const ringMembers: CustomerRow[][] = [];
let ringCursor = 5; // walk the customer list, skipping a few

for (let r = 0; r < 8; r++) {
  const size = randInt(4, 6);
  const members: CustomerRow[] = [];
  for (let m = 0; m < size; m++) {
    // Ring members are drawn from across the book, not adjacent ids, so the
    // ring is not trivially visible by sorting.
    const idx = (ringCursor * 37 + m * 61) % CUSTOMER_COUNT;
    const c = customers[idx];
    if (members.includes(c)) continue;
    members.push(c);
  }
  ringCursor += 3;
  if (members.length < 3) continue;

  const device = devices[10 + r];
  const address = addresses[15 + r];
  const phone = phones[20 + r];

  for (const member of members) {
    member.riskScore = randFloat(62, 97, 1);
    if (chance(0.45)) member.status = 'FLAGGED';

    usedDevice.push({
      customerId: member.id,
      targetId: device.id,
      sessions: randInt(20, 400),
      firstSeen: daysAgo(randInt(60, 300)),
      lastSeen: daysAgo(randInt(0, 14)),
    });
    livesAt.push({ customerId: member.id, targetId: address.id, since: isoDate(randInt(30, 500) * DAY_MS) });
    if (chance(0.6)) hasPhone.push({ customerId: member.id, targetId: phone.id, verified: false });
  }

  ringMembers.push(members);
}

/* -------------------------------------------------------------------------- */
/* 5. Planted pattern B — circular money flows                                */
/* -------------------------------------------------------------------------- */

for (let r = 0; r < ringMembers.length && r < 6; r++) {
  const members = ringMembers[r];
  const loop = members.slice(0, randInt(3, Math.min(4, members.length)));
  if (loop.length < 3) continue;

  let amount = randFloat(9_000, 42_000);
  const startDay = randInt(20, 200);

  for (let i = 0; i < loop.length; i++) {
    const from = primaryAccount(loop[i].id);
    const to = primaryAccount(loop[(i + 1) % loop.length].id);
    addTransaction(from.id, to.id, amount, startDay - i, {
      channel: 'INSTANT',
      hourOffset: 20 - i * 4,
    });
    amount = amount * randFloat(0.92, 0.99, 3);
  }
}

/* -------------------------------------------------------------------------- */
/* 6. Planted pattern C — layering / mule chains                              */
/* -------------------------------------------------------------------------- */

for (let c = 0; c < 7; c++) {
  const chain: AccountRow[] = [];
  for (let i = 0; i < 4; i++) {
    const source = c < ringMembers.length ? ringMembers[c] : customers;
    const customer = source[(i * 2 + c) % source.length];
    const acc = primaryAccount(customer.id);
    if (!chain.includes(acc)) chain.push(acc);
  }
  if (chain.length < 4) continue;

  let amount = randFloat(12_000, 60_000);
  let dayOffset = randInt(30, 300);
  let hourOffset = 22;

  for (let i = 0; i < 3; i++) {
    addTransaction(chain[i].id, chain[i + 1].id, amount, dayOffset, {
      channel: 'INSTANT',
      hourOffset,
    });
    // Each mule keeps a 7–20% cut, and moves the rest within a day or so.
    amount = amount * randFloat(0.80, 0.93, 3);
    const stepHours = randInt(3, 20);
    hourOffset -= stepHours;
    while (hourOffset < 0) {
      hourOffset += 24;
      dayOffset -= 1;
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 7. Planted pattern D — structuring (deposits under the threshold)          */
/* -------------------------------------------------------------------------- */

const cryptoMerchants = merchants.filter((m) => m.category === 'Crypto' || m.category === 'Gambling');

for (let s = 0; s < 9; s++) {
  const target = ringMembers[s % ringMembers.length]?.[0] ?? customers[s * 17];
  const targetAccount = primaryAccount(target.id);
  const deposits = randInt(9, 16);
  const startDay = randInt(25, 260);

  for (let d = 0; d < deposits; d++) {
    const from = pick(accounts);
    if (from.ownerId === target.id) continue;
    // Individually below the €10k reporting threshold; collectively far above.
    addTransaction(from.id, targetAccount.id, randFloat(1_400, 9_400), startDay - randInt(0, 18), {
      channel: 'SEPA',
    });
  }

  // The pooled money then leaves in one or two large moves to a high-risk merchant.
  addTransaction(targetAccount.id, primaryAccount(pick(customers).id).id, randFloat(28_000, 74_000), startDay - 20, {
    channel: 'INSTANT',
    merchantId: pick(cryptoMerchants).id,
  });
}

/* -------------------------------------------------------------------------- */
/* Schema                                                                     */
/* -------------------------------------------------------------------------- */

const CONSTRAINTS = [
  'CREATE CONSTRAINT customer_id IF NOT EXISTS FOR (c:Customer) REQUIRE c.id IS UNIQUE',
  'CREATE CONSTRAINT account_id IF NOT EXISTS FOR (a:Account) REQUIRE a.id IS UNIQUE',
  'CREATE CONSTRAINT transaction_id IF NOT EXISTS FOR (t:Transaction) REQUIRE t.id IS UNIQUE',
  'CREATE CONSTRAINT device_id IF NOT EXISTS FOR (d:Device) REQUIRE d.id IS UNIQUE',
  'CREATE CONSTRAINT ip_id IF NOT EXISTS FOR (i:IpAddress) REQUIRE i.id IS UNIQUE',
  'CREATE CONSTRAINT address_id IF NOT EXISTS FOR (a:Address) REQUIRE a.id IS UNIQUE',
  'CREATE CONSTRAINT phone_id IF NOT EXISTS FOR (p:PhoneNumber) REQUIRE p.id IS UNIQUE',
  'CREATE CONSTRAINT merchant_id IF NOT EXISTS FOR (m:Merchant) REQUIRE m.id IS UNIQUE',
];

const INDEXES = [
  'CREATE INDEX customer_risk IF NOT EXISTS FOR (c:Customer) ON (c.riskScore)',
  'CREATE INDEX customer_name IF NOT EXISTS FOR (c:Customer) ON (c.name)',
  'CREATE INDEX transaction_amount IF NOT EXISTS FOR (t:Transaction) ON (t.amount)',
  'CREATE INDEX transaction_time IF NOT EXISTS FOR (t:Transaction) ON (t.timestamp)',
  'CREATE INDEX device_label IF NOT EXISTS FOR (d:Device) ON (d.label)',
  'CREATE INDEX address_label IF NOT EXISTS FOR (a:Address) ON (a.label)',
  'CREATE INDEX ip_label IF NOT EXISTS FOR (i:IpAddress) ON (i.label)',
  'CREATE INDEX phone_label IF NOT EXISTS FOR (p:PhoneNumber) ON (p.label)',
];

async function applySchema() {
  console.log('→ applying constraints and indexes');
  for (const statement of [...CONSTRAINTS, ...INDEXES]) {
    try {
      await write(statement);
    } catch (err) {
      // Some engines expose a subset of the schema DDL. A missing index costs
      // performance, not correctness, so warn and carry on.
      console.warn(`  ! skipped: ${statement.split(' ').slice(0, 3).join(' ')}… (${(err as Error).message.split('\n')[0]})`);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Loading                                                                    */
/* -------------------------------------------------------------------------- */

function chunk<T>(rows: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

/** Run one static Cypher statement once per batch of `$rows`. */
async function load<T>(name: string, rows: T[], cypher: string, batchSize = 500) {
  if (rows.length === 0) return;
  const batches = chunk(rows, batchSize);
  process.stdout.write(`→ ${name}: ${rows.length} rows `);
  for (const batch of batches) {
    await write(cypher, { rows: batch });
    process.stdout.write('.');
  }
  process.stdout.write(' done\n');
}

async function wipe() {
  console.log('→ deleting existing data');
  // Deleted in bounded batches so a single transaction never exceeds the
  // memory budget of the free c0 instance.
  for (;;) {
    const [row] = await write<{ deleted: number }>(
      'MATCH (n) WITH n LIMIT 2000 DETACH DELETE n RETURN count(n) AS deleted',
    );
    if (!row || row.deleted === 0) break;
    process.stdout.write('.');
  }
  process.stdout.write(' done\n');
}

const LOAD_CUSTOMERS = `
UNWIND $rows AS row
MERGE (c:Customer {id: row.id})
SET c.name = row.name, c.email = row.email, c.country = row.country,
    c.occupation = row.occupation, c.riskScore = row.riskScore,
    c.status = row.status, c.joinedAt = date(row.joinedAt)
`;

const LOAD_ACCOUNTS = `
UNWIND $rows AS row
MATCH (owner:Customer {id: row.ownerId})
MERGE (a:Account {id: row.id})
SET a.iban = row.iban, a.type = row.type, a.status = row.status,
    a.balance = row.balance, a.openedAt = date(row.openedAt)
MERGE (owner)-[:OWNS]->(a)
`;

const LOAD_DEVICES = `
UNWIND $rows AS row
MERGE (d:Device {id: row.id})
SET d.label = row.label, d.type = row.type, d.os = row.os
`;

const LOAD_IPS = `
UNWIND $rows AS row
MERGE (i:IpAddress {id: row.id})
SET i.label = row.label, i.city = row.city, i.country = row.country
`;

const LOAD_ADDRESSES = `
UNWIND $rows AS row
MERGE (a:Address {id: row.id})
SET a.label = row.label, a.city = row.city, a.country = row.country, a.postcode = row.postcode
`;

const LOAD_PHONES = `
UNWIND $rows AS row
MERGE (p:PhoneNumber {id: row.id})
SET p.label = row.label
`;

const LOAD_MERCHANTS = `
UNWIND $rows AS row
MERGE (m:Merchant {id: row.id})
SET m.label = row.label, m.category = row.category, m.highRisk = row.highRisk
`;

const LOAD_USED_DEVICE = `
UNWIND $rows AS row
MATCH (c:Customer {id: row.customerId})
MATCH (d:Device {id: row.targetId})
MERGE (c)-[r:USED_DEVICE]->(d)
SET r.sessions = row.sessions,
    r.firstSeen = datetime(row.firstSeen),
    r.lastSeen = datetime(row.lastSeen)
`;

const LOAD_LOGGED_IN_FROM = `
UNWIND $rows AS row
MATCH (c:Customer {id: row.customerId})
MATCH (i:IpAddress {id: row.targetId})
MERGE (c)-[r:LOGGED_IN_FROM]->(i)
SET r.sessions = row.sessions
`;

const LOAD_LIVES_AT = `
UNWIND $rows AS row
MATCH (c:Customer {id: row.customerId})
MATCH (a:Address {id: row.targetId})
MERGE (c)-[r:LIVES_AT]->(a)
SET r.since = date(row.since)
`;

const LOAD_HAS_PHONE = `
UNWIND $rows AS row
MATCH (c:Customer {id: row.customerId})
MATCH (p:PhoneNumber {id: row.targetId})
MERGE (c)-[r:HAS_PHONE]->(p)
SET r.verified = row.verified
`;

const LOAD_TRANSACTIONS = `
UNWIND $rows AS row
MATCH (from:Account {id: row.from})
MATCH (to:Account {id: row.to})
MERGE (t:Transaction {id: row.id})
SET t.amount = row.amount, t.currency = row.currency,
    t.channel = row.channel, t.timestamp = datetime(row.timestamp)
MERGE (from)-[:SENT]->(t)
MERGE (t)-[:RECEIVED_BY]->(to)
FOREACH (mid IN CASE WHEN row.merchantId IS NULL THEN [] ELSE [row.merchantId] END |
  MERGE (m:Merchant {id: mid})
  MERGE (t)-[:AT_MERCHANT]->(m)
)
`;

const COUNT_SUMMARY = `
MATCH (n)
WITH labels(n)[0] AS label, count(n) AS count
RETURN label, count
ORDER BY count DESC
`;

/* -------------------------------------------------------------------------- */
/* Entry point                                                                */
/* -------------------------------------------------------------------------- */

async function main() {
  const reset = process.argv.includes('--reset');

  console.log('GraphGuard seed');
  console.log('---------------');
  console.log(`generated: ${customers.length} customers, ${accounts.length} accounts, ${transactions.length} transactions`);
  console.log(`planted:   ${ringMembers.length} identity rings, 6 circular flows, 7 mule chains, 9 structuring cases\n`);

  await applySchema();
  if (reset) await wipe();

  await load('customers', customers, LOAD_CUSTOMERS);
  await load('devices', devices, LOAD_DEVICES);
  await load('ip addresses', ips, LOAD_IPS);
  await load('addresses', addresses, LOAD_ADDRESSES);
  await load('phone numbers', phones, LOAD_PHONES);
  await load('merchants', merchants, LOAD_MERCHANTS);
  await load('accounts', accounts, LOAD_ACCOUNTS, 400);
  await load('USED_DEVICE', usedDevice, LOAD_USED_DEVICE, 400);
  await load('LOGGED_IN_FROM', loggedInFrom, LOAD_LOGGED_IN_FROM, 400);
  await load('LIVES_AT', livesAt, LOAD_LIVES_AT, 400);
  await load('HAS_PHONE', hasPhone, LOAD_HAS_PHONE, 400);
  await load('transactions', transactions, LOAD_TRANSACTIONS, 200);

  console.log('\nLoaded. Node counts by label:');
  const summary = await read<{ label: string; count: number }>(COUNT_SUMMARY);
  for (const row of summary) console.log(`  ${row.label.padEnd(14)} ${row.count}`);
}

main()
  .then(() => console.log('\n✔ Seed complete.'))
  .catch((err) => {
    if (err instanceof DbError) {
      console.error(`\n✖ ${err.kind}: ${err.message}`);
      console.error(`  ${err.hint}`);
    } else {
      console.error('\n✖ Seed failed:', err);
    }
    process.exitCode = 1;
  })
  .finally(() => closeDriver());
