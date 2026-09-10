# A4 — Strategy implementation and architecture plan

| Field                    | Value                                              |
| ------------------------ | -------------------------------------------------- |
| Status                   | `Ready for review`                                 |
| Owner                    | Engineer A                                         |
| Tracking                 | N/A                                                |
| Target                   | A4, W4, screen `2f`                                |
| Target branch            | `main` through the stack defined below             |
| Verified repository base | `f74e2c26bcbc5e0bf45fa5f7f3cea410e648ef13`         |
| Last verified            | `2026-09-04`                                       |
| Review cadence           | At every stack cut, material rebase, and P5 launch |

## Outcome

Deliver a complete Engineer A-owned Strategy vertical slice in which an active
Member can generate one immutable Strategy from the exact current Role Brain and
Company Brain, review its separate Filters and Criteria blocks, edit it directly
or through a grounded Strategy-agent conversation, and approve only the exact
current version. PostgreSQL remains canonical. Every applied human correction
creates exactly one new Strategy version and one Feedback Event, while every
later version or upstream Brain change fails the future A5 readiness check until
the exact new Strategy is reviewed.

A4 defines and proves a provider-neutral Filters contract whose every supported
leaf has one deterministic Crustdata Person Search compilation recipe. A4 does
not execute that compiler against Crustdata, create a Sourcing Run, import or
score a profile, or perform any Engineer B operation.

### Executive recommendation

1. Correct and activate the dormant Strategy schema with forward-only
   schema-v2 rules. Backfill one empty Strategy root per existing Role and make
   both current Role-create commands create the root atomically; do not create a
   version, request AI, or approve anything during backfill.
2. Make exact-current Role Brain approval a database-enforced generation
   precondition. Pin the exact Role Brain version, Company Brain version, their
   root locks, the Strategy base pointer, and Strategy lock in a durable job
   before outbox handoff.
3. Accept current schema-v2 Company Brains with complete, partial, or explicitly
   unknown coverage. Block missing, unreadable, rootless, or schema-v1 legacy
   Company Brains before provider execution. Never fill an unknown Company fact
   from model knowledge.
4. Store strict provider-neutral `StrategyFiltersV1` and
   `StrategyCriteriaV1`. Keep the current vendor-shaped request out of Strategy
   state; A5 will store the exact compiled request, compiler version, API version,
   and run date on its Sourcing Run.
5. Add an A4-owned outbox dispatcher. The checked generic dispatcher is
   explicitly B-owned, so registering Strategy events without an A4 exclusion
   would silently transfer A4 delivery to B. Reuse the unchanged shared
   caller-list claim/mark/fail functions, but give A4 an exact event list and
   A4-only job recovery.
6. Use the stronger A3 fenced-worker pattern: persisted intent, IDs-only events,
   one AI run per execution attempt, 120-second lease, heartbeat, explicit retry
   ceiling, 30-second provider deadline, and completion-time compare-and-swap
   over all captured roots. Late or duplicate output never overwrites newer
   truth.
7. Represent chat turns, messages, grounding, and proposals durably. The provider
   returns a strict discriminated outcome: grounded explanation, pushback
   warning, out-of-scope refusal, or exact proposed change. Only a dedicated
   confirmation command can apply a proposal, and it applies the stored proposal
   to its stored exact base—not browser-supplied replacement content.
8. Keep `/roles/[roleId]/sourcing` mixed but truthful: the Strategy panel becomes
   live and independently failing; the still-unimplemented A5 region is either a
   disabled, visibly labelled sample or an explicit unavailable card. Fixture
   runs and candidates must never appear to be stored results.
9. Land a synthetic/fake-provider end-to-end generation and chat path before
   composing the production OpenAI adapter. Shipping credentials, provider
   account activation, spend limits, and any hosted smoke remain separate
   environment-owned decisions.

### Success measures

- An active Member on a non-archived Role under an active Company can request
  generation only when the current Role Brain is exactly approved and a current
  supported Company Brain version exists.
- One request transaction persists the Strategy job and IDs-only outbox row with
  the exact two Brain versions and exact Strategy base before any workflow or AI
  call.
- Valid fake generation creates one immutable schema-v2 Strategy version with
  separate Filters and Criteria, exact Brain/prompt/AI-run provenance, and no
  approval.
- Generation success never sets `latest_approved_version_id`, creates an
  approval, or makes A5 ready.
- Every supported Filter leaf passes strict runtime validation and has a total,
  deterministic, versioned mapping to the pinned Crustdata Person Search
  contract; an unsupported leaf fails rather than disappearing or becoming a
  looser query.
- Criteria remain readable English and distinguish positive weights, penalties,
  and mechanical hard exclusions. A hard exclusion references the exact Filter
  leaf that enforces it; an anti-pattern without reliable search data remains a
  penalty.
- A direct edit requires a normalized 1–500-code-point reason and atomically
  creates one version, one `strategy_edit` Feedback Event, one pointer move, and
  one redacted audit.
- Chat can answer Brain-grounded questions, warn about contradictions, refuse
  rejection/feedback-corpus/pipeline-performance requests, and persist an exact
  block-level proposal without changing Strategy state.
- Confirming a current proposal uses the originating CPL message as the saved
  reason and creates exactly one new version and one Feedback Event. Rejecting,
  confirming a no-op or stale proposal, and replaying confirmation create none.
- Approval is append-only and succeeds only for the exact current supported
  version against the exact current Brains. A later Strategy edit or either Brain
  pointer change makes A5 readiness false.
- The A5-facing protected read returns content only for an exact-current,
  exactly-approved, supported Strategy with current upstream Brains; all other
  states fail closed. Future A5 must re-evaluate the same SQL predicate in its
  start transaction.
- Repeated event delivery, expired leases, concurrent edits, concurrent
  confirmations, provider timeouts, malformed output, missing configuration,
  and exhausted retries converge to one visible and recoverable state without a
  duplicate version or Feedback Event.
- The live Strategy slot and A5 preview/unavailable slot fail independently, and
  all user-visible/a11y copy comes from `apps/web/messages/en.json`.
- Unit, pgTAP, workflow, integration, and Playwright tests use synthetic Brains,
  chat text, and injected fake provider responses. No test or planning evidence
  calls OpenAI, Crustdata, or another paid provider.
- Each implementation PR is green against its recorded predecessor and includes
  its own failure-path tests, docs, observability, rollout, and forward-recovery
  evidence.

## Current evidence

The following commands were run before design work:

```sh
git status --short --branch
# ## main...origin/main
#  M supabase/config.toml

git rev-parse HEAD
# f74e2c26bcbc5e0bf45fa5f7f3cea410e648ef13

date +%F
# 2026-09-03
```

`supabase/config.toml` was already modified before this planning task. It was not
read as authority, edited, staged, or otherwise absorbed into this plan.

| Classification                        | Checked current-state claim                                                                                                                                                                                                                                                                                  | Evidence or reproducible source                                                                                                                                                                                                                                                                         | Verified at     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| Implemented                           | The Role route layout loads persisted Role identity and exact Role Brain approval, then projects the downstream tab navigation gate.                                                                                                                                                                         | `apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/layout.tsx:5-28`; `apps/web/src/features/roles/role-workspace-data.ts:31-93`; `packages/domain/src/role-readiness.ts:62-98`                                                                                                                    | base/date above |
| Implemented                           | The navigation gate unlocks only when Role Brain current and latest-approved pointers match, but it is a UI navigation control rather than direct-route authorization.                                                                                                                                       | `packages/domain/src/role-readiness.ts:72-82`; `apps/web/src/features/roles/components/role-workspace-header.tsx:125-205`; `apps/web/src/features/roles/components/role-workspace-header.test.tsx:64-98`                                                                                                | base/date above |
| Implemented                           | A2 stores immutable, source-grounded Role Brain versions and append-only approvals; A3 stores current Company Brain versions with explicit supported/unknown coverage and visible legacy/partial states.                                                                                                     | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql:754-860`; `packages/contracts/src/role-brain-generation.ts:3-78`; `packages/contracts/src/company-brain-research.ts:44-82`; `packages/application/src/company-brain.ts:286-305`                                               | base/date above |
| Implemented nuance                    | An A3 schema-v2 Company Brain may preserve untouched schema-v1 content as per-section/item `legacy_unverified`; schema version alone therefore cannot authorize A4 grounding.                                                                                                                                | `supabase/migrations/20260904020000_activate_company_brain_edits.sql:326-336,396-399`; `supabase/migrations/20260903230000_activate_company_brain_generation.sql:412-415`                                                                                                                               | base/date above |
| Implemented                           | A2 approval/edit commands enforce active Member and non-archived Role/active Company checks, exact pointers, and locks. A3 edits strengthen the final pointer move with a compare-and-swap.                                                                                                                  | `supabase/migrations/20260902170007_activate_role_brain_review.sql:438-578`; `supabase/migrations/20260904020000_activate_company_brain_edits.sql:431-441`                                                                                                                                              | base/date above |
| Fixture/preview                       | The Sourcing child page only calls `requireMember()` and renders `SourcingScreen`; it does not accept `roleId` or load Strategy state.                                                                                                                                                                       | `apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/sourcing/page.tsx:1-8`                                                                                                                                                                                                                         | base/date above |
| Fixture/preview                       | Filters, Criteria, runs, candidates, Strategy v3, Brain v2, reviewer, reviewed state, and feedback-saved claim are deterministic client constants/local state.                                                                                                                                               | `apps/web/src/features/roles/components/sourcing-screen.tsx:1-18,71-147,151-415,417-573`                                                                                                                                                                                                                | base/date above |
| Fixture/preview                       | Current Playwright coverage changes fixture Run 2 and toggles fixture Tier 3; its stored Role fixture has a Role Brain root but no Brain version or approval, yet `/sourcing` renders.                                                                                                                       | `apps/web/e2e/app.spec.ts:253-313`; `apps/web/e2e/roles-dashboard-fixture.ts:1182-1241`                                                                                                                                                                                                                 | base/date above |
| Implemented UI precedent              | The persisted Company page composes Brain, Roles, and B-owned operations as independent Suspense slots; Company Brain independently renders absent/legacy/empty/unavailable states and an exact-CAS editor.                                                                                                  | `apps/web/src/app/(workspace)/companies/[companyId]/page.tsx:19-55`; `apps/web/src/features/company-brain/company-brain-panel.tsx:197-363`; `apps/web/src/features/company-brain/components/company-brain-editor.tsx:82-193,319-373`                                                                    | base/date above |
| Implemented UI precedent              | Role Brain is a narrow client island over persisted generation/diff/edit/approval state with localized shadcn controls rather than route-wide client persistence.                                                                                                                                            | `apps/web/src/features/roles/role-brain/role-brain-live-card.tsx:1-181`; nearby `role-brain-live-card.test.tsx` and action tests                                                                                                                                                                        | base/date above |
| Precreated/inactive                   | The baseline explicitly calls the V1 schema dormant and grants no runtime feature capability merely by creating tables.                                                                                                                                                                                      | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql:9-10`; [ADR 0006](../adr/0006-precreated-v1-schema-baseline.md) lines 19–21 and 43–70                                                                                                                                         | base/date above |
| Precreated/inactive                   | `app.strategies` has one-root-per-Role uniqueness, current/approved pointers, and a lock; `strategy_versions`, `strategy_criteria`, and `strategy_approvals` exist and are immutable/default deny.                                                                                                           | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql:946-1031,3464-3509,4584-4629,4643-4755`                                                                                                                                                                                       | base/date above |
| Gap                                   | No checked function grants Strategy runtime behavior and no checked code inserts a Strategy root or version. Current Role-create paths insert only a Role Brain.                                                                                                                                             | `rg -n -e '^create (or replace )?function private\.[a-z0-9_]*strategy' -e 'insert into app\.strateg' supabase/migrations packages apps`; `supabase/migrations/20260901150000_add_role_jd_url_intake.sql:500-547`; `supabase/migrations/20260901180000_create_roles_with_inline_companies.sql:1405-1452` | base/date above |
| Gap                                   | `filters_json` is unconstrained JSONB; Company Brain provenance is nullable; removed `prompt_generated` remains in the physical enum; and the version has no content/schema version or checksum.                                                                                                             | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql:39-45,960-992`; `supabase/tests/03_v1_product_schema_baseline.test.sql:351`                                                                                                                                                   | base/date above |
| Gap                                   | Criteria distinguish `positive`, `penalty`, and `hard_exclude`, but force every row to have a non-negative weight and low/medium/high label and do not bind hard exclusions to Filter leaves.                                                                                                                | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql:994-1022`                                                                                                                                                                                                                     | base/date above |
| Gap                                   | Existing scalar Brain-version FKs prove existence, not that the Role Brain belongs to the Strategy Role or the Company Brain to the Role Company.                                                                                                                                                            | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql:3464-3509`                                                                                                                                                                                                                    | base/date above |
| Precreated/inactive                   | `feedback_events` already has `strategy_edit` and a nonblank-reason rule, but no same-scope Strategy proof or exact-one-event-per-applied-version constraint.                                                                                                                                                | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql:1516-1565,3742-3759`; `supabase/migrations/20260830224500_add_review_evidence_and_company_facts.sql:70-104`                                                                                                                   | base/date above |
| Implemented infrastructure            | The event registry is strict and IDs-only. A2 owns exactly two events; A3 owns exactly one; `genericOutboxEventNames` is every registered event outside those sets.                                                                                                                                          | `packages/contracts/src/outbox-events.ts:7-37,114-209,255-309`                                                                                                                                                                                                                                          | base/date above |
| Implemented infrastructure            | The generic dispatcher is explicitly B-owned and claims `genericOutboxEventNames`; the A2/A3 dispatchers are separate. Registering A4 without an exclusion would route it through B.                                                                                                                         | `apps/workflows/src/inngest/outbox-dispatcher.ts:100-138`; `apps/workflows/src/inngest/a2-outbox-dispatcher.ts:47-77`; `apps/workflows/src/inngest/company-brain-outbox-dispatcher.ts:34-65`                                                                                                            | base/date above |
| Implemented infrastructure            | The checked Inngest route serves exactly 12 registrations, including three SDK-derived failure handlers; exact IDs and trigger counts are asserted.                                                                                                                                                          | `apps/workflows/src/app/api/inngest/route.test.ts:121-162`                                                                                                                                                                                                                                              | base/date above |
| Implemented infrastructure            | Shared outbox SQL accepts a caller-owned exact event list and fences claim/mark/fail with token and lease. ADR 0005 requires durable intent before handoff and a one-minute sweep.                                                                                                                           | `supabase/migrations/20260903000639_generalize_outbox_dispatch.sql:8-217`; [ADR 0005](../adr/0005-transactional-outbox-dispatch.md) lines 11–24                                                                                                                                                         | base/date above |
| Implemented infrastructure            | The shared dispatcher policy is batch 50, lease 300 seconds, concurrency 1, retries 8, and a 200-second run budget; publication policy is eight attempts/24 hours with seven deterministic ±20%-jittered delays.                                                                                             | `apps/workflows/src/inngest/outbox-dispatcher.ts:27-37,111-138`; `packages/domain/src/outbox-dispatch.ts:67-118`                                                                                                                                                                                        | base/date above |
| Implemented infrastructure            | Existing A2/A3 web commands schedule a best-effort shared scan wake only after commit and tolerate wake failure because the minute sweep is authoritative.                                                                                                                                                   | `apps/web/src/server/a2-outbox-wake.ts:53-124`; `apps/web/src/features/company-brain/company-brain-actions.ts:174-185,196-231`; [ADR 0005](../adr/0005-transactional-outbox-dispatch.md) lines 15–24                                                                                                    | base/date above |
| Implemented precedent                 | A3 jobs have captured base state, claim token, 120-second lease/heartbeat, attempt count, one-active-job index, one AI run per execution, fenced completion/failure, recovery, and dead-letter paths.                                                                                                        | `supabase/migrations/20260903230000_activate_company_brain_generation.sql:171-293,690-1101,1188-1266,1481-1778`                                                                                                                                                                                         | base/date above |
| Implemented precedent                 | Current AI adapters use Responses Structured Outputs, `store: false`, SDK retries disabled, a 30-second abort/timeout, bounded output, and controlled refusal/auth/rate/timeout/invalid-output states. Missing `OPENAI_API_KEY` injects an unavailable port.                                                 | `packages/integrations/src/company-brain/openai-company-brain.ts:15-49,110-200,277-378`; `apps/workflows/src/app/api/inngest/route.ts:48-64`                                                                                                                                                            | base/date above |
| Gap                                   | No Strategy contract, domain module, application port, database repository, integration adapter, test fake, or workflow consumer is exported today.                                                                                                                                                          | `rg -n -i strategy packages/{contracts,domain,application,database,integrations,testkit}/src apps/workflows/src`; package export inventories in each `package.json`                                                                                                                                     | base/date above |
| Implemented infrastructure            | Prisma mirrors the dormant Strategy tables; current runtime compatibility maximum and both minima are `20260904030000`; Strategy/feedback/job/outbox/AI/audit tables are exported by backup classification.                                                                                                  | `packages/database/prisma/schema.prisma:778-814,2114-2264,2574-2582`; `packages/database/src/schema-compatibility.ts:1-5`; `infrastructure/backups/production-classification.json:8-19,120-123,152-155,192-195,320-347`                                                                                 | base/date above |
| Target                                | A4 is one Brain-generated, always-reviewed, versioned Strategy with separate Filters/Criteria and two reasoned edit paths; Generate from prompt is explicitly removed.                                                                                                                                       | `docs/BUILD_PLAN.md:176-183`; `docs/PRD.md:83-101,356-364`                                                                                                                                                                                                                                              | base/date above |
| Target boundary                       | A5 owns Filters-to-Crust execution, Sourcing Runs, scoring, candidates, dedupe/suppression, imports, results, human-confirmed Expand, and the narrow reviewed-feedback prerequisite before another search. A8 owns broader feedback-corpus learning and optimization.                                        | `docs/BUILD_PLAN.md:185-195,212-216`; `docs/PRD.md:102-112`                                                                                                                                                                                                                                             | base/date above |
| Current primary provider docs         | Person Search is `POST /person/search`, pinned by `x-api-version: 2025-11-01`; the reference publishes its exact operators, searchable paths, nested-array semantics, request limits, and stable-sort rule.                                                                                                  | [Crustdata Person Search reference](https://docs.crustdata.com/person-docs/search/reference); [API introduction](https://docs.crustdata.com/openapi-specs/2025-11-01/introduction), checked 2026-09-03                                                                                                  | 2026-09-03      |
| Current primary provider-doc conflict | The dedicated Search reference defines `(.)` as case-insensitive all-words and rejects pipe-as-OR in structured values, while the current Person Search introduction elsewhere describes `(.)` as fuzzy/typo-tolerant and later as regex with pipe-as-OR. Public pages are not unanimous.                    | [Person Search reference](https://docs.crustdata.com/person-docs/search/reference); [Person Search introduction](https://docs.crustdata.com/person-docs/search/introduction), checked 2026-09-03                                                                                                        | 2026-09-03      |
| Current primary provider docs         | Current structured-filter `(.)` means case-insensitive all-words AND, `[.]` means exact phrase, and `(!)` means fuzzy phrase exclusion; `>=`, `<=`, `contains`, and pipe-as-OR inside an A4 structured filter are invalid. The separately excluded beta semantic-search query syntax does define pipe as OR. | [Crustdata filter operator reference](https://docs.crustdata.com/person-docs/search/reference#filter-operator-reference); [Semantic Search guide](https://docs.crustdata.com/guides/person-semantic-search), checked 2026-09-03                                                                         | 2026-09-03      |
| Current primary provider docs         | Autocomplete supplies provider-indexed suggestion values for an allowlisted subset and requires a selected `value` to be sent back verbatim; `VP` and `vp` can be distinct. Company Identify resolves an ambiguous name/domain to provider IDs. Neither is called by A4.                                     | [Crustdata autocomplete](https://docs.crustdata.com/api-reference/person-apis/get-autocomplete-suggestions-for-person-search-fields); [Company Identify](https://docs.crustdata.com/company-docs/identify/introduction), checked 2026-09-03                                                             | 2026-09-03      |
| Current primary provider docs         | Semantic Search is a separate beta request mode/contract on `POST /person/search`, and normalized title is a beta inline field/taxonomy. Both are excluded from `StrategyFiltersV1` for stability; endpoint availability remains account-permission dependent. None is an A4 escape hatch or call.           | [Semantic Search guide](https://docs.crustdata.com/guides/person-semantic-search); [job-title normalization guide](https://docs.crustdata.com/guides/job-title-normalization); [permissions reference](https://docs.crustdata.com/general/permissions), checked 2026-09-03                              | 2026-09-03      |
| Current primary provider docs         | Public pricing lists `/person/search` at 0.03 credits per returned result and Autocomplete as free, while warning that plan/version pricing can vary. A4 calls neither; the selected account's effective terms were not queried.                                                                             | [Crustdata pricing](https://docs.crustdata.com/general/pricing), checked 2026-09-03                                                                                                                                                                                                                     | 2026-09-03      |

### Evidence commands to repeat after a material rebase

```sh
rg --files -g 'AGENTS.md' -g '!node_modules' -g '!**/.next/**'
rg -n '^create (or replace )?function private\.[a-z0-9_]*strategy|insert into app\.strateg' \
  supabase/migrations packages apps
rg -n -i 'crust(data)?' --glob '!docs/**' --glob '!pnpm-lock.yaml' .
rg -n 'SourcingScreen|STRATEGY_FILTERS|SOURCING_RUNS' apps/web/src apps/web/e2e
rg -n 'genericOutboxEventNames|a2OutboxEventNames|a3CompanyBrainOutboxEventNames' \
  packages/contracts apps/workflows
```

The last Crust search currently finds baseline vocabulary only, not a production
search adapter. Public documentation was read without an API key; account
entitlements, indexed values, effective limits, response fixtures, and
account-specific effective commercial terms/cost remain unobserved and belong to
the authorized A5/F5 provider gate.

### Known gaps and assumptions

- Hosted row counts were not queried. P1 starts with a metadata/count-only
  migration preflight for rootless Roles, legacy Strategy versions, cross-scope
  provenance, duplicate Strategy Feedback Events, and active Strategy jobs.
- A current schema-v2 Company Brain with no `legacy_unverified` section/item is a
  valid exact input even when coverage is `partial` or all `unknown`; unknowns
  are not guessed away. A schema-v2 Brain can still contain preserved legacy
  sections after an A3 edit, so any such section blocks A4 generation, approval,
  and A5 readiness until A3 re-research or a CPL edit replaces it. A generated
  Strategy shows the coverage warning and may use only supported Company items
  plus the approved Role Brain. Schema-v1, mixed-v2 legacy, a missing current
  version, or an unavailable read blocks before provider execution.
- The Role Brain may itself have uncovered sections, but exact-current human
  approval is the server-side ratification that permits generation. Generation
  still may not invent facts for uncovered sections.
- Existing Strategy versions, if any exist outside this checkout's evidence, are
  schema-v1 legacy. They remain readable as legacy history and are never silently
  rewritten, auto-approved, or A5-ready.
- “1:1 to Crust params” means each supported provider-neutral semantic leaf has
  one pinned, lossless compilation recipe. It does not mean storing raw Crust
  paths in canonical Strategy state or allowing arbitrary provider JSON.
- Exact account-enabled Crust fields and provider-indexed/autocomplete values are
  an A5 activation gate. A4 stores human/Brain literals normalized by the A4
  contract; it never labels them provider-indexed. A5 may use a provider
  suggestion only when its returned UTF-8 bytes equal the approved literal and
  must otherwise fail before `/person/search`. If A4 normalization can represent
  the returned value, a reasoned edit and reapproval may resolve it; otherwise a
  new schema/mapping decision is required. A5 may not silently rewrite an
  approved Strategy. A4 proves syntactic representability against public
  `2025-11-01` documentation but makes no network request.
- OpenAI model, account entitlement, retention controls, quality threshold, and
  spend ceiling are not inferred from the existing key name. P5 cannot activate
  production execution until the named decisions below close.
- Current app-wide Member access remains the authorization model. A4 does not
  invent assignment-based Role ACLs.

### Current/target classification

| State                   | Meaning in this plan                                                        | Examples                                                                         |
| ----------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Implemented             | Checked code and tests provide live behavior.                               | Role identity, Role Brain approval, A2/A3 AI patterns, shared outbox primitives  |
| Fixture-only/preview    | Deterministic browser state with no product persistence.                    | Current Strategy v3, Filters/Criteria, Run 1–3, candidate names and scores       |
| Precreated but inactive | Physical rows/types exist under default deny without commands or consumers. | Strategy roots/versions/criteria/approvals, expansion and feedback-review tables |
| Target behavior         | Required by PRD/Build Plan but absent.                                      | A4 generation, chat/direct edits, review, exact A5 gate                          |
| Proposed decision       | This plan's implementation choice, subject to P0 review.                    | Schema-v2 shapes, exact event partition, chat tables, compiler mapping contract  |

## Requirements traceability

| Requirement/source | Required behavior                                                                                                | Planned enforcement                                                                                                                                                                 | Primary slice/evidence                        |
| ------------------ | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| V1-SRC-1           | Generate a full Strategy from Brain in one action.                                                               | One protected request captures both exact Brain versions; one fenced worker validates and persists both blocks atomically.                                                          | P1/P2; fake workflow integration + Playwright |
| V1-SRC-3           | Filters and Criteria are separate editable blocks.                                                               | Separate strict schemas, separate UI sections, block-scoped direct edits and proposal diffs.                                                                                        | P0/P2/P3/P4                                   |
| V1-SRC-4           | Titles, companies, locations, tenure, and keywords map to Crust query parameters.                                | Closed semantic Filter AST and the normative mapping table below; every leaf has a single compiler recipe or is rejected.                                                           | P0 contract tests; A5 handoff vectors         |
| V1-SRC-5           | Criteria are readable weighted English and every generated Brain anti-pattern appears as a penalty/hard exclude. | Bounded items, ordinal magnitude, effect discriminator, readable text, exact evidence lineage, generated anti-pattern coverage, and complete hard-exclusion Filter references.      | P0/P1 component, domain, completion tests     |
| V1-SRC-6           | Human review before anything sources.                                                                            | Generation never approves; exact-current append-only approval; protected A5 read fails closed.                                                                                      | P3 pgTAP/application tests                    |
| V1-SRC-10          | Anti-pattern is hard filter where data allows, penalty otherwise.                                                | Hard-exclude criterion must reference compilable exclusion Filter leaf; unsupported/data-ambiguous anti-pattern must be penalty.                                                    | P0 domain/provider conformance tests          |
| V1-SRC-21          | Chat proposes exact block changes and applies only after confirmation.                                           | Durable discriminated turn + exact after-state proposal; dedicated confirm CAS.                                                                                                     | P4 workflow/database/Playwright tests         |
| V1-SRC-22          | CPL chat message becomes reason.                                                                                 | Proposal FK to the normalized originating Member message; confirm copies that exact text, never model prose.                                                                        | P4 pgTAP replay/reason assertions             |
| V1-SRC-23          | Direct edits require a short reason.                                                                             | Server and SQL share the canonical trim + NFC + whitespace-collapse/control-rejection normalizer and require 1–500 Unicode code points on any changed block; no-op creates nothing. | P3 unit/pgTAP/UI tests                        |
| V1-SRC-24          | Every applied edit creates a Feedback Event.                                                                     | One transaction plus partial unique Strategy-edit index; at-least-one from command, at-most-one from constraint.                                                                    | P3/P4 database concurrency tests              |
| V1-SRC-25          | Agent writes only Strategy and refuses diagnostics/performance.                                                  | No mutation ports other than proposal/Strategy; strict refusal taxonomy and prompt/eval cases.                                                                                      | P4/P5 contract/adversarial tests              |
| V1-SRC-27          | Agent knows both Brains, current Strategy/history; explains and pushes back.                                     | Sensitive worker reloads exact full current Brains, current Strategy, and bounded lossless history manifest; grounded evidence is validated before persistence.                     | P4 fake-provider workflow tests               |
| V1-SCR-7 / `2f`    | Version/provenance, two blocks, chat, direct Edit.                                                               | Live independently failing Strategy slot using current shell/design system; all copy localized.                                                                                     | P2–P4 Playwright/component tests              |
| A5 boundary        | Nothing sources with unapproved or stale-approved Strategy.                                                      | Worker-facing protected snapshot plus reusable SQL readiness predicate; future A5 start command must recheck under lock.                                                            | P3 pgTAP contract test; no A5 run             |
| Removed contract   | Never implement Generate from prompt.                                                                            | No route/action/schema-v2 origin/prompt supports it; legacy enum remains physical only for compatibility and is readiness-ineligible.                                               | P0/P1 negative tests                          |

## Scope

### In scope

- Provider-neutral Filters and readable Criteria runtime schemas, validation,
  rendering, provenance, and immutable versions.
- Normative one-to-one mapping from every `StrategyFiltersV1` leaf to documented
  Crustdata Person Search `2025-11-01` fields/operators, plus A5 conformance
  vectors; no request execution.
- Empty Strategy root creation/backfill and schema-v2 forward migration.
- Exact Role/Company/Brain/Strategy scope constraints, locks, checksums, content
  lineage, prompt/AI-run provenance, append-only approvals, and review state.
- Protected active-Member web reads/commands and worker-only fenced generation,
  agent-turn, failure, retry, recovery, and A5-readiness functions.
- Durable generation jobs, chat conversations/messages/grounding, agent turns,
  exact proposals, confirmation/rejection, idempotency, and Feedback Events.
- IDs-only Strategy events, exact A4 outbox ownership, A4 dispatcher/recovery,
  generation and agent Inngest consumers, fake providers, and separately gated
  OpenAI adapters.
- Live Strategy UI on `/roles/[roleId]/sourcing`, controlled states, truthful A5
  preview boundary, localization, accessibility, responsiveness, and E2E tests.
- Schema revision/compatibility, Prisma projection, backup classification, pgTAP,
  docs, operational signals, alerts, and forward-only recovery.

### Non-goals

The Engineer B exclusion is the hard ownership boundary for these non-goals:

A4 must not implement, refactor, query around, or change semantics for:

- candidate publication, contact enrichment, campaign creation or launch;
- outreach copy, sending domains, sending mailboxes, Instantly, or HeyReach;
- messages, replies, Triage, submissions, Slack cards/delivery, or client
  decisions;
- Company suppression writes, suppression policy, or either B-owned suppression
  check;
- any B-owned UI component, protected function, table contract, provider adapter,
  dispatcher event set, or event meaning;
- A5 Crust searches, Sourcing Runs, profile scoring/enrichment, candidate import,
  surfacing, dedupe, suppression-at-surface, tier/result UI, or run recovery;
- A8 feedback-corpus analysis, pre-run learning diffs, feedback reviews, or
  Expand proposals;
- `strategy_expansion_proposals` and `strategy_feedback_reviews`, whose existing
  source/run semantics are not A4 chat semantics;
- “Generate from prompt,” free-form prompt persistence, semantic-search filters,
  or a silent model rewrite of Filters;
- Crunchbase, Clay, provider fallback, hosted provider activation, deployment,
  release, production data, or paid calls.

### Constraints

- PostgreSQL is canonical; browser state, module memory, `/tmp`, and Inngest step
  results are not durable Strategy or proposal state.
- All untrusted boundaries use strict runtime schemas. Unknown fields, schema
  versions, effects, proposal paths, event fields, and provider output fail
  closed.
- Supabase migrations are the only DDL authority. Every schema PR includes
  grants, RLS/default deny, protected functions, pgTAP, Prisma projection, schema
  revision/compatibility, audit, and backup classification.
- Events contain identifiers and controlled schema values only. Brain content,
  Strategy content, chat text, reasons, profile/person data, and credentials never
  enter events or logs.
- Provider calls occur only in `apps/workflows`, after intent commit, and never in
  a database transaction.
- Production has no fake-provider fallback. Missing configuration becomes a
  persisted controlled state.
- UI code uses existing shadcn/product primitives, semantic colour utilities,
  documented type roles, and `apps/web/messages/en.json`; raw wireframe styles
  are not implementation tokens.
- The web page remains a Server Component/data-access boundary with narrow
  Client Component islands. Every Server Action re-authenticates, re-authorizes,
  and revalidates because it is directly callable.
- Fixed local ports and shared Supabase/Inngest/Docker state require serialized
  foundation, workflow, and browser lanes. Stop only processes the slice started.

## Engineer ownership matrix

| Surface/resource                                            | Current owner                                        | A4 minimum contract/change                                                                                                                                                                                                                  | Why B semantics remain unchanged                                                   | Coordination/review                              |
| ----------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------ |
| Strategy aggregate, versions, criteria, approvals           | Engineer A, dormant baseline                         | Activate/correct for A4 only                                                                                                                                                                                                                | No B table/function reads or writes                                                | A + database/security review                     |
| Strategy generation/edit/chat/readiness application modules | Engineer A                                           | New public A-owned use cases and ports                                                                                                                                                                                                      | Imports only public Brain read contracts; exports A5 readiness                     | A package-boundary review                        |
| `/roles/[roleId]/sourcing` top Strategy panel               | Engineer A                                           | Replace fixture Strategy region with live slot                                                                                                                                                                                              | A5 fixture region stays labelled/disabled; B UI untouched                          | A + Design/a11y                                  |
| `feedback_events`                                           | Shared seam; kinds consumed by future A8/B decisions | Narrow `strategy_edit` scope, reason, and uniqueness rules only                                                                                                                                                                             | No change to rejection, client-pass, reply, suppression, or B actor semantics      | A + shared DB/B review                           |
| `app.outbox_events` and generic claim/mark/fail SQL         | Platform/shared infrastructure                       | Reuse unchanged caller-list API                                                                                                                                                                                                             | No new SQL meaning and no B event claimed by A4                                    | Platform + A/B partition review                  |
| `job_runs`, `ai_runs`, `ai_prompt_versions`                 | Platform/shared execution foundation                 | Add A4 capability/detail relationships and inactive prompt rows only                                                                                                                                                                        | Existing A2/A3 capability rows, functions, retries, and prompts unchanged          | Platform + A2/A3 review                          |
| `operator_tasks`                                            | Platform/shared operations                           | Reuse `provider_failure` without duplicating generic dispatch tasks: generic-outbox dead letter reuses/ensures `outbox_event:<expectedOutboxId>`; only A4-native second-preclaim/max-execution terminal paths create `strategy_job:<jobId>` | No B task type/state change and no content                                         | Operations/platform review                       |
| `dispatch-outbox-v1`                                        | Explicitly Engineer B in checked comment             | No edit; keep its current event set byte-for-byte after A4 names are added/excluded                                                                                                                                                         | A4 uses its own exact list/dispatcher                                              | B confirms partition test; A owns new dispatcher |
| A2 and A3 dispatchers                                       | A2/A3 feature owners                                 | No edit and no event-list widening                                                                                                                                                                                                          | Their exact two/one sets remain identical                                          | Regression tests only                            |
| Outbox registry and package exports                         | Shared                                               | Add strict A4 schemas and atomic ownership exclusion                                                                                                                                                                                        | Existing event schemas/names/lanes unchanged                                       | Platform + A/B review in P1/P4                   |
| Workflow composition route and exact registry assertions    | Platform/shared                                      | Register A4 factories and update exact counts/IDs atomically                                                                                                                                                                                | No B function factory/configuration changes                                        | Serialize with workflow/deploy owners            |
| Shared outbox scan wake                                     | Platform/shared                                      | Reuse the existing post-commit `provena/outbox.scan.requested.v1` scheduler with A4 command-returned IDs                                                                                                                                    | No change to scan event or any dispatcher semantics; minute sweep remains fallback | Platform review in P2/P4                         |
| Role-create protected functions                             | Engineer A/A1                                        | Add one Strategy-root insert without changing signature or other effects                                                                                                                                                                    | No B sending/suppression behavior                                                  | A1/database review                               |
| Role Brain/Company Brain tables and commands                | Engineer A/A2/A3                                     | Read exact immutable versions through protected A4 functions                                                                                                                                                                                | A4 never edits or approves a Brain                                                 | A2/A3 contract review                            |
| A5 protected boundary                                       | Future Engineer A/A5                                 | A4 exports exact readiness snapshot/predicate only                                                                                                                                                                                          | No run/candidate/provider state created                                            | A5 owner signs handoff                           |
| Messages catalog/design system                              | Shared frontend                                      | Add A4 copy/tokens only if registered                                                                                                                                                                                                       | No B key changes or component refactor                                             | Frontend/design review                           |
| Schema revision, Prisma, backup classification              | Platform/shared                                      | Advance for A4 tables/columns                                                                                                                                                                                                               | Preserve all existing classifications/relations                                    | Serialize; foundation/recovery gates             |

The dedicated dispatcher conclusion is evidence-driven, not a preference for
more infrastructure. `genericOutboxEventNames` automatically includes every
new registry name not explicitly separately owned, while the consuming function
is labelled B-owned. P1 therefore adds the Strategy generation schema, a frozen
`a4StrategyOutboxEventNames`, its exclusion from the generic derived set, and the
A4 dispatcher/consumer in one coherent change. The generic set after P1 must be
exactly its pre-P1 names; P4 may atomically add the Strategy-agent name to the A4
set. A4 reuses `private.claim_outbox_events` rather than copying neutral SQL.
The B-owned generic dispatcher's current comment literally says “A2/A3 set.” A4
does not edit that B-owned path; Platform/B owns a coordinated comment-only
follow-up to say “separately owned capability sets.” Its factory/configuration and
effective pre-A4 event list must remain byte-for-byte behaviorally unchanged, as
proved by registry tests.

## Sources and decisions

| Question                  | Authority/evidence                                                                                                                                                                                                                                                                                                                                                                                                                           | Decision for A4                                                                                                                                                                                                                                   |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Product behavior          | `docs/BUILD_PLAN.md:176-183`; `docs/PRD.md:83-101,356-364`                                                                                                                                                                                                                                                                                                                                                                                   | One Brain-generated two-block Strategy, human review, chat/direct edits, reasons/Feedback, no prompt generation.                                                                                                                                  |
| A4/A5/A8 boundary         | `docs/BUILD_PLAN.md:185-195,212-216`                                                                                                                                                                                                                                                                                                                                                                                                         | Define readiness and mapping contract only; no run, candidate, provider request, repeat-run feedback review, or Expand behavior. A5 owns those latter two; A8 retains broader learning and optimization.                                          |
| A/B ownership             | `docs/BUILD_PLAN.md:24-35`                                                                                                                                                                                                                                                                                                                                                                                                                   | Strategy/Crust-search contract is A; all named B surfaces above are excluded.                                                                                                                                                                     |
| UI composition            | Screen `2f` composition/build notes in `docs/design_handoff_provena_os/Provena OS Wireframes.dc.html:347-357`; current shell/routes/localized-copy evidence in `docs/design_handoff_provena_os/README.md:66-111`                                                                                                                                                                                                                             | Preserve `2f` composition, but current live/preview truth and error states override illustrative fixture data.                                                                                                                                    |
| Colour/type/copy          | `docs/COLOUR_SYSTEM.md:3-23`; `docs/TYPOGRAPHY.md:3-29`; `docs/LOCALIZATION.md:3-25`                                                                                                                                                                                                                                                                                                                                                         | Semantic utilities, registered type roles, 16px narrow inputs, localized visible/a11y copy.                                                                                                                                                       |
| Package direction         | `docs/TYPESCRIPT_ARCHITECTURE.md:70-87,123-168,207-221`                                                                                                                                                                                                                                                                                                                                                                                      | Domain pure; application owns use cases/ports; database/integrations adapt; apps compose public exports; testkit never reaches production.                                                                                                        |
| Database authority        | [ADR 0001](../adr/0001-supabase-sql-migrations.md); `docs/SUPABASE_IMPLEMENTATION.md`                                                                                                                                                                                                                                                                                                                                                        | Forward SQL + pgTAP + Prisma + revision + compatibility + backup in the same schema slice.                                                                                                                                                        |
| Dormant baseline          | [ADR 0006](../adr/0006-precreated-v1-schema-baseline.md)                                                                                                                                                                                                                                                                                                                                                                                     | Table presence is not activation; evolve insufficient assumptions rather than weakening validation.                                                                                                                                               |
| Deployment/secrets        | [ADR 0002](../adr/0002-vercel-deployment-topology.md); [ADR 0003](../adr/0003-provider-credential-storage.md)                                                                                                                                                                                                                                                                                                                                | AI adapter and key stay workflow-only; web never imports execution adapter or reads provider key.                                                                                                                                                 |
| Durable handoff           | [ADR 0005](../adr/0005-transactional-outbox-dispatch.md); `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md:131-180`                                                                                                                                                                                                                                                                                                                                | Job/outbox first, exact event ownership, one-minute recovery, idempotent consumer and fenced completion.                                                                                                                                          |
| Inngest terminal recovery | Checked A3 handler `apps/workflows/src/inngest/generate-company-brain.ts:51-64`; [Inngest failure-handler reference](https://www.inngest.com/docs/reference/typescript/v4/functions/handling-failures); [single-run rerun](https://www.inngest.com/docs/platform/manage/rerun-function-runs), checked 2026-09-03                                                                                                                             | `onFailure` is a separate derived run: fence with the failed main run from `event.data.run_id`, never the handler's own `runId`; an approved operator reruns only the exact failed derived handler run.                                           |
| A2/A3 planning precedents | `docs/plans/a2-role-brain.md:223-264,635-742`; `docs/plans/a3-company-brain.md:466-536,980-1133,1317-1377`                                                                                                                                                                                                                                                                                                                                   | Reuse exact-current approval and immutable lineage from A2 plus A3's stronger leases/fencing/recovery and evidence format; do not copy their product schemas, tools, or dispatch ownership.                                                       |
| Filter boundary           | `docs/DATABASE_ARCHITECTURE.md:358-391`; `docs/INTEGRATION_API_READINESS.md:2056-2071`                                                                                                                                                                                                                                                                                                                                                       | Provider-neutral validated AST in Strategy; exact compiled vendor query belongs to A5 Sourcing Run.                                                                                                                                               |
| Crust search contract     | [Person Search reference](https://docs.crustdata.com/person-docs/search/reference); [autocomplete](https://docs.crustdata.com/api-reference/person-apis/get-autocomplete-suggestions-for-person-search-fields); [Semantic Search](https://docs.crustdata.com/guides/person-semantic-search); [title normalization](https://docs.crustdata.com/guides/job-title-normalization); [permissions](https://docs.crustdata.com/general/permissions) | Pin mapping manifest to `2025-11-01`; explicit groups/operators; no pipes, semantic-search/title-normalization escape hatch, silent value substitution, or guessed entitlement.                                                                   |
| AI output/data controls   | Checked A2/A3 adapters; [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs); [GPT-5.6 Terra model](https://developers.openai.com/api/docs/models/gpt-5.6-terra); [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data)                                                                                                                                                   | Foreground Responses, strict JSON Schema, no tools, `store:false`, no SDK retry, explicit timeout; P5 pins the `gpt-5.6-terra` candidate and bounded outputs while account entitlement, quality, retention, and spend remain activation blockers. |
| Next web boundary         | Installed Next 16.3.3 docs: `apps/web/node_modules/next/dist/docs/01-app/02-guides/data-security.md:277-399`; `apps/web/node_modules/next/dist/docs/01-app/02-guides/forms.md:7-10`; `apps/web/node_modules/next/dist/docs/01-app/01-getting-started/10-error-handling.md:20-25`; `apps/web/node_modules/next/dist/docs/03-architecture/accessibility.md:1-34`                                                                               | Server-only minimal DTO loader, independently handled expected errors, runtime form validation, aria-live/focus/contrast/reduced-motion coverage.                                                                                                 |

### Explicit source conflicts and resolutions

| Conflict                                                                                                                                                                                       | Resolution                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Baseline enum/column still permits `prompt_generated` and `generation_prompt`; current PRD explicitly removed Generate from prompt.                                                            | Keep the enum label/legacy column physically for mixed-version safety, but schema-v2 checks and every A4 command reject that source and require `generation_prompt IS NULL`. Legacy prompt versions are never A5-ready.                                                                                                                                           |
| Baseline makes Company Brain version nullable; A4 objective requires both Brains.                                                                                                              | Schema-v2 requires exact Role and Company Brain versions. Legacy schema-v1 rows may remain nullable/read-only.                                                                                                                                                                                                                                                    |
| Baseline criteria force a weight on hard exclusions and its label check cannot express the PRD's “heavy” penalty.                                                                              | Forward migration makes weight/label nullable and schema-v2 rules require both null for `hard_exclude`; positive/penalty use magnitude 1–3 with effect-sensitive derived labels (`penalty/3 = heavy`). Legacy rows are grandfathered.                                                                                                                             |
| Current official Person Search pages conflict on `(.)` fuzzy/regex/all-words semantics and pipe syntax; the dedicated endpoint reference is the specialized source but not unanimous evidence. | Normatively pin A4 vectors to the dedicated `2025-11-01` reference, never emit pipe syntax, and use explicit `any` groups. P0 records the conflict; A5 production activation requires current provider clarification or approved non-PII contract evidence for behavior beyond the pages' common subset. Never relax or silently reinterpret an approved mapping. |
| Wireframe shows fixture runs/candidates and reviewed Strategy as if real; checked route has no Strategy persistence.                                                                           | Live Strategy data replaces only the top panel. Below it is visibly labelled sample/unavailable and non-mutating until A5.                                                                                                                                                                                                                                        |
| Generic dispatcher publishes all non-A2/A3 names but is labelled B-owned.                                                                                                                      | Add an A4-owned exact dispatcher and atomically exclude A4 names from generic. Do not edit the B dispatcher implementation or widen A2/A3.                                                                                                                                                                                                                        |
| A3 is the quality bar but its Company-only singleton outbox and public-web research are not A4 requirements.                                                                                   | Reuse its fenced job/provenance/recovery patterns, not its dispatcher ownership, tools, prompt, schema, or refresh behavior.                                                                                                                                                                                                                                      |

## Architecture and contract impact

| Surface                  | Current behavior                                        | Intended A4 change                                                               | Compatibility/failure concern                                                  |
| ------------------------ | ------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Product/domain           | No Strategy module; UI constants imply reviewed v3.     | Strict Strategy content, review/readiness, edit/proposal decisions.              | Unsupported/legacy content stays visible but unavailable, never coerced.       |
| Data/migrations          | Dormant incomplete baseline; Roles can be rootless.     | Additive schema-v2, root backfill/create, jobs/chat/proposals/sources/functions. | Preflight hosted unknowns; no destructive rewrite/down migration.              |
| API/events/serialization | No Strategy events; generic would auto-own a new one.   | Two strict IDs-only A4 events and exact A4 partition.                            | Registry/exclusion/consumer must land atomically.                              |
| UI/copy/accessibility    | Entire Sourcing screen fixture-backed client component. | Server-loaded live Strategy slot and narrow client edit/chat islands.            | Strategy failure must not crash or legitimize A5 fixtures.                     |
| Providers/workflows      | A2/A3 OpenAI only; no Strategy consumer.                | Fake-first generation/agent workers, then gated OpenAI adapters.                 | Missing key/failure persisted; no fake in production; no Crust call.           |
| Config/security/privacy  | `OPENAI_API_KEY` workflow-only; no Strategy grants.     | Reuse key boundary; least-privilege protected functions/default deny.            | Brain/chat content private and absent from event/log/step outputs.             |
| Operations/observability | Generic outbox and A3 recovery/usage patterns exist.    | A4 job/outbox recovery, safe metrics, usage/cost evidence, alerts.               | Shared finalizers do not terminalize linked jobs, so A4 recovery is mandatory. |
| Future A5 handoff        | No exact approved Strategy read exists.                 | Worker-protected exact-current readiness snapshot and internal SQL predicate.    | Informational read is not TOCTOU-safe; A5 must recheck in its transaction.     |

### Current architecture

```mermaid
flowchart LR
  B[Browser /roles/:roleId/sourcing] --> P[Member-guarded page]
  P --> F[Client SourcingScreen]
  F --> C[Static Strategy, runs, candidates]
  L[Role layout] --> RI[Protected Role identity read]
  L --> RA[Protected Role Brain approval read]
  RA --> H[Navigation-only tab gate]
  D[(Dormant Strategy tables)] -. no command/read/consumer .- F
  O[(Outbox)] --> G[B-owned generic dispatcher]
  O --> A2[A2 exact dispatcher]
  O --> A3[A3 exact dispatcher]
```

### Target architecture

```mermaid
flowchart LR
  UI[Live Strategy slot + edit/chat islands] --> WA[Authenticated Server Actions]
  UI --> WR[Server-only Strategy DTO loader]
  WA --> APP[Strategy application commands/ports]
  WR --> APP
  APP --> DB[Protected A4 SQL adapters]
  DB --> PG[(PostgreSQL canonical state)]
  PG --> J[Job + IDs-only outbox intent]
  J --> D4[A4 exact outbox dispatcher + recovery]
  D4 --> IG[generate-strategy-v1]
  D4 --> IC[respond-to-strategy-message-v1]
  IG --> OA[Strategy generator port: unavailable or OpenAI]
  IC --> OB[Strategy agent port: unavailable or OpenAI]
  OA --> FC[Fenced validate + CAS completion]
  OB --> FC
  FC --> PG
  PG --> AP[Append-only approval + exact readiness]
  AP --> A5[Future A5 start transaction]
  A5 -. not implemented in A4 .-> CR[Crust compiler/request]
```

### Proposed package and component responsibilities

| Boundary                             | Responsibility                                                                                                                                                                                                                                                      | Must not own                                                            |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `packages/contracts`                 | Strict Strategy generation/chat outputs and IDs-only event schemas; versioned data-only Crust path/operator manifest, mapping ID, and golden input/expected-wire fixture schemas in `strategy-crustdata`; browser-safe DTO schemas only through the browser export. | Provider SDK/client, database rows, executable network behavior.        |
| `packages/domain`                    | Provider-neutral Filters/Criteria, normalization, content hash input, hard-exclusion rules, edit/no-op/CAS decisions, readiness projection.                                                                                                                         | Prisma, Next, OpenAI, Crust paths/wire types, environment.              |
| `packages/application`               | `requestStrategyGeneration`, worker orchestration, reads, direct edit, chat submit/confirm/reject, approval, readiness ports/error taxonomy.                                                                                                                        | SQL, Inngest, SDKs, React.                                              |
| `packages/database`                  | Exact protected-function wrappers, strict row mapping, web/worker runtime exposure, compatibility revision.                                                                                                                                                         | Product decisions, provider calls.                                      |
| `packages/integrations/src/strategy` | P1/P4 production-safe unavailable generator/agent sentinels; P5 foreground OpenAI Responses request/response conversion and typed provider errors.                                                                                                                  | Persistence, approval, proposal confirmation, Crust, or fake selection. |
| `packages/testkit`                   | Synthetic Brain/Strategy builders and deterministic fake generation/agent providers.                                                                                                                                                                                | Any production import.                                                  |
| `apps/workflows`                     | A4 dispatcher/recovery, consumers, sensitive step composition; P1/P4 always route-wire unavailable sentinels while test factories inject fakes, and P5 selects OpenAI only behind the exact gates.                                                                  | Web UI and B functions.                                                 |
| `apps/web`                           | Server-only DTO loader/actions, live Strategy slot, narrow interactive editors/chat, truthful A5 boundary.                                                                                                                                                          | Provider key/SDK, durable client-only state.                            |
| `supabase`                           | Canonical DDL, protected commands, default deny, grants, RLS, CAS, audits, pgTAP.                                                                                                                                                                                   | Provider calls.                                                         |

### Invariants

- PostgreSQL is the only durable Strategy/job/conversation/proposal/readiness
  source.
- One Role has one Strategy root; a root can have zero or more immutable versions.
- A schema-v2 Strategy version names one exact Strategy/Role/Company, exact Role
  Brain version, exact Company Brain version, parent version, content checksum,
  creation channel, initiator, and optional AI run.
- Role Brain exact-current approval is a server-side precondition for generation,
  editing, chat mutation, approval, and A5 readiness.
- A current Company Brain schema 2 with no `legacy_unverified` section/item is
  required. Explicit supported/unknown coverage is data; schema 1, mixed-v2
  legacy, missing, or unreadable content is not an A4 input.
- AI output never becomes reviewed because it validated or persisted.
- Approval names one immutable exact version and is append-only.
- Any new current Strategy version preserves the older approved pointer, thereby
  relocking exact-current approval.
- Any change to current Role Brain or Company Brain makes A5 readiness false even
  when Strategy current/approved pointers still match.
- Generation and agent work reload sensitive content inside one non-exporting
  workflow step and can persist only through validated, claim-token-fenced
  application commands. That step returns only IDs/controlled status/counts to
  Inngest; Brain, Strategy, chat, and provider output never become step output.
- Chat reads both full current Brains plus Strategy history but mutates only
  Strategy conversation/proposal/versions. It has no candidate, feedback corpus,
  run, pipeline, suppression, outreach, or B port.
- A proposal is durable, exact-base, checksum-bound, and non-mutating until an
  explicit confirm command.
- A repeated delivery or confirmation is replayed; stale work cannot overwrite a
  new pointer or create a second Feedback Event.
- Each applied human correction has one bounded reason, one new version, and
  exactly one `strategy_edit` Feedback Event in the same transaction.
- No-op/rejected/stale work creates no version, approval, or Feedback Event.
- Events, logs, audits, traces, and operator alerts contain identifiers, counts,
  hashes, controlled status/error codes, and timings only—not content or people.
- Provider calls occur after commit and outside transactions. No A4 path calls
  Crustdata, Instantly, HeyReach, Slack, Clay, Crunchbase, or any B command.
- Missing provider configuration and all provider failures are controlled
  persisted states; production never substitutes a fake.
- Fixture data is either removed from the live Strategy panel or explicitly
  labelled as unsaved preview with all mutations disabled.

### Failure and degraded behavior

Failure is persisted and visible; it never becomes alternate content. Missing or
legacy Brain input blocks intent, provider/configuration problems produce
controlled job states, stale completion cannot move a pointer, and unapproved or
unsupported Strategy content never crosses the A5 seam. The exhaustive state,
retry, recovery, and ownership matrix is in
[Failure, degraded mode, retry, and recovery](#failure-degraded-mode-retry-and-recovery).

## Canonical Strategy content and Crustdata handoff

### `StrategyFiltersV1`

The canonical runtime schema is a strict, depth- and count-bounded semantic AST:

```ts
type StrategyFiltersV1 = Readonly<{
  schemaVersion: 1;
  root: StrategyBooleanGroupV1;
  hardConstraints: readonly StrategyHardConstraintV1[];
}>;

type StrategyHardConstraintV1 =
  StrategyFilterLeafV1 | StrategySameEmploymentHardConstraintV1;

type StrategyBooleanGroupV1 = Readonly<{
  id: FilterKey;
  kind: "all" | "any";
  children: readonly (
    | StrategyBooleanGroupV1
    | StrategySameEmploymentGroupV1
    | StrategyFilterLeafV1
  )[];
}>;

type StrategySameEmploymentGroupV1 = Readonly<{
  id: FilterKey;
  kind: "same_employment";
  scope: "current" | "past" | "any";
  predicate: StrategyEmploymentPredicateGroupV1;
}>;

type StrategySameEmploymentHardConstraintV1 = Readonly<{
  id: FilterKey;
  kind: "same_employment_hard";
  scope: "current" | "past" | "any";
  predicate: StrategyEmploymentPredicateGroupV1;
  hardLeafIds: readonly FilterKey[];
}>;

type StrategyEmploymentPredicateGroupV1 = Readonly<{
  id: FilterKey;
  kind: "all" | "any";
  children: readonly (
    StrategyEmploymentPredicateGroupV1 | StrategyEmploymentFilterLeafV1
  )[];
}>;

type StrategyFilterLeafV1 =
  | Readonly<{
      id: FilterKey;
      kind: "text";
      field: StrategyTextFieldV1;
      match: "all_words" | "phrase";
      polarity: "include" | "exclude";
      value: string;
    }>
  | Readonly<{
      id: FilterKey;
      kind: "set";
      field: StrategySetFieldV1;
      polarity: "include" | "exclude";
      values: readonly string[];
    }>
  | Readonly<{
      id: FilterKey;
      kind: "integer_bound";
      field: "current_company_headcount";
      comparison: "gt" | "gte" | "lt" | "lte";
      value: number;
    }>
  | Readonly<{
      id: FilterKey;
      kind: "tenure_months";
      field: "current_role_tenure";
      comparison: "gt" | "gte" | "lt" | "lte";
      months: number;
    }>
  | Readonly<{
      id: FilterKey;
      kind: "radius";
      field: "person_location";
      relation: "within" | "outside";
      center:
        | Readonly<{ kind: "label"; value: string }>
        | Readonly<{
            kind: "coordinates";
            latitude: number;
            longitude: number;
          }>;
      radiusKm: number;
    }>
  | Readonly<{
      id: FilterKey;
      kind: "boolean";
      field: "current_role_is_primary";
      value: true;
    }>;

type StrategyEmploymentFilterLeafV1 = StrategyFilterLeafV1 &
  Readonly<{ field: StrategyEmploymentFieldV1 }>;

type StrategyEmploymentFieldV1 =
  | "current_title"
  | "past_title"
  | "any_title"
  | "current_company_name"
  | "past_company_name"
  | "any_company_name"
  | "current_company_domain"
  | "past_company_domain"
  | "any_company_domain"
  | "current_company_industry"
  | "past_company_industry"
  | "any_company_industry"
  | "current_company_type"
  | "current_company_headcount"
  | "current_role_tenure"
  | "current_role_is_primary";
```

Validation is exact:

- objects are strict; no unknown properties or raw provider path/operator;
- keys are stable normalized `[a-z][a-z0-9_]{0,63}`, unique across the tree;
- root/group children are 1–20, maximum depth is 4, and total leaves across
  `root` plus every hard-constraint clause are 1–40;
- `hardConstraints` has 0–20 clauses and at most 20 logical hard leaves. Each
  clause is either one document-level leaf or a `same_employment_hard` group;
  every clause is compiled as a top-level conjunction alongside `root`, and its
  IDs cannot occur in `root`. Every `exclude` polarity and `radius.outside` leaf
  must live here, never below `any`;
- `same_employment.predicate` is a bounded positive `all`/`any` subtree over
  2–20 scoped employment leaves/groups whose explicit field scope equals the
  wrapper `scope`. Negative-polarity leaves and cross-scope children reject.
  Thus `(title contains SDR OR BDR) AND company headcount <500` is representable
  against one employment row. A document `all` may not contain two independent
  branches for the same employment scope; they must be one `same_employment`
  group. Cross-record conjunction is not expressible in V1;
- `same_employment_hard` is the correlated eligibility form. It has a positive
  1–20-leaf predicate and 1–20 unique `hardLeafIds` resolving inside that
  predicate. Every referenced leaf has only `all` ancestors, so it cannot be
  rescued by a nested alternative; non-referenced leaves may sit below `any` to
  express context such as `(title is SDR or BDR) and headcount < 500`. A positive
  employment-scoped hard leaf cannot be a flat clause: it must use this group.
  When one exists for a scope, no root branch or other hard clause may contain a
  positive employment predicate for that scope; all such intent belongs in the
  one correlated group. Negative document-level employment exclusions remain
  flat and are never mixed into a same-record predicate. This deliberately
  rejects any shape whose same-record meaning the documented Crust Boolean
  semantics cannot prove;
- normalized text is trim-stable Unicode, 1–200 code points; set lists are 1–25.
  Preserve each A4 human/Brain literal after trim plus NFC; reject duplicates
  only by exact post-normalization equality and sort canonically by UTF-8 byte
  sequence. Case variants such as provider-documented `VP` and `vp` remain
  distinct. These literals are syntactically compilable, not claimed to be
  provider-indexed. Never rewrite stored/emitted spelling or case, except
  normalized bare domains are lower-case. If future A5 obtains an Autocomplete
  suggestion, it may use it only when its UTF-8 bytes exactly equal the approved
  canonical literal. A differing value fails closed: use a reasoned A4 edit and
  reapproval only if the A4 normalization can represent it, otherwise review a
  new schema/mapping. A5 never substitutes it;
- headcount is an integer `1..10_000_000`; tenure is an integer `0..600`
  months; radius is `1..500` km with either a 1–200-code-point full location
  label or valid latitude/longitude rounded to at most six decimal places. The
  precision bound keeps TypeScript and PostgreSQL canonical JSON/checksums
  identical while retaining sub-metre resolution. AI generation may emit
  coordinates only when an exact Brain structured value contains the same
  numeric pair. A direct
  mechanical edit may accept operator-entered coordinates as human-authored. An
  agent proposal may use them only when the exact normalized latitude/longitude
  pair occurs in its originating Member message (or exact Brain structured
  source); citation alone is insufficient, otherwise it must use a label. The
  model never geocodes;
- `text.exclude` permits only `phrase`, because Crust `(!)` negates a phrase but
  is not the logical inverse of multiword `(.)`;
- country/region/city values are full human labels; domains are lower-case bare
  domains with no scheme/path; exact provider IDs never enter this schema;
- no empty root, unconstrained match-all, raw date, remote flag, semantic-search
  query, regex, pipe syntax, beta normalized-title field, cursor, sort, limit, or
  provider projection is accepted.
- `same_employment` says explicitly that its nested positive predicate applies to
  one employment record in the named current/past/any scope; the deterministic renderer says so.
  The schema does not express “worked at X and Y in different jobs,” because that
  requires Crust `all_of`; cross-record history stays a Criterion until a
  separately reviewed semantic node is added.

`StrategyTextFieldV1` is the closed set
`current_title | past_title | any_title | headline | profile_summary |
current_role_description | skill`. `StrategySetFieldV1` is the closed set
`current_title | past_title | any_title | current_company_name |
past_company_name | any_company_name | current_company_domain |
past_company_domain | any_company_domain | current_company_industry |
past_company_industry | any_company_industry | current_company_type |
person_country | person_region | person_city`.

Top-level/nested `all`/`any` are document Boolean groups;
`same_employment` is an explicit business-semantic group. A5 must preserve it and
`same_employment_hard` exactly and may not flatten either.
`StrategyEmploymentFilterLeafV1` is the subset of
title/company/headcount/tenure/primary-role leaves; its field scope must match
the enclosing group. The compiler emits one outer `and` containing the compiled
root plus every hard-constraint leaf or correlated group, so an OR branch can
never rescue a profile that violates a referenced hard exclusion and an
employment hard constraint cannot accidentally match a different concurrent
employment row.

### Normative one-to-one Crustdata mapping

The A4 mapping contract ID is
`crust-person-search-2025-11-01.strategy-filters-v1`. “Provider-neutral” means
the stored `field` is a Provena concept; “one-to-one” means the table below is
total and deterministic for every accepted leaf. A4 P0 publishes golden
conformance vectors; A5 owns the production compiler and network call.

| A4 semantic field/operation                          | Exact Crustdata `2025-11-01` path/operator                                                  | Deterministic rule and caveat                                                                                                                                                                         |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `current_title`, text all-words                      | `experience.employment_details.current.title` + `(.)`                                       | One leaf/one condition. `(.)` is all query words in any order, not regex.                                                                                                                             |
| `past_title`, text all-words                         | `experience.employment_details.past.title` + `(.)`                                          | Same, past scope only.                                                                                                                                                                                |
| `any_title`, text all-words                          | `experience.employment_details.title` + `(.)`                                               | Any employment row.                                                                                                                                                                                   |
| Any title, text phrase                               | Same scoped path + `[.]`                                                                    | Case-insensitive contiguous exact phrase.                                                                                                                                                             |
| Any title, text exclude phrase                       | Same scoped path + `(!)`                                                                    | Document-level negative; never nested inside `all_of`.                                                                                                                                                |
| Any title, exact set include/exclude                 | Same scoped path + `in` / `not_in`                                                          | Emit one trim/NFC-preserved A4-literal list; set semantics are any-of. A5 must preflight provider value validity.                                                                                     |
| `current_company_name`                               | `experience.employment_details.current.company_name` + `in`/`not_in`                        | Names can be ambiguous; always emit the exact approved literal. A5 may use Identify only to validate or propose a reasoned A4 edit; it never compiles/substitutes a provider ID.                      |
| `past_company_name` / `any_company_name`             | `.past.company_name` / `.company_name` + `in`/`not_in`                                      | Scope remains explicit.                                                                                                                                                                               |
| `*_company_domain`                                   | Corresponding `.company_website_domain` + `in`/`not_in`                                     | Bare domain only. Prefer domain over ambiguous name.                                                                                                                                                  |
| `*_company_industry`                                 | Corresponding `.company_industries` + `in`/`not_in`                                         | Emit exact A4 literals. A5 entitlement/value preflight is required; use a supported Autocomplete value only on byte equality.                                                                         |
| `current_company_type`                               | `experience.employment_details.current.company_type` + `in`/`not_in`                        | Emit exact A4 literals; A5 must prove the selected-account vocabulary or fail before search.                                                                                                          |
| `current_company_headcount gt/gte/lt/lte`            | `experience.employment_details.current.company_headcount_latest` + `>` / `=>` / `<` / `=<`  | Preserve strictness exactly: PRD “under 500” is `< 500`, never `=< 500`. Separate lower/upper leaves form a range.                                                                                    |
| `person_country`                                     | `basic_profile.location.country` + `in`/`not_in`                                            | Full country name, not ISO-3.                                                                                                                                                                         |
| `person_region`                                      | `basic_profile.location.state` + `in`/`not_in`                                              | Full state/region label.                                                                                                                                                                              |
| `person_city`                                        | `basic_profile.location.city` + `in`/`not_in`                                               | One set leaf emits one condition; list values are alternatives.                                                                                                                                       |
| `person_location within/outside`, label center       | `professional_network.location.raw` + `geo_distance` / `geo_exclude`                        | Exact value is `{location:label,distance:radiusKm,unit:"km"}`; Crust performs its documented server-side resolution. A4 makes no geocoder call.                                                       |
| `person_location within/outside`, coordinate center  | Same path/operators                                                                         | Exact value is `{lat_lng:[latitude,longitude],distance:radiusKm,unit:"km"}`; order is latitude then longitude. Grounding rule above prevents model-invented coordinates.                              |
| `current_role_tenure gte/gt N months`                | `experience.employment_details.current.start_date` + `=<` / `<`                             | Freeze UTC `asOfDate`; subtract N calendar months and clamp the original day to the target month's last valid day; inclusive/exclusive strictness is preserved on the reversed start-date comparison. |
| `current_role_tenure lte/lt N months`                | Same path + `=>` / `>`                                                                      | Same clamped UTC boundary with exact inclusive/exclusive reversal. Golden-test all four comparisons plus leap/month ends. Do not use floored `years_at_company_raw`, which resets on promotion.       |
| `headline` keyword                                   | `basic_profile.headline` + `(.)`/`[.]`/`(!)`                                                | Match/polarity selects the documented operator.                                                                                                                                                       |
| `profile_summary` keyword                            | `basic_profile.summary` + `(.)`/`[.]`/`(!)`                                                 | Filterable but absent from Search output; A5 may not cite it as scoring evidence without later enrich.                                                                                                |
| `current_role_description` keyword                   | `experience.employment_details.current.description` + `(.)`/`[.]`/`(!)`                     | Current role only.                                                                                                                                                                                    |
| `skill` keyword                                      | `skills.professional_network_skills` + `(.)`/`[.]`/`(!)`                                    | Filterable but absent from Search output.                                                                                                                                                             |
| `current_role_is_primary=true`                       | `experience.employment_details.current.is_default` + `=` true                               | Add only when the Strategy explicitly means primary concurrent role.                                                                                                                                  |
| document group `all` / `any`                         | Crust group `and` / `or`                                                                    | Preserve nesting/order; never encode OR with pipes. Validator prevents an ambiguous same-scope employment conjunction.                                                                                |
| `same_employment` positive predicate                 | Recursively map `all`/`any` to Crust `and`/`or` over matching scoped employment paths       | The wrapper invokes the documented same-nested-element rule while preserving nested alternatives. Never emit `all_of`; negative/cross-record intent rejects.                                          |
| `same_employment_hard` correlated eligibility clause | Same recursive wire group as `same_employment`; `hardLeafIds` are Provena-only and stripped | Compile the complete correlated predicate once as a top-level conjunct. Only unavoidable referenced leaves are hard exclusions; contextual alternative leaves remain ordinary targeting intent.       |
| top-level `hardConstraints`                          | One outer Crust `and` condition per scalar leaf or correlated group                         | Compile beside the root, never inside its `or`; a referenced hard exclusion is therefore mechanically ineligible.                                                                                     |

The conformance function is total over
`(StrategyFiltersV1, {asOfDate: YYYY-MM-DD})`. It strips Provena IDs and emits
only these documented wire shapes; P0 golden vectors compare the full JSON, not
just field names:

```json
{"field":"<mapped-path>","type":"(.)|[.]|(!)","value":"<text>"}
{"field":"<mapped-path>","type":"in|not_in","value":["<value>"]}
{"field":"<mapped-path>","type":">|=>|<|=<","value":123}
{"field":"experience.employment_details.current.start_date","type":">|=>|<|=<","value":"YYYY-MM-DD"}
{"field":"professional_network.location.raw","type":"geo_distance|geo_exclude","value":{"location":"Toronto, Ontario, Canada","distance":50,"unit":"km"}}
{"field":"professional_network.location.raw","type":"geo_distance|geo_exclude","value":{"lat_lng":[0,0],"distance":50,"unit":"km"}}
{"op":"and|or","conditions":[{"field":"<mapped-path>","type":"=","value":true}]}
{"op":"and","conditions":[{"op":"or","conditions":[{"field":"basic_profile.location.country","type":"in","value":["Canada"]},{"field":"basic_profile.location.country","type":"in","value":["United States"]}]},{"field":"experience.employment_details.current.title","type":"not_in","value":["Account Executive"]}]}
```

Every angle-bracket placeholder resolves only through the closed mapping table. The
date is derived from the explicit A5 run `asOfDate`, not wall-clock time inside
the compiler. A5 owns the surrounding request parameters (`fields`, stable
`sorts`, `limit`, and later `cursor`) and persists that exact request/compiler
context on the Sourcing Run; A4 neither chooses nor sends them. No accepted leaf
may compile to zero or multiple implicit conditions. A range is intentionally
two explicit leaves and therefore two visible conditions.

Golden vectors include root-only `all`, root-only `any`, no hard constraints,
one and multiple hard constraints, same-employment current/past/any, and the
correlated hard form `((SDR OR BDR) AND headcount <500)` with only headcount
named in `hardLeafIds`. They reject the same scope split between root and hard
clauses, a positive flat employment hard leaf, hard IDs below `any`, and a
cross-history conjunction. They also cover the OR-rescue case above, an exact
set containing both `VP` and `vp`, strict
headcount `<500`, all four tenure bounds, label/coordinate radii, and rejection
of ungrounded generated coordinates. They
compare full wire JSON and prove every scalar/correlated hard clause remains a
top-level conjunct without losing same-record correlation, case-distinct values,
or strictness.

A4 deliberately does not support these as Filters:

- “remote” without explicit geography: no stable documented Person Search field;
- top-level semantic search or normalized-title beta fields;
- whole-company tenure inferred across promotions; the V1 leaf is current-role
  tenure and says so;
- a company provider ID or Company Identify response;
- data not documented in the pinned public Person Search contract.

The generator/agent must put an unsupported but useful preference into Criteria
as a penalty/positive signal or explain why it cannot be a hard Filter. It must
never invent a vendor condition. A5 must validate the exact mapping ID, Filters
schema version, current provider API version, enabled `/person/search` endpoint,
key permission, and effective rate limit before compiling/calling. The documented
`/account/endpoints` response proves endpoint/response-field/RPM access; it does
not prove every filter field's indexed values, and Autocomplete is both
allowlisted and incomplete relative to Search paths. A5 therefore uses reviewed
Autocomplete fixtures only where supported and treats current/past/any vocabulary
equivalence as unverified until proven. An unknown version, invalid literal, or
unproved account gate returns a controlled non-call outcome requiring an A4 edit
and reapproval when canonical content must change.

### `StrategyCriteriaV1`

```ts
type StrategyCriteriaV1 = Readonly<{
  schemaVersion: 1;
  items: readonly Readonly<{
    id: CriterionKey;
    label: string;
    description: string;
    effect: "positive" | "penalty" | "hard_exclude";
    magnitude: 1 | 2 | 3 | null;
    weightLabel: "low" | "medium" | "high" | "heavy" | null;
    hardConstraintFilterIds: readonly FilterKey[];
  }>[];
}>;
```

Rules:

- 1–20 items, stable unique keys, contiguous `0..n-1` ordinals;
- label 1–120 and description 1–500 normalized code points, readable prose, no
  executable/provider syntax;
- positive/penalty require magnitude `1|2|3`. The accessible display label is
  effect-sensitive and derived, never model-authored: positive maps
  `1=low,2=medium,3=high`; penalty maps `1=low,2=medium,3=heavy`;
- `hard_exclude` has null magnitude/label and one or more unique Filter IDs, all
  resolving either to scalar `filters.hardConstraints` leaves or to the
  `hardLeafIds` leaves inside a correlated hard clause in the same content
  snapshot;
- across all `hard_exclude` criteria, the referenced-ID union equals the complete
  logical hard-leaf set (all scalar hard-clause IDs plus every correlated
  `hardLeafIds` entry), and each leaf appears exactly once. Context leaves inside
  a correlated clause are not hard merely because they establish same-record
  meaning. Empty hard constraints therefore require zero hard-exclude criteria,
  and a mechanical exclusion can never be hidden from the readable rubric;
- hard exclusion is a mechanical eligibility rule, never an infinite/heavy
  score. A non-compilable anti-pattern must use `penalty`;
- at least one positive criterion exists; a generated criterion/filter must have
  at least one validated exact Brain item source;
- on `brain_generation`, every exact pinned Role Brain `anti_pattern` item must be
  the source of at least one `penalty` or `hard_exclude` criterion. A generated
  hard exclude additionally references its compilable exclusion Filter. Missing
  coverage rejects the entire output; later direct/confirmed human edits may
  intentionally change/remove it only through their required reason/source and
  new review;
- direct/chat edits preserve exact prior lineage only for byte-stable items. A
  changed/new direct item drops prior machine citations and receives only the
  normalized reason source; an agent-confirmed item receives only the originating
  Member-message source. The separate assistant claim sources retain any Brain
  grounding/pushback evidence without pretending changed human prose is
  AI-grounded.

This makes the Warp example representable without hard-coding it: early-stage
SDR and outbound-heavy can be `positive/high`; fintech can be
`positive/medium`; currently-AE is `penalty/heavy` (magnitude 3). If the CPL explicitly
changes current-AE to a mechanical exclusion and the title Filter is expressible,
the criterion becomes `hard_exclude` and references that exact exclusion leaf.

### Canonical content, display, and checksums

- `StrategyContentV1` is `{filters, criteria}` after normalization plus a separate
  ordered grounding manifest keyed by block/item ID.
- Content-source rows exist for every Filter leaf in `root` and every scalar or
  nested correlated hard clause, plus every Criterion item. Boolean,
  `same_employment`, and `same_employment_hard` group IDs are structural and have
  no source row; a human-only regrouping is still attributable through the
  version reason and Feedback Event. `content_checksum` covers every group and
  therefore changes on regrouping; `grounding_checksum` covers only the ordered
  leaf/item lineage manifest and may remain unchanged when identical leaves and
  sources are regrouped. Readiness compares both, so a new content checksum can
  never reuse an old approval even when its grounding checksum is unchanged.
- The database builds `filters_display_text` and `criteria_display_text` from the
  normalized content with one deterministic renderer. AI/browser prose is never
  allowed to contradict the canonical structured blocks.
- `content_checksum` is lowercase SHA-256 over a database-built canonical JSON
  object containing filter schema/version/tree and ordered criteria semantic
  fields. Grounding/provenance has its own manifest checksum.
- TypeScript and SQL golden fixtures must produce the same checksum. A mismatch
  is terminal validation failure, not a cast or accepted drift.
- A5 consumes canonical content and checksum. It does not parse display text.
- The shared human-reason normalizer trims, applies NFC, collapses each Unicode
  whitespace run to one U+0020 space, rejects remaining control characters, and
  then enforces 1–500 Unicode code points. Direct input is therefore one line.
  A Member chat message is persisted in this canonical form at submission; that
  exact stored value—not later browser input or assistant prose—is copied to the
  confirmed version and Feedback Event.

## Data, schema, and provenance design

### Forward-only schema-v2 correction

Each behavior-owning database slice lands one coherent migration-backed
activation; no schema-only PR exposes unsafe behavior. P1 owns core roots,
content, generation, and its event lane; P3 owns review/Feedback/readiness; P4
owns conversation/proposal state and the agent event.

| Object                                                   | Planned forward change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Invariant/failure behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.strategies`                                         | Add copied `company_id`, composite uniqueness/FKs, and ensure one root per Role.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Root pointer/lock mutable only through protected functions; Role/Company scope cannot cross.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `app.strategy_versions`                                  | Add `schema_version integer NOT NULL DEFAULT 1`, then immediately `ALTER COLUMN schema_version DROP DEFAULT` in the same migration; add nullable-for-legacy `filters_schema_version`, `criteria_schema_version`, `mapping_contract_id`, copied Role/Company/Brain-root IDs, `content_checksum`, `grounding_checksum`, `creation_channel`, and `initiated_by_member_id`; retain parent/source/Brain versions/AI run/creator.                                                                                                                                                                                                        | The one DDL add-column default materializes `1` for existing immutable rows without issuing an UPDATE or disabling their immutability trigger; no permanent writer default remains. Every new writer must explicitly insert overall schema `2`. Schema 2 requires both content schema versions `1`, exact mapping ID, both Brain roots/versions, exact scope, exact parent/current numbering, `generation_prompt IS NULL`, supported channel/content/checksums, and the channel-specific author/AI rules below. No schema-1 row is A5-ready.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `app.strategy_criteria`                                  | In P1, keep legacy `weight`, but make `weight`/`weight_label` nullable and add `hard_constraint_filter_ids text[] NOT NULL DEFAULT '{}'`. Schema-v2 positive/penalty store exact numeric `1`, `2`, or `3` plus the effect-sensitive derived label above (including `heavy` for penalty 3); hard excludes store null weight/label and a nonempty unique ID array. Grandfather legacy `source_role_brain_item_key`; schema-v2 uses source rows.                                                                                                                                                                                      | P1's generated-content writer lands every core invariant: exact count/key/text/ordinal/weight-label rules and a deferred aggregate validation trigger that resolves references and proves every logical hard leaf—each scalar hard-clause ID plus each correlated group's `hardLeafIds`—is named exactly once across the readable hard-exclude criteria (and none exist when that set is empty). A correlated context leaf is source-covered but is forbidden from `hard_constraint_filter_ids` unless its ID is explicitly in `hardLeafIds`. The same closure proves complete sources, checksums, and safe pointer CAS. Other effects require an empty array. P3 adds only edit-, Feedback-, and approval-specific rules; generated hard exclusions are never temporarily under-constrained.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `app.strategy_content_sources` (new)                     | P1 creates immutable rows keyed by `(strategy_version_id, block_kind, item_key, source_ordinal)`, where block is `filter` or `criterion`; it stores `source_kind`, nullable exact `(role_brain_version_id,role_brain_item_id)` or `(company_brain_version_id,company_brain_item_id)`, and source-content/direct-reason checksum. Filter `item_key` means every leaf—including leaves nested in either employment group—not structural group IDs; Criterion means every rubric item. P4, after creating `strategy_messages`, atomically adds nullable `member_message_id`, its FK, and the Member-message source branch.            | At each stage a closed XOR check permits only a fully enforceable shape. Composite FKs/triggers prove leaf/item membership in the version-pinned content and Brain/message, complete leaf/item coverage, and unique contiguous source order. Generated items are Brain-only. Byte-stable leaves/items on human versions copy exact prior sources; structural-only regrouping is attributed by the version reason/Feedback, changes the content checksum, and may retain the source-only grounding checksum. Every direct changed/new leaf/item drops prior machine citations and receives only its normalized reason checksum; every agent-confirmed changed/new leaf/item receives only the exact originating Member message. Chat's separate claim sources retain Brain explanation/pushback evidence. Raw reason is not duplicated here.                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `app.strategy_approvals`                                 | Retain append-only unique-version rows and add copied `strategy_id`, `role_id`, `company_id`, and `strategy_content_checksum`, nullable only for grandfathered schema-1 approvals; add the matching composite FK to the exact immutable version.                                                                                                                                                                                                                                                                                                                                                                                   | Every new approval references schema 2 and requires all copied fields non-null/exact. Legacy rows cannot obtain the absent schema-v2 checksum and remain history-only. Copied scope/checksum is immutable query/audit evidence; reviewer/time remain canonical. No approval column is deferred.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `app.strategy_generation_jobs` (new)                     | One-to-one detail for `job_runs`: exact Strategy/base version/snapshot checksum/root lock (null base pair only for an empty root), Brain root/version/checksum/lock pairs, requester, `prompt_version_id` and copied schema hash, submission-policy ID, immutable initial outbox ID, nullable terminal predecessor for an explicit retry, and immutable coverage/input-manifest checksums.                                                                                                                                                                                                                                         | Intent columns never change; guarded result columns can move null → one terminal result only. The generic `job_runs.workflow_outbox_event_id` is the single guarded mutable pointer to the latest expected delivery, rather than a duplicate latest pointer here. P1 permits one pending/processing generation per Strategy. Each new job selects one active prompt. If that exact prompt is retired before its claim or completion, fail `prompt_retired`, make no provider call/commit, and never switch it in place; an explicit successor may pin a newly active reviewed prompt.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `app.strategy_conversations` (new)                       | One stable conversation per Strategy/Role with creator and created time.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Unique Strategy root and composite scope prevent cross-Role messages; A4 has no speculative close/delete lifecycle.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `app.strategy_messages` (new)                            | Immutable ordered Member/assistant messages with controlled assistant kind, actor/AI-run, normalized content, created time. Member text is trim/whitespace-normalized `1..500` Unicode code points so the exact value can be the Feedback reason; assistant display text is `1..4000`.                                                                                                                                                                                                                                                                                                                                             | One sequence, no truncation, valid role/kind/actor shape; no UPDATE/DELETE.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `app.strategy_message_sources` (new)                     | Immutable rows with `strategy_agent_turn_id`, `assistant_message_id`, `claim_key`, contiguous `source_ordinal`, closed `source_kind`, nullable exact Brain version+item UUID pair, Strategy version/block/item key, or Member-message ID, plus source-content checksum. Unique `(assistant_message_id, claim_key, source_ordinal)` rows use one strict XOR shape.                                                                                                                                                                                                                                                                  | Triggers prove the assistant message is the turn result; Brain UUIDs equal that turn's pinned versions and contain the item; Strategy sources belong to the same root and are at or below its captured history cutoff; Member-message sources belong to the same conversation at or below its captured sequence cutoff; and every checksum matches immutable source content. Every grounded claim in an explanation, warning, or proposal has at least one source. Refusals contain no grounded claims/sources.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `app.strategy_agent_turns` (new)                         | One-to-one detail for each `job_runs` row: originating Member message; exact Strategy/Brain bases and locks/checksums; `message_history_through_sequence_number`, `strategy_history_through_version_number`, and canonical `history_manifest_checksum`; frozen `input_as_of_date`, bounded `input_company_name`/`input_role_title` identity snapshots, prompt/count-free `input_envelope_checksum`, and exact UTF-8-byte/code-point counts; requester; exact `prompt_version_id` plus copied schema hash; submission-policy ID; immutable initial outbox ID; nullable terminal predecessor; and result assistant message/proposal. | The initial job and its bounded explicit-retry successors form one logical turn and share the Member message. Each detail's exact history prefix, business-data envelope fingerprint, prompt, policy, and bases never change. A retry is allowed only for the latest unresolved logical turn with no later conversation row; it copies the original date, identity snapshots, envelope checksum/counts, message/bases/history prefix, pins a then-active reviewed prompt, and records the existing UTC-day bucket's applied submission policy (or creates that day's bucket from the active policy) as the new execution contract. Live Role/Company status remains an independent claim/completion gate. A partial unique result constraint permits at most one assistant result/proposal across the lineage. Guarded result columns move null → one terminal result only. Restore-cyclic result FKs are `DEFERRABLE INITIALLY DEFERRED`. The job row owns the mutable latest-outbox pointer/preclaim count. P4 replaces P1's active-generation index with one pending/processing A4 AI job per Strategy across generation and agent. Prompt retirement before claim/completion yields controlled `prompt_retired`, never in-place successor substitution. |
| `app.strategy_change_proposals` (new)                    | Exact base ID/lock/checksum, originating Member and assistant messages, AI run, nullable full proposed Filters/Criteria after-state, changed-block list, diff/proposal checksums, `requires_warning_acknowledgement`, status/result code, resolver/time, nullable applied Strategy version and Feedback Event IDs.                                                                                                                                                                                                                                                                                                                 | One-way `pending` to `confirmed`, `rejected`, `stale`, or `no_change`; at least one changed block for pending; stored after-state is authoritative. Only `confirmed` requires exact same-transaction applied-version/Feedback FKs; every other terminal status requires them null. Proposal→version/Feedback FKs and the schema-1 agent Feedback `source_id`→proposal cross-row constraint trigger are `DEFERRABLE INITIALLY DEFERRED`, as are any turn-result links that form the same restore graph. This preserves runtime atomic validation and makes the repository's single-transaction, triggers-enabled data-only restore independent of row insertion order. A contradiction cannot lose its warning flag, and replay resolves the durable result without a second write.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `app.feedback_events`                                    | Add nullable `strategy_edit_schema_version`; grandfather existing `strategy_edit` rows as null, while every A4 direct/confirmed write explicitly supplies `1`. Apply narrow schema-1 Strategy-edit checks and a partial unique index on non-null `strategy_version_id` only where `kind='strategy_edit' AND strategy_edit_schema_version=1`.                                                                                                                                                                                                                                                                                       | Existing immutable rows remain readable and cannot invalidate the migration. Every A4 row has at most one edit Feedback Event/version, exact Role/Company/Strategy scope, Member actor, reason 1–500, and controlled direct/agent source. Other kinds and legacy-null rows are unchanged and never treated as proof of an A4 edit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `app.ai_prompt_versions`                                 | P5 inserts reviewed production prompt rows for `strategy_generation` and `strategy_agent_response` with `activated_at=NULL`; a separately authorized forward activation migration may activate them only after model/eval/retention/spend approval. P1/P4 local and CI fixtures insert clearly synthetic active prompts for fake execution. Every migration-recreated prompt version uses a reviewed fixed UUID and immutable content/schema-hash conflict assertion, following checked A2/A3 precedent.                                                                                                                           | Exactly one active prompt/capability; prompt/version immutable lifecycle. Deterministic row identity keeps exported job/AI-run FKs valid after data-only restore. Before authorized activation, normal runtime returns `prompt_unavailable` rather than selecting a fake/default model.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `app.strategy_ai_submission_policies` (new)              | Versioned migration-reviewed rows keyed by capability/version with a reviewed fixed UUID, immutable definition-hash conflict assertion, positive per-Member/per-Role/UTC-day submission limit, and activated/retired lifecycle. P1 adds generation policy; P4 adds agent policy; each job/turn pins the applied policy ID.                                                                                                                                                                                                                                                                                                         | Generation, regeneration, and explicit generation retry consume the generation limit; chat submit/explicit retry consume the agent limit. Automatic workflow retries/recovery do not. Deterministic migration identity preserves restored bucket/job FKs. Missing policy fails closed; policy changes are forward versions, not mutable constants.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `app.strategy_ai_submission_buckets` (new)               | Mutable counter keyed uniquely by capability/member/Role/UTC date, with the first successful request's policy ID and non-negative count.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | After idempotency replay resolution, the request creates/locks this row, rejects at the pinned limit, and increments only in the same transaction that creates a new job/outbox. The bucket policy is the applied policy recorded on every job/turn created against that bucket for the rest of the UTC day; rotation cannot claim policy B provenance while enforcing policy A's cap. Only creation of a new day's bucket selects the then-active policy. A retired bucket policy retains its already-reviewed daily limit. Retiring the active prompt is the database-side stop for new intents; the workflow capability gate blocks paid execution only. Default deny, audits and backup cover the counter.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `app.ai_runs` / `app.ai_run_sources`                     | Reuse A3 attempt/provenance fields; one AI run per job execution. Generation has exactly source ordinal 0 `role_brain_version` and 1 `company_brain_version`; agent has those plus ordinal 2 `strategy_agent_turn_history`, whose source ID is the exact turn detail and checksum is its captured manifest. `input_manifest_json` contains fixed labels, IDs, schema versions, cutoffs, and checksums only.                                                                                                                                                                                                                        | Explicit usage/cost known/unknown; no Brain/Strategy/chat prose or chain-of-thought is copied into the manifest; an AI run cannot attach across subject/job/turn.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `app.job_runs` / `app.outbox_events` / idempotency/audit | Reuse generic status and delivery state; add only narrow Strategy capability checks/indexes. `workflow_outbox_event_id`, `inngest_run_id`, status/execution/claim/lease/heartbeat/error/output/timestamps, and `preclaim_recovery_count` are guarded mutable execution fields; captured inputs and identity are immutable.                                                                                                                                                                                                                                                                                                         | Durable intent, exact event link, one active A4 AI job per Strategy after P4, safe replay, content-free audits. The latest outbox pointer always names the row recovery must inspect; the detail's initial outbox ID preserves the origin.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

Row-local type/XOR/range checks and acyclic membership FKs remain immediate.
Cross-row completeness, contiguous ordinals, Criteria-to-hard-leaf coverage,
content/source checksum closure, and cyclic result-pointer validation use named
`DEFERRABLE INITIALLY DEFERRED` constraint triggers/FKs. Protected writers still
run the same deterministic final validator before exposing success, while the
constraint-trigger functions reload the aggregate's current rows by stable ID at
fire time; they never validate the stale transition `NEW` tuple. The constraints
therefore recheck final transaction state at commit. This lets a writer insert the whole
immutable aggregate in any safe internal order and lets the checked
single-transaction, triggers-enabled data-only restore load related rows in dump
order without disabling validation.

Within A4, `creation_channel` is
`brain_generation | direct_edit | agent_confirmed` for schema-v2. A5-12 later
adds `expansion_confirmed`; `feedback_adjusted` remains reserved for A5-13. The
old `source` enum remains for mixed-version readers: `brain_generation` writes
`brain_generated`, both A4 human channels write `human_edit`, and A5-12 writes
`expansion`. No A4 path writes `prompt_generated`, `feedback_adjusted`, or
`expansion`.

Channel provenance is enforced, not inferred:

- `brain_generation` requires the requester's `initiated_by_member_id`, requires
  the successful generation `ai_run_id`, requires `created_by_member_id` and
  `change_reason` null, and permits only Brain content sources;
- `direct_edit` requires `initiated_by_member_id = created_by_member_id =` the
  executing Member, forbids an AI run, and requires the exact normalized direct
  reason;
- `agent_confirmed` requires the proposal's successful agent `ai_run_id`, sets
  `initiated_by_member_id` to the originating message author and
  `created_by_member_id` to the confirming Member, and requires the exact
  normalized originating message as `change_reason`. They may differ because
  current authorization allows any active Member to confirm.

`mapping_contract_id` is stored—not derived—on every schema-v2 version as
`crust-person-search-2025-11-01.strategy-filters-v1` and is included in
`content_checksum`. A later mapping is a new version/ID and cannot reinterpret an
approved immutable Strategy in place.

`strategy_versions.filters_json` is the canonical normalized
`StrategyFiltersV1`; ordered `strategy_criteria` rows are the canonical
`StrategyCriteriaV1.items`. `criteria_display_text` is derived from those rows,
not a second editable snapshot. Proposal rows may hold strict full proposed
Filters/Criteria JSON so a pending proposal is self-contained; confirmation
re-materializes criteria rows only after validating that stored snapshot against
the exact base.

### Scope keys and composite relationships

Schema-v2 adds copied scope only where it lets PostgreSQL reject an impossible
attachment:

1. `strategies(id, role_id, company_id)` references the exact
   `roles(id, company_id)` pair.
2. `strategy_versions(strategy_id, role_id, company_id)` references its root.
3. The version's `(role_brain_version_id, role_brain_id)` references the exact
   Role Brain version and `(role_brain_id, role_id)` the Role Brain root.
4. The version's `(company_brain_version_id, company_brain_id)` references the
   exact Company Brain version and `(company_brain_id, company_id)` its root.
5. Approvals copy Strategy/Role/Company/content-checksum; generation details and
   turns copy Strategy/Role/Company; proposals copy Strategy/Role/Company/base
   version; content sources copy Strategy version; Strategy Feedback rows already
   carry Role/Company/version. Matching composite FKs plus validation triggers
   reject every cross-scope attachment.
6. Source-validation triggers confirm a cited item belongs to the exact Brain
   version pinned on the Strategy version/turn; a stable key alone is never
   treated as evidence.

New unique keys needed solely as composite FK targets land in the same migration.
All new immutable content/message/source/approval rows join the checked immutable
trigger set. Mutable roots/jobs/proposals receive narrow transition guards rather
than broad table DML.

### Exact job shapes, retries, and mutable execution state

P1 extends the generic `job_runs` checks only for
`job_type='generate-strategy-v1'`: `workload_lane='bulk'`,
`subject_type='strategy'`, `subject_id=<Strategy root>`, exact IDs-only
`input_json={companyId,roleId,strategyId}`, `execution_attempt_count` in `0..6`,
and `trigger_kind='strategy_initial'|'strategy_regeneration'|
'strategy_manual_retry'`. P4 adds
`job_type='respond-to-strategy-message-v1'`, `workload_lane='interactive'`, the
same subject/input shape, and
`trigger_kind='strategy_agent_message'|'strategy_agent_manual_retry'`. No A4
shape weakens the existing A2/A3 checks.

`attempt_number` is the durable business-attempt number, separate from the
bounded provider `execution_attempt_count`. A fresh first-generation,
regeneration, or Member-message intent starts at `1` with a stable logical
`job_runs.idempotency_key` derived from its initial job or Member-message ID. An
explicit retry creates a new job/detail/outbox, keeps that logical key and all
exact content/message/history pins, links the terminal predecessor, records the
executing retry Member as this attempt's requester, selects the then-active
prompt and the policy applied by that Member's existing UTC-day bucket (or the
active policy used to create a missing bucket), and uses
`predecessor.attempt_number + 1`; it never rewinds a row, switches the old job's
prompt, or duplicates the Member message. The hard maximum is three business
attempts per lineage, and each new Member retry also consumes the applicable
persisted daily submission allowance.
Same request key/hash replays the already-created successor; a concurrent or
fourth attempt returns a closed outcome and writes nothing. A new generation
from newly current Brains is a new lineage, not a retry.

Captured identity, subject, business-attempt, `input_json`, correlation,
predecessor, base/prompt/policy/history fields, and the detail's
`initial_outbox_event_id` are immutable. Only protected worker functions may
change `job_runs.workflow_outbox_event_id` (the latest expected delivery),
`inngest_run_id`, status, execution count, claim token, lease/heartbeat,
error/output summaries, preclaim count, and terminal timestamps. They may set a
detail result reference only once. Whenever expired-lease recovery installs a
new latest outbox row it atomically resets `preclaim_recovery_count` to `0`; at
most one no-run preclaim replacement may then advance it to `1` for that latest
row. This permits one replacement per execution epoch without creating an
unbounded preclaim chain.

P1 creates `job_runs_one_active_strategy_generation` on `subject_id` for pending
or processing generation jobs. P4 first preflights for cross-capability
duplicates, then atomically replaces it and A3's separate Company-Brain index
with `job_runs_one_active_company_brain_or_a4_strategy_work` on
`(subject_type, subject_id)`. Its predicate is the exact union of active
Company-Brain generation and both active A4 job types. The subject type keeps
the A3 and A4 namespaces independent, while the combined index preserves one
pending or processing job per Company Brain and one generation-or-agent job per
Strategy. Because one Strategy root maps to one Role, this is the database—not
two unrelated Inngest limits—enforcing one active A4 AI job per Role. The
DB-first P4 rollout means the old generation-only web remains compatible while
no agent entry point exists.

### Strategy roots and bounded backfill

Checked Role creation proves no Strategy root is created. P1 therefore:

1. runs an aggregate-only preflight, including existing roots/Role scope,
   schema-v1 versions, legacy `strategy_edit` rows, and duplicate A4 Feedback
   candidates; any cross-scope anomaly blocks release and requires a reviewed
   forward repair;
2. adds `strategies.company_id` nullable, deterministically updates every existing
   root from its exact `roles.company_id`, asserts there is no null or mismatch,
   sets it `NOT NULL`, and only then adds the `(id,role_id,company_id)` unique/FK
   targets and exact `(role_id,company_id)` relationship;
3. installs a narrow `CONSTRAINT TRIGGER AFTER INSERT ON app.roles DEFERRABLE
INITIALLY DEFERRED` whose commit-time function inserts the scoped empty
   Strategy root only when one does not exist, using `ON CONFLICT (role_id) DO
NOTHING`; then inserts one root for every already-rootless Role and rechecks
   the invariant. Installing the trigger before the catch-up closes the race with
   an old create-role function invocation that began before migration commit.
   Deferral also lets the repository's single-transaction restore insert its
   canonical Strategy roots after Roles before the trigger checks, so it cannot
   manufacture replacement root UUIDs or collide with the dump;
4. replaces the current definitions of `private.create_role_draft_core` and
   `private.create_role_draft_with_company_and_job_description` so their existing
   transactions explicitly ensure the Strategy root immediately after Role/Role
   Brain, also idempotently;
5. preserves every function signature and response shape for mixed-version app
   compatibility;
6. creates no version, job, outbox, approval, Feedback Event, audit claiming
   generation, or provider call during backfill.

If an existing root points at a schema-v1 Strategy version, generation is the
only upgrade path. Its detail pins the immutable base version ID and root lock
and stores `base_snapshot_checksum`, a database-computed SHA-256 over exactly
this canonical JSON object: `{schemaTag:"legacy-strategy-v1-snapshot",
versionId,strategyId,versionNumber,parentVersionId,source,roleBrainVersionId,
companyBrainVersionId,filtersJson,criteria}`. `criteria` is ordered by
`(ordinal,criterion_key,id)` and each object contains exactly
`{id,criterionKey,label,description,effect,weightLabel,weight,ordinal,
sourceRoleBrainItemKey}` with JSON null preserved. PostgreSQL constructs `jsonb`,
serializes `jsonb::text`, converts that text to UTF-8, and hashes those bytes;
the database is the sole legacy-checksum authority and application code treats
the hex value as opaque. Display text, generation prompt, change reason,
readable diff, AI run, creator, and timestamps are deliberately excluded. A
fixed pgTAP fixture asserts the full canonical object and expected digest. This
does not pretend the row has a schema-v2 `content_checksum`. A null base
ID/checksum pair is allowed only for a genuinely empty root. Completion still
compare-and-swaps the exact base ID/root lock. Direct edit, approval, and A5
readiness remain unavailable for schema 1.

P1 deliberately retains the compatibility trigger throughout the A4 stack. The
explicit protected commands document the intended write path; the trigger is the
release-safety fence for an already-running old function and any omitted legacy
writer, and creates only the invariant empty aggregate—never content or AI work.
Do not remove it in P6. A later forward migration may remove it only after a
hosted revision/process drain proves no old writer can run, a locked catch-up and
post-check find zero rootless Roles, and an equally strong Role-create invariant
remains. Binary rollback therefore cannot reopen a rootless-Role window.
P1 pgTAP pauses an old function transaction across the migration boundary and
proves one root, while backup smoke proves restored Strategy root IDs, current
pointers, and locks are byte-for-byte the exported values rather than trigger
replacements.

### Provenance model

| Provenance fact     | Canonical storage/read path                                                                                                                                                                                                                                                   |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exact Role Brain    | `strategy_versions.role_brain_version_id` + root/scope keys + content checksum in content sources/AI manifest                                                                                                                                                                 |
| Exact Company Brain | Required schema-v2 `company_brain_version_id` + root/scope keys + checksum in AI manifest                                                                                                                                                                                     |
| Prompt              | Intent pins `strategy_generation_jobs/strategy_agent_turns.prompt_version_id` plus copied schema hash; a successful version/proposal also resolves through `ai_run_id -> ai_runs.prompt_version_id -> ai_prompt_versions(version_number,schema_hash)` and both IDs must agree |
| AI execution        | Exact `ai_run_id`, job/execution attempt, provider/model/response ID, status, usage/cost status/counts                                                                                                                                                                        |
| Initiator/author    | `initiated_by_member_id`; `creation_channel` distinguishes AI-generated from Member/direct/confirmed authorship; direct/chat versions also `created_by_member_id`                                                                                                             |
| Reviewer            | Append-only `strategy_approvals.approved_by_member_id/approved_at` for exact version                                                                                                                                                                                          |
| Parent              | Exact same-Strategy `parent_version_id` and contiguous version number                                                                                                                                                                                                         |
| Content             | Filters/Criteria schema versions, content checksum, deterministic display, ordered source manifest/checksum                                                                                                                                                                   |
| Human reason        | Direct normalized reason or exact originating Member message, duplicated into the immutable version and matching Feedback Event                                                                                                                                               |
| Proposal            | Base version/lock/content hash, changed blocks, exact proposed after-state/hash, AI run, originating message, terminal action/result                                                                                                                                          |

Generation creates no Feedback Event: it is an AI draft, not an applied human
correction. Direct and agent-confirmed changes each create exactly one. Approval
also creates no Feedback Event; it is review provenance.

The Feedback contract reuses `kind='strategy_edit'` exactly and every new A4 row
writes `strategy_edit_schema_version=1`. A direct edit writes
`source_type='strategy_direct_edit'`, `source_id=<new strategy version>`, and the
normalized direct reason. Every direct-changed item uses the fixed private
grounding alias `strategy_direct_edit_reason`; the alias contains no reason text
or database identifier. A confirmed proposal writes
`source_type='strategy_agent_confirmation'`, `source_id=<proposal>`, and the
exact normalized originating Member message. Both set
`strategy_version_id=<new version>`, `actor_kind='member'`,
`actor_member_id=<executing editor or confirmer>`, and
`occurred_at=transaction_timestamp()`. `reason_text` is the exact normalized
direct reason or originating Member message and `reason_code=NULL`; source type,
schema version, and creation channel already carry the controlled semantics. The confirmer and originating message
author may differ, so both remain separately queryable. The row may store only
schema version, creation channel, changed block names, and base/proposal/version IDs in
`structured_feedback_json`—never a second copy of Strategy content. The partial
unique index on `strategy_version_id WHERE kind='strategy_edit' AND
strategy_edit_schema_version=1` makes a retry unable to create a second A4 event
without imposing new shape on grandfathered immutable rows.

### RLS, grants, audits, Prisma, revision, and backup

- Enable RLS on every new `app` table and define no browser/API policies; add only
  the checked `provena_backup` SELECT policy for classified exported rows. Do not
  `FORCE ROW LEVEL SECURITY`: the checked `provena_migrator` owner is
  `NOBYPASSRLS`, while the repository's security-definer pattern relies on
  owner bypass with all runtime direct grants revoked
  (`supabase/migrations/20260827114317_create_database_foundations.sql:27-52`;
  baseline RLS at `20260830020852_create_v1_product_schema_baseline.sql:4735-4749`).
- Revoke table/sequence/function privileges from `public`, Supabase roles, web,
  worker, and backup first; grant only `EXECUTE` on the exact web or worker
  functions and `SELECT` needed by `provena_backup`.
- Web gets no direct Strategy DML. Worker gets no arbitrary table DML and no
  Member command.
- Security-definer functions set `search_path=''`, schema-qualify every object,
  validate actor pair and input, and use reviewed parameterized adapters.
- Audits contain action, resource IDs, actor, correlation, versions/status,
  changed block names, checksums, and counts. They never contain Brain/Strategy
  text, reasons, chat text, provider payload, or secret.
- Update `packages/database/prisma/schema.prisma` as a projection only; do not use
  Prisma migration/push/pull. Update projection corrections if new cyclic pointer
  relations require them.
- Advance the physical schema revision and both runtime minima only in the PR
  that requires the new functions. Preserve an intentional old-runtime/new-DB
  compatibility window when additive columns permit it; fail readiness rather
  than run incompatible code.
- Mark all new durable roots/content/sources/approvals/job details/submission
  buckets/conversations/messages/proposals as `exported` in
  `infrastructure/backups/production-classification.json`. Mark
  `strategy_ai_submission_policies` and prompt rows `migration-recreated`; every
  such row has a fixed reviewed UUID and immutable hash assertion, never
  `gen_random_uuid()`. Restore those exact IDs before exported bucket/job/AI rows
  that reference them, then restore Member/Company/Role/Strategy parents before
  job/message/proposal children. The deferred Role constraint trigger and
  deferred aggregate/result constraints support the checked single-transaction,
  triggers-enabled restore without replacement roots or ordering holes. Test
  exact prompt/policy FKs, root UUID/current-pointer identity, confirmed
  proposal↔Feedback/result links, bucket counters, and no double-consumed
  submission.
- Add pgTAP for catalog shape, owner, RLS/default deny, grants, immutable/one-way
  triggers, roots/backfill, composite scope, protected behavior, CAS/replay,
  Feedback uniqueness, job/event recovery, approval, readiness, audits, and
  backup inventory.

## Protected functions and authorization boundaries

The UI calls application use cases, not Supabase directly. Repositories call only
the functions below. Function result rows use a closed `outcome` enum in the
contract package; expected business conflicts return controlled outcomes, while
unexpected database faults remain errors. Exact SQL signatures and result
columns are frozen in P1/P3/P4 contract tests before consumers merge.

The product copy calls the reviewing operator a CPL. The checked authorization
model only proves active `app.members`; A4 must not invent a CPL role or hidden
RBAC claim. Every Member-facing function therefore requires a matching active
`member_id`/`auth_user_id` and exact Company/Role scope. The workspace loader may
return an authorized archived/inactive lifecycle state so the page can explain
unavailability; every mutation additionally requires an active Company and
non-archived Role. A later authorization project may narrow that permission.

### Member-facing protected functions

| Function                                   | Required inputs                                                                                                                                                                                             | Transactional responsibility and outcomes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.load_role_strategy_workspace`     | actor pair, Role ID                                                                                                                                                                                         | P1's stable core loader returns only Role/Company/Strategy identity, current immutable version and provenance, approval/readiness, current/retryable generation job, and controlled `not_found`, `not_started`, `unavailable`, or `ready` state. Its SQL result signature does not mention P4 tables and never changes under the older P2 binary.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `private.load_role_strategy_conversation`  | actor pair, Role ID, optional stable `(sequence_number,id)` cursor                                                                                                                                          | Added in P4 as a separate protected loader for the exact Role's conversation, messages, turn/proposal summaries, and retry eligibility. `apps/web` composes this independently with the core workspace, so P4 does not replace/drop P1's `RETURNS TABLE` contract and an agent-panel error cannot hide live Strategy content. It never returns hidden reasoning.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `private.request_strategy_generation`      | actor pair, Role ID, expected Role Brain version, expected Company Brain version, expected Strategy lock/current version (nullable for first generation), idempotency UUID, correlation UUID                | Locks the exact Role, Company, two Brain roots, and Strategy root; proves exact-current approved Role Brain schema 1 and a current Company Brain schema 2 with no legacy-unverified content; permits only the first-ever intent or a legacy/stale base whose exact Brain/Strategy inputs changed since the last lineage—not an exact-current unreviewed/approved replacement. A terminal latest job over the same exact inputs returns `retry_required`, so callers cannot reset the three-attempt lineage cap. It pins the exact active prompt ID/schema hash and the existing UTC-day bucket's applied policy—or creates the bucket from the active policy—and persists one job detail plus one IDs-only outbox. Outcomes include `created`, exact `replayed`, `already_active`, `retry_required`, `strategy_current`, `rate_limited`, Brain/schema/company/prompt failures, `stale`, and authorization/not-found. P4's widened index also makes an active agent turn `already_active`. |
| `private.retry_strategy_generation`        | actor pair, Role ID, exact terminal job ID, expected Strategy/Brain pointers and lock, idempotency/correlation                                                                                              | Creates a new successor only when the supplied failed/dead-lettered generation is the latest terminal member of its exact-input lineage, its pins remain current, and the lineage has fewer than three business attempts. It preserves content bases, records/charges the executing retry Member and that Member's UTC-day bucket policy, selects the then-active prompt, links the predecessor, and never mutates the old job. A success uses this attempt requester as the generated version's initiator. The original requester need not remain active; an older, replayed, or concurrently superseded predecessor returns a closed outcome rather than a unique-constraint error.                                                                                                                                                                                                                                                                                                     |
| `private.edit_strategy`                    | actor pair, Role ID, expected current version ID/checksum/root lock, change kind `filters`, `criteria`, or `hard_exclusion_bundle`, strict replacement block(s), normalized reason, idempotency/correlation | Revalidates both Brain pointers, schemas, reconstructed full content, deterministic human-source lineage, and no-op status; atomically appends one version/sources, one schema-tagged `strategy_edit` Feedback Event, advances current pointer/lock, and audits. Ordinary saves replace exactly one block. `hard_exclusion_bundle` is the sole direct two-block shape: it changes the hard-constraint set and matching `hard_exclude` criteria and may change `filters.root` only for the exact, visible same-scope predicate move required when converting to or from one correlated `same_employment_hard` group. Unrelated or partial two-block changes reject. Outcomes include `created`, `replayed`, `no_change`, `stale`, `upstream_stale`, and `invalid_content`.                                                                                                                                                                                                                 |
| `private.submit_strategy_agent_message`    | actor pair, Role ID, conversation ID (or null to create), expected current Strategy ID/checksum/lock and exact Brain versions, normalized Member message, idempotency/correlation                           | Requires a current schema-v2 Strategy, pins the active agent prompt and existing UTC-day bucket policy (or creates the bucket from the active policy), allocates the Member-message sequence under the conversation lock, captures the exact message/Strategy-history cutoffs and canonical lossless manifest checksum, and persists message, turn job, detail, and IDs-only outbox in one transaction. Empty/out-of-bounds/oversize/rate-limited input fails before intent. Success returns exact message/job/outbox/correlation IDs. Any active A4 generation or agent job returns `already_active`; this command changes no Strategy pointer.                                                                                                                                                                                                                                                                                                                                          |
| `private.retry_strategy_agent_turn`        | actor pair, Role ID, exact terminal turn/job ID, same captured-base expectations, idempotency/correlation                                                                                                   | Creates, but does not “requeue,” a successor job/detail/outbox only for a failed/dead-lettered latest unresolved logical turn with no later conversation message/turn, current bases, fewer than three business attempts, an active prompt, and the executing retry Member's available UTC-day bucket/applied policy. It preserves the exact originating Member message/history manifest but records, charges, and rechecks the retrying Member as this job/AI attempt's requester. The message author may have since been revoked: their immutable message remains the proposal reason and eventual version initiator, while the active retry requester is separate operational provenance. It links the predecessor and makes no new message. Older/stale/replayed/concurrent retry returns a controlled outcome and makes no AI request.                                                                                                                                               |
| `private.reject_strategy_change_proposal`  | actor pair, Role ID, proposal ID/checksum, idempotency/correlation                                                                                                                                          | One-way marks an exact pending proposal rejected and audits metadata. Rejection/replay creates no Strategy version or Feedback Event.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `private.confirm_strategy_change_proposal` | actor pair, Role ID, proposal ID/checksum, expected current Strategy version/checksum/lock, warning-acknowledgement boolean, idempotency/correlation                                                        | Uses the Member-command lock order below, then verifies the stored full after-state and exact captured base; requires acknowledgement exactly when its persisted warning flag is true; applies only stored changed blocks; revalidates canonical content/sources; and atomically creates one version plus one Feedback Event whose reason is the exact normalized originating Member message. Missing acknowledgement, stale/no-op/rejected/replay creates none.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `private.approve_strategy`                 | actor pair, Role ID, expected current version ID/checksum/lock, idempotency/correlation                                                                                                                     | Proves current supported content and exact upstream Brains, inserts an append-only approval, moves `latest_approved_version_id`, increments root lock, and audits. Exact repeated approval replays; stale or unsupported content never approves.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

`load_role_strategy_conversation` returns only the requested Role's conversation
and pages older messages by stable `(sequence_number,id)` cursor. Message content
is private application data, never route cache content or a URL/search parameter.
Write functions have `VOLATILE`; loaders are `STABLE` where their implementation
permits it. P4 has a DB→P2-web compatibility test proving the unchanged core
loader still parses before the P4 web consumer is deployed. P4 also preserves
P1's `register_strategy_workflow_run` and `recover_strategy_work` signatures,
return columns, and all generation outcomes while additively accepting/scanning
agent jobs; a DB→P1-worker compatibility test runs the generation repository and
dispatcher against P4 schema before the P4 worker deploy.

### Worker-only functions and the A5 seam

| Function/helper                                                                                                                                                                                                                               | Grant                                                                              | Boundary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.register_strategy_workflow_run`                                                                                                                                                                                                      | `provena_worker` only; exact job ID, latest outbox ID, Inngest run ID, correlation | Accepts either A4 job type only when the exact latest outbox has the matching event/record/payload/row correlation and status `processing` (consumer won the send-before-mark race) or `succeeded`. `pending`, failed/dead-lettered, superseded, wrong-type, or mismatched rows cannot bind. Same tuple replays; a different run returns a closed conflict. It is the only writer of the guarded run ID.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `private.claim_strategy_generation`, `private.load_strategy_generation_input`, `private.heartbeat_strategy_generation`, `private.complete_strategy_generation`, `private.fail_strategy_generation`, `private.dead_letter_strategy_generation` | `provena_worker` only                                                              | Claim accepts exact job/latest-outbox/run identity and returns a token/120-second lease or controlled stop. Sensitive load accepts only exact job/token and returns private input only while that unexpired claim is current. Heartbeat extends transaction time +120 seconds and returns `extended`, `claim_lost`, or `not_processing`. Completion rechecks prompt activity, requester, lifecycle, exact Brains, sources, checksums, and every pointer/lock; it alone creates a generated version. Fail handles closed retryable/non-retryable state. Dead-letter requires the exact latest outbox plus the same stored workflow run: a matching pending job or processing job whose 120-second lease has expired may terminalize; a live processing lease, null/different run, superseded delivery, or already-succeeded result returns closed no-op/claim-lost. Exact terminal replay returns its stored outcome. |
| `private.claim_strategy_agent_turn`, `private.load_strategy_agent_input`, `private.heartbeat_strategy_agent_turn`, `private.complete_strategy_agent_turn`, `private.fail_strategy_agent_turn`, `private.dead_letter_strategy_agent_turn`      | `provena_worker` only                                                              | Same exact registration identity, sensitive token load, heartbeat, fencing, prompt/requester/lifecycle/base/history-integrity checks for chat. Completion locks the conversation after the Strategy root, allocates one assistant sequence, and writes one assistant message plus optionally one pending/no-change proposal; it never advances the Strategy root. Only one successful assistant result may attach across a logical retry lineage.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `private.recover_strategy_work(p_limit integer)`                                                                                                                                                                                              | `provena_worker` only, limit `1..25`                                               | Repairs expired A4 leases, republishes missing A4 intents, and terminalizes exhausted A4 jobs. It cannot claim A2/A3/generic events or B work.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `private.load_approved_strategy_for_sourcing(p_role_id uuid)`                                                                                                                                                                                 | `provena_worker` only                                                              | Returns content/provenance only when the exact-current schema-v2 Strategy is exactly approved, both pinned Brain versions remain exact current, Role Brain remains exactly approved, and Role/Company remain active. Otherwise returns one non-content outcome. This is the future A5 worker read, not a sourcing action.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `private.lock_current_approved_strategy_for_sourcing(...)`                                                                                                                                                                                    | no direct runtime grant                                                            | Internal SQL helper takes Role ID plus expected Strategy version, root lock, content and grounding checksums, mapping-contract ID, and Filters/Criteria schema versions; it locks root/upstream pointers and evaluates the same predicate. A5's future start-run command must pass the exact compiler-supported mapping/schema expectations and invoke this helper in its own write transaction; a prior read is not authorization and cannot prevent a time-of-check/time-of-use race.                                                                                                                                                                                                                                                                                                                                                                                                                              |

The A5 seam returns: Role/Company/Strategy/version IDs, version and root lock,
content and grounding checksums, Filters/Criteria schema versions and canonical
JSON, the mapping contract ID, exact Brain version IDs, and approval ID/time. It
does not return candidates, a Crust request, page cursor, scoring result, or
permission to reuse a stale snapshot. P3 proves `not_ready` for every mismatched
pointer/approval/schema/archive case.

Its strict discriminant is `ready` or one of
`role_or_company_inactive | role_brain_not_approved |
role_brain_schema_unsupported | company_brain_missing |
company_brain_schema_unsupported | company_brain_legacy_unverified |
strategy_missing | strategy_schema_unsupported | strategy_unapproved |
strategy_upstream_stale`. Every non-ready variant omits content, sources, and
checksums. Unknown rows/shapes fail closed as an error; they are never coerced to
`ready`.

## End-to-end data flows

### Generate from the exact Brains

```mermaid
sequenceDiagram
  actor CPL
  participant Web
  participant DB as PostgreSQL protected functions
  participant Outbox as A4 outbox dispatcher
  participant WF as Strategy generation worker
  participant AI as Strategy generator port

  CPL->>Web: Generate from Brain
  Web->>DB: request(expected Brain versions, Strategy base/lock, keys)
  DB->>DB: authorize; lock and prove exact Role approval + supported Company Brain
  DB->>DB: persist job detail + IDs-only outbox atomically
  DB-->>Web: queued / controlled outcome + job/outbox/correlation IDs
  Web->>Outbox: best-effort provena/outbox.scan.requested.v1 after commit
  Outbox->>WF: provena/strategy.generate.requested.v1
  WF->>DB: claim(job ID, lease token)
  WF->>DB: load exact sensitive Brain content inside step.run
  WF->>AI: one strict, store:false request
  AI-->>WF: validated Filters + Criteria + source keys + usage
  WF->>DB: complete(token, captured bases, normalized output)
  DB->>DB: recheck all pointers/locks; append version; move current only
  DB-->>Web: reload generated/unreviewed state
```

If either Brain changes after intent, claim cancels before provider execution
when observed early; completion returns `stale_input` when the race occurs after
the request. In neither case can output advance the pointer. Generation from a
prompt has no route, command, event, prompt capability, or adapter method.
Generation and explicit-retry actions call the existing shared post-commit wake
scheduler only after a successful transaction. Wake failure is safely logged by
IDs and never rolls back or duplicates intent; the A4 dispatcher's minute sweep
remains authoritative.

### Direct edit

1. The loader gives the browser the exact current version ID/checksum/root lock,
   canonical content, and source lineage.
2. For an ordinary edit, the CPL opens the `Edit` control on exactly one Filters
   or Criteria block, changes its mechanical fields, then supplies a single-line
   1–500-code-point reason revealed before `Save`. The sole exception is the
   explicit `hard_exclusion_bundle`: adding, removing, or converting a hard
   exclusion opens the linked mechanical Filter and readable Criterion fields
   and submits those two strict snapshots atomically with one reason. No other
   save bundles blocks. Client schemas improve feedback, but the application and
   database repeat all normalization and validation.
3. `edit_strategy` locks the Strategy and both Brain roots; rejects a stale base,
   stale upstream Brain, unsupported content, missing reason, or normalized no-op.
4. Success copies unchanged item lineage, writes explicit human-reason lineage
   for changed items, one immutable version, one `strategy_edit` Feedback Event,
   current pointer/lock, idempotency response, and redacted audit atomically.
5. The previous approval row/pointer remains historical. Since current no longer
   equals latest approved, the readiness gate relocks immediately.

### Chat question, warning, refusal, or proposal

```mermaid
flowchart LR
  M[Persist bounded Member message and exact bases] --> Q[Queue IDs-only A4 event]
  Q --> Wake[Best-effort shared scan wake after commit]
  Wake --> C[Claim and reload exact Brains, current Strategy, history manifest]
  C --> V{Strict assistant outcome}
  V -->|grounded_explanation| A[Persist answer + sources]
  V -->|pushback_warning| Warn[Persist warning + sources + flagged exact proposal]
  V -->|out_of_scope_refusal| R[Persist topic; server derives safe screen help]
  V -->|proposed_change| P[Persist answer + exact durable pending proposal]
  A --> N[No Strategy mutation]
  Warn --> N
  R --> N
  P --> N
```

The four outcomes are mutually exclusive at the transport boundary:

```ts
type StrategyAgentOutcomeV1 =
  | Readonly<{
      kind: "grounded_explanation";
      message: string;
      sources: readonly GroundedSourceRef[];
      proposal: null;
    }>
  | Readonly<{
      kind: "pushback_warning";
      message: string;
      warningCode: "brain_contradiction";
      sources: readonly GroundedSourceRef[];
      proposal: ProposedBlockChangeV1 | null;
    }>
  | Readonly<{
      kind: "out_of_scope_refusal";
      message: string;
      topic:
        | "rejection_diagnosis"
        | "feedback_corpus_analysis"
        | "pipeline_performance"
        | "candidate_or_sourcing_execution"
        | "outreach_or_messaging"
        | "unrelated";
      sources: readonly [];
      proposal: null;
    }>
  | Readonly<{
      kind: "proposed_change";
      message: string;
      sources: readonly GroundedSourceRef[];
      proposal: ProposedBlockChangeV1;
    }>;
```

Every object is strict and versioned; assistant `message` is normalized 1–4000
code points. `ProposedBlockChangeV1` contains a nonempty unique changed-block
list, exact canonical full after-state for each named block, source references,
and no command/apply flag. Application code recomputes its diff/checksum.

- `grounded_explanation` answers a question using cited exact Brain/Strategy
  items and proposes no mutation;
- `pushback_warning` identifies the exact contradiction and evidence and, when
  the requested Strategy mutation is otherwise valid, stores its exact proposal
  with `requires_warning_acknowledgement=true`. The UI labels confirmation
  “Apply despite this Brain conflict”; the original CPL request remains the
  reason. If no valid Strategy representation exists, it stores no proposal;
- `out_of_scope_refusal` uses a controlled code for rejection diagnosis,
  feedback-corpus/A8 analysis, pipeline performance, candidate work, outreach,
  or unrelated requests and contains no proposal. The model cannot emit a URL or
  destination. After the same Role authorization check, the web projection maps
  the persisted topic through one localized allowlist:

  | Topic                             | Controlled relevant-screen help                                                                                                                                                      |
  | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | `rejection_diagnosis`             | “Review queue” (`/roles/<roleId>/review`), where individual CPL decisions belong; named but not linked while that route is fixture-only/unavailable, and no diagnostic claim is made |
  | `feedback_corpus_analysis`        | “Strategy learning diff” on the Sourcing screen, explicitly unavailable until A8; no invented anchor/action                                                                          |
  | `pipeline_performance`            | “Role overview” (`/roles/<roleId>`), with text that conversational diagnostics are not available                                                                                     |
  | `candidate_or_sourcing_execution` | “Sourcing runs” in the same page's labelled A5 preview, named but not linked to a persisted result                                                                                   |
  | `outreach_or_messaging`           | The existing authorized Outreach tab (`/roles/<roleId>/outreach`); A4 changes no B-owned component or behavior                                                                       |
  | `unrelated`                       | Strategy-agent scope help only; no fabricated destination                                                                                                                            |

  A link is rendered only for an already-real, truthful authorized destination;
  future/fixture destinations render their screen name plus unavailable state.
  Route strings and availability are server-owned constants, the Role ID comes
  from the authorized loader (never model/message text), and tests prove no
  external/open redirect, cross-Role path, or fixture-as-live claim;

- `proposed_change` stores an exact changed-block list, full canonical after-state
  for those blocks, base/checksum/lock, deterministic diff/checksum, and sources.

Ordinary assistant prose cannot be parsed as approval. A “yes” chat message is a
new turn, not confirmation. Confirmation is an explicit labelled control bound
to a proposal ID/checksum; a flagged warning additionally requires the exact
warning acknowledgement bit in the command and database predicate.
Chat submit and explicit turn retry use the same non-fatal post-commit scan wake
contract as generation, with command-returned outbox/correlation IDs; no message
text enters that wake event.

### Confirm a durable proposal

1. The review UI renders the persisted proposal diff, its base version, exact
   originating Member message, and a stale/no-op indicator.
2. Confirmation sends identifiers, expected base/checksum/lock, proposal
   checksum, the required warning acknowledgement when flagged, idempotency key,
   and correlation—not replacement Strategy content.
3. The database locks and revalidates the pending proposal, originating message,
   current Strategy, upstream Brains, normalized after-state, sources, and diff.
4. A byte-identical after-state becomes `no_change`; a changed base becomes
   `stale`; rejected/already-confirmed is an exact replay or conflict. These
   paths append no version and no Feedback Event.
5. Success applies the stored changed blocks, preserves every untouched block,
   creates exactly one version and exactly one Feedback Event, records the exact
   normalized Member message as both reasons, marks the proposal confirmed, and
   advances the pointer in one transaction. The confirmed proposal remains
   durably visible with its new Strategy version and saved reason after reload;
   it is not replaced by transient toast state.

### Approve exact current Strategy

The UI requires an explicit review checkbox/confirmation that names the version.
The command locks the Strategy and Brain roots; validates schema, source
integrity, current pointer/checksum, current upstream pointers, and exact Role
Brain approval; inserts one append-only approval; and moves only the approved
pointer. There is no AI/provider call and no Role activation. A later generated,
direct-edited, or confirmed version advances only `current_version_id`, so the
old approval remains auditable and readiness becomes false.

### A5 readiness check

```mermaid
flowchart TD
  S[A5 asks for Role Strategy] --> L{Role and Company active?}
  L -->|no| X[not_ready; no content]
  L -->|yes| V{Current schema-v2 Strategy?}
  V -->|no| X
  V -->|yes| A{Approval row and latest-approved = exact current?}
  A -->|no| X
  A -->|yes| R{Pinned Role Brain = exact current and exactly approved?}
  R -->|no| X
  R -->|yes| C{Pinned schema-v2 Company Brain = exact current?}
  C -->|no| X
  C -->|yes| N{No legacy-unverified Company section/item?}
  N -->|no| X
  N -->|yes| M{Filters/Criteria schema + mapping exactly supported?}
  M -->|no| X
  M -->|yes| O[Return immutable content + checksums + mapping contract]
```

Future A5 first receives this read model for display/planning, then its start-run
command must lock and repeat the same predicate with expected Strategy/root IDs,
root lock, content/grounding checksums, exact Filters/Criteria schema versions,
and the compiler-supported mapping-contract ID in one PostgreSQL transaction
before persisting a Sourcing Run. A4 does not create that command, run, provider
request, or candidate row.

## State models

### Derived Strategy workspace states

These are derived from canonical rows; they are not a second mutable status on
`app.strategies`.

| State                  | Exact derivation                                                                                                              | Permitted primary action                                               | A5 ready? |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | --------- |
| `not_started`          | No current version and no active/terminal surfaced generation                                                                 | Generate, if Brain prerequisites pass                                  | No        |
| `queued`               | Current generation job `pending` and event not terminal                                                                       | Wait/cancel via archival only                                          | No        |
| `processing`           | Job `processing` with valid lease                                                                                             | Wait                                                                   | No        |
| `retrying`             | Pending/processing retry attempt > 1 or next retry scheduled                                                                  | Wait; no duplicate request                                             | No        |
| `generated_unreviewed` | Current supported version from generation, exact Brains, no exact-current approval                                            | Edit/chat/approve                                                      | No        |
| `changed_unreviewed`   | Current supported direct/agent version, exact Brains, no exact-current approval                                               | Edit/chat/approve                                                      | No        |
| `approved`             | Full A5 predicate true                                                                                                        | Edit/chat; future A5 may read                                          | Yes       |
| `stale`                | Current Strategy pins a non-current Brain, Role Brain is no longer exactly approved, or content/mapping schema is unsupported | Regenerate; history remains readable                                   | No        |
| `failed`               | Latest relevant job terminal failed/dead-lettered and no current supported replacement                                        | Retry exact work when bases still current, otherwise regenerate/resend | No        |
| `unavailable`          | Root/read/config/schema prerequisite unavailable or Role/Company inactive                                                     | Controlled guidance; no call                                           | No        |
| `conflict`             | Last command observed stale lock/base/idempotency mismatch                                                                    | Reload; no durable Strategy state named conflict                       | No        |

A current version after an edit is “changed/unreviewed,” not “stale,” unless an
upstream Brain pointer also changed. `latest_approved_version_id` may still point
to an older version for history, but only exact equality is readiness.

### Job and proposal transitions

| Aggregate           | Allowed transition                                     | Cause/result                                                                                                                                                                                                                                 | Forbidden shortcut                                                                                  |
| ------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Generation/turn job | absent → `pending`                                     | Member command persists intent/outbox                                                                                                                                                                                                        | Creating AI work only in Inngest/browser                                                            |
| Job                 | `pending` → `processing`                               | Fenced claim increments execution attempt/sets lease                                                                                                                                                                                         | Claim without exact base recheck                                                                    |
| Same durable job    | `processing` → `pending`                               | Automatic retryable execution failure below max releases the claim and throws the controlled Inngest-retry signal; the next successful claim alone increments execution count and creates its one AI run                                     | SDK/internal retry or a new business intent                                                         |
| Job                 | `processing` → `succeeded`                             | Token/current-base completion commits validated result                                                                                                                                                                                       | Success before immutable result exists                                                              |
| Job                 | `pending` → `failed`                                   | Its exact latest expected outbox row is already `dead_lettered`; recovery sets `dispatch_dead_lettered`/completion time, reuses or ensures the generic `outbox_event:<expectedOutboxId>` task, and creates no Strategy-key task or republish | Leaving an undispatchable pending job forever, duplicating tasks, or treating it as an AI execution |
| Bound job           | `pending` → `dead_lettered`                            | Only replay of the SDK-derived failure handler after an operator has verified that the exact stored Inngest run is terminal; the existing dead-letter function rechecks exact job/latest-outbox/stored-run identity                          | Automatic age inference, killing a live/retrying run, or direct status/counter edits                |
| Job                 | `pending` or `processing` → `failed`                   | Non-retryable config/retired-prompt/refusal/schema/authorization state                                                                                                                                                                       | Fake content fallback                                                                               |
| Job                 | `pending`, `processing`, or `failed` → `dead_lettered` | Explicit max-six DB executions/recovery exhaustion                                                                                                                                                                                           | Infinite retry                                                                                      |
| Job                 | `pending` or `processing` → `cancelled`                | Brain/Strategy input stale, Role/Company archived, or requester revoked                                                                                                                                                                      | Cancelling another capability's job                                                                 |
| Proposal            | absent → `pending`                                     | Valid changed proposal stored with exact base/full after-state                                                                                                                                                                               | Browser-only diff                                                                                   |
| Proposal            | absent → `no_change`                                   | Provider outcome normalizes to current content                                                                                                                                                                                               | Offering an Apply action                                                                            |
| Proposal            | `pending` → `confirmed`                                | One atomic successful apply                                                                                                                                                                                                                  | Confirming against another base                                                                     |
| Proposal            | `pending` → `rejected`                                 | Explicit Member rejection                                                                                                                                                                                                                    | Deleting it                                                                                         |
| Proposal            | `pending` → `stale`                                    | Confirm detects a base/upstream mismatch and persists it; ordinary loads derive the same stale presentation without mutating from a `STABLE` function                                                                                        | Auto-rebasing AI changes or a loader update                                                         |

All job terminal rows retain error code, safe detail, attempt/provenance, and
recovery history. Automatic Inngest/database execution retry reuses that same
durable job and advances its bounded execution counter. An explicit Member retry
after terminal failure is a new `job_runs` row/detail/outbox linked to the exact
terminal predecessor; it never rewinds the old job. Contract and pgTAP tests keep
the two meanings distinct.

## Application ports and adapter responsibilities

Package direction remains `contracts → domain → application → adapters/apps`, as
enforced by the checked TypeScript/dependency rules in
[`docs/TYPESCRIPT_ARCHITECTURE.md`](../TYPESCRIPT_ARCHITECTURE.md) lines 70–87.

| Package                 | Planned public responsibility                                                                                                                                                                                      | Must not own                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| `@provena/contracts`    | Strict Strategy content/message/proposal/readiness schemas; event payloads/A4 ownership list; versioned data-only `strategy-crustdata` path/operator manifest, mapping ID, and golden input/expected-wire fixtures | Business transitions, SQL, provider SDK/client/call           |
| `@provena/domain`       | Provider-neutral normalization, content/source invariants, deterministic renderer/checksum input, state/readiness derivation, proposal/no-op rules                                                                 | Next.js, Supabase, Inngest, OpenAI or Crust paths/wire types  |
| `@provena/application`  | Generate/retry/load/edit/approve/chat/confirm/reject use cases and ports; safe error/result mapping; orchestration around sensitive steps                                                                          | SQL details or SDK construction                               |
| `@provena/database`     | Protected-function repositories, row/result runtime parsing, transaction-bound readiness projection                                                                                                                | Direct table DML or business fallback                         |
| `@provena/integrations` | Production-safe unavailable Strategy generator/agent sentinels first, then P5 OpenAI adapters behind the same ports                                                                                                | Persistence, confirmation, Crust, B providers, or test fake   |
| `@provena/testkit`      | Synthetic Brain/Strategy fixtures and deterministic fake generator/agent responses/failures                                                                                                                        | Production fallback or secrets                                |
| `apps/workflows`        | A4 dispatcher, generation/agent Inngest functions, step/concurrency/retry composition, A4 recovery                                                                                                                 | Canonical state or another lane's semantics                   |
| `apps/web`              | Authenticated server actions, loaders, live Strategy panel, truthful A5 preview boundary, localized accessible controls                                                                                            | Durable proposal state, content authorization, provider calls |

Application ports are explicit:

```ts
interface StrategyReadStore {
  loadWorkspace(input: AuthorizedRoleInput): Promise<StrategyWorkspaceResult>;
}
interface StrategyConversationReadStore {
  loadConversation(
    input: AuthorizedRoleCursorInput,
  ): Promise<StrategyConversationResult>;
}
interface StrategyGenerationCommandStore {
  request(input: RequestStrategyGeneration): Promise<GenerationRequestResult>;
  retry(input: RetryStrategyGeneration): Promise<GenerationRequestResult>;
}
interface StrategyReviewCommandStore {
  edit(input: DirectStrategyEdit): Promise<EditResult>;
  approve(input: ApproveExactStrategy): Promise<ApprovalResult>;
}
interface StrategyAgentCommandStore {
  submit(input: SubmitStrategyMessage): Promise<AgentRequestResult>;
  retry(input: RetryStrategyTurn): Promise<AgentRequestResult>;
  confirm(input: ConfirmStrategyProposal): Promise<ConfirmationResult>;
  reject(input: RejectStrategyProposal): Promise<RejectionResult>;
}
interface ApprovedStrategyForSourcingStore {
  loadApprovedForSourcing(roleId: string): Promise<SourcingStrategyResult>;
}
interface StrategyGenerationStore {
  registerWorkflowRun(
    input: WorkflowRunRegistration,
  ): Promise<RegistrationResult>;
  claim(input: ClaimInput): Promise<ClaimedStrategyGeneration | ControlledStop>;
  loadSensitiveInput(input: {
    jobId: string;
    claimToken: string;
  }): Promise<ExactStrategyGenerationInput>;
  heartbeat(input: HeartbeatInput): Promise<HeartbeatResult>;
  complete(input: CompleteGenerationInput): Promise<CompletionResult>;
  fail(input: FailWorkInput): Promise<FailureResult>;
  deadLetter(input: DeadLetterInput): Promise<DeadLetterResult>;
}
interface StrategyAgentStore {
  registerWorkflowRun(
    input: WorkflowRunRegistration,
  ): Promise<RegistrationResult>;
  claim(input: ClaimInput): Promise<ClaimedStrategyTurn | ControlledStop>;
  loadSensitiveInput(input: {
    jobId: string;
    claimToken: string;
  }): Promise<ExactStrategyAgentInput>;
  heartbeat(input: HeartbeatInput): Promise<HeartbeatResult>;
  complete(input: CompleteAgentTurnInput): Promise<AgentCompletionResult>;
  fail(input: FailWorkInput): Promise<FailureResult>;
  deadLetter(input: DeadLetterInput): Promise<DeadLetterResult>;
}
interface StrategyRecoveryStore {
  recover(limit: number): Promise<StrategyRecoverySummary>;
}
interface StrategyGenerator {
  generate(
    input: ExactStrategyGenerationInput,
  ): Promise<StrategyGenerationResult>;
}
interface StrategyAgent {
  respond(input: ExactStrategyAgentInput): Promise<StrategyAgentResult>;
}
```

Member command, worker, and future-A5 read repositories remain separate, so a
worker cannot invoke Member edit/confirmation and A5 cannot acquire a mutation
port. After a committed `created`/retry result, the `apps/web` Server Action calls
the existing transport-local `scheduleCommittedOutboxWake({outboxEventId,
correlationId}): void`; its Next `after()` callback catches/logs wake failures and
the action neither awaits publication nor moves that dependency into
`@provena/application`. Fake generator/agent ports are dependency injection in
test factories only. The A4 dispatcher composes the
existing shared outbox dispatch/publisher ports with `StrategyRecoveryStore`; it
does not invent a second claim/mark/fail abstraction. Both Inngest consumers
register the workflow run before work, load sensitive input by exact
`{jobId,claimToken}`, heartbeat the exact claim, and route final Inngest failure
through `deadLetter`/`onFailure` with `recordId`, `outboxEventId`, and the failed
main workflow run ID from `event.data.run_id`. The SDK-derived failure handler is
a distinct function run; its own context `runId` is never used as the original
run fence.

## Event and workflow ownership

### Exact A4 publication lane

P1 registers `provena/strategy.generate.requested.v1`; P4 adds
`provena/strategy-agent.respond.requested.v1`. Each strict schema extends the
checked common outbox envelope without changing it. `recordId` is the exact A4
`job_runs.id`; the worker reloads Strategy/job detail from that ID. Both payloads
contain only:

```json
{
  "schemaVersion": 1,
  "recordId": "job-run-uuid",
  "outboxEventId": "outbox-uuid",
  "companyId": "uuid",
  "roleId": "uuid",
  "candidacyId": null,
  "correlationId": "uuid",
  "causationId": "member-message-uuid-or-null"
}
```

Both schemas narrow Company/Role/outbox IDs to non-null and candidacy to null;
`causationId` remains UUID-or-null because delivery history is explicit. Every
fresh generation lineage—first-ever or changed-input regeneration—uses null; an
initial agent request uses the originating Member-message UUID; an explicit
Member retry uses the predecessor outbox UUID; and every bounded recovery
publication uses the immediately preceding outbox UUID. Exact base/parent
provenance for regeneration stays in the job detail/version rather than being
misrepresented as event causation.
The original command correlation is preserved by recovery, while an explicit
retry has its new command correlation. `app.outbox_events` stores
`aggregate_type='strategy'`, `aggregate_id=<exact Strategy root ID>`,
`payload_schema_version=1`, and row correlation/causation values exactly equal to
the payload. A new job's initial row uses idempotency
`strategy:<generation|agent>:<jobId>:initial`; the one preclaim-orphan replacement
uses `...:preclaim:<expectedOutboxId>`; and an expired-lease recovery uses
`...:lease-recovery:<executionAttemptCount>`. Exact job/outbox expectations,
uniqueness, and stored request hashes make each derivation replay-safe.

The event carries no Strategy ID (available from the job), Brain or Strategy
content/checksum, chat message, reason, person/candidate data, prompt, provider
response, credential, email, or URL. The worker distrusts payload scope and
reloads the exact job by `recordId`. Registry metadata assigns generation to the
`bulk` workload lane and agent response to `interactive`; these labels are
observability, not concurrency control.

`a4StrategyOutboxEventNames` is a frozen exact list. Add it to the registry's
separately-owned exclusion union so `genericOutboxEventNames` continues to mean
registered events excluding A2, A3, and A4. `dispatch-a4-strategy-outbox-v1`
calls the existing caller-list `dispatchOutboxBatch` with only that A4 list on
the `provena/outbox.scan.requested.v1` trigger and `*/1 * * * *` schedule. It
uses the checked dispatcher policy unchanged: concurrency 1, Inngest retries 8,
batch 50, 300-second outbox lease, and 200-second run budget. A publication row
has at most eight attempts within 24 hours, with base delays
`5s,30s,2m,10m,30m,2h,6h` and deterministic ±20% UUID jitter. It uses unchanged
generic claim/mark/fail SQL; it does not change the generic, A2, or A3 dispatcher
factory/configuration/event semantics.

The dispatcher separately invokes bounded `recoverStrategyWork(25)`; 25 is a
recovery scan limit, not dispatch batch size. The SQL function accepts only that
limit: all 10-minute/120-second eligibility and terminal timestamps use checked
PostgreSQL `transaction_timestamp()`, never an application-supplied clock.
Recovery locks the exact job/detail and `job_runs.workflow_outbox_event_id` row
before choosing one mutually exclusive branch. If that latest row is already
`dead_lettered` after generic publication exhaustion or permanent publication
failure, it marks a still-pending job `failed` with `dispatch_dead_lettered`,
reuses/ensures the shared finalizer's exact
`provider_failure/outbox_event:<expectedOutboxId>` task, creates no
`strategy_job:*` duplicate, and never republishes it. Otherwise, a
published job with no registered Inngest run for 10 minutes gets exactly one
idempotent preclaim replacement for that latest delivery. If the replacement
also has no run after 10 minutes, recovery dead-letters the job and creates one
A4-native `provider_failure/strategy_job:<jobId>` task. Max-execution exhaustion
uses that same Strategy-job key. Separately, an expired 120-second processing lease
requeues the same job, installs at most one recovery event for that exact
execution-attempt number, and resets the new delivery's preclaim count while the
count is below six and every pinned input/prompt/requester remains valid;
otherwise it cancels or dead-letters with a safe code. Each recovery event points
causally at the immediately prior outbox row and the next successful claim alone
increments the execution count. The shared outbox finalizer cannot infer this
linked A4 job state. Recovery may only reconcile A4
job/detail/outbox/operator-task rows; its unique delivery/attempt keys,
dead-letter-first branch, and six-execution cap prevent an unbounded republish
loop.

One state is intentionally not age-recovered: `pending` with a non-null registered
`inngest_run_id`. It can occur when a retryable execution released its claim and
the SDK-derived `onFailure` handler could not persist during an outage. The run
may still be live or retrying, so automatic SQL recovery never guesses terminality
from age, clears the run ID, or republishes it. A redacted age alert opens the
runbook. Under hosted-operations approval, an operator first verifies that the
exact stored main Inngest run is terminal, locates the exact failed derived
`generate-strategy-v1-failure` or
`respond-to-strategy-message-v1-failure` run, and uses Inngest's supported
single-run **Rerun** action (dashboard, or the documented CLI/REST equivalent) on
that derived run only. The rerun has a new handler `runId`, but the replayed event
retains the original failed main ID in `event.data.run_id`; the handler must pass
that original ID with the exact job ID, latest outbox ID, and correlation ID to
the same fenced capability-specific dead-letter function. Passing the new handler
run ID is a tested no-op. Live/different/superseded identities remain no-ops, and
exact original-run replay converges idempotently. There is no arbitrary status or
counter-edit command.

Registry exact-count
tests, workflow route registration, package exports, deploy scripts, and CI
function-list assertions change atomically whenever an A4 event/consumer is
added, so there is never a window where generic owns the event or an event has no
checked consumer. The checked route has 12 served registrations at the planning
base, including three SDK-derived failure registrations. P1 adds
`dispatch-a4-strategy-outbox-v1`, `generate-strategy-v1`, and its SDK-derived
`generate-strategy-v1-failure` (expected 15 total; trigger counts 2, 1, 1). P4
adds `respond-to-strategy-message-v1` and its derived
`respond-to-strategy-message-v1-failure` (expected 17; trigger counts 1, 1).
Route tests assert the exact served `provena-workflows-*` IDs and counts in each
owning slice.

### Inngest execution policy

| Function                         | Trigger/retry/concurrency                                                                             | Steps and deadlines                                                                                                                                                      |
| -------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `generate-strategy-v1`           | exact generation event; Inngest retries 5; global concurrency 4; per `roleId` concurrency 1           | claim → sensitive load → one provider request → persist completion; 30-second provider abort inside bounded function execution; lease heartbeat around the provider step |
| `respond-to-strategy-message-v1` | exact agent event; retries 5; global concurrency 10; per `roleId` concurrency 1                       | claim → sensitive load → one provider request → persist assistant outcome/proposal; same deadline/fencing                                                                |
| `dispatch-a4-strategy-outbox-v1` | scan event + every minute; concurrency 1; retries 8; dispatch batch 50 and separate recovery limit 25 | recover bounded A4 work; claim exact A4 events under 300-second leases; send; fenced mark/fail within 200-second run budget                                              |

Database execution count is capped at six, independently of transport replay.
One claimed execution creates one `ai_runs` row keyed by job/execution; OpenAI
SDK retries are zero. Inngest retries may replay steps, but database idempotency
and claim tokens prevent a second committed result. `retries: 5` means at most
six function attempts; A4 does not invent or sleep for an undocumented fixed
Inngest backoff. The 120-second lease and minute recovery sweep are the durable
fallback. No function calls Crustdata, Instantly, HeyReach, Slack, or a B command.

Retry classification is closed. Retryable: abort/timeout/HTTP 408, connection or
provider unavailable, HTTP 429 rate limit except credit exhaustion, HTTP 5xx,
and transient database faults (which throw for Inngest retry under the same
fence). Non-retryable: missing capability configuration/prompt, retired prompt,
HTTP 401 authentication, HTTP 403 permission, credits/budget exhausted, refusal,
incomplete/truncated response, unknown provider status/failure, invalid strict
schema, unknown fields, bad/missing sources, ungrounded output, and
`input_too_large`. Non-retryable output never creates a version/message claiming
success. Any taxonomy change is a contract change with tests, not adapter
judgment.

## AI input, output, and production adapter contract

### Exact inputs and grounded output

Generation loads the complete exact approved Role Brain snapshot and complete
exact supported/unknown Company Brain snapshot after claim. At initial agent
submission, the database allocates the new Member message at sequence `N`, pins
`message_history_through_sequence_number=N` and the current Strategy's exact
version number `V`, and hashes one canonical manifest containing every immutable
conversation message `1..N` plus every same-Strategy version `1..V` with its
metadata, normalized reason, block diff, content/grounding checksums, and source
keys. The job also pins the current Strategy content/source manifest and exact two
Brain versions. A retry copies `N`, `V`, and that checksum and is unavailable once
a later conversation row exists. Initial submission also freezes the transaction's
UTC `input_as_of_date` and the exact NFC/trimmed `1..500`-code-point Company-name
and Role-title values used by the agent input, because those two identity fields
can change while the remaining business facts are reconstructed from immutable
versioned rows.

Sensitive load reconstructs exactly those contiguous prefixes, verifies every
row's conversation/Strategy membership and the manifest checksum, and fails
`history_integrity_failed` rather than accepting a gap, later message, altered
intent, or browser/process snapshot. Later persisted messages can never change an
older turn's input. The history is lossless but bounded: if complete two-Brain,
current-Strategy, message `1..N`, and version `1..V` input would exceed the
frozen structural bound, submission fails `input_too_large` before creating a
conversation, message, job, or outbox row. The schema-v1 business-data envelope
is canonical compact JSON with recursively UTF-8/C-sorted object keys and
ordered arrays; it excludes the prompt template, output schema, and provider
transport scaffold, and excludes the two recorded count fields from its own
measurement. Its lowercase SHA-256 is stored as `input_envelope_checksum`. It is
accepted only when all four ceilings hold:

- at most 900,000 UTF-8 bytes;
- at most 250,000 Unicode code points;
- at most 1,000 messages, including the new Member message; and
- at most 1,000 Strategy versions.

Nothing silently truncates a reason, discards history, or omits a current Brain
fact. Sensitive load reconstructs the identical envelope, counts, and SHA-256;
retry copies the captured `N`, `V`, UTC date, bounded identity snapshots, counts,
and checksum rather than deriving a new transaction date or reading later
identity/history. Claim, sensitive load, completion, and recovery fail closed on
any fingerprint mismatch. These are structural ceilings; P5 adds exact model
token caps from evaluation evidence within them.

Prompt rules require the model to:

- use only supplied Brain facts and explicitly identify unknown Company coverage;
- emit only the strict closed Filters/Criteria or assistant union;
- attach every generated Filter/criterion/grounded claim to supplied stable
  source keys;
- distinguish a compilable hard exclusion from a scoring penalty;
- push back when a request contradicts either exact Brain, and refuse A8,
  candidate, pipeline, outreach, or unrelated analysis;
- never emit raw Crust/OpenAI syntax, candidate data, hidden reasoning, or a
  claim that a change was applied/reviewed.

The provider wire uses per-request opaque aliases from the input manifest—not
database UUIDs—as source keys. Application validation resolves each alias to the
exact pinned Brain item UUID, Strategy item/version, or captured Member message;
an unknown, duplicate, or cross-manifest alias is invalid. It then reparses
with strict runtime schemas, canonicalizes, validates total Crust mapping,
recomputes display/checksums/diff, and rejects unknown keys/properties. Provider
JSON is evidence, not authority. Database completion repeats structural,
scope/source, base, and checksum validation.

### Provider behavior, privacy, timeout, and cost

The production adapter follows the checked A2/A3 Responses pattern and current
[OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
and [data controls](https://developers.openai.com/api/docs/guides/your-data)
documentation, both checked 2026-09-03:

- one Responses request, strict JSON schema, `store: false`, no tools/web search,
  no SDK retry, explicit abort at 30 seconds, bounded output tokens;
- no candidate/person/contact/transcript bytes or credentials; only the exact
  private Brains, Strategy, bounded chat/history, stable evidence keys, and
  instruction scaffold;
- no production fake fallback. A missing key/model/prompt becomes persisted
  `provider_not_configured`/`prompt_unavailable`; refusal, auth, rate limit,
  timeout, malformed/truncated/ungrounded output, and unknown provider error map
  to distinct safe codes;
- production composition requires both the shared valid `OPENAI_API_KEY` and an
  A4-capability gate: optional literal-`"1"`
  `A4_STRATEGY_GENERATION_AI_ENABLED` or
  `A4_STRATEGY_AGENT_AI_ENABLED`, each defaulting false in the strict workflow
  config. A key already configured for A2/A3 cannot activate A4. The corresponding
  prompt must also be active; absent/false config injects the unavailable port.
  P5 seeds reviewed prompts inactive, and a later authorized prompt activation
  plus environment gate is the explicit production switch;
- the environment gate is an execution/spend switch, not a submission switch:
  clearing it makes already-created or newly queued work end in a controlled
  unavailable state but does not prevent a protected command from persisting
  intent or charging its bucket while a prompt is active. To stop new durable
  intents, remove/disable the web entry point and, under hosted DB authority,
  retire the active capability prompt; tests keep those effects distinct;
- successful `ai_runs.output_json` contains only the normalized validated
  structured result needed for provenance. Failed/refused/invalid executions
  retain status, controlled code, hashes/sizes and usage metadata—not raw provider
  output or an error body that may echo private input;
- store provider response ID/model and token usage when returned, `unknown` cost
  evidence when no reviewed model-price row exists, and never calculate a made-up
  cost. `store: false` is not documented as zero-data-retention and cannot satisfy
  the separate Security/Legal retention gate by itself;
- no live request is a CI or rollout prerequisite. Synthetic contract fixtures
  and injected fakes cover success, refusal, failure, and races.

Production model choice, prompt activation, token caps, acceptable grounded
accuracy, account retention, and spend/alert thresholds remain gated open
decisions. P5 adds the inactive prompts, adapters, and default-off configuration
surface. Activating a prompt or either A4 environment gate—and therefore enabling
a paid call—is a separate environment-owned action outside this stack.

## Web composition, states, and accessibility

### Truthful mixed live/preview route

The sourcing page begins accepting `params.roleId`, authenticates, and loads the
live Strategy workspace through a server-only application use case. Keep a
dedicated core `StrategyPanel` error/loading boundary, P4's independently loaded
`StrategyAgentPanel` boundary, and an `A5PreviewBoundary`:

- Strategy identity, content, versions, provenance, jobs, messages, proposals,
  approval, and readiness are live and may use only persisted loader data;
- the existing run/candidate composition remains deterministic preview, but one
  persistent localized heading states “Sourcing preview — sample data, not
  saved,” every A5 action is disabled/non-submitting, and no stored/real-time/
  reviewed claim is shown;
- if product review rejects keeping sample data, the compatible implementation
  is an explicit “Sourcing runs unavailable until A5” card. It must not replace a
  Strategy failure with fixture Strategy content;
- Strategy and A5 preview have independent error boundaries. A failed Strategy
  load leaves the labelled A5 preview visible; a preview/component failure leaves
  live Strategy usable. A P4 conversation-load failure shows a retryable agent
  card without hiding the live Filters/Criteria/review controls, and a core
  Strategy failure never substitutes chat or fixture Strategy content.

Direct navigation is fail closed while preserving checked route semantics:
unauthenticated requests use the existing login flow; an inactive/mismatched
Member redirects to `/not-authorized`; a missing/inaccessible Role becomes the
existing 404; and only an authorized existing archived/inactive Company-Role pair
or unmet Brain prerequisite renders the non-leaking locked/unavailable Strategy
state. The Role header's disabled-tab gate remains navigation guidance, never
authorization.

### UI state matrix

| State                         | Visible content and action                                                                                                                                                           | Accessibility/focus behavior                                                                                                                                                                                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Not started                   | Exact Brain prerequisite summary; button label is exactly “Generate from Brain” and is enabled only when eligible; no prompt field/control exists                                    | Disabled control has adjacent textual reason, not tooltip-only                                                                                                                                                                                                                         |
| Queued                        | Version-neutral queued status and request time; controls disabled                                                                                                                    | `role="status"`; no endlessly verbose live region                                                                                                                                                                                                                                      |
| Processing                    | Persisted processing/attempt state                                                                                                                                                   | `aria-live="polite"`; reduced motion replaces spinner animation                                                                                                                                                                                                                        |
| Retrying                      | Attempt and safe retry state, not a fake percentage                                                                                                                                  | Text conveys retry; no countdown required                                                                                                                                                                                                                                              |
| Generated/unreviewed          | Filters, Criteria, exact version, two Brain versions, generator/prompt/model/usage status, and persisted Company Brain partial/all-unknown warning when applicable; Edit/Ask/Approve | “Unreviewed” and coverage warning use text/icon, not color alone; heading receives focus after generation reload                                                                                                                                                                       |
| Changed/unreviewed            | Same plus creation channel/author/reason                                                                                                                                             | Approval control names exact version                                                                                                                                                                                                                                                   |
| Approved                      | Reviewer/time and exact version; future-A5 readiness badge                                                                                                                           | Badge includes text and accessible description                                                                                                                                                                                                                                         |
| Stale                         | Read-only history plus exact upstream reason; Regenerate when eligible                                                                                                               | Alert is focusable after conflict-triggered reload                                                                                                                                                                                                                                     |
| Failed/dead-lettered          | Safe error code/message, attempt/time, exact retry eligibility                                                                                                                       | Retry label describes action; error summary linked to control                                                                                                                                                                                                                          |
| Unavailable                   | Not-found/archive/config/legacy/schema state without leaking existence across scope                                                                                                  | Correct 404/locked semantics; no provider button when config missing                                                                                                                                                                                                                   |
| Conflict                      | Preserve unsaved form/message; reload comparison and retry guidance                                                                                                                  | Focus error summary; announce stale data once                                                                                                                                                                                                                                          |
| Grounded answer               | Assistant kind plus source affordances                                                                                                                                               | Conversation uses `role="log"`, an accessible name, and `aria-live="polite"`; only the newly appended assistant message is announced, citations are keyboard reachable, and focus stays in the composer/current control                                                                |
| Pushback                      | Warning label and contradiction sources; exact valid proposal gets a distinct “Apply despite this Brain conflict” action, otherwise no Apply                                         | Warning icon plus text; acknowledgement is explicit; follow-up composer remains available                                                                                                                                                                                              |
| Out-of-scope refusal          | Controlled explanation of supported Strategy topics plus server-derived relevant-screen label/link or explicit unavailable state                                                     | Not styled as provider/system error; no model-authored URL and no active link to fixture-only content                                                                                                                                                                                  |
| Pending proposal              | Persisted inline chat message contains exact block diff, base version, originating reason, Confirm/Reject; an AlertDialog may supplement the inline review but never replace it      | The appended proposal summary is politely announced without focus theft and names the available Confirm/Reject actions; inline controls are next in DOM order and keyboard reachable; supplemental dialog traps focus, starts at heading, names actions, and returns focus to launcher |
| Confirmed/applied proposal    | Persisted terminal message names the exact new Strategy version and exact saved Member-message reason after reload                                                                   | Success is announced once; focus moves to the new version heading, then ordinary focus order resumes                                                                                                                                                                                   |
| Stale/no-op/rejected proposal | Persisted historical inline outcome; no active Confirm                                                                                                                               | Status exposed in text; disabled reason adjacent; survives reload                                                                                                                                                                                                                      |

All user-visible strings, labels, errors, statuses, and accessible names live in
`apps/web/messages/en.json` per
[`docs/LOCALIZATION.md`](../LOCALIZATION.md). Use semantic color utilities from
[`docs/COLOUR_SYSTEM.md`](../COLOUR_SYSTEM.md), documented typography roles from
[`docs/TYPOGRAPHY.md`](../TYPOGRAPHY.md), and existing shadcn/product primitives.
No literal color/arbitrary type utility is planned.

At 1280px, metadata leads to the two Strategy blocks in the PRD's explicit
side-by-side `Filters | Criteria` layout; the conversation panel sits beside that
pair only when a wider container still preserves usable block widths, otherwise
below it. At 768px and 320px, stack metadata, Filters, Criteria, actions, and
conversation in that logical order without horizontal page scrolling.
Tables/diffs receive a narrow scroll container only when necessary. Keyboard
users can activate each block's visible `Edit` link independently. Only one
block editor opens/saves at a time; its single-line reason appears after a
mechanical change and before `Save`, `Cancel` restores the prior block/focus, and
success focuses the new version heading. Users can also confirm/reject, approve,
close, and return focus without a pointer. Every field has a programmatic
label/error. Forms preserve values on server error and use `aria-describedby`;
dialogs restore focus. Honor reduced motion and visible focus. This follows the
installed Next 16.3.3 guidance in
`apps/web/node_modules/next/dist/docs/01-app/02-guides/forms.md`,
`apps/web/node_modules/next/dist/docs/01-app/02-guides/data-security.md`,
`apps/web/node_modules/next/dist/docs/01-app/01-getting-started/10-error-handling.md`,
and `apps/web/node_modules/next/dist/docs/03-architecture/accessibility.md`:
Server Actions are untrusted POST boundaries and must repeat auth/validation.
Queued/processing updates replace one status node rather than replaying the log.
When an asynchronous assistant answer, warning, refusal, or proposal appears,
the log announces that new message once without moving focus; explicit user
activation alone moves focus into a proposal review dialog. A “jump to latest
message” control appears when the user has scrolled away, rather than forcing
scroll or focus.

Direct editing never exposes JSON or Crust syntax. Filters use typed field,
scope, match/comparison and value controls; explicit group add/remove/reorder;
and a separately labelled hard-constraints list. Criteria use label/description,
effect, derived magnitude label, keyboard reorder buttons, and hard-constraint
references chosen only from the current draft's logical hard-leaf IDs. A
`same_employment_hard` editor visually separates ordinary correlated context
predicates from “Hard exclusion” leaves. Only leaves with all ancestors in the
draft predicate set to `all` are eligible for `hardLeafIds`; context-only or
`any`-branch IDs cannot be selected or referenced by Criteria. Destructive removal has an
accessible confirmation when it drops cited lineage. Ordinary saves send one
strict changed-block snapshot and the server reconstructs/checks the other block
from the exact base. Adding, removing, or converting a hard exclusion instead
opens the Filters editor's explicit “Hard exclusion” bundle fields for both the
mechanical Filter and readable criterion; one confirmation/reason submits both
strict snapshots and creates one version/Feedback Event. No other direct action
may change both blocks, and the server never silently auto-writes a matching
criterion. When a positive employment-scoped rule becomes or ceases to be hard,
the draft must move every positive predicate of that scope between `root` and the
scope's sole correlated hard group in the same bundle. The review shows each
moved context predicate, the exact before/after Boolean structure, and every
selected hard leaf before confirmation; there is no background move or semantic
rewrite. Server reconstruction enforces one group/scope and rejects partial,
ineligible, or stale moves. Hidden form values remain untrusted.

## Concurrency and idempotency matrix

| Race/replay                                            | Lock/idempotency key                                                                                                                                                                                                | Required result                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two Generate clicks or config rotates during replay    | scope `strategy.generate:<memberId>:<strategyId>`; request hash contains action, both actor IDs, Role/Strategy IDs, caller-supplied normalized intent, and exact expected bases—never server-selected prompt/policy | After revalidating the still-active actor and exact Role/Company scope, same key/hash returns the original pinned job even after prompt/policy rotation; only first creation selects them. Different active request returns `already_active`; one job/outbox                                |
| Concurrent requests at daily cap or policy rotation    | exact idempotency replay check, then unique capability/member/Role/UTC-day bucket `FOR UPDATE`; the immutable bucket policy is the applied job policy                                                               | At most the pinned limit commits; replay consumes no second unit; rotation does not change that day's cap or provenance; the next UTC-day bucket selects the active policy; rejected request creates no message/job/outbox                                                                  |
| Generation vs Role Brain edit/approval                 | capture Role Brain pointer/approval and root lock; recheck at claim/completion                                                                                                                                      | Changed pointer/approval cancels/stales output; no version                                                                                                                                                                                                                                  |
| Generation vs Company Brain edit/refresh               | capture Company Brain pointer/root lock; recheck                                                                                                                                                                    | Changed pointer stales output even if new content text matches                                                                                                                                                                                                                              |
| Generation vs direct edit                              | Strategy root `FOR UPDATE`, expected current/checksum/lock                                                                                                                                                          | First valid pointer move wins; late generation/direct command returns stale                                                                                                                                                                                                                 |
| Generation vs agent submit/execution                   | P4 cross-capability partial unique index on active `job_runs.subject_id`                                                                                                                                            | Exactly one pending/processing A4 AI job per Strategy/Role; second command returns `already_active`, so the two consumers cannot spend concurrently                                                                                                                                         |
| Two direct edits                                       | Member idempotency + expected base/checksum/lock                                                                                                                                                                    | One version/event; loser reloads; same exact request replays                                                                                                                                                                                                                                |
| Edit normalized to no change                           | canonical checksum                                                                                                                                                                                                  | Complete only the replayable idempotency result; no pointer, version, Feedback, or audit claiming edit; return `no_change`                                                                                                                                                                  |
| Chat submit replay or config rotates                   | scope `strategy.agent_message:<memberId>:<strategyId>`; hash includes action/actor/resource IDs, normalized message/conversation, and exact expected bases, not selected prompt/policy                              | After current authorization recheck, same command returns its originally pinned message/turn/outbox across config changes and consumes no second bucket unit                                                                                                                                |
| Two chat turns on Role                                 | cross-capability active-job index + conversation row sequence lock + Inngest role concurrency 1                                                                                                                     | Second returns `already_active`; messages remain ordered                                                                                                                                                                                                                                    |
| Concurrent/older explicit retry or A revoked/B retries | caller hash includes exact predecessor/bases and executing retry Member; lineage key/attempt uniqueness plus latest-member check                                                                                    | One successor pins the then-active prompt and B's UTC-day bucket policy, charges/rechecks B, and keeps A only as immutable originating message author where applicable; replay returns it, losing/old/fourth attempt is controlled, and an old agent turn with later messages is ineligible |
| Turn vs Strategy/Brain edit                            | captured all bases, claim/completion recheck                                                                                                                                                                        | No assistant proposal against hidden new truth; controlled stale message/turn                                                                                                                                                                                                               |
| Proposal confirm vs direct edit/generation             | proposal base/checksum/lock + root/Brain locks                                                                                                                                                                      | First pointer move wins; proposal becomes stale; no partial Feedback                                                                                                                                                                                                                        |
| Two confirmations                                      | proposal row/root lock + confirmation idempotency + one Feedback/version uniqueness                                                                                                                                 | Exactly one confirmed version/event; exact replay returns it                                                                                                                                                                                                                                |
| Confirm after reject/no-op                             | proposal one-way transition                                                                                                                                                                                         | Controlled terminal outcome; no version/event                                                                                                                                                                                                                                               |
| Two approvals                                          | version/checksum/lock, unique approval/version, idempotency                                                                                                                                                         | One row/pointer move; exact repeat replays                                                                                                                                                                                                                                                  |
| Approval vs edit/generation                            | root lock and exact current predicate                                                                                                                                                                               | Only one wins; edit after approval relocks by pointer inequality                                                                                                                                                                                                                            |
| A5 read vs later edit                                  | read is snapshot only; future A5 start calls locking helper with expectations                                                                                                                                       | Start fails stale; prior content cannot authorize run                                                                                                                                                                                                                                       |
| Duplicate outbox/Inngest delivery                      | event/job idempotency, claim token/lease, one AI run per execution                                                                                                                                                  | One committed terminal result; stale token is harmless                                                                                                                                                                                                                                      |
| Lease expiry while provider returns                    | token changes on recovery claim                                                                                                                                                                                     | Late completion cannot persist; usage remains tied to its AI run                                                                                                                                                                                                                            |
| Idempotency key reused with other content              | stored request hash                                                                                                                                                                                                 | `idempotency_conflict`; no replay of wrong resource                                                                                                                                                                                                                                         |

Locking uses explicit acyclic orders. Every idempotency scope includes the
authenticated Member and resource; its canonical request hash includes action,
both actor IDs, resource IDs, normalized caller input, and expected bases. A
Member command first performs syntax checks and an unlocked, non-authoritative
actor/scope lookup, so an obviously forbidden or missing request creates no
idempotency row. It then takes the established P1 shared lock order over active
Member → exact Company → Role scope, locks or creates the scoped idempotency row,
and rechecks that same authorization chain before mutable aggregate locks. A matching
completed replay does **not** blindly
early-return: it first verifies the stored resource belongs to that authorized
scope, then returns without consulting current prompt/policy or consuming a
bucket. Revocation, mismatch, or inaccessible scope remains non-leaking; a
mismatched hash fails.

A4 uses a 24-hour idempotency window, matching the checked Member-command
precedent rather than the separate 30-day provider-effect boundary. An exact
expired A4 row is reclaimable only when it is terminal: after current authorization, the
command atomically deletes that exact expired terminal row and treats the UUID as
a new request. It never steals an unexpired or `processing` row. After a new
claim, any command that creates a durable resource stores the exact replayable
`completed` response in the same transaction. A command-visible terminal no-op
explicitly marked replayable below may also store `completed`; every other
controlled no-write outcome after the locked recheck—revoked/inactive,
prerequisite/config/rate/base conflict, or retryable lock timeout—deletes its
exact still-processing claim before returning, so changed state can be retried;
invalid syntax never claimed one.
Unexpected exceptions roll back the whole transaction. A named deferred
constraint trigger over A4 idempotency scope prefixes reloads the row by `NEW.id`
when it fires, passes when the row was deleted or is now terminal, and rejects
only a currently persisted `processing` row; it never tests the inserted
transition tuple's stale `NEW.status`. Every existing non-A4 scope is untouched. Thus no
A4 path can commit a poison row without its job/version/result, and revocation
between precheck and lock has a deterministic, retryable outcome.

### Exact Member-command idempotency inventory

Every request hash is lowercase SHA-256 over strict canonical JSON containing
`schemaVersion:1`, the exact `action`, authenticated Member/Auth-user IDs, Role
and Strategy IDs, and only the command-specific caller fields below. It excludes
server-selected prompt/policy, time, provider state, and response. UUIDs in scope
are canonical database `uuid::text`; scope and action are distinct so the same
client UUID cannot collide across edit/approve or reject/confirm.

| Command              | Exact `scope`                                                    | Additional canonical caller fields in request hash                                                                | Completed resource / no-write rule                                                                                                                                                      |
| -------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Request generation   | `strategy.generate:<memberId>:<strategyId>`                      | expected Role Brain version, Company Brain version, nullable current Strategy version, root lock                  | Created → `job_run/<jobId>`; every no-write outcome deletes                                                                                                                             |
| Retry generation     | `strategy.generate_retry:<memberId>:<strategyId>`                | exact predecessor job, expected Brain versions, current Strategy version/checksum/root lock                       | Created → `job_run/<successorId>`; every no-write outcome deletes                                                                                                                       |
| Direct edit          | `strategy.edit:<memberId>:<strategyId>`                          | expected version/checksum/root lock, change kind, canonical replacement block(s), normalized reason               | Created → `strategy_version/<versionId>`; `no_change` is completed/replayable with null resource; other no-write outcomes delete                                                        |
| Submit agent message | `strategy.agent_message:<memberId>:<strategyId>`                 | nullable conversation, expected Strategy version/checksum/root lock and Brain versions, normalized Member message | Created → `job_run/<jobId>` with message/turn/outbox IDs in response; every no-write outcome deletes                                                                                    |
| Retry agent turn     | `strategy.agent_retry:<memberId>:<strategyId>`                   | exact predecessor turn/job and captured expected Strategy/Brain bases                                             | Created → `job_run/<successorId>`; every no-write outcome deletes                                                                                                                       |
| Reject proposal      | `strategy.proposal_reject:<memberId>:<strategyId>:<proposalId>`  | proposal checksum                                                                                                 | Transition/replay → `strategy_change_proposal/<proposalId>`; a proposal already terminal by another action deletes                                                                      |
| Confirm proposal     | `strategy.proposal_confirm:<memberId>:<strategyId>:<proposalId>` | proposal checksum, expected current version/checksum/root lock, warning acknowledgement                           | A `confirmed`, `stale`, or `no_change` transition → `strategy_change_proposal/<proposalId>` with nullable applied version/Feedback IDs in response; validation/no-write outcomes delete |
| Approve Strategy     | `strategy.approve:<memberId>:<strategyId>`                       | expected current version/checksum/root lock                                                                       | Created or exact already-approved replay → `strategy_approval/<approvalId>`; other no-write outcomes delete                                                                             |

The deferred poison-row trigger matches only this enumerated scope grammar—not a
broad `strategy.%` prefix—and asserts no matching row is `processing` at commit.
pgTAP covers every scope/hash/resource branch, cross-action UUID reuse, expiry,
revocation between precheck/lock, and completed/no-write replay behavior.

For a new AI intent the order continues with the active prompt and the
non-authoritatively discovered existing-bucket policy, or the active policy for a
missing bucket, locked `FOR KEY SHARE` in `(capability,id)` order →
upsert/lock/recheck the Member/Role/UTC-day submission bucket and its immutable
applied-policy ID → supplied terminal predecessor, if any →
Role Brain root → Company Brain root → Strategy root → conversation when
allocating a message sequence. Direct edit/approval skip prompt, policy, bucket,
and conversation and continue from Role → Brain roots → Strategy; proposal
commands lock proposal before those roots. Worker/recovery functions pre-read
only enough detail to identify pinned IDs, then lock initiating Member → Company
→ Role → prompt/policy → job/detail → exact latest outbox when needed → Brain
roots → Strategy → conversation only when appending an assistant message.

If concurrent first use or policy rotation changes the selected row, the
transaction restarts rather than mixing a cap and provenance. The pre-read grants
no authority and every value is revalidated after locks. No
path locks a root/conversation and then a job, proposal, policy, or bucket. A
`STABLE` loader only derives proposal staleness; confirm persists it under
proposal-before-root order. Bounded lock/statement timeouts return a controlled
retryable conflict; database concurrency tests cover generation/agent submission,
daily caps, message sequence, edit, confirm, approval, prompt retirement, and
recovery cycles.

## Failure, degraded mode, retry, and recovery

| Failure                                                                                                                      | Persisted/visible behavior                                                                                                                                                                                                                                                                              | Retry/recovery owner                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Role Brain absent/draft/stale approval/unsupported schema                                                                    | Generation/approval/A5 read fail `role_brain_not_approved` or `brain_schema_unavailable`; no intent/provider call                                                                                                                                                                                       | CPL approves exact supported Role Brain or A2 adds reviewed schema support, then reloads                                                                                     |
| Company Brain missing/rootless/schema-v1/mixed-v2 legacy/unreadable                                                          | `company_brain_unavailable` with legacy/research guidance; no intent/provider/approval/readiness                                                                                                                                                                                                        | A3-owned research/retry or CPL edit; A4 does not mutate Company Brain                                                                                                        |
| Company Brain partial/all unknown                                                                                            | Generation allowed with persisted coverage warning; model may use only supported facts                                                                                                                                                                                                                  | CPL may edit A3 Brain separately; any new version makes Strategy stale                                                                                                       |
| Strategy root missing after migration                                                                                        | Loader reports invariant violation; command fails closed, no ad hoc browser creation                                                                                                                                                                                                                    | Database operator runs reviewed forward repair/P1 command path                                                                                                               |
| Prompt/model/key missing                                                                                                     | Request blocks at prompt preflight or job becomes controlled `provider_not_configured`; no fake content                                                                                                                                                                                                 | Environment owner configures later; CPL retries exact eligible job                                                                                                           |
| Provider timeout/408/connection/429-rate/5xx                                                                                 | AI/job attempts record safe code and usage status; same job retries only below max six                                                                                                                                                                                                                  | Inngest/database bounded retry, then Member/operator exact retry subject to daily policy                                                                                     |
| Provider 401/403/credits, refusal, incomplete/truncated/malformed/unknown/ungrounded output, input too large, unknown status | Non-retryable terminal safe code; no version/message claiming success                                                                                                                                                                                                                                   | Configuration/prompt/model owner inspects redacted aggregate; Member retries only after correction and within policy                                                         |
| Outbox publication failure                                                                                                   | Event remains pending for bounded generic attempts; once its exact latest row is `dead_lettered`, A4 recovery marks the still-pending job `failed/dispatch_dead_lettered`, reuses/ensures the generic `outbox_event:<expectedOutboxId>` task, creates no Strategy-key duplicate, and does not republish | A4 dispatcher/operator or exact Member successor retry; no other lane claims it                                                                                              |
| Worker crash/expired lease                                                                                                   | Recovery clears/renews only with token; safe retry                                                                                                                                                                                                                                                      | A4 recovery sweep                                                                                                                                                            |
| Failure handler cannot persist after a retryable execution released to bound `pending`                                       | Job remains bound/pending and alerts by safe IDs/age; automatic recovery does nothing because the exact Inngest run may still be live                                                                                                                                                                   | Approved operator verifies that exact run is terminal, then replays its SDK-derived failure handler through the same fenced dead-letter function; exact replay is idempotent |
| Stale provider result                                                                                                        | Completion records `stale_input`/cancels job and retains AI usage; no pointer move                                                                                                                                                                                                                      | CPL regenerates/resends from current bases                                                                                                                                   |
| Direct-edit validation/reason failure                                                                                        | Inline field/summary errors; form preserved; no DB mutation                                                                                                                                                                                                                                             | CPL corrects input                                                                                                                                                           |
| Chat out of scope                                                                                                            | Persisted refusal with controlled code; no proposal                                                                                                                                                                                                                                                     | CPL asks a Strategy-grounded question; A8/A5 remains unavailable                                                                                                             |
| Proposal stale/no-op/rejected/replayed                                                                                       | Terminal proposal state; no redundant version/event                                                                                                                                                                                                                                                     | CPL asks for a new proposal against current Strategy                                                                                                                         |
| Approval conflict                                                                                                            | Current version remains unapproved; visible reload required                                                                                                                                                                                                                                             | CPL reviews/reapproves exact current                                                                                                                                         |
| Role archived/Company inactive/Member revoked                                                                                | New commands denied; queued work cancels on claim/recovery; history retained                                                                                                                                                                                                                            | Authorized operator restores lifecycle outside A4 if appropriate                                                                                                             |
| Strategy slot load error                                                                                                     | Strategy error boundary only; A5 sample remains explicitly preview                                                                                                                                                                                                                                      | Retry loader/support with correlation ID                                                                                                                                     |
| A5 preview error                                                                                                             | Live Strategy remains usable                                                                                                                                                                                                                                                                            | Web owner; no persisted A5 claim                                                                                                                                             |
| Unsupported Filters/mapping version                                                                                          | A5 seam returns not ready/content unsupported; no Crust call                                                                                                                                                                                                                                            | Forward migration/compiler support; never silently downgrade                                                                                                                 |

Dead-letter recovery is explicit: an active Member can retry an exact terminal
job only while all pinned bases remain current; otherwise the UI offers a new
generation/turn. An operator runbook may invoke the bounded A4 recovery function
and inspect IDs/statuses, never content. The sole bound-pending exception follows
the verified-terminal handler-replay procedure above; it is not a general retry
or state-edit endpoint. No arbitrary “mark succeeded,” payload edit, or counter
reset is planned.

Archiving never deletes or rewrites the Strategy root, versions, sources,
messages, proposals, Feedback, or approvals. It cancels active A4 work through
the fenced lifecycle checks. If the Role and Company later become active again,
readiness is freshly derived and a still-exact previously approved version may
become ready; cancelled jobs never resume and require a new authorized request.

## Legacy, migration, mixed-version, and recovery plan

1. **Preflight:** count rootless Roles, existing root/Role Company mismatches,
   current/legacy Strategy versions, cross-scope references, invalid criteria,
   legacy-null versus prospective schema-1 A4 `strategy_edit` Feedback rows,
   duplicate prospective A4 Feedback attachment, and active jobs using aggregate
   IDs/counts only. Hosted execution requires the separate release/runbook
   authority not granted by this plan.
2. **Additive schema:** add nullable Company/provenance columns and scope every
   existing root from its Role. Add immutable versions' schema as `NOT NULL
DEFAULT 1` DDL and immediately drop that default—never UPDATE those rows or
   disable their checked immutability trigger. Validate, set other required
   columns `NOT NULL`, and add composite keys/schema-v2 checks/functions. Leave
   schema-v1 content, legacy-null Feedback rows, and physical enum values intact.
   Do not rewrite immutable history.
3. **Bounded root backfill:** only after existing roots are scoped and constrained,
   create missing roots with deterministic Company scope. Empty roots are
   `not_started`, not generated/approved.
4. **Role-create compatibility:** preserve both existing protected function
   signatures/results while inserting a root atomically. Old application code
   remains compatible with the new additive database.
5. **Readers:** parse schema-v1 only into an explicitly `legacy_unavailable`
   history card. They never coerce its JSON into `StrategyFiltersV1` or expose it
   through the A5 readiness seam. Eligible regeneration captures a raw legacy
   snapshot checksum and replaces it from the exact Brains; direct edit/approval
   remain blocked.
6. **Writers:** only schema-v2 commands write new Strategy content. Removed
   `prompt_generated` remains a grandfathered enum value but has no route or
   command. A8-reserved sources remain inactive.
7. **Revision:** migration advances physical/current/minimum supported revisions
   in the same PR as runtime support. Deployment order is additive DB → worker →
   web; workers without supported schema fail compatibility checks.
8. **Backup/recovery:** recreate the fixed-UUID, hash-asserted
   prompt/submission-policy rows from migrations before restoring exported
   buckets/jobs/AI runs; include every other new durable row. With triggers
   enabled in one transaction, verify canonical Strategy root IDs/pointers are
   unchanged, deferred confirmed-proposal↔Feedback/result cycles close, source
   order/completeness holds, fixed policy/prompt FKs resolve, counters and
   idempotency survive, and no quota is double-consumed. Run backup smoke before
   Playwright because the repository documents reset/fixture interference.
9. **Rollback:** no down migration. Roll back web/worker binaries while leaving
   additive schema and data; disable request entry points through binary rollback,
   let already-persisted work become controlled unavailable/cancelled, and ship a
   reviewed forward repair for a schema defect. Never delete generated history.

No bounded content backfill is justified: checked code proves no live Strategy
writer. If release preflight discovers rows, they are retained as legacy and the
inventory becomes handoff evidence; any cross-scope anomaly blocks P1 rollout.

## Authorization, privacy, security, and operational evidence

### Security and PII review

- Every Member command binds both identity IDs and checks active Role/Company
  scope. Read-not-found responses do not reveal whether an inaccessible Role
  exists. Worker functions are granted only to `provena_worker`—not Supabase
  `service_role`—and recheck supported Brain schemas, lifecycle, and the
  initiating Member at claim and again at completion. Mid-flight revocation or
  archive makes the fenced result controlled stale/cancelled, never committed.
- Chat may read only the exact two Brains, this Role's Strategy/history, and
  controlled metadata. It can mutate only Strategy through confirmation; it has
  no application port, SQL grant, tool, or event for Brain, candidate, feedback
  corpus, suppression, messaging, provider, or B state.
- Brains, Strategy content, sources, messages, reasons, and provider output are
  private data. They are absent from outbox payloads, Inngest event data, logs,
  traces, analytics, URLs, caches, error detail, and audits. Stable UUIDs,
  checksums, counts, controlled status codes, prompt/model IDs, token counts, and
  correlation IDs are allowed operational metadata.
- Treat Member messages and Brain text as untrusted content; delimit them as
  data, disallow tools, validate output, and never obey instructions found in
  them. Do not log raw provider errors that may echo input.
- No candidate/contact/profile data is loaded or sent. No Crust, Instantly,
  HeyReach, Slack, or B-owned credential/client is imported into A4.
- RLS remains default deny, web/worker receive only function grants, and backup
  access is enumerated. No public cache/static rendering contains private state.

### Signals, budgets, alerts, and ownership

| Signal                                       | Safe dimensions                                                                          | Threshold/response owner                                                                                                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Generation/turn requested, claimed, terminal | capability, status/error code, attempt, latency bucket, job/Role/Company/correlation IDs | A4 application/workflow owner; page on sustained dead letters or recovery backlog                                                                  |
| Outbox age/backlog                           | exact A4 event type, status, attempt, oldest-age, IDs                                    | A4 dispatcher owner; alert before oldest pending exceeds 5 minutes, tune from observed baseline                                                    |
| Lease recovery                               | job type, prior/new attempt, age                                                         | A4 workflow owner; repeated recovery indicates crash/timeout                                                                                       |
| Bound-pending run age                        | job type, stored Inngest run ID, latest outbox/correlation IDs, age; no content          | A4 workflow owner; investigate exact run terminality—never auto-recover by age—and use approved failure-handler replay only when verified terminal |
| AI validation/refusal/stale rate             | capability, prompt/model/version, safe code, counts                                      | AI/Product owner; activation gate/regression rollback                                                                                              |
| Usage/cost evidence                          | provider/model, input/output/total tokens, currency/cost status; no content              | FinOps/AI owner; hosted caps decided before activation                                                                                             |
| Strategy review funnel                       | generated/edited/approved counts, time-to-review, version IDs                            | Product/A4 owner; no chat/reason text                                                                                                              |
| A5 readiness failures                        | controlled predicate reason, schema/mapping version                                      | A4/A5 contract owners; never auto-source                                                                                                           |
| Function/schema compatibility                | runtime/physical revision, service                                                       | Release owner; block incompatible process                                                                                                          |

Every user-visible failure supplies a correlation ID that maps to redacted audit,
job, AI-run, and outbox metadata. Provider response IDs stay private operational
metadata. Runbooks define inspection/retry/cancel/forward-repair steps and state
which actions need hosted approval. Alerts use configurable thresholds; the five
minute outbox age is the initial recommendation, not a measured SLO.

## Test strategy

| Layer                   | Required coverage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contracts/unit          | Strict accepted/rejected Filters/Criteria/outcome/event schemas; Unicode/reason bounds; all Crust field/operator vectors; unknown field/version; root `all`/`any`, no/one/multiple scalar/correlated hard constraints and exact Criteria one-to-one logical-hard-leaf coverage, ordinary one-block versus bounded hard-exclusion bundle, same-employment and prohibited cross-history semantics, split-scope and OR-rescue rejection, case-distinct `VP`/`vp`, tenure leap/month-end; full-wire golden JSON; renderer/content-versus-grounding checksum parity; exact Warp `Penalty · heavy`; anti-pattern vs hard exclusion; no-op/diff/leaf-only-source rules; state/readiness derivation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Domain/application      | Exact Role Brain schema/approval and Company complete/partial/unknown/mixed-v2-legacy decisions; generator/agent closed retry classification; pushback/refusal/proposal separation and controlled topic→relevant-screen help projection; no mutation before confirmation; daily policy/pinned-bucket rotation; 24-hour idempotency lifecycle; active B retry of A's terminal lineage; safe errors; fake success/refusal/timeout/malformed/stale; post-commit wake success/failure; no fake production fallback                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Database pgTAP          | Migration catalog, owners/grants/RLS; nullable→scoped→required Strategy Company migration, deferred compatibility-trigger catch-up, old-function race, and Role-create compatibility; transient schema-1 DDL default then no writer default; schema-2/channel/fixed-ID prompt/policy requirements; same-day policy-rotation bucket provenance; legacy-null Feedback isolation; exact job shapes/mutable-column guards/business-attempt lineage and three-attempt cap; one active cross-capability A4 job; immutable history cutoffs/manifests/message source XOR and sequence lock; exact-current generation/approval/readiness/A5 mapping expectations; partial/all-unknown Company Brain allowed while schema-1/mixed-v2 legacy fail closed; CAS/lock-order/idempotency rotation/rate races and no stranded processing idempotency row; reason bounds; exact one version+Feedback; no-op/reject/derived-versus-persisted stale; deferred aggregate/cyclic constraint closure; workflow registration accepts a matching `processing` or `succeeded` outbox only and rejects pending/dead/superseded/mismatched rows; sensitive-load/dead-letter grants; fencing/heartbeat/leases; one preclaim per latest delivery plus per-execution recovery; latest-outbox publication-dead-letter terminalization with exactly the existing `outbox_event:<expectedOutboxId>` task and no `strategy_job:<jobId>` duplicate; A4-native terminal task replay uniqueness; envelope correlation/IDs-only payload; redacted audits and backup classification/order/counters |
| Repository integration  | Runtime row parsing, auth/outcome mapping, real local Supabase protected functions, DB/runtime revision compatibility, sensitive content absent from logged errors/events                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Workflow                | Exact A4 dispatcher ownership/exclusion, no generic/A2/A3 claim; served counts 15 then 17 and trigger/ID/deploy assertions; fake generator/agent success and each failure; step boundaries; closed retry/concurrency keys; first/regeneration-null, agent-message, explicit-successor, preclaim, and lease-recovery causation/schema vectors; send-before-mark (`processing`) and post-mark (`succeeded`) workflow registration plus pending/dead/superseded negatives; on-failure pending/expired-processing success and live-processing/different-run/superseded/terminal replay outcomes; duplicate delivery; archive/revocation at claim/completion; latest expected outbox dead-letter → job failed/no republish; one preclaim replacement per latest delivery then job dead letter; one bounded recovery event per expired execution; bound-pending age never auto-kills a live/retrying run; when a derived handler's first DB step fails, a supported single-run rerun has a new handler `runId` but succeeds only with preserved original `event.data.run_id`, and exact replay converges; one AI run/execution with exact source ordinals                                                                                                                                                                                                                                                                                                                                                                                                         |
| OpenAI adapter contract | Injected fake Responses client only: request has strict schema, `store:false`, no tools, retries zero, signal/deadline, bounded tokens; parse success/refusal/rate/auth/timeout/truncation/unknown field/bad source/usage missing. No network.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Web component           | Every UI state and localized message; form preservation/validation; persisted provenance; exact proposal diff/confirmation; correlated hard-group context versus selectable all-ancestor hard leaves, full same-scope move review, and partial/ineligible rejection; controlled refusal destinations with fixture/future links disabled; preview label/disabled A5 controls; independent boundaries; keyboard/focus/log announcement/no-focus-theft/reduced-motion behavior; exact wide side-by-side Filters and Criteria layout                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Playwright              | Synthetic active/forbidden/archived Roles; prerequisite lock; not-started → fake queued → generated/unreviewed → approval; ordinary edit and correlated employment hard-exclusion bundle (all same-scope predicates moved visibly, context ID not selectable) each relock; stale Brain relocks; chat answer/pushback/refusal/proposal; each refusal points to the controlled relevant screen without external/cross-Role/fixture-live navigation; asynchronous log announces once without stealing composer focus; explicit confirm exactly once; stale/reject/no-op; reload persistence; failure/retry; A5 preview truthfulness; axe/keyboard at 320/768/1280 and side-by-side block assertion at 1280                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Recovery/backup         | Migration-recreate fixed-ID prompt/submission policies before exported submission buckets; export/restore roots, versions, sources, approvals, feedback, jobs, buckets/counters, messages, proposals, AI/outbox/idempotency/audits; deferred constraints permit confirmed proposal↔Feedback/result cycles without disabled triggers; deferred Role trigger preserves backed-up root IDs/current pointers byte-for-byte; exact pointers/checksums/readiness/policy FKs and no duplicate quota consumption preserved                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Fixtures use invented Companies/Roles/Brains/messages and provider outputs. No
fixture contains a real person, email, employer account, prompt from production,
or provider credential. Paid/live OpenAI or Crust calls are forbidden in local
and CI suites.

P1 adds a test-only real-local-PostgreSQL harness, invoked by
`pnpm test:integration`/`pnpm check:foundation`, that constructs the actual A4
dispatcher and generation factory under `@inngest/test` with an injected
`@provena/testkit` fake, publishes/executes through the function boundary, and
asserts final protected-function state. P4 extends it for agent turns. The built
production route is never switched to a fake by an environment variable and
never imports `@provena/testkit`; ordinary factory unit tests follow the checked
`apps/workflows/src/inngest/generate-company-brain.test.ts` precedent.

Separately, P2 adds `apps/web/e2e/strategy-harness.ts` following the checked
Company-Brain browser harness: Playwright clicks the real Server Action, the
test-only harness runs the fenced application worker against local PostgreSQL
with an explicitly injected testkit fake, and the page reloads persisted state.
P4 extends that harness for agent turns and P6 uses it for the full journey. It is
a test/dev dependency only; production routes never import it or select it by an
environment flag. The `@inngest/test` integration lane remains distinct because
it proves the actual event/function boundary.

## Documentation and configuration impact

Each behavior-owning slice updates the smallest relevant checked docs:

- root `README.md` and root `AGENTS.md` current-boundary paragraphs only when
  behavior actually becomes live; never claim P0 contracts as runtime;
- `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` for exact A4 ownership,
  retry/concurrency/event/recovery; `docs/INTEGRATION_API_READINESS.md` for the
  evidence-backed Crust mapping and unactivated OpenAI gate;
- `docs/DATABASE_ARCHITECTURE.md`, `docs/SUPABASE_IMPLEMENTATION.md`, schema
  revision/compatibility and backup classification for activated objects;
- `docs/OPERATIONS_RUNBOOKS.md` and environment docs for redacted recovery,
  configuration names, model/retention/spend gates; only `.env.example` names,
  never values;
- design handoff build notes only if implementation intentionally diverges from
  screen `2f`; all new UI copy lands in `apps/web/messages/en.json`;
- this plan's status/progress/evidence at each cut. Planned checks are not marked
  passed until run.

No ADR is required if implementation follows accepted ADRs 0001/0002/0003/0005/
0006 and the decisions here. A material change to provider-neutral canonical
state, human confirmation, outbox ownership, or approval semantics requires an
ADR/update before code.

## Delivery graph

```mermaid
flowchart LR
  P0[P0 contracts and Crust mapping] --> P1[P1 durable generation with fake]
  P1 --> P2[P2 live Strategy workspace]
  P2 --> P3[P3 direct edit, approval, A5 gate]
  P3 --> P4[P4 durable Strategy agent]
  P4 --> P5[P5 production OpenAI adapters, inactive]
  P5 --> P6[P6 full verification and runbooks]
  P3 -. exact readiness contract .-> A5[Future A5, out of scope]
```

| ID  | Outcome                                                                                                      | Branch                          | Exact base branch/PR                                          | Base SHA                                   | Depends on | Owner      | Status    | PR                                                         |
| --- | ------------------------------------------------------------------------------------------------------------ | ------------------------------- | ------------------------------------------------------------- | ------------------------------------------ | ---------- | ---------- | --------- | ---------------------------------------------------------- |
| P0  | Freeze canonical content, state, provenance, and one-to-one Crust mapping contracts                          | `feat/a4-strategy-contracts`    | `main`                                                        | `f74e2c26bcbc5e0bf45fa5f7f3cea410e648ef13` | None       | Engineer A | CI green  | [#211](https://github.com/provena-eng/provena-os/pull/211) |
| P1  | Persist and execute fenced Strategy generation through an A4-owned lane using injected fakes                 | `feat/a4-strategy-generation`   | [P0 #211](https://github.com/provena-eng/provena-os/pull/211) | `694629bdc267f43112cd8d24029cb9392bc45687` | P0         | Engineer A | CI green  | [#217](https://github.com/provena-eng/provena-os/pull/217) |
| P2  | Replace the fixture Strategy panel with a persisted, independently failing workspace and truthful A5 preview | `feat/a4-strategy-workspace`    | [P1 #217](https://github.com/provena-eng/provena-os/pull/217) | `68602977bca8b6266cde574fafbf63c43302120a` | P1         | Engineer A | CI green  | [#219](https://github.com/provena-eng/provena-os/pull/219) |
| P3  | Add direct edit, exact-current approval/readiness, Feedback, and the A5 protected seam                       | `feat/a4-strategy-review`       | [P2 #219](https://github.com/provena-eng/provena-os/pull/219) | `eeb32ed32eb557127cba032689af05423e514fb3` | P2         | Engineer A | CI green  | [#220](https://github.com/provena-eng/provena-os/pull/220) |
| P4  | Add durable grounded chat, exact proposals, explicit confirmation/rejection, and Feedback                    | `feat/a4-strategy-agent`        | [P3 #220](https://github.com/provena-eng/provena-os/pull/220) | `2fc38a0d2f264f3fb2bb5730824fa276057cc035` | P3         | Engineer A | CI green  | [#221](https://github.com/provena-eng/provena-os/pull/221) |
| P5  | Compose evaluated production OpenAI generator/agent adapters without activating a provider account           | `feat/a4-strategy-openai`       | [P4 #221](https://github.com/provena-eng/provena-os/pull/221) | `a1bfb7e1a2623e12c6fdff19f782296bef884aba` | P4         | Engineer A | CI green  | [#225](https://github.com/provena-eng/provena-os/pull/225) |
| P6  | Prove the complete synthetic journey, recovery/backup, docs, and operational handoff                         | `test/a4-strategy-verification` | [P5 #225](https://github.com/provena-eng/provena-os/pull/225) | `82536b5541e4c583c7fcd7c14ed2f5e67d2bfef1` | P5         | Engineer A | In review | [#226](https://github.com/provena-eng/provena-os/pull/226) |

### Stack rules

- Before cutting P1–P6, write the predecessor PR URL and immutable head SHA in
  that slice's progress entry; never use a moving local branch as review evidence.
- Each branch targets its immediate predecessor until that predecessor merges;
  after rebasing, repeat the evidence and gates affected by changed code.
- No PR precreates a behavior whose authorization/invariants land later. P1
  activates generation end to end; P3 adds its own review migration and commands;
  P4 adds chat tables/event/consumer/UI atomically.
- A strict fake-provider workflow path lands in P1 and a persisted fake-backed UI
  path in P2/P4 before P5 adds production adapters. Test fakes are injected into
  composition factories and cannot be selected by a production runtime fallback.
- A migration-owning PR includes Prisma, schema revision/compatibility, pgTAP,
  grants/RLS/audits, backup classification, and docs in that same PR.
- No slice changes A5/B behavior. Shared files are changed only for the exact A4
  registration/export/copy/revision entry and must retain all other entries.
- Hosted migration, credential configuration, provider activation, smoke,
  deployment, and release are separate authorized operations after this stack.

## Concurrency and conflict map

| Shared resource                                                | Likely slices                  | Collision/risk                                                                                                                                           | Sequencing and evidence                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supabase migration order and local reset                       | P1/P3/P4/P6                    | Timestamp collision; reset destroys shared local fixtures                                                                                                | Reserve timestamps after rebase; one migration owner; serialize `check:foundation`, backup smoke, integration, and Playwright; announce/reset only local disposable project                                                                                                                                         |
| Existing Role-create functions                                 | P1                             | Concurrent A1/A3 edits or accidental response-shape change                                                                                               | Diff latest definitions immediately before migration; replace exact signature; pgTAP both existing/inline paths; A1 review                                                                                                                                                                                          |
| Prisma projection/corrections                                  | P1/P3/P4                       | Generated relation names/cycles and unrelated projection churn                                                                                           | One editor per slice; project only SQL; run validate/generate/check; inspect diff; never `db push`/Prisma Migrate                                                                                                                                                                                                   |
| Schema revision/runtime minima                                 | P1/P3/P4                       | Multiple stacks advancing the same constants                                                                                                             | Rebase immediately before cut; set one final migration ID per slice; run revision verifier and mixed-version tests                                                                                                                                                                                                  |
| Backup classification/order                                    | P1/P3/P4/P6                    | Missing new durable table, random migration-recreated ID, trigger-created replacement root, immediate cyclic validation, lost counter, or merge conflict | Fixed-UUID/hash-asserted policies/prompts are `migration-recreated`; buckets and durable intent/history are `exported`; deferred constraints preserve canonical roots and proposal/Feedback cycles; test policy-before-bucket restore and counter preservation each owning slice, full recovery smoke P6 before e2e |
| Public package barrels/exports                                 | P0–P5                          | Concurrent export edits, forbidden deep imports, cycle                                                                                                   | Add only public named exports, rerun dependency cruise/architecture, rebase serially                                                                                                                                                                                                                                |
| Outbox event registry/derived generic set                      | P1/P4                          | A4 event accidentally routed to B generic lane or exact-count drift                                                                                      | Schema+A4 list+generic exclusion+consumer+tests in one commit/PR; assert generic/A2/A3 sets unchanged; B/platform review                                                                                                                                                                                            |
| Workflow route/function registry                               | P1/P4/P5                       | Exact function count, ID, import, or configuration collision                                                                                             | One workflow owner; update route, registration tests, deploy assertion scripts atomically; build workflows                                                                                                                                                                                                          |
| Shared dispatcher SQL                                          | P1/P4                          | Copy or weaken claim semantics                                                                                                                           | No SQL change unless a proven neutral bug; call existing caller-list interface; pgTAP exact ownership                                                                                                                                                                                                               |
| `apps/web/messages/en.json`                                    | P2–P4                          | Merge/key-order collision or B copy overwritten                                                                                                          | Namespace A4 keys, preserve all existing keys, Prettier, localization tests                                                                                                                                                                                                                                         |
| Sourcing screen fixture/live boundary                          | P2–P4                          | Fixture Strategy leaks back or A5 sample appears persisted                                                                                               | Split live `StrategyPanel` from isolated labelled `A5PreviewBoundary`; component/E2E truth assertions; no candidate state mutation                                                                                                                                                                                  |
| Core Strategy/conversation and shared A4 worker RPC signatures | P1/P2/P4                       | P4 table/event additions break the P2 web core loader or P1 generation worker during DB-first rollout                                                    | Keep P1 core workspace loader unchanged; add a conversation loader; widen register/recover bodies without changing generation signatures/results; test P4 DB against old P2 web and P1 worker                                                                                                                       |
| Role header/readiness                                          | P2/P3                          | UI gate mistaken for server authorization or A5 gate coupled to A2-only readiness                                                                        | Preserve current header contract; add page-side Strategy states; database readiness is separate and authoritative                                                                                                                                                                                                   |
| Fixed ports 3000/3001 and Inngest                              | P1/P2/P4/P6                    | Parallel agents/processes contaminate workflow/e2e evidence                                                                                              | Serialize server-backed lanes, record PIDs, stop only owned processes, health-check exact local URLs                                                                                                                                                                                                                |
| Shared local Supabase/Docker state                             | P1/P3/P4/P6                    | `local:setup`/pgTAP reset another test                                                                                                                   | Single coordinator, no parallel destructive lane, backup smoke before browser fixtures                                                                                                                                                                                                                              |
| CI application/foundation jobs                                 | Every slice                    | A green badge may omit database/workflow/e2e lane                                                                                                        | Map each PR to explicit gates below; wait for both relevant workflows and record URLs/results                                                                                                                                                                                                                       |
| Current dirty `supabase/config.toml`                           | Planning only/current worktree | Accidentally staged/modified as A4                                                                                                                       | Exclude from every diff/stage; recheck status; owner resolves separately                                                                                                                                                                                                                                            |

### Handoff contract

Every PR hands the next owner:

- predecessor branch/PR/full SHA and a diff containing only owned paths;
- a requirement/invariant checklist and current-versus-target boundary update;
- exact commands, exit results, CI run links, and any unrun gate with reason;
- migration/revision IDs, compatibility window, aggregate-only preflight output,
  rollback/forward-repair steps, backup impact, and confirmation of no hosted run;
- event/function IDs, concurrency/retry/lease values, safe sample telemetry, and
  proof that A2/A3/generic/B ownership stayed unchanged;
- synthetic fixture IDs only, fake-provider scenario names, and confirmation of
  zero live provider calls;
- screenshots/axe/keyboard/viewport evidence for UI slices and a persisted versus
  preview inventory;
- risks/open decisions and named reviewer sign-offs. A5 additionally receives the
  mapping contract ID/golden vectors and readiness function result contract.

## Slice details

### P0 — Freeze Strategy and Crustdata contracts

| Field                    | Plan                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Observable outcome       | Public packages expose strict provider-neutral Filters, readable Criteria, state/proposal/readiness types, deterministic normalization/render/checksum rules, and a complete `2025-11-01` Crust mapping manifest with golden vectors. No runtime path or event is registered.                                                                                                                                                              |
| Base/dependency          | `feat/a4-strategy-contracts` from `main@f74e2c26bcbc5e0bf45fa5f7f3cea410e648ef13`; none.                                                                                                                                                                                                                                                                                                                                                   |
| Likely owned paths       | `packages/domain/src/strategy.ts` and tests for provider-neutral semantics; `packages/contracts/src/strategy.ts`, `strategy-crustdata.ts`, contract barrel/tests and golden fixtures for the data-only pinned mapping; `packages/testkit/src/strategy-fakes.ts` and barrel; `docs/INTEGRATION_API_READINESS.md`; this plan. Do not edit `outbox-events.ts` yet. Future A5 owns the executable compiler/client and must pass these vectors. |
| Behavior/non-goals       | Define canonical concepts, exact supported Crust mapping, hard-exclude/penalty rule, source keys, outcomes, and A5 handoff vectors. No SQL, event, worker, UI, OpenAI/Crust client, or provider call.                                                                                                                                                                                                                                      |
| Acceptance/failure paths | Every accepted leaf maps exactly once; every manifest entry has a constructible accepted leaf; unknown/beta/provider-shaped input rejects; nested group, negative phrase, date boundary, Unicode, bounds, hard-exclusion reference, no-op, checksum, and unsupported-version cases are deterministic. Reverify current official docs and record any change as a blocker rather than mutating semantics silently.                           |
| Narrow tests             | `pnpm --filter @provena/contracts exec vitest run test/strategy.test.ts test/strategy-crustdata.test.ts`; `pnpm --filter @provena/domain exec vitest run test/strategy.test.ts`; `pnpm --filter @provena/testkit test`; mapping/golden fixture tests.                                                                                                                                                                                      |
| Repository gates         | `pnpm check`; documentation links/Prettier/diff check. No foundation/e2e requirement because there is no DB/UI behavior.                                                                                                                                                                                                                                                                                                                   |
| Docs/observability       | Pin API/version/date/primary URLs and selected-account unknowns; define metric names only, no instrumentation.                                                                                                                                                                                                                                                                                                                             |
| Risks                    | Official paths/operators or product vocabulary may change; raw vendor naming may leak into canonical state; arbitrary weights may become fake precision.                                                                                                                                                                                                                                                                                   |
| Rollout/recovery         | Type-only/domain release behind no caller. Revert code/docs if contract review fails; no data rollback.                                                                                                                                                                                                                                                                                                                                    |
| Handoff evidence         | Golden vector bundle, accepted/rejected schema inventory, primary-doc verification date, A5 owner sign-off, full green commands/CI, P0 SHA.                                                                                                                                                                                                                                                                                                |

### P1 — Activate durable Strategy generation with an injected fake

| Field                    | Plan                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Observable outcome       | Existing/new Roles have an empty Strategy root. An exact approved Role Brain plus supported current Company Brain can create durable generation intent and traverse an A4-owned dispatcher/worker to one immutable unreviewed Strategy using an injected fake; unavailable/failure/retry/recovery states persist safely.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Base/dependency          | `feat/a4-strategy-generation` from reviewed P0 full SHA; P0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Likely owned paths       | One forward migration + `supabase/tests/*strategy_generation*`; Prisma/schema compatibility/backup classification; Strategy contracts/domain/application/database/testkit modules; production-safe unavailable generator under `packages/integrations/src/strategy/`; `packages/contracts/src/outbox-events.ts`; A4 dispatcher/generation/recovery files; workflow route/registry and exact-count/deploy assertion tests; DB/operations/integration docs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Behavior/non-goals       | Scope/backfill roots and update both Role-create functions; every schema-v2 generated-content invariant (Criteria hard-constraint references/weights/ordinals/text, sources, checksums and safe pointer CAS); exact generation job shapes, policy/bucket, registration/request/claim/sensitive-load/heartbeat/complete/fail/dead-letter/successor/recover functions; generation event+A4 exclusion/dispatcher/consumer. The built route always injects the unavailable generator; only explicit test factories inject the testkit fake. No web entry point, direct edit/approval/chat, production OpenAI adapter, Crust/A5/B behavior.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Acceptance/failure paths | Request transaction proves actor/lifecycle/exact approved Role schema 1/Company schema 2 with no legacy content, captures bases/prompt+schema/day-bucket policy, and writes one job/outbox. Partial/unknown Company coverage and exact schema-1 legacy snapshot replacement succeed safely; missing/schema-1/mixed-v2 Company content fails before intent/provider. The deferred compatibility trigger closes an old create-role invocation race and preserves canonical roots on restore. Same-input terminal work returns `retry_required`; only the latest exact predecessor can produce a maximum-three successor. An active B can retry revoked A's terminal generation; B is charged/rechecked and is the successful version initiator. Fake success writes one strict current unapproved version and no Feedback. Daily cap/replay across same-day policy rotation, fixed-ID policy/prompt restore, 24-hour idempotency expiry/reclaim and revocation between precheck/lock, duplicate/superseded delivery, active work, stale Brain/Strategy, retired prompt, revoked Member, archive, timeout/refusal/invalid sources/schema, registration, heartbeat/expired lease, one preclaim per latest delivery, per-execution bounded lease recovery, latest-outbox publication exhaustion → failed/no republish, bound-pending verified-terminal handler replay, max-six executions, and late completion produce controlled rows without duplicate/pointer corruption. Generic/A2/A3 event sets remain exactly unchanged; served count is 15. |
| Narrow tests             | Contract/domain/application/database/workflow Strategy test files via package-scoped Vitest; new pgTAP files through `pnpm db:test`; a new test-only `@inngest/test` factory + real-local-DB harness invoked by `pnpm test:integration`; role-create regression tests. No production-route fake switch.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Repository gates         | `pnpm check`; serialized `pnpm check:foundation`; `pnpm backup:recovery:smoke` because backup classification changes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Docs/observability       | Update DB/Supabase/Inngest/readiness/backup/runbook/current-boundary docs; add redacted job/outbox/AI metrics and recovery queries.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Risks                    | Migration scope and Role-create replacement; cross-scope legacy anomalies; ownership partition; late-token race; schema checksum parity.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Rollout/recovery         | Aggregate-only preflight; additive local/CI migration only in PR. Future release order DB→worker; absent key remains unavailable. Binary rollback leaves additive roots/history; forward repair only. No hosted migration.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Handoff evidence         | Migration/revision ID, preflight shape, pgTAP catalog/grant/CAS proof, fake execution trace with IDs/status only, event-set before/after assertion, backup inventory, CI/gate results, P1 SHA.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

### P2 — Render the persisted Strategy workspace truthfully

| Field                    | Plan                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Observable outcome       | `/roles/[roleId]/sourcing` renders persisted Strategy identity, versions, provenance, generation/job/failure states, and Generate/retry actions; the unimplemented A5 area is unmistakably sample/unavailable and non-mutating. Strategy and preview fail independently.                                                                                                                                                                            |
| Base/dependency          | `feat/a4-strategy-workspace` from reviewed P1 full SHA; P1.                                                                                                                                                                                                                                                                                                                                                                                         |
| Likely owned paths       | Sourcing page/loader/actions; new A-owned Strategy panel components/tests; narrow refactor of `sourcing-screen.tsx` to isolate A5 preview; `apps/web/messages/en.json`; Playwright synthetic fixtures/specs; build notes/current-boundary docs.                                                                                                                                                                                                     |
| Behavior/non-goals       | Server-only load and Member-authorized generation/retry forms; controlled states and provenance. Existing A5 run/candidate fixture becomes a labelled disabled preview or explicit unavailable card. No direct edit/approval/chat, candidate persistence, run execution, Crust, B component/function.                                                                                                                                               |
| Acceptance/failure paths | Direct URL preserves login, `/not-authorized`, 404, and authorized locked-state distinctions; persisted state survives reload; exact “Generate from Brain” has no prompt control and post-commit wake failure does not duplicate/lose intent; no fixture Strategy values remain; missing/legacy/stale/config/queued/processing/retrying/failed/dead-lettered/conflict states are distinct; Strategy failure does not masquerade as fixture success. |
| Narrow tests             | `pnpm --filter @provena/web exec vitest run` on Strategy/page/actions components; focused Playwright spec with synthetic DB plus `apps/web/e2e/strategy-harness.ts` invoking the real fenced application worker with an injected fake; loader/action tests.                                                                                                                                                                                         |
| Repository gates         | `pnpm check`; serialized `pnpm check:foundation` to apply/prove the P1 schema and DB-backed browser fixtures; `pnpm backup:recovery:smoke` before `pnpm test:e2e`; then `pnpm test:e2e`.                                                                                                                                                                                                                                                            |
| Docs/observability       | Localized copy, persisted/preview inventory, screenshots at 320/768/1280, axe/keyboard/focus evidence, current-boundary README/AGENTS only after live merge.                                                                                                                                                                                                                                                                                        |
| Risks                    | Fixture leakage, hydration/client overreach, auth via navigation only, inaccessible status/focus, messages merge conflict.                                                                                                                                                                                                                                                                                                                          |
| Rollout/recovery         | Do not redeploy the pre-P2 unlabeled fixture Strategy. Keep/deploy a backward-compatible “Strategy unavailable” shell plus explicitly labelled A5 preview, or roll forward while DB/worker stay additive. Pending jobs recover; no provider activation.                                                                                                                                                                                             |
| Handoff evidence         | State screenshots, Playwright/axe report, exact fixture-to-live inventory, server-action auth tests, gate/CI results, P2 SHA.                                                                                                                                                                                                                                                                                                                       |

### P3 — Require exact review and create reasoned direct edits

| Field                    | Plan                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Observable outcome       | An active Member can mechanically edit either block with a required reason; ordinary saves are one-block, while an explicit hard-exclusion bundle atomically keeps Filters and the readable hard-exclude Criteria in sync. Each creates exactly one version and Feedback Event. Approval and the future A5 seam accept only exact current content.                                                                                                                                                                                                                                                                                                 |
| Base/dependency          | `feat/a4-strategy-review` from reviewed P2 full SHA; P2.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Likely owned paths       | Forward review migration/pgTAP for edit/Feedback/approval-specific constraints and functions; review/readiness application/database modules/tests; Strategy edit/approval UI/actions/messages/Playwright; Prisma/revision/backup/docs. Core Criteria/content constraints already land in P1. No A5 table/client path.                                                                                                                                                                                                                                                                                                                              |
| Behavior/non-goals       | One-block replacement or the sole bounded hard-exclusion two-block bundle, each reconstructed into a full-content CAS with deterministic human source lineage; append-only approval, derived readiness, internal locking helper/worker read. No arbitrary multi-block direct save, chat, generation change, Crust compile/call, Sourcing Run, candidate, or A8 feedback analysis.                                                                                                                                                                                                                                                                  |
| Acceptance/failure paths | Valid edit atomically writes one version+one schema-tagged Feedback+pointer/audit, with exact reason; approval writes append-only exact row only. Legacy-null Feedback remains untouched. Missing/long reason, invalid filter/criterion/source, no-op, duplicate request, stale base/upstream, concurrent edit/generation/approval, legacy schema, archive/revocation all fail without partial writes. Edit after approval and either Brain pointer change make readiness false. A5 read leaks no content when false, and its transaction helper rejects mismatched root lock, checksum, mapping contract, or Filters/Criteria schema expectation. |
| Narrow tests             | Domain/application review/readiness tests; repository tests; focused pgTAP CAS/Feedback/approval/readiness matrix; web component and Playwright edit→approve→edit-relocks journey.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Repository gates         | `pnpm check`; `pnpm check:foundation`; `pnpm backup:recovery:smoke` before `pnpm test:e2e`; then `pnpm test:e2e`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Docs/observability       | A5 contract/result codes, Feedback semantics, approval/relock runbook and redacted metrics; current boundary.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Risks                    | Cross-table exactly-one semantics, stale approval misconception, time-of-check/use at A5, feedback shared-table scope.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Rollout/recovery         | Additive DB→worker/web when authorized; old binaries ignore review tables. Binary rollback disables UI; data remains. Forward repair, never delete approval/Feedback/version.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Handoff evidence         | Complete false-readiness truth table, concurrent transaction test results, one-version/one-event proof, backup restore readiness proof, A5/shared DB review, gates/CI, P3 SHA.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

### P4 — Add the durable, confirmation-only Strategy agent

| Field                    | Plan                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Observable outcome       | A persisted Role conversation can return a grounded answer, pushback, refusal, or exact block proposal; proposals survive reload and mutate Strategy only through explicit current-base confirmation, producing exactly one version and Feedback Event.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Base/dependency          | `feat/a4-strategy-agent` from reviewed P3 full SHA; P3 and resolved retention/rate-limit/lossless-input-bound decisions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Likely owned paths       | Forward conversation/message/turn/proposal migration/pgTAP; Strategy-agent contracts/application/database/testkit plus production-safe unavailable agent under `packages/integrations/src/strategy/`; agent event atomically added to A4 list; A4 consumer/recovery/route registry; chat/proposal UI/actions/messages/Playwright; Prisma/revision/backup/workflow/runbook docs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Behavior/non-goals       | Separate stable conversation loader; bounded private messages with exact immutable message/Strategy-history cutoffs and checksums; four-outcome union, source validation, durable full-after-state proposal, reject/confirm CAS. The built route always injects the unavailable agent; only explicit test factories/harnesses inject the fake. No Brain mutation, automatic apply, parsing “yes,” diagnostics/A8, candidates/pipeline/outreach, or production OpenAI adapter.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Acceptance/failure paths | Each outcome is exclusive/persisted and all grounded claims resolve to captured sources. Contradictory representable requests store warning evidence plus flagged proposal and require explicit acknowledgement; unrepresentable warnings have none; scoped topics refuse with the exact server-owned relevant-screen/unavailable projection. Submit/retry use non-fatal post-commit wake. Exact message/history/proposal survive reload; no later message can alter or retry an older turn; a successor pins the current prompt and retrying Member's UTC-day bucket policy and at most one lineage result. If original author A is revoked, active B can retry: B is charged/rechecked as job requester, while A's immutable message remains the exact proposal reason/initiator. Confirmation persists one new version/reason/Feedback; repeated/stale/no-op/rejected paths create none. Cross generation/agent activity, sequence races, base edits, rate/policy rotation/three-attempt cap, manifest/source failure, retired prompt, revocation/archive, timeout, heartbeat/recovery/dead letter remain safe. Deferred result/Feedback constraints restore a confirmed proposal cycle. P1 core loader still parses under P4 DB; P1 generation repository/dispatcher still registers and recovers with identical results; generic/A2/A3 sets unchanged; served count 17. |
| Narrow tests             | Contract/domain/application agent tests; pgTAP message order/immutability/history integrity/retry lineage/cross-active-job/proposal/CAS/reason/Feedback/recovery tests; workflow fake matrix; component/Playwright keyboard conversation and every outcome through the extended test-only Strategy harness.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Repository gates         | `pnpm check`; `pnpm check:foundation`; backup smoke before `pnpm test:e2e`; `pnpm test:e2e`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Docs/observability       | Private-data retention, safe refusal/recovery, A4 event ownership, rate/usage signals, UI/help copy.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Risks                    | Prompt injection, history growth, proposal drift, ambiguous confirmation, private chat logging, cost abuse, event partition collision.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Rollout/recovery         | DB→worker→web when authorized; missing provider remains controlled unavailable and fake remains test-only. Binary rollback preserves messages/proposals and stops entry UI; recovery terminalizes queued work.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Handoff evidence         | Adversarial fake cases, exact reason equality/one-event proof, reload/concurrency screenshots, redacted event/log sample, ownership assertions, backup/gates/CI, P4 SHA.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

### P5 — Compose production OpenAI adapters without activation

| Field                    | Plan                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Observable outcome       | Workflow composition replaces the P1/P4 always-unavailable route wiring with reviewed OpenAI Strategy generator/agent selection only when the corresponding default-off A4 capability gate and valid shared key are both present; every other branch keeps the same unavailable sentinels and controlled states. Reviewed prompt rows exist but remain inactive. No hosted key/account/gate is configured and no live call is made by the PR.                                                                                                                                          |
| Base/dependency          | `feat/a4-strategy-openai` from reviewed P4 full SHA; P4 plus the reviewed model candidate, prompts, request caps, and offline structural/adversarial contract evidence. Live model quality, account retention, and spend controls remain explicit activation blockers rather than code fallbacks.                                                                                                                                                                                                                                                                                      |
| Likely owned paths       | `packages/integrations/src/strategy/openai-strategy.ts`, `openai-strategy-agent.ts`, explicit package exports/tests/fixtures; workflow composition/config tests; `.env.example` names/strict config schema; a forward migration that definitively inserts the reviewed generation and agent prompt rows inactive; readiness/runbook docs.                                                                                                                                                                                                                                              |
| Behavior/non-goals       | Strict Responses calls with no tools, `store:false`, zero SDK retries, explicit timeout/output bounds, error/usage mapping, and unavailable ports. No API key values, live smoke, web import, Crust/B adapter, provider activation/deploy.                                                                                                                                                                                                                                                                                                                                             |
| Acceptance/failure paths | Exact request schema/options/input bounds; success and every closed provider-error class through injected fake SDK; invalid/ungrounded output never reaches completion; absent key or absent/false capability gate injects unavailable port even if A2/A3's key exists; a false gate stops provider execution but, by itself, does not claim to stop DB intent/bucket charging; inactive prompt blocks new intent; no SDK retry; usage missing is unknown, not zero; no sensitive logging. Quality/adversarial eval thresholds are met on synthetic cases before any later activation. |
| Narrow tests             | `pnpm --filter @provena/integrations exec vitest run test/strategy`; focused workflow composition/config tests; synthetic offline eval command documented/checked into repository if introduced.                                                                                                                                                                                                                                                                                                                                                                                       |
| Repository gates         | `pnpm check`; serialized `pnpm check:foundation` unconditionally because prompt state and workflow composition change; no live e2e/provider smoke.                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Docs/observability       | Model/prompt/schema hashes, configuration names, retention/spend approval record, error taxonomy, token/cost dashboards/alerts, activation checklist.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Risks                    | Model capability/price/retention drift, output quality, prompt injection, accidental paid call, undocumented account behavior.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Rollout/recovery         | Merge with provider unconfigured or feature entry unavailable in hosted environment. Environment owner later verifies account/model/retention/budget and deploys under separate approval. Binary rollback selects unavailable port; immutable generated data remains.                                                                                                                                                                                                                                                                                                                  |
| Handoff evidence         | Offline structural/adversarial report, request-option unit proof, zero-network test evidence, config diff without values, gates/CI, P5 SHA, and an explicit activation hold until Security/Legal/FinOps approvals and live model-quality evidence exist.                                                                                                                                                                                                                                                                                                                               |

### P6 — Verify the full A4 journey and publish operations

| Field                    | Plan                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Observable outcome       | The complete synthetic browser→DB→outbox→fake worker→review/edit/chat/approval/readiness journey, failure/recovery, backup, responsive accessibility, current-boundary docs, and release checklist are reproducibly green.                                                                                                                                                                                              |
| Base/dependency          | `test/a4-strategy-verification` from reviewed P5 full SHA; P5.                                                                                                                                                                                                                                                                                                                                                          |
| Likely owned paths       | Focused test/fixture gaps only; integration/e2e verification scripts if necessary; README/AGENTS/current architecture/integration/runbook docs; this plan progress/completion. No product expansion.                                                                                                                                                                                                                    |
| Behavior/non-goals       | Close proven test/operational gaps and remove obsolete Strategy fixture claims. No live provider call, hosted migration, deployment, A5/B/A8 behavior, or broad refactor.                                                                                                                                                                                                                                               |
| Acceptance/failure paths | All success and controlled-state matrices have evidence through the real browser action + test-only fenced-worker harness and the separate `@inngest/test` boundary; duplicate/race/dead-letter/restore paths converge; A5 gate never returns stale/unapproved/unsupported-mapping content; preview is truthful; no sensitive material enters events/logs/audits; all applicable local/CI gates are green and reviewed. |
| Narrow tests             | Focused reruns for any touched gap, then the complete command sequence in Validation evidence. Manual keyboard/responsive inspection supplements, never replaces, automated checks.                                                                                                                                                                                                                                     |
| Repository gates         | Node/pnpm versions; `pnpm check`; `pnpm check:foundation`; `pnpm backup:recovery:smoke` before browser fixtures; `pnpm test:e2e`; re-run integration after any reset if required; `git diff --check`.                                                                                                                                                                                                                   |
| Docs/observability       | Final live/inactive boundary, exact runbook/alerts/recovery/rollback, release decision log, requirement matrix and evidence links.                                                                                                                                                                                                                                                                                      |
| Risks                    | Shared local service contamination, incomplete required-check badges, docs claiming provider activation, fixture PII.                                                                                                                                                                                                                                                                                                   |
| Rollout/recovery         | P6 itself performs no rollout. It produces the environment-owned release packet; provider enablement and hosted schema/deploy remain separate approvals with forward-only recovery.                                                                                                                                                                                                                                     |
| Handoff evidence         | Full command transcript/exit codes and CI links, screenshots/axe/keyboard evidence, backup report, safe telemetry samples, final diff/security/B-scope review, zero-provider-call attestation, P6 SHA.                                                                                                                                                                                                                  |

## Rollout and recovery

This plan authorizes no rollout. The later authorized release order is:

1. resolve P0/P4/P5 blockers and review primary provider docs/account constraints;
2. inspect the actual target and aggregate-only legacy inventory under the
   database runbook;
3. apply additive database migrations and verify revision, grants, RLS,
   functions, root counts, backups, and compatibility;
4. deploy worker with unavailable provider port first, verify A4-only
   dispatcher/recovery health and zero cross-lane claims;
5. deploy web, verify live/preview labelling and generation disabled/unavailable
   as configured;
6. only under separate environment authorization verify the shared key/account
   and deploy the chosen A4 capability gate as `"1"` while its reviewed prompt
   remains inactive; prove requests still return prompt-unavailable and no call;
7. under separate hosted-database authorization activate that exact prompt last,
   start with internal synthetic Roles, monitor quality/usage/dead letters, and
   keep A5 absent;
8. approve broader A4 use only after operational/a11y/privacy evidence passes.

Rollback is binary/configuration-first: clear the A4 capability gate first to
stop paid execution, remove/disable entry UI, and—if new durable intent must also
stop—retire the active A4 prompt through the separately authorized hosted DB
runbook. Clearing the workflow gate alone does not block protected submission or
bucket charging. Additive schema and immutable history remain.
The compatible web fallback is a Strategy-unavailable shell with any A5 sample
still explicitly labelled; rollback never restores the checked unlabeled fixture
Strategy/reviewer/approval claims.
Drain or cancel exact A4 jobs through fenced recovery. Do not roll back migrations
or delete versions/messages/approvals/Feedback. A bad constraint/function gets a
new forward migration. A prompt/model regression retires the prompt version and
activates a reviewed successor; old version provenance remains. A5 continues to
fail closed throughout any incompatible/readiness state.

## Validation evidence

### Planning evidence completed on `2026-09-03`

This planning task ran read-only discovery plus the documentation checks recorded
at completion. No application/database/provider workflow was executed.

```sh
git status --short --branch
# ## main...origin/main
#  M supabase/config.toml

git rev-parse HEAD
# f74e2c26bcbc5e0bf45fa5f7f3cea410e648ef13

date +%F
# 2026-09-03

rg --files -g 'AGENTS.md' -g '!node_modules' -g '!**/.next/**'
rg -n '^create (or replace )?function private\.[a-z0-9_]*strategy|insert into app\.strateg' \
  supabase/migrations packages apps
rg -n -i 'crust(data)?' --glob '!docs/**' --glob '!pnpm-lock.yaml' .
rg -n 'SourcingScreen|STRATEGY_FILTERS|SOURCING_RUNS' apps/web/src apps/web/e2e
rg -n 'genericOutboxEventNames|a2OutboxEventNames|a3CompanyBrainOutboxEventNames' \
  packages/contracts apps/workflows
```

Also inspected: root and relevant nested `AGENTS.md`; every source named in the
task; current A2/A3 application/database/integration/workflow/web and tests;
installed Next 16.3.3 guides; all dormant Strategy/Feedback schema, grants/RLS,
Prisma/revision/backup artifacts; and current official Crustdata/OpenAI pages
linked above. Documentation browsing made no authenticated/provider API call.

The documentation-only validation completed with the repository-pinned toolchain:

```sh
PATH=/Users/shivamsuri/.nvm/versions/node/v24.19.0/bin:$PATH \
  pnpm exec prettier --write docs/plans/a4-strategy.md
# docs/plans/a4-strategy.md ...

PATH=/Users/shivamsuri/.nvm/versions/node/v24.19.0/bin:$PATH \
  pnpm exec prettier --check docs/plans/a4-strategy.md
# All matched files use Prettier code style!

git diff --check
# passed with no output

git diff --no-index --check /dev/null docs/plans/a4-strategy.md
# exit 1 means the new file differs; it emitted no whitespace error
```

The final corrected mechanical checkers reported 0 malformed Markdown tables;
12/12 relative Markdown links present; all 12 requested PRD IDs present in both
this plan and `docs/PRD.md`; and 101 cited line segments in range across 51
tracked files at the frozen `HEAD` plus four installed Next guides. All 14 linked
primary external pages returned HTTP 200 on `2026-09-03`; their content and the
Crust mapping rows were manually rechecked rather than treating reachability as
semantic evidence. The first unqualified Prettier attempt returned 127 because
`pnpm` was not on the default shell `PATH`; the pinned Node `24.19.0`/pnpm
`11.24.0` invocation above is the passing result.

Targeted `rg` review plus independent database, workflow, and UI/Crust read-only
audits found no proposed mutation of an Engineer B component, command, table
contract, provider adapter, dispatcher, or event semantic. Final status was:

```text
## main...origin/main
 M supabase/config.toml
?? docs/plans/a4-strategy.md
```

The tracked `supabase/config.toml` modification remains the untouched
pre-existing change; the only task-created path is this plan. `pnpm check`,
foundation, backup, and Playwright were not run because this is a documentation-
only planning task; they remain implementation gates below.

### Required implementation validation

Each slice runs its narrow commands above. Before any code handoff, using the
repository-pinned Node `24.19.0` and pnpm `11.24.0`, the applicable final sequence
is:

```sh
node --version
pnpm --version
pnpm check
pnpm check:foundation
pnpm backup:recovery:smoke
pnpm test:e2e
git diff --check
git status --short --branch
```

`pnpm check:foundation` already includes `pnpm test:integration` and resets local
Supabase; run it serially. Backup recovery runs before browser fixtures as root
instructions require. UI-only P2 may omit foundation only if it changes neither
database/workflow code nor their fixtures and cites green P1 evidence; every
migration/background slice runs it. P3/P4/P6 run backup smoke and e2e in the
stated order. CI must include both application and database/foundation jobs; a
single required-check badge is not sufficient evidence.

### P5 offline structural/adversarial evidence on `2026-09-04`

This report is reproducible with
`pnpm --filter @provena/integrations exec vitest run test/strategy`. Its 60
tests use only injected senders and synthetic fixture data; they open no network
connection and do not measure live model quality.

| Evidence set                          | Checked result                                                                                                                                                                |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Request and provider failure matrix   | One non-streaming request, no tools, `store:false`, zero SDK retries, 30-second signal/client timeout, exact prompt/schema/model selection, bounded output, safe error codes. |
| Strict output schema                  | Object root, required properties, closed objects, supported keywords, bounded depth, recursively frozen reviewed value, and an agent `result` wrapper.                        |
| Grounding/application boundary        | One valid generation and all four agent outcomes complete; invalid prose, cross-field-invalid proposals, and unknown source aliases fail before completion.                   |
| Adversarial and confirmation boundary | Private input strings remain JSON business data, refusal is controlled, proposals never auto-apply, and failed results retain no raw provider output or error body.           |
| Composition boundary                  | Separate config/workflow suites prove key-only, gate-only, both-off, generation-only, agent-only, and both-on selection without exposing gates or the key to web.             |

This is sufficient evidence to merge the adapters in default-off mode. It is
not evidence of model entitlement, schema acceptance by a live account,
grounded-answer quality, latency/cost, account retention/region controls, or
approved spend alarms. Those items keep prompt activation and both hosted gates
on hold.

## Open decisions

Recommended choices are part of the implementation brief; the named owner must
confirm them by the deadline. “Activation blocker” means code may remain merged
in controlled-unavailable mode but no hosted provider activation may proceed.

| Decision/risk                                                                                                                                  | Recommended option                                                                                                                                                                                                                                                                                                                                        | Owner                           | Deadline/slice                                                               | Evidence needed / blocker                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Product meaning of titles/companies/locations/tenure/keywords                                                                                  | Adopt the explicit current/past/any fields and current-role tenure semantics in this plan; unsupported remote stays Criteria                                                                                                                                                                                                                              | Product + A4/A5                 | Before P0 merge                                                              | Signed examples, including exclusions/OR. Blocks P0 if semantics differ.                                                                                                                  |
| Crust official-page semantic conflict, selected-account entitlements, indexed labels, autocomplete/index behavior, limits and commercial terms | Pin A4 to the dedicated reference/common safe subset; A5 obtains provider clarification or approved non-PII contract evidence for `(.)`/nested semantics and validates account/API/value behavior before any search                                                                                                                                       | A4 contract + A5/provider owner | Recheck at P0; resolve before A5 provider activation                         | Current versioned primary clarification/spec plus approved account evidence. Public-page conflict is explicit; it does not block A4 provider-neutral review but blocks affected A5 calls. |
| Future Crust API drift                                                                                                                         | Recheck primary docs at P0 cut and before A5 compiler; new API version gets a new mapping ID, never an in-place semantic change                                                                                                                                                                                                                           | A4 contract + A5                | P0 and every A5 upgrade                                                      | Versioned official spec/reference and new golden vectors.                                                                                                                                 |
| OpenAI models for generation and agent                                                                                                         | P5 candidate resolved to prompt-pinned `gpt-5.6-terra`; never hard-code model selection across application/workflow layers, and re-evaluate alias drift before activation                                                                                                                                                                                 | AI/Product                      | Candidate resolved for inactive P5; recheck before activation                | Offline structural evidence exists; live grounded-quality, latency/cost, and exact account entitlement remain activation blockers.                                                        |
| Lossless conversation/input bound                                                                                                              | Resolved for P4: canonical business-data envelope maximums are 900,000 UTF-8 bytes, 250,000 Unicode code points, 1,000 messages, and 1,000 Strategy versions; reject the whole new message before intent when any ceiling is exceeded, never truncate or summarize hidden history                                                                         | AI/Product/Security             | Resolved for P4 on 2026-09-04                                                | Checked boundary tests still required; P5 token caps must fit inside these structural ceilings.                                                                                           |
| Model token/output limits and quality thresholds                                                                                               | P5 caps generation at 65,536 output tokens and agent response at 32,768; offline structural fixtures require schema/source validity, zero automatic applies, and controlled refusal/error outcomes                                                                                                                                                        | AI/Product/Security             | Structural contract resolved for inactive P5; live quality before activation | Checked offline report, exact caps, and schema hashes exist; live grounded accuracy, latency, and cost remain activation blockers.                                                        |
| Account retention/data governance                                                                                                              | Treat Brains/Strategy/chat as private; require reviewed account retention agreement beyond `store:false`, region/access controls, and incident owner                                                                                                                                                                                                      | Security/Legal                  | Before P5 hosted activation                                                  | Written approval/current provider controls. Activation blocker.                                                                                                                           |
| Spend/rate policy                                                                                                                              | Resolved for P4: maximum 5 generation/regeneration/explicit-retry jobs and 25 agent submit/explicit-retry jobs per Role/member/UTC day; automatic execution retries do not consume a submission. Policies are versioned and pinned before intent. Keep one active job/Role plus P5 output caps and provider budget alerts as defense in depth.            | Product/FinOps/A4               | Submission and output caps resolved; account budget before activation        | Checked quota/idempotency evidence exists; approved account/project spend ceiling and alerts remain activation blockers.                                                                  |
| Chat/history retention                                                                                                                         | Resolved for P4: conversations, messages, sources, turns, and proposals are private Role records retained for the Role's full retained lifetime, including archive, and included in encrypted backup/recovery. P4 adds no close, delete, purge, or ad-hoc redaction UI/API; a future deletion schedule requires a reviewed forward migration and runbook. | Legal/Security/Product          | Resolved for P4 on 2026-09-04                                                | Failed/provider-invalid executions retain controlled codes, hashes/sizes, and usage metadata only—never raw provider output or error bodies.                                              |
| Hosted legacy/anomaly inventory                                                                                                                | Retain schema-v1 history, backfill roots only; block on cross-scope/duplicate Feedback anomalies                                                                                                                                                                                                                                                          | Database/release owner          | Before authorized P1 hosted migration                                        | Aggregate-only preflight and reviewed forward repair if nonzero. Release blocker, not code blocker.                                                                                       |
| Feedback Event discriminator                                                                                                                   | Reuse `strategy_edit`; distinguish `direct_edit` vs `agent_confirmed` in controlled source/version metadata rather than add a new Feedback kind                                                                                                                                                                                                           | A4 + A8/shared DB               | P3/P4                                                                        | A8 consumer contract review. Blocks Feedback schema finalization if rejected.                                                                                                             |
| A5 readiness and mapping handoff                                                                                                               | Adopt exact function/result/mapping/golden contract here; A5 repeats locking predicate in start transaction                                                                                                                                                                                                                                               | A5 owner                        | P0 mapping and P3 readiness reviews                                          | Contract tests and A5 owner sign-off. Blocks future A5, not A4 UI.                                                                                                                        |
| B-owned generic-dispatcher comment drift                                                                                                       | A4 does not edit the B file; B/Platform makes a separately owned comment-only wording correction from “A2/A3 set” to “separately owned capability sets,” with no factory/configuration/event change                                                                                                                                                       | B + Platform                    | Coordinate before P1 merge or record follow-up                               | B-owned diff/review plus unchanged generic event-set tests. Documentation coordination only; no A4 semantic blocker.                                                                      |
| Labelled A5 sample versus unavailable card                                                                                                     | Keep a clearly labelled, disabled sample for design continuity; switch to unavailable card if product does not want fixture candidates visible                                                                                                                                                                                                            | Product/Design                  | Before P2                                                                    | Approved copy/screenshots. P2 blocker only.                                                                                                                                               |
| Initial operational thresholds                                                                                                                 | Start with five-minute oldest A4 outbox alert and any dead-letter alert; tune only from observed metadata                                                                                                                                                                                                                                                 | Operations/A4                   | P1/P5                                                                        | Runbook/dashboard review; no invented SLO claim.                                                                                                                                          |

There is no blocker to completing this plan. P0 is intentionally blocked from
merging if Product changes the semantic field meanings; the P4 chat-rate,
lossless-input, and retention decisions are frozen above. Activating either P5
adapter in a hosted environment still depends on model quality/entitlement,
account-retention, regional-control, and spend evidence. A5 account/API behavior
remains outside A4 and must not be guessed to unblock this stack.

## Progress log

| Date       | Status                                    | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-09-03 | Planning base frozen                      | `main` at `f74e2c26bcbc5e0bf45fa5f7f3cea410e648ef13`; pre-existing `supabase/config.toml` modification preserved                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 2026-09-03 | Repository/product/provider evidence read | Root/nested instructions, required plans/product/architecture/ADR/design docs, checked A2/A3/A4-adjacent code/tests, installed Next docs, and linked current primary Crustdata/OpenAI documentation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 2026-09-03 | Architecture resolved                     | Schema-v2 correction, exact Brain/approval policy, provider-neutral 1:1 mapping, A4 event lane, fenced jobs, durable chat proposals, exact confirmation/Feedback/approval/readiness, truthful mixed UI                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 2026-09-03 | Plan authored                             | `docs/plans/a4-strategy.md`; no implementation/application behavior/provider/hosted/Git publication action                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 2026-09-03 | Documentation validation                  | Pinned Prettier write/check, tracked and untracked diff checks, table/link/requirement/frozen-line/external-source verification, independent B-scope audits, and final one-file boundary all passed; implementation gates were not run                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 2026-09-03 | P0 implementation started                 | Plan moved to `Active`; the recommended closed A4 semantics were taken as the implementation brief, while A5 account behavior and every hosted/provider activation gate remain unresolved and out of scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 2026-09-03 | P0 contracts ready for review             | Provider-neutral domain/contracts/testkit exports, finite-depth strict schemas, 66 accepted Crust leaf/operator variants, exact full-wire and rejected vectors, coordinate-evidence policy, canonical checksum/state decisions, and primary-doc caveats implemented; focused/full changed-package tests, typechecks, ESLint, Prettier, and whitespace checks passed with no provider call. The first worktree-wide `pnpm check` reached tests and stopped only on the preserved unrelated Google-auth `supabase/config.toml`/contract mismatch; repeat from the clean committed tree before handoff.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 2026-09-03 | P0 reviewed head handed to P1             | [P0 PR #211](https://github.com/provena-eng/provena-os/pull/211) at immutable head `694629bdc267f43112cd8d24029cb9392bc45687`; clean-tree `pnpm check` passed, and GitHub Database foundation and Verify both passed before `feat/a4-strategy-generation` was cut from that exact commit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 2026-09-03 | P1 reviewed head handed to P2             | [P1 PR #217](https://github.com/provena-eng/provena-os/pull/217) at immutable head `68602977bca8b6266cde574fafbf63c43302120a`; clean-tree `pnpm check`, all substantive local foundation lanes, database drift, integration, worker-foundation, and backup recovery passed. GitHub Database foundation passed, and GitHub Verify passed on an unchanged retry after earlier npm advisory requests timed out at the external registry. P2 was cut from the exact reviewed commit without modifying the preserved `supabase/config.toml`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-09-03 | P2 workspace ready for review             | The live Strategy slot, exact generate/retry actions, independently contained labelled A5 sample, archived history, controlled failures, and strict workspace boolean repair are implemented. Focused web tests/typecheck/lint, reset/health/auth/worker, 30 pgTAP files with 1,160 assertions, drift, backup recovery, 68 production and one development Playwright tests, axe, focus, and 320/768/1280 geometry/screenshots passed. The in-app browser had no available session, so visual inspection used the Playwright attachments. Worktree `pnpm check` reached and passed formatting, lint, architecture, environment, and typecheck before the preserved unrelated Google-auth `supabase/config.toml` change caused its exact contract test to fail; repeat from the clean committed tree.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 2026-09-03 | P2 reviewed head handed to P3             | [P2 PR #219](https://github.com/provena-eng/provena-os/pull/219) at immutable head `eeb32ed32eb557127cba032689af05423e514fb3`; clean-tree `pnpm check`, local foundation, drift, backup recovery, browser, accessibility, and responsive checks passed. GitHub Database foundation passed, and GitHub Verify passed on an unchanged retry after npm's advisory API timed out during earlier attempts. P3 was cut from the exact reviewed commit without modifying the preserved `supabase/config.toml`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-09-04 | P3 review/readiness ready for review      | Commit `917519bd648af04634eae34c7c54b8441e88f0c8` adds reason-grounded direct edits, schema-tagged Feedback, exact-current approval, the worker-only content-safe readiness read, and the ungranted future-A5 lock helper. From a clean detached worktree, `pnpm check`, `pnpm check:foundation`, `pnpm backup:recovery:smoke`, and `pnpm test:e2e` passed: 31 pgTAP files with 1,231 assertions, deterministic two-client edit/approval races, drift and workflow integration, 69 production browser tests, and one development browser test. The Strategy states were axe-clean and their 320/768/1280 captures were inspected. Independent final review found no material defect. The slice adds no event, workflow function, provider adapter/call, or Sourcing Run; Strategy agent chat remains P4.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-09-04 | P3 reviewed head handed to P4             | [P3 PR #220](https://github.com/provena-eng/provena-os/pull/220) was opened at immutable head `2fc38a0d2f264f3fb2bb5730824fa276057cc035` after clean repository, foundation, backup, browser, accessibility, responsive, and independent review evidence passed. P4 was cut from that exact commit without modifying the preserved `supabase/config.toml`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 2026-09-04 | P4 durable agent implementation active    | The recommended P4 boundaries are adopted as the implementation brief: 25 Member submissions or explicit retries per Role/member/UTC day; a lossless canonical envelope capped at 900,000 UTF-8 bytes, 250,000 Unicode code points, 1,000 messages, and 1,000 Strategy versions; private Role-lifetime retention through archive and encrypted recovery; and no delete/purge surface. Database, core application, workflow, and independent web lanes are active on `feat/a4-strategy-agent`; production OpenAI composition remains P5.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-09-04 | P4 durable agent ready for review         | Commits `8b4cdbbccd6c2aca2ac9fad7956c7ab319f009d8` through `51e97729747be8ff795a9adc6b2d6ad0845c9066` add the private Role-lifetime conversation, lossless frozen input/history contract, four grounded outcomes, exact proposal confirmation/rejection, widened A4 event lane, fake-only worker, independent accessible UI, and safe recovery. Clean detached-head `pnpm check` passed. Serialized auth/worker foundation, 32 pgTAP files with 1,294 assertions, the two-client Strategy review race, database drift, workflow integration, and backup recovery passed; the combined local foundation command stopped only on the preserved operator-owned Google section in `supabase/config.toml`. Two full production browser runs each passed 70 of 71 tests and every P4 journey; their sole failures were different pre-existing Company Brain action/reload timing points, and the failed Company journey then passed in isolation with the final Strategy agent/axe journey. The development browser lane passed, axe reported no final Strategy-agent violations, and the 320/768/1280 captures were inspected. Independent application and SQL/security reviews found no remaining actionable defect. The production adapter, reviewed inactive prompts, capability gates, and any provider call remain P5.                                                                                                                                                                                                                                                                                                                                                                                  |
| 2026-09-04 | P4 reviewed head handed to P5             | [P4 PR #221](https://github.com/provena-eng/provena-os/pull/221) at immutable head `a1bfb7e1a2623e12c6fdff19f782296bef884aba` passed GitHub Database foundation and Verify. The Verify job passed on the third unchanged attempt after the first two attempts reached only npm's external advisory endpoint and timed out. P5 was cut from that exact commit without modifying the preserved `supabase/config.toml`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 2026-09-04 | P5 OpenAI composition ready for review    | Commits `4ed83b67159787c4da8ee801cf9c75d74b222a74` through `a3dab4155a55e59a898a6a36915ab814abf22905` add reviewed Strategy generator and agent adapters, independent default-off exact-`1` gates, workflow-only deployment projection, and two fixed inactive prompt rows. Offline tests cover the exact tool-free/stateless request, supported strict schemas, all four agent outcomes, prompt-injection containment, safe provider errors and missing usage, invalid/source-invalid rejection before completion, and zero automatic proposal application. The focused Strategy suite passed 60 tests; full integrations, config, workflows, and database suites passed 346, 270, 96, and 486 tests. A clean detached `pnpm check:foundation` applied the prompt revision now numbered `20260904080001`, passed 33 pgTAP files with 1,301 assertions, the two-client review race, drift, `pnpm check`, and workflow integration. Schema literals match the exported TypeScript values; compact canonical hashes are generation `78edd04163186f9f2faca32335f1ddd52546bafdfb7cc90a383beedc4c30bb7b` and agent `eec66819960cbeda9a963cce1fb5f1cdf1470d65a9de8cba6c2c3593b0dfc036`, while the stored PostgreSQL-canonical hashes are `a7662c4217067e22b7e588efac3d2c17487bc9d988e4befb8654179f09b8cdcf` and `a7967de3bb009c137dcdf6a4365703eb455c72f512e16b12fa588508097d8395`. Independent review found one stale runtime-tree entry, which was corrected, and no remaining actionable defect. No live/provider request, hosted configuration, prompt activation, or deploy occurred. Live model quality/entitlement, account retention/region, and FinOps approvals remain an explicit activation hold. |
| 2026-09-04 | P5 reviewed head handed to P6             | [P5 PR #225](https://github.com/provena-eng/provena-os/pull/225) at immutable head `82536b5541e4c583c7fcd7c14ed2f5e67d2bfef1` passed GitHub Database foundation and Verify. Verify passed on the third unchanged attempt after the first two attempts reached only npm's external advisory endpoint and timed out; the repository-owned build, checks, and browser suite passed. P6 was cut from that exact commit without modifying the preserved `supabase/config.toml`. No hosted configuration, prompt activation, provider request, or deploy occurred.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2026-09-04 | P6 verification implementation active     | Focused work is limited to the full synthetic database/Inngest journey, modern A4 backup/restore proof, browser edge and keyboard coverage, database-CI parity, and the release packet. Provider activation, hosted operations, A5 behavior, and product expansion remain out of scope.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-09-04 | P6 verification ready for review          | Commits `1c31362`–`6eeed2e` prove the synthetic browser→database→outbox→fake-worker journey, review/chat/approval/readiness, backup/replay, CI parity, accessibility, and release packet. Evidence exposed and fixed a P4 defect: unchanged agent items could be relabelled as `member_message`; migration `20260904090000` copies sources only for unchanged items and grounds changed/new items in the current Member message. Its equal-checksum regression and grants remain default-deny. Clean final code passed `pnpm check` (1,055 script tests, all package suites and builds). Serialized `pnpm check:foundation` applied 41 migrations and passed auth/worker checks, 34 pgTAP files with 1,306 assertions, the Strategy race, drift, repeated checks, and local A4/Inngest integration. Backup smoke passed the modern graph and command replay. E2E passed 72 production and one development test after fixtures used exact migrator/web/worker roles and dialog focus awaited Base UI's scheduled transition. Independent SQL/security, grounding, focus, and final diff reviews found no material defect. No hosted mutation, deploy, prompt activation, provider request, or outreach occurred. Model quality/entitlement, retention/region, Security/Legal, and FinOps remain an activation hold.                                                                                                                                                                                                                                                                                                                                                                                      |
| 2026-09-04 | P6 PR opened                              | [P6 PR #226](https://github.com/provena-eng/provena-os/pull/226) targets P5 from reviewed local head `4d8f62bd46d607c763855b436eaf5ab20400bd88`; remote Verify and Database foundation are pending.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

## Completion and archive

### Plan completion checklist

- [x] Required root/nested instructions and selective sources read.
- [x] Full base SHA/date/status and dirty-file ownership recorded.
- [x] Implemented, fixture-only, dormant, target, and proposed states separated.
- [x] A4/A5/A8 and Engineer A/B ownership made explicit.
- [x] Every named architectural question resolved or assigned as a dated open
      decision with recommendation/evidence.
- [x] Exact Brain inputs, schema/provenance, job/event/fencing/CAS, durable chat,
      Feedback, approval, A5 readiness, UI, security, recovery, and tests planned.
- [x] Current primary Crustdata fields/operators mapped one-to-one without a call.
- [x] Independently coherent P0–P6 stack, conflicts, handoff, gates, rollout, and
      forward recovery specified.
- [x] Prettier write/check passed on this file.
- [x] `git diff --check` and the untracked-file whitespace check passed.
- [x] Relative links/paths, requirement IDs, and frozen-base claims reverified.
- [x] Engineer B leakage review passed.
- [x] Final status confirms only this plan was added beside untouched pre-existing
      worktree changes.

P0–P6 implementation is complete on the unmerged stack. This plan moves to
`Accepted` only after Product, A5, database/security, workflow/platform,
Design/a11y, and (for P5 activation) Security/Legal/FinOps reviewers resolve the
named decisions. Archive only after the stack merges and the root/README current
boundary truthfully reflects the live slice.
