import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { formatCentsShort } from '@/lib/core/money';
import { formatDay } from '@/lib/core/time';
import { byString, sorted } from '@/lib/core/order';
import { NOW } from '@/lib/data/views';
import type { Property, RecognizedSet, Signer } from '@/lib/domain/types';
import { world } from '@/lib/world';
import { Countdown, DateText, Money, SimBadge } from '@/lib/ui/format';
import {
  Badge, Card, CardBody, CardFooter, CardHeader, CardTitle,
  SectionHeading, buttonClasses, cx,
} from '@/lib/ui/primitives';
import {
  AUTH_TIERS, BUDGET_OPTIONS, CONDITION_LABEL, DEADLINE_OPTIONS, DEFAULT_BUDGET,
  DEFAULT_DEADLINE, FORMAT_LABEL, ITEM_FORMATS, OBJECT_CONDITIONS, PARAM,
  PLACEMENT_LABEL, PLACEMENT_NOTE, PLACEMENT_PRESETS, TIER_LABEL,
  parseDraft, setsFor, toQuery, workedExamples,
  type DraftParams, type DraftState, type SearchParams,
} from './draft';

export const metadata: Metadata = {
  title: 'Intake — quote a partially-signed item',
  description:
    'Describe a partially-signed object in six steps and get an instant completion report: what it is worth now, what it would be worth finished, what the next signature is worth, the cheapest route to it, and whether finishing it would destroy value. Entirely simulated.',
};

const INTAKE = '/intake';
const REPORT = '/intake/report';

/* --------------------------------------------------------------- plumbing */

/**
 * Hidden inputs for every answer a step must carry forward.
 *
 * Built by round-tripping through `toQuery`, so the fields a form posts and the
 * links the app writes are produced by ONE encoder. Two encoders is how a
 * wizard ends up with a link that works and a form that silently drops an
 * answer — the same seam, in a different coat.
 */
function Carry({ params }: { params: DraftParams }) {
  const query = toQuery(params);
  const entries = Array.from(new URLSearchParams(query.slice(1)).entries());
  return (
    <>
      {entries.map(([name, value]) => (
        <input key={`${name}=${value}`} type="hidden" name={name} value={value} />
      ))}
    </>
  );
}

function Step({
  index, title, state, question, children, footer,
}: {
  index: number;
  title: string;
  state: 'answered' | 'current' | 'locked';
  question: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <Card
      ariaLabel={`Step ${index}: ${title}`}
      className={cx(state === 'current' && 'border-accent/50')}
    >
      <CardHeader>
        <div className="flex items-baseline gap-2.5">
          <span className="font-mono text-[10px] leading-4 tracking-[0.16em] text-ink-faint uppercase">
            Step {index}
          </span>
          <CardTitle>{title}</CardTitle>
        </div>
        {state === 'answered' ? (
          <Badge variant="positive">Answered</Badge>
        ) : state === 'current' ? (
          <Badge variant="info">Your turn</Badge>
        ) : null}
      </CardHeader>
      <CardBody>
        <div className="max-w-prose text-sm leading-6 text-ink-muted">{question}</div>
        <div className="mt-4">{children}</div>
      </CardBody>
      {footer ? <CardFooter>{footer}</CardFooter> : null}
    </Card>
  );
}

/** A radio or checkbox with its label as one hit target. */
function Choice({
  name, value, defaultChecked, type = 'radio', title, note, compact = false,
}: {
  name: string;
  value: string;
  defaultChecked?: boolean;
  type?: 'radio' | 'checkbox';
  title: ReactNode;
  note?: ReactNode;
  compact?: boolean;
}) {
  return (
    <label
      className={cx(
        'flex cursor-pointer gap-2.5 rounded-sm border border-rule bg-paper px-3 py-2.5',
        'hover:border-rule-strong hover:bg-paper-sunken has-[:checked]:border-accent has-[:checked]:bg-accent-soft',
        compact ? 'items-center' : 'items-start',
      )}
    >
      <input
        type={type}
        name={name}
        value={value}
        defaultChecked={defaultChecked}
        className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
      />
      <span className="min-w-0">
        <span className="block text-sm leading-5 font-medium text-ink">{title}</span>
        {note ? <span className="mt-0.5 block text-xs leading-5 text-ink-muted">{note}</span> : null}
      </span>
    </label>
  );
}

function Submit({ children }: { children: ReactNode }) {
  return (
    <button type="submit" className={buttonClasses('primary', 'md', 'mt-4')}>
      {children}
    </button>
  );
}

function Field({
  id, label, hint, children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="block font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase"
      >
        {label}
      </label>
      <div className="mt-1.5">{children}</div>
      {hint ? <p className="mt-1.5 text-xs leading-5 text-ink-muted">{hint}</p> : null}
    </div>
  );
}

const SELECT_CLASS =
  'w-full rounded-xs border border-rule-strong bg-paper px-2.5 py-2 text-sm text-ink '
  + 'hover:border-accent focus:border-accent';

function statusNote(signer: Signer): string {
  switch (signer.status) {
    case 'DECEASED': return 'Window closed permanently';
    case 'RETIRED': return 'No longer signs';
    case 'HEALTH_LIMITED': return 'Appearances curtailed';
    case 'EXCLUSIVE_ONLY': return 'One vendor only';
    case 'PRIVATE_ONLY': return 'Private signings only';
    case 'ACTIVE': return 'Active on the circuit';
  }
}

function SignerRows({
  signers, present, tainted,
}: {
  signers: readonly Signer[];
  present: ReadonlySet<string>;
  tainted: ReadonlySet<string>;
}) {
  return (
    <>
      {signers.map((signer) => (
        <tr key={signer.id} className="border-b border-rule last:border-b-0">
          <th scope="row" className="px-3 py-2 text-left align-middle font-normal">
            <span className="block text-sm leading-5 text-ink">{signer.name}</span>
            <span className="block font-mono text-[10px] leading-4 tracking-[0.08em] text-ink-faint uppercase">
              {signer.tier.toLowerCase()} · {statusNote(signer)}
            </span>
          </th>
          <td className="px-3 py-2 text-center align-middle">
            <label className="inline-flex cursor-pointer items-center justify-center p-1">
              <input
                type="checkbox"
                name={PARAM.have}
                value={signer.id}
                defaultChecked={present.has(signer.id)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span className="sr-only">{signer.name} is already on the item</span>
            </label>
          </td>
          <td className="px-3 py-2 text-center align-middle">
            <label className="inline-flex cursor-pointer items-center justify-center p-1">
              <input
                type="checkbox"
                name={PARAM.taint}
                value={signer.id}
                defaultChecked={tainted.has(signer.id)}
                className="h-4 w-4 accent-[var(--negative)]"
              />
              <span className="sr-only">{signer.name} signature is disputed</span>
            </label>
          </td>
        </tr>
      ))}
    </>
  );
}

function SignerGrid({
  caption, signers, present, tainted,
}: {
  caption: string;
  signers: readonly Signer[];
  present: ReadonlySet<string>;
  tainted: ReadonlySet<string>;
}) {
  if (signers.length === 0) return null;
  return (
    <div className="w-full max-w-full overflow-x-auto rounded-sm border border-rule">
      <table className="w-full min-w-max border-collapse text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b border-rule-strong bg-paper-sunken">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
              {caption}
            </th>
            <th scope="col" className="px-3 py-2 text-center font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
              On the item
            </th>
            <th scope="col" className="px-3 py-2 text-center font-mono text-[10px] leading-4 tracking-[0.1em] text-negative uppercase">
              Disputed
            </th>
          </tr>
        </thead>
        <tbody>
          <SignerRows signers={signers} present={present} tainted={tainted} />
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------- page */

export default async function IntakePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const sp = await searchParams;
  const state: DraftState = parseDraft(sp);
  const examples = workedExamples();

  // A fresh sorted COPY. world.properties is deep-frozen outside production, so
  // an in-place sort here would throw at the mutation site rather than quietly
  // corrupting the world for every request after this one on a warm lambda.
  const properties: readonly Property[] = sorted(
    world.properties,
    byString<Property>((x) => x.title),
  );

  const sets: readonly RecognizedSet[] = setsFor(state.property);
  const memberIds = new Set<string>((state.set?.members ?? []).map((m) => m as string));
  const members = state.roster.filter((s) => memberIds.has(s.id as string));
  const wider = state.roster.filter((s) => !memberIds.has(s.id as string));
  const present = new Set<string>(state.present.map((s) => s as string));
  const tainted = new Set<string>(state.tainted.map((s) => s as string));

  /* The answers each step must carry forward. A step never carries an answer
   * from a LATER step: choosing a different property has to invalidate the set,
   * and the set has to invalidate which signatures are on the object, because
   * those ids belong to a roster that no longer applies. */
  const carry2: DraftParams = { p: state.property?.id };
  const carry3: DraftParams = { ...carry2, s: state.set?.id };
  const carry4: DraftParams = {
    ...carry3, f: state.format ?? undefined, c: state.condition ?? undefined,
  };
  const carry5: DraftParams = {
    ...carry4,
    have: state.present as readonly string[],
    taint: state.tainted as readonly string[],
    sig: state.signaturesAnswered,
    at: state.inboundTier,
  };
  const carry6: DraftParams = {
    ...carry5, pl: state.placement ?? undefined, pers: state.personalised,
  };
  const full: DraftParams = {
    ...carry6,
    dl: state.deadlineDay ?? undefined,
    b: state.budgetCents ?? undefined,
  };

  const step = (answered: boolean, unlocked: boolean): 'answered' | 'current' | 'locked' =>
    answered ? 'answered' : unlocked ? 'current' : 'locked';

  const s1 = step(state.property !== null, true);
  const s2 = step(state.set !== null, state.property !== null);
  const s3 = step(state.format !== null && state.condition !== null, state.set !== null);
  const s4 = step(state.signaturesAnswered, s3 === 'answered');
  const s5 = step(state.placement !== null, s4 === 'answered');
  const s6 = step(
    state.deadlineDay !== null && state.budgetCents !== null,
    s5 === 'answered',
  );

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <SectionHeading
        eyebrow="Intake"
        as="h1"
        title="Quote a partially-signed item"
        description={
          <>
            Six questions about an object that is part-way finished. The answer is a completion
            report: what it is worth as it stands, what it would be worth finished, what the next
            signature is worth, the cheapest route to it before your deadline — and whether
            finishing it would destroy value, which is the answer more often than anybody selling
            you a service will admit. <SimBadge className="align-middle" />
          </>
        }
      />

      <p className="mt-4 max-w-prose text-xs leading-5 text-ink-faint">
        Every answer lives in this page&rsquo;s address, not in a database and not in your browser.
        The link at the top of your window IS the draft: copy it, send it, come back to it, or hit
        the back button and it will be exactly right.
      </p>

      {state.dropped.length > 0 ? (
        <p className="mt-4 rounded-sm border border-caution/40 bg-caution-soft px-3 py-2 text-xs leading-5 text-caution">
          Some of the link could not be read and was left blank:{' '}
          <span className="font-mono">{state.dropped.join(', ')}</span>. Nothing was rejected —
          answer those steps again below.
        </p>
      ) : null}

      {examples.length > 0 ? (
        <section
          aria-label="Worked examples"
          className="mt-6 rounded-sm border border-accent/40 bg-accent-soft px-4 py-4"
        >
          <h2 className="font-display text-base leading-tight font-semibold text-ink">
            Load a worked example
          </h2>
          <p className="mt-1 max-w-prose text-sm leading-6 text-ink-muted">
            Both of these fill the whole wizard from a case already on the desk, so the payoff
            arrives before the typing does. One is a signature short of a recognised set. The other
            can never be finished cleanly at all.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {examples.map((example) => (
              <div
                key={example.key}
                className="flex flex-col gap-2 rounded-sm border border-rule bg-paper-raised px-3 py-3"
              >
                <h3 className="font-display text-sm leading-snug font-semibold text-ink">
                  {example.title}
                </h3>
                <p className="flex-1 text-xs leading-5 text-ink-muted">{example.blurb}</p>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href={`${REPORT}${toQuery(example.params)}`}
                    className={buttonClasses('primary', 'sm')}
                  >
                    See the report
                  </Link>
                  <Link
                    href={`${INTAKE}${toQuery(example.params)}`}
                    className={buttonClasses('secondary', 'sm')}
                  >
                    Load into the wizard
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <div className="mt-8 flex flex-col gap-4">
        {/* ------------------------------------------------------ step 1 */}
        <Step
          index={1}
          title="What is it from?"
          state={s1}
          question={
            <>
              The property fixes the cast, the comparable sales, and every signing window that
              could ever apply to this object.
            </>
          }
          footer={
            state.property ? (
              <span>
                {state.property.title} ({state.property.year}) ·{' '}
                {state.property.kind.toLowerCase()} · {state.property.roster.length} credited
              </span>
            ) : null
          }
        >
          <form method="get" action={INTAKE}>
            <fieldset>
              <legend className="sr-only">Property</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {properties.map((property) => (
                  <Choice
                    key={property.id}
                    name={PARAM.property}
                    value={property.id}
                    defaultChecked={state.property?.id === property.id}
                    title={`${property.title} (${property.year})`}
                    note={`${property.kind.toLowerCase()} · ${property.roster.length} credited`}
                  />
                ))}
              </div>
            </fieldset>
            <Submit>{state.property ? 'Change property' : 'Continue'}</Submit>
          </form>
        </Step>

        {/* ------------------------------------------------------ step 2 */}
        {s2 === 'locked' ? null : (
          <Step
            index={2}
            title="Which recognised set?"
            state={s2}
            question={
              <>
                This is the question the market answers and the credit list does not. Nobody prices
                &ldquo;everyone who worked on it&rdquo;. They price a canonical set — the hero five,
                the surviving cast, the front three — and they pay a closure premium only when that
                exact set is complete and clean. Pick the wrong set and every number below is an
                answer to a question no buyer is asking.
              </>
            }
            footer={state.set ? <span>{state.set.blurb}</span> : null}
          >
            <form method="get" action={INTAKE}>
              <Carry params={carry2} />
              <fieldset>
                <legend className="sr-only">Recognised set</legend>
                <div className="grid gap-2">
                  {sets.map((set) => (
                    <Choice
                      key={set.id}
                      name={PARAM.set}
                      value={set.id}
                      defaultChecked={state.set?.id === set.id}
                      title={`${set.name} — ${set.members.length} signatures`}
                      note={set.blurb}
                    />
                  ))}
                </div>
              </fieldset>
              <Submit>{state.set ? 'Change set' : 'Continue'}</Submit>
            </form>
          </Step>
        )}

        {/* ------------------------------------------------------ step 3 */}
        {s3 === 'locked' ? null : (
          <Step
            index={3}
            title="Format, and the condition of the object"
            state={s3}
            question={
              <>
                Two separate scales, deliberately kept apart. The OBJECT is graded on one vocabulary
                — mint through poor — and each SIGNATURE is graded on another. Conflating them
                values a pristine poster carrying five weak scrawls the same as a battered one
                carrying five crisp ones.
              </>
            }
          >
            <form method="get" action={INTAKE}>
              <Carry params={carry3} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="field-format" label="Format">
                  <select
                    id="field-format"
                    name={PARAM.format}
                    defaultValue={state.format ?? 'ONE_SHEET_POSTER'}
                    className={SELECT_CLASS}
                  >
                    {ITEM_FORMATS.map((format) => (
                      <option key={format} value={format}>
                        {FORMAT_LABEL[format]}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field
                  id="field-condition"
                  label="Object condition"
                  hint="The substrate only. Ignore the signatures entirely when answering this."
                >
                  <select
                    id="field-condition"
                    name={PARAM.condition}
                    defaultValue={state.condition ?? 'NEAR_MINT'}
                    className={SELECT_CLASS}
                  >
                    {OBJECT_CONDITIONS.map((condition) => (
                      <option key={condition} value={condition}>
                        {CONDITION_LABEL[condition]}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <Submit>{s3 === 'answered' ? 'Update' : 'Continue'}</Submit>
            </form>
          </Step>
        )}

        {/* ------------------------------------------------------ step 4 */}
        {s4 === 'locked' ? null : (
          <Step
            index={4}
            title="Which signatures are already on it?"
            state={s4}
            question={
              <>
                This is the crux of the whole product. The riskiest asset in this market is the half
                already signed: a partially-signed object is a decaying option on the signatures it
                does not have, and one signature judged not genuine is worse than an empty position,
                because it occupies a place on a finite surface and cannot be removed. Tick
                everything that is on the object — and tick the second column for anything you or an
                examiner have doubts about.
              </>
            }
            footer={
              <span>
                {present.size} present, {tainted.size} disputed. An unsigned object is a perfectly
                good answer here — leave every box clear and continue.
              </span>
            }
          >
            <form method="get" action={INTAKE}>
              <Carry params={carry4} />
              <input type="hidden" name={PARAM.signaturesAnswered} value="1" />
              <fieldset>
                <legend className="mb-2 font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
                  Signatures on the object
                </legend>
                <div className="flex flex-col gap-3">
                  <SignerGrid
                    caption={state.set ? state.set.name : 'Set members'}
                    signers={members}
                    present={present}
                    tainted={tainted}
                  />
                  {wider.length > 0 ? (
                    <details className="rounded-sm border border-rule bg-paper px-3 py-2">
                      <summary className="cursor-pointer text-sm leading-6 text-ink">
                        Wider roster — {wider.length} more credited names
                      </summary>
                      <p className="mt-1 mb-3 max-w-prose text-xs leading-5 text-ink-muted">
                        Signatures outside the recognised set still occupy surface and still pull
                        the provenance floor down, so they belong on the object even though the
                        market does not pay a closure premium for them.
                      </p>
                      <SignerGrid
                        caption="Wider roster"
                        signers={wider}
                        present={present}
                        tainted={tainted}
                      />
                    </details>
                  ) : null}
                </div>
              </fieldset>

              <fieldset className="mt-5">
                <legend className="mb-2 font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
                  What documentation came with those signatures?
                </legend>
                <div className="grid gap-2 sm:grid-cols-3">
                  {AUTH_TIERS.map((tier) => (
                    <Choice
                      key={tier}
                      name={PARAM.inboundTier}
                      value={tier}
                      compact
                      defaultChecked={state.inboundTier === tier}
                      title={TIER_LABEL[tier]}
                    />
                  ))}
                </div>
                <p className="mt-2 max-w-prose text-xs leading-5 text-ink-muted">
                  Applied per signature, never as one item-wide grade. Four witnessed signatures
                  plus one undocumented is not the same product as five undocumented ones, and a
                  model that treats them alike has flattened the entire authentication question into
                  a coin flip.
                </p>
              </fieldset>

              <Submit>{s4 === 'answered' ? 'Update' : 'Continue'}</Submit>
            </form>
          </Step>
        )}

        {/* ------------------------------------------------------ step 5 */}
        {s5 === 'locked' ? null : (
          <Step
            index={5}
            title="Where do the signatures sit, and is it personalised?"
            state={s5}
            question={
              <>
                Four presets rather than a drag-and-drop layout tool. That is a deliberate trade:
                the presets carry very nearly all of the insight — crowding, defacement, clean
                border — at a fraction of the cost, and they are deterministic, so the same object
                always produces the same instruction card. A canvas would produce a prettier
                screenshot and a worse answer.
              </>
            }
          >
            <form method="get" action={INTAKE}>
              <Carry params={carry5} />
              <fieldset>
                <legend className="mb-2 font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
                  Placement
                </legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {PLACEMENT_PRESETS.map((preset) => (
                    <Choice
                      key={preset}
                      name={PARAM.placement}
                      value={preset}
                      defaultChecked={(state.placement ?? 'BALANCED') === preset}
                      title={PLACEMENT_LABEL[preset]}
                      note={PLACEMENT_NOTE[preset]}
                    />
                  ))}
                </div>
              </fieldset>

              <fieldset className="mt-5">
                <legend className="mb-2 font-mono text-[10px] leading-4 tracking-[0.1em] text-ink-faint uppercase">
                  Personalisation
                </legend>
                <Choice
                  name={PARAM.personalised}
                  value="1"
                  type="checkbox"
                  defaultChecked={state.personalised}
                  title="It is inscribed to a named person"
                  note={
                    'An inscription craters resale: it takes the addressable market from everyone '
                    + 'who wants this object down to one person, and it cannot be removed. Every '
                    + 'signature added afterwards is added on top of that discount.'
                  }
                />
              </fieldset>

              <Submit>{s5 === 'answered' ? 'Update' : 'Continue'}</Submit>
            </form>
          </Step>
        )}

        {/* ------------------------------------------------------ step 6 */}
        {s6 === 'locked' ? null : (
          <Step
            index={6}
            title="Deadline and budget"
            state={s6}
            question={
              <>
                Both are hard constraints, not preferences. A route that finishes after your date is
                not a slower route, it is no route — and the report will say which of the two is
                binding rather than quietly relaxing one.
              </>
            }
          >
            <form method="get" action={REPORT}>
              <Carry params={carry6} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  id="field-deadline"
                  label="Finished and back in hand by"
                  hint="Includes transit home and the finishing turnaround, not just the last signature."
                >
                  <select
                    id="field-deadline"
                    name={PARAM.deadline}
                    defaultValue={String(state.deadlineDay ?? DEFAULT_DEADLINE)}
                    className={SELECT_CLASS}
                  >
                    {DEADLINE_OPTIONS.map((day) => (
                      <option key={day} value={String(day)}>
                        {optionDayLabel(day)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field
                  id="field-budget"
                  label="All-in budget"
                  hint="Fees, admissions, custody, transit and the expected cost of things going wrong."
                >
                  <select
                    id="field-budget"
                    name={PARAM.budget}
                    defaultValue={String(state.budgetCents ?? DEFAULT_BUDGET)}
                    className={SELECT_CLASS}
                  >
                    {BUDGET_OPTIONS.map((cents) => (
                      <option key={cents} value={String(cents)}>
                        {optionMoneyLabel(cents)}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <Submit>Run the completion report</Submit>
            </form>
          </Step>
        )}
      </div>

      {state.draft !== null ? (
        <div className="mt-6 flex flex-wrap items-center gap-3 rounded-sm border border-accent/40 bg-accent-soft px-4 py-3.5">
          <div className="min-w-0 flex-1">
            <p className="text-sm leading-6 text-ink">
              This draft is complete: {state.set?.name}, {state.present.length} of{' '}
              {state.set?.members.length} present, back in hand by{' '}
              <DateText day={state.deadlineDay ?? DEFAULT_DEADLINE} /> (
              <Countdown to={state.deadlineDay ?? DEFAULT_DEADLINE} now={NOW} />) on a{' '}
              <Money cents={state.budgetCents ?? DEFAULT_BUDGET} /> budget.
            </p>
          </div>
          <Link href={`${REPORT}${toQuery(full)}`} className={buttonClasses('primary')}>
            Open the completion report
          </Link>
          <Link href={INTAKE} className={buttonClasses('ghost')}>
            Start over
          </Link>
        </div>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------------- labels */

/**
 * `<option>` takes text, not elements, so these two cannot go through <Money>
 * and <DateText>. They call the SAME pure formatters those components call —
 * never Intl, never Date.now() — so an option label and the value it produces
 * on the report are formatted by one implementation, not two.
 */
function optionDayLabel(day: number): string {
  return `${formatDay(day)} — in ${day - NOW} days`;
}

function optionMoneyLabel(cents: number): string {
  return formatCentsShort(cents);
}
