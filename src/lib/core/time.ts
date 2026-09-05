/**
 * Time inside the engine is ALWAYS an integer epoch-day (days since 1970-01-01
 * UTC). Never a JS Date, never a YYYY-MM-DD string. Strings exist only at the
 * wire and display boundary. v2 of the plan said "strings OR epoch-days", and
 * an "or" in a contract is a seam: two agents pick two representations and meet
 * at a bug.
 *
 * There is no Date.now() anywhere in the engine. WORLD_NOW anchors the
 * simulated world and every function needing "today" takes it as an argument,
 * so tests can pin it and CI cannot go red on a date boundary.
 */

export type EpochDay = number;

const MS_PER_DAY = 86400000;

export function toEpochDay(iso: string): EpochDay {
  // Explicitly UTC. `new Date("2026-09-04")` is UTC midnight but
  // `new Date("2026-09-04T00:00:00")` is LOCAL midnight -- a classic hydration
  // mismatch between a UTC server and a non-UTC browser.
  const parts = iso.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  return Math.floor(Date.UTC(y, m - 1, d) / MS_PER_DAY);
}

/** The instant the simulated world is observed from. */
export const WORLD_NOW: EpochDay = toEpochDay('2026-09-05');

export function toISODate(day: EpochDay): string {
  const dt = new Date(day * MS_PER_DAY);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const addDays = (day: EpochDay, n: number): EpochDay => day + n;
export const daysBetween = (a: EpochDay, b: EpochDay): number => b - a;

const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

/**
 * Formats without Intl. Intl output differs between ICU builds (non-breaking
 * vs regular space, for one), so string snapshots flap between the CI runner
 * and Vercel with no code change.
 */
export function formatDay(day: EpochDay): string {
  const dt = new Date(day * MS_PER_DAY);
  return `${MONTHS[dt.getUTCMonth()]} ${dt.getUTCDate()}, ${dt.getUTCFullYear()}`;
}

export function formatDayShort(day: EpochDay): string {
  const dt = new Date(day * MS_PER_DAY);
  return `${MONTHS[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
}

/** "in 34 days" / "12 days ago" / "today" -- relative to an injected now. */
export function formatRelative(day: EpochDay, now: EpochDay): string {
  const d = day - now;
  if (d === 0) return 'today';
  if (d > 0) return d === 1 ? 'tomorrow' : `in ${d} days`;
  return -d === 1 ? 'yesterday' : `${-d} days ago`;
}
