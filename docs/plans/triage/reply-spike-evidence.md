# Instantly reply spike evidence (TRI-13)

**Status: run 2026-09-18 (UTC), three times; all six steps now exercised.** Run
A failed on step 3 and exposed a real defect in how a sent reply is compared;
run B, on the fix, passed every step the workspace could then exercise; run C,
once a second mailbox was connected, ran step 5 and returned the first finding
of the spike: **Instantly accepted a reply sent as a mailbox other than the
thread's.** `architecture.md` §9's pass criteria are met, with step 5 recorded
as an accepted cross-mailbox reply rather than the refusal the step expected.
The step 4 drill reconciled a lost response without resending, so in-OS reply
sending proceeds and the copy-to-clipboard fallback is not taken.

The spike is `architecture.md` §9's six steps, run by the owner with
`scripts/local/instantly-reply-spike.ts`. It sends real replies, so it runs
only with `--go`, only against a thread whose recipient is an address the
operator controls, and never automatically again after a failure. It writes
nothing to Provena's database.

Record identifiers, hashes and outcomes only: no body, no subject, and no
address except in the script's redacted form (`j***@***.com`).

## How to run

```sh
# Preview: no key read, no request made.
pnpm triage:reply-spike -- --mailbox <thread-mailbox> \
  --reply-to-email-id <inbound-instantly-email-id> \
  --confirm-operator-recipient <operator-controlled-address> \
  --cross-mailbox <second-workspace-mailbox>

# Execute: add --go, with INSTANTLY_API_KEY in the shell environment.
```

Before `--go`: the inbound email is a reply the operator sent from their own
address to the test mailbox; the cross mailbox is a second connected mailbox
in the same workspace. Exit code 0 is a pass, 1 is a fail or an incomplete
run, 2 is a refusal before any request, and 3 means the run stopped
unexpectedly: check the mailbox before running anything again.

## Run record

Runs A and B were executed from a detached worktree on
`feat/triage-reply-send-worker` (PR #504); run C from a detached worktree at
the `origin/main` head of the time, after that work had merged. All three ran
against the same inbound email and the same test thread.

| Field                             | Run A (first attempt, failed)                           | Run B (steps 1–4, 6)                          | Run C (run of record)                          |
| --------------------------------- | ------------------------------------------------------- | --------------------------------------------- | ---------------------------------------------- |
| Run date (UTC)                    | `2026-09-18` (step 2 sent `2026-09-18T01:14:07Z`)       | `2026-09-18`, after run A's fix               | `2026-09-18`, after a second mailbox connected |
| Operator                          | Tharsihan                                               | Tharsihan                                     | Tharsihan                                      |
| Repository commit                 | branch state over `1cdf93d4`, before the normaliser fix | `7e60d255`                                    | `61640a58` (`origin/main` head at run time)    |
| Run nonce (from the report)       | `02755afb`                                              | `9cc09b52`                                    | `b1b2bd71`                                     |
| Mailbox (redacted)                | `t***@***.ai`                                           | `t***@***.ai`                                 | `t***@***.ai`                                  |
| Operator recipient (redacted)     | `t***@***.com`                                          | `t***@***.com`                                | `t***@***.com`                                 |
| Cross mailbox (redacted)          | `not supplied`                                          | `not supplied`                                | `s***@***.org`                                 |
| Verdict                           | `fail`                                                  | `incomplete` (step 5 skipped; nothing failed) | `pass`                                         |
| Reply requests sent (from report) | `1`                                                     | `2`                                           | `3`                                            |
| Findings (from report)            | `none`                                                  | `none`                                        | `cross_mailbox_reply_accepted_by_provider`     |
| Exit code                         | `1`                                                     | `1`                                           | `0`                                            |

Run B's verdict was `incomplete` rather than `pass` for one reason: the script
returns `pass` only when a cross mailbox was supplied, and the workspace then
had one connected mailbox. No step failed. Run C supplied one, so its verdict
is `pass` — a `pass` records what step 5 observed, it does not assert that the
provider refused.

## Steps

Run C, the run of record:

| Step | What it proves                                                                                    | Outcome    | Identifiers and details                                                                                                                                                                |
| ---- | ------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | The inbound email exists, belongs to the mailbox, and came from the operator's address            | `passed`   | inbound email id `01a0b1d4-84c6-731f-ab69-cd56cae23f7e`; thread id `b4-GbrrP3lnFppihnLlbhk1kDx`                                                                                        |
| 2    | One `emails.replyTo` call is accepted and threads onto the inbound email                          | `passed`   | email id `01a0b328-0837-7402-8552-e149aa6aa4f6`; thread id `b4-GbrrP3lnFppihnLlbhk1kDx`; message id hash `sha256:3093feca63d64000`                                                     |
| 3    | Sent history shows exactly one item with that id, thread and body hash, from the mailbox          | `passed`   | list attempts `2`                                                                                                                                                                      |
| 4    | A reply whose response was lost is found by thread + subject + body hash + window, with no resend | `passed`   | client outcome `ambiguous:provider_timeout`; reconciled email id `01a0b328-5c81-7ed7-acd8-fb3b5aafc25c`; list attempts `1`; reply requests for step `1`; step 2 still single `true`    |
| 5    | Whether a reply as a mailbox other than the thread's is refused by the provider                   | `recorded` | **accepted, not refused** — replying as `s***@***.org` onto the other mailbox's thread returned email id `01a0b328-63f4-71ae-b16d-dd9061555bf4` on thread `b4-GbrrP3lnFppihnLlbhk1kDx` |
| 6    | Provena's suppression check refuses before any call                                               | `passed`   | `person_suppressed`; reply requests for step `0`                                                                                                                                       |

Run B passed steps 1–4 and 6 against the same inbound email and skipped step 5:

| Step | Outcome   | Identifiers and details                                                                                                                                                             |
| ---- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2    | `passed`  | email id `01a0b236-d0c0-7d0d-af1f-727ce5673e86`; thread id `b4-GbrrP3lnFppihnLlbhk1kDx`; message id hash `sha256:23c70fe29810bb8a`                                                  |
| 3    | `passed`  | list attempts `1`                                                                                                                                                                   |
| 4    | `passed`  | client outcome `ambiguous:provider_timeout`; reconciled email id `01a0b236-d5eb-7dcf-b59e-0617a420653a`; list attempts `2`; reply requests for step `1`; step 2 still single `true` |
| 5    | `skipped` | `cross_mailbox_not_supplied` — the workspace then had one connected mailbox, so no second `eaccount` existed to attempt this from                                                   |
| 6    | `passed`  | `person_suppressed`; reply requests for step `0`                                                                                                                                    |

Run A stopped at step 3 and sent one reply:

| Step | Outcome                  | Identifiers and details                                                                                    |
| ---- | ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| 1    | `passed`                 | inbound email id `01a0b1d4-84c6-731f-ab69-cd56cae23f7e`; thread id `b4-GbrrP3lnFppihnLlbhk1kDx`            |
| 2    | `passed`                 | email id `01a0b213-f0b8-7c4a-b841-f0b44c22fe8e`; same thread id; message id hash `sha256:cae7fb875aa59fa1` |
| 3    | `failed: reconcile_none` | list attempts `4`; the sent item was listed every time and rejected on its body hash alone                 |
| 4–6  | not reached              | the run stops on a failed step, so only one reply request was made and no duplicate could exist            |

Step 4 loses the response deterministically: the provider receives and answers
the request, and the script discards the answer and reports a client timeout.
A deadline raced against provider latency was not used because a deadline that
fires before the request leaves proves nothing about reconciliation.

Step 6 marks the operator recipient suppressed in memory and runs the reply
through the pre-call guard with the suppression register's normaliser; it
proves the order of the check and the call, not the database function
`find_person_suppression`, which TRI-15's pgTAP covers.

## What it proved and what it changed

A reply can be sent once through `emails.replyTo`, arrives on the thread it
answers, and is found again in sent history by thread, subject, body hash and
window. When the client loses the provider's answer, the same search finds the
message the provider did accept, so the send settles without a second request:
step 4 reconciled its lost reply on two list attempts with one reply request
for the step, and step 2's message was still the only one of its kind. That is
the ambiguity path TRI-15's settlement hook depends on, exercised against the
real provider rather than a fake. Suppression refuses before the call, with
zero provider requests for the step.

Run A earned that by failing. Instantly does not return a reply as it was
submitted: `POST /api/v2/emails/reply` is given `body.text`, and the listing
returns only `body.html`, re-wrapped as a whole HTML document with the subject
in `<title>` and the submitted blank lines flattened to a single space. Both
normalisers — the spike's body hash and the product's
`normalizeTriageReplyBodyForMatch` — kept a stripped tag's text and preserved
line structure, so the subject leaked into the body and no real reply could
ever match. The product's consequence was not a duplicate: its candidate test
is looser, so an unmatched send read as `inconclusive`, never `none`, and
nothing was ever settled as failed or sent again. The damage was that an
ambiguous send would stay ambiguous forever with its operator task open, and
would be re-listed against the provider on every reconcile run.

The fix is one normalisation, now shared: `normalizeTriageReplyBodyForMatch` in
`packages/domain/src/triage/reply-body.ts` removes the `<head>` before tags are
stripped, turns a tag into a space, and collapses every run of whitespace to
one. The product's settlement and the spike's body hash both call it, so the
spike keys on exactly what the product keys on. It ships in PR #504 ("Send
Triage replies once through Instantly", `7e60d255`) with the wrapped document
above as a regression fixture. Without the live run this defect would have
reached the phase-3 gate as a silently stuck settlement.

Run C added the one thing the workspace could not exercise before, and it did
not go the way step 5 assumed. `architecture.md` §9's pass criteria are
therefore met, with step 5 recorded as an observation rather than a refusal.

## Step 4 fallback decision

| Field                     | Value                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Report `fallbackDecision` | `none` (run B, and run C's drill reconciled the same way). Run A reported `undecided`: it never reached the drill.                   |
| Decision                  | in-OS reply sending proceeds                                                                                                         |
| Decided by and date       | Tharsihan, 2026-09-18                                                                                                                |
| Reason                    | The drill lost a real response and reconciled it without resending, so the composer does not have to fall back to copy-to-clipboard. |

If step 4 cannot be reconciled, in-OS reply sending stays off and the composer
becomes copy-to-clipboard for this V1 (`architecture.md` §9). `undecided` means
the drill itself did not lose a response, so the run proves nothing about
reconciliation and must be reviewed before any rerun.

## Step 5 finding — the provider enforces no mailbox ownership

Run C supplied a second connected mailbox and ran the step. Replying as
`s***@***.org` — a mailbox with no part in the thread — to an inbound email
belonging to `t***@***.ai`'s thread was **accepted**: `POST /emails/reply`
returned `01a0b328-63f4-71ae-b16d-dd9061555bf4` on thread
`b4-GbrrP3lnFppihnLlbhk1kDx`, the same thread the other mailbox owns. The
finding is recorded by the script as `cross_mailbox_reply_accepted_by_provider`.

Stated plainly: **Instantly enforces no mailbox ownership on
`POST /emails/reply`.** Any `eaccount` connected to the workspace may reply
onto any thread in it. The provider will not refuse a wrong mailbox, will not
warn, and the reply reaches the candidate looking like a message from a person
who never wrote to them.

So Provena's own derivation of the mailbox from the thread — I13, "the command
derives `sending_inbox_id` from the last outbound message on the thread"
(`architecture.md` §3.7) — is the **only** guard. There is no provider-side
safety net behind it. A defect in that derivation, or any path that lets an
`eaccount` reach the adapter from anywhere but the thread's own sending inbox,
sends from the wrong mailbox and nothing downstream catches it. That raises
I13 from an internal tidiness invariant to the single control on a
candidate-visible, irreversible outcome, and it is why the guard is audited in
code rather than assumed. The step needs no rerun; what it changes is how much
weight I13 carries, which belongs in review of TRI-15/TRI-16 and in the
`TRIAGE_REPLY_SEND_ENABLED` gate record at TRI-17.

## Clean-up

| Item                                                    | Done                                                                                                                                                                                                                |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spike replies left in, or removed from, the test thread | `left` — six replies were sent in total to the operator-controlled recipient (one in run A step 2, two in run B steps 2 and 4, three in run C steps 2, 4 and 5) and all six remain in the mailbox; none was deleted |
| Scoped API key used for the run deleted                 | `no` — all three runs used the existing `INSTANTLY_API_KEY` already configured for Sending QA in the repository's local environment file; no run-scoped key was minted, and none was printed or committed           |
