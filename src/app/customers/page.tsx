import { getTopRisk } from '@/lib/queries';
import { safe } from '@/lib/safe';
import CustomerSearch from '@/components/CustomerSearch';
import { ErrorState } from '@/components/ui';
import type { SearchHit } from '@/lib/queries';

export const dynamic = 'force-dynamic';

export default async function CustomersPage() {
  // The default list is the riskiest customers, so the page is useful before
  // the analyst has typed anything.
  const initial = await safe(() => getTopRisk(25));

  return (
    <main className="page">
      <header className="page-head">
        <div className="eyebrow">Investigate</div>
        <h1>Customers</h1>
        <p>
          Open a customer to see their accounts, the identifiers they touch, everyone who shares one
          of those identifiers with them, and their neighbourhood in the graph.
        </p>
      </header>

      {initial.ok ? (
        <CustomerSearch
          initial={initial.data.map<SearchHit>((c) => ({
            id: c.id,
            name: c.name,
            email: c.email,
            country: c.country,
            riskScore: c.riskScore,
            status: c.status,
            accounts: c.accounts,
          }))}
        />
      ) : (
        <ErrorState title="Customer list unavailable" message={initial.message} hint={initial.hint} />
      )}
    </main>
  );
}
