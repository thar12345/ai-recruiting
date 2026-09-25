# Scoped Sending and TRI-17 staging acceptance

**Status:** Preparing the release; no maintenance cutover, scoped grant or live
acceptance is claimed by this document. Hosted gate variables last inspected
September 23, 2026; protected database state still requires a fresh preflight.

The [implementation plan](scoped-sending-acceptance.md) owns the scoped policy.
This runbook joins its hosted rollout to the existing
[TRI-17 drill](triage/tri-17-runbook.md). Deterministic tests, release readiness
and real provider receipts are separate evidence.

## Recorded target and release boundary

The configured origins are `https://provena-web-staging.vercel.app` and
`https://provena-workflows-staging.vercel.app`; the protected GitHub environment
and Inngest environment are both `staging`. Release through
`deploy-staging.yml` on an exact green `main` revision. The workflow requires
successful Application and Database push checks for that exact revision.

The latest successful staging release observed in GitHub was
[34933243129](https://github.com/provena-eng/provena-os/actions/runs/34933243129),
September 15, source `e37f3063bfc295424b0064fb9940854758ac416e`. Its log records
head `20260914020000`, floor `20260908022000`, web minimum
`20260913190100`, and worker minimum `20260914020000`. Public inspection on
September 19 found both health endpoints returning 200 and both unauthenticated
readiness endpoints correctly returning 401. This does not establish today's
protected database state. The release must re-read it before any mutation.

At that inspection, the staging GitHub variables enabled provider execution
and inactive campaign creation; Sending release and all Triage variables were
absent. Required credential names, including the Instantly pair, OpenAI and the
internal service token, were present. No secret values were inspected. These
are dated observations, not permission to call a provider or proof the
credentials remain valid.

On September 23, a read-only staging variable check found
`INSTANTLY_PROVIDER_EXECUTION_ENABLED=0` and
`SND06_INACTIVE_CAMPAIGN_ENABLED=0`; `SENDING_RELEASE_ENABLED` and the scoped
grant selector were absent. These gates are environment-owned and default off.
The local QA grant, recipients and temporary Tokyo calendar are private local
database records and do not carry to staging. The staging release must make its
own exact grant and activate only the reviewed gates after maintenance.

The prepared combined release ends at schema head `20260925033256`, with web
minimum `20260924060000`, worker minimum `20260925033256` and global floor
`20260923073824`. It includes the Sending/Triage QA corrections, current
Sourcing revisions (including filtered results, the reviewed activation time
zone, and the sourcing chat failure diagnostics), the Slack channel, delivery,
recovery, decision and thread revisions and
guarded UI substrate, and the lasting 09:00–20:00 Toronto weekday
sending-window change. Slack workers are registered by this source, but
`SLACK_CLIENT_APPROVAL_ENABLED` stays off and the Slack credentials stay absent
for this staging deployment. Slack runtime activation is reserved for a later
release. The existing
serving apps cannot overlap that floor. An ordinary additive release must
refuse this upgrade. The historical September 14 bridge has different pins and
must not be selected as a shortcut. Production has no new exception.

## Prepare the exact maintenance transition

The explicit `scoped_sending_contract_bridge` input selects only the reviewed
`20260914020000` / `20260908022000` to `20260925033256` / `20260923073824`
transition. The path includes the scoped-Sending, Triage, Sourcing and stored
Slack revisions, including its registered workers,
through that head. It defaults off and cannot be combined with either historical
bridge mode or the bootstrap flag. The provisioner accepts only checked
migration revisions and the exact intervening floor boundaries for forward
recovery. It never resets data or runs fixture-writing pgTAP on staging.

Before dispatch, the release owner must retain these actual results in the
existing private maintenance evidence:

1. The exact release SHA and green CI, current canonical deployment IDs,
   authenticated source readiness, Supabase project identity, and current
   checked migration ledger. Stop on a different source contract; revise and
   review the exact transition rather than relaxing the check.
2. A maintenance window with Auth providers closed and both canonical domains
   held by the already recorded, verified database-independent deployments.
   This removes the old application's active request surface. Existing signed
   sessions are not invalidated merely by closing OAuth.
3. The exact old Inngest application and invocation URLs excluded from new
   dispatch, and all old running steps completed or stopped. The supported
   [app archive operation](https://www.inngest.com/docs/platform/manage/apps)
   prevents new runs but leaves existing runs executing. Use the platform's
   [bulk cancellation](https://www.inngest.com/docs/guides/cancel-running-functions)
   or per-function [pause with immediate cancellation](https://www.inngest.com/docs/guides/pause-functions)
   for the exact staging app, then verify that current steps have finished.
   Cancellation acts between steps; it cannot recall an HTTP request already
   sent. Record outstanding provider effects and retain ambiguous liabilities.
4. A fresh preserved backup of this quiesced staging database, Auth state and
   private Storage, with an isolated restore and migration rehearsal. Verify
   row counts/content digests, constraints, grants and migration history. Keep
   the archive and proof private. A local operator snapshot, an empty reset,
   or the production recovery procedure that intentionally clears Auth bindings
   is not an equivalent staging restore proof.
5. Positive Instantly execution, inactive campaign creation, Sending release
   and Triage reply-send variables off for the maintenance release. Keep the
   existing unrelated capabilities under their existing ownership; do not turn
   them on to make acceptance easier. The scoped policy pair may stay absent
   until the exact grant exists.

The repository has no checked archive/cancellation wrapper. The release owner
performs and verifies those platform operations before dispatch. The workflow
checks that the exact staging Inngest app is archived, but that boolean does
not prove old steps have drained. Promoting a canonical alias also does not
retire an immutable old endpoint or stop a currently running request. Do not
substitute either observation for step 3.

### Enter maintenance without starting migration

After verifying closed Auth, closed positive gates, the exact archived app and
completed handler drain, dispatch `prepare-staging-maintenance.yml` on the exact
green `main` revision. Supply `confirm_project_ref`, the captured
`expected_web_deployment_id` and `expected_workflow_deployment_id`, the private
`maintenance_evidence` reference, and `workers_drained=true`. Both source and
recorded bootstrap deployments are checked before routing changes. The workflow
uses existing staging credentials to restore workflow maintenance routing, then
web maintenance routing, verifies both canonical identities, and stops. It does
not apply migrations, build a runtime, sync Inngest or capture a backup.

Retain its run and canonical deployment IDs. On a partial failure, keep the
successful maintenance routing, inspect both current canonical identities, and
retry only after reconciling the exact source. Do not dispatch the schema bridge
and attempt to cancel it before migration: that cannot establish the required
backup-before-migration order. Continue with the encrypted snapshot and local
restore proof below only after maintenance preparation succeeds.

### Backup capability check — September 19, 2026

Read-only GitHub configuration checks found the staging `DIRECT_URL` and
`SUPABASE_ACCESS_TOKEN` secret names available, but no configured backup destination:
`production-backup` and the repository-level Actions configuration have no
variables or secrets, and staging has no AWS backup or encryption-recipient
configuration. The checked AWS role trusts only the
`production-backup` environment; staging cannot assume it unchanged. These facts
show source-access configuration, not an executed snapshot or restore.

The existing production restore intentionally removes Auth bindings and cannot
serve this drill. The checked, manual `backup-staging-maintenance.yml` now prepares
an independent staging-only capture using existing credentials. It verifies exact
main CI/Database success, staging project/organisation/region, closed Auth and
positive gates, both canonical maintenance deployments, and archived Inngest
admission before and after capture. The operator must separately attest completed
old-handler retirement and drain using the private maintenance evidence reference;
archive state does not prove drain.

The source is read-only. A shared PostgreSQL snapshot preserves full database
schema/data (including Auth, app tables, Storage metadata and migration history),
passwordless role definitions, grants and constraints. Private Storage bytes and
platform Auth/bucket configuration are captured into the encrypted bundle. A fresh
inventory comparison rejects concurrent source changes. Non-empty Vault secret
storage refuses this logical path because its external encryption root key needs
a managed recovery procedure. Auth preservation includes sensitive session data;
raw files never enter GitHub artifacts or console output.

Prepare custody and prove restoration as follows, before dispatching the schema
bridge:

1. From the reviewed checkout, run
   `node --import tsx scripts/backup/staging-maintenance-custody.ts <durable-primary-checkout> 2026-09-19-staging`.
   The primary checkout must contain the checked `/.provena-staging-backups/`
   ignore rule. The command refuses temporary worktrees, checks Git ignore and
   creates a fresh private directory and dedicated identity without overwriting
   another key. It downloads official age `v1.3.1` binaries with checked release
   SHA-256 pins. Its output contains paths and the public recipient only. The
   identity remains mode `0600` in a mode `0700` operator directory; do not upload it.
2. Dispatch `backup-staging-maintenance.yml` on the exact reviewed `main` SHA with
   the exact project ref, only the public `age1...` recipient, the private
   maintenance evidence reference and completed-drain attestation. It is serialized
   with staging releases. No Sending provider is contacted and no hosted state is
   mutated. Only `snapshot.tar.age` and non-sensitive `retention.json` are retained
   as `staging-maintenance-<run-id>-<attempt>` for thirty days. The workflow's
   success records capture, never restore or upgrade acceptance.
3. Download that exact run's artifact into the newly created custody directory:
   `gh run download <run-id> --name staging-maintenance-<run-id>-<attempt> --dir <custody-directory>`.
   Retain this local encrypted archive beyond the GitHub artifact expiration.
4. Run
   `node --import tsx scripts/backup/staging-maintenance-custody.ts --verify <custody-directory> <staging-project-ref>`.
   It verifies the ciphertext digest and recipient, decrypts locally, rejects
   unsafe archive paths/links, and runs the isolated Docker restore verifier. The
   verifier uses the pinned Supabase image, no published port and no network,
   preserves Auth/Member bindings, compares full source inventory and security
   metadata, then replays the checked pending migrations and checks Auth/Storage
   preservation. Its marked disposable container is removed after verification;
   plaintext working files are removed and `restore-proof.json` retains IDs/counts.
   It accepts no hosted database target.
5. Retain the identity, encrypted archive, exact source SHA and restore proof in
   operator custody. Only actual successful decryption, restore and migration
   evidence satisfies the maintenance prerequisite. Local key preparation needs
   no external bucket or supplied private key. Loss of this dedicated identity
   makes its encrypted backup unusable; include its path in the operator handoff.

No hosted snapshot, custody key or restore proof has been created by merely adding
this path. The existing managed backup is not proof of a fresh quiesced snapshot
and does not contain Storage object bytes. Keep the environment in maintenance
until the exact retained snapshot has passed local restoration.

## Execute and verify the maintenance release

After the evidence above is complete, dispatch `deploy-staging.yml` from
`main` with `scoped_sending_contract_bridge=true` and the other three inputs
false. The workflow validates target pins, closed Auth and positive gates,
archived Inngest admission, source readiness and both bootstrap identities
before migration. It applies the forward migrations once, verifies hosted
head/floor and runtime security, and promotes verified compatible workflow
and web candidates. Registry checks retain Sourcing and Triage handlers and
add `recover-scoped-sending-stops-v1`.

The workflow does not implement an operator backup, cancel provider effects or
automatically drain old workers. Its successful neutral canary proves the
infrastructure path, not Sending or TRI-17 acceptance. After the compatible
canonical workflow is verified, restore the exact app's registration/routing
through the checked sync step and verify no old invocation target is selected.
If the platform retains archival state after sync, keep positive gates closed
and unarchive only the verified compatible app; the exact registry check must
then pass. Do not replay all canceled/skipped events: use the durable outbox
and feature recovery paths and inspect their retained intent first.

On failure after migration, keep the database advanced and preserve both
backups and live rows. Retain a verified compatible candidate or the verified
maintenance deployment. Never restore an old database-backed app against the
new floor. Correct the failure and re-enter the same reviewed transition;
if a candidate has already become canonical, verify its exact release identity
before using it as the forward recovery source. Auth and positive gates stay
closed until both canonical apps and the exact Inngest registry are verified.

## Prepare the two acceptance journeys

The engineer prepares the environment, data bindings and observation tooling.
The CPL exercises the normal product controls. Use identifiers, hashes, counts
and error codes in committed evidence; keep recipient addresses and copy private.

For Sending:

- Establish the actual staging Role/campaign/mailbox/member identities and
  provider mapping. A local Role with the same name is not the staging record.
  Confirm the exact connected sender, eligible recipient contacts, no prior
  unexplained sends, and no concurrent account test using that mailbox.
- If the actual staging campaign is still Not launched, first complete its normal
  non-runtime launch prerequisites and client review. The maintenance schema
  bridge itself requires all positive gates closed. After it succeeds, use an
  ordinary release with `SENDING_RELEASE_ENABLED=1` on both deployables,
  `INSTANTLY_PROVIDER_EXECUTION_ENABLED=0`, and
  `SND06_INACTIVE_CAMPAIGN_ENABLED=0`. Verify the resolved settings. The ordinary
  deployment syncs Inngest and requires its app and handlers to be unarchived;
  only after that deployment completes, archive the exact compatible app again
  and verify every invocation has drained. Keep that window closed through
  Launch, Pause, saving, grant approval and reviewed Resume. Use normal Launch
  and then normal Pause to record
  local intent without allowing a provider consumer to run. The grant command
  intentionally accepts only paused/launched campaigns; do not bypass it by
  changing status in SQL. The user can then finish/save the desired copy while
  paused. Old queued intents remain fenced by their generation; do not delete them.
  The checked boundaries are `campaign-runtime-availability.server.ts`,
  `sending-actions.ts`, and `campaign-review-actions.ts` under
  `apps/web/src/features/outreach`, and the registry sync in
  `.github/workflows/deploy-staging.yml`. Launch and Resume require the web release
  gate; Pause remains available independently. These intent commands require no
  general provider-capability evidence and make no provider call.
- Let the user pause and save the existing desired sequence. The final saved
  three-step copy, contacts and calendar must be the ones the operator command
  freezes. Approval while paused grants no positive dispatch; normal Resume
  atomically attests that version. Do not edit the user's copy or silently
  substitute a campaign clone.
- Refresh the selected connection before approving the grant. Approval requires
  a connected, error-free provider connection with the
  exact workspace identity and a health observation no older than thirty minutes.
  While workers remain archived and drained, dispatch `scoped-sending-health.yml`
  on the exact green `main` revision with the reviewed `request_json` and
  `workers_drained=true`. The request pins project, campaign, mailbox, connection,
  existing workspace binding, credential digest, active Member/Auth pair and
  correlation ID; it carries no key, supplied health verdict or timestamp.
  Provider execution, inactive campaign creation and Triage reply sending stay
  off. The web Sending release gate may remain on so normal Launch/Resume intent
  controls remain available.

  The protected command issues a sixty-second, single-use database lease, performs
  one existing Instantly account-health GET, then rechecks the actor, scope,
  connection version and expiry before persisting the normalized observation.
  It neither binds a workspace nor configures mailboxes, orders accounts or grants
  sending. A negative observation is recorded honestly and fails the workflow.
  Concurrent observations or changed scope refuse completion; inspect and retry
  a fresh probe after the held lease expires. A successful `connected` outcome
  is the fresh-health prerequisite, not proof that the Sending grant was approved.
  Approve promptly; if health expires, repeat the bounded probe rather than
  backdating it or enabling general reconciliation.

  Create the exact grant using `pnpm exec tsx scripts/operators/scoped-sending-authority.ts
--environment staging --request-file <private-file>` and retain its identifier.
  The staging command pins the existing project and validates `DIRECT_URL`,
  `SUPABASE_PROJECT_REF` and `SUPABASE_REGION`; it needs no production reference.
  Keep the mode-0600 request containing recipient contacts private; do not put it
  in workflow-dispatch inputs or logs. Select
  `SENDING_AUTHORITY_POLICY=scoped_acceptance_v1` with the returned
  `SENDING_SCOPED_GRANT_ID` in the protected staging GitHub environment. Both
  values go only to workflows, and neither value creates permission.
  After approval, the CPL can use normal reviewed Resume while provider execution
  remains closed and workers remain archived and drained. Resume must attest the
  exact saved version frozen by the grant; changing copy after approval invalidates
  that tuple. This queues the selected join without dispatching it.

- Enable the already authorized, bounded provider/release path only after
  reviewing the private sender/recipient/calendar tuple and positive-effect
  ceilings. The grant permits at most three recipients times three lifetime
  email obligations; it cannot be extended by reissuing permission.
  Actual dispatch needs the exact scoped selector/grant, the matching workflow
  credential, and all three gates `SENDING_RELEASE_ENABLED=1`,
  `INSTANTLY_PROVIDER_EXECUTION_ENABLED=1`, and
  `SND06_INACTIVE_CAMPAIGN_ENABLED=1`, followed by verified compatible Inngest
  registration and admission. The composition is in
  `apps/workflows/src/app/api/inngest/route.ts`; scoped day/effect admission does
  not require or manufacture the general seven-capability proof.
- Observe real worker authorization, exact provider readback, mailbox receipt,
  threading, composed closing, progress/reload, reply/suppression stops, and
  independent end-of-window/final shutdown. Keep the grant's actual elapsed-day
  delivery evidence separate from fake-clock tests and earlier helper canaries.

For TRI-17:

- Deploy current Triage source and run its existing intake/sweep and gate
  preconditions. Inbox is web-only; reply-send must be on both runtimes with
  the workflow Instantly execution gate and credential. Classification is not
  needed for the hand-authored ambiguous-send drill. Its separate week of
  classification/correction evidence is not compressed into this exercise.
- Use the matched live thread from an operator-controlled recipient and the
  mailbox derived from that thread. Preserve the same reply, holds and sequence
  facets before/after the one reply request. The provider does not enforce the
  cross-mailbox boundary; Provena's thread derivation is the guard.
- Prepare inside the existing archived-and-drained Inngest maintenance window:
  prove no active step or old immutable handler can dispatch, enable the web
  reply gate, and queue the single reviewed reply through the normal Triage UI.
  Keep the ordinary suppression, recipient, mailbox, and operator checks. Record
  the durable queued `triage_reply_sends.id` and its outbox/effect identity using
  IDs-only evidence; do not manually insert or reset a send.
- For a normal staging deployment (after the schema bridge is complete), set
  workflows-only `TRIAGE_REPLY_DRILL_SEND_ID` to that UUID and
  `TRIAGE_REPLY_DRILL_EXPIRES_AT` to an ISO UTC timestamp including milliseconds,
  at most thirty minutes ahead. Both must be present; any other environment or
  malformed pair refuses readiness. Existing `TRIAGE_REPLY_SEND_ENABLED=1`,
  Instantly execution gate and key remain necessary. Verify candidate and
  canonical protected readiness report exactly that ID and expiry before
  allowing the archived app to resume. If deployment consumes the window,
  extend the expiry for the same durable ID while workers remain stopped; do
  not create a replacement send.
- The armed worker withholds every other send before claiming it. The normal
  recovery sweep can pick up the target's queued intent if its event was skipped
  while the app was archived; both recovery and event delivery call the same
  guarded application function. Before arming, use the protected due-send read
  to verify the exact target is present in its oldest fifty due sends. Older
  unrelated sends remain queued while the drill is armed and can otherwise fill
  every recovery batch indefinitely. If the target is absent, stop preparation;
  do not drain unrelated sends or create replacement intent to bypass this check.
  The protected provider effect is the one-shot
  fence; do not reset it or replay by generating a new send.
- The target makes one real fixed Instantly reply POST. Only a real 2xx response
  is discarded before SDK decoding. The existing ten-second adapter deadline
  then records `ambiguous/provider_timeout`, retains the provider effect and
  leaves normal history reconciliation to settle it. No drill context, expiry,
  or send ID is added to the provider request. Non-2xx and network errors retain
  their ordinary outcomes and do not prove the forced-loss drill.
- Retain `triage_reply_drill` IDs-only log stages `post_started` and
  `accepted_response_withheld`, the deployment SHA/expiry, one held effect,
  ambiguous task/send state, one recipient arrival, and subsequent normal
  matching history settlement to one Message. Preserve enrollment/hold evidence
  and the gate record required by the TRI-17 runbook. A late expiry during effect
  acquisition is conservatively held with `dispatch_withheld` and no POST; it is
  not a forced-loss pass. An expired setting keeps all positive reply sends
  blocked, while history reconciliation remains available. If a worker died
  before settling its claim, renew only the same ID's window under maintenance
  to let protected recovery inspect the existing effect; never clear the fence.
- Close by disabling reply sending, deploying and checking that state, then
  removing both drill settings. Removing the pair restores ordinary gate
  behavior, so do not remove it while an unrestricted positive gate is on.
  Expiry alone is not cleanup. The staging workflow forwards these settings only
  to workflows; production has no forwarding or valid drill configuration.

No production gate is enabled by either staging journey. Staging readiness,
TRI-17 completion and scoped Sending completion each require their own retained
observations and final disposition.
