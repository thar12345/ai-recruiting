# Outreach human QA handoff

**Status: local QA guide. This document does not authorize hosted changes,
provider calls, paid orders, or real sends.**

This handoff covers the checked local behavior for Publish, Contact Enrichment,
Campaign/Sequences, and Sending/Replies. It complements
[qa-runbook.md](./qa-runbook.md), which remains the acceptance and evidence
contract. The code SHA, test environment, and observed result are always the
evidence; a planned screen or database table is not proof that a workflow is
live.

## Current boundary

Use these limits when interpreting results:

- `/roles/[roleId]/outreach` is the main live QA surface. Its sending setup,
  sequence, client-review, Publish/Members, batch, export, and launch-gate reads
  use persisted PostgreSQL state.
- Publish is a public, protected action on the Outreach Members card. It creates
  durable publication and enrichment intent; it does not contact a provider in
  the database transaction.
- Contact Enrichment is exercised end to end with injected fakes in the checked
  browser/runtime harness. Ordinary local development without an authorized,
  proven Crust configuration must show an unavailable or halted state, not a
  fabricated email.
- HeyReach export creates and downloads an immutable CSV artifact. It does not
  upload to or call HeyReach.
- Sequence editing, preview, history, restore, exact-version client review, and
  launch gates are live. AI drafting fails closed without `OPENAI_API_KEY`.
- Campaign creation at Instantly and lead release are independently default-off.
  Provena has no worker that directly sends email. The public launch/pause/resume
  controls admit durable intent only when web parses the exact shared
  `SENDING_RELEASE_ENABLED=1` decision. The worker still requires that gate and
  every narrower provider/capability gate; none is enabled by checked code.
- Webhook, send-observation, bounce, stop/recovery, and reply-handoff behavior is
  primarily backend/runtime behavior. Do not use `/triage` or
  `/roles/[roleId]/candidates` as proof of persisted reply processing: those
  screens contain fixture-backed product states, and Triage classification is a
  separate project.
- The seeded addresses and domains end in `.invalid`. They are synthetic and
  must never be replaced with real candidates, recipients, or operator data in
  screenshots or bug reports.

## Prerequisites

1. Use a dedicated checkout and be the sole owner of its local Supabase,
   Docker, app, Inngest, and browser-test lane. Do not reset a stack another
   developer or agent is using.
2. Install Node.js `24.19.0`, pnpm `11.24.0`, Docker Desktop/Engine `28.3.3+`,
   and allocate at least 8 GiB to Docker.
3. Keep provider keys and sending gates absent for this QA pass. In particular,
   do not add `CRUSTDATA_API_KEY`, `INSTANTLY_API_KEY`,
   `SND06_INACTIVE_CAMPAIGN_ENABLED=1`, or `SENDING_RELEASE_ENABLED=1`.
4. Decide which authentication lane you will use:
   - The automated browser lane is recommended and creates a temporary
     synthetic Google-shaped identity. It requires no Google credentials and
     cleans up its exact fixture.
   - Manual browsing requires a local Google development OAuth client plus
     exactly three privately configured operator emails. Never use production
     OAuth credentials.
5. Before QA, record the exact revision:

   ```sh
   git status --short
   git rev-parse HEAD
   git log -1 --oneline
   ```

   Run from the intended implementation branch or an up-to-date `main`. If the
   worktree is dirty, record the diff separately; do not attribute uncommitted
   behavior to the SHA.

## Prepare synthetic data

Run automated acceptance before configuring manual Members. The database and
browser commands intentionally refuse to run when active local Members exist.

1. Select the pinned toolchain and install dependencies:

   ```sh
   nvm use 24.19.0
   corepack enable
   pnpm install --frozen-lockfile
   ```

   If this machine uses `fnm`, `fnm use 24.19.0` is the equivalent first
   command.

2. Reset and seed only this checkout's local stack:

   ```sh
   pnpm local:setup
   pnpm local:health
   ```

   Expected result: setup completes without provider credentials, health passes,
   and the local seed contains one synthetic Warp Company and one `Sr SDR` Role
   with an approved Role Brain, a ready `.invalid` sending domain, synthetic
   mailboxes, a draft campaign, and a Ready candidate pool. The initial campaign
   has no authored sequence.

3. Install Chromium once if needed:

   ```sh
   pnpm test:e2e:install
   ```

4. Confirm the provider-free and empty-Member preconditions:

   ```sh
   pnpm exec tsx scripts/test/require-provider-free-ports.ts
   pnpm local:members:require-empty
   ```

   Expected result: both commands exit zero. Stop here if either command reports
   an active server, provider-bearing process, or active Member; do not work
   around the guard.

## Automated baseline

Run the following before the manual walkthrough. Each command uses synthetic
fixtures and must pass without a real provider.

1. Publish and Contact Enrichment browser acceptance:

   ```sh
   pnpm --filter @provena/web exec playwright test \
     e2e/outreach-publish.spec.ts \
     e2e/outreach-members.spec.ts \
     e2e/heyreach-export.spec.ts \
     e2e/settings-enrichment.spec.ts
   ```

   Expected result: Publish persists across reload, replay does not duplicate a
   batch, suppressions and concurrent eligibility changes are excluded, fake
   enrichment hit/miss/reuse/failure/retry states remain distinct, and Settings
   reports stored Crust health/credits truthfully.

2. Campaign/Sequence browser acceptance:

   ```sh
   pnpm --filter @provena/web exec playwright test \
     e2e/campaign-sequence.spec.ts \
     e2e/campaign-sequence-editor.spec.ts \
     e2e/campaign-sequence-preview.spec.ts \
     e2e/campaign-sequence-history.spec.ts \
     e2e/campaign-client-review.spec.ts \
     e2e/campaign-resume-reflow.spec.ts \
     e2e/campaign-copy-conformance.spec.ts
   ```

   Expected result: immutable sequence versions, validation, preview,
   client-review fencing, restore-as-new-version, stale-write refusal, and the
   combined review/resume confirmation all pass.

3. Sending setup and launch-gate browser acceptance:

   ```sh
   pnpm --filter @provena/web exec playwright test \
     e2e/outreach-sending.spec.ts \
     e2e/launch-gate-members.spec.ts
   ```

   Expected result: fresh/order/provisioning/warming/ready states are truthful,
   setup writes intent without placing an order, mailbox limits and identity
   edits are enforced, and the verified-email launch operand agrees with stored
   Membership state.

4. Provider-free workflow and concurrency acceptance:

   ```sh
   pnpm test:integration
   pnpm test:enrollment-control-concurrency
   pnpm test:sending-observation-concurrency
   pnpm exec tsx scripts/local/verify-reply-handoff-concurrency.ts \
     --database-port=54322 \
     --confirm-disposable-local
   ```

   If a listed script is not present at the recorded SHA, mark it `not present`
   rather than substituting a command. Expected result where present: the real
   local database and workflow composition process synthetic durable work,
   recovery is replay-safe, and concurrent observation/control attempts do not
   double-apply evidence or leak an unnamed uniqueness error.

5. For a release-candidate SHA, run the complete gates after the focused checks:

   ```sh
   pnpm check
   pnpm check:foundation
   pnpm test:e2e
   ```

   These commands reset or take exclusive ownership of local resources. Do not
   run them while another local development session is using the same stack.

## Start the app for manual QA

Automated fixtures do not leave a reusable signed-in browser session. For a
manual walkthrough:

1. If local Google sign-in already works, skip to step 3. Otherwise configure a
   non-production Google OAuth client privately with:
   `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and
   `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_SECRET`. Its authorized redirect must
   match the local Supabase Auth callback. Do not commit the override.
2. Configure exactly three operator emails interactively:

   ```sh
   pnpm local:members:configure
   ```

   Expected result: `.provena-local-members.json` is created with mode `0600`
   and synchronized. Do not add or upload this ignored file.

3. Start all local services:

   ```sh
   pnpm supabase:start
   pnpm local:health
   pnpm dev
   ```

   Keep this terminal open. Expected addresses:

   | Service         | Address                  |
   | --------------- | ------------------------ |
   | Web             | <http://127.0.0.1:3000>  |
   | Workflows       | <http://127.0.0.1:3001>  |
   | Inngest         | <http://127.0.0.1:8288>  |
   | Supabase Studio | <http://127.0.0.1:54323> |

4. Open <http://127.0.0.1:3000/login>, sign in with one configured Google
   account, open Roles, choose `Sr SDR` at Warp, and select Outreach. Do not type
   a Role UUID by hand; navigating through Roles proves route identity too.

## Manual test order

The seeded campaign needs authored and reviewed copy before Publish opens. Do
the short sequence prerequisite first, then execute the project passes in the
order below.

### 0. Sequence prerequisite

1. On the `Sr SDR` Outreach tab, find Sequence. Confirm that the empty state does
   not pretend AI copy exists.
2. Choose the manual writing path. Create three steps on days 0, 3, and 7.
   Give only step 1 a subject. Use synthetic copy and at least one allowed
   variable such as `{first_name}`.
3. Save, reload the page, and reopen Sequence.

Expected result: all three steps reload unchanged, preview follows the selected
sender, follow-ups display the inherited `Re:` subject, and the composed sender
closing is visibly separate from editable body copy.

4. Mark the exact current sequence as client reviewed.

Expected result: the client-review launch gate becomes met. No provider request
or send occurs.

### 1. Publish

1. In Members, open Publish candidates.

Expected result: the dialog loads the persisted Ready pool. Suppressed rows are
disabled and explain why; selectable rows retain stable order. No row is selected
silently merely because it is visible.

2. Select two or more eligible synthetic candidates, clear one, then select it
   again. Use Cancel and reopen the dialog.

Expected result: counts track the current selection, Cancel writes nothing, and
reopening reads current server state rather than retaining an abandoned draft.

3. Confirm one bounded selection exactly once.

Expected result: the dialog closes after commit, a polite success announcement
uses the committed count, and the latest batch appears in Members. Refresh the
page: the same batch and Membership rows remain, with no duplicates.

4. Open Batches/history and inspect exclusions and attribution. Dismiss the
   latest-batch banner, reload, and reopen history.

Expected result: dismissal survives reload but immutable batch history remains.
Excluded people carry a specific reason such as suppressed, already published,
or no longer Ready.

5. If a LinkedIn-only result is present, open its HeyReach export sheet, confirm
   the exact scope, create the export, reload, and download it from export history.

Expected result: the CSV is the original immutable artifact, the response is a
private attachment, and the UI never says it uploaded to HeyReach.

### 2. Contact Enrichment

Ordinary manual development is intentionally provider-unconfigured. Use the
automated fake-backed scenarios above for success, miss, rate/credit failure,
retry, and crash recovery.

1. After Publish, watch the latest batch and Members card while the local
   workflow processes the durable request. You may inspect the run in the local
   Inngest UI at <http://127.0.0.1:8288>.

Expected result without an authorized Crust key: the batch stays truthful about
pending/unavailable/halted work. It must not invent a personal email or classify
an unverified address as eligible.

2. If Retry is offered for the current terminal batch generation, press it once,
   then try a quick second press.

Expected result: one new durable retry intent is created, the action becomes
pending/disabled, completed work is not duplicated, and the same unresolved
generation is not submitted twice.

3. Open Settings and inspect the Contact Enrichment/Crust card.

Expected result: absent configuration, unavailable health, known credits,
unknown credits, and exhausted credits are never collapsed into the same
display. In ordinary provider-free QA, it must not claim a live connection.

4. Compare the fake-worker browser results:
   - Hit: only a verified personal email becomes `email eligible`.
   - Reuse: an already verified eligible contact avoids another provider call.
   - True miss/non-personal-only: the Member becomes LinkedIn-only.
   - Failure/halt: the batch names attention/retry state and preserves prior
     completed results.
   - Bounce: the exact attributable address is invalidated; the Person is not
     globally suppressed.

### 3. Campaign/Sequences

1. Edit one body line and save.

Expected result: a new immutable version is appended. The old client-review
pointer no longer satisfies the current version, so the review gate closes.

2. Mark the edited copy reviewed.

Expected result: a confirmation dialog shows a line-level diff against the last
reviewed version. Cancel writes nothing. Confirming attests only the exact
current version.

3. Open History, inspect an older version, then choose Restore.

Expected result: the confirmation states that restore appends rather than
rewinds. After confirmation, history contains a new restored version, the older
versions remain, and client review is required again.

4. Exercise editor validation one case at a time:
   - remove the first-step subject;
   - give two steps the same day;
   - enter an unregistered `{variable}`;
   - insert a non-`https:`/non-`mailto:` link;
   - try to remove steps below two or add above three.

Expected result: each refusal names the field or offending token, focuses the
relevant control where applicable, and persists no partial version.

5. Use the JD and Company website insert controls when present.

Expected result: only valid stored addresses are offered; an absent source
removes the control rather than inserting an empty or unsafe link.

6. Open the same Role in two tabs. Save a change in tab A, then attempt to save
   different stale copy in tab B.

Expected result: tab B receives a conflict naming that somebody saved first and
does not overwrite tab A.

7. If AI Draft/Redraft is visible without `OPENAI_API_KEY`, request a draft.

Expected result: configuration failure is explicit and manual editing remains
available. A redraft requires a reason; desired replacement copy alone is not a
reason.

### 4. Sending and replies

1. Inspect Sending setup for the seeded Role.

Expected result: the ready `.invalid` domain and its mailbox identities are
persisted, warm-up readiness and health are distinct, and the configured cap is
display-only. There is no control that claims to change the provider cap.

2. If a fresh Role is available, open Setup Sending, enter only synthetic
   `.invalid` values, leave the domain field, and continue through simulation.

Expected result without Instantly configuration: availability is `unverified`,
not `available`; setup may record durable intent with a note that final
confirmation happens when placed. It must not claim an order was placed.

3. On an ordered but unsent synthetic domain, add a mailbox and edit its sender
   first name, last name, and title.

Expected result: a maximum of three mailboxes is enforced. Identity edits are
available only before that mailbox has sent. No free-text signature field is
offered.

4. Inspect Launch after the sequence is reviewed and at least one published
   Member is email-eligible.

Expected result: warmed mailbox, exact client review, and eligible published
Member are separate gates. Pending, LinkedIn-only, blocked, enrolled, and
completed Members do not satisfy the eligible-email gate.

5. Attempt to use Launch, Pause, or Resume in the normal local build.

Expected result: controls remain disabled or report the runtime as unavailable.
This is a pass. Do not enable runtime flags to make the button work.

6. Verify replies through the provider-free runtime/concurrency commands, not by
   sending an email or trusting the fixture-backed Triage screen.

Expected result at a SHA containing the reply runtime: authenticated webhook
intake persists evidence before acknowledgement; duplicate delivery is
idempotent; a matched reply stops the exact enrollment and preserves an IDs-only
pending Triage handoff; unmatched identity remains operator evidence without a
fabricated Person; bounce invalidates only the attributable address. If that
runtime is not present at the SHA, record `not implemented at this revision`.

## Negative and retry matrix

Record at least one result for each applicable case:

| Case                       | Action                                        | Expected result                                                                 |
| -------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------- |
| Anonymous                  | Open `/roles` in a private window             | Redirect to `/login`; no workspace data leaks.                                  |
| Revoked Member             | Use the checked automated auth case           | Next guarded request is denied; do not alter a real operator during QA.         |
| Archived Role              | Inspect Outreach in the archived fixture/test | History remains readable; mutation controls are absent; campaign reads stopped. |
| Brain changed              | Edit current Role Brain after sequence setup  | Outreach controls relock until the exact current Brain is approved.             |
| Stale sequence             | Save from two tabs                            | Second writer gets a named conflict; first save remains.                        |
| Publish replay             | Use the checked lost-response case            | Exact request replays to one batch; no duplicate Membership.                    |
| Suppression race           | Suppress after Publish opens                  | Candidate is excluded at commit with a reason.                                  |
| Enrichment unavailable     | Run without Crust configuration               | No fake success/email; truthful halt or unavailable state.                      |
| Enrichment Retry           | Double-activate Retry                         | One successor intent; completed work is not repeated.                           |
| Provider order unavailable | Stop workflows or omit Instantly key          | Setup records only allowed local intent and labels verification uncertainty.    |
| Launch gate                | Leave one of three gates unmet                | The exact missing gate is named; no launch.                                     |
| Duplicate webhook          | Run backend replay case                       | One immutable fact/application; no duplicate stop or handoff.                   |
| Unmatched reply            | Run backend fixture                           | Content-free operator evidence; no invented candidate or Triage result.         |

## Accessibility and responsive pass

Repeat the key Publish dialog, Members table, Sequence editor/history/review
dialog, Sending setup, and Launch card checks at widths `320`, `768`, and
`1440` pixels in light and dark themes.

1. At each width, set browser text zoom to 200%.
2. Confirm no text, badge, button, dialog footer, table row, or pagination
   control overlaps or escapes its container.
3. Complete one Publish selection and one Sequence review action using only
   `Tab`, `Shift+Tab`, `Space`, `Enter`, arrow keys where supported, and
   `Escape` when the action is not pending.
4. Confirm dialog focus starts at the title or first actionable control, remains
   trapped, and returns to the trigger after Cancel/close.
5. Confirm pending actions expose a busy state, prevent accidental dismissal,
   and announce success/error without moving the layout unpredictably.
6. Confirm disabled controls have nearby explanatory text and are not the only
   way a screen communicates state.
7. Enable reduced motion and confirm loading indicators remain understandable.
8. Run the existing Playwright accessibility assertions; manual inspection does
   not replace them.

## Evidence checklist

Create one QA record per SHA and include:

- [ ] Full `git rev-parse HEAD` and whether the worktree was clean.
- [ ] Date, timezone, OS, browser/version, viewport, theme, and zoom.
- [ ] Exact command and exit code for setup, focused suites, full checks, and
      any command that was unavailable at that SHA.
- [ ] Synthetic scenario name; never include real candidate/member addresses.
- [ ] Pass/fail for every numbered manual step and every applicable negative
      case.
- [ ] Sanitized screenshots for initial, success, refusal, retry, narrow, dark,
      and 200%-text states.
- [ ] For persistence claims, a before/after reload observation.
- [ ] For idempotency claims, the repeated action and unchanged count/history.
- [ ] Inngest run identifier only when it contains no sensitive payload; do not
      paste message bodies, tokens, raw provider responses, or credentials.
- [ ] Bug links, severity, owner, retest SHA, and closing evidence.
- [ ] Explicit statement that provider activation and real sending were not
      exercised.

Recommended screenshot names:

```text
<sha>-publish-confirmed-1440-light.png
<sha>-enrichment-halted-768-dark.png
<sha>-sequence-stale-conflict-320-200pct.png
<sha>-launch-runtime-disabled-1440-light.png
```

## Bug report template

```md
### Summary

One sentence describing the observed defect.

### Severity

P0 / P1 / P2 / P3, with user and data impact.

### Revision and environment

- SHA:
- Clean worktree: yes/no
- OS/browser:
- Viewport/theme/zoom:
- Synthetic fixture/scenario:

### Preconditions

Exact persisted/UI state before reproduction. No secrets or real PII.

### Steps to reproduce

1.
2.
3.

### Expected result

Behavior required by this handoff or the linked acceptance contract.

### Actual result

What happened, including visible error text.

### Reproducibility

Always / intermittent / once; attempts and successes.

### Evidence

Sanitized screenshot/video, failing command and exit code, safe log excerpt,
and affected persisted count/history after reload.

### Safety check

- Real provider contacted: no
- Real send attempted: no
- Hosted data changed: no
```

## Separately authorized paths

The following are **not part of this local QA handoff** and must stay disabled
unless the owner grants explicit, scoped authorization for the exact account,
environment, recipients, spend, and cleanup plan:

- Crust live capability/credit proof or paid contact enrichment.
- Instantly domain/mailbox orders or account mutation.
- Enabling inactive campaign creation or sending release gates.
- Adding leads to an active provider campaign or activating it.
- Any real email send, even to an operator-owned mailbox.
- Hosted migration, hosted Auth/provider activation, webhook subscription, or
  production/staging data mutation.
- HeyReach upload/import; the checked feature stops at local CSV export.
- Treating a stored reply handoff as completed Triage classification or client
  delivery.

For an authorized live proof, follow [qa-runbook.md](./qa-runbook.md) and the
relevant Operations runbook. Record the authorization, bounded target, observed
provider/API version and date, cost/send ceiling, readback, cleanup, and any
unknown result separately from local code acceptance.
