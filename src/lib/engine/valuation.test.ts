/**
 * Valuation tests.
 *
 * Fixtures are built locally and deliberately small. Nothing here imports from
 * src/lib/world/**: a golden fixture pinned against the shared world would go
 * red every time someone re-tunes a signer's standalone value, and the
 * properties under test are properties of the ARITHMETIC, not of the world.
 */

import { describe, expect, it } from 'vitest';
import { applyBps, cents, softCeiling, type Cents } from '../core/money';
import { compId, itemId, propertyId, setId, signerId } from '../core/ids';
import type {
  AuthTier, Comp, Item, RecognizedSet, SignatureCell, SignaturePresence, Signer,
} from '../domain/types';
import { confidenceBand, marginalValueOfAdding, standaloneValueMap, valueItem } from './valuation';

/* --------------------------------------------------------------- fixtures */

const PROPERTY = propertyId('nightfall');

function signer(key: string, standaloneDollars: number): Signer {
  return {
    id: signerId(key),
    name: `Signer ${key.toUpperCase()}`,
    tier: 'SUPPORTING',
    status: 'ACTIVE',
    windowClosedOn: null,
    exclusiveTo: null,
    typicalFeeCents: cents(150),
    refusalHazardPpm: 20_000,
    declinesFormats: [],
    refusesPersonalisation: false,
    standaloneValueCents: cents(standaloneDollars),
    notes: '',
  };
}

/** Deliberately non-monotonic in id order, so a rank bug cannot hide. */
const SIGNERS: readonly Signer[] = [
  signer('a', 900),
  signer('b', 700),
  signer('c', 500),
  signer('d', 400),
  signer('e', 300),
  signer('f', 200),
];

const SET: RecognizedSet = {
  id: setId('core5'),
  propertyId: PROPERTY,
  name: 'The Core Five',
  members: ['a', 'b', 'c', 'd', 'e'].map(signerId),
  closurePremiumCents: cents(1200),
  blurb: '',
};

/**
 * A second, wider set used for the at-ceiling fixtures. Without it, adding the
 * fifth signature would CLOSE the five-member set and the closure premium would
 * swamp the very effect under test.
 */
const WIDE_SET: RecognizedSet = {
  ...SET,
  id: setId('core6'),
  name: 'The Core Six',
  members: [...SET.members, signerId('f')],
};

function cell(
  key: string,
  presence: SignaturePresence,
  authTier: AuthTier | null = 'WITNESSED',
  quality: number | null = 8,
): SignatureCell {
  return {
    signerId: signerId(key),
    presence,
    quality: presence === 'ABSENT' ? null : quality,
    authTier: presence === 'ABSENT' ? null : authTier,
    loaRef: null,
    note: '',
  };
}

function item(cells: readonly SignatureCell[], overrides: Partial<Item> = {}): Item {
  return {
    id: itemId('poster1'),
    propertyId: PROPERTY,
    title: 'Nightfall one-sheet',
    format: 'ONE_SHEET_POSTER',
    objectCondition: 'MINT',
    objectBaseCents: cents(400),
    marketCeilingCents: cents(20_000),
    placement: 'BALANCED',
    personalised: false,
    cells,
    acquiredForCents: null,
    ...overrides,
  };
}

const ALL_GOOD = ['a', 'b', 'c', 'd', 'e'].map((k) => cell(k, 'PRESENT_GOOD'));
const CLEAN_BUT_ONE_SHORT = [
  ...['a', 'b', 'c', 'd'].map((k) => cell(k, 'PRESENT_GOOD')),
  cell('e', 'ABSENT'),
];
const COMPLETE_BUT_TAINTED = [
  ...['a', 'b', 'c', 'd'].map((k) => cell(k, 'PRESENT_GOOD')),
  cell('e', 'PRESENT_TAINTED'),
];

const value = (cells: readonly SignatureCell[], overrides: Partial<Item> = {}): Cents =>
  valueItem({ item: item(cells, overrides), set: SET, signers: SIGNERS }).valueCents;

/* ------------------------------------------------------------------ tests */

describe('valueItem', () => {
  it('is deterministic: the same input produces a deep-equal output twice', () => {
    const input = { item: item(ALL_GOOD), set: SET, signers: SIGNERS };
    expect(valueItem(input)).toEqual(valueItem(input));
  });

  it('never emits a non-integer amount on any line', () => {
    const v = valueItem({
      item: item(COMPLETE_BUT_TAINTED, { objectCondition: 'GOOD', placement: 'CROWDED_CORNER' }),
      set: SET,
      signers: SIGNERS,
    });
    for (const line of v.lines) expect(Number.isInteger(line.amountCents)).toBe(true);
    expect(Number.isInteger(v.valueCents)).toBe(true);
    expect(Number.isInteger(v.confidenceLowCents)).toBe(true);
    expect(Number.isInteger(v.confidenceHighCents)).toBe(true);
  });

  /**
   * The product's most memorable claim, pinned. A forged fifth signature makes
   * a "complete" item worth LESS than the clean four-of-five it replaced.
   */
  it('values a complete-but-tainted item below the same item clean and one short', () => {
    const tainted = value(COMPLETE_BUT_TAINTED);
    const clean = value(CLEAN_BUT_ONE_SHORT);
    const closed = value(ALL_GOOD);

    expect(tainted).toBeLessThan(clean);
    expect(clean).toBeLessThan(closed);
  });

  /**
   * Diminishing returns must be a function of the SET, not of the route that
   * produced it. Shuffling the cells array models two acquisition orders for
   * one physical object.
   */
  it('is invariant under the order of the cells array', () => {
    const forward = valueItem({ item: item(ALL_GOOD), set: SET, signers: SIGNERS });
    const reversed = valueItem({
      item: item(ALL_GOOD.slice().reverse()),
      set: SET,
      signers: SIGNERS,
    });
    // Rotated as well as reversed: a reversal alone can be passed by a
    // comparator that happens to be symmetric.
    const rotated = valueItem({
      item: item([...ALL_GOOD.slice(2), ...ALL_GOOD.slice(0, 2)]),
      set: SET,
      signers: SIGNERS,
    });

    expect(reversed).toEqual(forward);
    expect(rotated).toEqual(forward);
  });

  it('ranks diminishing returns by pre-tier standalone value, not by tier', () => {
    // The weakest signer is witnessed, the strongest unauthenticated. If ranking
    // used the POST-tier amount, the order would flip and the totals would move.
    const cells = [
      cell('a', 'PRESENT_GOOD', 'UNAUTHENTICATED'),
      cell('e', 'PRESENT_GOOD', 'WITNESSED'),
    ];
    const v = valueItem({ item: item(cells), set: SET, signers: SIGNERS });
    const sigLines = v.lines.filter((l) => l.kind === 'SIGNATURE' && l.signerId !== null);

    expect(sigLines.map((l) => l.signerId)).toEqual([signerId('a'), signerId('e')]);
  });

  describe('set-closure premium', () => {
    const premiumOf = (cells: readonly SignatureCell[]): Cents => {
      const v = valueItem({ item: item(cells), set: SET, signers: SIGNERS });
      const line = v.lines.find((l) => l.kind === 'SET_PREMIUM');
      return line ? line.amountCents : 0;
    };

    it('applies at exact closure', () => {
      expect(premiumOf(ALL_GOOD)).toBe(SET.closurePremiumCents);
    });

    it('does not apply one member short', () => {
      expect(premiumOf(CLEAN_BUT_ONE_SHORT)).toBe(0);
    });

    it('is suppressed entirely by a tainted cell', () => {
      expect(premiumOf(COMPLETE_BUT_TAINTED)).toBe(0);
    });

    it('is suppressed by a tainted cell even when every member is present', () => {
      // A tainted NON-member on the same surface still ends the clean-provenance
      // narrative the premium is paid for.
      const cells = [...ALL_GOOD, cell('f', 'PRESENT_TAINTED', 'UNAUTHENTICATED')];
      expect(premiumOf(cells)).toBe(0);
    });
  });

  /**
   * The regression that killed weakest-cell pricing. If the floor tier were the
   * mechanism rather than a diagnostic, these two would be equal.
   */
  it('does not price four witnessed plus one unauthenticated as five unauthenticated', () => {
    const mixed = value([
      ...['a', 'b', 'c', 'd'].map((k) => cell(k, 'PRESENT_GOOD', 'WITNESSED')),
      cell('e', 'PRESENT_GOOD', 'UNAUTHENTICATED'),
    ]);
    const allWeak = value(['a', 'b', 'c', 'd', 'e'].map((k) => cell(k, 'PRESENT_GOOD', 'UNAUTHENTICATED')));

    expect(mixed).toBeGreaterThan(allWeak);
    // And by a wide margin, not a rounding cent.
    expect(mixed - allWeak).toBeGreaterThan(applyBps(allWeak, 2000));
  });

  it('reports floorTier and heterogeneity as diagnostics', () => {
    const v = valueItem({
      item: item([
        cell('a', 'PRESENT_GOOD', 'WITNESSED'),
        cell('b', 'PRESENT_GOOD', 'OPINION'),
      ]),
      set: SET,
      signers: SIGNERS,
    });
    expect(v.floorTier).toBe('OPINION');
    expect(v.tiersHeterogeneous).toBe(true);
  });

  it('charges harm for personalisation and for signing across the artwork', () => {
    const plain = value(ALL_GOOD);
    const personalised = value(ALL_GOOD, { personalised: true });
    const defaced = value(ALL_GOOD, { placement: 'ACROSS_ARTWORK' });

    expect(personalised).toBeLessThan(plain);
    expect(defaced).toBeLessThan(plain);
  });

  it('never exceeds the market ceiling however many signatures are added', () => {
    const ceiling = cents(2_500);
    const v = valueItem({
      item: item(ALL_GOOD, { objectBaseCents: cents(2_000), marketCeilingCents: ceiling }),
      set: SET,
      signers: SIGNERS,
    });
    expect(v.preCeilingCents).toBeGreaterThan(ceiling);
    expect(v.valueCents).toBeLessThan(ceiling);
  });
});

describe('marginalValueOfAdding', () => {
  const midRange = item([cell('a', 'PRESENT_GOOD'), cell('b', 'PRESENT_GOOD')]);
  const atCeiling = item(CLEAN_BUT_ONE_SHORT, {
    objectBaseCents: cents(2_000),
    marketCeilingCents: cents(2_500),
  });

  it('is materially positive on a mid-range item', () => {
    const uplift = marginalValueOfAdding(midRange, SET, signerId('c'), 'WITNESSED', SIGNERS);
    // Worth more than 40% of the signer's standalone value: real money.
    expect(uplift).toBeGreaterThan(applyBps(cents(500), 4000));
  });

  it('is positive but negligible on an item already at its ceiling', () => {
    const uplift = marginalValueOfAdding(atCeiling, WIDE_SET, signerId('e'), 'WITNESSED', SIGNERS);
    // Strictly positive -- a hard min() would make this exactly zero and the
    // "not worth completing" conversation would have no number in it.
    expect(uplift).toBeGreaterThan(0);
    // But under 10% of the signature's standalone value: not worth six weeks.
    expect(uplift).toBeLessThan(applyBps(cents(300), 1000));
  });

  it('is higher at a higher authentication tier', () => {
    const witnessed = marginalValueOfAdding(midRange, SET, signerId('c'), 'WITNESSED', SIGNERS);
    const opinion = marginalValueOfAdding(midRange, SET, signerId('c'), 'OPINION', SIGNERS);
    const unauth = marginalValueOfAdding(midRange, SET, signerId('c'), 'UNAUTHENTICATED', SIGNERS);

    expect(witnessed).toBeGreaterThan(opinion);
    expect(opinion).toBeGreaterThan(unauth);
  });

  it('returns zero for a position that is already occupied', () => {
    const occupied = item(COMPLETE_BUT_TAINTED);
    expect(marginalValueOfAdding(occupied, SET, signerId('e'), 'WITNESSED', SIGNERS)).toBe(0);
    expect(marginalValueOfAdding(occupied, SET, signerId('a'), 'WITNESSED', SIGNERS)).toBe(0);
  });

  it('captures the closure premium in the last signature', () => {
    const lastOne = marginalValueOfAdding(
      item(CLEAN_BUT_ONE_SHORT),
      SET,
      signerId('e'),
      'WITNESSED',
      SIGNERS,
    );
    expect(lastOne).toBeGreaterThan(SET.closurePremiumCents);
  });
});

describe('softCeiling', () => {
  it('is monotonic and never reaches the ceiling', () => {
    const ceiling = cents(2_500);
    let previous = -1;
    for (let v = 0; v <= cents(50_000); v += 977) {
      const out = softCeiling(v, ceiling);
      expect(out).toBeGreaterThanOrEqual(previous);
      expect(out).toBeLessThan(ceiling);
      expect(Number.isInteger(out)).toBe(true);
      previous = out;
    }
  });

  it('is the identity below the knee', () => {
    const ceiling = cents(1_000);
    expect(softCeiling(cents(100), ceiling)).toBe(cents(100));
    expect(softCeiling(cents(750), ceiling)).toBe(cents(750));
  });
});

describe('standaloneValueMap', () => {
  it('keys by raw id and iterates in id order regardless of input order', () => {
    const forward = Array.from(standaloneValueMap(SIGNERS).keys());
    const backward = Array.from(standaloneValueMap(SIGNERS.slice().reverse()).keys());

    expect(forward).toEqual(backward);
    expect(standaloneValueMap(SIGNERS).get(signerId('a') as string)).toBe(cents(900));
  });
});

describe('confidenceBand', () => {
  const comp = (key: string, hammerDollars: number): Comp => ({
    id: compId(key),
    propertyId: PROPERTY,
    setId: SET.id,
    format: 'ONE_SHEET_POSTER',
    soldOn: 20_000,
    house: 'Simulated House',
    hammerCents: cents(hammerDollars),
    signatureCount: 5,
    authTier: 'WITNESSED',
    objectCondition: 'MINT',
  });

  it('is at its widest with no comps at all', () => {
    const band = confidenceBand([], cents(1_000));
    expect(band.compCount).toBe(0);
    expect(band.bandBps).toBe(3500);
  });

  it('narrows as comps agree and widens as they disperse', () => {
    const tight = ['c1', 'c2', 'c3', 'c4', 'c5'].map((k, i) => comp(k, 1_000 + i));
    const loose = ['c1', 'c2', 'c3', 'c4', 'c5'].map((k, i) => comp(k, 400 + i * 700));

    expect(confidenceBand(tight, cents(1_000)).bandBps).toBeLessThan(
      confidenceBand(loose, cents(1_000)).bandBps,
    );
  });

  it('brackets the point value symmetrically', () => {
    const comps = ['c1', 'c2', 'c3'].map((k, i) => comp(k, 900 + i * 50));
    const band = confidenceBand(comps, cents(1_000));
    expect(band.lowCents).toBeLessThan(cents(1_000));
    expect(band.highCents).toBeGreaterThan(cents(1_000));
    expect(cents(1_000) - band.lowCents).toBe(band.highCents - cents(1_000));
  });
});
