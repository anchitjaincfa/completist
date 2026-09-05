import Link from 'next/link';

import { MoneyShort, SimBadge } from '@/lib/ui/format';
import {
  Badge,
  buttonClasses,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  DefinitionList,
  SectionHeading,
  StatTile,
} from '@/lib/ui/primitives';
import {
  monthToX,
  sampleSeries,
  toAreaPath,
  toPolyline,
  valueToY,
  type PlotBox,
} from '@/lib/ui/curve';

/* ------------------------------------------------------------------ chart */

/**
 * The chart is hand-rolled SVG on purpose. A charting library would add a
 * dependency, ship a client bundle for a static picture, and — the part that
 * matters here — render slightly differently between machines. Every coordinate
 * below comes out of `src/lib/ui/curve.ts`, which is pure and unit-tested, so
 * this markup is byte-identical everywhere.
 */
const HORIZON_MONTHS = 42;
const PLOT: PlotBox = { x: 56, y: 18, width: 672, height: 206 };
const BASELINE = PLOT.y + PLOT.height;

/** An invented five-hander. Months are months from the world clock. */
const CAST = [
  { code: 'VSK', name: 'M. Vasska', closesAtMonth: 14, why: 'final announced convention season' },
  { code: 'OYH', name: 'D. Oyelaran-Hale', closesAtMonth: 26, why: 'appearances curtailed, health' },
  { code: 'PTR', name: 'R. Petrosyan', closesAtMonth: 33, why: 'signs through one exclusive only' },
  { code: 'IMA', name: 'K. Imamura', closesAtMonth: 41, why: 'retiring from the circuit' },
  { code: 'BRC', name: 'T. Brannigan-Cole', closesAtMonth: 96, why: 'active, no announced end' },
] as const;

const CLOSES = CAST.map((member) => member.closesAtMonth);
const STEPS = 84;

const FULL_SET = sampleSeries(CLOSES, 0, HORIZON_MONTHS, STEPS);
const FOUR_OF_FIVE = sampleSeries(CLOSES, 1, HORIZON_MONTHS, STEPS);

const Y_TICKS = [0, 0.25, 0.5, 0.75, 1] as const;
const X_TICKS = [0, 6, 12, 18, 24, 30, 36, 42] as const;

function markerAnchor(x: number): 'start' | 'middle' | 'end' {
  if (x > PLOT.x + PLOT.width - 44) return 'end';
  if (x < PLOT.x + 32) return 'start';
  return 'middle';
}

function DecayChart() {
  return (
    <figure className="mt-6">
      <div className="w-full max-w-full overflow-x-auto rounded-sm border border-rule bg-paper-raised">
        <svg
          viewBox="0 0 784 268"
          role="img"
          aria-label="Simulated completability of a five-signature set over 42 months. The full-set curve falls from 100 percent to zero by month 14, when the first cast window closes. The four-of-five curve survives longer but reaches zero by month 26."
          className="block h-auto w-full min-w-[560px]"
        >
          <title>Completability decays as cast windows close</title>

          {/* horizontal grid + value axis */}
          {Y_TICKS.map((tick) => {
            const y = valueToY(tick, PLOT);
            return (
              <g key={tick}>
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
                  {`${tick * 100}%`}
                </text>
              </g>
            );
          })}

          {/* window-close markers */}
          {CAST.filter((member) => member.closesAtMonth <= HORIZON_MONTHS).map((member) => {
            const x = monthToX(member.closesAtMonth, HORIZON_MONTHS, PLOT);
            return (
              <g key={member.code}>
                <line
                  x1={x}
                  x2={x}
                  y1={PLOT.y}
                  y2={BASELINE}
                  stroke="var(--rule-strong)"
                  strokeWidth={1}
                  strokeDasharray="2 4"
                />
                <text
                  x={x}
                  y={PLOT.y - 5}
                  textAnchor={markerAnchor(x)}
                  fontSize={9.5}
                  letterSpacing="1.4"
                  fontFamily="ui-monospace, monospace"
                  fill="var(--ink-faint)"
                >
                  {member.code}
                </text>
              </g>
            );
          })}

          {/* area under the full-set curve */}
          <path d={toAreaPath(FULL_SET, PLOT)} fill="var(--accent)" fillOpacity={0.1} />

          {/* four-of-five */}
          <polyline
            points={toPolyline(FOUR_OF_FIVE, PLOT)}
            fill="none"
            stroke="var(--ink-muted)"
            strokeWidth={1.6}
            strokeDasharray="5 4"
            strokeLinejoin="round"
          />

          {/* full set */}
          <polyline
            points={toPolyline(FULL_SET, PLOT)}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={2.4}
            strokeLinejoin="round"
          />

          {/* the moment the option expires */}
          <circle
            cx={monthToX(14, HORIZON_MONTHS, PLOT)}
            cy={BASELINE}
            r={3.5}
            fill="var(--accent)"
          />

          {/* axes */}
          <line
            x1={PLOT.x}
            x2={PLOT.x + PLOT.width}
            y1={BASELINE}
            y2={BASELINE}
            stroke="var(--rule-strong)"
            strokeWidth={1.25}
          />
          <line
            x1={PLOT.x}
            x2={PLOT.x}
            y1={PLOT.y}
            y2={BASELINE}
            stroke="var(--rule-strong)"
            strokeWidth={1.25}
          />

          {X_TICKS.map((month) => {
            const x = monthToX(month, HORIZON_MONTHS, PLOT);
            return (
              <text
                key={month}
                x={x}
                y={BASELINE + 16}
                textAnchor={month === 0 ? 'start' : month === HORIZON_MONTHS ? 'end' : 'middle'}
                fontSize={10}
                fontFamily="ui-monospace, monospace"
                fill="var(--ink-faint)"
              >
                {month === 0 ? 'today' : `+${month}mo`}
              </text>
            );
          })}

          <text
            x={PLOT.x}
            y={BASELINE + 36}
            fontSize={9.5}
            letterSpacing="1.4"
            fontFamily="ui-monospace, monospace"
            fill="var(--ink-faint)"
          >
            MONTHS FROM TODAY
          </text>
        </svg>
      </div>

      <figcaption className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-muted">
        <span className="inline-flex items-center gap-2">
          <span aria-hidden="true" className="inline-block h-0.5 w-6 bg-accent" />
          Complete set, 5 of 5
        </span>
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-block h-0 w-6 border-t-2 border-dashed border-ink-muted"
          />
          Best 4 of 5
        </span>
        <SimBadge />
      </figcaption>
    </figure>
  );
}

/* --------------------------------------------------------------- pipeline */

const PIPELINE = [
  { stage: 'SOURCE', note: 'find partials listed as if they were incomplete junk' },
  { stage: 'TRIAGE', note: 'grade the object and each existing signature separately' },
  { stage: 'SET', note: 'choose which recognized set the market will actually pay for' },
  { stage: 'UNDERWRITE', note: 'value it, then ask whether finishing it would destroy value' },
  { stage: 'PLAN', note: 'cheapest channel mix that beats the deadline' },
  { stage: 'EXECUTE', note: 'dispatch legs, hold custody, log refusals and cancellations' },
  { stage: 'FINISH', note: 'authenticate, then assemble the provenance record' },
  { stage: 'EXIT', note: 'sell, and split the waterfall against the consignor' },
] as const;

function PipelineStrip() {
  return (
    <div className="mt-6 w-full max-w-full overflow-x-auto">
      <ol className="flex min-w-max items-stretch gap-1.5">
        {PIPELINE.map((step, i) => (
          <li
            key={step.stage}
            className="flex w-40 flex-col rounded-sm border border-rule bg-paper-raised px-3 py-2.5"
          >
            <span className="font-mono text-[10px] tracking-[0.1em] text-ink-faint">
              {String(i + 1).padStart(2, '0')}
            </span>
            <span className="mt-0.5 font-mono text-xs font-semibold tracking-[0.08em] text-accent-ink">
              {step.stage}
            </span>
            <span className="mt-1.5 text-xs leading-4 text-ink-muted">{step.note}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ------------------------------------------------------------------- page */

export default function Home() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:py-16">
      {/* hero */}
      <section aria-labelledby="thesis">
        <SectionHeading
          as="h1"
          eyebrow="Closing windows"
          title={
            <span id="thesis">
              A poster signed by four of the five principals is not
              <span className="text-accent"> eighty percent </span>
              of a complete one.
            </span>
          }
          description={
            <p className="text-base leading-7">
              One cast signature on a one-sheet is worth under a hundred dollars. The full principal
              cast, witnessed and clean, is worth thousands. The gap is not linear, and it is not
              patient: those five people are never in the same room again, and the only reason the
              gap can be closed at all is that each of them will still, for now, sit at a table
              somewhere and sign.
            </p>
          }
        />

        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          <Link href="/methodology" className={buttonClasses('primary')}>
            How this is calibrated
          </Link>
          <Link href="/sourcing" className={buttonClasses('secondary')}>
            Open the sourcing desk
          </Link>
          <Badge variant="caution">Engine in build</Badge>
        </div>
      </section>

      {/* stat tiles */}
      <section aria-label="Simulated desk figures" className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <StatTile
          label="Median uplift, 4/5 to 5/5"
          value={<MoneyShort cents={284_000} />}
          delta="+31% on carry"
          deltaTone="positive"
          footnote={
            <span className="inline-flex flex-wrap items-center gap-1.5">
              Across the completed cases in the simulated book. <SimBadge />
            </span>
          }
        />
        <StatTile
          label="Cases the engine refuses"
          value="22%"
          delta="do-not-complete / sell as-is"
          footnote={
            <span className="inline-flex flex-wrap items-center gap-1.5">
              Crowding, personalisation and a tainted cell are the three usual reasons.{' '}
              <SimBadge />
            </span>
          }
        />
        <StatTile
          label="Median days to close a set"
          value="118"
          delta="against a 41-day median deadline"
          deltaTone="negative"
          footnote={
            <span className="inline-flex flex-wrap items-center gap-1.5">
              Which is why most answers are partial, not complete. <SimBadge />
            </span>
          }
        />
      </section>

      {/* decaying option */}
      <section aria-labelledby="decay" className="mt-14">
        <SectionHeading
          eyebrow="The instrument"
          title={<span id="decay">A partially-signed item is a decaying option</span>}
          description={
            <>
              <p>
                Owning four of five signatures is owning the right, not the obligation, to buy the
                fifth. That right has a strike price — fees, travel, admissions, authentication,
                custody risk — and an expiry that nobody sets and nobody can extend. The clock is
                mortality, retirement, health, and exclusivity deals that lock a signer to a single
                channel at any price.
              </p>
              <p className="mt-3">
                So the interesting number is never the current value. It is the shape of the curve:
                what the set is still worth completing, and for how much longer completing it is
                possible at all. Below, an invented five-hander. Each dashed line is a window
                shutting.
              </p>
            </>
          }
        />

        <DecayChart />

        <div className="mt-6 grid gap-3 lg:grid-cols-2">
          <Card ariaLabel="Simulated cast windows">
            <CardHeader>
              <CardTitle>Why each window shuts</CardTitle>
              <SimBadge />
            </CardHeader>
            <CardBody className="pt-1">
              <DefinitionList
                layout="columns"
                items={CAST.map((member) => ({
                  term: `${member.code} · +${member.closesAtMonth}mo`,
                  value: (
                    <span>
                      <span className="font-medium">{member.name}</span>
                      <span className="text-ink-muted"> — {member.why}</span>
                    </span>
                  ),
                }))}
              />
            </CardBody>
          </Card>

          <Card ariaLabel="What the curve does not say">
            <CardHeader>
              <CardTitle>What this curve is not</CardTitle>
            </CardHeader>
            <CardBody>
              <p className="leading-6 text-ink-muted">
                It is not an index. There are published indices for autograph material, and it would
                be easy — and wrong — to hang this chart on one. They track historical autographs of
                people who are dead: a fixed, non-reproducible supply. Everything Completist plans
                against is the opposite of that. A living signer at a convention table is elastic
                supply, priced per signature, and their appearance schedule moves the number far more
                than any index does.
              </p>
              <p className="mt-3 leading-6 text-ink-muted">
                The curve above is a statement about <em>availability</em>, not about price. It says
                that the set is completable today and will not be later. Price is a separate
                question, and the desk answers it separately.
              </p>
            </CardBody>
          </Card>
        </div>
      </section>

      {/* pipeline */}
      <section aria-labelledby="pipeline" className="mt-14">
        <SectionHeading
          eyebrow="The desk"
          title={<span id="pipeline">Eight stages, and any of them can say no</span>}
          description="An item enters as a listing somebody else has given up on and leaves as a settled waterfall. The stage that matters most is UNDERWRITE, because it is the one allowed to conclude that the best move is to sell the item exactly as it is."
        />
        <PipelineStrip />
      </section>

      {/* the four questions */}
      <section aria-labelledby="questions" className="mt-14">
        <SectionHeading
          eyebrow="What it decides"
          title={<span id="questions">Four questions, in this order</span>}
        />
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          {[
            {
              n: '01',
              q: 'Is finishing this worth doing?',
              a: 'Completed value minus the cost of the route, minus expected loss in custody, against the deadline you actually have. Most of the time the honest answer is that four of five, sold now, beats five of five, sold in eleven months.',
            },
            {
              n: '02',
              q: 'Would finishing it destroy value?',
              a: 'A crowded corner, a clash of inks, a personalisation, a signature already judged not genuine. Some items are worth more incomplete and clean than complete and compromised — permanently, because the surface is finite.',
            },
            {
              n: '03',
              q: 'What is the cheapest way to collect what is missing?',
              a: 'Conventions, mail-in services, brokered private signings and agent mail are not competitors; they are supply channels with different fees, lead times, witness status and exclusivity. The plan is a mix, ordered so the item is never in two places at once.',
            },
            {
              n: '04',
              q: 'Can you prove where the item has been?',
              a: 'Every dispatch, custody transfer, refusal, cancellation and authentication is one append-only ledger entry. Provenance is the product; a complete item nobody can vouch for is a cheaper item.',
            },
          ].map((entry) => (
            <Card key={entry.n} ariaLabel={entry.q}>
              <CardHeader>
                <CardTitle>{entry.q}</CardTitle>
                <span className="font-mono text-[10px] tracking-[0.12em] text-ink-faint">
                  {entry.n}
                </span>
              </CardHeader>
              <CardBody>
                <p className="leading-6 text-ink-muted">{entry.a}</p>
              </CardBody>
            </Card>
          ))}
        </div>
      </section>

      {/* honest framing */}
      <section aria-labelledby="honesty" className="mt-14">
        <Card ariaLabel="What this is">
          <CardHeader>
            <CardTitle>
              <span id="honesty">This is a working simulation, not a live marketplace</span>
            </CardTitle>
            <Badge variant="info">Read this first</Badge>
          </CardHeader>
          <CardBody>
            <p className="max-w-prose leading-6 text-ink-muted">
              Completist does not buy, sell, broker, ship, insure or authenticate anything. There is
              no inventory behind it and no counterparty. Every person, property, convention, auction
              house, listing and sale price in the product is invented, and the interesting part of
              building it was the reasoning — the valuation composition, the do-no-harm gate, the
              route solver, the ledger — not the data.
            </p>
            <p className="mt-3 max-w-prose leading-6 text-ink-muted">
              The figures are calibrated against published real-world bands rather than made up
              freely, and the methodology page states exactly which bands, where they came from, and
              where the simulation deliberately stops short of imitating a real document.
            </p>
            <div className="mt-5">
              <Link href="/methodology" className={buttonClasses('primary')}>
                Read the calibration notes
              </Link>
            </div>
          </CardBody>
        </Card>
      </section>
    </div>
  );
}
