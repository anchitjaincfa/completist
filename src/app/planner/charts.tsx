/**
 * The planner's two hand-rolled SVG charts.
 *
 * No charting library: it would add a dependency the build forbids, ship a
 * client bundle for a picture that never moves, and — the part that matters —
 * render slightly differently between machines. Every coordinate comes out of
 * `./scale`, which is pure.
 *
 * Colours are CSS custom properties from globals.css, never hex, so both charts
 * are legible in light and dark without a second code path.
 *
 * Axis labels call `formatCentsShort` / `formatDayShort` directly rather than
 * the <Money> / <DateText> components. An SVG <text> element cannot contain a
 * <span>, so the components would not render at all. These are the same frozen
 * `src/lib/core` formatters those components delegate to — no Intl, no clock.
 */

import { formatCentsShort } from '@/lib/core/money';
import { formatDayShort } from '@/lib/core/time';

import {
  anchorFor,
  domainOf,
  evenTicks,
  xIn,
  yIn,
  type PlotBox,
} from './scale';

const AXIS_FONT = 'ui-monospace, SFMono-Regular, Menlo, monospace';

/* --------------------------------------------------------------- frontier */

export interface FrontierDatum {
  readonly completionDay: number;
  readonly costCents: number;
  readonly netUpliftCents: number;
  readonly legCount: number;
}

const FRONTIER_PLOT: PlotBox = { x: 74, y: 22, width: 650, height: 206 };
const FRONTIER_BASE = FRONTIER_PLOT.y + FRONTIER_PLOT.height;

export function FrontierChart({
  points,
  deadlineDay,
}: {
  readonly points: readonly FrontierDatum[];
  readonly deadlineDay: number;
}) {
  // An empty frontier is a real result (a PARTIAL plan carries none), and the
  // page says so in words rather than drawing an empty box.
  if (points.length === 0) return null;

  const xDomain = domainOf(
    points.map((p) => p.completionDay).concat([deadlineDay]),
    0.04,
    2,
  );
  const yDomain = domainOf(points.map((p) => p.costCents), 0.18, 500);

  const xTicks = evenTicks(xDomain.min, xDomain.max, 5);
  const yTicks = evenTicks(yDomain.min, yDomain.max, 5);

  const coords = points.map((p) => ({
    ...p,
    cx: xIn(p.completionDay, xDomain, FRONTIER_PLOT),
    cy: yIn(p.costCents, yDomain, FRONTIER_PLOT),
  }));

  const line = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.cx},${c.cy}`).join(' ');
  const area =
    coords.length > 1
      ? `${line} L${coords[coords.length - 1].cx},${FRONTIER_BASE} L${coords[0].cx},${FRONTIER_BASE} Z`
      : '';

  const deadlineX = xIn(deadlineDay, xDomain, FRONTIER_PLOT);

  const cheapest = coords.reduce((a, b) => (b.costCents < a.costCents ? b : a), coords[0]);
  const fastest = coords[0];

  return (
    <div className="w-full max-w-full overflow-x-auto rounded-sm border border-rule bg-paper-raised">
      <svg
        viewBox="0 0 760 268"
        role="img"
        aria-label={`Cost against completion date for ${points.length} exactly-optimal routes. The earliest route completes ${formatDayShort(fastest.completionDay)} at ${formatCentsShort(fastest.costCents)}; the cheapest completes ${formatDayShort(cheapest.completionDay)} at ${formatCentsShort(cheapest.costCents)}.`}
        className="block h-auto w-full min-w-[600px]"
      >
        <title>Cost against completion date</title>

        {/* value axis */}
        {yTicks.map((tick) => {
          const y = yIn(tick, yDomain, FRONTIER_PLOT);
          return (
            <g key={`y${tick}`}>
              <line
                x1={FRONTIER_PLOT.x}
                x2={FRONTIER_PLOT.x + FRONTIER_PLOT.width}
                y1={y}
                y2={y}
                stroke="var(--rule)"
                strokeWidth={1}
              />
              <text
                x={FRONTIER_PLOT.x - 10}
                y={y + 3.5}
                textAnchor="end"
                fontSize={10}
                fontFamily={AXIS_FONT}
                fill="var(--ink-faint)"
              >
                {formatCentsShort(tick)}
              </text>
            </g>
          );
        })}

        {/* date axis */}
        {xTicks.map((tick) => {
          const x = xIn(tick, xDomain, FRONTIER_PLOT);
          return (
            <text
              key={`x${tick}`}
              x={x}
              y={FRONTIER_BASE + 18}
              textAnchor={anchorFor(x, FRONTIER_PLOT)}
              fontSize={10}
              fontFamily={AXIS_FONT}
              fill="var(--ink-faint)"
            >
              {formatDayShort(tick)}
            </text>
          );
        })}

        {/* deadline */}
        <line
          x1={deadlineX}
          x2={deadlineX}
          y1={FRONTIER_PLOT.y - 6}
          y2={FRONTIER_BASE}
          stroke="var(--negative)"
          strokeWidth={1}
          strokeDasharray="3 3"
        />
        <text
          x={deadlineX}
          y={FRONTIER_PLOT.y - 11}
          textAnchor={anchorFor(deadlineX, FRONTIER_PLOT)}
          fontSize={9.5}
          letterSpacing="1.2"
          fontFamily={AXIS_FONT}
          fill="var(--negative)"
        >
          DEADLINE
        </text>

        {area ? <path d={area} fill="var(--accent)" fillOpacity={0.08} /> : null}
        {coords.length > 1 ? (
          <path
            d={line}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={1.8}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ) : null}

        {coords.map((c) => (
          <g key={`p${c.completionDay}`}>
            <circle cx={c.cx} cy={c.cy} r={4} fill="var(--paper-raised)" stroke="var(--accent)" strokeWidth={1.8} />
          </g>
        ))}

        {/* the two ends of the argument, called out by name */}
        <circle cx={cheapest.cx} cy={cheapest.cy} r={5.5} fill="var(--accent)" />
        <text
          x={cheapest.cx}
          y={cheapest.cy + 20}
          textAnchor={anchorFor(cheapest.cx, FRONTIER_PLOT)}
          fontSize={10}
          fontFamily={AXIS_FONT}
          fill="var(--ink-muted)"
        >
          {`cheapest ${formatCentsShort(cheapest.costCents)}`}
        </text>
        {fastest.completionDay !== cheapest.completionDay ? (
          <text
            x={fastest.cx}
            y={fastest.cy - 12}
            textAnchor={anchorFor(fastest.cx, FRONTIER_PLOT)}
            fontSize={10}
            fontFamily={AXIS_FONT}
            fill="var(--ink-muted)"
          >
            {`earliest ${formatCentsShort(fastest.costCents)}`}
          </text>
        ) : null}

        {/* frame */}
        <line
          x1={FRONTIER_PLOT.x}
          x2={FRONTIER_PLOT.x}
          y1={FRONTIER_PLOT.y}
          y2={FRONTIER_BASE}
          stroke="var(--rule-strong)"
          strokeWidth={1}
        />
        <text
          x={FRONTIER_PLOT.x + FRONTIER_PLOT.width}
          y={FRONTIER_BASE + 36}
          textAnchor="end"
          fontSize={9.5}
          letterSpacing="1.4"
          fontFamily={AXIS_FONT}
          fill="var(--ink-faint)"
        >
          COMPLETION DATE →
        </text>
        {/* Anchored to the plot's left edge, not to its inset minus a
            constant: `textAnchor="end"` at x - 10 pushed the string left of
            x=0 and the viewBox clipped it to "OTAL COST". */}
        <text
          x={FRONTIER_PLOT.x - 10}
          y={FRONTIER_PLOT.y - 11}
          textAnchor="start"
          fontSize={9.5}
          letterSpacing="1.4"
          fontFamily={AXIS_FONT}
          fill="var(--ink-faint)"
        >
          TOTAL COST
        </text>
      </svg>
    </div>
  );
}

/* --------------------------------------------------------------- itinerary */

export interface TimelineLeg {
  readonly index: number;
  readonly city: string;
  readonly startDay: number;
  readonly endDay: number;
  readonly signatureCount: number;
}

const TIMELINE_PLOT: PlotBox = { x: 34, y: 100, width: 692, height: 0 };
const AXIS_Y = TIMELINE_PLOT.y;

export function ItineraryTimeline({
  legs,
  now,
  deadlineDay,
  completionDay,
}: {
  readonly legs: readonly TimelineLeg[];
  readonly now: number;
  readonly deadlineDay: number;
  readonly completionDay: number;
}) {
  const days = legs
    .flatMap((l) => [l.startDay, l.endDay])
    .concat([now, deadlineDay, completionDay]);
  const xDomain = domainOf(days, 0.03, 2);

  const nowX = xIn(now, xDomain, TIMELINE_PLOT);
  const deadlineX = xIn(deadlineDay, xDomain, TIMELINE_PLOT);
  const doneX = xIn(completionDay, xDomain, TIMELINE_PLOT);
  const lateStart = Math.min(deadlineX, doneX);
  const lateEnd = Math.max(deadlineX, doneX);
  const overruns = completionDay > deadlineDay;

  return (
    <div className="w-full max-w-full overflow-x-auto rounded-sm border border-rule bg-paper-raised">
      <svg
        viewBox="0 0 760 200"
        role="img"
        aria-label={`Itinerary timeline: ${legs.length} legs between ${formatDayShort(now)} and ${formatDayShort(completionDay)}, against a deadline of ${formatDayShort(deadlineDay)}.`}
        className="block h-auto w-full min-w-[620px]"
      >
        <title>The shape of the journey</title>

        {overruns ? (
          <rect
            x={lateStart}
            y={16}
            width={Math.max(1, lateEnd - lateStart)}
            height={168}
            fill="var(--negative)"
            fillOpacity={0.07}
          />
        ) : null}

        {/* the spine: the object's whole time out of the house */}
        <line
          x1={TIMELINE_PLOT.x}
          x2={TIMELINE_PLOT.x + TIMELINE_PLOT.width}
          y1={AXIS_Y}
          y2={AXIS_Y}
          stroke="var(--rule-strong)"
          strokeWidth={1}
        />

        {/* transit between consecutive legs: the object is in someone's hands */}
        {legs.map((leg, i) => {
          if (i === 0) return null;
          const prev = legs[i - 1];
          const x1 = xIn(prev.endDay, xDomain, TIMELINE_PLOT);
          const x2 = xIn(leg.startDay, xDomain, TIMELINE_PLOT);
          if (x2 <= x1) return null;
          return (
            <line
              key={`t${leg.index}`}
              x1={x1}
              x2={x2}
              y1={AXIS_Y}
              y2={AXIS_Y}
              stroke="var(--ink-faint)"
              strokeWidth={1.5}
              strokeDasharray="2 3"
            />
          );
        })}

        {/* today */}
        <line x1={nowX} x2={nowX} y1={30} y2={170} stroke="var(--rule-strong)" strokeWidth={1} strokeDasharray="2 4" />
        <text
          x={nowX}
          y={24}
          textAnchor={anchorFor(nowX, TIMELINE_PLOT)}
          fontSize={9.5}
          letterSpacing="1.2"
          fontFamily={AXIS_FONT}
          fill="var(--ink-faint)"
        >
          TODAY
        </text>

        {/* deadline */}
        <line x1={deadlineX} x2={deadlineX} y1={30} y2={170} stroke="var(--negative)" strokeWidth={1} strokeDasharray="3 3" />
        <text
          x={deadlineX}
          y={24}
          textAnchor={anchorFor(deadlineX, TIMELINE_PLOT)}
          fontSize={9.5}
          letterSpacing="1.2"
          fontFamily={AXIS_FONT}
          fill="var(--negative)"
        >
          DEADLINE
        </text>

        {/* home again */}
        <circle cx={doneX} cy={AXIS_Y} r={5} fill="var(--positive)" />
        <text
          x={doneX}
          y={190}
          textAnchor={anchorFor(doneX, TIMELINE_PLOT)}
          fontSize={10}
          fontFamily={AXIS_FONT}
          fill="var(--positive)"
        >
          {`home ${formatDayShort(completionDay)}`}
        </text>

        {legs.map((leg) => {
          const x1 = xIn(leg.startDay, xDomain, TIMELINE_PLOT);
          const x2 = xIn(leg.endDay, xDomain, TIMELINE_PLOT);
          const w = Math.max(7, x2 - x1);
          const mid = x1 + w / 2;
          const above = leg.index % 2 === 0;
          const anchor = anchorFor(mid, TIMELINE_PLOT);
          const cityY = above ? AXIS_Y - 26 : AXIS_Y + 34;
          const dateY = above ? AXIS_Y - 14 : AXIS_Y + 46;
          const sigY = above ? AXIS_Y - 38 : AXIS_Y + 58;
          const stemFrom = above ? AXIS_Y - 9 : AXIS_Y + 9;
          const stemTo = above ? AXIS_Y - 22 : AXIS_Y + 22;
          return (
            <g key={leg.index}>
              <rect
                x={x1}
                y={AXIS_Y - 8}
                width={w}
                height={16}
                rx={3}
                fill="var(--accent)"
                fillOpacity={0.9}
              />
              <line x1={mid} x2={mid} y1={stemFrom} y2={stemTo} stroke="var(--rule-strong)" strokeWidth={1} />
              <text x={mid} y={cityY} textAnchor={anchor} fontSize={11.5} fontWeight={600} fill="var(--ink)">
                {leg.city}
              </text>
              <text x={mid} y={dateY} textAnchor={anchor} fontSize={9.5} fontFamily={AXIS_FONT} fill="var(--ink-faint)">
                {leg.startDay === leg.endDay
                  ? formatDayShort(leg.startDay)
                  : `${formatDayShort(leg.startDay)} – ${formatDayShort(leg.endDay)}`}
              </text>
              <text x={mid} y={sigY} textAnchor={anchor} fontSize={9.5} letterSpacing="1.1" fontFamily={AXIS_FONT} fill="var(--accent-ink)">
                {`${leg.signatureCount} SIG${leg.signatureCount === 1 ? '' : 'S'}`}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
