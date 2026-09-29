# Slack integration — handoff for the next implementer (Codex)

## Current continuation — September 28

All merges remain paused for Shivam's staging work; hosted Slack remains off. The regular-Provena owner-only Connect QA channel `C0C50560U68` is connected and contains the exact owner-approved Thar/Hayk/Shivam internal accounts. The bot posted one synthetic card with a permalink, two submissions are held for their own unconnected Companies, real signed callbacks settled, no duplicate post ID or active lease remains, and targeted bot-profile inspection showed the Provena logo. Draft #607 carries automatic three-person provisioning; gated workflows will need the owner-provided `SLACK_CORE_MEMBER_USER_IDS` before release. Draft #608 fixes the native Company link, #609 fixes held withdrawal, and independent #610 has all exact-head CI green for the Sourcing browser timing budget. Earlier exact-head CI for #607–#609 has green Database foundation; their Verify failures are the inherited phase-2 timestamp fixture on #607/#609 and a Sourcing timing failure on #608, with fixes held on the paused stack. Recheck exact-head CI after ordered restacking.

Fresh Chrome UI navigation on the isolated HG-3/HG-4 rig confirmed synthetic pass/correction, Slack edit/delete, fake intro/post-intro, and archived-card withdrawal. It exposed an archived Role Triage thread that still offered decisions while protected commands refused them; the selected synthetic pane is captured in [the before screenshot](handoff/archived-triage-before.jpg). Separate worktree `/private/tmp/provena-slack-archive-submit-guard` branches from #609 at `b9d4abd6a`; its reviewed migration `20260928010000_hide_triage_actions_for_inactive_owner.sql` aligns the protected read with the exact Role/Company owner guard, and web disables all affected Triage actions while retaining recorded facts. The migration raises the recorded runtime floor to `20260928010000`: coordinate web and worker deployment before integrating it. A disposable port-55842 rig replayed all 257 migrations; affected pgTAP suites passed 269 assertions, focused web tests 169/169 and database tests 137/137. Full pinned Node 24 check passed (2,956 web/757 workflows tests, both builds). Reviewed draft [#612](https://github.com/provena-eng/provena-os/pull/612), stacked on #609, is at `b37dc10d0`; its phase-3 Playwright journey checks archived decisions and reload persistence after a synthetic follow-up. Playwright discovery passed; exact-head CI browser execution is pending. The running QA databases were not changed, and the owner walkthrough plus owner-only HG-4 staging intro remain open.

Written 2026-09-23 by the Claude Code session that planned and built phases 0–1.
Owner: Tharsihan (`tharsihan-provena`). This file is the single entry point: it
carries everything the planning documents said (they live in Claude Docs, which
you cannot open), the exact state of the code, every open PR, what to do next,
and the rules you must work under. Read it top to bottom once before touching
anything.

### Live checkpoint — 2026-09-24 04:45 UTC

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
invitation was sent only to `thardapower@gmail.com` on Sep 24.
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
Thar Test `thardapower@gmail.com` after #568 merges. This approval has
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
| OS3  | Invitation pending  | **#provena-warp** with **Waiting for Warp** pill (warning). **Invitation sent to jane@warp.com on 22 Sep. Cards are held until someone from Warp joins.** Note: **If Warp's Slack admin has to approve connections, ask them to accept Provena.**                                         | **Resend invitation** (secondary), once an hour.                        |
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
3. **HG-1 checkpoint** (PRO-278). Build a private rig on ports that do not collide with the shared stack (the shared local Supabase is 54321/54322; web 3000 is likely taken by the QA session): a throwaway Postgres (see `handoff/rehearse.sh` for the container recipe; you need the app's `pnpm local:setup`-equivalent logins — read `scripts/local/setup.ts` and `scripts/local/environment.ts` to point `DATABASE_URL`/`WORKER_DATABASE_URL`/`DIRECT_URL` at your rig), the web app on e.g. 3100, workflows + Inngest dev, `ngrok http 3100`, the Slack spike app's Event Subscriptions and Interactivity request URLs re-pointed at `<ngrok>/api/slack/events`, `SLACK_CLIENT_APPROVAL_ENABLED=1` and the two secrets from the gitignored `.claude/worktrees/slack-spike/.env.slack-spike.local` (never commit or print them). Walk the checklist in PRO-278 in a browser against the sandboxes (Provena Spike team `T0C3J5DQNAW`, Warp Spike team `T0C4CK0BW7J`; hiring manager "Thar Test" `thardapower@gmail.com` is in Warp Spike; `tharsihan019@gmail.com` is the owner's _candidate_ address — keep them separate). Use a fresh channel name (`provena-warp-hg1`). Record what you saw per step (screenshots) in the PRO-278 ticket and in this folder's progress log (`handoff/PROGRESS.md`, create it). Leave the rig at step 1.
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
- Commit as `tharsihan-provena` (repo-local git config; never `--author`), follow `.github/COMMIT_MESSAGE_TEMPLATE.md`, end commit messages with `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>` only if you are Claude — Codex should follow the owner's instruction for its own attribution. PR body per `.github/PULL_REQUEST_TEMPLATE.md`; stack PRs on their predecessor.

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
- Slack sandboxes: Provena Spike (team T0C3J5DQNAW, enterprise E0C3G9TRWDC, owner user U0C3C1U8R3M); Warp Spike (team T0C4CK0BW7J); hiring manager "Thar Test" thardapower@gmail.com (user U0C3GAZQ0AJ). Spike evidence: `docs/plans/slack/spike.md` on `feat/slack-connect-spike` (S1–S11 pass; slowest ack 427 ms; findings: bot gets no event when kicked; read methods refuse JSON; `external_limited:false` needed; edit/delete events lack the author).
- Claude Docs (owner-readable only; everything they say is in §1–§4): requirements https://claude.ai/code/artifact/69f010c2-d695-4425-8fc4-011b40702535, screens https://claude.ai/code/artifact/a9f7e49c-3d51-4094-8de5-50eeb5a6870b, mockups https://claude.ai/artifact/ST5qvVZycyfegoW7dvc5RG, architecture https://claude.ai/code/artifact/fe3892f3-29d7-465a-9977-02ce7ff0c0df, plan https://claude.ai/code/artifact/64cd15cf-47d7-4013-b4fe-be129d5df34c.

## 11. Files in `docs/plans/slack/handoff/`

- `phase0-contract-sheet.md` — the names every phase-0 lane coded against (some shapes drifted; the code wins: e.g. `chunkTranscript({candidate, date, lines})`, `readBoundedBody` `{ok, reason}`).
- `phase1-db-sheet.md` — the migration-1 contract with its later additions; the SQL file is the authority.
- `rehearse.sh` — the private migration rig (Docker, port 55832, `supabase/postgres:17.6.1.159`, Storage stub, pgTAP via `prove`).
- `mockups/` — `build.mjs` (self-contained generator: `node build.mjs` writes `out/project/`; `css.mjs`, `ui.mjs`, `data.mjs` are the Triage mockup helpers copied beside it), `canvas.json` (artboard layout), and the 39 rendered artboards `*.dc.html` — open them in a browser.
