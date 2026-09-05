/**
 * THE FEE WATERFALL.
 *
 * This is where amateurs actually lose money, so the stack is modelled in full
 * and nothing is netted off quietly.
 *
 * TWO NUMBERS, NOT ONE, AND THE TRADE NAMES THEM PRECISELY.
 *
 *   grossRealisationCents -- every cent the buyer parts with: the invoice total.
 *   hammerCents           -- the HAMMER: the winning bid, excluding the premium.
 *
 * In this trade "hammer price" always excludes the buyer's premium. The buyer
 * pays hammer + premium; the seller's commission is charged on the hammer; the
 * premium is revenue to the house and never touches the consignor. Collapsing
 * the two into one field named `hammerCents` -- which an earlier draft did --
 * is a domain error a knowledgeable viewer spots immediately, and it hides the
 * one wedge this screen exists to expose.
 *
 * So the input is the buyer's total, the premium is stripped as the first line,
 * and BOTH numbers land on the payload. Their difference is exactly the wedge.
 *
 * RECONCILIATION IS EXACT, to the cent:
 *
 *     grossRealisationCents = channel fees + expenses + toConsignor + toHouse
 *
 * which is enforced structurally rather than by arithmetic luck: `toHouse` is
 * computed as the RESIDUAL after the consignor's share, so a rounding cent can
 * never be created or destroyed by the split.
 *
 * Expenses come off the top BEFORE the split. Splitting the gross and then
 * charging expenses to the consignor is the single most common way a
 * consignment agreement is misread, and it produces a materially different
 * number on every case with real costs in it.
 */

import { applyBps, cents, formatCents, roundHalfEven, type Cents } from '../core/money';
import type { CaseId } from '../core/ids';
import type { Settlement, WaterfallLine } from '../domain/results';

/* ------------------------------------------------------------- fee stacks */

interface CommissionBand {
  /** Upper bound of this band, in gross cents. */
  readonly upToCents: Cents;
  readonly bps: number;
}

export interface ChannelProfile {
  readonly channel: Settlement['channel'];
  /**
   * Buyer's premium as bps OF THE HAMMER (not of the invoice). Given the gross
   * invoice, the hammer is recovered exactly and the premium is the remainder.
   */
  readonly buyersPremiumBps: number;
  /** Sliding, applied marginally. Small consignments pay the highest rate. */
  readonly commissionBands: readonly CommissionBand[];
  readonly lottingCents: Cents;
  readonly photographyCents: Cents;
  /** Card/escrow/settlement processing, on the gross. */
  readonly paymentProcessingBps: number;
  readonly paymentFixedCents: Cents;
  /** Sale-side insurance and loss recovery levy, on the gross. */
  readonly saleInsuranceBps: number;
  readonly settlementDays: number;
  /**
   * Expected share of appraised value this channel realises. Not a fee -- a
   * characteristic. An auction that clears at 100% of appraisal after a 20%
   * premium is not the same deal as a marketplace that clears at 76% with no
   * premium, and the fee stack alone will not tell you which is better.
   */
  readonly realisationBps: number;
}

/** Sentinel top band. Not Infinity: no float in a compared path. */
const UNBOUNDED: Cents = Number.MAX_SAFE_INTEGER;

const AUCTION: ChannelProfile = {
  channel: 'AUCTION',
  buyersPremiumBps: 2000,
  commissionBands: [
    { upToCents: cents(2_000), bps: 2500 },
    { upToCents: cents(10_000), bps: 1800 },
    { upToCents: cents(50_000), bps: 1200 },
    { upToCents: UNBOUNDED, bps: 800 },
  ],
  lottingCents: cents(45),
  photographyCents: cents(65),
  paymentProcessingBps: 0,
  paymentFixedCents: 0,
  saleInsuranceBps: 150,
  settlementDays: 35,
  realisationBps: 10000,
};

const DIRECT_SALE: ChannelProfile = {
  channel: 'DIRECT_SALE',
  buyersPremiumBps: 0,
  commissionBands: [
    { upToCents: cents(2_000), bps: 2000 },
    { upToCents: cents(10_000), bps: 1500 },
    { upToCents: cents(50_000), bps: 1000 },
    { upToCents: UNBOUNDED, bps: 700 },
  ],
  lottingCents: 0,
  photographyCents: cents(35),
  paymentProcessingBps: 90,
  paymentFixedCents: cents(25),
  saleInsuranceBps: 0,
  settlementDays: 7,
  // No competitive tension: a private treaty clears below what a room does.
  realisationBps: 8800,
};

const MARKETPLACE: ChannelProfile = {
  channel: 'MARKETPLACE',
  buyersPremiumBps: 0,
  commissionBands: [
    { upToCents: cents(5_000), bps: 1300 },
    { upToCents: UNBOUNDED, bps: 250 },
  ],
  lottingCents: 0,
  photographyCents: 0,
  paymentProcessingBps: 320,
  paymentFixedCents: 30,
  saleInsuranceBps: 0,
  settlementDays: 14,
  // Thin bidding above the mid-market: high-value lots do badly here.
  realisationBps: 7600,
};

export function channelProfile(channel: Settlement['channel']): ChannelProfile {
  switch (channel) {
    case 'AUCTION':
      return AUCTION;
    case 'DIRECT_SALE':
      return DIRECT_SALE;
    case 'MARKETPLACE':
      return MARKETPLACE;
  }
}

/** What this channel is expected to realise on an appraised value. */
export function expectedGrossCents(
  channel: Settlement['channel'],
  appraisedValueCents: Cents,
): Cents {
  const p = channelProfile(channel);
  // The premium sits on top of the hammer, so the buyer's total outlay -- the
  // gross realisation, which is what this function returns -- includes it.
  const hammer = applyBps(appraisedValueCents, p.realisationBps);
  return hammer + applyBps(hammer, p.buyersPremiumBps);
}

/**
 * Marginal sliding commission. Each band is rounded on its own slice, once.
 * Applying one blended rate to the whole amount instead would make the schedule
 * discontinuous at each boundary -- a consignment one cent over a band edge
 * would pay less in total than one a cent under it.
 */
function slidingCommission(amount: Cents, bands: readonly CommissionBand[]): Cents {
  let total = 0;
  let lower = 0;
  for (const band of bands) {
    if (amount <= lower) break;
    const upper = amount < band.upToCents ? amount : band.upToCents;
    total += applyBps(upper - lower, band.bps);
    lower = band.upToCents;
  }
  return total;
}

/* ------------------------------------------------------------------ input */

/** Everything spent to get the object to the point of sale. Off the top. */
export interface SettleCostInput {
  /** What the item cost to buy in. Null/0 for consigned-in stock. */
  readonly acquisitionCents?: Cents;
  /** Signer fees and format surcharges actually paid. */
  readonly signingFeesCents?: Cents;
  /** Convention admissions and table fees. */
  readonly admissionsCents?: Cents;
  /** Runner day rates for the whole engagement. */
  readonly runnerCents?: Cents;
  /** Shipping legs. Both directions -- an item that goes out must come back. */
  readonly shippingLegs?: number;
  readonly shippingPerLegCents?: Cents;
  /** Declared value the transit cover was written against. */
  readonly insuredValueCents?: Cents;
  /** Cells submitted for third-party authentication. */
  readonly authenticatedSignatureCount?: number;
  readonly authenticationPerSignatureCents?: Cents;
}

export interface SettleInput {
  readonly caseId: CaseId;
  readonly channel: Settlement['channel'];
  /**
   * Every cent the buyer parts with: the invoice total, premium included.
   * NOT the hammer -- `settle` derives the hammer from this. See the module note.
   */
  readonly grossRealisationCents: Cents;
  readonly consignorSplitBps: number;
  /** The gate: below this the case was not worth running. */
  readonly minimumUpliftCents?: Cents;
  readonly costs?: SettleCostInput;
}

const DEFAULT_SHIPPING_PER_LEG = cents(34);
const DEFAULT_AUTH_PER_SIGNATURE = cents(28);
/** Transit cover, per leg, on the declared value. */
const TRANSIT_INSURANCE_BPS_PER_LEG = 60;
const DEFAULT_MINIMUM_UPLIFT = cents(250);

/* ----------------------------------------------------------------- settle */

export function settle(input: SettleInput): Settlement {
  const profile = channelProfile(input.channel);
  const gross = input.grossRealisationCents;
  const costs = input.costs ?? {};

  const lines: WaterfallLine[] = [];

  lines.push({
    label: 'Gross realisation',
    detail:
      profile.buyersPremiumBps > 0
        ? 'the buyer\'s invoice total: hammer plus buyer\'s premium'
        : 'the buyer\'s payment in full; this channel has no buyer\'s premium, so it is also the hammer',
    amountCents: gross,
    kind: 'GROSS',
  });

  /* --- 1. the buyer's premium wedge ------------------------------------- */

  // Recovered exactly from the invoice: hammer = gross / (1 + bp). The premium
  // is then the remainder, so no cent is lost to two independent roundings.
  const hammerNet =
    profile.buyersPremiumBps === 0
      ? gross
      : roundHalfEven((gross * 10000) / (10000 + profile.buyersPremiumBps));
  const buyersPremium = gross - hammerNet;

  let feesTotal = 0;
  const chargeFee = (label: string, detail: string, amount: Cents): void => {
    if (amount === 0) return;
    feesTotal += amount;
    lines.push({ label, detail, amountCents: -amount, kind: 'FEE' });
  };

  chargeFee(
    'Buyer\'s premium wedge',
    `${profile.buyersPremiumBps / 100}% on top of the ${formatCents(hammerNet)} hammer, paid by the buyer to ` +
      'the house. THIS MONEY NEVER BELONGS TO THE CONSIGNOR: it is not part of the hammer, it is not ' +
      'commissionable, and it appears on no settlement statement. It is shown here because it is the ' +
      'single largest gap between what the buyer paid and what the consignor receives.',
    buyersPremium,
  );

  /* --- 2. sliding seller's commission ----------------------------------- */

  const commission = slidingCommission(hammerNet, profile.commissionBands);
  chargeFee(
    'Seller\'s commission',
    `sliding on the ${formatCents(hammerNet)} hammer; effective ${effectiveBps(commission, hammerNet) / 100}%. ` +
      'Small consignments pay the highest rate -- the schedule is marginal, so there is no cliff at a band edge.',
    commission,
  );

  /* --- 3. the small print ----------------------------------------------- */

  chargeFee('Lotting fee', 'cataloguing and lot entry, charged per lot regardless of result', profile.lottingCents);
  chargeFee('Photography', 'condition and signature detail images required for the listing', profile.photographyCents);
  chargeFee(
    'Payment processing',
    `${profile.paymentProcessingBps / 100}% of gross plus ${formatCents(profile.paymentFixedCents)} fixed`,
    profile.paymentProcessingBps === 0 && profile.paymentFixedCents === 0
      ? 0
      : applyBps(gross, profile.paymentProcessingBps) + profile.paymentFixedCents,
  );
  chargeFee(
    'Sale insurance',
    'the house\'s levy for cover between delivery and settlement',
    applyBps(gross, profile.saleInsuranceBps),
  );

  const netProceedsCents = gross - feesTotal;
  lines.push({
    label: 'Net proceeds after channel fees',
    detail: `settles ${profile.settlementDays} days after the sale`,
    amountCents: netProceedsCents,
    kind: 'NET',
  });

  /* --- 4. expenses, off the top, BEFORE any split ----------------------- */

  let costsTotal = 0;
  const chargeCost = (label: string, detail: string, amount: Cents): void => {
    if (amount === 0) return;
    costsTotal += amount;
    lines.push({ label, detail, amountCents: -amount, kind: 'COST' });
  };

  chargeCost('Acquisition', 'what the object cost to buy in', costs.acquisitionCents ?? 0);
  chargeCost('Signing fees', 'signer fees and format surcharges actually paid', costs.signingFeesCents ?? 0);
  chargeCost('Admissions', 'convention entry and table fees', costs.admissionsCents ?? 0);
  chargeCost('Runner costs', 'day rates for the custody chain', costs.runnerCents ?? 0);

  const legs = costs.shippingLegs ?? 0;
  const perLeg = costs.shippingPerLegCents ?? DEFAULT_SHIPPING_PER_LEG;
  chargeCost(
    'Shipping',
    `${legs} leg(s) at ${formatCents(perLeg)}. Both directions: an item that goes out to a signing has to come back, ` +
      'and half the amateur budgets in this market count only the outbound.',
    legs * perLeg,
  );

  const insured = costs.insuredValueCents ?? 0;
  chargeCost(
    'Transit insurance',
    `${TRANSIT_INSURANCE_BPS_PER_LEG / 100}% of the ${formatCents(insured)} declared value per leg, ${legs} leg(s)`,
    legs > 0 && insured > 0 ? applyBps(insured, TRANSIT_INSURANCE_BPS_PER_LEG * legs) : 0,
  );

  const authCount = costs.authenticatedSignatureCount ?? 0;
  const authPer = costs.authenticationPerSignatureCents ?? DEFAULT_AUTH_PER_SIGNATURE;
  chargeCost(
    'Authentication',
    `${authCount} cell(s) at ${formatCents(authPer)}. Priced per SIGNATURE, not per item -- a five-name poster is ` +
      'five submissions.',
    authCount * authPer,
  );

  const netProfitCents = netProceedsCents - costsTotal;
  lines.push({
    label: 'Net profit before split',
    detail: 'expenses come off the top; the split applies to what is left, not to the gross',
    amountCents: netProfitCents,
    kind: 'NET',
  });

  /* --- 5. the split ----------------------------------------------------- */

  const toConsignorCents = applyBps(netProfitCents, input.consignorSplitBps);
  // Residual, deliberately. Computing both sides independently leaves a stray
  // cent on roughly half of all splits, and a waterfall that is off by a cent
  // is a waterfall nobody trusts with the other numbers either.
  const toHouseCents = netProfitCents - toConsignorCents;

  lines.push({
    label: 'To consignor',
    detail: `${input.consignorSplitBps / 100}% of net profit`,
    amountCents: toConsignorCents,
    kind: 'NET',
  });
  lines.push({
    label: 'To house',
    detail: 'the residual, so the statement reconciles to the cent',
    amountCents: toHouseCents,
    kind: 'NET',
  });

  const minimumUplift = input.minimumUpliftCents ?? DEFAULT_MINIMUM_UPLIFT;

  return {
    simulated: true,
    caseId: input.caseId,
    channel: input.channel,
    grossRealisationCents: gross,
    // The true hammer: gross less the premium wedge. Equal to gross on the
    // channels that have no premium.
    hammerCents: hammerNet,
    lines,
    netProceedsCents,
    totalCostsCents: costsTotal,
    netProfitCents,
    toConsignorCents,
    toHouseCents,
    meetsMinimumUplift: netProfitCents >= minimumUplift,
  };
}

/** Integer bps, for display only. Zero base returns zero rather than NaN. */
function effectiveBps(part: Cents, whole: Cents): number {
  return whole === 0 ? 0 : Math.trunc((part * 10000) / whole);
}
