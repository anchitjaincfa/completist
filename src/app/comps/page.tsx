import type { Metadata } from 'next';

import { byNumber, byString, chain, desc, sorted } from '@/lib/core/order';
import { formatCentsShort, type Cents } from '@/lib/core/money';
import type { Comp, Property } from '@/lib/domain/types';
import { propertyById, setById, world } from '@/lib/world';
import { DateShort, MoneyShort, SimBadge } from '@/lib/ui/format';
import { Badge, StatTile } from '@/lib/ui/primitives';
import {
  applyFilter,
  Callout,
  DirectoryPage,
  enumLabel,
  firstParam,
  type DirectoryColumn,
} from '@/lib/ui/directory';

export const metadata: Metadata = {
  title: 'Comparable sales',
  description:
    'Every comparable sale in the simulated file: property, set, format, sold date, house, hammer, signature count, authentication tier and object condition — plus a scatter of hammer against signature count.',
};

const TIER_TONE = {
  WITNESSED: 'positive',
  OPINION: 'caution',
  UNAUTHENTICATED: 'negative',
} as const;

/* ---------------------------------------------------------------- scatter */

const PLOT = { x: 66, y: 18, width: 676, height: 214 } as const;
const BASELINE = PLOT.y + PLOT.height;

const round2 = (x: number): number => Math.round(x * 100) / 100;

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const ordered = sorted(values, byNumber((v) => v));
  return ordered[Math.floor(ordered.length / 2)];
}

interface Point {
  readonly key: string;
  readonly cx: number;
  readonly cy: number;
  readonly tier: Comp['authTier'];
}

const TIER_FILL: Readonly<Record<Comp['authTier'], string>> = {
  WITNESSED: 'var(--accent)',
  OPINION: 'var(--info)',
  UNAUTHENTICATED: 'var(--ink-faint)',
};

/**
 * Hammer against signature count.
 *
 * Hand-rolled, because the alternative is a charting dependency shipping a
 * client bundle to draw a static picture — and because every coordinate here
 * is integer arithmetic on cents, so the markup is byte-identical on every
 * machine. Overlapping points are separated by a deterministic offset derived
 * from position within the bucket, never by a random jitter.
 */
function CompScatter({ comps }: { comps: readonly Comp[] }) {
  if (comps.length === 0) return null;

  const maxSigs = Math.max(...comps.map((comp) => comp.signatureCount));
  const minSigs = Math.min(...comps.map((comp) => comp.signatureCount));
  const span = Math.max(1, maxSigs - minSigs);
  const maxHammer = Math.max(...comps.map((comp) => comp.hammerCents));

  const xOf = (count: number): number =>
    round2(PLOT.x + (PLOT.width * (count - minSigs)) / span);
  const yOf = (cents: Cents): number =>
    round2(BASELINE - (PLOT.height * cents) / Math.max(1, maxHammer));

  const buckets = new Map<number, Comp[]>();
  for (const comp of comps) {
    const bucket = buckets.get(comp.signatureCount);
    if (bucket) bucket.push(comp);
    else buckets.set(comp.signatureCount, [comp]);
  }

  const points: Point[] = [];
  for (const [count, bucket] of buckets) {
    const ordered = sorted(bucket, byString<Comp>((comp) => comp.id as string));
    ordered.forEach((comp, index) => {
      points.push({
        key: comp.id as string,
        cx: round2(xOf(count) + ((index % 7) - 3) * 3.2),
        cy: yOf(comp.hammerCents),
        tier: comp.authTier,
      });
    });
  }

  const countsPresent = sorted(Array.from(buckets.keys()), byNumber((n) => n));
  const medianLine = countsPresent
    .map((count) => {
      const bucket = buckets.get(count) ?? [];
      return `${xOf(count)},${yOf(medianOf(bucket.map((comp) => comp.hammerCents)))}`;
    })
    .join(' ');

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => ({
    fraction,
    cents: Math.round(maxHammer * fraction),
  }));

  return (
    <figure>
      <div className="w-full max-w-full overflow-x-auto rounded-sm border border-rule bg-paper-raised">
        <svg
          viewBox="0 0 784 278"
          role="img"
          aria-label={`Scatter of ${comps.length} comparable sales: hammer price on the vertical axis against signature count on the horizontal. The median line rises with each additional signature, and rises fastest at the counts that close a recognized set.`}
          className="block h-auto w-full min-w-[600px]"
        >
          <title>Hammer price against signature count</title>

          {yTicks.map((tick) => {
            const y = round2(BASELINE - PLOT.height * tick.fraction);
            return (
              <g key={tick.fraction}>
                <line
                  x1={PLOT.x}
                  x2={PLOT.x + PLOT.width}
                  y1={y}
                  y2={y}
                  stroke="var(--rule)"
                  strokeWidth={1}
                />
                <text
                  x={PLOT.x - 10}
                  y={y + 3.5}
                  textAnchor="end"
                  fontSize={10}
                  fontFamily="ui-monospace, monospace"
                  fill="var(--ink-faint)"
                >
                  {formatCentsShort(tick.cents)}
                </text>
              </g>
            );
          })}

          {countsPresent.map((count) => (
            <text
              key={count}
              x={xOf(count)}
              y={BASELINE + 18}
              textAnchor="middle"
              fontSize={10}
              fontFamily="ui-monospace, monospace"
              fill="var(--ink-muted)"
            >
              {count}
            </text>
          ))}

          <text
            x={PLOT.x + PLOT.width / 2}
            y={BASELINE + 36}
            textAnchor="middle"
            fontSize={9}
            letterSpacing="1.4"
            fontFamily="ui-monospace, monospace"
            fill="var(--ink-faint)"
          >
            SIGNATURES ON THE OBJECT
          </text>

          <polyline
            points={medianLine}
            fill="none"
            stroke="var(--ink)"
            strokeWidth={1.5}
            strokeDasharray="5 3"
          />

          {points.map((point) => (
            <circle
              key={point.key}
              cx={point.cx}
              cy={point.cy}
              r={3.2}
              fill={TIER_FILL[point.tier]}
              fillOpacity={0.72}
              stroke={TIER_FILL[point.tier]}
              strokeWidth={0.8}
            />
          ))}
        </svg>
      </div>

      <figcaption className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-muted">
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-block size-2.5 rounded-full"
            style={{ backgroundColor: 'var(--accent)' }}
          />
          Witnessed
        </span>
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-block size-2.5 rounded-full"
            style={{ backgroundColor: 'var(--info)' }}
          />
          Opinion
        </span>
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-block size-2.5 rounded-full"
            style={{ backgroundColor: 'var(--ink-faint)' }}
          />
          Unauthenticated
        </span>
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-block h-0 w-6 border-t-2 border-dashed border-ink"
          />
          Median hammer at each count
        </span>
        <SimBadge />
      </figcaption>
    </figure>
  );
}

/* --------------------------------------------------------------- columns */

const COLUMNS: readonly DirectoryColumn<Comp>[] = [
  {
    key: 'sold',
    header: 'Sold',
    render: (comp) => <DateShort day={comp.soldOn} />,
  },
  {
    key: 'property',
    header: 'Property',
    cellClassName: 'min-w-[13rem] max-w-[20rem] whitespace-normal',
    render: (comp) => (
      <span className="font-medium">
        {propertyById(comp.propertyId)?.title ?? (comp.propertyId as string)}
      </span>
    ),
  },
  {
    key: 'set',
    header: 'Set',
    cellClassName: 'min-w-[12rem] whitespace-normal',
    render: (comp) =>
      comp.setId === null ? (
        <span className="text-ink-muted">Partial &mdash; closed no set</span>
      ) : (
        <span>{setById(comp.setId)?.name ?? (comp.setId as string)}</span>
      ),
  },
  { key: 'format', header: 'Format', render: (comp) => enumLabel(comp.format) },
  {
    key: 'signatures',
    header: 'Signatures',
    numeric: true,
    render: (comp) => comp.signatureCount,
  },
  {
    key: 'tier',
    header: 'Auth tier',
    render: (comp) => <Badge variant={TIER_TONE[comp.authTier]}>{enumLabel(comp.authTier)}</Badge>,
  },
  {
    key: 'condition',
    header: 'Condition',
    render: (comp) => enumLabel(comp.objectCondition),
  },
  { key: 'house', header: 'House', cellClassName: 'whitespace-nowrap', render: (comp) => comp.house },
  {
    key: 'hammer',
    header: 'Hammer',
    numeric: true,
    render: (comp) => <MoneyShort cents={comp.hammerCents} className="font-medium" />,
  },
];

/* -------------------------------------------------------------------- page */

export default async function CompsPage({ searchParams }: PageProps<'/comps'>) {
  const query = await searchParams;

  const rows = sorted(
    world.comps,
    chain(
      desc(byNumber<Comp>((comp) => comp.soldOn)),
      byString<Comp>((comp) => comp.id as string),
    ),
  );

  const propertyOptions = sorted(
    world.properties,
    chain(
      byString<Property>((property) => property.title),
      byString<Property>((property) => property.id as string),
    ),
  ).map((property) => ({ key: property.id as string, label: property.title }));

  const { visible, filters } = applyFilter(rows, {
    basePath: '/comps',
    param: 'property',
    active: firstParam(query.property),
    allLabel: 'All properties',
    options: propertyOptions,
    match: (comp, key) => (comp.propertyId as string) === key,
  });

  const closed = visible.filter((comp) => comp.setId !== null);
  const partial = visible.filter((comp) => comp.setId === null);
  const medianClosed = medianOf(closed.map((comp) => comp.hammerCents));
  const medianPartial = medianOf(partial.map((comp) => comp.hammerCents));
  const premium = medianPartial === 0 ? 0 : Math.round((medianClosed / medianPartial) * 10) / 10;
  const witnessed = visible.filter((comp) => comp.authTier === 'WITNESSED').length;

  return (
    <DirectoryPage<Comp>
      eyebrow="Market evidence"
      title="The completeness premium is visible in the raw sales, before any model touches it"
      description={
        <>
          <p>
            Every comparable sale the valuation reads. Plot hammer against signature count and the
            cloud is not a line: it bends upward at the counts that close a recognized set, and it
            splits by authentication tier at every count. Those two effects are the entire pricing
            argument.
          </p>
          <p className="mt-2.5">
            A comp belongs to a set only when it actually <em>closed</em> that set. Anything short
            of closure is filed as a partial, because pricing a four-signature sale as a set comp is
            precisely how a model learns that four signatures are worth five.
          </p>
        </>
      }
      filterLabel="Filter comparable sales by property"
      filters={filters}
      lede={
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label="Comparable sales" value={visible.length} />
          <StatTile
            label="Median hammer, set closed"
            value={<MoneyShort cents={medianClosed} />}
            delta={premium > 0 ? `${premium}x the partial median` : undefined}
            deltaTone="positive"
            footnote={`${closed.length} of ${visible.length} sales closed the recognized set.`}
          />
          <StatTile
            label="Median hammer, partial"
            value={<MoneyShort cents={medianPartial} />}
            footnote={`${partial.length} sales stopped short of closure.`}
          />
          <StatTile
            label="Witnessed tier"
            value={`${visible.length === 0 ? 0 : Math.round((witnessed / visible.length) * 100)}%`}
            footnote={
              <span className="inline-flex flex-wrap items-center gap-1.5">
                The rest realised at the opinion or unauthenticated factor. <SimBadge />
              </span>
            }
          />
        </div>
      }
      figure={<CompScatter comps={visible} />}
      tableTitle="Comparable sales"
      tableMeta={`${visible.length} of ${rows.length}`}
      caption="Comparable sales with property, set, format, sold date, house, hammer, signature count, tier and condition"
      columns={COLUMNS}
      rows={visible}
      rowKey={(comp) => comp.id as string}
      rowClassName={(comp) => (comp.setId !== null ? 'bg-positive-soft/30' : undefined)}
      emptyTitle="No comparable sales for that property"
      emptyBody="Nothing in the file has traded for this property. Clear the filter to see the whole comp set."
      footnote={
        <span className="inline-flex flex-wrap items-center gap-1.5">
          Hammer is the winning bid only. It <strong>excludes the buyer&rsquo;s premium</strong>,
          which is what the buyer actually parted with and can add a quarter again to the number
          shown here. It is also the base the seller&rsquo;s commission is charged on, which is why
          both figures have to be carried and why &ldquo;it sold for twelve thousand&rdquo; and
          &ldquo;you received six&rdquo; are both true. <SimBadge />
        </span>
      }
    >
      <div className="mt-8">
        <Callout tone="info" title="Why the cloud is wide">
          <p>
            Three effects are multiplied into every point: the tier factor, the object condition
            factor, and the diminishing marginal value of each additional signature. That dispersion
            is deliberate — a comp set tight enough to draw a clean line through would produce a
            confidence band narrow enough to be dishonest.
          </p>
        </Callout>
      </div>
    </DirectoryPage>
  );
}
