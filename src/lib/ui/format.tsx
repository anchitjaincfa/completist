/**
 * The ONLY place a number becomes a string in this application.
 *
 * Nothing here calls Intl. ICU output differs between builds — a non-breaking
 * space instead of a regular one is enough — so a string snapshot taken on the
 * CI runner flaps against the same code rendered on Vercel. Every formatter
 * here delegates to the frozen `src/lib/core` helpers, which are pure integer
 * maths plus a hand-rolled month table.
 *
 * Nothing here reads Date.now() either. `Countdown` takes `now` as a required
 * prop for the same reason the engine takes WORLD_NOW as an argument: a clock
 * read inside a render is a hydration mismatch and a test that fails at
 * midnight.
 */

import { formatCents, formatCentsShort, roundHalfEven, type Cents } from '@/lib/core/money';
import { formatDay, formatDayShort, formatRelative, toISODate, type EpochDay } from '@/lib/core/time';
import type { Ppm } from '@/lib/core/hazard';
import { cx } from './primitives';

/* ------------------------------------------------------------------- money */

export function Money({ cents, className }: { cents: Cents; className?: string }) {
  return <span className={cx('tnum whitespace-nowrap', className)}>{formatCents(cents)}</span>;
}

/** Whole dollars. For dense tables where the cents column is noise. */
export function MoneyShort({ cents, className }: { cents: Cents; className?: string }) {
  return (
    <span
      className={cx('tnum whitespace-nowrap', className)}
      title={formatCents(cents)}
    >
      {formatCentsShort(cents)}
    </span>
  );
}

/* -------------------------------------------------------------------- time */

export function DateText({ day, className }: { day: EpochDay; className?: string }) {
  return (
    <time dateTime={toISODate(day)} className={cx('tnum whitespace-nowrap', className)}>
      {formatDay(day)}
    </time>
  );
}

export function DateShort({ day, className }: { day: EpochDay; className?: string }) {
  return (
    <time
      dateTime={toISODate(day)}
      className={cx('tnum whitespace-nowrap', className)}
      title={formatDay(day)}
    >
      {formatDayShort(day)}
    </time>
  );
}

/**
 * Distance to a deadline. `now` is injected, never sampled.
 * Renders "in 34 days" / "today" / "12 days ago" against the world clock.
 */
export function Countdown({
  to,
  now,
  className,
}: {
  to: EpochDay;
  now: EpochDay;
  className?: string;
}) {
  const delta = to - now;
  const tone = delta < 0 ? 'text-negative' : delta <= 14 ? 'text-caution' : 'text-ink-muted';
  return (
    <time
      dateTime={toISODate(to)}
      title={formatDay(to)}
      className={cx('tnum whitespace-nowrap', tone, className)}
    >
      {formatRelative(to, now)}
    </time>
  );
}

/* --------------------------------------------------------------- fractions */

/**
 * Parts-per-million rendered as a percentage, one decimal, half-even.
 * 1_000_000 ppm === 100%.
 */
export function Pct({ ppm, className }: { ppm: Ppm; className?: string }) {
  const tenths = roundHalfEven(ppm / 1000);
  const abs = Math.abs(tenths);
  const text = `${tenths < 0 ? '-' : ''}${Math.trunc(abs / 10)}.${abs % 10}%`;
  return <span className={cx('tnum whitespace-nowrap', className)}>{text}</span>;
}

/* ------------------------------------------------------------ simulated-ness */

/**
 * The marker that has to appear next to anything a reader could mistake for a
 * record of the real world: a person, a sale price, a convention date.
 */
export function SimBadge({ className, title }: { className?: string; title?: string }) {
  return (
    <span
      title={title ?? 'Invented data. Nothing in Completist describes a real person, sale or event.'}
      className={cx(
        'inline-flex items-center rounded-xs border border-rule-strong bg-paper-sunken',
        'px-1 py-px font-mono text-[9px] leading-4 tracking-[0.14em] text-ink-faint uppercase',
        className,
      )}
    >
      Simulated
    </span>
  );
}
