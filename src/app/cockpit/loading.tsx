/**
 * Cockpit skeleton.
 *
 * Deliberately the shape of the board it precedes — a masthead line, a grid of
 * tiles, a closing-windows rail, then eight columns — so a slow render reads as
 * furniture arriving rather than as a page that has broken. Nothing here is a
 * spinner: a spinner tells the reader that something is happening, and this
 * tells them what.
 */
export default function CockpitLoading() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6" aria-busy="true">
      <p role="status" className="sr-only">
        Loading the pipeline board
      </p>

      <div className="animate-pulse">
        <div className="h-2.5 w-32 rounded-xs bg-paper-sunken" />
        <div className="mt-3 h-8 w-64 rounded-xs bg-paper-sunken" />
        <div className="mt-3 h-3 w-full max-w-2xl rounded-xs bg-paper-sunken" />

        {/* stat strip */}
        <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="rounded-sm border border-rule bg-paper-raised px-4 py-3.5">
              <div className="h-2.5 w-24 rounded-xs bg-paper-sunken" />
              <div className="mt-3 h-6 w-28 rounded-xs bg-paper-sunken" />
              <div className="mt-3 h-2.5 w-full rounded-xs bg-paper-sunken" />
            </div>
          ))}
        </div>

        {/* closing windows rail */}
        <div className="mt-10 rounded-sm border border-rule bg-paper-raised">
          <div className="h-1 w-full bg-paper-sunken" />
          <div className="border-b border-rule px-4 py-3">
            <div className="h-2.5 w-28 rounded-xs bg-paper-sunken" />
            <div className="mt-2 h-4 w-56 rounded-xs bg-paper-sunken" />
          </div>
          <div className="divide-y divide-rule px-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="py-3">
                <div className="flex items-baseline justify-between gap-4">
                  <div className="h-3 w-40 rounded-xs bg-paper-sunken" />
                  <div className="h-3 w-12 rounded-xs bg-paper-sunken" />
                </div>
                <div className="mt-2 h-1.5 w-full rounded-xs bg-paper-sunken" />
                <div className="mt-2 h-2.5 w-2/3 rounded-xs bg-paper-sunken" />
              </div>
            ))}
          </div>
        </div>

        {/* the board */}
        <div className="mt-10 h-4 w-72 rounded-xs bg-paper-sunken" />
        <div className="mt-4 w-full max-w-full overflow-x-hidden">
          <div className="flex min-w-max items-start gap-3">
            {[0, 1, 2, 3, 4, 5, 6, 7].map((column) => (
              <div
                key={column}
                className="flex w-[17.5rem] shrink-0 flex-col rounded-sm border border-rule"
              >
                <div className="border-b border-rule px-3 py-2.5">
                  <div className="h-3 w-28 rounded-xs bg-paper-sunken" />
                  <div className="mt-2 h-2.5 w-36 rounded-xs bg-paper-sunken" />
                </div>
                <div className="flex flex-col gap-2 p-2">
                  {[0, 1].map((card) => (
                    <div
                      key={card}
                      className="rounded-sm border border-rule bg-paper-raised px-3 py-2.5"
                    >
                      <div className="h-3 w-4/5 rounded-xs bg-paper-sunken" />
                      <div className="mt-2 h-2.5 w-3/5 rounded-xs bg-paper-sunken" />
                      <div className="mt-3 h-1.5 w-full rounded-xs bg-paper-sunken" />
                      <div className="mt-3 flex items-baseline justify-between gap-2">
                        <div className="h-4 w-16 rounded-xs bg-paper-sunken" />
                        <div className="h-2.5 w-14 rounded-xs bg-paper-sunken" />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
