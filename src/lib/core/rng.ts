/**
 * Deterministic PRNG.
 *
 * The important design decision is NOT "use a seed". It is that there is no
 * module-level RNG singleton. A shared stream makes every result depend on how
 * many times unrelated code drew from it, so adding one feature silently
 * changes every downstream number and rots every golden fixture.
 *
 * Instead each subsystem derives an INDEPENDENT stream from a label:
 *     const rng = rngFor(SEED, 'risk:itm_042:leg_3');
 * Streams are then independent of call order and call count.
 */

export type Rng = () => number;

export const SEED_ALGO_V1 = 'splitmix32-v1';

/** FNV-1a, 32-bit. Used to turn a label into a stream offset. */
export function hashLabel(label: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < label.length; i++) {
    h ^= label.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** SplitMix32. All uint32 maths, so it is bit-identical on every JS engine. */
export function splitmix32(seed: number): Rng {
  let a = seed >>> 0;
  return function next(): number {
    a = (a + 0x9e3779b9) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1) >>> 0;
    t = (t ^ (t + Math.imul(t ^ (t >>> 7), t | 61))) >>> 0;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The only sanctioned way to obtain randomness. */
export function rngFor(seed: number, label: string): Rng {
  return splitmix32((seed ^ hashLabel(label)) >>> 0);
}

export function randInt(rng: Rng, minInclusive: number, maxInclusive: number): number {
  return minInclusive + Math.floor(rng() * (maxInclusive - minInclusive + 1));
}

export function pick<T>(rng: Rng, xs: readonly T[]): T {
  return xs[Math.floor(rng() * xs.length)];
}

/** Fisher-Yates on a COPY. Never mutates the input. */
export function shuffled<T>(rng: Rng, xs: readonly T[]): T[] {
  const out = xs.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

/** Draw with probability p (0..1). */
export function chance(rng: Rng, p: number): boolean {
  return rng() < p;
}
