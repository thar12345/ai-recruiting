# Outreach provider spike decisions implementation plan

| Field                    | Value                                                              |
| ------------------------ | ------------------------------------------------------------------ |
| Status                   | `Draft`                                                            |
| Owner                    | Engineer B (outreach)                                              |
| Tracking                 | `N/A`                                                              |
| Target                   | V1 week 1 (F5), closed before B3, B5, and B6 implementation begins |
| Target branch            | `main`                                                             |
| Verified repository base | `c1ca6be46c9b37a61ac4ed897fa6b30202d8e6cc`                         |
| Last verified            | `2026-09-02`                                                       |
| Review cadence           | Daily while `Active`; closed by the Friday decision record (P6)    |

## Outcome

Answer, with evidence, every outreach-side provider question that can change
**how** the outreach machine is built rather than merely how it is configured.
Three of those answers can invalidate design work if they arrive late:
Slack's cross-workspace modal, the ordered Instantly account type, and
HeyReach's send receipt. This plan exists so that no B-side slice is built
against a documented assumption that a one-hour probe could have falsified.

`docs/INTEGRATION_API_READINESS.md` holds the technical detail and remains the
authority for every provider fact. This plan holds only the decisions, their
owners, their deadlines, and their consequences for delivery. It is temporary:
when the Friday decisions land in ADR-0004, the PRD, and the dossier's lock
register, this plan is `Done`.

### Success measures

- Every row of the **Open decisions** table has a recorded `go`,
  `conditional go`, or `fallback`, each backed by sanitized fixtures committed
  under `packages/contracts`, not by a documentation citation.
- ADR-0004 records the observed two-workspace result and its date; B5 has not
  been implemented before that record exists.
- The ordered Instantly account type is stored on the inbox row, and both the
  warm-up threshold and the daily cap are readable as policy configuration
  rather than literals in code.
- No email, LinkedIn message, or Slack card reached a real candidate or client
  during the spike week.
- Build work whose provider answer is still open has not started; build work
  that is provider-independent has progressed in parallel.

## Current evidence

| Claim                                                                                                                                                                                                                                                                              | Evidence or reproduction                                                        | Source/path                                                                          | Verified at            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------- |
| The V1 relational baseline exists, precreated, empty, and default-deny; outreach slices evolve tables rather than create them                                                                                                                                                      | `grep -rhoE 'create table app\.[a-z_]+' supabase/migrations/`                   | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql`, ADR-0006 | `c1ca6be` / 2026-08-31 |
| Outreach-side tables are present: `sending_domains`, `sending_inboxes`, `campaigns`, `campaign_versions`, `campaign_steps`, `campaign_memberships`, `sequence_enrollments`, `sequence_step_executions`, `conversations`, `messages`, `replies`, `submissions`, `triage_edge_cases` | same command                                                                    | `supabase/migrations/`                                                               | `c1ca6be` / 2026-08-31 |
| Durable-delivery tables are present: `outbox_events`, `webhook_inbox`, `webhook_dedupe_keys`, `idempotency_records`, `provider_connections`, `provider_object_mappings`, `integration_sync_cursors`                                                                                | same command                                                                    | `supabase/migrations/`, ADR-0005                                                     | `c1ca6be` / 2026-08-31 |
| The candidate state machine is checked and is the only door for state change                                                                                                                                                                                                       | `packages/domain` `evaluateCandidateTransition`; `private.transition_candidate` | `docs/BUILD_PLAN.md` F2 note                                                         | `c1ca6be` / 2026-08-31 |
| A seed fixture gives B a full Ready pool without any of A's features                                                                                                                                                                                                               | `pnpm local:setup && pnpm db:seed`                                              | `scripts/seed`, `docs/BUILD_PLAN.md` F4 note                                         | `c1ca6be` / 2026-08-31 |
| No provider adapter, campaign, reply, or Slack mutation is live in the repository                                                                                                                                                                                                  | Repository boundary statement                                                   | `AGENTS.md`, `README.md`                                                             | `c1ca6be` / 2026-08-31 |
| Every provider claim behind this plan is `Documented`, never `Contractual`; the Instantly plan, ordering entitlement, simulated quote, and `last_name` rule became `Observed` on 2026-09-02                                                                                        | Evidence-label policy; "Observed on 2026-09-02"                                 | `docs/INTEGRATION_API_READINESS.md` — `## Evidence labels`, `## Instantly`           | `eae383e` / 2026-09-02 |

### Known gaps and assumptions

- **Slack's decisive path is not promised anywhere.** External member clicks a
  Provena-authored button, our installing-side endpoint receives the
  `trigger_id`, our bot token opens the modal, the external member submits it.
  Each half is documented; the whole chain is not. Resolved by P2.
- **Instantly's ordered account type is unknown and it decides two numbers.**
  Pre-warmed products are marketed as usable immediately, DFY AirMail is guided
  at roughly three weeks and caps near 20/day against PRD V1-OUT-5's flat
  30/day. The domain is ordered in week one, before anything has been measured.
  Resolved by P3.
- **HeyReach `SendMessage` returns HTTP 200 with an empty body** and documents
  no idempotency key or created-message ID, so a lost response is
  indistinguishable from a delivered message. Its embedded messages also carry
  no stable ID. Resolved by P5.
- **Crustdata Contact Enrich is documented as Enterprise-or-higher, with
  self-serve keys receiving 403.** Publish-time enrichment has no data source if
  the selected plan lacks it, and the dossier and `BUILD_PLAN.md` disagree about
  whether A or B owns that lock. Resolved by P1 and the first **Open decisions**
  row.
- **Instantly webhooks may be plan-gated** (help material places them on Hyper
  Growth and above), define no HMAC signature, publish no universal delivery ID,
  and retain activity for only three days. Resolved by P4.
- **PRD V1-TRI-13 has no documented provider path**: `PATCH /leads/{id}` does
  not permit changing the email field, so "use my other email" cannot resume in
  place without either losing sequence position or replaying earlier steps.
  Resolved by P4.
- **The 4–5 day warm-up (V1-OUT-27) is a judgement, not a documented fact.** One
  pilot domain cannot prove it. The spike's job is to make it observable and
  reversible, not to validate it.

## Scope

### In scope

- The six B-owned provider questions in the **Open decisions** table, each
  probed with synthetic identities and closed with a written decision.
- Sanitized request/response fixtures and raw provider schemas under
  `packages/contracts`, with contract tests for success, empty, duplicate,
  rate-limited, timeout, and ambiguous-outcome paths.
- The Friday decision record, the ADR-0004 amendment, and the PRD amendments the
  answers force (at minimum V1-OUT-5's daily cap).
- Naming which B backlog rows are unblocked and which are held, so parallel
  build work does not drift into a blocked area.

### Non-goals

- Implementing B5 (Slack approval), B6 (HeyReach send), or the contact
  enrichment adapter. Those begin only after their rows close.
- Crustdata search, Crustdata profile enrichment, and Crunchbase. Owner A holds
  those locks; the contact-enrichment ownership conflict is recorded here only
  because it blocks B's publish path.
- Any real order, real send, external-workspace installation, hosted mutation,
  or contact with a real candidate or client.
- Production deployment, release dispatch, and credential rotation.

### Constraints

- Synthetic or explicitly consented test identities only. Message bodies,
  candidate contact details, and provider payload PII must not enter Git,
  Inngest event data, logs, or traces.
- A paid done-for-you order is an external financial side effect. Simulation
  first; a real order requires explicit account-owner approval, and the approval
  and its scope are recorded in the progress log.
- Provider credentials follow ADR-0003. No key appears in a fixture, an event, a
  plan, or a pull request.
- The local Supabase, web, workflow, and Inngest services use fixed ports and
  shared Docker state. `pnpm check:foundation` resets local Supabase data.
  Concurrent agents must serialize any database-backed work.
- Supabase SQL migrations are the sole DDL authority. This plan expects to add
  none; if a probe proves a column is missing, that migration is its own slice,
  serialized against the revision head.

## Sources and decisions

| Question                                                         | Authority                                                          | Consequence for this plan                                                                                                  |
| ---------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| May a campaign launch on an inbox that has not finished warming? | PRD V1-OUT-4                                                       | Hard block, enforced in the launch server action. The spike may not introduce an operator override.                        |
| What is an inbox's daily cap?                                    | PRD V1-OUT-5 states 30/day, configurable downward only             | If the ordered product caps lower, the PRD is wrong for our account and P6 amends it. The cap derives from account type.   |
| When is an inbox safe to send from?                              | PRD V1-OUT-26, V1-OUT-27                                           | Gate is elapsed time **and** `stat_warmup_score`, both stored; the "safe to send from" date is the output, not the input.  |
| Which Slack topology does V1 use?                                | ADR-0004                                                           | B5 may not be implemented until ADR-0004 records the observed result. A failure reshapes onboarding, tokens, and dedupe.   |
| How does a durable side effect reach a provider?                 | ADR-0005, dossier `### Durable side-effect pattern`                | Intent persisted before the call; outbox dispatch; reconcile before retry. No provider call inside a database transaction. |
| Where do provider credentials live?                              | ADR-0003                                                           | Server-side only; never in Inngest event data or fixtures.                                                                 |
| Is in-OS LinkedIn send in V1?                                    | PRD V1-TRI-21 (Should), `docs/BUILD_PLAN.md` cut line 1            | Copy reply is the committed path. In-OS send ships only on a P5 `go`, decided this week and not deferred to W8.            |
| Is there an Auto-reply reply category?                           | PRD V1-TRI-2 (cut), `docs/BUILD_PLAN.md` B4                        | Three labels only. Wireframe `3b` has no target; the Instantly out-of-office resume gate is out of V1.                     |
| Who owns the contact-enrichment lock?                            | `docs/BUILD_PLAN.md` interface contracts vs. dossier lock register | Unresolved conflict; recorded under **Open decisions** and settled in P1 rather than assumed either way.                   |

## Architecture and contract impact

| Surface                  | Current behavior                                             | Intended change                                                                                    | Compatibility or failure concern                                                                      |
| ------------------------ | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Product/domain           | Candidate state machine checked; no outreach command is live | None. Spikes must not introduce domain rules ahead of their vertical slice                         | A probe that writes product state would make a fixture look like a feature                            |
| Data/migrations          | V1 baseline precreated, empty, default-deny                  | None expected. A missing column becomes its own serialized migration slice                         | Parallel agents contending on the revision head; `pnpm check:foundation` resets local data            |
| API/events/serialization | `packages/contracts` has no provider schemas                 | Add raw provider schemas plus normalized mappings, kept separate, with sanitized fixtures          | Tolerant inbound, strict outbound. Never weaken a schema to `any` to absorb an unknown enum           |
| UI/copy/accessibility    | Recruiting screens are fixtures                              | None in this plan; UI work proceeds in the unblocked backlog rows                                  | A disabled Launch button must name its unmet gate (V1-SCR-10), including "health 72, needs 90"        |
| Providers/workflows      | No adapter is live                                           | Disposable probes only, plus the decision on which adapters may be built                           | Documented behavior is not observed behavior; a provider success response is not a contract           |
| Config/security/privacy  | Credentials per ADR-0003                                     | Warm-up threshold, time floor, and daily cap become stored policy values keyed by account type     | The PRD's escalation path ("the number goes back up") must be a settings change, not a deploy         |
| Operations/observability | Outbox and webhook inbox tables exist unused                 | Record bounce rate, complaint rate, warm-up score, and elapsed clock per inbox from the first send | Instantly retains webhook activity for three days only; reconciliation must not depend on that window |

### Invariants

- Suppression, authorization, approval, and valid state transitions fail closed,
  including while a provider is failing.
- Durable intent is persisted before any external side effect, and an ambiguous
  outcome is reconciled against provider resources before any retry. Never blind
  resend to a person.
- No message body, candidate email, phone number, or provider payload PII enters
  events, logs, traces, or committed fixtures.
- The warm-up gate is a hard block with no operator override.
- The provider is an adapter, never an alternate source of truth; Slack is
  transport, not canonical approval state.
- Every webhook delivery lands in the durable inbox before it mutates anything,
  and an unknown event type is accepted without state change.

### Failure and degraded behavior

- **Slack gate fails (P2):** invoke the client-workspace installation fallback
  immediately and amend ADR-0004 before any B5 code. This changes per-client
  onboarding, token ownership and rotation, company-to-installation mapping,
  message authorship and `chat.update` token selection, event dedupe across
  installations, and possibly distribution requirements.
- **Instantly webhooks not entitled (P4):** ingress degrades to polling
  canonical provider resources on a cursor. Triage still works; latency rises.
- **HeyReach send no-go (P5):** Copy reply becomes the final product contract
  and `3c` ships as drawn. Read-sync is unaffected.
- **Contact Enrich not entitled (P1):** no candidate becomes email-eligible.
  Publish still records intent; the LinkedIn-only path carries the pilot while
  Clay is evaluated behind the same port.
- **Ordered product caps below 30/day (P3):** the cap derives from account type
  and P6 amends V1-OUT-5. No code carries the literal.
- **Ambiguous provider response anywhere:** the transition stays pending, the
  operator sees the ambiguity, and reconciliation runs before any retry.

## Delivery graph

```text
P1
├──► P2 ──────────────┐
├──► P3 ──► P4 ───────┤
└──► P5 ──────────────┴──► P6
```

| ID  | Outcome                                                          | Branch                                | Base branch/PR | Base SHA                                   | Depends on | Owner      | Status     | PR    |
| --- | ---------------------------------------------------------------- | ------------------------------------- | -------------- | ------------------------------------------ | ---------- | ---------- | ---------- | ----- |
| P1  | Account, plan, and entitlement inventory for every B provider    | `spike/b-provider-entitlements`       | `main`         | `92a1ed2b47458f9dfdbfa7abc32522757cb1d7e4` | `N/A`      | Engineer B | Superseded | `N/A` |
| P2  | Slack two-workspace gate result and ADR-0004 amendment           | `spike/b-slack-connect-gate`          | `main`         | `92a1ed2b47458f9dfdbfa7abc32522757cb1d7e4` | `P1`       | Engineer B | Planned    | `N/A` |
| P3  | Instantly provisioning and warm-up observability, no activation  | `spike/b-instantly-warmup`            | `main`         | `92a1ed2b47458f9dfdbfa7abc32522757cb1d7e4` | `P1`       | Engineer B | Superseded | `N/A` |
| P4  | Instantly campaign draft, webhook ingress, existing-thread reply | `spike/b-instantly-campaign-webhooks` | `main`         | `92a1ed2b47458f9dfdbfa7abc32522757cb1d7e4` | `P1, P3`   | Engineer B | Planned    | `N/A` |
| P5  | HeyReach read-sync evidence and the in-OS send go/no-go          | `spike/b-heyreach-sync`               | `main`         | `92a1ed2b47458f9dfdbfa7abc32522757cb1d7e4` | `P1`       | Engineer B | Planned    | `N/A` |
| P6  | Friday decision record and the document amendments it forces     | `docs/f5-outreach-decisions`          | `main`         | `92a1ed2b47458f9dfdbfa7abc32522757cb1d7e4` | `P1…P5`    | Engineer B | Planned    | `N/A` |

### Stack rules

- Each spike branches from `main` at the recorded SHA. They are deliberately not
  stacked: their artifacts are disjoint, and a blocked provider must not hold up
  an unblocked one.
- A spike lands fixtures, schemas, contract tests, and a written decision. It
  does not land a product feature; a probe script lives under the spike branch
  or is discarded, never promoted into a slice without review.
- P6 is documentation-only and merges last, after every other row records its
  result.
- Rebase and re-verify if `main` moves materially, in particular when the
  in-flight PRD and build-plan pull request from
  `feat/review-evidence-and-company-facts` merges.

## Concurrency and conflict map

| Path or resource                                                    | Writers/users              | Conflict or side effect                                                                  | Coordination rule                                                                                                                     | Owner      |
| ------------------------------------------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Local Supabase, web, workflow, Inngest fixed ports and Docker state | Every spike, every agent   | `pnpm check:foundation` resets local data; concurrent runs corrupt each other's fixtures | One database writer at a time. Any parallel agent works in its own `git worktree` and must not run database-backed gates concurrently | Engineer B |
| `supabase/migrations/` and the schema revision head                 | Any slice adding DDL       | Two migrations racing the revision head break the schema locks                           | This plan expects no migration. If one is required it becomes a separate serialized slice, announced first                            | Engineer B |
| `packages/contracts`                                                | `P2, P3, P4, P5`; Owner A  | Shared package, separate provider files                                                  | One file per provider; no shared barrel edits inside a spike branch                                                                   | Engineer B |
| `docs/adr/0004-slack-connect-topology.md`                           | `P2`                       | ADR is the architecture authority for B5                                                 | `P2` only; no other slice edits it                                                                                                    | Engineer B |
| `docs/PRD.md`, `docs/BUILD_PLAN.md`                                 | `P6`; a concurrent session | A parallel session is already amending both on `feat/review-evidence-and-company-facts`  | `P6` only, and only after that pull request merges. Re-read before editing                                                            | Engineer B |
| `docs/INTEGRATION_API_READINESS.md` lock register                   | `P6`; Owner A              | Both engineers update rows in one table                                                  | B updates B-owned rows only; A's rows are left untouched                                                                              | Engineer B |
| Provider accounts (Instantly, HeyReach, Slack test workspaces)      | `P2, P3, P4, P5`           | A shared account makes two probes interfere, and orders cost money                       | One probe per account at a time; a paid order needs recorded approval                                                                 | Engineer B |

### Handoff contract

- A spike is handed off with: the sanitized fixtures it captured, the decision
  (`go` / `conditional go` / `fallback`), the exact evidence for that decision,
  and the backlog rows it unblocks or holds.
- Engineer B resolves conflicts inside B-owned paths. The contact-enrichment
  ownership question is resolved jointly with Owner A and recorded in the
  dossier's lock register, not settled unilaterally here.
- Local processes started by a spike are stopped by that spike. Disposable
  provider objects (draft campaigns, synthetic leads, test webhooks) are deleted
  or clearly named as spike artifacts.

## Slice details

### P1 — Account, plan, and entitlement inventory

**Status (2026-09-02):** Superseded for Instantly by
[`sending-infrastructure-completion.md`](./sending-infrastructure-completion.md),
whose observation slice (S0, on branch `docs/sending-infrastructure-plan-instantly`
until that revision merges) ran the Instantly inventory. The result is recorded
under "Observed on 2026-09-02" in
[`INTEGRATION_API_READINESS.md`](../INTEGRATION_API_READINESS.md): Hyper
Growth plan, DFY ordering entitled with a payment method on file, and webhook
event types readable. The HeyReach, Slack, and Crustdata rows have not run and
no live plan owns them.

**Outcome:** For every provider B touches, a recorded answer to "does the
selected account actually have this endpoint", before any probe is designed
around assuming it does.

**Base branch/PR:** `main`

**Base SHA:** `92a1ed2b47458f9dfdbfa7abc32522757cb1d7e4`

**Depends on:** `N/A`

**Owned paths and resources:**

- `packages/contracts` — provider entitlement fixtures
- Provider account consoles — read-only inspection

**Behavior and boundaries:**

- Record plan tier, enabled endpoints, granular scopes, and observed rate
  headers for Instantly, HeyReach, and Slack, plus the Crustdata Contact Enrich
  entitlement that gates B's publish path.
- Query entitlements; do not order, send, or install anything.
- Capture the raw provider error for every endpoint that returns 401/403 — the
  error text is the evidence, not a summary of it.

**Acceptance criteria:**

- [ ] Instantly: plan tier recorded, and whether the webhook API group and the
      done-for-you order endpoint are enabled.
- [ ] HeyReach: whether `GetConversationsV3`, `GetChatroom`, `SendMessage`,
      `StopLeadInCampaign`, lead import, and webhooks are enabled on the plan.
- [ ] Slack: whether the app is internal, commercially distributed, or
      Marketplace-bound, and which history limits follow from that.
- [ ] Crustdata: whether `POST /person/contact/enrich` returns data or 403 for
      our key, with the raw response captured.
- [ ] The contact-enrichment ownership conflict is raised with Owner A and its
      resolution recorded.
- [ ] No credential value appears in any fixture, log, or commit.

**Validation:**

- `pnpm test --filter @provena/contracts` — entitlement fixtures parse against
  committed schemas
- `pnpm check` — repository gate before handoff

**Documentation and observability:** Update the B-owned rows of the dossier's
`## API lock register` from `Documented` toward `Observed`.

**Risk, rollout, and rollback:**

- Risk: a missing entitlement discovered here can hold an entire backlog row;
  that is the point of running it first.
- Rollout: read-only; nothing to roll out.
- Rollback: `N/A` — no state changes.

**Handoff:** The entitlement table. P2–P5 may not begin a probe whose endpoint
P1 recorded as unavailable.

### P2 — Slack two-workspace gate

**Outcome:** Observed proof that an external Slack member can drive the full
approval interaction using our installing-side token — or the recorded failure
that invokes the client-workspace fallback before B5 is designed.

**Base branch/PR:** `main`

**Base SHA:** `92a1ed2b47458f9dfdbfa7abc32522757cb1d7e4`

**Depends on:** `P1`

**Owned paths and resources:**

- `docs/adr/0004-slack-connect-topology.md` — the decision this slice exists to
  record
- `packages/contracts` — Slack interaction payload fixtures
- Two test workspaces plus one real external member

**Behavior and boundaries:**

- Walk the whole gate matrix in the dossier's
  `### Two-workspace gate matrix`: card visibility, button delivery, modal open,
  modal submit and cancel, root and thread events, edit and delete, card update
  with the correct token and with the wrong one, replay and reordering, bot
  visibility, disconnect and reconnect, rate limiting, and the security cases.
- Verify the raw request body before parsing; reject timestamps beyond five
  minutes; compare signatures in constant time; acknowledge within three
  seconds; open the modal immediately because `trigger_id` expires in roughly
  three seconds; move every durable action behind the acknowledgement.
- Identify the actor by stored publication provenance and a signed opaque
  reference carried in `private_metadata`, never by email or display name, and
  never by trusting client-supplied state.
- Treat `response_url` values as secrets.

**Acceptance criteria:**

- [ ] An external member's click produces exactly one verified `block_actions`
      ingress with installation provenance captured.
- [ ] The installing-side bot token opens a modal for that external member
      inside the trigger window, and the submission mutates exactly once.
- [ ] Cancel produces `view_closed` with `notify_on_close: true` and mutates
      nothing.
- [ ] A replayed `event_id`, a repeated action payload, and reordered decisions
      all produce one legal transition.
- [ ] A wrong-token `chat.update` fails without corrupting stored state.
- [ ] Invalid signature, stale timestamp, malformed body, and unauthorized actor
      all fail closed.
- [ ] ADR-0004 records the result, its date, and the chosen topology.

**Validation:**

- `pnpm test --filter @provena/contracts` — committed payload fixtures parse
- `pnpm check` — repository gate before handoff

**Documentation and observability:** ADR-0004 amended; dossier Slack lock rows
updated; committed payload fixtures become the B5 regression suite.

**Risk, rollout, and rollback:**

- Risk: a failure here is the largest single design change on B's side. It must
  be known by week 2, not week 6.
- Rollout: test workspaces only; no client workspace is touched.
- Rollback: delete the test app and its synthetic channel.

**Handoff:** The gate matrix with a pass or fail per row, the committed
fixtures, and the ADR amendment. B5 remains held until this lands.

### P3 — Instantly provisioning and warm-up observability

**Status (2026-09-02):** Superseded by
[`sending-infrastructure-completion.md`](./sending-infrastructure-completion.md).
The simulation half ran on 2026-09-02 and is recorded in
[`INTEGRATION_API_READINESS.md`](../INTEGRATION_API_READINESS.md): a Google
DFY (`email_provider 1`) quote for one domain and three mailboxes is valid at
$15/domain/yr and $5/mailbox/mo, and a blank `last_name` rejects the whole
order. The pilot order, warm-up sync, and the observed health series belong to
that plan's warm-up sync and ordering slices; the time floor and health
threshold are already stored in `app.sending_warmup_policy`.

**Outcome:** The pilot domain is ordered deliberately with its type recorded,
the warm-up clock is observable, and the readiness gate exists as stored policy
rather than a number typed into code.

**Base branch/PR:** `main`

**Base SHA:** `92a1ed2b47458f9dfdbfa7abc32522757cb1d7e4`

**Depends on:** `P1`

**Owned paths and resources:**

- `packages/contracts` — Instantly account and warm-up schemas plus fixtures
- The pilot Instantly account and its domain order

**Behavior and boundaries:**

- Run the done-for-you order in simulation first; a real order proceeds only on
  recorded account-owner approval.
- Persist the intended order and a deterministic fingerprint before any real
  call. No idempotency key is documented, so an ambiguous timeout is reconciled
  through the order and account listing APIs before any retry.
- Treat warm-up enable as a background job: poll to completion, then read the
  account. An HTTP acceptance is not proof warm-up started.
- Record `warmup_status`, `timestamp_warmup_start`, `stat_warmup_score`,
  `setup_pending`, provider, status, `daily_limit`, `enable_slow_ramp`, and the
  account type.
- Do not encode plan or marketing constraints as permanent domain rules.

**Acceptance criteria:**

- [ ] Simulation returns the intended account type, quantity, constraints, and
      price before any charge.
- [ ] The ordered account type is stored on the inbox row, and the daily cap is
      derived from it rather than from a literal.
- [ ] Warm-up start time, health score, and slow-ramp state are all readable,
      and slow ramp is explicitly enabled rather than left to a default.
- [ ] The readiness gate is a function of elapsed time **and** health, with both
      the time floor and the health threshold stored as configuration a settings
      change can move without a deploy.
- [ ] A launch attempt against a warming inbox is rejected in the server action,
      not merely by a disabled button, and the rejection names the unmet gate.
- [ ] Bounce rate and spam-complaint rate are queryable per inbox from the first
      send.

**Validation:**

- `pnpm test --filter @provena/contracts` — account and warm-up fixtures parse
- `pnpm check` — repository gate before handoff

**Documentation and observability:** If the cap differs from 30/day, record it
for P6's PRD amendment. Update the dossier's Instantly warm-up lock row.

**Risk, rollout, and rollback:**

- Risk: the warm-up clock is the longest lead time in setup; a late order delays
  the first send.
- Rollout: order in week one so the clock runs while other work proceeds.
- Rollback: an ordered domain cannot be un-ordered. This is why simulation and
  explicit approval precede it.

**Handoff:** Account type, warm-up start timestamp, observed health series, and
the stored policy values. P4 needs a live account to draft against.

### P4 — Instantly campaign draft, webhook ingress, and existing-thread reply

**Outcome:** Reply ingress and thread sending are proven against real payloads,
with duplicate, gap, and ambiguous-response behavior defined — without
activating a campaign or contacting a real person.

**Base branch/PR:** `main`

**Base SHA:** `92a1ed2b47458f9dfdbfa7abc32522757cb1d7e4`

**Depends on:** `P1, P3`

**Owned paths and resources:**

- `packages/contracts` — Instantly campaign, lead, webhook, and email schemas
- A development webhook endpoint with an application-generated `Authorization`
  value

**Behavior and boundaries:**

- Draft a campaign with every critical control set explicitly — `stop_on_reply`,
  daily limits, risk and bounce protection, sender membership, schedule and
  timezone, slow ramp. Never depend on a provider default.
- Import synthetic leads in bulk and map every input index to a provider
  outcome. Do not activate.
- Authenticate webhooks with a high-entropy header value compared in constant
  time; no HMAC contract is documented, so do not claim one. Build a
  deterministic delivery fingerprint from stable event content and keep the
  provider resource ID as the stronger effect key where present.
- Call the event-types endpoint during setup; accept unknown event names into
  the inbox without mutating state, and alert.
- Persist a reply intent before calling the reply endpoint. The formal schema
  field governs; one narrative spelling in the docs is a typo.
- Probe V1-TRI-13 honestly: the documented `PATCH /leads/{id}` does not permit
  changing the email field. If no safe representation exists, the answer is a
  manual provider workflow with the campaign left paused — not an invented local
  "resumed" state.

**Acceptance criteria:**

- [ ] The development webhook authenticates and captures real synthetic payloads
      for sent, reply, bounce, unsubscribe, sequence-completed, and account-error
      transitions. A generic provider test event is not sufficient.
- [ ] Duplicate deliveries do not duplicate a domain reply, and a deliberate
      delivery gap is repaired by polling provider resources rather than by the
      three-day activity view.
- [ ] Webhook disablement after repeated failures is detected and surfaced.
- [ ] An existing-thread reply and an introduction each send exactly once and
      reconcile after a deliberately lost response.
- [ ] No campaign can activate before approval, suppression, contact
      verification, and the internal safe-date check have all passed.
- [ ] V1-TRI-13 has either an observed safe next step with no duplicated prior
      send, or a recorded manual fallback.

**Validation:**

- `pnpm test --filter @provena/contracts` — webhook and email fixtures parse,
  including an unknown event type
- `pnpm check` — repository gate before handoff

**Documentation and observability:** Record the address-replacement decision for
P6. Update the dossier's Instantly campaign, webhook, and reply lock rows.

**Risk, rollout, and rollback:**

- Risk: an accidental activation contacts real people. Keep the campaign in
  draft and the lead list synthetic throughout.
- Rollout: development webhook and draft campaign only.
- Rollback: delete the draft campaign, synthetic leads, and test webhook.

**Handoff:** Payload fixtures per event type, the dedupe key decision, and the
V1-TRI-13 answer. B4's edge-case banners depend on the last of these.

### P5 — HeyReach read-sync evidence and the in-OS send decision

**Outcome:** LinkedIn replies sync reliably into one inbox, and the in-OS send
question is answered this week rather than in week eight.

**Base branch/PR:** `main`

**Base SHA:** `92a1ed2b47458f9dfdbfa7abc32522757cb1d7e4`

**Depends on:** `P1`

**Owned paths and resources:**

- `packages/contracts` — HeyReach conversation, chatroom, and send schemas
- The selected HeyReach account and synthetic conversations

**Behavior and boundaries:**

- Sweep `GetConversationsV3` with a frozen `to` timestamp and identical filters
  for the whole cursor sweep; treat `nextCursor` as resumable state for that
  fixed query and keep the watermark as separate cross-sweep state. Advance the
  watermark only after a complete sweep commits.
- Hydrate every changed conversation through `GetChatroom` unless the probe
  proves the V3 embedded array is complete.
- Dedupe on a scoped composite hash, since no stable message ID is documented.
  Never use the body alone as identity, and never let a body enter an event or
  a log.
- For send: persist an intent and a unique synthetic marker before calling, then
  poll the chatroom after a success and again after a deliberately interrupted
  response. If a deterministic receipt cannot be recovered without exposing an
  ugly marker to a recipient, classify in-OS send as a no-go.
- Do not treat HeyReach auto-tags as Provena's reply classification.

**Acceptance criteria:**

- [ ] A fixed-`to` cursor sweep plus overlap polling produces no lost and no
      duplicated domain reply.
- [ ] Account, campaign, and conversation attribution is unambiguous.
- [ ] 429 and partial provider failure resume without checkpoint loss.
- [ ] `StopLeadInCampaign` is proven to stop future provider actions, to be safe
      when repeated, and to be reconcilable — otherwise LinkedIn launch is not
      suppression-safe.
- [ ] A written `go` or `no-go` for in-OS send, with the response-loss evidence
      that justifies it.
- [ ] On `no-go`, Copy reply is recorded as the final product contract.

**Validation:**

- `pnpm test --filter @provena/contracts` — conversation and chatroom fixtures
  parse; the composite dedupe key is unit-tested against near-identical messages
- `pnpm check` — repository gate before handoff

**Documentation and observability:** Update the dossier's HeyReach lock rows and
the `docs/BUILD_PLAN.md` B6 row if the send decision is `no-go`.

**Risk, rollout, and rollback:**

- Risk: a duplicate LinkedIn message to a real person is unrecoverable. Use
  synthetic conversations only.
- Rollout: read-only polling first; send probed last.
- Rollback: delete synthetic conversations and any test webhook.

**Handoff:** The dedupe key, the sweep checkpoint design, and the send decision.
B6 is designed from these three.

### P6 — Friday decision record and document amendments

**Outcome:** Every provider question B owns has a dated written decision in its
canonical document, so no later slice has to re-derive it.

**Base branch/PR:** `main`

**Base SHA:** `92a1ed2b47458f9dfdbfa7abc32522757cb1d7e4`

**Depends on:** `P1, P2, P3, P4, P5`

**Owned paths and resources:**

- `docs/INTEGRATION_API_READINESS.md` — B-owned lock register rows only
- `docs/PRD.md` — the amendments the answers force
- `docs/BUILD_PLAN.md` — B backlog rows whose scope changed
- This plan — status moves to `Done`

**Behavior and boundaries:**

- Record `go`, `conditional go`, or `fallback` for every B row, each with its
  evidence, and never a provisional yes where the answer has not arrived.
- Amend V1-OUT-5 if the ordered account type caps below 30/day.
- Amend V1-TRI-21 and the B6 row if in-OS LinkedIn send is a no-go.
- Amend V1-TRI-13 if address replacement has only a manual path.
- Move lasting decisions into the PRD, ADR-0004, or the dossier — not into this
  plan, which is deleted or marked `Done`.

**Acceptance criteria:**

- [ ] Every **Open decisions** row has a status other than `Open`.
- [ ] Each amended requirement states what changed and why, in the PRD's own
      voice rather than as a note about a spike.
- [ ] The dossier's B-owned lock rows cite observed evidence, not documentation.
- [ ] Any unanswered commercial question has a named owner and an explicit
      statement that it blocks activation.

**Validation:**

- Prettier on touched files, `git diff --check`, and a link/path/command check —
  the documentation-only gate from `AGENTS.md`
- `pnpm check` if any non-documentation file changed

**Documentation and observability:** This slice is the documentation change.

**Risk, rollout, and rollback:**

- Risk: a decision recorded only in this plan is a decision that will be lost.
- Rollout: merges last in the week.
- Rollback: revert the documentation commit.

**Handoff:** The decision record is the input to B3, B5, and B6.

## Rollout and recovery

| Phase            | Entry condition                                            | Action                                                                              | Evidence                                       | Abort/rollback condition                                                                    |
| ---------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Inventory        | Provider accounts exist and keys are available server-side | Run P1 read-only entitlement checks                                                 | Recorded plan tiers and raw 401/403 bodies     | A missing entitlement holds the dependent row; it does not stop the other rows              |
| Slack gate       | P1 done; two test workspaces and one external member ready | Run P2's full matrix in one uninterrupted window                                    | Committed payload fixtures per matrix row      | Any modal or interaction row fails, invoke the client-workspace fallback and amend ADR-0004 |
| Warm-up clock    | P1 done; account-owner approval recorded for a paid order  | Simulate, then order, then poll warm-up to observable                               | Account type, start timestamp, health series   | Simulation shows an unintended type or price; do not order                                  |
| Ingress and send | P3 account live                                            | Run P4 against a draft campaign and synthetic leads; run P5 against synthetic chats | Per-event fixtures; send reconciliation result | Any activation risk to a real person; stop and re-scope to synthetic-only                   |
| Decisions        | P1–P5 recorded                                             | Merge P6                                                                            | Every open row closed with dated evidence      | An answer has not arrived; record the documented fallback rather than a provisional yes     |
| Unblocked build  | The relevant row closed                                    | Begin B3, B5, or B6 against observed behavior                                       | Slice acceptance criteria                      | The row reopens on new evidence; hold the slice rather than patch around it                 |

## Validation evidence

| Scope      | Command or evidence                                           | Result  | SHA/date               | Owner      |
| ---------- | ------------------------------------------------------------- | ------- | ---------------------- | ---------- |
| Narrow     | `pnpm test --filter @provena/contracts`                       | Planned | `c1ca6be` / 2026-08-31 | Engineer B |
| Repository | `pnpm check`                                                  | Planned | `c1ca6be` / 2026-08-31 | Engineer B |
| Repository | `pnpm check:foundation`                                       | Planned | `c1ca6be` / 2026-08-31 | Engineer B |
| Remote CI  | Application and database workflows on each spike pull request | Planned | `c1ca6be` / 2026-08-31 | Engineer B |

## Open decisions

| Decision                                                                                     | Options/tradeoff                                                                                                                                                | Owner          | Needed by | Status/evidence                                                                                                                                                          |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Does the installing-side token open a modal for an external Slack member?                    | Pass: ADR-0004's one-sided topology stands. Fail: per-client workspace installation, changing onboarding, tokens, authorization mapping, dedupe, and authorship | Engineer B     | `P2`      | Open — Documented only; the critical chain is not explicitly promised                                                                                                    |
| Which Instantly account type is the pilot domain, and what is its cap?                       | Pre-warmed, DFY AirMail, or another product. AirMail caps near 20/day against V1-OUT-5's 30/day, and the readiness bar differs by product                       | Engineer B     | `P3`      | Decided 2026-09-02 by the sending plan's owner: Google DFY (`email_provider 1`); pre-warmed ruled out; the simulated quote is Observed in `INTEGRATION_API_READINESS.md` |
| Can Provena send LinkedIn replies from inside the OS?                                        | Go: V1-TRI-21 ships. No-go: Copy reply is final and `3c` ships as drawn. An empty 200 body with no message ID may make reconciliation impossible                | Engineer B     | `P5`      | Open — must not be deferred to week 8                                                                                                                                    |
| Is Crustdata Contact Enrich entitled, and who owns that lock?                                | Dossier assigns it to A; `BUILD_PLAN.md` assigns publish-time contact enrichment to B. Enterprise-gated, with 403 on self-serve keys                            | Engineer B + A | `P1`      | Open — cross-document conflict, unresolved since the 2026-08-29 review                                                                                                   |
| Are Instantly webhooks entitled on the selected plan?                                        | Entitled: webhook ingress. Not entitled: polling-only ingress, higher reply latency                                                                             | Engineer B     | `P1`      | Open — plan Observed as Hyper Growth on 2026-09-02, the tier the help center names, and `GET /webhooks/event-types` answers 200; no subscription or delivery observed    |
| What is the warm-up health threshold, and what happens when time passes but health does not? | The gate stays shut and the UI names the unmet gate. No operator override, since V1-OUT-4 is a hard block                                                       | Engineer B     | `P3`      | Open — threshold value not yet chosen; behavior already decided                                                                                                          |
| Can V1-TRI-13 resume on a replaced address?                                                  | Observed safe step, or a manual provider workflow with the campaign paused. Never a local "resumed" state the provider does not share                           | Engineer B     | `P4`      | Open — `PATCH /leads/{id}` does not permit an email change                                                                                                               |

## Progress log

| Date         | SHA       | Change or evidence                                                                                                                                                                                                                                                                                                                                                                                                                                     | Next step                                                                                                                                                                      |
| ------------ | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `2026-08-31` | `c1ca6be` | Plan drafted from the F5 spike plan and the B-owned rows of the readiness dossier                                                                                                                                                                                                                                                                                                                                                                      | Confirm provider account access, then run P1's entitlement inventory                                                                                                           |
| `2026-08-31` | `c9686d8` | Three B1 slices merged against this plan: sending infrastructure (#143), company suppression (#141), and the durable dispatch foundation (#142). #143 was the announced serialized migration slice this plan reserves; it stores the warm-up floor and health threshold as a policy row and derives the daily cap from a stored account type. No provider spike has run and no Instantly account exists, so P1-P6 remain planned                       | Order the pilot Instantly account under P3, recording the account type, `daily_limit`, `enable_slow_ramp`, the warm-up start timestamp, and a daily `stat_warmup_score` series |
| `2026-08-31` | `c9686d8` | The shipped health threshold is **70**, not the 90 the dossier quotes from Instantly's guidance. That 90 arrives with the two-to-three week warm-up V1-OUT-27 rejects, so keeping it would have left health binding at roughly two weeks and made the four-to-five day policy decorative. 70 is a placeholder chosen for coherence, not evidence: nothing writes a health score until provider synchronisation lands                                   | Move the threshold onto the first observed series from P3                                                                                                                      |
| `2026-09-02` | `eae383e` | The Instantly probe ran against the selected workspace with a throwaway `all:all` key named `provena-observe`, to be deleted and replaced by a scoped key before any re-run. Plan, ordering entitlement, the simulated Google DFY quote, and the blank-`last_name` rejection are Observed; sanitized fixtures are committed under `packages/integrations/test/fixtures/instantly/`. P1 and P3 are superseded by `sending-infrastructure-completion.md` | Place the pilot order under that plan's R1 and record the first warm-up series                                                                                                 |

## Completion and archive

- [ ] Every **Open decisions** row is closed with dated, observed evidence.
- [ ] ADR-0004 records the Slack topology result before any B5 implementation.
- [ ] The warm-up threshold, time floor, and daily cap exist as stored policy
      values, and the ordered account type is recorded on the inbox row.
- [ ] Provider fixtures and contract tests are committed and green, with no PII
      or credential in any of them.
- [ ] Spike provider objects, synthetic leads, test webhooks, and local
      processes are cleaned up.
- [ ] PRD, `BUILD_PLAN.md`, and the dossier's lock register carry the lasting
      decisions.
- [ ] Plan status is `Done` and any successor work is linked.
