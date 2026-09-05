import type { Metadata } from 'next';
import { Source_Serif_4 } from 'next/font/google';
import Link from 'next/link';

import { SimulationBanner } from '@/lib/ui/sim';
import './globals.css';

/** Catalogue serif for display type. UI text stays on the system stack. */
const displaySerif = Source_Serif_4({
  variable: '--font-completist-serif',
  subsets: ['latin'],
  display: 'swap',
});

export const metadata: Metadata = {
  title: {
    default: 'Completist — the economics of finishing a partially-signed item',
    template: '%s — Completist',
  },
  description:
    'An operator cockpit for completing partially-signed collectibles: whether finishing an item is worth doing, whether finishing it would destroy value, the cheapest route to the missing signatures before the deadline, and the chain of custody that proves it. Entirely simulated.',
};

const NAV = [
  { href: '/intake', label: 'Intake' },
  { href: '/', label: 'Cockpit' },
  { href: '/sourcing', label: 'Sourcing' },
  { href: '/signers', label: 'Signers' },
  { href: '/calendar', label: 'Calendar' },
  { href: '/portfolio', label: 'Portfolio' },
  { href: '/settlement', label: 'Settlement' },
  { href: '/methodology', label: 'Methodology' },
] as const;

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className={`${displaySerif.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-xs focus:border focus:border-accent focus:bg-paper-raised focus:px-3 focus:py-1.5 focus:text-sm focus:text-ink"
        >
          Skip to content
        </a>

        <header className="border-b border-rule-strong bg-paper-raised">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
            <Link href="/" className="group flex items-baseline gap-2 no-underline">
              <span className="font-display text-xl leading-none font-bold tracking-tight text-ink group-hover:text-accent">
                Completist
              </span>
              <span className="hidden font-mono text-[10px] tracking-[0.16em] text-ink-faint uppercase sm:inline">
                Completion desk
              </span>
            </Link>

            <nav aria-label="Primary" className="-mx-1 w-full overflow-x-auto sm:w-auto sm:overflow-visible">
              <ul className="flex items-center gap-0.5 whitespace-nowrap">
                {NAV.map((entry) => (
                  <li key={entry.href}>
                    <Link
                      href={entry.href}
                      className="block rounded-xs px-2 py-1 font-mono text-[11px] tracking-[0.1em] text-ink-muted uppercase no-underline hover:bg-paper-sunken hover:text-ink"
                    >
                      {entry.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
        </header>

        <SimulationBanner />

        <main id="main" className="flex-1">
          {children}
        </main>

        <footer className="border-t border-rule bg-paper-raised">
          <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-6 text-xs leading-5 text-ink-muted sm:flex-row sm:items-baseline sm:justify-between sm:px-6">
            <p>
              <span className="font-display text-sm font-semibold text-ink">Completist</span> — a
              working simulation of a completion desk. Not a marketplace, not a brokerage, not an
              authenticator.
            </p>
            <p>
              <Link
                href="/methodology"
                className="text-accent-ink underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
              >
                Calibration and limits
              </Link>
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
