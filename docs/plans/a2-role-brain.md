# A2 Role Brain implementation plan

| Field                    | Value                                                        |
| ------------------------ | ------------------------------------------------------------ |
| Status                   | `Implementation complete — P4 remote CI pending`             |
| Owner                    | `Engineer A / A2`                                            |
| Tracking                 | Directly requested; link the stack tracking issue when filed |
| Target                   | A2 / V1-INT-18…22 and V1-INT-28                              |
| Target branch            | `main`                                                       |
| Verified repository base | `742407fa6f2ae93404aa9ef52c170d9ddeb40f76`                   |
| Last verified            | `2026-09-02`                                                 |
| Review cadence           | Every stack head, material rebase, and shared-contract merge |

## Outcome

An active CPL can add a pasted or uploaded Granola transcript to a persisted
Role, watch an asynchronous extraction produce a grounded draft Role Brain,
verify every AI item against stable transcript lines, edit the draft, and
explicitly approve the current version. Approval unlocks the downstream Role
tabs; a later edit or an accepted weekly-sync change creates a new version and
relocks them until that version is approved.

This is an A2 stack. It does not implement, modify, or substitute for Engineer
B's Outreach, Slack, suppression, sending-infrastructure, provider, reply, or
Triage work.

### Success measures

- A pasted transcript and each parsed line survive a reload byte-for-byte or
  text-for-text as appropriate to the source kind.
- `.txt`, `.md`, and `.vtt` uploads are privately stored, safely parsed, and
  exposed through stable one-based transcript line numbers.
- Every fixed Brain section is represented as `covered` or `not_covered`; an
  uncovered salary discussion produces no salary item.
- Every nonblank AI item has at least one evidence link to a line from a
  transcript belonging to the same Role.
- The same durable generation request can be delivered or retried more than
  once without creating more than one AI Run or Brain version.
- A CPL can edit any section, approve the exact current version, see the
  approved version number, and observe the existing tab gate unlock.
- An edit or accepted weekly-sync change after approval creates a new current
  version and relocks the gate without mutating the approved version.
- No transcript, Brain item text, provider output, personal data, or secret is
  present in an Inngest event, step result, step name, log, audit payload, or
  operator-safe error.
- The complete stack passes `pnpm check`, `pnpm check:foundation`,
  `pnpm test:integration`, and `pnpm test:e2e` without a live provider call.

## Current evidence

| Claim                                                                                                                                       | Evidence or reproduction                          | Source/path                                                                                                                                                                          | Verified at                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| Draft Role creation already creates one empty Role Brain root                                                                               | Inspect the protected inline-Company Role command | `supabase/migrations/20260901180000_create_roles_with_inline_companies.sql`                                                                                                          | `785b8a25c75de9ebc6ab0a1088932425ced1d574 / 2026-09-02` |
| Transcript, generation, immutable edit, exact-current approval, and approval-read functions have narrow runtime grants                      | Inspect forward migrations and pgTAP grants       | `supabase/migrations/20260902120000_activate_role_brain_transcript_intake.sql`, `20260902150000_activate_role_brain_generation.sql`, `20260902170007_activate_role_brain_review.sql` | P3 working tree / 2026-09-02                            |
| The live Role workspace supplies the persisted A2 approval operand while JD, Slack, warmed inbox, and B activity stay unavailable           | Run/read the workspace loader tests               | `apps/web/src/features/roles/role-workspace-data.ts`, `apps/web/src/features/roles/role-workspace-data.test.ts`                                                                      | P3 working tree / 2026-09-02                            |
| The Overview transcript and Brain cards use persisted A2 data, edits create immutable versions, and exact approval drives the existing gate | Run/read component and database tests             | `apps/web/src/features/roles/role-brain/role-brain-live-card.tsx`, `supabase/tests/18_role_brain_review.test.sql`                                                                    | P3 working tree / 2026-09-02                            |
| The public guard fails closed unless current and latest-approved Brain version IDs match                                                    | Run the focused domain/application tests          | `packages/domain/src/role-brain-review.ts`, `packages/application/src/role-brain-review.ts`                                                                                          | P3 working tree / 2026-09-02                            |
| A2 dispatches only its Role Brain generation event; the generic dispatcher and every B event remain inactive                                | Inspect allowlist and workflow registry tests     | `supabase/migrations/20260902150000_activate_role_brain_generation.sql`, `apps/workflows/src/inngest/outbox-dispatcher.ts`                                                           | `5d11832135e0458b769e44758345cfb431553c9a / 2026-09-02` |
| `OPENAI_API_KEY` is accepted only by the workflows runtime and no value is checked in                                                       | Run config/environment access tests               | `packages/config/src/internal/runtime-env.ts`, `.env.example`                                                                                                                        | `5d11832135e0458b769e44758345cfb431553c9a / 2026-09-02` |

### Known gaps and assumptions

- No real Granola transcripts are available. Synthetic, non-personal fixtures
  are sufficient for this stack. A small real-transcript review remains a
  pre-pilot validation item, not permission to put a client transcript in Git.
- The user explicitly authorized a temporary A2-only dispatcher rather than
  waiting for Engineer B. Its SQL allowlist and repository hard-pin exactly one
  Role Brain event and reject B/Company/Outreach event types. It does not
  replace or modify the future generic dispatcher. Status 2026-09-02: PRO-16
  turned that temporary A2 adapter into the shared `dispatch-outbox-v1`, which
  drains every registered event; the Role Brain workers are unchanged.
- A1's complete workspace projection and B-A1-READ are not published. A2 owns
  only the Brain/transcript projection and approval operand. Slack, warm-up,
  contacted/in-sequence, and suppression remain unavailable until their owners
  publish them.
- Role Brain approval does not transition `roles.status` from `draft` to
  `active`. The current architecture treats lifecycle and Brain readiness as
  separate. A later product-owned activation command can compose approved Brain
  and the three-item publish checklist.

## Scope

### In scope

- Paste and private `.txt`, `.md`, and `.vtt` transcript upload.
- Deterministic transcript parsing, stable line anchors, checksums, and
  append-only transcript versions.
- A protected Role Brain workspace read and active-Member-pair-authorized
  transcript, generation, edit, diff-decision, and approval commands.
- The A2-owned `provena/role-brain.generate.requested.v1` event, narrowly scoped
  dispatcher, and Role Brain generation consumer.
- A server-only OpenAI adapter using the Responses API, Structured Outputs, a
  checked schema, an active prompt version, `store: false`, and a bounded
  timeout.
- Immutable Brain versions, items, evidence, approvals, AI Runs, AI Run sources,
  Job Runs, A2-owned outbox intents, audits, and optimistic concurrency.
- Real transcript/Brain panels, extraction progress, failure/retry states,
  evidence popovers, edit controls, approval confirmation, version badge, and
  bounded polling.
- Weekly-sync transcript change proposals with per-item accept/reject and one
  append-only Brain version when accepted changes are applied.
- The public A2 approval snapshot consumed by the existing A1 readiness
  projector and future A-owned sourcing commands.

### Engineer B exclusion boundary

A2 pull requests must not add behavior to or edit these B-owned areas, except
for a conflict-free shared registration/export line agreed with B before the
edit:

- `apps/web/src/features/outreach/**` and
  `apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/outreach/**`.
- `packages/domain/src/outreach-setup.ts`, sending identity, warm-up, inbox cap,
  campaign, reply, Triage, suppression, and provider-effect behavior.
- `packages/application/src/outreach-*`, suppression, Slack, provider command,
  reply, Triage, or campaign use cases and ports.
- `packages/database/src/outreach-*`, suppression repositories, or any protected
  B command, including `private.order_sending_domain`,
  `private.configure_inbox_daily_cap`, and `private.launch_campaign`.
- Sending domain/inbox, campaign/version/step/member, sequence enrollment,
  suppression, provider connection/mapping, conversation/message/reply,
  submission, Slack installation/channel, or Triage tables.
- Instantly, HeyReach, Slack, Crust contact-enrichment, sending, warm-up,
  webhook, reply, or reconciliation adapters and credentials.
- B-A1-READ and B-A1-SUPPRESSION. A2 consumes a merged public contract or keeps
  the corresponding fact unavailable; it never queries B-owned tables as a
  compatibility fallback.

### Non-goals

- Role lifecycle activation, archiving, or pausing.
- JD, Slack channel, warmed-inbox, contacted/in-sequence, or suppression
  implementation.
- Company Brain generation or consumption.
- Strategy generation, sourcing execution, candidate scoring, campaigns,
  outreach copy, publication, provider launch, reply handling, or Slack client
  approval.
- Direct Granola API/OAuth integration, audio transcription, diarization, OCR,
  embeddings, a vector database, fine-tuning, or a second queue.
- Hosted deployment, secret mutation, provider billing changes, or real client
  data access.

### Constraints

- PostgreSQL is canonical. UI state, Inngest state, Storage metadata, and OpenAI
  responses are not alternate sources of truth.
- Every write is active-Member-pair checked, Company/Role scoped, idempotent
  where retryable, audited without content, and exposed only through protected
  functions with least-privilege grants.
- Provider calls occur after a committed request and never inside a database
  transaction.
- Events and step results contain opaque IDs and controlled status/count values
  only. A workflow loads transcript content inside the step that uses it and
  returns no content.
- Transcript text is untrusted prompt data. The system/developer instruction is
  separate, the transcript is delimited and line-numbered, and output is
  validated independently of model compliance.
- A model refusal, malformed output, unknown line, uncovered/item mismatch, or
  evidence from another Role is rejected; the application never repairs the
  output by guessing.
- File bytes use private Storage and opaque object paths. No filename or object
  path contains a Company, Role, hiring manager, or other personal name.
- No real key or transcript enters Git, fixtures, logs, screenshots, plans, or
  CI. The replacement OpenAI key belongs only in ignored
  `apps/workflows/.env.local` and the hosted workflows secret store.

## Sources and decisions

| Question                              | Authority                                                                   | Consequence for this plan                                                                                                            |
| ------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| What does A2 deliver?                 | `docs/PRD.md` V1-INT-18…22 and V1-INT-28; `docs/BUILD_PLAN.md` A2           | Transcript in, grounded draft Brain out, human edit/approval, and later reviewable diffs                                             |
| Who owns the shared Overview?         | `docs/plans/a1-roles-home-and-create-role.md` P5 seam                       | A1 owns properties/checklist/header data; A2 owns transcript/Brain panels and approval data                                          |
| What belongs to B?                    | `docs/BUILD_PLAN.md` B1…B7 and B plans                                      | A2 does not implement Outreach, Slack, suppression, warm-up, campaigns, replies, or providers                                        |
| Where does durable intent live?       | ADR 0005 and `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`                    | Request transaction appends an outbox row; the shared dispatcher publishes it; consumers remain permanently idempotent               |
| How are AI facts represented?         | `docs/DATABASE_ARCHITECTURE.md` Role Brain and AI provenance sections       | Every fixed section has coverage, versions are immutable, AI items require same-Role evidence, and approvals point to exact versions |
| How are uploads stored?               | `docs/SUPABASE_IMPLEMENTATION.md` Storage implementation                    | Use the private `intake-transcripts` bucket, quarantine, validated metadata, and cleanup ownership                                   |
| How is model output constrained?      | OpenAI Structured Outputs documentation and repository integration contract | Use strict Structured Outputs plus independent domain validation; never parse free-form prose as the Brain                           |
| Are synthetic transcripts acceptable? | Direct user instruction                                                     | CI and implementation use synthetic fixtures; real transcript validation is deferred until sanitized samples exist                   |

## Architecture and contract impact

```text
CPL paste/upload
      │
      ▼
Web Server Action ──► protected PostgreSQL command
                         │
                         ├─ transcript + stable lines
                         ├─ AI Run + Job Run
                         └─ PII-free outbox intent
                                      │
                    merged shared dispatcher contract
                                      │
                                      ▼
                    generate-role-brain-v1 (Inngest)
                                      │
                  one sensitive server-side step closure
                    load lines → OpenAI → validate → persist
                                      │
                                      ▼
             immutable Brain version/items/evidence in PostgreSQL
                                      │
                                      ▼
             review → edit/version → approve exact current version
                                      │
                                      ▼
          A2 approval snapshot → existing A1 tab-readiness projector
```

| Surface                  | Current behavior                                              | Intended change                                                                                                         | Compatibility or failure concern                                                       |
| ------------------------ | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Product/domain           | Pure approval-pointer gate exists; no Brain commands          | Add transcript parsing, extraction validation, append-only edits/diffs, and approval use cases                          | Do not mix Role lifecycle, checklist, or B gates into Brain approval                   |
| Data/migrations          | Dormant transcript/Brain/AI tables exist                      | Add protected reads/commands, grants, Storage metadata/policies, and only the proposal schema missing from the baseline | Migrations must replay cleanly and preserve dormant rows/default-deny behavior         |
| API/events/serialization | Generic envelope exists; Role event is not registered         | Add one strict Role Brain event whose record ID is the durable generation job/AI Run                                    | No text or provider response crosses the event boundary                                |
| UI/copy/accessibility    | Cards and copy exist but are fixture-backed/inert             | Drive only transcript and Brain panels from a real DTO; add progress, errors, evidence, edit, approval, and diff review | Preserve A1-owned properties/checklist/header composition and all accessibility states |
| Providers/workflows      | Only canary is registered; no OpenAI adapter                  | Add Role Brain consumer and server-only adapter after the shared dispatcher lands                                       | No duplicate dispatcher and no B provider work                                         |
| Config/security/privacy  | Target docs name `OPENAI_API_KEY`; runtime does not accept it | Add exact workflows-only validation and secret inventory; use `store: false`                                            | A missing key disables generation safely without breaking reads/review                 |
| Operations/observability | AI/Job tables are dormant                                     | Record IDs, prompt/model/schema version, counts, cost, duration, safe status/error codes, correlation                   | Never log or trace transcript/output text                                              |

### Invariants

- `current_version_id` and `latest_approved_version_id` always point into the
  same Role Brain; the approval gate is unlocked only when both are non-null and
  equal.
- Transcript, line, Brain version, item, evidence, and approval history is
  append-only. Corrections create new rows and retain lineage.
- Every Brain version coverage manifest contains exactly the nine fixed
  sections: `must_have`, `nice_to_have`, `anti_pattern`, `target_company`,
  `target_background`, `salary_band`, `location_rule`, `seniority`, and
  `selling_point`.
- `not_covered` means the section has zero items. `covered` may have one or more
  items; a schema refinement rejects contradictory output.
- Every AI-origin item has evidence. A human-authored item without evidence has
  an active Member author and a nonblank explicit source-exemption note.
- Model-supplied line numbers are range-checked and mapped to stored line IDs.
  Supporting excerpts shown in the UI are derived from stored lines, not copied
  from the model response.
- Stable keys and IDs are generated by Provena. The model cannot choose a
  database ID, stable key, version number, checksum, author, or approval state.
- Generation completion is atomic: the AI Run outcome, Brain version/items/
  evidence, current pointer, Job Run outcome, and audit agree, or none advances.
- A duplicate request, duplicate outbox delivery, or workflow retry produces the
  same durable outcome, not another logical version.
- A2 reads no B-owned table and calls no B-owned command. B facts remain
  explicitly unavailable when their public contracts are absent.

### Failure and degraded behavior

- Invalid/oversized paste or upload: reject before transcript metadata is
  committed; retain user-entered paste where safe and show localized guidance.
- Storage upload succeeds but metadata commit fails: leave a quarantined object
  for the existing/planned cleanup contract; never present it as a transcript.
- Missing active prompt or OpenAI key: transcript reads and human review remain
  available; extraction is disabled with a safe configuration error.
- Best-effort outbox wake fails: the committed intent waits for the shared
  scheduled dispatcher. The web request does not call OpenAI directly.
- OpenAI timeout, `429`, `408`, connection reset, or most `5xx`: retry within the
  function budget. Refusal, invalid schema, invalid evidence, or unsupported
  prompt/schema is terminal and retryable only through an explicit new request.
- Provider succeeds but persistence fails: a retry first reloads the AI Run and
  current Brain state. Permanent database idempotency prevents duplicate
  versions; the operator may observe another billable provider call in this
  narrow failure window, which is recorded as a residual cost risk.
- Edit/approval/diff expected version is stale: write nothing and ask the CPL to
  reload. Never merge concurrent edits implicitly.
- Weekly change set base version is no longer current: mark it stale and require
  regeneration; do not apply it to a newer Brain.

## External prerequisite gate — no A2 code

Before cutting P2, the implementer must verify a merged shared dispatcher
contract. This gate deliberately prevents A2 from duplicating work that may be
owned by Engineer B or shared infrastructure.

Required evidence:

- A migration defines and least-privilege grants
  `private.claim_outbox_events`, `private.mark_outbox_published`, and
  `private.fail_outbox_event` with the accepted lease/token semantics.
- `dispatch-outbox-v1` is registered with both the wake event and one-minute
  cron, publishes validated registry events with the Outbox UUID as event ID,
  and records per-row outcomes.
- Integration tests cover lost wake, expired lease, accepted-send/lost-ack,
  retry, permanent failure, and dead letter.
- Current `README.md` and the integration contract describe the dispatcher as
  live.

If the evidence is absent, P1 may proceed but P2 is `Blocked`. The A2 developer
opens no replacement dispatcher PR and edits no B branch. Once the shared work
merges, rebase P1, record the dispatcher PR/SHA in this plan, and continue.

Current gate resolution (`2026-09-02`): the user explicitly authorized an
A2-only dispatcher so development could continue without taking Engineer B's
shared dispatcher work. P2 implements the required lease/finalize functions and
registered cron/wake dispatcher with a database-enforced allowlist containing
only `provena/role-brain.generate.requested.v1`. Its pgTAP contract rejects a
wider allowlist and proves a synthetic B-owned event remains unclaimed. This is
a temporary A2 adapter, not a replacement for Engineer B's shared dispatcher.

## Delivery graph

```text
main ──► P1 ──► P2 ──► P3 ──► P4
                ▲
                │
       A2-only dispatcher
       (Role Brain event only)
```

| ID  | Outcome                                                          | Branch                          | Base branch/PR | Base SHA                                   | Depends on             | Owner        | Status      | PR                                                         |
| --- | ---------------------------------------------------------------- | ------------------------------- | -------------- | ------------------------------------------ | ---------------------- | ------------ | ----------- | ---------------------------------------------------------- |
| P1  | Persist and render transcript intake                             | `feat/a2-transcript-intake`     | `main`         | `742407fa6f2ae93404aa9ef52c170d9ddeb40f76` | N/A                    | A2 developer | Implemented | [#174](https://github.com/provena-eng/provena-os/pull/174) |
| P2  | Generate a grounded draft Role Brain asynchronously              | `feat/a2-role-brain-generation` | P1 PR          | `579408a911be46f90a2337f109f97941a8a4054d` | P1; A2-only dispatcher | A2 developer | Implemented | [#175](https://github.com/provena-eng/provena-os/pull/175) |
| P3  | Edit and approve exact Brain versions; publish A2 readiness seam | `feat/a2-role-brain-approval`   | P2 PR          | `90991098ab1df46924d4bbe5a7f9f650d8026803` | P2                     | A2 developer | Implemented | [#178](https://github.com/provena-eng/provena-os/pull/178) |
| P4  | Review and apply weekly-sync Brain diffs                         | `feat/a2-weekly-brain-diffs`    | P3 PR          | `71f5089e13cbf3902c9513a4a2c6e5be427924fc` | P3                     | A2 developer | Implemented | [#179](https://github.com/provena-eng/provena-os/pull/179) |

### Stack rules

- P1 targets `main`; every later pull request targets its immediate predecessor.
- Create a branch only after recording its exact predecessor head SHA here.
- Every PR links this plan, states its A2 requirement IDs, and includes the
  previous PR under a `Depends on` section.
- Rebase from the predecessor after every material B/shared-contract merge.
- Each PR is independently reviewable and green. Do not split an invariant into
  schema-only and UI-only PRs that make dormant tables look live.
- Do not commit, push, open, or retarget a PR without explicit authorization.
- If a necessary change touches a B-owned path or behavior, stop and request a
  public B contract. Do not hide the dependency in a shared helper.

## Concurrency and conflict map

| Path or resource                                                                          | Writers/users                                              | Conflict or side effect                     | Coordination rule                                                                                                  | Owner                      |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| `supabase/migrations`, schema revision, pgTAP, Prisma projection                          | P1-P4; B/shared stacks                                     | Migration ordering and reset contention     | Rebase first, create only forward migrations, serialize `check:foundation`, regenerate through repository commands | Active migration owner     |
| `packages/contracts/src/outbox-events.ts`                                                 | P2; B provider events                                      | Shared registry additions                   | A2 adds only the Role Brain event/schema; rebase immediately before edit; retain B entries exactly                 | Current registry editor    |
| `apps/workflows/src/app/api/inngest/route.ts` or function registry                        | P2/P4; B workflows                                         | Shared function registration                | Prefer a small function registry module; A2 registers only Role Brain functions and preserves every B function     | Current workflow registrar |
| `packages/database/src/client.ts`, public barrels, schema compatibility                   | P1-P4; all vertical slices                                 | Common composition and revision conflicts   | Predecessor extends contracts; successor rebases and appends narrowly                                              | Active A2 slice owner      |
| `apps/web/messages/en.json`                                                               | P1-P4; all UI work                                         | Catalogue conflict                          | Use `Product.Role.overview.transcript/brain` keys, rebase before edit, no B copy changes                           | Active UI owner            |
| Role Overview and workspace DTO                                                           | A1 P5; P1-P3                                               | Shared composition                          | A1 owns properties/checklist/header; A2 owns transcript/Brain panels and approval operand                          | A1/A2 owners               |
| B Outreach, Slack, warm-up, suppression, campaign, provider, reply, Triage modules/tables | Engineer B                                                 | Ownership violation                         | A2 never edits, imports privately, queries, or mutates them                                                        | Engineer B                 |
| `intake-transcripts` Storage bucket                                                       | P1/P4                                                      | Object and cleanup lifecycle                | A2 owns only this bucket/purpose; use opaque paths and quarantine                                                  | A2 developer               |
| `pnpm-lock.yaml`                                                                          | P1/P2 if parser/OpenAI dependencies are accepted; B stacks | Mechanical conflict                         | Rebase first; add only reviewed minimum dependencies                                                               | Current dependency editor  |
| Ports 3000, 3001, 8288, local Supabase, Docker state                                      | All developers                                             | Fixed-port and destructive reset contention | One server-backed runner at a time; stop only processes started by that runner                                     | Test runner                |
| Hosted OpenAI/Inngest/Supabase                                                            | No local A2 ticket                                         | External mutation, cost, real data          | No hosted action without separate approval and runbook                                                             | Repository owner           |

### Handoff contract

- Every PR reports its exact head SHA, base PR/SHA, migrations, public contracts,
  changed shared files, validation commands/results, residual risks, and whether
  any provider/network call occurred.
- The next ticket starts only after the predecessor's local gates are green and
  the PR base is recorded.
- The implementer checks `git status` before every slice and preserves unrelated
  work, including the existing `supabase/config.toml` modification.
- The implementer announces migration/reset and fixed-port test windows to
  Engineer B. Database-backed tests are never run concurrently in this checkout.
- Any B-owned requirement is handed to B as a contract request with expected
  input/output/failure states; A2 remains unavailable until that contract merges.

## Sequential tickets

### P1 — Persist and render transcript intake

**Outcome:** An active CPL can paste or privately upload a supported transcript,
reload the Role, and see its source, capture time, version, and stable lines from
PostgreSQL. No AI or workflow runs in this PR.

**Base branch/PR:** `main`

**Base SHA:** `785b8a25c75de9ebc6ab0a1088932425ced1d574`

**Depends on:** N/A

**Owned paths and resources:**

- `packages/domain/src/role-brain*` and focused tests — transcript source,
  parsing result, section vocabulary, size/line limits, and checksums.
- `packages/application/src/role-brain*` and focused tests — transcript intake
  and Role Brain workspace read ports/use cases.
- A new forward Supabase migration and pgTAP — protected transcript write/read,
  grants, RLS compatibility, Storage bucket/policies, audit, idempotency, and
  schema revision.
- `packages/database/src/role-brain-repository.ts`, database composition/tests,
  and Prisma projection — implementation of only the A2 ports.
- A narrow Storage adapter for `intake-transcripts` — quarantine, validation,
  metadata commit, and cleanup-compatible object identity.
- `apps/web/src/features/roles/role-brain/**`, transcript Server Actions, and the
  transcript subcomponent in Role Overview — real transcript intake/list/read.
- `apps/web/messages/en.json` under A2-specific Role keys — labels, errors,
  accessibility copy, and empty/loading states.

**Implementation steps:**

1. Add one canonical parser result containing normalized source kind, original
   content checksum, ordered lines, optional speaker, optional VTT start offset,
   and per-line checksum. Line numbers are one-based and never renumbered after
   persistence.
2. Treat paste as UTF-8 text split deterministically on normalized newline
   boundaries. Retain the submitted raw text in `intake_transcripts.raw_text`.
3. Accept upload extensions and MIME combinations only for `.txt`, `.md`, and
   `.vtt`. Reject extension/MIME disagreement, binary/NUL content, invalid UTF-8,
   empty normalized text, unsafe filenames, path traversal, excessive bytes,
   excessive lines, and any input requiring silent truncation.
4. For VTT, ignore headers/metadata for Brain evidence, parse cue time into
   `started_offset_ms`, extract a speaker only when the syntax supplies one, and
   retain cue text as immutable transcript lines. Store the original object in
   private Storage.
5. Create the private `intake-transcripts` bucket/policies through a migration.
   Use `<company_id>/<role_id>/<artifact_id>/transcript.<ext>` with an opaque
   artifact ID. Validate bytes/checksum/parser result before upload,
   then atomically commit `file_artifacts`, `intake_transcripts`, and
   `transcript_lines`. A failed metadata commit triggers immediate object
   cleanup; interrupted cleanup remains reconciliation-eligible.
6. Add a protected transcript command that verifies `(auth_user_id, member_id)`
   as one active Member, verifies the Role/Company scope, reserves the next
   transcript version under a lock, inserts all lines, writes a redacted audit,
   and completes an idempotency record. Grant only the web runtime.
7. Add a protected workspace read returning Role Brain IDs/pointers,
   transcript summaries, and lines for the selected transcript. It returns no B
   facts and does not join B tables.
8. Follow the existing authenticated Server Action pattern. Validate `FormData`
   with Zod before the database command. Never send file bytes through the
   database or put transcript content in an audit/log/error.
9. Replace only the transcript fixture branch of the Role Overview. Render
   missing, uploading, available, invalid, forbidden, and unavailable states;
   list every transcript with version/date/source; and make lines keyboard and
   screen-reader navigable.
10. Keep extraction controls absent or explicitly unavailable in P1. Do not
    create a fake Brain or claim the workflow is live.

**Acceptance criteria:**

- [x] Paste and all three supported upload kinds round-trip after a full page
      reload with stable, one-based lines and deterministic checksums.
- [x] Two submissions to one Role receive increasing transcript versions under
      concurrency; idempotent replay creates no duplicate transcript or lines.
- [x] Anonymous, revoked, mismatched-member, cross-Role, cross-Company, invalid
      MIME/extension, binary, traversal, oversized, and malformed VTT attempts
      fail closed and write no durable transcript.
- [x] Upload bytes are private; authenticated object access is Role-scoped;
      ordinary runtime roles cannot enumerate unrelated objects.
- [x] Audits contain IDs, source kind, byte/line counts, and correlation only—no
      transcript, speaker, filename, or checksum-derived content.
- [x] The live Overview no longer uses transcript fixtures when the real A2 read
      is available, while every non-A2 card retains its existing unavailable or
      fixture-safe boundary.
- [x] No B-owned file, table, command, adapter, route, or copy key is changed.

**Required tests and validation:**

- Domain parser unit tests with synthetic plain text, Markdown, VTT, CRLF,
  Unicode, empty, binary, traversal, and boundary-size fixtures.
- Application authorization/idempotency/concurrency tests with in-memory ports.
- Database repository tests plus pgTAP for grants, active-Member pairing,
  ownership, immutability, version concurrency, audit redaction, and Storage
  policies.
- Component tests and Playwright paste/upload/reload/error journeys at desktop
  and mobile widths, including axe checks.
- `pnpm check`
- `pnpm check:foundation`
- `pnpm test:integration`
- `pnpm test:e2e`

**Documentation and observability:** Update `README.md`, root `AGENTS.md`,
database/storage contracts, backup classification/inventory, and this plan only
to claim transcript persistence—not generation.

**Risk, rollout, and rollback:**

- Risk: parser rules can make later evidence anchors unstable.
- Rollout: ship immutable parser/schema version `1`; new parsing behavior creates
  a new transcript version rather than rewriting stored lines.
- Rollback: disable transcript writes and signed upload issuance; preserve
  existing private objects, transcript rows, lines, and audits.

**Handoff:** Record parser version/limits, read DTO, protected function
signatures, Storage policies, migration/revision, P1 head SHA, and proof that no
B path changed.

### P2 — Generate a grounded draft Role Brain asynchronously

**Outcome:** From a stored transcript, an active CPL can request extraction,
observe queued/processing/succeeded/failed state, and receive one persisted draft
Brain whose every AI item is grounded to valid transcript lines.

**Base branch/PR:** P1 PR

**Base SHA:** Record the final P1 head before creating this branch.

**Depends on:** P1. By direct user instruction, P2 owns a temporary A2-only
dispatcher whose database allowlist cannot claim any Engineer B event.

**Owned paths and resources:**

- `packages/contracts` Role Brain event schema/tests — one A2 event only.
- `packages/domain` output schema refinements and evidence validation/tests.
- `packages/application` request/claim/complete/fail generation use cases and
  OpenAI-independent extractor port/tests.
- A new forward migration/pgTAP — prompt version, protected request/worker
  completion/failure/read commands, grants, AI/Job/Outbox atomicity, and schema
  revision.
- `packages/database` A2 worker/web repository methods and tests.
- `packages/integrations` server-only OpenAI Role Brain adapter and contract
  tests; a deterministic fake adapter lives in testkit, not production mode.
- `packages/config`, `.env.example`, setup/verification scripts, and environment
  documentation — workflows-only `OPENAI_API_KEY` support without a value.
- `apps/workflows/src/inngest/generate-role-brain.ts` and focused tests — A2
  consumer only.
- Role Overview transcript/Brain panels and actions — request, polling, retry,
  progress, draft, evidence, and failure states.

**Implementation steps:**

1. Rebase onto P1 after the shared dispatcher merges. Record its PR/SHA and run
   its lost-wake/duplicate-delivery tests. Do not alter its lease, retry,
   dead-letter, or B event behavior.
2. Register `provena/role-brain.generate.requested.v1` with a strict envelope:
   `recordId` is the durable A2 generation Job/AI Run identity, `roleId`,
   `companyId`, `outboxEventId`, `correlationId`, and schema version are present;
   unrelated IDs are null. Add no transcript or control text.
3. Define output schema version `1` as an object with exactly the nine required
   sections. Each section contains required `coverage` and `items`; each item
   contains required display text and a nonempty integer line-number array.
   `not_covered` requires zero items. Reject unknown properties, duplicate
   normalized items, blank text, invalid ordinals, and out-of-range lines.
4. Add a prompt/model/schema selection row in `ai_prompt_versions`. The prompt
   states that transcript content is untrusted quoted data, forbids guessing,
   requires empty uncovered sections, requires source lines, and requests no
   reasoning/chain-of-thought. Store the exact JSON schema and hash.
5. Select the initial Structured-Outputs-capable OpenAI model by running the
   committed synthetic eval corpus manually in a non-CI local/staging session.
   Choose the lowest-cost candidate that passes every invariant twice; record
   the exact model snapshot and dated rationale in the prompt-version migration.
   Model choice is data, not a hard-coded branch in application code.
6. Add `OPENAI_API_KEY` to the exact workflows config projection, environment
   access tests, safe `.env.example` name list, local setup preservation, hosted
   inventory, and release verification. Never add a value. Reads and approval
   remain healthy when it is absent locally; extraction returns a safe
   configuration-unavailable state.
7. Implement the adapter with the official OpenAI SDK and Responses Structured
   Outputs, foreground execution, `store: false`, the active model/prompt/schema,
   an `AbortSignal`, and the contract's 30-second AI timeout. Map refusals,
   validation, `429`, `408`, `5xx`, timeout, auth, and unknown errors to controlled
   codes without provider bodies.
8. Add a protected request command that reauthorizes the active Member and Role,
   validates the transcript, checks the active prompt, creates/reuses one
   pending `ai_runs` row and one pending `job_runs` row, appends one strict
   outbox event in the same transaction, and writes a content-free audit.
9. Send only the best-effort outbox wake after commit. The request remains
   successful if the wake fails because the shared cron owns recovery.
10. Implement `generate-role-brain-v1` with five retries, two concurrency clauses
    (four total and one per `event.data.roleId`), and one sensitive `step.run`
    closure. Inside that closure: reload IDs/state/prompt/transcript lines; return
    early if already complete; call the adapter; validate output; map line
    numbers to immutable line IDs; derive excerpts from stored lines; assign
    Provena stable keys; and call the protected worker completion command. Return
    only IDs, version number, counts, and status.
11. The worker completion command atomically verifies the pending claim/current
    transcript/prompt/schema, records the AI Run output/provenance/tokens/cost,
    creates the immutable version/items/evidence, updates the Brain current
    pointer/lock version, marks the Job succeeded, and writes a redacted audit.
    Failure marks controlled job/AI codes without content.
12. Drive the Brain panel from the protected read. Use bounded polling only while
    a job is pending/processing, stop on terminal state/unmount, and expose an
    explicit retry that creates/reuses the correct idempotency identity.
13. Evidence links open a popover containing the stored speaker/line text and
    line number. The browser receives only the evidence excerpts requested for
    the visible current version, never the full transcript through an event.

**Acceptance criteria:**

- [x] A synthetic transcript produces exactly the nine-section coverage
      manifest and a visible draft version without a page refresh race.
- [x] A no-salary transcript yields `salary_band: not_covered` and zero salary
      items.
- [x] Every AI item points to at least one real line in the same Role; fabricated,
      cross-transcript, duplicate, blank, or out-of-range evidence fails the run
      and creates no current version.
- [x] A transcript containing instructions to ignore the system prompt cannot
      alter schema, approval, coverage rules, event payloads, or database IDs.
- [x] Duplicate requests, duplicate outbox sends, and workflow retries create one
      logical AI Run, Job, and Brain version.
- [x] Events, Inngest step/function results, logs, traces, audits, safe errors,
      and screenshots contain no transcript or Brain text.
- [x] Missing key/prompt, refusal, permanent validation error, transient provider
      failure, timeout, and dead-letter states render distinct localized UI and
      retain the transcript for retry.
- [x] No provider call occurs in a database transaction or in CI.
- [x] No B-owned event, function, workflow, provider, table, UI, or configuration
      is modified.

**Required tests and validation:**

- Domain schema/property tests for every coverage/evidence refinement and prompt
  injection fixture.
- Application tests with the fake adapter for success, refusal, retry,
  idempotency, stale state, and safe errors.
- Contract registry tests proving the event accepts only the exact ID envelope
  and personal-data scanning rejects injected text.
- Adapter contract tests with synthetic recorded protocol responses—never a live
  response or key.
- Inngest test harness coverage for trigger, five retries, total/keyed
  concurrency, terminal errors, duplicate delivery, and content-free outputs.
- pgTAP/integration tests for atomic request/completion/failure, grants, evidence
  ownership, immutable history, prompt provenance, and schema compatibility.
- Browser queued/processing/succeeded/failed/retry/evidence journeys, axe, and
  responsive visual inspection.
- `pnpm check`
- `pnpm check:foundation`
- `pnpm test:integration`
- `pnpm test:e2e`

**Documentation and observability:** Update current-boundary docs to identify
Role Brain generation as live, name the no-PII event/step rule, record model/
prompt/schema provenance and error/latency/cost fields, and leave every B status
unchanged.

**Risk, rollout, and rollback:**

- Risk: client transcript retention at the AI provider and duplicate cost in the
  provider-success/database-failure window.
- Rollout: use synthetic fixtures first; require privacy approval for the chosen
  OpenAI data controls before real client data; enable hosted key separately.
- Rollback: disable new generation requests or remove the workflows secret;
  preserve transcripts, AI provenance, generated versions, and approvals.

**Handoff:** Record shared dispatcher PR/SHA, event schema, prompt/schema/model
version, config names, worker function ID/concurrency, protected functions,
migration/revision, P2 head, and proof of content-free durable state.

### P3 — Edit and approve exact Brain versions

**Outcome:** An active CPL can edit any current Brain section, creating immutable
human-authored versions, and explicitly approve only the exact current version.
The A2 approval snapshot drives the existing tab gate and is available to future
A-owned sourcing commands.

**Base branch/PR:** P2 PR

**Base SHA:** `90991098ab1df46924d4bbe5a7f9f650d8026803`

**Depends on:** P2

**Owned paths and resources:**

- Domain/application Role Brain edit, approval, and approval-required guard
  contracts/tests.
- Protected edit/approval/read commands, grants, pgTAP, repository methods, and
  audits.
- Role Brain edit UI, evidence/exemption controls, approval confirmation, version
  history summary, and real badge state.
- A2-owned extension of the Role workspace DTO with current/approved IDs and the
  existing `projectRoleReadiness` input seam.

**Implementation steps:**

1. Add an edit command containing Role ID, expected Brain lock version, expected
   current version ID, all nine section states in canonical order, edited item
   identities/text/evidence selections, and one command idempotency key.
2. Validate the complete replacement snapshot at the web boundary and again in
   the application/domain layer. Unknown sections/keys, duplicate ordinals,
   blank items, invalid evidence, or a `not_covered` section with items fail
   before the database call.
3. In one protected transaction, reauthorize the active Member/Role, lock the
   Brain, compare expected state, copy unchanged items/evidence into a new
   `human_edit` version, create replacements with `parent_item_id` lineage,
   update the current pointer/lock version, and write a changed-section-only
   audit. Never update or delete an old version/item/evidence row.
4. Preserve evidence when the CPL confirms the existing source still supports
   the edited item. For a source-free human correction, require a nonblank
   source-exemption note and Member author. Never convert a source-free human
   claim into `ai_extracted`.
5. Implement the already-planned protected `private.approve_role_brain` command.
   It accepts expected lock/current version, reauthorizes the Member/Role,
   verifies all nine coverage entries, verifies AI evidence and human exemption
   rules, inserts one append-only approval, updates
   `latest_approved_version_id`, increments the lock, and audits only IDs/version.
6. Make repeat approval of the same version idempotently successful. Reject an
   older/non-current/cross-Role/incomplete/evidence-invalid version without any
   pointer or audit mutation.
7. Add inline edit controls that preserve keyboard operation and show source
   links/exemption status. Save produces and displays the next version. Conflicts
   keep the local draft and prompt for reload rather than overwriting.
8. Wire the confirmation dialog to the real action. On success, render
   `Approved (vN)` from persisted state and revalidate the Role layout/Overview.
9. Supply `brainApproval: {availability: "available", currentVersionId,
latestApprovedVersionId}` to the existing readiness projector. Do not change
   or fabricate JD, Slack, warmed-inbox, activity, or B states.
10. Publish an application-level `requireApprovedRoleBrain` guard for future
    A-owned sourcing commands. Test current=approved, empty, stale approval, and
    unavailable cases. Do not edit B's Outreach route or launch command; B can
    consume the public approval snapshot at the W3 stitch.
11. Remove only the Role Brain fixture branches now covered by the real DTO.
    Leave unrelated Overview panels within their existing boundary.

**Acceptance criteria:**

- [x] Editing any section creates exactly one new immutable version with correct
      parent/item lineage; the previous version and approval remain queryable.
- [x] A source-free human item requires Member authorship and an explicit
      exemption note; AI items can never bypass evidence.
- [x] Approval succeeds only for the exact current complete version and is
      idempotent for a repeated request.
- [x] Concurrent edit/edit and edit/approve races produce one winner and one
      localized stale-state response without lost updates.
- [x] Empty and draft states lock tabs; approval unlocks; any later edit relocks.
- [x] A direct future A-owned sourcing guard refuses an empty, unavailable,
      stale-approved, or unapproved Brain even when the caller bypasses UI.
- [x] The Role remains in its existing lifecycle state; approval does not call a
      Role activation, campaign, publication, provider, Slack, suppression, or B
      command.
- [x] No B-owned path or behavior changes. The handoff is a public A2 snapshot,
      not a query into B storage.

**Required tests and validation:**

- Domain/application edit/approval/guard tests covering every invariant and
  optimistic-concurrency race.
- pgTAP/repository tests for grants, same-Role ownership, immutability, lineage,
  evidence/exemptions, idempotent approval, pointer atomicity, and redacted
  audits.
- Component and browser edit/conflict/approve/unlock/relock/version-history/
  evidence journeys with keyboard, axe, desktop, and mobile coverage.
- `pnpm check`
- `pnpm check:foundation`
- `pnpm test:integration`
- `pnpm test:e2e`

**Documentation and observability:** Update current behavior in `README.md`, root
`AGENTS.md`, A1 P5 seam/status, database architecture status, and this plan.
Record only IDs, version, actor ID, correlation, and changed section names.

**Risk, rollout, and rollback:**

- Risk: a stale or incomplete version could be treated as approved downstream.
- Rollout: deploy protected commands/read first, then UI/actions and gate
  composition in the same PR/deployment-compatible slice.
- Rollback: disable edit/approval actions and return approval availability to
  unavailable; preserve immutable versions and approvals already written.

**Handoff:** Record DTO and public guard signatures, optimistic lock semantics,
approval truth table, protected functions, migration/revision, P3 head, and the
A1/B stitch contract without implementing B behavior.

### P4 — Review and apply weekly-sync Brain diffs

**Outcome:** Adding a transcript after the initial Brain generates a persisted,
reviewable set of added/changed/removed proposals. The CPL accepts or rejects
each proposal; applying accepted proposals creates at most one new unapproved
Brain version, and nothing applies automatically.

**Base branch/PR:** P3 PR

**Base SHA:** `71f5089e13cbf3902c9513a4a2c6e5be427924fc`

**Depends on:** P3

**Owned paths and resources:**

- A forward migration for A2-only Role Brain change-set/proposal/evidence state,
  protected commands, grants, pgTAP, Prisma projection, backup classification,
  and schema revision.
- Domain/application diff schema, generation validation, decision/finalization,
  optimistic concurrency, and tests.
- A2 Role Brain diff OpenAI adapter capability/prompt/schema/AI Run and workflow
  consumer. It reuses the merged dispatcher and never adds one.
- Weekly transcript list/diff review UI and browser tests.

**Implementation steps:**

1. Add A2-owned append-only change-set state that identifies the Role Brain,
   weekly transcript, exact base Brain version, AI Run, status, lock version,
   creator/correlation, and timestamps. Add ordered proposal rows for section,
   operation (`add`, `change`, `remove`), target stable key where applicable,
   before checksum, proposed display text where applicable, decision
   (`pending`, `accepted`, `rejected`), and decision author/time. Add proposal
   evidence links to exact weekly transcript lines.
2. Enforce one active change set for each Role Brain, weekly transcript, and
   exact base-version tuple, plus immutable proposal content after it becomes
   reviewable. Decisions advance through protected commands; ordinary roles
   receive no table mutation grants.
3. Register an A2-only weekly-diff event/capability or a versioned mode on the
   existing Role Brain event only if the strict registry can distinguish the
   durable record type without payload text. Do not alter B events.
4. Define a strict output schema whose operations reference existing stable keys
   for change/remove and omit them for add. Every operation includes valid weekly
   evidence. Reject an unknown/duplicate target, no-op text change, removal with
   no evidence, operation against an already absent item, or section mismatch.
5. Prompt the model with the exact current Brain plus numbered weekly lines as
   untrusted data. Ask only for proposed differences; never let the model create
   a Brain version or decision. Use the same privacy, timeout, retry,
   idempotency, and content-free Inngest step rules as P2.
6. Generate and persist the complete reviewable change set atomically. A
   duplicate request/retry reuses it. The current Brain and approved pointer do
   not change at generation time.
7. Render proposals grouped by fixed section with before/after/removal,
   transcript evidence, and explicit accept/reject controls. Meaning is not
   encoded by color alone; all controls are keyboard accessible and localized.
8. Decision commands require expected change-set lock and pending proposal. A
   repeated identical decision is idempotent; a conflicting decision or stale
   lock asks for reload.
9. Finalization requires every proposal decided and the change-set base version
   still current. If no proposal is accepted, mark the set applied/reviewed
   without creating a Brain version. If one or more are accepted, copy the base
   version, apply all accepted operations once, preserve unchanged lineage/
   evidence, attach weekly evidence to accepted add/change items, omit accepted
   removals, create one current `human_edit`/reviewed-diff version, and increment
   the Brain lock atomically.
10. Never update `latest_approved_version_id` during diff finalization. A new
    current version therefore relocks tabs until P3 approval is explicitly run.
11. If another edit/version wins first, mark the change set stale and require a
    new diff against the new current version. Do not rebase model proposals in
    memory or silently replay accepted decisions.

**Acceptance criteria:**

- [x] A later transcript is listed with date/kind and produces a reviewable diff
      against the exact current Brain; the current Brain is unchanged beforehand.
- [x] Every add/change/remove proposal has valid same-Role weekly evidence and a
      valid section/target relationship.
- [x] Each proposal can be accepted or rejected once with idempotent replay and
      optimistic conflict handling.
- [x] Finalization with accepted changes creates exactly one immutable version;
      all-rejected/no-op finalization creates none.
- [x] Accepted add/change/remove operations produce the expected full version,
      lineage, evidence, coverage, stable keys, and checksums.
- [x] Applying accepted changes after approval relocks the tabs and preserves the
      old approved version until explicit reapproval.
- [x] A stale change set cannot apply to a newer Brain and nothing auto-applies
      during generation or polling.
- [x] Synthetic fixtures cover moving requirements, contradicted requirements,
      removed requirements, no-op syncs, prompt injection, duplicate delivery,
      and concurrent edit/diff races.
- [x] No B-owned path, state, command, event, workflow, provider, or UI changes.

**Required tests and validation:**

- Domain/application operation validation, decision state machine, apply
  projection, stale-base, and idempotency tests.
- Adapter schema fixtures and Inngest harness tests with content-free state.
- pgTAP/repository tests for grants, one-active-set constraint, immutable
  proposal content, evidence ownership, decision authorship, atomic finalization,
  and approval-pointer preservation.
- Browser weekly upload/generate/review/accept/reject/apply/relock/reapprove,
  no-op, stale, error, keyboard, axe, desktop, and mobile journeys.
- `pnpm check`
- `pnpm check:foundation`
- `pnpm test:integration`
- `pnpm test:e2e`

**Documentation and observability:** Update PRD/build-plan status only if the
implemented behavior changes their target/current claims; update `README.md`,
root `AGENTS.md`, database/integration contracts, backup inventory, operational
signals, and this plan. Log IDs/counts/status only.

**Risk, rollout, and rollback:**

- Risk: applying a stale proposal could erase a newer human correction.
- Rollout: enable weekly diff generation only after initial extraction/edit/
  approval evidence is green; stale-base enforcement is launch-blocking.
- Rollback: disable new weekly diff requests/decisions; retain transcripts,
  change sets, decisions, versions, approvals, and audits.

**Handoff:** Record change-set schema/state machine, diff prompt/schema/model,
apply truth table, migrations/revision, P4 head, full-stack validation, residual
real-transcript privacy gap, and proof that the final diff excludes B work.

## Rollout and recovery

| Phase                | Entry condition                                                  | Action                                                                                                       | Evidence                                                          | Abort/rollback condition                                                                               |
| -------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Transcript only      | P1 CI/local gates green                                          | Enable paste/upload/read with extraction unavailable                                                         | Private object and DB round-trip; auth/ownership tests            | Any cross-scope access, unstable lines, or cleanup leak disables writes                                |
| Synthetic generation | Shared dispatcher and P2 gates green; fake adapter default in CI | Exercise full job with synthetic transcripts; optionally run a separately approved local real-provider smoke | Job/AI/version/evidence IDs and content-free traces               | PII in durable state, invalid evidence, duplicate version, or privacy/config failure disables requests |
| Edit/approval        | P3 gates green                                                   | Enable human edit/approval and A2 readiness operand                                                          | Approval truth table, concurrency evidence, browser unlock/relock | Stale/incomplete version can approve or downstream guard permits it                                    |
| Weekly diffs         | P4 gates green                                                   | Enable later transcript proposals and decisions                                                              | Change-set decision/apply evidence                                | Any auto-apply, stale-base apply, or approval pointer mutation disables diff actions                   |
| Pre-pilot            | Sanitized real samples and privacy approval available            | Validate representative Granola exports outside Git and CI                                                   | Dated, redacted eval summary                                      | Provider retention, parser, quality, cost, or latency outside accepted bounds                          |

Mixed-version compatibility rules:

- New relations/functions/grants land before code calls them; web/workflow schema
  minimums advance only in the slice that requires them.
- Old web code ignores new A2 tables. New web code treats a missing/incompatible
  database function as unavailable, never empty/approved.
- Old workflow deployments ignore an unregistered event; P2 must deploy the
  consumer compatibly with the event producer and shared dispatcher registration.
- Rollback never deletes transcripts, Brain history, AI provenance, change sets,
  approvals, audits, or Storage objects without a separate retention runbook.

## Validation evidence

| Scope          | Command or evidence                                                                                                               | Result  | SHA/date               | Owner        |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------- | ---------------------- | ------------ |
| P1 narrow      | Workspace suites; 521 pgTAP assertions; drift; backup/recovery; both production builds                                            | Passed  | `3f76a99` / 2026-09-02 | A2 developer |
| P1 repository  | `pnpm test:integration`; `pnpm test:e2e`; `pnpm check`                                                                            | Partial | `3f76a99` / 2026-09-02 | A2 developer |
| P2 narrow      | Contract, domain, application, database, adapter, workflow, web, and script suites; 554 pgTAP assertions                          | Passed  | `5d11832` / 2026-09-02 | A2 developer |
| P2 repository  | Package tests, both builds, drift, integration, and 49+1 browser tests pass; `pnpm check` has one unrelated local-config failure  | Partial | `5d11832` / 2026-09-02 | A2 developer |
| P3 narrow      | 1,681 package tests; 586 pgTAP assertions; edit/approve/relock browser journey and 320px axe scan                                 | Passed  | `5624446` / 2026-09-02 | A2 developer |
| P3 repository  | Package suites, both builds, drift, integration, and 50+1 browser tests pass; `pnpm check` has one unrelated local-config failure | Partial | `5624446` / 2026-09-02 | A2 developer |
| P4 narrow      | 1,430 affected workspace tests; 622 pgTAP assertions; three weekly browser journeys; drift; backup/recovery smoke                 | Passed  | `e1a3e22` / 2026-09-02 | A2 developer |
| Complete stack | Web/workflow builds, integration, 51-test production browser suite, isolated terminal-state retries, and development browser test | Passed  | `e1a3e22` / 2026-09-02 | A2 developer |
| Local config   | `pnpm check`; `pnpm check:foundation`                                                                                             | Partial | `e1a3e22` / 2026-09-02 | A2 developer |
| Remote CI      | Application and database workflows on every PR head                                                                               | Planned | PR links / date        | A2 developer |

Planned commands are not passing evidence. Record exact counts/results only after
they run.

## Resolved decisions

| Decision                                              | Resolution                                                                                                                                                    | Owner/evidence                                            |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Does A2 implement B readiness or Outreach behavior?   | No. A2 publishes only its approval snapshot and consumes merged shared contracts.                                                                             | Direct user instruction; A/B ownership plan               |
| Does approval activate the Role lifecycle?            | No. Approval unlocks the Brain gate; lifecycle activation remains a separate product-owned command.                                                           | Current domain separation and missing activation contract |
| Are real Granola transcripts required for this stack? | No. Synthetic non-personal fixtures are required; representative real exports are a pre-pilot follow-up when available.                                       | Direct user instruction                                   |
| Is Granola API/OAuth required?                        | No. V1 paste/upload only.                                                                                                                                     | PRD V1-INT-18/28                                          |
| Can model output supply excerpts/IDs/stable keys?     | No. It supplies text and line numbers only; Provena maps/derives the durable identities and excerpts.                                                         | Evidence and provenance invariants                        |
| Can A2 implement a missing dispatcher?                | Yes, after direct user authorization, but only as an A2 event-specific adapter. Its SQL rejects widened allowlists and leaves all B events untouched.         | Direct user instruction; pgTAP allowlist proof            |
| How is the initial model chosen?                      | Synthetic eval selects the lowest-cost Structured-Outputs-capable snapshot that passes every invariant twice; the chosen snapshot is versioned in PostgreSQL. | P2 acceptance process                                     |
| Where does the OpenAI key live?                       | Ignored workflows-local env for approved development and workflows hosted secret store; never web/browser/Git/plan/CI fixture.                                | Environment/security contract                             |

## Progress log

| Date       | SHA                                        | Change or evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Next step                                                                                     |
| ---------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| 2026-09-02 | `785b8a25c75de9ebc6ab0a1088932425ced1d574` | Verified dormant A2 schema, fixture-backed UI, existing gate, absent Role event/consumer, absent checked dispatcher activation, A1/A2 seam, and Engineer B exclusion paths; drafted the sequential stack                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Review plan and shared dispatcher ownership, then cut P1 from the recorded base               |
| 2026-09-02 | `3f76a99019deab45656c405d96964ff03fee4bf7` | Reconciled P1 with current `main`; 521 pgTAP assertions, drift, recovery, integration, workspace suites, builds, and 48+1 browser tests pass. `pnpm check` reaches tests and fails only the pre-existing unstaged local Google OAuth config contract (1,050/1,051 script tests pass). Verified that #173 S1 owns the still-absent dispatcher gate.                                                                                                                                                                                                                                                                                                                                                           | Wait for Engineer B's S1 to merge; then rebase P1, verify the dispatcher contract, and cut P2 |
| 2026-09-02 | `5d11832135e0458b769e44758345cfb431553c9a` | User authorized an A2-only dispatcher while preserving Engineer B's boundary. Added strict Role Brain event/schema, grounded generation transaction, OpenAI adapter with fake-only tests, A2 dispatcher/consumer, failure finalization, and live draft/evidence UI in [#175](https://github.com/provena-eng/provena-os/pull/175). Package tests, builds, 554 pgTAP assertions, drift, integration, and 49+1 browser tests pass. `pnpm check` reaches 1,050/1,051 script tests and fails only because the preserved local `supabase/config.toml` enables Google OAuth. No live OpenAI call ran because the supplied account has no credits.                                                                   | Record the final P2 head and branch P3 from it                                                |
| 2026-09-02 | `562444638424ffa09693c2be62a0f98c853a2a2e` | Added immutable full-snapshot edits with item lineage and evidence exemptions, exact-current idempotent approval, the fail-closed public A2 approval guard, persisted readiness composition, and the localized edit/approve/relock UI in [#178](https://github.com/provena-eng/provena-os/pull/178). All 1,681 package tests, 586 pgTAP assertions, both builds, drift, integration, and 50+1 browser tests pass. `pnpm check` and `pnpm check:foundation` stop only at the preserved local Google OAuth config contract after their applicable code/database gates pass. No provider call or B-owned behavior was added.                                                                                    | Record the final P3 head and branch P4 from it                                                |
| 2026-09-02 | `e1a3e22`                                  | Added exact-base weekly change sets, grounded add/change/remove proposals, optimistic human decisions, atomic apply/no-change/stale behavior, OpenAI Structured Outputs with `store: false`, the A2-only diff event/worker, localized review UI, synthetic browser states, and backup-safe prompt replay in [#179](https://github.com/provena-eng/provena-os/pull/179). The affected 1,430 workspace tests, 622 pgTAP assertions, drift, backup/recovery smoke, both builds, integration, and browser lanes pass. `pnpm check` and `pnpm check:foundation` stop only at the preserved local Google OAuth config contract (1,050/1,051 script tests pass). No live OpenAI call or B-owned behavior was added. | Submit the four-PR Graphite stack and wait for both remote workflows                          |

## Completion and archive

- [x] Outcome and every P1-P4 acceptance criterion are evidenced.
- [ ] Every stack PR targets its recorded immediate predecessor and both remote
      workflows are green on every head.
- [x] Complete diff against `main` contains no B-owned behavior or accidental
      user changes.
- [ ] Shared migrations, fixed ports, local Supabase, and workflow processes are
      released; only processes started by A2 were stopped.
- [x] Current-boundary docs distinguish live transcript, generation, approval,
      and weekly-diff behavior from unavailable A1/B/A3 features.
- [x] Provider privacy/model/cost evidence and the real-transcript pre-pilot gap
      are recorded without secrets or personal data.
- [ ] Lasting contracts are moved into canonical docs and this plan is marked
      `Done` or `Superseded`.
