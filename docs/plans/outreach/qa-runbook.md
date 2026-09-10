# Outreach verification and CPL QA

**Status: Planned acceptance, 2026-09-06. No implementation test result is claimed.**

The three [project plans](./execution-plan.md) assign every test to an issue.
This runbook joins them into the CPL journey and names the evidence required
before completion. A green local suite establishes behavior against synthetic
data and controlled providers; it cannot establish an unobserved hosted API
capability. Record those results separately in [execution-state.md](./execution-state.md).

## Test environment and ownership

Use the pinned Node 24.19.0/pnpm 11.24.0 and checked test tooling. Read current
root/app instructions before changing tests. Use local synthetic Supabase
identities, empty-Member guards and existing testkit builders. Do not import
operator allowlists, clone production data or contact real provider accounts.
Extend the checked provider-free environment when adding Crust configuration;
do not let a newly added key escape existing test/build isolation.

One owner leases the shared local Supabase/Docker/app/Inngest/browser stack.
Serialize resets, foundation, runtime, backup and browser tests on that machine.
Keep file-only unit/conformance tests parallel. If managed execution cannot run
Docker, run tooling-only checks there and complete database/authenticated-browser
acceptance in a Docker-capable local runner or the checked GitHub workflows.
Do not replace the local database with a hosted one or claim an unavailable test
passed. Never kill another task's server to obtain a port.

| Check                                      | Current command and evidence                                                                                                                                                                                                                            |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tooling                                    | `node --version`; `pnpm --version`; install only through the repository's documented setup when needed                                                                                                                                                  |
| Local database and application logins      | `pnpm local:setup`, then `pnpm local:health`; `pnpm db:reset` alone does not provision web/worker logins                                                                                                                                                |
| Code, boundaries, units, production builds | `pnpm check`; includes provider-free web/workflows builds                                                                                                                                                                                               |
| Database, grants, jobs and integration     | `pnpm check:foundation`; includes setup, health, worker/auth/AI prompt foundation, pgTAP, Strategy concurrency, drift, code checks and runtime integration                                                                                              |
| Sending launch recovery                    | Against an operator-created, migrated, disposable alternate local database only: `pnpm test:sending-launch-recovery -- postgresql://USER:PASSWORD@127.0.0.1:PORT/DB`; the command rejects canonical port `54322`, so never point it at the shared stack |
| Authenticated browser acceptance           | `pnpm test:e2e:install` if Chromium is missing, then `pnpm test:e2e`; production and development lanes use 3100/3101 with provider-free port checks                                                                                                     |
| Focused browser work                       | Existing package Playwright configuration with an exact spec filter; finish with required `pnpm test:e2e`, not only the focused spec                                                                                                                    |
| Recovery classification changes            | `pnpm backup:recovery:smoke`; run before browser tests or reset/setup afterward as documented                                                                                                                                                           |
| Authorized PR completion                   | `bash scripts/codex/ci-status.sh PR_NUMBER`; CI and Database must pass on the exact current head                                                                                                                                                        |
| Planning-only changes                      | Local installed Prettier on changed Markdown/JSON, `git diff --check`, changed link/path/command inspection and dependency graph validation                                                                                                             |

The current `scripts/test/run-provider-free.ts` supports the checked build modes,
not arbitrary commands. Extend existing fixture/composition seams explicitly;
do not invent a CLI mode or launch an ordinary provider-configured server for QA.
Playwright currently uses one worker, no reused server, screenshots on failure
and trace off. Its CI retries do not excuse flakes (`failOnFlakyTests` is enabled).

## Harness delivery and evidence owners

- PUB-01/03 establish shared identity/normalization vectors and approved-candidate
  test fixture changes; PUB-05 owns Members read composition. PUB-10 exercises
  publication through the real action/DB with the working Enrichment consumer.
- CE-01/02 provide strict provider-shaped personal-email/config fixtures;
  CE-04/05/09 prove work/recovery through durable jobs, and CE-11 owns the CPL
  Enrichment acceptance lane. CE-10 joins real contact invalidation to Sending
  observation replay without making CE-11 wait for Sending.
- SND-01/02/03 own accounting, serialization and controlled provider scenarios.
  SND-19 owns the final provider-free full-stack harness and journey, including
  browser actions, protected PostgreSQL state, outbox/job execution and HTTP
  webhook intake. PUB-12 and CE-10 supply independent seam/regression evidence.
- Each SQL owner adds real two-session race cases to the existing foundation
  harness or an explicitly wired feature harness; ticket acceptance requires it
  to be called by the appropriate checked script/CI lane. A new test file that
  no command discovers is not delivered coverage.

Use the existing injected ports and runtime testkit. Where the browser must
observe asynchronous state, a feature-owned local fixture driver runs the real
application/worker commands against the same test database with injected
provider responses. Preserve production authorization, approval and suppression
guards. Test-only orchestration is not a public route, production configuration
bypass, alternate persistence implementation or a fake success flag.

Drive both successful and failing provider responses at their adapter boundary:
HTTP status/body validation, malformed payload, slow/timeout, rate-limit/reset,
accepted-but-response-lost, duplicate and out-of-order delivery. Fakes describe
the selected protocol and documented/observed wire shape; their success does
not upgrade a documented assumption to live evidence. Keep fixtures synthetic
and small; prohibit message bodies, addresses, tokens and provider responses in
events, effect keys, public logs and test artifacts.

Every ticket introducing a registered worker updates the exact function list/count
assertions in runtime and staging/production readiness checks in that same PR.
Do not defer registration-count repairs to final QA; preserve all existing
A2/A3/A4/generic consumers and verify the new worker is discoverable.

## Integration checkpoints

| Gate                                       | Required observable result                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q0 — Contract freeze                       | Consumer-reviewed ports/refusal unions and shared conformance vectors pass. Default provider composition is unavailable and makes zero paid/network calls. Test builders preserve the latest sequence/URL-insert fields.                                                                                                            |
| Q1 — After M7                              | Clean replay through M1–7, privileges/catalogue/Prisma/compatibility pass. Real Members/base reads, the protected public Publish action, optional unavailable facets, scoped immutable export and protected Enrichment commands are testable. Publish writes durable enrichment intent and contacts no provider in its transaction. |
| Q2 — Workers and M10                       | Publish → fake enrichment → eligible member → reviewed launch → verified fake day control → frozen release works through real durable state. Replays/crashes spend no extra call or allowance. Unverified/out-of-window provider state cannot activate/release.                                                                     |
| Q3 — After M13                             | Sent/reply/bounce/complaint and reconcile facts join CPL reads; independent holds and confirmed stop behavior remain correct under races/retries. All three local projects pass the full story, including empty/error/unavailable states and authorized cross-scope refusals.                                                       |
| Q4 — Hosted release, separately authorized | Crust/Instantly capability evidence, operator pilot and configuration, dependent Triage/archive/sequence seams as applicable, plus explicit send authority are recorded. Local Q3 alone cannot pass Q4.                                                                                                                             |

## Required fault and security matrix

| Family                    | Concrete adversarial cases and invariant                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Admission and access      | Anonymous/revoked Member, wrong Company/Role, stale/unapproved Brain, null or stale client-review pointer, archived Role, suppressed Person and mixed eligible/excluded selection. Refuse before durable/provider work where specified, preserve named per-person results and no cross-scope leakage.                                                                                          |
| Publication serialization | Same key/same body replay; same key/different body conflict; two overlapping publishes; simultaneous suppression; normalized LinkedIn/email cross-Person matches. One membership per candidacy/campaign, correct exclusion snapshot, no partial committed batch or provider call inside SQL.                                                                                                   |
| Export                    | Reload/retry returns original immutable artifact; concurrent same/different keys; selection becomes ineligible; upload succeeds but commit is unknown; unauthorized object read/write. Do not overwrite/delete an ambiguous artifact or make orphan uploads readable.                                                                                                                          |
| Enrichment work           | Duplicate fan-out, child wake lost, zero-work publication, two Companies sharing a Person, expired owner, halt while request runs, completed effect with lost response, revoked credentials, credits absent/exhausted, 429/reset, malformed status and non-personal-only results. Durable permit/generation and attempt accounting prevent duplicate spend and unsafe success.                 |
| Sending allowance         | Midnight and policy-zone boundaries, daylight saving, weekends, seven zero-send days, late sent observations, old step-1 carry, scheduled follow-ups after resume, exhausted cap and stale day authorization. First emails plus follow-ups stay under the modeled allowance; reservations and physical send facts are distinct. Provider proof must separately establish physical enforcement. |
| Provider controls         | Duplicate launch, ready mailbox joins, pause/resume races, stale effect claim/generation, accepted mutation with lost response, same-day repeated authorization and reopen after downtime. Ordered durable intent and readback decide confirmation; absence of a send does not prove a stop.                                                                                                   |
| Release identity          | Retry frozen batch; provider accepts only part; listing is incomplete; normalized address reused or successor enrollment exists. Never release a different candidate under a replay key, settle by ambiguous absence, or attach a late fact to a newer owner.                                                                                                                                  |
| Webhooks/history          | Invalid auth/routing, malformed body, duplicate id, stable content with missing id, repeated bounce, bounce/reply before sent, late old-address bounce, sent after reply, multiple provider pages and cursor starvation. Persist intake before acknowledgement, fence finalization, preserve facts and match exact evidenced identity.                                                         |
| Cross-project stops       | Company-scoped suppression across two Roles while a third Role at another Company remains unaffected; automatic reply hold plus manual/health hold; repeated stop/resume generations; enrollment already complete. All holds must clear legitimately before restart. Bounce invalidates address, never suppresses the Person globally.                                                         |
| Copy/history              | Shared sender closing and wrapped HTML match preview, follow-ups have no independent subject, null/missing variables fail closed, edited copy requires exact review, combined save/review/resume shows required diff, and historical sends never borrow the newest version.                                                                                                                    |
| Durable recovery          | Crash before/after intent commit, before/after outbox publish, after provider success/before observation, during fact/handoff application, after lease expiry and before checkpoint. Another process resumes without memory or `/tmp` business state and retains failure/unknown outcomes truthfully.                                                                                          |
| Privacy and backup        | Runtime schemas reject extra sensitive event fields. RLS/grants prevent web use of worker commands. Newly classified operational/evidence tables replay/recover under the documented backup policy without importing provider credentials or production identities.                                                                                                                            |

Use controlled clocks and synchronization barriers for concurrency assertions;
avoid sleeps that merely make races less likely. Explicitly test both lock
orderings. Verify actual persisted rows, provider-call counts and CPL state,
not only mocked method invocation. Regression suites 06 and existing 36 remain
green; new suites 37–50 stay unique and earlier suppression/launch assertions
survive the later replacement migrations.

## Browser and computer-use acceptance

Playwright drives semantic roles/labels through the real forms and reloads;
assert persisted state after each meaningful action. Wait for observable state,
not arbitrary delays. Cover loading, empty, error, stale/conflict, partial result,
unavailable, retry pending and confirmed outcome. Include keyboard-only dialog
open/select/confirm/cancel, focus return, screen-reader labels/live status and
automated accessibility checks in the existing accessibility test pattern.

Inspect affected CPL screens at 320, 768 and 1440 pixel widths, normal and 200%
text/zoom, and supported light/dark themes. Check long names/counts, overflow,
empty pages with Role-level warnings, loading shifts and disabled-control
explanations. Use shipped Outreach components and `messages/en.json` as visual
authority. Claude-hosted mockups are not a prerequisite to verification.

After deterministic assertions, use computer use or a browser agent for a fresh
CPL walkthrough without relying on implementation knowledge. Try misclicks,
back/reload while pending, two tabs editing, closing/reopening dialogs, keyboard
navigation and recovering from a named provider failure. Record reproducible
defects and sanitized screenshots with viewport/state. Browser automation and
visual inspection complement each other; neither replaces database/fault tests.
Keep traces off by default. Any targeted trace must be reviewed for synthetic
data only and stored with restricted, short-lived test evidence.

## Final human CPL walkthrough

Run this in the prepared synthetic QA workspace with simulated providers first.
The implementation owner supplies the Role and scenario switch instructions;
the CPL should not need SQL or logs. For every step, capture pass/fail and what
was confusing. Any production/provider-backed repeat requires its own release
authority and proof gates.

| Step | CPL action                                                                             | Expected result                                                                                                                                |
| ---- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Open a Role with copy that has not been approved                                       | Publish/Launch explain the missing approval; no convincing sample data appears as real work.                                                   |
| 2    | Review the sequence, select a mixed Ready set and open Publish                         | Eligible/excluded people and reasons are clear before confirmation; selection and counts agree.                                                |
| 3    | Confirm once, reload while it is working, and revisit Members                          | The same batch persists, no duplicate people appear, and progress/remaining work is truthful.                                                  |
| 4    | Let the prepared email outcomes finish                                                 | Verified, LinkedIn-only, blocked and failed results are distinguishable; no questionable address is treated as verified.                       |
| 5    | Trigger the prepared credits/configuration failure and use Retry                       | The halt names what needs fixing; Retry targets the current batch generation, stays pending during work and does not duplicate completed work. |
| 6    | Export eligible LinkedIn people, then download from history after reload               | Scope is clear; history downloads the original file and shows the handoff truthfully.                                                          |
| 7    | Try Launch without a ready mailbox, then with the prepared ready mailbox               | The missing gate is named; allowed launch reports pending/scheduled/confirmed states accurately.                                               |
| 8    | Inspect simulated sends and the prepared delay/failure cases                           | Counts and status agree with the scenario; unknown or delayed delivery is never presented as sent.                                             |
| 9    | Pause, edit copy and resume with client review                                         | Required differences are shown before attestation; stale or unreviewed copy cannot resume, and pending provider confirmation is visible.       |
| 10   | Stop a person, apply a prepared health hold, then clear only one reason                | The person remains stopped while another hold applies. Retry/resume cannot override an unexplained hold.                                       |
| 11   | Receive prepared replies, bounced old/new addresses and an unmatched reply             | Reply capture/stop and bounce status are correct. Missing Triage classification stays pending/unavailable with no fabricated triage result.    |
| 12   | Open Settings, revisit the Role on a narrow screen and complete a keyboard-only action | Provider health is stored truth, errors have a useful next step, and actions/counts remain readable and accessible.                            |

## Evidence and release dossier

For each gate record: full code SHA; environment/fixture scenario and policy
version; exact command and exit status; test report path; sanitized screenshot
or repro; independent reviewer; defects and their closing evidence. Keep links
in the issue and repository handoff ledger. Do not paste personal addresses,
message text, credentials or raw provider responses into Linear.

For live proof additionally record the explicit operator authorization and
allowed account/recipients, bounded spend/send window, observed API/version/date,
exact capability tested, pass/fail/unknown and cleanup/readback. CE-12 and SND-01/03
own early proof preparation; SND-20 owns the final Sending dossier/release gate.
Entitlement and real-send authorization are
external gates. PRO-32 owns the existing infrastructure pilot order. Failed or
unobservable proof leaves activation closed and gets a concrete follow-up; it
does not force a substitute vendor or weaken a settled requirement.

The final report distinguishes code/local QA completion, provider proof, hosted
activation and full Triage-dependent recruiting workflow. Aim for no known
acceptance defects; never promise that test success proves the absence of bugs.
