/**
 * VIEW MODELS -- the single composition point between the world and the engine.
 *
 * Every cockpit surface reads from here. No route builds a PlanRequest, calls
 * valueItem, or re-derives a verdict on its own. The reason is specific: on a
 * previous multi-agent build every module passed its own tests, every type
 * compiled, and the system still did not work, because each real bug lived
 * where two agents' code met and disagreed about a value. Centralising the
 * composition removes that seam by construction rather than by process.
 */

import type { Cents } from '../core/money';
import type { EpochDay } from '../core/time';
import { WORLD_NOW, addDays } from '../core/time';
import type { CaseId, ItemId, ListingId, SignerId } from '../core/ids';
import { sorted, byNumber, byString, chain, desc } from '../core/order';
import type {
  AuthTier, Case, Comp, Item, Listing, Property, RecognizedSet, Signer, SignatureCell,
} from '../domain/types';
import type {
  BuyBoxScore, CompletabilityReport, HarmAssessment, PlanningResult, Valuation,
} from '../domain/results';
import {
  world, caseById, itemById, propertyById, setById, signerById,
  compsForProperty, membersOf, rosterOf,
} from '../world';
import { valueItem, marginalValueOfAdding, standaloneValueMap } from '../engine/valuation';
import { completedTwin } from '../engine/quote';
import { assessHarm } from '../engine/harm';
import { planCase, type PlanRequest } from '../engine/planner';
import { expand } from '../engine/expand';
import { applyCaseParams, applyWorldOps, type Scenario, EMPTY_SCENARIO } from '../engine/overlay';

export const NOW: EpochDay = WORLD_NOW;
const HOME_CITY = 'Rensselaer Falls';
const FINISH_TURNAROUND_DAYS = 21;
const PLANNING_HORIZON_DAYS = 420;

/* --------------------------------------------------------- completability */

/**
 * Which members are still gettable, and when the next window shuts.
 *
 * "Permanently incomplete" and "permanently impaired" are DIFFERENT verdicts
 * and both are common, honest answers for an item that has been in a closet
 * for twenty years -- so neither is an error path.
 */
export function completabilityOf(item: Item, set: RecognizedSet): CompletabilityReport {
  const cellBySigner = new Map<string, SignatureCell>(item.cells.map((c) => [c.signerId, c]));
  const present: SignerId[] = [];
  const missing: SignerId[] = [];
  const tainted: SignerId[] = [];
  const closed: SignerId[] = [];

  for (const memberId of set.members) {
    const cell = cellBySigner.get(memberId);
    if (cell?.presence === 'PRESENT_GOOD') { present.push(memberId); continue; }
    if (cell?.presence === 'PRESENT_TAINTED') { tainted.push(memberId); continue; }
    missing.push(memberId);
    const s = signerById(memberId);
    if (s && (s.status === 'DECEASED' || s.status === 'RETIRED')) closed.push(memberId);
  }

  // The Closing Windows clock: the soonest a still-missing signature becomes
  // permanently unobtainable.
  let nextDays: number | null = null;
  let nextSigner: SignerId | null = null;
  for (const m of missing) {
    const s = signerById(m);
    if (!s || s.status === 'DECEASED' || s.status === 'RETIRED') continue;
    if (s.windowClosedOn === null) continue;
    const d = s.windowClosedOn - NOW;
    if (d < 0) continue;
    if (nextDays === null || d < nextDays) { nextDays = d; nextSigner = m; }
  }

  // PARTIAL_ONLY was unreachable in the first version -- both arms of the last
  // ternary returned FULLY_COMPLETABLE, so a set with one closed window and
  // three open ones was reported identically to one that is wholly dead. The
  // distinction is the useful one: you can still IMPROVE that item, you simply
  // can never finish it.
  const verdict: CompletabilityReport['verdict'] =
    tainted.length > 0
      ? 'PERMANENTLY_IMPAIRED'
      : missing.length === 0
        ? 'FULLY_COMPLETABLE'
        : closed.length === 0
          ? 'FULLY_COMPLETABLE'
          : closed.length === missing.length
            ? 'PERMANENTLY_INCOMPLETE'
            : 'PARTIAL_ONLY';

  const closedNames = closed.map((c) => signerById(c)?.name ?? 'A member').join(' and ');
  const explanation =
    verdict === 'PERMANENTLY_IMPAIRED'
      ? `A signature on this item is not genuine. It occupies a position on a finite surface and cannot be removed, so this set can never be presented as clean — however many more signatures are added.`
      : verdict === 'PERMANENTLY_INCOMPLETE'
        ? `${closedNames} no longer signs. This set cannot be completed at any price, which is exactly why complete examples carry a premium.`
        : verdict === 'PARTIAL_ONLY'
          ? `${closedNames} no longer signs, so this set can never be finished — but ${missing.length - closed.length} of the ${missing.length} outstanding signatures are still reachable. The item can be improved; it cannot be closed.`
          : missing.length === 0
            ? `Every member of this set is present and clean.`
            : `${missing.length} of ${set.members.length} still to obtain, all with reachable windows.`;

  return {
    simulated: true, verdict, setId: set.id,
    present: sorted(present, byString((s) => s as string)),
    missing: sorted(missing, byString((s) => s as string)),
    tainted: sorted(tainted, byString((s) => s as string)),
    permanentlyClosed: sorted(closed, byString((s) => s as string)),
    nextWindowClosesInDays: nextDays,
    nextWindowSignerId: nextSigner,
    explanation,
  };
}

/* ------------------------------------------------------------ case detail */

export interface CaseDetail {
  readonly kase: Case;
  readonly item: Item;
  readonly property: Property;
  readonly set: RecognizedSet;
  readonly members: readonly Signer[];
  readonly comps: readonly Comp[];
  readonly valuation: Valuation;
  readonly completability: CompletabilityReport;
  readonly harm: HarmAssessment;
  readonly planning: PlanningResult;
  readonly deadlineDay: EpochDay;
  readonly budgetCents: Cents;
  readonly staleOps: readonly string[];
  /** Uplift from the single next signature -- the headline number. */
  readonly marginalNextCents: Cents | null;
}

/** Days between the earliest and latest signature already on the object.
 *  Read from the ledger, because a SignatureCell deliberately carries no date. */
function signatureSpreadDays(kase: Case): number {
  const days = kase.events
    .filter((e) => e.kind === 'SIGNATURE_OBTAINED' || e.kind === 'INTAKE')
    .map((e) => e.day);
  if (days.length < 2) return 0;
  return Math.max(...days) - Math.min(...days);
}

export function buildPlanRequest(
  item: Item, set: RecognizedSet, completability: CompletabilityReport,
  valuation: Valuation, deadlineDay: EpochDay, budgetCents: Cents,
  scenario: Scenario, asOf: EpochDay = NOW, comps: readonly Comp[] = [],
): { request: PlanRequest; staleOps: readonly string[] } {
  const overlay = applyWorldOps(world, scenario.world, asOf);
  const opportunities = expand({
    windows: overlay.windows, channels: world.channels,
    asOf, horizonDays: PLANNING_HORIZON_DAYS,
  });

  // The completed value the plan is chasing.
  //
  // This MUST value the finished object as a whole, not sum per-signature
  // marginals. Marginals are not additive: each one is evaluated against the
  // ORIGINAL item, so with two or more missing members every call sees the
  // others still absent, `atClosure` is false in all of them, and the
  // set-closure premium -- the entire economic thesis of this product -- is
  // added by none of them. Diminishing-returns re-ranking and the soft ceiling
  // are non-additive for the same reason.
  //
  // Summing marginals made `cse_ashfall_bramble` report net uplift of -$19
  // against a true +$760, which drove the harm gate to recommend SELL_AS_IS on
  // an item that should plainly be completed.
  const completedValuation = valueItem({
    item: completedTwin(item, set),
    set,
    signers: overlay.signers,
    comps,
  });
  const completed = completedValuation.valueCents;

  /**
   * Value a SPECIFIC route's outcome: only the signatures it actually obtains,
   * each at the tier that route lands on. Supplied to the planner so a plan
   * that pays more for witnessed tier can genuinely out-earn a cheaper one --
   * without it, projected value is a constant and the cheapest route wins net
   * uplift by construction.
   */
  const valueForRoute = (obtained: readonly SignerId[], floorTier: AuthTier): Cents => {
    const got = new Set(obtained.map((o) => o as string));
    const cells = item.cells.map((cell) =>
      cell.presence === 'ABSENT' && got.has(cell.signerId as string)
        ? { ...cell, presence: 'PRESENT_GOOD' as const, quality: 8,
            authTier: floorTier, loaRef: null,
            note: 'Projected under this route.' }
        : cell,
    );
    return valueItem({ item: { ...item, cells }, set, signers: overlay.signers, comps }).valueCents;
  };

  return {
    request: {
      targets: completability.missing,
      signers: overlay.signers,
      opportunities,
      channels: world.channels,
      runners: world.runners,
      homeCity: HOME_CITY,
      format: item.format,
      asOf,
      deadlineDay,
      budgetCents,
      insuredValueCents: valuation.valueCents,
      finishTurnaroundDays: FINISH_TURNAROUND_DAYS,
      standaloneValue: standaloneValueMap(overlay.signers),
      completedValueCents: completed,
      currentValueCents: valuation.valueCents,
      valueForRoute,
    },
    staleOps: overlay.staleOps,
  };
}

export function caseDetail(id: CaseId, scenario: Scenario = EMPTY_SCENARIO): CaseDetail | null {
  const kase = caseById(id);
  if (!kase) return null;
  const item = itemById(kase.itemId);
  const set = setById(kase.setId);
  if (!item || !set) return null;
  const property = propertyById(item.propertyId);
  if (!property) return null;

  const signers = rosterOf(property.id);
  const comps = compsForProperty(property.id);
  const valuation = valueItem({ item, set, signers, comps });
  const completability = completabilityOf(item, set);

  const params = applyCaseParams(
    { deadlineDay: kase.deadlineDay, budgetCents: kase.budgetCents },
    scenario.params,
  );

  const { request, staleOps } = buildPlanRequest(
    item, set, completability, valuation, params.deadlineDay, params.budgetCents,
    scenario, NOW, comps,
  );
  const planning = planCase(request);

  // What the do-no-harm gate is actually being asked.
  //
  // Its strongest verdict, SELL_AS_IS, means "do not complete this at all", so
  // it has to be decided on the WHOLE completion: total uplift against total
  // route cost. Two earlier versions got the scope wrong in opposite
  // directions -- first comparing the marginal value of whichever signer
  // sorted first alphabetically against the whole route cost divided by the
  // number of targets, then comparing one leg's value against that same leg's
  // cost. The second is at least apples-to-apples, but it still answered a
  // different question from the one the verdict claims to answer: a first leg
  // can be uneconomic on its own while the completed set is comfortably
  // profitable, which is exactly what shipped -- "the next signature costs
  // more than it adds" printed above a plan showing +$177 net uplift.
  const bestPlan =
    (planning.kind === 'FEASIBLE' ? planning.plans[0] : null) ??
    (planning.kind === 'PARTIAL' ? planning.best : null);

  // The economics must be computable even when there is NO route, or the gate
  // goes quiet on exactly the files that need judgement most -- an item can be
  // time- or budget-infeasible today and still be one whose completion would
  // destroy value, and "sell it as it stands" is the right answer for it
  // regardless of whether a courier could have got there in time.
  //
  // Uplift comes from the valuations, not the plan. Cost falls back to the
  // signers' own fee bands plus per-leg overhead when no route priced it.
  const completedValueCents = valueItem({
    item: completedTwin(item, set), set, signers, comps,
  }).valueCents;
  const completionUpliftCents = completedValueCents - valuation.valueCents;
  const completionCostCents = bestPlan
    ? bestPlan.costCents
    : completability.missing.reduce((sum, m) => {
        const sg = signerById(m);
        return sum + (sg ? sg.typicalFeeCents + 9_500 : 9_500);
      }, 0);

  // Still reported on its own terms: what one more signature is worth, for the
  // signature the plan actually collects first.
  const plannedNext = bestPlan?.legs.find((l) => l.signerIds.length > 0)?.signerIds ?? [];
  const nextTarget = plannedNext[0] ?? completability.missing[0] ?? null;
  const marginalNextCents = nextTarget
    ? marginalValueOfAdding(item, set, nextTarget, 'WITNESSED', signers)
    : null;

  const harm = assessHarm({
    item, set, signers, valuation,
    marginalValueCents: completionUpliftCents,
    marginalCostCents: completionCostCents,
    signatureSpreadDays: signatureSpreadDays(kase),
  });

  return {
    kase, item, property, set,
    members: membersOf(set.id),
    comps, valuation, completability, harm, planning,
    deadlineDay: params.deadlineDay,
    budgetCents: params.budgetCents,
    staleOps,
    marginalNextCents,
  };
}

/* --------------------------------------------------------------- summaries */

export interface CaseSummary {
  readonly kase: Case;
  readonly item: Item;
  readonly property: Property;
  readonly set: RecognizedSet;
  readonly valuation: Valuation;
  readonly completability: CompletabilityReport;
  readonly obtainedCount: number;
  readonly memberCount: number;
  readonly daysToDeadline: number;
}

/** Board rows. Deliberately does NOT run the planner -- solving 22 cases on
 *  every board render would dominate the request for information the board
 *  does not show. */
export function caseSummaries(): readonly CaseSummary[] {
  const rows: CaseSummary[] = [];
  for (const kase of world.cases) {
    const item = itemById(kase.itemId);
    const set = setById(kase.setId);
    if (!item || !set) continue;
    const property = propertyById(item.propertyId);
    if (!property) continue;
    const signers = rosterOf(property.id);
    const valuation = valueItem({ item, set, signers, comps: compsForProperty(property.id) });
    const completability = completabilityOf(item, set);
    rows.push({
      kase, item, property, set, valuation, completability,
      obtainedCount: completability.present.length,
      memberCount: set.members.length,
      daysToDeadline: kase.deadlineDay - NOW,
    });
  }
  return sorted(rows, chain(
    byNumber<CaseSummary>((r) => r.daysToDeadline),
    byString<CaseSummary>((r) => r.kase.id as string),
  ));
}

/* --------------------------------------------------------- closing windows */

export interface ClosingWindow {
  readonly signer: Signer;
  readonly daysRemaining: number;
  readonly affectedItems: number;
  readonly valueAtRiskCents: Cents;
}

/**
 * The Closing Windows watchlist -- the product's thesis made operational.
 * A partially-signed item is a decaying option and these are its expiries.
 */
export function closingWindows(): readonly ClosingWindow[] {
  const out: ClosingWindow[] = [];
  for (const signer of world.signers) {
    if (signer.status === 'DECEASED' || signer.status === 'RETIRED') continue;
    if (signer.status !== 'HEALTH_LIMITED' && signer.windowClosedOn === null) continue;
    const days = signer.windowClosedOn !== null ? signer.windowClosedOn - NOW : 365;
    if (days < 0) continue;
    let affected = 0;
    let atRisk = 0;
    for (const item of world.items) {
      const cell = item.cells.find((c) => c.signerId === signer.id);
      if (!cell || cell.presence !== 'ABSENT') continue;
      affected++;
      atRisk += signer.standaloneValueCents;
    }
    if (affected === 0) continue;
    out.push({ signer, daysRemaining: days, affectedItems: affected, valueAtRiskCents: atRisk });
  }
  return sorted(out, chain(
    byNumber<ClosingWindow>((w) => w.daysRemaining),
    byString<ClosingWindow>((w) => w.signer.id as string),
  ));
}

/* ------------------------------------------------------------- sourcing */

/**
 * Buy box. The arbitrage this business actually runs on: sellers price a
 * partially-signed item as a single-signature item, so a "signed poster" at
 * $90 can be a 4-of-5 candidate worth well over a thousand completed.
 */
/**
 * Value a LISTING as a real object, not as a bag of signer values.
 *
 * The first version summed each set member's standalone value plus the closure
 * premium and stopped there -- no object base, no format, no condition, no
 * auth tier, no diminishing returns, no ceiling. That made completed value a
 * function of the SET ALONE, so a one-sheet poster and a shooting script of the
 * same property scored identically, and a $95 trading card scored the same as a
 * poster. It also used a flat $320-per-signature completion cost with no
 * relation to what the planner actually charges.
 *
 * Both numbers now come from the same engine every other surface uses.
 */
function listingAsItem(listing: Listing, set: RecognizedSet, roster: readonly Signer[]): Item {
  const claimed = new Set(listing.claimedSigners.map((c) => c as string));
  const cells: SignatureCell[] = roster.map((sg) => ({
    signerId: sg.id,
    presence: claimed.has(sg.id as string) ? 'PRESENT_GOOD' : 'ABSENT',
    quality: claimed.has(sg.id as string) ? 7 : null,
    // A closet item's existing signatures are unauthenticated until triage.
    // Assuming otherwise would flatter every listing on the board.
    authTier: claimed.has(sg.id as string) ? 'UNAUTHENTICATED' : null,
    loaRef: null,
    note: claimed.has(sg.id as string) ? 'Claimed by the seller; untriaged.' : '',
  }));
  const base = LISTING_FORMAT_BASE[listing.format];
  return {
    id: ('itm_listing_' + (listing.id as string).slice(4)) as Item['id'],
    propertyId: listing.propertyId,
    title: listing.title,
    format: listing.format,
    objectCondition: listing.objectCondition,
    objectBaseCents: base,
    marketCeilingCents: base * 12,
    placement: 'BALANCED',
    personalised: false,
    cells,
    acquiredForCents: listing.askCents,
  };
}

/** Unsigned object base by format. Deliberately coarse, but format-aware --
 *  which is the whole point: the object is most of the value. */
const LISTING_FORMAT_BASE: Readonly<Record<Item['format'], Cents>> = {
  ONE_SHEET_POSTER: 24_000, MINI_POSTER: 8_000, PHOTO_8X10: 2_500,
  SCRIPT: 15_000, HELMET: 40_000, BALL: 12_000, JERSEY: 30_000,
  VINYL_SLEEVE: 6_000, TRADING_CARD: 3_000, CEL: 22_000,
};

export function buyBoxFor(listingId: ListingId): BuyBoxScore | null {
  const listing = world.listings.find((l) => l.id === listingId);
  if (!listing) return null;
  const property = propertyById(listing.propertyId);
  if (!property) return null;

  // The set the market actually quotes is the tightest recognised one, not
  // whichever set name sorts first alphabetically -- picking by name scored
  // every Ashfall listing against the seven-member Director's Cut rather than
  // the Hero Five the world itself calls the quoted set.
  const sets = sorted(
    world.sets.filter((x) => x.propertyId === property.id),
    chain(
      byNumber<RecognizedSet>((x) => x.members.length),
      byString<RecognizedSet>((x) => x.id as string),
    ),
  );
  const set = sets[0];
  if (!set) return null;

  const signers = rosterOf(property.id);
  const comps = compsForProperty(property.id);
  const claimed = new Set(listing.claimedSigners.map((c) => c as string));
  const missing = set.members.filter((m) => !claimed.has(m as string));

  const asListed = listingAsItem(listing, set, signers);
  const asIsValue = valueItem({ item: asListed, set, signers, comps }).valueCents;
  const completed = valueItem({
    item: completedTwin(asListed, set), set, signers, comps,
  }).valueCents;

  const impossible = missing.some((m) => {
    const sg = signerById(m);
    return sg ? sg.status === 'DECEASED' || sg.status === 'RETIRED' : false;
  });

  // Completion cost from the signers' own fee bands plus per-leg logistics,
  // rather than a flat per-signature constant unrelated to the planner.
  const completionCost = missing.reduce((sum, m) => {
    const sg = signerById(m);
    return sum + (sg ? sg.typicalFeeCents + LEG_OVERHEAD_CENTS : LEG_OVERHEAD_CENTS);
  }, 0);

  const mispricing = impossible
    ? asIsValue - listing.askCents
    : completed - listing.askCents - completionCost;

  const reasons: string[] = [];
  if (missing.length === 0) reasons.push('Set already complete as listed');
  else if (missing.length === 1) reasons.push('One signature short of a recognised set');
  else reasons.push(`${missing.length} short of ${set.name}`);
  if (listing.competingWatchers > 12) reasons.push('Heavy watcher interest');
  if (listing.objectCondition === 'POOR' || listing.objectCondition === 'GOOD') {
    reasons.push('Object condition caps the ceiling');
  }
  for (const m of missing) {
    const sg = signerById(m);
    if (sg && (sg.status === 'DECEASED' || sg.status === 'RETIRED')) {
      reasons.push(`${sg.name}'s window is closed — this set can never be finished`);
    }
  }
  if (impossible) {
    reasons.push('Priced against as-is value only; completion is not available');
  }

  const verdict = mispricing <= 0
    ? 'PASS'
    : mispricing > listing.askCents
      ? 'BUY_AT_ASK'
      : 'BID_UP_TO';

  return {
    simulated: true,
    listingId: listing.id as string,
    verdict,
    maxBidCents: verdict === 'PASS' ? null : listing.askCents + Math.max(0, Math.trunc(mispricing / 2)),
    askCents: listing.askCents,
    projectedCompletedCents: impossible ? asIsValue : completed,
    // Null when completion is impossible -- a row labelled "Impossible" must
    // not also display a completion cost, which the earlier version did while
    // still folding that cost into a positive mispricing number.
    completionCostCents: impossible ? null : completionCost,
    mispricingCents: mispricing,
    competitionRisk: listing.competingWatchers > 12 ? 'HIGH'
      : listing.competingWatchers > 5 ? 'MEDIUM' : 'LOW',
    reasonCodes: reasons.length > 0 ? reasons : ['No disqualifying signals'],
  };
}

/** Admission, transfer and handling attributable to one extra signing leg. */
const LEG_OVERHEAD_CENTS: Cents = 9_500;

export function allBuyBox(): readonly BuyBoxScore[] {
  const rows = world.listings
    .map((l) => buyBoxFor(l.id))
    .filter((r): r is BuyBoxScore => r !== null);
  return sorted(rows, chain(
    desc(byNumber<BuyBoxScore>((r) => r.mispricingCents)),
    byString<BuyBoxScore>((r) => r.listingId),
  ));
}

/* ------------------------------------------------------------- portfolio */

export interface PortfolioStats {
  readonly openCases: number;
  readonly closedCases: number;
  readonly failureCases: number;
  readonly capitalDeployedCents: Cents;
  readonly wipValueCents: Cents;
  /**
   * NET, and never "proceeds".
   *
   * Each closed case's `SETTLED` ledger amount is documented by the world
   * generator as the RESULT: after the channel's commission and after the
   * consignor split. It is therefore negative on a losing file, and this total
   * -- summed across a book with four of them -- is negative too. Proceeds are
   * gross and cannot be negative, so labelling this "realised proceeds, before
   * the consignor split" on a surface is wrong twice in one caption.
   *
   * The one ABANDONED case carries no `SETTLED` entry at all and contributes
   * exactly zero here rather than its written-off runner and admission costs.
   */
  readonly realisedProfitCents: Cents;
  readonly medianCycleDays: number;
  readonly permanentlyIncomplete: number;
}

export function portfolioStats(): PortfolioStats {
  let open = 0, closed = 0, failed = 0, capital = 0, wip = 0, realised = 0, incomplete = 0;
  const cycles: number[] = [];
  for (const row of caseSummaries()) {
    const outcome = row.kase.outcome;
    if (outcome === null) {
      open++;
      capital += row.item.acquiredForCents ?? 0;
      wip += row.valuation.valueCents;
    } else {
      closed++;
      if (outcome !== 'SOLD') failed++;
      const settled = row.kase.events.find((e) => e.kind === 'SETTLED');
      if (settled?.amountCents != null) realised += settled.amountCents;
      const last = row.kase.events[row.kase.events.length - 1];
      if (last) cycles.push(last.day - row.kase.openedOn);
    }
    if (row.completability.verdict === 'PERMANENTLY_INCOMPLETE'
      || row.completability.verdict === 'PERMANENTLY_IMPAIRED') incomplete++;
  }
  const sortedCycles = sorted(cycles, byNumber((n) => n));
  return {
    openCases: open, closedCases: closed, failureCases: failed,
    capitalDeployedCents: capital, wipValueCents: wip, realisedProfitCents: realised,
    medianCycleDays: sortedCycles.length > 0
      ? sortedCycles[Math.floor(sortedCycles.length / 2)] : 0,
    permanentlyIncomplete: incomplete,
  };
}

export { addDays };
