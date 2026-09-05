'use client';

import Link from 'next/link';

import {
  Button,
  buttonClasses,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/lib/ui/primitives';

/**
 * The cockpit segment boundary.
 *
 * Without it, a throw anywhere under /cockpit — the board, a case detail, the
 * planner composition inside `caseDetail` — unwinds to the root boundary and
 * takes the whole shell with it. Catching at the segment keeps the masthead and
 * the disclosure strip on screen, which matters here: a page that has lost its
 * "everything below is simulated" banner is exactly the artefact this product
 * must never produce, error state included.
 *
 * The digest is displayed rather than swallowed. It is the only handle a reader
 * has on the server-side stack behind a minified production render.
 */
export default function CockpitError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
      <Card ariaLabel="Cockpit error">
        <CardHeader>
          <CardTitle>The board stopped mid-calculation</CardTitle>
          <span className="font-mono text-[10px] tracking-[0.12em] text-negative uppercase">
            Unhandled
          </span>
        </CardHeader>
        <CardBody>
          <p className="leading-6 text-ink-muted">
            Something under the cockpit threw before it could render. Nothing was written and no case
            state changed — Completist is a read-only simulation, so a failed render is a failed
            render and not a lost record.
          </p>
          <p className="mt-3 leading-6 text-ink-muted">
            The board composes a valuation, a completability verdict, a do-no-harm assessment and a
            route plan for a case in one pass. If one case is the problem, the board itself will
            usually still load.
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
            <Link href="/cockpit" className={buttonClasses('secondary')}>
              Back to the board
            </Link>
            <Link href="/methodology" className={buttonClasses('ghost')}>
              Calibration notes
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
