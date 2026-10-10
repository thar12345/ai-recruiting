<!--
Restored from the deleted docs/plans/_template.md
(git show dd58b15^:docs/plans/_template.md).

Contents: Header table, Outcome, Current evidence, Scope, Sources and
decisions, Architecture and contract impact, Delivery graph, Concurrency and
conflict map, Slice details, Rollout and recovery, Validation evidence, Open
decisions, Progress log, Completion and archive.

Replace every placeholder, delete optional sections that add no signal, and
keep the plan current while it is Active. Delete this comment from the copy.

Before planning, run:
  git status --short --branch
  git rev-parse HEAD
  date +%F

Record the full SHA and date below. Verify a copied plan against its own base.
-->

# {Outcome-oriented initiative name} implementation plan

| Field                    | Value                                      |
| ------------------------ | ------------------------------------------ |
| Status                   | `Draft`                                    |
| Owner                    | `<person or team>`                         |
| Tracking                 | `<issue/Linear link or N/A>`               |
| Target                   | `<release, milestone, or N/A>`             |
| Target branch            | `<main or another integration branch>`     |
| Verified repository base | `<full 40-character commit SHA>`           |
| Last verified            | `<YYYY-MM-DD>`                             |
| Review cadence           | `<event or interval that triggers review>` |

## Outcome

<!-- Describe the user or operational result and why it matters now. -->

{Describe the outcome.}

### Success measures

- {Observable measure or acceptance condition}

## Current evidence

<!-- Separate what exists now from the desired state. Prefer reproducible,
sanitized evidence over assumptions. -->

| Claim              | Evidence or reproduction         | Source/path      | Verified at  |
| ------------------ | -------------------------------- | ---------------- | ------------ |
| {Current behavior} | `<command, test, or linked run>` | `<path or link>` | `<SHA/date>` |

### Known gaps and assumptions

- {Gap or assumption, its impact, and how it will be resolved}

## Scope

### In scope

- {Behavior, system, or contract}

### Non-goals

- {Explicitly excluded adjacent work}

### Constraints

- {Security, data, compatibility, cost, timing, or authority constraint}

## Sources and decisions

| Question                           | Authority                                | Consequence for this plan |
| ---------------------------------- | ---------------------------------------- | ------------------------- |
| {Product or architecture question} | `<PRD section, ADR, contract, or issue>` | {Constraint}              |

If sources conflict, record the conflict under **Open decisions**. A plan does
not silently override the PRD or an accepted ADR.

## Architecture and contract impact

<!-- Add a small current/target diagram only when it makes a cross-system flow
materially easier to review. -->

| Surface                  | Current behavior | Intended change | Compatibility or failure concern |
| ------------------------ | ---------------- | --------------- | -------------------------------- |
| Product/domain           | {Current}        | {Change or N/A} | {Concern}                        |
| Data/migrations          | {Current}        | {Change or N/A} | {Concern}                        |
| API/events/serialization | {Current}        | {Change or N/A} | {Concern}                        |
| UI/copy/accessibility    | {Current}        | {Change or N/A} | {Concern}                        |
| Providers/workflows      | {Current}        | {Change or N/A} | {Concern}                        |
| Config/security/privacy  | {Current}        | {Change or N/A} | {Concern}                        |
| Operations/observability | {Current}        | {Change or N/A} | {Concern}                        |

### Invariants

- {Rule that must remain true across every slice}

### Failure and degraded behavior

- {Failure mode, user/system behavior, retry or recovery boundary}

## Delivery graph

<!-- Give every pull request a stable plan ID. Show its actual base. Keep each
slice independently coherent and green. Parallel branches must have genuinely
disjoint contracts or an explicit integration owner. -->

```text
P1
├──► P2 ──┐
└──► P3 ──┴──► P4
```

| ID  | Outcome              | Branch          | Base branch/PR         | Base SHA     | Depends on | Owner   | Status  | PR            |
| --- | -------------------- | --------------- | ---------------------- | ------------ | ---------- | ------- | ------- | ------------- |
| P1  | {Reviewable outcome} | `<type/branch>` | `<exact branch or PR>` | `<full SHA>` | `N/A`      | {Owner} | Planned | {Link or N/A} |

### Stack rules

- A stacked pull request targets its immediate predecessor, not `main`.
- The plan-level **Verified repository base** dates current-state claims; it is
  not automatically every slice's branch point. Record each slice's exact base
  branch/PR and full base SHA in the delivery table.
- The first slice normally begins from the verified repository base. Every slice
  begins from the one branch/PR and SHA recorded as its Git base; list other
  prerequisites under **Depends on** and name the owner who integrates a fan-in.
  Rebase and re-verify before work when either base changes materially.
- Each slice includes the tests and documentation needed for its own behavior.
- A verification-only slice is valid when its evidence and acceptance criteria
  prove no implementation change is required.
- Do not split one invariant across schema, service, and UI pull requests if an
  intermediate state would be unsafe or impossible to review.

## Concurrency and conflict map

<!-- Include paths and non-file resources. Fixed ports, Docker containers,
database resets, migrations, lockfiles, generated catalogues, CI workflows, and
hosted environments commonly require serialization. -->

| Path or resource                               | Writers/users | Conflict or side effect | Coordination rule                         | Owner   |
| ---------------------------------------------- | ------------- | ----------------------- | ----------------------------------------- | ------- |
| `<path, port, database, service, or workflow>` | `P1, P2`      | {Risk}                  | {Serialize, reserve, rebase, or hand off} | {Owner} |

### Handoff contract

- {What an agent must report before another slice can start}
- {Who resolves shared-file and integration conflicts}
- {How local processes and disposable state are cleaned up}

## Slice details

<!-- Duplicate this section once per plan ID. Do not list files merely to make
the plan look complete; name a path when it defines ownership or a contract. -->

### {Plan ID}: {Outcome-oriented title}

**Outcome:** {Observable result}

**Base branch/PR:** `<branch or PR>`

**Base SHA:** `<full 40-character commit SHA>`

**Depends on:** {`N/A` or comma-separated predecessor IDs}

**Owned paths and resources:**

- `<path or resource>`: {Why this slice owns it}

**Behavior and boundaries:**

- {Required behavior, invariant, and failure behavior}

**Acceptance criteria:**

- [ ] {Observable condition}
- [ ] {Failure or compatibility condition}

**Validation:**

- `<narrow command>`: {What it proves}
- `<repository gate>`: {Why it applies}

**Documentation and observability:**

- {Canonical document/status/runbook/log/metric change or N/A}

**Risk, rollout, and rollback:**

- Risk: {Risk or N/A}
- Rollout: {Sequence, flag, compatibility window, or N/A}
- Rollback: {Safe recovery action and data consequence}

**Handoff:** {Evidence and state the next owner needs}

## Rollout and recovery

| Phase   | Entry condition      | Action   | Evidence | Abort/rollback condition |
| ------- | -------------------- | -------- | -------- | ------------------------ |
| {Phase} | {Verified condition} | {Action} | {Signal} | {Threshold and response} |

Document mixed-version compatibility, migration ordering, feature gates, data
backfill/reconciliation, and degraded behavior when any applies. Never describe
a destructive rollback as safe unless its data consequences are explicit.

## Validation evidence

<!-- Record results as work lands. Planned commands are not passing evidence. -->

| Scope      | Command or evidence                   | Result  | SHA/date     | Owner   |
| ---------- | ------------------------------------- | ------- | ------------ | ------- |
| Narrow     | `<command>`                           | Planned | `<SHA/date>` | {Owner} |
| Repository | `<applicable repository gate or N/A>` | Planned | `<SHA/date>` | {Owner} |
| Remote CI  | `<workflow/run link>`                 | Planned | `<SHA/date>` | {Owner} |

## Open decisions

| Decision   | Options/tradeoff          | Owner   | Needed by    | Status/evidence |
| ---------- | ------------------------- | ------- | ------------ | --------------- |
| {Question} | {Options and consequence} | {Owner} | `P# or date` | Open            |

## Progress log

| Date           | SHA     | Change or evidence | Next step     |
| -------------- | ------- | ------------------ | ------------- |
| `<YYYY-MM-DD>` | `<SHA>` | {Material update}  | {Next action} |

## Completion and archive

- [ ] Outcome and acceptance criteria are evidenced.
- [ ] Every stack branch targets the recorded base and applicable CI is green.
- [ ] Shared resources are released and temporary flags/data are resolved.
- [ ] Lasting product or architecture decisions moved to their canonical docs.
- [ ] Operational ownership, alerts, rollback, and follow-ups are recorded.
- [ ] Plan status is `Done` or `Superseded` and its successor is linked.
