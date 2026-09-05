/**
 * The world, built once.
 *
 * Deliberately NOT marked `server-only`: the tests import this module, and a
 * `server-only` guard would make the one module that most needs a contract
 * test the one module a test cannot load.
 *
 * The world is a module-scope constant shared by every request on a warm
 * lambda, so it is deep-frozen outside production. An in-place `.sort()` in a
 * route handler against shared world data is cross-request corruption that
 * reproduces only sometimes, only in production, with no stack trace pointing
 * at the mutation. Freezing turns that into a TypeError at the mutation site.
 *
 * Every accessor below returns either a frozen scalar/object or a fresh sorted
 * COPY. Handing out the world's own array would let a caller sort it in place
 * and corrupt the shared world for everyone after them.
 */

import { freezeInDev } from '../core/freeze';
import { byNumber, byString, chain, desc, sorted } from '../core/order';
import type {
  CaseId, ChannelId, ItemId, PropertyId, RunnerId, SetId, SignerId,
} from '../core/ids';
import type {
  Case, Channel, Comp, ConventionEvent, Item, Listing, Property,
  RecognizedSet, Runner, Signer, SigningWindow, World,
} from '../domain/types';
import { generateWorld } from './generate';

export { generateWorld, DO_NO_HARM_ACTOR, FAILURE_OUTCOMES, WORLD_VERSION } from './generate';

/** The one seed the product ships with. Changing it changes every id-stable
 *  number in the demo, so it is a deliberate, reviewable edit. */
export const WORLD_SEED = 20260905;

export const world: World = freezeInDev(generateWorld(WORLD_SEED));

/* --------------------------------------------------------------- index */

/**
 * Indexes are built ONCE at module scope, not per call.
 *
 * The alternative -- `world.signers.find(s => s.id === id)` at each call site
 * -- is O(n) inside loops that already run over every cell of every item, and
 * it reads as free. It is not: the valuation path alone would do tens of
 * thousands of linear scans per request.
 */
const signerIndex = new Map<string, Signer>(world.signers.map((s) => [s.id, s]));
const propertyIndex = new Map<string, Property>(world.properties.map((p) => [p.id, p]));
const setIndex = new Map<string, RecognizedSet>(world.sets.map((s) => [s.id, s]));
const itemIndex = new Map<string, Item>(world.items.map((i) => [i.id, i]));
const caseIndex = new Map<string, Case>(world.cases.map((c) => [c.id, c]));
const channelIndex = new Map<string, Channel>(world.channels.map((c) => [c.id, c]));
const runnerIndex = new Map<string, Runner>(world.runners.map((r) => [r.id, r]));
const eventIndex = new Map<string, ConventionEvent>(world.events.map((e) => [e.id, e]));

function bucketBy<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const bucket = out.get(key);
    if (bucket) bucket.push(row);
    else out.set(key, [row]);
  }
  return out;
}

const setsByProperty = bucketBy(world.sets, (s) => s.propertyId);
const compsByProperty = bucketBy(world.comps, (c) => c.propertyId);
const itemsByProperty = bucketBy(world.items, (i) => i.propertyId);
const listingsByProperty = bucketBy(world.listings, (l) => l.propertyId);
const casesByItem = bucketBy(world.cases, (c) => c.itemId);
const windowsByChannel = bucketBy(world.windows, (w) => w.channelId);

/* ------------------------------------------------------------ lookups */

export const signerById = (id: SignerId): Signer | undefined => signerIndex.get(id);
export const propertyById = (id: PropertyId): Property | undefined => propertyIndex.get(id);
export const setById = (id: SetId): RecognizedSet | undefined => setIndex.get(id);
export const itemById = (id: ItemId): Item | undefined => itemIndex.get(id);
export const caseById = (id: CaseId): Case | undefined => caseIndex.get(id);
export const channelById = (id: ChannelId): Channel | undefined => channelIndex.get(id);
export const runnerById = (id: RunnerId): Runner | undefined => runnerIndex.get(id);
export const eventById = (id: string): ConventionEvent | undefined => eventIndex.get(id);

/* ------------------------------------------------------- sorted views */

const BY_SET_NAME = chain(
  byString<RecognizedSet>((x) => x.name),
  byString<RecognizedSet>((x) => x.id),
);

const BY_COMP_RECENCY = chain(
  desc(byNumber<Comp>((x) => x.soldOn)),
  byString<Comp>((x) => x.id),
);

const BY_ITEM_TITLE = chain(
  byString<Item>((x) => x.title),
  byString<Item>((x) => x.id),
);

const BY_LISTING_RECENCY = chain(
  desc(byNumber<Listing>((x) => x.listedOn)),
  byString<Listing>((x) => x.id),
);

const BY_CASE_RECENCY = chain(
  desc(byNumber<Case>((x) => x.openedOn)),
  byString<Case>((x) => x.id),
);

const BY_WINDOW_OPEN = chain(
  byNumber<SigningWindow>((x) => x.openDay),
  byString<SigningWindow>((x) => x.id),
);

const BY_SIGNER_NAME = chain(
  byString<Signer>((x) => x.name),
  byString<Signer>((x) => x.id),
);

/* A missing bucket yields a fresh [] rather than a shared empty array: a
 * shared MUTABLE empty array handed to two callers is an intermittent bug
 * forever, and the allocation is free next to the sort. */
export function setsForProperty(id: PropertyId): RecognizedSet[] {
  return sorted(setsByProperty.get(id) ?? [], BY_SET_NAME);
}

export function compsForProperty(id: PropertyId): Comp[] {
  return sorted(compsByProperty.get(id) ?? [], BY_COMP_RECENCY);
}

export function itemsForProperty(id: PropertyId): Item[] {
  return sorted(itemsByProperty.get(id) ?? [], BY_ITEM_TITLE);
}

export function listingsForProperty(id: PropertyId): Listing[] {
  return sorted(listingsByProperty.get(id) ?? [], BY_LISTING_RECENCY);
}

export function casesForItem(id: ItemId): Case[] {
  return sorted(casesByItem.get(id) ?? [], BY_CASE_RECENCY);
}

export function windowsForChannel(id: ChannelId): SigningWindow[] {
  return sorted(windowsByChannel.get(id) ?? [], BY_WINDOW_OPEN);
}

/** Roster resolved to Signer rows, in the same order the UI renders names. */
export function rosterOf(id: PropertyId): Signer[] {
  const property = propertyIndex.get(id);
  if (property === undefined) return [];
  const rows: Signer[] = [];
  for (const signerId of property.roster) {
    const signer = signerIndex.get(signerId);
    if (signer !== undefined) rows.push(signer);
  }
  return sorted(rows, BY_SIGNER_NAME);
}

export function membersOf(id: SetId): Signer[] {
  const recognized = setIndex.get(id);
  if (recognized === undefined) return [];
  const rows: Signer[] = [];
  for (const signerId of recognized.members) {
    const signer = signerIndex.get(signerId);
    if (signer !== undefined) rows.push(signer);
  }
  return sorted(rows, BY_SIGNER_NAME);
}
