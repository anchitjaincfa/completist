/**
 * THE INSTANT QUOTE.
 *
 * One pure function that turns a validated intake draft into a synthetic `Item`
 * and runs the whole engine over it: valuation, completability, do-no-harm,
 * planner. Nothing here does I/O, reads a clock, or mutates anything it was
 * given, so the same query string always produces the same report — which is
 * the entire point of keeping the wizard's state in the URL.
 *
 * WHY THIS LIVES IN `engine/` BUT IMPORTS `data/views`:
 * `completabilityOf` and `buildPlanRequest` are the ONE composition point
 * between the world and the engine. Re-deriving either here would be a second
 * implementation of the same rule, and the last multi-agent build's real bugs
 * all lived exactly there — where two modules met and quietly disagreed about
 * a value. The layering inversion is the cheaper of the two mistakes.
 *
 * WHAT IS INVENTED AND WHAT IS NOT:
 * A walk-in owner cannot tell us the unsigned base or the market ceiling for
 * their object, so those two numbers are DERIVED, deterministically, from the
 * format and from the cast the set is drawn from (see FORMAT_BASE_CENTS and
 * `ceilingFor`). Every other input comes from the draft. Both derived numbers
 * are surfaced on the report rather than buried, because a valuation that
 * silently invents its own base is a valuation nobody should believe.
 */

import { applyBps, type Cents } from '../core/money';
import type { EpochDay } from '../core/time';
import { itemId, type PropertyId, type SetId, type SignerId } from '../core/ids';
import { byNumber, byString, chain, desc, sorted } from '../core/order';
import type {
  AuthTier, Comp, Item, ItemFormat, ObjectCondition, PlacementPreset,
  Property, RecognizedSet, SignatureCell, Signer, SignerStatus,
} from '../domain/types';
import type {
  CompletabilityReport, HarmAssessment, PlanLeg, PlanningResult, Valuation,
} from '../domain/results';
import { compsForProperty, membersOf, propertyById, rosterOf, setById } from '../world';
import { marginalValueOfAdding, valueItem } from './valuation';
import { assessHarm } from './harm';
import { planCase } from './planner';
import { EMPTY_SCENARIO } from './overlay';
import { NOW, buildPlanRequest, completabilityOf } from '../data/views';

/* --------------------------------------------------------------- the draft */

/**
 * Everything the wizard can know, already validated. This is deliberately flat
 * and made only of primitives and branded ids: it round-trips through a query
 * string, and a nested shape would need an encoding nobody could hand-edit.
 */
export interface IntakeDraft {
  readonly propertyId: PropertyId;
  readonly setId: SetId;
  readonly format: ItemFormat;
  readonly condition: ObjectCondition;
  /** Signatures already on the object and believed genuine. */
  readonly present: readonly SignerId[];
  /** Signatures already on the object and judged NOT genuine. */
  readonly tainted: readonly SignerId[];
  readonly placement: PlacementPreset;
  readonly personalised: boolean;
  /** Documentation that came in WITH the object. Weakest tier is the default. */
  readonly inboundTier: AuthTier;
  readonly deadlineDay: EpochDay;
  readonly budgetCents: Cents;
}

/* ------------------------------------------------------ derived object facts */

/**
 * Unsigned object base by format, in cents — the median of the seeded
 * catalogue's own bases, so a drafted object prices in the same register as the
 * items already on the desk. Condition is NOT folded in here: `valueItem`
 * applies the condition factor itself, and applying it twice was a real bug.
 */
export const FORMAT_BASE_CENTS: Readonly<Record<ItemFormat, Cents>> = {
  ONE_SHEET_POSTER: 52_000,
  MINI_POSTER: 15_000,
  PHOTO_8X10: 8_000,
  SCRIPT: 32_000,
  HELMET: 38_000,
  BALL: 18_000,
  JERSEY: 64_000,
  VINYL_SLEEVE: 6_500,
  TRADING_CARD: 4_500,
  CEL: 45_000,
};

/**
 * Headroom above a clean, fully-closed set. 145% is chosen so that the SOFT
 * ceiling is a real constraint near closure without being a false one on a
 * half-signed object: at these values a partially-signed item never trips the
 * do-no-harm gate's CEILING_BOUND branch merely for existing, which would turn
 * every quote into a spurious SELL_AS_IS.
 */
const CEILING_HEADROOM_BPS = 14_500;

/** Assumed quality of an inbound signature nobody has graded yet. */
const INBOUND_QUALITY = 8;
/** A cell rejected on examination. Low by construction, not by sampling. */
const TAINTED_QUALITY = 5;

/** The single synthetic item id. Prefixed, and never integer-like. */
export const DRAFT_ITEM_ID = itemId('draft_intake');

/**
 * Deterministic simulated reference. FNV-1a over the cell key, so the same
 * draft prints the same card twice — a card that renumbers itself between two
 * prints cannot be used for the one check it exists for (comparing the brief
 * taped to the sleeve against the object that comes back).
 *
 * ALWAYS `SIM-` prefixed. A reference that could be mistaken for a real
 * third-party certificate serial is the one string in this file that could do
 * harm outside the demo.
 */
export function simRef(prefix: string, key: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `SIM-${prefix}-${h.toString(16).toUpperCase().padStart(8, '0')}`;
}

function ceilingFor(
  baseCents: Cents,
  set: RecognizedSet,
  signers: readonly Signer[],
): Cents {
  const standalone = new Map<string, Cents>(signers.map((s) => [s.id as string, s.standaloneValueCents]));
  let total = baseCents + set.closurePremiumCents;
  for (const m of set.members) total += standalone.get(m as string) ?? 0;
  return applyBps(total, CEILING_HEADROOM_BPS);
}

/* ------------------------------------------------------------- the cells */

/**
 * One cell per ROSTER member, not one per set member.
 *
 * The market prices the set, but the object carries whatever it carries: a
 * crew signature outside the recognised set still occupies surface, still
 * carries a tier, and still drags the mixed-provenance floor down. Modelling
 * only the set members would make those signatures invisible to the valuation
 * and visible only to the eye, which is the wrong way round.
 */
function draftCells(
  roster: readonly Signer[],
  draft: IntakeDraft,
): readonly SignatureCell[] {
  const present = new Set(draft.present.map((s) => s as string));
  const tainted = new Set(draft.tainted.map((s) => s as string));

  const rows = roster.map<SignatureCell>((signer) => {
    const key = signer.id as string;

    // Taint wins over presence. A disputed signature is present — that is the
    // whole problem with it — so a signer ticked as both is tainted, never good.
    if (tainted.has(key)) {
      return {
        signerId: signer.id,
        presence: 'PRESENT_TAINTED',
        quality: TAINTED_QUALITY,
        authTier: 'UNAUTHENTICATED',
        // No LOA by construction: the opinion that produced a taint is a
        // REJECTION, and serialising it would put a certificate number on a
        // forgery.
        loaRef: null,
        note: 'Declared disputed at intake. The position is occupied and the defect cannot be removed.',
      };
    }

    if (present.has(key)) {
      return {
        signerId: signer.id,
        presence: 'PRESENT_GOOD',
        quality: INBOUND_QUALITY,
        authTier: draft.inboundTier,
        loaRef:
          draft.inboundTier === 'UNAUTHENTICATED'
            ? null
            : simRef(draft.inboundTier === 'WITNESSED' ? 'SNT' : 'CRG', `${DRAFT_ITEM_ID}:${key}`),
        note:
          draft.inboundTier === 'WITNESSED'
            ? 'Declared witnessed at signing, with paperwork presented at intake.'
            : draft.inboundTier === 'OPINION'
              ? 'Declared examined from the item only; no witness to the signing.'
              : 'No accompanying documentation. Graded on the object alone.',
      };
    }

    return {
      signerId: signer.id,
      presence: 'ABSENT',
      quality: null,
      authTier: null,
      loaRef: null,
      note: 'Position open.',
    };
  });

  return sorted(rows, byString<SignatureCell>((c) => c.signerId as string));
}

function draftItem(
  property: Property,
  set: RecognizedSet,
  roster: readonly Signer[],
  draft: IntakeDraft,
): Item {
  const objectBaseCents = FORMAT_BASE_CENTS[draft.format];
  return {
    id: DRAFT_ITEM_ID,
    propertyId: property.id,
    title: `${property.title} — ${formatLabel(draft.format)} (intake draft)`,
    format: draft.format,
    objectCondition: draft.condition,
    objectBaseCents,
    marketCeilingCents: ceilingFor(objectBaseCents, set, roster),
    placement: draft.placement,
    personalised: draft.personalised,
    cells: draftCells(roster, draft),
    acquiredForCents: null,
  };
}

/**
 * The completed TWIN: the same object with every still-open member of the set
 * obtained at witnessed tier.
 *
 * Valued as a whole object rather than as a sum of marginals, because marginal
 * values are not additive — adding a name re-ranks every other signature's
 * diminishing-returns factor, may close the set, and lands somewhere different
 * on the ceiling curve. Summing them would overstate the projection by exactly
 * the interactions the valuation exists to model.
 *
 * A tainted cell stays tainted in the twin. That is not a modelling shortcut:
 * the position is finite and occupied, so the twin honestly shows an object
 * that can never be presented as a clean complete set. It is the number that
 * makes "permanently impaired" mean something in dollars.
 */
export function completedTwin(item: Item, set: RecognizedSet): Item {
  const members = new Set(set.members.map((m) => m as string));
  const cells = item.cells.map<SignatureCell>((cell) => {
    if (cell.presence !== 'ABSENT') return cell;
    if (!members.has(cell.signerId as string)) return cell;
    return {
      signerId: cell.signerId,
      presence: 'PRESENT_GOOD',
      quality: INBOUND_QUALITY,
      authTier: 'WITNESSED',
      loaRef: simRef('PROJ', `${DRAFT_ITEM_ID}:projected:${cell.signerId as string}`),
      note: 'Projected: obtained at witnessed tier under the plan below.',
    };
  });
  return { ...item, cells };
}

/* ------------------------------------------------------------- the result */

/** What one more signature is worth, for one specific still-open member. */
export interface MarginalLine {
  readonly signerId: SignerId;
  readonly name: string;
  readonly status: SignerStatus;
  readonly tier: Signer['tier'];
  readonly valueCents: Cents;
  /** False when the window is shut: the uplift is real but unreachable. */
  readonly reachable: boolean;
}

export interface QuoteResult {
  readonly simulated: true;
  readonly property: Property;
  readonly set: RecognizedSet;
  readonly members: readonly Signer[];
  readonly roster: readonly Signer[];
  readonly comps: readonly Comp[];
  readonly item: Item;
  readonly valuation: Valuation;
  readonly completability: CompletabilityReport;
  readonly harm: HarmAssessment;
  /**
   * Null when there is nothing left to obtain. The five PlanningResult variants
   * are all first-class answers; "no targets" is a sixth state that is NOT an
   * infeasibility and must not be dressed up as one.
   */
  readonly planning: PlanningResult | null;
  /** Value of the completed twin, valued as a whole object. */
  readonly projectedCompletedCents: Cents;
  readonly upliftCents: Cents;
  /** False when a closed window makes the completed twin unreachable at any price. */
  readonly completionReachable: boolean;
  readonly marginals: readonly MarginalLine[];
  /** The signature the plan would actually collect first, where there is a plan. */
  readonly nextSignature: MarginalLine | null;
  readonly nextSignatureCostCents: Cents | null;
  readonly deadlineDay: EpochDay;
  readonly budgetCents: Cents;
  readonly asOf: EpochDay;
}

/* ------------------------------------------------------------------ labels */

export function formatLabel(format: ItemFormat): string {
  return format.replace(/_/g, ' ').toLowerCase();
}

export function conditionLabel(condition: ObjectCondition): string {
  return condition.replace(/_/g, ' ').toLowerCase();
}

export function placementLabel(placement: PlacementPreset): string {
  return placement.replace(/_/g, ' ').toLowerCase();
}

/* -------------------------------------------------------------- the quote */

/**
 * The whole engine, over one draft.
 *
 * Returns null rather than throwing when the draft names a property or set the
 * world does not have. A thrown error inside a server component is a dead route
 * in front of a viewer; a null is a panel that says so and offers a way back.
 */
export function quote(draft: IntakeDraft): QuoteResult | null {
  const property = propertyById(draft.propertyId);
  if (!property) return null;
  const set = setById(draft.setId);
  if (!set || set.propertyId !== property.id) return null;

  const roster = rosterOf(property.id);
  const comps = compsForProperty(property.id);
  const item = draftItem(property, set, roster, draft);

  /* 1. what it is worth as it stands */
  const valuation = valueItem({ item, set, signers: roster, comps });

  /* 2. what can still be done to it, and what never can */
  const completability = completabilityOf(item, set);

  /* 3. what it would be worth finished — as a whole object, not a sum */
  const twin = completedTwin(item, set);
  const projected = valueItem({ item: twin, set, signers: roster, comps });
  const projectedCompletedCents = projected.valueCents;
  const upliftCents = projectedCompletedCents - valuation.valueCents;
  const completionReachable = completability.permanentlyClosed.length === 0;

  /* 4. what each individual missing signature is worth */
  const byId = new Map<string, Signer>(roster.map((s) => [s.id as string, s]));
  const marginals: MarginalLine[] = [];
  for (const missing of completability.missing) {
    const signer = byId.get(missing as string);
    if (!signer) continue;
    marginals.push({
      signerId: missing,
      name: signer.name,
      status: signer.status,
      tier: signer.tier,
      valueCents: marginalValueOfAdding(item, set, missing, 'WITNESSED', roster, { comps }),
      reachable: signer.status !== 'DECEASED' && signer.status !== 'RETIRED',
    });
  }
  const rankedMarginals = sorted(marginals, chain(
    desc(byNumber<MarginalLine>((m) => m.valueCents)),
    byString<MarginalLine>((m) => m.signerId as string),
  ));

  /* 5. the route, through the one composition point */
  let planning: PlanningResult | null = null;
  if (completability.missing.length > 0) {
    const { request } = buildPlanRequest(
      item, set, completability, valuation,
      draft.deadlineDay, draft.budgetCents, EMPTY_SCENARIO, NOW,
    );
    planning = planCase(request);
  }

  /*
   * 6. WHICH signature is "the next one".
   *
   * Where a route exists, the honest answer is the one the plan actually
   * collects first — not the alphabetically first missing id, and not the most
   * valuable one, both of which are answers to a question nobody asked. Where
   * there is no route, fall back to the most valuable outstanding member, which
   * is what the owner is really weighing.
   */
  let firstLeg: PlanLeg | null = null;
  if (planning !== null) {
    // Bound to a const before the narrowing is used inside a callback: a `let`
    // of union type does not stay narrowed across a closure.
    const result = planning;
    if (result.kind === 'FEASIBLE') {
      const chosen = result.plans.find((p) => p.label === result.recommended) ?? result.plans[0];
      firstLeg = chosen?.legs[0] ?? null;
    } else if (result.kind === 'PARTIAL') {
      firstLeg = result.best.legs[0] ?? null;
    }
  }

  const plannedNextId: SignerId | null = firstLeg
    ? sorted(firstLeg.signerIds, byString<SignerId>((s) => s as string))[0] ?? null
    : null;

  const nextSignature =
    (plannedNextId ? rankedMarginals.find((m) => m.signerId === plannedNextId) : undefined)
    ?? rankedMarginals[0]
    ?? null;

  /*
   * All-in cost of the leg that obtains it, split across the signatures that
   * leg collects. Sharing the leg is what makes a convention day cheap per
   * name, so charging the whole leg to one signature would overstate the cost
   * of exactly the routes the planner likes best.
   */
  const nextSignatureCostCents =
    firstLeg && plannedNextId !== null
      ? Math.round(firstLeg.totalCents / Math.max(1, firstLeg.signerIds.length))
      : null;

  /* 7. the gate, last, because it needs both the value and the cost */
  const harm = assessHarm({
    item, set, signers: roster, valuation,
    marginalValueCents: nextSignature?.valueCents ?? null,
    marginalCostCents: nextSignatureCostCents,
    // A walk-in object has no case ledger, and SignatureCell carries no date by
    // design, so the ink-mismatch spread is genuinely unknown at intake rather
    // than zero-because-convenient. Reported as not assessed on the card.
    signatureSpreadDays: 0,
  });

  return {
    simulated: true,
    property,
    set,
    members: membersOf(set.id),
    roster,
    comps,
    item,
    valuation,
    completability,
    harm,
    planning,
    projectedCompletedCents,
    upliftCents,
    completionReachable,
    marginals: rankedMarginals,
    nextSignature,
    nextSignatureCostCents,
    deadlineDay: draft.deadlineDay,
    budgetCents: draft.budgetCents,
    asOf: NOW,
  };
}
