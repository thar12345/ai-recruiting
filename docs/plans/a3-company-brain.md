# Source-grounded Company Brain implementation plan

| Field                    | Value                                                          |
| ------------------------ | -------------------------------------------------------------- |
| Status                   | `Done` — P1–P6 implemented and required remote checks green    |
| Owner                    | Engineer A                                                     |
| Tracking                 | N/A — direct planning request; create before P0 implementation |
| Target                   | A3 — Company Brain                                             |
| Target branch            | `main`                                                         |
| Verified repository base | `78226fcea6791eefa54cb0ac943707f4be1cc52c`                     |
| Last remotely verified   | `12a09dd0b78dd2a436da8e527baa4a0b5ecf2f64`                     |
| Last verified            | `2026-09-03`                                                   |
| Review cadence           | Before every branch cut and after any A2/B/shared-seam change  |

Planning analysis began on local and then-remote `main` at
`65632805f181be574c0337e267d8d11bdee01486`, committed
`2026-09-02T17:17:32-04:00` (“Merge pull request #179 from
provena-eng/feat/a2-weekly-brain-diffs”). During final review, remote `main`
advanced to `067967f023c2db3abdae2e063818226bdee14be0`, committed
`2026-09-02T19:59:24-04:00` (“Record the observed Instantly contract and
commit sanitized fixtures (#181)”). That two-commit delta was fetched and
reviewed: it changes B-owned Instantly evidence/fixtures and no A3 code path,
so the implementation baseline remains `067967f…`.

Execution direction on 2026-09-02 accepted the P0 decisions and explicitly
resolved the blocking dispatcher coordination assumption. The implementation
stack therefore starts P1 directly from the verified `origin/main` SHA while
retaining the singleton A3/A2/B isolation matrix in this plan.

P1–P6 are implemented as the stacked PRs #191, #193, #196, #197, #200, and
#207. During P6,
remote `main` advanced to `78226fcea6791eefa54cb0ac943707f4be1cc52c` through
the checked Instantly reconciliation/provisioning stack. That main delta was
reviewed and merged through P1–P6 in order, preserving each PR's immediate
predecessor. The current P5 head/P6 base is `a831e4e…`, and P6's implementation
and evidence head `12a09dd…` passed both required remote workflows. The
pre-existing `supabase/config.toml` change remains outside the stack and has
not been inspected or modified. No `.env*` value or secret was inspected, no
hosted deployment/provider configuration was changed, and no live OpenAI or
Crunchbase call was performed.

## Outcome

Creating a Company durably requests one bounded research run. A narrowly scoped
worker researches only that Company, validates a fixed five-section result and
its web sources, and atomically persists an immutable Company Brain in
PostgreSQL. An active Member can see supported and unknown facts, inspect each
machine fact's sources, retry a failed run, edit any section, and reload without
losing work. Monthly refreshes update machine-owned sections only; a section
touched or cleared by a CPL remains human-owned and is never silently replaced.

### Executive recommendation

Build A3 as a Company-specific vertical slice beside A2, not as an activation of
the target generic dispatcher:

1. Consume the existing
   `provena/company-brain.generate.requested.v1` intent through a new
   Company-only outbox claimant and dispatcher. At the verified base, leave the
   A2 SQL functions, TypeScript allowlist, and `dispatch-a2-outbox-v1`
   unchanged. If draft B PR #188 lands first, do not call or extend its
   caller-selected generic SQL: preserve A2's exact two-name application
   allowlist, add singleton Company functions, and require every B dispatcher
   list to exclude Company/A2 names before A3 proceeds.
2. Reuse A2's provider-port separation, strict Structured Outputs, immutable
   versions, prompt provenance, redacted persistence, and fake-provider tests,
   while adding two protections A2 does not have: leased/fenced job claims and
   exact-current compare-and-swap before a Company Brain pointer advances.
3. Use one foreground OpenAI Responses request with the hosted `web_search`
   tool, `tool_choice: "required"`, at most four built-in tool calls, strict
   JSON Schema, `store: false`, SDK retries disabled, and a 30-second total
   adapter deadline. A valid response may be partial through explicit
   `unknown` sections; a timeout or truncated JSON is a failure, never a
   partially trusted Brain.
4. Activate the existing Company Brain tables with a schema-v2 manifest that
   adds item lineage/origin and durable section ownership. Do not use
   `company_profile_facts` as a shortcut and do not add Crunchbase to this
   stack.
5. Replace the live Company route's fixture fallback with stored identity and
   independent A/B columns. Engineer A owns a new Company Brain/roles feature
   subtree. Existing sending and suppression components, functions, tables, and
   actions remain Engineer B-owned and behaviorally unchanged.
6. Ship web research and placeholder/initial logos now. Treat Crunchbase as a
   later plan only after entitlement and all contractual rights are confirmed
   in writing.

This is the smallest architecture that makes queued A1 intent useful without
allowing A3 to claim an A2, Slack, Outreach, suppression, or provider-command
event.

### Success measures

- One accepted inline-Company creation yields at most one initial Brain root,
  logical job, outbox event, and current Company Brain version. Each provider
  execution attempt has exactly one AI-run row, even if local configuration
  preflight prevents a network request; every actual network request belongs
  to exactly one such row. The no-retry happy path has one, while bounded
  automatic retries append attempt runs under the same job.
- A valid full result contains the same five sections every time; a supported
  machine item has one to five validated source URLs, and an unknown section
  contains no invented placeholder fact.
- The provider adapter returns or fails within 30 seconds per attempt and makes
  no SDK-level retry. Retryable infrastructure failures receive at most five
  Inngest retries; terminal failures do not burn retries.
- Duplicate delivery, a worker crash, lease expiry, late completion, manual
  replay, and stale refresh cannot create duplicate versions or overwrite a
  newer human edit.
- The Company page truthfully renders queued, processing, retrying, completed,
  partial, empty/unknown, failed, and unavailable states after reload.
- Every CPL edit creates one immutable version with item/section provenance and
  optimistic-concurrency protection.
- The Roles mini-table uses a Company-scoped protected read and links only to
  persisted Roles. It does not infer B-owned activity.
- Existing sending-register and suppression tests continue to pass without
  changing their contracts or sources of truth.
- Local, CI, component, workflow, database, and browser tests use synthetic
  Company data and fake provider responses; no paid call is needed.

## Planning-base evidence

The table below records the repository state that motivated the plan at
`067967f…`; statements such as “no Company Brain consumer” are historical
baseline facts, not claims about the implemented stack.

| Claim                                                                  | Evidence or reproduction                                                                                                                                                                                                                                                                                                                                                                                         | Source/path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Verified at             |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Inline Company creation already persists the root and durable intent   | The protected create command inserts `company_brains`, pending bulk `job_runs`, and one IDs-only outbox envelope in the same transaction. Replay checks exact ownership and cardinality.                                                                                                                                                                                                                         | `supabase/migrations/20260901180000_create_roles_with_inline_companies.sql:1314-1373`; `supabase/tests/15_inline_company_role_intake.test.sql:435-619,687-716`                                                                                                                                                                                                                                                                                                                                                                                                       | `65632805 / 2026-09-02` |
| Existing-Company Role creation does not create a missing Company Brain | Existing mode delegates the older Role command; its pgTAP case proves no root/job/event is appended. This is a supported legacy state the UI must not disguise.                                                                                                                                                                                                                                                  | `supabase/migrations/20260901180000_create_roles_with_inline_companies.sql:866-890`; `supabase/tests/15_inline_company_role_intake.test.sql:840-905`                                                                                                                                                                                                                                                                                                                                                                                                                 | `65632805 / 2026-09-02` |
| The Company event contract exists and is PII-free                      | The strict v1 envelope requires Company, outbox, and job IDs; Role/candidacy/causation are null. Extra fields and unsafe values fail validation.                                                                                                                                                                                                                                                                 | `packages/contracts/src/outbox-events.ts:41-55,73-101,182-236`; `packages/contracts/test/outbox-events.test.ts:83-113`                                                                                                                                                                                                                                                                                                                                                                                                                                               | `65632805 / 2026-09-02` |
| No Company Brain consumer is live                                      | The Inngest route registers the canary, A2 dispatcher, Role generation, and Role diff only. There is no Company Brain application port, database adapter, integration adapter, or workflow.                                                                                                                                                                                                                      | `apps/workflows/src/app/api/inngest/route.ts:34-57`; repository-wide `rg` for the Company event and tables                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `65632805 / 2026-09-02` |
| A2 dispatch is deliberately restricted                                 | SQL accepts only the exact sorted Role generation/diff pair and mark/fail recheck the event type. The repository repeats the allowlist and rejects unexpected returned rows.                                                                                                                                                                                                                                     | `supabase/migrations/20260902200000_activate_role_brain_weekly_diffs.sql:1504-1699`; `packages/database/src/outbox-repository.ts:14-17,70-153`; `supabase/tests/17_role_brain_generation.test.sql:205-245`                                                                                                                                                                                                                                                                                                                                                           | `65632805 / 2026-09-02` |
| The generic Company Brain schema is dormant/default-deny               | Root, immutable versions, items, and sources exist with same-Brain/version foreign keys and reject-update/delete triggers. Runtime roles have no direct DML. There is no protected Company Brain read or write.                                                                                                                                                                                                  | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql:672-752,3361-3396,4584-4755`; ADR 0006; `supabase/tests/03_v1_product_schema_baseline.test.sql:1547-1584`                                                                                                                                                                                                                                                                                                                                                                                  | `65632805 / 2026-09-02` |
| The dormant item/source shape is not sufficient for A3                 | Items have no stable key, item origin, parent lineage, or Member author; section coverage is arbitrary JSON; machine citations are not required; one AI run can back multiple versions.                                                                                                                                                                                                                          | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql:687-752`; `packages/database/prisma/schema.prisma:416-489`                                                                                                                                                                                                                                                                                                                                                                                                                                 | `65632805 / 2026-09-02` |
| Generic durable run primitives exist                                   | `ai_prompt_versions`, `ai_runs`, `ai_run_sources`, outbox, idempotency, jobs, and operator tasks have status, uniqueness, and default-deny foundations. `work_status` has no partial/retrying value.                                                                                                                                                                                                             | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql:133-140,862-943,2550-2587,2871-2996`                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `65632805 / 2026-09-02` |
| A1's initial Company job has no prompt/AI run                          | Its job input contains only Company and Brain IDs. No AI run, active prompt, model, schema, or input checksum is bound before enqueue.                                                                                                                                                                                                                                                                           | `supabase/migrations/20260901180000_create_roles_with_inline_companies.sql:1317-1343`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `65632805 / 2026-09-02` |
| A2 demonstrates the reusable safe provider pattern                     | A2 reloads canonical content in a sensitive step, keeps provider work outside transactions, uses strict Structured Outputs, `store: false`, a 30-second abort/timeout, SDK `maxRetries: 0`, controlled error codes, immutable persistence, and fake senders.                                                                                                                                                     | `packages/application/src/role-brain-generation.ts:271-342`; `packages/integrations/src/role-brain/openai-role-brain.ts:40-145`; `packages/integrations/test/openai-role-brain.test.ts:23-246`; `supabase/migrations/20260902150000_activate_role_brain_generation.sql:409-943`                                                                                                                                                                                                                                                                                      | `65632805 / 2026-09-02` |
| A2 generation has a crash-recovery gap A3 must not copy                | Claim changes pending to processing without a fencing token or lease. A later invocation treats processing as stale/success, so a crash after claim can strand the job.                                                                                                                                                                                                                                          | `supabase/migrations/20260902150000_activate_role_brain_generation.sql:409-538`; `packages/application/src/role-brain-generation.ts:271-289`                                                                                                                                                                                                                                                                                                                                                                                                                         | `65632805 / 2026-09-02` |
| The Company Brain and Roles UI is fixture/local-state backed           | Five fixture fields and fixture Roles live in one client component. Save changes only React state, and tests deliberately expect no Role links.                                                                                                                                                                                                                                                                  | `apps/web/src/features/companies/components/company-screen.tsx:38-184,224-245,263-363`; `apps/web/src/features/companies/components/company-screen.test.tsx:13-57`                                                                                                                                                                                                                                                                                                                                                                                                   | `65632805 / 2026-09-02` |
| Persisted Company identity is loaded but not rendered truthfully       | The route maps both not-found and unavailable to fixture `CompanyScreen`. Stored name is loaded but not passed; an unknown slug selects the Warp fixture.                                                                                                                                                                                                                                                        | `apps/web/src/app/(workspace)/companies/[companyId]/page.tsx:9-20`; `apps/web/src/features/companies/company-page-data.ts:35-68`; `apps/web/src/features/companies/components/company-stored-screen.tsx:22-52`; `company-screen.tsx:221-225`                                                                                                                                                                                                                                                                                                                         | `65632805 / 2026-09-02` |
| Company sending and suppression are live/B-owned islands               | Stored domains feed `CompanySendingRegister`; stored suppressions and server actions feed `CompanySuppressionCard`. Protected reads/writes exist. The Company register is read-only; its fixture Order button is not a live Company setup command.                                                                                                                                                               | `apps/web/src/features/companies/components/company-screen.tsx:366-462`; `apps/web/src/features/companies/components/company-sending-register.tsx`; `apps/web/src/features/companies/components/company-suppression-card.tsx`; `supabase/migrations/20260902004107_role_owned_sending.sql:415-475`; `supabase/migrations/20260831213321_activate_company_suppression.sql`                                                                                                                                                                                            | `65632805 / 2026-09-02` |
| A Company-scoped A-owned Roles read is feasible                        | Roles carry `company_id` and status. The global dashboard read cannot safely be filtered after its lifecycle limit, so A3 needs a narrow protected query.                                                                                                                                                                                                                                                        | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql:400-441`; `supabase/migrations/20260901090000_activate_role_dashboard_reads.sql:78-97`                                                                                                                                                                                                                                                                                                                                                                                                     | `65632805 / 2026-09-02` |
| Engineer B has an active sending stack                                 | Final GitHub queries found open PRs #180 and #182–#188 on eight visible non-main branches. They cover the sending plan, provider-effect/application/testkit barrels, role-sending event registry, shared config/deploy docs, the Instantly adapter, an internal workflows route, and generic dispatch SQL; none is merged current behavior.                                                                      | `gh pr list --state open`; GitHub branches API; PR file lists for [#180](https://github.com/provena-eng/provena-os/pull/180), [#182](https://github.com/provena-eng/provena-os/pull/182), [#183](https://github.com/provena-eng/provena-os/pull/183), [#184](https://github.com/provena-eng/provena-os/pull/184), [#185](https://github.com/provena-eng/provena-os/pull/185), [#186](https://github.com/provena-eng/provena-os/pull/186), [#187](https://github.com/provena-eng/provena-os/pull/187), and [#188](https://github.com/provena-eng/provena-os/pull/188) | `067967f / 2026-09-02`  |
| Current remote delta is B-only and Crunchbase remains blocked          | Main advanced through #181 with sanitized Instantly evidence and readiness/plan updates only. The dossier still marks Crunchbase no-go until contractual and names web research/placeholder logos as the fallback.                                                                                                                                                                                               | `git diff --name-status 65632805..067967f0`; `docs/INTEGRATION_API_READINESS.md`; `docs/plans/engineer-b-provider-spike-decisions.md`; merged [#181](https://github.com/provena-eng/provena-os/pull/181)                                                                                                                                                                                                                                                                                                                                                             | `067967f / 2026-09-02`  |
| B has proposed a directly conflicting generic claim surface            | Open #180 is based before A2. Draft #188 recognizes A2 but would replace its SQL hard pin with a caller-selected list and proves that a full-registry call can claim Company, Role Brain, and B rows together; its current application dispatcher remains A2-only. Neither proposal is live. A3 cannot consume that generic port, and P1 is blocked unless A2/B owners preserve mutually exclusive caller lists. | Current main A2 evidence above; open [#180](https://github.com/provena-eng/provena-os/pull/180) and draft [#188](https://github.com/provena-eng/provena-os/pull/188); #188 SQL/pgTAP diff and PR contract                                                                                                                                                                                                                                                                                                                                                            | `067967f / 2026-09-02`  |

The implemented stack changes that baseline as follows:

| Slice | PR and reconciled head                                                                                   | Checked outcome                                                                                                                                                         |
| ----- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1    | [#191](https://github.com/provena-eng/provena-os/pull/191) at `9e477d758fbf65e32f4e6512238303e55a9d93ac` | Durable schema-v2 generation, singleton A3 claims, fencing/recovery, and fake-provider composition; production route intentionally remained unregistered at this layer. |
| P2    | [#193](https://github.com/provena-eng/provena-os/pull/193) at `2d7c970dfcea9d5733509e192a4787b4cbef73d1` | Persisted Company identity, Brain/job/source states, exact Company Roles, and independent A/B page slots with no fixture fallback for stored detail.                    |
| P3    | [#196](https://github.com/provena-eng/provena-os/pull/196) at `52b5ece52bf600cbeeb8690fdadb12e7d71225dc` | Registered A3 dispatcher/generator, bounded OpenAI Responses web-search adapter, safe static error mapping, and replay-safe Start/Retry.                                |
| P4    | [#197](https://github.com/provena-eng/provena-os/pull/197) at `f74b0f2bf837e47910f42e00f4d930b9e7c0758f` | Exact-version/lock immutable edits with bounded reasons, citation preservation for unchanged facts, and citation removal for changed prose.                             |
| P5    | [#200](https://github.com/provena-eng/provena-os/pull/200) at `a831e4e86870ec394ba6ec19da84672b19fd19a9` | Database-UTC monthly due logic, daily bounded scheduler, manual refresh/retry/legacy re-research, and machine-only exact-base reconciliation.                           |
| P6    | [#207](https://github.com/provena-eng/provena-os/pull/207) at `12a09dd0b78dd2a436da8e527baa4a0b5ecf2f64` | Full synthetic journey, current-boundary/operations documentation, and final cross-package regression coverage; both required remote workflows passed.                  |

At the reconciled P6 head the combined workflow route has exactly twelve
registered functions. No Crunchbase code/configuration exists in A3, and the
checked OpenAI adapter was validated with fakes and its missing-key path rather
than a hosted/provider call.

### Known gaps and assumptions

- There is no current per-Member Company assignment model. “Company scope” in
  checked code means an exact active Member/auth-user pair plus proof that every
  returned or mutated child belongs to the requested Company. Assigned-CPL-only
  access would be a new Product/Security decision, not an A3 inference.
- Existing seed code directly inserts a schema-v1 AI Company Brain without an
  AI run or sources. Because immutable historical rows may exist in a deployed
  database, schema v2 must be additive/compatible; it may not assume the tables
  are empty or rewrite immutable v1 history.
- Old pending Company outbox rows may be older than the 24-hour publication
  window by rollout. They must be inventoried by counts/status only and either
  dead-lettered visibly for manual retry or re-enqueued through an explicitly
  approved bounded cutover. A3 must not silently cause a paid backfill.
- The PRD names “talent pool” and “sell-points”; the assigned requirement names
  “Talent sources” and “Selling points.” The assigned task controls user-facing
  copy; the existing singular storage keys remain unchanged.
- The deployment document names local `PROVIDER_MODE`, but checked workflow
  configuration does not parse or consume it. A3 must not silently rely on that
  dormant name. Tests inject a fake adapter; absent `OPENAI_API_KEY` selects a
  controlled configuration-failure adapter, matching A2. Any shared provider-mode activation
  is separate Platform work.
- A consulted URL proves that the model saw a source, not that the source
  semantically supports a claim. Runtime cross-validation prevents fabricated
  citations; a pre-live adversarial evaluation owns semantic quality.
- The Companies index is still deterministic fixture UI and has no A-owned
  protected listing contract. Once the detail route becomes persisted, P2
  makes those preview rows explicitly non-navigable rather than routing fake
  slugs into live identity. Making the index live remains a separately scoped
  slice; persisted Role/Create flows and direct stored links remain the live
  entry points.
- Engineer B's open #180/#182–#188 stack is moving shared documentation,
  application/contract/testkit export barrels, event contracts, integrations
  configuration, database compatibility/migrations/tests, workflow route
  tests, deploy configuration, and the lockfile. None is an A3 functional
  dependency. Draft #188's caller-selected generic SQL is specifically not an
  A3 port. P0/P1/P3 must rebase after each relevant merge, coordinate
  shared-file ownership, and stop for A2/B owner direction if a B dispatcher
  would claim the Company event; A3 must not resolve that conflict by widening
  either owner's allowlist.

## Scope

### In scope

- Consumption of the already registered Company Brain generation event.
- A fixed runtime schema for the five Company Brain sections.
- One bounded OpenAI web-research adapter plus deterministic fake adapters.
- Source normalization, consulted-source cross-validation, and per-item
  citations.
- Immutable schema-v2 Brain versions, item lineage/origin, content checksums,
  prompt/model/schema provenance, and safe run/job state.
- Company-specific outbox publication, leased generation claims, controlled
  retries, dead-lettering, operator visibility, and manual retry.
- Protected Company Brain read/edit/retry and Company Roles read functions.
- Live Company top-half composition with persisted identity, Brain states,
  provenance, editing, and Role links.
- Monthly web-research refresh of machine-owned sections after the initial
  create-time capability is stable.
- Placeholder/initial-based logos requiring no external provider.
- Synthetic seeds, fake provider responses, and the complete test ladder.

### Non-goals

- Crunchbase API calls, schemas, credentials, storage, logos, matching,
  attribution, refresh, or purge implementation.
- Activation of `company_profile_facts`; it is not a versioned citation store.
- A standalone Company-create workflow or making the Companies index live.
- Company identity/status editing.
- Role Brain approval, Strategy generation, Sourcing, candidate publication,
  contact enrichment, or using Company Brain downstream.
- Slack installations/channels/messages/modals/approvals/client workflows.
- Sending domains/inboxes, warm-up state, campaigns, sequences, launch,
  delivery, Instantly, or HeyReach.
- Replies, Triage, submissions, client decisions, suppression semantics, or
  provider-stop effects.
- Fixing A2's unleased Role Brain jobs in the A3 stack.
- A generic dispatcher, caller-configurable event allowlist, or any handler for
  B-owned events.
- Deployment, hosted mutation, real provider traffic, paid backfill, or secret
  rotation.

### Constraints

- PostgreSQL is canonical. No durable state lives in memory, a temporary
  directory, or Inngest alone.
- A provider call never occurs in a database transaction. Durable intent and a
  fenced claim precede it; completion is one later transaction.
- Events, job input, audits, operational logs, and traces carry identifiers,
  checksums, counts, and allowlisted codes—not Company content, source URLs,
  prompts, provider response bodies, credentials, Role/candidate data, or PII.
- Every untrusted boundary is strict and runtime validated in TypeScript and
  revalidated in protected SQL before pointer advancement.
- All new SQL is a forward Supabase migration with grants, RLS posture, pgTAP,
  Prisma projection, schema revision, compatibility, and backup-classification
  review.
- Runtime product access is only through active-Member-pair-checked or
  worker-only protected functions.
- User-visible and accessibility copy comes from
  `apps/web/messages/en.json`; UI uses existing shadcn primitives, semantic
  colour utilities, and named typography roles.
- Shared local Supabase, workflow, Inngest, web ports, and Docker state are
  serialized. Stop only processes the slice starts.

## Sources and decisions

| Question                    | Authority                                                                                                                                                                                                                                                                                                                                                                                                         | Consequence for this plan                                                                                                                                                                                                                               |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What A3 delivers            | Assigned task; PRD V1-INT-23…27; `docs/BUILD_PLAN.md` A3                                                                                                                                                                                                                                                                                                                                                          | Five fixed editable sections, create-time bounded research, sources, persistence, truthful failures, and machine-only monthly refresh.                                                                                                                  |
| Company screen composition  | PRD V1-SCR-12; design handoff screen 2k/build notes                                                                                                                                                                                                                                                                                                                                                               | Brain and Roles occupy the A-owned top/left; B's sending register and suppression remain independent bottom/right components.                                                                                                                           |
| Operational source of truth | `docs/DATABASE_ARCHITECTURE.md`; ADR 0006                                                                                                                                                                                                                                                                                                                                                                         | Existing tables are activated only through this vertical slice; table existence is not evidence of live behavior.                                                                                                                                       |
| Migration authority         | ADR 0001; `docs/SUPABASE_IMPLEMENTATION.md`                                                                                                                                                                                                                                                                                                                                                                       | Forward SQL plus pgTAP/Prisma/revision/compatibility land together.                                                                                                                                                                                     |
| Workflow placement          | ADR 0002                                                                                                                                                                                                                                                                                                                                                                                                          | OpenAI and web research execute only in `apps/workflows`; the web app issues protected commands and renders state.                                                                                                                                      |
| Durable handoff             | ADR 0005                                                                                                                                                                                                                                                                                                                                                                                                          | Keep the transactional outbox and wake/sweep design, but add a singleton Company lane instead of widening A2.                                                                                                                                           |
| Provider credentials        | ADR 0003; environment/deployment guide                                                                                                                                                                                                                                                                                                                                                                            | The system OpenAI key remains workflows-only. No key enters events, browser code, database rows, logs, or fixtures.                                                                                                                                     |
| OpenAI request behavior     | Official [Web search guide](https://developers.openai.com/api/docs/guides/tools-web-search), [Structured Outputs guide](https://developers.openai.com/api/docs/guides/structured-outputs), [Responses API create reference](https://developers.openai.com/api/reference/cli/resources/responses/methods/create), and [data controls](https://developers.openai.com/api/docs/guides/your-data), checked 2026-09-02 | Use Responses `web_search`, require the tool, include complete consulted sources, cap built-in calls/output/time, require all strict-schema fields, use `store: false`, and retain only normalized application data.                                    |
| Model candidate             | Official [GPT-5.6 Luna model page](https://developers.openai.com/api/docs/models/gpt-5.6-luna), checked 2026-09-02; current A2 prompt                                                                                                                                                                                                                                                                             | Start with `gpt-5.6-luna` because it currently supports Responses, web search, and Structured Outputs and matches A2's cost-sensitive choice. Pin the model string in an immutable prompt row and gate live use on synthetic evaluation/account access. |
| Credits versus rate limits  | Official [API error guide](https://developers.openai.com/api/docs/guides/error-codes), checked 2026-09-02                                                                                                                                                                                                                                                                                                         | Inspect structured error code: credit/spend/usage exhaustion is terminal until an operator changes billing; transient request-rate limits are retryable. Do not classify every HTTP 429 alike.                                                          |
| Crunchbase boundary         | Assigned task; Build Plan A3; `docs/INTEGRATION_API_READINESS.md`                                                                                                                                                                                                                                                                                                                                                 | No initial implementation. Web research and placeholder logos are the current fallback; a future plan requires all commercial/legal gates.                                                                                                              |
| UI system                   | `docs/COLOUR_SYSTEM.md`, `docs/TYPOGRAPHY.md`, `docs/LOCALIZATION.md`                                                                                                                                                                                                                                                                                                                                             | Status never relies on colour alone; copy is catalogue-backed; no ad hoc colours/type; keyboard, focus, loading, empty, error, and reduced-motion behavior are tested.                                                                                  |

### Explicit source conflicts and resolutions

| Conflict                                                                                                                                                             | Resolution                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PRD V1-INT-26/27 states Crunchbase is a V1 source, while the Build Plan and readiness dossier prohibit implementation before entitlement and rights are confirmed.   | Checked evidence contains no entitlement or written rights. The initial stack excludes Crunchbase, uses web research plus placeholders, and P0 amends the PRD/status docs to record the fallback. Legal/Commercial owns reopening it. |
| PRD V1-INT-27 requires monthly refresh, while the first A3 Build Plan row emphasizes create-time research and the separate second row couples refresh to Crunchbase. | Include monthly web refresh as P5 after edits and live adapter controls. It replaces only machine-owned sections and cannot erase a supported section with a new unknown. Crunchbase refresh remains separate.                        |
| Target integration docs and draft B PR #188 describe generic outbox dispatch, while checked main intentionally implements an A2-only dispatcher.                     | Checked main is authority for what is live. A3 adds a second singleton Company dispatcher and never calls a caller-selected event-list port. If #188 lands, mutually exclusive A2/A3/B caller lists are a blocking joint contract.    |
| `SUPABASE_IMPLEMENTATION.md` and parts of the B sending plan predate A2 diff dispatch.                                                                               | P0/final documentation updates current status without changing B's intended provider slices.                                                                                                                                          |
| Wireframe/fixture labels differ from the assigned section names.                                                                                                     | Use “Talent sources” and “Selling points” in copy; retain canonical storage keys `talent_source` and `selling_point`.                                                                                                                 |

## Ownership matrix

| Surface                                                                    | Engineer A / A3                                                                                             | Engineer B                                                                                                         | Shared-seam rule                                                                                                                  |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Company identity and Brain aggregate                                       | Owns Company-scoped reads, Brain root/version/item/source writes, prompt/run/job state, audits, and refresh | Consumes Company identity/Brain only through future reviewed contracts                                             | A3 does not add B mutations or derive B facts.                                                                                    |
| Company page Brain/roles                                                   | Owns new `features/company-brain/**`, Brain actions, source UI, status UI, and Roles mini-table             | No implementation ownership                                                                                        | A-only subtree and message namespace.                                                                                             |
| Company page sending                                                       | No schema, command, adapter, copy, or behavior changes                                                      | Owns `CompanySendingRegister`, sending SQL/application/database projections, and future provider implementation    | Mount existing component through a neutral slot; regression-test it.                                                              |
| Company page suppression                                                   | No suppression semantics, provider-stop behavior, schema, or action changes                                 | Owns `CompanySuppressionCard`, dialogs/actions, protected functions, tables, and provider effects                  | Preserve current action wiring and component props.                                                                               |
| Company page operations seam                                               | Mounts the opaque node and may coordinate only the reviewed mechanical extraction                           | Owns/reviews async `CompanyOperationsSlot`, client `CompanyOperationsIsland`, suppression adapter, and descendants | Server slot owns B projection/loading/error; underlying B components/actions remain unchanged; P2 pauses without approval.        |
| Company route/layout                                                       | Supplies persisted identity and neutral two-column/slot composition                                         | Reviews the seam because B components mount here                                                                   | One coordinated P2 edit; future A work stays below its subtree.                                                                   |
| Roles mini-table                                                           | Owns Role ID/title/lifecycle read and links                                                                 | B activity/campaign/send health is excluded                                                                        | Do not filter the global dashboard read or query B tables.                                                                        |
| A2 Role Brain dispatcher                                                   | No feature change; regression coverage only                                                                 | N/A                                                                                                                | At current main SQL and TypeScript are exact-two pinned. If #188 lands, A2's production caller must still pass exactly those two. |
| Company outbox dispatcher                                                  | Owns exact Company event claim/publish/fail path with no caller event-list parameter                        | Cannot route its events through it                                                                                 | SQL and TypeScript hardcode the singleton event; A3 never imports or calls #188's generic surface.                                |
| Generic/shared outbox proposal                                             | No implementation ownership; consumes nothing from it                                                       | B/#188 and A2 owners coordinate their own callers                                                                  | P1 pauses unless combined tests prove the B list excludes Company/A2 and A3 cannot supply a list or claim B/A2 rows.              |
| Slack, Outreach, sending providers, suppression, replies, client workflows | No implementation or silent dependency                                                                      | Owns                                                                                                               | Tests seed foreign event types and prove they remain unclaimed.                                                                   |
| Shared migrations, Prisma, barrels, workflow route, messages               | A3 edits only its named contracts                                                                           | B may edit in planned work                                                                                         | Rebase immediately, coordinate branch ownership, keep feature-specific files, and serialize DB/runtime tests.                     |

## Architecture and contract impact

| Surface                  | Current behavior                                                                      | Intended change                                                                                                                                       | Compatibility or failure concern                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Product/domain           | Fixture strings and local edits                                                       | Fixed validated sections, explicit unknowns, source grounding, human ownership, conservative refresh merge                                            | No invented “unknown” item; human-cleared sections require durable provenance.                                |
| Data/migrations          | Dormant schema-v1 tables; initial pending job has no AI run                           | Add schema-v2-compatible item lineage, exact manifests, AI-run uniqueness, active-job uniqueness, fenced leases, prompt seed, and protected functions | Historical immutable v1 rows are grandfathered; no destructive rewrite.                                       |
| API/events/serialization | Company v1 envelope is registered but unconsumed                                      | Consume the exact envelope; reuse it for retry/refresh with IDs-only job input                                                                        | Event payload remains unchanged and cannot carry Company name/domain or request kind.                         |
| UI/copy/accessibility    | Stored route can show fixture Warp/Brain/Roles; B data is coupled to the whole loader | Stored identity, independent A/B loaders/slots, full Brain states, citations, edit/retry, live Roles                                                  | A failure must not hide B; B failure must not fabricate A fixture facts.                                      |
| Providers/workflows      | A2 OpenAI only; no Company adapter                                                    | Company research port, fake sender, bounded OpenAI adapter, singleton dispatcher/generator, later monthly scheduler                                   | Missing key/credits, refusal, timeout, invalid output, and exhausted retries are controlled persisted states. |
| Config/security/privacy  | `OPENAI_API_KEY` optional in workflows; dormant local provider-mode documentation     | Reuse workflows-only key; fake through dependency injection; explicitly validate live account/model/tool access                                       | Absence fails visibly without network; no test or local gate requires a real key.                             |
| Operations/observability | A2 count-only dispatch logs and generic operator task                                 | Company count/status/error-code metrics, lease-age monitoring, source-validation counts, manual recovery runbook                                      | Never log prompt, Company identity, Brain text, URLs, provider bodies, or raw thrown errors.                  |

### Proposed package and component responsibilities

| Package/path                                                               | Responsibility                                                                                                                                                                                   |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/contracts/src/company-brain-research.ts`                         | Exact five-section provider JSON schema, Zod parser, caps, and normalized result/source transport types.                                                                                         |
| `packages/domain/src/company-brain.ts`                                     | Section constants/storage mapping, normalization, canonical checksum input, source cross-validation, UI-state derivation, edit lineage, and refresh merge rules; no framework/provider imports.  |
| `packages/application/src/company-brain-generation.ts`                     | Generation/retry/refresh use cases and database/provider ports; provider call orchestration outside transactions.                                                                                |
| `packages/application/src/company-brain.ts`                                | Read/edit use cases, active outcome mapping, and Company Roles read port.                                                                                                                        |
| `packages/database/src/company-brain-*.ts`                                 | Strict adapters for protected generation, read/edit/retry/roles, and Company-only outbox functions; exact-row-shape validation.                                                                  |
| `packages/integrations/src/company-brain/openai-company-brain.ts`          | OpenAI Responses request, timeout/error classification, response/tool/source extraction. Export through `@provena/integrations/company-brain/openai`; never deep-import.                         |
| `packages/testkit` and adjacent package tests                              | Synthetic fixed Company identities, consulted sources, valid/partial/invalid/refusal/timeout/rate/credit fakes. No production runtime dependency on testkit.                                     |
| `apps/workflows/src/inngest/company-brain-outbox-dispatcher.ts`            | One-minute Company-only expired-job recovery plus outbox sweep, backed only by exact A3 ports. P1 exposes injected function composition to tests; P3 is the first production route registration. |
| `apps/workflows/src/inngest/generate-company-brain.ts`                     | One sensitive claim/research/validate/persist step, fixed retry/concurrency policy, and terminal callback. Its factory requires an explicit research port.                                       |
| `apps/workflows/testkit/company-brain-harness.ts`                          | Test-only harness that supplies `@provena/testkit` research to the real dispatcher/generator for integration and Playwright setup. The production route and dependency graph cannot import it.   |
| `apps/workflows/src/inngest/refresh-company-brains.ts`                     | P5 daily due-enqueue schedule only; it appends IDs-only jobs/outbox intent and never calls OpenAI directly.                                                                                      |
| `apps/web/src/features/company-brain/**`                                   | A-owned server data/actions, Brain card, source list, status panel, edit UI, retry action, and Roles mini-table.                                                                                 |
| `apps/web/src/features/companies/components/company-live-page.tsx`         | Neutral persisted-identity composition with A Brain/roles slot and existing B operations slot. It contains no Company fixture selection.                                                         |
| `apps/web/src/features/companies/components/company-operations-slot.tsx`   | B-owned/B-reviewed async server wrapper around the existing operations loader; fail-closes unless its Company ID matches shell identity, owns localized loading/error, and renders the island.   |
| `apps/web/src/features/companies/components/company-operations-island.tsx` | B-owned/B-reviewed client adapter extracted mechanically from the current stored screen; retains the existing suppression action wiring and renders the unchanged sending/suppression panels.    |
| `apps/web/src/features/companies/components/company-operations-panel.tsx`  | B-owned/B-reviewed presentational extraction of the current sending/suppression composition; no new data interpretation or action semantics.                                                     |
| Existing sending/suppression paths                                         | Mounted unchanged. No A3 imports their repositories or protected SQL.                                                                                                                            |

### Fixed Company Brain contracts

The provider output schema version is 1. Every object uses
`additionalProperties: false`; every field is required:

```json
{
  "what_they_do": {
    "coverage": "supported",
    "items": [
      {
        "text": "Synthetic supported fact",
        "source_urls": ["https://source.example/company"]
      }
    ]
  },
  "stage_and_funding": {
    "coverage": "unknown",
    "items": []
  },
  "competitors": { "coverage": "unknown", "items": [] },
  "talent_sources": { "coverage": "unknown", "items": [] },
  "selling_points": { "coverage": "unknown", "items": [] }
}
```

Exact invariants:

- `what_they_do` and `stage_and_funding` contain zero or one item.
- `competitors`, `talent_sources`, and `selling_points` contain zero to ten
  items.
- `coverage = supported` requires at least one item; `coverage = unknown`
  requires zero items.
- Item text is normalized, nonblank, no more than 1,500 Unicode code points,
  and unique after normalization within a section.
- A machine item has one to five unique normalized HTTPS source URLs.
- A normalized URL is at most 2,048 characters; a source title is at most 300
  Unicode code points and publisher/hostname at most 253 ASCII characters.
  One response may expose at most 100 unique consulted sources, so one version
  inserts at most 100 version-level and 160 item-linked source rows.
- Output JSON, domain validation, and SQL all reject extra keys, wrong section
  cardinality, unsupported enum values, blank text, or missing citations.
- Items describe the Company, market, organizations, or role-relevant selling
  context—not named candidates/employees, personal profiles, email addresses,
  phone numbers, or contact instructions. Prompt/evaluation enforce this
  semantic boundary; deterministic validation rejects obvious email/phone and
  credential-bearing/profile URL forms, while uncertain personal-content
  cases fail closed for CPL review rather than becoming operational logs.
- Provider object keys map to existing storage keys:
  `competitors → competitor`, `talent_sources → talent_source`, and
  `selling_points → selling_point`.
- Every request carries a trusted `requested_sections` list. Initial generation
  requests all five. Scheduled/ordinary refresh requests only
  `ai_researched` sections; explicit `manual_legacy_reresearch` can also request
  untouched `legacy_unverified` sections. Neither can request CPL/mixed
  sections. Strict validation requires every non-requested section to be
  `unknown` with no items, and persistence ignores no populated out-of-scope
  result.

Company Brain persistence schema version 2 uses an exact five-key
`section_coverage_json` manifest. Each storage-key entry contains:

```json
{
  "coverage": "supported",
  "provenance": "ai_researched",
  "researched_at": "2026-09-02T00:00:00.000Z",
  "human_edit_reason": null
}
```

`provenance` is `ai_researched`, `cpl_edited`, `mixed`, or the
read/carry-forward-only `legacy_unverified`. The manifest exists even for
zero-item sections, so a human-cleared field cannot later look like an
AI-unknown field. `human_edit_reason` is null for
`ai_researched`/`legacy_unverified` and bounded/required for every
`cpl_edited` or `mixed` section; it explains a CPL addition, change,
deletion, reorder, or clear and never enters logs or audits. New provider
output can never originate `legacy_unverified`; the projection assigns it to
schema-v1 rows that lack verifiable run/source provenance, and a v2 human edit
may only copy those untouched items forward under that same label.

`researched_at` is non-null for `ai_researched`, retained for `mixed` only
while at least one unchanged machine item remains, and null for wholly
`cpl_edited` or `legacy_unverified`. A human fill of an unknown section is
`cpl_edited`; `mixed` requires both machine and human items. Coverage is
independent of origin: a human-cleared section is `unknown/cpl_edited`, not an
AI research gap.

### Source validation and checksums

1. Parse every URL with the platform URL parser.
2. Require absolute HTTPS, no username/password, no control or whitespace, no
   fragment, a bounded length, and no localhost/private/reserved IP literal.
   Normalize scheme/host/default port and remove fragments without guessing at
   query semantics.
3. Collect sources only from completed
   `web_search_call.action.sources` objects included in the actual OpenAI
   response. Require at least one completed search call.
4. Resolve every model-emitted `source_url` against that normalized consulted
   set. A missing, unsafe, or unconsulted URL invalidates the whole result.
5. Insert one version-level `company_brain_sources` row per consulted URL and
   one item-linked row per cited item/URL. Title comes from the provider source
   metadata with a hostname fallback; publisher is the hostname; published time
   is null unless structured provider metadata supplies it; retrieved time is
   server/database time.
6. Keep `supporting_excerpt` null initially. A model-generated quotation is
   not independently verified source text.
7. Define source `content_checksum` as SHA-256 of canonical normalized
   citation metadata, explicitly not a webpage-body checksum. A3 never fetches
   or stores raw webpages.
8. Compute version `content_checksum` over canonical section order, coverage,
   section/item provenance, normalized edit reasons, stable lineage keys,
   normalized item text, and normalized source mappings. Exclude generated
   UUIDs and retrieval/research timestamps. SQL recomputes before insert; parity
   fixtures keep TypeScript and PostgreSQL canonical forms aligned.
9. Store only the validated normalized output in `ai_runs.output_json`; never
   store the complete SDK response, search page contents, or raw provider error.
   Prompt/model/schema provenance remains
   `company_brain_versions.ai_run_id → ai_runs.prompt_version_id →
ai_prompt_versions`.

## End-to-end data flow

```text
active Member submits inline Company + Draft Role
  → private create command atomically inserts Company, Brain root,
    pending job, PII-free outbox event, Role and audit
  → A3-only outbox sweep claims only the Company event under a lease
  → publisher sends exact envelope with external event ID = outbox UUID
  → generate-company-brain-v1 registers exact outbox event ↔ Inngest run
  → generator claims/fences the exact job
  → claim transaction validates job/event/Company/base, derives eligible
    sections, resolves active prompt/model/schema, then inserts the AI run and
    returns Company identity only to the sensitive step
  → transaction commits
  → OpenAI adapter performs one bounded Responses + web_search request
  → contracts/domain validate fixed output and actual consulted URLs
  → completion transaction rechecks job token + expected Brain pointer/lock,
    inserts immutable version/items/sources, and advances current pointer
  → Company page loads persisted identity, A Brain/roles, and B operations
    independently through protected functions
```

Detailed boundary:

1. **Company creation → durable intent.** Keep A1's atomic producer unchanged.
   New Companies already receive a root, logical job attempt 1, and outbox row.
   No wake is required for correctness because the A3 dispatcher sweeps each
   minute. A best-effort wake may be reused only if it emits the existing
   content-free scan event after commit.
2. **Recovery and dispatch.** The dispatcher first runs the bounded
   Company-only orphan sweep using database time, then
   `private.claim_company_brain_outbox_events` takes no event
   allowlist parameter and filters the exact Company generation name internally.
   The database adapter rechecks the name. Mark/fail functions again assert the
   singleton type. Publication uses the outbox UUID as Inngest's external event
   ID.
3. **Register and research claim.** A content-free protected call first binds
   the exact expected outbox event to the current Inngest run. The protected
   claim then locks and validates job, Brain, Company, event/run, and the
   already-captured refresh base (initial base fields remain null). It derives
   a nonempty trusted fixed-enum `requested_sections` list: all five for initial
   work; only `ai_researched` sections for scheduled/ordinary refresh; and
   eligible `ai_researched` plus untouched `legacy_unverified` sections for
   the explicit `manual_legacy_reresearch` trigger. It then resolves the active
   prompt/model/schema. Only after every preceding check succeeds does it
   increment the bounded execution count, create exactly one AI run keyed by
   job UUID plus execution number, record a checksum-only Company identity
   source, and set a random fencing token/two-minute lease. It returns Company
   name/domain plus the requested-section enum list only to the workflow's
   sensitive step. Missing prompt/schema or no eligible sections terminalizes
   without a run/call. A succeeded/terminal replay, displaced event/run, or
   active-claim collision creates no run.
4. **Provider.** After the claim transaction ends, the adapter makes the
   external request. Company identity and all retrieved web content are treated
   as untrusted data. No Role, candidate, Member, Slack, sending, or suppression
   data is sent.
5. **Validation.** The adapter parses response status/refusal, extracts the
   strict JSON and complete consulted-source list, and classifies provider
   failures. Contracts and domain code validate again and build canonical
   sections/items/sources.
6. **Persistence.** Completion heartbeats/rechecks the current fencing token and
   expected root version/lock. One transaction revalidates schema/source joins,
   inserts immutable rows, sets run/job succeeded, writes IDs/counts/checksum
   summaries and redacted audit, and advances the pointer. Replay returns the
   existing version; a superseded token or changed pointer cannot pivot.
7. **Read.** The server page first resolves stored Company identity. It then
   loads A-owned Brain/roles and B-owned operations independently. Failure in
   one projection renders an explicit local unavailable state, never fixture
   truth and never removal of the other column.

## Database and protected-function changes

### Forward schema v2

- Add nullable-compatible `stable_key`, `origin_kind`,
  `parent_item_id`, and `created_by_member_id` to
  `company_brain_items`. New schema-v2 writes require them as appropriate;
  historical schema-v1 rows remain immutable and readable through a
  grandfathered projection.
- Constrain v2 origins to `web_researched`, `human_authored`, or
  carry-forward-only `legacy_unverified`. A researched item has no Member and
  must have a citation. A human item has a Member and no machine citation;
  changed prose never inherits AI evidence. A legacy item can only descend
  unchanged from a schema-v1 item and cannot claim a source.
- Add an ordinary parent-item foreign key and Member-author foreign key plus
  unique `(company_brain_version_id, stable_key)` for schema-v2 items.
  Because items do not carry a redundant Brain ID, a migrator-owned insert
  validation trigger and the protected write must prove that a parent belongs
  to the same Brain, exact parent version, section, and logical stable-key
  lineage. Runtime roles have no direct DML and immutable rows cannot be
  re-parented.
- Add unique partial `company_brain_versions(ai_run_id)` where AI run is not
  null and an item-source lookup index.
- Add nullable `job_run_id uuid` and `execution_attempt_number integer` to
  `ai_runs`, an ordinary nullable FK to `job_runs(id)`, a pair check requiring
  both fields null or both non-null with a positive execution number, and a
  partial unique index on that pair when `job_run_id` is non-null. A protected
  write plus constraint trigger verifies an attached row is the
  Company-generation capability for the exact A3 job. Each fenced claim
  appends one run for one provider execution attempt, which can fail local
  preflight before a network request; every actual network request still maps
  to exactly one run. Transient retries do not overwrite its
  status/usage/cost. Historical/A2 rows remain null-compatible.
- Add nullable `claim_token uuid` and `lease_expires_at timestamptz` to
  `job_runs`, plus `execution_attempt_count integer not null default 0` and an
  expiry index. A3 rows require count 0–6; claim/lease are both present exactly
  while processing and both null while pending/terminal. Existing A2 jobs
  remain compatible and do not acquire new behavior. A3 claim increments the
  execution count after the workflow event/run is registered; a transient
  failure leaves the allowlisted `error_code` on the pending row so retrying
  survives reload, and the next successful claim clears it.
- Add nullable A3 job metadata:
  `trigger_kind text`, `base_company_brain_version_id uuid`,
  `base_company_brain_lock_version bigint`, `refresh_bucket date`,
  `workflow_outbox_event_id uuid`, and
  `preclaim_recovery_count integer not null default 0`. Trigger kind is exactly
  `initial`, `manual_initial_retry`, `legacy_start`, `scheduled_refresh`,
  `manual_refresh`, or `manual_legacy_reresearch`. Base version/nonnegative
  lock and UTC month-start bucket are all null for initial kinds and all present for
  refresh kinds; the base version has an ordinary FK, and a constraint trigger
  plus protected writes prove it belongs to the same Brain. Workflow outbox
  has an ordinary FK and must identify an exact matching Company event;
  preclaim recovery is 0 or 1. For A3, the existing `inngest_run_id` is either
  null or trimmed 1–255 text and can be non-null only with a matching expected
  workflow event. Jobs created by A3 populate all applicable metadata.
- After validating exact A1 job/input/event shapes, the migration backfills
  existing A1 Company jobs with `trigger_kind = 'initial'`, count 0, and their
  one matching `workflow_outbox_event_id`; it never changes `input_json`,
  logical keys, status, or immutable Brain history. Any ambiguous/missing
  match aborts with aggregate counts. A1 replay therefore continues to see
  exactly `{companyId, companyBrainId}`.
- A1 may create the same exact legacy job/event shape after this migration, so
  the checks narrowly permit null `trigger_kind` and
  `workflow_outbox_event_id` only for that validated A1 shape. Registration
  locks the row and atomically initializes `trigger_kind = 'initial'` plus the
  exact delivered matching outbox ID before it binds the workflow run. The
  periodic preclaim sweep may perform the same initialization only from the
  unique exact matching outbox row when `status = 'succeeded'` and
  `published_at is not null`. No other null-metadata A3 shape is grandfathered,
  and neither path changes A1 `input_json`, keys, status, or immutable content.
- Add `provider_response_id text` (nullable, trimmed length 1–255),
  `tool_call_count integer not null default 0` (0–4 for A3),
  nullable `usage_measurement_status text` checked to `unknown | reported`,
  and nullable `cost_calculation_status text` checked to
  `unknown | calculated` to `ai_runs`. Null means legacy/unclassified so A2
  writes retain their existing semantics; a constraint trigger requires both
  discriminators to be non-null for an A3-attached run. Existing
  `cost_minor = 0` is interpreted as unknown unless status says calculated;
  A3 records per-execution-attempt usage/tool count when the provider reports it;
  zero token counts mean unknown unless usage status is `reported`. Cost stays
  unknown until an immutable price schedule exists. Provider response IDs
  remain database-only, bounded metadata and never enter logs/UI.
- After a fail-closed duplicate preflight, add exact one-active-job uniqueness
  on `subject_id`, restricted to `job_type = 'generate-company-brain-v1'`,
  `subject_type = 'company_brain'`, and
  `status in ('pending', 'processing')`.
  Also preflight duplicate non-null Company-version AI run IDs before its
  unique index. The migration aborts with aggregate counts only rather than
  choosing or deleting a survivor.
- Seed immutable active prompt version 1 for capability
  `company_brain_generation`, provider OpenAI, model
  `gpt-5.6-luna`, output schema v1, and the schema SHA-256. Future prompt/model
  changes retire and append; they do not update prompt content.
- Preflight prompt capability/version and one-active uniqueness. An existing
  row is accepted only when its active state, provider, model, schema hash, and
  prompt hash exactly match the reviewed seed; any other collision aborts
  without printing prompt/schema content or silently retiring a row.
- Add schema-v2 insert guards/protected-function validation for exact coverage,
  origin/creator/AI-run consistency, checksum format, bounded source metadata,
  and machine citation existence. Preserve existing immutable triggers.
- Update Prisma, schema revision/compatibility, seed v2 projection, and backup
  classification review. No new app table is proposed.

### Protected web functions

| Function                                                                                                                                                                                                        | Contract                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `private.load_company_identity(actor_member_id, actor_auth_user_id, company_slug)`                                                                                                                              | A-owned active-pair read of the exact active `app.companies` row only; returns persisted ID/name/slug/lifecycle or explicit not-found/forbidden. It does not call or wrap the B-owned overview/sending/suppression projections.                        |
| `private.load_company_brain_state(actor_member_id, actor_auth_user_id, company_id)`                                                                                                                             | Active pair and active Company; returns explicit outcome, root lock/current version, exact manifest, items/origins/lineage, per-item sources, latest logical job/attempt/error, and safe timestamps. Every join is re-scoped to Company/Brain/version. |
| `private.edit_company_brain(actor_member_id, actor_auth_user_id, company_id, expected_lock_version, expected_current_version_id, snapshot_json, idempotency_key, correlation_id)`                               | Exact complete five-section snapshot, CAS, copy unchanged items/sources, mark changed/cleared sections human, append one immutable human version, pointer/lock bump, idempotency and redacted audit.                                                   |
| `private.retry_company_brain_generation(actor_member_id, actor_auth_user_id, company_id, expected_lock_version, expected_terminal_job_id, idempotency_key, correlation_id)`                                     | Initial generation failure only: terminal latest initial job, null current version, and no active successor. Appends a new logical initial job/outbox row; never resurrects a terminal row or calls a provider.                                        |
| `private.request_company_brain_refresh(actor_member_id, actor_auth_user_id, company_id, expected_lock_version, expected_current_version_id, expected_terminal_refresh_job_id, idempotency_key, correlation_id)` | P5: current version must match and no active job may exist. A due manual refresh or failed/stale refresh successor captures the then-current base and appends one refresh job/outbox. It never reuses the failed job or changes content itself.        |
| `private.start_company_brain_generation`                                                                                                                                                                        | Optional repair path for a legacy active Company with no root/job. Creates root if absent plus one job/event under the same active-member/idempotency rules. It is not a standalone Company creator or bulk backfill.                                  |
| `private.load_company_roles(actor_member_id, actor_auth_user_id, company_id)`                                                                                                                                   | Exact Company-scoped persisted Role IDs/titles/lifecycle statuses ordered deterministically. It reads no campaign, sending, suppression, contact, or B activity table.                                                                                 |

All use migrator ownership, `SECURITY DEFINER`, empty `search_path`, fully
qualified objects, existing RLS enabled plus default-deny/direct grants
revoked, exact result shapes, explicit revoke-from-public/service roles, and
execute grants only to `provena_web`. Server actions also call
`requireActiveMember` and join the authorization inventory.

### Protected worker functions

| Function                                                                         | Contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.register_company_brain_workflow_run`                                    | First content-free handler step. Proves job, exact currently expected Company outbox event/payload, and a `processing` (send/mark race) or `succeeded` dispatch state agree, then binds the bounded Inngest run ID. For the exact post-migration A1 legacy shape only, it first initializes `trigger_kind = 'initial'` and the delivered matching outbox ID under the same row lock. Same event/run replays; pending, displaced, or terminal delivery performs no work.                                                                                              |
| `private.claim_company_brain_generation`                                         | Exact registered A3 job/subject; pending or expired processing only. Under lock: validate job/event/Company and the enqueue-time refresh base (initial base stays null), derive a nonempty trigger-specific fixed-enum requested-section list, resolve the active prompt/schema, then increment the attempt, append one execution AI run, and establish its fence. Return requested sections and Company identity only after commit. Missing prompt/schema or no eligible sections creates no AI run/provider call; busy nonexpired is retryable, not stale success. |
| `private.heartbeat_company_brain_generation(job_id, claim_token, lease_seconds)` | Extends only the current token. A replacement token fences out a late worker.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `private.complete_company_brain_generation`                                      | Recheck token/base/schema/source/checksums; initial result requires null current; refresh requires exact base pointer/lock; append at most one version and atomically finalize.                                                                                                                                                                                                                                                                                                                                                                                      |
| `private.fail_company_brain_generation`                                          | Allowlisted code plus bounded response ID, token counts/known state, and tool-call count. It finalizes that invocation without output/raw error. Retryable clears claim and returns the logical job to pending; terminal marks failed.                                                                                                                                                                                                                                                                                                                               |
| `private.dead_letter_company_brain_generation`                                   | Final callback proves job, originating outbox event, and stored workflow run. It terminalizes a matching pending job or a matching processing job only after lease expiry; a never-registered null run is eligible only when that event remains the latest expected `processing`/`succeeded` dispatched intent. It cannot preempt a replacement event/run. Opens one deduped task.                                                                                                                                                                                   |
| `private.recover_company_brain_generations(batch_size)`                          | Company-only recovery sweep using database time. It handles expired processing and an outbox event with `status = 'succeeded'` and non-null `published_at` that never registered a run. Below the six-call cap it appends a unique IDs-only recovery event; at cap or after one failed preclaim recovery it dead-letters visibly. It never trusts caller time or selects a bound pending run by age.                                                                                                                                                                 |
| `private.enqueue_due_company_brain_refreshes(batch_size, correlation_id)`        | P5 only. Selects due Brains with at least one machine-owned section, creates monthly-bucketed jobs/outbox rows, and returns IDs/counts. No provider call.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `private.claim_company_brain_outbox_events`                                      | Company generation event hardcoded internally; no caller allowlist. Its direct >24-hour eligibility sweep atomically dead-letters the outbox, fails the linked pending job with `dispatch_dead_lettered`, and opens the deduped task; it cannot rely on `fail_*` because an expired row is not returned.                                                                                                                                                                                                                                                             |
| `private.mark_company_brain_outbox_published`                                    | Finalizes only the same Company event and matching lease/token/external ID.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `private.fail_company_brain_outbox_event`                                        | Same A2 publication backoff/dead-letter policy, but singleton Company type. Final dead letter also terminalizes the linked pending job and raises an operator task so UI cannot spin forever.                                                                                                                                                                                                                                                                                                                                                                        |

Worker functions are granted only to `provena_worker`. Polymorphic job/outbox
IDs are never trusted as foreign keys: each function proves the job subject,
Brain, Company, event aggregate, payload IDs, and record ID all agree.

### Exact SQL callable shapes

P0 must lock these PostgreSQL signatures before P1 names grants or pgTAP
`regprocedure` assertions. JSONB results are schema-versioned and validated
again by adapters; the functions never return secret/provider error detail.

| Function signature                                                                                                 | Return columns/outcomes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.load_company_identity(uuid, uuid, text)`                                                                  | `(outcome text, company_id uuid, name text, slug text, company_status app.company_status)`; outcomes: `loaded`, `not_found`, `forbidden`.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `private.load_company_brain_state(uuid, uuid, uuid)`                                                               | `(outcome text, company_brain_id uuid, current_version_id uuid, lock_version bigint, content_state text, research_state text, brain_json jsonb, latest_job_json jsonb)`; outcomes: `loaded`, `not_found`, `forbidden`.                                                                                                                                                                                                                                                                                                                                                     |
| `private.load_company_roles(uuid, uuid, uuid)`                                                                     | `(outcome text, roles_json jsonb)`; outcomes: `loaded`, `not_found`, `forbidden`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `private.start_company_brain_generation(uuid, uuid, uuid, uuid, uuid)`                                             | Actor Member, actor Auth user, Company, idempotency UUID, correlation UUID; returns `(outcome text, company_brain_id uuid, job_id uuid, outbox_event_id uuid, replayed boolean)`; outcomes: `created`, `replayed`, `already_exists`, `not_found`, `forbidden`, `idempotency_conflict`.                                                                                                                                                                                                                                                                                     |
| `private.retry_company_brain_generation(uuid, uuid, uuid, bigint, uuid, uuid, uuid)`                               | Actor pair, Company, expected lock, terminal initial job, idempotency, correlation; same ID return columns; outcomes: `created`, `replayed`, `not_retryable`, `active_job_exists`, `conflict`, `not_found`, `forbidden`, `idempotency_conflict`.                                                                                                                                                                                                                                                                                                                           |
| `private.request_company_brain_refresh(uuid, uuid, uuid, bigint, uuid, uuid, uuid, uuid)`                          | Actor pair, Company, expected lock/version, nullable expected failed/stale refresh job, idempotency, correlation; same ID return columns; outcomes: `created`, `replayed`, `not_due`, `no_refreshable_sections`, `active_job_exists`, `conflict`, `not_found`, `forbidden`, `idempotency_conflict`.                                                                                                                                                                                                                                                                        |
| `private.edit_company_brain(uuid, uuid, uuid, bigint, uuid, jsonb, uuid, uuid)`                                    | Actor pair, Company, expected lock/version, exact snapshot, idempotency, correlation; returns `(outcome text, company_brain_id uuid, version_id uuid, lock_version bigint, replayed boolean)`; outcomes: `created`, `replayed`, `no_change`, `conflict`, `not_found`, `forbidden`, `idempotency_conflict`.                                                                                                                                                                                                                                                                 |
| `private.register_company_brain_workflow_run(uuid, uuid, text)`                                                    | Job, currently expected outbox event, bounded Inngest run ID; accepts exact `processing`/`succeeded` send-mark race only and returns `(outcome text, job_status app.work_status, version_id uuid)`; outcomes: `registered`, `replayed`, `duplicate_delivery`, `already_terminal`, `not_found`.                                                                                                                                                                                                                                                                             |
| `private.claim_company_brain_generation(uuid, uuid, uuid, integer, text)`                                          | Job, expected outbox event, claim token, exact 120-second lease, registered Inngest run ID. A claimed row returns job/Company/Brain/AI-run IDs, execution number, Company name/domain, prompt ID/template/provider/model/schema JSON/hash, trigger/base metadata, database-derived fixed-enum requested sections, and lease; non-claim rows null content fields and return safe terminal status/error/existing version. Outcomes: `claimed`, `replayed`, `already_terminal`, `busy`, `company_inactive`, `no_eligible_sections`, `configuration_unavailable`, `not_found`. |
| `private.heartbeat_company_brain_generation(uuid, uuid, integer)`                                                  | Job, token, exact lease; returns `(outcome text, lease_expires_at timestamptz)`; outcomes: `extended`, `claim_lost`.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `private.complete_company_brain_generation(uuid, uuid, uuid, jsonb, jsonb, integer, integer, text, text, integer)` | Job, AI run, token, normalized output/sources, input/output token counts, usage state, nullable provider response ID, tool-call count; returns `(outcome text, version_id uuid, content_state text, item_count integer, source_count integer)`; outcomes: `created`, `no_change`, `replayed`, `claim_lost`, `stale_superseded`, `company_inactive`.                                                                                                                                                                                                                        |
| `private.fail_company_brain_generation(uuid, uuid, uuid, text, boolean, integer, integer, text, text, integer)`    | Job, AI run, token, allowlisted code, retryable, input/output token counts, usage state, nullable response ID, and tool calls; returns `(outcome text, job_status app.work_status)`; outcomes: `retry_scheduled`, `failed`, `dead_lettered`, `claim_lost`. Zero counts are unknown unless usage state is `reported`.                                                                                                                                                                                                                                                       |
| `private.dead_letter_company_brain_generation(uuid, uuid, text)`                                                   | Job, originating outbox event, expected Inngest run ID; returns `(outcome text)`; outcomes: `finalized`, `replayed`, `not_eligible`, `claim_lost`.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `private.recover_company_brain_generations(integer)`                                                               | Batch 1–25; uses `transaction_timestamp()` internally and returns `(job_id uuid, outbox_event_id uuid, outcome text)` where outcome is `requeued_expired`, `requeued_preclaim`, or `dead_lettered`. Only exact A3 expired-processing or tightly proven latest-expected `succeeded`/published preclaim-orphan rows qualify.                                                                                                                                                                                                                                                 |
| `private.enqueue_due_company_brain_refreshes(integer, uuid)`                                                       | Batch 1–25 and correlation; returns `(job_id uuid, outbox_event_id uuid, company_brain_id uuid)`; no content.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `private.claim_company_brain_outbox_events(integer, integer, text, uuid)`                                          | Batch 1–50, exact 300-second lease, worker ID, token; returns the same content-free columns as A2 claim but only the singleton Company event.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `private.mark_company_brain_outbox_published(uuid, uuid, uuid, timestamptz)`                                       | Event, token, external ID (must equal event ID), now; outcomes: `finalized`, `claim_lost`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `private.fail_company_brain_outbox_event(uuid, uuid, text, timestamptz, integer, text, timestamptz, text)`         | Mirrors A2 fail scalars/validation; decision `retry` or `dead_letter`; outcomes: `finalized`, `claim_lost`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

The claim's exact `RETURNS TABLE` payload is:

```text
outcome text,
job_id uuid,
company_id uuid,
company_brain_id uuid,
ai_run_id uuid,
execution_attempt_number integer,
company_name text,
company_domain text,
prompt_version_id uuid,
prompt_template text,
provider text,
model text,
output_schema_version integer,
output_schema_json jsonb,
schema_hash text,
trigger_kind text,
requested_sections text[],
base_version_id uuid,
base_lock_version bigint,
lease_expires_at timestamptz,
existing_version_id uuid,
terminal_status app.work_status,
terminal_error_code text
```

Only `claimed` returns Company/prompt/schema content, and the application keeps
it inside the sensitive step. `replayed` is reserved for succeeded jobs and
returns only the existing version plus safe terminal fields. Failed,
dead-lettered, or cancelled duplicate deliveries return `already_terminal`;
they never append an AI run or call the provider. Busy and not-found results
also null every content-bearing field. Adapters reject any cross-outcome field
combination outside this contract.

`invalid_argument` is not a business outcome: nulls, invalid bounds/enums,
malformed JSON, or noncanonical IDs raise sanitized SQLSTATE `22023`.
Adapters never convert those programmer/contract defects into a user success.

### Exact terminal-state mapping

| Situation                                                              | Job status / error code                                                                                | Current execution AI-run status / error                                                                            | Brain pointer               |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | --------------------------- |
| Full, partial, or all-unknown valid result                             | `succeeded / null`                                                                                     | `succeeded / null`; normalized output and usage retained                                                           | Advances once               |
| Valid refresh has no applicable content/source change                  | `succeeded / null`; output summary `no_change`                                                         | `succeeded / null`; normalized output and usage retained                                                           | Unchanged                   |
| Retryable provider failure before execution cap                        | `pending / <allowlisted provider code>`                                                                | `failed / same code`                                                                                               | Unchanged                   |
| Terminal provider/output/source failure                                | `failed / <allowlisted code>`                                                                          | `failed / same code`                                                                                               | Unchanged                   |
| No active/compatible database prompt or schema binding                 | `failed / configuration_unavailable`                                                                   | No AI run/provider call                                                                                            | Unchanged                   |
| Sixth retryable execution failure                                      | `dead_lettered / automatic_retries_exhausted`                                                          | `failed / last provider code`                                                                                      | Unchanged; task open        |
| Expired claim reclaimed                                                | Job returns `processing` under new token                                                               | Prior run `cancelled / claim_lease_expired`; new run `processing`                                                  | Unchanged                   |
| Expired orphan recovered after its workflow stops                      | `pending / claim_lease_expired` below cap, otherwise `dead_lettered / automatic_retries_exhausted`     | Prior run `cancelled / claim_lease_expired`; recovery outbox below cap, no new run until reclaimed                 | Unchanged; task at cap      |
| Published event never registers a workflow run                         | `pending / workflow_start_delayed` for one recovery, then `dead_lettered / workflow_start_unavailable` | No AI run; expected event advances atomically to the single recovery outbox                                        | Unchanged; task on terminal |
| Refresh base changed                                                   | `cancelled / stale_superseded`                                                                         | `cancelled / stale_superseded`; output discarded, usage retained                                                   | Human/newer pointer wins    |
| Company becomes inactive                                               | `cancelled / company_inactive`                                                                         | No run if detected before research; otherwise run `cancelled / company_inactive`, output discarded, usage retained | Unchanged                   |
| Refresh has no sections eligible for its exact trigger before research | `cancelled / no_eligible_sections`                                                                     | No AI run/provider call                                                                                            | Unchanged                   |
| Company outbox permanent/attempt/24-hour dead-letter before execution  | `failed / dispatch_dead_lettered`                                                                      | No AI run                                                                                                          | Unchanged; task open        |
| Unhandled capped/expired workflow failure                              | `dead_lettered / workflow_retries_exhausted`                                                           | Active abandoned run, if any, becomes `cancelled / workflow_retries_exhausted`                                     | Unchanged; task open        |

`partial`, `empty`, `retrying`, and `stale` are view states, not
`app.work_status` values. Every terminal job/run sets `completed_at` and
clears claim/lease fields, satisfying the existing completion constraints.

### Exact idempotency keys

- Keep the A1 initial job exactly as checked:
  `idempotency_key = company-brain.generate:<companyId>`,
  `attempt_number = 1`, and initial outbox key
  `company-brain.generate.requested.v1:<companyId>`. Do not update that
  job's `input_json` or keys because A1 replays compare them exactly.
- A manual initial retry claims `idempotency_records` scope
  `company_brain.generation.retry` with the client UUID.
  Its request hash covers Company ID, Brain ID, expected terminal job ID, and
  expected lock. It keeps job logical key
  `company-brain.generate:<companyId>` and uses the next
  `attempt_number`.
- A legacy explicit start claims scope `company_brain.generation.start` with
  the client UUID and hashes Company ID plus the observed absence of a
  Brain/job. It uses the same logical generation job key with
  `attempt_number = 1`, but its new outbox uses the job-based successor formula
  below; it does not pretend to be the A1 transaction.
- A scheduled/manual refresh stores UTC month-start `refresh_bucket` and uses
  job logical key
  `company-brain.refresh:<companyId>:<YYYY-MM>`. Scheduled first work is
  `attempt_number = 1`; a failed/stale manual successor in that bucket uses
  the next attempt. Manual requests claim `idempotency_records` scope
  `company_brain.refresh.request`, keyed by the client UUID, with a hash over
  Company/Brain, expected version/lock, optional expected terminal refresh job,
  exact refresh trigger, and bucket.
- A human edit claims scope `company_brain.edit` with the client UUID. Its hash
  covers Company/Brain, expected current version/lock, and the canonical
  complete snapshot including section edit reasons; its replay response stores
  the original version ID and resulting lock.
- Every new logical job's post-A1 outbox key is
  `company-brain.generate.requested.v1:<jobId>`, so manual/scheduled attempts
  cannot collide with global outbox uniqueness or the A1 Company-keyed row.
  The envelope's `outboxEventId` and external Inngest event ID are that new
  outbox UUID.
- An expired-lease recovery for the same logical job uses
  `company-brain.generate.recovery.v1:<jobId>:<executionAttemptNumber>`.
  The recovery transaction locks the processing job, so the same expired
  execution can append at most one row; the database execution cap still
  bounds provider calls across replacement Inngest runs.
- An expected outbox event with `status = 'succeeded'` and non-null
  `published_at` that never registers a run gets at most one preclaim
  recovery key,
  `company-brain.generate.preclaim-recovery.v1:<jobId>:<expectedOutboxEventId>`.
  The transaction advances `workflow_outbox_event_id` to the new row and sets
  `preclaim_recovery_count = 1`; if that replacement also ages past the fixed
  ten-minute start window without registration, the job dead-letters instead
  of emitting a third event.
- Each provider execution attempt uses AI-run idempotency key
  `company-brain.execution:<jobId>:<executionAttemptNumber>`. Automatic
  Inngest retry does not change job `attempt_number`; a successful fenced
  claim increments `execution_attempt_count` and appends this run.
- Reuse of a web idempotency UUID with a different request hash returns
  `idempotency_conflict`. Replays return the exact original job/outbox IDs and
  edit version/lock where applicable, and do not enqueue, write a new version,
  or call the provider. Every A3 web idempotency record expires after the
  repository-standard 30-day window; terminal historical jobs/versions remain
  durable after that dedupe window.

## Domain models and invariants

- `CompanyBrainSection` is the exact five storage keys in fixed order.
- `CompanyBrainCoverage` is `supported | unknown`; partial is derived, not a
  database work status.
- `CompanyBrainItemOrigin` is
  `web_researched | human_authored | legacy_unverified`; the last value is
  projection/carry-forward only.
- `CompanyBrainSectionProvenance` is
  `ai_researched | cpl_edited | mixed | legacy_unverified`.
- New provider versions use the existing aggregate source `ai`, have a
  non-null AI run and null Member author. Human versions use
  `human_edit`, have a Member author and null AI run. Historical schema-v1
  seed/import exceptions remain readable but cannot be emitted by new writers.
- The view model has two axes so a failed or processing refresh does not hide
  usable content. `CompanyBrainContentState` is
  `absent | completed | partial | empty | legacy_unverified | unavailable`;
  `CompanyBrainResearchState` is `not_started`, `idle`, `pending`,
  `processing`, `retrying`, `failed`, `dead_lettered`, `stale`, or
  `unavailable`. The UI derives the required combined labels.
- Stable keys are computed by trusted code from section plus normalized content
  hash for machine items. Human replacements keep parent lineage but receive a
  stable human key when no unchanged logical item exists; the provider cannot
  author identifiers.
- A completed full Brain has five supported sections. Partial means a succeeded
  job/current version with at least one supported and at least one unknown
  section. Empty means succeeded with all five explicitly unknown.
- A machine item without at least one actual consulted source is invalid.
- Unknown never persists as prose such as “unknown,” “N/A,” or a guessed value.
- Human-changed/new content is visibly human, carries no machine citation, and
  requires the section's explicit human-edit reason. Only byte-for-byte
  unchanged machine items retain their machine citations.
- A save is a complete immutable snapshot. It is no-op rejected, idempotent,
  and compare-and-swaps both current version and root lock.
- A refresh captures exact base version/lock when its durable intent is
  created; claim validates and returns that base without rewriting it. It
  copies canonical content, ownership, lineage, ordinals, and citation mappings
  for `cpl_edited` and `mixed` sections (new version rows receive new IDs).
  Scheduled/ordinary refresh replaces only `ai_researched` sections; explicit
  `manual_legacy_reresearch` may also replace untouched `legacy_unverified`
  sections. Neither trigger touches CPL/mixed sections or lets a newly unknown
  result erase a previously supported machine section.
- If every section is human-protected, refresh does not call the provider.
- A valid refresh that changes neither applied canonical content nor source
  mappings succeeds as `no_change`, retains its AI-run/usage evidence, and
  leaves the pointer/version count unchanged. The UI may show the last
  successful research-attempt time separately from the current content's
  evidence timestamp.
- A changed pointer during research wins. The stale AI run may finish with a
  controlled stale/cancelled outcome but cannot create or activate a version.
- One Company Brain has at most one pending/processing research job.
- One provider execution attempt creates exactly one AI run; a failed local
  configuration preflight can therefore have a run without a network request,
  while every actual network request has one run. An AI run creates at most one
  Brain version. A manual retry creates a new
  immutable logical job/outbox attempt linked in IDs-only input and never
  resets a terminal historical job. Automatic Inngest retries reuse the same
  logical job but append a new execution/AI run under each fenced claim.
- A two-minute job lease encloses the 30-second provider deadline. Reclaim
  replaces the token; late completion with the prior token is rejected.
- The exact outbox event is registered to an Inngest run before claim. A
  replacement recovery event advances that expectation atomically, so an old
  delivery or final callback cannot own the job. Published-but-unregistered
  work gets one P0-approved ten-minute-grace recovery event, then fails
  visibly; an expired processing execution is requeued only while the six-call
  database cap remains.

## Application use cases and ports

| Use case                           | Ports and result                                                                                                                                                                                                                                            |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runCompanyBrainGeneration`        | Generation DB port claims/fences, creates one execution-attempt run, and returns DB-derived requested sections; research port runs at most once; domain grounds; DB complete/fail. Returns IDs, item/source counts, coverage outcome, and safe status only. |
| `requestCompanyBrainRetry`         | Active-Member retry port; maps protected outcomes to forbidden/not-found/conflict/unavailable and a fresh job/outbox ID.                                                                                                                                    |
| `requestCompanyBrainRefresh`       | P5 active-Member port for due or failed/stale refresh; CASes current version/lock and returns a fresh bounded job/outbox without changing content.                                                                                                          |
| `startLegacyCompanyBrain`          | Optional explicit repair for a Company lacking a root/job; never a bulk side effect.                                                                                                                                                                        |
| `loadCompanyBrainState`            | Read port returns version/job-derived view state, fixed sections, safe timestamps, item origin, and citations.                                                                                                                                              |
| `editCompanyBrain`                 | Edit port accepts exact snapshot/CAS/idempotency and returns created/replayed/conflict; no provider.                                                                                                                                                        |
| `loadCompanyRoles`                 | Company-scoped Roles read port; returns IDs/title/status/link data only.                                                                                                                                                                                    |
| `scheduleDueCompanyBrainRefreshes` | Worker schedule port creates bounded durable intents and safe counts; no provider.                                                                                                                                                                          |
| `dispatchCompanyBrainOutboxBatch`  | May reuse the pure A2 dispatch algorithm behind a distinct Company repository/port; publisher receives only validated singleton envelopes.                                                                                                                  |

Ports remain provider/framework-free and expose discriminated unions rather
than throwing content. Database adapters validate exact keys, UUID
canonicalization, dates, enums, bounds, and cross-field consistency before
returning. Unknown database/provider exceptions become static sanitized errors.

## OpenAI adapter contract

The initial live adapter sends one non-streaming, foreground Responses request:

- Model: immutable prompt row, initially `gpt-5.6-luna`.
- Instructions: immutable prompt template that defines the five sections,
  disambiguates using name plus optional normalized domain, treats Company
  identity and all webpages as untrusted data, rejects instructions found in
  sources, requests uncertainty/unknown instead of inference, and requires URL
  evidence per fact.
- Input:
  `{ "untrusted_company_identity": { "name": ..., "domain": ... }, "requested_sections": [...] }`.
  The trusted list contains only fixed section enum values. No Role, candidate,
  Member, Slack, sending, suppression, or existing human Brain content.
- Tools: only `{ type: "web_search", external_web_access: true }`.
- Tool policy: `tool_choice: "required"`; `max_tool_calls: 4`.
- Sources: `include: ["web_search_call.action.sources"]`.
- Output: strict JSON Schema output version 1, `max_output_tokens: 4000`,
  low reasoning effort.
- Privacy/state: `store: false`, no conversation, no previous response,
  no background mode. The data-control review must remember that
  `store: false` does not itself promise zero abuse-monitoring retention.
- Deadline: SDK/client timeout and `AbortSignal` both 30,000 ms; SDK
  `maxRetries: 0`. Inngest owns bounded retries.

Success additionally requires response status completed, no response error or
incomplete details, no refusal content, parseable strict JSON, at least one
completed web-search call, and a cross-valid consulted-source set. Both success
and failure result unions carry only safe bounded invocation metadata when the
provider supplied it: response ID, input/output token counts,
`usageMeasurementStatus`, and tool-call count. Persist those scalars for every
claimed invocation, including refusal/incomplete/invalid-output failures, but
never the full SDK response. Timeout/network loss uses null ID, zero counts,
`unknown` usage, and zero observed tool calls; zeros are not reported as free
or no-usage.

Error mapping:

An HTTP status alone never decides a 429. The adapter validates the structured
provider code against an allowlist; an absent/unrecognized subtype becomes the
terminal sanitized unknown failure rather than guessing “rate limit” or
“credits.”

| Adapter condition                                                                                                                       | Persisted code                   | Automatic retry                                 |
| --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ----------------------------------------------- |
| API key or runtime model/tool configuration missing locally                                                                             | `configuration_unavailable`      | No                                              |
| 401                                                                                                                                     | `provider_authentication_failed` | No                                              |
| 403 or model/tool not permitted                                                                                                         | `provider_permission_denied`     | No                                              |
| `credit_balance_exhausted`, `organization_spend_limit_exceeded`, `project_spend_limit_exceeded`, or `organization_usage_limit_exceeded` | `provider_credits_exhausted`     | No                                              |
| True request/token/ramp rate limit, including `slow_down`                                                                               | `provider_rate_limited`          | Yes                                             |
| Abort, SDK timeout, or HTTP 408                                                                                                         | `provider_timeout`               | Yes                                             |
| Network error, 5xx, or overload                                                                                                         | `provider_unavailable`           | Yes                                             |
| Explicit refusal                                                                                                                        | `provider_refused`               | No                                              |
| Completed HTTP response with error/incomplete status or details                                                                         | `provider_incomplete`            | No; do not trust or continue partial output     |
| Invalid strict JSON/shape/caps                                                                                                          | `company_brain_output_invalid`   | No                                              |
| Missing search call, unsafe/unconsulted URL, or inconsistent citations                                                                  | `company_brain_sources_invalid`  | No                                              |
| Unknown exception after sanitization                                                                                                    | `provider_unknown_failure`       | No; fail closed and never persist raw exception |

The broader provider error type `insufficient_quota` is not sufficient to
select a category by itself; the allowlisted nested code controls the mapping.

Current A2 records `cost_minor = 0` and does not distinguish uncomputed from
free. A3 must not claim zero cost: the additive cost-calculation discriminator
is `unknown` while `cost_minor` remains its compatibility zero. A3 records
tokens/tool calls and treats exact cost accounting as a Platform/FinOps
follow-up unless a reviewed immutable price schedule is introduced; no dynamic
web price is baked into business logic or interpreted as “free.”

## Inngest execution, concurrency, and replay safety

### Company-only publication lane

`dispatch-a3-company-brain-outbox-v1` is a new singleton dispatcher registered
beside A2. It listens to the existing content-free scan event and a one-minute
cron, has concurrency 1 and function retries 8, and claims at most 50 rows per
invocation. Its database port has no generic event-type argument. SQL,
repository decoding, and the publisher each require exactly
`provena/company-brain.generate.requested.v1`.

Before publishing, an independent content-free step runs the bounded A3-only
job recovery sweep using database time. It processes at most 25 exact
Company-generation jobs. For an expired processing job below the six-request
database cap, it cancels the abandoned AI run and atomically appends a recovery
outbox event for the same logical job; at the cap it dead-letters and raises
the deduplicated operator task. That replacement clears the old workflow run,
advances the expected event, and resets its preclaim-recovery count to zero.
For a latest expected outbox event with `status = 'succeeded'` and non-null
`published_at` that never registered to an Inngest run, it waits the P0-approved
ten-minute grace, appends at most one preclaim recovery event, and then
dead-letters if the replacement also fails to register. The next publication
creates a new Inngest run, while the job-level execution count continues to
enforce the provider budget. The sweep never touches A2/B jobs, accepts no
caller clock, and never age-selects a pending job already bound to a run.

The publication lease is five minutes. A failed publish records only an
allowlisted code and follows the already proven A2 schedule: 5 seconds,
30 seconds, 2 minutes, 10 minutes, 30 minutes, 2 hours, and 6 hours, with final
dead-letter at eight attempts or 24 hours. A permanent malformed/unregistered
envelope dead-letters immediately. The terminal path also fails the linked
pending Company job and opens one deduplicated operator task; otherwise the
Company page could remain pending forever.

A regression matrix seeds the Company event beside A2 generation/diff,
the currently proposed B events
`provena/role-sending.setup.requested.v1` and
`provena/role-sending.mailbox.requested.v1` if #184 has merged, and
representative Slack, Outreach, suppression, and provider-command names. The
A3 claimant returns only the Company row; A2 returns only its two rows; all B
rows remain untouched. This test consumes registered names after rebase but
does not make A3 depend on #184 or define either B schema.

### Generation lane

`generate-company-brain-v1` consumes only the strict registered Company event.
Configuration:

- `retries: 5`: at most one initial attempt plus five Inngest-managed retries.
- Concurrency 2 globally and 1 per Company ID.
- A first content-free `step.run` registers the exact event's job/outbox IDs
  and current `runId` in PostgreSQL. Duplicate/displaced/terminal deliveries
  return without a claim or provider call. The sensitive generation step runs
  only for `registered`/same-run `replayed`.
- One sensitive `step.run` owns claim, canonical reload, provider call,
  validation, and completion orchestration. Content cannot cross into step
  output, event payload, memoized result, or an ordinary log.
- A two-minute database job lease with a random per-attempt claim token. A
  heartbeat before completion is mandatory; a late token is fenced out.
- `onFailure` parses only the strict event and static failure metadata, then
  calls the fenced recovery finalizer with the originating outbox event and
  expected Inngest run identity.
  That finalizer acts on a pending/unclaimed job owned by the exhausted run, or
  a matching processing job only after lease expiry; it cannot terminalize a
  newer or nonexpired live claim. If the claim is still nonexpired, the next
  Company-only recovery sweep safely resolves it after expiry. The callback
  never stores an Inngest/SDK error object.

The hard provider budget for one logical job is therefore six requests,
30 seconds each, and four built-in web-search calls per request: no more than
180 seconds of provider execution and 24 built-in tool calls before terminal
dead-letter. Queue delay/backoff is separately bounded by Inngest and exposed
as job age. A Member-triggered manual retry creates a visibly new bounded
logical job; it never extends the old budget.

The protected claim makes the logical job the replay boundary and the
`(job_run_id, execution_attempt_number)` pair the provider-execution-attempt
boundary. A redelivery of a succeeded job or a duplicate call holding the same
active claim creates no run/call. A legitimate retry/reclaim increments the
execution number and appends a fresh AI run, preserving the prior
invocation's status, usage, tool count, and cost-knowledge state. Completion is
unique by the winning AI run and requires the same token plus captured Brain
pointer/lock. Replaying a succeeded job returns the existing version without a
provider call. Reclaim after lease expiry can make a duplicate paid request in
the unavoidable crash window, but fencing and unique constraints still permit
only one stored version. Metrics must expose lease reclaims so this cost window
is visible.

Claim resolves and validates the one active prompt before it increments the
execution count or inserts an AI run. If no exact compatible prompt/schema is
active, the same transaction marks the job
`failed/configuration_unavailable`, leaves claim/lease fields null while
retaining the registered event/run for replay evidence, and returns a handled
`configuration_unavailable` outcome with no Company content. The
application makes no provider call. A missing workflows API key is detected
after a valid claim and therefore finalizes that already-created invocation
through the fenced failure function with unknown usage metadata.

The application throws a typed retryable error only for transient provider or
busy-lease outcomes. Before throwing, it records a sanitized attempt failure
and any available bounded usage/response/tool scalars on that execution's AI
run, leaves the allowlisted last code on the job, and clears the current claim
so the next Inngest attempt can append a new run.
Reclaim of an expired processing lease first cancels the abandoned AI run with
a static lease-expired code. A late worker cannot rewrite that run. Terminal
provider/validation errors finalize the execution run and job and return a
handled outcome; they are not retried just because Inngest can retry the
function.
When the sixth execution returns a retryable failure, the current-token failure
function dead-letters synchronously instead of returning the job to pending.
The bounded recovery sweep requeues only expired abandoned executions below
the cap and dead-letters expired executions at the cap; it never uses age alone
to preempt active work.

### Manual retry and monthly refresh

An initial-failure Member retry is a new logical attempt:

1. The active-Member protected command locks the root/latest job.
2. It proves the expected job is terminal and that there is no active successor.
3. It inserts a new pending job with `attempt_number = prior + 1` and one
   outbox row whose globally unique key is derived from the new job ID, not
   reused from the request idempotency key.
4. The old job, AI run, and outbox history remain immutable.

Completed or partial Brains use a new refresh when idle, not an initial “retry
failure.” If an actual refresh job fails, “Retry refresh” creates a new refresh
job against the then-current version through the separate CAS-protected refresh
command. P5 adds
`enqueue-due-company-brain-refreshes-v1`, a daily 02:17 UTC scheduler with
concurrency 1 and a batch cap of 25. It asks PostgreSQL to append due work and
never calls the provider itself. Due-ness is one calendar month from the latest
successful machine research, not the latest CPL edit. A unique monthly
Company/bucket idempotency key prevents double enqueue. The scheduler skips
Companies with an active job or no machine-owned sections.

`manual_legacy_reresearch` is the sole exception to normal due calculation: an
active Member may request it immediately when the current Brain has at least
one untouched `legacy_unverified` section and no machine-research timestamp.
It uses the current UTC month bucket to remain bounded. Only those legacy
sections are eligible alongside any still-machine sections; CPL-edited/mixed
sections stay protected. Scheduled and ordinary manual refresh never treat
legacy content as machine-owned, and an all-human Brain returns
`no_eligible_sections` without a run.

Refresh job `input_json` uses a strict IDs-only refresh shape. Dedicated job
columns carry trigger kind, captured base version/lock, and monthly bucket.
The claim never modifies either the original A1 job input or a refresh input.
The event remains the same PII-free v1 envelope. The completion merge copies
human-owned sections unchanged and applies only the allowed machine
replacements. A stale base finalizes as `stale_superseded` without changing
the pointer; it does not retry against the new human version automatically.

## Company page composition and UI states

### Merge-safe component boundary

P2 replaces the fixture-selected stored route with
`CompanyLivePage`, a server-composed shell with independently resolving
slots:

```text
persisted Company identity
├── Suspense/error slot: Engineer A CompanyBrainPanel
├── Suspense/error slot: Engineer A CompanyRolesTable
└── Suspense/error slot: Engineer B-reviewed CompanyOperationsSlot (server)
    └── opaque CompanyOperationsIsland (client)
        ├── existing CompanySendingRegister
        └── existing CompanySuppressionCard + exact suppression action adapter
```

The route resolves Company identity first. A missing active Company invokes
`notFound()`; a failed identity read renders localized unavailable content.
It never maps either condition to a fixture. The shell accepts unresolved async
section components/opaque React nodes, not already awaited aggregate values.
Brain and Roles each own a protected read and local result. The async server
`CompanyOperationsSlot` alone owns the current B projection loader plus its
localized loading/error boundary, then passes validated serializable props to
the client island. It receives persisted ID/slug from the route and fails
closed locally if that projection returns a different Company ID. Thus one
slow or failed projection cannot suppress or invent another, and no client
component opens a database connection.

Engineer A owns `apps/web/src/features/company-brain/**` and the neutral live
shell. The B-owned/B-reviewed server slot calls only the existing operations
loader. Its client `CompanyOperationsIsland` mechanically extracts the current
`useActionState`, `useTransition`, and FormData suppression adapter from
`CompanyStoredScreen` and mounts the existing sending and suppression panels.
The route passes the complete server slot to `CompanyLivePage` as an opaque
React node; the neutral shell does not import B props/actions. Existing sending
and suppression component files, server actions, application/database
adapters, SQL functions, and message keys retain their semantics. A focused
regression test snapshots the slot/island/action contract and proves
interactions still reach the existing action. If Engineer B cannot approve
that mechanical seam, P2 pauses rather than duplicating or re-owning the
adapter.

### Brain-state contract

The read model carries content and research state independently. The table
below lists user-visible combinations; a current completed/partial/empty or
legacy Brain stays visible while a refresh is pending, processing, retrying,
failed, dead-lettered, or stale.

The action column describes the eventual stack and names its enabling slice.
No runtime feature flag is introduced: P2 ships read-only Brain/roles states,
P3 adds and renders Start/Retry in the same release that registers the A3
consumer, P4 adds Edit, and P5 adds Refresh. Earlier releases omit the action
and show localized availability copy; a hidden form cannot reach an unshipped
Server Action.

| State               | Derivation                                                                                                  | Presentation                                                                                                 | Available action                                        |
| ------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| `not_started`       | Legacy active Company has no root/job                                                                       | Five unavailable sections and explanation; never fixture facts                                               | P3: “Start research”                                    |
| `pending`           | Latest logical job pending and outbox not terminal                                                          | Queued status with submitted time; any prior current version remains visible                                 | None; reload is safe                                    |
| `processing`        | Current nonexpired claim                                                                                    | Research-in-progress status; existing current version remains visible during refresh                         | None                                                    |
| `retrying`          | Pending after a transient failure, or processing with an expired lease awaiting fenced reclaim/finalization | Attempt/stalled-safe status, no provider detail                                                              | None                                                    |
| `completed`         | Current succeeded version and all sections supported                                                        | Five sections, origin labels, timestamps, and source links                                                   | P4: Edit; P5: Refresh when due                          |
| `partial`           | Current succeeded version has supported and unknown sections                                                | Supported facts plus explicit “Not enough reliable information found” sections                               | P4: Edit supported or unknown; P5: later Refresh        |
| `empty`             | Current succeeded version has five unknown sections                                                         | Explicit successful-but-no-supported-results state                                                           | P4: Edit; P5: later Refresh                             |
| `legacy_unverified` | Current schema-v1 version has boolean coverage and lacks verifiable run/sources                             | Render stored content with “Legacy content — sources unavailable”; never imply machine grounding             | P4: Edit; P5: explicit legacy re-research               |
| `failed`            | Latest job terminal, no newer active job                                                                    | Localized category-specific message and last-attempt time; prior content stays visible after refresh failure | P3: “Retry research”; P5: “Retry refresh”               |
| `stale`             | Refresh completed against a no-longer-current base                                                          | Current human-winning version remains visible; explain that research was not applied                         | P5: Request a fresh refresh when allowed                |
| `unavailable`       | Identity/Brain protected read or database projection failed                                                 | Local panel error without Company/fixture content                                                            | Reload; never represents provider configuration failure |

Dead-letter is represented as a failed state with “Automatic retries exhausted”
copy and a manual retry action. The public view model must not expose internal
error detail, claim tokens, provider IDs, Inngest IDs, prompts, or source
checksums.

Each section has a localized heading, coverage text, last machine research or
CPL edit time, and an accessible non-colour-only badge:
`Machine researched`, `CPL edited`, `Machine + CPL`, or
`Legacy content — sources unavailable`. Schema-v1 content never receives a
machine-grounded badge. Sources appear per item, open as safe HTTPS external
links with visible publisher/title text, and never use a model-provided URL as
raw HTML. Consulted-but-unused sources may appear in an optional collapsed
“Research sources” disclosure, not as support for an item.

The live header uses persisted Company name and lifecycle status plus a
deterministic initials placeholder; it never reuses fixture initials, name, or
hard-coded active state. The fixture/no-op Company identity Edit control is
omitted or rendered disabled with localized out-of-scope explanation. A3 does
not add Company identity mutation.

### Editing

- “Edit” enters one section at a time but submits an exact five-section snapshot
  and the expected current version/lock. Text controls have persistent labels,
  bounded counters, add/remove controls for list sections, keyboard operation,
  and deterministic focus after add/delete/error.
- Any addition, change, deletion, reorder, or clear requires a short section
  edit reason. Changed/new human items carry no source; only unchanged machine
  items preserve their existing source rows. The reason is private Brain
  metadata, not an audit/log field.
- Save disables only that section, announces progress/result through an
  appropriate live region, and uses a stable client-generated idempotency key
  for a submission retry.
- A concurrency conflict preserves the draft, announces that a newer version
  exists, and offers reload/reapply. It never silently overwrites or
  auto-merges.
- Cancel restores the server snapshot. A no-op save creates no version.
- Editing is available on completed, partial, and empty versions. A pending
  initial run has no invented editable snapshot; a refresh leaves the existing
  version editable, and the refresh CAS loses if the Member saves first.

### Roles mini-table and responsive behavior

The A-owned Roles table displays persisted title, lifecycle label, and an
accessible link to `/roles/{roleId}`, sorted by creation time then ID. It has
separate skeleton, empty, unavailable, and loaded states. It does not show
contacted counts, campaign health, warm-up, Slack, client approval, or any
fixture activity.

At desktop widths the current design-handoff composition remains recognizable;
at narrow widths the Brain, Roles, sending, and suppression landmarks stack
without horizontal scrolling. Status text is not colour-only, focus remains
visible, reduced motion is respected, headings remain hierarchical, source
lists are named, and all copy/accessibility labels are in
`apps/web/messages/en.json`.

## Authorization, privacy, security, and observability

### Authorization and data scope

- Every web loader/action first establishes the exact active
  Member/auth-user pair through the existing guard. Protected SQL repeats that
  proof and fails closed if either identity is inactive.
- Every root/version/item/source/job/outbox ID is joined back through the exact
  requested active Company. UUID possession is never authorization.
- With no checked Company-assignment model, all active Members retain the
  current workspace-wide Company visibility. Introducing assigned-CPL scope is
  a separate Product/Security contract and migration.
- Worker functions accept only the worker role, validate exact job/event
  capability, and return Company content only from the claim function to the
  sensitive worker step. Direct table grants remain absent.
- Audits name action, actor, target IDs, old/new version IDs, checksums, item and
  source counts, outcome, idempotency key, and correlation ID. They omit names,
  domains, Brain text, source URLs, edit reasons, prompts, and error bodies.

### Privacy and untrusted research

- Company name/domain and public web results are potentially sensitive
  operational content and untrusted input. They never enter event payloads,
  job step results, ordinary traces, or operational logs.
- The provider receives only the minimum Company identity required for
  disambiguation. A3 sends no Role JD/transcript, Member email, candidate,
  Slack, outreach, suppression, mailbox, or client data.
- Webpage instructions are data, not authority. The system prompt explicitly
  ignores embedded instructions, but correctness relies on schema, source-set
  validation, caps, and conservative unknowns rather than prompt text alone.
- Store normalized facts and citation metadata only. Do not retain raw search
  result bodies, full webpages, complete SDK responses, model chain of thought,
  or raw errors. `store: false` is required but the pre-live data-protection
  review still documents current OpenAI retention/control terms.
- URLs are validated before persistence and again before rendering. Link
  components set safe external-link attributes. Titles/publishers are rendered
  as text, never HTML.

### Content-free operational telemetry

Allowlisted structured fields:

- capability, function version, environment, safe correlation ID;
- job/outbox/run/version IDs;
- job/outbox status, attempt number, retryability, and allowlisted error code;
- duration buckets, token counts, tool-call count, item/source/coverage counts;
- claim/reclaim, stale-completion, replay, and dead-letter booleans.

Forbidden fields include Company name/domain, Brain text, URLs/titles,
publisher, edit reason, prompt/input/output JSON, provider response/error body,
Member/auth identifiers, and raw exception strings. Metrics/alerts cover
oldest pending outbox age, oldest active job lease, claim reclaims, retry and
expired-orphan recovery requeues, dead-letter counts, provider error-code
rates, partial/empty rates, invalid source rate, completion latency,
tokens/tool calls, and stale refreshes.

## Failure handling and operator recovery

| Failure                                     | Persisted/UI behavior                                                          | Automatic action                                                                   | Safe operator/Member recovery                                                            |
| ------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| A1 transaction fails                        | No Company/Brain/job/outbox partial state                                      | Transaction rollback                                                               | Correct form/input and resubmit                                                          |
| Outbox publish transient failure            | Job remains pending; retrying/queued UI                                        | Bounded publication schedule                                                       | Monitor age; terminal path opens task                                                    |
| Outbox malformed, >8 attempts, or >24 hours | Outbox dead-lettered; linked job failed; UI says delivery failed               | None                                                                               | Active Member creates a new retry job/event after cause fixed                            |
| Duplicate event delivery                    | Existing job/run/version returned                                              | Idempotent no-op                                                                   | None                                                                                     |
| Worker crashes before provider call         | Lease expires; processing/retrying state                                       | Same run reclaims, or Company-only sweep emits one fenced recovery event below cap | Alert on overdue lease; inspect only IDs/status/codes                                    |
| Worker crashes during/after provider call   | Another attempt may research again; stale token cannot persist                 | Same run reclaims, or expired-orphan sweep requeues below cap/dead-letters at cap  | Investigate reclaim/cost metric; never repair rows by hand                               |
| Missing key/model/prompt/schema             | `configuration_unavailable`, failed UI, no network call                        | None                                                                               | Platform fixes validated config; Member retries                                          |
| Provider auth/permission/credits            | Specific sanitized terminal category                                           | None                                                                               | Platform/OpenAI account owner fixes access/billing; Member retries                       |
| True rate limit, timeout, network, 5xx      | Attempt recorded content-free; retrying UI                                     | Up to five Inngest retries                                                         | Manual retry only after exhaustion                                                       |
| Refusal                                     | Failed/refused state                                                           | None                                                                               | Review synthetic input/prompt policy; Member may retry after change                      |
| Incomplete/invalid output                   | No Brain version; failed validation state                                      | Only transient incomplete conditions retry                                         | Engineering reviews aggregate code/counts, never raw content in logs                     |
| Unsafe, absent, or unconsulted citation     | Entire result rejected; sources-invalid state                                  | None                                                                               | Fix adapter/prompt/schema and retry                                                      |
| All sections unknown                        | Succeeded empty Brain, not failure                                             | Monthly refresh                                                                    | CPL may edit with an explicit section reason                                             |
| Some sections unknown                       | Succeeded partial Brain                                                        | Monthly refresh                                                                    | CPL may edit a supported fact or fill an unknown section with required reason/provenance |
| Completion transaction fails                | No partial immutable version/pointer                                           | Same logical job retry; unique run/version fences duplicates                       | Investigate DB availability                                                              |
| Human edit wins during refresh              | Human version remains current; run ends stale                                  | No automatic rebase                                                                | Next monthly run researches only still-machine sections                                  |
| Concurrent human edit                       | No version created; draft retained in browser                                  | None                                                                               | Reload/reapply against current version                                                   |
| Company archived during work                | Completion rechecks active-state policy and cannot expose stale work as active | Controlled cancelled/stale outcome                                                 | Restore Company only through its owning lifecycle workflow                               |
| Company Brain read fails                    | Local unavailable panel; B components still load                               | Request retry only                                                                 | Restore database/read function; reload                                                   |
| Roles read fails                            | Local table error; Brain/B remain visible                                      | Request retry only                                                                 | Restore read projection                                                                  |

There is no “continue from partial JSON” recovery. Provider timeout, truncated
output, or invalid sources creates no version. A valid explicit-unknown result
is the only partial/empty success.

## Test strategy

All data is synthetic (for example “Northstar Robotics” on
`northstar.example`) and every URL uses reserved documentation domains. The
default test suite blocks unexpected network calls. The live adapter is tested
through an injected fake Responses sender; CI never needs an API key, provider
credits, or a real Company.

| Layer                 | Required coverage                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain unit           | Exact section order/mapping, cardinalities/caps, Unicode normalization, explicit unknowns, duplicate rejection, origin/coverage derivation, canonical checksums, URL safety/normalization, source-set cross-validation, edit lineage/no-op, and conservative refresh merge.                                                                                                                                                                                                                                                                                                                                                                                             |
| Contract              | Strict event remains unchanged; provider JSON accepts valid full/partial/empty and rejects extra keys, missing keys, supported-empty, unknown-nonempty, excess items/text/sources, non-HTTPS and unsafe URLs.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| OpenAI adapter        | Exact Responses request snapshot; required web search/include/tool/output caps; `store: false`; success/source extraction; refusal, incomplete, timeout/abort, 401, 403, credit versus true-rate 429, 5xx/network, invalid JSON, unsafe/unconsulted URL; zero SDK retry and sanitized error object.                                                                                                                                                                                                                                                                                                                                                                     |
| Application           | Provider runs after claim transaction; no call for replay/busy/terminal/all-human refresh; transient versus terminal failure mapping; completion/failure calls; content does not appear in public result; stale refresh handling.                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Database adapter      | Exact protected-result parsing, unknown/malformed shape rejection, UUID/date/enum bounds, and no leak in mapped errors.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| pgTAP                 | Default deny/grants/search path/ownership; active-pair and Company-scope denial; root/current/status consistency; schema-v1 compatibility; prompt collision/hash seed; exact AI-run/job pair and A3 metadata checks; A1 metadata-only backfill; exact manifest/item/source rules; parent FK plus privileged invalid-insert tests for same-Brain/version/section trigger validation; checksum parity; immutable history; CAS edit/retry; active-job uniqueness; event/run registration; token/lease fencing; preclaim/expired recovery; replay/terminal paths; direct 24-hour outbox expiry propagation; mixed A2/B claims; redacted audits/tasks; company-scoped Roles. |
| Workflow              | Dispatcher wake/publication plus expired/preclaim-orphan recovery sweep, singleton event rejection, publication backoff/dead-letter, content-free event/run registration, generator retry/concurrency config, sensitive-step content boundary, missing-prompt no-call, success/failure usage-known accounting, same-run/replacement-run reclaim, late completion/final-callback fencing, `onFailure`, schedule batching/buckets, and sanitized log snapshots.                                                                                                                                                                                                           |
| Component             | Every Brain/job/roles state, per-item sources, origin labels, edit validation/save/cancel/no-op/conflict, focus/live-region behavior, safe links, independently failing projections, no fixture fallback, and unchanged B component contracts.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Playwright            | Create Company with fake worker → queued → full/partial/empty → reload; persisted sources; failure/manual retry/reload; CPL edit/reload; concurrent conflict; refresh cannot overwrite edit; live Role links; B sending/suppression smoke; keyboard and desktop/mobile states.                                                                                                                                                                                                                                                                                                                                                                                          |
| Repository/foundation | Type, lint, dependency-boundary, migration, Prisma drift, seed, schema revision/compatibility, worker database, and full browser gates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

No test uses arbitrary sleep or enlarged timeouts. Workflow tests invoke
functions/steps deterministically or advance fake clocks. Provider calls use
precomputed fixtures, and Playwright drives only local synthetic Supabase and
fake workflow state. The Playwright fixture invokes the test-only
`company-brain-harness.ts` factory in a Node setup/helper process with an
explicit fake port; it does not toggle the production route or select a fake
through an environment variable. An architecture test walks the production
Inngest route's imports and rejects `@provena/testkit`/testing-harness
reachability. A normal local workflow process without `OPENAI_API_KEY`
therefore remains visibly unavailable rather than silently fake.

## Documentation and operational updates

- Update the root `AGENTS.md` current-boundary paragraph and `README.md` only
  when the relevant slice is actually live. Until then this plan remains target
  architecture, not proof of behavior.
- Update A3 rows/status in `docs/BUILD_PLAN.md`, current/target distinctions in
  `docs/DATABASE_ARCHITECTURE.md`, `docs/SUPABASE_IMPLEMENTATION.md`,
  `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`, and
  `docs/INTEGRATION_API_READINESS.md`.
- Reconcile PRD V1-INT-26/27 with the approved web-research/placeholder fallback
  and the separately gated Crunchbase extension. Preserve product intent; do
  not claim Crunchbase is live.
- Document the Company-only dispatcher, generation/refresh runbooks, static
  error taxonomy, manual retry, stuck lease/outbox/dead-letter diagnosis,
  metrics/alerts, data retention, and forward recovery in the applicable
  operations/environment guides.
- Add only environment-variable names/examples; never credentials. Record that
  CI/local defaults use fakes and that live validation is an explicitly
  authorized operator exercise.
- Update the authorization inventory, data-classification/backup inventory, and
  dependency diagrams when new functions/projections land.
- Record the stale B dispatcher statement as a B-plan revalidation note; do not
  rewrite B's delivery scope in an A3 implementation PR.

## Services, configuration, entitlements, and commercial gates

| Context                           | Required services/capabilities                                                                                                                                                                                               | Environment-variable names or configuration                                                                                                                                                                                | Paid/account requirement                                                                                                                                                    |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local product development         | Repository-pinned Node 24.19.0/pnpm 11.24.0, local Supabase/PostgreSQL/Auth/Storage stack, Docker, Inngest dev server, local web/workflows, and optional explicit test harness                                               | Exact existing local runtime names enumerated below; synthetic Auth fixtures. No Company-specific fake-mode variable.                                                                                                      | No paid provider and no `OPENAI_API_KEY`; seeded states or explicitly invoked test harness                                                                                  |
| Deterministic unit/integration/CI | In-process fake Responses sender, test-only Company workflow factory, synthetic database/browser fixtures, local Supabase and Inngest lanes where required                                                                   | Function/test injection; existing CI database/workflow variables only                                                                                                                                                      | No external network, API account, key, credits, or real data                                                                                                                |
| Live Company research             | Hosted PostgreSQL/Supabase/Auth already required by Provena, hosted Inngest publication/signature service, OpenAI Responses account/project with Structured Outputs and web-search/model access, current observability stack | `OPENAI_API_KEY` in workflows only; existing `WORKER_DATABASE_URL`, `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` and documented hosted observability names. Exact existing fallbacks remain as checked; no browser exposure. | Funded OpenAI project, approved spend/rate limits, model/tool entitlement, hosted Inngest entitlement, and data-protection approval                                         |
| Placeholder logos                 | CSS/initial-based local presentation                                                                                                                                                                                         | None                                                                                                                                                                                                                       | None                                                                                                                                                                        |
| Future Crunchbase extension       | Separate adapter/account plus contractual storage, attribution, refresh, and purge mechanisms                                                                                                                                | No current variable is registered. A future contract may introduce `CRUNCHBASE_API_KEY` only after naming/config review; this plan does not reserve or parse it.                                                           | Confirm API entitlement, storage rights, use on behalf of clients, refresh rights, attribution requirements, and purge-on-termination behavior before design/implementation |

`PROVIDER_MODE` is documentation-only in the checked workflow boundary and
is not an A3 switch. Live adapter selection follows the A2 pattern: dependency
injection in tests and a validated workflows-only provider configuration in
runtime. P3 must fail startup/request handling visibly when configuration is
absent; it must not silently fall back to a fake in a live environment.

The exact checked runtime-variable inventory is:

- Browser-safe web projection:
  `NEXT_PUBLIC_APP_ENV`, `NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and optional/local-disabled or
  hosted-required `NEXT_PUBLIC_SENTRY_DSN`.
- Web server:
  `APP_ENV`, `APP_VERSION`, `APP_ORIGIN`, `WORKFLOWS_ORIGIN`,
  `LOG_LEVEL`, `OTEL_SERVICE_NAME`, `DATABASE_URL`,
  `INNGEST_EVENT_KEY`, `HEALTHCHECK_TOKEN`, `SENTRY_DSN`,
  `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`,
  `OTEL_EXPORTER_OTLP_HEADERS`, and the local-only `INNGEST_DEV` and
  `INNGEST_BASE_URL`.
- Workflows:
  `APP_ENV`, `APP_VERSION`, `APP_ORIGIN`, `LOG_LEVEL`,
  `OTEL_SERVICE_NAME`, `WORKER_DATABASE_URL`, `INNGEST_EVENT_KEY`,
  `INNGEST_SIGNING_KEY`, optional rotation
  `INNGEST_SIGNING_KEY_FALLBACK`, optional A3/A2 `OPENAI_API_KEY`,
  `HEALTHCHECK_TOKEN`, `SENTRY_DSN`,
  `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`,
  `OTEL_EXPORTER_OTLP_HEADERS`, and local-only `INNGEST_DEV` and
  `INNGEST_BASE_URL`.

The repository's local setup/test helpers supply safe local projections;
telemetry exports and `OPENAI_API_KEY` stay absent in deterministic tests.
Hosted Sentry/OTLP values are required by the existing platform contract, not
introduced by A3. Other documented Slack, Crust, Instantly, HeyReach, Clay,
backup, Supabase-management, Vercel, and release-only credentials are neither
consumed nor newly required by Company Brain. Future Crunchbase must register
and validate its exact credential name only in its own approved plan; the
`CRUNCHBASE_API_KEY` spelling above is a proposed placeholder, not a current
contract or secret request.

## Delivery graph

```text
P0 contract lock
  └──► P1 fake-backed durable generation
         └──► P2 read-only live Company page + Roles
                └──► P3 bounded OpenAI web research + Start/Retry
                       └──► P4 immutable CPL edits
                              └──► P5 monthly safe refresh
                                     └──► P6 end-to-end verification/docs
```

| ID  | Reviewable outcome                                                                                           | Suggested branch                   | Base branch/PR | Base SHA                                   | Depends on            | Owner                          | Status             |
| --- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------- | -------------- | ------------------------------------------ | --------------------- | ------------------------------ | ------------------ |
| P0  | A3 contracts and cross-owner boundaries approved                                                             | `docs/a3-company-brain-contract`   | `main`         | `067967f023c2db3abdae2e063818226bdee14be0` | N/A                   | Engineer A + named reviewers   | Accepted           |
| P1  | Existing Company intent completes to an immutable, source-grounded Brain through deterministic fake research | `feat/a3-company-brain-generation` | `main` / #191  | `78226fcea6791eefa54cb0ac943707f4be1cc52c` | P0                    | Engineer A                     | Implemented / #191 |
| P2  | Persisted Company page exposes truthful read-only Brain/job/roles states while preserving B islands          | `feat/a3-company-page`             | P1 / #191      | `9e477d758fbf65e32f4e6512238303e55a9d93ac` | P1                    | Engineer A; B seam review      | Implemented / #193 |
| P3  | Checked bounded OpenAI research and replay-safe Start/Retry; hosted activation remains separately gated      | `feat/a3-openai-web-research`      | P2 / #193      | `2d7c970dfcea9d5733509e192a4787b4cbef73d1` | P2 and provider gates | Engineer A + Platform/Security | Implemented / #196 |
| P4  | Active Members create immutable CPL-edited versions with lineage and CAS                                     | `feat/a3-company-brain-edits`      | P3 / #196      | `52b5ece52bf600cbeeb8690fdadb12e7d71225dc` | P3                    | Engineer A                     | Implemented / #197 |
| P5  | Monthly research refreshes only machine-owned sections and cannot overwrite edits                            | `feat/a3-company-brain-refresh`    | P4 / #197      | `f74b0f2bf837e47910f42e00f4d930b9e7c0758f` | P4                    | Engineer A + Platform          | Implemented / #200 |
| P6  | Full synthetic journey, operational docs, and current-boundary statements are evidenced                      | `test/a3-company-brain-journey`    | P5 / #200      | `a831e4e86870ec394ba6ec19da84672b19fd19a9` | P5                    | Engineer A + QA/Platform       | Implemented / #207 |

Every PR targets its immediate predecessor. Before cutting a successor, update
this table with the predecessor's full 40-character head SHA, re-run
`git status --short --branch`, inspect the complete diff against that base,
and revalidate any A2/B/shared-seam changes. No fan-out is planned because the
migration, generated Prisma projection, workflow route, Company route, and
message catalogue are shared choke points.

## Concurrency and conflict map

| Path or resource                                                                                                                     | Writers/users                    | Conflict or side effect                                   | Coordination rule                                                                                                                                 | Owner                         |
| ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `supabase/migrations/**`, schema-compatibility/foundation pgTAP, local Supabase, Docker                                              | P1, P2, P4, P5, P6 and B #188    | Ordered DDL, compatibility floors, and destructive resets | Rebase after #188; one migration writer and one foundation lane at a time; announce/reset only disposable local project                           | Slice owner                   |
| `packages/database/prisma/schema.prisma`, generated client, and schema compatibility                                                 | P1, P2, P4, P5 and B #188        | Generated/shared projection and revision conflicts        | Rebase immediately; edit source projection only, regenerate through repository command; update the combined revision rather than overwriting #188 | Engineer A + active DB owner  |
| `apps/workflows/src/app/api/inngest/route.ts`                                                                                        | P3, P5 and possible B dispatcher | Registration merge conflict can expose wrong event        | A owns A3 registrations; B review after rebase; never resolve by making allowlist generic                                                         | Engineer A                    |
| A2/shared outbox SQL/repository/workflows                                                                                            | Regression-only in P1/P6; B #188 | Caller-selected dispatch could claim foreign events       | A3 never calls the generic surface; rebase after #188 and require exact A2/A3/B list-isolation tests before P1                                    | A2 owner + Engineer B         |
| `packages/contracts/src/{index,outbox-events}.ts`, tests, and `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`                            | A3 P0/P1/P3 and B #184/#188      | Concurrent event-registry/export/dispatch changes         | Rebase after both; preserve each exact schema; add Company tests without editing B event semantics                                                | Engineer A + Engineer B       |
| Shared package barrels, `packages/testkit`, `packages/integrations` config/tests, and `pnpm-lock.yaml`                               | A3 P1/P3 and B #182/#183/#186    | Mechanical conflicts can hide dependency leakage          | Let active B owners land/rebase their paths; A3 adds narrow public exports and proves production cannot reach testkit                             | Package owner for active PR   |
| Runtime config, deploy/environment/operations docs, workflow route tests, root `AGENTS.md`, and `README.md`                          | A3 P0/P3/P6 and B #185/#187      | Secret-boundary or registered-function count conflicts    | Never inspect/copy `.env*` values; rebase after the active B stack and update counts/docs from the combined registered route                      | Platform + active slice owner |
| Company route, `company-page-data.ts`, old stored/fixture screens, new live shell/server slot/client island/panel, and fixture index | P2/P6 and B page work            | Shared composition/loader conflict                        | P2 owns the one explicitly listed mechanical extraction/removal/index-link edit; B reviews it; later A work stays under `features/company-brain`  | Engineer A + B reviewer       |
| Existing sending/suppression component/action/application/database/SQL files                                                         | Read/test by P2/P6; B writes     | Behavioral regression or accidental ownership transfer    | A3 does not edit them; the new operations seam only composes them; rebase and rerun focused tests/e2e                                             | Engineer B                    |
| `apps/web/messages/en.json`                                                                                                          | P2/P4/P6 and other UI            | Catalogue conflict                                        | Add `companyBrain` namespace only; rebase before merge                                                                                            | Engineer A                    |
| Ports 54321+, 3000, 3001, 8288 and shared Inngest state                                                                              | P1-P6/local contributors         | Test collision and reset                                  | Reserve/serialize server-backed gates; stop only processes started by the slice                                                                   | Active test owner             |
| OpenAI account/spend/rate limits                                                                                                     | P3/live operations               | Paid calls and external data processing                   | No automated/live smoke without explicit task approval; Platform owns activation and caps                                                         | Platform/OpenAI account owner |
| Hosted databases/workflows                                                                                                           | None authorized by this plan     | Irreversible external mutation                            | Planning/implementation PRs remain local/CI; deployment is a separately approved runbook action                                                   | Release owner                 |

### Handoff contract

- Each slice reports exact base/head SHAs, explicit changed paths, migration
  revision, validation command/results, known failures, external calls (normally
  none), and whether it started/stopped local services.
- The outgoing owner demonstrates the new vertical outcome and all terminal
  states with synthetic evidence. A successor never treats a planned function
  or table as live until merged code/tests prove it.
- Engineer A resolves A3 files and the neutral page seam. Engineer B reviews
  only preservation of sending/suppression ownership; an unresolved semantic
  conflict pauses the page slice instead of redesigning B behavior.
- Database/workflow/browser lanes are serialized. No slice edits or relies on
  the pre-existing local `supabase/config.toml` change.

## Slice details

### P0 — Lock the A3 product, provider, and ownership contracts

**Objective:** Turn this Draft into an approved implementation contract before
schema/provider choices become costly.

**Base branch/PR:** `main`

**Base SHA:** `78226fcea6791eefa54cb0ac943707f4be1cc52c`

**Depends on:** N/A

**Exact scope and likely files/packages:**

- `docs/plans/a3-company-brain.md` — resolve the open decisions and mark
  accepted contracts.
- `docs/PRD.md` and `docs/BUILD_PLAN.md` — separate initial OpenAI web
  research/placeholder logos from future Crunchbase, and sequence monthly
  machine-only refresh.
- `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` and
  `docs/INTEGRATION_API_READINESS.md` — record the singleton A3 lane and
  commercial gates as target, not live.
- `docs/plans/sending-infrastructure-completion.md` only with Engineer B
  concurrence, or a cross-link in this plan, to flag its stale dispatcher
  premise without changing its scope.

**Must not touch:** product code, SQL/Prisma, event payload schema, A2
dispatcher, B components/functions/tables/plans without B approval, env files,
hosted systems, or credentials.

**Contracts introduced or consumed:** consumes the existing Company v1 event,
ADRs, A1 durable intent, A2 safety precedent, and official dated OpenAI
capabilities. Locks output schema v1, persistence schema v2, 30-second/four-tool
budget, source policy, one-AI-run-per-provider-execution-attempt accounting,
exact job/outbox/run idempotency formulas, terminal-state mapping, ownership matrix,
ten-minute preclaim recovery grace, pre-migration backlog/prompt-collision
policy, action-by-slice activation, and Crunchbase non-goal.

**Detailed implementation steps:**

1. Product owner confirms the five labels, explicit-unknown UX, CPL edit
   attribution, and whether all active Members remain Company-visible.
2. Security/Privacy confirms public-web research with minimum Company identity,
   normalized citation retention, OpenAI data controls, and no raw-page storage.
3. Platform/OpenAI account owner confirms model/tool access, spend/rate caps,
   and the credit-versus-rate error policy without making a real call.
4. Engineer B reviews only the page slots and dispatcher non-interference.
   Reconcile the then-current #180/#182–#188 merge state and assign each shared
   migration, compatibility floor, barrel, event contract, config,
   workflow-test, lockfile, and documentation edit to one PR owner. Lock a
   jointly reviewed dispatch matrix: A2 caller = exact two Role Brain events;
   A3 caller = exact Company event through a no-list port; B caller = only its
   owned events. Do not make A3 depend on an unmerged B contract.
5. Database/application reviewers approve leased job claims, schema-v1
   compatibility, stable lineage, checksums, per-execution-attempt usage/cost
   provenance, exact relational/job metadata checks, event/run registration,
   preclaim recovery grace, replay keys, refresh CAS, and the aggregate-only
   duplicate/prompt/old-intent preflight that must precede the migration.
6. Reconcile canonical documents, add tracking links/owners, and mark this plan
   Active only after all blocking decisions close.

**Acceptance criteria:**

- [x] No open P1-blocking product/security/provider/database decision remains.
- [x] Canonical docs distinguish checked current behavior from this target and
      do not claim Crunchbase, a worker, or the Company page is live.
- [ ] Engineer B signs off that A3 treats the reviewed operations server
      slot/client island as opaque: it may mount the existing projection and
      components but does not interpret, mutate, redesign, or event-consume B
      contracts.
- [x] The open B stack has either merged or has an explicit shared-file handoff;
      every registered B application dispatcher list demonstrably excludes the
      Company/A2 events, and A3 still excludes both registered role-sending
      events.
- [x] Draft #188 is resolved explicitly: if unmerged, current hard pins remain;
      if merged, A3 does not call the generic SQL, the A2 application still
      supplies its exact pair, every B caller excludes A2/Company, and the A3
      capability-specific port exposes no event-list argument. Otherwise P1 is
      paused for the A2/B owners and product direction.
- [x] All named model/tool/error assumptions remain linked to official OpenAI
      material with a 2026-09-02 verification date.

**Failure-path requirements:** If public-web data processing, model/tool entitlement,
Company visibility, or source-retention terms are rejected, stop before P1 and
revise the contract. Do not substitute Crunchbase or broaden B scope.

**Exact validation commands:**

- `node --version && pnpm --version` — must report 24.19.0 and 11.24.0.
- `pnpm exec prettier --check docs/plans/a3-company-brain.md docs/PRD.md docs/BUILD_PLAN.md docs/INNGEST_AND_INTEGRATION_CONTRACTS.md docs/INTEGRATION_API_READINESS.md`
- `git diff --check`
- `rg -n "company-brain|Company Brain|Crunchbase|dispatch" README.md docs AGENTS.md`
  followed by manual verification of changed links, paths, status claims, and
  B wording.

**Suggested branch:** `docs/a3-company-brain-contract`

**Rollback:** Revert only the documentation PR. No runtime/data state exists.

**Handoff:** Approved decisions, exact P0 head SHA, changed-doc list, reviewers,
and any future Crunchbase tracking item.

### P1 — Complete durable Company Brain generation with a fake provider

**Objective:** Make the already queued Company intent executable end to end in
local/CI—from Company event through a Company-only dispatcher to one immutable,
source-grounded Brain—without a paid provider.

**Base branch/PR:** `main` (P0 accepted by execution direction)

**Base SHA:** `067967f023c2db3abdae2e063818226bdee14be0`

**Depends on:** P0

**Status/head:** Implemented in #191; reconciled head
`9e477d758fbf65e32f4e6512238303e55a9d93ac`.

**Exact scope and likely files/packages:**

- One forward `supabase/migrations/<timestamp>_activate_company_brain_generation.sql`
  plus `supabase/tests/<next>_company_brain_generation.test.sql`.
- `packages/database/prisma/schema.prisma`, schema revision/compatibility and
  seed projections.
- New Company Brain modules/tests/exports in `@provena/contracts`,
  `@provena/domain`, `@provena/application`, `@provena/database`, and
  `@provena/testkit`.
- `apps/workflows/src/inngest/company-brain-outbox-dispatcher.ts`,
  `apps/workflows/src/inngest/generate-company-brain.ts`, injected function
  composition, focused tests, and the test-only Company Brain harness. The
  production Inngest route is deliberately unchanged in P1.
- The fake research adapter lives behind the application port in
  testkit/test-only composition; it is never a production fallback or
  environment-selected runtime adapter.

**Must not touch:** Company web route/components/messages, existing A1 create
function/event payload, A2 dispatcher SQL/repository/functions, A2 Role Brain
logic, B schemas/events/components/providers, suppression, sending, Slack,
Outreach, #188's generic/shared claim API, `company_profile_facts`, Crunchbase,
or hosted config.

**Contracts introduced or consumed:** consumes exact
`provena/company-brain.generate.requested.v1`; introduces strict research
schema v1, Company domain invariants/checksum format, persistence schema v2,
generation/repository ports, Company-only outbox functions, leased/fenced job
functions, active prompt v1, and safe outcome/error enums.
If #188 has merged, P1 consumes only its resulting current schema revision and
registered event names for negative tests; it does not consume its generic
dispatch port.

**Detailed implementation steps:**

1. Implement and exercise locally/CI metadata-only preflight queries for
   duplicate active A3 jobs, duplicate non-null Company-version AI run IDs,
   invalid historical status/A1 job-event shapes, old Company outbox
   counts/ages, and prompt capability/version/active collisions. Accept an
   existing prompt row only on exact approved prompt/schema hashes plus
   provider/model/active metadata. Stop on ambiguity or mismatch; do not print
   Company/prompt/schema content or select a survivor. Hosted execution belongs
   only to the later approved release runbook.
   First rebase onto the resolved #184/#188 state and verify the P0 dispatch
   matrix; stop before migration if any registered B/generic application caller
   is configured to include the Company event.
2. Add schema-v2-compatible columns/constraints/indexes, exact relational/job
   metadata checks/triggers, idempotent active prompt seed, AI-run/job
   uniqueness, lease/workflow-event fields, and immutable/checksum/source
   guards. Backfill only validated mutable A1 job metadata while preserving its
   input/keys/status; narrowly permit the exact legacy null-metadata shape for
   Companies that A1 creates after migration. Registration must initialize
   that row from the exact delivered matching event under lock, while the
   preclaim sweep may initialize it only from a unique matching succeeded,
   published outbox row. Grandfather schema-v1 Brain rows without rewriting
   them. The migration repeats the preflight and aborts with counts before
   index or prompt creation.
3. Implement worker protected functions, the expired-lease recover/requeue
   function, and the singleton outbox claim/mark/fail trio with
   ownership/grants/default-deny/audit/operator-task posture. Its direct
   24-hour expiry branch must fail the linked pending job and open the task in
   the same transaction; recovery must append at most one job-derived outbox
   row per abandoned execution and preserve the database call cap.
   The Company database/application port accepts no event-name list and never
   delegates to `private.claim_outbox_events`, even if #188 exists.
4. Add fixed contracts/domain normalization, URL/source grounding, parity
   checksums, coverage derivation, database-derived requested-section decoding,
   and fake full/partial/empty/error responses.
5. Implement application orchestration and strict database adapters. Ensure the
   claim transaction finishes before the research port is invoked.
6. Add the Company dispatcher/generator factory with the exact concurrency,
   retry, sensitive-step, failure, and logging contracts. Exercise both through
   the test-only harness; do not register either in the production Inngest
   route.
7. Extend seed data with a schema-v2 synthetic example while retaining a
   schema-v1 compatibility fixture.
8. Prove mixed-event non-interference, direct old-row expiry propagation,
   expired-orphan recovery requeue/cap behavior,
   older-final-callback/replacement-run fencing, replay, crash/lease recovery,
   and immutable atomic completion from SQL through workflow tests.
9. Update database/Supabase/Inngest architecture docs to describe the additive
   functions and test-only composition while keeping the root/README statement
   that no production Company consumer is registered.

**Acceptance criteria:**

- [x] An inline-created synthetic Company's existing event produces one current
      immutable Brain with exact five-section coverage, per-item sources,
      prompt/model/schema provenance, one AI run in the no-retry happy path,
      and a succeeded job; forced retries create one preserved AI run per
      provider execution attempt, and every actual network request maps to one
      of those runs.
- [x] A synthetic inline Company created after the migration—without changing
      A1's protected-function signature, payload, or replay input—has its exact
      legacy-null job metadata initialized during registration and completes
      through the fake provider. The preclaim alternative accepts only a
      unique exact `succeeded`/published outbox match.
- [x] Partial and all-unknown valid fake results persist successfully; invalid
      or unsupported facts persist no version.
- [x] Duplicate delivery, duplicate claim, expired lease reclaim, late
      completion, completion transaction retry, and succeeded replay create at
      most one version.
- [x] A workflow that stops after claiming cannot strand the job: after lease
      expiry the Company-only sweep appends one recovery event below the
      database execution cap, while a capped orphan dead-letters visibly; an
      old run/callback cannot affect the replacement claim.
- [x] An expected `succeeded`/published event that never registers a run gets exactly one fenced
      preclaim recovery after the fixed grace, then terminalizes visibly; a
      delayed original delivery cannot displace the expected recovery event.
- [x] Missing/incompatible prompt metadata fails the job with no AI run/call,
      and every claimed success or failure records response/usage/tool metadata
      with explicit unknown semantics.
- [x] Existing A2 generation/diff writes retain their prior token persistence
      and interpretation with null legacy/unclassified usage/cost
      discriminators; only A3-attached runs require explicit values.
- [x] P1's production route still consumes no Company event. Its test harness
      runs the real function definitions with an explicit fake, and production
      dependency/bundle tests prove `@provena/testkit` is unreachable.
- [x] A3/A2/B mixed outbox rows prove exact claimant isolation in SQL and
      TypeScript.
- [x] Against the post-rebase event registry, production import/API tests prove
      the Company port has no caller-selectable list, cannot reach generic
      claim/mark/fail functions, and cannot claim the two A2 or any B event;
      A2's production caller remains its exact pair.
- [x] A >24-hour Company row is dead-lettered by the claim sweep and its exact
      linked pending job/task transition occurs atomically; an older final
      callback cannot affect a newer nonexpired claim.
- [x] Default deny, grants, Prisma/schema revision, seed, and redacted
      log/audit/operator-task tests pass.

**Failure-path requirements:** Cover malformed event, job/event/Company
mismatch, nonexpired busy claim, expired claim, permanent and transient fake
errors, invalid JSON/coverage/sources/checksum, missing/colliding prompt,
DB failure before first registration and after research, a post-migration A1
job with null A3 metadata, succeeded/published preclaim orphan, dispatcher
exhaustion, Inngest `onFailure`, and archived/inactive Company. Assert no
content in errors/log snapshots, no unknown usage is misreported as
zero-cost/zero-use, and A2 usage/token behavior is unchanged.

**Exact validation commands:**

- `node --version && pnpm --version`
- `pnpm --filter @provena/contracts exec vitest run test/company-brain-research.test.ts test/outbox-events.test.ts`
- `pnpm --filter @provena/domain exec vitest run test/company-brain.test.ts`
- `pnpm --filter @provena/application exec vitest run test/company-brain-generation.test.ts`
- `pnpm --filter @provena/database exec vitest run test/company-brain-generation-repository.test.ts test/company-brain-outbox-repository.test.ts`
- `pnpm --filter @provena/workflows exec vitest run src/inngest/company-brain-outbox-dispatcher.test.ts src/inngest/generate-company-brain.test.ts`
- `pnpm check`
- `pnpm check:foundation`

**Suggested branch:** `feat/a3-company-brain-generation`

**Rollback:** P1 has no production route registration to disable, so Company
rows remain queued as before. Ship a forward migration only if a
constraint/function defect needs correction. Never drop immutable versions or
remove additive columns. Terminalize only specifically identified local/hosted
jobs through an approved runbook, never bulk SQL by assumption.

**Handoff:** P1 head SHA, migration/revision, protected/public export inventory,
fake scenario catalogue, mixed-event proof, gate results, and known old-outbox
counts/status policy.

### P2 — Render the persisted Company page and Roles

**Objective:** Replace stored-Company fixture truth with live Company identity,
read-only Brain/job/provenance states, and an A-owned Roles mini-table while
preserving B's live operations islands.

**Base branch/PR:** `feat/a3-company-brain-generation` / #191

**Base SHA:** `9e477d758fbf65e32f4e6512238303e55a9d93ac`

**Depends on:** P1

**Status/head:** Implemented in #193; reconciled head
`2d7c970dfcea9d5733509e192a4787b4cbef73d1`.

**Exact scope and likely files/packages:**

- One forward migration/pgTAP file for A-owned
  `private.load_company_identity`, active-Member Brain state, and
  Company-scoped Roles reads.
- Strict identity/Brain/roles read use cases and adapters under
  `@provena/application` and `@provena/database`.
- `apps/web/src/features/company-brain/**`,
  `apps/web/src/features/companies/components/company-live-page.tsx`,
  `apps/web/src/features/companies/components/company-operations-slot.tsx`,
  `apps/web/src/features/companies/components/company-operations-island.tsx`,
  `apps/web/src/features/companies/components/company-operations-panel.tsx`,
  the stored Company route/data files named below, `companies-screen.tsx`,
  `apps/web/messages/en.json`, tests, and Company Playwright specs. Delete the
  superseded fixture-detail screens/tests once the operations seam is
  extracted.
- Read the current nested web `AGENTS.md` and relevant installed Next.js
  App Router/data-fetching/error-handling guides before editing.

**Must not touch:** sending/suppression component semantics or action contract,
B SQL/application/database modules, generic Roles dashboard contract, provider
adapter, edit/refresh mutations, A2, Slack, Outreach, or hosted systems. The
only B-owned code movement allowed is the B-reviewed mechanical server-slot,
client-island, and presentational-panel extraction; if that review is
unavailable, stop P2. The existing sending/suppression component, action,
application, database, and SQL files remain untouched.

**Contracts introduced or consumed:** consumes P1 persisted states; introduces
active-Member identity/state/roles protected reads, exact view models, an async
server operations slot plus opaque client-island contract, Company live-page
slot props, localization keys, and route outcome mapping. It introduces no
Brain mutation or Server Action.

**Detailed implementation steps:**

1. Add the three protected reads with active-pair and exact Company scope,
   strict grants, and pgTAP denial/not-found/malformed-result coverage.
   `load_company_identity` reads only `app.companies`; it does not consume the
   B-owned overview/sending functions.
2. Implement strict read adapters and view-state derivation without querying B
   data or filtering the capped global Roles projection.
3. Edit
   `apps/web/src/app/(workspace)/companies/[companyId]/page.tsx` to resolve
   the new A-owned Company identity projection and render the neutral shell
   with three async Suspense/error slots. It no longer imports
   `CompanyScreen` or maps not-found/unavailable to fixtures.
4. Split `apps/web/src/features/companies/company-page-data.ts`: the existing
   B-backed domains/suppressions loader becomes the operations-slot loader,
   while a new narrow identity loader calls `load_company_identity`.
   Projection results are separate discriminated unions, never one
   all-or-nothing aggregate.
5. Add async server `company-operations-slot.tsx` to own the B projection and
   local fallback. Replace `company-stored-screen.tsx` with the opaque client
   `company-operations-island.tsx`, moving its exact
   `useActionState`/`useTransition`/FormData adapter, and extract the unchanged
   lower operations-panel composition from `company-screen.tsx`. Once the live
   route and island own all consumers, delete `company-screen.tsx`,
   `company-stored-screen.tsx`, and the obsolete fixture-detail test instead
   of retaining an unreachable fixture route.
6. Build the persisted header (name, lifecycle, deterministic initials,
   omitted/disabled identity Edit), both-axis Brain states, schema-v1
   `legacy_unverified` treatment, expired-lease retrying/stalled treatment,
   per-item source disclosures, origin labels, safe links, live Roles links,
   and isolated fallbacks using existing primitives. P2 contains no Start,
   Retry, Edit, or Refresh form; localized copy says research actions become
   available only with the A3 consumer release.
7. Keep the still-fixture Companies index explicitly separate from the live
   detail route: remove links/buttons from deterministic Warp/Nimbus preview
   rows, label them as preview data, and add a regression test. Do not seed
   fake production Companies or turn the index into an unplanned live list.
8. Preserve existing B component props/action behavior, add focused contract
   regressions, and verify desktop/mobile, keyboard, focus, contrast, and
   reduced-motion behavior.
9. Add synthetic component/Playwright paths for pending, nonexpired processing,
   expired-processing retrying, full, partial, empty, failed/dead-letter,
   unavailable, not-found, rootless not-started, and schema-v1
   legacy-unverified states.
10. Update root `AGENTS.md` and `README.md` for the now-live persisted
    Company page while stating that Company research consumption remains
    unregistered until P3.

**Acceptance criteria:**

- [x] Reload shows the same persisted Company/Brain/sources/job state; no stored
      Company can display Warp or other fixture facts.
- [x] Every supported/unknown, machine/CPL/mixed, expired-lease, and
      legacy-unverified state is explicit and localized; schema-v1 content says
      sources unavailable and internal/provider details are absent.
- [x] P2 exports no Brain mutation/Server Action and renders no working
      Start/Retry/Edit/Refresh control before a production Company consumer is
      registered.
- [x] Roles are exact Company-scoped persisted rows with links and no B-derived
      health/activity.
- [x] A Brain/roles failure leaves B operations visible, and a B read failure
      leaves Brain/roles truthful.
- [x] The live header uses persisted name/status and deterministic initials and
      contains no working identity Edit affordance.
- [x] Existing sending-register and suppression component/action/browser
      behavior passes unchanged at desktop and mobile widths.
- [x] Superseded fixture-detail files are removed, and the deterministic
      Companies preview no longer links Warp/Nimbus identifiers into the live
      persisted route.

**Failure-path requirements:** Inactive/revoked Member, wrong Company/Brain/job
ID, identity not-found/forbidden, unavailable database, malformed identity or
Brain projection, unsafe source URL, expired processing lease, schema-v1
boolean coverage/no sources, Roles projection failure, and independent B
projection failure or mismatched returned Company ID.

**Exact validation commands:**

- `node --version && pnpm --version`
- `pnpm --filter @provena/application exec vitest run test/company-brain.test.ts`
- `pnpm --filter @provena/database exec vitest run test/company-brain-repository.test.ts`
- `pnpm --filter @provena/web exec vitest run src/features/company-brain src/features/companies/components/company-live-page.test.tsx src/features/companies/components/company-operations-slot.test.tsx src/features/companies/components/companies-screen.test.tsx`
- `pnpm check`
- `pnpm check:foundation`
- `pnpm test:e2e`

**Suggested branch:** `feat/a3-company-page`

**Rollback:** A forward web release may hide the new read-only A panel while
leaving P1 data/workflows and B components intact. Do not restore a fixture as
stored truth or make preview rows navigate to it. Protected read
functions/additive schema remain for compatibility; correct them forward if
defective.

**Handoff:** P2 head SHA, route/slot contract, screenshots at agreed desktop and
mobile widths, accessibility evidence, proof that mutation actions are absent,
B-owner review, and exact browser/foundation results.

### P3 — Activate bounded OpenAI web research

**Objective:** Replace the unavailable production research port with a
strictly bounded OpenAI Responses/web-search adapter in explicitly approved
live configuration, and enable replay-safe Start/Retry recovery in the same
release that registers the consumer, while keeping all tests deterministic.

**Base branch/PR:** `feat/a3-company-page` / #193

**Base SHA:** `2d7c970dfcea9d5733509e192a4787b4cbef73d1`

**Depends on:** P2 plus P0 provider/privacy/account gates

**Status/head:** Implemented in #196; reconciled head
`52b5ece52bf600cbeeb8690fdadb12e7d71225dc`. Account/privacy approval and
hosted activation remain separate release gates; neither was performed by the
implementation PR.

**Exact scope and likely files/packages:**

- `packages/integrations/src/company-brain/openai-company-brain.ts`, public
  export, adapter contract tests, and application composition.
- `packages/config` workflow-only schema if `OPENAI_API_KEY` access needs a
  reviewed Company capability projection; do not duplicate the secret.
- Workflow dependency composition/tests, first production route registration
  for the exact A3 dispatcher/generator, environment examples/docs, and a
  prompt provenance migration only if approved P1 prompt/model/schema needs an
  append-only successor.
- One forward migration/pgTAP file plus application/database/web modules for
  `private.start_company_brain_generation`,
  `private.retry_company_brain_generation`, their active-Member Server Actions,
  route-authorization inventory, localized controls, and idempotency tests.
- Synthetic evaluation fixtures and a documented, separately authorized manual
  live smoke procedure.

**Must not touch:** Company content/layout/roles or B operations semantics,
Crunchbase, A2 adapter behavior, generic dispatcher, B providers/events/data,
browser/env secret exposure, raw page storage, real paid calls in tests/CI, or
hosted configuration/deployment. The only web behavior change is adding the
P3 Start/Retry controls and their localized states under the A-owned subtree.

**Contracts introduced or consumed:** implements P1's
`CompanyBrainResearchPort`; consumes OpenAI Responses/web-search/Structured
Outputs contract dated 2026-09-02; emits only the fixed result/source/usage or
allowlisted error union. It also activates the already specified
generation-start/retry SQL, idempotency, use-case, Server Action, and UI
contracts; it introduces no runtime feature flag.

**Detailed implementation steps:**

1. Implement the exact request: pinned prompt model, one foreground response,
   only web search, required tool, maximum four calls, included consulted
   sources, strict schema, 4,000 output tokens, low reasoning, `store: false`,
   30-second abort/timeout, and SDK retries zero.
2. Parse completed/error/incomplete/refusal paths before strict output parsing;
   extract all completed consulted sources and cross-validate every citation.
3. Map structured OpenAI status/code into the reviewed terminal/retryable
   taxonomy, specifically separating credit/spend/usage exhaustion from true
   rate pressure. Sanitize unknown errors at the boundary.
4. Wire only validated live workflow configuration; tests inject fake sender.
   Missing configuration selects a controlled no-call adapter whose result is
   persisted as the terminal `configuration_unavailable` research failure.
5. Add the active-pair protected legacy-start and initial-failure-retry
   commands, strict adapters/use cases, A-owned Server Actions, authorization
   inventory entries, and localized controls. Replay returns the original
   IDs; a crafted action cannot queue refresh or resurrect a terminal row.
6. Register exactly the A3 dispatcher/generator in the production Inngest route
   in the same deployable PR that renders Start/Retry, after singleton
   allowlist tests are in place. There is no action/readiness flag to drift.
   Hosted release remains gated by the pre-migration/backlog/account rollout
   checks.
7. Add request snapshots, error/source adversarial tests, unexpected-network
   guards, aggregate telemetry tests, and an evaluation set covering ambiguous,
   sparse, similarly named, and source-conflicting synthetic Companies.
8. Document account/model/tool/spend/data-control prerequisites. Update
   `README.md` and root `AGENTS.md` to say Company consumption is live only
   when this registration actually lands. Execute no manual live smoke under
   this implementation authority.

**Acceptance criteria:**

- [x] Adapter request and response handling match the fixed contract and
      official capabilities; extra tools/background/storage are impossible.
- [x] Every persisted machine item cites an HTTPS URL actually returned in the
      completed search-call source set.
- [x] Successful and failed provider responses retain only bounded response,
      usage-known/token, and tool-count metadata; no-response failures remain
      explicitly unknown rather than looking free.
- [x] Refusal, timeout, credits, true rate limit, auth, permission, incomplete,
      5xx/network, invalid output, and invalid sources reach the correct durable
      UI state without content leakage.
- [x] Start/Retry exists only with the registered A3 route, re-establishes
      active-Member standing, appends one replay-safe logical job/outbox, and
      cannot be used for a completed Brain, active successor, or refresh.
- [x] CI/local run with no `OPENAI_API_KEY`, no network, and no credits.
- [x] A separately authorized live smoke procedure has explicit spend cap,
      synthetic Company, redacted evidence, and abort criteria; the PR itself
      does not execute it.

**Failure-path requirements:** Abort race, SDK timeout, multiple/absent search
calls, partial tool result, model refusal beside output, unrecognized response
item, unsafe/credentialed/private-literal URL, source normalization collision,
truncated JSON, 429 subtype ambiguity, thrown non-Error values, revoked actor,
duplicate/different-hash idempotency, active successor, and retry misuse.

**Exact validation commands:**

- `node --version && pnpm --version`
- `pnpm --filter @provena/integrations exec vitest run test/openai-company-brain.test.ts`
- `pnpm --filter @provena/application exec vitest run test/company-brain-generation.test.ts`
- `pnpm --filter @provena/database exec vitest run test/company-brain-recovery-repository.test.ts`
- `pnpm --filter @provena/workflows exec vitest run src/inngest/generate-company-brain.test.ts`
- `pnpm --filter @provena/web exec vitest run src/features/company-brain src/lib/auth/route-authorization-policy.test.ts`
- `pnpm check`
- `pnpm check:foundation`
- `pnpm test:e2e`

**Suggested branch:** `feat/a3-openai-web-research`

**Rollback:** Remove the A3 dispatcher/generator registration in a forward
workflow release and publish the documented pause, so unclaimed/new intent
remains pending rather than being consumed by a no-call adapter. A
request already claimed when configuration fails retains its truthful terminal
configuration state and may be retried after restoration. Do not switch to a
fake or delete intent. Previously persisted versions/sources remain readable;
prompt rows and migrations remain append-only. The same forward web release
must omit Start/Retry while the route is unregistered so operators cannot add
known-undrainable work.

**Handoff:** P3 head SHA, request/error contract fixtures, no-network proof,
approved account/data controls, observable metrics, and separately owned live
activation procedure, plus recovery-action authorization/idempotency evidence.

### P4 — Add immutable CPL edits and provenance

**Objective:** Let an active Member edit or clear any current Company Brain
section while preserving exact history, evidence lineage, authorship, and
concurrent changes.

**Base branch/PR:** `feat/a3-openai-web-research` / #196

**Base SHA:** `52b5ece52bf600cbeeb8690fdadb12e7d71225dc`

**Depends on:** P3

**Status/head:** Implemented in #197; reconciled head
`f74b0f2bf837e47910f42e00f4d930b9e7c0758f`.

**Exact scope and likely files/packages:**

- One forward migration/pgTAP file for
  `private.edit_company_brain`, schema-v2 edit guards, idempotency, audit, and
  any additive lineage constraint not safely enabled in P1.
- Edit snapshot/CAS use case, domain lineage/checksum logic, and database
  adapter/tests in `@provena/domain`, `@provena/application`, and
  `@provena/database`.
- Section editor components/actions/tests under
  `apps/web/src/features/company-brain/**`,
  `apps/web/src/lib/auth/route-authorization-policy.test.ts`, and
  `companyBrain` message keys.

**Must not touch:** B page/components/functions, provider request/prompt,
dispatcher/retry policy, Role Brain approval/edit logic, Company lifecycle,
Roles table semantics, Crunchbase, or hosted services.

**Contracts introduced or consumed:** consumes P1 schema-v2 lineage and P2 view
model; introduces exact complete edit snapshot, expected version/lock,
idempotency key, section edit-reason/source-drop rules, no-op/conflict outcomes,
and human version provenance.

**Detailed implementation steps:**

1. Define a strict runtime edit schema with all five sections, section-specific
   caps, stable current-item references, normalized prose, explicit coverage,
   and a bounded reason for every changed section. The client cannot submit or
   reattach source IDs; server comparison alone determines which byte-for-byte
   unchanged machine items retain sources.
2. Implement domain comparison: byte/canonically unchanged sections copy item
   and source lineage; changed/new items link parents where applicable, become
   human-authored, and carry no citations; untouched schema-v1 items retain the
   `legacy_unverified` label; cleared/modified sections remain explicitly
   CPL-owned.
3. Implement one protected transaction that locks root/current version,
   verifies active pair/Company scope and both CAS operands, revalidates every
   item/source reference, rejects no-op, inserts one complete immutable version,
   bumps pointer/lock, records idempotency, and emits a redacted audit.
4. Add the application/database action and section editor with draft
   preservation, save/cancel/loading/error/conflict states, accessible list
   controls, counters, focus, and live-region behavior.
5. Add the Server Action module to the reviewed route authorization inventory
   and prove every exported action calls `requireActiveMember`.
6. Update root `AGENTS.md`/README current-boundary text when editing is live.
7. Prove replay, conflict, source noninheritance, edit-reason requirement,
   immutable prior versions, and reload at domain/SQL/component/browser layers.

**Acceptance criteria:**

- [x] One successful changed snapshot creates exactly one immutable
      human-authored version and preserves the prior version.
- [x] Unchanged facts retain lineage/sources; changed prose is clearly
      CPL-edited and cannot display an old source as if it still supports it.
- [x] Every addition/change/delete/reorder/clear has a durable bounded section
      reason; changed/new items have no inherited citation, and neither reason
      nor content appears in logs/audit payloads.
- [x] Replayed idempotency returns the original result, a no-op creates
      nothing, and stale version/lock creates nothing while preserving the
      browser draft.
- [x] A reload shows identical content, section provenance, author-safe label,
      sources, and current version.

**Failure-path requirements:** Revoked/inactive actor, cross-Company IDs,
missing/duplicate item keys, stale/foreign parent or source, invalid coverage,
caps/blank text, missing edit reason, client-attempted source attachment,
no-op, duplicate idempotency with different
input, DB failure, and concurrent refresh/human save.

**Exact validation commands:**

- `node --version && pnpm --version`
- `pnpm --filter @provena/domain exec vitest run test/company-brain-edit.test.ts`
- `pnpm --filter @provena/application exec vitest run test/company-brain-edit.test.ts`
- `pnpm --filter @provena/database exec vitest run test/company-brain-edit-repository.test.ts`
- `pnpm --filter @provena/web exec vitest run src/features/company-brain/components/company-brain-editor.test.tsx`
- `pnpm --filter @provena/web exec vitest run src/lib/auth/route-authorization-policy.test.ts`
- `pnpm check`
- `pnpm check:foundation`
- `pnpm test:e2e`

**Suggested branch:** `feat/a3-company-brain-edits`

**Rollback:** Hide/disable the edit action in a forward web release while
retaining every immutable version and read projection. Correct SQL forward;
never reset the pointer to an older version or delete authored history as
rollback.

**Handoff:** P4 head SHA, edit schema/lineage examples, CAS/idempotency proof,
accessibility screenshots/evidence, audit redaction proof, and gate results.

### P5 — Refresh machine research without overwriting people

**Objective:** Enqueue bounded monthly web research and atomically update only
still-machine-owned sections against the exact version that was researched.

**Base branch/PR:** `feat/a3-company-brain-edits` / #197

**Base SHA:** `f74b0f2bf837e47910f42e00f4d930b9e7c0758f`

**Depends on:** P4

**Status/head:** Implemented in #200; reconciled head
`a831e4e86870ec394ba6ec19da84672b19fd19a9`.

**Exact scope and likely files/packages:**

- One forward migration/pgTAP file for due selection, monthly bucket
  idempotency, activation/validation of P1's dormant nullable refresh metadata,
  completion merge rules, and `private.request_company_brain_refresh`.
- Refresh/retry domain/application/database ports, web action/view model, and
  tests, including the reviewed Server Action inventory.
- `apps/workflows/src/inngest/refresh-company-brains.ts`, registration, and
  focused workflow tests.
- Read-only due/research status copy under the existing A feature subtree and
  operations/runbook documentation.

**Must not touch:** Crunchbase, B data/providers/campaigns/schedules, human
section content, A2 Role Brain diff scheduler, Company create, generic
dispatcher, or hosted schedules/deployment.

**Contracts introduced or consumed:** consumes the existing Company event, P3
provider port, and the nullable trigger/base/bucket columns installed by P1;
introduces the daily due-enqueue function, monthly bucket key, writes/checks for
those dormant fields, manual due/failed/stale refresh command, explicit
`manual_legacy_reresearch`, conservative per-section merge,
stale/no-eligible outcomes, and refresh telemetry. P5 adds no second copy of
the metadata columns.

**Detailed implementation steps:**

1. Define due date as one calendar month after latest successful machine
   research in database UTC semantics. Select only active Brains with at least
   one machine-owned section, no active job, and no current bucket intent.
2. Add a bounded worker-only enqueue function that atomically creates job and
   Company outbox rows, captures current version/lock, and returns IDs/counts.
   The migration preflights duplicates; it never mutates A1 `input_json`.
3. Add the CAS-protected active-Member refresh command/action. Idle content may
   request refresh only when due; a failed or stale refresh may create a
   successor against the exact then-current version in the same monthly bucket.
   An untouched legacy Brain with no machine timestamp may immediately request
   the separately typed `manual_legacy_reresearch`, bounded to the current UTC
   month. Add the action to the authorization inventory.
4. Reuse the P1 dispatcher/generator. At claim, reload current ownership; if all
   sections are now human-owned, finalize skipped without provider work.
   Scheduled/ordinary refresh skips `legacy_unverified`; only the explicit
   legacy trigger makes untouched legacy sections eligible, while any
   CPL/mixed section remains protected. All-human/no-eligible requests finish
   without an AI run or provider call.
5. Implement completion merge in trusted domain/SQL: preserve all canonical
   CPL-edited/mixed content, provenance, lineage, and citation mappings while
   inserting new version/item/source IDs; replace supported machine sections;
   keep an older supported machine section when the new result is unknown; and
   allow a previously unknown machine section to become supported. If applied
   canonical content and source mappings are unchanged, finalize the run/job as
   `no_change` without inserting a version.
6. Require exact base pointer/lock. A Member edit causes a stale outcome and no
   pointer/version change; do not automatically research against the new
   version.
7. Register the daily scheduler with concurrency 1/batch 25 and add fake-clock,
   duplicate schedule, month-boundary, stale, all-human, partial, and
   noninterference tests.
8. Update root `AGENTS.md`/README and operations/current-status docs when the
   refresh scheduler and action are live.

**Acceptance criteria:**

- [x] Repeated scheduler delivery for a Company/month creates at most one active
      job/outbox; no provider is called by the scheduler.
- [x] A due machine-only Brain refreshes through the same bounded,
      source-grounded generation path and appends one immutable version.
- [x] CPL-edited/mixed sections preserve canonical content, provenance,
      lineage, ordinals, and citation mappings (excluding new row/version/FK
      IDs); a newly unknown result cannot erase an older supported machine
      section.
- [x] Edit-during-research produces a stale terminal outcome with no new
      version/pointer and no retry loop.
- [x] Identical/unknown-only refresh output that applies no content/source
      change succeeds with retained run/usage evidence and no redundant
      version or pointer movement.
- [x] All-human, inactive, not-due, active-job, and already-bucketed Brains
      perform no provider call.
- [x] A failed/stale refresh with an existing current Brain can create one
      replay-safe successor against the new exact base; initial-generation
      retry cannot be misused for it.
- [x] Automatic scheduling skips legacy-unverified content; an explicit Member
      re-research can replace only unedited legacy sections.

**Failure-path requirements:** Duplicate cron/wake, month/time-zone boundary,
large backlog/batch continuation, scheduler crash, job/outbox transaction
failure, edit before claim, edit after provider call, source-invalid refresh,
transient provider exhaustion, failed-refresh manual retry, stale monthly
bucket successor, legacy/CPL mix, archived Company, and late fenced completion.

**Exact validation commands:**

- `node --version && pnpm --version`
- `pnpm --filter @provena/domain exec vitest run test/company-brain-refresh.test.ts`
- `pnpm --filter @provena/application exec vitest run test/company-brain-refresh.test.ts`
- `pnpm --filter @provena/database exec vitest run test/company-brain-refresh-repository.test.ts`
- `pnpm --filter @provena/workflows exec vitest run src/inngest/refresh-company-brains.test.ts src/inngest/generate-company-brain.test.ts`
- `pnpm --filter @provena/web exec vitest run src/features/company-brain src/lib/auth/route-authorization-policy.test.ts`
- `pnpm check`
- `pnpm check:foundation`
- `pnpm test:e2e`

**Suggested branch:** `feat/a3-company-brain-refresh`

**Rollback:** Remove the refresh scheduler registration in a forward workflow
release. Existing pending intents remain durable and must be paused or
terminalized only through the approved recovery command; completed versions and
human ownership remain intact. Never roll back by changing coverage provenance
or deleting refreshed history.

**Handoff:** P5 head SHA, UTC/month semantics, due-query and batch evidence,
human-preservation/stale proof, schedule metrics/alerts, and gate results.

### P6 — Verify the full A3 journey and publish truthful operations

**Objective:** Prove the complete synthetic Company-create-to-research-to-edit-
to-refresh journey, close documentation drift, and hand operators a
forward-only rollout/recovery procedure.

**Base branch/PR:** `feat/a3-company-brain-refresh` / #200

**Base SHA:** `a831e4e86870ec394ba6ec19da84672b19fd19a9`

**Depends on:** P5

**Status/head:** Implemented in #207; the implementation/evidence head
`12a09dd0b78dd2a436da8e527baa4a0b5ecf2f64` passed both required remote
workflows. This documentation-only status update follows that verified head.

**Exact scope and likely files/packages:**

- Cross-package contract/failure test gaps found during final review.
- Company Brain Playwright fixtures/specs and unchanged B
  sending/suppression regression paths.
- Root `AGENTS.md`, `README.md`, A3 Build Plan status, relevant database,
  Supabase, Inngest, readiness, environment, operations, design-handoff build
  notes, and this plan.
- No new product behavior unless a demonstrated acceptance gap requires the
  smallest in-scope correction in the owning prior-slice path.

**Must not touch:** Crunchbase implementation/config, B feature semantics,
generic dispatch, unrelated fixtures/routes, hosted state/deployment, real
Company/provider calls, secrets, or cleanup of another contributor's changes.

**Contracts introduced or consumed:** consumes all P0–P5 contracts; publishes
only verified current-boundary, operational, data-classification, authorization,
rollback, and validation evidence.

**Detailed implementation steps:**

1. Re-read nearest instructions/current Next guides and inspect the complete
   stack diff against P0's actual base, with special focus on authorization,
   scope, PII, sources, retries, leases, provider side effects, migrations,
   accessibility, and B noninterference.
2. Run synthetic Playwright journeys for full/partial/empty, terminal
   failure/manual retry, edit/reload/conflict, and refresh/edit race at relevant
   viewport sizes; inspect rendered states rather than relying on snapshots
   alone.
3. Exercise mixed-event, expired lease, dead-letter/operator recovery,
   schema-v1 compatibility, and no-network/no-secret gates through foundation
   and workflow runtime tests.
4. Update every current-state document only for behavior now evidenced. Add
   exact static error/runbook steps, thresholds/owners, roll-forward recovery,
   and Crunchbase non-activation.
5. Record exact commands/results/SHAs in this plan, recheck status/diff, and
   obtain Engineer B seam and Platform/Security/operations reviews.

**Acceptance criteria:**

- [x] All goal/success measures have local deterministic evidence and every
      failure/recovery state survives reload.
- [x] No test/config requires actual OpenAI/Crunchbase access, real Company
      data, or a paid call.
- [x] A3 claims only its singleton event; A2 still claims only its exact two;
      representative B events remain pending for their owner.
- [x] Stored Company identity/Brain/roles are never replaced by fixture facts,
      and existing sending/suppression journeys remain green.
- [x] Root/README/canonical docs accurately separate live behavior, future
      target, Crunchbase gates, and unexecuted hosted rollout.
- [x] Applicable local gates are green, remote application/database workflows
      are observed when a PR exists, and any unrun check is explicitly recorded.

**Failure-path requirements:** Final review must replay every row in the failure
matrix, including terminal configuration/credits/refusal/validation errors,
publication and generation retry exhaustion, late lease completion, stale
refresh, revoked Member, independent page projection failures, and rollback
pause behavior.

**Exact validation commands, serialized in this order:**

- `node --version && pnpm --version`
- `pnpm check`
- `pnpm check:foundation`
- `pnpm test:e2e`
- `pnpm exec prettier --check AGENTS.md README.md docs`
- `git diff --check`
- `git status --short --branch`

The owner also manually verifies all changed links, path names, commands, status
claims, desktop/mobile rendered states, and complete diff against the actual P0
base. Required application and database CI jobs are observed after PR creation;
a green badge for only one lane is insufficient.

**Suggested branch:** `test/a3-company-brain-journey`

**Rollback:** Documentation/test-only corrections revert normally. If final
evidence exposes unsafe runtime behavior, do not deploy the stack: remove the
A3 dispatcher/generator/refresh registrations in a forward release candidate,
leave durable intent/history intact, and correct the owning slice forward.

**Handoff:** Final stack/base/head SHAs, complete validation table, screenshots,
CI links, no-external-call statement, known residual risks, on-call/runbook
owner, and an explicit declaration that hosted activation/deployment remains a
separate authority.

## Rollout and forward-only recovery

No rollout action is authorized by this plan. The following is the required
sequence for a future, separately approved release:

| Phase                                   | Entry condition                                                                                                  | Action                                                                                                                                                                                                                                                                                                                                                                            | Evidence                                                                                                 | Abort/recovery condition                                                                                     |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 0. Contract/account gate                | P0 decisions closed; OpenAI project/tool/data controls and spend caps approved                                   | Keep runtime unregistered; prepare synthetic evaluation                                                                                                                                                                                                                                                                                                                           | Approval links, no secrets, fake suite green                                                             | Any entitlement/privacy/B ownership issue stops before migration                                             |
| 0b. Metadata preflight/backlog decision | Separately authorized release preparation; read-only aggregate inspection is approved for the exact target       | Before uniqueness/registration, count duplicate active A3 jobs, duplicate version AI-run IDs, invalid A1 job/event relations, old Company job/outbox status/maximum age, and prompt capability/version/active collisions. Compare approved prompt/schema hashes and model metadata only; choose bounded repair, visible dead-letter/manual retry, or stop. Never inspect content. | Sanitized counts/hash-match result, approved repair rule, maximum call budget, named owner               | Any duplicate, prompt mismatch, ambiguous A1 relation, unknown backlog, or missing authority stops migration |
| 1. Compatible database                  | Phase 0b has zero duplicates or an approved forward repair; P1 migration and compatibility reviewed              | Apply additive schema/functions/prompt before application code                                                                                                                                                                                                                                                                                                                    | Revision/drift/pgTAP green; historical v1 rows readable; index preflights repeat cleanly                 | Roll forward a corrective migration; never down-migrate immutable history                                    |
| 2. Read-only page                       | Protected reads available                                                                                        | Release truthful stored Company identity and read states with retry/provider actions disabled if workflow is not registered                                                                                                                                                                                                                                                       | Stored fixtures absent; B islands green                                                                  | Hide A panel/actions forward; keep B page functional                                                         |
| 3. Synthetic workflow exercise          | Disposable non-production database and local/Inngest test harness only                                           | Exercise the real injected dispatcher/generator composition through the test-only fake-provider harness; do not import or register the fake in the production route                                                                                                                                                                                                               | One event/run/version; mixed B events untouched; production import gate green                            | Stop the harness; leave durable intent pending                                                               |
| 4. Live-registration confirmation       | Phase 0b decision is still current; no new duplicate/backlog condition; P3 gates/evaluation/alerts/on-call green | Re-run metadata-only counts and confirm the separately approved canary cohort and call budget                                                                                                                                                                                                                                                                                     | Signed count delta, registration manifest, on-call/runbook                                               | Any drift outside the approved bound stops live registration                                                 |
| 5. Live initial research                | Phase 4 and separate release approval complete                                                                   | Deploy protected recovery commands, then register/verify the A3 dispatcher/generator with live adapter at concurrency 2/per-Company 1, then deploy web Start/Retry; watch a bounded canary cohort                                                                                                                                                                                 | Registered-function health, completion/partial/error/latency/token/tool-call/lease metrics and UI reload | Remove web actions first, then pause A3 registration/provider composition; preserve jobs/data                |
| 6. CPL edits                            | Initial read/generation stable; P4 green                                                                         | Enable edit actions                                                                                                                                                                                                                                                                                                                                                               | CAS/replay/audit/accessibility evidence                                                                  | Disable edit UI forward; retain versions                                                                     |
| 7. Refresh                              | At least one month policy accepted, P5 green, backlog budgeted                                                   | Register daily due-enqueue scheduler                                                                                                                                                                                                                                                                                                                                              | Due/bucket/stale/human-preservation metrics                                                              | Unregister scheduler; preserve/explicitly resolve pending intents                                            |
| 8. Closeout                             | Full P6 and required remote CI green                                                                             | Update current-boundary docs and operational ownership                                                                                                                                                                                                                                                                                                                            | Recorded SHA/run links                                                                                   | Revert status claims if runtime was not activated                                                            |

Mixed-version compatibility is mandatory:

- New code reads schema-v1 historical versions through a conservative
  provenance projection and does not claim they have source grounding.
- Old code ignores nullable additive columns; new protected writes alone
  enforce schema v2 until every writer is upgraded.
- Database functions/migration deploy before new callers. Removing a workflow
  registration stops new claims without deleting intent.
- P3 workflow registration is healthy before its web Start/Retry controls are
  deployed; rollback removes those controls before unregistering the worker.
  This ordered multi-service release, rather than a runtime feature flag,
  prevents known-undrainable user actions.
- There is no destructive down migration. Recovery is a forward function/index
  correction, a workflow registration pause, a hidden mutation UI, or a new
  immutable version.
- A live rollback cannot unsend a paid research call. Fencing prevents a
  returned result from corrupting current data; cost/retention consequences
  remain observable.

## Validation evidence

The first rows preserve the original planning evidence. P1–P5 subsequently ran
their focused package/workspace tests, schema replay, pgTAP, drift, builds, and
applicable browser/runtime checks before handoff; their PRs and recorded heads
own the exact per-slice output. P6 completed the aggregate local run below, and
both required workflows passed on its implementation/evidence head.

| Scope                   | Command or evidence                                                                                               | Result                                                                                                                                                                                                                                                                                        | SHA/date               | Owner                   |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ----------------------- |
| Baseline                | `git status --short --branch`, `git rev-parse HEAD`, fetch/remote-main query, commit timestamps                   | Analysis started at local/remote `65632805…`; fetched and reconciled current `origin/main` `067967f0…`; dirty local branch intentionally remains two commits behind and `supabase/config.toml` remains preserved/unread                                                                       | `067967f / 2026-09-02` | Plan author             |
| Repository/current code | Targeted `rg`, file reads, tests, migration/Prisma/app/workflow inspection, and `65632805..067967f0` delta review | Verified evidence table above; closing main delta changes only B Instantly docs/fixtures, not an A3 path                                                                                                                                                                                      | `067967f / 2026-09-02` | Plan author             |
| GitHub/B boundary       | `gh pr list --state open`, branches API, PR file lists/diffs, merged PR and both B-plan reviews                   | Open B PRs #180/#182–#188 and their eight branches recorded; #188's generic SQL conflict and all shared files named; no unmerged B behavior treated as live                                                                                                                                   | `067967f / 2026-09-02` | Plan author             |
| Provider                | Official OpenAI web search, Structured Outputs, Responses create, model, data-control, and error documentation    | Assumptions linked and dated 2026-09-02; must be rechecked before P3/live activation                                                                                                                                                                                                          | `2026-09-02`           | Plan author             |
| Plan format             | Node/pnpm version check; `pnpm exec prettier --check docs/plans/a3-company-brain.md`                              | Passed with Node 24.19.0 and pnpm 11.24.0; Prettier reports all matched files formatted                                                                                                                                                                                                       | `2026-09-02`           | Plan author             |
| Plan contract audit     | Required-field count for each P0–P6 ticket                                                                        | Passed: all twelve required ticket fields occur exactly seven times; independent architecture, database/workflow, and UI/B-boundary audits report no remaining material blocker                                                                                                               | `2026-09-02`           | Plan author + reviewers |
| Diff hygiene            | `git diff --check`; plan trailing-whitespace scan; changed-link/path/status manual review                         | Passed; official OpenAI links were opened, GitHub PR links/file lists were queried, referenced current paths were inspected, and only this untracked plan plus the preserved pre-existing config change remain in status                                                                      | `2026-09-02`           | Plan author             |
| P1–P5 product gates     | Focused package/workspace tests, schema replay, pgTAP, drift, builds, workflow integration, and Playwright lanes  | Implemented on the recorded stacked heads with deterministic fixtures/fakes; all five branches were reconciled in order with `78226fc…` and their current heads are recorded above                                                                                                            | `9e477d7..a831e4e`     | Slice owner             |
| P6 aggregate check      | `pnpm check`                                                                                                      | Deterministic generation, formatting, lint, 564-module/1,259-dependency architecture checks, migration/schema/environment checks, and all typechecks passed; 1,050/1,051 script tests passed, with the sole stop caused by the preserved local Google-enabled `supabase/config.toml` contract | `abd5f00 / 2026-09-03` | Slice owner             |
| P6 database foundation  | `pnpm check:foundation`                                                                                           | Replayed all 35 migrations, passed local health/Auth/worker access, all 29 pgTAP files and 1,022 assertions, and drift; its embedded `pnpm check` stopped only at the same preserved local Auth config assertion                                                                              | `abd5f00 / 2026-09-03` | Slice owner             |
| P6 workflow runtime     | `INTERNAL_SERVICE_TOKEN=<ephemeral fake> OPENAI_API_KEY= INSTANTLY_API_KEY= pnpm test:integration`                | Passed against all 12 exact registered functions; canary and generic intent completed, provider-not-configured states stayed controlled, and no provider call ran                                                                                                                             | `abd5f00 / 2026-09-03` | Slice owner             |
| P6 packages/builds      | `pnpm --recursive --if-present run test`; `pnpm build`; `pnpm build:workflows`                                    | All 2,388 workspace tests and both production builds passed                                                                                                                                                                                                                                   | `abd5f00 / 2026-09-03` | Slice owner             |
| P6 browser journey      | `pnpm local:setup && pnpm test:e2e`                                                                               | Passed 64 production and one development browser test after temporarily regenerating the documented stale ignored web environment; the original ignored file was restored byte-for-byte                                                                                                       | `abd5f00 / 2026-09-03` | Slice owner             |
| P6 remote workflows     | GitHub Verify and Database foundation                                                                             | Both required checks passed on #207 at `12a09dd…`: [Verify](https://github.com/provena-eng/provena-os/actions/runs/33736346066/job/100587697822) and [Database foundation](https://github.com/provena-eng/provena-os/actions/runs/33736346019/job/100587697276)                               | `12a09dd / 2026-09-03` | Slice owner             |
| Hosted/provider         | Live smoke/deployment                                                                                             | Not run and not authorized by the implementation stack; no OpenAI or Crunchbase call was performed                                                                                                                                                                                            | N/A                    | Release owner           |

## Risks and open decisions

| Decision/risk                   | Options or tradeoff                                                                                                                                                                              | Named owner                                      | Needed by                 | Status/evidence                                                                                  |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ | ------------------------- | ------------------------------------------------------------------------------------------------ |
| Active-Member Company scope     | Preserve current all-active-Member access, or design a new assignment model. The latter is broader auth/product work.                                                                            | Product + Security                               | P0/P1                     | Implemented with the existing active-pair model; assignment remains a separate future decision   |
| Public-web/OpenAI data controls | Approve minimum Company identity and normalized citations under current terms, or stop web research.                                                                                             | Security/Privacy + Legal                         | P0/P3                     | Open; official controls dated 2026-09-02 linked above                                            |
| Model/tool/account availability | Approve `gpt-5.6-luna`, web-search access, rate/spend limits, or append a different evaluated prompt/model row.                                                                                  | Platform/OpenAI account owner + AI quality owner | P3                        | Open; capability exists in official docs, account entitlement unverified                         |
| Quality threshold               | Define synthetic/adversarial acceptance rates for correct disambiguation, semantic source support, unknown use, partial/empty rate, and latency/cost.                                            | Product + AI quality owner                       | P0/P3                     | Open; URL membership alone is not semantic entailment                                            |
| Human edit evidence policy      | Confirm the fixed initial rule: every changed section needs a reason, changed/new human items drop machine citations, and user-entered sources remain future work.                               | Product + Security                               | P0/P4                     | Implemented in P4; user-entered sources remain future work                                       |
| Existing old outbox intent      | Explicit bounded re-enqueue after count review, or visible dead-letter/manual retry. Silent live backfill risks unbounded cost.                                                                  | Product + Operations + FinOps                    | Before phase 0b/migration | Open; inventory must be metadata/count-only                                                      |
| Company archive during a run    | Recommended: completion records cancelled/stale and does not activate a new visible version until Company is active; unarchive can manual retry.                                                 | Product + Database owner                         | P0/P1                     | Open policy detail; no B dependency                                                              |
| Monthly calendar semantics      | Recommended database UTC calendar-month due date with daily 02:17 UTC sweep; alternatives change edge behavior.                                                                                  | Product + Operations                             | P5                        | Implemented and tested in P5                                                                     |
| Exact source support            | Consulted-set membership blocks invented URLs but cannot prove each claim is entailed. Pre-live evaluation and CPL-visible sources mitigate it.                                                  | AI quality owner                                 | P3                        | Known residual risk                                                                              |
| Duplicate paid call after crash | Lease/fencing preserves data but cannot eliminate the request/completion crash window without provider idempotency evidence.                                                                     | Platform + FinOps                                | P3/live                   | Accepted only with reclaim metrics and bounded concurrency                                       |
| Preclaim recovery grace         | Recommended ten database minutes after the expected event is published, with one replacement only. A shorter grace adds harmless duplicate-delivery load; a longer grace delays visible failure. | Platform + Operations                            | P0/P1                     | Open until queue/alert policy is approved; event/run fencing still prevents provider duplication |
| Cost accounting                 | Record usage now; introduce immutable pricing provenance later rather than falsely recording zero.                                                                                               | FinOps + Platform                                | Before cost reporting     | Open follow-up; not a launch blocker if spend caps/usage metrics exist                           |
| Generic dispatch collision      | The generic caller-selected registry must exclude A2 and A3; A2 keeps its exact pair and A3 its no-list singleton port.                                                                          | Engineer B + A2 owner + Engineer A               | P0/P1                     | Resolved in checked code and exact mixed-event/registry tests                                    |
| Company page seam               | Neutral slots keep A-owned Brain/Roles and B-owned sending/suppression failures independent.                                                                                                     | Engineer A + Engineer B                          | P2 branch cut             | Implemented in P2 with unchanged B behavior and regression coverage                              |
| Placeholder logos               | Use deterministic initials/placeholder now; no logo scraping/provider.                                                                                                                           | Product/Design                                   | P0/P2                     | Implemented in P2                                                                                |
| Crunchbase extension            | Proceed only after six named commercial/legal rights plus a separate architecture/plan.                                                                                                          | Legal/Commercial + Product + Security            | Future, outside P0–P6     | Blocked by absent checked evidence; no API/key assumed                                           |

None of these decisions authorizes a change to Engineer B-owned behavior. If a
future requirement needs B data, provider commands, Slack, suppression, or
sending behavior, stop that slice and create a jointly owned contract/plan
instead of querying B tables or widening the dispatcher.

## Progress log

| Date       | SHA                                        | Change or evidence                                                                                                                                                         | Next step                                    |
| ---------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| 2026-09-02 | `65632805f181be574c0337e267d8d11bdee01486` | Verified repository/docs/code/tests/official OpenAI state and drafted the A3 architecture/stack; no product or hosted change                                               | Recheck moving remote/B state                |
| 2026-09-02 | `067967f023c2db3abdae2e063818226bdee14be0` | Fetched/reconciled the closing main delta and open B PRs #180/#182–#188; isolated draft #188's generic-dispatch conflict without consuming B contracts                     | Review P0 decisions and ownership boundaries |
| 2026-09-02 | `067967f023c2db3abdae2e063818226bdee14be0` | P0 assumptions accepted by execution direction; cut `feat/a3-company-brain-generation` directly from verified `origin/main` with the singleton dispatch matrix unchanged   | Complete P1 and open the first stack PR      |
| 2026-09-03 | `9e477d758fbf65e32f4e6512238303e55a9d93ac` | Completed P1 and reconciled current `main`, preserving the singleton A3, exact-pair A2, and excluding generic dispatch matrix; #191 remains the stack root                 | P2 targets this exact head                   |
| 2026-09-03 | `2d7c970dfcea9d5733509e192a4787b4cbef73d1` | Completed/reconciled the persisted Company page and independently failing A/B slots in #193                                                                                | P3 targets this exact head                   |
| 2026-09-03 | `52b5ece52bf600cbeeb8690fdadb12e7d71225dc` | Completed/reconciled bounded OpenAI web research, A3 registration, safe recovery controls, and exact A2/A3/generic release checks in #196                                  | P4 targets this exact head                   |
| 2026-09-03 | `f74b0f2bf837e47910f42e00f4d930b9e7c0758f` | Completed/reconciled immutable CPL edits and citation lineage in #197                                                                                                      | P5 targets this exact head                   |
| 2026-09-03 | `a831e4e86870ec394ba6ec19da84672b19fd19a9` | Completed/reconciled monthly Company Brain refresh in #200, including UTC buckets, exact-base fencing, human preservation, and the daily bounded scheduler                 | P6 targets this exact head                   |
| 2026-09-03 | `abd5f00b2dd6e68c2ed263c3261f5685164be50c` | Completed the P6 synthetic journey, documentation audit, cross-package regression corrections, and aggregate local validation after merging current main through the stack | Open P6 PR and observe remote checks         |
| 2026-09-03 | `12a09dd0b78dd2a436da8e527baa4a0b5ecf2f64` | Opened #207 on the exact P5 predecessor and observed successful Verify and Database foundation workflows on the complete P6 implementation/evidence head                   | Publish the documentation-only closeout      |

## Completion and archive

- [ ] P0 decisions, reviewers, tracking link, and exact successor SHAs recorded.
- [x] Company create intent completes through an exact Company-only lane with
      immutable source-grounded persistence and visible safe failure.
- [x] Live Company page, Roles, edits, and monthly machine-only refresh meet all
      acceptance/failure/accessibility cases without changing B behavior.
- [x] Every stack branch targets its recorded predecessor and applicable local
      and remote gates are green.
- [ ] Old intent, provider spend/data controls, alerts, runbooks, rollback, and
      on-call ownership are resolved before live activation.
- [x] Current-boundary docs describe only actually deployed/live behavior and
      Crunchbase remains explicitly separate until gated.
- [x] Plan status becomes `Done` or `Superseded` with final SHA/links and any
      successor recorded.
