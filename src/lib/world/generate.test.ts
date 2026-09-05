/**
 * WORLD CONTRACT CHECKS.
 *
 * These are not "tests for the generator". They are the contract every other
 * agent in this repo builds against: referential integrity, id shape, ordering
 * discipline, and the presence of the six failure stories the product exists
 * to explain. A generator that produced only successful cases would demo well
 * and teach nothing, so "at least a fifth of the book lost money" is asserted
 * here rather than left to editorial discipline.
 */

import { describe, expect, it } from 'vitest';
import { isIntegerLike } from '../core/ids';
import type {
  Case, CaseEventKind, CaseOutcome, Item, SignatureCell, SignerStatus, World,
} from '../domain/types';
import { DO_NO_HARM_ACTOR, FAILURE_OUTCOMES, generateWorld } from './generate';
import { WORLD_SEED, world } from './index';

const SEED = WORLD_SEED;

/** Every id string the world contains, id fields only. */
function allIds(w: World): string[] {
  const ids: string[] = [];
  for (const s of w.signers) ids.push(s.id);
  for (const p of w.properties) ids.push(p.id);
  for (const s of w.sets) ids.push(s.id);
  for (const c of w.channels) ids.push(c.id);
  for (const e of w.events) ids.push(e.id);
  for (const win of w.windows) ids.push(win.id);
  for (const r of w.runners) ids.push(r.id);
  for (const c of w.comps) ids.push(c.id);
  for (const l of w.listings) ids.push(l.id);
  for (const i of w.items) ids.push(i.id);
  for (const c of w.cases) ids.push(c.id);
  return ids;
}

const kindsOf = (c: Case): Set<CaseEventKind> => new Set(c.events.map((e) => e.kind));

const itemsById = new Map<string, Item>(world.items.map((i) => [i.id, i]));
const signersById = new Map(world.signers.map((s) => [s.id, s]));
const setsById = new Map(world.sets.map((s) => [s.id, s]));

const taintedCells = (item: Item): SignatureCell[] =>
  item.cells.filter((cell) => cell.presence === 'PRESENT_TAINTED');

function isFailure(c: Case): boolean {
  if (c.outcome !== null && (FAILURE_OUTCOMES as readonly CaseOutcome[]).includes(c.outcome)) {
    return true;
  }
  // A sale can still be a loss. Outcome alone does not say so; the ledger does.
  return c.outcome === 'SOLD'
    && c.events.some((e) => e.kind === 'SETTLED' && (e.amountCents ?? 0) < 0);
}

describe('determinism', () => {
  it('produces a byte-identical world for the same seed', () => {
    expect(generateWorld(SEED)).toEqual(generateWorld(SEED));
    expect(JSON.stringify(generateWorld(SEED))).toBe(JSON.stringify(generateWorld(SEED)));
  });

  it('produces a different world for a different seed', () => {
    expect(JSON.stringify(generateWorld(SEED))).not.toBe(JSON.stringify(generateWorld(SEED + 1)));
  });

  it('does not depend on the wall clock', () => {
    expect(world.now).toBe(generateWorld(SEED).now);
  });
});

describe('id discipline', () => {
  it('has no integer-like id anywhere', () => {
    const offenders = allIds(world).filter(isIntegerLike);
    expect(offenders).toEqual([]);
  });

  it('has no duplicate id within any collection', () => {
    // Checked per collection, not globally: a SigningWindow deliberately
    // shares its id with the ConventionEvent it belongs to, because
    // Opportunity.eventId is a foreign key with no null branch.
    const collections: Array<readonly { readonly id: string }[]> = [
      world.signers, world.properties, world.sets, world.channels, world.events,
      world.windows, world.runners, world.comps, world.listings, world.items, world.cases,
    ];
    for (const rows of collections) {
      const ids = rows.map((r) => r.id);
      expect(new Set(ids).size, ids[0]).toBe(ids.length);
    }
  });

  it('prefixes every id', () => {
    expect(allIds(world).filter((id) => !id.includes('_'))).toEqual([]);
  });
});

describe('referential integrity', () => {
  it('resolves every property roster member', () => {
    for (const property of world.properties) {
      for (const id of property.roster) {
        expect(signersById.has(id), `${property.id} roster: ${id}`).toBe(true);
      }
    }
  });

  it('resolves every set member and keeps it inside the property roster', () => {
    for (const recognized of world.sets) {
      const property = world.properties.find((p) => p.id === recognized.propertyId);
      expect(property, recognized.id).toBeDefined();
      const roster = new Set(property!.roster);
      for (const id of recognized.members) {
        expect(signersById.has(id), `${recognized.id} member: ${id}`).toBe(true);
        expect(roster.has(id), `${recognized.id} member outside roster: ${id}`).toBe(true);
      }
    }
  });

  it('keeps every item cell inside its property roster', () => {
    for (const item of world.items) {
      const property = world.properties.find((p) => p.id === item.propertyId);
      expect(property, item.id).toBeDefined();
      const roster = new Set(property!.roster);
      for (const cell of item.cells) {
        expect(roster.has(cell.signerId), `${item.id} cell: ${cell.signerId}`).toBe(true);
      }
    }
  });

  it('resolves every case item and set', () => {
    for (const c of world.cases) {
      expect(itemsById.has(c.itemId), `${c.id} item`).toBe(true);
      expect(setsById.has(c.setId), `${c.id} set`).toBe(true);
    }
  });

  it('resolves every signer offer and every window channel', () => {
    const channels = new Set(world.channels.map((c) => c.id));
    for (const window of world.windows) {
      expect(channels.has(window.channelId), `${window.id} channel`).toBe(true);
      for (const offer of window.offers) {
        expect(signersById.has(offer.signerId), `${window.id} offer: ${offer.signerId}`).toBe(true);
      }
    }
  });

  it('resolves every exclusiveTo channel', () => {
    const channels = new Set(world.channels.map((c) => c.id));
    for (const signer of world.signers) {
      if (signer.exclusiveTo === null) continue;
      expect(channels.has(signer.exclusiveTo), `${signer.id} exclusiveTo`).toBe(true);
    }
  });

  it('gives every window a matching event row', () => {
    const events = new Set(world.events.map((e) => e.id));
    for (const window of world.windows) {
      expect(events.has(window.id), `${window.id} event`).toBe(true);
    }
  });

  it('resolves every case event signer and runner reference', () => {
    const runners = new Set(world.runners.map((r) => r.id));
    for (const c of world.cases) {
      for (const e of c.events) {
        if (e.signerId !== null) expect(signersById.has(e.signerId), e.idempotencyKey).toBe(true);
        if (e.runnerId !== null) expect(runners.has(e.runnerId), e.idempotencyKey).toBe(true);
      }
    }
  });
});

describe('offer feasibility', () => {
  it('never quotes a fee for a signature that cannot be obtained', () => {
    const channelKind = new Map(world.channels.map((c) => [c.id, c.kind]));
    for (const window of world.windows) {
      for (const offer of window.offers) {
        const signer = signersById.get(offer.signerId)!;
        expect(signer.status, `${window.id}/${signer.id}`).not.toBe('DECEASED');
        expect(signer.status, `${window.id}/${signer.id}`).not.toBe('RETIRED');
        if (signer.windowClosedOn !== null) {
          expect(signer.windowClosedOn, `${window.id}/${signer.id}`)
            .toBeGreaterThanOrEqual(window.openDay);
        }
        if (signer.exclusiveTo !== null) {
          expect(window.channelId, `${window.id}/${signer.id}`).toBe(signer.exclusiveTo);
        }
        if (signer.status === 'PRIVATE_ONLY') {
          expect(channelKind.get(window.channelId), `${window.id}/${signer.id}`)
            .toBe('PRIVATE_SIGNING');
        }
      }
    }
  });
});

describe('ledger integrity', () => {
  it('numbers every case ledger from 1, strictly increasing', () => {
    for (const c of world.cases) {
      expect(c.events.length, c.id).toBeGreaterThan(0);
      c.events.forEach((e, index) => {
        expect(e.seq, `${c.id} seq at ${index}`).toBe(index + 1);
        expect(e.caseId, `${c.id} back-reference`).toBe(c.id);
      });
    }
  });

  it('keeps idempotency keys unique across the whole world', () => {
    const keys = world.cases.flatMap((c) => c.events.map((e) => e.idempotencyKey));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('never moves a ledger backwards in time', () => {
    for (const c of world.cases) {
      let previous = c.events[0].day;
      for (const e of c.events) {
        expect(e.day, `${c.id} ${e.idempotencyKey}`).toBeGreaterThanOrEqual(previous);
        previous = e.day;
      }
      expect(c.events[0].day, `${c.id} opens`).toBe(c.openedOn);
    }
  });
});

describe('the failure stories', () => {
  it('keeps at least a fifth of the book in the failure column', () => {
    const failures = world.cases.filter(isFailure);
    expect(failures.length / world.cases.length).toBeGreaterThanOrEqual(0.2);
  });

  it('contains a deal that lost money', () => {
    const lost = world.cases.filter(
      (c) => c.outcome === 'WRITTEN_OFF'
        || (c.outcome === 'SOLD'
          && c.events.some((e) => e.kind === 'SETTLED' && (e.amountCents ?? 0) < 0)),
    );
    expect(lost.length).toBeGreaterThan(0);
    // Both shapes must exist: a write-off at triage and a completed sale that
    // still lost. They fail for different reasons and teach different lessons.
    expect(lost.some((c) => c.outcome === 'WRITTEN_OFF')).toBe(true);
    expect(lost.some((c) => c.outcome === 'SOLD')).toBe(true);
  });

  it('contains a forgery discovered at triage', () => {
    const forgeries = world.cases.filter((c) => {
      const item = itemsById.get(c.itemId);
      return item !== undefined
        && taintedCells(item).length > 0
        && kindsOf(c).has('TRIAGE_RESULT');
    });
    expect(forgeries.length).toBeGreaterThan(0);
    // A taint is unremovable, so the case cannot have ended in a clean sale.
    expect(forgeries.every((c) => c.outcome !== 'SOLD')).toBe(true);
  });

  it('contains a runner who went dark with an item', () => {
    const dark = world.cases.filter(
      (c) => kindsOf(c).has('RUNNER_WENT_DARK') && c.outcome === 'LOST_IN_TRANSIT',
    );
    expect(dark.length).toBeGreaterThan(0);
    // The runner must be named on the event, and must be one with a record
    // that made the choice a real decision rather than bad luck.
    const event = dark[0].events.find((e) => e.kind === 'RUNNER_WENT_DARK')!;
    expect(event.runnerId).not.toBeNull();
    const runner = world.runners.find((r) => r.id === event.runnerId)!;
    expect(runner.incidents).toBeGreaterThan(0);
  });

  it('contains a convention cancelled two weeks out', () => {
    const cancelled = world.cases.filter(
      (c) => kindsOf(c).has('EVENT_CANCELLED') && kindsOf(c).has('PLAN_INVALIDATED'),
    );
    expect(cancelled.length).toBeGreaterThan(0);
    // The world must still carry the cancelled window, because Case Replay
    // reconstructs the plan that existed before the notice.
    expect(world.windows.some((w) => w.cancelledAsOf !== null)).toBe(true);
    const dead = world.windows.find((w) => w.cancelledAsOf !== null)!;
    expect(dead.cancelledAsOf!).toBeLessThan(dead.openDay);
  });

  it('contains an item made permanently incomplete by a death mid-pipeline', () => {
    const orphaned = world.cases.filter((c) => {
      const recognized = setsById.get(c.setId);
      if (recognized === undefined || c.outcome === null) return false;
      return recognized.members.some((id) => {
        const signer = signersById.get(id);
        return signer !== undefined
          && signer.status === 'DECEASED'
          && signer.windowClosedOn !== null
          && signer.windowClosedOn > c.openedOn
          && signer.windowClosedOn <= world.now;
      });
    });
    expect(orphaned.length).toBeGreaterThan(0);
    expect(kindsOf(orphaned[0]).has('PLAN_INVALIDATED')).toBe(true);
  });

  it('contains a completion correctly vetoed by the harm guard', () => {
    const vetoed = world.cases.filter(
      (c) => c.outcome === 'SOLD_AS_IS' && c.events.some((e) => e.actor === DO_NO_HARM_ACTOR),
    );
    expect(vetoed.length).toBeGreaterThan(0);
    // The veto must land before the item is listed, not as a retrospective note.
    const veto = vetoed[0].events.findIndex((e) => e.actor === DO_NO_HARM_ACTOR);
    const listed = vetoed[0].events.findIndex((e) => e.kind === 'LISTED');
    expect(veto).toBeLessThan(listed);
  });
});

describe('shape and scale', () => {
  it('carries enough world to be worth planning against', () => {
    expect(world.properties.length).toBe(8);
    expect(world.signers.length).toBeGreaterThanOrEqual(45);
    expect(world.sets.length).toBeGreaterThanOrEqual(20);
    expect(world.channels.length).toBeGreaterThanOrEqual(6);
    expect(world.windows.length).toBeGreaterThanOrEqual(24);
    expect(world.runners.length).toBeGreaterThanOrEqual(14);
    expect(world.comps.length).toBeGreaterThanOrEqual(85);
    expect(world.listings.length).toBeGreaterThanOrEqual(20);
    expect(world.items.length).toBeGreaterThanOrEqual(28);
    expect(world.cases.length).toBeGreaterThanOrEqual(20);
  });

  it('holds the lifecycle states the completability thesis needs', () => {
    const statuses = new Set(world.signers.map((s) => s.status));
    const required: readonly SignerStatus[] = [
      'DECEASED', 'RETIRED', 'EXCLUSIVE_ONLY', 'HEALTH_LIMITED', 'PRIVATE_ONLY',
    ];
    for (const status of required) {
      expect(statuses.has(status), status).toBe(true);
    }
    // Two exclusives on DIFFERENT channels: that collision is the whole
    // reason a single-channel plan can be infeasible at any budget.
    const exclusives = world.signers
      .filter((s) => s.status === 'EXCLUSIVE_ONLY' && s.exclusiveTo !== null)
      .map((s) => s.exclusiveTo!);
    expect(new Set(exclusives).size).toBeGreaterThanOrEqual(2);
  });

  it('holds the item conditions the valuation model has to price', () => {
    expect(world.items.some((i) => taintedCells(i).length > 0)).toBe(true);
    expect(world.items.some((i) => i.personalised)).toBe(true);
    expect(world.items.some((i) => i.placement === 'CROWDED_CORNER')).toBe(true);
    // Near-miss cases are the product's whole subject: one position short of
    // a RECOGNISED SET, which is not the same as one short of the credit list.
    const nearMiss = world.cases.filter((c) => {
      const item = itemsById.get(c.itemId);
      const recognized = setsById.get(c.setId);
      if (item === undefined || recognized === undefined) return false;
      const present = new Set(
        item.cells.filter((cell) => cell.presence !== 'ABSENT').map((cell) => cell.signerId),
      );
      return recognized.members.filter((id) => !present.has(id)).length === 1;
    });
    expect(nearMiss.length).toBeGreaterThanOrEqual(4);
  });

  it('stays small enough to ship in a payload', () => {
    expect(JSON.stringify(world).length).toBeLessThan(512_000);
  });
});
