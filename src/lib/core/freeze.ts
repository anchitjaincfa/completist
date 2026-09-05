/**
 * The reference world is a module-scope constant shared across every request
 * served by a warm lambda. If any code path mutates it -- an in-place .sort(),
 * a .push() onto a roster, an assignment to a cached field -- every subsequent
 * request on that instance sees corrupted data. It reproduces only in
 * production, only sometimes, and there is no stack trace pointing at the
 * mutation.
 *
 * Deep-freezing in dev and test converts that silent corruption into a loud,
 * immediate TypeError at the exact mutation site.
 *
 * Freezing is skipped in production: it costs a full recursive walk of the
 * world on cold start, and by then the tests have already proven no code path
 * mutates.
 */

export function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.getOwnPropertyNames(value)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

/** Freeze only where a mutation bug can still be caught cheaply. */
export function freezeInDev<T>(value: T): T {
  return process.env.NODE_ENV === 'production' ? value : deepFreeze(value);
}
