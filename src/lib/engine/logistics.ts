/**
 * Transfers between opportunities.
 *
 * The physical object moves between cities in someone's custody, and the cost
 * of a gap depends on WHO holds it either side -- which is why the holder is
 * part of the solver's state rather than something chosen afterwards.
 */

import { cents, type Cents } from '../core/money';
import { hashLabel } from '../core/rng';
import { expectedLossCents, type Ppm } from '../core/hazard';
import type { Runner } from '../domain/types';
import type { RunnerId } from '../core/ids';
import { HOME, COURIER } from '../core/ids';
import { sorted, byString } from '../core/order';

/** Symmetric, deterministic pseudo-distance band 0..5 between two cities. */
export function cityBand(a: string, b: string): number {
  if (a === b) return 0;
  const key = a < b ? `${a}|${b}` : `${b}|${a}`;
  return 1 + (hashLabel(key) % 5);
}

/** Whole days in transit. Zero only when the cities are the same. */
export function transitDays(a: string, b: string): number {
  const band = cityBand(a, b);
  return band === 0 ? 0 : 1 + Math.floor(band / 3);
}

/**
 * Half-day slots in transit.
 * CONTRACT: strictly positive whenever the cities differ. Without that floor
 * the feasibility predicate lets the object be in two cities on the same day.
 */
export function transitSlots(a: string, b: string): number {
  return a === b ? 0 : transitDays(a, b) * 2;
}

export interface TransferQuote {
  readonly cents: Cents;
  readonly slots: number;
  readonly hazardPpm: Ppm;
}

const SHIP_BASE = cents(28);
const SHIP_PER_BAND = cents(19);
const HANDLING = cents(6);
/** Loss/damage hazard per shipped leg, before insurance. */
const SHIP_HAZARD_PPM = 900;
const HAND_CARRY_HAZARD_PPM = 220;

/**
 * Price a gap. `insuredValue` is the DECLARED PRE-PLAN value, fixed for the
 * plan's duration. Pricing insurance off the item's *current* value would be
 * circular -- value depends on which legs are witnessed, which depends on the
 * plan, which depends on insurance -- and resolving that with a fixed-point
 * iteration would be nondeterministic and would break every golden fixture.
 * The approximation understates late-leg risk, and is stated in the payload
 * rather than silently corrected.
 */
export function quoteTransfer(
  fromCity: string,
  toCity: string,
  fromHolder: RunnerId,
  toHolder: RunnerId,
  insuredValue: Cents,
): TransferQuote {
  if (fromCity === toCity && fromHolder === toHolder) {
    return { cents: 0, slots: 0, hazardPpm: 0 };
  }
  const band = cityBand(fromCity, toCity);
  const handCarried = toHolder !== COURIER && fromHolder === toHolder;
  const hazard = handCarried ? HAND_CARRY_HAZARD_PPM : SHIP_HAZARD_PPM;
  const freight = band === 0 ? HANDLING : SHIP_BASE + SHIP_PER_BAND * band;
  return {
    cents: freight + expectedLossCents(insuredValue, hazard),
    slots: transitSlots(fromCity, toCity),
    hazardPpm: hazard,
  };
}

/**
 * Holder candidates for a gap.
 *
 * CONTRACT INVARIANT: HOME and COURIER are candidates for EVERY gap,
 * unconditionally. Restricting candidates purely to runners whose circuit
 * covers both endpoints can leave a gap with no legal holder -- and because the
 * terminal requires the object to come home, that manufactures a false
 * "structurally infeasible" verdict. In a product whose headline output is
 * "this item cannot be completed", a fabricated impossibility is the single
 * most damaging wrong answer available.
 */
export function holderCandidates(
  runners: readonly Runner[],
  fromCity: string,
  toCity: string,
): readonly RunnerId[] {
  const out: RunnerId[] = [HOME, COURIER];
  for (const r of runners) {
    if (r.circuit.includes(fromCity) && r.circuit.includes(toCity)) out.push(r.id);
  }
  return sorted(out, byString((x) => x as string));
}
