import { DbError } from './db';

export type Safe<T> =
  | { ok: true; data: T }
  | { ok: false; message: string; hint: string; kind: string };

/**
 * Run a query for a Server Component without letting a database outage take
 * the whole page down.
 *
 * Pages call this instead of awaiting queries directly, so a single failing
 * panel renders an inline error while the rest of the page still works. The
 * route-level error boundary in `app/error.tsx` remains the backstop for
 * anything this does not catch.
 */
export async function safe<T>(fn: () => Promise<T>): Promise<Safe<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    if (err instanceof DbError) {
      return { ok: false, message: err.message, hint: err.hint, kind: err.kind };
    }
    console.error('[safe] unexpected error:', err);
    return {
      ok: false,
      message: 'The query did not complete.',
      hint: 'Check the server logs for the underlying error.',
      kind: 'unknown',
    };
  }
}
