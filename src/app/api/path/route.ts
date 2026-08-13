import type { NextRequest } from 'next/server';
import { handle } from '@/lib/api';
import { findShortestPath } from '@/lib/queries';
import { mergePaths } from '@/lib/graph';

export const dynamic = 'force-dynamic';

/**
 * GET /api/path?from=<customerId>&to=<customerId>
 *
 * The shortest chain of relationships connecting two customers, whatever it
 * happens to be made of. Returns `found: false` when no path exists within the
 * hop limit rather than erroring — "not connected" is a real answer.
 */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const fromId = (url.searchParams.get('from') ?? '').trim();
  const toId = (url.searchParams.get('to') ?? '').trim();

  return handle(async () => {
    if (!fromId || !toId) {
      return { found: false, reason: 'Pick two customers to compare.', nodes: [], edges: [] };
    }
    if (fromId === toId) {
      return { found: false, reason: 'Pick two different customers.', nodes: [], edges: [] };
    }

    const row = await findShortestPath(fromId, toId);
    if (!row?.path) {
      return {
        found: false,
        reason: 'No connection within 8 hops. These two customers are unrelated in the data we hold.',
        nodes: [],
        edges: [],
      };
    }

    return {
      found: true,
      hops: row.path.length,
      steps: row.path.relationships.map((r) => r.type),
      ...mergePaths([row]),
    };
  });
}
