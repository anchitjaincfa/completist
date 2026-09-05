/**
 * Chart geometry for the planner surfaces.
 *
 * DISPLAY ONLY. Nothing here feeds a plan, a price or a comparison — it turns
 * numbers the engine already decided into coordinates. It lives outside the
 * page component for the same reason `src/lib/ui/curve.ts` does: an inline SVG
 * whose geometry is computed inline is untestable, and a chart that silently
 * stops being monotone argues the opposite of the copy next to it.
 *
 * No randomness, no clock, no Intl. Every coordinate is a pure function of its
 * arguments, rounded to two decimals, so the rendered markup is byte-identical
 * on the CI runner and on Vercel.
 */

export interface PlotBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Domain {
  readonly min: number;
  readonly max: number;
}

/** Two decimal places, so path data never carries float noise into the DOM. */
export const round2 = (x: number): number => Math.round(x * 100) / 100;

export function scaleLinear(
  value: number,
  domainMin: number,
  domainMax: number,
  rangeMin: number,
  rangeMax: number,
): number {
  // A zero-width domain is a real case here (a frontier with one point, a plan
  // whose legs all fall on one day). Centre it rather than dividing by zero.
  if (domainMax === domainMin) return round2((rangeMin + rangeMax) / 2);
  const t = (value - domainMin) / (domainMax - domainMin);
  return round2(rangeMin + t * (rangeMax - rangeMin));
}

/**
 * A padded domain that is never degenerate.
 *
 * `padFraction` is deliberately applied to the SPREAD, not to zero: a cost axis
 * anchored at zero flattens the difference between a $1,900 route and a $2,400
 * route into nothing, which is the entire question the frontier chart answers.
 * The page states in words that the axis does not start at zero.
 */
export function domainOf(values: readonly number[], padFraction = 0, minPad = 1): Domain {
  if (values.length === 0) return { min: 0, max: 1 };
  let lo = values[0];
  let hi = values[0];
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const pad = Math.max(minPad, Math.round((hi - lo) * padFraction));
  lo -= pad;
  hi += pad;
  if (hi <= lo) hi = lo + 1;
  return { min: lo, max: hi };
}

/** `count` evenly spaced integer ticks spanning [min, max] inclusive. */
export function evenTicks(min: number, max: number, count: number): number[] {
  const steps = Math.max(1, count - 1);
  const out: number[] = [];
  for (let i = 0; i <= steps; i += 1) out.push(Math.round(min + ((max - min) * i) / steps));
  return out;
}

export const xIn = (value: number, domain: Domain, plot: PlotBox): number =>
  scaleLinear(value, domain.min, domain.max, plot.x, plot.x + plot.width);

export const yIn = (value: number, domain: Domain, plot: PlotBox): number =>
  scaleLinear(value, domain.min, domain.max, plot.y + plot.height, plot.y);

/** Keeps an edge label inside the plot instead of clipping it. */
export function anchorFor(x: number, plot: PlotBox): 'start' | 'middle' | 'end' {
  if (x > plot.x + plot.width - 40) return 'end';
  if (x < plot.x + 40) return 'start';
  return 'middle';
}

/**
 * What one more week of patience is worth, in cents.
 *
 * Positive means the frontier slopes down to the right — waiting is cheaper.
 * Null when there is no slope to measure (one point, or every point on the same
 * day), which is a real answer and not an error.
 */
export function savingsPerWeekCents(
  points: readonly { readonly completionDay: number; readonly costCents: number }[],
): number | null {
  if (points.length < 2) return null;
  const first = points[0];
  const last = points[points.length - 1];
  const span = last.completionDay - first.completionDay;
  if (span <= 0) return null;
  return Math.round(((first.costCents - last.costCents) * 7) / span);
}
