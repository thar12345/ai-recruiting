# Sending integration record for Triage

| Field                   | Value                                                  |
| ----------------------- | ------------------------------------------------------ |
| Status                  | Source integration verified; merge state in linked PRs |
| Owner                   | Sending QA integration                                 |
| Tracking                | PRs #473, #477 and #480                                |
| Target branch           | `main`                                                 |
| Initial repository base | `6227f6263db220646cdd9c8c1b351ac73e24dc00`             |
| Last verified           | 2026-09-16                                             |
| Review cadence          | Every source/base change and before each merge         |

## Outcome

Merge the Sending fixes in dependency order so Triage can start from a verified
main branch. The user explicitly approved this integration and merge sequence.
Deployment, operator database upgrades, provider configuration and general
sending activation are outside this operation.

### Success measures

- Preserve the Sourcing/Company changes already on main and all Sending fixes.
- Keep migration identities unique, checks strict and runtime floors accurate.
- Review the combined changes and pass local repository checks plus both GitHub
  workflows at each changed integration base before merging.
- Merge #473, then #477, then #480; retain the live experiment's frozen source
  and operator runtime throughout.

## Source checkpoints before integration

| Layer | Verified source before integration         | State                                                                                  |
| ----- | ------------------------------------------ | -------------------------------------------------------------------------------------- |
| Main  | `6227f6263db220646cdd9c8c1b351ac73e24dc00` | Company identity, Sourcing diagnostics/pagination and a webhook fixture-clock repair   |
| #473  | `cc0151571fdb6e51f92342d99ae4d1e944f5e37c` | Both earlier workflows passed; conflicts with newer main                               |
| #477  | `b2784d60ec5f4024c537c6e968ad991373f5f1ef` | Both earlier workflows passed against #473                                             |
| #480  | `79864ebf0898822421098407b3bebfdd997788ef` | Both earlier workflows passed against #477: 226 browser cases and 5,987 SQL assertions |

These are dated source checkpoints. They do not validate a later integration
commit; exact fresh CI links belong in each updated PR description.

## Migration identity decision

Main and the unmerged Sending branch independently used `20260915070000`:

- Main: `company_identity_primary_domain`.
- Sending: `project_current_sequence_plan_progress`.

The duplicate fails both checked migration inventory and the application ledger
primary key. Preserve main's file unchanged. In integration source only, give
the unmerged Sending migration revision `20260915070001`, changing its filename
and single ledger revision literal, with no DDL/function-body change. This keeps
its ordering before Sending revisions `20260915080000` and `20260915090000`.

[Migration policy](../SUPABASE_IMPLEMENTATION.md) makes a migration immutable
after staging. Before integration, the original Sending file had not appeared in main. It was absent from the
successful staging release sources `e37f3063bfc295424b0064fb9940854758ac416e`,
`df7561e1acb37fc4549e746b0044e698f77855f1` and
`9f6df885a80fdea3b22c7cb40af10a115dae7bef`; the most recent staging run checked was
[34933243129](https://github.com/provena-eng/provena-os/actions/runs/34933243129).
No production release workflow runs were present. The QA record documents only
isolated/local application of the Sending revision, with no hosted deployment.

The #473 integration has 185 distinct migrations, head `20260916082924`, web
minimum `20260915070000`, worker minimum `20260915070001` and existing global
runtime floor `20260908022000`. #480 later adds the shared history-budget
migration and raises its worker/runtime requirements as documented there.
Existing explicit hosted upgrade records remain exact; this integration grants
no new deployment exception or target approval.

### Existing operator history remains separate

The frozen local operator applied Sending under the old `20260915070000`
identity. It has not applied Company's migration under that number. Its data,
ledger, credentials and running applications remain unchanged.

An ordinary migration push from merged source is not a valid upgrade of that
divergent local history. Do not mark Company identity applied merely because
the old Sending ledger contains the same number; do not replay the already
applied Sending text patch. A future operator upgrade requires a separately
reviewed backup-first reconciliation, rehearsed on an isolated restore with
exact old/new name and statement checks and full data/permission preservation.
No migration ledger repair is performed by this merge task.

## Delivery graph and shared resources

`main + #473 -> #477 -> #480 -> Triage implementation base`

Use isolated integration checkouts. Resolve the duplicated webhook-clock fixes
to one run-relative clock while preserving every event/retry offset. Preserve
main's Sending browser prebuild command, start-only Playwright configuration and
matching boundary tests together. Provider credentials and execution gates stay
blank in provider-free tests.

The operator and live-test worktrees, local database and scheduled one-email
continuation stay pinned. Do not reset shared local infrastructure for checks;
use the GitHub Database workflow for the full destructive foundation lane.

## Validation and completion

Run focused migration, provisioning, schema-compatibility and workflow-contract
checks; run `pnpm check`; inspect the full diff against the actual main base.
Fresh database installation, strict ledgers, drift, restore, concurrency,
workflow and authenticated browser acceptance must pass in CI. Prior successful
logs remain historical evidence, including their retained stream-closure warnings.

The GitHub merge records for [#473](https://github.com/provena-eng/provena-os/pull/473),
[#477](https://github.com/provena-eng/provena-os/pull/477) and
[#480](https://github.com/provena-eng/provena-os/pull/480) are authoritative for
final merge commits and checks. Verify all three records and current main checks
before starting Triage from main. Merging does not close remaining live Sending
acceptance or provider release requirements in the [QA handoff](sending-qa-handoff.md).

### First integration checkpoint

The resolved #473 candidate passed `pnpm check`: 1,539 script tests and 9,709
package tests (11,248 total), both provider-free production builds, deterministic
Prisma generation, formatting, lint, architecture and type checks. Independent
review passed the migration identity repair, inventory, runtime floors, exact
hosted transition records and preservation of main application changes.
[Application CI](https://github.com/provena-eng/provena-os/actions/runs/35140079712)
passed 224 browser cases; [Database CI](https://github.com/provena-eng/provena-os/actions/runs/35140079714)
passed 146 SQL suites / 6,053 assertions plus recovery, concurrency and workflow
acceptance. #473 merged as `8fed4baea082c359c4f36c8bba03f085535c8221` on
September 16 at 20:29:27 UTC.

### Readiness merge checkpoint

The source-identical #477 ancestry refresh at
`905b609630f555a5d66cbcb31a141765b9cf9de4` passed
[Application CI](https://github.com/provena-eng/provena-os/actions/runs/35146983588)
with 224 browser cases and
[Database CI](https://github.com/provena-eng/provena-os/actions/runs/35146983599)
with 146 SQL suites / 6,053 assertions plus recovery, concurrency and workflow
acceptance. #477 merged as `ff740fce5df7412e20e582e848cb36603713f458` on
September 16 at 21:42:30 UTC. Application logs retain 47 previously observed
stream-closure errors (digest `1276354487`), without failed or flaky tests;
the logs do not provide request-level attribution.

### Final source integration checkpoint

The #477 integration at `995472b43bf42ca7f55ab09f1402bcff342d8bac`
preserves its exact five-file delta and passed 11,251 local tests and both builds.
Its parent #473 integration is `0ccf55b889dca31b334ddcb2ad86757fff1279d9`.
The resolved #480 candidate passed `pnpm check`: 1,539 script tests and 9,823
package tests (11,362 total), both builds and all repository checks. All 63
focused migration/provisioning/workflow tests passed. Independent review found
no integration blocker in the combined database, application, test or handoff
changes.

The final source contains 186 unique migrations, with head, worker minimum and
global runtime floor `20260916140000`; web minimum remains `20260915070000`.
The newer floor deliberately refuses old hosted transition exceptions. The
webhook fixture retains main's single run-relative clock with every original
scenario, event offset and assertion preserved. The combined
`a784120159f3c3f94cfc249621f7ee9d2cdc8554` head passed
[Application CI](https://github.com/provena-eng/provena-os/actions/runs/35141279800)
with 226 browser cases and
[Database CI](https://github.com/provena-eng/provena-os/actions/runs/35141279809)
with 147 SQL suites / 6,078 assertions, plus recovery, concurrency and workflow
acceptance. These are dated source checkpoints; subsequent parent refreshes
require checks for their own heads under main's strict up-to-date rule. The
`905b6096` refresh of #477 has the same Git tree as `995472b4`.
