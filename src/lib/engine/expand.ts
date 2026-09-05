/**
 * EXPANSION.
 *
 * Turns base signing windows into fixed, half-open Opportunity instances.
 *
 * This is a separate pure pass UPSTREAM of the solver, deliberately not baked
 * into the world file. Baking it in looked simpler but collided with three
 * other decisions at once: a sandbox SET_FEE would have had to patch N derived
 * instances (and two agents would patch at two different levels); derived
 * instance ids would have become a public API under the id-stability check, so
 * expansion granularity could never change again; and expanding mail-in windows
 * at week granularity over a 14-month horizon is a 4-50x multiplier on data
 * that is 100% derived, which is a serious run at the world size budget.
 *
 * The requirement was only ever that *the solver* never chooses a date. This
 * satisfies it exactly, and keeps the authored world small and auditable.
 */

import type { EpochDay, Slot } from '../core/time';
import { AM, PM, slotOf, addDays } from '../core/time';
import type { Channel, Opportunity, SigningWindow, World } from '../domain/types';
import type { OpportunityId } from '../core/ids';
import { opportunityId } from '../core/ids';
import { sorted, chain, byNumber, byString } from '../core/order';

/** Mail-in windows expand at this granularity. */
const MAIL_IN_STEP_DAYS = 7;

export interface ExpandInput {
  readonly windows: readonly SigningWindow[];
  readonly channels: readonly Channel[];
  readonly asOf: EpochDay;
  readonly horizonDays: number;
}

/**
 * Convention days occupy the MORNING slot and private signings the AFTERNOON.
 * That is what makes a same-day, same-city convention floor and evening private
 * signing legally combinable while two convention days cannot overlap. At day
 * granularity the feasibility predicate would reduce to `D >= D` and the object
 * would attend both simultaneously -- and teleport between cities if same-city
 * transit rounded to zero.
 */
function slotsFor(kind: Channel['kind'], day: EpochDay): { start: Slot; end: Slot } {
  if (kind === 'PRIVATE_SIGNING') {
    return { start: slotOf(day, PM), end: slotOf(day, PM) + 1 };
  }
  return { start: slotOf(day, AM), end: slotOf(day, AM) + 1 };
}

export function expand(input: ExpandInput): readonly Opportunity[] {
  const { windows, channels, asOf, horizonDays } = input;
  const channelById = new Map(channels.map((c) => [c.id as string, c]));
  const horizonEnd = addDays(asOf, horizonDays);
  const out: Opportunity[] = [];

  for (const w of windows) {
    // A window the world did not know about yet must not appear -- this is what
    // lets Case Replay reconstruct a past world by passing a past asOf.
    if (w.knownAsOf > asOf) continue;
    if (w.cancelledAsOf !== null && w.cancelledAsOf <= asOf) continue;
    if (w.closeDay < asOf || w.openDay > horizonEnd) continue;

    const channel = channelById.get(w.channelId as string);
    if (!channel) continue;

    if (w.flexible) {
      // Mail-in: the item is occupied from ship until it comes back. Each
      // instance is a distinct, fully determined interval.
      for (let d = w.openDay; d <= w.closeDay; d += MAIL_IN_STEP_DAYS) {
        if (d < asOf) continue;
        const returnDay = addDays(d, w.processingDays);
        if (returnDay > horizonEnd) break;
        out.push({
          id: opportunityId(`${w.id}-w${Math.floor((d - w.openDay) / MAIL_IN_STEP_DAYS)}`) as OpportunityId,
          eventId: w.id,
          channelId: w.channelId,
          label: `${channel.name} — ship by ${d}`,
          city: w.city,
          startSlot: slotOf(d, AM),
          endSlot: slotOf(returnDay, AM),
          // Turnaround is already inside the occupied interval.
          processingSlots: 0,
          admissionCents: w.admissionCents,
          offers: w.offers,
          eventHazardPpm: w.eventHazardPpm,
        });
      }
    } else {
      for (let day = w.openDay; day <= w.closeDay; day = addDays(day, 1)) {
        if (day < asOf || day > horizonEnd) continue;
        const { start, end } = slotsFor(channel.kind, day);
        out.push({
          id: opportunityId(`${w.id}-d${day - w.openDay}`) as OpportunityId,
          eventId: w.id,
          channelId: w.channelId,
          label: `${channel.name} — day ${day - w.openDay + 1}`,
          city: w.city,
          startSlot: start,
          endSlot: end,
          processingSlots: w.processingDays * 2,
          admissionCents: w.admissionCents,
          offers: w.offers,
          eventHazardPpm: w.eventHazardPpm,
        });
      }
    }
  }

  // Total order. The id tiebreak is what makes the solver's choice reproducible
  // when two opportunities are otherwise identical.
  return sorted(
    out,
    chain(
      byNumber<Opportunity>((o) => o.startSlot),
      byNumber<Opportunity>((o) => o.endSlot),
      byString<Opportunity>((o) => o.id as string),
    ),
  );
}

/** Convenience wrapper over a whole world with no overlay applied. */
export function expandWorld(world: World, asOf: EpochDay, horizonDays = 420): readonly Opportunity[] {
  return expand({ windows: world.windows, channels: world.channels, asOf, horizonDays });
}
