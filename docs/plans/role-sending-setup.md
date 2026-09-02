# Role sending setup implementation plan

| Field                    | Value                                                          |
| ------------------------ | -------------------------------------------------------------- |
| Status                   | `Active`                                                       |
| Owner                    | `Tharsihan`                                                    |
| Tracking                 | `N/A`                                                          |
| Target                   | `V1`                                                           |
| Target branch            | `main`                                                         |
| Verified repository base | `38cc5bb23ac6fa00c6a9013539d98fad09cd8f8b`                     |
| Last verified            | `2026-09-01`                                                   |
| Review cadence           | Before each slice starts, and when the Instantly adapter lands |

Supersedes [`role-scoped-sending-inboxes.md`](./role-scoped-sending-inboxes.md).
Not for the reason first recorded here: that plan wanted a Role to hold several
mailboxes and sum their capacity, and the settled model wants that too. What
supersedes it is everything around it — Company-shared domains, the spare pool,
and assignment as a thing a Role does to a mailbox.

## Outcome

A CPL sets up sending for a Role from one button and one modal. The modal asks
the questions setup actually has — which domain, and who the mail comes from —
and orders the domain and its mailboxes together, because a domain with no
mailbox cannot send and a mailbox needs a domain to exist on.

Underneath: a Role owns one sending domain and up to three mailboxes on it, and
every mailbox is a person. `sarah@warpcareers.com` and `mike@warpcareers.com`,
each a different human, never `recruiting@`. The mailbox carries its own display
name and signature, so a Role that sends across three mailboxes never signs one
person's mail with another's name. Archiving a Role stops its campaign and keeps
the domain and mailboxes attached, so a client who pauses hiring and comes back
months later un-archives the Role and everything is still there.

### Success measures

- Setting up a Role takes one modal: name the domain, name up to three people,
  confirm. Nothing is claimed, assigned or released.
- A Role with one warm mailbox launches rather than waiting for the other two,
  and its capacity rises as they come up.
- Archiving and then un-archiving a Role leaves the same domain, the same
  mailboxes, and the same warm-up clocks.
- A mailbox address the client asked for is accepted, including a personal name.
- No screen implies Provena is enforcing a send rate, because nothing sends yet.

## Current evidence

Verified against `38cc5bb` on 2026-09-01, the state S3 starts from. The S3
migration is in the working tree and not merged, and S3's application changes
are in flight, so symbols are named rather than cited by line.

| Claim                                                                      | Evidence or reproduction                                                                   | Source/path                                                          |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| Provena-side cap management is gone; the two cap launch gates went with it | Nine entries in `campaignLaunchGates`; no `inbox_account_type`, no `campaign_cap_override` | `packages/domain/src/outreach-setup.ts`                              |
| A mailbox local part is validated for syntax only                          | `sending_inboxes_local_part_check`, no naming reference table                              | `supabase/migrations/20260901213257_free_inbox_local_parts.sql`      |
| The model S3 starts from is Company-shared with a spare pool               | `assignedRoleId` on the inbox snapshot and a `no_inbox` setup state, both at `38cc5bb`     | `packages/domain/src/outreach-setup.ts`                              |
| Ordering a domain and claiming a spare are separate controls               | `pnpm --filter @provena/web test:e2e -- outreach-sending`                                  | `apps/web/src/features/outreach/components/sending-setup-card.tsx`   |
| Nothing drains the outbox, so no setup reaches a provider                  | `claim_outbox_events` has no caller in `apps`, `packages` or `scripts`                     | `supabase/migrations/20260827114317_create_database_foundations.sql` |
| Warm-up readiness operands are stored columns that nothing writes          | `warmup_started_at`, `warmup_health_score` set only by seed and fixture                    | `scripts/seed/seed.ts`, `apps/web/e2e/outreach-fixture.ts`           |

### Known gaps and assumptions

- Instantly is not integrated. Setup writes durable intent and an outbox row and
  makes no provider call. No dispatcher drains the outbox, so no mailbox is
  really provisioned and no mail can leave.
- The 15/day cap is therefore a stated intent and nothing more. It is stored, it
  is displayed, and no code path could exceed it because no code path sends. The
  dispatcher slice inherits the obligation to read it and stay under it.
- `daily_cap`, `provider_reported_daily_cap`, `warmup_started_at` and
  `warmup_health_score` have no writer until the Instantly adapter lands. The
  seed and browser fixtures remain the only writers.
- Assumption: Instantly reports a warm-up health score. If it reports none, the
  health half of the readiness gate needs a different operand source, which
  would reopen `warmup_health_unknown` as a permanent state rather than a
  transient one.
- Assumption: three mailboxes per Role covers the volume. A three-step sequence
  over fifty published candidates is roughly thirty sends a working day, which
  two warm mailboxes cover; the third is headroom. If real batches run larger,
  the ceiling moves and the deferred trigger is the single place it moves.

## Scope

### In scope

- The Role-owned sending model: one domain per Role, up to three mailboxes on
  it, sender identity on the mailbox, no spare pool.
- One protected command that performs the whole of Role sending setup.
- The `Setup Sending` button and modal that replace `Order sending domain`, the
  claim-spare controls, and the `no_inbox` claim buttons.
- Archive keeps the sending assets and stops the campaign.
- The Provena-owned 15/day cap as a stored policy value.
- PRD amendments for V1-OUT-1, V1-OUT-2, V1-OUT-3 and V1-OUT-5.

### Non-goals

- The Instantly adapter, the outbox dispatcher, and any real provider call.
- Enforcing the daily cap. Nothing sends, so there is nothing to hold back; the
  dispatcher slice owns it.
- Changing the warm-up readiness policy. V1-OUT-4 and V1-OUT-27 are untouched:
  `elapsed >= minimum_warmup_hours AND health >= minimum_health_score`, both
  stored rows, still 96 hours and 70. Only _which_ mailboxes the gate consults
  changes.
- Editing sender identity after setup, and replacing a departed person's
  mailbox. Both deferred; see **Open decisions**.
- Connecting a hiring manager's own Gmail instead of a lookalike mailbox. Not
  designed, not planned; recorded under **Open decisions** as a product
  question.
- The Company Brain and Roles cards on the Company page, which remain
  fixture-backed and belong to another slice.

### Constraints

- Supabase migrations are the sole DDL authority, and each slice below carries
  one. Migrations serialize, so the delivery graph is a linear chain.
- The S3 migration asserts that `sending_domains` and `sending_inboxes` are
  empty and fails otherwise. No environment holds product sending rows, and a
  backfill would have to guess which Role owns a Company-scoped domain; the
  migration refuses to guess rather than inventing an owner.
- `sending_domains.role_id` is `on delete restrict`, so a Role with sending set
  up cannot be deleted out from under its domain.

## Sources and decisions

| Question                            | Authority                                              | Consequence for this plan                                                                                   |
| ----------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| May a mailbox be person-named?      | Product owner, 2026-09-01, overrides PRD V1-OUT-2      | It must be. Every mailbox is a named person; function addresses are out.                                    |
| Who owns the domain?                | Product owner and CEO, 2026-09-01                      | The Role, one each. Company-shared domains and the spare pool are removed.                                  |
| How many mailboxes may a Role hold? | Product owner and CEO, 2026-09-01                      | Up to three, on its own domain.                                                                             |
| Where does sender identity live?    | Product owner and CEO, 2026-09-01, amends PRD V1-OUT-3 | On the mailbox. `campaign_versions` loses the inbox pointer, display name and signature.                    |
| Who owns the daily cap?             | Product owner and CEO, 2026-09-01, amends PRD V1-OUT-5 | Provena. 15 per mailbox, stored in `app.sending_policy`. This reverses the S1 answer; see **Progress log**. |
| Is warm-up readiness ours?          | PRD V1-OUT-27, reaffirmed 2026-09-01                   | Unchanged. Instantly supplies operands; the thresholds stay Provena's.                                      |
| What does archiving a Role do?      | Product owner, 2026-09-01                              | Stops the campaign, keeps the domain and mailboxes. Pausing does nothing.                                   |

## Architecture and contract impact

| Surface                  | Current behavior                                                        | Intended change                                                                         | Compatibility or failure concern                                                    |
| ------------------------ | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Product/domain           | Capacity sums a Role's assigned inboxes; a mailbox may be a free spare  | Capacity is 15 × sendable mailboxes on the Role's domain; assignment disappears         | `selectRoleInboxes` resolves through the domain, not through `assignedRoleId`       |
| Data/migrations          | Company-scoped domain, assignment columns, identity on campaign version | `role_id` NOT NULL UNIQUE, identity on the mailbox, deferred three-mailbox trigger      | The migration asserts both sending tables are empty rather than inferring ownership |
| API/events/serialization | `sending_domain.order_requested` carries domain and inbox ids           | One `role_sending.setup_requested` event carrying domain, Role, Company and mailbox ids | Registry and envelope validation must move in the same commit                       |
| UI/copy/accessibility    | Order dialog, claim-spare buttons, `no_inbox` claim state               | One `Setup Sending` modal taking a domain and one to three people; card is status-only  | `no_domain` and `no_inbox` collapse into `not_set_up`; six states become five       |
| Providers/workflows      | No provider call; outbox row appended                                   | Unchanged                                                                               | Instantly adapter is the intended writer of the provider-owned columns              |
| Config/security/privacy  | Every protected function re-checks the active Member pair               | Unchanged; the new command does the same and grants only to `provena_web`               | Audit and outbox payloads carry identifiers only — no addresses, no personal names  |
| Operations/observability | Audit row per sending action                                            | One audit row per setup, recording the mailbox count and never the mailboxes            | A Role archived by a direct `UPDATE` must still stop its campaign                   |

### Invariants

- A Role owns at most one sending domain, and a domain belongs to exactly one
  Role at the same Company.
- A domain holds at most three live mailboxes.
- Every mailbox carries a nonblank display name and signature. A campaign
  version carries neither, and no inbox pointer.
- Archiving a Role stops its campaign and keeps the domain and mailboxes.
  Pausing does nothing.
- Launch requires at least one sendable mailbox, and no argument can skip a
  gate.
- Setup persists durable intent and an outbox row in one transaction and makes
  no provider call.
- Provena's cap is a stored policy value, not a constant, and no component may
  send above it once a component sends at all.

### Failure and degraded behavior

- A Role that already has a domain cannot run setup again; the command answers
  `role_already_set_up` rather than ordering a second one.
- Re-running setup with the same idempotency key returns the first result.
- A domain name another Role already ordered is refused by name, not silently
  shared.
- A mailbox entry missing a person is refused as `invalid_request` before any
  constraint fires, so the caller is told which requirement failed rather than
  handed a check violation to decode.
- A database that cannot answer leaves the Outreach card in its existing
  `unavailable` state rather than throwing.
- Nothing is sendable: launch is refused and the refusal names the mailbox
  closest to ready, so the CPL learns which clock they are waiting on.

## Delivery graph

```text
S1 ──► S2 ──► S3 ──► S4 ──► S5
```

Linear because every slice but S5 carries a migration, and the repository locks
a single schema revision head.

| ID  | Outcome                              | Branch                              | Base branch/PR | Base SHA   | Depends on | Owner     | Status      | PR        |
| --- | ------------------------------------ | ----------------------------------- | -------------- | ---------- | ---------- | --------- | ----------- | --------- |
| S1  | Provena-side cap management removed  | `refactor/provider-reported-cap`    | `main`         | `4962805`  | `N/A`      | Tharsihan | Landed      | `dee00a6` |
| S2  | Mailbox naming freed                 | `refactor/free-inbox-local-parts`   | `S1`           | `dee00a6`  | `S1`       | Tharsihan | Landed      | `38cc5bb` |
| S3  | Role-owned sending                   | `feat/role-owned-sending`           | `S2`           | `38cc5bb`  | `S2`       | Tharsihan | In progress | `N/A`     |
| S4  | Setup Sending, one entry point       | `feat/role-sending-setup`           | `S3`           | `<S3 tip>` | `S3`       | Tharsihan | Planned     | `N/A`     |
| S5  | Company register and docs reconciled | `docs/sending-setup-reconciliation` | `S4`           | `<S4 tip>` | `S4`       | Tharsihan | Planned     | `N/A`     |

### Stack rules

- Each slice targets its immediate predecessor, not `main`.
- Each slice carries its own migration, pgTAP, Prisma projection, schema
  revision bounds, backup classification, and tests.
- No slice leaves the schema and the product code disagreeing about an
  invariant.

## Concurrency and conflict map

| Path or resource                                | Writers/users | Conflict or side effect                        | Coordination rule                               | Owner     |
| ----------------------------------------------- | ------------- | ---------------------------------------------- | ----------------------------------------------- | --------- |
| `supabase/migrations/`                          | `S1–S4`       | One revision head; parallel migrations collide | Serialize; rebase before each slice starts      | Tharsihan |
| `packages/database/src/schema-compatibility.ts` | `S1–S4`       | Revision window edited by every slice          | Serialize with the migration in the same commit | Tharsihan |
| `supabase/tests/01_*.sql`, `02_*.sql`           | `S1–S4`       | Structure and privilege counts shift per slice | Update in the same commit as the migration      | Tharsihan |
| `packages/domain/src/outreach-setup.ts`         | `S3, S4`      | Capacity, selection and setup state all change | Sequence per the chain; no parallel edits       | Tharsihan |
| Local Supabase, ports 54321/54322, 3000/3100    | all           | `check:foundation` resets local data           | One agent at a time on this checkout            | Tharsihan |

### Handoff contract

- A slice reports its merged SHA, the new schema revision head, and the exact
  validation commands run before the next slice rebases.
- Local processes started by a slice are stopped by that slice; Supabase is left
  running.

## Slice details

### S1 — Provena-side cap management removed · Landed `dee00a6`

**Outcome:** Provena stopped managing a per-mailbox daily cap. The account-type
reference table, the derived ceiling, the per-campaign override and the two
launch gates built on them are gone.

**What landed:** `app.sending_account_types`, `sending_inboxes.daily_cap_ceiling`
and `provider_account_type` with the composite foreign key binding them,
`campaign_versions.daily_cap_override`, `private.configure_inbox_daily_cap`, the
`inbox-daily-cap` domain module and the `Lower cap` control were all dropped.
`campaignLaunchGates` lost `inbox_account_type` and `campaign_cap_override`,
leaving nine. `load_company_sending_infrastructure` began reading the holding
Role from `assigned_role_id` rather than inferring it from a campaign version.

**What did not survive:** the slice's premise that the provider owns the number.
S3 puts a Provena-owned cap back, in a different place and a different shape —
one policy row rather than a per-mailbox column with an override. Everything S1
removed stays removed; only the answer to "whose number is it" changed. The
reversal is recorded in the **Progress log** rather than edited out of here.

### S2 — Mailbox naming freed · Landed `38cc5bb`

**Outcome:** A mailbox may use any syntactically valid local part, including a
person's name.

**What landed:** `app.sending_inbox_function_names` and its foreign key dropped;
a syntax-and-length check on `sending_inboxes.local_part` in their place. `+` is
excluded, because company-suppression matching strips a plus-tag when deciding
whether two addresses are one mailbox, and a mailbox containing one would be
collapsed onto a different mailbox.

This slice made person-named mailboxes possible. S3 makes them mandatory.

**Rollback note, still true:** reverting re-adds the naming table, and any
mailbox created with a person's name would then violate the restored foreign
key. Rollback requires renaming or retiring those mailboxes; the revert is not
clean.

### S3 — Role-owned sending · In progress

**Outcome:** A Role owns one domain and up to three mailboxes on it, every
mailbox is a person, sender identity lives on the mailbox, and archiving a Role
keeps all of it.

**Base branch/PR:** `S2` · **Base SHA:** `38cc5bb23ac6fa00c6a9013539d98fad09cd8f8b` · **Depends on:** `S2`

**Owned paths and resources:**

- `supabase/migrations/20260902004107_role_owned_sending.sql` — the whole model
  change in one migration, because the pieces are consequences of each other and
  a schema stranded between them has no coherent meaning.
- `supabase/tests/` — pgTAP for the new constraints, triggers, function
  signatures and grants.
- `packages/database/prisma/schema.prisma`,
  `packages/database/src/schema-compatibility.ts`,
  `infrastructure/backups/production-classification.json`.
- `packages/domain/src/outreach-setup.ts` — capacity and mailbox selection
  resolve through the domain.

**Behavior and boundaries:**

- `app.sending_domains.role_id` is `NOT NULL UNIQUE`, and trigger
  `sending_domains_role_company_check` refuses a domain whose Role sits at
  another Company. Company ownership is what every data-access scope is drawn
  on, so the two must not drift.
- `sender_display_name` and `signature_text` become `NOT NULL` on
  `app.sending_inboxes` and are dropped from `app.campaign_versions` along with
  `sending_inbox_id`. A Role sends across all its mailboxes, so a stored pointer
  to one of them could only ever be a stale subset of the answer.
- `sending_inboxes_domain_limit_check` is a deferred statement-level constraint
  trigger. Setup inserts several mailboxes in one statement; a row-level check
  would see one at a time.
- `assigned_role_id`, `assigned_at`, `private.assign_sending_inbox` and
  `private.release_sending_inbox` are dropped. The domain says which Role a
  mailbox belongs to, and a second record saying the same thing is a second
  record that can disagree.
- `app.sending_warmup_policy` is renamed to `app.sending_policy` and gains
  `inbox_daily_send_cap`, shipping at 15. The table stopped being only about
  warm-up once it carried the cap.
- `roles_archive_stops_campaign` archives a Role's campaign on archive. The
  domain and mailboxes are untouched: they are dormant by association, so
  nothing is set on archive and nothing has to be unset on un-archive, which is
  what makes coming back months later work rather than merely be intended.
- `private.launch_campaign` asks whether any of the Role's mailboxes can send.
  `effective_daily_cap` becomes 15 × the sendable count.
- `private.setup_role_sending` replaces `private.order_sending_domain`.

**Ownership boundary:** the `roles` archive command belongs to another engineer.
This slice must not implement, rename, or gate it. It owns only the sending-side
and campaign-side consequence, and enforces it in the database so it holds
however that command is eventually written — including for a direct `UPDATE`.

**Acceptance criteria:**

- [ ] The database refuses a second domain for a Role, and a fourth live mailbox
      on a domain.
- [ ] A mailbox cannot be created without a display name and a signature.
- [ ] Archiving a Role archives its campaign in the same transaction and leaves
      the domain and mailboxes attached with their warm-up clocks intact.
- [ ] Un-archiving restores sending with no operator action in between.
- [ ] The consequence holds for a direct `update app.roles set status = 'archived'`,
      not only for a command that opts into it.
- [ ] `setup_role_sending` returns each documented outcome, and re-running one
      idempotency key orders nothing further.
- [ ] Launch succeeds with one warm mailbox of three and reports a capacity of
      15; with three warm it reports 45.
- [ ] With nothing sendable, the refusal names the mailbox closest to ready.
- [ ] pgTAP proves the dropped functions no longer exist and that no role holds
      execute on them.
- [ ] The migration refuses to run against a database holding sending rows.

**Carried obligations:**

- The dispatcher must not exceed `sending_policy.inbox_daily_send_cap`. It is
  the first component that could, and nothing before it can enforce a limit on
  sending that does not happen.
- The dispatcher must refuse to send for an archived campaign. Archiving stops
  the campaign but does not settle individual memberships, which belong to
  campaign lifecycle rather than to sending.

**Validation:** `pnpm db:test`, `pnpm --filter @provena/domain test`,
`pnpm check`, `pnpm check:foundation`.

**Risk, rollout, rollback:** The migration is destructive to a populated sending
model and says so by refusing to run against one. Rollback is a revert; because
no environment holds sending rows, no product data is at risk either way.

### S4 — Setup Sending, one entry point

**Outcome:** One button and one modal perform the whole of Role sending setup,
and both disappear once the Role is set up.

**Base branch/PR:** `S3` · **Depends on:** `S3`

**Owned paths and resources:**

- `apps/web/src/features/outreach/components/setup-sending-dialog.tsx` —
  replaces `order-domain-dialog.tsx`.
- `apps/web/src/features/outreach/sending-actions.ts`,
  `sending-view-model.ts`, and the `en.json` copy for the new states.

**Behavior and boundaries:**

- The modal takes a domain name and one to three people, each with a local part,
  a display name and a signature. There is no domain choice to make: the Role
  has no domain, or it is already set up and the modal is not offered.
- The mailbox count is the CPL's decision at setup, and adding a mailbox later
  is not part of this slice — see **Open decisions**.
- Setup appends one `role_sending.setup_requested` outbox row carrying
  identifiers only, and one audit row carrying the mailbox count. No provider
  call, and no address or personal name in either payload.
- The button is not rendered once the Role has a domain.
- `no_domain` and `no_inbox` collapse into one `not_set_up` state, so the tab
  renders five states: `not_set_up`, `warming`, `ready`, `published`, `live`.
  Nothing is left for `no_inbox` to mean once a Role cannot have a domain
  without mailboxes.
- The card shows each mailbox with the person it is, its warm-up state, and the
  Role's capacity as 15 × sendable. Where nothing is sendable it says so rather
  than showing zero, which reads as a cap.

**Acceptance criteria:**

- [ ] A Role completes setup in one modal, with one, two or three mailboxes.
- [ ] A fourth mailbox is refused in the form before it reaches the database,
      and the database refuses it anyway.
- [ ] A blank display name or signature is refused with a message naming the
      field, not a constraint violation.
- [ ] Re-submitting the same idempotency key returns the first result and orders
      nothing further.
- [ ] The button is absent for a Role that is already set up.
- [ ] Keyboard operation, labels, focus order and error association verified in
      the modal at the documented viewport sizes.

**Validation:** `pnpm --filter @provena/web test`, `pnpm test:e2e`, `pnpm db:test`,
`pnpm check`.

**Risk, rollout, rollback:** Highest-risk slice; it replaces the only sending
entry point. Rollback is a revert, and any setup performed through the new
command leaves rows the previous UI cannot render, so a revert past S3 is not
available once a Role is set up.

### S5 — Company register and docs reconciled

**Outcome:** The Company page states the model in the vocabulary the rest of the
product now uses, and every checked document matches the code.

**Base branch/PR:** `S4` · **Depends on:** `S4`

**Behavior and boundaries:**

- The register lists each domain at the Company, the Role that owns it, and its
  mailboxes with the person each one is. Read-only: there is nothing to order at
  Company level, because sending belongs to a Role.
- `AGENTS.md` and `README.md` boundary sections updated to match what is
  actually live.

**Acceptance criteria:**

- [ ] No checked document describes function-named mailboxes, a spare pool,
      Company-shared domains, sender identity on a campaign, or a
      provider-owned daily cap.
- [ ] No checked document claims the 15/day cap is enforced.
- [ ] The register renders a Company with a Role that has no sending set up.

**Validation:** `pnpm check`, `pnpm test:e2e`, changed links, paths and status
claims verified by hand.

## Rollout and recovery

| Phase | Entry condition        | Action                      | Evidence                                | Abort/rollback condition                            |
| ----- | ---------------------- | --------------------------- | --------------------------------------- | --------------------------------------------------- |
| S1–S2 | —                      | Landed                      | `dee00a6`, `38cc5bb`                    | —                                                   |
| S3    | S2 merged and CI green | Land the model change       | `pnpm db:test`, `pnpm check:foundation` | The empty-tables assertion trips, or any gate fails |
| S4    | S3 merged              | Replace the setup surface   | `pnpm test:e2e`                         | Setup cannot complete in one modal                  |
| S5    | S4 merged              | Reconcile docs and register | Manual verification                     | A document still contradicts the code               |

No hosted environment is involved. Every migration here runs against local
Supabase only; hosted application requires explicit approval and the runbook.

## Validation evidence

| Scope      | Command or evidence     | Result                     | SHA/date             | Owner     |
| ---------- | ----------------------- | -------------------------- | -------------------- | --------- |
| Narrow     | Per slice, above        | S1–S2 done; S3 outstanding | `38cc5bb`/2026-09-01 | Tharsihan |
| Repository | `pnpm check`            | Outstanding for S3         | `38cc5bb`/2026-09-01 | Tharsihan |
| Database   | `pnpm check:foundation` | Outstanding for S3         | `38cc5bb`/2026-09-01 | Tharsihan |
| Browser    | `pnpm test:e2e`         | Outstanding for S3         | `38cc5bb`/2026-09-01 | Tharsihan |

## Open decisions

| Decision                                         | Options/tradeoff                                                                                                                                                                            | Owner     | Needed by       | Status/evidence |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | --------------- | --------------- |
| Archiving a Role whose campaign is launched      | Resolved 2026-09-01: archive stops the campaign and keeps the sending assets. Enforced by trigger because the archive command is another engineer's.                                        | Tharsihan | `S3`            | Resolved        |
| Does the `no_inbox` Outreach state survive?      | Resolved 2026-09-01: no. It collapses into `not_set_up`, because a Role cannot have a domain without mailboxes. Six states become five.                                                     | Tharsihan | `S4`            | Resolved        |
| Adding or replacing a mailbox after setup        | Needed the first time a named person leaves: their mailbox cannot be handed on without signing one person's mail as another, so it is retired and a replacement warms for four to five days | Tharsihan | Post-V1         | Open            |
| Editing sender identity after setup              | Deferred 2026-09-01. Revisit alongside mailbox replacement, since both are the same question about a person changing                                                                        | Tharsihan | Post-V1         | Deferred        |
| Sending from a hiring manager's own Gmail        | Not designed. It would replace the lookalike domain with a real one and change deliverability, warm-up and suppression assumptions together                                                 | Product   | Post-V1         | Open            |
| Whether Instantly reports a warm-up health score | Determines whether `warmup_health_unknown` is transient or permanent                                                                                                                        | Tharsihan | Instantly slice | Open            |

## Progress log

| Date         | SHA       | Change or evidence                                                                                                                                                                                                                                                                                                                                                             | Next step                        |
| ------------ | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| `2026-09-01` | `4962805` | Plan drafted. S3 as first written was "one inbox per Role" with a spare pool: a mailbox no Role held was claimable, and archiving returned one to the pool.                                                                                                                                                                                                                    | Confirm open decisions, start S1 |
| `2026-09-01` | `dee00a6` | S1 landed. Cap management removed on the premise that the provider owns the number.                                                                                                                                                                                                                                                                                            | S2                               |
| `2026-09-01` | `38cc5bb` | S2 landed. Mailbox naming freed, making person-named mailboxes possible.                                                                                                                                                                                                                                                                                                       | S3                               |
| `2026-09-01` | `38cc5bb` | Product owner and CEO settled the model, reversing two decisions this plan had already recorded. **The spare pool and one-inbox-per-Role are gone**: a Role owns one domain with up to three person-named mailboxes, and archiving keeps them. **The cap is Provena's again**: 15 a day per mailbox in `app.sending_policy`, not the provider's number. S3 rewritten to match. | Finish S3: pgTAP, domain, tests  |

The two reversals are worth keeping visible rather than tidying away. The cap
moved twice in one day — Provena-managed per mailbox, then provider-owned, then
Provena-owned as one policy value — and what survived throughout is that Provena
does not manage a _per-mailbox_ number. The spare pool was reversed for a
sharper reason: it existed to save a second Role the warm-up wait, and it paid
for that with a second record of which Role a mailbox belonged to. Making the
mailbox a person removed the thing the pool was moving around, and the warm-up
wait came back as an accepted cost.

## Completion and archive

- [ ] Outcome and acceptance criteria are evidenced.
- [ ] Every stack branch targets the recorded base and applicable CI is green.
- [ ] Shared resources are released and temporary data is resolved.
- [ ] PRD V1-OUT-1, V1-OUT-2, V1-OUT-3 and V1-OUT-5 amended; boundary sections
      updated.
- [x] `role-scoped-sending-inboxes.md` marked `Superseded` and linked here.
- [ ] The dispatcher's carried obligations are recorded on the Instantly plan.
- [ ] Plan status is `Done` or `Superseded` and its successor is linked.
