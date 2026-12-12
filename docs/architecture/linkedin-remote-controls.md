# LinkedIn remote controls

LinkedIn remote controls carry retained pause and Stop intents to HeyReach and
record what HeyReach acknowledges and reads back. They also own the explicit
Member Resume of a manual LinkedIn pause. Intents, causes and local cessation
are described in [linkedin-controls.md](linkedin-controls.md).

No state here certifies that queued provider work was cancelled. Quiescence is
always `unproven`. An acknowledgement, a `PAUSED` campaign readback or a `Paused`
lead readback is a provider fact, not a recall.

## Components

| Layer                     | File                                                              |
| ------------------------- | ----------------------------------------------------------------- |
| Processor and ports       | `packages/application/src/linkedin-remote-controls.ts`            |
| Protected store adapter   | `packages/database/src/linkedin-remote-controls-repository.ts`    |
| Provider composition      | `apps/workflows/src/lib/heyreach-controls.ts`                     |
| Worker                    | `apps/workflows/src/inngest/process-linkedin-controls.ts`         |
| Web read and Resume state | `apps/web/src/features/outreach/linkedin-control-view.ts`         |
| Web Resume action         | `apps/web/src/features/outreach/linkedin-control-actions.ts`      |
| Role and member UI        | `apps/web/src/features/outreach/components/linkedin-controls.tsx` |
| Testkit store fake        | `packages/testkit/src/linkedin-remote-control-store-fake.ts`      |

## Flow

1. `process-linkedin-controls-v1` runs on a cron with zero retries and
   concurrency one. With the gate off it returns `disabled` and claims nothing.
2. The claim door locks each Role's advisory fence and converges unlinked
   `pause` and `stop` intents onto one execution per provider resource. A pause
   targets an original shared stage. A Stop targets an original participation.
   `local_stop` intents need no remote work.
3. A stage never claimed for preparation becomes `no_remote_resource`. Any other
   missing campaign identity becomes `operator_required` with
   `stage_resource_unknown`. An enrollment without a participation becomes
   `operator_required` with `participation_unresolved`.
4. The door leases due executions with `SKIP LOCKED`, Stops first, then oldest.
   Each re-claim advances `claim_generation`. Claiming never consults activation
   `enabled` or any sending gate.
5. Inside one private step the processor loads the fenced original stage
   version and fixed inputs. It rebuilds the exact provider specification with
   `packages/application/src/linkedin-stage-preparation.ts`. It never reads the
   Role's current copy pointer.
6. A Stop without an observed member identity first scans bounded campaign-lead
   pages. A lead missing from that scan stays `unknown` as `member_unresolved`.
7. A Pause first reads the campaign. HeyReach refuses Pause on a `DRAFT`
   campaign, and a draft sends nothing, so while no Start for the stage was
   ever possibly sent `private.record_linkedin_control_draft_inactive` records
   the execution `observed_inactive` with no Pause request and no possible
   dispatch. The local pause keeps refusing Start until Resume. After a
   possibly sent Start, an unreadable campaign or any other status, the
   processor goes on to step 8.
8. The processor durably marks possible dispatch, then makes one Pause or Stop
   request. The result is recorded under the claim fence.
9. After an acknowledgement or an unresolved mutation, the same claim reads the
   campaign or lead back. No store call spans an HTTP request.

Step results and logs carry execution ids and outcome codes only. Claims,
profile URLs, member identities and copy stay inside the private step.

## Execution states

| State                    | Meaning                                                                |
| ------------------------ | ---------------------------------------------------------------------- |
| `requested`, `claimed`   | Due or leased work. Re-claimed work keeps its dispatch evidence.       |
| `dispatching`            | Possible dispatch is recorded. It is sticky and not proof of effect.   |
| `acknowledged`           | HeyReach answered 2xx. Readback follows in the same claim.             |
| `observed_paused`        | Readback shows `PAUSED` or `Paused`. Not cancellation proof.           |
| `observed_inactive`      | Readback shows `DRAFT`, `FINISHED`, `Finished` or `Failed`.            |
| `observed_contradiction` | Readback shows the resource still running. It is re-dispatched.        |
| `unknown`                | Unresolved mutation, unavailable read, scope mismatch or unseen lead.  |
| `no_remote_resource`     | No provider campaign could exist for the stage.                        |
| `operator_required`      | Rejection, provider 404, unbuildable specification or exhausted retry. |

An abandoned claim that marked possible dispatch is re-issued and recorded as
`mutation_unresolved`. Abandoned dispatches, unknown readbacks, contradictions
and unauthorized responses count as failures. The fifth moves an execution to
`operator_required`. Retry delay doubles from one minute to a one hour cap.

## Data

| Table                                | Authority                                                                                        |
| ------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `linkedin_control_executions`        | One retained execution per resource, claim fence, write-once dispatch and acknowledgement times. |
| `linkedin_control_execution_intents` | Append-only link from each intent to exactly one execution.                                      |
| `linkedin_control_observations`      | Append-only evidence codes per claim generation. No profile URL, member identity or body.        |
| `linkedin_role_resumes`              | Append-only Resume receipts with generation step, actor and review fingerprint.                  |

A trigger keeps execution target, resource and evidence times immutable and
advances `revision` on every change. A Resume-closed execution cannot reopen.
Stop executions are never closed.

## Gates and authority

| Door                                             | Runtime | Contract                                                                                        |
| ------------------------------------------------ | ------- | ----------------------------------------------------------------------------------------------- |
| `private.claim_linkedin_control_executions`      | Worker  | Materialize intents under the Role fence, then lease due work.                                  |
| `private.load_linkedin_control_specification`    | Worker  | Original stage version and fixed inputs, readable only by the live claim.                       |
| `private.mark_linkedin_control_dispatching`      | Worker  | Records possible dispatch before the provider request.                                          |
| `private.record_linkedin_control_result`         | Worker  | Fenced transition with one evidence row. A stale, expired or closed claim cannot write.         |
| `private.record_linkedin_control_draft_inactive` | Worker  | Fenced, before any provider call: a pause of a `DRAFT` no Start reached is `observed_inactive`. |
| `private.load_linkedin_control_executions`       | Web     | Active Member, exact Company and Role scope, listed open executions, counts and fingerprint.    |
| `private.resume_linkedin_role`                   | Web     | Reviewed Resume with receipt idempotency, generation compare-and-set and fingerprint echo.      |

`HEYREACH_CONTROLS_ENABLED` must equal `1`, with `HEYREACH_API_KEY` and
`HEYREACH_WORKSPACE_ID`, before the worker composes a provider. The gate is
workflows-only and independent of `HEYREACH_PREPARATION_ENABLED` and every
sending gate. Provider-free environments leave it blank. The composition exposes
only Stop, Pause, campaign read and campaign-lead page read.

## Resume

1. The Role Outreach screen lists open executions that need review and counts
   Stop endpoints that do not. An unrecognized state makes the whole read
   unavailable, and Resume is then not offered.
2. The Member confirms the review. The action sends the activation generation,
   the review fingerprint and an idempotency key.
3. The door refuses an archived Role, a non-manual pause, unmaterialized pause
   intents or any pause execution still in flight. A changed fingerprint returns
   `review_stale`.
4. On success it appends a receipt, enables activation at the next generation
   and closes the Role's open pause executions.

Resume makes no provider call and restarts no HeyReach campaign. A closed pause
execution may never have been confirmed paused in HeyReach. One that never
possibly dispatched a Pause, such as a pause of a draft, left nothing paused
there, so its stage takes imports and Start again after Resume. Stopped enrollments
gain no work. No worker or account-recovery path can execute Resume.

## Invariants

- Delivery-effect subjects record the activation generation at registration.
  `private.linkedin_positive_effect_is_current` treats a subject as stale after a
  later pause or Resume generation, an open stage pause, or a Stop on any frozen
  recipient. Missing facts are never current.
- A readback is accepted only inside the claim that recorded the mutation.
- Runtime roles have no table grants. Worker doors are not granted to web, and
  web doors are not granted to the worker.

## Known gaps

- The provider point of no return is unmeasured, so `quiescence` is fixed to
  `unproven` by a check constraint.
- The delivery adapter does not distinguish a 404 from other definite mutation
  rejections. A rejected Pause on a `FINISHED` campaign, or on a `DRAFT` after a
  possibly sent Start, or a rejected repeat Stop becomes `operator_required`
  with `provider_rejected`.
- Readback is polling only. No HeyReach webhook route exists.
- Positive LinkedIn dispatch has no runtime composition.
  `private.linkedin_positive_effect_is_current` has no runtime grant and no
  caller.
