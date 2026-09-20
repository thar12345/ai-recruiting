# ADR 0008: Separate bounded Sending acceptance from general release evidence

- **Status:** Proposed — implementation and integrated verification in progress
- **Date:** September 18, 2026
- **Decision owner:** Sending engineering

## Context

The general Sending policy requires exact provider capability evidence. A
small first-release acceptance exercise needs the ordinary CPL and durable
worker journey before the broader provider experiments are complete. Passing
permission as fabricated capability evidence would obscure that distinction.
A private runner requiring a person to reopen and stop each day would not
exercise the shipping workflow.

## Decision under review

Keep `general_v1` unchanged. Add an explicitly selected, default-off
`scoped_acceptance_v1` policy backed by separate immutable permission records.
There is no fallback from a failed general authorization to scoped permission.

An operator freezes one campaign, one mailbox, one provider connection and
credential digest, one saved three-step sequence, one finite calendar, and one
to three exact verified recipient contacts. Approval reserves three lifetime
email obligations per recipient, at most nine. Permanent campaign and member
bindings prevent approval renewal, re-enrollment or ambiguous retries from
replenishing that limit. This is a bound on authorized work, not a claim that
arbitrary provider behavior cannot exceed it.

Approval may occur while paused with client review pending. It grants no
positive dispatch until ordinary Resume attests the exact saved version.
Every positive provider operation, including inactive creation and copy/day
configuration, requires current scope and ordinary safety checks. Workers
cannot mint grants. Individual lead Resume is excluded.

The shipping workflow performs scheduled day opening and reconciliation.
Independent durable stop obligations cover day close, revocation and detected
scope failure. The five-minute recovery sweep is a recovery target, not an
outage guarantee. Stop recovery survives expiry of positive permission.
Unresolved prior effects block later positive work. An ambiguous activation
can arrive remotely after a later pause; a subsequent paused snapshot alone
does not clear that uncertainty.

## Alternatives and consequences

- Waiting for every broader capability experiment retains the general policy
  but prevents the requested smaller exercise.
- A permissive test adapter or fabricated evidence would bypass the production
  authorization boundary and is rejected.
- A private supervised runner would leave automatic workflow behavior unproved
  and is rejected for this acceptance journey.
- The scoped policy adds a separate permission and shutdown lifecycle. It must
  prove exact selection, immutable lifetime accounting, expiry/revocation,
  ordinary gates and recovery through real protected database stores before
  activation. Focused unit tests alone do not satisfy that requirement.

The implementation plan and remaining evidence are in
[Scoped automatic Sending acceptance](../plans/scoped-sending-acceptance.md).
This record approves no deployment, grant, provider call or live campaign.
