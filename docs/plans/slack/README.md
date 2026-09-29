# Slack client approval

**Status:** Active; implementation is stacked in review, with hosted activation
disabled. Local and CI tests do not authorize a real client connection.

This plan coordinates the default-off Slack Connect client-approval slice. The
[handoff](HANDOFF.md) owns the current PR/worktree graph, open decisions, human
gates, and next actions; [progress](handoff/PROGRESS.md) records dated validation
and sandbox observations. Read those before changing a lane. The accepted
[topology decision](../../adr/0004-slack-connect-topology.md) and
[integration contract](../../INNGEST_AND_INTEGRATION_CONTRACTS.md) govern the
lasting provider boundary; this plan does not replace them.

| Record                                                     | Purpose                                            |
| ---------------------------------------------------------- | -------------------------------------------------- |
| [Spike](spike.md)                                          | Two-workspace topology findings and constraints    |
| [Phase 0 contract sheet](handoff/phase0-contract-sheet.md) | Shared contracts and lane ownership                |
| [Phase 1 database sheet](handoff/phase1-db-sheet.md)       | Channel and delivery state                         |
| [Phase 1 acceptance](handoff/phase1-acceptance.md)         | Provider-free browser/worker and sandbox evidence  |
| [Phase 2 database sheet](handoff/phase2-db-sheet.md)       | Decisions, threads, tasks, and correction contract |
| [Phase 3 acceptance](handoff/phase3-acceptance.md)         | Intro, archive, and final gate evidence            |

The dependency order is channel/schema foundation, recoverable card delivery,
client decisions and thread/task handling, then the confirmed introduction.
Each PR has its own worktree and required local and exact-head CI checks. The
human gates follow the corresponding phase; a sandbox gate records what was
observed, including a failed or unverified checklist item, without turning on
hosted behavior. The HG-4 staging message to the owner's own address and the
first real client connection remain separate owner decisions.
