/**
 * The planner facade.
 *
 * Turns raw solver output into the PlanningResult contract, and -- more
 * importantly -- diagnoses the cases where there is no route.
 *
 * Infeasibility is first-class here, never `null` or `[]`. For an old item out
 * of a closet the honest answer is usually NOT "here is the cheapest route":
 * it is "this can never be completed, and that is exactly why complete
 * examples command a premium", or "4/5 by your deadline; 5/5 costs six more
 * weeks and $1,900". Those are better answers and better demos.
 */

import type { Cents } from '../core/money';
import type { EpochDay } from '../core/time';
import { dayOfSlot, addDays } from '../core/time';
import { PPM } from '../core/hazard';
import type { SignerId } from '../core/ids';
import { HOME } from '../core/ids';
import { sorted, byNumber, byString, chain } from '../core/order';
import type {
  AuthTier, Channel, ItemFormat, Opportunity, Runner, Signer,
} from '../domain/types';
import type {
  Contingency, FrontierPoint, Plan, PlanLabel, PlanningResult, RiskFactor,
} from '../domain/results';
import { isLegal, routeSurvivalPpm, solve, type SolveInput, type SolvedRoute } from './solver';

export interface PlanRequest {
  readonly targets: readonly SignerId[];
  readonly signers: readonly Signer[];
  readonly opportunities: readonly Opportunity[];
  readonly channels: readonly Channel[];
  readonly runners: readonly Runner[];
  readonly homeCity: string;
  readonly format: ItemFormat;
  readonly asOf: EpochDay;
  readonly deadlineDay: EpochDay;
  readonly budgetCents: Cents;
  readonly insuredValueCents: Cents;
  readonly finishTurnaroundDays: number;
  readonly standaloneValue: ReadonlyMap<string, Cents>;
  /** Projected completed value, for uplift reporting. */
  readonly completedValueCents: Cents;
  readonly currentValueCents: Cents;
  /**
   * Value the finished object for a SPECIFIC route -- given which signatures it
   * obtains and the floor tier it lands on.
   *
   * Without this, projected value was a request-level constant, so
   * netUplift = const - cost and the cost-optimal route won net uplift by
   * construction. The card labelled "highest net uplift" then always showed
   * the LOWEST, under a rationale about paying more for a better tier. The
   * solver computes a per-route value fold; the facade was discarding it.
   */
  readonly valueForRoute?: (obtained: readonly SignerId[], floorTier: AuthTier) => Cents;
}

function toSolveInput(req: PlanRequest, deadlineDay = req.deadlineDay, budget = req.budgetCents): SolveInput {
  return {
    targets: req.targets, signers: req.signers, opportunities: req.opportunities,
    channels: req.channels, runners: req.runners, homeCity: req.homeCity,
    format: req.format, asOf: req.asOf, deadlineDay, budgetCents: budget,
    insuredValueCents: req.insuredValueCents,
    finishTurnaroundDays: req.finishTurnaroundDays,
    standaloneValue: req.standaloneValue,
  };
}

/* ------------------------------------------------- structural diagnosis */

interface Blocker {
  readonly reason: 'WINDOW_CLOSED' | 'NO_APPEARANCE' | 'EXCLUSIVITY_CONFLICT' | 'FORMAT_DECLINED';
  readonly signers: readonly SignerId[];
  readonly explanation: string;
}

/**
 * Runs BEFORE the solver. If a target can never be obtained, the correct
 * output is a named diagnosis -- not an empty result the UI has to guess about.
 */
export function diagnoseStructural(req: PlanRequest): Blocker | null {
  const byId = new Map(req.signers.map((s) => [s.id as string, s]));
  const channelById = new Map(req.channels.map((c) => [c.id as string, c]));

  const closed: SignerId[] = [];
  const declined: SignerId[] = [];
  const noShow: SignerId[] = [];

  for (const t of req.targets) {
    const s = byId.get(t as string);
    if (!s) { noShow.push(t); continue; }
    if (s.status === 'DECEASED' || s.status === 'RETIRED') { closed.push(t); continue; }
    if (s.declinesFormats.includes(req.format)) { declined.push(t); continue; }
    const has = req.opportunities.some((o) => {
      const ch = channelById.get(o.channelId as string);
      if (!ch) return false;
      return o.offers.some((off) => off.signerId === t) && isLegal(s, o, ch, req.format);
    });
    if (!has) noShow.push(t);
  }

  if (closed.length > 0) {
    const names = closed.map((c) => byId.get(c as string)?.name ?? 'a signer');
    return {
      reason: 'WINDOW_CLOSED',
      signers: closed,
      explanation:
        `${names.join(' and ')} no longer ${names.length === 1 ? 'signs' : 'sign'}. ` +
        `This set can never be completed — ` +
        `which is precisely why complete examples command a scarcity premium.`,
    };
  }
  if (declined.length > 0) {
    return {
      reason: 'FORMAT_DECLINED',
      signers: declined,
      explanation:
        `${declined.map((c) => byId.get(c as string)?.name).join(' and ')} will not sign this format at any price.`,
    };
  }

  // Exclusivity conflict: two targets locked to different channels whose only
  // opportunities overlap in time. Neither signer is individually unavailable,
  // which makes this a much better story than "signer never appears".
  const exclusive = req.targets
    .map((t) => byId.get(t as string))
    .filter((s): s is Signer => !!s && s.status === 'EXCLUSIVE_ONLY' && s.exclusiveTo !== null);
  if (exclusive.length >= 2) {
    for (let i = 0; i < exclusive.length; i++) {
      for (let j = i + 1; j < exclusive.length; j++) {
        const a = exclusive[i];
        const b = exclusive[j];
        if (a.exclusiveTo === b.exclusiveTo) continue;
        const oppsA = req.opportunities.filter(
          (o) => o.channelId === a.exclusiveTo && o.offers.some((x) => x.signerId === a.id));
        const oppsB = req.opportunities.filter(
          (o) => o.channelId === b.exclusiveTo && o.offers.some((x) => x.signerId === b.id));
        if (oppsA.length === 0 || oppsB.length === 0) continue;
        const disjointPair = oppsA.some((oa) =>
          oppsB.some((ob) => oa.endSlot <= ob.startSlot || ob.endSlot <= oa.startSlot));
        if (!disjointPair) {
          return {
            reason: 'EXCLUSIVITY_CONFLICT',
            signers: [a.id, b.id],
            explanation:
              `${a.name} is locked to one vendor and ${b.name} to another, and their only ` +
              `windows overlap. One object cannot be in both places, so this set is ` +
              `unreachable for a reason that has nothing to do with either signer's availability.`,
          };
        }
      }
    }
  }

  if (noShow.length > 0) {
    return {
      reason: 'NO_APPEARANCE',
      signers: noShow,
      explanation:
        `${noShow.map((c) => byId.get(c as string)?.name ?? 'A signer').join(' and ')} ` +
        `has no reachable signing window in the horizon.`,
    };
  }
  return null;
}

/* --------------------------------------------------------------- plans */

function riskBreakdown(route: SolvedRoute, signers: readonly Signer[]): readonly RiskFactor[] {
  const byId = new Map(signers.map((s) => [s.id as string, s]));
  const out: RiskFactor[] = [];
  for (const leg of route.legs) {
    if (leg.eventHazardPpm > 0) {
      out.push({
        layer: 'EVENT', label: `${leg.city} — event cancellation`,
        hazardPpm: leg.eventHazardPpm, recoverable: true,
        note: 'Correlated: cancellation removes every signature scheduled at this event at once.',
      });
    }
    for (const s of leg.signerIds) {
      const sg = byId.get(s as string);
      if (!sg || sg.refusalHazardPpm === 0) continue;
      out.push({
        layer: 'SIGNER', label: `${sg.name} — refusal or no-show`,
        hazardPpm: sg.refusalHazardPpm, recoverable: true,
        note: 'Recoverable: costs a retry at the next window, not the item.',
      });
    }
    if (leg.transferHazardPpm > 0) {
      out.push({
        layer: 'TRANSFER', label: `Transit into ${leg.city}`,
        hazardPpm: leg.transferHazardPpm, recoverable: false,
        note: 'Unrecoverable: loss or damage in transit ends the case.',
      });
    }
  }
  return out;
}

/**
 * Why THIS opportunity and not another.
 *
 * These two fields shipped hardcoded to null, so the UI's whole "rejected: X
 * ($N worse)" branch was dead and the planner read as a sorted table -- which
 * is precisely what the field was added to prevent. For each leg, find the
 * cheapest OTHER opportunity that could have supplied the same signatures and
 * report the delta.
 */
function rejectedFor(
  leg: SolvedRoute['legs'][number], req: PlanRequest,
): { rejectedAlternative: string | null; rejectedDeltaCents: Cents | null } {
  const wanted = new Set(leg.signerIds.map((x) => x as string));
  if (wanted.size === 0) return { rejectedAlternative: null, rejectedDeltaCents: null };

  const chosenCost = leg.feeCents + leg.admissionCents;
  let best: { label: string; cost: Cents } | null = null;

  for (const opp of req.opportunities) {
    if (opp.id === leg.opportunityId) continue;
    let fee = 0;
    let covered = 0;
    for (const off of opp.offers) {
      if (!wanted.has(off.signerId as string)) continue;
      covered++;
      fee += off.feeCents + off.formatSurchargeCents;
    }
    if (covered !== wanted.size) continue; // must supply the same signatures
    const cost = fee + opp.admissionCents;
    if (best === null || cost < best.cost ||
        (cost === best.cost && `${opp.city}` < best.label)) {
      best = { label: `${opp.city}`, cost };
    }
  }

  if (best === null) {
    return {
      rejectedAlternative: 'No other window in the horizon supplies this set of signatures',
      rejectedDeltaCents: null,
    };
  }
  return {
    rejectedAlternative: best.label,
    rejectedDeltaCents: best.cost - chosenCost,
  };
}

function toPlan(
  route: SolvedRoute, label: PlanLabel, req: PlanRequest, binding: string,
): Plan {
  const projected = req.valueForRoute
    ? req.valueForRoute(route.obtained, route.floorTier)
    : req.completedValueCents;
  const uplift = projected - req.currentValueCents;
  return {
    simulated: true,
    id: `${label}-${route.legs.map((l) => l.opportunityId).join('.')}`,
    label,
    legs: [...route.legs.map((l, i) => ({
      index: i,
      kind: 'SIGNING' as const,
      opportunityId: l.opportunityId,
      channelId: null,
      label: `${l.city}`,
      city: l.city,
      startSlot: l.startSlot,
      endSlot: l.endSlot,
      holderId: l.holderId,
      signerIds: l.signerIds,
      authTier: l.authTier,
      feeCents: l.feeCents,
      admissionCents: l.admissionCents,
      transferCents: l.transferCents,
      runnerCents: l.runnerCents,
      totalCents: l.feeCents + l.admissionCents + l.transferCents + l.runnerCents,
      rationale: `Collects ${l.signerIds.length} signature${l.signerIds.length === 1 ? '' : 's'} in ${l.city} at ${l.authTier.toLowerCase()} tier.`,
      ...rejectedFor(l, req),
    })),
    // The journey home. Its cost was always inside the headline total; without
    // a leg to carry it the itinerary could not add up to its own total.
    ...(route.returnCents > 0
      ? [{
          index: route.legs.length,
          kind: 'RETURN' as const,
          opportunityId: null,
          channelId: null,
          label: `Return to the desk from ${route.returnFromCity}`,
          city: route.returnFromCity,
          startSlot: route.legs.length > 0
            ? route.legs[route.legs.length - 1].endSlot : 0,
          endSlot: (route.legs.length > 0
            ? route.legs[route.legs.length - 1].endSlot : 0) + route.returnSlots,
          holderId: HOME,
          signerIds: [] as readonly SignerId[],
          authTier: null,
          feeCents: 0,
          admissionCents: 0,
          transferCents: route.returnCents,
          runnerCents: 0,
          totalCents: route.returnCents,
          rationale: 'Insured return to the desk, then authentication and finishing.',
          rejectedAlternative: null,
          rejectedDeltaCents: null,
        }]
      : [])],
    costCents: route.costCents,
    expectedLossCents: route.expectedLossCents,
    completionDay: route.completionDay,
    elapsedDays: route.completionDay - req.asOf,
    signersObtained: route.obtained,
    resultingFloorTier: route.floorTier,
    projectedValueCents: projected,
    upliftCents: uplift,
    netUpliftCents: uplift - route.costCents,
    survivalPpm: routeSurvivalPpm(route),
    riskBreakdown: riskBreakdown(route, req.signers),
    bindingConstraint: binding,
  };
}

/**
 * Cost-vs-date frontier by epsilon-constraint sweep: re-run the cost solve with
 * progressively tighter completion caps. Each run is exactly optimal under its
 * own cap, so this is a genuinely dense frontier -- as opposed to four scalar
 * optima, which are four points and not a frontier at all.
 */
function sweepFrontier(req: PlanRequest, best: SolvedRoute): readonly FrontierPoint[] {
  const points: FrontierPoint[] = [];
  const seen = new Set<number>();

  const push = (r: SolvedRoute) => {
    if (seen.has(r.completionDay)) return;
    seen.add(r.completionDay);
    points.push({
      completionDay: r.completionDay,
      costCents: r.costCents,
      netUpliftCents: req.completedValueCents - req.currentValueCents - r.costCents,
      legCount: r.legs.length,
    });
  };
  push(best);

  // Sweep TIGHTER caps, not looser ones.
  //
  // The first version swept from the cost-optimal completion day out towards
  // the deadline, which is the wrong direction and produced a flat, usually
  // single-point curve: the unconstrained cost optimum is already the global
  // minimum, so allowing MORE time can never beat it. The trade-off the
  // operator is actually buying lives on the other side -- pay more to finish
  // sooner. So cap completion progressively earlier and record what speed costs.
  const floor = req.asOf;
  let cap = addDays(best.completionDay, -7);
  let misses = 0;
  while (cap > floor && misses < 6 && points.length < 24) {
    const r = solve(toSolveInput(req, cap), 'COST');
    if (r.kind === 'SOLVED') {
      push(r.route);
      misses = 0;
      cap = addDays(r.route.completionDay, -7);
    } else {
      misses++;
      cap = addDays(cap, -14);
    }
  }

  return sorted(points, byNumber((p) => p.completionDay));
}

/**
 * Refusal is a retry, not a terminal failure. Because the solve is cheap we can
 * answer the question an operator actually asks: "and if he says no?"
 */
function contingencies(req: PlanRequest, route: SolvedRoute): readonly Contingency[] {
  const byId = new Map(req.signers.map((s) => [s.id as string, s]));
  const eventOfLeg = new Map(
    req.opportunities.map((o) => [o.id as string, o.eventId as string]),
  );
  const out: Contingency[] = [];
  route.legs.forEach((leg, legIndex) => {
    for (const sid of leg.signerIds) {
      const sg = byId.get(sid as string);
      if (!sg) continue;
      // Re-solve with THIS SIGNER'S offer withdrawn at this event -- not with
      // the whole opportunity deleted. Removing the opportunity gave every
      // signer on a leg an identical row, and the "recovery" was usually the
      // next expanded day of the same event, i.e. re-approaching the vendor who
      // just refused. It answered the product's flagship question with
      // "$0.00, 0 days".
      const without = req.opportunities.map((o) =>
        (o.eventId as string) === (eventOfLeg.get(leg.opportunityId as string) ?? '')
          ? { ...o, offers: o.offers.filter((off) => off.signerId !== sid) }
          : o,
      );
      const alt = solve({ ...toSolveInput(req), opportunities: without }, 'COST');
      if (alt.kind === 'SOLVED') {
        out.push({
          legIndex, signerId: sid,
          trigger: `${sg.name} refuses or no-shows in ${leg.city}`,
          recoverable: true,
          recoveryLabel: `Next reachable window completes ${alt.route.completionDay - route.completionDay} days later`,
          extraCostCents: alt.route.costCents - route.costCents,
          extraDays: alt.route.completionDay - route.completionDay,
        });
      } else {
        out.push({
          legIndex, signerId: sid,
          trigger: `${sg.name} refuses or no-shows in ${leg.city}`,
          recoverable: false,
          recoveryLabel: 'No alternative window inside the deadline — the set would go unfinished.',
          extraCostCents: null, extraDays: null,
        });
      }
    }
  });
  return out;
}

/* ------------------------------------------------------------ entrypoint */

export function planCase(req: PlanRequest): PlanningResult {
  const blocker = diagnoseStructural(req);
  if (blocker) {
    return {
      simulated: true, kind: 'STRUCTURALLY_INFEASIBLE',
      reason: blocker.reason, blockingSigners: blocker.signers,
      explanation: blocker.explanation,
    };
  }

  const byCost = solve(toSolveInput(req), 'COST');

  if (byCost.kind === 'NO_ROUTE') {
    // Distinguish "needs more time" from "needs more money" from "partial".
    if (byCost.earliestFullDay !== null && byCost.earliestFullDay > req.deadlineDay) {
      return {
        simulated: true, kind: 'TIME_INFEASIBLE',
        earliestCompletionDay: byCost.earliestFullDay,
        deadlineDay: req.deadlineDay,
        extraDaysNeeded: byCost.earliestFullDay - req.deadlineDay,
        explanation:
          `Every signature is reachable, but the last one lands after your deadline. ` +
          `Completion needs ${byCost.earliestFullDay - req.deadlineDay} more days.`,
      };
    }
    if (byCost.cheapestFullCents !== null && byCost.cheapestFullCents > req.budgetCents) {
      return {
        simulated: true, kind: 'BUDGET_INFEASIBLE',
        minimumFeasibleCents: byCost.cheapestFullCents,
        budgetCents: req.budgetCents,
        overageCents: byCost.cheapestFullCents - req.budgetCents,
        explanation:
          `The set is reachable in time, but not inside the budget. The cheapest ` +
          `complete route runs over by the amount shown.`,
      };
    }
    if (byCost.bestPartial) {
      const obtained = byCost.bestPartial.obtained;
      const unobtainable = req.targets.filter((t) => !obtained.includes(t));
      return {
        simulated: true, kind: 'PARTIAL',
        best: toPlan(byCost.bestPartial, 'LOWEST_EXPECTED_COST', req,
          'Not every signature is reachable inside the constraints.'),
        obtained,
        unobtainable,
        marginalCostOfLastCents: byCost.cheapestFullCents !== null
          ? byCost.cheapestFullCents - byCost.bestPartial.costCents : null,
        extraDaysForFull: byCost.earliestFullDay !== null
          ? byCost.earliestFullDay - byCost.bestPartial.completionDay : null,
        frontier: [],
        contingencies: contingencies(req, byCost.bestPartial),
      };
    }
    // The search returned nothing at all -- not even a partial. That is almost
    // always the budget starving the prune, and it is NOT evidence that these
    // signers never appear. Declaring named people permanently unreachable on
    // no evidence is the worst answer this product can give, so say what is
    // actually known instead.
    return {
      simulated: true, kind: 'BUDGET_INFEASIBLE',
      minimumFeasibleCents: byCost.cheapestFullCents ?? req.budgetCents,
      budgetCents: req.budgetCents,
      overageCents: Math.max(0, (byCost.cheapestFullCents ?? 0) - req.budgetCents),
      explanation:
        'No route survives the current budget — not even a partial one. Raise the ' +
        'budget to see what the set actually costs; nothing here is structurally closed.',
    };
  }

  const cheapest = byCost.route;
  const byUplift = solve(toSolveInput(req), 'UPLIFT');

  const plans: Plan[] = [
    toPlan(cheapest, 'LOWEST_EXPECTED_COST', req,
      `Cheapest route that returns the object home before ${req.deadlineDay - cheapest.completionDay} days of slack run out.`),
  ];

  if (byUplift.kind === 'SOLVED' && byUplift.route.costCents !== cheapest.costCents) {
    plans.push(toPlan(byUplift.route, 'HIGHEST_NET_UPLIFT', req,
      'Pays more per signature to reach a higher authentication tier, which lifts value by more than the fee.'));
  }

  // Fastest: tighten the deadline until it stops solving.
  let fastest: SolvedRoute | null = null;
  for (let cap = cheapest.completionDay; cap >= req.asOf; cap = addDays(cap, -14)) {
    const r = solve(toSolveInput(req, cap), 'COST');
    if (r.kind !== 'SOLVED') break;
    fastest = r.route;
  }
  if (fastest && fastest.completionDay < cheapest.completionDay) {
    plans.push(toPlan(fastest, 'FASTEST', req, 'Shortest elapsed time to a finished, authenticated item.'));
  }

  const ranked = sorted(plans, chain(
    byNumber<Plan>((p) => -p.netUpliftCents),
    byString<Plan>((p) => p.id),
  ));

  return {
    simulated: true, kind: 'FEASIBLE',
    plans: ranked,
    recommended: ranked[0].label,
    frontier: sweepFrontier(req, cheapest),
    contingencies: contingencies(req, cheapest),
    exact: true,
  };
}

export const PLANNER_MAX_SURVIVAL_PPM = PPM;
export { dayOfSlot };
