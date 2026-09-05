/**
 * VERIFICATION SUITE FOR THE ROUTE SOLVER.
 *
 * The product's central technical claim is "this is the cheapest legal route,
 * and if there isn't one we will tell you why". A test suite written by reading
 * `solver.ts` and asserting what it already does cannot defend that claim -- it
 * only proves the DP is self-consistent. So the load-bearing test here is (a):
 * an exact comparison against `reference-solver.ts`, a brute force written from
 * the domain contract that shares no algorithm with the thing it checks.
 *
 * Everything else guards a SPECIFIC bug, named in the comment above it. Several
 * of those bugs are ones the source files' own doc comments describe as having
 * been made once already; a test is the only thing that stops them coming back.
 *
 * Fixtures are hand-built here rather than imported from `src/lib/world/**`.
 * The reference world is authored to be interesting, not to be minimal, and a
 * suite that depends on it goes red every time a world author changes a fee.
 */

import { describe, it, expect } from 'vitest';

import { solve, isLegal, type SolveInput, type SolvedRoute } from './solver';
import { referenceSolve, ReferenceScaleError, REF_MAX_TARGETS } from './reference-solver';
import { holderCandidates, quoteTransfer } from './logistics';
import { cents, type Cents } from '../core/money';
import { slotOf, dayOfSlot, AM, PM, type EpochDay } from '../core/time';
import { channelId, eventId, opportunityId, runnerId, signerId, HOME, COURIER } from '../core/ids';
import type { ChannelId, SignerId } from '../core/ids';
import { rngFor, randInt, pick, shuffled, type Rng } from '../core/rng';
import { sorted, byNumber, byString, chain } from '../core/order';
import type {
  Channel, ItemFormat, Opportunity, Runner, Signer, SignerOffer, SignerStatus,
} from '../domain/types';

/* ------------------------------------------------------------- fixtures */

const ASOF: EpochDay = 20_000;
const CITIES = ['Austin', 'Boston', 'Chicago', 'Denver'] as const;

const CH_CON: Channel = {
  id: channelId('con'), name: 'Convention floor', kind: 'CONVENTION',
  authTier: 'WITNESSED', custodyHazardPpm: 500, blurb: '',
};
const CH_MAIL: Channel = {
  id: channelId('mail'), name: 'Send-in', kind: 'MAIL_IN',
  authTier: 'OPINION', custodyHazardPpm: 1_200, blurb: '',
};
const CH_PRIV: Channel = {
  id: channelId('priv'), name: 'Private signing', kind: 'PRIVATE_SIGNING',
  authTier: 'OPINION', custodyHazardPpm: 400, blurb: '',
};
const CHANNELS: readonly Channel[] = [CH_CON, CH_MAIL, CH_PRIV];

function makeSigner(key: string, over: Partial<Signer> = {}): Signer {
  return {
    id: signerId(key), name: key.toUpperCase(), tier: 'PRINCIPAL', status: 'ACTIVE',
    windowClosedOn: null, exclusiveTo: null, typicalFeeCents: cents(200),
    refusalHazardPpm: 20_000, declinesFormats: [], refusesPersonalisation: false,
    standaloneValueCents: cents(1_000), notes: '',
    ...over,
  };
}

function makeRunner(key: string, over: Partial<Runner> = {}): Runner {
  return {
    id: runnerId(key), name: key, homeCity: CITIES[0], dayRateCents: cents(150),
    circuit: [], bondedToCents: cents(50_000), insured: true, darkHazardPpm: 3_000,
    completedEngagements: 10, incidents: 0, blurb: '',
    ...over,
  };
}

function makeOpportunity(key: string, over: Partial<Opportunity> = {}): Opportunity {
  return {
    id: opportunityId(key), eventId: eventId(key), channelId: CH_CON.id,
    label: key, city: CITIES[0], startSlot: 0, endSlot: 1, processingSlots: 0,
    admissionCents: 0, offers: [], eventHazardPpm: 0,
    ...over,
  };
}

function offer(id: SignerId, fee: Cents, surcharge: Cents = 0): SignerOffer {
  return { signerId: id, feeCents: fee, formatSurchargeCents: surcharge };
}

/**
 * The canonical opportunity order, restated from `expand.ts`. The DP's
 * forced-visit-order argument is only sound against this order, so every
 * fixture in this file is normalised through it before reaching `solve`.
 */
function canonical(opps: readonly Opportunity[]): readonly Opportunity[] {
  return sorted(opps, chain(
    byNumber<Opportunity>((o) => o.startSlot),
    byNumber<Opportunity>((o) => o.endSlot),
    byString<Opportunity>((o) => o.id as string),
  ));
}

function makeInput(over: Partial<SolveInput> & { signers: readonly Signer[] }): SolveInput {
  const signers = over.signers;
  return {
    targets: signers.map((s) => s.id),
    opportunities: [],
    channels: CHANNELS,
    runners: [],
    homeCity: 'Austin',
    format: 'ONE_SHEET_POSTER',
    asOf: ASOF,
    deadlineDay: ASOF + 200,
    budgetCents: cents(100_000),
    insuredValueCents: cents(5_000),
    finishTurnaroundDays: 1,
    standaloneValue: new Map(signers.map((s) => [s.id as string, s.standaloneValueCents])),
    ...over,
  };
}

/* --------------------------------------------------- random micro-worlds */

const STATUSES: readonly SignerStatus[] = [
  'ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE',
  'HEALTH_LIMITED', 'HEALTH_LIMITED', 'EXCLUSIVE_ONLY', 'PRIVATE_ONLY',
  'RETIRED', 'DECEASED',
];
const FORMATS: readonly ItemFormat[] = ['ONE_SHEET_POSTER', 'PHOTO_8X10', 'SCRIPT'];

/**
 * A world small enough for the reference brute force to enumerate exhaustively
 * (<= 6 opportunities, <= 2 non-home runners, <= 3 targets) but wide enough to
 * hit every branch that matters: mail-in intervals that occupy the object for
 * weeks, same-day AM/PM slot collisions, cities no runner covers, exclusivity,
 * closed windows, binding deadlines and binding budgets.
 */
function microWorld(seed: number, i: number): SolveInput {
  const rng: Rng = rngFor(seed, `micro:${i}`);
  const format = pick(rng, FORMATS);

  const signers: Signer[] = ['a', 'b', 'c'].map((k) => {
    const status = pick(rng, STATUSES);
    return makeSigner(k, {
      status,
      windowClosedOn: status === 'RETIRED' || status === 'DECEASED' ? ASOF - 10 : null,
      exclusiveTo: status === 'EXCLUSIVE_ONLY' ? pick(rng, CHANNELS).id : null,
      declinesFormats: rng() < 0.1 ? [pick(rng, FORMATS)] : [],
      standaloneValueCents: cents(randInt(rng, 400, 3_000)),
    });
  });

  const nTargets = randInt(rng, 1, REF_MAX_TARGETS);
  const targets: SignerId[] = signers.slice(0, nTargets).map((s) => s.id);

  const nOpps = randInt(rng, 3, 6);
  const opps: Opportunity[] = [];
  for (let j = 0; j < nOpps; j++) {
    const channel = pick(rng, CHANNELS);
    const city = pick(rng, CITIES);
    const day = ASOF + randInt(rng, 1, 45);
    const offers: SignerOffer[] = signers
      .filter(() => rng() < 0.5)
      .map((s) => offer(s.id, cents(randInt(rng, 40, 500)), cents(randInt(rng, 0, 60))));
    if (offers.length === 0) offers.push(offer(signers[0].id, cents(150)));
    // Neighbouring opportunities share an event id often enough that the
    // once-per-event hazard rule is exercised inside the random sweep too.
    const evt = eventId(`e${j % Math.max(1, nOpps - 1)}`);
    if (channel.kind === 'MAIL_IN') {
      opps.push(makeOpportunity(`o${j}`, {
        eventId: evt, channelId: channel.id, city,
        startSlot: slotOf(day, AM), endSlot: slotOf(day + randInt(rng, 5, 21), AM),
        // The turnaround is already inside the occupied interval.
        processingSlots: 0, admissionCents: 0, offers,
        eventHazardPpm: randInt(rng, 0, 30_000),
      }));
    } else {
      const half = channel.kind === 'PRIVATE_SIGNING' ? PM : AM;
      opps.push(makeOpportunity(`o${j}`, {
        eventId: evt, channelId: channel.id, city,
        startSlot: slotOf(day, half), endSlot: slotOf(day, half) + 1,
        processingSlots: randInt(rng, 0, 2) * 2,
        admissionCents: cents(randInt(rng, 0, 90)), offers,
        eventHazardPpm: randInt(rng, 0, 30_000),
      }));
    }
  }

  const runners: Runner[] = [];
  for (let r = 0; r < randInt(rng, 0, 2); r++) {
    runners.push(makeRunner(`r${r}`, {
      dayRateCents: cents(randInt(rng, 60, 400)),
      circuit: CITIES.filter(() => rng() < 0.6),
    }));
  }

  return makeInput({
    targets,
    signers,
    opportunities: canonical(opps),
    runners,
    homeCity: pick(rng, CITIES),
    format,
    deadlineDay: ASOF + randInt(rng, 25, 120),
    budgetCents: cents(randInt(rng, 1_200, 9_000)),
    insuredValueCents: cents(randInt(rng, 2_000, 30_000)),
    finishTurnaroundDays: randInt(rng, 0, 3),
  });
}

const MICRO_SEED = 20_260_905;
const MICRO_WORLDS = 25;

/* ------------------------------------------------------------- helpers */

function costOf(input: SolveInput): Cents | null {
  const out = solve(input, 'COST');
  return out.kind === 'SOLVED' ? out.route.costCents : null;
}

/** Sum of the per-leg cost components the solver reports. */
function legCostSum(route: SolvedRoute): Cents {
  return route.legs.reduce(
    (t, l) => t + l.feeCents + l.admissionCents + l.transferCents + l.runnerCents,
    0,
  );
}

/* =================================================================== (a) */

describe('solve() vs an independent brute force', () => {
  /**
   * THE test. Every other assertion in this file describes one property; this
   * one says the answer is right. The reference enumerates signer -> opportunity
   * assignments and holder choices exhaustively and shares no code with the DP
   * beyond the transfer pricing model, which is an input to both.
   */
  it('returns exactly the brute-force optimum on every seeded micro-world', () => {
    for (let i = 0; i < MICRO_WORLDS; i++) {
      const world = microWorld(MICRO_SEED, i);
      const reference = referenceSolve(world);
      expect(costOf(world), `micro-world ${i}`).toBe(reference.fullCostCents);
    }
  });

  it('agrees on WHICH worlds have no full route at all', () => {
    // A false "structurally infeasible" is the most damaging wrong answer this
    // product can give, so the SOLVED/NO_ROUTE split is asserted separately from
    // the cost -- a solver that silently returned NO_ROUTE everywhere would
    // otherwise still pass a null-vs-null cost comparison unnoticed.
    let solved = 0;
    let none = 0;
    for (let i = 0; i < MICRO_WORLDS; i++) {
      const world = microWorld(MICRO_SEED, i);
      const out = solve(world, 'COST');
      const reference = referenceSolve(world);
      expect(out.kind === 'SOLVED', `micro-world ${i}`).toBe(reference.fullCostCents !== null);
      if (out.kind === 'SOLVED') solved++;
      else none++;
    }
    // Guard against the sweep degenerating into all-feasible or all-infeasible
    // worlds after a fixture edit, which would make the comparison vacuous.
    expect(solved).toBeGreaterThan(5);
    expect(none).toBeGreaterThan(5);
  });

  it('refuses to run outside its published bounds instead of degrading', () => {
    // The reference is only honest because it is exhaustive. If it ever silently
    // accepted a larger world it would become too slow, and the fix for a slow
    // test is always to delete it.
    const signers = ['a', 'b', 'c', 'd'].map((k) => makeSigner(k));
    const tooManyTargets = makeInput({ signers });
    expect(() => referenceSolve(tooManyTargets)).toThrow(ReferenceScaleError);

    const tooManyOpps = makeInput({
      signers: [makeSigner('a')],
      opportunities: Array.from({ length: 7 }, (_, i) => makeOpportunity(`x${i}`)),
    });
    expect(() => referenceSolve(tooManyOpps)).toThrow(ReferenceScaleError);

    const tooManyRunners = makeInput({
      signers: [makeSigner('a')],
      runners: [makeRunner('r0'), makeRunner('r1'), makeRunner('r2')],
    });
    expect(() => referenceSolve(tooManyRunners)).toThrow(ReferenceScaleError);
  });
});

/* =================================================================== (b) */

describe('input-order independence', () => {
  /**
   * Permuting rows that carry no ordering semantics must not change one byte of
   * the output. This is the cheapest possible check for the whole class of bugs
   * where a Map iteration order or an unsorted scan leaks into the answer.
   */
  it('is byte-identical under permutation of runners, signers and targets', () => {
    for (let i = 0; i < MICRO_WORLDS; i++) {
      const world = microWorld(MICRO_SEED, i);
      const expected = JSON.stringify(solve(world, 'COST'));
      for (let p = 0; p < 4; p++) {
        const rng = rngFor(MICRO_SEED, `permute:${i}:${p}`);
        const permuted: SolveInput = {
          ...world,
          runners: shuffled(rng, world.runners),
          signers: shuffled(rng, world.signers),
          targets: shuffled(rng, world.targets),
        };
        expect(JSON.stringify(solve(permuted, 'COST')), `micro-world ${i} permutation ${p}`)
          .toBe(expected);
      }
    }
  });

  /**
   * KNOWN SOLVER BUG -- `it.fails` documents it and will itself go red the day
   * someone fixes it, which is the point.
   *
   * INPUT     two opportunities in the same city, one on day +5 offering signer
   *           a and one on day +20 offering signer b, handed to solve() in
   *           REVERSE chronological order.
   * EXPECTED  SOLVED: visit day +5, then day +20, come home. (That is what the
   *           same two opportunities produce when passed in sorted order, and
   *           what the reference brute force returns for either ordering.)
   * ACTUAL    NO_ROUTE -- a fabricated structural impossibility.
   *
   * DIAGNOSIS `solve()` defensively sorts `targets` but consumes
   * `input.opportunities` in the order given, and the DP only advances (states
   * with `lastIdx <= j` may transition into `j`). The chronological order is
   * therefore an UNDOCUMENTED, UNCHECKED precondition of a public API: nothing
   * in `SolveInput` says the array must be sorted, and `expand()` is merely the
   * one caller that happens to sort it. Across the 25 seeded micro-worlds,
   * permuting only the opportunity array produced a suboptimal (more expensive)
   * route in 14 of 100 trials and a false NO_ROUTE in 3 of 100 -- exactly the
   * failure mode `logistics.ts` calls "the single most damaging wrong answer
   * available".
   *
   * FIX (for the solver's owner, not applied here): sort `input.opportunities`
   * by (startSlot, endSlot, id) at the top of `solve()`, the same way `targets`
   * is already normalised. Cost is O(n log n) once per solve.
   */
  it.fails('KNOWN BUG: is NOT invariant to permutation of the opportunities array', () => {
    const a = makeSigner('a');
    const b = makeSigner('b');
    const early = makeOpportunity('early', {
      eventId: eventId('e1'), city: 'Austin',
      startSlot: slotOf(ASOF + 5, AM), endSlot: slotOf(ASOF + 5, AM) + 1,
      offers: [offer(a.id, cents(100))],
    });
    const late = makeOpportunity('late', {
      eventId: eventId('e2'), city: 'Austin',
      startSlot: slotOf(ASOF + 20, AM), endSlot: slotOf(ASOF + 20, AM) + 1,
      offers: [offer(b.id, cents(100))],
    });
    const signers = [a, b];
    const inOrder = makeInput({ signers, opportunities: [early, late] });
    const reversed = makeInput({ signers, opportunities: [late, early] });

    expect(solve(inOrder, 'COST').kind).toBe('SOLVED');
    expect(referenceSolve(reversed).fullCostCents).not.toBeNull();
    expect(solve(reversed, 'COST').kind).toBe('SOLVED');
  });
});

/* =================================================================== (c) */

describe('tie-breaking', () => {
  /**
   * Shuffle-invariance cannot catch a tie-break bug: if every route costs the
   * same, a solver that returns whichever one it happened to see first is
   * perfectly invariant under permutations that never reach the tie. This builds
   * the tie deliberately -- five identical opportunities on the same day, same
   * city, same channel, same fee, same admission -- so the only thing left to
   * decide the winner is the documented order.
   *
   * The documented order is `expand()`'s: (startSlot, endSlot, id), where the id
   * tiebreak is described there as "what makes the solver's choice reproducible
   * when two opportunities are otherwise identical".
   */
  const a = makeSigner('a');
  const tied = ['t3', 't1', 't5', 't2', 't4'].map((k) => makeOpportunity(k, {
    eventId: eventId(k), channelId: CH_CON.id, city: 'Austin',
    startSlot: slotOf(ASOF + 10, AM), endSlot: slotOf(ASOF + 10, AM) + 1,
    admissionCents: cents(20), offers: [offer(a.id, cents(100))],
  }));
  const tieStorm = makeInput({
    signers: [a], targets: [a.id], opportunities: canonical(tied),
  });

  it('breaks an exact cost tie on the lowest opportunity id', () => {
    const out = solve(tieStorm, 'COST');
    expect(out.kind).toBe('SOLVED');
    if (out.kind !== 'SOLVED') return;
    expect(out.route.legs).toHaveLength(1);
    expect(out.route.legs[0].opportunityId).toBe(opportunityId('t1'));
    // And the holder tie resolves to HOME, which is both the cheapest (a
    // hand-carry carries a lower loss hazard than a shipment) and the first
    // candidate the sorted holder list would reach at equal cost.
    expect(out.route.legs[0].holderId).toBe(HOME);
  });

  it('picks the same route from the tie storm under every permutation', () => {
    const expected = JSON.stringify(solve(tieStorm, 'COST'));
    for (let p = 0; p < 8; p++) {
      const rng = rngFor(MICRO_SEED, `tie:${p}`);
      const permuted: SolveInput = {
        ...tieStorm,
        runners: shuffled(rng, tieStorm.runners),
        signers: shuffled(rng, tieStorm.signers),
        targets: shuffled(rng, tieStorm.targets),
      };
      expect(JSON.stringify(solve(permuted, 'COST')), `permutation ${p}`).toBe(expected);
    }
  });

  it('prefers the earlier completion day when two routes cost exactly the same', () => {
    // Same fixture, but the tied opportunities now sit on two different days.
    // Cost is identical; the only difference is when the item comes home.
    const later = tied.map((o) => makeOpportunity(`${o.id as string}-late`, {
      ...o,
      id: opportunityId(`z-${o.id as string}`),
      startSlot: slotOf(ASOF + 40, AM), endSlot: slotOf(ASOF + 40, AM) + 1,
    }));
    const input = makeInput({
      signers: [a], targets: [a.id], opportunities: canonical([...tied, ...later]),
    });
    const out = solve(input, 'COST');
    expect(out.kind).toBe('SOLVED');
    if (out.kind !== 'SOLVED') return;
    expect(out.route.legs[0].startSlot).toBe(slotOf(ASOF + 10, AM));
    expect(out.route.completionDay).toBe(ASOF + 10 + 1);
  });
});

/* =================================================================== (d) */

describe('fixed intervals are never interleaved', () => {
  /**
   * This is the bug the whole fixed-interval design exists to prevent, and the
   * one the feasibility predicate is written against `endSlot(i)` -- not
   * `startSlot(i)`, not the sort index -- specifically to stop.
   *
   * A mail-in window occupies the physical object for its entire range. A
   * convention that falls INSIDE that range is not a cheaper option; it is an
   * impossible one, because the object is in a vendor's queue in another state.
   * A solver keying feasibility off startSlot happily books both and produces an
   * itinerary that reads perfectly on screen.
   */
  const a = makeSigner('a');
  const b = makeSigner('b');

  it('will not slot a convention inside a mail-in window, however cheap', () => {
    const mailIn = makeOpportunity('mailin', {
      eventId: eventId('m'), channelId: CH_MAIL.id, city: 'Austin',
      startSlot: slotOf(ASOF + 5, AM), endSlot: slotOf(ASOF + 19, AM),
      processingSlots: 0, offers: [offer(a.id, cents(50))],
    });
    const inside = makeOpportunity('inside', {
      eventId: eventId('i'), channelId: CH_CON.id, city: 'Austin',
      startSlot: slotOf(ASOF + 8, AM), endSlot: slotOf(ASOF + 8, AM) + 1,
      offers: [offer(b.id, cents(10))],           // 90x cheaper, and unreachable
    });
    const after = makeOpportunity('after', {
      eventId: eventId('f'), channelId: CH_CON.id, city: 'Austin',
      startSlot: slotOf(ASOF + 30, AM), endSlot: slotOf(ASOF + 30, AM) + 1,
      offers: [offer(b.id, cents(900))],
    });

    const out = solve(makeInput({
      signers: [a, b], opportunities: canonical([mailIn, inside, after]),
    }), 'COST');

    expect(out.kind).toBe('SOLVED');
    if (out.kind !== 'SOLVED') return;
    const used = out.route.legs.map((l) => l.opportunityId);
    expect(used).toContain(opportunityId('mailin'));
    expect(used).not.toContain(opportunityId('inside'));
    expect(used).toContain(opportunityId('after'));
  });

  it('treats two intervals sharing a start slot as mutually exclusive', () => {
    // Same start, different lengths: a one-morning convention and a three-week
    // send-in posted the same morning. Whichever is taken, the other is gone.
    const short = makeOpportunity('short', {
      eventId: eventId('s'), channelId: CH_CON.id, city: 'Austin',
      startSlot: slotOf(ASOF + 6, AM), endSlot: slotOf(ASOF + 6, AM) + 1,
      offers: [offer(a.id, cents(80))],
    });
    const long = makeOpportunity('long', {
      eventId: eventId('l'), channelId: CH_MAIL.id, city: 'Austin',
      startSlot: slotOf(ASOF + 6, AM), endSlot: slotOf(ASOF + 27, AM),
      processingSlots: 0, offers: [offer(b.id, cents(80))],
    });
    const out = solve(makeInput({
      signers: [a, b], opportunities: canonical([short, long]),
    }), 'COST');
    // Both targets are needed and only same-start opportunities supply them.
    expect(out.kind).toBe('NO_ROUTE');
    expect(referenceSolve(makeInput({
      signers: [a, b], opportunities: canonical([short, long]),
    })).fullCostCents).toBeNull();
  });

  it('never returns overlapping legs in any micro-world route', () => {
    for (let i = 0; i < MICRO_WORLDS; i++) {
      const out = solve(microWorld(MICRO_SEED, i), 'COST');
      if (out.kind !== 'SOLVED') continue;
      const legs = out.route.legs;
      for (let k = 1; k < legs.length; k++) {
        expect(legs[k].startSlot, `micro-world ${i} leg ${k}`)
          .toBeGreaterThanOrEqual(legs[k - 1].endSlot);
      }
    }
  });
});

/* =================================================================== (e) */

describe('terminal correctness', () => {
  /**
   * An earlier design ended the route at the last signing city and left the
   * object there. That understated every plan's cost, and understated it MOST
   * for the plans that finished furthest away -- i.e. exactly the plans that
   * looked cheapest and therefore won. The return leg does not appear as a leg
   * in the output, so the only way to assert it is charged is to re-price it.
   */
  it('charges the return-to-home leg in the reported cost', () => {
    let checked = 0;
    for (let i = 0; i < MICRO_WORLDS; i++) {
      const world = microWorld(MICRO_SEED, i);
      const out = solve(world, 'COST');
      if (out.kind !== 'SOLVED' || out.route.legs.length === 0) continue;
      checked++;
      const last = out.route.legs[out.route.legs.length - 1];
      const ret = quoteTransfer(
        last.city, world.homeCity, last.holderId, HOME, world.insuredValueCents,
      );
      expect(out.route.costCents, `micro-world ${i}`)
        .toBe(legCostSum(out.route) + ret.cents);
    }
    expect(checked).toBeGreaterThan(5);
  });

  it('reports a completion day that includes transit home plus finishing, inside the deadline', () => {
    for (let i = 0; i < MICRO_WORLDS; i++) {
      const world = microWorld(MICRO_SEED, i);
      const out = solve(world, 'COST');
      if (out.kind !== 'SOLVED' || out.route.legs.length === 0) continue;
      const byId = new Map(world.opportunities.map((o) => [o.id as string, o]));
      const last = out.route.legs[out.route.legs.length - 1];
      const lastOpp = byId.get(last.opportunityId as string);
      expect(lastOpp, `micro-world ${i}: route cites an opportunity not in the input`)
        .toBeDefined();
      if (!lastOpp) continue;
      const ret = quoteTransfer(
        last.city, world.homeCity, last.holderId, HOME, world.insuredValueCents,
      );
      const doneSlot = last.endSlot + lastOpp.processingSlots + ret.slots
        + world.finishTurnaroundDays * 2;
      expect(out.route.completionDay, `micro-world ${i}`).toBe(dayOfSlot(doneSlot));
      expect(out.route.completionDay, `micro-world ${i}`)
        .toBeLessThanOrEqual(world.deadlineDay);
    }
  });

  it('rejects a route that would finish one day past the deadline', () => {
    // The deadline binds on completion, not on the last signature: a plan whose
    // last signature lands on time but whose finishing runs over is not a plan.
    const a = makeSigner('a');
    const day = ASOF + 10;
    const opp = makeOpportunity('only', {
      eventId: eventId('o'), city: 'Austin',
      startSlot: slotOf(day, AM), endSlot: slotOf(day, AM) + 1,
      offers: [offer(a.id, cents(100))],
    });
    const build = (deadlineDay: EpochDay, finishTurnaroundDays: number) => makeInput({
      signers: [a], targets: [a.id], opportunities: [opp], deadlineDay, finishTurnaroundDays,
    });
    // Signature ends at slot 2*day+1, no transit (same city as home), then
    // 3 days of finishing = 6 slots, so the object is done at slot 2*day+7 --
    // which only clears a deadline slot of 2*(day+4). The deadline is compared
    // in SLOTS, so a day-granularity reading of it is off by one here.
    expect(solve(build(day + 4, 3), 'COST').kind).toBe('SOLVED');
    expect(solve(build(day + 3, 3), 'COST').kind).toBe('NO_ROUTE');
    expect(referenceSolve(build(day + 4, 3)).fullCostCents).not.toBeNull();
    expect(referenceSolve(build(day + 3, 3)).fullCostCents).toBeNull();
    const ok = solve(build(day + 4, 3), 'COST');
    expect(ok.kind === 'SOLVED' && ok.route.completionDay).toBe(day + 3);
  });
});

/* =================================================================== (f) */

describe('no all-skip traversal', () => {
  /**
   * Entering an opportunity and taking nothing has to be forbidden, not merely
   * unattractive. If it were allowed, `lastIdx` would stop meaning "the last
   * opportunity that changed the mask" and the object could be charged the
   * six-week processing tail of a send-in at which nothing was collected.
   */
  it('obtains at least one signature on every leg of every returned route', () => {
    for (let i = 0; i < MICRO_WORLDS; i++) {
      const out = solve(microWorld(MICRO_SEED, i), 'COST');
      const routes = out.kind === 'SOLVED'
        ? [out.route]
        : (out.bestPartial ? [out.bestPartial] : []);
      for (const route of routes) {
        for (const leg of route.legs) {
          expect(leg.signerIds.length, `micro-world ${i} leg ${leg.opportunityId}`)
            .toBeGreaterThan(0);
        }
      }
    }
  });
});

/* =================================================================== (g) */

describe('event hazard', () => {
  /**
   * A multi-day convention expands into one opportunity per day, all sharing an
   * eventId. The hazard being modelled is the convention being cancelled -- one
   * correlated shock, not one per day attended. Charging it per opportunity
   * would make a two-day convention look almost twice as risky as a one-day one
   * for no reason, and would bias every plan away from multi-day events.
   */
  it('charges an event-level hazard once across two days of the same convention', () => {
    const a = makeSigner('a');
    const b = makeSigner('b');
    const day = ASOF + 10;
    const evt = eventId('bigcon');
    const HAZ = 41_000;
    const d0 = makeOpportunity('conday0', {
      eventId: evt, channelId: CH_CON.id, city: 'Austin', eventHazardPpm: HAZ,
      startSlot: slotOf(day, AM), endSlot: slotOf(day, AM) + 1,
      offers: [offer(a.id, cents(50))],
    });
    const d1 = makeOpportunity('conday1', {
      eventId: evt, channelId: CH_CON.id, city: 'Austin', eventHazardPpm: HAZ,
      startSlot: slotOf(day + 1, AM), endSlot: slotOf(day + 1, AM) + 1,
      offers: [offer(b.id, cents(50))],
    });

    const out = solve(makeInput({
      signers: [a, b], opportunities: canonical([d0, d1]),
    }), 'COST');

    expect(out.kind).toBe('SOLVED');
    if (out.kind !== 'SOLVED') return;
    expect(out.route.legs).toHaveLength(2);
    expect(out.route.legs.map((l) => l.eventHazardPpm)).toEqual([HAZ, 0]);
    const totalEventHazard = out.route.legs.reduce((t, l) => t + l.eventHazardPpm, 0);
    expect(totalEventHazard).toBe(HAZ);
  });

  it('charges it again for a genuinely different event', () => {
    const a = makeSigner('a');
    const b = makeSigner('b');
    const HAZ = 41_000;
    const one = makeOpportunity('one', {
      eventId: eventId('con-one'), channelId: CH_CON.id, city: 'Austin', eventHazardPpm: HAZ,
      startSlot: slotOf(ASOF + 10, AM), endSlot: slotOf(ASOF + 10, AM) + 1,
      offers: [offer(a.id, cents(50))],
    });
    const two = makeOpportunity('two', {
      eventId: eventId('con-two'), channelId: CH_CON.id, city: 'Austin', eventHazardPpm: HAZ,
      startSlot: slotOf(ASOF + 11, AM), endSlot: slotOf(ASOF + 11, AM) + 1,
      offers: [offer(b.id, cents(50))],
    });
    const out = solve(makeInput({
      signers: [a, b], opportunities: canonical([one, two]),
    }), 'COST');
    expect(out.kind).toBe('SOLVED');
    if (out.kind !== 'SOLVED') return;
    expect(out.route.legs.map((l) => l.eventHazardPpm)).toEqual([HAZ, HAZ]);
  });
});

/* =================================================================== (h) */

describe('exclusivity is a feasibility constraint, not a price', () => {
  it('never obtains an EXCLUSIVE_ONLY signer through another channel', () => {
    // The illegal option is made 700x cheaper on purpose. A solver that treats
    // exclusivity as a penalty rather than a hard constraint takes it.
    const exclusiveTo: ChannelId = CH_CON.id;
    const a = makeSigner('a', { status: 'EXCLUSIVE_ONLY', exclusiveTo });
    const cheapWrongChannel = makeOpportunity('cheap', {
      eventId: eventId('p'), channelId: CH_PRIV.id, city: 'Austin',
      startSlot: slotOf(ASOF + 5, PM), endSlot: slotOf(ASOF + 5, PM) + 1,
      offers: [offer(a.id, cents(1))],
    });
    const dearRightChannel = makeOpportunity('dear', {
      eventId: eventId('c'), channelId: CH_CON.id, city: 'Austin',
      startSlot: slotOf(ASOF + 6, AM), endSlot: slotOf(ASOF + 6, AM) + 1,
      offers: [offer(a.id, cents(700))],
    });

    expect(isLegal(a, cheapWrongChannel, CH_PRIV, 'ONE_SHEET_POSTER')).toBe(false);
    expect(isLegal(a, dearRightChannel, CH_CON, 'ONE_SHEET_POSTER')).toBe(true);

    const out = solve(makeInput({
      signers: [a], targets: [a.id],
      opportunities: canonical([cheapWrongChannel, dearRightChannel]),
    }), 'COST');

    expect(out.kind).toBe('SOLVED');
    if (out.kind !== 'SOLVED') return;
    expect(out.route.legs).toHaveLength(1);
    expect(out.route.legs[0].opportunityId).toBe(opportunityId('dear'));
    // And the wrong channel appears nowhere, at any cost.
    for (const leg of out.route.legs) {
      expect(leg.opportunityId).not.toBe(opportunityId('cheap'));
    }
  });

  it('reports no full route when two exclusives lock to channels whose only windows overlap', () => {
    // This is the structural-infeasibility case the contract calls out: neither
    // signer is unavailable, and neither is expensive. The item simply cannot be
    // in two vendors' queues at once.
    const chA: Channel = { ...CH_MAIL, id: channelId('exA'), name: 'Vendor A' };
    const chB: Channel = { ...CH_MAIL, id: channelId('exB'), name: 'Vendor B' };
    const a = makeSigner('a', { status: 'EXCLUSIVE_ONLY', exclusiveTo: chA.id });
    const b = makeSigner('b', { status: 'EXCLUSIVE_ONLY', exclusiveTo: chB.id });
    const windowA = makeOpportunity('winA', {
      eventId: eventId('wa'), channelId: chA.id, city: 'Austin', processingSlots: 0,
      startSlot: slotOf(ASOF + 5, AM), endSlot: slotOf(ASOF + 25, AM),
      offers: [offer(a.id, cents(50))],
    });
    const windowB = makeOpportunity('winB', {
      eventId: eventId('wb'), channelId: chB.id, city: 'Austin', processingSlots: 0,
      startSlot: slotOf(ASOF + 10, AM), endSlot: slotOf(ASOF + 30, AM),
      offers: [offer(b.id, cents(50))],
    });
    const input = makeInput({
      signers: [a, b], channels: [...CHANNELS, chA, chB],
      opportunities: canonical([windowA, windowB]),
    });

    const out = solve(input, 'COST');
    expect(out.kind).toBe('NO_ROUTE');
    expect(referenceSolve(input).fullCostCents).toBeNull();
    // The partial is still useful: one of the two is obtainable.
    if (out.kind === 'NO_ROUTE' && out.bestPartial) {
      expect(out.bestPartial.legs).toHaveLength(1);
    }
  });

  it('respects PRIVATE_ONLY and declined formats the same way', () => {
    const a = makeSigner('a', { status: 'PRIVATE_ONLY' });
    const conventionOnly = makeOpportunity('con', {
      eventId: eventId('c'), channelId: CH_CON.id, city: 'Austin',
      startSlot: slotOf(ASOF + 5, AM), endSlot: slotOf(ASOF + 5, AM) + 1,
      offers: [offer(a.id, cents(10))],
    });
    expect(solve(makeInput({
      signers: [a], targets: [a.id], opportunities: [conventionOnly],
    }), 'COST').kind).toBe('NO_ROUTE');

    const picky = makeSigner('b', { declinesFormats: ['ONE_SHEET_POSTER'] });
    const anyChannel = makeOpportunity('any', {
      eventId: eventId('x'), channelId: CH_CON.id, city: 'Austin',
      startSlot: slotOf(ASOF + 5, AM), endSlot: slotOf(ASOF + 5, AM) + 1,
      offers: [offer(picky.id, cents(10))],
    });
    expect(solve(makeInput({
      signers: [picky], targets: [picky.id], opportunities: [anyChannel],
      format: 'ONE_SHEET_POSTER',
    }), 'COST').kind).toBe('NO_ROUTE');
    expect(solve(makeInput({
      signers: [picky], targets: [picky.id], opportunities: [anyChannel],
      format: 'PHOTO_8X10',
    }), 'COST').kind).toBe('SOLVED');
  });
});

/* =================================================================== (i) */

describe('holder guarantee', () => {
  /**
   * `logistics.ts` states this as a contract invariant, and it is the one whose
   * violation produces the worst possible output: a confident "this item cannot
   * be completed" for an item that can be completed, caused entirely by nobody
   * having a runner on that route. HOME and COURIER are candidates for every
   * gap, unconditionally.
   */
  it('offers HOME and COURIER for a city pair no runner covers', () => {
    const stranger = makeRunner('nowhere', { circuit: ['Chicago'] });
    const candidates = holderCandidates([stranger], 'Austin', 'Denver');
    expect(candidates).toContain(HOME);
    expect(candidates).toContain(COURIER);
    expect(candidates).not.toContain(stranger.id);
  });

  it('still finds a route when no runner circuit covers the trip', () => {
    const a = makeSigner('a');
    const faraway = makeOpportunity('far', {
      eventId: eventId('far'), channelId: CH_CON.id, city: 'Denver',
      startSlot: slotOf(ASOF + 12, AM), endSlot: slotOf(ASOF + 12, AM) + 1,
      offers: [offer(a.id, cents(100))],
    });
    const input = makeInput({
      signers: [a], targets: [a.id], homeCity: 'Austin',
      runners: [makeRunner('nowhere', { circuit: ['Chicago'] })],
      opportunities: [faraway],
    });
    const out = solve(input, 'COST');
    expect(out.kind).toBe('SOLVED');
    if (out.kind !== 'SOLVED') return;
    expect([HOME, COURIER]).toContain(out.route.legs[0].holderId);
    expect(out.route.costCents).toBe(referenceSolve(input).fullCostCents);
  });

  it('is equally feasible with no runners at all', () => {
    const a = makeSigner('a');
    const faraway = makeOpportunity('far', {
      eventId: eventId('far'), channelId: CH_CON.id, city: 'Denver',
      startSlot: slotOf(ASOF + 12, AM), endSlot: slotOf(ASOF + 12, AM) + 1,
      offers: [offer(a.id, cents(100))],
    });
    expect(solve(makeInput({
      signers: [a], targets: [a.id], runners: [], opportunities: [faraway],
    }), 'COST').kind).toBe('SOLVED');
  });
});

/* =================================================================== (j) */

describe('closed windows', () => {
  /**
   * RETIRED and DECEASED are not expensive, they are over. A route that quotes
   * a fee for a dead signer is the single most embarrassing output this product
   * could produce, and the enum makes it a one-character mistake to allow.
   */
  for (const status of ['RETIRED', 'DECEASED'] as const) {
    it(`never obtains a ${status} signer, even when offered at a live opportunity`, () => {
      const alive = makeSigner('a');
      const closed = makeSigner('z', { status, windowClosedOn: ASOF - 5 });
      const opp = makeOpportunity('any', {
        eventId: eventId('any'), channelId: CH_CON.id, city: 'Austin',
        startSlot: slotOf(ASOF + 3, AM), endSlot: slotOf(ASOF + 3, AM) + 1,
        offers: [offer(alive.id, cents(50)), offer(closed.id, cents(50))],
      });
      const input = makeInput({
        signers: [alive, closed], targets: [alive.id, closed.id], opportunities: [opp],
      });

      expect(isLegal(closed, opp, CH_CON, 'ONE_SHEET_POSTER')).toBe(false);

      const out = solve(input, 'COST');
      expect(out.kind).toBe('NO_ROUTE');
      expect(referenceSolve(input).fullCostCents).toBeNull();
      if (out.kind !== 'NO_ROUTE') return;
      expect(out.bestPartial).not.toBeNull();
      const partial = out.bestPartial as SolvedRoute;
      expect(partial.obtained).toEqual([alive.id]);
      for (const leg of partial.legs) {
        expect(leg.signerIds).not.toContain(closed.id);
      }
    });
  }

  it('never lets a closed signer appear in any leg of any micro-world route', () => {
    for (let i = 0; i < MICRO_WORLDS; i++) {
      const world = microWorld(MICRO_SEED, i);
      const closed = new Set(
        world.signers
          .filter((s) => s.status === 'RETIRED' || s.status === 'DECEASED')
          .map((s) => s.id as string),
      );
      if (closed.size === 0) continue;
      const out = solve(world, 'COST');
      const routes = out.kind === 'SOLVED'
        ? [out.route]
        : (out.bestPartial ? [out.bestPartial] : []);
      for (const route of routes) {
        for (const leg of route.legs) {
          for (const id of leg.signerIds) {
            expect(closed.has(id as string), `micro-world ${i}`).toBe(false);
          }
        }
      }
    }
  });
});
