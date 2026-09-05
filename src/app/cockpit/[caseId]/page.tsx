import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';

import { COURIER, HOME, type CaseId, type RunnerId, type SignerId } from '@/lib/core/ids';
import { byNumber, sorted } from '@/lib/core/order';
import { NOW, caseDetail, type CaseDetail } from '@/lib/data/views';
import type {
  AuthTier,
  CaseEvent,
  CaseEventKind,
  CaseOutcome,
  CompletabilityVerdict,
  ItemFormat,
  SignatureCell,
  Signer,
} from '@/lib/domain/types';
import type {
  HarmVerdict,
  LegKind,
  Plan,
  PlanningResult,
  ValuationLine,
} from '@/lib/domain/results';
import { decodeScenario, describeScenario } from '@/lib/engine/overlay';
import { world, runnerById, signerById } from '@/lib/world';
import { Countdown, DateText, Money, MoneyShort, Pct, SimBadge } from '@/lib/ui/format';
import {
  Badge,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  CardTitle,
  DefinitionList,
  EmptyState,
  ProgressMeter,
  StatTile,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  buttonClasses,
  cx,
  type BadgeVariant,
} from '@/lib/ui/primitives';

/**
 * Names for the ledger.
 *
 * `views.ts` is the only composition point, and nothing in this file calls
 * `src/lib/engine/**`. It does reach for two pure id-to-row lookups on the
 * world index, because a custody ledger has to be able to say WHO — and a
 * CaseEvent carries a SignerId and a RunnerId, not names. These are the same
 * indexes `views.ts` itself reads, they derive nothing, and they hand back
 * frozen rows.
 */
function signerName(id: SignerId | null): string | null {
  if (id === null) return null;
  return signerById(id)?.name ?? (id as string);
}

function holderName(id: RunnerId): string {
  if (id === HOME) return 'The desk';
  if (id === COURIER) return 'Commercial courier';
  return runnerById(id)?.name ?? (id as string);
}

/* -------------------------------------------------------------- vocabulary */

const FORMAT_LABEL: Readonly<Record<ItemFormat, string>> = {
  ONE_SHEET_POSTER: 'One-sheet poster',
  MINI_POSTER: 'Mini poster',
  PHOTO_8X10: 'Photograph, 8x10',
  SCRIPT: 'Script',
  HELMET: 'Helmet',
  BALL: 'Ball',
  JERSEY: 'Jersey',
  VINYL_SLEEVE: 'Vinyl sleeve',
  TRADING_CARD: 'Trading card',
  CEL: 'Animation cel',
};

const OUTCOME_LABEL: Readonly<Record<CaseOutcome, string>> = {
  SOLD: 'Sold',
  SOLD_AS_IS: 'Sold as-is',
  ABANDONED: 'Abandoned',
  LOST_IN_TRANSIT: 'Lost in transit',
  WRITTEN_OFF: 'Written off',
};

const TIER_LABEL: Readonly<Record<AuthTier, string>> = {
  UNAUTHENTICATED: 'Unauthenticated',
  OPINION: 'Opinion',
  WITNESSED: 'Witnessed',
};

const HARM_HEADLINE: Readonly<Record<HarmVerdict, string>> = {
  PROCEED: 'Proceed',
  PROCEED_WITH_CARE: 'Proceed with care',
  SELL_AS_IS: 'Sell as-is',
  DO_NOT_COMPLETE: 'Do not complete',
};

const HARM_TONE: Readonly<Record<HarmVerdict, BadgeVariant>> = {
  PROCEED: 'positive',
  PROCEED_WITH_CARE: 'caution',
  SELL_AS_IS: 'info',
  DO_NOT_COMPLETE: 'negative',
};

/** The gate saying no is the product working, so it is framed as advice. */
const HARM_FRAMING: Readonly<Record<HarmVerdict, string>> = {
  PROCEED:
    'Nothing on this object argues against finishing it. From here the only open question is the route, and that is the planner’s problem.',
  PROCEED_WITH_CARE:
    'Finishing this is worth doing, but not in any order. The instruction card below travels with the object, and it is the part that actually prevents the harm.',
  SELL_AS_IS:
    'This is a recommendation, not a failure. The desk’s judgement is that the item realises more in its current state than it would once the remaining signatures are added. Sell it as it stands.',
  DO_NOT_COMPLETE:
    'This is a recommendation, not a failure. Adding the missing signatures to this object would destroy more value than it created — permanently, on a surface that is finite. The correct action is to stop.',
};

const VERDICT_TONE: Readonly<Record<CompletabilityVerdict, BadgeVariant>> = {
  FULLY_COMPLETABLE: 'positive',
  PARTIAL_ONLY: 'caution',
  PERMANENTLY_INCOMPLETE: 'caution',
  PERMANENTLY_IMPAIRED: 'negative',
};

const LINE_TONE: Readonly<Record<ValuationLine['kind'], BadgeVariant>> = {
  BASE: 'neutral',
  SIGNATURE: 'info',
  SET_PREMIUM: 'positive',
  HARM: 'negative',
  MIXED_DISCOUNT: 'negative',
  CEILING: 'caution',
};

const humanise = (s: string): string => s.replace(/_/g, ' ').toLowerCase();

/**
 * Counts read as English, or they read as a bug.
 *
 * "1 plans · 1 frontier points · 1 entries" was live on this page. One local
 * helper, no dependency, and a count can never disagree with its noun again.
 */
const pluralise = (n: number, singular: string, plural = `${singular}s`): string =>
  `${n} ${n === 1 ? singular : plural}`;

/**
 * A leg's kind, said in words.
 *
 * Every collecting leg is SIGNING, so a raw `kind` column repeated the city the
 * reader had just read and told them nothing. The terminal RETURN leg is the
 * one that genuinely differs -- no signers, no fee -- and it is the journey
 * home rather than a stop, so that is the distinction these rows draw.
 */
const LEG_KIND_LABEL: Readonly<Record<LegKind, string>> = {
  SIGNING: 'Signing stop',
  TRANSFER: 'Transfer',
  AUTHENTICATION: 'Authentication',
  RETURN: 'Journey home',
};

/**
 * Completability and the harm gate answer different questions, and only one of
 * them deserves a headline at a time.
 *
 * The harm gate is never told the set is unreachable, so on a permanently
 * incomplete case it cheerfully returns PROCEED -- and the header badged
 * "Structurally infeasible" beside "Proceed", which reads as the product
 * arguing with itself rather than as two findings. When the set cannot be
 * finished, that IS the answer; the harm reasons stay on the page below as
 * supporting detail about what completing it WOULD cost. Presentation only --
 * the engine still computes both, and both are still shown.
 */
function completionIsOffTheTable(detail: CaseDetail): boolean {
  const verdict = detail.completability.verdict;
  if (verdict === 'PERMANENTLY_INCOMPLETE' || verdict === 'PERMANENTLY_IMPAIRED') return true;
  const kind = detail.planning.kind;
  return (
    kind === 'STRUCTURALLY_INFEASIBLE' ||
    kind === 'TIME_INFEASIBLE' ||
    kind === 'BUDGET_INFEASIBLE'
  );
}

type PlanLegRow = Plan['legs'][number];

const legHeadline = (leg: PlanLegRow): string =>
  leg.kind === 'RETURN' ? 'Return to the desk' : leg.city;

const legSubline = (leg: PlanLegRow): string => {
  if (leg.kind === 'RETURN') return `Journey home · from ${leg.city}`;
  if (leg.signerIds.length > 0) {
    return `${LEG_KIND_LABEL[leg.kind]} · ${pluralise(leg.signerIds.length, 'signature')}`;
  }
  return LEG_KIND_LABEL[leg.kind];
};

/* ------------------------------------------------------------ section shell */

function Section({
  id,
  eyebrow,
  title,
  children,
}: {
  id: string;
  eyebrow: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="mt-12">
      <p className="font-mono text-[10px] leading-4 tracking-[0.18em] text-accent-ink uppercase">
        {eyebrow}
      </p>
      <h2
        id={id}
        className="mt-1.5 font-display text-xl leading-tight font-semibold tracking-tight text-ink sm:text-2xl"
      >
        {title}
      </h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

/* ------------------------------------------------------------------ glyphs */

type Glyph =
  | 'inbox'
  | 'lens'
  | 'target'
  | 'scales'
  | 'route'
  | 'quill'
  | 'check'
  | 'cross'
  | 'dark';

const GLYPH_PATH: Readonly<Record<Glyph, ReactNode>> = {
  inbox: <path d="M2.5 9h3.2l1.1 1.8h2.4L10.3 9h3.2M2.5 9l2-5.5h7l2 5.5v4h-11z" />,
  lens: (
    <>
      <circle cx="7" cy="7" r="4" />
      <path d="M10 10l3.5 3.5" />
    </>
  ),
  target: (
    <>
      <circle cx="8" cy="8" r="5.2" />
      <circle cx="8" cy="8" r="1.6" />
    </>
  ),
  scales: <path d="M8 3v10M3.5 6h9M3.5 6L2 9.5h3zM12.5 6L11 9.5h3zM5 13h6" />,
  route: <path d="M2.5 11.5c3 0 3-7 5.5-7s2.5 7 5.5 7M11.5 9.5l2 2-2 2" />,
  quill: <path d="M3 13.2c2.4-2.4 4-5.4 9.4-10.2.6 5.4-3.6 8.6-7 9.6zM3 13.2l2.6-.6" />,
  check: <path d="M3 8.6l3.4 3.4L13 4.6" />,
  cross: <path d="M4 4l8 8M12 4l-8 8" />,
  dark: (
    <>
      <circle cx="8" cy="8" r="5.2" />
      <path d="M4.3 11.7l7.4-7.4" />
    </>
  ),
};

function LedgerGlyph({ glyph }: { glyph: Glyph }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {GLYPH_PATH[glyph]}
    </svg>
  );
}

const EVENT_GLYPH: Readonly<Record<CaseEventKind, Glyph>> = {
  INTAKE: 'inbox',
  TRIAGE_RESULT: 'lens',
  SET_CHOSEN: 'target',
  UNDERWRITTEN: 'scales',
  PLAN_SELECTED: 'route',
  PLAN_INVALIDATED: 'cross',
  LEG_DISPATCHED: 'route',
  CUSTODY_TRANSFER: 'route',
  SIGNATURE_OBTAINED: 'quill',
  SIGNATURE_REFUSED: 'cross',
  EVENT_CANCELLED: 'cross',
  RUNNER_WENT_DARK: 'dark',
  ITEM_RECOVERED: 'check',
  AUTHENTICATED: 'check',
  FINISHED: 'check',
  LISTED: 'target',
  SETTLED: 'scales',
  ABANDONED: 'cross',
};

type Tone = 'neutral' | 'positive' | 'caution' | 'negative';

const EVENT_TONE: Readonly<Record<CaseEventKind, Tone>> = {
  INTAKE: 'neutral',
  TRIAGE_RESULT: 'caution',
  SET_CHOSEN: 'neutral',
  UNDERWRITTEN: 'neutral',
  PLAN_SELECTED: 'neutral',
  PLAN_INVALIDATED: 'negative',
  LEG_DISPATCHED: 'neutral',
  CUSTODY_TRANSFER: 'neutral',
  SIGNATURE_OBTAINED: 'positive',
  SIGNATURE_REFUSED: 'negative',
  EVENT_CANCELLED: 'negative',
  RUNNER_WENT_DARK: 'negative',
  ITEM_RECOVERED: 'positive',
  AUTHENTICATED: 'positive',
  FINISHED: 'positive',
  LISTED: 'neutral',
  SETTLED: 'positive',
  ABANDONED: 'negative',
};

/**
 * The four entries that carry the failure stories. They get their own weight
 * rather than being one more line in a grey list, because five of the six
 * things that went wrong in this book exist nowhere except the ledger.
 */
const EVENT_LOUD: ReadonlySet<CaseEventKind> = new Set<CaseEventKind>([
  'RUNNER_WENT_DARK',
  'EVENT_CANCELLED',
  'SIGNATURE_REFUSED',
  'TRIAGE_RESULT',
]);

/* ------------------------------------------------------------------ ledger */

function LedgerEntry({ event, openedOn }: { event: CaseEvent; openedOn: number }) {
  const tone = EVENT_TONE[event.kind];
  const loud = EVENT_LOUD.has(event.kind);
  const signer = signerName(event.signerId);
  const runner = event.runnerId === null ? null : holderName(event.runnerId);

  const nodeTone =
    tone === 'negative'
      ? 'border-negative bg-negative-soft text-negative'
      : tone === 'positive'
        ? 'border-positive bg-positive-soft text-positive'
        : tone === 'caution'
          ? 'border-caution bg-caution-soft text-caution'
          : 'border-rule-strong bg-paper-sunken text-ink-faint';

  const kindTone =
    tone === 'negative'
      ? 'text-negative'
      : tone === 'caution'
        ? 'text-caution'
        : tone === 'positive'
          ? 'text-positive'
          : 'text-ink-faint';

  const body = loud
    ? tone === 'negative'
      ? 'border-l-2 border-l-negative bg-negative-soft'
      : 'border-l-2 border-l-caution bg-caution-soft'
    : 'border-l-2 border-l-transparent';

  return (
    <li className="relative pl-10">
      <span
        className={cx(
          'absolute top-1 left-0 flex h-7 w-7 items-center justify-center rounded-xs border',
          nodeTone,
        )}
      >
        <LedgerGlyph glyph={EVENT_GLYPH[event.kind]} />
      </span>

      <div className={cx('rounded-r-sm py-1.5 pr-2 pl-3', body)}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span
            className={cx(
              'font-mono text-[10px] leading-4 tracking-[0.12em] uppercase',
              loud && 'font-semibold',
              kindTone,
            )}
          >
            {humanise(event.kind)}
          </span>
          <DateText day={event.day} className="text-xs text-ink-muted" />
          <span className="tnum font-mono text-[10px] text-ink-faint">
            day {event.day - openedOn}
          </span>
          <span className="font-mono text-[10px] tracking-[0.08em] text-ink-faint">
            {event.actor}
          </span>
          {event.amountCents !== null ? (
            <span className="ml-auto text-xs font-medium text-ink">
              <Money cents={event.amountCents} />
            </span>
          ) : null}
        </div>

        <p
          className={cx(
            'mt-1 max-w-prose text-sm leading-6',
            loud ? 'font-medium text-ink' : 'text-ink-muted',
          )}
        >
          {event.summary}
        </p>

        {signer !== null || runner !== null || event.evidenceImage !== null ? (
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] tracking-[0.06em] text-ink-faint">
            {signer !== null ? <span>signer · {signer}</span> : null}
            {runner !== null ? <span>holder · {runner}</span> : null}
            {event.evidenceImage !== null ? (
              <span>custody image · {event.evidenceImage}</span>
            ) : null}
          </p>
        ) : null}
      </div>
    </li>
  );
}

function CustodyLedger({ detail }: { detail: CaseDetail }) {
  const events = sorted(detail.kase.events, byNumber((e) => e.seq));
  const loudCount = events.filter((e) => EVENT_LOUD.has(e.kind)).length;

  return (
    <Card ariaLabel="Custody ledger">
      <CardHeader>
        <CardTitle>Custody ledger</CardTitle>
        <span className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
          {pluralise(events.length, 'entry', 'entries')} · append-only
        </span>
      </CardHeader>
      <CardBody>
        <p className="max-w-prose leading-6 text-ink-muted">
          Every dispatch, transfer, refusal, cancellation and authentication, in sequence.
          Provenance is the product: a complete item nobody can vouch for is a cheaper item.
          {loudCount > 0 ? (
            <>
              {' '}
              <span className="font-medium text-ink">
                {pluralise(loudCount, 'entry', 'entries')} {loudCount === 1 ? 'is' : 'are'} marked
              </span>{' '}
              — those are the ones that changed what this case could ever be.
            </>
          ) : null}
        </p>

        <ol className="relative mt-5 flex flex-col gap-4">
          <span aria-hidden="true" className="absolute top-2 bottom-2 left-[13px] w-px bg-rule" />
          {events.map((event) => (
            <LedgerEntry
              key={`${event.seq}-${event.idempotencyKey}`}
              event={event}
              openedOn={detail.kase.openedOn}
            />
          ))}
        </ol>
      </CardBody>
      <CardFooter>
        <span className="inline-flex flex-wrap items-center gap-1.5">
          Every entry, actor, amount and custody image reference above is invented. <SimBadge />
        </span>
      </CardFooter>
    </Card>
  );
}

/* ---------------------------------------------------------- authentication */

function AuthMatrix({ detail }: { detail: CaseDetail }) {
  const cellBySigner = new Map<string, SignatureCell>(
    detail.item.cells.map((c) => [c.signerId as string, c]),
  );
  const taintedCount = detail.completability.tainted.length;

  return (
    <Card ariaLabel="Authentication matrix">
      <CardHeader>
        <CardTitle>Authentication matrix</CardTitle>
        {taintedCount > 0 ? (
          <Badge variant="negative">{taintedCount} tainted</Badge>
        ) : (
          <Badge variant="neutral">No taint found</Badge>
        )}
      </CardHeader>
      <CardBody className="px-0 pt-0">
        <Table caption="One row per member of the recognized set: presence, signature quality, authentication tier and letter-of-authenticity reference.">
          <THead>
            <TR>
              <TH>Member</TH>
              <TH>Presence</TH>
              <TH numeric>Quality</TH>
              <TH>Auth tier</TH>
              <TH>LOA reference</TH>
              <TH>Note</TH>
            </TR>
          </THead>
          <TBody>
            {detail.members.map((member: Signer) => {
              const cell = cellBySigner.get(member.id as string);
              const presence = cell?.presence ?? 'ABSENT';
              const tainted = presence === 'PRESENT_TAINTED';
              return (
                <TR
                  key={member.id}
                  className={tainted ? 'border-l-4 border-l-negative bg-negative-soft' : undefined}
                >
                  <TH scope="row">
                    <span
                      className={cx(
                        'block font-sans text-sm tracking-normal normal-case',
                        tainted ? 'font-semibold text-negative' : 'font-medium text-ink',
                      )}
                    >
                      {member.name}
                    </span>
                    <span className="mt-0.5 block text-[10px] tracking-[0.08em] text-ink-faint">
                      {member.tier} · {humanise(member.status)}
                    </span>
                  </TH>
                  <TD>
                    {tainted ? (
                      <Badge variant="negative">Present · tainted</Badge>
                    ) : presence === 'PRESENT_GOOD' ? (
                      <Badge variant="positive">Present · good</Badge>
                    ) : (
                      <Badge variant="neutral">Absent</Badge>
                    )}
                  </TD>
                  <TD numeric>{cell?.quality ?? '—'}</TD>
                  <TD>{cell?.authTier ? TIER_LABEL[cell.authTier] : '—'}</TD>
                  <TD>
                    <span className="font-mono text-xs text-ink-muted">{cell?.loaRef ?? '—'}</span>
                  </TD>
                  <TD>
                    <span
                      className={cx(
                        'block max-w-[22rem] text-xs leading-5 whitespace-normal',
                        tainted ? 'font-medium text-negative' : 'text-ink-muted',
                      )}
                    >
                      {cell !== undefined && cell.note.length > 0 ? cell.note : '—'}
                    </span>
                  </TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      </CardBody>
      <CardFooter>
        <span className="block max-w-prose leading-5">
          <span className="font-medium text-ink">On a tainted row.</span> A signature judged not
          genuine is an unremovable defect occupying a position on a finite surface. It cannot be
          lifted, and adding the rest of the set does not dilute it — so a <em>complete</em> item
          carrying one is worth less, permanently, than a clean partial.
        </span>
      </CardFooter>
    </Card>
  );
}

/* --------------------------------------------------------------- valuation */

function ValuationPanel({ detail }: { detail: CaseDetail }) {
  const v = detail.valuation;
  const ceilingBite = v.preCeilingCents - v.valueCents;

  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Card ariaLabel="Valuation breakdown">
        <CardHeader>
          <CardTitle>Valuation breakdown</CardTitle>
          <SimBadge />
        </CardHeader>
        <CardBody className="px-0 pt-0">
          <Table caption="Every line of the valuation, in composition order.">
            <THead>
              <TR>
                <TH>Line</TH>
                <TH>Kind</TH>
                <TH numeric>Amount</TH>
              </TR>
            </THead>
            <TBody>
              {v.lines.map((line, i) => (
                <TR key={`${line.kind}-${i}`}>
                  <TD>
                    <span className="block font-medium text-ink">{line.label}</span>
                    <span className="mt-0.5 block max-w-prose text-xs leading-5 whitespace-normal text-ink-muted">
                      {line.detail}
                    </span>
                  </TD>
                  <TD>
                    <Badge variant={LINE_TONE[line.kind]}>{humanise(line.kind)}</Badge>
                  </TD>
                  <TD numeric>
                    <span
                      className={cx(
                        'font-medium',
                        line.amountCents < 0 ? 'text-negative' : 'text-ink',
                      )}
                    >
                      <Money cents={line.amountCents} />
                    </span>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardBody>
        <CardFooter>
          <span className="block max-w-prose leading-5">
            The ceiling is applied last, and softly. A hard cap would drive the marginal value of
            the last signature to exactly zero — which is the number this desk sells.
          </span>
        </CardFooter>
      </Card>

      <div className="flex flex-col gap-3">
        <StatTile
          label="What the next signature is worth"
          value={
            detail.marginalNextCents === null ? (
              '—'
            ) : (
              <MoneyShort cents={detail.marginalNextCents} />
            )
          }
          delta={
            detail.marginalNextCents === null
              ? 'nothing left to obtain'
              : 'uplift, obtained witnessed'
          }
          deltaTone={
            detail.marginalNextCents !== null && detail.marginalNextCents > 0
              ? 'positive'
              : 'neutral'
          }
          footnote="Marginal, not average: the set premium lands only at exact closure, so the last signature is never worth what the first one was."
        />

        <Card ariaLabel="Valuation summary">
          <CardBody className="py-3">
            <DefinitionList
              layout="columns"
              items={[
                { term: 'Pre-ceiling', value: <Money cents={v.preCeilingCents} /> },
                {
                  term: 'Final value',
                  value: (
                    <span className="font-display text-lg font-semibold text-ink">
                      <Money cents={v.valueCents} />
                    </span>
                  ),
                },
                {
                  term: 'Ceiling bite',
                  value:
                    ceilingBite > 0 ? (
                      <span className="text-caution">
                        <Money cents={-ceilingBite} /> absorbed by the soft ceiling
                      </span>
                    ) : (
                      <span className="text-ink-muted">None — well below the market ceiling</span>
                    ),
                },
                {
                  term: 'Confidence band',
                  value: (
                    <span>
                      <Money cents={v.confidenceLowCents} /> —{' '}
                      <Money cents={v.confidenceHighCents} />
                      <span className="mt-0.5 block text-xs text-ink-muted">
                        across {v.compCount} {v.compCount === 1 ? 'comparable' : 'comparables'}
                      </span>
                    </span>
                  ),
                },
                {
                  term: 'Floor tier (diagnostic)',
                  value: (
                    <span>
                      <Badge variant={v.floorTier === 'WITNESSED' ? 'positive' : 'caution'}>
                        {TIER_LABEL[v.floorTier]}
                      </Badge>
                      <span className="mt-1 block text-xs leading-5 text-ink-muted">
                        Reported, never the mechanism. Each signature is scaled by its own tier;
                        valuing the whole item off its weakest cell would price four witnessed
                        signatures plus one unauthenticated exactly like five unauthenticated ones.
                      </span>
                    </span>
                  ),
                },
                {
                  term: 'Provenance mix',
                  value: v.tiersHeterogeneous ? (
                    <span className="text-caution">
                      Heterogeneous — a mixed-provenance discount applies
                    </span>
                  ) : (
                    <span className="text-ink-muted">Uniform across the present signatures</span>
                  ),
                },
                {
                  term: 'Object / placement',
                  value: `${humanise(v.objectCondition)} · ${humanise(v.placement)}`,
                },
              ]}
            />
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------- plans */

/**
 * The best rejected alternative for a leg, worded honestly.
 *
 * The delta is all-in, not a fee comparison, so a NEGATIVE delta is a real and
 * interesting case: the other window quoted less in fees and still lost, on
 * transfer or on timing. Printing "worse" over a negative number would be a
 * lie, so each sign gets its own sentence.
 */
function RejectedNote({ leg }: { leg: PlanLegRow }) {
  if (leg.rejectedAlternative === null || leg.rejectedAlternative === '') return null;
  const delta = leg.rejectedDeltaCents;
  return (
    <span className="mt-1 block text-ink-faint">
      Rejected: {leg.rejectedAlternative}
      {delta === null ? (
        '.'
      ) : delta > 0 ? (
        <>
          {' — '}
          <Money cents={delta} /> more, all in.
        </>
      ) : delta < 0 ? (
        <>
          {' — '}
          <Money cents={-delta} /> cheaper on fees, but it lost this leg on transfer or timing.
        </>
      ) : (
        <>{' — the same money all in; this one wins on timing.'}</>
      )}
    </span>
  );
}

function PlanLegsTable({ plan }: { plan: Plan }) {
  return (
    <Table caption="Legs of the plan, in the order the item travels.">
      <THead>
        <TR>
          <TH numeric>#</TH>
          <TH>Leg</TH>
          <TH>Holder</TH>
          <TH>Signers</TH>
          <TH>Tier</TH>
          <TH numeric>Cost</TH>
          <TH>Why this leg</TH>
        </TR>
      </THead>
      <TBody>
        {plan.legs.map((leg) => (
          <TR key={leg.index}>
            <TD numeric>{leg.index + 1}</TD>
            <TD>
              <span className="block font-medium text-ink">{legHeadline(leg)}</span>
              <span className="mt-0.5 block font-mono text-[10px] tracking-[0.08em] text-ink-faint uppercase">
                {legSubline(leg)}
              </span>
            </TD>
            <TD>{holderName(leg.holderId)}</TD>
            <TD>
              {leg.signerIds.length === 0
                ? '—'
                : leg.signerIds.map((id) => signerName(id)).join(', ')}
            </TD>
            <TD>{leg.authTier === null ? '—' : TIER_LABEL[leg.authTier]}</TD>
            <TD numeric>
              <Money cents={leg.totalCents} />
            </TD>
            <TD>
              <span className="block max-w-[24rem] text-xs leading-5 whitespace-normal text-ink-muted">
                {leg.rationale}
                <RejectedNote leg={leg} />
              </span>
            </TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

function PlanHeadline({ plan }: { plan: Plan }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <StatTile
        label="All-in cost"
        value={<MoneyShort cents={plan.costCents} />}
        delta={
          <>
            incl. <MoneyShort cents={plan.expectedLossCents} /> expected loss
          </>
        }
      />
      <StatTile
        label="Completion"
        value={<span className="text-xl"><DateText day={plan.completionDay} /></span>}
        delta={`${plan.elapsedDays} days elapsed`}
      />
      <StatTile
        label="Net uplift"
        value={<MoneyShort cents={plan.netUpliftCents} />}
        delta={plan.netUpliftCents >= 0 ? 'after every cost' : 'the route costs more than it adds'}
        deltaTone={plan.netUpliftCents >= 0 ? 'positive' : 'negative'}
      />
      <StatTile
        label="Survival"
        value={<Pct ppm={plan.survivalPpm} />}
        delta="reported, never optimised"
        deltaTone={plan.survivalPpm >= 900000 ? 'positive' : 'negative'}
      />
    </div>
  );
}

function InfeasibleCard({
  heading,
  explanation,
  facts,
  children,
}: {
  heading: string;
  explanation: string;
  facts: readonly { readonly term: ReactNode; readonly value: ReactNode }[];
  children?: ReactNode;
}) {
  return (
    <Card ariaLabel={heading} className="overflow-hidden">
      <div aria-hidden="true" className="h-1 w-full bg-negative" />
      <CardHeader>
        <CardTitle>{heading}</CardTitle>
        <Badge variant="negative">No route</Badge>
      </CardHeader>
      <CardBody>
        <p className="max-w-prose border-l-2 border-negative bg-negative-soft py-2 pl-3 font-display text-lg leading-7 text-balance text-ink">
          {explanation}
        </p>
        <p className="mt-3 max-w-prose text-sm leading-6 text-ink-muted">
          Infeasibility is a first-class answer here, not an empty result set. Knowing that no route
          exists is worth more than a cheapest-route number that quietly assumes one does.
        </p>
        <DefinitionList className="mt-4" layout="columns" items={[...facts]} />
        {children}
      </CardBody>
    </Card>
  );
}

function PlanSummary({ detail }: { detail: CaseDetail }) {
  const planning: PlanningResult = detail.planning;

  switch (planning.kind) {
    case 'FEASIBLE': {
      const recommended =
        planning.plans.find((p) => p.label === planning.recommended) ?? planning.plans.at(0);
      if (recommended === undefined) {
        return (
          <Card ariaLabel="Plan">
            <CardBody>
              <p className="leading-6 text-ink-muted">
                The solver returned a feasible verdict with no plan attached, so there is nothing to
                route. That is a solver bug rather than a case fact, and it is reported rather than
                hidden.
              </p>
            </CardBody>
          </Card>
        );
      }
      // A closed set still solves: with nothing left to obtain the solver
      // returns a route of zero legs, at zero cost, completing today. The
      // engine is not wrong -- the question was empty -- but rendering it as a
      // plan produced "$0 all-in, 0 days elapsed" over a headed, rowless table.
      // The honest answer is that there is no journey to show.
      if (recommended.legs.length === 0) {
        return (
          <Card ariaLabel="Plan">
            <CardHeader>
              <CardTitle>The plan</CardTitle>
              <Badge variant="positive">Nothing to route</Badge>
            </CardHeader>
            <CardBody>
              <EmptyState
                title="Every member of this set is already on the object"
                body={
                  <>
                    There is no route to plan, because there is nothing left to obtain. What remains
                    is a finishing and authentication decision, not a logistics one — so there is
                    no cost, no itinerary and no uplift to quote here.
                  </>
                }
              />
            </CardBody>
          </Card>
        );
      }
      return (
        <div className="flex flex-col gap-3">
          <PlanHeadline plan={recommended} />
          <Card ariaLabel="Recommended plan">
            <CardHeader>
              <div>
                <p className="font-mono text-[10px] tracking-[0.14em] text-positive uppercase">
                  Feasible · recommended
                </p>
                <CardTitle className="mt-1">{humanise(recommended.label)}</CardTitle>
              </div>
              <span className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                {pluralise(planning.plans.length, 'plan')} ·{' '}
                {pluralise(planning.frontier.length, 'frontier point')} ·{' '}
                {pluralise(planning.contingencies.length, 'contingency', 'contingencies')}
              </span>
            </CardHeader>
            <CardBody className="px-0 pt-0">
              <PlanLegsTable plan={recommended} />
            </CardBody>
            <CardFooter>
              Binding constraint: <span className="text-ink">{recommended.bindingConstraint}</span>
            </CardFooter>
          </Card>
        </div>
      );
    }

    case 'PARTIAL': {
      const obtained = planning.obtained.map((id) => signerName(id)).join(', ');
      const unobtainable = planning.unobtainable.map((id) => signerName(id)).join(', ');
      return (
        <div className="flex flex-col gap-3">
          <Card ariaLabel="Partial result">
            <CardHeader>
              <CardTitle>Partial: the deadline buys some of the set, not all of it</CardTitle>
              <Badge variant="caution">Partial</Badge>
            </CardHeader>
            <CardBody>
              <p className="max-w-prose leading-6 text-ink-muted">
                Four of five by the date you actually have is a better answer than a cheapest-route
                number that silently slips the date. Both halves are priced here.
              </p>
              <DefinitionList
                className="mt-4"
                layout="columns"
                items={[
                  {
                    term: 'Obtainable in time',
                    value: obtained.length > 0 ? obtained : 'None',
                  },
                  {
                    term: 'Not obtainable',
                    value: (
                      <span className="font-medium text-negative">
                        {unobtainable.length > 0 ? unobtainable : 'None'}
                      </span>
                    ),
                  },
                  {
                    term: 'Marginal cost of the last one',
                    value:
                      planning.marginalCostOfLastCents === null ? (
                        <span className="text-ink-muted">
                          Not priced — there is no route to it at any cost
                        </span>
                      ) : (
                        <Money cents={planning.marginalCostOfLastCents} />
                      ),
                  },
                  {
                    term: 'Extra days for the full set',
                    value:
                      planning.extraDaysForFull === null ? (
                        <span className="text-ink-muted">No number of extra days closes it</span>
                      ) : (
                        `${planning.extraDaysForFull} days beyond the deadline`
                      ),
                  },
                ]}
              />
            </CardBody>
          </Card>

          <PlanHeadline plan={planning.best} />

          <Card ariaLabel="Best plan inside the deadline">
            <CardHeader>
              <CardTitle>Best plan inside the deadline</CardTitle>
              <span className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                {humanise(planning.best.label)}
              </span>
            </CardHeader>
            <CardBody className="px-0 pt-0">
              <PlanLegsTable plan={planning.best} />
            </CardBody>
            <CardFooter>
              Binding constraint:{' '}
              <span className="text-ink">{planning.best.bindingConstraint}</span>
            </CardFooter>
          </Card>
        </div>
      );
    }

    case 'TIME_INFEASIBLE':
      return (
        <InfeasibleCard
          heading="Time infeasible"
          explanation={planning.explanation}
          facts={[
            {
              term: 'Earliest completion',
              value: <DateText day={planning.earliestCompletionDay} />,
            },
            { term: 'Deadline', value: <DateText day={planning.deadlineDay} /> },
            {
              term: 'Shortfall',
              value: (
                <span className="font-medium text-negative">
                  {planning.extraDaysNeeded} days beyond the deadline
                </span>
              ),
            },
          ]}
        />
      );

    case 'BUDGET_INFEASIBLE':
      return (
        <InfeasibleCard
          heading="Budget infeasible"
          explanation={planning.explanation}
          facts={[
            {
              term: 'Cheapest feasible route',
              value: <Money cents={planning.minimumFeasibleCents} />,
            },
            { term: 'Budget on the case', value: <Money cents={planning.budgetCents} /> },
            {
              term: 'Overage',
              value: (
                <span className="font-medium text-negative">
                  <Money cents={planning.overageCents} /> short
                </span>
              ),
            },
          ]}
        />
      );

    case 'STRUCTURALLY_INFEASIBLE':
      return (
        <InfeasibleCard
          heading="Structurally infeasible"
          explanation={planning.explanation}
          facts={[
            { term: 'Reason', value: humanise(planning.reason) },
            {
              term: 'Blocking signers',
              value: (
                <span className="font-medium text-negative">
                  {planning.blockingSigners.length === 0
                    ? 'None named'
                    : planning.blockingSigners.map((id) => signerName(id)).join(', ')}
                </span>
              ),
            },
          ]}
        >
          <p className="mt-4 max-w-prose text-sm leading-6 text-ink-muted">
            This is not a delay. No amount of budget or time produces a route, because the supply
            side of at least one position does not exist: the window is shut, the signer does not
            appear, an exclusivity locks them to a channel this item cannot use, or they decline
            this format outright.
          </p>
        </InfeasibleCard>
      );
  }

  // Exhaustive by construction: `PlanningResult` has exactly five variants and
  // every one is handled above, so TypeScript narrows `planning` to `never`
  // here. A sixth variant fails this line at compile time instead of throwing
  // on a live URL.
  const unhandled: never = planning;
  return (
    <Card ariaLabel="Plan">
      <CardBody>
        <p className="leading-6 text-ink-muted">
          The planner returned a result shape this view does not know:{' '}
          <code className="font-mono text-xs">{JSON.stringify(unhandled)}</code>
        </p>
      </CardBody>
    </Card>
  );
}

/* --------------------------------------------------------------------- page */

/** The `?sandbox=` value, whichever shape Next hands it over in. */
function rawSandboxOf(query: Record<string, string | string[] | undefined>): string | undefined {
  const raw = query.sandbox;
  return Array.isArray(raw) ? raw[0] : raw;
}

/**
 * The miss is raised HERE as well as in the page body, and deliberately.
 * `generateMetadata` runs before the shell is flushed, so calling `notFound()`
 * from it produces an actual 404 status; raising it only from the page body
 * renders the right document under a 200, because by then the response has
 * already begun streaming.
 */
/**
 * Enumerate every case id at build time and refuse anything else.
 *
 * `notFound()` alone was not enough here: with a `loading.tsx` in the segment,
 * Next streams the shell and flushes a 200 before the page body runs, so an
 * unknown id rendered the correct not-found document under the WRONG status
 * code. The case book is a fixed, known set, so enumerating it turns an
 * unknown id into a real 404 -- and makes every one of these pages static.
 */
export const dynamicParams = false;

export function generateStaticParams(): Array<{ caseId: string }> {
  return world.cases.map((c) => ({ caseId: c.id as string }));
}

export async function generateMetadata({
  params,
}: PageProps<'/cockpit/[caseId]'>): Promise<Metadata> {
  const { caseId } = await params;
  // Reading searchParams below makes this route dynamic, which makes the
  // notFound() here load-bearing again rather than belt-and-braces: with a
  // loading.tsx in the segment the shell flushes a 200 before the body runs,
  // so an unknown id would otherwise 200 with a permanently-loading page.
  // The scenario is deliberately NOT decoded here -- a sandbox does not change
  // what the object is called, and metadata should not fork per what-if.
  const detail = caseDetail(caseId as CaseId);
  if (detail === null) notFound();
  return {
    title: detail.item.title,
    description: `${detail.property.title} (${detail.property.year}) — ${detail.set.name}. A simulated completion case.`,
  };
}

export default async function CaseDetailPage({
  params,
  searchParams,
}: PageProps<'/cockpit/[caseId]'>) {
  const { caseId } = await params;
  const query = await searchParams;

  // The planner has always honoured `?sandbox=`; this page did not, so the same
  // link showed two different sets of numbers on two surfaces with nothing to
  // explain the gap -- and this page's own stale-ops notice could never fire,
  // because there were never any ops to go stale. Decoding never throws: a
  // mangled link yields the empty scenario and the real world, not a dead route.
  const rawSandbox = rawSandboxOf(query);
  const scenario = decodeScenario(rawSandbox);
  const detail = caseDetail(caseId as CaseId, scenario);
  if (detail === null) notFound();

  const { kase, item, property, set, completability, harm, valuation } = detail;
  const descriptions = describeScenario(scenario);
  // Only propagate a param that actually decoded to something. A mangled link
  // is dropped here rather than forwarded to the planner to be dropped there.
  const sandboxQuery =
    descriptions.length > 0 && rawSandbox !== undefined
      ? `?sandbox=${encodeURIComponent(rawSandbox)}`
      : '';
  const unreachable = completionIsOffTheTable(detail);

  const memberNames = new Map<string, string>(
    detail.members.map((m) => [m.id as string, m.name]),
  );
  const nameOf = (id: SignerId): string => memberNames.get(id as string) ?? (id as string);

  const failed = kase.outcome !== null && kase.outcome !== 'SOLD';
  const refusing = harm.verdict === 'DO_NOT_COMPLETE' || harm.verdict === 'SELL_AS_IS';
  const nextWindowSigner =
    completability.nextWindowSignerId === null
      ? null
      : nameOf(completability.nextWindowSignerId);

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <nav aria-label="Breadcrumb" className="mb-6">
        <Link
          href="/cockpit"
          className="font-mono text-[11px] tracking-[0.1em] text-ink-muted uppercase no-underline hover:text-ink"
        >
          ← Pipeline board
        </Link>
      </nav>

      {/* ------------------------------------------------------------ header */}
      <header className="border-b border-rule-strong pb-6">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="info">{kase.stage}</Badge>
          {kase.outcome !== null ? (
            <Badge variant={failed ? 'negative' : 'positive'}>{OUTCOME_LABEL[kase.outcome]}</Badge>
          ) : (
            <Badge variant="neutral">Open</Badge>
          )}
          <Badge variant={VERDICT_TONE[completability.verdict]}>
            {humanise(completability.verdict)}
          </Badge>
          {/* The harm verdict is suppressed here, and only here, when the set
              cannot be finished. "Structurally infeasible · Proceed" is not two
              findings, it is a contradiction: the gate was asked whether
              completing this would do harm, a question that no longer arises.
              Both verdicts are still rendered in full further down the page. */}
          {unreachable ? null : (
            <Badge variant={HARM_TONE[harm.verdict]}>{HARM_HEADLINE[harm.verdict]}</Badge>
          )}
          <SimBadge />
        </div>

        <h1 className="mt-3 font-display text-3xl leading-[1.1] font-semibold tracking-tight text-balance text-ink sm:text-4xl">
          {item.title}
        </h1>
        <p className="mt-2 text-base leading-7 text-ink-muted">
          {property.title} · {property.year} · {FORMAT_LABEL[item.format]}
        </p>
        <p className="mt-1 max-w-prose text-sm leading-6 text-ink-muted">
          Chasing <span className="font-medium text-ink">{set.name}</span> — {set.blurb}
        </p>
        {unreachable ? (
          <p className="mt-3 max-w-prose border-l-2 border-rule-strong pl-3 text-sm leading-6 text-ink">
            <span className="font-medium">This set cannot be finished.</span> That is the headline,
            so the do-no-harm gate is not shown beside it as a competing verdict — it was asked
            whether completing this object would damage it, and that question no longer arises. Its
            reading (
            <span className="font-medium">{HARM_HEADLINE[harm.verdict]}</span>
            {harm.reasons.length > 0
              ? `, on ${pluralise(harm.reasons.length, 'reason')}`
              : ', on no reasons'}
            ) is below, as supporting detail on what completion would have cost.
          </p>
        ) : null}

        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile
            label="Value as it stands"
            value={<MoneyShort cents={valuation.valueCents} />}
            delta={`${completability.present.length} of ${set.members.length} clean`}
          />
          <StatTile
            label="Deadline"
            value={
              <span className="text-xl">
                <DateText day={detail.deadlineDay} />
              </span>
            }
            delta={<Countdown to={detail.deadlineDay} now={NOW} />}
          />
          <StatTile
            label="Budget on the case"
            value={<MoneyShort cents={detail.budgetCents} />}
            delta={`consignor split ${kase.consignorSplitBps / 100}%`}
          />
          <StatTile
            label="Consignor"
            value={<span className="font-display text-lg">{kase.consignorName}</span>}
            delta={
              <>
                opened <DateText day={kase.openedOn} />
              </>
            }
          />
        </div>

        <div className="mt-4">
          <ProgressMeter
            fraction={
              set.members.length === 0 ? 0 : completability.present.length / set.members.length
            }
            label={`${set.name} — clean positions`}
            tone={
              completability.verdict === 'PERMANENTLY_IMPAIRED'
                ? 'negative'
                : completability.verdict === 'PERMANENTLY_INCOMPLETE'
                  ? 'caution'
                  : 'accent'
            }
          />
        </div>
      </header>

      {/* ---------------------------------------------------------- staleops */}
      {detail.staleOps.length > 0 ? (
        <div
          role="note"
          aria-label="Stale scenario operations"
          className="mt-6 rounded-sm border border-caution bg-caution-soft px-4 py-3"
        >
          <p className="font-mono text-[10px] tracking-[0.14em] text-caution uppercase">
            Stale scenario operations
          </p>
          <p className="mt-1 max-w-prose text-sm leading-6 text-ink">
            These sandbox overrides no longer apply to this case. The world moved past them, so they
            were dropped rather than silently applied to the wrong row:
          </p>
          <ul className="mt-2 flex flex-col gap-1">
            {detail.staleOps.map((op, i) => (
              <li key={`${i}-${op}`} className="font-mono text-xs text-ink-muted">
                {op}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {descriptions.length > 0 ? (
        <div
          role="note"
          aria-label="Sandbox scenario"
          className="mt-6 flex flex-wrap items-center gap-2 rounded-sm border border-accent/40 bg-accent-soft px-4 py-2.5"
        >
          <Badge variant="info">Sandbox</Badge>
          <span className="text-sm text-ink">
            You are looking at a what-if, not the file: {descriptions.join('; ')}. Every valuation,
            cost and verdict below is solved against that scenario.
          </span>
          <Link
            href={`/cockpit/${kase.id}`}
            className="font-mono text-[11px] tracking-[0.1em] text-accent-ink uppercase underline decoration-accent/40 underline-offset-2"
          >
            Back to the file
          </Link>
        </div>
      ) : null}

      {/* ----------------------------------------------------------- verdict */}
      <Section id="verdict" eyebrow="The gate" title="Verdict">
        <div className="grid gap-3 lg:grid-cols-2">
          <Card ariaLabel="Completability">
            <CardHeader>
              <CardTitle>Completability</CardTitle>
              <Badge variant={VERDICT_TONE[completability.verdict]}>
                {humanise(completability.verdict)}
              </Badge>
            </CardHeader>
            <CardBody>
              <p className="max-w-prose font-display text-lg leading-7 text-balance text-ink">
                {completability.explanation}
              </p>

              <DefinitionList
                className="mt-4"
                layout="columns"
                items={[
                  {
                    term: `Present, clean (${completability.present.length})`,
                    value:
                      completability.present.length === 0 ? (
                        <span className="text-ink-muted">None</span>
                      ) : (
                        completability.present.map(nameOf).join(', ')
                      ),
                  },
                  {
                    term: `Still missing (${completability.missing.length})`,
                    value:
                      completability.missing.length === 0 ? (
                        <span className="text-ink-muted">None</span>
                      ) : (
                        completability.missing.map(nameOf).join(', ')
                      ),
                  },
                  {
                    term: `Tainted (${completability.tainted.length})`,
                    value:
                      completability.tainted.length === 0 ? (
                        <span className="text-ink-muted">None</span>
                      ) : (
                        <span className="font-medium text-negative">
                          {completability.tainted.map(nameOf).join(', ')}
                        </span>
                      ),
                  },
                  {
                    term: `Permanently closed (${completability.permanentlyClosed.length})`,
                    value:
                      completability.permanentlyClosed.length === 0 ? (
                        <span className="text-ink-muted">None</span>
                      ) : (
                        <span className="font-medium text-caution">
                          {completability.permanentlyClosed.map(nameOf).join(', ')}
                        </span>
                      ),
                  },
                  {
                    term: 'Next window shuts',
                    value:
                      completability.nextWindowClosesInDays === null ? (
                        <span className="text-ink-muted">
                          No countdown — nothing left with a closing window
                        </span>
                      ) : (
                        <span className="text-caution">
                          {nextWindowSigner ?? 'A member'} in{' '}
                          <span className="tnum font-semibold">
                            {completability.nextWindowClosesInDays}
                          </span>{' '}
                          days
                        </span>
                      ),
                  },
                ]}
              />
            </CardBody>
          </Card>

          <Card ariaLabel="Do-no-harm assessment" className="overflow-hidden">
            {refusing ? <div aria-hidden="true" className="h-1 w-full bg-accent" /> : null}
            <CardHeader>
              <CardTitle>Do no harm</CardTitle>
              <Badge variant={HARM_TONE[harm.verdict]}>{HARM_HEADLINE[harm.verdict]}</Badge>
            </CardHeader>
            <CardBody>
              <p className="max-w-prose font-display text-2xl leading-8 font-semibold text-balance text-ink">
                {HARM_HEADLINE[harm.verdict]}
              </p>
              <p className="mt-2 max-w-prose text-sm leading-6 text-ink-muted">
                {HARM_FRAMING[harm.verdict]}
              </p>

              <p className="mt-4 flex items-baseline gap-2">
                <span className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                  Value at risk
                </span>
                <span className="tnum font-display text-xl font-semibold text-negative">
                  <Money cents={harm.valueAtRiskCents} />
                </span>
              </p>

              {harm.reasons.length > 0 ? (
                <div className="mt-4">
                  <Table caption="Each reason the do-no-harm gate found, with the value it puts at risk.">
                    <THead>
                      <TR>
                        <TH>Reason</TH>
                        <TH numeric>Impact</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {harm.reasons.map((reason, i) => (
                        <TR key={`${reason.code}-${i}`}>
                          <TD>
                            <span className="block font-medium text-ink">{reason.label}</span>
                            <span className="mt-0.5 block max-w-prose text-xs leading-5 whitespace-normal text-ink-muted">
                              {reason.detail}
                            </span>
                          </TD>
                          <TD numeric>
                            {/* A zero here is deliberate, not a missing number:
                                the deduction is already taken inside the
                                valuation, and the reason's own detail says so.
                                Printing "$0.00" in alarm red read as a bug. */}
                            {reason.impactCents === 0 ? (
                              <span className="text-xs leading-5 text-ink-muted">
                                already in the valuation
                              </span>
                            ) : (
                              <span className="font-medium text-negative">
                                <Money cents={reason.impactCents} />
                              </span>
                            )}
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </div>
              ) : (
                <p className="mt-4 text-sm leading-6 text-ink-muted">
                  No harm reasons triggered on this object.
                </p>
              )}

              {harm.instructionCardNotes.length > 0 ? (
                <div className="mt-5 rounded-sm border border-dashed border-rule-strong bg-paper-sunken px-3 py-3">
                  <p className="font-mono text-[10px] tracking-[0.14em] text-ink-faint uppercase">
                    Instruction card — travels with the object
                  </p>
                  <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-4 text-sm leading-6 text-ink">
                    {harm.instructionCardNotes.map((note, i) => (
                      <li key={`${i}-${note}`}>{note}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </CardBody>
          </Card>
        </div>
      </Section>

      {/* -------------------------------------------------------------- auth */}
      <Section id="auth" eyebrow="Position by position" title="Authentication matrix">
        <AuthMatrix detail={detail} />
      </Section>

      {/* --------------------------------------------------------- valuation */}
      <Section id="valuation" eyebrow="Explainable, line by line" title="Valuation">
        <ValuationPanel detail={detail} />
      </Section>

      {/* -------------------------------------------------------------- plan */}
      <Section id="plan" eyebrow="The route" title="Plan">
        <PlanSummary detail={detail} />
        <p className="mt-4">
          <Link href={`/planner/${kase.id}${sandboxQuery}`} className={buttonClasses('secondary')}>
            Open the full planner
          </Link>
        </p>
      </Section>

      {/* ------------------------------------------------------------ ledger */}
      <Section id="ledger" eyebrow="Provenance" title="Custody ledger">
        <CustodyLedger detail={detail} />
      </Section>
    </div>
  );
}
