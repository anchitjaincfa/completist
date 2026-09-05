/**
 * Money is ALWAYS integer cents. No float enters a comparison path in the
 * solver, so two itineraries differing only by a rounding artefact can never
 * swap places between runs.
 *
 * Float multiplication is not associative, so where a rate must be applied the
 * ORDER is part of the contract: multiply in cents, then round once, half-even.
 */

export type Cents = number;

export function cents(dollars: number): Cents {
  return Math.round(dollars * 100);
}

/** Banker's rounding. Half-up biases every long chain of fee maths upward. */
export function roundHalfEven(x: number): number {
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** Apply a fractional rate to a cent amount. Single rounding, at the end. */
export function applyRate(amount: Cents, rate: number): Cents {
  return roundHalfEven(amount * rate);
}

/** Apply a basis-point rate (2000 bps = 20%). Integer-friendly. */
export function applyBps(amount: Cents, bps: number): Cents {
  return roundHalfEven((amount * bps) / 10000);
}

export function sumCents(xs: readonly Cents[]): Cents {
  let total = 0;
  for (const x of xs) total += x;
  return total;
}

export function clampCents(x: Cents, lo: Cents, hi: Cents): Cents {
  return x < lo ? lo : x > hi ? hi : x;
}

/**
 * Saturating soft ceiling.
 *
 * A hard Math.min() is a derivative discontinuity: every sensitivity slider
 * snaps at the cap, and the marginal value of the last signature collapses to
 * exactly zero for any item near its ceiling -- which is precisely the number
 * this product sells ("5/5 costs six more weeks and $1,900"). This version is
 * rational (no transcendentals) and continuous: identity below the knee,
 * asymptotic to `ceiling` above it.
 */
export function softCeiling(value: Cents, ceiling: Cents, kneeFraction = 0.75): Cents {
  if (ceiling <= 0) return 0;
  const knee = roundHalfEven(ceiling * kneeFraction);
  if (value <= knee) return value;
  const headroom = ceiling - knee;
  if (headroom <= 0) return knee;
  const excess = value - knee;
  return knee + roundHalfEven((headroom * excess) / (excess + headroom));
}

export function formatCents(c: Cents): string {
  const neg = c < 0;
  const abs = Math.abs(c);
  const dollars = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, '0');
  const grouped = String(dollars).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}$${grouped}.${rem}`;
}

/** Whole-dollar form for dense tables. */
export function formatCentsShort(c: Cents): string {
  const neg = c < 0;
  const dollars = Math.round(Math.abs(c) / 100);
  const grouped = String(dollars).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}$${grouped}`;
}
