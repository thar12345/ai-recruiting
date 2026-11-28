# LinkedIn delivery authority

Positive LinkedIn delivery needs operator-recorded authority and spare
per-sender capacity. This page covers capability evidence, grants and
revocations, the capacity policy, budgets, refunds and the operator command.
Dispatch, scheduling and observation are in
[linkedin-delivery.md](linkedin-delivery.md).

## Components

| Layer                  | File                                                                              |
| ---------------------- | --------------------------------------------------------------------------------- |
| Ports and commands     | `packages/application/src/linkedin-delivery-ports.ts`                             |
| Operator command       | `scripts/operators/linkedin-delivery-authority.ts`                                |
| Operator door names    | `scripts/operators/linkedin-delivery-authority-doors.ts`                          |
| Authority and capacity | `supabase/migrations/20261127081500_linkedin_delivery_authority_and_capacity.sql` |
| Company workspace link | `supabase/migrations/20261127081700_linkedin_company_workspace_link.sql`          |

The operator command runs as
`pnpm exec tsx scripts/operators/linkedin-delivery-authority.ts`. It targets
the local stack unless a hosted environment is named and separately approved
with `--approved-hosted-target`. It takes only digests and prints only ids and
codes. `show` reads the current grant and its capabilities. `status` calls
`private.load_linkedin_delivery_status`, which returns each stage's status,
reason and Start-blocked reason, today's Toronto budget use and dispatch counts
by kind and state for one Company and sender.

## Authority

Authority is granted only by an operator through the operator command, which
runs each door as `provena_release_operator` in one transaction.

1. `private.link_linkedin_company_workspace` (`link-workspace`) binds one active
   Company to the HeyReach workspace named by `HEYREACH_WORKSPACE_ID`. It creates
   a Company-scoped HeyReach provider connection and a `ready`
   `linkedin_company_workspaces` row, which hiring-manager connection
   invitations require. It prints the provider connection id that evidence is
   recorded against. Running it again for the same workspace is `unchanged`;
   a Company already bound elsewhere is a `conflict` and is never rebound.
2. `private.record_linkedin_delivery_capability_evidence` records which
   provider facts are proven for one connection and HeyReach workspace. It
   binds the evidence to the sha256 of the HeyReach key and to an evidence
   digest. Its validity ends at most 90 days ahead.
3. `private.authorize_linkedin_delivery` grants one physical sender within one
   Company. A grant names its effect kinds, optional Role ids, the Members
   allowed to send manual replies, a validity window of at most 90 days and the
   sha256 of the hiring manager's written consent. Grant generations are
   numbered per HeyReach workspace.
4. `private.revoke_linkedin_delivery_authorization` revokes a grant under the
   same per-sender advisory lock that every positive mark takes.
5. `private.load_linkedin_delivery_authority` returns the current grant with
   each capability as an explicit boolean and never a credential digest.

For a Company and sender only the grant with the highest generation counts. A revoked or expired newest grant never
falls back to an older one. Evidence, grants, revocations and admissions are
append-only.

Effect kinds are `invite_import`, `invite_start`, `message_import`,
`message_start`, `campaign_restart` and `manual_reply`. Automated delivery and
manual replies are separate grants. A grant is refused with
`capability_unproven` unless its evidence proves every capability each kind
needs. `private.linkedin_delivery_required_capabilities` holds these provisional
rules.

| Kinds                             | Capabilities required                          |
| --------------------------------- | ---------------------------------------------- |
| `invite_import`, `invite_start`   | `p10`, `rate_limits`, `sequence_end_behaviour` |
| `message_import`, `message_start` | The invitation set plus `acceptance_timestamp` |
| `campaign_restart`                | The invitation set plus `restart_after_resume` |
| `manual_reply`                    | `rate_limits`                                  |

The dispatch marks compare the worker's key digest with the digest on the
current grant's evidence. Rotating the HeyReach key lapses every grant.

## Capabilities

Each fact HeyReach has not proven is a capability that is false until recorded
evidence proves it.

| Capability                    | Unproven fact                                                              |
| ----------------------------- | -------------------------------------------------------------------------- |
| `calendar_readback`           | The schedule reads back. Waived by the owner; no kind requires it.         |
| `dispatch_point_of_no_return` | Not required: every import is marked as a possible dispatch first.         |
| `already_connected_readback`  | A lead already connected to the sender is visible as such.                 |
| `acceptance_timestamp`        | An acceptance time exists. Acceptance is recorded at the DB clock.         |
| `sequence_end_behaviour`      | What a lead's sequence does after its last step.                           |
| `restart_after_resume`        | A campaign restarts after Resume. A resumed Role stays paused at HeyReach. |
| `rate_limits`                 | HeyReach's request limits.                                                 |
| `p10`                         | The remaining PRO-609 proof item.                                          |

## Data

| Table                                                               | Holds                                                                                     |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `linkedin_delivery_capability_evidence`                             | Proven provider facts per connection and workspace, bound to the key digest. Append-only. |
| `linkedin_delivery_authorizations`, `..._authorization_revocations` | Numbered grants and their revocations. Append-only.                                       |
| `linkedin_delivery_policy`                                          | One seeded row of provisional caps, window and pacing.                                    |
| `linkedin_sender_action_budgets`                                    | Consumed and refunded counts per sender, Toronto day and action kind. Both only grow.     |
| `linkedin_action_admissions`                                        | One spent reservation per dispatch or manual reply. Append-only.                          |
| `linkedin_action_refunds`                                           | One refund per automated reservation after a definite non-application. Append-only.       |
| `linkedin_delivery_effect_admissions`                               | Which grant generation and evidence admitted each claim generation. Append-only.          |

All are in schema `app`, with row-level security and no runtime table grants.

The schema floors are in `packages/database/src/schema-compatibility.ts`: web
and the minimum runtime need `20261127081500`, and the worker needs
`20261127081600`. The pre-450 three-argument
`private.mark_linkedin_triage_reply_dispatching` always returns `stale`, so an
older worker cannot mark a manual reply.

## Capacity

`app.linkedin_delivery_policy` holds the caps as data.

| Policy value   | Seeded default                                        |
| -------------- | ----------------------------------------------------- |
| Budget day     | America/Toronto calendar day.                         |
| Send window    | 09:00 to 20:00 Toronto, end exclusive.                |
| Invitations    | 20 per day and at most 100 in a rolling seven days.   |
| Messages       | 50 per day, automated and manual together.            |
| Manual reserve | 15 of the daily messages are kept for manual replies. |

`private.reserve_linkedin_action_budget` spends one action per dispatch or
reply in `app.linkedin_sender_action_budgets` and appends to
`app.linkedin_action_admissions`. An import spends its budget at claim time,
and a manual reply at its dispatch mark. Consumed and refunded counts both only
grow, and a day's spend is consumed less refunded. Exhaustion names the start
of the next Toronto budget day.

An automated reservation is refunded into the append-only
`app.linkedin_action_refunds` only when HeyReach definitely did not apply the
effect.

| Refund reason       | When                                                                                                                                                                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `not_dispatched`    | The claim recorded nothing sent before the mark.                                                                                                                                                                              |
| `rate_limited`      | A 429, including the fifth definite rejection that needs an operator.                                                                                                                                                         |
| `retryable`         | A definite retryable rejection, including the fifth one.                                                                                                                                                                      |
| `refused`           | `private.refuse_linkedin_delivery_dispatch`, which runs only before the mark.                                                                                                                                                 |
| `operator_required` | Operator review recorded from `claimed`, before the mark, such as an unbuildable specification, or after the mark for a definite non-retryable rejection (`provider_rejected`), such as an import HeyReach added nobody from. |
| `deferred`          | A requeued import held back while its stage takes no import, so nothing was sent.                                                                                                                                             |
| `carried_over`      | A requeued import's reservation from an earlier budget day.                                                                                                                                                                   |

Acknowledged, `unknown` and lapsed-mark dispatches and manual replies are never
refunded.

`private.ensure_linkedin_dispatch_reservation` keeps exactly one live
reservation on the current budget day for an import dispatch. It keeps
today's reservation. Otherwise it refunds an earlier day's as `carried_over`
and reserves again, or reports exhaustion. On exhaustion a requeued dispatch
stays queued until the next budget day, and the mark defers with
`budget_exhausted`. A spend therefore always counts against the day it is
reserved on.

## Manual replies

Manual replies from Triage keep their own gate and worker (see
[triage-replies.md](triage-replies.md)). Their mark is
`private.mark_linkedin_triage_reply_dispatching` with the key digest. It needs a
current grant that covers `manual_reply` and names the replying Member, and it
spends one message, reserve included, without a send window. When the budget is
spent the reply returns to `queued` with `deferred_until` at the next budget
day. The worker returns `deferred_budget` without a retry and the five-minute
sweep redelivers it once due.

## Invariants

- No positive effect without a current, unrevoked, unexpired, credential-bound
  grant whose evidence proves every capability its kind needs.
- Each reservation counts against the Toronto day it is held on, and the
  budget table check keeps a day's spend within its cap.
- Evidence, grants, revocations, admissions and refunds are never updated or
  deleted.

## Known gaps

- Every capability is unproven, so `private.authorize_linkedin_delivery`
  refuses every kind.
- The caps, the Toronto budget day, the 90-day grant limit, the capability
  rules per kind and deferral of manual replies are provisional policy values.
