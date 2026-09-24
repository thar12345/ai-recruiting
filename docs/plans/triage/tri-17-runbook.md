# TRI-17 owner runbook: the ambiguous-send drill and the gate record

**Status: local drill passed September 22, 2026; staging drill and gate record
remain open.** The [local acceptance record](../local-instantly-acceptance.md)
contains the one-POST receipt, automatic settlement, unchanged Sending snapshots
and drill cleanup. This does not establish staging readiness. This file makes
the three owner-only boxes mechanical. It covers, in order, the
preconditions, the ambiguous-send drill against the live provider (box 1), the
Sending reads that prove the reply neither restarts a sequence nor clears a hold
(box 2), the gate record itself (box 3), and how to stop.

For the combined Sending staging release in [PR #542](https://github.com/provena-eng/provena-os/pull/542), use the [scoped staging runbook](../scoped-sending-staging.md) for the current schema pins, readiness fields, maintenance order and bounded response-loss mechanism. Those instructions supersede §§1.1–1.2 and 2.1 below for that release; the recipient, thread, reconciliation and evidence requirements here still apply. The deployed environment has not yet been upgraded to that path.

Local acceptance can use the same paired exact-send/expiry mechanism with
`APP_ENV=local` and a loopback worker database. Production and test environments
reject it. Before queuing the target reply, close the workflows reply-send gate
and verify all earlier reply steps have drained; keep the web gate open to queue
one normal UI request. Arm that exact durable ID while dispatch remains closed,
verify readiness, then reopen the worker gate. Do not stop an operator-owned
process or reset a send. The evidence and cleanup requirements below still apply;
local execution does not establish staging acceptance. See
[local acceptance status](../local-instantly-acceptance.md).

The drill sends real mail from a real mailbox to a real recipient. Nothing in
CI stands in for it. Read this file end to end before setting any gate.

Every identifier below is a placeholder: `<sendId>`, `<conversationId>`,
`<threadMailbox>`, `<providerThreadId>`. Never write a real address, subject or
message body into this repository. The redacted address form the reply spike
uses (`j***@***.com`) is the only address form that may be recorded.

## 1. Preconditions

### 1.1 Gates

Three gates exist. Two of them matter here, and both are parsed as the exact
string `1`; blank, absent or `true` is off.

| Variable                    | Runtime           | Value for the drill | Read by                                                                                                                                                                                     |
| --------------------------- | ----------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TRIAGE_INBOX_ENABLED`      | web only          | `1`                 | `triageInboxEnabled()` in `apps/web/src/features/triage/triage-runtime-availability.server.ts`; without it every Triage action is inert                                                     |
| `TRIAGE_REPLY_SEND_ENABLED` | web and workflows | `1` on both         | web: `triageReplySendEnabled()` in the same file, passed to the command as `p_reply_send_enabled`; workflows: `isTriageReplySendAvailable` in `apps/workflows/src/lib/triage-reply-send.ts` |
| `TRIAGE_CLASSIFIER_ENABLED` | web and workflows | not required        | classification only; it changes no send path                                                                                                                                                |

`isTriageReplySendAvailable` requires all three of
`TRIAGE_REPLY_SEND_ENABLED === true`, `INSTANTLY_PROVIDER_EXECUTION_ENABLED ===
true` and a present `INSTANTLY_API_KEY`. With any one missing the composition
root injects `unavailableSendingReply`, `send-triage-reply-v1` returns
`not_enabled` without claiming, and both reconcile steps report
`enabled: false`. The web gate alone would queue sends that nothing delivers.

Set the gates on the staging Vercel projects `provena-web-staging` and
`provena-workflows-staging` and redeploy through `deploy-staging.yml`
(`docs/ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md`). Staging before production,
always. The environment is the authority, not this file.

**Named gap.** Neither readiness route reports the Triage gates.
`apps/workflows/src/app/api/ready/route.ts` returns
`instantlyProviderExecutionEnabled` and three other booleans, and
`apps/web/src/app/api/ready/route.ts` returns only `sendingReleaseEnabled`.
There is no endpoint that answers "is `TRIAGE_REPLY_SEND_ENABLED` on in this
deployment". Confirm the worker gate from the Vercel project variables, and
then from the first `reconcile_sending_completed` log line after the redeploy:
`triage_reply_stuck_enabled` and `triage_reply_ambiguous_enabled` are both
`true` only when every gate and the key are present.

### 1.2 Schema revision

The worker requires revision `20260918180000` or later and the web app
requires `20260918134549` or later (`WORKER_MIN_SCHEMA_REVISION` and
`WEB_MIN_SCHEMA_REVISION` in
`packages/database/src/schema-compatibility.ts`). `MAX_SCHEMA_REVISION` is
`20260918190000`.

Confirm the deployed worker against the deployed database:

```sh
curl -sS -H "Authorization: Bearer $HEALTHCHECK_TOKEN" \
  https://<workflows-staging-host>/api/ready
```

A `200` with `"status":"ready"` means the compatibility windows overlap. Read
`schemaRevision` from the response: it must be `20260918180000` or higher, and
`runtimeMinimumSchemaRevision` must read `20260918180000`, the worker's own
minimum. A `503` with `schema_incompatible` means the migration and the build
disagree; stop and fix that before anything else. Run the same check against
the web host, where `runtimeMinimumSchemaRevision` reads `20260918134549`
instead.

### 1.3 Mailbox and recipient

- The mailbox is a connected Instantly mailbox on the Role that owns the
  thread. It must survive `private.triage_reply_mailbox_refusal`: not retired,
  `warmup_status` in `not_started | warming | ready | paused`, no `halt_reason`
  other than `bounce_rate` or `complaint_rate`, its domain not retired and in
  `provisioning | warming | ready`, and its `provider_connection_id` matching
  the thread's connection, which must itself be `connected` or `degraded`.
- The recipient is an address the operator controls, exactly as TRI-13's spike
  required. It is the address the candidate replied from. Do not run the drill
  against a real candidate.
- The mailbox is **not** a parameter anywhere. `private.request_triage_reply_send`
  derives `sending_inbox_id` from the thread's last outbound message (I13), and
  the claim reads it back off the send row. That derivation is the only mailbox
  guard; see §4.3.

### 1.4 The candidacy and the thread

Before pressing Reply, all of the following must hold, because each is a
refusal in `private.request_triage_reply_send` and again in
`private.claim_triage_reply_send`:

| Must be true                                                                                                                         | Otherwise                |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| The thread is matched to a candidacy, not an unmatched reply                                                                         | `thread_unmatched`       |
| `app.conversations.triage_state` is `unread` or `open`, not `handled`                                                                | `thread_closed`          |
| `private.triage_thread_answerable_reply` finds an inbound email row with a non-empty `external_message_id` of at most 200 characters | `no_inbound_to_answer`   |
| The `app.replies` row is not `address_differs` with a null `linked_from_address`                                                     | `recipient_unverified`   |
| Neither the Person nor the reply's address is suppressed for the Company                                                             | `person_suppressed`      |
| No other send on the candidacy is live (`completed_at is null`)                                                                      | `send_in_flight`         |
| The thread has a subject somewhere (`private.triage_reply_subject` is not null)                                                      | the send cannot be keyed |

Record the thread's `app.conversations.external_thread_id` before starting. It
is the `<providerThreadId>` every later check keys on, and reconciliation
reports `threadUnbound` and counts no pass while it is null.

### 1.5 Reply drafting: seed state and local activation

The reply-drafting prompt `triage_reply_draft` v1 is deliberately seeded
inactive by `20260917070000_triage_reply_send.sql`; no activation migration
exists for that capability. An environment still in that seed state answers
`prompt_unavailable`. Manual replies do not require a draft or this prompt.

On **2026-09-22 UTC**, the local operator activated only prompt
`b7000000-0000-4000-8000-000000000003`, with no retirements, after comparing
its template and schema with the checked TRI-14 seed. The identity-verified
local transaction ran at schema revision `20260921040000`; its subsequent
read-only preview returned `already_active`. The reviewed hashes are pinned in
[`scripts/local/ai-prompts.ts`](../../../scripts/local/ai-prompts.ts).
The ordinary worktree preview refused the legacy-named operator stack; a
private wrapper verified the exact container, worktree, PostgreSQL cluster and
held connection, then reused the same lifecycle transaction and repository.
No general topology check was relaxed. This receipt applies only to that local
database: hosted activation has not been verified, and it is not a TRI-17 pass
or proof that a real draft has completed.

## 2. Box 1 — the ambiguous-send drill

**What the box asks:** a forced lost provider response through Provena's own
reply-send path, settled by reconcile, with no duplicate mail.

### 2.1 Current bounded response-loss mechanism

Use the paired `TRIAGE_REPLY_DRILL_SEND_ID` and
`TRIAGE_REPLY_DRILL_EXPIRES_AT` configuration described in the
[scoped release runbook](../scoped-sending-staging.md). It selects one durable
send UUID and an ISO UTC expiry no more than thirty minutes ahead, only in
staging or `APP_ENV=local` with a loopback worker database. The checked
[parser](../../../packages/config/src/internal/triage-reply-drill.ts) rejects
partial or invalid selection. Expiry keeps dispatch closed; it does not
restore unrestricted sending.

The [runtime wrapper](../../../apps/workflows/src/lib/triage-reply-send.ts)
allows only that send before expiry. It makes the ordinary Instantly reply
POST once and deliberately withholds an actual successful response before SDK
decoding. The unchanged ten-second deadline produces ambiguity. History reads
remain available for reconciliation. Require the IDs-only
`post_started` and `accepted_response_withheld` evidence; a withheld dispatch
or rejected provider request is not a successful lost-response drill.

For the current local or scoped staging procedure, do not kill the worker or
drop network traffic. Queue with the worker reply-send gate closed and earlier
steps drained; arm the exact returned ID and expiry, verify `/api/ready` reports
the selected `triageReplyDrill`, then reopen the worker gate. Follow the linked
runbook's disarming and evidence requirements.

<details>
<summary>Historical pre-hook methods — superseded, not current instructions</summary>

The original procedure below records the earlier implementation's limits and
the risks considered then. Its no-hook claims and host-interruption methods
are superseded by the checked paired-ID mechanism above.

There is no configuration that shortens the provider deadline or injects a
lossy transport in production composition:

- `replyToEmailDeadlineMs` is the module constant `10_000` at
  `packages/integrations/src/outreach/instantly/emails.ts:293`. Nothing reads it
  from the environment.
- `apps/workflows/src/app/api/inngest/route.ts:134` passes the global `fetch`
  to `createTriageReplySendPort`. Only a test injects another transport.
- `scripts/local/instantly-reply-spike.ts` forces its own loss, but it calls
  `POST /api/v2/emails/reply` directly over `fetch`. It is not Provena's send
  path and cannot satisfy this box.

So the loss is produced outside the code, by one of two methods.

**Method A — withhold the response at the network (faithful).** On the host
running the workflows deployment, drop or delay inbound traffic from
`api.instantly.ai` for longer than ten seconds, starting after the request has
left. The adapter's deadline fires, `replyToEmail` returns
`ambiguous("provider_timeout")`, and `sendTriageReply` settles the send
`ambiguous` itself through `private.settle_triage_reply_send`. The provider
received and accepted the request, so mail went. This is the exact condition
step 4 of the TRI-13 spike proved reconcilable.

**Method B — interrupt the worker (fallback).** Stop the workflows process
while `step.run("send-reply")` is executing. The claim's own 120-second lease
then lapses, `recover-stuck-triage-reply-sends` claims again, and
`private.claim_triage_reply_send` finds the held effect row and settles the
send `ambiguous` with `ambiguous_code = 'provider_timeout'` and an audit
`after_json` of `{"cause": "claim_lease_lapsed"}`.

Method B has a known race the operator must accept before using it: the effect
row is written `processing` immediately _before_ the provider call, so an
interruption can land on either side of it. If it landed before the request
reached Instantly, no mail went, reconciliation finds nothing in two passes,
and the send ends `failed` with `provider_lost_no_evidence`. That is a correct
outcome and a valid observation, but it is not this box. Re-run the drill.

Method A is preferred for that reason. Whichever is used, name it in the
record.

</details>

### 2.2 Steps

1. **Queue the send.** Open the thread at `/triage?thread=<conversationId>`,
   press Reply, type a short plain-text body, and send.
   `sendTriageReplyAction` sanitises the body with `sanitizeTriageReplyBody`,
   calls `private.request_triage_reply_send`, and on `queued` wakes the outbox
   best-effort. The composer shows TS57, "Sending your reply…", and Reply goes
   off.

   Expected rows, in one transaction:

   | Table                    | Expected                                                                                                                                                                                                                 |
   | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
   | `app.triage_reply_sends` | one row, `status = 'queued'`, `claim_count = 0`, `claim_token` null, `completed_at` null, `active_candidacy_id` set, `provider_effect_key` = `v1\|instantly_email_reply\|<sendId>`                                       |
   | `app.outbox_events`      | one row, `aggregate_type = 'triage_reply_send'`, `aggregate_id = <sendId>`, `event_type = 'provena/triage-reply.send.requested.v1'`, `idempotency_key = 'triage-reply.send.requested.v1:<sendId>'`, `status = 'pending'` |
   | `app.audit_events`       | `action = 'triage.reply_send_requested'`, `resource_type = 'triage_reply_send'`                                                                                                                                          |

   Note `<sendId>` and the row's `correlation_id`.

2. **Arm, then let it dispatch.** With the worker gate still closed, set the
   exact send/expiry pair, verify readiness, then reopen that gate as in §2.1.
   `dispatch-outbox-v1` publishes the event (cron
   `*/1 * * * *`, plus the action's wake). The outbox row moves to published and
   `send-triage-reply-v1` starts. Its concurrency is one per
   `event.data.recordId`, so a duplicated delivery waits rather than racing.

3. **Observe the bounded loss.** The armed wrapper withholds the actual 2xx
   response for that send. Record its `post_started` and
   `accepted_response_withheld` evidence; do not interrupt the process or network.

4. **Confirm the send is ambiguous.** Read the send row:

   ```sql
   select status, error_code, ambiguous_at, ambiguous_code, reconcile_pass_count,
          last_reconcile_run_id, last_reconcile_pass_at, claim_count,
          claim_token, lease_expires_at, provider_email_id, provider_thread_id,
          sent_message_id, sent_at, completed_at
   from app.triage_reply_sends where id = '<sendId>';
   ```

   Expected after the selected send reaches the unchanged provider deadline:

   | Column                 | Expected                                                                                                           |
   | ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
   | `status`               | `ambiguous`                                                                                                        |
   | `ambiguous_at`         | set                                                                                                                |
   | `ambiguous_code`       | `provider_timeout` after the accepted response is withheld; `provider_response_malformed` is not the intended loss |
   | `error_code`           | null — `error_code` is only for `refused` and `failed`                                                             |
   | `claim_token`          | null                                                                                                               |
   | `lease_expires_at`     | null                                                                                                               |
   | `completed_at`         | null — ambiguous is still live                                                                                     |
   | `reconcile_pass_count` | `0`                                                                                                                |
   | `provider_email_id`    | null                                                                                                               |

   The effect row is held, not released:

   ```sql
   select status, resource_type, started_at, completed_at
   from app.idempotency_records
   where scope = 'provider_effect:instantly'
     and idempotency_key = 'v1|instantly_email_reply|<sendId>';
   ```

   It must exist and remain held after the ambiguous outcome. It is never
   absent or released for a retry, because releasing a claim after an
   ambiguous outcome is exactly the double-contact this design forbids.

   An operator task is open:

   ```sql
   select type, status, dedupe_key from app.operator_tasks
   where dedupe_key = 'triage_reply_send_ambiguous:<sendId>';
   ```

   `type = 'provider_failure'`, `status = 'open'`.

   The thread shows TS29, "Your reply may have been sent. We are checking with
   Instantly and will not send it twice," and Reply is off.

5. **Let reconcile settle it.** `reconcile-sending-v1` runs on cron
   `*/5 * * * *`. `private.list_ambiguous_triage_reply_sends_due` will not
   return the send until `ambiguous_at` is at least five minutes old, so the
   settlement is in a later run than the loss.
   `settleAmbiguousTriageReplySends` then reads the mailbox's sent history for
   that thread through `listSentReplies` and matches on four things at once:
   `threadId` equal to `<providerThreadId>`, `mailboxAddress` equal to the
   send's mailbox lowercased, a trimmed subject equal to the send's subject,
   and `normalizeTriageReplyBodyForMatch(item.bodyText)` equal to
   `normalizeTriageReplyBodyForMatch(composeTriageReplyDeliveredText(send))`.
   The window is the send's `first_claimed_at` to now, with two minutes of skew
   either side.

   Expected after the settling run:

   | Column                            | Expected                                |
   | --------------------------------- | --------------------------------------- |
   | `app.triage_reply_sends.status`   | `sent`                                  |
   | `provider_email_id`               | Instantly's email id for the sent reply |
   | `provider_thread_id`              | `<providerThreadId>`                    |
   | `sent_message_id`                 | set                                     |
   | `sent_at`                         | the provider's `timestamp_created`      |
   | `completed_at`                    | set                                     |
   | `ambiguous_at` / `ambiguous_code` | retained, not cleared                   |
   | `reconcile_pass_count`            | `0`                                     |

   `private.record_ambiguous_triage_reply_sent_internal` also flips the held
   effect row to `completed` and closes the operator task with
   `reply_found_in_history`. Confirm both. An `app.audit_events` row
   `triage.reply_send_sent` carries `{"source": "reconciliation",
"wasAmbiguous": true}` — that pair is the single cleanest proof this box
   asks for, and it should be quoted in the record.

   The `reconcile_sending_completed` log line for that run reads
   `triage_reply_ambiguous_listed_count: 1` and
   `triage_reply_ambiguous_recorded_count: 1`. Counts only; no identifier
   leaves the hook.

6. **If it does not settle.** `pendingSecondPass` on the first pass is normal.
   A counted pass requires a different `reconcile_run_id`, `ambiguous_at` at
   least five minutes old, and fifteen minutes since the last counted pass, so
   two counted passes take at least fifteen minutes. `historyUnavailable`,
   `duplicateEvidence` and `inconclusiveEvidence` count nothing and leave the
   send ambiguous with its task open; investigate before doing anything.
   `duplicateEvidence` in particular means more than one email matched — go to
   §5.3.

### 2.3 Proving no duplicate mail went

Two independent checks. Do both.

**Provider-side.** Query Instantly's sent history for the thread, exactly as
`listSentReplies` does (`packages/integrations/src/outreach/instantly/emails.ts`)
and as the spike does (`scripts/local/instantly-reply-spike-core.ts`):

```
GET https://api.instantly.ai/api/v2/emails
  ?email_type=sent
  &eaccount=<threadMailbox>
  &search=thread:<providerThreadId>
  &min_timestamp_created=<sendRow.first_claimed_at minus 2 minutes, ISO-8601>
  &max_timestamp_created=<now, ISO-8601>
  &limit=100
  &preview_only=false
  &mode=emode_all
  &latest_of_thread=false
  &scheduled_only=false
  &sort_order=asc
```

with the API key as a bearer token, never printed. Page with
`starting_after` until `next_starting_after` is absent.

The matching rule is the product's, not a human reading:

1. `thread_id` equals `<providerThreadId>`.
2. `eaccount`, lowercased, equals the send's mailbox address.
3. `subject.trim()` equals `app.triage_reply_sends.subject`.
4. `normalizeTriageReplyBodyForMatch(body.text ?? body.html)` equals
   `normalizeTriageReplyBodyForMatch(deliveredText)`, where `deliveredText` is
   the send row's `body_text`, then a blank line, then the closing
   `composeSenderClosing` builds from the mailbox's `first_name`, `last_name`,
   `title` and the Company name — the same text
   `composeTriageReplyDeliveredText` composes, and the same text now stored on
   the sent `app.messages` row's `body_text`.

Step 4 is not optional and is not a substring check. Instantly does not return
a reply as it was submitted: `POST /api/v2/emails/reply` takes `body.text` and
the listing returns `body.html` re-wrapped as a whole document with a `<head>`
and a `<title>` holding the subject, blank lines flattened to a single space.
`normalizeTriageReplyBodyForMatch` in
`packages/domain/src/triage/reply-body.ts` is the one function both readers
compare by — the product's settlement and the spike's `replyBodyHash`. Comparing
raw bodies by eye will produce a false mismatch. Run the exact function; do not
re-implement it.

**Pass condition: exactly one item matches all four.** Zero means no mail went
(inspect the dispatch/accepted-response evidence before planning another
request). Two or more is a duplicate: §5.3.

**Recipient-side.** In the operator-controlled recipient's own mailbox, count
the messages received on that thread in the window. Exactly one reply from
`<threadMailbox>`. This check is independent of Instantly's reporting and is
the one that actually answers "did a person get two emails".

**Provena-side.** Exactly one outbound row for the thread:

```sql
select id, direction, external_message_id, sender_actor_kind, sent_at
from app.messages
where conversation_id = '<conversationId>' and direction = 'outbound'
order by occurred_at;
```

One row for this drill, its `external_message_id` equal to the provider email
id on the send row, `sender_actor_kind = 'member'`. The unique index on
`(provider_connection_id, channel, external_message_id)` and the `for update`
lookup in `private.record_triage_reply_sent_internal` make a second row for the
same provider email impossible, so this is a consistency check rather than the
proof; the provider and recipient checks are the proof.

## 3. Box 2 — no restarted sequence, no cleared hold

**What the box asks:** on the same live drill, prove through Sending's own
reads that the reply did not restart the sequence and did not clear a hold.

Take the readings **twice**: once before step 2.2.1, once after the send has
settled `sent`. Compare. Nothing below may change.

### 3.1 The facet

The Sending facet is `private.load_member_sending_facets(actorMemberId,
actorAuthUserId, campaignId, pageMembershipIds[])`, read through
`packages/database/src/sending-member-facets-repository.ts` and rendered on the
Role Outreach tab at `/roles/<roleId>/outreach`. Its shape is
`SendingMemberFacets` in `packages/application/src/sending-member-facets.ts`.
Read it through the page as the active Member, not by calling the function by
hand.

For the drill's candidate row, on `enrollment`:

| Field                                 | Expected after the reply                                                                       |
| ------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `state`                               | unchanged, and one of `replied`, `stopping` or `stopped` — never back to `active` or `pending` |
| `stepPosition`, `stepCount`           | unchanged                                                                                      |
| `activeHolds`                         | unchanged: same `holdId` values, same `cause`, same `appliedAt`; no hold disappears            |
| `latestControl`                       | unchanged — no new `resume` transition                                                         |
| `campaignPaused`, `mailboxReleasable` | unchanged                                                                                      |
| `reply.triageStatus`                  | may move as the CPL works the thread; that is Triage's own state, not Sending's                |
| `triageOutcome`                       | null unless the thread was closed with a decision, which the drill does not do                 |

At the summary level, `pendingAttributionCount`, `pendingHandoffCount`,
`identityConflictCount` and `notSendingReason` are unchanged.

### 3.2 The rows behind it

The facet is a projection; confirm the rows directly too.

```sql
-- No hold was cleared, and none was added.
select id, cause, applied_at, cleared_at, cleared_by_member_id
from app.enrollment_holds
where sequence_enrollment_id = '<enrollmentId>'
order by applied_at;

-- No step execution was created, re-planned or moved.
select id, status, position, scheduled_at, sent_at
from app.sequence_step_executions
where sequence_enrollment_id = '<enrollmentId>'
order by position;

-- The enrollment itself did not move.
select status, updated_at from app.sequence_enrollments where id = '<enrollmentId>';
```

`cleared_at` must be exactly as before on every row. No new
`app.sequence_step_executions` row, no status change on an existing one.

### 3.3 The day ledger

```sql
select policy_day, sent_count, released_count, total_allowance, over_allowance,
       last_run_at, updated_at
from app.mailbox_send_ledger
where sending_inbox_id = '<sendingInboxId>'
  and policy_day = '<the policy day the reply was sent on>';
```

`sent_count` must be unchanged. This is cross-lane request X6, and it holds
structurally: `sent_count` is incremented in exactly one place, the sending
observation reducer in
`supabase/migrations/20260908050000_webhook_intake_and_observations.sql`, which
resolves its ledger row from a sequence enrollment's mailbox and policy day.
Neither `20260917070000_triage_reply_send.sql` nor
`20260918120000_harden_triage_before_staging.sql` references
`app.mailbox_send_ledger` at all, and the only Sending table either of them
reads is `app.sequence_enrollments`, read to resolve the recipient's address
when the reply carries none. Record the before and after figures anyway: the
box asks for the observation, not the argument.

### 3.4 What the reply is allowed to change

For completeness, so an unexpected diff is recognisable. The settled send
writes: one `app.messages` row and its two `app.message_participants` rows, the
`app.triage_reply_sends` row itself, `app.message_drafts.status = 'sent'` when
a draft was used, `app.conversations.last_message_at`, the held
`app.idempotency_records` row, the operator task, and `app.audit_events`.
Nothing else.

## 4. Box 3 — the gate record

**What the box asks:** `TRIAGE_REPLY_SEND_ENABLED=1` in staging with an
operator-controlled recipient, evidence recorded with identifiers only, and
TRI-13's step 5 finding named in the record.

### 4.1 What may be recorded

Identifiers, hashes, counts, codes and outcomes. Never a message body, never a
subject, never an unredacted address, never a key. Addresses take the spike's
redacted form (`j***@***.com`). This matches
`docs/plans/triage/reply-spike-evidence.md`, which is the format this record
follows.

### 4.2 The record template

Fill this in below the template, in this file, and link it from TRI-17's boxes
in `plan.md` and from `docs/plans/triage/README.md`'s status line.

```markdown
## Gate record — TRIAGE_REPLY_SEND_ENABLED

| Field                                        | Value                                                  |
| -------------------------------------------- | ------------------------------------------------------ |
| Date (UTC)                                   |                                                        |
| Operator                                     |                                                        |
| Environment                                  | `staging`                                              |
| Web deployment SHA                           |                                                        |
| Workflows deployment SHA                     |                                                        |
| Database schema revision (from `/api/ready`) |                                                        |
| `TRIAGE_REPLY_SEND_ENABLED` on web           | `1`                                                    |
| `TRIAGE_REPLY_SEND_ENABLED` on workflows     | `1`                                                    |
| `INSTANTLY_PROVIDER_EXECUTION_ENABLED`       | `1`                                                    |
| `INSTANTLY_API_KEY` present                  | yes                                                    |
| `TRIAGE_INBOX_ENABLED` on web                | `1`                                                    |
| Reconcile line confirming the worker gate    | `triage_reply_ambiguous_enabled: true` at `<run time>` |
| Role id / Company id                         |                                                        |
| Candidacy id                                 |                                                        |
| Conversation id                              |                                                        |
| Sending inbox id                             |                                                        |
| Mailbox (redacted)                           |                                                        |
| Operator recipient (redacted)                |                                                        |
| Provider thread id                           |                                                        |
| Send id                                      |                                                        |
| Correlation id                               |                                                        |

### Box 1 — ambiguous send drill

| Field                                                                                 | Value                                                                           |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Loss method                                                                           | paired exact-send/expiry response withholding                                   |
| `ambiguous_code` observed                                                             |                                                                                 |
| Effect row state while ambiguous                                                      |                                                                                 |
| Operator task raised                                                                  | `triage_reply_send_ambiguous:<sendId>`, `open`                                  |
| Reconcile runs until settlement                                                       |                                                                                 |
| `reconcile_pass_count` at settlement                                                  |                                                                                 |
| Settled status                                                                        | `sent`                                                                          |
| Provider email id recorded                                                            |                                                                                 |
| Audit row                                                                             | `triage.reply_send_sent`, `source: reconciliation`, `wasAmbiguous: true`        |
| Operator task closed with                                                             | `reply_found_in_history`                                                        |
| Provider sent-history matches (thread + mailbox + subject + normalised body + window) | `1`                                                                             |
| Body compared with                                                                    | `normalizeTriageReplyBodyForMatch` (`packages/domain/src/triage/reply-body.ts`) |
| Messages received in the recipient's mailbox                                          | `1`                                                                             |
| Outbound `app.messages` rows on the thread                                            | `1`                                                                             |
| Provider reply requests made in total                                                 | `1`                                                                             |

### Box 2 — no restart, no cleared hold

| Field                                             | Before | After |
| ------------------------------------------------- | ------ | ----- |
| Facet `enrollment.state`                          |        |       |
| Facet `enrollment.stepPosition` / `stepCount`     |        |       |
| Facet `enrollment.activeHolds` (ids and causes)   |        |       |
| Facet `enrollment.latestControl.transitionId`     |        |       |
| `app.enrollment_holds.cleared_at` per row         |        |       |
| `app.sequence_step_executions` row count/statuses |        |       |
| `app.sequence_enrollments.status`                 |        |       |
| `app.mailbox_send_ledger.sent_count` for the day  |        |       |

### Box 3 — findings and standing risks

**TRI-13 step 5: the provider refuses no cross-mailbox reply.** Run C of the
reply spike (2026-09-18, nonce `b1b2bd71`) sent a reply as a second connected
mailbox onto the first mailbox's thread and Instantly **accepted** it.
Instantly enforces no mailbox ownership on `POST /api/v2/emails/reply`.
Invariant I13 — `private.request_triage_reply_send` deriving
`sending_inbox_id` from the thread's last outbound message, read back by
`private.claim_triage_reply_send` and passed to the adapter as `eaccount` from
that one place — is therefore the **only** mailbox guard, with no provider-side
safety net behind it. A defect in that derivation, or any new route that lets
an address reach `replyToEmail` from elsewhere, is not caught downstream and
must be reviewed with the same care as a change to suppression. Recorded in
`reply-spike-evidence.md` and in `architecture.md` §3.7 (I13) and §9.

| Other findings this run |     |
| ----------------------- | --- |
|                         |     |

### Decision

| Field                   | Value                         |
| ----------------------- | ----------------------------- |
| Gate left on in staging | yes / no                      |
| Production gate         | not authorized by this record |
| Signed off by           |                               |
```

### 4.3 The finding that must appear

Box 3 is not satisfied without the TRI-13 step 5 paragraph above. It is the one
thing this drill cannot re-derive: the drill sends from the right mailbox, so it
exercises I13 without testing what happens when I13 is wrong. The record has to
say plainly that nothing downstream would catch it.

## 5. Abort and rollback

### 5.1 Stopping cleanly, at any step

- **Before the send is queued.** Nothing has happened. Close the composer.
- **After queueing, before dispatch.** The send is `queued`. Do not delete the
  row. Turn `TRIAGE_REPLY_SEND_ENABLED` off on workflows and redeploy: the
  worker then returns `not_enabled` without claiming, and no suppression or
  mailbox check is spent. The send sits until a claim finds it more than 24
  hours old with no effect row, at which point
  `private.expire_triage_reply_send` refuses it as `send_expired` and the
  thread says so.
- **After the provider call, while ambiguous.** Do not turn the worker gate
  off. Reconciliation is the only thing that can settle the send, and it does
  not run with the gate off. Let it finish. Turning the gate off here leaves an
  ambiguous send and an open operator task with nothing to close them.
- **After settlement.** Turn the gates off and redeploy. The migrations stay;
  rollback for every Triage gate is the gate, not a revert.

Never settle a send by hand. Every status transition has a protected function
that also writes the message, the task and the audit row; an `update` in a SQL
console would produce a `sent` send with no `app.messages` row, or would trip
`triage_reply_sends_sent_check`.

### 5.2 If reconcile gives up

Two counted passes with no match leave the send `failed` with
`error_code = 'provider_lost_no_evidence'`, an audit row
`triage.reply_send_failed` carrying `decidedAt: reconciliation`, and the
operator task deliberately left **open**. The composer reopens holding the
text. Do not press Send again until the provider history and the recipient's
mailbox have both been checked as in §2.3: a `provider_lost_no_evidence` send
is one the product could not find, not one it proved absent.

### 5.3 If a duplicate was sent

This is the failure the whole design exists to prevent. Treat it as an
incident.

1. **Stop.** Set `TRIAGE_REPLY_SEND_ENABLED` to blank on **both** web and
   workflows and redeploy. Web then refuses at the action with
   `reply_send_disabled`; workflows claims nothing.
2. **Preserve the evidence.** Capture, as identifiers only: both provider email
   ids and their `timestamp_created`, the thread id, the send id, the
   `app.idempotency_records` row for
   `v1|instantly_email_reply|<sendId>` with its `status`, `started_at`,
   `completed_at` and `response_json`, every `app.audit_events` row for
   `resource_type = 'triage_reply_send'` and that `resource_id`, and the
   `reconcile_sending_completed` lines for the runs involved. Do not modify
   any of them.
3. **Read the settlement counter.** `duplicateEvidence` greater than zero in
   the settlement step means the product saw the duplicate and correctly
   refused to record either one, leaving the task open. That distinguishes
   "the product sent twice" from "the product found two things it could not
   tell apart" — for example a manual reply someone sent from the Instantly
   Unibox into the same thread, which matches on everything but was not sent
   by Provena.
4. **Do not clear the operator task** and do not re-run the drill.
5. **Report it** against TRI-17, and against I12 and `executeProviderEffect` if
   the effect row shows a second `perform`. TRI-17 does not close.

## 6. Historical gaps and their current disposition

The original gaps are retained with their current status; none establishes a
completed provider drill.

- **Response-loss hook: the original gap is resolved in checked code.** The
  original implementation had no hook and proposed the host-level methods
  retained in §2.1's historical record. The current paired exact-send/expiry
  wrapper supports staging and local loopback composition without process
  interruption or network loss. Its presence is not evidence that TRI-17 ran.
- **No readiness field for the Triage gates.** Neither `/api/ready` route
  reports `TRIAGE_REPLY_SEND_ENABLED`, `TRIAGE_INBOX_ENABLED` or
  `TRIAGE_CLASSIFIER_ENABLED`. The reconcile summary's
  `triage_reply_stuck_enabled` and `triage_reply_ambiguous_enabled` are the
  runtime read-back for those gates, and appear once reconcile has run. The
  selected `triageReplyDrill` ID/expiry pair is separately exposed by workflows
  readiness; it does not report all three Triage gates.
- **No operator read function for a send.** There is no `private.` function
  that returns one `app.triage_reply_sends` row for inspection.
  `private.list_ambiguous_triage_reply_sends_due` and
  `private.list_triage_reply_sends_due` are worker-only and mutate
  (`list_triage_reply_sends_due` expires rows and raises tasks), so neither is
  safe to call by hand. The read-only `select` statements above are the
  substitute, and they are reads against Provena's own tables rather than a
  protected function.
- **Reply-draft prompt: seed inactive, local activation verified.** No global
  activation migration was added. The exact local 2026-09-22 activation and
  read-only verification are recorded in §1.5; hosted activation remains
  unverified. Manual replies and the ambiguity drill do not require AI drafting.
- **`private.check_sending_domain_availability` is not involved here.** It
  exists, but nothing on the reply path calls it.
