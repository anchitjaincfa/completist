/**
 * Route-level skeleton. Deliberately the shape of the cockpit — a masthead
 * line, a row of tiles, a ledger — so a slow route reads as furniture arriving
 * rather than as a page that has broken.
 */
export default function Loading() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6" aria-busy="true">
      <p role="status" className="sr-only">
        Loading the simulated world
      </p>

      <div className="animate-pulse">
        <div className="h-2.5 w-28 rounded-xs bg-paper-sunken" />
        <div className="mt-3 h-7 w-2/3 max-w-lg rounded-xs bg-paper-sunken" />
        <div className="mt-2.5 h-3 w-full max-w-2xl rounded-xs bg-paper-sunken" />

        <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="rounded-sm border border-rule bg-paper-raised px-4 py-3.5">
              <div className="h-2.5 w-24 rounded-xs bg-paper-sunken" />
              <div className="mt-3 h-6 w-32 rounded-xs bg-paper-sunken" />
              <div className="mt-3 h-2.5 w-full rounded-xs bg-paper-sunken" />
            </div>
          ))}
        </div>

        <div className="mt-8 rounded-sm border border-rule bg-paper-raised">
          <div className="border-b border-rule px-4 py-3">
            <div className="h-3.5 w-40 rounded-xs bg-paper-sunken" />
          </div>
          <div className="divide-y divide-rule">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-3">
                <div className="h-2.5 w-1/4 rounded-xs bg-paper-sunken" />
                <div className="h-2.5 w-1/3 rounded-xs bg-paper-sunken" />
                <div className="ml-auto h-2.5 w-16 rounded-xs bg-paper-sunken" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
