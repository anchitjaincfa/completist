import type { Metadata } from 'next';
import Link from 'next/link';

import { NOW } from '@/lib/data/views';
import { byNumber, byString, chain, sorted } from '@/lib/core/order';
import type { EpochDay } from '@/lib/core/time';
import type { SignerId } from '@/lib/core/ids';
import type { AuthTier, Channel, ChannelKind, SigningWindow } from '@/lib/domain/types';
import { eventById, signerById, windowsForChannel, world } from '@/lib/world';
import { Countdown, DateShort, MoneyShort, Pct, SimBadge } from '@/lib/ui/format';
import {
  Badge,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  CardTitle,
  StatTile,
} from '@/lib/ui/primitives';
import {
  applyFilter,
  Callout,
  DataTable,
  DirectoryPage,
  enumLabel,
  firstParam,
  routeHref,
  type DirectoryColumn,
} from '@/lib/ui/directory';

export const metadata: Metadata = {
  title: 'Channels',
  description:
    'The four ways a signature is obtained — convention floor, private signing, mail-in promoter, agent mail — with the authentication tier each one confers, its custody hazard, the windows it runs, and where it holds an exclusive lock on a signer.',
};

/* ------------------------------------------------------------ tier copy */

/**
 * The tier is a property of the CHANNEL, not of the promoter's reputation.
 * Stating it plainly is the point of this page: a send-in house with an
 * immaculate custody record still cannot produce a witnessed signature,
 * because nobody was in the room.
 */
const TIER_CONSEQUENCE: Readonly<Record<ChannelKind, string>> = {
  CONVENTION:
    'Witnessed. An authenticator stands at the table and watches the pen touch the object, so the signature carries the strongest tier available and the full tier factor on realised price.',
  PRIVATE_SIGNING:
    'Witnessed. The same standard as a floor signing, obtained in a booked room at roughly twice the fee — and with none of the queue risk, because the slot is guaranteed.',
  MAIL_IN:
    'Opinion only. However good the promoter, nobody watched the signature happen, so the letter is an after-the-fact judgement about handwriting. The object also leaves your hands for weeks.',
  AGENT_MAIL:
    'Unauthenticated by construction. No fee, no witness, no tier. A signature obtained this way is worth a fraction of the same signature obtained witnessed, and the item may simply not come back.',
};

const TIER_TONE: Readonly<Record<AuthTier, 'positive' | 'caution' | 'negative'>> = {
  WITNESSED: 'positive',
  OPINION: 'caution',
  UNAUTHENTICATED: 'negative',
};

/* -------------------------------------------------------------- channels */

interface ChannelRow {
  readonly channel: Channel;
  readonly windows: readonly SigningWindow[];
  readonly liveWindows: number;
  readonly exclusiveSigners: readonly SignerId[];
}

function channelRows(): readonly ChannelRow[] {
  const rows = world.channels.map<ChannelRow>((channel) => {
    const windows = windowsForChannel(channel.id);
    return {
      channel,
      windows,
      liveWindows: windows.filter(
        (w) => w.closeDay >= NOW && (w.cancelledAsOf === null || w.cancelledAsOf > NOW),
      ).length,
      exclusiveSigners: world.signers
        .filter((signer) => signer.exclusiveTo === channel.id)
        .map((signer) => signer.id),
    };
  });

  return sorted(
    rows,
    chain(
      byNumber<ChannelRow>((row) => (row.channel.authTier === 'WITNESSED' ? 0 : row.channel.authTier === 'OPINION' ? 1 : 2)),
      byNumber<ChannelRow>((row) => row.channel.custodyHazardPpm),
      byString<ChannelRow>((row) => row.channel.id as string),
    ),
  );
}

const COLUMNS: readonly DirectoryColumn<ChannelRow>[] = [
  {
    key: 'name',
    header: 'Channel',
    cellClassName: 'min-w-[13rem] max-w-[18rem] whitespace-normal',
    render: (row) => (
      <>
        <span className="font-medium">{row.channel.name}</span>
        <span className="mt-0.5 block text-xs text-ink-muted">{enumLabel(row.channel.kind)}</span>
      </>
    ),
  },
  {
    key: 'tier',
    header: 'Auth tier',
    render: (row) => (
      <Badge variant={TIER_TONE[row.channel.authTier]}>{enumLabel(row.channel.authTier)}</Badge>
    ),
  },
  {
    key: 'consequence',
    header: 'What that tier means',
    cellClassName: 'min-w-[24rem] max-w-[38rem] whitespace-normal leading-6 text-ink-muted',
    render: (row) => TIER_CONSEQUENCE[row.channel.kind],
  },
  {
    key: 'custody',
    header: 'Custody hazard',
    numeric: true,
    render: (row) => (
      <span className={row.channel.custodyHazardPpm > 10_000 ? 'text-negative' : undefined}>
        <Pct ppm={row.channel.custodyHazardPpm} />
      </span>
    ),
  },
  {
    key: 'windows',
    header: 'Windows',
    numeric: true,
    render: (row) => (
      <>
        {row.liveWindows}
        {row.windows.length !== row.liveWindows ? (
          <span className="ml-1 text-ink-faint">/ {row.windows.length}</span>
        ) : null}
      </>
    ),
  },
  {
    key: 'lock',
    header: 'Exclusive lock',
    cellClassName: 'min-w-[13rem] whitespace-normal',
    render: (row) =>
      row.exclusiveSigners.length === 0 ? (
        <span className="text-ink-faint">None</span>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {row.exclusiveSigners.map((id) => {
            const signer = signerById(id);
            return (
              <li key={id as string}>
                <Link
                  href={routeHref(`/signers/${id as string}`)}
                  className="inline-flex items-center rounded-xs border border-info/40 bg-info-soft px-1.5 py-0.5 text-xs text-info no-underline hover:border-info"
                >
                  {signer?.name ?? (id as string)}
                </Link>
              </li>
            );
          })}
        </ul>
      ),
  },
];

/* --------------------------------------------------------------- windows */

interface WindowRow {
  readonly window: SigningWindow;
  readonly name: string;
  readonly cancelled: boolean;
  readonly openDay: EpochDay;
}

const WINDOW_COLUMNS: readonly DirectoryColumn<WindowRow>[] = [
  {
    key: 'name',
    header: 'Window',
    cellClassName: 'min-w-[16rem] max-w-[26rem] whitespace-normal',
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
        <span className="mt-0.5 block text-xs text-ink-muted">{row.window.city}</span>
      </>
    ),
  },
  {
    key: 'shape',
    header: 'Shape',
    render: (row) => (
      <Badge variant="neutral">{row.window.flexible ? 'Flexible' : 'Fixed dates'}</Badge>
    ),
  },
  {
    key: 'opens',
    header: 'Opens',
    render: (row) => <DateShort day={row.window.openDay} />,
  },
  {
    key: 'closes',
    header: 'Closes',
    render: (row) => <DateShort day={row.window.closeDay} />,
  },
  {
    key: 'countdown',
    header: 'Opens in',
    numeric: true,
    render: (row) =>
      row.cancelled ? (
        <span className="text-ink-faint">&mdash;</span>
      ) : (
        <Countdown to={row.window.openDay} now={NOW} />
      ),
  },
  {
    key: 'processing',
    header: 'Turnaround',
    numeric: true,
    render: (row) =>
      row.window.processingDays === 0 ? (
        <span className="text-ink-faint">same day</span>
      ) : (
        `${row.window.processingDays} d`
      ),
  },
  {
    key: 'admission',
    header: 'Admission',
    numeric: true,
    render: (row) =>
      row.window.admissionCents === 0 ? (
        <span className="text-ink-faint">&mdash;</span>
      ) : (
        <MoneyShort cents={row.window.admissionCents} />
      ),
  },
  {
    key: 'hazard',
    header: 'Event hazard',
    numeric: true,
    render: (row) => <Pct ppm={row.window.eventHazardPpm} className="text-ink-muted" />,
  },
  {
    key: 'offers',
    header: 'Signers offered',
    cellClassName: 'min-w-[22rem] max-w-[38rem] whitespace-normal',
    render: (row) =>
      row.window.offers.length === 0 ? (
        <span className="text-ink-faint">No signers on this window</span>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {row.window.offers.map((offer) => {
            const signer = signerById(offer.signerId);
            return (
              <li key={offer.signerId as string}>
                <Link
                  href={routeHref(`/signers/${offer.signerId as string}`)}
                  className="inline-flex items-baseline gap-1.5 rounded-xs border border-rule bg-paper-sunken px-1.5 py-0.5 text-xs no-underline hover:border-accent hover:text-accent-ink"
                >
                  <span>{signer?.name ?? (offer.signerId as string)}</span>
                  <MoneyShort cents={offer.feeCents} className="text-ink-muted" />
                </Link>
              </li>
            );
          })}
        </ul>
      ),
  },
];

function windowRows(channel: Channel): readonly WindowRow[] {
  const rows = windowsForChannel(channel.id)
    .filter((window) => window.closeDay >= NOW)
    .map<WindowRow>((window) => ({
      window,
      name: eventById(window.id as string)?.name ?? (window.id as string),
      cancelled: window.cancelledAsOf !== null && window.cancelledAsOf <= NOW,
      openDay: window.openDay,
    }));
  return sorted(
    rows,
    chain(
      byNumber<WindowRow>((row) => row.openDay),
      byString<WindowRow>((row) => row.window.id as string),
    ),
  );
}

const KIND_OPTIONS = [
  { key: 'CONVENTION', label: 'Convention' },
  { key: 'PRIVATE_SIGNING', label: 'Private signing' },
  { key: 'MAIL_IN', label: 'Mail-in' },
  { key: 'AGENT_MAIL', label: 'Agent mail' },
] as const;

/* -------------------------------------------------------------------- page */

export default async function ChannelsPage({ searchParams }: PageProps<'/channels'>) {
  const query = await searchParams;
  const rows = channelRows();

  const { visible, filters } = applyFilter(rows, {
    basePath: '/channels',
    param: 'kind',
    active: firstParam(query.kind),
    allLabel: 'All channels',
    options: KIND_OPTIONS.map((option) => ({ key: option.key, label: option.label })),
    match: (row, key) => row.channel.kind === key,
  });

  const witnessed = rows.filter((row) => row.channel.authTier === 'WITNESSED').length;
  const locks = rows.reduce((sum, row) => sum + row.exclusiveSigners.length, 0);
  const worstCustody = sorted(
    rows,
    byNumber<ChannelRow>((row) => -row.channel.custodyHazardPpm),
  )[0];

  return (
    <DirectoryPage<ChannelRow>
      eyebrow="Supply channels"
      title="A send-in service and a convention table are not competitors"
      description={
        <>
          <p>
            They are different supply channels for the same signature, and they differ on four axes
            that all end up in the price: what the signature costs, how long the object is out of
            your hands, how likely it is to come back, and — the one nobody discloses plainly — what
            authentication tier the signature carries afterwards.
          </p>
          <p className="mt-2.5">
            The tier is not a quality judgement about the promoter. It is a fact about who was in
            the room.
          </p>
        </>
      }
      filterLabel="Filter channels by kind"
      filters={filters}
      lede={
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label="Channels" value={rows.length} />
          <StatTile
            label="Witnessed-tier channels"
            value={witnessed}
            footnote="Conventions and brokered private sessions. Everything else is opinion or worse."
          />
          <StatTile
            label="Exclusive locks"
            value={locks}
            deltaTone="negative"
            footnote="Signers reachable through exactly one channel, at any price."
          />
          <StatTile
            label="Worst custody hazard"
            value={<Pct ppm={worstCustody.channel.custodyHazardPpm} />}
            deltaTone="negative"
            footnote={
              <span className="inline-flex flex-wrap items-center gap-1.5">
                {worstCustody.channel.name}. <SimBadge />
              </span>
            }
          />
        </div>
      }
      tableTitle="Channel directory"
      tableMeta={`${visible.length} of ${rows.length}`}
      caption="Supply channels with authentication tier, custody hazard, window count and exclusive locks"
      columns={COLUMNS}
      rows={visible}
      rowKey={(row) => row.channel.id as string}
      rowClassName={(row) =>
        row.channel.authTier === 'UNAUTHENTICATED' ? 'bg-negative-soft/40' : undefined
      }
      emptyTitle="No channels of that kind"
      emptyBody="The simulated world runs no channel of this kind. Clear the filter to see all eight."
      footnote={
        <span className="inline-flex flex-wrap items-center gap-1.5">
          Custody hazard is the probability the object is lost or damaged while in that
          channel&rsquo;s hands, per engagement. It enters plan cost as expected monetary loss
          against the declared insured value. <SimBadge />
        </span>
      }
    >
      <div className="mt-8">
        <Callout tone="negative" title="An exclusive is a wall, not a toll">
          <p>
            Where a signer is locked to one channel, that channel is the only route to the
            signature. There is no premium that buys around it and no broker who can arrange it
            anyway. Two differently-locked signers inside one recognized set means the same physical
            object must be shipped twice, to two promoters, with two custody exposures and two
            turnarounds — which is usually what turns a plausible plan into one that runs past the
            deadline.
          </p>
        </Callout>
      </div>

      <section aria-label="Windows by channel" className="mt-10">
        <h2 className="font-display text-xl leading-tight font-semibold text-ink">
          Windows each channel runs
        </h2>
        <p className="mt-2 max-w-prose text-sm leading-6 text-ink-muted">
          The base windows as authored, before expansion. A fixed window becomes one opportunity per
          convention day-half; a flexible one becomes a shippable instance per week. Only windows
          that have not already closed are listed.
        </p>

        {visible.map((row) => {
          const windows = windowRows(row.channel);
          return (
            <Card key={row.channel.id as string} className="mt-6" ariaLabel={row.channel.name}>
              <CardHeader>
                <CardTitle>{row.channel.name}</CardTitle>
                <Badge variant={TIER_TONE[row.channel.authTier]}>
                  {enumLabel(row.channel.authTier)}
                </Badge>
              </CardHeader>
              <CardBody>
                <p className="max-w-prose leading-6 text-ink-muted">{row.channel.blurb}</p>
              </CardBody>
              {windows.length === 0 ? (
                <CardBody className="border-t border-rule text-ink-faint">
                  No open windows on this channel inside the simulated world.
                </CardBody>
              ) : (
                <DataTable
                  columns={WINDOW_COLUMNS}
                  rows={windows}
                  rowKey={(windowRow) => windowRow.window.id as string}
                  rowClassName={(windowRow) =>
                    windowRow.cancelled ? 'bg-negative-soft/50' : undefined
                  }
                  caption={`Windows run by ${row.channel.name}`}
                />
              )}
              <CardFooter>
                {row.exclusiveSigners.length === 0
                  ? 'No exclusive lock on this channel.'
                  : `Holds an exclusive lock on ${row.exclusiveSigners.length} signer${row.exclusiveSigners.length === 1 ? '' : 's'}: no other channel can produce that signature while the exclusive runs.`}
              </CardFooter>
            </Card>
          );
        })}
      </section>
    </DirectoryPage>
  );
}
