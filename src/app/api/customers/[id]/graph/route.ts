import type { NextRequest } from 'next/server';
import { handle, intParam } from '@/lib/api';
import { getNeighbourhood, type Depth } from '@/lib/queries';
import { mergePaths } from '@/lib/graph';

export const dynamic = 'force-dynamic';

/**
 * GET /api/customers/<id>/graph?depth=1|2|3
 *
 * Returns the customer's neighbourhood already merged into a node/edge set,
 * so the browser does no graph assembly of its own.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const url = new URL(request.url);
  const depth = intParam(url, 'depth', 2, 1, 3) as Depth;
  const limit = intParam(url, 'limit', 220, 20, 600);

  return handle(async () => {
    const paths = await getNeighbourhood(id, depth, limit);
    return { customerId: id, depth, ...mergePaths(paths) };
  });
}
