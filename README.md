# Provena OS

Internal recruiting operations software with a Slack-native client experience.
The monorepo contains a Next.js web app, a separate workflow app, shared
TypeScript packages, and a local Supabase stack.

## Quick start

### Requirements

- Node.js `24.19.0`
- Corepack and pnpm `11.24.0` (pinned by this repository)
- Docker Desktop or Engine `28.3.3+` with Compose
- At least 8 GiB of memory available to Docker

From the repository root:

```sh
nvm use 24.19.0
corepack enable
pnpm install --frozen-lockfile
pnpm local:setup
pnpm local:health
# Optional once per worktree for manual Google OAuth: enter three operators.
pnpm local:members:configure
pnpm dev
```

`pnpm local:setup` starts local Supabase, rebuilds the local database from
checked migrations and seeds, provisions the web and worker database logins,
and creates ignored `.env.local` files. It resets only local data and does not
need Supabase, Vercel, Inngest, Sentry, AWS, or provider credentials. Existing
`.env.local` files are preserved, so a checkout created before
`INTERNAL_SERVICE_TOKEN` became required must delete the root, `apps/web`, and
`apps/workflows` files and rerun `pnpm local:setup` before the apps will start.

Manual Google OAuth development uses a private, ignored three-address allowlist.
Run `pnpm local:members:configure` once per worktree and enter the exact Google
emails at its prompts. It writes only `.provena-local-members.json` with mode
`0600`; addresses are never placed in Git, command arguments, logs, seeds, or
Audit Event payloads. `pnpm dev` and `pnpm dev:web` then ensure those three local
Members are active before starting the web app. A database reset still
keeps the automated foundation empty, but the next development start restores
the configured allowlist without rerunning bootstrap. Restart the web command if
the database is reset while it is already running.
This configures Member admission only. Each developer must still supply an
uncommitted Google development OAuth client/provider configuration; committed
local defaults intentionally contain no Google client.

### Local services

| Service                   | Address                                   |
| ------------------------- | ----------------------------------------- |
| Web app                   | <http://127.0.0.1:3000>                   |
| Development design system | <http://127.0.0.1:3000/dev/design-system> |
| Workflow app              | <http://127.0.0.1:3001>                   |
| Inngest Dev Server        | <http://127.0.0.1:8288>                   |
| Supabase API              | <http://127.0.0.1:54321>                  |
| PostgreSQL                | `127.0.0.1:54322`                         |
| Supabase Studio           | <http://127.0.0.1:54323>                  |
| Local mail                | <http://127.0.0.1:54324>                  |

After the first setup, the normal development loop is:

```sh
nvm use 24.19.0
pnpm supabase:start
pnpm local:health
pnpm dev
```

Stopping `pnpm dev` leaves Supabase running. Use `pnpm supabase:stop` when you
want to stop it while preserving its Docker volumes. It also releases this
worktree's own Docker network, so running many worktrees does not exhaust
Docker's address pool.

### Live-local Outreach acceptance boundary

The repository contains provider-inert safety primitives for a future three-subject
live-local Publish → Contact Enrichment → Sending exercise. Portable signed
permit claims separate sending setup, contact enrichment, and outreach
execution into short-lived, exact-scope phases. An operator-only PostgreSQL
ledger can snapshot the exact synthetic subjects and hard liability bounds; an
outreach-execution snapshot also pins the exact reviewed Campaign version and
the selected healthy, connected Instantly inbox and mapping. When campaign
mutation is authorized, the signed and stored scope names the closed provider
operations (`create`, `update`, `configureDay`, `activate`, and `pause`) and
gives each a zero-or-one ceiling; the aggregate ceiling is exactly their sum.
The connection
health check and inbox health sync must each be no more than thirty minutes old;
this snapshot gate does not replace an immediate recheck at the eventual effect
boundary.

This is not a runnable provider path. The operator-only ledger can reserve an
exact effect, settle pre-dispatch refusal and retained historical calling
evidence, halt on disputed or over-budget evidence, and append a manual
reconciliation observation. Reserved credit liability remains a conservative
whole-credit ceiling, while actual provider credit evidence is stored as an
exact bounded decimal or explicit unknown; failed and ambiguous dispatched
effects retain that evidence, and unknown or over-budget evidence halts the run.
Mark-calling refuses every operation until a later
integration pins its canonical feature-owned work item, generation, attempt,
provider-effect fence, and shared call gate. Its lifetime counters enforce the signed
operation, recipient, credit, and send-liability ceilings; recipient release and
send liability are linked by exact subject. The ledger grants neither the web
nor worker runtime access, inbox binding still refuses, and no product command
or provider adapter consumes these functions. It cannot place an order, run
paid enrichment, mutate a provider campaign, release a recipient, or send
email. Provider execution still requires separately reviewed runtime
composition and explicit authority. Contact enrichment must additionally bind
exactly one matching acceptance run—never select an arbitrary match with
`LIMIT 1`—or use a unique binding relation before its call edge can open.

### Codex cloud development

The managed Codex runtime tested September 6, 2026 supports the Node/pnpm
toolchain and Chromium, but denies the Docker namespaces and writable cgroups
needed by this app. Use `bash scripts/codex/managed.sh` for both setup and
maintenance after that script is on the default branch. It installs Node
`24.19.0` through nvm (the package dropdown does not offer that exact version),
the repository tools, Vercel, Sentry CLI, AWS CLI v2, and GitHub CLI. It does not
start Supabase or reset data. Unit/static/build checks can run in cloud; full
database and authenticated browser acceptance run in GitHub CI or locally.

For a Docker-capable runtime, use `bash scripts/codex/setup.sh` and
`bash scripts/codex/maintenance.sh`. Setup provisions the disposable stack;
maintenance checks it without resetting data.

Linux containers are supported only when the selected socket belongs to a
`dockerd` process in the caller's network, mount, and PID namespaces. A mounted
host socket or remote Docker endpoint is not a supported replacement. Missing
Docker can be installed in a root-owned disposable Ubuntu 24.04 container; the
platform must still permit nested Docker. Native Linux development VMs can use
their existing Engine. See [Codex cloud setup](./docs/CODEX_CLOUD_ENVIRONMENT.md)
for exact settings, CLI inventory, active-task CI repair, authentication, and
acceptance checks. Installing `gh` does not authenticate it: managed testing
confirmed that the repository connection alone did not grant it Actions access.

## How development works

Features are implemented vertically: domain rules and any required schema
evolution, application use cases, adapters, UI or API routes, background work,
and tests land together. Keep framework code thin and put reusable behavior in
the shared packages.

| Location                | Responsibility                                            |
| ----------------------- | --------------------------------------------------------- |
| `apps/web`              | Pages, components, Server Actions, and web Route Handlers |
| `apps/workflows`        | Inngest registration and durable background functions     |
| `packages/domain`       | Pure business rules and entities                          |
| `packages/application`  | Use cases and ports                                       |
| `packages/contracts`    | Shared DTO and event schemas                              |
| `packages/database`     | Prisma projection and typed repository adapters           |
| `packages/integrations` | Provider-specific adapters and fixtures                   |
| `supabase`              | SQL migrations, seeds, configuration, and pgTAP tests     |

Import workspace code through declared `@provena/*` package exports. Do not
reach into another package's `src` directory or expose server-only database
code to browser modules.

### Database changes

Supabase SQL migrations are the only schema authority. Do not make permanent
schema changes in Supabase Studio, and do not use Prisma migration or `db push`
commands.

```sh
pnpm db:migration:new -- add_feature_name
# Edit the generated file in supabase/migrations/.
git add supabase/migrations/<migration>.sql
pnpm db:reset
pnpm db:test
pnpm db:drift
pnpm db:generate
pnpm typecheck
```

`pnpm db:reset` destroys and recreates only the local database. The checked
migration history precreates the default-deny V1 product relations in `app`;
this gives feature developers a shared physical baseline, and a relation carries
product state only once a feature slice adds the guarded functions and grants
that reach it. The checked Auth and Member administration slices add the
Google-only allowlist hook, protected current-Member lookup and atomic binding,
an audited owner bootstrap command, active-Member listing, audited
add/reactivation and final-Member-safe revocation, and bound-Member recovery
handling. The checked candidate pipeline slice adds the guarded transition
function that is the only way a candidacy changes state, its legal graph
mirrored in `packages/domain`, and the append-only event log every transition
writes. The checked outreach sending slice is the first product persistence:
guarded functions set up a Role's one live sending domain and up to three
mailboxes, each carrying the person it sends as — a required first name, last
name and title — add a second or third mailbox
to a domain the Role already has, correct the person an unsent mailbox sends as
only when the identity the CPL opened is still current,
retire a refused domain and its mailboxes so a different domain can be set up
with the same people, and refuse a launch whose warm-up, client-review or
publication gates are unmet. Publication satisfies Launch only when at least
one membership is email-eligible; the Launch card distinguishes no candidates,
those still finding an email and those without a verified email using protected
whole-campaign counts. Once a campaign is launched the same card reports the
stored campaign state — launched, paused, or stopped because the Role was
archived — and says plainly when no release, send or delivery is recorded.
The protected launch, pause and resume functions, their public Server Actions
and controls, and the matching campaign release consumer and recovery path are
checked. The public controls still fail closed behind the code-level campaign
runtime gate; activating that gate and the independently default-off provider
workers remains an environment-owned release decision. Retiring is refused once
a mailbox has sent and
while the Role's campaign is launched or paused. No mailbox stores a free-text
signature and none is sent to Instantly: Provena composes the closing itself, as
the sender's name over the title and the Company, through the one
`composeSenderClosing` function in `packages/domain`. The sequence preview and
the pure `serializeProviderCampaign` application function use that composer and
share copy resolution. Serialization validates canonical copy and expanded
bounds under conformance tests. `launch-campaign-v1` persists and reconciles
one inactive provider campaign per ready mailbox, including mailboxes that
become ready after Launch, only when the global
`INSTANTLY_PROVIDER_EXECUTION_ENABLED=1` gate, the independent
`SND06_INACTIVE_CAMPAIGN_ENABLED=1` gate, and `INSTANTLY_API_KEY` are all set.
Missing configuration leaves durable launch intent pending rather than failing
it, so an operator can replay the event after enablement. The narrower SND-06
gate does not control domain provisioning or warm-up sync. The last pre-create
transaction locks and rechecks the active Role, current warming-or-ready owned domain,
ready mailbox, exact campaign generation and a healthy global Instantly
connection. If creation may have committed, its exact settlement fence crosses
durable workflow retries and is reconciled before changed admission can fail
the transition or permit another create. A matching durable ambiguous-create
effect can reload its immutable serialization after later warm-up drift, but
only through reconciliation mode; without that exact liability the current
readiness gate still holds the work. `release-sends-v1` is the sole checked
lead-push worker: it recovers unfinished batches before fresh demand, uses the
database-authored request hash and a durable dispatch fence, and admits
permanent or unauthorized provider failure atomically. Lead adoption requires a
complete listing and a unique provider/enrollment identity with a case-insensitive
email match. Incomplete or conflicting evidence stays pending with its debit
retained; recovery lists again without adding the lead again. It composes the provider
adapter only when `INSTANTLY_PROVIDER_EXECUTION_ENABLED=1`,
`SENDING_RELEASE_ENABLED=1`, and `INSTANTLY_API_KEY` are all present; both
exact-`1` gates default off and are not activated by the
checked implementation. No Provena worker directly sends email. The readiness thresholds and Provena's
thirty-a-day per-mailbox cap are stored rows, so moving either is a settings
change. The same row stores the ramp, the sending window and the bounce and
complaint halt thresholds.

The public Launch, Pause and Resume controls use the same exact
`SENDING_RELEASE_ENABLED=1` release decision on the web deployment before they
can append durable control intent. Missing, blank, malformed or unreadable web
configuration leaves the controls disabled and direct Server Action posts
fail closed. That admission does not select a provider adapter: the workflows
deployment must independently satisfy the release and narrower Instantly gates.
Pause/Resume success messages describe recorded requests, not confirmed provider
state; the reviewed-resume dialog directs Members to Sending progress before
treating edited copy as active at Instantly.
The worker's sending-day settlement carries verified provider readback into the
protected database command; configuration and activation cannot advance without
that exact evidence.
Authenticated `/api/ready` reports the resolved web
`sendingReleaseEnabled` boolean, and the staging release checks that it matches
the reviewed GitHub variable both before and after cutover. The checked
production release does not yet forward that web variable; adding and verifying
it there remains an explicit production release prerequisite.

Reviewed Resume appends a remaining-step plan after exact provider update
confirmation. Original publication, release and sent-copy history remain
immutable; added, removed and rescheduled future steps change only the current
plan. Physical send-slot fulfillment is separate from exact historical copy
attribution, so identical copy across versions need not invent a version or
strand completion. Member progress reads this plan and proven positions.
These paths still require the independent provider/release gates and authority.

SND-16 adds the protected Member Sending handoff consumed by Publish. Its
page-scoped reader returns one facet per requested Campaign Membership and a
Role-wide unmatched-reply count even for an empty page. A non-terminal
enrollment wins; otherwise the newest terminal row by `(created_at, id)` is
shown, so reassignment history cannot displace its successor. The projection
keeps mailbox identity, independent holds, pending provider control, reply
attribution and Triage handoff explicit, with unavailable unions instead of
invented state. The companion Roles-home read defines Contacted as the first
confirmed email send and In sequence as a non-terminal enrollment. Publish now
binds these facets to the persisted Members table with its sibling ports through
one read-only repeatable-read database handle. The route preserves unknown state
and multiple holds, shows reply attribution without inventing a Triage
destination, and exposes protected per-enrollment Stop/Resume controls only in
their signed states. A Role-level campaign pause never offers per-member Resume;
mailbox-health rows offer Stop only. Reassign appears only for an exact
mailbox-unusable enrollment and opens an explicit unavailable explanation because
provider continuation from the next unsent step is not proven. The Role Outreach
Launch card now mounts the campaign Pause/Resume controls and the mailbox-health
Resume sends handoff.
Background refresh pauses while copy is dirty or an interaction is in progress;
collapsing a dirty editor preserves the unsaved sequence. Leaving through a
same-tab internal link while the sequence is dirty opens a Stay / Discard
confirmation. Reload and full-document navigation retain the browser's native
warning. Browser Back/Forward within the authenticated workspace retains an
in-memory draft by Member and campaign, including incomplete offsets, refused
body source and the original save version/lock. A stale draft still conflicts.
Save, explicit Discard, logout, Member change and workspace teardown clear it.
Memory holds at most ten drafts of 500,000 serialized characters each; a draft
that cannot fit shows a save-before-leaving warning and never evicts another
dirty draft or restores an outdated snapshot. No draft is kept in browser
storage. This does not provide a universal history before-leave warning or
retention across a full reload; the editor does not rewrite browser history. Local launch is shown as recorded in
Provena, not provider Live. Provider-state labels require current
generation evidence, and archived Roles retain read-only stop progress.
Its independently failing mailbox-health block shows actual-day allowance,
ramp, release, send and carry-over truth, complete-or-unknown seven-day and
all-time bounce evidence, both stored thresholds, explicit complaint
unavailability and the evidence timestamp.

That Launch card reads provider progress through the protected
`private.load_campaign_sending_state` projection. It shows one row per current
provider campaign, keeps joining or warming setup mailboxes visible before a
provider campaign exists, and treats generation, serialized version and the
database-observed authorization window as independent evidence. Unknown,
ambiguous, failed, missing and health-halted states never become Live by
inference. The release runtime gate remains checked default-off, so controls
stay visibly unavailable until the reviewed runtime is deployed.

Protected commands persist exact Role-and-enrollment-bound, mailbox-scoped Stop
and Resume intent. A crafted Role route cannot authorize or refresh a control
for another Role. The same full facet carries a persisted whole-Role Not sending
reason when the global provider is disconnected or every live mailbox is halted;
the Members page never infers that state from its current page. Resume
is available only for an enrollment paused by an unusable mailbox and is not
projected successful until current provider readback settles it. Resume sends is
mailbox-wide: it clears only the health cause, never campaign, reply, suppression
or unrelated holds, and preserves today's spent allowance. For a launched Role
it appends one scoped provider resume plus per-enrollment resume intent; each
enrollment becomes active only after its own exact provider-confirmed readback.
For a paused Role it clears the health cause without provider activation or
immediate per-enrollment resume intent; a later successful campaign Resume
appends those deferred lead-resume intents. Reassign validates the selected
same-Role mailbox against the canonical warm-up floor and healthy global
connection before exposing its guarded refusal contract and accessible dialog,
but remains disabled until provider continuation from the next unsent step is
proven; no fallback or successor enrollment is assumed.

The worker-only mailbox-health evaluator requires complete evidence for each of
the trailing seven calendar days plus the stored minimum-send threshold. A
measured bounce-rate breach stores the halt, adds health holds without replacing
other causes, appends affected lead-stop intents when a provider campaign is
known, and appends a pause intent for that mailbox's provider campaign only. A
missing provider campaign cannot erase the local halt, holds, paused enrollment
truth or operator work. Resume durably acknowledges the exact seven-day evidence
hash so the unchanged window cannot immediately halt again; changed evidence is
evaluated normally. A durable cursor rotates the bounded scan beyond its first
page and omits already halted mailboxes. If evaluation races a dispatched
Resume, it durably owes and appends a compensating Stop after that exact Resume
settles; it supersedes an undispatched Resume before appending the health Stop.
Evaluator and every worker claim, dispatch, retryable release, failure and
settlement path lock the provider campaign before an enrollment, so these
overlaps wait instead of forming a deadlock cycle. Enrollment Resume locks and
rechecks the global connection between provider and inbox locks before it clears
the causal hold, so concurrent revocation wins honestly.
Permanent Resume failure restores the exact causal hold, and a later health
generation can create a new Resume after an earlier generation completed.
Complaint measurements remain
explicitly unavailable until an attributable provider signal is proven, never
reported as 0.0%. The mailbox projection exposes today's ledger, allowance,
ramp, seven-day completeness, threshold and halt evidence. The Settings
connection summary additionally reads stored webhook state and the global
unmatched-reply count. These durable commands do not remove the independent
default-off provider/runtime gates and do not by themselves activate sending.

A Role's campaign sequence persists. A version holds two or three steps, the
first on day 0, offsets strictly increasing to at most day 14, `position` the
rank by day offset, and a subject on the first step alone; a deferrable
constraint trigger judges the finished set at commit. `private.save_campaign_sequence`
appends one immutable version and repoints the campaign, which is what clears
the client-review pointer. A save whose content hash matches the current version
writes nothing, a replayed idempotency key answers with the version it wrote, a
stale pointer is a conflict, and a launched campaign is refused. It re-checks
that the Role Brain is approved, contacts no provider and appends no outbox row.
The Sequence card on the Role Outreach tab reads the stored sequence and, once
the Role Brain is approved and the campaign is not launched, is the editor: an
active Member starts with three steps on days 0, 3 and 7, may keep two or three,
and every material save appends a version. A human edit preserves the exact
Role Brain, Company Brain and job-description source pointers carried by the
copy it edits; the card exposes those version numbers and warns, without
rewriting copy, when any source has moved on. The body is a hand-built
`contenteditable`; the stored copy
crosses as the sanitiser's document model and is rendered as elements, because
this deployable may neither inject nor parse markup. Its toolbar inserts a
link, a bullet list, and — when `private.load_campaign_sequence` carries them —
the Role's job description address and the Company's website. Each of those two
is one click, is resolved against the copy policy before it is offered, and is
absent rather than empty when the Role or the Company has no such address. The server sanitiser is the
authority on what may be stored, and its refusals name the step and the offending
token against the field at fault. The card's history sheet lists the newest 50
versions through `private.load_campaign_sequence_versions`; a protected exact
version read keeps any older immutable identifier readable and restorable
without widening authorization. Restoring appends a version whose origin is
`restored` and whose `restored_from_version_id` names its source, written
through the same `save_campaign_sequence`, so the earlier versions stand where
they are and the client-review pointer is cleared as it is by any other save.
The confirmation says both before anything is written.

The client-review tick is live. An active Member attests an exact version
through `private.set_campaign_client_review`, and the Launch card's
client-review row turns green because the reviewed pointer equals the current
one. Nothing clears the tick when copy changes: a save appends a version, the
pointer stops matching, and the gate shuts by arithmetic. Ticking again over
edited copy opens a dialog first, showing an inline diff of the changed lines
against the version the client last saw — computed in `packages/domain` from
the typed step model, never stored, and deliberately not classified as trivial
or significant, because whether a change is worth another call is the CPL's
judgement. A launched campaign carries one action, `private.pause_campaign`, on the
Sequence card and on the Launch card, and reads "Paused to edit — nothing is
sending" on both once it is stopped; the Launch card resumes it again through
`private.resume_campaign` with no save and no tick. Saving while
paused is an ordinary save. The combined Save, mark reviewed & resume action
opens that same diff against the exact reviewed version before either write,
including proposed unsaved changes. Cancel writes nothing, and confirmation
submits the captured copy and original save lock. Only a successful save can
resume, using the exact version and lock returned by that save; a later Resume
refusal is shown separately from the saved copy. `private.resume_campaign` then moves the status,
the launched version and the three review columns in one write, which is the
only ordering the launch/review constraint permits. Nothing sends, so pausing
stops nothing that was running.

Beside the editor, the Sequence card previews each step as it will arrive.
The stored or unsaved body is resolved against the closed variable registry and
mapped from the sanitiser's document model to elements; a picker across the
Role's mailboxes changes the From line, `{sender_first_name}` and the composed
closing and nothing else, because one body serves every mailbox. The closing
comes from `composeSenderClosing` and renders as two greyed lines labelled as
composed by Provena, so a signature typed into the body reads as an obvious
duplicate. A Role with no mailbox yet previews against a labelled placeholder
sender, the candidate first name is a fixed obviously-sample value, the
follow-ups show the `Re:` subject they will inherit for display only, and the
preview is marked as showing unsaved copy while the editor is dirty. Nothing
here sends, and `Re:` is composed for display rather than implemented.

An agent drafts that sequence, and a redraft carries its reason. Asking writes
the draft, the AI run, the job run and one outbox row in one transaction and
contacts no provider; a redraft is refused without a complaint, which is a
closed set of chips, free text, or both, stored as a `copy_redraft` feedback row
against the exact version and step it is about. The complaint never travels in
the event: `draft-campaign-copy-v1` reloads it and every source inside the
claim, then makes one OpenAI Responses request with strict Structured Outputs,
`store: false`, no SDK retry, a thirty-second deadline and no tools. The result
goes through the same sanitiser and policy a manual save uses, and output the
schema rejects or grounding refuses persists no version. The worker holds an
exact two-minute claim lease;
completion and failure require that claim token, and an expired attempt can be
recovered without letting the older token settle it. Role Brain approval, draft
requests and first human saves serialize per Role. The request idempotency
identity includes the base, scope, offsets, complaint and requested direction,
and completion rechecks the base version so a late draft becomes
`campaign_copy_base_stale` instead of overwriting newer human copy. The card names six
failure states — configuration missing, out of credit, refusal, timeout, invalid
output and retries exhausted — with everything else reading as one "could not
finish", and each keeps writing the sequence by hand open. Without
`OPENAI_API_KEY` the worker fails closed and nothing is spent. Approving a Role
Brain asks for the first draft in the approval's own transaction, so the two
commit together or neither does; it asks once, never over copy that already
exists, and a Company still being researched leaves the approval standing while
the card says what drafting is waiting on.

The constraint trigger `roles_archive_stops_campaign` stops a Role's
campaign if the Role is archived and leaves its domain and mailboxes attached,
so un-archiving would restore them; no command archives a Role yet, so nothing
reaches that trigger. The setup command itself appends one `app.outbox_events`
row and contacts no provider; the generic `dispatch-outbox-v1` publishes it to
Inngest, where `provision-role-sending-v1`
orders the Google done-for-you domain and its mailboxes at Instantly through a
provider effect keyed on the event when `INSTANTLY_PROVIDER_EXECUTION_ENABLED=1`
and `INSTANTLY_API_KEY` are configured, so a
redispatch replays rather than reorders; without a key the order fails closed
as `provider_not_configured`. A mailbox added to an ordered domain appends its
own row, which the same consumer turns into an extra-accounts order rather than
a second domain order. The database also holds the worker-only
warm-up sync functions (list mailboxes to observe, record an observation under
Provena's readiness gate, record a provisioned mailbox, record and read the
connection probe), and the worker database handle implements the application's
`SendingSyncStore` port over them. `reconcile-provider-v1` calls that port every
fifteen minutes: only when `INSTANTLY_PROVIDER_EXECUTION_ENABLED=1` and
`INSTANTLY_API_KEY` are configured does it probe Instantly,
records the global connection row, observes every live mailbox's warm-up state
by address, configures a newly set-up mailbox exactly once, and carries an
unsent mailbox's edited identity to the provider; without the exact global gate
or key the connection row reads `disconnected`/`provider_not_configured` and no
mailbox is touched.
The separately registered `reconcile-sending-v1` wakes every five minutes and
on `provena/sending.reconcile.requested.v1`. Its canonical worker composes the
inbound, outbound and attribution history processors together only when
`INSTANTLY_PROVIDER_EXECUTION_ENABLED=1` and `INSTANTLY_API_KEY` are configured;
without both provider reads remain
unavailable and it claims no history work. Its database-only step recovers due
pending Triage handoffs through the existing durable retry-generation command.
Webhook management additionally requires a canonical HTTPS worker origin.
Local HTTP leaves that capability unavailable without blocking history polling
or database-only recovery. A matched late reply is shown and counted as Replied
in Members even when the historical sending execution remains completed or
stopped; it does not reopen sending.
The same reconciler now owns the bounded enrollment-control recovery sweep
before history: it scans at most 25 durable Stop/Resume liabilities inside the
shared run budget, and an immediate candidate failure cannot hide later rows.
The older standalone recovery worker has been removed, so there is one scheduled
owner.
The same ordered worker reads mapped provider campaigns and suppressed leads.
Confirmed daily-limit or policy-window drift blocks release and appends a
durable Pause. Definite provider absence marks the campaign missing, holds its
enrollments and raises operator work without creating a replacement. A
suppressed lead still active at the provider receives a fresh fenced Stop,
including from canonical `suppressed` state after a terminal earlier Stop and
after a campaign replacement. A drift readback already proving Paused advances
the desired generation and records terminal ordered Pause truth, fencing an
older Activate or Resume. Provider failures advance a durable observation
checkpoint without being mistaken for absence.
Suppression enters Company and the scoped provider-campaign lanes before its
Person/safety/descendant cascade. Suppressed-lead recovery locks the same
provider campaign before the enrollment and
revalidates terminal replies/completions and newer successor enrollments; a
scan-to-record race becomes a side-effect-free stale result.
The checked database adapter now leases exact
resource cursors, durably freezes a scan before provider access, checkpoints
opaque page history, advances a watermark only on exhaustion, and records a
mail page through one source-neutral atomic statement. Its candidate source and
all three processors are wired through the sole reconciler.
The protected database API now lists mapped campaign/mailbox resources in durable
oldest-incomplete order. Failed pages retain
their frozen bounds and cursor; a provider retry time is stored with that cursor,
and a claim releases without returning provider work until the retry is due.
Before each page read, a protected database command reserves one of twenty
email-history admissions in the global connection's rolling sixty-second
window, shared across runs and all three consumers. A crash does not refund
the reservation. The adapter accepts valid numeric or HTTP-date `Retry-After`
guidance, including delays longer than a day; missing or invalid guidance uses
a conservative sixty-second cooldown. These are local admission and recovery
policies, not a claim that provider requests cannot be rate-limited.
Concrete bounded inbound/outbound page processors and a read-only
subscription inspector are wired into that production route. A
bounded outbound-attribution processor shares the cursor allowance, preserves
provider retry timing, and refuses to checkpoint until each provider row is
durably attributed or acknowledged unresolved. A worker-only database port now
acknowledges exact outbound evidence into a default-deny private-personal-content
table keyed by connection and provider resource. It returns only a closed outcome;
backup is the only direct reader, and the hourly redaction worker removes mailbox
address, recipient address, subject, and body after ninety days while retaining
the evidence digest and disposition. The provisional-candidate read and exact
acknowledgement store are composed by the attribution processor. The five-minute Sending reconciler
now owns first webhook creation as a durable provider effect keyed by the
provider connection, adopts one exact callback URL, and leaves duplicate or
previously deleted registrations for operator work. A disabled registration is
never resumed from observation alone: only a completed exact operator task
supplies the immutable resume-effect subject. Missing API key, bearer secret, or
worker-owned origin composes no provider mutation. Worker-only functions and
checked adapters read subscription identity and compare-and-merge lifecycle under
`config_json.webhook` without granting table access or changing the warm-up
probe-owned connection status. The inspector classifies a
fresh identified provider read, and its store contract requires an exact-identity
lifecycle merge before a changed status is reported. Reconciled inbound content
is reduced through the source-neutral observation command and protected reply
store before its cursor advances.
Webhook secret rotation remains unavailable: its signed architecture requires a
separately identified immutable update, and no durable secret-version identity or
rotation command is checked yet.
The checked delivery-log inspector exhausts bounded opaque pages before merging
lag metadata, tracks unresolved retry groups across later success, and marks lag
only after sixty minutes. It never treats delivery metadata as content or writes
the probe-owned connection status. Its checked health store path-merges against
the exact subscription identity, but the route does not invoke it until the
all-or-nothing reconcile composition is complete.
The checked Roles workspace slice adds
active-Member-pair-checked reads for lifecycle tabs, event-derived health, and
Role route identity, plus atomic Draft intake for an existing active Company or
a Company created inline on final submission. Inline creation also stores the
Company Brain root, pending generation job, and registered PII-free outbox
request. The registered A3-only dispatcher consumes exactly that request and a
fenced worker performs bounded, source-grounded OpenAI public-web research when
the workflows-only key is configured; missing configuration persists a safe
terminal state. Draft intake can persist pasted text
or text extracted by the hardened, server-only public-HTTPS JD adapter after a
read-only idempotency preflight and before its write transaction. JD retrieval
is deterministic HTTP processing and never calls OpenAI. Role Brain generation
continues to accept only persisted transcript lines; stored JD text is not added
to its prompt. The checked Role Brain slice accepts pasted text or validated
`.txt`, `.md`, and `.vtt` uploads, stores immutable transcript versions and stable source lines,
and asynchronously extracts a nine-section grounded draft. Four mutually
exclusive dispatchers drain registered outbox events every minute: the A2 lane
publishes exactly the two Role Brain events, the A3 lane publishes exactly the
Company Brain event, the A4 lane publishes exactly the Strategy generation and
Strategy-agent response events, and the generic lane publishes the remaining
registered events. The Role and Company Brain workers consume their respective
events, and `provision-role-sending-v1` consumes the role-sending events. The
Role Brain workers reload transcript text inside sensitive
steps, use OpenAI Structured Outputs with `store: false`, validate every item or
proposal against same-Role transcript lines, and persist content-free
operational summaries. Initial extraction pins `gpt-5.6-luna`, sends the full
bounded transcript in one foreground request with truncation disabled, and
projects the unsupported `uniqueItems` keyword out of the provider schema while
retaining duplicate-evidence enforcement at the runtime boundary. This request
has provider-free compatibility coverage. Guarded local A14 canaries and the A15
live-workflow acceptance run also passed initial generation and weekly diff with
synthetic transcripts through the reviewed provider adapters and production
application use cases. They did not activate a hosted path or persist product
data. Initial extraction claims carry a database-enforced
two-minute lease and token through completion or failure. A superseded pending
request or expired claim is retained as terminal history; the visible Retry action
atomically retires that exact attempt before creating one fresh durable request.
A later transcript can be compared with the exact current Brain through the same
foreground, non-stored, non-truncating request contract and provider-only schema
projection. Duplicate evidence remains rejected at the runtime boundary. The
worker creates reviewable grounded add/change/remove proposals. Active Members
can create one causally linked retry attempt for the exact transcript/base tuple
after a failed or dead-lettered comparison; the command preserves every prior
attempt and changes neither Brain pointer. Active Members
accept or reject each proposal explicitly; applying accepted proposals creates
at most one new unapproved human-edit version, while all rejected creates none.
Generation never changes Brain pointers, and apply preserves the prior approval
pointer so the tabs relock until explicit reapproval. Missing configuration,
rejected authentication or permission, exhausted credits, request incompatibility,
and transient provider failures produce safe visible states without changing the
transcript or Brain. Tests use deterministic fakes and never call OpenAI. Active Members
can edit any current Brain section into a new immutable human-authored version,
with evidence retained or an explicit source-free exemption, and approve only
the exact current version. Approval supplies the live A2 readiness operand; a
later edit makes the current version unapproved and relocks the existing tab
gate. Approval does not activate the Draft Role and invokes no provider or
Engineer B command; it does append the one campaign-copy drafting request
described above.
Every existing and newly created Role now has a Strategy root. Protected
commands can persist generation or explicit-retry intent only when the Role
Brain is exactly approved and the current Company Brain has supported schema-v2
content. They pin immutable Brain, Strategy, prompt, and daily submission-policy
inputs, append one IDs-only outbox row, and use fenced claim, heartbeat,
completion, failure, dead-letter, and recovery functions. With an explicitly
injected test fake, the A4 worker persists one immutable schema-v2 unapproved
Strategy without approval or Feedback. The production workflow route selects
the reviewed OpenAI generator or agent independently only when that
capability's exact-`1`, default-off gate and the shared workflows-only key are
both present; otherwise it injects the same unavailable port. The reviewed
Strategy generation prompt v6 and Strategy-agent prompt v2 are seeded inactive;
their immutable predecessors remain stored. Generation v6 keeps broad
occupational alternatives and grounded title equivalents, and adds an explicit
Role Brain inventory pass so every material, schema-expressible search signal is
considered for a distinct Filter route rather than dropped merely to minimize
the tree. The worker receives the Role Brain synthesized from the transcript,
not raw transcript text. Mandatory eligibility remains outside the alternatives,
and positive ranking criteria cover material Brain requirements. Flexible employer size, preferred technologies,
and qualitative expectations stay in Criteria. The Filters schema and future
Crustdata mapping are unchanged, and no new runtime rejection threshold was
added. Synthetic candidate-cohort tests exercise recall and compatibility;
live model quality and provider-pool performance remain unmeasured for v6.
Inactive generation prompt v8 and agent prompt v4 bound retrieval instead: a
covered location rule must bound every route, individual-contributor routes
anchor on the current title and founder/executive exclusions are linked hard
constraints. The workspace warns, without rejecting, when a covered location
rule leaves a route unbounded. New Run requests read recently updated profiles
first. An explicit, default-off pool-size estimate (`A4_STRATEGY_POOL_PROBE_ENABLED`
plus the Crust key) runs one fenced one-row count and keeps only the total for
24 hours; no probe or regeneration has run against a provider.
Filters V3 adds closed seniority, job-function and company-status labels,
years-of-experience, tenure and past-headcount bounds, recency in months,
open-to-work, recent job change and no-current-employment signals and an
all-words field of study, and refuses a route that requires contradictory
leaves. New Runs, imports, pool probes and AI proposals require an approved V3
Strategy; an approved V1 or V2 Strategy passes the existing zero-warning
compatibility review first. Generation v9, agent v5, expansion v3 and
feedback-review v3 prompts are seeded inactive. Bounded account canaries
checked every V3 filter shape, the recency sort and the pool-size probe against
Crust, and three consecutive synthetic v9 generations against OpenAI; nothing
was activated.
Filters V3 can name one to four retrieval routes, each with an intent, a share
of the batch and a sort. A Run freezes them, runs one fenced Search per route,
quarantines a person another route already returned and surfaces once; the
Sourcing page shows per-route progress. Route-aware generation v10, agent v6,
expansion v4 and feedback-review v4 prompts are seeded inactive, and behind the
pool-probe gate generation regenerates at most twice against per-route pool
counts. A bounded account canary checked route probes and orders and three
consecutive synthetic v10 generations passed; nothing was activated.
A route may instead be ranked: a grounded plain query ranks one alternative's
exact filter pool through Crust hybrid Search, capped at the provider's
100-result relevance window, and each result keeps the provider's fit tier as
retrieval context for the Run panel, results and scorer, never as a criterion
verdict. The Search adapter refuses a ranked request unless the default-off
`A5_RANKED_ROUTE_ENABLED=1` is set, and ranked-route generation v11 and agent
v7 prompts are seeded inactive. A bounded account canary checked the request
shape and three consecutive synthetic v11 generations passed; nothing was
activated.
No hosted gate or provider account was activated. Guarded local A14 canaries
and the A15 live-workflow acceptance
run contacted the reviewed provider account with synthetic inputs. The final
Strategy generation and Strategy-agent cases passed the production application
schema, grounding and semantic checks; earlier failed canary evidence remains
immutable. These manual calls did not activate prompts, persist product data or
run through a hosted workflow. The live Role Sourcing page loads that persisted
workspace through an active-Member-pair-checked read and submits exact generation
or eligible retry
commands without accepting a prompt. When a newer generation prompt is active
than the one behind the current Strategy's nearest generated version, or its
Filters contract is older than the V3 execution contract that prompt targets,
the same request is accepted for an exact-current Strategy and the page offers
Regenerate with the latest Strategy prompt behind a confirmation; the result is
a new unapproved version and earlier versions stay in history. It distinguishes queued, processing,
retrying, unreviewed, stale, legacy, inactive, failed, dead-lettered, and
transport-unavailable states and shows stored version, Brain, prompt, model,
usage, and grounding-reference provenance without invented names. Its
post-commit outbox wake is best-effort; durable intent remains canonical. An
active Member can directly replace exactly one Filters or Criteria block with a
normalized reason; the sole two-block operation is the bounded hard-exclusion
bundle. A material edit appends one immutable human-authored schema-v2 version
and one schema-tagged Feedback Event, while a replay or canonical no-op adds no
history. Exact-current approval is append-only and supplies a worker-only
readiness projection; a later edit or changed Brain input makes it not ready
again. A private Role conversation persists bounded Member and assistant
messages, exact history cutoffs, grounded sources, turns, and full-after-state
proposals. Submit and explicit retry enforce the stored twenty-five-per-Member-
and-Role UTC-day policy and append only an IDs-only A4 event. The fenced worker
can store a grounded answer, pushback, controlled refusal, or proposal. A
proposal never applies automatically: an active Member must explicitly confirm
the exact current base and acknowledge any contradiction warning, producing at
most one immutable Strategy version and one Feedback Event; reject, replay,
stale, and no-op paths produce neither. Confirmation preserves every unchanged
item's inherited provenance and attributes only new or changed items to the
originating Member message. The page now keeps Strategy, persisted Sourcing Run
summaries, safe result pages, Candidate imports and Strategy expansion in
independent loading boundaries. An active Member can explicitly activate a
Draft Role and request one exact approved-Strategy Run; the request, bounded
Search receipt, canonical professional snapshots, exclusions, contact-safety
proofs and eligible evaluation intents are durable. Production Search remains
unavailable until its acceptance gate, while tests inject a fake provider. The
batch evaluator and bounded recovery path deliver exact work identities, reuse
the single-candidate paid-call fence, append immutable completion revisions,
and expose exact-state Retry missing, Close with failures and Cancel controls.
Scoring remains behind an inactive prompt and independent default-off gate.
A5-17 seeds inactive scorer prompt v3 and cost policy v3 for scoring policy 2.
Once that pair is active, new Runs request Search projection V2 and store
professional snapshot schema 2 with per-employment seniority, function, tenure,
company status and headcount facts. Each Run pins a deterministic evidence
profile per criterion when it is created. A criterion Search evidence cannot
resolve stays unknown and leaves the score denominator, evidence coverage floors
cap Tier 1 at 0.50 and Tier 2 at 0.35, and derived current-role and company
tenure spans join the scoring input. Historical Runs and evaluations keep
policy 1. Bounded, user-approved live canaries on 2026-09-11 (0.18 Crustdata
credits and synthetic OpenAI scoring calls) confirmed the V2 projection and
per-employment facts, and led to reading `normalized_title` through its
`matched_title` and to letting the OpenAI scorer accept evaluation input schema 2. Nothing was activated.

Candidate imports commit at most fifty explicitly selected private rows and one
import-sourced Run before their IDs-only worker intent. Accepted evidence enters
the same safety, evaluation and result pipeline; URL-only lookup remains a
zero-dispatch A5-15 blocker. Imports neither trigger expansion nor satisfy the
feedback prerequisite for a later Crust Run.

For the latest successful, fully scored Crust completion, fewer than twenty
qualified Tier 1/2 results can expose a bounded Strategy expansion request.
Median positive-criterion evidence coverage below fifty percent, or no eligible
evidence, yields manual review without an AI call. The request pins the exact
completion/checksum, approved schema-v2 Strategy and Brain versions. A fenced
worker validates one complete proposed after-state; the OpenAI adapter is
selected only by its own exact-`1` workflows gate plus the shared key, and its
prompt is seeded inactive. Nothing changes until an active Member reviews the
exact before/after state, supplies a reason and acknowledges any firm-constraint
warning. Confirming appends one unapproved `expansion_confirmed` Strategy and
one Feedback Event; reject, replay, stale and no-change paths append no version.
No action starts a search. The next sequence is optional expansion, approval of
the current Strategy, A5-13 feedback review, approval of any resulting change,
then an explicit Run request. Tests use fakes; no A5 provider call or hosted
activation was made.

The Sourcing page also loads a protected, bounded review of the latest fifty
eligible feedback events before another Crust Run. A Member explicitly accepts
an unchanged result or a readable grounded proposal. Changed acceptance appends
an unapproved `feedback_confirmed` Strategy; that exact version remains readable
and must be approved before the next Run. Empty feedback creates a free no-change
review. Paid retry allowance is scoped to the exact completion, approved Strategy
and frozen input corpus; free outcomes do not consume it. The dedicated feedback
worker is registered, with an inactive prompt and default-off workflows gate.
Proposal cost-policy activation and actual account acceptance remain A5-15 gates.

Strategy hard exclusions are retrieval eligibility gates, not scored criteria.
Candidate scoring projects only weighted criteria at their Strategy ordinals, so
a hard exclusion anywhere in the Criteria block never reaches the model, the
score denominator or evidence coverage. Crust Search enforces hard exclusions in
every route's Filters. Imports bypass Filters, so an import Run's results panel
lists the pinned hard exclusions as not checked and asks the Member to confirm
each imported candidate against them.

A5-19 adds employer facts and an attributed company-event feed. When
`A5_EMPLOYER_FACTS_ENABLED=1` and the workflows Crust key select the adapter,
`execute-sourcing-run-v1` registers the Run's ranked employers after scoring
fan-out and resolves them through fenced Company Search (at most fifteen exact
IDs per call) and at most fifteen Company Enrich calls, reusing the shared
`company` endpoint permit, token gate, 30-day cache and a pinned 36,000
milli-credit Run ceiling. The Sourcing page shows "employer facts loaded for N
of M employers" from persisted request rows. Settings → Company events imports
an attributed CSV (layoffs.fyi export, WARN notices or a Member CSV) through a
protected, audited command and lists recent events with their attribution. The
weekly `ingest-company-events-v1` cron stays inert unless its own feed gate and
HTTPS feed address are set. Every gate is default-off. A bounded live canary
verified the Company Search, Company Enrich and account-inventory shapes on
2026-09-11; the adapter and stored openings windows now match them, and
admission requires the probe-recorded company-endpoint proof
(`employerFactsAdmissionV1`) rather than the person Search proof. The openings
growth unit and the target account's recorded proof remain activation checks,
and no feed has been called. PRO-205 bounds only consecutive admission waits,
so ordinary 15 rpm Company Enrich pacing no longer stops a resolution part-way.
A five-minute `recover-sourcing-employer-facts-v1` cron re-drives idle pending
requests through the same fenced admission and closes requests stalled for
thirty minutes. Receptivity signals now compute once, after every employer-fact
request is loaded, skipped or terminally failed. The summary also shows Company
Enrich progress and failed requests.

A5-24 adds company-first routes. A Filters V3 route of kind `company_cohort`
carries a provider-neutral company query (names, domains or industries from the
Company Brain plus headcount, growth, acquisition and fundraise bounds, at most
fifty companies) and retrieves people currently at, or recently departed from,
that cohort. The Run freezes the compiled Company Search and pins
`batch × 30 + Σ companyLimit × 30` milli-credits; `execute-sourcing-run-v1`
resolves the cohort in `resolve-company-cohort-r{n}` through one fenced
Company Search on the shared `company` permit and company admission proof,
freezes `app.sourcing_run_route_cohorts`, and only then lets that route's
person Search target the cohort's company identities. An empty or refused
cohort fails the route instead of searching without it. The route stays
refused without a provider call unless `A5_COMPANY_COHORT_ROUTE_ENABLED=1` and
the Crust key select the adapter. Inactive generation prompt v12 and agent
prompt v8, chained from v11 and v7 as their own activation set, propose at most
one such route and only from companies a Company Brain item names; a synthetic
OpenAI canary passed v12 three consecutive times. The
Run panel shows each cohort's outcome and company names without provider
identifiers. A bounded account canary verified the Company Search and person
company-id filter shapes on 2026-09-12.

PRO-186 adds inactive generation prompt v13 and agent prompt v9, chained from
v12 and v8 as their own activation set: they write each Search-resolvable fact
(location, seniority level, title, job function, headcount, company status,
tenure and years of experience) as its own criterion in the phrasings the
PRO-185 audit verified under classifier v3, keep prose criteria separate, and
under pool feedback return every company cohort route's company query exactly
unless that route is too narrow, because a cohort pool count is only an upper
bound. Regeneration pool evidence now carries each cohort route's company query.
Inactive expansion and feedback-review prompts v5 carry the company-first route
schema, so a proposal over a Strategy with ranked or cohort routes can keep
them; a ranked query word or cohort company outside the Brains or the base
Strategy is refused. The Run panel's reservation line includes the cohort
Company Search ceiling. Synthetic OpenAI canary evidence is under
`docs/plans/a5-crustdata-sourcing/evidence/pro-186/`.

PRO-203 keeps a company cohort route's share and a Strategy generation
refusal's cause. `execute-sourcing-run-v1` resolves every company cohort before
the first person Search, counts each resolved cohort's narrowed person request
with one fenced `limit: 1` probe inside a new pinned 30 milli-credit per-route
ceiling, and freezes an immutable per-generation route allocation: a cohort
that matched no company, or fewer people than the 25-row route minimum, gives
its share to the other routes within their row maximums, and the Run panel
shows each changed limit and why. A refused generation attempt now stores its
closed validation sub-code; with pool refinement on, a refused candidate is
retried within the three-call budget, the job fails with the last refusal's
codes only when no candidate was valid, and a route kept out of range by a
refused regeneration says so in the Strategy panel. Inactive generation prompt
v14 and agent prompt v10 keep anti-pattern coverage above the Criteria limit
and keep a company cohort's person template to its location boundary and one
core title family.

PRO-210 pins an immutable route policy on every new Run. Route policy V2
(`sourcing-run-routes-2026-09-13-v2`) lowers the per-route minimum from 25 to 10
rows, so four routes in a 100-row batch are planned by their shares instead of
25 each; earlier Runs keep V1. When a counted company cohort's narrowed pool is
below that minimum, the worker spends one more fenced `limit: 1` count on the
cohort condition alone, and the frozen allocation records whether the cohort
itself had too few people or the route's filters excluded them; the Run panel
says which. A recently-left cohort's person request now matches the template's
title includes against past roles, never a current title, so people between
jobs stay in its pool. A bounded live canary (PRO-213, 0.42 Crustdata credits)
confirmed that this request returns people and that the account cannot bind the
cohort's end date to the cohort employment, so any ended employment can meet
its recency bound. The Strategy and Run panels warn when a run size would
not follow the route shares. Strategy generation AI runs now record the cost of
their reported usage. Inactive generation prompt v15 and agent prompt v11 write
weighted criteria as facts Search snapshots and enriched profiles state, and
`pnpm local:ai:prompts` can activate v14/v10 and v15/v11 by id.

PRO-216 lets generation v15 load: every Strategy input loader now accepts a
prompt template of up to 64,000 code points, a pgTAP guard fails when a seeded
Strategy template exceeds that, and `pnpm local:ai:prompts` refuses to activate
one. A claimed input a loader refuses fails its job at once with the closed
cause `strategy_input_invalid` (expansion and feedback review settle as
`input_invalid`) instead of retrying until it dead-letters with no cause.

A5-18 adds deterministic receptivity signals. After scoring fan-out,
reconciliation and any gated employer facts and retrieval probe settle,
`execute-sourcing-run-v1` computes each eligible, currently unsuppressed
result's eighteen signals in `packages/domain/src/candidate-signals.ts` from
dated employment (tenure, vesting windows, between jobs, recently left, title
stagnation, management drift, shutdown status and founder history), profile
recency, persisted employer facts, attributed layoff events and filter-only
retrieval flags, in named `compute-candidate-signals-{n}` steps of at most fifty.
An input that cannot settle a signal leaves it `unknown`, and coverage is
reported. The receptivity score is the active immutable policy's baseline plus
met weights, clamped to 0–100; `app.candidate_signal_policies` seeds
`candidate-signals-2026-09-11-v1` active with a checksum shared with the domain
constant, and `app.candidate_signal_evaluations` stores one immutable evaluation
per result and policy. When employer facts were not requested, their four
signals stay unknown. The results page reads Fit, Receptivity or Quadrant order,
shows signal chips, a Fit × Receptivity quadrant badge, the needs-enriched-
evidence badge and a Run summary with each route's own pool, a labelled
combined figure and median coverage; nothing on it mutates. Signals contact no provider. The open-to-work and
recently-changed-jobs retrieval probe (fenced `signal_probe` Searches of at
most 100 accepted identities per flag) runs only behind workflows-only
`A5_SIGNAL_PROBE_ENABLED=1` plus the Crust key; bounded canaries (0.45 credits)
proved both flag filters beside an identity list of up to five with
identity-only, per-match billing. Criterion evidence classifier v2 gives
relocation or remote clauses their own `relocation` kind, which may be matched
or unknown but never missed; scorer prompt v4 and cost policy v4 carry that
rule and are seeded inactive.

A5-21 adds two-stage fit scoring. Candidate evaluations and scoring work carry
an evidence stage, and each result points at its accepted evaluation (stage 2
once enriched), which counts, completion revisions, history and the results
page read; historical evaluations stay valid. Once a Crust Run has completed and
its receptivity signals have settled, `enrich-sourcing-top-k-v1` enriches at most the active policy's top 60 results
(quadrant, then score times receptivity, with suppression rechecked) through
fenced Person Enrich calls on the `profile` endpoint, stores profile-enrich
snapshots, requests an identity-free GitHub follow-up only for thin engineering
profiles (at most 30) and rescores them with the existing scorer. A Member can
request one result's enrichment with one replacement from the Sourcing results
page. `A5_PERSON_ENRICH_ENABLED` and `A5_GITHUB_ENRICH_ENABLED` are
workflows-only, exact-`1` and default-off; scorer prompt v5 and cost policy v5
are seeded inactive. Bounded canaries on 2026-09-12 (5.12 credits) verified the
Person Enrich shape and prices.

PRO-185 keeps every scoring input inside its reviewed bounds. The evaluation
input omits whole least-relevant records until it fits the 300-field input
contract, then trims values to the bytes the pinned prompt and manifest leave;
an input that still cannot fit ends as `input_too_large` (before a claim, or as
an undispatched settled attempt) instead of `provider_not_configured`, and the
results page says so. The results summary lists each retrieval route's own pool
beside a combined figure that is only a sum of reported route pools. A bounded
canary (0.18 credits) showed Crust `metadata.updated_at` is the provider's
refresh time, so signal policy `candidate-signals-2026-09-12-v2` is active and
gives `profile_updated_within_30d` no weight. New Runs pin criterion evidence
classifier v3, which resolves structured company-status, tenure and job-function
phrasings that v2 filed as prose.

PRO-204 fixes the Stage-2 losses of the end-state String AI Run. An unknown
finding may cite any supplied field with a null or exact value, and a sentence
may end with closing quotation marks; both rules had refused valid enriched
output. A failed scoring attempt stores a closed failure sub-code, a definite
and unbilled provider failure (HTTP 5xx, 409 or a connection never established)
is retried once inside the same attempt and lease, and a lost connection is
never re-sent. The results summary reports enriched profiles and Stage-2 scored
results separately, and a failed rescore explains its cause. New Runs pin
criterion evidence classifier v4, which lets a title-family criterion such as
"infrastructure, data or full stack engineer title" resolve on Search.

PRO-211 keeps an unattended Run moving after one Stage-1 transport loss and
gives Stage 2 its own limits. A connection lost before any response, with no
usage and no response id, is retried once inside the same attempt; a response
cut at the output cap and an elapsed deadline store their own closed sub-codes
and are not retried. Automatic top-K enrichment now starts for a partially
completed Crust Run over its succeeded Stage-1 results. Inactive cost policy v6
keeps the Stage-1 limits and pins 8,000 output tokens and 90 seconds for Stage
2, sized from String AI-sized synthetic measurements. PRO-217 makes a Stage-2
work item and its attempt reserve that Stage-2 amount (224 milli-USD under v6)
instead of refusing every Stage-2 claim, and repairs pending Stage-2 work that
was registered with the Stage-1 amount. The results summary
reports median evidence coverage per stage and shows a released route with its
cause and a zero count.

Contacted/In-sequence loads through Sending's protected
`private.load_role_contact_counts` projection. Each Role's count failure remains
explicitly unavailable without failing the independently loaded dashboard. Company
suppression persists through active-Member-pair-checked protected functions for
apply, revoke, and the matching read. Applying suppression now writes the
`suppressed` reason with a blocked dormant Campaign Membership. Membership
constraints close the reason vocabulary and require bounced selections to be
cleared; unused per-person copy columns are removed. Publish and suppression now
share bounded identifier normalization, and suppression finds all matching
Persons while keeping Membership changes Company scoped. The enrollment cascade
is Company scoped as well, in one shared body behind both the Member command and
a worker-only triggered command that accepts attributable provider complaint
evidence only; a bounce writes no suppression row and V1 has no unsubscribe
signal. Stopping appends immutable enrollment control transitions, each naming an
explicit provider campaign, plus one hold row per independent cause, where
clearing one cause never clears another and terminal causes cannot be lifted. A
LinkedIn enrollment is held and stopping but produces no transition and is not
counted as queued. Email controls append registered IDs-only events;
`stop-enrollment-v1` takes an exact transition claim and the shared provider-
campaign owner, performs the explicitly scoped Instantly Stop/Resume, and settles
only from fresh lead-scoped readback. Resume rechecks current local eligibility.
The manual Company suppression action can therefore stop an active provider lead
when the workflows Instantly key is configured. Complaint-triggered suppression
has no producer until a vendor-supported attributable complaint source is proven.

The workflows app accepts authenticated Instantly callbacks at
`POST /api/webhooks/instantly/[connectionPublicId]`. The public connection UUID
is routing only; one configured bearer is the authority. The route reads at most
64 KiB once, validates the observed payload and commits the restricted raw JSON,
content identity and IDs-only process intent atomically. The global
`process-webhook-inbox-v1` worker has concurrency four, eight retries, a
five-minute fenced claim and a one-minute recovery trigger. It records known
facts as pending observations before invoking registered reducers. Send facts
record actual outbound history, the first-send marker and the authorized-day
ledger without reopening lifecycle. The final confirmed and attributed send
completes an active, unheld, reply-free enrollment and its membership atomically,
using the actual latest first-send time across every immutable sequence step.
A per-lead completion callback corroborates rather than triggers that transition;
repeated sends for one step cannot stand in for another. The five-minute
reconciler recovers at most one hundred eligible older active rows without
provider calls or a migration-time backfill. Unsupported facts remain pending
for their feature-owned consumers. Matched replies are reduced to their durable
message/reply/handoff and stop intent, and unmatched replies become operator-owned
evidence. The worker finalizes informational and unknown events without mutation,
and preserves unmatched inbound replies as ownerless content plus durable pending
Triage work. Reply content is canonical plain text, including sanitised HTML-only
input, or an explicit unavailable state. Webhook and later reconcile observations
share the same nullable provenance contract, so polling does not fabricate a
webhook delivery. A reply match requires mailbox evidence; thread evidence is
retained separately for SND-15 convergence. The exact outbound-history page
adapter preserves provider-opaque cursors. The five-minute history reconciler
recovers fully missed sends from stable resource IDs through protected identity
and send reducers. Possible cross-source duplicates remain unresolved until
full-copy attribution; proximity alone never certifies duplicate physical mail.
Distinct stable resources remain separate, while replaying one resource counts
once. A bounce arriving first with an exact step allocates its message before
recording delivery. Its hard-bounce consumer preserves exact
provider/frozen-step attribution, retries ambiguity before finalization, and
globally invalidates the attributable email address through Contact Enrichment.
Selection/status mismatch retains that invalidation and raises deduplicated
operator evidence; no bounce creates suppression. The first authenticated callback
latches the connection's non-secret workspace identity, and
`redact-webhook-payloads-v1` removes retained raw payload content in bounded
hourly batches after thirty days. The generic outbox dispatcher is the sole
publisher of identifiers-only Triage handoffs. SND-14 exposes bounded durable
handoff recovery and explicit backfill; SND-15's single reconcile scheduler now
invokes due recovery every five minutes. Reconcile-specific operator alerting is
still pending. Triage acknowledgement accepts any exact generation with
durable publication evidence, including a prior generation delivered before a
recovery successor was queued. This creates no provider subscription, calls no
provider and sends no email. The production `/triage` route therefore renders a
read-only unavailable boundary with no fixture candidates, unread counts or
enabled actions until the separate persisted Triage consumer and screen land.

The protected
`private.publish_campaign_members` command atomically writes a replayable batch,
Memberships awaiting enrichment, Membership-sourced pipeline events and an IDs-only
enrichment intent. Its Members and batch reads share one repeatable-read,
read-only adapter snapshot; optional sibling reads have independent savepoints.
The Ready pool is a separate protected read. Counts do not depend on a populated page. The Outreach Members card now reads
that stored snapshot with 50-row pagination, complete totals and batch/exclusion
history. Its per-Member dismissal survives reload and preserves history. Pending
members refresh every twenty seconds while visible, pausing behind dialogs and
sheets. Missing sibling details are explicitly unavailable, and archived history
has no mutation controls. The protected campaign-wide HeyReach operand counts
current LinkedIn-only Memberships with no export-row lineage independently of
pagination; bounced manual exports and repeat exports do not alter that count.
The protected public Publish action on the Members card writes this durable
intent and contacts no provider in its transaction. The A5 import path creates candidates through the shared pipeline. The registered enrichment parent and child
are described below. The mutually exclusive generic, A2, A3, A4,
and A5 durable dispatchers are checked; `pnpm test:integration` proves a
registered generic row goes `pending → succeeded` through the local Inngest
server. It also exercises transcript storage, initial Role Brain generation and
approval, weekly Role Brain diff, Company Brain retry, Strategy generation,
direct edit, confirmation-only agent application, exact-current approval, and
content-bearing readiness through the real local database with test-only fakes.
Its exact registry assertion includes the A5 Search, import, scoring, expansion, feedback review,
and recovery functions; focused suites exercise those workers with injected
providers.
Duplicate deliveries add no Role Brain version, and the non-ready Strategy
assertion is content-free. The
web app adds Google OAuth initiation, a PKCE callback, SSR cookie refresh,
continuing Member authorization, logout, and an authoritative Settings
allowlist around the remaining fixture-backed surfaces. The hosted Google
provider, hook selection, and Member bootstrap remain inactive pending separate
approval.
HeyReach CSV exports now have protected snapshot, replay, commit, history and
artifact-read functions. One private insert-only Storage object is created before
immutable metadata; the transaction rechecks the full eligible membership and
normalized LinkedIn URL set. A repeated key returns the original result, and an
unknown commit keeps the same request identity. Members export history shares the
read snapshot; awaiting/exported LinkedIn ordering happens before pagination.
Each exported member row carries the exact latest valid export selected by
creation time and stable ID, so its Download export action reaches the same
authenticated, Role-scoped immutable artifact route as export history.
Campaign, batch and one-member export sheets use the guarded export action. The authenticated
`/roles/[roleId]/outreach/exports/[exportId]` attachment route returns verified
original bytes with private/no-store headers. The private bucket rejects overwrite,
delete and uncommitted-object reads. No HeyReach provider call is wired. M6
refuses a nonempty legacy export table because those rows have no proven
request identity; the [Operations runbook](docs/OPERATIONS_RUNBOOKS.md) describes
its preflight and recovery boundary.

Protected database functions belong in `private`.
Any feature that evolves the baseline still includes a forward migration,
revision record, grants and RLS changes, pgTAP coverage, matching Prisma
projection, schema compatibility bounds, backup classification, and synthetic
fixtures where needed. Feature-owned commands and narrowly scoped runtime access
activate tables only when their behavior is implemented. See the
[Supabase implementation guide](docs/SUPABASE_IMPLEMENTATION.md) for the complete
contract.

#### Development fixture

```sh
pnpm local:setup
pnpm db:seed
```

Use `pnpm local:setup` rather than `pnpm db:reset` to rebuild before seeding.
Both recreate the database, but a reset also reseeds the cluster globals, which
clears the web and worker login passwords; the app then fails every request with
`The runtime database is unavailable` until `pnpm local:setup` provisions them
again.

`pnpm db:seed` loads one Warp role carried through intake, an approved Role and
Company Brain, warmed sending infrastructure, and a Ready pool of approved
candidates, plus a few carried further down the pipeline. It exists so outreach
work can be built and demonstrated without waiting for the sourcing half of the
product, and so the domain warm-up is not a prerequisite for local work.
The Warp company and Sales Development Representative facts are grounded in
[Warp's official site](https://www.warp.co/about) and
[role listing](https://www.warp.co/careers/roles/8fa78ab4-b9bf-4856-995a-f0c930aefa2e);
synthetic people and pipeline history remain reserved fixture data.

Every seeded candidate is moved through `private.transition_candidate`, so the
fixture cannot contain a history the product could not have produced. Row
identifiers are derived from stable labels, so a reseed reproduces the same
identifiers and tests may reference them by label. Timestamps are relative to the
run, so ages and weekly counts stay believable.

The seed is not part of `pnpm db:reset` or `pnpm local:setup`: fixtures should
never appear in a database by surprise. Re-running it against an already-seeded
database reports that and changes nothing.

The fixture's CPL exists to attribute seeded rows and is deliberately not on the
active Member allowlist. Sign in with your own allowlisted Google account; the
seed never widens who may reach the app. The private local three-address
configuration is applied by the development command, not by a migration or seed.
Before `pnpm db:test`, `pnpm test:auth-foundation`, or `pnpm test:e2e`, a
read-only preflight refuses to continue while any active Member remains. Run the
documented `pnpm local:setup` first; this prevents real addresses from entering
test output or browser artifacts and preserves the synthetic identity boundary.
The serialized Playwright Auth worker repeats that check while holding the local
lifecycle lock, including when the web package's E2E command runs directly.

Studio is useful for inspecting local tables and data, but application behavior
must be verified through the least-privilege web or worker database path.

### UI and backend work

Run only the web app with `pnpm dev:web`, or use `pnpm dev` for the complete
stack. Component and route tests live beside the code they exercise.

```sh
pnpm --filter @provena/web test
pnpm test:watch
pnpm build
```

#### Frontend skeleton

The web app contains a desktop-first, responsive skeleton of the complete V1
CPL journey. It follows the checked
[wireframes](docs/design_handoff_provena_os/README.md) for screen composition
and the [PRD](docs/PRD.md) for product vocabulary and workflow boundaries. The
[colour](docs/COLOUR_SYSTEM.md) and [typography](docs/TYPOGRAPHY.md) contracts
define the semantic palette and compact Instrument Sans hierarchy.
Most recruiting screens currently render deterministic fixture data and
presentation states. `/roles` is PostgreSQL-backed for lifecycle counts, rows,
event-derived health, persisted Role identity, and atomic Draft creation for an
existing active Company or a Company added inline in the New Role dialog. The
inline path requires a Company name, accepts an optional normalized domain, and
creates the Company, Company Brain root, pending generation job, registered
PII-free outbox request, initial Role target, Role Brain root, optional pasted or
public-URL job description, idempotency claim, and redacted audits in one
transaction. The registered Company-only workflow consumes that durable request
after commit and performs at most one foreground OpenAI response per execution
attempt, with required web search, four tool calls at most, strict output,
`store: false`, a 30-second timeout, and no SDK retry. URL mode resolves
public HTTPS Google Docs and generic text/HTML pages through a server-only
adapter before the database write; private or reserved destinations, unsafe
redirects, unsupported content, and bounded resource failures leave no Company,
Role, or idempotency claim and preserve paste as the fallback. Slack selection
and intake suppression CSVs remain inactive. Create Role renders the CSV control
disabled and non-submitting; a handcrafted upload fails closed before the Role
creation database command runs, while creating a Draft without a CSV remains
available.
`/companies` lists active persisted Companies through an
active-Member-pair-checked read, including Companies added inline from New Role,
and links each one by slug to its detail page. `/companies/[companyId]` resolves
an active persisted Company by slug and
loads its current Company Brain, latest generation state, and exact
Company-scoped Roles through active-Member-pair-checked protected reads. The
Brain, Roles, and existing sending/suppression operations render independently,
so one unavailable projection does not invent facts for another. Legacy
content, unknown sections, stalled work, and safe failure categories are
explicit. Active Members can start a missing initial run and retry the exact
terminal initial failure through replay-safe protected commands; completed,
active, and refresh work fail closed. They can also edit or clear any section
against the exact current version and lock. A save appends an immutable
human-authored version, preserves sources on byte-stable facts even within a
changed list, drops old citations from changed prose, and requires a bounded
private reason for every changed, reordered, or cleared section. A daily 02:17
UTC scheduler now
persists at most 25 monthly refresh intents per sweep and never calls the
provider itself. The shared fenced generator reloads ownership before research,
updates only machine-owned sections, preserves CPL/mixed content and citations,
keeps supported machine facts when a new result is unknown, and treats an
intervening edit as stale. Active Members can request due refreshes, retry an
exact terminal refresh, and explicitly re-research unedited legacy sections.
All-human and no-change outcomes create no redundant Brain version. These A3
paths are checked with synthetic data and injected provider fakes. Guarded local
A14 canaries and the A15 live-workflow acceptance run performed paid Company
Brain requests with synthetic public-grounding and honest-unknown inputs; both
final cases passed the production application schema, grounding and semantic
checks. No hosted A3 rollout, provider-account activation, persisted product
data or Crunchbase integration was performed by these runs. `/companies` loads
active persisted Companies through the protected Company search read, and each
row links to its persisted detail route.
The activity column reads Sending's protected `private.load_role_contact_counts`
projection and fails independently from the rest of the dashboard. The live
Overview reads persisted intake setup facts rather than treating fixture values
as stored truth: hiring manager, successfully parsed or pasted JD, scheduling
link, Slack-channel presence, and weekly target. Its publish checklist contains
only JD, Slack channel, and warmed mailbox; JD and Slack use those persisted
facts while warmed-mailbox readiness remains unavailable pending B-A1-READ.
Brain approval is a separate live gate. The
transcript panel persists pasted or privately uploaded `.txt`, `.md`,
and `.vtt` intake transcripts. The Role Brain panel queues extraction, polls
bounded job state, renders all nine grounded sections, retries controlled
failures, shows exact source-line evidence, creates immutable versions for
human edits, and approves the exact current version. A later transcript is
labelled as a weekly sync and can be compared with that exact current version;
the panel shows grounded before/after/removal proposals, records one accept or
reject decision per proposal, and applies the reviewed set atomically. Draft or
stale approval keeps the Sourcing, Candidates, and Outreach controls disabled;
weekly diff workers use bounded leased claims, reject late completions, and
terminalize a superseded transcript or expired execution without changing Brain
pointers. Exact-terminal retry remains unavailable until its protected command
is wired to the card in the next stacked UI change. Exact current approval unlocks the controls, and an applied
weekly change relocks them.
This UI fallback does not guard direct sub-route URLs, and Role lifecycle remains
Draft. Google-only login, session guards,
current-Member reauthorization, real
shell identity, and logout are implemented; the checked local/CI browser suite
uses synthetic Supabase identities and never calls Google. The Settings Member
list and add/reactivate/revoke actions are authoritative PostgreSQL-backed
behavior, and the Instantly connection card reads the stored connection row and
mailbox warm-up counts through `private.load_sending_connection_summary`; a card
with no probed row reads "Not configured". Its independent protected health read
shows persisted webhook condition, actual-day totals, complete-or-unknown
mailbox bounce rates, stored limits and halts, unmatched replies and operator
attention. Complaint rates remain unavailable rather than zero until a supported
source is proven. The HeyReach and Slack cards stay
explicit placeholders until their slices land. Revocation
blocks the next guarded request but does not globally delete Supabase Auth
sessions. Recruiting mutations and provider calls beyond the checked slices
above still belong to their vertical feature owners. Nothing sends email: the
runtime Instantly paths order domains and mailboxes, probe the connection, read
warm-up state, prepare inactive campaigns through `launch-campaign-v1`, and
apply scoped enrollment Stop/Resume controls. Lead controls
share each provider campaign's ordinal control lane, require fenced dispatch and
fresh lead-scoped readback, and are scanned every minute for queued, expired or
otherwise open recovery work after event retries are exhausted. Runnable work
and permanent Stop attention use independent bounded inventories, so operator
backlog cannot consume recovery capacity. Repairable deterministic ineligibility
and unavailable provider scope stay audit-visible with bounded durable backoff;
they do not monopolize a recovery batch, and direct event replay rechecks them
immediately after repair. A permanently rejected Resume
terminates honestly; a permanently rejected mandatory Stop stays open with an
operator task rather than being abandoned. The `SendingCampaignPort` adapter has
synthetic coverage for campaign/day configuration, scoped lead control, webhook
metadata and mail pages. Production SND-06 campaign creation exposes only
create/read/list behind `SND06_INACTIVE_CAMPAIGN_ENABLED=1`; the shared key alone
does not enable campaign creation. M11 separately projects only the scoped
lead-control methods when the key is configured. Bulk lead-add operations have
no caller. Rich mail observations keep nullable provider links
explicit; the compatibility reply-sync factory is also unused in production.
These tests do not establish physical pacing, complete history or complaint
capability. Hosted Google Auth and A3 provider-account
activation remain inactive until separately approved.

The workflow registry includes `execute-provider-command-v1` and
`renew-sending-days-v1` with the durable SND-07 database runner. Missing
Instantly configuration selects the unavailable provider and fails closed. The
runner receives one idempotent IDs-only event from every authorized Launch,
ready-mailbox Join, Pause, Resume and Resume-sends transition. Renewal opens or
reuses one inbox-owned ledger for the exact database timestamp before requesting
current-day authorization. Ledger history is bounded to the stored restart
horizon, requires complete daily evidence and advances only from confirmed
sends. A dedicated `sending_day_renewal` integration cursor rotates discovery
fairly without changing provider-observation freshness. A control executes only
after its exact transition and current
generation, lifecycle, review, hold, connection and day/window checks pass;
settlement repeats those checks after HTTP and records stale or ambiguous
observations as evidence-only. Provider cap/window/reset/expiry/reopening
capability evidence has a durable SND-20A ledger but no evidence is recorded, so
activation remains blocked pending the rest of SND-20.
The workflow-bound day-control loader now projects current release authority
for the exact provider connection and configured credential, while legacy
unbound callers retain an empty capability snapshot. Missing, expired, revoked,
wrong-workspace or wrong-credential evidence remains default-deny; activation
still has its separate fenced effect-admission check. Rapid edited Resume and
current-day reopening confirm a current-generation Pause before updating copy
or the window of a still-active provider campaign. Intermediate Pause does not
complete Resume, and activation preserves the configured day-authorization
identity so replay cannot reconfigure a finished request. An old day's event
cannot pause today's live campaign. No expiry/Completed status alone is treated
as proof of inactive configuration.
Activation admission uses the exact claimed Activate control as execution-phase
evidence, not an immutable command's original `step`. It repeats protected day
readiness and configured-day/copy checks, preserves completed inactive Launch
history, and rechecks the window after authorization lock waits. Authority and
effect fences remain required; command history is never rewritten to pass a gate.

Day-control enqueue now preserves an immutable private input snapshot, including
Pause's mailbox identity. Before current controls, and in the bounded Sending
reconciler, superseded or expired-day possibly dispatched controls are reconciled read-only
under their original identities and fences. Confirmed stale results settle as
evidence only, never current authorization. Untouched work can retire; historical
Pause work without its original source remains operator-required. This code
records no real provider capability evidence and enables no release gate.

Protected interactive-command discovery retains the original persisted envelope
for eligible current Pause/Resume/Resume-sends work and created Launch/Join
handoffs. A durable cursor rotates blocked work fairly; daily renewal waits for
these interactive commands so it cannot configure a day before an edited Resume
updates copy. Failed or ambiguous operator-visible transitions are not reopened.
The reconciler re-drives at most one eligible command through the existing gated
runner per sweep, checking its remaining budget after discovery and loading.
The HTTP-based admission estimate plans time for reply/history work; slow
database calls can overrun it, and an in-flight effect is never abandoned to
enforce a deadline. Discovery alone does not execute a
provider operation or establish release authority. First-day authorization is
created and then read in separate database statements so a fresh command does
not depend on a second delivery to see its own authorization.

The provider-free SND-19 production-port journey uses one persisted Role and
Campaign Membership through the protected Publish command, injected fake
enrichment provider, inactive Launch preparation and current-day authorization
loader. This default-deny journey returns its content-free `blocked` outcome
because it supplies neither account-bound evidence nor a release authorization;
the pure domain contract tests pin the underlying refusal as
`proof_unavailable`. The loader retains exactly
one pending current-day authorization intent across replay, but allocates no
authorization control or provider effect. The journey asserts that no provider
activation, lead add, sequence enrollment, enrollment control or sending
observation was created. The separate webhook and
enrollment-control runtime cases prove downstream observation and recovery
contracts against their own synthetic persisted fixtures; they are not evidence
that this blocked Campaign crossed the SND-20 release gate.

SND-20A provides append-only capability-evidence, authorization and revocation
ledgers and the `pnpm sending-release:authority` operator CLI. The CLI uses the
owner `DIRECT_URL` to assume the dedicated non-login
`provena_release_operator`; Provena provisions neither an operator login nor a
separate operator credential. Evidence and authority bind the exact provider
connection/account, workspace, provider-credential SHA-256 digest and evidence
digest. The worker-facing read discloses only a content-free authority outcome.
SND-20B adds append-only, worker-only effect admission before provider-mutating
Campaign activation, leads add/enrollment and individual lead Resume. It binds
the exact current authority generation and unexpired evidence to the live
provider account connection, workspace and worker-derived credential digest,
and fences the exact claimed control owner and exact claimed provider effect.
Campaign create/update/configure, Pause/Stop, reads and reconciliation remain
outside this gate. Default composition is unavailable, and the raw provider
credential is neither persisted nor placed in an event or job input.
An exact definite retry of the same immutable provider effect revalidates its
current control and effect claims and replays the original admission rather
than creating new permission; an ambiguous effect remains on readback. Merging
the checked implementation also treats the adapter's typed `not_dispatched`
answer as terminal for the exact leads-add control, effect and batch. It removes
that batch's future obligations without refunding its original ledger-day
debit, and only a still-eligible membership on a strictly later authorized day
can create one lineage-linked successor with a new claim, effect key and fresh
admission. The immutable failed batch is never retried, and a suppression-race
winner remains blocked with its stop obligation intact. Merging
the checked implementation writes no evidence or authorization, deploys
nothing, activates no hosted gate or provider credential, authorizes no paid
effect, makes no paid call and sends no email. Deployment/configuration,
observed provider acceptance, explicit authorization and the real staging send
remain separately controlled actions. A committed revocation blocks future
admissions; it does not cancel an already admitted or in-flight provider
effect.

| Route                              | Current surface                                                                                           |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `/`                                | redirects to the Roles workspace                                                                          |
| `/login`                           | sole public human product entry                                                                           |
| `/not-authorized`                  | generic Auth denial transition with logout                                                                |
| `/roles`                           | live lifecycle dashboard + atomic Draft/Company intake                                                    |
| `/roles/[roleId]`                  | live transcript intake + versioned Role Brain review                                                      |
| `/roles/[roleId]/sourcing`         | live Strategy, A5 Run/results/imports, lifecycle controls, thin-Run expansion and pre-run feedback review |
| `/roles/[roleId]/review`           | live Role identity + fixture-backed focused review queue                                                  |
| `/roles/[roleId]/candidates`       | candidate table and detail drawer                                                                         |
| `/roles/[roleId]/outreach`         | sending, sequence, members, launch, and suppression                                                       |
| `/triage`                          | grouped reply list and thread workspace                                                                   |
| `/companies`                       | live persisted Company listing and detail links                                                           |
| `/companies/[companyId]`           | live read-only Brain, Roles, and existing operations                                                      |
| `/settings`                        | live member allowlist + stored provider health and Crust capability evidence                              |
| `/settings/company-events`         | live attributed company-event CSV import and recent events                                                |
| `/dev/design-system` (development) | colour, typography, and component reference                                                               |

Route files stay thin under `apps/web/src/app`. Shared shell/header/brand
composition lives in `apps/web/src/components/product`, shadcn/ui primitives
live in `apps/web/src/components/ui`, and product screens live by feature under
`apps/web/src/features`. All runtime interface copy comes from the single
English catalogue at `apps/web/messages/en.json`; V1 has no locale switcher or
locale-prefixed routes.

The readiness route performs a real database compatibility check:

```sh
curl --fail \
  --header 'Authorization: Bearer fake-local-only' \
  http://127.0.0.1:3000/api/ready
```

### Background jobs

Add Inngest functions under `apps/workflows/src/inngest/` and register them in
`apps/workflows/src/app/api/inngest/route.ts`. With `pnpm dev` running, the
Inngest Dev Server shows registered functions, events, runs, retries, steps,
and output.

The Contact Enrichment discovery factory in
`apps/workflows/src/lib/contact-enrichment.ts` is used by the publication parent
and existing provider reconciler through their shared persisted probe. With the
optional workflows-only `CRUSTDATA_API_KEY`, it reads Crust's
permissions and credits through at most two bounded GETs; without it, it returns
the unavailable port. It requires explicit endpoint, personal-email and
per-address status grants, preserves partial evidence and unknown credits, and
returns `provider_discovery_billed` if discovery reports a positive charge.
Protected admission and settlement now exist in
`20260907053807_contact_enrichment_ledger.sql`. The database binds work to exact
publication intent and Retry generations, enforces Membership retry budgets,
Person spacing and concurrency, and the global call gate. It atomically settles provider-effect evidence with contact selection,
Membership state and permit release. The registered `enrich-campaign-member-v1`
child consumes the strict IDs-only delivery event. Its sensitive application
operation checks the delivery, obtains exact-ordinal-fenced admission, calls once
and settles atomically. Provider data and raw errors stay inside that operation;
waits and transport retries always re-enter admission. The separate
`lib/enrichment-member-provider.ts` factory selects the Crust adapter only with
the existing workflows key and exact-`1` `CONTACT_ENRICHMENT_ENABLED`; the key
alone keeps paid member enrichment unavailable while still permitting account
discovery. Admission
requires a fresh explicit account proof written through
`20260907085155_provider_connection_probe_crust.sql`. Settings reads the protected
connection health, known or unknown credits and independently available persisted
cohort/cost figures.
The registered
`enrich-publication-v1` reloads exact canonical intent, registers its generation
and fans out the complete bounded IDs-only work set through reserved delivery
ordinals. The existing reconciler consumes independent bounded parent/child
recovery scans before its Instantly step. Recovery preserves the original outbox
intent and cannot directly redispatch a possibly paid attempt. Production parent
discovery shares a thirty-second lease and fifteen-minute minimum cadence with
the scheduled probe. Account proofs live forty-five minutes; one older than that
cadence is refreshed ahead of expiry once the cadence allows, keeping the
previous proof while the refresh is leased. A stable request identity cannot dispatch again on replay;
retained safe evidence can retry settlement independently of Instantly. A positive
discovery charge persists a stop and clears proof. Admission locks the connection
after the global call gate, so billing/revocation and proof expiry cannot race
the admission decision. Neither a healthy probe nor recovery clears a batch hold.
Missing proof waits without spending or reporting a false miss. Provider-free
integration and browser acceptance exercise this registered path from persisted
publication through visible result and Retry; that evidence does not activate a
hosted provider or prove a live provider batch. See [the worker contract](docs/INNGEST_AND_INTEGRATION_CONTRACTS.md#adapter-ownership)
for ordinal fencing, wait recovery and transport-budget boundaries.
Provider-free tests blank this key even when a local environment contains it.

The separate manual `scripts/providers/crustdata-probe.ts` defaults to a
credential-free preview. Explicit Phase A reuses those bounded account reads;
paid Phase B stays unavailable until reviewed provider evidence establishes a
request-side total ceiling of two credits. Current pricing is per matched
person, so one profile or confirmation alone cannot establish that ceiling.
The tool can retain only sanitized schema projections with replacement contacts,
never raw profiles or request identifiers. The checked evidence records one
separately authorized, single-use contact observation on 2026-09-10; it is not
authority to repeat Phase B or to run a product batch.
See the [probe fixture convention](packages/integrations/test/fixtures/crust/observed/README.md)
and [external proof requirements](docs/plans/outreach/operator-inputs.md).

Every outbound Instantly composition is additionally guarded by the global,
exact-literal `INSTANTLY_PROVIDER_EXECUTION_ENABLED=1` switch. The key may stay
installed while that switch is absent: domain checks and simulations return
unverified, scheduled reconciliation records the provider unavailable without a
network request, and order, warm-up, campaign, lead-control, webhook-management,
and history adapters remain unavailable. The narrower campaign and lead-release
gates cannot bypass this provider-wide boundary.

The workflows app also serves `POST /api/internal/sending-orders`, which the
web app calls with the shared `INTERNAL_SERVICE_TOKEN` from
`apps/web/src/lib/workflows/sending-orders-client.ts` to check a sending
domain when the CPL leaves the Setup Sending dialog's domain field and to
simulate the whole order before it is recorded. Without the exact provider
execution gate or `INSTANTLY_API_KEY` it
answers `{ "outcome": "unverified", "reason": "not_configured" }`, and the web
app treats an unreachable route the same way: the order is still recorded and
the card notes that it is confirmed when placed. It never places an order or
returns a price. That check asks Instantly, not Provena's own rows:
`private.check_sending_domain_availability` exists and is adapted through the
port, but nothing calls it, because a name free in our records can still be
registered to someone else.

```sh
pnpm --filter @provena/workflows test
pnpm test:integration
pnpm build:workflows
```

Events should be versioned, runtime-validated, and limited to durable IDs and
non-sensitive control data. Declare retries, concurrency, idempotency, and
durable `step.*` boundaries with the feature that owns the job.

## Testing and review

Use narrow tests while editing, then run the repository gates before opening a
pull request:

```sh
pnpm check
pnpm test:e2e
```

Install Playwright's Chromium build once with `pnpm test:e2e:install`.
The browser suite requires the disposable local foundation created by
`pnpm local:setup`; it provisions and removes synthetic Auth/Member rows in
disposable local PostgreSQL while keeping session cookies only in process memory
and out of uploaded artifacts.

For changes involving database objects or background jobs, run the complete
local foundation check as well:

```sh
pnpm check:foundation
```

This command runs `pnpm check` (formatting, architecture, types, tests and both
builds), then resets the local database and repeats the Database workflow's
exact sequence: migrations, pgTAP, drift, runtime database access, concurrency
lanes, isolated backup recovery and the local workflow integration run,
re-provisioning where CI does. Database CI additionally asserts that the
worktree stayed clean. Run `pnpm local:setup` before `pnpm test:e2e` afterwards.

## Hosted environments

Local feature development and CI do not depend on hosted accounts. Hosted
staging completed its first credentialed, database-backed release on August 29,
2026: both apps passed authenticated readiness, the Inngest registry synced, and
the infrastructure canary completed. A
[second protected release](https://github.com/provena-eng/provena-os/actions/runs/33292341368)
on August 30, 2026 applied the dormant, default-deny V1 relational baseline at
merge commit `6370055713d54047f7fdeef06e8b4e123a4e6b36`; both serving applications
remained compatible, the new candidates passed readiness, registry sync, and
the canary, and production was untouched. Table availability still does not
activate Auth, product persistence, providers, or business workflows.
Hosted Google Auth, its hook configuration, and the first Member bootstrap have
not been activated. Production, live telemetry verification, backups, and
recovery are not operational yet.
Check the deployment and operations documents below for the current activation
status and run evidence.

The [empty staging upgrade procedure](infrastructure/vercel/README.md#empty-staging-contract-upgrade)
handles the reviewed worker-contract change before the first operator admission.
It requires green CI for the exact release, closed Auth, and an unused staging
database; ordinary releases continue to require compatible serving applications.

## Documentation

- [Repository instructions for coding agents](AGENTS.md)
- [Documentation ownership and maintenance](docs/DOCUMENTATION_MAINTENANCE.md)
- [Implementation planning for large or cross-system work](docs/plans/README.md)
- [MVP product requirements](docs/PRD.md)
- [V1 wireframe handoff](docs/design_handoff_provena_os/README.md)
- [English interface-copy contract](docs/LOCALIZATION.md)
- [Local development and testing](docs/LOCAL_DEVELOPMENT_AND_TESTING.md)
- [TypeScript architecture](docs/TYPESCRIPT_ARCHITECTURE.md)
- [Database architecture](docs/DATABASE_ARCHITECTURE.md) and [Supabase implementation](docs/SUPABASE_IMPLEMENTATION.md)
- [Inngest and integration contracts](docs/INNGEST_AND_INTEGRATION_CONTRACTS.md)
- [Integration API readiness and F5 spike dossier](docs/INTEGRATION_API_READINESS.md)
- [Environments, secrets, and deployment](docs/ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md)
- [Operations runbooks](docs/OPERATIONS_RUNBOOKS.md)
- [Architecture decisions](docs/adr/README.md)

### A5 workflow acceptance

The A5 provider-free acceptance journey is wired into `pnpm test:integration`
and the production browser suite. It creates a Role, generates durable Search
and scoring work, and resumes from 200 committed evaluations using fresh worker
connections. Its requirement and fault mapping is in
[the A5 acceptance evidence](docs/plans/a5-crustdata-sourcing/acceptance-evidence.md).
This suite uses explicit test-only providers. Actual account acceptance and
hosted activation remain separate A5-15 gates.
