# Local Provena and real Instantly acceptance

| Field                    | Value                                                                         |
| ------------------------ | ----------------------------------------------------------------------------- |
| Status                   | `Active` — TRI-17 and Resume intent confirmed; next-window activation pending |
| Owner                    | Sending QA session                                                            |
| Tracking                 | User-reported campaign-create readback mismatch                               |
| Target                   | Running local web/workflow apps with real Instantly                           |
| Target branch            | Current local checkout; no publication or staging rollout claimed             |
| Verified repository base | `4822acb746942364fbbbad6023a8a246c1fbe8fe`                                    |
| Last verified            | 2026-09-22 UTC                                                                |
| Review cadence           | After each code correction and real provider observation                      |

## Outcome

The existing local Warp / Sr SDR campaign must progress through Provena's normal
UI and shipping workers, with real provider receipts. The user confirmed that all
three existing email-eligible recipients are controlled test recipients. Keep
addresses, copy, credentials and raw provider responses out of this document.

## Current evidence

The local web and workflow listeners use the same checkout and local PostgreSQL.
At first inspection the campaign's transition was running, its provider launch
state was creating, and the UI showed creating in progress with three queued
members. Real Instantly list
and detail GETs found its existing Draft campaign but omitted `is_evergreen`,
`link_tracking` and `insert_unsubscribe_header`. The adapter honestly maps these
to unknown; the launch comparison rejects them. The fresh-create correction
omitted evergreen from its permitted switch set, and historical reconciliation
had no separately authorized correction path.

The initial regression passes through the actual Instantly adapter and launch
comparator with that observed omitted-key shape. That test is synthetic and does
not establish correction or delivery at the provider.

The normal local `launch-campaign-v1` event replay subsequently confirmed the
original provider campaign and completed the original create transition. A
fresh real detail read returned HTTP 200, Draft status, and all five safety
switches with the expected explicit values. No replacement create occurred.
The ordinary UI Pause then completed through the worker and the UI reported
provider pause confirmed. The user selected day offsets 0/1/2 for the test;
those offsets were saved through the sequence editor as version 2.

The existing scoped approval rejected an existing provider mapping, even when
the campaign was confirmed inactive and never sent. An adoption extension now
preserves the original confirmed create receipt and requires fresh empty remote
membership/history. It also verifies and binds the current provider workspace
when no workspace binding exists. It creates neither a historical scoped create
admission nor general capability evidence. The first migration was applied transactionally to the local operator database
with its matching migration ledger. The first real approval attempt was refused
before creating any adoption ticket or grant: thirteen unresolved historical
lead-add/resume effects belong to other campaigns, whose provider mappings match
the old enrollment-concurrency fixture. A follow-up correction must distinguish
provably unrelated effects through durable campaign associations while retaining
unknown or target-campaign liabilities. No historical effect was cleared or
reclassified. The follow-up migration then passed and the real adoption command
confirmed empty provider inventories and approved the exact three-member grant.
The scoped worker selector was set privately, and the normal UI review/Resume
committed version 2 at generation 3.

The user subsequently authorized a temporary policy change to permit immediate
local delivery. A third additive migration and same-grant calendar amendment
changed only the sending timezone to Asia/Tokyo, retaining weekdays, 08:00–16:00,
all caps, recipients, copy, generation and lifetime liability nine. The original
Chicago ledger, grant and stop obligations were preserved. Three earlier
calendar-close obligations were added. The effective test ends at
2026-09-24 07:00 UTC; the local stop-recovery worker then restores America/Chicago
by exact policy comparison and records a restoration receipt. Keep the scoped
selector and worker running until cleanup completes; the private restoration
request can also invoke the same protected command. Restoration alone is not
proof of provider shutdown. At that checkpoint recipient upload, delivery and
TRI-17 remained unverified.

The ordinary Resume event then exposed a scoped-discovery defect: interactive
commands use the canonical outbox aggregate association, while the selector
incorrectly required the launch-only event pointer. Migration `20260921040000`
preserves launch pointer validation and discovers exact interactive envelopes,
rejecting duplicates, stale generations and mismatched identities. The matching
worker decoder accepts all seven supported command kinds. The additive migration
was applied locally after 323 isolated SQL assertions and 53 focused worker/database
tests passed; workflow typecheck passed too. No transition or provider receipt was
manually rewritten.

A second scheduling defect prevented the lead-release worker from waking outside
Chicago business hours despite a different stored policy timezone. Its existing
30-minute cadence now runs throughout the week; database policy and scoped grant
checks still decide whether anything can be released. Five focused tests and
workflow typecheck passed. Subsequent automatic reconciliation progressed the
existing Resume and day authorization as described below.

The next real reconciliation created the normal ramp allowance of 10 against a
scoped daily ceiling of 3, and current authority correctly closed. Migration
`20260921050000` caps new ledger plans to the exact grant ceiling. Its protected
operator repair narrowed this entirely unused local ledger from 10 to 3,
preserved its ID, counters and ramp, retained the old day transition as
superseded history, and appended an audit plus a fresh day transition. The repair
refuses existing effects, admissions, controls, serializations, release activity
or nonzero counters. Current scoped authority is available again. This migration
also supplies the database clock to scoped renewal and makes renewal wait for an
unfinished interactive Resume. The application still derives the ordinary ramp
and only lowers it using the exact parsed scoped authority. Eight isolated SQL
suites passed 338 assertions, and 129 application tests cover the allowance,
ordinary unchanged behavior, historical reconciliation and expired windows.
The pinned SDK rejected the requested `Asia/Tokyo` before HTTP because its
schedule enum uses representative zones. This was a local
`provider_request_invalid` / `no_response` result, not an API rejection. The adapter now chooses a supported zone only when both
window boundaries resolve to exactly the same instants on that authorized date.
For this date, `Asia/Dili` preserves Tokyo's 08:00–16:00 window; the real provider
accepted that value and its dashboard displays Tokyo. A schedule-name
marker retains the policy timezone; readback revalidates physical equivalence
before the ordinary exact-day comparison. Different dates are resolved afresh;
seasonal mismatches, malformed markers, ambiguous translated wall times and
unsupported offsets fail closed. No policy timezone or window was widened to
satisfy the provider enum.

By approximately 2026-09-22 02:19 UTC, the normal worker had confirmed the original
campaign's sequence update, day configuration (control q4), and activation
(control q5) from provider readback. The configured daily limit is 3, with the
current authorized window from 2026-09-21 23:00 UTC to 2026-09-22 07:00 UTC.
Recovery retained the original campaign and existing controls; it created no
replacement campaign or blanket permission. The focused real-SDK adapter suite
passed 153 tests, alongside integration typecheck and lint. These confirmations
did not prove recipient upload or delivery; both remained unverified at that
checkpoint.

At 2026-09-22 02:30 UTC, the normal release cycle visited one campaign and
produced zero batches. Instantly had automatically marked the empty campaign
Completed (raw status 3). The existing database mapping treated Completed as
stopped, so release stayed closed despite the approved allowance of 3. The
[September 6 provider spike](outreach/instantly-spike-findings.md) had already observed that a completed campaign can
accept later leads without another activation. The additive normalization correction `20260921060000` is implemented and
validated: only a previously live, desired-active campaign
with the current observed generation, a current confirmed sending window and no
configuration drift may retain its normalized active state. Other Completed
observations remain stopped, and a desired-paused Completed campaign still
requires independent stop handling. Ten isolated SQL suites passed 410
assertions. Targeted metadata validation passed 45 inventory/provision/schema
verifier tests and 15 compatibility tests, and the checked-head verifier
confirmed revision 21060000. Lint and formatting passed. This is source and
isolated validation evidence. At that checkpoint there were zero uploaded leads
and no delivery evidence; the earlier activation receipt remained valid history,
not proof of current delivery readiness.

Migration `20260921060000` was applied locally at approximately 04:42 UTC, with
readiness returning HTTP 200. The ordinary 04:45 reconciliation then recorded
normalized active state. At 04:50, the normal release use case prepared one batch
with three enrollments: the ledger showed three released and zero sent, while
the provider still had zero leads. An untouched redundant day-activation request
(q6), left by the earlier behavior, blocked provider upload. Preparing a batch
reserves capacity; it is not evidence that the provider accepted a recipient.
The follow-up correction `20260921070000` has passed isolated validation. It
retires only that class of provably undispatched redundant activation through
ordinary day completion, preserving the original request as abandoned and
recording its confirmed predecessor in an audit. Eleven SQL suites passed
423 assertions, including 13 focused retirement assertions. The updated head and
224-entry inventory passed 45 script tests, 15 compatibility tests, checked-head
verification, lint and formatting. Claimed, dispatched or ambiguous work must
remain untouched. Recipient upload and delivery were still unverified at that
checkpoint.

After SQL7 was applied locally, ordinary scoped renewal did reach the cleanup
branch. It correctly refused q6 because the request retained fifteen historical
settlement receipts. Each recorded `not_dispatched` resolution and reason,
`evidence_only` projection and no external ID; these were proven no-dispatch
attempts rather than uncertain provider outcomes. The narrow follow-up
`20260921080000` permits that universally exact history while preserving every
receipt and all other retirement guards. Any uncertain, positive or rejected
receipt still blocks retirement. The composed scoped-renewal regression is
covered; the SQL owner reports 166 bounded assertions passing, including eight
focused composed-path assertions. Head 21080000 and inventory 225 also passed
45 isolated metadata tests, 15 compatibility tests, checked-head verification,
lint and formatting. At that checkpoint the observed state was three reserved
enrollments, zero provider leads and zero sent.

At 05:05 UTC, after the checksum-verified SQL8 application, ordinary renewal
`01M33R1XMTCWH5DXGSHTNHBSAK` abandoned q6. Ordinary release
`01M33R2ZWGBP22EDGRYJ77WF47` recovered the existing batch, reported one addition
and no errors, and created no new batch. The batch settled at 05:05:49 with all
three approved enrollments Active and each carrying a matched provider lead ID.
The ledger remained released 3 / sent 0. Independent real-adapter reads at
05:06 confirmed campaign Active (raw 1), a page containing three leads, and an
exhausted empty subsequence inventory. The lead page reported more results, so
that read proves at least three leads; the settled batch separately proves the
exact three approved recipients were matched. Upload was confirmed at this checkpoint; delivery, replies and TRI-17 were
still unverified.

Automatic reconciliation at 05:15 UTC recorded the first real sequence send.
The provider reported step `0_0_0` executed at 05:13:24.892 for lead
`01a0c781-81ad-73a8-889a-0873e15ec9ae`; normal history ingestion persisted outbound
Message `99aa5e10-7bfe-4ff1-b80e-f38d22b504f3` with provider sent time 05:13:22 in
Conversation `29ccb858-a69f-41b5-9e56-32da3c7a365e`. Attribution and the first-send
marker were automatic, and the ledger advanced to released 3 / sent 1. A read-only
check also confirmed all fifteen no-dispatch receipts remained preserved. This
proves provider sending and persisted attribution, not recipient-inbox delivery:
the first recipient's inbox had not been observed at that checkpoint.

The second real email has provider sent time 05:28:17 UTC. At 05:29, its
controlled recipient confirmed arrival in Gmail Inbox rather than Spam.
Conversation `4d12833a-5aa6-46c3-92e7-8b3608f19db3` contains outbound Message
`042d7ba8-3beb-467e-a042-ea1c8bf871f0`, and the ledger records released 3 / sent 2.
The recipient sent an Interested reply through Gmail at 05:30. Normal Triage
ingestion, Interested classification and sequence stop were subsequently confirmed.
Classification `6b455c73-3533-4639-b799-3a371a6f6f00` succeeded at 05:37:03 UTC;
stop `adbfe835-faaf-40b3-a2ec-13a60b927754` completed at generation 1, with one
step sent and two cancelled. The other controlled cases are Not
Interested and Other/out-of-office. The user will supply those replies tomorrow
from the two remaining controlled recipients; they remain pending and no agent
will send them on the recipients' behalf. The out-of-office response remains
planned after an actual day-1 follow-up so that delivery can be observed first.

Delivered copy exposed a manual signature already present in the AI-generated
version 1 and preserved in version 2. SQL9 and the exact reviewed sender-safe
campaign-copy prompt v2 were subsequently applied and activated locally. One
approved synthetic canary made one real OpenAI request and passed the shipping
sanitizer and grounding validator. Its three steps contained 3, 3 and 2 paragraph
blocks, no explicit breaks, no signatures and no fixed sender names. The canary
changed no stored product copy. A read-only provider comparison also confirmed
that the mailbox account's sender identity differs from the frozen approved
identity. The guarded alignment subsequently completed with one provider PATCH
at 06:17:16 UTC, fulfilling the user's explicit name approval. A fresh provider
GET confirmed Sarah Bennett. The campaign was paused through the normal UI at
generation 4, with provider confirmation at approximately 06:15 UTC. The later
TRI-17 delivery verified the corrected From identity and closing together.

The exact reviewed local reply-draft prompt was activated through the existing
prompt transaction after verifying the operator container, PostgreSQL cluster,
worktree, schema and prompt hashes. A read-only reload confirmed only that prompt
active and no retirements. This does not activate a hosted prompt. Polling is
active and does not require a public webhook.

The normal Triage outbound reply obtained send receipt
`cca20ac8-dadd-4815-994f-d9d5c730d63e` at 05:48:44.268 UTC, provider message
`01a0c7a8-cba3-7354-a3fb-09aa6c80930f`, and Member Message
`b306402c-3963-4551-b2da-06c559850643`. The user's Gmail screenshot confirmed arrival. That arrival exposed
flattened paragraph and signature lines. The transport now supplies escaped HTML
with explicit breaks alongside unchanged plain text through the same single
no-retry POST. History matching retains compatibility with historical flattened
replies and formatted replies, including valid literal angle brackets; a focused
ambiguous-history regression settles the existing send without another POST.
Those fixes passed focused tests and the later real TRI-17 delivery confirmed
paragraph breaks and one composed closing, as recorded below.

The same reply was incorrectly captured again as sequence history, producing a
duplicate Message `3e7ee9f8-b33f-4321-aed2-b8d4dc7abb9a` and sequence debit.
SQL11's stable-provider-ID exclusion has been applied locally after review.
SQL12's protected correction definition was then applied locally; its later
audited correction is recorded below. During TRI-17 preparation, an operator gate value of `0` was
refused where a blank disabled value was required; the private helper was
corrected. The workflows endpoint returned 503 while closed, and that preparation
created no queued test send or provider effect. This was an operator configuration
issue, not a product send failure.

Browser inspection confirmed 16px paragraph separation in Triage and sequence
presentation, trimmed outer margins and the closing's explicit line break. The
Triage category strip retains horizontal overflow without the unwanted vertical
scrollbar. Refresh preserves the selected thread and becomes available again
when its read completes. The inbound normalizer now preserves blank lines, but
the already-stored Interested reply lost them under the old normalizer and has
not been rewritten or restored. A new real inbound reply at 06:08:37 UTC,
Message `a7e38c97-84bd-47ac-ba01-0981f314b6b0` / provider message
`01a0c7bb-3f49-7482-b760-be0519df7904`, passed ordinary polling and Interested
classification. The thread updated without reload. Browser inspection confirmed
three blank lines, seven newline characters and eight rendered lines with
`white-space: pre-wrap`. Incoming paragraph preservation is therefore verified
through the real path. No recipient addresses or message copy are recorded here.

The real TRI-17 send `c6a2edc5-04fa-46fb-a677-a4e5a803eef6` was requested
through the UI at 06:26:52 UTC. Its exact-send drill was armed with expiry
06:52:27.805 UTC. Ordinary recovery run `01M33X34H0Q6N93YCKM4Y1DXZS`
claimed it at 06:33:18.993 with claim count 1. Logs recorded `post_started`
at 06:33:19.007 and one `accepted_response_withheld` at 06:33:20.527; the
normal deadline settled the attempt ambiguous with `provider_timeout` at
06:33:29.031. Automatic history reconciliation then changed the same send to
`sent` at 06:40:09.016, with provider ID
`01a0c7d1-a054-7ffe-8339-b2f063111a51`.

The before/after snapshot was exactly equal for the protected state: campaign
paused at generation 4 / version 2, recipient replied, one step sent and two
cancelled, no holds, and ledger count 3 unchanged. Gmail showed five messages in
the existing conversation, including the drill's delivery at 02:33 local time
from Sarah Bennett. Browser inspection confirmed double-break paragraph spacing
and exactly one sender-name/title/company closing. Gmail initially trimmed
repeated linked/closing content; expanding it revealed that content. This was
Gmail's collapsed display, not omitted delivery content.

The ordinary send, forced ambiguous outcome, automatic settlement and formatted
Inbox delivery are confirmed. Independent verification found one POST, one
withheld accepted response, one claim, one sent receipt and exactly one canonical
Member Message `81a841c0-9de7-4c87-aee7-f22bc03a205d`. The operator task completed
at 06:40:09 UTC, no sequence-delivery duplicate was created, and the captured
protected state remained unchanged. Identifiers-only local evidence is retained
in `/private/tmp/provena-local-tri17-independent-receipt.json`.

The drill selector and expiry were cleared, ordinary reply sending was restored,
and readiness returned HTTP 200 with no active drill. An initial automatic
approval-review block on cleanup was resolved after read-only proof that no
queued records would be released; no further approval was required. At 06:43:25
UTC the exact SQL12 correction succeeded, recording its receipt and reducing the
historical erroneous ledger count from 3 to 2. Original evidence and every other
ledger operand were preserved. Triage now displays five messages, matching
Gmail, with the newest reply correctly formatted. The first Resume attempt met a
stale-page conflict and wrote nothing; after an ordinary reload, a fresh Resume
was requested at approximately 06:45 UTC. At that point the blocker was confirmed:
the immutable scoped grant pinned generation 3, while the campaign Pause
advanced to generation 4 and Resume requested generation 5. The scoped authority
fence therefore refused positive execution; it was not an ordinary pending
worker. That historical blocker led to the additive SQL13 correction and the
confirmed local Resume intent below.

Migration `20260921130000`, SHA-256
`1ddc03678cf86b536c2b89596045bf7a557c07ed2673e36233dea596cc1aff97`, was applied
atomically to the existing local operator database with its matching migration
ledger. Readiness returned HTTP 200 at head 13, with no drill selector and
ordinary reply sending enabled. A fresh normal UI Resume succeeded at
07:10:17.167 UTC and appended exactly one successor receipt for original
generation 3 → human Pause 4 → Resume 5. Its transition is
`fb800742-9fcb-488d-9a3b-d831328cdd32`. Before/after proof in the private
`provena-local-resume-13-before.json` and `provena-local-resume-13-after.json`
files confirmed equal grant/member hashes, ledger and enrollment state.

The campaign is launched on version 2, desired active at generation 5, while
observed provider state remains paused at generation 4. No generation-5 provider
controls have been created because the window closed at 07:00 UTC. The UI shows
Not Sending, Waiting for confirmation and Updating copy / Waiting to start;
those states are truthful but do not explicitly name the closed window. The next
approved opening is 23:00 UTC on September 22, or 7 p.m. Toronto time. Resume
intent is confirmed; provider reactivation is not. The remaining first-send
recipient, other reply categories, real follow-ups, final shutdown and September
24 policy restoration are still open.

The original Resume Inngest run `01M33Z88G9PA34K5WFY9ND29QM` failed at
07:18 UTC under the older worker code. The tested worker correction keeps an
unavailable checkpoint retryable and permits an IDs-only read of the exact
selected campaign outside its window; positive execution gates remain closed.
The exact failed run was subsequently rerun through the supported local Inngest
control. New run `01M340M9TCS6Y118VXWJBFSH8A` completed at 07:35:04 UTC with
`command: resume`, `controlsVisited: 0`, `failureCode: null` and `outcome: blocked`.
At 07:35:59 UTC, the canonical Resume remained pending with no failure code,
desired generation 5 and observed paused generation 4; no generation-5 positive
provider controls existed. Normal recovery also retained a pending generation-5
`authorize_day` intent. The replay now completes honestly outside the window;
it does not prove provider reactivation.

Manual Refresh and the twenty-second automatic refresh preserved a multiline
unsent composer draft; it was discarded without sending. Historical automatic
drafting attempts 2 and 3 failed with zero AI tokens because an empty-body
historical duplicate entered the AI source history. SQL14 was applied locally at
07:48:19 UTC; its evidence preserves all seven messages and twenty historical
source rows with identical byte hashes. Both apps returned readiness HTTP 200
at floor 14. The initial 07:49 UI retry was rejected by automatic approval review
because it would send real candidate-thread content to OpenAI; no request was
created. The user subsequently explicitly approved that real-thread request.

Normal UI Try again then created job `a10a6c58-e7e4-44a3-b38c-55797d334c25`,
attempt 4, at 07:57:50.687 UTC and completed at 07:57:54.635. Its single execution
used 1,306 input and 42 output tokens, with five message sources and no unusable
source, and produced draft `ab840431-f88f-4831-a133-396d2d55d52e`. The Assistant
draft appeared in the UI without a duplicate closing and was left unsent. The
two previous failures and their original source lineage remain intact. The
thread remains open and Interested, the enrollment remains replied, and the
reply-send count remains two. The content-free private evidence is
`provena-local-draft-recovery-14-evidence.json`. This closes the normal local
drafting-recovery check without sending another email.

SQL15 is being implemented for a separate classification failure: terminal
outbox publication could otherwise leave a reply hidden as pending forever.
Its verification is synthetic; no such failure has been induced on the real
thread, and no SQL15 completion is claimed here.

SQL13 passed 267 isolated SQL assertions, including 38 in suite 163, two genuine
two-session concurrency schedules, two independent Prisma pulls, database
typecheck, 53 metadata tests, and strict schema/migration/catalog verification.
This is focused SQL13 evidence; it does not close the full foundation or
Playwright gap below.

At 07:00:09.433 UTC, the normal worker confirmed today's `calendar_close`
obligation `a8edcd07-aaa9-4273-9fb7-0ed077a1be48`, due at 07:00:00. The campaign
was already human-paused at generation 4, so this proves its durable negative
cleanup receipt, not active-to-paused shutdown timing at the deadline. The final
policy restoration on September 24 remains pending. A 07:00 TRI-17 reread still
showed one claim, `sent` and a completed effect; no new real sends were made.

Validation including the timezone adapter correction: full `pnpm check` passed
in an isolated checkout, including deterministic Prisma generation, format, lint,
architecture checks, typecheck, 1,441 script tests, 10,712 package tests across
501 files, and both production test builds. The captured 62 task files matched
the running checkout at completion; the local evidence log is
`local-instantly-timezone-full-check.log` in the isolated QA checkout. The operator's pre-existing local Google configuration
was preserved and excluded from that isolated checkout. Through SQL7, affected database suites passed 423 assertions on a separate
synthetic database; SQL8's narrower composed-path validation is recorded above;
none of those tests reset or seeded the operator database.

Final assembled source validation: the isolated `pnpm check` completed with
exit code 0, including 12,191 tests (1,443 script and 10,748 package tests) and
both provider-free production test builds. A subsequent four-file worker delta
passed separately: 617 workflow tests across 53 files, workflow typecheck and
lint, exact-file formatting, and the provider-free workflow build, all with exit
code 0. The combined manifests cover 146 intended task paths: the 143-path
baseline plus three newly changed tracked paths. These evidence-only document
updates were formatted separately after that source comparison.

Evidence lives in the isolated QA checkout's `test-results/` directory:
`final-current-assembly-pnpm-check.log`, `final-worker-delta-check.log`,
`final-current-assembly-manifest.json` and `final-worker-delta-manifest.json`.
The delta manifest SHA-256 is
`16b987f6c6da9856bd71617736e9ebd2bbf4a961f165e12034dee71b00ac57c1`.
Operator configuration and private SQL remained excluded; these checks did not
reset or access the operator database. This records local validation, not
publication or green remote CI.

The repository's full foundation and Playwright lanes remain a separate
validation gap for the current changes. An isolated foundation run is underway
against the captured 146-path snapshot; no passing result is claimed yet. These checks require a disposable
Supabase/Auth/Storage and workflow environment; the checked harness uses fixed
local database and workflow ports, so another checkout on the operator's host
alone is insufficient isolation. Run the checked CI/Database workflows against
the final source, or their documented commands in a dedicated disposable Linux
VM with its own Docker daemon. Preserve the running operator environment. The
real browser and TRI-17 evidence above does not stand in for those full suites.

## Scope and constraints

- Work locally; staging deployment is outside this task.
- Preserve the current database, unrelated campaigns, existing app processes and
  pre-existing checkout changes. Do not run reset-based tests on this database.
- Keep all current identity, copy, suppression, review and authority checks.
- Missing provider settings remain unknown until a fresh read verifies them.
- Recover the original create and campaign; never clear its ambiguous effect or
  issue a replacement create to make the launch pass.
- Real sends are limited to the three confirmed local test recipients and the
  reviewed sequence/calendar. No paid domain or mailbox order is required.

## Delivery and acceptance

- [x] Reproduce the omitted-field failure against the real provider and local UI.
- [x] Correct fresh launch and authorize narrowly scoped recovery of the existing
      inactive campaign; exercise current readiness, stale/revoked authority, lost
      response and no-duplicate failure paths.
- [x] Observe the normal local worker confirm the existing provider campaign.
- [x] Establish the exact local sending grant/calendar and submit normal
      Pause/review/Resume controls without bypassing release authority.
- [x] Observe automatic provider update, exact day configuration and activation
      after that UI Resume through confirmed provider readback.
- [x] Observe recipient upload through the normal release path.
- [x] Observe an actual controlled-recipient Inbox arrival and persisted send progress.
- [x] Verify the approved sender identity, a single composed closing, formatting
      and existing-thread delivery on the new Triage reply. Historical sequence
      copy still retains its original manually drafted signature.
- [ ] Observe the scheduled follow-ups over their real allowed days; synthetic
      clock traversal is separate evidence.
- [x] Observe Interested reply ingestion, classification and sequence stop, then
      a normal Provena reply receipt and controlled-recipient Inbox arrival.
- [x] Verify corrected incoming and outgoing paragraph formatting through real
      delivery and the browser.
- [x] Correct the historical duplicate sequence debit through its audited
      command while preserving original evidence; confirm five displayed messages.
- [x] Resolve the scoped generation fence and confirm ordinary UI Resume intent
      with exactly one successor and unchanged scope, counters and enrollments.
- [ ] Confirm provider reactivation in the next approved window; complete the
      remaining first send, reply-category, suppression, follow-up, bounded-allowance,
      final-shutdown and policy-restoration checks.
- [x] Observe the real TRI-17 forced ambiguity, automatic settlement and Inbox
      delivery with the captured protected state unchanged.
- [x] Independently verify one POST, one canonical Message and task closure;
      disarm the drill and confirm ordinary readiness.
- [x] Complete the isolated `pnpm check` stages and focused SQL/metadata checks
      with outcomes and limitations recorded.
- [x] Verify normal automatic reply drafting after the source-history correction;
      preserve prior failures and leave the new draft unsent.
- [ ] Complete current-source foundation and full Playwright validation in a
      separate disposable environment.

## Failure and recovery

A correction refusal retains the original ambiguous creation liability.
Historical readback remains available when current positive readiness is closed;
any corrective PATCH requires a fresh exact-fence readiness and applicable
authority check. An unresolved provider state must not be reported as live.
Record any subsequent blocking defect explicitly and repair it before claiming
the affected acceptance item. Passing automated tests alone closes no real-flow
item above.

## Sources

- [Integration contracts](../INNGEST_AND_INTEGRATION_CONTRACTS.md)
- [Scoped Sending policy](scoped-sending-acceptance.md)
- [TRI-17 evidence requirements](triage/tri-17-runbook.md)
- [Instantly campaign schema](https://developer.instantly.ai/api-reference/schemas/campaign)
