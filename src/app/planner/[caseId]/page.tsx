/**
 * THE ROUTE / CHANNEL PLANNER.
 *
 * One server render answers the whole question: is there a route, which route,
 * what does each leg cost, what does patience buy, what happens if a signer
 * says no, and what risk is being carried rather than optimised away.
 *
 * Everything on this page comes from `caseDetail()` — the single composition
 * point between the world and the engine. This route never builds a
 * PlanRequest, never calls the solver, and never re-derives a verdict, because
 * a second opinion about the same number is exactly the seam this codebase is
 * organised to avoid.
 *
 * The only client code is the sandbox form. It builds a typed op, puts it in
 * the URL, and lets the server solve again.
 */

import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';

import { PPM, combineIndependent } from '@/lib/core/hazard';
import type { CaseId } from '@/lib/core/ids';
import { dayOfSlot } from '@/lib/core/time';
import { world } from '@/lib/world';
import { NOW, caseDetail } from '@/lib/data/views';
import type {
  Contingency,
  LegKind,
  Plan,
  PlanLabel,
  PlanLeg,
  PlanningResult,
  RiskFactor,
} from '@/lib/domain/results';
import type { AuthTier, Signer } from '@/lib/domain/types';
import { decodeScenario, describeScenario } from '@/lib/engine/overlay';
import { Countdown, DateShort, DateText, Money, Pct, SimBadge } from '@/lib/ui/format';
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  ProgressMeter,
  SectionHeading,
  StatTile,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  buttonClasses,
  cx,
} from '@/lib/ui/primitives';

import { FrontierChart, ItineraryTimeline, type TimelineLeg } from '../charts';
import { savingsPerWeekCents } from '../scale';
import { Sandbox, type SandboxEvent, type SandboxSigner } from './sandbox';

/* ------------------------------------------------------------- vocabulary */

const PLAN_LABEL: Readonly<Record<PlanLabel, string>> = {
  LOWEST_EXPECTED_COST: 'Lowest expected cost',
  HIGHEST_NET_UPLIFT: 'Highest net uplift',
  FASTEST: 'Fastest',
  HIGHEST_TIER: 'Highest tier',
};

const TIER_LABEL: Readonly<Record<AuthTier, string>> = {
  UNAUTHENTICATED: 'Unauthenticated',
  OPINION: 'Opinion',
  WITNESSED: 'Witnessed',
};

/**
 * Counts read as English, or they read as a bug.
 *
 * "1 plans" and "1 frontier points" shipped on more than one surface, which is
 * what happens when every call site re-implements the ternary. One local
 * helper, no dependency, and a count can never disagree with its noun again.
 */
const pluralise = (n: number, singular: string, plural = `${singular}s`): string =>
  `${n} ${n === 1 ? singular : plural}`;

/**
 * A leg's kind, said in words.
 *
 * Every collecting leg is SIGNING, so printing the raw kind beside the city
 * repeated the city and told the reader nothing. The terminal RETURN leg is the
 * one that genuinely differs -- no signers, no fee, and it is the journey home
 * rather than a stop -- so that is the distinction the row now draws.
 */
const LEG_KIND_LABEL: Readonly<Record<LegKind, string>> = {
  SIGNING: 'Signing stop',
  TRANSFER: 'Transfer',
  AUTHENTICATION: 'Authentication',
  RETURN: 'Journey home',
};

const legHeadline = (leg: PlanLeg): string =>
  leg.kind === 'RETURN' ? 'Return to the desk' : leg.city;

const legSubline = (leg: PlanLeg): string => {
  if (leg.kind === 'RETURN') return `Journey home · from ${leg.city}`;
  if (leg.signerIds.length > 0) {
    return `${LEG_KIND_LABEL[leg.kind]} · ${pluralise(leg.signerIds.length, 'signature')}`;
  }
  return LEG_KIND_LABEL[leg.kind];
};

const LAYERS = ['EVENT', 'SIGNER', 'TRANSFER'] as const;

const LAYER_COPY: Readonly<Record<(typeof LAYERS)[number], { title: string; blurb: string }>> = {
  EVENT: {
    title: 'Event layer',
    blurb:
      'Correlated. A cancellation removes every signature scheduled at that event at once, which is why two signatures at one show are cheaper and riskier than the same two at two shows.',
  },
  SIGNER: {
    title: 'Signer layer',
    blurb:
      'Recoverable. A refusal or a no-show costs a retry at the next window — the contingency table above prices each one.',
  },
  TRANSFER: {
    title: 'Transfer layer',
    blurb:
      'Not recoverable. Loss or damage in transit ends the case; there is no second attempt at the object.',
  },
};

const ORDINALS = [
  'first', 'second', 'third', 'fourth', 'fifth', 'sixth',
  'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth',
] as const;

const ordinalWord = (n: number): string => ORDINALS[n - 1] ?? `${n}th`;

function holderLabel(id: string): string {
  if (id === 'run_home') return 'In hand, the house';
  if (id === 'run_courier') return 'Commercial courier';
  return id
    .replace(/^run_/, '')
    .split('_')
    .map((part) => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : part))
    .join(' ');
}

/**
 * The event behind an expanded opportunity.
 *
 * `expand()` derives an opportunity id as `opp_<eventId>-d<n>` (conventions) or
 * `opp_<eventId>-w<n>` (mail-in), and window slugs never contain a hyphen. So
 * the base event is recoverable from the leg alone, which keeps this route on
 * its view model instead of reaching into the world for a second copy of data
 * the plan already carries.
 */
function eventIdOfOpportunity(opportunityId: string | null): string | null {
  if (opportunityId === null || !opportunityId.startsWith('opp_')) return null;
  const base = opportunityId.slice('opp_'.length).replace(/-[dw]\d+$/, '');
  return base.length > 0 ? base : null;
}

function nameLookup(members: readonly Signer[]): (id: string) => string {
  const byId = new Map(members.map((m) => [m.id as string, m.name]));
  return (id: string) => byId.get(id) ?? id;
}

function legDays(leg: PlanLeg): { start: number; end: number } {
  return { start: dayOfSlot(leg.startSlot), end: dayOfSlot(leg.endSlot) };
}

/* -------------------------------------------------------------- metadata */

/**
 * Enumerate every case id at build time and refuse anything else.
 *
 * `notFound()` alone was not enough here: with a `loading.tsx` in the segment,
 * Next streams the shell and flushes a 200 before the page body runs, so an
 * unknown id rendered the correct not-found document under the WRONG status
 * code. The case book is a fixed, known set, so enumerating it turns an
 * unknown id into a real 404 -- and makes every one of these pages static.
 */
export const dynamicParams = false;

export function generateStaticParams(): Array<{ caseId: string }> {
  return world.cases.map((c) => ({ caseId: c.id as string }));
}

export async function generateMetadata({
  params,
}: PageProps<'/planner/[caseId]'>): Promise<Metadata> {
  const { caseId } = await params;
  const detail = caseDetail(caseId as CaseId);
  // notFound() must fire HERE, not in the page body. With a loading.tsx in the
  // segment Next streams the shell and flushes a 200 before the body runs, so
  // an unknown id returned HTTP 200 and a permanently-loading page. The
  // cockpit route already does this; only its comment was copied across.
  if (!detail) notFound();
  return {
    title: detail ? `Route plan — ${detail.item.title}` : 'Route plan',
    description: detail
      ? `Simulated completion route for ${detail.item.title}: cost, dates, contingencies and the cost-versus-date frontier.`
      : undefined,
  };
}

/* ------------------------------------------------------- verdict banner */

function BannerShell({
  tone,
  eyebrow,
  headline,
  children,
}: {
  readonly tone: 'positive' | 'caution' | 'negative';
  readonly eyebrow: string;
  readonly headline: ReactNode;
  readonly children: ReactNode;
}) {
  const ring =
    tone === 'positive'
      ? 'border-positive/50 bg-positive-soft'
      : tone === 'caution'
        ? 'border-caution/50 bg-caution-soft'
        : 'border-negative/50 bg-negative-soft';
  const ink =
    tone === 'positive' ? 'text-positive' : tone === 'caution' ? 'text-caution' : 'text-negative';
  return (
    <section aria-label="Planning verdict" className={cx('rounded-sm border px-5 py-5 sm:px-6 sm:py-6', ring)}>
      <p className={cx('font-mono text-[10px] leading-4 tracking-[0.18em] uppercase', ink)}>
        {eyebrow}
      </p>
      <h2 className="mt-2 font-display text-2xl leading-tight font-semibold tracking-tight text-balance text-ink sm:text-3xl">
        {headline}
      </h2>
      <div className="mt-3 max-w-prose text-sm leading-6 text-ink">{children}</div>
    </section>
  );
}

function VerdictBanner({
  planning,
  nameOf,
  deadlineDay,
  closurePremiumCents,
}: {
  readonly planning: PlanningResult;
  readonly nameOf: (id: string) => string;
  readonly deadlineDay: number;
  readonly closurePremiumCents: number;
}) {
  switch (planning.kind) {
    case 'FEASIBLE': {
      const best = planning.plans[0];
      // A set with nothing left to obtain still solves -- the solver returns a
      // route of zero legs, at zero cost, completing today. That is a correct
      // answer to an empty question, and rendering it as a plan produces the
      // "$0 all-in, 0 days elapsed" nonsense. Say what is actually true.
      if (best.legs.length === 0) {
        return (
          <BannerShell
            tone="positive"
            eyebrow="Nothing to route"
            headline={<>Every member of this set is already on the object</>}
          >
            <p>
              There is no route to plan, because there is nothing left to obtain. What remains is a
              finishing and authentication decision, not a logistics one &mdash; so there is no cost, no
              itinerary and no uplift to quote here.
            </p>
          </BannerShell>
        );
      }
      return (
        <BannerShell
          tone="positive"
          eyebrow="Route found"
          headline={
            <>
              Complete by <DateText day={best.completionDay} />, for <Money cents={best.costCents} />
            </>
          }
        >
          <p>
            {planning.plans.length === 1
              ? 'One route survives every constraint.'
              : `${pluralise(planning.plans.length, 'route')} survive every constraint, ranked below by net uplift.`}{' '}
            The recommended plan collects {pluralise(best.signersObtained.length, 'signature')} across{' '}
            {pluralise(best.legs.length, 'leg')} and returns the object home{' '}
            <Countdown to={best.completionDay} now={NOW} /> — with{' '}
            {deadlineDay - best.completionDay} days of slack against your deadline.
          </p>
          <p className="mt-2 text-ink-muted">
            Binding constraint: {best.bindingConstraint}
          </p>
        </BannerShell>
      );
    }

    case 'PARTIAL': {
      const total = planning.obtained.length + planning.unobtainable.length;
      const missingNames = planning.unobtainable.map((s) => nameOf(s as string)).join(' and ');
      return (
        <BannerShell
          tone="caution"
          eyebrow="Partial — and this is the answer, not a failure"
          headline={
            <>
              {planning.obtained.length} of {total} by your deadline
            </>
          }
        >
          <p className="text-base leading-7">
            {planning.marginalCostOfLastCents !== null && planning.extraDaysForFull !== null ? (
              <>
                The {ordinalWord(total)} costs{' '}
                <strong className="font-semibold">
                  <Money cents={planning.marginalCostOfLastCents} />
                </strong>{' '}
                and{' '}
                <strong className="font-semibold">
                  {planning.extraDaysForFull} more {planning.extraDaysForFull === 1 ? 'day' : 'days'}
                </strong>
                .
              </>
            ) : planning.marginalCostOfLastCents !== null ? (
              <>
                The {ordinalWord(total)} costs{' '}
                <strong className="font-semibold">
                  <Money cents={planning.marginalCostOfLastCents} />
                </strong>{' '}
                more, but no complete route lands inside the planning horizon at any date.
              </>
            ) : (
              <>
                There is no price at which the {ordinalWord(total)} lands inside the horizon: the
                partial route below is the whole of what is reachable.
              </>
            )}
          </p>
          <p className="mt-3">
            Still open: {missingNames.length > 0 ? missingNames : 'nothing'}. That trade — a known
            sum and a known delay against a known set premium — is a decision an operator can
            actually take. &ldquo;Cheapest route: {''}
            <Money cents={planning.best.costCents} />&rdquo; on its own would not be.
          </p>
        </BannerShell>
      );
    }

    case 'TIME_INFEASIBLE':
      return (
        <BannerShell
          tone="caution"
          eyebrow="Reachable — but not in time"
          headline={
            <>
              {planning.extraDaysNeeded} more {planning.extraDaysNeeded === 1 ? 'day' : 'days'} than
              you have
            </>
          }
        >
          <p>{planning.explanation}</p>
          <dl className="mt-4 grid gap-3 sm:grid-cols-3">
            <div>
              <dt className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                Earliest completion
              </dt>
              <dd className="mt-1 tnum font-display text-lg font-semibold text-ink">
                <DateText day={planning.earliestCompletionDay} />
              </dd>
            </div>
            <div>
              <dt className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                Your deadline
              </dt>
              <dd className="mt-1 tnum font-display text-lg font-semibold text-ink">
                <DateText day={planning.deadlineDay} />
              </dd>
            </div>
            <div>
              <dt className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                Shortfall
              </dt>
              <dd className="mt-1 tnum font-display text-lg font-semibold text-negative">
                {planning.extraDaysNeeded} days
              </dd>
            </div>
          </dl>
          <p className="mt-4 text-ink-muted">
            Nothing here is structurally closed. Move the deadline out by {planning.extraDaysNeeded}{' '}
            days in the sandbox below and the same set solves.
          </p>
        </BannerShell>
      );

    case 'BUDGET_INFEASIBLE':
      return (
        <BannerShell
          tone="caution"
          eyebrow="Reachable — but not at this price"
          headline={
            <>
              Over budget by <Money cents={planning.overageCents} />
            </>
          }
        >
          <p>{planning.explanation}</p>
          <dl className="mt-4 grid gap-3 sm:grid-cols-3">
            <div>
              <dt className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                Cheapest complete route
              </dt>
              <dd className="mt-1 font-display text-lg font-semibold text-ink">
                <Money cents={planning.minimumFeasibleCents} />
              </dd>
            </div>
            <div>
              <dt className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                Your budget
              </dt>
              <dd className="mt-1 font-display text-lg font-semibold text-ink">
                <Money cents={planning.budgetCents} />
              </dd>
            </div>
            <div>
              <dt className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                Overage
              </dt>
              <dd className="mt-1 font-display text-lg font-semibold text-negative">
                <Money cents={planning.overageCents} />
              </dd>
            </div>
          </dl>
          <p className="mt-4 text-ink-muted">
            Raise the budget to <Money cents={planning.minimumFeasibleCents} /> in the sandbox and
            the route appears. It is worth checking that number against the set premium before you
            do.
          </p>
        </BannerShell>
      );

    case 'STRUCTURALLY_INFEASIBLE': {
      const blockers = planning.blockingSigners.map((s) => nameOf(s as string));
      return (
        <BannerShell
          tone="negative"
          eyebrow={`Structurally infeasible — ${planning.reason.toLowerCase().replace(/_/g, ' ')}`}
          headline={
            planning.reason === 'WINDOW_CLOSED'
              ? 'This set can never be completed'
              : planning.reason === 'EXCLUSIVITY_CONFLICT'
                ? 'Two signers, two vendors, one object'
                : planning.reason === 'FORMAT_DECLINED'
                  ? 'Not at any price, on this object'
                  : 'No reachable window inside the horizon'
          }
        >
          <p className="text-base leading-7">{planning.explanation}</p>

          {planning.reason === 'WINDOW_CLOSED' ? (
            <p className="mt-3">
              This is not the search failing. No budget, no deadline and no channel changes it:{' '}
              {blockers.join(' and ')} {blockers.length === 1 ? 'is' : 'are'} out of reach
              permanently, so the population of complete examples is now fixed and can only shrink.
              That is precisely why the closure premium on this set is{' '}
              <Money cents={closurePremiumCents} /> — you are being asked to price scarcity, not
              logistics. The honest next move is to re-target a smaller recognised set, or sell as
              is.
            </p>
          ) : null}

          {planning.reason === 'EXCLUSIVITY_CONFLICT' ? (
            <p className="mt-3">
              Neither signer is unavailable. {blockers.join(' and ')} are each individually
              obtainable — but each is contractually locked to a different vendor, and those
              vendors&rsquo; only windows overlap in time. One physical object cannot be in two
              places, so the set is unreachable for a reason that has nothing to do with health,
              price or willingness. Cancel one of the colliding events in the sandbox, or move a
              signer off exclusivity, and watch it resolve.
            </p>
          ) : null}

          {planning.reason === 'NO_APPEARANCE' ? (
            <p className="mt-3">
              {blockers.join(' and ')} {blockers.length === 1 ? 'has' : 'have'} no legal, reachable
              window inside the 420-day horizon. That can change — an announced date, a private
              signing — which is what makes this different from a closed window.
            </p>
          ) : null}

          {planning.reason === 'FORMAT_DECLINED' ? (
            <p className="mt-3">
              A format refusal is absolute and cheap to discover, which is why it is checked before
              any route search runs. The set is reachable on a different object.
            </p>
          ) : null}
        </BannerShell>
      );
    }
    default: {
      // A new PlanningResult variant must break the build here, not a live URL.
      const unreachable: never = planning;
      return unreachable;
    }
  }
}

/* ------------------------------------------------------------ plan cards */

function PlanCard({
  plan,
  recommended,
  nameOf,
}: {
  readonly plan: Plan;
  readonly recommended: boolean;
  readonly nameOf: (id: string) => string;
}) {
  return (
    <div
      className={cx(
        'flex flex-col rounded-sm border bg-paper-raised',
        recommended ? 'border-accent shadow-[0_0_0_1px_var(--accent)]' : 'border-rule',
      )}
    >
      <div
        className={cx(
          'flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b px-4 py-3',
          recommended ? 'border-accent/40 bg-accent-soft' : 'border-rule',
        )}
      >
        <h3 className="font-display text-base leading-tight font-semibold text-ink">
          {PLAN_LABEL[plan.label]}
        </h3>
        {recommended ? <Badge variant="info">Recommended</Badge> : null}
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 px-4 py-4 text-sm">
        <div>
          <dt className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">Cost</dt>
          <dd className="mt-0.5 tnum font-display text-xl font-semibold text-ink">
            <Money cents={plan.costCents} />
          </dd>
        </div>
        <div>
          <dt className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
            Net uplift
          </dt>
          <dd
            className={cx(
              'mt-0.5 tnum font-display text-xl font-semibold',
              plan.netUpliftCents >= 0 ? 'text-positive' : 'text-negative',
            )}
          >
            <Money cents={plan.netUpliftCents} />
          </dd>
        </div>
        <div>
          <dt className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
            of which expected loss
          </dt>
          <dd className="mt-0.5 tnum text-ink-muted">
            <Money cents={plan.expectedLossCents} />
          </dd>
        </div>
        <div>
          <dt className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
            Survival
          </dt>
          <dd className="mt-0.5 tnum text-ink">
            <Pct ppm={plan.survivalPpm} />
          </dd>
        </div>
        <div>
          <dt className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
            Completes
          </dt>
          <dd className="mt-0.5 text-ink">
            <DateText day={plan.completionDay} />
          </dd>
        </div>
        <div>
          <dt className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
            Elapsed
          </dt>
          <dd className="mt-0.5 tnum text-ink">{plan.elapsedDays} days</dd>
        </div>
        <div>
          <dt className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
            Resulting floor tier
          </dt>
          <dd className="mt-0.5 text-ink">{TIER_LABEL[plan.resultingFloorTier]}</dd>
        </div>
        <div>
          <dt className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
            Signatures
          </dt>
          <dd className="mt-0.5 text-ink">
            {plan.signersObtained.map((s) => nameOf(s as string)).join(', ')}
          </dd>
        </div>
      </dl>

      <p className="mt-auto border-t border-rule px-4 py-2.5 text-xs leading-5 text-ink-muted">
        {plan.bindingConstraint}
      </p>
    </div>
  );
}

/* ---------------------------------------------------------------- legs */

function LegCard({ leg, nameOf }: { readonly leg: PlanLeg; readonly nameOf: (id: string) => string }) {
  const { start, end } = legDays(leg);
  const splits: readonly { label: string; cents: number }[] = [
    { label: 'Signing fee', cents: leg.feeCents },
    { label: 'Admission', cents: leg.admissionCents },
    { label: 'Transfer', cents: leg.transferCents },
    { label: 'Runner', cents: leg.runnerCents },
  ];
  return (
    <li className="rounded-sm border border-rule bg-paper-raised">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-rule px-4 py-3">
        <div className="flex items-baseline gap-2.5">
          <span className="font-mono text-[10px] tracking-[0.14em] text-ink-faint uppercase">
            Leg {leg.index + 1}
          </span>
          <div>
            <h4 className="font-display text-base leading-tight font-semibold text-ink">
              {legHeadline(leg)}
            </h4>
            <p className="mt-0.5 font-mono text-[10px] tracking-[0.08em] text-ink-faint uppercase">
              {legSubline(leg)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {leg.authTier ? <Badge variant="info">{TIER_LABEL[leg.authTier]}</Badge> : null}
          <span className="tnum text-xs text-ink-muted">
            <DateShort day={start} />
            {start === end ? null : (
              <>
                {' – '}
                <DateShort day={end} />
              </>
            )}
          </span>
        </div>
      </div>

      <div className="grid gap-4 px-4 py-3.5 sm:grid-cols-2">
        <div>
          <p className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
            Signatures collected
          </p>
          <p className="mt-1 text-sm leading-6 text-ink">
            {leg.signerIds.length === 0
              ? leg.kind === 'RETURN'
                ? 'None — this leg carries the object home, insured.'
                : 'None'
              : leg.signerIds.map((s) => nameOf(s as string)).join(', ')}
          </p>
          <p className="mt-3 font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
            Custody
          </p>
          <p className="mt-1 text-sm leading-6 text-ink">{holderLabel(leg.holderId as string)}</p>
        </div>

        <dl className="text-sm">
          {splits.map((s) => (
            <div key={s.label} className="flex items-baseline justify-between gap-3 border-b border-rule py-1">
              <dt className="text-ink-muted">{s.label}</dt>
              <dd className="tnum text-ink">
                <Money cents={s.cents} />
              </dd>
            </div>
          ))}
          <div className="flex items-baseline justify-between gap-3 py-1.5">
            <dt className="font-semibold text-ink">Leg total</dt>
            <dd className="tnum font-display font-semibold text-ink">
              <Money cents={leg.totalCents} />
            </dd>
          </div>
        </dl>
      </div>

      <p className="border-t border-rule px-4 py-2.5 text-xs leading-5 text-ink-muted">
        {leg.rationale}
        <RejectedNote leg={leg} />
      </p>
    </li>
  );
}

/**
 * The best rejected alternative for a leg, worded honestly.
 *
 * The delta is all-in, not a fee comparison, so a NEGATIVE delta is a real and
 * interesting case: the other window quoted less in fees and still lost, on
 * transfer or on timing. Printing "worse" over a negative number would be a
 * lie, so each sign gets its own sentence.
 */
function RejectedNote({ leg }: { readonly leg: PlanLeg }) {
  if (leg.rejectedAlternative === null || leg.rejectedAlternative === '') return null;
  const delta = leg.rejectedDeltaCents;
  return (
    <>
      {' '}
      Rejected: {leg.rejectedAlternative}
      {delta === null ? (
        '.'
      ) : delta > 0 ? (
        <>
          {' — '}
          <Money cents={delta} /> more, all in.
        </>
      ) : delta < 0 ? (
        <>
          {' — '}
          <Money cents={-delta} /> cheaper on fees, but it lost this leg on transfer or timing.
        </>
      ) : (
        <>{' — the same money all in; this one wins on timing.'}</>
      )}
    </>
  );
}

/* ------------------------------------------------------------ risk block */

function RiskLayer({
  layer,
  factors,
}: {
  readonly layer: (typeof LAYERS)[number];
  readonly factors: readonly RiskFactor[];
}) {
  if (factors.length === 0) return null;
  const combined = combineIndependent(factors.map((f) => f.hazardPpm));
  const copy = LAYER_COPY[layer];
  return (
    <div className="rounded-sm border border-rule bg-paper-raised">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-rule px-4 py-3">
        <h4 className="font-display text-base leading-tight font-semibold text-ink">{copy.title}</h4>
        <span className="tnum text-xs text-ink-muted">
          survives <Pct ppm={PPM - combined} />
        </span>
      </div>
      <p className="border-b border-rule px-4 py-2.5 text-xs leading-5 text-ink-muted">
        {copy.blurb}
      </p>
      <ul className="divide-y divide-rule">
        {factors.map((f, i) => (
          <li key={`${f.label}-${i}`} className="px-4 py-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="text-sm text-ink">{f.label}</span>
              <span className="flex items-center gap-2">
                <span className="tnum text-xs text-ink-muted">
                  <Pct ppm={f.hazardPpm} />
                </span>
                <Badge variant={f.recoverable ? 'caution' : 'negative'}>
                  {f.recoverable ? 'Recoverable' : 'Terminal'}
                </Badge>
              </span>
            </div>
            <p className="mt-1 text-xs leading-5 text-ink-muted">{f.note}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ page */

export default async function PlannerCasePage({
  params,
  searchParams,
}: PageProps<'/planner/[caseId]'>) {
  const { caseId } = await params;
  const query = await searchParams;
  const rawSandbox = Array.isArray(query.sandbox) ? query.sandbox[0] : query.sandbox;

  // Never throws: a mangled link yields the empty scenario and the real world,
  // not a dead route.
  const scenario = decodeScenario(rawSandbox);
  const detail = caseDetail(caseId as CaseId, scenario);
  if (!detail) notFound();

  const { planning, completability } = detail;
  const nameOf = nameLookup(detail.members);
  const descriptions = describeScenario(scenario);

  const plans: readonly Plan[] =
    planning.kind === 'FEASIBLE'
      ? planning.plans
      : planning.kind === 'PARTIAL'
        ? [planning.best]
        : [];
  const selected: Plan | null = plans[0] ?? null;
  const recommendedLabel: PlanLabel | null =
    planning.kind === 'FEASIBLE'
      ? planning.recommended
      : planning.kind === 'PARTIAL'
        ? planning.best.label
        : null;

  const frontier =
    planning.kind === 'FEASIBLE' || planning.kind === 'PARTIAL' ? planning.frontier : [];
  const contingencies: readonly Contingency[] =
    planning.kind === 'FEASIBLE' || planning.kind === 'PARTIAL' ? planning.contingencies : [];

  const perWeek = savingsPerWeekCents(frontier);
  const unrecoverable = contingencies.filter((c) => !c.recoverable);

  // A closed set still solves: with no targets the solver returns a route of
  // zero legs, at zero cost, completing today, and every downstream panel then
  // renders "$0 all-in, 0 days elapsed" over an empty table. The engine is not
  // wrong -- the question was empty -- so the honest fix is here, in the view.
  const nothingToRoute =
    planning.kind === 'FEASIBLE' && selected !== null && selected.legs.length === 0;

  // The itinerary reconciles: the terminal RETURN leg carries the journey home,
  // so the leg totals add up to the headline route total rather than falling
  // short of it by the cost of getting the object back.
  const legTotalCents = (selected?.legs ?? []).reduce((acc, leg) => acc + leg.totalCents, 0);

  const timelineLegs: readonly TimelineLeg[] = (selected?.legs ?? []).map((leg) => {
    const { start, end } = legDays(leg);
    return {
      index: leg.index,
      city: leg.city,
      startDay: start,
      endDay: end,
      signatureCount: leg.signerIds.length,
    };
  });

  // Sandbox targets come out of the plan itself, so the controls can only name
  // events this route actually depends on.
  const sandboxEvents: readonly SandboxEvent[] = (() => {
    const byId = new Map<string, SandboxEvent>();
    for (const leg of selected?.legs ?? []) {
      const evId = eventIdOfOpportunity(leg.opportunityId as string | null);
      if (evId === null || byId.has(evId)) continue;
      const perSigner = Math.max(0, Math.round(leg.feeCents / Math.max(1, leg.signerIds.length)));
      byId.set(evId, {
        eventId: evId,
        label: `${leg.city} — leg ${leg.index + 1}`,
        offers: leg.signerIds.map((s) => ({
          signerId: s as string,
          name: nameOf(s as string),
          feeCents: perSigner,
        })),
      });
    }
    return Array.from(byId.values());
  })();

  const sandboxSigners: readonly SandboxSigner[] = detail.members.map((m) => ({
    id: m.id as string,
    name: m.name,
    status: m.status,
  }));

  const obtainedCount = completability.present.length;
  const memberCount = detail.set.members.length;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10">
      {/* ------------------------------------------------------- masthead */}
      <nav aria-label="Breadcrumb" className="mb-4">
        <Link
          href="/planner"
          className="font-mono text-[11px] tracking-[0.1em] text-ink-muted uppercase no-underline hover:text-accent-ink"
        >
          ← All plannable cases
        </Link>
      </nav>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <SectionHeading
          as="h1"
          eyebrow={`${detail.property.title} · ${detail.set.name}`}
          title={detail.item.title}
          description={
            <>
              {detail.set.blurb} <SimBadge className="ml-1 align-middle" />
            </>
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant={
              detail.harm.verdict === 'PROCEED'
                ? 'positive'
                : detail.harm.verdict === 'PROCEED_WITH_CARE'
                  ? 'caution'
                  : 'negative'
            }
            title="Do-no-harm gate, from the harm assessment"
          >
            {detail.harm.verdict.toLowerCase().replace(/_/g, ' ')}
          </Badge>
          <Badge variant="neutral">{detail.kase.stage.toLowerCase()}</Badge>
        </div>
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Deadline"
          value={<DateShort day={detail.deadlineDay} />}
          delta={<Countdown to={detail.deadlineDay} now={NOW} />}
          footnote="Every route below must return the object home, authenticated, before this date."
        />
        <StatTile
          label="Budget"
          value={<Money cents={detail.budgetCents} />}
          footnote="All-in: fees, admissions, transfers, runner days and expected monetary loss."
        />
        <StatTile
          label="Insured value today"
          value={<Money cents={detail.valuation.valueCents} />}
          footnote={`Floor tier ${TIER_LABEL[detail.valuation.floorTier].toLowerCase()}; ${detail.valuation.compCount} comparable sales.`}
        />
        <StatTile
          label="Positions outstanding"
          value={`${completability.missing.length} of ${memberCount}`}
          delta={
            completability.nextWindowClosesInDays !== null
              ? `next window shuts in ${completability.nextWindowClosesInDays}d`
              : undefined
          }
          deltaTone={
            completability.nextWindowClosesInDays !== null &&
            completability.nextWindowClosesInDays < 120
              ? 'negative'
              : 'neutral'
          }
          footnote={completability.explanation}
        />
      </div>

      <div className="mt-4">
        <ProgressMeter
          fraction={memberCount === 0 ? 0 : obtainedCount / memberCount}
          label={`${obtainedCount} of ${memberCount} obtained`}
          tone={completability.tainted.length > 0 ? 'negative' : 'accent'}
        />
      </div>

      {/* --------------------------------------------------- stale overlay */}
      {detail.staleOps.length > 0 ? (
        <div className="mt-6 rounded-sm border border-caution/50 bg-caution-soft px-4 py-3.5">
          <p className="font-mono text-[10px] tracking-[0.18em] text-caution uppercase">
            Scenario partly stale
          </p>
          <p className="mt-1.5 text-sm leading-6 text-ink">
            This link was built against a different world. The following changes no longer apply and
            were dropped before solving — everything below is the result <em>without</em> them:
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink">
            {detail.staleOps.map((op, i) => (
              <li key={`${op}-${i}`}>{op}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {descriptions.length > 0 ? (
        <div className="mt-6 flex flex-wrap items-center gap-2 rounded-sm border border-accent/40 bg-accent-soft px-4 py-2.5">
          <Badge variant="info">Sandbox</Badge>
          <span className="text-sm text-ink">
            You are looking at a what-if, not the file: {descriptions.join('; ')}.
          </span>
          <Link
            href={`/planner/${detail.kase.id}`}
            className="font-mono text-[11px] tracking-[0.1em] text-accent-ink uppercase underline decoration-accent/40 underline-offset-2"
          >
            Reset
          </Link>
        </div>
      ) : null}

      {/* -------------------------------------------------------- 1. verdict */}
      <div className="mt-6">
        <VerdictBanner
          planning={planning}
          nameOf={nameOf}
          deadlineDay={detail.deadlineDay}
          closurePremiumCents={detail.set.closurePremiumCents}
        />
      </div>

      {/* ---------------------------------------------------------- 2. plans */}
      {plans.length > 0 && !nothingToRoute ? (
        <section className="mt-12">
          <SectionHeading
            eyebrow="Ranked routes"
            title="What the solver will actually do"
            description="Ordered by net uplift, then by id so the ranking is reproducible. Each is exactly optimal for its own objective — these are not four samples from one search."
          />
          <div className="mt-5 grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
            {plans.map((plan) => (
              <PlanCard
                key={plan.id}
                plan={plan}
                recommended={plan.label === recommendedLabel}
                nameOf={nameOf}
              />
            ))}
          </div>
          <p className="mt-4 max-w-prose text-sm leading-6 text-ink-muted">
            <strong className="font-semibold text-ink">
              &ldquo;Lowest expected cost&rdquo; is precise, not a slogan.
            </strong>{' '}
            It is the lowest cost <em>including expected monetary loss</em> — fees, admissions,
            transfers and runner days, plus insured value multiplied by the route&rsquo;s loss
            hazard. It is not the lowest sticker price, and a route can win it while quoting more in
            fees, because it spends less time in someone else&rsquo;s hands.
          </p>
        </section>
      ) : null}

      {/* ------------------------------------------------------ 3. itinerary */}
      {selected && !nothingToRoute ? (
        <section className="mt-12">
          <SectionHeading
            eyebrow="Itinerary"
            title="The shape of the journey"
            description="Bars are the days the object is committed to an event or a mail-in window; the dashed spans between them are transit, when it is in someone else's custody."
          />
          <figure className="mt-5">
            <ItineraryTimeline
              legs={timelineLegs}
              now={NOW}
              deadlineDay={detail.deadlineDay}
              completionDay={selected.completionDay}
            />
            <figcaption className="mt-2 text-xs leading-5 text-ink-muted">
              {pluralise(selected.legs.length, 'leg')} over{' '}
              {pluralise(selected.elapsedDays, 'day')}, finishing <DateText day={selected.completionDay} /> —{' '}
              {selected.completionDay <= detail.deadlineDay
                ? `${detail.deadlineDay - selected.completionDay} days inside the deadline.`
                : `${selected.completionDay - detail.deadlineDay} days past the deadline.`}
            </figcaption>
          </figure>

          <ul className="mt-5 grid gap-4 lg:grid-cols-2">
            {selected.legs.map((leg) => (
              <LegCard key={leg.index} leg={leg} nameOf={nameOf} />
            ))}
          </ul>

          <div className="mt-4 flex flex-wrap items-baseline justify-between gap-3 rounded-sm border border-rule bg-paper-sunken px-4 py-3">
            <span className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
              Route total, including expected loss
            </span>
            <span className="tnum font-display text-xl font-semibold text-ink">
              <Money cents={selected.costCents} />
            </span>
          </div>
          <p className="mt-2 max-w-prose text-xs leading-5 text-ink-muted">
            {legTotalCents === selected.costCents ? (
              <>
                The {pluralise(selected.legs.length, 'leg')} above sum to exactly this figure. The
                journey home is a leg of its own, so the itinerary reconciles to its own total
                instead of quietly omitting the cost of getting the object back.
              </>
            ) : (
              <>
                The legs above sum to <Money cents={legTotalCents} />; the difference against the
                route total is expected monetary loss, which is priced on the route rather than on
                any one leg.
              </>
            )}
          </p>
        </section>
      ) : null}

      {/* ------------------------------------------------------- 4. frontier */}
      {nothingToRoute ? null : (
      <section className="mt-12">
        <SectionHeading
          eyebrow="Cost versus date"
          title="What patience is worth"
          description="An epsilon-constraint sweep, run downwards: the cost solve is repeated under progressively TIGHTER completion caps, asking what it would cost to finish sooner. Every point is exactly optimal under its own cap, so this is a frontier rather than a handful of scalar optima."
        />
        {frontier.length > 0 ? (
          <figure className="mt-5">
            <FrontierChart points={frontier} deadlineDay={detail.deadlineDay} />
            <figcaption className="mt-3 max-w-prose text-sm leading-6 text-ink-muted">
              {frontier.length === 1 ? (
                <>
                  <strong className="font-semibold text-ink">
                    There is no faster route to buy.
                  </strong>{' '}
                  The sweep asks the only question worth asking of an optimum — what would it cost
                  to finish sooner — by capping completion a week earlier, then earlier again. Not
                  one tighter cap solves at all, so this single point is the whole curve. That
                  usually means the plan is a single leg, or the binding signing window simply
                  cannot move: no amount of money brings the date forward.
                </>
              ) : perWeek !== null && perWeek > 0 ? (
                <>
                  <strong className="font-semibold text-ink">
                    Finishing a week sooner costs about <Money cents={perWeek} />.
                  </strong>{' '}
                  The frontier rises to the left because speed has to be bought: a tighter cap
                  forces the route onto a nearer, dearer window or a faster channel. Read the other
                  way, that is what each extra week of patience is worth.
                </>
              ) : perWeek !== null && perWeek < 0 ? (
                <>
                  <strong className="font-semibold text-ink">
                    Finishing sooner is about <Money cents={-perWeek} /> a week cheaper here.
                  </strong>{' '}
                  Unusual, and worth reading twice: the cheap supply is early, so the tighter caps
                  land on it and the later dates pay more. Take the earliest date on the curve.
                </>
              ) : (
                <>
                  <strong className="font-semibold text-ink">Speed is free here.</strong>{' '}
                  Cost is flat across every date the sweep could reach, so take the earliest one.
                </>
              )}{' '}
              {frontier.length > 1 ? (
                <>
                  {pluralise(frontier.length, 'achievable date')}, from{' '}
                  <DateShort day={frontier[0].completionDay} /> to{' '}
                  <DateShort day={frontier[frontier.length - 1].completionDay} />, the latest being
                  the unconstrained cost optimum.{' '}
                </>
              ) : null}
              The cost axis does not start at zero — the question is the spread between these
              routes, and a zero-anchored axis would flatten it to nothing.
            </figcaption>
          </figure>
        ) : selected ? (
          <p className="mt-5 max-w-prose rounded-sm border border-dashed border-rule-strong bg-paper-raised px-4 py-5 text-sm leading-6 text-ink-muted">
            No curve to draw, and the reason is itself the answer. The sweep caps completion
            progressively earlier than the recommended date and re-solves, so a curve exists only
            where a faster route exists. Here none does: the recommended date is the earliest this
            set can be closed at any price, because the plan has no leg that could be brought
            forward and the binding signing window will not move. Moving your deadline does not
            change that — a later deadline cannot make a route finish sooner.
          </p>
        ) : (
          <p className="mt-5 max-w-prose rounded-sm border border-dashed border-rule-strong bg-paper-raised px-4 py-5 text-sm leading-6 text-ink-muted">
            No frontier: there is no complete route to sweep. A frontier is the set of exactly
            optimal complete routes under progressively tighter date caps, and every one of those
            caps returns nothing here. The verdict above is the answer.
          </p>
        )}
      </section>
      )}

      {/* ---------------------------------------------------- 5. contingency */}
      {contingencies.length > 0 && !nothingToRoute ? (
        <section className="mt-12">
          <SectionHeading
            eyebrow="Contingency"
            title="And if he says no?"
            description="A refusal is a retry, not a terminal failure — so each one is priced by re-solving with that window removed. This is the question an operator asks first and most route planners never answer."
          />
          {unrecoverable.length > 0 ? (
            <p className="mt-4 rounded-sm border border-negative/50 bg-negative-soft px-4 py-3 text-sm leading-6 text-ink">
              <strong className="font-semibold">
                {unrecoverable.length} of {contingencies.length}
              </strong>{' '}
              of these have no recovery inside your deadline. If one of those signers declines, the
              set goes unfinished this cycle — the route below is single-threaded through them.
            </p>
          ) : null}
          <div className="mt-4">
            <Table caption="Contingencies by leg and signer">
              <THead>
                <TR>
                  <TH>Leg</TH>
                  <TH>If this happens</TH>
                  <TH>Recovery</TH>
                  <TH numeric>Extra cost</TH>
                  <TH numeric>Extra days</TH>
                </TR>
              </THead>
              <TBody>
                {contingencies.map((c, i) => (
                  <TR key={`${c.legIndex}-${c.signerId}-${i}`}>
                    <TD>
                      <span className="font-mono text-xs text-ink-faint">{c.legIndex + 1}</span>{' '}
                      {selected?.legs[c.legIndex]?.city ?? ''}
                    </TD>
                    <TD>{c.trigger}</TD>
                    <TD>
                      <span className="flex flex-wrap items-center gap-2">
                        <Badge variant={c.recoverable ? 'caution' : 'negative'}>
                          {c.recoverable ? 'Recoverable' : 'No recovery'}
                        </Badge>
                        <span className="text-ink-muted">{c.recoveryLabel ?? '—'}</span>
                      </span>
                    </TD>
                    <TD numeric>
                      {c.extraCostCents !== null ? <Money cents={c.extraCostCents} /> : '—'}
                    </TD>
                    <TD numeric>{c.extraDays !== null ? `${c.extraDays}` : '—'}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        </section>
      ) : null}

      {/* ----------------------------------------------------------- 6. risk */}
      {selected && !nothingToRoute ? (
        <section className="mt-12">
          <SectionHeading
            eyebrow="Risk decomposition"
            title={
              <>
                <Pct ppm={selected.survivalPpm} /> survival, by layer
              </>
            }
            description="Three layers, priced separately, because they are not the same kind of thing and must not be collapsed into one number."
          />
          <div className="mt-5 grid gap-4 lg:grid-cols-3">
            {LAYERS.map((layer) => (
              <RiskLayer
                key={layer}
                layer={layer}
                factors={selected.riskBreakdown.filter((f) => f.layer === layer)}
              />
            ))}
          </div>
          <Card className="mt-5" ariaLabel="Why survival is reported and not optimized">
            <CardHeader>
              <CardTitle>Survival probability is reported, not optimized</CardTitle>
            </CardHeader>
            <CardBody>
              <p className="max-w-prose leading-6">
                The solver does not search for the route that minimises this number, and that is a
                deliberate refusal rather than an omission. Most of what such a search would buy
                down is <em>recoverable</em>: the contingency table above prices a refusal at a few
                hundred dollars and a few weeks. The transfer layer is not recoverable — loss in
                transit ends the case.
              </p>
              <p className="mt-3 max-w-prose leading-6">
                Optimising one blended survival figure would let the solver trade those against each
                other: accept an extra custody leg, and its terminal hazard, in exchange for
                avoiding a recoverable refusal. That is the wrong trade, and no weighting makes it
                the right one. So the layers are reported side by side and the judgement stays with
                the operator.
              </p>
            </CardBody>
          </Card>
        </section>
      ) : null}

      {/* -------------------------------------------------------- 7. sandbox */}
      <section className="mt-12">
        <SectionHeading
          eyebrow="What-if sandbox"
          title="Break the plan on purpose"
          description="Cancel the event the route depends on. Retire a signer and watch the verdict turn structural. Move the deadline until a time-infeasible case solves. Each change re-runs the whole engine on the server."
        />
        <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Sandbox
            scenario={scenario}
            descriptions={descriptions}
            events={sandboxEvents}
            signers={sandboxSigners}
            deadlineDay={detail.deadlineDay}
            budgetCents={detail.budgetCents}
            now={NOW}
          />
          <Card ariaLabel="How the sandbox works">
            <CardHeader>
              <CardTitle>It all lives in the URL</CardTitle>
            </CardHeader>
            <CardBody>
              <p className="leading-6">
                A scenario is a short ordered list of typed operations, encoded into{' '}
                <code className="font-mono text-xs text-accent-ink">?sandbox=</code>. There is no
                row in a database, no session, no time-to-live and nothing to clean up.
              </p>
              <p className="mt-3 leading-6">
                So the link is the artifact. Copy the address bar and you have shared the entire
                what-if; open someone else&rsquo;s and you have <em>forked</em> it, because your
                next change appends to your copy of the list rather than theirs. That is also the
                whole security model: the ops are validated against a closed union, and a mangled
                link falls back to the real world instead of erroring.
              </p>
              <p className="mt-3 leading-6 text-ink-muted">
                Ops may not rewrite the past. A cancellation or a fee change aimed at a window that
                has already opened is dropped and reported above, rather than silently applied — a
                shared link must not be able to edit settled history.
              </p>
            </CardBody>
          </Card>
        </div>
      </section>

      <div className="mt-12 flex flex-wrap gap-3 border-t border-rule pt-6">
        <Link href="/planner" className={buttonClasses('secondary', 'md')}>
          All plannable cases
        </Link>
        <Link href="/methodology" className={buttonClasses('ghost', 'md')}>
          How the planner is calibrated
        </Link>
      </div>
    </div>
  );
}
