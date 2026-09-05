/**
 * DO NO HARM.
 *
 * A real veto gate, not a warning banner. `SELL_AS_IS` and `DO_NOT_COMPLETE`
 * are top-line verdicts this function genuinely returns, and it returns them
 * on ordinary fixtures rather than only on contrived ones. An engine that
 * sometimes says no is far more credible than one that always finds a route --
 * and, more to the point, most old partially-signed objects out of a closet
 * really should not be completed.
 *
 * The two products of this module are:
 *   - a verdict plus the reasons behind it, priced in cents at risk; and
 *   - `instructionCardNotes`, the printable brief that physically travels with
 *     the object. That card is the part that actually prevents harm. Everything
 *     else is analysis after the fact.
 */

import { applyBps, cents, formatCents, type Cents } from '../core/money';
import { byString, sorted } from '../core/order';
import type { SignerId } from '../core/ids';
import type {
  Item, ItemFormat, PlacementPreset, RecognizedSet, Signer,
} from '../domain/types';
import type { HarmAssessment, HarmReason, HarmVerdict, Valuation } from '../domain/results';
import { MIXED_PROVENANCE_HARM_BPS, PERSONALISATION_HARM_BPS } from './valuation';

/* --------------------------------------------------------------- triggers */

/** Two years between the first and last signature is visible under a loupe. */
const INK_MISMATCH_DAYS = 730;
/** Crowding is a function of BOTH the preset and how many names are already on. */
const CROWDING_SIGNATURE_FLOOR = 4;
/** Signing across the artwork of a cheap object is a shrug; of this, vandalism. */
const DEFACEMENT_OBJECT_FLOOR_CENTS = cents(1200);
/** Within this much of the ceiling there is nothing left to buy. */
const CEILING_BOUND_BPS = 9200;
/** Value at risk beyond this share of the item is a hard stop. */
const DO_NOT_COMPLETE_VAR_BPS = 3500;

/* ------------------------------------------------------ reason impact bps */

const CROWDING_IMPACT_BPS = 600;
const INK_MISMATCH_IMPACT_BPS = 400;
const TAINT_IMPACT_BPS = 2500;
const DEFACEMENT_IMPACT_BPS = 1800;
/** Fallback exposure when no explicit completion cost was supplied. */
const CEILING_BOUND_IMPACT_BPS = 300;

/* ------------------------------------------------------------------ input */

export interface AssessHarmInput {
  readonly item: Item;
  readonly set: RecognizedSet;
  readonly signers: readonly Signer[];
  /** The item's current valuation. Supplies value at risk and the tier picture. */
  readonly valuation: Valuation;
  /** Uplift from the next signature under consideration, if there is one. */
  readonly marginalValueCents?: Cents | null;
  /** All-in cost of obtaining that signature: fee, travel, custody, auth. */
  readonly marginalCostCents?: Cents | null;
  /**
   * Days between the earliest and latest signature already on the object.
   * Not derivable from the item: SignatureCell deliberately carries no date,
   * because the date belongs to the case ledger, not to the physical cell.
   */
  readonly signatureSpreadDays?: number;
}

/* ---------------------------------------------------------------- verdict */

export function assessHarm(input: AssessHarmInput): HarmAssessment {
  const { item, set, signers, valuation } = input;
  const value = valuation.valueCents;
  const reasons: HarmReason[] = [];

  const presentGood = item.cells.filter((c) => c.presence === 'PRESENT_GOOD');
  const tainted = sorted(
    item.cells.filter((c) => c.presence === 'PRESENT_TAINTED'),
    byString((c) => c.signerId as string),
  );
  const presentCount = presentGood.length + tainted.length;

  // Reasons are pushed in a fixed order so the payload is byte-stable between
  // runs. Sorting them afterwards by code would read alphabetically rather than
  // by severity, which is worse for the person reading the card.

  if (tainted.length > 0) {
    reasons.push({
      code: 'TAINTED_SIGNATURE',
      label: `${tainted.length} signature(s) judged not genuine`,
      detail:
        'The position is occupied and the defect is unremovable. This object can never be ' +
        'represented as a clean complete set, whatever else is added to it.',
      impactCents: applyBps(value, TAINT_IMPACT_BPS),
    });
  }

  if (item.placement === 'ACROSS_ARTWORK' && item.objectBaseCents >= DEFACEMENT_OBJECT_FLOOR_CENTS) {
    reasons.push({
      code: 'DEFACEMENT_RISK',
      label: 'Signatures run across the artwork',
      detail:
        'On an object whose unsigned value is already material, further signing across the ' +
        'printed image destroys more than it adds. Redirect to the border or stop.',
      impactCents: applyBps(value, DEFACEMENT_IMPACT_BPS),
    });
  }

  if (item.placement === 'CROWDED_CORNER' && presentCount >= CROWDING_SIGNATURE_FLOOR) {
    reasons.push({
      code: 'CROWDING',
      label: `${presentCount} signatures concentrated in one corner`,
      detail:
        'Overlapping names read as a scrum rather than a set, and each further signature has ' +
        'less clean surface to land on than the last.',
      impactCents: applyBps(value, CROWDING_IMPACT_BPS),
    });
  }

  const spread = input.signatureSpreadDays ?? 0;
  if (spread >= INK_MISMATCH_DAYS && presentGood.length >= 2) {
    reasons.push({
      code: 'INK_MISMATCH',
      label: `Signatures acquired ${Math.trunc(spread / 365)}+ years apart`,
      detail:
        'Inks age at different rates and different pens were used. The mismatch is visible under ' +
        'magnification and invites a provenance question the seller then has to answer.',
      impactCents: applyBps(value, INK_MISMATCH_IMPACT_BPS),
    });
  }

  if (item.personalised) {
    reasons.push({
      code: 'PERSONALISATION',
      label: 'Inscribed to a named recipient',
      detail:
        'A personalised item has an addressable market of one. The inscription cannot be ' +
        'removed, and every further signature is added on top of that discount. ' +
        'ALREADY TAKEN: this discount is subtracted in the valuation above; it is shown ' +
        'here so the reason is visible, not as a further deduction.',
      impactCents: 0,
    });
  }

  if (valuation.tiersHeterogeneous && valuation.floorTier !== 'WITNESSED') {
    reasons.push({
      code: 'MIXED_PROVENANCE',
      label: `Mixed authentication, floor ${valuation.floorTier.toLowerCase()}`,
      detail:
        'The item carries more than one tier of evidence. Buyers price the story, and a story ' +
        'with a soft link in it is a story that gets negotiated. ' +
        'ALREADY TAKEN: the mixed-provenance haircut is subtracted in the valuation above.',
      impactCents: 0,
    });
  }

  // CEILING_BOUND is measured against the SOFT-ceilinged value, which is the
  // number a buyer would pay. Measuring it against preCeilingCents would report
  // headroom that does not exist in the market.
  const ceilingBound =
    item.marketCeilingCents > 0 && value * 10000 >= item.marketCeilingCents * CEILING_BOUND_BPS;
  const marginalCost = input.marginalCostCents ?? null;
  if (ceilingBound) {
    reasons.push({
      code: 'CEILING_BOUND',
      label: 'Already at the market ceiling for this object',
      detail:
        'The object is priced at what this format realises regardless of how many more names ' +
        'go on it. Completion spends real money to move a number that has stopped moving.',
      // Impact is the money at risk of being spent for nothing -- expressed as
      // a share of value, not as an absolute route cost. Booking a cost here
      // and then dividing by value to gate DO_NOT_COMPLETE mixed units in one
      // ratio.
      impactCents: applyBps(value, CEILING_BOUND_IMPACT_BPS),
    });
  }

  const marginalValue = input.marginalValueCents ?? null;
  const negativeMarginal =
    marginalValue !== null && marginalCost !== null && marginalValue < marginalCost;
  if (negativeMarginal && marginalValue !== null && marginalCost !== null) {
    reasons.push({
      code: 'NEGATIVE_MARGINAL',
      label: 'The next signature costs more than it adds',
      detail:
        `Uplift ${formatCents(marginalValue)} against an all-in cost of ${formatCents(marginalCost)}. The gap is the ` +
        'amount the owner would be paying for the pleasure of a complete set.',
      impactCents: marginalCost - marginalValue,
    });
  }

  let valueAtRiskCents = 0;
  for (const r of reasons) valueAtRiskCents += Math.abs(r.impactCents);

  const varBps = value > 0 ? Math.trunc((valueAtRiskCents * 10000) / value) : 0;
  const defacement = reasons.some((r) => r.code === 'DEFACEMENT_RISK');

  // Ordered hardest-first. The gate has to be able to reach every verdict from
  // ordinary inputs, so none of these branches is guarded by a conjunction that
  // makes it practically unreachable.
  let verdict: HarmVerdict;
  if (defacement) {
    verdict = 'DO_NOT_COMPLETE';
  } else if (varBps >= DO_NOT_COMPLETE_VAR_BPS) {
    verdict = 'DO_NOT_COMPLETE';
  } else if (negativeMarginal) {
    verdict = 'SELL_AS_IS';
  } else if (ceilingBound) {
    verdict = 'SELL_AS_IS';
  } else if (reasons.length > 0) {
    verdict = 'PROCEED_WITH_CARE';
  } else {
    verdict = 'PROCEED';
  }

  return {
    simulated: true,
    verdict,
    valueAtRiskCents,
    reasons,
    instructionCardNotes: instructionCardNotes(item, set, signers),
  };
}

/* ------------------------------------------------------- instruction card */

/**
 * Pen by format. This is the single most consequential line on the card: the
 * wrong pen on the wrong substrate is unrecoverable, and it is the mistake that
 * actually happens at a convention table under time pressure.
 */
const PEN_BY_FORMAT: Readonly<Record<ItemFormat, string>> = {
  ONE_SHEET_POSTER: 'Blue archival paint pen, medium tip. Test the flow on the reverse edge first.',
  MINI_POSTER: 'Blue archival paint pen, fine tip.',
  PHOTO_8X10:
    'Silver or gold oil-based paint pen on dark areas; blue archival ink on light areas. Never a water-based marker on a glossy surface.',
  SCRIPT: 'Black archival pigment pen, fine tip. No marker -- it will strike through script stock.',
  HELMET: 'White or silver oil-based paint pen, medium tip. Shake and purge onto scrap first.',
  BALL: 'Blue ballpoint on the leather panels only. No marker: it wicks along the grain.',
  JERSEY:
    'Silver oil-based paint pen. Place a rigid board inside the jersey before the pen touches it.',
  VINYL_SLEEVE: 'Silver or gold oil-based paint pen. Remove the record before signing.',
  TRADING_CARD:
    'Blue archival pen, extra-fine tip. The surface will not take a broad tip without pooling.',
  CEL: 'Do NOT sign the cel face -- the ink will lift the paint. Mat or reverse only.',
};

/** Minutes flat before the item may be moved, sleeved or stacked. */
const DRY_MINUTES_BY_FORMAT: Readonly<Record<ItemFormat, number>> = {
  ONE_SHEET_POSTER: 20,
  MINI_POSTER: 20,
  PHOTO_8X10: 25,
  SCRIPT: 5,
  HELMET: 30,
  BALL: 10,
  JERSEY: 45,
  VINYL_SLEEVE: 25,
  TRADING_CARD: 15,
  CEL: 30,
};

const ZONE_BY_PLACEMENT: Readonly<Record<PlacementPreset, string>> = {
  BALANCED:
    'Zone: distribute across the lower third, left to right, in set order. Leave one clear signature-width between names.',
  BORDER_ONLY:
    'Zone: border and white space only. Nothing may cross the printed image, including a descender.',
  CROWDED_CORNER:
    'Zone: the existing names are bunched in one corner. Direct the next signature to the opposite lower quadrant -- do NOT add to the cluster.',
  ACROSS_ARTWORK:
    'Zone: signing has already crossed the artwork. Do not continue that line. Redirect to the border below the title block, or stop.',
};

/** Formats that must never be rolled once signed. */
const FLAT_SHIP_FORMATS: ReadonlySet<ItemFormat> = new Set<ItemFormat>([
  'ONE_SHEET_POSTER',
  'MINI_POSTER',
  'PHOTO_8X10',
  'CEL',
  'TRADING_CARD',
]);

/**
 * The printable brief that travels with the object.
 *
 * Deterministic order and deterministic content: this card is printed, taped to
 * the sleeve, and compared against the returned item, so two runs producing two
 * different cards for the same object would break the one check that catches a
 * substitution.
 */
export function instructionCardNotes(
  item: Item,
  set: RecognizedSet,
  signers: readonly Signer[],
): readonly string[] {
  const notes: string[] = [];
  const byId = new Map<string, Signer>(signers.map((s) => [s.id as string, s]));
  const nameOf = (id: SignerId): string => byId.get(id as string)?.name ?? (id as string);

  notes.push(`Pen: ${PEN_BY_FORMAT[item.format]}`);
  notes.push(ZONE_BY_PLACEMENT[item.placement]);

  notes.push(
    'No personalisation, no inscription, no date, no character name. Ask for the signature only. ' +
      'If the signer offers to personalise, decline politely -- it cannot be undone.',
  );

  const refusers = sorted(
    set.members.map((m) => byId.get(m as string)).filter((s): s is Signer => s !== undefined && s.refusesPersonalisation),
    byString<Signer>((s) => s.id as string),
  );
  if (refusers.length > 0) {
    notes.push(
      `Will refuse a personalised request outright: ${refusers.map((s) => s.name).join(', ')}. ` +
        'Asking wastes the slot and, at a paid table, the fee.',
    );
  }

  if (item.personalised) {
    notes.push(
      'This object is ALREADY personalised. The inscription is permanent and every further ' +
        'signature inherits the discount -- confirm the owner understands that before proceeding.',
    );
  }

  const decliners = sorted(
    set.members
      .map((m) => byId.get(m as string))
      .filter((s): s is Signer => s !== undefined && s.declinesFormats.includes(item.format)),
    byString<Signer>((s) => s.id as string),
  );
  for (const s of decliners) {
    notes.push(
      `Do not present to ${s.name}: declines ${item.format.replace(/_/g, ' ').toLowerCase()}. ` +
        'Presenting anyway risks a refusal on the record.',
    );
  }

  notes.push(
    `Dry time: ${DRY_MINUTES_BY_FORMAT[item.format]} minutes flat and untouched before the item is ` +
      'sleeved, stacked or moved. Paint pen that is dry to the touch is not dry.',
  );

  notes.push(
    'Handling: cotton gloves on, item out of the sleeve only at the table, back in immediately after ' +
      'the dry time. The item does not leave the runner\'s sight at any point.',
  );

  if (FLAT_SHIP_FORMATS.has(item.format)) {
    notes.push(
      'Transport flat between rigid boards. A signed sheet is never re-rolled -- the ink cracks along ' +
        'the roll and the damage is not repairable.',
    );
  }

  const tainted = sorted(
    item.cells.filter((c) => c.presence === 'PRESENT_TAINTED'),
    byString((c) => c.signerId as string),
  );
  for (const c of tainted) {
    notes.push(
      `Known-bad cell: ${nameOf(c.signerId)}. This item must never be described or listed as a ` +
        'complete set, regardless of what is added to it.',
    );
  }

  notes.push(
    'Witness the signing wherever the channel supports it. A witnessed cell carries full value; ' +
      'an opinion obtained after the fact carries 72%, for the same signature.',
  );

  return notes;
}
