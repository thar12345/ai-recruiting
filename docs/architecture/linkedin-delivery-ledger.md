# LinkedIn delivery ledger

The delivery ledger retains original enrollment-to-provider-stage participation
and restrictive effect evidence. It supplies historical control targets without
granting provider execution or recording actual contact. Stage preparation is
described in [linkedin-outreach.md](linkedin-outreach.md).

## Components

| Layer                   | File                                                           |
| ----------------------- | -------------------------------------------------------------- |
| Application contract    | `packages/application/src/linkedin-delivery-ledger.ts`         |
| Protected store adapter | `packages/database/src/linkedin-delivery-ledger-repository.ts` |

## Flow

1. Stage installation and accepted request replay repair participation in the
   same transaction. The association uses the enrollment's original version,
   review, sender context, physical sender, provider connection and rendered
   inputs. Historical terminal enrollments remain eligible for association.
2. Participation pins the full enrollment rendering fingerprint, recipient
   profile and provider account. Its rendering fingerprint includes candidate
   first name, unlike the stage's fixed-input cohort fingerprint. Resource IDs
   can be established once, without retargeting earlier participation.
3. `private.ensure_linkedin_delivery_effect_subject` freezes one participation
   for an import. A Start subject requires the exact union of every retained
   import-subject member for that stage. Current enrollment status does not
   remove a recipient from this shared scope.
4. The effect stores immutable list and campaign IDs, recipient scope and request
   fingerprints. Replaying a different request or replacing a Start scope
   conflicts with the retained subject.
5. `private.record_linkedin_delivery_effect_evidence` records closed evidence
   under the expected revision. Dispatch risk, acknowledgment, positive
   membership and unknown outcomes remain distinct. A membership observation
   must match the original campaign, account and profile.
6. `private.load_linkedin_delivery_control_targets` reads retained targets for
   one Role or enrollment. It includes original versions and senders after
   completion, stop or closure, even when provider access is unavailable.

## Data

| Table                               | Authority                                                                                                                               |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `linkedin_stage_participations`     | Original enrollment/stage lineage, full rendering fingerprint, provider resources and separately observed campaign-lead and member IDs. |
| `linkedin_delivery_effect_subjects` | Immutable import or Start request scope, revision and sticky dispatch-risk, acknowledgment and uncertainty facts.                       |
| `linkedin_delivery_effect_members`  | Frozen subject-to-participation recipient scope and membership observation time.                                                        |

The ledger stores provider identities and fingerprints rather than message
bodies. Campaign-lead IDs and LinkedIn-member IDs are separate values. Neither
can be substituted for the other when constructing a control target.

## Gates and authority

The participation, effect-evidence and control-inventory doors are worker-only.
Runtime roles have no direct table grants. Existing Member stage-request doors
retain their authorization, compare-and-set and idempotency contracts while
repairing association internally.

Role advisory locking precedes Role, campaign and stage row locking. Effect
registration and evidence recording also fence the original enrollments.
Provider HTTP does not run inside these transactions.

A disabled LinkedIn activation or retained terminal control intent prevents new
effect-subject registration. Existing subject replay remains restrictive history,
not execution permission. See [linkedin-controls.md](linkedin-controls.md).

## Invariants

- Original participation, effect requests and recipient membership cannot be
  deleted or retargeted. Provider resource and membership identities become
  immutable once established.
- A stage has one frozen Start subject. Later growth of the retained import set
  cannot silently replace that subject with a different recipient scope.
- Possible dispatch, acknowledgment and uncertainty survive expiration or
  deletion of a generic provider claim. Later membership evidence does not
  clear earlier uncertainty. Contradictory membership retains a conflict fact.
- Actual sent and acceptance clocks remain separate action facts. Ledger
  registration, provider receipts and membership alone do not update them.
- A retained effect subject blocks LinkedIn proof of non-dispatch. Removing a
  generic claim cannot free its contact reservation. Participation without an
  effect subject is not actual-contact evidence.
- Control inventory distinguishes `not_attempted`, conservative
  `possible_import` and `membership_observed`. Missing member IDs stay nullable.
  An oversized inventory returns `incomplete` instead of a partial loaded set.

## Known gaps

- The ledger supplies no dispatch permit, provider credential, API allowance or
  action-capacity reservation.
- No scheduler, delivery worker or positive provider execution is composed from
  these doors. Approval, calendar, pending-invitation, observation and stop
  protections remain separate admission responsibilities.
- Control-target history records no verified cancellation of in-flight work.

Managed conversation observations and their history boundary are described in
[linkedin-inbox.md](linkedin-inbox.md).
