/**
 * THE PLANNER.
 *
 * One physical object must visit a sequence of signing opportunities in time
 * order. Because every opportunity is a fixed half-open interval (see
 * expand.ts) any two that OVERLAP are mutually infeasible in both directions,
 * and any two that are disjoint have start-order equal to end-order. So the
 * visit order is forced, there is no permutation search, and this is an exact
 * shortest path in a DAG rather than a tour problem.
 *
 * That reasoning is load-bearing and it is NOT true of a naive model: a mail-in
 * window occupies the object for a date RANGE, and two overlapping flexible
 * windows could otherwise be done in either order with different end locations
 * and different costs. Pre-expanding windows into fixed instances is what makes
 * the forced-order property hold.
 *
 * TEMPORAL FEASIBILITY PREDICATE -- implement exactly this:
 *
 *     startSlot(j) >= endSlot(i) + processingSlots(i)
 *                     + transitSlots(loc(i) -> loc(j))
 *
 * Writing it against startSlot(i), or against the sort index, produces plans
 * that teleport the object out of a mail-in window and look perfectly fine on
 * screen.
 */

import type { Cents } from '../core/money';
import { cents } from '../core/money';
import type { EpochDay, Slot } from '../core/time';
import { dayOfSlot, slotOf, AM } from '../core/time';
import { combineIndependent, expectedLossCents, PPM, type Ppm } from '../core/hazard';
import type { SignerId, RunnerId, OpportunityId } from '../core/ids';
import { HOME } from '../core/ids';
import { sorted, byString, byNumber, chain } from '../core/order';
import type {
  AuthTier, Channel, ItemFormat, Opportunity, Runner, Signer,
} from '../domain/types';
import { AUTH_TIER_ORDER } from '../domain/types';
import { holderCandidates, quoteTransfer, transitSlots } from './logistics';

/* ------------------------------------------------------------------ input */

export interface SolveInput {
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
  /** Days of authentication + finishing after the last signature. */
  readonly finishTurnaroundDays: number;
  /** Marginal value of each target signature, PRE-TIER, keyed by signer id.
   *  Pre-tier is what makes the diminishing-returns rank a constant of the
   *  set, which is what keeps the value fold separable across edges. */
  readonly standaloneValue: ReadonlyMap<string, Cents>;
}

export type Objective = 'COST' | 'UPLIFT';

/* ------------------------------------------------------------------- legs */

export interface SolvedLeg {
  readonly opportunityId: OpportunityId;
  readonly holderId: RunnerId;
  readonly signerIds: readonly SignerId[];
  readonly authTier: AuthTier;
  readonly feeCents: Cents;
  readonly admissionCents: Cents;
  readonly transferCents: Cents;
  readonly runnerCents: Cents;
  readonly startSlot: Slot;
  readonly endSlot: Slot;
  readonly city: string;
  readonly eventHazardPpm: Ppm;
  readonly signerHazardPpm: Ppm;
  readonly transferHazardPpm: Ppm;
}

export interface SolvedRoute {
  readonly legs: readonly SolvedLeg[];
  /** Cost of bringing the object home after the last signing leg.
   *  Included in costCents. Exposed separately because it is a real leg of the
   *  journey: without it the itinerary's leg totals cannot reconcile with the
   *  headline, and the difference silently looked like an arithmetic error. */
  readonly returnCents: Cents;
  readonly returnFromCity: string;
  readonly returnSlots: number;
  readonly costCents: Cents;
  readonly expectedLossCents: Cents;
  readonly completionDay: EpochDay;
  readonly floorTier: AuthTier;
  readonly obtained: readonly SignerId[];
}

export type SolveOutcome =
  | { readonly kind: 'SOLVED'; readonly route: SolvedRoute }
  | { readonly kind: 'NO_ROUTE'; readonly bestPartial: SolvedRoute | null;
      readonly earliestFullDay: EpochDay | null; readonly cheapestFullCents: Cents | null };

/* ------------------------------------------------------------- legality */

/** Can this signer legally be obtained at this opportunity? */
export function isLegal(
  signer: Signer,
  opp: Opportunity,
  channel: Channel,
  format: ItemFormat,
): boolean {
  if (signer.status === 'DECEASED' || signer.status === 'RETIRED') return false;
  if (signer.declinesFormats.includes(format)) return false;
  // Exclusivity is a hard feasibility constraint, not a price. Two signers
  // locked to different vendors whose windows overlap makes an item
  // structurally infeasible for a reason unrelated to either's availability.
  if (signer.status === 'EXCLUSIVE_ONLY') {
    return signer.exclusiveTo !== null && signer.exclusiveTo === opp.channelId;
  }
  if (signer.status === 'PRIVATE_ONLY') return channel.kind === 'PRIVATE_SIGNING';
  return true;
}

/* --------------------------------------------------------------- solving */

interface State {
  readonly lastIdx: number;       // index of the LAST TAKEN opportunity, -1 = none
  readonly mask: number;
  readonly holder: RunnerId;
  readonly floorTier: number;     // AUTH_TIER_ORDER value; monotone non-increasing
  readonly cost: Cents;           // includes expected loss
  readonly value: Cents;          // folded pre-ceiling value of taken signatures
  readonly loss: Cents;
  readonly endSlot: Slot;
  readonly city: string;
  readonly lastEventId: string;
  readonly legs: readonly SolvedLeg[];
}

const TIER_FACTOR_BPS: Readonly<Record<AuthTier, number>> = {
  WITNESSED: 10_000,
  OPINION: 7_200,
  UNAUTHENTICATED: 4_500,
};

/** Diminishing returns by RANK, in basis points. Rank 0 is the most valuable
 *  signature in the target set. Rank is a property of the SET, never of the
 *  order the signatures were acquired -- otherwise the same physical item is
 *  worth different amounts depending on the path that produced it. */
function drBps(rank: number): number {
  const table = [10_000, 9_200, 8_400, 7_600, 6_900, 6_200, 5_600, 5_000];
  return rank < table.length ? table[rank] : 4_500;
}

const MAX_TAKE_SUBSET_BITS = 6;

/** Absolute floor for the cost prune, so a small budget cannot starve the
 *  search of the partial routes the caller needs to diagnose infeasibility. */
const PRUNE_FLOOR_CENTS = 2_000_00;

export function solve(input: SolveInput, objective: Objective): SolveOutcome {
  const targets = sorted(input.targets.slice(), byString((s) => s as string));
  const n = targets.length;
  if (n === 0) {
    return { kind: 'SOLVED', route: {
      legs: [], returnCents: 0, returnFromCity: input.homeCity, returnSlots: 0,
      costCents: 0, expectedLossCents: 0,
      completionDay: input.asOf, floorTier: 'WITNESSED', obtained: [],
    } };
  }
  const FULL = (1 << n) - 1;
  const bitOf = new Map<string, number>();
  targets.forEach((t, i) => bitOf.set(t as string, i));

  const signerById = new Map(input.signers.map((s) => [s.id as string, s]));
  const channelById = new Map(input.channels.map((c) => [c.id as string, c]));

  // Diminishing-returns rank: descending PRE-TIER standalone value, id tiebreak.
  const rankOf = new Map<string, number>();
  sorted(
    targets.slice(),
    chain(
      byNumber<SignerId>((s) => -(input.standaloneValue.get(s as string) ?? 0)),
      byString<SignerId>((s) => s as string),
    ),
  ).forEach((s, i) => rankOf.set(s as string, i));

  // Normalise opportunity order before anything reads it positionally.
  //
  // The DP only ever advances (st.lastIdx <= j), so it consumes this array
  // positionally and chronological order is a hard precondition. It was
  // previously an UNDOCUMENTED one: `expand()` happens to sort, so every
  // in-repo caller was accidentally correct, while a caller passing an
  // unsorted array got silently wrong answers -- measured at 14% suboptimal
  // routes and 3% fabricated NO_ROUTE verdicts. A false "structurally
  // infeasible" is the single most damaging wrong answer this product can
  // give, so the precondition is now enforced here rather than assumed.
  const chronological = sorted(
    input.opportunities.slice(),
    chain(
      byNumber<Opportunity>((o) => o.startSlot),
      byNumber<Opportunity>((o) => o.endSlot),
      byString<Opportunity>((o) => o.id as string),
    ),
  );

  // Keep only opportunities that can actually supply a target.
  const opps = chronological.filter((o) => {
    const ch = channelById.get(o.channelId as string);
    if (!ch) return false;
    return o.offers.some((off) => {
      const sg = signerById.get(off.signerId as string);
      if (!sg || !bitOf.has(off.signerId as string)) return false;
      return isLegal(sg, o, ch, input.format);
    });
  });

  // The deadline binds at the START of the deadline day: the object must be
  // home, authenticated and finished BEFORE that date, which is what every
  // surface promises in words ("must return the object home, authenticated,
  // before this date").
  //
  // A review flagged this as an off-by-one on the theory that finishing on the
  // deadline day's afternoon should count. It should not, under the stated
  // contract -- and the reference solver and its test both encode this reading
  // deliberately. Loosening it to the PM slot silently bought every plan half
  // a day it was never promised.
  const deadlineSlot = slotOf(input.deadlineDay, AM);
  const finishSlots = input.finishTurnaroundDays * 2;

  const start: State = {
    lastIdx: -1, mask: 0, holder: HOME, floorTier: AUTH_TIER_ORDER.WITNESSED,
    cost: 0, value: 0, loss: 0,
    endSlot: slotOf(input.asOf, AM), city: input.homeCity,
    lastEventId: '', legs: [],
  };

  // Dominance key: identical (lastIdx, mask, holder, floorTier). Never across
  // differing lastIdx -- availability is derived from it.
  const best = new Map<string, State>();
  const keyOf = (s: State) => `${s.lastIdx}|${s.mask}|${s.holder}|${s.floorTier}`;
  const score = (s: State) => (objective === 'COST' ? s.cost : s.cost - s.value);

  let frontier: State[] = [start];
  best.set(keyOf(start), start);

  const completions: State[] = [];

  // Opportunities are already in (startSlot, endSlot, id) order, so processing
  // states in index order keeps the graph acyclic.
  for (let j = 0; j < opps.length; j++) {
    const opp = opps[j];
    const channel = channelById.get(opp.channelId as string)!;
    const tier = channel.authTier;
    const tierRank = AUTH_TIER_ORDER[tier];

    const nextStates: State[] = [];

    for (const s of frontier) {
      if (s.mask === FULL) continue;

      // Which targets can this opportunity supply that we still need?
      const available: Array<{ bit: number; id: SignerId; fee: Cents; hazard: Ppm }> = [];
      for (const off of opp.offers) {
        const bit = bitOf.get(off.signerId as string);
        if (bit === undefined) continue;
        if (s.mask & (1 << bit)) continue;
        const sg = signerById.get(off.signerId as string);
        if (!sg || !isLegal(sg, opp, channel, input.format)) continue;
        available.push({
          bit, id: off.signerId,
          fee: off.feeCents + off.formatSurchargeCents,
          hazard: sg.refusalHazardPpm,
        });
      }
      if (available.length === 0) continue;
      available.sort((a, b) => a.bit - b.bit);

      for (const holder of holderCandidates(input.runners, s.city, opp.city)) {
        const transfer = quoteTransfer(
          s.city, opp.city, s.holder, holder, input.insuredValueCents,
        );
        // THE feasibility predicate.
        const earliest = s.endSlot + (s.lastIdx === -1 ? 0 : opps[s.lastIdx].processingSlots)
          + transitSlots(s.city, opp.city);
        if (opp.startSlot < earliest) continue;

        const runnerCost = holder === HOME ? 0
          : (input.runners.find((r) => r.id === holder)?.dayRateCents ?? 0);

        // Event-level hazard is charged ONCE per distinct event entered. A
        // multi-day convention expands into several opportunities, and charging
        // per opportunity would double-count one correlated cancellation shock.
        const chargeEvent = s.lastEventId !== (opp.eventId as string);
        const eventHazard = chargeEvent ? opp.eventHazardPpm : 0;

        const k = Math.min(available.length, MAX_TAKE_SUBSET_BITS);
        const pool = available.slice(0, k);

        // Enumerate non-empty take subsets. Entering an opportunity and taking
        // nothing is forbidden: it would make lastIdx stop meaning "last
        // mask-changing opportunity", so a six-week mail-in processing tail
        // would be charged for a window at which nothing was collected.
        for (let sub = 1; sub < (1 << k); sub++) {
          let mask = s.mask;
          let fee = 0;
          let value = s.value;
          const signerHazards: Ppm[] = [];
          const taken: SignerId[] = [];
          for (let b = 0; b < k; b++) {
            if (!(sub & (1 << b))) continue;
            const a = pool[b];
            mask |= 1 << a.bit;
            fee += a.fee;
            taken.push(a.id);
            signerHazards.push(a.hazard);
            const base = input.standaloneValue.get(a.id as string) ?? 0;
            const rank = rankOf.get(a.id as string) ?? 0;
            // Tier folded into the EDGE weight, not into terminal identity.
            // Terminal identity over per-signer tiers would be 3^n.
            const scaled = Math.trunc(
              (Math.trunc((base * drBps(rank)) / 10_000) * TIER_FACTOR_BPS[tier]) / 10_000,
            );
            value += scaled;
          }

          const legLoss = expectedLossCents(input.insuredValueCents, transfer.hazardPpm);
          const cost = s.cost + transfer.cents + opp.admissionCents + fee + runnerCost;
          // Generous prune to keep the state space finite. It MUST have an
          // absolute floor: with a small budget, 3x it prunes every state
          // including partials, leaving the caller no evidence at all -- which
          // it then misreported as "these signers never appear", declaring
          // named people permanently unreachable when the unmodified case
          // collects them all.
          if (cost > Math.max(input.budgetCents * 3, PRUNE_FLOOR_CENTS)) continue;

          const leg: SolvedLeg = {
            opportunityId: opp.id, holderId: holder, signerIds: taken, authTier: tier,
            feeCents: fee, admissionCents: opp.admissionCents,
            transferCents: transfer.cents, runnerCents: runnerCost,
            startSlot: opp.startSlot, endSlot: opp.endSlot, city: opp.city,
            eventHazardPpm: eventHazard,
            signerHazardPpm: combineIndependent(signerHazards),
            transferHazardPpm: transfer.hazardPpm,
          };

          const next: State = {
            lastIdx: j, mask, holder,
            floorTier: Math.min(s.floorTier, tierRank),
            cost, value, loss: s.loss + legLoss,
            endSlot: opp.endSlot, city: opp.city,
            lastEventId: opp.eventId as string,
            legs: [...s.legs, leg],
          };

          const key = keyOf(next);
          const prev = best.get(key);
          if (!prev || score(next) < score(prev)) {
            best.set(key, next);
            nextStates.push(next);
          }
        }
      }
    }

    for (const st of nextStates) {
      if (st.mask === FULL) completions.push(st);
    }
    // Rebuild from the dominance map rather than concatenating. Concatenation
    // retains states that have since been dominated, so the frontier grows
    // without bound and the same dominated path is re-expanded at every later
    // opportunity. Only states whose last taken opportunity precedes j can
    // legally transition into j, which is also what keeps the graph acyclic.
    frontier = [];
    for (const st of best.values()) {
      if (st.lastIdx <= j && st.mask !== FULL) frontier.push(st);
    }
  }

  // Terminal: full mask, object HOME, and finishing done before the deadline.
  let bestFull:
    | { state: State; total: Cents; day: EpochDay;
        retCents: Cents; retFrom: string; retSlots: number }
    | null = null;
  let earliestFullDay: EpochDay | null = null;
  let cheapestFullCents: Cents | null = null;

  for (const st of completions) {
    const ret = quoteTransfer(st.city, input.homeCity, st.holder, HOME, input.insuredValueCents);
    const homeSlot = st.endSlot + opps[st.lastIdx].processingSlots + ret.slots;
    const doneSlot = homeSlot + finishSlots;
    const doneDay = dayOfSlot(doneSlot);
    const total = st.cost + ret.cents;

    if (earliestFullDay === null || doneDay < earliestFullDay) earliestFullDay = doneDay;
    if (cheapestFullCents === null || total < cheapestFullCents) cheapestFullCents = total;

    if (doneSlot > deadlineSlot) continue;
    if (total > input.budgetCents) continue;

    const finalState: State = {
      ...st, cost: total, holder: HOME, city: input.homeCity,
      loss: st.loss + expectedLossCents(input.insuredValueCents, ret.hazardPpm),
    };
    const cand = {
      state: finalState, total, day: doneDay,
      retCents: ret.cents, retFrom: st.city, retSlots: ret.slots,
    };
    if (
      bestFull === null ||
      score(finalState) < score(bestFull.state) ||
      (score(finalState) === score(bestFull.state) && doneDay < bestFull.day)
    ) {
      bestFull = cand;
    }
  }

  const tierName = (rank: number): AuthTier =>
    rank === 2 ? 'WITNESSED' : rank === 1 ? 'OPINION' : 'UNAUTHENTICATED';

  if (bestFull) {
    return {
      kind: 'SOLVED',
      route: {
        legs: bestFull.state.legs,
        returnCents: bestFull.retCents,
        returnFromCity: bestFull.retFrom,
        returnSlots: bestFull.retSlots,
        costCents: bestFull.total,
        expectedLossCents: bestFull.state.loss,
        completionDay: bestFull.day,
        floorTier: tierName(bestFull.state.floorTier),
        obtained: targets,
      },
    };
  }

  // No full route inside the constraints: return the best partial so the caller
  // can say "4/5 by your deadline; 5/5 costs six more weeks and $1,900" rather
  // than an empty array.
  let bestPartialState: State | null = null;
  for (const st of best.values()) {
    if (st.mask === 0) continue;
    const bits = countBits(st.mask);
    const doneSlot = st.endSlot + finishSlots;
    if (doneSlot > deadlineSlot) continue;
    if (st.cost > input.budgetCents) continue;
    if (
      bestPartialState === null ||
      bits > countBits(bestPartialState.mask) ||
      (bits === countBits(bestPartialState.mask) && score(st) < score(bestPartialState))
    ) {
      bestPartialState = st;
    }
  }

  return {
    kind: 'NO_ROUTE',
    bestPartial: bestPartialState
      ? {
          legs: bestPartialState.legs,
          returnCents: 0,
          returnFromCity: bestPartialState.city,
          returnSlots: 0,
          costCents: bestPartialState.cost,
          expectedLossCents: bestPartialState.loss,
          completionDay: dayOfSlot(bestPartialState.endSlot + finishSlots),
          floorTier: tierName(bestPartialState.floorTier),
          obtained: bestPartialState.legs.flatMap((l) => l.signerIds),
        }
      : null,
    earliestFullDay,
    cheapestFullCents,
  };
}

export function countBits(x: number): number {
  let c = 0;
  let v = x;
  while (v) { v &= v - 1; c++; }
  return c;
}

/** Survival probability of a whole route, composed from its three hazard
 *  layers. REPORTED, never optimized: optimizing it would minimise exposure to
 *  recoverable refusals that merely cost a retry, trading them against
 *  catastrophic loss of the object as if the two were commensurable. */
export function routeSurvivalPpm(route: SolvedRoute): Ppm {
  const hazards: Ppm[] = [];
  for (const leg of route.legs) {
    if (leg.eventHazardPpm > 0) hazards.push(leg.eventHazardPpm);
    if (leg.signerHazardPpm > 0) hazards.push(leg.signerHazardPpm);
    if (leg.transferHazardPpm > 0) hazards.push(leg.transferHazardPpm);
  }
  return PPM - combineIndependent(hazards);
}

export const SOLVER_UNIT_TEST_HOOKS = { drBps, TIER_FACTOR_BPS, cents };
