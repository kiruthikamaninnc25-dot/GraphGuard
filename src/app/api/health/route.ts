import { NextResponse } from 'next/server';
import { checkHealth } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** Liveness probe used by the connection banner in the header. */
export async function GET() {
  const health = await checkHealth();
  return NextResponse.json(health, { status: health.ok ? 200 : 503 });
}
