/**
 * THE DOMAIN CONTRACT.
 *
 * Every agent reads these types and none may change them. All money is Cents,
 * all scheduling is Slot, all dates are EpochDay, all hazards are Ppm, all ids
 * are branded. Where a field could plausibly be modelled two ways, the comment
 * says which way it IS -- an ambiguity here becomes two incompatible
 * implementations that both typecheck.
 */

import type { Cents } from '../core/money';
import type { EpochDay, Slot } from '../core/time';
import type { Ppm } from '../core/hazard';
import type {
  CaseId, ChannelId, CompId, EventId, ItemId, ListingId,
  OpportunityId, PropertyId, RunnerId, SetId, SignerId,
} from '../core/ids';

/* ------------------------------------------------------------------ people */

/**
 * Signer lifecycle -- the spine of the "closing windows" thesis. A partially
 * signed item is a decaying option and these states are the clock.
 */
export type SignerStatus =
  | 'ACTIVE'
  | 'EXCLUSIVE_ONLY'   // contractually locked to one channel, at any price
  | 'PRIVATE_ONLY'     // brokered private signings only
  | 'HEALTH_LIMITED'   // appearances curtailed; window closing fast
  | 'RETIRED'          // window closed
  | 'DECEASED';        // window closed permanently

export type SignerTier = 'PRINCIPAL' | 'SUPPORTING' | 'CREW' | 'GRAIL';

export interface Signer {
  readonly id: SignerId;
  readonly name: string;
  readonly tier: SignerTier;
  readonly status: SignerStatus;
  /** Non-null for RETIRED/DECEASED. Drives the completability-decay curve. */
  readonly windowClosedOn: EpochDay | null;
  /** Set when status is EXCLUSIVE_ONLY. A hard feasibility constraint. */
  readonly exclusiveTo: ChannelId | null;
  readonly typicalFeeCents: Cents;
  /** Refusal / no-show hazard. RECOVERABLE: reported, never optimized. */
  readonly refusalHazardPpm: Ppm;
  readonly declinesFormats: readonly ItemFormat[];
  readonly refusesPersonalisation: boolean;
  /** Standalone marginal value of this signature, PRE-TIER.
   *  Pre-tier is load-bearing: it makes the diminishing-returns rank a
   *  constant of the set, which is what keeps the uplift fold separable. */
  readonly standaloneValueCents: Cents;
  readonly notes: string;
}

/* -------------------------------------------------------------- properties */

export type PropertyKind = 'FILM' | 'TV' | 'GAME' | 'ANIMATION' | 'SPORT';

export interface Property {
  readonly id: PropertyId;
  readonly title: string;
  readonly year: number;
  readonly kind: PropertyKind;
  readonly blurb: string;
  /** Everyone credited. The market does not price this list -- sets do. */
  readonly roster: readonly SignerId[];
}

/** The market prices a canonical set, never the full credit list. */
export interface RecognizedSet {
  readonly id: SetId;
  readonly propertyId: PropertyId;
  readonly name: string;
  readonly members: readonly SignerId[];
  /** Applied ONLY at exact closure of this set. */
  readonly closurePremiumCents: Cents;
  readonly blurb: string;
}

/* -------------------------------------------------------------------- item */

export type ItemFormat =
  | 'ONE_SHEET_POSTER' | 'MINI_POSTER' | 'PHOTO_8X10' | 'SCRIPT'
  | 'HELMET' | 'BALL' | 'JERSEY' | 'VINYL_SLEEVE' | 'TRADING_CARD' | 'CEL';

/** Object condition. Deliberately SEPARATE from signature quality -- the two
 *  are graded on unrelated scales and conflating them was a real bug. */
export type ObjectCondition = 'MINT' | 'NEAR_MINT' | 'VERY_FINE' | 'FINE' | 'GOOD' | 'POOR';

/** Weakest to strongest. Determines the tier factor on a signature's value. */
export type AuthTier = 'UNAUTHENTICATED' | 'OPINION' | 'WITNESSED';

export const AUTH_TIER_ORDER: Readonly<Record<AuthTier, number>> = {
  UNAUTHENTICATED: 0, OPINION: 1, WITNESSED: 2,
};

/**
 * Per-signer presence. THREE states, not two.
 *
 * PRESENT_TAINTED is a signature judged not genuine: an unremovable defect on
 * a finite surface. It occupies the position, taints the provenance narrative,
 * and is neither covered nor coverable. A "complete" item with one forged
 * signature is worth LESS than a clean partial one, permanently.
 *
 * CONTRACT: taint is an INBOUND property of the item, discovered at TRIAGE.
 * It is NEVER a dimension of the planner's bitmask. As a route outcome it
 * would take the state space to 7^n.
 */
export type SignaturePresence = 'ABSENT' | 'PRESENT_GOOD' | 'PRESENT_TAINTED';

export interface SignatureCell {
  readonly signerId: SignerId;
  readonly presence: SignaturePresence;
  /** Null when ABSENT. 1-10. Distinct scale from ObjectCondition. */
  readonly quality: number | null;
  readonly authTier: AuthTier | null;
  /** Always SIM- prefixed. Never a plausible real third-party cert number. */
  readonly loaRef: string | null;
  readonly note: string;
}

export type PlacementPreset = 'BALANCED' | 'CROWDED_CORNER' | 'ACROSS_ARTWORK' | 'BORDER_ONLY';

export interface Item {
  readonly id: ItemId;
  readonly propertyId: PropertyId;
  readonly title: string;
  readonly format: ItemFormat;
  readonly objectCondition: ObjectCondition;
  /** Value of the object with no signatures at all. */
  readonly objectBaseCents: Cents;
  /** Market ceiling for this object/format. Approached asymptotically. */
  readonly marketCeilingCents: Cents;
  readonly placement: PlacementPreset;
  readonly personalised: boolean;
  readonly cells: readonly SignatureCell[];
  readonly acquiredForCents: Cents | null;
}

/* ---------------------------------------------------------------- channels */

/** Send-in services and private signings are not competitors -- they are
 *  supply channels with different cost, lead time, witness status and
 *  exclusivity. */
export type ChannelKind = 'CONVENTION' | 'MAIL_IN' | 'PRIVATE_SIGNING' | 'AGENT_MAIL';

export interface Channel {
  readonly id: ChannelId;
  readonly name: string;
  readonly kind: ChannelKind;
  /** Tier a signature carries when obtained through this channel. */
  readonly authTier: AuthTier;
  /** Loss/damage hazard while the item is in this channel's custody. */
  readonly custodyHazardPpm: Ppm;
  readonly blurb: string;
}

/* ----------------------------------------------------------- opportunities */

export interface SignerOffer {
  readonly signerId: SignerId;
  readonly feeCents: Cents;
  readonly formatSurchargeCents: Cents;
}

/**
 * An OPPORTUNITY is a fixed half-open slot interval during which specific
 * signers can be obtained through one channel.
 *
 * CONTRACT: the DP never chooses a date. Flexible mail-in windows are expanded
 * into discrete (shipBy, returnOn) instances, and multi-day conventions into
 * one opportunity per day-half, by a pure `expand()` pass UPSTREAM of the DP
 * (not baked into the world file -- that would make derived instance ids a
 * public API and collide with sandbox overlay ops).
 *
 * TEMPORAL FEASIBILITY PREDICATE (the contract; implement exactly this):
 *
 *     startSlot(j) >= endSlot(i) + processingSlots(i)
 *                     + transitSlots(holder, loc(i) -> loc(j))
 *
 * with transitSlots >= 1 whenever loc(i) != loc(j), and >= 0 otherwise.
 *
 * This predicate is why the visit order is forced: any two opportunities whose
 * intervals OVERLAP are mutually infeasible in both directions, and any two
 * that are disjoint have start-order equal to end-order. So sorting by
 * (startSlot, endSlot, id) is sound -- overlapping pairs are mutual exclusions,
 * not permutations. Implementing the predicate against startSlot(i), or against
 * the sort index, yields plans that teleport the item out of a mail-in window.
 */
export interface Opportunity {
  readonly id: OpportunityId;
  readonly eventId: EventId;
  readonly channelId: ChannelId;
  readonly label: string;
  readonly city: string;
  readonly startSlot: Slot;
  /** Half-open: the item is occupied for [startSlot, endSlot). */
  readonly endSlot: Slot;
  /** Slots after endSlot before the item is back in hand and forwardable. */
  readonly processingSlots: number;
  readonly admissionCents: Cents;
  readonly offers: readonly SignerOffer[];
  /** Correlated event-level hazard (cancellation, capacity).
   *  CONTRACT: charged ONCE per distinct event entered -- i.e. only when
   *  eventOf(i) !== eventOf(lastTaken). Charging per opportunity would
   *  double-count it across the days of one multi-day convention. */
  readonly eventHazardPpm: Ppm;
}

export interface ConventionEvent {
  readonly id: EventId;
  readonly name: string;
  readonly city: string;
  readonly startDay: EpochDay;
  readonly endDay: EpochDay;
  /** When this event became known. Lets a past `now` reconstruct a past world. */
  readonly knownAsOf: EpochDay;
  /** Non-null once cancelled. Case Replay reads the world as of a past day, so
   *  a since-cancelled convention correctly reappears in the "plan then". */
  readonly cancelledAsOf: EpochDay | null;
  readonly blurb: string;
}

/* ----------------------------------------------------------------- runners */

export interface Runner {
  readonly id: RunnerId;
  readonly name: string;
  readonly homeCity: string;
  readonly dayRateCents: Cents;
  /** Cities this runner covers. Bounds solver holder candidates per gap.
   *  CONTRACT: operator (HOME) and COURIER are candidates for EVERY gap
   *  regardless of circuit -- otherwise holder restriction can manufacture a
   *  false STRUCTURALLY_INFEASIBLE, the most damaging wrong answer available
   *  in a product whose headline verdict is "this cannot be completed". */
  readonly circuit: readonly string[];
  readonly bondedToCents: Cents;
  readonly insured: boolean;
  /** Hazard of going dark. Per ENGAGEMENT, not per leg. */
  readonly darkHazardPpm: Ppm;
  readonly completedEngagements: number;
  readonly incidents: number;
  readonly blurb: string;
}

/* ------------------------------------------------------------ comps/market */

export interface Comp {
  readonly id: CompId;
  readonly propertyId: PropertyId;
  readonly setId: SetId | null;
  readonly format: ItemFormat;
  readonly soldOn: EpochDay;
  readonly house: string;
  readonly hammerCents: Cents;
  readonly signatureCount: number;
  readonly authTier: AuthTier;
  readonly objectCondition: ObjectCondition;
}

/** A sourcing candidate: a partially-signed item listed cheap. */
export interface Listing {
  readonly id: ListingId;
  readonly propertyId: PropertyId;
  readonly title: string;
  readonly askCents: Cents;
  readonly format: ItemFormat;
  readonly objectCondition: ObjectCondition;
  readonly claimedSigners: readonly SignerId[];
  readonly venue: string;
  readonly listedOn: EpochDay;
  readonly competingWatchers: number;
}

/* ------------------------------------------------------------------- cases */

export type CaseStage =
  | 'SOURCE' | 'TRIAGE' | 'SET' | 'UNDERWRITE'
  | 'PLAN' | 'EXECUTE' | 'FINISH' | 'EXIT';

/** How a case ENDED. Pipeline outcome. Distinct from CompletabilityVerdict --
 *  an earlier draft had PERMANENTLY_IMPAIRED in both enums, which is a
 *  textbook seam: one name, two meanings, two agents. */
export type CaseOutcome =
  | 'SOLD' | 'SOLD_AS_IS' | 'ABANDONED' | 'LOST_IN_TRANSIT' | 'WRITTEN_OFF';

/** What the ANALYSIS says is achievable. Rendered on the verdict panel. */
export type CompletabilityVerdict =
  | 'FULLY_COMPLETABLE'
  | 'PARTIAL_ONLY'
  | 'PERMANENTLY_INCOMPLETE'   // a member's window is closed for good
  | 'PERMANENTLY_IMPAIRED';    // a tainted signature occupies a slot

export type CaseEventKind =
  | 'INTAKE' | 'TRIAGE_RESULT' | 'SET_CHOSEN' | 'UNDERWRITTEN'
  | 'PLAN_SELECTED' | 'PLAN_INVALIDATED' | 'LEG_DISPATCHED' | 'CUSTODY_TRANSFER'
  | 'SIGNATURE_OBTAINED' | 'SIGNATURE_REFUSED' | 'EVENT_CANCELLED'
  | 'RUNNER_WENT_DARK' | 'ITEM_RECOVERED' | 'AUTHENTICATED'
  | 'FINISHED' | 'LISTED' | 'SETTLED' | 'ABANDONED';

/** Append-only ledger entry. `seq` is monotonic per case; `idempotencyKey`
 *  makes a retried append a no-op. An evidence ledger whose entire value is
 *  provenance integrity cannot tolerate duplicate or reordered entries. */
export interface CaseEvent {
  readonly caseId: CaseId;
  readonly seq: number;
  readonly idempotencyKey: string;
  readonly day: EpochDay;
  readonly kind: CaseEventKind;
  readonly actor: string;
  readonly summary: string;
  readonly signerId: SignerId | null;
  readonly runnerId: RunnerId | null;
  readonly opportunityId: OpportunityId | null;
  readonly amountCents: Cents | null;
  /** Repo-seeded custody image. Never an upload -- there is no blob store. */
  readonly evidenceImage: string | null;
}

export interface Case {
  readonly id: CaseId;
  readonly itemId: ItemId;
  readonly setId: SetId;
  readonly openedOn: EpochDay;
  readonly deadlineDay: EpochDay;
  readonly budgetCents: Cents;
  readonly consignorName: string;
  readonly consignorSplitBps: number;
  readonly stage: CaseStage;
  readonly outcome: CaseOutcome | null;
  readonly events: readonly CaseEvent[];
}

/* ------------------------------------------------------------------- world */

export interface World {
  readonly version: string;
  readonly seed: number;
  readonly now: EpochDay;
  readonly signers: readonly Signer[];
  readonly properties: readonly Property[];
  readonly sets: readonly RecognizedSet[];
  readonly channels: readonly Channel[];
  readonly events: readonly ConventionEvent[];
  /** Base, unexpanded signing windows. `expand()` turns these into
   *  Opportunity instances upstream of the DP. */
  readonly windows: readonly SigningWindow[];
  readonly runners: readonly Runner[];
  readonly comps: readonly Comp[];
  readonly listings: readonly Listing[];
  readonly items: readonly Item[];
  readonly cases: readonly Case[];
}

/**
 * A base signing window as authored in the world file. Small and auditable.
 * `expand()` derives Opportunity instances from these, so derived ids never
 * become a public API and a sandbox SET_FEE op patches exactly one row.
 */
export interface SigningWindow {
  readonly id: EventId;
  readonly channelId: ChannelId;
  readonly city: string;
  readonly openDay: EpochDay;
  readonly closeDay: EpochDay;
  /** MAIL_IN windows are flexible and expand at week granularity;
   *  CONVENTION windows expand to one opportunity per day-half. */
  readonly flexible: boolean;
  readonly processingDays: number;
  readonly admissionCents: Cents;
  readonly offers: readonly SignerOffer[];
  readonly eventHazardPpm: Ppm;
  readonly knownAsOf: EpochDay;
  readonly cancelledAsOf: EpochDay | null;
}
