import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { NOW } from '@/lib/data/views';
import { byNumber, byString, chain, sorted } from '@/lib/core/order';
import { dayOfSlot } from '@/lib/core/time';
import type { EpochDay } from '@/lib/core/time';
import type { Cents } from '@/lib/core/money';
import type { Item, Property, RecognizedSet, Signer } from '@/lib/domain/types';
import { expandWorld } from '@/lib/engine/expand';
import { channelById, eventById, propertyById, signerById, world } from '@/lib/world';
import { DateShort, DateText, Money, MoneyShort, Pct, SimBadge } from '@/lib/ui/format';
import { Badge } from '@/lib/ui/primitives';
import {
  Callout,
  DetailPage,
  enumLabel,
  relatedSection,
  routeHref,
  type DetailSection,
  type DirectoryColumn,
} from '@/lib/ui/directory';

import {
  exclusiveChannelName,
  isClosed,
  missingFromCount,
  STATUS_LABEL,
  STATUS_TONE,
  WindowCell,
} from '../signer-window';

/* --------------------------------------------------------------- metadata */

/**
 * Every signer is prerendered, and nothing outside that list exists.
 * `dynamicParams = false` turns an unknown id into a real 404 rather than a
 * cached not-found page served with a 200 — which reads as a working page to
 * anything that checks status codes.
 */
export const dynamicParams = false;

export function generateStaticParams() {
  return world.signers.map((signer) => ({ signerId: signer.id as string }));
}

export async function generateMetadata({
  params,
}: PageProps<'/signers/[signerId]'>): Promise<Metadata> {
  const { signerId } = await params;
  const signer = world.signers.find((s) => (s.id as string) === signerId);
  if (!signer) return { title: 'Signer not found' };
  return {
    title: signer.name,
    description: `${signer.name} — ${STATUS_LABEL[signer.status]}. Window status, fee, refusal hazard, the recognized sets that need this signature, and the items in the book still waiting on it. Simulated.`,
  };
}

/* ------------------------------------------------------------ event rows */

interface EventRow {
  readonly key: string;
  readonly name: string;
  readonly city: string;
  readonly channelName: string;
  readonly channelKind: string;
  readonly authTier: string;
  readonly firstDay: EpochDay;
  readonly lastDay: EpochDay;
  readonly instances: number;
  readonly feeCents: Cents;
  readonly surchargeCents: Cents;
  readonly admissionCents: Cents;
}

/**
 * One row per EVENT, not per expanded instance.
 *
 * `expand()` turns a six-week mail-in window into eight discrete instances and
 * a three-day convention into three. That granularity is what the solver needs
 * and it is noise to a reader, so the instances are folded back up here and the
 * count is shown instead.
 */
function upcomingEvents(signer: Signer): readonly EventRow[] {
  const rows = new Map<string, EventRow>();

  for (const opportunity of expandWorld(world, NOW)) {
    const offer = opportunity.offers.find((o) => o.signerId === signer.id);
    if (offer === undefined) continue;

    const key = opportunity.eventId as string;
    const startDay = dayOfSlot(opportunity.startSlot);
    const endDay = dayOfSlot(opportunity.endSlot);
    const existing = rows.get(key);

    if (existing !== undefined) {
      rows.set(key, {
        ...existing,
        instances: existing.instances + 1,
        firstDay: Math.min(existing.firstDay, startDay),
        lastDay: Math.max(existing.lastDay, endDay),
      });
      continue;
    }

    const channel = channelById(opportunity.channelId);
    const event = eventById(key);
    rows.set(key, {
      key,
      name: event?.name ?? opportunity.label,
      city: opportunity.city,
      channelName: channel?.name ?? (opportunity.channelId as string),
      channelKind: channel ? enumLabel(channel.kind) : 'Unknown',
      authTier: channel ? enumLabel(channel.authTier) : 'Unknown',
      firstDay: startDay,
      lastDay: endDay,
      instances: 1,
      feeCents: offer.feeCents,
      surchargeCents: offer.formatSurchargeCents,
      admissionCents: opportunity.admissionCents,
    });
  }

  return sorted(
    Array.from(rows.values()),
    chain(
      byNumber<EventRow>((row) => row.firstDay),
      byString<EventRow>((row) => row.key),
    ),
  );
}

/* ----------------------------------------------------------------- columns */

const EVENT_COLUMNS: readonly DirectoryColumn<EventRow>[] = [
  {
    key: 'event',
    header: 'Opportunity',
    cellClassName: 'min-w-[15rem] max-w-[24rem] whitespace-normal',
    render: (row) => (
      <>
        <span className="font-medium">{row.name}</span>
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
        <span className="mt-0.5 block text-xs text-ink-muted">{row.channelKind}</span>
      </>
    ),
  },
  {
    key: 'tier',
    header: 'Tier obtained',
    render: (row) => (
      <Badge variant={row.authTier === 'Witnessed' ? 'positive' : row.authTier === 'Opinion' ? 'caution' : 'negative'}>
        {row.authTier}
      </Badge>
    ),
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
    key: 'instances',
    header: 'Slots',
    numeric: true,
    render: (row) => row.instances,
  },
  { key: 'fee', header: 'Fee', numeric: true, render: (row) => <MoneyShort cents={row.feeCents} /> },
  {
    key: 'surcharge',
    header: 'Format surcharge',
    numeric: true,
    render: (row) =>
      row.surchargeCents === 0 ? (
        <span className="text-ink-faint">&mdash;</span>
      ) : (
        <MoneyShort cents={row.surchargeCents} />
      ),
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
];

const PROPERTY_COLUMNS: readonly DirectoryColumn<Property>[] = [
  {
    key: 'title',
    header: 'Property',
    cellClassName: 'min-w-[14rem] max-w-[22rem] whitespace-normal',
    render: (property) => <span className="font-medium">{property.title}</span>,
  },
  { key: 'year', header: 'Year', numeric: true, render: (property) => property.year },
  { key: 'kind', header: 'Kind', render: (property) => enumLabel(property.kind) },
  {
    key: 'roster',
    header: 'Credited roster',
    numeric: true,
    render: (property) => property.roster.length,
  },
  {
    key: 'blurb',
    header: 'Note',
    cellClassName: 'min-w-[20rem] max-w-[34rem] whitespace-normal leading-6 text-ink-muted',
    render: (property) => property.blurb,
  },
];

const SET_COLUMNS: readonly DirectoryColumn<RecognizedSet>[] = [
  {
    key: 'name',
    header: 'Recognized set',
    cellClassName: 'min-w-[12rem] whitespace-normal',
    render: (set) => <span className="font-medium">{set.name}</span>,
  },
  {
    key: 'property',
    header: 'Property',
    cellClassName: 'min-w-[12rem] whitespace-normal',
    render: (set) => propertyById(set.propertyId)?.title ?? (set.propertyId as string),
  },
  { key: 'members', header: 'Members', numeric: true, render: (set) => set.members.length },
  {
    key: 'closed',
    header: 'Closed members',
    numeric: true,
    render: (set) => {
      const shut = set.members.filter((member) => {
        const s = signerById(member);
        return s !== undefined && isClosed(s);
      }).length;
      return shut === 0 ? (
        <span className="text-ink-faint">&mdash;</span>
      ) : (
        <span className="text-negative">{shut}</span>
      );
    },
  },
  {
    key: 'premium',
    header: 'Closure premium',
    numeric: true,
    render: (set) => <MoneyShort cents={set.closurePremiumCents} />,
  },
  {
    key: 'blurb',
    header: 'Why the market quotes it',
    cellClassName: 'min-w-[20rem] max-w-[34rem] whitespace-normal leading-6 text-ink-muted',
    render: (set) => set.blurb,
  },
];

const ITEM_COLUMNS: readonly DirectoryColumn<Item>[] = [
  {
    key: 'title',
    header: 'Item',
    cellClassName: 'min-w-[18rem] max-w-[30rem] whitespace-normal',
    render: (item) => <span className="font-medium">{item.title}</span>,
  },
  {
    key: 'property',
    header: 'Property',
    cellClassName: 'min-w-[11rem] whitespace-normal',
    render: (item) => propertyById(item.propertyId)?.title ?? (item.propertyId as string),
  },
  { key: 'format', header: 'Format', render: (item) => enumLabel(item.format) },
  { key: 'condition', header: 'Condition', render: (item) => enumLabel(item.objectCondition) },
  {
    key: 'signed',
    header: 'Signatures present',
    numeric: true,
    render: (item) => item.cells.filter((cell) => cell.presence !== 'ABSENT').length,
  },
  {
    key: 'ceiling',
    header: 'Market ceiling',
    numeric: true,
    render: (item) => <MoneyShort cents={item.marketCeilingCents} />,
  },
];

/* -------------------------------------------------------------------- page */

export default async function SignerDetailPage({ params }: PageProps<'/signers/[signerId]'>) {
  const { signerId } = await params;
  const signer = world.signers.find((s) => (s.id as string) === signerId);
  if (signer === undefined) notFound();

  const properties = sorted(
    world.properties.filter((property) => property.roster.includes(signer.id)),
    chain(
      byNumber<Property>((property) => property.year),
      byString<Property>((property) => property.id as string),
    ),
  );

  const sets = sorted(
    world.sets.filter((set) => set.members.includes(signer.id)),
    chain(
      byString<RecognizedSet>((set) => set.name),
      byString<RecognizedSet>((set) => set.id as string),
    ),
  );

  const events = upcomingEvents(signer);

  const missingFrom = sorted(
    world.items.filter((item) =>
      item.cells.some((cell) => cell.signerId === signer.id && cell.presence === 'ABSENT'),
    ),
    chain(
      byString<Item>((item) => item.title),
      byString<Item>((item) => item.id as string),
    ),
  );

  const closed = isClosed(signer);
  const exclusive = exclusiveChannelName(signer);

  const sections: DetailSection[] = [
    relatedSection<EventRow>({
      id: 'opportunities',
      title: 'Upcoming signing opportunities',
      caption: `Signing opportunities offering ${signer.name} over the planning horizon`,
      columns: EVENT_COLUMNS,
      rows: events,
      rowKey: (row) => row.key,
      emptyTitle: closed ? 'There is no next opportunity' : 'Nothing on the horizon',
      emptyBody: closed ? (
        <p>
          {signer.name} does not sign. There is no convention, no send-in programme and no brokered
          session that produces this signature, now or later.
        </p>
      ) : (
        <p>
          No window inside the planning horizon offers {signer.name}. That is a scheduling gap
          rather than a closed door — a new window can still be announced.
        </p>
      ),
      footnote:
        'Slots are the discrete instances the planner sees: one per convention day-half, one per week of a flexible mail-in window. Fees exclude travel, runner day rates and authentication.',
    }),
    relatedSection<RecognizedSet>({
      id: 'sets',
      title: 'Recognized sets that need this signature',
      caption: `Recognized sets with ${signer.name} as a member`,
      columns: SET_COLUMNS,
      rows: sets,
      rowKey: (set) => set.id as string,
      emptyTitle: 'Not a member of any quoted set',
      emptyBody: (
        <p>
          The market does not price a set that includes {signer.name}. The signature still carries
          standalone value; it just is not part of a closure the market pays a premium for.
        </p>
      ),
      footnote:
        'The closure premium is paid only at exact closure of the set. One member short pays nothing of it.',
    }),
    relatedSection<Property>({
      id: 'properties',
      title: 'Properties they appear in',
      caption: `Properties crediting ${signer.name}`,
      columns: PROPERTY_COLUMNS,
      rows: properties,
      rowKey: (property) => property.id as string,
      emptyTitle: 'No credited property',
      emptyBody: <p>This signer is not on any property roster in the simulated world.</p>,
    }),
    relatedSection<Item>({
      id: 'missing',
      title: 'Items in the book missing this signature',
      caption: `Items held in the book with an absent cell for ${signer.name}`,
      columns: ITEM_COLUMNS,
      rows: missingFrom,
      rowKey: (item) => item.id as string,
      emptyTitle: 'Nothing in the book is waiting on this signature',
      emptyBody: (
        <p>
          Every item the desk holds either has this signature or does not have a position for it.
        </p>
      ),
      footnote: closed
        ? 'Every row above is permanently incomplete against any set this signer belongs to.'
        : undefined,
    }),
  ];

  return (
    <DetailPage
      backHref="/signers"
      backLabel="All signers"
      eyebrow={`${enumLabel(signer.tier)} · ${STATUS_LABEL[signer.status]}`}
      title={signer.name}
      description={<p>{signer.notes}</p>}
      badges={
        <>
          <Badge variant={STATUS_TONE[signer.status]}>{STATUS_LABEL[signer.status]}</Badge>
          <Badge variant={signer.tier === 'GRAIL' ? 'info' : 'neutral'}>
            {enumLabel(signer.tier)}
          </Badge>
          <WindowCell signer={signer} />
          <SimBadge />
        </>
      }
      callout={
        <div className="flex flex-col gap-3">
          {closed ? (
            <Callout tone="negative" title="This window is shut permanently">
              <p>
                {signer.name} is {STATUS_LABEL[signer.status].toLowerCase()}
                {signer.windowClosedOn !== null ? (
                  <>
                    {' '}
                    as of <DateText day={signer.windowClosedOn} />
                  </>
                ) : null}
                . Any recognized set that includes this signature{' '}
                <strong>can never be completed</strong> — not at a higher fee, not through a private
                broker, not with more time. The only complete examples that will ever exist already
                exist.
              </p>
              <p className="mt-2">
                That is the whole reason a complete example carries a scarcity premium. The
                population of finished sets is now fixed and can only shrink as items are damaged or
                lost, while the population of permanently-partial ones cannot fall.
              </p>
            </Callout>
          ) : null}

          {signer.status === 'EXCLUSIVE_ONLY' && exclusive !== null ? (
            <Callout tone="info" title="Exclusivity is a constraint, not a price">
              <p>
                Every signature from {signer.name} must pass through <strong>{exclusive}</strong>.
                This is not a premium to be paid around: no convention appearance, no rival promoter
                and no budget produces this signature while the exclusive runs. It shows up in the
                planner as a hard feasibility constraint, and it is why a set combining two
                differently-locked signers can need two separate shipments of the same object.
              </p>
            </Callout>
          ) : null}

          {signer.status === 'PRIVATE_ONLY' ? (
            <Callout tone="info" title="Brokered sessions only">
              <p>
                {signer.name} does not work a public floor. The signature exists only through a
                brokered private session, which means a scheduled date, a capped item count and a
                fee roughly twice the convention rate — with none of the queue risk.
              </p>
            </Callout>
          ) : null}

          {signer.status === 'HEALTH_LIMITED' && signer.windowClosedOn !== null ? (
            <Callout tone="caution" title="A narrowing window">
              <p>
                Appearances are curtailed and representation has confirmed no bookings past{' '}
                <DateText day={signer.windowClosedOn} />. Treat every opportunity below as one of a
                finite, shrinking number rather than as a recurring option.
              </p>
            </Callout>
          ) : null}
        </div>
      }
      attributes={[
        {
          term: 'Window',
          value: <WindowCell signer={signer} />,
        },
        {
          term: 'Status',
          value: (
            <>
              <Badge variant={STATUS_TONE[signer.status]}>{STATUS_LABEL[signer.status]}</Badge>
              {signer.windowClosedOn !== null ? (
                <span className="ml-2 text-ink-muted">
                  window date <DateText day={signer.windowClosedOn} />
                </span>
              ) : null}
            </>
          ),
        },
        { term: 'Tier', value: enumLabel(signer.tier) },
        {
          term: 'Typical fee',
          value:
            signer.typicalFeeCents === 0 ? (
              <span className="text-ink-muted">
                Not quotable. A fee implies a bookable appearance, and there is none.
              </span>
            ) : (
              <Money cents={signer.typicalFeeCents} />
            ),
        },
        {
          term: 'Refusal hazard',
          value: (
            <>
              <Pct ppm={signer.refusalHazardPpm} />
              <span className="ml-2 text-ink-muted">
                reported, never optimised away — a refusal is recoverable and costs time and money,
                not the item
              </span>
            </>
          ),
        },
        {
          term: 'Standalone value',
          value: (
            <>
              <Money cents={signer.standaloneValueCents} />
              <span className="ml-2 text-ink-muted">
                pre-tier marginal value on a mid-grade object
              </span>
            </>
          ),
        },
        {
          term: 'Exclusive channel',
          value:
            exclusive !== null ? (
              <span className="text-ink">{exclusive}</span>
            ) : (
              <span className="text-ink-muted">None</span>
            ),
        },
        {
          term: 'Declines formats',
          value:
            signer.declinesFormats.length === 0 ? (
              <span className="text-ink-muted">None on record</span>
            ) : (
              <span className="flex flex-wrap gap-1.5">
                {signer.declinesFormats.map((format) => (
                  <Badge key={format} variant="negative">
                    {enumLabel(format)}
                  </Badge>
                ))}
              </span>
            ),
        },
        {
          term: 'Personalisation',
          value: signer.refusesPersonalisation ? (
            <span>Refuses inscriptions and personalisations without exception.</span>
          ) : (
            <span className="text-ink-muted">Will inscribe on request.</span>
          ),
        },
        {
          term: 'Missing from',
          value: (
            <>
              {missingFromCount(signer)} item{missingFromCount(signer) === 1 ? '' : 's'} in the book
              <span className="ml-2 text-ink-muted">
                counted from absent cells, not from wishlists
              </span>
            </>
          ),
        },
        {
          term: 'Identifier',
          value: <span className="font-mono text-xs">{signer.id as string}</span>,
        },
        { term: 'Desk note', value: signer.notes },
      ]}
      sections={sections}
      footer={
        <p className="max-w-prose text-xs leading-5 text-ink-faint">
          {signer.name} is an invented person. The fee, hazard, schedule and window date above
          describe nobody, and the opportunities listed are generated windows in a simulated
          calendar.{' '}
          <Link
            href="/methodology"
            className="text-accent-ink underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
          >
            What is calibrated, and what is not
          </Link>
          .
        </p>
      }
    />
  );
}
