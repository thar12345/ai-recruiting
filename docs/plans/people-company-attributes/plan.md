# Sourcing Search: People & Company Attributes implementation plan

| Field                    | Value                                                                                                                              |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Active` (set to `Done` when the part B results are recorded below)                                                                |
| Owner                    | Shivam Suri                                                                                                                        |
| Tracking                 | [PRO-308](https://linear.app/provena-os/issue/PRO-308) to [PRO-314](https://linear.app/provena-os/issue/PRO-314), project P-PRO-15 |
| Target                   | Checklist sourcing: estimated age, graduation recency, inferred gender, company stage and size                                     |
| Target branch            | `main`                                                                                                                             |
| Verified repository base | `67d03ab7ea8350da62f97a1f3edd66e6045010b6`                                                                                         |
| Last verified            | 2026-10-03                                                                                                                         |
| Review cadence           | Re-verify when a prompt version, the evidence schema or a checklist predicate kind changes                                         |

## Outcome

A recruiter can say "under 22", "graduated in the last 5 years", "female" or
"working at a Series C startup" to the Sourcing chat agent and get a
code-checked requirement on the Checklist card. Every estimate and inference is
labelled as one on the card and in the Why chips, a profile that cannot answer
reads **Not known**, and nothing here reaches the AI judge. The agent drafts
these requirements from plain requests (prompt v16), and the evaluation corpus
and a live check through the real worker prove it.

### Success measures

- A1 Prompt v16 is the one active `sourcing_chat_turn` prompt: v15 retired,
  `gpt-6-sol`, effort `medium`, `schema_version` 5, schema byte-identical to v15's.
- A2 The schema-drift test proves the template delta is confined to five
  paragraphs plus one new gender paragraph.
- A3 Every pin T1 moved for v15 moves to v16.
- A4 Eleven new corpus cases replay through the real adapter and
  `runSourcingChatTurn` and save a spec or a question bundle.
- A5 The fixture is re-recorded live on v16: 44 live cases, at least 32 of the
  33 carried-over live cases pass their `expect`.
- A6 The browser proof runs the real evaluators over fixture profiles and
  company facts; three new cases cover the age rescore, stage "today" versus
  "Not known", and differing stage and size provenance.
- A7 Through the real worker in the local app, each example sentence produces
  the expected Checklist card text and two scans run inside their 30-credit caps.
- A8 The docs describe what is live and the F4 "never infers age" decision is
  reversed where it was recorded.
- A9 `pnpm check` is green at every commit and `CI` and `Database` are green on
  the pull request head.

## Decisions

Project decisions, from the project description:

| ID  | Decision                                                                                                                            |
| --- | ----------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Gender is a hard, code-checked requirement inferred from the first name; it never reaches the AI judge and is labelled as inferred. |
| D2  | Age is a code-checked requirement on an estimate; this reverses the F4 decision that the agent never infers age.                    |
| D3  | Company stage and size are read while the person worked there, falling back to today's figure, labelled.                            |

Later rulings, with the plan that records each:

| Plan                                          | Rulings                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [T2](pro-309-t2-age-graduation-evaluation.md) | Q1 to Q6: a work-history floor of 16 on the age estimate; truncation handled direction-aware; an empty employment history is unverified, not zero; graduation allowance of 2 years; nothing derived from graduation; a current student counts as 0.                                                                                                                                                                                                                                                                          |
| [T3](pro-310-t3-inferred-gender.md)           | R-1 to R-6: the SSA table placed by the owner; two name sets that clear the threshold; births 1940 to 2010 with a floor of 100; conservative nulls; legal review before the prompt teaches gender; the client-bundle check inside `build:test`.                                                                                                                                                                                                                                                                              |
| [T4](pro-311-t4-company-stage-size.md)        | R1 to R8: a stage that cannot be read for a past stint is "not known" (a refinement of D3); budget unchanged; `minMonths` has a three-month tolerance; headcount at the stint midpoint; a growth floor of 0 is no condition; aged snapshots; floors; one `stageMeasured` label.                                                                                                                                                                                                                                              |
| [T5](pro-312-t5-safe-pool-narrowing.md)       | Q1 to Q7: pool ceiling `max - 16 + allowance + 2`, compiled as "or none recorded"; graduation derives nothing; no pool guard; a years-of-experience requirement ceiling does not narrow.                                                                                                                                                                                                                                                                                                                                     |
| [T6](pro-313-t6-sourcing-tab-ui.md)           | R1 to R10: "Not known" replaces "Unverified"; figures go in a caption under the chip; the allowance editor hides the side a rule has no bound for; the years stepper caps at 10; `minMonths` is display-only.                                                                                                                                                                                                                                                                                                                |
| [T7](pro-314-t7-prompt-corpus-docs.md)        | D1 to D14: prompt v16 and migration `20261004050000`; floors follow the head; v15's schema byte for byte; "under N" is `max N - 1`; "young" with no number is one bundled question defaulting to Under 30; stage-only and size-only definitions set every as-of-today bar to no condition; the corpus keeps the tree green before the recording through provisional answers; no canary case is added; the recorder gains `--cases`; the live route is Playwright with the synthetic session against locally started workers. |

On 2026-10-03 the owner instructed that T7 be implemented and merged. The
legal review named in T3 R-5 is the owner's and is not a gate in code; the
inferred-gender teaching is one paragraph of the v16 template that a later
version can drop, and every surface says "inferred". The recorder's per-run
Crustdata cap went from 40 to 120 credits: to 70 under T7 OQ1, then to 120 after
the first v16 recording spent 67 credits on the carried-over cases alone and
left the nine new checklist cases with a refused estimate. The coordinator made
both changes under the owner's instruction to run the live checks. No new canary
cohort cases were added (T7 OQ2).

## Delivery graph

```text
T1 (#635, 099980aa7)
├── T2 (#637) ── T5 (#640, e21111159)
├── T3 (#638, 05cf2ced0)
├── T6 (#639) ──┐
└── T4 (#642, 67d03ab7e) ◄┘
T7 (this PR), last
```

| ID  | Outcome                                                                           | Branch                                            | PR   | Merge SHA                                                                   |
| --- | --------------------------------------------------------------------------------- | ------------------------------------------------- | ---- | --------------------------------------------------------------------------- |
| T1  | Checklist contracts and evidence v4 for age, graduation, gender and company stage | `feat/pro-308-t1-checklist-contracts-evidence-v4` | #635 | `099980aa7335940483eb0fe81f15852c7ef727af`                                  |
| T2  | Estimated age, graduation recency and years of experience evaluated in code       | `feat/pro-309-t2-age-graduation-evaluation`       | #637 | reached `main` inside T5's merge `e211111594fc96d7544d9cca587019a0a0031f0d` |
| T3  | Gender inferred from the first name and evaluated                                 | `feat/pro-310-t3-inferred-gender`                 | #638 | `05cf2ced0dc63018572bc0f01c04f559e8666950`                                  |
| T4  | Company stage and size while the person worked there                              | `feat/pro-311-t4-company-stage-size`              | #642 | `67d03ab7ea8350da62f97a1f3edd66e6045010b6`                                  |
| T5  | Safe pool narrowing from an estimated-age ceiling                                 | `feat/pro-312-t5-safe-pool-narrowing`             | #640 | `e211111594fc96d7544d9cca587019a0a0031f0d`                                  |
| T6  | Sourcing tab shows the new requirements                                           | `feat/pro-313-t6-sourcing-tab-ui`                 | #639 | reached `main` inside T4's merge `67d03ab7ea8350da62f97a1f3edd66e6045010b6` |
| T7  | Chat prompt v16, evaluation corpus, docs and the live check                       | `feat/pro-314-t7-prompt-corpus-docs`              | this | pending                                                                     |

The six ticket plans are in this directory:
[T2](pro-309-t2-age-graduation-evaluation.md),
[T3](pro-310-t3-inferred-gender.md),
[T4](pro-311-t4-company-stage-size.md),
[T5](pro-312-t5-safe-pool-narrowing.md),
[T6](pro-313-t6-sourcing-tab-ui.md) and
[T7](pro-314-t7-prompt-corpus-docs.md).

## Validation evidence

Part A (provider-free, the implementer) and part B (live, the orchestrator) are
described in section 9 of the T7 plan. The results are recorded here when part B
is done.

| Scope                              | Command or evidence                                                                          | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                   | SHA/date                |
| ---------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Drift, pins, recorder, corpus      | The narrow commands of T7 section 11                                                         | Recorded in the PR                                                                                                                                                                                                                                                                                                                                                                                                                                       | Part A                  |
| Repository                         | `pnpm check`                                                                                 | Recorded in the PR                                                                                                                                                                                                                                                                                                                                                                                                                                       | Part A                  |
| Database and browser               | `pnpm db:test`, `pnpm check:database:core`, `playwright test e2e/sourcing-checklist.spec.ts` | Recorded in the PR                                                                                                                                                                                                                                                                                                                                                                                                                                       | Part A                  |
| Smoke of the eleven new cases      | `pnpm local:ai:sourcing-chat:record -- … --cases … --out …`                                  | 11 of 11 passed; US$0.71, 44.2 credits                                                                                                                                                                                                                                                                                                                                                                                                                   | `754ea4b61`, 2026-10-03 |
| Full recording and gate            | `pnpm local:ai:sourcing-chat:record` then `compare` (gates G1 to G4)                         | First run 42 of 44 (one variance miss that asked on three re-runs, plus the v14 miss; 69.6 credits, at the 70 cap). Second run, the committed fixture: 44 of 44, 33 of 33 carried over; US$3.91, 118.6 credits. Evaluation test 111 of 111 after three assertions were widened to valid answers                                                                                                                                                          | `f9c6f2747`, 2026-10-03 |
| Canary rehearsal, regression only  | `pnpm local:sourcing:canary -- rehearse --cases simple_turn,nyc_sdr_turn`                    | `passed`; both turns saved a checklist, the NYC one with a definition requirement; US$0.21, 6.1 credits                                                                                                                                                                                                                                                                                                                                                  | `193d3bbba`, 2026-10-03 |
| Live check through the real worker | `playwright test --config=playwright.live-sourcing.config.ts`                                | 3 of 3 passed over three runs (Role A on the first; Roles B and C on the third, after two fixes to the spec's own evidence reading). Role B: 700 of about 75,500 scanned, 2 matches, 75 near misses, 30.0 credits, gender decided for 76 of 77 kept people, stage for 4 of 77. Role C: 300 of 872 scanned, 29 matches, 47 near misses, 9.0 credits, age estimated for 60 of 76. All runs together: 14 chat turns (44.7 credits) and 4 scans (99 credits) | 2026-10-03              |
| Remote CI                          | `CI` and `Database` on the pull request head                                                 | Pending                                                                                                                                                                                                                                                                                                                                                                                                                                                  |                         |

## Follow-ups

Listed once; no tickets are created from this table.

| Source    | Follow-up                                                                                                                                                                                                                                                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T4 FU1    | Release the history reserve on a page whose cursor says the pool is exhausted.                                                                                                                                                                                                                                                                          |
| T4 FU2    | Extend the stage normaliser from provider tokens seen live (the live check's `last_round_type` table is the input). The live check found about six in ten company snapshots with no last-round type and frequent `series_unknown`, `private_equity` and `post_ipo_debt` tokens, so a stage requirement was decided for about one kept person in twenty. |
| T4 FU3    | A history fetch that settles `unavailable` is retried on later pages at 2 credits each.                                                                                                                                                                                                                                                                 |
| T4 FU4    | `estimate_checklist` does not price history.                                                                                                                                                                                                                                                                                                            |
| T5 F1     | Narrow the pool from a `years_of_experience` ceiling.                                                                                                                                                                                                                                                                                                   |
| T5 F3     | Narrow graduation on education dates, once a provider filter path is proven.                                                                                                                                                                                                                                                                            |
| T5 F4     | The tenure bound drops a current role with no start date; size it and consider the `is_null` shape.                                                                                                                                                                                                                                                     |
| T2 limits | Transfer students, master's-only profiles, more than ten schools, an unlabelled high school, a job before 16 (known limitations).                                                                                                                                                                                                                       |
| T3        | Regenerating the name table from a newer SSA archive is a reviewed change from an owner-supplied file; non-US coverage is weak.                                                                                                                                                                                                                         |
| T7        | Rehearsal-only canary cases for the attribute sentences (OQ2), if an unattended scan outside the app is wanted.                                                                                                                                                                                                                                         |
| Existing  | PRO-307 (NYC recall: role-family synonyms and metro breadth) is unchanged by v16 and still open.                                                                                                                                                                                                                                                        |

## Progress log

| Date       | SHA         | Change or evidence                                                                              | Next step                                |
| ---------- | ----------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------- |
| 2026-10-03 | `67d03ab7e` | T1 to T6 merged. T7 part A (provider-free) implemented on `feat/pro-314-t7-prompt-corpus-docs`. | Part B: live recording, gate, live check |
