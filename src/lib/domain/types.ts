/**
 * THE DOMAIN CONTRACT.
 *
 * Every agent reads these types and none may change them. All money is Cents,
 * all dates are EpochDay, all ids are branded. Where a field could plausibly be
 * modelled two ways, the comment says which way it IS, because an ambiguity
 * here becomes two incompatible implementations that both typecheck.
 */

import type { Cents } from '../core/money';
import type { EpochDay } from '../core/time';
import type {
  CaseId, ChannelId, CompId, EventId, ItemId, ListingId,
  OpportunityId, PropertyId, RunnerId, SetId, SignerId,
} from '../core/ids';

/* ------------------------------------------------------------------ people */

/**
 * Signer lifecycle. This is the spine of the "closing windows" thesis: a
 * partially-signed item is a decaying option, and these states are the clock.
 */
export type SignerStatus =
  | 'ACTIVE'          // signs at general conventions
  | 'EXCLUSIVE_ONLY'  // contractually locked to one channel, at any price
  | 'PRIVATE_ONLY'    // only brokered private signings
  | 'HEALTH_LIMITED'  // appearances curtailed; window closing fast
  | 'RETIRED'         // no longer signs; window closed
  | 'DECEASED';       // window closed permanently

export type SignerTier = 'PRINCIPAL' | 'SUPPORTING' | 'CREW' | 'GRAIL';

export interface Signer {
  readonly id: SignerId;
  readonly name: string;
  readonly tier: SignerTier;
  readonly status: SignerStatus;
  /** Null unless status is RETIRED or DECEASED. Drives the decay curve. */
  readonly windowClosedOn: EpochDay | null;
  /** Channel this signer is locked to, when status is EXCLUSIVE_ONLY. */
  readonly exclusiveTo: ChannelId | null;
  /** Typical per-signature fee. Actual fee is per-opportunity. */
  readonly typicalFeeCents: Cents;
  /** Refusal / no-show hazard, in micro-nats of -log(success). Integer. */
  readonly refusalHazardMicroNats: number;
  /** Formats this signer declines outright (e.g. will not sign posters). */
  readonly declinesFormats: readonly ItemFormat[];
  /** Signers who will not personalise; affects the instruction card. */
  readonly refusesPersonalisation: boolean;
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

/**
 * A RECOGNIZED SET.
 *
 * The market prices a canonical set ("the hero five", "surviving cast"), never
 * the full credit list. Which set you are completing is a real strategic
 * decision, so it is first-class data rather than an implicit choice.
 */
export interface RecognizedSet {
  readonly id: SetId;
  readonly propertyId: PropertyId;
  readonly name: string;
  readonly members: readonly SignerId[];
  /** Premium applied ONLY at exact closure of this set. */
  readonly closurePremiumCents: Cents;
  readonly blurb: string;
}

/* -------------------------------------------------------------------- item */

export type ItemFormat =
  | 'ONE_SHEET_POSTER' | 'MINI_POSTER' | 'PHOTO_8X10' | 'SCRIPT'
  | 'HELMET' | 'BALL' | 'JERSEY' | 'VINYL_SLEEVE' | 'TRADING_CARD' | 'CEL';

/** Object condition. Deliberately SEPARATE from signature quality: the two are
 *  graded on unrelated scales and conflating them was a real modelling bug. */
export type ObjectCondition = 'MINT' | 'NEAR_MINT' | 'VERY_FINE' | 'FINE' | 'GOOD' | 'POOR';

/** How a signature was authenticated. Ordered weakest to strongest. */
export type AuthTier = 'UNAUTHENTICATED' | 'OPINION' | 'WITNESSED';

/**
 * Per-signer presence on an item. THREE states, not two.
 *
 * TAINTED is the state the first version of this model was missing. A
 * signature judged not-genuine is an unremovable defect on a finite surface:
 * it occupies the position, it taints the item's provenance narrative, and it
 * is neither covered nor coverable. A "complete" item with one forged
 * signature is worth LESS than a clean partial one, permanently.
 */
export type SignaturePresence = 'ABSENT' | 'PRESENT_GOOD' | 'PRESENT_TAINTED';

export interface SignatureCell {
  readonly signerId: SignerId;
  readonly presence: SignaturePresence;
  /** Null when ABSENT. 1-10, PSA-style. Distinct from ObjectCondition. */
  readonly quality: number | null;
  /** Null when ABSENT. */
  readonly authTier: AuthTier | null;
  /** Simulated LOA reference. Always SIM- prefixed; never a plausible real cert. */
  readonly loaRef: string | null;
  readonly note: string;
}

export type PlacementPreset = 'BALANCED' | 'CROWDED_CORNER' | 'ACROSS_ARTWORK' | 'BORDER_ONLY';

export interface Item {
  readonly id: ItemId;
  readonly propertyId: PropertyId;
  readonly format: ItemFormat;
  readonly objectCondition: ObjectCondition;
  /** Value of the object with no signatures at all. */
  readonly objectBaseCents: Cents;
  /** Hard market ceiling for this object/format, approached asymptotically. */
  readonly marketCeilingCents: Cents;
  readonly placement: PlacementPreset;
  readonly personalised: boolean;
  /** One cell per member of the property roster. */
  readonly cells: readonly SignatureCell[];
  readonly acquiredForCents: Cents | null;
  readonly title: string;
}

/* ---------------------------------------------------------------- channels */

/**
 * A CHANNEL is how a signature is obtained. Send-in services and private
 * signings are not competitors to this business -- they are supply channels,
 * with different cost, lead time, witness status, and exclusivity.
 */
export type ChannelKind =
  | 'CONVENTION'      // a runner attends in person; witnessed by us
  | 'MAIL_IN'         // shipped to a promoter; occupies the item for a range
  | 'PRIVATE_SIGNING' // brokered session; premium, high certainty, witnessed
  | 'AGENT_MAIL';     // via the signer's agent; slow, cheap, unwitnessed

export interface Channel {
  readonly id: ChannelId;
  readonly name: string;
  readonly kind: ChannelKind;
  /** Tier the signature carries when obtained through this channel. */
  readonly authTier: AuthTier;
  readonly blurb: string;
}

/* ----------------------------------------------------------- opportunities */

/**
 * An OPPORTUNITY is a fixed, closed interval during which specific signers can
 * be obtained through one channel.
 *
 * CRITICAL CONTRACT RULE: every opportunity has an immutable (startDay, endDay).
 * The engine NEVER chooses a date. Flexible mail-in windows are pre-expanded at
 * world-generation time into discrete (shipBy, returnOn) instances, and
 * multi-day conventions are pre-expanded into one opportunity per day.
 *
 * Without pre-expansion the "visit order is forced chronological" property is
 * false -- two overlapping flexible windows can be done in either order, with
 * different end locations and therefore different costs -- and the solver's
 * dominance pruning becomes unsound.
 */
export interface SignerOffer {
  readonly signerId: SignerId;
  readonly feeCents: Cents;
  /** Surcharge for awkward formats (helmets, one-sheets). */
  readonly formatSurchargeCents: Cents;
}

export interface Opportunity {
  readonly id: OpportunityId;
  readonly eventId: EventId;
  readonly channelId: ChannelId;
  readonly label: string;
  readonly city: string;
  readonly startDay: EpochDay;
  /** Inclusive. Equals startDay for single-day convention opportunities. */
  readonly endDay: EpochDay;
  /** Days after endDay before the item is back in hand and forwardable. */
  readonly processingDays: number;
  readonly admissionCents: Cents;
  readonly offers: readonly SignerOffer[];
  /** Event-level hazard (cancellation, capacity), charged ONCE per event
   *  entered -- never per signer, or multi-signer stops are unfairly penalised. */
  readonly eventHazardMicroNats: number;
}

export interface ConventionEvent {
  readonly id: EventId;
  readonly name: string;
  readonly city: string;
  readonly startDay: EpochDay;
  readonly endDay: EpochDay;
  readonly blurb: string;
}

/* ----------------------------------------------------------------- runners */

export interface Runner {
  readonly id: RunnerId;
  readonly name: string;
  readonly homeCity: string;
  readonly dayRateCents: Cents;
  /** Cities this runner's circuit covers; bounds solver holder candidates. */
  readonly circuit: readonly string[];
  readonly bondedToCents: Cents;
  readonly insured: boolean;
  /** Per-ENGAGEMENT hazard of the runner going dark. Not per leg. */
  readonly darkHazardMicroNats: number;
  readonly completedEngagements: number;
  readonly incidents: number;
  readonly blurb: string;
}

/* -------------------------------------------------------------------- comp */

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

/* ---------------------------------------------------------------- listings */

/** A sourcing candidate: someone selling a partially-signed item cheap. */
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

export type CaseTerminal =
  | 'SOLD' | 'SOLD_AS_IS' | 'ABANDONED' | 'LOST_IN_TRANSIT'
  | 'PERMANENTLY_INCOMPLETE' | 'PERMANENTLY_IMPAIRED';

export type CaseEventKind =
  | 'INTAKE' | 'TRIAGE_RESULT' | 'SET_CHOSEN' | 'UNDERWRITTEN'
  | 'PLAN_SELECTED' | 'PLAN_INVALIDATED' | 'LEG_DISPATCHED' | 'CUSTODY_TRANSFER'
  | 'SIGNATURE_OBTAINED' | 'SIGNATURE_REFUSED' | 'EVENT_CANCELLED'
  | 'RUNNER_WENT_DARK' | 'ITEM_RECOVERED' | 'AUTHENTICATED'
  | 'FINISHED' | 'LISTED' | 'SETTLED' | 'ABANDONED';

/**
 * Append-only ledger entry. `seq` is monotonic per case and `idempotencyKey`
 * makes a retried append a no-op -- an evidence ledger whose whole value is
 * provenance integrity cannot tolerate duplicate or reordered custody entries.
 */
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
  /** Repo-seeded custody photo. Never an upload -- there is no blob store. */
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
  readonly terminal: CaseTerminal | null;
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
  readonly opportunities: readonly Opportunity[];
  readonly runners: readonly Runner[];
  readonly comps: readonly Comp[];
  readonly listings: readonly Listing[];
  readonly items: readonly Item[];
  readonly cases: readonly Case[];
}
