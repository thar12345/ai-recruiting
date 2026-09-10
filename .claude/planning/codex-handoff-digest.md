# Codex handoff digest — Outreach completion

**Last updated:** 2026-09-10 (America/Toronto)

**Repository:** `provena-eng/provena-os`

**Objective:** finish Publish, Contact Enrichment and Sending to the strongest
provider-free production boundary, then close the separately authorized hosted
and provider gates without overstating what has been proven.

This is a resume aid, not completion evidence. Re-read the repository
`AGENTS.md`, refresh GitHub, and verify the current worktree before acting.

## Non-negotiable authorization boundary

The owner authorized autonomous local implementation, commits, pushes, PRs and
merges after exact-head **Verify** and **Database** checks pass. The owner also
authorized local wiring/testing of the mailbox-health evaluator, which may halt
at most 100 unhealthy mailboxes per run and queue Campaign pauses/enrollment
stops.

Do **not** deploy, mutate a hosted database, activate hosted services, configure
provider accounts, place paid Instantly orders, run paid enrichment, activate a
Campaign, or send a real email without a new task-specific approval. Do not read,
print or test provider credentials during provider-free work.

## Authoritative working copy

- Work only in `/private/tmp/provena-sending-final` for this integration train.
  The ordinary repository checkout contains unrelated/stale work and must not be
  reset or used as a merge source.
- Branch: `integrate/sending-production-final`.
- Pull request: [#386](https://github.com/provena-eng/provena-os/pull/386),
  `Complete provider-free Sending runtime and Publish readiness`.
- Live `origin/main` last verified at
  `c70b622d0bcf5e3e39e783abda1c4a44bce95ae6`.
- Local committed head is `9c6868aee622fdcaa7cb365ebc653b748380bb83`, a
  merge of PR head `29f6e95e58d3a25c4d40f1cf6f28aac7b907308d`
  with that `main` tip. The final cleanup/handoff changes are not committed at
  the time of this update; refresh `git status` rather than trusting this SHA.
- At the last live refresh, the remote PR still pointed to `29f6e95e`, reported
  `DIRTY`/`CONFLICTING`, and had no check rollup, comments, reviews or unresolved
  threads. That is expected until the resolved local merge and final diff are
  pushed; it is not merge evidence.
- PRs #369 and #379–#385 were already merged under the exact-head gate.
- GitHub CLI authentication was verified as the intended repository owner.
  Never record account email addresses or credentials in this file.

## What the candidate contains

### Publish

PUB-01–12 are composed in the candidate: protected persisted publication,
membership-sourced pipeline changes, suppression/replay safety, stored Members
reads, durable Enrichment handoff and Retry, immutable private HeyReach CSV
exports/download/history, truthful Sending facets, and integrated recovery plus
browser acceptance. Publish calls no provider.

### Contact Enrichment

CE-01–12 provider-free behavior is already implemented: strict personal-email
projection, account discovery, durable admission/effect ledger, bounded worker
and recovery, Settings/Outreach truth, exact-generation Retry, bounce
invalidation, concurrency proof and provider-free browser/runtime acceptance.
CE-GATE remains external.

### Sending

SND-01–16 are on `main`; #386 composes SND-17–19. The candidate includes
persisted Outreach controls/facets, Settings health, release/control/recovery
ports, webhooks and factual observations, and a real PostgreSQL provider-free
Publish → Enrichment → Sending journey that stops truthfully at
`proof_unavailable`. The scheduled mailbox-health evaluator is registered on the
15-minute reconciliation path, concurrency 1, maximum 100 mailboxes per run.
Provider and release gates remain default-off. SND-20 remains external.

## Final integration fixes in progress

The current diff intentionally touches these areas; inspect the actual status
because this list may become committed:

- `apps/web/e2e/sourcing-run-fixture.ts`: owns and removes only transient Crust
  token/endpoint pacing state after quiescence, with empty preflight and residue
  proof.
- `apps/web/e2e/sourcing-run.spec.ts` and `sourcing-workflow.spec.ts`: retire the
  exact browser-owned synthetic Strategy prompts.
- `apps/workflows/testkit/verify-outreach-production-journey.ts`: owns and proves
  cleanup of the shared Crust token gate as well as the Enrichment call gate.
- `scripts/local/verify-workflow-runtime.ts`: provider-reconcile cleanup checks
  active permit liability rather than refusing historical settled attempts.
- `apps/workflows/testkit/verify-company-brain-retry-dispatch-integration.ts`:
  drains older retained valid A3 outbox events through the real dispatcher in
  bounded batches, fails on any non-published outcome, and validates its own
  exact event/publication. It must not delete retained Company Brain intent.

An independent review found and closed one P1 destructive-history issue and one
P2 silent-drain issue. Re-run review if this logic changes.

## Verification already obtained

- Full merged-tree `pnpm check`: 1,310 script tests plus 8,086 package/app tests
  (9,396 total), formatting, lint, dependency/architecture checks, typechecks,
  deterministic Prisma generation, and both production builds passed. A final
  run also passed after the retained-history correction. The final stricter
  all-outcomes assertion then passed its focused provider-free A3 integration;
  rerun the repository gate if it is not recorded after this sentence.
- Clean replay: all 109 migrations passed.
- `pnpm db:test`: 87 pgTAP files / 4,314 assertions passed.
- `pnpm db:drift`: passed.
- Two consecutive full `pnpm test:integration` runs passed after the
  retained-history fix. Run 1 retained one valid pending A3 event; run 2
  dispatched it and still reached its own exact event, then passed the browser
  journey. Playwright: `1 passed (3.9m)` and `1 passed (3.8m)`.
- The other shared A5 browser suite, `sourcing-run.spec.ts`, passed 3/3.
- Transient provider connections/gates/Members/active fixture prompts were zero;
  retained A3 history had no dangling outbox-to-job reference.

Use Node `24.19.0` and pnpm `11.24.0`, normally through
`fnm exec --using 24.19.0 ...`. Local Supabase was running and responsive when
this entry was written on DB port 54322. No web, workflows or Inngest development
server was running. Other long-lived database rigs on the machine are not owned
by this handoff; do not stop or remove them. Serialize ownership and stop only
the canonical owned Supabase stack after final validation, preserving volumes.

Several checked planning ledgers contain historical SHAs/statuses (notably
`docs/plans/outreach/execution-state.md`, `implementation-state.json`, and the
Publish/Sending/Contact plan headers). Current code, root instructions, README,
the refreshed GitHub state and exact command output take precedence. This digest
is also not durable evidence until it is committed.

## Immediate resume sequence

1. Read `AGENTS.md`, this digest, `git status --short --branch`, and the six-file
   diff. Confirm no diagnostics such as `workflow_runtime_stage` remain.
2. Format and typecheck the final assertion; run the focused A3 retry integration.
   If logic changed materially, repeat the two-run integration proof.
3. Obtain an independent no-findings review of the exact final diff.
4. Run `pnpm check` on the final bytes and confirm the worktree contains only
   intended files (including this digest).
5. Fetch `origin/main`. If it moved, merge it without force-push, resolve both
   lanes, and repeat proportionate checks.
6. Commit the final changes. Push `integrate/sending-production-final` without
   force.
7. Refresh #386. Resolve conflicts/comments first, then wait for fresh **Verify**
   and **Database** checks on the exact new head. Never reuse checks from an old
   SHA or merge a missing/skipped/cancelled check.
8. Merge #386 only when both checks are green and the PR is mergeable. The owner
   explicitly authorized this merge despite the generic autopilot skill's
   default handoff convention.
9. Verify the resulting `main` merge SHA and its push checks. Update this digest
   and the checked execution/evidence records if their status is stale.
10. Stop the owned local Supabase stack without deleting its volumes.

Useful read-only GitHub commands:

```sh
gh pr view 386 --json headRefOid,mergeable,mergeStateStatus,statusCheckRollup,comments,reviews
gh pr checks 386 --watch
git fetch origin main
git rev-parse HEAD origin/main
```

## Staging and live gates after merge

No current approval permits these actions.

1. **Staging release engineering:** obtain explicit deploy/hosted-DB authority;
   verify the staging environment and required protected values, including the
   documented missing `INTERNAL_SERVICE_TOKEN`. Current staging deployments are
   older than the current runtime floor (`20260908022000` minimum; current schema
   head `20260909180000`). The historical empty-staging exception does not by
   itself prove this newer transition safe; review and implement the required
   forward transition/preflights before dispatch. Verify hosted `app.exports`
   emptiness before M6 and the recorded enrollment/contact FKs before M7.
2. **Hosted Auth/CPL access:** staging-only Google client, exact redirects,
   Before User Created hook, initial Member bootstrap, allowed/denied/revoked
   synthetic login smoke.
3. **CE-GATE:** current selected-account field entitlement, provider-enforceable
   maximum two-credit request bound despite plural matches, data licence/DPA and
   reuse/retention rights, price/currency and miss/failure billing, explicitly
   approved bounded staging batch, quality/freshness evidence, spend/health/dead
   letter alerts. Installing `CRUSTDATA_API_KEY` can enable scheduled discovery
   and paid admitted work; quiesce and inspect first.
4. **SND-20:** prove Instantly daily/window/reset/carry-over/reopening controls,
   complete outbound history/body/step recovery, supported complaint source,
   pause/stop/resume/threading/webhook/reply behavior. A paid domain/mailbox pilot
   order is a separate approval. Keep `SND06_INACTIVE_CAMPAIGN_ENABLED` and
   `SENDING_RELEASE_ENABLED` off until their exact evidence exists.
5. **External product dependencies:** persisted production candidate review and
   durable Triage acknowledgement/matched/unmatched CPL views must land before a
   real-candidate Sending rollout. Test-inbox approval and first-real-candidate
   approval are separate decisions.
6. **Operations:** prove hosted Sentry/OTLP ingestion and alert delivery, assign
   owners, rehearse disable/pause/reconcile/rollback, and establish production
   PITR, backup and isolated recovery before live PII.

Primary references:

- `docs/plans/outreach/qa-handoff.md`
- `docs/plans/outreach/execution-state.md`
- `docs/plans/outreach/operator-inputs.md`
- `docs/plans/publish/plan.md` and `pub12-evidence.md`
- `docs/plans/contact-enrichment/plan.md`
- `docs/plans/sending/plan.md`
- `docs/ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md`
- `docs/OPERATIONS_RUNBOOKS.md`
- `infrastructure/vercel/README.md`

## Tracking and access notes

- Linear is connected. The checked issue map is
  `docs/plans/outreach/linear-map.json`. A prior attempt to post comments was
  rejected by the connector's external-disclosure policy; do not bypass that
  control or claim issue updates were posted.
- GitHub network access has been transient at times. A failed query is not a
  terminal CI result; retry the same read and inspect the exact SHA.
- Never paste secrets, personal email addresses, candidate data, provider raw
  responses or message bodies into GitHub, Linear, logs, or this digest.
