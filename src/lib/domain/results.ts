/**
 * ENGINE OUTPUT CONTRACT.
 *
 * Frozen before the engine is written, because the UI agents are not blocked on
 * the engine being correct -- they are blocked on knowing its output shape.
 * Nothing here is renegotiated once agents start.
 */

import type { Cents } from '../core/money';
import type { EpochDay, Slot } from '../core/time';
import type { Ppm } from '../core/hazard';
import type {
  CaseId, ChannelId, ItemId, OpportunityId, RunnerId, SetId, SignerId,
} from '../core/ids';
import type { AuthTier, CompletabilityVerdict, ObjectCondition, PlacementPreset } from './types';

/* ------------------------------------------------------------- valuation */

/** One line of the explainable valuation breakdown. Never just a number. */
export interface ValuationLine {
  readonly label: string;
  readonly detail: string;
  readonly amountCents: Cents;
  readonly kind: 'BASE' | 'SIGNATURE' | 'SET_PREMIUM' | 'HARM' | 'MIXED_DISCOUNT' | 'CEILING';
  readonly signerId: SignerId | null;
}

/**
 * Valuation composition order is CONTRACTUAL:
 *   1. per-signature marginal value, each scaled by ITS OWN tier factor
 *   2. diminishing returns by descending PRE-TIER standalone value rank
 *      (never acquisition order -- otherwise the same physical item is worth
 *      different amounts depending on the path that produced it, which breaks
 *      both Case Replay and the uplift objective's path-independence)
 *   3. set-closure premium ONLY at exact closure
 *   4. item-level mixed-provenance discount when tiers are heterogeneous
 *   5. SOFT ceiling last (a hard min() is a derivative discontinuity that makes
 *      every sensitivity slider snap and drives the marginal value of the last
 *      signature to exactly zero -- which is the number this product sells)
 */
export interface Valuation {
  readonly simulated: true;
  readonly itemId: ItemId;
  readonly setId: SetId;
  readonly lines: readonly ValuationLine[];
  readonly preCeilingCents: Cents;
  readonly valueCents: Cents;
  readonly confidenceLowCents: Cents;
  readonly confidenceHighCents: Cents;
  readonly compCount: number;
  /** Displayed DIAGNOSTIC only, never the valuation mechanism. Weakest-cell as
   *  a mechanism values 4-witnessed-plus-1-unauthenticated identically to 5
   *  unauthenticated, flattening the whole authentication product to a binary. */
  readonly floorTier: AuthTier;
  readonly tiersHeterogeneous: boolean;
  readonly objectCondition: ObjectCondition;
  readonly placement: PlacementPreset;
}

/* ----------------------------------------------------------------- plans */

export type LegKind = 'SIGNING' | 'TRANSFER' | 'AUTHENTICATION' | 'RETURN';

export interface PlanLeg {
  readonly index: number;
  readonly kind: LegKind;
  readonly opportunityId: OpportunityId | null;
  readonly channelId: ChannelId | null;
  readonly label: string;
  readonly city: string;
  readonly startSlot: Slot;
  readonly endSlot: Slot;
  readonly holderId: RunnerId;
  readonly signerIds: readonly SignerId[];
  readonly authTier: AuthTier | null;
  readonly feeCents: Cents;
  readonly admissionCents: Cents;
  readonly transferCents: Cents;
  readonly runnerCents: Cents;
  readonly totalCents: Cents;
  /** Why THIS leg: the best rejected alternative for the same signers, and the
   *  delta. Without this an optimizer reads as a sorted table. */
  readonly rationale: string;
  readonly rejectedAlternative: string | null;
  readonly rejectedDeltaCents: Cents | null;
}

export type PlanLabel =
  | 'LOWEST_EXPECTED_COST'   // incl. expected monetary loss, hence "expected"
  | 'HIGHEST_NET_UPLIFT'
  | 'FASTEST'
  | 'HIGHEST_TIER';

export interface Plan {
  readonly simulated: true;
  readonly id: string;
  readonly label: PlanLabel;
  readonly legs: readonly PlanLeg[];
  readonly costCents: Cents;
  /** Included in costCents. Priced off the DECLARED PRE-PLAN insured value,
   *  fixed for the plan's duration -- this deliberately understates late-leg
   *  risk (the object is worth more after four signatures than before), and is
   *  stated rather than silently iterated, because a fixed-point iteration
   *  would be nondeterministic and would break every golden fixture. */
  readonly expectedLossCents: Cents;
  readonly completionDay: EpochDay;
  readonly elapsedDays: number;
  readonly signersObtained: readonly SignerId[];
  readonly resultingFloorTier: AuthTier;
  readonly projectedValueCents: Cents;
  readonly upliftCents: Cents;
  readonly netUpliftCents: Cents;
  /** Composed from event/signer/transfer hazards. REPORTED, not optimized --
   *  optimizing it would minimise exposure to recoverable refusals that the
   *  contingency table says merely cost "+$300, +6 weeks". */
  readonly survivalPpm: Ppm;
  readonly riskBreakdown: readonly RiskFactor[];
  readonly bindingConstraint: string;
}

export interface RiskFactor {
  readonly layer: 'EVENT' | 'SIGNER' | 'TRANSFER';
  readonly label: string;
  readonly hazardPpm: Ppm;
  readonly recoverable: boolean;
  readonly note: string;
}

/** "If Vasska refuses at MidCon, next window is Ninth Ward: +$300, +6 weeks." */
export interface Contingency {
  readonly legIndex: number;
  readonly signerId: SignerId;
  readonly trigger: string;
  readonly recoverable: boolean;
  readonly recoveryLabel: string | null;
  readonly extraCostCents: Cents | null;
  readonly extraDays: number | null;
}

/* ------------------------------------------------- planning result union */

/**
 * Infeasibility is FIRST-CLASS, never null or []. "4/5 by your deadline; 5/5
 * costs six more weeks and $1,900" is a better answer than "cheapest: $2,400",
 * and "this can never be completed" is the most common honest answer for an
 * old item out of a closet.
 */
export type PlanningResult =
  | {
      readonly simulated: true;
      readonly kind: 'FEASIBLE';
      readonly plans: readonly Plan[];
      readonly recommended: PlanLabel;
      readonly frontier: readonly FrontierPoint[];
      readonly contingencies: readonly Contingency[];
      readonly exact: true;
    }
  | {
      readonly simulated: true;
      readonly kind: 'PARTIAL';
      readonly best: Plan;
      readonly obtained: readonly SignerId[];
      readonly unobtainable: readonly SignerId[];
      readonly marginalCostOfLastCents: Cents | null;
      readonly extraDaysForFull: number | null;
      readonly frontier: readonly FrontierPoint[];
      readonly contingencies: readonly Contingency[];
    }
  | {
      readonly simulated: true;
      readonly kind: 'STRUCTURALLY_INFEASIBLE';
      readonly reason: 'WINDOW_CLOSED' | 'NO_APPEARANCE' | 'EXCLUSIVITY_CONFLICT' | 'FORMAT_DECLINED';
      readonly blockingSigners: readonly SignerId[];
      readonly explanation: string;
    }
  | {
      readonly simulated: true;
      readonly kind: 'TIME_INFEASIBLE';
      readonly earliestCompletionDay: EpochDay;
      readonly deadlineDay: EpochDay;
      readonly extraDaysNeeded: number;
      readonly explanation: string;
    }
  | {
      readonly simulated: true;
      readonly kind: 'BUDGET_INFEASIBLE';
      readonly minimumFeasibleCents: Cents;
      readonly budgetCents: Cents;
      readonly overageCents: Cents;
      readonly explanation: string;
    };

/** One point of the cost-vs-date frontier, produced by an epsilon-constraint
 *  sweep over achievable completion dates. Four scalar optima are four points,
 *  not a frontier -- this is dense and exactly optimal at each cap. */
export interface FrontierPoint {
  readonly completionDay: EpochDay;
  readonly costCents: Cents;
  readonly netUpliftCents: Cents;
  readonly legCount: number;
}

/* ------------------------------------------------------------- verdicts */

export interface CompletabilityReport {
  readonly simulated: true;
  readonly verdict: CompletabilityVerdict;
  readonly setId: SetId;
  readonly present: readonly SignerId[];
  readonly missing: readonly SignerId[];
  readonly tainted: readonly SignerId[];
  readonly permanentlyClosed: readonly SignerId[];
  /** Days until the next signer window closes. The Closing Windows thesis. */
  readonly nextWindowClosesInDays: number | null;
  readonly nextWindowSignerId: SignerId | null;
  readonly explanation: string;
}

/** The Do-No-Harm gate. A demo whose engine sometimes says NO is far more
 *  credible than one that always finds a route. */
export type HarmVerdict = 'PROCEED' | 'PROCEED_WITH_CARE' | 'SELL_AS_IS' | 'DO_NOT_COMPLETE';

export interface HarmAssessment {
  readonly simulated: true;
  readonly verdict: HarmVerdict;
  readonly valueAtRiskCents: Cents;
  readonly reasons: readonly HarmReason[];
  readonly instructionCardNotes: readonly string[];
}

export interface HarmReason {
  readonly code:
    | 'CROWDING' | 'INK_MISMATCH' | 'PERSONALISATION' | 'TAINTED_SIGNATURE'
    | 'DEFACEMENT_RISK' | 'MIXED_PROVENANCE' | 'CEILING_BOUND' | 'NEGATIVE_MARGINAL';
  readonly label: string;
  readonly detail: string;
  readonly impactCents: Cents;
}

/* ------------------------------------------------------ exit / waterfall */

export interface WaterfallLine {
  readonly label: string;
  readonly detail: string;
  readonly amountCents: Cents;
  readonly kind: 'GROSS' | 'FEE' | 'COST' | 'NET';
}

export interface Settlement {
  readonly simulated: true;
  readonly caseId: CaseId;
  readonly channel: 'AUCTION' | 'DIRECT_SALE' | 'MARKETPLACE';
  /** Every cent the buyer parts with. At auction: hammer + buyer's premium. */
  readonly grossRealisationCents: Cents;
  /**
   * The TRUE hammer -- the winning bid, excluding the buyer's premium. This is
   * the base the seller's commission is charged on.
   *
   * Both numbers are on the payload because the GAP between them is exactly the
   * premium wedge, and that wedge is money the consignor never sees on any
   * statement. Carrying only one of them is how "it sold for $12,000" and "you
   * received $6,412" end up on two different screens with nothing joining them.
   * Off-auction channels have no premium, so the two are equal there.
   */
  readonly hammerCents: Cents;
  readonly lines: readonly WaterfallLine[];
  readonly netProceedsCents: Cents;
  readonly totalCostsCents: Cents;
  readonly netProfitCents: Cents;
  readonly toConsignorCents: Cents;
  readonly toHouseCents: Cents;
  readonly meetsMinimumUplift: boolean;
}

/* ------------------------------------------------------------- sourcing */

export type BuyVerdict = 'BUY_AT_ASK' | 'BID_UP_TO' | 'PASS';

export interface BuyBoxScore {
  readonly simulated: true;
  readonly listingId: string;
  readonly verdict: BuyVerdict;
  readonly maxBidCents: Cents | null;
  readonly askCents: Cents;
  readonly projectedCompletedCents: Cents;
  readonly completionCostCents: Cents | null;
  readonly mispricingCents: Cents;
  readonly competitionRisk: 'LOW' | 'MEDIUM' | 'HIGH';
  readonly reasonCodes: readonly string[];
}

/* ------------------------------------------------------------- envelope */

/** `simulated` is structural, not a convention -- it cannot be omitted. */
export interface ApiResponse<T> {
  readonly simulated: true;
  readonly worldVersion: string;
  readonly data: T;
}
