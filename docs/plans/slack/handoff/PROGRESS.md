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

## 2026-09-23 — submission delivery integration

- #566 pushed at `0433621e`; current CI is Verify
  [35829272834](https://github.com/provena-eng/provena-os/actions/runs/35829272834)
  and Database [35829272832](https://github.com/provena-eng/provena-os/actions/runs/35829272832).
  #557 Database passed; Verify is running browser tests. No merge yet.
- SLK-07 source commits: schema `666e7795`, workers `c918cacb`, web
  `3a2afb0d`, browser fixtures `6b6ac653`, all independently reviewed. The lead
  `feat/slack-07-delivery` worktree at `/private/tmp/provena-slack07-delivery`
  integrates them as `cb9dcbca`, `f8353e1a`, `4383d786`, `510ace40`.
  Its sole export conflict was independently reviewed before completion.
- Migration `20260923120000` rehearsed through all 219 migrations on private
  port 55832; 143 Slack and 131 foundation assertions passed. Worker/config/
  script focused suites passed 561 assertions. Web lane passed application 32,
  focused web 31 and existing web 141 tests, typecheck and lint. Playwright
  discovers nine Slack tests, including the two new delivery cases; execution
  remains CI evidence. Combined `pnpm check` is running; its result is pending
  before the PR. The first pass stopped at one formatting defect, now corrected.
- Delivery retains original channel/content, chunk receipts and durable
  rate-limit backoff. Uncertain sends require recovery evidence; pending
  transcript work is resumed. Failure attention stays open until successful
  delivery. The versioned Members projection preserves the old read contract.
- Preliminary HG UI evidence at `/private/tmp/provena-slack-hg-evidence/`:
  `company-os1-1440.png`, `company-os1-768.png`, `company-os1-390.png` and
  `connect-prefill.png`. No horizontal overflow at the three widths; the
  screenshot confirms the approved owned-email and channel prefill. DOM/AX
  values redact that email. No invitation sent and no HG checklist completed.
- The only callback gateway is local on 55926; only POST `/api/slack/events`
  forwards, unsigned requests fail 401 and UI routes fail 404. Automatic review
  rejected the initial whole-app tunnel and later selecting an existing work
  Google login for Slack admin. Owner questions are pending for the narrower
  gateway exposure and account selection. No rejected action was retried.
- Linear PRO-279 records integration and remaining combined checks; PRO-278
  records preliminary UI evidence and the two pending permissions. No ticket
  claims a gate passed.
- SLK-08 fixture branch `feat/slack-08-fixtures` at
  `/private/tmp/provena-slack08-fixtures`, commit `c8057ddb`, contains four
  synthetic signed vectors and focused route/processor replay coverage. Eight
  route and two processor tests pass; independent review recomputed signatures.
  Provenance explicitly distinguishes reconstructed fixtures from captured raw
  spike payloads. No full check, PR or provider action yet.

Next: finish SLK-07 combined checks and open its PR on #566. Merge #557 when
current CI passes, then retarget/update and validate each successor in order.
Run HG-1 after #566 merges and required sandbox access is approved; record each
checklist result and restore step 1. Prepare SLK-08 on its own lanes meanwhile.

## 2026-09-23 — browser findings and final checks

- Combined `pnpm check` passed in full at `3e381139` (log
  `/private/tmp/provena-slack07-check5.log`), including 2,708 web tests, 702
  workflow tests and both builds. Earlier runs found stale backup count,
  readiness-head and action/browser inventories; the reviewed fixes strengthen
  the new table, schema minimum and action guard assertions.
- Manual private browser checks then found two real issues: Withdraw committed
  but native PostgreSQL bigint response parsing showed a failure, and delivered
  cards retained a stale awaiting-delivery footer. Reviewed fixes are
  `6dea71df` and `24c1cf02`. All 17 adapter and 88 focused web tests passed.
  Browser recheck confirms successful withdrawal refresh, Submit restored,
  Retry queues the same submission, and Members shows the withdrawn line.
  [Screenshots and exact limits](evidence/slk07/README.md) are committed.
- The separate UI rig is `/private/tmp/provena-slack07-visual`
  (`chore/slack-07-visual`, `1880193e`), using guarded fixture copies under
  `/private/tmp/provena-slack-hg-delivery-seed`. Auth remains on 55921 but its
  synthetic active Member is bound on 55832. No workflows run against those
  queued synthetic intents; do not point real Slack workers at 55832.
- SLK-08 now integrates signed fixtures and the independently reviewed browser
  journey in `/private/tmp/provena-slack08-acceptance`, branch
  `feat/slack-08-acceptance`, currently `23eaeaeb` before final SLK-07 updates.
  The journey rejects shared local database access, locks unrelated outbox
  rows while dispatching only its own intent, and injects the Slack fake at
  worker factories. Source journey `d8df9ac3` passed nine focused tests,
  both app typechecks, lint, environment scan and Playwright discovery.
  Actual browser/database execution remains pending CI. PRO-283 is In Progress.
- A phase-2 product question is pending: what a recorded Pass correction after
  Approve should do, including after Introduced. The handoff only specifies
  the reverse correction. Do not silently choose that behavior; other work can
  continue while the owner decides.

Next: rerun combined checks after the browser-found fixes, open SLK-07 stacked
on #566, then finish SLK-08 checks and PR. The approved merge train still waits
on current-head Verify. Both sandbox-access questions remain pending; HG-1/2
remain uncompleted.

## 2026-09-23 — phase-1 acceptance and phase-2 lanes

- SLK-08 integration `4186c460` includes the reviewed synthetic replay fixtures,
  real browser-to-worker test journey, and all SLK-07 browser fixes. Combined
  validation remains pending; [acceptance evidence](phase1-acceptance.md)
  distinguishes scoped checks, CI execution and uncompleted gates.
- Separate phase-2 branches/worktrees are `feat/slack-09-schema` /
  `/private/tmp/provena-slack09-schema`, `feat/slack-09-ports` /
  `/private/tmp/provena-slack09-ports`, and `feat/slack-09-tests` /
  `/private/tmp/provena-slack09-tests`. The schema lead owns the single
  `20260923140000` migration and its wire-contract sheet; the port lane owns
  strict adapters, and the test lane owns pgTAP/concurrency verification.
- PRO-284 is In Progress. The owner was reminded of X7 and the later Tasks-shell
  seam for Shivam. Standing shared-file approval remains in force after review
  and required CI. Corrected Pass semantics remain a pending owner decision.

- SLK-07 final `pnpm check` passed at `a43a1ff5`, including both builds and
  2,715 web / 702 workflow / 2,109 database unit tests. Opened
  [PR #568](https://github.com/provena-eng/provena-os/pull/568) on #566 and moved
  PRO-279 to In Review with its link and complete local validation record.
  Exact-head CI remains pending. Final local log:
  `/private/tmp/provena-slack07-check7.log`.

## 2026-09-23 — acceptance PR, CI repairs and main reconciliation

- SLK-08 full `pnpm check` passed at `ddae1e50`; PR #569 is stacked on #568
  and PRO-283 is In Review with its link and completion evidence. Its remote
  Verify stopped at a synthetic-fixture token scan finding; a narrowly scoped,
  independently reviewed historical fingerprint exception is `2c32f453`.
- Both #568 and #569 Database foundation reached drift verification and found
  a Prisma projection mismatch. An isolated repair adds the two missing
  `onDelete: NoAction` annotations and matches catalog field/relation ordering.
  Required exact-head CI remains outstanding; no green claim for these PRs.
- #557’s `4006847a` passed both required jobs, but main advanced through #567.
  A reviewed clean merge of `11226e62` produced `eb240aaf`; fresh checks are
  running. Auto-merge is disabled in this repository, so completion requires
  an explicit exact-head merge once both checks pass. No train PR merged yet.
- Main’s Sourcing activation raises the database runtime floor to
  `20260923041845`. The isolated `fix/slack-main-compatibility` lane prepares
  the combined 224-migration inventory, preserves Slack’s head and runtime
  minimums `20260923120000`, and retains main’s higher database floor.
  Compatibility/release tests pass 35/35 and database client/window tests
  pass 49/49. Independent review passed; reconciliation commit `a1b0be70` is retained
  separately until its prerequisite stack reaches main.
- Phase 2 has three active disjoint lanes. Private decision pgTAP passed 61/61;
  thread/task tests exposed a restore outcome mismatch after client decision
  completion.
  These are developing-lane results, not a completed SLK-09 acceptance record.
- The UI-only delivery server is stopped. The original HG web/workflows rig
  on 3100/3103 with database55922 is restored at Company Connect step 1.
  No invitation has been sent; public callback exposure and app-admin login
  remain pending owner permissions.

## 2026-09-23 — phase-2 integration and next parallel lanes

- #566 exact-head Verify and Database foundation both passed at `0433621e`.
  PRO-277 has both run links. #557’s fresh Database job also passed; Verify
  remains running, so the merge train has not started merging.
- #568’s reviewed Prisma correction is pushed as `2ddeb543`. #569 includes it
  at `d88a8610`; its new synthetic-fixture secret-scan step passed. Both require
  fresh complete CI. PRO-279 and PRO-283 have repair records.
- Main compatibility `93afcf28` passed full `pnpm check`, including both builds
  and 2,825 web / 704 workflow / 2,275 database unit tests.
- Integrated SLK-09 source schema `8774b6ae0`, ports `d587e726f`, tests
  `bba59920`/`378d4ee45`, and CI wiring `4a81ed09`. Every source and conflict
  resolution had independent review. Lead schema commit is `88c046dfe`;
  boundary documentation and exact CLI allowlist are `1417126d2`.
- Private integrated replay passed all 225 migrations. Foundation/pipeline
  suites passed 161 assertions and Slack 170–174 passed 277, for 438 total.
  Two independent Prisma reads match exactly. Source-lane full pgTAP passed
  113 complete suites / 5,558 assertions; the two known Auth/Storage stub
  exceptions remain explicitly excluded. Logs are under
  `/private/tmp/slk09-integrated-*` and `/private/tmp/slk09-release-*`.
- Final consumer audits found required trusted refusal names, hiring-manager
  greeting data, exact decision-card receipts, and Slack actor context. These
  belong in the protected09 contract before its PR; no Member impersonation
  or user-editable identity shortcut is used. The last two worker fields are
  being reviewed in their own fix lane. Combined checks remain pending.
- SLK-10/11/12 implementation is parallel in three new isolated worktrees from
  `88c046dfe`. Their Linear tickets are In Progress; none is marked complete.
  Root reconciles shared worker registration and stacked PR bases.

## 2026-09-23 — real channel transition and final worker identity reads

- #568’s repaired Prisma projection passed CI drift verification. The next
  real acceptance step exposed a pre-existing channel adapter mismatch: SQL
  returns `pending->connected`, but the label parser rejected the arrow.
  Independent review plus 23 adapter tests and lint passed for `f4f1f32cf`;
  it is pushed to #565 (`5d885fe1f`), #566 (`33dc1f74b`) and #568 (`8f19c11d0`)
  and propagated into #569 and the phase-2 lead. All affected heads need fresh
  CI; #566’s previously recorded green result remains historical evidence.
- SLK-09 full `pnpm check` passed at `1417126d2`, including both builds.
  Final reviewed read additions are `d7cf67609` (lead `53801930e`): an exact
  worker-only decision Slack ID and protected original-thread identity context.
  Wrong connection/channel/root remains content-free; ambiguous workspace
  identity returns unknown; retired original cards remain valid. Scoped
  checks passed 82 decision pgTAP, 15 application and 23 database tests.
- Integrated 225-migration concurrency passed once more with the newer main
  compatibility state, before the read-only followup additions. Full combined `pnpm check` then passed at `53801930e` after both reviewed
  fixes. SQL-only followup `cba06e3a7` keeps missing decision-card update receipts
  recoverable beyond seven days while reply capture stays bounded; its decision
  suite passed 84 assertions. A final clean replay is running. No SLK-09 PR or
  merge yet.

## 2026-09-23 — final decision replay and next consumers

- The clean final SLK-09 replay passed all 225 migrations. The new old-card
  recovery assertion initially advanced the test clock fourteen days before
  the existing one-second polling rotation proof. Independent review confirmed
  the failure was test ordering; `30d9275b4` preserves monotonic time. All 335
  assertions in the six selected suites now pass on private port 55832. This
  includes the 84-assertion decisions suite and the Role Brain suite matched
  by the `17*` glob. A fresh `pnpm check` at `30d9275b4` completed with exit
  zero: 2,835 web tests, 709 workflow tests and both builds passed.
- SLK-10 source `ef64d905e` passed 99 focused tests. A final cross-lane review
  found that successful decisions lacked the required deferred outbox wake;
  reviewed fix `7818d5257` adds it with commit/refusal/failure tests.
- SLK-12 source `d267d4bf7` and browser coverage `8394ac17d` are independently
  reviewed and committed. 105 web/catalog and four worker tests, scoped
  typechecks and lint pass. Shared registration, full check, actual browser
  evidence and stacked PR remain lead work. Linear PRO-285 and PRO-287 record
  these limits; neither gate is claimed complete.

## 2026-09-23 — current takeover continuation

- #557 advanced to current main in reviewed merge `3a98c9533` and was pushed;
  both required current-head checks are running. GitHub refused the prior
  merge while its head lagged main, and no protection was bypassed.
- #568's current-head Verify found one critical axe `button-name` finding on
  the Withdraw dialog's default close icon. Reviewed fix `7803ffc70` removes
  that redundant control; the named Cancel action remains. Focused tests and
  full `pnpm check` passed with Node 24.19.0; exact-head CI is running.
- The SLK-09 final `pnpm check` passed with exit zero. SLK-10's missing
  after-commit IDs-only wake fix is independently reviewed and committed as
  `7818d5257`; its full check and stacked PR remain. Independent SLK-11 review
  found four thread-capture edge cases; the lane is fixing them before commit.
- The narrow local HG-1 callback gateway remains unexposed. Explicit owner
  approval was requested after the earlier automatic approval-review rejection.
  No sandbox invitation, client card, hosted activation or candidate email was
  sent in this continuation.

## 2026-09-23 — owner decisions, private callback and phase-2 review

- The owner chose Approve→Pass correction to move a candidate to Passed before
  intro, and to refuse it after intro. SLK-09's isolated SQL lane implemented
  that rule; independent review caught a reopened Triage thread and a missing
  corrected Pass note. The fixes now fence thread closure to its exact latest
  submission reply and project the latest effective correction note. The
  note-only original Pass fallback and open-first Tasks feed regression are
  implemented. The newer-reply thread regression passed with both focused
  suites on the private 55832 rig (178 assertions). A final full check remains.
- The owner approved a narrow HTTPS tunnel for HG-1. The private stack remains
  on 55920–55924 with web 3100, workflows 3103, Inngest 8388/8389 and login 55925. The tunnel forwards only the bounded POST callback through the
  loopback gateway on 55926; external UI returns 404 and unsigned POST returns 401. The local Company page loads at step 1 with its synthetic operator.
  Slack developer-sandbox sign-in requires a CAPTCHA, so callback URL setup
  and the invitation checklist remain pending. No real workspace or hosted
  environment is connected.
- SLK-10's integrated branch passed full `pnpm check`, including 2,860 web
  tests, 709 workflow tests and both builds. It will absorb the final SLK-09
  amendment before its PR. SLK-11's thread edge-case fixes and owner-approved
  shared registration are committed as `992d821f2` and `877f38462`; a full
  check is running. SLK-12's independent review found an unregistered hourly
  chase worker and possible starvation of open Tasks by dismissed rows. The
  SQL ordering fix is in SLK-09. The owner approved SLK-12's shared registration,
  committed as `86d2d5829`; its staging test follow-up is committed as
  `fbc4aa1cb` after independent review.
- SLK-13 UI started in separate `/private/tmp/provena-slack13-ui` branch
  `feat/slack-13-ui`, based on the SLK-12 lane. It has no hosted/provider work.
- #557's current-head Database foundation passed and Verify is running browser
  tests. #568's latest Verify and Database foundation are in progress. #572 is
  open on #569; its amendment will require fresh exact-head CI.

## 2026-09-23 — exact-head spike merge and final SLK-09 check

- #557's reviewed head `3a98c9533` passed Database foundation and Verify,
  including browser tests, then merged as `a150c7a3b`. #563 now conflicts with
  main; its isolated worktree is receiving a reviewed forward merge. #568's
  latest head `7803ffc70` passed both exact-head jobs.
- SLK-09's final amended branch passed private pgTAP 173 and 174 (178/178)
  and full `pnpm check` with `VITEST_MAX_WORKERS=2`: 2,835 web tests, 709
  workflow tests, and both builds. Two earlier default-worker runs had
  unrelated existing web-test timeouts; no implementation failures remained.
  PR #572 needs the amendment pushed and fresh exact-head CI.
- An independent review of committed SLK-13 UI `5aa8980c2` found no actionable
  correctness, security, or accessibility issue. Full branch integration and
  validation remain pending.

## 2026-09-23 — HG-1 private sandbox and lane checks

- The owner approved the narrow HTTPS tunnel, app callback URL setup, existing
  work-account sign-in and CAPTCHA. The callback URLs were verified against the
  approved tunnel. Its gateway still exposes only the bounded POST callback;
  external UI GET returned 404 and unsigned POST returned 401.
- The owner-approved private-channel invitation to Thar Test was sent. The OS
  showed waiting (OS3), then connected (OS5), and Settings showed Slack
  connected. A user-ID invitation to the Warp owner returned provider success
  but is still pending in Slack; do not count it as membership. Bot
  removal/replacement and the final gate-off checklist remain unfinished. No
  real client or candidate message was sent, and no hosted activation occurred.
- SLK-11's full `pnpm check` passed after reviewed thread fixes and shared
  registration: 731 workflow and 2,835 web tests, plus both builds. SLK-12's
  full `pnpm check` passed after the reviewed chase registration and staging
  test correction: 713 workflow and 2,866 web tests, plus both builds. Both
  lanes still need final integration review. SLK-13 UI is committed at
  `5aa8980c2`; its full check and integration review remain pending.

## 2026-09-23 — contract CI repair, forward merges and HG-1 gate-off

- #563's reviewed forward-merge head `40e3c1a69` was pushed for fresh exact-head
  CI. #564's forward merge `9fab826d6` is committed but unpushed while its
  full check runs. No merge or check result is inferred from an earlier head.
- PR #572's Database foundation failed the existing
  `06_candidate_pipeline_transitions.test.sql` graph assertion: the new
  Approve→Pass edge made sixteen legal edges while that test expected fifteen.
  Reviewed commit `d058d499c` updates the SQL expectation and domain graph,
  with a correction-history path and reason-required coverage. Private 55832
  suites 06, 173 and 174 passed 208 assertions; the subsequent full
  `pnpm check` exited zero. Push the new head and await fresh exact-head CI.
- SLK-10, SLK-11 and SLK-12 have committed cross-lane integration through
  SLK-12 head `d7271eba6`. SLK-13's reviewed integration is committed at
  `dae23bfa5`. Final integrated validation remains.
- HG-1 gate-off OS9 and OS35 displayed the contracted copy with no Slack
  controls; screenshots are `hg1-os9-gate-off.png` and
  `hg1-os35-gate-off.png` in the private evidence directory. The private web
  gate was restored afterward and Settings again showed Connected. The Warp
  owner invitation is still pending in Slack; bot removal/replacement remain
  unfinished. The owner approved signing the Warp account out and requesting
  a Thar Test sign-in code to continue the check. No real client or candidate
  message was sent, and no hosted activation occurred.

## 2026-09-23 20:41 UTC — live continuation checkpoint

- #557 merged. #563/#564 exact-head Database foundation passed; Verify browser
  runs remain active, so the approved merge train remains paused before #563.
  #565 `a68083b12` is pushed after full check; #566 `c23158a1d` is rerunning
  full check after a focused retry cleared one slow existing web test.
- #572 SLK-09 `ea185a073` has Database foundation green and Verify active.
  #573 SLK-10 `31bdad709` is in review with PRO-285 after full check and
  private SQL 208/208. #574 SLK-11 `5ecae8de4` is in review with PRO-286
  after full check. SLK-12 `f732efc33` is in full check; SLK-13
  `f5dd57c05` has final stack merge committed and offline dependencies
  installed.
- HG-1 bot removal returned OS7 after the owner-controlled work account
  joined the private channel and the bot left. The owner-side UI re-added
  Provena (spike), and Check again restored OS5 Connected with the private
  database row connected/no health reason. Evidence:
  `hg1-os7-bot-removed.png`, `hg1-os5-restored-after-bot-readd.png` in the
  private evidence directory. Gate-off OS9/OS35 passed earlier. The final
  replacement-channel click is pending explicit approval for a second private
  channel and Thar Test invitation. Linear PRO-278 has these checkpoints.

## 2026-09-23 20:54 UTC — phase-zero merge and retarget

- #563 merged as `66cc1acff` after exact-head Verify and Database foundation
  succeeded. PRO-272/273 are Done with PR/check/merge completion records.
- #564 automatically retargeted to main. The old exact-head jobs were created
  against its former base, so reviewed merge `97131a882` records new main
  as a second parent with an identical source tree; it was pushed for fresh
  CI. #565/#566 are locally green and pushed at `a68083b12`/`c23158a1d`,
  awaiting this retarget's propagation.
- #575 SLK-12 is open on #574 and PRO-287 is In Review after full check.
  SLK-13's `7011397f8` adds its correction Server Action to both security
  inventories after independent review and focused tests; full check runs.

## 2026-09-23 21:07 UTC — HG-1 replacement and exact-head stack

- HG-1 replacement created private `provena-warp-hg1-2` in Provena Spike and
  invited only owner-controlled Thar Test. The product showed Waiting; the old
  channel is retired in the isolated database and remains visible in Slack.
  Evidence: `hg1-replacement-waiting.png` and
  `hg1-old-channel-still-visible.png`. The Warp owner add-person invitation
  remains provider-reported `sent` but is absent from that owner's Slack
  Invitations list, so that item is **unverified**, not a pass. PRO-278 has the
  checkpoint. No hosted activation or real client/candidate message occurred.
- #564 `97131a882` exact-head Database foundation and Verify remain active
  following #563's merge. #565 `26de375e6`, #566 `9a6d72efa`, and #568
  `c126db28c` carry independently reviewed retarget merges and have fresh
  CI. #568's private migration replay and pgTAP passed 328 assertions; full
  `pnpm check` passed. #569's exact #568 retarget was independently reviewed
  and committed as `7d87ab2a0`; full check and push are next.
- #575 and #576 are in review after full checks. #573's Verify rerun addresses
  an unrelated existing colour-policy timeout without changing source.
- The isolated rig now has a fresh synthetic Company `warp-hg1-reset` with no
  channel. Its browser is at the step-1 Connect dialog, channel name prefilled
  and owner-controlled Thar Test address entered but **not submitted**;
  `hg1-step1-reset.png` records this. Existing channels and evidence remain.
  The temporary ngrok tunnel and narrow callback gateway were stopped after
  the sandbox checks; the isolated local web/workflow rig stays available.

## 2026-09-23 21:20 UTC — phase-2 CI repair and phase-3 lanes

- #564's fresh exact-head Database foundation passed; Verify is in browser
  tests. #569 retarget `7d87ab2a0` passed full `pnpm check`, was pushed, and
  has fresh Verify/Database jobs running.
- #572 Verify found an unnamed close control in the Withdraw dialog. The
  one-line `showCloseButton={false}` fix was independently reviewed, its focused
  component suite passed 7/7, and it was committed as `cacf4b659`. Full
  `pnpm check` runs before push and fresh CI.
- SLK-14 has a separate `/private/tmp/provena-slack14-acceptance` worktree
  from #576. Its provider-free phase-2 Playwright journey and fake runner are
  uncommitted, independently reviewed, and await focused validation/full check
  and CI browser evidence. SLK-15 has a separate
  `/private/tmp/provena-slack15-intro` migration/worker worktree. SLK-16 has
  a separate `/private/tmp/provena-slack16-intro` web UI worktree; its focused
  reply composer/action tests passed 87/87, with typecheck waiting for the
  SLK-15 `introSentAt` and scheduling URL thread read contract.
- #572's accessibility head was pushed, but GitHub attached no checks because
  #569's new exact head made its stacked PR merge-conflicting. The #569 → #572
  forward merge is being staged and independently reviewed. The one-line fix
  was already carried, through reviewed merges, to #573 `9a071688c`, #574
  `1c65f2054`, #575 `b9a548f33`, and #576 `ec9ca243a`; these branches will
  absorb #572's final exact-head merge and rerun checks before integration.

## 2026-09-23 21:30 UTC — current integration gates

- #564 and #568 exact-head Database foundation checks passed; their Verify
  jobs remain in browser tests. #569 exact-head Database foundation passed;
  Verify remains active. No successor was merged on an older head.
- #573's exact `9a071688c` local `pnpm check` passed, including both builds.
  Its push is held until #572's conflict resolution has a final reviewed head.
- #572's #569 forward merge has eleven resolved conflicts, primarily schema
  inventory revisions. Focused database, provision and compatibility tests
  pass; a private migration rehearsal is in progress. The monotone schema
  floor must remain `20260923073824` while retaining SLK-09's
  `20260923140000` migration. Independent staged-diff review, full check,
  push and fresh CI remain.
- SLK-14's preliminary full check passed (2,906 web and 735 workflow tests,
  both builds). Its exact #576 `ec9ca243a` merge was independently reviewed:
  the only staged change was the accessible Withdraw dialog. Final full check,
  own diff review/commit and stacked PR remain.
- SLK-15's unique private rig on 55836 replayed all existing migrations and
  Slack/Triage pgTAP passed 368 assertions. Core application, worker and web
  typechecks pass; private intro SQL tests and full check remain. SLK-16's
  fixed intro template no longer displays Triage's separate composed closing
  or a Discard control; its focused composer test passes. Its contracts and
  complete UI checks await the SLK-15 branch.
- #572's reviewed upstream merge was committed as `f1c55cfce`, but its full
  check caught a missed incoming sourcing export block in
  `packages/application/src/index.ts`. The lane is restoring those upstream
  exports and will re-review before push. #573 staged and independently
  reviewed that exact upstream merge as `fb8f95f95`, but is held locally and
  must absorb the corrected #572 head before its final check or push.
- SLK-15 found that Submit handles/closes the Triage thread and the ordinary
  Reply SQL claim refuses handled threads. The intro needs its own exact
  approved, unsent claim and read eligibility, while ordinary Reply remains
  closed; pgTAP must prove both. SLK-16 will consume the dedicated fact rather
  than deriving intro permission from the Reply button.
- SLK-15's handled-thread test then found that the worker claim also refused
  queued intros as `thread_closed`. The lane is adding an intro-only claim gate
  that rechecks exact approval and pending intro immediately before provider
  delivery, plus recovery composition that preserves the frozen template body
  verbatim. Ordinary reply claims stay closed; private tests are running.

## 2026-09-23 21:38 UTC — stacked corrections and phase-2 acceptance PR

- #572's reviewed sourcing export correction is `824e179f9` on top of
  `f1c55cfce`; focused typechecks passed and the repeated full check has all
  tests green, with builds outstanding. No push/current-head CI yet.
- #573 absorbed both exact #572 commits through independently reviewed
  merges `fb8f95f95` and `a7e5a2fdc`; its full check is running. #574
  absorbed exact #573 as reviewed `6902d992a`; #575 absorbed exact #574 as
  reviewed `1bbc13d51`; #576 absorbed exact #575 as reviewed `73979408b`.
  Full checks, pushes and fresh CI are still required on #574–#576.
- SLK-14 full `pnpm check` passed at `5be7d0c46` (2,906 web / 735 workflow
  tests and both builds). [PR #577](https://github.com/provena-eng/provena-os/pull/577)
  is stacked on #576; PRO-290 is In Review. Its provider-free browser journey
  awaits exact-head CI. The branch must still absorb #576's new head, receive
  independent review, rerun checks and push before that CI is final.
- SLK-15's private 55836 rig replayed 226 migrations; focused pgTAP 174
  passed 85/85, including handled-thread intro request/claim, ordinary Reply
  refusal, ambiguous pending state and confirmed recovery to Introduced.
  `thread.actionRow.introSendEligible` is the dedicated approval/task/unsent
  read fact; UI combines it with the existing send health facts. SLK-16 now
  uses that fact through an intro-specific button decision.
- #572 exact `824e179f9` and #573 exact `a7e5a2fdc` passed full
  `pnpm check` and were pushed. Fresh exact-head GitHub jobs are queued/running;
  prior checks do not count. #574 `6902d992a` and #575 `1bbc13d51` are in
  full local check. #576 `73979408b` is reviewed and awaits its full check.
- SLK-15 found and fixed the effective-decision case: original Pass history
  remains, while a later correction to Approve grants intro eligibility.
  A narrow correction fence refuses Approve→Pass while an intro send is
  queued, claimed or ambiguous, because provider delivery may still occur;
  it remains allowed before queue and after demonstrable refusal/failure.
  Private pgTAP/replay and independent review are outstanding.
- SLK-16 now treats intro send failures and uncertainty separately: queued or
  ambiguous sends do not offer a duplicate composer; a demonstrably failed
  intro can reopen with its saved body; unknown outcome stays closed. Focused
  lint passed; thread-level tests await SLK-15's final read contract.
- #574 exact `6902d992a` and #575 exact `1bbc13d51` passed full
  `pnpm check` and are pushed with fresh Verify/Database CI. #576's
  `73979408b` full check remains active. #577 absorbed that #576 head in a
  reviewed merge `3bb44bd2a`; full check passed (2,918 web / 737 workflow
  tests, both builds) and it is pushed with fresh CI. It remains based on
  #576. These checks are provisional until each predecessor retargets after
  merge; require new exact-head checks at each merge-train step.
- #576 exact `73979408b` subsequently passed full `pnpm check` and was
  pushed; fresh Verify/Database CI attached. #577's reviewed `3bb44bd2a`
  is also pushed and has CI attached. #564's Database foundation is green,
  Verify continues in its long browser step; the prior successful #563
  browser step took 33m16s, so no stall is inferred from elapsed time alone.
- SLK-15 private replay has 226 migrations and Slack suites 170–174 green
  354/354; foundation 01–02 green 91/91. Its broad check found only a pinned
  refusal-vocabulary test missing two intro codes, corrected with 58 focused
  tests green; the full check is rerunning. The final branch must absorb exact
  #577 `3bb44bd2a` and receive independent review before commit and PR.
- The SLK-15 pre-stack full check passed both builds. It staged exact #577
  `3bb44bd2a` and resolved seven additive shared inventory/docs conflicts;
  integrated schema head is `20260923160000`, runtime minima are the intro
  head, and the schema floor remains `20260923140000`. A 227-migration private
  replay and independent review are active. The reviewer found one duplicate
  `isIntro` SQL alias for correction before commit.
- Preliminary independent SLK-16 UI review found a failed intro could expose
  generic Edit and resend and lose `intro=true`. The UI now suppresses that
  generic action for intro sends, reopens a demonstrably failed intro with its
  saved body, and reports the body as retained even on a handled thread.
  Thread-level auto-open/queued/ambiguous/retry/later-reply tests remain.
- SLK-15 independent migration review found an archive race: an approved
  intro queued before Role archive could still claim/send because the intro
  eligibility lacked an active-Role check. The lane is adding the condition
  at read/request/claim and a private race regression before commit. SLK-16
  auto-open now follows the dedicated eligibility fact, so archive hides the
  composer rather than offering a send that SQL will refuse.

## 2026-09-23 21:55 UTC — shared schema merged

- #564 exact `97131a882` passed [Verify](https://github.com/provena-eng/provena-os/actions/runs/35918864620)
  and [Database foundation](https://github.com/provena-eng/provena-os/actions/runs/35918864824).
  It merged as `3ccc2ef49`. The owner was reminded to tell Shivam about X8
  `load_role_identity` immediately before the merge; standing shared-file
  authorization had already been recorded. PRO-274 completion record is next.
- #565 automatically retargeted to main `3ccc2ef49` and is BEHIND. That
  exact main head is staged as a tree-identical, conflict-free merge in
  `.claude/worktrees/slack-phase1`; independent review is underway before
  commit/push and fresh exact-head CI. No successor merged on old checks.
- SLK-15 integrated private replay after the Role archive fence passed all
  227 migrations and focused intro/thread pgTAP 107/107. Broader SQL and
  full checks, independent final review and PR remain.
- SLK-15 final staged diff received independent approval after private
  replay 227 migrations, Slack pgTAP 361/361, foundation 91/91 and scoring
  85/85. The integrated full `pnpm check` is still running; commit, push and
  PR on #577 wait for green. SLK-16 keeps the shared correction refusal code
  but now says an intro is being sent or has been sent, which truthfully covers
  the queued/ambiguous and confirmed cases; its focused panel test passed.

## 2026-09-23 22:07 UTC — intro UI validation and merge-train status

- #578 SLK-15 is open at exact `f3c5755` on #577. Its post-review
  handled-thread assertion passed in the private rig; fresh Verify and Database
  foundation are running. PRO-291 is In Review.
- SLK-16 absorbed that exact head through independently reviewed ancestry
  merges. Its ten-path UI diff includes thread-level tests for auto-open,
  no-link, queued, ambiguous, unknown, failed retry with `intro=true`, and
  ordinary Reply after a confirmed intro. The thread-pane file passed 88/88,
  web typecheck, ESLint, Prettier and diff checks passed. Full `pnpm check`
  and independent final diff review are active before commit/PR.
- #565 is MERGEABLE against exact main `3ccc2ef49`; its reviewed head
  `0e0796e33` has both fresh required CI jobs in progress. No successor has
  merged on stale checks. The HG-1 replacement channel approval was received;
  its sandbox creation and Thar Test invitation were already completed, while
  the Warp-owner invitation remains unverified and the rig remains at step 1.
- SLK-16 full Node24 `pnpm check` passed: 2,928 web tests, 737 workflow
  tests, and both production builds. Independent final review cleared the ten
  web paths; `8f185bd30` was committed as tharsihan-provena and pushed as
  [PR #579](https://github.com/provena-eng/provena-os/pull/579), stacked on
  exact #578. Fresh CI is pending; PRO-292 is being moved to In Review.
- #566 has exact #565 `0e0796e33` staged as an independently reviewed,
  tree-identical ancestry merge. Its full check is running alone now; commit,
  push and fresh CI follow green. All later stacked PRs currently contain their
  immediate predecessor head; each still needs retargeting after merge.

## 2026-09-23 22:18 UTC — HG-1 invitation follow-up and phase-3 PR

- Warp Spike Slack Connect admin's Channel invitations view shows two completed
  invitations, both to owner-controlled Thar Test and neither to the Warp
  owner. The Warp-owner Slack app's Invitations view shows only an older
  accepted `unknown-channel` invitation and says that account is no longer a
  member; the current HG-1 channel is absent. Provider-reported `sent` is still
  not proof of joining. PRO-278 has the exact observation; HG-1 remains open.
  No new invite or message was sent in this follow-up.
- #579 SLK-16 has both fresh CI jobs attached. #565 Database foundation passed
  at exact `0e0796e33` (run 35925451313); Verify remains active. #566's
  independently reviewed, tree-identical restack passed full Node24 check and
  was pushed at `e4c59f6ac`; fresh CI attached. SLK-17's separate executable
  lane is in independent review and its documentation lane is in a separate
  worktree. The review found the production Playwright suite omitted the phase-2
  CI-only spec from `testIgnore`; #577's owner is correcting that before its
  merge, and SLK-17 will also exclude phase 3 from the production suite.
- #577's reviewed production-suite exclusion and browser-contract assertion
  passed full Node24 check (2,918 web, 737 workflow tests and both builds),
  then were pushed as `f4cedfb90`; fresh Verify and Database jobs attached.
  #578 stages that exact head with only the two reviewed inherited lines;
  its isolated full check is next. #568's independently reviewed, tree-identical
  #566 restack passed full Node24 check and was pushed as `05baf415d`, with
  fresh CI attaching. #569 is next to absorb exact #568. SLK-17's executable
  diff and docs lane were independently reviewed and committed separately; its
  branch includes exact corrected #577 and both phase-2/phase-3 production
  suite exclusions but still awaits the final #578/#579 heads and full check.

## 2026-09-23 22:29 UTC — phase-3 database CI repair

- #578's Database foundation failed six legacy pgTAP assertions after its intro
  migration; the new 174 intro suite passed. Read-only log triage identified
  stale exact projection keys in suites 136/140/144 and an expected schema head
  `20260923140000` in suite 63 instead of `20260923160000`. The SLK-15 lane is
  updating those contract assertions, rehearsing the four suites privately,
  obtaining independent review and rerunning full checks before a fresh CI
  head. No PR will merge on the red run.
- A read-only, sanitized Slack `conversations.listConnectInvites` check on the
  isolated developer sandbox returned two outgoing `sent` pending invitations
  for the retired HG-1 channel and one for its replacement. It did not identify
  the recipients, and the Warp-owner UI still has no current-channel invite;
  HG-1's Add-a-person item remains unverified. PRO-278 records the observation.
- A second recipient-redacted read identified the retired channel's user-ID
  invite as targeted to the Warp owner: Slack reports a matching accepting
  actor and `approval_status=approved`, but still reports the invite `sent`.
  The owner's Slack UI says the earlier invitation was accepted and the owner
  is no longer a channel member. The replacement invite targets Thar Test.
  This is evidence of an earlier acceptance, not current membership; keep
  HG-1 open. PRO-278 has the sanitized result.

## 2026-09-23 22:36 UTC — corrected intro head under fresh CI

- #578's four stale pgTAP expectation files passed independent review and
  private rehearsal: all 227 migrations replayed, focused tests 404/404, and
  suite 140 rerun 78/78. Its final Node24 `pnpm check` passed 2,918 web and
  737 workflow tests plus both builds. Corrected `4c42c8edd` is pushed on
  exact #577 `f4cedfb90`; fresh Database foundation and Verify are required.
  PRO-291 records the corrected head and evidence.
- #579 has the exact #578 head staged as a clean ancestry merge, with only the
  six inherited paths and no SLK-16 UI overlap. Independent review and a full
  check remain before its next push. #569's previously reviewed exact #568
  restack is running its full check. #565's exact-head Database foundation is
  green; Verify remains active, so no merge has been made on stale CI.

## 2026-09-23 22:39 UTC — phase-one acceptance restacked

- #569's independently reviewed tree-identical merge of exact #568 passed the
  full Node24 `pnpm check`, including both production builds. Exact head
  `80c31f9bf` is pushed on #568; fresh Verify 35929500012 and Database
  foundation 35929500004 are queued. #572 is being staged on this head for
  independent review. #579's exact #578 restack has passed independent review
  and takes the next isolated full-check slot.

## 2026-09-23 22:42 UTC — intro UI restacked

- #579's exact #578 restack passed independent review and the full Node24
  `pnpm check`: 2,928 web tests, 737 workflow tests and both builds. The new
  head `60208615c` is pushed on exact #578 `4c42c8edd`, with fresh CI
  required. SLK-17 is staging this head for independent review and final docs
  sync. #572 takes the next isolated full-check slot.

## 2026-09-23 22:45 UTC — phase-three acceptance ancestry

- SLK-17's executable journey `fb568de38` and documentation lane are
  independently reviewed. Exact corrected #577 `f4cedfb90` is inherited;
  exact #579 `60208615c` was merged as independently reviewed `704688172`.
  The staged #579 delta added only four previously reviewed intro pgTAP
  expectation files. HANDOFF/PROGRESS now include the current root checkpoint;
  this sync awaits review and commit. Full Node24 check, exact-head CI and the
  HG-4 local fake-send gate record remain. No hosted activation, real client
  connection or real candidate message occurred.

## 2026-09-23 22:46 UTC — decision migration restacked

- #572's independently reviewed exact #569 ancestry-only restack passed the
  full Node24 `pnpm check`, including both builds. Head `757b4d753` is pushed
  on #569 `80c31f9bf`; fresh Verify 35930144469 and Database foundation
  35930144446 are queued. #573 is staging that head for independent review.
- SLK-17 committed its independently reviewed final HANDOFF/PROGRESS sync at
  `6af95ced0` on exact #579 ancestry. Its full Node24 check is taking the
  isolated check slot before PR #580. HG-1 and HG-4 remain open; no hosted
  Slack activation or real intro occurred.

## 2026-09-23 22:47 UTC — worker and ingress layer merged

- #565 exact reviewed head `0e0796e33` passed [Verify](https://github.com/provena-eng/provena-os/actions/runs/35925451298)
  and [Database foundation](https://github.com/provena-eng/provena-os/actions/runs/35925451313).
  It merged at 22:47:05 UTC as main `50f2935a9`; PRO-275's completion record
  is in progress. #566 automatically retargeted to that commit and remains
  MERGEABLE, but needs reviewed ancestry integration and fresh exact-head CI
  before its own merge. No successor merged on predecessor-only checks.

## 2026-09-23 22:50 UTC — intro Prisma drift repair required

- #578's fresh Database foundation run 35929150476 failed at `pnpm db:drift`
  after focused private pgTAP and the full local check had passed. Prisma
  introspection inferred a one-to-one candidacy relation from the new partial
  unique index on `triage_reply_sends(candidacy_id)`, while the checked query
  projection expects one-to-many. The owner is changing that to a composite
  partial unique key that still enforces one sent intro per candidacy, then
  rehearsing actual private introspection/drift, obtaining independent review,
  rerunning full check and pushing a fresh CI head. The red run blocks #578.
- PRO-275 is Done with #565's merged PR and exact green check links. #566 has
  the new main commit staged as an independently reviewed ancestry-only merge;
  its full check follows SLK-17's isolated check slot.

## 2026-09-23 22:55 UTC — phase-three acceptance PR opened

- SLK-17 exact head `a2e8cf282` passed full Node24 `pnpm check`: 2,928 web
  tests, 737 workflow tests, both production builds. [PR #580](https://github.com/provena-eng/provena-os/pull/580)
  is stacked on exact #579 `60208615c`, with fresh Verify and Database
  foundation running. PRO-294 is moving to In Review. This branch inherits
  #578's unresolved Prisma drift until the predecessor is repaired/restacked.
- #566's independently reviewed exact-new-main ancestry merge is running its
  isolated full check. The #578 composite-index repair replayed all 227
  migrations in the private database; live Prisma projection validation is
  still in progress before independent review and push.
