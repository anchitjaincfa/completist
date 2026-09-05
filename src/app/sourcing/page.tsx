import type { Metadata } from 'next';
import Link from 'next/link';

import { allBuyBox } from '@/lib/data/views';
import type { Cents } from '@/lib/core/money';
import type { BuyBoxScore, BuyVerdict } from '@/lib/domain/results';
import type { Listing, RecognizedSet, Signer } from '@/lib/domain/types';
import { propertyById, signerById, world } from '@/lib/world';
import { DateShort, Money, MoneyShort, SimBadge } from '@/lib/ui/format';
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  StatTile,
  type BadgeVariant,
} from '@/lib/ui/primitives';
import {
  applyFilter,
  Callout,
  DirectoryPage,
  enumLabel,
  firstParam,
  routeHref,
  type DirectoryColumn,
} from '@/lib/ui/directory';

export const metadata: Metadata = {
  title: 'Sourcing',
  description:
    'The buy box: every listing scored against what the completed set is worth, what completing it costs, and whether the seller has priced a partially-signed item as a single-signature one.',
};

const VERDICT_LABEL: Readonly<Record<BuyVerdict, string>> = {
  BUY_AT_ASK: 'Buy at ask',
  BID_UP_TO: 'Bid up to',
  PASS: 'Pass',
};

const VERDICT_TONE: Readonly<Record<BuyVerdict, BadgeVariant>> = {
  BUY_AT_ASK: 'positive',
  BID_UP_TO: 'caution',
  PASS: 'negative',
};

const RISK_TONE = {
  LOW: 'positive',
  MEDIUM: 'caution',
  HIGH: 'negative',
} as const;

/* ------------------------------------------------------------------- rows */

interface SourcingRow {
  readonly score: BuyBoxScore;
  readonly listing: Listing;
  readonly propertyTitle: string;
  readonly set: RecognizedSet | null;
  readonly missing: readonly Signer[];
  /** Missing members whose window is already shut. The instructive case. */
  readonly blockers: readonly Signer[];
}

/**
 * The set the buy box scores against is the FIRST recognized set for the
 * property, matching `buyBoxFor` exactly. Recomputing the membership here
 * rather than string-matching the reason codes is deliberate: a reason code is
 * prose for a reader, and prose is not a join key.
 */
function sourcingRows(): readonly SourcingRow[] {
  const rows: SourcingRow[] = [];

  for (const score of allBuyBox()) {
    const listing = world.listings.find((l) => (l.id as string) === score.listingId);
    if (listing === undefined) continue;

    const property = propertyById(listing.propertyId);
    const set = world.sets.filter((s) => s.propertyId === listing.propertyId)[0] ?? null;
    const claimed = new Set(listing.claimedSigners.map((id) => id as string));

    const missing: Signer[] = [];
    if (set !== null) {
      for (const member of set.members) {
        if (claimed.has(member as string)) continue;
        const signer = signerById(member);
        if (signer !== undefined) missing.push(signer);
      }
    }

    rows.push({
      score,
      listing,
      propertyTitle: property?.title ?? (listing.propertyId as string),
      set,
      missing,
      blockers: missing.filter(
        (signer) => signer.status === 'DECEASED' || signer.status === 'RETIRED',
      ),
    });
  }

  return rows;
}

/* ---------------------------------------------------------------- columns */

function DeltaCents({ cents }: { cents: Cents }) {
  const tone = cents > 0 ? 'text-positive' : cents < 0 ? 'text-negative' : 'text-ink-muted';
  return (
    <span className={`font-medium ${tone}`}>
      {cents > 0 ? '+' : ''}
      <MoneyShort cents={cents} />
    </span>
  );
}

const COLUMNS: readonly DirectoryColumn<SourcingRow>[] = [
  {
    key: 'verdict',
    header: 'Verdict',
    cellClassName: 'whitespace-nowrap',
    render: (row) => (
      <>
        <Badge variant={VERDICT_TONE[row.score.verdict]}>
          {VERDICT_LABEL[row.score.verdict]}
        </Badge>
        {row.score.maxBidCents !== null ? (
          <span className="mt-1 block text-xs text-ink-muted">
            to <MoneyShort cents={row.score.maxBidCents} />
          </span>
        ) : null}
      </>
    ),
  },
  {
    key: 'listing',
    header: 'Listing',
    cellClassName: 'min-w-[20rem] max-w-[30rem] whitespace-normal',
    render: (row) => (
      <>
        <span className="font-medium">{row.listing.title}</span>
        <span className="mt-0.5 block text-xs text-ink-muted">
          {row.propertyTitle} · {enumLabel(row.listing.format)} ·{' '}
          {enumLabel(row.listing.objectCondition)} · {row.listing.venue} ·{' '}
          <DateShort day={row.listing.listedOn} />
        </span>
      </>
    ),
  },
  {
    key: 'coverage',
    header: 'Signed of set',
    numeric: true,
    render: (row) =>
      row.set === null ? (
        <span className="text-ink-faint">&mdash;</span>
      ) : (
        <span>
          {row.set.members.length - row.missing.length}
          <span className="text-ink-faint"> / {row.set.members.length}</span>
        </span>
      ),
  },
  {
    key: 'ask',
    header: 'Ask',
    numeric: true,
    render: (row) => <MoneyShort cents={row.score.askCents} />,
  },
  {
    key: 'completed',
    header: 'Completed value',
    numeric: true,
    render: (row) => <MoneyShort cents={row.score.projectedCompletedCents} />,
  },
  {
    key: 'cost',
    header: 'Completion cost',
    numeric: true,
    render: (row) =>
      row.score.completionCostCents === null ? (
        <span className="text-negative">Impossible</span>
      ) : (
        <MoneyShort cents={row.score.completionCostCents} />
      ),
  },
  {
    key: 'mispricing',
    header: 'Mispricing',
    numeric: true,
    render: (row) => <DeltaCents cents={row.score.mispricingCents} />,
  },
  {
    key: 'competition',
    header: 'Competition',
    render: (row) => (
      <>
        <Badge variant={RISK_TONE[row.score.competitionRisk]}>
          {enumLabel(row.score.competitionRisk)}
        </Badge>
        <span className="mt-1 block text-xs text-ink-muted">
          {row.listing.competingWatchers} watching
        </span>
      </>
    ),
  },
  {
    key: 'reasons',
    header: 'Reason codes',
    cellClassName: 'min-w-[20rem] max-w-[32rem] whitespace-normal',
    render: (row) => (
      <ul className="flex flex-col gap-1">
        {row.score.reasonCodes.map((reason) => (
          <li key={reason} className="text-xs leading-5 text-ink-muted">
            {reason}
          </li>
        ))}
      </ul>
    ),
  },
];

const VERDICT_OPTIONS = [
  { key: 'BUY_AT_ASK', label: 'Buy at ask' },
  { key: 'BID_UP_TO', label: 'Bid up to' },
  { key: 'PASS', label: 'Pass' },
  { key: 'BLOCKED', label: 'Blocked by a closed window' },
] as const;

/* -------------------------------------------------------------------- page */

export default async function SourcingPage({ searchParams }: PageProps<'/sourcing'>) {
  const query = await searchParams;
  const rows = sourcingRows();

  const { visible, filters } = applyFilter(rows, {
    basePath: '/sourcing',
    param: 'verdict',
    active: firstParam(query.verdict),
    allLabel: 'All listings',
    options: VERDICT_OPTIONS.map((option) => ({ key: option.key, label: option.label })),
    match: (row, key) =>
      key === 'BLOCKED' ? row.blockers.length > 0 : row.score.verdict === key,
  });

  const buys = rows.filter((row) => row.score.verdict === 'BUY_AT_ASK');
  const bids = rows.filter((row) => row.score.verdict === 'BID_UP_TO');
  const passes = rows.filter((row) => row.score.verdict === 'PASS');
  const blocked = rows.filter((row) => row.blockers.length > 0);
  const capturable = [...buys, ...bids].reduce((sum, row) => sum + row.score.mispricingCents, 0);

  return (
    <DirectoryPage<SourcingRow>
      eyebrow="The buy box"
      title="Sellers price a partially-signed item as a signed item"
      description={
        <>
          <p>
            That is the whole arbitrage. A listing says &ldquo;signed poster&rdquo; and prices the
            fact of a signature; the market pays for a <em>set</em>, and pays a step change at
            closure. A four-of-five example listed at the price of a one-of-five example is not a
            bargain on a poster — it is a cheap option on the fifth signature.
          </p>
          <p className="mt-2.5">
            Ordered by mispricing. Completion cost is a fee band per missing signature plus
            logistics, and the maximum bid concedes half the edge, because a desk that bids its full
            edge has no edge.
          </p>
        </>
      }
      filterLabel="Filter listings by verdict"
      filters={filters}
      lede={
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile
            label="Buy at ask"
            value={buys.length}
            deltaTone="positive"
            footnote="Mispricing exceeds the ask outright."
          />
          <StatTile
            label="Bid up to"
            value={bids.length}
            footnote="Worth owning at a price, not at this one."
          />
          <StatTile
            label="Pass"
            value={passes.length}
            deltaTone="negative"
            footnote={`${blocked.length} of them because a signer's window is already shut.`}
          />
          <StatTile
            label="Edge on the actionable rows"
            value={<MoneyShort cents={capturable} />}
            deltaTone="positive"
            footnote={
              <span className="inline-flex flex-wrap items-center gap-1.5">
                Before competition, refusals, custody loss and the buyer&rsquo;s premium at exit.{' '}
                <SimBadge />
              </span>
            }
          />
        </div>
      }
      tableTitle="Buy box"
      tableMeta={`${visible.length} of ${rows.length}`}
      caption="Listings scored by verdict, ask, projected completed value, completion cost and mispricing"
      columns={COLUMNS}
      rows={visible}
      rowKey={(row) => row.score.listingId}
      rowClassName={(row) =>
        row.score.verdict === 'BUY_AT_ASK'
          ? 'bg-positive-soft/40'
          : row.score.verdict === 'PASS'
            ? 'bg-negative-soft/40'
            : undefined
      }
      emptyTitle="No listings match that verdict"
      emptyBody="Nothing on the radar scores that way right now. Clear the filter to see every listing."
      footnote={
        <span className="inline-flex flex-wrap items-center gap-1.5">
          Projected completed value is the sum of standalone signature values for the whole
          recognized set plus its closure premium. It is a ceiling, not a forecast: it assumes every
          missing signature is obtained clean and at witnessed tier. <SimBadge />
        </span>
      }
    >
      <section aria-labelledby="passes" className="mt-10">
        <h2 id="passes" className="font-display text-xl leading-tight font-semibold text-ink">
          The passes are the instructive rows
        </h2>
        <p className="mt-2 max-w-prose text-sm leading-6 text-ink-muted">
          A buy box that only shows what to buy is a shopping list. These listings look like the
          good ones — high signature counts, real properties, active watcher interest — and they are
          uncompletable at any price, because a member of the set no longer signs. The seller is
          pricing an option that has already expired.
        </p>

        {blocked.length === 0 ? (
          <Card className="mt-6">
            <CardBody className="text-ink-muted">
              No listing on the radar is blocked by a closed window right now.
            </CardBody>
          </Card>
        ) : (
          <div className="mt-6 grid gap-4 lg:grid-cols-2">
            {blocked.map((row) => (
              <Card key={row.score.listingId} ariaLabel={row.listing.title}>
                <CardHeader>
                  <CardTitle>{row.listing.title}</CardTitle>
                  <Badge variant="negative">Never completable</Badge>
                </CardHeader>
                <CardBody>
                  <p className="text-sm leading-6 text-ink-muted">
                    Asking <Money cents={row.score.askCents} /> against a completed set worth{' '}
                    <Money cents={row.score.projectedCompletedCents} />, with{' '}
                    {row.listing.competingWatchers} watchers. The gap looks like the edge. It is
                    not.
                  </p>

                  <ul className="mt-3 flex flex-col gap-2">
                    {row.blockers.map((signer) => (
                      <li
                        key={signer.id as string}
                        className="rounded-xs border border-negative/40 bg-negative-soft px-3 py-2 text-sm leading-6"
                      >
                        <Link
                          href={routeHref(`/signers/${signer.id as string}`)}
                          className="font-medium text-ink no-underline hover:text-accent-ink hover:underline decoration-accent/40 underline-offset-2"
                        >
                          {signer.name}
                        </Link>{' '}
                        is {signer.status === 'DECEASED' ? 'deceased' : 'retired from signing'}
                        {signer.windowClosedOn !== null ? (
                          <>
                            {' '}
                            since <DateShort day={signer.windowClosedOn} />
                          </>
                        ) : null}
                        . This position on the object can never be filled.
                      </li>
                    ))}
                  </ul>

                  {row.set !== null ? (
                    <p className="mt-3 text-xs leading-5 text-ink-faint">
                      Scored against <span className="text-ink-muted">{row.set.name}</span> —{' '}
                      {row.set.members.length - row.missing.length} of {row.set.members.length}{' '}
                      present as listed.
                    </p>
                  ) : null}
                </CardBody>
              </Card>
            ))}
          </div>
        )}
      </section>

      <div className="mt-8">
        <Callout tone="caution" title="What the buy box does not price">
          <p>
            Competition risk is a watcher count, not a bidding model. Completion cost assumes a
            plan exists — the planner may still return a route that runs past a deadline, or none at
            all. And nothing here charges for the custody exposure of shipping an irreplaceable
            object to a promoter three times.{' '}
            <Link
              href="/runners"
              className="text-accent-ink underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
            >
              That risk is priced on the runner register
            </Link>
            .
          </p>
        </Callout>
      </div>
    </DirectoryPage>
  );
}
