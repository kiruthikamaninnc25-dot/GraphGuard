/**
 * Shared plumbing for route handlers.
 *
 * Every handler is wrapped so that a database failure becomes a predictable
 * JSON body with a sensible HTTP status, instead of an opaque 500 with a stack
 * trace. The client renders `error` and `hint` directly.
 */

import { NextResponse } from 'next/server';
import { DbError } from './db';

export interface ApiError {
  error: string;
  hint: string;
  kind: string;
}

export async function handle<T>(fn: () => Promise<T>): Promise<NextResponse<T | ApiError>> {
  try {
    return NextResponse.json(await fn());
  } catch (err) {
    if (err instanceof DbError) {
      return NextResponse.json(
        { error: err.message, hint: err.hint, kind: err.kind },
        { status: err.status },
      );
    }
    console.error('[api] unhandled error:', err);
    return NextResponse.json(
      {
        error: 'Something went wrong while querying the graph.',
        hint: 'Check the server logs for details.',
        kind: 'unknown',
      },
      { status: 500 },
    );
  }
}

/** Read an integer query param, clamped to a safe range. */
export function intParam(
  url: URL,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = url.searchParams.get(name);
  if (raw === null) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

/** Read a float query param, clamped to a safe range. */
export function floatParam(
  url: URL,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = url.searchParams.get(name);
  if (raw === null) return fallback;
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}
