'use client';

/**
 * The what-if sandbox — the only client component on the planner.
 *
 * It does NOT re-implement the engine. It builds a typed op, appends it to the
 * scenario already in the URL, and navigates. The server re-runs `caseDetail`
 * with the overlay applied and the whole page — verdict, plans, itinerary,
 * frontier, contingencies, risk — re-solves from scratch. That is affordable
 * because the engine is pure and fast, and it is the reason a change here can
 * legitimately turn a FEASIBLE case into STRUCTURALLY_INFEASIBLE rather than
 * just greying out a row.
 *
 * The scenario lives entirely in `?sandbox=`. No row, no session, no TTL, and
 * sharing is a copy of the address bar: opening someone's link forks it,
 * because the next op appends to your copy of the list.
 */

import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';

import { cents } from '@/lib/core/money';
import { encodeScenario, type CaseParamOp, type Scenario, type WorldOp } from '@/lib/engine/overlay';
import { Badge, Button, cx } from '@/lib/ui/primitives';

/* The caps are the schema's, mirrored so the control disables itself instead of
 * building a scenario that `decodeScenario` would silently reject wholesale. */
const MAX_WORLD_OPS = 12;
const MAX_PARAM_OPS = 4;
const MAX_FEE_CENTS = 10_000_00;

const STATUSES = [
  { value: 'ACTIVE', label: 'Active — signs on the open circuit' },
  { value: 'EXCLUSIVE_ONLY', label: 'Exclusive only — one vendor, at any price' },
  { value: 'PRIVATE_ONLY', label: 'Private only — brokered sessions' },
  { value: 'HEALTH_LIMITED', label: 'Health limited — window closing' },
  { value: 'RETIRED', label: 'Retired — window closed' },
  { value: 'DECEASED', label: 'Deceased — window closed for good' },
] as const;

type Status = (typeof STATUSES)[number]['value'];

export interface SandboxOffer {
  readonly signerId: string;
  readonly name: string;
  readonly feeCents: number;
}

export interface SandboxEvent {
  readonly eventId: string;
  readonly label: string;
  readonly offers: readonly SandboxOffer[];
}

export interface SandboxSigner {
  readonly id: string;
  readonly name: string;
  readonly status: string;
}

type OpKind = 'CANCEL_EVENT' | 'SET_SIGNER_STATUS' | 'SET_FEE' | 'SET_DEADLINE' | 'SET_BUDGET';

const FIELD =
  'h-9 w-full rounded-xs border border-rule-strong bg-paper px-2 text-sm text-ink ' +
  'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus';

const LABEL = 'font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase';

export function Sandbox({
  scenario,
  descriptions,
  events,
  signers,
  deadlineDay,
  budgetCents,
  now,
}: {
  readonly scenario: Scenario;
  readonly descriptions: readonly string[];
  readonly events: readonly SandboxEvent[];
  readonly signers: readonly SandboxSigner[];
  readonly deadlineDay: number;
  readonly budgetCents: number;
  readonly now: number;
}) {
  const router = useRouter();
  const pathname = usePathname();

  const hasEvents = events.length > 0;
  const [kind, setKind] = useState<OpKind>(hasEvents ? 'CANCEL_EVENT' : 'SET_SIGNER_STATUS');
  const [eventId, setEventId] = useState(events[0]?.eventId ?? '');
  const [signerId, setSignerId] = useState(signers[0]?.id ?? '');
  const [feeSignerId, setFeeSignerId] = useState(events[0]?.offers[0]?.signerId ?? '');
  const [status, setStatus] = useState<Status>('RETIRED');
  const [feeDollars, setFeeDollars] = useState('600');
  const [deadlineDays, setDeadlineDays] = useState(String(deadlineDay - now));
  const [budgetDollars, setBudgetDollars] = useState(String(Math.round(budgetCents / 100)));

  // Derived rather than synced: a stale selection falls back to the first valid
  // option instead of leaving the form in a state the engine cannot read.
  const activeEvent = events.find((e) => e.eventId === eventId) ?? events[0] ?? null;
  const activeOffer =
    activeEvent?.offers.find((o) => o.signerId === feeSignerId) ?? activeEvent?.offers[0] ?? null;

  const worldFull = scenario.world.length >= MAX_WORLD_OPS;
  const paramsFull = scenario.params.length >= MAX_PARAM_OPS;
  const isParamOp = kind === 'SET_DEADLINE' || kind === 'SET_BUDGET';
  const blocked =
    (isParamOp && paramsFull) ||
    (!isParamOp && worldFull) ||
    ((kind === 'CANCEL_EVENT' || kind === 'SET_FEE') && activeEvent === null) ||
    (kind === 'SET_SIGNER_STATUS' && signers.length === 0);

  function navigate(next: Scenario) {
    const empty = next.world.length === 0 && next.params.length === 0;
    router.push(empty ? pathname : `${pathname}?sandbox=${encodeScenario(next)}`);
  }

  function withWorld(op: WorldOp) {
    navigate({ ...scenario, world: [...scenario.world, op] });
  }

  function withParam(op: CaseParamOp) {
    navigate({ ...scenario, params: [...scenario.params, op] });
  }

  function apply() {
    if (blocked) return;
    switch (kind) {
      case 'CANCEL_EVENT':
        if (activeEvent) withWorld({ op: 'CANCEL_EVENT', eventId: activeEvent.eventId });
        return;
      case 'SET_SIGNER_STATUS':
        withWorld({ op: 'SET_SIGNER_STATUS', signerId, status });
        return;
      case 'SET_FEE': {
        if (!activeEvent || !activeOffer) return;
        const raw = cents(Number(feeDollars) || 0);
        const clamped = Math.max(0, Math.min(MAX_FEE_CENTS, Math.trunc(raw)));
        withWorld({
          op: 'SET_FEE',
          eventId: activeEvent.eventId,
          signerId: activeOffer.signerId,
          feeCents: clamped,
        });
        return;
      }
      case 'SET_DEADLINE':
        withParam({ op: 'SET_DEADLINE', day: now + Math.trunc(Number(deadlineDays) || 0) });
        return;
      case 'SET_BUDGET':
        withParam({
          op: 'SET_BUDGET',
          cents: Math.max(0, Math.trunc(cents(Number(budgetDollars) || 0))),
        });
        return;
    }
  }

  function removeAt(index: number) {
    // `describeScenario` walks world ops then param ops, so the chip index maps
    // back onto the two lists by that same order.
    if (index < scenario.world.length) {
      navigate({ ...scenario, world: scenario.world.filter((_, i) => i !== index) });
    } else {
      const j = index - scenario.world.length;
      navigate({ ...scenario, params: scenario.params.filter((_, i) => i !== j) });
    }
  }

  return (
    <div className="rounded-sm border border-rule bg-paper-raised">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-rule px-4 py-3">
        <h3 className="font-display text-base leading-tight font-semibold text-ink">
          Change one thing and re-solve
        </h3>
        {descriptions.length > 0 ? (
          <Button variant="ghost" size="sm" onClick={() => router.push(pathname)}>
            Reset to the real world
          </Button>
        ) : (
          <span className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
            Unmodified
          </span>
        )}
      </div>

      {descriptions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-rule bg-paper-sunken px-4 py-3">
          <span className={LABEL}>In effect</span>
          {descriptions.map((text, i) => (
            <span
              key={`${text}-${i}`}
              className="inline-flex items-center gap-1.5 rounded-xs border border-accent/40 bg-accent-soft px-2 py-0.5 text-xs text-ink"
            >
              {text}
              <button
                type="button"
                onClick={() => removeAt(i)}
                aria-label={`Undo: ${text}`}
                className="text-ink-faint hover:text-negative"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      ) : null}

      <form
        className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <div>
          <label htmlFor="sandbox-op" className={LABEL}>
            Change
          </label>
          <select
            id="sandbox-op"
            className={cx(FIELD, 'mt-1')}
            value={kind}
            onChange={(e) => setKind(e.target.value as OpKind)}
          >
            <option value="CANCEL_EVENT" disabled={!hasEvents}>
              Cancel an event on this plan
            </option>
            <option value="SET_SIGNER_STATUS">Change a signer&rsquo;s status</option>
            <option value="SET_FEE" disabled={!hasEvents}>
              Bump a signing fee
            </option>
            <option value="SET_DEADLINE">Move the deadline</option>
            <option value="SET_BUDGET">Change the budget</option>
          </select>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {kind === 'CANCEL_EVENT' ? (
            <div className="sm:col-span-2">
              <label htmlFor="sandbox-event" className={LABEL}>
                Event
              </label>
              <select
                id="sandbox-event"
                className={cx(FIELD, 'mt-1')}
                value={activeEvent?.eventId ?? ''}
                onChange={(e) => setEventId(e.target.value)}
              >
                {events.map((e) => (
                  <option key={e.eventId} value={e.eventId}>
                    {e.label}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {kind === 'SET_SIGNER_STATUS' ? (
            <>
              <div>
                <label htmlFor="sandbox-signer" className={LABEL}>
                  Signer
                </label>
                <select
                  id="sandbox-signer"
                  className={cx(FIELD, 'mt-1')}
                  value={signerId}
                  onChange={(e) => setSignerId(e.target.value)}
                >
                  {signers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="sandbox-status" className={LABEL}>
                  New status
                </label>
                <select
                  id="sandbox-status"
                  className={cx(FIELD, 'mt-1')}
                  value={status}
                  onChange={(e) => setStatus(e.target.value as Status)}
                >
                  {STATUSES.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : null}

          {kind === 'SET_FEE' ? (
            <>
              <div>
                <label htmlFor="sandbox-fee-event" className={LABEL}>
                  Event
                </label>
                <select
                  id="sandbox-fee-event"
                  className={cx(FIELD, 'mt-1')}
                  value={activeEvent?.eventId ?? ''}
                  onChange={(e) => setEventId(e.target.value)}
                >
                  {events.map((e) => (
                    <option key={e.eventId} value={e.eventId}>
                      {e.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="sandbox-fee-signer" className={LABEL}>
                    Signer
                  </label>
                  <select
                    id="sandbox-fee-signer"
                    className={cx(FIELD, 'mt-1')}
                    value={activeOffer?.signerId ?? ''}
                    onChange={(e) => setFeeSignerId(e.target.value)}
                  >
                    {(activeEvent?.offers ?? []).map((o) => (
                      <option key={o.signerId} value={o.signerId}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="sandbox-fee" className={LABEL}>
                    New fee ($)
                  </label>
                  <input
                    id="sandbox-fee"
                    type="number"
                    min={0}
                    max={MAX_FEE_CENTS / 100}
                    step={5}
                    className={cx(FIELD, 'mt-1 tnum')}
                    value={feeDollars}
                    onChange={(e) => setFeeDollars(e.target.value)}
                  />
                </div>
              </div>
            </>
          ) : null}

          {kind === 'SET_DEADLINE' ? (
            <div className="sm:col-span-2">
              <label htmlFor="sandbox-deadline" className={LABEL}>
                Deadline, in days from today
              </label>
              <input
                id="sandbox-deadline"
                type="number"
                step={7}
                className={cx(FIELD, 'mt-1 tnum')}
                value={deadlineDays}
                onChange={(e) => setDeadlineDays(e.target.value)}
              />
            </div>
          ) : null}

          {kind === 'SET_BUDGET' ? (
            <div className="sm:col-span-2">
              <label htmlFor="sandbox-budget" className={LABEL}>
                Budget ($)
              </label>
              <input
                id="sandbox-budget"
                type="number"
                min={0}
                step={50}
                className={cx(FIELD, 'mt-1 tnum')}
                value={budgetDollars}
                onChange={(e) => setBudgetDollars(e.target.value)}
              />
            </div>
          ) : null}
        </div>

        <Button type="submit" variant="primary" disabled={blocked}>
          Re-solve
        </Button>
      </form>

      <div className="flex flex-wrap items-center gap-2 border-t border-rule px-4 py-2.5 text-xs text-ink-muted">
        {worldFull || paramsFull ? (
          <Badge variant="caution">Op limit reached</Badge>
        ) : (
          <Badge variant="neutral">
            {scenario.world.length + scenario.params.length} of {MAX_WORLD_OPS + MAX_PARAM_OPS} ops
          </Badge>
        )}
        <span>
          Every change re-runs the solver on the server. Nothing is cached, nothing is stored, and
          the answer can legitimately become &ldquo;this can never be completed.&rdquo;
        </span>
      </div>
    </div>
  );
}
