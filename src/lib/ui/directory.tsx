/**
 * THE DIRECTORY TEMPLATE.
 *
 * Six of Completist's read surfaces — signers, calendar, channels, runners,
 * comps, sourcing — are the same object: a heading, an optional set of filter
 * chips driven by one query parameter, and a wide table of engine output that
 * scrolls inside its own container. Writing six of those by hand produces six
 * subtly different tables, six empty states and six places to fix a column
 * alignment bug. So the shape is written once, here, and parameterised by a
 * typed column list.
 *
 * Everything is a plain server component. Nothing samples a clock, nothing
 * sorts in place, and no component here reaches into `world` or `views` — a
 * template that knows about the domain stops being reusable at exactly the
 * second surface.
 */

import type { ComponentProps, ReactNode } from 'react';
import Link from 'next/link';

import {
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  CardTitle,
  DefinitionList,
  EmptyState,
  SectionHeading,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  cx,
  type DefinitionItem,
} from './primitives';

/* ------------------------------------------------------------------ hrefs */

export type LinkHref = ComponentProps<typeof Link>['href'];

/**
 * Every href in a directory is built from an id or a query value, so it is a
 * `string` at compile time. When typed routes are on, `Link` wants a member of
 * a generated literal union instead. This is the single, named place that
 * crossing happens — rather than a cast scattered through six route files.
 */
export function routeHref(path: string): LinkHref {
  return path as unknown as LinkHref;
}

/* ------------------------------------------------------------------ labels */

/**
 * SCREAMING_SNAKE enum member to sentence case. Generic on purpose: the domain
 * has a dozen of these enums and a per-enum label map in every route file is a
 * dozen places for one of them to drift.
 */
export function enumLabel(value: string): string {
  const lower = value.toLowerCase().replace(/_/g, ' ');
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/* ------------------------------------------------------------------ table */

export interface DirectoryColumn<Row> {
  /** Stable react key and header identity. Never an array index. */
  readonly key: string;
  readonly header: ReactNode;
  readonly numeric?: boolean;
  readonly cellClassName?: string;
  readonly render: (row: Row) => ReactNode;
}

/**
 * The one table in the product that a directory or a detail section renders.
 * `caption` is required: a wide scrolling table with no accessible name is a
 * grid of numbers to a screen reader.
 */
export function DataTable<Row>({
  columns,
  rows,
  rowKey,
  caption,
  rowClassName,
  className,
}: {
  columns: readonly DirectoryColumn<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  caption: string;
  rowClassName?: (row: Row) => string | undefined;
  className?: string;
}) {
  return (
    <Table caption={caption} className={className}>
      <THead>
        <TR>
          {columns.map((column) => (
            <TH key={column.key} numeric={column.numeric}>
              {column.header}
            </TH>
          ))}
        </TR>
      </THead>
      <TBody>
        {rows.map((row) => (
          <TR key={rowKey(row)} className={rowClassName ? rowClassName(row) : undefined}>
            {columns.map((column) => (
              <TD key={column.key} numeric={column.numeric} className={column.cellClassName}>
                {column.render(row)}
              </TD>
            ))}
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

/* ----------------------------------------------------------------- filters */

export interface DirectoryFilter {
  readonly key: string;
  readonly label: string;
  readonly href: string;
  readonly active: boolean;
  readonly count: number;
}

export interface FilterOption {
  readonly key: string;
  readonly label: string;
}

export interface FilterSpec<Row> {
  /** Route the chips link back to, without a query string. */
  readonly basePath: string;
  readonly param: string;
  /** Raw value off `searchParams`, already awaited by the route. */
  readonly active: string | null;
  readonly allLabel?: string;
  readonly options: readonly FilterOption[];
  readonly match: (row: Row, key: string) => boolean;
}

/**
 * Query params arrive as `string | string[] | undefined`. Taking the first
 * entry rather than throwing keeps a hand-edited URL from turning a directory
 * into a 500.
 */
export function firstParam(value: string | string[] | undefined): string | null {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value[0] ?? null;
  return null;
}

/**
 * Counts every option against the UNFILTERED rows, so the chips keep telling
 * the truth about the whole set once one of them is selected. An unknown value
 * in the URL falls back to "all" instead of rendering an empty table.
 */
export function applyFilter<Row>(
  rows: readonly Row[],
  spec: FilterSpec<Row>,
): { readonly visible: readonly Row[]; readonly filters: readonly DirectoryFilter[] } {
  const active =
    spec.active !== null && spec.options.some((option) => option.key === spec.active)
      ? spec.active
      : null;

  const filters: DirectoryFilter[] = [
    {
      key: '__all',
      label: spec.allLabel ?? 'All',
      href: spec.basePath,
      active: active === null,
      count: rows.length,
    },
    ...spec.options.map((option) => ({
      key: option.key,
      label: option.label,
      href: `${spec.basePath}?${spec.param}=${encodeURIComponent(option.key)}`,
      active: active === option.key,
      count: rows.filter((row) => spec.match(row, option.key)).length,
    })),
  ];

  const visible = active === null ? rows : rows.filter((row) => spec.match(row, active));
  return { visible, filters };
}

export function FilterChips({
  label,
  filters,
}: {
  label: string;
  filters: readonly DirectoryFilter[];
}) {
  if (filters.length < 2) return null;
  return (
    <nav aria-label={label} className="mt-6 w-full max-w-full overflow-x-auto">
      <ul className="flex min-w-max items-center gap-1.5 py-0.5">
        {filters.map((filter) => (
          <li key={filter.key}>
            <Link
              href={routeHref(filter.href)}
              aria-current={filter.active ? 'page' : undefined}
              className={cx(
                'inline-flex items-baseline gap-1.5 rounded-xs border px-2.5 py-1',
                'font-mono text-[10px] tracking-[0.1em] whitespace-nowrap uppercase no-underline',
                filter.active
                  ? 'border-accent bg-accent text-on-accent'
                  : 'border-rule-strong bg-paper-raised text-ink-muted hover:bg-paper-sunken hover:text-ink',
              )}
            >
              <span>{filter.label}</span>
              <span className="tnum opacity-70">{filter.count}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/* ------------------------------------------------------------------ notes */

export type CalloutTone = 'neutral' | 'positive' | 'caution' | 'negative' | 'info';

const CALLOUT_TONE: Readonly<Record<CalloutTone, string>> = {
  neutral: 'border-rule-strong bg-paper-sunken text-ink',
  positive: 'border-positive/40 bg-positive-soft text-ink',
  caution: 'border-caution/40 bg-caution-soft text-ink',
  negative: 'border-negative/40 bg-negative-soft text-ink',
  info: 'border-info/40 bg-info-soft text-ink',
};

/** A stated consequence, not a decoration. Used where the honest answer is bad. */
export function Callout({
  tone = 'neutral',
  title,
  children,
  className,
}: {
  tone?: CalloutTone;
  title: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <aside className={cx('rounded-sm border px-4 py-3', CALLOUT_TONE[tone], className)}>
      <p className="font-mono text-[10px] leading-4 tracking-[0.1em] uppercase">{title}</p>
      <div className="mt-1.5 max-w-prose text-sm leading-6">{children}</div>
    </aside>
  );
}

/* -------------------------------------------------------------- directory */

export interface DirectoryGroup<Row> {
  readonly key: string;
  readonly title: ReactNode;
  readonly meta?: ReactNode;
  readonly note?: ReactNode;
  readonly rows: readonly Row[];
}

export interface DirectoryPageProps<Row> {
  readonly eyebrow: string;
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly filterLabel?: string;
  readonly filters?: readonly DirectoryFilter[];
  /** Stat tiles or a callout, rendered directly under the chips. */
  readonly lede?: ReactNode;
  /** A chart. Rendered above the table, because the picture frames the rows. */
  readonly figure?: ReactNode;
  readonly tableTitle: ReactNode;
  readonly tableMeta?: ReactNode;
  readonly caption: string;
  readonly columns: readonly DirectoryColumn<Row>[];
  readonly rows: readonly Row[];
  /** When supplied, the rows are rendered as one card per group instead of one
   *  table. `rows` is still the flat list, used for the empty check and counts. */
  readonly groups?: readonly DirectoryGroup<Row>[];
  readonly rowKey: (row: Row) => string;
  readonly rowClassName?: (row: Row) => string | undefined;
  readonly emptyTitle: string;
  readonly emptyBody: ReactNode;
  readonly footnote?: ReactNode;
  /** Anything that belongs below the table: per-row expansions, notes, more. */
  readonly children?: ReactNode;
}

export function DirectoryPage<Row>({
  eyebrow,
  title,
  description,
  filterLabel,
  filters,
  lede,
  figure,
  tableTitle,
  tableMeta,
  caption,
  columns,
  rows,
  groups,
  rowKey,
  rowClassName,
  emptyTitle,
  emptyBody,
  footnote,
  children,
}: DirectoryPageProps<Row>) {
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:py-12">
      <SectionHeading as="h1" eyebrow={eyebrow} title={title} description={description} />

      {filters && filters.length > 0 ? (
        <FilterChips label={filterLabel ?? 'Filter'} filters={filters} />
      ) : null}

      {lede ? <div className="mt-8">{lede}</div> : null}
      {figure ? <div className="mt-8">{figure}</div> : null}

      {rows.length === 0 ? (
        <Card className="mt-8" ariaLabel={caption}>
          <CardHeader>
            <CardTitle>{tableTitle}</CardTitle>
          </CardHeader>
          <CardBody>
            <EmptyState title={emptyTitle} body={emptyBody} />
          </CardBody>
        </Card>
      ) : groups ? (
        <>
          {groups.map((group) => (
            <Card key={group.key} className="mt-6" ariaLabel={`${caption}: ${group.key}`}>
              <CardHeader>
                <CardTitle>{group.title}</CardTitle>
                {group.meta ? (
                  <span className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                    {group.meta}
                  </span>
                ) : null}
              </CardHeader>
              {group.note ? (
                <div className="border-b border-rule px-4 py-2.5 text-xs leading-5 text-ink-muted">
                  {group.note}
                </div>
              ) : null}
              <DataTable
                columns={columns}
                rows={group.rows}
                rowKey={rowKey}
                rowClassName={rowClassName}
                caption={`${caption} — ${group.key}`}
              />
            </Card>
          ))}
          {footnote ? (
            <p className="mt-4 text-xs leading-5 text-ink-muted">{footnote}</p>
          ) : null}
        </>
      ) : (
        <Card className="mt-8" ariaLabel={caption}>
          <CardHeader>
            <CardTitle>{tableTitle}</CardTitle>
            {tableMeta ? (
              <span className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                {tableMeta}
              </span>
            ) : null}
          </CardHeader>
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={rowKey}
            rowClassName={rowClassName}
            caption={caption}
          />
          {footnote ? <CardFooter>{footnote}</CardFooter> : null}
        </Card>
      )}

      {children}
    </div>
  );
}

/* ----------------------------------------------------------------- detail */

export interface DetailSection {
  readonly id: string;
  readonly title: ReactNode;
  readonly meta?: ReactNode;
  readonly body: ReactNode;
  readonly footnote?: ReactNode;
}

export interface DetailPageProps {
  readonly backHref: string;
  readonly backLabel: string;
  readonly eyebrow: string;
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly badges?: ReactNode;
  /** The row itself, spelled out. Every attribute the engine reads. */
  readonly attributes: readonly DefinitionItem[];
  readonly attributesTitle?: string;
  /** Stated before the attributes when the honest answer is a hard limit. */
  readonly callout?: ReactNode;
  readonly sections: readonly DetailSection[];
  readonly footer?: ReactNode;
}

export function DetailPage({
  backHref,
  backLabel,
  eyebrow,
  title,
  description,
  badges,
  attributes,
  attributesTitle = 'Attributes',
  callout,
  sections,
  footer,
}: DetailPageProps) {
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:py-12">
      <Link
        href={routeHref(backHref)}
        className="font-mono text-[11px] tracking-[0.1em] text-ink-muted uppercase no-underline hover:text-accent-ink"
      >
        &larr; {backLabel}
      </Link>

      <div className="mt-4">
        <SectionHeading as="h1" eyebrow={eyebrow} title={title} description={description} />
      </div>

      {badges ? <div className="mt-4 flex flex-wrap items-center gap-2">{badges}</div> : null}

      {callout ? <div className="mt-6">{callout}</div> : null}

      <Card className="mt-8" ariaLabel={attributesTitle}>
        <CardHeader>
          <CardTitle>{attributesTitle}</CardTitle>
        </CardHeader>
        <CardBody>
          <DefinitionList layout="columns" items={attributes} />
        </CardBody>
      </Card>

      {sections.map((section) => (
        <Card key={section.id} className="mt-6" ariaLabel={section.id}>
          <CardHeader>
            <CardTitle>
              <span id={section.id}>{section.title}</span>
            </CardTitle>
            {section.meta ? (
              <span className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                {section.meta}
              </span>
            ) : null}
          </CardHeader>
          {section.body}
          {section.footnote ? <CardFooter>{section.footnote}</CardFooter> : null}
        </Card>
      ))}

      {footer ? <div className="mt-8">{footer}</div> : null}
    </div>
  );
}

/**
 * A detail section whose body is a table, with the empty case handled once.
 * Every "related rows" block on a detail route goes through this.
 */
export function relatedSection<Row>({
  id,
  title,
  meta,
  caption,
  columns,
  rows,
  rowKey,
  rowClassName,
  emptyTitle,
  emptyBody,
  footnote,
}: {
  id: string;
  title: ReactNode;
  meta?: ReactNode;
  caption: string;
  columns: readonly DirectoryColumn<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  rowClassName?: (row: Row) => string | undefined;
  emptyTitle: string;
  emptyBody: ReactNode;
  footnote?: ReactNode;
}): DetailSection {
  return {
    id,
    title,
    meta: meta ?? `${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`,
    footnote,
    body:
      rows.length === 0 ? (
        <CardBody>
          <EmptyState title={emptyTitle} body={emptyBody} />
        </CardBody>
      ) : (
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={rowKey}
          rowClassName={rowClassName}
          caption={caption}
        />
      ),
  };
}
