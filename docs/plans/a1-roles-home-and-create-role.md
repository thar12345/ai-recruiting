# Live Roles home and Create Role implementation plan

| Field                    | Value                                               |
| ------------------------ | --------------------------------------------------- |
| Status                   | `Active`                                            |
| Owner                    | Engineer A                                          |
| Tracking                 | Directly requested; link the stack tracking issue   |
| Target                   | A1 — Roles home and Create Role                     |
| Target branch            | `main`                                              |
| Verified repository base | `f362a90ec70d6cca6dd73cf2f598410eae184bc6`          |
| Last verified            | `2026-09-01`                                        |
| Review cadence           | Before each branch cut and after dependency changes |

## Outcome

An admitted CPL lands on a PostgreSQL-backed Roles table, can create a durable
Draft Role from the modal with only Company and title, can supply every optional
intake field, and can open the persisted Role to see truthful setup and readiness
state. Health is derived from authoritative history. The feature consumes
Engineer B's read and suppression contracts without changing B-owned behavior.

### Success measures

- `/roles` contains no production fixture rows, counts, identity, or health.
- A minimal submission creates exactly one Draft and redirects to its UUID route.
- All optional intake fields round-trip; JD URL failure supports paste fallback.
- Inline Company creation durably requests exactly one Company Brain run.
- A valid DNC import activates canonical Company suppression atomically.
- The checklist reports JD, Slack, and warmed-inbox state; Brain approval gates
  Sourcing, Candidates, and Outreach separately.
- The complete stack passes `pnpm check`, `pnpm check:foundation`, and
  `pnpm test:e2e` with synthetic identities and provider fixtures only.

## Current evidence

| Claim                                                       | Evidence or reproduction                                                                                                                                      | Source/path                                                                                                              | Verified at                                    |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| Roles home is fixture-backed                                | `roleRows` supplies every row and tab contents                                                                                                                | `apps/web/src/features/roles/components/roles-screen.tsx`                                                                | `f362a90 / 2026-09-01`                         |
| Create Role does not persist                                | `handleSubmit` only resets local form state and closes the modal                                                                                              | `apps/web/src/features/roles/components/roles-screen.tsx`                                                                | `f362a90 / 2026-09-01`                         |
| Role routes fall back to one fixture identity               | Header and overview props default from `roleOverviewFixture`                                                                                                  | `apps/web/src/features/roles/components/role-workspace-header.tsx`; `role-overview-screen.tsx`                           | `f362a90 / 2026-09-01`                         |
| The generic Role relations exist but A1 commands do not     | Baseline contains Companies, Roles, target events, JDs, Brains, imports, and the event log; no live Role repository/command is exported                       | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql`; `packages/application/src`                   | `f362a90 / 2026-09-01`                         |
| Checked database defaults conflict with the requested value | A later migration and Prisma use `5`; the baseline and database architecture use `3`                                                                          | `supabase/migrations/20260830224500_add_review_evidence_and_company_facts.sql`; `packages/database/prisma/schema.prisma` | `f362a90 / 2026-09-01`                         |
| Company Brain execution is not live                         | Inline Company intake registers and stores a pending Company Brain job/outbox request, while the Inngest route still registers only the infrastructure canary | `packages/contracts/src/outbox-events.ts`; `apps/workflows/src/app/api/inngest/route.ts`                                 | `feat/inline-company-role-intake / 2026-09-01` |
| Existing suppression is not safe for A1 intake              | The command blocks memberships without their required reason, stops enrollments without Company scope, and does not append provider-stop outbox work          | `supabase/migrations/20260831213321_activate_company_suppression.sql`                                                    | `f362a90 / 2026-09-01`                         |

### Known gaps and assumptions

- B-A1-READ, B-A1-SUPPRESSION, and A3-COMPANY-BRAIN are explicit prerequisites
  below. A slice does not duplicate their implementation when a prerequisite is
  late.
- This plan changes the default for newly created Roles to `3`. It does not
  rewrite existing Role projections or target history.
- A1 owns the Role properties and checklist portions of Overview. A2 retains
  ownership of transcript, Role Brain generation/edit/approval, and sourcing
  command enforcement.
- Provider availability and hosted configuration are not evidence that a local
  schema object exists or that an integration is live.

## Scope

### In scope

- Database-backed Active, Draft, and Archived Role views and counts.
- Event-derived Role health plus B-owned Contacted/In-sequence projections.
- Existing and inline-created Company intake.
- Draft Role creation, idempotency, target history, audit, and real navigation.
- Optional HM, JD, scheduling, Slack, target, and DNC inputs.
- Safe server-side JD URL retrieval and text extraction.
- Persisted Role setup editing needed after a minimum create.
- Three-part publish-readiness display and Role Brain tab gating.
- Domain, application, database, pgTAP, component, and browser coverage.

### Non-goals

- Role Brain extraction or approval implementation, owned by A2.
- Company Brain provider selection or research implementation, owned by A3.
- Campaign publication, launch, sending, Slack mutation, or outreach behavior.
- Replacing B's activity, warm-up, or suppression sources of truth.
- Hosted database mutation, deployment, or real provider traffic.
- Dashboard charts or persisted health counters.

### Constraints

- Supabase SQL migrations are the only DDL authority. Changes are forward-only
  and keep Prisma projections and schema compatibility synchronized.
- Product reads and writes use protected, active-Member-pair-checked functions;
  no direct runtime table privileges are introduced.
- External provider calls never run in a database transaction. Durable intent
  precedes Company Brain execution.
- JD, CSV, provider, and form inputs are untrusted and runtime-validated.
- PII and fetched content do not enter event, outbox, audit, idempotency, or log
  payloads.
- Engineer A does not modify Engineer B's owned modules, tables, or commands.
- Database resets and fixed-port browser/workflow tests are serialized.

## Sources and decisions

| Question                            | Authority                                                                  | Consequence for this plan                                                                                            |
| ----------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| What A1 must deliver                | `docs/PRD.md` V1-INT-6…17 and V1-DSH-1…4; `docs/BUILD_PLAN.md` A1          | The stack ends with the complete modal, dashboard, checklist, and gates—not schema-only capability.                  |
| Screen composition and interactions | `docs/design_handoff_provena_os/README.md`, screens `2c`, `2d`, `2r`, `2n` | Create Role remains a modal; dirty dismissal and table composition follow the handoff.                               |
| Weekly target default               | Requested A1 contract; V1-INT-14 as corrected by P0                        | New Roles default to `3`; existing target history is untouched.                                                      |
| Lifecycle tabs                      | V1-DSH-3 plus the A1 decision recorded here                                | Active includes `active` and `paused`; Draft and Archived match exact states.                                        |
| Operational source of truth         | `docs/DATABASE_ARCHITECTURE.md`; ADR 0006                                  | PostgreSQL is canonical; dormant baseline tables are activated only by feature-owned protected operations.           |
| Migration authority                 | ADR 0001                                                                   | Use a forward Supabase migration, pgTAP, Prisma projection, revision, and compatibility update together.             |
| External side effects               | ADR 0005                                                                   | Persist a PII-free outbox request before Company Brain handoff; no direct agent call in the request.                 |
| B boundary                          | `docs/BUILD_PLAN.md` interface contracts                                   | A consumes reviewed activity, Slack, warm-up, and suppression contracts; it never writes B-owned state directly.     |
| User-visible copy and styling       | `docs/LOCALIZATION.md`, `docs/COLOUR_SYSTEM.md`, `docs/TYPOGRAPHY.md`      | Copy comes from `apps/web/messages/en.json`; warning and error state uses semantic tokens and text, not color alone. |

### Locked A1 policies

- `weeklyApprovalTarget` defaults to `3` and accepts integers `1..50`.
- The creating active Member is the initial assignee.
- Inline Company creation requires a name; its domain is optional.
- A Draft snapshots the Company time zone when one exists and may otherwise
  remain null. Dashboard calculations use Role time zone, then Company time
  zone, then UTC. Activation still requires an explicit valid time zone.
- Approved-this-week counts distinct candidacies entering `client_approved` in
  the Role-local Monday-to-Sunday week.
- Total submitted counts distinct candidacies that have ever entered
  `submitted` in the Candidate state event log.
- Pending counts candidacies whose latest ordered state event is `submitted`;
  age begins at the event that entered the current pending state.
- Pending is overdue after more than two Monday-to-Friday business days.
  Holidays are not modeled in A1. The separate V1 nudge threshold remains more
  than three business days.
- Contacted is the B-owned count of distinct candidacies with successful first
  outbound contact. In-sequence is the B-owned count of active accepted
  enrollments. Dependency failure is `unavailable`, never zero.
- DNC input is UTF-8 CSV with an optional BOM, RFC 4180 quoting, at most 256 KiB
  and 5,000 data rows. Headers are case-insensitive `email`, `linkedin_url`, and
  optional `name`; each row needs at least one contact identifier.
- JD URL extraction accepts public HTTPS HTML, XHTML, or plain text, at most 2
  MiB fetched and 250,000 normalized characters. It follows at most five safe
  redirects within a ten-second total deadline.
- The publish checklist has exactly JD, connected Company Slack channel, and
  warmed inbox. Brain approval is a separate tab gate.
- “Company Brain started” means durable enqueue plus acceptance by A3's
  registered consumer. Before that handoff, UI copy may say only “Research
  queued.”

## Architecture and contract impact

| Surface                  | Current behavior                            | Intended change                                                                                | Compatibility or failure concern                                                          |
| ------------------------ | ------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Product/domain           | Fixture rows and local form state           | Validated Role dashboard, intake, health, readiness, and edit policies                         | Do not infer successful readiness from missing data.                                      |
| Data/migrations          | Default-deny baseline; later default is `5` | Protected Role reads/commands, target default `3`, indexes only after measured query evidence  | Old applications must remain compatible with the expanded schema.                         |
| API/events/serialization | No A1 command/event contract                | Strict action schemas, idempotent create/update, PII-free Company Brain event                  | Unknown or old events dead-letter rather than being guessed.                              |
| UI/copy/accessibility    | Fixture table and inert modal               | Server-loaded states, functional dialog/combobox/fields, errors, confirmation, real navigation | Preserve keyboard focus, native links, responsive containment, and no-color-only meaning. |
| Providers/workflows      | No Company Brain handler; no JD adapter     | Bounded JD fetch adapter and A3-owned Brain consumer                                           | Tests use fakes; provider failure cannot create partial Role state.                       |
| Config/security/privacy  | No A1 runtime grants                        | Narrow execute grants and active actor binding on every protected operation                    | Revoked, mismatched, worker, backup, and API actors fail closed.                          |
| Operations/observability | No A1 correlation path                      | Correlation/idempotency IDs and sanitized audit/outbox evidence                                | Do not log names, emails, URLs, JD text, or CSV identifiers.                              |

### Invariants

- Company + title is the only minimum payload; blank optional values persist as
  null rather than placeholders.
- One accepted create request produces at most one Company, Role, target event,
  Role Brain root, Company Brain request, and import.
- Creation is atomic across all selected inputs; a DNC or persistence failure
  leaves no partial business records.
- Health is derived from immutable event/decision facts and target history;
  counters are not a source of truth.
- Slack and suppression remain Company-scoped at every read and write.
- Readiness and Brain approval are rechecked server-side by the command that
  relies on them; UI state is never authority.
- Production Role routes never fall back to synthetic fixtures.

### Failure and degraded behavior

- A dashboard database failure renders a localized unavailable state. A B read
  failure renders the affected metric/checklist operand as unavailable.
- JD fetching completes before the creation transaction. Fetch failure keeps
  the modal values, explains the failure, and focuses paste fallback; it writes
  no Role or idempotency success.
- CSV parsing completes before the transaction and returns row-numbered,
  value-redacted errors. Any suppression failure rolls back the entire command.
- An unknown Role UUID produces localized not-found. A revoked Member's next
  protected request is rejected.
- Company Brain workflow failure is persisted as retryable A3 job state; Role
  creation remains durable and does not claim research completed.

## External dependencies

| ID               | Owner         | Required contract                                                                                                                                                                            | Needed by     | Completion evidence                                                                                          |
| ---------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------ |
| B-A1-READ        | Engineer B    | Batched Role activity read with explicit unavailable state; Company-scoped connected Slack channel directory; stable warm-up setup destination; existing stored warm-up readiness projection | P1, P2, P5    | Public application contracts, scope/failure tests, and a merged B-owned PR                                   |
| B-A1-SUPPRESSION | Engineer B    | Transaction-callable canonical suppression accepting `client_dnc`, `intake_dnc_csv`, import-row provenance, and correlation; Company-scoped stop plus durable provider-stop intent           | P4            | Idempotency, blocked-reason, Company-scope, outbox, surface-time, and send-time tests in a merged B-owned PR |
| A3-COMPANY-BRAIN | Engineer A/A3 | Dispatcher path, idempotent consumer, persisted run-state transitions, and fake test adapter for the checked `provena/company-brain.generate.requested.v1` producer contract                 | P6 end to end | Workflow integration evidence and a merged A3-owned consumer PR                                              |

When a prerequisite lands on `main`, rebase the active A1 stack from P0 upward,
record every changed base SHA, and rerun affected checks. Do not copy prerequisite
implementation into an A1 branch.

## Delivery graph

```text
B-A1-READ ───────────────► P1 ──► P2 ──► P3 ──► P4 ──► P5 ──► P6
A3-COMPANY-BRAIN contract ───────► P2                         ▲
B-A1-SUPPRESSION ─────────────────────────► P4                │
A3-COMPANY-BRAIN consumer ────────────────────────────────────┘

P0 ──────────────────────► P1
```

| ID  | Outcome                                   | Branch                        | Base branch/PR | Base SHA                                   | Depends on                       | Owner      | Status                         | PR                                                         |
| --- | ----------------------------------------- | ----------------------------- | -------------- | ------------------------------------------ | -------------------------------- | ---------- | ------------------------------ | ---------------------------------------------------------- |
| P0  | Lock A1 contracts and delivery boundaries | `docs/a1-role-intake-plan`    | `main`         | `f362a90ec70d6cca6dd73cf2f598410eae184bc6` | N/A                              | Engineer A | In review                      | [#156](https://github.com/provena-eng/provena-os/pull/156) |
| P1  | Serve the live Roles dashboard            | `feat/a1-live-roles-home`     | P0 PR          | `ebfbb044839a75e1309178e239a2578a4e377485` | P0; B-A1-READ for activity       | Engineer A | In review                      | [#157](https://github.com/provena-eng/provena-os/pull/157) |
| P2  | Create atomic Draft Roles                 | `feat/a1-create-role-draft`   | P1 PR          | `5b942256087ccac0be83998720b6437bf7ea5e01` | P1, A3 event, B-A1-READ          | Engineer A | In review; mergeable fallbacks | [#158](https://github.com/provena-eng/provena-os/pull/158) |
| P3  | Fetch and extract JD URLs safely          | `feat/a1-jd-url-extraction`   | P2 PR          | `bf458601495ab03b4708e07c9d1123f3e7e4e3d9` | P2                               | Engineer A | In review                      | [#159](https://github.com/provena-eng/provena-os/pull/159) |
| P4  | Apply DNC CSV intake atomically           | `feat/a1-dnc-intake-import`   | P3 PR          | `8fcce828242fdefe3e333c65db192ca0152d3840` | P3, B-A1-SUPPRESSION             | Engineer A | In review; mergeable fallback  | [#160](https://github.com/provena-eng/provena-os/pull/160) |
| P5  | Persist Role setup and enforce readiness  | `feat/a1-role-readiness`      | P4 PR          | `d5734f62998a186becd4ad222653918e309a2e91` | P4, B-A1-READ, A2 component seam | Engineer A | In review; mergeable fallback  | [#161](https://github.com/provena-eng/provena-os/pull/161) |
| P6  | Verify the complete A1 journey            | `test/a1-role-intake-journey` | P5 PR          | `f7dfcfa74d45af4c571e53c8f6924b6bc14695ae` | P5; A3 consumer for completion   | Engineer A | In review; mergeable fallback  | [#162](https://github.com/provena-eng/provena-os/pull/162) |

### Stack rules

- Each A1 pull request targets its immediate predecessor. P0 alone targets
  `main` when first opened.
- Before beginning a slice, record its predecessor's full head SHA in this plan
  and verify that the branch contains every listed external prerequisite.
- After a predecessor merges, rebase the next branch onto updated `main`, retarget
  its PR, review the complete changed diff, and update this plan.
- Every slice remains green and reviewable. Unsupported controls are either
  omitted or rendered as explicitly unavailable, disabled, non-submitting
  fallbacks; they never appear actionable before their dependency is live.
- Shared canonical files, migration numbering, generated schema, message
  catalogues, fixed ports, and local Supabase resets are serialized.
- No slice commits another contributor's unrelated changes or rewrites a shared
  branch.

## Concurrency and conflict map

| Path or resource                                              | Writers/users                           | Conflict or side effect                                        | Coordination rule                                                                               | Owner                  |
| ------------------------------------------------------------- | --------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------- |
| `docs/PRD.md`, `docs/BUILD_PLAN.md`, database architecture    | P0; later product plans                 | Conflicting requirements                                       | P0 resolves target/lifecycle contracts; rebase before any later edit                            | P0 owner               |
| `supabase/migrations`, schema revision, pgTAP                 | P1, P2, P4, P5; B/A3 prerequisites      | Migration ordering and shared disposable DB                    | Generate a fresh forward migration after rebasing; serialize reset/drift lanes                  | Active migration owner |
| `packages/database/prisma/schema.prisma` and generated client | P2 and other schema work                | Mechanical projection conflicts                                | Rebase, edit schema source once, regenerate through repository commands                         | P2 owner               |
| Package public barrels and database client wiring             | P1–P5                                   | Cross-slice export conflicts                                   | Predecessor owns current contract; successor extends public exports only                        | Active slice owner     |
| `apps/web/messages/en.json`                                   | P1–P6 and other UI work                 | Catalogue conflicts                                            | Rebase immediately before editing and keep keys feature-scoped                                  | Active UI owner        |
| Role layout/header/Overview components                        | P5 and A2                               | A1/A2 composition conflict                                     | A1 owns properties/checklist/header data; A2 owns Brain/transcript panels                       | P5 and A2 owners       |
| B outreach, Slack, and suppression modules                    | B prerequisites; A1 consumes            | Ownership and semantic drift                                   | B publishes application contracts; A1 does not edit or deep-import B paths                      | Engineer B             |
| Outbox registry and Company Brain workflow                    | Inline Company intake and A3            | Durable requests remain queued before a consumer is registered | Intake owns the PII-free producer contract; A3 owns dispatch/consumption; P6 proves the handoff | Intake/A3 owners       |
| `pnpm-lock.yaml`                                              | P3 if extraction dependency is approved | Lockfile merge conflict                                        | Rebase before dependency change; add the smallest reviewed dependency                           | P3 owner               |
| Ports 3000, 3001, local Supabase, shared Docker               | P1–P6 and other agents                  | Tests reset data and contend for services                      | One owner runs server-backed tests at a time and stops only its own processes                   | Test runner            |

### Handoff contract

- A completed slice reports its branch/head SHA, PR URL, complete diff base,
  exact validation commands/results, migration/revision changes, and residual
  risks before the next branch is cut.
- The next owner verifies `git status`, rechecks its nearest `AGENTS.md`, reads
  the relevant installed Next.js guide for any web edit, and records the base
  SHA before changing files.
- B and A3 prerequisites report public contract names and tests, not private
  implementation instructions. A1 consumes only checked exports.
- The agent that starts a local service owns cleanup. `pnpm check:foundation`
  and browser lanes never run concurrently in the shared checkout.

## Slice details

### P0 — Lock A1 contracts and coordination

**Outcome:** Product, architecture, ownership, dependency, migration, and
validation decisions are actionable before implementation begins.

**Base branch/PR:** `main`

**Base SHA:** `f362a90ec70d6cca6dd73cf2f598410eae184bc6`

**Depends on:** N/A

**Owned paths and resources:**

- `docs/plans/a1-roles-home-and-create-role.md` — active coordination record.
- `docs/PRD.md`, `docs/BUILD_PLAN.md`, `docs/DATABASE_ARCHITECTURE.md` — lasting
  target-default and paused-lifecycle decisions.

**Behavior and boundaries:**

- Resolve the weekly target to `3` and map paused Roles under Active.
- Record every policy, slice base, dependency, B boundary, and validation gate.
- Do not change README or root `AGENTS.md` current-live claims before behavior is
  implemented.

**Acceptance criteria:**

- [x] No authoritative target document says a new Role defaults to `5`.
- [x] The active plan contains P0–P6, external dependencies, exact P0 base, and
      rules for recording future bases.
- [x] Lifecycle, health, timezone, CSV, JD, Brain, checklist, and ownership
      decisions are testable.
- [x] Documentation-only validation is recorded truthfully.

**Validation:**

- `pnpm exec prettier --check docs/plans/a1-roles-home-and-create-role.md docs/PRD.md docs/BUILD_PLAN.md docs/DATABASE_ARCHITECTURE.md`
- `git diff --check`

**Documentation and observability:** This slice is documentation-only. Current
implementation status remains unchanged.

**Risk, rollout, and rollback:**

- Risk: A target-contract edit could be mistaken for live schema behavior.
- Rollout: Merge before implementation and keep current-state docs unchanged.
- Rollback: Supersede the documented product decision; no runtime state changes.

**Handoff:** P1 records the accepted P0 head and B-A1-READ contract before its
first edit.

### P1 — Serve the live Roles dashboard from PostgreSQL

**Outcome:** `/roles` displays persisted Role rows, lifecycle counts, event-based
health, and real UUID navigation. Contacted/In-sequence remains explicitly
unavailable until the B-owned read contract is merged.

**Base branch/PR:** P0 PR

**Base SHA:** `ebfbb044839a75e1309178e239a2578a4e377485`

**Depends on:** P0; B-A1-READ for non-degraded activity

**Owned paths and resources:**

- Role dashboard domain/application/database modules and public exports.
- A forward protected-read migration, pgTAP coverage, and measured query indexes.
- `/roles` server data loader, table/tabs/states, real Role identity loader, and
  localized copy.

**Behavior and boundaries:**

- Add active-Member-pair-checked, bounded protected reads for lifecycle counts,
  filtered Role rows, active Company search, and minimal Role identity.
- Active selects `active` plus `paused`; other tabs select their exact state.
- Derive approved, submitted, pending, oldest pending age, and target from
  ordered events/history at one explicit `asOf` timestamp.
- Consume Contacted/In-sequence only through a merged B-A1-READ contract. Until
  then, issue no B-owned query and preserve `unavailable` rather than inventing
  zeroes or copying B's implementation.
- Give the Role name a native link while making pointer row activation match the
  wireframe. Preserve modifier click, keyboard navigation, focus, and Company
  link behavior.
- Render ready, empty, unavailable, unauthorized, and not-found states without
  fixture fallback.

**Acceptance criteria:**

- [x] Fixture rows/counts/identity are absent from production Role routes.
- [x] Active is the canonical default; query-backed tabs survive reload and
      browser navigation; archived Roles never appear there.
- [x] Seeded event history produces exact health values and instruction labels.
- [x] An absent or failed B contract displays Unavailable, not `0`, without
      reading B-owned tables.
- [x] Unknown Role IDs return localized not-found.
- [x] Protected functions reject anonymous, revoked, mismatched, worker, backup,
      and API identities and expose no direct table grants.
- [x] The table remains accessible and contained at 320 px, with no charts.

**Validation:**

- Focused domain, application, database, web, and pgTAP tests.
- `EXPLAIN (ANALYZE, BUFFERS)` against representative synthetic event volume.
- `pnpm check`; `pnpm check:foundation`; `pnpm test:e2e`.

**Documentation and observability:** Add sanitized correlation/error context to
the loader boundary; update only claims that become live in this slice.

**Risk, rollout, and rollback:**

- Risk: event ordering/timezone bugs can misstate contractual health.
- Rollout: expand protected reads first, then switch UI; no counter backfill.
- Rollback: return UI to the prior compatible release while leaving reads in
  place; never restore fixture fallback as degraded production behavior.

**Handoff:** P1 advances the schema to `20260901090000`. The representative
query plan uses 100 Roles, 20,000 candidacies, and 108,000 state events; it
completed in 57.953 ms with 51,793 shared-buffer hits, zero reads, and no temp
spill. Until B-A1-READ publishes a merged application contract, the database
adapter returns activity as explicitly unavailable and does not read or interpret
B-owned facts. P1 changes no B-owned module, table, command, or write behavior.
Record the final P1 head after the review handoff commit, then cut P2 from that
exact SHA.

### P2 — Create atomic Draft Roles from the modal

**Outcome:** An existing or inline-created Company plus title creates one durable
Draft; supported optional pasted JD and setup fields persist and redirect to the
real Role.

**Base branch/PR:** P1 PR

**Base SHA:** `5b942256087ccac0be83998720b6437bf7ea5e01`

**Depends on:** P1, A3-COMPANY-BRAIN event contract, B-A1-READ for Slack

**Current implementation scope:** The Company Brain request envelope and durable
pending intent are now owned by inline Company intake, but the A3 consumer and
B-owned Slack directory are not published. Create Role supports existing and
inline Company paths, including the initial target event, Role Brain root,
optional JD, idempotency, redacted audits, Company Brain root, pending job, and
PII-free outbox request. It does not expose Slack controls or claim Company Brain
consumer acceptance, so the complete P2/A1 outcome remains dependency-bound.

**Owned paths and resources:**

- Role intake domain, application command/ports, repository, protected command,
  migration, pgTAP, Prisma default/revision, action, modal, and tests.

**Behavior and boundaries:**

- Strictly validate existing/new Company, title, optional HM/email, pasted JD,
  Calendly/Cal.com URL, Company Slack UUID, target `1..50`, idempotency UUID, and
  correlation UUID.
- Change the database and Prisma default to `3` with a forward migration; do not
  rewrite existing targets.
- In one transaction: authorize the actor, claim idempotency/request hash,
  resolve or create Company/slug, create Company Brain root and PII-free request
  when new, create Draft/assignee/timezone, target event sequence 1, Role Brain
  root, optional immutable pasted-JD version/pointer, redacted audits, and return
  persisted IDs.
- Resolve Slack through the B directory and recheck connected Company ownership
  in PostgreSQL. A1 never creates Slack records.
- Replace the monolithic fixture form with installed Dialog, Combobox, and Field
  primitives. Initial state is empty except target `3`; only Company/title are
  required; validation runs on blur and submit.
- Route X, Cancel, Escape, and backdrop through one dirty-confirm state machine.
  Disable duplicate submission and dismissal while pending. Success revalidates
  `/roles` and redirects to `/roles/{id}`.
- Do not expose JD URL or CSV controls until P3/P4 make them functional.

**Acceptance criteria:**

- [x] Minimal existing-Company creation survives reload with the creator assigned.
- [x] Inline Company creation produces one Company, Role, Brain root, and durable
      A3 request only after submit; domain remains optional.
- [x] Blank optional inputs persist as null; valid optional inputs round-trip.
- [x] Pasted JD creates immutable version 1 and its current pointer.
- [ ] Cross-Company/disconnected Slack IDs fail closed.
- [x] Same idempotency key/payload replays the original result; changed payload
      conflicts; rapid double-click produces one Role.
- [x] Transaction failure preserves form state and leaves no partial records.
- [x] Every dirty dismissal path has identical confirm, focus, and reset behavior.

**Validation:**

- Domain normalization, application authorization/replay/concurrency, repository,
  pgTAP grant/atomicity/provenance, component, and browser tests.
- `pnpm check`; `pnpm check:foundation`; `pnpm test:e2e`.

**Documentation and observability:** Record a non-PII audit/correlation trail and
update the plan with the A3 event contract version.

**Risk, rollout, and rollback:**

- Risk: partial writes or duplicate submit could create duplicate live intent.
- Rollout: the compatible database command and inline UI ship together. Slack
  remains hidden until its B contract is published; Company Brain work remains
  queued until the A3 consumer is published.
- Rollback: disable the action/modal while preserving created records, audits,
  and queued work.

**Handoff:** Report protected command contract, migration/revision, action error
union, A3 event version, and P2 head to P3.

### P3 — Fetch and extract job descriptions safely

**Outcome:** A JD can be pasted or supplied as a public HTTPS URL; successful
Google Doc/generic ATS text is persisted and failure guides the CPL to paste.

**Base branch/PR:** P2 PR

**Base SHA:** `bf458601495ab03b4708e07c9d1123f3e7e4e3d9`

**Depends on:** P2

**Owned paths and resources:**

- JD fetch application port, server-only adapter, reviewed extraction dependency
  if needed, synthetic corpus, action integration, and modal error states.
- The exact credentialless web composition exception is governed by
  [ADR 0007](../adr/0007-bounded-web-document-extraction.md); it grants no access
  to Engineer B's execution adapters.

**Behavior and boundaries:**

- Accept HTTPS only; reject credentials, nonstandard ports, and non-public
  IPv4/IPv6 results before every request and redirect to resist SSRF and DNS
  rebinding.
- Enforce five redirects, ten seconds total, 2 MiB response, allowed MIME types,
  and 250,000 normalized characters. Strip scripts, styles, forms, controls, and
  hidden/non-content markup.
- Support public Google Doc text export and generic ATS HTML behind one tested
  application port. No tests call live sites.
- Fetch before the transaction and never trust browser-round-tripped extraction.
  On success persist source URL, extracted/effective text, checksum, fetch status,
  and timestamp. Never retain/log a response body.
- On typed fetch failure, keep all fields, focus the JD error, and offer paste or
  clear-and-submit. No business/idempotency success row is written.

**Acceptance criteria:**

- [x] Synthetic Google Doc, ATS HTML, XHTML, and plain-text fixtures normalize
      to expected immutable JD content.
- [x] Private/metadata address, rebinding, redirect loop, timeout, MIME, size,
      empty extraction, and malformed response paths fail safely.
- [x] Paste mode performs no network request.
- [x] URL failure-to-paste creates one Role, not duplicates.
- [x] Errors and logs reveal no fetched content or resolved private address.

**Validation:**

- JD adapter contract/corpus tests, intake action tests, and browser fallback test.
- `pnpm check`; `pnpm check:foundation`; `pnpm test:e2e`.

**Documentation and observability:** Document typed sanitized error codes and
adapter limits; record no fetched body in telemetry.

**Risk, rollout, and rollback:**

- Risk: SSRF, resource exhaustion, or brittle extraction.
- Rollout: enable only after the complete safety corpus passes.
- Rollback: disable URL mode while retaining paste mode and stored JD versions.

**Handoff:** Report adapter limits, dependency/lockfile change, corpus results,
and P3 head to P4.

### P4 — Apply DNC CSV intake atomically

**Outcome:** A bounded optional CSV becomes canonical Company suppression in the
same transaction as Role creation, with no retained raw upload.

**Base branch/PR:** P3 PR

**Base SHA:** `8fcce828242fdefe3e333c65db192ca0152d3840`

**Depends on:** P3, B-A1-SUPPRESSION

**Current placeholder scope:** The user authorized a mergeable stacked
placeholder while the B-A1-SUPPRESSION contract is unpublished. This branch
exports an A1-owned readiness gate and integrates it at the Create Role action
boundary. The modal renders an accessible disabled, non-submitting file control
and explains that the Role can be created without a CSV. A manually supplied
upload field returns a sanitized unavailable result before the Role creation
database command runs. The gate accepts only an upload-presence boolean, so it
receives and retains no CSV bytes or identifiers, calls no B-owned code, and
makes no database or provider write. It is independently safe to merge because
the existing no-upload Draft path stays available; the atomic import outcome
and its remaining acceptance criteria stay incomplete until the reviewed B
contract replaces this gate.

**Owned paths and resources:**

- A1 CSV parser/normalizer, composite Role-create integration, import provenance,
  modal file/errors, and A1-owned tests. B retains suppression machinery.

**Behavior and boundaries:**

- Parse the complete UTF-8/RFC-4180 file before the transaction, enforce locked
  size/row/header rules, normalize canonical identifiers, and deduplicate.
- Return row-numbered errors without echoing names, emails, or URLs.
- In the create transaction, add one DNC import, one import row per normalized
  subject, invoke B's `client_dnc`/`intake_dnc_csv` operation with import-row
  provenance, attach suppression IDs, and finish Role/idempotency only if every
  row succeeds.
- Do not retain raw file bytes or raise the global Server Action body limit.
- Repeat client-side extension/size checks server-side. File reselection behavior
  after errors must be explicit when browser security prevents preservation.

**Acceptance criteria:**

- [x] The disabled control submits no file, and a handcrafted upload is refused
      before the Role creation database command runs, without retaining or
      returning raw input; the existing no-upload path remains available.
- [ ] BOM, CRLF, quoted fields, casing, duplicates, email-only, LinkedIn-only,
      and combined rows follow the locked contract.
- [ ] Any invalid or failed row leaves no Company, Role, import, suppression,
      audit, outbox, or successful idempotency residue.
- [ ] Replay duplicates no import, suppression, event, membership stop, or
      provider-stop intent.
- [ ] Suppression and in-flight stops affect only the selected Company and are
      honored at surface and send time.
- [ ] Raw identifiers are absent from logs, errors, audits, and outbox payloads.

**Validation:**

- CSV table/fuzz tests, application atomicity/replay tests, B contract tests,
  pgTAP provenance/scope/grant tests, and browser success/failure tests.
- `pnpm check`; `pnpm check:foundation`; `pnpm test:e2e`.

**Documentation and observability:** Record import counts and redacted error
codes; never persist the upload merely for diagnostics.

**Risk, rollout, and rollback:**

- Risk: an incomplete cascade could contact an off-limits person.
- Rollout: enable and name the file field only after B's contract and both
  suppression checkpoints pass.
- Rollback: disable new imports; existing suppression remains active and changes
  only through audited revocation.

**Handoff:** Report B contract revision, parser limits, atomicity evidence, and P4
head to P5.

### P5 — Persist Role setup and enforce readiness

**Outcome:** A persisted Role exposes and edits its real A1 properties, reports
the three publish prerequisites, and gates tabs from persisted Brain approval.

**Base branch/PR:** P4 PR

**Base SHA:** `d5734f62998a186becd4ad222653918e309a2e91`

**Depends on:** P4, B-A1-READ, agreed A2 component seam

**Current fallback scope:** The user authorized a mergeable readiness slice
while the complete A1 workspace projection, B-A1-READ, and the A2 component seam
are unpublished. A1 owns the pure three-item checklist and Brain-version gating
policy. The live Role workspace continues to load its persisted identity, but
supplies JD, Slack, warm-up, and Brain approval as explicitly `unavailable`; it
performs no new setup or dependency-owned query and invents no setup value. The
checklist therefore renders exactly three neutral unavailable rows, and the
three downstream tab controls remain disabled with a visible reason. No
property editor, optimistic update, direct-route gate, or dependency-owned
behavior is claimed by this fallback.

**Owned paths and resources:**

- Role workspace projection/update command, protected SQL and pgTAP, Role
  identity/layout data, A1 property editor, checklist, tab gate, and tests.

**Behavior and boundaries:**

- Load real Role/Company identity, lifecycle, lock version, assignee, intake
  properties, current JD metadata, Company Slack state, Brain current/approved
  pointers, and B warm-up state.
- Add an optimistic `expectedLockVersion` update for A1 properties. Company is
  immutable. Target changes append history; JD changes create immutable versions;
  Slack is rechecked for Company/connection scope; conflicts ask for reload.
- Render exactly JD, Slack channel, and warmed inbox as `met`, `unmet`, or
  `unavailable`, with localized fix actions. Unavailable never renders green.
- Keep Brain approval outside the checklist. Only equality between the current
  Brain version and non-null latest approved version unlocks Sourcing,
  Candidates, and Outreach tab navigation; a newer edit relocks them.
- Overview remains accessible. Warm-up Fix uses B's stable setup destination.
  A1 does not modify or wrap B's Outreach route/commands.
- A2 owns the Brain/transcript component and approval command. A1 provides
  persisted identities and composes at the agreed boundary.

**Acceptance criteria:**

- [x] The mergeable fallback projects the exact ordered three-row checklist,
      distinguishes met/unmet/unavailable in pure tests, and fails Brain tab
      controls closed when approval data is unavailable.
- [ ] A newly created Role displays its real Company/title/Draft state and null
      optional properties without fixture fallback.
- [ ] Missing properties can be completed later; target/JD history and optimistic
      conflicts remain correct.
- [ ] All checklist truth-table combinations and dependency-unavailable states
      are tested; the card has exactly three rows and working fixes.
- [ ] Empty, draft, approved, and later-edited Brain states lock/unlock/relock tabs.
- [ ] Direct A-owned downstream commands recheck approval server-side.
- [ ] No A1 diff touches B-owned outreach components, tables, or commands.

**Validation:**

- Workspace/readiness domain tests, update authorization/concurrency tests,
  pgTAP, components, browser gate/edit journeys, axe, and responsive inspection.
- `pnpm check`; `pnpm check:foundation`; `pnpm test:e2e`.

**Documentation and observability:** Audit safe changed-field names and conflicts,
not old/new PII values; record B warm-up contract/version.

**Risk, rollout, and rollback:**

- Risk: stale or unavailable readiness might falsely permit action.
- Rollout: deploy server-side reads/checks before relying on UI projection.
- Rollback: disable property updates; leave compatible read functions/history.

**Handoff:** Report workspace schema, checklist/gating truth tables, A2/B seam
evidence, and P5 head to P6.

### P6 — Verify the complete A1 Role intake journey

**Outcome:** Database-backed browser evidence proves the entire A1 workflow,
production fixtures are retired, and current-behavior documentation is accurate.

**Base branch/PR:** P5 PR

**Base SHA:** `f7dfcfa74d45af4c571e53c8f6924b6bc14695ae`

**Depends on:** P5; A3-COMPANY-BRAIN consumer for the complete A1 outcome

**Current fallback scope:** The user authorized a mergeable,
dependency-aware verification slice before every complete-journey prerequisite
is published. P6 verifies supported existing- and inline-Company Draft paths,
the unsafe-URL-to-paste fallback, reload/reopen persistence, and fail-closed
states without skipped assertions, fabricated execution, or provider traffic.
It does not close A1 or treat an unavailable dependency as successful. The
remaining limitations are explicit:

- **A3:** no Company Brain consumer exists, so the enqueue-to-consumer journey
  and exactly-once consumer evidence remain unavailable.
- **B:** B-A1-READ is unpublished, so activity and warm-up facts remain
  unavailable rather than fabricated from B-owned storage.
- **A2:** transcript intake, grounded generation, immutable edit, exact-current
  approval, and the Brain readiness operand are published by the A2 stack. A1
  consumes only that operand; a stale or absent approval locks the tab controls.
- **DNC:** B-A1-SUPPRESSION is unpublished, so the CSV control remains disabled,
  handcrafted uploads fail closed, and no import or suppression effect is
  claimed.
- **Setup:** persisted setup reads, edits, checklist fixes, and optimistic
  concurrency are not implemented; the three checklist facts remain
  unavailable.
- **Direct routes:** the fallback verifies disabled tab controls only. It does
  not claim direct-route or downstream-command enforcement; direct routes
  remain reachable and outside this fallback gate, including the existing live
  Outreach sending slice.

**Owned paths and resources:**

- Focused Role intake Playwright fixtures/specs, production fixture cleanup,
  README/root-instruction current boundary, and final plan evidence.

**Behavior and boundaries:**

- Exercise product mutations through the UI with unique synthetic Companies and
  Roles. Direct fixture SQL may establish otherwise unreachable prerequisite
  states but may not bypass the behavior under test.
- Prove tabs/health/activity, minimal and complete creation, inline Company
  handoff, pasted and URL JD paths, valid/invalid CSV, idempotency, all dismissal
  mechanisms, reload, setup edits, checklist, and Brain lock/unlock/relock.
- Prove database/B/A3 failures never become empty, zero, ready, or completed.
- Remove dead fixture defaults/imports from production Role routes; fixtures may
  remain only in tests or explicit preview seams.
- Update README and root `AGENTS.md` only now, distinguishing live A1 persistence
  from A2/A3/provider capabilities that remain inactive.

**Acceptance criteria:**

- [x] The mergeable interim journey verifies unsafe URL failure with zero
      residue, one atomic pasted Draft with exact-one artifact counts after
      Draft-register reload/reopen, and the P4/P5 unavailable states without
      skips or fabricated dependency behavior.
- [ ] `/` sends an admitted Member to live `/roles`; Active is default and every
      tab/navigation state survives reload/back.
- [ ] Health and B activity match authoritative seeded facts.
- [ ] Minimal and complete Role journeys persist once and reload accurately.
- [ ] Company Brain enqueue reaches the fake A3 consumer exactly once.
- [ ] DNC entries block both safety checkpoints; invalid input fully rolls back.
- [ ] JD failure-to-paste, dirty dismissal, unknown Role, dependency failure,
      checklist fixes, and Brain relock paths are covered.
- [ ] Keyboard-only, axe, reduced-motion, light/dark, desktop, and 320 px checks
      pass without real provider traffic.
- [ ] Source checks show no production Role route importing fixture identity or
      rows.
- [ ] Final docs accurately state what is and is not live.

**Validation:**

- Focused package, pgTAP, component, and browser suites.
- `pnpm check`.
- `pnpm check:foundation`, then recreate browser fixtures because it resets data.
- `pnpm test:e2e`.
- `git diff --check` and complete P0…P6 diff review against the actual base.

**Documentation and observability:** Update README, root `AGENTS.md`, this plan's
evidence/status, and any implementation-status claims changed by A1.

**Risk, rollout, and rollback:**

- Risk: broad final fixture removal may reveal an untested dependency.
- Rollout: merge the interim verification after its supported checks pass, but
  do not close A1 or enable blocked paths until the complete dependency-backed
  journey and both CI lanes are green. Deployment and hosted migration remain
  separately authorized work.
- Rollback: revert compatible application behavior without deleting A1 data;
  repair database mistakes only with reviewed forward migrations.

**Handoff:** Close A1 only after every success measure has linked evidence and all
external dependencies are live in the tested environment.

## Rollout and recovery

| Phase       | Entry condition                                  | Action                                                                  | Evidence                                    | Abort/rollback condition                                                          |
| ----------- | ------------------------------------------------ | ----------------------------------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------- |
| Contract    | P0 accepted and prerequisite owners agree        | Merge target decisions and publish dependency contracts                 | Plan/PR reviews and contract tests          | Contract ambiguity or ownership overlap returns to P0                             |
| Expand      | Relevant predecessor and prerequisites are green | Apply protected reads/commands and compatible schema changes locally/CI | Clean replay, drift, pgTAP, schema revision | Privilege, replay, compatibility, or scope failure stops the stack                |
| Application | Database contract supports old and new compute   | Switch Role reads/actions slice by slice                                | Package, component, and browser evidence    | Fixture fallback, partial writes, false readiness, or PII leakage reverts compute |
| Verify      | P5 and A3 consumer are integrated                | Run P6 complete journey and update current-state docs                   | Final validation table and both CI lanes    | Any required journey or dependency remains unproven                               |

There is no destructive schema rollback. Application rollback leaves compatible
expanded objects in place; corrections use forward migrations. Existing Roles,
target history, suppressions, audits, and queued work are preserved.

## Validation evidence

| Scope             | Command or evidence                                                                                                                   | Result                                                                                                                                                                                                                                                            | SHA/date                                       | Owner                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ---------------------------- |
| P0 formatting     | `pnpm exec prettier --write docs/plans/a1-roles-home-and-create-role.md docs/PRD.md docs/BUILD_PLAN.md docs/DATABASE_ARCHITECTURE.md` | Passed                                                                                                                                                                                                                                                            | `f362a90 / 2026-09-01`                         | P0 owner                     |
| P0 diff integrity | `git diff --check`                                                                                                                    | Passed                                                                                                                                                                                                                                                            | `f362a90 / 2026-09-01`                         | P0 owner                     |
| P1 query plan     | `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` with 100 Roles, 20k candidacies, and 108k state events                                      | Passed: 57.953 ms; 51,793 shared hits; zero reads/temp spill                                                                                                                                                                                                      | P1 / 2026-09-01                                | P1 owner                     |
| P1 focused DB     | Repository tests plus `12_role_dashboard_reads.test.sql` through the rolled-back focused pgTAP run                                    | Passed: 12 repository tests; 25 pgTAP assertions                                                                                                                                                                                                                  | P1 / 2026-09-01                                | P1 owner                     |
| P1 repository     | `pnpm check`                                                                                                                          | Passed: 1,004 script, 180 domain, 111 application, 139 database, and 487 web tests plus lint/type/build gates                                                                                                                                                     | P1 / 2026-09-01                                | P1 owner                     |
| P1 database       | `pnpm check:foundation`                                                                                                               | Passed: clean replay, 368 pgTAP assertions, drift, builds, and workflow smoke                                                                                                                                                                                     | P1 / 2026-09-01                                | P1 owner                     |
| P1 browser        | `pnpm test:e2e`                                                                                                                       | Passed: 44 production and 1 development Playwright checks                                                                                                                                                                                                         | P1 / 2026-09-01                                | P1 owner                     |
| P1 remote CI      | Application and database workflows                                                                                                    | Passed: Verify and Database foundation on [PR #157](https://github.com/provena-eng/provena-os/pull/157)                                                                                                                                                           | P1 / 2026-09-01                                | Stack owner                  |
| P2 concurrency    | Forced two-session `private.create_role_draft` race with a delayed insert                                                             | Passed: `created` + `replayed`; one Role, claim, audit, target event, and Brain                                                                                                                                                                                   | P2 / 2026-09-01                                | P2 owner                     |
| P2 repository     | `pnpm check` after the full `pnpm check:foundation` run                                                                               | Passed: format, lint, architecture, types, 232 domain, 135 application, 161 database, 514 web tests, builds                                                                                                                                                       | P2 / 2026-09-01                                | P2 owner                     |
| P2 database       | `pnpm check:foundation`                                                                                                               | Passed: clean 13-migration replay, 402 pgTAP assertions, zero drift, Auth checks, builds, and workflow smoke                                                                                                                                                      | P2 / 2026-09-01                                | P2 owner                     |
| P2 browser        | `pnpm test:e2e`                                                                                                                       | Passed: 45 production and 1 development Playwright checks, including the Create Role modal at 320px with axe                                                                                                                                                      | P2 / 2026-09-01                                | P2 owner                     |
| P3 resolver       | Synthetic adapter corpus and independent security review                                                                              | Passed: 112 adapter tests; credential, login-page, SSRF, resource, redaction, and import-boundary findings resolved                                                                                                                                               | P3 / 2026-09-01                                | P3 owner                     |
| P3 repository     | `pnpm check`                                                                                                                          | Passed: format, lint, architecture, types, 250 domain, 152 application, 173 database, 112 integration, and 529 web tests plus builds                                                                                                                              | P3 / 2026-09-01                                | P3 owner                     |
| P3 database       | `pnpm check:foundation`                                                                                                               | Passed: clean 14-migration replay, 426 pgTAP assertions, zero drift, Auth checks, builds, and workflow smoke                                                                                                                                                      | P3 / 2026-09-01                                | P3 owner                     |
| P3 browser        | `pnpm test:e2e`                                                                                                                       | Passed: 45 production and 1 development Playwright checks, including atomic URL-failure-to-paste intake and axe                                                                                                                                                   | P3 / 2026-09-01                                | P3 owner                     |
| P4 review         | Complete diff review against P3                                                                                                       | Passed after wiring the fallback into the authenticated action boundary and correcting evidence wording                                                                                                                                                           | `639d4cc / 2026-09-01`                         | P4 owner                     |
| P4 repository     | `pnpm check`                                                                                                                          | Passed: format, lint, architecture, types, 1,004 script, 250 domain, 159 application, 173 database, 112 integration, and 531 web tests plus builds                                                                                                                | `639d4cc / 2026-09-01`                         | P4 owner                     |
| P4 browser        | `pnpm test:e2e`                                                                                                                       | Passed: 45 production and 1 development Playwright checks, including the disabled DNC fallback at 320 px with axe                                                                                                                                                 | `639d4cc / 2026-09-01`                         | P4 owner                     |
| P5 review         | Complete diff review against P4                                                                                                       | Passed with no material findings after narrowing the documented fallback to disabled tab controls rather than direct-route enforcement                                                                                                                            | `0fc25c6 / 2026-09-01`                         | P5 owner                     |
| P5 repository     | `pnpm check`                                                                                                                          | Passed: format, lint, architecture, types, 1,004 script, 257 domain, 159 application, 173 database, 112 integration, and 536 web tests plus builds                                                                                                                | `0fc25c6 / 2026-09-01`                         | P5 owner                     |
| P5 browser        | `pnpm test:e2e`                                                                                                                       | Passed: 45 production and 1 development Playwright checks, including neutral readiness states and locked tab controls at 320 px with axe                                                                                                                          | `0fc25c6 / 2026-09-01`                         | P5 owner                     |
| P6 review         | Complete diff review against P5                                                                                                       | Passed with no material findings; unsupported A3, B, A2, DNC, setup, and direct-route claims remain absent                                                                                                                                                        | `eb22aae / 2026-09-01`                         | P6 owner                     |
| P6 repository     | `pnpm check`                                                                                                                          | Passed: format, lint, architecture, types, 1,004 script, 257 domain, 159 application, 173 database, 112 integration, and 536 web tests plus builds                                                                                                                | `eb22aae / 2026-09-01`                         | P6 owner                     |
| P6 foundation     | `pnpm check:foundation`                                                                                                               | Passed: clean 14-migration replay, 426 pgTAP assertions, zero drift, Auth checks, builds, and workflow smoke                                                                                                                                                      | `eb22aae / 2026-09-01`                         | P6 owner                     |
| P6 browser        | `pnpm test:e2e`                                                                                                                       | Passed: 45 production and 1 development Playwright checks, including exact-one artifact counts after Draft reload/reopen and explicit fallbacks                                                                                                                   | `eb22aae / 2026-09-01`                         | P6 owner                     |
| Inline review     | Complete diff review against `main`                                                                                                   | Passed after resolving lossy-slug collision handling and the combobox-to-inline-field focus lifecycle                                                                                                                                                             | `feat/inline-company-role-intake / 2026-09-01` | Codex + independent reviewer |
| Inline repository | `pnpm check`                                                                                                                          | Passed: formatting, lint, architecture, types, unit suites, and production builds                                                                                                                                                                                 | `feat/inline-company-role-intake / 2026-09-01` | Codex                        |
| Inline database   | `pnpm check:foundation`; `pnpm db:test`; local workflow probes                                                                        | Passed clean replay, Auth, 472 pgTAP assertions, drift, and repository gates; the umbrella command could not spawn a duplicate fixed-port workflow process, while the same health, readiness, and Inngest canary contract passed against the existing local stack | `feat/inline-company-role-intake / 2026-09-01` | Codex                        |
| Inline browser    | `pnpm test:e2e:production`; development Playwright against the existing local dev server                                              | Passed: 46 production and 1 development checks, including the atomic inline-Company journey at 320 px with axe and focus assertions                                                                                                                               | `feat/inline-company-role-intake / 2026-09-01` | Codex                        |

## Open decisions

No product decision blocks the mergeable fallback stack. The external contracts
above remain dependencies for the complete A1 outcome, not invitations for A1
to choose or implement B/A3 internals. P4 therefore leaves CSV import disabled
and fail-closed: no checked or remote branch publishes the required
`B-A1-SUPPRESSION` transaction contract with import-row provenance,
Company-scoped stops, and durable provider-stop intent.
P5 likewise keeps JD, Slack, inbox warm-up, and Brain approval explicitly
unavailable until the A1 setup projection, B-A1-READ, and A2 Brain seam publish
their reviewed contracts; it disables only the downstream tab controls and does
not claim direct-route enforcement.

## Progress log

| Date       | SHA                                            | Change or evidence                                                                                                                                                                           | Next step                                                |
| ---------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 2026-09-01 | `f362a90ec70d6cca6dd73cf2f598410eae184bc6`     | Verified current fixture behavior, schema/default conflict, dormant Company Brain path, and unsafe suppression seam; activated and validated P0 plan                                         | Open the P0 PR and record its URL/head before cutting P1 |
| 2026-09-01 | `4f22319cdf4db3be6ea217d6778e83f3221956ac`     | Opened P0 as [PR #156](https://github.com/provena-eng/provena-os/pull/156) against `main` after targeted formatting and diff-integrity checks passed                                         | Cut P1 from the recorded P0 head                         |
| 2026-09-01 | `ebfbb044839a75e1309178e239a2578a4e377485`     | Recorded the P0 handoff and cut `feat/a1-live-roles-home`; absent B-A1-READ remains explicit Unavailable with no A-owned compatibility implementation                                        | Validate P1 and open its PR against P0                   |
| 2026-09-01 | P1 working tree                                | Activated protected Role dashboard reads and the live `/roles` register; final review removed B-table coupling and fixture setup claims                                                      | Run exact validation gates                               |
| 2026-09-01 | P1 working tree                                | Passed the final query plan, focused database tests, `pnpm check`, `pnpm check:foundation`, and all 45 Playwright checks                                                                     | Commit P1 and open its stacked PR                        |
| 2026-09-01 | `7c4284300029ce1ba3e25d75b9c12c8a5dc1b0e3`     | Opened P1 as [PR #157](https://github.com/provena-eng/provena-os/pull/157) against P0 after all local validation gates passed                                                                | Record the P1 handoff head and cut P2                    |
| 2026-09-01 | `5b942256087ccac0be83998720b6437bf7ea5e01`     | Recorded the P1 handoff and cut `feat/a1-create-role-draft`; dependency scan found no active A3 Company Brain or B Slack contract                                                            | Build the independent P2 core as a draft PR              |
| 2026-09-01 | `5b942256087ccac0be83998720b6437bf7ea5e01`     | P1 remote Verify and Database foundation checks passed on PR #157; P2 retained the exact green head as its base                                                                              | Validate and open the partial P2 draft                   |
| 2026-09-01 | P2 working tree                                | Implemented and validated the existing-Company Draft core through the protected command, modal, and real browser; A3 inline Company and B Slack remain unimplemented by design               | Commit P2 and open its stacked draft PR                  |
| 2026-09-01 | P2 working tree                                | Final review retained terminal failure claims, preserved committed results across disconnect cleanup, cleared corrected server errors, and tightened pending/focus/mobile tests              | Rerun final repository and browser gates                 |
| 2026-09-01 | P2 working tree                                | Final `pnpm check`, `pnpm check:foundation`, and 45-production-plus-1-development Playwright gates passed after the reviewed fixes                                                           | Commit P2 and open its stacked draft PR                  |
| 2026-09-01 | `997e0b6d0085999c317bdf93c43e8652cf3b2ffc`     | Opened the dependency-gated P2 core as draft [PR #158](https://github.com/provena-eng/provena-os/pull/158) against P1 after every applicable local gate passed                               | Record the P2 handoff and wait for both remote CI lanes  |
| 2026-09-01 | `bf458601495ab03b4708e07c9d1123f3e7e4e3d9`     | P2 remote Verify and Database foundation checks passed on [PR #158](https://github.com/provena-eng/provena-os/pull/158); cut `feat/a1-jd-url-extraction` from that exact head                | Implement the independent P3 vertical slice              |
| 2026-09-01 | P3 working tree                                | Added bounded credentialless JD extraction, exact read-only replay preflight, atomic URL provenance, paste fallback, and the accepted web composition boundary                               | Complete independent resolver and database review        |
| 2026-09-01 | P3 working tree                                | Resolved review findings for SQL null/blank fail-closed behavior, credential URL families, structural login detection, C1 controls, and computed integration-import bypasses                 | Rerun all applicable gates                               |
| 2026-09-01 | P3 working tree                                | Final `pnpm check`, `pnpm check:foundation`, and 45-production-plus-1-development Playwright gates passed; P4 dependency audit confirmed `B-A1-SUPPRESSION` is still absent                  | Commit P3 and open its stacked PR                        |
| 2026-09-01 | `aa3d6aa9f8c4e08f469263515bd5f219a6136668`     | Opened the complete P3 vertical slice as [PR #159](https://github.com/provena-eng/provena-os/pull/159) against P2 after all applicable local gates and independent reviews passed            | Record the P3 handoff and wait for both remote CI lanes  |
| 2026-09-01 | `639d4cc64cdb88874afac14e739ba8bf08e0000d`     | Opened the mergeable P4 fallback as [PR #160](https://github.com/provena-eng/provena-os/pull/160) against P3; CSV stays disabled and handcrafted upload intent fails before the Role command | Record the P4 handoff and wait for both remote CI lanes  |
| 2026-09-01 | `0fc25c63c18e5ccd62b49e0c0657360d74c45907`     | Opened the mergeable P5 fallback as [PR #161](https://github.com/provena-eng/provena-os/pull/161) against P4; setup and Brain dependencies remain explicitly unavailable and fail closed     | Record the P5 handoff and cut P6                         |
| 2026-09-01 | `eb22aae3ac0bce5f37cad3a98f05fa8c7311fa64`     | Opened mergeable P6 verification as [PR #162](https://github.com/provena-eng/provena-os/pull/162) against P5 after exact-one artifact, fallback, and all local gates passed                  | Record the P6 handoff and wait for both remote CI lanes  |
| 2026-09-01 | `feat/inline-company-role-intake` working tree | Implemented atomic inline Company and Draft Role intake with a pending Company Brain job, PII-free outbox intent, duplicate protection, accessible inline fields, and mobile browser proof   | Commit and open the PR against `main`                    |

## Completion and archive

- [ ] Outcome and acceptance criteria are evidenced.
- [ ] Every stack branch targets the recorded base and applicable CI is green.
- [ ] External dependencies and shared resources are released or handed off.
- [ ] Lasting product and architecture decisions live in canonical docs.
- [ ] Operational ownership, rollback, risks, and follow-ups are recorded.
- [ ] The plan status is `Done` or `Superseded` and its successor is linked.
