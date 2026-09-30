### September 29 current release checkpoint

**Newest owner-only final-code live QA checkpoint:** The owner explicitly approved moving the regular-workspace staging app's existing stable callback tunnel from the old #602 QA processes to a fresh exact-#623 private rig and creating one private synthetic Slack Connect channel. Only old web/workflows/login/gateway/tunnel processes were parked; their 56512 database and other services remain intact. Exact #623 head `153ebbee0` now runs locally on web 3150, workflows 3153, isolated database 56612, gateway 56616 and private Inngest 8488/8489. The narrow `https://tightly-container-aviation.ngrok-free.dev/api/slack/events` gateway passed public signed challenge and negative HMAC/age/path checks. The UI-driven Connect flow used the real `Provena (Staging)` bot in regular Provena to create private `#provena-final-623-qa` (`C0C5JBW86E8`) and invite only owner-controlled Thar Test. Read-only Slack API verified bot plus exact Thar, Hayk and Shivam member IDs; four real `member_joined_channel` callbacks and four real `message:channel_join` callbacks reached and settled in the final 56612 database. The external invitation is pending, so the channel is not yet shared. One clearly synthetic main-profile candidate was submitted through final-code Triage; the UI says awaiting client delivery, and read-only DB confirms `awaiting_delivery`/`channel_unhealthy`, zero delivery attempts, no posted timestamp and no card timestamp. **Final-code real provisioning and inbound-event transport have passed; held-to-delivered, Approve/Pass, thread and Tasks proof remain open pending Thar Test accepting this specific invitation.** The owner was asked to accept it. Automatic browser review rejected direct Slack web/developer access because those origins can expose other workspaces or credentials; do not work around that refusal. No merge, retarget, hosted gate, real client or intro email changed. See the last `handoff/PROGRESS.md` entry. The historical paragraphs below are retained as snapshots and may describe earlier states.

**Live continuation:** Thar Test accepted the exact channel invitation. Read-only Slack API now reports shared/external_shared=true with five members including the bot and all three Provena accounts. Real `shared_channel_invite_accepted`, approval, `channel_shared` and external join callbacks settled in the isolated inbox; the Company channel became `connected`/`accepted` with client joined. The previously held main-profile submission automatically changed to `pending` with a posted timestamp and Slack card external ID. Chrome Triage showed the bot's posted transcript and `Open card in Slack` permalink after refresh; no premature card was posted before the join. Thar Test was asked to click **Approve intro** on that exact synthetic card so final-code decision, thread and Tasks persistence can be verified. Do not treat later paragraphs' earlier pending-invitation description as current.

Thar Test's real **Approve intro** on that card has now settled: final 56612 submission status `approved`, real bot acknowledgement/card-root-edit callbacks succeeded, Chrome Triage shows `Approved by thardapower` and the bot's “Approved” acknowledgement, with an unsent intro composer and truthful missing-scheduling-link banner. The `post_approval_intro` task appeared in final-code Tasks and linked to the exact candidate; dismiss→Restore through the visible UI persisted and left it open. No intro email was sent. Owner-authorized second private synthetic Company channel `#provena-final-623-pass-qa` (`C0C5JKVPNJ0`) was created through the same final-code Connect UI and invited only Thar Test. Targeted Slack API confirmed private, bot plus exact Thar/Hayk/Shivam, shared=false while its separate invitation is pending. A fake no-headline candidate was submitted through Triage with a manual note and is held without a card until that join. The owner was asked to accept that exact Pass channel invitation and to send one harmless client-written reply on the already-approved card so final-code thread persistence can be verified.

**Decision/thread continuation:** Thar Test joined the second exact channel; it became `connected`/`accepted`, and its held no-headline card posted automatically. Thar Test pressed **Pass** and selected `Too junior`; 56612 status is `passed`, real bot `message:message_changed` acknowledgement settled, Triage shows the saved reason and the bot's “Passed” notice, and Tasks shows one open `client_passed` follow-up alongside the restored open intro task. Targeted read-only Slack API confirmed both synthetic card roots exist; after decisions their blocks have no active buttons. Triage's approved card thread also contains a real Thar Test message `approved`, and read-only `app.messages` verifies an inbound `external_user` row in the correct Slack conversation with the card as parent; the thread survived route reload. A separately requested longer QA reply is optional for further edit/delete verification. The synthetic Role's missing scheduling link was updated through its visible Overview editor after the UI correctly refused a non-Cal.com/Calendly domain; `https://cal.com/provena-hg623-synthetic/intro` persisted. This fixture has no eligible sender, so the unsent intro textarea remained empty even after the link: live-template prefilling is **not proven by this rig**, although #623's green browser CI exercises a prepared sender. No email was sent. No merge/retarget/hosted Slack activation.

The final-code Pass task was also dismissed then restored through Tasks: open count 2→1→2 and the intro task stayed open. The owner was asked to edit only the already-saved client-authored `approved` reply to exact synthetic QA text, to verify revision capture; no edit/delete was yet observed at this checkpoint.

**Latest correction checkpoint:** Chrome Triage on exact #623 recorded a synthetic CPL Approve→Pass correction before any intro send, with a note. Refreshed Triage preserves the original client `Approved by thardapower` and shows a separate recorded Pass correction. The original immutable Submission row therefore still reads `approved`; do not use that row alone as the current decision. The isolated task summary now has the former `post_approval_intro` marked completed and two open `client_passed` follow-ups. The visible Tasks page confirms the corrected main-profile Pass item and the separate no-headline Pass item, each linked to its exact Triage thread. No intro email was sent. The owner-requested edit of the existing Thar Test `approved` Slack thread reply is still pending; its persisted message remains unedited. See the latest `handoff/PROGRESS.md` entry. Merge/retarget and hosted Slack activation remain paused/off.

**Latest thread-revision checkpoint:** Thar Test's original `approved` reply was edited to `HG623 QA reply after approval`; another synthetic reply was deleted. The exact #623 Triage thread shows `Edited` and `Deleted in Slack · original text retained` after full route reload. Isolated `app.message_revisions` has one edit and one deletion for two distinct client-authored messages under the approved card root; all 46 webhook-processing outbox events and the corresponding changed/deleted inbox events succeeded with no pending/dead-letter rows. Outreach → Members shows the corrected main-profile candidate as Passed. Roles home still counts its historical `client_approved` event as `1 / 3 approved this week`; owner product choice is pending on whether this weekly number should instead count current effective approvals. Do not call that dashboard count a confirmed defect until the metric meaning is decided. No email, hosted Slack activation, merge or retarget.

**Latest owner decision and draft fix:** The owner chose **current effective approvals** for the Roles-home weekly number. New separate branch `fix/slack-effective-weekly-approvals` and worktree `/private/tmp/provena-slack-weekly-approvals` stack on exact #623 without touching the live rig. Its draft additive migration `20261002010000_count_effective_weekly_approvals.sql` filters historical approval events by the latest candidacy state at `p_as_of`, so the synthetic corrected Pass drops the count while a later reapproval or introduction retains it. A new private 55842 container replayed all 259 migrations; focused pgTAP Role dashboard 40/40, foundation/privilege 91/91 and Sending runtime 54/54 passed. Full `pnpm check` and independent reviewer are pending. The shared migration is **not authorized for integration under the current merge pause**; after the pause lifts, reconcile the older main/Slack version collision and retain main's later recorded runtime floor before any merge or hosted rollout. See latest `handoff/PROGRESS.md`.

**Draft PR continuation:** The independent reviewer found no blocking issue, and its requested historical `p_as_of` assertion passed, bringing focused dashboard pgTAP to 41/41. The full private suite passed 132/134, with only the documented `auth.identities` and Storage-backed HeyReach rig gaps. Complete pinned Node 24.19 `pnpm check` passed (2,961 web/759 workflow tests and both builds). Commit `08dbc4c49` is pushed as [draft #630](https://github.com/provena-eng/provena-os/pull/630), based directly on unchanged #623 exact head. Its CI is pending. Do not merge/retarget while the owner pause holds; do not apply the new migration to the current live QA rig. Before eventual integration, reconcile main's colliding older Slack migration version and preserve main's newer runtime floor.

#630's first exact-head Database foundation attempt failed only while starting CI's local infrastructure, before migrations or tests; the bounded failed-step log gives no finer reason. The failed job was retried on the same head. Verify is still running. Treat both CI outcomes as pending; the private full replay and local `pnpm check` evidence remains separate.

**CI diagnosis update:** Both #630 jobs failed at `supabase start` on two attempts each before any migration/test. The safe startup wrapper printed only a generic failure, so reviewed commit `202ee4209` adds a closed failure-category line without exposing CLI output or secrets or changing behavior. Full pinned `pnpm check` passed again. Draft #630 now heads at `202ee4209`, with fresh Verify run `36635943556` and Database foundation run `36635943558` in progress. The previous red jobs belonged to superseded head `08dbc4c49`; do not claim database or browser CI green yet. Owner merge/retarget pause remains in force.

While acceptance was pending, final-code Chrome Triage also submitted a second synthetic candidate whose Company has no channel, then used the visible Withdraw confirmation to withdraw it before delivery. Triage returned to the open Submit state; read-only 56612 database shows one held main-profile submission and one `withdrawn` no-profile submission, both with zero attempts and no card timestamp. The final-code Tasks page truthfully remains empty before any client decision. The owner's “done I think” was checked against live Slack API and callback DB: the exact new channel still reported shared=false, client not joined and invitation `sent`, so a clarification was requested about the _channel_ invitation versus merely joining the QA workspace.

**Staging correction from fresh read-only September 29 release audit:** `main` has advanced to `9c720da863` with the sourcing checklist train and merged dependency-audit [#624](https://github.com/provena-eng/provena-os/pull/624). Staging deployment [run 36586189442](https://github.com/provena-eng/provena-os/actions/runs/36586189442) **succeeded** at main `9b58e190e3` through database, workflow and web cutover, liveness/readiness, registry sync and infrastructure canary. This supersedes the older invalid-Vercel-token failure below: that particular failure is repaired. A newer run `36624841657` on `4502d4cc66` was canceled before deployment in its exact-main-CI check, so it is not evidence that staging advanced; current main is two commits ahead of the last successful staging run. No Slack train commit is on main or that staging deployment. The separately drafted #622 audit patch and stacked #620 require reconciliation against already merged #624 after the owner lifts the merge pause; do not assume their older plan to merge #622 first remains valid. Hosted Slack gate/credentials/core-member variable were last read as absent/off and have not been changed here. The older staging paragraph below is historical.

**New schema restack conflict:** Read-only GitHub tree comparison found 269 migration files on current main and 258 on exact #623. Main has 18 files absent from #623; #623 has seven absent from main. Both sides use version `20260928010000` for different files: main's `20260928010000_sourcing_chat_prompt_v11.sql` and the Slack stack's `20260928010000_hide_triage_actions_for_inactive_owner.sql`. They cannot both enter one ledger unchanged. Main also advances through `20261001030000_crust_contact_unknown_rate_summary.sql`, after the Slack branch's recorded runtime/schema floor. When merging is authorized, assign the unmerged Slack migration a unique version after the then-current main head, adjust schema version/floor inventories and replay the full union on a new private database before exact-head CI and any PR integration. Coordinate this shared migration change with the owner as required. Do not alter the currently running 56612 QA schema; it remains exact #623 evidence.

At the currently observed heads, the combined filename set would contain 276 migrations after resolving that version collision; this is a planning count, not a validated merged schema. `packages/database/src/schema-compatibility.ts` on main records max `20261001030000` and runtime/web/worker minimum `20261001020000`, while #623 records max `20260928020000`, runtime minimum `20260928010000`, web minimum `20260928020000`, worker minimum `20260923160000`. The eventual merged constants must preserve the newer main floor as well as Slack's requirements; do not lower the floor by applying the old Slack file wholesale.

Read-only `git fetch` updated `origin/main` to `9c720da863` without checkout or merge. The merge base with #623 is `66965d19ac`; path-only comparison shows 295 main-changed files, 184 Slack-changed files, 31 overlaps, including deployment workflows, Inngest registration, config/database schema and catalog checks, migrations tests, lockfile, and docs. This predicts a substantial ordered restack, not necessarily a conflict in every file. Merged #624 changed the same two dependency files as draft #622/#620, but with **different** conditional override values and newer floors (`fast-uri` 3.1.8, `ip-address` 10.7.2); do not call it a byte-identical duplicate or blindly apply the older patch.

A fresh `pnpm audit --audit-level=moderate` on exact #623 returned “No known vulnerabilities found.” That confirms no current advisory on its isolated lockfile; eventual restack still must preserve merged #624's newer dependency policy.

Fresh complete staging-environment name-only GitHub API reads found 29 variables and 22 secrets; **no `SLACK_` names** in either list. This reconfirms the hosted Slack gate, three core-member IDs and two credentials are still not configured there. No value was output or setting changed.

Latest local state: the exact-#623 disposable 56612 rig now has three newly prepared **synthetic** Company/Role/Candidate/reply stories and one fake login after independently reviewed, provider-free fixture setup. Its web app runs on 3150, workflows on 3153 (fake Slack, 54 registered functions), and synthetic login bridge on 56615; Chrome UI verified three live Triage replies, the main-profile Company's empty Connect Slack dialog, and empty pre-decision Tasks. The dialog was cancelled. The new narrow loopback gateway passed fake signed challenge/refusal smoke on 56616 and was closed; no tunnel was moved. The older #602 real-workspace rig still owns the staging app's callbacks and has one intentionally held no-channel submission; a cross-version clone was rejected as unsafe. A scoped owner question is pending to park only that rig's non-database services, move both staging-app callbacks to the final narrow gateway, and make a fresh private owner-only channel. **Exact #623 still has no real Slack callback or decision proof.** The owner's verification question did not lift the merge/retarget pause. See the final September 29 `handoff/PROGRESS.md` entry. The next paragraph preserves the earlier pre-fixture checkpoint for chronology.

Owner merge pause and hosted Slack gate remain in force. Draft stack extends through #619 (reviewed hosted core-member deployment wiring), #620 (reviewed dependency-audit fix), #621 (reviewed synthetic browser-fixture fixes), and #623 (reviewed Sourcing browser test budget), all unmerged. Local pinned Node 24.19 full checks passed on each; #619, #620, #621 and #623 exact-head Database foundation passed. #619 Verify stopped at the repository audit; #620 Verify passed audit, repository checks, and 16/17 Slack browser cases, then stopped on phase-2 synthetic `thread_edit: payload_invalid` (run `36506501869`); subsequent Triage browser suites did not run. The cause is a later test fake's random card timestamp exceeding the callback contract's 16-digit seconds limit, not a live Slack provider failure. #621 fixes the fake and carries #577's exact `Edited` locator, but its Verify `36512819708` stopped earlier in the production browser suite: one eleven-case Sourcing test exceeded Playwright's 30-second aggregate budget after 233 other production cases passed; no Slack cases ran. The artifact showed the expected Sourcing text/button. Draft #623 carries the exact green #610 90-second test budget and now has both exact-head checks green: Database foundation `36517236785` and Verify `36517236983`. Verify passed audit, all repository checks and both builds, then browser suites: production 234/234, development 1/1, publish 12/12, Sending release 11/11, Slack 17/17, Triage 28/28 and Triage reply gate-off 2/2. The older owner-only regular-workspace QA rig proves real Connect, synthetic Approve/Pass, client-written reply persistence, and intro/Pass Tasks; it remains on #602 code. The separate 258-migration final-code database has no Auth or product rows; a detached #623 scratch checkout `/private/tmp/provena-slack-final-623-rig` passed local final-code startup/callback smoke with fake credentials and local-only port admission, then its app processes were stopped. The older rig's live callback was not moved. See the newest appended September 28 entries at the end of this file for exact branches, commits, evidence and migration-history repair. Do not merge/retarget or enable hosted Slack until the owner lifts the pause; final-stack real-workspace and owner-only HG-4 staging proof remain open.

Final-code scratch smoke at #623 then passed with fake credentials on isolated loopback web 3150/workflows 3153 and the private 258-migration database: both health endpoints returned 200, Inngest advertised 54 functions, unsigned callback POST returned 401, and a signed fake challenge returned 200 with the correct JSON body. The scratch app processes were stopped; the older real-workspace callback was untouched. See `handoff/PROGRESS.md` for exact admission and local-only config edits. This is final-code transport/startup evidence, not a real Slack decision on the final head.

Read-only GitHub staging-environment metadata on September 29 confirms the Slack gate variable is **absent/off**, the `SLACK_CORE_MEMBER_USER_IDS` variable is **absent**, and the `SLACK_BOT_TOKEN`/`SLACK_SIGNING_SECRET` secret names are **absent**. The variable check explicitly fetched all 24 environment variables (the API's first page returned only 10); the secret-name listing included all 22 entries. No values were printed or changed. Before staging Slack can be called ready, that environment-scoped variable must carry the verified Thar/Hayk/Shivam IDs and the two app credentials must be configured through the release owner; the installed `Provena (Staging)` app's Event Subscriptions and Interactivity Request URLs must move from the temporary local tunnel to the stable staging `/api/slack/events` URL, retain the twelve subscribed bot events, and pass a signed callback through the staged web/workflow/database path. Keep the gate off until the staged deployment and those settings are coordinated; the owner-only HG-4 real intro email is a separate final gate. This is operational release work, not evidence already passed.

Staging itself is not current: the latest September 28 `deploy-staging.yml` run `36377789530` on main failed pulling Vercel web project settings because the CLI token was invalid; the two preceding September 28 attempts also failed. Shivam owns that credential/deployment repair. No token value was read or changed here. A new successful staging deployment is required before any hosted Slack callback walkthrough.

Correction to older notes below: #577's green head used a different time-based fake and an exact `Edited` locator. Later descendants introduced a random fake card timestamp that can exceed the callback schema, while also omitting the locator commit. The repeated `payload_invalid` is explained by the later fake; #621 carries both fixture corrections. Do not assume a simple retarget to #577 alone will clear the descendants' browser suite.

The global dependency-audit patch is also prepared as independent main-based [draft #622](https://github.com/provena-eng/provena-os/pull/622) (`0d7e557d5`). Its two-file diff is identical to stacked #620, and its local audit, full pinned check, independent review and exact-head Verify/Database foundation CI passed (`36514500507`/`36514500549`). This is the intended first integration after the owner resumes merges so #619 can inherit the patched lockfile. Reconcile #620's duplicate patch during the later ordered restack. No merge or retarget has occurred.

### September 28 #615 exact-head browser result

Draft #615 at `c9a02d5ab` passed Database foundation `36481311855` (17m31s). Verify `36481311854` passed **16/17 Slack browser cases**. The new phase-3 missing-link case passed: synthetic UI followed the Triage banner to the Role overview, saved the Cal.com URL through the protected command, returned to Triage and asserted the URL in the still-unsent intro composer. I downloaded and visually inspected `scheduling-link-prefilled.png` from [the exact-head raw artifact](https://github.com/provena-eng/provena-os/actions/runs/36481311854/artifacts/10999374690); it shows **Intro from the template** and the saved URL. The sole red case is inherited phase-2 `thread_edit: payload_invalid` on this branch's older #577 ancestry; the reviewed #577 head is green. Do not duplicate the fixture fix or retarget while merges are paused. PR #615's body records the evidence. No real email, hosted activation or merge.

### September 28 release-train CI audit

Read-only exact PR check audit: #573–#577 each have both Database foundation and Verify green. #578–#580 and later drafts #595, #597, #600, #602 have Database foundation green but Verify red on their older stacked heads; #607/#608/#609/#612/#614 likewise have green database and red Verify, with the separately documented #608 Sourcing timeout and common inherited phase-2 fixture. #615 latest database is green and Verify completed 16/17 Slack cases as recorded above. After the owner lifts the merge pause, release must proceed in stack order with fresh exact-head CI after each retarget; the existing `MERGEABLE` flags do not override stale/red Verify. No train mutation was made during this audit.

### September 28 #615 exact-head database result

Draft #615 exact pushed head `c9a02d5ab3d8ce990c1201993dcb7d04fb3ee891` passed Database foundation in 17m31s (run `36481311855`), covering all 258 migrations and database contracts. Verify `36481311854` later completed 16/17 Slack cases; the missing-link case and screenshot passed, as recorded above. No merge or hosted activation.

### September 28 owner-only callback dead-letter diagnosis

Bounded read-only SQL on the isolated regular-workspace QA database shows 36 succeeded Slack callbacks and two historical dead letters. Both are `message:message_changed`, `slack_revision_original_missing`, eight attempts, with the edited message timestamp equal to its thread root and a bot ID present. They are the bot's own decision-card root edits after Approve and Pass, not external client replies. The older running #602 worker lacks the reviewed #614 root-edit settlement; #614's `slack-thread-capture` test proves these edits become informational without looking for a missing `app.messages` original. The real client reply is still visible and persisted in Triage. Leave historical rows untouched; do not patch the running rig or infer new client-message loss.

### September 28 paused PR stack inventory

Read-only GitHub inventory confirms the active runtime train remains #573 → #574 → #575 → #576 → #577 → #578 → #579 → #580, followed by draft #595 → #597 → #600 → #602 → #607 → #608 → #609 → #612 → #614 → #615. Each listed PR currently reports `MERGEABLE` against its present base, but later Verify jobs retain the inherited phase-2 fixture failure until ordered ancestry is refreshed after the owner's merge pause. #581 is a separate open local-rig PR based on main; #583 and #584 are separate draft sidecars on #580. No merge/retarget was performed. Treat GitHub `MERGEABLE` as conflict status only, not CI/release approval.

### September 28 #615 latest reviewed head

The accessibility fix is committed and pushed as `c9a02d5ab` on draft #615. The first full `pnpm check` encountered a transient timeout in unrelated Outreach `publish-dialog` 501-candidate test; its isolated rerun passed 21/21. The second complete pinned Node 24.19 check passed: 2,961 web tests, 758 workflow tests, lint/type/schema/architecture guards, and both production builds. Independent review found no actionable issue. Exact-head CI later passed database and 16/17 Slack browser cases; the predecessor's phase-2 fake-timestamp failure remains separate, as recorded above. No merge, retarget, hosted gate, real email or running-QA patch.

### September 28 #615 Verify browser result and follow-up

Exact pushed head `6f21fb017` passed Database foundation (run `36472408265`). Verify `36472408452` passed 15/17 Slack browser cases. One failure is the inherited phase-2 `thread_edit: payload_invalid` fixture already corrected on paused predecessor #577. The new missing-link journey saved and displayed the URL but failed because the external anchor was exposed as a button rather than a link. In isolated `/private/tmp/provena-slack-scheduling-link`, the external-property renderer now announces the anchor as a link, with focused UI assertions for scheduling and job-description URLs (11/11 passed); independent reviewer found no actionable issue. Full pinned `pnpm check`, commit/push and fresh exact-head CI later completed; see the latest result above. Keep all merges paused, including retargets, and do not duplicate the #577 fixture fix.

### September 28 real-workspace synthetic Members readback

Through the running local Provena UI, the no-headline Role's **Outreach → Members** table (the stored-candidate projection, unlike the fixture-backed Candidates tab) shows the exact synthetic person with `Replied` and `Passed Sep 28 · too senior.` after the real Slack Pass decision. Its link opened that person's Triage thread, where the client Pass banner remained. The main-profile Role's Members table likewise shows its exact person as `Replied` and `Approved Sep 28.`; its link returns to the approved Triage thread containing the client-written reply. Roles home separately shows one submitted candidate for the Pass Role and one client approval for the Approve Role. This was read-only, with no sending provider, Slack message or email action. The browser was returned to the approved main-profile Triage thread.

### September 28 #615 final-head Database CI

Final pushed head `6f21fb0170d433d381ba270f073d4e4ac2851bec` of draft #615 passed Database foundation in 20m27s (run `36472408265`), including the corrected 258-migration/schema-head pgTAP assertions, drift/recovery, workflow smoke and Slack decision acceptance. Verify run `36472408452` is still pending; its browser result and visual artifact remain unproven. Full local check and independent reviews remain green. Keep draft/merge pause/hosted gate.

### September 28 real-workspace synthetic task UI check

On the unchanged owner-only local app (`127.0.0.1:3140`), the synthetic no-headline Pass follow-up was dismissed through the visible Tasks UI: open count fell 2→1 and the item appeared under Dismissed this week. Its visible Restore action returned the count to 2, and a full `/tasks` navigation retained both open tasks. The main-profile intro task was untouched. This is reversible local task persistence, with no Slack, email, hosted or merge action.

### September 28 #615 final-head local check

Draft #615 now also includes reviewed UI cleanup `6f21fb017` so the persisted scheduling-link input receives mutually exclusive controlled/default props. Focused Role-overview Vitest passed 10/10, and the **complete final branch** passed pinned Node 24.19 `pnpm check`: 2,960 web tests, 758 workflows, static/type/schema/architecture guards and both production builds. The new commit was pushed; exact-head CI needs to finish again. No running local rig, hosted setting or merge changed.

### September 28 #615 CI correction

Draft #615 now has reviewed test-only follow-up `2af189dab4bf87fff3060f48ed9a4cdf24d1278e` on its branch. The first exact-head Database foundation run applied all 258 migrations and passed the new Role command suite, but five schema-inventory assertions in three older pgTAP files still expected 257 / head `20260928010000`. Those assertions now expect count 258 and head `20260928020000`, while the recorded runtime floor remains `20260928010000`; independent review found no missed head assertion. The new exact-head Database foundation run is pending, and the prior-head Verify run was still in repository checks at this checkpoint. Keep the PR draft and every merge paused; do not treat the first failed Database job as a migration failure.

### September 28 owner-only real-workspace decision checkpoint

**Draft #615 ready for CI:** The missing-scheduling-link recovery fix is committed as `b44c58924b30d53c16b00e2d76bd9e9434aa83f9` in clean separate worktree `/private/tmp/provena-slack-scheduling-link`, pushed as [draft #615](https://github.com/provena-eng/provena-os/pull/615) directly on #614 exact `5d971207c`. GitHub confirms open/draft/mergeable and intended base/head. Final `pnpm check` passed (2,960 web, 758 workflows, both builds and repository guards), private exact-file 258-migration replay and focused pgTAP 36/36 passed, independent final review cleared it. Exact-head CI, including the new browser journey and screenshot artifact, is pending. No merge, patch to running QA, hosted activation or real email; coordinate the shared migration before integration and keep the owner's merge pause.

PRO-293 received a brief Sep-28 progress comment (`c5cbd999-ef07-4326-a5a3-19266a8f7797`) summarizing the owner-only live decisions/reply, correction evidence, #615 and open staging gate. Linear attached the PR automatically. Keep HG-4 Backlog/uncompleted until its own checklist and owner-only staging step are actually satisfied.

**Missing-link fix in progress:** Separate worktree `/private/tmp/provena-slack-scheduling-link` on `fix/slack-scheduling-link-recovery` starts at draft #614 exact `5d971207c`. It adds protected, audited CAS scheduling-URL update migration `20260928020000`, narrow application/database/Server Action plumbing, and a persisted Role overview edit; the phase-3 browser case follows the banner through save and back to a prefilled intro, capturing a synthetic screenshot. The new web minimum schema revision advances to `20260928020000` while the migration's recorded minimum remains `20260928010000`, so database-first rollout preserves the old web. Fresh disposable 56614 replay passed all 258 migrations and the affected pgTAP suite 36/36, then that container was removed. Independent reviewer found no blocker. First full check exposed only the expected Server Action authorization-inventory omission after other web tests 2,959 and workflows 758 passed; corrected inventory and final full check are pending. Nothing committed/pushed/merged or installed on running QA/hosted environments.

**#614 CI result:** Database foundation passed at exact head `5d971207c`; Verify passed 16/17 Slack browser cases and failed only the inherited phase-2 `thread_edit: payload_invalid` fixture already repaired on paused predecessor #577. PR body updated with this evidence. Keep #614 draft and stacked; no merge/retarget until the owner resumes the train, then restack in order and rerun exact-head CI. The unrelated new missing-scheduling-link recovery fix is in a separate uncommitted worktree.

**Latest continuation:** The owner authorized continued QA. In the live local Provena UI, the synthetic main-profile Triage thread still showed the client-written post-approval Slack reply after fresh navigation. The CPL recorded Approve→Pass before intro with a labelled QA correction, and Tasks replaced the intro task with a Passed task. After a full reload the correction and reply remained visible. A second Pass→Approve correction restored the intro composer and intro task. The original client Approve banner and message remain historical evidence; the current correction line names Approve. The bounded read-only private database helper shows the main submission `approved`, its immutable original `client`/`approve` decision intact, the second Company's `client`/`pass` intact, and inbox 36 succeeded / 2 pending on the older running #602 worker. No intro email, hosted activation, merge, or patch to that running worker occurred. Draft #614 Database foundation passed; Verify still runs browser tests. Real-workspace Slack reply edit/delete, final-code automatic trio membership, owner-only staging intro and ordered release remain open.

A later targeted read-only Slack API call against only that synthetic approved card root confirmed the provider now shows Approved with zero action buttons; the four-message thread still includes the exact client-written QA reply, with no extra page. The bounded helper printed only status/count flags and no credential or full thread text. This supplies live provider readback after both CPL corrections. The #614 CI paragraph above supersedes the earlier pending note.

Exact read-only private SQL found immutable original `client/approve`, correction decisions `[pass, approve]` ordered by submission lock version, and current submission `approved`; no note text was printed. This is the durable correction sequence underlying the UI/task/card readbacks.

**New HG-4 gap:** The live Triage no-scheduling-link banner opened the stored Role overview, which showed `Scheduling link: Not provided` with no edit control. The latest draft #614 also sets the persisted scheduling property `editable: false`; fixture edit UI has no save command. Thus the HG-4 add-link→prefilled-composer recovery leg cannot be completed by a Member in the current UI, even though the missing-link banner itself works. A protected post-create Role scheduling update needs an append-only migration plus application/web path and isolated verification; scope it on a separate worktree above #614, keep shared migration integration coordinated and all merges paused. No synthetic Role data or email changed during this finding.

The regular Provena workspace test still runs only on the isolated local app at `127.0.0.1:3140`, private database 56512, and narrow signed callback gateway 56516; hosted Slack and all merges remain paused. A fresh signed URL-challenge probe returned the challenge through the live gateway. In the Provena UI, the main-profile synthetic Company's private `#provena-connect-app-qa` remains connected with its actual posted approval card and Triage transcript. The second synthetic Company was connected through the Provena **Connect Slack** UI by creating private `#provena-connect-pass-qa` and inviting only the owner-controlled Thar Test address. Provena shows the invitation sent and holds that Company's already-submitted no-headline card as `awaiting_delivery` until Thar Test joins. No real client, candidate, or intro email was used. The original no-profile submission remains separately held for its own Company.

The user has the two exact owner-only actions: click **Approve intro** on `HG602 Synthetic Candidate main-profile` in the first channel, and accept the second channel's Thar Test invitation. After those actions, verify the signed callback inbox, append-only decision, updated Slack card, Triage/Tasks and held-card delivery before asking for any Pass click. The in-app Browser automatic review refused opening even an exact `app.slack.com/client/...` channel because Slack redirects through the broad multi-workspace origin; it explicitly forbade an alternate browser surface or indirect execution. Owner permission to drive the UI did not override that automatic rejection. Do not fabricate a Slack decision through an API; the owner must perform those exact interactive Slack actions. Local Provena UI remains drivable by the agent.

The user also explicitly directed that Thar, Hayk and Shivam belong to every client channel. The second channel's exact ID `C0C51E9RRU2`, name, privacy, and regular Provena team were checked before a targeted owner-approved backfill. Only those three exact internal accounts were invited to this synthetic pending channel, and a second `conversations.members` readback verified all three. No broad member search or other channel was touched. Its external Thar Test invitation is still pending; internal membership alone does not deliver the held card.

The six real signed `member_joined_channel`/`message:channel_join` callbacks from that trio first appeared pending, then the running registered worker processed all six. Isolated inbox readback is now `succeeded=24`, pending zero; the first card is still `pending` without a decision, and the second remains `awaiting_delivery` until external acceptance. A private 0600 read-only status helper at `/private/tmp/provena-slack-real-connect-tools/read-owner-decision-state.cjs` checks those synthetic Company, decision, transcript and inbox states without printing credentials or message text.

**Later live result:** The owner clicked Approve on the first real Slack card as Thar Test. The signed interaction stored `submission.status=approved`, exactly one client `approve` decision, and an open `post_approval_intro` task. Fresh local Provena Triage UI displayed the persisted Slack acknowledgement, “Approved by thardapower,” the owner's note, and the intro composer; Tasks UI displayed the matching send-intro row. The owner then accepted the second Slack Connect invitation. Targeted Slack channel info confirmed private/external shared, no pending share, one remote QA team; the signed callbacks marked the channel connected with verified bot, and the registered outbox released its held card. The second submission is now `pending`, has one transcript chunk and a real Slack card permalink in Provena Triage. Targeted read-only Slack card checks found the first card root static with zero action buttons and the second exact root with `submission.approve.v1` and `submission.pass.v1`. No intro was sent. The owner has been asked to press **Pass** on the second synthetic card with a reason; decision/task/thread readback is next. The third no-profile Company's held card remains separate. All merges and hosted activation stay paused.

**Pass result:** The owner pressed Pass with two reasons and a note on the second regular-Provena synthetic card. The signed interaction stored `submission.status=passed` with exactly one client `pass` decision. Fresh Provena Triage UI shows “Passed by thardapower,” the two reasons and note, and the bot's “Passed. Thank you, the reason is recorded.” acknowledgement in the Slack thread. Tasks UI now shows the Passed follow-up as well as the first card's send-intro task. Targeted Slack read of the exact second card root confirms zero action buttons and two thread replies. The owner clarified that they want to know whether **client-written Slack thread replies** persist after approval; sandbox edit/delete/reply proof exists, but no client-written reply has yet been received on this regular-workspace card. The owner has been asked to post exact harmless `QA reply after approval` as Thar Test in the first approved card's thread. Verify its signed inbox event, persisted message and Triage reload; then test edit/delete if the owner agrees. No intro email, hosted activation or merge occurred.

Read-only relational follow-up also confirmed main-profile `client_approved` and no pass feedback, versus no-headline `client_passed` and exactly one `client_pass` Feedback Event; each has exactly one decision and one appropriate open operator task. This is actual private product persistence, not only UI copy.

**Client-written post-approval reply proved:** Thar Test posted exact `QA reply after approval` into the approved main-profile Slack card's thread in the ordinary Provena workspace. A signed `message` callback succeeded. Fresh local Provena Triage UI showed the author `thardapower` and text under **Slack thread**, and a full page reload retained it. Read-only SQL found exactly one matching inbound `external_user` message, not edited or deleted, in the submission's linked `slack_conversation_id` `8f3665d8-4c42-4041-827f-c1db07992ade` alongside the two outbound bot messages. The Triage email conversation ID is different; querying it for the Slack message returns zero by design. Approval and Pass decisions remain intact. This proves ordinary-workspace client replies after approval are durably captured. Real-workspace edit/delete has not been run in this channel; the HG-3 sandbox already captured both. No intro email was sent.

**Live callback defect under repair:** Slack emits `message:message_changed` when Provena edits an approval card root to its static decision state. Both ordinary-workspace card roots (`1790579100.924819`, `1790615520.843459`) generated signed callbacks that retry as `slack_revision_original_missing`; read-only event metadata shows `message.ts=thread_ts` and the bot ID, while the card root is tracked on `app.submissions`, not as an `app.messages` reply. This does not affect the saved decisions, bot acknowledgements, or the client-written reply, but would leave noisy dead letters. Separate worktree `/private/tmp/provena-slack-root-edit-fix`, branch `fix/slack-card-root-edit-inbox`, based on draft #612 `0dfebbd32`, adds an early informational result only for a non-deleted root edit and a focused exact-shape workflow test. Focused thread-capture tests 9/9 and formatting passed; independent reviewer found no blocker. Full pinned Node 24 check is running. Do not patch the running QA service or clear its historical inbox rows; after ordered release the new worker will settle retries if still eligible, while old dead letters need deliberate operator treatment. No migration, shared registration, hosted config or merge changed.

**Fix prepared for review:** The independent reviewer found no blocker. The first full check reached five unrelated web timing failures under default parallelism; all four affected web files passed 120/120 in a serial rerun. A clean full Node 24 check with `VITEST_MAX_WORKERS=2` then passed 2,956 web tests, 758 workflow tests, all static/type checks and both production builds. Commit `5d971207c` is pushed as [draft #614](https://github.com/provena-eng/provena-os/pull/614), stacked directly on #612's exact `0dfebbd32` head. GitHub reports open/draft/mergeable; exact-head Verify and Database foundation are running. No merge, running-QA patch or hosted activation occurred. The old private inbox retries remain evidence until the fixed worker is safely run; do not mutate or delete them merely to make QA counts green.

CI update: draft #614's exact-head Database foundation passed in 17m43s. Verify remains in progress; compare its browser result with the inherited phase-2 `thread_edit` fixture failure already repaired on paused predecessor #577. Do not merge or retarget while the owner pause applies.

Draft #607's reviewed automatic Thar/Hayk/Shivam invitation logic is not in the running #602 local app. The existing first synthetic channel was manually backfilled and membership read back earlier; future app-created channels will gain the trio only after the ordered stack is released and the exact `SLACK_CORE_MEMBER_USER_IDS` value is configured on gated workflows. The newly created second QA channel therefore has not proved automatic trio membership.

A separate final-code local rig was prepared from reviewed draft #612 head `0dfebbd32` without touching the running QA stack. Private project `/private/tmp/provena-slack-final-real-stack` replayed all 257 migrations. Docker Desktop initially published its new database/API on wildcard IPv6; only those two new containers were immediately stopped. A bounded exact-project repair at `/private/tmp/provena-slack-final-real-tools` replaced them with otherwise identical loopback-only containers, retaining stopped originals and the database volume. Read-only admission confirmed the new database has exactly 257 migrations, no Auth users and no product rows; live ports 56611/56612 now publish only on `127.0.0.1`. The new rig has no web/workflows/callback runtime or Slack provider call yet. Existing real-workspace QA and shared services remained running. Never start the stopped original containers while their wildcard publication remains configured.

### September 28 latest continuation — inactive-owner Triage QA and draft fix

Draft #612 final head `0dfebbd32` passed Database foundation. Its Slack Playwright report passed 16/17, including the new archived-Role browser case and both other phase-3 cases; the only failure is the inherited phase-2 `thread_edit` fixture `payload_invalid`, fixed on #577 but absent from this paused downstream stack. Ordered restack and fresh exact-head CI remain; merges are paused.

All merges remain paused for Shivam's staging work, and hosted Slack stays off. Fresh Chrome UI navigation to the isolated HG-3/HG-4 rig succeeded through its existing synthetic login bridge at localhost:55945/3120 (earlier notes below saying the UI was unavailable are superseded). The Company page showed connected `#provena-warp-hg2`; Triage showed the builder-first pass/correction, captured Slack edit and deletion, and the fake-intro state with Reply disabled while provider sending is off. The builder-intro state showed a fake sent intro and later candidate reply, with Submit disabled after intro. The builder-archive state showed card withdrawal and Slack acknowledgement. No real email or hosted change occurred.

That UI pass found a real mismatch: the archived builder Role's Triage still offered Submit although protected commands refuse actions once its Role or Company is inactive. Separate worktree `/private/tmp/provena-slack-archive-submit-guard`, branch `fix/slack-inactive-owner-triage`, is based on draft #609 head `b9d4abd6a`. Its reviewed, committed migration `20260928010000_hide_triage_actions_for_inactive_owner.sql` uses the exact protected owner-live guard and disables matched-thread actions and unmatched linking in the read. Web now disables decisions, relabeling, tagging, classify-again, edit-and-resend and the intro composer for the inactive owner. The parser retains already-recorded submission facts; the schema runtime floor rises to `20260928010000`, so **coordinate web and worker deployment with this migration**. It has not been integrated or applied to either running QA database. Focused web 169/169 and database 137/137 passed; a disposable port-55842 rig replayed all 257 migrations and affected pgTAP suites passed (01:51, 02:40, 63:54, 174:124). Independent review found no blocking issue. Final full pinned Node 24 `pnpm check` passed (2,956 web/757 workflows tests, both builds); draft [#612](https://github.com/provena-eng/provena-os/pull/612) is stacked on #609 at final head `0dfebbd32`; Database foundation passed and Verify failed only the inherited phase-2 `thread_edit` fixture after 16/17 Slack browser tests passed.

Read-only real-workspace QA also reconfirmed the app-created synthetic channel `C0C50560U68` contains the exact owner-approved Thar/Hayk/Shivam Slack IDs, one posted card with permalink, two held submissions, no duplicate post IDs or active leases, and real signed callbacks. Its narrow gateway returns GET 404 and unsigned POST 401. The staging bot's targeted 512×512 avatar was visually confirmed as the Provena logo on white. HG-3/HG-4 database readback has 23 Slack messages, successful edit/deletion, two fake sent intros, 53 succeeded inbox events and no active leases; seven old edit events with missing originals remain dead-lettered. Automatic future three-person provisioning is still draft #607 and requires the exact ID config on gated workflows when released. Owner walkthrough, HG-4 owner-only staging intro and coordinated merges/deployment remain open.

### September 28 exact internal membership backfill and QA CI

The owner provided exact regular-Provena Slack identities: Thar `U0BSKVAL0R2` (already known), Hayk `U0BSJ7E3MRP`, Shivam `U0BS0TQBH1V`. Targeted `users.info` verified Hayk Ghon and Shivam Suri are active non-bot users of team `T0BSJ78RXL1`; no broad user listing was used. The already-connected owner-only synthetic QA channel `C0C50560U68` (`#provena-connect-app-qa`) was verified private, externally shared and active. It lacked Hayk and Shivam. With the owner's standing instruction to add these three people to every client channel, targeted `conversations.invite` for each succeeded. A post-invite `conversations.members` readback showed all three exact Provena-side IDs present, with no pagination. Chrome Settings still reported the bot and channel Connected. No other channel, client, candidate, card, email, hosted setting, or merge changed. This is a manual backfill of the existing channel; automatic future provisioning is in draft #607 and still requires `SLACK_CORE_MEMBER_USER_IDS=U0BSKVAL0R2,U0BSJ7E3MRP,U0BS0TQBH1V` on the gated workflows runtime when deployed. Keep hosted Slack off until the release decision.

Independent [draft #610](https://github.com/provena-eng/provena-os/pull/610), exact head `7db35c0c9`, now has all exact-head CI green, including isolated Browser gate smoke, Browser smoke, Database foundation, static/unit/build checks and Verify. Its PR body records the completed result; no merge occurred.

Further read-only end-to-end audit: the isolated real-workspace database has one posted/permalinked synthetic card, two held submissions, one connected channel, zero duplicate Slack post IDs, 16 succeeded Slack inbox events and no active delivery/inbox leases. The posted submission retains a claim token by design after transcript settlement; its lease is null, transcript and permalink complete. The narrow callback gateway still returns GET 404 and unsigned POST 401. Slack's exact card thread `C0C50560U68`/`1790579100.924819` has one root Block Kit card and one reply, with no pagination. The installed regular-workspace bot's targeted profile read says custom avatar; its fetched 512×512 image was visually confirmed as the Provena logo on white. No message content or secrets were printed.

The separate isolated HG-3/HG-4 database retains 23 Slack messages, one successful edit revision and one successful deletion revision, two fake intro sends marked sent, two Introduced candidacies, 53 succeeded Slack inbox events and no active inbox/delivery/reply-send leases. Seven older `message:message_changed` events from September 26 dead-lettered as `slack_revision_original_missing`; none now has a matching recorded original, so they are retained unrecoverable-event evidence, not a currently in-flight worker. HG-3/HG-4 browser UI could not be inspected in this continuation: the Chrome session lacks that rig's synthetic login, while its IPv6-only listener answers an unauthenticated HTTP 307 to `/login`. Do not present this readback as a fresh UI gate pass. The owner walkthrough and real owner-only staging intro remain open.

### September 28 independent browser timing QA

Reviewed [draft #610](https://github.com/provena-eng/provena-os/pull/610) is based directly on `main`, branch `test/sourcing-run-failure-budget`, worktree `/private/tmp/provena-sourcing-run-failure-budget`, exact head `7db35c0c9`. It gives only the serial 11-case Sourcing Run failure-state Playwright test a 90-second aggregate budget; individual assertions retain their bounded waits. This responds to #608 Verify's three 30-second timeouts on loading skeletons. Independent review cleared it. Full pinned Node 24 `pnpm --config.verify-deps-before-run=false check` passed (2,896 web/726 workflow tests, both builds), and the exact Chromium test was discovered. Isolated CI is pending. No shared QA stack or running rig was altered. #610 is an independent test-only draft; all Slack merges and hosted activation remain paused.

Fresh Chrome UI read-only navigation also reconfirmed the owner-only local app: Triage lists three submitted synthetic candidates, with no-profile still waiting for its own Company's Slack channel; Settings reports the Provena Slack bot Connected and lists the app-created `#provena-connect-app-qa`; the connected synthetic Company's page shows that channel Connected, one external person, and a working Open in Slack link. No new card, invite, email or hosted change was made.

Opening the already-delivered main-profile candidate in Triage showed the persisted Slack thread, the Provena bot's posted card, the exact Open card in Slack permalink, and its Submitted decision state. The live QA rig has not been updated with the separate #609 held-withdrawal fix; its CI browser test proves that path on the draft head.

### September 28 exact-head CI conclusion and remaining verification

All three final draft heads have green Database foundation: #607 `8d5c656d8` (17m49s), #608 `e914f69b9` (18m13s), and #609 `b9d4abd6a` (17m17s). #607 Verify reached the Slack suite with 15 passes and only the inherited phase-2 `thread_edit: payload_invalid` timestamp-fixture failure. #609 Verify passed 234 production browser cases and 16 Slack cases, including the new held-withdrawal Playwright case (`expected`, 9.2s), with that same inherited phase-2 failure as its only Slack failure. The reviewed timestamp fix exists in paused predecessor #577; do not duplicate it on these descendant drafts before the ordered restack. #608 Verify stopped before Slack on an unrelated Sourcing Run test that timed out during an 11-case loop; all three failure screenshots show loading placeholders after reload. #609's production suite passing supports a timing failure, but that remains an inference. All PR descriptions now report these limits. Merges and hosted activation remain paused. The running QA rig was not edited.

### September 28 continuation — current draft stack and local QA

All merges and hosted Slack activation remain paused. The owner-only real Slack Connect test has a connected app-created Company channel, a delivered synthetic approval card, and a persisted Triage transcript/permalink. A second synthetic Company's submission is held for its own unconnected channel. UI-driven QA also submitted the no-profile synthetic candidate with a nonempty manual note; it is held for its unconnected Company, so it is no longer open. The two-to-three-sentence note rule applies to AI drafts, while manual notes require nonempty text. No real candidate, intro email, new invitation, or new Slack message was used for these checks.

Draft [#607](https://github.com/provena-eng/provena-os/pull/607) is now at `8d5c656d8` on `feat/slack-core-member-provision`. Its earlier Verify run exposed a test-runner omission: the provider-free Slack journey did not pass the newly required three core member IDs, so six provisioning cases failed closed. A reviewed fixture-only correction passes three distinct synthetic IDs. A later official-Slack-doc check found Enterprise user IDs may start with `W`; the new config and worker guard now accept `U` or `W`, consistent with the existing inbox ID validator. Focused config 89/89 and provisioning 23/23 passed; the final full pinned Node 24 check passed (2,953 web/757 workflow tests, both builds). Exact-head Database foundation passed in 17m49s; Verify remains in progress. Draft [#608](https://github.com/provena-eng/provena-os/pull/608) was rebased onto that head and force-with-lease pushed at `e914f69b9`, with only the reviewed native-link accessibility fix. Its exact-head Database foundation passed in 18m13s; Verify remains in progress. Neither branch was merged.

Live Triage inspection found that Withdraw was absent from a held submission even though `private.withdraw_submission` accepts held, posting, and pending states. Reviewed [draft #609](https://github.com/provena-eng/provena-os/pull/609), branch `fix/slack-held-submission-withdraw`, is stacked on #608 at `b9d4abd6a` in `/private/tmp/provena-slack-held-withdraw`. It exposes Withdraw during held/posting/pending, with truthful pre-posting confirmation copy and exact-lock action tests. A second independently reviewed Playwright case drives held withdrawal through Triage, the protected command, database readback and reload with synthetic fixtures. Focused 8/8, Playwright test discovery and the final exact-head full pinned Node 24 check passed (2,954 web/757 workflow tests, both builds). Exact-head Database foundation passed in 17m17s; Verify/browser execution is pending. The running QA worktree remains unchanged because automatic approval review rejected editing it for an after-fix browser screenshot under the running-QA restriction. Exact Hayk/Shivam Slack IDs are still needed for targeted membership backfill and live trio verification; do not enumerate users broadly or invite guessed identities.

### Private real-workspace verification rig — September 28

Latest accessibility QA: Chrome's local Triage page showed a Base UI console warning on the held submission's Open Company page action: an anchor was configured with button semantics. Separate worktree `/private/tmp/provena-slack-banner-a11y`, branch `fix/slack-submission-banner-link`, contains the native Next.js link/style fix at `418734e30baf508b7ffd1c34cc43dc6ef8080beb`. Independent review clear; focused banner tests 7/7 and full pinned Node 24 `pnpm --config.verify-deps-before-run=false check` passed (2,953 web/756 workflow tests, both builds). [Draft PR #608](https://github.com/provena-eng/provena-os/pull/608) is stacked directly on #607. Both #607 and #608 exact-head Database foundation jobs are green; #607 Verify is in browser tests and #608 Verify is in repository checks. Automatic review refused applying the fix to the running real QA worktree for an after screenshot under the running-QA restriction; no such edit was made. The before warning and after native-link role are proved by the observed browser warning and focused test, respectively. Every merge and hosted activation remains paused.

Latest local UI and gateway check: Chrome still shows the connected synthetic main-profile Company and the delivered card's persisted Slack transcript/permalink after navigation. Settings reports the Provena Slack bot Connected and lists exactly that Company's channel. The separate no-headline Company's detail shows no channel; its Connect dialog was opened and cancelled without creating one, while its submitted card remains held for its own channel. The local callback gateway on port 56516 refused GET with 404 and unsigned POST with 401; the web app on 3140 responded. No Slack invitation or message was sent in this check. Draft #607 exact-head Database foundation and Verify are still running; merges and hosted activation remain paused.

Fresh Triage navigation with Show closed listed exactly the two submitted synthetic candidates and the still-open no-profile candidate. The no-headline submission continued to say it was waiting for its own Company to join Slack, with an Open Company page link and no premature retry. The Tasks page showed its truthful empty state because no client decision, failed delivery, or due chase exists in this owner-only rig. No mutation was made.

Actual Slack Connect capability is proved: read-only `conversations.info` on hand-created private `provena-connect-qa` (`C0C4PNT7FC3`) reports `is_shared=true`, `is_ext_shared=true`, remote team IDs exactly `[T0C4XSX864R]` (Provena Connect QA), pending=false and bot member=true. The owner accepted its two invitations. Separately, after explicit approval of an additional owner-only invite, the isolated Provena web app's Connect dialog created private `provena-connect-app-qa` for synthetic Company main-profile and invited only `thardapower@gmail.com`. Browser showed "Invitation sent" and "Waiting" with cards held. Isolated DB readback: request `created`, exact invitee boolean true, channel `C0C50560U68`, `pending`/`sent`, and Slack API confirms exact channel name, private=true, bot member=true, shared=false pending acceptance. The owner was asked to accept this second invitation into Provena Connect QA. This is the first actual Provena web-app provisioning proof; no candidate card or real intro was sent. The owner also has instructions to set the two staged app callback URLs; no confirmation of that setting yet.

The owner then confirmed both Events and Interactivity callback URLs are set. Their screenshot shows Event Subscriptions On, exact tunnel Request URL Verified and Save Changes disabled because saved. The original `/private/tmp/provena-staging-slack-app-bootstrap.json` had no `settings.event_subscriptions` at creation: it set only the ten scopes and disabled Interactivity. Thus the staging app may have zero bot events despite a verified URL; one bot-authored synthetic QA ping was accepted by Slack in the hand-created shared channel but produced no inbox row, which by itself is inconclusive because app-authored messages may be suppressed. The owner was given the exact twelve checked bot events from `packages/integrations/src/slack/manifest.yaml` to add under Subscribe to bot events, then save. No event-list confirmation or real inbound callback yet. Do not claim Events fully configured merely because the URL is verified. The app-created second channel still needs its separate owner-only acceptance.

The owner subsequently reported that all twelve bot events were saved. The local Company page was opened in the owner's Chrome via the synthetic login bridge and left open as a deliverable tab at `http://127.0.0.1:3140/companies/matched-4d6efb28-7335-4b70-9995-a7bbf40ee5e0`, showing app-created `#provena-connect-app-qa` Waiting and the exact owner-only invitation. This is the same private app the agent had driven through the in-app Browser, not a hosted deploy. The second channel acceptance and an actual inbound callback are still pending verification.

Both are now proved: Slack API on the app-created private channel reports shared=true, remote team IDs exactly `[T0C4XSX864R]`, and bot member=true. Real signed callbacks reached the isolated inbox: `shared_channel_invite_accepted` and `member_joined_channel` each settled `succeeded/applied`; `channel_shared`, approval and system-message events settled `succeeded/informational`. `app.slack_channels` is `connected`, invite `accepted`, remote QA team set, client joined. The Company card in Chrome updated automatically from Waiting to Connected, with one client-side person and an Open in Slack link. A clearly labelled synthetic bot ping in the first shared channel was accepted by Slack but did not produce an inbox row, consistent with own-bot event suppression; this is irrelevant now that real invitation/member callbacks proved delivery. Chrome Triage selected the wholly synthetic main-profile candidate and prepared, but did not yet submit, a two-sentence synthetic note; AI draft is unavailable without a key, and manual note editing works.

New product finding: the app-created private channel has only bot `U0C4XLCUD5F` and external Thar Test `U0C4UA1R4UW`. The owner work account `U0BSKVAL0R2` is present in the hand-created first channel but absent from the app-created channel, so the owner cannot see the latter in regular Slack and its Company-card Open in Slack link is not useful to that account. The local Provena CPL is fixture Member `SLK-602 Synthetic CPL`, with no Slack user mapping to the owner's work account. The checked V1 provisioning contract adds the bot and client but no CPL, and the manifest deliberately omitted `users:read.email`; there is no safe automatic email-to-Slack mapping today. The owner asked whether the CPL should be in the channel. Channel-specific approval to manually add only the owner work account is pending; automatic review rejected the first add because earlier owner approvals named other channels. Treat automatic CPL membership as a product gap/design decision, not as already implemented.

Follow-up after scoped owner approvals: Slack Browser still refused the exact QA workspace because it redirects to broad `app.slack.com`, and refused the exact staging app Events URL on `api.slack.com` because that origin could expose developer credentials. Do not route around either refusal. The owner was asked to accept the two invitations and enter the two callback URLs directly. The same ngrok hostname and narrow gateway were restarted, and its signed challenge again returned 200; private Inngest was restarted on 8388/8389. Keep them live only while the manual callback handoff is in progress. The callback URL given to the owner is `https://tightly-container-aviation.ngrok-free.dev/api/slack/events`, for both Events and Interactivity on kept app `A0C4PFS3V61`. No callback setting or external membership is confirmed yet.

Latest September 28 checkpoint: the owner approved two narrowly scoped invitations and local use of the kept staging app's bot token/signing secret. Only `thardapower@gmail.com` was invited to the temporary Provena Connect QA workspace and to private `provena-connect-qa` through Slack Connect; the latter used Slack's "Only post" permission after automatic review rejected the broader default. Both invitations await acceptance. A fresh owner-controlled Thar Test sign-in code was entered successfully, but automatic browser review then blocked opening the QA workspace because access to all `app.slack.com` could expose other workspaces. It separately blocked staging app settings navigation on `api.slack.com` as broader than the approved credential controls. Do not work around either rejection; obtain scoped approval or a safer supported route. The owner approved a narrow tunnel, tested on `https://tightly-container-aviation.ngrok-free.dev` into localhost-only gateway 56516 and web 3140. Public GET returned 404; unsigned, bad-HMAC and stale signed POSTs returned 401; and a synthetic real-HMAC URL challenge returned 200 with the expected body. A separate synthetic signed event returned 202 and its isolated `app.webhook_inbox` row reached `succeeded` through the registered worker; it created one disconnected global Slack connection row, zero channels and zero channel requests. The kept staging app's actual Events/Interactivity settings remain OFF/empty, so no real Slack callback has fired. Local web/workflows 3140/3143 and login 56515 remain running; the pinned Inngest on loopback 8388/8389 and public gateway/tunnel were stopped cleanly after testing while access is pending. Restart the private worker and tunnel with a newly observed ngrok Host before setting Slack callback URLs; do not assume the old URL persists. The two Slack credentials exist only in a private 0600 local file; never print, paste or commit them. No hosted activation, real card, email, merge or retarget occurred. Next: finish remote-account invitation acceptance and scoped callback registration, then exercise an actual event, application-created channel and synthetic card only if membership and controls permit.

New separate unmerged worktree `/private/tmp/provena-slack-real-connect-local` is based on reviewed #602 head `827e002b51f9d78747c7553020f7c680b0a4f629`. Fresh Supabase project `provena-slack-real-connect` on API 56511/DB 56512 has all 256 migrations through `20260926010000`, mail/external Auth off, and loopback-only publications after guarded repair of only this project's DB/Kong containers; stopped originals are retained. Three synthetic Company/Role/Candidate and Auth fixtures now exist, with zero Slack connections/channels and zero provider calls. The clean #602 head and then a four-file local/test-only port admission diff each passed full pinned Node 24 `pnpm check`; an independent reviewer cleared that diff. Browser on private web 3140/synthetic login 56515 verified Triage, Companies, the Connect dialog's blank-invitee refusal and zero DB writes; unsigned callback and GET refused. A localhost-only gateway passed wrong-path/unsigned/wrong-Host refusals and one synthetic signed URL verification, then was stopped. The private web/login services were stopped for the final green check; database remains up. Local guard/fixture/gateway helpers are in `/private/tmp/provena-slack-real-connect-tools` and are uncommitted. The four config changes were committed locally as `2afecfd64` on the separate branch, without push, PR or merge. Fake-credential workflows on 3143 returned a healthy dev Inngest registration with 54 functions, then were stopped. Prior shared/HG stacks remain unchanged. This paragraph is the initial rig checkpoint; the latest state is recorded above. Merges/retargets and hosted activation remain paused.

### Real-workspace Slack Connect rehearsal — September 28

Owner asked to exercise the regular Provena Slack workspace before staging and approved creating a temporary owner-controlled normal remote workspace. Created `Provena Connect QA` (`T0C4XSX864R`) with synthetic display name `Provena QA Owner`; disabled `@useprovena.ai` auto-join, invited nobody, and selected Continue with Free. Slack Admin currently reports `Slack Pro Trial`, with no payment/card entered. In regular Provena (`T0BSJ78RXL1`) created private `provena-connect-qa` (`C0C4PNT7FC3`), initially owner-only, then added only the installed `Provena (Staging)` bot; Slack's channel system message confirms Provena joined. No test card or real client is present. A same-email external invite lookup for the owner work address returned no result because it is already an internal channel member. This paragraph is the initial workspace checkpoint; the latest invitation and rig state is recorded above. Existing HG34/profile QA services, databases, sandbox callbacks and hosted gates are unchanged. Official Slack guidance says ordinary Slack Connect channels require paid plans on both sides; the QA workspace currently has a Pro Trial. Merges remain paused.

### Slack icon asset ready — September 28

The checked `apps/web/public/brand/provena-logo.png` is 462×540 and Slack refuses it because app icons must be square between 512 and 2000 pixels per side. A transparent, square 1254×1254 variant derived with the built-in image editing tool is saved at `docs/plans/slack/handoff/provena-slack-icon.png`; the original remains unchanged. The variant was visually inspected and file metadata confirms PNG/RGBA, square dimensions and alpha. The staging app icon has not yet been uploaded; the supported browser file-upload control is unavailable in this session. Use the new file in Slack Basic Information → Display Information → Add App Icon, then verify the rendered bot avatar. Callbacks and hosted gates remain off.

### Provena staging duplicate removed — September 28

With the owner's explicit approval, deleted only the accidental, uninstalled, zero-user `Provena (Staging)` duplicate `A0C4UEK5FV0`. Slack's app list now has the kept staging app `A0C4PFS3V61` and the separate `Provena (spike)` app; the kept app still shows `Installed App Settings` and `Reinstall to Provena`. Its Events and Interactivity callbacks remain off from the prior verification. No token was read or stored; no hosted gate, client invitation, real message, merge or deployment changed. The next staging step still awaits Shivam's stable staging origin and separate release approvals.

### Provena staging app installed — September 28

Shivam granted the owner work account workspace-admin access. The kept regular-workspace `Provena (Staging)` app `A0C4PFS3V61` was installed into Provena (`T0BSJ78RXL1`) through Slack OAuth consent; the app page now says `Installed App Settings` and offers `Reinstall to Provena`. The installed app was rechecked: Event Subscriptions is off with an empty Request URL, and Interactivity & Shortcuts is off with empty URL fields. OAuth tokens now exist in Slack, but none was read, copied, logged or stored. The accidental uninstalled duplicate `A0C4UEK5FV0` remains for later owner-approved permanent deletion. No callback, hosted gate, client invite, real message, merge or deployment changed. Next after Shivam supplies a stable staging endpoint: securely configure environment-scoped credentials and callbacks, then separately authorize hosted activation and live testing. The logo upload still needs completion.

### Superseded: regular Provena staging app checkpoint — September 27

The owner work-account Slack sign-in succeeded in `provenahq.slack.com` (`T0BSJ78RXL1`). Two attempts at Slack's combined Create and Install action created two `Provena (Staging)` app records even though each reported "Installation was not completed": keep the first app `A0C4PFS3V61`; the accidental duplicate is `A0C4UEK5FV0`. Both Install App pages still offer "Install to Provena" and say OAuth tokens will be generated only after installation. The kept app's Event Subscriptions switch is off with an empty Request URL, and Interactivity is off with empty URL inputs. A direct install of the duplicate returned Slack's explicit admin-permission screen: the 10-scope manifest includes `conversations.connect:manage`, which Slack permits only a workspace owner/admin to install. The signed-in work account is not an admin. No app is installed, no bot token was issued/read, no callback or interactivity URL was added, no hosted gate was enabled, no real client was contacted, and merges remain paused. The duplicate is uninstalled with zero authorized users; its irreversible Delete App confirmation was cancelled. Next: have a Provena workspace owner/admin install the kept app from its Install App page, then arrange permanent cleanup of the duplicate with owner approval. Only after Shivam provides a stable staging origin should callbacks, environment secrets, and hosted activation be considered under their existing separate approvals. Do not request another owner sign-in code merely to repeat a non-admin install.

### Sourced-profile live verification in progress — September 26

Superseded September27 sign-in checkpoint: Regular workspace URL provenahq.slack.com identified from existing native Slack UI, teamT0BSJ78RXL1. Browser does not share nativeSlack login; Google chooser for ownerworkaccount demandedpassword, so used SlackemailOTPwithoutaccessinginbox. FirstOTPexpired perowner; owner explicitlyrequestedfreshcode. Recaptcha passed and Slack acknowledged replacement code sent to tharsihan@useprovena.ai. Browser remains on six-digitcode entry; ownercode handoff pending. No code printed/saved; no stagingSlackapp created/installed, callbackregistered, tokenread, hostedgatechanged, clientinvite, mergeorpatch. BootstrapJSON at /private/tmp/provena-staging-slack-app-bootstrap.json remainsready(0600,10reviewedscopes,noURL/disabledinteraction). Whenownerreturns, useonlyfreshcode and recheckbrowser tabs; ifcleaned or expired requestanothercode, neveruseold.

Regular Slack workspace URL discovered from nativeSlack visible permalink metadata: https://provenahq.slack.com (workspaceT0BSJ78RXL1). User confirmed tharsihan@useprovena.ai is a member and requested discovery/setup. BrowserGooglelogin requiredpassword, so no password/inbox accessed; switchedtonarrowSlackemailOTP. Recaptcha checkbox passed; Slack confirmed one code sent to ownerworkaddress. Await onlynewest six-character code handoff; neverrecordcode. Stagingbootstrapmanifest remains /private/tmp/provena-staging-slack-app-bootstrap.json (exact10reviewedscopes, appProvena(Staging), botProvena, no callbacks/interactivity). Noappcreation/installation/tokenextraction/hostedactivation/clientinvite/merge yet; Spikeexistingapp unchanged.

Staging Slack app preparation authorized September26. Regular native Slack workspace Provena identified as T0BSJ78RXL1; browser currently authenticated only to sandbox workspaces, so regular workspace URL/sign-in is pending owner handoff. Prepared /private/tmp/provena-staging-slack-app-bootstrap.json (no secrets, mode0600) with appname Provena(Staging), botname Provena, exact10 reviewed production-manifest scopes, no Events callbackURL, interactivitydisabled. Appcreationmanifestform prepared; no finalcreate/install/token action, hostedgateactivation, clientinvitation, merge, deployment or Spikecallback change occurred. Ownerasked meaningofrelease step4: environment-specific Slackbot/signingsecrets and HTTPS callback registration plus explicit Slackgate activation on web/workflows and hostedwalkthrough; AIdrafting and intro-email gates are separate, and realintro drill remainsowner-only. Finalcallbackregistration awaits stabledeployedstagingendpoint fromShivam.

Staging/client-pilot distinction verified September26: Provena(spike) is a real Slack app installed in the Provena Spike developer sandbox, currently serving approved local test callbacks; it is not the injected fake Slack port. Official Slack sandbox limits allow Slack Connect only between sandboxes (https://docs.slack.dev/tools/developer-sandboxes/). A real-client pilot therefore needs a normal Provena Slack workspace installation and appropriate Connect capability; renaming the sandbox app or deploying Provena code does not remove this restriction. The checked production manifest packages/integrations/src/slack/manifest.yaml already names app/bot Provena, and ADR0004 uses only the Provena-side installation, no client app installation/OAuth. Staging still needs final stack exact-head green CI, deployed migrations/workers, environment-scoped real Slack app secrets and stable signed callback URLs, explicit hosted gate activation and actual hosted walkthrough; owner-only HG4 real email and first-client decision remain separate. No hosted configuration, app installation or client invitation changed during this audit; merges remain paused. Sandbox icon upload was not completed because supported file-upload/native picker access was unavailable.

LIVE VERIFICATION COMPLETE for the new sourced profile note/header followup (local/provider-free application paths plus real Slack visual preview): main-profile, no-headline and no-profile all passed normal browser submission, registered fake delivery and duplicate checks; submitted states/transcripts survive reload. Main generated note consumed grounded employer/school facts and keeps draft lineage; handwritten fallbacks have no draft lineage; missing profile visibly refuses auto drafting; missing headline remains null. Newer profile cannot rewrite the frozen delivered main card; duplicate has zero posts. Obsolete no-headline draft cancelled without changing handwritten text. Reviewed local tooling HEAD5f1e72832 is clean; runtime application pin64ed6a0dc remains unchanged. Protected exact withdrawal retired old fake-collision attempt076fd997... without altering its cached effect; new browser-created no-profile attemptd8c7ce0e... delivery+replay passed with isolated fake receipts. Old attempt/audit retained, never reset or fabricated. Real Slack sandbox preview1790457876.282209 visibly renders exact headline/note, labelled noninteractive synthetic/no-email; no callback changes. New owner web127.0.0.1:3130 session43412, synthetic login56415 session68222; own DB56412/API56411 publish127only and all256migrations remain. Existing owner HG34app3120/services/sharedstacks unchanged. Canonical draft602 remains clean827e002b5, Database foundation passed; Verify has273browserpasses/one known predecessor thread_edit payload_invalid failure. Fixes6ee511b33/cfed9690b already exist on577; no duplicate patch, retarget, ancestry merge, PR merge or hosted activation while pause applies. Real AI and real email were not invoked by this verification; owner staging email gate and final merged-head verification remain outstanding.

Additional live QA: generated main note preserves source_draft_id; both manual notes have null source_draft_id. Late execution of no-headline pending draft through the registered fake worker cancelled the obsolete job, produced no draft and left the handwritten submission exactly unchanged. Generic success-only helper refused its expected-success assertion on that terminal path; database readback proves the intended cancellation. Main and missing-headline delivered states/transcripts survive browser reload. Clean no-profile recovery will use reviewed normal protected withdrawal plus fresh UI submission; never mutate historical provider effect receipts.

Live verification update: synthetic Auth timestamp repair and private Next dev cache restart resolved startup; app at 127.0.0.1:3130 and login56415 now work. Three live browser Submit cases saved: main sourced-profile fake-generated note (registered draft replay calls=1), missing-headline handwritten note, and no-profile handwritten note after explicit grounding refusal. Main registered delivery completed, transcript visible after browser reload; a newer immutable profile and registered duplicate yielded zero posts and preserved the original frozen header. Missing-headline registered delivery/replay passed with headline null. A first no-profile fake delivery hit inherited default fake timestamp collision and remains posting; do not blindly replay or rewrite its provider-effect history. Reviewed local helper e61f5f6f8 isolates receipts and records original lost-call receipt honestly. One labelled noninteractive synthetic preview posted to the approved Slack sandbox and real browser DOM confirmed exact sourced headline/note, no approval controls; callbacks unchanged. PR602 Verify completed red on the known thread_edit payload_invalid inherited browser fixture (already fixed in predecessor577; no paused restack/duplicate patch); Database foundation passed. All merges remain paused.

Live verification checkpoint: isolated database/Kong port repair passed; both publish only 127.0.0.1 and retain all 256 migrations. Original containers remain stopped for rollback, without deleting volumes. Three fresh synthetic cases (sourced profile, missing headline, no profile) are prepared with valid approved Brains; normal restricted web/worker logins and private credential files are ready. Web runs at 127.0.0.1:3130. Browser checks on the existing owner rig reconfirmed post-intro Submit refusal; Reply remains deliberately gated off. Fresh sign-in exposed a test-fixture Auth created_at omission (sanitized Auth log confirms null timestamp scan), now being corrected under independent review. No new Slack message, callback change, model call or email has occurred. PR602 Database foundation passed; Verify pending. All merges remain paused.

The profile verification fixtures/registered-worker runner passed five guards, scripts typecheck and independent review; local tooling now includes `745f14193` with reviewed runtime pin `64ed6a0dc` (the existing locked test engine was added only to the root dev importer). No fixtures have been prepared or app started yet. Actual Docker inspection found IPv6 wildcard publications on the new DB/API despite IPv4 loopback. A project-scoped stop with retained backup and restart on a unique host-binding network preserved the database but did not fix Docker Desktop's IPv6 expansion. The launch guard correctly remains closed. A bounded repair for only the new empty project's DB/Kong bindings is under independent review; never relax the wildcard refusal or touch existing QA stacks. Verify CI has passed repository checks and currently runs browser tests.

Owner requested live local verification of draft #602. Database foundation CI passed; Verify remains running. Canonical #602 remains clean `827e002b5`; no merges, retargets or hosted changes. A separate local tooling/application assembly `/private/tmp/provena-slack-profile-live-tools` on `chore/slack-profile-live-verification` includes reviewed runtime configuration `4c17d6094`, guarded launch helper `6c82b2b4d`, and noninteractive synthetic sandbox preview `03c9a3760`. Configuration 419 tests, seven launch guards, two preview guards, type checks and lint passed. The full fresh Supabase stack `provena-slack-profile-live` applied all 256 migrations with actual Auth/Storage schemas, on API 56411 / database 56412; mail and studio disabled. New app planned at `http://127.0.0.1:3130`, login 56415, preserving the owner app cookie host localhost:3120. Fixture preparation and registered-worker runner remain under independent review; no new app or login service started yet.

Read-only actual Slack adapter inspection confirmed the existing private, externally shared, nonarchived HG2 sandbox channel and exactly the documented Warp Spike remote workspace. Browser access to that sandbox and the existing owner Triage app both passed. No preview has been posted yet. Planned preview uses production fact composition with actions and metadata removed and an explicit synthetic QA label; it cannot exercise or settle interactive delivery and will not move existing callbacks. No real OpenAI or email key is configured; worker evidence uses an injected fake. Owner-ready HG3/HG4 rig and its callbacks remain unchanged. Final owner walkthroughs, merged-head CI/gates and owner-only staging email remain outstanding.

# Slack integration — handoff for the next implementer (Codex)

### Latest owner decision and real local test — September 28

Final follow-up: reviewed [draft PR #607](https://github.com/provena-eng/provena-os/pull/607) is open and mergeable at `ac4a7e7864e295795bf31bc29eb9eb5ffd2e3daa`, branch `feat/slack-core-member-provision`, worktree `/private/tmp/provena-slack-core-member-final`, stacked directly on #602's exact `827e002b5` head. Full pinned Node 24 `pnpm --config.verify-deps-before-run=false check` passed (2,953 web/756 workflow tests, both builds); independent final review clear. GitHub Verify and Database foundation have started on this exact head and are still running. No merge, hosted activation, migration, real intro or additional Slack invite occurred. The older `/private/tmp/provena-slack-core-channel-members` worktree was development-only on top of the local QA port commit and must not be pushed; #607 excludes that commit. Chrome reloaded the delivered synthetic card and preserved its Slack transcript/permalink. Exact Hayk/Shivam Slack IDs are still needed for a targeted backfill of the one connected QA channel and a live three-member test. Merges remain paused.

Read-only #602 CI explains a known inherited red state: Database foundation passed, while Verify's phase-2 browser `thread_edit` failed as `payload_invalid` in `slack-phase1-journey-fixture.ts:92`. Its reviewed fix belongs to the earlier paused stack (#577); do not duplicate it in #607. #607 CI is still running. Automatic approval review rejected force-removal of the old development-only worktree because it retains uncommitted duplicate changes, so it was left intact without affecting the committed final branch or live rig.

Latest follow-up: the uncommitted separate worktree adds an exact-three-user workflow setting, durable internal invites before the client invitation, a missing-configuration refusal before channel creation, and a whole-trio fingerprint to prevent a changed config across retries. Focused config/provision tests, type checks, lint and environment-boundary verification pass; independent review cleared the retry fix. Full `pnpm check` is running and a final diff review is still required before commit/push. There are no hosted client channels with the gate off. The one connected synthetic QA channel needs targeted Hayk/Shivam backfill once their exact IDs are known; automatic re-add after someone deliberately leaves is outside this change. Chrome UI submitted a no-headline synthetic candidate, correctly held pending its own Company's connection; the no-profile case showed a grounded-draft refusal and remains unsent. Merges, staging activation and real intro email remain paused.

Keep every merge paused until the owner explicitly resumes it. In the isolated regular-workspace rig `/private/tmp/provena-slack-real-connect-local` (local-only commit `2afecfd64`, 256 migrations), the app-created private `#provena-connect-app-qa` is genuinely Slack Connect shared with owner-controlled QA workspace `T0C4XSX864R`. Signed Slack acceptance/member callbacks reached the local app and settled; the Company UI shows Connected. The synthetic main-profile Triage submission was driven in the owner's Chrome; the registered worker delivered its real Slack card and Triage now shows Submitted, transcript and permalink. No real candidate, client, intro email or hosted activation was used. The owner specifically approved adding their work account to that channel, and it was added. The latest product decision is fixed internal membership: **Thar, Hayk and Shivam must be in every client channel, even with zero Roles**; this replaces the prior all-assigned-CPL answer. Implement in the separate `/private/tmp/provena-slack-core-channel-members` worktree / `feat/slack-core-channel-members` branch, then independently review and run full checks before a draft PR. Exact Hayk/Shivam Slack IDs are not established. Automatic review rejected broad Slack users-list output as excessive; use exact targeted identifiers only. The owner asked for continued UI-driven testing while asleep.

### Sourced-profile follow-up built and in draft review — September 26

Draft PR #602: https://github.com/provena-eng/provena-os/pull/602, branch `fix/slack-sourced-profile-context`, clean worktree `/private/tmp/provena-slack-profile-context`, exact head `827e002b51f9d78747c7553020f7c680b0a4f629`, stacked directly on #600. The owner requested this build after the main dependency audit. No merge, retarget, hosted activation or existing sandbox rig change occurred.

Append-only migration `20260926010000` projects bounded sourced schema-v2/v3 employment and education facts into client-note drafting. Existing queued drafts retain their exact input by pinned checksum; immutable sources are never rewritten. Missing/malformed fields and links are omitted; dates keep source precision, with no inferred tenure or graduation. Legacy and pinned helpers expose no direct public/web/worker access. The existing runtime floor is preserved; MAX/head inventory advances to 256 migrations.

Independent final 14-file review cleared the code. Clean private replay of all 256 migrations passed on newly owned `provena-slack-profile-context-rig` port 55848. All 134 pgTAP suites / 6,486 assertions passed, including 21 focused projection/pin checks; private Auth/Storage service stubs are explicit. All 11 registered-worker acceptance stories passed with injected providers, including one complete generated-note→protected Submit with draft lineage→card flow, duplicate delivery, and immutable headline after a newer profile. Full pinned `pnpm check` passed, including 2,953 web tests, 752 workflow tests and both app builds. This proves plumbing/grounding checks, not live model quality or real-provider activation.

Exact-head GitHub CI has been requested and is being inspected; do not claim it green yet. The inherited browser timestamp issue from the paused predecessor stack still needs its already-reviewed fix through ordered restacks after merge permission resumes. The owner-ready HG3/HG4 app remains canonical `0ac2a80c0` / 254 migrations; this follow-up is not installed there. Preserve its history and callback ownership. All merges remain paused.

### Sourced-profile follow-up build in progress

Owner authorized the profile context build. Separate branch `fix/slack-sourced-profile-context` in `/private/tmp/provena-slack-profile-context` stacks on draft #600 `aa4c0d4b1`. New disposable rehearsal database is `provena-slack-profile-context-rig` on loopback 55848; 255 predecessor migrations replayed. A valid schema-v3 integration fixture reproduces the missing employer in the registered note worker; existing Slack header delivery passes. Work adds an append-only bounded projection with pinned-checksum legacy compatibility, focused SQL tests, full worker acceptance and frozen-header regression. Independent review is ongoing. No existing rig, real provider, hosted setting, merge or retarget changed.

## Sourcing dependency audit — September 26

Fetched origin/main at 1f3e85eae without checkout, ancestry merge or retarget. Candidate review approval d00fa8140 and sourcing stored profile ingestion are present: approval moves exact candidacy to cpl_approved for the Ready selector; ingestion persists person_profile_snapshots with current_headline and profile JSON. Slack submission_delivery_snapshot already reads the latest stored headline, so the missing upstream headline dependency is removed for sourced candidates with that field. A profile may legitimately have no headline.

Client-note dependency is also present, but compatibility needs work before full acceptance: the latest normalizer produces structured schema-v3 currentEmployment/pastEmployment/schools, whereas private.triage_profile_snapshot_text still extracts legacy recursive .value nodes plus the four top-level database identity fields. Name/headline/title/company remain usable; structured employment/education facts are omitted. No later replacement exists on fetched main. Update the bounded grounded projection and verify generated-note/card flow with synthetic sourced profiles on an isolated lane; coordinate any migration before integrating. No claim of provider/live note generation, hosted activation, or resumed merges.

### Latest local QA checkpoint — September 26, fixture repair and clean restart

Canonical application remains `0ac2a80c0`, exact 254 migrations; tooling is `6560d8608`. All merges remain paused. The reviewed Brain fixture repair passed five rollback rehearsals and five applications, only for the active HG4 builder intro/no-link and owner intro/no-link/archive Roles. It appends approved v2 with nine explicitly not-covered sections, preserves original v1 and queues no provider, AI, draft or outbox work. The completed archived builder Role is excluded. Owner fixtures remain unsubmitted; their Brain artifacts are now prepared rather than untouched. Focused 24 tests passed and independent review confirmed the reconciled helper.

Live browser verification confirmed all five repaired active Role Overview pages display Approved (v2) and all nine sections. The restart exposed a generated Next.js middleware cache error; only the isolated generated cache was parked outside the canonical checkout and regenerated. Unsigned callback warmup returned 401. Current owned sessions: web 9060, workflows 45555, login 78188, gateway 9643, Inngest 63916; tunnel 66042 unchanged. Web remains in normal queue-disabled mode, workers provider-disabled, source HG2 database preserved and services parked. Earlier runtime/fixture-plan notes below are historical. Final owner walkthroughs, final merged-head CI/gates, and owner-only staging email remain outstanding.

### Current checkpoint — provisional local HG3/HG4 functional walkthroughs completed

Canonical application0ac2a80c0, exact254 migrations, tooling4b895a300; archive255 remains separate draft600. Real Slack signed callbacks and registered card/thread/chase workers verified empty-Pass refusal, two-reason+note Pass, noted Approve, already-known client-DNC suppression plus exact common Sending matcher, wrong-member SL19, legitimate stale-client press SL20 (approved/decision1 preserved), reply/edit/delete capture within a minute, retained original deleted text, append-only CPL correction+intro task, chaseCopy/post capture, taskdismissal, and OS31/OS32 Members details. Stale press used a real still-visible no-link button while its static update was deferred during controlled worker shutdown; no forged payload or second decision.

HG4 actual sandbox: builder-intro approved→prefilled template→edited UI queue→guarded normal-worker fake protected settlement→Intro sent/taskcompleted/pipelineintroduced/MembersstillApproved. Guarded later candidate reply succeeded and actual automatic refresh kept intro banner, reopened plainReply, and disabled another Submit. No-link approved→warning/emptycomposer→bounded add-link→automaticprefill; its separate edited fakeintro then changed the already-open page from Sending to Intro sent and removed its Tasks row WITHOUTreload. Archive pendingcard→static SL4Withdrawn+acknowledgement passed. Two fake intros total, no real email/provider request, queued/uncertain/outboxprocessing/inboxprocessing/cardsPosting all0 before resuming workers. These are provisional unmerged builder observations; owner walkthroughs, exact final merged-head gates and owner-only staging email are outstanding.

Reviewed local tooling repairs: identity refresh59fc55a52 renews only exactsynthetic identity throughprotectedcommand; fake receipt139ce0fdb admits new synthetic thread only strictboundedfixture and uses normalprotectedsettlement; followup4b895a300 checks migrationmanifest underowner before restrictedrole. Focused20/8tests/type/lint/reviews passed, actualread-only SQLadmission verified. Helper failures wrote no partial fixture, decision or send; source/history preserved. Cold localweb Slack route can consume trigger lifetime; harmless unsigned upstream POST warmup returned401 before lateractions. Initial no-link recording transient993ms exception remains unexplained but safe rollback diagnostic30ms and subsequentrealretry succeeded.

Owned workers86283/Inngest11562 resumed provider-disabled, gateway67868/tunnel66042 retained. Web restarted in normal queue-disabled mode for owner step1; currentwebsession48946; loginbridge is being restored on55945. Fresh HG3ownerfirst/second/third and HG4ownerintro/no-link/archive remain untouched/unsubmitted. SourceHG2staysparked except preservedDB55932; neverreconnectitscallback.

Additional live negative QA: sent-intro Approve→Pass correction refused with named intro message; actualDBapproved/decision1/corrections0 preserved. Pre-intro builder-second Approve→Pass correction passed: currentpipelineclient_passed, originalSubmissionapproved/onecorrection, intro_sends0/openintroTasks0. Originalnotedapproval remains in Triage above its correction. This completedbuilder case is now Passed; ownerfixtures stayfresh.

Known localfixture limitation: sixHG4RoleOverview pages fail RoleBrainUnavailable because suite172 seeds a minimal invalid-checksum/incompleteBrain artifact; directOutreach works and actualMembersApproved passed. This is not a demonstrated productionRoleOverview regression. A read-only plan for complete boundedfixtures is underway; do not mutate immutableBrainhistory simply to hide it.

Draft600 aa4c0d4b… Foundation36252529426PASS; Verify36252529379FAIL at inheritedphase2thread_edit payload_invalid (allthreeattempts). Slack15/16; allphase3firstattemptpass: intro/laterreply41.165s, automaticintrorefresh18.555s, missinglink16.286s, archive14.988s. Exact read-only factory/codec audit now proves the current factory emits18–19digit timestamps rejected by the≤16digit codec. Predecessor577fix6ee511b33 uses10digitepoch+6fraction and regression; bothaffectedfiles are unchanged from commonbase61ef on600, so orderedrestack inheritsfixwithoutconflict on thosefiles. Verify finalfixedblobs/exactheadCI afterunpause; no duplicatepatch or retarget now. Canonical0ac also lacks the factoryfix; actualsandboxtimestamps were valid. Allmerges/retargets/ancestrymergesremainpaused. PRO293briefprogresscommentpostedwithownerapproval; completionnote follows sanitizedevidence.

### Historical checkpoint — intro queued, fake settlement diagnosis

Identity refresh author9fcca686f reviewed and reconciled as local tooling59fc55a52; focused20tests passed. With all owned services stopped, guarded refresh renewed fake global and exact fixture identity. Only web16588(fakequeue)/gateway12146 resumed, tunnel66042 retained; providerworkers/Inngest remain stopped. Triage enabled Send, builder edited template and queued exactlyone intro. Quiescence readback queued1/uncertain0/outboxprocessing0/inboxprocessing0/cardsposting0. Reviewed fake helper refused before claim because conversation external thread ID is absent; every other preflight passes. A bounded faithful fake-provider receipt correction is being authored/reviewed; do not bypass guard or restart providerworkers whilequeued.

Actual archive builder card passed SL4/static Withdrawn+acknowledgement. Missing-link card remains pending/decisions0: first submission failed decision_unavailable993ms; exact normal-web rollback-only diagnostic succeeded30ms and retainedpending0decisions. Afterwebrestart firstopenview failed with3.8s totalrequest/1.4shandler (cold trigger expiry plausible, unproven); route nowwarm, fresh realbuttonretry underway. No blind payload replay or persisted diagnostic decision. A fresh warm-route real Slack retry then recorded the missing-link approval. Triage showed missing-link banner and empty intro; bounded add-link completed and the actual automatic refresh filled the template/removes the banner without manual reload. No-link was not sent. Archive static SL4 passed. Local dev callback cold startup can consume Slack’s trigger lifetime: after any web restart, warm the direct local web `/api/slack/events` route with a harmless unsigned request and confirm controlled refusal before owner card presses. Gateway GET deliberately returns404 and does not warm the upstream handler. Do not loosen signature or deadline guards. Owner fixtures untouched; allmergespaused.

### Historical runtime continuation — identity freshness diagnosis

HG4 Send refusal is the intended mailbox-identity freshness guard: verified evidence is older than 30 minutes, so its effective status is pending. Global fake-probe refresh alone does not refresh identity. Separate author/reviewer lanes are preparing a bounded local helper correction using the existing protected identity-observation command, preserving exact current revision/mapping and membership restoration. No direct readiness timestamp/status bypass and no product change.

Owned workflows51655/Inngest65573 resumed provider-disabled for remaining new no-link/archive card checks; web43383 remains fake-queue-enabled/gateway60264/tunnel66042. No intro intent or send exists. Stop those owned services again before any corrected fake readiness refresh/intro queue settlement. PRO-293 brief note is posted with owner approval, deletion and chase capture passed; stale-modal SL20 remains unverified. All merges/retargets paused.

### Current live checkpoint — HG3 decisions and thread edits verified

Three fresh builder cards passed real sandbox decisions: first Pass refused empty reasons, then stored two reasons and a note; second Approve stored its note; third already-known Pass created Company client-do-not-contact suppression. Slack cards became static with acknowledgements. The Provena-member press returned SL19 without a decision. Triage retained the first Pass and the later append-only CPL correction to Approve; the intro task appeared. A Thar Test thread reply and its edit appeared in Triage within a minute, including the Edited marker. The Passed task dismissed successfully. Outreach Members now shows Approved for first/second and Passed with the already-known reason for third (OS31/OS32). Original Casey/Jordan history and all fresh owner fixtures remain preserved.

Further HG3 checks passed: owner read-only common Sending matcher returned the exact decision suppression record; the normal worker recovery list excluded this already-replied enrollment (do not claim provider-recovery visibility). Fresh HG4 pending-card chase task appeared automatically, Copy confirmed Copied, and its exact template posted in Slack reached Triage within a minute. Owner-approved deletion of only the fresh edited first-card reply reached Triage as Deleted in Slack · original text retained. Remaining HG3 live item is stale modal SL20; a second same-user browser tab did not deliver its click to the app while the first modal was held, so this attempt proves neither success nor refusal. Actor labels currently use the signed Slack username rather than its display name; identity and decisions remain correct. HG4 local intro/no-link/archive checks continue on the same reviewed 254-migration target; no gate is declared complete. Provider execution and real email remain off.

Runtime remains application0ac2a80c0/toolingdf4f625b0, target55942, web3120/workflows3123/gateway55946/Inngest8408. HG34 owns both sandbox callbacks exclusively; HG2 stays parked except its preserved database. Draft #600 is pushed at aa4c0d4b1432a809f1a9c280cd9dd04fb270ef08; Foundation passed and Verify is being watched. All merges and retargets remain paused. The owner-approved brief PRO-293 progress note was posted (comment b53885e0-173b-46b5-a191-968c6862e1bb). Fresh HG4 builder-intro card is now client-approved with its note; real template prefills correctly. Controlled refresh-probe completed with all owned runtime stopped. Only web43383 (queue enabled/fake-only) and gateway60264 resumed, tunnel66042 retained; workflows/Inngest stay stopped. Effective launch evidence confirms webReplyQueueEnabled=true, provider credentials/execution=false and workflowReplySendEnabled=false. Send currently refuses mailbox_unusable; exact read-only diagnosis is underway. No intro queued/sent yet.

### Live checkpoint — fresh HG3 fixtures prepared

All freshHG3builder-first/second/third andowner-first/second/third prepared successfully via reviewed toolinghelper. Exactreadback pending1/builders3/owners3/postgres→workerSETfalse confirms originalpendingcard and restoredmembership. Remainingpreflight refusal was privateURL shape (?sslmode=disable versus stricthelpernoquery), diagnosedbeforeanySQL; privatewrapper validates/removesonlythatoptionalparameter. Toolingcorrection committed df4f625b0; author460e1763d/focused8passed/reviewclear. Canonicalapplication0acunchanged. Targetservicesresumed: sessions99419web/27081workflows/5401gateway/48923Inngest; tunnel66042. Syntheticloginbridgecurrentlystopped, browserloggedin. Private logsprovena-slack-hg34-{web,workflows,gateway,inngest}.log. BothsandboxcallbackssavedverifiedcanonicalHG34. No freshcarddecisionyet; nextTriageOther13→builderfirst/second/thirdcards, ownerfixturesstayunsubmitted. Allmergespaused.

### Live checkpoint — fresh HG3 preparation diagnosis

Selected reviewed HG3 helper correction author460e1763d reconciled into tooling (uncommitted exact2files),focused8/8passed. Actualbuilder-first attempt still refused safely; no freshHG3 receipt. Author is tracing one guaranteed-rollback diagnostic attempt, safeSQLSTATE/constraint labels only, before any further fix. Ownedtargetweb/workflows/gateway/Inngest currentlySTOPPED for that guarded diagnostic; tunnel66042 remainsup and sandboxcallbacks are stillcanonicalHG34. Restarttargetservices afterdiagnosis, neverHG2. SixHG4preparedfixturesremain. OriginalCasey pending andJordan withdrawn preserved. Targetlocalchasepolicy60s, normalprotectedworkersweepraised1; actualTasks20-secondrefresh,badge/task/template/Copy/Copiedpassed. Normalworkerlogininheritsprotectedprivileges; do notrequireSETROLEforitscalls. LinearPRO293noteawaits narrowownerpermissionafterautomaticrejection; repoPROGRESSrecordsresults. Draft600CIpending. Mergespaused.

### Live checkpoint — canonical sandbox callback transferred

Both Spike Events and Interactivity URLs saved and re-read as https://bluetooth-historic-cigarettes-thinking.trycloudflare.com/api/slack/events. Signed challenge Verified; public404/401 and wrongHostPOST421/shape-admitted oversized413 proved. HG34 is the sole callback owner; do not reactivate HG2. Target synthetic login already passed. SixHG4fixtures prepared; HG3 builder-third preparation refused safely while ownedruntime stopped, with no receipt/write. Exact readonly diagnosis is underway; do not bypass the helper or retry blindly. Web/workflows/gateway/Inngest resumed with provider keys/replysendoff; loginbridge currently stopped butexistingfreshbrowser session active. Sessions5118web/70669workflows/57577gateway/10859Inngest, tunnel66042; private local logs named provena-slack-hg34-*.log. No card decision or gate pass yet. Draft600CIstillrunning; mergespaused.

### Live checkpoint — approved handoff and draft archive PR

Owner approvals executed within scope. Source HG2 non-database services are parked, DB55932 preserved. Reviewed restore250→254 passed all smokes into target55942 with rollback hg3_rollback_1790436672513. Six bounded HG4 builder/owner fixtures were prepared with protected fake provider evidence; no emails/messages were sent by preparation. Fresh synthetic browser login passed and Company page shows the copied Connected channel and original/new Roles. Canonical runtime remains0ac2a80c0. Reviewed mail-alias correction is local tooling6e2dd1593 (author814f685fc),8focused tests green. Prior owned Next web build cache caused a development middleware error; preserved outside runtime at /private/tmp/provena-slack-hg34-web-build-cache and fresh web compilation/login passed.

Target web3120, workflows3123 and synthetic login55945 are running, provider execution and workflow reply send off. Owned Inngest8408/8409 registers54functions including exact Slack/card/chase/intro slugs. Gateway55946 and distinct tunnel bluetooth-historic-cigarettes-thinking.trycloudflare.com are up; public GET404/wrongPOST404/unsignedPOST401 verified. Slack Events form is being edited but not saved/verified yet; Interactivity still old. No card action or gate pass yet. Preserve exclusive callback ownership once transferred.

Archive draft [#600](https://github.com/provena-eng/provena-os/pull/600), exact aa4c0d4b1432a809f1a9c280cd9dd04fb270ef08, stacks on#597. Independent review/fresh full check passed (web2953/workflows752,bothbuilds). Prior255replay/concurrency evidence applies byte-identical SQL. Verify36252529379 and Foundation36252529426 running. All merges/retargets remain paused; archive255 is not in canonical gate assembly.

### Current takeover checkpoint — approved local handoff in progress

Draft #597 at `9f24598320acf654582e33047ab01d9967ccbdd3` passed Database foundation (36228895127). Verify (36228895121) passed 15/16 Slack cases. The report confirms all three phase-3 journeys passed on the first attempt: approved card → edited registered fake intro → plain reply (40.671s, including the actual refresher without manual reload); missing scheduling link → added link (17.225s); archive of a pending card (15.794s). The sole failure is inherited phase-2 `thread_edit: payload_invalid`, already fixed in predecessor #577. Do not duplicate that fix or restack during the merge pause. The PR description and PRO-294 record the results. Raw CI artifacts remain private at `/private/tmp/provena-slack-intro-live-refresh-ci-report`; never dump their full JSON.

Unaffected local QA is complete. On the newly owned 56212 rehearsal, protected approval and mailbox identity commands led to a registered fake worker send, a stale duplicate, one fake request and one completed effect. The later reply reopened the thread; Introduced and the completed intro task remained correct. A normal Reply queued in a rolled-back probe, and another Submit was refused as `intro_already_sent`. The original pending card and the earlier approved-but-blocked builder attempt were preserved. The final tooling passed independent review, 33 focused tests and full checks. The actual blank target on 55942 refused preparation with counts `0|0|0|250` unchanged. Successful actual preparation and refresh remain unrun. The disposable Docker-to-loopback probe passed and its resources were removed. No real provider call, email, hosted activation or merge occurred.

Both owner permissions are now explicit: park only HG-2 non-database services and move its sandbox callback to HG34, and prepare the reviewed archive fence as a draft stacked on #597 without merging. The exact source web/workflows/login/gateway/tunnel processes and seven non-database containers were stopped; source database 55932 remains running. No other QA service was stopped. Private authorization markers were recorded. The reviewed 250-to-254 copy passed all final smokes into target55942; rollback database hg3_rollback_1790436672513 is retained. Fresh browser Auth sign-in remains mandatory before cards. Runtime admission exposed a tooling compatibility bug: the exact target configuration uses [inbucket], while the control expects [local_smtp]. A narrow independently reviewed alias correction is in progress; do not edit the running configuration or bypass admission. Target-only0600 runtime and synthetic login inputs are prepared without printing credentials. Docker access requires the tool's sandbox escalation; this does not broaden the authorized scope. Archive final-base composition is undergoing independent review and a fresh full check in its own lane. Migration255 remains separate from the gate assembly. All merges and retargets stay paused.

All open Slack PRs were checked read-only: `autoMergeRequest` is null. After handoff approval, follow the reviewed source inventory/quiesce → 250-to-254 copy → fresh target Auth and private runtime files → faithful synthetic fixtures → canonical web/gateway/tunnel and exclusive callbacks → actual workflow registration → HG-3/HG-4 sandbox checklist sequence. The staging email remains owner-only. Do not repeat green isolated suites or invent another admission profile merely to occupy time.

The selected tooling composition is clean at `c2d25d40c` in `/private/tmp/provena-slack-hg34-runtime-prep`. Canonical application code remains clean at `0ac2a80c0` in `/private/tmp/provena-slack-hg34-local`. New authored lanes are clean: intro rehearsal `3e54fbb05`, actual prep `609698281`, transport documentation `634fdd5db`. Their worktrees are respectively `/private/tmp/provena-slack-hg4-intro-rehearsal`, `/private/tmp/provena-slack-hg4-actual-prep` and `/private/tmp/provena-slack-hg34-transport-proof`. Existing source, rehearsal and blank-target projects remain running; only the newly owned ephemeral transport resources were removed. This HANDOFF and PROGRESS are untracked recovery copies.

### Actual preparation tooling committed

Guarded actualprep finalcomposition `aef5bba00` is clean/localafter independent4file review,33focusedtests and fullpinned77862/bothbuilds passed. Authorlane `609698281` cleanlocal. Ownedactualblanktarget55942 negativeCLI refused; before/after roles/provider/Auth/migrations0|0|0|250 identical. Successfulactualprep/refresh notrun. ExactsourceHG2syntheticglobalmetadata config/capabilitiesempty/noCredentialRef/notrevoked/noCompany verifiedread-only. No source/services/callback/hosted/provider changes. Newindependent transport probe is authorized on ephemeralnewlistener/containeronly, toverifyDocker→loopbackreachwithoutforgedmarker/tunnelownership. Archivefence7b iscomplete/previouslyvalidated; refreshed PRbody isready and asyncownercoordinationrequested beforedraftstackon#597; no push/integrationyet. Separateolderasyncsourcepark/callbackapprovalstillpending. #597 Foundationpassed/Verifybrowserrunningwithinpriornormalduration.

### Final local intro proof committed

Final local QA composition `7eb0d7a2a` in runtime-prep is clean and committed locally after independent9file review,29focused tests and full pinned91730/bothbuilds passed. Contains faithful protected syntheticintro+registeredfakeworker+laterreply proof and candid documents. No push/merge. Next separate lane authorized: strictactual55942 project/config/effectiveloopback/stoppedruntime guard, exactcopied syntheticglobalabbeb499... marker/emptycfg/capabilities/noCredentialRef/notrevoked/noCompany, protectedfakeconnectionprobe and newglobal-from-start fixtures/protectedinboxidentity. Source HG2 read-onlybooleans allconfirmed; no sourcechanges. Actualblank55942 mustrefuse untilapprovedrestore; no bypass. Normalreconcilewithoutkey willdisconnect again; do notalterproductionreconcile—run fakeintro withworkflows/Inngeststopped and labelallproviderstateartificial. Sourcepark/callbackapprovalstillpending. #597 Foundationpassed/Verifybrowseractivewithinpreviousnormalduration.

### Local intro and later reply verified

Own56212 provider-free protected intro rehearsal passed. Fresh owner-intro created on checked synthetic global; protected provisioning/identity, Submit, fakeposted clientApprove and introqueue succeeded. Registeredworker completed firstsent/duplicatestale/fakeRequest1/effect1 assertions; wrapper rawresultJSON was not saved before oldfollowuphang, so docs distinguish controlflow/assertions from independentreadback. Exactfollowup-only continuation passed: introduced, sentintro1, completedtask1, unread/reopened, introEligiblefalse, freshSubmit refused intro_already_sent. NormalplainReply queued successfully in a rolled-back probe, noextrasend/effect. Originalpending1 and blockedbuilderapproved/noSend preserved; no globals/source/history rewrites. Final9files independently reviewed/reconciled and29focusedtests passed; fullcheck91730/log `/private/tmp/provena-slack-hg34-intro-final-check.log` runningalone beforecommit. Actual55942faithfulglobalfixtureprep still needs separate reviewed adaptation; sourcepark/callbackapprovalpending, no realSlack/email/hosted/merge actions. #597 Foundationpassed/Verifybrowserrunning; its duration remains normal vs#595.

### Registered fake intro sent

New56212 freshowner-intro succeeded through protected approval/queue and registered fakeworker: independent DBreadback shows sent intro and exactly1 completed provider effect, originalpending1 preserved. Registered runner returned past its sent/duplicate-stale/effect assertions before followup stage. Followup fixture then failed on nonexistent triage_reply_sends.conversation_id (must join via reply_to_message_id) and hung while rolling back an unconnected worker client. No laterreply persisted. Author is correcting checked-schema join/connectedclient cleanup under independent review; stop only ownhung helper88301, not rigs/services, then continue exactfollowup only—never replay approval/send. Fakecard receipt now submission-derived with collision guard and exact claimed lease continuation. Finalfullcheck waits stablefinalhelperfixes; old55160 cancelled deliberately. SourceHG2/callbacksunchanged, ownerhandoffpermission pending; no realemail/merge. #597 Foundationpassed and browserVerifyactive.

### Unique fake receipt continuation

Fresh new56212 owner-intro now uses the checked synthetic global provider from creation; protected provisioning+identity passed. Blocked builder-intro stays approved/no send as immutable history. Reviewer cleared strict expectedglobalID, namespaced enrollment key and exact deliverer1 mailbox guard. Owner Submit/claim succeeded, but fake settle rolled back because its constant fake root timestamp collided with the blocked builder card. Owner remains claimed/posting with no decision/send; exact-token/lease continuation and per-submission unique fake receipt collision guard are under review. Never replay Submit or directly edit claim/history. Root finalfullcheck55160 was deliberately interrupted for changed guards; do not claim finalcompositiongreen until stablechain and finalfullcheck. Earlier baseline31566 passed. #597 Foundationpassed/Verifybrowseractive; actualHG2/sourcecallbacksunchanged and exclusivehandoff permission still pending.

### Faithful intro fixture correction

Exact-head#597 Database foundation passed; Verify browser suite is now running, no final result yet. New56212 builder-intro reached protected posted+approved state; intro queuing correctly refused mailbox_unusable, sends0. Protected identity/provisioning require global/global provider, while old fixture preparation used its own workspace provider. Do not weaken product checks or rewrite existing immutable provider/conversation history. Preserve that approved-but-blocked synthetic attempt; a fresh bounded owner-intro fixture using the proven synthetic target global from creation is being implemented/reviewed before SQL. Existing global row/config and all original mailboxes/cards remain unchanged. Actual HG-2 non-secret read-only metadata confirms its existing global is labelled Synthetic Instantly sending/disconnected; no source mutation. Actual gate helper must be reconciled with this faithful provider lineage before use. Source handoff/callback approval still pending; no real email or merge.

### Registered rehearsal continuation

New56212 registered-intro rehearsal6file composition passed independent review,14focused tests and full pinned check31566/both builds. First protected Submit succeeded for new builder-intro, but helper stopped before claim because delivery_channel_id is pinned by claim and was checked too early. Exact readback: one new awaiting_delivery submission, no decisions/sends; copied original pending1 preserved. Narrow claim-order correction and exact-submission continuation are under review; never blindly replay Submit. No actual HG-2/callback/source/hosted/email change. Final composition must be rechecked after corrections before commit; source approval question remains pending.

### Final fixture composition checked

Final runtime/fixture composition `41d66e455` is clean and local-only. Independent reconciliation review,23/23 focused tests and full pinned `pnpm check` (session82834, both builds) passed. No push/merge. Separate new lane `/private/tmp/provena-slack-hg4-intro-rehearsal`, branch `test/slack-hg4-intro-rehearsal`, is preparing a strictly new56212 synthetic protected approval→queued intro→registered fake worker→later reply rehearsal; no SQL execution in that lane yet. Prefer actual registered fake worker evidence; do not invent effect rows. HG-2 and pending source-parking/callback authorization remain unchanged; draft#597 CI still running.

### Rehearsal producer paths passed

Reviewed local fixture lane `fc9114643` passed actual provider-free preparation for builder-intro, builder-no-link plus add-link, and builder-archive plus archive on new56212. Each has one candidate, one protected inbound reply and one accepted conversation. Copied original pending submission remains1; owner→worker membership exactly restored (no persistent postgres grant). Numeric-section parsing, warm-up clock evidence and atomic worker SET restoration fixed fixture-only issues. No pending-card archive withdrawal or durable intro/follow-up claimed. Exact3files reconciled into tooling lane, independent review clear and23/23 focused tests passed. Full pinned check runs alone as session82834/log `/private/tmp/provena-slack-hg34-profile-check.log`; restage latest3files before commit. Draft#597 CI still progressing; source handoff owner approval remains pending and HG-2 unchanged.

### Rehearsal producer diagnosis

Live rehearsal diagnosis (new56212 only): failed attempts were fully rolled back, retaining the copied pending card/transcript. Reviewed fixes recognize numeric TOML sections and supply the new synthetic inbox’s required warm-up timestamp. Next blocker is PostgreSQL owner→worker SET membership absent from the global-role restore; fixture-only atomic permission restoration is being implemented/reviewed, with no permission change executed yet. Final profile fullcheck waits for the completed fixes. HG-2 source remains unchanged; source-parking/callback approval is still pending.

### Live checkpoint — draft live-refresh acceptance

Draft [#597](https://github.com/provena-eng/provena-os/pull/597), exact `9f24598320acf654582e33047ab01d9967ccbdd3`, now stacks on #595. It removes the manual intro-settlement reload, asserts no premature sent banner, and waits up to45 seconds for the genuine20-second refresh. Independent review and full pinned `pnpm check` passed; [Verify](https://github.com/provena-eng/provena-os/actions/runs/36228895121) and [Database foundation](https://github.com/provena-eng/provena-os/actions/runs/36228895127) are queued. Browser acceptance is not yet proved by those runs. The new56212 producer rehearsal exposed a numeric TOML-section parser bug, fixed with reviewed regression; its next attempt reached the single-slot SQL and rolled back on23514. Narrow identifier-only diagnosis is in progress; copied card evidence remains intact. No source shutdown/callback move, merge, real email or gate closure occurred.

### Live checkpoint — resumed local QA

Owner resumed local QA after a brief pause; all merges remain paused. Combined runtime/fixture tooling full pinned check completed successfully, recorded locally as `a381cf1f4`. Independently reviewed opt-in rehearsal profile `e82b7fbdd` was reconciled by selected files; 19/19 focused tests passed. Its first real producer call on the newly owned56212 target refused safely with a generic diagnostic; diagnosis is underway before retry. No HG-2 service, source database, callback, or real provider was changed. The explicit source-parking/callback permission question remains pending. A separate test-only lane removes the manual reload from the registered intro acceptance journey and waits for the normal20-second refresher; independent review is clear and full check is running alone. The profile full check was deliberately interrupted during lint to avoid concurrent full suites and will resume after that lane finishes. No provisional gate is marked passed.

Written 2026-09-23 by the Claude Code session that planned and built phases 0–1.
Owner: Tharsihan (`tharsihan-provena`). This file is the single entry point: it
carries everything the planning documents said (they live in Claude Docs, which
you cannot open), the exact state of the code, every open PR, what to do next,
and the rules you must work under. Read it top to bottom once before touching
anything.

### Live checkpoint — 2026-09-26 08:00 UTC — tooling reviewed; source handoff approval pending

Runtime tooling `chore/slack-hg34-runtime-prep` at `8cc3a95ec` passed full pinned `pnpm check`, both builds and11/11 focused parser/ingress tests. HG-4 fixture tooling at `478133ec0` passed focused tests5/5, TypeScript/lint/environment checks and independent scope review. Root reconciled the three fixture files plus exact verifier entries into the runtime tooling lane without ancestry merges; combined focused16/16 passed and independent integration review cleared it. Combined full check is running at `/private/tmp/provena-slack-hg34-combined-check.log` (session32198); canonical app code remains clean/pinned `0ac2a80c0`.

Actual HG-2 source preflight is ready: all unfinished-work/effect/claim/transaction counts0, stable pending1 with transcript3, healthy joined channel1, Auth1/Member1, Storage/Vault0, source250/head2000. Source GraphQL membership is `none`, exactly matching successful rehearsal. All known source runtime/tunnel PIDs were reconfirmed by listener/cwd and sanitized process inventory. Automatic approval review rejected the proposed source shutdown BEFORE execution because it interprets the running-QA restriction as needing an explicit HG-2 exception. Source remains fully running; no snapshot/callback move occurred. Async owner question asks permission to park only HG-2 non-database services and move the same sandbox callbacks to reviewed55946, preserving source DB and other QA. No marker is written or approval inferred. Continue unaffected isolated QA while awaiting the answer; do not bypass rejection. A narrow explicit profile for the newly owned56212 rehearsal target is being prepared/reviewed so fixture production contracts can be exercised there without touching old56112/shared/HG-2 services. PRO-289 has a preparation-only note; no gate marked passed.

### Live checkpoint — 2026-09-26 07:43 UTC — forward rehearsal passed

Reviewed local helper lane `test/slack-hg-local-forward` at `568d49e62` successfully restored disposable source56202 to target56212, applying only missing versions1400,1600,2100,2200. Source remains250/head2000; target254/head2200. Auth, REST, Storage, GraphQL and nonprivileged runtime-login smokes passed. Both source and target count readbacks were `1|1|1|1|0|0|0|0|0` (one submission/stable pending card/transcript chunk/transcript message, zero active outbox/webhooks/jobs/effects/reply sends). Secret-free content-bound rehearsal receipt is present; rollback `hg3_rollback_1790408495346` is retained. Narrow GraphQL placeholder membership fix passed independent review and7/7 tests; pg_graphql remains absent on both. New actual target `provena-slack-hg3` on55941/55942 is started with source250 schema, nonprivileged runtime logins and zero Auth users/submissions. No HG-2 snapshot, shutdown or callback change yet. Runtime helpers are being implemented/reviewed in separate lane `/private/tmp/provena-slack-hg34-runtime-prep`, branch `chore/slack-hg34-runtime-prep`. Merges remain paused; no local preparation commits pushed. Preserve canonical callback ownership through both provisional gates and owner walkthrough; real HG-4 staging email remains owner-only.

### Live checkpoint — 2026-09-26 07:40 UTC — unmerged local HG-3/HG-4 preparation

Owner requested provisional HG-3/HG-4 locally without merging; all merges remain paused. Reviewed local-only assembly `test/slack-hg34-local` at `0ac2a80c0` in `/private/tmp/provena-slack-hg34-local` passed focused helper tests 7/7 and full pinned Node 24 `pnpm check`. No push or sandbox callback change occurred. New disposable source/target projects on 56202/56212 replayed the exact HG-2 250 migrations; source contains one synthetic stable pending card with a completed transcript and no active work. Forward helper `test/slack-hg-local-forward` at `1c90fbd94` passed reviewed tests 5/5 and dry-run, but execute failed at GraphQL wrapper restoration and rolled the target back. Root cause: these projects have the Supabase placeholder wrapper with no pg_graphql extension; helper incorrectly required extension membership. Narrow preservation fix is in progress with independent review before retry. Do not copy HG-2 or manufacture a success receipt until rehearsal passes. Preserve source55932 unchanged and keep hosted gates/email off. #584 exact `e9427649b` Database foundation36208232991 passed; Verify36208232989 passed15/16 Slack browser cases, failing only inherited phase-2 thread_edit payload_invalid, as on #595. Ordered restack awaits owner merge resumption.

### Live checkpoint — 2026-09-26 01:21 UTC — #595 corrected head browser evidence

Draft #595 exact head `6aa99fb60` passed [Database foundation](https://github.com/provena-eng/provena-os/actions/runs/36204794957). [Verify](https://github.com/provena-eng/provena-os/actions/runs/36204795057) ran full repository checks, then passed production 234/234, development 1/1, publish 12/12, Sending release 11/11, and 15/16 Slack browser cases. All three phase-3 journeys passed, including the registered-worker synthetic intro and post-intro plain reply. The sole Slack failure was the inherited phase-2 `thread_edit` `payload_invalid` caused by the older fake timestamp in this ancestry; #577 exact `cfed9690b` already has the reviewed correction and green CI. Do not duplicate the fix on #595 or restack during the owner's merge pause. After the ordered predecessor restack, rerun exact-head CI. The local disposable rerun and its teardown are recorded below. No merge, hosted activation, provider message or HG-2 mutation occurred.

### Live checkpoint — 2026-09-26 00:26 UTC — #595 CI fixture repair

Draft #595 first exact head `b8033b893` passed [Database foundation](https://github.com/provena-eng/provena-os/actions/runs/36192129348). [Verify](https://github.com/provena-eng/provena-os/actions/runs/36192129335) failed two Slack browser cases: the already-known inherited phase-2 `thread_edit` fake-timestamp `payload_invalid`, and the new intro journey because its child `--eval` script contained an unescaped literal newline and failed to parse before the registered worker ran. The one-line fixture escape repair was independently reviewed; the previous generated script failed a Node syntax check and the corrected script passed. The exact corrected child also passed against a fresh disposable 56172 database with all provider keys blank: first `sent`, duplicate `stale`, one fake request and one persisted effect. That private rig was stopped with no backup, and HG-2 remained listening. Full pinned Node 24 `pnpm check` passed. The repair is committed as `6aa99fb60` and pushed to #595; fresh exact-head [Verify](https://github.com/provena-eng/provena-os/actions/runs/36204795057) and [Database foundation](https://github.com/provena-eng/provena-os/actions/runs/36204794957) are in progress. The inherited phase-2 fix remains only on #577 and must arrive by ordered restack after the merge pause. No merge, retarget, hosted change, real provider call or HG-2 mutation occurred.

### Live checkpoint — 2026-09-25 21:33 UTC — local live QA and registered intro worker

The owner kept merges paused during Shivam's staging work and asked for local live QA. An authorized, read-only HG-2 browser/Slack/database pass found the private web, Auth and workflows healthy; Triage showed Jordan's latest withdrawn thread with Submit available, the Company page showed `#provena-warp-hg2` Connected, and the Slack sandbox displayed three static withdrawn Jordan cards plus Casey's active card with numbered continuation replies 2/3 and 3/3. Private database 55932 had one connected channel with accepted invitation, joined client and verified bot, one pending Submission with a root and completed transcript, three withdrawn Submissions, successful relevant outbox events, no active claim/nonterminal Slack event, and completed channel-unhealthy/delivery-failed tasks. The approved tunnel returned 404 for GET and 401 for unsigned POST. No HG-2 card action was taken; the owner-ready step-1 state and browser's Settings page were restored.

Test-only [draft PR #595](https://github.com/provena-eng/provena-os/pull/595), `test/slack-phase3-registered-worker` at `b8033b893`, stacks directly on #580. It changes the first phase-3 browser journey to dispatch the exact queued intro through the registered `send-triage-reply-v1` worker with real repositories and a fake sender, asserting the edited body, one fake request/effect and a stale duplicate. Independent review cleared the diff. A separate disposable Supabase project on 56170–56174 replayed 254 migrations through `20260923220000`; the synthetic intro ran through that worker and returned first `sent`, duplicate `stale`, one fake request and one effect. Database readback found `sent` / `introduced` / intro task `completed`. Full pinned Node 24 `pnpm check` passed (2,953 web tests, 752 workflow tests, both builds). The private project was stopped with no backup; HG-2 stayed running. #595 exact-head Verify and Database foundation are in progress. The automatic approval reviewer rejected saving credential-bearing Supabase status JSON, so no such file was made; loopback port checks and the checked fixed local test login provided the needed proof. This does not replace HG-3/HG-4 sandbox gates, prove a real email send, or provide post-restack CI. No PR merge, retarget, callback change or hosted activation occurred.

### Previous live checkpoint — 2026-09-24 18:45 UTC — draft CI and HG-2 health

#583 exact-head Database foundation [35979782678](https://github.com/provena-eng/provena-os/actions/runs/35979782678) and #584 exact-head Database foundation [35981977273](https://github.com/provena-eng/provena-os/actions/runs/35981977273) passed. Their Verify jobs [35979782587](https://github.com/provena-eng/provena-os/actions/runs/35979782587) and [35981977094](https://github.com/provena-eng/provena-os/actions/runs/35981977094) each finished red on the same inherited phase-2 `thread_edit` synthetic `payload_invalid`: 15 of 16 Slack browser cases passed, including all phase-3 cases. The test-only fake timestamp and locator correction is already green on #577 exact `cfed9690b`; ordered restack after the owner's merge pause must carry it to #578–#580 and these descendants, followed by fresh exact-head CI. Do not duplicate the fix in the descendant branches. The isolated HG-2 web `localhost:3110` answered with a login redirect, Supabase Auth on 55931 returned 200 and workflows on 3113 returned 200 from authorized loopback probes. This proves service reachability, not a fresh Slack-card walkthrough. The owner can use the parked step-1 rig; HG-3/HG-4 remain unrun. No merge, retarget, hosted change or provider call followed.

### Previous live checkpoint — 2026-09-24 09:22 UTC — draft prep PRs; archive-race QA

**CI update — 09:32 UTC:** #583 exact-head Database foundation [35979782678](https://github.com/provena-eng/provena-os/actions/runs/35979782678) passed. Verify [35979782587](https://github.com/provena-eng/provena-os/actions/runs/35979782587) is still in repository checks with no reported failure; do not infer a browser result. Clean draft #584 remains open and mergeable. No merge or gate action followed.

The owner expects no merges for the next 20 hours while Shivam works on staging. Do not merge, make ancestry merge commits, retarget descendants or alter hosted Slack activation; continue isolated QA and review. Clean draft documentation [PR #584](https://github.com/provena-eng/provena-os/pull/584) is stacked directly on #580's current head and GitHub reports it mergeable; its full pinned Node 24 `pnpm check` passed (2,953 web tests, 752 workflow tests, both builds). Its older conflicting draft #582 was closed without a merge or branch deletion. No PR merge or hosted/sandbox setting changed. HG-2 remains parked at owner step 1, and HG-3/HG-4 have not run.

HG-4 local prep branch `chore/slack-hg4-prep` at `fff9c162c` is draft [PR #583](https://github.com/provena-eng/provena-os/pull/583), stacked on #580. It adds a reviewed, single-send guarded fake intro helper, focused tests and `HG4_RIG_PREP.md`; the helper has **not** run against an actual gate rig. Independent review cleared exact approved-Submission/task checks, stopped-worker guards, provider-free settlement and readback. The repository environment verifier required a narrow local-only allowlist correction; its independent review and verifier passed. Full pinned Node 24 `pnpm check` passed (2,953 web tests, 752 workflow tests, both builds); exact-head CI was running when this checkpoint was written. Preserve the HG-3 callback owner and completed card evidence; the runbook requires actual process/configuration and outbox quiescence checks beyond known-port checks before a fake settlement. The owner-only staging email remains untouched.

The owner chose to refuse Role archive while an intro send is `claimed` or `ambiguous`, and to allow archive after a definite `failed` outcome; queued intro may archive, after which its claim must refuse. Isolated branch `fix/slack-intro-archive-race` at local-only `7b25142e0` implements the reviewed append-only `20260923230000` migration with an intro-only Role lock and archive guard. A private port-56142 rig replayed all 255 migrations; focused Slack pgTAP passed 120/120, foundation 91/91 and Sending 54/54. Two real transactions passed both claim-first and archive-first interleavings with no provider call. The rig was removed. Full pinned Node 24 `pnpm check` passed (2,953 web tests, 752 workflow tests, both builds). This shared migration has **not** been pushed or integrated; coordinate with the owner before any integration after the merge pause.

### Live checkpoint — 2026-09-24 07:34 UTC — #580 phase 3 passed; inherited browser failure

#580 exact head `e657adf69` passed Database foundation 35966035590. Verify 35966035618 finished red only because its older #577 ancestry still emits an invalid fake Slack timestamp in the phase-2 `thread_edit` browser case; all 15 other Slack browser tests passed, including all three phase-3 cases (edited intro/plain reply, missing scheduling link, Role archive). Production 234/234, development 1/1, publish 12/12 and Sending release 11/11 passed before Slack. The exact #577 head `cfed9690b` already contains the reviewed fake-timestamp and locator corrections and has both checks green. Do not patch duplicate ancestry into #580 during the owner's merge/retarget pause; ordered restack after the pause should supply #577's fix, then #580 needs fresh exact-head CI. No merge, retarget, hosted setting or sandbox gate changed. HG-2 remains at step 1 and HG-3 is unstarted.

### Previous live checkpoint — 2026-09-24 07:22 UTC — #577 fully green; merges paused

#577 exact head `cfed9690b` passed Verify 35963481532 and Database foundation 35963481285. #580 exact head `e657adf69` passed Database foundation 35966035590; Verify 35966035618 is still running browser tests. No PR merge, local ancestry merge, descendant retarget, hosted setting or sandbox gate changed. The older red #578/#579 and #580 browser evidence still requires ordered restacks only after the owner lifts the pause. HG-3 prep remains checked and local-only; HG-2 stays parked at step 1.

### Previous live checkpoint — 2026-09-24 07:03 UTC — #580 Database green; merges paused

#580 exact head `e657adf69` passed Database foundation 35966035590 after the private 254-migration rehearsal and reviewed nine-assertion pgTAP correction. Its Verify 35966035618 remains in progress. #577 exact head `cfed9690b` has Database green and Verify 35963481532 still running in browser tests; earlier steps passed. No PR merge, local ancestry merge, descendant retarget, hosted setting or sandbox gate changed. HG-3 prep remains checked and local-only; HG-2 stays parked at step 1.

### Previous live checkpoint — 2026-09-24 06:46 UTC — #580 database fixture repaired; merges paused

#580's first exact-head Database foundation run 35965366147 failed only because two generic pgTAP suites still expected the prior schema head/runtime floor. The eight schema-state assertions and one Sending head assertion were corrected to `20260923220000`, independently reviewed, and passed 40/40 plus 54/54 against a fresh private loopback 56122 rig with all 254 migrations. The rig was removed. Test-only commit `e657adf69` was pushed to #580; new Database run 35966035590 is active and Verify 35966035618 was pending at this checkpoint. #577's Database remains green and Verify 35963481532 is still in browser tests. The earlier #580 Verify from `6fbb69e61` is no longer exact-head evidence. No merge, ancestry merge or retarget occurred. The isolated HG-3 prep branch `994121ab3` passed its full pinned Node 24 `pnpm check` (2,942 web tests, workflow tests and both builds); it is clean and remains local-only. HG-3 itself is unstarted and HG-2 stays parked at step 1.

### Previous live checkpoint — 2026-09-24 06:38 UTC — merges still paused

The owner still has all PR merges, local ancestry merges and descendant retargets paused during Shivam's staging work. #573–#576 exact-head Verify and Database foundation are green; #581 also has both checks green. #577's repaired Database foundation is green, but Verify 35959168789 finished red on a test locator strict-mode collision: `getByText('Edited')` matches both the synthetic edited message body and the exact Edited caption. The earlier malformed fake timestamp is fixed; this is a separate test-only locator issue. A minimal one-line exact-text fix passed independent review and was committed/pushed to #577 as `cfed9690b`; fresh Database 35963481285 is green; Verify 35963481532 is still running. #578 and #579 have older red Verify jobs from the inherited malformed fake timestamp and need ordered restacks only after the pause. #580's older red Verify also found the post-intro Submit issue below. No merge or retarget followed. No hosted settings or shared QA rig changed.

The guarded, synthetic-only HG-3 snapshot helper/report now passed its expanded final 561xx replay, independent review, and a local commit `2cac5cacd` on `test/slack-hg3-snapshot-rehearsal`. It verified exact migration set and 75-table target blankness, effective loopback listeners, source/target runtime logins, a two-phase GraphQL ACL restore, rollback retention, fresh fake Auth password sign-in and Auth/REST/Storage/GraphQL API smokes. Actual HG-2→HG-3 copy, owner Auth gate, callbacks and invitations remain unrun. The local runbook/third-candidate branches remain unpushed.

Handoff J6 specifies that a later candidate reply after a sent intro reopens Triage for ordinary Reply with Submit off. #580's browser failure revealed that the protected Submit command still accepted another card. The owner confirmed that behavior and separately approved updating #580 with the reviewed shared migration while keeping all merges paused. Isolated branch `fix/slack-intro-resubmit` at `/private/tmp/provena-slack-intro-resubmit` has local, unpushed source commit `bb47a8638`; its reviewed change was committed and pushed to #580 as `6fbb69e61`, with fresh Verify and Database foundation running. The append-only `20260923220000` migration and application/UI/tests refuse a fresh Submit after durable sent intro while preserving completed idempotency replay. Independent review found and resolved a release compatibility issue: old web code cannot parse the new outcome, so the new migration and common runtime floor advance to `20260923220000`, requiring coordinated web and worker release. The 254-migration generic inventory/foundation test matches; the old scoped Sending staging bridge stays pinned to its reviewed prior release and must not be silently extended. A fresh disposable port-56122 rig replayed all 254 migrations; foundation pgTAP passed 51/51 and Slack pgTAP 115/115. Focused application/database/web tests passed 58/86/242, and hosted release-contract tests passed 33/33. Independent final review cleared the diff. The first full pinned `pnpm check` attempt passed lint/typecheck and 752 workflow tests but had four failures in unrelated Create Role/Outreach UI tests under short waits and a 15-second timeout while web/workflow suites ran together. Those four files passed in isolation (202/202). A second full run reduced the failures to one existing Publish dialog 15-second timeout under parallel load. Full pinned Node 24 `pnpm check` then passed with `VITEST_MAX_WORKERS=2` and `PNPM_CONFIG_WORKSPACE_CONCURRENCY=1`: all package tests (including 2,953 web and 752 workflow) and both builds green. The source worktree is clean. The earlier automatic approval-review rejection of a PRO-294 Linear comment was resolved by narrow owner permission; the brief progress note was posted. No PR merge, local ancestry merge, or descendant retarget followed the owner's pause. Hosted Slack remains off.

### Live checkpoint — 2026-09-24 05:35 UTC — merges still paused

The owner's merge pause remains in force during Shivam's staging work: no PR merge, local ancestry merge, descendant retarget, or hosted setting change. #573–#575 have exact-head Verify and Database foundation green; #576 Verify remains in browser tests with Database green. #577's repaired Verify remains in browser tests with Database green. #578's older Verify is red from the inherited fake timestamp and must be restacked only after the pause. #580's older Verify finished red in browser tests for two reasons: it inherited the test fake's invalid card timestamp already repaired on #577, and its phase-3 browser test exposed that Submit is enabled again when an introduced candidate replies. The SQL read advertises submission and the protected command accepts a new card after an approved submission; the intended post-intro behavior is awaiting the owner's product answer. Do not rewrite that test to pass without reconciling the command, read and UI.

An all-synthetic 561xx Supabase source and separate target proved a consistent full-database restore with one fake `.invalid` Auth user/Member/Company, 253 exact migrations and zero Storage objects/Vault secrets. A naive single-step archive restore fails because Supabase omits an extension-owned `graphql_public.graphql` definition but includes its ACL; a two-phase restore recreating that wrapper and replaying ACLs passed Auth sign-in, Auth user, REST, Storage bucket, and GraphQL API smokes. The isolated restore procedure is being documented and independently reviewed before any HG-2 snapshot. HG-2 has not been copied or touched and remains at step 1.

The guarded restore helper has now passed a final full synthetic 561xx replay, including checked local runtime-role provisioning, web/worker TCP protected-function checks and a fresh restored Auth password grant. It retains a target rollback database, and earlier failed synthetic attempts automatically restored the blank target. A private DB password never enters Docker arguments or logs. Its report/helper final diff still needs independent review before commit; the disposable target was released for a separate synthetic candidate-helper test. The script has **not** been used on HG-2.

HG-3 prep is local-only and unpushed at `994121ab3`. Its independently reviewed runbook now requires a unique, target-only synthetic third candidate for the already-known Pass: the existing HG-2 fixture candidates share a verified email, so passing any of them as already known would suppress the others. The third candidate needs single-membership sending ownership/execution evidence; the existing role-wide helper would change Jordan and Casey's contact methods. Its separate helper is documented below. `HG3_SOURCE_QUIESCENCE.sql` now reports exact `supabase_migrations` count/head/version-set SHA-256 as well as the separate runtime ledger; the reviewed read-only query passed on the disposable synthetic source but has not run on HG-2. The runbook requires source TCP login proof, target-only runtime-role provisioning, extension-aware restore, retained rollback and Auth/runtime/API smoke. The reviewed synthetic restore report is local-only commit `0c9050399` on `test/slack-hg3-snapshot-rehearsal`; a guarded helper is in progress. No HG-3 service, callback, invitation or card has begun.

The separate local-only third-candidate branch `test/slack-hg3-third-candidate` is at independently reviewed `5a305510d`. It has exact 55942/project guards and a single transaction for one synthetic Person, enrollment, scoped Sending evidence, matched reply, Triage acceptance and readback; four fixed labels cover the builder's third card and a fresh owner set. On disposable 56112, two distinct synthetic candidates reached `replied`, each left only the expected pending enrollment-stop and reply-classify outbox lineage while workers were stopped, and a duplicate label wrote nothing. Focused tests 2/2, TypeScript, ESLint and Prettier passed. This helper has not run on HG-2 or actual HG-3.

Read-only callback review found that switching the Spike app back to HG-2 after HG-3 posts cards would orphan those cards in the older HG-2 database. The reviewed, local-only HG-3 prep commit `c55ba18f9` keeps HG-3 the exclusive callback owner through the owner's walkthrough, preserves completed builder cards, and prepares fresh unsubmitted synthetic candidates for the owner's step 1. HG-2 cannot be interactive at the same time. Any later switch requires finished owner walkthrough, static card updates/no live buttons, retained HG-3 evidence and an explicit late-reply disposition. No callback or hosted setting changed.

### Live checkpoint — 2026-09-24 05:12 UTC — merges paused

The owner explicitly paused **all merges** while Shivam deploys staging.
Do not merge PRs or create new local ancestry merge commits until the owner
resumes the train. Continue isolated fixes, reviews and CI watch; do not
change staging or hosted Slack activation. #573 exact Database CI is green,
Verify still running. #576 was independently reviewed, passed full pinned
Node24 check and pushed `517b90c5d` on exact #575; fresh Verify
35958512653 and Database 35958512718 are running. #577's staged ancestry
merge was aborted in response to the pause, leaving its old branch head
`61ef87e5e` for an isolated test-only repair.

#577 and inherited #578 exact Verify failed the same deterministic
`thread_edit` browser child with `payload_invalid`. Root cause: the test-only
Slack fake's posted root timestamp converted 15 hexadecimal UUID digits to
decimal, producing up to 19 seconds digits, while the callback schema allows 16. The earlier thread-reply write accepts up to 20 and therefore passed.
A two-file #577 repair now emits current epoch seconds plus six
fractional digits and tests the fake roots against the actual callback
schema. Focused 3/3 passed, independent review passed, full `pnpm check` is
green (2,942 web tests, 752 workflow tests, both builds). Ordinary fix
`6ee511b33` was pushed to #577 with fresh Verify 35959168789 and Database
35959168667 queued. Await owner resume
before any ancestry restack or merge. #580's old Verify may show the same
failure; its Database CI is green.

HG-3 prep remains local and unpushed. Its runbook clarifies that the builder
runs the sandbox checklist after #576/#581 merge and safe, exclusive handoff;
the port composition with exact #581 was independently reviewed and committed
as `dabb403d3`. No HG-3 service, callback or invitation was started. The
combined branch passed 162 focused config tests and a config TypeScript
check using existing read-only dependencies; full `pnpm check` remains
before any PR. Independently reviewed local commit `f585a3c19` adds
`HG3_SOURCE_QUIESCENCE.sql`, a read-only count-only preflight. It has not
been run against HG-2; a pending synthetic card or active worker blocks
the snapshot, and stored channel health still needs live Slack proof.
The database copy method remains unproven: full `pg_dump -Fc` covers Auth,
Storage metadata and migration ledgers, but restoring into Supabase's
already-initialized `postgres` database can conflict; Storage object bytes
are outside the dump. An all-synthetic disposable source/target rehearsal
is under way on separate ports before any HG-2 snapshot or HG-3 start.

### Live checkpoint — 2026-09-24 05:03 UTC

#572 is merged. #573 exact `b9f5e5406` Verify and Database CI remain in
progress with no reported failure; merge it only when both pass and GitHub
reports CLEAN. #574 was independently reviewed, passed full pinned Node24
`pnpm check`, and pushed exact #573 ancestry as `52f547f13`; fresh CI is
running. #575 was independently reviewed, passed full pinned Node24 check
(2,927 web and 752 workflow tests, both builds), and pushed exact #574
ancestry as `c7183f957`; fresh Verify 35958169802 and Database 35958169805
are in progress. #576 has staged exact #575 ancestry with no content diff;
independent review and full check are under way. Continue ordered merges and
retargets top-down through #580; use exact-head CI for every merge.

HG-3 prep remains local and unpushed at `3e3e7351c` after independent review.
Its runbook now rehearses full migrations on a separate disposable database,
then restores a quiescent, consistent synthetic HG-2 snapshot to a blank HG-3
target and forward-applies only missing migrations. Never reset the populated
target. No HG-3 service, Slack callback or invitation has started. HG-2 remains
connected and ready at step 1 for the owner.

### Live checkpoint — 2026-09-24 04:52 UTC

#572 merged main as `27625baba47534722324afbf95733db95707682a`
after exact Verify 35952953970 and Database 35952953994 passed.
#573 independently reviewed exact new-main ancestry, passed full
pinned Node24 check and pushed `b9f5e5406` with fresh Verify
35957471043 and Database 35957470940 queued. #574 is retargeting on
that head; the ordered train continues through #580. #580 final
pushed head `e22352019` has fresh Verify
35957065988 and Database 35957066032 pending. The committed #580
handoff will receive this checkpoint when its predecessor train next
restacks; this root copy is the live recovery entry point.

HG-3 prep is a reviewed, unpushed isolated branch
`chore/slack-hg3-prep` at `49a7b220e`: exact local-only port admission
and `docs/plans/slack/handoff/HG3_RIG_PREP.md`, 37 focused tests and
typecheck green. It started no service or Slack action. After #576
and #581 integrate, reconcile their port config, park HG-2 workers,
prove a quiescent synthetic database snapshot and exclusive callback
handoff, then use the existing sandbox channel without a new email.

HG-2 passed Thar Test's first card/button refusal, withdraw and
resubmit checks. The Approve intro click returned the specified SL22
temporary refusal and persisted no decision. Withdrawal removed the
first root's controls and added its no-action-needed thread reply;
resubmission created a distinct second Slack root and Triage OS18
points to it. The owner-controlled work account joined the private
test channel, then the Provena app was explicitly removed in Slack.
Provena Company OS7 names the absent bot. The long-thread synthetic
Casey was submitted while it was absent; Triage held the card with
`bot not in channel`, and one channel-unhealthy task opened. The
`submission_delivery_failed` task did not appear.
The reviewed contract holds without a post attempt once OS7 is
known: only `slack_channel_unhealthy` is expected. A distinct
definite post refusal from a recorded-healthy channel produces OS17
and `submission_delivery_failed`; a private pgTAP regression covers
the known-unhealthy path. The bot was restored; Provena reobserved
the channel as Connected and automatically posted Casey's held card.
Triage OS18 links to its root, and the Slack thread has three replies,
including “(continued, 2 of 3)” and “(continued, 3 of 3).” The
separate definite-refusal branch also passed against Slack: the bot
was removed while the stored channel was healthy, a third synthetic
Jordan attempt reached OS17 with `bot not in channel`, and exactly
one `submission_delivery_failed` task opened. Restoring the bot and
pressing Retry posted the same attempt (no duplicate Submission) and
completed both the submission and channel tasks. The Role Outreach
Members rows showed OS30. [PRO-282](https://linear.app/provena-os/issue/PRO-282/hg-2-human-gate-2-submit-see-the-card-withdraw-break-delivery)
records the builder gate; its checklist now distinguishes the two
failure paths. Jordan's latest card was withdrawn and Triage shows
Submit again, leaving the connected private rig at step 1 for the
owner's walkthrough. Hosted Slack remains off; no real candidate or
client was put on a card.

#580 merged exact new #579 `58e7084f69ff45af7959707bc20ae71e43c5b128`
as an independently reviewed, content-identical ancestry merge
`eb04b412e`; its final pinned Node24 full check passed (2,952 web,
752 workflow tests and both builds). The reviewed acceptance head
`b33cdf3dd` pushed to [PR #580](https://github.com/provena-eng/provena-os/pull/580),
with fresh Verify and Database CI active. #579 itself passed independent review and full
pinned Node24 check, and pushed for fresh CI. #578
Database is green, Verify active. #572's exact Verify browser run
remains the first ordered merge gate.

### Live checkpoint — 2026-09-24 04:08 UTC

HG-2's owner-controlled Thar Test accepted the private
`#provena-warp-hg2` invitation after separate Slack and Developer
sandbox sign-ins. Slack and Provena both show one client-side member;
Provena's Company card is Connected. The previously held Jordan
Interesta synthetic submission posted a single root card with the
submitted note, Approve intro/Pass controls and “No LinkedIn on
file.” The signed callback gateway accepted `channel_shared` and
`message:channel_join`; hosted Slack remains off. Triage receipt,
card button refusal, withdrawal/resubmit, bot removal/recovery and
long-thread checks remain. The isolated web server was restarted on
pinned Node24 after a slow dev compilation; the Triage route is
recompiling.

#578 inherited reviewed #577 repair as
`6ab827053b8d2f1170affb38eac9af6f003c4369` after independent
review and full check; its fresh CI is active. #580 committed its
reviewed #577 merge as `798e74ad5`; it still needs new #578/#579
lineage, final full check, push and exact CI. #572 fresh Database is
green and Verify is in browser tests. #577 exact repair CI is active.
The ordered merge train still waits on each exact-head green gate.

### Earlier live checkpoint — 2026-09-24 03:54 UTC

#569 merged main as `c82a146386560c265cb97e2b47a2227a57ba6568`
after exact Verify 35949010320 and Database 35949010473 passed.
#572 restacked on that exact main merge as
`521512786a5a7d70feaac5b793da417b1e4e1e76`, passed independent
review and full pinned check, and pushed; fresh CI is active. The ordered
train remains #572 through #580; do not substitute prior CI for a
retargeted head. #573–#576 remain pushed on their exact preceding
heads with earlier full checks and fresh CI in progress.

#577's repaired exact #576 head is
`61ef87e5e6c8e6f2886282e6b6ff036042e8d611`. The old browser
Verify failed the synthetic `thread_edit` child. Private 55838 replay
found stale fixture timestamps and a revision count on the email
conversation. Both test-only fixes and a fixed-vocabulary child
diagnostic passed independent review, a fresh full check, 251 private
migrations and 67/67 thread pgTAP assertions; fresh CI is active.
Do not integrate #577 until exact-head browser CI passes. #578
Database foundation is green, Verify is
active; the owner approved its reviewed shared migration once ordered
predecessors and exact-head CI are green. #579 remains pushed with
review and full check, CI active. #580 committed its reviewed #579
integration as `a89895742`; a provisional full pinned check passed
(2,952 web, 752 workflow tests and both builds). It still needs the
final reviewed #577 head, final full check, push and fresh CI. #581
has green CI but remains held as a sibling to avoid retargets.

HG-2 remains on its isolated ports and verified narrow tunnel. The
synthetic first submission is held until Thar Test joins. The owner
supplied the first one-time code, but Slack's app reused the existing
owner session; that workspace session was signed out. The separate
Developer-sandbox sign-in passed its CAPTCHA and the owner supplied
its second one-time code. Slack now visibly identifies the account as
Thar Test. The private invitation is not yet accepted; the browser
app's navigation clicks are under investigation. The owner approved
adding their work account
to the private channel for the later bot-removal check. No card has
posted, and hosted Slack remains off.

### Earlier live checkpoint — 2026-09-24 03:34 UTC

#569 exact `0da2a8e18` Database foundation 35949010473 is green;
Verify 35949010320 is running browser tests. Merge only when the
exact Verify and GitHub mergeability pass. #572 exact #569
`66965d19a`, #573 exact #572 `afb63afac`, #574 exact #573
`9f28c3ac0`, and #575 exact #574 `64853a70a` each passed
independent review and full pinned Node24 `pnpm check` before
pushing. Their fresh CI is active. #576 exact #575
`841409ea5c17af90bf339b955b3ae28169bc8fbe` passed independent
review and full check, then pushed; its fresh CI is active. #577
stages exact #576, passed independent review, and is in full check.
#581's isolated
HG-2 port allowlist PR has green Verify and Database, but its
sibling merge is held to avoid another main retarget.

#578's corrected exact head
`6842b4b9aa1d613a8e222788acc79c0d9189dcb4` passed a private
253-migration replay, pgTAP/Prisma drift, independent review and
a second full Node24 check after repairing the historical suite166
floor expectation. Its exact Database foundation 35950168348 is
SUCCESS; Verify 35950168351 is active. #579 exact #578
`3e50b65639c47c296918c7fe7abf38e056f5895a` passed review
and full check (2,952 web/752 workflow tests and both builds)
and pushed; fresh Verify 35951508434 and Database 35951508520
are active. #580 stages that exact predecessor without conflicts.
The latest live HANDOFF/PROGRESS are synced into its final docs
lane and passed independent review; full check, commit and fresh
CI remain. The owner approved #578's reviewed shared append-only
migration for ordered integration after exact-head green CI. Hosted
Slack activation remains off.

HG-2 runs only on private Supabase 55930–55934, web 3110,
workflows 3113, Inngest 8398/8399 and a bounded signed callback
gateway on 55936. The distinct HTTPS tunnel is verified and the
Provena Spike app's Events/Interactivity callbacks point to it.
Private `#provena-warp-hg2` was created and its invitation sent
only to owner-controlled Thar Test. The private Triage inbox is
on (Reply Send off); Jordan Interesta's clearly synthetic
submission is held pending actual client membership. No card
has posted. Slack's Thar Test CAPTCHA was completed with owner
approval, and a fresh one-time code was sent to the owner-controlled
address; the narrow code handoff is pending. The owner also approved
adding their work account to this private channel for the later
bot-removal check. The rest of HG-2's
checklist, HG-3/HG-4 and the owner-only staging intro remain.

### Earlier live checkpoint — 2026-09-24 02:56 UTC

#569's ancestry-only main merge passed independent review and full
Node24 `pnpm check` (2,869 web and 726 workflow tests, both builds),
and pushed `0da2a8e1821b31ea34dd62b0e645a9d99f0e427f`.
Fresh Database 35949010473 and Verify 35949010320 are running.
#572 has staged that exact predecessor, passed independent review,
and awaits the full-check slot. The merge train remains #569, then
#572 through #580. #581 is the sibling local-port allowlist PR.

HG-2 runs on private Supabase 55930–55934, web 3110, workflows
3113, Inngest 8398/8399 and callback gateway 55936. Synthetic
operator/candidates are seeded in 55932, and Inngest shows the
Slack functions registered. ngrok reused HG-1's public hostname,
so it was stopped. A separate Cloudflare quick tunnel now exposes
only the signed, bounded POST gateway at
`https://exp-wishing-chapel-jobs.trycloudflare.com/api/slack/events`.
External negative probes returned 404 for GET and unrelated paths,
401 for unsigned POST. Slack verified and saved that Events URL;
Interactivity also points there. Chrome signed into the synthetic
HG-2 Company page through the private local login bridge. The
browser-client DOM text/evaluate redacted the invite email field,
but its screenshot visibly confirmed the exact owner-approved Thar
Test address. Create and invite was submitted; the UI says
"Creating the channel…". Verify provision, invitation and actual
membership before sending any card.

Update at 03:01 UTC: Provena now shows private
`#provena-warp-hg2` waiting for Warp Sandbox HG2 and says its
invitation was sent only to `owner-controlled Thar Test sandbox address` on Sep 24.
Cards remain held. Slack's Thar Test sign-in presented a reCAPTCHA
before it sends an OTP; action-time approval is pending. Do not
access Gmail inbox; request only the one-time code after CAPTCHA.
The private web process was restarted with only its local Triage
inbox gate enabled; Reply Send stays off. Triage shows the four
synthetic fixture threads. Jordan Interesta was submitted with a
clearly synthetic two-sentence note. The modal showed "No LinkedIn
on file" and the thread now says "Submitted by HG2 Synthetic
Operator on Sep 24 · Waiting for Warp Sandbox HG2 to join Slack."
No card posted while membership is pending.

#578's append-only `20260923210000` ledger correction and shared
deployment/hosted inventory updates passed private 253-migration
replay, relevant pgTAP and Prisma zero-drift checks, focused hosted
tests, and final independent staged review. The late review caught
stale deploy-staging head/floor checks, now fixed and focused tests
25/25 green. Full pinned Node24 `pnpm check` is running before
commit/push. Coordinate this shared migration with the owner before
merging #578; hosted Slack activation remains off.

Update at 03:08 UTC: #578 first reviewed head `cb5cc16f5` passed
full Node24 locally and pushed, but Database foundation found one
historical suite166 expectation still asserting the intentionally
superseded `23073824` floor (132 other SQL suites passed). The
database lane changed only that strict final-ledger expectation to
`23140000`; independent review and private 55832 suite 7/7 passed.
Its second full Node24 check is finishing before a fresh head/CI.
#579's staged old #578 ancestry merge is deliberately uncommitted
and must be restaged on the corrected exact #578 head. Owner
coordination for the shared migration was requested asynchronously.
#581's isolated HG-2 local-port allowlist PR has exact-head Verify
and Database foundation green, but is held as a sibling of #568
until a safe merge slot so it does not force extra retargets of
#569 and the stacked train.

### Earlier live checkpoint — 2026-09-24 02:40 UTC

#568 SLK-07 merged main at `cc6c38bf22e7fd92703ff917c6f7baca1f86b183`
after exact-head Verify 35942906884 and Database 35942906477 both
passed; PRO-279 is Done with completion record. #569 automatically
retargeted to main but GitHub marks it BEHIND under strict Verify;
the old #568 head and merge commit have identical trees, so #569
is taking an ancestry-only forward merge, independent review, full
check and fresh CI before its own merge. Its ticket is PRO-283.

HG-2's separate Supabase project on 55930–55934 started after the
merge; source fork/helper/gateway remain private. No synthetic
seed, Slack invite, card, tunnel or callback yet. The HG-2 Inngest
container-to-loopback SDK reachability still needs live proof.

#578's private 252-migration replay found the already-merged
`20260923200000` Sending revision lowers the recorded runtime
floor after SLK-15's `20260923160000` revision. Do not rewrite
the already-merged migration. The database lane is adding an
append-only `20260923210000` ledger correction, with exact lineage
preflight, to restore floor `20260923140000`; final inventory will
be 253. Root reconciled hosted inventory/docs/bridge, focused
hosted tests will run once source is staged. This shared migration
must be independently reviewed, rehearsed on private 55832 and
coordinated with the owner before PR integration.

### Earlier live checkpoint — 2026-09-24 02:33 UTC

#577 inherited exact #576 `4e6fb608b` and preserved the
status-aware decision-card timestamp projection (byte-identical
to the reviewed #578 fix). Independent package/database reviews
and full pinned Node24 `pnpm check` passed (2,942 web/752 workflow
tests and both builds); it pushed
`e858482d79f692b9e027193793f5250ed05183a2` to #577.
Fresh Verify 35947710394 and Database 35947710335 are active.
SLK-14 is PRO-290 In Review; HG-3 is PRO-289 Backlog.
#578 is aborting only its stale uncommitted predecessor merge,
then staging this final exact head. #568 browser Verify remains
active on its green-Database, mergeable head; HG-2 remains off.

### Earlier live checkpoint — 2026-09-24 02:28 UTC

#576's exact #575 `930fa1309` merge retained sanitized Sending
message history plus Slack client-state, thread and decision UI.
Independent workflow/database review, 203 focused tests and full
pinned Node24 `pnpm check` passed (2,942 web/752 workflow tests,
both builds). It pushed `4e6fb608b0e4e3a865ebd042bf35bcebdf037753`
to #576; fresh Verify 35947301143 and Database 35947301220
queued. #577 is staging that exact predecessor next while #578
and #579 prepare ancestry-only plans. #568 browser Verify remains
active, so no merge or HG-2 activation yet.
HG-2 tunnel review found ngrok 3.39 has no Host-rewrite flag;
the gateway now accepts only an exact configured `.ngrok-free.dev`
Host (plus loopback), and syntax/independent review passed. Use a
distinct HG-2 hostname and retarget the two sandbox app callback
URLs: reusing HG-1's old hostname could deliver old-channel events
to the new rig. No tunnel/service has started.
The private Inngest command uses 8398/8399 but its container SDK
URL may not reach workflows bound to loopback 3113 through Docker
Desktop's host gateway. Verify actual function registration before
HG-2 delivery; if absent, add a bridge-only relay, without widening
the workflows listener to the LAN. No Inngest process has started.

### Earlier live checkpoint — 2026-09-24 02:22 UTC

#575's exact #574 `e8f49822f` reconciliation preserved Tasks
timers, Sending allowances and both Slack functions in the
staging/production inventories. Independent package review and
full pinned Node24 `pnpm check` passed (2,927 web/752 workflow
tests and both builds). It pushed `930fa1309` to #575;
fresh Verify 35946896111 and Database 35946895848 are active.
#576 is staging that exact predecessor and reconciling the known
Sending/Triage and Slack client-state overlaps. #569's corrected
Database is green; #568's browser Verify remains the first merge
gate. HG-2 remains off.
#572's corrected exact-head Database foundation 35945831179 is
green; its Verify continues. #569 Verify entered browser tests at
02:24:22 UTC after its Database passed.
#576 staged exact #575 with two Triage conflicts resolved: the
guarded client-state read, sanitized Sending messageBodies and Slack
thread/decision panels all remain. Seven focused files passed 203
tests plus web typecheck/lint/format. Independent workflow review
passed; full check is starting before commit.

### Earlier live checkpoint — 2026-09-24 02:16 UTC

#574 inherited exact #573 `16f8c2713` with only the reviewed
colour-policy timeout line. Independent database review and full
pinned Node24 `pnpm check` passed (2,896 web/748 workflow tests
and both builds); it pushed `e8f49822f` to #574 and PRO-286
remains In Review. Fresh Verify 35946511026 and Database
35946511085 are pending/running. #575 is staging that
exact predecessor next. #568's browser Verify remains active;
no merge or HG-2 service yet.
#575 then staged exact #574 with one shared environment-access
conflict resolved to retain Tasks timers and Sending allowances;
its four shared-file overlaps passed independent package review.
Focused config/Tasks/staging checks passed; full check is running.
#569's corrected exact-head Database foundation 35945520358
passed at 02:19:43 UTC; Verify remains active. #568's browser
Verify remains the first merge gate.

### Earlier live checkpoint — 2026-09-24 02:12 UTC

#573 inherited final #572 `2988f1e65` cleanly, with only the
reviewed colour-audit timeout in the cached merge. Independent
database review and full pinned Node24 `pnpm check` passed
(2,896 web/726 workflow tests and both builds). It pushed
`16f8c2713b69de8541f90ad725305658fcd899cf` to #573;
fresh Database foundation 35946195407 is queued and Verify is
attaching. #574 is taking that exact predecessor next, then #575
and #576 in separate lanes. #568 remains mergeable with Database
green and browser Verify in progress; HG-2 remains off.

### Earlier live checkpoint — 2026-09-24 02:08 UTC

#572 inherited final #569 `9da89f74c` without conflicts; the only
cached change was the reviewed, byte-identical colour-audit timeout.
Independent reviews and full pinned Node24 `pnpm check` passed
(2,871 web/726 workflow tests and both builds). It pushed
`2988f1e65`; fresh Database foundation 35945831179 is running
and Verify is attaching. #573 has staged this exact head cleanly,
with 15 SLK-10-owned paths relative to its predecessor; independent
review and full check are in progress. #568 remains exact-head
mergeable on current main `b60ecf425`, Database green and Verify
in browser tests. #569's corrected exact head has both fresh checks
running. The owner has approved the isolated HG-2 sandbox invitation
and narrow signed callback tunnel; neither runs before #568 merges.
The private HG-2 control helper and runbook now pin the final #568
head `f035b30d3` in their ancestry gate; independent database review
confirmed 55932-only fixture connections and no printed secrets.
The isolated HG-2 ports remain free and no service has started.
Old #577 Database failure 35942559137 was isolated to the generic
campaign-sequence first-write concurrency check, which prints no
underlying error. #577 did not change that script or migrations;
adjacent #576 and descendant #578 passed the same step. Treat it as
unresolved timing evidence, and require fresh final-head Database CI
before #577 merges; investigate if it repeats.
Read-only #576 preflight against incoming #558 identifies shared
Members/Triage files where both Sending reply-status/messageBodies
and Slack clientState/thread/decision copy must survive. Review the
combined `members-status`, `thread-pane`, `thread-data`, `view-model`
and `en.json` plus their focused tests after final #575 restack.
#577 has an uncommitted runner line identical to the fix already
committed in #578; after final #577 lands, abort #578's stale staged
merge and inherit the new exact predecessor so the identical edits
coalesce without another fix commit.

### Earlier live checkpoint — 2026-09-24 02:04 UTC

#569's one-line colour audit timeout repair passed independent
review, full pinned Node24 `pnpm check` (2,869 web/726 workflow
tests and both builds), and pushed as
`9da89f74cf077f3cf970404b64984619d7245607`.
Fresh Verify 35945520732 and Database foundation 35945520358
are active. #572 staged that exact head in a clean ancestry-only
merge; independent workflow review verified the only cached diff
is the byte-identical one-line timeout and all 251 migration/
Prisma blobs are unchanged. Its full Node24 check is running.
No private database replay is needed for this docs/test-only
inheritance. #568 fresh Database green, browser Verify active.

### Earlier live checkpoint — 2026-09-24 02:02 UTC

#569's single-line repository-wide semantic-colour audit timeout
repair passed independent database review with the exact audit and
assertion unchanged. Its full pinned Node24 check has passed
2,869 web and 726 workflow tests; web/workflow builds are still
finishing before commit/push/fresh CI. #572 preflight confirms its
own files do not overlap this line, so the downstream restack
should be ancestry-only. #568 fresh Database remains green and
Verify stays in browser tests. #574's pushed old-lineage head is
reviewed/full-check green but will inherit final #569 ancestry
before it can merge. No HG-2 action yet.

### Earlier live checkpoint — 2026-09-24 01:57 UTC

#574's exact #573 restack passed independent review and full pinned
Node24 `pnpm check` (1,470 scripts, 2,896 web/748 workflow tests,
both builds). It pushed `43113d285` to #574; fresh Verify
35945061846 and Database foundation 35945061835 are active.
PRO-286 remains In Review with validation record. This head will
need an ancestry-only restack because #569's exact head
`9b53f7dfe` Verify 35943430970 failed only the repo-wide
semantic-colour scan timing out at its default 5 seconds on the
expanded tree (2,868 other web tests passed); Database foundation
passed. The #569 owner proposes a one-line 20-second budget for
that same exact audit/assertion; focused 208/208 passed, independent
review and full check/fresh CI pending. After it pushes, #572→#574
must inherit final predecessor heads and rerun checks. #575
staging is held until then. #568 fresh Database is green, Verify
is in browser tests, so no merge/HG-2 yet.

### Earlier live checkpoint — 2026-09-24 01:52 UTC

#574 staged exact #573 `1d7596c10` with no conflicts. The staged
tree differs from the new predecessor in only 28 SLK-11 paths.
Independent database review confirmed the 10-minute thread-sync
function is registered once and returns disabled before provider
work while the exact Slack gate is off. Staging 53 and production
51 function inventories and production recovery manifest 51 retain
the sync ID. Focused route/worker 41/41, Slack client 20/20 and
staging workflow 25/25 passed. Full pinned Node24 `pnpm check`
is running before commit/push/fresh CI. #568 fresh Database is
green and Verify is now in browser tests; no merge/HG-2 yet.

### Earlier live checkpoint — 2026-09-24 01:49 UTC

#573's exact #572 `4009b7ba8` restack retained 15 SLK-10-owned
paths and cleanly combined Slack's short interaction ACK pool with
the new Sending worker client methods. Independent review and full
pinned Node24 `pnpm check` passed (2,896 web/726 workflow tests,
both builds). It committed/pushed
`1d7596c10231f7fb6c20537ea86c168ed0333dee` to #573;
fresh Verify 35944527689 is queued and Database foundation is
attaching. PRO-285 remains In Review with an exact-head record.
#574 is staging that exact predecessor next; seven additive
shared-file overlaps were identified read-only. #568's fresh
Database foundation is green, Verify remains in repository checks;
no merge or HG-2 sandbox action yet.

### Earlier live checkpoint — 2026-09-24 01:45 UTC

#568 exact reconciled head `f035b30d3` passed fresh Database
foundation 35942906477; Verify 35942906884 remains active, so no
merge or HG-2 action yet. #573 staged exact #572 `4009b7ba8` with
one clean auto-merged `packages/database/src/client.ts` overlap:
Slack's bounded interaction ACK pool profile and Sending's worker
calendar/identity methods both remain. Independent database review
passed. Focused DB/integrations and a serial 121/121 web rerun
passed; an earlier concurrent broad web run had two unrelated
Outreach timing failures. #573 full Node24 check now takes the
local slot before commit/push/fresh CI.

### Earlier live checkpoint — 2026-09-24 01:43 UTC

#572's reviewed/full-check-green reconciliation was committed and
pushed as `4009b7ba810281ea16a1a214201ed855897b39f7` on #569
`9b53f7dfe`. Fresh Verify 35944105778 and Database foundation
35944105774 are active. PRO-284 remains In Review with its exact
head, private 251-migration/466 pgTAP/two Prisma-drift and full
check evidence. #573 now stages that exact predecessor. #568's
fresh CI still gates the next merge and HG-2.

### Earlier live checkpoint — 2026-09-24 01:42 UTC

#572's independently reviewed 13-conflict reconciliation passed full
pinned Node24 `pnpm check` (2,871 web/726 workflow tests and both
builds), the private 251-migration replay, 466/466 relevant pgTAP,
two independent Prisma drift projections, 51/51 focused database
tests and 58/58 release scripts. The database lead is committing/
pushing the exact merge and will attach fresh CI; #573 waits for its
final SHA. #575's corrected head `a26a35a13` has now passed fresh
Database foundation 35941857964, confirming the dispatcher smoke
race repair under CI. Its Verify remains active. #568 fresh CI
remains the first merge gate, and HG-2 stays off.

### Earlier live checkpoint — 2026-09-24 01:40 UTC

#572's private database rehearsal is complete and green on 55832:
all 251 migrations replayed, pgTAP 01/02/63/170–174 passed
466/466, and two independent pinned Prisma `db pull --print`
projections from disposable schema copies matched the checked app
schema. The copies/check script were removed. The shared 54322
database was not touched; the private rig remains at checked head
`20260923200000`. Focused DB 51/51, backup 5/5, Prisma validation
and root release 58/58 passed. #572 full Node24 check continues
through architecture/environment checks. #573's read-only preflight
found one expected nonconflicting overlap in database client methods;
it waits for final #572 head. #568 fresh CI remains active.
The superseded #577 head `3858bbf76` had Database foundation
35942559137 fail the unrelated campaign-sequence first-write
concurrency smoke with a generic refusal. It will be restacked
onto #558/main and the moved phase-2 runner fix, then fresh CI;
investigate this smoke only if the final head repeats it.

### Earlier live checkpoint — 2026-09-24 01:39 UTC

#581's exact #568 four-path HG-2 rig restack passed independent review
and full pinned Node24 `pnpm check` (2,861 web/721 workflow tests,
both builds; config 429/429). It pushed
`e748eb89be3391dde4ecd0e75a305373904bb594`, with fresh Verify
35943781684 and Database foundation 35943781723 active. No HG-2
service, seed, callback, tunnel, app setting or Slack message ran.

#572's 13-conflict reconciliation passed independent staged-tree
review. The private 55832 rig replayed 251 migrations; pgTAP
01/02/63/170–174 passed 466/466 assertions. Prisma validation,
database Vitest 51/51 and backup tests 5/5 passed. A private
schema-projection drift check is in progress using pinned Prisma
against only 55832; the existing introspection helper points to
shared 54322 and must not be run. Full pinned Node24 `pnpm check`
is running on #572 before commit/push. #568 fresh CI is still
active, so no merge or HG-2 gate yet.

### Earlier live checkpoint — 2026-09-24 01:36 UTC

#572 staged exact #569 `9b53f7dfe` with 13 conflicts caused by
the #558/main Sending/Triage merge. The lead resolved deploy bridge,
docs and provisioner/test paths; the database lane resolved Prisma,
schema compatibility, backup classification and SQL tests. There are
no unmerged paths. Focused release tests 58/58, database tests 51/51,
backup tests 5/5, Prisma validate and diff check passed. An
independent cross-path review is under way. The private 55832 rig's
#568 evidence has been recorded; the database lane is resetting only
that disposable rig to rehearse #572's 251 migrations and pgTAP.
#581 exact new #568 rig restack has passed lint/typechecks and 721
workflow tests, with web tests and builds still running. #568 fresh
Database foundation is in backup recovery, Verify in repository
checks; neither has completed. No merge or HG-2 action yet.

### Earlier live checkpoint — 2026-09-24 01:34 UTC

#569's exact new #568 restack preserved its 24 SLK-08 paths and
resolved one environment-verifier overlap; independent review and
full pinned Node24 `pnpm check` passed (2,869 web/726 workflow tests,
both builds). It committed/pushed `9b53f7dfe1c34bb1d7160a00d7db4f13f7ac8e89`
on #568 `f035b30d3`. Fresh Verify 35943430970 and Database
foundation 35943431006 are active. #581's exact new #568 four-path
rig restack passed independent review and is taking the next local
full-check slot. #572 is staging exact new #569 in its isolated
worktree. #568's own fresh CI remains active; no merge or HG-2
sandbox action yet.

### Earlier live checkpoint — 2026-09-24 01:29 UTC

The owner approved HG-2's temporary narrow HTTPS tunnel on the
isolated 55936 callback gateway and retargeting the Provena Spike
sandbox app's Events/Interactivity URLs to it. This is additional to
the previously approved `provena-warp-hg2` channel and Thar Test-only
invitation. Neither approval has been exercised: #568's fresh CI is
still active, and no HG-2 service, tunnel, app setting, invitation or
message has run. #581 is staging exact new #568 for the rig.

#569 staged exact new #568 `f035b30d3`, resolving one config verifier
overlap while preserving Slack fixture and Sending operator allowances.
Focused checks and independent database review passed; full Node24
check is running before commit/push/fresh CI.

### Earlier live checkpoint — 2026-09-24 01:26 UTC

#568's #558/main reconciliation passed independent cross-path review,
full pinned Node24 `pnpm check` (2,861 web/721 workflow tests and both
builds), and the private 250-migration/targeted pgTAP rehearsal
recorded below. The merge commit `f035b30d3597e006193f823a0db26bae358e9137`
was pushed to #568 on exact main `b60ecf425`; the PR is mergeable,
with fresh Verify 35942906884 and Database foundation 35942906477
active. Its old CI success on `a386bced3` does not count for this
new head. No #568 merge or HG-2 sandbox mutation yet.

#569 is staging exact new #568 next. The #577 one-line browser
receipt fix passed independent review/focused tests but is left
uncommitted; its full check is held because #569 onward must first
inherit #568's new main reconciliation. #578's old staged #577
merge is likewise held for the final corrected predecessor chain.

### Earlier live checkpoint — 2026-09-24 01:24 UTC

#568 private 55832 rehearsal replayed all 250 migrations. Targeted
foundation, Sending and Slack pgTAP 01/02/63/170/171/172 passed
288/288. The full private pgTAP run had 129/131 suites green and
6,205 assertions; only rig-only Auth fixture/service limitations in
04 and Storage stub permissions in 42 failed, unrelated to Slack.
No shared stack was touched. #568 full Node24 check has reached web
and workflow tests after package checks passed so far.

Review of the downstream browser failure found that #577 itself
introduces `slack-phase2-journey.spec.ts` while its runner still
reads the withdrawal receipt for decision cards. The already
independently reviewed one-line status-aware receipt fix is therefore
being moved from #578's child-only head onto #577 before #577 merges.
#578's older staged ancestry remains uncommitted; after #577's
corrected head passes review/full check/fresh CI, #578 will abort
that staged merge and inherit the exact new head while retaining its
equivalent committed runner fix.

### Earlier live checkpoint — 2026-09-24 01:22 UTC

#568's exact reviewed `a386bced3` passed fresh Verify 35937292980
(including browser tests) and Database foundation 35937292956, but
main moved at that moment: unrelated Sending/Triage PR #558 merged
as `b60ecf42594dada6dfd5a842a7807f6230618442`, making #568
conflicting. No unsafe merge was attempted. In its isolated worktree,
the lead staged a no-commit merge of that exact main and resolved all
15 conflict paths across disjoint owners. Triage preserves both
sanitized message bodies and Slack delivery state (167 focused web
tests green); database preserves 250 migrations, checked head
`20260923200000`, web/worker minimum `20260923120000` and global floor
`20260923073824` (51 focused database tests green); root's
deploy/provisioner/docs/test reconciliations passed 63 focused script
tests. Independent cross-path review found one runtime-floor docs
mismatch, corrected before full check. All conflicts are staged,
`git diff --cached --check` is clean, and full Node24 `pnpm check`
is running. The private 55832 rehearsal rig was confirmed absent
and port-free; its 250-migration replay/pgTAP is starting separately.
No #568 push, merge or HG-2 sandbox mutation has occurred.

#576 and #577 inherited exact #575 smoke repair, passed independent
review and full Node24 check, and pushed as `fcc83f9c5` and
`3858bbf76` respectively; fresh CI runs are active. #578 stages
exact #577 next while preserving its committed browser receipt fix.

### Earlier live checkpoint — 2026-09-24 01:12 UTC

#575's independently reviewed two-file workflow-runtime smoke race
repair passed full pinned Node24 `pnpm check` (2,903 web/737 workflow
tests and both builds), then committed/pushed as
`a26a35a1364788d4df25a11ed081f6dca7276717`. Fresh Database
foundation 35941857964 is active and Verify 35941857958 is pending.
#576 is inheriting that exact predecessor next; each downstream PR
will receive its own reviewed restack, full check and fresh CI. #568
Database remains green and browser Verify remains active, so it has
not merged and HG-2 stays off.

### Earlier live checkpoint — 2026-09-24 01:08 UTC

#578's one-line phase-2 browser runner receipt correction passed
independent review, focused 3/3, and full pinned Node24 `pnpm check`
(2,918 web tests and both builds). It was committed/pushed as
`527172c7654a14bf2d1a1d6aee408adcd495d143`; fresh exact-head
CI is attaching. #575's two-file local workflow smoke race repair
passed root and independent database review and focused 23/23;
its full Node24 check now has the local slot. After its final push,
restack #576 → #577 → #578 → #579 → #580 in order, with review,
full check and fresh CI for each head. #579 still holds its old
predecessor merge staged and uncommitted; abort that staged merge
before inheriting the final #578 head.

### Earlier live checkpoint — 2026-09-24 01:05 UTC

#575's exact-head Database foundation 35939768900 failed its local
workflow-runtime smoke despite the fixture being published. A
scheduled generic dispatcher claimed and published the outbox event
before the test's explicitly invoked dispatcher run; that second
run correctly claimed zero, while the smoke incorrectly required
it to publish at least one. The failure is a test harness race, not
evidence of failed product dispatch. A bounded smoke-contract repair
is assigned in the isolated #575 worktree; it needs independent
review, full Node24 check and fresh exact-head CI. Downstream #576+
will need reviewed restacks after that repair. #578's independent
review of the status-aware browser runner projection passed; its
full check is running. No blocked PR is being merged.

### Earlier live checkpoint — 2026-09-24 01:03 UTC

#568 exact reviewed head `a386bced3` remains open: Database foundation
35937292956 passed, and Verify 35937292980 is still running browser
tests. HG-2 stays off until that exact head merges; the owner has
approved the private `provena-warp-hg2` channel and Thar Test-only
invitation. #581's exact-head Database foundation passed, its Verify
remains active, and the proposed HG-2 ports are still free. No HG-2
service, seed, callback, invitation or message has run.

The superseded #578 Verify exposed two deterministic phase-2 browser
failures in `slack-phase2-journey.spec.ts`: the test runner reported
`cardUpdated:false` despite one update call. The runner read the
withdrawal receipt `card_updated_at` for all statuses, while approved
and passed decision cards write `decision_card_updated_at`. A
status-aware test-runner projection is under independent review and
must pass full Node24 `pnpm check` and fresh exact-head CI before #578
can proceed. The third failure was the already corrected Tasks note
assertion. #579 has staged exact #578 ancestry, passed its full check,
and is deliberately uncommitted/unpushed until #578's final fix is
available; #580 will then inherit the final #579 head.

### Earlier live checkpoint — 2026-09-24 00:57 UTC

#578's independently reviewed exact #577 Tasks-assertion inheritance
passed full pinned Node24 `pnpm check` (2,918 web tests, 737 workflow
tests and both builds) and was pushed as `142622abf` on #577
`d0b124c42`; fresh Verify 35940768587 and Database foundation
35940768671 are active. #579 is staging that exact head next.
#568's exact-head Database foundation is green, Verify still in
browser tests, so no next merge or HG-2 sandbox run has occurred.

### Earlier live checkpoint — 2026-09-24 00:54 UTC

#577's independently reviewed exact #576 Tasks-assertion inheritance
passed full Node24 `pnpm check` (2,918 web tests, 737 workflow tests
and both builds), and was pushed as `d0b124c42` on #576
`a5897c06d`; fresh Verify 35940437581 and Database foundation
35940437438 are active. #578 stages that exact head with only the
reviewed one-line assertion; root and worker reviews passed and its
full check has the local slot. A read-only HG-1 browser revisit shows
the retired channel still has two members, with Thar Test shown as
the external member; it does not establish current Warp-owner
membership. The Add-a-person checklist line remains open. No Slack
change was made. #568's browser Verify remains active, Database green.

### Earlier live checkpoint — 2026-09-24 00:48 UTC

#576's independently reviewed exact #575 Tasks-assertion inheritance
passed full Node24 `pnpm check` (2,918 web tests, 737 workflow tests
and both builds) and was pushed as `a5897c06d` on #575
`190a276c1`; fresh CI is attaching. #577 stages this exact head
next. #568's exact-head Database foundation and #572's fresh
Database foundation are green, while their Verify jobs remain active.

### Earlier live checkpoint — 2026-09-24 00:45 UTC

#575 corrected exact head `190a276c1` has fresh Verify 35939768968
and Database foundation 35939768900 active. #576 stages that exact
head with only the inherited one-line Tasks browser assertion;
root and database independent reviews passed, and its full Node24
check is running. #568 exact-head Verify remains in browser tests,
Database green. The previous #575 red run cannot be used as evidence
for the corrected head.

### Earlier live checkpoint — 2026-09-24 00:44 UTC

#575's independently reviewed exact #574 ancestry plus one-line
truthful note-only Pass browser assertion passed final pinned Node24
`pnpm check` (2,903 web tests, 737 workflow tests and both builds)
and was pushed as `190a276c1` on #574 `3965b8eeb`;
fresh Verify and Database foundation are active. #576 stages this
exact head next. The previous #575 Verify failure on the old head is
superseded, but the new browser run must prove the correction.
#568's exact-head Database foundation is green and Verify remains
in browser tests, so the next merge is still pending.

### Earlier live checkpoint — 2026-09-24 00:39 UTC

#575's one-line browser expectation correction for the truthful
note-only Pass sentence passed root and independent worker review,
focused Prettier/ESLint and Tasks view-model/screen Vitest 16/16.
The independently reviewed exact #574 ancestry remains staged,
with only that spec line unstaged; a final full Node24 check is
running before the combined commit/push/fresh CI. No SQL or UI was
changed. #568's browser Verify remains active, Database green.

### Earlier live checkpoint — 2026-09-24 00:38 UTC

HG-2's read-only port admission at 00:38 UTC found no listeners on
55930–55936, 3110, 3113 or 8398/8399, with shared/HG-1 listeners
on their separate known ports. Private helper `inspect` passed and
config symlinks point only at the HG-2 worktree. PRO-282 comment
e1852d10 records the snapshot; recheck immediately before start.
No HG-2 service, seed, callback, invitation or Slack message ran.
#568's exact-head Database foundation passed and browser Verify
remains active. #575's prior-head browser failure is under the
one-line assertion correction described below.

### Earlier live checkpoint — 2026-09-24 00:36 UTC

#575's prior repaired head `a20fe906e` Verify 35934070470 failed
only `slack-tasks.spec.ts` line 25 after ten other Slack browser tests
passed. The fixture writes a note-only Pass reason `Synthetic note-only
Pass.`; the Tasks SQL/UI correctly projects it as a truthful sentence
ending `— synthetic note-only Pass.`, but the browser assertion expected
the shorter sentence without the note. The database lane is making a
one-line test expectation correction on its staged exact #574 head;
independent review, full Node24 check and fresh CI are required before
#575 pushes. No SQL or product UI change is indicated. #568's exact-head
Database foundation is green and Verify entered browser tests at
00:34:12 UTC; it remains the next merge gate.

### Earlier live checkpoint — 2026-09-24 00:34 UTC

#574's independently reviewed exact #573 ancestry-only restack passed
full Node24 `pnpm check` (2,872 web tests, 733 workflow tests and both
builds) and was pushed as `3965b8eeb` on #573 `f46d69a0c`;
fresh Verify 35939011485 and Database foundation 35939011470 are active.
#575 is staging that exact head next. #568's
Database foundation is green and its Verify remains in repository
checks, so the next merge is still pending. HG-2 remains prepared and off.

### Earlier live checkpoint — 2026-09-24 00:30 UTC

#573's independently reviewed exact #572 ancestry-only restack passed
full Node24 `pnpm check` (2,872 web tests, 711 workflow tests, both
builds) and was pushed as `f46d69a0c` on #572 `962234cdb`;
fresh Verify 35938664562 and Database foundation 35938664534
are active. #574 stages this exact head next. #568 exact-head
Database remains green, with Verify active before browser execution.

### Earlier live checkpoint — 2026-09-24 00:29 UTC

#568 exact reviewed head `a386bced3` passed fresh Database foundation
35937292956, including the local workflow smoke. Its Verify
35937292980 remains in repository checks before browser tests, so
the PR is still open and not merge-ready. #573's independently
reviewed exact #572 ancestry restack is in full Node24 check; lint,
typechecks and 711 workflow tests passed, with web tests/builds still
running. No HG-2 mutating action has run.

### Earlier live checkpoint — 2026-09-24 00:25 UTC

#572's independently reviewed exact #569 ancestry-only restack passed
full Node24 `pnpm check` (2,847 web tests, 711 workflow tests and both
builds) and was pushed as `962234cdb` on #569 `789c6ebb6`; fresh
Verify 35938324697 and Database foundation 35938324566 are active. #573
stages that exact head next. #568's fresh exact-head Database job is
in local workflow smoke and Verify is active; #568 has not merged.
HG-2 remains prepared and off after #581's reviewed full-check-green
push `39d09d97c`.

### Earlier live checkpoint — 2026-09-24 00:21 UTC

HG-2 prep #581's independently reviewed exact #568 ancestry-only
restack passed full Node24 `pnpm check` (427 config, 2,837 web, 706
workflow tests and both builds), and was pushed as `39d09d97c` on
#568 `a386bced3`; fresh CI is active. PRO-282 remains In Progress,
with the sandbox checklist unrun. The local check slot is now #572's
for its independently reviewed exact #569 restack. #568's exact-head
Verify and Database foundation remain active; no next merge yet.

### Earlier live checkpoint — 2026-09-24 00:19 UTC

HG-2's hardened private helper, runbook and generated 55932-only
synthetic candidate modules passed independent read-only review. The
helper validates TOML sections and rejects shared/HG-1 ports, pins
status URLs to private loopback ports, requires #568 ancestry on main
and rig HEAD plus an affirmative owner marker, and suppresses secret
output. Syntax, preparation and denied-mode smoke passed; no seed,
service, callback, invitation or Slack message has run. A manual
port-free check and affirmative marker creation remain before use,
after #568 merges. #581 full check is active; #572 waits for its slot.

### Earlier live checkpoint — 2026-09-24 00:18 UTC

The owner explicitly approved private `provena-warp-hg2` creation in the
Provena Spike sandbox and a single invitation only to owner-controlled
Thar Test `owner-controlled Thar Test sandbox address` after #568 merges. This approval has
not yet been exercised. HG-2 remains off while its private helper and
synthetic candidate producer receive independent review. #572 staged
exact #569 `789c6ebb6` with identical predecessor trees and no cached
diff; root and worker reviews passed. Its full check follows #581's
current local slot.

### Earlier live checkpoint — 2026-09-24 00:17 UTC

#569's independently reviewed exact #568 ancestry-only restack passed
full Node24 `pnpm check` (2,845 web tests, 711 workflow tests and both builds) and was
pushed as `789c6ebb6` on #568 `a386bced3`; fresh Verify and Database
foundation are queued. #572 is staging this exact head next. #581's
staged exact #568 ancestry passed root and database review and takes
the local full-check slot before push. #568's fresh exact-head Verify
and Database remain active, so #568 is not yet mergeable.

### Earlier live checkpoint — 2026-09-24 00:14 UTC

HG-2's unexecuted private control helper received independent review.
Before any mutating use it must validate the external Supabase ports by
TOML section and reject shared 54321/54322/55922 values, and require an
affirmative owner approval marker for the new sandbox invitation rather
than merely any answer. The helper owner is correcting both. A separate
55932-only matched-reply candidate producer is still needed; the checked
fixture helper is pinned to shared 54322/55922 and must not run. #581's
exact #568 staged ancestry passed root and database review. #569's full
Node24 check is still running.

### Earlier live checkpoint — 2026-09-24 00:12 UTC

#568's independently reviewed ancestry-only restack on merged main
`f778f5cb5` passed full Node24 `pnpm check` and was pushed as
`a386bced3`; fresh Verify 35937292980 and Database foundation
35937292956 are active. #569 stages exact #568 with an empty cached
diff and identical old/new predecessor trees; root, database and worker
reviews passed, and its full check is running before push. HG-2 prep
#581 is staging exact #568 separately; its private control helper is
drafted outside Git and unexecuted, pending review. No HG-2 service,
seed, callback, invite or Slack message has run.

### Earlier live checkpoint — 2026-09-24 00:10 UTC

HG-2 read-only runbook prep found the separate 55930–55936 / 3110 /
3113 / 8398–8399 rig can be started after #568 merges, but the shared
fixture helper hardcodes 54322/55922 and must not be used. The manual
gate needs a guarded 55932-only synthetic seeder, a fresh browser
profile, and a new sandbox channel; reusing the parked HG-1 channel
would bypass the Connect flow. An owner question is pending for creating
private `provena-warp-hg2` and inviting only owner-controlled Thar Test
after #568 merges. No HG-2 service, callback, invitation or Slack
message has started. #568's reviewed new-main restack is in full local
check; #573 exact-head Verify and Database are both green.

### Earlier live checkpoint — 2026-09-24 00:07 UTC

#580's independently reviewed exact #579 pending-card fixture
inheritance passed full Node24 `pnpm check` (2,928 web tests, 737
workflow tests and both builds) and was pushed as `994019edc`; fresh
CI is attaching. #568's exact new-main ancestry-only merge is staged
and independently reviewed by root and database lanes; its full check
now has the local slot before commit/push/fresh CI. #566 is merged as
main `f778f5cb5`; PRO-276/277 are Done with completion records.

### Earlier live checkpoint — 2026-09-24 00:04 UTC

#566 SLK-05/06 merged at 00:03:44 UTC as main
`f778f5cb5e78567d0820acf565db66184670019c`, after exact head
`e8545bf77` passed Verify 35931189131 and Database foundation 35931189115. #568 retargeted to that main commit and is BEHIND; its
prior green checks are stale for the new base. The worker lane is
restacking #568 in its isolated worktree for independent review, full
Node24 check and fresh CI before its merge. #579's exact #578 fixture
restack passed full check and was pushed as `44b1bc34d`; #580 stages
that exact head with only the reviewed fixture inheritance and is in
its own full check. HG-2 prep [PR #581](https://github.com/provena-eng/provena-os/pull/581)
is open and its sandbox checklist remains unrun.

### Earlier live checkpoint — 2026-09-24 00:00 UTC

The reviewed HG-2 local port branch is open as stacked [PR #581](https://github.com/provena-eng/provena-os/pull/581)
on exact #568 `05baf415d`, with full local check green and fresh Verify
and Database foundation active. PRO-282 remains In Progress with the prep
record; its sandbox checklist has not run. #579's exact #578 ancestry
restack is in full Node24 check. #566's Database check is green and its
browser Verify is still active; no next merge has occurred.

### Earlier live checkpoint — 2026-09-23 23:57 UTC

The separately reviewed HG-2 local port-admission branch `64197c25e`
passed full Node24 `pnpm check` (2,837 web tests, 706 workflow tests,
427 config tests and both builds). Its stacked PR on #568 is being
opened; no HG-2 service, callback, invitation or Slack message has
started. #579 stages exact #578 `0e4907196` with only the previously
reviewed pending-card fixture change; root, database and package reviews
passed, and its full check takes the local slot. #566's Database
foundation remains green and browser Verify active, so it remains the
next merge gate.

### Earlier live checkpoint — 2026-09-23 23:52 UTC

#580's reviewed full-check-green one-line inheritance was pushed as
`105181b05` on #579 `1bc77fe04`; fresh Verify and Database foundation
are active. #578's independently reviewed exact #577 pending-card fixture
inheritance also passed full Node24 `pnpm check` and was pushed as
`0e4907196` on #577 `b593fabe1`; fresh CI is attaching. The isolated
HG-2 port branch takes the local check slot next. #566's Database
foundation remains green and its browser Verify active, so no next merge
has occurred.

### Earlier live checkpoint — 2026-09-23 23:49 UTC

#580's independently reviewed exact #579 one-line strict-acceptance
inheritance passed full Node24 `pnpm check` (2,928 web tests, 737 workflow
tests and both builds); its commit/push for fresh CI is next. #578's
independently reviewed exact #577 pending-card fixture inheritance takes
the local full-check slot now. #575's repaired Database foundation is
green while its Verify is still active. #566's exact-head browser Verify
still gates the next merge.

### Earlier live checkpoint — 2026-09-23 23:45 UTC

#577's independently reviewed exact #576 Tasks-fixture ancestry restack
passed full Node24 `pnpm check` (2,903 web tests, 737 workflow tests,
both builds) and was pushed as `b593fabe1` on #576 `e6f4d3416`.
#578 is staging this exact head next. #580 takes the isolated full-check
slot for its reviewed #579 inheritance, followed by the HG-2 port branch.
#566's fresh browser Verify is still running; no next merge has occurred.

### Earlier live checkpoint — 2026-09-23 23:44 UTC

#579's independently reviewed strict-acceptance ancestry restack passed full
Node24 `pnpm check` (2,928 web tests, 737 workflow tests and both builds)
and was pushed as `1bc77fe04` on #578 `9fc1898e0`; fresh Verify
35934917162 and Database foundation 35934917273 are active. #580 stages
that exact head with only the inherited one-line `isIntro: false`
expectation; root and independent database review passed. Its full check
follows #577's current check slot. #578's repaired Database run passed
Prisma drift and advanced to recovery smoke, with Verify active. #566's
Database foundation is green; its exact-head Verify remains in browser
tests and gates the next merge. No pending or red head was merged.

### Earlier live checkpoint — 2026-09-23 23:40 UTC

#576's reviewed full-check-green restack was pushed as `e6f4d3416` on #575
`a20fe906e`, with fresh Verify 35934629302 and Database foundation
35934629297 queued. #577 staged that exact head with only the reviewed
pending-card fixture file; root and independent review cleared it, and its
full check follows #579's current slot. The HG-2 port branch follows #577
in the local check queue. #566 Verify remains active and is still the next
merge gate.

### Earlier live checkpoint — 2026-09-23 23:39 UTC

#576's independently reviewed exact repaired #575 ancestry merge passed
full Node24 `pnpm check` (2,903 web tests, 737 workflow tests, both builds)
and is being committed/pushed for fresh exact-head CI. #579 takes the next
isolated full-check slot for the one-line strict acceptance inheritance;
the separate HG-2 port branch follows. #577 will stage #576's final head.
#566 Database foundation is green, and its fresh Verify browser run remains
active. No next merge was made on pending CI.

### Earlier live checkpoint — 2026-09-23 23:35 UTC

#578's independently reviewed one-line strict ordinary-reply acceptance
expectation passed private 55836 phase-1/phase-2 stories and full Node24
`pnpm check`, then was pushed as `9fc1898e0` on #577; fresh exact-head
Database foundation is running and Verify must attach. #579 is staging
that exact new predecessor head, with #580 to follow after #579's final
push. #576's independently reviewed exact repaired #575 ancestry merge
takes the isolated full-check slot; the HG-2 port-admission branch follows.
#566 Database foundation remains green and fresh Verify active; no next
merge has occurred.

### Earlier live checkpoint — 2026-09-23 23:33 UTC

#575's independently reviewed pending-card fixture repair passed full Node24
`pnpm check` (2,903 web tests, 737 workflow tests, both builds) and was
pushed as `a20fe906e` on #574; fresh browser CI must prove the Tasks journey.
#576 staged that exact head with only the inherited fixture file; root review
passed and independent DB review is pending. #578's strict acceptance
expected-shape fix is in full local check after private phase-1/phase-2
acceptance passed. The separate HG-2 port-admission four-path diff passed
root and independent review, focused config 37/37 and full config 427/427;
it is being committed on `chore/slack-hg2-rig`, with full check/PR still next.
No HG-2 services or Slack operations have started. #566 Verify still gates
the next merge.

### Earlier live checkpoint — 2026-09-23 23:30 UTC

#578's one-line strict ordinary-reply claim expectation (`isIntro: false`)
passed private 55836 full Triage phase-1/phase-2 acceptance and independent
review. Its full Node24 check follows #575's slot, then a new exact-head
push/CI. HG-2 rig preparation found local port admission guards allowing
only the shared CI/HG-1 ports. A separate `feat/slack-hg2-rig-ports` lane
from #568 is adding the narrow isolated 55930–55935 / 3110 / 3113 /
8398–8399 admissions and tests; no rig service, callback, invite or Slack
message has started. #566 Verify remains the next merge gate.

### Earlier live checkpoint — 2026-09-23 23:29 UTC

#578 repaired Database foundation 35932131964 passed Prisma drift and
recovery, then failed the Triage phase-2 acceptance story's strict expected
claim shape: ordinary reply claims now include `isIntro: false`. A one-line
assertion amendment is in its isolated lane; private acceptance, independent
review, full check and fresh CI are required before it can merge. #579/#580
contain the earlier Prisma repair but must absorb this next exact #578 head.
#575's browser fixture repair is in full local check; #566 still awaits its
fresh browser Verify. No red PR was merged.

### Earlier live checkpoint — 2026-09-23 23:28 UTC

#580's independently reviewed exact repaired #579 ancestry merge passed
full Node24 `pnpm check` (2,928 web tests, 737 workflow tests, both builds)
and was pushed as `9dabfaf20` on #579 `58202c76c`; fresh CI is attaching.
#575's reviewed one-file pending-card fixture correction now takes the
isolated full-check slot before commit/push and fresh browser CI. A separate
HG-2 local rig is being prepared on unused 55930–55935 / 3110 / 3113 /
8398–8399 ports without changing the parked HG-1 rig or sending any Slack
callback. #566 Verify still gates the next merge.

### Earlier live checkpoint — 2026-09-23 23:24 UTC

#575's prior Verify failed one of eleven Slack browser tests: the synthetic
pending-card fixture had stored a card without the real settlement's
`replied → submitted` candidate transition, so the protected client-decision
command refused it. Its one-file repair calls the same protected
`transition_candidate` as the real settlement, preserves the lease reset,
and passed root and independent review, Prettier/ESLint/typecheck and private
55837 Slack pgTAP 321/321. Fresh CI Verify will provide browser evidence;
the local browser suite's fixed shared-DB port was not touched. #576's
staged old ancestry waits for #575's final repaired head. #580 has staged
exact #579 `58202c76c` with only the three inherited Prisma repair files;
root and independent review passed, and its isolated full check is running
before a fresh push. #566's Database foundation is green and Verify active;
#578's repaired Database foundation is past drift and still active.

### Earlier live checkpoint — 2026-09-23 23:17 UTC

#579's independently reviewed exact repaired #578 ancestry merge passed full
Node24 `pnpm check` (2,928 web tests, 737 workflow tests, both builds) and
was pushed as `58202c76c` on #578 `66f64baf3`; fresh CI is attaching.
#580 staged that exact #579 head with only the same three inherited repair
files. Root and independent review cleared the ancestry; its full check and
push follow #575's local slot. #578's Database foundation passed the
previously failing Prisma drift step and is still running later recovery
checks; Verify is active. #566 Database foundation passed, Verify remains
active. No merge was made on a pending or red result.

### Earlier live checkpoint — 2026-09-23 23:13 UTC

#574's independently reviewed exact #573 ancestry-only restack passed full
Node24 `pnpm check` (733 workflow tests and both builds) and was pushed as
`751265fc4` on #573 `ce2bb17ec`; fresh Verify 35932456973 and Database
foundation 35932456969 are attached. #575 is staging that head for review.
#579's exact repaired #578 `66f64baf3` merge is independently reviewed and
running its isolated full check before commit/push. #566 and #578 exact-head
Verify and Database jobs remain active; no next merge has occurred.

### Earlier live checkpoint — 2026-09-23 23:09 UTC

#578's independently reviewed Prisma drift repair passed full Node24
`pnpm check` and was pushed as `66f64baf3` on #577 `f4cedfb90`.
Private 55836 evidence: all 227 migrations replayed; two live Prisma pulls
plus the repository projection verifier matched with zero drift;
`prisma:validate` and focused pgTAP 405/405 passed, including the duplicate
sent-intro index regression. Fresh exact-head CI is running and PRO-291 has
the updated review record. #579 is staging that exact repaired head.
#574's independently reviewed exact #573 restack takes the local full-check
slot. HG-2 preparation identified a separate candidate rig on 55930–55935,
web 3110, workflows 3113, Inngest 8398/8399; no rig or sandbox change was
made. #566's exact-new-main CI still gates the next merge.

### Earlier live checkpoint — 2026-09-23 23:07 UTC

#580 final docs head passed full local check, but its Database foundation
35931082077 failed the same inherited #578 Prisma projection mismatch, with
no new failure in the log. #578's final three-path fix passed independent
review again and is running its full Node24 check. After that push, #579 and
#580 must absorb the exact repaired head, pass final checks and require fresh
CI. #566's new-main CI remains active. No red-head merge is permitted.

### Earlier live checkpoint — 2026-09-23 23:05 UTC

#580 docs-follow-up head `bbe34b57d` passed exact-head full Node24
`pnpm check` (2,928 web tests, 737 workflow tests, both builds). It remains
stacked on #579 and awaits upstream #578 repair/restack and fresh CI.
#578's independently reviewed three-path Prisma drift repair now takes the
isolated full-check slot before commit/push. #574's exact #573 ancestry-only
merge is staged and independently reviewed, waiting behind #578. #566's
fresh exact-head CI is still active; no next merge yet.

### Earlier live checkpoint — 2026-09-23 23:03 UTC

#573's independently reviewed exact #572 ancestry-only restack passed full
Node24 `pnpm check` and was pushed as `ce2bb17ec` on #572 `757b4d753`;
fresh Verify and Database foundation are active. #574 is staging that exact
head. #580's docs-only final head `bbe34b57d` is running its full check.
#578's three-path drift fix has passed private replay of all 227 migrations,
two live Prisma pulls plus exact projection verification with zero drift,
Prisma validation, and focused SQL 405/405, including a direct duplicate
sent-intro 23505 regression. Independent review found no blocker; its full
check and fresh push follow #580's slot. #566's exact-new-main CI is active.

### Earlier live checkpoint — 2026-09-23 22:58 UTC

#566's independently reviewed exact-main ancestry-only restack passed full
Node24 `pnpm check` and was pushed as `e8545bf77` on main
`50f2935a9`; fresh Database foundation is running and Verify must attach and
pass before merging. #573's independently reviewed exact #572 restack has
the next isolated full-check slot. #578's composite partial-index repair
continues actual private Prisma projection/drift verification. No successor
merged on old checks.

### Earlier live checkpoint — 2026-09-23 22:57 UTC

The independently reviewed, docs-only #580 follow-up `bbe34b57d` is
pushed, recording #578's Prisma drift failure and PRO-294 In Review. The
immediately preceding executable head `a2e8cf282` passed full Node24
`pnpm check`; the final docs head passed Prettier and needs final-head full
check after the nearer merge-train slots. Fresh CI is running, and known
upstream #578 drift may fail Database foundation until restacked. #566's
reviewed exact-main restack full check is running. No gate or hosted state
changed.

### Earlier live checkpoint — 2026-09-23 22:55 UTC

SLK-17 exact `a2e8cf282` passed full Node24 `pnpm check` (2,928 web tests,
737 workflow tests, both builds) and opened as
[PR #580](https://github.com/provena-eng/provena-os/pull/580), stacked on
#579 `60208615c`; both fresh CI jobs are active, and PRO-294 is In Review. Its CI may inherit #578's known Prisma drift until that upstream
head is repaired and restacked. #566's independently reviewed exact-main
ancestry merge is running the next isolated full check. The #578 repair has
replayed all 227 migrations privately; actual Prisma projection alignment
remains under validation before independent review and push. HG-1 and HG-4
remain open, with no hosted activation or real intro.

### Earlier live checkpoint — 2026-09-23 22:50 UTC

#578's corrected head `4c42c8edd` passed the focused private pgTAP and full
local check, but fresh Database foundation 35929150476 failed at Prisma drift:
the new single-column partial unique index on
`app.triage_reply_sends(candidacy_id)` makes live introspection infer a
one-to-one relation while the checked schema expects one-to-many. The index
must become a composite partial unique key preserving one sent intro per
candidacy, with matching checked Prisma projection, then pass private
introspection/drift verification, independent review, full check and fresh CI.
Its Verify is still running. No intro PR may merge on this red run. #566's
exact-main ancestry merge is staged and independently reviewed; its full check
waits for SLK-17's check slot. PRO-275 is Done with #565's merge record.

### Earlier live checkpoint — 2026-09-23 22:47 UTC

#565 exact reviewed head `0e0796e33` passed
[Verify](https://github.com/provena-eng/provena-os/actions/runs/35925451298)
and [Database foundation](https://github.com/provena-eng/provena-os/actions/runs/35925451313)
and merged at 22:47:05 UTC as main `50f2935a9`. #566 automatically
retargeted to that main commit and is MERGEABLE; it must absorb the new main
merge commit in an independently reviewed ancestry merge, pass the full local
check, and pass fresh exact-head CI before merging. PRO-275's completion
record is being written. #572 is pushed at `757b4d753`, #579 at
`60208615c`, and SLK-17 final docs sync at `6af95ced0` is in full-check
preparation. HG-1's missing Warp-owner membership remains unverified.

### Earlier live checkpoint — 2026-09-23 22:46 UTC

#572's independently reviewed exact #569 ancestry-only restack passed the
full Node24 `pnpm check`, including both builds, and was pushed as
`757b4d753` on #569 `80c31f9bf`. Fresh exact-head Verify 35930144469
and Database foundation 35930144446 are queued. #573 is staging this
head for review. SLK-17 has exact #579 ancestry and reviewed final handoff
sync committed at `6af95ced0`; its isolated full check is now running before
PR #580. #565 still awaits browser Verify before any next merge.

### Earlier live checkpoint — 2026-09-23 22:42 UTC

#579's independently reviewed exact #578 restack passed full Node24
`pnpm check` (2,928 web tests, 737 workflow tests and both builds) and was
pushed as `60208615c` on #578 `4c42c8edd`; fresh exact-head CI is required.
SLK-17 is staging that head and will copy this handoff/progress record into
its final documentation lane before independent review, full check and PR.
#572's independently reviewed exact #569 ancestry-only restack is taking the
next isolated full-check slot. #565 still waits on its browser Verify.

### Earlier live checkpoint — 2026-09-23 22:39 UTC

#569's independently reviewed exact #568 restack passed the full Node24
`pnpm check`, including both production builds, and was pushed as
`80c31f9bf` on #568. Fresh exact-head Verify 35929500012 and Database
foundation 35929500004 are queued; prior green checks cannot authorize its
merge. #572 is being staged on that exact head for independent review. #579's
exact #578 restack independently passed review and is taking the next isolated
full-check slot. #565 still awaits its long-running browser Verify before any
merge. The HG-1 rig remains at the step-1 Connect dialog.

### Earlier live checkpoint — 2026-09-23 22:36 UTC

#578's corrected intro-contract head `4c42c8edd` is pushed on exact #577
`f4cedfb90`. Private database replay covered all 227 migrations; focused
pgTAP passed 404/404 and the corrected suite 140 rerun passed 78/78. An
independent review cleared the four expectation-file repairs, and the final
Node24 `pnpm check` passed (2,918 web tests, 737 workflow tests and both
builds). Fresh Database foundation and Verify are required at this new head;
the prior red Database run must not be used. PRO-291 is In Review with the
corrected validation record. #579 has staged an exact, clean #578 ancestry
merge: six inherited paths, 12 insertions and nine deletions, no SLK-16 UI
overlap. Its independent review and then full check are next. #569 has staged
its exact #568 predecessor and is running the full check. #565's Database
foundation is green at `0e0796e33`; Verify remains active, so the next merge
still waits for exact-head Verify. The HG-1 replacement and Thar Test sandbox
invitation are complete, but current Warp-owner channel membership is still
unverified; the rig remains parked at the step-1 Connect dialog.

### Earlier live checkpoint — 2026-09-23 22:29 UTC

This paragraph supersedes older status sentences below. #564's reviewed
retarget `97131a882` passed exact-head Verify and Database foundation and
merged as `3ccc2ef49`. The owner was reminded to relay X8 `load_role_identity`
to Shivam before integration. #565 auto-retargeted to new main and its
independently reviewed tree-identical ancestry merge `0e0796e33` is pushed
for fresh exact-head CI; Database foundation passed and Verify remains active.
#566 absorbed that exact #565 head in independently reviewed, tree-identical
merge `e4c59f6ac`; full Node24 check passed and fresh CI attached. #568
absorbed exact #566 in a reviewed, tree-identical merge `05baf415d`;
full Node24 check passed and fresh CI attached. Its
Database foundation is green. #569's exact #568 retarget `7d87ab2a0` passed
full `pnpm check`, is pushed, and has Database foundation green with Verify in
progress. #572's reviewed #569 merge and sourcing-export correction passed
private rehearsal and full `pnpm check`; exact `824e179f9` is pushed with
fresh CI. #573 absorbed that exact head, passed full check and is pushed at
`a7e5a2fdc` with fresh CI. Reviewed downstream local merges are #574
`6902d992a`, #575 `1bbc13d51`, and #576 `73979408b`; all three passed full
`pnpm check` and are pushed with fresh exact-head CI. The upstream merge train
now waits for #565's fresh CI. Every successor needs rechecking after its
predecessor merges or retargets.

SLK-14 is [PR #577](https://github.com/provena-eng/provena-os/pull/577)
on #576, with a provider-free phase-2 Playwright journey that uses only CI's
disposable database and injected fake. Its original head passed full check;
its reviewed merge of #576's new head `3bb44bd2a` also passed full check
and was pushed. Fresh CI is running on #577, with browser acceptance still
unproven until Verify.
SLK-15 is [PR #578](https://github.com/provena-eng/provena-os/pull/578)
at `f3c5755`, stacked on #577, after a green integrated full `pnpm check`,
private replay of 227 migrations, Slack pgTAP 361/361, foundation 91/91
and scoring 85/85. PRO-291 is In Review and fresh CI is running. An
independent reviewer cleared the final diff after fixes for a duplicate
claim alias and an archive race. The
effective corrected decision must govern eligibility while
the original decision stays immutable; an in-flight or ambiguous intro fences
Approve→Pass until the send outcome is certain.
Its Database foundation CI is red on six stale legacy pgTAP expected-shape and
schema-head assertions; new intro suite 174 passed. The lane is fixing suites
63, 136, 140 and 144, rehearsing privately, independently reviewing and
rerunning full check before a new exact-head push. Do not merge on the red run.
SLK-16 is [PR #579](https://github.com/provena-eng/provena-os/pull/579)
at `8f185bd30`, stacked on exact #578 `f3c5755`. Its editable fixed intro
template, auto-open, no-link, queued/uncertain/failed and sent states passed
independent final review and full `pnpm check` (2,928 web tests, 737 workflow
tests, both builds). The thread-pane tests passed 88/88. Fresh CI is running.
SLK-17 executable and documentation lanes are active in separate worktrees.
Independent review found the production Playwright suite omitted the phase-2
CI-only spec from `testIgnore`; #577 fixed it at reviewed `f4cedfb90` after
full Node24 check and fresh CI is running. SLK-17 already carries that exact
head and its own phase-3 exclusion; it awaits final #578/#579 ancestry and
full check. #578 has the #577 fix staged under independent review. A
review found that Submit leaves the Triage thread handled, and the ordinary
Reply claim refuses handled threads. SLK-15 is adding an exact approved-intro
send door and a dedicated read eligibility fact; SLK-16 must use that fact,
not the ordinary Reply button gate. Prove the handled-thread intro in pgTAP
and the browser flow before closing phase 3.

HG-1 replacement created private `provena-warp-hg1-2` and invited only
owner-controlled Thar Test. Provena shows Waiting; the old channel is retired
in the isolated DB and remains visible in Slack. Earlier OS3, OS5, OS7,
restored OS5, and gate-off OS9/OS35 passed. The separate Warp-owner add-person
invitation is still provider-reported sent but absent from that owner's Slack
Invitations list, so the checklist item is unverified. Evidence and exact
details are in `handoff/PROGRESS.md` and PRO-278. A later inspection of Warp
admin Channel invitations showed only two completed Thar Test rows and no
Warp-owner row. The isolated browser is at
the step-1 Connect dialog for synthetic `warp-hg1-reset`; the temporary
tunnel/gateway are stopped. No hosted activation or real client/candidate
message occurred.

### Earlier checkpoint — 2026-09-23 20:41 UTC

#557 and #563 are merged; #563 merged as `66cc1acff` after exact-head Verify
and Database foundation passed. PRO-272/273 are Done with completion records.
#564 was automatically retargeted to main; reviewed tree-identical merge
`97131a882` was pushed to trigger fresh exact-head CI against that base.
Do not merge it on the old-base checks. #565 passed full `pnpm check` at
`a68083b12` and is pushed; it is awaiting propagation of #564's retarget.
#566 passed full check on unchanged rerun at `c23158a1d` and is pushed;
it awaits the same propagation through #565.

#572 SLK-09 is pushed at `ea185a073` with full local checks and Database
foundation green; Verify is running. SLK-10 is PR #573 at `31bdad709`,
fully checked, and PRO-285 is In Review. SLK-11 is PR #574 at `5ecae8de4`,
fully checked, and PRO-286 is In Review. SLK-12 is PR #575 at `f732efc33`,
fully checked, and PRO-287 is In Review. SLK-13's security-inventory fix
`7011397f8` is committed after independent review; full check is running.

HG-1 private rig proved OS3, OS5, OS7 bot removed, OS5 restored after re-add,
and gate-off OS9/OS35. The bot was re-added through the owner-side Slack UI;
private row is connected again. The final replacement-channel click is pending
explicit approval because it creates a second private channel and emails one
more owner-controlled Thar Test invitation. Screenshots and details are in
`/private/tmp/provena-slack-hg-evidence/` and Linear PRO-278. No real client
or candidate message or hosted activation occurred.

### Latest continuation — 2026-09-23

Read this update with [PROGRESS.md](handoff/PROGRESS.md), then the full handoff
below; several older status sentences below are historical. The owner chose
Approve→Pass correction to move a candidate to Passed before intro and to
refuse it after intro. The SLK-09 migration/pgTAP amendment is in
`/private/tmp/provena-slack09-decisions`; it also closes the original Triage
reply only when still latest, preserves the correction note
on the Pass task, gives note-only original Pass tasks a truthful reason, and
prioritizes open Tasks over dismissed ones in the bounded feed. Those fixes are
implemented, and the newer-reply regression passed focused pgTAP on private
55832 (178 assertions). PR #572's Database foundation exposed an older
candidate-pipeline contract test that still expected fifteen edges. Reviewed
commit `d058d499c` aligns its SQL and domain contracts with the approved
Approve→Pass edge; private suites 06, 173 and 174 passed 208 assertions. Full
`pnpm check` then passed at that head. Push #572 and require fresh exact-head
CI before merging or propagating its final head.

#557 merged as `a150c7a3b` after Database foundation and Verify passed at
reviewed head `3a98c9533`. #563's reviewed forward merge `40e3c1a69` was
pushed; fresh exact-head CI is running. #564's forward merge `9fab826d6` is
committed but remains unpushed pending its full check. #568's reviewed
accessibility fix is `7803ffc70` and both exact-head jobs passed. #572 remains
open on #569. SLK-10 passed full `pnpm check` at integrated head `1c89e8d42`;
no PR yet. SLK-11's
thread fixes `992d821f2` and owner-approved shared registration `877f38462`
are committed on their isolated branch. The owner
approved SLK-12's shared hourly chase registration; the independently reviewed
route and exact staging/production manifests are committed on its isolated
branch as `86d2d5829`, with staging test follow-up `fbc4aa1cb`. SLK-13 UI is
committed as `5aa8980c2` in separate `/private/tmp/provena-slack13-ui`
(`feat/slack-13-ui`); its full check and integration review remain pending, but
an independent review of its committed UI diff found no actionable issue.
SLK-11's full `pnpm check` passed (731 workflow and 2,835 web tests, both
builds), as did SLK-12's after its staging test correction (713 workflow and
2,866 web tests, both builds). SLK-10, SLK-11 and SLK-12 have committed
cross-lane integration through the SLK-12 head `d7271eba6`; SLK-13's
integration is committed at `dae23bfa5` in its isolated worktree. Final integrated
checks and reviews remain.

The owner approved a narrow HTTPS HG-1 tunnel and existing owner work-account
sign-in, including its CAPTCHA. The private rig on 55920–55926 is running;
an external UI GET returns 404 and unsigned callback POST returns 401. The
approved tunnel's app callback URLs were verified. The owner-approved private
channel invitation to Thar Test was sent: the OS showed waiting (OS3), then
connected (OS5), and Settings showed Slack connected. A user-ID invitation to
the Warp owner succeeded at the provider but remains pending in Slack. Bot
removal/replacement remain unfinished. Gate-off OS9 and OS35 passed in the
browser with screenshots; after the private web gate was restored, Settings
again showed Connected. The owner approved signing the Warp account out and
requesting a Thar Test sign-in code; that account switch is underway. No real client or
candidate message was sent, and no hosted activation occurred.
The tunnel is temporary and must be shut down after the gate run.

### Codex takeover — 2026-09-23

The required five read-only context passes are complete. Current #566 head is
`33dc1f74b`: fixture fix `f0d7922f`, static mockup imports, Company/Settings
polling and private-loopback port support are all present. Independent reviews
and the combined `pnpm check` passed. Exact-head Verify
[35829272834](https://github.com/provena-eng/provena-os/actions/runs/35829272834)
and Database [35829272832](https://github.com/provena-eng/provena-os/actions/runs/35829272832)
both passed at prior head `0433621e`, including the full browser run. The
new head adds the reviewed real-database channel-transition decoder fix; its
required CI is running again.

The owner gave standing merge approval after independent review and required
CI, including shared migration/outbox/registration changes, and will relay X8
to Shivam before #564 merges. Owned Thar Test sandbox invitation emails are
explicitly authorized. Hosted activation and candidate email remain disabled.
No PR in the train has merged yet. #557 needed a clean forward merge of main
`ea875311`, producing `4006847a`; both required jobs passed. Main advanced
again through #567 to `11226e62`, so a second reviewed forward merge produced
`eb240aaf`. Fresh Verify `35833513942` is running; Database `35833514061` passed.
GitHub auto-merge is disabled; merge manually only after both pass. Re-check exact heads before each merge; do not bypass protection.

SLK-07 is integrated in `/private/tmp/provena-slack07-delivery`, branch
`feat/slack-07-delivery`, based on #566 `0433621e`. Reviewed source commits are
schema `666e7795`, worker `c918cacb`, web `3a2afb0d` and browser fixtures
`6b6ac653`; lead integration is now `24c1cf02` before final evidence updates.
The new migration is `20260923120000`; private replay and focused tests passed.
Combined `pnpm check` passed at `3e381139`; manual browser verification then
found and fixed native-bigint withdrawal decoding (`6dea71df`) and a stale
delivery footer (`24c1cf02`). Final `pnpm check` passed at `a43a1ff5`, including
both builds, 2,715 web, 702 workflow and 2,109 database unit tests. SLK-07 is
[PR #568](https://github.com/provena-eng/provena-os/pull/568), stacked on #566;
PRO-279 is In Review. Database CI found Prisma drift: the checked projection
lacked two `onDelete: NoAction` annotations and catalog ordering. The reviewed
fix passed CI drift verification at `2ddeb543`. That run then exposed a
channel decoder mismatch on real `pending->connected` values. The reviewed fix
is now on #565 `5d885fe1f`, #566 `33dc1f74b` and #568 `8f19c11d0`; fresh CI
is required on all affected heads. SLK-08 signed-fixture preparation is separate at
`/private/tmp/provena-slack08-fixtures` (`feat/slack-08-fixtures`, `c8057ddb`),
reviewed and integrated with journey `d8df9ac3` in
`/private/tmp/provena-slack08-acceptance` (`feat/slack-08-acceptance`,
`ddae1e50` before CI repairs). Full `pnpm check` passed, including both builds.
SLK-08 is [PR #569](https://github.com/provena-eng/provena-os/pull/569), stacked
on #568; PRO-283 is In Review. Its Database job inherited the Prisma drift.
Verify flagged the deliberately synthetic fixture token in full-history secret
scanning; an independently reviewed exact fingerprint exception is integrated
at `2c32f453`. The synthetic secret-scan correction passed on `d88a8610`; the acceptance
branch now includes the reviewed channel decoder fix at `60a989617`. Required
CI reruns on this head. See
[phase-1 acceptance](handoff/phase1-acceptance.md) for test provenance and
pending gate records. Phase-2 worktrees `provena-slack09-schema`,
`provena-slack09-ports` and `provena-slack09-tests` are based on the reviewed
acceptance implementation. The schema lead owns migration `20260923140000`
and owns `handoff/phase2-db-sheet.md`. The reviewed schema, ports and tests are
integrated in `/private/tmp/provena-slack09-decisions` (`feat/slack-09-decisions`)
at `88c046dfe`, with boundary documentation and the concurrency CLI inventory
at `1417126d2`. Clean replay of all 225 migrations, 438 targeted SQL assertions
and two exact Prisma comparisons passed on 55832. Full `pnpm check` passed
at `1417126d2`, then again at `53801930e` after the reviewed worker identity
reads and channel decoder correction. Reviewed SQL-only followup `cba06e3a7`
keeps decided cards with missing update receipts recoverable beyond seven days;
reply capture remains bounded to the last seven days. A fresh clean replay
passed all 225 migrations. The final selected SQL run passed 335 assertions
after reviewed test-only correction `30d9275b4` kept its simulated polling
clock monotonic. A fresh `pnpm check` completed with exit zero at
`30d9275b4`: 2,835 web tests, 709 workflow tests and both builds passed.
Corrected Pass remains unsupported pending the owner.

SLK-10/11/12 now run in parallel from the reviewed `88c046dfe` base:
`provena-slack10-ingress` / `feat/slack-10-ingress`,
`provena-slack11-threads` / `feat/slack-11-threads`, and
`provena-slack12-tasks` / `feat/slack-12-tasks`. PRO-285/286/287 are In Progress.
SLK-10 is committed at `ef64d905e` with 99 focused tests passing; its missing
after-commit outbox wake is independently reviewed and committed at `7818d5257`.
SLK-12 is committed at `d267d4bf7` and `8394ac17d`; independent review, 105
web/catalog tests and four worker tests pass. SLK-11 implementation and focused
verification continue. These lanes must receive the final SLK-09 head before
integration. Root owns shared worker registration/composition reconciliation.
No new provider consumer is merged or activated yet.

The current takeover resumed the train: #557 was merged forward to current
main and pushed at `3a98c9533`; its two exact-head checks are running. #568's
browser accessibility failure was traced to the unnamed default close icon in
the Withdraw dialog. Reviewed fix `7803ffc70` removes that redundant control,
and a fresh `pnpm check` passed; exact-head CI is running. No PR in the train
has merged. The isolated HG-1 callback tunnel remains unexposed while the owner
answers the explicit approval question after the earlier automatic review
rejection.

HG rig `/private/tmp/provena-slack-hg-rig` (`chore/slack-hg-rig`, `06b2df22`)
uses private Supabase project `provena-slack-hg` on 55920–55924, web/workflows
3100/3103 and Inngest 8388/8389. Its private login page is localhost:55925.
Synthetic Company screens at 1440, 768 and 390 px and the Connect prefill were
checked; evidence is `/private/tmp/provena-slack-hg-evidence/`. This is
preparation, not a completed gate. No invitation has been sent. A local gateway
on 55926 forwards only bounded POST `/api/slack/events`; all UI paths return
404 and unsigned callbacks return 401. Public tunneling and selecting the
existing Google login that may own the Slack app await owner answers after
automatic approval-review rejections. Do not retry those rejected actions until
permission arrives. Continue code and CI work meanwhile.

A separate UI-only rig `/private/tmp/provena-slack07-visual` uses Auth 55921
and synthetic app data on 55832 with no worker. Real protected Withdraw and
Retry now pass in Chrome, with screenshots at
[SLK-07 evidence](handoff/evidence/slk07/README.md). Never start a real Slack
worker against these synthetic queued intents. The UI-only server is stopped and the original HG rig on 55922 is restored
at the Company page’s unconnected step 1. This is not HG completion.

Main #567 raises the global runtime floor to `20260923041845`. A separate
reconciliation worktree `/private/tmp/provena-slack-main-compat` on
`fix/slack-main-compatibility` at reviewed commit `a1b0be70` prepares both feature sets and preserves this
floor beneath Slack’s `20260923120000` head. It passed full checks at
`93afcf28` and is integrated into the phase-2 lead; the earlier PRs still await
the top-down main reconciliation. Do not let later Slack migrations lower this floor. Root’s phase-2
lead worktree is `/private/tmp/provena-slack09-decisions`, branch
`feat/slack-09-decisions`. The private SQL test lane owns 55832 while testing;
coordinate before any reset.

Phase-2 corrected Pass semantics await an owner answer: the handoff specifies
corrected Approve but not whether reverse correction changes the pipeline or
what happens after Introduced. Implement independent work meanwhile.

Facts learned and encoded in SLK-07:

- First claim freezes the original channel and content. Uncertain posts recover
  against that channel even after replacement; missing history evidence never
  authorizes a blind repost. Per-chunk receipts recover transcript delivery after
  settlement, and rate-limit timing fences both events and the minute sweep.
- Card action references deterministically expire at `postRequestedAt + 365 days`;
  phase-2 validation must preserve or explicitly revise this checked contract.
- X6 uses the additive `load_member_sending_facets_with_client_delivery` read,
  preserving the exact older facet parser. Delivery workers also require the
  signing secret, forwarded to workflows only through checked configuration.
- Retired-channel cards must remain decidable (A5); phase-2 authorization must
  bind the original channel rather than require it to remain live.
- The spike retained summaries, not raw signed request bodies. SLK-08 fixtures
  explicitly record sanitized reconstruction provenance, not captured signatures.
- Browser accessibility/DOM inspection redacts the sandbox email input, although
  its actual screenshot shows the prefilled address. Do not infer a missing
  prefill from redacted DOM values.

Shared QA configuration/services and hosted activation remain untouched. The
private migration rehearsal remains on 55832. See [PROGRESS](handoff/PROGRESS.md)
for historical and current evidence. The original snapshots below are marked
historical; this takeover section is the current state.

## 0. How to work from this document

1. Read this whole file. Then read, in the repository: `AGENTS.md` (whole file —
   especially "Slack client approval (phase 1…)", the architecture rules, the
   validation contract, the Git rules), `README.md`'s matching paragraph,
   `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`, `docs/DATABASE_ARCHITECTURE.md`,
   `docs/adr/0004-*` (Slack Connect), and the three sibling files in this folder:
   `handoff/phase0-contract-sheet.md`, `handoff/phase1-db-sheet.md` (the
   database contract the migration implements, plus the additions folded in
   later — the migration file itself is the authority where they differ),
   `handoff/rehearse.sh` (the private migration rig).
2. Deploy sub-agents to load the codebase into context before you change it.
   The build so far was done by parallel lanes on disjoint paths with one lead
   reconciling; do the same. Suggested first fan-out (read-only, report back):
   - one agent reads every `packages/*/src/slack*`, `packages/integrations/src/slack/**`,
     and `packages/application/src/slack-*.ts` and summarises the port, fakes,
     composers and their tests;
   - one agent reads `supabase/migrations/20260923010000_slack_channels_and_delivery.sql`
     end to end and produces a function/column index with signatures and outcomes;
   - one agent reads `apps/workflows/src/inngest/{provision-slack-channel,invite-slack-channel-member,check-slack-channels,process-slack-inbox}.ts`,
     `apps/workflows/src/lib/slack.ts`, `packages/database/src/slack-*.ts` and the
     `client.ts` blocks;
   - one agent reads `apps/web/src/app/api/slack/events/**`, `apps/web/src/proxy.ts`,
     `apps/web/src/features/companies/{company-slack-channel-data,slack-channel-actions,slack-directory}.ts`,
     the card/dialog components, `apps/web/src/features/settings/settings-slack-data.ts`,
     and the two Playwright specs + `playwright.slack.config.ts`;
   - one agent reads the reference implementations the Slack code copies:
     `apps/workflows/src/inngest/{provision-role-sending,reconcile-provider,process-webhook-inbox,send-triage-reply}.ts`,
     `apps/workflows/src/app/api/webhooks/instantly/[connectionPublicId]/handler.ts`,
     and `supabase/migrations/20260917050000_triage_decisions_and_submission.sql`
     (`submit_from_triage`, enum swap pattern).
     Then implement each ticket as a lane (one agent per disjoint path set), with an
     independent reviewer agent on every diff before you commit. Every review so
     far found real defects; do not skip it.
3. Never run anything against the shared local Supabase stack (ports
   54321/54322, `/private/tmp/provena-tri17`, running QA services) — see §9.
   Rehearse migrations on the private rig (`handoff/rehearse.sh`), unit-test
   with fakes, and treat CI's `Database foundation` job as the integration
   evidence. Playwright can only run in CI or on a rig you build yourself on
   other ports.
4. Keep the owner's rules (§9) verbatim. Human gates are checkpoints, not
   blockers: keep building; when a gate's predecessor merges, run its checklist
   yourself in a browser against the Slack sandboxes, record it, leave the rig
   ready, and let the owner walk it when he is on.

## 1. What the project is

Provena OS submits candidates to a client for approval inside Slack Connect.
Provena runs one Slack app in its own workspace; for each client Company the OS
creates one private channel (`#provena-<slug>`), invites the hiring manager by
email, and posts one **card** per Submission (name, headline if stored, the
CPL's note, LinkedIn link, `Approve intro` / `Pass`), with the email transcript
as the first thread reply. The client decides in Slack (Approve window with an
optional note; Pass window with reasons — the Role Brain's anti-patterns, five
fixed reasons, and "We already know this person"). Decisions, thread messages,
edits and deletions are persisted in PostgreSQL; a Pass is client feedback and
"already known" suppresses the person at that Company. An Approve raises a task
for the CPL; the CPL sends a fixed-template intro email from Triage's reply
composer, which moves the candidate to Introduced. Nothing sends by itself; the
bot never chases; a Provena member's button press is refused.

Three phases: **1** channel + delivery substrate (built, in review), **2**
decisions/threads/tasks, **3** the intro. Everything sits behind the exact-`1`,
default-off gate `SLACK_CLIENT_APPROVAL_ENABLED` plus `SLACK_BOT_TOKEN` (both
apps) and `SLACK_SIGNING_SECRET` (web and, from SLK-07, delivery workers). No hosted environment sets them. No real
client is ever connected during the build.

### Owner decisions (K1–K19) — binding

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1  | One shared channel per client Company (`#provena-warp`); every Role of that Company posts into it, each card names its Role.                                                                                                                                                                                                                                            |
| K2  | The card shows name, headline, the CPL's note and the LinkedIn link. No work history.                                                                                                                                                                                                                                                                                   |
| K3  | Anyone from the client's side who is in the channel can Approve or Pass. No named-approver list.                                                                                                                                                                                                                                                                        |
| K4  | After an Approve the CPL handles the handover and sends the first scheduling email. The bot posts no contact details.                                                                                                                                                                                                                                                   |
| K5  | No AI-drafted intro; the CPL sends a fixed template from Triage's existing reply (K18).                                                                                                                                                                                                                                                                                 |
| K6  | This project persists feedback and thread messages; using them to improve the AI is Shivam's.                                                                                                                                                                                                                                                                           |
| K7  | One Provena-owned Slack app; the bot is invited to each Slack Connect channel. Clients install nothing.                                                                                                                                                                                                                                                                 |
| K8  | The card stays short; the full email thread goes in the first reply under it.                                                                                                                                                                                                                                                                                           |
| K9  | The transcript is posted as stored, contact details included. No redaction (overrides PRD V1-CLI-13 and Triage E5).                                                                                                                                                                                                                                                     |
| K10 | Pass feedback is required, never skippable. Approve takes an optional note.                                                                                                                                                                                                                                                                                             |
| K11 | Thread messages are shown in the OS but are not feedback in V1; only the structured Pass reason is.                                                                                                                                                                                                                                                                     |
| K12 | A candidate counts as "submitted" only once the card really appeared in Slack; Triage holds the Submission until then.                                                                                                                                                                                                                                                  |
| K13 | Channel setup lives on the Company page. Create Role's inactive Slack field comes out.                                                                                                                                                                                                                                                                                  |
| K14 | Every client wants review; no per-Role "client review off" switch.                                                                                                                                                                                                                                                                                                      |
| K15 | Repeat candidates: refuse a same-Role resubmit after a Pass; store every Pass per person and Company; an "already know this person" Pass adds them to the Company's do-not-contact list; elsewhere warn, never block. No time-based suppression.                                                                                                                        |
| K16 | Provena members are refused on the buttons; a CPL can record a marked correction in the OS; the Pass window offers a short fixed list plus the Brain's anti-patterns; a pending card can be withdrawn; the chase is a fixed template; no keyword alert; no CPL DM.                                                                                                      |
| K17 | The decided card shows the ticked Pass reasons only; typed text is stored and shown in the OS alone. Cards ship without a headline until stored profiles return with the Sourcing rework; no typed headline field.                                                                                                                                                      |
| K18 | The OS creates each client channel through the Slack API and emails the Connect invitation; a Tasks entry tells the CPL what Slack made necessary; an Approve reopens the Triage thread with a template intro ready to send. One card per candidate; no bot posting of later candidate emails; archiving withdraws pending cards; business days are US Eastern Mon–Fri. |
| K19 | The intro email goes to the candidate only; no hiring manager is CC'd. The CPL answers everything the candidate writes afterwards, in Triage.                                                                                                                                                                                                                           |

## 2. Requirements (verbatim distillation of the requirements doc)

**A. Connecting a client.** A1 A CPL connects a client from the Company page by pressing one button; the OS creates the channel in our workspace, adds the bot, sends the Slack Connect invitation to the hiring manager's email; the card shows the invitation state (sent, accepted, declined, expired) and lets the CPL resend. A2 One connected channel per Company at a time; every Role uses it. A3 The Role's publish checklist "Slack channel" item is met when the Company has a healthy connected channel. A4 The OS notices when a channel stops working: archive/unshare arrive as events; bot removal does not (spike-proven), so the OS checks each channel on a schedule and after every failed post (`channel_not_found`); the channel is marked unhealthy, cards are held, the reason is named. A5 A channel can be replaced; old cards stay decidable in the old channel, new cards go to the new one. A6 Settings Slack card shows real state: bot connected, last check, every channel with Company, invitation state and health. A7 The channel is private; when created the OS grants the client org "can post and invite" (without it the client cannot add colleagues). A8 Cards are held until the client accepted and someone from their side is in the channel; the Submission reads "waiting for Warp to join Slack". A9 Invitation pending until accepted; a real org may need admin approval of Connect invitations; the card explains that and allows resend. A10 Once connected, the CPL can add another client person from the client's directory with no second email (invite by user id, spike-proven).

**B. Posting.** B1 Every held Submission is posted automatically once the channel is healthy; Submit in Triage is the only human click. B2 Card: Role title, name, headline, note, LinkedIn link, who submitted, `Approve intro` and `Pass`; "No LinkedIn on file" when none. B3 Never invent a fact; no headline → line absent. B4 First reply = the email thread as of Submit, both directions, in order, with sender and time; long threads split across replies. B5 Posted exactly as stored (K9). B6 Candidate becomes Submitted and the clock starts only after Slack confirms and we stored where the card is. B7 A failed post retries itself and never produces two cards; when retries run out the OS shows "could not deliver", the reason and Retry. B8 Card posted but transcript failed → card stands, transcript retries; the client can decide meanwhile. B9 A CPL can withdraw a pending card; it reads "Withdrawn by Provena", loses its buttons; the thread stays captured. B10 One card per candidate, posted as soon as ready; no digest. B11 Transcript is as of Submit; later candidate emails are not posted by the bot. B12 Archiving a Role withdraws its pending cards; a withdrawn candidate can be resubmitted as a fresh attempt; a passed one cannot.

**C. Approve.** C1 Approve opens a small confirmation window naming candidate and Role with an optional note. C2 Stores Approve, who (Slack identity, name, workspace), when, note, and time since the card went up. C3 Card becomes "Approved by Jane Doe · 20 Sep", loses buttons; the bot adds one thread line saying the CPL takes the intro from here. C4 Candidate → client-approved; CPL task "Warp approved Alex Kim — send the intro"; nothing sends by itself.

**D. Pass.** D1 Pass opens the feedback window: quick-pick reasons plus free text. D2 Quick-picks are the Role Brain's anti-patterns as they stood at Submit. D3 Feedback required: at least one reason or real text, else the window errors in place and stays open; closing leaves the card pending. D4 Stored as decision + feedback record (reasons, text, who, when, Role, candidate, Submission, Brain version), marked as the client's own judgement. D5 Card becomes "Passed by Jane Doe · 20 Sep" with the picked reasons; free text stays in the OS. D6 Candidate → client-passed; CPL task with the reason. D7 Fixed list beside the anti-patterns plus the standing pick "We already know this person". D8 That pick adds the person to the Company's do-not-contact list (same list a CSV feeds), reason = the client's decision. D9 Every Pass is findable by person and Company. D10 A client-passed candidacy cannot be submitted to that Role again; Submit refuses it by name.

**E. Keeping it honest.** E1 One decision per Submission, first wins; a second person gets "Alex Kim was already approved by Jane Doe." E2 Double clicks / duplicate deliveries never create two decisions or feedback records. E3 Every click is checked: right channel for the Company, Submission still pending, clicker is client-side; a failing click gets a short private message and records nothing. E4 Buttons carry no candidate information, only a signed reference. E5 Slack gives three seconds; the window opens inside that; a decision is acknowledged only after it is stored. E6 A Provena member pressing either button is refused privately. E7 No undo in Slack; a CPL records a correction in the OS, marked as entered by Provena on the client's word, with a note; it creates no client feedback and the original Pass feedback stays.

**F. Capturing the thread.** F1 Every message in a card's thread is stored against the Submission and candidate (who, when, what), client side and ours; bot transcript replies are not stored twice. F2 Capture runs for the life of the card, before and after the decision. F3 An edit keeps the original and records the edit; a deletion marks deleted and keeps the text; edit/delete events lack the author, so match by message id. F4 Attachments as name, type and link; no download; no reactions. F5 Authors remembered as people (Slack identity, display name, workspace); no client logins. F6 A regular catch-up re-reads threads of pending and recently active cards; duplicates stored once. F7 Only card threads are captured. F8 Thread text is conversation, never feedback.

**G. What the OS shows.** G1 Every Submission surface becomes real: awaiting delivery, could not deliver (Retry), with the client (age), approved, passed (reason). G2 The Triage thread shows the client side: decision, who, reason/note, the captured Slack thread, a link to the card. G3 Members row detail line: "With client · 2d", "Approved 22 Sep", "Passed 22 Sep · too senior". G4 Pending decisions show age per Role: "2 pending · 2d". G5 After 3 business days the CPL gets a task with a suggested chase message to copy; the bot never chases. G6 Decisions reach the OS within seconds without a refresh being the only way. G7 Business days = Mon–Fri US Eastern, no holidays.

**H. Safety.** H1 Every Slack request verified genuine and recent before anything is read. H2 Nothing about a candidate reaches Slack except the card and the transcript. H3 The integration sits behind an off-by-default switch; off or unconfigured, Submissions stay held and nothing errors. H4 Credentials stored like Instantly's, never in code, logs or tables. H5 No candidate data or message body in the job system; jobs carry references. H6 The two-workspace Slack Connect test passed 22 Sep; a real client is connected only on a build that keeps its fixtures green.

**I. Tasks.** I1 A Tasks sidebar entry with a count pill like Triage's shows the Member's open tasks; it opens a page listing them newest first, one line each, with Role and age. I2 Fixed sentences, one per kind (see §3 task table). I3 Pressing a task goes where the work is: the Triage thread for an intro or a pass, the Company channel card for a delivery failure, the Slack thread for a chase. I4 A task closes itself when its work is done; can be dismissed by hand; dismissed stays visible a week. I5 Tasks go to the Role's assigned CPL; unassigned Role → every active Member.

**J. After an Approve.** J1 The approved candidate's Triage thread shows "Approved by Jane Doe · 22 Sep" with the client's note, from any entry point. J2 The thread is reopened with the reply box prefilled from a fixed template (short intro + the Role's scheduling link), sent from the thread's own mailbox through the existing Triage reply; editable; no AI. J3 No scheduling link → banner says so with a link to the Role overview, box empty. J4 Sending closes the task and moves the candidate to Introduced; later stages stay manual. J5 A passed thread shows the same kind of banner with reasons and typed text, and stays closed. J6 A candidate writing after the intro reopens the thread under Triage's rule with the banners kept; the CPL answers with the ordinary Reply; Submit stays off; no card, task or Slack post; the classifier skips the message. J7 The intro goes to the candidate alone (K19).

## 3. Screens — every state and every verbatim string

Bold = verbatim copy (OS strings live in `apps/web/messages/en.json`; Slack
strings in `packages/integrations/src/slack/compose/**`). Sample data: Company
Warp, Role Senior Account Executive, hiring manager Jane Doe, CPL Hayk,
candidate Alex Kim, headline "Account Executive at Vanta". OS dates follow the
app's existing format (the app renders "Dec 30"-style, not "22 Sep").

### In Slack: the card (SL1–SL4)

Anatomy top to bottom: (1) grey context line **{roleTitle} · submitted by {cplFirstName} at Provena**; (2) **candidate name** bold, headline on the next line, absent when none; (3) the CPL's note as written (up to ~600 chars — the composer splits at Slack's 3,000-char section limit); (4) grey line **LinkedIn** as a link or **No LinkedIn on file**; (5) the decision block, the only part that changes. Plain-text fallback: **Alex Kim for Senior Account Executive**, then **: approved** / **: passed** / **: withdrawn**.

| Id  | State     | Decision block                                                                                            | When                                             |
| --- | --------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| SL1 | Pending   | Two buttons: **Approve intro** (green, primary) and **Pass** (plain).                                     | From post until decision, withdrawal or archive. |
| SL2 | Approved  | **✅ Approved by @Jane Doe · 22 Sep**. No buttons.                                                        | After an Approve; the @mention is Slack's own.   |
| SL3 | Passed    | **⛔ Passed by @Jane Doe · 22 Sep · Too senior, Compensation mismatch**. No buttons. Picked reasons only. | After a Pass.                                    |
| SL4 | Withdrawn | **⏹ Withdrawn by Provena · 22 Sep**. No buttons.                                                          | CPL withdraws, or the Role is archived.          |

### Transcript thread (SL5–SL9)

| Id  | State               | What is in the thread                                                                                                                                                                                                                                                  |
| --- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SL5 | Transcript posted   | First reply, from the bot, headed **Email thread with Alex Kim, as of 22 Sep**, each message as **Hayk · 12 Sep 09:02** then the body, oldest first, both directions. Over ~4,000 chars continues in further replies headed **(continued, 2 of 3)**. Posted as stored. |
| SL6 | Transcript delayed  | Card up, transcript not yet; nothing shown in Slack; the OS shows OS19; the client can decide meanwhile.                                                                                                                                                               |
| SL7 | Decision line       | After a decision the bot adds one thread reply: **Approved. Hayk will send the intro from here.** or **Passed. Thank you, the reason is recorded.**                                                                                                                    |
| SL8 | Withdrawal line     | **Withdrawn by Provena. No action needed.**                                                                                                                                                                                                                            |
| SL9 | Client conversation | Anything anyone writes in the thread; captured, not drawn.                                                                                                                                                                                                             |

### Approve window (SL10–SL12)

| Id   | State      | Layout                                                                                                                                                                                                             |
| ---- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SL10 | Open       | Title **Approve intro**. **Approve an intro to Alex Kim for Senior Account Executive? Hayk at Provena will send it.** One optional multi-line field **Note for Hayk (optional)**. Buttons **Cancel**, **Approve**. |
| SL11 | Submitting | Slack's spinner; window closes on success; card → SL2.                                                                                                                                                             |
| SL12 | Stale      | Decided/withdrawn between open and submit → window closes, person gets SL20.                                                                                                                                       |

### Pass window (SL13–SL18)

| Id   | State                | Layout                                                                                                                                                                                                                                                                              |
| ---- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SL13 | Open                 | Title **Pass**. **Passing on Alex Kim. Tell us why, so the next candidates are closer.** Checkbox group **Reasons**, multi-line **Anything else (optional)**. Buttons **Cancel**, **Pass**.                                                                                         |
| SL14 | Reasons list         | One checkbox list, in order: the Role Brain's anti-patterns as at Submit (at most 4, Slack caps a group at 10); then **Too senior**, **Too junior**, **Not the right background**, **Compensation mismatch**, **Location**; then last **We already know this person**. No headings. |
| SL15 | Empty submit refused | Nothing ticked or typed → red error under **Reasons**: **Pick a reason or tell us why below.** Window stays open.                                                                                                                                                                   |
| SL16 | Already-known ticked | No visible change; on submit the person is added to Warp's do-not-contact list; the OS shows that, Slack does not.                                                                                                                                                                  |
| SL17 | Submitting           | Spinner; closes; card → SL3.                                                                                                                                                                                                                                                        |
| SL18 | Stale                | As SL12 → SL20.                                                                                                                                                                                                                                                                     |

Both windows keep the signed Submission reference in `private_metadata`; the actor's identity comes from Slack's payload, never the window.

### Private replies (SL19–SL22) — ephemeral, one sentence

| Id   | Who pressed                     | Copy                                                                                                            |
| ---- | ------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| SL19 | A Provena Member, either button | **Only the client decides on a candidate. If Warp told you their decision, record it in Provena OS.**           |
| SL20 | Anyone, decided card            | **Alex Kim was already approved by Jane Doe.** / **Alex Kim was already passed on by Jane Doe.**                |
| SL21 | Anyone, withdrawn card          | **Provena withdrew Alex Kim. No decision is needed.**                                                           |
| SL22 | Anyone, OS unreachable          | **Provena could not record that just now. Please try again in a minute.** Click not stored; card stays pending. |

No private reply on success; the card change and SL7 are the confirmation.

### OS: Company page — Slack channel card (OS1–OS9) — BUILT in PR #566

| Id   | State               | What the card shows                                                                                                                                                                                                                                                                       | Control                                                                 |
| ---- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| OS1  | Not connected       | **No Slack channel yet.** **Provena creates a private channel and invites Warp's hiring manager by email. Cards for this Company are held until they join.**                                                                                                                              | **Connect Slack channel** → OS2                                         |
| OS2  | Connect dialog      | Title **Connect Warp's Slack channel**. **Channel name** prefilled **provena-warp** (letters, digits, dashes); **Invite by email** prefilled from the Company's hiring manager. Footer **Cancel**, **Create and invite**. Validation on blur and submit.                                  | Creates the channel and sends the invitation in one action.             |
| (2b) | Creating… / failed  | While a request is open: **Creating the channel…**; a failed request names the reason with **Try again**.                                                                                                                                                                                 |
| OS3  | Invitation pending  | **#provena-warp** with **Waiting for Warp** pill (warning). **Invitation sent to {hiringManagerEmail} on 22 Sep. Cards are held until someone from Warp joins.** Note: **If Warp's Slack admin has to approve connections, ask them to accept Provena.**                                  | **Resend invitation** (secondary), once an hour.                        |
| OS4  | Invitation declined | **Declined** pill (destructive). **Warp declined the invitation on 22 Sep.**                                                                                                                                                                                                              | **Send a new invitation** → OS2 with the name locked, address editable. |
| OS5  | Connected           | **Connected** pill (success). **Warp joined on 22 Sep · 2 people from Warp · checked 5 minutes ago.** **Open in Slack** external link.                                                                                                                                                    | **Add a person from Warp** → OS6; overflow **Replace channel** → OS8.   |
| OS6  | Add person dialog   | Title **Add a person from Warp**; search over the client org's directory (name, greyed title). Footer **Cancel**, **Add to channel**.                                                                                                                                                     |
| OS7  | Unhealthy           | **Needs attention** pill (destructive). One reason: **Provena's bot was removed from the channel.** / **The channel was archived in Slack.** / **Warp disconnected from the channel.** / **Slack refused the bot's token: {code}.** Then **Cards for Warp are held until this is fixed.** | **Check again**; **Replace channel** → OS8.                             |
| OS8  | Replace dialog      | Title **Replace Warp's Slack channel**. **Cards already posted stay in the old channel and can still be decided there. New cards go to the new channel.** Then the OS2 fields.                                                                                                            |
| OS9  | Not configured      | **Slack is not configured in this environment.** No control (gate off).                                                                                                                                                                                                                   |

### OS: Tasks (OS10–OS14) — phase 2

| Id   | State             | What is shown                                                                                                                                                                                         |
| ---- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OS10 | Sidebar entry     | **Tasks** with a primary-fill count pill of the Member's open tasks; absent at zero; accessible name **Tasks, 3 open**; refreshes on navigation and every 20 s while `/tasks` is open.                |
| OS11 | Page, with tasks  | Title **Tasks**. Single list, newest first. Row: one fixed sentence, Role and Company beneath muted, age at right (**2h**, **3d**), a **Dismiss** icon button. The whole row links where the work is. |
| OS12 | Page, empty       | **Nothing needs you right now.** Muted: **Client decisions, deliveries that failed and cards waiting too long show up here.**                                                                         |
| OS13 | Dismissed section | Collapsed by default: **Dismissed this week (2)**; rows muted, keep their link; **Restore**.                                                                                                          |
| OS14 | Unavailable       | **Tasks could not be loaded.** with **Try again**. Sidebar pill absent, not zero.                                                                                                                     |

Task sentences (verbatim; the domain's `composeTaskSentence` already produces them):

| Kind                       | Sentence                                                   | Links to                                                    | Closes itself when               |
| -------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------- |
| post_approval_intro        | **Warp approved Alex Kim — send the intro**                | Triage thread (OS20)                                        | the intro is sent                |
| client_passed              | **Warp passed on Alex Kim — too senior**                   | Triage thread (OS21)                                        | never; the CPL dismisses         |
| pending_client_chase       | **Alex Kim's card has waited 3 days — chase Warp**         | the card in Slack, row expands with the template + **Copy** | client decides or card withdrawn |
| submission_delivery_failed | **Could not deliver Alex Kim's card — bot not in channel** | Company channel card (OS7)                                  | the card is delivered            |
| slack_channel_unhealthy    | **Warp's Slack channel needs attention — bot removed**     | Company channel card (OS7)                                  | channel healthy again            |

Chase template: **Hi Jane, Alex Kim has been waiting for a decision since 19 Sep. Could you take a look when you get a moment?**

### OS: Triage thread after Submit (OS15–OS27) — OS15–OS19/OS22 phase 1 (SLK-07), OS20–OS23 phase 2, OS24–OS27 phase 3

| Id   | Tone    | Banner                                                                                                                                                             | Inline action                     | When                                     |
| ---- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------- | ---------------------------------------- |
| OS15 | Info    | **Submitted by Hayk on 22 Sep · Waiting for Warp to join Slack.**                                                                                                  | **Open Company page**             | held, channel not connected              |
| OS16 | Info    | **Submitted by Hayk on 22 Sep · Posting to Slack…**                                                                                                                | none                              | posting/retrying                         |
| OS17 | Warning | **Submitted by Hayk on 22 Sep · Could not deliver: bot not in channel.**                                                                                           | **Retry** · **Open Company page** | retries exhausted; reason from OS7's set |
| OS18 | Success | **With Warp since 22 Sep · 2 days.** and **Open card in Slack** link                                                                                               | **Withdraw**                      | card pending                             |
| OS19 | Info    | **With Warp since 22 Sep · The email thread is still being posted.**                                                                                               | none                              | card up, transcript not yet              |
| OS20 | Success | **Approved by Jane Doe on 24 Sep.** + client note quoted **“Let's move fast on this one.”**                                                                        | none (composer opens, OS24)       | Approve stored                           |
| OS21 | Warning | **Passed by Jane Doe on 24 Sep · Too senior, Compensation mismatch.** + typed text quoted; if already-known: **Alex Kim was added to Warp's do-not-contact list.** | none                              | Pass stored; thread stays closed         |
| OS22 | Info    | **Withdrawn by Hayk on 23 Sep.**                                                                                                                                   | none                              | after withdrawal; Submit available again |
| OS23 | Info    | **Correction recorded by Hayk on 25 Sep on Warp's word: approve.** beneath the original banner                                                                     | none                              | after a correction                       |

Withdraw confirmation: title **Withdraw Alex Kim's card?**, line **The card in Slack will show as withdrawn and lose its buttons. The thread stays. You can submit Alex again later.**, footer **Cancel**, **Withdraw**.

Correction: a **Record a correction** link under OS20/OS21 opens: title **Record Warp's correction**, radio **Approve** / **Pass**, required multi-line **What Warp said**, footer **Cancel**, **Record**. A corrected approve opens the intro composer; creates no client feedback.

Intro composer (phase 3):

| Id   | State              | What is shown                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OS24 | Composer prefilled | Triage's reply composer opened automatically on an approved thread with no intro sent, prefilled: **Hi Alex, good news — Warp would like to meet you. You can pick a time that suits you here: {scheduling link}. Looking forward to it, Hayk**. Where Triage shows its Assistant-draft pill the composer shows **Intro from the template** with **Edit freely**. Send goes through Triage's reply send; the other decision buttons are off with **Send the intro below.** |
| OS25 | No scheduling link | Composer opens empty; OS20 gains **This Role has no scheduling link yet.** with **Add one on the Role overview** link.                                                                                                                                                                                                                                                                                                                                                     |
| OS26 | Intro sent         | Triage's sent state; OS20 gains **Intro sent 24 Sep.**; task closes; candidate reads Introduced.                                                                                                                                                                                                                                                                                                                                                                           |
| OS27 | Reply not possible | Triage's existing reasons apply unchanged; banner and task stay.                                                                                                                                                                                                                                                                                                                                                                                                           |

Submit is off with Triage's reason line while a card is pending, returns after a withdrawal or a Pass that was not "already known"; after a Pass the reason reads **Warp passed on Alex for this Role.**

### OS: Outreach Members row detail line (OS28–OS33) — OS28–30/33 phase 1 (SLK-07), OS31/32 phase 2

| Id   | Line                                                   | When                        |
| ---- | ------------------------------------------------------ | --------------------------- |
| OS28 | **Submitted 22 Sep · waiting for Warp to join Slack.** | held for the channel        |
| OS29 | **Submitted 22 Sep · could not deliver.**              | OS17                        |
| OS30 | **With Warp · 2d.**                                    | pending                     |
| OS31 | **Approved 24 Sep.**                                   | approved                    |
| OS32 | **Passed 24 Sep · too senior.**                        | passed; first picked reason |
| OS33 | **Withdrawn 23 Sep.**                                  | withdrawn                   |

Badge stays **Replied** throughout; each line links to the Triage thread. OS34 (Role overview Submissions card) is drawn but belongs to Shivam's Roles lane, not this project.

### OS: Settings Slack card (OS35–OS38) — BUILT in PR #566

| Id   | State          | What is shown                                                                                                                                                                                                     |
| ---- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OS35 | Not configured | **Slack** · **Not configured** pill. **Set SLACK_BOT_TOKEN and SLACK_SIGNING_SECRET on the web deployment to enable client approvals.**                                                                           |
| OS36 | Connected      | **Connected** pill. **Provena bot in workspace Provena · checked 5 minutes ago.** Then one row per Company channel: **#provena-warp**, the Company, its pill; each row links to the Company page.                 |
| OS37 | Disconnected   | **Disconnected** pill. **Slack refused the bot's token: invalid_auth. Cards for every Company are held.** Company rows still shown (built: each row keeps its stored pill; a token_invalid probe marks them all). |
| OS38 | Unavailable    | **Slack status could not be loaded.** with **Try again**. Instantly and HeyReach cards unaffected.                                                                                                                |

### Flows

1. **Connect a client**: OS1 → OS2 → OS3 (Settings OS36 lists it) → hiring manager accepts in Slack → OS5. Held Submissions post by themselves.
2. **Submit to approve**: Submit → OS16 → SL1 + SL5, OS18 → Approve (SL10) → SL2, SL7 → OS20, task → CPL opens task → OS24 → send → OS26, task closes, Members OS31.
3. **Submit to pass**: … → Pass (SL13) → empty → SL15 → two reasons + a line → SL3, SL7 → OS21, task → CPL dismisses → Members OS32. Already-known → OS21 second line + Company suppression card.
4. **Nobody decides**: OS18 ages → at 3 business days chase task → CPL copies template, posts in the thread → client decides or CPL withdraws.
5. **Withdraw**: OS18 Withdraw → confirmation → SL4, SL8 → OS22, Members OS33, Submit again. Archiving a Role does the same without the dialog.
6. **Delivery fails**: Submit → OS16 → bot removed → retries out → OS17 + task + Company card OS7 → CPL fixes in Slack or Replace channel → Retry or automatic re-post → OS18.
7. **Wrong press**: Provena member → SL19; client on a decided card → SL20; OS unreachable → SL22, nothing stored.
8. **Candidate writes after the intro**: OS26 → candidate replies → Triage's reopen rule; CPL replies with the plain composer; Submit off; no card, task or Slack post; classifier skips.

### Screen decisions (accepted)

1 Tasks is a sidebar entry with a count pill and `/tasks`, not a bell. 2 The five fixed Pass reasons as above. 3 Decided card uses a Slack @mention. 4 Card context names the CPL by first name. 5 A Pass's typed text is quoted only in the OS. 6 A passed task never closes itself. 7 The intro composer opens automatically from any entry point. 8 Connect prefills `provena-{slug}` and the stored hiring-manager email. 9 Resend rate-limited to once an hour. 10 OS34 drawn, not built. 11 A Provena member's press gets the one-line private reply, even the submitting CPL. 12 Health check every five minutes, shown as "checked N minutes ago". 13 Intro to the candidate alone.

Mockups: `handoff/mockups/*.dc.html` (39 artboards, generated by `handoff/mockups/build.mjs`, which reuses `docs/plans/triage/mockups/css.mjs` + `ui.mjs`; `canvas.json` is the artboard layout). Open the HTML in a browser.

## 4. Architecture (accepted 2026-09-22)

### Decisions AD1–AD13

- **AD1** One ingress route, `POST /api/slack/events` on the web app, for Events API and interactivity: verifies the signature over the raw body, answers the URL challenge, opens a window synchronously on a button press, writes a window submission or event durably and acknowledges.
- **AD2** Decisions commit synchronously in the route (`private.record_submission_decision`) before Slack is answered; everything after (card update, thread line, task) is an outbox event a worker consumes. Thread messages and channel events go through the existing webhook inbox (`accept_webhook_event` → `process-slack-inbox-v1`).
- **AD3** Card delivery is a worker (`post-submission-card-v1`) consuming `provena/submission.delivery.requested.v1`; `submit_from_triage` appends it (X1). Claim → re-check channel health → post card → transcript → `awaiting_delivery → posting → pending` and candidacy `replied → submitted` only after the message reference is stored. Held Submissions stay `awaiting_delivery` with a hold reason; the channel becoming healthy re-requests them.
- **AD4** Bot token and signing secret are static deployment secrets (`SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET`) behind `SLACK_CLIENT_APPROVAL_ENABLED` on both apps; not Vault.
- **AD5** The channel is created by a worker from durable intent (a `slack_channel_requests` row + outbox event); `provision-slack-channel-v1` creates it, sends the Connect invitation, records the invite id. Short "Creating…" state on the card.
- **AD6** Channel health is observed, not inferred: `check-slack-channels-v1` every five minutes over every non-retired channel and after every failed post, via `conversations.info`; Slack's own events are applied but not relied on.
- **AD7** Thread capture reuses the unified message model: one `conversations` row per card, one `messages` row per Slack message (`channel='slack'`, `ts` as external id), `external_actors` per client author; edits/deletions applied by external id keeping the prior text (`message_revisions`).
- **AD8** Tasks are `app.operator_tasks` (existing, dedupe key, `raise_operator_task`); this project adds types, the assignee rule, self-closing rules, the first reads and Dismiss.
- **AD9** A Pass writes one `feedback_events` row kind `client_pass`, `actor_kind='external_actor'`, codes in `structured_feedback_json`, text in `reason_text`, the Submission's `role_brain_version_id`; already-known calls `apply_company_suppression` with reason `client_dnc` in the same transaction.
- **AD10** A correction is its own append-only row `submission_decision_corrections`, never a second `submission_decisions` row; a corrected approve moves the candidacy and opens the intro; no feedback event.
- **AD11** The intro is Triage's reply send with a template: `request_triage_reply_send` gains `p_intro`; an `is_intro` send settling `sent` closes the task and moves `client_approved → introduced` (X2).
- **AD12** Card, windows and every bot string are composed in `packages/integrations/src/slack/` from typed inputs behind an application port; button values carry an opaque signed action reference.
- **AD13** Withdrawal is a Submission status `withdrawn`; archiving a Role withdraws its pending cards via a trigger consequence (X4); a withdrawn candidacy stays `submitted` in the pipeline; Submit accepts a candidacy at `submitted` when its only open Submission is withdrawn, opening a new attempt.

### Commands — web role (Member; all `(p_actor_member_id, p_actor_auth_user_id, …, p_idempotency_key, p_correlation_id)`, active-pair checked, idempotency per `submit_from_triage`'s pattern, `22023` for malformed input)

Phase 1 (built): `request_slack_channel(company, name, invite_email, replaces_channel_id)` → `slack_channel_requests` row + `slack-channel.provision.requested.v1`; refuses `name_claimed` (Slack never frees a name), `channel_request_open`, `channel_live`, `company_archived`, invalid input. `resend_slack_invitation(channel, …, p_invite_email default null)` → `slack-channel.invite.requested.v1` (`too_soon` under an hour, `not_pending`; a new address replaces the stored one). `request_slack_channel_member(channel, external_user_id)` → id appended to `slack_channels.pending_member_user_ids_json` + invite event (`not_connected`). `request_slack_channel_check(channel)` → check event. `withdraw_submission(submission, expected_lock_version)` → `withdrawn`, card-update event, reopens the Triage thread. `retry_submission_delivery(submission)` → `post_failed → awaiting_delivery` (`not_failed`, `channel_unhealthy` by name).

Phase 2: `record_submission_decision_correction(submission, decision, note)` (`not_decided`, `note_required`); `dismiss_operator_task` / `restore_operator_task` (`not_open` / `not_dismissed`).

### Commands — ingress (web role, called by the route)

Phase 1 (built): `accept_slack_event(p_event_type, p_external_event_id, p_payload, p_payload_sha256, p_received_at, p_correlation_id)` — resolves/creates the global `slack` provider connection (absent ⇒ `disconnected`/`not_probed`) and delegates to the worker-only `accept_webhook_event('slack', …, 'slack:event:<id>' dedupe)`; event type pattern `^[a-z][a-z0-9_]{0,63}(:[a-z][a-z0-9_]{0,63})?$`.

Phase 2: `authorize_slack_action(submission, nonce, channel_id, team_id, user_id)` — verifies pending, channel matches and is live, actor team ≠ installation team; returns candidate name, Role title, the Brain version's anti-pattern labels, the upserted `external_actors` id. Refuses `not_pending` (→ SL20 with the decider), `withdrawn` (→ SL21), `provena_member` (→ SL19), `channel_mismatch`, `stale_reference`. `record_submission_decision(submission, nonce, trigger_id, team_id, user_id, display_name, decision, reasons[], note)` — one transaction: actor upsert; Pass → `feedback_events` + `client_dnc` suppression when already-known; `submission_decisions` row (`slack_interaction_id` = trigger_id); `pending → approved/passed`, `decided_at`; `transition_candidate` to `client_approved/client_passed`; task `post_approval_intro` or `client_passed` assigned to the Role's CPL; `submission.card.update.requested`. Refuses `already_decided` (repeated trigger_id replays; a different one answers with the existing decision), `not_pending`, `provena_member`, `empty_pass` (backstop), `stale_reference`.

### Commands — worker role

Phase 1 (built): `settle_slack_channel_request`, `record_slack_channel_observation` (an observation with no remote team never promotes to `connected`, completes the task or re-requests deliveries; only one carrying a remote team, or a remote `member_joined`, does), `record_slack_invite_event` (`ignored_bot`, `ignored_retired`, `unmatched`), `record_slack_invite_resent`, `settle_slack_channel_member_invite`, `record_slack_connection_probe(p_status, p_error_code, p_team_id, p_enterprise_id, p_bot_user_id, p_team_name, p_app_id)` (returns `outcome, connection_id, installation_id, re_requested_delivery_count`; `token_invalid` fans out to every channel; connected re-requests `gate_off` holds), `claim_submission_delivery(…, p_gate_enabled)` (outcomes `claimed | held(no_channel|channel_unhealthy|gate_off) | not_awaiting | already_claimed | not_found`, returns the card facts and transcript), `settle_submission_delivery(…)` (`posted | replayed | withdrawn | retry_requested | failed | claim_lost | not_found`; `posted` creates the `conversations` row, sets `pending`, transitions the candidacy), `record_submission_transcript_posted(…, p_chunks jsonb)` (accepted on `pending` with the kept claim token), `claim_webhook_deliveries('slack', …)` six-argument overload (the five-argument one wraps `'instantly'`), worker reads `load_slack_channel_request`, `load_slack_channel_for_worker`, `list_slack_channels_to_check` (jsonb, `schemaVersion: 1`). Delivery events are keyed on `submissions.delivery_request_count`.

Phase 2: `record_slack_thread_message(...)`, `record_slack_message_revision(...)` (match by `(provider_connection, 'slack', thread_ts)` and `external_message_id`; unknown thread → `unmatched`), `mark_submission_card_updated(submission)`, `raise_pending_client_chase_tasks(now)` (3 US-Eastern business days, deduped per Submission), `complete_operator_task_for(subject, type)`.

### Reads (web role)

Built: `load_company_slack_channel(actor, actor_auth, company_id)` (channel document incl. `installationTeamId`, `remoteTeamIds`, `inviteStateChangedAt`, `pendingMemberUserIds`…; the open/failed request; `suggestedName`, `suggestedInviteEmail`), `load_slack_connection_summary(actor, actor_auth)`; `load_role_identity.slack_channel_configured` (X8) true only for a connected channel. Phase 2: `load_operator_tasks`, `count_open_operator_tasks`, `load_submission_client_state`; `load_triage_thread` carries the client state (X3); `load_member_sending_facets.clientDelivery` (X6); `load_role_submissions` (X7).

### Workers and schedules (all on the workflows app's `functions` array, generic outbox lane)

| Function                                                                     | Trigger                                                                              | Retries | Does                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provision-slack-channel-v1` (built)                                         | `slack-channel.provision.requested.v1`                                               | 8       | find-by-name (never adopts the replaced channel) → `conversations.create` private → `inviteShared` by email (`external_limited:false`) → settle; `name_taken` settles failed, no retry.                                                                                                                                                                                                 |
| `invite-slack-channel-member-v1` (built)                                     | `slack-channel.invite.requested.v1` (`inviteKind` email/user)                        | 8       | resend by email (records the new invite id) or invite the pending user ids and settle exactly those.                                                                                                                                                                                                                                                                                    |
| `check-slack-channels-v1` (built)                                            | cron `*/5 * * * *` + `slack-channel.check.requested.v1`                              | —       | `auth.test` probe (maps Slack auth errors → `token_invalid`; gate/token absent → `provider_not_configured`), then `conversations.info` per channel → observation (`not_found` ⇒ bot_removed, archived, or healthy with the remote team list).                                                                                                                                           |
| `process-slack-inbox-v1` (built, channel events only)                        | `provena/webhook.process.requested.v1` (no filter — claims by provider) + cron `*/1` | 8       | routes invite/member/unshare/archive events to `record_slack_invite_event`; every `message*` finalises informational until phase 2.                                                                                                                                                                                                                                                     |
| `post-submission-card-v1` (SLK-07)                                           | `submission.delivery.requested.v1`                                                   | 5       | claim → health at claim (hold) → compose card with the action reference → `chat.postMessage` (metadata `provena_submission` + nonce) → settle `pending` → transcript replies ≤4,000 chars → `record_submission_transcript_posted`. Concurrency key: the Submission. Crash between post and settle: find the card by its nonce in `conversations.history` metadata before posting again. |
| `update-submission-card-v1` (SLK-07 withdraw branch, SLK-11 decision branch) | `submission.card.update.requested.v1` (`reason` decision/withdrawn)                  | 5       | `chat.update` → thread line → `mark_submission_card_updated`.                                                                                                                                                                                                                                                                                                                           |
| `sync-slack-threads-v1` (SLK-11)                                             | cron `*/10`                                                                          | 1       | `conversations.replies` over cards pending or decided in the last 7 days, reconciled by `external_message_id`.                                                                                                                                                                                                                                                                          |
| `raise-pending-client-chases-v1` (SLK-12)                                    | cron `0 * * * *`                                                                     | 1       | `raise_pending_client_chase_tasks(now)`.                                                                                                                                                                                                                                                                                                                                                |

Rate limits: HTTP 429 → `ratelimited` with `Retry-After` → `RetryAfterError`. No worker calls Slack inside a database transaction. Every call is a recorded provider effect keyed on the event (`providerIdempotencyFor`).

### Cross-lane changes X1–X9

X1 (done) `submit_from_triage` appends the delivery event; `withdrawn` treated as closed. Still to do in phase 2: refuse `client_passed` by name (`client_passed_for_role`, D10). X2 (phase 3) `request_triage_reply_send` gains `p_intro`; `triage_reply_sends.is_intro`; settlement → `introduced` + task close; classifier skips introduced. X3 (phase 2) `load_triage_thread` carries the client state. X4 (phase 3) archive consequence as a trigger on `roles.status`. X5 (phase 2) `candidate_transition_is_legal` gains `client_passed → client_approved`. X6 (phases 1–2) `load_member_sending_facets.clientDelivery`. X7 (phase 2) `load_role_submissions` over every status. X8 (done) `load_role_identity.slack_channel_configured` = live connected channel — **tell Shivam** (his Roles overview reads it). X9 (done differently) a dedicated `record_slack_connection_probe` rather than widening the Instantly probe.

### Migrations

1. `20260923010000_slack_channels_and_delivery` — done (PR #564). Floor unchanged (`20260920150000`).
2. `slack_decisions_and_threads` (SLK-09): `submission_decision_corrections`, `message_revisions`, `operator_tasks` type widening + `dismissed_at/by`, the phase-2 commands and reads, X3, X5, X6 part two, X7. Worker floor moves for the inbox processor's new outcomes.
3. `slack_intro_send` (SLK-15): `triage_reply_sends.is_intro`, the `request_triage_reply_send` overload (old signature kept one revision), the settlement hook, X2, X4.

Every migration also: `packages/database/src/schema-compatibility.ts` MAX (+ its test), suites `01`/`02` revision pins, suite `03` table lists, `infrastructure/backups/production-classification.json` (+ `scripts/backup/classification.test.ts` count), Prisma projection (`prisma format`/`validate`, `verify-drift`), `scripts/database/provision-hosted-database.ts` inventory + test pins, and — as PR #564 did following commit c07d4474 — the staging scoped-sending contract bridge (`isReviewedScopedSendingContractBridge`, `deploy-staging.yml` head literals, `scripts/infrastructure/staging-deployment-workflow.test.ts`, `docs/plans/scoped-sending-staging.md`, `infrastructure/vercel/README.md`). Mint the timestamp above every ref's highest (`git log --all -m --diff-filter=AR --name-only -- 'supabase/migrations/*'`), never lower the floor, and use the asserted enum-swap pattern.

### Configuration

`SLACK_CLIENT_APPROVAL_ENABLED` (exact `1`, both apps), `SLACK_SIGNING_SECRET` (web and delivery workers), `SLACK_BOT_TOKEN` (both) in `packages/config/src/internal/runtime-env.ts`; readiness reports `slackClientApprovalEnabled`; deploy workflows forward the secrets only while the repository variable is `1`; the provider-free lane blanks all three. The manifest is `packages/integrations/src/slack/manifest.yaml` (spike manifest minus `users:read.email`, plus `channel_unarchive`). The web ESLint boundary admits `@provena/integrations/slack/{ingress,interactive,compose}` and refuses `slack/execution` (`scripts/architecture/verify-boundaries.ts` proves it).

## 5. Original code snapshot (2026-09-23 01:00 EDT; see takeover above)

Worktrees under `.claude/worktrees/` (each has `pnpm install` done):

| Worktree       | Branch                     | Base                   | Content                                                                                                                                                                                                                 |
| -------------- | -------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `slack-spike`  | `feat/slack-connect-spike` | main                   | The owner-run Slack Connect spike (`scripts/local/slack-connect-spike*.ts`, `docs/plans/slack/spike.md`). **PR #557 is still OPEN**, CI green — merge it too (docs + a script; no runtime).                             |
| `slack-build`  | `feat/slack-01-contracts`  | `origin/main` 5ccd8d81 | Phase 0 (SLK-01 + SLK-02). Commits d8d53916, 300a0ff1. **PR #563**, CI green.                                                                                                                                           |
| `slack-schema` | `feat/slack-03-schema`     | #563                   | Migration 1 (SLK-03). Commits d314989d, bf65f214, 8e2970fe, 0223430e, 37857ab9, and the `inviteStateChangedAt` + `p_invite_email` commits. **PR #564**, CI green as of the last run (re-check after the final commits). |
| `slack-phase1` | `feat/slack-04-workers`    | #564                   | SLK-04 + SLK-05 (workers, route, inbox processor, manifests, boundary docs). **PR #565**, CI green as of the last run.                                                                                                  |
| `slack-cards`  | `feat/slack-06-cards`      | #565                   | SLK-06 (Company card, Settings card). **PR #566**: `Database foundation` green; `Verify` failed twice on one Playwright test (see §6 step 1). This branch also carries this handoff.                                    |

Merge order (each PR's base is the one above it): #557 (independent) → #563 → #564 → #565 → #566. Merge top-down; after each merge retarget the next PR's base to `main` (GitHub does this automatically when the base branch is deleted, but verify) and let CI re-run. **Coordination rule from the owner**: shared migration/outbox/registration work requires coordination. The owner has now given standing approval for independently reviewed changes after required CI, including this train; do not request the same nod again. The shared Sending/Triage QA stack remains off limits.

Linear: project "Slack Integration" (P-PRO-13). PRO-272…277 are In Review with PR links; PRO-279 is now In Progress; gates remain uncompleted. Other later issues remain Backlog until their implementation starts. Update the ticket state and add the PR link when you open a PR; write the completion record on close.

What each PR contains, in one line each — read the PR descriptions for the full validation records:

- **#563** domain closed sets, `SlackPort` + fakes + `unavailableSlackPort`, signed action reference (WebCrypto HMAC, base64url), contracts (five outbox events on the generic lane; zod for every Slack payload and Web API response; `maximumSlackRequestBodyBytes`), integrations (`slack/ingress` verify-over-bytes + bounded body + parser; `slack/execution` client with shared `call.ts`; `slack/interactive` = openView/postEphemeral/listTeamUsers; `slack/compose` card/windows/replies/transcript with Slack's 75-char option and 3,000-char section limits), config gate + readiness + deploy forwarding + ESLint boundary.
- **#564** the migration described in §4 plus companions; Triage phase-2 acceptance story updated to expect the one delivery event.
- **#565** the three channel workers, `apps/workflows/src/lib/slack.ts` composition (real client only with gate AND token), `POST /api/slack/events` (proxy exemption by exact path; 503 before read with gate off; 413/400/401; challenge; events → `accept_slack_event`; interactions → 200 + "could not record" ephemeral in `after()`), `process-slack-inbox-v1`, deploy manifests + `verify-workflow-runtime.ts` pins (staging 44→50, production 42→48 function ids), AGENTS/README boundary text.
- **#566** the cards, five Server Actions in `slack-channel-actions.ts` (guard → gate → strict zod → repository → typed outcome; idempotency key + correlation id; revalidate + best-effort outbox wake), `slack-directory.ts` (60 s per-team in-process cache, submit-driven, real names only, deleted/bots/Slackbot filtered), `slack-channel-web-repository.ts`, Settings card, `en.json`, Playwright specs + `playwright.slack.config.ts` (port 3102, `test:e2e:slack` in the chain).

Facts learned the hard way (already encoded in the code; do not undo):

- The outbox personal-data scanner refuses uppercase Slack ids in `payload_json` → events carry Provena UUIDs only; invite targets live on `slack_channels.pending_member_user_ids_json`.
- `claim_webhook_deliveries` claimed every provider → the six-argument `p_provider` overload; the Slack processor wakes on the shared event with no `if` filter and exits on an empty batch.
- Slack reports an unshared channel as `is_ext_shared: false`; a health observation without a remote team must never promote a channel to `connected` or the poll undoes `channel_unshared`.
- Slack never frees a channel name (archived included) → `name_claimed` at request time, and the worker never adopts the channel a request replaces.
- `submit_from_triage`'s in-flight predicate must literally equal `submissions_one_open_post_idx`'s; `load_triage_thread`'s `submissionInFlight` fragment was patched to include `withdrawn`.
- A settle replayed after a withdraw-during-posting answers `withdrawn` without writing (the `conversations` unique would otherwise fire).
- The Slack Web API read methods refuse JSON bodies → everything is form-encoded (`encodeSlackForm`).
- Sub-agents die at the claude.ai usage limit around 22:50 local; a worktree survives, respawn with the same brief.
- `pnpm check` web tests time out when two agents run the web suite concurrently; run it alone.

### Original checkout snapshot (2026-09-23 01:10 EDT; superseded by takeover and PROGRESS)

| Checkout                                                             | Branch @ HEAD                                                                                                                                 | Uncommitted                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| main checkout `/Users/tharsihanariyanayagam/code/provena/provena-os` | `docs/outreach-publishing-and-sending-plans` @ b417ec04 (the Sending/Triage QA Codex session's branch — **not ours; do not touch its files**) | `M docs/plans/outreach/implementation-state.json`, untracked `.claude/`, `docs/plans/SESSION_HANDOFF_LOCAL_SENDING_TRIAGE_2026-09-22.md`, `docs/plans/sending-qa-handoff.md`, `docs/plans/triage/` — all belong to the other session. The only Slack file there is an untracked copy of this handoff at `docs/plans/slack/HANDOFF.md` so you can find it from the default checkout. |
| `.claude/worktrees/slack-spike`                                      | `feat/slack-connect-spike` @ 9da72226                                                                                                         | clean; PR #557 open. Holds the gitignored `.env.slack-spike.local` with the two Slack secrets (never print/commit). Also tracks `docs/plans/triage/mockups/` (the Triage mockup helpers).                                                                                                                                                                                           |
| `.claude/worktrees/slack-build`                                      | `feat/slack-01-contracts` @ 300a0ff1                                                                                                          | clean; PR #563.                                                                                                                                                                                                                                                                                                                                                                     |
| `.claude/worktrees/slack-schema`                                     | `feat/slack-03-schema` @ 3fecf964                                                                                                             | clean; PR #564.                                                                                                                                                                                                                                                                                                                                                                     |
| `.claude/worktrees/slack-phase1`                                     | `feat/slack-04-workers` @ 0f840993                                                                                                            | clean; PR #565.                                                                                                                                                                                                                                                                                                                                                                     |
| `.claude/worktrees/slack-cards`                                      | `feat/slack-06-cards` @ 7e1c8ac8 + the handoff commit                                                                                         | PR #566. The Playwright fixture fix in §6 step 1 is **not yet made** — that is the one piece of known-pending code work.                                                                                                                                                                                                                                                            |

The private migration rig may still be running: Docker container `provena-slack-rig` on port 55832 (`docker rm -f provena-slack-rig` to drop it; `bash handoff/rehearse.sh up` rebuilds it). No web/workflows/Inngest dev server was started by this session. No hosted environment, provider account or Slack workspace was changed; the sandboxes hold only the spike's channels.

Scratchpad artefacts of the building session (not needed, listed for completeness) live under `/private/tmp/claude-501/-Users-tharsihanariyanayagam-code-provena-provena-os/79e0812a-f05b-4aeb-93d3-aef0004d5dd9/scratchpad/` (check logs, review logs, the original contract sheets); everything Codex needs from there is copied into `docs/plans/slack/handoff/`.

Sub-agent transcripts (lane reports, the four review reports with their full findings) are at `~/.claude/projects/-Users-tharsihanariyanayagam-code-provena-provena-os/79e0812a-f05b-4aeb-93d3-aef0004d5dd9/subagents/agent-a<name>-*.jsonl`; `jq -r 'select(.type=="assistant") | .message.content[]? | select(.type=="text") | .text' <file>` prints an agent's prose. Names: `lane-a-domain`, `lane-b-contracts`, `lane-c-integrations`, `lane-d-config`, `phase0-review`, `lane-slk03-migration`, `slk03-review`, `lane-slk04-workers`, `lane-slk05-ingress`, `phase1-review`, `lane-slk06-cards-2`, `slk06-review`.

## 6. Immediate next actions, in order

1. **(Done after this handoff was written — verify CI.)** Fix PR #566's one failing Playwright test. `apps/web/e2e/company-slack-channel-fixture.ts` → `recordSyntheticProbe()` calls `private.record_slack_connection_probe('connected', null, 'T0SYNTH01', null, 'U0SYNTHBOT', 'Provena', 'provena')`; the function validates `p_app_id ~ '^A[A-Z0-9]{1,31}$'` and refuses `'provena'` with "Slack connection probe input is invalid." Pass `null` for the app id (accepted on `connected`) — or `'A0SYNTH01'`. Commit as `test(web): …`, push, wait for Verify (~45 min). 223 of 224 browser tests already passed.
2. **Ask the owner for the merge nod** (or the standing "just merge"), then run the merge train #557, #563, #564, #565, #566, re-checking CI after each retarget. Tell Shivam about X8 before #564 merges.
3. **HG-1 checkpoint** (PRO-278). Build a private rig on ports that do not collide with the shared stack (the shared local Supabase is 54321/54322; web 3000 is likely taken by the QA session): a throwaway Postgres (see `handoff/rehearse.sh` for the container recipe; you need the app's `pnpm local:setup`-equivalent logins — read `scripts/local/setup.ts` and `scripts/local/environment.ts` to point `DATABASE_URL`/`WORKER_DATABASE_URL`/`DIRECT_URL` at your rig), the web app on e.g. 3100, workflows + Inngest dev, `ngrok http 3100`, the Slack spike app's Event Subscriptions and Interactivity request URLs re-pointed at `<ngrok>/api/slack/events`, `SLACK_CLIENT_APPROVAL_ENABLED=1` and the two secrets from the gitignored `.claude/worktrees/slack-spike/.env.slack-spike.local` (never commit or print them). Walk the checklist in PRO-278 in a browser against the sandboxes (Provena Spike team `T0C3J5DQNAW`, Warp Spike team `T0C4CK0BW7J`; hiring manager "Thar Test" `owner-controlled Thar Test sandbox address` is in Warp Spike; `separate owner candidate-test address` is the owner's _candidate_ address — keep them separate). Use a fresh channel name (`provena-warp-hg1`). Record what you saw per step (screenshots) in the PRO-278 ticket and in this folder's progress log (`handoff/PROGRESS.md`, create it). Leave the rig at step 1.
4. **SLK-07** (PRO-279): `post-submission-card-v1`, `update-submission-card-v1` withdraw branch, Triage banners OS15–OS19/OS22 + Withdraw dialog, `withdrawSubmissionAction`, `retrySubmissionDeliveryAction`, X6 part one (Members lines OS28–30/33). The database side already exists in migration 1 (`claim_submission_delivery`, `settle_submission_delivery`, `record_submission_transcript_posted`, `withdraw_submission`, `retry_submission_delivery`); the card/transcript composers exist in `slack/compose`; the action reference signer is in `@provena/application`. Branch `feat/slack-07-delivery` off #566's branch. Then HG-2 (PRO-282), then SLK-08 (PRO-283).
5. Phase 2: SLK-09 (migration 2, rehearse on the rig) → SLK-10, SLK-11, SLK-12 in parallel → SLK-13 → HG-3 → SLK-14. Phase 3: SLK-15 → SLK-16 → HG-4 → SLK-17 (which also moves the planning docs into `docs/plans/slack/` as markdown — this folder is the start of that).

## 7. Remaining tickets (full text as minted; the Linear ids are the source of truth)

### SLK-07 (PRO-279) — Card delivery: post and update workers, delivery states in Triage and Outreach

Outcome: a held Submission becomes a card with its transcript in the client's channel; withdrawal and delivery failure are visible and actionable in Triage and on the Members row.
Owned paths: `apps/workflows/src/inngest/post-submission-card.ts`, `update-submission-card.ts`; Triage banners OS15–OS19 and OS22 and the Withdraw dialog in `apps/web/src/features/triage/`; `withdrawSubmissionAction`, `retrySubmissionDeliveryAction`; X6 part one (`clientDelivery` on `load_member_sending_facets`, parsed in `sending-member-facets.ts`; OS28–OS30 and OS33 in `members-status.tsx`); `en.json` `Product.Triage.client`, `Product.Outreach.sending.memberRows.client`.
Acceptance: claim → channel health at claim (held with the reason if not) → card composed with the action reference → `chat.postMessage` → settled `pending` with the `ts`, the `conversations` row and `posted_at` in one update satisfying `submissions_posted_check` → candidacy `replied → submitted` → transcript in ≤4,000-char replies → `transcript_posted_at`. A crash between post and settle is recovered by finding the card by its nonce in message metadata; one Submission never gets two cards. Attempts exhausted → `post_failed`, task `submission_delivery_failed`, OS17. Withdraw → `withdrawn`, card SL4 and thread line SL8 through `update-submission-card-v1`, OS22, Submit available again. Retry from OS17 re-queues; a still-unhealthy channel is refused by name. Members lines OS28/29/30/33 from the facet; badge stays Replied. Delivery keyed on the Submission; the provider-free runtime proves a duplicate delivery of the event posts once.
Validation: workflows vitest; `pnpm test:integration` (CI); component tests; `pnpm test:e2e` for the banners and lines; `pnpm check`. Exit: HG-2. Gate off holds every Submission with `gate_off`.

### HG-1 (PRO-278), HG-2 (PRO-282), HG-3 (PRO-289), HG-4 (PRO-293) — checklists

Reproduced from Linear; run them yourself, record, leave the rig ready.

- **HG-1**: Company page → Connect → dialog prefilled → Create and invite → OS3 within seconds; channel exists in Provena Spike with the bot. Accept as Thar Test → OS5 within the next poll; Settings lists it Connected. Add a person from Warp → the Warp owner joins without an email. Kick the bot → OS7 "bot removed" within five minutes or after Check again; re-add → Check again → OS5. Replace channel → OS8 → new channel created, old retired and still visible in Slack. Gate off → OS9 and OS35; nothing errors. Must never connect a real client's workspace or flip a hosted gate.
- **HG-2** (after SLK-07): Submit in Triage → OS16 → SL1 with SL5 under it → OS18 with the Open card link → Members OS30. Press a button as Thar Test → SL22 text, nothing changes. Withdraw → confirmation → SL4/SL8 → OS22 → Submit again posts a second card for attempt 2. Remove the bot and wait for Check again/cron to show OS7, then Submit a second synthetic candidate → OS15 names `bot not in channel`, with one `slack_channel_unhealthy` task and no post attempt or `submission_delivery_failed` task. Re-add the bot; a healthy check requeues the held card automatically and OS18 follows. Separately, prove a definite `not_in_channel` post refusal while the channel is still recorded healthy → OS17 and one `submission_delivery_failed` task; provider-free acceptance may prove this race-sensitive branch. A candidate with no LinkedIn → "No LinkedIn on file"; a long thread → continued replies numbered. Must never put a real person on a card.
- **HG-3** (after SLK-13): three cards posted from Triage's fixture, chase threshold lowered to minutes. Card 1 as Thar Test: Pass → empty → error stays open → two reasons + a line → SL3/SL7 → OS21 with the text → Tasks "Warp passed on …" → Members OS32 → dismiss. Card 2: Approve with a note → SL2 → OS20 → task "Warp approved …" → OS31; then as the Warp owner press Pass → SL20; then as yourself in Provena Spike press Approve → SL19. Card 3: Pass with only "We already know this person" → OS21 second line → Company suppression list shows the person with reason client do-not-contact → Sending's readback observes the suppression. In card 1's thread: reply, edit, delete → all visible on the Triage thread within a minute. Record a correction (approve, note) → OS23 beneath OS21 → intro task. Wait past the chase threshold → chase task with the template → Copy → post in the Slack thread → shows on the Triage thread.
- **HG-4** (after SLK-16), local with the injected fake reply send: Approve as Thar Test → task → composer prefilled → edit → Send → sent, task gone, Introduced, Members still Approved → reply as the candidate (fixture) → thread reopens with the banner and the plain composer. A Role with no scheduling link → banner + empty composer → add the link → prefilled. Archive a Role with a pending card (via the database until Shivam's command exists) → SL4. Staging step is the owner's alone (one real intro to his own address through the existing reply-send drill).

### SLK-08 (PRO-283) — Phase 1 acceptance

A provider-free Playwright journey (connect with fake Slack, Submit, card posted, withdraw, delivery failure and retry) through the real Server Actions and workers with the injected fake; the spike's recorded payloads committed as signed fixtures for the route and processor; README/AGENTS describe the boundary (live behind the gate, off everywhere, no client connected, buttons answer SL22 until phase 2); `pnpm check`, `pnpm check:foundation`, `pnpm test:e2e` green locally (or CI-attributed); HG-1 and HG-2 records linked. Closes only after the owner records the gates.

### SLK-09 (PRO-284) — Migration 2

Owned: the migration and pgTAP; `submission_decision_corrections`, `message_revisions`; `operator_tasks` type widening (`client_passed`, `submission_delivery_failed`, `slack_channel_unhealthy` — note phase 1 already widened the type check for `slack_channel_unhealthy` and `submission_delivery_failed`; verify before adding) and `dismissed_at/by`; commands `authorize_slack_action`, `record_submission_decision`, `record_submission_decision_correction`, `record_slack_thread_message`, `record_slack_message_revision`, `mark_submission_card_updated`, `raise_pending_client_chase_tasks`, `complete_operator_task_for`, `dismiss_operator_task`, `restore_operator_task`; reads `load_submission_client_state`, `load_operator_tasks`, `count_open_operator_tasks`; X3, X5, X6 part two, X7; repositories and ports; a concurrency script in `scripts/local/`. Acceptance as in the Linear ticket (one-transaction decision; replay on `trigger_id`; `already_decided` naming the first; empty Pass refused; `authorize_slack_action` outcomes; corrections never touch `submission_decisions`; thread messages matched by thread_ts + external id, edits keep prior text, deletions append a revision, unknown thread `unmatched`, duplicate event id no-op; tasks with dedupe, self-closing, dismiss/restore within seven days, `load_operator_tasks` scoped to the Member's Roles plus unassigned; chase sweep once per Submission after three US-Eastern business days tested across a weekend; concurrency script: two decisions serialise and one wins, a decision racing a withdrawal is refused; grants/RLS/Prisma/classification). Cross-lane X7 — tell Shivam.

### SLK-10 (PRO-285) — Ingress interactivity

The handler's `block_actions`/`view_submission` branches: client press → `authorize_slack_action` → the right window (anti-patterns first, fixed five, already-known) → 200 within budget; Provena member → SL19; decided → SL20 with the decider; withdrawn → SL21; database outage or bad/expired reference → SL22 and nothing stored; Approve submission → commit then 200; Pass empty → 200 with `response_action: errors` on `pass_reasons`; Pass with content → commit then 200. Replayed-payload tests signed with the test secret; timing test. The action reference is verified before any database read; the actor comes from Slack's payload. `slack/interactive` (openView, postEphemeral) is the one place the web calls Slack.

### SLK-11 (PRO-286) — Thread capture and the decided-card update

`process-slack-inbox-v1` message branches with `users.info` on a first-seen author; `update-submission-card.ts` decision branch (SL2/SL3 + SL7); `sync-slack-threads.ts` ten-minute cron over `conversations.replies` for cards pending or decided in the last seven days. New/edited/deleted messages from both orgs → `messages` + `message_revisions`; bot posts recorded once as the bot's; attachments as name/type/link; ordinary channel messages `unmatched`. Catch-up reconciles three missed messages storing none twice. Card update retried until `chat.update` succeeds, keyed on the Submission; thread line posts once; `mark_submission_card_updated` closes it. Every Slack call a recorded effect; duplicate event delivery a no-op.

### SLK-12 (PRO-287) — Tasks

`apps/web/src/components/product/app-shell.tsx` (fifth `navigationItems` entry; `ShellRoute`/`labelKey` widened), `app/(workspace)/layout.tsx` (`loadTasksBadgeCountAction` beside the Triage badge), `app/(workspace)/tasks/page.tsx`, `features/tasks/**` (loaders, view model, components, `dismissTaskAction`, `restoreTaskAction`), `en.json` `Product.Shell.tasks`, `Product.Tasks`; `apps/workflows/src/inngest/raise-pending-client-chases.ts` cron `0 * * * *`. Badge counts the Member's open tasks (their Roles plus unassigned), absent at zero/unavailable, refreshed on navigation and every 20 s on `/tasks`, accessible name "Tasks, N open". Page renders the five sentences with Role, Company, age; rows link per I3; chase row expands with template + Copy; Dismiss/Restore; dismissed section collapses; OS12/OS14. Gate off: no entry, page unavailable. Chase threshold a stored value overridable in local config. Axe/landmarks at 1440/768/390 and 200 %. Heads-up to Shivam (his shell).

### SLK-13 (PRO-288) — Triage thread client states, correction, Members lines

Triage's banner slot (`features/triage/components/thread-banners.tsx`) with OS20–OS23; the correction dialog and `recordSubmissionDecisionCorrectionAction`; the Slack thread rendered under the email thread with author names and edit/deleted markers; OS31/OS32 in `members-status.tsx`; Submit's reason line after a Pass reads exactly D10's string; after a withdrawal Submit returns; `en.json` `Product.Triage.client`. Exit: HG-3, SLK-14.

### SLK-14 (PRO-290) — Phase 2 acceptance

Playwright journey through approve, pass, already-known, wrong presses, a thread edit/deletion, the Tasks page; sandbox re-run of S1, S4–S7 against the real route and workers recorded in the progress log; README/AGENTS updated; all gates green; HG-3 linked.

### SLK-15 (PRO-291) — Migration 3 and the intro send hook (X2, X4)

`triage_reply_sends.is_intro`; the `request_triage_reply_send` overload with `p_intro` (old signature kept one revision); the settlement hook in `send-triage-reply-v1`'s settle step calling `transition_candidate` to `introduced` and `complete_operator_task_for(submission, 'post_approval_intro')`; the classifier's skip for candidacies at `introduced` or later; X4's trigger on `roles.status` withdrawing pending Submissions through `withdraw_submission_internal` and appending their card-update events (Shivam owns the archive command — tell him). Replay-safe on the send id; refused/failed/ambiguous sends leave both alone; a corrected approve behaves the same. Compatibility floors set for the overload.

### SLK-16 (PRO-292) — Intro composer mode

`features/triage/components/reply-composer.tsx` gains an `intro` mode: **Intro from the template** pill, **Edit freely** caption, prefilled text with the Role's scheduling link, other decisions off with **Send the intro below.**; the send action passes `intro = true`; `en.json` `Product.Triage.intro` incl. the template. Opens automatically on an approved thread with no intro sent from any entry point; without a scheduling link OS25; send → OS26 without reload; Triage's refusals (OS27); a later candidate reply reopens with the intro banner kept and the plain composer. Exit: HG-4, SLK-17.

### SLK-17 (PRO-294) — Phase 3 acceptance, staging gate record, documentation

Playwright journey through the intro with the fake send and the archive consequence; README/AGENTS describe the whole slice as live behind the gate with the staging gate record; ADR 0004 gains its "gate passed" note; the planning documents land in `docs/plans/slack/` as markdown with a README, reconciled with what was built (this folder is the seed); all gates green; HG-4 linked; the first real client connection recorded as a separate owner decision.

## 8. Validation contract you must follow

- Per package during development: `pnpm --filter @provena/<pkg> test|typecheck|lint`; ESLint and Prettier on touched files; `pnpm lint:architecture` (includes the outbox producer check, pg_catalog names, environment access, boundaries).
- Before handing off: `pnpm check` (run it alone — concurrent web suites time out).
- Database objects: rehearse on the private rig (`bash handoff/rehearse.sh up`, `replay <worktree>`, `test <worktree> '17*.test.sql'`, full `test`; baseline is 110/112 suites — `04` needs `auth.identities`, `42`'s last five need the Storage service). `pnpm check:foundation` / `pnpm test:integration` / Playwright cannot run against the shared stack; CI's `Database foundation` and `Verify` jobs are that evidence. Every PR waits for both.
- Commit as `tharsihan-provena` (repo-local git config; never `--author`), follow `.github/COMMIT_MESSAGE_TEMPLATE.md`, end commit messages with `Co-Authored-By: Claude Fable 5.1 <redacted historical address>` only if you are Claude — Codex should follow the owner's instruction for its own attribution. PR body per `.github/PULL_REQUEST_TEMPLATE.md`; stack PRs on their predecessor.

## 9. Rules from the owner — keep verbatim

From the Sending/Triage QA Codex session (relayed by the owner 2026-09-22):

- Use a separate Git worktree and branch.
- Use an isolated test database and different ports.
- Don't modify /private/tmp/provena-tri17, the operator database, local configuration, or running QA services.
- Coordinate any changes to shared workflow registration, outbox dispatch, or migrations with this Sending/Triage work before integrating.
- Keep hosted activation and real Slack messages disabled unless you separately authorize them.

Also: never paste, print or commit the Slack secrets (they live only in the gitignored `.claude/worktrees/slack-spike/.env.slack-spike.local`); never connect a real client workspace; never email anyone but the owner's own address (and only at the HG-4 staging step, which is his alone); `SLACK_CLIENT_APPROVAL_ENABLED` stays off in every hosted environment; human gates are checkpoints — keep building, run them yourself, leave the rig ready.

## 10. Reference ids

- Linear project P-PRO-13 (uuid 445702c5-2538-4be4-8e5f-cea0a3f541d5), lead/assignee Tharsihan (f532eb20-ad5e-403f-b10c-fc9da2f5118d). Milestones: Phase 0 44db952d…, Phase 1 57086c71…, Phase 2 c4503442…, Phase 3 8b4ecd7f…. Issues: SLK-01 PRO-272, SLK-02 PRO-273, SLK-03 PRO-274, SLK-04 PRO-275, SLK-05 PRO-276, SLK-06 PRO-277, HG-1 PRO-278, SLK-07 PRO-279, HG-2 PRO-282, SLK-08 PRO-283, SLK-09 PRO-284, SLK-10 PRO-285, SLK-11 PRO-286, SLK-12 PRO-287, SLK-13 PRO-288, HG-3 PRO-289, SLK-14 PRO-290, SLK-15 PRO-291, SLK-16 PRO-292, HG-4 PRO-293, SLK-17 PRO-294.
- PRs: #557 spike (open), #563 phase 0, #564 migration 1, #565 workers/route, #566 cards.
- Slack sandboxes: Provena Spike (team T0C3J5DQNAW, enterprise E0C3G9TRWDC, owner user U0C3C1U8R3M); Warp Spike (team T0C4CK0BW7J); hiring manager "Thar Test" owner-controlled Thar Test sandbox address (user U0C3GAZQ0AJ). Spike evidence: `docs/plans/slack/spike.md` on `feat/slack-connect-spike` (S1–S11 pass; slowest ack 427 ms; findings: bot gets no event when kicked; read methods refuse JSON; `external_limited:false` needed; edit/delete events lack the author).
- Claude Docs (owner-readable only; everything they say is in §1–§4): requirements https://claude.ai/code/artifact/69f010c2-d695-4425-8fc4-011b40702535, screens https://claude.ai/code/artifact/a9f7e49c-3d51-4094-8de5-50eeb5a6870b, mockups https://claude.ai/artifact/ST5qvVZycyfegoW7dvc5RG, architecture https://claude.ai/code/artifact/fe3892f3-29d7-465a-9977-02ce7ff0c0df, plan https://claude.ai/code/artifact/64cd15cf-47d7-4013-b4fe-be129d5df34c.

## 11. Files in `docs/plans/slack/handoff/`

- `phase0-contract-sheet.md` — the names every phase-0 lane coded against (some shapes drifted; the code wins: e.g. `chunkTranscript({candidate, date, lines})`, `readBoundedBody` `{ok, reason}`).
- `phase1-db-sheet.md` — the migration-1 contract with its later additions; the SQL file is the authority.
- `rehearse.sh` — the private migration rig (Docker, port 55832, `supabase/postgres:17.6.1.159`, Storage stub, pgTAP via `prove`).
- `mockups/` — `build.mjs` (self-contained generator: `node build.mjs` writes `out/project/`; `css.mjs`, `ui.mjs`, `data.mjs` are the Triage mockup helpers copied beside it), `canvas.json` (artboard layout), and the 39 rendered artboards `*.dc.html` — open them in a browser.

### September 28 deployment readiness follow-up — draft #619

Read-only release audit found a staging/production blocker: the three fixed Provena Slack member IDs were required by channel provisioning but absent from both hosted deployment workflows. Separate worktree `/private/tmp/provena-slack-core-member-deploy`, branch `fix/slack-core-member-deploy`, now holds reviewed commit `8fba39907` and [draft #619](https://github.com/provena-eng/provena-os/pull/619), stacked on #615 exact head `c9a02d5ab`. Both workflows gate `SLACK_CORE_MEMBER_USER_IDS` through preflight and workflow deployment, never web; `parseWorkflowsEnv` now refuses gate-on without three valid distinct IDs. The environment-scoped GitHub Actions variable must be set to the owner-verified three IDs before hosted activation. Focused deployment tests 46/46, config tests 418/418, complete pinned Node 24.19 `pnpm check` (2,961 web tests, 758 workflow tests, both builds), and independent review passed. Exact-head CI is pending. Merges, hosted Slack, real email, and running-QA services remain unchanged.

Local UI readback on the older owner-only real-workspace rig again showed two open persisted Tasks. The Pass task opened the exact synthetic Triage thread with Thar Test's saved reason and comment; the approved thread still showed its client-written reply and intro task. This is not final-stack live evidence; the rig remains on older #602 code.

The separate final-code Supabase project on loopback 56611/56612 now has all 258 migration-ledger entries, through `20260928020000`, and zero Auth users, Companies, Roles and Slack channels. Its scheduling function and schema-revision row already matched that migration, but the Supabase history row was absent; a normal `migration up` refused the duplicate row. After comparing the checked function definition and verifying zero product data, only that isolated project's history was repaired to `applied`. No shared or hosted database changed. A scratch final-stack QA worktree `/private/tmp/provena-slack-final-rig` at #619 head has uncommitted local/test-only port-admission edits; no web, workflow or callback runtime is attached, and it is not a release branch.

Draft #619's first exact-head Verify failed early at the repository dependency audit, before browser tests, on six newly reported transitive advisories (`fast-uri`, `undici` 7/8, `ip-address`). Its Database foundation job remains separate. An isolated follow-up branch `/private/tmp/provena-slack-audit-dependencies` (`fix/slack-audit-dependencies`) has patched lockfile overrides and local `pnpm audit` reports no known vulnerabilities; full check and independent review are in progress. Do not describe #619's Verify as a Slack browser result.

The audit fix is now reviewed, committed as `f0796b0e7`, pushed, and open as [draft #620](https://github.com/provena-eng/provena-os/pull/620) directly above #619. The lockfile changes only `fast-uri` 3.1.7, `ip-address` 10.5.1 and both `undici` lines (7.29.1, 8.10.2), plus their exact consumers. Local `pnpm audit` found no vulnerabilities; complete pinned Node 24.19 `pnpm check` passed with 2,961 web tests, 758 workflow tests and both builds. Independent review found no actionable issue. #620 exact-head CI is pending. No merge, hosted activation, real email or running-QA change.

#620 exact-head Verify passed `Audit dependencies` at 01:12:37 UTC, then advanced to isolated infrastructure and repository checks. This specifically clears #619's audit failure on the patched head; it is not yet a full Verify/browser pass. Both #619 and #620 Database foundation remain under way at this checkpoint.

Release-train ordering note: #619 cannot have green Verify on its present head while the new global audit advisories remain. Before it is integrated, carry #620's audited dependency patch into its ancestry or land that repository-wide fix independently on main, then rerun exact-head #619 CI. Do not interpret a green #620 as permission to merge its red predecessor or bypass the owner's merge pause.

#619 exact-head Database foundation passed (run `36505596917`), covering all 258 migrations and database contracts. Its draft PR body now distinguishes that pass from its Verify audit failure and points to #620. #620's own Database foundation and Verify continue.

#620 exact-head Database foundation also passed (run `36506501807`), including all 258 migrations and database acceptance. Its Verify passed `Audit dependencies` and remains in `Run repository checks` at this checkpoint; browsers have not run. Draft #620's body records these exact results. Both draft branches stay clean and unmerged.

#620 Verify has since passed `Run repository checks` and advanced to Chromium install; browser results are still pending. This establishes exact-head CI coverage of the patched dependency audit and complete repository check, beyond the green local run.

### September 29 current checkpoint — final-code live QA and weekly-count fix

Read `docs/plans/slack/handoff/PROGRESS.md` from its latest entries for the complete, newer record; earlier PR states above are historical. The owner's merge and retarget pause still applies. Draft #623 at exact head `153ebbee0` has green Database foundation and Verify, including Slack and Triage browser suites. On an isolated 56612 final-code rig with the real Provena workspace and `Provena (Staging)` bot, two owner-only Slack Connect channels proved card delivery, Approve, Pass with reason, a pre-intro Approve-to-Pass correction, task creation/completion/dismiss/restore, reply saving, and separate reply edit and deletion revisions after UI reload. No real client, intro email, hosted Slack activation, merge or retarget was involved. This is strong local coverage, but does not certify hosted staging or real email delivery.

The owner decided Roles home's weekly approval count means **current effective approvals**. Existing SQL counted the old Approve event after a pre-intro correction to Pass. Isolated branch `fix/slack-effective-weekly-approvals` at `/private/tmp/provena-slack-weekly-approvals` is stacked directly on #623 as [draft #630](https://github.com/provena-eng/provena-os/pull/630). Its append-only migration and temporal pgTAP make that corrected candidate count zero while retaining immutable decision history. Focused dashboard 41/41, foundation 91/91, Sending runtime 54/54, 259-migration private replay and complete Node24 check passed before the latest footer adjustment; the full check on that adjustment is in progress. The first two exact-head CI runs failed in isolated `supabase start`, before tests. A separate private Supabase CLI reproduction identified the cause: the new migration omitted `reset search_path; reset role;` before commit, so the CLI could not write its migration ledger. Adding that standard footer made real CLI `supabase start` and `db reset --local` both pass. The scratch full pgTAP run then suffered an OOM database-container restart and is not product-test evidence. The corrected footer remains local pending final full check, commit, push and fresh exact-head CI. Do not merge it under the owner's pause. Before any Slack train integration, reconcile current main's `20260928010000` migration collision and higher schema floor with the Slack stack; replay and rerun exact-head CI on the combined tree.

Update: the corrected footer passed complete pinned Node 24.19 `pnpm check` again (2,961 web tests, 759 workflow tests and both builds), was committed as `479c756bf` and pushed to draft #630. Its PR body records the actual CLI proof. Fresh exact-head Database foundation and Verify are pending; the earlier red runs are superseded. The merge/retarget pause remains in force.

Further update: #630 exact-head [Database foundation](https://github.com/provena-eng/provena-os/actions/runs/36637691738) passed, including startup/reset, contracts, concurrency, recovery and workflow smoke. [Verify](https://github.com/provena-eng/provena-os/actions/runs/36637691770) remains in repository checks; browser verdict pending. Draft and merge pause unchanged.

Latest read-only staging check: `deploy-staging.yml` run `36629740092` succeeded on current main `9c720da863` on September 29. This supersedes the earlier staging deployment failure mentioned in PROGRESS, but no paused Slack PR is in that deployment and hosted Slack activation remains off. #630 Verify passed repository checks and entered Playwright; exact-head browser verdict pending.

Final #630 result: both exact-head checks passed at `479c756bfbfc07619ccc9af5b68f1bd0bb1f23da` — [Database foundation `36637691738`](https://github.com/provena-eng/provena-os/actions/runs/36637691738) and [Verify `36637691770`](https://github.com/provena-eng/provena-os/actions/runs/36637691770), including browser tests. The draft PR body and PROGRESS now record the final evidence. #630 stays stacked on unchanged #623, unmerged. Current main still needs the migration collision and runtime-floor reconciliation before ordered restack/integration; owner merge/retarget pause remains in force.

September 29 resumption: the owner lifted the merge pause and chose **one consolidated integration PR** for the 23 reviewed stacked PRs. No old PR has been merged or closed yet. #573 was independently reconciled with current main, passed pinned local check and new exact-head Verify/Database CI at `dadf7cb20`, but will be superseded by the integrated PR. Local unpushed integration worktree `/private/tmp/provena-slack-current-integration` merges #630 with main and renumbers eight pending Slack migrations to `20261002020000`–`20261002090000`, after main's head. Private fresh replay and normal main-history `supabase db push` both applied 277 total migrations; focused SQL checks passed after removing an obsolete historical Sending-floor backfill. Full combined check and exact staging compatibility bridge are in progress. Ordinary hosted preflight deliberately blocks the new runtime floor; do not deploy until a separately pinned staging maintenance/backup route is reviewed and tested. See latest `handoff/PROGRESS.md` for precise state and keep hosted Slack off.

Update: consolidated [draft #631](https://github.com/provena-eng/provena-os/pull/631) is open at initial merge commit `31f13c7fe`; the complete pinned local check passed and its first GitHub checks are running, pending a new exact head after the staging maintenance bridge. The private main-to-Slack `db push` replay reached 277 migrations; final lightweight-rig pgTAP had only two known Auth/Storage fixture limitations, with focused Sending check 7/7. The owner authorized this consolidation and resumed merges; old stack PRs remain open until #631 lands. Do not merge the initial #631 head while the bridge is being built, and do not manually deploy or enable hosted Slack. Production maintenance must be separately pinned to its actual source state after staging proof.

September 30 merged state: [#631](https://github.com/provena-eng/provena-os/pull/631) merged into `main` as `c5e38f3126d615cbe6f96936f8233c1cc1254353` after final-head `12fa5b683` passed Database foundation, backup recovery, full browser smoke, Verify, static/build/unit checks, independent bridge review, and the complete pinned local check. The 23 PRs in the direct #573→#630 stack were closed as superseded; unrelated side PRs remain open. The staging bridge is checked in but **no staging deployment has run from the new main**. Its manual workflow must verify the actual hosted source deployment IDs, SHAs, schema head/floor, Auth closure, archived Inngest app, bootstrap routing, and worker drain before the exact eight-migration upgrade. `SLACK_CLIENT_APPROVAL_ENABLED` is absent from both staging and production GitHub variables and must stay off. Production needs a separate source-pinned transition after staging proof. HG-4's owner-only staging/email step is still open; do not mark SLK-17 fully complete until it is recorded.
