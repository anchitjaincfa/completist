/**
 * VERIFICATION SUITE FOR THE EXPANSION PASS.
 *
 * `expand()` is the reason the solver is a shortest path in a DAG rather than a
 * tour problem: it turns flexible windows into FIXED half-open intervals, which
 * is what makes any two overlapping opportunities mutually infeasible and the
 * visit order forced. Every property asserted here is load-bearing for that
 * argument, and two of them (the slot split, the asOf filters) exist because the
 * doc comments say the obvious alternative was tried and produced a real bug.
 */

import { describe, it, expect } from 'vitest';

import { expand } from './expand';
import { cents } from '../core/money';
import { slotOf, AM, PM, type EpochDay } from '../core/time';
import { channelId, eventId, signerId } from '../core/ids';
import { rngFor, shuffled } from '../core/rng';
import type { Channel, SigningWindow } from '../domain/types';

const ASOF: EpochDay = 20_000;
const HORIZON = 420;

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

const OFFERS = [{
  signerId: signerId('a'), feeCents: cents(100), formatSurchargeCents: 0,
}];

function window(id: string, over: Partial<SigningWindow> = {}): SigningWindow {
  return {
    id: eventId(id), channelId: CH_CON.id, city: 'Austin',
    openDay: ASOF + 5, closeDay: ASOF + 7, flexible: false, processingDays: 0,
    admissionCents: 0, offers: OFFERS, eventHazardPpm: 1_000,
    knownAsOf: ASOF - 30, cancelledAsOf: null,
    ...over,
  };
}

const run = (windows: readonly SigningWindow[], asOf: EpochDay = ASOF) =>
  expand({ windows, channels: CHANNELS, asOf, horizonDays: HORIZON });

/* -------------------------------------------------------------- granularity */

describe('granularity', () => {
  it('expands a convention window to one opportunity per day', () => {
    const opps = run([window('con', { openDay: ASOF + 5, closeDay: ASOF + 7 })]);
    expect(opps).toHaveLength(3);
    expect(opps.map((o) => o.startSlot)).toEqual([
      slotOf(ASOF + 5, AM), slotOf(ASOF + 6, AM), slotOf(ASOF + 7, AM),
    ]);
    // Each day occupies exactly one half-day slot, half-open.
    for (const o of opps) expect(o.endSlot - o.startSlot).toBe(1);
    // Every instance carries the parent event's identity, which is what lets the
    // solver charge the cancellation hazard once for the whole convention.
    for (const o of opps) expect(o.eventId).toBe(eventId('con'));
  });

  it('expands a mail-in window at week granularity, occupied for the full turnaround', () => {
    const opps = run([window('m', {
      channelId: CH_MAIL.id, flexible: true,
      openDay: ASOF + 5, closeDay: ASOF + 25, processingDays: 10,
    })]);
    // openDay, +7, +14 -- +21 is past closeDay.
    expect(opps).toHaveLength(3);
    expect(opps.map((o) => o.startSlot)).toEqual([
      slotOf(ASOF + 5, AM), slotOf(ASOF + 12, AM), slotOf(ASOF + 19, AM),
    ]);
    // THE property the whole fixed-interval design rests on: the object is
    // unavailable for the entire turnaround, not just the day it was posted.
    for (const o of opps) {
      expect(o.endSlot - o.startSlot).toBe(10 * 2);
      // ...and the turnaround is inside the interval, so it must not ALSO be
      // charged as a processing tail after it. Double-counting it would push
      // every send-in plan ten days later than it really is.
      expect(o.processingSlots).toBe(0);
    }
  });

  it('keeps the processing tail outside the interval for fixed windows', () => {
    const opps = run([window('con', {
      openDay: ASOF + 5, closeDay: ASOF + 5, processingDays: 4,
    })]);
    expect(opps).toHaveLength(1);
    expect(opps[0].endSlot - opps[0].startSlot).toBe(1);
    expect(opps[0].processingSlots).toBe(4 * 2);
  });
});

/* ------------------------------------------------------------------ asOf */

describe('as-of filtering', () => {
  /**
   * Both filters exist for Case Replay: passing a past `asOf` must reconstruct
   * the world as it was believed to be then. A since-cancelled convention has to
   * REAPPEAR in the plan-as-of-then, and an event nobody had announced yet must
   * not leak backwards into it.
   */
  it('drops a window cancelled on or before asOf', () => {
    expect(run([window('c', { cancelledAsOf: ASOF })])).toHaveLength(0);
    expect(run([window('c', { cancelledAsOf: ASOF - 1 })])).toHaveLength(0);
  });

  it('keeps a window whose cancellation is still in the future of asOf', () => {
    // Replaying a past day must show the convention that was still on then.
    expect(run([window('c', { cancelledAsOf: ASOF + 1 })])).toHaveLength(3);
  });

  it('drops a window not yet known at asOf, and keeps one known exactly then', () => {
    expect(run([window('u', { knownAsOf: ASOF + 1 })])).toHaveLength(0);
    expect(run([window('u', { knownAsOf: ASOF })])).toHaveLength(3);
  });

  it('drops days that have already passed and windows beyond the horizon', () => {
    // A window straddling asOf keeps only its remaining days.
    const straddling = run([window('s', { openDay: ASOF - 2, closeDay: ASOF + 2 })]);
    expect(straddling.map((o) => o.startSlot)).toEqual([
      slotOf(ASOF, AM), slotOf(ASOF + 1, AM), slotOf(ASOF + 2, AM),
    ]);
    // Entirely past, and entirely beyond the horizon.
    expect(run([window('p', { openDay: ASOF - 9, closeDay: ASOF - 1 })])).toHaveLength(0);
    expect(run([window('f', {
      openDay: ASOF + HORIZON + 1, closeDay: ASOF + HORIZON + 2,
    })])).toHaveLength(0);
  });
});

/* ----------------------------------------------------------------- order */

describe('output order', () => {
  const many: readonly SigningWindow[] = [
    window('w1'),
    window('w2', { openDay: ASOF + 1, closeDay: ASOF + 2 }),
    window('w3', { channelId: CH_PRIV.id, openDay: ASOF + 5, closeDay: ASOF + 5 }),
    window('w4', {
      channelId: CH_MAIL.id, flexible: true,
      openDay: ASOF + 3, closeDay: ASOF + 17, processingDays: 6,
    }),
  ];

  it('is totally ordered by (startSlot, endSlot, id)', () => {
    const opps = run(many);
    expect(opps.length).toBeGreaterThan(4);
    for (let i = 1; i < opps.length; i++) {
      const a = opps[i - 1];
      const b = opps[i];
      const ordered =
        a.startSlot < b.startSlot ||
        (a.startSlot === b.startSlot && a.endSlot < b.endSlot) ||
        (a.startSlot === b.startSlot && a.endSlot === b.endSlot &&
          (a.id as string) < (b.id as string));
      expect(ordered, `${a.id} must precede ${b.id}`).toBe(true);
    }
  });

  it('is byte-identical under permutation of the input windows', () => {
    // The solver consumes this array positionally, so any input-order leak here
    // becomes a different plan for the same world.
    const expected = JSON.stringify(run(many));
    for (let p = 0; p < 8; p++) {
      const permuted = shuffled(rngFor(20_260_905, `expand:${p}`), many);
      expect(JSON.stringify(run(permuted)), `permutation ${p}`).toBe(expected);
    }
  });
});

/* ------------------------------------------------------------------ slots */

describe('half-day slots', () => {
  /**
   * This is the reason `Slot` exists at all. At day granularity a convention
   * day and a same-day private signing both have start === end === D, the
   * feasibility predicate reduces to `D >= D`, and the object attends both at
   * once -- teleporting between cities if same-city transit rounds to zero.
   */
  const day = ASOF + 5;

  it('makes a convention morning and a same-day private signing compatible', () => {
    const opps = run([
      window('cc', { openDay: day, closeDay: day }),
      window('pp', { channelId: CH_PRIV.id, openDay: day, closeDay: day }),
    ]);
    expect(opps).toHaveLength(2);
    const [morning, afternoon] = opps;
    expect(morning.startSlot).toBe(slotOf(day, AM));
    expect(afternoon.startSlot).toBe(slotOf(day, PM));
    // Same city, so transit is 0 and no processing tail: the predicate
    // startSlot(j) >= endSlot(i) + processing(i) + transit is satisfied.
    expect(afternoon.startSlot).toBeGreaterThanOrEqual(
      morning.endSlot + morning.processingSlots,
    );
  });

  it('makes two convention days on the same day mutually infeasible', () => {
    const opps = run([
      window('c1', { openDay: day, closeDay: day }),
      window('c2', { openDay: day, closeDay: day }),
    ]);
    expect(opps).toHaveLength(2);
    const [first, second] = opps;
    expect(first.startSlot).toBe(second.startSlot);
    expect(first.endSlot).toBe(second.endSlot);
    // Neither ordering satisfies the predicate -- they are mutual exclusions,
    // not a permutation the solver has to search.
    expect(second.startSlot >= first.endSlot).toBe(false);
    expect(first.startSlot >= second.endSlot).toBe(false);
  });
});

/* ------------------------------------------------------------------ misc */

describe('robustness', () => {
  it('drops a window whose channel is unknown rather than throwing', () => {
    // A dead route in a demo is worse than a silently missing opportunity, and
    // an overlay can name a channel this build does not have.
    expect(run([window('ghost', { channelId: channelId('does-not-exist') })]))
      .toHaveLength(0);
  });

  it('returns nothing for an empty window list', () => {
    expect(run([])).toHaveLength(0);
  });
});
