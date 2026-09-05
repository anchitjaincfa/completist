/**
 * Intake skeleton.
 *
 * Shaped like the wizard rather than like a spinner: a masthead, the worked
 * example strip, then six stacked step cards. A page that is about to ask six
 * questions should not first look like a page that has broken.
 *
 * The report route renders under this same boundary, and the report is the slow
 * one — it runs a full valuation, a completability pass, the do-no-harm gate,
 * and a planner that solves the route, sweeps a cost-versus-date frontier and
 * re-solves once per signature for the contingency table.
 */
export default function IntakeLoading() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6" aria-busy="true">
      <p role="status" className="sr-only">
        Running the valuation, the do-no-harm gate and the planner
      </p>

      <div className="animate-pulse">
        <div className="h-2.5 w-20 rounded-xs bg-paper-sunken" />
        <div className="mt-3 h-8 w-3/4 max-w-lg rounded-xs bg-paper-sunken" />
        <div className="mt-3 h-3 w-full max-w-2xl rounded-xs bg-paper-sunken" />
        <div className="mt-1.5 h-3 w-5/6 max-w-2xl rounded-xs bg-paper-sunken" />

        <div className="mt-6 rounded-sm border border-rule bg-paper-raised px-4 py-4">
          <div className="h-3.5 w-44 rounded-xs bg-paper-sunken" />
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {[0, 1].map((i) => (
              <div key={i} className="rounded-sm border border-rule px-3 py-3">
                <div className="h-3 w-2/3 rounded-xs bg-paper-sunken" />
                <div className="mt-2.5 h-2.5 w-full rounded-xs bg-paper-sunken" />
                <div className="mt-1.5 h-2.5 w-4/5 rounded-xs bg-paper-sunken" />
                <div className="mt-3 h-7 w-32 rounded-xs bg-paper-sunken" />
              </div>
            ))}
          </div>
        </div>

        <div className="mt-8 flex flex-col gap-4">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="rounded-sm border border-rule bg-paper-raised">
              <div className="flex items-center justify-between border-b border-rule px-4 py-3">
                <div className="h-3.5 w-56 rounded-xs bg-paper-sunken" />
                <div className="h-3 w-16 rounded-xs bg-paper-sunken" />
              </div>
              <div className="px-4 py-4">
                <div className="h-2.5 w-full rounded-xs bg-paper-sunken" />
                <div className="mt-1.5 h-2.5 w-11/12 rounded-xs bg-paper-sunken" />
                <div className="mt-4 grid gap-2 sm:grid-cols-2">
                  {[0, 1, 2, 3].map((j) => (
                    <div key={j} className="h-11 rounded-sm border border-rule bg-paper-sunken" />
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
