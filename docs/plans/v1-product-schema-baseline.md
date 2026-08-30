# V1 product schema baseline implementation plan

| Field                    | Value                                       |
| ------------------------ | ------------------------------------------- |
| Status                   | `Done`                                      |
| Owner                    | Provena engineering                         |
| Tracking                 | `N/A`                                       |
| Target                   | Local development, CI, and hosted staging   |
| Target branch            | `main`                                      |
| Verified repository base | `6370055713d54047f7fdeef06e8b4e123a4e6b36`  |
| Last verified            | `2026-08-30`                                |
| Review cadence           | Archived after the verified staging release |

## Outcome

Materialize the accepted V1 logical/physical database catalog as an additive,
default-deny Supabase SQL baseline. Developers receive one authoritative local
schema and Prisma projection before feature work begins, while feature slices
continue to own application commands, runtime grants, providers, workflows, and
behavioral activation.

### Success measures

- Every table in the accepted V1 catalog exists after a clean local migration
  replay, with its planned ownership, keys, checks, indexes, and RLS baseline.
- No product table is writable by web, worker, Supabase API, or browser roles
  until an owning feature explicitly activates its access path.
- Prisma's checked `app` projection and the exhaustive backup classification
  match the migrated schema.
- pgTAP, drift, generation, foundation, recovery-smoke, and repository gates pass
  from the repository-pinned Node and pnpm toolchain.
- The guarded staging release applies the same checked history and verifies the
  exact schema head, compatibility floor, target identity, privileges, and app
  readiness without touching production.

## Current evidence

| Claim                                                         | Evidence or reproduction                                                                                                         | Source/path                                                                                                                         | Verified at                                                                  |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| The frozen dormant V1 physical baseline is executable locally | Additive migration plus exact catalog/security/invariant pgTAP                                                                   | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql`, `supabase/tests/03_v1_product_schema_baseline.test.sql` | `e94d55af9790b3b4c053d49ace922a1ea224440c`, 2026-08-30                       |
| Required local gates pass                                     | `pnpm check`, `pnpm check:foundation`, and `pnpm backup:recovery:smoke`                                                          | Repository-pinned local toolchain                                                                                                   | `e94d55af9790b3b4c053d49ace922a1ea224440c`, 2026-08-30                       |
| Prisma projection matches the frozen local schema             | Protected pulls are byte-identical; validation, deterministic generation, and drift pass                                         | `packages/database/prisma/schema.prisma`, `scripts/database/prisma-projection.ts`                                                   | `e94d55af9790b3b4c053d49ace922a1ea224440c`, 2026-08-30                       |
| Hosted staging contains the dormant V1 baseline               | Protected [run 33292341368](https://github.com/provena-eng/provena-os/actions/runs/33292341368) applied and verified the release | [PR #123](https://github.com/provena-eng/provena-os/pull/123)                                                                       | `6370055713d54047f7fdeef06e8b4e123a4e6b36`, 2026-08-30; production untouched |

### Known gaps and assumptions

- The physical baseline is frozen with narrow copied ownership/provenance keys
  where composite FKs must prevent cross-scope attachment. These columns enforce
  existing Company/Role/Person/Strategy/Campaign/provider contracts; they do not
  add product concepts or activate behavior.
- Cross-row and side-effect invariants that require a domain command remain
  inactive until their owning feature supplies the protected function and
  behavioral tests. Default-deny grants prevent a dormant table from becoming a
  bypass.
- Product/provider decisions listed in the architecture remain launch gates.
  The baseline may store the facts needed by each option but cannot decide or
  activate those behaviors.
- The released staging tables remain empty and default-deny. Auth, protected
  product commands, narrow runtime grants, repositories, providers, workflows,
  UI persistence, and real mutations remain feature-owned work.
- The August 30 authorization covered the exact staging release recorded here;
  it did not authorize a production release or any future hosted mutation.

## Scope

### In scope

- PostgreSQL enums, tables, foreign keys, checks, unique constraints, indexes,
  copied ownership/provenance scope, lifecycle-safe immutable-row enforcement,
  RLS, ownership, and backup-read policy.
- One additive Supabase migration with a retained runtime compatibility floor.
- Prisma models/enums for queryable `app` relations, excluding protected schema
  revision metadata.
- pgTAP catalog, security, and representative invariant coverage.
- Backup classification, architecture/status documentation, local replay, and
  the guarded staging release.

### Non-goals

- Supabase Auth provider/hook activation, bootstrap Members, Storage buckets,
  Vault secrets, live provider-connection records, application repositories, UI
  persistence, Inngest business functions, or real external calls.
- Broad runtime table grants or placeholder business commands that could bypass
  feature-owned authorization and state-transition logic.
- Production deployment, production database mutation, backup activation, or
  recovery-project mutation.

### Constraints

- Ordered SQL in `supabase/migrations/` remains the sole DDL authority.
- The migration is additive and retains the current minimum runtime revision so
  the serving staging applications remain compatible during rollout.
- All product relations live in `app`; protected helper functions live in
  `private`; neither schema is exposed through the Supabase Data API.
- Candidate/contact/message data is classified for backup but no real PII is
  introduced by migrations, tests, or seeds.
- Local database resets and hosted releases are serialized; only the disposable
  local target may be reset.

## Sources and decisions

| Question                                  | Authority                                           | Consequence for this plan                                                                          |
| ----------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| What entities and invariants exist?       | `docs/PRD.md`, then `docs/DATABASE_ARCHITECTURE.md` | Implement the accepted V1 catalog without adding V2 concepts.                                      |
| Who owns DDL?                             | ADR 0001                                            | Supabase SQL is authoritative; Prisma mirrors it.                                                  |
| How are provider secrets represented?     | ADR 0003                                            | Store only opaque secret references; do not activate Vault.                                        |
| Which Slack topology fields are retained? | ADR 0004                                            | Preserve installation-aware tables while V1 uses one Provena-workspace app.                        |
| How is provider intent made durable?      | ADR 0005                                            | Preserve inbox/outbox/idempotency storage contracts; activation remains feature-owned.             |
| When are tables created?                  | Explicit 2026-08-29 task decision                   | Precreate the accepted baseline; supersede the prior feature-owned table-creation timing contract. |

## Architecture and contract impact

| Surface                  | Current behavior                                                   | Completed change                              | Compatibility or failure concern                                 |
| ------------------------ | ------------------------------------------------------------------ | --------------------------------------------- | ---------------------------------------------------------------- |
| Product/domain           | Fixture-backed, no persistence                                     | Dormant V1 storage contract exists            | Tables must not imply a live feature.                            |
| Data/migrations          | Frozen dormant baseline replays locally and is released to staging | Checked migration and Prisma projection match | Clean replay, FK ordering, and drift must remain exact.          |
| API/events/serialization | No product transport                                               | No activation                                 | No new public API or event payload is authorized.                |
| UI/copy/accessibility    | Fixture-backed                                                     | No change                                     | Documentation must still describe UI as fixture-backed.          |
| Providers/workflows      | Neutral foundation                                                 | Durable table shapes only                     | No provider side effect or business handler becomes live.        |
| Config/security/privacy  | Default deny                                                       | Backup-only read path; runtime remains denied | RLS/grants and PII classification must be exhaustive.            |
| Operations/observability | Staging serves the compatible schema head                          | Additive release completed                    | Prior and candidate staging runtimes must overlap the DB window. |

### Invariants

- A precreated relation is dormant until its feature owns the command, runtime
  authorization, validation, and tests.
- Runtime roles receive no broad product-table write privilege.
- Fully immutable event/content-version/decision records reject update and delete
  even after a future feature grants insert/read access.
- Sourcing results/evaluations carry exact Role, Person, Strategy, Profile, and
  nullable Candidacy provenance; Criterion Evaluations cannot cross Strategy
  versions.
- Contact-safety checks copy Role scope; Campaigns and Campaign Versions copy
  Company; Memberships copy Role/Person; Enrollments copy Campaign version,
  Candidacy, and Person; step executions copy Campaign version, Candidacy,
  provider, and channel for composite FKs.
- JD source identity, prompt content/lifecycle history, and Outbox intent remain
  immutable under their lifecycle-specific guards; `first_eligible_at` stays the
  original Outbox age anchor while retry availability may move.
- Every app table is RLS-enabled and exactly classified for backup.
- Product schema changes remain forward-only and locally replayable.

### Failure and degraded behavior

- Any incomplete catalog, drift, privilege leak, or failed local replay blocks
  staging.
- Any hosted target mismatch or incompatible serving runtime fails before
  migration mutation.
- After an additive hosted migration failure, retain the forward-applied schema
  only if the protected command verified it; repair with another reviewed forward
  migration rather than a destructive down migration.

## Delivery graph

```text
P1 ──► P2 ──► P3
```

| ID  | Outcome                                         | Branch                            | Base branch/PR | Base SHA                                   | Depends on | Owner               | Status   | PR                                                         |
| --- | ----------------------------------------------- | --------------------------------- | -------------- | ------------------------------------------ | ---------- | ------------------- | -------- | ---------------------------------------------------------- |
| P1  | Checked schema, projection, tests, and docs     | `feat/v1-product-schema-baseline` | `main`         | `a611f361c437fccbd0f96e363161e14e6ba388d9` | N/A        | Provena engineering | Complete | [#123](https://github.com/provena-eng/provena-os/pull/123) |
| P2  | Clean local validation evidence                 | `feat/v1-product-schema-baseline` | P1 result      | `e94d55af9790b3b4c053d49ace922a1ea224440c` | P1         | Provena engineering | Complete | [#123](https://github.com/provena-eng/provena-os/pull/123) |
| P3  | Guarded staging release and hosted verification | `main`                            | PR #123        | `6370055713d54047f7fdeef06e8b4e123a4e6b36` | P2         | Provena engineering | Complete | [#123](https://github.com/provena-eng/provena-os/pull/123) |

## Concurrency and conflict map

| Path or resource                          | Writers/users | Conflict or side effect    | Coordination rule                                    | Owner               |
| ----------------------------------------- | ------------- | -------------------------- | ---------------------------------------------------- | ------------------- |
| `supabase/migrations/`, `supabase/tests/` | P1, P2, P3    | Migration order and replay | Single writer; serialize DB commands                 | Provena engineering |
| `packages/database/prisma/schema.prisma`  | P1, P2        | Generated projection drift | Regenerate only from exact local replay              | Provena engineering |
| Local Supabase ports/Docker state         | P2            | Destructive local reset    | Reserve for one validation run at a time             | Provena engineering |
| Hosted staging Supabase project           | P3            | Durable shared mutation    | Protected release only after P2 and target preflight | Provena engineering |

### Handoff contract

- P1 reports the exact schema revision, catalog count, modeled deferrals, and
  changed paths.
- P2 reports exact commands, results, and whether it started any local process.
- P3 records the exact committed SHA and protected run evidence without secrets.
- The primary implementation owner resolves shared-file and integration conflicts.

## Slice details

### P1 — Materialize the dormant V1 schema contract

**Outcome:** A clean migration replay creates the accepted catalog without
activating product behavior.

**Base branch/PR:** `main`

**Base SHA:** `a611f361c437fccbd0f96e363161e14e6ba388d9`

**Depends on:** N/A

**Owned paths and resources:**

- `supabase/migrations/`, `supabase/tests/` — executable schema and pgTAP.
- `packages/database/prisma/schema.prisma` — checked query projection.
- `infrastructure/backups/production-classification.json` — exhaustive table disposition.
- Database/README/ADR documentation — current-versus-target contract.

**Acceptance criteria:**

- [x] Exact accepted table inventory is created and owned by `provena_migrator`.
- [x] Documented keys, checks, indexes, RLS, and immutable-row rules are present.
- [x] Web, worker, `anon`, `authenticated`, and `service_role` retain no direct
      product-table privileges.
- [x] The backup group has read policy/access and no product-table mutation
      privilege.
- [x] Prisma and backup inventory match the live local `app` schema exactly.

**Validation:**

- `pnpm db:reset`, `pnpm db:test`, `pnpm db:drift`, `pnpm db:generate:check`.
- `pnpm check:foundation`, `pnpm backup:recovery:smoke`, and `pnpm check`.

**Risk, rollout, and rollback:**

- Risk: the large catalog can encode an ambiguous target too early.
- Rollout: additive, empty, default-deny relations first; activate vertically.
- Rollback: the released migration is immutable; repair any defect with another
  reviewed forward migration and replay it through the same protected path.

### P2 — Prove clean local operation

**Outcome:** The repository-pinned toolchain proves replay, drift, runtime
compatibility, backup recovery, and static/application gates.

**Base branch/PR:** [PR #123](https://github.com/provena-eng/provena-os/pull/123)

**Base SHA:** `e94d55af9790b3b4c053d49ace922a1ea224440c`

**Depends on:** P1

**Acceptance criteria:**

- [x] All required local commands pass without skipped checks or worktree drift.
- [x] No unsanitized data or credentials were introduced; P2 performed no
      hosted mutation.

### P3 — Release the checked schema to staging

**Outcome:** The verified staging project reaches the new checked schema head
while current and candidate runtimes remain healthy.

**Base branch/PR:** [PR #123](https://github.com/provena-eng/provena-os/pull/123), merged to `main`

**Base SHA:** `6370055713d54047f7fdeef06e8b4e123a4e6b36`

**Depends on:** P2

**Acceptance criteria:**

- [x] The protected release verifies target project/org/region/engine/TLS and
      performs a successful dry-run before mutation.
- [x] Hosted pgTAP, migration state, runtime roles, readiness, and schema window
      pass at the exact committed SHA.
- [x] Production and recovery projects are not accessed or mutated.

## Rollout and recovery

| Phase             | Entry condition          | Action                                                 | Evidence                          | Abort/rollback condition                                |
| ----------------- | ------------------------ | ------------------------------------------------------ | --------------------------------- | ------------------------------------------------------- |
| Local replay      | P1 diff ready            | Reset disposable local Supabase and run schema tests   | Local command results             | Any replay, drift, or privilege failure                 |
| Repository gates  | Local replay green       | Run foundation, recovery smoke, and `pnpm check`       | Exact command results             | Any skipped or failed gate                              |
| Staging preflight | Clean committed main SHA | Protected target and compatibility checks plus dry-run | Workflow/preflight evidence       | Any target, engine, TLS, or compatibility mismatch      |
| Staging apply     | Preflight green          | Apply once, run hosted pgTAP and runtime verification  | Checked schema head and readiness | Forward repair if additive apply later proves defective |

## Validation evidence

| Scope             | Command or evidence                                                                                                 | Result                                                                                                                                                                                  | SHA/date                                                      | Owner               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------- |
| Repository        | `pnpm check`                                                                                                        | Passed: 973 script tests plus workspace tests, typechecks, and builds                                                                                                                   | `e94d55af9790b3b4c053d49ace922a1ea224440c`, 2026-08-30        | Provena engineering |
| Foundation        | `pnpm check:foundation`                                                                                             | Passed: clean reset, 134 pgTAP assertions, drift, and workflow canary                                                                                                                   | `e94d55af9790b3b4c053d49ace922a1ea224440c`, 2026-08-30        | Provena engineering |
| Recovery          | `pnpm backup:recovery:smoke`                                                                                        | Passed                                                                                                                                                                                  | `e94d55af9790b3b4c053d49ace922a1ea224440c`, 2026-08-30        | Provena engineering |
| Remote CI         | PR application and database workflows                                                                               | Green                                                                                                                                                                                   | [PR #123](https://github.com/provena-eng/provena-os/pull/123) | Provena engineering |
| Remote staging    | [Protected run 33292341368](https://github.com/provena-eng/provena-os/actions/runs/33292341368)                     | Passed identity, preflight, build, migration, hosted verification, compatibility rechecks, workflow/web candidate checks and promotions, registry sync, canary, liveness, and readiness | `6370055713d54047f7fdeef06e8b4e123a4e6b36`, 2026-08-30        | Provena engineering |
| Hosted deployment | GitHub deployment `6163143769`; workflow `dpl_BsqtJynAi8JMseJjAYHKWHFGpoAp`; web `dpl_J1VY8TfYin1yiQgGB4ows35pioWk` | Successful; database `20260827114317..20260830020852`, candidate runtime `20260828111059..20260830020852`; production untouched                                                         | `2026-08-30T04:22:18Z` to `2026-08-30T04:28:37Z`              | Provena engineering |

## Decisions and follow-ups

| Decision                                                           | Options/tradeoff                                                   | Owner               | Needed by      | Status/evidence                          |
| ------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------- | -------------- | ---------------------------------------- |
| Exact product semantics that the architecture marks unresolved     | Keep as launch gates; do not encode one option in dormant DDL      | Product/engineering | Owning feature | Open in `docs/DATABASE_ARCHITECTURE.md`  |
| Permission to commit, push, and dispatch protected staging release | Required because hosted provisioning rejects dirty database inputs | Repository owner    | P3             | Resolved for PR #123 and run 33292341368 |

## Progress log

| Date       | SHA                                        | Change or evidence                                                                                                                                                 | Next step                                                                                                 |
| ---------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| 2026-08-29 | `a611f361c437fccbd0f96e363161e14e6ba388d9` | Verified foundation-only current state, local toolchain, and protected staging path                                                                                | Implement P1                                                                                              |
| 2026-08-29 | Working tree                               | Froze the physical baseline; clean reset and pgTAP pass                                                                                                            | Regenerate Prisma, complete repository gates, then seek separate staging authority                        |
| 2026-08-29 | Working tree                               | Completed the 86-model/23-enum Prisma projection, backup classification, local replay, 134 pgTAP assertions, static/application checks, builds, and workflow smoke | Obtain commit/push authority so Git-backed drift/recovery gates and the protected staging release can run |
| 2026-08-30 | `e94d55af9790b3b4c053d49ace922a1ea224440c` | Passed `pnpm check` (973 script tests plus workspace gates), `pnpm check:foundation` (including 134 pgTAP assertions and drift), and backup recovery smoke         | Merge the reviewed change and run the protected staging release                                           |
| 2026-08-30 | `6370055713d54047f7fdeef06e8b4e123a4e6b36` | PR #123 merged; remote application/database CI passed; protected run 33292341368 applied and verified the baseline without touching production                     | Archive the plan; activate tables only through feature-owned vertical slices                              |

## Completion and archive

- [x] Outcome and acceptance criteria are evidenced.
- [x] Applicable local and remote checks are green.
- [x] Shared local and hosted resources are released.
- [x] Lasting timing decision is reflected in canonical architecture docs/ADR.
- [x] Operational evidence and residual feature-owned work are recorded.
- [x] Plan status is `Done` or `Superseded`.
