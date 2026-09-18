# Instantly reply spike evidence (TRI-13)

**Status: run 2026-09-18 (UTC), twice.** Run A failed on step 3 and exposed a
real defect in how a sent reply is compared; run B, on the fix, passed every
step the workspace can exercise. `architecture.md` §9's pass criteria are met
except step 5, the cross-mailbox refusal, which cannot be attempted until a
second mailbox is connected to the workspace. The step 4 drill reconciled a
lost response without resending, so in-OS reply sending proceeds and the
copy-to-clipboard fallback is not taken.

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

Both runs were executed from a detached worktree on
`feat/triage-reply-send-worker` (PR #504), against the same inbound email and
the same test thread.

| Field                             | Run A (first attempt, failed)                           | Run B (run of record)                         |
| --------------------------------- | ------------------------------------------------------- | --------------------------------------------- |
| Run date (UTC)                    | `2026-09-18` (step 2 sent `2026-09-18T01:14:07Z`)       | `2026-09-18`, after run A's fix               |
| Operator                          | Tharsihan                                               | Tharsihan                                     |
| Repository commit                 | branch state over `1cdf93d4`, before the normaliser fix | `7e60d255`                                    |
| Run nonce (from the report)       | `02755afb`                                              | `9cc09b52`                                    |
| Mailbox (redacted)                | `t***@***.ai`                                           | `t***@***.ai`                                 |
| Operator recipient (redacted)     | `t***@***.com`                                          | `t***@***.com`                                |
| Cross mailbox (redacted)          | `not supplied`                                          | `not supplied`                                |
| Verdict                           | `fail`                                                  | `incomplete` (step 5 skipped; nothing failed) |
| Reply requests sent (from report) | `1`                                                     | `2`                                           |
| Findings (from report)            | `none`                                                  | `none`                                        |
| Exit code                         | `1`                                                     | `1`                                           |

Run B's verdict is `incomplete` rather than `pass` for one reason: the script
returns `pass` only when a cross mailbox was supplied, and this workspace has
one connected mailbox. No step failed.

## Steps

Run B, the run of record:

| Step | What it proves                                                                                    | Outcome   | Identifiers and details                                                                                                                                                             |
| ---- | ------------------------------------------------------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | The inbound email exists, belongs to the mailbox, and came from the operator's address            | `passed`  | inbound email id `01a0b1d4-84c6-731f-ab69-cd56cae23f7e`; thread id `b4-GbrrP3lnFppihnLlbhk1kDx`                                                                                     |
| 2    | One `emails.replyTo` call is accepted and threads onto the inbound email                          | `passed`  | email id `01a0b236-d0c0-7d0d-af1f-727ce5673e86`; thread id `b4-GbrrP3lnFppihnLlbhk1kDx`; message id hash `sha256:23c70fe29810bb8a`                                                  |
| 3    | Sent history shows exactly one item with that id, thread and body hash, from the mailbox          | `passed`  | list attempts `1`                                                                                                                                                                   |
| 4    | A reply whose response was lost is found by thread + subject + body hash + window, with no resend | `passed`  | client outcome `ambiguous:provider_timeout`; reconciled email id `01a0b236-d5eb-7dcf-b59e-0617a420653a`; list attempts `2`; reply requests for step `1`; step 2 still single `true` |
| 5    | A reply as a mailbox other than the thread's is refused by the provider                           | `skipped` | `cross_mailbox_not_supplied` — the workspace has one connected mailbox, so no second `eaccount` exists to attempt this from                                                         |
| 6    | Provena's suppression check refuses before any call                                               | `passed`  | `person_suppressed`; reply requests for step `0`                                                                                                                                    |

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

`architecture.md` §9's pass criteria are therefore met except the cross-mailbox
refusal, which needs a second connected mailbox.

## Step 4 fallback decision

| Field                     | Value                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Report `fallbackDecision` | `none` (run B). Run A reported `undecided`: it never reached the drill.                                                              |
| Decision                  | in-OS reply sending proceeds                                                                                                         |
| Decided by and date       | Tharsihan, 2026-09-18                                                                                                                |
| Reason                    | The drill lost a real response and reconciled it without resending, so the composer does not have to fall back to copy-to-clipboard. |

If step 4 cannot be reconciled, in-OS reply sending stays off and the composer
becomes copy-to-clipboard for this V1 (`architecture.md` §9). `undecided` means
the drill itself did not lose a response, so the run proves nothing about
reconciliation and must be reviewed before any rerun.

## Step 5 note

Not applicable to these runs: the workspace has one connected mailbox, so there
was no second `eaccount` to attempt a cross-mailbox reply from, and
`--cross-mailbox` was not supplied. Whether the provider refuses such a reply is
therefore unproven, and Provena's own derivation of the mailbox from the thread
(I13) stands unassisted until it is. This does not change TRI-15's acceptance —
I13 is a Provena invariant with its own tests, not a provider guarantee — but
the step should be rerun, alone, once a second mailbox is connected, before the
`TRIAGE_REPLY_SEND_ENABLED` gate record is closed at TRI-17.

## Clean-up

| Item                                                    | Done                                                                                                                                                                                                |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spike replies left in, or removed from, the test thread | `left` — three replies were sent in total to the operator-controlled recipient (one in run A step 2, two in run B steps 2 and 4) and all three remain in the mailbox; none was deleted              |
| Scoped API key used for the run deleted                 | `no` — the runs used the existing `INSTANTLY_API_KEY` already configured for Sending QA in the repository's local environment file; no run-scoped key was minted, and none was printed or committed |
