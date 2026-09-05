import type { Metadata } from 'next';
import Link from 'next/link';

import { byNumber, byString, chain, sorted } from '@/lib/core/order';
import {
  NOW,
  caseSummaries,
  closingWindows,
  portfolioStats,
  type CaseSummary,
  type ClosingWindow,
} from '@/lib/data/views';
import type { CaseOutcome, CaseStage } from '@/lib/domain/types';
import { Countdown, MoneyShort, SimBadge } from '@/lib/ui/format';
import {
  Badge,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  CardTitle,
  ProgressMeter,
  SectionHeading,
  StatTile,
  cx,
} from '@/lib/ui/primitives';

export const metadata: Metadata = {
  title: 'Cockpit',
  description:
    'The pipeline board: every open and closed case on the simulated completion desk, the failures included, and the signer windows about to shut.',
};

/* ------------------------------------------------------------------ stages */

const STAGES: readonly CaseStage[] = [
  'SOURCE',
  'TRIAGE',
  'SET',
  'UNDERWRITE',
  'PLAN',
  'EXECUTE',
  'FINISH',
  'EXIT',
];

const STAGE_NOTE: Readonly<Record<CaseStage, string>> = {
  SOURCE: 'listed, not yet bought',
  TRIAGE: 'object and each cell graded apart',
  SET: 'which set the market pays for',
  UNDERWRITE: 'value it, then ask whether to stop',
  PLAN: 'route the missing positions',
  EXECUTE: 'in custody, legs running',
  FINISH: 'authenticate, assemble provenance',
  EXIT: 'sold, or closed some other way',
};

/* ------------------------------------------------------------- vocabulary */

const OUTCOME_LABEL: Readonly<Record<CaseOutcome, string>> = {
  SOLD: 'Sold',
  SOLD_AS_IS: 'Sold as-is',
  ABANDONED: 'Abandoned',
  LOST_IN_TRANSIT: 'Lost in transit',
  WRITTEN_OFF: 'Written off',
};

/** A case "closed badly" when it ended as anything other than a clean sale. */
const isFailure = (outcome: CaseOutcome | null): boolean =>
  outcome !== null && outcome !== 'SOLD';

/** Inside this many days a deadline stops being a date and becomes a constraint. */
const DEADLINE_PRESSURE_DAYS = 30;

/* ------------------------------------------------------------------ hatch */

/**
 * The failure band. Hand-drawn strokes rather than a CSS gradient: the whole
 * product is a deterministic render and a repeating-linear-gradient resolves
 * differently between engines at fractional widths.
 */
function FailureBand({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 border-b border-negative bg-negative-soft px-3 py-1">
      <svg width="16" height="10" viewBox="0 0 16 10" aria-hidden="true" className="shrink-0">
        <path
          d="M-2 10 L4 0 M2 10 L8 0 M6 10 L12 0 M10 10 L16 0 M14 10 L20 0"
          stroke="var(--negative)"
          strokeWidth="1.1"
        />
      </svg>
      <span className="font-mono text-[10px] leading-4 font-semibold tracking-[0.12em] text-negative uppercase">
        {label}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------- board card */

function BoardCard({ row }: { row: CaseSummary }) {
  const { kase, item, property, set, valuation, completability } = row;

  // Four independent flags, four independent treatments. A case can be both
  // impaired and abandoned; flattening that into one severity level is exactly
  // how the second reason stops being visible.
  const failed = isFailure(kase.outcome);
  const impaired = completability.verdict === 'PERMANENTLY_IMPAIRED';
  const uncompletable = completability.verdict === 'PERMANENTLY_INCOMPLETE';
  const urgent = kase.outcome === null && row.daysToDeadline <= DEADLINE_PRESSURE_DAYS;

  // Conditional classes rather than overrides: two utilities setting the same
  // property leave the winner up to stylesheet order, which is not a thing to
  // rely on for a signal whose entire job is to be loud.
  const edge = impaired
    ? 'border-l-4 border-l-negative'
    : uncompletable
      ? 'border-l-4 border-l-caution'
      : failed
        ? 'border-l-2 border-l-negative'
        : 'border-l-2 border-l-transparent';

  const surface = urgent ? 'bg-caution-soft/50' : 'bg-paper-raised';

  const meterTone = impaired
    ? ('negative' as const)
    : uncompletable
      ? ('caution' as const)
      : row.obtainedCount === row.memberCount
        ? ('positive' as const)
        : ('accent' as const);

  return (
    <li>
      <Link
        href={`/cockpit/${kase.id}`}
        className={cx(
          'block overflow-hidden rounded-sm border border-rule no-underline',
          'transition-colors hover:border-rule-strong',
          surface,
          edge,
        )}
      >
        {failed && kase.outcome !== null ? (
          <FailureBand label={OUTCOME_LABEL[kase.outcome]} />
        ) : null}

        <div className="px-3 pt-2.5 pb-3">
          <p className="font-display text-sm leading-snug font-semibold text-balance text-ink">
            {item.title}
          </p>
          <p className="mt-0.5 text-xs leading-4 text-ink-muted">
            {property.title} · {property.year}
          </p>
          <p className="mt-0.5 font-mono text-[10px] leading-4 tracking-[0.06em] text-ink-faint">
            {set.name}
          </p>

          <div className="mt-2.5">
            <ProgressMeter
              fraction={row.memberCount === 0 ? 0 : row.obtainedCount / row.memberCount}
              label={`${row.obtainedCount} of ${row.memberCount} clean`}
              showValue={false}
              tone={meterTone}
            />
          </div>

          <div className="mt-2.5 flex items-baseline justify-between gap-2">
            <span className="tnum font-display text-base leading-none font-semibold text-ink">
              <MoneyShort cents={valuation.valueCents} />
            </span>
            {kase.outcome === null ? (
              <Countdown to={kase.deadlineDay} now={NOW} className="text-xs" />
            ) : (
              <span className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                Closed
              </span>
            )}
          </div>

          <div className="mt-2 flex flex-wrap gap-1">
            {impaired ? <Badge variant="negative">Impaired · taint</Badge> : null}
            {uncompletable ? <Badge variant="caution">Never completable</Badge> : null}
            {urgent ? (
              <Badge variant="caution">
                {row.daysToDeadline < 0 ? 'Deadline passed' : `${row.daysToDeadline}d left`}
              </Badge>
            ) : null}
            {!failed && !impaired && !uncompletable && !urgent ? (
              <Badge variant={kase.outcome === 'SOLD' ? 'positive' : 'neutral'}>
                {kase.outcome === 'SOLD' ? 'Sold' : 'On track'}
              </Badge>
            ) : null}
          </div>

          {impaired ? (
            <p className="mt-2 text-[11px] leading-4 font-medium text-negative">
              A signature here is not genuine. It cannot be removed, so this set can never be
              presented clean.
            </p>
          ) : uncompletable ? (
            <p className="mt-2 text-[11px] leading-4 font-medium text-caution">
              A member of this set no longer signs. Completion is impossible at any price.
            </p>
          ) : null}
        </div>
      </Link>
    </li>
  );
}

/* --------------------------------------------------------- closing windows */

/** Bar length in the closing-windows rail, in SVG user units. */
const RAIL_BAR_WIDTH = 132;
/** Inside this many days the desk treats a window as effectively shutting. */
const WINDOW_CRITICAL_DAYS = 90;

function WindowRow({ row, horizonDays }: { row: ClosingWindow; horizonDays: number }) {
  const { signer, daysRemaining, affectedItems, valueAtRiskCents } = row;
  const span = horizonDays <= 0 ? 1 : horizonDays;
  const filled = Math.max(
    3,
    Math.round((Math.min(daysRemaining, span) / span) * RAIL_BAR_WIDTH),
  );
  const critical = daysRemaining <= WINDOW_CRITICAL_DAYS;
  const bar = critical ? 'var(--negative)' : 'var(--caution)';

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-1 py-2.5">
      <div className="min-w-0">
        <p className="truncate text-sm leading-5 font-medium text-ink">{signer.name}</p>
        <p className="font-mono text-[10px] leading-4 tracking-[0.08em] text-ink-faint uppercase">
          {signer.tier} · {signer.status.replace(/_/g, ' ')}
        </p>
      </div>

      <div className="text-right whitespace-nowrap">
        <span
          className={cx(
            'tnum font-display text-lg leading-none font-semibold',
            critical ? 'text-negative' : 'text-caution',
          )}
        >
          {daysRemaining}
        </span>
        <span className="ml-1 font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
          days
        </span>
      </div>

      <div className="col-span-2">
        <svg
          viewBox={`0 0 ${RAIL_BAR_WIDTH} 6`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`${signer.name}: window shuts in ${daysRemaining} days`}
          className="block h-1.5 w-full"
        >
          <rect x="0" y="2" width={RAIL_BAR_WIDTH} height="2" fill="var(--rule)" />
          <rect x="0" y="1" width={filled} height="4" fill={bar} />
          <rect x={filled - 1.5} y="0" width="1.5" height="6" fill={bar} />
        </svg>
      </div>

      <p className="col-span-2 text-xs leading-4 text-ink-muted">
        {affectedItems} {affectedItems === 1 ? 'item' : 'items'} in the book still need this
        signature ·{' '}
        <span className="font-medium text-ink">
          <MoneyShort cents={valueAtRiskCents} />
        </span>{' '}
        at risk
      </p>
    </li>
  );
}

function ClosingWindowsRail({ rows }: { rows: readonly ClosingWindow[] }) {
  const shown = rows.slice(0, 8);
  const horizon = shown.length > 0 ? Math.max(...shown.map((r) => r.daysRemaining), 1) : 1;
  const totalAtRisk = rows.reduce((sum, r) => sum + r.valueAtRiskCents, 0);
  const soonest = shown[0];

  return (
    <Card ariaLabel="Closing windows" className="overflow-hidden">
      <div aria-hidden="true" className="h-1 w-full bg-negative" />
      <CardHeader className="bg-caution-soft/50">
        <div>
          <p className="font-mono text-[10px] leading-4 tracking-[0.18em] text-caution uppercase">
            Closing windows
          </p>
          <CardTitle className="mt-1">The expiries sitting on the book</CardTitle>
        </div>
        <SimBadge />
      </CardHeader>
      <CardBody className="pt-3">
        <p className="max-w-prose leading-6 text-ink-muted">
          Every partially-signed item is an option on the signatures it is missing, and nobody sets
          or extends its expiry. These are the signers whose windows shut soonest, and the value
          that leaves the book with them.
        </p>

        {soonest ? (
          <p className="mt-4 border-l-2 border-negative bg-negative-soft py-2 pl-3 text-sm leading-6 text-ink">
            Soonest: <span className="font-semibold">{soonest.signer.name}</span> in{' '}
            <span className="tnum font-semibold">{soonest.daysRemaining}</span> days, across{' '}
            {soonest.affectedItems} {soonest.affectedItems === 1 ? 'item' : 'items'}. Across every
            open window on the desk, <MoneyShort cents={totalAtRisk} /> of signature value is on a
            clock.
          </p>
        ) : null}

        <ul className="mt-4 divide-y divide-rule border-t border-rule">
          {shown.map((row) => (
            <WindowRow key={row.signer.id} row={row} horizonDays={horizon} />
          ))}
        </ul>
      </CardBody>
      <CardFooter>
        {rows.length > shown.length
          ? `${rows.length - shown.length} further windows are open beyond this horizon.`
          : 'Retired and deceased signers are not listed here: their windows are already shut, which is a completability verdict rather than a countdown.'}
      </CardFooter>
    </Card>
  );
}

/* -------------------------------------------------------------------- page */

export default function CockpitPage() {
  const rows = caseSummaries();
  const stats = portfolioStats();
  const windows = closingWindows();

  // Grouped, never sorted in place: `caseSummaries()` already hands back a
  // total order (soonest deadline first) and the world is deep-frozen in dev.
  const byStage = new Map<CaseStage, CaseSummary[]>(STAGES.map((s) => [s, []]));
  const outcomeCounts = new Map<CaseOutcome, number>();
  for (const row of rows) {
    byStage.get(row.kase.stage)?.push(row);
    const outcome = row.kase.outcome;
    if (outcome !== null) outcomeCounts.set(outcome, (outcomeCounts.get(outcome) ?? 0) + 1);
  }

  const failureShare =
    rows.length === 0 ? 0 : Math.round((stats.failureCases / rows.length) * 100);

  const outcomeBreakdown = sorted(
    Array.from(outcomeCounts.entries()),
    chain(
      byNumber<[CaseOutcome, number]>((entry) => -entry[1]),
      byString<[CaseOutcome, number]>((entry) => entry[0]),
    ),
  )
    .map(([outcome, count]) => `${count} ${OUTCOME_LABEL[outcome].toLowerCase()}`)
    .join(' · ');

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <SectionHeading
        as="h1"
        eyebrow="Completion desk"
        title="Pipeline board"
        description={
          <p>
            Every file on the desk, in the stage it is actually sitting in. The board is
            deliberately not filtered down to the ones that worked: a book of completion cases that
            never lost money would be a book nobody ran.
          </p>
        }
      />

      {/* ---------------------------------------------------------- stats */}
      <section
        aria-label="Portfolio figures"
        className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <StatTile
          label="Open cases"
          value={stats.openCases}
          delta={`${stats.closedCases} closed`}
          footnote={
            <span className="inline-flex flex-wrap items-center gap-1.5">
              {rows.length} files in the simulated book. <SimBadge />
            </span>
          }
        />
        <StatTile
          label="Closed badly"
          value={stats.failureCases}
          delta={`${failureShare}% of the ${rows.length} files on the desk`}
          deltaTone="negative"
          footnote={
            outcomeBreakdown.length > 0
              ? `${outcomeBreakdown}. Anything other than a clean sale counts here, sold-as-is included.`
              : 'No closed cases yet.'
          }
        />
        <StatTile
          label="Capital deployed"
          value={<MoneyShort cents={stats.capitalDeployedCents} />}
          delta="acquisition cost, open cases"
          footnote="What the desk paid to hold the current work in progress."
        />
        <StatTile
          label="Work in progress"
          value={<MoneyShort cents={stats.wipValueCents} />}
          delta="valued as they stand today"
          footnote="Current value of the open items, not their projected completed value."
        />
        <StatTile
          label="Realised"
          value={<MoneyShort cents={stats.realisedProfitCents} />}
          delta="settled on closed cases"
          deltaTone={stats.realisedProfitCents >= 0 ? 'positive' : 'negative'}
          footnote="Summed from the SETTLED entry on each closed ledger."
        />
        <StatTile
          label="Median cycle"
          value={<span className="tnum">{stats.medianCycleDays}</span>}
          delta="days, intake to last entry"
          footnote="Closed cases only. Deadlines on this desk run considerably shorter than that."
        />
        <StatTile
          label="Permanently incomplete"
          value={stats.permanentlyIncomplete}
          delta="impaired or window shut"
          deltaTone="negative"
          footnote="A tainted cell, or a member who no longer signs. Neither is recoverable at any price."
        />
        <StatTile
          label="Windows open"
          value={windows.length}
          delta="signers on a clock"
          deltaTone="negative"
          footnote={
            windows.length > 0
              ? `The soonest shuts in ${windows[0].daysRemaining} days.`
              : 'No countdown windows in this world.'
          }
        />
      </section>

      <p className="mt-4 max-w-prose border-l-2 border-negative py-1 pl-3 text-sm leading-6 text-ink-muted">
        <span className="font-medium text-ink">Read the second tile.</span> Roughly a quarter of
        this book lost money or ended badly — a runner who went dark, a signer who died before the
        window opened, a signature that failed examination. Those files stay on the board with the
        rest of them.
      </p>

      {/* ------------------------------------------------ closing windows */}
      <section aria-labelledby="closing-windows" className="mt-10">
        <h2 id="closing-windows" className="sr-only">
          Closing windows
        </h2>
        <ClosingWindowsRail rows={windows} />
      </section>

      {/* ------------------------------------------------------- the board */}
      <section aria-labelledby="board" className="mt-10">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2
            id="board"
            className="font-display text-xl leading-tight font-semibold tracking-tight text-ink"
          >
            Eight stages, any of which can say no
          </h2>
          <p className="font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase">
            Scroll sideways
          </p>
        </div>

        <div className="mt-4 w-full max-w-full overflow-x-auto pb-2">
          <div className="flex min-w-max items-start gap-3">
            {STAGES.map((stage, i) => {
              const column = byStage.get(stage) ?? [];
              return (
                <section
                  key={stage}
                  aria-label={`${stage}, ${column.length} cases`}
                  className="flex w-[17.5rem] shrink-0 flex-col rounded-sm border border-rule"
                >
                  <header className="border-b border-rule px-3 py-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-mono text-xs font-semibold tracking-[0.1em] text-accent-ink">
                        {String(i + 1).padStart(2, '0')} {stage}
                      </span>
                      <span className="tnum font-mono text-[11px] text-ink-faint">
                        {column.length}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-4 text-ink-faint">{STAGE_NOTE[stage]}</p>
                  </header>

                  {column.length === 0 ? (
                    <p className="px-3 py-6 text-center text-xs leading-4 text-ink-faint">
                      Nothing sitting here.
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-2 p-2">
                      {column.map((row) => (
                        <BoardCard key={row.kase.id} row={row} />
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        </div>

        <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-muted">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-3.5 w-1 bg-negative" />
            Permanently impaired
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-3.5 w-1 bg-caution" />
            Permanently incomplete
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-3.5 w-3.5 rounded-xs border border-negative bg-negative-soft"
            />
            Closed badly (hatched band)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-3.5 w-3.5 rounded-xs border border-caution bg-caution-soft"
            />
            Deadline inside 30 days
          </span>
          <SimBadge />
        </p>
      </section>
    </div>
  );
}
