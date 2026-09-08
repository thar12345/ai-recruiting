# Campaign sequences implementation plan

> **2026-09-08 delivery amendment:** Alignment 3.3 reserves M9.C2 /
> `20260908022000` for the pending Campaign/Sequences concurrency, provenance and
> draft-recovery forward correction. It follows M9.C1 and precedes M9.C3, extends
> existing Campaign suites, and raises MAX plus runtime/WEB/WORKER floors to its
> own revision. It is not a new product phase or M14–M17, and this allocation
> does not claim the correction is merged, deployed or live. The branch must rebase onto
> the exact merged M9.C1 head and pass zero-to-head replay plus previous-main
> upgrade validation before merge.

| Field                    | Value                                                                             |
| ------------------------ | --------------------------------------------------------------------------------- |
| Status                   | `Done` for CS0–CS7; the separate M9.C2 correctness correction is pending          |
| Owner                    | Tharsihan (Engineer B)                                                            |
| Tracking                 | Linear project **Campaign/Sequences**, team `Provena`                             |
| Target                   | V1 — PRD §3.4 "Campaigns", as rewritten in [`requirements.md`](./requirements.md) |
| Target branch            | `main`                                                                            |
| Verified repository base | Alignment 3.3 reviewed against `6e52836cfcc022682defa77499e7ca8f5c11b57b`         |
| Last verified            | `2026-09-08` for the correction delivery position                                 |
| Review cadence           | At every phase gate, and after any A2/A3 or sending-slice change to a shared seam |

The architecture is [`architecture.md`](./architecture.md); it is the authority
for every design decision below and is not restated here. Behaviour is
[`requirements.md`](./requirements.md); screens are
[`screens.md`](./screens.md). Where this plan and those documents disagree,
`architecture.md` §11 records why.

**Slice IDs are `CS0`–`CS7`.** They are deliberately not `P1`–`P7`, because
`requirements.md` §6 already uses `P1`/`P2`/`P3` for its thirty-roles proposals —
and there `P1` means auto-draft on Brain approval, which is `CS7` here.

---

## Outcome

A CPL opens the Outreach tab on a Role whose Brain has just been approved and
finds a three-step email sequence already drafted from the Role Brain, the
Company Brain and the job description. They edit it, preview each step as each
of the Role's senders, walk the hiring manager through it, and tick Client
reviewed. That tick turns the Launch card's existing gate row green. Every
version is kept, attributed and restorable; nothing sends, and no provider is
contacted except the drafting model.

### Success measures

- The `sequence_version` launch gate continues to refuse a campaign with no
  sendable steps through `private.campaign_sequence_is_sendable`.
- A CPL can write, revise, preview and client-review a sequence entirely by
  hand, with the AI switched off or unconfigured.
- Requesting a draft produces a version or one of six named, visible failure
  states; it never produces a silently repaired one.
- Approving a Role Brain queues exactly one drafting request in the same
  transaction.

---

## Current evidence

Verified against `6e52836cfcc022682defa77499e7ca8f5c11b57b`; the original
survey remains in `architecture.md` §1 as historical design input.

- CS0–CS7 are merged. `private.save_campaign_sequence` appends immutable
  versions and steps; protected loaders expose the current sequence and version
  history; restore reuses the same save path and appends rather than rewinds.
- Client review points to an exact version. Pause and resume are persisted, and
  save/restore clear launch readiness by advancing the current-version pointer.
- `private.campaign_sequence_is_sendable` validates the stored step set and is
  consumed by the launch command and Outreach summary. The earlier empty-version
  launch hole is closed and must remain closed through M9.C2.
- The manual editor, sanitiser/document model, conformance tests, per-mailbox
  preview and `composeSenderClosing` integration are implemented. No send path
  consumes the sequence yet.
- Manual draft/redraft, feedback persistence, the registered IDs-only outbox
  event, worker, controlled failure states and auto-draft on Role Brain approval
  are implemented. Only the configured drafting-model adapter can contact a
  provider; nothing sends email.
- M9.C2 remains unmerged. It is the reviewed forward correction for the audited
  concurrency, provenance, draft-lease/recovery and lifecycle defects in these
  existing contracts.

### Remaining gaps

- M9.C2 must land in its allocated serial position and pass clean replay plus
  previous-main upgrade validation before any later correction is admitted.
- Provider copy behavior for eventual Sending remains owned by the Sending
  release contract. It does not change the current fact that Campaign/Sequences
  persists and previews copy but does not send it.

---

## Scope

### In scope

Sequence persistence and versioning; the client-review attestation with pause
and resume; the copy policy and its server-side sanitiser; the preview renderer;
the copy-drafting agent with its event, job, prompt version, adapter and worker;
redraft-feedback capture; and the launch-gate repair.

### Non-goals

Carried from `architecture.md` §9.3 and not restated: sending anything,
per-candidate personalisation, per-sender copy variants, a learning loop over
accumulated feedback, a template gallery, link/open tracking, an unsubscribe
footer, a client-facing approval screen, and more than one campaign per Role.

### Constraints

- **Commits and PR bodies carry no AI attribution.** `.github/COMMIT_MESSAGE_TEMPLATE.md:27`
  forbids it and no commit in the repository's history carries any; decided
  2026-09-04. No `Co-Authored-By` trailer, no session link, no generated-with
  footer, in any commit or pull request from this plan.
- **Only `Verify` is a required status check.** The live `protect-main` ruleset
  requires a pull request with zero approvals, blocks direct pushes and
  force-pushes for everyone including admins, requires review threads resolved,
  and sets `strict_required_status_checks_policy` — so a stacked branch must be
  up to date with `main` before it can merge. `Database foundation` is **not**
  required: GitHub will allow a merge that breaks it. Every migration-bearing
  slice therefore treats it as a self-imposed hard gate. Auto-merge is disabled,
  so each merge is an explicit act taken when both jobs are green.
- One migration in flight at a time across the repository.
- `pnpm check:foundation` resets local Supabase data; local services bind fixed
  ports and share Docker state with other sessions.
- No live provider call, no hosted database access, no deployment.

---

## Sources and decisions

| Source                                      | Role                                                           |
| ------------------------------------------- | -------------------------------------------------------------- |
| `architecture.md`                           | Authority for design; §9.2 carries all seven settled decisions |
| `requirements.md`, `screens.md`             | Behaviour and the 25 UI states                                 |
| `architecture.md` §11                       | Every place this work knowingly departs from those two         |
| `docs/DATABASE_ARCHITECTURE.md`             | Protected-function and migration contract                      |
| `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` | Event registry, dispatcher exclusivity, `step.*` rules         |
| ADR 0001, ADR 0005                          | Migrations are the sole DDL authority; outbox-then-dispatch    |

All seven design questions were settled on 2026-09-04 and are recorded in
`architecture.md` §9.2. None is reopened by this plan.

---

## Architecture and contract impact

| Contract                                      | Change                                                                                    |
| --------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `supabase/migrations`                         | Five new migrations — CS1, CS3, CS4, CS6, CS7                                             |
| Migration **timestamps** across a rebase      | `CS1, CS3a, CS4, CS6a, CS6b, CS7`                                                         | A migration rebased behind one that landed first may need renaming. When A3's was renamed `20260902210000` → `20260903230000` it cost an entire reconciliation commit, because the version string also lives in `schema-compatibility.ts`, the `01`/`02` pgTAP literals and the suite filename. | Cut each migration branch **after** its predecessor has merged, never before. If a rename is unavoidable, make it one atomic commit touching every place the version string appears | Tharsihan |
| `app.campaign_versions`, `app.campaign_steps` | New columns and constraints; `is_breakup` dropped; `subject_template` becomes conditional |
| `app.campaign_copy_drafts`                    | New table (CS6)                                                                           |
| `app.feedback_events`                         | New `copy_redraft` kind via the swap-type pattern; two nullable pointers (CS6)            |
| `private.launch_campaign`                     | One gate condition tightened (CS1)                                                        |
| `private.setup_role_sending`                  | Stops creating the empty version 1 (CS1)                                                  |
| `private.approve_role_brain`                  | One call added, inside the approval transaction (CS7) — **cross-lane, A2-owned**          |
| `packages/contracts` outbox registry          | One new event name (CS6)                                                                  |
| `packages/integrations` `exports`             | One new subpath, plus its `apps/web` eslint carve-out (CS2)                               |
| `apps/workflows` function registry            | One new function, asserted in the route test (CS6)                                        |
| `apps/web/messages/en.json`                   | The stale fixture-era `Product.Outreach.cards.sequence` namespace is replaced wholesale   |

### Invariants

Restated from `architecture.md` §3.1 and §3.2 because every slice must preserve
them:

- Versions are append-only and never deleted; a save creates at most one.
- A version has two or three steps; step 1 is day 0; offsets strictly increase;
  the last is at most day 14; `position` is derived from the day offset.
- Exactly the first step carries a subject.
- Client review is a pointer at an exact version, never a boolean.
- While `launched` or `paused`, the reviewed version equals the launched version.
- Nothing in CS0–CS7 contacts a provider except the drafting model in CS6.

### Failure and degraded behaviour

Every path and its screen is enumerated in `architecture.md` §6 and is a per-slice
acceptance criterion rather than a separate slice.

---

## Delivery graph

The CS0–CS7 graph and ticket bodies below are historical delivery records. Base
SHAs, unchecked acceptance boxes and fixture-removal instructions preserve what
each slice was reviewed against; current completion and remaining work are the
status and evidence sections above.

```text
CS0 ──┬──► CS1 ──► CS3a ──► CS3b ──┬──► CS3c
      └──► CS2 ─────────┘           ├──► CS4 ──► CS6a ──► CS6b ──► CS7
                                    └──► CS5
```

Migration-bearing slices (CS1, CS3, CS4, CS6, CS7) are serial by necessity.
CS2 and CS5 carry no migration and are the only two that may run beside one.

| ID   | Ticket | Outcome                                                 | Branch                                 | Base   | Depends on | Migration |
| ---- | ------ | ------------------------------------------------------- | -------------------------------------- | ------ | ---------- | --------- |
| CS0  | PRO-40 | Architecture, plan and amended companion docs on `main` | `docs/campaign-sequences-requirements` | `main` | `N/A`      | —         |
| CS1  | PRO-41 | The launch gate refuses a sequence with no steps        | `fix/launch-gate-requires-sequence`    | `main` | `CS0`      | **#1**    |
| CS2  | PRO-42 | Copy has one definition and a server-side sanitiser     | `feat/campaign-copy-policy`            | `main` | `CS0`      | —         |
| CS3a | PRO-43 | Sequence persistence, the loader, the live card         | `feat/campaign-sequence-persistence`   | `CS1`  | `CS1, CS2` | **#2**    |
| CS3b | PRO-44 | The editor: write, save, reload                         | `feat/campaign-sequence-editor`        | `CS3a` | `CS3a`     | —         |
| CS3c | PRO-47 | Version history: read and restore any version           | `feat/campaign-sequence-history`       | `CS3b` | `CS3b`     | —         |
| CS4  | PRO-45 | Client review, pause to edit, resume                    | `feat/campaign-client-review`          | `CS3b` | `CS3`      | **#3**    |
| CS5  | PRO-46 | The preview, per sender                                 | `feat/campaign-sequence-preview`       | `CS3b` | `CS3`      | —         |
| CS6a | PRO-48 | The drafting agent, six visible failure states          | `feat/campaign-copy-agent`             | `CS4`  | `CS3, CS4` | **#4**    |
| CS6b | PRO-49 | A redraft carries the reason it was asked for           | `feat/campaign-redraft-feedback`       | `CS6a` | `CS6a`     | **#4b**   |
| CS7  | PRO-50 | Approving a Role Brain queues one drafting request      | `feat/auto-draft-on-brain-approval`    | `CS6b` | `CS6`      | **#5**    |

Record each slice's exact base SHA when its branch is cut. Linear project:
<https://linear.app/provena-os/project/campaignsequences-077511c6a284>

### Stack rules

- A stacked pull request targets its immediate predecessor, not `main`.
- Record each slice's exact base SHA when its branch is cut; the plan-level base
  dates current-state claims only.
- CS1 and CS2 both cut from `main` after CS0 merges. CS2 touches no migration and
  no database, so it may proceed while CS1 holds the migration lock.
- CS5 cuts from CS3 and may proceed while CS4 holds the migration lock.
- Each slice carries its own tests and documentation.
- Do not split an invariant across schema, command and UI pull requests: a slice
  that adds a constraint also adds the command that respects it and the screen
  that reports its refusal.

---

## Concurrency and conflict map

| Path or resource                                | Writers/users             | Conflict or side effect                                                                                                                                                                        | Coordination rule                                                                         | Owner     |
| ----------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | --------- |
| `supabase/migrations`                           | `CS1, CS3, CS4, CS6, CS7` | Revision head, the suite 01 literal, the hosted-provisioning inventory                                                                                                                         | One migration in flight; rebase and re-run the database gate before the next cut          | Tharsihan |
| `packages/database/src/schema-compatibility.ts` | `CS1, CS3, CS4, CS6, CS7` | `MAX_SCHEMA_REVISION` must equal the newest migration                                                                                                                                          | Re-derive after every rebase; `pnpm lint:schema-compatibility` catches a stale head       | Tharsihan |
| `supabase/tests/NN_*.test.sql` numbering        | `CS1, CS3, CS4, CS6, CS7` | **Suite numbers collide on concurrent branches** — `21`, `22` and `23` each already hold two files because an A3 branch and a sending branch claimed the same number. Current highest is `28`. | Claim `29`–`33` in slice order and re-check at rebase; renumber before merge, never after | Tharsihan |
| `supabase/tests/03_v1_product_schema_baseline`  | `CS3, CS6`                | Exact table catalogue, trigger-guard lists and their counts                                                                                                                                    | Only CS3 and CS6 add objects; each updates the literal and its count in the same commit   | Tharsihan |
| `packages/contracts/src/outbox-events.ts`       | `CS6`                     | Shared registry; the generic dispatcher's list is derived from it                                                                                                                              | CS6 owns it for this plan                                                                 | Tharsihan |
| `apps/workflows` function registry              | `CS6`                     | Function count asserted in the route test and the runtime verifier                                                                                                                             | CS6 updates the route test and `verify-workflow-runtime.ts` in one commit                 | Tharsihan |
| `apps/web/messages/en.json`                     | `CS3, CS4, CS5, CS6`      | One file, four slices; the stale sequence namespace is replaced in CS3                                                                                                                         | CS3 establishes the namespace; later slices only add keys beneath it                      | Tharsihan |
| `apps/web/.../outreach-screen.tsx`              | `CS3, CS4, CS5`           | The fixture-backed screen the live card is composed into                                                                                                                                       | CS3 carves the Sequence card out; CS4 and CS5 extend the extracted component only         | Tharsihan |
| `private.approve_role_brain`                    | `CS7`                     | A2-owned function                                                                                                                                                                              | Agreed with Shivam 2026-09-04; CS7 makes the smallest possible edit                       | Both      |
| Local Supabase, ports 3000/3001/8288/54322      | all                       | `check:foundation` resets data; e2e fixtures leave owned rows                                                                                                                                  | Serialize; never run two database gates concurrently in one checkout                      | Tharsihan |

### Handoff contract

- A slice reports: its merged SHA, which gates ran and their result, the
  migration revision head it left behind, and any assumption it recorded.
- CS2 hands CS3 a sanitiser whose conformance table passes against both
  implementations, or the recorded decision to fall back to a server round-trip.
- CS3 hands CS4, CS5 and CS6 the stored shape, the view model and the extracted
  card component.
- CS6 hands CS7 a working drafting request command to call.
- Local Supabase is left running but reset. No branch leaves a dev server, a
  claimed outbox row, or an untracked file behind — the database CI job fails on
  any working-tree change, tracked or not.

---

## Slice details

Sizing note from the three most recent comparable slices: a pure new-command
vertical slice is **~2,800 lines across ~28 files**, of which the migration plus
its pgTAP is ~40% and tests across all layers are ~55–60%. A slice below may land
as more than one stacked PR where that size demands it; the sending plan's S5
landed as five.

**Every slice's landing order inside its PR** follows the order the compiler and
tests require, verified against `20260904040000`:

1. migration SQL → 2. new pgTAP suite + the `01`/`02`/`03` literal bumps →
2. `schema-compatibility.ts` + `provision-hosted-database.test.ts` (+ Prisma if
   DDL) → 4. `packages/domain` helpers → 5. `packages/application` port → use case →
   barrel → test → 6. `packages/database` repository → `client.ts` → tests →
3. both `api/ready/route.test.ts` fakes (unblocks typecheck) → 8. action-state →
   action → view model → 9. `en.json` → components → 10. component and action tests
   → 11. e2e fixture → spec → 12. docs.

---

### CS0 — The architecture, plan and amended companion documents are on `main`

**Outcome:** `architecture.md` and `plan.md` exist on `main`, and
`requirements.md` and `screens.md` carry their dated amendment notes, so every
later slice cites a merged document rather than a branch.

**Base branch/PR:** `main` · **Base SHA:** `56e17178c42f418e8e89ae779911d58b36ce5bfb` · **Depends on:** `N/A`

**Owned paths:** `docs/plans/campaign-sequences/*`

**Behaviour and boundaries:** Documentation only. No code, no migration.

**Acceptance criteria:**

- [ ] `architecture.md`, `plan.md` present; `requirements.md` B7/V1-OUT-30/D1 and `screens.md`'s paused alert carry dated amendment notes.
- [ ] `architecture.md` §11's divergence register matches the amended text.

**Validation:** `npx prettier --check docs/plans/campaign-sequences/`, `git diff --check`, and every cited path and line number re-resolved.

**Risk / rollout / rollback:** None. Revert is a single commit.

**Handoff:** Later slices cite `docs/plans/campaign-sequences/architecture.md` §N on `main`.

**Loop-in:** None.

---

### CS1 — The launch gate refuses a sequence with no steps

**Outcome:** `private.launch_campaign` stops accepting a campaign whose current
version has no steps, and `private.setup_role_sending` stops creating the empty
version 1 that made the hole reachable. The Launch card is untouched.

**Base branch/PR:** `main` (after CS0) · **Depends on:** `CS0` · **Migration #1**

**Owned paths:**

- `supabase/migrations/<ts>_launch_gate_requires_sequence.sql` — replaces both functions
- `supabase/tests/29_launch_gate_requires_sequence.test.sql` — new suite
- `supabase/tests/01_…`, `02_…` literal bumps; `03_…` only if a constraint changes
- `packages/database/src/schema-compatibility.ts`, `scripts/database/provision-hosted-database.test.ts`

**Behaviour and boundaries:**

- The `sequence_version` gate requires a current version with **at least two
  steps, each with a non-blank body, and a non-blank subject on the first**.
  Expressed as one `not exists` so the gate stays a single array append.
- `setup_role_sending` still creates the campaign row when none exists, with
  `current_version_id` left null.
- Existing empty version-1 rows are **not deleted** — `campaign_versions` is
  immutable. They now fail the gate, and CS3 appends over them.
- No DDL on tables, so no Prisma change and no immutability-trigger surgery.

**Acceptance criteria:**

- [ ] A campaign whose current version has 0 or 1 steps returns `blocked` with `sequence_version` among `unmet_gates`.
- [ ] A campaign with two valid steps does not raise that gate.
- [ ] A step with a blank body, or a first step with a blank subject, still raises it.
- [ ] `setup_role_sending` creates a campaign with `current_version_id` null and inserts no `campaign_versions` row; its replay outcome is unchanged.
- [ ] Every pre-existing `launch_campaign` outcome and gate is unchanged — regression-asserted, not assumed.

**Validation:** `pnpm db:reset && pnpm db:test`, `pnpm db:drift`, `pnpm lint:schema-compatibility`, `pnpm check`, `pnpm check:foundation`.

**Documentation:** `docs/DATABASE_ARCHITECTURE.md:627`'s stale 2–4-step claim corrected to 2–3 with the breakup derived.

**Risk / rollout / rollback:** Risk: another slice depends on the empty version 1 existing — grep proves none does. Rollback: revert plus a compensating migration restoring the prior function bodies; no data is lost because nothing is deleted.

**Handoff:** CS3 inherits a campaign row that may have a null `current_version_id`.

**Loop-in:** None — no user-visible change. The Launch card's row simply becomes honest.

---

### CS2 — Copy has one definition and a server-side sanitiser

**Outcome:** One policy defines what a body may contain; one server-side
sanitiser applies it and returns both the canonical stored HTML and a renderable
model; a shared conformance table proves the browser-side normaliser agrees.

**Base branch/PR:** `main` (after CS0) · **Depends on:** `CS0` · **No migration** — may run beside CS1

**Owned paths:**

- `packages/domain/src/campaign-copy/*` and its `src/index.ts` export — policy, variable registry, link validation, normalised content, step ordering, the refusal union
- `packages/application/src/campaign-copy.ts` — `CampaignBodySanitizerPort`
- `packages/integrations/src/campaign-copy/*` — the parse5 implementation
- `packages/integrations/package.json` — **one new `exports` entry: `./campaign-copy/ingress`**
- `apps/web/src/lib/campaign-copy/normalise.ts` — the browser-side normaliser
- the shared conformance fixture table, checked in

**Behaviour and boundaries:**

- Allowed tags are exactly `p`, `br`, `a`, `ul`, `li`. Bold and italic are dropped (amends B7 — `architecture.md` §3.3).
- `https:` and `mailto:` only; unregistered variables and variables inside an `href` are refused **by name**; disallowed tags are stripped silently.
- The subpath is named **`campaign-copy/ingress`** deliberately: `apps/web/eslint.config.mjs:42,71` already permits any `*/ingress` subpath, so **no eslint carve-out is needed** — unlike `jd-extraction`, which required four edits in that file.
- `packages/domain` takes no dependency of any kind; the parse tree lives in integrations.
- Carry over `enforceHtmlStructuralComplexity`'s bounded-parse preflight.

**Acceptance criteria:**

- [ ] The conformance table passes identically against the server sanitiser and the browser normaliser: script/style elements, event-handler attributes, `javascript:`/`data:` hrefs, unclosed tags, a list nested in a list (flattened, lines kept), entities, an `href` containing a variable, unregistered tokens, emoji passing through untouched, bare-URL anchors, and a body at and over 10,000 characters.
- [ ] `sanitize(sanitize(x).html).html === sanitize(x).html` — idempotence, property-tested.
- [ ] `pnpm lint:dependencies` passes with `packages/domain` importing nothing.
- [ ] The web app can import the subpath from a Server Component and cannot from a Client Component.

**Validation:** `pnpm --filter @provena/domain exec vitest run`, `pnpm --filter @provena/integrations exec vitest run test/campaign-copy`, `pnpm lint:dependencies`, `pnpm check`.

**Risk / rollout / rollback:** Risk: the two implementations cannot be reconciled (`architecture.md` §10.5). Mitigation: the conformance table is this slice's deliverable and settles it before CS3 depends on it; if it fails, record the fallback to a debounced server round-trip and proceed. Rollback: pure addition, revertable alone.

**Handoff:** CS3 gets a sanitiser whose output is the stored value, or the recorded fallback decision.

**Loop-in:** None.

---

### CS3 — A sequence can be written, versioned and reloaded

**Outcome:** A CPL can write two or three steps by hand, save them, reload the
page and see them. Every save appends an immutable version. The Sequence card is
live and the fixture one is gone.

**Base branch/PR:** `CS1` · **Depends on:** `CS1, CS2` · **Migration #2** · Lands as two stacked PRs

**CS3a — persistence, loader and card shell**

**Owned paths:** the migration and its pgTAP suite; the contract-file bumps and the Prisma model; `packages/application/src/campaign-sequence.ts`; `packages/database/src/campaign-sequence-repository.ts` and `client.ts`; both `api/ready/route.test.ts` fakes; `apps/web/src/features/outreach/sequence-data.ts`, `sequence-view-model.ts`, `sequence-action-state.ts`; `apps/web/src/features/outreach/components/sequence-card.tsx`, `sequence-unavailable-card.tsx`; **the carve** in `apps/web/src/features/roles/components/outreach-screen.tsx`; `apps/web/messages/en.json`.

**Behaviour and boundaries:**

- Schema: `campaign_versions` gains `origin`, `restored_from_version_id`, `content_hash` and the three provenance pointers; `campaign_steps`' `subject_template` becomes conditional on `position = 1`, gains a length cap and the coarse markup backstop, and **loses `is_breakup`**.
- The count/ordering invariants (2–3 steps, day 0 first, strictly increasing, ≤ 14, position derived) are a **deferrable initially deferred constraint trigger**, following `private.assert_domain_inbox_limit`.
- `private.save_campaign_sequence` takes a jsonb step array like `setup_role_sending` takes `p_inboxes`; outcomes `actor_forbidden`, `role_not_found`, `role_brain_not_approved`, `campaign_locked`, `conflict`, `invalid_request`, `unchanged`, `replayed`, `saved`.
- **The Brain-approval check is real** (Q1), not left to the tab lock.
- **The carve:** delete the fixture `SequenceCard` (`outreach-screen.tsx:454-647`), its `SEQUENCE_STEPS`/`PREVIEW`/`PREVIEW_CANDIDATES` constants and the now-unused `composeSenderClosing` import. `CAMPAIGN` survives — `PublishDialog` and `SuppressionCard` still read it.
- **Claim a fresh `Product.Outreach.sequence` namespace.** Deleting the fixture card orphans 23 keys (all of `cards.sequence`, all of `email.*`, `statuses.copyReviewed`, `actions.addStep`, `actions.edit`); `apps/web/src/i18n/catalog-usage.test.ts` fails on orphans, so they are deleted in the same commit. Do not inherit fixture-era phrasing into a live contract.
- The collapsed line is a discriminated union decided in the view model, mirroring `OutreachSummaryLine`. `lock_version` crosses as a decimal string; times format against a server-stamped `generatedAt`.
- Two independent loaders, two independent unions: a failed sequence read must not take the sending cards down.

CS3a's two departures from the section above, both recorded rather than
silently taken. The collapsed-line union carries five members and not seven:
nothing drafts yet, so the `drafting` and `draft failed` rows arrive with CS6
rather than as states no data can reach. And `sequence-action-state.ts` is not
written here; CS3b owns it beside the action it exists to type.

**CS3b — the editor**

**Owned paths:** `sequence-editor.tsx`, `sequence-step-fields.tsx`, `sequence-actions.ts`, and their tests.

**Behaviour and boundaries:** SC4, SC7–SC12. Plain `<form action>` with `useActionState`, a child reading `useFormStatus`, controlled state posted through hidden inputs — there is no `react-hook-form` and no `ui/form.tsx`; `components/ui/field.tsx` is the form primitive. Two-button toolbar (link, bullet list) plus the B11 one-click inserts. The five refusals of `screens.md` §C render verbatim, each naming the step and the offending token.

**Acceptance criteria (CS3 overall):**

- [ ] Every constraint refuses in both directions at pgTAP: 1 step, 4 steps, step 1 not day 0, equal offsets, last at 15, position not matching rank, blank body, subject on step 2, subject missing on step 1, body over 10,000 characters, a tag outside the five.
- [ ] All nine command outcomes covered at pgTAP and at action level.
- [ ] A no-op save creates no version and leaves the client-review pointer intact.
- [ ] A direct `update` or `delete` on `campaign_versions`/`campaign_steps` raises SQLSTATE `55000`.
- [ ] A save with a stale `lock_version` returns `conflict` and overwrites nothing.
- [ ] `pnpm check` passes with zero orphaned catalogue keys.
- [ ] e2e: write a two-step and a three-step sequence, reload, see it; provoke each of the five refusals; provoke a conflict.

**Validation:** `pnpm db:reset && pnpm db:test && pnpm db:drift`, `pnpm --filter @provena/web exec vitest run src/features/outreach`, `pnpm check`, `pnpm check:foundation`, `pnpm test:e2e`.

**Documentation:** `AGENTS.md` and `README.md` boundary paragraphs gain the live sequence editor; `docs/DATABASE_ARCHITECTURE.md` §6's campaign section and protected-function list extended.

**Risk / rollout / rollback:** Risk: the carve breaks a fixture state the sending e2e depends on — mitigated by running `pnpm test:e2e` before merge, not after. Rollback: revert both PRs; the migration is additive and the dropped `is_breakup` column was never written.

**Handoff:** CS4–CS6 get the stored shape, the view model and the extracted card. No later slice reopens `outreach-screen.tsx`.

**Loop-in (morning check):** Open `/roles/<id>/outreach` on a Role with an approved Brain. Expand Sequence. Write three steps at days 0/3/7, save, reload — the copy is still there. Then: change step 3 to day 3 and save (expect a refusal naming both steps); paste an `http://` link and save (expect a refusal naming the URL); type `{company}` and save (expect a refusal listing the five valid variables). **Correct** looks like a named refusal against the offending field, never a general "invalid sequence".

---

### CS3c — Version history is visible and restorable

**Outcome:** Versions are listed with number, author, time and origin, showing
which was reviewed and which launched. Any version can be read and restored.
**This is what makes redrafting safe** — a CPL who regenerates and dislikes the
result is one click from what they had — so it is a prerequisite for Phase 6
being comfortable to use, not an optional extra. (V1-OUT-36, `screens.md` §F.)

**Base branch/PR:** `CS3b` · **Depends on:** `CS3b` · **Migration** `20260904110000` (pgTAP suite 31) · Ticket **PRO-47**

**Behaviour and boundaries:**

- **There is no `drawer` primitive** — `components/ui/sheet.tsx` is the one to use.
- The slice needs one migration after all. `private.load_campaign_sequence` returns
  only the version the campaign currently points at, there is no bulk reader on the
  port, and no runtime login holds table grants on `app.campaign_versions`, so the
  version list is `private.load_campaign_sequence_versions` and there is no way to
  read it without one.
- `campaign_versions` is immutable and never deleted, so the list is complete by
  construction and needs no soft-delete handling.
- Restore **appends** a version with `origin = 'restored'` and
  `restored_from_version_id` set; it does not rewind. It therefore clears the
  client-review pointer like any other change, and SC22 says so before confirming.
- Restore reuses `save_campaign_sequence` — not a second write path.

**Acceptance criteria:**

- [x] The list shows number, author, time, origin, and which version was reviewed and which launched.
- [x] Restoring appends a version whose content equals the source exactly.
- [x] Restoring clears the review tick, and the confirmation warned first.
- [x] Axe clean with the sheet open.

**Validation:** `pnpm --filter @provena/web exec vitest run src/features/outreach/components/sequence-history-sheet.test.tsx`, `pnpm check`, `pnpm test:e2e`. The file is named for the primitive it uses; there is no drawer.

**Loop-in:** Save three versions, open History, restore v1. **Correct** is a new **v4** matching v1's content — not a v1 that came back to life — and the review tick cleared.

---

### CS4 — A sequence can be client-reviewed, paused and resumed

**Outcome:** A CPL ticks Client reviewed against an exact version; the Launch
card's existing gate row turns green. A launched campaign can be paused to edit
and resumed, and the resume carries the re-tick.

**Base branch/PR:** `CS3` · **Depends on:** `CS3` · **Migration #3** (functions only, no DDL)

**Owned paths:** the migration and its pgTAP suite; the contract bumps; `private.set_campaign_client_review`, `private.pause_campaign`, `private.resume_campaign`; the domain diff function; `retick-review-dialog.tsx`; the paused-card treatment; `en.json` additions.

**Behaviour and boundaries:**

- **No table DDL** — all three attestation columns and both constraints exist.
- Ticking is refused with `campaign_live` while `launched` or `paused`, because `campaigns_launch_requires_client_review_check` would reject the write.
- **Saving while paused is already legal** and needs no combined command: the save moves `current_version_id` only, leaving reviewed = launched. `resume_campaign` then moves `status`, `launched_version_id` and the three review columns in one `update`. The button labelled _"Save, mark reviewed & resume"_ fires the existing save then the resume.
- The re-tick diff is computed from the typed step model, never stored, and is deliberately not classified as trivial or significant.
- The paused card reads **"Paused to edit — nothing is sending"**, and its alert ships the wording true under either sending model (`architecture.md` §10.4).

**Acceptance criteria:**

- [ ] Ticking stores member, timestamp and version together; unticking clears all three.
- [ ] Any content change makes the pointer stop matching and re-closes the gate, with no code clearing anything.
- [ ] Ticking while launched or paused returns `campaign_live`.
- [ ] Save-while-paused succeeds and leaves reviewed = launched; resume moves both pointers atomically; the table constraint is never violated at any intermediate point.
- [ ] The Launch card's `clientReview` row turns green with no change to `launch-card.tsx`.
- [ ] e2e: tick, edit, observe the gate re-close, re-tick and see the diff.

**Validation:** as CS3, plus `pnpm --filter @provena/domain exec vitest run test/campaign-sequence-diff.test.ts`.

**Risk / rollout / rollback:** Risk: an ordering mistake violates the launch/review constraint — pgTAP asserts the full pause→save→resume path. Rollback: revert; no data written by this slice blocks it.

**Loop-in (morning check):** With a saved sequence, tick Client reviewed — the Launch card's second row turns green. Edit one word and save; the row goes back to not-reviewed **without you doing anything**. Re-tick: a dialog shows the diff against what was last reviewed. **Correct** is that the gate closes itself on an edit, and that a one-word change reads as visibly trivial in the diff.

---

### CS5 — A step previews exactly as it will arrive, per sender

**Outcome:** Beside the editor, a preview renders any step as it will be
received — From line, subject, resolved variables, live links, and the composed
closing — for a chosen mailbox, and works before any mailbox exists.

**Base branch/PR:** `CS3` · **Depends on:** `CS3` · **No migration** — may run beside CS4

**Owned paths:** `sequence-preview.tsx` and its tests; the model-to-React renderer; `en.json` preview keys.

**Behaviour and boundaries:**

- The server parses the stored body into the serialisable model; the client maps model nodes to real elements. **No `dangerouslySetInnerHTML`** — `apps/web/src/test/policies/colour-policy.ts:2702` reports it as a violation.
- The closing comes from `composeSenderClosing`, rendered as two greyed, labelled text lines beneath the body — it returns plain text with a newline, not HTML.
- Switching mailbox changes only the From line, `{sender_first_name}` and the closing. Steps 2 and 3 show the `Re:` subject they will inherit, for display only.
- A labelled placeholder sender stands in when the Role has no mailbox yet; a fixed, obviously-sample first name; an unsaved-copy marker while the editor is dirty.

**Acceptance criteria:**

- [x] Every preview state renders: SC13–SC16, F1, F2, F4.
- [x] Switching sender changes the From line and closing and leaves the body byte-identical — asserted, since this is the V1-OUT-37 check a CPL performs by hand.
- [x] No `dangerouslySetInnerHTML` anywhere; the colour policy test passes.
- [x] Axe clean on the expanded editor with the preview open.

**Validation:** `pnpm --filter @provena/web exec vitest run src/features/outreach/components/sequence-preview.test.tsx`, `pnpm check`, `pnpm test:e2e`.

**Risk / rollout / rollback:** Low. Read-only; revertable alone.

**Loop-in (morning check):** With three mailboxes on a Role, open the preview and switch sender. **Correct** is that the From line and the two closing lines change while every word of the body stays identical — and that the closing is visibly greyed and labelled as composed by Provena, so a signature typed into the body would read as an obvious duplicate.

---

### CS6 — An agent drafts the sequence, with six visible failure states

**Outcome:** A CPL requests a draft and gets a persisted version, or one of six
named failure states. A redraft first collects a complaint, which is stored and
carried into that run's prompt.

**Base branch/PR:** `CS4` · **Depends on:** `CS3, CS4` · **Migration #4** · Lands as two stacked PRs (drafting, then redraft feedback)

**Land it the way A3 did, not the way A2 did.** A2 shipped in one 76-file PR; A3
stacked two, and that split is the safer model for the largest slice here. The
first PR lands the migration, contracts, domain, application, database, the
testkit fake, the Inngest function and its pgTAP — with the function
**deliberately left unregistered** in `route.ts`. The second adds the OpenAI
adapter, the registration, the web states, `en.json` and the docs. Nothing can
fire before the adapter exists, and each half is reviewable on its own.

**Owned paths:** the migration (new table `app.campaign_copy_drafts`, the `copy_redraft` feedback kind by swap-type, two nullable pointers, the prompt-version seed, four protected functions); the pgTAP suite and the `03_…` catalogue and trigger literals; `packages/contracts` event schema, registry entry and output schema; `packages/application` port, error codes and run function; `packages/integrations/src/campaign-copy/openai-*`; `apps/workflows/src/inngest/draft-campaign-copy.ts` and its test; `apps/workflows/src/app/api/inngest/route.ts` and `route.test.ts`; `packages/testkit` fake; `apps/web` request action and the drafting states; `en.json`.

**Behaviour and boundaries:**

- Event `provena/campaign-copy.draft.requested.v1`, `lane: "bulk"`, registered in `outboxEventRegistry` — which is sufficient to route it, because `genericOutboxEventNames` is derived by subtracting the A2 and A3 sets. **No fourth dispatcher.**
- The envelope carries identifiers only. The requested day offsets, the step count and **the redraft complaint never travel** — the worker reloads them in the claim, because step inputs and outputs are persisted by Inngest.
- One `step.run`, concurrency `[{limit: 4}, {key: "event.data.roleId", limit: 1}]`, five retries, `onFailure` dead-letters.
- Adapter: Responses API, strict Structured Outputs, `store: false`, `maxRetries: 0`, 30-second deadline, **no tools** — required web search is A3-specific. Model and schema come from the stored `ai_prompt_versions` row.
- Output goes through the **same sanitiser and policy a manual save uses**. Grounding: four prohibitions hard-fail; the fabricated-fact clause is recorded and surfaced (Q5).
- **The six failure codes are enumerated in nine places that must move together** — the SQL allow-list, the application `as const` array, the repository restatement, the adapter's `classifyError`, the adapter's table-driven test, the web view model's `switch`, `en.json`, the e2e fixture, and pgTAP. **The web `switch` has a `default:` arm, so a missing case is a silent regression, not a compile error** — assert every code renders its own message.
- Adding a code to a shipped function needs a new migration replacing it; it cannot be edited in place.

**Acceptance criteria:**

- [ ] Each of the six states renders its own named message and keeps the manual path open.
- [ ] Invalid output and failed grounding persist **no version**.
- [ ] A second draft request while one is in flight is refused by the one-active unique index.
- [ ] `store: false` and `maxRetries: 0` are asserted on the request object.
- [ ] `route.test.ts`'s `function_count` and its sorted id/trigger list are updated.
- [ ] A redraft without a reason is refused by the extended `feedback_events_reason_check`.
- [ ] No test makes a paid call; the fake provider is injected everywhere.

**Validation:** `pnpm --filter @provena/workflows exec vitest run src/inngest/draft-campaign-copy.test.ts`, `pnpm --filter @provena/integrations exec vitest run test/campaign-copy`, `pnpm db:reset && pnpm db:test`, `pnpm check`, `pnpm check:foundation`, `pnpm test:integration`, `pnpm test:e2e`.

**Documentation:** `AGENTS.md` and `README.md` gain a third AI execution path; `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` gains the event and the function policy row.

**Risk / rollout / rollback:** Risk: the drafted copy is unusable — accepted, and the manual path built in CS3 is the fallback. Risk: a silent view-model gap on a failure code — the acceptance criterion above closes it. Rollback: revert; without a key the worker fails closed and nothing is spent.

**Loop-in (morning check):** On a Role with an approved Brain and a Company Brain, press **Draft the sequence**. **Correct** is three steps appearing with a provenance line naming the Brain and JD versions it read. Then read the copy against the two Brains: no salary figure, no link outside the JD and company domain, nothing claiming to know the recipient. Then press **Redraft** on step 2 — a form must appear asking what was wrong **before** anything runs.

---

### CS7 — Approving a Role Brain queues one drafting request

**Outcome:** Approving a Role Brain writes a drafting request in the same
transaction, so a CPL who opens Outreach finds copy already drafted.

**Base branch/PR:** `CS6` · **Depends on:** `CS6` · **Migration #5** · **Cross-lane: edits A2-owned `private.approve_role_brain`**

**Owned paths:** the migration replacing `private.approve_role_brain` with one added call, plus `private.request_campaign_copy_draft_for_role` which **this slice owns**; the pgTAP suite; the auto-draft state on the card.

**Behaviour and boundaries:**

- The A2 edit is exactly one call into a function on this side of the seam — agreed with Shivam 2026-09-04.
- Durable intent lands in the approval transaction: approval and request either both happen or neither does.
- `trigger_kind = 'auto'`; the actor is the approving Member.
- A Role whose Company Brain is still generating is refused with `company_brain_pending` and the card says so — a wait, not a thin draft.
- Approval must still succeed for a Role that already has a sequence; the request is idempotent against one active draft per campaign.

**Acceptance criteria:**

- [ ] Approving a Brain creates exactly one draft request, one job row and one outbox row, in one transaction.
- [ ] Approving twice creates one request, not two.
- [ ] Every pre-existing `approve_role_brain` outcome is unchanged — regression-asserted against the A2 suite, which must still pass untouched.
- [ ] A failure inside the request path rolls back the approval rather than half-committing.

**Validation:** as CS6, plus the full existing A2 pgTAP suite green without modification.

**Risk / rollout / rollback:** Risk: an A2 regression. Mitigation: the A2 suite is a gate, not a courtesy; the added call is the smallest possible edit. Rollback: revert leaves auto-drafting off and the manual request intact.

**Loop-in (morning check):** Approve a Role Brain on a Role with no sequence. Without touching anything else, open the Outreach tab. **Correct** is the Sequence card already reading _Drafting…_ or showing a finished draft — you should never have pressed a button.

---

## Rollout and recovery

Nothing in CS0–CS7 deploys, and nothing sends. Each slice is revertable on its
own: no slice writes data an earlier one cannot tolerate the absence of, and the
only irreversible artefacts are migrations, which are additive and forward-only.

- **Reverting a merged slice** means reverting its commit range and cutting a
  compensating migration if it added DDL. Because `campaign_versions` and
  `campaign_steps` are immutable, no data written by a later slice blocks the
  revert of an earlier one.
- **CS7 is the only cross-lane change.** Reverting it leaves auto-drafting off
  and the manual request path intact.
- **CS6 is the only slice that can spend money.** Without `OPENAI_API_KEY` it
  fails closed as `configuration_unavailable` and the manual path is unaffected.

---

## Validation evidence

### What a phase gate means

A slice is not done when its code compiles. It is done when all four hold:

1. **Its own narrow tests pass** — the per-layer commands named in its slice.
2. **`pnpm check` is green.** Format, lint, dependency-cruiser, architecture
   boundaries, typecheck, every vitest project, and both app builds.
3. **`pnpm check:foundation` is green** for any slice touching SQL, the outbox
   registry, the Inngest registry or the backup classification. This resets local
   Supabase, so it runs alone.
4. **`pnpm test:e2e` is green** for any slice with user-visible behaviour. Run
   `pnpm backup:recovery:smoke` before it or after a reset, per the validation
   contract.

Then, and only then, the PR opens. **`Verify` is the only required check on
GitHub; `Database foundation` is not.** A migration-bearing slice does not merge
until the database job is green regardless, because nothing else will stop it.
After a predecessor merges, the stacked branch must be brought up to date before
its own merge — `strict_required_status_checks_policy` is on.

### Recorded per slice

_Filled as each lands: commands run, result, merged SHA, revision head left behind._

---

## Manual checks — the morning list

Every slice's **Loop-in** in one place, in the order the work lands. Each says
what to open, what to do and what "correct" looks like. None is a substitute for
a test; each covers judgement a test cannot make.

| Slice | Check                                                                                                                                         | Correct looks like                                                                                                                                                 |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CS1   | Nothing to check — no user-visible change.                                                                                                    | —                                                                                                                                                                  |
| CS2   | Nothing to check — no UI.                                                                                                                     | —                                                                                                                                                                  |
| CS3   | Write three steps at days 0/3/7, save, reload. Then provoke three refusals: step 3 on the same day as step 2; an `http://` link; `{company}`. | The copy survives the reload; each refusal names the step and the offending token, never a general "invalid sequence".                                             |
| CS3c  | Save three versions, open History, restore v1.                                                                                                | A new **v4** matching v1's content, not a resurrected v1; the review tick cleared and the confirmation warned first.                                               |
| CS4   | Tick Client reviewed, watch the Launch card's second row go green. Edit one word, save. Re-tick.                                              | The gate re-closes **by itself** on the edit; the re-tick dialog shows a diff in which a one-word change reads as visibly trivial.                                 |
| CS5   | With three mailboxes, switch sender in the preview.                                                                                           | From line and both closing lines change; every word of the body is identical; the closing is greyed and labelled as composed by Provena.                           |
| CS6   | Press **Draft the sequence**. Read the result against both Brains. Then press **Redraft** on step 2.                                          | Three steps with a provenance line; no salary figure, no invented link, nothing claiming to know the recipient; the redraft form appears **before** anything runs. |
| CS7   | Approve a Role Brain on a Role with no sequence, then open Outreach without pressing anything.                                                | The Sequence card is already drafting or already drafted. You never pressed a button.                                                                              |

**The one judgement no test makes:** on CS6, read the drafted copy as if you were
the candidate. Tests prove it is grounded, legal and well-formed. Only a person
can say whether it is worth sending — and that is the assumption the whole agent
rests on.

---

## Open decisions

None blocking. `architecture.md` §10.4 remains open and is explicitly not on the
critical path; §10.2's unsubscribe-header recommendation belongs to the sending
slice.

---

## Progress log

| Date         | Event                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `2026-09-04` | Architecture settled; all seven decisions recorded; this plan written                                                                                                                                                                                                                                                                                                                                                                  |
| `2026-09-04` | CS3a landed on `20260904100000`: schema, `save_campaign_sequence`, `load_campaign_sequence`, the loader, the view model and the read-only card. The fixture Sequence card is gone.                                                                                                                                                                                                                                                     |
| `2026-09-05` | CS1, CS2, CS3b, CS3c, CS4 and CS5 landed. The manual product works end to end: write a sequence, save, reload, version history, restore, per-sender preview, client review, pause and resume. No AI involved.                                                                                                                                                                                                                          |
| `2026-09-05` | CS6a landed as #261 on `20260904130000`. **PRO-92 resolved**: a partial unique index on `campaign_id` and the composite FKs containing it cannot both project, so the one-active rule moved to a unique index over a stored generated column that holds the campaign only while the draft is in flight. The guarantee is identical and the index is total.                                                                             |
| `2026-09-05` | CS6b landed as #264 on `20260904140000`. The enum swap had to drop four objects that read `kind`, not two: A4 had since added `feedback_events_strategy_edit_schema_check` and the partial unique index `feedback_events_strategy_edit_v1_version_key`. All four are restored unchanged and A4's suites pass against the result.                                                                                                       |
| `2026-09-05` | CS7 landed on `20260904150000`. Approving a Role Brain asks for the first draft in the approval's own transaction. The seam is one `perform` — three added lines, none removed, diffed against A2's original — and the full A2 review suite passes untouched.                                                                                                                                                                          |
| `2026-09-05` | PRO-84 landed on `20260904160000`. SC9's two toolbar inserts, held back from CS3b because neither address reached the Outreach loader and the plan held one migration in flight. `load_campaign_sequence` now projects the Role's job description address and the Company's bare domain; `campaignLinkHrefForDomain` composes the `https:` address, so a control is absent rather than inserting a link the save command would refuse. |

---

## Completion and archive

**CS0–CS7 are merged and every phase gate is green.** `architecture.md` §11's
divergences have been folded into `docs/PRD.md` — §2's Campaign object, §3.4's
nine amended requirements, §3.9's V1-SCR-10, and the two §3.3 cross-references
that pointed at the personalization requirement V1 cut. `requirements.md` and
`screens.md` carried their own amendments in place when the decisions were
taken. `docs/DATABASE_ARCHITECTURE.md` gained `app.campaign_copy_drafts` and
the seven drafting functions.

**What remains is Tharsihan's, and only his:** the manual checks in
["Manual checks — the morning list"](#manual-checks--the-morning-list). Eight
Loop-ins, of which one cannot be delegated at all — reading the drafted copy as
if you were the candidate and deciding whether it is worth sending. No
automated check substitutes for it, and the whole of Phase 6 rests on the
answer.
