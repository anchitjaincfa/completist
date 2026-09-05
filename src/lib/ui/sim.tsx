import Link from 'next/link';

/**
 * The disclosure strip.
 *
 * Completist reasons about where named people will physically be on given
 * dates and what their signature is worth. Presented without a standing
 * disclosure, a screenshot of this product is indistinguishable from a record
 * about real people — which is exactly the artefact the collectibles market is
 * already full of forgeries of. So the disclosure is site furniture, not a
 * dismissible toast: one thin rule under the masthead, on every page, always.
 */
export function SimulationBanner() {
  return (
    <div className="border-b border-rule bg-accent-soft/60">
      <p className="mx-auto flex max-w-7xl flex-wrap items-baseline gap-x-2 gap-y-1 px-4 py-1.5 text-xs leading-5 text-ink-muted sm:px-6">
        <span className="font-mono text-[10px] tracking-[0.14em] text-accent-ink uppercase">
          Simulated
        </span>
        <span>
          Every person, property, convention, auction house, listing and sale price in Completist is
          invented. No figure here describes a real market or a real transaction.
        </span>
        <Link
          href="/methodology"
          className="font-medium text-accent-ink underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
        >
          What is calibrated, and what is not
        </Link>
      </p>
    </div>
  );
}
