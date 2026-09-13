# Stage-2 scoring failures and the title criterion (PRO-204, 2026-09-13)

Aggregate-only diagnosis of the defects the
[end-state acceptance run](../pro-183/end-state-string-ai-acceptance.md) recorded for Run 8
`cef495c8-…` (defects 3, 5 and 6). The rows were read with `SELECT` statements inside a
read-only transaction from the main checkout's local database, under the shared stack lock,
and analysed locally with the repository's own domain and contract code. Nothing was written
to that database. This note holds no names, profile text, company names, member identifiers
or request IDs; field identifiers are shown as families (`employment.past.N.description`).

## Stage-2 attempts

Run 8 made 60 Stage-2 scoring attempts: 49 succeeded, 8 settled as `invalid_evidence`, 1 as
`invalid_schema` and 2 as `unknown` with the adapter code `provider_unavailable`. The stored
attempts and AI runs carry the application codes `sourcing_scoring_evidence_invalid` and
`sourcing_scoring_output_invalid`, not the cause behind them.

### Model-output refusals

Each refusal was reproduced from its stored input manifest and model output with the domain
evaluator the worker ran. The exact domain codes were 7 `sourcing_scoring_evidence_claim_invalid`
and 1 `sourcing_scoring_reason_invalid`; the schema refusal was the reason sentence rule.

| Rule that refused                                                                     | Attempts | Cause                                                                                                                                                                                                                     | Verdict             |
| ------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `unknown` citing a present `basic_profile.summary` with a null value                  | 4        | Scorer prompts v3 and v4 tell the model to cite "the unavailable summary" for an unknown finding. On a `profile_enrich` snapshot the summary is present, and the evaluator only accepted unknown on unavailable evidence. | Rule defect: fixed  |
| `unknown` citing a present `employment.past.N.company_headcount` with its exact value | 1        | The same rule refused an exact echo of present evidence that does not settle the criterion.                                                                                                                               | Rule defect: fixed  |
| Reason sentence ending with a terminal and a closing quotation mark                   | 1        | The model quoted a title at the end of its reason. The one-sentence rule required the terminal to be the last character, so the adapter's schema check refused it.                                                        | Rule defect: fixed  |
| `matched` citing an absent `employment.current.N.description`                         | 1        | Claimed support from evidence the input does not contain.                                                                                                                                                                 | Correct refusal     |
| `matched` echo of a `employment.past.N.description` that differs from the input       | 1        | Two characters differ; the echo is not canonically equal, NFKC- or whitespace-equal, a prefix or a substring.                                                                                                             | Correct refusal     |
| Reason evidence cited by a criterion outside the reason's `criterionIds`              | 1        | The value is exact, but the reason cites another criterion's evidence without naming that criterion.                                                                                                                      | Coherence rule kept |

Ruled out as causes:

- **Input bounding.** No failed attempt's input had a value removed by the byte budget, a value
  truncated at 2,000 code points or an omitted record; failed inputs were 32 to 48 KB of the
  64 KB envelope.
- **Canonical echo.** No refused echo became equal after canonicalising both sides.
- **The scorer v5 JSON schema.** The one schema refusal came from the sentence refinement, not
  from the JSON schema.
- **Enriched field identifiers.** Every cited identifier except the absent description existed
  in the enriched input.

### Provider-unavailable attempts

Both reached the durable dispatch boundary 0.2 s and 0.6 s after their claim and settled
38 ms and 59 ms later, with no response identifier and no usage. They were 44 s apart, the
16th and 23rd of 60 Stage-2 dispatches, each with one other call in flight and 0.5 to 1 s after
the previous completion. The adapter discarded the thrown error's class, so the stored rows
cannot tell a provider failure status (HTTP 5xx or 409) from a connection that failed on a
reused socket; both fit the timing.

## Fixes

- **Closed sub-codes.** A failed attempt now stores `failure_sub_code`: the exact domain
  refusal, `sourcing_scoring_output_not_json`, `…_schema_invalid` or `…_shape_invalid`, a
  provider-unavailable cause, `scorer_threw`, or `database_validation_refused` when the
  database backstop refuses output the application accepted. The results page returns it for
  a failed Stage-2 result as `stage2FailureSubCode`, and the result card explains it in words.
- **One bounded retry.** A `provider_unavailable` failure whose cause is definite and unbilled
  (`provider_http_server_error`, `provider_http_conflict` or
  `provider_connection_not_established`, which covers refused connections, name resolution,
  unreachable networks, connect timeouts and TLS verification) is retried once inside the same
  attempt, provider effect and claim lease, and only when another 30-second request deadline
  fits the lease. The attempt records `provider_retry_count` and `retried_failure_sub_code`. A
  connection lost after dispatch (for example `ECONNRESET` or `UND_ERR_SOCKET`), a server error
  inside a fulfilled response (which can carry usage) and a thrown scorer are never re-sent.
- **Unknown findings.** An unknown finding may cite any supplied field with a null or exact
  value. It contributes nothing to fit, so this cannot raise a score; a cited value must still
  be the exact input value.
- **Sentence rule.** A terminal may be followed by closing quotation marks or brackets. The
  domain evaluator, the contract schema and the database validation apply the same rule.

## Synthetic canary

A synthetic scorer canary on 2026-09-13 sent scorer prompt v5 an enriched profile whose present
summary is silent on both prose criteria (`scorer_v5_enriched_silent_summary`). One call
succeeded with 4,016 input and 822 output tokens (18 milli-USD). The corrected evaluator
accepted the output with no validation code; both prose criteria stayed unknown and coverage was
0.5385. No Crustdata request was made.

## What the fixes would have changed

Applying the fixed rules to the stored outputs accepts 6 of the 9 model-output refusals (5
evidence refusals and the sentence refusal); 3 stay refused. Stage 2 would have scored 55 of
60, or 57 if both provider failures were definite and their retry succeeded.

### Coverage

The 49 accepted Stage-2 evaluations had median evidence coverage 0.6786. The six recovered
evaluations cover 0.4643 to 0.7857 (0.4643, 0.5357, 0.5714, 0.5714, 0.7500, 0.7857); over
all 55 the median stays 0.6786, short of the 0.7 target.

The remaining gap is structural. The rubric has 28 positive weight, so 0.7 needs 20 known
weight where the median result has 19. Over the 54 evaluations whose stored output parses (49
accepted, 5 recovered), the share of each criterion left unknown was:

| Criterion (weight)             | Unknown share |
| ------------------------------ | ------------- |
| applied AI (1)                 | 0.926         |
| production ownership (3)       | 0.759         |
| end-to-end ownership (3)       | 0.722         |
| reliability systems (2)        | 0.611         |
| small-team scope (2)           | 0.556         |
| hands-on senior behaviour (3)  | 0.426         |
| web-data adjacent domain (2)   | 0.241         |
| location or relocation fit (3) | 0.222         |
| backend and infrastructure (3) | 0.130         |

Median coverage over those 54 is 0.6429 as scored, 0.6786 if the relocation criterion's
unknown outcomes outside the boundary counted as known (Search and Enrich cannot refute a
willingness to relocate, so they stay unknown by design), and 0.7619 without applied AI,
production ownership and end-to-end ownership. Enriched profiles rarely state those prose
facts, so no scoring fix closes the gap; fewer or merged prose criteria, or more evidence
(the GitHub follow-up was off for Run 8), would.

## Title criterion

Strategy v4 `1f96b6ce-…` has 13 criteria: 11 positive, 1 penalty and 1 hard exclusion, so 12
are scored. Under classifier v3 two resolved on Search.

| Criterion                         | Effect   | v3 kinds                | v4 kinds                | Why                                                                                                                              |
| --------------------------------- | -------- | ----------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `location_fit`                    | positive | location, relocation    | location, relocation    | Resolves.                                                                                                                        |
| `seniority_fit`                   | positive | seniority, title        | seniority, title        | Resolves.                                                                                                                        |
| `title_fit`                       | positive | prose, title            | title                   | Classifier gap: "infrastructure" and "full stack" are prose keywords, but here they name title families the title field settles. |
| `production_ownership`            | positive | prose                   | prose                   | A prose fact.                                                                                                                    |
| `end_to_end_ownership`            | positive | prose                   | prose                   | A prose fact.                                                                                                                    |
| `backend_infrastructure_depth`    | positive | prose                   | prose                   | A prose fact.                                                                                                                    |
| `hands_on_senior_behavior`        | positive | prose, seniority, title | prose, seniority, title | Phrasing gap: it combines the IC level (already `seniority_fit`) with prose judgment.                                            |
| `web_data_adjacent_domain`        | positive | prose, title            | prose, title            | A prose fact; "developer tools" is a product domain, not a title.                                                                |
| `reliability_systems`             | positive | prose                   | prose                   | A prose fact.                                                                                                                    |
| `applied_ai`                      | positive | prose                   | prose                   | A prose fact.                                                                                                                    |
| `small_team_scope`                | positive | company_size, prose     | company_size, prose     | Phrasing gap: the headcount half should be its own criterion.                                                                    |
| `misaligned_technical_background` | penalty  | prose                   | prose                   | Phrasing gap: the frontend-only half can be a title-based penalty.                                                               |
| `non_ic_track_exclusion`          | hard     | —                       | —                       | Enforced by Filters, never scored.                                                                                               |

The generation v13 title row broadened the [PRO-185 audit](../pro-185/criteria-resolvability-audit.md)
phrasing ("software, backend, platform or data engineer title") with "infrastructure" and "full
stack", which the audit's "no prose keyword" rule forbids, and hit the audit's known gap: a
structured phrasing that contains a prose keyword. Classifier `strategy-criterion-evidence-v4`
closes that gap. Before prose keywords are matched it masks:

- the title-family modifiers immediately before an engineer or developer head, so "a software,
  backend, platform, infrastructure, data or full stack engineer title" is a title fact. A
  technology such as Python is a skill, never a modifier. A modifier that never reaches a head
  ("infrastructure and data platform work") stays prose, as does every prose word outside the
  run ("backend infrastructure engineers who build scalable systems").
- the exact Crust labels "Technology, Information and Internet", "IT Services and IT
  Consulting" and "Owner / Partner".

New Runs pin v4; Runs pinned to v1, v2 or v3 keep their pins. Under v4, Strategy v4 resolves
3 of 12 scored criteria on Search (location, seniority and title), meeting the PRO-186 bar of
at least three including a title criterion. Every PRO-185 audit phrasing classifies
identically under v3 and v4.

### Phrasing for the next Strategy prompt (PRO-203)

These resolve under both v3 and v4, so they do not depend on which classifier a Run pins:

| Intent                          | Label                       | Description                                                                        |
| ------------------------------- | --------------------------- | ---------------------------------------------------------------------------------- |
| Current title family            | Software engineer title     | Current job title is a software, backend, platform or data engineer title.         |
| Company headcount (split out)   | Company headcount 11 to 500 | Current employer headcount is between 11 and 500 employees.                        |
| Frontend-only penalty on titles | Frontend-only titles        | Every job title is a frontend or UI engineer title with no backend engineer title. |

Under v4 only, the broader title family "Current job title is a software, backend, platform,
infrastructure, data or full stack engineer title." also resolves. Keep one structured fact
per criterion and keep prose criteria separate, so Person Enrich can settle them in Stage 2.
