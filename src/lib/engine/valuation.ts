/**
 * VALUATION.
 *
 * The composition ORDER here is contractual (see the doc comment on `Valuation`
 * in domain/results.ts). It is not a stylistic preference: each of these steps
 * was, at some point, in the wrong place, and each wrong place produced a
 * specific, nameable bug.
 *
 *   1. object base, adjusted by object condition
 *   2. per-signature marginal value, each scaled by ITS OWN tier factor
 *   3. diminishing returns by descending PRE-TIER standalone value RANK
 *   4. set-closure premium ONLY at exact closure
 *   5. item-level mixed-provenance discount
 *   6. harm deductions (personalisation, placement, signature quality)
 *   7. SOFT ceiling, last
 *
 * Why (3) is ranked rather than sequential: acquisition-order diminishing
 * returns makes the same physical object worth different amounts depending on
 * the path that produced it. Two identical five-signature posters, one built
 * principal-first and one built crew-first, would price differently -- which
 * breaks Case Replay (replaying a case must reproduce its numbers) and breaks
 * the planner's uplift objective, whose separable fold assumes the value of a
 * signature set is a function of the SET, not of the route.
 *
 * Why (2) is per-cell rather than per-item: a witnessed principal and an
 * unauthenticated crew member on the same object are not the same product.
 * Applying a single item-level tier factor -- the "weakest cell" model -- makes
 * four witnessed signatures plus one unauthenticated identical to five
 * unauthenticated, which flattens the entire authentication product into a
 * binary. `floorTier` survives on the output as a DISPLAYED DIAGNOSTIC and is
 * never the mechanism.
 *
 * Why (7) is soft: a hard Math.min() is a derivative discontinuity. Every
 * sensitivity slider snaps at the cap and the marginal value of the last
 * signature collapses to exactly zero for any item near its ceiling -- which is
 * precisely the number this product sells ("5/5 costs six more weeks and
 * $1,900"). softCeiling() is identity below the knee and asymptotic above it.
 *
 * All arithmetic is integer cents with basis points. No float reaches a value
 * that is ever compared.
 */

import { applyBps, formatCents, softCeiling, sumCents, type Cents } from '../core/money';
import { byNumber, byString, chain, desc, sorted } from '../core/order';
import type { SignerId } from '../core/ids';
import type {
  AuthTier, Comp, Item, ObjectCondition, PlacementPreset, RecognizedSet,
  SignatureCell, Signer,
} from '../domain/types';
import { AUTH_TIER_ORDER } from '../domain/types';
import type { Valuation, ValuationLine } from '../domain/results';

/* ----------------------------------------------------------------- tables */

/**
 * Object condition multiplier. Deliberately separate from signature quality:
 * the two are graded on unrelated scales and a MINT object carrying five
 * shaky, half-lifted signatures is a different animal from a FINE object
 * carrying five crisp ones.
 */
const CONDITION_BPS: Readonly<Record<ObjectCondition, number>> = {
  MINT: 10000,
  NEAR_MINT: 9400,
  VERY_FINE: 8700,
  FINE: 7800,
  GOOD: 6500,
  POOR: 4200,
};

/** Per-CELL authentication factor. Applied to that cell's own value only. */
export const AUTH_TIER_BPS: Readonly<Record<AuthTier, number>> = {
  WITNESSED: 10000,
  OPINION: 7200,
  UNAUTHENTICATED: 4500,
};

/**
 * Diminishing returns by RANK, where rank 0 is the most valuable present
 * signature by PRE-TIER standalone value. Pre-tier is load-bearing: it makes
 * the rank a constant of the signature set rather than a function of which
 * channel happened to supply each name, which is what keeps the planner's
 * uplift fold separable across edges.
 */
const DIMINISHING_RETURNS_BPS: readonly number[] = [
  10000, 9200, 8400, 7600, 6900, 6200, 5600, 5000,
];
const DIMINISHING_RETURNS_TAIL_BPS = 4500;

function diminishingReturnsBps(rank: number): number {
  return rank < DIMINISHING_RETURNS_BPS.length
    ? DIMINISHING_RETURNS_BPS[rank]
    : DIMINISHING_RETURNS_TAIL_BPS;
}

/**
 * A PRESENT_TAINTED cell is an unremovable defect occupying a finite surface.
 * It costs the value it would have carried, and then some: it also damages the
 * object itself, because the position can never be re-used by a genuine
 * signature. Hence two penalties, one against the signer's standalone value and
 * one against the conditioned object base.
 */
const TAINT_VALUE_PENALTY_BPS = 7500;
const TAINT_SURFACE_PENALTY_BPS = 1000;

/**
 * Item-level mixed-provenance discount. A modest haircut on a heterogeneous
 * item -- deliberately modest, because this is NOT the authentication
 * mechanism. The mechanism is the per-cell tier factor in step 2. If this
 * discount were large enough to dominate, it would reintroduce weakest-cell
 * pricing by the back door.
 */
export const MIXED_PROVENANCE_HARM_BPS: Readonly<Record<AuthTier, number>> = {
  UNAUTHENTICATED: 900,
  OPINION: 450,
  WITNESSED: 0, // unreachable: WITNESSED is the top tier, so it cannot be a floor
};

/** Harm: placement presets that damage the object or crowd the field. */
export const PLACEMENT_HARM_BPS: Readonly<Record<PlacementPreset, number>> = {
  BALANCED: 0,
  BORDER_ONLY: 0,
  CROWDED_CORNER: 800,
  ACROSS_ARTWORK: 1500,
};

/** How many signatures each placement carries before crowding starts to bite. */
export const PLACEMENT_COMFORT: Readonly<Record<PlacementPreset, number>> = {
  BALANCED: 8,
  BORDER_ONLY: 6,
  CROWDED_CORNER: 3,
  ACROSS_ARTWORK: 3,
};

/**
 * Each signature past comfort adds this share of the base placement harm,
 * and the total is capped at PLACEMENT_ESCALATION_CAP x the base.
 *
 * The first attempt at this used a 60% slope with no cap, which was tuned to
 * nothing and immediately overshot: it flipped a healthy +$349 case to -$75
 * purely on crowding. Density has to matter, but it must not be able to swamp
 * the rest of the model -- a crowded corner discounts an item, it does not
 * halve it.
 */
export const PLACEMENT_ESCALATION_BPS = 3000;
export const PLACEMENT_ESCALATION_CAP = 3;

/** Harm: a personalised item has a market of exactly one buyer. */
export const PERSONALISATION_HARM_BPS = 2200;

/** Signature quality is 1-10. Below par it starts costing money. */
const QUALITY_PAR_TENTHS = 60;
const QUALITY_HARM_BPS_PER_TENTH = 25;

/** Confidence band bounds, in bps of the valued amount. */
const MIN_BAND_BPS = 800;
const MAX_BAND_BPS = 3500;
/** Below this many comps the band widens: thin evidence is wide evidence. */
const THIN_COMP_FLOOR = 5;
const THIN_COMP_BPS = 500;

/** Assumed quality of a signature not yet obtained, for marginal projections. */
const PROJECTED_QUALITY = 8;

/* ------------------------------------------------------------------ input */

export interface ValueItemInput {
  readonly item: Item;
  /** The set the market prices this item against. Never the full credit list. */
  readonly set: RecognizedSet;
  /** Roster; only `id` and `standaloneValueCents` are read. */
  readonly signers: readonly Signer[];
  /** Comparable sales. Drive the confidence band only, never the point value. */
  readonly comps?: readonly Comp[];
}

/* -------------------------------------------------------------- valueItem */

export function valueItem(input: ValueItemInput): Valuation {
  const { item, set, signers } = input;
  const comps = input.comps ?? [];
  const standalone = standaloneValueMap(signers);

  // Label breakdown rows with the signer's NAME, never the raw branded id.
  // The intake report already humanised this field; the cockpit rendered
  // "sgn_ilyich" verbatim on the flagship explainable panel -- one producer
  // field, two consumers, one of which forgot.
  const nameIndex = new Map(signers.map((sg) => [sg.id as string, sg.name]));
  const nameOf = (id: string): string => nameIndex.get(id) ?? id;
  const lines: ValuationLine[] = [];

  /* --- 1. object base, adjusted by condition ---------------------------- */

  const conditionBps = CONDITION_BPS[item.objectCondition];
  const baseCents = applyBps(item.objectBaseCents, conditionBps);
  lines.push({
    label: 'Object base',
    detail:
      `${item.format.replace(/_/g, ' ').toLowerCase()} in ${item.objectCondition.replace(/_/g, ' ').toLowerCase()} ` +
      `condition at ${bpsPct(conditionBps)} of unsigned base`,
    amountCents: baseCents,
    kind: 'BASE',
    signerId: null,
  });

  /* --- rank the present-good cells before pricing any of them ----------- */

  const good = item.cells.filter((c) => c.presence === 'PRESENT_GOOD');
  const tainted = sorted(
    item.cells.filter((c) => c.presence === 'PRESENT_TAINTED'),
    byString<SignatureCell>((c) => c.signerId as string),
  );

  // Descending pre-tier standalone value, id tiebreak so the order is TOTAL.
  // Without the tiebreak, two equally-valued signers rank by input order and
  // the same physical item prices differently between two runs.
  const ranked = sorted(
    good,
    chain(
      desc(byNumber<SignatureCell>((c) => standalone.get(c.signerId as string) ?? 0)),
      byString<SignatureCell>((c) => c.signerId as string),
    ),
  );

  /* --- 2. per-signature marginal value, each at ITS OWN tier ------------ */

  const tierScaled: Cents[] = [];
  const afterDiminishing: Cents[] = [];

  for (let rank = 0; rank < ranked.length; rank++) {
    const cell = ranked[rank];
    const raw = standalone.get(cell.signerId as string) ?? 0;
    // A present cell with a null authTier has no evidence behind it at all,
    // which is exactly what UNAUTHENTICATED means. Defaulting to the weakest
    // tier here rather than throwing keeps a partially-triaged item valuable.
    const tier: AuthTier = cell.authTier ?? 'UNAUTHENTICATED';
    const scaled = applyBps(raw, AUTH_TIER_BPS[tier]);
    tierScaled.push(scaled);
    afterDiminishing.push(applyBps(scaled, diminishingReturnsBps(rank)));

    lines.push({
      label: `Signature ${rank + 1}: ${nameOf(cell.signerId as string)}`,
      detail:
        `standalone ${formatCents(raw)} at ${tier.toLowerCase()} (${bpsPct(AUTH_TIER_BPS[tier])}); ` +
        `rank ${rank + 1} of ${ranked.length} by pre-tier standalone value`,
      amountCents: scaled,
      kind: 'SIGNATURE',
      signerId: cell.signerId,
    });
  }

  /* --- 3. diminishing returns, by rank, never by acquisition order ------ */

  const signaturesTierScaled = sumCents(tierScaled);
  const signaturesAfterDr = sumCents(afterDiminishing);
  const drAdjustment = signaturesAfterDr - signaturesTierScaled; // <= 0

  if (ranked.length > 0) {
    lines.push({
      label: 'Diminishing returns',
      detail:
        `rank factors ${ranked.map((_, r) => bpsPct(diminishingReturnsBps(r))).join(' / ')} ` +
        'applied by descending pre-tier standalone value -- never by the order the ' +
        'signatures were acquired, so the same physical item prices the same on every path',
      amountCents: drAdjustment,
      kind: 'SIGNATURE',
      signerId: null,
    });
  }

  /* --- tainted cells: negative, and they veto the closure premium ------- */

  let taintTotal = 0;
  for (const cell of tainted) {
    const raw = standalone.get(cell.signerId as string) ?? 0;
    const penalty = -(
      applyBps(raw, TAINT_VALUE_PENALTY_BPS) + applyBps(baseCents, TAINT_SURFACE_PENALTY_BPS)
    );
    taintTotal += penalty;
    lines.push({
      label: `Tainted cell: ${nameOf(cell.signerId as string)}`,
      detail:
        'judged not genuine. The position is occupied and the defect is unremovable, so this ' +
        'costs the value it would have carried plus a share of the object itself. A "complete" ' +
        'item carrying one of these is worth less than a clean item one signature short.',
      amountCents: penalty,
      kind: 'SIGNATURE',
      signerId: cell.signerId,
    });
  }

  /* --- 4. set-closure premium, ONLY at exact closure -------------------- */

  const presence = new Map<string, SignatureCell['presence']>(
    item.cells.map((c) => [c.signerId as string, c.presence]),
  );
  const missingMembers = set.members.filter(
    (m) => presence.get(m as string) !== 'PRESENT_GOOD',
  );
  // Any tainted cell anywhere on the object suppresses the premium entirely,
  // not just a tainted MEMBER: the premium is paid for a clean provenance
  // narrative and a forgery on the same surface ends that narrative.
  const anyTainted = tainted.length > 0;
  // The closure premium is paid by complete-set collectors, and a complete-set
  // collector does not buy a piece inscribed to someone else. So personalisation
  // SUPPRESSES the premium outright rather than merely discounting it.
  //
  // This is the mechanism that lets completion destroy value, and it is why
  // "sell it as it stands" is the right call on an inscribed item: finishing
  // the set costs real fees and travel to reach a prize that will never land.
  // The alternative -- tuning a crowding slope until one fixture flips -- was
  // fitting the model to a case rather than to the market.
  const atClosure = missingMembers.length === 0 && !anyTainted && !item.personalised;
  const premiumCents = atClosure ? set.closurePremiumCents : 0;

  lines.push({
    label: `Set closure premium: ${set.name}`,
    detail: atClosure
      ? `all ${set.members.length} members present and good`
      : anyTainted
        ? `suppressed: ${tainted.length} tainted cell(s) on the object`
        : item.personalised && missingMembers.length === 0
          ? 'suppressed: the piece is inscribed to a named recipient, and a complete-set buyer will not take it'
          : item.personalised
            ? `unreachable: ${missingMembers.length} outstanding, and the inscription would suppress the premium even at closure`
            : `not at closure: ${missingMembers.length} of ${set.members.length} member(s) outstanding`,
    amountCents: premiumCents,
    kind: 'SET_PREMIUM',
    signerId: null,
  });

  /* --- 5. item-level mixed-provenance discount -------------------------- */

  const floorTier = floorTierOf(ranked);
  const distinctTiers = new Set<AuthTier>(ranked.map((c) => c.authTier ?? 'UNAUTHENTICATED'));
  const tiersHeterogeneous = distinctTiers.size > 1;

  const afterPremium = baseCents + signaturesAfterDr + taintTotal + premiumCents;
  const mixedBps = tiersHeterogeneous ? MIXED_PROVENANCE_HARM_BPS[floorTier] : 0;
  const mixedDiscount = mixedBps === 0 ? 0 : -applyBps(afterPremium, mixedBps);

  lines.push({
    label: 'Mixed provenance',
    detail: tiersHeterogeneous
      ? `${distinctTiers.size} authentication tiers on one object, floor ${floorTier.toLowerCase()} ` +
        `(${bpsPct(mixedBps)} haircut). A haircut, not the mechanism: the tier factor is applied ` +
        'per cell in step 2, so four witnessed plus one unauthenticated is not five unauthenticated.'
      : 'single authentication tier across every present signature',
    amountCents: mixedDiscount,
    kind: 'MIXED_DISCOUNT',
    signerId: null,
  });

  /* --- 6. harm deductions ----------------------------------------------- */

  // Every harm is measured against the SAME snapshot rather than against a
  // running total, so the three are additive and their order cannot matter.
  const harmBasis = afterPremium + mixedDiscount;
  let harmTotal = 0;

  if (item.personalised) {
    const amount = -applyBps(harmBasis, PERSONALISATION_HARM_BPS);
    harmTotal += amount;
    lines.push({
      label: 'Personalisation',
      detail:
        'inscribed to a named recipient. The addressable market for a personalised item is ' +
        'one person, and the inscription cannot be removed.',
      amountCents: amount,
      kind: 'HARM',
      signerId: null,
    });
  }

  // Placement harm SCALES WITH SIGNATURE DENSITY.
  //
  // A flat rate here was a real modelling hole: it meant adding names to a
  // crowded corner cost exactly what one name cost, so completion could never
  // destroy value through placement -- which is the central claim of the
  // do-no-harm gate. A constrained surface is finite; each signature past the
  // point where it stays legible costs more than the last, and that is exactly
  // why a completed item can be worth less than the partial it came from.
  const placementBps = PLACEMENT_HARM_BPS[item.placement];
  if (placementBps > 0) {
    const occupied = ranked.length + tainted.length;
    const excess = Math.max(0, occupied - PLACEMENT_COMFORT[item.placement]);
    const escalatedBps = Math.min(
      placementBps + Math.trunc((placementBps * excess * PLACEMENT_ESCALATION_BPS) / 10000),
      placementBps * PLACEMENT_ESCALATION_CAP,
    );
    const amount = -applyBps(harmBasis, escalatedBps);
    harmTotal += amount;
    lines.push({
      label: 'Placement',
      detail:
        (item.placement === 'ACROSS_ARTWORK'
          ? 'signatures run across the printed image; the object is being defaced by its own completion'
          : 'signatures are concentrated in one corner rather than distributed across the field') +
        (excess > 0
          ? ` — ${occupied} names on a surface comfortable with ${PLACEMENT_COMFORT[item.placement]}, so each further name costs more than the last`
          : ''),
      amountCents: amount,
      kind: 'HARM',
      signerId: null,
    });
  }

  if (ranked.length > 0) {
    let qualitySum = 0;
    for (const cell of ranked) qualitySum += cell.quality ?? 0;
    // Tenths, integer: no float on a path anything is compared against.
    const avgQualityTenths = Math.trunc((qualitySum * 10) / ranked.length);
    if (avgQualityTenths < QUALITY_PAR_TENTHS) {
      const bps = (QUALITY_PAR_TENTHS - avgQualityTenths) * QUALITY_HARM_BPS_PER_TENTH;
      const amount = -applyBps(harmBasis, bps);
      harmTotal += amount;
      lines.push({
        label: 'Signature quality',
        detail:
          `mean signature quality ${avgQualityTenths / 10} of 10, below par ${QUALITY_PAR_TENTHS / 10}. ` +
          'Graded on its own scale -- unrelated to object condition, which is already in the base.',
        amountCents: amount,
        kind: 'HARM',
        signerId: null,
      });
    }
  }

  /* --- 7. soft ceiling, LAST ------------------------------------------- */

  const preCeilingRaw = harmBasis + harmTotal;
  // A heavily tainted item can push the raw figure below zero. The object still
  // exists, so the floor is the market's floor -- zero, not a negative price.
  const preCeilingCents = preCeilingRaw < 0 ? 0 : preCeilingRaw;
  const valueCents = softCeiling(preCeilingCents, item.marketCeilingCents);

  lines.push({
    label: 'Market ceiling',
    detail:
      `soft ceiling at ${formatCents(item.marketCeilingCents)} for this object/format. Saturating, not clipped: ` +
      'a hard min() would drive the marginal value of the last signature to exactly zero, which is ' +
      'the one number this product exists to report.',
    amountCents: valueCents - preCeilingCents,
    kind: 'CEILING',
    signerId: null,
  });

  const band = confidenceBand(comps, valueCents);

  return {
    simulated: true,
    itemId: item.id,
    setId: set.id,
    lines,
    preCeilingCents,
    valueCents,
    confidenceLowCents: band.lowCents,
    confidenceHighCents: band.highCents,
    compCount: band.compCount,
    floorTier,
    tiersHeterogeneous,
    objectCondition: item.objectCondition,
    placement: item.placement,
  };
}

/* --------------------------------------------------- marginal value of one */

export interface MarginalOptions {
  /** Assumed quality of the projected signature. Defaults to 8/10. */
  readonly quality?: number;
  readonly comps?: readonly Comp[];
}

/**
 * The headline number: what one more signature is actually worth on THIS
 * object, at THIS tier, right now.
 *
 * Computed as a difference of two full valuations rather than as a closed-form
 * increment. That is deliberate and not merely convenient: the increment is not
 * separable. Adding a high-value name re-ranks every other signature's
 * diminishing-returns factor, may close the set, may change the floor tier and
 * therefore the mixed-provenance haircut, and lands somewhere different on the
 * ceiling curve. A closed form would have to reproduce all four interactions
 * and would drift from valueItem() the first time either changed.
 */
export function marginalValueOfAdding(
  item: Item,
  set: RecognizedSet,
  signerId: SignerId,
  authTier: AuthTier,
  signers: readonly Signer[],
  options: MarginalOptions = {},
): Cents {
  const comps = options.comps;
  const existing = item.cells.find((c) => c.signerId === signerId);

  // The position is finite. A cell that is already present -- good or tainted --
  // cannot be signed again, so the uplift from "adding" it is zero rather than
  // undefined. Returning zero keeps the solver from proposing a route to a
  // signature it cannot obtain.
  if (existing && existing.presence !== 'ABSENT') return 0;

  const projected: SignatureCell = {
    signerId,
    presence: 'PRESENT_GOOD',
    quality: options.quality ?? PROJECTED_QUALITY,
    authTier,
    loaRef: null,
    note: 'projected',
  };

  const cells: readonly SignatureCell[] = existing
    ? item.cells.map((c) => (c.signerId === signerId ? projected : c))
    : [...item.cells, projected];

  const before = valueItem({ item, set, signers, comps });
  const after = valueItem({ item: { ...item, cells }, set, signers, comps });
  return after.valueCents - before.valueCents;
}

/* --------------------------------------------------------------- helpers */

/**
 * PRE-TIER standalone values, keyed by raw signer id string, for the solver.
 *
 * Built from a sorted copy so the map's insertion order is a function of the
 * ids and not of however the caller happened to order the roster. Anything that
 * later iterates this map is then order-stable for free.
 */
export function standaloneValueMap(signers: readonly Signer[]): ReadonlyMap<string, Cents> {
  const out = new Map<string, Cents>();
  for (const s of sorted(signers, byString<Signer>((x) => x.id as string))) {
    out.set(s.id as string, s.standaloneValueCents);
  }
  return out;
}

export interface ConfidenceBandResult {
  readonly lowCents: Cents;
  readonly highCents: Cents;
  readonly compCount: number;
  readonly bandBps: number;
}

/**
 * Confidence band from comp dispersion.
 *
 * Median absolute deviation rather than standard deviation: comp sets in this
 * market are tiny and contain the occasional runaway result, and one runaway
 * moves a standard deviation far more than it moves the honest uncertainty.
 * Integer throughout -- the band is rendered next to the point value and a
 * float here would put a rounding artefact on screen.
 *
 * Thin evidence widens the band. Zero comps is the widest band available, never
 * a narrow one: no evidence is not agreement.
 */
export function confidenceBand(
  comps: readonly Comp[],
  valueCents: Cents,
): ConfidenceBandResult {
  const n = comps.length;
  if (n === 0) {
    return {
      lowCents: valueCents - applyBps(valueCents, MAX_BAND_BPS),
      highCents: valueCents + applyBps(valueCents, MAX_BAND_BPS),
      compCount: 0,
      bandBps: MAX_BAND_BPS,
    };
  }

  const hammers = sorted(
    comps,
    chain(byNumber<Comp>((c) => c.hammerCents), byString<Comp>((c) => c.id as string)),
  ).map((c) => c.hammerCents);

  const mid = hammers.length >> 1;
  const median =
    hammers.length % 2 === 1
      ? hammers[mid]
      : Math.trunc((hammers[mid - 1] + hammers[mid]) / 2);

  let deviationSum = 0;
  for (const h of hammers) deviationSum += Math.abs(h - median);
  const mad = Math.trunc(deviationSum / hammers.length);

  const dispersionBps = median > 0 ? Math.trunc((mad * 10000) / median) : MAX_BAND_BPS;
  const thinBps = Math.max(0, THIN_COMP_FLOOR - n) * THIN_COMP_BPS;
  const raw = dispersionBps + thinBps;
  const bandBps = raw < MIN_BAND_BPS ? MIN_BAND_BPS : raw > MAX_BAND_BPS ? MAX_BAND_BPS : raw;

  const spread = applyBps(valueCents, bandBps);
  return {
    lowCents: valueCents - spread,
    highCents: valueCents + spread,
    compCount: n,
    bandBps,
  };
}

/**
 * Weakest present tier. DISPLAYED DIAGNOSTIC ONLY -- see the contract note on
 * `Valuation.floorTier`. Nothing in this module multiplies by it except the
 * modest mixed-provenance haircut in step 5.
 */
export function floorTierOf(cells: readonly SignatureCell[]): AuthTier {
  let floor: AuthTier | null = null;
  for (const c of cells) {
    if (c.presence !== 'PRESENT_GOOD') continue;
    const tier: AuthTier = c.authTier ?? 'UNAUTHENTICATED';
    if (floor === null || AUTH_TIER_ORDER[tier] < AUTH_TIER_ORDER[floor]) floor = tier;
  }
  // No present signatures at all: an unsigned object carries no evidence.
  return floor ?? 'UNAUTHENTICATED';
}

/** Display helper. Integer tenths of a percent, no float formatting. */
function bpsPct(bps: number): string {
  const tenths = Math.trunc(bps / 10);
  return tenths % 10 === 0 ? `${tenths / 10}%` : `${Math.trunc(tenths / 10)}.${tenths % 10}%`;
}
