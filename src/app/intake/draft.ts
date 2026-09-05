/**
 * THE WIZARD IS STATELESS. ALL OF ITS STATE IS THE QUERY STRING.
 *
 * There is no database here, on purpose, and there is no localStorage either.
 * Every answer the visitor gives becomes a URL parameter, which buys three
 * things a store would not:
 *
 *   - every half-filled wizard is a shareable link;
 *   - the back button is correct by construction, because there is no state
 *     behind the URL that could disagree with it;
 *   - nothing can be lost, because nothing is being kept.
 *
 * The cost is that the query string is untrusted input from a stranger's
 * address bar. So every parameter is validated, and NOTHING here throws: an
 * unreadable parameter is dropped and reported, never raised. A thrown error in
 * a server component is a dead route in front of a viewer, and a dead route is
 * a far worse outcome than a wizard that quietly forgets one answer.
 */

import { z } from 'zod';

import type { Cents } from '@/lib/core/money';
import { addDays, toEpochDay, type EpochDay } from '@/lib/core/time';
import type { PropertyId, SetId, SignerId } from '@/lib/core/ids';
import { byString, sorted } from '@/lib/core/order';
import type {
  AuthTier, Case, Item, ItemFormat, ObjectCondition, PlacementPreset,
  Property, RecognizedSet, Signer,
} from '@/lib/domain/types';
import { itemById, propertyById, rosterOf, setById, setsForProperty, world } from '@/lib/world';
import { NOW, completabilityOf } from '@/lib/data/views';
import type { IntakeDraft } from '@/lib/engine/quote';

/* ------------------------------------------------------------ param names */

/**
 * Short names, because these end up in a link somebody pastes into a message.
 * They are a public API the moment the first link is shared, so they are
 * declared once here rather than spelled out at each call site.
 */
export const PARAM = {
  property: 'p',
  set: 's',
  format: 'f',
  condition: 'c',
  have: 'have',
  taint: 'taint',
  /** Marker: step 4 was submitted. An empty answer there is a real answer. */
  signaturesAnswered: 'sig',
  placement: 'pl',
  personalised: 'pers',
  inboundTier: 'at',
  deadline: 'dl',
  budget: 'b',
} as const;

/* -------------------------------------------------------------- vocabulary */

export const ITEM_FORMATS = [
  'ONE_SHEET_POSTER', 'MINI_POSTER', 'PHOTO_8X10', 'SCRIPT', 'HELMET',
  'BALL', 'JERSEY', 'VINYL_SLEEVE', 'TRADING_CARD', 'CEL',
] as const;

export const OBJECT_CONDITIONS = [
  'MINT', 'NEAR_MINT', 'VERY_FINE', 'FINE', 'GOOD', 'POOR',
] as const;

export const PLACEMENT_PRESETS = [
  'BALANCED', 'BORDER_ONLY', 'CROWDED_CORNER', 'ACROSS_ARTWORK',
] as const;

export const AUTH_TIERS = ['UNAUTHENTICATED', 'OPINION', 'WITNESSED'] as const;

/**
 * These maps are typed against the domain unions, so TypeScript fails the build
 * if the domain gains a format and this file does not. That is the whole reason
 * they are Records and not arrays of pairs.
 */
export const FORMAT_LABEL: Readonly<Record<ItemFormat, string>> = {
  ONE_SHEET_POSTER: 'One-sheet poster',
  MINI_POSTER: 'Mini poster',
  PHOTO_8X10: 'Photograph, 8x10',
  SCRIPT: 'Script or production draft',
  HELMET: 'Helmet',
  BALL: 'Match ball',
  JERSEY: 'Shirt or jersey',
  VINYL_SLEEVE: 'Vinyl sleeve',
  TRADING_CARD: 'Trading card',
  CEL: 'Animation cel',
};

export const CONDITION_LABEL: Readonly<Record<ObjectCondition, string>> = {
  MINT: 'Mint — as issued, no handling',
  NEAR_MINT: 'Near mint — a trace of handling',
  VERY_FINE: 'Very fine — light wear, no loss',
  FINE: 'Fine — visible wear, sound',
  GOOD: 'Good — creasing or edge loss',
  POOR: 'Poor — structural damage',
};

export const PLACEMENT_LABEL: Readonly<Record<PlacementPreset, string>> = {
  BALANCED: 'Balanced across the field',
  BORDER_ONLY: 'Border and white space only',
  CROWDED_CORNER: 'Bunched into one corner',
  ACROSS_ARTWORK: 'Running across the artwork',
};

export const PLACEMENT_NOTE: Readonly<Record<PlacementPreset, string>> = {
  BALANCED:
    'Names distributed left to right in set order, one clear signature-width apart. The arrangement the market reads as a set.',
  BORDER_ONLY:
    'Nothing crosses the printed image, not even a descender. Safest on artwork that carries value of its own.',
  CROWDED_CORNER:
    'Names overlapping in one quadrant. Reads as a scrum rather than a set, and every further name has less clean surface to land on.',
  ACROSS_ARTWORK:
    'Signing already crosses the printed image. On an object with real unsigned value this is defacement, and the gate treats it as one.',
};

export const TIER_LABEL: Readonly<Record<AuthTier, string>> = {
  UNAUTHENTICATED: 'Nothing came with it',
  OPINION: 'An opinion, from the item alone',
  WITNESSED: 'Witnessed at the signing, with paperwork',
};

/* ------------------------------------------------ deadline / budget menus */

/**
 * Deadline and budget are offered as menus rather than free text, and the
 * values in the URL are an epoch-day and an integer number of cents.
 *
 * A `<input type="date">` would put a local-timezone string in the URL and a
 * dollar box would put a float in it — and this application has exactly one
 * money type (integer cents) and exactly one date type (integer epoch-days)
 * precisely so that neither of those can happen. The menu keeps the wire format
 * canonical without a single line of client JavaScript.
 */
export const DEADLINE_OPTIONS: readonly EpochDay[] = [45, 90, 150, 240, 330, 400]
  .map((offset) => addDays(NOW, offset));

export const BUDGET_OPTIONS: readonly Cents[] = [
  100_000, 250_000, 500_000, 1_000_000, 2_500_000, 5_000_000,
];

const MIN_DEADLINE: EpochDay = addDays(NOW, 7);
/** The planner expands opportunities over a 420-day horizon; past it, nothing. */
const MAX_DEADLINE: EpochDay = addDays(NOW, 415);
const MIN_BUDGET: Cents = 10_000;
const MAX_BUDGET: Cents = 20_000_000;

export const DEFAULT_DEADLINE: EpochDay = addDays(NOW, 150);
export const DEFAULT_BUDGET: Cents = 500_000;

/* --------------------------------------------------------------- the schema */

export type SearchParams = Record<string, string | string[] | undefined>;

/**
 * Every field is optional and every enum carries `.catch(undefined)`. The
 * schema's job is to say what a parameter MEANS, not to reject a request: a
 * visitor who hand-edits `f=POSTER` should see the format question again, not
 * a 500.
 */
const paramSchema = z.object({
  p: z.string().max(120).optional().catch(undefined),
  s: z.string().max(120).optional().catch(undefined),
  f: z.enum(ITEM_FORMATS).optional().catch(undefined),
  c: z.enum(OBJECT_CONDITIONS).optional().catch(undefined),
  have: z.array(z.string().max(120)).max(64).catch([]),
  taint: z.array(z.string().max(120)).max(64).catch([]),
  sig: z.string().max(8).optional().catch(undefined),
  pl: z.enum(PLACEMENT_PRESETS).optional().catch(undefined),
  pers: z.string().max(8).optional().catch(undefined),
  at: z.enum(AUTH_TIERS).optional().catch(undefined),
  dl: z.string().max(16).optional().catch(undefined),
  b: z.string().max(16).optional().catch(undefined),
});

type ParsedParams = z.infer<typeof paramSchema>;

const EMPTY_PARAMS: ParsedParams = { have: [], taint: [] };

/** Last value wins, so a duplicated parameter is not an error. */
function one(sp: SearchParams, key: string): string | undefined {
  const raw = sp[key];
  if (raw === undefined) return undefined;
  if (Array.isArray(raw)) return raw.length > 0 ? raw[raw.length - 1] : undefined;
  return raw;
}

/**
 * Accepts both shapes a browser can produce: repeated parameters (which is what
 * a checkbox group submits) and one comma-joined parameter (which is what keeps
 * a shared link short). Supporting only one of them would mean the link the
 * form produces and the link the app writes are different dialects.
 */
function many(sp: SearchParams, key: string): string[] {
  const raw = sp[key];
  if (raw === undefined) return [];
  const values = Array.isArray(raw) ? raw : [raw];
  const out: string[] = [];
  for (const value of values) {
    for (const part of value.split(',')) {
      const trimmed = part.trim();
      if (trimmed.length > 0) out.push(trimmed);
    }
  }
  return out;
}

function truthy(raw: string | undefined): boolean {
  return raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes';
}

/** Integer epoch-day, or an ISO date for a hand-written link. Never a throw. */
function toDay(raw: string | undefined): EpochDay | null {
  if (raw === undefined) return null;
  if (/^-?\d{1,7}$/.test(raw)) {
    const n = Number(raw);
    return Number.isSafeInteger(n) ? n : null;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const day = toEpochDay(raw);
    return Number.isSafeInteger(day) ? day : null;
  }
  return null;
}

function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

/* ---------------------------------------------------------------- the state */

/**
 * What the URL says, resolved against the world.
 *
 * Every step is separately nullable because the wizard reveals a step only once
 * the one before it is answered, and "answered" is a property of the URL rather
 * than of a cursor somewhere. `signaturesAnswered` is a marker rather than an
 * inference from a non-empty list, because an unsigned object is a perfectly
 * good answer to step four.
 */
export interface DraftState {
  readonly property: Property | null;
  readonly set: RecognizedSet | null;
  readonly format: ItemFormat | null;
  readonly condition: ObjectCondition | null;
  readonly signaturesAnswered: boolean;
  readonly present: readonly SignerId[];
  readonly tainted: readonly SignerId[];
  readonly inboundTier: AuthTier;
  readonly placement: PlacementPreset | null;
  readonly personalised: boolean;
  readonly deadlineDay: EpochDay | null;
  readonly budgetCents: Cents | null;
  /** The roster of the chosen property, empty until one is chosen. */
  readonly roster: readonly Signer[];
  /** Non-null only when every step has an answer. */
  readonly draft: IntakeDraft | null;
  /** Parameters that were present and unusable. Shown, never thrown. */
  readonly dropped: readonly string[];
}

export const EMPTY_STATE: DraftState = {
  property: null, set: null, format: null, condition: null,
  signaturesAnswered: false, present: [], tainted: [],
  inboundTier: 'UNAUTHENTICATED', placement: null, personalised: false,
  deadlineDay: null, budgetCents: null, roster: [], draft: null, dropped: [],
};

export function parseDraft(sp: SearchParams): DraftState {
  const raw = {
    p: one(sp, PARAM.property),
    s: one(sp, PARAM.set),
    f: one(sp, PARAM.format),
    c: one(sp, PARAM.condition),
    have: many(sp, PARAM.have),
    taint: many(sp, PARAM.taint),
    sig: one(sp, PARAM.signaturesAnswered),
    pl: one(sp, PARAM.placement),
    pers: one(sp, PARAM.personalised),
    at: one(sp, PARAM.inboundTier),
    dl: one(sp, PARAM.deadline),
    b: one(sp, PARAM.budget),
  };

  const result = paramSchema.safeParse(raw);
  const v: ParsedParams = result.success ? result.data : EMPTY_PARAMS;
  const dropped: string[] = [];

  if (raw.f !== undefined && v.f === undefined) dropped.push(PARAM.format);
  if (raw.c !== undefined && v.c === undefined) dropped.push(PARAM.condition);
  if (raw.pl !== undefined && v.pl === undefined) dropped.push(PARAM.placement);
  if (raw.at !== undefined && v.at === undefined) dropped.push(PARAM.inboundTier);

  /* --- property, then everything that hangs off it --------------------- */

  const property = v.p !== undefined ? propertyById(v.p as PropertyId) ?? null : null;
  if (v.p !== undefined && property === null) dropped.push(PARAM.property);

  const candidateSet = v.s !== undefined ? setById(v.s as SetId) ?? null : null;
  const set =
    property !== null && candidateSet !== null && candidateSet.propertyId === property.id
      ? candidateSet
      : null;
  if (v.s !== undefined && set === null) dropped.push(PARAM.set);

  const roster = property !== null ? rosterOf(property.id) : [];
  const rosterIds = new Set(roster.map((s) => s.id as string));

  const keep = (ids: readonly string[]): SignerId[] =>
    sorted(
      Array.from(new Set(ids.filter((id) => rosterIds.has(id)))),
      byString<string>((s) => s),
    ) as SignerId[];

  const taintedIds = keep(v.taint);
  const taintedSet = new Set<string>(taintedIds);
  // Taint wins: a signature declared disputed is present, so it can never also
  // be counted as a clean one. Letting both through would double-occupy a
  // finite position and quietly inflate the valuation.
  const presentIds = keep(v.have).filter((id) => !taintedSet.has(id as string));

  const unknownSigners = [...v.have, ...v.taint].filter((id) => !rosterIds.has(id));
  if (unknownSigners.length > 0) dropped.push(`${PARAM.have}/${PARAM.taint}`);

  const signaturesAnswered =
    truthy(v.sig) || presentIds.length > 0 || taintedIds.length > 0;

  /* --- deadline and budget, clamped rather than rejected --------------- */

  const rawDay = toDay(v.dl);
  const deadlineDay = rawDay === null ? null : clamp(rawDay, MIN_DEADLINE, MAX_DEADLINE);
  if (v.dl !== undefined && rawDay === null) dropped.push(PARAM.deadline);

  const rawBudget = v.b !== undefined && /^\d{1,12}$/.test(v.b) ? Number(v.b) : null;
  const budgetCents = rawBudget === null ? null : clamp(rawBudget, MIN_BUDGET, MAX_BUDGET);
  if (v.b !== undefined && rawBudget === null) dropped.push(PARAM.budget);

  const complete =
    property !== null && set !== null && v.f !== undefined && v.c !== undefined
    && signaturesAnswered && v.pl !== undefined
    && deadlineDay !== null && budgetCents !== null;

  const draft: IntakeDraft | null =
    complete && property !== null && set !== null
      && v.f !== undefined && v.c !== undefined && v.pl !== undefined
      && deadlineDay !== null && budgetCents !== null
      ? {
        propertyId: property.id,
        setId: set.id,
        format: v.f,
        condition: v.c,
        present: presentIds,
        tainted: taintedIds,
        placement: v.pl,
        personalised: truthy(v.pers),
        inboundTier: v.at ?? 'UNAUTHENTICATED',
        deadlineDay,
        budgetCents,
      }
      : null;

  return {
    property, set,
    format: v.f ?? null,
    condition: v.c ?? null,
    signaturesAnswered,
    present: presentIds,
    tainted: taintedIds,
    inboundTier: v.at ?? 'UNAUTHENTICATED',
    placement: v.pl ?? null,
    personalised: truthy(v.pers),
    deadlineDay, budgetCents, roster, draft,
    dropped: sorted(Array.from(new Set(dropped)), byString<string>((s) => s)),
  };
}

/* ------------------------------------------------------------- encoding */

/** The wire shape. Arrays are comma-joined so a shared link stays readable. */
export interface DraftParams {
  readonly p?: string;
  readonly s?: string;
  readonly f?: ItemFormat;
  readonly c?: ObjectCondition;
  readonly have?: readonly string[];
  readonly taint?: readonly string[];
  readonly sig?: boolean;
  readonly pl?: PlacementPreset;
  readonly pers?: boolean;
  readonly at?: AuthTier;
  readonly dl?: EpochDay;
  readonly b?: Cents;
}

/**
 * Parameters are appended in a FIXED order, so the same draft always produces
 * the same URL. Two links that differ only in parameter order look like two
 * different drafts to a human comparing them in a chat window.
 */
export function toQuery(params: DraftParams): string {
  const qs = new URLSearchParams();
  if (params.p) qs.set(PARAM.property, params.p);
  if (params.s) qs.set(PARAM.set, params.s);
  if (params.f) qs.set(PARAM.format, params.f);
  if (params.c) qs.set(PARAM.condition, params.c);
  if (params.have && params.have.length > 0) qs.set(PARAM.have, params.have.join(','));
  if (params.taint && params.taint.length > 0) qs.set(PARAM.taint, params.taint.join(','));
  if (params.sig) qs.set(PARAM.signaturesAnswered, '1');
  if (params.pl) qs.set(PARAM.placement, params.pl);
  if (params.pers) qs.set(PARAM.personalised, '1');
  if (params.at) qs.set(PARAM.inboundTier, params.at);
  if (params.dl !== undefined) qs.set(PARAM.deadline, String(params.dl));
  if (params.b !== undefined) qs.set(PARAM.budget, String(params.b));
  const s = qs.toString();
  return s.length > 0 ? `?${s}` : '';
}

/** The current state, back on the wire. Used by every "tweak this" link. */
export function stateToParams(state: DraftState): DraftParams {
  return {
    p: state.property?.id,
    s: state.set?.id,
    f: state.format ?? undefined,
    c: state.condition ?? undefined,
    have: state.present as readonly string[],
    taint: state.tainted as readonly string[],
    sig: state.signaturesAnswered,
    pl: state.placement ?? undefined,
    pers: state.personalised,
    at: state.inboundTier,
    dl: state.deadlineDay ?? undefined,
    b: state.budgetCents ?? undefined,
  };
}

/* -------------------------------------------------------- worked examples */

/**
 * A demo where the first thing a visitor must do is type is a demo nobody
 * finishes. These two links fill the entire wizard from a real seeded case, so
 * the payoff arrives before the effort does.
 *
 * They are DERIVED from the world rather than hard-coded: the seed is a
 * reviewable constant that somebody may one day change, and a hard-coded
 * example would then point at an item that no longer exists — a dead link on
 * the one control the page most needs to work.
 */
export interface WorkedExample {
  readonly key: 'one-short' | 'impaired';
  readonly title: string;
  readonly blurb: string;
  readonly params: DraftParams;
}

/** The weakest tier among the signatures already on the object. */
function inboundTierOf(item: Item): AuthTier {
  let floor: AuthTier = 'WITNESSED';
  for (const cell of item.cells) {
    if (cell.presence !== 'PRESENT_GOOD') continue;
    const tier = cell.authTier ?? 'UNAUTHENTICATED';
    if (tier === 'UNAUTHENTICATED') return 'UNAUTHENTICATED';
    if (tier === 'OPINION') floor = 'OPINION';
  }
  return floor;
}

function paramsFor(
  item: Item, set: RecognizedSet, kase: Case | null,
): DraftParams {
  const present = sorted(
    item.cells.filter((c) => c.presence === 'PRESENT_GOOD').map((c) => c.signerId as string),
    byString<string>((s) => s),
  );
  const tainted = sorted(
    item.cells.filter((c) => c.presence === 'PRESENT_TAINTED').map((c) => c.signerId as string),
    byString<string>((s) => s),
  );
  // A closed case's deadline is in the past. Replaying it verbatim would open
  // the wizard on an expired deadline and make every example TIME_INFEASIBLE,
  // which is a bug that would read as a product opinion.
  const deadline = kase !== null && kase.deadlineDay > MIN_DEADLINE
    ? clamp(kase.deadlineDay, MIN_DEADLINE, MAX_DEADLINE)
    : DEFAULT_DEADLINE;
  return {
    p: item.propertyId,
    s: set.id,
    f: item.format,
    c: item.objectCondition,
    have: present,
    taint: tainted,
    sig: true,
    pl: item.placement,
    pers: item.personalised,
    at: inboundTierOf(item),
    dl: deadline,
    b: kase !== null ? clamp(kase.budgetCents, MIN_BUDGET, MAX_BUDGET) : DEFAULT_BUDGET,
  };
}

function oneShortExample(
  item: Item, set: RecognizedSet, property: Property, presentCount: number, kase: Case | null,
): WorkedExample {
  return {
    key: 'one-short',
    title: `${property.title} — one signature short`,
    blurb:
      `${item.title.replace(/ -- /g, ' — ')}. ${presentCount} of ${set.members.length} members `
      + `of ${set.name} are already on it. The whole question is what the last one is worth, `
      + `and what it costs to get before the window shuts.`,
    params: paramsFor(item, set, kase),
  };
}

export function workedExamples(): readonly WorkedExample[] {
  let oneShort: WorkedExample | null = null;
  let impaired: WorkedExample | null = null;

  // world.cases is already deterministically ordered, and is never sorted in
  // place here: it is deep-frozen outside production and an in-place sort would
  // throw at the mutation site.
  for (const kase of world.cases) {
    const item = itemById(kase.itemId);
    const set = setById(kase.setId);
    if (!item || !set) continue;
    const property = propertyById(item.propertyId);
    if (!property) continue;

    const report = completabilityOf(item, set);

    if (impaired === null && report.tainted.length > 0) {
      impaired = {
        key: 'impaired',
        title: `${property.title} — one signature disputed`,
        blurb:
          `${item.title.replace(/ -- /g, ' — ')}. A signature on this object was rejected on `
          + `examination. It occupies a position on a finite surface, so the set can never be `
          + `presented clean — and the engine says so rather than routing around it.`,
        params: paramsFor(item, set, kase),
      };
      continue;
    }

    if (oneShort === null && report.tainted.length === 0 && report.missing.length === 1) {
      oneShort = oneShortExample(item, set, property, report.present.length, kase);
    }
  }

  // Fallback: the seed is a reviewable constant somebody may change, and the
  // cases it produces are not guaranteed to contain a one-short example. The
  // catalogue of items is much larger, so look there before giving up — a
  // missing worked example is a missing front door.
  if (oneShort === null) {
    for (const item of world.items) {
      const property = propertyById(item.propertyId);
      if (!property) continue;
      for (const set of setsForProperty(property.id)) {
        const report = completabilityOf(item, set);
        if (report.tainted.length > 0 || report.missing.length !== 1) continue;
        oneShort = oneShortExample(item, set, property, report.present.length, null);
        break;
      }
      if (oneShort !== null) break;
    }
  }

  const out: WorkedExample[] = [];
  if (oneShort) out.push(oneShort);
  if (impaired) out.push(impaired);
  return out;
}

/** Sets available for the property currently chosen. Empty until one is. */
export function setsFor(property: Property | null): readonly RecognizedSet[] {
  return property === null ? [] : setsForProperty(property.id);
}
