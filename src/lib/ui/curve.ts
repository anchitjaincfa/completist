/**
 * Decay maths for the completability chart.
 *
 * DISPLAY ONLY. Nothing in here feeds a plan, a price or a comparison — it
 * draws the shape of the thesis. It lives in its own module rather than inside
 * the page for one reason: an inline SVG whose geometry is computed inline is
 * untestable, and a chart that silently stops being monotone is a chart that
 * argues the opposite of what the copy says.
 *
 * No randomness, no clock. Every coordinate is a pure function of the constants
 * passed in, so the rendered markup is byte-identical on every machine.
 */

/** Convexity of a single signer's window decay. >1 = slow start, fast finish. */
export const CURVE_SHAPE = 1.8;

export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Two decimal places, so path data never carries float noise into the DOM. */
export const round2 = (x: number): number => Math.round(x * 100) / 100;

/**
 * Probability that one signer's window is still open `months` from now, given
 * the month in which it closes for good (retirement, health, exclusivity).
 * Identity at t=0, exactly 0 at and after the close.
 */
export function windowSurvival(months: number, closesAtMonth: number, shape = CURVE_SHAPE): number {
  if (closesAtMonth <= 0) return 0;
  if (months <= 0) return 1;
  if (months >= closesAtMonth) return 0;
  return clamp01(1 - Math.pow(months / closesAtMonth, shape));
}

/**
 * Completability of a recognized set at `months`.
 *
 * `allowMissing` is how many members the buyer will accept as absent. The
 * survivals are sorted descending and the top (n - allowMissing) multiplied:
 * the probability that the most durable achievable subset is still fully open.
 * Sorting rather than enumerating subsets keeps this O(n log n) and — more to
 * the point — keeps it monotone in `allowMissing`, which is the only property
 * the chart actually asserts.
 */
export function completability(
  months: number,
  closesAtMonths: readonly number[],
  allowMissing = 0,
): number {
  const survivals = closesAtMonths
    .map((close) => windowSurvival(months, close))
    .sort((a, b) => b - a);
  const need = survivals.length - allowMissing;
  if (need <= 0) return 1;
  let p = 1;
  for (let i = 0; i < need; i += 1) p *= survivals[i];
  return clamp01(p);
}

/**
 * Evenly spaced samples across [0, horizonMonths]. `steps` is the number of
 * intervals, so the returned array has steps + 1 entries and both endpoints
 * are sampled exactly.
 */
export function sampleSeries(
  closesAtMonths: readonly number[],
  allowMissing: number,
  horizonMonths: number,
  steps: number,
): readonly number[] {
  const out: number[] = [];
  for (let i = 0; i <= steps; i += 1) {
    out.push(completability((horizonMonths * i) / steps, closesAtMonths, allowMissing));
  }
  return out;
}

export interface PlotBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Month -> x, linear across the box. */
export function monthToX(month: number, horizonMonths: number, box: PlotBox): number {
  if (horizonMonths <= 0) return box.x;
  return round2(box.x + box.width * clamp01(month / horizonMonths));
}

/** Fraction 0..1 -> y, inverted so 1.0 sits at the top of the box. */
export function valueToY(value: number, box: PlotBox): number {
  return round2(box.y + box.height * (1 - clamp01(value)));
}

/** SVG `points` attribute for a polyline of evenly spaced samples. */
export function toPolyline(values: readonly number[], box: PlotBox): string {
  const n = values.length;
  if (n === 0) return '';
  return values
    .map((v, i) => {
      const x = n === 1 ? box.x : round2(box.x + (box.width * i) / (n - 1));
      return `${x},${valueToY(v, box)}`;
    })
    .join(' ');
}

/** Same samples, closed against the baseline — for the shaded area under a line. */
export function toAreaPath(values: readonly number[], box: PlotBox): string {
  const points = toPolyline(values, box);
  if (points === '') return '';
  const baseline = round2(box.y + box.height);
  return `M ${box.x},${baseline} L ${points.split(' ').join(' L ')} L ${round2(box.x + box.width)},${baseline} Z`;
}
