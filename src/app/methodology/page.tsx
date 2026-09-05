import type { Metadata } from 'next';
import Link from 'next/link';

import { SimBadge } from '@/lib/ui/format';
import {
  Badge,
  buttonClasses,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  CardTitle,
  DefinitionList,
  SectionHeading,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
} from '@/lib/ui/primitives';

export const metadata: Metadata = {
  title: 'Calibration',
  description:
    'What is invented in Completist and why, which real-world market mechanics the simulation is calibrated against, and the line it deliberately does not cross.',
};

/* ------------------------------------------------------------- invented */

const INVENTED = [
  {
    term: 'People',
    value:
      'Every signer, runner, consignor and operator. Names, tiers, fees, refusal rates, health status, retirement dates and appearance schedules are all generated.',
  },
  {
    term: 'Properties and sets',
    value:
      'Every film, series, game and team, and every "recognized set" the market is said to price — the principal five, the surviving crew, the grail line-up.',
  },
  {
    term: 'Events and venues',
    value:
      'Every convention, its dates, its city, its admission price, its guest list, and every cancellation. Also every mail-in service and private-signing window.',
  },
  {
    term: 'Houses and prices',
    value:
      'Every auction house, listing, watcher count, comparable sale and hammer price. No number in this product is a record of a transaction that happened.',
  },
  {
    term: 'Documents',
    value:
      'Every letter of authenticity reference, every custody photograph, every provenance note. All authentication references carry a SIM- prefix and are not formatted to resemble any real issuer.',
  },
] as const;

/* ------------------------------------------------------------ calibrated */

interface CalibrationRow {
  readonly mechanic: string;
  readonly band: string;
  readonly use: string;
}

const CALIBRATION: readonly CalibrationRow[] = [
  {
    mechanic: 'Convention fee, per signature',
    band: 'Roughly $30–$150 for most film and television guests; several hundred and upward for headline names, and higher again for the small number of guests who rarely appear.',
    use: 'Sets each simulated signer’s typical fee. The planner treats it as a per-signature price, not a ticket price, because that is how the table actually works.',
  },
  {
    mechanic: 'Oversized-format surcharge',
    band: 'Many guests charge more for one-sheets, helmets, jerseys and other awkward items than for an 8x10, and some decline certain formats outright.',
    use: 'A per-offer surcharge, plus a hard per-signer list of declined formats that the solver treats as infeasible rather than expensive.',
  },
  {
    mechanic: 'Admission and access',
    band: 'A convention charges for entry, and priority or early access is usually a separate line again.',
    use: 'Charged once per event entered, never once per signature, so a four-signature day at one show is not billed four times.',
  },
  {
    mechanic: 'Witnessed authentication, on site',
    band: 'A per-signature fee in the low tens of dollars, on top of the guest fee, with the authenticator physically present at the table.',
    use: 'The WITNESSED tier. The strongest tier in the model because the claim it makes is the narrowest: a person watched the hand move.',
  },
  {
    mechanic: 'Opinion authentication, after the fact',
    band: 'Priced per item and commonly scaled to declared value; turnaround measured in weeks. The output is an expert opinion formed by comparison against exemplars.',
    use: 'The OPINION tier, worth materially less in the valuation than a witnessed signature on the same item.',
  },
  {
    mechanic: 'Auction buyer’s premium',
    band: 'Commonly in the low-to-mid twenties as a percentage of hammer, tiered downward as the hammer price rises. It is paid by the buyer, so it suppresses hammer rather than adding to the seller’s proceeds.',
    use: 'Modelled in the exit waterfall for its effect on what a bidder is willing to hammer at — not added to the consignor line.',
  },
  {
    mechanic: 'Seller commission',
    band: 'A sliding scale, widely negotiable, typically single digits as a percentage on consequential lots and sometimes waived entirely to win a consignment.',
    use: 'A FEE line in the settlement waterfall, sliding by hammer, ahead of the consignor split.',
  },
  {
    mechanic: 'Send-in and mail-in turnaround',
    band: 'Weeks to several months between dispatch and return, with the item out of the sender’s hands for the whole period.',
    use: 'Processing time after a window closes, during which the item cannot be routed anywhere else. This is what makes two cheap mail-ins slower than one expensive convention.',
  },
  {
    mechanic: 'Private signing lead time',
    band: 'Arranged through a broker months ahead, usually one window, often with a minimum quantity.',
    use: 'A single fixed opportunity with a high fee, a long lead time, and no second chance inside the deadline.',
  },
  {
    mechanic: 'Condition grading vocabulary',
    band: 'Paper collectibles are graded on scales running from mint down through near mint, very fine, fine, good and poor; graded card and comic markets use numeric scales instead.',
    use: 'Object condition uses the paper vocabulary. Signature quality is graded 1–10 on a completely separate axis, because conflating the two is a real and expensive error.',
  },
  {
    mechanic: 'Insured transit',
    band: 'Carriers and specialist insurers price coverage as a percentage of declared value, and loss or damage in transit is an ordinary, budgeted event rather than a rare one.',
    use: 'A custody hazard per channel and per holder, converted to an expected monetary loss in cents and charged into the plan cost.',
  },
] as const;

/* ------------------------------------------------------- authentication */

const AUTH_CONCEPTS = [
  {
    term: 'Witnessed',
    value:
      'An authenticator is present when the item is signed and records that fact. The claim is narrow and verifiable at the moment it is made, which is why it survives resale better than any later opinion.',
  },
  {
    term: 'Opinion',
    value:
      'An expert examines the signature afterwards and compares it against known exemplars. It is a judgement, expressed with confidence, and reasonable experts disagree. Valuable, but a weaker claim than a witness statement.',
  },
  {
    term: 'LOA vs COA',
    value:
      'A letter of authenticity comes from a third party with a reputation to lose. A certificate of authenticity is frequently issued by whoever is selling the item, and is worth exactly the reputation of the issuer — which is often nothing.',
  },
  {
    term: 'Chain of custody',
    value:
      'The continuous record of who physically held the item, when, and what happened to it. On a completed multi-signature piece this record is a large part of the value, because it is the only thing that distinguishes a genuine assembly from an assembled forgery.',
  },
  {
    term: 'Personalisation',
    value:
      'A dedication to a named person. It authenticates beautifully and it destroys resale value, because the next buyer is not called Dave. The model treats it as harm, not as provenance.',
  },
  {
    term: 'Placement and crowding',
    value:
      'A finite surface. Signatures compete for the readable areas, and a fifth signature squeezed across artwork can subtract more than it adds. This is why the desk is allowed to answer "do not complete".',
  },
] as const;

export default function MethodologyPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:py-16">
      <SectionHeading
        as="h1"
        eyebrow="Methodology"
        title="Calibration"
        description={
          <p className="text-base leading-7">
            Completist is a simulation of a completion desk. That is a claim worth being precise
            about, because a product that reasons about named people, their fees and their remaining
            years is exactly the kind of product that should not be vague about which parts are real.
            This page is the audit trail: what is invented, why it had to be, and which real market
            mechanics the invented data is fitted to.
          </p>
        }
      />

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Badge variant="negative">Nothing here is a real record</Badge>
        <Badge variant="info">Bands are approximate</Badge>
        <SimBadge />
      </div>

      {/* ------------------------------------------------ part one */}
      <section aria-labelledby="invented" className="mt-14">
        <SectionHeading
          eyebrow="Part one"
          title={<span id="invented">What is invented</span>}
          description="All of it. Every person, property, convention, auction house, listing and sale price."
        />

        <Card className="mt-6" ariaLabel="Why the data is invented">
          <CardHeader>
            <CardTitle>Why it had to be</CardTitle>
          </CardHeader>
          <CardBody>
            <p className="max-w-prose leading-6 text-ink-muted">
              The core of this product is a scheduling engine. To do anything useful it has to
              assert, in writing, where a named person will physically be on a given date, what they
              will charge, whether they are still able to appear at all, and how likely they are to
              refuse. For a real person, generating that is not a simulation — it is the manufacture
              of a genuine-looking record about someone who did not agree to it, in a market where
              genuine-looking records about people are the counterfeiter&rsquo;s main product.
            </p>
            <p className="mt-3 max-w-prose leading-6 text-ink-muted">
              The Closing Windows thesis makes this worse rather than better. The engine reasons
              explicitly about health, retirement and mortality, because that is the clock the whole
              instrument runs on. A version of this built on real names would be publishing an
              actuarial opinion about living individuals under the guise of a demo. So the world is
              generated: five-hander casts nobody filmed, conventions in cities that hold none,
              houses that have never taken a consignment.
            </p>
            <p className="mt-3 max-w-prose leading-6 text-ink-muted">
              Nothing is lost by this. The interesting part was never the data. It was the valuation
              composition, the gate that refuses profitable work, the route solver that has to admit
              when a set can never be finished, and the ledger that has to survive a runner going
              dark.
            </p>
          </CardBody>
          <CardFooter>
            Every identifier in the simulated world is prefixed so it cannot be mistaken for a
            catalogue number, and every authentication reference is prefixed{' '}
            <span className="font-mono text-ink">SIM-</span>.
          </CardFooter>
        </Card>

        <div className="mt-6">
          <h3 className="font-display text-base font-semibold text-ink">The full inventory</h3>
          <DefinitionList className="mt-2" layout="columns" items={[...INVENTED]} />
        </div>
      </section>

      {/* ------------------------------------------------ part two */}
      <section aria-labelledby="calibrated" className="mt-14">
        <SectionHeading
          eyebrow="Part two"
          title={<span id="calibrated">What is calibrated to reality</span>}
          description={
            <p>
              The data is invented; the mechanics are not. Fees, premiums, turnaround times and
              grading vocabularies are drawn from the bands the real market actually operates in, so
              that a plan produced here has the shape a real plan would have. The bands below are
              approximate and stated as ranges on purpose — they move, they vary by guest and by
              house, and a precise figure would be a false one.
            </p>
          }
        />

        <div className="mt-6">
          <Table caption="Real-world mechanics and the bands the simulation draws from">
            <THead>
              <TR>
                <TH>Mechanic</TH>
                <TH>Real-world band, approximate</TH>
                <TH>How Completist uses it</TH>
              </TR>
            </THead>
            <TBody>
              {CALIBRATION.map((row) => (
                <TR key={row.mechanic}>
                  <TD className="max-w-[15rem] min-w-[11rem] font-medium whitespace-normal">
                    {row.mechanic}
                  </TD>
                  <TD className="max-w-[26rem] min-w-[16rem] leading-6 whitespace-normal text-ink-muted">
                    {row.band}
                  </TD>
                  <TD className="max-w-[26rem] min-w-[16rem] leading-6 whitespace-normal">
                    {row.use}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </div>

        <p className="mt-3 text-xs leading-5 text-ink-faint">
          Named institutions are referred to descriptively and only as calibration references. The
          large third-party authenticators operate both on-site witnessed programmes and after-the-fact
          opinion review; the major auction houses publish tiered buyer premiums and sliding seller
          commissions. Completist models those structures. It does not model, quote, or represent any
          particular firm.
        </p>

        <div className="mt-8">
          <h3 className="font-display text-base font-semibold text-ink">
            Authentication vocabulary, as the market uses it
          </h3>
          <DefinitionList className="mt-2" layout="columns" items={[...AUTH_CONCEPTS]} />
        </div>
      </section>

      {/* ------------------------------------------------ the line */}
      <section aria-labelledby="line" className="mt-14">
        <Card ariaLabel="Where the simulation stops">
          <CardHeader>
            <CardTitle>
              <span id="line">Where the simulation deliberately stops short</span>
            </CardTitle>
            <Badge variant="negative">Hard limit</Badge>
          </CardHeader>
          <CardBody>
            <p className="max-w-prose leading-6 text-ink-muted">
              Forged certificates are not a hypothetical problem in this market. They are a
              well-documented fraud vector: law-enforcement actions against memorabilia forgery rings
              have repeatedly found that the paperwork was manufactured alongside the signatures,
              because a convincing certificate is what turns a worthless forgery into a sellable
              item. A simulation that produced realistic-looking authentication documents would be
              producing exactly that artefact, whatever the intent behind it.
            </p>
            <p className="mt-3 max-w-prose leading-6 text-ink-muted">
              So the product stops short, on purpose, in four specific places:
            </p>
            <ol className="mt-3 max-w-prose list-decimal space-y-2 pl-5 text-sm leading-6 text-ink-muted marker:font-mono marker:text-ink-faint">
              <li>
                It never issues a document bearing a real authenticator&rsquo;s name, mark or format.
                The simulated houses are invented, and they are labelled as such on every surface
                they appear on.
              </li>
              <li>
                It never mints a plausible third-party certificate number. Every authentication
                reference in the world file and in the ledger is prefixed{' '}
                <span className="font-mono text-ink">SIM-</span> and is not shaped like any issuer
                serial in use.
              </li>
              <li>
                It never asserts a schedule, a fee, a health status or a retirement date for a real
                person. That is the whole reason the cast is invented rather than borrowed.
              </li>
              <li>
                It does not render a printable letter, certificate or provenance packet at all. The
                ledger is shown as a ledger — timestamped entries in a table — and never as a
                document that could be detached from the application and passed off as one.
              </li>
            </ol>
          </CardBody>
          <CardFooter>
            If a screenshot of this product is ever mistaken for a record of a real sale, a real
            person or a real certificate, that is a defect. Report it as one.
          </CardFooter>
        </Card>
      </section>

      {/* ------------------------------------------------ determinism */}
      <section aria-labelledby="determinism" className="mt-14">
        <SectionHeading
          eyebrow="Part three"
          title={<span id="determinism">Why the same case always produces the same answer</span>}
          description="A completion desk that returned a different route on a second run would not be worth reading. The engine is deterministic by construction, and a few of those choices are visible in the interface."
        />
        <DefinitionList
          className="mt-6"
          layout="columns"
          items={[
            {
              term: 'Money is integer cents',
              value:
                'No float ever enters a path the solver compares, and every rate is applied once and rounded half-even. Two routes cannot swap places because of a rounding artefact.',
            },
            {
              term: 'Time is integer half-days',
              value:
                'Day granularity cannot express the one rule the planner needs most — that an item at a convention on Saturday morning is not also at a private signing on Saturday morning, in another city.',
            },
            {
              term: 'Risk is integer parts-per-million',
              value:
                'Hazards compose as integers and are reported rather than optimised. Optimising survival would push the planner into avoiding cheap, recoverable refusals.',
            },
            {
              term: 'There is no clock',
              value:
                'Nothing in the engine or the interface reads the current time. The world is observed from a fixed day, passed in explicitly, which is also what makes replaying a case as it looked last month possible at all.',
            },
            {
              term: 'No locale formatting',
              value:
                'Currency and dates are formatted by hand rather than through the platform internationalisation library, whose output differs between builds. The same case renders identically everywhere.',
            },
          ]}
        />
      </section>

      <div className="mt-14 flex flex-wrap gap-2.5 border-t border-rule pt-8">
        <Link href="/" className={buttonClasses('primary')}>
          Back to the cockpit
        </Link>
        <Link href="/signers" className={buttonClasses('secondary')}>
          See the simulated cast
        </Link>
      </div>
    </div>
  );
}
