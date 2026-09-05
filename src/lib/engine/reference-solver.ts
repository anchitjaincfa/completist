/**
 * AN INDEPENDENT REFERENCE SOLVER.
 *
 * This file exists for exactly one reason: to give `solver.ts` something to be
 * WRONG against. The product's central technical claim is that the planner
 * returns an exact optimum, and a test suite written by reading the DP can only
 * ever restate the DP. So this is a brute force written from the CONTRACT --
 * the doc comments in `domain/types.ts` and `engine/logistics.ts` -- and it
 * deliberately does NOT import anything from `solver.ts`. Not the input type,
 * not `isLegal`, not a constant. If it did, a bug in the legality predicate or
 * the feasibility predicate would be reproduced identically on both sides and
 * the comparison test would go green while proving nothing.
 *
 * What IS shared is `logistics.ts`. The transfer/cost/transit model is an
 * INPUT to the routing problem, not the algorithm under test: both a DP and a
 * brute force are entitled to price a gap the same way. Re-deriving it here
 * would test `logistics.ts` twice and the solver zero times.
 *
 * STRUCTURE (this is the part that makes it independent):
 * the DP walks opportunities in chronological order carrying a bitmask of
 * obtained signers, and decides at each one which subset to take. This enumerates
 * SIGNER -> OPPORTUNITY ASSIGNMENTS instead: every target is placed at one of
 * the opportunities that legally offers it, or left unassigned. The used
 * opportunities and their take-sets fall out of the assignment, so the take/skip
 * decision is absorbed rather than modelled. An earlier version of this spec
 * asked for a subset-of-opportunities enumeration crossed with holder choices;
 * at realistic sizes that is ~10^14 combinations and cannot be run at all, which
 * is how a "brute force" ends up quietly delegating to the real solver.
 *
 * SCALE IS EXPLICIT. The bounds below are constants, and exceeding any of them
 * THROWS rather than degrading. A reference implementation that silently accepts
 * a bigger world is one refactor away from being too slow to run in CI, and the
 * fix for a too-slow test is always to delete it.
 *
 * COST OBJECTIVE ONLY. Uplift folds tier and diminishing-returns rank into edge
 * weights; verifying that here would mean copying `drBps` and `TIER_FACTOR_BPS`
 * out of the solver, which is the exact circularity this file exists to avoid.
 */

import type { Cents } from '../core/money';
import type { EpochDay } from '../core/time';
import { slotOf, AM } from '../core/time';
import type { SignerId, RunnerId } from '../core/ids';
import { HOME } from '../core/ids';
import { sorted, byString, byNumber, chain } from '../core/order';
import type { Channel, ItemFormat, Opportunity, Runner, Signer } from '../domain/types';
import { holderCandidates, quoteTransfer, transitSlots } from './logistics';

/* ------------------------------------------------------------------ bounds */

/** Enumeration is exponential in all three. These are the published limits. */
export const REF_MAX_OPPORTUNITIES = 6;
/** HOME and COURIER are always available and are not counted here. */
export const REF_MAX_NON_HOME_RUNNERS = 2;
export const REF_MAX_TARGETS = 3;

export class ReferenceScaleError extends Error {}

/* ------------------------------------------------------------------- input */

/**
 * Structurally identical to the solver's `SolveInput` minus the fields only the
 * uplift objective needs. Declared here rather than imported ON PURPOSE: this
 * file must keep compiling and keep meaning the same thing if `solver.ts` is
 * rewritten.
 */
export interface ReferenceInput {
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
}

export interface ReferenceResult {
  /** Cheapest complete route (every target obtained, object home, inside the
   *  deadline and the budget), or null if no such route exists. */
  readonly fullCostCents: Cents | null;
  /** Cheapest completion day among cost-optimal complete routes. */
  readonly completionDay: EpochDay | null;
  readonly assignmentsEnumerated: number;
  readonly routesEnumerated: number;
}

/* --------------------------------------------------------------- legality */

/**
 * Re-derived from the SignerStatus doc comments in `domain/types.ts`, NOT
 * imported from the solver. If `solver.isLegal` drifts from the contract, the
 * DP-vs-brute-force test is the thing that notices.
 */
function legalHere(
  signer: Signer,
  opp: Opportunity,
  channel: Channel,
  format: ItemFormat,
): boolean {
  // "window closed" / "window closed permanently".
  if (signer.status === 'RETIRED' || signer.status === 'DECEASED') return false;
  if (signer.declinesFormats.includes(format)) return false;
  // "contractually locked to one channel, at any price" -- a hard feasibility
  // constraint, never a price adjustment.
  if (signer.status === 'EXCLUSIVE_ONLY') {
    return signer.exclusiveTo !== null && signer.exclusiveTo === opp.channelId;
  }
  // "brokered private signings only".
  if (signer.status === 'PRIVATE_ONLY') return channel.kind === 'PRIVATE_SIGNING';
  return true;
}

/* ---------------------------------------------------------------- solving */

const UNASSIGNED = -1;

export function referenceSolve(input: ReferenceInput): ReferenceResult {
  const nonHomeRunners = input.runners.filter((r) => r.id !== HOME).length;
  if (input.opportunities.length > REF_MAX_OPPORTUNITIES) {
    throw new ReferenceScaleError(
      `reference solver accepts at most ${REF_MAX_OPPORTUNITIES} opportunities, got ${input.opportunities.length}`,
    );
  }
  if (nonHomeRunners > REF_MAX_NON_HOME_RUNNERS) {
    throw new ReferenceScaleError(
      `reference solver accepts at most ${REF_MAX_NON_HOME_RUNNERS} non-home runners, got ${nonHomeRunners}`,
    );
  }
  if (input.targets.length > REF_MAX_TARGETS) {
    throw new ReferenceScaleError(
      `reference solver accepts at most ${REF_MAX_TARGETS} targets, got ${input.targets.length}`,
    );
  }

  // Chronological, totally ordered. Two opportunities whose intervals overlap
  // are mutually infeasible in both directions and two disjoint ones have
  // start-order equal to end-order, so this single order is the only order any
  // feasible route can visit them in.
  const opps = sorted(
    input.opportunities,
    chain(
      byNumber<Opportunity>((o) => o.startSlot),
      byNumber<Opportunity>((o) => o.endSlot),
      byString<Opportunity>((o) => o.id as string),
    ),
  );

  const channelById = new Map(input.channels.map((c) => [c.id as string, c]));
  const signerById = new Map(input.signers.map((s) => [s.id as string, s]));
  const dayRateById = new Map(input.runners.map((r) => [r.id as string, r.dayRateCents]));

  const targets = sorted(input.targets, byString((s) => s as string));

  // For each target: the opportunities that legally offer it, and the fee there.
  const placements: Array<Array<{ readonly oppIndex: number; readonly feeCents: Cents }>> = [];
  for (const t of targets) {
    const signer = signerById.get(t as string);
    const options: Array<{ oppIndex: number; feeCents: Cents }> = [];
    if (signer) {
      for (let i = 0; i < opps.length; i++) {
        const opp = opps[i];
        const channel = channelById.get(opp.channelId as string);
        if (!channel) continue;
        if (!legalHere(signer, opp, channel, input.format)) continue;
        const offer = opp.offers.find((o) => (o.signerId as string) === (t as string));
        if (!offer) continue;
        options.push({ oppIndex: i, feeCents: offer.feeCents + offer.formatSurchargeCents });
      }
    }
    placements.push(options);
  }

  const deadlineSlot = slotOf(input.deadlineDay, AM);
  const finishSlots = input.finishTurnaroundDays * 2;

  let bestCost: Cents | null = null;
  let bestDay: EpochDay | null = null;
  let assignmentsEnumerated = 0;
  let routesEnumerated = 0;

  const assignment: number[] = new Array<number>(targets.length).fill(UNASSIGNED);

  /**
   * Walk the used opportunities in chronological order, enumerating the holder
   * of every gap. The feasibility predicate is the one stated in the contract:
   *
   *   startSlot(j) >= endSlot(i) + processingSlots(i)
   *                   + transitSlots(loc(i) -> loc(j))
   *
   * -- against endSlot(i), which is the whole point. Writing it against
   * startSlot(i) lets the object leave a multi-week mail-in window on the day
   * it was posted, and the resulting plan looks entirely reasonable on screen.
   */
  function walk(
    used: ReadonlyArray<{ readonly oppIndex: number; readonly feeCents: Cents }>,
    at: number,
    city: string,
    holder: RunnerId,
    endSlot: number,
    pendingProcessingSlots: number,
    costSoFar: Cents,
  ): void {
    if (at === used.length) {
      routesEnumerated++;
      // The object must come HOME. An earlier design ended the route at the last
      // signing city, which understated the cost of every plan that finished
      // far away -- and understated it MOST for the plans that looked best.
      const ret = quoteTransfer(city, input.homeCity, holder, HOME, input.insuredValueCents);
      const homeSlot = endSlot + pendingProcessingSlots + ret.slots;
      const doneSlot = homeSlot + finishSlots;
      if (doneSlot > deadlineSlot) return;
      const total = costSoFar + ret.cents;
      if (total > input.budgetCents) return;
      const doneDay = Math.floor(doneSlot / 2);
      if (bestCost === null || total < bestCost || (total === bestCost && doneDay < (bestDay as EpochDay))) {
        if (bestCost === null || total < bestCost) bestDay = doneDay;
        else if (doneDay < (bestDay as EpochDay)) bestDay = doneDay;
        bestCost = total;
      }
      return;
    }

    const { oppIndex, feeCents } = used[at];
    const opp = opps[oppIndex];
    for (const nextHolder of holderCandidates(input.runners, city, opp.city)) {
      const earliest = endSlot + pendingProcessingSlots + transitSlots(city, opp.city);
      if (opp.startSlot < earliest) continue;
      const transfer = quoteTransfer(city, opp.city, holder, nextHolder, input.insuredValueCents);
      const runnerCents = nextHolder === HOME ? 0 : (dayRateById.get(nextHolder as string) ?? 0);
      walk(
        used,
        at + 1,
        opp.city,
        nextHolder,
        opp.endSlot,
        opp.processingSlots,
        costSoFar + transfer.cents + opp.admissionCents + feeCents + runnerCents,
      );
    }
  }

  function score(): void {
    assignmentsEnumerated++;
    // Only COMPLETE assignments produce a full route. The unassigned option is
    // kept in the enumeration because it is what makes "which opportunities are
    // used" fall out of the assignment instead of being a second, crossed
    // enumeration -- but a target left unassigned can never be a full route.
    const byOpp = new Map<number, Cents>();
    for (let t = 0; t < targets.length; t++) {
      const oppIndex = assignment[t];
      if (oppIndex === UNASSIGNED) return;
      byOpp.set(oppIndex, (byOpp.get(oppIndex) ?? 0) + placements[t][findOption(t, oppIndex)].feeCents);
    }
    const used = Array.from(byOpp.keys())
      .sort((a, b) => a - b)
      .map((oppIndex) => ({ oppIndex, feeCents: byOpp.get(oppIndex) as Cents }));
    walk(used, 0, input.homeCity, HOME, slotOf(input.asOf, AM), 0, 0);
  }

  function findOption(target: number, oppIndex: number): number {
    return placements[target].findIndex((p) => p.oppIndex === oppIndex);
  }

  function assign(t: number): void {
    if (t === targets.length) {
      score();
      return;
    }
    assignment[t] = UNASSIGNED;
    assign(t + 1);
    for (const option of placements[t]) {
      assignment[t] = option.oppIndex;
      assign(t + 1);
    }
    assignment[t] = UNASSIGNED;
  }

  assign(0);

  return {
    fullCostCents: bestCost,
    completionDay: bestDay,
    assignmentsEnumerated,
    routesEnumerated,
  };
}
