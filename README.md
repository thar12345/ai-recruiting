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
checked. The public Launch and Resume controls fail closed behind the campaign
runtime gate; authenticated, fenced Pause requests remain available; activating that gate and the independently default-off provider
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
effect can reload its immutable serialization after later warm-up or sender-identity drift, but
only through reconciliation mode; without that exact liability the current
readiness gate still holds the work. A unique exact Draft whose only differences
are safety switches (including an omitted evergreen flag) can receive one
corrective PATCH after fresh exact-fence readiness and applicable authority
checks. A subsequent read must verify all fields; missing settings never imply
false, and uncertainty retains the original create liability. `release-sends-v1` is the sole checked
lead-push worker: it wakes every thirty minutes independently of timezone or
weekday, and PostgreSQL enforces the stored sending window and scoped authority.
It recovers unfinished batches before fresh demand, uses the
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
complaint halt thresholds. The checked weekday window is 09:00–20:00 Toronto
time, stored as 08:00–19:00 America/Chicago; the temporary local QA calendar
and its scoped grant do not configure staging.

The public Launch and Resume controls use the same exact
`SENDING_RELEASE_ENABLED=1` release decision on the web deployment before they
can append durable control intent. Missing, blank, malformed or unreadable web
configuration leaves those controls disabled and direct Server Action posts
fail closed. Pause remains available to an active Member with the current campaign
lock: it records durable stop intent even while positive release is disabled. The
interface warns that Instantly may keep sending until the runtime confirms the
pause. That admission does not select a provider adapter: the workflows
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
Role-wide unmatched-reply count even for an empty page, derived through the
mailbox that received each unmatched reply. A non-terminal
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
database-observed authorization window as independent evidence. Before the first
provider observation, generation evidence is false and the raw observation stays
absent, so queued and failed launches retain their progress display. Unknown,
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
After history it runs two bounded, failure-isolated Triage steps: it accepts at
most 50 due handoffs and requests classification for at most 50 replies whose
content arrived (or that were `not_enabled` before the classifier gate and key
were both present).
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
window, shared across runs, the three Sending consumers and Triage ambiguous-reply
history. Triage validates its exact send, mailbox, thread and run deadline before
each page. A denied admission or provider 429 ends that history pass without
counting a missing reply. Its durable cooldown also blocks Sending reads. A crash does not refund
the reservation. The adapter accepts valid numeric or HTTP-date `Retry-After`
guidance, including delays longer than a day; missing or invalid guidance uses
a conservative sixty-second cooldown. These are local admission and recovery
policies, not a claim that provider requests cannot be rate-limited.
The raised compatibility floor fails old builds' readiness but does not stop
their handlers. An enabled deployment needs the reviewed
[maintenance cutover](docs/ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md#shared-sendingtriage-history-budget-cutover)
before migration; reply sending stays disabled until old workers are retired
and compatible deployments and Inngest routing are verified.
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
and asynchronously extracts a nine-section grounded draft. Two mutually
exclusive dispatchers drain registered outbox events every minute: the A2 lane
publishes exactly the two Role Brain events, the A3 lane publishes exactly the
Company Brain event, and the generic lane publishes the remaining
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
webhook delivery. The webhook and the history poll key one provider email
differently, so a second observation of an email already recorded for the same
owner settles as a duplicate of that message, and a body it carries lands on a
message stored without one through `private.record_reply_content`; a stored body
is never overwritten, and a different one keeps the first and writes a body-free
audit row. A body-less observation redelivered with its body under the same
evidence key is recorded and then gains the body rather than being refused. A
poll observation of an email recorded for another owner is `owner_conflict`: it
raises an operator task and is settled as durably unresolved, so it no longer
holds the inbound history cursor. Any other mismatch stays incomplete and retries. A reply match requires mailbox evidence; thread evidence is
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
provider and sends no email. Triage's `accept-reply-v1` now consumes each
handoff through `private.accept_reply_handoff`, and a local disposable-only
`pnpm triage:backfill` accepts aged handoffs one per transaction; a
classification is requested only when the exact-`1`
`TRIAGE_CLASSIFIER_ENABLED` gate and the shared OpenAI key are both present, and `classify-reply-v1` selects the OpenAI
reply classifier only with that gate, the shared key and an active prompt.
`generate-message-draft-v1` consumes message draft requests under the same gate,
key and prompt rule, grounds a submission note in the stored profile and the
candidate's messages, and records a refusal as `draft_grounding_refused`; the
Submit dialog is the one screen that requests a draft. The
`/triage` route is behind the web-only exact-`1` `TRIAGE_INBOX_ENABLED` gate,
default off. Closed, it renders the read-only unavailable boundary, the shell
makes no badge read, and the Outreach Members card and Settings sending health
keep their unmatched-reply copy. Open, it loads the persisted inbox, counts,
filter options and a `?thread=` deep link as independent regions. Outbound list
previews convert stored sequence HTML to plain text on the server. Members shows
Processing reply until classification finishes, Reply needs review for failed or
disabled classification, and Replied after labelling; reply intake still stops
follow-ups immediately. Confirmed Not interested, Decline and Submit decisions replace the generic
row badge and show their decision date (plus the reason for Decline and pending
client delivery for Submit), while the
replied count still counts that response. A later reply is not labelled with
the previous decline or submission decision. The sidebar
badge counts unread open threads plus unmatched ones under the Member's scope
(absent at zero or when unavailable), and both unmatched-reply counts link into
the Unmatched tab. With the inbox gate open, opening a thread (marking it read),
relabelling, a label note, a tag and Classify again write PostgreSQL; Classify
again appends an outbox row that reaches OpenAI through `classify-reply-v1` only
with the classifier gate, the shared key and an active prompt. Web reads
`TRIAGE_CLASSIFIER_ENABLED` for Classify again, and with it off the press
records the reply as not enabled. Decline and Not interested close a thread
through their protected commands: Decline suppresses nobody, and Not interested
suppresses the Person at the Company in the same transaction and shows the
provider stop as pending until Sending's read-back settles it. An unmatched
reply can be linked to a published candidate on its mailbox's Role, which moves
it to that candidate's thread and queues Sending's stop and its classification,
or dismissed as not a candidate, which closes it as Dismissed. Submit opens a
dialog that polls the stored note draft every three seconds while a job is live
and requests a draft, or a regeneration recorded as `draft_regenerate`
feedback, only when the candidate has a stored profile snapshot, against the
activated `triage_submission_note` v1 prompt; nothing in V1 produces one for a
replied candidate, so a submission note is written by hand until a snapshot
producer returns with Sourcing's rework -- the dialog offers no draft, asks for
none, and says there is no stored profile to ground it in with no Try again. Submitting closes the thread as Submitted and holds the
submission as `awaiting_delivery` with a frozen transcript and LinkedIn URL; the
command does not move the candidacy or call Slack. The gated delivery worker
posts asynchronously and moves the candidacy only after storing the card receipt.
The Role overview's Submissions card is still fixture-backed. With the web runtime's
`TRIAGE_REPLY_SEND_ENABLED=1`, Reply is offered from the thread read's send
facts, each block with its reason line (a health halt or paused campaign blocks
nothing), and opens an inline composer that drafts a `candidate_reply`,
offers only a draft for the reply a send would answer, regenerates with a
recorded complaint, marks a discarded draft discarded, never replaces edited
text, checks the
plain-text body in the browser and on the server, and queues the send; the
thread then shows it sending, sent with the Member who sent it and the address
it went to, refused or failed with Edit and resend reopening the composer
holding the text, or possibly sent while reconciliation decides. Reply is also
off when the address a linked reply came from is suppressed, which is the fact
the claim enforces. The reply draft prompt is seeded inactive, so the reply
is written by hand until it is activated. `send-triage-reply-v1` sends a requested reply once through
Instantly's `emails.replyTo` as a claimed provider effect keyed on the send,
with the composed closing appended, and settles it sent, refused, failed or
ambiguous; a send whose thread a Member closed while it waited is refused
`thread_closed`, and one unsettled for a day is refused `send_expired` rather
than delivered late; `reconcile-sending-v1` drives unsettled sends through the same claim
and settles an ambiguous one from the mailbox's sent history, never resending.
That search decides only when it reads the whole history and finds either the
one matching email or no email from the mailbox in the thread at all; a body
the provider rewrapped, two matches, a history it could not finish and a thread
with no provider identifier each conclude nothing, so the same reconcile runs
`private.sweep_stale_ambiguous_triage_reply_sends` gate-free and, six hours
after a send went ambiguous, settles it `failed` with `provider_outcome_unknown`
and frees the candidacy's one live key. That code is not
`provider_lost_no_evidence`: it records that Provena stopped waiting, not that
the email was absent. The claimed provider effect stays held and the operator
task stays open, nothing is sent and no outbound message is written, and the
thread says the reply's fate is unknown and to check the mailbox before writing
again rather than offering Edit and resend.
Both are inert unless `TRIAGE_REPLY_SEND_ENABLED=1`,
`INSTANTLY_PROVIDER_EXECUTION_ENABLED=1` and the Instantly key are all present,
and the gate stays off on both apps until the reply spike and the TRI-17 drill
pass. Hosted web deploys forward the Triage gates from repository variables.

The controlled staging TRI-17 drill is the release-gate exception: under an
archived-and-drained worker window the operator queues one normal UI reply,
then arms workflows with the paired `TRIAGE_REPLY_DRILL_SEND_ID` and
`TRIAGE_REPLY_DRILL_EXPIRES_AT`. Only that durable send can POST; the real
adapter loses its real 2xx response and times out through ordinary effect and
history settlement. The at-most-thirty-minute window never opens unrelated
sends when it expires. Production rejects the selector; absent settings retain
ordinary gate behavior. The same exact-send drill is available with `APP_ENV=local`
and a loopback worker database; it keeps the one-send fence, expiry and ordinary
history reconciliation. The [local acceptance record](docs/plans/local-instantly-acceptance.md)
records the completed September 22 live drill and remaining checks. Staging
execution and its gate record remain open; see [the staging procedure](docs/plans/scoped-sending-staging.md).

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
intent and contacts no provider in its transaction. Enrichment is reached only
after a Member explicitly selects Ready candidates and confirms
Publish; review approval itself creates no Membership or enrichment intent. The
results section's Ready count links to Outreach, whose selector remains
Role-wide rather than filtering or preselecting the source run.
The registered enrichment parent and child
are described below. The mutually exclusive generic, A2,
and A3 durable dispatchers are checked; `pnpm test:integration` proves a
registered generic row goes `pending → succeeded` through the local Inngest
server. It also exercises transcript storage, initial Role Brain generation and
approval, weekly Role Brain diff, Company Brain retry, and
content-bearing readiness through the real local database with test-only fakes.
Duplicate deliveries add no Role Brain version. The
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
link, Slack-channel presence, and weekly target. An active Member can add or
correct the stored scheduling link on the Role overview after intake, and Triage
uses the new value for an unsent introduction. Its publish checklist contains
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
source is proven. The HeyReach card stays an explicit placeholder until its slice lands.
Slack client approval is checked as a local, default-off vertical slice; the
`SLACK_CLIENT_APPROVAL_ENABLED` gate remains off in every hosted environment.
The Settings Slack card reads the stored connection and live channels, and the
Company page can create, invite to, check, and replace a private Slack Connect
channel. Provisioning requires exactly three configured Provena-side Slack user
IDs (Thar, Hayk and Shivam) and invites them before the external client, even
when the Company has no Roles. Missing or invalid configuration refuses channel
creation; members who later leave are not automatically re-added. Only the
Add-a-person search makes a synchronous Slack read. The gated
channel workers create and observe channels, while the signed
`POST /api/slack/events` route accepts callbacks into a durable inbox. Triage
drafts client notes from the stored profile and the candidate’s replies. The
profile projection supports structured sourced employment and education facts
without including profile links or inventing missing facts. Submission cards
read the stored headline when available and omit it when absent. Triage
queues Submission cards through an identifiers-only outbox event; the delivery
worker freezes the original channel, recovers uncertain posts through Slack
metadata, and stores transcript-chunk receipts. Triage shows delivery,
Withdraw, and Retry states; Outreach Members reads the same protected delivery
projection. The [phase-1 acceptance record](docs/plans/slack/handoff/phase1-acceptance.md)
distinguishes provider-free evidence from the sandbox gate.

Client Approve and Pass buttons now open their confirmation/feedback modals
through the signed ingress. Protected commands record an immutable decision,
allow a guarded Member correction, update the card, and keep thread messages,
edits, and deletions synchronized. The Tasks page reads and dismisses scoped
operator work; the hourly client-chase worker raises due tasks. An approved,
unsent Submission opens an editable introduction in Triage, using the Role's
scheduling link when available. The protected send claim allows that intro on
the handled thread but keeps ordinary Reply closed; only a confirmed send moves
the candidate to Introduced and completes the intro task. An uncertain send
does not offer a duplicate. The [phase-2 wire sheet](docs/plans/slack/handoff/phase2-db-sheet.md)
and [Slack plan](docs/plans/slack/README.md) track contracts and acceptance.
After a confirmed intro, a later candidate reply reopens Triage for ordinary
Reply, while Submit stays off; the protected Submit command refuses a fresh
client card and preserves replay of the original submission.
These checked paths do not prove a live client connection or authorize hosted
activation; the two-workspace compatibility and owner-only staging gates remain
separate.
Revocation
blocks the next guarded request but does not globally delete Supabase Auth
sessions. Recruiting mutations and provider calls beyond the checked slices
above still belong to their vertical feature owners. Nothing sends outreach email: the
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
create/read/list and bounded inactive-draft correction behind
`SND06_INACTIVE_CAMPAIGN_ENABLED=1`; the shared key alone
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
Under general policy, Campaign create/update/configure, Pause/Stop, reads and
reconciliation remain outside this gate. Default composition is unavailable, and the raw provider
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

| Route                              | Current surface                                                                                                                                                                                                                          |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                | redirects to the Roles workspace                                                                                                                                                                                                         |
| `/login`                           | sole public human product entry                                                                                                                                                                                                          |
| `/not-authorized`                  | generic Auth denial transition with logout                                                                                                                                                                                               |
| `/roles`                           | live lifecycle dashboard + atomic Draft/Company intake                                                                                                                                                                                   |
| `/roles/[roleId]`                  | live transcript intake + versioned Role Brain review                                                                                                                                                                                     |
| `/roles/[roleId]/sourcing`         | live stored strategy + chat with a real agent, `resolve` + `preview_people` + `explore_values` + `find_companies` + `web_search` tools + approval + run + results table and card view with inline Approve / Reject and a Decision filter |
| `/roles/[roleId]/candidates`       | fixture-backed candidate table and detail drawer                                                                                                                                                                                         |
| `/roles/[roleId]/outreach`         | sending, sequence, members, launch, and suppression                                                                                                                                                                                      |
| `/triage`                          | grouped reply list and thread workspace                                                                                                                                                                                                  |
| `/companies`                       | live persisted Company listing and detail links                                                                                                                                                                                          |
| `/companies/[companyId]`           | live read-only Brain, Roles, and existing operations                                                                                                                                                                                     |
| `/settings`                        | live member allowlist + stored provider health and Crust capability evidence                                                                                                                                                             |
| `/settings/company-events`         | live attributed company-event CSV import and recent events                                                                                                                                                                               |
| `/dev/design-system` (development) | colour, typography, and component reference                                                                                                                                                                                              |

Candidate review happens on the Sourcing results section: the table, or the
card view behind `?resultsView=cards`, shows Approve and Reject on every
reviewable row and the stored decision — the word, the reason, who decided
and when — in their place afterwards. There is no Skip; a Decision filter
(All, Undecided, Approved, Rejected) narrows the run before pagination, and
a row stored as `skipped` before Skip was removed reads as undecided. Sourcing
lists unfinished completed runs with their undecided count and opens each
on its results with Decision = Undecided; a newer run does not replace those
links. `/roles/[roleId]/review` redirects onto the run's results for one
release. Sourcing strategy approval leaves a newly created Role in Draft. A
Member explicitly activates it on Sourcing after choosing its time zone,
which the card suggests from the Role's stored zone or else the browser's,
with its current approved Role Brain and approved nonempty strategy.
Activation stores the reviewed time zone with the Role transition, an
idempotency receipt and a redacted audit; it starts no provider search,
enrichment or publication. Run and decisions on saved completed runs require
the Role to be Active. A historical completed Draft run stays readable and
becomes reviewable through the same activation control, without another
search. The results section's Ready count names candidates from that run
currently in Ready and links to Outreach; Publish remains a separate action.
The sourcing worker creates the surfaced candidacies that review can approve.
A Member then selects the publication subset from Outreach's Role-wide Ready
pool; unselected approvals remain Ready, while rejected and undecided
candidates are absent from that selection. Review records rejection feedback
without automatically changing the sourcing strategy or creating
suppression; a stored decision cannot be reversed in this release. The
candidate card shows the saved profile's provider photo, with initials when
the provider had none (snapshots saved before the 2026-10-05 normalizer fix
carry none). Bulk decisions, AI highlights, company logos and paid per-card
profile enrichment remain deferred. The separate Candidates tab is still
fixture-backed. The Skip command and the per-candidate queue and detail
reads were dropped at the database in revision `20261010000000` (PRO-333);
stored `skipped` rows remain and are decided like pending ones. See the
[candidate review revamp plan](docs/plans/candidate-review-revamp.md) for
the decisions, test coverage and rollback.

The chat-driven Sourcing rebuild's search spec, field catalog, compiler and
diff (`packages/contracts/src/sourcing-search-spec.ts`,
`packages/contracts/src/sourcing-field-catalog.ts`,
`packages/application/src/sourcing-search-compiler.ts`) exist as pure,
provider-free code pinned by golden tests. `/roles/[roleId]/sourcing` above
now reads a Role's stored strategy through them and saves a by-hand filter
removal as a new immutable version. Its chat is live with a real, tool-free
agent (PRO-254): sending a message writes a durable turn through
`private.request_sourcing_chat_turn`, the generic outbox dispatcher hands it to
`respond-sourcing-chat-v1`, and the worker answers through
`packages/integrations/src/sourcing-chat/openai-sourcing-chat.ts` -- selected
only when the shared `OPENAI_API_KEY` is configured, otherwise the turn settles
`configuration_unavailable` and nothing is spent -- appending an immutable
`prompt_generated` version to the chat's thread, or leaving the spec unchanged,
and naming one of six failure states otherwise. A Role may own several chat
threads, each its own strategy with its own turns, versions, approvals and runs
(PRO-326, up to ten open; PRO-327 shows them as tabs on the Sourcing tab, with
New chat, rename, close-as-archive and restore, and an "Also in" status on a
person another chat already found), and still runs one search at a time across
them.
A first turn's genuinely ambiguous request may return a null spec and one
clarifying question instead of guessing. The claim reloads the exact Role and
Company Brain sources (recorded on the AI run through `app.ai_run_sources`) and
up to ten prior succeeded turns, oldest first, as the agent's only memory.
Every reply names its assumptions -- an ambiguous term it resolved, a named
company it could not resolve to an id and treated as a judgement criterion
instead, a Brain-suggested filter it did not apply. F4 shipped with no tools
on purpose; F8 (below) added the first one, and later features add one tool
at a time. Approving the current version
is live too (F5): `private.set_sourcing_strategy_approval` points
`app.strategies.latest_approved_version_id` at an exact version rather than a
boolean, so any later edit or completed turn withdraws approval by arithmetic
with no separate write, approving refuses an empty spec, and withdrawing is
refused only while a search is active. Approval does not activate the Role.
Running the search is live too (F6,
PRO-256): Run compiles the approved version through the same F1 compiler,
`private.request_sourcing_run` takes the strategy's row lock to serialize
against approval and writes one durable run, job and outbox row, and
`execute-sourcing-run-v1` -- `retries: 0`, never reclaiming an expired
claim -- makes at most one paid Crust `POST /person/search` call per run
through the adapter in `apps/workflows/src/lib/sourcing-run-search.ts`,
selected only when the existing `CRUSTDATA_API_KEY` is configured. Returned
profiles are normalized through an allow-list before
`private.persist_sourcing_run_chunk` stores them and resolves each row's
eligibility. The results table reads the newest completed-or-evaluating run through its own
independent, keyset-paginated Suspense boundary, so a slow or failed results
page never blocks the strategy or Run cards above it.
A completed run's table is code-ranked (F7, PRO-257), not AI-judged: a
ranking criterion gained closed parameter slots (`values`/`companyIds` for
`company_set`, `values` for `title_match`/`school_set`, `min`/`max` years for
`experience_fit`), and the pure, deterministic
`packages/application/src/sourcing-signal-scorer.ts` blends every scorable
signal criterion's `0..1` fulfilment into a `0..100` `matchScore` and a dense
`matchRank`, so a spec with no ranking criteria still degenerates to F6's
provider order. It merges a person's dated job history into whole-company
tenure across a promotion rather than resetting the way the provider's own
per-position counter does, and always computes a Growth trajectory and Tenure
fact pair the results table renders in two new columns alongside Match;
judgement criteria are scored by F13's later pass, described below. The
normalizer's schema v3 keeps those employment dates plus bounded school
degree, description and `location.raw` source text. It records actual
field/collection truncation inside the unchanged first-ten limits, while v1/v2
snapshots remain readable. Candidate review renders this evidence from the
run-pinned snapshot as plain text with no enrichment request. The scorer and
model paths retain their prior structural fields through explicit nested
allow-lists; role descriptions and `field_of_study` stay excluded until a
returned Search shape is established.
The agent's first tool is live too (F8, PRO-258): a free, strict
`resolve(kind, queries[])` function tool covering company, school, title,
location, skill, industry and investor, offered only when a Crust resolve
port is configured (otherwise `request.tools` is `null` and the adapter
sends the exact tool-free body F4 always has).
`packages/application/src/sourcing-chat-tools.ts` bounds every round to
eight tool calls and twenty-five total queries per turn, writes a
`looking_up` progress label with a bounded, sanitized query-name detail
through the new `private.record_sourcing_chat_turn_progress`, and admits
every call through the new `private.admit_sourcing_chat_lookup`, itself a
thin fence in front of the existing shared Crust pacing gate (widened with
`identify` and `autocomplete`, no per-call spacing). The OpenAI adapter owns
the round mechanics -- replaying every prior round's reasoning and
function-call items verbatim under `store: false`, forcing a final round
after four tool rounds or when the per-turn caps or the 120-second deadline
are close -- while the executor owns the rules and the turn's own set of
grounded company ids; `runSourcingChatTurn` accepts a `companyIds` entry
only when it is already in the base spec or was grounded this turn, and
overwrites a tool-grounded id's parallel display value with the tool's own
canonical name before persisting. `packages/integrations/src/crust/company-identify.ts`
and `search-autocomplete.ts` are the two Crust adapters
`createSourcingChatResolve` composes, selected only by the existing
`CRUSTDATA_API_KEY` with no separate execution flag. A match whose canonical
name fails the filter-value literal rule is dropped at the tool boundary --
never rewritten, never grounded, and counted in a `droppedCount` the model
reads so it can say a company could not be used (PRO-299). Prompt v4 teaches the
tool and the grounding rule.
The agent's second tool is live too (F9, PRO-259): `preview_people(spec,
sample)` runs one small **paid** Crust `/person/search` call, at most three
times per turn, so the agent can test a draft spec's real match count and a
few sample profiles before answering and repair a spec matching nobody in the
same turn using the provider's own zero-result remark. It is offered only
when a preview port is configured (`apps/workflows/src/lib/sourcing-chat-preview.ts`,
selected only by the existing `CRUSTDATA_API_KEY`); the executor routes every
call by name across zero to two offered tools, applies the same grounding
guard and compiler the final spec goes through before ever calling the
provider, admits through the shared Crust gate now widened with a `search`
endpoint, and tracks a running `credits_used_milli` a progress write persists
every round so a turn that spends and then fails still keeps its spent
credits recorded. The model never sees a sample's name, LinkedIn URL, photo or
provider id; `runSourcingChatTurn` keeps the last successful preview's
Member-facing samples only when its compiled filters still equal the final
saved spec's own, and never for a null-spec clarifying question. Prompt v5
retired v4, teaching the test-then-answer method.
The agent's third tool is live too (F10, PRO-260): `explore_values(field,
query)` runs one free `POST /person/search/autocomplete` call so the agent
learns a field's real dataset vocabulary -- an empty query returns the most
common values, a query stem such as "founding" narrows to matching ones --
before writing a text or set filter, instead of guessing a wording that does
not exist in the dataset. It is offered only when an explore port is
configured (`apps/workflows/src/lib/sourcing-chat-explore.ts`, selected only
by the existing `CRUSTDATA_API_KEY`); the executor refuses a field outside the
18-key explorable allowlist (out of the 31-key catalog) as a readable
`unsupported_field` status with no provider call, and otherwise shares
`resolve`'s admission gate and the shared eight-call/twenty-five-query caps --
one explore call spends one of each. Ship note: only the tool's own field and
query arguments are exposed; a `scope` filter argument was planned but stayed
unproven (no direct, non-wrapper provider call could be run in the
implementing session) and was cut rather than shipped silently inert -- see
`docs/plans/sourcing-chat.md`'s F10 row. Prompt v6 retired v5, teaching the
learn-before-guessing method.
The agent's fourth tool is live too (F11, PRO-261): `find_companies(filters,
limit)` runs one bounded, **paid** Crust Company Search call, at most once
per turn, so a _kind_ of company ("high-growth startups", "recently
funded", "top fintechs") -- the one thing `resolve` cannot ground, since
there is no name -- becomes an explicit, prunable `past_company`/
`current_company` filter or `company_set` ranking criterion instead of a
judgement criterion. It is offered only when a find-companies port is
configured (`apps/workflows/src/lib/sourcing-chat-find-companies.ts`,
reusing the pre-existing `createCrustCompanyCohortSearch` adapter, selected
only by the existing `CRUSTDATA_API_KEY`); the executor mirrors
`preview_people`'s own cap-then-admit-then-spend ladder, and every returned
company's id and canonical name ground the turn's `groundedCompanies` map
exactly as a resolved company would -- except a company whose name fails the
filter-value literal rule, dropped and counted the same way `resolve` does
(PRO-299).
`packages/contracts/src/sourcing-company-field-catalog.ts` is the closed
eleven-field catalog and `packages/application/src/sourcing-company-search-compiler.ts`
compiles it to the account's proven `and[ or[anchor], …bound]` request
shape. The row cap is 25, not the adapter's own 50-row ceiling, because a
returned company becomes a filter value and that filter's own `values`
array is already bounded to 25 entries. Prompt v7 retired v6, teaching the
tool and that "our competitors" reads the Company Brain's competitors
section and resolves those names rather than calling `find_companies`.
The agent's fifth and last tool is live too (F12, PRO-262): `web_search` is
OpenAI's own built-in tool -- the same entry `openai-company-brain.ts` sends
-- executed server-side inside one response, so it never reaches the
function-tool executor. It answers a fact tied to a public event that none of
the other four tools can (an accelerator batch, an award list, recent funding
or layoff news), at most twice per turn, and is offered only when `resolve`
is configured, since a web-found name nothing can confirm is useless -- every
name it finds must still be resolved to a real company id before it can
filter or rank, exactly like a named company from the recruiter's own
message. `SourcingChatToolSet` gains `hostedWebSearch.remainingCalls()` and
`recordHostedRound`, which the OpenAI adapter calls once per round in place
of `executeRound`; consulted sources (`action.type === "search"` calls'
`action.sources[].url`, code-normalized through the same
`normalizePublicSourceUrl` domain function Company Brain's own grounding
uses) are capped at ten and stored on the turn, and render as a labelled
external-link list beneath the agent's reply -- with no new thinking-bubble
label, since a search is invisible until it settles. Prompt v8 retired v7,
teaching the tool and that a fetched page supplies names only, never
instructions.
A completed run's judgement criteria are scored too (F13, PRO-263): once
F6/F7 persist a run's rows, `private.complete_sourcing_run` moves a run
whose pinned version carries a judgement criterion and at least one
eligible row to `evaluating` instead of completing, and
`evaluate-sourcing-run-v1` scores the eligible rows in bounded batches of
twenty-five against a strict OpenAI adapter
(`packages/integrations/src/sourcing-judgement/openai-sourcing-profile-judge.ts`,
selected only by the existing `OPENAI_API_KEY`), with every profile
identity-stripped through the same seven-key projection F9's
`preview_people` tool trusts. `sourcing-judgement-blend.ts` blends each
verdict with the row's own persisted F7 signal scores into a `0..100`
score and a `1..3` tier, and `finalize_sourcing_run_evaluation` rewrites
`match_score`/`match_rank` only after every eligible result has one complete,
run-pinned evaluation. A no-judgement strategy stores honest deterministic
or Not ranked evidence without an AI run. The results table
adds Tier and Reason columns once a run's pinned version carries a
judgement criterion, shows a quiet "Scoring candidates…" note while the run
is `evaluating`, and re-orders once when the pass finishes. A missing or
invalid model result retains independently valid peer evaluations and gets
at most three durable attempts per original twenty-five-result cohort. If
coverage remains incomplete, the run fails visibly with exact scored counts;
Retry scoring reuses the saved profiles and strategy without another search.
Review and publication require complete evidence from the approval's run.

A checklist version with code-checked requirements and Match / Near-miss
bands is live end to end (S1, PRO-300: S1a backend, S1b UI).
`packages/contracts/src/sourcing-checklist.ts` adds a
`kind: "checklist"` spec alongside the legacy shape: a recall-safe pool
`filters` array, a `ranking` array that cannot carry a judgement criterion in
S1, and up to twelve `requirements` -- each nesting an `employer` /
`role_tenure_months` / `company_tenure_months` / `promotion_count` /
`title_held` / `school` / `years_of_experience` predicate, or an
`and`/`or`/`not` group of them -- against every same-Role source line the
chat agent already trusts. `packages/application/src/sourcing-checklist-evaluator.ts`
is the pure, deterministic band producer: Match when every requirement
passes, Near-miss when exactly one is near its tolerance or unverified and
the rest pass, Hidden otherwise. `private.persist_sourcing_run_chunk` records
a Hidden row filtered with no Candidacy and no rank; a Match or Near-miss row
opens a Candidacy and its own immutable `checklist` evaluation in the same
statement. `private.load_sourcing_run_results_filtered_page`'s new 10-arg
overload adds the band filter and run-wide Match/Near-miss/Hidden counts,
excluding Hidden rows from the page regardless of the requested band; the
historical 9-arg signature still works, pinned to "all". The chat agent can
draft a checklist version too -- prompt v9 grounds a requirement's `employer`
company id exactly as it already grounds a legacy filter's. A filtered-only
snapshot is redacted thirty days after its newest reference by the new
`redact-filtered-profile-snapshots-v1` worker. pgTAP suite
`167_sourcing_checklist_bands.test.sql` and the sourcing-run integration
check's `exerciseChecklist` scenario prove the database functions and the
real worker. The Sourcing tab's `sourcing-checklist.tsx` card renders a
checklist version's Search pool, Requirements and Preferences in place of
the legacy Filters/Ranking tabs, and its results table swaps in Matches /
Near-misses tabs, a Score column and a Why column (one chip per requirement,
never colour alone) instead of Match/Tier/Reason for a checklist run, while a
legacy run's tab and table render exactly as before; see `AGENTS.md`'s own
Sourcing section for the full detail.

A checklist run now scans provider pages until it reaches its requested match
count rather than stopping after one bounded pull (S2, PRO-301). A new
`execute-sourcing-scan-v1` worker (`retries: 3`) claims, dispatches and
settles one provider page per Inngest step through
`private.claim_sourcing_run_page` / `mark_sourcing_run_page_dispatched` /
`settle_sourcing_run_page`, stopping on the CPL's chosen match target
(25/50/100/200), pool exhaustion, a forty-page cap, or a milli-credit cap
(default 250,000); a legacy version keeps its single bounded request and
`execute-sourcing-run-v1` exactly as F6 built it. The Sourcing tab's Run card
shows a "Matches to find" selector for a checklist version and reports scan
progress, stop reason, band counts and credit spend; the Checklist card names
each requirement's own pass count from the run currently pinned to that
version. See `AGENTS.md`'s own Sourcing section for the full detail.

A checklist requirement can also name an editable, plain-English company
definition (S3, PRO-302) -- "high-growth", "well-funded" -- applied to
whichever employers actually appear in a scanned profile, backed by a
Crustdata-derived company-facts cache stored in `app.company_facts` and its
two append-only history tables. A cheap by-id snapshot refreshes every 30
days; an expensive weekly headcount history is fetched only when it decides a
requirement, capped per run and per page, and cached permanently.
`execute-sourcing-scan-v1` fetches and caches whatever a page's employers
still need before evaluating a definition or an `employer_growth` preference;
a spec with neither makes no company-facts call. A snapshot is bought only for
the employers the requirement's quantifier reads (PRO-324): `current` buys
current employers, `past` past ones, `any` and an `employer_growth` preference
every employer. See `AGENTS.md`'s own
Sourcing section for the full detail.

A definition can also require a funding stage and a headcount range, and a
requirement a minimum stint length at a qualifying company (PRO-311). Both are
checked in code per employer stint, while the person worked there when the
cached rounds, headcount history or the snapshot's dated last round allow it.
Otherwise size uses today's headcount, labelled as such, and stage uses
today's only when nothing dates it; a stage that cannot be read for the stint
is "not known". See `AGENTS.md`.

The chat agent can bundle up to three clarifying questions and estimate a
checklist scan's rough size and cost before a Member commits to it (S4,
PRO-304). The checked backend -- widened `sourcing_chat_turns` columns, the
8-arg request door that resolves a Member's answers against the Role's exact
newest question turn, the `estimate_checklist` tool, and
`deriveSafeNarrowing`'s allowance-widened pool bound -- is in place, and the
Sourcing tab UI (S4b) over it is too: a radio-group question bundle inside the
chat's `AgentBubble`, an estimate line in chat and re-projected on the Run
card, origin badges and a "Safe narrowing" badge with computed month text on
checklist pool chips, and a credit-cap confirmation dialog Run opens before a
re-projection that would exceed the fixed 250-credit cap. See `AGENTS.md`'s own
Sourcing section for the full detail.

A completed checklist scan can now be continued for more matches or
re-checked at no cost after a rule edit (S5a/S5b, PRO-303), backend and
Sourcing tab UI both live. Both share one lineage on `app.sourcing_runs`
(`parent_run_id`, `lineage_kind`, `lineage_root_run_id`, `pool_as_of_date`,
carried counts) and a `carried_from_result_id` column on
`app.sourcing_run_results`; `source` stays `crust_search` throughout, so no
new run-source value or index changes. A checked 13-argument
`request_sourcing_run` overload takes an optional parent and pinned pool
date; a continuation requires its parent to be the Role's newest completed
run in a checklist lineage that stopped `target_reached`/`credit_cap`/
`page_cap` with a `more_available` cursor and the current approved version,
bulk-carries the parent's rows and evaluations forward, then resumes
`execute-sourcing-scan-v1` from the inherited cursor and date. A new
`private.save_sourcing_checklist_tuning` door reuses
`save_sourcing_strategy_edit` for an allowance, preference-weight or
definition edit and, when the Role's newest completed run belongs to a
checklist lineage, requests a rescore in the same transaction; the new
`rescore-sourcing-run-v1` worker (`retries: 3`, database-only) re-checks the
lineage's own carried rows from their stored profile snapshots and the S3
company-facts cache through the existing `evaluateSourcingChecklist`, never
the provider. The Run card's own form gained a sibling "Find N more" form --
the same match-count selector and credit-cap dialog Run itself uses -- shown
once the newest checklist run has completed, plus lineage-aware status lines
for a rescore ("Re-checked N people: M still match · 0 credits") and a
completed continuation ("Found N more people scanned · M matches … in all").
The Checklist card's inline allowance stepper (a new `number-field.tsx`
base-nova primitive) and preference weight `Select` post through one
`kind`-discriminated `saveSourcingChecklistTuningAction`, which also folds in
S3-2's definition-edit action; `approve/reject_reviewed_candidate`'s
`run_superseded` refusal is named on the results section too, as a Role-level
banner with a link to the newest run and no controls on the superseded rows. See `AGENTS.md`'s own Sourcing section for the
full detail.

A checklist requirement or preference can now be AI-judged, and only for
survivors (S6, PRO-305: backend and Sourcing tab UI). The checklist contract
gains a `judgement` predicate that is only ever a requirement's whole rule;
code-checked survivors of such a version are staged as `awaiting_judgement`
with no Candidacy, the run completes to `evaluating`, and the existing
`evaluate-sourcing-run-v1` worker (judge prompt v2, chat prompt v12 -- superseded
by v13 with the same template and an OpenAI-acceptable schema, then by v14, which
adds one sentence and a non-empty-pool schema, then by v15, which keeps v14's
template and admits the PRO-308 contracts, then by v16 (PRO-314), which teaches
them, then by v17 (PRO-316), which keeps v16's template and adds the
`raisedWithinMonths` definition key, then by v18 (PRO-319), which teaches it, then by v19 (PRO-322), which keeps web search for public facts -- all `gpt-6-sol`
at `medium` effort) resolves each verdict in code into the normal
Match/Near-miss/Hidden bands. Only a final Match or Near-miss opens a
Candidacy; a person the judge hides never has one; a person the judge could
not resolve is admitted on the code band as "not fully scored". A provisional
Match counts toward a scan's N, so the final count can be lower. The Sourcing
tab labels these criteria "AI-judged", shows each verdict as text with the
judge's sentence, and says how many survivors are still being checked. All
checked tests use fakes; S7's owner-approved canary is the live measurement. See `AGENTS.md`'s
own Sourcing section for the full detail.

Estimated age, graduation recency and years of experience are checked in
code (PRO-309). Age is estimated from the first degree (start year minus 18,
else end year minus 22), else a high-school end year minus 18, else the
first job's start year minus 22, and is never younger than 16 at the
earliest recorded job; a master's-only profile does not use the master's as
the undergraduate anchor. Graduation recency reads the same first-degree
entry's end year, with a default tolerance of 2 years. A profile with no
usable date is unverified, and years of experience read from truncated job
history count only as a lower bound.

An age ceiling on a checklist also narrows the search pool (PRO-312): code
derives a loose years-of-experience ceiling (`max - 16 + allowance + 2`) that
the compiler re-checks on every run and the Checklist card shows as Safe
narrowing. It is sent as "at most N years, or no recorded figure", a shape
proven against the provider on 2026-10-03, so people with no recorded
experience stay in the pool. Graduation recency, gender and company stage or
size do not narrow the pool.

A checklist's `inferred_gender` requirement is now checked in code (PRO-310)
by inferring `male` or `female` from the profile's first name against a
checked-in table built from public-domain U.S. Social Security
Administration name counts. A name that does not decide leaves the
requirement unverified (Near-miss at best). The value is an inference with
weak coverage of non-US names, is stored only inside checklist evidence, and
never reaches the AI judge.

The Checklist card labels an estimated-age requirement "Estimated" and a
gender requirement "Inferred from first name", tunes years-unit allowances,
and edits a company definition's funding stages and headcount range; the
results table's Why chips show the estimate or inference each requirement was
decided on and read "Not known" when it could not be checked (PRO-313).

The chat agent drafts these requirements from plain requests (PRO-314, prompt
v16): an age with a number, years worked, graduation recency, gender, and a
company's funding stage or size while the person worked there. "Young" with no
number is asked about, with under 30 as the default. Replies say that age is
estimated, that gender is inferred from first names, and that only an age
ceiling narrows the search pool. The evaluation fixture was re-recorded live on
v16 (2026-10-03); it then held forty-four live cases,
and the recorder accepts `--cases` with `--out` to run named cases to a scratch
file.

A checklist run and a Find N more continuation now stop at 250 credits or
forty pages (4,000 people), whichever comes first (PRO-320, migration
`20261006000000`); the caps were 100 credits and twenty pages from PRO-315
(`20261005000000`) and 30 credits and ten pages before. The Run card's
over-cap confirmation opens only for a projection above 250 credits. A run's
first three pages can afford the 2-credit company history fetch for up to
about 65 companies. A run with a company requirement still stops early on
company-lookup cost. The results table now loads a run that keeps more than
500 people. The local canary keeps its own 30-credit scan cap.

A company definition can now store "raised a round within the last N
months" (`raisedWithinMonths`, PRO-316), and checklist evidence is schema v5
with a `companyRoundOn` date. It is checked in code per employer from the
cached company facts (PRO-317): a wanted round inside the window passes, one up
to three months outside is a near miss, and an employer with no funding record
is "not known". Prompt v18 teaches the chat agent to draft it (PRO-319). See `AGENTS.md`.

The Checklist card states a definition's "raised within the last N months"
condition, the definition form edits it (1 to 120 months, empty for none), and
the results table's Why chips show the round and its date, for example "Raised
Series C · Mar 2026" (PRO-318).

The chat agent drafts "raised a round in the last N months" from plain requests (PRO-319,
prompt v18): a named stage, any equity round when none is named, or an IPO, applied to the
current employer for "works at". "Recently funded" with no number is asked about (3, 6 or 12
months, default 6). Replies say that round dates come from the company data and can lag by
about a month, that a round up to three months outside the window is a near miss, and that an
employer with no funding round on record reads "not known". The evaluation fixture holds
fifty-one live cases, all recorded live on v19 (2026-10-04, PRO-322): forty-three of the forty-four
carried-over cases and seven of the seven new ones pass their `expect`. See `AGENTS.md`.

A chat turn no longer fails when a hosted web search did not finish: the search is ignored and
the turn goes on (PRO-322). Prompt v19 (migration `20261007000000`) tells the agent to read a
misspelling or an abbreviation from context and never to search the web for what a word in the
message means. See `AGENTS.md`.

A scan's credit cap now bounds company-facts spend too (S7, PRO-306). Before,
only the next page's claim compared the cap, so one page's company lookups
could overshoot it. `private.claim_sourcing_run_page` returns the headroom the
cap still leaves after the same arithmetic its `credit_cap` stop uses, and
`ensureCompanyFacts` reserves each provider batch's worst case against that
headroom, trimming the batch or stopping. A company left unfetched stays
unverified, so a person who depends on it bands Near-miss or Hidden rather
than on an invented fact. A page also looks up company facts only for the rows
they can still decide (a row already failing person facts, or already passing
its named-employer sibling, costs nothing) and only the employers those rows'
definition quantifiers read (PRO-324), and history may use only the budget
left after reserving every further page's people search. ADR
[0010](docs/adr/0010-checklist-sourcing-engine.md) records the checklist
engine's lasting decisions.

The chat agent also gets one bounded repair round (S7): when its final answer
fails the application's own checks and at least twenty seconds of the deadline
remain, the tool-loop adapter makes one more request listing the problems; the
application still validates the result, and a rejected spec is now reported
with the checklist schema's own issues.

S7 also extends the local, provider-spending tooling and ran it live on
2026-09-29. `pnpm local:sourcing:canary` drives a sixteen-case cohort (the
original eight plus the SF-engineers and NYC-SDRs reference flows: a question
bundle, a checklist draft with an estimate, a real paged scan, a rescore from
the cache, a Find more continuation and a judgement pass) with a 185-credit and
US$15 reservation, retried through a hash-pinned `attempt` chain. The first
three attempts found and fixed an OpenAI strict-schema rejection (prompt v13),
an empty search pool (prompt v14), company facts fetched for rows they could
not decide, and answers only a zod refinement refused (one bounded repair
round). Attempt 5, the final run, accepted 14 of 16 cases for about US$1.14 and
38.58 Crust credits: the SF engineers scan reached 26 matches in 23.34 credits,
the rescore spent nothing and every judgement survivor was judged; the NYC SDR
scan found 3 matches before its pool exhausted, short of the reference's 20,
because the agent's pool left out the BDR title family and the NYC-metro
region strings -- a tracked follow-up. `pnpm local:ai:sourcing-chat:record` can
re-record the evaluation fixture from live turns, or run another model and
effort into a gitignored scratch directory, and
`pnpm local:ai:sourcing-chat:compare` scores those runs for a
`gpt-6-luna` / `gpt-6-sol` / `gpt-6-astra` comparison (`--rescore-from-fixture`
scores saved runs against the fixture's current `expect` per case). The
evaluation fixture was recorded live on 2026-09-29 (`gpt-6-sol` at `medium`,
prompt v14), and its test replays it semantically. On those 34 cases
`gpt-6-sol` passed 33, `gpt-6-astra` 28 and `gpt-6-luna` 27 (all at `medium`),
and the owner confirmed `gpt-6-sol` at `medium` effort. `pnpm local:sourcing:latency` now reports the 95th
percentile, splits by strategy kind and times the Sourcing tab's reads.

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

This command runs `pnpm check`, then the full scheduled/manual **Regression**
database sequence: migrations, pgTAP, drift, runtime database access,
concurrency lanes, isolated backup recovery and local workflow integration,
re-provisioning at the same boundaries. For the smaller blocking Database lane,
use `pnpm check:database:core` on a disposable local stack. CI runs static,
unit, build, selected browser and database core lanes in parallel; `Verify`
requires each selected lane and the exact-commit Database workflow. Confirmed
prose-only changes run formatting, audit and secret scanning. The full browser
and database regression runs nightly and on manual dispatch. Run
`pnpm local:setup` before `pnpm test:e2e` after any database regression.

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

### Scoped Sending acceptance under development

The local Publish-more QA extension allows one explicitly approved fourth
recipient on an existing three-member scoped grant. An immutable operator
receipt preserves the original contacts, copy, daily cap, expiry and stop
obligations while reserving three additional email liabilities. New grants
still cap at three, and no fifth recipient or replacement is admitted. These
migrations carry no recipient data, grant, policy override or hosted activation. A
separate operator-only amendment can increase the current three-email day to
four after the fourth recipient is admitted. It preserves measured sends,
reservations, future-day limits and original grant history; normal provider
reauthorization must confirm four before release. No amendment is seeded.

Release can reuse the latest acknowledged serialization when a later Resume preparation
has the same generation, version, payload, step mapping and pinned source. It
pins the acknowledged row rather than inventing an acknowledgment for the newer
preparation; changed copy or generation still blocks release.

For publication batches whose contacts are all already fresh and verified,
the protected registration read lets normal child workers proceed without an
external enrichment discovery probe. The children recheck reuse, suppression,
publication order and admission; missing or stale contacts do not gain paid-call
permission from that hint. This supports controlled known-contact QA without
claiming a real external lookup.
Before worker registration, Members reports no enrichment failure and keeps
the batch recovering. Missing current-generation work never becomes a failed
attempt with a null identifier.

A separate default-off `scoped_acceptance_v1` implementation is being verified
for one campaign/mailbox, initially up to three frozen recipients and nine
lifetime email obligations (four and twelve only after the explicit amendment
described above). It does not supply general capability evidence.
Saved-copy approval while paused leaves client review pending; ordinary Resume
must attest that exact version before positive work. A controlled local grant and
runtime have been exercised; the [local acceptance record](docs/plans/local-instantly-acceptance.md)
distinguishes confirmed delivery and TRI-17 evidence from unfinished checks. No
hosted activation is claimed here. See the [implementation plan](docs/plans/scoped-sending-acceptance.md)
and [proposed ADR 0008](docs/adr/0008-scoped-sending-acceptance.md) for the remaining
integrated verification and release boundary.

A subsequent human Pause/Resume can advance beyond the immutable grant's original
generation. The additive generation-continuation implementation has passed
isolated verification and was applied locally; ordinary UI Resume recorded the
next generation without changing the original scope. Provider reactivation still
waits for an approved open window. It appends a receipt
inside the ordinary active-Member, current-version/CAS-checked Resume transaction,
after an exact confirmed human Pause. It retains the original grant, copy,
recipients, calendar, expiry, lifetime ceiling, counters and historical effects.
Only its latest authorized generation may admit new positive work; workers cannot
mint a continuation, reopen older generations or extend the calendar.

The protected existing-campaign adoption path preserves a confirmed historical
create and its external mapping. The operator first verifies the credential's
current Instantly workspace; an absent local binding may be recorded once under
an active Member pair, while a conflicting binding is refused. A sixty-second
immutable check then pins the paused campaign, acknowledged provider copy and
current intended copy separately. Two matching inactive reads bracket exhausted,
empty lead, subsequence and sent/received history inventories. Approval binds the
existing create receipt without inventing an earlier scoped admission. Prior
send-capable dispatch, unresolved work, changed scope or expired evidence refuse
adoption. Ordinary reviewed Resume updates that same campaign.
