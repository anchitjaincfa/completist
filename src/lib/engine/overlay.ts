/**
 * Sandbox overlays.
 *
 * A scenario is a short ORDERED LIST of typed, closed-union ops carried in the
 * URL -- not rows in a database. That choice removes tenancy, isolation, TTL
 * cleanup, row caps and provisioning from the build in one move, and it makes
 * sharing trivial: opening someone's link FORKS it, so there is nothing to
 * authorize and no id to enumerate.
 *
 * The ops are deliberately NOT signed. There is no secret store, rotating an
 * HMAC would break every previously shared link, and there is nothing to
 * protect -- the union is validated and forking is the whole security model.
 *
 * WorldOp and CaseParamOp are separate on purpose. The "may not modify
 * anything dated before now" rule exists so an overlay cannot rewrite settled
 * history, but it must NOT apply to case parameters: Case Replay's whole
 * premise is asking "what if the deadline had been last month".
 */

import { z } from 'zod';
import type { EpochDay } from '../core/time';
import type { World, SigningWindow, Signer, SignerStatus } from '../domain/types';
import { hashLabel } from '../core/rng';
import { sorted, byString } from '../core/order';

/* ------------------------------------------------------------------- ops */

export const worldOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('CANCEL_EVENT'), eventId: z.string() }),
  z.object({ op: z.literal('SET_SIGNER_STATUS'), signerId: z.string(),
             status: z.enum(['ACTIVE', 'EXCLUSIVE_ONLY', 'PRIVATE_ONLY',
                             'HEALTH_LIMITED', 'RETIRED', 'DECEASED']) }),
  z.object({ op: z.literal('SET_FEE'), eventId: z.string(), signerId: z.string(),
             feeCents: z.number().int().min(0).max(10_000_00) }),
  z.object({ op: z.literal('ADD_EVENT'), city: z.string().max(40),
             channelId: z.string(), openDay: z.number().int(),
             closeDay: z.number().int(),
             signerIds: z.array(z.string()).max(12),
             feeCents: z.number().int().min(0).max(10_000_00) }),
]);

export const caseParamOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('SET_DEADLINE'), day: z.number().int() }),
  z.object({ op: z.literal('SET_BUDGET'), cents: z.number().int().min(0) }),
]);

export const scenarioSchema = z.object({
  v: z.string(),
  world: z.array(worldOpSchema).max(12),
  params: z.array(caseParamOpSchema).max(4),
});

export type WorldOp = z.infer<typeof worldOpSchema>;
export type CaseParamOp = z.infer<typeof caseParamOpSchema>;
export type Scenario = z.infer<typeof scenarioSchema>;

export const EMPTY_SCENARIO: Scenario = { v: '', world: [], params: [] };

/* --------------------------------------------------------------- codec */

/** URL-safe base64 without padding. */
function b64urlEncode(s: string): string {
  const b = typeof Buffer !== 'undefined'
    ? Buffer.from(s, 'utf8').toString('base64')
    : btoa(unescape(encodeURIComponent(s)));
  return b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(s: string): string {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  return typeof Buffer !== 'undefined'
    ? Buffer.from(b, 'base64').toString('utf8')
    : decodeURIComponent(escape(atob(b)));
}

export function encodeScenario(sc: Scenario): string {
  return b64urlEncode(JSON.stringify(sc));
}

/** Never throws. A malformed link yields an empty scenario, not a dead route. */
export function decodeScenario(raw: string | undefined | null): Scenario {
  if (!raw) return EMPTY_SCENARIO;
  try {
    const parsed = scenarioSchema.safeParse(JSON.parse(b64urlDecode(raw)));
    return parsed.success ? parsed.data : EMPTY_SCENARIO;
  } catch {
    return EMPTY_SCENARIO;
  }
}

/**
 * Ids for sandbox-added entities are derived from the op's own CONTENT, not
 * from its index. An index-derived id changes when ops are reordered, which
 * changes the cache key and breaks any later op referencing the added event.
 */
export function sandboxEventId(op: Extract<WorldOp, { op: 'ADD_EVENT' }>): string {
  const canonical = `${op.city}|${op.channelId}|${op.openDay}|${op.closeDay}|${sorted(op.signerIds, byString((s) => s)).join(',')}|${op.feeCents}`;
  return `evt_sbx_${hashLabel(canonical).toString(36)}`;
}

/* ---------------------------------------------------------- application */

export interface OverlayResult {
  readonly windows: readonly SigningWindow[];
  readonly signers: readonly Signer[];
  /** Ops that no longer apply -- e.g. a link built against an older world.
   *  Surfaced to the user rather than silently dropped. */
  readonly staleOps: readonly string[];
}

/**
 * Applies world ops. Rejects anything touching the past: an overlay may patch
 * the FUTURE only, or a shared link could rewrite a settled case's history.
 */
export function applyWorldOps(
  world: World,
  ops: readonly WorldOp[],
  asOf: EpochDay,
): OverlayResult {
  const windows = new Map(world.windows.map((w) => [w.id as string, w]));
  const signers = new Map(world.signers.map((s) => [s.id as string, s]));
  const stale: string[] = [];

  for (const op of ops) {
    switch (op.op) {
      case 'CANCEL_EVENT': {
        const w = windows.get(op.eventId);
        if (!w) { stale.push(`Cancel "${op.eventId}": that event no longer exists.`); break; }
        if (w.openDay < asOf) { stale.push(`Cancel "${w.city}": already in the past.`); break; }
        windows.set(op.eventId, { ...w, cancelledAsOf: asOf });
        break;
      }
      case 'SET_SIGNER_STATUS': {
        const s = signers.get(op.signerId);
        if (!s) { stale.push(`Status change: signer no longer exists.`); break; }
        signers.set(op.signerId, {
          ...s,
          status: op.status as SignerStatus,
          windowClosedOn:
            op.status === 'RETIRED' || op.status === 'DECEASED' ? asOf : null,
        });
        break;
      }
      case 'SET_FEE': {
        const w = windows.get(op.eventId);
        if (!w) { stale.push(`Fee change: that event no longer exists.`); break; }
        if (w.openDay < asOf) { stale.push(`Fee change at "${w.city}": already in the past.`); break; }
        const offers = w.offers.map((o) =>
          (o.signerId as string) === op.signerId ? { ...o, feeCents: op.feeCents } : o,
        );
        windows.set(op.eventId, { ...w, offers });
        break;
      }
      case 'ADD_EVENT': {
        if (op.openDay < asOf) { stale.push('Added event starts in the past.'); break; }
        const id = sandboxEventId(op);
        const known = op.signerIds.filter((s) => signers.has(s));
        if (known.length === 0) { stale.push('Added event names no known signers.'); break; }
        windows.set(id, {
          id: id as SigningWindow['id'],
          channelId: op.channelId as SigningWindow['channelId'],
          city: op.city,
          openDay: op.openDay,
          closeDay: Math.max(op.openDay, op.closeDay),
          // Sandbox events are always FIXED interval. Allowing a flexible
          // window here would give the expansion pass a special case.
          flexible: false,
          processingDays: 0,
          admissionCents: 0,
          offers: known.map((s) => ({
            signerId: s as SigningWindow['offers'][number]['signerId'],
            feeCents: op.feeCents,
            formatSurchargeCents: 0,
          })),
          eventHazardPpm: 40_000,
          knownAsOf: asOf,
          cancelledAsOf: null,
        });
        break;
      }
    }
  }

  return {
    windows: sorted(Array.from(windows.values()), byString((w) => w.id as string)),
    signers: sorted(Array.from(signers.values()), byString((s) => s.id as string)),
    staleOps: stale,
  };
}

export function applyCaseParams(
  base: { deadlineDay: EpochDay; budgetCents: number },
  ops: readonly CaseParamOp[],
): { deadlineDay: EpochDay; budgetCents: number } {
  let out = { ...base };
  for (const op of ops) {
    if (op.op === 'SET_DEADLINE') out = { ...out, deadlineDay: op.day };
    else out = { ...out, budgetCents: op.cents };
  }
  return out;
}

/** Human-readable scenario summary for the sandbox UI. */
export function describeScenario(sc: Scenario): string[] {
  const out: string[] = [];
  for (const op of sc.world) {
    if (op.op === 'CANCEL_EVENT') out.push('Cancelled an event');
    else if (op.op === 'SET_SIGNER_STATUS') out.push(`Set a signer to ${op.status.toLowerCase().replace('_', ' ')}`);
    else if (op.op === 'SET_FEE') out.push('Changed a signing fee');
    else out.push(`Added an event in ${op.city}`);
  }
  for (const op of sc.params) {
    if (op.op === 'SET_DEADLINE') out.push('Moved the deadline');
    else out.push('Changed the budget');
  }
  return out;
}
