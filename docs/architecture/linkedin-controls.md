# LinkedIn local controls

LinkedIn controls cease local positive work and retain original negative-control
requests. PostgreSQL owns the activation generation, terminal local intent and
complete target inventory. Original participation and provider identities come
from [linkedin-delivery-ledger.md](linkedin-delivery-ledger.md). Remote
execution of pause and Stop intents and the reviewed Resume are described in
[linkedin-remote-controls.md](linkedin-remote-controls.md).

## Components

| Layer                   | File                                                              |
| ----------------------- | ----------------------------------------------------------------- |
| Application contract    | `packages/application/src/linkedin-controls.ts`                   |
| Protected store adapter | `packages/database/src/linkedin-controls-repository.ts`           |
| Parent error boundary   | `packages/database/src/linkedin-control-errors.ts`                |
| Web state read          | `apps/web/src/features/outreach/linkedin-control-data.ts`         |
| Web pause and Stop      | `apps/web/src/features/outreach/linkedin-control-actions.ts`      |
| Role and member UI      | `apps/web/src/features/outreach/components/linkedin-controls.tsx` |

## Flow

1. A Member reads the scoped activation generation and managed enrollment
   statuses. Missing activation is explicit. Commands accept Company, Role and
   enrollment identifiers with compare-and-set inputs, never provider targets.
2. Manual pause compares the existing generation, disables it, increments the
   generation and stamps `manual_pause`. It appends one requested pause per
   original shared stage. This differs from terminal enrollment Stop.
3. Stop compares the enrollment status and fences its actions. Request and
   message actions still waiting or ready become held. Strictly proven local
   work can finish as `stopped`; uncertain remote liability remains `stopping`
   where the enrollment is mutable.
4. The stop records either a `local_stop` with proven non-dispatch or original
   per-participation `stop` requests. Missing participation mapping with retained
   liability produces an explicit unresolved-enrollment target. Terminal and
   unknown historical work remains in target discovery.
5. Role archive disables existing activation authority with `role_archived`,
   requests original shared-stage pauses and appends enrollment controls.
   Manual pause appends no enrollment controls. Suppression and matched or
   manually linked reply hooks append their own enrollment controls in the
   parent transaction. They cover every managed LinkedIn enrollment of the
   affected Person across the Company's Roles.
6. The read-only worker inventory retains independent causes and immutable
   original targets. It does not claim processing work or return provider
   permission, completion or Resume authority. Remote work converges intents
   separately, as described in
   [linkedin-remote-controls.md](linkedin-remote-controls.md).

## Data

| State                       | Authority                                                                                                             |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `linkedin_role_activations` | Existing `enabled` and `generation`, with `pause_kind` and `paused_at` distinguishing manual pause from Role closure. |
| `linkedin_control_intents`  | Append-only cause/source/target identity, original protected target snapshot, correlation and request time.           |

Intent kinds are `pause`, `stop` and `local_stop`. Causes are `manual_pause`,
`manual_stop`, `role_archived`, `suppression` and `reply`. Repeated evidence for
the same cause/source/target converges; a different cause remains independent.
There is no mutable remote-processing status on an intent. Remote progress
lives on the execution each intent links to.

## Gates and authority

| Door                                    | Runtime | Contract                                                                                   |
| --------------------------------------- | ------- | ------------------------------------------------------------------------------------------ |
| `private.load_linkedin_control_state`   | Web     | Active Member and Company/Role-scoped generation and enrollment statuses.                  |
| `private.pause_linkedin_role`           | Web     | Generation CAS, actor-scoped receipt and atomic negative targets.                          |
| `private.stop_linkedin_enrollment`      | Web     | Status CAS, actor-scoped receipt and terminal local cessation or requested remote targets. |
| `private.load_linkedin_control_intents` | Worker  | Bounded original negative/local-stop inventory, including shared-stage pauses.             |

Runtime roles have no direct table grants. Internal append helpers have no
runtime grants. Archive, suppression and reply producers invoke them within
their already authorized transaction.

LinkedIn activation is independent of an Email campaign pause. Disabled
activation prevents new LinkedIn admission, stage requests, stage effects and
delivery-subject registration. Activate cannot reset a disabled generation and
does not serve as Resume. Only the separate reviewed Resume door re-enables a
manual pause. Historical subject replay supplies no execution permission.

## Locking and atomic failure

Member commands serialize through the Role advisory fence. Manual Stop follows
Company, Role, campaign, Person, membership, enrollment and action ordering.
Descendant cascade helpers reuse their parent's enrollment/action fences. They
acquire no Role, campaign, stage, workspace or provider ancestor locks.

Control target snapshots intentionally avoid ancestor foreign keys that would
acquire an implicit key lock under those descendant fences. Original enrollment
and participation references remain constrained. New stage work rechecks disabled
activation. New effect-subject registration also rejects retained Stop or
local-stop intent for its recipients.

An incomplete inventory raises the exact SQL condition `P0617`. Direct control
doors roll their entire body back and return `incomplete`. Parent archive,
suppression and reply commands abort together with their Email changes, audit
rows and receipts. They never commit partial cessation while reporting success.

The database adapter recognizes the exact PostgreSQL condition through supported
driver wrappers and preserves `LinkedInControlInventoryIncompleteError` across
existing parent repositories. Web actions return a distinct incomplete-control
failure. Raw driver details and message-text heuristics do not identify this
condition.

## Invariants

- Requested controls never prove provider cancellation or withdrawal. A pause
  request for a shared stage does not prove every enrollment stopped remotely.
- Local completion requires three never-attempted, non-unknown actions, no
  retained delivery or remote-stop liability and no actual same-Role contact
  through canonical identity. Missing provider results supply no absence proof.
- Proven local Stop uses the existing reservation-release door while holding
  the same fences. Changed proof rolls the command back as a conflict.
- Original copy, sender, participation and contact history survive all local
  controls. Independent later causes cannot erase an earlier stop request.
- Reply hooks reuse established matched or manually linked reply attribution.
  They infer no incoming LinkedIn sender marker from transport observations.
- A quarantined LinkedIn observation appends `reply`-cause controls with source
  `quarantine:<observation>` for every enrollment it could belong to. Member
  dismissal resumes nothing. See [linkedin-inbox.md](linkedin-inbox.md).

## Known gaps

- No remote state proves provider cancellation. Remote execution gaps are listed
  in [linkedin-remote-controls.md](linkedin-remote-controls.md#known-gaps).
- Prospective sender changes after enrollment require manual LinkedIn pause and
  strict no-remote-liability proof. The conservative predicate has no durable
  remote-confirmation state, so retained remote liability remains held. Existing
  enrollments keep their original sender.

Managed history reads continue under their independent scoped authority in
[linkedin-inbox.md](linkedin-inbox.md).
