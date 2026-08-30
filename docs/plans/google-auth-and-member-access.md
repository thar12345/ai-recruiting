# Google Auth and member access implementation plan

| Field                    | Value                                            |
| ------------------------ | ------------------------------------------------ |
| Status                   | `In review`                                      |
| Owner                    | Provena engineering                              |
| Tracking                 | `N/A`                                            |
| Target                   | V1 Auth and member allowlist                     |
| Target branch            | `main`                                           |
| Verified repository base | `5bfba64f9758d968f3bc174808d49828213fc905`       |
| Last verified            | `2026-08-30`                                     |
| Review cadence           | Every stack head, material rebase, and CI result |

## Outcome

Provena operators enter the existing recruiting workspace through Google-only
Supabase Auth. A current active Member is the continuing authorization boundary:
an allowlisted Google identity reaches `/roles`, a denied identity sees only the
generic not-authorized state, and revocation blocks the next protected request.
The same feature makes the Google-email allowlist safely editable in Settings.

The stack activates authentication around the existing fixture-backed product
screens. It does not make Roles, sourcing, outreach, Triage, provider execution,
or their mutations database-backed.

### Success measures

- `/login` contains the Provena mark and one “Sign in with Google” action, with
  no password, magic-link, phone, or self-sign-up surface.
- The OAuth flow uses PKCE, accepts only a verified Google identity, rechecks the
  current Member, binds its Auth user atomically, and redirects only to `/roles`.
- Every human product page, Server Action, and human Route Handler performs the
  common current-Member check; anonymous APIs receive `401` and forbidden APIs
  receive `403` rather than an HTML redirect.
- Revoking a Member denies their next protected request without waiting for a
  Supabase token to expire.
- Settings can add/reactivate and revoke normalized Google emails, writes an
  audit event for each change, preserves historical Members, and cannot revoke
  the final active Member.
- Local and CI coverage uses synthetic identities and never calls Google or a
  hosted Supabase project.
- The repository, browser, database-foundation, and backup-recovery gates pass
  on the completed stack, and both GitHub workflows are green on every PR head.

## Current evidence

| Claim                                                                                           | Evidence or reproduction                                                 | Source/path                                                                                                                                              | Verified at                                            |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Product screens are deterministic fixtures, not live workflows                                  | `git status --short --branch`; inspect documented frontend boundary      | `README.md`, `docs/design_handoff_provena_os/README.md`                                                                                                  | `5bfba64f9758d968f3bc174808d49828213fc905`, 2026-08-30 |
| Login, denial, shell identity, sign-out, and Settings membership controls are presentation-only | Inspect the current page/component implementations                       | `apps/web/src/app/(auth)`, `apps/web/src/components/product/app-shell.tsx`, `apps/web/src/features/settings/components/settings-screen.tsx`              | same base/date                                         |
| Root proxy protects only the development design-system route outside development                | Inspect matcher and response                                             | `apps/web/src/proxy.ts`                                                                                                                                  | same base/date                                         |
| `app.members` exists but is default-deny and has no repository/command surface                  | Inspect migration grants, pgTAP, Prisma projection, and database exports | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql`, `supabase/tests/03_v1_product_schema_baseline.test.sql`, `packages/database` | same base/date                                         |
| Supabase Auth is scaffolded locally without a provider, hook, user, or live sign-in             | Inspect local config and seeds                                           | `supabase/config.toml`, `supabase/seeds`                                                                                                                 | same base/date                                         |
| Hosted staging has the dormant schema but Auth remains inactive; production is untouched        | Documented release evidence                                              | `README.md`, `docs/ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md`                                                                                               | same base/date                                         |

### Known gaps and assumptions

- The PRD phrase “only public route” means `/login` is the sole anonymous human
  product entry page. OAuth callback, generic denial, static assets, liveness,
  bearer-authenticated readiness, and future signed ingress are narrow protocol
  or machine boundaries, not public product data.
- A Before User Created denial can prevent creation of a Supabase session. The
  not-authorized state therefore renders without product authorization, reveals
  no allowlist details, and has an idempotent sign-out action.
- The web app will not receive a Supabase service-role secret. Current Member
  status is the primary revocation control; global Auth-session deletion remains
  an optional defense for a future reviewed Admin-API credential boundary.
- Enabling Google in hosted Supabase and configuring Google credentials, exact
  redirect URLs, the Auth hook, and the first hosted Member are separate protected
  operations. This implementation records the procedure but performs none of
  those hosted mutations.
- V1 email normalization is trim plus lowercase, stored and compared through
  `citext`. Internationalized-address canonicalization is not introduced.

## Scope

### In scope

- Google-only Supabase Auth admission, PKCE callback, cookie refresh, logout,
  current Member authorization, and real member identity in the app shell.
- A forward migration for the Before User Created hook and narrow protected
  membership lookup/binding commands with exact grants and RLS behavior.
- An audited, environment-confirmed first-Member bootstrap command.
- Add/reactivate/list/revoke allowlist commands and the Settings interaction.
- Synthetic local Auth fixtures/session setup, unit/component/pgTAP/integration/
  browser coverage, and bound-Member backup-recovery coverage.
- Current-boundary, local-development, configuration, activation, rollback, and
  operations documentation required by the feature.

### Non-goals

- A client login, role/permission model, password or email login, self-sign-up,
  multi-factor authentication, or account linking.
- Making fixture-backed recruiting pages persistent or activating provider,
  Slack, AI, outreach, or workflow behavior.
- A Supabase service-role credential in the web runtime or Google provider-token
  storage/offline access.
- Hosted Google/Supabase configuration, a staging release, production access,
  deployment, or real-user creation.

### Constraints

- Supabase SQL migrations remain the only DDL authority. Released migrations are
  immutable and schema changes are forward-only.
- The browser never queries `app` tables. Member data crosses the server boundary
  only as the minimal display/allowlist DTO required by the current screen.
- Proxy performs verified optimistic session checks and cookie refresh only; it
  does not query PostgreSQL or replace page/action/handler authorization.
- No secret, token, Auth payload, personal data, or provider error text enters
  logs, events, test artifacts, plans, or pull-request evidence.
- Runtime production dependencies are exact-pinned. UI uses existing shadcn
  primitives, semantic tokens, documented type roles, and catalogue copy.
- Local database resets, E2E servers, and backup smoke tests use the fixed shared
  ports and must be serialized.

## Sources and decisions

| Question                            | Authority                                                            | Consequence for this plan                                                                                                |
| ----------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| What is the product Auth behavior?  | `docs/PRD.md` V1-SCR-1 and V1-PLT-4…7                                | Google only; active-email allowlist; protected human surfaces; editable Settings list.                                   |
| How does Supabase Auth integrate?   | `docs/TYPESCRIPT_ARCHITECTURE.md`, `docs/SUPABASE_IMPLEMENTATION.md` | `@supabase/ssr`, PKCE, verified user/claims, database hook, atomic binding, continuing Member check.                     |
| Who owns schema and access control? | ADR 0001, `docs/DATABASE_ARCHITECTURE.md`                            | Forward Supabase migration; protected functions; exact grants/RLS; Prisma is a query projection only.                    |
| What may remain unauthenticated?    | PRD plus existing operations contracts                               | Only login is a public product page; callback/denial/health/readiness/static assets retain narrow non-product treatment. |
| What is live after this stack?      | Checked code and `README.md` boundary                                | Auth and membership become live; recruiting workflows remain fixture-backed and mutation-free.                           |
| May hosted Auth be activated now?   | Repository authority and deployment contract                         | No. Record a runbook and exact prerequisites; require separate task-specific approval later.                             |

## Architecture and contract impact

```text
Google OAuth
    │
    ▼
Supabase Auth ── Before User Created hook ──► active app.members email?
    │ code / generic denial                         │
    ▼                                               ▼
/auth/callback ── providerless verified session ──► atomic bind / current Member
    │                                               │
    ├── denied ──► /not-authorized                  │
    └── allowed ─► /roles                           │
                                                    ▼
Every protected page/action/human API ── requireMember() ── app.members
```

| Surface                  | Current behavior                                                    | Intended change                                                                | Compatibility or failure concern                                               |
| ------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Product/domain           | No live authenticated Member                                        | Normalized identity and Member authorization errors/DTOs                       | Do not turn Auth into a general permission system.                             |
| Data/migrations          | Dormant `app.members`, no runtime access                            | Hook and narrow membership commands/grants                                     | Hook must fail closed; concurrent binding/revocation must preserve invariants. |
| API/events/serialization | Health public, readiness bearer-authenticated, no human product API | Common human `401`/`403` guard contract; callback is fixed-destination         | Do not redirect APIs to HTML or place identity/PII in events.                  |
| UI/copy/accessibility    | Fixture login/denial/shell/Settings                                 | Real Google action, logout, identity, and allowlist states                     | Preserve exact one-action login and keyboard/focus/contrast behavior.          |
| Providers/workflows      | No Auth provider live                                               | Local synthetic Auth only; hosted Google activation documented                 | PR CI must never contact Google or hosted Supabase.                            |
| Config/security/privacy  | Public Supabase URL/key validated; signup disabled                  | Credential-free local hook config, exact redirect/provider activation contract | OAuth needs new-user admission while every non-Google path stays disabled.     |
| Operations/observability | Auth excluded from release/recovery contract                        | Sanitized Auth activation and recovery checks                                  | Bound `auth_user_id` FKs must not break app-only backup recovery.              |

### Route authorization matrix

| Route class          | Examples                                                              | Proxy behavior                                       | Final authorization                                                      |
| -------------------- | --------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------ |
| Public product entry | `/login`                                                              | Refresh if a cookie exists; otherwise continue       | Active Member redirects to `/roles`; otherwise show login.               |
| Auth transition      | `/auth/callback`, `/not-authorized`                                   | Continue while preserving refreshed cookies          | Callback validates input/session/Member; denial exposes no product data. |
| Protected human page | `/`, `/roles`, deep role routes, `/triage`, `/companies`, `/settings` | Anonymous redirect to `/login`                       | Each leaf page/action calls current `requireMember()`.                   |
| Human API            | Future `/api/*` product handlers                                      | Anonymous JSON `401`                                 | Handler calls common guard and maps forbidden to `403`.                  |
| Operations           | `/api/health`, `/api/ready`                                           | Preserve current boundary                            | Health remains shallow; readiness retains bearer authentication.         |
| Development-only     | `/dev/design-system`                                                  | Production bare `404`; development session prefilter | Development page requires a current Member.                              |
| Static/framework     | `/_next/*`, `/brand/*`                                                | Excluded                                             | No product data.                                                         |

### Invariants

- Authentication proves a Google identity; current active `app.members` state
  authorizes product access. Neither one alone is sufficient.
- The hook, callback, and continuing guard use the same normalized email rule.
- A Member binds to at most one Auth user, and an Auth user binds to at most one
  Member. A losing concurrent bind fails closed.
- A Member row is reactivated or revoked, never deleted. Historical authorship
  remains valid.
- At least one active Member remains after every Settings mutation.
- The hook owner is non-login with an empty search path. Only
  `supabase_auth_admin` executes the hook and receives no direct Member read.
- Web runtime access is through exact protected functions/repository methods;
  API roles and the browser receive no `app` access.
- All session-handling responses are private/no-store and preserve every Supabase
  cookie attribute when a redirect or JSON response replaces `NextResponse.next`.
- The callback defers cookie writes and replaces the one-time provider-bearing
  OAuth result with a verified Supabase-only session before commit. Failure or
  denial never commits an intermediate Google provider token.
- No arbitrary `next` or query-string value becomes a redirect destination.

### Failure and degraded behavior

- Malformed/wrong-provider/unverified/absent/revoked hook inputs return the same
  generic denial without exposing whether an email is listed.
- Missing/invalid callback state, code exchange failure, identity mismatch, bind
  conflict, or revoked membership clears the local session when possible and
  lands on a fixed safe Auth state.
- Supabase or PostgreSQL unavailability never grants access. Pages fail closed;
  human APIs return a safe unavailable response without provider/database detail.
- Sign-out is idempotent, uses POST/Server Action semantics, clears browser Auth
  state, and returns to `/login` even when no session exists.
- Backup recovery recreates only minimal temporary Auth FK placeholders inside
  the isolated target, clears Member bindings, removes the placeholders, and
  verifies that no usable Auth identities, sessions, or credentials remain.

## Delivery graph

```text
P1 plan
  └──► P2 admission and recovery foundation
         └──► P3 guarded Google-authenticated app
                └──► P4 editable member allowlist
```

| ID  | Outcome                                                    | Branch                            | Base branch/PR                                           | Base SHA                                   | Depends on | Owner               | Status    | PR                                                         |
| --- | ---------------------------------------------------------- | --------------------------------- | -------------------------------------------------------- | ------------------------------------------ | ---------- | ------------------- | --------- | ---------------------------------------------------------- |
| P1  | Checked plan and decision boundary                         | `docs/plan-google-auth-allowlist` | `main`                                                   | `5bfba64f9758d968f3bc174808d49828213fc905` | N/A        | Provena engineering | In review | [#125](https://github.com/provena-eng/provena-os/pull/125) |
| P2  | Fail-closed admission, binding, bootstrap, and recovery    | `feat/auth-admission-foundation`  | [P1](https://github.com/provena-eng/provena-os/pull/125) | `7ef412fb5d0aef00d3ff2f58db01223f7fc795f2` | P1         | Provena engineering | In review | [#126](https://github.com/provena-eng/provena-os/pull/126) |
| P3  | Google login, callback, guards, logout, and shell identity | `feat/google-auth-guarded-app`    | [P2](https://github.com/provena-eng/provena-os/pull/126) | `14468213e93b8036fd60a00a35644c86d2aa4a17` | P2         | Provena engineering | In review | [#127](https://github.com/provena-eng/provena-os/pull/127) |
| P4  | Audited Settings allowlist management                      | `feat/member-allowlist-settings`  | [P3](https://github.com/provena-eng/provena-os/pull/127) | `b295ead09b941a93e5e5e7d0a2a0598941cedf6a` | P3         | Provena engineering | In review | [#128](https://github.com/provena-eng/provena-os/pull/128) |

### Stack rules

- Every PR targets its immediate predecessor and links this plan.
- P2 remains expand-compatible: old runtimes continue to serve after its additive
  migration. P3 raises the web runtime minimum schema revision to the Auth head.
- Each PR runs `pnpm check`; database-object PRs also run the foundation and
  recovery lanes; user-visible PRs also run Playwright and visual QA.
- Hosted activation is not a fifth stack PR or an implied side effect. It occurs
  only after merge under a separately approved runbook execution.

## Concurrency and conflict map

| Path or resource                                          | Writers/users         | Conflict or side effect                        | Coordination rule                                                         | Owner               |
| --------------------------------------------------------- | --------------------- | ---------------------------------------------- | ------------------------------------------------------------------------- | ------------------- |
| `supabase/migrations`, `supabase/tests`, schema revisions | P2, P4                | Ordered forward history and destructive replay | One migration writer; serialize reset/test/drift                          | Primary implementer |
| `packages/database` and generated Prisma client           | P2, P3, P4            | Shared adapter/interface and generated output  | Update public interface per slice; never commit generated client          | Primary implementer |
| `apps/web/src/proxy.ts`, Auth modules, route pages        | P3, P4                | One proxy and repeated guard seams             | P3 owns routing; P4 reuses the guard without changing classification      | Primary implementer |
| `apps/web/messages/en.json`, Settings screen              | P3, P4                | Shared catalogue/component                     | P3 changes Auth/shell only; P4 owns Settings copy/UI                      | Primary implementer |
| `pnpm-lock.yaml`                                          | P3                    | Global dependency graph                        | Exact-pin Auth dependencies once; no incidental upgrades                  | Primary implementer |
| Local Supabase ports and Docker volumes                   | P2, P3, P4 validation | Reset destroys disposable local state          | Serialize commands; verify loopback identity; stop only started processes | Primary implementer |
| Playwright ports 3100/3101                                | P3, P4 validation     | Server collision                               | One browser suite at a time                                               | Primary implementer |
| Hosted Supabase/Google/Vercel                             | Activation only       | Durable shared mutation                        | No access in this stack; separate approval and target preflight           | Repository owner    |

### Handoff contract

- Each slice records its exact branch point, changed contract, commands/results,
  migrations/schema window, side effects, and remaining risk in this plan.
- The primary implementer resolves shared-file conflicts and confirms a clean
  worktree before branch/PR handoff.
- Any local server or database process is reported and stopped only if this work
  started it; disposable data is never confused with hosted state.

## Slice details

### P1 — Define the executable Auth delivery contract

**Outcome:** Reviewers can evaluate one explicit product, security, route,
recovery, validation, and stack contract before implementation details land.

**Base branch/PR:** `main`

**Base SHA:** `5bfba64f9758d968f3bc174808d49828213fc905`

**Depends on:** N/A

**Owned paths and resources:**

- `docs/plans/google-auth-and-member-access.md` — active coordination contract.

**Acceptance criteria:**

- [x] Current and target behavior are separated and evidenced.
- [x] Route exceptions, authorization layers, normalization, recovery, rollout,
      and hosted-activation authority are explicit.
- [x] Every downstream PR has a coherent outcome, base, acceptance criteria,
      validation, and rollback boundary.

**Validation:**

- Prettier on this plan, `git diff --check`, and manual verification of every
  referenced path/command.

**Risk, rollout, and rollback:**

- Risk: a plan can drift from reviewed code.
- Rollout: update it on each branch head and material rebase.
- Rollback: mark it Superseded or delete an abandoned unmerged draft; it creates
  no runtime state.

### P2 — Enforce Auth admission and durable Member identity

**Outcome:** The database admits only active allowlisted Google identities,
binds them atomically, supports a safe first-Member bootstrap, and remains
recoverable when Member rows contain Auth foreign keys.

**Base branch/PR:** [P1 #125](https://github.com/provena-eng/provena-os/pull/125)

**Base SHA:** `7ef412fb5d0aef00d3ff2f58db01223f7fc795f2`

**Depends on:** P1

**Owned paths and resources:**

- `supabase/migrations`, `supabase/tests`, `supabase/config.toml` — hook,
  protected commands, grants/RLS, local hook registration, and pgTAP.
- `packages/domain`, `packages/application`, `packages/database` — normalized
  identity/Member types, authorization port/use case, and database adapter.
- `scripts/members`, backup recovery scripts/tests, root scripts — bootstrap and
  bound-Member recovery proof.
- Schema compatibility, backup classification, and relevant database/local docs.

**Acceptance criteria:**

- [x] The hook accepts only a Google provider with provider-verified normalized
      email matching an active Member and generically denies every other input.
- [x] The local Auth config keeps global creation behind the exact Before User
      Created hook while anonymous, SMS, and every external provider remain
      disabled. Its email setting exists only for the synthetic fixture's
      owner-created-user password grant; a public signup proof is denied by the
      Google-only hook and leaves no matching Auth user or identity.
- [x] Only `supabase_auth_admin` can execute the hook; it cannot select Members.
- [x] Lookup and first-login binding use narrow protected functions and reject
      revoked, mismatched, already-bound, and losing concurrent identities.
- [x] Bootstrap inserts/reactivates only while no active Member exists, permits
      only an idempotent rerun for the same sole active email, records a system
      audit event, creates no Auth user, and rejects ambiguous, relabeled, or
      production-unsafe invocation.
- [x] Backup recovery succeeds with a bound synthetic Member while restoring no
      usable Auth user, identity, token, or credential.
- [x] The migration is additive and keeps the prior runtime minimum compatible.

**Validation:**

- Focused package/script tests and pgTAP during development.
- `pnpm check`, `pnpm check:foundation`, and
  `pnpm backup:recovery:smoke` before handoff.

**Risk, rollout, and rollback:**

- Risk: a hook/grant error can lock out allowed operators or expose membership;
  an unhandled Auth FK can break recovery.
- Rollout: additive schema first with Auth still hosted-inactive.
- Rollback: do not down-migrate a released schema; disable an activated hosted
  hook/provider through the approved runbook and forward-repair SQL/code.

### P3 — Guard the existing app with Google Auth

**Outcome:** Anonymous users see login; active Members can use every existing
fixture-backed workspace; denied/revoked identities see no product data; session
refresh and logout work through Supabase SSR.

**Base branch/PR:** P2 branch/PR

**Base SHA:** `14468213e93b8036fd60a00a35644c86d2aa4a17`

**Depends on:** P2

**Owned paths and resources:**

- Exact-pinned Supabase dependencies and lockfile.
- `apps/web/src/lib/supabase`, `apps/web/src/lib/auth`, callback/action modules,
  root proxy, protected pages, shell, Auth copy, and route tests.
- Synthetic local Auth fixture/session helper, Playwright configuration/specs,
  CI browser setup, and current-boundary/development/activation docs.

**Acceptance criteria:**

- [x] Login renders only the Provena mark and one Google action and initiates
      Google PKCE with the exact configured callback.
- [x] Callback runtime-validates its query and verified user, ignores hostile
      redirect input, rechecks/binds the Member, and returns fixed safe redirects.
- [x] Proxy uses verified claims for optimistic handling, preserves every cookie
      and private/no-store header, and never queries the Member database.
- [x] Every protected leaf page and action/handler calls the cached continuing
      guard; API failures are `401`/`403`, not redirects.
- [x] Production design-system remains a bare `404`; health and readiness retain
      their existing operational contracts.
- [x] Shell uses the current Member’s minimal display DTO and has an operative,
      idempotent sign-out action; revoked membership fails on the next request.
- [x] Existing fixture route/accessibility tests run as a synthetic active Member;
      separate anonymous/denied/logout tests cover Auth without contacting Google.
- [x] README and canonical status docs distinguish live Auth from still-fixture
      recruiting workflows and state that hosted activation is pending.

**Validation:**

- Focused web/package tests during development.
- `pnpm check`, `pnpm test:e2e`, and `pnpm check:foundation` before handoff.
- Browser visual/interactive inspection at desktop and 320px mobile widths.

**Risk, rollout, and rollback:**

- Risk: lost refresh cookies cause random logout; layout-only guards allow stale
  navigation; overbroad proxy rules break assets or operational probes.
- Rollout: application requires the P2 schema head; hosted Auth remains disabled
  until a separate activation approval.
- Rollback: roll the web runtime back while the additive P2 schema remains; if
  hosted Auth was separately activated, disable it through the runbook.

### P4 — Make the Settings allowlist authoritative

**Outcome:** Active Members can add/reactivate or revoke Google-email access from
the existing Settings screen without deleting history or locking out the team.

**Base branch/PR:** [P3 #127](https://github.com/provena-eng/provena-os/pull/127)

**Base SHA:** `b295ead09b941a93e5e5e7d0a2a0598941cedf6a`

**Depends on:** P3

**Owned paths and resources:**

- Forward membership-command migration and pgTAP.
- Domain/application/database add/list/revoke behavior and tests.
- Settings Server Action/client composition, catalogue copy, and browser tests.

**Acceptance criteria:**

- [x] Email input is runtime-validated, trimmed/lowercased, and add is idempotent
      for an active Member while reactivating the historical row when revoked.
- [x] Revoke uses expected `lock_version`, serializes active-member changes,
      records the actor/timestamp/audit event, and rejects the final active Member.
- [x] A revoked current session loses page/API access on its next request.
- [x] Settings exposes accessible pending, validation, conflict, success, empty,
      and dependency-failure behavior with catalogue-backed copy.
- [x] Tests cover normalization, duplicate/reactivation, stale version, concurrent
      last-member attempts, self-revocation with another Member present, and
      current-session revocation.

**Validation:**

- Focused domain/application/database/web tests and pgTAP during development.
- `pnpm check`, `pnpm test:e2e`, `pnpm check:foundation`, and
  `pnpm backup:recovery:smoke` before handoff.
- Browser visual/interactive inspection at desktop and 320px mobile widths.

**Risk, rollout, and rollback:**

- Risk: concurrent revocation can remove the final Member without a database
  lock; stale UI can overwrite a newer change.
- Rollout: additive command migration, compatible app update, then separately
  approved hosted Auth activation.
- Rollback: roll back UI/runtime while keeping forward-applied commands dormant;
  restore a Member only through the audited bootstrap/Settings command.

## Rollout and recovery

| Phase             | Entry condition                            | Action                                                                                     | Evidence                                      | Abort/rollback condition                                                          |
| ----------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------ | --------------------------------------------- | --------------------------------------------------------------------------------- |
| Local admission   | P2 implementation ready                    | Replay disposable Supabase; exercise hook/binding/bootstrap/recovery                       | pgTAP, integration, recovery smoke            | Any privilege leak, denial mismatch, bind race, or restore failure                |
| Local app         | P3/P4 code ready on required schema        | Run synthetic Auth browser flows and all fixture routes                                    | Unit, Playwright, axe, screenshots            | Any anonymous product exposure, cookie loss, inaccessible state, or provider call |
| Review stack      | Each local head green                      | Push branch and open PR against immediate predecessor                                      | PR links and both workflow runs               | Any red CI or incorrect base                                                      |
| Hosted preflight  | Stack merged and separate approval granted | Verify target/project/origin, bootstrap Member, configure exact redirects/Google/hook      | Sanitized protected run evidence              | Any target mismatch, alternate provider, missing hook, or non-generic denial      |
| Hosted activation | Preflight green                            | Enable Google-only sign-in and perform a real Google callback plus allow/deny/revoke smoke | Fixed-route results and current-Member denial | Disable provider/hook and roll web back; do not weaken allowlist                  |

Hosted activation uses distinct local/staging/production Google OAuth clients,
exact callback URLs, no wildcard production redirects, and only identity scopes.
It stores no Google provider access or refresh token. Local and CI tests
intentionally do not exercise Google itself, so the first real callback is a
required staging activation check. Production remains out of scope until its
own approval and resources exist.

## Validation evidence

| Scope                             | Command or evidence                                                                              | Result | SHA/date                        | Owner               |
| --------------------------------- | ------------------------------------------------------------------------------------------------ | ------ | ------------------------------- | ------------------- |
| P1 docs                           | Prettier, `git diff --check`, path/link verification                                             | Passed | `7ef412fb`, 2026-08-30          | Provena engineering |
| P2 repository/foundation/recovery | `pnpm check`; `pnpm check:foundation`; `pnpm backup:recovery:smoke`                              | Passed | `e562595`, 2026-08-30           | Provena engineering |
| P3 repository/browser/foundation  | `pnpm check`; `pnpm test:e2e`; `pnpm check:foundation`; visual QA                                | Passed | `b295ead0`, 2026-08-30          | Provena engineering |
| P4 repository/browser/recovery    | `pnpm check`; `pnpm test:e2e`; `pnpm backup:recovery:smoke`; `pnpm audit`; visual QA             | Passed | `5c34251`, 2026-08-30           | Provena engineering |
| P4 database foundation            | `pnpm check:foundation`: Auth/concurrency verification, 231 pgTAP assertions, drift, integration | Passed | `2a7e659`, 2026-08-30           | Provena engineering |
| Remote CI                         | `Verify` and `Database foundation` on every PR                                                   | Passed | `#125`–`#128` heads, 2026-08-30 | Provena engineering |

## Decisions

| Decision               | Options/tradeoff                                                                                              | Owner               | Needed by  | Status/evidence                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------- | ---------- | ---------------------------------------------------------------------- |
| Public-route wording   | Literal single route would break OAuth/denial/operations; classify narrow protocol/machine exceptions instead | Provena engineering | P1         | Resolved by route matrix; no product data exposed                      |
| First-time denied user | Require a session (impossible after hook denial) or render generic denial without product authorization       | Provena engineering | P3         | Resolved: generic denial and idempotent logout                         |
| Revocation guarantee   | Add Admin secret for global logout or use current Member as primary gate                                      | Provena engineering | P4         | Resolved: no service-role secret; next-request denial is authoritative |
| Login composition      | Wireframe title versus task/PRD “logo + one button”                                                           | Product authority   | P3         | Resolved in favor of task/PRD; no title                                |
| Hosted activation      | Perform during stack creation or require separate protected approval                                          | Repository owner    | Post-merge | Resolved: documentation only in this task                              |

## Progress log

| Date       | SHA                                        | Change or evidence                                                                                                                                                                                    | Next step                    |
| ---------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| 2026-08-30 | `5bfba64f9758d968f3bc174808d49828213fc905` | Verified clean current boundary, PRD, target Auth/database/TypeScript contracts, routes, tests, CI, and hosted status                                                                                 | Complete and validate P1     |
| 2026-08-30 | `7ef412fb5d0aef00d3ff2f58db01223f7fc795f2` | Committed the executable Auth delivery plan after Prettier, diff, and reference verification                                                                                                          | Implement and validate P2    |
| 2026-08-30 | `e5625959924322c6dafc0f78370eb9107c758f1e` | Validated and opened [P2 #126](https://github.com/provena-eng/provena-os/pull/126) with the admission and recovery foundation                                                                         | Monitor P2 CI and start P3   |
| 2026-08-30 | `14468213e93b8036fd60a00a35644c86d2aa4a17` | P2 documentation head passed both GitHub checks; branched P3 from the recorded review head                                                                                                            | Implement and validate P3    |
| 2026-08-30 | `c9d315cfc6b23c308a0d5644f35211c7eaeb2dc9` | Passed 1,672 repository tests, 24 browser tests, 187 pgTAP assertions, and desktop/mobile visual QA; opened [P3 #127](https://github.com/provena-eng/provena-os/pull/127)                             | Monitor P3 CI and start P4   |
| 2026-08-30 | `b295ead09b941a93e5e5e7d0a2a0598941cedf6a` | P3 passed both GitHub workflows after adding the keyboard-menu focus regression                                                                                                                       | Validate and publish P4      |
| 2026-08-30 | `5c3425161e6447f3b473332dbd99ea062916be4a` | Passed 1,747 repository tests, 27 browser tests, 231 pgTAP assertions, recovery smoke, audit, axe, and desktop/mobile visual QA; opened [P4 #128](https://github.com/provena-eng/provena-os/pull/128) | Monitor the complete stack   |
| 2026-08-30 | `68f727462c3d5eeefad52a909b43c3e85fb62800` | `Verify` and `Database foundation` passed on P4; the same two workflows are green on every stack PR                                                                                                   | Record final review evidence |

## Completion and archive

- [x] Outcome and acceptance criteria are evidenced.
- [x] Every stack branch targets the recorded base and applicable CI is green.
- [x] Shared resources are released and synthetic fixtures remain local/test-only.
- [x] Lasting product, architecture, recovery, and operations status is current.
- [x] Hosted activation remains unperformed unless separately approved and linked.
- [ ] Plan status is `Done` or `Superseded` and its successor is linked.
