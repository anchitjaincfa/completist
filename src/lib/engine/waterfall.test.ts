/**
 * Waterfall tests.
 *
 * The load-bearing one is the reconciliation: every channel, every cost shape,
 * to the cent. A settlement statement that is off by a cent is a settlement
 * statement nobody believes the rest of.
 */

import { describe, expect, it } from 'vitest';
import { applyBps, cents, type Cents } from '../core/money';
import { caseId } from '../core/ids';
import type { Settlement } from '../domain/results';
import { channelProfile, expectedGrossCents, settle, type SettleInput } from './waterfall';

const CASE = caseId('nightfall01');

const CHANNELS: readonly Settlement['channel'][] = ['AUCTION', 'DIRECT_SALE', 'MARKETPLACE'];

function input(overrides: Partial<SettleInput> = {}): SettleInput {
  return {
    caseId: CASE,
    channel: 'AUCTION',
    grossRealisationCents: cents(12_000),
    consignorSplitBps: 7000,
    costs: {
      acquisitionCents: cents(1_450),
      signingFeesCents: cents(980),
      admissionsCents: cents(215),
      runnerCents: cents(640),
      shippingLegs: 4,
      insuredValueCents: cents(6_500),
      authenticatedSignatureCount: 5,
    },
    ...overrides,
  };
}

const sumOf = (s: Settlement, kind: Settlement['lines'][number]['kind']): Cents =>
  s.lines.filter((l) => l.kind === kind).reduce((a, l) => a + l.amountCents, 0);

describe('settle', () => {
  it('is deterministic: the same input produces a deep-equal output twice', () => {
    const i = input();
    expect(settle(i)).toEqual(settle(i));
  });

  for (const channel of CHANNELS) {
    describe(channel, () => {
      const s = settle(input({ channel }));

      it('reconciles fees, costs and both sides of the split to the gross, exactly', () => {
        // FEE and COST lines are negative movements; NET lines are subtotals and
        // are deliberately excluded -- adding them would double-count.
        const fees = sumOf(s, 'FEE');
        const costs = sumOf(s, 'COST');
        expect(
          s.grossRealisationCents + fees + costs - s.toConsignorCents - s.toHouseCents,
        ).toBe(0);
      });

      it('reports the hammer excluding the premium, and never above the gross', () => {
        expect(s.hammerCents).toBeLessThanOrEqual(s.grossRealisationCents);
      });

      it('agrees with its own summary fields', () => {
        expect(s.netProceedsCents).toBe(s.grossRealisationCents + sumOf(s, 'FEE'));
        expect(s.totalCostsCents).toBe(-sumOf(s, 'COST'));
        expect(s.netProfitCents).toBe(s.netProceedsCents - s.totalCostsCents);
        expect(s.toConsignorCents + s.toHouseCents).toBe(s.netProfitCents);
      });

      it('emits only integer cents', () => {
        for (const line of s.lines) expect(Number.isInteger(line.amountCents)).toBe(true);
        expect(Number.isInteger(s.toConsignorCents)).toBe(true);
        expect(Number.isInteger(s.toHouseCents)).toBe(true);
      });

      it('takes expenses off the top, before the split', () => {
        // If expenses were charged after the split, the consignor's share would
        // be a fixed fraction of net PROCEEDS rather than of net PROFIT.
        expect(s.toConsignorCents).toBe(applyBps(s.netProfitCents, 7000));
        expect(s.toConsignorCents).toBeLessThan(applyBps(s.netProceedsCents, 7000));
      });
    });
  }

  describe("buyer's premium wedge", () => {
    it('is exactly the gap between the gross realisation and the hammer', () => {
      const s = settle(input({ channel: 'AUCTION' }));
      const line = s.lines.find((l) => l.label === "Buyer's premium wedge");
      expect(line).toBeDefined();

      const premium = line ? -line.amountCents : 0;
      // The whole point of carrying both numbers: their difference IS the wedge.
      expect(s.grossRealisationCents - s.hammerCents).toBe(premium);
    });

    it('recovers the hammer exactly from the buyer\'s invoice', () => {
      const s = settle(input({ channel: 'AUCTION' }));
      const premium = s.grossRealisationCents - s.hammerCents;
      const bps = channelProfile('AUCTION').buyersPremiumBps;
      // The premium is a percentage OF THE HAMMER, not of the invoice. Recovered
      // by division, so the two sides agree to within a single rounding cent.
      expect(Math.abs(premium - applyBps(s.hammerCents, bps))).toBeLessThanOrEqual(1);
      // Roughly a sixth of the buyer's cheque never reaches the consignor.
      expect(premium).toBeGreaterThan(applyBps(s.grossRealisationCents, 1600));
    });

    it('is not charged on channels that do not have one, where hammer equals gross', () => {
      for (const channel of ['DIRECT_SALE', 'MARKETPLACE'] as const) {
        const s = settle(input({ channel }));
        expect(s.lines.find((l) => l.label === "Buyer's premium wedge")).toBeUndefined();
        expect(s.hammerCents).toBe(s.grossRealisationCents);
      }
    });

    it('costs the consignor real money relative to the same gross with no premium', () => {
      const auction = settle(input({ channel: 'AUCTION' }));
      const direct = settle(input({ channel: 'DIRECT_SALE' }));
      expect(auction.toConsignorCents).toBeLessThan(direct.toConsignorCents);
    });
  });

  describe("sliding seller's commission", () => {
    const rateOn = (grossRealisationCents: Cents): number => {
      const s = settle(input({ channel: 'DIRECT_SALE', grossRealisationCents, costs: {} }));
      const line = s.lines.find((l) => l.label === "Seller's commission");
      const commission = line ? -line.amountCents : 0;
      // DIRECT_SALE has no premium, so gross and hammer coincide here.
      return Math.trunc((commission * 10000) / s.hammerCents);
    };

    it('charges small consignments the highest effective rate', () => {
      expect(rateOn(cents(1_500))).toBeGreaterThan(rateOn(cents(8_000)));
      expect(rateOn(cents(8_000))).toBeGreaterThan(rateOn(cents(40_000)));
    });

    it('has no cliff at a band edge', () => {
      // Marginal bands, so one cent more gross can never mean less commission.
      const s1 = settle(
        input({ channel: 'DIRECT_SALE', grossRealisationCents: cents(2_000), costs: {} }),
      );
      const s2 = settle(input({
        channel: 'DIRECT_SALE',
        grossRealisationCents: cents(2_000) + 1,
        costs: {},
      }));
      expect(s2.netProceedsCents).toBeGreaterThanOrEqual(s1.netProceedsCents);
    });
  });

  describe('cost stack', () => {
    it('charges shipping in both directions and authentication per signature', () => {
      const s = settle(input());
      const shipping = s.lines.find((l) => l.label === 'Shipping');
      const auth = s.lines.find((l) => l.label === 'Authentication');
      expect(shipping).toBeDefined();
      expect(auth).toBeDefined();
      // 4 legs, not 2: out and back for each of two dispatches.
      expect(shipping ? -shipping.amountCents : 0).toBe(4 * cents(34));
      expect(auth ? -auth.amountCents : 0).toBe(5 * cents(28));
    });

    it('omits lines for costs that were not incurred', () => {
      const s = settle(input({ costs: {} }));
      expect(s.lines.some((l) => l.kind === 'COST')).toBe(false);
      expect(s.totalCostsCents).toBe(0);
    });
  });

  describe('meetsMinimumUplift', () => {
    it('passes on a healthy sale', () => {
      expect(settle(input()).meetsMinimumUplift).toBe(true);
    });

    it('fails when the fee stack and the costs eat the sale', () => {
      const s = settle(
        input({
          channel: 'MARKETPLACE',
          grossRealisationCents: cents(900),
          costs: { acquisitionCents: cents(700), signingFeesCents: cents(300), shippingLegs: 2 },
        }),
      );
      expect(s.netProfitCents).toBeLessThan(0);
      expect(s.meetsMinimumUplift).toBe(false);
      // And the reconciliation still holds when everyone loses money.
      expect(
        s.grossRealisationCents + sumOf(s, 'FEE') + sumOf(s, 'COST') - s.toConsignorCents - s.toHouseCents,
      ).toBe(0);
    });
  });

  describe('channel realisation', () => {
    it('differs by channel on the same appraised value', () => {
      const appraised = cents(10_000);
      const auction = expectedGrossCents('AUCTION', appraised);
      const direct = expectedGrossCents('DIRECT_SALE', appraised);
      const marketplace = expectedGrossCents('MARKETPLACE', appraised);

      // The auction gross is the largest number on the page and the smallest
      // cheque -- the premium sits inside it.
      expect(auction).toBeGreaterThan(direct);
      expect(direct).toBeGreaterThan(marketplace);
    });
  });
});
