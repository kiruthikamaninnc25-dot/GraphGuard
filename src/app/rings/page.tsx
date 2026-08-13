import { detectRings } from '@/lib/queries';
import { safe } from '@/lib/safe';
import RingExplorer from '@/components/RingExplorer';
import { ErrorState } from '@/components/ui';

export const dynamic = 'force-dynamic';

/** Clamp the threshold coming from the query string. */
function readThreshold(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return 3;
  return Math.min(8, Math.max(2, parsed));
}

export default async function RingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const minMembers = readThreshold(params.min);

  const rings = await safe(() => detectRings(minMembers, 60));

  return (
    <main className="page">
      <header className="page-head">
        <div className="eyebrow">Investigate</div>
        <h1>Identity rings</h1>
        <p>
          A device fingerprint, a home address, a phone number or an IP address that several
          supposedly unrelated customers all point at. One shared identifier is a coincidence; a
          cluster of four people behind the same handset, opening accounts within weeks of each
          other, is a ring.
        </p>
      </header>

      {/* Threshold control — a plain GET form, so the page is shareable by URL
          and works without client-side state. */}
      <form className="toolbar" method="get">
        <div className="field">
          <label htmlFor="min">Minimum cluster size</label>
          <select id="min" name="min" defaultValue={String(minMembers)}>
            {[2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>
                {n} customers or more
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn btn-primary">
          Apply
        </button>
        <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-dim)', maxWidth: '40ch' }}>
          Two customers sharing an address is usually a household. Three or more is where it starts
          to look organised.
        </p>
      </form>

      {rings.ok ? (
        <RingExplorer rings={rings.data} />
      ) : (
        <ErrorState title="Ring detection unavailable" message={rings.message} hint={rings.hint} />
      )}
    </main>
  );
}
