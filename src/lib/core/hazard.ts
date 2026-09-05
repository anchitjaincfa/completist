/**
 * Hazards are integer parts-per-million. Never floats.
 *
 * Why this module exists at all: an earlier draft stored hazards as micro-nats
 * (i.e. -log p) on the theory that risk would be a summed DP objective. Risk is
 * now REPORTED rather than optimized, but expected monetary loss still enters
 * the cost objective as `insuredValue x lossHazard` -- which needs p itself,
 * not -log p.
 *
 * The naive form `insuredValueCents * 0.0037` is deterministic under IEEE 754,
 * so a determinism test passes, yet it puts a float into a cent accumulator on
 * a path the solver COMPARES. Worse, the shuffle-invariance test cannot catch
 * it: the fold runs over an already-sorted array, so permuting the input never
 * changes the accumulation order. The one test hired to catch this class is
 * structurally unable to.
 *
 * So: integers, and division last.
 */

import { roundHalfEven, type Cents } from './money';

export type Ppm = number;

export const PPM = 1_000_000;

export const ppmFromRate = (rate: number): Ppm => Math.round(rate * PPM);
export const rateFromPpm = (ppm: Ppm): number => ppm / PPM;

/** Expected monetary loss. Multiply first, divide last, truncate. */
export function expectedLossCents(insuredValue: Cents, hazard: Ppm): Cents {
  return Math.trunc((insuredValue * hazard) / PPM);
}

/**
 * Compose independent hazards: P(any) = 1 - prod(1 - p_i).
 * Kept in integer ppm throughout.
 */
export function combineIndependent(hazards: readonly Ppm[]): Ppm {
  let survivalPpm = PPM;
  for (const h of hazards) {
    survivalPpm = Math.trunc((survivalPpm * (PPM - h)) / PPM);
  }
  return PPM - survivalPpm;
}

export const survivalPpm = (hazard: Ppm): Ppm => PPM - hazard;

/**
 * Display only. This is the single place a transcendental is permitted, and it
 * is called on a REPORTING path where no two plans are ever compared by the
 * result -- so libm differences between the CI runner and Vercel cannot flip an
 * ordering.
 */
export function formatSurvival(hazard: Ppm): string {
  const pct = (survivalPpm(hazard) / PPM) * 100;
  return `${roundHalfEven(pct * 10) / 10}%`;
}

export function formatHazard(hazard: Ppm): string {
  const pct = (hazard / PPM) * 100;
  if (pct < 0.1) return '<0.1%';
  return `${roundHalfEven(pct * 10) / 10}%`;
}
