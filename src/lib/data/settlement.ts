/**
 * THE EXIT VIEW MODEL -- the settled waterfall, wired to real cases.
 *
 * `src/lib/engine/waterfall.ts` models the whole fee stack and reconciles to
 * the cent, and until this module existed nothing under `src/app/` imported a
 * line of it: the landing page advertised "leaves as a settled waterfall", the
 * methodology page described the stack in detail, and the EXIT stage had no
 * surface at all. This is the composition point that closes that gap, in the
 * same place and the same shape as `views.ts` -- a route never builds a
 * `SettleInput` itself.
 *
 * THE ONE NUMBER THIS MODULE EXISTS TO EXPOSE.
 *
 * A consignor is told "it sold for $3,180" and is then paid a number with no
 * visible relationship to it. The buyer's premium is the first and largest
 * reason: the buyer pays hammer PLUS premium, the premium is revenue to the
 * house, it is not commissionable, and it appears on no settlement statement.
 * `settle()` already strips it as the first line; this module's job is to make
 * sure the two numbers land on the same screen with every intervening line
 * between them.
 *
 * WHERE THE INPUTS COME FROM.
 *
 * Everything is read off data that already exists -- the case, its item, its
 * valuation and its append-only ledger. Nothing is invented per case:
 *
 *   costs    the ledger's own cash-out entries, mapped by event kind.
 *   split    `case.consignorSplitBps`, as authored.
 *   channel  a value band (see `exitChannelFor`). A room will not take a $200
 *            lot and a marketplace does not clear a $3,000 cel, so the band is
 *            the honest rule; guessing a house name out of a ledger summary
 *            string would be a parser pretending to be a domain model.
 *   gross    inverted out of the ledger's recorded SETTLED amount -- see below.
 *
 * WHY GROSS IS SOLVED FOR RATHER THAN READ.
 *
 * A `SETTLED` ledger entry records the NET result to the desk: after the
 * channel's commission, after expenses and after the consignor's split. It is
 * therefore the LAST line of the waterfall, not the first, and on a bad file it
 * is negative. Deriving gross realisation from it means running the stack
 * backwards, which `grossForRecordedNet` does by bisection: `toHouseCents` is
 * non-decreasing in gross, so the smallest gross that reaches the recorded net
 * is well defined and found in ~28 integer steps.
 *
 * Where the fee stack cannot reach the recorded number at all -- a total loss
 * carries a consignor indemnity, which is not a fee and which `settle()`
 * deliberately does not model -- gross clamps to zero and the shortfall is
 * reported as `reconciliationGapCents` rather than smuggled into a fee line.
 */

import { cents, roundHalfEven, type Cents } from '../core/money';
import type { EpochDay } from '../core/time';
import { byNumber, byString, chain, sorted } from '../core/order';
import type { CaseId } from '../core/ids';
import type {
  Case, CaseEventKind, CaseOutcome, Item, Property, RecognizedSet,
} from '../domain/types';
import type { Settlement, Valuation, WaterfallLine } from '../domain/results';
import {
  expectedGrossCents, settle, type SettleCostInput, type SettleInput,
} from '../engine/waterfall';
import { caseSummaries, type CaseSummary } from './views';

/* ---------------------------------------------------------------- channel */

/**
 * Above this valuation the item goes to the room.
 *
 * Calibrated against the book it actually has to sort, whose closed files
 * value between roughly $400 and $1,400: a threshold set by intuition rather
 * than by the data put every file on one channel and made the buyer's premium
 * -- the one number this surface exists to show -- invisible on all of them.
 */
const AUCTION_FLOOR_CENTS: Cents = cents(1_000);
/** Below the auction floor but above this, private treaty. Below it, listed. */
const DIRECT_SALE_FLOOR_CENTS: Cents = cents(500);

/**
 * Which channel a closed file exited through, by value band.
 *
 * Stated as a rule rather than stored per case on purpose: it is the same rule
 * the buy-box would apply on the way in, and a reader can check it against the
 * valuation shown two rows away.
 */
export function exitChannelFor(valueCents: Cents): Settlement['channel'] {
  if (valueCents >= AUCTION_FLOOR_CENTS) return 'AUCTION';
  if (valueCents >= DIRECT_SALE_FLOOR_CENTS) return 'DIRECT_SALE';
  return 'MARKETPLACE';
}

export const CHANNEL_LABEL: Readonly<Record<Settlement['channel'], string>> = {
  AUCTION: 'Auction room',
  DIRECT_SALE: 'Private treaty',
  MARKETPLACE: 'Marketplace listing',
};

/* ------------------------------------------------------------------ costs */

/** Fees paid for signatures: the underwritten fee estimate and what was paid. */
const SIGNING_KINDS: ReadonlySet<CaseEventKind> = new Set<CaseEventKind>([
  'UNDERWRITTEN', 'SIGNATURE_OBTAINED',
]);
/** Day rates and custody handling. */
const RUNNER_KINDS: ReadonlySet<CaseEventKind> = new Set<CaseEventKind>([
  'LEG_DISPATCHED', 'CUSTODY_TRANSFER', 'ITEM_RECOVERED',
]);
/** Table and entry fees, where the ledger booked them separately. */
const ADMISSION_KINDS: ReadonlySet<CaseEventKind> = new Set<CaseEventKind>([
  'PLAN_SELECTED', 'EVENT_CANCELLED',
]);

/**
 * Each dispatch is TWO shipping legs.
 *
 * An item that goes out to a signing has to come back, and the single most
 * common amateur budgeting error in this market is counting only the outbound.
 * `settle()` says so in its own line detail; this is the assumption that makes
 * the line true.
 */
const LEGS_PER_DISPATCH = 2;

function ledgerCosts(kase: Case, item: Item, insuredValueCents: Cents): SettleCostInput {
  let signing = 0;
  let runner = 0;
  let admissions = 0;
  let authentication = 0;
  let legs = 0;

  for (const event of kase.events) {
    if (event.kind === 'LEG_DISPATCHED') legs += LEGS_PER_DISPATCH;
    const amount = event.amountCents;
    // Positive is money OUT of the desk. A negative entry is a result, not a
    // cost, and double-counting it here would charge the loss twice.
    if (amount === null || amount <= 0) continue;
    if (SIGNING_KINDS.has(event.kind)) signing += amount;
    else if (RUNNER_KINDS.has(event.kind)) runner += amount;
    else if (ADMISSION_KINDS.has(event.kind)) admissions += amount;
    else if (event.kind === 'AUTHENTICATED') authentication += amount;
  }

  // Authentication is priced per SIGNATURE, not per item -- a five-name poster
  // is five submissions -- so the ledger's total is spread back over the cells
  // that were actually submitted.
  const submitted =
    authentication > 0 ? item.cells.filter((cell) => cell.presence !== 'ABSENT').length : 0;

  return {
    acquisitionCents: item.acquiredForCents ?? 0,
    signingFeesCents: signing,
    admissionsCents: admissions,
    runnerCents: runner,
    shippingLegs: legs,
    insuredValueCents,
    authenticatedSignatureCount: submitted,
    authenticationPerSignatureCents:
      submitted > 0 ? roundHalfEven(authentication / submitted) : 0,
  };
}

/* -------------------------------------------------- inverting the stack */

type SettleBase = Omit<SettleInput, 'grossRealisationCents'>;

/** No simulated lot in this book clears six figures; the bisection needs a cap. */
const MAX_GROSS_CENTS: Cents = cents(250_000);

function houseAt(base: SettleBase, grossRealisationCents: Cents): Cents {
  return settle({ ...base, grossRealisationCents }).toHouseCents;
}

/**
 * The smallest gross realisation whose waterfall pays the desk at least the
 * recorded net. `toHouseCents` is non-decreasing in gross -- every marginal
 * fee rate in the stack is well under 100% -- so a plain integer bisection is
 * exact to the cent wherever a solution exists in range.
 */
function grossForRecordedNet(base: SettleBase, targetCents: Cents): Cents {
  if (houseAt(base, 0) >= targetCents) return 0;
  if (houseAt(base, MAX_GROSS_CENTS) < targetCents) return MAX_GROSS_CENTS;
  let lo = 0;
  let hi = MAX_GROSS_CENTS;
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (houseAt(base, mid) >= targetCents) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/* ------------------------------------------------------------------- view */

/** How the gross realisation on this file was arrived at. */
export type GrossBasis =
  /** Inverted out of the ledger's recorded SETTLED amount. */
  | 'LEDGER'
  /** No SETTLED entry exists; priced off the valuation and this channel. */
  | 'VALUATION';

const NO_SALE_OUTCOMES: ReadonlySet<CaseOutcome> = new Set<CaseOutcome>([
  'ABANDONED', 'LOST_IN_TRANSIT', 'WRITTEN_OFF',
]);

export interface SettlementView {
  readonly kase: Case;
  readonly item: Item;
  readonly property: Property;
  readonly set: RecognizedSet;
  readonly valuation: Valuation;
  readonly outcome: CaseOutcome;
  readonly channel: Settlement['channel'];
  readonly input: SettleInput;
  readonly settlement: Settlement;
  /** gross less hammer. Money the buyer paid that never reaches the consignor. */
  readonly buyersPremiumCents: Cents;
  /** gross less net proceeds: everything the channel took. */
  readonly channelFeesCents: Cents;
  /** True where the object never sold at all -- abandoned, lost, written off. */
  readonly noSale: boolean;
  readonly grossBasis: GrossBasis;
  /** The ledger's own SETTLED amount, net to the desk. Null when none exists. */
  readonly recordedNetCents: Cents | null;
  /** Modelled net to house less the recorded net. Zero where the stack reaches it. */
  readonly reconciliationGapCents: Cents;
  readonly settledOn: EpochDay | null;
}

function viewFor(row: CaseSummary): SettlementView | null {
  const { kase, item, property, set, valuation } = row;
  const outcome = kase.outcome;
  if (outcome === null) return null;

  const channel = exitChannelFor(valuation.valueCents);
  const base: SettleBase = {
    caseId: kase.id,
    channel,
    consignorSplitBps: kase.consignorSplitBps,
    costs: ledgerCosts(kase, item, valuation.valueCents),
  };

  // Last SETTLED wins: the ledger is append-only and a correction appends.
  let settledEvent: Case['events'][number] | null = null;
  for (const event of kase.events) if (event.kind === 'SETTLED') settledEvent = event;

  const recordedNetCents = settledEvent?.amountCents ?? null;
  const grossRealisationCents =
    recordedNetCents === null
      ? expectedGrossCents(channel, valuation.valueCents)
      : grossForRecordedNet(base, recordedNetCents);

  const input: SettleInput = { ...base, grossRealisationCents };
  const settlement = settle(input);

  return {
    kase, item, property, set, valuation, outcome, channel, input, settlement,
    buyersPremiumCents: settlement.grossRealisationCents - settlement.hammerCents,
    channelFeesCents: settlement.grossRealisationCents - settlement.netProceedsCents,
    noSale: NO_SALE_OUTCOMES.has(outcome),
    grossBasis: recordedNetCents === null ? 'VALUATION' : 'LEDGER',
    recordedNetCents,
    reconciliationGapCents:
      recordedNetCents === null ? 0 : settlement.toHouseCents - recordedNetCents,
    settledOn: settledEvent?.day ?? null,
  };
}

/**
 * Every closed file, worst result first.
 *
 * The losing cases lead deliberately. A settlement index sorted by proceeds is
 * a brochure; the four files that lost money are the ones that say what the fee
 * stack actually does.
 */
export function closedSettlements(): readonly SettlementView[] {
  const rows: SettlementView[] = [];
  for (const summary of caseSummaries()) {
    const view = viewFor(summary);
    if (view !== null) rows.push(view);
  }
  return sorted(rows, chain(
    byNumber<SettlementView>((r) => r.settlement.netProfitCents),
    byString<SettlementView>((r) => r.kase.id as string),
  ));
}

export function settlementFor(id: CaseId): SettlementView | null {
  for (const summary of caseSummaries()) {
    if (summary.kase.id !== id) continue;
    return viewFor(summary);
  }
  return null;
}

/* -------------------------------------------------------------- the table */

/**
 * What a waterfall row IS, which the raw `WaterfallLine` does not say.
 *
 * `kind: 'NET'` covers two structurally different things: running subtotals
 * (net proceeds, net profit) whose amount EQUALS the balance at that point, and
 * the two distribution lines that pay the balance away. Adding all of them into
 * a running total -- the obvious implementation -- double-counts every subtotal
 * and lands the statement at roughly twice the gross.
 *
 * `settle()` always emits the split as the final two lines, so the distinction
 * is positional and exact rather than a match on a label string.
 */
export type WaterfallRole = 'GROSS' | 'DEDUCTION' | 'SUBTOTAL' | 'DISTRIBUTION';

export interface WaterfallRow {
  readonly key: string;
  readonly line: WaterfallLine;
  readonly role: WaterfallRole;
  /** Balance after this line. Ends at exactly zero -- that is the identity. */
  readonly runningCents: Cents;
}

export function waterfallRows(settlement: Settlement): readonly WaterfallRow[] {
  const lines = settlement.lines;
  const firstDistribution = lines.length - 2;
  const rows: WaterfallRow[] = [];
  let running = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    let role: WaterfallRole;
    if (line.kind === 'GROSS') {
      role = 'GROSS';
      running += line.amountCents;
    } else if (line.kind === 'FEE' || line.kind === 'COST') {
      role = 'DEDUCTION';
      running += line.amountCents;
    } else if (i >= firstDistribution) {
      role = 'DISTRIBUTION';
      running -= line.amountCents;
    } else {
      role = 'SUBTOTAL';
      // A subtotal restates the balance; it does not move it.
    }
    rows.push({ key: `${i}-${line.label}`, line, role, runningCents: running });
  }

  return rows;
}

/**
 * The residual after the last line. Structurally zero: `toHouse` is computed as
 * the residual after the consignor's share, so no rounding cent can be created
 * or destroyed by the split. Rendered rather than asserted, because a statement
 * that claims to reconcile and does not show it is asking to be believed.
 */
export function residualCents(settlement: Settlement): Cents {
  const rows = waterfallRows(settlement);
  const last = rows[rows.length - 1];
  return last === undefined ? 0 : last.runningCents;
}

/* ------------------------------------------------------------- aggregates */

export interface SettlementTotals {
  readonly caseCount: number;
  readonly lossCount: number;
  readonly grossRealisationCents: Cents;
  readonly buyersPremiumCents: Cents;
  readonly channelFeesCents: Cents;
  readonly totalCostsCents: Cents;
  readonly netProfitCents: Cents;
  readonly toConsignorCents: Cents;
  readonly toHouseCents: Cents;
  readonly metGateCount: number;
}

export function settlementTotals(rows: readonly SettlementView[]): SettlementTotals {
  let gross = 0, premium = 0, fees = 0, costs = 0, profit = 0;
  let consignor = 0, house = 0, losses = 0, gate = 0;
  for (const row of rows) {
    gross += row.settlement.grossRealisationCents;
    premium += row.buyersPremiumCents;
    fees += row.channelFeesCents;
    costs += row.settlement.totalCostsCents;
    profit += row.settlement.netProfitCents;
    consignor += row.settlement.toConsignorCents;
    house += row.settlement.toHouseCents;
    if (row.settlement.netProfitCents < 0) losses += 1;
    if (row.settlement.meetsMinimumUplift) gate += 1;
  }
  return {
    caseCount: rows.length,
    lossCount: losses,
    grossRealisationCents: gross,
    buyersPremiumCents: premium,
    channelFeesCents: fees,
    totalCostsCents: costs,
    netProfitCents: profit,
    toConsignorCents: consignor,
    toHouseCents: house,
    metGateCount: gate,
  };
}
