# Slack integration progress

## 2026-09-23 — Codex takeover

- Read HANDOFF and its three references, applicable repository instructions,
  README Slack boundary, integration/database contracts and ADR 0004.
- Completed five read-only codebase passes before implementation planning.
- Verified #566 head `6c84efa3e3158453ee342cb4da02dac516d56ef0` contains fixture
  fix `f0d7922f`. [Database foundation passed](https://github.com/provena-eng/provena-os/actions/runs/35824724835).
  [Verify failed](https://github.com/provena-eng/provena-os/actions/runs/35824724864)
  at the environment-access check, before browser execution, on three computed
  mockup imports. Reproduced those exact three diagnostics locally with Node
  24.19.0 using `node --import tsx packages/config/scripts/verify-environment-access.ts`.
- Repair worktree: `/private/tmp/provena-slack-ci`; branch
  `fix/slack-06-mockup-imports`, base `6c84efa3`. Replaced the computed imports
  with static relative imports. Independent migration-lane review found no actionable
  issues. Full `pnpm check` passed under Node 24.19.0. All 40 generated
  mockup files match after normalizing the canvas creation timestamp.
- #563 has successful Verify and Database foundation checks at `300a0ff1`.
  The owner gave standing merge approval for the train and subsequent reviewed
  Slack PRs after CI passes, including migrations, outbox and registration,
  and confirmed they will relay X8 to Shivam before #564 merges.
- Read-only port/container inventory confirms Slack's private database on 55832. Shared QA uses 3000/3001, 8288/8289 and 54321/54322; none was changed.
- HG-1 has not run. No sandbox mutation, hosted activation or email occurred.
  Company-card polling and delivery recovery/read gaps are recorded in HANDOFF.
  Sandbox invitation emails to the owner-controlled Thar Test address are
  explicitly authorized; candidate email and hosted activation remain disabled.
- Parallel lanes: `/private/tmp/provena-slack-refresh` (`fix/slack-channel-refresh`)
  repairs polling; `/private/tmp/provena-slack07-schema` (`feat/slack-07-schema`)
  adds pinned delivery recovery and reads; `/private/tmp/provena-slack07-workers`
  (`feat/slack-07-workers`) adds delivery workers. Each starts at `6c84efa3`.

## 2026-09-23 — merge train and isolated rig preparation

- CI repair committed as `500bd9c7` and pushed to #566. New Verify
  [35828060670](https://github.com/provena-eng/provena-os/actions/runs/35828060670)
  and Database [35828060700](https://github.com/provena-eng/provena-os/actions/runs/35828060700)
  are running; their earlier success/failure does not stand in for this head.
- #557's merge was refused because its branch lagged main. Forward-merged
  `origin/main` (`ea875311`) without conflicts; independent migration-lane review
  confirmed the eight original Slack paths and both auto-merged files. Pushed
  `4006847a`; current Verify [35828246234](https://github.com/provena-eng/provena-os/actions/runs/35828246234)
  and Database [35828246275](https://github.com/provena-eng/provena-os/actions/runs/35828246275)
  are running. No protection bypass and no merge yet.
- Polling repair `ecc82c37` (lead cherry-pick `1ac5c209`) passed focused 74 tests,
  independent worker review and full `pnpm check`. It pauses while a dialog or
  Slack mutation is active or the page is hidden, and keeps gate-off idle.
- Private-port support `c50fc9dc` (lead `b5ddf79d`) passed 414 configuration tests,
  typecheck, lint and independent web-lane review. Only named loopback ports are
  added; hosted, role, password and SSL rules remain intact. The first combined
  `pnpm check` reached web tests and timed out in the unchanged 501-row Publish
  dialog case while private dev servers compiled. Its isolated rerun passed all
  21 tests in 6.78 seconds. Private dev servers are paused for a fresh full check;
  no timeout or assertion was changed. The fresh combined `pnpm check` then
  passed in full, including both builds.
- HG rig worktree `/private/tmp/provena-slack-hg-rig`, branch
  `chore/slack-hg-rig`, head `06b2df22`: private Supabase project
  `provena-slack-hg` configured outside the checkout at
  `/private/tmp/provena-slack-hg-stack`, ports 55920–55924. Web 3100, workflows
  3103, private Inngest 8388/8389. The rehearsal rig remains separately on 55832.
  Synthetic operator and Company seeded only on 55922. Use localhost for the
  private browser to isolate its auth cookies from shared QA on 127.0.0.1.
- Temporary control helper `/private/tmp/provena-slack-hg-control.mjs` loads Slack
  secrets directly from the original gitignored spike file into child processes;
  it does not print or copy those secrets. The private login page is on
  `http://localhost:55925`. The rig uses `APP_ENV=test`, the required debug log
  level and `next dev --webpack`: the initial Turbopack/local-logger attempt hit
  module-resolution errors. This setup is preparation, not HG-1 acceptance.
- Linear PRO-277 records the repair; PRO-279 is In Progress; PRO-278 records rig
  preparation. No human-gate checklist is marked complete. Chrome confirms the
  Warp Spike sandbox is signed in as Thar Test.

Next: finish combined checks and push the polling/private-port prerequisites,
merge #557 when current CI passes, then update and merge each successor in order.
Run HG-1 after #566 merges, record each checklist result and restore step 1.
Continue the three disjoint SLK-07 lanes meanwhile. Their integration worktree is
`/private/tmp/provena-slack07-delivery` (`feat/slack-07-delivery`); the web lane is
`/private/tmp/provena-slack07-web` (`feat/slack-07-web-delivery`, base `500bd9c7`).
