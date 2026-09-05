'use client';

import Link from 'next/link';

import {
  Button, Card, CardBody, CardFooter, CardHeader, CardTitle, buttonClasses,
} from '@/lib/ui/primitives';

/**
 * The wizard reads a query string a stranger can edit, so this boundary is not
 * a formality.
 *
 * Everything upstream of it is written to avoid needing it: the parameter
 * schema falls back to defaults rather than throwing, the quote returns null
 * rather than raising on an unknown property, and the plan panel handles all
 * five infeasibility variants explicitly. This exists for the case none of that
 * anticipated — because without it, an unhandled throw in a server component is
 * a blank page on Vercel with no message and no digest to correlate against a
 * log line.
 *
 * There is nothing to roll back: Completist writes nothing. A failed render is
 * a failed render, not a lost draft — the draft is the URL, and the URL is
 * still in the address bar.
 */
export default function IntakeError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
      <Card ariaLabel="Intake error">
        <CardHeader>
          <CardTitle>This draft could not be quoted</CardTitle>
          <span className="font-mono text-[10px] tracking-[0.12em] text-negative uppercase">
            Unhandled
          </span>
        </CardHeader>
        <CardBody>
          <p className="leading-6 text-ink-muted">
            Something in the intake threw before it could render. Your answers are safe: they live
            in the address of this page and nowhere else, so the link in your window is still the
            draft you built. Retry the view, or go back and change the answer you changed last.
          </p>
          {error.message ? (
            <pre className="mt-4 max-w-full overflow-x-auto rounded-xs border border-rule bg-paper-sunken px-3 py-2 font-mono text-xs leading-5 text-ink">
              {error.message}
            </pre>
          ) : null}
          <div className="mt-5 flex flex-wrap gap-2">
            <Button variant="primary" onClick={reset}>
              Retry this view
            </Button>
            <Link href="/intake" className={buttonClasses('secondary')}>
              Start a fresh draft
            </Link>
            <Link href="/" className={buttonClasses('ghost')}>
              Back to the cockpit
            </Link>
          </div>
        </CardBody>
        <CardFooter>
          {error.digest ? (
            <span>
              Server digest <span className="font-mono text-ink">{error.digest}</span> — quote this
              to match the render against the deployment log.
            </span>
          ) : (
            <span>No server digest: this one threw on the client.</span>
          )}
        </CardFooter>
      </Card>
    </div>
  );
}
