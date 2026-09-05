import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { dayOfSlot } from '@/lib/core/time';
import { NOW } from '@/lib/data/views';
import type {
  HarmVerdict, Plan, PlanningResult, ValuationLine,
} from '@/lib/domain/results';
import type { CompletabilityVerdict, Signer } from '@/lib/domain/types';
import { quote, type QuoteResult } from '@/lib/engine/quote';
import { Countdown, DateShort, DateText, Money, MoneyShort, Pct, SimBadge } from '@/lib/ui/format';
import {
  Badge, Card, CardBody, CardFooter, CardHeader, CardTitle, DefinitionList,
  EmptyState, ProgressMeter, SectionHeading, StatTile, TBody, TD, TH, THead, TR,
  Table, buttonClasses, cx,
} from '@/lib/ui/primitives';
import {
  CONDITION_LABEL, FORMAT_LABEL, PLACEMENT_LABEL, TIER_LABEL,
  parseDraft, stateToParams, toQuery, type SearchParams,
} from '../draft';

export const metadata: Metadata = {
  title: 'Completion report',
  description:
    'What a partially-signed object is worth as it stands, what it would be worth finished, what the next signature is worth, the cheapest route to it, and whether finishing it would destroy value. Entirely simulated.',
};

const INTAKE = '/intake';

/**
 * Print rules, inline rather than in globals.css: this is the only route in the
 * application that is meant to come out of a printer, and the instruction card
 * is the only part of it that physically travels with the object.
 *
 * Colours are forced to black on white for the card because a browser will not
 * print background fills by default, and a card whose "do not do this" panel
 * prints as white-on-white is worse than no card.
 */
const PRINT_CSS = `
@media print {
  @page { margin: 14mm; }
  .no-print { display: none !important; }
  .instruction-card {
    break-before: page;
    break-inside: avoid;
    border: 1.5pt solid #000 !important;
    background: #fff !important;
    color: #000 !important;
  }
  .instruction-card * { color: #000 !important; background: transparent !important; }
}
`;

/* ------------------------------------------------------------- vocabulary */

const HARM_COPY: Readonly<Record<HarmVerdict, {
  readonly badge: 'positive' | 'caution' | 'negative';
  readonly headline: string;
  readonly lead: string;
}>> = {
  PROCEED: {
    badge: 'positive',
    headline: 'Proceed',
    lead: 'Nothing about this object argues against finishing it. Work to the instruction card and the value the plan projects is the value you should expect.',
  },
  PROCEED_WITH_CARE: {
    badge: 'caution',
    headline: 'Proceed with care',
    lead: 'Completion is worth doing, but this object has findings against it. Each one is priced below, and each one is an instruction to whoever holds the pen rather than a note for the file.',
  },
  SELL_AS_IS: {
    badge: 'negative',
    headline: 'Sell it as it stands',
    lead: 'The recommendation is NOT to complete this. The money completion would cost is larger than the value it would add, so finishing it converts cash into a slightly different object of roughly the same worth.',
  },
  DO_NOT_COMPLETE: {
    badge: 'negative',
    headline: 'Do not complete this item',
    lead: 'Finishing this object would destroy value rather than add it. This is a refusal, not a failure to find a route: the route exists and taking it is the wrong thing to do.',
  },
};

const COMPLETABILITY_COPY: Readonly<Record<CompletabilityVerdict, {
  readonly badge: 'positive' | 'caution' | 'negative' | 'info';
  readonly headline: string;
}>> = {
  FULLY_COMPLETABLE: { badge: 'positive', headline: 'Completable' },
  PARTIAL_ONLY: { badge: 'caution', headline: 'Partially completable' },
  PERMANENTLY_INCOMPLETE: { badge: 'negative', headline: 'Permanently incomplete' },
  PERMANENTLY_IMPAIRED: { badge: 'negative', headline: 'Permanently impaired' },
};

const PLAN_LABEL: Readonly<Record<Plan['label'], string>> = {
  LOWEST_EXPECTED_COST: 'Lowest expected cost',
  HIGHEST_NET_UPLIFT: 'Highest net uplift',
  FASTEST: 'Fastest',
  HIGHEST_TIER: 'Highest authentication tier',
};

const INFEASIBLE_REASON: Readonly<Record<
  Extract<PlanningResult, { kind: 'STRUCTURALLY_INFEASIBLE' }>['reason'], string
>> = {
  WINDOW_CLOSED: 'A window has closed for good',
  NO_APPEARANCE: 'No reachable signing window',
  EXCLUSIVITY_CONFLICT: 'Two exclusives that cannot both be served',
  FORMAT_DECLINED: 'This format is refused',
};

/* ---------------------------------------------------------------- helpers */

/** Engine strings carry raw signer ids. A reader needs names. */
function humanise(text: string, names: ReadonlyMap<string, string>): string {
  return text.replace(/sgn_[a-z0-9_]+/g, (match) => names.get(match) ?? match);
}

function nameMap(signers: readonly Signer[]): ReadonlyMap<string, string> {
  return new Map(signers.map((s) => [s.id as string, s.name]));
}

const LINE_TONE: Readonly<Record<ValuationLine['kind'], string>> = {
  BASE: 'text-ink',
  SIGNATURE: 'text-ink',
  SET_PREMIUM: 'text-positive',
  HARM: 'text-negative',
  MIXED_DISCOUNT: 'text-negative',
  CEILING: 'text-ink-muted',
};

function Panel({
  title, badge, children, footer, className, ariaLabel,
}: {
  title: ReactNode;
  badge?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <Card ariaLabel={ariaLabel} className={className}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {badge}
      </CardHeader>
      <CardBody>{children}</CardBody>
      {footer ? <CardFooter>{footer}</CardFooter> : null}
    </Card>
  );
}

/* ------------------------------------------------------------- plan panel */

function PlanLegs({ plan, names }: { plan: Plan; names: ReadonlyMap<string, string> }) {
  return (
    <Table caption="Legs of the recommended route">
      <THead>
        <TR>
          <TH>Leg</TH>
          <TH>Where</TH>
          <TH>Window</TH>
          <TH>Signatures</TH>
          <TH>Tier</TH>
          <TH numeric>Cost</TH>
        </TR>
      </THead>
      <TBody>
        {plan.legs.map((leg) => (
          <TR key={leg.index}>
            <TD>{leg.index + 1}</TD>
            <TD>{leg.city}</TD>
            <TD>
              <DateShort day={dayOfSlot(leg.startSlot)} />
              {' – '}
              <DateShort day={dayOfSlot(Math.max(leg.startSlot, leg.endSlot - 1))} />
            </TD>
            <TD>
              {leg.signerIds.map((id) => names.get(id as string) ?? (id as string)).join(', ')}
            </TD>
            <TD>{leg.authTier ? leg.authTier.toLowerCase() : '—'}</TD>
            <TD numeric><Money cents={leg.totalCents} /></TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

function PlanSummary({ plan, names }: { plan: Plan; names: ReadonlyMap<string, string> }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="All-in cost" value={<Money cents={plan.costCents} />} />
        <StatTile
          label="Finished by"
          value={<DateText day={plan.completionDay} />}
          footnote={<>{plan.elapsedDays} days from today, transit home and finishing included.</>}
        />
        <StatTile
          label="Net uplift"
          value={<Money cents={plan.netUpliftCents} />}
          deltaTone={plan.netUpliftCents >= 0 ? 'positive' : 'negative'}
          footnote="Projected uplift less every cost on the route."
        />
        <StatTile
          label="Route survives intact"
          value={<Pct ppm={plan.survivalPpm} />}
          footnote="Reported, never optimised: most of what goes wrong is a recoverable retry."
        />
      </div>

      <p className="mt-4 max-w-prose text-sm leading-6 text-ink-muted">
        <span className="font-medium text-ink">Binding constraint.</span>{' '}
        {humanise(plan.bindingConstraint, names)}
      </p>

      <div className="mt-4">
        <PlanLegs plan={plan} names={names} />
      </div>

      {plan.riskBreakdown.length > 0 ? (
        <div className="mt-5">
          <h4 className="font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
            What can go wrong on this route
          </h4>
          <ul className="mt-2 flex flex-col gap-1.5">
            {plan.riskBreakdown.slice(0, 8).map((risk, i) => (
              <li key={`${risk.layer}-${i}`} className="flex flex-wrap items-baseline gap-2 text-sm leading-6">
                <Badge variant={risk.recoverable ? 'caution' : 'negative'}>
                  {risk.recoverable ? 'recoverable' : 'terminal'}
                </Badge>
                <span className="text-ink">{risk.label}</span>
                <span className="text-ink-muted"><Pct ppm={risk.hazardPpm} /> — {risk.note}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

/**
 * Every one of the five PlanningResult variants, plus the sixth state that is
 * not a variant at all: nothing left to obtain.
 *
 * An unhandled `kind` here is not a cosmetic gap — it is a live route that
 * renders blank for the exact inputs a sceptical visitor is most likely to try,
 * because "this cannot be finished" is the honest answer for most objects that
 * have been in a closet for twenty years.
 */
function PlanPanel({ result }: { result: QuoteResult }) {
  const names = nameMap(result.roster);
  const planning = result.planning;

  if (planning === null) {
    return (
      <Panel title="The plan" badge={<Badge variant="positive">Nothing to route</Badge>}>
        <EmptyState
          title="Every member of this set is already on the object"
          body={
            <>
              There is no route to plan, because there is nothing left to obtain. What remains is a
              finishing and authentication decision, not a logistics one.
            </>
          }
        />
      </Panel>
    );
  }

  switch (planning.kind) {
    case 'FEASIBLE': {
      const recommended =
        planning.plans.find((p) => p.label === planning.recommended) ?? planning.plans[0];
      return (
        <Panel
          title="The plan"
          badge={<Badge variant="positive">Feasible · exact</Badge>}
          footer={
            <span>
              {`${planning.plans.length} distinct optim${planning.plans.length === 1 ? 'um' : 'a'} solved, plus a ${planning.frontier.length}-point cost-versus-date frontier.`}
              {' '}Each frontier point is exactly optimal under its own completion cap — four scalar
              optima would be four points, not a frontier.
            </span>
          }
        >
          <p className="max-w-prose text-sm leading-6 text-ink-muted">
            Recommended:{' '}
            <span className="font-medium text-ink">{PLAN_LABEL[recommended.label]}</span>.
          </p>
          <div className="mt-4">
            <PlanSummary plan={recommended} names={names} />
          </div>

          {planning.plans.length > 1 ? (
            <div className="mt-6">
              <h4 className="font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
                The alternatives, and what they buy
              </h4>
              <div className="mt-2">
                <Table caption="Alternative plans">
                  <THead>
                    <TR>
                      <TH>Plan</TH>
                      <TH numeric>Cost</TH>
                      <TH>Finished</TH>
                      <TH numeric>Net uplift</TH>
                      <TH numeric>Legs</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {planning.plans.map((plan) => (
                      <TR key={plan.id}>
                        <TD>
                          {PLAN_LABEL[plan.label]}
                          {plan.label === recommended.label ? (
                            <Badge variant="info" className="ml-2">picked</Badge>
                          ) : null}
                        </TD>
                        <TD numeric><MoneyShort cents={plan.costCents} /></TD>
                        <TD><DateShort day={plan.completionDay} /></TD>
                        <TD numeric><MoneyShort cents={plan.netUpliftCents} /></TD>
                        <TD numeric>{plan.legs.length}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            </div>
          ) : null}

          {planning.frontier.length > 1 ? (
            <div className="mt-6">
              <h4 className="font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
                Cost against completion date
              </h4>
              <p className="mt-1 max-w-prose text-xs leading-5 text-ink-muted">
                What each extra week of patience is worth in cash. Every point is an exact optimum
                under its own deadline cap.
              </p>
              <div className="mt-2">
                <Table caption="Cost versus completion date">
                  <THead>
                    <TR>
                      <TH>Finished by</TH>
                      <TH numeric>Cost</TH>
                      <TH numeric>Net uplift</TH>
                      <TH numeric>Legs</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {planning.frontier.slice(0, 10).map((point) => (
                      <TR key={point.completionDay}>
                        <TD><DateShort day={point.completionDay} /></TD>
                        <TD numeric><MoneyShort cents={point.costCents} /></TD>
                        <TD numeric><MoneyShort cents={point.netUpliftCents} /></TD>
                        <TD numeric>{point.legCount}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            </div>
          ) : null}

          {planning.contingencies.length > 0 ? (
            <div className="mt-6">
              <h4 className="font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
                And if somebody says no
              </h4>
              <ul className="mt-2 flex flex-col gap-2">
                {planning.contingencies.slice(0, 5).map((c) => (
                  <li key={`${c.legIndex}-${c.signerId}`} className="text-sm leading-6">
                    <span className="text-ink">{humanise(c.trigger, names)}</span>{' '}
                    <span className="text-ink-muted">
                      {c.recoverable && c.extraCostCents !== null && c.extraDays !== null ? (
                        <>
                          — recoverable: <Money cents={c.extraCostCents} /> and {c.extraDays} more
                          days.
                        </>
                      ) : (
                        <>— {c.recoveryLabel ?? 'No recovery inside the deadline.'}</>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Panel>
      );
    }

    case 'PARTIAL': {
      return (
        <Panel title="The plan" badge={<Badge variant="caution">Partial only</Badge>}>
          <p className="max-w-prose text-sm leading-6 text-ink-muted">
            Not every signature is reachable inside your deadline and budget. This is a better
            answer than a cheapest-route number that quietly drops the constraint you set:{' '}
            <span className="text-ink">
              {planning.obtained.length} of{' '}
              {planning.obtained.length + planning.unobtainable.length} obtainable
            </span>
            .
          </p>
          <div className="mt-4">
            <PlanSummary plan={planning.best} names={names} />
          </div>
          <div className="mt-5">
            <DefinitionList
              layout="columns"
              items={[
                {
                  term: 'Out of reach',
                  value: planning.unobtainable.length > 0
                    ? planning.unobtainable
                      .map((id) => names.get(id as string) ?? (id as string))
                      .join(', ')
                    : 'None',
                },
                {
                  term: 'Cost of going all the way',
                  value: planning.marginalCostOfLastCents !== null
                    ? <><Money cents={planning.marginalCostOfLastCents} /> more than this partial route</>
                    : 'No complete route exists at any price inside the horizon',
                },
                {
                  term: 'Time of going all the way',
                  value: planning.extraDaysForFull !== null
                    ? `${planning.extraDaysForFull} days beyond this route`
                    : 'Not reachable inside the planning horizon',
                },
              ]}
            />
          </div>
        </Panel>
      );
    }

    case 'STRUCTURALLY_INFEASIBLE': {
      return (
        <Panel
          title="The plan"
          badge={<Badge variant="negative">No route exists</Badge>}
          className="border-negative/40"
        >
          <p className="font-display text-lg leading-snug font-semibold text-ink">
            {INFEASIBLE_REASON[planning.reason]}
          </p>
          <p className="mt-2 max-w-prose text-sm leading-6 text-ink-muted">
            {humanise(planning.explanation, names)}
          </p>
          {planning.blockingSigners.length > 0 ? (
            <p className="mt-3 text-sm leading-6 text-ink">
              <span className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                Blocking
              </span>{' '}
              {planning.blockingSigners
                .map((id) => names.get(id as string) ?? (id as string))
                .join(', ')}
            </p>
          ) : null}
          <p className="mt-4 max-w-prose text-xs leading-5 text-ink-faint">
            This is a finding, not an error. An engine that always finds a route is an engine that
            has stopped checking, and the scarcity premium on complete examples exists precisely
            because sentences like the one above are true of most surviving objects.
          </p>
        </Panel>
      );
    }

    case 'TIME_INFEASIBLE': {
      return (
        <Panel
          title="The plan"
          badge={<Badge variant="caution">Needs more time</Badge>}
          className="border-caution/40"
        >
          <p className="font-display text-lg leading-snug font-semibold text-ink">
            Every signature is reachable. Your date is not.
          </p>
          <p className="mt-2 max-w-prose text-sm leading-6 text-ink-muted">
            {humanise(planning.explanation, names)}
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <StatTile label="Your deadline" value={<DateText day={planning.deadlineDay} />} />
            <StatTile
              label="Earliest completion"
              value={<DateText day={planning.earliestCompletionDay} />}
            />
            <StatTile
              label="Short by"
              value={`${planning.extraDaysNeeded} days`}
              deltaTone="negative"
            />
          </div>
        </Panel>
      );
    }

    case 'BUDGET_INFEASIBLE': {
      return (
        <Panel
          title="The plan"
          badge={<Badge variant="caution">Needs more money</Badge>}
          className="border-caution/40"
        >
          <p className="font-display text-lg leading-snug font-semibold text-ink">
            The set is reachable in time, but not inside the budget.
          </p>
          <p className="mt-2 max-w-prose text-sm leading-6 text-ink-muted">
            {humanise(planning.explanation, names)}
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <StatTile label="Your budget" value={<Money cents={planning.budgetCents} />} />
            <StatTile
              label="Cheapest complete route"
              value={<Money cents={planning.minimumFeasibleCents} />}
            />
            <StatTile
              label="Over by"
              value={<Money cents={planning.overageCents} />}
              deltaTone="negative"
            />
          </div>
        </Panel>
      );
    }
  }

  return null;
}

/* ------------------------------------------------------------------ page */

export default async function ReportPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const sp = await searchParams;
  const state = parseDraft(sp);
  const back = `${INTAKE}${toQuery(stateToParams(state))}`;

  if (state.draft === null) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
        <EmptyState
          title="This draft is not finished yet"
          body={
            <>
              The report is generated entirely from the address of this page, and this address is
              missing at least one answer. Nothing was lost — every answer that IS in the link is
              still there.
            </>
          }
          action={
            <Link href={back} className={buttonClasses('primary')}>
              Back to the wizard
            </Link>
          }
        />
      </div>
    );
  }

  const result = quote(state.draft);

  if (result === null) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
        <EmptyState
          title="That property or set is not in this world"
          body={
            <>
              The link names something the simulated catalogue does not contain. Rather than
              guessing at what was meant, the report stops here.
            </>
          }
          action={
            <Link href={INTAKE} className={buttonClasses('primary')}>
              Start a new draft
            </Link>
          }
        />
      </div>
    );
  }

  const {
    property, set, item, valuation, completability, harm, marginals,
    nextSignature, nextSignatureCostCents, projectedCompletedCents, upliftCents,
    completionReachable, deadlineDay, budgetCents,
  } = result;

  const names = nameMap(result.roster);
  const harmCopy = HARM_COPY[harm.verdict];
  const noGo = harm.verdict === 'SELL_AS_IS' || harm.verdict === 'DO_NOT_COMPLETE';
  const completabilityCopy = COMPLETABILITY_COPY[completability.verdict];
  const memberCount = set.members.length;
  const obtained = completability.present.length;

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <style dangerouslySetInnerHTML={{ __html: PRINT_CSS }} />

      <SectionHeading
        eyebrow="Completion report"
        as="h1"
        title={`${property.title} — ${set.name}`}
        description={
          <>
            {FORMAT_LABEL[item.format]}, {CONDITION_LABEL[item.objectCondition]
              .split(' — ')[0].toLowerCase()} condition, {PLACEMENT_LABEL[item.placement].toLowerCase()}
            {item.personalised ? ', inscribed to a named person' : ''}. {obtained} of {memberCount}{' '}
            members present. <SimBadge className="align-middle" />
          </>
        }
      />

      <div className="no-print mt-4 flex flex-wrap items-center gap-2">
        <Link href={back} className={buttonClasses('secondary', 'sm')}>
          Tweak this draft
        </Link>
        <Link href={INTAKE} className={buttonClasses('ghost', 'sm')}>
          Start over
        </Link>
        <span className="text-xs leading-5 text-ink-faint">
          This whole report is in the address bar. Copy the link and it reproduces exactly.
        </span>
      </div>

      <div className="mt-8 flex flex-col gap-4">
        {/* ------------------------------------------------------ headline */}
        {noGo ? (
          <Card
            ariaLabel="Recommendation"
            className={cx('border-negative/50 bg-negative-soft')}
          >
            <CardHeader className="border-negative/30">
              <div className="flex items-baseline gap-2.5">
                <span className="font-mono text-[10px] leading-4 tracking-[0.16em] text-negative uppercase">
                  Recommendation
                </span>
                <CardTitle>{harmCopy.headline}</CardTitle>
              </div>
              <Badge variant="negative">{harm.verdict.replace(/_/g, ' ').toLowerCase()}</Badge>
            </CardHeader>
            <CardBody>
              <p className="max-w-prose text-sm leading-6 text-ink">{harmCopy.lead}</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <StatTile
                  label="Worth as it stands"
                  value={<Money cents={valuation.valueCents} />}
                  footnote={
                    <>
                      Band <MoneyShort cents={valuation.confidenceLowCents} /> to{' '}
                      <MoneyShort cents={valuation.confidenceHighCents} />.
                    </>
                  }
                />
                <StatTile
                  label="Value at risk if you continue"
                  value={<Money cents={harm.valueAtRiskCents} />}
                  deltaTone="negative"
                  footnote="The priced sum of every finding below."
                />
                <StatTile
                  label="Notional completed value"
                  value={<Money cents={projectedCompletedCents} />}
                  footnote="What completion would reach on paper. It is not the recommendation, and the findings below say why."
                />
              </div>
            </CardBody>
            <CardFooter>
              An engine that never says no is an engine that has stopped checking. This verdict is
              produced by the same gate that clears the objects it does clear.
            </CardFooter>
          </Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatTile
              label="Worth as it stands"
              value={<Money cents={valuation.valueCents} />}
              footnote={
                <>
                  Band <MoneyShort cents={valuation.confidenceLowCents} /> to{' '}
                  <MoneyShort cents={valuation.confidenceHighCents} /> across{' '}
                  {valuation.compCount} comparable sales.
                </>
              }
            />
            <StatTile
              label="Worth completed"
              value={<Money cents={projectedCompletedCents} />}
              footnote={
                completionReachable
                  ? 'The whole object valued again with every member present at witnessed tier — not a sum of marginals, which would overstate it.'
                  : 'Unreachable at any price: a window below has closed for good. Shown as the scarcity reference, not as a target.'
              }
            />
            <StatTile
              label="Uplift"
              value={<Money cents={upliftCents} />}
              deltaTone={upliftCents >= 0 ? 'positive' : 'negative'}
              footnote="Before the cost of getting there. The plan below nets it off."
            />
            <StatTile
              label="Do-no-harm gate"
              value={harmCopy.headline}
              footnote={<>{harm.reasons.length} finding{harm.reasons.length === 1 ? '' : 's'}, <Money cents={harm.valueAtRiskCents} /> at risk.</>}
            />
          </div>
        )}

        {/* -------------------------------------------------- completability */}
        <Panel
          title="Completability"
          badge={<Badge variant={completabilityCopy.badge}>{completabilityCopy.headline}</Badge>}
          className={completability.verdict === 'PERMANENTLY_IMPAIRED'
            || completability.verdict === 'PERMANENTLY_INCOMPLETE'
            ? 'border-negative/40' : undefined}
        >
          <ProgressMeter
            fraction={memberCount === 0 ? 0 : obtained / memberCount}
            label={`${obtained} of ${memberCount} present and clean`}
            tone={completability.tainted.length > 0 ? 'negative' : 'accent'}
          />
          <p className="mt-4 max-w-prose text-sm leading-6 text-ink">
            {humanise(completability.explanation, names)}
          </p>

          {completability.permanentlyClosed.length > 0 ? (
            <p className="mt-3 max-w-prose text-sm leading-6 text-ink-muted">
              The window is shut, so no amount of money or time reopens it. That is also the reason
              a clean complete example of this set is worth a premium rather than the sum of its
              parts: the supply of new complete examples is now fixed at whatever already exists.
            </p>
          ) : null}

          {completability.tainted.length > 0 ? (
            <p className="mt-3 max-w-prose text-sm leading-6 text-ink-muted">
              A disputed signature occupies a position on a finite surface. It is not a gap to be
              filled — adding every remaining name would produce a complete-looking object worth
              less than a clean one a signature short.
            </p>
          ) : null}

          <div className="mt-5">
            <DefinitionList
              layout="columns"
              items={[
                {
                  term: 'Present and clean',
                  value: completability.present.length > 0
                    ? completability.present.map((id) => names.get(id as string) ?? (id as string)).join(', ')
                    : 'None',
                },
                {
                  term: 'Still to obtain',
                  value: completability.missing.length > 0
                    ? completability.missing.map((id) => names.get(id as string) ?? (id as string)).join(', ')
                    : 'None',
                },
                {
                  term: 'Disputed',
                  value: completability.tainted.length > 0
                    ? completability.tainted.map((id) => names.get(id as string) ?? (id as string)).join(', ')
                    : 'None',
                },
                {
                  term: 'Window closed for good',
                  value: completability.permanentlyClosed.length > 0
                    ? completability.permanentlyClosed.map((id) => names.get(id as string) ?? (id as string)).join(', ')
                    : 'None',
                },
                {
                  term: 'Next window to shut',
                  value: completability.nextWindowClosesInDays !== null
                    && completability.nextWindowSignerId !== null
                    ? (
                      <>
                        {names.get(completability.nextWindowSignerId as string)
                          ?? (completability.nextWindowSignerId as string)}
                        {' — '}
                        {completability.nextWindowClosesInDays} days
                      </>
                    )
                    : 'No announced closure among the names still outstanding',
                },
              ]}
            />
          </div>
        </Panel>

        {/* ---------------------------------------------- next signature worth */}
        <Panel
          title="What the next signature is worth"
          badge={<Badge variant="info">The headline number</Badge>}
        >
          {nextSignature === null ? (
            <p className="max-w-prose text-sm leading-6 text-ink-muted">
              There is no next signature: every member of this set is already accounted for.
            </p>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <StatTile
                  label={`Adding ${nextSignature.name}`}
                  value={<Money cents={nextSignature.valueCents} />}
                  footnote="Uplift on THIS object at witnessed tier — measured as a difference of two full valuations, because a marginal is not separable from the set it joins."
                />
                <StatTile
                  label="What it costs to get"
                  value={nextSignatureCostCents !== null
                    ? <Money cents={nextSignatureCostCents} />
                    : 'No route'}
                  footnote="All-in cost of the leg that collects it, split across the signatures that leg collects."
                />
                <StatTile
                  label="Net"
                  value={nextSignatureCostCents !== null
                    ? <Money cents={nextSignature.valueCents - nextSignatureCostCents} />
                    : '—'}
                  deltaTone={nextSignatureCostCents !== null
                    && nextSignature.valueCents - nextSignatureCostCents >= 0
                    ? 'positive' : 'negative'}
                  footnote="Negative here is the finding, not the failure."
                />
              </div>

              {marginals.length > 1 ? (
                <div className="mt-5">
                  <h4 className="font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
                    Every outstanding member, ranked by what it would add
                  </h4>
                  <div className="mt-2">
                    <Table caption="Marginal value of each outstanding signature">
                      <THead>
                        <TR>
                          <TH>Signer</TH>
                          <TH>Standing</TH>
                          <TH numeric>Adds</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {marginals.map((line) => (
                          <TR key={line.signerId}>
                            <TD>
                              {line.name}
                              {nextSignature.signerId === line.signerId ? (
                                <Badge variant="info" className="ml-2">next</Badge>
                              ) : null}
                            </TD>
                            <TD>
                              <Badge variant={line.reachable ? 'neutral' : 'negative'}>
                                {line.status.replace(/_/g, ' ').toLowerCase()}
                              </Badge>
                            </TD>
                            <TD numeric><Money cents={line.valueCents} /></TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </Panel>

        {/* ------------------------------------------------------ the plan */}
        <PlanPanel result={result} />

        {/* -------------------------------------------------- the valuation */}
        <Panel
          title="How that valuation is built"
          badge={<Badge variant="neutral">{valuation.compCount} comps</Badge>}
          footer={
            <span>
              Composition order is contractual: per-signature value at each signature&rsquo;s OWN
              tier, then diminishing returns by descending pre-tier standalone rank (never by the
              order the signatures were acquired), then the closure premium only at exact closure,
              then the mixed-provenance haircut, then a SOFT ceiling last.
            </span>
          }
        >
          <Table caption="Valuation breakdown">
            <THead>
              <TR>
                <TH>Line</TH>
                <TH>Why</TH>
                <TH numeric>Amount</TH>
              </TR>
            </THead>
            <TBody>
              {valuation.lines.map((line, i) => (
                <TR key={`${line.kind}-${i}`}>
                  <TD className={LINE_TONE[line.kind]}>{humanise(line.label, names)}</TD>
                  <TD className="max-w-md text-xs leading-5 text-ink-muted">
                    {humanise(line.detail, names)}
                  </TD>
                  <TD numeric className={LINE_TONE[line.kind]}>
                    <Money cents={line.amountCents} />
                  </TD>
                </TR>
              ))}
              <TR className="border-t-2 border-rule-strong">
                <TD>Before the ceiling</TD>
                <TD className="text-xs leading-5 text-ink-muted">
                  The sum of everything above, before the market has its say.
                </TD>
                <TD numeric><Money cents={valuation.preCeilingCents} /></TD>
              </TR>
              <TR>
                <TD className="font-semibold">Valued at</TD>
                <TD className="text-xs leading-5 text-ink-muted">
                  Confidence band <MoneyShort cents={valuation.confidenceLowCents} /> to{' '}
                  <MoneyShort cents={valuation.confidenceHighCents} />; floor tier{' '}
                  {valuation.floorTier.toLowerCase()}
                  {valuation.tiersHeterogeneous ? ', tiers mixed' : ', single tier'}.
                </TD>
                <TD numeric className="font-semibold"><Money cents={valuation.valueCents} /></TD>
              </TR>
            </TBody>
          </Table>
        </Panel>

        {/* ------------------------------------------------------- harm */}
        <Panel
          title="Do-no-harm findings"
          badge={<Badge variant={harmCopy.badge}>{harmCopy.headline}</Badge>}
        >
          <p className="max-w-prose text-sm leading-6 text-ink-muted">{harmCopy.lead}</p>
          {harm.reasons.length === 0 ? (
            <p className="mt-4 text-sm leading-6 text-ink">
              No findings against this object. The gate is not decorative — it returns a refusal on
              ordinary inputs, and this object simply is not one of them.
            </p>
          ) : (
            <div className="mt-4">
              <Table caption="Findings">
                <THead>
                  <TR>
                    <TH>Finding</TH>
                    <TH>Why it costs money</TH>
                    <TH numeric>Impact</TH>
                  </TR>
                </THead>
                <TBody>
                  {harm.reasons.map((reason) => (
                    <TR key={reason.code}>
                      <TD>
                        <span className="block text-ink">{humanise(reason.label, names)}</span>
                        <span className="font-mono text-[10px] leading-4 tracking-[0.08em] text-ink-faint uppercase">
                          {reason.code.replace(/_/g, ' ').toLowerCase()}
                        </span>
                      </TD>
                      <TD className="max-w-md text-xs leading-5 text-ink-muted">
                        {humanise(reason.detail, names)}
                      </TD>
                      <TD numeric className="text-negative">
                        <Money cents={reason.impactCents} />
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          )}
          <p className="mt-4 max-w-prose text-xs leading-5 text-ink-faint">
            Ink mismatch is not assessed here. It needs the dates the existing signatures were
            obtained, and a walk-in object has no ledger — a signature cell carries no date by
            design, because the date belongs to a case history rather than to the physical cell.
          </p>
        </Panel>

        {/* --------------------------------------------- instruction card */}
        <Card
          ariaLabel="Signing instruction card"
          className="instruction-card border-rule-strong"
        >
          <CardHeader>
            <div>
              <CardTitle>Signing instruction card</CardTitle>
              <p className="mt-0.5 font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
                {property.title} · {set.name} · {FORMAT_LABEL[item.format]}
              </p>
            </div>
            <span className="font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
              Print and travel with the object
            </span>
          </CardHeader>
          <CardBody>
            <p className="no-print max-w-prose text-sm leading-6 text-ink-muted">
              This is the part that actually prevents harm; everything above it is analysis after
              the fact. Print this page and the card starts on a fresh sheet, in black on white,
              with the panel kept whole. Tape it to the sleeve and check the object against it when
              it comes back.
            </p>
            <ol className="mt-4 flex list-none flex-col gap-2.5">
              {harm.instructionCardNotes.map((note, i) => (
                <li key={i} className="flex gap-3 border-b border-rule pb-2.5 last:border-b-0">
                  <span className="mt-0.5 shrink-0 font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <span className="text-sm leading-6 text-ink">{humanise(note, names)}</span>
                </li>
              ))}
            </ol>

            {completability.missing.length > 0 ? (
              <div className="mt-5">
                <h4 className="font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
                  Still to obtain — tick on return
                </h4>
                <ul className="mt-2 flex flex-col gap-1.5">
                  {completability.missing.map((id) => (
                    <li key={id} className="flex items-baseline gap-2 text-sm leading-6 text-ink">
                      <span aria-hidden="true" className="font-mono text-ink-faint">[ ]</span>
                      {names.get(id as string) ?? (id as string)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </CardBody>
          <CardFooter>
            Card reference{' '}
            <span className="font-mono text-ink">
              {`SIM-CARD-${set.id.toUpperCase().replace(/[^A-Z0-9]/g, '')}`}
            </span>
            . Every reference this application prints is prefixed SIM- and describes nothing real.
          </CardFooter>
        </Card>

        {/* -------------------------------------------------- assumptions */}
        <Panel title="What was assumed, and what you told us" ariaLabel="Assumptions">
          <DefinitionList
            layout="columns"
            items={[
              { term: 'Format', value: FORMAT_LABEL[item.format] },
              { term: 'Object condition', value: CONDITION_LABEL[item.objectCondition] },
              { term: 'Placement', value: PLACEMENT_LABEL[item.placement] },
              {
                term: 'Personalised',
                value: item.personalised ? 'Yes — inscribed to a named person' : 'No',
              },
              {
                term: 'Documentation on the existing signatures',
                value: TIER_LABEL[state.inboundTier],
              },
              {
                term: 'Deadline',
                value: <><DateText day={deadlineDay} /> (<Countdown to={deadlineDay} now={NOW} />)</>,
              },
              { term: 'Budget', value: <Money cents={budgetCents} /> },
              {
                term: 'Unsigned object base (assumed)',
                value: (
                  <>
                    <Money cents={item.objectBaseCents} /> — the median of the seeded catalogue for
                    this format. A walk-in owner cannot know this number, so it is derived and shown
                    rather than invented and hidden.
                  </>
                ),
              },
              {
                term: 'Market ceiling (assumed)',
                value: (
                  <>
                    <Money cents={item.marketCeilingCents} /> — scaled from the cast this set is
                    drawn from, and applied as a SOFT ceiling so the last signature never prices at
                    exactly zero.
                  </>
                ),
              },
              {
                term: 'Signature quality (assumed)',
                value: 'Eight of ten on every existing signature, graded on its own scale and unrelated to the object condition above.',
              },
            ]}
          />
        </Panel>
      </div>

      <div className="no-print mt-8 flex flex-wrap items-center gap-3">
        <Link href={back} className={buttonClasses('primary')}>
          Tweak this draft
        </Link>
        <Link href={INTAKE} className={buttonClasses('secondary')}>
          Start over
        </Link>
      </div>
    </div>
  );
}
