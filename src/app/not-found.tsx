import Link from 'next/link';
import { EmptyState } from '@/components/ui';

export default function NotFound() {
  return (
    <main className="page">
      <EmptyState
        title="Not found"
        message="That record does not exist in the graph. It may have been removed, or the id may be mistyped."
        action={
          <Link href="/customers" className="btn" style={{ marginTop: 8 }}>
            Back to customers
          </Link>
        }
      />
    </main>
  );
}
