/**
 * Planner index — the list of cases with a route worth solving.
 *
 * Reads `caseSummaries()`, which deliberately does NOT run the planner: solving
 * every open case to render a board would dominate the request for information
 * the board never shows. The verdicts here are completability verdicts, which
 * are cheap; the route verdict is computed once, on the case you actually open.
 */

import type { Metadata } from 'next';
import Link from 'next/link';

import { NOW, caseSummaries, type CaseSummary } from '@/lib/data/views';
import type { CompletabilityVerdict } from '@/lib/domain/types';
import { Countdown, DateShort, Money, SimBadge } from '@/lib/ui/format';
import {
  Badge,
  EmptyState,
  SectionHeading,
  StatTile,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  type BadgeVariant,
} from '@/lib/ui/primitives';

export const metadata: Metadata = {
  title: 'Route planner',
  description:
    'Every simulated case with signatures still outstanding, and the route planner that prices the cheapest way to finish it before the deadline.',
};

const VERDICT: Readonly<Record<CompletabilityVerdict, { label: string; variant: BadgeVariant }>> = {
  FULLY_COMPLETABLE: { label: 'Reachable', variant: 'positive' },
  PARTIAL_ONLY: { label: 'Partial only', variant: 'caution' },
  PERMANENTLY_INCOMPLETE: { label: 'Window closed', variant: 'negative' },
  PERMANENTLY_IMPAIRED: { label: 'Impaired', variant: 'negative' },
};

function CaseTable({ rows, caption }: { readonly rows: readonly CaseSummary[]; readonly caption: string }) {
  return (
    <Table caption={caption}>
      <THead>
        <TR>
          <TH>Item</TH>
          <TH>Recognised set</TH>
          <TH numeric>Obtained</TH>
          <TH numeric>Outstanding</TH>
          <TH>Deadline</TH>
          <TH numeric>Insured value</TH>
          <TH>Completability</TH>
          <TH>{''}</TH>
        </TR>
      </THead>
      <TBody>
        {rows.map((row) => {
          const verdict = VERDICT[row.completability.verdict];
          return (
            <TR key={row.kase.id}>
              <TD className="max-w-[22rem]">
                <Link
                  href={`/planner/${row.kase.id}`}
                  className="font-medium text-ink no-underline hover:text-accent-ink"
                >
                  {row.item.title}
                </Link>
                <span className="mt-0.5 block text-xs text-ink-faint">
                  {row.property.title} · {row.property.year}
                </span>
              </TD>
              <TD className="text-ink-muted">{row.set.name}</TD>
              <TD numeric>
                {row.obtainedCount} / {row.memberCount}
              </TD>
              <TD numeric>{row.completability.missing.length}</TD>
              <TD>
                <DateShort day={row.kase.deadlineDay} />
                <span className="mt-0.5 block text-xs">
                  <Countdown to={row.kase.deadlineDay} now={NOW} />
                </span>
              </TD>
              <TD numeric>
                <Money cents={row.valuation.valueCents} />
              </TD>
              <TD>
                <Badge variant={verdict.variant} title={row.completability.explanation}>
                  {verdict.label}
                </Badge>
              </TD>
              <TD>
                <Link
                  href={`/planner/${row.kase.id}`}
                  className="font-mono text-[11px] tracking-[0.1em] text-accent-ink uppercase underline decoration-accent/40 underline-offset-2"
                >
                  Plan route
                </Link>
              </TD>
            </TR>
          );
        })}
      </TBody>
    </Table>
  );
}

export default function PlannerIndexPage() {
  const plannable = caseSummaries().filter((row) => row.completability.missing.length > 0);
  const open = plannable.filter((row) => row.kase.outcome === null);
  const closed = plannable.filter((row) => row.kase.outcome !== null);

  const outstanding = plannable.reduce((n, row) => n + row.completability.missing.length, 0);
  const blocked = plannable.filter(
    (row) =>
      row.completability.verdict === 'PERMANENTLY_INCOMPLETE' ||
      row.completability.verdict === 'PERMANENTLY_IMPAIRED',
  ).length;
  const soonest = open.length > 0 ? open[0] : null;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10">
      <SectionHeading
        as="h1"
        eyebrow="Route and channel planner"
        title="Every case with signatures still outstanding"
        description={
          <>
            Pick a file and the planner solves it end to end: the cheapest route to the missing
            signatures before the deadline, what each leg costs, what happens if a signer says no,
            and what an extra week of patience is worth. Infeasibility is a first-class answer — for
            an item out of a closet, &ldquo;this can never be completed&rdquo; is often the honest
            one. <SimBadge className="ml-1 align-middle" />
          </>
        }
      />

      <div className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Plannable cases"
          value={plannable.length}
          footnote="Cases with at least one member of the recognised set still to obtain."
        />
        <StatTile
          label="Positions outstanding"
          value={outstanding}
          footnote="Individual signatures across every plannable file."
        />
        <StatTile
          label="Structurally blocked"
          value={blocked}
          deltaTone="negative"
          footnote="A closed window or a tainted signature. No budget and no deadline reopens these."
        />
        <StatTile
          label="Next deadline"
          value={soonest ? <DateShort day={soonest.kase.deadlineDay} /> : '—'}
          delta={soonest ? <Countdown to={soonest.kase.deadlineDay} now={NOW} /> : undefined}
          footnote={soonest ? soonest.item.title : 'No open files with work outstanding.'}
        />
      </div>

      <section className="mt-10">
        <h2 className="font-display text-xl leading-tight font-semibold text-ink">Open files</h2>
        <p className="mt-1.5 max-w-prose text-sm leading-6 text-ink-muted">
          Sorted by how much time is left. The board does not run the planner — solving every case
          to draw a table would cost far more than the two numbers a table can show. The route is
          solved once, on the file you open.
        </p>
        <div className="mt-4">
          {open.length > 0 ? (
            <CaseTable rows={open} caption="Open cases with signatures outstanding" />
          ) : (
            <EmptyState
              title="Nothing outstanding"
              body="Every open file has its recognised set complete."
            />
          )}
        </div>
      </section>

      {closed.length > 0 ? (
        <section className="mt-10">
          <h2 className="font-display text-xl leading-tight font-semibold text-ink">
            Closed files, still replayable
          </h2>
          <p className="mt-1.5 max-w-prose text-sm leading-6 text-ink-muted">
            These cases ended — sold as is, abandoned, written off — with positions still open. Their
            deadlines are in the past, so the planner answers them honestly as time-infeasible. They
            are the clearest place to see what the sandbox does: move the deadline forward and the
            same set solves.
          </p>
          <div className="mt-4">
            <CaseTable rows={closed} caption="Closed cases with signatures outstanding" />
          </div>
        </section>
      ) : null}
    </div>
  );
}
