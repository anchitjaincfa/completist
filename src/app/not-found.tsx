import Link from 'next/link';

import { buttonClasses, EmptyState } from '@/lib/ui/primitives';

export const metadata = {
  title: 'Not found',
};

export default function NotFound() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
      <EmptyState
        icon={
          <svg
            width="40"
            height="40"
            viewBox="0 0 40 40"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.25"
            aria-hidden="true"
          >
            <rect x="7.5" y="4.5" width="25" height="31" />
            <path d="M12 12h16M12 18h16M12 24h9" />
            <path d="M24.5 27.5l8 8M32.5 27.5l-8 8" strokeWidth="1.6" />
          </svg>
        }
        title="No such lot"
        body={
          <>
            <p>
              This route is not part of the build yet. Completist ships its cockpit surfaces
              behind the engine, so several of the sections in the masthead are still empty rooms.
            </p>
            <p className="mt-3">
              If you followed a link from inside the product, the case or item it pointed at does
              not exist in the current simulated world.
            </p>
          </>
        }
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Link href="/" className={buttonClasses('primary')}>
              Back to the cockpit
            </Link>
            <Link href="/methodology" className={buttonClasses('secondary')}>
              Read the calibration notes
            </Link>
          </div>
        }
      />
      <p className="mt-6 text-center text-xs text-ink-faint">
        Everything you would have seen here would have been invented.{' '}
        <Link
          href="/methodology"
          className="text-accent-ink underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
        >
          Why, and what that means
        </Link>
        .
      </p>
    </div>
  );
}
