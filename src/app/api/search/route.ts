import type { NextRequest } from 'next/server';
import { handle, intParam } from '@/lib/api';
import { searchCustomers } from '@/lib/queries';

export const dynamic = 'force-dynamic';

/** GET /api/search?q=<term>&limit=<n> — type-ahead over the customer book. */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const term = (url.searchParams.get('q') ?? '').trim();
  const limit = intParam(url, 'limit', 20, 1, 100);

  return handle(async () => {
    if (term.length === 0) return { term, results: [] };
    return { term, results: await searchCustomers(term, limit) };
  });
}
