import type { NextRequest } from 'next/server';
import { handle, intParam } from '@/lib/api';
import { getRingSubgraph } from '@/lib/queries';
import { mergePaths } from '@/lib/graph';

export const dynamic = 'force-dynamic';

/**
 * GET /api/rings/subgraph?shared=<identifier label>
 *
 * The members of one detected ring plus everything they have in common, ready
 * to draw.
 */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const sharedValue = (url.searchParams.get('shared') ?? '').trim();
  const limit = intParam(url, 'limit', 200, 20, 500);

  return handle(async () => {
    if (!sharedValue) return { nodes: [], edges: [] };
    return mergePaths(await getRingSubgraph(sharedValue, limit));
  });
}
