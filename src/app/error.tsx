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
 * Without this file an unhandled throw in a server component renders a blank
 * page on Vercel — no message, no digest, nothing to correlate with a log line.
 * The digest is the only handle a reader has on the server-side stack, so it is
 * displayed rather than swallowed.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
      <Card ariaLabel="Error">
        <CardHeader>
          <CardTitle>The desk stopped mid-calculation</CardTitle>
          <span className="font-mono text-[10px] tracking-[0.12em] text-negative uppercase">
            Unhandled
          </span>
        </CardHeader>
        <CardBody>
          <p className="leading-6 text-ink-muted">
            Something in this view threw before it could render. Nothing was written and no case
            state changed — Completist is a read-only simulation, so a failed render is a failed
            render and not a lost record.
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
