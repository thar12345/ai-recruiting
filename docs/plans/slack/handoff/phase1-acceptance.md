# Phase-1 acceptance evidence

## Checked test path

`apps/web/e2e/slack-phase1-journey.spec.ts` drives Connect, Submit, Withdraw and
Retry through the real Server Actions. Its test-only child runner uses the real
generic dispatcher, protected repositories and worker factories with an injected
Slack fake. It checks gate-off holding, duplicate-safe delivery, persisted card
permalink and transcript, one withdrawal notice, exhausted attempts with an open
failure task, and recovery of the same Submission after explicit Retry.
Unrelated outbox intent is locked out of the runner's dispatch batch and never
fake-acknowledged. No production fake-provider switch is introduced.

The browser journey is GitHub-CI-only because the inherited authentication
fixtures use the CI-owned stack's fixed port. Its child runner refuses shared
local 54322 and permits only the named isolated local test database or an
explicitly verified GitHub CI process. Local screenshot preparation uses a
separate guarded rig; it is not execution evidence for this complete journey.

`packages/contracts/test/fixtures/slack-phase1/` records synthetic signed request
vectors with explicit provenance. The original spike retained observations and
IDs, not raw signed bodies. These are sanitized reconstructions signed with a
public test secret, not captured original payloads or signatures. Focused route
and inbox tests check exact-byte verification, duplicate processing and the
phase-1 button refusal. See that folder's README for evidence limits.

## Validation record

- Signed-fixture source `c8057ddb`: eight route and two processor tests passed;
  independent review recomputed all signatures.
- Journey source `d8df9ac3`: nine focused tests, web/workflows typechecks, lint,
  environment scan and Playwright discovery passed. Independent review cleared
  exact outbox isolation, SQL lineage and database destination guards.
- Combined SLK-08 `pnpm check`, Verify browser run and Database foundation:
  pending on the integrated branch. Never infer these from the scoped results.

## Sandbox checkpoints

[HG-1 / PRO-278](https://linear.app/provena-os/issue/PRO-278) and
[HG-2 / PRO-282](https://linear.app/provena-os/issue/PRO-282) remain uncompleted.
[PROGRESS](PROGRESS.md) records private UI preparation and outstanding access
permissions. No sandbox invitation or card has been sent in this takeover.
The owner-only staging email step remains reserved for HG-4. Hosted Slack
activation stays off and no real client workspace is connected.

[SLK-08 / PRO-283](https://linear.app/provena-os/issue/PRO-283) cannot be closed
as complete until required CI and the gate records exist. Independent phase-2
implementation continues under the owner's checkpoint instruction.
