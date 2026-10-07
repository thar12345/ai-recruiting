# Provena OS Environments, Secrets, and Deployment

**Status:** Accepted target implementation contract; staging and the lower-cost production Supabase/Vercel foundation are provisioned. Production Inngest registry sync and the infrastructure canary have passed, but the first complete production release still awaits the current web readiness contract. Hosted Auth/provider activation, live AI smoke tests, hosted telemetry verification, the recovery project, live AWS backup stack, and the first production recovery drill remain pending.<br>
**Last updated:** October 7, 2026<br>
**Decision:** [ADR 0002](./adr/0002-vercel-deployment-topology.md) defines two Vercel deployables

This document defines environment isolation, every boot-time variable, and the release order. It complements [Supabase Implementation](./SUPABASE_IMPLEMENTATION.md) and [Inngest and Integration Contracts](./INNGEST_AND_INTEGRATION_CONTRACTS.md).

## Environment topology

| Environment  | Purpose                                  | Data                                     | External side effects                               |
| ------------ | ---------------------------------------- | ---------------------------------------- | --------------------------------------------------- |
| `test`       | unit/component/process tests             | in-memory or disposable local Supabase   | fakes only                                          |
| `local`      | full developer stack                     | deterministic synthetic local Supabase   | fakes by default; explicit developer sandbox opt-in |
| `staging`    | shared integration and release candidate | synthetic/non-production hosted Supabase | provider sandbox/test accounts only                 |
| `production` | live internal operations                 | client/candidate data                    | production providers                                |

There is no hosted pull-request environment in V1. Pull requests run local Supabase core checks, focused fake-provider browser smoke, and static/unit/build checks; full regression is nightly and manual. This avoids shared-schema drift, copied PII, surprise outreach, and per-branch credential sprawl. Add Vercel/Supabase/Inngest branch environments later only with isolated databases and side effects disabled by default.

Codex development containers use `APP_ENV=local` and disposable Supabase, not
the shared hosted staging resources. The checked
[cloud setup scripts](./CODEX_CLOUD_ENVIRONMENT.md) install tools, provision the
local runtime logins, and verify a same-namespace nested Docker daemon when
running in Linux containers. They configure no hosted project or provider
account, copy no operator credentials, and introduce no application environment
variable. The managed runtime tested September 6, 2026 cannot satisfy that Docker
preflight. Its separate tooling bootstrap supports code/unit/static/build work;
database and browser acceptance require GitHub CI or a supported local host.
Operational CLIs do not confer hosted account access. See the cloud guide for
the separate, operator-owned agent-phase GitHub credential decision.

Provision these hosted resources:

| Platform      | Staging                                              | Production                                               |
| ------------- | ---------------------------------------------------- | -------------------------------------------------------- |
| Supabase      | one East US project                                  | one East US project on a paid backup-capable plan        |
| Vercel        | `provena-web-staging`, `provena-workflows-staging`   | `provena-web-production`, `provena-workflows-production` |
| Inngest Cloud | `staging` environment/app `provena-workflows`        | `production` environment/app `provena-workflows`         |
| Sentry        | staging environment in web/workflows projects        | production environment in web/workflows projects         |
| Slack         | a development app/workspace and test Connect channel | one Provena-owned production app/workspace               |
| Providers     | sandbox/test workspace or disabled fake              | scoped production accounts after each capability gate    |
| AWS backup    | none                                                 | retained S3/KMS foundation in `us-east-1`                |

All Vercel Node functions execute in `iad1`, aligned with the selected Supabase North Virginia region. Railway does not exist in V1.

Recovery uses a third, permanent Supabase project in `us-east-1`, separate from
the staging and production rows above. It is a no-traffic database target for
manual drills, not a deployable environment: it receives no Vercel/Inngest
runtime, Auth-provider, Storage-bucket, Vault, Slack, or provider configuration.
No recovery project exists today.

## Deployable mapping

### `apps/web`

- Vercel Root Directory: `apps/web`
- Framework preset: Next.js
- Install command: `corepack enable pnpm && pnpm install --frozen-lockfile`
- Build command: `pnpm --workspace-root build` (including deterministic database
  client generation)
- Node version: the repository's `.node-version`
- Region: `iad1`
- Routes: operator application, `/auth/callback`, `/api/slack/events`, `/api/health`, `/api/ready`
- Database login: active `provena_web_login_blue` or `provena_web_login_green` slot through Supavisor transaction mode

### `apps/workflows`

- Vercel Root Directory: `apps/workflows`
- Framework preset: Next.js
- Install command: identical root frozen install
- Build command: `pnpm --workspace-root build:workflows` (including deterministic database client generation)
- Node version and region: identical to web
- Routes: `/api/inngest`, `/api/internal/sending-orders`, `/api/webhooks/instantly/[connectionPublicId]`, `/api/health`, `/api/ready`; no operator pages
- Database login: active `provena_worker_login_blue` or `provena_worker_login_green` slot through Supavisor transaction mode
- `maxDuration`: initially 300 seconds on the Inngest route; durable functions split longer work into bounded steps/waits

Commit each app's `vercel.json` with region/framework settings and use Next.js route-segment configuration for runtime/max duration. Vercel project IDs are GitHub environment secrets, not committed `.vercel` directories.

## Secret classes

1. **Public build configuration:** browser-visible and explicitly prefixed `NEXT_PUBLIC_`. It may identify an environment/project but never grants privileged access.
2. **Static runtime secrets:** required to boot one deployable and stored in that platform's per-environment secret store, or held by a protected release environment and forwarded only as deployment-scoped runtime values.
3. **Dynamic provider credentials:** created/rotated while the product runs and stored in Supabase Vault under [ADR 0003](./adr/0003-provider-credential-storage.md).
4. **Release-only and backup credentials:** exist only in protected GitHub environments and never enter a runtime deployment. Protected deployment copies of runtime secrets remain class 2 even when GitHub holds their source values.

Never place secrets in GitHub Actions command output, Vercel build logs, Sentry context, Inngest events, `.env.example` values, screenshots, shell history, or committed fixtures.

## Exact environment-variable catalog

`packages/config` validates each deployable's exact projection at its composition
boundary. Web configuration is loaded at request composition, and workflow
configuration is loaded when `/api/inngest` handles a request, so candidate
builds need no runtime secrets. The narrow readiness projections validate lazily
per request so invalid state can return the fixed `initializing` response without
exposing an error.
`APP_ENV` is always explicit and cannot be inferred from `NODE_ENV`.

### Shared non-secret variables

| Variable                               | Values/purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Consumers                |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| `APP_ENV`                              | `local`, `test`, `staging`, or `production`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | both apps                |
| `APP_VERSION`                          | immutable Git SHA injected by release                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | both apps                |
| `APP_ORIGIN`                           | canonical absolute web origin, no trailing slash                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | web; workflows for links |
| `WORKFLOWS_ORIGIN`                     | canonical absolute workflow origin; required by workflows when Instantly webhook auth is configured                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | both apps; release/smoke |
| `WORKFLOWS_INTERNAL_BASE_URL`          | origin the web app calls for internal workflow routes; HTTPS hosted, `http://127.0.0.1:3001` locally                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | web                      |
| `LOG_LEVEL`                            | `debug` local; `info` hosted; `warn` emergency only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | both apps                |
| `OTEL_SERVICE_NAME`                    | `provena-web` or `provena-workflows`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | matching app             |
| `NEXT_PUBLIC_APP_ENV`                  | safe environment label for browser diagnostics                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | web                      |
| `NEXT_PUBLIC_SUPABASE_URL`             | environment Supabase project URL                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | web browser/server       |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | publishable Auth/Storage key                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | web browser/server       |
| `SENDING_RELEASE_ENABLED`              | exact `1` admits public Launch/Resume controls in web and selects the sole lead-release adapter only with the other worker/provider gates; absent/blank defaults those paths off; authenticated fenced Pause remains available                                                                                                                                                                                                                                                                                                                                                             | both apps                |
| `SENDING_AUTHORITY_POLICY`             | absent/blank or `general_v1` retains general capability evidence; exact `scoped_acceptance_v1` selects one protected scoped grant; invalid/mixed configuration refuses startup                                                                                                                                                                                                                                                                                                                                                                                                             | workflows                |
| `SENDING_SCOPED_GRANT_ID`              | required UUID only with `scoped_acceptance_v1`; forbidden with general policy; config does not create permission or enable provider/release gates                                                                                                                                                                                                                                                                                                                                                                                                                                          | workflows                |
| `TRIAGE_REPLY_DRILL_SEND_ID`           | staging or local-with-loopback-database exact durable Triage reply-send UUID; paired with expiry; withholds all unrelated reply POSTs before claim; not a provider permission                                                                                                                                                                                                                                                                                                                                                                                                              | workflows                |
| `TRIAGE_REPLY_DRILL_EXPIRES_AT`        | paired ISO UTC expiry no more than thirty minutes ahead; after expiry positive sends stay withheld and ordinary history reconciliation remains; absent pair defaults off; see [staging drill procedure](plans/scoped-sending-staging.md)                                                                                                                                                                                                                                                                                                                                                   | workflows                |
| `INSTANTLY_PROVIDER_EXECUTION_ENABLED` | exact `1` permits any outbound Instantly adapter only with `INSTANTLY_API_KEY`; absent/blank keeps order, simulation, reconciliation, warm-up, campaign, lead-control, webhook-management and history reads unavailable                                                                                                                                                                                                                                                                                                                                                                    | workflows                |
| `CONTACT_ENRICHMENT_ENABLED`           | exact `1` selects paid member enrichment only with `CRUSTDATA_API_KEY`; absent/blank leaves key-only discovery available                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | workflows                |
| `TRIAGE_CLASSIFIER_ENABLED`            | exact `1` with `OPENAI_API_KEY` lets intake request classification and, with an active prompt, selects OpenAI reply classifier and drafter; web passes it to Classify again; absent/blank (default) requests none, records a Classify again press on the reply as not enabled (TS23) without queuing work, and fails any job as `configuration_unavailable`. Web cannot see the workflows-only key, so never set the gate on web unless workflows holds `OPENAI_API_KEY`: Classify again would queue jobs that fail `configuration_unavailable`, at most three per reply, spending nothing | both apps                |
| `TRIAGE_INBOX_ENABLED`                 | exact `1` opens the Triage tab, its sidebar unread badge and its Server Actions; absent/blank (default) keeps the unavailable screen, makes no badge read and leaves Outreach and Settings copy unchanged                                                                                                                                                                                                                                                                                                                                                                                  | web                      |
| `TRIAGE_REPLY_SEND_ENABLED`            | exact `1` on workflows, with `INSTANTLY_PROVIDER_EXECUTION_ENABLED=1` and `INSTANTLY_API_KEY`, selects the Instantly reply-send adapter for `send-triage-reply-v1` and the stuck and ambiguous reply-send steps in `reconcile-sending-v1`; exact `1` on web offers Triage's Reply composer and is passed to `request_triage_reply_send`, which refuses `reply_send_disabled` while it is off. Absent/blank (default) claims no send, calls nothing and reads no sent history. Keep it off on both apps until the TRI-13 reply spike has passed                                             | both apps                |
| `SLACK_CLIENT_APPROVAL_ENABLED`        | exact `1` opens the Slack client-approval path: web verifies Slack requests and opens the Approve/Pass modals, workflows post and update submission cards; it requires `SLACK_SIGNING_SECRET` and `SLACK_BOT_TOKEN` on web, plus those two values and `SLACK_CORE_MEMBER_USER_IDS` on workflows. Configuration refuses startup by name when a required value is missing. Absent/blank (default) keeps every Slack call answering `provider_not_configured` and the credentials may stay unset                                                                                              | both apps                |
| `FEATURE_CLAY_FALLBACK`                | `false` until measured activation decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | workflows                |
| `FEATURE_HEYREACH_REPLY_SEND`          | `false` until provider gate passes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | workflows                |

The scoped selector and grant identifier are nonsecret GitHub environment
variables. The protected release validates their pair and forwards both only
to the workflow runtime. Neither value is a browser input or a permission grant;
the operator command must first create the exact immutable database authority.
The general policy remains the default when both are absent. Staging rollout
and maintenance evidence are recorded in the
[scoped Sending staging runbook](plans/scoped-sending-staging.md).
The manual maintenance-preparation and scoped-health workflows use the existing
protected staging credentials and require successful checks on their exact
`main` revision. They add no runtime flag or new secret: maintenance preparation
only restores the recorded bootstrap routing; the health command consumes the
Instantly key privately for one GET and a fenced database observation. It does not
activate the provider runtime or mint a sending grant.

Feature flags default false, are parsed as exact strings, and may never bypass suppression, warmup, publication, Brain approval, client Pass feedback, or introduction review.

### `apps/web` secrets

| Variable                             | Purpose                                                                                                                                               |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                       | active blue/green `provena_web_login_*` Supavisor transaction URL                                                                                     |
| `INNGEST_EVENT_KEY`                  | sends versioned best-effort outbox-wake events only by application policy; does not authenticate `/api/inngest` invocations                           |
| `SLACK_SIGNING_SECRET`               | raw-body verification for Events API/interactivity                                                                                                    |
| `SLACK_BOT_TOKEN`                    | bot token for the two Slack calls web makes itself, opening a decision modal and answering privately; required with `SLACK_CLIENT_APPROVAL_ENABLED=1` |
| `HEALTHCHECK_TOKEN`                  | at least 64 characters; bearer token for `/api/ready`                                                                                                 |
| `INTERNAL_SERVICE_TOKEN`             | shared with workflows; at least 32 characters hosted; bearer token the web app presents to internal workflow routes                                   |
| `SENTRY_DSN`                         | server error and structured-log destination                                                                                                           |
| `NEXT_PUBLIC_SENTRY_DSN`             | browser error destination; safe to expose by design                                                                                                   |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | trace exporter endpoint                                                                                                                               |
| `OTEL_EXPORTER_OTLP_HEADERS`         | exporter authorization header; never log                                                                                                              |

The web app holds the Slack bot token only for the interactive replies its signature-verified ingress route makes itself, through `@provena/integrations/slack/interactive`; posting, updating and every other Slack Web API call live behind `@provena/integrations/slack/execution`, which the web ESLint boundary refuses.

### `apps/workflows` secrets

| Variable                             | Purpose                                                                                                                                                                                                                                                                                     |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WORKER_DATABASE_URL`                | active blue/green `provena_worker_login_*` Supavisor transaction URL                                                                                                                                                                                                                        |
| `INNGEST_EVENT_KEY`                  | publish typed events                                                                                                                                                                                                                                                                        |
| `INNGEST_SIGNING_KEY`                | verify signed Inngest runtime invocations                                                                                                                                                                                                                                                   |
| `INNGEST_SIGNING_KEY_FALLBACK`       | zero-downtime signing-key rotation                                                                                                                                                                                                                                                          |
| `OPENAI_API_KEY`                     | shared workflows-only Brain, campaign-copy, sourcing chat and sourcing judgement credential                                                                                                                                                                                                 |
| `CRUSTDATA_API_KEY`                  | optional workflows-only Crust discovery and contact-enrichment credential                                                                                                                                                                                                                   |
| `CONTACT_ENRICHMENT_ENABLED`         | nonsecret exact-`1`, default-off gate for paid member enrichment                                                                                                                                                                                                                            |
| `INSTANTLY_API_KEY`                  | optional global Instantly API credential; absent means no adapter                                                                                                                                                                                                                           |
| `SND06_INACTIVE_CAMPAIGN_ENABLED`    | nonsecret exact-`1`, default-off gate for inactive campaign create/read/list                                                                                                                                                                                                                |
| `INSTANTLY_WEBHOOK_SECRET`           | static bearer for the workflows intake route; configured exactly with the API key                                                                                                                                                                                                           |
| `SLACK_BOT_TOKEN`                    | bot token for every other Slack Web API call; required with `SLACK_CLIENT_APPROVAL_ENABLED=1`                                                                                                                                                                                               |
| `SLACK_CORE_MEMBER_USER_IDS`         | workflows-only, comma-separated IDs for Thar, Hayk and Shivam; exactly three distinct IDs required when `SLACK_CLIENT_APPROVAL_ENABLED=1`. Set the environment's GitHub Actions variable before activating the gate; the deployment preflight validates it and passes it only to workflows. |
| `HEYREACH_API_KEY`                   | read-only polling credential where scoped account auth is static                                                                                                                                                                                                                            |
| `CLAY_API_KEY`                       | optional; absent unless fallback is enabled                                                                                                                                                                                                                                                 |
| `HEALTHCHECK_TOKEN`                  | at least 64 characters; bearer token for `/api/ready`                                                                                                                                                                                                                                       |
| `INTERNAL_SERVICE_TOKEN`             | shared with web; at least 32 characters hosted; verifies internal routes                                                                                                                                                                                                                    |
| `SENTRY_DSN`                         | workflow error and structured-log destination                                                                                                                                                                                                                                               |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | trace exporter endpoint                                                                                                                                                                                                                                                                     |
| `OTEL_EXPORTER_OTLP_HEADERS`         | exporter authorization                                                                                                                                                                                                                                                                      |

Before enabling Slack in a hosted environment, confirm each configured ID
belongs to the installed Provena workspace. Inspect existing client channels
and add any missing core members with a targeted, channel-specific invite.
Provisioning adds the trio to new and replacement channels; it does not
backfill earlier channels or automatically re-add someone who later leaves.
The connected QA channel needs this one-time check when Hayk's and Shivam's
exact Slack IDs are known.

Sentry and OTLP export are optional in `local` and `test`; empty local values
disable export while Pino continues to emit readable logs. In `staging` and
`production`, each server projection requires `SENTRY_DSN` and the paired
`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`/`OTEL_EXPORTER_OTLP_HEADERS`. Hosted web also
requires `NEXT_PUBLIC_SENTRY_DSN`. Placeholder values are not acceptable.

Company Brain activation additionally requires the OpenAI project to permit the
pinned `gpt-5.6-luna` Responses model and web-search tool, an environment-owned
rate/spend cap, and Security/Privacy approval to send only Company name and
optional normalized domain to public-web research. The adapter is foreground,
uses strict output, requires web search, caps tool calls at four and output at
4,000 tokens, sets `store: false`, times out after 30 seconds, and disables SDK
retry. Absence of `OPENAI_API_KEY` is supported: the worker makes no network
call and persists the controlled `configuration_unavailable` state.

F12 (PRO-262) extends the same web-search entitlement to the sourcing chat
agent: `respond-sourcing-chat-v1` may now offer OpenAI's built-in `web_search`
tool on the same `OPENAI_API_KEY`, gated only by whether the `resolve` tool is
configured (transitively, `CRUSTDATA_API_KEY`), with no execution flag of its
own and no rate/spend cap beyond the existing two-search-per-turn,
eight-call-per-turn bounds already enforced in code. What leaves this
deployable through it is narrower than Company Brain's own use: the model
writes its own search queries (a public company cohort, an event or a list --
the prompt instructs it never to write a person's name, the Member's message
verbatim, or client-confidential Brain text into a query), and only a
consulted page's own URL and title return, never fetched page content. The
same Security/Privacy approval Company Brain's paragraph names applies before
enabling hosted web search for this account; hosted web deploys forward the
existing `OPENAI_API_KEY`/`CRUSTDATA_API_KEY` pair with no additional
variable.

F13 (PRO-263) adds a second sourcing consumer of the same key with no
execution flag of its own: `evaluate-sourcing-run-v1` selects
`createOpenAISourcingProfileJudge` only when `OPENAI_API_KEY` is configured
and an active `sourcing_profile_judgement` prompt exists, and fails closed as
`configuration_unavailable` otherwise. Each batch call is identity-stripped
(no name, LinkedIn URL, photo or provider id) and addressed only by an opaque
per-batch reference, `store: false`, `maxRetries: 0`, following the reply
classifier's own shape; a batch's own bounded local retries
(`runSourcingJudgementBatchWithRetries`) are application-layer, not SDK
retries, so a persisted step error never carries profile or criterion text.

`CRUSTDATA_API_KEY` is optional and appears only in the workflows runtime
projection as `crustDataApiKey`; it is excluded from web and browser projections.
The Contact Enrichment composition selects unavailable discovery and enrichment
ports without it. With the key alone, the scheduled reconcile worker may perform
at most two GETs for permissions and credits under one ten-second deadline while
the paid member port stays unavailable. Exact-`1`
`CONTACT_ENRICHMENT_ENABLED` plus the key selects that paid port; admitted
publication work may then perform the bounded contact request. Explicit access
to the endpoint and both personal-email leaves is required; unknown credits
remain unknown, and partial evidence never permits paid work. A positive
discovery charge returns `provider_discovery_billed` and persists the billing
stop before another cadence. Staging and production workflows forward the
optional secret and nonsecret execution gate only to the workflows deployable;
this repository sets no hosted value. Local/CI provider-free commands explicitly blank the key,
including when inherited or present in Next.js local files. Hosted placeholder
values are rejected by configuration validation. Entitlement and approved live
proof remain the separate [Crust release gate](./plans/outreach/operator-inputs.md).

The manual Crust probe has a separate server-only `@provena/config/crust-probe`
projection of that one key. Importing it reads nothing; preview and the
unavailable paid mode exit before loading it. An explicitly authorized
`--phase-a` invocation loads the key only after selecting the free account-read
mode. The checked `--enrich` mode cannot be enabled by a CLI flag or confirmation:
reviewed provider evidence must first establish a request-side total ceiling of
two credits despite possible plural matches. No hosted setting, release
activation or automated probe invocation is added, and neither probe phase ran
here. The optional secret forwarding described above is inert while the GitHub
environment secret is unset.

`SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, and `SENTRY_PROJECT` are build-only inputs
to the Sentry Next.js plugin. They upload release source maps for the exact
`APP_VERSION`, and the uploaded maps are deleted from the build artifact. These
three names are forbidden from runtime projections and Vercel `--env` input.

`INSTANTLY_API_KEY` and `INSTANTLY_WEBHOOK_SECRET` are static, workspace-wide workflows secrets held in Vercel under [ADR 0003](./adr/0003-provider-credential-storage.md), not Vault credentials. They are optional as a pair, and hosted configuration rejects placeholder values. Retaining the pair does not permit an outbound call: `INSTANTLY_PROVIDER_EXECUTION_ENABLED=1` is the global, exact-literal provider-execution decision and defaults off. Lead release additionally requires the narrower `SENDING_RELEASE_ENABLED=1` gate; web parses the same exact value before admitting Launch/Pause/Resume intent, while inactive campaign creation additionally requires `SND06_INACTIVE_CAMPAIGN_ENABLED=1`. Enabling web admission alone does not select a provider adapter or bypass worker gates. The checked staging release forwards that shared nonsecret gate to both deployables. Authenticated web and workflow readiness each report their resolved boolean, and candidate plus canonical checks compare it with the reviewed GitHub variable so split configuration fails the release. Production web forwarding and its matching readiness checks remain a separately authorized production release prerequisite; the workflow side is already checked. `INTERNAL_SERVICE_TOKEN` is one shared value forwarded to both deployables; rotate it in both in the same release. If a provider issues per-Company/OAuth credentials, remove that credential from static variables and store it in Vault. Config validation rejects `FEATURE_CLAY_FALLBACK=true` without `CLAY_API_KEY` and rejects production with any `FAKE_*` adapter mode.

### Local-only variables

| Variable               | Value/purpose                                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `INNGEST_DEV`          | `1`                                                                                                                        |
| `INNGEST_BASE_URL`     | `http://127.0.0.1:8288`                                                                                                    |
| `PROVIDER_MODE`        | `fake` by default; `sandbox` only with explicit developer credentials                                                      |
| `DATABASE_URL`         | local `provena_web_login` URL generated by setup                                                                           |
| `WORKER_DATABASE_URL`  | local `provena_worker_login` URL generated by setup                                                                        |
| Supabase public values | only `API_URL` and `PUBLISHABLE_KEY` from pinned CLI status JSON; written to ignored root/web projections only when absent |

Real provider credentials belong in the developer's password manager and uncommitted `.env.local`; `.env.example` contains names and safe fake values only.

For local AI work, `OPENAI_API_KEY` belongs only in
`apps/workflows/.env.local`. `pnpm local:ai:configure` accepts it through hidden
TTY input and atomically preserves that file's other settings; it never copies
the value to the root or web projections. The root file is insufficient for the
workflows process. Configuration alone does not prove the running process
loaded the value or authorize queued work, so follow the local backlog and
restart procedure before execution.

`pnpm local:setup` validates both web and worker projections, writes
`.env.local`, `apps/web/.env.local`, and `apps/workflows/.env.local` with mode
`0600` when absent, and preserves existing files. The root file supports
repository-level orchestration; each app file receives only its deployable's
runtime database URL.
The command does not persist owner credentials or any secret-bearing fields
returned by Supabase status. `.env.example` is a reference contract rather than
an input that setup copies or splits. Provider configuration remains
feature-owned and is not emitted by this command.

The optional `.provena-local-members.json` file is a separate ignored,
mode-`0600` personal-data file for exactly three manual Google OAuth operators.
It is written interactively by `pnpm local:members:configure`, is never copied
into a deployable environment projection, and must not be force-added or
uploaded as an artifact. The corresponding sync accepts no environment or
database target and runs only during interactive configuration and as a
preflight to the documented local web development command; hosted releases, CI,
migrations, seeds, and browser tests do not read it. Read-only empty-Member
preflights at the root test commands and within Playwright's held local lifecycle
session block database/Auth/browser tests before configured addresses could
enter their output or artifacts.

### GitHub environment automation secrets

| Variable/secret                            | Scope                                                                                                             |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `SUPABASE_ACCESS_TOKEN`                    | staging or production project management/release                                                                  |
| `SUPABASE_ORG_ID`                          | exact organization that owns the target project                                                                   |
| `SUPABASE_PROJECT_REF`                     | exact target project                                                                                              |
| `PROVENA_GITHUB_ENVIRONMENT`               | fixed protected-environment marker for the future production Member bootstrap job                                 |
| `PRODUCTION_SUPABASE_PROJECT_REF`          | production ref used only to reject a recovery-target collision                                                    |
| `STAGING_SUPABASE_PROJECT_REF`             | staging ref used to reject production/recovery target collisions                                                  |
| `SUPABASE_REGION`                          | exact target region; currently `us-east-1`                                                                        |
| `DIRECT_URL`                               | target owner URL via direct or port-5432 session mode; TLS required                                               |
| `WEB_DATABASE_URL`                         | active-slot web login through port-6543 transaction mode                                                          |
| `WORKER_DATABASE_URL`                      | same-slot worker login through port-6543 transaction mode                                                         |
| `NEXT_PUBLIC_SUPABASE_URL`                 | browser-safe environment Supabase URL; web build/runtime                                                          |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`     | browser-safe publishable key; web build/runtime                                                                   |
| `VERCEL_TOKEN`                             | expiring access token scoped to the Provena team                                                                  |
| `VERCEL_ORG_ID`                            | Provena Vercel organization                                                                                       |
| `VERCEL_WEB_PROJECT_ID`                    | environment's web project                                                                                         |
| `VERCEL_WEB_ORIGIN`                        | canonical environment web origin                                                                                  |
| `VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID`       | immutable, nonsecret first-release bootstrap deployment                                                           |
| `VERCEL_WORKFLOWS_PROJECT_ID`              | environment's workflow project                                                                                    |
| `VERCEL_WORKFLOWS_ORIGIN`                  | canonical environment workflow origin                                                                             |
| `VERCEL_WORKFLOWS_BOOTSTRAP_DEPLOYMENT_ID` | immutable, nonsecret workflow bootstrap                                                                           |
| `INNGEST_ENVIRONMENT`                      | exact custom environment slug matching the release target                                                         |
| `INNGEST_EVENT_KEY`                        | workflow runtime event key                                                                                        |
| `INNGEST_SIGNING_KEY`                      | workflow invocation signature verification                                                                        |
| `INNGEST_SIGNING_KEY_FALLBACK`             | optional workflow signing-key rotation overlap                                                                    |
| `INNGEST_API_KEY`                          | environment-scoped release-only sync/invoke/read API credential                                                   |
| `OPENAI_API_KEY`                           | optional workflows-only Role/Company Brain, sourcing chat and sourcing judgement credential; absence fails safely |
| `CRUSTDATA_API_KEY`                        | optional workflows-only Contact Enrichment credential; absence fails safely                                       |
| `CONTACT_ENRICHMENT_ENABLED`               | exact `1` enables paid member enrichment only with the Crust key                                                  |
| `INSTANTLY_API_KEY`                        | optional workflow runtime Instantly credential; absent until the key is issued                                    |
| `INSTANTLY_PROVIDER_EXECUTION_ENABLED`     | environment variable; exact `1` globally permits outbound Instantly composition                                   |
| `SND06_INACTIVE_CAMPAIGN_ENABLED`          | environment variable; exact `1` enables SND-06 only when the Instantly key exists                                 |
| `INSTANTLY_WEBHOOK_SECRET`                 | optional paired Instantly intake bearer; absent until the API key is issued                                       |
| `SLACK_CLIENT_APPROVAL_ENABLED`            | environment variable; exact `1` opens the Slack client-approval path on both apps and requires the Slack secrets  |
| `SLACK_SIGNING_SECRET`                     | optional web runtime Slack request-signing secret; required once the Slack gate is on                             |
| `SLACK_BOT_TOKEN`                          | optional web and workflow runtime Slack bot token; required once the Slack gate is on                             |
| `SLACK_CORE_MEMBER_USER_IDS`               | workflows-only IDs for the three fixed Provena channel members; required when the Slack gate is on                |
| `INTERNAL_SERVICE_TOKEN`                   | shared web/workflow runtime token; generated, at least 32 characters                                              |
| `SMOKE_TEST_MEMBER_EMAIL`                  | synthetic allowlisted staging user; production uses controlled service check                                      |
| `HEALTHCHECK_TOKEN`                        | readiness/smoke bearer token                                                                                      |
| `SENTRY_AUTH_TOKEN`                        | build-only release/source-map credential; never runtime                                                           |
| `SENTRY_ORG`                               | build-only Sentry organization slug                                                                               |
| `SENTRY_WEB_PROJECT`                       | web project slug mapped to build-only `SENTRY_PROJECT`                                                            |
| `SENTRY_WORKFLOWS_PROJECT`                 | workflow project slug mapped to build-only `SENTRY_PROJECT`                                                       |
| `SENTRY_WEB_DSN`                           | web server/browser DSN forwarded under runtime-standard names                                                     |
| `SENTRY_WORKFLOWS_DSN`                     | workflow server DSN forwarded as `SENTRY_DSN`                                                                     |
| `SENTRY_WEB_OTLP_TRACES_ENDPOINT`          | web OTLP endpoint forwarded under the standard runtime name                                                       |
| `SENTRY_WEB_OTLP_HEADERS`                  | secret web OTLP authorization headers                                                                             |
| `SENTRY_WORKFLOWS_OTLP_TRACES_ENDPOINT`    | workflow OTLP endpoint forwarded under the standard runtime name                                                  |
| `SENTRY_WORKFLOWS_OTLP_HEADERS`            | secret workflow OTLP authorization headers                                                                        |
| `BACKUP_DATABASE_URL`                      | read-only `provena_backup_login` connection; backup workflow only                                                 |
| `SUPABASE_STORAGE_S3_ENDPOINT`             | server-only Storage S3 endpoint; backup workflow only                                                             |
| `SUPABASE_STORAGE_S3_REGION`               | source Storage S3 region                                                                                          |
| `SUPABASE_STORAGE_S3_ACCESS_KEY_ID`        | full-access source Storage key; backup workflow only                                                              |
| `SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY`    | full-access source Storage secret; backup workflow only                                                           |
| `AWS_BACKUP_ROLE_ARN`                      | GitHub OIDC role allowed to write and verify the backup bucket                                                    |
| `AWS_RESTORE_ROLE_ARN`                     | read-only GitHub OIDC role for exact-version recovery download                                                    |
| `AWS_BACKUP_BUCKET`                        | exact destination bucket name                                                                                     |
| `AWS_BACKUP_KMS_KEY_ARN`                   | destination encryption key                                                                                        |
| `AWS_REGION`                               | `us-east-1`                                                                                                       |

`INNGEST_API_KEY` selects its environment through the key's scope. Staging and
production release and maintenance requests must not add `X-Inngest-Env` to
v2 app, function, or run calls; Inngest rejects a scoped key when that legacy
header does not match the environment's generated slug.
For production runtime deployments, the release passes an empty
`VERCEL_GIT_COMMIT_REF` to both apps so the Inngest SDK does not infer a branch
environment from Vercel's CLI deployment metadata. The signed workflow registry
probe requires `env == null`, which targets Inngest's default production
environment rather than a branch deploy.

`PROVENA_GITHUB_ENVIRONMENT` is a fixed assertion consumed only by the Member
bootstrap command; it is not a secret and is not sufficient authority on its
own. The existing command's production preflight still expects canonical-`main`
manual-dispatch metadata and the production marker. That condition is not
compatible with the new `production-release` environment policy. A future
separately approved protected bootstrap workflow must reconcile this before any
hosted mutation; it must also verify the exact environment,
matching project ref and owner URL, and the hosted-change runbook. No production
bootstrap workflow or hosted invocation is activated by this stack layer.

For `deploy-staging.yml` and `deploy-production.yml`, add the observability
inputs to the matching protected environment with these exact classes:

| Class                      | Names                                                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| GitHub environment vars    | `SENTRY_ORG`, `SENTRY_WEB_PROJECT`, `SENTRY_WORKFLOWS_PROJECT`, `SENTRY_WEB_OTLP_TRACES_ENDPOINT`, `SENTRY_WORKFLOWS_OTLP_TRACES_ENDPOINT` |
| GitHub environment secrets | `SENTRY_AUTH_TOKEN`, `SENTRY_WEB_DSN`, `SENTRY_WORKFLOWS_DSN`, `SENTRY_WEB_OTLP_HEADERS`, `SENTRY_WORKFLOWS_OTLP_HEADERS`                  |

The web build and runtime both derive `NEXT_PUBLIC_SENTRY_DSN` from
`SENTRY_WEB_DSN`; there is no separate GitHub value with the public runtime
name. Each app receives only its own DSN and OTLP pair. The release preflight
requires every name above before database mutation.

For the checked `backup-production.yml` workflow, configure the
`production-backup` environment with these exact classes:

| Class                      | Names                                                                                                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GitHub environment vars    | `SUPABASE_PROJECT_REF`, `SUPABASE_STORAGE_S3_ENDPOINT`, `SUPABASE_STORAGE_S3_REGION`, `AWS_BACKUP_ROLE_ARN`, `AWS_BACKUP_BUCKET`, `AWS_BACKUP_KMS_KEY_ARN`, `AWS_REGION` |
| GitHub environment secrets | `BACKUP_DATABASE_URL`, `SUPABASE_STORAGE_S3_ACCESS_KEY_ID`, `SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY`                                                                      |
| Workflow-injected value    | `APP_VERSION`, set to the exact 40-character `github.sha`                                                                                                                |

`BACKUP_DATABASE_URL` must identify `provena_backup_login` on the exact
production project through the direct endpoint or a port-5432 session pooler,
with TLS required. The Storage endpoint is exactly
`https://<SUPABASE_PROJECT_REF>.storage.supabase.co/storage/v1/s3`, and the
Storage keys are server-only credentials that bypass Storage RLS. The AWS role,
bucket, and KMS key must belong to one account in `us-east-1`; GitHub obtains
temporary destination credentials through OIDC, so no long-lived AWS access key
is stored in GitHub.

All four Supabase Storage settings—the endpoint, region, access-key ID, and
secret access key—are mandatory now that `intake-transcripts` is classified for
export. Capture always lists the live project's buckets and requires that exact
inventory to match the checked classification.

For the checked manual `recovery-drills.yml` workflow, configure the separate
`production-recovery` environment with exactly:

| Class                      | Names                                                                                                                                                                                                                                                           |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub environment vars    | `AWS_BACKUP_BUCKET`, `AWS_BACKUP_KMS_KEY_ARN`, `AWS_REGION`, `AWS_RESTORE_ROLE_ARN`, `PRODUCTION_SUPABASE_PROJECT_REF`, `STAGING_SUPABASE_PROJECT_REF`, `SUPABASE_PROJECT_REF`, `SUPABASE_REGION`, `SUPABASE_STORAGE_S3_ENDPOINT`, `SUPABASE_STORAGE_S3_REGION` |
| GitHub environment secrets | `DIRECT_URL`, `SUPABASE_STORAGE_S3_ACCESS_KEY_ID`, `SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY`                                                                                                                                                                      |

`SUPABASE_PROJECT_REF`, `DIRECT_URL`, and every `SUPABASE_STORAGE_S3_*`
setting identify only the permanent no-traffic recovery project. The TLS owner
URL may use the direct endpoint or port-5432 session pooler. All three Supabase
refs must be distinct and all region values
must be `us-east-1`. `AWS_RESTORE_ROLE_ARN`, the bucket, and the KMS key map to
the same AWS account; the role has only the checked read/decrypt surface. This
environment receives no `SUPABASE_ACCESS_TOKEN`, production source database or
Storage credentials, runtime/product secrets, or long-lived AWS credentials.

GitHub environment boundaries isolate staging, production, backup, and recovery
values. The live `staging`, `production`, `production-backup`, and
`production-recovery` environments have exact custom deployment branch policies:
`main` for staging, backup, and recovery, and `production-release` for production.
`production-backup` and `production-recovery` currently have
no secrets or variables. The private repository's Team plan cannot enforce an
environment reviewer on `production`. The chosen production gate is a protected
`production-release` branch requiring another GitHub collaborator's PR approval, with the
production environment restricted to that exact branch. The branch and policy
are installed; verified nonsecret identifiers and origins are present, but
required release secrets are absent and production cannot run. One optional
Instantly secret predates
this setup. Staging contains every value required by the current
foundation release workflow, including its database URLs, platform access,
readiness token, Inngest keys, and Sentry/OTLP configuration. Feature-owned
product/provider values remain absent until their owning features ship. The
optional `INNGEST_SIGNING_KEY_FALLBACK` is correctly absent outside a
signing-key rotation. `INTERNAL_SERVICE_TOKEN` is required by the release
preflight and must be installed before the next staging release; the optional
`INSTANTLY_API_KEY` and `INSTANTLY_WEBHOOK_SECRET` may stay absent until the
Instantly key is issued; configure them together. `INSTANTLY_PROVIDER_EXECUTION_ENABLED`
stays absent/blank through provider-free releases even if that pair is already
stored.
The production environment and empty foundation resources exist, but no
credentialed release has run. The private repository's GitHub Team plan cannot
enforce environment reviewers. The protected `production-release` branch now
requires an independent PR approval, and it is the environment's sole allowed
branch. The checked release workflow must reach that branch through review
before credentials are installed. The recovery workflow is manual-only, but on the current plan its
environment also cannot provide a reviewer gate; do not describe a dispatch as
two-person approval. The scheduled backup environment cannot
require a daily human approval, so its default-branch restriction is enforced
by that branch policy and its dedicated environment subject in the AWS OIDC
trust policy; pull requests and arbitrary refs cannot obtain its future secrets
or AWS role. Use OIDC instead of long-lived cloud credentials wherever
supported.
The live no-bypass `protect-main` ruleset rejects direct updates, deletion, and
force pushes to `main`, requires a pull request, and requires the latest
`Verify` check. Its approval count is temporarily zero because only one account
has repository write access; raise it to one when a second reviewed writer is
added and before live backup data. The `Database` workflow runs independently, and the required `Verify` check
fails unless its exact-commit result succeeds. Its separate job context is not
an additional ruleset requirement.

The checked
[`production-backup-foundation.json`](../infrastructure/aws/production-backup-foundation.json)
creates only the independent destination, dedicated encryption key, access-log
bucket, write/verify plus read-only restore roles, and an independently
scheduled completion monitor with encrypted email alarms. Its GitHub trust is
bound to this repository's immutable owner/repository IDs and the exact
`production-backup` environment subject for the write role plus the exact
`production-recovery` subject for the read-only restore role. Follow the adjacent
[deployment runbook](../infrastructure/aws/README.md) and record the stack
outputs before mapping them to `AWS_BACKUP_BUCKET`,
`AWS_BACKUP_KMS_KEY_ARN`, `AWS_BACKUP_ROLE_ARN`, and `AWS_REGION`. The template
also maps `RestoreRoleArn` plus the same bucket/KMS outputs to
`AWS_RESTORE_ROLE_ARN`, `AWS_BACKUP_BUCKET`, and `AWS_BACKUP_KMS_KEY_ARN` in
`production-recovery`. The template
requires a company-owned alarm distribution email whose SNS subscription an
owner confirms after deployment. It does not create the GitHub environment, its
values, either checked workflow, a Supabase backup login, or a recovery project.

## Environment validation

`packages/config` exposes separate entry points:

```text
@provena/config/web-public
@provena/config/web-server
@provena/config/web-readiness
@provena/config/workflows
@provena/config/workflows-readiness
@provena/config/release
@provena/config/backup
@provena/config/test
```

There is deliberately no `@provena/config` root export. Each entry point parses only its deployable's permitted variables with Zod and returns a frozen object. No package reads `process.env` outside `packages/config`, except framework/SDK bootstrap code that requires conventional names. Tests scan browser bundles and Vercel build output for server variable names.

Validation rules include:

- absolute HTTPS origins in hosted environments and HTTP localhost only locally;
- production Supabase/Vercel/Inngest identifiers cannot equal staging identifiers;
- no production fake-provider mode;
- no server secret with a `NEXT_PUBLIC_` prefix;
- optional provider secret must match its enabled feature flag;
- hosted database URLs must identify the expected active blue/green login prefix and TLS mode;
- hosted provisioning binds PostgreSQL 17 to the exact organization, project ref, and region;
- Sentry and paired OTLP values are optional locally and required in hosted projections;
- `APP_VERSION` must be a full Git SHA in hosted environments.

## GitHub Actions workflows

Maintain these workflows:

| Workflow                | Trigger                                                               | Responsibility                                                                                                                     |
| ----------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`                | PR and `main`                                                         | secret scan/audit, prose formatting or parallel static/unit/build/browser smoke, required `Verify` including exact Database result |
| `database.yml`          | every PR and push to `main`                                           | core local replay/health/pgTAP/drift/concurrency; recovery smoke for backup tooling changes                                        |
| `regression.yml`        | nightly and manual                                                    | complete browser and database/recovery/workflow integration suites in isolated jobs                                                |
| `deploy-staging.yml`    | manual dispatch of `main`                                             | migrate once; verify/cut over workflows then web; sync/run neutral canary                                                          |
| `deploy-production.yml` | reviewed PR updates release request on protected `production-release` | verify current `main` SHA passed staging; migrate/deploy; run neutral canary                                                       |
| `backup-production.yml` | daily cron plus manual dispatch                                       | verified logical/Storage backup plus immediate workflow-outcome metric                                                             |
| `recovery-drills.yml`   | manual dispatch of `main` with exact inputs                           | current-schema database and classified-Storage restore in the recovery project                                                     |

Pin every Action to a full commit SHA. Use least-privilege permissions, `persist-credentials: false`, frozen pnpm installs, dependency audit, secret scanning, and a concurrency group per target environment.

The application lane scans the complete fetched Git history before installing
dependencies. It runs the MIT-licensed Gitleaks CLI from an immutable
multi-platform container digest and redacts every detected value. The checked
`.gitleaksignore` contains only fingerprint-specific baselines for reviewed
fake local keys and the documented fake bearer token; new findings fail CI.

The `database.yml` workflow uses no repository secret. It runs clean
Supabase replay, health/Auth/worker checks, pgTAP, drift and cheap concurrency
on code changes. Backup tooling changes additionally run isolated local backup
recovery. The nightly/manual `regression.yml` workflow retains the full ordered
database recovery and workflow integration sequence plus all browser suites.
The [local testing guide](./LOCAL_DEVELOPMENT_AND_TESTING.md#current-database-ci-lane)
owns the exact current and deferred lane coverage.

The checked `backup-production.yml` workflow runs daily at `05:17 UTC` and on
manual dispatch, only from `main`, in the protected `production-backup`
environment. It has a 30-minute budget and does the following in order:

1. captures the exact classified `app` data and a versioned catalog of bound
   Auth UUIDs through `provena_backup_login` in one exported PostgreSQL snapshot,
   using the pinned PostgreSQL 17.6 `pg_dump` container;
2. copies every object in each classified exported Supabase Storage bucket
   through the server-only S3 endpoint and records source keys, ETags, byte
   counts, and SHA-256 digests;
3. replaces the source Storage credentials with an AWS OIDC session;
4. verifies the destination account/role, bucket region/versioning/public-access
   block, and exact KMS key before writing;
5. uploads to a new `runs/<YYYY-MM-DD>/<run-id>-<attempt>/` prefix without
   delete permission, downloads the complete bundle, rechecks its manifest and
   checksums, and writes
   `completions/<YYYY-MM-DD>/<run-id>-<attempt>.json` last;
6. restores the exact retained versions into an isolated local PostgreSQL 17
   database, verifies readability and cleanup, then reports workflow success or
   failure to the backup-specific CloudWatch namespace.

The workflow never publishes the bundle as a GitHub artifact. An AWS Lambda
scheduled independently at minute 47 of every hour reads the newest exact
current completion version, validates its core record and SSE-KMS key, and
publishes health plus age. CloudWatch sends encrypted email alarms for an
unhealthy/missing monitor signal, a completion 26 hours old, or a reported
workflow failure. Hard cancellation or failed destination OIDC can prevent the
immediate workflow metric; the hourly completion monitor remains the backstop.

The checked `recovery-drills.yml` workflow is separate, manual-only, serialized
under `production-recovery`, and limited to 60 minutes. An operator selects one
exact retained backup ID and types the dedicated recovery project ref. The job
checks current `main`, obtains only the read-only AWS restore role through OIDC,
and downloads the exact retained object versions. It then drops the AWS
credential projection before recovery-target steps and:

1. preflights bundle hashes, source project identity, the exact current schema
   head/floor, checked classification, and the typed recovery ref before any
   target mutation;
2. resets the permanent no-traffic recovery project from checked migrations and
   proves its clean migration, table-classification, row-count, and empty
   classified-Storage baseline, zero Auth users/identities, and absence of login-capable
   `provena_*` roles;
3. creates UUID-only, no-login Auth placeholders, restores only the data-only
   `app` archive with pinned PostgreSQL 17.6, clears every restored Member/Auth
   binding, removes the placeholders, uploads every classified object with the
   recovery project's S3 credentials, and verifies migration state, schema,
   table readability, exact bucket/key/byte/ETag inventory, zero Auth
   users/identities, and the same isolation boundary;
4. deletes restored objects, resets, and verifies the recovery project again, even after an ordinary
   restore failure, and removes the downloaded bundle without uploading an
   artifact.

This is deliberately current-schema database-and-classified-Storage recovery,
not Auth/Vault recovery, restoration of unclassified Storage or bucket settings
outside migrations, runtime-login reprovisioning, application smoke, production
cutover, or a complete RTO test.
A hard cancellation can interrupt the `always()` cleanup; the recovery project
then remains quarantined until an operator runs and verifies the documented
manual cleanup command. No live recovery project, environment, protected
values, AWS foundation, production source, or successful hosted run exists yet.
See [Operations Runbooks](./OPERATIONS_RUNBOOKS.md#bring-up-hosted-backup-recovery-drills).

`pnpm db:hosted:provision -- <staging|production>` provides the manual hosted
database capability and the first mutating step in each combined release. It
requires exactly one target and never defaults to production.
`@provena/config/release` reads exactly
`SUPABASE_ORG_ID`, `SUPABASE_PROJECT_REF`, `SUPABASE_REGION`, `DIRECT_URL`,
`WEB_DATABASE_URL`, and `WORKER_DATABASE_URL`, keeps them release-only, and
validates the owner target plus project-qualified, TLS-enabled, same-slot
runtime URLs. Supabase CLI authentication is supplied separately by the
operator or protected `SUPABASE_ACCESS_TOKEN`. The command applies every ordered
checked migration, including the dormant product-schema baseline now released
to staging; it does not synthesize or selectively provision schema outside the
migration history. The ordered SQL now includes the dormant Auth admission and
Member-binding database substrate, but the command does not push Supabase Auth
service configuration, select or credential a Google provider, register the
hosted hook, bootstrap a Member, or create Auth users. It also excludes Storage,
Vault, seeds, backup-login access, and product data or browser behavior.

SND-20A's hosted database verification also checks the dedicated
`provena_release_operator` role, its exact membership and its three narrow
command grants. The role is `NOLOGIN` and `NOINHERIT`; no operator login,
password, connection URL or deployable secret is provisioned for it. The
`sending-release:authority` CLI uses the existing owner `DIRECT_URL`, begins a
transaction and assumes that role locally. Its records bind the exact provider
connection/account, workspace, provider-credential SHA-256 digest and evidence
digest. The migration leaves all three authority ledgers empty. Deploying it
does not record evidence or authorization, enable a hosted/provider/release
gate, perform a paid call or send email.

SND-20B makes the workflows runtime derive the SHA-256 digest from its loaded
provider credential and supplies only that digest to the worker-only,
transactional effect-admission command. Provider-mutating Campaign activation,
leads add/enrollment and individual lead Resume require admission bound to the
exact current authority generation and unexpired evidence, live provider
account connection/workspace, worker-derived credential digest, exact claimed
control owner and exact claimed provider effect. Under general policy,
create/update/configure, Pause/Stop, reads and reconciliation remain outside
this gate. Default composition is unavailable, and no raw credential is
persisted or carried in an event or job input. This checked implementation
deploys nothing, activates no provider credential or hosted gate, records no
release evidence or authorization, authorizes no paid effect and sends no email.
Deployment/configuration, observed provider acceptance, explicit authorization
and a bounded real staging send remain separate approved release actions. A
committed revocation prevents a future admission; it cannot cancel an effect
already admitted or in flight.

The live `provena-web-staging` and `provena-workflows-staging` projects have no
Git connection, use their separate app roots with source outside the root,
Node.js 24, and `iad1`. Their production targets represent Provena staging.
Standard Deployment Protection keeps immutable candidate URLs private while
the configured project production domains remain public for liveness and
signed callbacks. Their recorded credential-free bootstrap IDs remain
first-release evidence, but the configured domains now serve promoted,
database-backed deployments.

On August 29, 2026, staging workflow
[run 33233289031](https://github.com/provena-eng/provena-os/actions/runs/33233289031)
released commit `6c302ee6b6577c85b4fabff3d0be7dca21e30e7c`. It provisioned the hosted
database and found its migrations already current. The release kept the prior
database-independent web bootstrap healthy, verified the prior workflow
runtime, validated both new candidates at schema head, promoted them, synced
the `provena-workflows` Inngest registry, completed the triggerless
infrastructure canary, and passed both apps' liveness and authenticated
readiness checks. GitHub deployment `6152216090` reported success at
`2026-08-29T04:18:22Z`.

That August 29 run predates the checked dormant V1 baseline and remains evidence
of the generic foundation release path. On August 30, 2026, protected
[run 33292341368](https://github.com/provena-eng/provena-os/actions/runs/33292341368)
released [PR #123](https://github.com/provena-eng/provena-os/pull/123) at exact
`main` merge SHA `6370055713d54047f7fdeef06e8b4e123a4e6b36`. The run started at
`2026-08-30T04:22:18Z`, succeeded at `2026-08-30T04:28:37Z`, and GitHub
deployment `6163143769` reported success. It applied and verified database
window `20260827114317..20260830020852`, rechecked the unchanged serving
applications, and validated candidates declaring
`20260828111059..20260830020852`. Workflow deployment
`dpl_BsqtJynAi8JMseJjAYHKWHFGpoAp` and web deployment
`dpl_J1VY8TfYin1yiQgGB4ows35pioWk` became canonical after their candidate
checks, promotions, Inngest registry sync, infrastructure canary, liveness, and
readiness all passed. Production was untouched.
The added tables remain empty and default-deny; the release did not activate
Auth, providers, product commands, persistence, or business workflows.

Both combined checked workflows build protected production-target
candidates before mutation, capture and compatibility-check both serving
deployments, provision the database once, and recheck both unchanged project
domains. Each verifies the workflow candidate, promotes that exact
production-target deployment to the workflow domain, syncs the canonical route with the exact
matching Inngest environment, runs the triggerless infrastructure canary, and
finally verifies and cuts over web. Production-target candidates retain their
deployment-scoped build and runtime values. Vercel may advance a generated
team alias during `--prod --skip-domain`, so no service consumes it; the
configured project domains move only when the release promotes the verified
production deployment.

Before mutation, the workflow also requires and validates both deployables'
Sentry DSNs and OTLP pairs. Each candidate build receives
`SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, and the matching project slug so the Sentry
plugin can publish release source maps. Candidate runtimes receive only their
own DSN/OTLP values (plus the web public DSN); build-only Sentry credentials are
not forwarded through `vercel deploy --env`.

Staging readiness, Inngest sync, and the infrastructure canary passed in both
recorded releases. Keep both release workflows manual. Future staging dispatches
must leave `bootstrap_foundation=false`; a first production run may enable it
only when both production domains still match their separately recorded
bootstrap IDs. Interactive CLI refresh credentials are not copied into GitHub.
See the
[staging deployment runbook](../infrastructure/vercel/README.md) and
[production release runbook](../infrastructure/vercel/PRODUCTION_RELEASE.md).
General application alerting, hosted telemetry verification, and authenticated
product smoke paths remain separate capabilities.

## Release sequence

Vercel Git deployments are disabled for both live staging projects and must be
disabled on both future production projects. GitHub Actions deploys with the
pinned Vercel CLI so migration order is enforceable.

For staging and production:

1. Acquire `release-<environment>` concurrency; the production environment
   gates its entire job on human approval and an exact `main` branch policy.
2. Staging checks out `main`; production requires an exact 40-character SHA
   equal to the current `main` tip with a successful GitHub `staging`
   environment deployment, then checks out and verifies that exact commit.
3. Validate all target IDs and fetch environment settings without printing secret values.
4. Build candidates and upload their Sentry release source maps, capture the serving deployment identities, and prove their runtime ranges overlap the checked target database window.
5. Preflight the current hosted compatibility floor, run the Supabase migration dry-run/review, then the single `db push` using `DIRECT_URL`.
6. Verify the exact database head/floor and security contract, then recheck the same serving deployment identities before uploading candidates.
7. Deploy `apps/workflows` as a protected production-target candidate with `vercel deploy --prebuilt --prod --skip-domain`, verify its immutable URL while the configured project domain remains unchanged, promote that exact deployment without rebuilding, and sync `/api/inngest` with that Inngest environment.
8. Verify workflow liveness/readiness/registration and run the neutral infrastructure canary; feature-owned releases add their own smoke paths.
9. Deploy `apps/web` with the same protected production-target flow, verify it while the prior project deployment remains canonical, promote the exact candidate, and verify liveness/readiness on the canonical origin.
10. Record release SHA, database window, runtime ranges, prior/candidate
    deployment IDs, Inngest sync result, and neutral canary result in the GitHub
    deployment summary.

Staging can preflight and build candidates while exact-main `CI` and `Database` push runs finish, but it requires both successful results before migration or deployment for the exact release SHA. Its hosted provisioner uses migration/runtime verification rather
than fixture-writing pgTAP tests; the required Database CI job owns fresh-schema
fixture and inactive-seed assertions. The
[empty staging contract upgrade](../infrastructure/vercel/README.md#empty-staging-contract-upgrade)
is a separately selected, staging-only exception to the additive serving-runtime
preflight. It requires closed Auth and an unused database, supports only the
reviewed `20260827114317` to `20260904200000` floor change, and recovers forward.
It neither resets hosted data nor changes the normal production release.

An authenticated synthetic command plus signed fixture callback, inbox/outbox,
and audit-event evidence arrives with the full-stack feature that owns those
behaviors. A baseline release may add empty product tables, but the generic
infrastructure release does not invent protected product commands, grants, or
product smoke paths.

Both checked workflows implement this ordering through the neutral
infrastructure canary for additive migrations. If a candidate fails after an
additive migration, the prior deployment remains canonical and has already
been re-proved against the expanded schema. The database remains
forward-applied. Contract/drop migration automation and authenticated product
smoke remain deferred to their owning capabilities.

The current release checks require the canonical Inngest route to expose the
exact registry maintained in `scripts/local/verify-workflow-runtime.ts` and expected trigger
counts before cutover. That static release support does not mean the current
A3 stack was synced to a hosted Inngest environment: no hosted Company
Brain research path was invoked.

## Rollback

- **Application:** roll the configured project domain back to a previous verified immutable production deployment. The failure handler does this only when the domain still points to its own candidate and then verifies the recovery target; manual `vercel rollback <previous-url> --yes` is the fallback. On the first release, once Inngest sync has been attempted, retain the verified workflow candidate and retry canonical sync because the credential-free bootstrap cannot restore an unsynced Cloud registry; web rolls back independently. Confirm the target's declared schema range includes the current revision, prove the canonical deployment identity, and rerun liveness plus authenticated readiness.
- **Database:** never edit migration history or run destructive down migrations. Apply a reviewed forward repair. Restore from backup only for data loss/corruption under the database incident runbook.
- **Inngest:** resync the previous workflow deployment; pause new bulk triggers while interactive/recovery functions stabilize.
- **Provider configuration:** disable the affected adapter/connection, preserve outbox/inbox intent, and reconcile after recovery.

The target staged-compatibility protocol requires every schema-changing release
to prove the prior app can run against the expanded schema. Contract/drop
migrations are separate releases after all old deployments and queued workflows
no longer reference the old shape.

The one reviewed September 14 non-empty staging bridge is the maintenance
exception to that ordering. It keeps the existing Supabase project and every
row, closes Auth, verifies and promotes the recorded database-independent
deployments, applies only the checked forward migrations, and then promotes the
current candidates. Its source and target head/floor pairs are exact; it is not
a general production or bootstrap bypass and is forward-recovery only after the
database starts advancing.

### Shared Sending/Triage history budget cutover

Revisions `20260918160000` and `20260918180000` raise the runtime compatibility
floor; `20260918180000` also drops the retired
`private.admit_triage_reply_history_read(uuid,text,text,timestamptz)`. Old builds
fail authenticated readiness and the ordinary release workflow's serving-window
check. Those checks do not intercept normal Inngest handlers or database methods,
and do not cancel in-flight requests. An old enabled Triage worker can still
bypass history admission until its invocation path is retired.

Before applying this revision to an enabled environment, use a separately
reviewed maintenance cutover: disable reply sending on serving workers, stop new
invocations to old deployments, and drain or stop their existing runs. Keep the
reply-send gate off while migrating and promoting compatible workflow/web builds.
Verify canonical readiness and Inngest registry routing, including exclusion of
old enabled deployments, before re-enabling. The exact September 14 bridge above
is not authorization or tooling for this new cutover. This source change does
not perform a cutover, automatically drain workers or activate the gate.

## External account prerequisites

The code foundation and local stack need only Git, Node/pnpm, Docker, and the
repository. The generic hosted release requires company-controlled Supabase,
Vercel, Inngest, and Sentry accounts. Google OAuth, Slack, and provider accounts
are required only by their owning full-stack product features. AWS is required
before live data for the independent backup copy defined in
[Operations Runbooks](./OPERATIONS_RUNBOOKS.md).

The private repository currently uses GitHub Team. GitHub's
[deployment environment rules](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
make required reviewers available on that plan only for public repositories.
Its [protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches)
can require PR review in private Team repositories. The production workflow
therefore runs only after an independently approved PR changes the request file
on the protected `production-release` branch; the exact environment branch
policy remains a separate credential boundary. See the
[production release runbook](../infrastructure/vercel/PRODUCTION_RELEASE.md).

An authorized owner supplied the staging Sentry project, DSN, OTLP, and release
configuration accepted by the successful checked release. The installed local
`sentry-cli` remains authenticated with an `org:ci` token only;
`sentry-cli organizations list` returns `403`, so it is not an inventory or
administration identity. The release result does not independently prove event
or trace ingestion, source-map symbolication, dashboards, alerting, quotas, or
retention, so hosted observability is not yet treated as operationally complete.

As of October 6, 2026, backup execution is checked but cannot run against live
resources. A separate, empty production Supabase Micro project exists in the
same Pro organization as staging, without PITR or the permanent no-traffic
recovery project. Those were deferred for the lower-cost foundation and must be
resolved before live data. Server-side S3 access and the AWS CloudFormation
foundation have not been deployed. The configured `browser-login` AWS session
is expired and resolves through the root identity, which the AWS runbook
forbids; select and authenticate a non-root company role before any change set.
The `production-backup` and `production-recovery` GitHub environments exist
with exact `main` branch policies but contain no protected values. A
company-owned alarm distribution email and its primary/backup owners must also
be selected before the stack can be deployed and the SNS subscription
confirmed. The checked recovery workflow is code-complete but not activated or
operational evidence.

Each production platform must have MFA, two recovery-capable Provena owners, least-privilege service identities, spend alerts, and documented ownership before its credentials enter GitHub/Vercel.

## Foundation acceptance checklist

Environment/deployment infrastructure is ready for product code when:

- staging and production resource IDs are documented in the password manager/infrastructure inventory, never source code;
- both apps build and deploy independently with only their allowed variables;
- CI proves a deliberate cross-deploy secret reference fails;
- staging release migrates before deployment and the exact smoke path passes;
- production release is manual, SHA-pinned, approval-protected, and concurrency-locked;
- a previous app deployment runs against the current expanded schema and can be restored;
- no pull-request job can access production credentials or perform live provider side effects;
- secret rotation for database, Inngest, Slack/Vault, and one provider has been rehearsed without downtime;
- release and rollback evidence is retained and linked to the Git SHA/schema revision.
