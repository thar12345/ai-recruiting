# Strategy generation candidate coverage

| Field                    | Value                                                   |
| ------------------------ | ------------------------------------------------------- |
| Status                   | Implemented; validation limits recorded below           |
| Owner                    | Codex, current task                                     |
| Tracking                 | User-requested local Strategy diagnosis and improvement |
| Verified repository base | `88ad047aa35c934ebd656597900ab0fb3da389e0`              |
| Last verified            | 2026-09-06                                              |

## Outcome and acceptance criteria

Generate a broad, relevant candidate pool for the future Crustdata integration,
with complete ranking criteria rather than turning every preference into an
exclusion. Evidence grounding, exact approval, immutable versions, and the
existing provider-neutral Filters contract remain intact.

- Replace the smallest-output objective with candidate recall and role relevance.
- Permit conventional occupational synonyms grounded in Brain concepts.
- Use alternative search routes and reserve mandatory restrictions for actual
  requirements. Keep flexible company size, preferred stacks, and qualitative
  expectations in Criteria.
- Cover material positive requirements as well as anti-patterns, without a new
  runtime rejection threshold or a minimum filter count.
- Verify examples through the production application and Crustdata conformance
  schemas and test qualified and unrelated synthetic candidate cohorts.
- Preserve existing product records; run destructive database checks in isolation.
- Keep paid provider experiments and actual sourcing separate from fixture tests.

## Evidence and sources

The diagnosed stored Strategy used six of twenty-five Role facts, including all
three anti-patterns but only one of three must-haves. Its two filters were title
`Staff` and country `Canada`. A read-only application replay passed. The v4
prompt used by that job explicitly minimizes output; the application requires
anti-pattern coverage but does not assess positive completeness. The Role Brain
had all nine sections populated. Company coverage was partial because talent
sources were unknown, but other supported Company context was available. Thin
input or a rendering omission did not explain the saved result.

Official sources reviewed on 2026-09-06:

- [Crustdata Person Search reference](https://docs.crustdata.com/person-docs/search/reference):
  explicit Boolean groups, text/set operator distinctions, employment correlation,
  country literals, supported paths, and search response limitations.
- [Crustdata Person Search examples](https://docs.crustdata.com/person-docs/search/introduction)
  and [API version](https://docs.crustdata.com/openapi-specs/2025-11-01/introduction).
- [Autocomplete](https://docs.crustdata.com/api-reference/person-apis/get-autocomplete-suggestions-for-person-search-fields):
  provider vocabulary discovery remains an A5 preflight concern.
- [OpenAI prompt engineering](https://developers.openai.com/api/docs/guides/prompt-engineering)
  and [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs):
  task objectives and diverse examples complement structural validation.

The existing mapping to `POST /person/search`, version `2025-11-01`, already
supports the required Boolean and text operations. No new provider fields,
compiler, credentials, network adapter, or Sourcing Run is needed for this change.

## Delivery and compatibility

One coherent change adds immutable generation prompt v5, updates the reviewed
local activation selector, and supplies synthetic quality/compatibility tests.
The output schema, model, request deadline, retries, database tables, and API
mapping stay compatible. Existing prompt versions and historical canaries remain
unchanged. The new prompt is seeded inactive; selecting it locally must preserve
saved Strategies and check for in-flight generation before retiring a prior prompt.

## Validation evidence

| Scope         | Evidence                                              | Result                                                                  |
| ------------- | ----------------------------------------------------- | ----------------------------------------------------------------------- |
| Regression    | Candidate recall and Brain-coverage cases             | Five new tests pass, including relevant past experience and sparse data |
| Packages      | `pnpm --recursive --if-present run test`              | All 3,943 tests pass                                                    |
| Scripts       | `pnpm test:scripts`                                   | 1,154 pass; one pre-existing local OAuth configuration failure          |
| Database      | Six prompt pgTAP files in a disposable database       | All 37 assertions pass                                                  |
| Compatibility | Revision ledger and web/worker/backup role reads      | Four additional assertions pass in the disposable database              |
| Static checks | `pnpm lint`, `pnpm typecheck`, formatting, diff check | Pass                                                                    |
| Builds        | `pnpm build:test`, `pnpm build:workflows:test`        | Both provider-free builds pass                                          |
| Repository    | `pnpm check`                                          | Stops at the script-test failure; subsequent gates run separately       |
| Foundation    | `pnpm check:foundation`                               | Not run: it resets the user's populated local database                  |
| Model quality | Paid synthetic comparison                             | Not run                                                                 |

The script failure is `scripts/database/auth-config-contract.test.ts:42`: the
existing uncommitted `auth.external.google` section is absent from that test's
expected section list. The user's configuration is preserved. The full
foundation lane and browser lane were not run against the shared local services.
No UI code changed.

The database checks replayed the immutable Strategy prompt migrations against
a schema-only snapshot in `strategy_v5_verification_20260906`, without copying
product data. They verify the new prompt bytes, schema identity, inactive
lifecycle, prior versions, and updated compatibility head. This is narrower
than the full reset/replay/workflow foundation lane.

The synthetic engineering cohort admits all five intended examples through the
broad query and excludes both unrelated Staff professions. The previous
Staff-only query admits only one intended example and both unrelated professions.
These figures describe the hand-authored test cohort, not measured model or
Crustdata performance.

## Risks and remaining work

Synthetic expected outputs prove compatibility and evaluation sensitivity, not
that a model will reliably produce those outputs. Live precision, recall, count,
and vocabulary checks remain unmeasured until a provider evaluation and the
future Crustdata integration. Broad targeting may increase scoring volume; the
first search must measure the actual pool before tuning restrictive filters.

The migration has not been applied to the user's active local database, the new
prompt has not been activated there, and the diagnosed saved Strategy remains
unchanged. Local rollout needs the forward migration and reviewed prompt
lifecycle procedure; it must drain pinned in-flight work before retiring v4.
Retain the additive migration and a compatible schema head. Leave v5 inactive,
or pause generation using the existing gate if it was activated. Correct prompt
behavior through a forward immutable version; do not edit or unretire historical
prompts or lower the application's supported schema maximum below the database.
