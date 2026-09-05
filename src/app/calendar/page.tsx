import type { Metadata } from 'next';
import Link from 'next/link';

import { NOW } from '@/lib/data/views';
import { byNumber, byString, chain, sorted } from '@/lib/core/order';
import { dayOfSlot, formatMonthYear, toEpochDay, toISODate, type EpochDay } from '@/lib/core/time';
import type { Cents } from '@/lib/core/money';
import type { Ppm } from '@/lib/core/hazard';
import type { SignerId } from '@/lib/core/ids';
import type { AuthTier, ChannelKind, SignerOffer } from '@/lib/domain/types';
import { expandWorld } from '@/lib/engine/expand';
import { channelById, eventById, signerById, world } from '@/lib/world';
import { DateShort, MoneyShort, Pct, SimBadge } from '@/lib/ui/format';
import { Badge, StatTile } from '@/lib/ui/primitives';
import {
  applyFilter,
  Callout,
  DirectoryPage,
  enumLabel,
  firstParam,
  routeHref,
  type DirectoryColumn,
  type DirectoryGroup,
} from '@/lib/ui/directory';

import { missingFromCount } from '../signers/signer-window';

export const metadata: Metadata = {
  title: 'Calendar',
  description:
    'Every signing opportunity on the planning horizon, grouped by month: city, channel, dates, and the roster with per-signer fees. Includes a coverage heat strip of how many still-needed signatures are reachable each month.',
};

const HORIZON_DAYS = 420;
const HEAT_MONTHS = 12;

/* ------------------------------------------------------------------- rows */

interface CalendarRow {
  readonly key: string;
  readonly eventId: string;
  readonly monthKey: string;
  readonly name: string;
  readonly city: string;
  readonly channelName: string;
  readonly channelKind: ChannelKind;
  readonly authTier: AuthTier;
  readonly firstDay: EpochDay;
  readonly lastDay: EpochDay;
  readonly slots: number;
  readonly admissionCents: Cents;
  readonly eventHazardPpm: Ppm;
  readonly offers: readonly SignerOffer[];
  readonly cancelled: boolean;
}

const monthKeyOf = (day: EpochDay): string => toISODate(day).slice(0, 7);

/**
 * Opportunities folded to one row per (event, month).
 *
 * `expand()` emits a discrete instance per convention day-half and per week of
 * a flexible mail-in window — the granularity the solver needs. A reader wants
 * the event. A mail-in window straddling two months appears in both, which is
 * correct: the item can be shipped in either.
 */
function calendarRows(): readonly CalendarRow[] {
  const rows = new Map<string, CalendarRow>();

  for (const opportunity of expandWorld(world, NOW, HORIZON_DAYS)) {
    const startDay = dayOfSlot(opportunity.startSlot);
    const endDay = dayOfSlot(opportunity.endSlot);
    const monthKey = monthKeyOf(startDay);
    const key = `${opportunity.eventId as string}:${monthKey}`;
    const existing = rows.get(key);

    if (existing !== undefined) {
      rows.set(key, {
        ...existing,
        slots: existing.slots + 1,
        firstDay: Math.min(existing.firstDay, startDay),
        lastDay: Math.max(existing.lastDay, endDay),
      });
      continue;
    }

    const channel = channelById(opportunity.channelId);
    const event = eventById(opportunity.eventId as string);
    rows.set(key, {
      key,
      eventId: opportunity.eventId as string,
      monthKey,
      name: event?.name ?? opportunity.label,
      city: opportunity.city,
      channelName: channel?.name ?? (opportunity.channelId as string),
      channelKind: channel?.kind ?? 'AGENT_MAIL',
      authTier: channel?.authTier ?? 'UNAUTHENTICATED',
      firstDay: startDay,
      lastDay: endDay,
      slots: 1,
      admissionCents: opportunity.admissionCents,
      eventHazardPpm: opportunity.eventHazardPpm,
      offers: opportunity.offers,
      cancelled: false,
    });
  }

  /*
   * Cancelled windows are dropped by `expand()` on purpose — the planner must
   * never route through one. They are put back HERE, marked, because a calendar
   * that silently omits the show you were counting on is worse than no calendar.
   */
  for (const window of world.windows) {
    if (window.cancelledAsOf === null || window.cancelledAsOf > NOW) continue;
    if (window.closeDay < NOW) continue;
    const channel = channelById(window.channelId);
    const event = eventById(window.id as string);
    const monthKey = monthKeyOf(window.openDay);
    rows.set(`${window.id as string}:${monthKey}`, {
      key: `${window.id as string}:${monthKey}`,
      eventId: window.id as string,
      monthKey,
      name: event?.name ?? (window.id as string),
      city: window.city,
      channelName: channel?.name ?? (window.channelId as string),
      channelKind: channel?.kind ?? 'CONVENTION',
      authTier: channel?.authTier ?? 'UNAUTHENTICATED',
      firstDay: window.openDay,
      lastDay: window.closeDay,
      slots: 0,
      admissionCents: window.admissionCents,
      eventHazardPpm: window.eventHazardPpm,
      offers: window.offers,
      cancelled: true,
    });
  }

  return sorted(
    Array.from(rows.values()),
    chain(
      byNumber<CalendarRow>((row) => row.firstDay),
      byString<CalendarRow>((row) => row.key),
    ),
  );
}

/* -------------------------------------------------------------- heat strip */

interface HeatCell {
  readonly key: string;
  readonly label: string;
  readonly reachable: number;
  readonly events: number;
}

/** The next twelve month keys from the world clock. UTC, integer, no Intl. */
function nextMonths(count: number): readonly { key: string; day: EpochDay }[] {
  const iso = toISODate(NOW);
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7));
  const out: { key: string; day: EpochDay }[] = [];
  for (let i = 0; i < count; i += 1) {
    const index = month - 1 + i;
    const y = year + Math.floor(index / 12);
    const m = (index % 12) + 1;
    const key = `${y}-${String(m).padStart(2, '0')}`;
    out.push({ key, day: toEpochDay(`${key}-01`) });
  }
  return out;
}

/**
 * How many still-needed signatures are reachable each month.
 *
 * "Still needed" is counted from ABSENT cells on items the desk actually holds,
 * not from a wishlist. A signer offered twice in one month is counted once: the
 * question is whether the signature is obtainable, not how many queues exist.
 */
function heatCells(rows: readonly CalendarRow[]): readonly HeatCell[] {
  const byMonth = new Map<string, { signers: Set<SignerId>; events: Set<string> }>();
  for (const row of rows) {
    if (row.cancelled) continue;
    const bucket =
      byMonth.get(row.monthKey) ?? { signers: new Set<SignerId>(), events: new Set<string>() };
    bucket.events.add(row.eventId);
    for (const offer of row.offers) bucket.signers.add(offer.signerId);
    byMonth.set(row.monthKey, bucket);
  }

  return nextMonths(HEAT_MONTHS).map((month, index) => {
    const bucket = byMonth.get(month.key);
    let reachable = 0;
    if (bucket !== undefined) {
      for (const id of bucket.signers) {
        const signer = signerById(id);
        if (signer !== undefined) reachable += missingFromCount(signer);
      }
    }
    const parts = formatMonthYear(month.day).split(' ');
    const showYear = index === 0 || month.key.endsWith('-01');
    return {
      key: month.key,
      label: showYear ? `${parts[0]} ${parts[1].slice(2)}` : parts[0],
      reachable,
      events: bucket === undefined ? 0 : bucket.events.size,
    };
  });
}

const HEAT_X = 44;
const HEAT_Y = 30;
const HEAT_W = 56;
const HEAT_H = 46;
const HEAT_GAP = 4;

function CoverageStrip({ cells }: { cells: readonly HeatCell[] }) {
  const peak = Math.max(1, ...cells.map((cell) => cell.reachable));
  const total = cells.reduce((sum, cell) => sum + cell.reachable, 0);

  return (
    <figure>
      <div className="w-full max-w-full overflow-x-auto rounded-sm border border-rule bg-paper-raised">
        <svg
          viewBox="0 0 784 128"
          role="img"
          aria-label={`Coverage heat strip. Across the next twelve months, ${total} still-needed signatures are reachable in total, peaking at ${peak} in a single month.`}
          className="block h-auto w-full min-w-[620px]"
        >
          <title>Still-needed signatures reachable each month</title>

          <text
            x={HEAT_X - 8}
            y={HEAT_Y + HEAT_H / 2 - 4}
            textAnchor="end"
            fontSize={9}
            fontFamily="ui-monospace, monospace"
            fill="var(--ink-faint)"
          >
            REACH
          </text>

          {cells.map((cell, i) => {
            const x = HEAT_X + i * (HEAT_W + HEAT_GAP);
            const intensity =
              cell.reachable === 0 ? 0 : Math.round((0.16 + 0.84 * (cell.reachable / peak)) * 100) / 100;
            return (
              <g key={cell.key}>
                <text
                  x={x + HEAT_W / 2}
                  y={HEAT_Y - 8}
                  textAnchor="middle"
                  fontSize={11}
                  fontFamily="ui-monospace, monospace"
                  fill={cell.reachable === 0 ? 'var(--ink-faint)' : 'var(--ink)'}
                >
                  {cell.reachable}
                </text>
                <rect
                  x={x}
                  y={HEAT_Y}
                  width={HEAT_W}
                  height={HEAT_H}
                  fill={cell.reachable === 0 ? 'var(--paper-sunken)' : 'var(--accent)'}
                  fillOpacity={cell.reachable === 0 ? 1 : intensity}
                  stroke="var(--rule-strong)"
                  strokeWidth={1}
                />
                <text
                  x={x + HEAT_W / 2}
                  y={HEAT_Y + HEAT_H + 15}
                  textAnchor="middle"
                  fontSize={10}
                  fontFamily="ui-monospace, monospace"
                  letterSpacing="0.6"
                  fill="var(--ink-muted)"
                >
                  {cell.label.toUpperCase()}
                </text>
                <text
                  x={x + HEAT_W / 2}
                  y={HEAT_Y + HEAT_H + 28}
                  textAnchor="middle"
                  fontSize={9}
                  fontFamily="ui-monospace, monospace"
                  fill="var(--ink-faint)"
                >
                  {cell.events === 0 ? 'none' : `${cell.events} ev`}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <figcaption className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-muted">
        <span>
          Each column is one month. The number above it is how many signatures the book still needs
          that are obtainable somewhere that month; the shade is that count against the busiest
          month. A pale column is a month in which the book cannot make progress.
        </span>
        <SimBadge />
      </figcaption>
    </figure>
  );
}

/* ---------------------------------------------------------------- columns */

const TIER_TONE = {
  WITNESSED: 'positive',
  OPINION: 'caution',
  UNAUTHENTICATED: 'negative',
} as const;

const COLUMNS: readonly DirectoryColumn<CalendarRow>[] = [
  {
    key: 'event',
    header: 'Event',
    cellClassName: 'min-w-[15rem] max-w-[22rem] whitespace-normal',
    render: (row) => (
      <>
        <span className={row.cancelled ? 'font-medium text-ink-faint line-through' : 'font-medium'}>
          {row.name}
        </span>
        {row.cancelled ? (
          <Badge variant="negative" className="ml-2 align-middle">
            Cancelled
          </Badge>
        ) : null}
        <span className="mt-0.5 block text-xs text-ink-muted">{row.city}</span>
      </>
    ),
  },
  {
    key: 'channel',
    header: 'Channel',
    cellClassName: 'min-w-[12rem] whitespace-normal',
    render: (row) => (
      <>
        <span>{row.channelName}</span>
        <span className="mt-0.5 block text-xs text-ink-muted">{enumLabel(row.channelKind)}</span>
      </>
    ),
  },
  {
    key: 'tier',
    header: 'Tier',
    render: (row) => <Badge variant={TIER_TONE[row.authTier]}>{enumLabel(row.authTier)}</Badge>,
  },
  {
    key: 'dates',
    header: 'Dates',
    cellClassName: 'whitespace-nowrap',
    render: (row) => (
      <span className="tnum">
        <DateShort day={row.firstDay} />
        {row.lastDay !== row.firstDay ? (
          <>
            {' '}
            &ndash; <DateShort day={row.lastDay} />
          </>
        ) : null}
      </span>
    ),
  },
  {
    key: 'slots',
    header: 'Slots',
    numeric: true,
    render: (row) =>
      row.cancelled ? <span className="text-ink-faint">&mdash;</span> : row.slots,
  },
  {
    key: 'admission',
    header: 'Admission',
    numeric: true,
    render: (row) =>
      row.admissionCents === 0 ? (
        <span className="text-ink-faint">&mdash;</span>
      ) : (
        <MoneyShort cents={row.admissionCents} />
      ),
  },
  {
    key: 'hazard',
    header: 'Event hazard',
    numeric: true,
    render: (row) => <Pct ppm={row.eventHazardPpm} className="text-ink-muted" />,
  },
  {
    key: 'roster',
    header: 'Roster and fees',
    cellClassName: 'min-w-[24rem] max-w-[40rem] whitespace-normal',
    render: (row) =>
      row.offers.length === 0 ? (
        <span className="text-ink-faint">No signers offered</span>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {row.offers.map((offer) => {
            const signer = signerById(offer.signerId);
            return (
              <li key={offer.signerId as string}>
                <Link
                  href={routeHref(`/signers/${offer.signerId as string}`)}
                  className="inline-flex items-baseline gap-1.5 rounded-xs border border-rule bg-paper-sunken px-1.5 py-0.5 text-xs no-underline hover:border-accent hover:text-accent-ink"
                >
                  <span>{signer?.name ?? (offer.signerId as string)}</span>
                  <MoneyShort cents={offer.feeCents} className="text-ink-muted" />
                  {offer.formatSurchargeCents > 0 ? (
                    <span className="tnum text-ink-faint">
                      +<MoneyShort cents={offer.formatSurchargeCents} />
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      ),
  },
];

const KIND_OPTIONS = [
  { key: 'CONVENTION', label: 'Convention' },
  { key: 'PRIVATE_SIGNING', label: 'Private signing' },
  { key: 'MAIL_IN', label: 'Mail-in' },
  { key: 'AGENT_MAIL', label: 'Agent mail' },
] as const;

/* -------------------------------------------------------------------- page */

export default async function CalendarPage({ searchParams }: PageProps<'/calendar'>) {
  const query = await searchParams;
  const rows = calendarRows();

  const { visible, filters } = applyFilter(rows, {
    basePath: '/calendar',
    param: 'kind',
    active: firstParam(query.kind),
    allLabel: 'All channels',
    options: KIND_OPTIONS.map((option) => ({ key: option.key, label: option.label })),
    match: (row, key) => row.channelKind === key,
  });

  const buckets: { key: string; title: string; rows: CalendarRow[] }[] = [];
  for (const row of visible) {
    const last = buckets[buckets.length - 1];
    if (last !== undefined && last.key === row.monthKey) {
      last.rows.push(row);
      continue;
    }
    buckets.push({ key: row.monthKey, title: formatMonthYear(row.firstDay), rows: [row] });
  }

  const groups: readonly DirectoryGroup<CalendarRow>[] = buckets.map((bucket) => {
    const cancelled = bucket.rows.filter((row) => row.cancelled).length;
    const slots = bucket.rows.reduce((sum, row) => sum + row.slots, 0);
    return {
      key: bucket.key,
      title: bucket.title,
      rows: bucket.rows,
      meta: `${bucket.rows.length} event${bucket.rows.length === 1 ? '' : 's'} · ${slots} slots`,
      note:
        cancelled > 0
          ? `${cancelled} event${cancelled === 1 ? ' in this month has' : 's in this month have'} been cancelled. Shown struck through, and excluded from every plan — but kept on the calendar, because Case Replay has to be able to reconstruct the plan that existed before the notice went out.`
          : undefined,
    };
  });

  const cells = heatCells(rows);
  const distinctSigners = new Set<string>();
  for (const row of rows) {
    if (row.cancelled) continue;
    for (const offer of row.offers) distinctSigners.add(offer.signerId as string);
  }
  const totalSlots = rows.reduce((sum, row) => sum + row.slots, 0);
  const cancelledCount = new Set(
    rows.filter((row) => row.cancelled).map((row) => row.eventId),
  ).size;
  const liveEvents = new Set(
    rows.filter((row) => !row.cancelled).map((row) => row.eventId),
  ).size;

  return (
    <DirectoryPage<CalendarRow>
      eyebrow="Signing calendar"
      title="Where the missing signatures will physically be, and when"
      description={
        <>
          <p>
            Every opportunity on the {HORIZON_DAYS}-day planning horizon, grouped by month. A
            convention day, a week of a send-in window and a brokered afternoon are all the same
            thing to the planner: a fixed interval during which named people can be reached through
            one channel, at a stated fee.
          </p>
          <p className="mt-2.5">
            Slot counts are the discrete instances the solver sees — one per convention day-half,
            one per week of a flexible mail-in window.
          </p>
        </>
      }
      filterLabel="Filter the calendar by channel kind"
      filters={filters}
      lede={
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label="Events on the horizon" value={liveEvents} />
          <StatTile
            label="Bookable slots"
            value={totalSlots}
            footnote="Convention day-halves plus weekly mail-in instances."
          />
          <StatTile
            label="Signers reachable"
            value={distinctSigners.size}
            footnote="Distinct signers offered at least once inside the horizon."
          />
          <StatTile
            label="Cancelled"
            value={cancelledCount}
            deltaTone="negative"
            footnote="Left visible on purpose. A calendar that hides a cancellation is worse than none."
          />
        </div>
      }
      figure={<CoverageStrip cells={cells} />}
      tableTitle="Signing calendar"
      caption="Signing opportunities by month, with channel, dates, admission and roster fees"
      columns={COLUMNS}
      rows={visible}
      groups={groups}
      rowKey={(row) => row.key}
      rowClassName={(row) => (row.cancelled ? 'bg-negative-soft/50' : undefined)}
      emptyTitle="Nothing on the calendar"
      emptyBody="No signing opportunity of this kind falls inside the planning horizon. Clear the filter to see the full calendar."
      footnote={
        <span className="inline-flex flex-wrap items-center gap-1.5">
          Fees are per signature and exclude travel, runner day rates, authentication and the
          buyer-side costs of the object itself. Event hazard is the correlated
          cancellation-and-capacity risk, charged once per event entered rather than once per day.{' '}
          <SimBadge />
        </span>
      }
    >
      <div className="mt-8">
        <Callout tone="caution" title="A month with no reach is not a quiet month">
          <p>
            The pale columns in the strip above are the expensive ones. A month in which no
            still-needed signature is obtainable is a month of carry, storage and custody exposure
            against a signer window that keeps narrowing regardless. Two consecutive pale months
            next to a window closing inside the year is how a completable item becomes a
            permanently partial one.
          </p>
        </Callout>
      </div>
    </DirectoryPage>
  );
}
