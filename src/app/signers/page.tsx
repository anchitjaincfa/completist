import type { Metadata } from 'next';
import Link from 'next/link';

import { closingWindows } from '@/lib/data/views';
import { sorted } from '@/lib/core/order';
import type { Signer } from '@/lib/domain/types';
import { world } from '@/lib/world';
import { MoneyShort, Pct, SimBadge } from '@/lib/ui/format';
import { Badge, StatTile } from '@/lib/ui/primitives';
import {
  applyFilter,
  Callout,
  DirectoryPage,
  firstParam,
  routeHref,
  type DirectoryColumn,
} from '@/lib/ui/directory';

import {
  BY_URGENCY,
  missingFromCount,
  STATUS_LABEL,
  STATUS_ORDER,
  STATUS_TONE,
  WindowCell,
  windowStateOf,
} from './signer-window';

export const metadata: Metadata = {
  title: 'Signers',
  description:
    'Every signer in the simulated world, ordered by how soon their signing window shuts. Tier, status, typical fee, refusal hazard and the standalone value of the signature.',
};

const TIER_LABEL = {
  GRAIL: 'Grail',
  PRINCIPAL: 'Principal',
  SUPPORTING: 'Supporting',
  CREW: 'Crew',
} as const;

const COLUMNS: readonly DirectoryColumn<Signer>[] = [
  {
    key: 'name',
    header: 'Signer',
    cellClassName: 'min-w-[13rem] max-w-[20rem] whitespace-normal',
    render: (signer) => (
      <Link
        href={routeHref(`/signers/${signer.id}`)}
        className="font-medium text-ink no-underline hover:text-accent-ink hover:underline decoration-accent/40 underline-offset-2"
      >
        {signer.name}
      </Link>
    ),
  },
  {
    key: 'tier',
    header: 'Tier',
    render: (signer) => (
      <Badge variant={signer.tier === 'GRAIL' ? 'info' : 'neutral'}>{TIER_LABEL[signer.tier]}</Badge>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    render: (signer) => (
      <Badge variant={STATUS_TONE[signer.status]}>{STATUS_LABEL[signer.status]}</Badge>
    ),
  },
  {
    key: 'window',
    header: 'Window',
    cellClassName: 'min-w-[13rem] whitespace-normal',
    render: (signer) => <WindowCell signer={signer} />,
  },
  {
    key: 'fee',
    header: 'Typical fee',
    numeric: true,
    render: (signer) =>
      signer.typicalFeeCents === 0 ? (
        <span className="text-ink-faint">not quotable</span>
      ) : (
        <MoneyShort cents={signer.typicalFeeCents} />
      ),
  },
  {
    key: 'refusal',
    header: 'Refusal hazard',
    numeric: true,
    render: (signer) => <Pct ppm={signer.refusalHazardPpm} className="text-ink-muted" />,
  },
  {
    key: 'value',
    header: 'Standalone value',
    numeric: true,
    render: (signer) => <MoneyShort cents={signer.standaloneValueCents} />,
  },
  {
    key: 'missing',
    header: 'Missing from',
    numeric: true,
    render: (signer) => {
      const count = missingFromCount(signer);
      if (count === 0) return <span className="text-ink-faint">&mdash;</span>;
      return (
        <span className={count > 0 && windowStateOf(signer).kind !== 'OPEN' ? 'text-caution' : ''}>
          {count}
        </span>
      );
    },
  },
];

export default async function SignersPage({ searchParams }: PageProps<'/signers'>) {
  const query = await searchParams;
  const rows = sorted(world.signers, BY_URGENCY);

  const { visible, filters } = applyFilter(rows, {
    basePath: '/signers',
    param: 'status',
    active: firstParam(query.status),
    allLabel: 'All signers',
    options: STATUS_ORDER.map((status) => ({ key: status, label: STATUS_LABEL[status] })),
    match: (signer, key) => signer.status === key,
  });

  const windows = closingWindows();
  const valueAtRisk = windows.reduce((sum, w) => sum + w.valueAtRiskCents, 0);
  const closingWithinYear = windows.filter((w) => w.daysRemaining <= 365).length;
  const permanentlyClosed = rows.filter(
    (s) => s.status === 'DECEASED' || s.status === 'RETIRED',
  ).length;

  return (
    <DirectoryPage<Signer>
      eyebrow="Closing windows"
      title="Every signature has an expiry nobody sets and nobody can extend"
      description={
        <>
          <p>
            This is the clock the rest of the product runs against. A signer is not a name on a
            roster; they are a window that is open, narrowing, locked to one channel, or shut for
            good. The list is ordered by urgency rather than alphabetically, because the row that
            matters is the one about to disappear.
          </p>
          <p className="mt-2.5">
            Ordered: closing windows first, by days remaining; then signers reachable through only
            one route; then the unconstrained; then the ones already gone.
          </p>
        </>
      }
      filterLabel="Filter signers by status"
      filters={filters}
      lede={
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label="Signers in the world" value={rows.length} />
          <StatTile
            label="Windows closing inside 12 months"
            value={closingWithinYear}
            deltaTone="negative"
            footnote="Counted only where the book actually holds an item waiting on that signature."
          />
          <StatTile
            label="Windows already shut"
            value={permanentlyClosed}
            footnote="Retired or deceased. No fee reopens these."
          />
          <StatTile
            label="Value at risk"
            value={<MoneyShort cents={valueAtRisk} />}
            deltaTone="negative"
            footnote={
              <span className="inline-flex flex-wrap items-center gap-1.5">
                Standalone value of signatures the book still needs from closing windows.{' '}
                <SimBadge />
              </span>
            }
          />
        </div>
      }
      tableTitle="Signer directory"
      tableMeta={`${visible.length} of ${rows.length}`}
      caption="Signers by window urgency, with tier, status, fee, refusal hazard and standalone value"
      columns={COLUMNS}
      rows={visible}
      rowKey={(signer) => signer.id as string}
      rowClassName={(signer) =>
        windowStateOf(signer).kind === 'CLOSING' ? 'bg-caution-soft/40' : undefined
      }
      emptyTitle="No signers in this status"
      emptyBody="Nobody in the simulated world currently carries that lifecycle state. Clear the filter to see the full directory."
      footnote={
        <span className="inline-flex flex-wrap items-center gap-1.5">
          Fees, hazards and values are invented and internally consistent, not observed. Countdowns
          run against the world clock, not your computer&rsquo;s. <SimBadge />
        </span>
      }
    >
      <div className="mt-8">
        <Callout tone="negative" title="What a closed window costs">
          <p>
            A retired or deceased signer does not make a set expensive. It makes the set{' '}
            <strong>impossible</strong>: no budget, no channel and no runner completes it, ever.
            That is precisely why an already-complete example carries a scarcity premium — the
            population of finished examples can only shrink from here, and nothing new can enter it.
          </p>
        </Callout>
      </div>
    </DirectoryPage>
  );
}
