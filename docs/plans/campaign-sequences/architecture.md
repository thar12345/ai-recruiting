# Campaign sequences — architecture

| Field                    | Value                                                                             |
| ------------------------ | --------------------------------------------------------------------------------- |
| Status                   | `Draft` — reviewed; all seven decisions recorded 2026-09-04                       |
| Owner                    | Tharsihan (Engineer B)                                                            |
| Target                   | V1 — PRD §3.4 "Campaigns", as rewritten in [`requirements.md`](./requirements.md) |
| Companion documents      | [`requirements.md`](./requirements.md), [`screens.md`](./screens.md)              |
| Verified repository base | `56e1717` (`origin/main`), read at worktree commit `40c9c37`                      |
| Last verified            | `2026-09-04`                                                                      |

This document turns the requirements into an architecture: the systems the slice
is made of, what each one owns, the exact contract obligations each carries, and
where the seams fall. It is **not** the delivery plan. The phased plan and the
tickets are a separate, explicitly requested step governed by
[`docs/plans/README.md`](../README.md) and [`_template.md`](../_template.md).

Every current-state claim below was re-verified against migrations, code or
tests at the base above. Where the requirements document's own current-state
claims turned out to be incomplete, §1.3 says so.

---

## 1. The verified starting position

### 1.1 What already exists and is reused unchanged

| Asset                                                                         | Evidence                                                                               |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `app.campaigns`, `campaign_versions`, `campaign_steps` and their FK web       | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql:1903-1979`   |
| Client-review attestation columns on `app.campaigns`                          | `20260830224500_add_review_evidence_and_company_facts.sql:264-287`                     |
| `private.launch_campaign` and its gate array                                  | `20260902004107_role_owned_sending.sql:753-965`                                        |
| `composeSenderClosing`                                                        | `packages/domain/src/sender-closing.ts:60`                                             |
| The Outreach loader, view model and its `OutreachSummaryLine` union           | `apps/web/src/features/outreach/sending-setup-data.ts`, `sending-view-model.ts:96-105` |
| The Launch card and its three gate rows                                       | `apps/web/src/features/outreach/components/launch-card.tsx`                            |
| The outbox event registry and its three-way dispatcher partition              | `packages/contracts/src/outbox-events.ts:139-207`                                      |
| The generic outbox dispatcher (`dispatch-outbox-v1`)                          | `apps/workflows/src/inngest/outbox-dispatcher.ts:115`                                  |
| `app.job_runs`, `app.ai_runs`, `app.ai_run_sources`, `app.ai_prompt_versions` | baseline `:2953`, `:890`, `:934`, `:862`                                               |
| The Role Brain / Company Brain AI slice pattern in full                       | §5                                                                                     |
| A parse5-backed bounded HTML processor inside `packages/integrations`         | `packages/integrations/src/jd-extraction/extract-content.ts:1`                         |

### 1.2 What is genuinely absent

- **No campaign step has ever been written.** Nothing in the repository — not a
  command, a migration, a fixture or the seed — has ever inserted an
  `app.campaign_steps` row. The table is virgin, which makes reshaping it cheap.
- No sequence save, client-review or restore command exists in `private.*`.
- No rich-text editor, sanitiser, or HTML policy exists anywhere.
- No copy-drafting capability, prompt version, event, or worker exists.
- `app.feedback_events` is pure declared schema: no protected function, no
  application code, no reader, and — outside the local seed — no writer.

### 1.3 Corrections to the requirements document's current-state claims

The requirements are authority on **intended behaviour**. Four of their
current-state claims need adjusting before anything is built on them.

1. **V1-OUT-35 is already structurally satisfied.**
   `app.sequence_step_executions` carries both `campaign_version_id` and
   `campaign_step_id` (baseline `:2077`, `:2082`), with a composite FK back to
   `app.campaign_steps (id, campaign_version_id)` (`:4037-4039`). The
   requirement's "one column now; unreconstructable later" describes a column
   that already exists. **This slice owes nothing for V1-OUT-35 except not
   breaking it** — specifically, it must not make a step's identity mutable, and
   §3.1 keeps steps immutable. What is genuinely missing is the _sticky sender_
   column for S1, which lives on the enrolment and belongs to the dispatcher.

2. **`app.campaign_versions` and `app.campaign_steps` are already immutable.**
   Both appear in the baseline's immutability trigger list (`:4584-4629`), which
   installs a `before update or delete for each row` trigger raising SQLSTATE
   `55000` (`:4402-4412`). C1 and C6 are therefore free — but a migration that
   needs to backfill either table must drop and recreate that trigger, for which
   there is precedent at `20260903031043_mailbox_person_name.sql:19`. Plain
   `add column` DDL does not fire it.

3. **The pause → edit → re-tick → resume path has a schema-level ordering
   constraint the requirements did not anticipate.**
   `campaigns_launch_requires_client_review_check`
   (`20260830224500:281-287`) demands
   `client_reviewed_version_id = launched_version_id` whenever `status` is
   `launched` **or** `paused`. So while paused, ticking review on a _new_ version
   violates the constraint the moment it is written. The only legal sequence is
   _save the new version, then move `client_reviewed_version_id` and
   `launched_version_id` together in one statement_. This is exactly the single
   **"Save, mark reviewed & resume"** action `screens.md` draws — but it is a
   correctness requirement, not a convenience, and "Save only" while paused must
   therefore leave the tick pointing at the launched version. §3.2 designs to
   this.

4. **`campaign_versions` no longer carries a sending identity, and never
   carried a daily cap.** `sending_inbox_id`, `sender_display_name` and
   `signature_text` were dropped at `20260902004107:199-202`; `daily_cap_override`
   at `20260901205459:50-52`. The wireframe's per-campaign sender is already
   gone. Nothing needs undoing.

One finding worth recording so it is not raised again: **`app.roles.client_review_enabled`
(baseline `:412`) has nothing to do with this slice.** It is V1-CLI-11's toggle —
_"Per-role toggle: client review on/off. Off means interested candidates are
introduced without a client decision step"_ (`docs/PRD.md:251`) — and it governs
whether a **candidate** needs client sign-off before an intro is scheduled. It is
not a switch on whether the **copy** needs client sign-off. `launch_campaign`
ignores it today and must go on ignoring it. The column is unreferenced outside
the baseline, the Prisma projection and the seed, which is expected: its owning
slice has not landed.

### 1.4 The two enforced repository rules that shape this design most

Both are automated gates, not conventions, and both change what would otherwise
be the obvious implementation.

- **`packages/domain` may not import anything at all.** The
  `domain-has-no-runtime-dependencies` rule in `dependency-cruiser.config.mjs:98-113`
  is `severity: "error"` and forbids every dependency type including Node core.
  A sanitiser needing an HTML parser therefore cannot live in `@provena/domain`.
- **`dangerouslySetInnerHTML` is reported as a policy violation.** The web app's
  own AST policy (`apps/web/src/test/policies/colour-policy.ts:2699-2707`) flags
  it as `dynamic-colour-style`: _"Raw HTML injection can hide unaudited colour
  styles."_ The preview therefore **cannot** inject the stored HTML string. It
  must render a parsed model as React elements.

Together these decide §3.3 and §3.4 more than any product requirement does.

---

## 2. System inventory

Eight systems. The first six are the ones the brief names; the last two are
seams that are large enough to own separately and small enough to land early.

| #   | System                        | Single responsibility                                                                                       | Boundary                                                                                     |
| --- | ----------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| S1  | **Sequence persistence**      | Own the append-only version history of a Role's one campaign, and refuse an invalid sequence.               | Writes `campaigns` / `campaign_versions` / `campaign_steps`. Knows nothing about HTML or AI. |
| S2  | **Client-review attestation** | Record who attested which exact version, clear it when content changes, and diff for the re-tick.           | Writes the three `campaigns.client_reviewed_*` columns. Reads versions; writes none.         |
| S3  | **Copy policy**               | Be the single definition of the allowed tag subset, link schemes, variable registry and normalised content. | Pure data and pure functions in `@provena/domain`. Zero dependencies. No I/O.                |
| S4  | **Sanitiser**                 | Turn untrusted HTML into the canonical stored form, or a named refusal, by applying S3.                     | A port in `@provena/application`, implemented over parse5 in `packages/integrations`.        |
| S5  | **Preview renderer**          | Show one step exactly as it will arrive, for a chosen mailbox.                                              | Reads the stored value and `composeSenderClosing`. Writes nothing. Renders no raw HTML.      |
| S6  | **Copy-drafting agent**       | Turn the Brains and the JD into a validated draft sequence version, once per request.                       | Its own event, job, prompt version, adapter and worker. Never edits an existing version.     |
| S7  | **Redraft-feedback capture**  | Store the CPL's complaint and instruction, and feed them to the next run.                                   | Writes `app.feedback_events` with a new `copy_redraft` kind.                                 |
| S8  | **Launch-gate repair**        | Make the existing `sequence_version` gate mean what A5 says.                                                | One edit inside `private.launch_campaign`, plus stopping the empty version 1 at setup.       |

**Reused, not built:** the launch gate itself (S8 only repairs it), the closing
composer, the Outreach loader and its view model, the Launch card, the generic
outbox dispatcher and its event registry, `app.job_runs` / `app.ai_runs` /
`app.ai_run_sources` / `app.ai_prompt_versions`, the active-Member guard, and the
whole protected-function idiom.

---

## 3. The systems

Each system below states its domain model and invariants, its persistence and
the exact contract obligations that persistence carries, its command or query
and failure modes, its transport and UI, its background work, and how it is
tested at each layer.

Every protected function follows the house idiom, verified across all five
sending commands and `private.approve_role_brain`
(`20260902170007_activate_role_brain_review.sql:438-596`):
`language plpgsql`, `security definer`, `set search_path = ''`, fully qualified
`pg_catalog.` / `app.` names, **returns a result row whose first column is an
`outcome text` discriminant rather than raising**, and opens with the
active-Member check:

```sql
select member_row.* into actor_record
from app.members as member_row
where member_row.id = p_actor_member_id
  and member_row.auth_user_id = p_actor_auth_user_id
  and member_row.status = 'active'::app.member_status
for share;
if actor_record.id is null then
  return query select 'actor_forbidden'::text, …nulls…;
  return;
end if;
```

Nothing below departs from that. Where a system needs a new outcome value it is
named; where it needs a new audit action it is named. `app.audit_events.action`
is free text (baseline `:267`, no enum, no check), so audit actions need no
schema change.

---

### 3.1 — S1 · Sequence persistence and versioning

**Responsibility.** Own the append-only version history of a Role's one
campaign, and refuse an invalid sequence. It knows about days, ordering,
subjects and version lineage. It knows nothing about HTML markup or AI.

#### Domain model and invariants

A **campaign** belongs to one Role (`campaigns_role_id_key unique (role_id)`)
and points at a current version and, once launched, a launched version. A
**version** is an immutable ordered set of 2 or 3 **steps**. A step carries a
day offset, a body, and — only if it is first — a subject.

| Id  | Invariant                                                                       | Where enforced                                          |
| --- | ------------------------------------------------------------------------------- | ------------------------------------------------------- |
| I1  | One campaign per Role                                                           | existing `campaigns_role_id_key`                        |
| I2  | Versions are append-only; one save creates at most one version (C1)             | existing `campaign_versions_immutable` trigger          |
| I3  | Versions are never deleted (C6)                                                 | same trigger (it blocks `delete` too)                   |
| I4  | A version has 2 or 3 steps (B1)                                                 | **new** deferred constraint trigger                     |
| I5  | Step 1 is day 0; offsets strictly increase; the last is ≤ 14 (B3)               | **new** deferred constraint trigger                     |
| I6  | `position` is the rank by `day_offset`, never independently set (B4)            | **new** deferred constraint trigger                     |
| I7  | Exactly the first step has a subject, non-blank, ≤ 200 chars (B5, V1-OUT-32)    | **new** row-level check on `campaign_steps`             |
| I8  | Body non-blank, ≤ 10,000 chars of stored HTML (B6)                              | existing `campaign_steps_body_check` + **new** length   |
| I9  | Stored body contains only the five allowed tag names                            | **new** coarse row-level check; full policy in S4       |
| I10 | A save whose normalised content equals the current version creates nothing (C2) | **new** `content_hash` column, compared in the command  |
| I11 | Each version records author, timestamp and origin (C4)                          | **new** `origin` column; author/timestamp already exist |
| I12 | "Breakup" is derived from being last, never stored (V1-OUT-8)                   | **drop** `campaign_steps.is_breakup`                    |

I4–I6 cannot be row-level checks because they are statements about a version's
whole step set. The house answer to exactly this shape is a **deferrable
initially deferred constraint trigger**, as used for the three-mailbox ceiling
(`private.assert_domain_inbox_limit`, installed at
`20260902004107_role_owned_sending.sql:190-193`). Following it means the
invariant holds against any writer, not only against a command that remembers
to check — which is the stated reason the mailbox one exists.

#### Persistence: the exact schema change

**`app.campaign_versions` — add:**

| Column                       | Type            | Notes                                                                                                                                    |
| ---------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `origin`                     | `text not null` | check in `('agent_drafted', 'cpl_edited', 'restored')` (C4)                                                                              |
| `restored_from_version_id`   | `uuid null`     | FK → `campaign_versions (id)`; non-null iff `origin = 'restored'`                                                                        |
| `content_hash`               | `text not null` | sha256 of the normalised content (C2); non-blank check                                                                                   |
| `role_brain_version_id`      | `uuid null`     | FK → `app.role_brain_versions (id)` — provenance (E6)                                                                                    |
| `company_brain_version_id`   | `uuid null`     | FK → `app.company_brain_versions (id)` — provenance (E6)                                                                                 |
| `job_description_version_id` | `uuid null`     | composite FK → `app.job_description_versions (id, role_id)` if the campaign's role_id is reachable; otherwise plain FK — provenance (E6) |

Provenance sits on the version rather than being derived from `ai_run_sources`
because a CPL-edited version has no AI run but still descends from a draft, and
E6 must be able to say "this copy was written against Role Brain v2" for a
version a human last touched. The three pointers are copied forward from the
parent on a CPL edit and set fresh on a draft.

`ai_run_id` and `parent_version_id` already exist and are used unchanged.

**`app.campaign_steps` — change:**

- `subject_template` becomes **nullable** (a widening; the table has no rows),
  replacing the current `not null` with:
  ```sql
  constraint campaign_steps_subject_check check (
    (position = 1
      and subject_template is not null
      and pg_catalog.btrim(subject_template) <> ''
      and pg_catalog.length(subject_template) <= 200)
    or (position > 1 and subject_template is null)
  )
  ```
  This is the A5 repair _and_ V1-OUT-32 in one constraint, and it is row-level
  because `position = 1` is exactly "is the first step" once I6 holds.
- add `constraint campaign_steps_body_length_check check (pg_catalog.length(body_template) <= 10000)` (B6).
- add the coarse markup backstop (I9):
  ```sql
  constraint campaign_steps_body_markup_check check (
    body_template !~ '<(?!/?(?:p|br|a|ul|li)(?:[ >/]|$))'
  )
  ```
  PostgreSQL's advanced regular expressions support negative lookahead, so this
  refuses any `<` that does not begin one of the five allowed tag names without
  parsing HTML.
- **drop `is_breakup`** (I12).
- **keep `template_variables_json`** (Q6, accepted 2026-09-04): the command
  writes the registry tokens each step actually uses, which the send path will
  resolve against and which makes "which steps use `{sender_title}`" answerable
  without re-parsing bodies.

**The trust boundary, stated plainly.** PostgreSQL has no HTML parser and adding
one is out of scope, so the **database is the authority on sequence shape**
(counts, days, ordering, subject presence, lengths, tag names) and the
**sanitiser is the authority on markup** (attributes, schemes, nesting,
entities, what is stripped). The coarse check above is a backstop that catches a
bypassed sanitiser without pretending to replace it. This is a deliberate
departure from "the database refusal is the authority", and it is the only one
in the slice.

#### Contract obligations the migration carries

Verified from the recent-migration precedents and the automated gates:

This is the full list, verified against the recent-migration precedents and the
automated gates. It is the same list for every migration in the slice, so it is
stated once here and referenced by the later systems.

| #   | Obligation                             | What is owed                                                                                                                                                                                                                                                                                                                                       |
| --- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O1  | Migration file                         | Created with `pnpm db:migration:new`. Header: `begin;` · `set local lock_timeout = '5s';` · `set local statement_timeout = '30s';` · `set role provena_migrator;` · `set search_path = '';`, closing `reset search_path; reset role; commit;`. Fully qualified DDL throughout.                                                                     |
| O2  | Revision ledger                        | `insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha) values ('<ts>', '20260827114317', null);`                                                                                                                                                                                                                      |
| O3  | RLS + default-deny                     | Per **new table only**: `enable row level security`, `revoke all privileges on table … from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_backup`                                                                                                                            |
| O4  | `provena_backup` select grant + policy | Per new table: `grant select on table … to provena_backup` and `create policy <table>_backup_select on app.<table> as permissive for select to provena_backup using (true)`                                                                                                                                                                        |
| O5  | Function grants                        | Full-signature `revoke all privileges on function …` then `grant execute … to provena_web` (and `provena_worker` for worker-only functions) — the shape at `20260902004107:973-993`                                                                                                                                                                |
| O6  | `comment on`                           | Every non-obvious column, constraint and trigger carries its contract as a comment                                                                                                                                                                                                                                                                 |
| O7  | `MAX_SCHEMA_REVISION`                  | Bump in `packages/database/src/schema-compatibility.ts:2`; raise `WEB_MIN_SCHEMA_REVISION` / `WORKER_MIN_SCHEMA_REVISION` (`:4-5`) where that runtime now needs the shape; leave `MIN_SCHEMA_REVISION` and `MINIMUM_RUNTIME_SCHEMA_REVISION` alone                                                                                                 |
| O8  | pgTAP literal — revision ledger        | `supabase/tests/01_foundations_structure.test.sql:228` — `count` +1, `current_revision` → the new timestamp                                                                                                                                                                                                                                        |
| O9  | pgTAP literal — privileges heads       | `supabase/tests/02_foundations_privileges.test.sql:365`, `:399`, `:420` — three head strings                                                                                                                                                                                                                                                       |
| O10 | pgTAP literal — product-table catalog  | `supabase/tests/03_v1_product_schema_baseline.test.sql:9-102` plus the accepted-table count in the message at `:124` — **per new table only**                                                                                                                                                                                                      |
| O11 | pgTAP literal — trigger guards         | `03_…:1554-1585` (immutable tables) or `:1590-1645` (custom guards), plus the counts at `:1660` — **per new trigger only**                                                                                                                                                                                                                         |
| O12 | pgTAP suite                            | A new numbered slice file after `28_mailbox_title.test.sql`, with an exact `plan(N)`, fixtures created and rolled back, and every outcome and refusal path covered                                                                                                                                                                                 |
| O13 | `production-classification.json`       | Per new table: one **sorted** `{ "name": "app.<table>", "disposition": "exported" }` entry, exactly those two keys                                                                                                                                                                                                                                 |
| O14 | Prisma projection                      | `packages/database/prisma/schema.prisma` is **hand-maintained and reviewed**, never generated over. Add the model in alphabetical position with exact `@db.*` annotations, both sides of every relation, `@@unique(..., map: "<constraint>")` per composite key, and `@@schema("app")`. `pnpm db:drift` fails when SQL and the projection disagree |
| O15 | Provisioning inventory                 | `scripts/database/provision-hosted-database.test.ts` — appended entry with the next sequential `select N`                                                                                                                                                                                                                                          |
| O16 | Docs                                   | `docs/DATABASE_ARCHITECTURE.md` §6 campaign sections (`:613-654`), the protected-function list (`:886-913`), and the trigger-exception paragraph (`:884`). The stale `:627` claim about a 2–4-step launch validation is corrected by S8                                                                                                            |
| O17 | Boundary paragraphs                    | Root `AGENTS.md` and `README.md` when a behaviour becomes live                                                                                                                                                                                                                                                                                     |
| O18 | Fixtures and seeds                     | `scripts/seed/seed.ts` (`seedCampaign`), `scripts/seed/fixture.ts` and its test, `apps/web/e2e/outreach-fixture.ts`                                                                                                                                                                                                                                |
| O19 | Repository + port                      | `packages/database/src/*-repository.ts` and the matching port in `packages/application`                                                                                                                                                                                                                                                            |

Two things S1 specifically does **not** owe: O3, O4, O10 and O13 (it adds no
table), and any drop/recreate of the immutability triggers (it needs no
backfill — plain `add column` DDL does not fire a row-level DML trigger).

`docs/DATABASE_ARCHITECTURE.md:627` currently promises a 2–4-step,
final-breakup deferred launch validation that exists nowhere in code. S1 and S8
between them make that line true — at 2–3 steps, with the breakup derived — and
the line must be corrected in the same change.

**One migration in flight at a time.** `pnpm check:foundation` resets local
Supabase data and the local services share fixed ports and Docker state, so a
second migration cannot be developed in parallel with a first; the delivery plan
must serialise them.

#### Application command and failure modes

```
private.save_campaign_sequence(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_expected_lock_version bigint, p_expected_current_version_id uuid,
  p_steps jsonb, p_origin text, p_restored_from_version_id uuid,
  p_provenance jsonb, p_idempotency_key text, p_correlation_id uuid
) returns table (
  outcome text, campaign_id uuid, version_id uuid,
  version_number integer, lock_version bigint
)
```

`p_steps` is a JSON array of `{dayOffset, subject, body, variables}` — the
same jsonb-payload shape `setup_role_sending` uses for `p_inboxes`. Bodies
arrive **already sanitised** by S4; the command re-checks everything the
database can.

| Outcome           | Meaning                                                         |
| ----------------- | --------------------------------------------------------------- |
| `actor_forbidden` | not an active Member (H1)                                       |
| `role_not_found`  | no Role, archived Role, or inactive Company (A3)                |
| `campaign_locked` | status is `launched` — edit refused until paused (V1-OUT-12)    |
| `conflict`        | lock version or current version pointer mismatch (C5, SC12)     |
| `invalid_request` | shape refused; carries the failing step and reason              |
| `unchanged`       | content hash equals current — nothing written, tick intact (C2) |
| `replayed`        | idempotency key already used                                    |
| `saved`           | a new version exists                                            |

Audit actions: `campaign.sequence_saved`, recording the version number and the
origin — never the copy, which is client-confidential (H2).

**A2 (approved Role Brain required) is re-checked here** (Q1, accepted
2026-09-04). The requirements rest it on "already true upstream — the Outreach
tab is locked until approval", but that is a UI lock, not a command guard: a
hand-crafted request could otherwise save a sequence for a Role whose Brain is
still a draft. The command joins `app.role_brains` and returns
`role_brain_not_approved` when `latest_approved_version_id` is null. The cost is
one join; the standing repository rule is that approval fails closed.

#### Transport and UI

`saveCampaignSequenceAction` in `apps/web/src/features/outreach/sequence-actions.ts`,
following `sending-actions.ts` exactly: `"use server"`, a zod input schema, the
active-Member guard, a `Database` handle opened and closed per call, and a
discriminated result union in `sequence-action-state.ts` mirroring
`sending-action-state.ts`. `lock_version` crosses as a decimal string in a hidden
input (`sending-view-model.ts:111`, `launch-card.tsx:294-306`) because a Server
Component cannot hand a `bigint` to a Client Component.

The editor is a client component using the house form pattern — plain
`<form action={…}>` with `useActionState`, a child component reading
`useFormStatus` for the pending label, controlled React state for the draft and
hidden inputs for submission. There is no `react-hook-form` in this repository
and no `ui/form.tsx`; `components/ui/field.tsx` is the form primitive.

#### Background work

None. S1 contacts no provider and appends no outbox row (A6, H3).

#### Testing

- **pgTAP**: the deferred constraint trigger under every violation (1 step, 4
  steps, step 1 not day 0, equal offsets, last at 15, position not matching
  rank); the subject constraint in both directions; the markup backstop; the
  command's nine outcomes; `unchanged` leaving the tick intact; append-only
  behaviour under a direct `update`/`delete` attempt.
- **vitest (`@provena/domain`)**: `normalisedSequenceContent`, `deriveStepPositions`,
  `validateSequenceShape` refusal codes.
- **vitest (`@provena/application`)**: the command's port result → typed error
  mapping.
- **vitest (`apps/web`)**: the action's zod refusals and the view-model projection.
- **Playwright**: save, conflict, and the refusal messages of SC10.

---

### 3.2 — S2 · The client-review attestation

**Responsibility.** Record who attested which exact version, and make "any
change clears it" a property of the data rather than a rule a caller remembers.

#### Domain model and invariants

The attestation is already modelled as a **version pointer, not a boolean** —
and the baseline migration says why, at `20260830224500:260-263`:

> a new version has a new id, so it no longer matches, and launch is refused.

That gives D2 for free: S1 appends a version, the pointer no longer equals
`current_version_id`, and the gate re-closes. Nothing clears anything.

| Id  | Invariant                                                                | Where enforced                                           |
| --- | ------------------------------------------------------------------------ | -------------------------------------------------------- |
| I13 | Ticking stores member, timestamp and version together or not at all (D1) | existing `campaigns_client_review_completeness_check`    |
| I14 | A content change clears the tick (D2)                                    | falls out of I2 + the pointer design                     |
| I15 | A no-op save does not clear it (C2)                                      | S1's `unchanged` outcome                                 |
| I16 | A launched or paused campaign's reviewed version equals its launched one | existing `campaigns_launch_requires_client_review_check` |
| I17 | Any active Member may tick (D6)                                          | the standard guard; no permission tier                   |

#### Persistence

**No schema change.** All three columns and both constraints exist
(`20260830224500:264-287`).

#### Commands and failure modes

Three, because I16 makes the paused case genuinely different:

```
private.set_campaign_client_review(actor…, p_role_id, p_expected_lock_version,
  p_expected_version_id, p_reviewed boolean, p_correlation_id)
private.pause_campaign(actor…, p_campaign_id, p_expected_lock_version, p_correlation_id)
private.resume_campaign(actor…, p_campaign_id, p_expected_lock_version,
  p_expected_version_id, p_review jsonb, p_correlation_id)
```

`set_campaign_client_review` refuses with `campaign_live` when status is
`launched` or `paused` — not as policy but because I16 would reject the write.
`resume_campaign` is the only command that may move the review pointer on a
non-draft campaign, and it moves `status`, `launched_version_id` and the three
review columns **in one `update`**, which is the only ordering I16 permits.

Audit actions: `campaign.client_review_recorded`, `campaign.client_review_withdrawn`,
`campaign.paused`, `campaign.resumed`.

##### Saving while paused needs no combined command

The screens draw one button reading _"Save, mark reviewed & resume"_, which
invites a single protected function doing all three — and that would mean
factoring S1's version-append into a helper both commands share. It is not
needed, because **saving while paused is already legal on its own.**

Trace I16 through the sequence. It requires
`client_reviewed_version_id = launched_version_id` whenever status is `launched`
or `paused`, and says nothing about `current_version_id`:

| Moment                  | `current` | `launched` | `reviewed` | status   | I16        |
| ----------------------- | --------- | ---------- | ---------- | -------- | ---------- |
| Live on v4              | v4        | v4         | v4         | launched | passes     |
| Paused to edit          | v4        | v4         | v4         | paused   | passes     |
| **Ordinary save of v5** | **v5**    | v4         | v4         | paused   | **passes** |
| `resume_campaign` to v5 | v5        | **v5**     | **v5**     | launched | passes     |

So the button fires the existing `save_campaign_sequence`, then
`resume_campaign` — two commands the slice already owns, in sequence, with no
new one between them. If the save succeeds and the resume fails, the campaign is
paused with v5 stored and v4 still the approved live version: a coherent state
the CPL can retry from, not a torn one.

_"Save only"_ is then literally just the save, leaving the campaign paused with
`current_version_id` ahead of `launched_version_id` — which is exactly the state
P3 wants visible, and is derivable rather than stored.

**Cost of pause/resume, honestly.** Two protected functions of about forty lines
each on the house pattern, two outcomes in the action state, two buttons and the
amber card treatment, and pgTAP for both. It is roughly a sixth of S2 and it
introduces no new concept. The thing that looked expensive — a three-in-one
transactional command — turned out not to exist.

#### The re-tick diff (D4 / SC19)

Computed, never stored. `diffSequenceVersions(previous, next)` is a pure
zero-dependency function in `@provena/domain` operating on the **typed step
model**, not on HTML strings, so a diff reports "step 2's third paragraph
changed" rather than a tag-noise delta. Because versions are never deleted, the
previously reviewed version is always readable.

The dialog's guidance line — _a spelling fix is not usually worth another call;
a changed claim is_ — is copy, not logic. The diff deliberately does **not**
classify changes by significance: doing so would either be wrong or would need a
model call to decide whether a call to the client is warranted, and the whole
point of showing the diff is that the CPL makes that judgement.

#### Testing

pgTAP for the three commands and I16's refusal; domain vitest for the diff
against a fixture table of edit shapes; a Playwright pass over tick → edit →
re-tick showing the diff, and over pause → edit → resume.

---

### 3.3 — S3 · The copy policy

**Responsibility.** Be the one definition of what copy may contain, so the
editor, the sanitiser, the save command, the preview and the AI output validator
cannot disagree.

Pure data and pure functions in `packages/domain/src/campaign-copy/`, with
**zero imports** — required by `domain-has-no-runtime-dependencies`
(`dependency-cruiser.config.mjs:98-113`) and by the matching ESLint
`no-restricted-imports` block (`eslint.config.mjs:71-78`). The global `URL`
constructor is available without an import and is used for link parsing.

What it exports:

- `allowedTagNames` — `p`, `br`, `a`, `ul`, `li`.

  > **Amends B7 (accepted 2026-09-04).** The requirement lists `strong`/`b` and
  > `em`/`i` as well. They are dropped. The reference copy in requirements §2
  > uses none of them across all three emails — step 1 is paragraphs, two links
  > and a bulleted list; steps 2 and 3 are paragraphs and one link — and bold in
  > a four-line personal note reads as marketing, which is the same tell
  > V1-OUT-30 exists to avoid. Dropping them removes two tags from the sanitiser,
  > two buttons from the toolbar, and all inline-formatting cursor behaviour from
  > the editor, which is the slice's largest schedule risk. Restoring a tag later
  > is a one-line policy change plus its conformance cases: genuinely additive.

- `allowedLinkSchemes` — `https:`, `mailto:` (B8).
- `campaignVariableRegistry` — the closed five of V1-OUT-10, each with its source.
- `findUnregisteredVariables(text)` → the offending tokens, for B9's named refusal.
- `validateLinkHref(href)` → `ok | scheme_refused | malformed | contains_variable` (B8, B10).
- `normalisedSequenceContent(steps)` → the canonical string hashed for C2:
  the ordered list of day offset, subject and sanitised body, and nothing else.
- `deriveStepPositions(steps)` → rank by day offset (B4).
- `validateSequenceShape(steps)` → the typed refusal union behind SC10.
- `CampaignBodyModel` — the typed document model S4 produces and S5 renders.

The refusal union is the single source for three things that must agree: the
database outcome values, the `en.json` keys under
`Product.Outreach.sequence.refusals.*`, and the AI output validator's rejection
codes. The five verbatim refusals in `screens.md` are the copy for five of them.

**Registry closure is the point.** B9 exists because an unregistered variable
either ships literally to a candidate or silently blanks, and save is the only
moment anyone can fix either. So `findUnregisteredVariables` must be greedy —
it matches _any_ `{…}` token, not only ones that look plausible — and V1-OUT-10's
"a literal `{` is not supported in V1" is what makes that safe.

---

### 3.4 — S4 · The sanitiser

**Responsibility.** Turn untrusted HTML into the canonical stored form, or into
a named refusal, by applying S3. Server-side, on write.

#### Where it lives, and why

A port `CampaignBodySanitizerPort` in `@provena/application`; the implementation
in `packages/integrations/src/campaign-copy/` over **parse5**, which is already
a runtime dependency of that package at `8.0.1` and already used there for
bounded HTML processing in `jd-extraction/extract-content.ts:1`. That precedent
settles the placement question: `packages/integrations` is where HTML parsing
lives in this repository, whether or not a provider is involved. It is also the
**only** HTML parser in the tree — there is no sanitiser and no rich-text
library anywhere, not even transitively.

It cannot live in `@provena/domain` (no dependencies permitted) and it cannot
live in `@provena/application` (which may depend only on `contracts` and
`domain` — `dependency-cruiser.config.mjs:116`).

**Reaching it from the web app needs an explicit carve-out.** `apps/web` may
import from `@provena/integrations` only through a `*/ingress` subpath or the
one path-carved exception, `jd-extraction`
(`apps/web/eslint.config.mjs:40-43`, `:69-72`). No `*/ingress` subpath exists
yet — the pattern is anticipated but unused, and `jd-extraction` is the only
web-reachable subpath today. So the sanitiser gets the **same treatment
jd-extraction has**: a reviewed `exports` subpath on
`packages/integrations/package.json`, plus a named allowance in
`apps/web/eslint.config.mjs` that permits the server-side import and — as the
existing rules at `:22-34` do for jd-extraction — **forbids importing it from a
Client Component**. That prohibition is not an obstacle; it is the design, since
sanitisation is server-side on write.

**One thing parse5 has never been asked to do here: emit markup.**
`extract-content.ts` reads HTML inertly and produces plain text; `serialize` is
not imported anywhere in the repository. Re-serialising a sanitised tree is new
ground, which is why §3.4's idempotence property test matters more than it
would if there were precedent.

The bounded-parse discipline is worth carrying over verbatim.
`enforceHtmlStructuralComplexity` (`extract-content.ts:262-272`) counts `<`
code units before parse5 sees the string, because — in its own words — _"a byte
limit alone does not bound parse5's work for deeply nested markup"_. A 10,000
character body is far smaller than a fetched web page, but the same preflight
costs nothing and keeps a pathological paste from becoming a CPU spike inside a
server action.

#### What it returns

One pass produces **both** outputs, so they cannot drift:

```
sanitize(html) →
  | { ok: true; html: string; model: CampaignBodyModel;
      variables: readonly CampaignVariable[]; links: readonly string[] }
  | { ok: false; refusals: readonly CampaignCopyRefusal[] }
```

- `html` is what is **stored and sent** — the canonical, re-serialised form.
  V1-OUT-30 requires the stored sanitised value to be both what previews and
  what sends, and re-serialising from the parse tree is what makes "stored" and
  "canonical" the same string.
- `model` is what is **rendered** (S5), because the preview may not inject raw
  HTML (§1.4).
- Refusals are named per link and per token, never a general "invalid" (SC10).

Stripping is silent for disallowed _tags_ (B7: "everything else is stripped on
save, and the editor re-renders from the stored value afterwards so the CPL sees
what was kept"), and **refusing** for disallowed _link schemes_ and
_unregistered variables_ (B8, B9). That asymmetry is deliberate and worth
keeping straight: a stray `<div>` from a paste has an obvious correct reading;
an `http://` link and an unknown `{token}` do not.

#### The two-implementation problem, and its mitigation

F3 requires the preview to render through "the same sanitiser a save uses", and
SC16 requires previewing **unsaved** copy. The server sanitiser is server-only,
so unsaved copy is either round-tripped on every keystroke — which C3 forbids in
spirit and which is slow — or normalised on the client.

The design: **one policy (S3), two enforcement points.** The editor constrains
what it can produce and runs a client-side normaliser over pasted content using
the browser DOM; the server sanitiser is the authority and runs on every write.
The risk is that the two drift. The mitigation is not discipline but a test: a
**shared conformance fixture table** — one list of `(input, expectedHtml,
expectedRefusals)` cases — executed against both implementations in vitest, so a
divergence fails the build rather than reaching a candidate. That fixture is a
deliverable of this system, not an afterthought.

#### Testing

- Conformance table across both implementations, including: script and style
  elements, event-handler attributes, `javascript:` and `data:` hrefs, unclosed
  tags, entities, **a list nested inside a list** — no email needs one, but a
  paste can carry one, and the general strip-the-tag-keep-the-content rule has to
  be confirmed to flatten it rather than drop the lines — an `href` containing a variable, unregistered
  tokens, emoji and emoticons passing through untouched (V1-OUT-30, §2.3),
  bare-URL anchors, and a body at and over the 10,000-character bound.
- A property test that `sanitize(sanitize(x).html).html === sanitize(x).html`.
  Idempotence is what makes "the stored value is canonical" true rather than hoped.

---

### 3.5 — S5 · The preview renderer

**Responsibility.** Show one step exactly as it will be received, for a chosen
mailbox, and never show markup that a save would have stripped.

#### How it renders without injecting HTML

The server already holds the sanitiser, so the stored body is parsed to
`CampaignBodyModel` on the server and the **serialisable model** crosses to the
client. The client maps model nodes to React elements — `<p>`, `<br>`, `<a>`,
`<ul>`, `<li>` — with no `dangerouslySetInnerHTML`
anywhere, which the colour policy at
`apps/web/src/test/policies/colour-policy.ts:2699-2707` would otherwise report.

This is not a workaround; it is better. Variable substitution then happens on
the model's **text runs**, so a `{first_name}` inside link text resolves and a
`{first_name}` inside an `href` cannot exist (B10 refused it at save).

#### What varies with the mailbox picker

Only three things, which is why SC14's picker is a picker and not a strip: the
From line, `{sender_first_name}`, and the composed closing. The body is shared
(B13, V1-OUT-37).

The closing comes from `composeSenderClosing`
(`packages/domain/src/sender-closing.ts:60`) — the same function the send path
will call (F4, M8). It returns **plain text with an embedded newline**, not
HTML:

```
Sarah Chen
Head of Talent @ Warp
```

so the preview renders it as two text lines beneath the body, greyed and
labelled as composed by Provena. That labelling is what makes B12's
"the body must not end with the sender's name" self-enforcing by visibility
rather than by a rule nobody can check.

#### The states it must carry

| Screen | State                                                                                     |
| ------ | ----------------------------------------------------------------------------------------- |
| SC13   | From line, subject, body with variables resolved and links live, composed closing         |
| SC14   | Mailbox picker across the Role's up-to-three mailboxes                                    |
| SC15   | No mailbox yet — a labelled placeholder sender, so copy is reviewable during warm-up (F2) |
| SC16   | Showing-unsaved-copy marker (F3)                                                          |
| F1     | A fixed, obviously-sample first name, labelled as a sample                                |
| F4     | Steps 2 and 3 preview as replies, showing the `Re:` subject they will carry               |

`Re:` is **composed for display only**. V1-OUT-32 is explicit that nobody types
it and the sending client sets it; the preview showing it is a promise about the
send path, and S5 must not be read as implementing that path.

#### Testing

Component tests over each state; a Playwright pass switching mailboxes and
asserting the closing changes while the body does not — which is also the
V1-OUT-37 check a CPL performs by hand.

---

### 3.6 — S6 · The copy-drafting agent

The largest system, and the one with the most established pattern to copy. Its
full mechanics are §5; this section states its boundary and its persistence.

**Responsibility.** Turn the Role Brain, the Company Brain and the JD into a
validated draft sequence version — once per request, never once per candidate.

**Boundary.** It produces a _version_ through S1's write path and never edits
one. A draft the CPL dislikes is one restore away (E4, V1-OUT-36) precisely
because drafting has no privileged mutation.

#### New persistence

One new table, `app.campaign_copy_drafts`, modelled directly on
`app.role_brain_change_sets`
(`20260902200000_activate_role_brain_weekly_diffs.sql:8-41`), which is the
established shape for "an AI request against an exact base, reviewable, with a
terminal error code":

| Column                                                                            | Notes                                                                                   |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `id`                                                                              |                                                                                         |
| `campaign_id`                                                                     | FK, with the composite `(campaign_id, role_id)` binding                                 |
| `scope`                                                                           | `'sequence' \| 'step'` — whole-sequence or per-step redraft (E1)                        |
| `base_version_id`                                                                 | nullable FK — null for the first draft, set for a redraft                               |
| `base_step_position`                                                              | nullable smallint — set when `scope = 'step'`                                           |
| `requested_step_count`                                                            | smallint, and `requested_day_offsets` smallint[] — what the CPL chose (E2)              |
| `job_run_id`                                                                      | FK → `app.job_runs`                                                                     |
| `ai_run_id`                                                                       | FK → `app.ai_runs`, unique                                                              |
| `feedback_event_id`                                                               | nullable FK → `app.feedback_events` — the redraft complaint (S7); null on a first draft |
| `role_brain_version_id`, `company_brain_version_id`, `job_description_version_id` | the sources it read (E6)                                                                |
| `status`                                                                          | `pending \| processing \| succeeded \| failed \| dead_lettered`                         |
| `error_code`                                                                      | one of the failure codes in §5.5                                                        |
| `produced_version_id`                                                             | nullable FK → `campaign_versions`, non-null iff `status = 'succeeded'`                  |
| `trigger_kind`                                                                    | `'auto' \| 'manual'` — P1's auto-draft versus an explicit request                       |
| `lock_version`, `correlation_id`, `created_by_member_id`, timestamps              |                                                                                         |

`created_by_member_id` is nullable **only** when `trigger_kind = 'auto'` and the
draft was raised by the Brain-approval path; that row's actor is the approving
Member, so in practice it is always set. Keeping the column non-null and
recording the approver is simpler and is what §4.1 assumes.

This table is new, so it owes O3, O4, O10, O13 and a Prisma model.

The prompt and its JSON schema are **stored rows, not constants**: one
`app.ai_prompt_versions` row with `capability = 'campaign_copy_generation'`,
seeded by the migration through the same hash-checked `do $prompt_seed$` block
used at `20260903230000_activate_company_brain_generation.sql:308-340`, with
`provider = 'openai'` and `model_default = 'gpt-5.6-luna'` matching both Brains.
`ai_prompt_versions_one_active_idx` (baseline `:886-888`) keeps exactly one
active version per capability, and the table is immutable, so changing the
prompt means a new version row.

#### Commands

- `private.request_campaign_copy_draft(actor…, p_role_id, p_scope, p_base_version_id, p_base_step_position, p_feedback jsonb, p_idempotency_key, p_correlation_id)` — writes the draft row, the `job_runs` row, the `ai_runs` row, the `feedback_events` row when a complaint is supplied, **and the outbox row**, all in one transaction. Contacts no provider.
- `private.claim_campaign_copy_draft(p_job_id)` — worker-only. Returns the prompt template, output schema, model, and the **reloaded source content**: the Role Brain's items, the Company Brain's items, the JD's `effective_text`, the Role title, the Company name, every mailbox's first name and title, the requested step count and offsets, and the stored redraft complaint.
- `private.complete_campaign_copy_draft(...)` — persists the version and its steps atomically with the draft row's terminal state.
- `private.fail_campaign_copy_draft(...)` and `private.dead_letter_campaign_copy_draft(...)`.

Worker-only functions are granted to `provena_worker` alone; the request
function to `provena_web` alone.

#### Background work

Registered event `provena/campaign-copy.draft.requested.v1` in
`packages/contracts/src/outbox-events.ts`, added to `outboxEventRegistry` and
therefore claimed automatically by **`dispatch-outbox-v1`** — the generic,
Engineer-B-owned lane — because `genericOutboxEventNames` is computed as every
registered name minus the A2 and A3 sets (`outbox-events.ts:192-208`). No fourth
dispatcher, which the contracts document forbids without a recorded decision.

Consumer `draft-campaign-copy-v1` in `apps/workflows/src/inngest/`, registered in
`apps/workflows/src/app/api/inngest/route.ts` — whose exact function list and
trigger counts are asserted by `route.test.ts:151-153`, so that test grows by one.

#### Testing

pgTAP for the four protected functions and every failure code; application
vitest for the run orchestration against a fake extractor; integrations vitest
for the adapter's error classification; a workflow test for the retry and
dead-letter paths; Playwright for the six visible failure states.

---

### 3.7 — S7 · Redraft-feedback capture

**Responsibility.** Store the CPL's complaint and instruction, and make them
available to the next run.

#### Persistence

`app.feedback_events` gains:

- the enum value `copy_redraft`, added by the **swap-type** pattern the table's
  own history establishes (`20260830224500:73-91`): create
  `app.feedback_kind__new` with the full ordered label list, `alter column kind
type … using kind::text::…`, `drop type`, `rename`, and **re-grant** `usage`
  to `provena_web, provena_worker, provena_backup` — grants do not survive the
  swap. Label order matters because two pgTAP assertions compare the label array
  in `enumsortorder`.
- `campaign_version_id uuid null`, FK → `app.campaign_versions (id)`, the same
  plain single-column shape `strategy_version_id` uses.
- `campaign_step_id uuid null`, with a **composite** FK
  `(campaign_step_id, campaign_version_id) → app.campaign_steps (id, campaign_version_id)`.
  That target key already exists as `campaign_steps_id_version_key`
  (baseline `:3073-3074`), so no DDL is owed on `campaign_steps` — a step can
  never be attached to the wrong version.
- an extended `feedback_events_reason_check` including `copy_redraft`, so a
  redraft without a reason is refused (V1-OUT-39, mirroring V1-SRC-23).
- **the table's first kind→pointer constraint**:
  `check (kind <> 'copy_redraft' or campaign_version_id is not null)`. No
  existing kind has one; a `strategy_edit` with a null `strategy_version_id` is
  accepted today. Adding it only for the new kind is the conservative move — it
  makes the new path honest without retro-fitting a rule to five kinds nobody
  writes.

The chips-plus-free-text shape (V1-REV-6) maps onto the columns that already
exist: `reason_code` carries the chip, `reason_text` the free text,
`structured_feedback_json` the chip set when more than one is picked. `company_id`
and `role_id` are `not null` and are filled from the campaign.

Two pgTAP enum-array literals must be updated, plus the `expected` constraint
list for the table.

#### Why the complaint does not travel in the event

The integration contract is categorical: events "never contain a name, email,
LinkedIn URL, transcript, JD text, message body, candidate profile…" and "step
names, inputs, outputs, and thrown errors follow the same rule because Inngest
persists them". A CPL's complaint about copy is commentary on a message body and
frequently quotes it. So the event carries `recordId` only, and the worker
**reloads the feedback row inside the step that builds the prompt** — the same
rule that makes the Role Brain worker reload transcript lines rather than carry
them.

#### Reads

Nothing reads `feedback_events` back into a prompt today. This slice makes the
first such reader, and deliberately a narrow one: **only the complaint attached
to this draft request**, not a history sweep. A learning loop over accumulated
feedback is a later capability and is named as a non-goal in §9.

---

### 3.8 — S8 · The launch-gate repair

**Responsibility.** Make the existing `sequence_version` gate mean what A5 says.

Today `private.launch_campaign` sets that gate purely on
`current_version_id` resolving to a row
(`20260902004107_role_owned_sending.sql:840-846`) — it never reads
`app.campaign_steps`. Since `setup_role_sending` creates an **empty version 1**
as a side effect (`20260904070000_mailbox_title.sql:323-328`), the gate is
satisfiable by a campaign with no copy at all. Confirmed; A5 is the fix.

**Three changes, one migration:**

1. `launch_campaign`'s `sequence_version` gate becomes: a current version exists
   **and** has at least two steps, each with a non-blank body, and its first step
   has a non-blank subject. Expressed as a single `not exists` over
   `campaign_steps`, so the gate stays one array append.
2. `setup_role_sending` stops creating the empty version 1. It still creates the
   campaign row if none exists (V1-OUT-7: "Sending setup attaches to the campaign
   that exists, or creates one if none does") — with `current_version_id` left
   null.
3. `campaigns.current_version_id` must therefore tolerate null on a draft
   campaign, which it already does (the column is nullable and
   `campaigns_launch_check` only constrains `launched_version_id`).

**Existing empty version-1 rows are not deleted.** `campaign_versions` is
immutable, so they cannot be. They do not need to be: change 1 makes a zero-step
version fail the gate, and S1 appends version 2 over it in the ordinary way.
This is the compatibility story for any environment already carrying one.

The Launch card needs **no change at all** (M1, SC23). `gateOrder` in
`launch-card.tsx` already renders `warmedInbox`, `clientReview`,
`publishedMembers`, and the `sequence_version` and `client_review` reason copy
is already in `en.json`. This slice makes an existing row turn green.

---

## 4. How it all connects

### 4.1 One Role, from Brain approval to a launched campaign

Each step names the system that handles it. Steps marked **(shipped)** need no
new code.

| #   | What happens                                                                                                                                                                              | System          |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| 1   | A CPL approves the Role Brain. `private.approve_role_brain` writes the approval, moves `latest_approved_version_id`, and audits.                                                          | A2 (shipped)    |
| 2   | **In the same transaction**, an outbox row `provena/campaign-copy.draft.requested.v1` is appended with `trigger_kind = 'auto'`, and the draft, job and AI-run rows are created.           | S6 · P1         |
| 3   | After commit, the web action wakes the dispatcher with `provena/outbox.scan.requested.v1` through Next.js `after()`. Latency only — the minute cron would find it anyway.                 | shipped         |
| 4   | `dispatch-outbox-v1` claims the row, validates it against the registry, publishes to Inngest, marks it published.                                                                         | shipped         |
| 5   | `draft-campaign-copy-v1` claims the job, reloads both Brains and the JD **inside the step**, calls OpenAI, validates output, and persists version 1 with `origin = 'agent_drafted'`.      | S6              |
| 6   | The CPL opens Outreach. The loader reads the campaign, its current version, its steps and its version list alongside the sending projection.                                              | S1 read         |
| 7   | The Sequence card renders SC4 with the editor left and the preview right; the collapsed line reads _3 steps · day 0, 3, 7 · not client-reviewed_.                                         | S1 · S5         |
| 8   | The CPL edits a body. The editor normalises client-side; Save posts it; the sanitiser canonicalises server-side; `save_campaign_sequence` appends version 2 with `origin = 'cpl_edited'`. | S3 · S4 · S1    |
| 9   | The CPL walks the hiring manager through it at the existing weekly sync (V1-INT-28) and ticks Client reviewed. `set_campaign_client_review` stores member, timestamp and version.         | S2              |
| 10  | The Launch card's `clientReview` row turns green. Nothing about the card changed.                                                                                                         | S8 (shipped UI) |
| 11  | Mailboxes finish warming; candidates are published (a later slice); `launch_campaign` finds no unmet gate — including, now, a real `sequence_version` gate.                               | S8              |
| 12  | The campaign is `launched`. The editor becomes read-only with _Pause to edit_.                                                                                                            | S2 · S1         |

The failure branch at step 5 is the important one: the draft fails, the card
shows SC3's named state, and **SC1 is the fallback** — _Draft the sequence_ and
_Write it myself_. P1 does not remove the manual path; it makes it the exception.

### 4.2 The seam into A2, and the one cross-lane touch

Step 2 is the only place this slice reaches into another engineer's code.
`private.approve_role_brain`
(`20260902170007_activate_role_brain_review.sql:438-596`) appends no outbox row
today.

Two ways to auto-draft, and they are not equivalent:

- **(a) Append the outbox row inside `approve_role_brain`.** Durable intent and
  the approval commit together; a crash between them is impossible; it is what
  "persist durable intent before an Inngest handoff" means. Cost: it edits an
  A2-owned function.
- **(b) Have the web action call a second command after approval.** No A2 edit.
  Cost: approval can succeed while the draft request is lost, and the Role sits
  with an approved Brain and no sequence, silently.

**(a) is the decision** (Q4, accepted 2026-09-04), taken in the reduced form:
`approve_role_brain` calls a small `private.request_campaign_copy_draft_for_role(...)`
that **S6 owns**, so the campaign logic stays on this side of the seam and the
A2 edit is a single call rather than a block of logic.

That still needs the A2 owner's agreement before it lands. It is now a
coordination step on the delivery plan — build layer 7 — rather than an open
design question, and layer 7 is deliberately last so nothing else waits on it.

### 4.3 Seams to work already shipped

| Seam                 | Contract                                                                                                                                                                                        |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **The launch gate**  | S8 changes one gate's condition inside `launch_campaign`. The gate key, the `unmet_gates` array, the view model's `launchGates` and the card are untouched.                                     |
| **The mailbox**      | Read-only. S5 reads `first_name`, `last_name`, `title` and the email for the From line, and passes them to `composeSenderClosing`. Nothing writes a mailbox.                                    |
| **The Brains**       | Read-only, by version id. S6 records which version it read; S1 carries that forward; the editor flags a source that has moved on (E6) without forcing anything.                                 |
| **The JD**           | Read-only. S6 reads `effective_text`; S1's link helper reads `source_url` when `source_kind = 'url'` (B11).                                                                                     |
| **The loader**       | Extended, not replaced (M3). New protected read functions are called from the same `loadOutreachSendingData` module on the same `Database` handle.                                              |
| **The summary line** | A second discriminated union, `SequenceSummaryLine`, decided in the view model exactly as `OutreachSummaryLine` is (M4) — so the card and any future surface cannot phrase a state differently. |
| **Relative times**   | Formatted against `generatedAt`, never the client clock (M5), so server and hydrated renders agree.                                                                                             |

### 4.4 Seams to work not yet built

| Seam                                         | What this slice owes it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Publishing / Members**                     | Nothing, except that the `published_members` gate keeps counting `campaign_memberships`. The Members card is a later slice.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **The dispatcher**                           | The eight constraints in requirements §5. Of these, **S7 (version + step on each send) is already satisfied** by `sequence_step_executions`; **S2 (threading) is confirmed achievable** and needs nothing from this slice beyond the subject constraint it already has (§10.1); **S1 (sticky mailbox) needs a column that does not exist** — decided (Q7) as `app.sequence_enrollments.sending_inbox_id`, not null, set at enrolment and never updated. Two conversions belong to that slice and are recorded in §10: absolute day offsets become provider gap delays, and the three tracking/unsubscribe switches must be set explicitly. |
| **Triage**                                   | Nothing. Reply handling reads `messages`, which this slice does not touch.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Per-sender variants**                      | Deliberately left additive: a nullable mailbox column on `campaign_steps` and a relaxed unique key, every existing row becoming the shared body (V1-OUT-37). Nothing in this design forecloses it — which is also why SC14 stays a picker (P2).                                                                                                                                                                                                                                                                                                                                                                                            |
| **`campaign_memberships.personalized_hook`** | Dead on arrival: `{hook}` is cut with personalization, and `personalized_hook` / `personalization_ai_run_id` (baseline `:2009-2010`) will never be written. This slice does not drop them — they belong to the Members slice — but flags them as removable.                                                                                                                                                                                                                                                                                                                                                                                |

---

## 5. The AI subsystem in detail

The pattern to copy is `runRoleBrainGeneration`
(`packages/application/src/role-brain-generation.ts:272-330`) and its worker
(`apps/workflows/src/inngest/generate-role-brain.ts`), with A3's richer error
taxonomy. This section follows that pattern deliberately and then says exactly
where this slice's needs differ.

### 5.1 The shape, end to end

```
request  →  outbox  →  dispatch  →  claim  →  extract  →  parse  →  ground  →  complete
                                       ↓         ↓          ↓         ↓
                                     fail      fail       fail      fail
```

Six protected functions and one adapter, mirroring the Brain slices one for one:

| Stage       | Role Brain                                                    | This slice                                    |
| ----------- | ------------------------------------------------------------- | --------------------------------------------- |
| request     | `private.request_role_brain_generation`                       | `private.request_campaign_copy_draft`         |
| claim       | `private.claim_role_brain_generation`                         | `private.claim_campaign_copy_draft`           |
| extract     | `RoleBrainExtractorPort`                                      | `CampaignCopyDrafterPort`                     |
| parse       | `roleBrainGenerationOutputSchema` (zod, `@provena/contracts`) | `campaignCopyDraftOutputSchema`               |
| ground      | `groundRoleBrainGeneration` (`@provena/domain`)               | `groundCampaignCopyDraft` (`@provena/domain`) |
| complete    | `private.complete_role_brain_generation`                      | `private.complete_campaign_copy_draft`        |
| fail        | `private.fail_role_brain_generation`                          | `private.fail_campaign_copy_draft`            |
| dead-letter | `private.dead_letter_role_brain_generation`                   | `private.dead_letter_campaign_copy_draft`     |

### 5.2 The event

```
provena/campaign-copy.draft.requested.v1
```

Registered in `packages/contracts/src/outbox-events.ts` in
`outboxEventRegistry` with `lane: "bulk"` (it is not interactive; the CPL is
told to come back) and a strict envelope extending
`outboxEventEnvelopeSchema`:

```ts
outboxEventEnvelopeSchema
  .extend({
    candidacyId: z.null(),
    causationId: z.null(),
    companyId: z.uuid(),
    outboxEventId: z.uuid(),
    roleId: z.uuid(),
  })
  .strict();
```

`recordId` is the `app.job_runs.id`, as it is for both Brains.

**Nothing else may travel.** Not the requested day offsets, not the step count,
and above all not the redraft complaint — the contract's rule is that events
"never contain … a message body", step inputs and outputs included because
Inngest persists them, and a complaint about copy quotes copy. All of it is
reloaded in the claim.

Adding the name to the registry is sufficient to route it: `dispatch-outbox-v1`
claims `genericOutboxEventNames`, computed as every registered name minus the A2
and A3 sets (`outbox-events.ts:192-208`). No new dispatcher. The A2 and A3 lanes
cannot claim it — their ports pin their own names.

### 5.3 The workflow

```
draft-campaign-copy-v1
  concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }]
  retries: 5
  onFailure: dead_letter_campaign_copy_draft(recordId)
  triggers: [campaignCopyDraftRequestedEvent]
```

One `step.run("draft-and-persist-campaign-copy")`, exactly as
`generate-role-brain.ts:39-52` does, because the whole attempt is a single
sensitive operation whose intermediate values must not be persisted by Inngest.
A retryable failure throws to trigger the next attempt; a terminal failure
returns having already recorded the error code.

The per-Role concurrency key matters more here than it does for the Brains: a
CPL who presses _Redraft all_ twice must not get two versions, and the
`(job_type, idempotency_key, attempt_number)` unique key on `app.job_runs` plus a
unique index enforcing "one active draft per campaign" is what makes the second
press a no-op rather than a race. That index is total, over a stored generated
column holding the campaign only while the draft is `pending` or `processing`:
the guarantee is identical to a partial index on `campaign_id`, because a
finished draft holds null and nulls never collide, but Prisma reads a partial
unique index as a total one and then infers that every composite foreign key
containing `campaign_id` is one-to-one, which leaves the projection
unbuildable. PRO-92.

### 5.4 The adapter

`packages/integrations/src/campaign-copy/openai-campaign-copy.ts`, built on the
same narrow sender interface as `openai-role-brain.ts:14-22` so tests can inject
a fake without an HTTP layer:

- OpenAI **Responses API with Structured Outputs**, `strict: true`.
- **`store: false`** — required, and checked by the operations runbook.
- **`maxRetries: 0`** — SDK retry disabled; Inngest owns retries.
- **30-second deadline** via both `timeout` and `AbortSignal.timeout`.
- `model` and the JSON schema come from the **stored `ai_prompt_versions` row**,
  never from a constant.
- **No tools.** Unlike A3, this capability needs no web search: every input is
  already in PostgreSQL. Required-web-search is A3-specific, not a general rule.
- Sources are passed as clearly labelled **untrusted quoted data**, the way
  `transcriptInput` wraps transcript lines (`openai-role-brain.ts:71-80`), with
  the prompt saying so — a Company Brain item can contain text scraped from the
  public web, and a JD is operator-pasted.
- Raw chain-of-thought is never requested or stored.

### 5.5 The six failure states

Follow **A3's** code set, not A2's. A2 has no credits code and its copy collapses
credit exhaustion into `rateLimited` ("no available capacity or credits",
`en.json` `Product.Role.overview.brain.generation.errors.rateLimited`). G3 asks
for six _distinct_ states, so a dedicated credits code is required.

| Visible state (G3)     | `error_code`                   | Retryable | Where it is decided                                   |
| ---------------------- | ------------------------------ | --------- | ----------------------------------------------------- |
| Configuration missing  | `configuration_unavailable`    | no        | adapter, when no key or no schema                     |
| Provider out of credit | `provider_credits_exhausted`   | no        | adapter, from the nested error code on a 429          |
| Refusal                | `provider_refused`             | no        | adapter, on a `refusal` content part                  |
| Timeout                | `provider_timeout`             | yes       | adapter, on `APIConnectionTimeoutError` / abort / 408 |
| Invalid output         | `campaign_copy_output_invalid` | no        | application, when the zod parse fails                 |
| Retries exhausted      | `workflow_retries_exhausted`   | —         | the workflow's `onFailure` dead-letter path           |

Plus the codes that exist but are not among the six visible states and map to a
general "could not finish": `provider_authentication_failed`,
`provider_permission_denied`, `provider_rate_limited`, `provider_unavailable`,
`provider_unknown_failure`, and this slice's own grounding failure
`campaign_copy_grounding_invalid` (§5.7).

Each code is an allow-list entry in `fail_campaign_copy_draft`'s input check —
the shape at `20260903230000:1505-1511` — so an unrecognised code raises
`22023` rather than being stored. The travel path is: SQL allow-list →
`campaignCopyDraftErrorCodes` in `@provena/application` → the view model's
discriminated failure → an `en.json` key under
`Product.Outreach.sequence.drafting.errors.*`, following A3's copy shape at
`Product.Company.brain.research.failures.*`, which already distinguishes
`credits` from the rest.

### 5.6 Where this slice's needs differ from the Brains

Three real differences, and one apparent one.

**1. It drafts once per sequence, not per candidate — and that is the whole
point.** A2 runs once per transcript; A3 once per Company. This runs once per
draft request. There is no fan-out, no per-candidate cost, and no per-candidate
grounding problem. The single AI call on a Role that never launches is the
accepted cost of P1.

**2. It must enforce V1-OUT-33's prohibitions on output, not trust the
prompt (E7).** This is the sharpest difference. A2 grounds by requiring every
item to cite a transcript line number, which is a _positive_ proof obligation
the schema can carry. V1-OUT-33 is largely a set of _negative_ obligations —
don't claim knowledge of the recipient, don't state a comp figure, don't invent
a URL, don't name an investor the Company Brain does not carry, don't mention
anti-patterns — and negative obligations cannot be discharged by a citation
field.

So the validator is a real piece of domain logic, not a schema. §5.7 specifies it.

**3. A redraft carries a stored complaint into the next run (V1-OUT-39).**
Neither Brain reads prior feedback. This is the repository's first prompt that
incorporates stored human feedback, and it is deliberately narrow: **the one
complaint attached to this request**, reloaded in the claim, never a history
sweep.

**4. The apparent difference that is not one.** It might look as though drafting
must wait on sourcing. It does not — every input is live at Brain approval
(E5, P1). What it _does_ wait on is the Company Brain: E5 says a Company whose
Brain is still generating blocks drafting _with a wait_, not with a thin draft.
So `request_campaign_copy_draft` refuses with `company_brain_pending` when the
Company Brain has no current version, and the card says so and offers to retry.

### 5.7 The grounding validator

`groundCampaignCopyDraft(output, sources)` in `@provena/domain` — pure, zero
dependency, and the only place V1-OUT-33 is enforced. It receives the parsed
output and the exact source material the claim loaded, and returns either a
validated draft or a list of named violations.

| V1-OUT-33 clause                                          | How it is checked                                                                                                                       | Confidence |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| No invented URL                                           | Every `href` in every step must appear in the allowed set: the JD's `source_url` and the Company's `primary_domain`. Exact, mechanical. | **High**   |
| No compensation figure                                    | The Role Brain's `salary_band` item text and its numerals must not appear; plus a currency/number pattern scan over the body.           | **High**   |
| No anti-pattern mention                                   | The Role Brain's `anti_pattern` item texts must not appear as substrings or near-matches.                                               | **Medium** |
| No claimed knowledge of recipient                         | A phrase list — "I saw", "I noticed", "your work at", "your experience at", "came across your" — matched case-insensitively.            | **Medium** |
| No investor/round/customer/metric the Company Brain lacks | Proper nouns and figures in the body that appear in neither Brain nor the JD are reported.                                              | **Low**    |

The last row is the honest one. **A general "did it invent a fact?" check is not
solvable mechanically**, and pretending otherwise would be worse than not
checking: it would produce false confidence and a stream of false positives on
ordinary English. What is achievable is the first four rows, which are exact or
near-exact, plus a **reviewable** treatment of the fifth.

The design decision, stated plainly: rows 1–4 **fail** the draft with
`campaign_copy_grounding_invalid` and no version is persisted; row 5 does **not**
fail it. Instead the unmatched spans are recorded on the draft row and surfaced
in the editor as _provenance the CPL can check_ — which is what E7's sibling E6
already asks for ("the editor exposes that provenance the way Brain items
already do"), and what the human review gate in V1-OUT-28 exists to catch.

**The line the split actually falls on is danger, not difficulty.**

Rows 1–4 are the failures a human reviewer cannot be relied on to catch. Nobody
hovers every link to check the domain; a salary figure reads as normal copy
unless you happen to know it is confidential; "I saw your work at Mercury" reads
as _good_ outreach to anyone who does not know the sequence never looked at a
profile. These are dangerous precisely because they look fine, so a machine has
to stop them.

Row 5 is the failure a human reviewer catches reliably. A CPL reading three short
emails about a client they have just been briefed on will notice a funding round
that is wrong — that is the same knowledge the client-review conversation exists
to apply. It is embarrassing rather than dangerous, and it is caught downstream
by design rather than by luck.

A hard check on row 5 would also poison the four that work. To flag a fabricated
investor you must flag every proper noun and figure the sources do not contain,
which on ordinary copy means "Series B", "SoMa", "three years", "the team" — and
a CPL who is shown four false alarms learns to dismiss the panel that also
carries the real ones.

**Decision (Q5, accepted 2026-09-04):** rows 1–4 fail the draft; row 5 is
recorded on the draft row and surfaced in the editor as provenance the CPL can
check.

### 5.8 The structured output schema

Stored as `output_schema_json` on the prompt version. Deliberately minimal,
because §2's anatomy is "instruction and documentation, not validation" (E8):

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["steps"],
  "properties": {
    "steps": {
      "type": "array",
      "minItems": 2,
      "maxItems": 3,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["day_offset", "subject", "body_html"],
        "properties": {
          "day_offset": { "type": "integer", "minimum": 0, "maximum": 14 },
          "subject": { "type": ["string", "null"], "maxLength": 200 },
          "body_html": { "type": "string", "minLength": 1, "maxLength": 10000 }
        }
      }
    }
  }
}
```

The model returns HTML in the same constrained subset a CPL types, and it goes
through **the same sanitiser and the same policy a manual save uses** (E3) — so
a model that emits a `<div>` has it stripped, and one that emits an `http://`
link fails the draft rather than being quietly repaired. That reuse is the point:
there is one definition of legal copy, and the agent is not a privileged writer.

### 5.9 Idempotency and retries

- **Request** is idempotent on `(job_type, idempotency_key, attempt_number)` plus
  a unique index admitting one `pending`/`processing` draft per campaign, carried
  by the generated `active_campaign_id` column described in §5.3.
- **Claim** is fenced: it refuses a job that is already terminal or whose claim
  token has moved, returning `already_completed` or `stale` — the outcomes
  `runRoleBrainGeneration` already handles (`role-brain-generation.ts:275-278`).
- **Complete** is replay-safe: a second call for the same job returns `replayed`
  and creates no second version.
- **Retries** are Inngest's five, on retryable codes only. Terminal codes record
  and return without throwing, so no retry is spent on a refusal or invalid
  output.
- **Dead-letter** runs in `onFailure`, marks the draft `dead_lettered`, and is
  the sixth visible state.

---

## 6. Failure and degraded behaviour

Every path, and the state the UI must therefore carry. A state with no screen is
a bug waiting to be discovered by a CPL.

### 6.1 Drafting

| Failure                         | Persisted state                                                                                                  | UI                                                                |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| No `OPENAI_API_KEY`             | `configuration_unavailable`, not retryable                                                                       | SC3 · configuration. Names Provena as the actor; manual path open |
| Provider out of credit          | `provider_credits_exhausted`, not retryable                                                                      | SC3 · credits                                                     |
| Model refuses                   | `provider_refused`, not retryable                                                                                | SC3 · refusal                                                     |
| Provider times out              | `provider_timeout`, retryable                                                                                    | SC2 while retrying, then SC3 · timeout                            |
| Output fails the zod parse      | `campaign_copy_output_invalid`, not retryable                                                                    | SC3 · invalid output. **No version is saved**                     |
| Output fails grounding rows 1–4 | `campaign_copy_grounding_invalid`                                                                                | SC3 · invalid output, naming which rule                           |
| Five attempts exhausted         | `dead_lettered` + `workflow_retries_exhausted`                                                                   | SC3 · retries exhausted, with Retry                               |
| Company Brain still generating  | request refused `company_brain_pending`                                                                          | A wait state, not a thin draft (E5)                               |
| Role Brain not approved         | request refused `role_brain_not_approved`                                                                        | Should be unreachable — the tab is locked                         |
| Outbox row never publishes      | `job_runs` stays `pending`; the dispatcher dead-letters after 8 attempts or 24 hours and raises an operator task | SC3, and an operator alert                                        |

In every one of these the CPL can still write the sequence by hand. That is what
makes SC1 a fallback rather than dead code.

### 6.2 Saving

| Failure                         | Outcome           | UI                                                               |
| ------------------------------- | ----------------- | ---------------------------------------------------------------- |
| Someone else saved first        | `conflict`        | SC12 — names the person, says nothing was overwritten            |
| Unregistered variable           | `invalid_request` | SC10 — names the step and the token, lists the registry          |
| Non-https/mailto link           | `invalid_request` | SC10 — names the step and the URL                                |
| Missing subject on step 1       | `invalid_request` | SC10 — explains that only the first email carries one            |
| Duplicate or non-increasing day | `invalid_request` | SC10 — names both steps and the 14-day ceiling                   |
| Body over 10,000 chars          | `invalid_request` | SC10                                                             |
| Campaign is launched            | `campaign_locked` | SC5 — read-only with _Pause to edit_                             |
| Role archived                   | `role_not_found`  | SC6 — read-only, no actions                                      |
| Content unchanged               | `unchanged`       | Success, tick preserved, no new version, and the card says so    |
| Database unreachable            | —                 | The card renders `unavailable`, as the sending card already does |

### 6.3 Review, pause and resume

| Failure                                     | Outcome           | UI                                                   |
| ------------------------------------------- | ----------------- | ---------------------------------------------------- |
| Ticking a version that is no longer current | `stale`           | Reload and re-read before ticking                    |
| Ticking while launched or paused            | `campaign_live`   | Explains that resume carries the tick                |
| Resume with an unreviewed current version   | `review_required` | The paused card's primary action is the combined one |
| Pause on an already-paused campaign         | `replayed`        | Idempotent; no error surface needed                  |

### 6.4 Preview and sanitisation

| Failure                               | Behaviour                                                                                                                               |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| No mailbox exists yet                 | SC15 — a labelled placeholder sender; copy stays reviewable during warm-up (F2)                                                         |
| Editor is dirty                       | SC16 — the preview is marked as showing unsaved copy (F3)                                                                               |
| Stored body fails to parse            | Impossible by construction (only sanitiser output is stored), but the renderer degrades to plain text rather than throwing, and reports |
| A source Brain or the JD has moved on | A provenance note, never a forced redraft (E6)                                                                                          |

### 6.5 The degraded state that matters most

**Paused and forgotten** (P3). No failure raises it; a CPL does. The mitigations
are architectural rather than cosmetic: the collapsed line reads _Paused to edit
— nothing is sending_ rather than "Paused", and Resume sits with Save and the
re-tick as one action. Nothing stores a pause reason, because the state is
already in the data: `current_version_id` ahead of `launched_version_id` **is** a
campaign somebody is mid-edit on, and a stored reason would have no reader.

---

## 7. How each layer is tested

| Layer                              | What it proves                                                                                                                                                                             | Runs under                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------ |
| **pgTAP**                          | Every protected function's outcomes; every constraint and trigger in both directions; the launch gate's new condition; the enum swap; append-only behaviour under direct `update`/`delete` | `pnpm db:test` (database CI job)     |
| **`@provena/domain` vitest**       | Policy, variable registry, link validation, normalised content, step ordering, the version diff, the grounding validator                                                                   | `pnpm test` (in `pnpm check`)        |
| **`@provena/application` vitest**  | Port-result → typed-error mapping; the draft run's orchestration against a fake drafter                                                                                                    | `pnpm test`                          |
| **`@provena/integrations` vitest** | The sanitiser conformance table; the adapter's error classification against injected fakes; `store: false` and `maxRetries: 0` asserted on the request                                     | `pnpm test`                          |
| **`apps/web` vitest**              | Zod refusals in the actions; the view model's summary-line union; component states                                                                                                         | `pnpm test`                          |
| **Workflow vitest**                | `InngestTestEngine` over `draft-campaign-copy-v1`: success, each retryable and terminal code, and the `onFailure` dead-letter                                                              | `pnpm test`                          |
| **Function registry**              | `apps/workflows/src/app/api/inngest/route.test.ts` grows by one function id and trigger count                                                                                              | `pnpm test`, `pnpm test:integration` |
| **Playwright**                     | The twenty-five screens, at the configured viewports, with the existing axe assertions                                                                                                     | `pnpm test:e2e`                      |

Two structural facts from the gates that constrain how tickets are shaped:

- **`pnpm check:foundation` is split across the two CI jobs.** The database job
  runs everything except `pnpm check` and `pnpm test:e2e`; the CI job runs those.
  Neither runs the literal command. A ticket is "green in CI" only when both jobs
  are.
- **The database job fails on any working-tree change, tracked or untracked.**
  A gate step that writes a file must write outside the repository or write
  something already committed. This bites the sanitiser conformance fixtures if
  they are generated rather than checked in — so they are checked in.

Local and CI drafting tests use **synthetic sources and injected fake provider
responses**, never a paid call, exactly as A2 and A3 do
(`packages/testkit` supplies the fake surface; see
`generate-company-brain.test.ts` for the shape).

---

## 8. How this decomposes

Not the plan — the seams the plan should follow. The organising rule from
`docs/plans/README.md` is that a slice should be _green and reviewable on its
own_, and that layer-only splits are to be avoided.

Three properties make that achievable here:

1. **The launch gate repair is independently valuable and independently
   testable.** It closes a real hole with pgTAP alone and no UI.
2. **The policy and sanitiser are pure and have no database dependency.** They
   can land, with their conformance table, before anything renders.
3. **The AI subsystem is strictly downstream of persistence.** The editor is
   fully usable with _Write it myself_ before the agent exists — which is also
   the fallback the product needs (SC1).

A natural ordering falls out, each layer independently green:

| Order | Coherent outcome                                                                                | Why it can stand alone                                         |
| ----- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 1     | **The gate means something.** S8: the two-step gate, the non-blank subject, no empty version 1. | pgTAP only. Closes a live hole. No UI.                         |
| 2     | **Copy has a definition.** S3 + S4: policy, sanitiser, conformance table.                       | Pure packages. No database, no UI.                             |
| 3     | **A sequence can be written and versioned.** S1: schema, command, loader, editor, history.      | The product works end to end by hand. SC1's second button.     |
| 4     | **A sequence can be reviewed.** S2: review, pause, resume, the re-tick diff.                    | Turns the Launch card's gate green. Completes the manual path. |
| 5     | **A sequence can be previewed.** S5.                                                            | Read-only over 3. Could precede 4.                             |
| 6     | **The agent drafts it.** S6 + S7: event, job, prompt, adapter, worker, redraft feedback.        | Everything it writes goes through 3's command.                 |
| 7     | **It drafts on Brain approval.** P1, and the A2 seam.                                           | One outbox row. Needs the cross-lane agreement of §4.2.        |

Two sequencing constraints the plan must respect:

- **One migration in flight at a time.** `pnpm check:foundation` resets local
  Supabase and the services share fixed ports and Docker state, so migration-
  bearing layers (1, 3, 6, 7) serialise even when their code does not.
- **7 must not precede 6**, or approving a Brain queues work no worker consumes.

---

## 9. Risks, decisions, and non-goals

### 9.1 Risks

| Risk                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Mitigation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Two sanitiser implementations drift**, and the editor shows something the server would strip.                                                                                                                                                                                                                                                                                                                                                                                                | The shared conformance fixture table, run against both in vitest, is a deliverable of S4 rather than a follow-up.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **The grounding validator gives false confidence.** Row 5 of §5.7 cannot be solved mechanically.                                                                                                                                                                                                                                                                                                                                                                                               | Rows 1–4 fail closed; row 5 is surfaced as reviewable provenance and never claimed as a guarantee. The human gate is V1-OUT-28.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **A prompt-injection path through the Company Brain.** Its items are machine-written from public web pages.                                                                                                                                                                                                                                                                                                                                                                                    | Sources are passed as labelled untrusted data, as A2 does with transcripts; output is validated structurally and against the allowed URL set regardless of what the prompt was told.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **The rich-text editor is the largest unknown in the slice.** No editor primitive exists, no `toolbar`, no `form`, and no rich-text library. Building it rather than adopting one is right — the server sanitiser means a bug cannot ship anything unsafe — but that converts a correctness risk into a **schedule** risk, and `contenteditable` is where schedules go to die: paste normalisation, list keyboard behaviour, undo after a link insert, cursor position, Safari against Chrome. | Scope reduced further on 2026-09-04: **five tags, and a two-button toolbar** (insert link, bullet list) over `toggle-group`, plus the two one-click link inserts of B11. No inline formatting means no cursor-position handling, which is most of what makes `contenteditable` painful; treat "paste from Word" as a conformance-table case, not a feature. **And fix the escape hatch before starting:** if the custom editor is still fighting after an agreed timebox, fall back to a plain textarea with a link control and no inline formatting. That is a legitimate V1 — the reference copy is three short emails — and choosing it calmly beforehand is worth far more than choosing it under pressure. |
| **Runaway drafting spend.** No environment-owned cap exists for this capability, unlike the Company Brain's. Traced and **not a risk**: one active draft per campaign is enforced by a unique index, workflow retries are capped at five, and the only unbounded axis is a human clicking redraft — one call per click, self-limiting. Recorded so no cap is added that is not needed.                                                                                                         | No mitigation required. Revisit only if a future caller ever drafts without a human in the loop.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **P1 spends a model call on every approved Role.** Including ones that never launch.                                                                                                                                                                                                                                                                                                                                                                                                           | Accepted in the requirements; it is one call, not one per candidate. Worth measuring once real volume exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Nobody has read a line the agent produces.** The whole of S6 and S7 rests on the first draft being a useful starting point. If it is mush, the CPL rewrites from scratch every time and P1's value is zero. A product risk, not an architectural one; no amount of design retires it.                                                                                                                                                                                                        | **The build order already hedges it, and that should be used deliberately rather than incidentally.** Layer 3 ships a fully usable hand-written product before layer 6 builds the agent, so a few real Roles can be run by hand first and the agent judged against real copy rather than assumed. Treat the layer 3 → 6 boundary as a decision point, not a handover.                                                                                                                                                                                                                                                                                                                                           |
| **Auto-draft races a CPL who starts writing immediately.**                                                                                                                                                                                                                                                                                                                                                                                                                                     | The draft appends a version; the CPL's save appends another. Nothing is lost, but the editor must handle "a version arrived while you were typing" — the same `conflict` path as SC12.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **`campaign_steps` gains constraints while `campaign_memberships` still carries dead personalization columns.**                                                                                                                                                                                                                                                                                                                                                                                | Named in §4.4 as removable by the Members slice; not this slice's to drop.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

### 9.2 Decisions, resolved 2026-09-04

All seven were put to Tharsihan and answered. Nothing below is still open.

| Id  | Question                                                                | Decision                                                                                                                                                                                                                                                             |
| --- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Should `save_campaign_sequence` verify Role Brain approval?             | **Yes.** The command joins to `app.role_brains` and refuses `role_brain_not_approved` when `latest_approved_version_id` is null. The tab lock stays, but it stops being the only guard.                                                                              |
| Q2  | Are `pause_campaign` and `resume_campaign` in scope?                    | **Yes, in scope.** See §3.2 — saving while paused needs no combined command, so the cost is two ordinary protected functions rather than a three-in-one transaction.                                                                                                 |
| Q3  | Should the client-review gate honour `app.roles.client_review_enabled`? | **No — the question was wrong.** That toggle is V1-CLI-11's candidate-submission switch (`docs/PRD.md:251`), not a copy-approval switch. It is not dead and it is not this slice's. See §1.3.                                                                        |
| Q4  | Append the draft request inside `private.approve_role_brain`?           | **Yes.** Durable intent lands in the approval transaction. The edit is reduced to one call into `private.request_campaign_copy_draft_for_role(...)`, which S6 owns. Still needs the A2 owner's agreement to land — a coordination step, not an open design question. |
| Q5  | Is the four-hard / one-surfaced grounding split acceptable?             | **Yes.** See §5.7 — the split falls on danger rather than difficulty, and a hard check on the fifth clause would poison the four that work.                                                                                                                          |
| Q6  | Does `template_variables_json` earn its place?                          | **Keep it.** The save command writes each step's variable manifest; the send path will resolve against it.                                                                                                                                                           |
| Q7  | Where does the sticky-sender column live?                               | **`app.sequence_enrollments.sending_inbox_id`.** Reasoning and the one caveat below.                                                                                                                                                                                 |

#### Q7 in full — why the enrolment, not the membership

V1-OUT-34 says a member is assigned a mailbox **"when they enter the sequence"**,
and entering the sequence is what an enrolment row _is_. Three things follow:

- **A membership can exist with no sender and that is correct.** `pending_enrichment`,
  `linkedin_only` and `blocked` members never receive an email. Hanging a required
  sender on `app.campaign_memberships` would force a value for people who will
  never use one, or make the column nullable and lose the guarantee.
- **The neighbouring columns are already there.** `sequence_enrollments` carries
  `provider_connection_id`, `provider_mapping_id`, `contact_method_id` and
  `campaign_version_id` — the whole "how this person is actually being reached"
  record. `sending_inbox_id` belongs in that set.
- **The stop rule is an enrolment property.** "If a member's mailbox is retired
  mid-sequence they stop and fall to manual handling rather than switching
  sender" is a statement about an in-flight enrolment, not about publication.

Shape: `sending_inbox_id uuid not null`, on the enrolment, set at enrolment and
never updated.

**The caveat the sending slice should not discover late.** Binding the sender to
the same Role by composite foreign key is not free today.
`app.sending_inboxes` reaches its Role only through `sending_domains.role_id`,
and carries no Role-scoped key of its own — its composite keys are
`(id, company_id)` and `(id, company_id, provider_connection_id)`
(baseline `:1884`, `:3056`). Company-scoping is available immediately and is
worth taking; Role-scoping needs either a denormalised `role_id` on
`sending_inboxes` — safe, because `sending_domains_one_per_role_key`
(`20260902004107:94`) makes the mapping single-valued — or a constraint trigger.
Not this slice's call, but the choice exists and is cheap while
`sequence_enrollments` is still empty.

### 9.3 Non-goals

Explicitly out of scope, and none of them foreclosed:

- **Sending anything.** No provider is contacted by any path in this slice
  except the drafting model. Threading, scheduling, the per-mailbox cap, sender
  assignment and enrolment are the dispatcher's.
- **Per-candidate personalization.** Retired with V1-OUT-29. `{hook}` and
  `{current_company}` are cut.
- **Per-sender copy variants.** One body, company voice (V1-OUT-37, D8). The
  additive migration path is recorded and the picker stays forward-compatible.
- **A learning loop over accumulated feedback.** S7 stores complaints and reads
  back exactly one — the complaint attached to this request. Mining the history
  is a later capability.
- **A sequence library, template gallery, or copy-from-another-Role.**
- **Link and open tracking, and any appended unsubscribe footer.** Off by
  decision (V1-OUT-30, D5), not by omission.
- **A client-facing approval screen.** The tick records a conversation; there is
  no external surface in V1 (V1-OUT-28, D7).
- **Multiple campaigns per Role.** One campaign, one Role (V1-OUT-7).
- **Dropping `campaign_memberships.personalized_hook`.** Dead, but the Members
  slice's to remove.

---

## 10. Provider contract: verified, and what remains unknown

Instantly's V2 API does expose campaign create/list/get/update/activate/pause,
with a schema carrying sequences, steps and variants. It is a reasonable question
whether this slice should store its copy there rather than in PostgreSQL. It
should not, and the reasons are worth recording so the question is asked once.

**PostgreSQL holds the copy; the campaign API is a serialisation target at
launch.** Four things force it:

- `docs/INTEGRATION_API_READINESS.md:157` already warns against the closest
  version of this — the client-review gate is _"a local gate, named here so
  nobody implements it as an Instantly campaign flag and puts the gate outside
  our own database."_
- V1-OUT-28 attests to an **exact immutable version**. A provider campaign object
  is mutable current state; edit it and the thing that was approved no longer
  exists to point at.
- V1-OUT-36 wants every version listed, attributed and restorable. The campaign
  API carries no history, so restoring would mean re-uploading copy Provena would
  have had to keep anyway.
- Copy is written and client-reviewed **during warm-up**, before a provider
  campaign should exist, and must work with no `INSTANTLY_API_KEY` configured at
  all. Storing it provider-side would leave a draft campaign at Instantly for
  every Role that never launches, and would make the editor unavailable without a
  key.

This is also the standing repository rule rather than a local judgement:
_"PostgreSQL is the canonical operational state. External providers are adapters,
not alternate sources of truth"_ (root `AGENTS.md`).

What the campaign API's existence **does** change is §10.4. Pushing steps into a
provider campaign object is exactly the provider-owned model in which in-flight
edit behaviour is unverified, and it is the likely design — which makes that
question more pressing, not less.

### 10.1 Threading — resolved, and it confirms the schema

Requirements §5 S2 left this open: steps 2 and 3 thread on step 1, _"needs a
provider that threads; if Instantly cannot, that is a constraint to surface, not
to fake with 'Re:'."_

**Instantly can, and the mechanism is exactly the one this slice already
designed.** Its help centre is explicit: _"leave the subject line of your
follow-up steps empty to automatically use the same subject line as the previous
step"_, and _"if the subject line is different than the previous step, the email
sequence will break the thread"_
([email threading](https://help.instantly.ai/en/articles/7914807-email-threading)).

That maps one-to-one onto V1-OUT-32 and onto S1's row-level constraint: a step 2
or 3 **cannot** carry a subject in Provena's schema, so the send path serialises
an empty subject and the thread cannot be broken by construction. The rule was
adopted for editorial reasons — nobody should type "Re:" — and turns out to be the
provider contract as well. No change is needed; the constraint is now load-bearing
for two reasons rather than one.

### 10.2 Tracking and unsubscribe — controllable, with one question

The V2 create-campaign body carries all three switches V1-OUT-30 depends on:

| Field                       | Type              | V1-OUT-30 requires |
| --------------------------- | ----------------- | ------------------ |
| `link_tracking`             | `boolean \| null` | `false`            |
| `open_tracking`             | `boolean`         | `false`            |
| `insert_unsubscribe_header` | `boolean \| null` | see below          |

All three default to null or unspecified, so all three must be **set
explicitly** — already the recorded house rule for this provider
(`docs/INTEGRATION_API_READINESS.md:1280`: _"Set critical controls explicitly;
never depend on provider defaults"_).

**The open question is the third.** V1-OUT-30 forbids an appended _unsubscribe
footer_ — visible text under a four-line personal note that announces the machine.
`insert_unsubscribe_header` is not that: a `List-Unsubscribe` header is invisible
to the reader and is a deliverability _positive_ with Gmail and Outlook, which
increasingly penalise bulk senders that omit it. Turning it off satisfies the
letter of the requirement while plausibly harming the thing the requirement exists
to protect.

Recommendation: `link_tracking: false`, `open_tracking: false`,
`insert_unsubscribe_header: true` — recording that the decision distinguishes a
visible footer from an invisible header. This is the dispatcher slice's call, not
this one's, but the distinction should not be rediscovered there.

### 10.3 Step delays are gaps, not offsets

Instantly's step model is `delay` — _"delay value before sending NEXT email"_ —
with a `delay_unit` of days. Provena stores **absolute offsets from enrolment**
(day 0, 3, 7) because V1-OUT-8 requires it: absolute offsets are what make
"strictly increasing" and "the last is at most 14" expressible, and what stop a
reordered list from disagreeing with its schedule.

The two models convert trivially — offsets `[0, 3, 7]` become gaps `[3, 4, …]` —
but the conversion is a real seam, and an off-by-one there sends the breakup on
day 10 instead of day 7 with nothing visibly wrong. **The conversion belongs in
one named function on the send path with its own test table**, not inline at the
call site.

### 10.4 The unverified behaviour V1-OUT-12 rests on

V1-OUT-12 promises that **"members mid-sequence receive their remaining steps
from the new version once the campaign resumes"**, and `screens.md` prints that
promise on the paused card in almost those words. This slice's editor, its
pause/resume flow and its amber alert are all designed around it.

**Whether it is deliverable depends on a sending model nobody has chosen yet.**

| Model                                                                                                           | Does V1-OUT-12 hold?                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Provider-owned sequence** — push steps into an Instantly campaign, add leads, let Instantly schedule and send | **Unknown.** Updating a running campaign's steps is documented; whether an in-flight lead's _remaining_ steps pick up the new copy is not. Instantly's behaviour, not ours. |
| **Provena-owned scheduling** — Provena decides who gets which step when, provider sends individual messages     | **Holds by construction.** Each send resolves the launched version at the moment it is scheduled, which is exactly what the requirement says.                               |

Two consequences worth stating now rather than discovering at the amber card:

- **This is a product promise, not an implementation detail.** If the provider
  model wins and Instantly does not re-read edited copy for in-flight leads, the
  alert text is false and the requirement needs amending — most likely to
  "members already in the sequence finish on the copy they started with".
  That is a defensible rule; it is just a different one.
- **Nothing in this slice forecloses either model.** Absolute day offsets, the
  subject constraint and the immutable version history all serialise to either.
  The choice belongs to the dispatcher slice, and the evidence it needs is
  `docs/INTEGRATION_API_READINESS.md`'s Day 4 item — _"exercise existing-thread
  reply/intro sending"_ — extended to cover editing a campaign under load.

#### What actually depends on the answer — and why it does not block

Traced through all eight systems: **nothing in this slice changes between the two
branches.** Both need the identical stored model — two or three steps, absolute
day offsets, immutable versions, subject on the first only — which either
converts to provider gap delays or is used directly by Provena-owned scheduling.
Same tables, same commands, same constraints, same tests.

The exposure is **one string of UI copy**: the paused card's alert. So the slice
does not wait on §10.4; it stops making the claim.

| Version                                                                                                   | True under (a)? | True under (b)? |
| --------------------------------------------------------------------------------------------------------- | --------------- | --------------- |
| _"Members mid-sequence get their remaining steps from the new version once you resume."_                  | unknown         | yes             |
| _"Nothing is sending while paused. Candidates who enter the sequence after you resume get this version."_ | **yes**         | **yes**         |

The second says less and is true either way, so it is what ships. When the
sending slice settles the model, whichever half of the in-flight sentence turns
out to be true can be added — an `en.json` change, with no schema or command
behind it.

**Why not simply resolve it now.** Observing what happens to in-flight leads when
a running campaign is edited requires in-flight leads, which requires sending real
mail from a warmed mailbox to real people. It is the most expensive test in the
programme, it needs a live provider account, and branch (a) versus (b) is the
dispatcher slice's architecture to choose. Answering it here would pre-commit
their design to settle one sentence of ours.

Recorded here because the editor is being built alongside the promise, and the
person building the dispatcher will not be looking at `screens.md`.

### 10.5 What is still unknown

One thing, and it is internal rather than provider-side.

**Whether the browser-side and server-side sanitisers can be made to agree.** They
run on different engines — parse5 on the server, the DOM in the editor. The plan
binds them with one shared fixture table executed against both, so a divergence
fails the build. What would settle it: running that table against both before S4's
ticket fixes an estimate. If they cannot be reconciled, the fallback is a debounced
server round-trip for preview — slower, but one implementation.

### 10.6 What was checked, and how

Public documentation only. **No Instantly API call was made, no key was used, and
no campaign was created.** Sources:
[campaign create](https://developer.instantly.ai/api-reference/campaign/create-campaign),
[email threading](https://help.instantly.ai/en/articles/7914807-email-threading),
and the repository's own recorded observations at
`docs/INTEGRATION_API_READINESS.md:1274-1305`.

---

## 11. Divergence register

Where this architecture departs from [`requirements.md`](./requirements.md) and
[`screens.md`](./screens.md), and why. The requirements remain authority on
intended behaviour; these are the seven places the architecture knowingly says
something different, each traceable to a decision or a verified fact rather than
to drift.

| #   | Companion document                                                                                                                                                            | Architecture                                                                                                  | Kind                                              |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| 1   | B7 (`requirements.md:529`), V1-OUT-30 (`:299`) and D1 (`:722`) originally allowed `strong`/`b` and `em`/`i`; all three now carry a dated amendment note                       | Five tags only: `p`, `br`, `a`, `ul`, `li`. No bold, no italic. §3.3                                          | **Amendment** — decided 2026-09-04                |
| 2   | `screens.md:179` — the paused card alert originally promised _"members mid-sequence get their remaining steps from the new version"_; now amended in place with its reasoning | Ships a line true under either sending model; the in-flight claim is withheld until §10.4 is answered         | **Amendment** — otherwise ships a false statement |
| 3   | V1-OUT-35 (`:399`) — _"One column now; unreconstructable later"_                                                                                                              | Already satisfied. `app.sequence_step_executions` carries `campaign_version_id` and `campaign_step_id`. §1.3  | **Correction** — no work owed                     |
| 4   | S2 (`:612`) — _"if Instantly cannot [thread], that is a constraint to surface"_                                                                                               | Verified that it can, via empty follow-up subjects, which is what the schema already enforces. §10.1          | **Resolved**                                      |
| 5   | A2 (`:506`) — _"Already true upstream — the Outreach tab is locked until approval"_                                                                                           | The save command re-checks Brain approval rather than relying on the UI lock. Q1                              | **Hardened**                                      |
| 6   | §7's ownership list omits pause and resume                                                                                                                                    | Owned here — SC5, G4, A4 and the whole paused-card screen require them. Q2, §3.2                              | **Scope addition**                                |
| 7   | E7 — the V1-OUT-33 prohibitions are _"checked on the way out"_                                                                                                                | Four are enforced as hard failures; the fabricated-fact clause is surfaced as reviewable provenance. Q5, §5.7 | **Partial**                                       |

Items 1 and 2 are annotated in the companion documents themselves, because an
implementer reading B7 would otherwise allow bold, and one reading `screens.md`
would ship a promise Provena cannot currently keep. The remaining five are
recorded here only; they cost nothing if read in the original.

**All seven have now folded upward.** The slice shipped on 2026-09-05, and
`docs/PRD.md` carries each one where it belongs: items 1, 3, 4 and 7 in §3.4's
amended requirements, item 2 in §3.9's V1-SCR-10, item 5 in V1-OUT-28's
amendment, and item 6 in V1-OUT-12's. This register stays as the record of why
each differs, not as work outstanding.
