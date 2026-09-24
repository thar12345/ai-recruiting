# Fourth controlled recipient through Publish more

| Field                    | Value                                                       |
| ------------------------ | ----------------------------------------------------------- |
| Status                   | Publish-to-first-send verified; reply acceptance pending    |
| Owner                    | Local Sending QA session                                    |
| Tracking                 | User-authorized fourth controlled recipient; draft PR #558  |
| Target                   | Local Publish more → normal workers → Instantly lead upload |
| Target branch            | feat/sending-triage-local-qa                                |
| Verified repository base | bd25438f — SQL21–23 continuation                            |
| Last verified            | 2026-09-23                                                  |
| Review cadence           | Before each local migration and recipient admission         |

## Outcome and scope

Prepare one clearly labelled synthetic Ready candidate with the user's new,
controlled mailbox. The user will publish through the normal UI. Preserve all
three previous members and their decisions. Verify durable publication,
known-contact reuse, release, and provider lead identity independently.
The controlled address stays out of checked documentation and fixtures.
This test does not claim an external contact lookup succeeded.

## Current evidence

Initial inspection found an empty Ready pool. The scoped grant has three immutable
members and nine reserved sequence-email liability units. The campaign is
active at generation five. Contact enrichment is unconfigured; the original
parent probed discovery before any child could reuse an already verified contact.
The user selected known-contact reuse, then published the synthetic Tharda QA
candidate through the normal UI at 03:20 UTC on September 23. Normal workers
completed reuse at 03:26; an exact operator amendment admitted the fourth
contact without altering the original grant. No external lookup was claimed.

## Changes

1. Return a protected all-contacts-reusable hint during enrichment registration.
   Skip discovery only for that exact positive hint; canonical child workers
   still recheck freshness, suppression, publication order and all other gates.
2. Add one explicit operator-only fourth-recipient amendment to a three-member
   grant. Keep original grant history, copy, daily caps, expiry and stop duties;
   reserve exactly three additional lifetime liability units. No fifth member,
   recipient replacement, new general authority or hosted activation.
3. Rehearse migrations and relevant positive/negative paths on the existing
   isolated QA database before applying any operator migration.
4. Prepare the synthetic Ready candidate without publishing. After the user's
   normal Publish more action, admit only its exact resolved controlled contact
   and observe ordinary workers and provider readback.

## Verification and remaining work

The real flow reached publication, normal known-contact reuse, exact fourth
admission, ordinary release, provider lead readback and the first sent email.
Instantly confirmed the correct lead in the existing campaign at 03:52 UTC and
its first sent message at 03:54:49 UTC. The browser showed In sequence and
mailbox health 1 released of 4. Original Not interested and Declined decisions
remain intact. Inbox receipt and a new reply still require separate evidence.

The initial three-email allowance was already allocated to two measured sends
and one outstanding follow-up. The user explicitly authorized one more email
for the current day. SQL21 adds a default-empty operator-only amendment; the
actual local receipt raises only that day's allowance from three to four.
Normal Pause/Resume then confirmed the new provider limit. Original counters,
future days, expiry and stop obligations were preserved. The active override,
recipient data and receipts are not committed.

SQL20 corrects the missing-work enrichment read. SQL22/SQL23 correct release
selection after Resume: the latest acknowledged serialization may be reused
only when generation, version, payload, step mapping and pinned source match
the latest preparation. Older superseded evidence cannot reopen release.
Focused suites pass 30 allowance and 203 release assertions. Final isolated
clean replay passes all 241 migrations and 122 SQL suites / 5,781 assertions.
Final `pnpm check` passed 12,225 unit/script tests and both builds. The isolated
foundation sequence also passed schema drift, Auth/worker/prompt checks,
concurrency checks, backup recovery, workflow integration and Triage acceptance.
Broader browser and live Triage acceptance remain tracked separately.

A missing Inngest development container delayed initial dispatch; the pinned
service was restored. Neither app nor the operator database was stopped or
reset. Local migrations were applied with exact target/head/hash guards and
preserved evidence. Operator source and schema now include 20260923070000 with
runtime floor 20260923020000. One-time receipts stay private; do not rerun them.

Pending: recipient Inbox/reply, live Submit with the delayed controlled reply,
remaining browser/Triage checks and temporary policy restoration. No staging
deploy, hosted sending activation, unrelated provider order or PR merge occurred.
