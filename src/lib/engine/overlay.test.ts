/**
 * VERIFICATION SUITE FOR SANDBOX OVERLAYS.
 *
 * The scenario lives entirely in the URL, so the codec is a public interface
 * with no server-side validation behind it and no way to migrate a link someone
 * already shared. Three properties follow from that and all three are asserted
 * here: it must round-trip exactly, it must never throw on input a stranger
 * typed, and the ids it derives must depend on CONTENT rather than position.
 */

import { describe, it, expect } from 'vitest';

import {
  encodeScenario, decodeScenario, EMPTY_SCENARIO, sandboxEventId,
  applyWorldOps, applyCaseParams, scenarioSchema,
  type Scenario, type WorldOp,
} from './overlay';
import { cents } from '../core/money';
import { channelId, eventId, signerId } from '../core/ids';
import type { EpochDay } from '../core/time';
import type { Channel, Signer, SigningWindow, World } from '../domain/types';

const ASOF: EpochDay = 20_000;

const CH_CON: Channel = {
  id: channelId('con'), name: 'Convention floor', kind: 'CONVENTION',
  authTier: 'WITNESSED', custodyHazardPpm: 500, blurb: '',
};

function makeSigner(key: string): Signer {
  return {
    id: signerId(key), name: key.toUpperCase(), tier: 'PRINCIPAL', status: 'ACTIVE',
    windowClosedOn: null, exclusiveTo: null, typicalFeeCents: cents(200),
    refusalHazardPpm: 20_000, declinesFormats: [], refusesPersonalisation: false,
    standaloneValueCents: cents(1_000), notes: '',
  };
}

function makeWindow(id: string, openDay: EpochDay): SigningWindow {
  return {
    id: eventId(id), channelId: CH_CON.id, city: 'Austin',
    openDay, closeDay: openDay + 1, flexible: false, processingDays: 0,
    admissionCents: 0,
    offers: [{ signerId: signerId('a'), feeCents: cents(100), formatSurchargeCents: 0 }],
    eventHazardPpm: 1_000, knownAsOf: ASOF - 30, cancelledAsOf: null,
  };
}

const SGN_A = makeSigner('a');
const SGN_B = makeSigner('b');
const PAST = makeWindow('past', ASOF - 10);
const FUTURE = makeWindow('future', ASOF + 10);

const WORLD: World = {
  version: 'test', seed: 1, now: ASOF,
  signers: [SGN_A, SGN_B], properties: [], sets: [], channels: [CH_CON],
  events: [], windows: [PAST, FUTURE], runners: [], comps: [], listings: [],
  items: [], cases: [],
};

/* ----------------------------------------------------------------- codec */

describe('scenario codec', () => {
  const scenario: Scenario = {
    v: 'v1',
    world: [
      { op: 'CANCEL_EVENT', eventId: 'evt_future' },
      { op: 'SET_SIGNER_STATUS', signerId: 'sgn_a', status: 'RETIRED' },
      { op: 'SET_FEE', eventId: 'evt_future', signerId: 'sgn_a', feeCents: 12_345 },
      {
        op: 'ADD_EVENT', city: 'Boston', channelId: 'chn_con',
        openDay: ASOF + 30, closeDay: ASOF + 31,
        signerIds: ['sgn_b', 'sgn_a'], feeCents: 9_900,
      },
    ],
    params: [
      { op: 'SET_DEADLINE', day: ASOF + 60 },
      { op: 'SET_BUDGET', cents: 500_000 },
    ],
  };

  it('round-trips a scenario exactly', () => {
    // Shared links outlive deploys. Anything the encoder writes that the decoder
    // silently drops is a scenario that renders differently for the person who
    // sent it and the person who opened it.
    expect(decodeScenario(encodeScenario(scenario))).toEqual(scenario);
  });

  it('round-trips one op at a time, preserving order', () => {
    for (const op of scenario.world) {
      const single: Scenario = { v: 'v1', world: [op], params: [] };
      expect(decodeScenario(encodeScenario(single))).toEqual(single);
    }
    const reversed: Scenario = {
      ...scenario, world: [...scenario.world].reverse(),
    };
    expect(decodeScenario(encodeScenario(reversed)).world)
      .toEqual([...scenario.world].reverse());
  });

  it('produces a URL-safe payload with no padding', () => {
    const encoded = encodeScenario(scenario);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  /**
   * A dead route in a demo is strictly worse than an ignored query param. Every
   * one of these is something a real link can degrade into: truncated by a chat
   * client, mangled by an email rewriter, hand-edited, or produced by an older
   * build whose op union has since changed.
   */
  it.each([
    ['empty string', ''],
    ['not base64 at all', '!!!! not base64 !!!!'],
    ['truncated base64', 'eyJ'],
    ['valid base64, not JSON', Buffer.from('not json', 'utf8').toString('base64url')],
    ['valid JSON, wrong shape', Buffer.from('{"nope":1}', 'utf8').toString('base64url')],
    ['valid JSON, unknown op', Buffer.from(
      JSON.stringify({ v: 'v1', world: [{ op: 'DELETE_EVERYTHING' }], params: [] }),
      'utf8',
    ).toString('base64url')],
    ['op list over the cap', Buffer.from(
      JSON.stringify({
        v: 'v1',
        world: Array.from({ length: 40 }, () => ({ op: 'CANCEL_EVENT', eventId: 'x' })),
        params: [],
      }),
      'utf8',
    ).toString('base64url')],
    ['long junk', 'a'.repeat(2_000)],
  ])('yields the empty scenario and never throws for %s', (_label, raw) => {
    let result: Scenario | undefined;
    expect(() => { result = decodeScenario(raw); }).not.toThrow();
    expect(result).toEqual(EMPTY_SCENARIO);
  });

  it('treats a missing param as an empty scenario', () => {
    expect(decodeScenario(undefined)).toEqual(EMPTY_SCENARIO);
    expect(decodeScenario(null)).toEqual(EMPTY_SCENARIO);
  });

  it('rejects an out-of-range fee at the schema boundary', () => {
    // The cap is what stops a link claiming a $9,000,000 signing fee and making
    // every downstream money format look broken.
    expect(scenarioSchema.safeParse({
      v: 'v1',
      world: [{ op: 'SET_FEE', eventId: 'e', signerId: 's', feeCents: 99_999_999 }],
      params: [],
    }).success).toBe(false);
  });
});

/* --------------------------------------------------------- past rejection */

describe('an overlay may patch the future only', () => {
  /**
   * A shared link must not be able to rewrite settled history -- the ledger's
   * entire value is provenance integrity. Note this rule deliberately does NOT
   * extend to case PARAMETERS: Case Replay's whole premise is "what if the
   * deadline had been last month", which is asserted separately below.
   */
  const pastOps: readonly WorldOp[] = [
    { op: 'CANCEL_EVENT', eventId: 'evt_past' },
    { op: 'SET_FEE', eventId: 'evt_past', signerId: 'sgn_a', feeCents: 1 },
    {
      op: 'ADD_EVENT', city: 'Boston', channelId: 'chn_con',
      openDay: ASOF - 1, closeDay: ASOF, signerIds: ['sgn_a'], feeCents: 100,
    },
  ];

  it('reports each past-dated op as stale rather than applying it', () => {
    const result = applyWorldOps(WORLD, pastOps, ASOF);
    expect(result.staleOps).toHaveLength(3);
    // Surfaced, not silently dropped: the user has to be told their link no
    // longer means what it meant.
    for (const message of result.staleOps) expect(message.length).toBeGreaterThan(0);
  });

  it('leaves the past window byte-identical', () => {
    const result = applyWorldOps(WORLD, pastOps, ASOF);
    const past = result.windows.find((w) => (w.id as string) === 'evt_past');
    expect(past).toEqual(PAST);
    expect(past?.cancelledAsOf).toBeNull();
    expect(past?.offers[0].feeCents).toBe(cents(100));
  });

  it('adds no sandbox window for a past-dated ADD_EVENT', () => {
    const result = applyWorldOps(WORLD, pastOps, ASOF);
    expect(result.windows.map((w) => w.id as string)).toEqual(['evt_future', 'evt_past']);
  });

  it('still applies the same ops when they are dated in the future', () => {
    const result = applyWorldOps(
      WORLD, [{ op: 'CANCEL_EVENT', eventId: 'evt_future' }], ASOF,
    );
    expect(result.staleOps).toHaveLength(0);
    expect(result.windows.find((w) => (w.id as string) === 'evt_future')?.cancelledAsOf)
      .toBe(ASOF);
  });

  it('reports an op naming an entity this build no longer has', () => {
    const result = applyWorldOps(WORLD, [
      { op: 'CANCEL_EVENT', eventId: 'evt_gone' },
      { op: 'SET_SIGNER_STATUS', signerId: 'sgn_gone', status: 'RETIRED' },
    ], ASOF);
    expect(result.staleOps).toHaveLength(2);
  });

  it('does NOT apply the past rule to case parameters', () => {
    // "What if the deadline had been last month" is the feature, not a bug.
    expect(applyCaseParams(
      { deadlineDay: ASOF + 40, budgetCents: cents(1_000) },
      [{ op: 'SET_DEADLINE', day: ASOF - 30 }, { op: 'SET_BUDGET', cents: 1 }],
    )).toEqual({ deadlineDay: ASOF - 30, budgetCents: 1 });
  });
});

/* -------------------------------------------------------- content-derived */

describe('sandbox ids are derived from content', () => {
  /**
   * An index-derived id changes when ops are reordered, which changes the cache
   * key and breaks any later op referencing the added event -- a shared link
   * that renders one thing today and another after an unrelated edit.
   */
  const add: Extract<WorldOp, { op: 'ADD_EVENT' }> = {
    op: 'ADD_EVENT', city: 'Boston', channelId: 'chn_con',
    openDay: ASOF + 5, closeDay: ASOF + 6,
    signerIds: ['sgn_b', 'sgn_a'], feeCents: 400,
  };
  const otherOp: WorldOp = { op: 'SET_SIGNER_STATUS', signerId: 'sgn_b', status: 'RETIRED' };

  it('is stable when the signer list inside the op is reordered', () => {
    expect(sandboxEventId({ ...add, signerIds: ['sgn_a', 'sgn_b'] }))
      .toBe(sandboxEventId(add));
  });

  it('is stable when the op list around it is reordered', () => {
    const forwards = applyWorldOps(WORLD, [add, otherOp], ASOF);
    const backwards = applyWorldOps(WORLD, [otherOp, add], ASOF);
    expect(forwards.windows.map((w) => w.id as string))
      .toEqual(backwards.windows.map((w) => w.id as string));
    expect(forwards.windows.map((w) => w.id as string)).toContain(sandboxEventId(add));
  });

  it('changes when any field of the content changes', () => {
    const base = sandboxEventId(add);
    const variants: Array<Extract<WorldOp, { op: 'ADD_EVENT' }>> = [
      { ...add, city: 'Chicago' },
      { ...add, channelId: 'chn_priv' },
      { ...add, openDay: add.openDay + 1 },
      { ...add, closeDay: add.closeDay + 1 },
      { ...add, signerIds: ['sgn_a'] },
      { ...add, feeCents: add.feeCents + 1 },
    ];
    for (const variant of variants) {
      expect(sandboxEventId(variant), JSON.stringify(variant)).not.toBe(base);
    }
    expect(new Set(variants.map(sandboxEventId)).size).toBe(variants.length);
  });

  it('produces an id that is not integer-like', () => {
    // Object.keys hoists integer-like keys, which silently reorders any map
    // keyed by id and breaks output determinism.
    const id = sandboxEventId(add);
    expect(id.startsWith('evt_sbx_')).toBe(true);
    expect(/^[0-9]+$/.test(id.slice('evt_sbx_'.length))).toBe(false);
  });

  it('drops an added event that names no signer this build knows', () => {
    const result = applyWorldOps(WORLD, [{ ...add, signerIds: ['sgn_ghost'] }], ASOF);
    expect(result.staleOps).toHaveLength(1);
    expect(result.windows).toHaveLength(2);
  });

  it('never returns an unsorted roster, whatever order the ops arrived in', () => {
    const result = applyWorldOps(WORLD, [add, otherOp], ASOF);
    const ids = result.windows.map((w) => w.id as string);
    expect(ids).toEqual([...ids].sort());
    const signerIds = result.signers.map((s) => s.id as string);
    expect(signerIds).toEqual([...signerIds].sort());
  });
});
