# Triage implementation plan

| Field                    | Value                                                                                                                                                                                                                                                                                                |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Active` — TRI-01…TRI-16 and SND-T1…T4 are merged to `main`; TRI-13 closed on 2026-09-18 when run C ran its cross-mailbox step. The local TRI-17 drill passed on 2026-09-22; staging TRI-17 and the staging gate records on TRI-07, TRI-12 and TRI-17 remain open. Becomes `Done` when TRI-17 closes |
| Owner                    | Tharsihan; one writer per ticket, one integration owner for migrations, registry and composition                                                                                                                                                                                                     |
| Tracking                 | [Linear project Triage](https://linear.app/provena-os/project/triage-3eededc085fe); ticket map in [`linear-map.json`](./linear-map.json)                                                                                                                                                             |
| Target                   | V1 email Triage: inbox, classifier, decisions, Submit-and-hold, Unmatched, reply drafting and sending                                                                                                                                                                                                |
| Target branch            | `main`; every TRI branch has merged, so no stack is open                                                                                                                                                                                                                                             |
| Verified repository base | `61640a58` (`origin/main`, 2026-09-18, schema head `20260917100000`); PRs #484–#508 and #515 merged                                                                                                                                                                                                  |
| Last verified            | `2026-09-18`                                                                                                                                                                                                                                                                                         |
| Review cadence           | Only the remaining owner runs and gate records; the delivery cadence closed with TRI-16                                                                                                                                                                                                              |

## Outcome and authority

A CPL opens one inbox, sees every candidate reply sorted by an AI label,
reads the whole thread, and turns it into a decision: Submit, Decline, Reply or
Not interested. Every decision is one transaction, every closing decision
carries its reason, and nothing here restarts a sequence, clears a hold, or
posts to a client. The requirements (T1–T35, V1-TRI-1…41), screens (TS1–TS59)
and architecture (S1–S10, AD1–AD8) were accepted by the owner on 2026-09-16,
and TRI-01…TRI-16 built all of it.

Plan approval is not provider or release authority: no ticket authorizes a
paid model call in a hosted environment, an Instantly send, or a gate flip.
Those are recorded release decisions with their own evidence (§ Gates).

This file owns TRI-01 through TRI-17 and names the four Sending tickets
(SND-T1…T4) that requests X1–X4 become. Each TRI ticket is one PR-sized,
independently tested outcome. Phase acceptance tickets (TRI-07, 12, 17) are the
only ones that may be closed on evidence alone.

## Current evidence

This table is the pre-build starting position, verified at `fa0029ec` before
any ticket was assigned. It is kept as the record of what was true then; every
claim in it has since been changed by the tickets below.

| Claim                                                                                | Evidence                                                                      | Verified   |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- | ---------- |
| Sending records every reply and publishes an unconsumed handoff event                | `understanding.md` §1; `packages/contracts/src/outbox-events.ts:327`          | `fa0029ec` |
| No writer of candidacy `replied`; `replied → submitted` is the only exit             | `understanding.md` §3; `20260830215826:32-34`                                 | `fa0029ec` |
| `/triage` renders an unavailable screen; a 1,143-line fixture is imported by nothing | `apps/web/src/app/(workspace)/triage/page.tsx`; `features/triage/components/` | `fa0029ec` |
| The pinned Instantly SDK exposes `emails.replyTo`; nothing calls it                  | `node_modules/@instantlyai/sdk/dist/client.d.ts:1677`                         | `fa0029ec` |
| Sending only raises operator tasks                                                   | `20260903000639:227-262`; no `complete_*` function in migrations              | `fa0029ec` |
| Every AI, outbox, effect and web idiom needed has a worked example                   | `understanding.md` §4                                                         | `fa0029ec` |

### Known gaps and assumptions

Every gap the delivery graph carried is closed: X4's late-body path landed in
PR #496, X1's cascade helper in PR #492, and the Instantly reply spike (TRI-13)
passed on 2026-09-18, so TRI-15 and TRI-16 merged. Run C closed its last step
and returned the spike's one finding: the provider accepts a reply from any
connected mailbox onto any thread, which leaves I13 the only mailbox guard.
What is left is recorded under § Open decisions and in the unticked boxes of
TRI-07, TRI-10, TRI-12 and TRI-17. All three gates remain off by default. The local gate and drill evidence is
recorded in [local acceptance](../local-instantly-acceptance.md); no staging
activation or readiness is established by that local run.

## Scope

**In scope.** S1–S10 as architected; migrations 1–3; four workers; the Triage
tab and its three touchpoints; the sweep; the spike script; the four Sending
tickets as named handoffs.

**Non-goals.** HeyReach and LinkedIn; Slack posting and client decisions; the
intro email; one-click alternate-address resume; Auto-reply; per-Member read
state; bulk actions; the Candidates drawer; any change to Sending's reply
command beyond SND-T1's extraction.

**Constraints.** Sending's commands, holds, suppression cascade and Members
projection are not edited by TRI tickets. No provider call inside a
transaction. Events carry ids only. Prompts are seeded in SQL, inactive until
their gate is proven. Migrations are additive and forward-only. `pnpm check`
before every handoff; `pnpm check:foundation` for every migration or worker;
`pnpm test:e2e` for every screen ticket.

## Sources and decisions

| Question           | Authority                                                                                 | Consequence                                   |
| ------------------ | ----------------------------------------------------------------------------------------- | --------------------------------------------- |
| What Triage does   | `requirements.md` T1–T35, V1-TRI-1…41                                                     | Acceptance criteria below cite these ids      |
| What it looks like | `screens.md` TS1–TS59, flows; mockups                                                     | Component tickets are accepted against TS ids |
| How it is built    | `architecture.md` S1–S10, AD1–AD8, X1–X7                                                  | Ticket contents and migration order           |
| What Sending owns  | `../sending/architecture.md`, `decisions.md`                                              | X1–X7 are Sending's, never TRI edits          |
| Platform rules     | `AGENTS.md`, `docs/DATABASE_ARCHITECTURE.md`, `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` | Validation lanes and gates below              |

## Architecture and contract impact

| Surface                  | Current                      | Intended change                                                                                | Concern                                                                          |
| ------------------------ | ---------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Product/domain           | No Triage domain             | `packages/domain/src/triage/*`: labels, thread state, chips, grounding, reply body             | Mirrors SQL checks; SQL stays authoritative                                      |
| Data/migrations          | Tables precreated, unwritten | Migrations 1–3 (§ Migrations); two enum swaps; one trigger on `replies`                        | Enum swaps touch shared enums; assert no unexpected values first                 |
| API/events               | One unconsumed event         | Three registered events; four workers; `SendingReplyPort`; effect name `instantly_email_reply` | Registry partition test; producer verifier                                       |
| UI/copy/accessibility    | Unavailable screen           | The Triage feature folder; badge; touchpoints; catalogue pruned and extended                   | Axe/landmarks at four widths; no colour-only state                               |
| Providers/workflows      | Instantly read-only for mail | `emails.replyTo` as a claimed effect; OpenAI classifier and drafter; two reconcile hooks       | Ambiguity never retried; gates default off                                       |
| Config/security/privacy  | —                            | `TRIAGE_INBOX_ENABLED`, `TRIAGE_CLASSIFIER_ENABLED`, `TRIAGE_REPLY_SEND_ENABLED`               | Bodies never in events, logs or URLs; transcript privacy left to the Slack slice |
| Operations/observability | Handoffs aging into `failed` | Sweep; `complete_operator_task`; four task kinds visible on threads; runbook entry             | Sweep bounded; no budget consumption                                             |

### Invariants

I1–I14 from `architecture.md` §3 hold at every phase exit. In particular: a
reply is accepted once and acknowledged by exact generation; a candidacy
reaches `replied` once; a Member label is never overwritten by the model; one
live classification job and one live send per subject; suppression only
through the existing command; no provider call in a transaction.

### Failure and degraded behaviour

As `architecture.md` §6. Every phase acceptance ticket proves the rows that
apply to it.

## Delivery graph

```
Phase 0   TRI-01 ─┐
Phase 1   TRI-02 ─┼─► TRI-03 ─► TRI-04 ─┐
                  └─► TRI-05 ─► TRI-06 ─┴─► TRI-07 (needs SND-T2a, SND-T3a, SND-T4)
Phase 2   TRI-08 ─► TRI-09 ─┐
          (after SND-T1)    ├─► TRI-12 (needs SND-T3b)
          TRI-08 ─► TRI-10 ─┤
          TRI-08 ─► TRI-11 ─┘
Phase 3   TRI-13 (owner spike) ─► gate
          TRI-14 ─► TRI-15 ─► TRI-16 ─► TRI-17 (needs SND-T2b, spike pass)
Sending   SND-T1 (unblocked), SND-T2a/b, SND-T3a/b, SND-T4
```

### Stack rules

Each ticket was its own PR on `main` unless its `Depends on` named a
predecessor still unmerged, in which case it targeted that predecessor's branch
and was rebased when the predecessor merged. Migration tickets (02, 08, 14)
merged before their consumers. Phase acceptance tickets merged last in their
phase and gated the next phase's first assignment. Every stack has merged: the
branch names in the progress log are history, not open work.

## Concurrency and conflict map

| Path/resource lease                                                                                                    | Tickets                                                     | Coordination                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `packages/domain/src/triage/*`, `packages/contracts/src/outbox-events.ts`                                              | 01, then additive                                           | 01 owns the registry entries; later tickets add fields only through a reviewed patch                                  |
| `packages/application/src/triage/*`, `packages/testkit/src/triage-fakes.ts`                                            | 01, then additive patches by 02 (types only), then additive | 02 adds read, thread-command, sweep and due-list port types and TRI-01 amendments A1–A3; no use cases                 |
| `supabase/migrations/`, `supabase/tests/`, `schema-compatibility.ts`, Prisma, backup classification                    | 02, 08, 14; SND-T1/T3/T4                                    | One migration integrator; reserve timestamps in merge order; Sending's tickets go first when both touch the same week |
| `packages/database/src/client.ts`, worker composition `apps/workflows/src/app/api/inngest/route.ts`, config env schema | 03, 04, 10, 15                                              | One integration writer; hand-off patches                                                                              |
| `apps/workflows/src/inngest/reconcile-sending.ts`                                                                      | SND-T2 only                                                 | Triage supplies hook use cases; Sending adds the step                                                                 |
| `apps/web/src/features/triage/*`, `apps/web/messages/en.json`, `app-shell.tsx`, layout                                 | 05, 06, 09, 10, 11, 16                                      | Lease components and catalogue namespaces by ticket; 06 owns the route and shell                                      |
| `apps/web/src/features/outreach/components/members-card.tsx`, Settings card                                            | 06 (links), SND-T3                                          | Copy switch by gate; Sending owns the facet                                                                           |
| Local Supabase, ports, Inngest, browser fixtures                                                                       | All validation                                              | One stateful QA lease per checkout; never reset another contributor's database                                        |
| OpenAI and Instantly keys, staging gates                                                                               | 07, 12, 13, 17                                              | Operator-owned; no secret in Git, tickets, step outputs or handoffs                                                   |

### Handoff contract

A ticket handoff records: ticket id, branch and full base SHA, predecessor
merged SHAs, owned paths, contract changes, exact commands run and results
(`pnpm check`, `check:foundation`, `test:e2e` as applicable), sanitized failing
cases, migration timestamp and revision constants, lease release, next action.
Linear and this repository's ledger are updated together.

## Slice details

### TRI-01 — Pin Triage contracts and fakes

**Outcome:** Framework-free domain models, event envelopes, ports and fakes so
database, worker and web work can start without disagreeing on names.
**Phase:** 0. **Depends on:** accepted architecture. **Migration:** none.
**Owned paths:** `packages/domain/src/triage/{labels,thread,draft-complaints,decline-chips,reply-body,note-grounding,reply-grounding}.ts` and tests; `packages/contracts/src/outbox-events.ts` (three envelopes, registry entries, partition test); `packages/application/src/triage/{ports,intake,classification,drafting,reply-send,unmatched}.ts` DTOs and port interfaces; `packages/testkit` fakes for classifier, drafter and reply send.

**Acceptance:**

- [x] Closed sets: three labels; thread states; four close outcomes; the six Decline chips and six Not interested chips (V1-TRI-22/23, T22); two draft complaint sets (T19/V1-TRI-33); five edge tags (T23). Unknown values refused.
- [x] Thread state derivation matches `screens.md` §B priority table and `architecture.md` §3.3; property tests over every combination.
- [x] Both grounding validators refuse compensation figures, links outside the allowed set, recipient-knowledge phrases and, for notes, sentences with no source span; unverified spans are recorded, not refused (V1-TRI-9/10, §3.5).
- [x] Reply-body sanitiser: plain text, 4,000 chars, no markup, no `{variables}`.
- [x] Events `provena/triage-classification.run.requested.v1`, `provena/message-draft.generate.requested.v1`, `provena/triage-reply.send.requested.v1` registered on the generic lane; `findUnsafeEventValues` rejects a body; partition test updated.
- [x] Fakes cover success, refusal, invalid output, timeout, credits, rate limit, and for reply send accepted/rejected/ambiguous.

**Validation:** domain and contracts vitest, `pnpm lint:dependencies`, `pnpm check`.
**Exit/handoff:** reviewed exports consumed by 02–06; no runtime behaviour.

**Engineering choices recorded at implementation (2026-09-16).** Where the
planning set was silent or disagreed, TRI-01 pinned: chip and complaint codes as
snake_case of the screen labels; `labels.ts` holding the classifier input and
output, `thread.ts` the edge tags and the nine row badges, `decline-chips.ts`
both closing-decision chip sets; all three envelopes on the `interactive`
workload lane with required `companyId`, `roleId`, `candidacyId` and
`outboxEventId`, and `recordId` = classification job, message draft and reply
send respectively; the note grounding refusing every link and every
compensation figure, the reply grounding refusing every compensation figure
and allowing only `https:` links and addresses on the Company domain or the
scheduling URL; "Classify again" following `screens.md` §C (never on a closed
thread, never over any label); a malformed 2xx from the reply send classed as
ambiguous, never rejected; `thread_unmatched` refused before any draft or send
row is written; ambiguous-send settlement fenced on status and reconcile run
rather than a claim token. Database tickets mirror these names.

### TRI-02 — Migration 1: thread state, intake, classification jobs, reads, first commands

**Outcome:** The database can accept a reply, hold thread state, classify it, and answer every phase-1 read and command.
**Phase:** 1. **Depends on:** TRI-01; SND-T4 answered (assumption recorded if not — recorded 2026-09-17: X4 is false today, see Flagged for owner). **Migration:** 1 (`triage_intake_and_inbox`).
**Owned paths:** the migration; pgTAP `135_triage_intake.test.sql`, `136_triage_reads.test.sql`; `schema-compatibility.ts`; Prisma; backup classification; `packages/database/src/triage-*.ts` repositories and `client.ts` wiring; application port types `packages/application/src/triage/{inbox,thread-commands}.ts` (new) and the handoff and classification due-list types in `intake.ts` and `classification.ts`; TRI-01 amendments A1–A3 (`prompt_unavailable` error code, claim without `now`, system request narrowed to `content_arrived`) with `packages/testkit/src/triage-fakes.ts`.

**Acceptance:**

- [x] `conversations` thread columns (nullable `triage_state`, `triage_last_actor_member_id`) with backfill and indexes; `replies` intake/classification/acknowledgement columns including `current_label_source` and the widened `close_outcome` check (adds `dismissed`); `reply_classification_jobs` with the one-live-job generated column; `reply_label_event_notes`; edge-tag widening with append-only rows and no conversation pointer; reopen trigger on `replies` insert (AD7); fold trigger on `messages` for Sending's thread merge (X7).
- [x] `accept_reply_handoff` meets I1–I5: idempotent, exact-generation acknowledgement recorded, candidacy `replied` once (`published → replied` and `in_sequence → replied`), unmatched accepted without transition, gate-off → `not_enabled`, gate on with no active prompt → `not_enabled`/`prompt_unavailable`, no body → `awaiting_content`.
- [x] `request_/claim_/complete_/fail_/dead_letter_reply_classification` fenced by claim token and 120 s lease; `complete` never overwrites a Member label (I7); at most three Member requests per reply (`retry_limit_reached`); `list_replies_due_for_classification` for the content-arrived hook.
- [x] The four reads (§3.3; the other two land in migration 2) with scope, filters, search, closed hidden/shown, paging, counts excluding closed, badge, Company isolation, unmatched Role via mailbox; bodies only from the thread read.
- [x] `open_`, `relabel_`, `annotate_reply_label_event`, `tag_triage_thread` with version conflicts naming the last actor; relabel writes `reply_label_events` and `reply_label_correction`; the note is an append-only `reply_label_event_notes` row on the Member's own correction; an idempotency key replays only for the Member who used it; tag refuses an unmatched thread; every command and Classify again refuse a thread whose Role is archived or whose Company is not active.
- [x] `complete_operator_task` (worker-only); `list_reply_handoffs_due_for_triage` bounded, locking nothing, offering a pending handoff only once Sending's recovery would, with the highest published generation, for `accept_reply_handoff` once per transaction; never calling Sending's backfill.
- [x] Prompt `reply_classification` v1 seeded inactive, hash-guarded.
- [x] Privilege surface: runtime roles have no table access; execute only on the listed functions.

**Validation:** pgTAP, `pnpm check:foundation`, `pnpm db:drift`, `pnpm check`.
**Exit/handoff:** repositories with `hasExactKeys`/`readMember` shapes to 03–06.

**Flagged for owner (2026-09-17).** Designing the migration against the schema
raised four items the owner should confirm; the migration proceeds on the
positions below.

- **X7 and the fold rule.** Sending's thread binding can merge a conversation
  after a reply landed on it. Triage folds thread state through a trigger on
  `messages`, which depends on Sending re-pointing messages before the delete in
  one transaction (new request X7) and on the merge rule in architecture §3.3.
- **`complete_operator_task` is worker-only in phase 1**, narrowing the settled
  "both runtime roles" grant (architecture §10 Q4); Member paths call it inside
  their own transaction.
- **X4 is false today.** No path writes a late body onto an existing message,
  so `awaiting_content` resolves only after SND-T4. Until then the due list and
  content-arrived hook have no producer; they stay as designed.
- **Open for TRI-06: how the web obtains the classifier gate for Classify
  again.** The web wrapper takes `p_classifier_enabled`, but the gate is a
  workflows setting; the position is that the web runtime reads the gate.
  Member requests are capped at three per reply either way.

### TRI-03 — Intake worker and the backfill sweep

**Outcome:** Sending's handoffs are consumed and acknowledged; aged handoffs are caught up.
**Phase:** 1. **Depends on:** TRI-02. **Migration:** none.
**Owned paths:** `packages/application/src/triage/intake.ts`; `apps/workflows/src/inngest/accept-reply.ts`; `scripts/local/triage-backfill.ts` (`pnpm triage:backfill`); composition and registry entries.

**Acceptance:**

- [x] `accept-reply-v1` consumes `provena/reply.classify.requested.v1`, one sensitive step, keyed concurrency 1 per reply, retries 5, `onFailure` raises `triage_intake_failed:<messageId>`.
- [x] Redelivery of the same and an older generation converges; `stale_generation` recorded; handoff reaches `accepted` in the database when a generation was published.
- [x] The backfill lists due handoffs 50 at a time, least recently attempted first, and accepts each in its own transaction; it consumes none of Sending's backfill budget.
- [x] Function registry test lists the function once; no PII in step results.

**Validation:** workflows vitest with fakes; provider-free runtime lane through PostgreSQL; `pnpm check:foundation`.
**Exit/handoff:** live intake in the local stack; TRI-07 proves it end to end.

### TRI-04 — Classifier worker, adapter and content-arrived hook

**Outcome:** Replies with a body get a label and rationale when the gate is on; failures are the six named states.
**Phase:** 1. **Depends on:** TRI-02, TRI-03. **Migration:** none (activation seed later).
**Owned paths:** `packages/integrations/src/triage/openai-reply-classifier.ts`; `packages/application/src/triage/classification.ts` and `content-arrived.ts` (the hook use case for SND-T2a); `apps/workflows/src/inngest/classify-reply.ts`; config `TRIAGE_CLASSIFIER_ENABLED`; composition.

**Acceptance:**

- [x] `classify-reply-v1`: claim, reload the whole thread, Responses API strict schema, `store: false`, `maxRetries: 0`, 30 s, no tools, payload under one untrusted key; complete or fail; `RetryAfterError` on busy; `onFailure` polls past the lease.
- [x] Gate off or key missing selects the unavailable adapter; intake still completes.
- [x] A label set by a Member before completion is preserved; the AI entry still lands in the label history.
- [x] "Classify again" appends attempt N+1 and is refused while live or after a Member label.
- [x] The content-arrived hook requests classification for ≤ 50 `awaiting_content` replies whose message became available; delivered as a use case for SND-T2a.

**Validation:** adapter conformance with a fake sender; workflows vitest; `pnpm check`.
**Exit/handoff:** the hook use case to SND-T2a; activation seed for the prompt deferred to TRI-07.

### TRI-05 — Loaders and view models

**Outcome:** Every phase-1 screen state has a loader union and a pure mapper.
**Phase:** 1. **Depends on:** TRI-02. **Migration:** none.
**Owned paths:** `apps/web/src/features/triage/{inbox,thread,counts,badge}-data.ts`, `view-model.ts` and tests.

**Acceptance:**

- [x] Loaders never throw; unions `ready | not_found | unavailable` per region; counts unavailable never zero (TS52–TS55).
- [x] View model maps to every §B row pill, §E banner (TS19–TS23, TS24–TS28 facts present), §F disabled reason and TS56 unknown state from the thread read's facts alone.
- [x] Scope defaults to My roles, All roles when the Member owns none (T18).

**Validation:** vitest against the catalogue; `pnpm check`.

### TRI-06 — The Triage tab, phase 1

**Outcome:** A real `/triage` behind `TRIAGE_INBOX_ENABLED`: tabs, list, thread, header and label control, banners, open/relabel/tag/classify-again, badge, and the Outreach and Settings links.
**Phase:** 1. **Depends on:** TRI-04, TRI-05. **Migration:** none.
**Owned paths:** `apps/web/src/features/triage/*` components and `triage-actions.ts`/`-action-state.ts` for open, relabel, tag, classifyAgain; the route; `app-shell.tsx` badge; `(workspace)/layout.tsx`; `en.json` `Product.Triage.*` (prune + extend); `members-card.tsx` and Settings link copy behind the gate; deletion of `triage-screen.tsx` and its negative test.

**Acceptance:**

- [x] TS1–TS30, TS49–TS56 and TS59 render from loaders (Decline, Not interested, Submit, Reply buttons present but disabled with reason `not available yet` until phases 2/3; the Unmatched workspace shows the reply with linking disabled and "Linking is not available yet.").
- [x] Flows C1–C6 and L1–L6 work against the real database; relabel conflict names the last actor; refresh every 20 s never moves selection or focus; while a dialog or composer is open the list and counts pause but the open thread's messages keep polling; scope defaults to My roles on every entry.
- [x] Deep link `?thread=` opens the thread and survives reload; unknown thread → TS54.
- [x] Badge counts unread open + unmatched under scope; absent at zero and when unavailable.
- [x] Gate off renders the existing unavailable screen and leaves Outreach/Settings copy unchanged.
- [x] Axe and landmarks pass at 1440/768/390 and 200 %; no lowercase "member", no "Paused".

**Validation:** component tests, `pnpm test:e2e` with a direct-SQL fixture of matched, unmatched, awaiting-content and closed threads, `pnpm check`.

### TRI-07 — Phase 1 acceptance and staging enablement

**Outcome:** Phase 1 is proven end to end and enabled in staging.
**Phase:** 1. **Depends on:** TRI-03, 04, 06; SND-T2a, SND-T3a, SND-T4.
**Owned paths:** cross-project stories in `apps/workflows/testkit/verify-triage-phase1-acceptance.ts` (run by `pnpm test:triage-acceptance`, a Database workflow step); runbook entry; prompt activation seed migration for `reply_classification` (`20260917060000_activate_triage_reply_classification_prompt`, pgTAP `143`); staging gate record.

**Acceptance:**

The stories drive the real webhook route and inbox processor, the history poll's inbound reducer, the generic outbox dispatcher and publisher (sender captured), `accept-reply-v1`, `classify-reply-v1` and `reconcile-sending-v1` over the worker and web repositories, with the testkit fake classifier; no provider is called.

- [x] Duplicate webhook + poll for one reply yields one thread, one accepted handoff, one classification (story 1; redelivered handoff and classification events included).
- [x] A relabel made before a slow classification completes is preserved (story 2: the relabel lands while the job is claimed; the AI label is recorded as predicted only).
- [x] A late reply after completion/stop reopens the thread as unread and the badge counts it (story 3: declined thread, stopped enrollment; the enrollment and candidacy are untouched).
- [x] A body-less reply shows TS7/TS21 and is classified once its body arrives (via SND-T2a) (story 4 proves the thread facts those states render from — `awaiting_content`, body unavailable — and the content-arrived hook's single `content_arrived` job; the rendering itself is `view-model.test.ts` TS21 and `inbox-row.test.tsx` TS7).
- [x] The due list accepts pre-existing pending and failed handoffs through reconcile without touching Sending's backfill or dispatch budget (story 5, local database).
- [ ] The same sweep over a set of pre-existing handoffs in staging. _Needs an operator._
- [ ] Staging: `TRIAGE_INBOX_ENABLED=1` and `TRIAGE_CLASSIFIER_ENABLED=1` with synthetic replies; one week of labels and corrections recorded before phase 2 assignment. _Needs an operator; procedure in `docs/OPERATIONS_RUNBOOKS.md` § Runbook: Triage phase 1 enablement._

**Validation:** `pnpm test:triage-acceptance`, `pnpm check:foundation`, staging evidence with ids only.

### TRI-08 — Migration 2: decisions, submission, drafts, Unmatched

**Outcome:** The database can close a thread with a reason, hold a Submission, request a draft, and link or dismiss an unmatched reply.
**Phase:** 2. **Depends on:** TRI-02; SND-T1 merged (for `link_unmatched_reply`). **Migration:** 2 (`triage_decisions_and_submission`).
**Owned paths:** the migration (`20260917050000_triage_decisions_and_submission`); pgTAP `140_triage_decisions.test.sql`, `141_triage_submission.test.sql`, `142_triage_unmatched.test.sql`; revision constants; Prisma; backup classification; repositories; `scripts/local/verify-triage-decision-concurrency.ts`.

**Acceptance:**

- [x] `decline_triage_thread` and `close_triage_thread_not_interested` per §3.4: chip validation through `triage_decision_reason`, feedback kinds and actors, thread and reply closed in lockstep, suppression call inside the transaction with its outcome audited, `already_suppressed` still closes; Not interested takes `lock_triage_suppression_scope` before the thread, and its pending provider stop is found through the suppression hold.
- [x] `submission_status` gains `awaiting_delivery`; `submissions_one_open_post_idx` rebuilt and `submissions_decided_check` widened; `submissions` columns anchored on `submitted_from_reply_message_id` (no conversation column); `submission_transcript_messages` immutable; `submit_from_triage` refuses a second in-flight submission and moves no candidacy.
- [x] `feedback_kind` gains `draft_regenerate`; `message_drafts` columns; `message_draft_jobs` holds the request and claim, the draft row is written on completion, and the event `recordId` is the job id; `request_/claim_/complete_/fail_/dead_letter_message_draft`; prompt `triage_submission_note` v1 inactive.
- [x] `link_unmatched_reply` (addressed by `replyMessageId`, takes `lock_triage_link_scope`, moves the reply into the enrollment's conversation, deletes the emptied one, returns the surviving conversation id, `provider_connection_mismatch` refused before any write, a reply sharing an unmatched conversation with another sender moved alone into a new conversation), `dismiss_unmatched_reply` (edge-case type `not_a_candidate`) and `reopen_dismissed_unmatched_reply`, granted to no runtime and run by the operator as an administrator, per §3.8 (calls SND-T1's helper; Member-actored `replied` transition; classification requested; operator task completed); all refusal outcomes tested; `linkedin_url_snapshot` nullable ("No LinkedIn on file") and stored only in `normalize_linkedin_url`'s form.
- [x] Enum swaps assert no unexpected values and the known dependents; Sending's suites still pass; `verify-triage-decision-concurrency.ts` proves both lock prologues against the Sending writers, and races link against a release that creates the enrollment, two draft requests on sibling threads, and Not interested against an open and a relabel on a sibling thread.
- [x] `WEB_MIN` (and `MAX`) raised to the migration's own revision; the stored runtime floor stays `20260917042941` and `WORKER_MIN` stays `20260917044000`, because only the web reads the widened thread document (owner decision, superseding the earlier floor raise); the TRI-02 repository types for phase-2 thread facts widened for TRI-09/10/11.

**Validation:** pgTAP, `pnpm check:foundation`, Sending's existing suites unchanged.

### TRI-09 — Decline and Not interested

**Outcome:** The two closing decisions, with their distinct reason pickers and pending stop state.
**Phase:** 2. **Depends on:** TRI-08. **Owned paths:** `decline-dialog.tsx`, `not-interested-dialog.tsx`, actions, view-model additions (TS24–TS28, TS35), catalogue keys.

**Acceptance:**

- [x] TS36–TS38, D1–D5, N1–N6 against the real database; both dialogs keep typed text on refusal; Decline suppresses nobody; Not interested writes a person-actored feedback event and the suppression row, and the thread shows "Stopping at Instantly…" until Sending's read-back confirms — which, as screens §H now says, happens only while the Person has other live work at the Company, because the replied enrollment is terminal and takes no suppression hold.
- [x] Visually distinct buttons, never an adjacent identical pair (V1-TRI-6).
- [x] Reopen after Not interested shows TS25 with Reply disabled.

**Validation:** component and action tests; `pnpm test:e2e`.

### TRI-10 — Submit note drafting and Submit-and-hold

**Outcome:** Submit drafts a grounded note, records a regeneration complaint, and holds a Submission for delivery.
**Phase:** 2. **Depends on:** TRI-08. **Owned paths:** `packages/integrations/src/triage/openai-message-drafter.ts`; `apps/workflows/src/inngest/generate-message-draft.ts` (note kind); `submit-dialog.tsx`; Role overview Submissions card read and component; actions; catalogue.

**Acceptance:**

- [x] `generate-message-draft-v1` mirrors the classifier's fencing and failure states; note grounding refuses per TRI-01's validator; sources recorded.
- [x] TS39–TS42, S1–S10: drafting state, grounded line, regenerate panel with complaint captured as `draft_regenerate`, Write it myself, failure, in-flight refusal, held submission with transcript snapshot and LinkedIn URL; candidacy stays `replied`.
- [ ] Role overview lists awaiting-delivery submissions with a link to the thread. **Not met and not Triage's to build**: the Submissions card lives in the Roles lane's fixture-backed `role-overview-screen.tsx` (decision 4); `private.load_role_submissions_awaiting_delivery` and its port are ready for that lane. Carried as open item 3.

**Validation:** adapter conformance, workflows vitest, component tests, `pnpm test:e2e`.

### TRI-11 — Unmatched linking and dismissal

**Outcome:** A stray email reply gets its owner or is dismissed, from the tab.
**Phase:** 2. **Depends on:** TRI-08, SND-T1. **Owned paths:** `unmatched-workspace.tsx`, link search loader, actions, catalogue.

**Acceptance:**

- [x] TS45–TS47, U1–U6: search within the receiving mailbox's Role, same-address first, confirm, link (enrollment stopped through Sending's helper, candidacy `replied` as a Member action, classification queued, operator task completed), dismiss.
- [x] Repeat link or link by two Members converges; a candidate no longer published is refused by name.

**Validation:** component tests; `pnpm test:e2e` with an unmatched fixture; `pnpm check:foundation`.

### TRI-12 — Phase 2 acceptance

**Outcome:** Decline, Not interested, Submit and Unmatched are proven end to end, including the suppression cascade through Sending's read-back.
**Phase:** 2. **Depends on:** TRI-09, 10, 11; SND-T3b.
**Owned paths:** cross-project stories in `apps/workflows/testkit/verify-triage-phase2-acceptance.ts` (run after phase 1's by `pnpm test:triage-acceptance`, the Database workflow step, through `scripts/local/verify-triage-acceptance.ts`); prompt activation seed migration for `triage_submission_note` (`20260917090000_activate_triage_submission_note_prompt`, pgTAP `146`); runbook entry.

**Acceptance:**

The stories reuse phase 1's harness: replies arrive through the real webhook route and inbox processor, events leave through the generic outbox dispatcher and publisher (sender captured) and are consumed by `accept-reply-v1`, `generate-message-draft-v1`, `classify-reply-v1` and `stop-enrollment-v1` over the worker repositories, with the testkit fake drafter and classifier and an in-memory Instantly lead port; Member commands and reads are the web repositories. No provider is called.

- [x] Decline does not suppress and Not interested does, with the correct feedback sources (handoff §9) (story 1: Decline records a Member-actored `triage_decline` event and neither suppresses nor holds the candidate's enrollment on another Role; Not interested records a person-actored `candidate_not_interested` event, suppresses the Person at the Company, and the stop its hold queued on the other Role is performed once and confirmed by `stop-enrollment-v1`'s read-back, clearing the thread's pending stop).
- [x] The Members row shows the T29 detail line after each decision (SND-T3b) (stories 1 and 2 prove the Members facet document the line is drawn from — `triageOutcome` declined with its chip, and submitted — on a Replied row; the line itself is `sending-member-view.test.ts` and `members-card.test.tsx`).
- [x] An unmatched reply linked by hand appears in the Outreach Members row as Replied and in its Triage tab (story 3: linked through search on the mailbox's Role, reply `manually_matched` with its address kept, candidacy `replied` once, audited, classification queued and labelled by the fake, the row Replied, the thread in the Role's Interested tab).
- [x] Two Members acting on one thread cannot silently overwrite each other (story 4: after one Member's relabel, the other's stale Decline, Not interested, Submit and relabel are each `triage_conflict` naming the first Member and write nothing; after the second Member's Decline, the first Member's stale Not interested is `thread_closed` and suppresses nobody).
- [x] Submit holds the submission for delivery (story 2: a note drafted by the fake from the stored profile and reply under the activated `triage_submission_note` v1, submitted as `awaiting_delivery` with its transcript and LinkedIn URL, the draft approved, the candidacy unmoved and nothing queued for delivery).
- [ ] Staging: the phase 2 procedure in `docs/OPERATIONS_RUNBOOKS.md` § Runbook: Triage phase 2 decisions, run with synthetic replies, with identifiers recorded. _Needs an operator._

**Validation:** `pnpm test:triage-acceptance`, `pnpm test:e2e`, `pnpm check:foundation`, staging evidence with ids only.

### TRI-13 — Instantly reply spike (owner-run)

**Outcome:** Proof that a reply can be sent once, threaded, from the right mailbox, and reconciled after a lost response.
**Phase:** 3 gate. **Depends on:** TRI-01 (adapter request shape). **Owned paths:** `scripts/local/instantly-reply-spike.ts`; evidence record `docs/plans/triage/reply-spike-evidence.md` (ids and outcomes only).

**Acceptance:** the six steps and pass criteria in `architecture.md` §9. A fail on step 4 records the copy-to-clipboard fallback decision.

- [x] Steps 1–3: one `emails.replyTo` call is accepted, threads onto the inbound email, and is found exactly once in sent history by thread, subject, body hash and window.
- [x] Step 4: a reply whose response was lost is reconciled by that same search, with no resend and no duplicate.
- [x] Step 6: Provena's suppression check refuses before any provider call.
- [x] Step 5: a reply sent as a mailbox other than the thread's. **Owner-run, closed 2026-09-18.** Run C supplied a second connected mailbox and the provider **accepted** the cross-mailbox reply rather than refusing it: Instantly enforces no mailbox ownership on `POST /emails/reply`, so I13 — the command deriving `sending_inbox_id` from the thread — is the only guard, with no provider-side safety net behind it. Recorded in `reply-spike-evidence.md` and carried into `architecture.md` §3.7/§9 as a named risk and into the TRI-17 gate record.
- [x] Evidence recorded in `reply-spike-evidence.md` with identifiers and outcomes only; step 4's fallback decision is `none`, so in-OS reply sending proceeds.

TRI-13 is passed and closed. Steps 1–4 and 6 are green from run B, and run C
added step 5, which no code change could have closed. Its finding travels with
TRI-17: the gate record must say that I13 stands alone.

**Validation:** operator-run with explicit `--go`; key from env; operator-controlled recipient; nothing persisted to product tables.

### TRI-14 — Migration 3 and reply drafting

**Outcome:** The reply-send intent table and functions, and reply drafts with grounding.
**Phase:** 3. **Depends on:** TRI-08. **Migration:** 3 (`triage_reply_send`).
**Owned paths:** the migration (`20260917070000_triage_reply_send`); pgTAP `144_triage_reply_send.test.sql`; `packages/database/src/triage-reply-send-repository.ts`; `scripts/local/verify-triage-reply-send-concurrency.ts`; the draft repository's reply kind; prompt `triage_reply_draft` v1 inactive.

**Acceptance:**

- [x] `triage_reply_sends` with one-live-send generated column; `request_/claim_/record_…_sent/settle_triage_reply_send` and the three reconciliation functions per §3.7 (revision 5); every refusal outcome; suppression re-checked at claim; an ambiguous send never claimed again.
- [x] Reply drafts are requested, claimed and completed with their Brain and mailbox sources; a drafted reply must pass the send door's SQL backstop; regeneration records `draft_regenerate` with the reply chips. Grounding against `reply-grounding.ts` runs in the drafting worker (TRI-15/TRI-10's adapter).
- [x] The thread read carries the reply-send facts and `availability.replySend` is true; `MAX_SCHEMA_REVISION` and `WEB_MIN_SCHEMA_REVISION` move to migration 3, the stored floor and `WORKER_MIN` stay.
- [x] Send-once is raced from two connections: sibling-thread requests, a repeated idempotency key, two claims of one send, and a claim behind the stuck-send sweep. Each asserts the named refusal rather than `triage_reply_sends_one_live_key`.

**Validation:** pgTAP, `pnpm check:foundation`, workflows vitest.

### TRI-15 — Reply-send adapter, worker and settlement hook

**Outcome:** One send per intent through Instantly as a claimed effect, with ambiguity settled by reconcile.
**Phase:** 3. **Depends on:** TRI-14; TRI-13 shape confirmed. **Owned paths:** `packages/integrations/src/outreach/instantly/emails.ts` (`replyToEmail`), `packages/application/src/triage/reply-send.ts` and `settle-ambiguous-sends.ts` (hook for SND-T2b); `apps/workflows/src/inngest/send-triage-reply.ts`; config `TRIAGE_REPLY_SEND_ENABLED`; effect name registration.

**Acceptance:**

- [x] Adapter conformance: accepted (ids parsed), rejected (code), malformed, timeout/5xx → ambiguous; no PII in errors.
- [x] Worker: claim (appends the composed closing) → effect → settle; the outbound message carries the mailbox on its `from` participant with `sender_sending_inbox_id` null; ambiguous marks the row, disables Reply on the thread, raises the task the settlement step completes; refused or failed keeps the CPL's text on the send row; never resends.
- [x] Settlement hook matches thread + subject + body hash + window and records sent, or fails after two passes with the task open.
- [x] Gate off selects the unavailable adapter and `request_triage_reply_send` refuses `reply_send_disabled`.
- [x] `WORKER_MIN_SCHEMA_REVISION` raised to migration 3 (`20260917070000`), because this worker calls `claim_`/`record_`/`settle_triage_reply_send` and `list_triage_reply_sends_due`; the stored floor stays `20260917042941`. Rollout applies migration 3, deploys the worker, then deploys the web.

**Validation:** adapter and workflows vitest, effect-store tests, `pnpm check`.

### TRI-16 — Reply composer

**Outcome:** Reply opens drafting, is editable, regenerates with a complaint, sends, and shows every send state.
**Phase:** 3. **Depends on:** TRI-15. **Owned paths:** `reply-composer.tsx`, actions, catalogue.

**Acceptance:**

- [x] TS43–TS44, TS57–TS58, R1–R11: drafting, draft, edit, regenerate, queued ("Sending your reply…" banner, Reply off), sent (message appears with "Reply sent by"), refused or failed (banner, composer reopened with the text), refused because suppressed, candidate wrote mid-typing, provider answer lost (TS29, Reply disabled).
- [x] Reply allowed under health halt and campaign pause; blocked for retired/unusable mailbox, disconnected provider, gate off, suppressed person, each with its reason line (T24, §F).
- [x] The §J header names the mailbox the reply leaves from. Revision `20260917100000` adds `address` to the thread read's `replyComposer.sender`, because `receivingMailboxAddress` is resolved for an unmatched thread alone and is null on every thread the composer can open; `WEB_MIN_SCHEMA_REVISION` moves with `MAX`, the worker minimum and the stored floor stay.

**Validation:** component tests; `pnpm test:e2e` with a fake reply-send port through the harness.

### TRI-17 — Phase 3 acceptance and controlled enablement

**Outcome:** One real reply sent exactly once through a lost-response drill; the gate is enabled under recorded authority.
**Phase:** 3. **Depends on:** TRI-13 passed, TRI-16; SND-T2b.
**Owned paths:** e2e stories; prompt activation seed for `triage_reply_draft`; gate record; runbook.

**Acceptance:** every box below is owner-only. TRI-17 has no code left to
write: TRI-14, TRI-15 and TRI-16 shipped the reply-send migration, worker,
settlement hooks and composer, and `triage-reply.spec.ts` settles a send
through the fake port in CI. The local live-provider drill passed on September 22; the separate staging
execution and gate record remain open. Exact receipts and limitations are in
[local acceptance](../local-instantly-acceptance.md).

- [x] Local ambiguous-send drill against the live provider: forced lost response, automatic history settlement and one POST; completed 2026-09-22. Staging execution remains open.
- [x] Local drill before/after proof: unchanged sequence, holds, enrollment and day ledger. This does not establish the separate staging result.
- [ ] `TRIAGE_REPLY_SEND_ENABLED=1` in staging with an operator-controlled recipient; evidence recorded with ids only, and TRI-13's step 5 finding — the provider refuses no cross-mailbox reply, so I13 is the only mailbox guard — named in the record. _Owner-only gate record._

**Validation:** `pnpm test:e2e`, staging evidence, operator sign-off.

### Sending tickets (owned by Sending, scheduled by the owner)

| Ticket | Request | Outcome                                                                                                                                                                                                                                                                                                                   | When                         |
| ------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| SND-T1 | X1      | `private.apply_reply_stop_cascade(enrollment, occurred_at, correlation)` extracted from `record_reply`, called by it, pgTAP proving unchanged behaviour                                                                                                                                                                   | After PR #473; before TRI-08 |
| SND-T2 | X2, X6  | One bounded step in `reconcile-sending-v1` calling Triage's content-arrived hook (T2a, before TRI-07; it also re-requests `not_enabled` replies once the gate is on) and the ambiguous-send settlement hook (T2b, before TRI-17), ≤ 50 each; T2b also confirms the day ledger counts `sequence_step_executions` only (X6) | Two small PRs                |
| SND-T3 | X3      | Members facet derives an unmatched reply's Role through the receiving mailbox (T3a, before TRI-07) and renders the T29 detail line from the thread outcome (T3b, before TRI-12)                                                                                                                                           | Two small PRs                |
| SND-T4 | X4      | pgTAP proving whether a late body lands on the existing message; if not, the path by which it does                                                                                                                                                                                                                        | Before TRI-07                |

X5 and X7 are constraints on Sending, not tickets. X7 — that
`bind_sending_conversation_thread` re-points `messages` before it deletes the
duplicate conversation, in one transaction — was raised at TRI-02 and is held
by Triage's own pgTAP suite `135`.

## Gates and rollout

| Gate                        | Set by   | Evidence before flipping                                                                                     |
| --------------------------- | -------- | ------------------------------------------------------------------------------------------------------------ |
| `TRIAGE_INBOX_ENABLED`      | operator | TRI-07 stories green; sweep complete in that environment                                                     |
| `TRIAGE_CLASSIFIER_ENABLED` | operator | TRI-04 merged; prompt activated; OpenAI key present; TRI-07 label/correction week recorded                   |
| `TRIAGE_REPLY_SEND_ENABLED` | operator | Both runtimes. TRI-13 passed; TRI-15/16 merged; TRI-17 drill green; Instantly key and execution gate present |

Deploy phase 1's worker before the web gate. Staging before production for
every gate. Rollback is a gate off; migrations stay.

## Validation evidence

Planned commands are not passing evidence. Each ticket's completion record
lists the exact commands and results; phase acceptance tickets attach staging
evidence with identifiers only.

| Lane         | Command                                    | Tickets                  |
| ------------ | ------------------------------------------ | ------------------------ |
| V-domain/app | package vitest, `pnpm check`               | all                      |
| V-database   | pgTAP, `pnpm check:foundation`, `db:drift` | 02, 08, 14, SND-T1/T3/T4 |
| V-workflows  | workflows vitest, provider-free runtime    | 03, 04, 10, 15           |
| V-web        | component tests, `pnpm test:e2e`           | 06, 09, 10, 11, 16       |
| V-acceptance | cross-project stories, staging evidence    | 07, 12, 17               |
| V-operator   | spike script, gate records                 | 13, 17                   |

## Requirement and screen traceability

| Requirement                                   | Tickets            | Screens                      |
| --------------------------------------------- | ------------------ | ---------------------------- |
| V1-TRI-1, 25, 26, 40 (intake, Replied, sweep) | 02, 03, 07         | TS1, TS5, N surfaces         |
| V1-TRI-2, 28, 29, 30 (labels, body, failures) | 02, 04, 07         | TS7, TS8, TS19–TS23          |
| V1-TRI-3, 27, 37, 38, 39 (list, state, scope) | 02, 05, 06         | TS1–TS4, TS9–TS11, TS49–TS56 |
| V1-TRI-4, 5, 14, 15 (relabel, thread, tags)   | 02, 05, 06         | TS12–TS18, TS30, TS48, L1–L6 |
| V1-TRI-6, 22, 23, 31 (decisions)              | 08, 09, 12         | TS24–TS28, TS35–TS38, D, N   |
| V1-TRI-9, 10, 11, 32, 33 (Submit)             | 08, 10, 12         | TS39–TS42, S1–S10            |
| V1-TRI-24, 36 (Unmatched)                     | 08, 11, 12; SND-T1 | TS45–TS47, U1–U6             |
| V1-TRI-7, 8, 34, 35 (Reply)                   | 13, 14, 15, 16, 17 | TS43–TS44, TS29, R1–R11      |
| V1-TRI-41 (observability), V1-OUT-22 clarify  | 02, 07, 12, 17     | TS27, TS28, TS29             |
| T29, T30 (Members row)                        | SND-T3             | N Members rows               |

## Open decisions

None product-level. The delivery decisions taken along the way are recorded in
the architecture's revisions 3–6 and in the progress log below.

### Open items after the merge

These outlived their tickets. They are recorded here rather than in a PR body
so the next session finds them.

1. **Submit note drafting has no profile snapshot to ground itself on.**
   `app.person_profile_snapshots` has had no writer since PR #497 removed
   Sourcing's functions, so `private.request_message_draft` refuses
   `no_profile_snapshot` for every Submit outside a seeded test and the CPL
   writes the note by hand. Nothing in Triage writes a snapshot, by owner
   decision. Owner decision, 2026-09-18 pre-staging review: **a submission note
   is written by hand until a snapshot producer returns with Sourcing's
   rework**, and the dialog says so rather than offering a draft that cannot
   land. It asks for nothing when the read says no snapshot exists and reads
   "there is no stored profile to ground it in. Write it yourself." with no Try
   again, because a retry could never succeed. Neither the drafting path nor the
   activated `triage_submission_note` prompt is removed: drafting returns by
   itself when Shivam's Sourcing rework lands a producer.
2. **Classification after a link waits for the dispatcher.**
   `private.link_unmatched_reply` appends its classification outbox row but does
   not return the row's id, so `triage-unmatched-actions.ts` has nothing to wake
   after commit and the generic dispatcher's minute sweep publishes it. The
   linked thread can therefore sit unlabelled for up to a minute. The fix is for
   the command to return the outbox event id the way the other Triage commands
   do, and for the action to wake it best-effort.
3. **The Role overview Submissions card is unbuilt.** TRI-10's last box. The
   card belongs to the Roles lane's still fixture-backed
   `role-overview-screen.tsx`, which Triage does not own (decision 4).
   `private.load_role_submissions_awaiting_delivery` and its port are written
   and tested, waiting for that lane to pick them up.
4. **A shared redaction helper is needed before a transcript reaches a client.**
   `submit-included.tsx` strikes only the participant addresses its header
   names, in the preview, and the stored `submission_transcript_messages` rows
   are the unredacted text. Names, phone numbers and anything else inside a body
   survive. A Submission transcript must pass a shared redaction helper before
   the Slack slice ever posts one to a client.

### Owner items

- Draft regeneration has no cap in migration 2; every regeneration must carry
  a complaint. Decide whether a per-Member or per-thread cap is wanted.
- TRI-13 is closed by run C and the local TRI-17 drill passed on September 22.
  Staging execution and its gate record remain open, as do the staging boxes on
  TRI-07 and TRI-12. Local receipts are linked above.
- Compatibility, as settled at TRI-08 and carried through migration 3: the
  stored `minimum_runtime_revision` stays `20260917042941`.
  `WORKER_MIN_SCHEMA_REVISION` moved to `20260917070000` with the reply-send
  worker (TRI-15) and `WEB_MIN_SCHEMA_REVISION` (with `MAX`) to `20260917100000`
  with the composer's thread read (TRI-16). The pre-staging hardening revision
  `20260918120000` moves both, and `MAX`, to itself: the web's exact reader of
  the thread document needs the reply-send facts' `recipientSuppressed` key and
  the worker's exact reader of a claim refusal needs `thread_closed`. The stored
  floor still does not move.

## Progress log

- 2026-09-16 — plan drafted on accepted architecture revision 1; no ticket assigned.
- 2026-09-16 — Linear project Triage minted with five milestones and 21 issues (PRO-228…248); map in `linear-map.json`.
- 2026-09-16 — consistency audit (57 findings) reconciled across the set; owner decisions T31–T35 recorded; tickets TRI-02/06/08/15/16 and SND-T2 amended to match.
- 2026-09-16 — TRI-01 implemented on `feat/triage-contracts` (stacked on PR #478, base `b7b0df8b` over `02383c49`): domain triage module, three registered envelopes, application ports and testkit fakes; campaign-copy detectors extracted without behaviour change. Merged as PR #484.
- 2026-09-17 — TRI-02 implemented on `feat/triage-intake-migration` (stacked on `feat/triage-contracts`): migration `20260917010000_triage_intake_and_inbox`, pgTAP 135/136, repositories and client wiring, Prisma projection, architecture revision 3. Two independent reviews (authorization/scope; invariants/concurrency) found a sweep deadlock with Sending's reply capture and seven smaller defects, all fixed with regression tests. The shared local stack belongs to the frozen operator install, so database validation ran in a private rehearsal cluster (full replay, all pgTAP, drift, verifiers) with CI's Database job as the `check:foundation` of record. Merged as PR #487.
- 2026-09-17 — TRI-05 implemented on `feat/triage-loaders` (stacked on `feat/triage-intake-migration`): four never-throwing loaders, a view model mapping the thread read to every §B pill, §E banner, §F reason and TS56 through the domain derivations, T18 scope fallback; typed codes only, copy left to TRI-06. Reviewed; six findings fixed. Merged as PR #488.
- 2026-09-17 — TRI-03 implemented on `feat/triage-intake-worker` (stacked on `feat/triage-intake-migration`): `accept-reply-v1` consumes `provena/reply.classify.requested.v1` and acknowledges the exact generation; `pnpm triage:backfill` accepts due handoffs one per transaction, local only; `TRIAGE_CLASSIFIER_ENABLED` added (workflows, exact `1`); deploy registries at 52 functions. Hosted catch-up of aged handoffs needs a third reconcile hook in SND-T2 (X2). Merged as PR #489.
- 2026-09-17 — TRI-04 implemented on `feat/triage-classifier` (stacked on `feat/triage-intake-worker`): OpenAI reply classifier adapter, `classify-reply-v1`, content-arrived hook use case for SND-T2a; gate and key select the real adapter; deploy registries at 54 with the gate passed to hosted workers (default off). Reviewed; findings fixed. Merged as PR #490.
- 2026-09-17 — TRI-06 implemented on `feat/triage-tab` (stacked on `feat/triage-classifier`, merging `feat/triage-loaders`): the gated Triage tab, list, thread, open/relabel/note/tag/Classify again, badge and touchpoints; CI `Verify` ran the Triage browser suite green (C1–C6, L1–L6, deep link, badge, axe at four widths and 200 %). Phase-1 decisions: sections instead of nested landmarks, Open Company page and Open candidate hidden until phase 2, drafted copy awaiting owner approval (listed in the PR). Merged as PR #491.
- 2026-09-17 — SND-T2a prepared on `feat/sending-triage-reconcile-hooks` (stacked on `feat/triage-classifier`): `reconcile-sending-v1` gains two steps after history, inside the run budget — accept ≤ 50 due reply handoffs one per transaction (the third X2 hook) and request classification for ≤ 50 content-arrived or `not_enabled` replies with gate and key — each counts-only, failure-isolated and a no-op when Triage is not composed. No migration. Merged as PR #493.
- 2026-09-17 — TRI-08 implemented on `feat/triage-decisions-migration` (stacked on PR #496's `feat/sending-late-reply-content`): migration `20260917050000_triage_decisions_and_submission`, pgTAP 140/141/142, repositories, ports and domain, Prisma projection, the Triage decision concurrency verifier, architecture revision 4. Private rehearsal cluster (shared stack untouched): 191 migrations replayed, 155 pgTAP suites / 6,625 tests passed, ledger and Prisma drift match, static verifiers and all five concurrency verifiers (including the new one) passed. Merged as PR #498 after the TRI-07 phase-1 gate. Review fixes: link scope re-checked under its locks (retry-safe `triage_conflict`), draft requests serialised per candidacy, mixed-sender unmatched conversations split on link, `provider_connection_mismatch` and `draft_already_submitted` refusals, normalised LinkedIn snapshots, linked-from addresses suppressed by Not interested, the dismissal reopen made operator-only, stale draft claims cancelled, `not valid` then `validate` on populated tables, and the compatibility floor kept with only the web minimum raised. Each has a pgTAP or verifier regression that fails without it.
- 2026-09-17 — TRI-07 authored on `feat/triage-phase1-acceptance` (base `feat/triage-phase2-base`): five cross-project stories, `reply_classification` v1 activated by migration `20260917060000` (floor kept at `20260917042941`; `MAX` only), runbook entry. Merged as PR #502; its two staging boxes remain for an operator.
- 2026-09-17 — TRI-09 implemented on `feat/triage-decline-not-interested` (stacked on `feat/triage-decisions-migration`, PR #499): the phase-2 decision foundations — an action row offered from the thread read's facts with every §F reason, TS35's close reason with a View reasons popover, TS25's Company link and TS26's View note, and one command runner for all nine phase-2 actions — then Decline and Not interested themselves through `triage-decision-actions.ts`. The two share a dialog skeleton and are drawn apart on purpose: reason set, the Role Brain group on Decline alone, the suppression and stop lines on Not interested alone, and a destructive Close and suppress. A refusal keeps every chip and word; a conflict names the Member who moved the thread. `triage-decisions.spec.ts` (D1–D5, the D4 conflict, N1–N6, reopen after Not interested, axe with both dialogs open at three widths) runs in CI `Verify` as the browser evidence; drafted copy was listed in the PR for owner approval.
- 2026-09-17 — TRI-11 implemented on `feat/triage-unmatched-link` (stacked on `feat/triage-decline-not-interested`): the live Unmatched workspace — search the mailbox's Role same address first, confirm, link by reply id and follow the surviving thread, Not a candidate dismissal with the next-row focus rule — through `triage-unmatched-actions.ts` with the web classifier gate; every refusal named, drafted copy listed in the PR for owner approval. Component and action tests pass locally; `triage-unmatched.spec.ts` (U1–U6, two-Member and replayed link, unpublished candidate refused by name) runs in CI `Verify` as the browser evidence of record. The link line carries no outbox wake: the command does not return the outbox row, so the dispatcher's sweep publishes it. Merged as PR #500; that missing wake is open item 2.
- 2026-09-17 — TRI-10 implemented on `feat/triage-submit` (stacked on `feat/triage-decline-not-interested`, with the drafter worker `generate-message-draft-v1`): the Submit dialog drafts a note from the stored profile and reply, polls the draft every 3 s while a job is live, records a regeneration's complaint as `draft_regenerate`, offers Write it myself, names the TS42 failures and holds the submission as `awaiting_delivery`; Submit is enabled from the thread's facts again. No profile snapshot producer exists, so outside seeded tests the note is written by hand (decision 1). The Role overview Submissions card is not built (decision 4, Roles lane). CI `Verify` runs `triage-submit.spec.ts`; drafted copy was listed in the PR for owner approval. Merged as PR #501; the missing snapshot producer is open item 1 and the Submissions card open item 3.
- 2026-09-18 — TRI-14 implemented on `feat/triage-reply-send-migration` (retargeted to `main` after #498–#502 merged): migration `20260917070000_triage_reply_send`, pgTAP 144, reply-send repository and client wiring, draft repository reply kind, draft discard, thread-read reply-send facts, Prisma projection, architecture revision 5. Validated in a private rehearsal cluster. Merged as PR #503.
- 2026-09-18 — TRI-13 run for real twice against the live Instantly account, from a detached worktree on `feat/triage-reply-send-worker`. Run A (`02755afb`) failed step 3: Instantly returns a `body.text` reply as a wrapped HTML document with the subject in `<title>` and the submitted blank lines flattened, and both the spike's hash and the product's `normalizeTriageReplyBodyForMatch` keyed on that, so no real reply could match and an ambiguous send could never settle (no duplicate was possible — the looser candidate test read `inconclusive`, never `none`). Run B on the fix (`7e60d255`, PR #504; one shared normaliser in `@provena/domain`) passed steps 1–4 and 6, including the lost-response drill reconciled with no resend and no duplicate, and skipped step 5, which needs a second connected mailbox. Evidence in `reply-spike-evidence.md`; the copy-to-clipboard fallback is not taken. The spike script merged as PR #494 and the evidence record as PR #515; step 5 was closed by run C below.
- 2026-09-18 — TRI-15 implemented on `feat/triage-reply-send-worker` (stacked on `feat/triage-submit`, #501, retargeted to `main` after #498–#503 merged): `createInstantlySendingReply` (`replyToEmail` over `emails.replyTo`, ten-second deadline, closed rejected/ambiguous sets; `listSentReplies` over `emails.list` searched by thread, because `fetchOutboundPage` is campaign-scoped), `sendTriageReply` (claim → closing → `instantly_email_reply` effect whose reconcile is always indeterminate → record or settle, never resend), `settleAmbiguousTriageReplySends` and `recoverStuckTriageReplySends`, `send-triage-reply-v1` (37 registered functions), both reconcile steps (SND-T2b, failure-isolated, budgeted) and the `TRIAGE_REPLY_SEND_ENABLED` gate on both runtimes, default off. Merged as PR #504 once TRI-13 passed; the gate stays off by default and no gate record has been made.
- 2026-09-18 — TRI-12 authored on `feat/triage-phase2-acceptance` (base `main`): four cross-project stories in the phase 1 lane's harness, `triage_submission_note` v1 activated by migration `20260917090000` (floor kept at `20260917042941`; `MAX` only), runbook entry. Merged as PR #508; staging evidence remains for an operator.
- 2026-09-18 — TRI-16 implemented on `feat/triage-reply-composer` (stacked on `feat/triage-reply-send-worker`, #504, merged to `main` after #504, #508 and #515 landed): the inline Reply composer drafts a `candidate_reply` and polls it, regenerates with a `draft_regenerate` complaint, never replaces edited text, checks the body with the domain reply sanitiser in the browser and in `triage-reply-actions.ts`, and queues the send; Reply is offered from #503's thread-read send facts with every §F reason under the web `TRIAGE_REPLY_SEND_ENABLED` gate, and the thread draws TS57, the sent reply with its Member, TS58 with Edit and resend reopening the composer holding the text, a draft offered only when its source reply is the thread's answerable reply, Discard marking the draft discarded, and TS29. Migration `20260917100000` carries the sender's address on the composer's facts and on the sent reply in the history. `triage-reply.spec.ts` settles sends through the worker login as the fake reply-send port and runs in CI `Verify`; drafted copy was listed in the PR for owner approval. Merged as PR #505; the send gate stays off until the TRI-17 drill is run.
- 2026-09-18 — TRI-13 run C (`b1b2bd71`, at `origin/main` head `61640a58`, once a second mailbox was connected) closed the spike: verdict `pass`, exit 0, steps 1–4 and 6 as run B, and step 5 exercised for the first time. It did not produce the refusal the step assumed — the provider **accepted** a reply sent as `s***@***.org` onto the other mailbox's thread (`cross_mailbox_reply_accepted_by_provider`). Instantly enforces no mailbox ownership on `POST /emails/reply`, so I13's derivation of `sending_inbox_id` from the thread is the only guard and has no provider-side safety net; recorded in `reply-spike-evidence.md` and as a risk in `architecture.md` §3.7/§9 (revision 7). TRI-13's last box is closed and the gate record at TRI-17 carries the finding.
- 2026-09-18 — pre-staging hardening on `fix/triage-pre-staging-hardening` (base `main` after #519): a fresh-eyes adversarial review of the merged lane found send-once, suppression, authorization and provider gating intact and seven seam defects around them. Migration `20260918120000` moves the 24-hour bound from `queued` to any unsettled send with no provider effect row of its own (a lapsed claim that holds one is still made ambiguous), refuses a send `thread_closed` when a Member closed the thread while it waited, makes `triage_reply_recipient_suppressed` the one predicate the claim enforces and the thread read projects as `recipientSuppressed`, keeps a closed thread's label when a classification lands late (the `reply_label_events` row still records the disagreement), and gives the message projection the `member` arm for `recipientAddress` that revision `20260917100000` added one arm above for the sender. The web stops promising "or try again" on the no-snapshot note line, drops the kept-text sentence on a closed thread, and passes the gate it read to `request_triage_reply_send`. `MAX`, `WEB_MIN_SCHEMA_REVISION` and `WORKER_MIN_SCHEMA_REVISION` move to the new revision; the stored floor stays. pgTAP 135 and 144 cover every SQL change.

## Completion and archive

`AGENTS.md` and the README boundary already describe the shipped Triage lane;
they were updated with each merged slice. When TRI-17 closes: move the lasting
decisions into `docs/PRD.md` §3.5, mark this plan `Done`, and start the LinkedIn
project from `requirements.md` §V1-TRI-16–21. The open items above outlive this
plan and should move with it.
