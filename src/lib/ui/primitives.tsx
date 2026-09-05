/**
 * The primitive set. Every surface in Completist is built from these; no page
 * hand-rolls a border, a badge or a table cell.
 *
 * None of these carry `"use client"`. They are plain components: rendered from
 * a server page they stay on the server, and imported by a client component
 * they are bundled with it, so `onClick` on a Button still works where a client
 * boundary already exists. Nothing here reads Date.now(), window, or any other
 * ambient value — the whole product is a deterministic simulation and a
 * primitive that samples the clock would leak nondeterminism into every page.
 */

import type { ComponentPropsWithoutRef, ReactNode } from 'react';

/** Local class joiner. No dependency may be added to package.json. */
export function cx(...parts: readonly (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

/* ------------------------------------------------------------------ button */

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

const BUTTON_BASE =
  'inline-flex items-center justify-center gap-2 rounded-xs border font-medium ' +
  'tracking-wide transition-colors select-none ' +
  'disabled:cursor-not-allowed disabled:opacity-45';

const BUTTON_VARIANT: Readonly<Record<ButtonVariant, string>> = {
  primary: 'border-accent bg-accent text-on-accent hover:bg-accent-hover hover:border-accent-hover',
  secondary: 'border-rule-strong bg-paper-raised text-ink hover:bg-paper-sunken',
  ghost: 'border-transparent bg-transparent text-ink-muted hover:text-ink hover:bg-paper-sunken',
  danger: 'border-negative bg-transparent text-negative hover:bg-negative-soft',
};

const BUTTON_SIZE: Readonly<Record<ButtonSize, string>> = {
  sm: 'h-7 px-2.5 text-xs',
  md: 'h-9 px-4 text-sm',
};

/**
 * The button skin as a class string, so a `next/link` can wear it without this
 * module having to re-implement client-side navigation.
 */
export function buttonClasses(
  variant: ButtonVariant = 'secondary',
  size: ButtonSize = 'md',
  className?: string,
): string {
  return cx(BUTTON_BASE, BUTTON_VARIANT[variant], BUTTON_SIZE[size], 'no-underline', className);
}

export interface ButtonProps extends Omit<ComponentPropsWithoutRef<'button'>, 'className'> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly className?: string;
  readonly children: ReactNode;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  type = 'button',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(BUTTON_BASE, BUTTON_VARIANT[variant], BUTTON_SIZE[size], className)}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface ButtonLinkProps extends Omit<ComponentPropsWithoutRef<'a'>, 'className'> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly className?: string;
  readonly children: ReactNode;
}

/** Same skin, anchor semantics. A navigation control must be a link. */
export function ButtonLink({
  variant = 'secondary',
  size = 'md',
  className,
  children,
  ...rest
}: ButtonLinkProps) {
  return (
    <a className={buttonClasses(variant, size, className)} {...rest}>
      {children}
    </a>
  );
}

/* -------------------------------------------------------------------- card */

export interface CardProps {
  readonly children: ReactNode;
  readonly className?: string;
  /** Renders as <section> with an accessible name when a label is supplied. */
  readonly ariaLabel?: string;
}

export function Card({ children, className, ariaLabel }: CardProps) {
  return (
    <section
      aria-label={ariaLabel}
      className={cx('rounded-sm border border-rule bg-paper-raised', className)}
    >
      {children}
    </section>
  );
}

export function CardHeader({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cx(
        'flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-rule px-4 py-3',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function CardTitle({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <h3 className={cx('font-display text-base leading-tight font-semibold text-ink', className)}>
      {children}
    </h3>
  );
}

export function CardBody({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('px-4 py-4 text-sm text-ink', className)}>{children}</div>;
}

export function CardFooter({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx('border-t border-rule px-4 py-2.5 text-xs text-ink-muted', className)}>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------- badge */

export type BadgeVariant = 'neutral' | 'positive' | 'caution' | 'negative' | 'info';

const BADGE_VARIANT: Readonly<Record<BadgeVariant, string>> = {
  neutral: 'border-rule-strong bg-paper-sunken text-ink-muted',
  positive: 'border-positive/40 bg-positive-soft text-positive',
  caution: 'border-caution/40 bg-caution-soft text-caution',
  negative: 'border-negative/40 bg-negative-soft text-negative',
  info: 'border-info/40 bg-info-soft text-info',
};

export function Badge({
  variant = 'neutral',
  children,
  className,
  title,
}: {
  variant?: BadgeVariant;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cx(
        'inline-flex items-center gap-1 rounded-xs border px-1.5 py-0.5',
        'font-mono text-[10px] leading-4 font-medium tracking-[0.08em] uppercase',
        BADGE_VARIANT[variant],
        className,
      )}
    >
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------- table */

/**
 * The wrapper is not decoration. A ledger of legs, fees and dates is wider than
 * a phone, and without an own-axis scroll container the whole document scrolls
 * sideways and the header leaves the viewport.
 */
export function Table({
  children,
  className,
  caption,
}: {
  children: ReactNode;
  className?: string;
  caption?: string;
}) {
  return (
    <div className={cx('w-full max-w-full overflow-x-auto', className)}>
      <table className="w-full min-w-max border-collapse text-left text-sm">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        {children}
      </table>
    </div>
  );
}

export function THead({ children }: { children: ReactNode }) {
  return <thead className="border-b border-rule-strong">{children}</thead>;
}

export function TBody({ children }: { children: ReactNode }) {
  return <tbody>{children}</tbody>;
}

export function TR({ children, className }: { children: ReactNode; className?: string }) {
  return <tr className={cx('border-b border-rule last:border-b-0', className)}>{children}</tr>;
}

export function TH({
  children,
  numeric = false,
  scope = 'col',
  className,
}: {
  children: ReactNode;
  numeric?: boolean;
  scope?: 'col' | 'row';
  className?: string;
}) {
  return (
    <th
      scope={scope}
      className={cx(
        'px-3 py-2 font-mono text-[10px] leading-4 font-semibold tracking-[0.1em] whitespace-nowrap text-ink-faint uppercase',
        numeric ? 'text-right' : 'text-left',
        className,
      )}
    >
      {children}
    </th>
  );
}

export function TD({
  children,
  numeric = false,
  className,
}: {
  children: ReactNode;
  numeric?: boolean;
  className?: string;
}) {
  return (
    <td
      className={cx(
        'px-3 py-2 align-top text-ink',
        numeric ? 'tnum text-right whitespace-nowrap' : 'text-left',
        className,
      )}
    >
      {children}
    </td>
  );
}

/* --------------------------------------------------------------- stat tile */

export function StatTile({
  label,
  value,
  delta,
  deltaTone = 'neutral',
  footnote,
  className,
}: {
  label: string;
  value: ReactNode;
  delta?: ReactNode;
  deltaTone?: 'neutral' | 'positive' | 'negative';
  footnote?: ReactNode;
  className?: string;
}) {
  const deltaClass =
    deltaTone === 'positive'
      ? 'text-positive'
      : deltaTone === 'negative'
        ? 'text-negative'
        : 'text-ink-muted';
  return (
    <div className={cx('rounded-sm border border-rule bg-paper-raised px-4 py-3.5', className)}>
      <div className="font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
        {label}
      </div>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className="tnum font-display text-2xl leading-none font-semibold text-ink">
          {value}
        </span>
        {delta ? <span className={cx('tnum text-xs', deltaClass)}>{delta}</span> : null}
      </div>
      {footnote ? <p className="mt-2 text-xs leading-5 text-ink-muted">{footnote}</p> : null}
    </div>
  );
}

/* -------------------------------------------------------------- empty state */

export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon?: ReactNode;
  title: string;
  body: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-sm border border-dashed border-rule-strong bg-paper-raised px-6 py-10 text-center">
      {icon ? (
        <div aria-hidden="true" className="text-ink-faint">
          {icon}
        </div>
      ) : null}
      <h3 className="font-display text-lg leading-tight font-semibold text-ink">{title}</h3>
      <div className="max-w-prose text-sm leading-6 text-ink-muted">{body}</div>
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

/* ---------------------------------------------------------- section heading */

export function SectionHeading({
  eyebrow,
  title,
  description,
  as: As = 'h2',
  className,
}: {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  as?: 'h1' | 'h2' | 'h3';
  className?: string;
}) {
  return (
    <div className={cx('max-w-3xl', className)}>
      {eyebrow ? (
        <p className="font-mono text-[10px] leading-4 tracking-[0.18em] text-accent-ink uppercase">
          {eyebrow}
        </p>
      ) : null}
      <As
        className={cx(
          'font-display font-semibold tracking-tight text-balance text-ink',
          As === 'h1' ? 'mt-2 text-3xl leading-[1.1] sm:text-4xl' : 'mt-1.5 text-xl leading-tight sm:text-2xl',
        )}
      >
        {title}
      </As>
      {description ? (
        <div className="mt-2.5 max-w-prose text-sm leading-6 text-ink-muted">{description}</div>
      ) : null}
    </div>
  );
}

/* ----------------------------------------------------------- definition list */

export interface DefinitionItem {
  readonly term: ReactNode;
  readonly value: ReactNode;
}

export function DefinitionList({
  items,
  className,
  layout = 'stacked',
}: {
  items: readonly DefinitionItem[];
  className?: string;
  /** `columns` puts term and value side by side from `sm` up. */
  layout?: 'stacked' | 'columns';
}) {
  return (
    <dl className={cx('divide-y divide-rule border-y border-rule', className)}>
      {items.map((item, i) => (
        <div
          key={i}
          className={cx(
            'py-3',
            layout === 'columns' ? 'sm:grid sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] sm:gap-6' : '',
          )}
        >
          <dt className="font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
            {item.term}
          </dt>
          <dd
            className={cx(
              'text-sm leading-6 text-ink',
              layout === 'columns' ? 'mt-1 sm:mt-0' : 'mt-1',
            )}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/* --------------------------------------------------------------- progress */

export function ProgressMeter({
  fraction,
  label,
  showValue = true,
  tone = 'accent',
  className,
}: {
  /** 0..1. Clamped, so an out-of-range engine value cannot break the bar. */
  fraction: number;
  label: string;
  showValue?: boolean;
  tone?: 'accent' | 'positive' | 'caution' | 'negative';
  className?: string;
}) {
  const clamped = fraction < 0 ? 0 : fraction > 1 ? 1 : fraction;
  const pct = Math.round(clamped * 1000) / 10;
  const barTone =
    tone === 'positive'
      ? 'bg-positive'
      : tone === 'caution'
        ? 'bg-caution'
        : tone === 'negative'
          ? 'bg-negative'
          : 'bg-accent';
  return (
    <div className={cx('w-full', className)}>
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <span className="font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
          {label}
        </span>
        {showValue ? <span className="tnum text-xs text-ink-muted">{pct}%</span> : null}
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-valuetext={`${pct}%`}
        className="h-1.5 w-full overflow-hidden rounded-xs border border-rule bg-paper-sunken"
      >
        <div className={cx('h-full', barTone)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
