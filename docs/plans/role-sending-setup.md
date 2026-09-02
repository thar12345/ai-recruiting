# Role sending setup implementation plan

| Field                    | Value                                                          |
| ------------------------ | -------------------------------------------------------------- |
| Status                   | `Draft`                                                        |
| Owner                    | `Tharsihan`                                                    |
| Tracking                 | `N/A`                                                          |
| Target                   | `V1`                                                           |
| Target branch            | `main`                                                         |
| Verified repository base | `496280541ddd1a8250f67e6d94b3f390495ebd5e`                     |
| Last verified            | `2026-09-01`                                                   |
| Review cadence           | Before each slice starts, and when the Instantly adapter lands |

Supersedes [`role-scoped-sending-inboxes.md`](./role-scoped-sending-inboxes.md),
whose outcome — a Role holding several inboxes and summing their caps — is
reversed by the one-inbox rule below.

## Outcome

A CPL sets up sending for a Role from one button and one modal. The modal asks
the four questions setup actually has — which domain, which mailbox, who the
mail comes from, and what it is signed with — and each question collapses to a
statement when only one answer exists. Once a Role is set up the button is gone
and the Outreach card is a status surface only.

Underneath, a Role holds exactly one mailbox, a mailbox held by nobody is a
spare any Role at that Company may claim, and archiving a Role returns its
mailbox to the spare pool.

### Success measures

- Setting up the first Role at a new Company takes one modal: order a domain,
  order a mailbox, accept or edit the sender identity, confirm.
- Setting up a second Role at the same Company offers the existing domain and
  any spare mailbox as choices, and never silently reuses a mailbox another Role
  holds.
- Archiving a Role makes its mailbox claimable by another Role with no operator
  action in between.
- A mailbox address the client asked for is accepted, including a personal name.
- Provena never writes a daily cap, and never refuses a launch for lack of one.

## Current evidence

| Claim                                                                                              | Evidence or reproduction                                              | Source/path                                                        | Verified at          |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------- |
| Ordering a domain and claiming a spare are separate controls in separate places                    | `pnpm --filter @provena/web test:e2e -- outreach-sending`             | `apps/web/src/features/outreach/components/sending-setup-card.tsx` | `4962805`/2026-09-01 |
| A Role may hold several inboxes and capacity is their sum                                          | `resolveRoleSendingCapacity`                                          | `packages/domain/src/outreach-setup.ts:177`                        | `4962805`/2026-09-01 |
| Inbox local parts are constrained to a closed reference table by foreign key                       | `sending_inboxes_local_part_function_fkey`                            | `supabase/migrations/20260831071531_...sql:152`                    | `4962805`/2026-09-01 |
| The daily cap is Provena-managed, downward only, and derived from a recorded provider account type | `private.configure_inbox_daily_cap`, `evaluateInboxDailyCapChange`    | `packages/domain/src/inbox-daily-cap.ts`                           | `4962805`/2026-09-01 |
| Two launch gates depend on the cap model                                                           | `inbox_account_type`, `campaign_cap_override`                         | `packages/domain/src/outreach-setup.ts:85`                         | `4962805`/2026-09-01 |
| Nothing releases a mailbox when a Role is archived                                                 | `private.release_sending_inbox` has no caller in `apps` or `packages` | `supabase/migrations/20260901010242_...sql:157`                    | `4962805`/2026-09-01 |
| Warm-up readiness operands are stored columns that nothing writes                                  | `warmup_started_at`, `warmup_health_score` set only by seed/fixture   | `scripts/seed/seed.ts`, `apps/web/e2e/outreach-fixture.ts`         | `4962805`/2026-09-01 |

### Known gaps and assumptions

- Instantly is not integrated. Setup writes durable intent and an outbox row and
  makes no provider call, exactly as ordering does today. No dispatcher drains
  the outbox, so no mailbox is really provisioned.
- `daily_cap`, `warmup_started_at` and `warmup_health_score` become
  provider-owned columns with no writer until the Instantly adapter lands. Until
  then the Outreach card reports them as not yet known, and the seed and browser
  fixtures remain the only writers.
- Assumption: Instantly reports a per-mailbox sending limit and a warm-up health
  score. If it reports neither, the cap stays blank indefinitely (harmless, it
  gates nothing) and the health gate needs a different operand source, which
  would reopen `warmup_health_unknown`.

## Scope

### In scope

- One protected command that performs the whole of Role sending setup.
- The `Setup Sending` button and modal that replace `Order sending domain`, the
  separate claim-spare controls, and the `no_inbox` claim buttons.
- The one-inbox-per-Role invariant and the archive-releases-mailbox rule.
- Removal of inbox naming restrictions.
- Removal of Provena-side cap management and the two launch gates that depend on
  it.
- PRD amendments for V1-OUT-2 (naming) and V1-OUT-5 (cap ownership).

### Non-goals

- The Instantly adapter, the outbox dispatcher, and any real provider call.
- Changing the warm-up readiness policy. The threshold stays Provena's:
  `elapsed >= minimum_warmup_hours AND health >= minimum_health_score`, both
  stored rows, currently 96 hours and 70.
- Editing sender identity after setup. Deliberately deferred; see
  **Open decisions**.
- The Company Brain and Roles cards on the Company page, which remain
  fixture-backed and belong to another slice.

### Constraints

- Supabase migrations are the sole DDL authority, and each slice below carries
  one. Migrations serialize, so the delivery graph is a linear chain.
- Dropping `app.sending_account_types` and `app.sending_inbox_function_names`
  removes reference data. Both are migration-recreated in the backup
  classification, so their removal is a classification change, not a data-loss
  event.
- `sending_inboxes.assigned_role_id` is `on delete restrict`, so releasing on
  archive must be an update, never a delete.

## Sources and decisions

| Question                            | Authority                                               | Consequence for this plan                                                              |
| ----------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| May a mailbox be person-named?      | Product owner, 2026-09-01, overrides PRD V1-OUT-2       | Naming table and its foreign key are removed; local part is validated for syntax only. |
| Who owns the daily cap?             | Product owner, 2026-09-01, amends PRD V1-OUT-5          | The provider owns it. Provena displays it and never writes or enforces it.             |
| Is warm-up readiness ours?          | PRD V1-OUT-27, reaffirmed 2026-09-01                    | Unchanged. Instantly supplies operands; the threshold stays Provena's.                 |
| How many mailboxes may a Role hold? | Product owner, 2026-09-01, reverses the superseded plan | Exactly one, enforced by a partial unique index.                                       |

## Architecture and contract impact

| Surface                  | Current behavior                                                             | Intended change                                                                                   | Compatibility or failure concern                                             |
| ------------------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Product/domain           | Capacity sums a Role's inboxes; cap changes are decided in the domain        | Capacity is one mailbox's reported cap; the cap module is deleted                                 | `resolveRoleSendingCapacity` and `selectRoleInboxes` collapse to one mailbox |
| Data/migrations          | Two reference tables, a composite cap foreign key, and a naming foreign key  | All removed; `daily_cap` becomes one nullable provider-written column; partial unique index added | Existing rows must satisfy one-inbox-per-Role before the index is created    |
| API/events/serialization | `sending_domain.order_requested` carries domain and inbox ids                | One `role_sending.setup_requested` event, identifiers only                                        | Registry and envelope validation must be updated together                    |
| UI/copy/accessibility    | Order dialog, claim-spare buttons, `no_inbox` claim state, `Lower cap` input | One `Setup Sending` modal; card is status-only; button hidden once set up                         | `no_inbox` may become unreachable; see **Open decisions**                    |
| Providers/workflows      | No provider call; outbox row appended                                        | Unchanged                                                                                         | Instantly adapter is the intended writer of the provider-owned columns       |
| Config/security/privacy  | Every protected function re-checks the active Member pair                    | Unchanged; the new command does the same                                                          | The new command must not widen grants beyond `provena_web`                   |
| Operations/observability | Audit row per sending action                                                 | One audit row per setup, recording which branch was taken                                         | Audit payload stays free of addresses and personal names                     |

### Invariants

- A Role holds at most one sending inbox.
- A sending inbox is held by at most one Role; unheld means spare.
- A Role's inboxes belong to a domain owned by that Role's Company.
- Archiving a Role releases its inbox. Pausing does not.
- Provena never writes `daily_cap`; it is provider-reported and display-only.
- Launch is refused unless every gate passes, and no argument can skip a gate.
- Setup persists durable intent and an outbox row in one transaction and makes
  no provider call.

### Failure and degraded behavior

- Claiming a spare that another Role took first is refused with the holder
  named, not reassigned.
- A Role that already holds a mailbox cannot run setup again; the command is
  idempotent on its outbox key and returns the first result.
- A database that cannot answer leaves the Outreach card in its existing
  `unavailable` state rather than throwing.
- A mailbox with no reported cap shows the cap as unknown and still launches,
  because the cap is not a precondition.

## Delivery graph

```text
S1 ──► S2 ──► S3 ──► S4 ──► S5
```

Linear because every slice but S5 carries a migration, and the repository locks
a single schema revision head.

| ID  | Outcome                                 | Branch                              | Base branch/PR | Base SHA   | Depends on | Owner     | Status  | PR    |
| --- | --------------------------------------- | ----------------------------------- | -------------- | ---------- | ---------- | --------- | ------- | ----- |
| S1  | Cap becomes provider-reported           | `refactor/provider-reported-cap`    | `main`         | `4962805`  | `N/A`      | Tharsihan | Planned | `N/A` |
| S2  | Inbox naming freed                      | `refactor/free-inbox-local-parts`   | `S1`           | `<S1 tip>` | `S1`       | Tharsihan | Planned | `N/A` |
| S3  | One inbox per Role, archive releases it | `feat/one-inbox-per-role`           | `S2`           | `<S2 tip>` | `S2`       | Tharsihan | Planned | `N/A` |
| S4  | Setup Sending, one entry point          | `feat/role-sending-setup`           | `S3`           | `<S3 tip>` | `S3`       | Tharsihan | Planned | `N/A` |
| S5  | Company register and docs reconciled    | `docs/sending-setup-reconciliation` | `S4`           | `<S4 tip>` | `S4`       | Tharsihan | Planned | `N/A` |

### Stack rules

- Each slice targets its immediate predecessor, not `main`.
- Each slice carries its own migration, pgTAP, Prisma projection, schema
  revision bounds, backup classification, and tests.
- No slice leaves the schema and the product code disagreeing about an
  invariant.

## Concurrency and conflict map

| Path or resource                                | Writers/users | Conflict or side effect                         | Coordination rule                               | Owner     |
| ----------------------------------------------- | ------------- | ----------------------------------------------- | ----------------------------------------------- | --------- |
| `supabase/migrations/`                          | `S1–S4`       | One revision head; parallel migrations collide  | Serialize; rebase before each slice starts      | Tharsihan |
| `packages/database/src/schema-compatibility.ts` | `S1–S4`       | Revision window edited by every slice           | Serialize with the migration in the same commit | Tharsihan |
| `supabase/tests/01_*.sql`, `02_*.sql`           | `S1–S4`       | Structure and privilege counts shift each slice | Update in the same commit as the migration      | Tharsihan |
| `packages/domain/src/outreach-setup.ts`         | `S1, S3, S4`  | Gate list, capacity, and selection all change   | Sequence per the chain; no parallel edits       | Tharsihan |
| Local Supabase, ports 54321/54322, 3000/3100    | all           | `check:foundation` resets local data            | One agent at a time on this checkout            | Tharsihan |

### Handoff contract

- A slice reports its merged SHA, the new schema revision head, and the exact
  validation commands run before the next slice rebases.
- Local processes started by a slice are stopped by that slice; Supabase is left
  running.

## Slice details

### S1 — Cap becomes provider-reported

**Outcome:** Provena stops managing the daily cap. The Outreach card shows what
the provider reported, or says it is not known yet, and the cap no longer
influences whether a campaign may launch.

**Base branch/PR:** `main` · **Base SHA:** `496280541ddd1a8250f67e6d94b3f390495ebd5e` · **Depends on:** `N/A`

**Owned paths and resources:**

- `packages/domain/src/inbox-daily-cap.ts` — deleted; the module exists only to
  decide a change Provena no longer makes.
- `supabase/migrations/<new>_provider_reported_daily_cap.sql` — drops
  `app.sending_account_types`, the composite cap foreign key, the completeness
  check, `sending_inboxes.daily_cap_ceiling`, and
  `campaign_versions.daily_cap_override`; drops
  `private.configure_inbox_daily_cap`.

**Behavior and boundaries:**

- `sending_inboxes.daily_cap` remains nullable and becomes provider-written.
  Nothing in Provena writes it; the seed and browser fixtures set it directly.
- `campaignLaunchGates` loses `inbox_account_type` and `campaign_cap_override`,
  leaving nine.
- The Outreach card renders the cap as a read-only status line, and
  `capUnknown` copy covers the null case.

**Acceptance criteria:**

- [ ] No route, action, or SQL function can write `daily_cap`.
- [ ] A mailbox with a null cap that is otherwise warm and reviewed launches.
- [ ] pgTAP proves `private.configure_inbox_daily_cap` no longer exists and that
      no role holds execute on it.
- [ ] Backup classification no longer references `sending_account_types`.

**Validation:**

- `pnpm --filter @provena/domain test` — the gate list and capacity behavior.
- `pnpm db:test` — structure, privileges, and the launch gate set.
- `pnpm check` — repository gate.

**Documentation and observability:** PRD V1-OUT-5 amended to say the provider
owns the cap; `docs/DATABASE_ARCHITECTURE.md` updated for the dropped tables.

**Risk, rollout, rollback:** Risk is low and subtractive. Rollback is a revert
plus a migration re-adding the reference data; no product row is lost, because
the dropped tables held reference values only.

**Handoff:** New revision head and the confirmed nine-gate list.

### S2 — Inbox naming freed

**Outcome:** A mailbox may use any syntactically valid local part, including a
person's name.

**Base branch/PR:** `S1` · **Depends on:** `S1`

**Owned paths and resources:**

- `supabase/migrations/<new>_free_inbox_local_parts.sql` — drops
  `app.sending_inbox_function_names` and its foreign key; adds a syntax-only
  check on `sending_inboxes.local_part`.

**Behavior and boundaries:**

- The local part is validated as an addressable local part and for length. There
  is no allowlist and no opinion about function versus person naming.
- `private.order_sending_domain` loses its approved-name check. If S4 replaces
  that function outright, this slice still removes the check so the intermediate
  state is coherent.

**Acceptance criteria:**

- [ ] `sarah.chen@warpcareers.com` is accepted end to end.
- [ ] An empty or malformed local part is still refused by the database.
- [ ] pgTAP proves the naming table and its foreign key are gone.

**Validation:** `pnpm db:test`, `pnpm check`.

**Documentation:** PRD V1-OUT-2 amended; the trade-off it gives up — a warmed
asset outliving the person it is named for — recorded as an accepted cost.

**Risk, rollout, rollback:** Reverting re-adds the table, but rows created with
person names would then violate the restored foreign key. Rollback therefore
requires renaming or retiring those mailboxes; state this explicitly rather than
calling the revert clean.

### S3 — One inbox per Role, archive releases it

**Outcome:** A Role holds exactly one mailbox, and archiving a Role returns it
to the spare pool.

**Base branch/PR:** `S2` · **Depends on:** `S2`

**Owned paths and resources:**

- `supabase/migrations/<new>_one_inbox_per_role.sql` — partial unique index on
  `assigned_role_id`, plus the release-on-archive rule.
- `packages/domain/src/outreach-setup.ts` — `selectRoleInboxes` and
  `resolveRoleSendingCapacity` collapse to a single mailbox.

**Behavior and boundaries:**

- Capacity is the held mailbox's reported cap, or unknown. It is still not zero
  when nothing is sendable.
- Archiving a Role sets `assigned_role_id` and `assigned_at` to null. Pausing
  does not.
- Archiving a Role archives its campaign first, then releases the mailbox, in
  one transaction. Decided 2026-09-01.
- The archive action itself is owned by another engineer (see
  **Ownership boundary** below), so this consequence is enforced by an
  `after update of status` trigger on `app.roles` rather than by a call the
  archive command has to remember to make. That mirrors the existing
  `sending_inboxes_assignment_company_check` trigger, which enforces a
  cross-table sending invariant the same way.
- `private.release_sending_inbox` is kept for the explicit path. Its
  `campaign_in_flight` guard stops being an operator precondition and becomes
  the assertion its own comment predicted it would become.

**Ownership boundary:** the `roles` archive command belongs to Shivam. This
slice must not implement, rename, or gate that command. It owns only the
sending-side consequence, and enforces it in the database so it holds however
the archive command is eventually written.

**Acceptance criteria:**

- [ ] The database refuses a second mailbox for a Role that already holds one.
- [ ] Archiving a Role makes its mailbox appear as a spare to another Role.
- [ ] Archiving a Role with a launched campaign archives that campaign in the
      same transaction, and the mailbox is released.
- [ ] The consequence holds for a direct `update app.roles set status =
'archived'`, not only for a command that opts into it.
- [ ] A released mailbox keeps its warm-up clock and health score.
- [ ] Existing rows are verified to hold at most one mailbox per Role before the
      index is created.

**Carried obligation:** once a dispatcher exists, it must refuse to send for an
archived campaign. Archiving stops the campaign but does not settle individual
memberships, which belong to campaign lifecycle rather than to sending. Recorded
here so the Instantly slice inherits it.

**Validation:** `pnpm db:test`, `pnpm --filter @provena/domain test`, `pnpm check`.

**Risk, rollout, rollback:** The index creation fails if any Role already holds
two mailboxes. The migration must assert the precondition and fail loudly rather
than reassign anything.

### S4 — Setup Sending, one entry point

**Outcome:** One button and one modal perform the whole of Role sending setup,
and both disappear once the Role is set up.

**Base branch/PR:** `S3` · **Depends on:** `S3`

**Owned paths and resources:**

- `supabase/migrations/<new>_role_sending_setup.sql` — `private.setup_role_sending`
  replacing `private.order_sending_domain`, `private.assign_sending_inbox` and
  their grants.
- `apps/web/src/features/outreach/components/setup-sending-dialog.tsx` —
  replaces `order-domain-dialog.tsx`.

**Behavior and boundaries:**

- The command handles three branches in one transaction: new domain with a new
  mailbox; existing domain with a new mailbox; existing domain claiming a spare.
  A new domain with a spare is impossible by construction.
- Sender display name and signature default from the Role's hiring manager and
  are editable in the modal.
- The domain choice scopes the mailbox choice: spares offered are the unheld
  mailboxes on the chosen domain.
- Setup appends one `role_sending.setup_requested` outbox row carrying
  identifiers only, and one audit row naming the branch taken. No provider call.
- The button is not rendered once the Role holds a mailbox.
- `no_domain` and `no_inbox` collapse into one `not_set_up` state, so the tab
  renders five states: `not_set_up`, `warming`, `ready`, `published`, `live`.
  The distinction between "this client has nothing" and "this client has a
  warmed domain you can use today" moves into the modal, where it is
  actionable, instead of being a page state.

**Acceptance criteria:**

- [ ] First Role at a new Company completes setup in one modal.
- [ ] Second Role is offered the existing domain and any spare, and claiming a
      spare another Role took is refused with the holder named.
- [ ] With no spare available, the mailbox choice is ordering a new one.
- [ ] Re-submitting the same idempotency key returns the first result and orders
      nothing further.
- [ ] The button is absent for a Role that holds a mailbox.
- [ ] Keyboard operation, labels, and focus order verified in the modal.

**Validation:** `pnpm --filter @provena/web test`, `pnpm test:e2e`, `pnpm db:test`,
`pnpm check`.

**Risk, rollout, rollback:** Highest-risk slice; it replaces two protected
functions with one. Rollback is a revert, and any setup performed through the
new command leaves consistent rows that the old functions can still read.

### S5 — Company register and docs reconciled

**Outcome:** The Company page states the model in the vocabulary the rest of the
product now uses, and every checked document matches the code.

**Base branch/PR:** `S4` · **Depends on:** `S4`

**Behavior and boundaries:**

- The register lists each domain for the Company, its mailboxes, and for each
  mailbox the holding Role or that it is a spare. It stays read-only.
- `AGENTS.md` and `README.md` boundary sections updated;
  `role-scoped-sending-inboxes.md` marked `Superseded` and linked here.

**Acceptance criteria:**

- [ ] No checked document describes function-named inboxes, a Provena-managed
      cap, or a Role holding several mailboxes.
- [ ] The register renders a Company with a domain and no mailboxes.

**Validation:** `pnpm check`, `pnpm test:e2e`, changed links and status claims
verified by hand.

## Rollout and recovery

| Phase | Entry condition                    | Action                         | Evidence                     | Abort/rollback condition                               |
| ----- | ---------------------------------- | ------------------------------ | ---------------------------- | ------------------------------------------------------ |
| S1–S3 | Previous slice merged and CI green | Land subtractive schema change | `pnpm db:test`, `pnpm check` | Any gate fails, or the S3 precondition assertion trips |
| S4    | S3 merged                          | Replace the setup surface      | `pnpm test:e2e`              | Setup cannot complete all three branches               |
| S5    | S4 merged                          | Reconcile docs and register    | Manual verification          | A document still contradicts the code                  |

No hosted environment is involved. Every migration here runs against local
Supabase only; hosted application requires explicit approval and the runbook.

## Validation evidence

| Scope      | Command or evidence     | Result  | SHA/date             | Owner     |
| ---------- | ----------------------- | ------- | -------------------- | --------- |
| Narrow     | Per slice, above        | Planned | `4962805`/2026-09-01 | Tharsihan |
| Repository | `pnpm check`            | Planned | `4962805`/2026-09-01 | Tharsihan |
| Database   | `pnpm check:foundation` | Planned | `4962805`/2026-09-01 | Tharsihan |
| Browser    | `pnpm test:e2e`         | Planned | `4962805`/2026-09-01 | Tharsihan |

## Open decisions

| Decision                                                       | Options/tradeoff                                                                                                                                                         | Owner     | Needed by       | Status/evidence |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | --------------- | --------------- |
| Archiving a Role whose campaign is launched or paused          | Resolved 2026-09-01: archive stops the campaign, then releases the mailbox, in one transaction. Enforced by a trigger because the archive command is another engineer's. | Tharsihan | `S3`            | Resolved        |
| Does the `no_inbox` Outreach state survive?                    | Resolved 2026-09-01: no. `no_domain` and `no_inbox` collapse into one `not_set_up` state, because one button serves both. Six states become five.                        | Tharsihan | `S4`            | Resolved        |
| Editing sender identity after setup                            | Deferred by decision on 2026-09-01. Revisit when a hiring manager actually changes mid-Role                                                                              | Tharsihan | Post-V1         | Deferred        |
| Whether Instantly reports a per-mailbox cap and a health score | Determines whether `daily_cap` ever populates and whether `warmup_health_unknown` remains reachable                                                                      | Tharsihan | Instantly slice | Open            |

## Progress log

| Date         | SHA       | Change or evidence                                         | Next step                        |
| ------------ | --------- | ---------------------------------------------------------- | -------------------------------- |
| `2026-09-01` | `4962805` | Plan drafted from the product owner's 2026-09-01 decisions | Confirm open decisions, start S1 |

## Completion and archive

- [ ] Outcome and acceptance criteria are evidenced.
- [ ] Every stack branch targets the recorded base and applicable CI is green.
- [ ] Shared resources are released and temporary data is resolved.
- [ ] PRD V1-OUT-2 and V1-OUT-5 amended; boundary sections updated.
- [ ] `role-scoped-sending-inboxes.md` marked `Superseded` and linked here.
- [ ] Plan status is `Done` or `Superseded` and its successor is linked.
