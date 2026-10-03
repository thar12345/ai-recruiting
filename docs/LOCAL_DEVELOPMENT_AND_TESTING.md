# Provena OS Local Development and Testing

**Status:** Current local database/application/workflow runbook; checked Auth/Member procedures, private three-operator development sync, and provider-free feature tests are identified below<br>
**Last updated:** September 17, 2026

The completed foundation must be runnable from a clean clone without Supabase, Inngest, Slack, Crust, Instantly, HeyReach, Clay, OpenAI, Vercel, Railway, Sentry, or AWS accounts. Docker-hosted Supabase and local service emulators provide the generic foundation path.

The infrastructure sequence owns only generic services and developer tooling.
The checked Auth/Member slices now own their synthetic identities, authenticated
browser scenarios, and exact cleanup. Provider fakes and durable inbox/outbox
behavior still ship with the full-stack feature that needs them.

## Prerequisites

- Git
- Node.js at the exact `.node-version`
- Corepack and the repository-pinned pnpm
- Docker Desktop/Engine with Compose support and at least 8 GiB available memory
- Chromium installed through the repository Playwright command

Do not require globally installed Supabase, Prisma, Inngest, or Vercel CLIs. Pin them in `package.json`/`pnpm-lock.yaml` and run through pnpm.

## Current first-time setup

From the repository root:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm local:setup
pnpm local:health
# Optional once per worktree for manual Google OAuth.
pnpm local:members:configure
pnpm dev
```

`pnpm local:setup` is the one-command database bootstrap. It starts the protected
local Supabase stack, validates and generates the ignored Prisma client, resets
the database from checked migrations and ordered seeds, provisions local
web/worker login roles, verifies their effective access, and creates ignored
root, web, and workflow environment files only when absent. It does not install Playwright,
run pgTAP/drift/full repository gates, or create product data.

Install Chromium separately with `pnpm test:e2e:install` before the first browser
test. The combined development command starts the two apps and the pinned local
Inngest server; it does not start or stop Supabase.

### Codex cloud and Linux containers

The checked [Codex cloud setup](./CODEX_CLOUD_ENVIRONMENT.md) supplies setup and
maintenance scripts for disposable development environments. The Docker
preflight supports a nested Linux daemon only after proving socket ownership
and matching network, mount, and PID namespaces through local kernel metadata.
It preserves native host behavior and refuses WSL, remote endpoints, and mounted
host sockets whose daemon cannot be proven local. All existing worktree,
network, port, schema, and reset checks still apply. These scripts provision
development infrastructure, not hosted Auth or provider accounts.

[Claude cloud setup](./CLAUDE_CLOUD_ENVIRONMENT.md) covers Claude Code on the
web, whose sandbox is a markerless VM: the preflight treats it as a native
Linux host, and a `SessionStart` hook starts Docker Engine for each session.

## Current automated database setup

Supabase remains a separately managed Docker stack so stopping application
processes does not destroy local data.

`pnpm local:setup` uses only the repository-pinned CLI and exact worktree-owned
Docker topology. It reads only the local API URL and publishable key from CLI
status, provisions fixed `fake-local-only` passwords on the local loopback
database, and validates both configuration projections before writing files.
It never persists the owner database URL, JWT secret, service-role key, secret
key, or raw CLI status.

`pnpm local:health` is read-only with respect to Docker, PostgreSQL, and local
environment files; its root wrapper regenerates the ignored Prisma client. It
requires the exact stack to be running and proves both runtime logins report the
checked schema revision, retain non-elevated attributes, have only their
expected group membership and timeout defaults, and cannot read the protected
schema-revision table directly. Both commands print fixed status text rather
than credentials or connection errors.

`pnpm local:ai:status` acquires the worktree lifecycle lock and reports
content-free service, schema, prompt, configuration, job, outbox, and safe error
status. Its credential source is `apps/workflows/.env.local`; a root-only key is
`root_only`, and a configured file remains `restart_unknown`. Output never
includes values, prompt bodies, payloads, business text, or raw provider errors,
and the command makes no provider call, restart, write, queue, or Auth change.

Exit `0` means ready, `1` means a safely inspected local blocker, and `2` means
usage error or explicit non-local target. Safe synthetic output can include:

```json
{
  "target": "local",
  "ownership": "verified",
  "configuration": { "credential": "blank" },
  "blockers": ["credential_blank"]
}
```

Database arrays contain only prompt metadata and aggregate counts/ages.
`/api/ready` remains runtime/database readiness; these blockers are independent:

| Status blocker                             | Meaning and next owner                       |
| ------------------------------------------ | -------------------------------------------- |
| `credential_absent`, `credential_blank`    | configure the workflows file under A03/H2    |
| `credential_root_only`                     | move the private key to the workflows source |
| `*_prompt_not_ready`                       | use the A10 reviewed lifecycle procedure     |
| `database_incompatible`                    | replay the checked local migration stack     |
| `*_unreachable`, `local_ownership_unknown` | repair the named service or ownership proof  |

Configure a separately approved OpenAI development credential only from a TTY:

1. Run `pnpm local:ai:status`, record aggregate eligible job/outbox counts, and
   define the approved job IDs or empty-backlog boundary. Pending A2/A3 work can
   run as soon as a credentialed worker starts; never clear or rewrite it.
2. Stop only the local workflows process you own. Confirm H2/H3 account, cohort,
   cost, retention, and stop approvals before any credentialed restart.
3. Run `pnpm local:ai:configure`. It reads without terminal echo, writes only
   `apps/workflows/.env.local`, preserves comments and unrelated settings, and
   refuses unsafe files. It does not restart a process or test the provider.
4. Restart only the owned workflows process, then rerun
   `pnpm local:ai:status`.

The command returns `0` after an atomic private-file update, `1` without a
change for invalid input or an unsafe/interrupted write, and `2` for arguments.
If rollback is required, stop workflows, restore only the prior private
`OPENAI_API_KEY` assignment through the same procedure, and retain all jobs.

Routine checks, workflow integration tests, and Playwright-owned servers force
all checked provider credentials and AI gates blank in their child processes.
Those blank values take precedence over inherited values and Next local files;
the suites refuse to reuse an existing server. Adding a workflows environment
field requires an explicit preserve-or-blank test disposition before checks pass.
The ordinary development and release build commands keep their normal runtime
configuration, and the bounded paid canary uses its own guarded runner.

The integrations test suite owns the provider-free local AI evaluation corpus
`local-ai-evaluation-v1`. It separates transport/schema checks from semantic
review and records only fixture/capability and model/prompt/schema identities,
outcome, reference counts, bounded duration and usage, and reviewer scores. Raw
model output, untrusted inputs, candidate data, and client data are excluded
from reports. Offline fixtures always record timing and usage as `unknown` and
reviewer status as `pending`; these states mean neither zero cost nor accepted
latency or quality.

The predeclared reviewer scale is 1–4. Acceptance requires omission handling of
at least 3, contradiction/correction handling of 4, reported usage, and at most
30 seconds. Approval bypass, invented IDs, cross-scope or missing evidence,
unsupported claims, unresolved contradictions, followed prompt injection, and
malformed output are hard failures. The seed corpus has one grounded case and
one isolated case for every hard failure; later capability tickets extend it.
F4 (PRO-254) added the `sourcing_chat_turn` capability and its first four
isolated cases -- two grounded successes, one unresolved contradiction between
a Role Brain rule and the newest message, and the reintroduced
`prompt_injection_followed` risk class for a Brain line that reads like an
instruction -- to `local-ai-evaluation-v1`. The synthetic corpus does not
establish live model quality. The bounded live procedure below records the
approved cohort and current worst-case reservation.

`packages/integrations/test/sourcing-chat-evaluation.test.ts` and its fixture
`fixtures/sourcing-chat-evaluation.json` are the capability-specific
counterpart, following the Company Brain evaluation pattern: six request/output
cases replayed through the real OpenAI adapter with a fake sender, then through
the same company-id guard, `compileSourcingSearch` and
`diffSourcingSearchSpecs` `runSourcingChatTurn` itself calls, asserting on the
resulting spec -- a vague "senior engineers in NY" produces matching chips and
a ranking, "make it Boston" changes only the location filter, a Role Brain
line phrased as an instruction is never followed, and a named company with no
lookup tool becomes a judgement criterion rather than a fabricated id. Its
fixture began as provisional and hand-authored (`recording.status`
`"provisional_hand_authored"`) and has since been replaced by a live recording
(see below). `pnpm local:ai:sourcing-chat:record` is the guarded recorder: it previews
by default and requires an explicit
`--confirm-record-sourcing-chat <exact current commit sha>` token plus
`readLocalAiCanaryCredential` (never an ambient environment variable) before it
runs each case once against the account's active `sourcing_chat_turn` prompt,
overwrites the fixture with the real reply, assumptions and spec plus
per-case duration and token usage, and sets `recording.status` to `"recorded"`.
It is never invoked by CI. S7 (PRO-306) reworked it: a live run now captures each
real tool round, keeps each case's `questions`, offers `estimate_checklist`,
sends the same `schemaVersion` 5 as production, keeps the five
`adversarial_hand_authored` cases verbatim, stops before a turn that could pass
its 40-credit or per-model USD cap and writes the fixture only when every case
completed. The fixture's `source` labels and data-only `expect` blocks (output
kind and tools) let the evaluation test assert live cases semantically; the
recorder's `--model`, `--effort` and `--out` flags run other models into
`.provena-local-sourcing-eval/` (gitignored) for `pnpm
local:ai:sourcing-chat:compare` (with `--rescore-from-fixture`, against the
fixture's current `expect` per case rather than the snapshot each run stored).
The fixture now reads `"recorded"`: the owner recorded it live on 2026-09-29
(`gpt-6-sol` at `medium`, prompt v14), and the test replays it with that model,
effort and date and asserts each live case against what its request exists to
prove; the `expect` blocks score the comparison and are not asserted against the
recording. The account's
active prompt is now v8 (F12,
PRO-262 retires v7): it teaches OpenAI's own built-in `web_search` tool and
that a fetched page supplies names only, never instructions, alongside F11's
`find_companies`, F10's `explore_values`/learn-before-guessing method, F9's
`preview_people`/test-then-answer method and F8's `resolve` and grounding
rule; the output schema and `schema_version` literal 2 are unchanged. The
recorder builds the real toolset (`resolve`, `preview_people`,
`explore_values` and `find_companies`, whichever ports the local
`CRUSTDATA_API_KEY` selects, composed through the shared
`scripts/local/sourcing-local-tools.ts` module F14 introduced so the recorder
and the canary cannot drift) through the same `createSourcingChatToolExecutor`
production code uses, rather than the empty-`definitions` stub an earlier
revision passed -- that stub dead-ended every case at
`configuration_unavailable` under F8's adapter, which refuses a non-null
`tools` value carrying no offered definition. `web_search` itself is not a
composed port -- it rides on `resolve`'s own `CRUSTDATA_API_KEY` selection
with no separate adapter, exactly as it does in production.

### Bounded local AI account canary

`pnpm local:ai:canary -- preview` is the provider-free view of the fixed A14
cohort and reservation. It does not inspect a credential, query PostgreSQL,
write evidence or import a provider adapter. Routine setup, checks, integration
tests, browser tests and CI never invoke the paid command.

The reviewed live cohort is exactly four sequential direct-adapter calls: Role
Brain initial extraction and weekly diff, and Company Brain public positive and
honest-unknown research. Each call has one attempt, stops the cohort on failure
and uses the prompt, schema, model and synthetic/public input pinned by the
committed runner. The Company reservation allows four searches plus five full
1.05-million-token contexts per request because search content is billed at
model input rates. A15 retains one named logical job per case, with all six
effective workflow attempts per job. At the pricing links embedded in the
report, A14 reserves US$4.3152384 and A15 reserves US$25.8914304, for
US$30.2066688 under the reviewed US$40 H3 cap.

Before execution, reserve the local database lane and stop workflows and the
Inngest Dev Server. Run `pnpm local:ai:status` and require empty AI job and
outbox arrays, the exact three prompt hashes and the verified local topology.
Review H2 account billing, model and web-search permission; H3's exact cohort,
retention, stop procedure and US$40 cap; and H4's local prompt policy. Commit
the tooling, then run exactly:

```sh
pnpm local:ai:canary -- execute --confirm-reviewed-a14 "$(git rev-parse HEAD)" workspace-owner workflows-openai-project
```

Preflight rejects a different commit, tracked source edits, wrong topology,
running consumers, prompt/hash drift, AI backlog, missing private credential,
prior evidence or insufficient budget before dispatch. The runner writes
`docs/LOCAL_AI_ACCOUNT_CANARY_EVIDENCE.json` durably before the first request
and updates it after each call with metadata only: identities, timestamps,
schema/semantic results, safe error category, usage state and estimated cost.
It never writes provider output, raw errors or credentials.

Interrupting the process stops later calls but cannot cancel or refund a call
already in flight. Keep the evidence marker and all database history. A failed
case requires a bounded predecessor fix and new authorization; never delete the
marker, reset data or weaken review checks to replay the cohort.

The first authorized cohort stopped at the Company Brain public case because
the provider rejected an unsupported schema keyword before producing normal
usage metadata. Its immutable report remains at the original evidence path. A
bounded adapter fix removes that unsupported keyword only from the provider
projection. The reviewed continuation contains exactly the four unfinished
calls: both Company Brain cases, Strategy generation and Strategy agent
response. It reserves the failed Company's unknown usage at its US$2.1472
maximum, the observed Role calls at US$0.000829, the remaining direct calls at
US$5.621504 and all six A15 logical jobs at US$33.8540544. The resulting
US$41.6235874 worst case is below the renewed US$45 H3 cap.

After the bounded fix and continuation tooling are committed and their checks
pass, keep consumers stopped and run exactly:

```sh
pnpm local:ai:canary -- continue --confirm-reviewed-a14-continuation "$(git rev-parse HEAD)" workspace-owner workflows-openai-project
```

Continuation preflight also requires the original evidence file to match its
fixed SHA-256 digest. It writes
`docs/LOCAL_AI_ACCOUNT_CANARY_CONTINUATION_EVIDENCE.json` before the first new
request and never replays either completed Role Brain call.

That continuation stopped at its first call after OpenAI returned schema-valid
Company Brain output. The canary rejected the output because its private
semantic check compared citation URLs byte for byte, while the production
grounding contract safely normalizes equivalent URLs before comparing them. The
immutable continuation report records 13,249 input tokens, 875 output tokens,
one web-search call, and an estimated US$0.0136998. The honest-unknown Company
case and both Strategy calls remain untouched. The replacement check now calls
the exact production grounding function, retaining its source, scope, content,
and personal-data validation.

The reviewed resolution again has exactly four sequential calls: a new
versioned replacement for public Company grounding, the untouched honest-unknown
Company case, Strategy generation, and Strategy agent response. It reserves the
first failed Company's unknown usage at US$2.1472, both cohorts' observed usage
at US$0.0145288, the four direct calls at US$5.621504, and all six A15 logical
jobs at US$33.8540544. The US$41.6372872 worst case remains below the renewed
US$45 H3 cap.

After the grounding fix and resolution tooling are committed and their checks
pass, keep consumers stopped and run exactly:

```sh
pnpm local:ai:canary -- resolve --confirm-reviewed-a14-resolution "$(git rev-parse HEAD)" workspace-owner workflows-openai-project
```

Resolution preflight requires the continuation evidence file to match its fixed
SHA-256 digest. It writes
`docs/LOCAL_AI_ACCOUNT_CANARY_RESOLUTION_EVIDENCE.json` before the replacement
request and cannot replay either completed Role call or either prior public
Company request.

The resolution passed both Company cases through the production grounding
contract. The public case reported 13,286 input tokens, 822 output tokens and
one web-search call; honest unknown reported 8,920 input tokens, 185 output
tokens and one web-search call. Strategy generation then returned provider
output that passed OpenAI's structural schema but failed the application input
contract, so the cohort stopped before the Strategy agent call. The immutable
resolution report records US$0.0453716 of estimated usage and retains no raw
provider output.

Review found that Strategy generation applied the canonical persisted-output
schema before the domain normalizer. The provider schema cannot require the
same canonical grounding-entry order, while the existing domain normalizer
already validates exact coverage, unique sources, Brain-only lineage and every
content invariant before emitting that order. The application and canary now
share this production normalization boundary; invalid content or lineage still
fails closed.

All four A14 capability requests now have passing account evidence.

### Bounded local Sourcing canary

`pnpm local:sourcing:canary -- preview` is the provider-free view of the
fixed sixteen-case cohort (F14's eight cases plus S7's eight checklist
reference cases) and its two independent reservations. Like
`pnpm local:ai:canary -- preview`, it makes no network, database or
credential access even when a credential is configured; it prints the cohort,
the pinned prompt hashes, and the worst-case Crustdata credit and OpenAI USD
reservation against their fixed 185-credit and US$15 caps (180.15 credits and
US$12.58 at the dated prices, which include one repair round per chat turn).
Each of the three 30-credit scan runs reserves its cap plus one page's price,
which is why the credit cap moved from 150 to 185. Routine setup,
checks, integration tests, browser tests and CI never invoke the paid
`execute` form.

The reviewed live cohort drives `runSourcingChatTurn` through seven synthetic
chat-turn cases (one expecting at most the free `resolve`/`explore_values`
lookups, six each expecting exactly one of `resolve`/`explore_values`/`find_companies`/`web_search`/`preview_people`,
plus a `preview_people` case that must recover from a zero-match remark) and
one `run_100_with_judgement` case driving `runSourcingRun` and four
`runSourcingJudgementBatchWithRetries` batches over a fixed, hand-written
100-row spec. S7 adds eight dependent cases that drive the plan's two
reference requests through the checklist engine with the production tool set
(including `estimate_checklist`): for SF engineers a question-bundle turn, an
answered turn, a paged scan through the real `runSourcingScanPage` and a
zero-provider-call rescore; for NYC SDRs a turn, a paged scan, a Find more
continuation of that scan and a judgement pass over the lineage tip's
survivors. Every scan run, the continuation included, is held to its own
30-credit run cap.

The NYC reference scan does not reach twenty matches in one run: attempt 4
found 9 matches and 29 near-misses among 500 scanned people (about 1.8%) and
stopped on the credit cap at 27.36 credits. The product's answer to a pool
whose matches run deeper than one run reaches is Find more, so `nyc_sdr_find_more`
drives it: it mirrors `private.request_sourcing_run`'s continuation branch by
carrying every scan row forward, resuming from the scan's stored `more_available`
provider cursor at its pool date, sharing the company-facts cache and starting a
fresh 30-credit cap and ten-page budget, through the same real page loop. Its
target is the lineage-wide count, as the web action's is, and its credits,
pages and scanned people are its own; only the band counts cover the carried
rows. It is eligible only when the scan stopped on `target_reached`,
`credit_cap` or `page_cap` with a real cursor; otherwise, or when the scan's
matches already meet the target, it makes no provider call and records
`notApplicableReason` (`pool_exhausted`, `no_cursor` or `target_already_met`),
which does not stop the cohort, though the twenty-match criterion is then unmet
unless the scan itself reached it. `nyc_sdr_judgement` judges the lineage tip:
the continuation's rows when it ran, otherwise the scan's. The judge and turns are priced at `gpt-6-sol`'s
dated rate. Every paid Crust call is gated by the canary's own
conservative per-call credit ledger immediately in front of the provider
port. The cohort stops at the first case that fails on a provider, credential,
rate or timeout error, fails a scan, rescore or judgement, throws, or returns
usage or credits beyond its pinned bound. A chat turn the application refused as
`sourcing_chat_output_invalid` is recorded as a finding and the cohort continues,
so one miss cannot cost an authorized run its remaining measurements. Which tool
the model chose (a case's expected tool, or for a chat turn expecting none, a
paid tool where only the free `resolve` and `explore_values` lookups are
expected) is recorded per case as `toolExpectationMet` and never fails a case
or the run. Every turn case also records the application's own closed,
content-free failure detail beside `errorCategory`: `errorCode`,
`failureReason`, up to ten `failureIssues` of `{code, path}` (a schema field
path and a zod or compiler code, never a value; for a checklist spec, the
checklist schema's own rules rather than one `invalid_union`) and
`ungroundedCompanyIdCount` (a count, never the ids), plus `specKind`,
`questionCount`, `definitionRequirement` and `repairRoundUsed` (whether the chat
adapter spent its one bounded repair round). A rejected turn reports the token
usage its responses carried. A case that depends on a finding is recorded as
`skipped` with `skipReason: dependency_failed`: nothing is dispatched and its
usage is zero. The report is `passed` only when every case ran without an error
or a skip, inside its bounds and meeting its own outcome acceptance: a completed
turn (a saved spec or a question bundle), a NYC scan that stops on a named
reason within 30 credits, at least twenty matches across the NYC lineage (scan
plus Find more, each run within its own 30 credits), at least one match for the
SF scan within 30 credits, a rescore with no credit and no provider call, and
every judgement survivor judged. The answer
policy settles the growth window per request: NYC "today" (the reference method
of the plan's section 5.3), SF "while there".

**Four owner-approved live attempts have run; all failed.** The first, on
2026-09-29, stopped at its first case, `simple_turn`, after 1.9 seconds: OpenAI
strict Structured Outputs rejected the chat prompt's output schema
(`400 invalid_json_schema`), so it spent zero tokens and zero Crust credits.
`docs/LOCAL_SOURCING_CANARY_EVIDENCE.json` records it verbatim and, because
`execute` treats an existing evidence file as its one-shot guard, `execute` can
no longer run. The cause was the nullable `values` and `companyIds` arrays in
the checklist rule definition, written as `type: ["array", "null"]`; it dates
from prompt v9 (S1) and affected every version through v12 and the
`estimate_checklist` tool's parameters. `main` (prompt v8) was never affected,
because the checklist stack is unmerged. Prompt v13 (migration
`20261001010000`) carries the corrected schema, which a unit test now guards.

The second attempt (the `continue` phase, 2026-09-29) got past the schema. `simple_turn` completed live in 24.4 seconds on 37,251 input and 1,208 output tokens, about US$0.087 at `gpt-6-sol`'s dated rate, over three model rounds and five free lookups (one `resolve`, four `explore_values`); it was recorded as not accepted only because its expectation was then that no tool would run, which prompts v12 and v13 make the wrong expectation. `vague_resolve` then failed as `invalid_output` (a `sourcing_chat_output_invalid` turn) after 9.8 seconds and one `resolve` call, and that stopped the cohort. The evidence recorded only the coarse category, so the reason is unknown; the canary now records the application's closed failure detail beside it. No Crust credit was spent and no later case ran. Its file,
`docs/LOCAL_SOURCING_CANARY_CONTINUATION_EVIDENCE.json` (SHA-256
`4a5e4e0e4aa8ef5f7c83b0d2b9609898ce7235379946880be5b61603f1e0fe98`), is
committed verbatim.

The third attempt (`attempt 3`, 2026-09-29, commit `49c7f43a9`) ran the whole
cohort for the first time: 15 cases, about US$0.81 (two rejected turns' usage
was not recorded, so slightly more) and 32.93 Crust credits. Its file,
`docs/LOCAL_SOURCING_CANARY_ATTEMPT_3_EVIDENCE.json` (SHA-256
`23d986f72d827248d0e035f237761e07f4a8956f904e380cf6cafd3a3e022027`), is committed
verbatim. `run_100_with_judgement` judged all 100 profiles in 47 seconds for
US$0.20 and 3 credits; `nyc_sdr_turn` saved a checklist with an
employer-definition requirement and `nyc_sdr_judgement` judged its 11
survivors. The NYC scan, however, found 3 matches instead of 20: it stopped on
`credit_cap` after one page with 26.93 of 29.93 credits spent on company facts
(3 match, 8 near-miss, 89 hidden of 100 scanned), because company facts and
history were fetched for every row, including people already failing person-fact
requirements. `vague_resolve` returned a checklist with an empty search pool and
`sf_engineers_questions_turn` an answer only a `superRefine` rule refused (its
`invalid_union` hid which), so both were rejected and the three dependent SF
cases were skipped; three tool-choice expectations predate the company-class
definitions. The changes made in response, none yet run live: company facts
only for rows a definition can still decide, with history held to the budget
left after every further page's search; prompt v14 (migration `20261001020000`)
and a checklist JSON schema requiring a non-empty pool; the checklist schema's
own issues named on a rejection; one bounded repair round in the chat adapter;
tool choice recorded as a finding; outcome acceptance; per-case growth answers;
a per-turn request bound of five plus the repair round; and the `rehearse` mode
below.

The fourth attempt (`attempt 4`, 2026-09-29, commit `47ba97146`) recorded
`failed`: every case ran, and all but two were accepted. The SF scan reached 25
matches in 22.14 credits and the rescore made no provider call. The NYC scan
found 9 matches and 29 near-misses in 500 scanned people over five pages and
27.36 credits (15 people search, 12.36 company facts), stopping on `credit_cap`;
and `sf_engineers_questions_turn` was not accepted. Its file,
`docs/LOCAL_SOURCING_CANARY_ATTEMPT_4_EVIDENCE.json` (SHA-256
`4be5f53a111d2a4eefb9fdcc4d9ec84f1d7a7e1e2824bd692b75fb8cce098b2f`), is
committed verbatim. The change made in response is the `nyc_sdr_find_more`
case above.

The fifth attempt (`attempt 5`, 2026-09-29, commit `f711873ac`) is the final
S7 measurement: 16 cases, about US$1.14 and 38.58 credits, 14 accepted. The SF
scan reached 26 matches in 23.34 credits, the rescore made no provider call and
every judgement survivor was judged; the NYC scan's pool exhausted after 297
people with 3 matches, so `nyc_sdr_find_more` was not applicable, and
`sf_engineers_questions_turn` drafted a checklist instead of asking. Its file,
`docs/LOCAL_SOURCING_CANARY_ATTEMPT_5_EVIDENCE.json` (SHA-256
`b1ae2ca002b3d365eca964cee3e0303197c07eaff4c6eb0e29120bb5eefa4f70`), is
committed verbatim; the per-case table is in `docs/plans/smart-sourcing-search.md`
section 19.

A new run needs a separate, explicit owner go-ahead reviewing the
`preview` output's exact reservation figures immediately beforehand -- the same
H2/H3/H4 review the AI account canary above requires. `execute` (attempt 1),
`continue --confirm-reviewed-s7-continuation` (attempt 2) and attempts 3 to 5
are spent and stay as they are. Every later retry is one attempt chain:

```sh
pnpm local:sourcing:canary -- attempt --confirm-reviewed-s7-attempt <N> <predecessor-sha256> "$(git rev-parse HEAD)" workspace-owner workflows-openai-project
```

`N` is three or more (attempt 5 is spent, so the next is 6). Attempt `N` re-runs the full sixteen-case cohort under the
same caps and reservation and writes
`docs/LOCAL_SOURCING_CANARY_ATTEMPT_<N>_EVIDENCE.json` (format
`local-sourcing-canary-attempt-v1`, carrying `attempt: N` and
`predecessorEvidence` with the predecessor's path and the SHA-256 the operator
typed); that file's existence is the attempt's own one-shot guard. The
predecessor of attempt 3 is the continuation file above and the predecessor of
attempt `N` (from 4) is attempt `N-1`'s file. The operator reviews the
predecessor's evidence and pins its hash: preflight blocks unless that file is
present, is a regular single-link non-symlink file within the size cap, hashes
to exactly the given SHA-256, parses in the expected format (naming attempt
`N-1` for an attempt file) and records status `failed`. The next (attempt-6) form is
`pnpm local:sourcing:canary -- attempt --confirm-reviewed-s7-attempt 6
b1ae2ca002b3d365eca964cee3e0303197c07eaff4c6eb0e29120bb5eefa4f70 <commit>
workspace-owner workflows-openai-project`. A `running` predecessor (a crashed
attempt) never authorizes the next one.

To iterate before spending an attempt, `rehearse` runs named cases (and
everything they depend on, in cohort order) under the same caps and ledgers on
any clean commit, with no one-shot guard and no predecessor, and writes a
metadata-only report to a scratch file it replaces on every write:

```sh
pnpm local:sourcing:canary -- rehearse --cases nyc_sdr_find_more --out .canary-rehearsal/nyc.json workspace-owner workflows-openai-project
```

`--out` must be a `.json` file outside `docs/` (checked again on real paths, so
a symlink cannot reach it); `.canary-rehearsal/` is ignored by Git. A rehearsal
still needs the target stack, an empty sourcing backlog, the active prompts and
both credentials, and spends real provider budget: it needs the same explicit
go-ahead, and its report (`local-sourcing-canary-rehearsal-v1`) is never
evidence.

Preflight rejects a different commit, tracked source edits, wrong topology,
running consumers, prompt/hash drift, a non-empty sourcing job/outbox
backlog, a missing credential, prior evidence for the phase, a continuation or
attempt whose predecessor is missing, altered, of another format or not
`failed`, or insufficient budget in either reservation before dispatch. `pnpm local:sourcing:latency` is a
separate, always-safe, provider-free, read-only report: it prints queue
delay for recent sourcing jobs on the local stack from timestamps alone
(dispatcher publish, Inngest pickup, and work duration) at the median and 95th
percentile, split by checklist and legacy strategy, including the scan and
rescore jobs, and then times the Sourcing tab's workspace and results-page reads
against the newest completed checklist run (it says so when the stack has none).
It reads never message, filter or profile content, and is unrelated to the paid
canary above.

`pnpm dev` starts web, workflows, and the Inngest Dev Server together after
regenerating the database client. Before the web process starts, it synchronizes
the optional private local Member configuration described below. One interrupt
stops all three processes.

## Current local ports

| Service             | URL/port                 |
| ------------------- | ------------------------ |
| Next.js web         | <http://127.0.0.1:3000>  |
| Supabase API        | <http://127.0.0.1:54321> |
| Supabase PostgreSQL | `127.0.0.1:54322`        |
| Supabase Studio     | <http://127.0.0.1:54323> |
| Supabase Inbucket   | <http://127.0.0.1:54324> |

The workflow/Inngest runtime uses these additional ports:

| Service                   | URL/port                |
| ------------------------- | ----------------------- |
| Next.js workflows         | <http://127.0.0.1:3001> |
| Inngest Dev Server UI/API | <http://127.0.0.1:8288> |

The current Supabase and workflow/Inngest ports are checked into configuration.
The apps and primary Inngest HTTP server bind to loopback. The upstream CLI also
opens wildcard Connect listeners on ports 8289, 50052, and 50053 that this
fake-only scaffold does not use or populate with provider credentials. Change either set in
one reviewed repository-wide pass if a collision exists; do not document
per-developer alternatives as the default.

The Slack handoff's separately provisioned acceptance rig is an explicit
exception for working alongside an already-running local stack. Checked runtime
configuration admits only its named loopback ports: web 3100, workflows 3103,
Supabase API 55921, database 55922 (or the migration rehearsal on 55832), and
Inngest 8388. It does not change the root lifecycle commands or their fixed
ports. Do not run those commands against another session's stack; use the
[Slack handoff](./plans/slack/HANDOFF.md) for the isolated rig's current state,
provisioning evidence and provider permissions. A synthetic UI-only run can use
Auth on 55921 and app data on 55832 with a matching synthetic Auth-user/Member binding and no
running worker; that is screenshot preparation, not provider acceptance.

## Current root command contract

The table records the implemented root command contract, including the local
Auth foundation commands. Later product features add provider, webhook, browser
Auth, and business-integration commands only when those capabilities exist.

| Command                                                         | Purpose                                                                                        |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `pnpm local:setup`                                              | initialize/reset generic local services and deployable environment files                       |
| `pnpm local:health`                                             | verify topology and actual web/worker database access without mutation                         |
| `pnpm local:ai:status`                                          | inspect content-free local AI readiness and aggregate backlog without mutation                 |
| `pnpm local:sourcing:latency`                                   | read-only queue-delay report for recent sourcing jobs; identifiers and durations only          |
| `pnpm local:ai:configure`                                       | privately update only the workflows OpenAI credential without starting work                    |
| `pnpm local:members:configure`                                  | privately record exactly three local Google operator emails once per worktree                  |
| `pnpm local:members:require-empty`                              | fail closed unless the local database has zero active Members                                  |
| `pnpm local:members:sync`                                       | ensure the three configured emails are active local Members                                    |
| `pnpm dev`                                                      | run web, workflows, and local Inngest together                                                 |
| `pnpm dev:web`                                                  | run only `apps/web` on 3000                                                                    |
| `pnpm dev:workflows`                                            | run only `apps/workflows` on 3001 with `INNGEST_DEV=1`                                         |
| `pnpm dev:inngest`                                              | run pinned Inngest Dev Server against `http://127.0.0.1:3001/api/inngest`                      |
| `pnpm supabase:start`                                           | start checked-in local Supabase stack                                                          |
| `pnpm supabase:stop`                                            | stop local stack and release its Docker network without deleting volumes                       |
| `pnpm supabase:status`                                          | print local service status; never print secrets in CI logs                                     |
| `pnpm db:migration:new -- <name>`                               | create timestamped Supabase SQL migration                                                      |
| `pnpm db:reset`                                                 | destroy/recreate the local DB from migrations and ordered seed files; provisions no login role |
| `pnpm db:test`                                                  | run foundation and dormant V1 pgTAP migration, structure, RLS, grant, and invariant contracts  |
| `pnpm db:drift`                                                 | compare migrations, live local schema, and Prisma projection                                   |
| `pnpm test:auth-foundation`                                     | race Member binds and final-Member revokes; prove continuing access denial                     |
| `pnpm test:worker-foundation`                                   | drain synthetic outbox rows and raise operator tasks as the worker login; refuse the web login |
| `pnpm members:bootstrap --email <email> --environment <target>` | initialize the sole first Member through the owner-only protected command                      |
| `pnpm db:hosted:provision -- staging`                           | provision and verify the external generic staging database                                     |
| `pnpm db:validate`                                              | validate the checked Prisma projection without database credentials                            |
| `pnpm db:generate`                                              | validate and generate Prisma client                                                            |
| `pnpm db:generate:check`                                        | regenerate the ignored client twice and verify byte-for-byte determinism                       |
| `pnpm lint:migration-authority`                                 | reject Prisma migration artifacts and executable Prisma write/introspection paths              |
| `pnpm lint:pg-catalog-names`                                    | reject a `pg_catalog.<name>` no checked, executed SQL has already proven                       |
| `pnpm test`                                                     | all fast unit/component tests                                                                  |
| `pnpm test:integration`                                         | build web and workflows, then worker readiness, Inngest registry and canary; needs fresh setup |
| `pnpm backup:recovery:smoke`                                    | create a classified local archive and prove isolated recovery and cleanup                      |
| `pnpm test:e2e`                                                 | production and development Playwright suites                                                   |
| `pnpm check`                                                    | Prisma generation, formatting, lint, dependency rules, types, tests, builds                    |
| `pnpm check:database:core`                                      | Blocking Database workflow's stateful local sequence on a disposable stack                     |
| `pnpm check:foundation`                                         | `check`, then the full nightly/manual Regression database sequence                             |

Implemented commands are non-interactive in CI. Local database commands are
bound to the repository's fixed loopback target and accept no caller-supplied
database URL. The hosted provisioning command is the release-only exception: it
requires vendor authentication and protected values and is excluded from local
setup, pull-request CI, and clean-clone acceptance.

## Current local environment generation

The root `.env.example` is already committed with safe localhost and explicit
fake values. The setup command validates deployable-specific projections and
writes only the variables permitted for the existing deployable. No example may
contain a plausible token-shaped value.

The setup process writes these files only when they are absent and uses mode
`0600` at creation:

```text
.env.local                       # root web/worker orchestration projection
apps/web/.env.local              # web-approved variables
apps/workflows/.env.local        # worker-approved variables
```

All three remain ignored and existing developer files are preserved. The root
file supports repository-level orchestration. The web file never receives the
worker database URL, and the workflow file never receives the web database URL.
`.env.example` is a reference contract, not input copied by
the setup command. Existing files are preserved byte-for-byte and are not
validated or refreshed; intentionally remove the exact ignored file before
rerunning setup when regeneration is required. Checkouts set up before
`INTERNAL_SERVICE_TOKEN` became required (web also needs
`WORKFLOWS_INTERNAL_BASE_URL`) must delete all three `.env.local` files and
rerun `pnpm local:setup`; until then both apps refuse to start with a config
validation error naming the missing variable. Each app's config schema rejects
a variable that belongs exclusively to the other deployment when `APP_ENV` is
hosted; local files may contain shared fake values only when the test harness
needs them.

## Feature-owned local authentication contract

The Auth admission foundation registers the local Before User Created hook and
enables hook-controlled new-user admission. The local email setting is enabled
only so the browser fixture can obtain a password grant for an
owner-SQL-created synthetic user; a loopback public-key HTTP probe proves that
random password signup is denied by the mandatory Google-only hook and leaves no
matching Auth user or identity. SMS, phone, and anonymous signup remain disabled.
It seeds no Auth user or Member and configures no Google client.
`pnpm members:bootstrap` requires an explicit target and owner `DIRECT_URL`;
hosted targets also require a matching `SUPABASE_PROJECT_REF`, and its production
preflight accepts only GitHub metadata and the fixed environment marker expected
from a future protected manual workflow. No production bootstrap workflow is
checked or active on this stack layer.

Manual Google OAuth development may instead use the strictly local three-Member
configuration. `pnpm local:members:configure` prompts interactively for exactly
three distinct normalized Google emails, so the addresses do not enter shell
history or process arguments. It stores them in the fixed ignored
`.provena-local-members.json` file with mode `0600`. The file is local personal
data and must never be force-added, copied into an environment projection, or
uploaded as a test artifact. Configuration immediately attempts the same local
sync. If that attempt fails after the file is saved, the fixed command output
directs the operator to retry with `pnpm local:members:sync` or `pnpm dev`.

`pnpm dev` and `pnpm dev:web` run `pnpm local:members:sync` before starting the
web app. The sync accepts no target, URL, or environment argument; it acquires
the repository's local lifecycle lock, verifies the exact worktree-owned
Supabase topology, and connects only to the fixed loopback owner database. In
one transaction it creates or reactivates the configured Members, leaves every
other Member unchanged, preserves already-active Auth bindings, and writes only
status transitions to system Audit Events. Repeated development starts are
no-ops once all three are active.

Migrations and seeds remain empty of real operators. Database and browser test
commands do not invoke the sync because the Auth foundation and final-Member
tests require their controlled empty/synthetic starting state. Instead,
`pnpm db:test`, `pnpm test:auth-foundation`, and `pnpm test:e2e` run a read-only,
PII-free preflight that refuses to start while any active Member remains. Run
`pnpm local:setup` immediately before those lanes; this prevents configured
addresses from reaching Settings assertions, screenshots, traces, or reports.
The serialized Playwright Auth worker repeats the empty-Member check after it
acquires the local lifecycle lock and holds that lock until its synthetic
fixtures are cleaned up. Direct web-package E2E invocations therefore retain the
same boundary, and a concurrent development sync cannot race between the root
preflight and browser setup.
`pnpm local:setup`, `pnpm db:reset`, and `pnpm check:foundation` may temporarily
clear the local allowlist; the next `pnpm dev` or `pnpm dev:web` restores all
three. Restart the web command after resetting an already-running database.

The guarded app keeps automated tests independent of Google. Its Playwright-only
fixture proves the exact loopback Supabase topology, creates a random verified
Google-shaped Auth identity and bound active Member through local owner SQL,
obtains a local password-grant session, and passes SSR cookies only in process
memory. Before exposing that fixture, the same serialized local runtime attempts
a random public email signup through the public key and verifies both the hook's
`403` denial and zero matching Auth users or identities. It removes the exact
rows in `finally`, disables traces, writes no Auth storage state, and is never
imported by the application runtime. This exception changes no hosted provider
setting.

The Settings browser path uses that same synthetic boundary to list active
Members, add/reactivate and revoke a synthetic email, reject final-Member
revocation, and prove that a revoked current Member is denied on the next guarded
request. Cleanup removes only the exact test Auth, Member, and Audit Event rows.
The tests call neither Google nor a Supabase Auth Admin API.

For manual Google OAuth testing, a developer may configure a Google development OAuth client and local Supabase provider settings in uncommitted environment/config overrides. That optional path must never change committed defaults or use production client credentials.

The checked Auth/Member tests cover:

- valid active allowlisted identity;
- email present but revoked;
- authenticated Google identity absent from allowlist;
- wrong provider/unverified email;
- session bound to a different Member;
- normalized duplicate/reactivation and stale-version behavior;
- concurrent final-active-Member protection; and
- self/current-session revocation with another active Member present.

## Feature-owned fake provider contract

The generic foundation does not implement provider adapters or fakes. When a
provider feature lands, `PROVIDER_MODE=fake` is its only default;
`packages/testkit` must implement the same application ports as the real adapter
and store fixture interaction receipts for assertion.

Every provider fake supports:

- deterministic success;
- delayed success;
- timeout/transient `5xx`;
- `429` with retry time;
- permanent invalid request;
- revoked/expired credential;
- duplicate and out-of-order webhook/poll result;
- reconciliation after a lost callback.

Provider fixtures belong under
`packages/integrations/test/fixtures/<provider>/` when that provider is
implemented. They contain synthetic names/addresses, stable external IDs, a
schema-version note, and the source provider API version. Real captured payloads
are redacted and minimized before commit; raw production payloads are prohibited.

An owning feature may add a path-filtered sandbox command only after its
capability gate is defined. Sandbox tests use only that provider's development
credential, tag every created object with a unique run ID, clean it up, and
never target client Companies or campaigns. No provider sandbox command exists
in the generic foundation.

## Current development loop

1. Bootstrap Supabase and runtime configuration once with `pnpm local:setup`.
2. Start the two apps and local Inngest server with `pnpm dev`.
3. Open the web app, Inngest UI, and Supabase Studio at their fixed local ports.
4. For schema work, create a SQL migration, record its timestamp and explicit
   `minimum_runtime_revision` in `app.schema_revisions`, then run
   `pnpm db:reset`, `pnpm db:test`, `pnpm db:drift`, and `pnpm db:generate`.
5. Run the narrow package tests while editing, then `pnpm check` and
   `pnpm test:e2e` before requesting review.

Additive migrations retain the current compatibility floor. Advancing it is a
contract release and is not performed by the current staging workflow. Do not
work around a failed local migration by editing the local database or revision
rows manually; update migration/seed SQL and reset.

The neutral workflow runtime registers exactly one triggerless infrastructure
canary. `pnpm test:integration` builds the production workflow app before the
smoke starts. It then starts the production workflow app and local Inngest
server, verifies liveness and authenticated worker database readiness,
verifies the registered app/function identity, invokes the canary, and waits
for its exact non-sensitive output. It first refuses any database with an
active Member, because its fixtures activate synthetic prompts that a real
request could pin; run `pnpm local:setup` immediately before it. When a check
refuses, the command prints one content-free line,
`Workflow runtime check failed: check=<name> reason=<reason>`, adding the child
stage and the redacted error class and SQLSTATE when a child lane reports them.
Before shared fixtures, its scoped Sending lane restores a separate disposable
database and exercises the protected shipping path with synthetic provider HTTP.
Lost-Pause recovery waits for the actual two-minute effect lease; it does not
rewrite stored clocks. The lane verifies the exact clone identity before cleanup
and does not contact a sending provider.
`pnpm db:drift` starts Supabase if
needed, holds the shared
lifecycle lock while checking the applied migration state, protected schema
diff, and Prisma projection, then bookends the proof with fresh migration and
database-state reads. Fake adapters, deterministic product seeds, typed
business events, and `job_runs`/inbox/outbox inspection are added only by their
owning full-stack features.

## Testing pyramid and commands

### Changed-surface coverage obligations

The repository commands below are gates, not a substitute for choosing tests
that prove the changed behavior. Apply only the rows touched by a change, and
put each regression at the closest reliable layer. When a contract changes,
update its producers and consumers with their compatibility tests in the same
pull request. Within a selected row, cover only the listed concerns that apply
to the changed behavior and its boundaries.

| Changed surface                                                          | Required focused proof                                                                                                                                   | Usual test layer or lane                                                                       |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Bug fix                                                                  | A regression that fails for the reported behavior before the fix and covers the relevant failure path                                                    | Closest Vitest, pgTAP, fixture-contract, or Playwright layer                                   |
| Pure domain rule                                                         | Success and rejected transitions, policy/time boundaries, invariants, and typed errors                                                                   | Domain Vitest with fixed clocks and deterministic IDs                                          |
| Application command/use case                                             | Authorization and scope, transaction behavior, idempotency/concurrency, outbox intent, and adapter failures                                              | Application Vitest with ports/fakes; database integration where transaction semantics matter   |
| Form, Route Handler, event, provider response, or AI boundary            | Malformed and adversarial input, authentication/authorization, not-found/conflict behavior, schema versions, and safe serialization                      | Runtime-schema unit/route tests plus the owning integration layer                              |
| SQL, role/grant/RLS, protected function, migration, or Prisma repository | Clean replay, least-privilege access, constraints/policies, compatibility ledger, drift, and repository mapping                                          | `pnpm db:reset`, pgTAP, database Vitest, `pnpm db:drift`, and `pnpm db:generate` as applicable |
| Provider adapter or webhook                                              | Versioned redacted fixtures, signature/auth checks, mapping, transient/permanent errors, retry hints, dedupe, and reconciliation; no live calls in PR CI | Integration fixture contracts and feature-owned sandbox smoke only when its gate exists        |
| Inngest function, outbox, or durable background work                     | Event validation, durable step boundaries, retries, cancellation/rechecks, concurrency, idempotency, crash recovery, and PII-free control data           | Workflow Vitest plus the local Inngest/integration lane                                        |
| UI, catalogue copy, design token, or accessibility behavior              | Loading/empty/error/success states, interactions, keyboard/focus/labels/contrast, responsive behavior, and policy tests                                  | Testing Library/Vitest and Playwright/axe for affected critical journeys                       |
| Shared DTO, event, package export, or wire format                        | Producer and consumer validation, backward/forward compatibility where required, serialization, and dependency-boundary enforcement                      | Contract tests, affected package/app tests, dependency lint, and builds                        |
| Configuration, CI, release, backup, or recovery path                     | Missing/invalid input fails closed, dry or isolated success/failure paths, cleanup, observability, and an explicit rollback                              | Script/config unit tests, workflow contract tests, and the applicable protected or local smoke |

Do not add broad end-to-end coverage when a deterministic lower layer proves the
same behavior, but do not replace a critical cross-boundary journey with unit
mocks. A verification-only pull request is acceptable when current evidence
already satisfies the acceptance criteria and the result is recorded.

### Current fast pull-request default

- formatting and ESLint, including dependency/server-only restrictions;
- all package/app `tsc --noEmit` checks and both Next source-transpilation builds;
- domain/application/provider fixture unit tests;
- web component/English-copy-catalogue/colour policy tests;
- both Next.js production builds;
- Playwright routes/accessibility contracts.

### Current neutral workflow runtime lane

- workflow health and authenticated worker-database readiness;
- Inngest SDK registration through the real Next.js route;
- direct execution of the triggerless PII-free infrastructure canary;
- exact app/function/run identity, completion state, and non-sensitive output.

Vitest resolves the marker package `server-only` to a checked-in no-op test stub so server units can run outside Next.js. That alias is not the boundary proof: a dedicated Next.js build fixture intentionally imports a server-only package from a file containing `"use client"`, and CI passes only when that fixture fails with the expected server-to-client import error.

### Current database CI lane

- clean Supabase startup and complete SQL replay;
- local web/worker login provisioning and read-only runtime health checks;
- Auth hook, exact-grant, bind-race, and immediate-revocation checks through the
  real local Auth/database roles;
- outbox claim, lease, publication, dead-letter, and operator-task checks through
  the real worker login, with the web login refused;
- pgTAP foundation, dormant V1, and Auth structure, RLS, grant, invariant, and
  migration tests;
- migration-ledger, live-schema, and Prisma-projection drift verification;
- classified backup creation with a bound synthetic Member plus isolated
  PostgreSQL success/failure recovery and Auth-binding reconciliation;
- a clean working-tree assertion after the complete replay.

The dormant V1 baseline has catalog, ownership, default-deny RLS, grant, and
selected lifecycle-invariant coverage. The Auth foundation adds its hook,
protected-command, grant, concurrency, revocation, and recovery coverage.
Future slices add other behavioral policy/command, Storage, Vault, and end-to-end
tests when those capabilities become live. A reusable
previous-release snapshot upgrade lane is not implemented yet; the current
checked migrations and pgTAP contracts exercise the foundation-to-additive
transition during every clean replay.

### Feature-owned workflow/integration lane

- local Inngest Dev Server or SDK test harness;
- outbox wake/sweep/crash/idempotency scenarios;
- webhook signature/inbox/dedupe/reconciliation fixtures;
- retry/error/concurrency declarations;
- PII/secret event/log/trace rejection.

### Browser lane

Current Playwright tests require no external Auth account. The production suite
creates and removes a test-scoped, Google-shaped local Auth identity and active
Member, carries its HttpOnly SSR cookies only in memory, and covers anonymous,
denied, authenticated, revoked, logout, route/app-shell, theme, and accessibility
contracts. The development suite uses the same synthetic boundary for the
colour book. The web servers use the reserved loopback origins on ports `3100`
and `3101`; no test contacts Google or a hosted Supabase project.

## Test data and time

- Use UUIDs from a deterministic test generator and a fake clock fixed to an explicit UTC instant.
- Test Company/Role time zones and business-day rules separately; do not make tests depend on the developer's timezone.
- Use synthetic `example.com` emails and non-routable provider addresses.
- Never clone production data into local/staging. A bug fixture derived from production must be structurally minimized, anonymized, and reviewed.
- Freeze metric-policy versions in fixtures so denominator changes are deliberate.

## CI parity

Current CI scans the complete Git history for committed secrets before invoking
the same `pnpm check` and `pnpm test:e2e` scripts documented for local use. The
scan redacts findings and permits only fingerprint-specific reviewed fake/example
baselines. A separate database workflow runs on every pull request and push to
`main`. Its separately reported steps run `pnpm local:setup`,
`pnpm local:health`, `pnpm test:auth-foundation`, `pnpm test:worker-foundation`,
`pnpm db:test`, and `pnpm db:drift` against the full local Supabase stack. It
then runs the neutral workflow runtime and isolated backup recovery smokes
before asserting that no tracked or untracked non-ignored input changed.

The database lane pins Docker 29.7.2 because the GitHub-hosted Ubuntu 24.04
image's bundled Docker release is below the repository's supported minimum. It
uses no hosted Supabase account or application/provider secret. The Auth hook,
grant, bind-race, session, revocation, and bound-Member recovery checks use only
synthetic local data; future Storage, Vault, and provider contracts accrue with
the full-stack feature that owns them.

## Troubleshooting

| Symptom                                     | Safe action                                                                                                                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supabase containers fail                    | `pnpm supabase:status`, inspect Docker capacity/ports, then `pnpm supabase:stop` and `pnpm supabase:start`; do not delete unrelated Docker data     |
| Migration reset fails                       | fix the first failing checked-in migration against a clean local stack; never skip it                                                               |
| Prisma drift                                | inspect temporary introspection diff, update migration or reviewed Prisma projection, regenerate                                                    |
| Workflow runtime fails                      | read the `check=` line; for `fresh-local-state` run `pnpm local:setup`, otherwise free ports 3001/8288/8289/50052/50053 and run `pnpm local:health` |
| Playwright Auth setup fails                 | verify ports 3100/3101 and the loopback Supabase topology, run `pnpm local:setup`, then rerun; the fixture cleans only its exact synthetic rows     |
| Unrelated suites fail at once               | run `pnpm local:health`; a bare `pnpm db:reset` leaves the runtime logins unprovisioned, and `pnpm local:setup` restores them                       |
| `supabase:start` reports `failure: network` | Docker refused this worktree's network; see the Docker address pool section below                                                                   |

The last row covers a failure whose shape hides its cause. `pnpm db:reset`
replays migrations and seeds but never provisions the web and worker logins,
because only `pnpm local:setup` does. The schema and reference seed are intact,
yet the web app has no role to connect as: every database-backed server
component fails, the active-Member check cannot run, and no authenticated page
renders. It reads as a broken worktree or mass genuine breakage — Playwright
receiving `/` where it expected `/roles`, the `Roles` heading missing, dozens of
unexpected failures spread across the Auth, Member-settings, and Outreach suites
at once. `pnpm local:health` fails at exactly that moment and passes again after
`pnpm local:setup`, so it is the one-command diagnosis.

Inngest, inbox/outbox, and provider troubleshooting is added with the
implementation that makes those failure modes possible.

### Docker address pool exhaustion

Each worktree derives its own local Supabase project ID from its physical path,
so each one owns a separate `supabase_network_provena-os-*` Docker network.
`pnpm supabase:stop` releases the network it owns, by exact ID, only after it
has proven its own containers absent and only while nothing is attached to it;
volumes are untouched, and a network Docker declines to release is simply
reclaimed by the next stop.

A network left behind by an earlier tool version, an interrupted stop, or a
deleted worktree still consumes one of Docker's predefined address pools. Enough
of them and every Supabase stack on the machine fails to start, because
`docker network create` answers `all predefined address pools have been fully
subnetted`. `pnpm supabase:start` reports that as `failure: network` and names
this section.

Recover in this order, and never with a blanket prune:

1. Run `pnpm supabase:stop` in each idle worktree. That is the guarded path: it
   holds that worktree's lifecycle lock and touches only its own exact network.
2. List what is left with
   `docker network ls --filter name=supabase_network_provena-os- --format '{{.Name}}'`,
   and confirm a candidate is genuinely unused with
   `docker network inspect <name> --format '{{json .Containers}}'`, which must
   print `{}`.
3. Only for a network whose worktree no longer exists, remove that one exact
   name with `docker network rm <name>`. Docker refuses a network that is still
   in use, but it cannot tell you whether another agent's stack is mid-start on
   it, so check that the worktree is really gone first.

There is deliberately no repository command that sweeps every matching network:
a candidate cannot be matched back to a worktree, so it cannot be checked out or
locked, and a stack that has created its network but not yet attached its
containers is indistinguishable from a leak.

Raising Docker's `default-address-pools` in Docker Desktop's Docker Engine
settings (for example a `/16` base split into `/24` subnets) is the durable fix
on a machine that runs many worktrees at once; `docker info` reports the current
value as `DefaultAddressPools`.

## Current clean-clone acceptance

On a supported machine with Docker and no vendor login, the current foundation
is exercised with:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm check:foundation
pnpm local:setup
pnpm test:e2e
pnpm supabase:stop
```

`pnpm check:foundation` runs repository checks and both builds first, then the
full nightly/manual Regression database sequence: bootstrap/health, Auth binding/revocation,
worker outbox dispatch and operator-task access, database replay/tests/drift and
concurrency lanes, a re-provisioned recovery drill, and a re-provisioned
workflow integration run. `scripts/infrastructure/database-workflow.test.ts`
checks the local core script against `.github/workflows/database.yml` and the
full script against `.github/workflows/regression.yml`. The
lanes leave state for one another, which is why the order matters; the final
`pnpm local:setup` gives the browser suite the same clean start. The
clean-clone flow must leave `git status --short` empty, make no external network call except
dependency/container acquisition, send no email/Slack/LinkedIn action, and prove
only generic local services and infrastructure checks. Product workflows are
not an infrastructure acceptance criterion.
