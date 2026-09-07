# SND-03 provider contract and capability proof worksheet

Prepared 2026-09-07 for PRO-124. **No provider experiment was run.** The injected
SDK adapter and synthetic tests establish request/response behavior only. This
worksheet does not approve a provider account, pilot, send, order, webhook or
production composition. SND-20 owns release evidence; an earlier bounded experiment
requires its own explicit scope and authorization.

## Checked contract boundary

`SendingCampaignPort` is implemented by `createInstantlySendingCampaign` under
`@provena/integrations/outreach/instantly`. The factory takes the key, fetch and
telemetry sink explicitly; no production root imports or selects it. SQL, effect
claims, shared endpoint budgets, authorization and workers are not added here.
The existing `SendingInfrastructurePort`, `ReplySyncPort` and generic fakes retain
their signatures. Their existing production consumers remain unchanged.

Every operation makes at most one SDK call. There is no automatic mutation retry or
read-then-write sequence hidden inside an operation. Before invoking a mutation,
the future owner must persist the exact intent and hold the compatible claim and
effect fence. A 2xx body is only a receipt: it does not grant ownership, current-day
authorization, inactivity or physical-send safety. A malformed successful mutation,
408, server failure, lost response or deadline is ambiguous. Reconcile through the
same durable owner before considering another effect. A 429 is rate-limited; the
owner schedules the documented 60-second backoff. The shared inbound/outbound
`emails.list` budget is 20 calls/minute per connection and belongs to that owner,
never module memory in this adapter.

Campaign creation requests one account, canonical SND-02 sequences, stop-on-reply,
tracking and unsubscribe headers disabled, a total campaign daily limit and a
single date-bounded window. The pinned create schema has no writable status;
unexpected non-draft creation is ambiguous. Configuration and sequence edits need
confirmed inactivity first. All activation paths still need ordered configuration,
exact readback and in-window activation/readback; no lead is added by Launch.
Follow-up day renewal precedes empty-new-member short circuits. Campaign/mailbox
holds block the campaign; Person reply/suppression holds block the affected leads.

Page results distinguish continuation from endpoint exhaustion. Repeated,
cyclic, empty-continuation, explicitly truncated, oversized or malformed pages
cannot yield a successful partial result. Caller-persisted cursor history detects
cycles across calls. A provider-exhausted page does not prove complete historical
coverage or authorize treating absence as rejection or a calendar zero.
Rich mail observations preserve null thread/campaign/lead links for future
provisional matching. The compatibility ReplySync wrapper refuses the whole page
without content, cursor or watermark when it cannot represent every observation;
it requires text plus a real thread and campaign link. The future persisted owner
must commit content before its cursor/watermark. The wrapper supplies no durable
traversal state or full-history certification.

## Evidence provenance

Primary public docs were checked 2026-09-06–07 alongside installed
`@instantlyai/sdk@1.0.0-beta.1`. They define a wire contract, not observed remote
behavior. Existing redacted spike evidence remains historical; no new observation
is attributed to this ticket.

| Topic                  | Primary source and checked distinction                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lead metadata          | [Bulk add](https://developer.instantly.ai/api-reference/lead/add-leads-in-bulk-to-a-campaign-or-list) writes `leads[].custom_variables`. [Lead readback](https://developer.instantly.ai/api-reference/lead/get-lead) exposes read-only `payload` for custom variables. The SDK agrees. Write `custom_variables.provena_enrollment_id`; validate `payload.provena_enrollment_id` on readback. A missing/invalid key remains null; never guess or adopt ownership. Round-trip preservation still needs evidence.                                                         |
| Campaign limits/window | [Campaign schema](https://developer.instantly.ai/api-reference/schemas/campaign) distinguishes all-email `daily_limit` from new-lead `daily_max_leads`, and exposes schedule start/end dates and timezone. Counter preservation and unattended expiry are unproved.                                                                                                                                                                                                                                                                                                    |
| SDK schedule keys      | The pinned generated TypeScript day interface uses `_0`…`_6` although its runtime sends the object unchanged. The documented JSON uses `0`…`6`; the adapter explicitly constructs those numeric keys and the fake-fetch test asserts them. Sunday numbering is inherited from the historical plan and remains part of window proof. Only an Intl-valid timezone also in the pinned SDK enum is accepted.                                                                                                                                                               |
| Complete mail          | [Email schema](https://developer.instantly.ai/api-reference/schemas/email) includes message/thread links and content. [List email](https://developer.instantly.ai/api-reference/email/list-email), rechecked 2026-09-07, documents opaque UUID/timestamp cursors and the 20/minute endpoint budget. The adapter preserves cursor tokens unchanged and requests received/sent, account/campaign scope, fixed creation bounds, ascending order, all inbox modes and full content. Full all-outbound history coverage, retention and direction semantics remain unproved. |
| Webhook registration   | [Webhook schema](https://developer.instantly.ai/api-reference/schemas/webhook) supplies registration fields. The adapter sends `all_events` plus injected Authorization and never returns the secret. Delivery logs expose metadata only through this port, even if a provider response contains payload/error text. They are not a replay source.                                                                                                                                                                                                                     |
| Copy/threading         | The historical evidence supports canonical HTML, `{{firstName}}`, days and delay-before-next. Empty follow-up subjects are an inference retained from SND-02, not proof of received threading.                                                                                                                                                                                                                                                                                                                                                                         |

The existing manual `scripts/providers/outreach-spikes/instantly-spike.mjs` was
reviewed without execution. It has no build/test/runtime imports; environment
verification only inventories it. No command prints usage and exits without HTTP;
mutations require explicit `--yes` (or dry-run). Its historical defaults include a
50-email limit and capabilities outside product gates, so it is **not** the approved
runner for this worksheet. Do not infer experiment authorization from its presence.

## Bounded experiment packets for a separately authorized owner

Use the evidence output schema beside this worksheet. Before any experiment, record
an authorization reference, synthetic resource scope, exact operation/recipient
budget, observation cutoff, teardown ownership and reviewer. Never use a real
candidate or an operational Role as an implicit fixture. Sensitive raw evidence
uses the approved private evidence process; repository records contain aliases,
counts, safe codes and a redacted evidence locator only.

| Packet                          | Preparation and required pass condition                                                                                                                                                                                                                                                                                                                       | Failure/unknown consequence                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Day enforcement                 | Execute each bounded vector in the [SND-01 worksheet](./day-policy-proof-worksheet.md), including 30 total/12 spent, 10/6, lower-than-spent ceiling, seven confirmed calendar zeros with 30 admitted follow-ups, weekend/DST/late-day boundaries and absent next-day renewal. Compare actual all-step totals and counter snapshots before/after every update. | Keep configuration inactive; no physical cap/window claim. Do not change mailbox daily_limit or substitute headroom.           |
| Control/reopen                  | After a confirmed pause, configure a pinned day/copy generation, read all operands, activate inside the window and read state. Exercise delayed/stale/ambiguous operations, zero new members, resume and completed campaigns with unfinished work.                                                                                                            | Preserve ambiguity and liabilities. Do not invent a restart, step-1 replay or alternative activation path.                     |
| Lead attribution                | Use one frozen enrollment UUID and synthetic recipient; bulk-add once, capture aggregate and any per-item receipt, then traverse campaign+contacts readback through an explicit cutoff. Require exact connection/campaign/mailbox/address and unchanged enrollment metadata. Repeat the _read_, not the ambiguous add, for delayed visibility.                | Missing is not refused; aggregate counts are not per-lead proof; conflicting metadata is an operator conflict.                 |
| Scoped stop/resume              | Stop one lead via campaign-scoped interest −1; retain another lead/campaign as a control. After safe review/current authorization, reset interest to null and observe exact unfinished positions.                                                                                                                                                             | Resume and Reassign remain unavailable without continuation evidence. No workspace blocklist or DELETE fallback.               |
| Received threading and Reassign | Capture synthetic received headers/body for first email plus follow-ups; compare exact SND-02 serialization and inherited subject. Separately test mailbox reassignment with prior sends and an exact reviewed remaining horizon.                                                                                                                             | Empty subject and apparent provider thread IDs alone do not certify threading. Preserve prior physical sends and review gates. |
| History/capture                 | Compare complete known synthetic sent/received sets with all pages through a fixed creation cutoff, including delayed visibility, nullable links, manual/outbound variants, ties, retention bounds and page retries. Commit each observation before advancing durable cursor; preserve null links for matching.                                               | No calendar-zero/full-history claim, no missing-as-refusal and no row dropping. A raw endpoint terminal page is insufficient.  |
| Webhook/complaint               | Confirm bearer registration/rotation/resume, event schema and retries with synthetic content. Compare factual mail/resource recovery with lag metadata. Select and independently prove an actual complaint feed before claiming complaint detection.                                                                                                          | Webhook delivery logs are not replay payloads. Missing complaint support keeps that release capability blocked.                |

## Exit and recovery

All packets begin as `unknown`; fake fixtures cannot mark one passed. A passing
packet records exact provider/API revision, policy and desired generations,
timezone, control readbacks, expected/observed counts, explicit pagination coverage
and reviewer/date. A failed or incomplete packet leaves its release capability
unavailable. Provider mutations are not undone by deleting local intent; record
ambiguous effects and reconcile them under their original owner. No experiment
changes the accepted product cap, window, scoped holds, strict migration order,
or pending persisted Triage handoff.
