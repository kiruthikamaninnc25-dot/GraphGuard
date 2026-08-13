import { getCustomerPicker } from '@/lib/queries';
import { safe } from '@/lib/safe';
import PathFinder from '@/components/PathFinder';
import { EmptyState, ErrorState } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default async function PathsPage() {
  const people = await safe(() => getCustomerPicker(400));

  return (
    <main className="page">
      <header className="page-head">
        <div className="eyebrow">Money movement</div>
        <h1>Connection finder</h1>
        <p>
          Two names come up in the same report and nobody knows whether they are related. This finds
          the shortest chain of relationships between them — through shared devices, shared
          addresses, or a sequence of transfers — without you having to say in advance what kind of
          link to look for.
        </p>
      </header>

      {!people.ok ? (
        <ErrorState title="Customer list unavailable" message={people.message} hint={people.hint} />
      ) : people.data.length < 2 ? (
        <section className="card">
          <EmptyState
            title="Not enough customers"
            message="At least two customers are needed to search for a connection. Run the seed script to load the demo dataset."
          />
        </section>
      ) : (
        <PathFinder people={people.data} />
      )}
    </main>
  );
}
