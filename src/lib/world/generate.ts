/**
 * THE REFERENCE WORLD.
 *
 * `generateWorld(seed)` is a pure function: same seed in, byte-identical world
 * out, on any engine, in any timezone, on any day. Three rules make that true
 * and every one of them exists because the alternative produced a real bug:
 *
 *  1. NO shared RNG. Every subsystem draws from `rngFor(seed, label)` with a
 *     label that names the row it is generating. Adding a signer therefore
 *     cannot shift the fee of an unrelated signer, which is what a single
 *     sequential stream does and why golden fixtures rot.
 *  2. NO `Date.now()`. Every date is `addDays(WORLD_NOW, n)` or a fixed
 *     `toEpochDay(iso)` for genuine history, so CI cannot go red at midnight.
 *  3. NO integer-like ids. Ids are descriptive slugs because `Object.keys`
 *     hoists integer-like keys, silently reordering anything keyed by id.
 *
 * Everything in here is invented. The product reasons about where named people
 * will physically be on given dates and what their signatures sold for;
 * generating that for real people would be fabricating records about them. The
 * domain CONCEPTS -- witnessed vs. opinion authentication, per-signature
 * convention fees, completeness premium -- are real and used honestly.
 */

import {
  caseId, channelId, compId, eventId, itemId, listingId,
  propertyId, runnerId, setId, signerId,
  type ChannelId, type ItemId, type PropertyId,
  type RunnerId, type SetId, type SignerId,
} from '../core/ids';
import { cents, type Cents } from '../core/money';
import { addDays, toEpochDay, WORLD_NOW, type EpochDay } from '../core/time';
import { ppmFromRate } from '../core/hazard';
import { randInt, rngFor, type Rng } from '../core/rng';
import { byNumber, byString, chain, desc, sorted } from '../core/order';
import type {
  AuthTier, Case, CaseEvent, CaseEventKind, CaseOutcome, CaseStage, Channel,
  Comp, ConventionEvent, Item, ItemFormat, Listing, ObjectCondition,
  PlacementPreset, Property, PropertyKind,
  RecognizedSet, Runner, SignatureCell, SignaturePresence, Signer,
  SignerOffer, SignerStatus, SignerTier, SigningWindow, World,
} from '../domain/types';

export const WORLD_VERSION = 'completist-world-v1';

/**
 * The actor string stamped on any ledger entry written by the harm guard.
 * Exported because "a completion was correctly vetoed" is a contractual story
 * of this world, and a test asserting it should not match on a prose string
 * that a copy-edit can silently break.
 */
export const DO_NO_HARM_ACTOR = 'guard:do-no-harm';

/** Outcomes that mean the case did not end well. */
export const FAILURE_OUTCOMES: readonly CaseOutcome[] = [
  'ABANDONED', 'LOST_IN_TRANSIT', 'SOLD_AS_IS', 'WRITTEN_OFF',
];

/* ------------------------------------------------------------- helpers */

const day = (offset: number): EpochDay => addDays(WORLD_NOW, offset);

/** Dollars with a deterministic +/- jitter in whole dollars. */
const jitterUsd = (rng: Rng, base: number, spread: number): Cents =>
  cents(base + randInt(rng, -spread, spread));

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/**
 * Letter suffix for generated ids. Deliberately not a number: `cmp_..._01`
 * would still be safe (the body is not all digits) but a bare numeric tail
 * invites someone to "simplify" it into an integer-like id later.
 */
function suffix(n: number): string {
  return n < LETTERS.length
    ? LETTERS[n]
    : `${LETTERS[Math.floor(n / LETTERS.length) - 1]}${LETTERS[n % LETTERS.length]}`;
}

/* -------------------------------------------------------------- cities */

/**
 * Invented cities. Runner circuits and window locations are drawn from this
 * one list: a typo that puts a convention in a city no runner covers reads as
 * STRUCTURALLY_INFEASIBLE, which is the most damaging wrong answer this
 * product can give.
 */
const CITY = {
  ashvale: 'Ashvale',
  blackwater: 'Blackwater',
  cinderfell: 'Cinderfell',
  coldharbour: 'Coldharbour',
  copperline: 'Copperline',
  fathomRidge: 'Fathom Ridge',
  gallowmere: 'Gallowmere',
  harborReach: 'Harbor Reach',
  kestrelCity: 'Kestrel City',
  meridian: 'Meridian',
  northbeach: 'Northbeach',
  northgate: 'Northgate',
  pelicanBay: 'Pelican Bay',
  relayJunction: 'Relay Junction',
  saltmarsh: 'Saltmarsh',
  starfallMesa: 'Starfall Mesa',
  terminus: 'Terminus',
  vantagePoint: 'Vantage Point',
  vergeLanding: 'Verge Landing',
} as const;

/* ------------------------------------------------------------- signers */

interface SignerSeed {
  readonly slug: string;
  readonly name: string;
  readonly tier: SignerTier;
  readonly status: SignerStatus;
  /** Typical per-signature fee, USD. Zero where the window is closed: quoting
   *  a fee for a signer who cannot sign implies a bookable appearance. */
  readonly feeUsd: number;
  /** Pre-tier marginal value of the signature on a mid-grade item, USD. */
  readonly valueUsd: number;
  readonly closedOn?: string;
  readonly exclusiveTo?: string;
  readonly declines?: readonly ItemFormat[];
  readonly noInscriptions?: boolean;
  readonly notes: string;
}

const REFUSAL_RATE: Readonly<Record<SignerTier, number>> = {
  GRAIL: 0.075, PRINCIPAL: 0.04, SUPPORTING: 0.025, CREW: 0.03,
};

const SIGNER_SEEDS: readonly SignerSeed[] = [
  // --- The Ashfall Protocol (2019): six principals and the director.
  { slug: 'oyelaran', name: 'Marguerite Oyelaran', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 240, valueUsd: 480, notes: 'Lead. Two majors a year, both announced early. The reliable half of any Ashfall plan.' },
  { slug: 'vasska', name: 'Teodor Vasska', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 195, valueUsd: 410, declines: ['SCRIPT'], notes: 'Signs flat paper only. Has declined scripts at three consecutive shows.' },
  { slug: 'barrowcliff', name: 'Innes Barrowcliff', tier: 'PRINCIPAL', status: 'EXCLUSIVE_ONLY', feeUsd: 285, valueUsd: 520, exclusiveTo: 'fathom_signings', notes: 'Exclusive to Fathom Signings through 2027. No floor signing at any price, which is why 4-of-5 Ashfall items sit.' },
  { slug: 'sundaram_locke', name: 'Priya Sundaram-Locke', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 210, valueUsd: 430, noInscriptions: true, notes: 'Signature only. Declines inscriptions and personalisations without exception.' },
  { slug: 'ness', name: 'Halvard Ness', tier: 'PRINCIPAL', status: 'HEALTH_LIMITED', feeUsd: 265, valueUsd: 470, closedOn: '2027-01-01', notes: 'Appearances curtailed on medical advice. Representation has confirmed no bookings past the new year.' },
  { slug: 'achebe_ruiz', name: 'Delphine Achebe-Ruiz', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 165, valueUsd: 330, notes: 'Works the regional circuit constantly. Cheap, fast, low refusal.' },
  { slug: 'karsten_bly', name: 'Ivo Karsten-Bly', tier: 'GRAIL', status: 'ACTIVE', feeUsd: 330, valueUsd: 760, declines: ['TRADING_CARD'], notes: 'Director. Two brokered windows a year and nothing else. Will not sign cards.' },

  // --- Ashfall Protocol II: Cinder Line (2023): four new principals.
  { slug: 'tidewell', name: 'Cormac Tidewell', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 185, valueUsd: 380, notes: 'Cinder Line lead. Heavy convention schedule while the sequel is current.' },
  { slug: 'baig', name: 'Yusra Baig', tier: 'PRINCIPAL', status: 'PRIVATE_ONLY', feeUsd: 310, valueUsd: 640, notes: 'Brokered private sessions only. No public floor appearance since 2024.' },
  { slug: 'delacroix_mbeki', name: 'Ronan Delacroix-Mbeki', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 120, valueUsd: 210, notes: 'Steady regional presence; usually bookable alongside Tidewell.' },
  { slug: 'solheim_park', name: 'Ingrid Solheim-Park', tier: 'SUPPORTING', status: 'EXCLUSIVE_ONLY', feeUsd: 145, valueUsd: 260, exclusiveTo: 'northgate_ink', notes: 'Exclusive to Northgate Ink. Collides with Barrowcliff: no single channel can close the Cinder Line four.' },

  // --- Harrowgate (2008): the uncompletable property.
  { slug: 'quist', name: 'Bartholomew Quist', tier: 'GRAIL', status: 'DECEASED', feeUsd: 0, valueUsd: 1850, closedOn: '2011-04-18', notes: 'Died 2011. Any Harrowgate item without his signature is permanently incomplete, which is exactly why complete ones carry the premium.' },
  { slug: 'ferreira_lindqvist', name: 'Anouk Ferreira-Lindqvist', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 175, valueUsd: 360, notes: 'Genre-convention regular. The only dependable Harrowgate signature.' },
  { slug: 'craith', name: 'Wendell Craith', tier: 'PRINCIPAL', status: 'RETIRED', feeUsd: 0, valueUsd: 540, closedOn: '2024-11-30', notes: 'Retired from all signing after the 2024 season. Existing signatures now trade as a closed population.' },
  { slug: 'marsh_bevan', name: 'Ottoline Marsh-Bevan', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 105, valueUsd: 200, notes: 'Attends two horror shows a year and signs everything put in front of her.' },
  { slug: 'pell_hearn', name: 'Gustav Pell-Hearn', tier: 'CREW', status: 'ACTIVE', feeUsd: 95, valueUsd: 240, notes: 'Director. Mail-in friendly; turns paper around inside a fortnight.' },

  // --- Vector Sisters (2021): the four-hander tutorial property.
  { slug: 'ekwueme_roth', name: 'Nadia Ekwueme-Roth', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 155, valueUsd: 300, notes: 'Books the same three shows every year. Plans against her are boring, which is the point.' },
  { slug: 'anand_pryce', name: 'Solveig Anand-Pryce', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 140, valueUsd: 280, notes: 'Wide availability across both conventions and mail-in.' },
  { slug: 'ilunga', name: 'Beatrix Ilunga', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 130, valueUsd: 250, notes: 'Low fee, low refusal, signs in silver on dark stock by preference.' },
  { slug: 'vantonen', name: 'Marisol Vantonen', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 125, valueUsd: 240, notes: 'Newest to the circuit; fee has not caught up to her billing yet.' },

  // --- The Nine Marches (2014-2021): the rotating-cast property.
  { slug: 'banks_nakamura', name: 'Aurelio Banks-Nakamura', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 220, valueUsd: 440, notes: 'Series lead across all eight seasons. Anchors every recognised Nine Marches set.' },
  { slug: 'ilyich', name: 'Constance Ilyich', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 205, valueUsd: 410, notes: 'Seasons one to eight. Signs in a consistent hand, which authenticators like.' },
  { slug: 'torrance', name: 'Emeka Torrance', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 190, valueUsd: 380, notes: 'Convention regular with a long-running mail-in programme.' },
  { slug: 'marchetti', name: 'Hilde Marchetti', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 180, valueUsd: 360, notes: 'Seasons three onward. Rarely travels east.' },
  { slug: 'adeyemi_stark', name: 'Jonquil Adeyemi-Stark', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 115, valueUsd: 220, notes: 'Recurring council role. Two shows a year, both in the west.' },
  { slug: 'fenn', name: 'Lazarus Fenn', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 100, valueUsd: 190, notes: 'Cheap and available, but books late; plans against him need slack.' },
  { slug: 'okafor_vance', name: 'Mireille Okafor-Vance', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 110, valueUsd: 210, notes: 'Seasons four to eight. Strong mail-in record.' },
  { slug: 'rademaker', name: 'Piotr Rademaker', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 95, valueUsd: 180, notes: 'Signs at cost on charity days; fee quoted here is the commercial rate.' },
  { slug: 'delgado_ashby', name: 'Sunniva Delgado-Ashby', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 105, valueUsd: 200, notes: 'Reliable, but declines helmets and any curved surface.', declines: ['HELMET', 'BALL'] },
  { slug: 'onwuka', name: 'Thaddeus Onwuka', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 90, valueUsd: 170, notes: 'Seasons one to five. Easy to obtain at any Kestrel City show.' },
  { slug: 'kasprzak', name: 'Verity Kasprzak', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 100, valueUsd: 190, notes: 'Final-season addition; demand still building.' },
  { slug: 'bellweather', name: 'Xiomara Bellweather', tier: 'GRAIL', status: 'HEALTH_LIMITED', feeUsd: 300, valueUsd: 820, closedOn: '2027-03-15', notes: 'The grail signature of the property. Agent confirms no bookings past Q1 2027.' },
  { slug: 'osei_trent', name: 'Yannick Osei-Trent', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 95, valueUsd: 180, notes: 'Seasons six to eight. Mail-in only by preference.' },
  { slug: 'manderley', name: 'Zofia Manderley', tier: 'CREW', status: 'RETIRED', feeUsd: 0, valueUsd: 470, closedOn: '2025-08-01', notes: 'Showrunner. Stopped signing after the wrap tour, which closed the showrunner sets for good.' },
  { slug: 'achterberg', name: 'Rosalind Achterberg', tier: 'SUPPORTING', status: 'DECEASED', feeUsd: 0, valueUsd: 560, closedOn: '2026-06-19', notes: 'Died June 2026 with open completion cases against her signature. The reason the decay curve is not a theoretical concern.' },

  // --- Deep Static (2016): a voice cast, rarely at general conventions.
  { slug: 'sorrel', name: 'Kwabena Sorrel', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 150, valueUsd: 290, notes: 'Lead voice. Games shows only; does not work the film circuit.' },
  { slug: 'vaandrager', name: 'Liesel Vaandrager', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 145, valueUsd: 280, notes: 'Second lead. Attends one summit a year plus a send-in window.' },
  { slug: 'ashgrove', name: 'Nikolai Ashgrove', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 105, valueUsd: 200, notes: 'Antagonist voice. Send-in only.' },
  { slug: 'mwangi_doyle', name: 'Perpetua Mwangi-Doyle', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 110, valueUsd: 210, notes: 'Ensemble voice; the usual missing fourth on Deep Static items.' },
  { slug: 'feldt', name: 'Rasmus Feldt', tier: 'CREW', status: 'ACTIVE', feeUsd: 85, valueUsd: 230, notes: 'Voice director. Signs sleeves and cards, not posters.', declines: ['ONE_SHEET_POSTER'] },

  // --- The Lantern Bearers (2012): mail-in heavy animation.
  { slug: 'abara_vos', name: 'Clementine Abara-Vos', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 135, valueUsd: 260, notes: 'Title voice. Runs her own mail-in programme through Relay.' },
  { slug: 'brecht', name: 'Fionnuala Brecht', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 125, valueUsd: 240, notes: 'Second lead. Signs cels in the margin only, never across the paint.' },
  { slug: 'nkemelu', name: 'Isadore Nkemelu', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 100, valueUsd: 190, notes: 'Supporting voice with an animation-festival habit.' },
  { slug: 'egilsson_ward', name: 'Tomas Egilsson-Ward', tier: 'CREW', status: 'ACTIVE', feeUsd: 90, valueUsd: 280, notes: 'Director. Mail-in only, four-week turnaround, never misses.' },

  // --- Saltmarsh United 1998 Treble: eleven signers, sports economics.
  { slug: 'trellis', name: 'Davey Trellis', tier: 'GRAIL', status: 'PRIVATE_ONLY', feeUsd: 320, valueUsd: 900, notes: '1998 captain. Testimonial-committee bookings only; no open signings.' },
  { slug: 'kearsley', name: 'Ronan Kearsley', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 130, valueUsd: 250, notes: 'Scored in the final. Works the memorabilia-fair circuit.' },
  { slug: 'nwachukwu_grant', name: 'Obi Nwachukwu-Grant', tier: 'PRINCIPAL', status: 'ACTIVE', feeUsd: 125, valueUsd: 240, notes: 'Centre-back. Reliable at any Saltmarsh event.' },
  { slug: 'brzezinski', name: 'Stefan Brzezinski', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 90, valueUsd: 170, notes: 'Keeper. Signs shirts and balls, declines paper.', declines: ['ONE_SHEET_POSTER', 'MINI_POSTER'] },
  { slug: 'doone', name: 'Malachy Doone', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 85, valueUsd: 160, notes: 'Full-back. Local fixture on the fair circuit.' },
  { slug: 'fashanu_reid', name: 'Ade Fashanu-Reid', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 95, valueUsd: 180, notes: 'Winger. Two appearances a year, both testimonial-linked.' },
  { slug: 'perreira_lyle', name: 'Gustavo Perreira-Lyle', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 88, valueUsd: 165, notes: 'Midfield. Books through the same agent as Doone.' },
  { slug: 'sivertsen', name: 'Hakon Sivertsen', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 82, valueUsd: 155, notes: 'Utility. Cheapest signature on the squad sheet.' },
  { slug: 'cazenave', name: 'Julien Cazenave', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 92, valueUsd: 175, notes: 'Midfield. Signs in blue only; matters on dark shirts.' },
  { slug: 'aldergrove', name: 'Kenji Aldergrove', tier: 'SUPPORTING', status: 'ACTIVE', feeUsd: 86, valueUsd: 160, notes: 'Substitute in the final; still counts for the XI.' },
  { slug: 'whitfield_amadi', name: 'Lorcan Whitfield-Amadi', tier: 'PRINCIPAL', status: 'RETIRED', feeUsd: 0, valueUsd: 520, closedOn: '2023-05-14', notes: 'Retired from memorabilia signing in 2023. Complicates every 1998 XI still in circulation.' },
];

const SIGNER_BY_SLUG = new Map(SIGNER_SEEDS.map((s) => [s.slug, s]));

const sgn = (slug: string): SignerId => signerId(slug);

function buildSigners(seed: number): readonly Signer[] {
  const rows = SIGNER_SEEDS.map<Signer>((s) => {
    const rng = rngFor(seed, `signer:${s.slug}`);
    return {
      id: sgn(s.slug),
      name: s.name,
      tier: s.tier,
      status: s.status,
      windowClosedOn: s.closedOn === undefined ? null : toEpochDay(s.closedOn),
      exclusiveTo: s.exclusiveTo === undefined ? null : channelId(s.exclusiveTo),
      // Fees move in $5 steps because that is how they are quoted on a floor.
      typicalFeeCents: s.feeUsd === 0 ? cents(0) : cents(s.feeUsd + randInt(rng, -3, 4) * 5),
      refusalHazardPpm: ppmFromRate(REFUSAL_RATE[s.tier] * (0.7 + rng() * 0.8)),
      declinesFormats: s.declines ?? [],
      refusesPersonalisation: s.noInscriptions ?? false,
      standaloneValueCents: jitterUsd(rng, s.valueUsd, Math.round(s.valueUsd * 0.06)),
      notes: s.notes,
    };
  });
  return sorted(rows, chain(byString<Signer>((x) => x.name), byString<Signer>((x) => x.id)));
}

/* ---------------------------------------------------------- properties */

interface PropertySeed {
  readonly slug: string;
  readonly title: string;
  readonly year: number;
  readonly kind: PropertyKind;
  readonly blurb: string;
  readonly roster: readonly string[];
}

const ASHFALL_ROSTER = [
  'oyelaran', 'vasska', 'barrowcliff', 'sundaram_locke', 'ness', 'achebe_ruiz', 'karsten_bly',
] as const;

const PROPERTY_SEEDS: readonly PropertySeed[] = [
  {
    slug: 'ashfall-protocol', title: 'The Ashfall Protocol', year: 2019, kind: 'FILM',
    blurb: 'Six-hander science fiction ensemble. The flagship property: deep comp coverage, and one principal locked to a single mail-in channel.',
    roster: ASHFALL_ROSTER,
  },
  {
    slug: 'ashfall-protocol-ii', title: 'Ashfall Protocol II: Cinder Line', year: 2023, kind: 'FILM',
    blurb: 'Sequel with three returning principals and the director. The cast overlap is what makes cross-property routing worth solving.',
    roster: ['oyelaran', 'vasska', 'achebe_ruiz', 'karsten_bly', 'tidewell', 'baig', 'delacroix_mbeki', 'solheim_park'],
  },
  {
    slug: 'nine-marches', title: 'The Nine Marches', year: 2014, kind: 'TV',
    blurb: 'Eight seasons, a rotating cast of fifteen credited principals, and no full set in recorded circulation. The property that teaches people to buy a set, not a credit list.',
    roster: [
      'banks_nakamura', 'ilyich', 'torrance', 'marchetti', 'adeyemi_stark', 'fenn',
      'okafor_vance', 'rademaker', 'delgado_ashby', 'onwuka', 'kasprzak', 'bellweather',
      'osei_trent', 'manderley', 'achterberg',
    ],
  },
  {
    slug: 'vector-sisters', title: 'Vector Sisters', year: 2021, kind: 'FILM',
    blurb: 'A four-hander with four active, cheap, widely-available signers. The property where completion is genuinely easy and the plan is boring.',
    roster: ['ekwueme_roth', 'anand_pryce', 'ilunga', 'vantonen'],
  },
  {
    slug: 'harrowgate', title: 'Harrowgate', year: 2008, kind: 'FILM',
    blurb: 'Cult horror. Bartholomew Quist died in 2011, so any item without him is permanently incomplete -- and the ones with him carry the scarcity premium that follows.',
    roster: ['quist', 'ferreira_lindqvist', 'craith', 'marsh_bevan', 'pell_hearn'],
  },
  {
    slug: 'deep-static', title: 'Deep Static', year: 2016, kind: 'GAME',
    blurb: 'Voice cast. Almost never at general conventions, so nearly every plan routes through a games summit or a send-in window.',
    roster: ['sorrel', 'vaandrager', 'ashgrove', 'mwangi_doyle', 'feldt'],
  },
  {
    slug: 'lantern-bearers', title: 'The Lantern Bearers', year: 2012, kind: 'ANIMATION',
    blurb: 'Voice cast plus director, all mail-in friendly. Cheap to complete, slow to complete: the property that makes lead time visible.',
    roster: ['abara_vos', 'brecht', 'nkemelu', 'egilsson_ward'],
  },
  {
    slug: 'saltmarsh-united', title: 'Saltmarsh United 1998 Treble', year: 1998, kind: 'SPORT',
    blurb: 'The treble-winning squad. Eleven signatures, sports-memorabilia economics, one retired captain-adjacent principal, and a captain who signs only for the testimonial committee.',
    roster: [
      'trellis', 'kearsley', 'nwachukwu_grant', 'brzezinski', 'doone', 'fashanu_reid',
      'perreira_lyle', 'sivertsen', 'cazenave', 'aldergrove', 'whitfield_amadi',
    ],
  },
];

const prp = (slug: string): PropertyId => propertyId(slug);

function buildProperties(): readonly Property[] {
  const rows = PROPERTY_SEEDS.map<Property>((p) => ({
    id: prp(p.slug),
    title: p.title,
    year: p.year,
    kind: p.kind,
    blurb: p.blurb,
    roster: sorted(p.roster.map(sgn), byString<SignerId>((x) => x)),
  }));
  return sorted(rows, chain(byNumber<Property>((x) => x.year), byString<Property>((x) => x.id)));
}

/* --------------------------------------------------------------- sets */

interface SetSeed {
  readonly slug: string;
  readonly property: string;
  readonly name: string;
  readonly members: readonly string[];
  /** Paid ONLY at exact closure of this set. Scales with how hard closure is. */
  readonly premiumUsd: number;
  readonly blurb: string;
}

const SET_SEEDS: readonly SetSeed[] = [
  { slug: 'ashfall_hero_five', property: 'ashfall-protocol', name: 'Hero Five', members: ['oyelaran', 'vasska', 'barrowcliff', 'sundaram_locke', 'ness'], premiumUsd: 620, blurb: 'The five faces on the one-sheet. The set the market actually quotes.' },
  { slug: 'ashfall_principal_six', property: 'ashfall-protocol', name: 'Principal Six', members: ['oyelaran', 'vasska', 'barrowcliff', 'sundaram_locke', 'ness', 'achebe_ruiz'], premiumUsd: 780, blurb: 'All six credited principals. Adds Achebe-Ruiz, who is cheap; the difficulty is unchanged.' },
  { slug: 'ashfall_directors_cut', property: 'ashfall-protocol', name: "Director's Cut Seven", members: ['oyelaran', 'vasska', 'barrowcliff', 'sundaram_locke', 'ness', 'achebe_ruiz', 'karsten_bly'], premiumUsd: 1150, blurb: 'Principal six plus Karsten-Bly. Two brokered windows a year is the whole constraint.' },
  { slug: 'ashfall_ii_cinder_four', property: 'ashfall-protocol-ii', name: 'Cinder Line Four', members: ['tidewell', 'baig', 'delacroix_mbeki', 'solheim_park'], premiumUsd: 540, blurb: 'The new cast. Baig is private-only and Solheim-Park is channel-locked, so no single channel closes it.' },
  { slug: 'ashfall_ii_returning_three', property: 'ashfall-protocol-ii', name: 'Returning Three', members: ['oyelaran', 'vasska', 'achebe_ruiz'], premiumUsd: 300, blurb: 'The three principals carried over from the first film. Routinely closed at a single convention.' },
  { slug: 'ashfall_ii_full_eight', property: 'ashfall-protocol-ii', name: 'Full Cinder Line Eight', members: ['oyelaran', 'vasska', 'achebe_ruiz', 'karsten_bly', 'tidewell', 'baig', 'delacroix_mbeki', 'solheim_park'], premiumUsd: 1420, blurb: 'Everything credited above the line. Four channels minimum, and the plan runs past a year.' },
  { slug: 'nine_marches_first_watch', property: 'nine-marches', name: 'First Watch Four', members: ['banks_nakamura', 'ilyich', 'torrance', 'marchetti'], premiumUsd: 420, blurb: 'The season-one leads. The entry set for the property.' },
  { slug: 'nine_marches_council', property: 'nine-marches', name: 'The Council Six', members: ['banks_nakamura', 'ilyich', 'torrance', 'marchetti', 'adeyemi_stark', 'fenn'], premiumUsd: 690, blurb: 'First Watch plus the two council recurring roles. The most-traded Nine Marches set.' },
  { slug: 'nine_marches_surviving_cast', property: 'nine-marches', name: 'Surviving Principal Cast', members: ['banks_nakamura', 'ilyich', 'torrance', 'marchetti', 'okafor_vance'], premiumUsd: 560, blurb: 'Defined by exclusion after Achterberg died. A set named by the market, not by the production.' },
  { slug: 'nine_marches_showrunner_five', property: 'nine-marches', name: 'Showrunner Five', members: ['manderley', 'banks_nakamura', 'ilyich', 'torrance', 'kasprzak'], premiumUsd: 880, blurb: 'Manderley retired from signing in 2025, so this set closed with her. Nothing new enters the population.' },
  { slug: 'nine_marches_final_march', property: 'nine-marches', name: 'Final March Five', members: ['bellweather', 'osei_trent', 'kasprzak', 'achterberg', 'delgado_ashby'], premiumUsd: 1240, blurb: 'The eighth-season core. Permanently incomplete since June 2026, and priced accordingly.' },
  { slug: 'vector_sisters_four', property: 'vector-sisters', name: 'The Four', members: ['ekwueme_roth', 'anand_pryce', 'ilunga', 'vantonen'], premiumUsd: 380, blurb: 'All four leads. Closeable inside one convention weekend for under four hundred dollars in fees.' },
  { slug: 'vector_sisters_lead_three', property: 'vector-sisters', name: 'Lead Three', members: ['ekwueme_roth', 'anand_pryce', 'ilunga'], premiumUsd: 210, blurb: 'The billing-block three. Trades at a discount to the full four but moves faster.' },
  { slug: 'harrowgate_principal_four', property: 'harrowgate', name: 'Principal Four', members: ['quist', 'ferreira_lindqvist', 'craith', 'marsh_bevan'], premiumUsd: 1850, blurb: 'The set that cannot be started from scratch. Quist has been closed since 2011 and Craith since 2024.' },
  { slug: 'harrowgate_survivors_three', property: 'harrowgate', name: 'Survivors Three', members: ['ferreira_lindqvist', 'craith', 'marsh_bevan'], premiumUsd: 640, blurb: 'The set collectors settle for. Still gated on Craith, who retired in 2024.' },
  { slug: 'harrowgate_directors_five', property: 'harrowgate', name: "Director's Five", members: ['quist', 'ferreira_lindqvist', 'craith', 'marsh_bevan', 'pell_hearn'], premiumUsd: 2400, blurb: 'Complete Harrowgate. Fewer than a dozen are believed to exist and none can be manufactured.' },
  { slug: 'deep_static_voice_four', property: 'deep-static', name: 'Principal Voice Four', members: ['sorrel', 'vaandrager', 'ashgrove', 'mwangi_doyle'], premiumUsd: 460, blurb: 'The four credited voices. One games summit and one send-in window closes it, in that order.' },
  { slug: 'deep_static_full_five', property: 'deep-static', name: 'Full Voice Cast', members: ['sorrel', 'vaandrager', 'ashgrove', 'mwangi_doyle', 'feldt'], premiumUsd: 610, blurb: 'Adds the voice director. Feldt will not sign posters, so the format decision comes before the plan.' },
  { slug: 'lantern_voice_three', property: 'lantern-bearers', name: 'Voice Three', members: ['abara_vos', 'brecht', 'nkemelu'], premiumUsd: 340, blurb: 'The three credited voices. All mail-in, so the plan is measured in months rather than miles.' },
  { slug: 'lantern_full_four', property: 'lantern-bearers', name: 'Full Four', members: ['abara_vos', 'brecht', 'nkemelu', 'egilsson_ward'], premiumUsd: 520, blurb: 'Voice three plus the director. Four consecutive mail-in legs, none of them witnessed.' },
  { slug: 'saltmarsh_treble_xi', property: 'saltmarsh-united', name: '1998 Treble XI', members: ['trellis', 'kearsley', 'nwachukwu_grant', 'brzezinski', 'doone', 'fashanu_reid', 'perreira_lyle', 'sivertsen', 'cazenave', 'aldergrove', 'whitfield_amadi'], premiumUsd: 2100, blurb: 'The full eleven. Whitfield-Amadi retired in 2023, which is why the finished shirts sell and the nine-of-eleven ones sit.' },
  { slug: 'saltmarsh_front_three', property: 'saltmarsh-united', name: 'Front Three', members: ['trellis', 'kearsley', 'nwachukwu_grant'], premiumUsd: 480, blurb: 'Captain and the two goalscorers. Gated entirely on Trellis and the testimonial committee.' },
];

const SET_BY_SLUG = new Map(SET_SEEDS.map((s) => [s.slug, s]));

const st = (slug: string): SetId => setId(slug);

function buildSets(): readonly RecognizedSet[] {
  const rows = SET_SEEDS.map<RecognizedSet>((s) => ({
    id: st(s.slug),
    propertyId: prp(s.property),
    name: s.name,
    members: sorted(s.members.map(sgn), byString<SignerId>((x) => x)),
    closurePremiumCents: cents(s.premiumUsd),
    blurb: s.blurb,
  }));
  return sorted(rows, chain(
    byString<RecognizedSet>((x) => x.propertyId),
    byString<RecognizedSet>((x) => x.name),
    byString<RecognizedSet>((x) => x.id),
  ));
}

/* ----------------------------------------------------------- channels */

interface ChannelSeed {
  readonly slug: string;
  readonly name: string;
  readonly kind: Channel['kind'];
  readonly custodyRate: number;
  readonly blurb: string;
}

/**
 * Auth tier is a property of the CHANNEL, not of the promoter's marketing.
 * A convention floor and a brokered private session are both witnessed because
 * an authenticator is physically present; every mail-in is opinion-only no
 * matter how good the promoter is; agent mail is unauthenticated by
 * construction, because nobody watched the pen touch the paper.
 */
const CHANNEL_AUTH_TIER: Readonly<Record<Channel['kind'], AuthTier>> = {
  CONVENTION: 'WITNESSED',
  PRIVATE_SIGNING: 'WITNESSED',
  MAIL_IN: 'OPINION',
  AGENT_MAIL: 'UNAUTHENTICATED',
};

const CHANNEL_SEEDS: readonly ChannelSeed[] = [
  { slug: 'convention_floor', name: 'Convention Floor Signing', kind: 'CONVENTION', custodyRate: 0.0009, blurb: 'Public queue, per-signature fee, Sentinel witnesses on the table. Cheapest witnessed signature available.' },
  { slug: 'convention_vip', name: 'VIP Signing Suite', kind: 'CONVENTION', custodyRate: 0.0006, blurb: 'Ticketed suite off the floor. Higher admission, shorter queue, same witnessed tier.' },
  { slug: 'fathom_signings', name: 'Fathom Signings', kind: 'MAIL_IN', custodyRate: 0.0032, blurb: 'Send-in promoter holding the Barrowcliff exclusive. Opinion tier only; the item leaves your hands for six weeks.' },
  { slug: 'northgate_ink', name: 'Northgate Ink', kind: 'MAIL_IN', custodyRate: 0.0026, blurb: 'Send-in promoter with the tightest custody record in the file and the Solheim-Park exclusive.' },
  { slug: 'relay_signature', name: 'Relay Signature Co.', kind: 'MAIL_IN', custodyRate: 0.0041, blurb: 'High-volume send-in house. Cheap, slow, and the worst custody numbers of the three promoters.' },
  { slug: 'sentinel_private', name: 'Sentinel Private Sessions', kind: 'PRIVATE_SIGNING', custodyRate: 0.0007, blurb: 'Brokered session with a Sentinel authenticator in the room. Premium fee, serialized witnessed LOA, guaranteed slot.' },
  { slug: 'bellhouse_brokerage', name: 'Bellhouse Brokerage', kind: 'PRIVATE_SIGNING', custodyRate: 0.0011, blurb: 'Boutique broker for signers who will not work a floor. The only route to Baig and to Trellis.' },
  { slug: 'agent_mail', name: 'Agent Mail Direct', kind: 'AGENT_MAIL', custodyRate: 0.0150, blurb: 'Post it to representation and hope. No fee, no witness, no tier, and a one-in-sixty-six chance the item never comes back.' },
];

const chn = (slug: string): ChannelId => channelId(slug);

const CHANNEL_KIND_BY_SLUG = new Map(CHANNEL_SEEDS.map((c) => [c.slug, c.kind]));

function buildChannels(): readonly Channel[] {
  const rows = CHANNEL_SEEDS.map<Channel>((c) => ({
    id: chn(c.slug),
    name: c.name,
    kind: c.kind,
    authTier: CHANNEL_AUTH_TIER[c.kind],
    custodyHazardPpm: ppmFromRate(c.custodyRate),
    blurb: c.blurb,
  }));
  return sorted(rows, chain(
    byString<Channel>((x) => x.kind),
    byString<Channel>((x) => x.name),
    byString<Channel>((x) => x.id),
  ));
}

/* ------------------------------------------------ windows and events */

interface WindowSeed {
  readonly slug: string;
  readonly channel: string;
  readonly name: string;
  readonly city: string;
  /** Day offsets from WORLD_NOW. The whole horizon is relative so the world
   *  never needs re-authoring and no test can go red on a date boundary. */
  readonly opens: number;
  readonly closes: number;
  readonly flexible: boolean;
  readonly processingDays: number;
  readonly admissionUsd: number;
  readonly offers: readonly string[];
  readonly hazardRate: number;
  readonly cancelledAt?: number;
  readonly blurb: string;
}

/** Fee multiplier by channel. A private session is the same signature at
 *  roughly twice the money and none of the queue risk. */
const CHANNEL_FEE_MULTIPLIER: Readonly<Record<Channel['kind'], number>> = {
  CONVENTION: 1, PRIVATE_SIGNING: 2.2, MAIL_IN: 0.85, AGENT_MAIL: 0,
};

const WINDOW_SEEDS: readonly WindowSeed[] = [
  // --- Conventions: fixed, multi-day, witnessed.
  {
    slug: 'copperline_con_2026', channel: 'convention_floor', name: 'Copperline Con', city: CITY.copperline,
    opens: 5, closes: 7, flexible: false, processingDays: 0, admissionUsd: 45,
    offers: ['tidewell', 'delacroix_mbeki', 'achebe_ruiz', 'fenn', 'onwuka'],
    hazardRate: 0.045, cancelledAt: -9,
    blurb: 'Cancelled fourteen days out when the hall was condemned. Left in the file on purpose: Case Replay must be able to reconstruct the plan that existed before the notice.',
  },
  {
    slug: 'gallowmere_expo_2026', channel: 'convention_floor', name: 'Gallowmere Expo', city: CITY.gallowmere,
    opens: 16, closes: 18, flexible: false, processingDays: 0, admissionUsd: 38,
    offers: ['oyelaran', 'vasska', 'achebe_ruiz', 'ness', 'ferreira_lindqvist', 'marsh_bevan'],
    hazardRate: 0.028,
    blurb: 'Mid-size regional show. The cheapest witnessed Ashfall signatures in the next quarter.',
  },
  {
    slug: 'midcon_autumn_2026', channel: 'convention_floor', name: 'MidCon Autumn', city: CITY.kestrelCity,
    opens: 37, closes: 39, flexible: false, processingDays: 0, admissionUsd: 52,
    offers: ['banks_nakamura', 'ilyich', 'torrance', 'adeyemi_stark', 'fenn', 'onwuka', 'rademaker', 'okafor_vance'],
    hazardRate: 0.022,
    blurb: 'The largest Nine Marches guest list of the year. Eight of the fifteen credited principals in one hall.',
  },
  {
    slug: 'northbeach_animation_2026', channel: 'convention_floor', name: 'Northbeach Animation Festival', city: CITY.northbeach,
    opens: 58, closes: 59, flexible: false, processingDays: 0, admissionUsd: 34,
    offers: ['abara_vos', 'brecht', 'nkemelu'],
    hazardRate: 0.031,
    blurb: 'Two-day festival. The only witnessed route to the Lantern Bearers voice cast all year.',
  },
  {
    slug: 'bayou_verge_con_2026', channel: 'convention_floor', name: 'Bayou Verge Con', city: CITY.vergeLanding,
    opens: 72, closes: 74, flexible: false, processingDays: 0, admissionUsd: 41,
    offers: ['tidewell', 'delacroix_mbeki', 'oyelaran', 'achebe_ruiz', 'vantonen'],
    hazardRate: 0.035,
    blurb: 'Sequel-heavy guest list while Cinder Line is still current.',
  },
  {
    slug: 'coldharbour_winter_salon_2026', channel: 'convention_vip', name: 'Coldharbour Winter Salon', city: CITY.coldharbour,
    opens: 96, closes: 97, flexible: false, processingDays: 0, admissionUsd: 185,
    offers: ['karsten_bly', 'oyelaran', 'ness', 'bellweather', 'ferreira_lindqvist'],
    hazardRate: 0.018,
    blurb: 'Ticketed suite, two hundred capacity. Expensive admission buys the only unbrokered Karsten-Bly table of the year.',
  },
  {
    slug: 'vantage_point_con_2027', channel: 'convention_floor', name: 'Vantage Point Con', city: CITY.vantagePoint,
    opens: 130, closes: 132, flexible: false, processingDays: 0, admissionUsd: 44,
    offers: ['marchetti', 'adeyemi_stark', 'delgado_ashby', 'kasprzak', 'osei_trent', 'bellweather'],
    hazardRate: 0.026,
    blurb: 'Western show. The last Bellweather table before her window closes in March.',
  },
  {
    slug: 'terminus_collectibles_2027', channel: 'convention_floor', name: 'Terminus Collectibles Show', city: CITY.terminus,
    opens: 155, closes: 157, flexible: false, processingDays: 0, admissionUsd: 36,
    offers: ['ferreira_lindqvist', 'marsh_bevan', 'pell_hearn', 'ekwueme_roth', 'anand_pryce', 'ilunga', 'vantonen'],
    hazardRate: 0.029,
    blurb: 'Dealer-led show. Closes the Vector Sisters four and the Harrowgate survivors in one weekend.',
  },
  {
    slug: 'rimward_con_2027', channel: 'convention_floor', name: 'Rimward Con', city: CITY.ashvale,
    opens: 190, closes: 192, flexible: false, processingDays: 0, admissionUsd: 48,
    offers: ['oyelaran', 'vasska', 'sundaram_locke', 'achebe_ruiz', 'tidewell', 'delacroix_mbeki'],
    hazardRate: 0.024,
    blurb: 'Flagship spring show. Five of the six Ashfall principals; Barrowcliff is contractually absent.',
  },
  {
    slug: 'meridian_games_summit_2027', channel: 'convention_floor', name: 'Meridian Games Summit', city: CITY.meridian,
    opens: 203, closes: 205, flexible: false, processingDays: 0, admissionUsd: 62,
    offers: ['sorrel', 'vaandrager', 'mwangi_doyle', 'feldt'],
    hazardRate: 0.021,
    blurb: 'Industry summit. The Deep Static voice cast works this and nothing else.',
  },
  {
    slug: 'saltmarsh_testimonial_2027', channel: 'convention_floor', name: 'Saltmarsh Testimonial Weekend', city: CITY.saltmarsh,
    opens: 229, closes: 230, flexible: false, processingDays: 0, admissionUsd: 28,
    offers: ['kearsley', 'nwachukwu_grant', 'brzezinski', 'doone', 'fashanu_reid', 'perreira_lyle', 'sivertsen', 'cazenave', 'aldergrove'],
    hazardRate: 0.033,
    blurb: 'Nine of the eleven in a marquee behind the ground. Trellis appears but does not sign; Whitfield-Amadi does not attend.',
  },
  {
    slug: 'blackwater_carnival_2027', channel: 'convention_floor', name: 'Blackwater Comic Carnival', city: CITY.blackwater,
    opens: 248, closes: 250, flexible: false, processingDays: 0, admissionUsd: 40,
    offers: ['ilyich', 'torrance', 'okafor_vance', 'rademaker', 'onwuka', 'kasprzak'],
    hazardRate: 0.030,
    blurb: 'Second-tier Nine Marches guest list at first-tier prices. Useful only as a gap-filler.',
  },
  {
    slug: 'harbor_reach_expo_2027', channel: 'convention_floor', name: 'Harbor Reach Fan Expo', city: CITY.harborReach,
    opens: 282, closes: 284, flexible: false, processingDays: 0, admissionUsd: 46,
    offers: ['oyelaran', 'vasska', 'sundaram_locke', 'ferreira_lindqvist', 'ekwueme_roth', 'anand_pryce'],
    hazardRate: 0.027,
    blurb: 'East-coast anchor show. Broad guest list, long queues, reliable operations.',
  },
  {
    slug: 'starfall_media_expo_2027', channel: 'convention_vip', name: 'Starfall Media Expo', city: CITY.starfallMesa,
    opens: 306, closes: 308, flexible: false, processingDays: 0, admissionUsd: 165,
    offers: ['karsten_bly', 'tidewell', 'sundaram_locke', 'banks_nakamura', 'marchetti'],
    hazardRate: 0.019,
    blurb: 'Suite programme with a hard cap of one hundred and twenty per signer.',
  },
  {
    slug: 'cinderfell_fest_2027', channel: 'convention_floor', name: 'Cinderfell Fest', city: CITY.cinderfell,
    opens: 341, closes: 343, flexible: false, processingDays: 0, admissionUsd: 39,
    offers: ['achebe_ruiz', 'delacroix_mbeki', 'ilunga', 'vantonen', 'marsh_bevan', 'nkemelu'],
    hazardRate: 0.032,
    blurb: 'Late-summer regional. Cheap supporting signatures and very little else.',
  },
  {
    slug: 'pelican_bay_fair_2027', channel: 'convention_floor', name: 'Pelican Bay Collectors Fair', city: CITY.pelicanBay,
    opens: 371, closes: 372, flexible: false, processingDays: 0, admissionUsd: 30,
    offers: ['kearsley', 'doone', 'aldergrove', 'sivertsen', 'fashanu_reid'],
    hazardRate: 0.036,
    blurb: 'Sports-memorabilia fair. Half the 1998 squad, none of the difficult half.',
  },
  {
    slug: 'gallowmere_expo_2027', channel: 'convention_floor', name: 'Gallowmere Expo', city: CITY.gallowmere,
    opens: 381, closes: 383, flexible: false, processingDays: 0, admissionUsd: 40,
    offers: ['oyelaran', 'vasska', 'achebe_ruiz', 'ferreira_lindqvist', 'marsh_bevan', 'fenn'],
    hazardRate: 0.028,
    blurb: 'Next year of the same regional show. Guest list is an early announcement and moves.',
  },
  {
    slug: 'midcon_autumn_2027', channel: 'convention_floor', name: 'MidCon Autumn', city: CITY.kestrelCity,
    opens: 402, closes: 404, flexible: false, processingDays: 0, admissionUsd: 55,
    offers: ['banks_nakamura', 'ilyich', 'torrance', 'marchetti', 'okafor_vance', 'delgado_ashby', 'osei_trent'],
    hazardRate: 0.024,
    blurb: 'The far edge of the planning horizon. Guest list is provisional and priced as such.',
  },

  // --- Mail-in: flexible windows, opinion tier, weeks of custody.
  {
    slug: 'fathom_ashfall_winter_2026', channel: 'fathom_signings', name: 'Fathom Signings: Ashfall Winter Mail-In', city: CITY.fathomRidge,
    opens: 28, closes: 96, flexible: true, processingDays: 21, admissionUsd: 0,
    offers: ['oyelaran', 'vasska', 'barrowcliff', 'achebe_ruiz', 'ness'],
    hazardRate: 0.012,
    blurb: 'Ten-week send-in window. The only route to Barrowcliff, at opinion tier, with the item away for two months.',
  },
  {
    slug: 'fathom_barrowcliff_exclusive_2027', channel: 'fathom_signings', name: 'Fathom Signings: Barrowcliff Exclusive Window', city: CITY.fathomRidge,
    opens: 124, closes: 180, flexible: true, processingDays: 24, admissionUsd: 0,
    offers: ['barrowcliff', 'sundaram_locke'],
    hazardRate: 0.014,
    blurb: 'Single-signer exclusive at a premium. Fathom knows it is the only door and prices accordingly.',
  },
  {
    slug: 'northgate_nine_marches_2026', channel: 'northgate_ink', name: 'Northgate Ink: Nine Marches Mail Call', city: CITY.northgate,
    opens: 45, closes: 120, flexible: true, processingDays: 18, admissionUsd: 0,
    offers: ['torrance', 'okafor_vance', 'osei_trent', 'rademaker', 'kasprzak', 'delgado_ashby'],
    hazardRate: 0.010,
    blurb: 'Best custody record of the three promoters, and the only send-in route to Osei-Trent.',
  },
  {
    slug: 'northgate_solheim_park_2027', channel: 'northgate_ink', name: 'Northgate Ink: Solheim-Park Exclusive', city: CITY.northgate,
    opens: 210, closes: 265, flexible: true, processingDays: 20, admissionUsd: 0,
    offers: ['solheim_park', 'delacroix_mbeki'],
    hazardRate: 0.011,
    blurb: 'The other half of the Cinder Line exclusivity problem. Cannot be combined with the Fathom window without shipping the item twice.',
  },
  {
    slug: 'relay_lantern_cels_2027', channel: 'relay_signature', name: 'Relay Signature Co.: Lantern Bearers Cel Programme', city: CITY.relayJunction,
    opens: 160, closes: 215, flexible: true, processingDays: 30, admissionUsd: 0,
    offers: ['abara_vos', 'brecht', 'nkemelu', 'egilsson_ward'],
    hazardRate: 0.016,
    blurb: 'Closes the full four in one shipment. Relay has the worst custody numbers in the file and this is a cel.',
  },
  {
    slug: 'relay_deep_static_2027', channel: 'relay_signature', name: 'Relay Signature Co.: Deep Static Send-In', city: CITY.relayJunction,
    opens: 255, closes: 310, flexible: true, processingDays: 28, admissionUsd: 0,
    offers: ['sorrel', 'ashgrove', 'mwangi_doyle', 'feldt'],
    hazardRate: 0.015,
    blurb: 'The only route to Ashgrove. Everything else here is obtainable witnessed at Meridian for less.',
  },
  {
    slug: 'agent_mail_harrowgate_rolling', channel: 'agent_mail', name: 'Agent Mail: Harrowgate Rolling', city: CITY.coldharbour,
    opens: 10, closes: 400, flexible: true, processingDays: 55, admissionUsd: 0,
    offers: ['ferreira_lindqvist', 'marsh_bevan', 'pell_hearn'],
    hazardRate: 0.070,
    blurb: 'Post it to representation and hope. No fee and no tier: a signature obtained here is worth less than the postage on a good item.',
  },

  // --- Private signings: fixed single-day sessions, witnessed, expensive.
  {
    slug: 'bellhouse_baig_private_2027', channel: 'bellhouse_brokerage', name: 'Bellhouse Brokerage: Yusra Baig Session', city: CITY.coldharbour,
    opens: 142, closes: 142, flexible: false, processingDays: 9, admissionUsd: 0,
    offers: ['baig'],
    hazardRate: 0.008,
    blurb: 'Forty items, one afternoon, Sentinel in the room. The only Baig signature obtainable at any price.',
  },
  {
    slug: 'sentinel_karsten_bly_2027', channel: 'sentinel_private', name: 'Sentinel Private Sessions: Karsten-Bly', city: CITY.ashvale,
    opens: 268, closes: 268, flexible: false, processingDays: 7, admissionUsd: 0,
    offers: ['karsten_bly', 'oyelaran'],
    hazardRate: 0.007,
    blurb: 'Serialized witnessed LOA per item. Twice the Coldharbour fee and none of the queue risk.',
  },
  {
    slug: 'bellhouse_trellis_private_2027', channel: 'bellhouse_brokerage', name: 'Bellhouse Brokerage: Davey Trellis Session', city: CITY.saltmarsh,
    opens: 232, closes: 232, flexible: false, processingDays: 10, admissionUsd: 0,
    offers: ['trellis', 'kearsley'],
    hazardRate: 0.009,
    blurb: 'Testimonial-committee session, twenty-five items. Books out inside an hour of announcement.',
  },
];

/**
 * A ConventionEvent is emitted for EVERY window, mail-in ones included.
 * `Opportunity.eventId` is a foreign key with no null branch, and the DP
 * charges event hazard once per distinct event entered -- so a mail-in window
 * with no event row would either crash the lookup or silently escape the
 * once-per-event hazard charge.
 */
function buildEvents(seed: number): readonly ConventionEvent[] {
  const rows = WINDOW_SEEDS.map<ConventionEvent>((w) => {
    const rng = rngFor(seed, `event:${w.slug}`);
    return {
      id: eventId(w.slug),
      name: w.name,
      city: w.city,
      startDay: day(w.opens),
      endDay: day(w.closes),
      // Announced between ten days and eight months ago. Always <= WORLD_NOW,
      // because a world observed now cannot contain an unannounced event.
      knownAsOf: day(-randInt(rng, 10, 240)),
      cancelledAsOf: w.cancelledAt === undefined ? null : day(w.cancelledAt),
      blurb: w.blurb,
    };
  });
  return sorted(rows, chain(
    byNumber<ConventionEvent>((x) => x.startDay),
    byString<ConventionEvent>((x) => x.id),
  ));
}

/**
 * Offers are FILTERED, not merely authored carefully.
 *
 * An exclusivity or lifecycle violation in this table -- Barrowcliff quoted at
 * a convention, a fee quoted for a signer who died in 2011 -- would not fail a
 * type check. It would produce a plan the operator cannot execute, which is
 * worse than no plan. So the four hard constraints are enforced here, once,
 * and the world file cannot express an infeasible offer.
 */
function offersFor(seed: number, w: WindowSeed): readonly SignerOffer[] {
  const kind = CHANNEL_KIND_BY_SLUG.get(w.channel)!;
  const openDay = day(w.opens);
  const rows: SignerOffer[] = [];
  for (const slug of w.offers) {
    const s = SIGNER_BY_SLUG.get(slug);
    if (s === undefined) continue;
    if (s.status === 'DECEASED' || s.status === 'RETIRED') continue;
    if (s.closedOn !== undefined && toEpochDay(s.closedOn) < openDay) continue;
    if (s.exclusiveTo !== undefined && s.exclusiveTo !== w.channel) continue;
    if (s.status === 'PRIVATE_ONLY' && kind !== 'PRIVATE_SIGNING') continue;
    const rng = rngFor(seed, `offer:${w.slug}:${slug}`);
    const base = Math.round(s.feeUsd * CHANNEL_FEE_MULTIPLIER[kind]);
    rows.push({
      signerId: sgn(slug),
      feeCents: base === 0 ? cents(0) : cents(base + randInt(rng, -2, 3) * 5),
      // Awkward-format surcharge: helmets, jerseys and cels cost the table time.
      formatSurchargeCents: kind === 'PRIVATE_SIGNING' ? cents(0) : cents(randInt(rng, 0, 6) * 10),
    });
  }
  return sorted(rows, byString<SignerOffer>((x) => x.signerId));
}

function buildWindows(seed: number): readonly SigningWindow[] {
  const rows = WINDOW_SEEDS.map<SigningWindow>((w) => {
    const rng = rngFor(seed, `window:${w.slug}`);
    return {
      id: eventId(w.slug),
      channelId: chn(w.channel),
      city: w.city,
      openDay: day(w.opens),
      closeDay: day(w.closes),
      flexible: w.flexible,
      processingDays: w.processingDays,
      admissionCents: cents(w.admissionUsd),
      offers: offersFor(seed, w),
      eventHazardPpm: ppmFromRate(w.hazardRate),
      knownAsOf: day(-randInt(rng, 10, 240)),
      cancelledAsOf: w.cancelledAt === undefined ? null : day(w.cancelledAt),
    };
  });
  return sorted(rows, chain(
    byNumber<SigningWindow>((x) => x.openDay),
    byString<SigningWindow>((x) => x.id),
  ));
}

/* ------------------------------------------------------------ runners */

interface RunnerSeed {
  readonly slug: string;
  readonly name: string;
  readonly home: string;
  readonly dayRateUsd: number;
  readonly circuit: readonly string[];
  readonly bondedUsd: number;
  readonly insured: boolean;
  readonly darkRate: number;
  readonly engagements: number;
  readonly incidents: number;
  readonly blurb: string;
}

const RUNNER_SEEDS: readonly RunnerSeed[] = [
  { slug: 'okonkwo_hall', name: 'Dez Okonkwo-Hall', home: CITY.kestrelCity, dayRateUsd: 265, circuit: [CITY.kestrelCity, CITY.copperline, CITY.gallowmere, CITY.coldharbour], bondedUsd: 50000, insured: true, darkRate: 0.0008, engagements: 214, incidents: 1, blurb: 'Nine years on the midwest circuit. Photographs every handover unprompted.' },
  { slug: 'vantablack', name: 'Mira Vantablack', home: CITY.ashvale, dayRateUsd: 245, circuit: [CITY.ashvale, CITY.blackwater, CITY.starfallMesa], bondedUsd: 40000, insured: true, darkRate: 0.0011, engagements: 178, incidents: 0, blurb: 'West-coast specialist. Will not take curved or oversized items.' },
  { slug: 'threepwood_iyer', name: 'Sam Threepwood-Iyer', home: CITY.terminus, dayRateUsd: 230, circuit: [CITY.terminus, CITY.pelicanBay, CITY.vergeLanding], bondedUsd: 35000, insured: true, darkRate: 0.0014, engagements: 141, incidents: 1, blurb: 'Southern circuit. Cheap for the coverage, slower than the rate suggests.' },
  { slug: 'calloway_rhee', name: 'Odette Calloway-Rhee', home: CITY.harborReach, dayRateUsd: 275, circuit: [CITY.harborReach, CITY.coldharbour, CITY.northgate], bondedUsd: 60000, insured: true, darkRate: 0.0006, engagements: 302, incidents: 1, blurb: 'The default choice for anything over five thousand dollars insured.' },
  { slug: 'bhatt_moreno', name: 'Ravi Bhatt-Moreno', home: CITY.meridian, dayRateUsd: 210, circuit: [CITY.meridian, CITY.terminus, CITY.starfallMesa], bondedUsd: 25000, insured: true, darkRate: 0.0016, engagements: 96, incidents: 0, blurb: 'Games-circuit regular. Knows every summit floor manager by name.' },
  { slug: 'stroud', name: 'Winifred Stroud', home: CITY.cinderfell, dayRateUsd: 220, circuit: [CITY.cinderfell, CITY.vantagePoint, CITY.ashvale], bondedUsd: 30000, insured: true, darkRate: 0.0013, engagements: 133, incidents: 2, blurb: 'Two documented late returns, both weather. Otherwise clean.' },
  { slug: 'adeleke_frost', name: 'Tunde Adeleke-Frost', home: CITY.vergeLanding, dayRateUsd: 195, circuit: [CITY.vergeLanding, CITY.pelicanBay, CITY.saltmarsh], bondedUsd: 20000, insured: true, darkRate: 0.0019, engagements: 74, incidents: 0, blurb: 'Newer to the network. Rate reflects the thin record, not the work.' },
  { slug: 'pertwee_nagy', name: 'Iris Pertwee-Nagy', home: CITY.northbeach, dayRateUsd: 240, circuit: [CITY.northbeach, CITY.ashvale, CITY.relayJunction], bondedUsd: 35000, insured: true, darkRate: 0.0010, engagements: 165, incidents: 0, blurb: 'Animation-festival specialist. Handles cels correctly, which is rarer than it should be.' },
  { slug: 'halloran', name: 'Cassius Halloran', home: CITY.coldharbour, dayRateUsd: 310, circuit: [CITY.coldharbour, CITY.kestrelCity, CITY.harborReach], bondedUsd: 100000, insured: true, darkRate: 0.0004, engagements: 388, incidents: 0, blurb: 'Museum-grade handling and a bond to match. Expensive, and worth it above ten thousand.' },
  { slug: 'okpara_lind', name: 'Nneka Okpara-Lind', home: CITY.copperline, dayRateUsd: 185, circuit: [CITY.copperline, CITY.kestrelCity, CITY.northgate], bondedUsd: 15000, insured: true, darkRate: 0.0021, engagements: 68, incidents: 0, blurb: 'Cheapest bonded option in the midwest. Bond will not cover a grail item.' },
  { slug: 'vasilenko', name: 'Grigor Vasilenko', home: CITY.blackwater, dayRateUsd: 175, circuit: [CITY.blackwater, CITY.ashvale, CITY.saltmarsh], bondedUsd: 0, insured: false, darkRate: 0.0290, engagements: 52, incidents: 6, blurb: 'Six incidents in fifty-two engagements, one of them an item that never came back. Unbonded and uninsured. Left in the network deliberately: a marketplace that only lists good runners cannot teach anyone to read a record.' },
  { slug: 'ferris_amankwah', name: 'Delia Ferris-Amankwah', home: CITY.starfallMesa, dayRateUsd: 255, circuit: [CITY.starfallMesa, CITY.meridian, CITY.pelicanBay], bondedUsd: 45000, insured: true, darkRate: 0.0009, engagements: 190, incidents: 1, blurb: 'Southwest circuit. Books out four months ahead for suite programmes.' },
  { slug: 'quintero_swale', name: 'Rafael Quintero-Swale', home: CITY.saltmarsh, dayRateUsd: 200, circuit: [CITY.saltmarsh, CITY.harborReach, CITY.vergeLanding], bondedUsd: 25000, insured: true, darkRate: 0.0015, engagements: 112, incidents: 1, blurb: 'Sports-memorabilia specialist. Handles shirts and balls; declines paper.' },
  { slug: 'ellery', name: 'Josiah Ellery', home: CITY.relayJunction, dayRateUsd: 165, circuit: [CITY.relayJunction, CITY.northgate, CITY.fathomRidge], bondedUsd: 12000, insured: true, darkRate: 0.0024, engagements: 59, incidents: 1, blurb: 'Works the promoter depots rather than the show floors. Useful only for send-in legs.' },
];

const run = (slug: string): RunnerId => runnerId(slug);

function buildRunners(): readonly Runner[] {
  const rows = RUNNER_SEEDS.map<Runner>((r) => ({
    id: run(r.slug),
    name: r.name,
    homeCity: r.home,
    dayRateCents: cents(r.dayRateUsd),
    circuit: sorted(r.circuit, byString<string>((x) => x)),
    bondedToCents: cents(r.bondedUsd),
    insured: r.insured,
    darkHazardPpm: ppmFromRate(r.darkRate),
    completedEngagements: r.engagements,
    incidents: r.incidents,
    blurb: r.blurb,
  }));
  return sorted(rows, chain(
    byString<Runner>((x) => x.homeCity),
    byString<Runner>((x) => x.name),
    byString<Runner>((x) => x.id),
  ));
}

/* -------------------------------------------------------------- comps */

const HOUSES = ['Ironvane Auctions', 'Halyard & Co.', 'Pellitt Bros.', 'Kestrel Marketplace'] as const;

/** Tier factor on realised price. The whole authentication product collapses
 *  to a binary if these are not distinct. */
const TIER_FACTOR: Readonly<Record<AuthTier, number>> = {
  WITNESSED: 1, OPINION: 0.78, UNAUTHENTICATED: 0.46,
};

const CONDITION_FACTOR: Readonly<Record<ObjectCondition, number>> = {
  MINT: 1.12, NEAR_MINT: 1, VERY_FINE: 0.9, FINE: 0.78, GOOD: 0.62, POOR: 0.38,
};

const COMP_CONDITIONS: readonly ObjectCondition[] = ['MINT', 'NEAR_MINT', 'NEAR_MINT', 'VERY_FINE', 'VERY_FINE', 'FINE', 'GOOD'];
const COMP_TIERS: readonly AuthTier[] = ['WITNESSED', 'WITNESSED', 'WITNESSED', 'OPINION', 'OPINION', 'OPINION', 'UNAUTHENTICATED'];

const FORMAT_CODE: Readonly<Record<ItemFormat, string>> = {
  ONE_SHEET_POSTER: 'onesheet', MINI_POSTER: 'mini', PHOTO_8X10: 'photo', SCRIPT: 'script',
  HELMET: 'helmet', BALL: 'ball', JERSEY: 'jersey', VINYL_SLEEVE: 'sleeve',
  TRADING_CARD: 'card', CEL: 'cel',
};

interface CompRecipe {
  readonly property: string;
  readonly set: string | null;
  readonly format: ItemFormat;
  readonly count: number;
  /** Hammer for a single-signature example in NEAR_MINT at witnessed tier. */
  readonly baseUsd: number;
  readonly minSigs: number;
  readonly maxSigs: number;
}

const COMP_RECIPES: readonly CompRecipe[] = [
  { property: 'ashfall-protocol', set: 'ashfall_hero_five', format: 'ONE_SHEET_POSTER', count: 12, baseUsd: 900, minSigs: 2, maxSigs: 6 },
  { property: 'ashfall-protocol', set: 'ashfall_principal_six', format: 'PHOTO_8X10', count: 6, baseUsd: 260, minSigs: 1, maxSigs: 5 },
  { property: 'ashfall-protocol', set: 'ashfall_directors_cut', format: 'SCRIPT', count: 3, baseUsd: 640, minSigs: 2, maxSigs: 7 },
  { property: 'ashfall-protocol-ii', set: 'ashfall_ii_cinder_four', format: 'ONE_SHEET_POSTER', count: 7, baseUsd: 700, minSigs: 2, maxSigs: 5 },
  { property: 'ashfall-protocol-ii', set: 'ashfall_ii_returning_three', format: 'PHOTO_8X10', count: 4, baseUsd: 240, minSigs: 1, maxSigs: 4 },
  { property: 'nine-marches', set: 'nine_marches_council', format: 'PHOTO_8X10', count: 8, baseUsd: 300, minSigs: 2, maxSigs: 6 },
  { property: 'nine-marches', set: 'nine_marches_first_watch', format: 'ONE_SHEET_POSTER', count: 5, baseUsd: 560, minSigs: 2, maxSigs: 5 },
  { property: 'nine-marches', set: 'nine_marches_final_march', format: 'VINYL_SLEEVE', count: 3, baseUsd: 280, minSigs: 2, maxSigs: 5 },
  { property: 'vector-sisters', set: 'vector_sisters_four', format: 'ONE_SHEET_POSTER', count: 6, baseUsd: 480, minSigs: 2, maxSigs: 4 },
  { property: 'vector-sisters', set: 'vector_sisters_lead_three', format: 'PHOTO_8X10', count: 3, baseUsd: 200, minSigs: 1, maxSigs: 4 },
  { property: 'harrowgate', set: 'harrowgate_principal_four', format: 'ONE_SHEET_POSTER', count: 6, baseUsd: 2200, minSigs: 2, maxSigs: 4 },
  { property: 'harrowgate', set: 'harrowgate_survivors_three', format: 'PHOTO_8X10', count: 3, baseUsd: 320, minSigs: 1, maxSigs: 3 },
  { property: 'deep-static', set: 'deep_static_voice_four', format: 'VINYL_SLEEVE', count: 4, baseUsd: 260, minSigs: 1, maxSigs: 4 },
  { property: 'deep-static', set: 'deep_static_full_five', format: 'MINI_POSTER', count: 3, baseUsd: 340, minSigs: 2, maxSigs: 5 },
  { property: 'lantern-bearers', set: 'lantern_full_four', format: 'CEL', count: 5, baseUsd: 950, minSigs: 1, maxSigs: 4 },
  { property: 'lantern-bearers', set: 'lantern_voice_three', format: 'ONE_SHEET_POSTER', count: 2, baseUsd: 420, minSigs: 1, maxSigs: 3 },
  { property: 'saltmarsh-united', set: 'saltmarsh_treble_xi', format: 'JERSEY', count: 6, baseUsd: 1300, minSigs: 4, maxSigs: 11 },
  { property: 'saltmarsh-united', set: 'saltmarsh_front_three', format: 'BALL', count: 4, baseUsd: 380, minSigs: 2, maxSigs: 3 },
];

function buildComps(seed: number): readonly Comp[] {
  const rows: Comp[] = [];
  for (const recipe of COMP_RECIPES) {
    const closureCount = recipe.set === null ? Infinity : SET_BY_SLUG.get(recipe.set)!.members.length;
    for (let i = 0; i < recipe.count; i++) {
      const key = `${recipe.property.replace(/-/g, '_')}_${FORMAT_CODE[recipe.format]}_${suffix(i)}`;
      const rng = rngFor(seed, `comp:${key}`);
      const signatureCount = randInt(rng, recipe.minSigs, recipe.maxSigs);
      const authTier = COMP_TIERS[randInt(rng, 0, COMP_TIERS.length - 1)];
      const objectCondition = COMP_CONDITIONS[randInt(rng, 0, COMP_CONDITIONS.length - 1)];
      // Each additional signature adds less than the first, and the tier and
      // condition factors are multiplicative -- which is what gives the comp
      // cloud enough dispersion for a confidence band to mean anything.
      const hammer = recipe.baseUsd
        * (1 + 0.26 * (signatureCount - 1))
        * TIER_FACTOR[authTier]
        * CONDITION_FACTOR[objectCondition]
        * (0.82 + rng() * 0.36);
      rows.push({
        id: compId(key),
        propertyId: prp(recipe.property),
        // A comp belongs to a set only when it actually CLOSED that set.
        // Anything short of closure is a partial, and pricing it as a set comp
        // is how a valuation model learns that four signatures are worth five.
        setId: signatureCount >= closureCount && recipe.set !== null ? st(recipe.set) : null,
        format: recipe.format,
        soldOn: day(-randInt(rng, 25, 880)),
        house: HOUSES[randInt(rng, 0, HOUSES.length - 1)],
        hammerCents: cents(Math.round(hammer)),
        signatureCount,
        authTier,
        objectCondition,
      });
    }
  }
  return sorted(rows, chain(desc(byNumber<Comp>((x) => x.soldOn)), byString<Comp>((x) => x.id)));
}

/* ----------------------------------------------------------- listings */

interface ListingSeed {
  readonly slug: string;
  readonly property: string;
  readonly title: string;
  readonly askUsd: number;
  readonly format: ItemFormat;
  readonly condition: ObjectCondition;
  readonly claimed: readonly string[];
  readonly venue: string;
  readonly listedAt: number;
  readonly watchers: number;
}

const LISTING_SEEDS: readonly ListingSeed[] = [
  { slug: 'ashfall_onesheet_underpriced', property: 'ashfall-protocol', title: 'Ashfall Protocol one-sheet, four signatures, "unverified"', askUsd: 640, format: 'ONE_SHEET_POSTER', condition: 'NEAR_MINT', claimed: ['oyelaran', 'vasska', 'sundaram_locke', 'ness'], venue: 'Kestrel Marketplace', listedAt: -6, watchers: 14 },
  { slug: 'ashfall_onesheet_quiet', property: 'ashfall-protocol', title: 'Ashfall Protocol one-sheet, three signatures, no LOA', askUsd: 420, format: 'ONE_SHEET_POSTER', condition: 'VERY_FINE', claimed: ['oyelaran', 'achebe_ruiz', 'vasska'], venue: 'Kestrel Marketplace', listedAt: -19, watchers: 6 },
  { slug: 'ashfall_photo_lot', property: 'ashfall-protocol', title: 'Ashfall Protocol 8x10, dual-signed, estate lot', askUsd: 190, format: 'PHOTO_8X10', condition: 'MINT', claimed: ['sundaram_locke', 'achebe_ruiz'], venue: 'Pellitt Bros.', listedAt: -3, watchers: 21 },
  { slug: 'ashfall_script_sleeper', property: 'ashfall-protocol', title: 'Ashfall Protocol production draft, director-signed', askUsd: 760, format: 'SCRIPT', condition: 'FINE', claimed: ['karsten_bly'], venue: 'Ironvane Auctions', listedAt: -31, watchers: 9 },
  { slug: 'ashfall_mini_bundle', property: 'ashfall-protocol', title: 'Ashfall Protocol mini-poster, five signatures', askUsd: 880, format: 'MINI_POSTER', condition: 'NEAR_MINT', claimed: ['oyelaran', 'vasska', 'sundaram_locke', 'ness', 'achebe_ruiz'], venue: 'Kestrel Marketplace', listedAt: -11, watchers: 33 },
  { slug: 'cinder_onesheet_three', property: 'ashfall-protocol-ii', title: 'Cinder Line one-sheet, three of the new four', askUsd: 700, format: 'ONE_SHEET_POSTER', condition: 'NEAR_MINT', claimed: ['tidewell', 'delacroix_mbeki', 'solheim_park'], venue: 'Kestrel Marketplace', listedAt: -8, watchers: 18 },
  { slug: 'cinder_photo_pair', property: 'ashfall-protocol-ii', title: 'Cinder Line 8x10, returning pair', askUsd: 230, format: 'PHOTO_8X10', condition: 'MINT', claimed: ['oyelaran', 'vasska'], venue: 'Halyard & Co.', listedAt: -24, watchers: 5 },
  { slug: 'cinder_card_single', property: 'ashfall-protocol-ii', title: 'Cinder Line trading card, on-card signature', askUsd: 95, format: 'TRADING_CARD', condition: 'NEAR_MINT', claimed: ['tidewell'], venue: 'Kestrel Marketplace', listedAt: -2, watchers: 4 },
  { slug: 'marches_photo_five', property: 'nine-marches', title: 'Nine Marches cast 8x10, five signatures', askUsd: 690, format: 'PHOTO_8X10', condition: 'NEAR_MINT', claimed: ['banks_nakamura', 'ilyich', 'torrance', 'marchetti', 'adeyemi_stark'], venue: 'Ironvane Auctions', listedAt: -13, watchers: 27 },
  { slug: 'marches_onesheet_three', property: 'nine-marches', title: 'Nine Marches season one one-sheet, three of four', askUsd: 480, format: 'ONE_SHEET_POSTER', condition: 'VERY_FINE', claimed: ['banks_nakamura', 'ilyich', 'torrance'], venue: 'Kestrel Marketplace', listedAt: -5, watchers: 11 },
  { slug: 'marches_sleeve_final', property: 'nine-marches', title: 'Nine Marches score sleeve, four of the final five', askUsd: 720, format: 'VINYL_SLEEVE', condition: 'NEAR_MINT', claimed: ['bellweather', 'osei_trent', 'kasprzak', 'delgado_ashby'], venue: 'Pellitt Bros.', listedAt: -17, watchers: 41 },
  { slug: 'marches_sleeve_cheap', property: 'nine-marches', title: 'Nine Marches score sleeve, three supporting', askUsd: 210, format: 'VINYL_SLEEVE', condition: 'FINE', claimed: ['okafor_vance', 'rademaker', 'onwuka'], venue: 'Kestrel Marketplace', listedAt: -28, watchers: 3 },
  { slug: 'vector_onesheet_three', property: 'vector-sisters', title: 'Vector Sisters one-sheet, three of four', askUsd: 380, format: 'ONE_SHEET_POSTER', condition: 'MINT', claimed: ['ekwueme_roth', 'anand_pryce', 'ilunga'], venue: 'Kestrel Marketplace', listedAt: -4, watchers: 16 },
  { slug: 'vector_photo_pair', property: 'vector-sisters', title: 'Vector Sisters 8x10, dual-signed', askUsd: 155, format: 'PHOTO_8X10', condition: 'NEAR_MINT', claimed: ['ekwueme_roth', 'anand_pryce'], venue: 'Halyard & Co.', listedAt: -21, watchers: 7 },
  { slug: 'vector_mini_blank', property: 'vector-sisters', title: 'Vector Sisters mini-poster, unsigned, rolled', askUsd: 165, format: 'MINI_POSTER', condition: 'NEAR_MINT', claimed: [], venue: 'Kestrel Marketplace', listedAt: -9, watchers: 2 },
  { slug: 'harrowgate_onesheet_quist', property: 'harrowgate', title: 'Harrowgate one-sheet, three signatures inc. Quist', askUsd: 2250, format: 'ONE_SHEET_POSTER', condition: 'VERY_FINE', claimed: ['quist', 'ferreira_lindqvist', 'craith'], venue: 'Ironvane Auctions', listedAt: -12, watchers: 58 },
  { slug: 'harrowgate_onesheet_orphan', property: 'harrowgate', title: 'Harrowgate one-sheet, two signatures, no Quist', askUsd: 610, format: 'ONE_SHEET_POSTER', condition: 'FINE', claimed: ['ferreira_lindqvist', 'marsh_bevan'], venue: 'Kestrel Marketplace', listedAt: -26, watchers: 8 },
  { slug: 'harrowgate_script_pell', property: 'harrowgate', title: 'Harrowgate shooting script, director-signed', askUsd: 430, format: 'SCRIPT', condition: 'FINE', claimed: ['pell_hearn'], venue: 'Pellitt Bros.', listedAt: -34, watchers: 5 },
  { slug: 'deep_static_sleeve_pair', property: 'deep-static', title: 'Deep Static vinyl sleeve, two lead voices', askUsd: 240, format: 'VINYL_SLEEVE', condition: 'MINT', claimed: ['sorrel', 'vaandrager'], venue: 'Kestrel Marketplace', listedAt: -7, watchers: 12 },
  { slug: 'deep_static_mini_three', property: 'deep-static', title: 'Deep Static mini-poster, three of the voice four', askUsd: 350, format: 'MINI_POSTER', condition: 'NEAR_MINT', claimed: ['sorrel', 'vaandrager', 'ashgrove'], venue: 'Halyard & Co.', listedAt: -15, watchers: 19 },
  { slug: 'lantern_cel_pair', property: 'lantern-bearers', title: 'Lantern Bearers production cel, two voices, margin-signed', askUsd: 580, format: 'CEL', condition: 'VERY_FINE', claimed: ['abara_vos', 'brecht'], venue: 'Ironvane Auctions', listedAt: -10, watchers: 22 },
  { slug: 'lantern_poster_director', property: 'lantern-bearers', title: 'Lantern Bearers one-sheet, director-signed', askUsd: 250, format: 'ONE_SHEET_POSTER', condition: 'NEAR_MINT', claimed: ['egilsson_ward'], venue: 'Kestrel Marketplace', listedAt: -23, watchers: 4 },
  { slug: 'saltmarsh_jersey_nine', property: 'saltmarsh-united', title: '1998 Treble home shirt, nine of eleven', askUsd: 1950, format: 'JERSEY', condition: 'VERY_FINE', claimed: ['kearsley', 'nwachukwu_grant', 'brzezinski', 'doone', 'fashanu_reid', 'perreira_lyle', 'sivertsen', 'cazenave', 'aldergrove'], venue: 'Pellitt Bros.', listedAt: -14, watchers: 37 },
  { slug: 'saltmarsh_ball_two', property: 'saltmarsh-united', title: '1998 match ball, two of the front three', askUsd: 330, format: 'BALL', condition: 'NEAR_MINT', claimed: ['kearsley', 'nwachukwu_grant'], venue: 'Kestrel Marketplace', listedAt: -20, watchers: 9 },
];

function buildListings(seed: number): readonly Listing[] {
  const rows = LISTING_SEEDS.map<Listing>((l) => {
    const rng = rngFor(seed, `listing:${l.slug}`);
    return {
      id: listingId(l.slug),
      propertyId: prp(l.property),
      title: l.title,
      // Sellers price in round-ish numbers and then shade. The dispersion is
      // the whole point of the radar: a flat ask makes every listing equally
      // mispriced, which is the same as none of them being mispriced.
      askCents: cents(l.askUsd + randInt(rng, -6, 6) * 5),
      format: l.format,
      objectCondition: l.condition,
      claimedSigners: sorted(l.claimed.map(sgn), byString<SignerId>((x) => x)),
      venue: l.venue,
      listedOn: day(l.listedAt),
      competingWatchers: l.watchers,
    };
  });
  return sorted(rows, chain(desc(byNumber<Listing>((x) => x.listedOn)), byString<Listing>((x) => x.id)));
}

/* -------------------------------------------------------------- items */

interface ItemSeed {
  readonly slug: string;
  readonly property: string;
  readonly title: string;
  readonly format: ItemFormat;
  readonly condition: ObjectCondition;
  readonly baseUsd: number;
  readonly ceilingUsd: number;
  readonly placement: PlacementPreset;
  readonly personalised: boolean;
  readonly signed: readonly string[];
  readonly tainted?: readonly string[];
  readonly acquiredUsd: number | null;
}

const ITEM_SEEDS: readonly ItemSeed[] = [
  { slug: 'ashfall_one_sheet_voss', property: 'ashfall-protocol', title: 'The Ashfall Protocol -- US one-sheet (Voss consignment)', format: 'ONE_SHEET_POSTER', condition: 'NEAR_MINT', baseUsd: 620, ceilingUsd: 5200, placement: 'BALANCED', personalised: false, signed: ['oyelaran', 'vasska', 'sundaram_locke', 'ness'], acquiredUsd: 890 },
  { slug: 'ashfall_one_sheet_bramble', property: 'ashfall-protocol', title: 'The Ashfall Protocol -- US one-sheet (Bramble & Kite)', format: 'ONE_SHEET_POSTER', condition: 'VERY_FINE', baseUsd: 540, ceilingUsd: 4600, placement: 'CROWDED_CORNER', personalised: false, signed: ['oyelaran', 'vasska', 'barrowcliff'], acquiredUsd: 640 },
  { slug: 'ashfall_photo_kite', property: 'ashfall-protocol', title: 'The Ashfall Protocol -- 8x10 unit still, inscribed', format: 'PHOTO_8X10', condition: 'MINT', baseUsd: 85, ceilingUsd: 1400, placement: 'BALANCED', personalised: true, signed: ['achebe_ruiz', 'sundaram_locke'], acquiredUsd: 190 },
  { slug: 'ashfall_script_sable', property: 'ashfall-protocol', title: 'The Ashfall Protocol -- production draft, second revision', format: 'SCRIPT', condition: 'FINE', baseUsd: 340, ceilingUsd: 3800, placement: 'BORDER_ONLY', personalised: false, signed: ['karsten_bly', 'oyelaran'], acquiredUsd: 520 },
  { slug: 'ashfall_mini_poster_lark', property: 'ashfall-protocol', title: 'The Ashfall Protocol -- mini-poster, five of six', format: 'MINI_POSTER', condition: 'NEAR_MINT', baseUsd: 180, ceilingUsd: 2100, placement: 'BALANCED', personalised: false, signed: ['oyelaran', 'vasska', 'sundaram_locke', 'achebe_ruiz', 'ness'], acquiredUsd: 760 },
  { slug: 'ashfall_one_sheet_tainted', property: 'ashfall-protocol', title: 'The Ashfall Protocol -- US one-sheet (Dunmore intake)', format: 'ONE_SHEET_POSTER', condition: 'VERY_FINE', baseUsd: 590, ceilingUsd: 5000, placement: 'BALANCED', personalised: false, signed: ['oyelaran', 'sundaram_locke', 'ness'], tainted: ['vasska'], acquiredUsd: 1150 },
  { slug: 'cinder_one_sheet_hollis', property: 'ashfall-protocol-ii', title: 'Cinder Line -- US one-sheet (Hollis consignment)', format: 'ONE_SHEET_POSTER', condition: 'NEAR_MINT', baseUsd: 480, ceilingUsd: 4400, placement: 'BALANCED', personalised: false, signed: ['tidewell', 'delacroix_mbeki', 'solheim_park'], acquiredUsd: 700 },
  { slug: 'cinder_photo_derry', property: 'ashfall-protocol-ii', title: 'Cinder Line -- 8x10 unit still, returning pair', format: 'PHOTO_8X10', condition: 'MINT', baseUsd: 70, ceilingUsd: 1250, placement: 'BALANCED', personalised: false, signed: ['oyelaran', 'vasska'], acquiredUsd: 240 },
  { slug: 'cinder_one_sheet_marrow', property: 'ashfall-protocol-ii', title: 'Cinder Line -- US one-sheet (Marrow consignment)', format: 'ONE_SHEET_POSTER', condition: 'MINT', baseUsd: 520, ceilingUsd: 5600, placement: 'BALANCED', personalised: false, signed: ['tidewell', 'baig', 'delacroix_mbeki'], acquiredUsd: 980 },
  { slug: 'cinder_trading_card', property: 'ashfall-protocol-ii', title: 'Cinder Line -- on-card signature, base set', format: 'TRADING_CARD', condition: 'NEAR_MINT', baseUsd: 45, ceilingUsd: 900, placement: 'BORDER_ONLY', personalised: false, signed: ['tidewell'], acquiredUsd: 95 },
  { slug: 'marches_photo_council', property: 'nine-marches', title: 'The Nine Marches -- council cast 8x10, five of six', format: 'PHOTO_8X10', condition: 'NEAR_MINT', baseUsd: 90, ceilingUsd: 2600, placement: 'BALANCED', personalised: false, signed: ['banks_nakamura', 'ilyich', 'torrance', 'marchetti', 'adeyemi_stark'], acquiredUsd: 640 },
  { slug: 'marches_one_sheet_first_watch', property: 'nine-marches', title: 'The Nine Marches -- season one one-sheet', format: 'ONE_SHEET_POSTER', condition: 'VERY_FINE', baseUsd: 300, ceilingUsd: 3400, placement: 'BALANCED', personalised: false, signed: ['banks_nakamura', 'ilyich', 'torrance'], acquiredUsd: 480 },
  { slug: 'marches_script_final', property: 'nine-marches', title: 'The Nine Marches -- series finale script, four of the final five', format: 'SCRIPT', condition: 'FINE', baseUsd: 260, ceilingUsd: 3000, placement: 'BORDER_ONLY', personalised: false, signed: ['bellweather', 'osei_trent', 'kasprzak', 'delgado_ashby'], acquiredUsd: 720 },
  { slug: 'marches_vinyl_manderley', property: 'nine-marches', title: 'The Nine Marches -- score sleeve, three supporting', format: 'VINYL_SLEEVE', condition: 'NEAR_MINT', baseUsd: 60, ceilingUsd: 1900, placement: 'BALANCED', personalised: false, signed: ['okafor_vance', 'rademaker', 'onwuka'], acquiredUsd: 210 },
  { slug: 'vector_one_sheet_tutorial', property: 'vector-sisters', title: 'Vector Sisters -- US one-sheet, three of four', format: 'ONE_SHEET_POSTER', condition: 'MINT', baseUsd: 260, ceilingUsd: 2400, placement: 'BALANCED', personalised: false, signed: ['ekwueme_roth', 'anand_pryce', 'ilunga'], acquiredUsd: 380 },
  { slug: 'vector_photo_pair', property: 'vector-sisters', title: 'Vector Sisters -- 8x10 unit still, Lead Three closed', format: 'PHOTO_8X10', condition: 'NEAR_MINT', baseUsd: 65, ceilingUsd: 1100, placement: 'BALANCED', personalised: false, signed: ['ekwueme_roth', 'anand_pryce', 'ilunga'], acquiredUsd: 150 },
  { slug: 'vector_mini_poster_blank', property: 'vector-sisters', title: 'Vector Sisters -- mini-poster, unsigned stock', format: 'MINI_POSTER', condition: 'NEAR_MINT', baseUsd: 140, ceilingUsd: 1800, placement: 'BALANCED', personalised: false, signed: [], acquiredUsd: 165 },
  { slug: 'vector_one_sheet_inscribed', property: 'vector-sisters', title: 'Vector Sisters -- US one-sheet, heavily inscribed', format: 'ONE_SHEET_POSTER', condition: 'VERY_FINE', baseUsd: 240, ceilingUsd: 2200, placement: 'ACROSS_ARTWORK', personalised: true, signed: ['ekwueme_roth', 'ilunga', 'vantonen'], acquiredUsd: 300 },
  { slug: 'harrowgate_one_sheet_grail', property: 'harrowgate', title: 'Harrowgate -- US one-sheet, Quist-signed', format: 'ONE_SHEET_POSTER', condition: 'VERY_FINE', baseUsd: 700, ceilingUsd: 8600, placement: 'BALANCED', personalised: false, signed: ['quist', 'ferreira_lindqvist', 'craith'], acquiredUsd: 2100 },
  { slug: 'harrowgate_one_sheet_orphan', property: 'harrowgate', title: 'Harrowgate -- US one-sheet, no Quist', format: 'ONE_SHEET_POSTER', condition: 'FINE', baseUsd: 560, ceilingUsd: 4200, placement: 'BALANCED', personalised: false, signed: ['ferreira_lindqvist', 'marsh_bevan'], acquiredUsd: 640 },
  { slug: 'harrowgate_photo_crowded', property: 'harrowgate', title: 'Harrowgate -- 8x10 unit still, corner-crowded', format: 'PHOTO_8X10', condition: 'GOOD', baseUsd: 80, ceilingUsd: 1500, placement: 'CROWDED_CORNER', personalised: false, signed: ['ferreira_lindqvist', 'marsh_bevan', 'pell_hearn'], acquiredUsd: 210 },
  { slug: 'harrowgate_script_pell', property: 'harrowgate', title: 'Harrowgate -- shooting script, director-signed', format: 'SCRIPT', condition: 'FINE', baseUsd: 380, ceilingUsd: 3600, placement: 'BORDER_ONLY', personalised: false, signed: ['pell_hearn'], acquiredUsd: 420 },
  { slug: 'deep_static_sleeve_lead', property: 'deep-static', title: 'Deep Static -- score sleeve, two lead voices', format: 'VINYL_SLEEVE', condition: 'MINT', baseUsd: 70, ceilingUsd: 1700, placement: 'BALANCED', personalised: false, signed: ['sorrel', 'vaandrager'], acquiredUsd: 220 },
  { slug: 'deep_static_mini_three', property: 'deep-static', title: 'Deep Static -- mini-poster, three of the voice four', format: 'MINI_POSTER', condition: 'NEAR_MINT', baseUsd: 130, ceilingUsd: 2000, placement: 'BALANCED', personalised: false, signed: ['sorrel', 'vaandrager', 'ashgrove'], acquiredUsd: 340 },
  { slug: 'deep_static_card_feldt', property: 'deep-static', title: 'Deep Static -- on-card signature, voice director', format: 'TRADING_CARD', condition: 'MINT', baseUsd: 40, ceilingUsd: 800, placement: 'BORDER_ONLY', personalised: false, signed: ['feldt'], acquiredUsd: 60 },
  { slug: 'lantern_cel_pair', property: 'lantern-bearers', title: 'The Lantern Bearers -- production cel, two voices', format: 'CEL', condition: 'VERY_FINE', baseUsd: 420, ceilingUsd: 3200, placement: 'BORDER_ONLY', personalised: false, signed: ['abara_vos', 'brecht'], acquiredUsd: 560 },
  { slug: 'lantern_cel_complete', property: 'lantern-bearers', title: 'The Lantern Bearers -- production cel, voice three complete', format: 'CEL', condition: 'NEAR_MINT', baseUsd: 480, ceilingUsd: 3600, placement: 'BORDER_ONLY', personalised: false, signed: ['abara_vos', 'brecht', 'nkemelu'], acquiredUsd: 900 },
  { slug: 'lantern_poster_director', property: 'lantern-bearers', title: 'The Lantern Bearers -- US one-sheet, director-signed', format: 'ONE_SHEET_POSTER', condition: 'NEAR_MINT', baseUsd: 210, ceilingUsd: 2300, placement: 'BALANCED', personalised: false, signed: ['egilsson_ward'], acquiredUsd: 240 },
  { slug: 'saltmarsh_jersey_treble', property: 'saltmarsh-united', title: 'Saltmarsh United 1998 -- home shirt, nine of eleven', format: 'JERSEY', condition: 'VERY_FINE', baseUsd: 640, ceilingUsd: 7400, placement: 'BALANCED', personalised: false, signed: ['kearsley', 'nwachukwu_grant', 'brzezinski', 'doone', 'fashanu_reid', 'perreira_lyle', 'sivertsen', 'cazenave', 'aldergrove'], acquiredUsd: 1900 },
  { slug: 'saltmarsh_ball_front_three', property: 'saltmarsh-united', title: 'Saltmarsh United 1998 -- match ball, two of the front three', format: 'BALL', condition: 'NEAR_MINT', baseUsd: 180, ceilingUsd: 2600, placement: 'BALANCED', personalised: false, signed: ['kearsley', 'nwachukwu_grant'], acquiredUsd: 320 },
];

const itm = (slug: string): ItemId => itemId(slug);

/** Tier a signature already ON an item carries, sampled from how it plausibly
 *  got there. Mixed tiers on one item are the norm, not an edge case -- which
 *  is exactly why the mixed-provenance discount exists. */
const INBOUND_TIERS: readonly AuthTier[] = ['WITNESSED', 'WITNESSED', 'OPINION', 'OPINION', 'UNAUTHENTICATED'];

function cellsFor(seed: number, item: ItemSeed): readonly SignatureCell[] {
  const roster = PROPERTY_SEEDS.find((p) => p.slug === item.property)!.roster;
  const signed = new Set(item.signed);
  const tainted = new Set(item.tainted ?? []);
  const rows = roster.map<SignatureCell>((slug) => {
    const rng = rngFor(seed, `cell:${item.slug}:${slug}`);
    const presence: SignaturePresence = tainted.has(slug)
      ? 'PRESENT_TAINTED'
      : signed.has(slug) ? 'PRESENT_GOOD' : 'ABSENT';
    if (presence === 'ABSENT') {
      return {
        signerId: sgn(slug), presence, quality: null, authTier: null, loaRef: null,
        note: 'Position open.',
      };
    }
    if (presence === 'PRESENT_TAINTED') {
      // A taint has no LOA by construction: the opinion that produced the
      // taint is a REJECTION, and serialising it as a certificate would put a
      // plausible-looking reference number on a forgery.
      return {
        signerId: sgn(slug), presence, quality: randInt(rng, 3, 6), authTier: 'UNAUTHENTICATED',
        loaRef: null,
        note: 'Rejected on examination: pen pressure and letterform inconsistent with exemplars. Unremovable.',
      };
    }
    const authTier = INBOUND_TIERS[randInt(rng, 0, INBOUND_TIERS.length - 1)];
    const serial = randInt(rng, 0x100000, 0xffffff).toString(16).toUpperCase();
    return {
      signerId: sgn(slug),
      presence,
      quality: randInt(rng, 6, 10),
      authTier,
      // Always SIM- prefixed. A certificate reference that could be mistaken
      // for a real third-party serial is the one string in this file that
      // could do harm outside the demo.
      loaRef: authTier === 'WITNESSED' ? `SIM-SNT-${serial}`
        : authTier === 'OPINION' ? `SIM-CRG-${serial}` : null,
      note: authTier === 'WITNESSED' ? 'Witnessed at signing; serialized LOA on file.'
        : authTier === 'OPINION' ? 'Opinion tier: examined from the item only.'
        : 'No accompanying documentation. Inherited from an undocumented lot.',
    };
  });
  return sorted(rows, byString<SignatureCell>((x) => x.signerId));
}

function buildItems(seed: number): readonly Item[] {
  const rows = ITEM_SEEDS.map<Item>((i) => ({
    id: itm(i.slug),
    propertyId: prp(i.property),
    title: i.title,
    format: i.format,
    objectCondition: i.condition,
    objectBaseCents: cents(i.baseUsd),
    marketCeilingCents: cents(i.ceilingUsd),
    placement: i.placement,
    personalised: i.personalised,
    cells: cellsFor(seed, i),
    acquiredForCents: i.acquiredUsd === null ? null : cents(i.acquiredUsd),
  }));
  return sorted(rows, chain(
    byString<Item>((x) => x.propertyId),
    byString<Item>((x) => x.title),
    byString<Item>((x) => x.id),
  ));
}

/* -------------------------------------------------------------- cases */

const ACTOR = {
  intake: 'analyst:intake',
  triage: 'analyst:triage',
  underwriting: 'desk:underwriting',
  planner: 'engine:planner',
  dispatch: 'ops:dispatch',
  authenticator: 'authenticator:sentinel',
  exit: 'desk:exit',
  harm: DO_NO_HARM_ACTOR,
} as const;

interface CaseEventSeed {
  /** Day offset from the case's own openedOn. MUST be non-decreasing down the
   *  list: `seq` is assigned from list position, and a ledger whose seq order
   *  disagrees with its day order is not a ledger, it is a bag. */
  readonly at: number;
  readonly kind: CaseEventKind;
  readonly actor: string;
  readonly summary: string;
  readonly signer?: string;
  readonly runner?: string;
  /** Cash movement. Positive is money OUT of the desk (fees, admission);
   *  a SETTLED entry is the net result and is negative on a losing deal. */
  readonly amountUsd?: number;
  readonly evidence?: string;
}

interface CaseSeed {
  readonly slug: string;
  readonly item: string;
  readonly set: string;
  readonly opened: number;
  readonly deadline: number;
  readonly budgetUsd: number;
  readonly consignor: string;
  readonly splitBps: number;
  readonly stage: CaseStage;
  readonly outcome: CaseOutcome | null;
  readonly events: readonly CaseEventSeed[];
}

const CASE_SEEDS: readonly CaseSeed[] = [
  {
    slug: 'vector_tutorial', item: 'vector_one_sheet_tutorial', set: 'vector_sisters_four',
    opened: -40, deadline: 85, budgetUsd: 900, consignor: 'Delaney Sprague', splitBps: 3000,
    stage: 'PLAN', outcome: null,
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'One-sheet received from Sprague. Three of the four leads present, all clean, all witnessed.' },
      { at: 2, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'Three signatures examined and passed. Object grades MINT; no personalisation; balanced placement with room in the lower third.' },
      { at: 3, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Target set: The Four. Vantonen is the only open position and she is on the circuit continuously.' },
      { at: 5, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict FULLY_COMPLETABLE. One signature, one convention, no channel constraints. The easiest file on the desk.', amountUsd: 140 },
      { at: 6, kind: 'PLAN_SELECTED', actor: ACTOR.planner, summary: 'Single leg: Terminus Collectibles Show, floor signing, witnessed. Budget consumed 18 per cent.' },
    ],
  },
  {
    slug: 'ashfall_voss_hero', item: 'ashfall_one_sheet_voss', set: 'ashfall_hero_five',
    opened: -62, deadline: 140, budgetUsd: 2400, consignor: 'Harlan Voss Estate', splitBps: 3500,
    stage: 'EXECUTE', outcome: null,
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Estate consignment. Four of the Hero Five present; Barrowcliff is the open position.' },
      { at: 3, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'All four passed. Mixed provenance: two witnessed, one opinion, one undocumented. Mixed-tier discount applies at exit.' },
      { at: 5, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Target set: Hero Five. The only remaining signature is contractually locked to Fathom Signings.' },
      { at: 7, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict FULLY_COMPLETABLE, single channel, opinion tier only. Closing the set costs the item nine weeks in Fathom custody.', amountUsd: 285 },
      { at: 9, kind: 'PLAN_SELECTED', actor: ACTOR.planner, summary: 'Fathom Signings Ashfall Winter mail-in. No witnessed alternative exists at any price.' },
      { at: 34, kind: 'LEG_DISPATCHED', actor: ACTOR.dispatch, summary: 'Shipped to the Fathom Ridge depot, double-boxed, insured to the underwritten value.', runner: 'ellery', amountUsd: 165, evidence: '/evidence/custody-fathom-ridge-intake.svg' },
      { at: 36, kind: 'CUSTODY_TRANSFER', actor: ACTOR.dispatch, summary: 'Fathom acknowledged receipt and logged the item against the winter window.', runner: 'ellery' },
    ],
  },
  {
    slug: 'ashfall_bramble', item: 'ashfall_one_sheet_bramble', set: 'ashfall_principal_six',
    opened: -18, deadline: 200, budgetUsd: 1800, consignor: 'Bramble & Kite Collection', splitBps: 4000,
    stage: 'UNDERWRITE', outcome: null,
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Three signatures present including Barrowcliff, which is the expensive one already done.' },
      { at: 2, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'All three passed. Placement is CROWDED_CORNER: the existing three occupy the lower right and the remaining three will have to go across the title block.' },
      { at: 4, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Target set: Principal Six. Open positions are Sundaram-Locke, Ness and Achebe-Ruiz.' },
      { at: 6, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict FULLY_COMPLETABLE but time-boxed: Ness closes on 1 Jan 2027, which puts a hard date on a third of the remaining work.', amountUsd: 640 },
    ],
  },
  {
    slug: 'ashfall_forgery', item: 'ashfall_one_sheet_tainted', set: 'ashfall_hero_five',
    opened: -96, deadline: -20, budgetUsd: 2200, consignor: 'Dunmore Estate', splitBps: 3000,
    stage: 'EXIT', outcome: 'WRITTEN_OFF',
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Purchased at 1,150 from an undocumented lot described as four-signature. Bought on the photographs.' },
      { at: 4, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'Corvid Review Group rejected the Vasska signature: pen pressure and letterform inconsistent with exemplars across the full date range. The other three passed.', signer: 'vasska', evidence: '/evidence/triage-dunmore-vasska-detail.svg' },
      { at: 11, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict PERMANENTLY_IMPAIRED. The taint occupies the Vasska position on a finite surface: it cannot be removed, cannot be signed over, and is not coverable. A completed item around it would be worth less than a clean four-of-five.' },
      { at: 19, kind: 'SETTLED', actor: ACTOR.exit, summary: 'Written off at cost less the residual object value. The lesson is priced at 812 dollars: this is what buying on photographs costs.', amountUsd: -812 },
    ],
  },
  {
    slug: 'marches_council', item: 'marches_photo_council', set: 'nine_marches_council',
    opened: -33, deadline: 75, budgetUsd: 700, consignor: 'Kestrel Consignments', splitBps: 2500,
    stage: 'EXECUTE', outcome: null,
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Five of the Council Six present. Fenn is the open position and he is the cheapest signature on the sheet.' },
      { at: 2, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'All five passed, four of them witnessed. Object grades NEAR_MINT.' },
      { at: 3, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Target set: The Council Six.' },
      { at: 5, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict FULLY_COMPLETABLE. One hundred dollars of fee stands between this and a closed set.', amountUsd: 100 },
      { at: 7, kind: 'PLAN_SELECTED', actor: ACTOR.planner, summary: 'MidCon Autumn floor signing, Saturday morning. Runner already engaged for two other files at the same show.' },
      { at: 24, kind: 'LEG_DISPATCHED', actor: ACTOR.dispatch, summary: 'Handed to Okonkwo-Hall with two other Kestrel City files. Day rate split three ways.', runner: 'okonkwo_hall', amountUsd: 88 },
    ],
  },
  {
    slug: 'marches_final_march', item: 'marches_script_final', set: 'nine_marches_final_march',
    opened: -180, deadline: -30, budgetUsd: 1400, consignor: 'Ferro Holdings', splitBps: 3500,
    stage: 'EXIT', outcome: 'SOLD_AS_IS',
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Finale script, three of the Final March Five present. Achterberg and Delgado-Ashby open.' },
      { at: 3, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'Three signatures passed. Bellweather present and witnessed, which is most of the value in the file.' },
      { at: 5, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Target set: Final March Five.' },
      { at: 7, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict FULLY_COMPLETABLE. Both open signers active, both on the circuit, no channel locks. Modelled closure inside four months.', amountUsd: 305 },
      { at: 9, kind: 'PLAN_SELECTED', actor: ACTOR.planner, summary: 'Two legs: Delgado-Ashby at a western show, then Achterberg through the Northgate mail call.' },
      { at: 30, kind: 'LEG_DISPATCHED', actor: ACTOR.dispatch, summary: 'Dispatched to the first leg with Stroud.', runner: 'stroud', amountUsd: 220 },
      { at: 44, kind: 'SIGNATURE_OBTAINED', actor: ACTOR.dispatch, summary: 'Delgado-Ashby obtained, witnessed, quality 9. One position remaining.', signer: 'delgado_ashby', amountUsd: 105, evidence: '/evidence/custody-vantage-point-delgado-ashby.svg' },
      { at: 52, kind: 'ITEM_RECOVERED', actor: ACTOR.dispatch, summary: 'Returned to the desk ahead of the Northgate window opening.', runner: 'stroud' },
      { at: 102, kind: 'PLAN_INVALIDATED', actor: ACTOR.planner, summary: 'Achterberg died before the Northgate window opened. The remaining leg is not delayed, it is gone: no route to that signature exists now or ever.', signer: 'achterberg' },
      { at: 108, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Re-underwritten as PERMANENTLY_INCOMPLETE. Four of five, permanently, on a set whose fifth member is now a closed population. The scarcity premium partly offsets the lost closure premium; it does not cover it.' },
      { at: 126, kind: 'LISTED', actor: ACTOR.exit, summary: 'Listed as a permanently-incomplete Final March four, disclosed in the first line of the description.' },
      { at: 150, kind: 'SETTLED', actor: ACTOR.exit, summary: 'Sold as-is at 1,640 hammer. Net to the desk after commission and the consignor split is positive, but 480 dollars below the underwritten case.', amountUsd: 214 },
    ],
  },
  {
    slug: 'harrowgate_grail', item: 'harrowgate_one_sheet_grail', set: 'harrowgate_principal_four',
    opened: -25, deadline: 170, budgetUsd: 1600, consignor: 'Ironvane Consignments', splitBps: 4500,
    stage: 'PLAN', outcome: null,
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Quist-signed one-sheet, acquired at 2,100. Quist and Craith both present, which is the hard half of the set already done.' },
      { at: 4, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'Quist signature passed on examination against the 2009-2011 exemplar range. Craith passed. Object grades VERY_FINE with light edge wear.', signer: 'quist', evidence: '/evidence/triage-harrowgate-quist-exemplar.svg' },
      { at: 6, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Target set: Principal Four. Marsh-Bevan is the only open position and she signs everything put in front of her.' },
      { at: 9, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict FULLY_COMPLETABLE. A closed Harrowgate Principal Four cannot be manufactured from scratch at any budget: two of the four members have been closed populations since 2011 and 2024 respectively. This item is the only kind that can still become one.', amountUsd: 105 },
      { at: 12, kind: 'PLAN_SELECTED', actor: ACTOR.planner, summary: 'Single witnessed leg at the Terminus Collectibles Show. Halloran engaged despite the cost: the item is insured above ten thousand.' },
    ],
  },
  {
    slug: 'harrowgate_orphan', item: 'harrowgate_one_sheet_orphan', set: 'harrowgate_survivors_three',
    opened: -11, deadline: 210, budgetUsd: 900, consignor: 'Wren Halloway', splitBps: 3000,
    stage: 'SET', outcome: null,
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Two signatures, no Quist. The seller believed the Principal Four was still achievable.' },
      { at: 3, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'Both signatures passed. Object grades FINE; there is a two-inch closed tear in the lower border that will not affect placement.' },
      { at: 5, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Principal Four is PERMANENTLY_INCOMPLETE for this item: Quist closed in 2011. Re-targeted to Survivors Three, which is still gated on Craith and therefore also closed. Escalated for a set decision the model cannot make alone.' },
    ],
  },
  {
    slug: 'cinder_hollis', item: 'cinder_one_sheet_hollis', set: 'ashfall_ii_cinder_four',
    opened: -70, deadline: 10, budgetUsd: 1500, consignor: 'Hollis & Daughter', splitBps: 3500,
    stage: 'EXIT', outcome: 'ABANDONED',
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Three of the Cinder Line Four present. Baig is the open position, and Baig is private-only.' },
      { at: 3, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'All three passed. Solheim-Park signature is opinion tier, obtained through Northgate.' },
      { at: 4, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Target set: Cinder Line Four.' },
      { at: 6, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict FULLY_COMPLETABLE against an eighty-day deadline. Tight: the only two routes to Baig inside the window are the Bellhouse session and a Copperline appearance her agent had provisionally confirmed.' },
      { at: 8, kind: 'PLAN_SELECTED', actor: ACTOR.planner, summary: 'Copperline Con floor signing chosen over the Bellhouse session on cost. Bellhouse fee is 2.2x and the deadline had slack for one reschedule.' },
      { at: 52, kind: 'LEG_DISPATCHED', actor: ACTOR.dispatch, summary: 'Handed to Okpara-Lind for the Copperline leg.', runner: 'okpara_lind', amountUsd: 185 },
      { at: 61, kind: 'EVENT_CANCELLED', actor: ACTOR.dispatch, summary: 'Copperline Con cancelled fourteen days out: the hall was condemned after a structural survey. No replacement venue, no refunded admission, no rescheduled date.' },
      { at: 61, kind: 'PLAN_INVALIDATED', actor: ACTOR.planner, summary: 'Replan returned no feasible route. The Bellhouse Baig session is 142 days out and the deadline is 10 days out. The slack that justified choosing the cheaper route is what the cancellation consumed.' },
      { at: 63, kind: 'ITEM_RECOVERED', actor: ACTOR.dispatch, summary: 'Item recovered from Okpara-Lind unsigned and undamaged. Day rate paid in full; the runner did nothing wrong.', runner: 'okpara_lind' },
      { at: 66, kind: 'ABANDONED', actor: ACTOR.exit, summary: 'Returned to the consignor at three of four. 185 dollars of runner cost and 45 of admission written off against a completion that never had a second route.', amountUsd: -230 },
    ],
  },
  {
    slug: 'cinder_marrow', item: 'cinder_one_sheet_marrow', set: 'ashfall_ii_cinder_four',
    opened: -14, deadline: 260, budgetUsd: 1900, consignor: 'Marrow Trust', splitBps: 4000,
    stage: 'PLAN', outcome: null,
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Three of four including Baig, whose signature is the one that normally blocks this set.' },
      { at: 2, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'All three passed. Baig signature carries a serialized witnessed LOA from a 2025 Bellhouse session.' },
      { at: 4, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Target set: Cinder Line Four. Solheim-Park is the open position.' },
      { at: 6, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict FULLY_COMPLETABLE, single channel. Solheim-Park is exclusive to Northgate Ink, so the closing signature will be opinion tier on an otherwise witnessed item.', amountUsd: 145 },
      { at: 9, kind: 'PLAN_SELECTED', actor: ACTOR.planner, summary: 'Northgate Solheim-Park exclusive window, 210 days out. Nothing earlier exists; the deadline was set with that in mind.' },
    ],
  },
  {
    slug: 'saltmarsh_jersey', item: 'saltmarsh_jersey_treble', set: 'saltmarsh_treble_xi',
    opened: -21, deadline: 250, budgetUsd: 2600, consignor: 'Saltmarsh Supporters Trust', splitBps: 2000,
    stage: 'UNDERWRITE', outcome: null,
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Nine of eleven on the 1998 home shirt. Trellis and Whitfield-Amadi open.' },
      { at: 4, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'All nine passed. Seven witnessed at testimonial events, two opinion. Cazenave signed in blue as always, which reads correctly on the white shirt.' },
      { at: 6, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Target set: 1998 Treble XI.' },
      { at: 9, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict PERMANENTLY_INCOMPLETE. Trellis is obtainable through the Bellhouse testimonial session at 704 dollars. Whitfield-Amadi retired from memorabilia signing in 2023 and no route exists. Ten of eleven is the ceiling, and ten of eleven has no closure premium.' },
    ],
  },
  {
    slug: 'saltmarsh_ball', item: 'saltmarsh_ball_front_three', set: 'saltmarsh_front_three',
    opened: -140, deadline: -20, budgetUsd: 800, consignor: 'Pellitt Bros. Consignments', splitBps: 3000,
    stage: 'EXIT', outcome: 'LOST_IN_TRANSIT',
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Match ball with two of the front three. Trellis open.' },
      { at: 2, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'Both signatures passed. Ball holds pressure; panels are sound.' },
      { at: 3, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Target set: Front Three.' },
      { at: 5, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict FULLY_COMPLETABLE through the Bellhouse testimonial session. Insured value 1,240.' },
      { at: 6, kind: 'PLAN_SELECTED', actor: ACTOR.planner, summary: 'Two legs: a supporting signature at the testimonial weekend, then the Bellhouse Trellis session three days later in the same city.' },
      { at: 40, kind: 'LEG_DISPATCHED', actor: ACTOR.dispatch, summary: 'Dispatched with Vasilenko on cost. He is 90 dollars a day cheaper than Quintero-Swale, unbonded, uninsured, and carrying six incidents in fifty-two engagements. The saving was 108 dollars.', runner: 'vasilenko', amountUsd: 175, evidence: '/evidence/custody-blackwater-handover.svg' },
      { at: 41, kind: 'CUSTODY_TRANSFER', actor: ACTOR.dispatch, summary: 'Custody photographed and acknowledged at the Blackwater handover.', runner: 'vasilenko' },
      { at: 43, kind: 'SIGNATURE_OBTAINED', actor: ACTOR.dispatch, summary: 'Kearsley obtained at the testimonial marquee, witnessed, quality 8.', signer: 'kearsley', amountUsd: 130 },
      { at: 52, kind: 'RUNNER_WENT_DARK', actor: ACTOR.dispatch, summary: 'Vasilenko missed the Bellhouse session and stopped responding. Last confirmed position was the marquee car park nine days earlier. Network contact lost; no further custody record exists.', runner: 'vasilenko' },
      { at: 74, kind: 'ABANDONED', actor: ACTOR.exit, summary: 'Recovery attempts closed after three weeks. The runner was unbonded and uninsured, so there is nothing to claim against and nothing to recover.', runner: 'vasilenko' },
      { at: 120, kind: 'SETTLED', actor: ACTOR.exit, summary: 'Total loss: acquisition, fee, day rate and the consignor indemnity. The 108 dollars saved on the day rate cost 1,573.', amountUsd: -1573 },
    ],
  },
  {
    slug: 'lantern_complete', item: 'lantern_cel_complete', set: 'lantern_voice_three',
    opened: -210, deadline: -40, budgetUsd: 800, consignor: 'Northbeach Animation Archive', splitBps: 3000,
    stage: 'EXIT', outcome: 'SOLD',
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Production cel with two of the three voices, both margin-signed as Brecht requires.' },
      { at: 3, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'Both passed. Cel is stable, no paint lift, signatures clear of the artwork.' },
      { at: 4, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Target set: Voice Three.' },
      { at: 6, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict FULLY_COMPLETABLE. One signature through the Relay cel programme; the risk is custody, not availability.', amountUsd: 100 },
      { at: 8, kind: 'PLAN_SELECTED', actor: ACTOR.planner, summary: 'Relay Signature Co. cel programme. Relay has the worst custody numbers of the three promoters and it is still the only route.' },
      { at: 26, kind: 'LEG_DISPATCHED', actor: ACTOR.dispatch, summary: 'Hand-carried to the Relay Junction depot by Pertwee-Nagy rather than shipped. Cels do not travel well in commercial freight.', runner: 'pertwee_nagy', amountUsd: 240 },
      { at: 68, kind: 'SIGNATURE_OBTAINED', actor: ACTOR.dispatch, summary: 'Nkemelu obtained, margin-signed, quality 9. Set closed at three of three.', signer: 'nkemelu', amountUsd: 100, evidence: '/evidence/custody-relay-junction-cel-return.svg' },
      { at: 79, kind: 'ITEM_RECOVERED', actor: ACTOR.dispatch, summary: 'Recovered from the depot and returned to the desk.', runner: 'pertwee_nagy' },
      { at: 96, kind: 'AUTHENTICATED', actor: ACTOR.authenticator, summary: 'Corvid opinion issued across all three signatures. Item is uniformly opinion tier, so no mixed-provenance discount applies.', amountUsd: 145 },
      { at: 104, kind: 'FINISHED', actor: ACTOR.exit, summary: 'Closed Voice Three. Closure premium applies in full.' },
      { at: 118, kind: 'LISTED', actor: ACTOR.exit, summary: 'Consigned to Ironvane with a 60-day window.' },
      { at: 170, kind: 'SETTLED', actor: ACTOR.exit, summary: 'Hammer 3,180 against 1,385 all-in. The closure premium was 61 per cent of the gain; the third signature cost 100 dollars.', amountUsd: 1042 },
    ],
  },
  {
    slug: 'lantern_pair', item: 'lantern_cel_pair', set: 'lantern_voice_three',
    opened: -30, deadline: 230, budgetUsd: 600, consignor: 'Northbeach Animation Archive', splitBps: 3000,
    stage: 'EXECUTE', outcome: null,
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Second cel from the same archive. Two voices present, Nkemelu open.' },
      { at: 2, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'Both passed. Object grades VERY_FINE; light acetate haze in the upper left, away from the signing margin.' },
      { at: 3, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Target set: Voice Three. Same plan as the completed file, one cycle later.' },
      { at: 5, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict FULLY_COMPLETABLE. Comparable to the closed file at 1,042 net, discounted for the haze.', amountUsd: 100 },
      { at: 7, kind: 'PLAN_SELECTED', actor: ACTOR.planner, summary: 'Northbeach Animation Festival floor signing instead of the Relay programme: witnessed tier, sixteen days sooner, and the item never leaves the city.' },
      { at: 22, kind: 'LEG_DISPATCHED', actor: ACTOR.dispatch, summary: 'Handed to Pertwee-Nagy for the festival leg.', runner: 'pertwee_nagy', amountUsd: 240 },
    ],
  },
  {
    slug: 'deep_static_mini', item: 'deep_static_mini_three', set: 'deep_static_voice_four',
    opened: -9, deadline: 300, budgetUsd: 700, consignor: 'Meridian Games Archive', splitBps: 2500,
    stage: 'PLAN', outcome: null,
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Three of the voice four. Mwangi-Doyle open, as she is on almost every Deep Static item in circulation.' },
      { at: 2, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'All three passed. Ashgrove signature is opinion tier from a Relay send-in; the other two are witnessed.' },
      { at: 4, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Target set: Principal Voice Four.' },
      { at: 6, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict FULLY_COMPLETABLE. The voice cast works one summit a year and nothing else, so the plan is one date wide.', amountUsd: 110 },
      { at: 7, kind: 'PLAN_SELECTED', actor: ACTOR.planner, summary: 'Meridian Games Summit, witnessed. The Relay send-in is cheaper and forty days later; the summit wins on tier, not on cost.' },
    ],
  },
  {
    slug: 'vector_inscribed', item: 'vector_one_sheet_inscribed', set: 'vector_sisters_four',
    opened: -55, deadline: -5, budgetUsd: 500, consignor: 'Delaney Sprague', splitBps: 3000,
    stage: 'EXIT', outcome: 'SOLD_AS_IS',
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Three of four, all three inscribed to a previous owner across the centre of the artwork.' },
      { at: 2, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'All three passed. Placement is ACROSS_ARTWORK and the inscriptions occupy the entire clear field. The only unsigned area is the sky panel above the title.' },
      { at: 3, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Target set: The Four. Anand-Pryce is the open position.' },
      { at: 5, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict FULLY_COMPLETABLE on availability. Closure premium modelled at 380 dollars.', amountUsd: 140 },
      { at: 7, kind: 'PLAN_SELECTED', actor: ACTOR.planner, summary: 'Single leg at Harbor Reach Fan Expo. 140 dollars of fee for a 380 dollar premium.' },
      { at: 9, kind: 'PLAN_INVALIDATED', actor: ACTOR.harm, summary: 'Vetoed. The only remaining placement crosses the sky panel and the existing inscriptions, and Anand-Pryce signs large. Modelled harm to the object is 540 dollars against a 380 dollar closure premium: completing this item destroys 160 dollars of value. The plan was correct and the answer is still do not do it.' },
      { at: 30, kind: 'LISTED', actor: ACTOR.exit, summary: 'Listed as-is at three of four, inscriptions disclosed and photographed.' },
      { at: 50, kind: 'SETTLED', actor: ACTOR.exit, summary: 'Hammer 690 against 300 acquisition. A modest gain, and 160 dollars better than the completed version would have been.', amountUsd: 187 },
    ],
  },
  {
    slug: 'vector_pair', item: 'vector_photo_pair', set: 'vector_sisters_lead_three',
    opened: -120, deadline: -30, budgetUsd: 400, consignor: 'Halyard Consignments', splitBps: 2500,
    stage: 'EXIT', outcome: 'SOLD',
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Dual-signed unit still. Ilunga open on the Lead Three.' },
      { at: 2, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'Both passed, both witnessed. Object grades NEAR_MINT.' },
      { at: 3, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Target set: Lead Three.' },
      { at: 4, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict FULLY_COMPLETABLE. The whole file is one signature at 130 dollars.', amountUsd: 130 },
      { at: 6, kind: 'PLAN_SELECTED', actor: ACTOR.planner, summary: 'Single leg, floor signing, no runner: the desk was attending anyway.' },
      { at: 28, kind: 'SIGNATURE_OBTAINED', actor: ACTOR.dispatch, summary: 'Ilunga obtained, witnessed, quality 9, signed in silver as she prefers.', signer: 'ilunga', amountUsd: 130 },
      { at: 34, kind: 'AUTHENTICATED', actor: ACTOR.authenticator, summary: 'Sentinel witnessed LOA issued for the third signature. Item is uniformly witnessed.', amountUsd: 65 },
      { at: 36, kind: 'FINISHED', actor: ACTOR.exit, summary: 'Closed Lead Three.' },
      { at: 48, kind: 'LISTED', actor: ACTOR.exit, summary: 'Listed on Kestrel at 640.' },
      { at: 90, kind: 'SETTLED', actor: ACTOR.exit, summary: 'Sold at 610 against 345 all-in. Small file, clean margin, no drama. Most of the book looks like this.', amountUsd: 176 },
    ],
  },
  {
    slug: 'ashfall_lark', item: 'ashfall_mini_poster_lark', set: 'ashfall_principal_six',
    opened: -300, deadline: -60, budgetUsd: 1900, consignor: 'Lark Family Trust', splitBps: 3500,
    stage: 'EXIT', outcome: 'SOLD',
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Mini-poster at four of six. Acquired at 760 on a rising Ashfall market.' },
      { at: 4, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'Four signatures passed. Two witnessed, one opinion, one undocumented: mixed tier from intake.' },
      { at: 6, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Target set: Principal Six. Ness and Barrowcliff open.' },
      { at: 8, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict FULLY_COMPLETABLE. Modelled exit 2,850 against a modelled all-in of 1,690. The Barrowcliff leg is the whole risk and it was underwritten at a single Fathom window with no alternative.' },
      { at: 10, kind: 'PLAN_SELECTED', actor: ACTOR.planner, summary: 'Ness at a regional floor signing, then Barrowcliff through the Fathom winter window.' },
      { at: 40, kind: 'LEG_DISPATCHED', actor: ACTOR.dispatch, summary: 'Dispatched with Okonkwo-Hall for the Ness leg.', runner: 'okonkwo_hall', amountUsd: 265 },
      { at: 66, kind: 'SIGNATURE_OBTAINED', actor: ACTOR.dispatch, summary: 'Ness obtained, witnessed, quality 8. Five of six.', signer: 'ness', amountUsd: 265 },
      { at: 74, kind: 'ITEM_RECOVERED', actor: ACTOR.dispatch, summary: 'Returned to the desk.', runner: 'okonkwo_hall' },
      { at: 96, kind: 'PLAN_SELECTED', actor: ACTOR.planner, summary: 'Second plan: Fathom winter mail-in for Barrowcliff. Nine weeks of custody and opinion tier on an item that is already mixed.' },
      { at: 120, kind: 'LEG_DISPATCHED', actor: ACTOR.dispatch, summary: 'Shipped to Fathom Ridge. Admission-equivalent programme fee paid up front and non-refundable.', runner: 'ellery', amountUsd: 450 },
      { at: 158, kind: 'SIGNATURE_REFUSED', actor: ACTOR.dispatch, summary: 'Fathom returned the item unsigned: the window was oversubscribed and Barrowcliff signed to his contracted ceiling before the queue reached this item. The programme fee is not refunded.', signer: 'barrowcliff' },
      { at: 166, kind: 'ITEM_RECOVERED', actor: ACTOR.dispatch, summary: 'Item returned undamaged after eleven weeks in custody.', runner: 'ellery' },
      { at: 180, kind: 'AUTHENTICATED', actor: ACTOR.authenticator, summary: 'Corvid opinion issued on the Ness signature only. Item remains mixed tier across four different provenance classes.', amountUsd: 95 },
      { at: 200, kind: 'LISTED', actor: ACTOR.exit, summary: 'Listed at five of six after the second Barrowcliff window was confirmed for a date past the deadline.' },
      { at: 240, kind: 'SETTLED', actor: ACTOR.exit, summary: 'Hammer 1,640 against 2,102 all-in. The mixed-tier discount took 14 per cent and the Ashfall market softened 9 per cent over ten months. Underwriting a single-channel signature with no alternative route is what this file cost to learn.', amountUsd: -604 },
    ],
  },
  {
    slug: 'marches_first_watch', item: 'marches_one_sheet_first_watch', set: 'nine_marches_first_watch',
    opened: -46, deadline: 120, budgetUsd: 900, consignor: 'Kestrel Consignments', splitBps: 2500,
    stage: 'EXECUTE', outcome: null,
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Season one one-sheet, three of the First Watch Four. Marchetti open.' },
      { at: 3, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'All three passed. Object grades VERY_FINE with two pin holes in the upper corners, consistent with theatrical use.' },
      { at: 4, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: 'Target set: First Watch Four.' },
      { at: 6, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict FULLY_COMPLETABLE. Marchetti rarely travels east, which fixes the plan to a western show.', amountUsd: 180 },
      { at: 8, kind: 'PLAN_SELECTED', actor: ACTOR.planner, summary: 'Vantage Point Con, floor signing. Stroud engaged; the item is inside her circuit and inside her bond.' },
      { at: 33, kind: 'LEG_DISPATCHED', actor: ACTOR.dispatch, summary: 'Handed to Stroud with a second Cinderfell file.', runner: 'stroud', amountUsd: 110 },
    ],
  },
  {
    slug: 'marches_showrunner', item: 'marches_vinyl_manderley', set: 'nine_marches_showrunner_five',
    opened: -7, deadline: 240, budgetUsd: 1200, consignor: 'Ferro Holdings', splitBps: 3000,
    stage: 'TRIAGE', outcome: null,
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Score sleeve with three supporting signatures. Consignor wants the Showrunner Five.' },
      { at: 3, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'All three passed, all opinion tier from a single Northgate send-in. None of the three is a member of the requested set: the Showrunner Five needs Manderley, who retired from signing in August 2025. Escalated before any underwriting spend.' },
    ],
  },
  {
    slug: 'deep_static_sleeve', item: 'deep_static_sleeve_lead', set: 'deep_static_voice_four',
    opened: -2, deadline: 320, budgetUsd: 600, consignor: 'Meridian Games Archive', splitBps: 2500,
    stage: 'SOURCE', outcome: null,
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Score sleeve, two lead voices, sourced from a Kestrel listing at 240 against a modelled 470. Not yet triaged.' },
    ],
  },
  {
    slug: 'ashfall_script', item: 'ashfall_script_sable', set: 'ashfall_directors_cut',
    opened: -29, deadline: 290, budgetUsd: 3200, consignor: 'Sable Literary Estate', splitBps: 4000,
    stage: 'UNDERWRITE', outcome: null,
    events: [
      { at: 0, kind: 'INTAKE', actor: ACTOR.intake, summary: 'Second-revision production draft. Karsten-Bly and Oyelaran present on the title page.' },
      { at: 4, kind: 'TRIAGE_RESULT', actor: ACTOR.triage, summary: 'Both passed. Karsten-Bly signature is witnessed from a Sentinel private session, which is the only way his signatures reach the market.' },
      { at: 6, kind: 'SET_CHOSEN', actor: ACTOR.underwriting, summary: "Target set: Director's Cut Seven. Five positions open." },
      { at: 9, kind: 'UNDERWRITTEN', actor: ACTOR.underwriting, summary: 'Verdict FULLY_COMPLETABLE and expensive. Vasska declines scripts at every show he has worked, so the Vasska position needs a brokered session at 2.2x. Barrowcliff needs a Fathom window. Ness closes on 1 Jan 2027. Three hard constraints on one file.' },
    ],
  },
];

function buildCases(): readonly Case[] {
  const rows = CASE_SEEDS.map<Case>((c) => {
    const id = caseId(c.slug);
    const openedOn = day(c.opened);
    const events = c.events.map<CaseEvent>((e, index) => ({
      caseId: id,
      // seq is list position, one-based. It is the ledger's only ordering
      // authority: two events can share a day, and several deliberately do.
      seq: index + 1,
      // Deterministic and unique per (case, seq). A retried append with the
      // same key is a no-op rather than a duplicate ledger line.
      idempotencyKey: `${c.slug}:${index + 1}:${e.kind.toLowerCase()}`,
      day: addDays(openedOn, e.at),
      kind: e.kind,
      actor: e.actor,
      summary: e.summary,
      signerId: e.signer === undefined ? null : sgn(e.signer),
      runnerId: e.runner === undefined ? null : run(e.runner),
      // Opportunity instances are derived by expand() upstream of the DP and
      // their ids are explicitly NOT a public API, so a ledger entry never
      // pins one. The window and the day are enough to reconstruct the leg.
      opportunityId: null,
      amountCents: e.amountUsd === undefined ? null : cents(e.amountUsd),
      evidenceImage: e.evidence ?? null,
    }));
    return {
      id,
      itemId: itm(c.item),
      setId: st(c.set),
      openedOn,
      deadlineDay: day(c.deadline),
      budgetCents: cents(c.budgetUsd),
      consignorName: c.consignor,
      consignorSplitBps: c.splitBps,
      stage: c.stage,
      outcome: c.outcome,
      events,
    };
  });
  return sorted(rows, chain(desc(byNumber<Case>((x) => x.openedOn)), byString<Case>((x) => x.id)));
}

/* ------------------------------------------------------------- world */

export function generateWorld(seed: number): World {
  return {
    version: WORLD_VERSION,
    seed,
    now: WORLD_NOW,
    signers: buildSigners(seed),
    properties: buildProperties(),
    sets: buildSets(),
    channels: buildChannels(),
    events: buildEvents(seed),
    windows: buildWindows(seed),
    runners: buildRunners(),
    comps: buildComps(seed),
    listings: buildListings(seed),
    items: buildItems(seed),
    cases: buildCases(),
  };
}
