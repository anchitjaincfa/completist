import type { Metadata } from 'next';
import Link from 'next/link';

import {
  caseSummaries,
  closingWindows,
  NOW,
  portfolioStats,
  type CaseSummary,
  type ClosingWindow,
} from '@/lib/data/views';
import { addDays } from '@/lib/core/time';
import { byNumber, byString, chain, desc, sorted } from '@/lib/core/order';
import type { Cents } from '@/lib/core/money';
import type { CaseOutcome } from '@/lib/domain/types';
import {
  monthToX,
  toAreaPath,
  toPolyline,
  valueToY,
  type PlotBox,
} from '@/lib/ui/curve';
import { Countdown, DateShort, Money, MoneyShort, Pct, SimBadge } from '@/lib/ui/format';
import {
  Badge,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  CardTitle,
  ProgressMeter,
  StatTile,
} from '@/lib/ui/primitives';
import {
  Callout,
  DataTable,
  DirectoryPage,
  routeHref,
  type DirectoryColumn,
} from '@/lib/ui/directory';

import { STATUS_LABEL, STATUS_TONE } from '../signers/signer-window';

export const metadata: Metadata = {
  title: 'Portfolio',
  description:
    'The book, stated honestly: capital deployed, work in progress, realised profit, median cycle time, permanently incomplete items, the failure count, and a decay curve of how much of the book remains completable over the next 36 months.',
};

const HORIZON_MONTHS = 36;
const SAMPLES = 36;
const DAYS_PER_MONTH = 30.44;

/* ---------------------------------------------------------------- the curve */

const PLOT: PlotBox = { x: 58, y: 20, width: 668, height: 200 };
const BASELINE = PLOT.y + PLOT.height;
const Y_TICKS = [0, 0.25, 0.5, 0.75, 1] as const;
const X_TICKS = [0, 6, 12, 18, 24, 30, 36] as const;

/**
 * Months until this case becomes permanently incomplete.
 *
 * Zero for a case that already is — a tainted cell or a member whose window has
 * shut. `Infinity` where every missing member has an open-ended window. This is
 * read straight off the completability report rather than recomputed, so the
 * curve and the case verdicts can never disagree.
 */
function closesAtMonth(row: CaseSummary): number {
  const verdict = row.completability.verdict;
  if (verdict === 'PERMANENTLY_INCOMPLETE' || verdict === 'PERMANENTLY_IMPAIRED') return 0;
  const days = row.completability.nextWindowClosesInDays;
  if (days === null) return Number.POSITIVE_INFINITY;
  return days / DAYS_PER_MONTH;
}

interface DecaySeries {
  readonly byCount: readonly number[];
  readonly byValue: readonly number[];
  readonly startCount: number;
  readonly startValue: Cents;
  readonly completableValueNow: Cents;
  readonly endCount: number;
  readonly endValue: Cents;
}

function decaySeries(rows: readonly CaseSummary[]): DecaySeries {
  const total = rows.length;
  const totalValue = rows.reduce((sum, row) => sum + row.valuation.valueCents, 0);

  const byCount: number[] = [];
  const byValue: number[] = [];
  let endCount = 0;
  let endValue = 0;

  for (let i = 0; i <= SAMPLES; i += 1) {
    const month = (HORIZON_MONTHS * i) / SAMPLES;
    let count = 0;
    let value = 0;
    for (const row of rows) {
      if (closesAtMonth(row) > month) {
        count += 1;
        value += row.valuation.valueCents;
      }
    }
    byCount.push(total === 0 ? 0 : count / total);
    byValue.push(totalValue === 0 ? 0 : value / totalValue);
    endCount = count;
    endValue = value;
  }

  return {
    byCount,
    byValue,
    startCount: byCount.length > 0 ? Math.round(byCount[0] * total) : 0,
    startValue: totalValue,
    completableValueNow: byValue.length > 0 ? Math.round(byValue[0] * totalValue) : 0,
    endCount,
    endValue,
  };
}

interface Marker {
  readonly key: string;
  readonly code: string;
  readonly month: number;
}

function markersOf(windows: readonly ClosingWindow[]): readonly Marker[] {
  const rows = windows
    .filter((window) => window.daysRemaining / DAYS_PER_MONTH <= HORIZON_MONTHS)
    .map<Marker>((window) => {
      const parts = window.signer.name.split(' ');
      return {
        key: window.signer.id as string,
        code: (parts[parts.length - 1] ?? window.signer.name).slice(0, 3).toUpperCase(),
        month: window.daysRemaining / DAYS_PER_MONTH,
      };
    });
  return sorted(
    rows,
    chain(
      byNumber<Marker>((marker) => marker.month),
      byString<Marker>((marker) => marker.key),
    ),
  );
}

function markerAnchor(x: number): 'start' | 'middle' | 'end' {
  if (x > PLOT.x + PLOT.width - 40) return 'end';
  if (x < PLOT.x + 28) return 'start';
  return 'middle';
}

function DecayCurve({
  series,
  markers,
}: {
  series: DecaySeries;
  markers: readonly Marker[];
}) {
  const countLine = toPolyline(series.byCount, PLOT);
  const valueLine = toPolyline(series.byValue, PLOT);
  const countArea = toAreaPath(series.byCount, PLOT);

  return (
    <figure>
      <div className="w-full max-w-full overflow-x-auto rounded-sm border border-rule bg-paper-raised">
        <svg
          viewBox="0 0 784 272"
          role="img"
          aria-label={`Completability decay of the book over ${HORIZON_MONTHS} months. Of ${series.startCount} cases completable today, ${series.endCount} remain completable at month ${HORIZON_MONTHS} as signer windows close.`}
          className="block h-auto w-full min-w-[600px]"
        >
          <title>How much of the book stays completable</title>

          {Y_TICKS.map((tick) => {
            const y = valueToY(tick, PLOT);
            return (
              <g key={tick}>
                <line
                  x1={PLOT.x}
                  x2={PLOT.x + PLOT.width}
                  y1={y}
                  y2={y}
                  stroke="var(--rule)"
                  strokeWidth={1}
                />
                <text
                  x={PLOT.x - 10}
                  y={y + 3.5}
                  textAnchor="end"
                  fontSize={10}
                  fontFamily="ui-monospace, monospace"
                  fill="var(--ink-faint)"
                >
                  {`${tick * 100}%`}
                </text>
              </g>
            );
          })}

          {markers.map((marker) => {
            const x = monthToX(marker.month, HORIZON_MONTHS, PLOT);
            return (
              <g key={marker.key}>
                <line
                  x1={x}
                  x2={x}
                  y1={PLOT.y}
                  y2={BASELINE}
                  stroke="var(--rule-strong)"
                  strokeWidth={1}
                  strokeDasharray="2 4"
                />
                <text
                  x={x}
                  y={PLOT.y - 6}
                  textAnchor={markerAnchor(x)}
                  fontSize={9.5}
                  letterSpacing="1.3"
                  fontFamily="ui-monospace, monospace"
                  fill="var(--ink-faint)"
                >
                  {marker.code}
                </text>
              </g>
            );
          })}

          <path d={countArea} fill="var(--accent)" fillOpacity={0.14} />

          <polyline points={countLine} fill="none" stroke="var(--accent)" strokeWidth={2} />
          <polyline
            points={valueLine}
            fill="none"
            stroke="var(--ink-muted)"
            strokeWidth={1.75}
            strokeDasharray="6 4"
          />

          <line
            x1={PLOT.x}
            x2={PLOT.x + PLOT.width}
            y1={BASELINE}
            y2={BASELINE}
            stroke="var(--rule-strong)"
            strokeWidth={1}
          />

          {X_TICKS.map((tick) => {
            const x = monthToX(tick, HORIZON_MONTHS, PLOT);
            return (
              <text
                key={tick}
                x={x}
                y={BASELINE + 18}
                textAnchor="middle"
                fontSize={10}
                fontFamily="ui-monospace, monospace"
                fill="var(--ink-muted)"
              >
                {tick}
              </text>
            );
          })}

          <text
            x={PLOT.x + PLOT.width / 2}
            y={BASELINE + 36}
            textAnchor="middle"
            fontSize={9}
            letterSpacing="1.4"
            fontFamily="ui-monospace, monospace"
            fill="var(--ink-faint)"
          >
            MONTHS FROM TODAY
          </text>
        </svg>
      </div>

      <figcaption className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-muted">
        <span className="inline-flex items-center gap-2">
          <span aria-hidden="true" className="inline-block h-0.5 w-6 bg-accent" />
          Share of cases still completable
        </span>
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-block h-0 w-6 border-t-2 border-dashed border-ink-muted"
          />
          Share of book value still completable
        </span>
        <span>Dashed verticals mark the month a signer window shuts.</span>
        <SimBadge />
      </figcaption>
    </figure>
  );
}

/* -------------------------------------------------- closing windows table */

const WINDOW_COLUMNS: readonly DirectoryColumn<ClosingWindow>[] = [
  {
    key: 'signer',
    header: 'Signer',
    cellClassName: 'min-w-[13rem] max-w-[20rem] whitespace-normal',
    render: (row) => (
      <Link
        href={routeHref(`/signers/${row.signer.id as string}`)}
        className="font-medium text-ink no-underline hover:text-accent-ink hover:underline decoration-accent/40 underline-offset-2"
      >
        {row.signer.name}
      </Link>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    render: (row) => (
      <Badge variant={STATUS_TONE[row.signer.status]}>{STATUS_LABEL[row.signer.status]}</Badge>
    ),
  },
  {
    key: 'closes',
    header: 'Closes',
    render: (row) =>
      row.signer.windowClosedOn !== null ? (
        <DateShort day={row.signer.windowClosedOn} />
      ) : (
        <span className="text-ink-faint">no stated date</span>
      ),
  },
  {
    key: 'countdown',
    header: 'Time remaining',
    numeric: true,
    render: (row) => (
      <Countdown to={addDays(NOW, row.daysRemaining)} now={NOW} className="font-medium" />
    ),
  },
  {
    key: 'items',
    header: 'Items affected',
    numeric: true,
    render: (row) => row.affectedItems,
  },
  {
    key: 'refusal',
    header: 'Refusal hazard',
    numeric: true,
    render: (row) => <Pct ppm={row.signer.refusalHazardPpm} className="text-ink-muted" />,
  },
  {
    key: 'risk',
    header: 'Value at risk',
    numeric: true,
    render: (row) => <MoneyShort cents={row.valueAtRiskCents} className="font-medium" />,
  },
];

/* ------------------------------------------------------ outcome breakdown */

const OUTCOME_ORDER: readonly CaseOutcome[] = [
  'SOLD',
  'SOLD_AS_IS',
  'ABANDONED',
  'LOST_IN_TRANSIT',
  'WRITTEN_OFF',
];

const OUTCOME_LABEL: Readonly<Record<CaseOutcome, string>> = {
  SOLD: 'Sold complete',
  SOLD_AS_IS: 'Sold as-is',
  ABANDONED: 'Abandoned',
  LOST_IN_TRANSIT: 'Lost in transit',
  WRITTEN_OFF: 'Written off',
};

const OUTCOME_NOTE: Readonly<Record<CaseOutcome, string>> = {
  SOLD: 'The set closed and the item sold finished. The only unambiguously good ending.',
  SOLD_AS_IS:
    'The do-no-harm gate or the planner said stop. Sold partial, usually at a loss against the plan but a gain against completing it.',
  ABANDONED: 'A window shut, or the deadline passed, before the set could be closed.',
  LOST_IN_TRANSIT: 'The object did not come back. A bond pays out; the set does not come back.',
  WRITTEN_OFF: 'Value destroyed on the object itself — a tainted cell, or damage in handling.',
};

interface OutcomeRow {
  readonly key: string;
  readonly label: string;
  readonly note: string;
  readonly count: number;
  readonly share: number;
  readonly failure: boolean;
}

const OUTCOME_COLUMNS: readonly DirectoryColumn<OutcomeRow>[] = [
  {
    key: 'outcome',
    header: 'Outcome',
    cellClassName: 'min-w-[11rem] whitespace-normal',
    render: (row) => (
      <span className={row.failure ? 'font-medium text-negative' : 'font-medium'}>{row.label}</span>
    ),
  },
  { key: 'count', header: 'Cases', numeric: true, render: (row) => row.count },
  {
    key: 'share',
    header: 'Share of the book',
    cellClassName: 'min-w-[13rem]',
    render: (row) => (
      <ProgressMeter
        fraction={row.share}
        label={row.label}
        tone={row.failure ? 'negative' : 'positive'}
      />
    ),
  },
  {
    key: 'note',
    header: 'What it means',
    cellClassName: 'min-w-[22rem] max-w-[36rem] whitespace-normal leading-6 text-ink-muted',
    render: (row) => row.note,
  },
];

/* -------------------------------------------------------------------- page */

export default function PortfolioPage() {
  const stats = portfolioStats();
  const rows = caseSummaries();
  const windows = sorted(
    closingWindows(),
    chain(
      desc(byNumber<ClosingWindow>((window) => window.valueAtRiskCents)),
      byNumber<ClosingWindow>((window) => window.daysRemaining),
      byString<ClosingWindow>((window) => window.signer.id as string),
    ),
  );

  const series = decaySeries(rows);
  const markers = markersOf(windows);
  const valueAtRisk = windows.reduce((sum, window) => sum + window.valueAtRiskCents, 0);

  const totalCases = stats.openCases + stats.closedCases;
  const failureShare =
    stats.closedCases === 0 ? 0 : Math.round((stats.failureCases / stats.closedCases) * 100);

  const closedRows = rows.filter((row) => row.kase.outcome !== null);

  const counts = new Map<CaseOutcome, number>();
  let open = 0;
  for (const row of rows) {
    const outcome = row.kase.outcome;
    if (outcome === null) {
      open += 1;
      continue;
    }
    counts.set(outcome, (counts.get(outcome) ?? 0) + 1);
  }

  const outcomeRows: OutcomeRow[] = [
    {
      key: 'OPEN',
      label: 'Still open',
      note: 'In the pipeline. Carried at work-in-progress value, not at what it would fetch today.',
      count: open,
      share: totalCases === 0 ? 0 : open / totalCases,
      failure: false,
    },
    ...OUTCOME_ORDER.map((outcome) => ({
      key: outcome,
      label: OUTCOME_LABEL[outcome],
      note: OUTCOME_NOTE[outcome],
      count: counts.get(outcome) ?? 0,
      share: totalCases === 0 ? 0 : (counts.get(outcome) ?? 0) / totalCases,
      failure: outcome !== 'SOLD',
    })),
  ];

  const decayLoss = series.completableValueNow - series.endValue;

  return (
    <DirectoryPage<ClosingWindow>
      eyebrow="The book"
      title={`${stats.failureCases} of the ${totalCases} files on this book ended badly, and the curve says why`}
      description={
        <>
          <p>
            Every case the desk has opened, stated as it actually went. Completion is not a service
            that succeeds on request: windows shut mid-plan, runners go dark, a signature turns out
            not to be genuine, and a deadline arrives with four of five obtained. A book that showed
            only the wins would be a brochure.
          </p>
          <p className="mt-2.5">
            The decay curve below is the thesis as a picture. It is not a forecast about the market;
            it is arithmetic on dates that are already known.
          </p>
        </>
      }
      lede={
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatTile
              label="Open cases"
              value={stats.openCases}
              footnote="Carried at work-in-progress value."
            />
            <StatTile
              label="Closed cases"
              value={stats.closedCases}
              delta={`${failureShare}% of the ${stats.closedCases} closed ended badly`}
              deltaTone="negative"
              footnote={`${stats.failureCases} of ${stats.closedCases} closed as something other than a completed sale.`}
            />
            <StatTile
              label="Capital deployed"
              value={<MoneyShort cents={stats.capitalDeployedCents} />}
              footnote="Acquisition cost of the items currently held."
            />
            <StatTile
              label="Work in progress"
              value={<MoneyShort cents={stats.wipValueCents} />}
              footnote="Valuation of open cases at their current signature count."
            />
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatTile
              label="Realised profit, net"
              value={<MoneyShort cents={stats.realisedProfitCents} />}
              deltaTone={stats.realisedProfitCents < 0 ? 'negative' : 'positive'}
              footnote={
                <>
                  Settled amounts on closed cases, AFTER the channel&rsquo;s commission and after
                  the consignor split — which is why it can be, and is, negative. One abandoned case
                  never reached a settlement entry and contributes zero rather than its written-off
                  costs.
                </>
              }
            />
            <StatTile
              label="Median cycle"
              value={`${stats.medianCycleDays} d`}
              footnote="Intake to settlement, on cases that reached an ending."
            />
            <StatTile
              label="Permanently incomplete"
              value={stats.permanentlyIncomplete}
              deltaTone="negative"
              footnote="A closed window or a tainted cell. No budget and no schedule fixes these."
            />
            <StatTile
              label="Failures"
              value={stats.failureCases}
              deltaTone="negative"
              footnote={
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  Abandoned, lost in transit, written off, or sold as-is rather than completed.{' '}
                  <SimBadge />
                </span>
              }
            />
          </div>
        </>
      }
      figure={<DecayCurve series={series} markers={markers} />}
      tableTitle="Closing windows, by value at risk"
      tableMeta={`${windows.length} signers`}
      caption="Signers whose windows are closing, with items affected and value at risk"
      columns={WINDOW_COLUMNS}
      rows={windows}
      rowKey={(window) => window.signer.id as string}
      rowClassName={(window) => (window.daysRemaining <= 180 ? 'bg-caution-soft/40' : undefined)}
      emptyTitle="No windows closing"
      emptyBody="Every signer the book still needs has an open-ended window. That will not stay true."
      footnote={
        <span className="inline-flex flex-wrap items-center gap-1.5">
          Value at risk is the standalone value of the signatures the book still needs from that
          signer, summed across every item with an absent cell for them. It is what stops being
          obtainable on the stated date, not what the book loses on the day. <SimBadge />
        </span>
      }
    >
      <div className="mt-8">
        <Callout tone="negative" title="Read the curve as a deadline, not a trend">
          <p>
            The book carries <Money cents={series.completableValueNow} /> of still-completable
            value today, of which <Money cents={decayLoss} /> sits on items that become
            permanently incomplete inside {HORIZON_MONTHS} months unless the missing signatures
            are obtained first. Nothing about
            that number is a market view. Every step down in the curve is a date that is already on
            the calendar — a retirement, a health limitation, an exclusivity that expires into
            nothing.
          </p>
          <p className="mt-2">
            Value at risk across the closing windows is <Money cents={valueAtRisk} />.
          </p>
        </Callout>
      </div>

      <Card className="mt-8" ariaLabel="Outcome breakdown">
        <CardHeader>
          <CardTitle>How the cases ended</CardTitle>
          <span className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
            {totalCases} cases
          </span>
        </CardHeader>
        <CardBody className="border-b border-rule">
          <p className="max-w-prose leading-6 text-ink-muted">
            Pipeline outcome, which is a different question from what the analysis said was
            achievable. A case can be permanently incomplete and still end in a perfectly good
            sale — sold as-is, at the right price, to a buyer who was told exactly what they were
            buying.
          </p>
        </CardBody>
        <DataTable
          columns={OUTCOME_COLUMNS}
          rows={outcomeRows}
          rowKey={(row) => row.key}
          rowClassName={(row) => (row.failure && row.count > 0 ? 'bg-negative-soft/30' : undefined)}
          caption="Case outcomes with counts and share of the book"
        />
        <CardBody className="border-t border-rule">
          <p className="text-xs leading-5 text-ink-muted">
            Every closed file has a full exit waterfall behind it — gross realisation, the
            buyer&rsquo;s premium wedge, the fee stack, expenses off the top and the split:
          </p>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
            {closedRows.map((row) => (
              <li key={row.kase.id as string}>
                <Link
                  href={routeHref(`/settlement/${row.kase.id as string}`)}
                  className="text-xs text-accent-ink underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
                >
                  {row.item.title}
                </Link>
              </li>
            ))}
          </ul>
        </CardBody>
        <CardFooter>
          Failures are counted, not hidden. A completion desk that never reports an abandoned case
          is either not taking hard items or is not telling you about them.
        </CardFooter>
      </Card>

      <p className="mt-6 max-w-prose text-xs leading-5 text-ink-faint">
        Every case, consignor, price and outcome above is invented.{' '}
        <Link
          href="/methodology"
          className="text-accent-ink underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
        >
          What is calibrated, and what is not
        </Link>
        .
      </p>
    </DirectoryPage>
  );
}
