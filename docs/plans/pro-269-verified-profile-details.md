# Preserve verified profile details — PRO-269 implementation plan

| Field                    | Value                                                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Implemented` — database passed; browser preflight blocked by occupied provider-free ports                                                  |
| Owner                    | Shivam Suri                                                                                                                                 |
| Tracking                 | [PRO-269](https://linear.app/provena-os/issue/PRO-269/preserve-verified-experience-descriptions-and-education-details), Approval Flow AF-05 |
| Dependency               | [PRO-265](https://linear.app/provena-os/issue/PRO-265/open-a-completed-sourcing-run-in-a-real-candidate-profile-review)                     |
| Verified repository base | `a826b756ff2ce553a45e2702e2c2c9b48efe1a2b`                                                                                                  |
| Last verified            | `2026-09-22`                                                                                                                                |
| Delivery                 | One coherent PR covering contract, normalization, safe projections, review rendering, tests and documentation                               |
| Recheck                  | Before implementation or after changes to the profile producer, review decoder, provider evidence or model projection                       |

## Outcome and scope

Preserve additional professional evidence already included in a Sourcing Search
response and display it on the saved candidate review card. Every displayed
detail must be traceable to a verified provider response path. Source text is
not an AI summary or independent verification of a candidate's claims.

The change is prospective: new snapshots may contain richer evidence. Existing
v1/v2 snapshots remain readable, with their original content and scoring. The
ticket explicitly permits completion with documented provider limitations.

Keep the current provider request, ten-entry limits, ranking semantics, snapshot
pinning, review decisions and separate publication flow. No historical backfill,
paid probe, additional provider request, scraping, per-card enrichment, new
workflow, provider activation or contact-data import is part of this work.

## Current evidence

The checkout already contains the PRO-265 review reads and the later Approve,
Reject and Skip implementations. Linear still lists PRO-265 as In Progress;
its status is not evidence that these paths are absent from this base. The
parent Approval Flow plan describes an older base, `4822acb…`.

| Finding                                                                                                                                                                                | Checked source                                                                                                                                                                                                                                                                              | Implementation consequence                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Search requests complete current/past employment entries and schools.                                                                                                                  | [Professional search projection](../../packages/integrations/src/crust/professional-search-contract.ts)                                                                                                                                                                                     | Preserve the request and its cost/dispatch behavior. The request projection's V1/V2 labels are separate from the normalized snapshot version. |
| The normalizer writes snapshot v2, constructs fields explicitly, discards degree/detail text, and slices each collection at ten.                                                       | [Normalizer](../../packages/application/src/sourcing-run-normalizer.ts)                                                                                                                                                                                                                     | This is the ingestion change point. Keep its existing selection/order for scorer parity.                                                      |
| The synthetic provider fixture already includes `education.schools[].degree`. Its recorded probe evidence also establishes employment month dates and school years.                    | [Synthetic sourcing row](../../packages/integrations/test/fixtures/crust/sourcing-search-row.ts)                                                                                                                                                                                            | Degree has both checked fixture evidence and primary documentation. Do not relabel new fixture fields as observed in the old probe.           |
| The review decoder accepts only v1/v2, applies its own ten-entry cap and excludes all richer fields.                                                                                   | [Review application contract](../../packages/application/src/candidate-review.ts)                                                                                                                                                                                                           | Changing the normalizer alone cannot make the fields visible. Extend types and decoding together.                                             |
| Persistence derives `profile_schema_version` from the row's JSON; the snapshot column accepts positive versions. The current detail function returns the result-pinned JSON unchanged. | [Persistence](../../supabase/migrations/20260919120000_sourcing_signal_ranking.sql), [snapshot table](../../supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql), [current detail read](../../supabase/migrations/20260922004517_skip_and_resume_candidate_review.sql) | No table, column, new read function or Server Action is expected. Prove v3 round-tripping through the existing protected functions.           |
| The model projection selects seven top-level fields but passes the nested employment/school objects through. Both chat previews and profile judgement consume it.                      | [Projection](../../packages/application/src/sourcing-profile-projection.ts), [chat tools](../../packages/application/src/sourcing-chat-tools.ts), [judgement](../../packages/application/src/sourcing-run-evaluation.ts)                                                                    | Replace nested passthrough before enriching snapshots, otherwise human-visible additions silently reach both model paths.                     |
| The signal scorer independently reads company/title/date fields and school names.                                                                                                      | [Scorer](../../packages/application/src/sourcing-signal-scorer.ts)                                                                                                                                                                                                                          | Preserve those inputs, collection limits and score outputs; no scoring or prompt revision is intended.                                        |
| The card already has separate current work, past work and education regions, honest date labels, and stable promotion ordering.                                                        | [Review screen](../../apps/web/src/features/roles/components/review-screen.tsx), [view model](../../apps/web/src/features/roles/candidate-review-view-model.ts)                                                                                                                             | Extend these regions rather than replace the review flow.                                                                                     |

### Provider evidence and limitations

Primary documentation was read on 2026-09-21: [Search reference](https://docs.crustdata.com/person-docs/search/reference#response-fields),
[Search examples](https://docs.crustdata.com/person-docs/search/introduction), and
[Search API](https://docs.crustdata.com/api-reference/person-apis/search-people-using-filters-and-sorting).

| Proposed detail                | Evidence and implementation decision                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| School degree                  | `education.schools[].degree` appears in the checked synthetic row and official Search responses. Include as nullable bounded source text.                                                                                                                                                                                                                                                                                                                                                         |
| School location                | Official Search response examples contain `education.schools[].location.raw`. Include that string when present; do not guess alternate string/object shapes.                                                                                                                                                                                                                                                                                                                                      |
| School description             | The Search response documentation explicitly names school `description` as a display field. Accept a bounded string at that exact key; absent/non-string values remain unavailable. Record that this mapping is documentation-backed, not locally observed.                                                                                                                                                                                                                                       |
| Current/past role descriptions | Official references document string filter paths ending in `.current.description` and `.past.description`. Checked account evidence records those fields disabled in Search on the observed MCP account. The inspected fixture contains neither. Returned Search support remains a gap; filterability alone does not resolve it. Add a mapping only if an explicit response schema/example or already-sanitized response establishes it. Otherwise ship the recorded limitation and absent state. |
| Field of study                 | `education.schools.field_of_study` is documented as filterable, but the inspected Search responses and checked fixture do not establish its returned shape. Defer its mapping unless response evidence resolves this gap. Never split a degree string to infer a major.                                                                                                                                                                                                                           |

The account limitation is recorded in [integration readiness](../INTEGRATION_API_READINESS.md#review-card-evidence-and-the-two-enrichment-moments).
It is not proof about the workflows-selected credential. An absent field must
not be classified as `not_entitled` based on that unrelated account observation.
No credential access or provider probe is necessary to complete this ticket.

## Implementation sequence

### 1. Pin the field evidence and conformance cases

Update integration readiness with the exact verified response paths, expected
types, source links, verification date and account/coverage limitations above.
Keep this as the canonical evidence ledger. Add separate synthetic fixtures for
documentation-backed education fields and sparse responses, preserving the
provenance comment on the existing observed-shape fixture.

Resolve the two response-shape gaps only with primary response documentation or
existing sanitized evidence. If they remain unresolved, document that outcome;
do not invent provider aliases or make release depend on another paid call.

### 2. Introduce snapshot v3 with explicit bounds

Add a shared runtime-validated v3 snapshot contract in
`packages/contracts/src/sourcing-profile.ts` and export it publicly. Reuse the
existing domain date validation and define the bounds once for the producer
and review reader.

Recommended initial bounds: 300 characters for degree/location, 4,000 for each
verified description, and the existing ten entries per collection. These are
product storage limits, not provider guarantees. Test Unicode and the worst-case
serialized size; retain the provider adapter's existing 20 MiB response ceiling.

Retain all existing identity, structural employment and school fields. Add only
verified optional details, plus metadata that distinguishes:

- Field absent/invalid from usable text; shortened text carries a truncation flag.
- Collection missing from an actual returned empty array.
- Entries omitted by Provena's cap from invalid entries skipped within it.
- Counts in the received array from the unknown completeness of the person's history.

Legacy snapshots receive unknown truncation metadata at read time, not a made-up
`false`. Exactly ten saved entries alone proves neither completeness nor loss.
Keep any metadata in the immutable snapshot so its checksum covers it.

Apply v3 validation at the normalized and scored row boundaries in
`packages/contracts/src/sourcing-run.ts`. Preserve intentionally supported
legacy shapes through an explicit compatibility branch: malformed v3 must never
fall through to the current unrestricted `Record<string, unknown>` validator.
Do not upgrade old fixtures by simply changing their version number.

### 3. Preserve source text during normalization

Extend `sourcing-run-normalizer.ts` field by field and write `schemaVersion: 3`.
Use verified keys only, soft-fail missing/wrong-type optional fields, preserve
newlines, and remove disallowed control characters while applying deterministic
length bounds. Treat HTML/Markdown-looking strings as text, never as markup or
link definitions. Keep all unsolicited email/phone keys and unrelated fields out
of the constructed snapshot, including keys nested in jobs or schools.

Retain provider entry order, separate concurrent roles and promotions, existing
month/year precision, unknown dates, and current checksum construction. A
material detail change must change the checksum; identical normalized input must
remain deterministic. A new snapshot version legitimately has a different hash.

Keep the first-ten selection semantics so richer fields alone cannot change the
deterministic scorer's inputs. Expose the loss rather than expanding histories
and changing scores as an incidental part of this ticket.

### 4. Isolate richer display data from the model

Rewrite `toModelPreviewSample` as an explicit nested projection. Retain its
existing top-level contract and the currently supported employment keys
`companyId`, `employerName`, `title`, `startDate`, `endDate`, plus school
`name`, `startDate`, `endDate`. Reconstruct partial-date objects too.

No object spreads or nested array passthrough. Exclude the new descriptions,
education detail and truncation metadata from both model paths. Continue
excluding person identity keys, profile URLs, photos, contacts and arbitrary
nested data. Preserve the existing company identifier field and existing
professional text; this is not a new anonymization or scoring policy.

Test that valid legacy projection outputs remain equivalent and that v3 with
the same structural evidence produces the same model input. Test the real chat
tool and judgement use-case boundaries as well as the helper.

### 5. Read and render the saved detail

Extend `CandidateReviewPosition`, `CandidateReviewSchool`,
`CandidateReviewProfile` and `decodeCandidateReviewProfile` in
`packages/application/src/candidate-review.ts`. Accept v1/v2/v3; preserve the
legacy school-name fallback and sparse-profile behavior. Validate the v3 version
and bounds, degrade optional missing detail, and keep unsupported versions or
malformed required identity as `unsupported_profile`. Check database/embedded
version consistency for v3 without rejecting legacy JSON that omitted its tag.

Update `JobList`, education rendering and the current-title fallback in
`review-screen.tsx`. Show verified detail beneath the existing role/school
heading with preserved line breaks and wrapping. Use escaped React text and no
HTML injection, Markdown renderer, automatic links or remote image additions.
The existing saved LinkedIn/photo URL validation remains in force.

Add localized missing-detail, shortened-text and omitted-history copy to
`apps/web/messages/en.json`. Keep absence quiet and factual; old snapshots should
say the detail was not saved, not that the candidate lacks it. Show explicit
truncation only with evidence, and keep the existing saved-profile provenance
notice for provider completeness/freshness uncertainty.

Preserve chronology, separate promotions/concurrent positions, focus, keyboard
navigation, decisions and usable narrow layouts. Avoid a new fetch button or
Server Action: `candidate-review-data.ts` already performs protected reads only.

### 6. Prove persistence, compatibility and the user journey

Extend the existing protected-function tests to persist v3, verify its stored
version/content/checksum, and read it through the current Member/Role/run-scoped
detail function. Verify that replay writes no duplicate snapshot/result and that
an older result keeps its pinned profile after a newer snapshot is created.

No DDL is expected. If implementation uncovers a real function/constraint change,
use a new additive migration through the repository helper and include its
grants, pgTAP, revision/compatibility and projection work. Do not edit historical
migrations or restore the removed pre-rebuild sourcing profile system.

## Validation plan

| Layer                   | Required cases and existing test seam                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contracts / normalizer  | Verified degree/location/description mappings; absent, null, wrong-type and malformed values; exact and over-limit strings/arrays; Unicode; known truncation versus unknown history; stable checksums; nested unsolicited contacts; inert markup and unsafe URLs. Extend [normalizer tests](../../packages/application/test/sourcing-run-normalizer.test.ts) and contract tests.                                                                                                                                                        |
| Legacy / review decoder | v1, v2 and v3; sparse old records; unknown version; malformed optional detail; valid partial dates; no inferred dates/degrees/descriptions. Extend [decoder tests](../../packages/application/test/candidate-review.test.ts).                                                                                                                                                                                                                                                                                                           |
| Scorer / model          | Identical scores and ranks for unchanged structural evidence; exact allow-listed model fields; richer/hostile nested details excluded in both preview and judge requests. Extend [scorer](../../packages/application/test/sourcing-signal-scorer.test.ts), [chat tools](../../packages/application/test/sourcing-chat-tools.test.ts) and [judgement worker tests](../../apps/workflows/src/inngest/evaluate-sourcing-run.test.ts); add direct projection tests.                                                                         |
| Database                | v3 writer/read round trip, v1/v2 compatibility, exact snapshot pinning, replay, forbidden/mismatched scope and no new intent. Extend [ranking pgTAP](../../supabase/tests/149_sourcing_signal_ranking.test.sql), [review pgTAP](../../supabase/tests/156_candidate_profile_review.test.sql) and repository unit tests.                                                                                                                                                                                                                  |
| Browser                 | Persisted rich, sparse, legacy and truncated cards; concurrent/promoted/undated roles; long source text and inert markup; focus, axe and 320px/desktop reflow. Extend [review browser suite](../../apps/web/e2e/candidate-review.spec.ts) and its version-aware [fixture](../../apps/web/e2e/sourcing-fixture.ts). Opening, navigation and reload must append no enrichment jobs/outbox/provider effects. Pair browser checks with server-boundary spies; browser network interception alone cannot prove no server-side provider call. |

For implementation, use Node `24.19.0` and pnpm `11.24.0`, run focused tests,
then `pnpm check:foundation` (which includes `pnpm check`). Follow with
`pnpm local:setup` and `pnpm test:e2e` in the repository-prescribed order.
Foundation resets disposable local data; coordinate the shared database and
fixed ports before that lane. Inspect the affected browser states visually.

### Implementation validation performed

All commands used Node `24.19.0` and pnpm `11.24.0` unless the command itself
selected a child runtime.

- Focused contract suite: 285 tests passed; contract typecheck passed.
- Focused application suite: 119 tests passed across the normalizer, decoder,
  scorer, projection, and real chat-preview boundary; application typecheck
  passed.
- Focused web review suite: 22 tests passed; web typecheck passed.
- Focused judgement worker suite: 6 tests passed; workflows typecheck passed.
- Candidate-review repository suite: 159 tests passed.
- Documentation-backed Crust Search fixture suite: 2 tests passed.
- `pnpm local:setup` completed a disposable database reset successfully.
- `pnpm db:test` passed all 113 files and 5,594 assertions, including v3
  persistence, protected replay/read, and run-pinned detail coverage.
- `pnpm check:foundation` passed Prisma determinism, formatting, lint,
  dependency/architecture/schema/environment checks, and workspace typechecks,
  then stopped in the unchanged parent-branch auth contract: the actual config
  includes `auth.external.google` while the test expectation omits it (1,434 of
  1,435 script tests passed). The command therefore did not reach its later
  foundation database, recovery, integration, or concurrency stages; the full
  database suite was run separately as recorded above.
- `pnpm test:e2e` stopped at its required provider-free preflight because the
  fixed ports were already occupied. No owning process was stopped and the
  guard was not bypassed, so browser screenshots and visual acceptance remain
  unclaimed.

## Rollout, risks and completion

Deploy the v3-capable web reader and restricted model projection before the
workflow producer starts saving v3. The applications deploy separately; one PR
does not imply atomic deployment. Existing/in-flight v2 writes remain valid.

A rollback after v3 exists must retain the v3 reader and model allow-list while
reverting or stopping the new producer. Reverting web to a v1/v2-only decoder
would make new profiles unavailable. Never rewrite or delete stored v3 evidence
to make an old reader work.

The main risks are accidental model input expansion, overclaiming provider
support/completeness, richer text breaking layout, and incompatible reader/writer
deployment. The nested allow-list, evidence ledger, truncation contract,
compatibility tests and reader-first rollout address them respectively.

Update the current boundary in `AGENTS.md`/`README.md`, the profile section of
`docs/DATABASE_ARCHITECTURE.md`, and integration readiness as implementation lands.
The database architecture's older broad profile description is a target, not
proof the rebuilt normalizer already supports those fields. Link remaining
provider limitations in the handoff to PRO-271's integrated acceptance work.

Completion requires verified new details to survive ingestion and display,
old/sparse profiles to remain usable, truthful loss/date handling, unchanged
scoring/model contracts, and evidence that opening review performs no provider
work. Unverified role-description/field-of-study mappings may remain explicitly
unsupported under the ticket's acceptance rule.

The pre-existing untracked `.codex/` and `docs/plans/candidate-review.md` are
outside this plan and remain untouched.
