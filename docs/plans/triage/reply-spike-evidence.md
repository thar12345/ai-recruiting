# Instantly reply spike evidence (TRI-13)

**Status: not run.** This is the template the owner fills in after running the
spike. Every value below is a placeholder until then; nothing here is evidence
yet.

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

| Field                             | Value                                                |
| --------------------------------- | ---------------------------------------------------- |
| Run date (UTC)                    | `<YYYY-MM-DDTHH:MM:SSZ>`                             |
| Operator                          | `<name>`                                             |
| Repository commit                 | `<full SHA>`                                         |
| Run nonce (from the report)       | `<runNonce>`                                         |
| Mailbox (redacted)                | `<x***@***.tld>`                                     |
| Operator recipient (redacted)     | `<x***@***.tld>`                                     |
| Cross mailbox (redacted)          | `<x***@***.tld>` or `not supplied`                   |
| Verdict                           | `<pass \| fail \| incomplete>`                       |
| Reply requests sent (from report) | `<replyRequestsSent>`                                |
| Findings (from report)            | `<none \| cross_mailbox_reply_accepted_by_provider>` |
| Exit code                         | `<0 \| 1 \| 2 \| 3>`                                 |

## Steps

| Step | What it proves                                                                                    | Outcome                    | Identifiers and details                                                                                                                                     |
| ---- | ------------------------------------------------------------------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | The inbound email exists, belongs to the mailbox, and came from the operator's address            | `<passed \| failed: code>` | inbound email id `<id>`; thread id `<thread_id>`                                                                                                            |
| 2    | One `emails.replyTo` call is accepted and threads onto the inbound email                          | `<passed \| failed: code>` | email id `<id>`; thread id `<thread_id>`; message id hash `<sha256:…>`                                                                                      |
| 3    | Sent history shows exactly one item with that id, thread and body hash, from the mailbox          | `<passed \| failed: code>` | list attempts `<n>`                                                                                                                                         |
| 4    | A reply whose response was lost is found by thread + subject + body hash + window, with no resend | `<passed \| failed: code>` | client outcome `<ambiguous:provider_timeout>`; reconciled email id `<id>`; list attempts `<n>`; reply requests for step `<1>`; step 2 still single `<true>` |
| 5    | A reply as a mailbox other than the thread's is refused by the provider                           | `<recorded \| skipped>`    | provider outcome `<rejected:code \| ambiguous:code \| accepted>`; email id if accepted `<id>`                                                               |
| 6    | Provena's suppression check refuses before any call                                               | `<passed \| failed: code>` | reply requests for step `<0>`                                                                                                                               |

Step 4 loses the response deterministically: the provider receives and answers
the request, and the script discards the answer and reports a client timeout.
A deadline raced against provider latency was not used because a deadline that
fires before the request leaves proves nothing about reconciliation.

Step 6 marks the operator recipient suppressed in memory and runs the reply
through the pre-call guard with the suppression register's normaliser; it
proves the order of the check and the call, not the database function
`find_person_suppression`, which TRI-15's pgTAP covers.

## Step 4 fallback decision

| Field                     | Value                                                                                           |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| Report `fallbackDecision` | `<none \| copy_to_clipboard \| undecided>`                                                      |
| Decision                  | `<in-OS reply sending proceeds \| composer becomes copy-to-clipboard for V1 \| rerun required>` |
| Decided by and date       | `<name, YYYY-MM-DD>`                                                                            |
| Reason                    | `<one sentence>`                                                                                |

If step 4 cannot be reconciled, in-OS reply sending stays off and the composer
becomes copy-to-clipboard for this V1 (`architecture.md` §9). `undecided` means
the drill itself did not lose a response, so the run proves nothing about
reconciliation and must be reviewed before any rerun.

## Step 5 note

If the provider accepted the cross-mailbox reply, Provena's own derivation of
the mailbox from the thread (I13) is the only guard; record here whether that
changes TRI-15's acceptance: `<note>`.

## Clean-up

| Item                                                    | Done                |
| ------------------------------------------------------- | ------------------- |
| Spike replies left in, or removed from, the test thread | `<left \| removed>` |
| Scoped API key used for the run deleted                 | `<yes \| no>`       |
