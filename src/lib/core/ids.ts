/**
 * Branded entity ids.
 *
 * Two rules, both load-bearing:
 *  1. Brands are compile-time only. They stop a SignerId being passed where an
 *     EventId belongs -- genuinely plausible in a solver that keys bitmasks by
 *     signer. There is deliberately NO runtime regex validation: in a demo, a
 *     thrown validation error turns an invisible wrong value into a dead route.
 *  2. Ids are prefixed and MUST NOT look like integers. Object.keys hoists
 *     integer-like keys to the front in ascending numeric order, which silently
 *     reorders any map keyed by id and breaks output determinism.
 */

declare const brand: unique symbol;
type Brand<T, B extends string> = T & { readonly [brand]: B };

export type SignerId = Brand<string, 'SignerId'>;
export type PropertyId = Brand<string, 'PropertyId'>;
export type EventId = Brand<string, 'EventId'>;
export type OpportunityId = Brand<string, 'OpportunityId'>;
export type ChannelId = Brand<string, 'ChannelId'>;
export type ItemId = Brand<string, 'ItemId'>;
export type RunnerId = Brand<string, 'RunnerId'>;
export type CaseId = Brand<string, 'CaseId'>;
export type LegId = Brand<string, 'LegId'>;
export type CompId = Brand<string, 'CompId'>;
export type ListingId = Brand<string, 'ListingId'>;
export type SetId = Brand<string, 'SetId'>;

export const ID_PREFIX = {
  signer: 'sgn_',
  property: 'prp_',
  event: 'evt_',
  opportunity: 'opp_',
  channel: 'chn_',
  item: 'itm_',
  runner: 'run_',
  case: 'cse_',
  leg: 'leg_',
  comp: 'cmp_',
  listing: 'lst_',
  set: 'set_',
} as const;

export const signerId = (s: string) => `${ID_PREFIX.signer}${s}` as SignerId;
export const propertyId = (s: string) => `${ID_PREFIX.property}${s}` as PropertyId;
export const eventId = (s: string) => `${ID_PREFIX.event}${s}` as EventId;
export const opportunityId = (s: string) => `${ID_PREFIX.opportunity}${s}` as OpportunityId;
export const channelId = (s: string) => `${ID_PREFIX.channel}${s}` as ChannelId;
export const itemId = (s: string) => `${ID_PREFIX.item}${s}` as ItemId;
export const runnerId = (s: string) => `${ID_PREFIX.runner}${s}` as RunnerId;
export const caseId = (s: string) => `${ID_PREFIX.case}${s}` as CaseId;
export const legId = (s: string) => `${ID_PREFIX.leg}${s}` as LegId;
export const compId = (s: string) => `${ID_PREFIX.comp}${s}` as CompId;
export const listingId = (s: string) => `${ID_PREFIX.listing}${s}` as ListingId;
export const setId = (s: string) => `${ID_PREFIX.set}${s}` as SetId;

/** The operator/house itself, as an item holder. Also the terminal location. */
export const HOME: RunnerId = 'run_home' as RunnerId;
/** A commercial courier -- an available holder between any two points. */
export const COURIER: RunnerId = 'run_courier' as RunnerId;

/** Used by the world contract check: no id may look like an integer. */
export function isIntegerLike(id: string): boolean {
  const body = id.includes('_') ? id.slice(id.indexOf('_') + 1) : id;
  return /^[0-9]+$/.test(body);
}
