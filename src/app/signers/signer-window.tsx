/**
 * Signer lifecycle, rendered.
 *
 * The index and the detail route must agree about what "the window" means for
 * a given signer, down to the wording. Two copies of this logic is how a
 * directory ends up saying "closing" next to a detail page that says "closed".
 */

import type { ReactNode } from 'react';

import { NOW } from '@/lib/data/views';
import { byNumber, byString, chain, type Comparator } from '@/lib/core/order';
import type { Signer, SignerStatus } from '@/lib/domain/types';
import { world, channelById } from '@/lib/world';
import { Countdown, DateShort } from '@/lib/ui/format';
import { Badge, type BadgeVariant } from '@/lib/ui/primitives';

export const STATUS_LABEL: Readonly<Record<SignerStatus, string>> = {
  ACTIVE: 'Active',
  EXCLUSIVE_ONLY: 'Exclusive only',
  PRIVATE_ONLY: 'Private only',
  HEALTH_LIMITED: 'Health limited',
  RETIRED: 'Retired',
  DECEASED: 'Deceased',
};

export const STATUS_TONE: Readonly<Record<SignerStatus, BadgeVariant>> = {
  ACTIVE: 'positive',
  EXCLUSIVE_ONLY: 'info',
  PRIVATE_ONLY: 'info',
  HEALTH_LIMITED: 'caution',
  RETIRED: 'negative',
  DECEASED: 'negative',
};

export const STATUS_ORDER: readonly SignerStatus[] = [
  'HEALTH_LIMITED',
  'EXCLUSIVE_ONLY',
  'PRIVATE_ONLY',
  'ACTIVE',
  'RETIRED',
  'DECEASED',
];

export type WindowKind = 'CLOSING' | 'CONSTRAINED' | 'OPEN' | 'CLOSED';

export interface WindowState {
  readonly kind: WindowKind;
  /** Sort rank. Urgency first: a closing window outranks a merely awkward one. */
  readonly rank: number;
  readonly daysRemaining: number | null;
}

/** A signer whose window has already shut can never be obtained again. */
export function isClosed(signer: Signer): boolean {
  return signer.status === 'DECEASED' || signer.status === 'RETIRED';
}

export function windowStateOf(signer: Signer): WindowState {
  if (isClosed(signer)) {
    return { kind: 'CLOSED', rank: 3, daysRemaining: null };
  }
  if (signer.windowClosedOn !== null) {
    return { kind: 'CLOSING', rank: 0, daysRemaining: signer.windowClosedOn - NOW };
  }
  if (signer.status === 'EXCLUSIVE_ONLY' || signer.status === 'PRIVATE_ONLY') {
    return { kind: 'CONSTRAINED', rank: 1, daysRemaining: null };
  }
  return { kind: 'OPEN', rank: 2, daysRemaining: null };
}

/** Most urgent closures first, then constrained, then open, then already shut. */
export const BY_URGENCY: Comparator<Signer> = chain(
  byNumber<Signer>((s) => windowStateOf(s).rank),
  byNumber<Signer>((s) => windowStateOf(s).daysRemaining ?? 1_000_000),
  byString<Signer>((s) => s.name),
  byString<Signer>((s) => s.id as string),
);

/**
 * How many items in the book are waiting on this signature.
 *
 * Built once at module scope over the frozen world. `find` inside a render
 * loop over 56 signers x 30 items reads as free and is not.
 */
const MISSING_FROM = ((): ReadonlyMap<string, number> => {
  const counts = new Map<string, number>();
  for (const item of world.items) {
    for (const cell of item.cells) {
      if (cell.presence !== 'ABSENT') continue;
      counts.set(cell.signerId as string, (counts.get(cell.signerId as string) ?? 0) + 1);
    }
  }
  return counts;
})();

export function missingFromCount(signer: Signer): number {
  return MISSING_FROM.get(signer.id as string) ?? 0;
}

export function exclusiveChannelName(signer: Signer): string | null {
  if (signer.exclusiveTo === null) return null;
  return channelById(signer.exclusiveTo)?.name ?? (signer.exclusiveTo as string);
}

/** The window column, identically worded on the index and the detail route. */
export function WindowCell({ signer }: { signer: Signer }): ReactNode {
  const state = windowStateOf(signer);

  if (state.kind === 'CLOSED') {
    return (
      <span className="inline-flex flex-wrap items-baseline gap-1.5">
        <Badge variant="negative">Closed</Badge>
        {signer.windowClosedOn !== null ? (
          <span className="text-xs text-ink-muted">
            since <DateShort day={signer.windowClosedOn} />
          </span>
        ) : null}
      </span>
    );
  }

  if (state.kind === 'CLOSING' && signer.windowClosedOn !== null) {
    return (
      <span className="inline-flex flex-wrap items-baseline gap-1.5">
        <Badge variant="caution">Closing</Badge>
        <Countdown to={signer.windowClosedOn} now={NOW} className="text-xs" />
      </span>
    );
  }

  if (state.kind === 'CONSTRAINED') {
    const channel = exclusiveChannelName(signer);
    return (
      <span className="inline-flex flex-wrap items-baseline gap-1.5">
        <Badge variant="info">One route</Badge>
        <span className="text-xs text-ink-muted">
          {channel !== null ? channel : 'brokered sessions only'}
        </span>
      </span>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-baseline gap-1.5">
      <Badge variant="neutral">Open</Badge>
      <span className="text-xs text-ink-muted">no announced end</span>
    </span>
  );
}
