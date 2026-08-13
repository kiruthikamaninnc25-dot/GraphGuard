/**
 * Smoke test — runs every query in src/lib/queries.ts once against the live
 * instance and reports row counts and timings.
 *
 *   npm run verify
 *
 * Useful after seeding, after changing a query, and as the first thing to run
 * when the app misbehaves: it separates "the database/query is wrong" from
 * "the UI is wrong".
 */

import { config as loadEnv } from 'dotenv';
loadEnv({ path: '.env.local' });
loadEnv({ path: '.env' });

import { closeDriver, checkHealth, DbError } from '../src/lib/db';
import * as q from '../src/lib/queries';

type Check = { name: string; run: () => Promise<unknown> };

async function main() {
  const health = await checkHealth();
  if (!health.ok) {
    console.error(`✖ ${health.kind}: ${health.message}`);
    console.error(`  ${health.hint}`);
    process.exitCode = 1;
    return;
  }
  console.log(`✔ connected (${health.latencyMs}ms)\n`);

  // A known customer id to exercise the per-customer queries. Falls back
  // gracefully if the database has not been seeded yet.
  const picker = await q.getCustomerPicker(2);
  const sampleId = picker[0]?.id;
  const otherId = picker[1]?.id;

  const checks: Check[] = [
    { name: 'Q1  stats', run: () => q.getStats() },
    { name: 'Q2  search "a"', run: () => q.searchCustomers('a', 10) },
    { name: 'Q12 top risk', run: () => q.getTopRisk(10) },
    { name: 'Q5  detect rings', run: () => q.detectRings(3, 20) },
    { name: 'Q6  money cycles', run: () => q.findMoneyCycles(50, 60, 10) },
    { name: 'Q7  mule chains', run: () => q.findMuleChains(5000, 72, 0.7, 10) },
    { name: 'Q8  structuring', run: () => q.findStructuring(9500, 6, 10) },
  ];

  if (sampleId) {
    checks.push(
      { name: `Q3  profile ${sampleId}`, run: () => q.getCustomerProfile(sampleId) },
      { name: `Q4  shared identity`, run: () => q.getSharedIdentityPeers(sampleId, 20) },
      { name: `Q10 neighbourhood d2`, run: () => q.getNeighbourhood(sampleId, 2, 100) },
    );
  }
  if (sampleId && otherId) {
    checks.push({ name: 'Q9  shortest path', run: () => q.findShortestPath(sampleId, otherId) });
  }

  let failures = 0;

  for (const check of checks) {
    const started = Date.now();
    try {
      const result = await check.run();
      const elapsed = Date.now() - started;
      const size = Array.isArray(result) ? `${result.length} rows` : result ? '1 row' : 'no rows';
      console.log(`  ✔ ${check.name.padEnd(26)} ${size.padEnd(10)} ${elapsed}ms`);
    } catch (err) {
      failures++;
      const message = err instanceof DbError ? `${err.kind}: ${err.message}` : String(err);
      console.log(`  ✖ ${check.name.padEnd(26)} ${message}`);
    }
  }

  console.log(failures === 0 ? '\n✔ All queries passed.' : `\n✖ ${failures} query/queries failed.`);
  if (failures > 0) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error('✖', err);
    process.exitCode = 1;
  })
  .finally(() => closeDriver());
