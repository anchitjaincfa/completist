/**
 * Ordering discipline.
 *
 * Two rules:
 *  1. Every comparator must be TOTAL -- it must end in a tiebreak on a raw
 *     string id. A comparator that can return 0 for two distinct rows leaves
 *     their order up to input order, which is exactly how "stable" output stops
 *     being reproducible.
 *  2. Never sort in place. Module-scope world data plus an in-place .sort() in
 *     a route handler is cross-request corruption on a warm lambda: request 2
 *     sees different data than request 1, in production, intermittently. That
 *     is the least debuggable bug class available here.
 *
 * Raw `<` comparison, never localeCompare -- ICU collation differs across
 * builds, so localeCompare can order two ids differently on the CI runner and
 * on Vercel.
 */

export type Comparator<T> = (a: T, b: T) => number;

export function byString<T>(key: (x: T) => string): Comparator<T> {
  return (a, b) => {
    const ka = key(a);
    const kb = key(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  };
}

export function byNumber<T>(key: (x: T) => number): Comparator<T> {
  return (a, b) => key(a) - key(b);
}

export function desc<T>(cmp: Comparator<T>): Comparator<T> {
  return (a, b) => -cmp(a, b);
}

/** Compose comparators; the LAST one must make the order total. */
export function chain<T>(...cmps: readonly Comparator<T>[]): Comparator<T> {
  return (a, b) => {
    for (const cmp of cmps) {
      const r = cmp(a, b);
      if (r !== 0) return r;
    }
    return 0;
  };
}

/**
 * Sort a copy. `toSorted` is available on Node 20+/modern browsers, but going
 * through slice() keeps this usable everywhere and makes the non-mutation
 * explicit at the call site.
 */
export function sorted<T>(xs: readonly T[], cmp: Comparator<T>): T[] {
  return xs.slice().sort(cmp);
}

/** Deterministic grouping: returns entries already ordered by key. */
export function groupSorted<T>(
  xs: readonly T[],
  keyOf: (x: T) => string,
): Array<[string, T[]]> {
  const map = new Map<string, T[]>();
  for (const x of xs) {
    const k = keyOf(x);
    const bucket = map.get(k);
    if (bucket) bucket.push(x);
    else map.set(k, [x]);
  }
  return Array.from(map.keys())
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((k) => [k, map.get(k)!] as [string, T[]]);
}
