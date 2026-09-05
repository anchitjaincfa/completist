import type { Metadata } from 'next';
import Link from 'next/link';

import type { CaseOutcome } from '@/lib/domain/types';
import {
  CHANNEL_LABEL,
  closedSettlements,
  settlementTotals,
  type SettlementView,
} from '@/lib/data/settlement';
import { DateShort, Money, MoneyShort, SimBadge } from '@/lib/ui/format';
import { Badge, StatTile, type BadgeVariant } from '@/lib/ui/primitives';
import { Callout, DirectoryPage, routeHref, type DirectoryColumn } from '@/lib/ui/directory';

export const metadata: Metadata = {
  title: 'Settlement',
  description:
    'What each closed case actually returned once the fee stack was applied: gross realisation, the buyer’s premium wedge, channel fees, expenses off the top, and the consignor/house split. The money-losing files are included, because they are the point.',
};

const OUTCOME_LABEL: Readonly<Record<CaseOutcome, string>> = {
  SOLD: 'Sold complete',
  SOLD_AS_IS: 'Sold as-is',
  ABANDONED: 'Abandoned',
  LOST_IN_TRANSIT: 'Lost in transit',
  WRITTEN_OFF: 'Written off',
};

const OUTCOME_TONE: Readonly<Record<CaseOutcome, BadgeVariant>> = {
  SOLD: 'positive',
  SOLD_AS_IS: 'caution',
  ABANDONED: 'negative',
  LOST_IN_TRANSIT: 'negative',
  WRITTEN_OFF: 'negative',
};

const COLUMNS: readonly DirectoryColumn<SettlementView>[] = [
  {
    key: 'case',
    header: 'Case',
    cellClassName: 'min-w-[16rem] max-w-[24rem] whitespace-normal',
    render: (row) => (
      <>
        <Link
          href={routeHref(`/settlement/${row.kase.id as string}`)}
          className="font-medium text-ink no-underline hover:text-accent-ink hover:underline decoration-accent/40 underline-offset-2"
        >
          {row.item.title}
        </Link>
        <span className="mt-0.5 block font-mono text-[10px] tracking-[0.06em] text-ink-faint">
          {row.kase.consignorName} · {row.kase.consignorSplitBps / 100}% consignor split
        </span>
      </>
    ),
  },
  {
    key: 'outcome',
    header: 'Outcome',
    render: (row) => (
      <Badge variant={OUTCOME_TONE[row.outcome]}>{OUTCOME_LABEL[row.outcome]}</Badge>
    ),
  },
  {
    key: 'channel',
    header: 'Channel',
    cellClassName: 'whitespace-nowrap text-ink-muted',
    render: (row) => CHANNEL_LABEL[row.channel],
  },
  {
    key: 'settled',
    header: 'Settled',
    render: (row) =>
      row.settledOn === null ? (
        <span className="text-ink-faint">never settled</span>
      ) : (
        <DateShort day={row.settledOn} />
      ),
  },
  {
    key: 'gross',
    header: 'Gross realisation',
    numeric: true,
    render: (row) => <Money cents={row.settlement.grossRealisationCents} />,
  },
  {
    key: 'premium',
    header: 'Premium wedge',
    numeric: true,
    render: (row) =>
      row.buyersPremiumCents === 0 ? (
        <span className="text-ink-faint">none</span>
      ) : (
        <Money cents={row.buyersPremiumCents} className="text-negative" />
      ),
  },
  {
    key: 'costs',
    header: 'Total costs',
    numeric: true,
    render: (row) => <Money cents={row.settlement.totalCostsCents} />,
  },
  {
    key: 'profit',
    header: 'Net profit',
    numeric: true,
    render: (row) => (
      <Money
        cents={row.settlement.netProfitCents}
        className={
          row.settlement.netProfitCents < 0 ? 'font-medium text-negative' : 'font-medium text-positive'
        }
      />
    ),
  },
  {
    key: 'consignor',
    header: 'To consignor',
    numeric: true,
    render: (row) => <Money cents={row.settlement.toConsignorCents} />,
  },
  {
    key: 'house',
    header: 'To house',
    numeric: true,
    render: (row) => <Money cents={row.settlement.toHouseCents} />,
  },
  {
    key: 'gate',
    header: 'Uplift gate',
    render: (row) =>
      row.settlement.meetsMinimumUplift ? (
        <Badge variant="positive">Cleared</Badge>
      ) : (
        <Badge variant="negative">Missed</Badge>
      ),
  },
];

export default function SettlementIndexPage() {
  const rows = closedSettlements();
  const totals = settlementTotals(rows);

  return (
    <DirectoryPage<SettlementView>
      eyebrow="Exit"
      title="What the buyer paid, and what the consignor received"
      description={
        <>
          <p>
            Every case that reached an ending, run through the full fee stack rather than reported
            as a single settled number. Two figures are carried the whole way down each statement
            and they are never the same figure: the buyer&rsquo;s invoice total, and the hammer the
            seller&rsquo;s commission is charged on. The gap between them is the buyer&rsquo;s
            premium, and it is money the consignor never sees on any statement.
          </p>
          <p className="mt-2.5">
            {totals.lossCount} of these {totals.caseCount} files lost money. They are listed first
            on purpose: a settlement index sorted by proceeds is a brochure, and the losing files
            are the ones that show what the stack actually does.
          </p>
        </>
      }
      lede={
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatTile
              label="Gross realisation"
              value={<MoneyShort cents={totals.grossRealisationCents} />}
              footnote={
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  Every cent buyers parted with across {totals.caseCount} closed files, premium
                  included. <SimBadge />
                </span>
              }
            />
            <StatTile
              label="Buyer’s premium wedge"
              value={<MoneyShort cents={totals.buyersPremiumCents} />}
              deltaTone="negative"
              footnote="Paid by buyers to the house on top of the hammer. Not commissionable, and on no consignor statement."
            />
            <StatTile
              label="Channel fees"
              value={<MoneyShort cents={totals.channelFeesCents} />}
              deltaTone="negative"
              footnote="Premium, sliding commission, lotting, photography, processing and sale insurance."
            />
            <StatTile
              label="Expenses off the top"
              value={<MoneyShort cents={totals.totalCostsCents} />}
              footnote="Acquisition, signing fees, runners, shipping both ways, transit cover and authentication."
            />
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatTile
              label="Net profit before split"
              value={<MoneyShort cents={totals.netProfitCents} />}
              deltaTone={totals.netProfitCents < 0 ? 'negative' : 'positive'}
              footnote="Gross less channel fees less expenses. Expenses come off the top, before the split, not after it."
            />
            <StatTile
              label="Net to consignors"
              value={<MoneyShort cents={totals.toConsignorCents} />}
              footnote="Their contracted share of net profit, which on a losing file is a share of a negative number."
            />
            <StatTile
              label="Net to house"
              value={<MoneyShort cents={totals.toHouseCents} />}
              footnote="The residual, so every statement reconciles to the cent."
            />
            <StatTile
              label="Cleared the uplift gate"
              value={`${totals.metGateCount} of ${totals.caseCount}`}
              deltaTone="negative"
              footnote="Net profit at or above the minimum uplift. Below it the case was not worth running, whatever it sold for."
            />
          </div>
        </>
      }
      tableTitle="Closed files, worst result first"
      tableMeta={`${rows.length} settled`}
      caption="Closed cases with gross realisation, premium wedge, costs, net profit and the consignor/house split"
      columns={COLUMNS}
      rows={rows}
      rowKey={(row) => row.kase.id as string}
      rowClassName={(row) =>
        row.settlement.netProfitCents < 0 ? 'bg-negative-soft/30' : undefined
      }
      emptyTitle="Nothing has closed yet"
      emptyBody="No case on the desk has reached an exit, so there is no waterfall to show."
      footnote={
        <span className="inline-flex flex-wrap items-center gap-1.5">
          Gross realisation is the buyer&rsquo;s invoice total. It is reconstructed by running the
          fee stack backwards from the amount the case ledger actually booked, which is a NET figure
          after commission, expenses and the split. Open any row for the line-by-line derivation.{' '}
          <SimBadge />
        </span>
      }
    >
      <div className="mt-8">
        <Callout tone="negative" title="Why gross and hammer are two columns and not one">
          <p>
            At auction the buyer pays the hammer plus a premium of a fifth again. The premium is
            revenue to the house: the seller&rsquo;s commission is charged on the hammer, so the
            premium is not commissionable, it never touches the consignor, and it does not appear on
            the settlement statement they are sent. Collapsing the two into one field labelled
            &ldquo;hammer&rdquo; is a domain error a knowledgeable reader spots immediately, and it
            hides the single largest gap between what the buyer paid and what the consignor was
            paid.
          </p>
          <p className="mt-2">
            Across the book that wedge is <Money cents={totals.buyersPremiumCents} /> against{' '}
            <Money cents={totals.grossRealisationCents} /> of buyer payments.
          </p>
        </Callout>
      </div>

      <p className="mt-6 max-w-prose text-xs leading-5 text-ink-faint">
        Every case, consignor, price and outcome above is invented.{' '}
        <Link
          href="/methodology"
          className="text-accent-ink underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
        >
          What is calibrated, and what is not
        </Link>
        .
      </p>
    </DirectoryPage>
  );
}
