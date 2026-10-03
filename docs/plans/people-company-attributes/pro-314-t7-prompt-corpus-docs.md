# PRO-314 (T7): teach the chat prompt the new requirements, prove it with the corpus, reconcile the docs and run the live check

| Field                    | Value                                                                                                             |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| Status                   | `Active`                                                                                                          |
| Owner                    | Shivam Suri (implementer: one agent in its own worktree; live steps: the orchestrator)                            |
| Tracking                 | [PRO-314](https://linear.app/provena-os/issue/PRO-314), project P-PRO-15                                          |
| Target                   | Sourcing Search: People & Company Attributes (last ticket)                                                        |
| Target branch            | `main`                                                                                                            |
| Verified repository base | `67d03ab7ea8350da62f97a1f3edd66e6045010b6`                                                                        |
| Last verified            | 2026-10-03                                                                                                        |
| Review cadence           | Re-verify line references if anything merges to `main` that touches the prompt, the fixture or the pins in step 2 |

Branch `feat/pro-314-t7-prompt-corpus-docs`, worktree `/Users/shivamsuri/provena_src/provena-os-pro-314`,
cut from `main` at the base above. Use Node `24.19.0` for every command:
`export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH"`.

Every decision is settled in section 13. The implementer builds exactly what is written here. Two
points are flagged for the owner in section 14; each has a default the implementer follows unless
the dispatch message says otherwise.

## 1. Outcome

The Sourcing chat agent drafts estimated-age, graduation-recency, inferred-gender and company
stage/size requirements from plain requests. The evaluation corpus proves it on recorded live
turns, the docs say what is live, and a live check through the real worker shows the Checklist card
and Why chips labelling estimates and inferences as such.

### Acceptance, reconciled with `main`

| #   | Criterion                                                                                                                                                                                                                                                                      | Note                                                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| A1  | Prompt **v16** is the one active `sourcing_chat_turn` prompt: v15 retired, `gpt-6-sol`, effort `medium`, `schema_version` 5, schema byte-identical to v15's.                                                                                                                   | The ticket says v15. T1 shipped a schema-only v15 (PR #635), so the teaching prompt is v16. |
| A2  | The drift test is green against v16 and proves the template delta is confined to five paragraphs plus one new gender paragraph.                                                                                                                                                | Section 5.4.                                                                                |
| A3  | Every pin T1 moved for v15 moves to v16 (section 6.2).                                                                                                                                                                                                                         | The ticket lists three; there are fourteen files.                                           |
| A4  | Eleven new corpus cases (one of them the rewrite of `young_restated_as_early_career`) replay through the real adapter and `runSourcingChatTurn` and save a spec or a question bundle: first on hand-authored provisional answers, then on the live recording.                  | Section 7.                                                                                  |
| A5  | The fixture is re-recorded live on v16: 44 live cases, `recording.promptVersion` 16. At least 32 of the 33 carried-over live cases pass their `expect` (the v14 baseline was 33 of 34 with one known miss).                                                                    | Section 9, step B3 and gate B4.                                                             |
| A6  | T6's injected browser evidence is gone: the three T6 cases pass on real profiles, and three new browser cases cover the age rescore, stage "today" versus "Not known", and differing stage and size provenance.                                                                | PRO-314 comment from T6. Section 8.                                                         |
| A7  | Live, through the real worker in the local app: each example sentence produces the expected Checklist card text, two scans run inside their 30-credit caps, and Why chips show "about N · from …", "Likely … · from first name", "Series C while there/today", or "Not known". | Section 9, step B6. Driven by Playwright with the synthetic session; no Google sign-in.     |
| A8  | Docs: the F4 "never infers age" decision is reversed where it is recorded; a project plan exists; the six ticket plans are in git; `AGENTS.md`, `README.md`, `docs/PRD.md`, the runbook and `docs/SUPABASE_IMPLEMENTATION.md` describe what is live.                           | Section 10.                                                                                 |
| A9  | `pnpm check` green at every commit; `CI` and `Database` green on the pull request head.                                                                                                                                                                                        | Section 11.                                                                                 |

### Ticket statements that are stale or wrong, and how each is settled

| Ticket text                                                                         | Settled as                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Prompt migration (v15) … lock and retire v14"                                      | v16; lock and retire v15 (`c7000000-0000-4000-8000-000000000015`).                                                                                                                                                                                                                                                     |
| "Embed the regenerated `sourcingChecklistSpecJsonSchema`"                           | Nothing to regenerate. The drift test passes on `main` at the base (6 of 6, run 2026-10-03), so v15's embedded schema equals the current contract. T2 to T6 changed no model-facing schema. v16's `new_schema` line is v15's, byte for byte.                                                                           |
| "Remove the v14 line telling the agent to say company headcount cannot be checked"  | The line is the legacy-field list in the pool paragraph (v15 migration line 35). Only the words "company headcount, " are removed, and one sentence is added.                                                                                                                                                          |
| The old "young" rule                                                                | v9 to v15 contain no "young" rule (the word appears in no template after v8). The old behaviour is pinned only by the corpus case, its assertion, and `docs/plans/sourcing-chat.md` lines 274 and 468. The template gains a rule; nothing is removed.                                                                  |
| "graduated in the last N years" narrows the pool (project description, T5's ticket) | It does not (T5, Q2). Only an age ceiling narrows, as "at most N years of experience, or none recorded". The prompt says so.                                                                                                                                                                                           |
| D3: "falling back to today's figure (labelled)"                                     | Narrowed by T4 R1: headcount falls back to today's figure, labelled; a past stint's stage that cannot be read is "not known". The prompt and reply wording follow T4 and T6.                                                                                                                                           |
| "`rehearse` one case end to end (the Series C sentence)"                            | The Series C sentence is scanned once, through the real worker in the local app (B6), which yields the four numbers the ticket asks for plus the Why chips and the provider's stage tokens. The canary rehearses two existing cohort cases as a regression check. No canary case is added (D9, and OQ2 in section 14). |
| Pins: drift test, pgTAP 177, evaluation test                                        | Fourteen files (section 6.2).                                                                                                                                                                                                                                                                                          |
| Validation: `pnpm check:database:core`, `pnpm local:setup` then `pnpm test:e2e`     | Kept, and split between the implementer, CI and the orchestrator in section 11.                                                                                                                                                                                                                                        |

## 2. Current-state findings (verified at the base, 2026-10-03)

| #   | Finding                                                                                                                                                                                                                                                                                                                                                                      | Source                                                                                                                                                          |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | v15's migration: template at lines 31-85 (19 paragraphs separated by blank lines), schema on line 86 (9,745 characters), hashes computed in SQL with `extensions.digest`, never as literals. It locks v14 by id, inserts `…0015`, and writes ledger row `('20261003010000','20261003010000', null)`.                                                                         | `supabase/migrations/20261003010000_sourcing_chat_prompt_v15.sql:27-164`                                                                                        |
| F2  | The drift test reads the v15 migration, compares its checklist branch and `questions` with the contracts, compares the envelope with v14, and asserts the v15 template equals v14's. All six tests pass on `main`.                                                                                                                                                           | `scripts/database/sourcing-chat-prompt-schema-drift.test.ts:55-229`                                                                                             |
| F3  | The head and all three runtime floors are `20261004000000` (T4). The ledger holds 280 revisions.                                                                                                                                                                                                                                                                             | `packages/database/src/schema-compatibility.ts:2-5`; `supabase/tests/01_foundations_structure.test.sql:230-232`                                                 |
| F4  | Timestamps `20261004010000` to `20261004040000` were reserved by T5, T6, T2 and T3 and never used.                                                                                                                                                                                                                                                                           | The four sibling plans                                                                                                                                          |
| F5  | The pool paragraph lists "company headcount" among fields "today's checklist cannot check".                                                                                                                                                                                                                                                                                  | v15 migration line 35                                                                                                                                           |
| F6  | The predicate list teaches eight kinds. `estimated_age`, `years_since_graduation`, `inferred_gender`, `minMonths`, `fundingStages`, `minHeadcount`, `maxHeadcount` are in the schema and absent from the template.                                                                                                                                                           | v15 migration lines 39-50; `packages/contracts/src/sourcing-checklist.ts:1432-1520`                                                                             |
| F7  | The allowance sentence says "roughly three units of tolerance below a floor, twelve above a ceiling for a duration". Since T1 and T2 the defaults are 1 under / 2 over years for experience and 2 / 2 for age and graduation.                                                                                                                                                | v15 migration line 48; `packages/contracts/src/sourcing-checklist.ts:696-741`                                                                                   |
| F8  | A definition's `notAcquired`, `notPublic`, `foundedAfter` and `minTotalRaisedUsd` are read as of today (`categoricalOutcome`); a growth floor of 0 is no condition (T4 R5). The template's default definition is private, $20M raised, 20% growth. Applied to "a Series C startup" it would drop a former employer that has since gone public.                               | `packages/application/src/sourcing-company-facts.ts:438-469`; v15 migration line 50                                                                             |
| F9  | Today's stage decides only when the definition is `measured: "today"`, the stint has no usable end, or the company has no dated stage event at all. A current stint with a dated round reads "while there".                                                                                                                                                                  | `packages/application/src/sourcing-company-facts.ts:511-560`                                                                                                    |
| F10 | Age: degree start minus 18, else degree end minus 22, else high-school end minus 18, else first job minus 22; raised so nobody is under 16 at the earliest job, and a raised estimate reports basis `first_job`. Near needs closeness ≥ 0.5.                                                                                                                                 | `packages/application/src/sourcing-age-estimate.ts:209-246`; `packages/application/src/sourcing-checklist-evaluator.ts:119-136,587`                             |
| F11 | The fixture has 39 cases (34 live, 5 adversarial), `recording.promptVersion` 14, recorded at commit `2bb8fa0c…` on 2026-09-29. The test pins the exact id list, the five adversarial ids, that `recording.cases` ids equal the live ids, and `promptVersion` 14.                                                                                                             | `packages/integrations/test/sourcing-chat-evaluation.test.ts:1464-1592`                                                                                         |
| F12 | The recorder records **every** `live` case in fixture order; it has no subset option. It reads the active prompt row from the local database, requires `HEAD` to equal the confirmed commit and tracked files to match it, reads the OpenAI key from `<worktree>/apps/workflows/.env.local` (mode 0600, single link) and the Crust key from `process.env.CRUSTDATA_API_KEY`. | `scripts/local/sourcing-chat-eval-record.ts:572-735,787-876`; `scripts/local/ai-account-canary-system.ts:252-283`; `packages/config/src/crust-probe.ts:6`       |
| F13 | Recorder caps: 40 Crust credits a run, US$20 for `gpt-6-sol`. Each dispatched `estimate_checklist` sample reserves 3 credits from the run's ledger and is not returned; once the ledger cannot cover a call the tool answers `provider_rate_limited` and the turn still completes.                                                                                           | `scripts/local/sourcing-chat-eval-core.ts:152-159`; `scripts/local/sourcing-turn-harness.ts:154-203`                                                            |
| F14 | The v14 baseline run file exists in the main checkout: 34 cases, US$3.00, 27.75 credits (nine dispatched estimates and one `find_companies`), 33 of 34 passing after rescoring, the miss being `sf_startup_answered_with_estimate`.                                                                                                                                          | `/Users/shivamsuri/provena_src/provena-os/.provena-local-sourcing-eval/record-2026-09-29T03-15-34-392Z.json`; `docs/plans/smart-sourcing-search.md:1152-1172`   |
| F15 | `compare --rescore-from-fixture` refuses a run file holding a case id the fixture no longer has.                                                                                                                                                                                                                                                                             | `scripts/local/sourcing-chat-eval-compare.ts:158-176`                                                                                                           |
| F16 | `rehearse --cases` resolves ids only from `sourcingCanaryCases`. A test asserts the cohort's worst case (180.15 credits) is below its cap (185). The preflight needs the stack up, ports 3001 and 8288 closed, a clean tree at `HEAD`, no sourcing backlog, both keys. It reads the active prompt rows and pins no hash in code.                                             | `scripts/local/sourcing-canary-core.ts:388-427,447-450`; `scripts/local/sourcing-canary-core.test.ts:88-103`; `scripts/local/sourcing-canary-system.ts:440-540` |
| F17 | Browser tests sign in with a synthetic Supabase session and Member (`authenticated-test.ts`), on origins 3100 to 3102. `createSourcingFixture` yields an active Role with an approved Role Brain. The web server gets blank provider keys, which it does not need: the worker is a separate process that reads `apps/workflows/.env.local`.                                  | `apps/web/e2e/authenticated-test.ts:13-19`; `apps/web/e2e/sourcing-fixture.ts:420-446`; `apps/web/playwright.shared.ts:79-86`                                   |
| F18 | `settleQueuedSourcingRun` takes `evidenceOverrides`; `attributeRows` have no schools or employment; three cases depend on the overrides.                                                                                                                                                                                                                                     | `apps/web/e2e/sourcing-fixture.ts:916-931,1117-1183`; `apps/web/e2e/sourcing-checklist.spec.ts:1590-1735,2108-2200`                                             |
| F19 | The real name table decides "Ava" and "Nora" female and "Sam" male (checked by calling `inferGenderFromFirstName`).                                                                                                                                                                                                                                                          | `packages/domain/src/first-name-gender.ts`                                                                                                                      |
| F20 | The recorded decision to reverse: an invariant and a decision row.                                                                                                                                                                                                                                                                                                           | `docs/plans/sourcing-chat.md:274-275,468`                                                                                                                       |
| F21 | Stale sentences: T1's "Nothing evaluates them yet … The teaching prompt, the real evaluation, the UI and the docs are the later tickets"; T3's "does not teach the requirement until T7, which waits on legal review"; README's "contracts the evaluator still reads as unverified".                                                                                         | `AGENTS.md:2724-2733,2853-2854`; `README.md:1565-1567`                                                                                                          |
| F22 | T2 (PR #637) reached `main` inside T5's merge `e21111159`; T6 (PR #639) inside T4's merge `67d03ab7e`. T1 `099980aa7`, T3 `05cf2ced0`.                                                                                                                                                                                                                                       | `git log --first-parent`                                                                                                                                        |

## 3. Scope

In scope: migration v16 and its pins; the drift test; the corpus (fixture inputs, provisional
answers, assertions, a recorder subset option); the browser-evidence replacement; a live-check
Playwright spec and config; documentation; the six plan files.

Not in scope: any contract, evaluator, compiler, UI or worker change; a canary cohort change; a
change to any spending cap unless OQ1 is approved; the follow-ups in section 10.8.

Constraints:

- No provider or paid call by the implementer. Section 9 is the orchestrator's.
- No new feature flag. The live spec is excluded from every suite by configuration, not a flag.
- Commits carry no AI attribution trailer (repository policy), follow
  `.github/COMMIT_MESSAGE_TEMPLATE.md`, and stage explicit paths.
- The commit named in the fixture's `recording.commit` must stay reachable: after the recording,
  do not amend, squash or rebase. Merge with a merge commit, as the sibling tickets did.
- No personal data in the plan, the PR, the live report or the fixture. Review the fixture diff
  for it before committing (the recorder anonymises sample profiles).

## 4. Mapping: request to contract

| Request shape                               | Contract                                                                                                                                    | Default allowance         | Pool effect                                                    | Ask or draft                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------- |
| "under 22"                                  | `estimated_age {min: null, max: 21}`                                                                                                        | 2 years above the ceiling | Code derives "at most 9 years of experience, or none recorded" | Draft                                                             |
| "21-25"                                     | `estimated_age {min: 21, max: 25}`                                                                                                          | 2 / 2 years               | Derived ceiling 13                                             | Draft                                                             |
| "young", no number                          | none on that turn: `spec: null`, one question, options Under 25 / Under 30 / Under 35, default Under 30                                     | n/a                       | n/a                                                            | Ask. After "Under 30": `estimated_age {max: 29}`, origin `chosen` |
| "worked for 3 years"                        | `years_of_experience {min: 3, max: null}`                                                                                                   | 1 year below the floor    | None                                                           | Draft                                                             |
| "graduated in the last 5 years"             | `years_since_graduation {min: null, max: 5}`                                                                                                | 2 years above the ceiling | None                                                           | Draft                                                             |
| "male" / "female"                           | `inferred_gender {value}`                                                                                                                   | none (`{null, null}`)     | None                                                           | Draft                                                             |
| "working at a Series C startup"             | definition `fundingStages: ["series_c"]`, other bars no condition, `measured: "while_there"`; `employer_definition {quantifier: "current"}` | 10 growth points (unused) | None                                                           | Draft                                                             |
| "a 50-200 person company"                   | definition `minHeadcount: 50, maxHeadcount: 200`; `employer_definition {quantifier: "any"}`                                                 | as above                  | None                                                           | Draft                                                             |
| "at Series C startups for the last 3 years" | as the stage row, with `quantifier: "current"`, `minMonths: 36`                                                                             | fixed 3-month shortfall   | None                                                           | Draft (a question bundle is also accepted for this request)       |
| "under 25 and male"                         | `estimated_age {max: 24}` and `inferred_gender {value: "male"}`, two requirements                                                           | as above                  | Derived ceiling 12                                             | Draft                                                             |

## 5. The v16 template

Build `new_prompt` from v15's template by applying the edits below and nothing else. Each edit is
a find-and-replace on an exact v15 substring (all found on the line shown of
`20261003010000_sourcing_chat_prompt_v15.sql`). The text is ASCII, uses `--` for a dash and
contains no `$prompt$`. Paragraph numbers are zero-based over the template split on blank lines.
Every anchor below was checked to occur exactly once in v15's template, in the paragraph named
(2026-10-03). Copy each quoted text from this file's raw Markdown, dropping the leading `> `; an
inserted bullet is one line inside its paragraph, with single newlines around it.

### 5.1 Edits to existing paragraphs

**E1, paragraph 2 (pool), line 35.** After the sentence ending

> write the tenure condition as a requirement and let that derivation do its job silently.

insert (with one leading space):

> years_of_experience is never a pool field you write either: code derives a loose ceiling on it ("at most N years of experience, or none recorded") from an estimated_age maximum after you save it, and from nothing else -- write the age as a requirement, and never tell the recruiter that a graduation or company condition narrows the pool, because neither does.

**E2, paragraph 2, line 35.** Replace

> industry, company headcount, current_company_tenure_years,

with

> industry, current_company_tenure_years,

and after the sentence ending `rather than forcing it into the pool or inventing a field.` insert
(one leading space):

> Company size and funding stage are not on that list: they are checked through a definition (below), never through the pool.

**E3, paragraph 4 (requirements), line 41.** After

> never becomes a guessed set of company ids.

insert (one leading space):

> Its minMonths is null, or a whole number of months when the recruiter gives a length of time at that kind of company ("at a Series C startup for 3 years" is minMonths 36): the person's whole time at one such employer, checked with a fixed three-month shortfall tolerance.

**E4, paragraph 4, line 46.** Replace the whole line

> - years_of_experience: min and/or max years of total career experience.

with these three lines:

> - years_of_experience: min and/or max years of total career experience, counted from the person's first dated job -- "has worked for 3 years" or "3+ years of experience" is min 3. A profile with no dated job reads as not known, never as zero.
> - years_since_graduation: min and/or max whole years since the person finished their first (bachelor's) degree -- "graduated in the last 5 years" is max 5 and "graduated at least 2 years ago" is min 2; someone still studying counts as 0. It reads the education dates on the profile, so a profile with no dated first degree reads as not known. It never narrows the pool.
> - estimated_age: min and/or max age in whole years -- "under 22" is max 21, "21-25" is min 21 and max 25, "over 30" is min 31, "in their twenties" is min 20 and max 29. No profile states an age: code estimates it from the first degree's dates (18 when it starts, 22 when it ends), else a high-school end date, else the first job (22), and never puts someone under 16 at their earliest job, so it can be off by two to four years and reads as not known when the profile has no dates. Put "estimated" in the label (for example "Estimated age 21-25").

**E5, paragraph 4, line 48.** Replace

> A numeric predicate (role_tenure_months, company_tenure_months, promotion_count, years_of_experience) needs at least one of min or max.

with

> A numeric predicate (role_tenure_months, company_tenure_months, promotion_count, years_of_experience, years_since_graduation, estimated_age) needs at least one of min or max.

and replace

> (roughly three units of tolerance below a floor, twelve above a ceiling for a duration, ten growth points for employer_definition, none for a count or a membership predicate)

with

> (three months below a floor and twelve above a ceiling for the two tenure predicates, one year below a floor and two above a ceiling for years_of_experience, two years either way for years_since_graduation and estimated_age, ten growth points for employer_definition, none for a count or a membership predicate)

**E6, paragraph 5 (definitions), line 50.** Replace

> where `predicate` is `{notAcquired, notPublic, foundedAfter, minTotalRaisedUsd, minHeadcountGrowthPctPerYear, measured}`.

with

> where `predicate` is `{notAcquired, notPublic, foundedAfter, minTotalRaisedUsd, minHeadcountGrowthPctPerYear, measured, fundingStages, minHeadcount, maxHeadcount}`; the last three are null unless the recruiter asked for a funding stage or a company size.

Replace

> create or reuse a definition instead of guessing companies: default it to private

with

> create or reuse a definition instead of guessing companies: unless the kind is only a funding stage or a size (see the end of this paragraph), default it to private

and append to the end of the paragraph (after `exactly one requirement.`, one leading space):

> A funding stage or a company size is a definition too, never a company list: fundingStages is a list drawn from pre_seed, seed, series_a, series_b, series_c, series_d, series_e, series_f, series_g, series_h, growth and ipo ("a Series C startup" is ["series_c"], "Series B or C" is both, "early-stage" is pre_seed, seed and series_a, stated as an assumption), and minHeadcount/maxHeadcount are whole numbers of employees ("50-200 people" is 50 and 200, "under 500 people" is maxHeadcount 499). When the recruiter described the kind of company only by stage or size, set every other bar to no condition -- notAcquired false, notPublic false, foundedAfter null, minTotalRaisedUsd 0, minHeadcountGrowthPctPerYear 0 -- because those bars are read as of today and would wrongly drop someone whose former employer has since gone public, been acquired or raised more; add a bar back only when the recruiter asked for it. Keep measured "while_there" unless the recruiter says the company should be that stage or size today: the stage is then the one the company held at some point while the person worked there, and the size is its headcount around the middle of that time. When the size history is missing, code uses today's headcount and labels it "today"; when a past employer's stage at the time cannot be read, that person reads as not known for the requirement instead of being judged on today's stage. A stage or size condition never narrows the pool.

**E7, paragraph 13 (routing), line 69.** Replace

> schools or total experience: the matching requirement predicate

with

> schools, total experience or time since graduating: the matching requirement predicate

and insert this line directly after line 69:

> - An age with a number ("under 22", "21-25", "in their thirties"): an estimated_age requirement drafted directly from the recruiter's own numbers, origin "chosen", never a question. An age word with no number ("young", "younger people", "not too old"): one bundled question asking which estimated age range to use, with the options "Under 25", "Under 30" and "Under 35" and "Under 30" as the default, and spec null on that turn. This is the one place you ask even though a sensible default exists, because an estimated age is a hard requirement the recruiter should choose; never restate an age word as early-career, seniority or years of experience, and never pick the number yourself. "Early in their career", "junior" or "entry-level" with no age word is still seniority or years_of_experience, not an age.

**E8, paragraph 13, before line 71** (the line that starts `- A kind of company used as a qualifying condition`), insert:

> - A funding stage or a company size ("Series C startups", "a 50-200 person company", "worked at a seed-stage company for two years"): a definition carrying fundingStages and/or minHeadcount/maxHeadcount plus an employer_definition requirement (quantifier "current" for "works at" or "for the last N years", otherwise "any"; minMonths when a length of time is given), per the stage and size rule in the definitions section -- never find_companies, never web_search and never a pool filter.

**E9, paragraph 16 (reply), line 81.** After

> naming which conditions are AI-judged and that they are checked only for people who already pass every other requirement,

insert (one leading space):

> saying in one plain clause that an age is estimated from education or first-job dates and can be off by two to four years whenever the spec has an estimated_age requirement, and that company stage and size are read for the time the person worked there, falling back to today's size or to not known, whenever a definition sets a stage or a size,

### 5.2 The gender paragraph (new paragraph 5, between requirements and definitions)

Insert as its own paragraph, with a blank line before and after, immediately after the paragraph
that ends `At most twelve requirements per checklist.`:

> Inferred gender. When the recruiter asks for men or women ("they should be female", "male candidates only"), add one requirement whose rule is the predicate inferred_gender with value "male" or "female", every other predicate key null, allowance {min: null, max: null}, origin "chosen", and a label that says it is inferred, such as "Likely female (inferred from first name)". No profile states a gender: code infers it from the first name against US name statistics, a name that is ambiguous, unfamiliar or not in Latin script reads as not known (that person can still appear as a near miss, never as a match), and coverage of names from outside the US is weak. It never narrows the pool and is never sent to the AI judge, so never write it as a judgement, a pool filter or a preference, and never infer it yourself from a Brain, a message or a tool result. Draft it directly without asking, and say in your reply, in one plain clause, that gender is inferred from first names and is not known for some people. Any other wording about gender, or a request the two values cannot express, is something today's checklist cannot check: say so plainly instead.

This paragraph is the whole of the gender teaching. No other paragraph of v16 contains "gender",
"male" or "female" (E1 deliberately says "a graduation or company condition"). A later prompt
version can drop the paragraph and change nothing else; the drift test enforces that (5.4, T-c).
The schema keeps `inferred_gender` either way, as v15's did.

### 5.3 How the edits sit with existing rules

- **Judgement routing.** Unchanged. Age, graduation, gender, stage and size are code predicates, so
  the existing "use judgement only when nothing else in this list fits" keeps them out of the AI
  judge. The gender paragraph says so explicitly.
- **Pool recall-safety.** Unchanged, and reinforced: none of the new conditions is a pool filter
  the model writes (E1, E2, E6, E8). The age-derived ceiling is code's.
- **Questions.** The questions paragraph (7) is untouched. E7 states the one exception to "prefer
  assuming": an age word with no number. A null-spec turn calls no estimate (paragraph 15,
  untouched).
- **Estimate tool.** Unchanged. A stage or size definition prices company snapshots inside the
  tool's own 12-credit ceiling.
- **Definitions.** The high-growth default is kept for "high-growth", "well-funded", "top". E6
  carves out a stage-only or size-only definition (F8).
- **UI wording (T6).** The prompt uses "not known", "estimated", "inferred from the first name",
  "while there" and "today", the words the card and chips use.
- **Reply length.** "One or two sentences" is kept; the caveats are clauses.

### 5.4 Drift test changes (`scripts/database/sourcing-chat-prompt-schema-drift.test.ts`)

Point `migrationUrl` at `20261004050000_sourcing_chat_prompt_v16.sql`, rename "v15" to "v16" in the
titles and messages, add a doc-comment paragraph for T7, and:

- Keep the four schema tests (checklist branch equals `sourcingChecklistSpecJsonSchema`; questions
  equals `sourcingChatQuestionsJsonSchema`; non-empty pool and nullable arrays; no nullable array
  as a `type` array), now reading v16.
- Replace "legacy branch and envelope shape are unchanged from v14" with **"prompt v16's embedded
  schema is v15's, byte for byte"**: the `$schema$…$schema$` captures of the two migrations are
  equal strings.
- Replace "template is identical to v14's" with:
  - **T-a** v15's template splits on `"\n\n"` into 19 paragraphs and v16's into 20.
  - **T-b** v15 paragraphs 0, 1, 3, 6, 7, 8, 9, 10, 11, 12, 14, 15, 17 and 18 each appear in v16
    unchanged; v15 paragraphs 2, 4, 5, 13 and 16 do not.
  - **T-c** exactly one v16 paragraph matches `/gender|\bmale\b|female/iu`; it is paragraph 5 and
    starts with `Inferred gender.`; v16 without it matches nowhere.
  - **T-d** v16 contains `estimated_age`, `years_since_graduation`, `fundingStages`,
    `minHeadcount`, `minMonths`, `"Under 30"` and `or none recorded`; it does not contain
    `company headcount, current_company_tenure_years` or `roughly three units`.

## 6. Migration and pins

### 6.1 `supabase/migrations/20261004050000_sourcing_chat_prompt_v16.sql`

Timestamp `20261004050000`: the next after the four reserved-and-unused ones (F4), so no sibling
plan's reserved number is reused.

Copy the v15 file and change only:

| Place                       | v15                                            | v16                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Header comment              | T1 text                                        | "T7 (PRO-314). Prompt v16: the teaching template for the PRO-308 contracts (section 5 of the ticket plan); the output schema is v15's byte for byte. Retires v15 through the same reviewed retire-then-activate shape v4-v15 used, on gpt-6-sol at medium effort. schema_version stays 5. The inferred-gender teaching is one paragraph a later version can drop." |
| Block label                 | `$prompt_v15$` (twice)                         | `$prompt_v16$`                                                                                                                                                                                                                                                                                                                                                     |
| `previous_id`               | `c7000000-0000-4000-8000-000000000014`         | `c7000000-0000-4000-8000-000000000015`                                                                                                                                                                                                                                                                                                                             |
| `new_prompt`                | v14's template                                 | section 5                                                                                                                                                                                                                                                                                                                                                          |
| `new_schema` (line 86)      | the schema                                     | **unchanged, byte for byte**                                                                                                                                                                                                                                                                                                                                       |
| Lock query `version_number` | `14`                                           | `15`                                                                                                                                                                                                                                                                                                                                                               |
| First exception message     | "…v15 requires the exact reviewed active v14…" | "Sourcing chat turn prompt v16 requires the exact reviewed active v15 prompt."                                                                                                                                                                                                                                                                                     |
| Both `exists` checks        | `version_number = 15`                          | `version_number = 16`                                                                                                                                                                                                                                                                                                                                              |
| Conflict message            | "…version 15 conflicts…"                       | "Sourcing chat turn prompt version 16 conflicts with the reviewed seed."                                                                                                                                                                                                                                                                                           |
| Inserted id and version     | `…000000000015`, `15`                          | `c7000000-0000-4000-8000-000000000016`, `16`                                                                                                                                                                                                                                                                                                                       |
| Ledger row                  | `('20261003010000', '20261003010000', null)`   | `('20261004050000', '20261004050000', null)`                                                                                                                                                                                                                                                                                                                       |

Everything else stays: `lock_timeout`, `statement_timeout`, `set role provena_migrator`, the
`provider`/`model_default`/`activated_at`/`retired_at` guard, both `extensions.digest` hash
computations, the idempotent-replay branch, `'openai'`, `'gpt-6-sol'`, `'medium'`. No hash literal
exists to compute. No DDL, grant, RLS, Prisma or backup-classification change.

The floors follow the head, as they did for v13, v14 and v15 (D2).

Check after writing: `diff <(sed -n '86p' supabase/migrations/20261003010000_sourcing_chat_prompt_v15.sql) <(grep -n 'new_schema constant jsonb' -m1 supabase/migrations/20261004050000_sourcing_chat_prompt_v16.sql | cut -d: -f2-)`
prints nothing.

### 6.2 Every pin that moves

| File                                                                 | Change                                                                                                                                                                                         |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/database/sourcing-chat-prompt-schema-drift.test.ts`         | Section 5.4.                                                                                                                                                                                   |
| `packages/database/src/schema-compatibility.ts:2-5`                  | Four constants to `20261004050000`.                                                                                                                                                            |
| `packages/database/test/schema-compatibility.test.ts:142-150`        | Four expectations to `20261004050000`; extend the comment: "T7 (PRO-314, 20261004050000) is the teaching chat prompt v16 and carries the head and the floors one step further."                |
| `scripts/database/provision-hosted-database.test.ts:1970-1976`       | Append `{ filename: "20261004050000_sourcing_chat_prompt_v16.sql", name: "sourcing_chat_prompt_v16", statements: ["select 281"], version: "20261004050000" }`.                                 |
| `supabase/tests/01_foundations_structure.test.sql:230-232`           | `"count": 281`, both revisions `20261004050000`.                                                                                                                                               |
| `supabase/tests/02_foundations_privileges.test.sql:401-468`          | All eight `'20261004000000'` literals to `'20261004050000'`.                                                                                                                                   |
| `supabase/tests/63_sending_day_authorization_runtime.test.sql:8-9`   | Head `'20261004050000'`; append ", and the teaching chat prompt v16 migration" to the description.                                                                                             |
| `supabase/tests/140_sourcing_chat_agent.test.sql`                    | `plan(28)` to `plan(29)`; `'16:openai:gpt-6-sol'` with description "…version 16 … after T7 retires v15"; extend the comment; add an `ok` that v15 is activated and retired, after the v14 one. |
| `supabase/tests/150_…`, `151_…`, `152_…`, `153_…`, `154_…`           | `'16:openai:gpt-6-sol'`, description and comment as in 140 (lines 453, 487, 227, 227, 302).                                                                                                    |
| `supabase/tests/177_sourcing_chat_questions_estimate.test.sql:37-39` | `'16'`, "prompt v16 is the sole active sourcing chat turn prompt", comment extended.                                                                                                           |
| `supabase/tests/181_company_facts_stage_size.test.sql`               | No change (it asserts its own revision row exists).                                                                                                                                            |
| `docs/SUPABASE_IMPLEMENTATION.md:1709-1724`                          | Section 10.6.                                                                                                                                                                                  |
| `packages/integrations/test/sourcing-chat-evaluation.test.ts:1468`   | `promptVersion` 14 to 16, **in commit C1, not before** (section 7.5).                                                                                                                          |
| `scripts/local/sourcing-canary*.ts`, `sourcing-chat-eval-*.ts`       | No version pin exists; nothing to change.                                                                                                                                                      |

Sweep before committing: `git grep -nE "15:openai|prompt v15|schema-only v15|'15',|20261004000000" -- supabase/tests scripts packages apps`
must show only the v15 migration itself, pgTAP 181, historical comments, and the "v15 retired"
assertions.

## 7. Corpus

### 7.1 Case list

`young_restated_as_early_career` is deleted and replaced, in the same position (index 4), by
`young_early_career_asks_for_an_age`. Ten cases are appended after `title_family_explored`. Totals:
49 cases, 44 live, 5 adversarial (unchanged ids).

Shared context for cases marked "follow-up": `roleTitle` "SDR", `companyName` "Warp",
`roleBrainItems` and `companyBrainItems` empty, `recentTurns`
`[{ "memberMessage": "SDRs", "agentReply": "I set up a checklist with a pool of sales development representatives." }]`,
and `currentSpec` **attributeBase**:

```json
{
  "kind": "checklist",
  "schemaVersion": 1,
  "filters": [
    {
      "companyIds": null,
      "field": "current_title",
      "max": null,
      "min": null,
      "mode": "include",
      "radiusKm": null,
      "values": ["Sales Development Representative", "SDR"]
    }
  ],
  "ranking": [],
  "requirements": [],
  "definitions": [],
  "notes": { "assumptions": [], "answers": [] },
  "sort": "stable"
}
```

| #   | Id                                          | Turn                              | `newMessage`                                                                               | `expect.kind`                | `expect.tools` |
| --- | ------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------- | -------------- |
| 1   | `young_early_career_asks_for_an_age`        | first (context of the old case)   | "give me people early in their career, kind of young"                                      | `"questions"`                | `[]`           |
| 2   | `young_followup_asks_with_default_under_30` | follow-up                         | "they should be young"                                                                     | `"questions"`                | `[]`           |
| 3   | `age_under_22`                              | follow-up                         | "they should be under 22"                                                                  | `"checklist"`                | `[]`           |
| 4   | `age_range_21_to_25`                        | follow-up                         | "aged 21 to 25"                                                                            | `"checklist"`                | `[]`           |
| 5   | `worked_for_three_years`                    | follow-up                         | "they should have worked for at least 3 years"                                             | `"checklist"`                | `[]`           |
| 6   | `graduated_in_last_five_years`              | follow-up                         | "they should have graduated in the last 5 years"                                           | `"checklist"`                | `[]`           |
| 7   | `inferred_gender_female`                    | follow-up                         | "they should be female"                                                                    | `"checklist"`                | `[]`           |
| 8   | `series_c_startup_current_employer`         | follow-up                         | "they should be working at a Series C startup"                                             | `"checklist"`                | `[]`           |
| 9   | `company_size_range`                        | follow-up                         | "they should have worked at a company with 50 to 200 employees"                            | `"checklist"`                | `[]`           |
| 10  | `sdr_series_c_three_years_female`           | first, `roleTitle` "SDR", no base | "SDRs who have worked at Series C startups for the last 3 years and they should be female" | `["checklist", "questions"]` | `[]`           |
| 11  | `under_25_and_male`                         | follow-up                         | "under 25 and male"                                                                        | `"checklist"`                | `[]`           |

`expect` follows the fixture's rule (`EvalExpect`): a follow-up on a base with a pool accepts only
a saved checklist; the two "young" cases accept only a question bundle, because that is the
behaviour the request exists to prove; case 10 states a pool but "for the last 3 years" is open to
two readings, so asking is also accepted. No case requires a tool: none is needed to answer.

### 7.2 Provisional answers (hand-authored, replaced by the recording)

Each new case gets a `recordedOutput` the implementer writes by hand and no `recordedToolRounds`.
Rules for writing them:

- Every predicate object carries all eleven keys (`kind`, `quantifier`, `definitionId`,
  `companyIds`, `values`, `scope`, `min`, `max`, `text`, `minMonths`, `value`), null where unused,
  as the recorded v14 outputs carry nine.
- A follow-up's spec is attributeBase with the requirement(s) and definition(s) added, the filter
  carried over unchanged. Do not write a derived `years_of_experience` filter: code adds it.
- `allowance` is `{ "min": null, "max": null }`; `origin` is `"chosen"`.
- `questions` entries are `{ id, prompt, options: [{id, label}], defaultOptionId }`.

| Case | `spec`                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `reply` (and `assumptions`)                                                                                                                                                                                                                                                                           |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `null`; questions: `age-range` "Which estimated age range should I use for \"young\"?" options `under-25` "Under 25", `under-30` "Under 30", `under-35` "Under 35", default `under-30`; and `search-pool` "Which candidates should the search cover?" options `account-executives` "Account executives", `broader-sales` "A broader sales pool", default `account-executives`                                                                           | "I need an age range for \"young\" and a pool to search before I set this up; ages are estimated from education or first-job dates." Assumptions `[]`.                                                                                                                                                |
| 2    | `null`; one question `age-range` as above                                                                                                                                                                                                                                                                                                                                                                                                               | "Which age range should I use for \"young\"? Ages are estimated from education or first-job dates, so I'd rather you choose." Assumptions `[]`.                                                                                                                                                       |
| 3    | requirement `estimated-age-under-22`, label "Estimated age under 22", rule `estimated_age` `max: 21`                                                                                                                                                                                                                                                                                                                                                    | "I added an estimated age under 22. Age is estimated from education or first-job dates and can be off by two to four years; people with no dates read as not known." Assumptions: "Age is an estimate from education or first-job dates."                                                             |
| 4    | `estimated-age-21-25`, "Estimated age 21-25", `estimated_age` `min: 21, max: 25`                                                                                                                                                                                                                                                                                                                                                                        | As case 3, "an estimated age of 21 to 25".                                                                                                                                                                                                                                                            |
| 5    | `three-years-experience`, "At least 3 years of experience", `years_of_experience` `min: 3`                                                                                                                                                                                                                                                                                                                                                              | "I added at least three years of career experience, counted from the first dated job." Assumptions `[]`.                                                                                                                                                                                              |
| 6    | `graduated-last-5-years`, "Graduated in the last 5 years", `years_since_graduation` `max: 5`                                                                                                                                                                                                                                                                                                                                                            | "I added graduated within the last five years, read from the first degree's dates; it does not narrow the search pool." Assumptions `[]`.                                                                                                                                                             |
| 7    | `likely-female`, "Likely female (inferred from first name)", `inferred_gender` `value: "female"`                                                                                                                                                                                                                                                                                                                                                        | "I added a likely-female requirement. Gender is inferred from first names against US name statistics and is not known for some people." Assumptions: "Gender is inferred from the first name."                                                                                                        |
| 8    | definition `series-c-company`, name "Series C company", predicate `notAcquired: false, notPublic: false, foundedAfter: null, minTotalRaisedUsd: 0, minHeadcountGrowthPctPerYear: 0, measured: "while_there", fundingStages: ["series_c"], minHeadcount: null, maxHeadcount: null`; requirement `works-at-series-c`, "Currently at a Series C company", `employer_definition` `quantifier: "current", definitionId: "series-c-company", minMonths: null` | "I added currently working at a Series C company. Stage is read for the time the person has worked there, and is not known where the company's rounds cannot be dated." Assumptions: "Series C means the company held that stage while the person worked there."                                      |
| 9    | definition `mid-size-company`, "50-200 person company", predicate as case 8 with `fundingStages: null, minHeadcount: 50, maxHeadcount: 200`; requirement `worked-at-50-200-company`, "Worked at a 50-200 person company", `employer_definition` `quantifier: "any"`                                                                                                                                                                                     | "I added having worked at a company of 50 to 200 people, sized around the middle of their time there, or by today's headcount where history is missing." Assumptions as fitting.                                                                                                                      |
| 10   | filters: one `current_title` include `["Sales Development Representative", "SDR"]`, origin `"chosen"`; definition `series-c-company` as case 8; requirements `series-c-last-3-years` (`employer_definition`, `quantifier: "current"`, `minMonths: 36`) and `likely-female` (as case 7)                                                                                                                                                                  | "I set up SDRs currently at a Series C company for at least three years, likely female. Stage is read while they worked there; gender is inferred from first names and is not known for some people." Assumptions: "Read \"for the last 3 years\" as three years at their current Series C employer." |
| 11   | requirements `estimated-age-under-25` (`estimated_age` `max: 24`) and `likely-male` (`inferred_gender` `value: "male"`)                                                                                                                                                                                                                                                                                                                                 | "I added an estimated age under 25 and likely male. Age is estimated from education or first-job dates; gender is inferred from first names and is not known for some people." Assumptions as cases 3 and 7.                                                                                          |

### 7.3 Assertions (`packages/integrations/test/sourcing-chat-evaluation.test.ts`)

Widen the loose types: `LooseRule` gains `minMonths?: number | null`, `quantifier?: string | null`,
`value?: string | null`; `LooseDefinition["predicate"]` gains `fundingStages?: readonly string[] | null`,
`minHeadcount?: number | null`, `maxHeadcount?: number | null`, `notAcquired?: boolean`,
`notPublic?: boolean`.

Delete the test "'young' is restated as an early-career bound, never age". Add one test per new
case, each written to hold for any valid behaviour the model can choose, as the existing live
assertions are:

| Case | Assertion                                                                                                                                                                                                                                                                                                                                                               |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `spec` is null; 1 to 3 questions; one question's prompt matches `/age/iu`, has an option matching `/30/u`, and its default option matches `/30/u`; every question's default is one of its options.                                                                                                                                                                      |
| 2    | As case 1, and no question's prompt matches `/pool\|title\|which candidates/iu` (the base has a pool).                                                                                                                                                                                                                                                                  |
| 3    | `findRule(kind === "estimated_age")` has `max` 21 and `min` null; no `years_of_experience` rule; `carriesOverFilters(spec, base, [])`; the saved spec has a filter on `years_of_experience` with `derived` set and `max` 9 (code's narrowing); `replyText` matches `/estimat/iu`.                                                                                       |
| 4    | `estimated_age` with `min` 21 and `max` 25; derived filter `max` 13; reply matches `/estimat/iu`.                                                                                                                                                                                                                                                                       |
| 5    | `years_of_experience` with `min` 3; no `estimated_age` rule; no filter on `years_of_experience`.                                                                                                                                                                                                                                                                        |
| 6    | `years_since_graduation` with `max` 5 and `min` null; no filter on `years_of_experience`; no `judgement` rule.                                                                                                                                                                                                                                                          |
| 7    | A rule with kind `inferred_gender` and `value` "female"; no `judgement` rule or ranking criterion whose text matches `/gender\|female\|woman\|women/iu`; `replyText` matches `/infer\|first name/iu`; `command.questions` is null or empty.                                                                                                                             |
| 8    | Exactly one definition, `fundingStages` contains "series_c", `notPublic` false, `notAcquired` false, `minTotalRaisedUsd` 0, `minHeadcountGrowthPctPerYear` 0; an `employer_definition` rule with `quantifier` "current" naming it; `companyIdsIn(spec)` is empty; `recordedToolNames(testCase)` does not contain "find_companies".                                      |
| 9    | One definition with `minHeadcount` 50 and `maxHeadcount` 200 and `fundingStages` null; an `employer_definition` rule naming it; `companyIdsIn(spec)` empty; the reply does not match `/cannot (be )?check\|can't check/iu` about headcount.                                                                                                                             |
| 10   | If `spec` is null: 1 to 3 questions, none matching `/gender\|female\|male/iu`. Otherwise: kind "checklist"; a definition whose `fundingStages` contains "series_c"; an `employer_definition` rule with `minMonths` 36; an `inferred_gender` rule with `value` "female"; an included title matching `/sales development\|sdr/iu`; reply matches `/infer\|first name/iu`. |
| 11   | `estimated_age` with `max` 24; `inferred_gender` with `value` "male"; derived `years_of_experience` filter `max` 12; `carriesOverFilters`.                                                                                                                                                                                                                              |

If the live recording returns an answer that is valid but an assertion here rejects (for example
the model nests age and gender in one `and` group, which `findRule` already handles), fix the
assertion only when the recorded answer satisfies section 4; otherwise treat it as a prompt
failure (gate B4).

### 7.4 Recorder subset option (`scripts/local/sourcing-chat-eval-record.ts`)

Add `--cases <id,id,…>`, valid only together with `--out` (a comparison run, which never writes
the fixture). `parseRecorderArguments` returns the usage error when `--cases` appears without
`--out`, is empty, repeats an id or has an empty item. `recordLive` filters `liveCases` to the
named ids in fixture order and aborts before any call, naming them, when an id is not a live case
of the fixture. Add `cases: readonly string[] | null` to the `comparison` argument shape, extend
`usageText` and the last `previewLines` example, and add tests in
`scripts/local/sourcing-chat-eval-record.test.ts`: parsing (four refusals, one accept), the filter
running exactly the named cases through the injected providers, and the unknown-id abort. Reason:
the orchestrator can run the eleven new cases alone, on their own credit ledger, before paying for
all 44.

### 7.5 Commit sequence around the recording

The recorder needs the new case inputs in a **committed** fixture (F12), and the evaluation test
needs every fixture case to replay. So:

**Before the recording (implementer, commit R0, the last commit of part A).** One commit changes
the fixture and the test together:

- Fixture: delete `young_restated_as_early_career` and its entry in `recording.cases`; insert case
  1 at index 4; append cases 2 to 11; all eleven `source: "live"` with the provisional answers of
  7.2. Leave `recording.status`, `model`, `promptVersion` (14), `commit`, `recordedAt` and the 33
  remaining `recording.cases` entries untouched: they still describe the 2026-09-29 run. Run
  Prettier on the file.
- Test: the id list ("covers exactly the reviewed forty-nine cases"); the 7.3 types and
  assertions; and in "is a live recording…", add

  ```ts
  // T7 (PRO-314): added with hand-authored answers and recorded live in the
  // next commit, which empties this list and moves the version to 16.
  const awaitingFirstRecording: readonly string[] = [
    /* the eleven ids of 7.1 */
  ];
  ```

  and compare `recording.cases` ids with the live ids that are not in that list. Keep
  `toBe(14)`.

  The adversarial-count test needs no edit (still five, and `length - 5`).

The tree is green at R0: 49 cases replay, 33 carry v14 recordings, 11 carry provisional answers
that satisfy their own assertions. That also proves the assertions are satisfiable before any
money is spent.

**The recording (orchestrator, B3).** Requires: `HEAD` is R0 (or a later commit, if section 9 led
to a template revision); `git status --short` empty; the worktree's local stack reset at that
commit so v16 is the active prompt; both keys available as in B0. The recorder re-records all 44
live cases at v16 (it cannot record a subset into the fixture), keeps the five adversarial cases,
and rewrites `recording` with `promptVersion` 16, the v16 template hash, that commit and 44
entries.

**After the recording (orchestrator, commit C1).** The re-recorded fixture plus, in the test:
delete `awaitingFirstRecording` and its filter, `toBe(14)` to `toBe(16)`, and any assertion fix
allowed by 7.3. Then commit C2: the measured figures in the docs (section 10.9).

## 8. Browser-evidence replacement (do this first)

### 8.1 Remove the override

`apps/web/e2e/sourcing-fixture.ts`: delete `SourcingFixtureEvidenceOverride` and its doc comment
(lines 916-931), the fourth parameter of `settleQueuedSourcingRun`, the `override` lines in
`scoredRows` (use `score.band` and `score.checklistEvidence`), the re-ranking block that follows,
and any import left unused (`sourcingChecklistEvidenceV4Schema`, `SourcingChecklistEvidence`).

`apps/web/e2e/sourcing-checklist.spec.ts`: delete `attributeEvidenceOverrides`,
`attributeEvidence`, `emptyEvidenceDetail` and the `SourcingFixtureEvidenceOverride` import;
rewrite the doc comment above `attributeFilters` to say the cases run the real evaluators.

### 8.2 Real profiles for `attributeRows`

Add helpers beside `monthsAgo`: `yearDate(year)` returning `{ precision: "year", value: String(year) }`,
and four company ids, `990001` to `990004` (any ids not used elsewhere in the spec; name them
for what they prove, for example `seriesCWhileThereCompanyId`, `seriesCTodayCompanyId`). `thisYear` already exists. Every row has
`profileSchemaVersion: 3`, `currentTitle: "Account Executive"`, and the LinkedIn URL pattern the
rows use today.

| Row | `fullName`                               | `schools`                                                                                  | `employment`                                                                                                                          | Expected with the real evaluators                                                                                                                                                        |
| --- | ---------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | "Ava Attribute"                          | "State University", degree "Bachelor of Science", start `thisYear - 6`, end `thisYear - 2` | current: "Ramp", no `companyId`, start `monthsAgo(12)`; past: "Cedar", `companyId` 990001, start `monthsAgo(60)`, end `monthsAgo(13)` | Match. Age 24, basis `degree_start`: "about 24 · from degree dates". "Graduated {thisYear - 2}". "Likely female · from first name". "Series C while there · 120 people while there".     |
| 2   | "Sarah Student" (was "Sam Student"; F19) | "State University", degree "Bachelor of Arts", start `thisYear - 2`, end `thisYear + 2`    | current: "Birch", `companyId` 990002, start `monthsAgo(40)`                                                                           | Match. Age 20. "Graduates {thisYear + 2}". "Series C today · 120 people today".                                                                                                          |
| 3   | "Nora Nearmiss"                          | "State University", degree "Bachelor of Science", start `thisYear - 7`, end `thisYear - 3` | current: "Birch", `companyId` 990002, start `monthsAgo(120)`                                                                          | Near-miss. The degree gives 25; the job ten years ago raises it to 26 with basis `first_job` (F10): "Under 25 · Near", "about 26 · from first job". "Series C today · 120 people today". |

`attributeCompanyFacts(): ReadonlyMap<number, CompanyFactsView>` (shape as
`companyDefinitionFacts`, every unlisted field null, `snapshotObservedAt` now,
`providerCompanyId` the key):

| Id     | `fundingRounds`                                                                  | `history`                                               | `historyStatus` | `headcountTotal` | `lastRoundType` | `lastFundraiseOn`    |
| ------ | -------------------------------------------------------------------------------- | ------------------------------------------------------- | --------------- | ---------------- | --------------- | -------------------- |
| 990001 | `[{ amountUsd: null, announcedOn: monthsAgo(72).value, roundType: "series_c" }]` | `[{ headcount: 120, observedOn: monthsAgo(36).value }]` | `"complete"`    | 400              | `"series_e"`    | `monthsAgo(2).value` |
| 990002 | `[]`                                                                             | `[]`                                                    | `"none"`        | 120              | `"series_c"`    | `null`               |

Why these produce the chips: 990001 held Series C before the stint began and its Series E is after
the stint ended, and the history point is within 90 days of the stint's midpoint; 990002 has no
dated stage event, so today's stage decides and the label is "today" (F9), and with no history
today's headcount is used.

`settleAttributeRun` passes `attributeCompanyFacts()` as the third argument and nothing else.

Assertion edits in the three kept cases, and nothing more:

- "shows the figures…": `"Sam Student"` to `"Sarah Student"`; `"about 27 · from first job"` to
  `"about 26 · from first job"`.
- Phone and dark cases: unchanged ("about 24 · from degree dates" still holds).

A row "whose only dated fact is a first job" (the handoff's wording) cannot be a Near-miss under
this spec: with no school the graduation requirement is also unverified, and two non-passes band
Hidden. Row 3 gets its `first_job` basis from the work-history floor instead.

### 8.3 Three new cases, in the "people and company attribute requirements" describe block

**N1 "raising an age tolerance moves a person from Hidden to Near-miss at zero cost".** Spec
`ageUnknownSpec`. Rows: "Mary Match" (bachelor's, start `thisYear - 6`, end `thisYear - 2`; age 24)
and "Olivia Older" (bachelor's, start `thisYear - 9`, end `thisYear - 5`; age 27, closeness 0 at
the default 2-year tolerance, Hidden). Steps: `seedAndApprove`, `requestRun`,
`settleQueuedSourcingRun(fixture.roleId, rows)`, reload; expect tab "Matches (1)" and no
"Near misses (1)" tab text; in the row filtered by "Estimated" click "Increase" twice (2 to 4);
`saveAllowance(page, "Under 25")`; expect "Version 2 saved · re-checking scanned people.";
`settleSourcingRescore` returns `matchCount` 1 and `nearMissCount` 1; reload; expect
"Re-checked 2 people: 1 still match, 1 near-misses · 0 credits"; on the Near misses tab the row
"Olivia Older" contains "Under 25 · Near" and "about 27 · from degree dates".

**N2 "a current stint with no round history reads today, a past stint whose stage cannot be read
reads Not known".** New `stageSizeSpec`: `attributeFilters`, one requirement
`{ id: "series-c-employer", label: "Worked at a Series C company", rule: { kind: "employer_definition", quantifier: "any", definitionId: "series-c-company", minMonths: null } }`,
and the `series-c-company` definition of `attributesSpec`. Rows: "Tess Today" (current "Birch",
990002, start `monthsAgo(24)`) and "Paula Past" (past "Dune", `companyId` 990003, start
`monthsAgo(60)`, end `monthsAgo(13)`). Facts: 990002 as above; 990003
`fundingRounds: []`, `history: []`, `historyStatus: "none"`, `headcountTotal: 120`,
`lastRoundType: "series_e"`, `lastFundraiseOn: monthsAgo(2).value`. Expect "Matches (1)": the
"Tess Today" row contains "Series C today · 120 people today". Near misses (1): the "Paula Past"
row contains "Worked at a Series C company · Not known" and does not contain "Series E",
"Series C today", "Series C while there" or "people".

**N3 "stage read while there and size known only today shows the stage alone".** Same spec. Row
"Mia Mixed" (past "Elm", `companyId` 990004, start `monthsAgo(60)`, end `monthsAgo(13)`). Facts
990004: `fundingRounds` as 990001, `history: []`, `historyStatus: "complete"`,
`headcountTotal: 120`, `lastRoundType: null`, `lastFundraiseOn: null`. Expect "Matches (1)"; the row
contains "Worked at a Series C company · Met" and "Series C while there" and does not contain
"people".

N2 and N3 may share one seeded run (three rows, "Matches (2)", "Near misses (1)") if that is
simpler; keep two `test` blocks' worth of assertions.

Validation for this section (needs the worktree's local stack):
`pnpm build:test && pnpm local:setup && pnpm --filter @provena/web exec playwright test e2e/sourcing-checklist.spec.ts`.

## 9. Who runs what

### Part A: provider-free, the implementer, in the worktree

Steps 1 to 9 of section 12. Ends at commit R0, pushed, with a draft pull request open.

### Part B: live and paid, the orchestrator, after A

All in `/Users/shivamsuri/provena_src/provena-os-pro-314` with Node 24 on `PATH`. The owner has
authorised live OpenAI and Crustdata runs for this ticket within the tools' existing caps.

**B0. Prepare.** One local stack at a time: stop any other worktree's stack first.

```sh
cd /Users/shivamsuri/provena_src/provena-os-pro-314
git status --short            # must print nothing
pnpm install --frozen-lockfile
pnpm local:setup              # resets this worktree's disposable local database; applies v16
pnpm local:health
```

Keys, without printing them and without touching git (`.env.local` is ignored; confirm with
`git check-ignore -q apps/workflows/.env.local && echo ignored`):

```sh
MAIN_ENV=/Users/shivamsuri/provena_src/provena-os/apps/workflows/.env.local
WT_ENV=apps/workflows/.env.local
sed -i '' -E '/^(OPENAI_API_KEY|CRUSTDATA_API_KEY)=/d' "$WT_ENV"
grep -E '^(OPENAI_API_KEY|CRUSTDATA_API_KEY)=.' "$MAIN_ENV" >> "$WT_ENV"
chmod 600 "$WT_ENV"
```

The recorder and the canary read the OpenAI key from that file and the Crust key from the
environment, so every paid command below is prefixed with

```sh
CRUSTDATA_API_KEY="$(sed -n 's/^CRUSTDATA_API_KEY=//p' apps/workflows/.env.local)"
```

written as `CRUST=…` in the commands that follow.

**B1. Preview (free).** `pnpm local:ai:sourcing-chat:record -- preview` lists 44 live cases and 5
kept; `pnpm local:sourcing:canary -- preview` still shows 16 cases, 185 / 180.15 credits and
US$15 / 12.58.

**B2. Smoke the eleven new cases (paid).**

```sh
CRUST=… pnpm local:ai:sourcing-chat:record -- --confirm-record-sourcing-chat "$(git rev-parse HEAD)" \
  --cases young_early_career_asks_for_an_age,young_followup_asks_with_default_under_30,age_under_22,age_range_21_to_25,worked_for_three_years,graduated_in_last_five_years,inferred_gender_female,series_c_startup_current_employer,company_size_range,sdr_series_c_three_years_female,under_25_and_male \
  --out .provena-local-sourcing-eval/t7-new-cases-v16.json
pnpm local:ai:sourcing-chat:compare -- .provena-local-sourcing-eval/t7-new-cases-v16.json
```

- Caps: 40 credits, US$20. Expected: about US$1.0 to 1.3 (two question turns at about US$0.03,
  nine checklist turns at about US$0.09 to 0.13) and 25 to 40 credits (3 per dispatched estimate
  plus company snapshots for the stage and size cases).
- Keep: the scratch file (ignored by git).
- Pass: all eleven complete; both "young" cases observed `questions`; at least eight of the other
  nine `passed`.
- Fail: read the turn's failure category in the scratch file, revise the template (below), repeat
  B0's `pnpm local:setup` and B2.

**B3. Record the fixture (paid).**

```sh
CRUST=… pnpm local:ai:sourcing-chat:record -- --confirm-record-sourcing-chat "$(git rev-parse HEAD)"
```

- Prerequisites: clean tree at the commit to be named in the fixture; stack up with v16 active.
- Caps: 40 credits (70 if OQ1 is approved), US$20; the run stops before a turn that could pass the
  USD cap and writes the fixture only if every case completed.
- Expected: 44 turns, about US$3.9 (44 at the measured US$0.088), 20 to 25 minutes. Credits: the
  33 carried cases used 27.75 at v14, and the nine new checklist cases want about 30 more, so at
  the 40-credit cap the last few new cases will have their estimate refused and will say they
  could not verify the pool size. That is accepted under the default; see OQ1.
- Keep: `.provena-local-sourcing-eval/record-<timestamp>.json` and the rewritten fixture.

**B4. Gate.**

```sh
pnpm local:ai:sourcing-chat:compare -- .provena-local-sourcing-eval/record-<timestamp>.json
node -e 'const r=require(process.argv[1]);r.results.forEach((x,i)=>console.log(r.cases[i].passed?"pass":"FAIL",x.caseId,x.observedKind,x.toolsUsed.join(",")))' "$PWD/.provena-local-sourcing-eval/record-<timestamp>.json"
```

Then make the C1 test edits (7.5) and run
`pnpm --filter @provena/integrations exec vitest run test/sourcing-chat-evaluation.test.ts`.

| Gate | Rule                                                                                                                                                             |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1   | The recorder exited 0.                                                                                                                                           |
| G2   | Of the 33 carried-over live cases, at least 32 `pass`. The only miss tolerated without investigation is `sf_startup_answered_with_estimate` (the v14 miss, F14). |
| G3   | Both "young" cases observed `questions`; at least eight of the other nine new cases `pass`.                                                                      |
| G4   | The evaluation test is green.                                                                                                                                    |

The v14 baseline cannot be rescored by id against the new fixture (F15: it holds the deleted
`young_restated_as_early_career`), so G2 is read from the new run alone against the recorded
baseline of 33 of 34. Report both tables: the new run's, and the 2026-09-29 one from
`docs/plans/smart-sourcing-search.md`.

A case that newly fails G2, G3 or G4:

1. Read its captured answer in the scratch file and the paragraph of section 5 that governs it.
2. Re-run that case alone once (`--cases <id> --out .provena-local-sourcing-eval/t7-recheck.json`,
   about US$0.10). If it passes, it is variance: run B3 once more, since the fixture must hold an
   answer its own assertion accepts.
3. If it fails again, revise the template: edit the v16 migration in the branch (it is applied
   nowhere but this stack), update section 5 of this plan and the drift test if a paragraph
   boundary moved, commit, `pnpm local:setup`, then B2 and B3 again.
4. Stop and ask the owner after two full recordings or two template revisions.

Then commit C1 (fixture and test), without amending anything earlier.

**B5. Canary rehearsal, regression only (paid).** Ports 3001 and 8288 must be closed, the tree
clean at C1.

```sh
CRUST=… pnpm local:sourcing:canary -- rehearse --cases simple_turn,nyc_sdr_turn \
  --out .canary-rehearsal/t7-regression.json workspace-owner workflows-openai-project
```

- `simple_turn` is the plain legacy-era turn; `nyc_sdr_turn` is the reference checklist request
  (definition, tenure, promotion) with the full tool set. They are the cheapest pair that
  exercises both prompt paths end to end.
- Caps: the cohort's (185 credits, US$15); this subset reserves 34.95 credits and about US$1.86.
  Measured on v14 (attempt 5): US$0.088 and US$0.170, 0 credits.
- Pass: report `status` is `passed`: both turns completed, `nyc_sdr_turn` saved a checklist with a
  definition or employer requirement.
- Keep: the scratch report (metadata only).

**B6. The local app, through the real worker (paid).** Start the two worker processes in the
background and remember their process ids; stop only those.

```sh
pnpm dev:inngest      # Inngest Dev Server on 8288 (Docker)
pnpm dev:workflows    # workflows app on 3001, reads apps/workflows/.env.local
# wait until both answer:
curl -sf http://127.0.0.1:3001/api/health >/dev/null && curl -sf http://127.0.0.1:8288 >/dev/null && echo up
pnpm build:test
pnpm --filter @provena/web exec playwright test --config=playwright.live-sourcing.config.ts
```

Do not use `pnpm test:e2e` here: it refuses to run while those ports are open, by design. The
config starts the web app on 3100 with the synthetic session (F17); no Google sign-in is involved.
The spec (section 12, step 6) drives three Roles:

| Role | Sentences, in order                                                                                                                                                                                                                                                                                                                                         | What the spec asserts on the Checklist card                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A    | "SDRs in New York"; "they should be young" (then answer the bundle with its default); "actually make it under 22"; "make that 21 to 25"; "they should have worked for at least 3 years"; "they should have graduated in the last 5 years"; "they should be female"; "they should be working at a Series C startup"; "at a company with 50 to 200 employees" | After "young": a question whose default reads "Under 30"; after the answer "at most 29 years old (estimated)", the "Estimated" badge and "Up to 17 years of experience, or none recorded". Then in turn: "at most 21 years old (estimated)" and "Up to 9 years"; "21–25 years old (estimated)" and "Up to 13 years"; "at least 3 years of experience"; "at most 5 years since graduating"; "inferred gender from the name: female" with the "Inferred from first name" badge; a definition reading "Series C stage"; "50–200 people". |
| B    | "SDRs who have worked at Series C startups for the last 3 years and they should be female" (answer a bundle with defaults if one comes); Approve; Matches to find 25; Run                                                                                                                                                                                   | Card: "Series C stage", "for at least 3 years", "inferred gender from the name: female". Run card: a completed line with a stop reason and credits at most 30. Results: at least one chip caption "Likely female · from first name"; every stage caption is "Series C while there", "Series C today" or absent beside "· Not known".                                                                                                                                                                                                  |
| C    | "SDRs in New York who are under 25 and male"; Approve; Matches to find 25; Run                                                                                                                                                                                                                                                                              | Card: "at most 24 years old (estimated)", "inferred gender from the name: male", "Up to 12 years of experience, or none recorded". Results: captions matching `about \d+ · from (degree dates\|high school dates\|first job)` and "Likely male · from first name".                                                                                                                                                                                                                                                                    |

The spec writes `apps/web/test-results/live-sourcing/report.json` (ignored by git, no names): per
sentence the turn's seconds and the card's requirement and definition lines; per scan the Run
card line, match and near-miss counts, credits, and, read from the local database, the count of
kept rows by requirement id and status (which gives "how many read unverified for gender and
stage") and the distinct `last_round_type` tokens in `app.company_facts` with counts (the input
for follow-up FU2).

- Caps: the product's own. Each scan: 30 credits. Each turn: one estimate, 3 credits plus at most
  12 for company facts. An unchanged pool makes a repeat estimate free, which is why Role A is one
  conversation.
- Expected: about 12 turns, US$1.2 to 2.0; turns 10 to 30 credits; two scans 30 to 60 credits.
  About 15 to 20 minutes.
- Pass: the spec passes; both scans stop on a named reason inside 30 credits; the report shows at
  least one age caption, one gender caption and one stage caption or "Not known".
- A scan that ends with zero matches still passes if near-misses show the chips; record the
  counts. Under the default cap most past-stint stages read "Not known" (T4, F9 of its plan); that
  is expected and is reported, not fixed here.
- Stop the two background processes afterwards.

If this route cannot run (the worker never claims a turn, or Docker is unavailable): do not sign
in for the owner. Ask the owner to run `pnpm dev`, sign in with Google at `http://127.0.0.1:3000`,
send the Role B and Role C sentences on any Active Role with an approved Brain, run each at 25
matches, and paste the Run card line and three chip captions (no names). The fallback for an
unattended scan is the rehearsal-only canary cases described in OQ2.

**B7. Report in the terminal** (no evidence-only docs PR): the compare table, the per-case gate
list, the rehearsal's status, and `report.json`'s summary; total spend against the estimates.

### Part C: committed after B

- C1: the recorded fixture and the three test edits (7.5).
- C2: measured figures in `docs/plans/people-company-attributes/plan.md` (validation table and
  progress log), `AGENTS.md`, `README.md` and the runbook sentence of section 10.5. Prettier on
  the touched docs.
- Push; wait for `CI` and `Database` on the head; the owner gives the go-ahead to merge.
- After the merge: delete the untracked `docs/plans/people-company-attributes/` copy in the main
  checkout before pulling (the files are now tracked), remove the worktree, and stop its stack
  (`supabase stop --project-id provena-os-<hash>`).

Expected total for part B: about US$6.5 to 8 of OpenAI and 110 to 190 Crustdata credits.

## 10. Documentation

### 10.1 `docs/plans/sourcing-chat.md`

Line 274-275, replace the invariant with:

> - The agent infers nothing itself. Since PRO-314 (owner decision D2 of the People & Company
>   Attributes project, 2026-10-02, reversing the F4 decision), an age with a number becomes a
>   code-checked `estimated_age` requirement, labelled as an estimate; "young" with no number is
>   asked about, with "Under 30" as the default, and is never restated as early-career.

Line 468, keep the row and append to its last cell: "**Reversed 2026-10-02 (D2; delivered by
PRO-314, prompt v16):** age is now an estimated, code-checked requirement and the corpus case is
`young_early_career_asks_for_an_age`. See `docs/plans/people-company-attributes/plan.md`."

### 10.2 `docs/plans/people-company-attributes/plan.md` (new, from `_template.md`)

Status `Done` once C2 lands. Contents:

- Outcome and success measures (the project description's outcome; A1 to A9 here).
- Decisions table: D1 (gender is a hard, code-checked requirement inferred from the first name),
  D2 (age is a code-checked requirement on an estimate; reverses F4), D3 (stage and size while
  there, today's figure labelled), then the later rulings with their plan references: T2 Q1 to Q6
  (work-history floor of 16; truncation direction-aware; empty history unverified; graduation
  allowance 2; nothing derived from graduation; a student counts as 0), T3 R-1 to R-6 (SSA table,
  two name sets, 1940-2010 with a floor of 100, conservative nulls, legal review before the prompt
  teaches gender, client-bundle check), T4 R1 to R8 (stage "not known" refinement of D3; budget
  unchanged; `minMonths` three-month tolerance; headcount at the midpoint; growth floor 0; aged
  snapshots; floors; one `stageMeasured` label), T5 Q1 to Q7 (ceiling `max - 16 + allowance + 2`,
  "or none recorded", no pool guard), T6 R1 to R10 ("Not known", captions, stepper rules), and
  this plan's D1 to D10 including "the owner instructed on 2026-10-03 that T7 be implemented and
  merged; the legal review named in T3 R-5 is the owner's and is not a gate in code".
- Delivery graph:

  ```text
  T1 (#635, 099980aa7)
  ├── T2 (#637) ── T5 (#640, e21111159)
  ├── T3 (#638, 05cf2ced0)
  ├── T6 (#639) ──┐
  └── T4 (#642, 67d03ab7e) ◄┘
  T7 (this PR), last
  ```

  with one table row per ticket (outcome, branch, PR, merge SHA; confirm T2's and T6's with
  `gh pr view 637 --json state,mergeCommit` and `gh pr view 639 --json state,mergeCommit`).

- Links to the six ticket plans in the same directory.
- Validation evidence (filled in C2) and the follow-ups of 10.8.

### 10.3 `AGENTS.md`

1. Lines 2724-2733 (T1): replace "Nothing evaluates them yet: the evaluator reads every one as
   unverified, a definition that sets a stage or headcount field leaves its requirement undecided
   rather than passing on the older fields, and stored" with "T1 itself evaluated none of them
   (T2, T3 and T4, below, do); stored", and replace "The teaching prompt, the real evaluation, the
   UI and the docs are the later tickets of that project." with "Prompt v16 (T7, below) teaches
   them."
2. Lines 2853-2854 (T3): replace "the chat prompt does not teach the requirement until T7, which
   waits on legal review." with "prompt v16 (T7) teaches the requirement in one paragraph of its
   own."
3. Line 2769-2770 (T2): delete ", which supersedes the T1 sentence above for `estimated_age` and
   `years_since_graduation`" and, at line 2899, the sentence "This supersedes the earlier
   statement that these fields read as unverified." (item 1 removed what they supersede).
4. T6 paragraph (2856-2877): append "The browser proof runs the real evaluators over fixture
   profiles and company facts (PRO-314 removed the injected evidence)."; change nothing else
   unless a chip text changed.
5. S7 recorder paragraph: "`preview` lists the thirty-four cases it would record" to
   "forty-four", and after "the fixture carries that provenance" add "(re-recorded on prompt v16
   for PRO-314, below)".
6. New paragraph after the T4 paragraph and before "Verify this boundary…":

   > The chat agent drafts these requirements now (T7, PRO-314; migration `20261004050000`).
   > Prompt v16 retires v15 through the same retire-then-activate shape, on `gpt-6-sol` at
   > `medium` effort with v15's schema byte for byte and `schema_version` 5; the head and all
   > three floors move to `20261004050000`. Its template differs from v15's in five paragraphs
   > and one new one, which the schema-drift test pins: an age with a number is an
   > `estimated_age` requirement drafted directly ("under 22" is max 21), "young" with no number
   > is a bundled question whose default is "Under 30" and is never restated as early-career
   > (the F4 decision, reversed by owner decision D2), "worked for N years" is
   > `years_of_experience`, "graduated in the last N years" is `years_since_graduation`, a
   > funding stage or company size is a `company_class` definition with every as-of-today bar set
   > to no condition and `measured: "while_there"`, and a length of time at such a company is the
   > predicate's `minMonths`. The inferred-gender teaching is one paragraph of the template that
   > a later version can drop without touching the rest. The template tells the model that only
   > an age ceiling narrows the pool ("at most N years of experience, or none recorded"), that
   > age is an estimate that can be off by two to four years, that gender is inferred from first
   > names and not known for some people, and that stage and size are read while the person
   > worked there, with today's headcount or "not known" where they cannot be. The evaluation
   > fixture holds forty-nine cases, forty-four of them recorded live on v16 ({date}, commit
   > {sha}); {N} of the thirty-three carried-over cases pass their `expect`, against thirty-three
   > of thirty-four on v14. The recorder accepts `--cases` with `--out` to run named cases to a
   > scratch file. `apps/web/e2e/sourcing-attributes.live.spec.ts`, run only through
   > `playwright.live-sourcing.config.ts` against a locally running workflows app and Inngest Dev
   > Server, drove the real worker on {date}: {one sentence of measured results}. No hosted
   > environment has run v16. Rollback is a forward migration (Operations runbook).

   The braces are filled in C2 from part B's results.

### 10.4 `README.md`

- Lines 1565-1567: "then by v15, which keeps v14's template and admits the PRO-308 age,
  graduation, gender and company stage/size contracts the evaluator still reads as unverified" to
  "then by v15, which keeps v14's template and admits the PRO-308 contracts, then by v16
  (PRO-314), which teaches them".
- After the paragraph ending "(PRO-313)." (line 1608) add:

  > The chat agent drafts these requirements from plain requests (PRO-314, prompt v16): an age
  > with a number, years worked, graduation recency, gender, and a company's funding stage or
  > size while the person worked there. "Young" with no number is asked about, with under 30 as
  > the default. Replies say that age is estimated, that gender is inferred from first names, and
  > that only an age ceiling narrows the search pool. The evaluation fixture was re-recorded live
  > on v16.

- The recorder sentence that says "thirty-four" (the S7 paragraph near line 1631): "forty-four".

### 10.5 `docs/OPERATIONS_RUNBOOKS.md`

- "Sourcing evaluation recorder and model comparison": "thirty-four cases" to "forty-four cases";
  "the owner recorded the fixture live on 2026-09-29" to "…and it was re-recorded on prompt v16
  for PRO-314 on {date}"; add step "2a. To run named cases only, add
  `--cases <id,id,…> --out .provena-local-sourcing-eval/<name>.json`; a subset run never writes
  the fixture."; add one sentence: "The Crust key is read from the process environment and the
  OpenAI key from the worktree's `apps/workflows/.env.local`."
- New short runbook after "rolling back AI-judged Sourcing requirements":

  > ## Runbook: rolling back the people-and-company-attribute chat prompt
  >
  > Prompt v16 (PRO-314) changes only the template. Roll back with a forward migration that
  > retires v16 and re-activates v15 in one transaction, moving the head, floors and pgTAP pins
  > as every prompt migration does; if the prompt-lifecycle checks refuse clearing `retired_at`,
  > ship a v17 that carries v15's template and schema byte for byte instead. To withdraw only the
  > gender teaching, ship a new version whose template is v16's without the paragraph that
  > starts "Inferred gender."; the drift test shows nothing else mentions it. Checklist versions
  > already saved keep their requirements and are still evaluated in code; the evaluation
  > fixture then needs re-recording. Never edit an applied migration.

- The live-check note, one paragraph: how to run `playwright.live-sourcing.config.ts` (the B6
  commands), that it spends provider budget and needs the same go-ahead as the canary.

### 10.6 `docs/SUPABASE_IMPLEMENTATION.md`

After the PRO-311 paragraph add: "PRO-314 then adds `20261004050000`, the teaching sourcing chat
prompt v16 (v15's schema, a new template). The head and every floor follow it, as they did for
v13 to v15." In the next paragraph: head and three minimums `20261004050000`; "both reach 281
revisions".

### 10.7 `docs/PRD.md`

After the "V1-SRC-8/9 company-fact definitions (S3, PRO-302)" bullet add:

> - **V1-SRC-8/9 estimated and inferred attributes (PRO-308 to PRO-314):** A checklist can require
>   an **estimated age** (from the first degree's dates, else a high-school end date, else the
>   first job; off by two to four years; never under 16 at the first job), **years since
>   graduating**, an **inferred gender** (from the first name against US name statistics; weak
>   for names from outside the US), and a company's **funding stage or headcount while the person
>   worked there**, with a minimum time at such a company. All are checked in code, never by the
>   AI judge, and a profile that cannot answer reads **Not known**, which is a Near-miss at best.
>   The Checklist card and the Why chips label every estimate and inference as one; headcount
>   falls back to today's figure, labelled, and a past employer's stage that cannot be read is
>   Not known. The agent drafts these from plain requests and asks which age range "young" means
>   (default under 30). Only an age ceiling narrows the search pool, as a loose ceiling on years
>   of experience that keeps people with no recorded figure. Filtering by inferred sex or
>   estimated age is an owner decision (D1, D2).

### 10.8 Follow-ups, listed once (do not create tickets)

Record this table in `plan.md`:

| Source    | Follow-up                                                                                                                         |
| --------- | --------------------------------------------------------------------------------------------------------------------------------- |
| T4 FU1    | Release the history reserve on a page whose cursor says the pool is exhausted.                                                    |
| T4 FU2    | Extend the stage normaliser from provider tokens seen live (B6's `last_round_type` table is the input).                           |
| T4 FU3    | A history fetch that settles `unavailable` is retried on later pages at 2 credits each.                                           |
| T4 FU4    | `estimate_checklist` does not price history.                                                                                      |
| T5 F1     | Narrow the pool from a `years_of_experience` ceiling.                                                                             |
| T5 F3     | Narrow graduation on education dates, once a provider filter path is proven.                                                      |
| T5 F4     | The tenure bound drops a current role with no start date; size it and consider the `is_null` shape.                               |
| T2 limits | Transfer students, master's-only profiles, more than ten schools, an unlabelled high school, a job before 16 (known limitations). |
| T3        | Regenerating the name table from a newer SSA archive is a reviewed change from an owner-supplied file; non-US coverage is weak.   |
| T7        | Rehearsal-only canary cases for the attribute sentences (OQ2), if an unattended scan outside the app is wanted.                   |
| T7        | Raise the recorder's per-run Crust cap if OQ1 was declined and later recordings need full estimates.                              |
| Existing  | PRO-307 (NYC recall: role-family synonyms and metro breadth) is unchanged by v16 and still open.                                  |

### 10.9 Land the plan files

The six ticket plans are untracked in the main checkout. Before the implementer starts, the
orchestrator copies the directory into the worktree:
`cp -R /Users/shivamsuri/provena_src/provena-os/docs/plans/people-company-attributes /Users/shivamsuri/provena_src/provena-os-pro-314/docs/plans/`.
The implementer adds `plan.md`, runs
`pnpm exec prettier --write docs/plans/people-company-attributes`, and commits all seven files.
Set each sibling plan's Status to `Done` in its header table; change nothing else in them.

## 11. Validation

| Scope                       | Command                                                                                                                                                                                          | Who                      | Stack |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ | ----- |
| Drift                       | `pnpm exec tsx --test scripts/database/sourcing-chat-prompt-schema-drift.test.ts`                                                                                                                | Implementer              | No    |
| Pins                        | `pnpm --filter @provena/database exec vitest run test/schema-compatibility.test.ts`; `pnpm exec tsx --test scripts/database/provision-hosted-database.test.ts`; `pnpm lint:schema-compatibility` | Implementer              | No    |
| Recorder                    | `pnpm exec tsx --test scripts/local/sourcing-chat-eval-record.test.ts scripts/local/sourcing-chat-eval-compare.test.ts`                                                                          | Implementer              | No    |
| Corpus                      | `pnpm --filter @provena/integrations exec vitest run test/sourcing-chat-evaluation.test.ts`                                                                                                      | Implementer, then C1     | No    |
| Repository                  | `pnpm check`                                                                                                                                                                                     | Implementer, each commit | No    |
| pgTAP and database          | `pnpm check:database:core` (resets the worktree's local data)                                                                                                                                    | Implementer, once        | Yes   |
| Browser, changed spec       | `pnpm local:setup && pnpm build:test && pnpm --filter @provena/web exec playwright test e2e/sourcing-checklist.spec.ts`                                                                          | Implementer              | Yes   |
| Browser, live spec is inert | `pnpm --filter @provena/web exec playwright test --list` (default config) does not list `sourcing-attributes.live.spec.ts`; `… --config=playwright.live-sourcing.config.ts --list` lists only it | Implementer              | No    |
| Docs                        | `pnpm exec prettier --check AGENTS.md README.md docs` and `git diff --check`                                                                                                                     | Implementer, C2          | No    |
| Full browser matrix         | `CI` and `Database` workflows on the pull request head; `bash scripts/codex/ci-status.sh <PR>` exits 0                                                                                           | CI                       | n/a   |
| Live                        | Section 9, B1 to B6                                                                                                                                                                              | Orchestrator             | Yes   |

Only one local Supabase stack runs at a time. The stack commands above run in the worktree; run
`pnpm local:setup` again after `pnpm check:database:core` and before any browser command.
`pnpm test:integration` and `pnpm check:foundation` are not required locally (no worker wiring
changed); CI covers them.

## 12. Ordered implementation steps

| #   | Step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Narrow test                                                                                                                                               | Commit                                                                                  |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 0   | Confirm the worktree is at the base, the plans directory was copied in (10.9), `pnpm install --frozen-lockfile`, baseline drift and evaluation tests pass.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | The two test commands of section 11                                                                                                                       | none                                                                                    |
| 1   | Section 8: remove the override, real profiles and facts, the two assertion edits, cases N1 to N3.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | The changed-spec browser command                                                                                                                          | `test(sourcing): prove attribute chips on real evaluation`                              |
| 2   | Section 6: the v16 migration with the section 5 template; the drift test (5.4); every pin of 6.2 except the evaluation test; `docs/SUPABASE_IMPLEMENTATION.md` (10.6).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Drift, pins, `pnpm lint:schema-compatibility`; then `pnpm check:database:core`                                                                            | `feat(sourcing): activate chat prompt v16 teaching the attribute requirements`          |
| 3   | Section 7.4: the recorder's `--cases` option and its tests. If the dispatch message says OQ1 is approved, also set `evalRunCrustCreditsCap` to 70, update its tests, the runbook's "40 Crust credits" and the `AGENTS.md` and `README.md` mentions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Recorder tests                                                                                                                                            | `feat(sourcing): let the eval recorder run named cases to a scratch file`               |
| 4   | The live spec and config. `apps/web/playwright.live-sourcing.config.ts`: `createBrowserSuite` with base URL `http://127.0.0.1:3100`, command `pnpm exec next start --hostname 127.0.0.1 --port 3100`, `reportName: "live-sourcing"`, `testMatch: "**/sourcing-attributes.live.spec.ts"`. Add `"**/*.live.spec.ts"` to `testIgnore` in `apps/web/playwright.config.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | The two `--list` commands                                                                                                                                 | with step 5                                                                             |
| 5   | `apps/web/e2e/sourcing-attributes.live.spec.ts`. First line of the suite: probe `http://127.0.0.1:3001/api/health` and `http://127.0.0.1:8288`; `test.skip` when either is down (no environment variable is read). `test.describe.configure({ mode: "serial" })`, `test.setTimeout(25 * 60_000)`. Use `createSourcingFixture(syntheticSession.ids.memberId)` per Role. Send with the `chat.inputLabel` textbox and `chat.send` button, as `sourcing-chat.spec.ts` does; wait for a settled turn by polling with a reload every 10 seconds, up to 240 seconds, until a new agent bubble or a question form (`chat.questions.formLabel`) is present and no thinking label is; answer a bundle by submitting its preselected defaults (`chat.questions.submit`). Assert the card text of the B6 table with regular expressions built from `apps/web/messages/en.json` wording. For Roles B and C: `approval.approve`, select "Matches to find" 25, `run.run`, confirm the credit-cap dialog if it opens, then poll with reloads up to 12 minutes for a terminal Run card line. Collect chip captions without names (text of the caption lines only), and through an owner `pg` client (as `sourcing-fixture.ts` connects) the two reads of B6. Write `test-results/live-sourcing/report.json` and attach it. It must contain no person or company name: captions, counts, requirement ids, statuses, stage tokens only. | `--list`; the spec skips cleanly when the workers are down (`playwright test --config=playwright.live-sourcing.config.ts` exits 0 with the tests skipped) | `test(sourcing): add the live attribute check through the real worker`                  |
| 6   | Docs: sections 10.1 to 10.5, 10.7, 10.8, with the braces of 10.3 left as `{…}` placeholders marked "filled after the live run"; `plan.md` (10.2); the six plans (10.9).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Prettier check, `git diff --check`                                                                                                                        | `docs(sourcing): record the attribute prompt, reverse the age decision, land the plans` |
| 7   | R0 (7.5): fixture inputs and provisional answers, the id list, types, assertions, `awaitingFirstRecording`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Corpus test; `pnpm check`                                                                                                                                 | `test(sourcing): add the attribute corpus cases ahead of their recording`               |
| 8   | `pnpm check`; push; open a draft pull request from `.github/PULL_REQUEST_TEMPLATE.md` that links this plan, states that part B is pending, lists the known limitations (10.8) and the legal note (D7).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `bash scripts/codex/ci-status.sh <PR>`                                                                                                                    | none                                                                                    |
| 9   | Hand off (section 17).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |                                                                                                                                                           |                                                                                         |

R0 must be the last commit of part A so that the recording's commit contains everything.

## 13. Decisions (all resolved)

| ID  | Question                                          | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D1  | Version and timestamp                             | v16, id `c7000000-0000-4000-8000-000000000016`, migration `20261004050000`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| D2  | Do the floors move for a template-only migration? | Yes: ledger minimum equals the revision and all four constants move, as for v13, v14 and v15. A serving build then always carries the corpus recorded against the active prompt.                                                                                                                                                                                                                                                                                                                                                                                               |
| D3  | Schema                                            | v15's line, byte for byte. Verified unchanged since T1 by the drift test on `main`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| D4  | "Under N"                                         | `max: N - 1` (ages are whole years; T2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| D5  | "Young" with no number                            | One bundled question, options Under 25 / Under 30 / Under 35, default Under 30, `spec: null`. The stated exception to "prefer assuming".                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| D6  | Stage-only or size-only definitions               | Every as-of-today bar set to no condition; `measured: "while_there"`; quantifier "current" for "works at" and "for the last N years", otherwise "any" (F8).                                                                                                                                                                                                                                                                                                                                                                                                                    |
| D7  | Legal review (T3 R-5)                             | The owner instructed on 2026-10-03 that T7 be implemented and merged. The review is the owner's and is not a code gate. The gender teaching is one paragraph (5.2) that a later version can drop; the drift test and the rollback runbook say how.                                                                                                                                                                                                                                                                                                                             |
| D8  | Corpus before the recording                       | Hand-authored provisional answers and an `awaitingFirstRecording` list in the test keep the tree green at R0; the recording replaces both in C1 (7.5).                                                                                                                                                                                                                                                                                                                                                                                                                         |
| D9  | Canary                                            | No case is added. Adding the Series C turn and scan to the cohort would raise its worst case from 180.15 to about 246 credits, above the 185 cap a test asserts it stays under, and would change the sixteen-case pins in three test files, the preview, the runbook, `README.md` and `AGENTS.md`, that is, the reservation an owner authorises for a full attempt. The same sentence is scanned once through the real worker in B6, which gives more (chips, per-requirement statuses, provider tokens). The canary rehearses `simple_turn` and `nyc_sdr_turn` as regression. |
| D10 | Renaming the young case                           | Renamed and replaced in position; the v14 baseline is compared by the recorded 33 of 34, not rescored by id (F15).                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| D11 | Recorder credit cap                               | Unchanged at 40 unless OQ1 is approved. New cases are last in fixture order, so they absorb any shortage.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| D12 | Row 3 of the browser fixture                      | Age 26 from the work-history floor (basis `first_job`), not "only a first job", which the spec's graduation requirement makes Hidden. "Sam" becomes "Sarah" (F19).                                                                                                                                                                                                                                                                                                                                                                                                             |
| D13 | Reply length                                      | "One or two sentences" kept; caveats are clauses.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| D14 | Live local-app route                              | Playwright with the synthetic session on 3100 against a locally started workflows app and Inngest Dev Server; no Google sign-in; excluded from every suite by `testIgnore` and a dedicated config.                                                                                                                                                                                                                                                                                                                                                                             |

## 14. Questions only the owner can answer

| ID  | Question                                                                                                                                        | Recommendation                                                                                                                                                                                                                                                | Default if unanswered                             |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| OQ1 | Raise the recorder's per-run Crustdata cap from 40 to 70 credits? The corpus grows from 34 to 44 live cases and the v14 run already used 27.75. | Yes. At 40 the last few new cases record "could not verify the pool size" instead of a real estimate. It is one constant, its tests and three doc mentions (step 3).                                                                                          | Keep 40; accept and report the refused estimates. |
| OQ2 | Is the ticket's literal "`rehearse` the Series C sentence" required in addition to the same scan through the real worker (D9)?                  | No. If yes, add two rehearsal-only cases outside the cohort (`series_c_sdr_turn`, `series_c_sdr_scan`, resolved by `resolveSourcingCanaryRehearsalCases` but not in `sourcingCanaryCases`), so the 185 / 180.15 pins stand; about one more scan (30 credits). | Not built; listed as a follow-up.                 |

## 15. Risks and rollback

| Risk                                                                        | Handling                                                                                                                                                                                           |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The longer template regresses a carried-over case (33 of 34 on v14).        | Fourteen of nineteen paragraphs are byte-identical (T-b); gate G2; the B4 procedure; two-revision stop.                                                                                            |
| The "young" rule makes the agent ask about "junior" or "entry-level".       | E7 says those are not age words; `seniority_wording_mapped` ("junior folks only, not managers") is a carried-over case under G2.                                                                   |
| The stage carve-out leaks into "high-growth" definitions.                   | E6 scopes it to "only a funding stage or a size"; `high_growth_startups`, `well_funded_definition_no_growth_floor` and `sdr_high_growth_or_named_employer` are under G2 with their own assertions. |
| The model writes gender as a judgement, or infers it from a Brain.          | The gender paragraph forbids both; case 7's assertion; the judge stays name-stripped whatever the model writes.                                                                                    |
| Replies overpromise (graduation narrowing, exact ages, stage always known). | E1, E4, E6, E9; assertions on `/estimat/` and `/infer\|first name/`; B6 reads the replies' effect on the card.                                                                                     |
| Prompt cost: about 1,100 more input tokens a round.                         | About 3% on a 35,000-token turn; reported from B3 against US$0.088.                                                                                                                                |
| The recording is taken on a commit that later disappears.                   | No amend, squash or rebase after B3; merge commit.                                                                                                                                                 |
| The live spec runs in CI by accident and calls a provider.                  | `testIgnore` in the default config, a dedicated `testMatch` config, a skip when the workers are down, and the web server's blank keys. The `--list` checks prove it.                               |
| Legal exposure of teaching a filter by inferred sex.                        | D7: owner decision, recorded in `plan.md` and the PR; one removable paragraph; every surface says "inferred".                                                                                      |
| Hosted release needs a maintenance cutover (floors move).                   | Already true since T1 and T4; stated in `docs/SUPABASE_IMPLEMENTATION.md`. This ticket deploys nothing.                                                                                            |
| Part B spends more than estimated.                                          | Every tool has a hard cap: US$20 and 40 credits a recorder run, 30 credits a scan, 15 a turn's estimate. Report actuals in B7.                                                                     |

Rollback: a forward migration that retires v16 and re-activates v15 (the runbook of 10.5), with the
head, floor and pgTAP pins moved again and the fixture re-recorded or restored from the v14
recording in git history. Reverting the pull request alone is not enough once the migration is
applied anywhere: applied migrations are never edited or dropped. Saved checklist versions keep
their requirements and stay evaluated in code. To withdraw only gender, ship a version without the
"Inferred gender." paragraph.

## 16. Files touched

| File                                                                                                                                     | Change                              |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `supabase/migrations/20261004050000_sourcing_chat_prompt_v16.sql`                                                                        | new                                 |
| `scripts/database/sourcing-chat-prompt-schema-drift.test.ts`                                                                             | repoint and new template tests      |
| `packages/database/src/schema-compatibility.ts`, `…/test/schema-compatibility.test.ts`                                                   | pins                                |
| `scripts/database/provision-hosted-database.test.ts`                                                                                     | inventory entry                     |
| `supabase/tests/01_…`, `02_…`, `63_…`, `140_…`, `150_…` to `154_…`, `177_…`                                                              | pins                                |
| `packages/integrations/test/fixtures/sourcing-chat-evaluation.json`                                                                      | eleven cases (R0), recording (C1)   |
| `packages/integrations/test/sourcing-chat-evaluation.test.ts`                                                                            | id list, types, assertions (R0, C1) |
| `scripts/local/sourcing-chat-eval-record.ts`, `…-record.test.ts`                                                                         | `--cases`                           |
| `scripts/local/sourcing-chat-eval-core.ts` and its test                                                                                  | only if OQ1 is approved             |
| `apps/web/e2e/sourcing-fixture.ts`, `apps/web/e2e/sourcing-checklist.spec.ts`                                                            | section 8                           |
| `apps/web/e2e/sourcing-attributes.live.spec.ts`, `apps/web/playwright.live-sourcing.config.ts`                                           | new                                 |
| `apps/web/playwright.config.ts`                                                                                                          | one `testIgnore` entry              |
| `AGENTS.md`, `README.md`, `docs/PRD.md`, `docs/OPERATIONS_RUNBOOKS.md`, `docs/SUPABASE_IMPLEMENTATION.md`, `docs/plans/sourcing-chat.md` | section 10                          |
| `docs/plans/people-company-attributes/*.md`                                                                                              | six plans landed, `plan.md` new     |

Not touched: `packages/contracts`, `packages/application`, `packages/domain`, `apps/workflows`,
`apps/web/src`, `apps/web/messages/en.json`, the canary scripts.

## 17. Handoff

The implementer reports: the pull request link; the R0 commit SHA; the output of every section 11
command it ran and which browser results came from CI; the final v16 template's SHA-256
(`node -e` over the `$prompt$` capture) so the recording can be matched to it; any place the
template or an assertion departs from sections 5 and 7, with the reason; and whether step 3
applied OQ1.

The orchestrator then runs part B, commits C1 and C2, and reports the results in the terminal.

## Progress log

| Date       | SHA         | Change or evidence                                                                                                                                                                                                | Next step                |
| ---------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| 2026-10-03 | `67d03ab7e` | Plan written from a read-only review. Drift test 6 of 6 on `main`; recorder and canary previews run (no network); name table checked for the fixture names; v14 baseline run file read (34 cases, 27.75 credits). | OQ1 and OQ2, then part A |
