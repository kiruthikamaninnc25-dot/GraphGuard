'use client';

/**
 * Route-level error boundary.
 *
 * Server Components throw `DbError` when CognoDB cannot be reached; Next
 * scrubs the message in production builds, so the copy here stays generic and
 * points the reader at the connection banner, which carries the specific
 * diagnosis.
 */

import { useEffect } from 'react';
import { ErrorState } from '@/components/ui';

export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[route error]', error);
  }, [error]);

  return (
    <main className="page">
      <ErrorState
        title="This view could not be loaded"
        message="The query behind this page did not complete. The database may be unreachable or still starting up."
        hint="The banner at the top of the page shows the live connection status. If it is red, check COGNODB_URI and COGNODB_PASSWORD, then retry."
        action={
          <button type="button" className="btn btn-primary" onClick={reset} style={{ marginTop: 8 }}>
            Try again
          </button>
        }
      />
    </main>
  );
}
