import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import type { CaseId } from '@/lib/core/ids';
import type { Cents } from '@/lib/core/money';
import type { CaseOutcome } from '@/lib/domain/types';
import {
  CHANNEL_LABEL,
  closedSettlements,
  residualCents,
  settlementFor,
  waterfallRows,
  type SettlementView,
  type WaterfallRole,
  type WaterfallRow,
} from '@/lib/data/settlement';
import { DateText, Money, SimBadge } from '@/lib/ui/format';
import {
  Badge,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  CardTitle,
  DefinitionList,
  ProgressMeter,
  StatTile,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  cx,
  type BadgeVariant,
} from '@/lib/ui/primitives';
import { Callout, routeHref } from '@/lib/ui/directory';

/* -------------------------------------------------------------- vocabulary */

const OUTCOME_LABEL: Readonly<Record<CaseOutcome, string>> = {
  SOLD: 'Sold complete',
  SOLD_AS_IS: 'Sold as-is',
  ABANDONED: 'Abandoned',
  LOST_IN_TRANSIT: 'Lost in transit',
  WRITTEN_OFF: 'Written off',
};

const OUTCOME_TONE: Readonly<Record<CaseOutcome, BadgeVariant>> = {
  SOLD: 'positive',
  SOLD_AS_IS: 'caution',
  ABANDONED: 'negative',
  LOST_IN_TRANSIT: 'negative',
  WRITTEN_OFF: 'negative',
};

const ROLE_ROW_CLASS: Readonly<Record<WaterfallRole, string>> = {
  GROSS: 'bg-paper-sunken/70',
  DEDUCTION: '',
  SUBTOTAL: 'bg-paper-sunken/70',
  DISTRIBUTION: 'bg-info-soft/40',
};

/* ------------------------------------------------------- the premium wedge */

/**
 * The wedge, stated as three numbers on one line.
 *
 * This block is the reason the route exists. "It sold for $3,180" and "you
 * received $612" are both true, both routinely quoted, and on most systems live
 * on two different screens with nothing joining them. Everything below it is
 * the joining.
 */
function WedgePanel({ view }: { view: SettlementView }) {
  const { settlement, buyersPremiumCents } = view;
  const gross = settlement.grossRealisationCents;
  const reach =
    gross <= 0 ? 0 : settlement.toConsignorCents <= 0 ? 0 : settlement.toConsignorCents / gross;

  return (
    <Card ariaLabel="Buyer's premium wedge" className="border-rule-strong">
      <CardHeader>
        <CardTitle>It sold for one number. The consignor was paid another.</CardTitle>
        <span className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
          {CHANNEL_LABEL[view.channel]}
        </span>
      </CardHeader>
      <CardBody>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-sm border border-rule bg-paper-sunken px-4 py-3.5">
            <div className="font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
              The buyer paid
            </div>
            <div className="tnum font-display mt-1.5 text-3xl leading-none font-semibold text-ink">
              <Money cents={gross} />
            </div>
            <p className="mt-2 text-xs leading-5 text-ink-muted">
              The invoice total: hammer plus buyer&rsquo;s premium.
            </p>
          </div>

          <div
            className={cx(
              'rounded-sm border px-4 py-3.5',
              buyersPremiumCents > 0
                ? 'border-negative/40 bg-negative-soft'
                : 'border-rule bg-paper-raised',
            )}
          >
            <div className="font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
              Buyer&rsquo;s premium wedge
            </div>
            <div
              className={cx(
                'tnum font-display mt-1.5 text-3xl leading-none font-semibold',
                buyersPremiumCents > 0 ? 'text-negative' : 'text-ink-faint',
              )}
            >
              <Money cents={buyersPremiumCents} />
            </div>
            <p className="mt-2 text-xs leading-5 text-ink-muted">
              {buyersPremiumCents > 0
                ? 'Paid by the buyer to the house on top of the hammer. Never commissionable, never on the consignor’s statement.'
                : 'This channel has no buyer’s premium, so the invoice total and the hammer are the same number.'}
            </p>
          </div>

          <div className="rounded-sm border border-rule bg-paper-sunken px-4 py-3.5">
            <div className="font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
              The consignor received
            </div>
            <div
              className={cx(
                'tnum font-display mt-1.5 text-3xl leading-none font-semibold',
                settlement.toConsignorCents < 0 ? 'text-negative' : 'text-ink',
              )}
            >
              <Money cents={settlement.toConsignorCents} />
            </div>
            <p className="mt-2 text-xs leading-5 text-ink-muted">
              {view.kase.consignorSplitBps / 100} per cent of net profit, after every line below.
            </p>
          </div>
        </div>

        <div className="mt-4">
          <ProgressMeter
            fraction={reach}
            label="Share of the buyer’s payment that reaches the consignor"
            tone={reach < 0.25 ? 'negative' : 'accent'}
          />
        </div>

        <p className="mt-4 max-w-prose text-sm leading-6 text-ink-muted">
          The hammer &mdash; the winning bid, which is the base the seller&rsquo;s commission is
          charged on &mdash; was <Money cents={settlement.hammerCents} className="text-ink" />.
          Every line between that and the figure on the right is set out below, in the order it is
          taken.
        </p>
      </CardBody>
    </Card>
  );
}

/* ------------------------------------------------------------- the ladder */

function amountTone(row: WaterfallRow): string {
  if (row.role === 'DEDUCTION') return 'text-negative';
  if (row.line.amountCents < 0) return 'text-negative';
  return 'text-ink';
}

function WaterfallTable({ rows, residual }: { rows: readonly WaterfallRow[]; residual: Cents }) {
  return (
    <Table caption="The fee waterfall, line by line, with a running balance">
        <THead>
          <TR>
            <TH>Line</TH>
            <TH>What it is</TH>
            <TH numeric>Amount</TH>
            <TH numeric>Running balance</TH>
          </TR>
        </THead>
        <TBody>
          {rows.map((row) => (
            <TR key={row.key} className={ROLE_ROW_CLASS[row.role]}>
              <TD className="min-w-[13rem] whitespace-normal">
                <span
                  className={cx(
                    row.role === 'SUBTOTAL' || row.role === 'GROSS' ? 'font-semibold' : 'font-medium',
                    'text-ink',
                  )}
                >
                  {row.line.label}
                </span>
                {row.role === 'DISTRIBUTION' ? (
                  <span className="mt-0.5 block font-mono text-[10px] tracking-[0.06em] text-ink-faint">
                    paid away
                  </span>
                ) : null}
              </TD>
              <TD className="min-w-[24rem] max-w-[44rem] leading-6 whitespace-normal text-ink-muted">
                {row.line.detail}
              </TD>
              <TD numeric className={amountTone(row)}>
                {row.role === 'DISTRIBUTION' ? (
                  <>
                    &minus;<Money cents={row.line.amountCents} />
                  </>
                ) : (
                  <Money cents={row.line.amountCents} />
                )}
              </TD>
              <TD
                numeric
                className={cx(
                  'font-medium',
                  row.runningCents < 0 ? 'text-negative' : 'text-ink',
                )}
              >
                <Money cents={row.runningCents} />
              </TD>
            </TR>
          ))}
          <TR className="border-t-2 border-rule-strong">
            <TD className="font-semibold">Residual</TD>
            <TD className="leading-6 whitespace-normal text-ink-muted">
              Gross realisation less channel fees, less expenses, less both sides of the split.
              Structurally zero: the house&rsquo;s share is computed as the residual after the
              consignor&rsquo;s, so a rounding cent can be neither created nor destroyed by the
              split.
            </TD>
            <TD numeric className="text-ink-faint">
              &mdash;
            </TD>
            <TD
              numeric
              className={cx('font-semibold', residual === 0 ? 'text-positive' : 'text-negative')}
            >
              <Money cents={residual} />
            </TD>
          </TR>
        </TBody>
    </Table>
  );
}

/* --------------------------------------------------------------------- page */

interface PageParams {
  readonly params: Promise<{ readonly caseId: string }>;
}

/**
 * Enumerate the closed cases at build time and refuse anything else.
 *
 * A bare `notFound()` in the body is not enough in this app: the shell is
 * flushed before the body runs, so the correct not-found document goes out
 * under a 200. The set of settled files is fixed and known, so enumerating it
 * turns an unknown id into a real 404 and makes each of these pages static.
 */
export const dynamicParams = false;

export function generateStaticParams(): Array<{ caseId: string }> {
  return closedSettlements().map((view) => ({ caseId: view.kase.id as string }));
}

export async function generateMetadata({ params }: PageParams): Promise<Metadata> {
  const { caseId } = await params;
  const view = settlementFor(caseId as CaseId);
  if (view === null) notFound();
  return {
    title: `Settlement · ${view.item.title}`,
    description: `The full exit waterfall for a simulated ${OUTCOME_LABEL[
      view.outcome
    ].toLowerCase()} case: gross realisation, the buyer's premium wedge, channel fees, expenses off the top and the consignor/house split.`,
  };
}

export default async function SettlementDetailPage({ params }: PageParams) {
  const { caseId } = await params;
  const view = settlementFor(caseId as CaseId);
  if (view === null) notFound();

  const { kase, item, property, set, settlement } = view;
  const rows = waterfallRows(settlement);
  const residual = residualCents(settlement);

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:py-12">
      <nav aria-label="Breadcrumb" className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-1">
        <Link
          href="/settlement"
          className="font-mono text-[11px] tracking-[0.1em] text-ink-muted uppercase no-underline hover:text-accent-ink"
        >
          &larr; Settlement
        </Link>
        <Link
          href={routeHref(`/cockpit/${kase.id as string}`)}
          className="font-mono text-[11px] tracking-[0.1em] text-ink-muted uppercase no-underline hover:text-accent-ink"
        >
          Case file &amp; custody ledger &rarr;
        </Link>
      </nav>

      <header className="border-b border-rule-strong pb-6">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={OUTCOME_TONE[view.outcome]}>{OUTCOME_LABEL[view.outcome]}</Badge>
          <Badge variant="info">{CHANNEL_LABEL[view.channel]}</Badge>
          <Badge variant={settlement.meetsMinimumUplift ? 'positive' : 'negative'}>
            {settlement.meetsMinimumUplift ? 'Uplift gate cleared' : 'Uplift gate missed'}
          </Badge>
          <SimBadge />
        </div>

        <h1 className="font-display mt-3 text-3xl leading-[1.1] font-semibold tracking-tight text-balance text-ink sm:text-4xl">
          {item.title}
        </h1>
        <p className="mt-2 text-base leading-7 text-ink-muted">
          {property.title} · {property.year} · {set.name}
        </p>
        <p className="mt-1 max-w-prose text-sm leading-6 text-ink-muted">
          Consigned by {kase.consignorName} on a {kase.consignorSplitBps / 100} per cent split.{' '}
          {view.settledOn === null ? (
            'The file never reached a settlement entry.'
          ) : (
            <>
              Settled <DateText day={view.settledOn} />.
            </>
          )}
        </p>
      </header>

      <div className="mt-8">
        <WedgePanel view={view} />
      </div>

      {view.noSale ? (
        <div className="mt-6">
          <Callout tone="caution" title="This object did not reach a buyer">
            <p>
              The case ended {OUTCOME_LABEL[view.outcome].toLowerCase()}, so the realisation below
              is not a sale anybody made. It is what the fee stack does to the file anyway:
              cataloguing, photography and the expenses already spent do not refund themselves
              because the exit failed. The lines are shown for the same reason the failures are
              counted on the board.
            </p>
          </Callout>
        </div>
      ) : null}

      <section aria-label="Settlement figures" className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Gross realisation"
          value={<Money cents={settlement.grossRealisationCents} className="text-2xl" />}
          footnote="Every cent the buyer parted with, premium included."
        />
        <StatTile
          label="Channel fees"
          value={<Money cents={view.channelFeesCents} className="text-2xl" />}
          deltaTone="negative"
          footnote="Premium, sliding commission, lotting, photography, processing and sale insurance."
        />
        <StatTile
          label="Expenses off the top"
          value={<Money cents={settlement.totalCostsCents} className="text-2xl" />}
          deltaTone="negative"
          footnote="Read off this case’s own ledger. Charged before the split, not after it."
        />
        <StatTile
          label="Net profit before split"
          value={<Money cents={settlement.netProfitCents} className="text-2xl" />}
          deltaTone={settlement.netProfitCents < 0 ? 'negative' : 'positive'}
          footnote="What the split is applied to. On this book it is negative more often than not."
        />
      </section>

      <Card className="mt-8" ariaLabel="The waterfall">
        <CardHeader>
          <CardTitle>The waterfall, in the order it is taken</CardTitle>
          <span className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
            {rows.length} lines
          </span>
        </CardHeader>
        <CardBody className="border-b border-rule">
          <p className="max-w-prose leading-6 text-ink-muted">
            Nothing here is netted off quietly. The premium comes off first because it was never
            part of the hammer; commission slides on the hammer, marginally, so there is no cliff at
            a band edge; and expenses come off the top BEFORE the split, which is the single most
            common way a consignment agreement is misread.
          </p>
        </CardBody>
        <WaterfallTable rows={rows} residual={residual} />
        <CardFooter>
          The identity the table demonstrates: gross realisation = channel fees + expenses + net to
          consignor + net to house. Exactly, to the cent, on every file.
        </CardFooter>
      </Card>

      <Card className="mt-6" ariaLabel="Settlement statement">
        <CardHeader>
          <CardTitle>Settlement statement</CardTitle>
        </CardHeader>
        <CardBody>
          <DefinitionList
            layout="columns"
            items={[
              {
                term: 'Gross realisation',
                value: (
                  <>
                    <Money cents={settlement.grossRealisationCents} /> — the buyer&rsquo;s invoice
                    total.
                  </>
                ),
              },
              {
                term: 'Hammer',
                value: (
                  <>
                    <Money cents={settlement.hammerCents} /> — the winning bid, excluding the
                    premium. The base the seller&rsquo;s commission is charged on.
                  </>
                ),
              },
              {
                term: 'Buyer’s premium wedge',
                value: (
                  <>
                    <Money cents={view.buyersPremiumCents} /> —{' '}
                    {view.buyersPremiumCents > 0
                      ? 'revenue to the house, and on no statement the consignor is sent.'
                      : 'none: this channel charges the buyer no premium.'}
                  </>
                ),
              },
              {
                term: 'Net proceeds after channel fees',
                value: <Money cents={settlement.netProceedsCents} />,
              },
              {
                term: 'Expenses off the top',
                value: <Money cents={settlement.totalCostsCents} />,
              },
              {
                term: 'Net profit before split',
                value: <Money cents={settlement.netProfitCents} />,
              },
              {
                term: 'Net to consignor',
                value: (
                  <span className={settlement.toConsignorCents < 0 ? 'text-negative' : undefined}>
                    <Money cents={settlement.toConsignorCents} /> —{' '}
                    {kase.consignorSplitBps / 100} per cent of net profit.
                  </span>
                ),
              },
              {
                term: 'Net to house',
                value: (
                  <span className={settlement.toHouseCents < 0 ? 'text-negative' : undefined}>
                    <Money cents={settlement.toHouseCents} /> — the residual, so the statement
                    reconciles to the cent.
                  </span>
                ),
              },
              {
                term: 'Minimum uplift gate',
                value: settlement.meetsMinimumUplift ? (
                  <>
                    Cleared. Net profit reached the minimum uplift, so the file was worth running.
                  </>
                ) : (
                  <span className="text-negative">
                    Missed. Net profit fell short of the minimum uplift: whatever this object sold
                    for, running the case was not worth doing.
                  </span>
                ),
              },
            ]}
          />
        </CardBody>
        <CardFooter>
          Consignor and house shares are both shares of net profit, not of the gross. A share of the
          gross with expenses charged afterwards is a materially different contract, and it is the
          one most people think they signed.
        </CardFooter>
      </Card>

      <Card className="mt-6" ariaLabel="Where these numbers come from">
        <CardHeader>
          <CardTitle>Where these numbers come from</CardTitle>
        </CardHeader>
        <CardBody>
          <DefinitionList
            layout="columns"
            items={[
              {
                term: 'Gross realisation',
                value:
                  view.grossBasis === 'LEDGER' ? (
                    <>
                      Reconstructed from the ledger. The case&rsquo;s <code>SETTLED</code> entry
                      books <Money cents={view.recordedNetCents ?? 0} />, which is a NET figure —
                      after commission, after expenses and after the split. The fee stack is run
                      backwards from it to recover the buyer&rsquo;s invoice total.
                    </>
                  ) : (
                    <>
                      No <code>SETTLED</code> entry exists on this file, so there is no realisation
                      to reconstruct. The figure above is what this channel would be expected to
                      realise on the item&rsquo;s current valuation of{' '}
                      <Money cents={view.valuation.valueCents} /> — the sale that did not happen.
                    </>
                  ),
              },
              {
                term: 'Reconciliation against the ledger',
                value:
                  view.recordedNetCents === null ? (
                    <span className="text-ink-muted">
                      Not applicable: the ledger booked no settled amount.
                    </span>
                  ) : view.reconciliationGapCents === 0 ? (
                    <>
                      Exact. The modelled net to house equals the{' '}
                      <Money cents={view.recordedNetCents} /> the ledger booked.
                    </>
                  ) : (
                    <span>
                      <Money cents={view.reconciliationGapCents} /> apart. The fee stack cannot
                      reach the booked figure of <Money cents={view.recordedNetCents} /> at any
                      realisation, because the balance is not a fee: on a total loss it is the
                      consignor indemnity, which <code>settle()</code> deliberately does not model.
                      It is reported here rather than smuggled into a fee line.
                    </span>
                  ),
              },
              {
                term: 'Channel',
                value: (
                  <>
                    {CHANNEL_LABEL[view.channel]}, from the item&rsquo;s valuation of{' '}
                    <Money cents={view.valuation.valueCents} />. A room will not take a small lot
                    and a marketplace does not clear a high-value one, so the channel follows the
                    value band rather than a name typed into a summary.
                  </>
                ),
              },
              {
                term: 'Expenses',
                value: (
                  <>
                    Read off this case&rsquo;s own append-only ledger: acquisition, signing fees,
                    runner day rates, shipping in both directions, transit cover on the declared
                    value and per-signature authentication.{' '}
                    <Link
                      href={routeHref(`/cockpit/${kase.id as string}`)}
                      className="text-accent-ink underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
                    >
                      Every entry is on the case file
                    </Link>
                    .
                  </>
                ),
              },
            ]}
          />
        </CardBody>
      </Card>

      <p className="mt-6 max-w-prose text-xs leading-5 text-ink-faint">
        Every figure on this page is invented and computed from a simulated world.{' '}
        <Link
          href="/methodology"
          className="text-accent-ink underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
        >
          What is calibrated, and what is not
        </Link>
        .
      </p>
    </div>
  );
}
