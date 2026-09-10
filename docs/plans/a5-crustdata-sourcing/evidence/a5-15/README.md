# A5-15 acceptance preparation evidence

Branch: `codex/a5-15-account-acceptance`. Immediate base:
`codex/a5-14-workflow-acceptance` at
`8e4d5a4915e856f53d842608d7d3d885ed540f7a`.

Implementation source SHA: `f45fe9bd8dd42adbaf948179f6b508050bac5106`.
[PR #377](https://github.com/provena-eng/provena-os/pull/377) targets the immediate base
above. The initial documentation-only publication head was
`f1da1b5bbb4612b8a0cccac92bfd1ec5960114a2`. Later validation corrections and
exact-head CI/Database results are recorded in the PR, avoiding a commit's own
SHA in its files.

The implementation push queued [CI 34441134125](https://github.com/provena-eng/provena-os/actions/runs/34441134125)
and [Database 34441134128](https://github.com/provena-eng/provena-os/actions/runs/34441134128).
They were pending when this evidence update was prepared. Final-head checks must
pass independently; these queued source-head runs are not reported as success.

## Implemented boundary

M15 makes an executable scoring policy a prerequisite for Search admission,
selects bounded Search and name/company lookup behind a default-off workflows
gate, and makes stored ambiguous-match selection recover without another lookup.
It also retains import billing and uncertain-call evidence, separates proposal
cost reservations from candidate scoring, and permits one explicitly priced,
generation-fenced expansion replacement.

Categorical Strategy preflight uses the authenticated internal route and a closed
autocomplete allowlist. Each action makes at most five calls. A 24-hour cache
does not replace fresh account-grant proof; durable attempt rows preserve late
billing/cooldown after a cache claim is replaced. Suggestions never edit Strategy.

The inactive expansion and feedback V2 prompts pin compact, reviewed strict
Structured Outputs schemas. Their adapters still validate the complete result
against application contracts. Older prompt versions remain immutable.

## Local validation

- Clean setup applied all 90 migrations. Health, Auth/member binding, worker
  access and prompt-lifecycle checks passed.
- `pnpm db:test` passed all 73 files / 3,020 assertions, including M15 policy,
  import-selection, retry and preflight cache/late-billing cases.
- Strategy review and Sourcing Run concurrency passed. Surface concurrency
  passed all five races: identity, Company suppression, contact proof, initial
  event atomicity and override continuation.
- `pnpm db:drift` passed, including repeatable Prisma introspection. The
  `check:foundation` invocation initially stopped at its inventory guard because
  M15 was still untracked; staging that exact migration resolved the guard and
  the standalone drift command passed.
- The compact proposal-schema and adapter suites passed 25 tests, including
  strict-schema compatibility, provider size/depth limits and exact M15 hashes.
- `pnpm check` passed deterministic Prisma generation, repository formatting,
  code/dependency/architecture/environment lint, all TypeScript checks, all
  1,269 script tests and 6,786 package tests, and both production builds. The
  web suite passed all 128 files / 1,836 tests.
- `pnpm backup:recovery:smoke` passed after a fresh `pnpm local:setup`,
  including the expected refusal of an unclassified archive.
- `pnpm test:integration` passed after another fresh local setup. It verified
  the actual local Inngest runtime and completed the extended sourcing browser
  journey in one attempt (4.2-minute test, 4.5-minute browser suite). The journey
  retained the original 300-profile interruption/resume proof and then verified
  one bounded ambiguity lookup, two unselected stored choices, explicit Member
  selection, zero additional lookups, one accepted scoring call and one injected
  lost selected-row acknowledgement recovered from durable state. Expansion,
  feedback review/approval and the second Crust Run request also passed.

The initial browser extensions exposed two fixture mistakes (`csv` instead of
`candidate_csv`, and `fullName` instead of the CSV column `full_name`), both
corrected. A third attempt exposed the Create Role dialog's deferred Company
autofocus racing the test's Role-title fill. The test now waits for that focus
transition, checks the filled title, and bounds navigation to thirty seconds.
The first two attempts had already passed the original 300-profile workflow and
recovery stages; those partial results are not counted as full journey passes.

The legacy sourcing Run browser helper now activates the exact stored scoring
prompt within its fixture scope, persists protected indexed-value checks through
an injected fake, reloads actual preparation and calls the production request
use case. Cleanup restores prompt lifecycle and removes fixture-owned preflight
attempts/cache. Both updated helpers passed ESLint and web TypeScript checks.
Final dependency-cruiser and architecture/migration/schema/catalog/environment
lints also passed after these helper changes.

`pnpm test:e2e` completed successfully: 167 production tests (13.6 minutes),
one development test (15.9 seconds), and 12 publish tests (19.0 seconds),
180 total. The extended sourcing journey passed again in 4.1 minutes. All
updated Run helper cases passed, including changed and no-change feedback.
The final synthetic screenshot was inspected again and remains readable,
without clipping or real candidate data.

## Initial GitHub failure and request synchronization

[Database 34441247381](https://github.com/provena-eng/provena-os/actions/runs/34441247381)
failed at `f1da1b5bbb4612b8a0cccac92bfd1ec5960114a2` after its SQL,
concurrency, drift and backup stages passed. The full journey reached the second
Run request, but the five-second persisted-count poll saw one Run instead of
two. Its captured page still showed the disabled **Requesting…** dialog. This
establishes that the assertion ran while the Server Action remained pending;
it does not establish why that action took longer on this runner. Earlier
journey phases passed, but this CI journey did not complete successfully.

The test now waits for each request dialog to become hidden after its submit,
using the journey's existing thirty-second action bound. The component closes
that dialog on successful request state. The same strict persisted Run count,
new identity and queued-state assertions still follow. No production code,
request retry, fixed sleep, timeout increase or relaxed assertion was added.
The first full check after this test change (`check-7`) failed only when the
existing web catalog-usage scan took 5,465 ms against its 5,000 ms test bound;
all other 8,054 tests and static/type checks passed. With no catalog source,
assertion or timeout changes, the isolated catalog suite passed both tests
(1.82 seconds of test time), and the next complete `pnpm check` (`check-8`)
passed all 8,055 tests, including 128 web files / 1,836 tests, all static/type
checks, deterministic Prisma generation and both builds. The earlier timeout
remains a failed check attempt, not a passing result.

The fresh setup/integration journey and replacement-head GitHub checks remain
pending. The original failed Database run remains retained; its separate CI
workflow was still running when this note was prepared.

## Visual evidence

This protected panel was captured from the passing integration journey before
choosing either synthetic match. The two radio choices, explanation of stored
evidence reuse, repair controls, blocked URL-only row and prior successful CSV
history remain readable without clipping or overlap. No real candidate data is
present.

![Stored import matches before explicit selection](./import-choice-desktop.png)

## Real-account observations and prepared canaries

The selected-workflows observation on 2026-09-10 made exactly two free metadata
requests. See [account acceptance](../../account-acceptance.md) for the dated,
redacted result. No paid Search, import or model request, URL lookup, hosted
activation or outreach was performed.

The following artifacts are offline previews, not execution evidence:

- [Search request](./search-preview.json): at most five profiles, one request,
  estimated ceiling 0.15 Crust credits.
- [Synthetic scoring request](./scoring-preview.json): one bounded production-port
  invocation, fixed sparse professional evidence and exact scoring policy.
- [Name/company import request](./import-preview.json): at most two profiles, one
  request, estimated ceiling 0.06 Crust credits; its default synthetic name is not
  proof of real ambiguity behavior.

The [canary and activation packet](../../canary-and-activation.md) records exact
request checksums, execution guards, maximum usage, redaction/retention, stop
conditions, activation order and recovery controls.

## Publication and acceptance status

The [existing-stack audit](./pr-stack-audit.md) records all A5-01 through A5-14
heads, predecessor bases and successful CI/Database run links. The
[execution ledger](../../execution-status.md) records publication status.

Account isolation is unproved while aggregate token-wide RPM is unreported;
other consumers have not been excluded and the manual harness does not take the
production database gate. This is a technical prerequisite, not an assertion that
user authorization alone is absent. Live Search semantics/billing, actual scoring
and operator-reviewed sparse-cohort
quality, bounded real name/company ambiguity, provider-enforced URL lookup cost
bounds, and the hosted Inngest allowance remain external release blockers. Local
tests and GitHub CI do not establish those facts. A6 candidate decisions and
Engineer B publication/contact/sending remain separately owned.
