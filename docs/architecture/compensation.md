# Candidate compensation

Compensation estimates describe annual pay for a candidate's current job. They
are stored against the saved profile and compared with the budget of the search
that found the person. Normal chat and autonomous sourcing use the same estimate.
The comparison groups candidates for review and leaves their fit verdict and
approval decisions intact.

## Flow

1. A normal sourcing result becomes an eligible Match or Near miss, or an
   autonomous result becomes reviewable. A database trigger creates one estimate
   for the profile snapshot and active prompt, then writes an identifiers-only
   outbox event in the same transaction.
2. `estimate-candidate-compensation-v1` waits durably for the originating search
   or cycle to finish before reserving spend. Discovery keeps its original budget
   ordering. Each
   admission attempt claims the estimate, runs inference if admitted and settles
   inside one sensitive step. Its implementation is
   `apps/workflows/src/inngest/estimate-candidate-compensation.ts`.
3. The claim reserves spend against the originating search or cycle, checks the
   source profile and returns the pinned prompt, schema, model and effort. The
   adapter makes one paid attempt outside the transaction.
4. The application validates the result, verifies the selected current job and
   bounds confidence from the available professional context. The use case is
   `packages/application/src/compensation-estimation.ts`.
5. Review loaders read the saved estimate through active-Member and Role-scoped
   doors. A pending, unavailable or failed estimate leaves the person reviewable.
   A pending card offers an explicit estimate-only refresh through the scoped
   `/api/roles/[roleId]/compensation` reader. It never starts inference or moves
   the selected person. The next queue read applies updated budget grouping.
6. A search's compensation policy decides which estimates are above budget.
   Queue filtering precedes ordering, page limits and counts. A recruiter can
   reveal the above-budget group.

## Components

| Layer                           | File                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------------ |
| Domain intervals and comparison | `packages/domain/src/compensation.ts`                                                |
| Output boundary                 | `packages/contracts/src/compensation.ts`                                             |
| Model envelope and JSON schema  | `packages/contracts/src/compensation-model.ts`                                       |
| Search policy boundary          | `packages/contracts/src/sourcing-compensation.ts`                                    |
| Professional input projection   | `packages/application/src/compensation-profile.ts`                                   |
| Estimation use case and ports   | `packages/application/src/compensation-estimation.ts`                                |
| Policy parsing                  | `packages/application/src/sourcing-compensation-policy.ts`                           |
| Database adapter                | `packages/database/src/compensation-repository.ts`                                   |
| Provider adapter                | `packages/integrations/src/compensation/openai-compensation.ts`                      |
| Shared review presentation      | `apps/web/src/features/roles/components/candidate-review/candidate-compensation.tsx` |

## Model input and answer

The model reads bounded current and past employment, job dates, profile and job
locations, the provider observation time, and available scrubbed About and
Experience text. School dates, contact details, direct personal identifiers and
the hiring Role's budget have no field in the input projection. A former
employer named in a headline supplies no current-job evidence.

The prompt receives an as-of day pinned to the estimate. Its profile is quoted
as untrusted data. The adapter uses strict structured output, no tools and no
web search. One request has a bounded output and deadline with SDK retries off.
Model usage is retained when a received response is invalid or the model
abstains, so the paid attempt can still be reconciled.

An answer identifies the current employer and title, currency and separate
intervals for base salary, target recurring annual bonus, annualized equity and
total pay. An unavailable component has a controlled reason and no amount or
confidence. An explicit zero is a known interval. A total requires every
component and equals their interval endpoints combined.

Each available component has a confidence score and a controlled explanation.
The score expresses the strength of the available evidence.
Profile-only inference is capped at four. Missing location, unclear scope,
incomplete history and component assumptions can reduce that score. The total
cannot exceed the weakest component's confidence. The application retains an
estimate only when its employer and title match a supplied current job. When a
profile lists several ongoing jobs, the model prices the primary paid one, and
every component's confidence is capped at three, so that choice alone can never
place the person in the above-budget group. The number describes inferred
current pay; compensation expectations need a separate confirmation.

## Data and lifecycle

| State or field                                        | Meaning                                                                                                        |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `app.candidate_compensation_estimates`                | One row per profile snapshot and prompt version, with the originating Role and search or cycle.                |
| `app.role_compensation_clarifications`                | Immutable first confirmed default for an approved Role Brain version, with Member and source-brief provenance. |
| `queued`                                              | Durable intent exists and no paid attempt has been admitted.                                                   |
| `processing`                                          | A claim token, lease, AI run and spend reservation fence the admitted attempt.                                 |
| `completed`                                           | A validated estimate is available.                                                                             |
| `unavailable`                                         | The source, prompt, authority, budget or provider could not produce a usable estimate.                         |
| `redacted`                                            | Source redaction erased the derived estimate.                                                                  |
| `sourcing_runs.compensation_policy_json`              | The compensation policy confirmed for this search.                                                             |
| `autonomous_sourcing_cycles.compensation_policy_json` | The policy derived from the cycle's pinned Role Brain.                                                         |

A repeated profile and prompt reuse the existing estimate. The first originating
run or cycle owns its charge. The claim reserves against that source's existing
caps and settlement substitutes measured cost when available. A path that
dispatches no provider call settles known zero usage. A claim whose
paid outcome is uncertain becomes unavailable and keeps its reserved cost. It
never starts another paid attempt implicitly.

Stopping a normal search makes its queued estimates unavailable before any new
reservation or model call. An already admitted attempt retains its accounting.
Switching off autonomous discovery preserves its existing contract: evaluation
of people already found may continue within the cycle's budget.

The worker executes at most two estimates across Roles and one estimate per Role.
A busy admission returns its retry time. The worker sleeps durably until that
time and attempts admission in a new step, without consuming the SDK crash retry
budget. The failure handler also waits out a live claim before terminalizing it.

The source profile is locked before the estimate during claim and settlement.
A source-redaction trigger erases every derived estimate and invalidates an
in-flight claim. It closes an open AI run and records its uncertain paid cost.
The AI run retains usage and provenance without a duplicate of
the profile or the compensation answer. The estimate table has RLS and backup
read access. Runtime logins reach it through protected functions.

## Budgets and review groups

A budget declares annual base or total pay, currency and at least one bound.
Normal chat derives its default from explicit salary-band text in the approved
Role Brain. Ambiguous units, pay type or currency produce an unresolved policy.
Salary text may restate an endpoint ("cannot exceed CAD 195,000"); only its
distinct amounts count, and more than two leaves it unresolved. The TypeScript
and SQL readers assert one shared set of text vectors.
A Member can clarify those details in the sourcing brief. The clarification
keeps the brief answer's numeric bounds; its note supplies only the currency,
pay basis and annual period, so amounts restated there are never re-read.
Pay for one search is an override on the proposal and never edits the brief or
the role default. Confirming the search
stores that clarification as the default for that approved Role Brain version.
The request checks the pinned brief, its Member source and the same derived
budget before writing the immutable clarification. A conflicting confirmation
from an older brief is refused. A different approved Role Brain version resolves
its budget independently. Explicit salary text takes precedence over a saved
clarification.

An explicit Member request can replace the default on a proposed search. Its
quoted words must occur in that Member's turn. The proposal shows the policy
before confirmation, and the run request pins it atomically. An empty override
switches filtering off for that search. Search overrides never write the role
clarification table. Find more inherits the parent's pinned policy. A fresh
proposal reads explicit Role Brain pay or its saved clarification. The policy
read accepts a null run identifier to return that approved role default, and a
run identifier to return the policy already pinned to the search.

Only a comparable estimate with confidence at least four and a lower endpoint
strictly above an applicable maximum belongs to the above-budget group. Base
compares with base, total with total, in matching currencies. A range touching
the maximum stays visible. Below-band pay, overlapping ranges and unknown or
low-confidence estimates stay visible. There is no exchange-rate conversion.
An explicit policy can constrain both pay types; a supported breach of either
maximum is enough to join the above-budget group.

Normal chat exposes that group as an Above budget tab. The autonomous review
read adds an above-budget count and an include flag. Its page can include those
people alongside the ordinary queue. Both reads retain suppression, exclusion,
redaction and pipeline checks. Decided history remains readable. See
[sourcing-runs.md](sourcing-runs.md) and
[autonomous-sourcing-review.md](autonomous-sourcing-review.md).

## Background functions and authority

| Function or door                                   | Caller                                                 | Purpose                                                                        |
| -------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `estimate-candidate-compensation-v1`               | `provena/candidate-compensation.estimate.requested.v1` | Claim, infer and settle one estimate with bounded concurrency.                 |
| `private.claim_candidate_compensation`             | Worker                                                 | Admit the paid attempt or return its live lease.                               |
| `private.settle_candidate_compensation`            | Worker                                                 | Validate the claim and record the answer, usage and charge.                    |
| `private.dead_letter_candidate_compensation`       | Worker                                                 | Wait out a live claim, then terminalize abandoned work.                        |
| `private.load_candidate_compensations`             | Web                                                    | Read compensation for existing results of the requested Role.                  |
| `private.request_sourcing_run_with_compensation`   | Web                                                    | Request the authorized search and pin the confirmed policy.                    |
| `private.load_sourcing_compensation_policy`        | Web                                                    | Read a pinned search policy or the approved role default when no run is named. |
| `private.load_autonomous_sourcing_review_queue_v5` | Web                                                    | Apply the cycle policy before the card limit and expose the reveal count.      |

The active prompt and `OPENAI_API_KEY` select the provider path. A missing key
uses the unavailable adapter. A suppressed or redacted profile is omitted from
compensation reads, including when a recruiter reveals above-budget people.
