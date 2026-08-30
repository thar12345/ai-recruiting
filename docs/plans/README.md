# Implementation plans

Implementation plans are temporary, versioned coordination artifacts for work
that is too broad or risky to hold safely in one issue or pull request. They
turn an agreed outcome into a reviewable delivery graph without replacing the
product requirements, accepted ADRs, architecture contracts, or code.

Use a plan when work has one or more of these properties:

- it crosses deployables, packages, data, providers, or operating procedures;
- it needs multiple dependent pull requests or concurrent contributors;
- it changes a migration, external contract, rollout, or rollback boundary;
- it contends for shared files, fixed ports, Docker state, or local databases;
- it has unresolved decisions whose owners and deadlines affect delivery.

Do not create a plan for a bounded change that fits in one independently
reviewable pull request. Use the
[agent-ready task form](../../.github/ISSUE_TEMPLATE/agent-task.yml) for that
work.

## Start a plan

1. Copy [`_template.md`](./_template.md) to a descriptive kebab-case name in
   this directory.
2. Replace every placeholder and delete optional sections that add no signal.
3. Record the full commit SHA and ISO date against which current-state claims
   were verified. Re-verify them after a material rebase or repository change.
4. Link the plan from its tracking issue and from every pull request in its
   stack.
5. Keep the dependency graph, ownership, shared-resource map, decisions, and
   validation evidence current while work is active.

The plan should describe observable behavior and coordination boundaries, not
speculative implementation detail. Exact interfaces belong in reviewed code or
an authoritative contract. Split work into coherent outcomes that can be green
and reviewed independently; do not create layer-only pull requests merely to
avoid merge conflicts. A slice may be verification-only when evidence shows the
required behavior already exists.

## Lifecycle

Use one of these statuses: `Draft`, `Active`, `Blocked`, `Done`, or
`Superseded`.

- `Draft`: assumptions and delivery boundaries are still under review.
- `Active`: owners, bases, acceptance criteria, and required decisions are
  actionable.
- `Blocked`: the named blocker prevents useful in-scope progress.
- `Done`: every acceptance criterion is evidenced and follow-ups are tracked.
- `Superseded`: a linked plan or permanent contract now owns the work.

When delivery finishes, move lasting decisions into the PRD, a new ADR, or the
relevant architecture/runbook. Mark the plan `Done` or `Superseded`; do not let
it become a competing source of truth. Delete abandoned drafts that have no
historical value.

## Safety and evidence

- Never paste credentials, personal data, unsanitized production output, or
  private provider payloads into a plan.
- Distinguish observed current behavior from desired behavior.
- Link to exact repository paths, contracts, issues, pull requests, and
  sanitized run evidence where possible.
- Record commands only when they exist in the verified repository revision.
- Treat cost estimates, vendor behavior, and hosted state as dated evidence,
  not timeless facts.
