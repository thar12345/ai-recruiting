# Autonomous sourcing judgement

After the searches, a cycle judges each stored profile against the Role Brain it
pinned. A model reads up to eight profiles at a time and returns a reading for
every must-have, the anti-patterns it found, a verdict and one sentence of
reason. Code checks that answer and applies the verdict rules, so they are the
same every time. Strong and maybe results become `queued` for review (see
[autonomous-sourcing-review.md](autonomous-sourcing-review.md)), no is
stored and hidden until the 30 day redaction of an unreviewed rejection blanks its
profile and quotes, and an answer that is invalid twice leaves the result
`not_judged`. The cycle is in [autonomous-sourcing-cycle.md](autonomous-sourcing-cycle.md),
the searches that store the profiles in
[autonomous-sourcing-searches.md](autonomous-sourcing-searches.md) and the tables
in [autonomous-sourcing.md](autonomous-sourcing.md). A `role_personas` round judges one profile a call with the fit
judge instead, see [autonomous-sourcing-fit-judge.md](autonomous-sourcing-fit-judge.md).

## Flow

1. `apps/workflows/src/inngest/run-autonomous-sourcing-cycle.ts` runs
   `pin-judgement-prompt` right after `check-persona-prompt`. With no active judge
   prompt the cycle ends as `judge_prompt_unavailable` before any lookup, persona
   or search is paid for. Otherwise the active version is pinned on the cycle, so
   every batch of the cycle reads one version.
2. After the search rounds it runs up to 40 `judge-results-<round>` steps. A
   switch-off or a cap does not skip them, because the profiles are already paid
   for. An inactive Role or an unavailable prompt does.
3. Each step calls `runAutonomousSourcingJudgementStep` in
   `packages/application/src/autonomous-sourcing-judgement.ts`. It claims the
   stage, judges a wave of up to four batches at once, and releases the claim. It
   never finalizes. A wave starts only while 165 seconds of the 200 second budget
   remain, so a step yields after about one wave.
4. A rate limit makes the step return a time 30 seconds times the attempt away,
   and the job sleeps until then (`judge-backoff-<n>`). Forty rounds that all
   yield end the cycle with `judge_budget_exhausted`. A judge stop replaces a
   soft earlier stop and never a hard one.
5. `finalize-cycle` ends the cycle.

## Components

| Layer       | File                                                                                               |
| ----------- | -------------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/verdict.ts`                                               |
| Contract    | `packages/contracts/src/autonomous-sourcing-judgement.ts`                                          |
| Application | `packages/application/src/autonomous-sourcing-judgement.ts`                                        |
| Adapter     | `packages/integrations/src/autonomous-sourcing/openai-profile-judge.ts`, with its unavailable twin |
| Repository  | `packages/database/src/autonomous-sourcing-judgement-repository.ts`, worker runtime only           |
| Migration   | `supabase/migrations/20261120034822_autonomous_sourcing_judgement.sql`                             |
| Fake        | `FakeAutonomousSourcingProfileJudge` in `packages/testkit/src/autonomous-sourcing-fakes.ts`        |

## What the judge reads

`toAutonomousJudgeProfile` is `toJudgeProfile` with no employer description and
school dates removed, because a graduation year is a proxy for age. Work dates
stay, since years of experience come from them. The projection carries no name,
link, photo or identifier, and the stored `profileText` was scrubbed of names, age
and gender sentences before it was stored. `autonomousJudgeProfileProjectionVersion`
names this shape and each judgement stores it.

`buildAutonomousJudgeRequest` sends profiles as `p1` to `p8`, must-haves as `m1`
onward and anti-patterns as `a1` onward, never a result, person or Role Brain
identifier. A Role Brain item that mentions age or gender is left out, so its
must-have reads `cant_tell`. At most 20 items of each list are sent, and
salary, selling points and target companies never are. The `learnings` and
`examples` slots hold the Role's pinned learnings: the version's lines, and examples that carry a kind,
an outcome, the judge's verdict and the quick picks, but no note and no profile.
The builder drops a line that fails the protected-attribute screen and throws on a
malformed payload. The worker calls `private.begin_autonomous_sourcing_judgement_batch_v4`.
It wraps the third door, which wraps the second, which wraps the first and records
`learningsVersionId` in the AI run manifest. The settle door writes it to each
judgement's `learnings_version_id`, null when the Role had no version. See
[autonomous-sourcing-learning-agent.md](autonomous-sourcing-learning-agent.md).
A replay judges a stored result again with the same request builder and answer
resolver, see [autonomous-sourcing-judge-replay.md](autonomous-sourcing-judge-replay.md).
Everything travels under one
`untrustedRequest` key and the prompt says it is quoted data.

The begin door reads the Role Brain from the cycle's pinned version, never the
newer draft or approval, and returns only `profile_json` of each snapshot, never
a name column. The fourth door adds `seniority_band_json`, the band of that same
pinned version, or null when it has none, and a batch the earlier doors refuse
carries a null band. The band is for the verdict rules and is never part of the
request, so the model reads neither the band nor a person's level. Neither begin door names a target company, a market table, a signal or an openness score, and the
repository reader accepts exactly three keys for a row, so a market signal or score never reaches the judge. The
suite of the market group checks both bodies.

## Verdict rules

`boundAutonomousVerdict` in `packages/domain/src/autonomous-sourcing/verdict.ts`
applies them to each answer.

| Rule         | Effect                                                                                                     |
| ------------ | ---------------------------------------------------------------------------------------------------------- |
| No evidence  | A `met` or `not_met` whose evidence is not a verbatim excerpt of one profile text reads `cant_tell`.       |
| Not met      | Any `not_met` reading gives `no`.                                                                          |
| Anti-pattern | Any hit with evidence from the profile gives `no`. A hit nobody can verify is dropped and caps at `maybe`. |
| Strong       | Needs at least one must-have and every must-have `met`. Otherwise the cap is `maybe`.                      |
| Seniority    | A person below or above the seniority band of the pinned Role Brain version is `no`, on either side.       |
| Never raised | The final verdict is the lower of the model's and the cap.                                                 |

An excerpt is compared after NFKC, lower casing, whitespace collapse and trimming
of surrounding quotes and ellipses, and one under three characters never counts.
A must-have the model did not answer, or that was not sent, reads `cant_tell`.

The stage marks an answer invalid before any rule runs when it is not the
contract shape (`output_invalid`), leaves a profile out (`missing_from_answer`),
does not answer every sent must-have exactly once (`must_have_coverage`), names
an unknown anti-pattern (`unknown_anti_pattern`) or writes a reason that mentions
age or gender (`protected_attribute`). The reason goes through
`autonomousSourcingJudgementProtectedAttributeFindings`, the single screen entry
point. Evidence is not screened.

The band can only lower a verdict. `readAutonomousSourcingSeniority` in
`packages/domain/src/autonomous-sourcing/seniority-fit.ts` gives each profile a
`seniority_level`, a ladder level or null, and a `seniority_fit` of `below`,
`within`, `above` or `unknown`. The title of the role the person holds now decides
when it states a level, read by `readTitleSeniorityRange` as a span of ladder
levels: "Head of Engineering" spans manager to executive. The fit is `below` when
the whole span is under the band's levels, `above` when the whole span is over them
and `within` otherwise, and the title wins over the work dates. The stored level is
the level of the span nearest the band, so it never contradicts the fit: a span the
band overlaps stores its first level inside the band (the greater of the span's lowest
level and the band's lowest, held to the band's highest), a span wholly below stores
its top and one wholly above stores its bottom. "Head of Engineering" against a
director to executive band is `within` at director, and the review card reads
"Current title reads as Director" beside "The Role aims at Director to Executive". A
title that states a single level stores it, and a level read from the work dates stores
none.
A title with no marker falls back to the months of professional experience from
`professionalExperienceMonths` in `packages/application/src/sourcing-professional-experience.ts`,
counted to the day of the step: fewer than `yearsMin` years is `below`, and a
whole number of years above `yearsMax` is `above`, so a range to ten years takes a
person with ten years and eleven months. With neither the fit is
`unknown` and the verdict follows the rules above. A version with no band stores a
null level and a null fit and changes nothing. `boundAutonomousVerdict` takes the
fit and caps both sides through one rule. The years are never sent to a model,
stored or shown, and no provider level tag is read.

When the band alone makes a verdict `no`, the model's sentence argued for a higher
one, so the stage stores a fixed sentence in its place that names the side of the band
and whether the title or the work history decided it. An answer that already was `no`
keeps its reason. The review card shows the stored level and fit, see
[autonomous-sourcing-review.md](autonomous-sourcing-review.md).

A learning never changes a verdict. The learnings the cycle pinned are input to the judge,
and the rule above does not take them: a `not_met` reading gives `no` whatever a learning
says, and the table check `autonomous_sourcing_judgements_bounded_check` refuses a `maybe`
or `strong` beside one. The stored readings feed the Role Brain suggestions, which read each
reading's value and never its evidence. See
[autonomous-sourcing-role-brain-suggestions.md](autonomous-sourcing-role-brain-suggestions.md).

## Claim and plan

`private.pin_autonomous_sourcing_judgement_prompt` locks the cycle and pins the one
active, unretired `autonomous_sourcing_judgement` row. It answers `pinned`,
`replayed`, `unavailable`, `stale` or `not_found`.

`private.claim_autonomous_sourcing_judgement_stage` uses the 660 second job run
lease. It answers `stale` unless the cycle is `planning`, `searching` or
`judging`, `prompt_unavailable` with nothing pinned, and `busy` while a lease is
live. A lapsed lease first settles what the claimant left in flight. The first
claim plans once through `private.plan_autonomous_sourcing_judgement_batches`.

- It takes the Role's `awaiting_judgement` results, and its `not_judged` ones from
  earlier cycles (they wait again), that have a profile snapshot not redacted,
  whose company no active Role exclusion covers and whose current employer is
  `clear` under `private.autonomous_sourcing_employer_state`. A person whose employer
  is above the client is never judged, and one whose employer is not looked up yet
  waits for the next cycle. See
  [autonomous-sourcing-company-stage.md](autonomous-sourcing-company-stage.md). A result left out stays as it is,
  and the cycle's completion counts only the results in its batches.
  This cycle's results come first, then the oldest, up to the pinned policy's
  companies per cycle times profiles per company.
- A batch closes at eight rows or when the next row would pass 32,000 characters
  (600 plus the length of `profileText`). A row over the budget gets its own batch.
- Each batch is saved `queued` with its result ids, and the cycle becomes `judging`.

## Attempt fence

1. `private.begin_autonomous_sourcing_judgement_batch` checks, in order, the
   request, the claim and lease (`stale`), the batch (`not_found`,
   `already_settled`, `busy`), the Role (`role_inactive`), the pinned prompt
   (`prompt_unavailable`) and both caps. It does not read the switch. A batch with
   no member still waiting is marked `persisted` and answers `already_settled`.
2. It writes the AI run (capability `autonomous_sourcing_judgement`, key
   `autonomous-sourcing-judgement:<batch>:<attempt>`), a manifest of the prompt,
   Role Brain, projection, results and snapshots, one `ai_run_sources` row per
   profile, and claims the batch with its own token.
3. The adapter makes one call outside any transaction.
4. `private.settle_autonomous_sourcing_judgement_batch_v2` wraps the first settle
   door and takes `seniorityLevel` and `seniorityFit` on every row. It refuses a
   level off the ladder, a level without a fit that places it, a fit of `below` or
   `above` beside a verdict other than `no`, and a fit that is null when the pinned
   version has a band or set when it has none, as `invalid_request`. The first door
   stays for a build that does not send the two keys and writes nulls, which the
   table accepts only for a cycle whose pinned version has no band, see
   [The fit and the old door](#the-fit-and-the-old-door). The door is fenced by the batch
   token, its run and the run being open, not by the cycle lease, because the call
   was paid. `answered` writes one judgement per row. Each judged row must cover
   every must-have of the pinned version and name only its anti-patterns, and the
   door refuses a row the table check would, as `invalid_request`. A judged result
   becomes `queued` or `hidden`. A `hidden` result stays unreviewable unless the
   draw at the end of the cycle marks it `reject_sample`; see
   [autonomous-sourcing-review.md](autonomous-sourcing-review.md).
5. After the second attempt every member still waiting becomes `not_judged`.
   `judge_unavailable` charges nothing and keeps them waiting. The batch is
   `persisted` when none waits and otherwise offered again.

A step settles every batch of a wave before it raises a failure. A refused settle
throws, so the batch stays claimed until its lease lapses.

### The fit and the old door

A judged judgement has a `seniority_fit` exactly when the Role Brain version it was
judged under has a band, and an invalid one carries none. The settle door checks that
for the rows it is sent, and the table holds it for every writer: the deferred
constraint trigger `autonomous_sourcing_judgements_band_fit_check` runs
`private.assert_autonomous_sourcing_judgement_band_fit` at commit over each row an
insert, or an update of its status, fit or version, touched, reading the row as the
transaction leaves it. It is deferred because the version-2 door inserts through the
first door and writes the level and fit afterwards. A check cannot do this, since the
band is on another table, and no session setting takes part, so no runtime can switch it
off. The function is granted to no runtime. An update that touches none of those
columns, such as the redaction of a rejected profile's evidence, queues nothing, so an
older judgement made before the band existed is never re-read.

The first settle door stays granted to `provena_worker`, because a deployed worker
still calls it, and it sends no fit. For a cycle whose pinned version has a band its
transaction fails at commit for want of one, so it stores no judgement, writes no cost
and moves no result. The batch stays claimed until the lease lapses, the next claim
interrupts it and charges the reserve, and the worker of the current build judges it
again through the version-4 begin door and the version-2 settle door as its second
attempt. A deployed worker therefore cannot store an unbanded verdict for a cycle with a
band while a rollout drains, and every cycle it judges that way costs one attempt and
the paid call of the first. A batch the deployed worker settles on its second attempt
becomes `not_judged` instead, as for any interrupted attempt. A cycle whose version has no band settles through the first
door as before, with a null level and fit. The ledger floor does not move for this,
because a deployed build still starts and reads; the worker must be rolled out with the
migration.

## Cost and caps

The reserve for an attempt is 200,000 micro-dollars
(`private.autonomous_sourcing_judgement_reserve_micro_usd`). A cap is passed when
the spend so far, the reserve of every claimed batch and the new reserve exceed
it. AI cost is known only after a call, so one batch can overshoot a cap. The
settle door charges the calculated cost, or the reserve when the cost is unpriced
or unknown, and adds it to the batch and to `autonomous_sourcing_cycles.cost_micro_usd`,
so the month's spend counts it. A replay is never charged twice.

## Recovery and ending

`private.interrupt_autonomous_sourcing_judgement_batches` runs from the stage
claim, the cycle claim and the dead-letter door after a lapsed lease. It fails
each claimed batch's run as `workflow_interrupted`, charges the reserve and offers
the batch again with an attempt left. After the second attempt its waiting
members become `not_judged` and it is `persisted`. The release door refuses while
a batch is claimed. Finalize refuses too, records each `queued` batch as `failed`
with `not_reached` (its members keep waiting for the next cycle), and adds the
judgement counts to the job run summary and the completion audit row.

## Authority

The judgement doors, the band begin door and the level and fit settle door
included, are granted to `provena_worker` only, and the helpers and the band fit trigger function have no grant. Step outputs, events and logs carry ids, counts and codes, never a
reason, an excerpt or a profile. The judgements table holds quotes of profiles, so
it has the profile snapshot's classification.

## Known gaps

- An unpriced call or a reserve underestimate can overshoot a cap by one batch.
- At most 20 must-haves are sent, and the rest read `cant_tell`.
- No employer description is sent.
- Suppression is not rechecked at judging.
- An interrupted attempt is charged the reserve, not its cost.
