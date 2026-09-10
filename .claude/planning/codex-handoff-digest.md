# Codex handoff digest — Outreach completion

**Last updated:** 2026-09-10 (America/Toronto)

**Repository:** `provena-eng/provena-os`

**Objective:** finish Publish, Contact Enrichment and Sending so a CPL can run
the whole persisted UI flow from a seeded Ready Pool through real Crustdata,
domain/mailbox ordering, sequence approval and controlled Instantly sending.
Prove the flow locally first, then repeat the same release candidate in staging.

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

- PR #387 merged at `91c0257580e7f8c1869df3f8fc024cef6e96bbf8`
  after exact head `04a9e00b001f248aeb0230b09a30105c205f7736`
  passed Database and the full Verify/browser suite. Its worktree remains at
  `/private/tmp/provena-sending-final` only as historical evidence.
- The next reviewed slice is in `/private/tmp/provena-live-permit` on branch
  `feat/live-local-outreach-permit`, based directly on #387's exact head. The
  ordinary repository checkout contains unrelated/stale work and must not be
  reset or used as a merge source.
- Pull request [#388](https://github.com/provena-eng/provena-os/pull/388) was
  opened from commit `49f00ff2`; refresh its exact head and require Verify plus
  Database before merge.
- Pull request: [#387](https://github.com/provena-eng/provena-os/pull/387),
  `Add guarded live outreach activation foundation`.
- PR [#386](https://github.com/provena-eng/provena-os/pull/386) merged at
  `0bc3ebe7de8fd592ee60be74749d8a86b92566c5` after exact-head Verify and
  Database both passed on `698b656e5f2a1348b1a3eeb6b337cbc89d5dad58`.
- The `main` push CI and Database runs for `0bc3ebe7` both passed.
- The first live-local safety slice was committed at
  `3fd5b0e6c6c012e9188c37d3500c78e504cf1977` and pushed as #387. Always inspect
  `git status`, the diff and GitHub rather than trusting a recorded local SHA.
- PRs #369 and #379–#386 were merged under the exact-head gate.
- GitHub CLI authentication was verified as the intended repository owner.
  Never record account email addresses or credentials in this file.

## What is on main

### Publish

PUB-01–12 are composed on `main`: protected persisted publication,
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

SND-01–19 are on `main`. The merged implementation includes
persisted Outreach controls/facets, Settings health, release/control/recovery
ports, webhooks and factual observations, and a real PostgreSQL provider-free
Publish → Enrichment → Sending journey that stops truthfully at
`proof_unavailable`. The scheduled mailbox-health evaluator is registered on the
15-minute reconciliation path, concurrency 1, maximum 100 mailboxes per run.
Provider and release gates remain default-off. SND-20 remains external.

## Live-local safety work in progress

The owner clarified that the acceptance target is a normal CPL UI journey using
three seeded Ready Pool people, real paid Crustdata, a real domain/mailbox order,
sequence/campaign setup and sends only to controlled test inboxes. Shivam owns
production Sourcing/Review Queue and will provide the real Ready Pool contract;
do not absorb that lane.

PR #387 adds exact-`1`, default-off
`CONTACT_ENRICHMENT_ENABLED`. The Crust key alone may perform bounded account
discovery but cannot select the paid member adapter. Hosted workflows forward
and report the nonsecret gate without activating it. It also adds provider-inert
`local:outreach-live:preview` and `:snapshot` commands: exact three-person
private input, a zero-authority local/quiescent/exact-scope snapshot, redacted
output and all effect budgets fixed at zero. `authorize` deliberately refuses
because no signed, effect-enforced permit exists yet.

Do not replace that refusal with a URL toggle or unsigned manifest. Review found
that a safe UI-assisted live run needs server-configured signed claims binding
the database, Role, Campaign, mailbox, exact people/recipients, expiry,
capabilities and limits, plus enforcement at the immediate provider boundary.
Keep global cron scanners stopped for the live-local run; build exact one-shot
permit-scoped runners around the production application/provider ports instead.
The CPL still performs product decisions in the UI while the operator runner
advances only the exact durable work created by those decisions.

The dependent `feat/live-local-outreach-permit` worktree now contains the next
provider-inert foundation. Domain/integration code defines strict, server-only,
short-lived signed permits for exactly three subjects and three separate phases:
one Instantly setup order, Contact Enrichment alone, and Outreach execution
without CE/order authority. Recipient addresses enter claims and PostgreSQL only
as keyed HMAC digests; the local database identity, actor, Company, Role,
Campaign, exact candidacy/person cohort, phase resources and hard liability
bounds are signed. Hosted runtimes fail closed, the signing key is a canonical
32-byte base64url secret, and sender-plan normalization uses the production
domain functions.

Migration `20260909190000` adds an exported operator-only database identity,
run, recipient and future-effect ledger. Setup works before or after Publish;
CE requires the exact Published/pending-enrichment cohort but no inbox; Outreach
pins one locked, current client-reviewed/sendable Campaign version and an exact
healthy, warmed, mapped Instantly inbox. Execution claims supply that exact
version, and campaign-mutation authority carries a closed zero-or-one ceiling
for each provider create/update/configure-day/activate/pause operation, whose
sum is the aggregate bound. Connection and inbox observations must
be at most 30 minutes old. Phase capabilities and bounds are coherent,
recipient ordering is canonical for replay, and halt is monotonic. This remains
deliberately inert: web, worker, service and public roles have no execution
grant, while bind/reserve/call/settle always refuse. No product action or
provider adapter consumes this authority yet.

Focused evidence on this uncommitted slice: permit domain tests 44/44,
integration tests 25/25, database unit tests 28/28, backup tests 5/5, pgTAP
39/39, clean migration replay, Prisma validation, affected typechecks/lint/
format and `git diff --check` passed. Bugbot found four issues (provider identity,
exact-three mismatch, order-sensitive replay and missing root boundary docs);
all four were corrected. The full `fnm exec --using 24.19.0 pnpm check` then
passed from merged main after correcting the reviewed environment-read inventory,
the workflows target's bigint syntax and the hosted-provisioning test migration
fixture. Its final run passed 1,320 script tests, every package/app test and
typecheck, deterministic Prisma generation, formatting/lint/architecture checks,
and both production builds. The complete diff is staged but not yet committed.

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

The current live-local branch also passed full `pnpm check`: 1,320 script tests,
all package/application tests, formatting, lint, architecture/environment
checks, every typecheck and both production builds. This is not provider or
database-foundation evidence. Independent review found three snapshot issues;
the exact corrected diff then received a no-additional-findings re-review.

Use Node `24.19.0` and pnpm `11.24.0`, normally through
`fnm exec --using 24.19.0 ...`. No web, workflows or Inngest development server
was running when this entry was written. Verify local Supabase rather than
assuming it is running. Other long-lived database rigs on the machine are not
owned by this handoff; do not stop or remove them. Serialize ownership and stop
only the canonical owned Supabase stack after final validation, preserving
volumes.

Several checked planning ledgers contain historical SHAs/statuses (notably
`docs/plans/outreach/execution-state.md`, `implementation-state.json`, and the
Publish/Sending/Contact plan headers). Current code, root instructions, README,
the refreshed GitHub state and exact command output take precedence. This digest
is also not durable evidence until it is committed.

## Immediate resume sequence

1. Read `AGENTS.md`, this digest, `git status --short --branch`, and the complete
   diff on `feat/live-local-outreach-acceptance`.
2. Treat the `main` push checks for merge `0bc3ebe7` as green unless GitHub now
   reports contradictory evidence.
3. Confirm #387 remains merged at `91c02575` and monitor its `main` push Verify
   and Database gates; investigate only a terminal failure.
4. Confirm the local preview/snapshot grants zero provider authority and that
   hosted CE forwarding remains default-off. Do not claim it enables the live
   run.
5. Fetch `origin/main`; integrate merge `91c02575` into the dependent branch
   without force if required.
6. Refresh #388 and confirm its head descends from implementation commit
   `49f00ff2`; resolve any review/CI issue and merge only after that exact head's
   Verify and Database pass. It establishes claims and an inert ledger only.
7. Implement the separate reviewed activation migration, immediate-boundary
   reserve/call/settle state machine and exact one-shot workers. Enforce signed
   counters and fresh provider/resource truth immediately before HTTP, not only
   in a CLI preflight. Keep hosted composition code-closed.
8. Add the private local seed/setup flow and phase-specific UI-assisted runner:
   provisioning, CE, campaign control, release, observation/recovery. Global
   scheduled scanners remain stopped during the bounded live run.
9. Only when the runner and provider proof packets are ready, ask the owner for
   private LinkedIn URLs, desired domain/sender identity, controlled inboxes,
   credentials and exact paid/order/send authorization.

Useful read-only GitHub commands:

```sh
gh run list --branch main --event push --limit 8
git fetch origin main
git status --short --branch
git diff --check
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
   letter alerts. Installing `CRUSTDATA_API_KEY` permits account discovery; paid
   member enrichment also requires `CONTACT_ENRICHMENT_ENABLED=1`. Quiesce and
   inspect before enabling either live path.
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
