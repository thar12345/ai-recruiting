# Fourth controlled recipient through Publish more

| Field                    | Value                                                                    |
| ------------------------ | ------------------------------------------------------------------------ |
| Status                   | Active                                                                   |
| Owner                    | Local Sending QA session                                                 |
| Tracking                 | User-authorized fourth controlled recipient; draft PR #558               |
| Target                   | Local Publish more → normal workers → Instantly lead upload              |
| Target branch            | feat/sending-triage-local-qa                                             |
| Verified repository base | 7670c41b8cb77fa5a5729106ea06a143df10a749, with existing local QA changes |
| Last verified            | 2026-09-23                                                               |
| Review cadence           | Before each local migration and recipient admission                      |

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
The exact-address known-contact route was selected by the user. A synthetic
Tharda QA candidate is now Ready, with a user-confirmed controlled contact,
without fabricated provider evidence or a campaign membership.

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

Implemented and applied locally: migrations 20260923020000 and 20260923030000.
All 237 migrations replayed on the isolated database; 121 SQL suites / 5,744
assertions and schema drift passed. Unit/script tests: 12,225 passed. Both
production builds passed in a provider-free snapshot. Browser/foundation
validation continues separately.

The Ready setup passed a rolled-back rehearsal, then committed locally. A
browser read confirmed Tharda QA in Publish more; no publication was performed.
All original membership, enrollment, reply, message, grant and policy hashes
were unchanged by setup. Both local apps remain ready at head 20260923030000
with floor 20260923020000. Migration and setup receipts remain private in /tmp.

Pending: user Publish action, normal enrichment reuse, exact fourth-recipient
admission, release and Instantly lead readback. The grant still has three
members; the fourth is not authorized to send until explicitly admitted. No
end-to-end fourth-recipient result is claimed.
Existing policy restoration and pending-reply recipient Submit acceptance remain outstanding.
No service restarts, environment edits, operator resets or hosted mutations.
