import type { Metadata } from 'next';

import { byNumber, byString, chain, desc, sorted } from '@/lib/core/order';
import type { Ppm } from '@/lib/core/hazard';
import type { Runner } from '@/lib/domain/types';
import { world } from '@/lib/world';
import { MoneyShort, Pct, SimBadge } from '@/lib/ui/format';
import { Badge, StatTile } from '@/lib/ui/primitives';
import {
  applyFilter,
  Callout,
  DirectoryPage,
  firstParam,
  type DirectoryColumn,
} from '@/lib/ui/directory';

export const metadata: Metadata = {
  title: 'Runners',
  description:
    'The courier network as a counterparty-risk register: home city, circuit, day rate, bond, insurance, dark hazard, completed engagements and incidents — ordered worst first.',
};

/* -------------------------------------------------------------- scoring */

const UNINSURED_PENALTY_PPM = 250_000;
const UNBONDED_PENALTY_PPM = 250_000;

const ELEVATED_PPM = 100_000;
const WATCH_PPM = 12_000;

interface RunnerRow {
  readonly runner: Runner;
  readonly incidentRatePpm: Ppm;
  readonly riskPpm: Ppm;
  readonly band: 'ELEVATED' | 'WATCH' | 'LOW';
}

/**
 * A composite, because no single field catches the runner you should not use.
 *
 * The dark hazard alone understates an uninsured, unbonded courier — a low
 * probability of loss multiplied by no recovery at all is not a small number,
 * it is an unhedged one. So insurance and bond absence are scored as explicit
 * penalties rather than left as columns the reader is expected to combine.
 */
function scoreOf(runner: Runner): { incidentRatePpm: Ppm; riskPpm: Ppm } {
  const incidentRatePpm = Math.round(
    (runner.incidents / Math.max(1, runner.completedEngagements)) * 1_000_000,
  );
  const riskPpm =
    runner.darkHazardPpm +
    incidentRatePpm +
    (runner.insured ? 0 : UNINSURED_PENALTY_PPM) +
    (runner.bondedToCents === 0 ? UNBONDED_PENALTY_PPM : 0);
  return { incidentRatePpm, riskPpm };
}

function runnerRows(): readonly RunnerRow[] {
  const rows = world.runners.map<RunnerRow>((runner) => {
    const { incidentRatePpm, riskPpm } = scoreOf(runner);
    return {
      runner,
      incidentRatePpm,
      riskPpm,
      band: riskPpm >= ELEVATED_PPM ? 'ELEVATED' : riskPpm >= WATCH_PPM ? 'WATCH' : 'LOW',
    };
  });

  return sorted(
    rows,
    chain(
      desc(byNumber<RunnerRow>((row) => row.riskPpm)),
      byString<RunnerRow>((row) => row.runner.id as string),
    ),
  );
}

const BAND_LABEL = {
  ELEVATED: 'Elevated',
  WATCH: 'Watch',
  LOW: 'Low',
} as const;

const BAND_TONE = {
  ELEVATED: 'negative',
  WATCH: 'caution',
  LOW: 'positive',
} as const;

/* -------------------------------------------------------------- columns */

const COLUMNS: readonly DirectoryColumn<RunnerRow>[] = [
  {
    key: 'risk',
    header: 'Risk',
    render: (row) => <Badge variant={BAND_TONE[row.band]}>{BAND_LABEL[row.band]}</Badge>,
  },
  {
    key: 'name',
    header: 'Runner',
    cellClassName: 'min-w-[13rem] max-w-[18rem] whitespace-normal',
    render: (row) => (
      <>
        <span className="font-medium">{row.runner.name}</span>
        <span className="mt-0.5 block text-xs text-ink-muted">{row.runner.homeCity}</span>
      </>
    ),
  },
  {
    key: 'circuit',
    header: 'Circuit',
    cellClassName: 'min-w-[15rem] max-w-[22rem] whitespace-normal',
    render: (row) => (
      <span className="text-ink-muted">{row.runner.circuit.join(' · ')}</span>
    ),
  },
  {
    key: 'rate',
    header: 'Day rate',
    numeric: true,
    render: (row) => <MoneyShort cents={row.runner.dayRateCents} />,
  },
  {
    key: 'bond',
    header: 'Bonded to',
    numeric: true,
    render: (row) =>
      row.runner.bondedToCents === 0 ? (
        <span className="text-negative">Unbonded</span>
      ) : (
        <MoneyShort cents={row.runner.bondedToCents} />
      ),
  },
  {
    key: 'insured',
    header: 'Insured',
    render: (row) =>
      row.runner.insured ? (
        <Badge variant="positive">Yes</Badge>
      ) : (
        <Badge variant="negative">No</Badge>
      ),
  },
  {
    key: 'dark',
    header: 'Dark hazard',
    numeric: true,
    render: (row) => (
      <span className={row.runner.darkHazardPpm >= 20_000 ? 'text-negative' : undefined}>
        <Pct ppm={row.runner.darkHazardPpm} />
      </span>
    ),
  },
  {
    key: 'engagements',
    header: 'Engagements',
    numeric: true,
    render: (row) => row.runner.completedEngagements,
  },
  {
    key: 'incidents',
    header: 'Incidents',
    numeric: true,
    render: (row) =>
      row.runner.incidents === 0 ? (
        <span className="text-ink-faint">&mdash;</span>
      ) : (
        <span className={row.runner.incidents >= 3 ? 'text-negative' : 'text-caution'}>
          {row.runner.incidents}
        </span>
      ),
  },
  {
    key: 'rate-incidents',
    header: 'Incident rate',
    numeric: true,
    render: (row) =>
      row.runner.incidents === 0 ? (
        <span className="text-ink-faint">&mdash;</span>
      ) : (
        <Pct ppm={row.incidentRatePpm} className="text-ink-muted" />
      ),
  },
  {
    key: 'note',
    header: 'Record',
    cellClassName: 'min-w-[22rem] max-w-[36rem] whitespace-normal leading-6 text-ink-muted',
    render: (row) => row.runner.blurb,
  },
];

const FILTER_OPTIONS = [
  { key: 'ELEVATED', label: 'Elevated risk' },
  { key: 'WATCH', label: 'Watch' },
  { key: 'LOW', label: 'Low' },
  { key: 'INCIDENTS', label: 'Incidents on record' },
  { key: 'UNPROTECTED', label: 'Unbonded or uninsured' },
] as const;

function matches(row: RunnerRow, key: string): boolean {
  if (key === 'INCIDENTS') return row.runner.incidents > 0;
  if (key === 'UNPROTECTED') return !row.runner.insured || row.runner.bondedToCents === 0;
  return row.band === key;
}

/* -------------------------------------------------------------------- page */

export default async function RunnersPage({ searchParams }: PageProps<'/runners'>) {
  const query = await searchParams;
  const rows = runnerRows();

  const { visible, filters } = applyFilter(rows, {
    basePath: '/runners',
    param: 'risk',
    active: firstParam(query.risk),
    allLabel: 'All runners',
    options: FILTER_OPTIONS.map((option) => ({ key: option.key, label: option.label })),
    match: matches,
  });

  const worst = rows[0];
  const withIncidents = rows.filter((row) => row.runner.incidents > 0).length;
  const unprotected = rows.filter(
    (row) => !row.runner.insured || row.runner.bondedToCents === 0,
  ).length;
  const medianBond = sorted(
    rows.map((row) => row.runner.bondedToCents),
    byNumber((cents) => cents),
  )[Math.floor(rows.length / 2)];

  return (
    <DirectoryPage<RunnerRow>
      eyebrow="Counterparty risk"
      title="You are handing a stranger an object that cannot be replaced"
      description={
        <>
          <p>
            This is not a staff list. A runner carries a partially-signed item between cities,
            through queues, into promoter depots and back — and the thing being priced is not their
            labour, it is what happens if they do not come back with it. A four-of-five one-sheet
            that is lost is not a claim; it is a set that can never be completed again.
          </p>
          <p className="mt-2.5">
            Ordered worst first, by a composite of dark hazard, incident rate, and the two absences
            that turn a small probability into an unhedged one: no bond, no insurance.
          </p>
        </>
      }
      filterLabel="Filter runners by risk"
      filters={filters}
      lede={
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label="Runners in the network" value={rows.length} />
          <StatTile
            label="With incidents on record"
            value={withIncidents}
            deltaTone="negative"
            footnote="An incident is a late return, a damaged item, or an item that never came back."
          />
          <StatTile
            label="Unbonded or uninsured"
            value={unprotected}
            deltaTone="negative"
            footnote="Left in the network deliberately. A marketplace that only lists good runners teaches nobody to read a record."
          />
          <StatTile
            label="Median bond"
            value={<MoneyShort cents={medianBond} />}
            footnote={
              <span className="inline-flex flex-wrap items-center gap-1.5">
                A bond is a ceiling on recovery, not a guarantee of care. <SimBadge />
              </span>
            }
          />
        </div>
      }
      tableTitle="Runner register"
      tableMeta={`${visible.length} of ${rows.length}`}
      caption="Runners ordered by composite counterparty risk, with bond, insurance, dark hazard and incident record"
      columns={COLUMNS}
      rows={visible}
      rowKey={(row) => row.runner.id as string}
      rowClassName={(row) =>
        row.band === 'ELEVATED'
          ? 'bg-negative-soft/60'
          : row.band === 'WATCH'
            ? 'bg-caution-soft/35'
            : undefined
      }
      emptyTitle="No runners in this band"
      emptyBody="Nobody in the network currently matches that filter. Clear it to see the whole register."
      footnote={
        <span className="inline-flex flex-wrap items-center gap-1.5">
          Dark hazard is per engagement, not per leg — a runner who disappears does so once, with
          the item. The bond is the ceiling on what can be recovered, so a fifteen-thousand-dollar
          bond does not cover a grail item however clean the record looks. <SimBadge />
        </span>
      }
    >
      <div className="mt-8">
        <Callout tone="negative" title={`The row you are meant to notice: ${worst.runner.name}`}>
          <p>
            {worst.runner.incidents} incident
            {worst.runner.incidents === 1 ? '' : 's'} across {worst.runner.completedEngagements}{' '}
            engagements, unbonded and uninsured, with a dark hazard roughly twenty times the network
            median. The day rate is the cheapest in the file, which is exactly how this row gets
            chosen: the saving is visible on every leg and the loss happens once.
          </p>
          <p className="mt-2">
            Completist leaves this runner in the network on purpose. A register that lists only good
            counterparties does not teach anyone to read a record, and reading the record is the
            entire skill being demonstrated here.
          </p>
        </Callout>
      </div>
    </DirectoryPage>
  );
}
