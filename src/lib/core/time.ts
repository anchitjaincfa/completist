/**
 * Time inside the engine.
 *
 * DATES are integer epoch-days (days since 1970-01-01 UTC). Never a JS Date,
 * never a YYYY-MM-DD string; strings exist only at the wire/display boundary.
 * An "or" in a contract is a seam: two agents pick two representations and meet
 * at a bug.
 *
 * SCHEDULING uses integer half-day SLOTS, because day granularity cannot
 * express the one rule the planner needs most. At day granularity a convention
 * day and a same-day private signing both have start === end === D, so the
 * feasibility predicate `start(j) >= end(i) + ...` reduces to `D >= D` and the
 * object attends both simultaneously -- and, if same-city transit rounds to
 * zero, teleports between cities on the same day.
 *
 * There is no Date.now() anywhere in the engine. WORLD_NOW anchors the world
 * and every function needing "today" takes it as an argument, so tests can pin
 * it and CI cannot go red on a date boundary.
 */

export type EpochDay = number;

/** Integer half-day. Even = morning, odd = afternoon. */
export type Slot = number;

export const AM = 0;
export const PM = 1;

const MS_PER_DAY = 86400000;

export function toEpochDay(iso: string): EpochDay {
  // Explicitly UTC. `new Date("2026-09-04")` is UTC midnight but
  // `new Date("2026-09-04T00:00:00")` is LOCAL midnight -- a classic hydration
  // mismatch between a UTC server and a non-UTC browser.
  const parts = iso.split('-');
  return Math.floor(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])) / MS_PER_DAY);
}

/** The instant the simulated world is observed from. */
export const WORLD_NOW: EpochDay = toEpochDay('2026-09-05');

export const slotOf = (day: EpochDay, half: 0 | 1): Slot => day * 2 + half;
export const dayOfSlot = (slot: Slot): EpochDay => Math.floor(slot / 2);
export const halfOfSlot = (slot: Slot): 0 | 1 => (slot % 2 === 0 ? 0 : 1);
/** Half-open end slot covering an entire day. */
export const endOfDaySlot = (day: EpochDay): Slot => day * 2 + 2;

export function toISODate(day: EpochDay): string {
  const dt = new Date(day * MS_PER_DAY);
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${m}-${d}`;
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

export function formatSlot(slot: Slot): string {
  return `${formatDayShort(dayOfSlot(slot))} ${halfOfSlot(slot) === AM ? 'AM' : 'PM'}`;
}

/** "in 34 days" / "12 days ago" / "today" -- relative to an injected now. */
export function formatRelative(day: EpochDay, now: EpochDay): string {
  const d = day - now;
  if (d === 0) return 'today';
  if (d > 0) return d === 1 ? 'tomorrow' : `in ${d} days`;
  return -d === 1 ? 'yesterday' : `${-d} days ago`;
}

export function formatMonthYear(day: EpochDay): string {
  const dt = new Date(day * MS_PER_DAY);
  return `${MONTHS[dt.getUTCMonth()]} ${dt.getUTCFullYear()}`;
}
